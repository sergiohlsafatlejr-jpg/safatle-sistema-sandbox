import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { z } from "zod";
const m = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), disconnect: vi.fn(), diagnostic: vi.fn(), permission: vi.fn() }));
const mockConnector = () => ({ conectar: m.connect, executarQuerySomenteLeitura: m.query, desconectar: m.disconnect, getDiagnosticoBuscaConta: m.diagnostic });
vi.mock("./connectors/MysqlConnector", () => ({ MysqlConnector: vi.fn(function () { return mockConnector(); }) }));
vi.mock("./connectors/SqlServerConnector", () => ({ SqlServerConnector: vi.fn(function () { return mockConnector(); }) }));
vi.mock("./connectors/OracleConnector", () => ({ OracleConnector: vi.fn(function () { return mockConnector(); }) }));
vi.mock("./connectors/EasyVisionConnector", () => ({ EasyVisionConnector: vi.fn(function () { return mockConnector(); }) }));
vi.mock("./db", () => ({ verificarPermissaoEstabelecimento: m.permission, getDb: vi.fn(), verificarAcessoModulo: vi.fn() }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { lerContaFabricaBanco, podeVerDiagnosticoBuscaConta } from "./fabricaBancoOrigem";
import { router, protectedProcedure } from "./_core/trpc";
import { RemoteAccountReadError, REMOTE_ACCOUNT_READ_MESSAGE, REMOTE_ACCOUNT_CLEANUP_MESSAGE, newRemoteAccountAttempt } from "./remoteAccountReadError";
import { RemoteAccountConnectorError } from "./connectors/remoteAccountDiagnostic";
import { integracaoConexoes, integracaoMapeamentos, permissoesEstabelecimento, users } from "../drizzle/schema";
const hospital = 20;
const actor = { id: 7, role: "admin" };
const hba = { category: "PG_HBA_REJECTED" as const, sqlState: "28000", sourceIp: "192.0.2.17", tlsMode: "disabled" as const };
const sentinel = "RAW-SQL-SELECT-SENTINEL PASSWORD-SENTINEL PATIENT-SENTINEL HOST-SENTINEL";
const dialect = new MySqlDialect();
function fixture(options: { adminRows?: any[]; permissions?: any[]; failPermission?: boolean } = {}) {
  const state = new Map<any, any[]>([
    [integracaoMapeamentos, [{ id: 11, nome: "Busca Conta Sintética", estabelecimentoId: hospital, ativo: "sim", queryOrigem: "SELECT id FROM synthetic_accounts WHERE id=$1", conexaoOrigemId: 22 }]],
    [integracaoConexoes, [{ id: 22, estabelecimentoId: hospital, ativo: "sim", tipo: "postgresql", host: "synthetic.invalid", porta: 5432, banco: "SYNTHETIC", usuario: "SYNTHETIC", senhaEncriptada: Buffer.from("synthetic-only").toString("base64"), ssl: "nao" }]],
    [users, options.adminRows ?? [{ id: actor.id, role: "admin" }]],
    [permissoesEstabelecimento, options.permissions ?? [{ userId: actor.id, estabelecimentoId: hospital, podeGerenciar: "sim" }]],
  ]);
  const reads: { table: any; sql: string; params: unknown[] }[] = [];
  const db = { select: vi.fn(() => ({ from: (table: any) => {
    const q: any = { where: (condition: any) => { reads.push({ table, ...dialect.sqlToQuery(condition) }); return q; }, limit: () => q,
      then: (resolve: any, reject: any) => options.failPermission && [users, permissoesEstabelecimento].includes(table)
        ? Promise.reject(new Error(sentinel)).then(resolve, reject) : Promise.resolve(state.get(table) ?? []).then(resolve, reject) };
    return q;
  } })), insert: vi.fn(() => { throw Error("WRITE_FORBIDDEN"); }), update: vi.fn(() => { throw Error("WRITE_FORBIDDEN"); }), delete: vi.fn(() => { throw Error("WRITE_FORBIDDEN"); }) };
  return { db, reads, state };
}
async function failure(f = fixture(), user: typeof actor | undefined = actor) {
  try { await lerContaFabricaBanco(f.db, hospital, "ACCOUNT-SENTINEL", user); }
  catch (error) { expect(error).toBeInstanceOf(RemoteAccountReadError); return error as RemoteAccountReadError; }
  throw Error("Expected failure");
}
function assertSafe(error: RemoteAccountReadError) {
  expect(error.cause).toBeUndefined(); expect(error.stack).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain(sentinel); expect(error.message).not.toContain("ACCOUNT-SENTINEL");
}
beforeEach(() => {
  vi.clearAllMocks(); m.connect.mockReset().mockResolvedValue(false); m.query.mockReset().mockResolvedValue([]); m.disconnect.mockReset().mockResolvedValue(undefined);
  m.diagnostic.mockReset().mockReturnValue(hba); m.permission.mockReset().mockResolvedValue(true);
});
describe("Busca Conta — admin e hospital explícitos, sem bypass global", () => {
  it("revalida papel admin e gestão duráveis com predicates de usuário/hospital após a falha", async () => {
    const f = fixture(); m.connect.mockImplementation(async () => {
      expect(f.reads.some(r => r.table === users || r.table === permissoesEstabelecimento)).toBe(false); return false;
    });
    const error = await failure(f); expect(error.diagnostic).toMatchObject(hba); assertSafe(error);
    const role = f.reads.find(r => r.table === users)!, permission = f.reads.find(r => r.table === permissoesEstabelecimento)!;
    expect(role.params).toEqual([actor.id]); expect(permission.params).toEqual([actor.id, hospital]);
    expect(permission.sql).toContain("`userId` = ?"); expect(permission.sql).toContain("`estabelecimentoId` = ?");
    expect(m.permission).not.toHaveBeenCalled(); expect(m.query).not.toHaveBeenCalled(); expect(m.disconnect).toHaveBeenCalledOnce();
    for (const write of [f.db.insert, f.db.update, f.db.delete]) expect(write).not.toHaveBeenCalled();
  });
  it("gestor com role user nunca recebe detalhes mesmo se tiver gerenciar", async () => {
    const f = fixture(); const error = await failure(f, { id: actor.id, role: "user" });
    expect(error.message).toBe(REMOTE_ACCOUNT_READ_MESSAGE); expect(error.diagnostic).toBeNull(); assertSafe(error);
    expect(f.reads.some(r => r.table === users || r.table === permissoesEstabelecimento)).toBe(false);
  });
  it.each([
    { name: "admin global sem vínculo", permissions: [] },
    { name: "gestor da Central", permissions: [{ userId: actor.id, estabelecimentoId: 2160001, podeGerenciar: "sim" }] },
    { name: "gestor de outro hospital", permissions: [{ userId: actor.id, estabelecimentoId: 21, podeGerenciar: "sim" }] },
    { name: "outro usuário", permissions: [{ userId: 8, estabelecimentoId: hospital, podeGerenciar: "sim" }] },
    { name: "só visualizar", permissions: [{ userId: actor.id, estabelecimentoId: hospital, podeVisualizar: "sim", podeGerenciar: "nao" }] },
    { name: "admin revogado", adminRows: [{ id: actor.id, role: "user" }] },
    { name: "usuário ausente", adminRows: [] },
    { name: "admin ambíguo", adminRows: [{ id: actor.id, role: "admin" }, { id: actor.id, role: "admin" }] },
    { name: "permissão ambígua", permissions: [{ userId: actor.id, estabelecimentoId: hospital, podeGerenciar: "sim" }, { userId: actor.id, estabelecimentoId: hospital, podeGerenciar: "sim" }] },
    { name: "consulta durável falha", failPermission: true },
  ])("$name falha fechado sem IP, código, tentativa ou causa", async options => {
    const error = await failure(fixture(options)); expect(error.message).toBe(REMOTE_ACCOUNT_READ_MESSAGE); expect(error.diagnostic).toBeNull(); assertSafe(error);
    expect(JSON.stringify(error)).not.toContain(hba.sourceIp);
  });
  it.each([0, -1, 1.5, NaN, 2160001])("hospital %s nunca autoriza diagnóstico", async id => {
    const f = fixture(); expect(await podeVerDiagnosticoBuscaConta(f.db, id, actor)).toBe(false); expect(f.db.select).not.toHaveBeenCalled();
  });
  it("chamada antiga sem identidade e ID cron não recebem detalhes", async () => {
    const f = fixture(); await expect(lerContaFabricaBanco(f.db, hospital, "700")).rejects.toMatchObject({ message: REMOTE_ACCOUNT_READ_MESSAGE, diagnostic: null });
    expect(await podeVerDiagnosticoBuscaConta(f.db, hospital, { id: 0, role: "admin" })).toBe(false);
    expect(f.reads.some(r => r.table === users || r.table === permissoesEstabelecimento)).toBe(false);
  });
  it("UUID e horário são novos por tentativa, não identidade da conta", async () => {
    const a = await failure(), b = await failure(); expect(a.diagnostic?.attemptId).not.toBe(b.diagnostic?.attemptId);
    expect(a.diagnostic?.attemptedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/); expect(Number.isFinite(Date.parse(a.diagnostic!.attemptedAt))).toBe(true);
  });
  it("dados extras e IP inválido são omitidos", async () => {
    m.diagnostic.mockReturnValue({ ...hba, sourceIp: "hostname.invalid", sqlState: sentinel, networkCode: sentinel, sql: sentinel, password: sentinel });
    const error = await failure(); expect(error.diagnostic).toMatchObject({ category: "PG_HBA_REJECTED" }); expect(error.diagnostic?.sourceIp).toBeUndefined(); assertSafe(error);
  });
  it("proxy e getter hostis não expõem raw exception", async () => {
    const hostile = new Proxy({}, { getPrototypeOf() { throw Error(sentinel); }, getOwnPropertyDescriptor() { throw Error(sentinel); } });
    m.connect.mockRejectedValue(hostile); m.diagnostic.mockImplementation(() => { throw Error(sentinel); });
    const error = await failure(); expect(error.diagnostic?.category).toBe("UNKNOWN"); assertSafe(error);
  });
  it("configuração com falha local é segura e não conecta", async () => {
    const f = fixture(); f.db.select.mockImplementation(() => { throw Error(sentinel); });
    const error = await failure(f); expect(error.message).toBe(REMOTE_ACCOUNT_READ_MESSAGE); assertSafe(error); expect(m.connect).not.toHaveBeenCalled();
  });
  it("erro query conserva SQLSTATE sem snapshot e sem dados da conta", async () => {
    m.connect.mockResolvedValue(true); m.query.mockRejectedValue(new RemoteAccountConnectorError({ category: "QUERY_ERROR", sqlState: "42601", tlsMode: "disabled" }));
    const error = await failure(); expect(error.diagnostic).toMatchObject({ category: "QUERY_ERROR", sqlState: "42601" }); assertSafe(error);
  });
  it("cleanup não substitui HBA capturado; falha de cleanup depois do sucesso impede sucesso", async () => {
    m.disconnect.mockImplementation(async () => { m.diagnostic.mockReturnValue({ category: "CLEANUP_ERROR", tlsMode: "unknown" }); throw Error(sentinel); });
    expect((await failure()).diagnostic).toMatchObject(hba);
    m.connect.mockResolvedValue(true); m.query.mockResolvedValue([{ id: 1 }]);
    const error = await failure(); expect(error.message).toContain(REMOTE_ACCOUNT_CLEANUP_MESSAGE); expect(error.diagnostic?.category).toBe("CLEANUP_ERROR"); assertSafe(error);
  });
  it("resposta inválida é rejeitada sem serializar linhas", async () => {
    m.connect.mockResolvedValue(true); m.query.mockResolvedValue([sentinel]);
    const error = await failure(); expect(error.diagnostic?.category).toBe("INVALID_RESPONSE"); assertSafe(error);
  });
  it("sucesso vazio preserva campos antigos sem consulta administrativa", async () => {
    const f = fixture(); m.connect.mockResolvedValue(true);
    expect(await lerContaFabricaBanco(f.db, hospital, "700", actor)).toEqual({ dados: [], configSource: "Integrador #11", fonteDados: "BANCO_REMOTO" });
    expect(f.reads.some(r => r.table === users || r.table === permissoesEstabelecimento)).toBe(false);
  });
});
describe("transporte tRPC real em memória — zero listener/rede/backend", () => {
  it.each(["user", "admin"])("role %s recebe somente canal legado message sanitizado", async role => {
    const api = router({ busca: protectedProcedure.input(z.object({ estabelecimentoId: z.number() })).query(async ({ ctx, input }) =>
      lerContaFabricaBanco(fixture().db, input.estabelecimentoId, "ACCOUNT-SENTINEL", ctx.user)) });
    const req = new Request(`http://synthetic.invalid/api/trpc/busca?input=${encodeURIComponent(JSON.stringify({ json: { estabelecimentoId: hospital } }))}`);
    const response = await fetchRequestHandler({ endpoint: "/api/trpc", req, router: api,
      createContext: () => ({ user: { ...actor, role }, req: {} as any, res: {} as any }) as any });
    expect(response.status).toBe(412); const body = await response.text();
    expect(body).not.toContain(sentinel); expect(body).not.toContain("ACCOUNT-SENTINEL"); expect(body).not.toContain('"stack"'); expect(body).not.toContain('"cause"');
    const error = JSON.parse(body).error.json;
    expect(error.data.code).toBe("PRECONDITION_FAILED"); expect(error.data).not.toHaveProperty("remoteReadDiagnostic");
    if (role === "admin") { expect(error.message).toContain("Diagnóstico: PG_HBA_REJECTED"); expect(error.message).toContain(hba.sourceIp); }
    else { expect(error.message).toBe(REMOTE_ACCOUNT_READ_MESSAGE); expect(body).not.toContain(hba.sourceIp); }
  });
  it("envelope inválido descarta metadados e mensagem arbitrária", () => {
    const error = new RemoteAccountReadError(sentinel as any, hba, { attemptedAt: sentinel, attemptId: sentinel });
    expect(error.message).toBe(REMOTE_ACCOUNT_READ_MESSAGE); expect(error.diagnostic).toBeNull(); assertSafe(error);
    const valid = new RemoteAccountReadError(REMOTE_ACCOUNT_READ_MESSAGE, { ...hba, message: sentinel }, newRemoteAccountAttempt()); assertSafe(valid);
  });
});

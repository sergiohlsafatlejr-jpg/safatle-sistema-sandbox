import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { regrasContrato220Schema } from "../shared/contratoRegras220";
const m = vi.hoisted(() => ({ db: vi.fn(), permission: vi.fn(), access: vi.fn(), obter: vi.fn(), salvar: vi.fn(), clonar: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.db, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirConvenioDoEstabelecimento: m.access }));
vi.mock("./contratoRegrasAuditoriaService", () => ({ obterRegrasAuditoriaContrato: m.obter, salvarRegrasAuditoriaContrato: m.salvar, clonarRegrasParaNovaVigencia: m.clonar }));
vi.mock("./contratosConveniosPdfService", () => ({}));
vi.mock("./contratosConveniosDossieService", () => ({}));
import { contratosConveniosRouter } from "./routers/contratosConveniosRouter";
const user = { id: 42, name: null, role: "user", openId: "SYN" };
const caller = (u: any = user) => contratosConveniosRouter.createCaller({ user: u, req: {}, res: {} } as any);
const input = { contratoId: 11, estabelecimentoId: 7, matMedBasePreco: "pf" as const, brasindiceMargemDeflator: -10,
  simproMargemDeflator: 20, tnummMargemDeflator: 0, priorizarTabelaFixaSobreCatalogo: "sim" as const, prazoEnvioDias: 60,
  alertaPreventivoPercentual: 80, permiteAcrescimoUrgencia: "nao" as const, percentualAcrescimoUrgencia: 30,
  horaInicioNoturno: "22:00", horaFimNoturno: "07:00", horarioEspecialFds: "sim" as const, aplicaAcrescimoEm: "honorarios_e_sadt" as const,
  observacoesRegra: "SYN" };
const dialect = new MySqlDialect();
function banco(opts: any = {}) {
  const contrato = { id: 11, estabelecimentoId: opts.foreign ? 8 : 7, convenioId: 8 };
  const a: any = { commits: 0, rollbacks: 0, audit: 0, queries: [] as string[] };
  a.execute = vi.fn(async (q: any) => {
    const s = dialect.sqlToQuery(q).sql; a.queries.push(s);
    if (s.includes("FROM contratos_convenios")) return [[contrato]];
    if (s.includes("SELECT * FROM contrato_regras_auditoria")) return [opts.duplicate ? [{}, {}] : []];
    if (s.includes("INSERT INTO auditLog")) { if (opts.auditFail) throw new Error("SYN_AUDIT"); a.audit++; return [{ affectedRows: opts.zeroAudit ? 0 : 1 }]; }
    throw new Error("UNEXPECTED_SYN_SQL");
  });
  a.select = () => ({ from: () => ({ where: () => ({ limit: async () => [contrato] }) }) });
  a.transaction = vi.fn(async (fn: any) => { try { const r = await fn(a); if (opts.commitFail) throw new Error("SYN_COMMIT_INDETERMINADO"); a.commits++; return r; } catch (e) { a.rollbacks++; a.audit = 0; throw e; } });
  m.db.mockResolvedValue(a); return a;
}
beforeEach(() => { vi.clearAllMocks(); m.permission.mockResolvedValue(true); m.access.mockResolvedValue(undefined);
  m.obter.mockResolvedValue({ ...input, convenioId: 8, salvaNoBanco: true, origemConfiguracao: "manual" });
  m.salvar.mockResolvedValue({ ...input, convenioId: 8, salvaNoBanco: true, origemConfiguracao: "manual" }); });
describe("PR220 R12 API regras estruturadas — isolamento e confirmação", () => {
  it.each([null, { ...user, isCron: true }])("sessão ausente/cron não inicia IO", async u => {
    await expect(caller(u).salvarRegrasPreco(input)).rejects.toBeInstanceOf(TRPCError); expect(m.db).not.toHaveBeenCalled(); expect(m.salvar).not.toHaveBeenCalled();
  });
  it.each([{ matMedBasePreco: "inventado" }, { aplicaAcrescimoEm: "mat_med" }, { horaInicioNoturno: "25:00" }, { brasindiceMargemDeflator: Infinity }, { estabelecimentoId: 0 }])("schema rejeita %j antes de IO", async over => {
    await expect(caller().salvarRegrasPreco({ ...input, ...over } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.db).not.toHaveBeenCalled(); expect(m.salvar).not.toHaveBeenCalled();
  });
  it("leitura exige pertencimento e permissão para hospital/convênio", async () => {
    const a = banco(); expect(await caller().obterRegrasPreco({ contratoId: 11, estabelecimentoId: 7 })).toMatchObject({ contratoId: 11 });
    expect(m.access).toHaveBeenCalledWith(42, 8, 7, "visualizar", a);
    await expect(caller().obterRegrasPreco({ contratoId: 11, estabelecimentoId: 8 })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.obter).toHaveBeenCalledTimes(1);
  });
  it.each(["foreign", "duplicate", "auditFail", "zeroAudit", "commitFail"])("%s não confirma sucesso e não retenta", async key => {
    const a = banco({ [key]: true }); await expect(caller().salvarRegrasPreco(input)).rejects.toThrow(); expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1); expect(a.transaction).toHaveBeenCalledTimes(1);
    if (["foreign", "duplicate"].includes(key)) expect(m.salvar).not.toHaveBeenCalled();
  });
  it("permissão negada sob lock não grava nem audita", async () => {
    const a = banco(); m.access.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" })); await expect(caller().salvarRegrasPreco(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.salvar).not.toHaveBeenCalled(); expect(a.audit).toBe(0);
  });
  it.each([{ contratoId: 12 }, { estabelecimentoId: 8 }, { convenioId: 9 }, { salvaNoBanco: false }, { origemConfiguracao: "inferido_pdf" }])("readback fora do contrato %j aborta antes da auditoria", async over => {
    const a = banco(); m.salvar.mockResolvedValue({ ...input, convenioId: 8, salvaNoBanco: true, origemConfiguracao: "manual", ...over }); await expect(caller().salvarRegrasPreco(input)).rejects.toThrow("Scope"); expect(a.audit).toBe(0); expect(a.commits).toBe(0);
  });
  it("salva pelo autor real inclusive nome nullable; lock, readback e audit mesma tx", async () => {
    const a = banco(); expect(await caller().salvarRegrasPreco(input)).toMatchObject({ contratoId: 11, estabelecimentoId: 7, origemConfiguracao: "manual" });
    expect(a.queries[0]).toContain("FOR UPDATE"); expect(m.access).toHaveBeenCalledWith(42, 8, 7, "gerenciar", a);
    expect(m.salvar).toHaveBeenCalledWith(a, expect.objectContaining({ contratoId: 11, atualizadoPorId: 42, atualizadoPorNome: null })); expect(a.audit).toBe(1); expect(a.commits).toBe(1);
  });
  it("enums compartilhados coincidem exatamente com o schema físico versionado", async () => {
    const physical = await import("../drizzle/schema-catalogo-tiss");
    for (const value of physical.contratoMatMedBaseEnum) expect(regrasContrato220Schema.safeParse({ ...input, matMedBasePreco: value }).success).toBe(true);
    for (const value of physical.contratoAplicaAcrescimoEnum) expect(regrasContrato220Schema.safeParse({ ...input, aplicaAcrescimoEm: value }).success).toBe(true);
    expect(physical.contratoMatMedBaseEnum).toEqual(["pf", "pmc", "pmvg", "auto"]);
    expect(physical.contratoAplicaAcrescimoEnum).toEqual(["todos_procedimentos", "honorarios_e_sadt", "consultas_ps"]);
  });
  it("clonarRegrasPreco exige sessão humana, contratos distintos, transação e encaminha autor real", async () => {
    await expect(caller(null).clonarRegrasPreco({ contratoOrigemId: 10, contratoDestinoId: 11, estabelecimentoId: 7, convenioId: 8 })).rejects.toBeInstanceOf(TRPCError);
    await expect(caller().clonarRegrasPreco({ contratoOrigemId: 11, contratoDestinoId: 11, estabelecimentoId: 7, convenioId: 8 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(m.clonar).not.toHaveBeenCalled();
    const a = banco();
    m.clonar.mockResolvedValueOnce({ copiadas: true, regra: { ...input, convenioId: 8, salvaNoBanco: true, origemConfiguracao: "manual" } });
    const res = await caller().clonarRegrasPreco({ contratoOrigemId: 10, contratoDestinoId: 11, estabelecimentoId: 7, convenioId: 8 });
    expect(res.copiadas).toBe(true);
    expect(m.clonar).toHaveBeenCalledWith(a, {
      contratoOrigemId: 10,
      contratoDestinoId: 11,
      estabelecimentoId: 7,
      convenioId: 8,
      atualizadoPorId: 42,
      atualizadoPorNome: null,
    });
  });
});

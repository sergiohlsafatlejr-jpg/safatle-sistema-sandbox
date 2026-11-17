import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { estabelecimentos } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn() }));
vi.mock("./db", () => ({ ...mocks, verificarAcessoModulo: vi.fn() }));
import * as hospitalScope from "./hospitalScope";
import {
  consultarIndicadoresPainelTvPublico,
  emitirLinkPainelTvPublico,
  emitirLinkPainelTvSchema,
  MENSAGEM_LINK_TV_INVALIDO,
} from "./fabricaPainelTvPublico";
import { fabricaPainelTvPublicoRouter } from "./routers/fabricaPainelTvPublicoRouter";

const SECRET = "chave-sintetica-todos-sem-producao-01234567890123456789";
const NOW = Date.parse("2026-11-17T12:00:00Z");
const VALIDITY = 30 * 24 * 60 * 60 * 1000;
const ADMIN = { id: 71, role: "admin" };
const CENTRAL = 2160001;
const INPUT = { escopo: "todos" as const, competencia: "2026-11" };
const INVALID = { code: "NOT_FOUND", message: MENSAGEM_LINK_TV_INVALIDO };
const DENIED = { code: "FORBIDDEN" };
const dialect = new MySqlDialect();
const render = (query: any) => dialect.sqlToQuery(query);
const domain = (version: number) => `safatle:tv-public:v${version}`;

function payloadTodos(overrides: Record<string, unknown> = {}) {
  return { v: 2, escopo: "todos", issuerId: 71, competencia: "2026-11", issuedAt: NOW,
    expiresAt: NOW + VALIDITY, nonce: randomBytes(16).toString("base64url"), ...overrides };
}
function seal(payload: unknown = payloadTodos(), version = 2, purpose = domain(version)) {
  const iv = randomBytes(12);
  const key = createHash("sha256").update(purpose).update("\0").update(SECRET).digest();
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return Buffer.concat([Buffer.from([version]), iv, cipher.getAuthTag(), body]).toString("base64url");
}
function open(token: string) {
  const bytes = Buffer.from(token, "base64url");
  const purpose = domain(bytes[0]);
  const key = createHash("sha256").update(purpose).update("\0").update(SECRET).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(1, 13));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(bytes.subarray(13, 29));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString("utf8"));
}
function caller(user: unknown = null) {
  const setHeader = vi.fn();
  return { setHeader, api: fabricaPainelTvPublicoRouter.createCaller({ user, req: {}, res: { setHeader } } as any) };
}

/** Todos os registros abaixo são fixtures sintéticas em memória, nunca banco.
 * O fake aplica somente filtros inspecionados; testes também verificam texto e
 * parâmetros do SQL real para não mascarar escopo perdido ou join multiplicador. */
type Conta = { hospital: number; recebido: string; setor: string; status: string;
  inicial: number; final: number | null; vencida?: boolean; sla?: boolean };
type Meta = { hospital: number | null; competencia: string; quantidade: number; valor: number };
const CONTAS: Conta[] = [
  { hospital: 20, recebido: "2026-11-01 00:00:00", setor: "recepcao", status: "fila", inicial: 10000, final: null, sla: true },
  { hospital: 20, recebido: "2026-11-09 10:00:00", setor: "faturamento", status: "devolvido_erro", inicial: 60000, final: 0, vencida: true, sla: true },
  { hospital: 31, recebido: "2026-11-10 10:00:00", setor: "auditoria_interna", status: "em_andamento", inicial: 20000, final: 12345, vencida: true },
  { hospital: 31, recebido: "2026-11-11 10:00:00", setor: "enviado_convenio", status: "concluido", inicial: 70000, final: 0 },
  { hospital: 31, recebido: "2026-11-12 10:00:00", setor: "recursos", status: "fila", inicial: 80000, final: 22222 },
  { hospital: 31, recebido: "2026-11-30 23:59:59", setor: "finalizado", status: "concluido", inicial: 90000, final: 0 },
  { hospital: 44, recebido: "2026-11-15 10:00:00", setor: "limpeza_prontuario", status: "fila", inicial: 11111, final: null },
  { hospital: CENTRAL, recebido: "2026-11-15 10:00:00", setor: "recepcao", status: "fila", inicial: 999999, final: null },
  { hospital: 99, recebido: "2026-11-15 10:00:00", setor: "recepcao", status: "fila", inicial: 999999, final: null },
  { hospital: 20, recebido: "2026-10-31 23:59:59", setor: "recepcao", status: "fila", inicial: 999999, final: null },
  { hospital: 31, recebido: "2026-12-01 00:00:00", setor: "recepcao", status: "fila", inicial: 999999, final: null },
];
const METAS: Meta[] = [
  { hospital: null, competencia: "2026-11", quantidade: 100, valor: 100000 },
  { hospital: null, competencia: "2026-11", quantidade: 200, valor: 200000 },
  { hospital: 20, competencia: "2026-11", quantidade: 10, valor: 10000 },
  { hospital: 20, competencia: "2026-11", quantidade: 20, valor: 20000 },
  { hospital: 31, competencia: "2026-11", quantidade: 30, valor: 30000 },
  { hospital: 44, competencia: "2026-11", quantidade: 40, valor: 40000 },
  { hospital: CENTRAL, competencia: "2026-11", quantidade: 9999, valor: 999999 },
  { hospital: 99, competencia: "2026-11", quantidade: 9999, valor: 999999 },
  { hospital: null, competencia: "2026-10", quantidade: 9999, valor: 999999 },
  { hospital: null, competencia: "PERFIL", quantidade: 9999, valor: 999999 },
];
const normalized = (setor: string) => ["enviado_convenio", "recursos", "finalizado"].includes(setor) ? "enviado_convenio" : setor;
const sumCents = (rows: Conta[]) => rows.reduce((n, row) => n + (row.final ?? row.inicial), 0);

function fakeDb(options: { ativos?: number[]; contas?: Conta[]; metas?: Meta[] } = {}) {
  let ativos = options.ativos ?? [20, 31, CENTRAL];
  let issuer: unknown[] = [{ id: 71, role: "admin" }];
  const queries: ReturnType<typeof render>[] = [];
  const activeQueries: ReturnType<typeof render>[] = [];
  const db = {
    queries, activeQueries,
    setAtivos(ids: number[]) { ativos = ids; },
    setIssuer(rows: unknown[]) { issuer = rows; },
    select: vi.fn((projection: unknown) => ({
      from: vi.fn((table: unknown) => ({
        where: vi.fn(async (condition: any) => {
          expect(table).toBe(estabelecimentos);
          expect(Object.keys(projection as object)).toEqual(["id"]);
          const rendered = render(condition);
          activeQueries.push(rendered);
          expect(rendered.params).toContain("sim");
          const id = rendered.params.find(value => typeof value === "number");
          return ativos.filter(activeId => id === undefined || activeId === id).map(activeId => ({ id: activeId }));
        }),
      })),
    })),
    execute: vi.fn(async (query: any) => {
      const q = render(query);
      queries.push(q);
      expect(q.sql.trim()).toMatch(/^SELECT\b/);
      expect(q.sql).toContain("WHERE");
      if (q.sql.includes("FROM users")) return [issuer, []];
      if (q.sql.includes("FROM estabelecimentos")) return [[{ nome: `Hospital Sintético ${q.params[0]}` }], []];
      expect(q.sql).not.toMatch(/\bJOIN\b|SELECT\s+\*|hospital_estabelecimento_id\s+AS|GROUP BY\s+(?:fc\.)?hospital/);
      const ids = q.params.filter(value => typeof value === "number") as number[];
      expect(ids.length).toBeGreaterThan(0);
      expect(ids).not.toContain(CENTRAL);
      if (q.sql.includes("FROM fabrica_metas")) {
        const competencia = q.params.at(-1);
        const includeGlobal = q.sql.includes("m.hospital_estabelecimento_id IS NULL");
        const metas = (options.metas ?? METAS).filter(row => row.competencia === competencia
          && (row.hospital === null ? includeGlobal : ids.includes(row.hospital)));
        expect(q.sql).toContain("SUM(m.meta_quantidade_contas)");
        expect(q.sql).toContain("SUM(m.meta_valor_faturado)");
        return [[{ metaContas: String(metas.reduce((n, row) => n + row.quantidade, 0)),
          metaValor: String(metas.reduce((n, row) => n + row.valor, 0) / 100),
          usuario_nome: "NÃO EXIBIR COLABORADOR", observacao: "NÃO EXIBIR" }], []];
      }
      expect(q.sql).toContain("SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0))");
      const [inicio, fim] = q.params.filter(value => typeof value === "string") as string[];
      const rows = (options.contas ?? CONTAS).filter(row => ids.includes(row.hospital) && row.recebido >= inicio && row.recebido <= fim);
      if (q.sql.includes("GROUP BY")) {
        const grupos = [...new Set(rows.map(row => normalized(row.setor)))].map(id => {
          const group = rows.filter(row => normalized(row.setor) === id);
          return { id, totalContas: String(group.length), valorTotal: String(sumCents(group) / 100),
            emFila: String(group.filter(row => row.status === "fila").length),
            emAndamento: String(group.filter(row => row.status === "em_andamento").length),
            devolvidasErro: String(group.filter(row => row.status === "devolvido_erro").length), hospitalNome: "NÃO EXIBIR HOSPITAL" };
        });
        return [grupos, []];
      }
      return [[{ totalContas: String(rows.length), valorTotal: String(sumCents(rows) / 100),
        totalFaturadas: String(rows.filter(row => !["recepcao", "faturamento"].includes(row.setor)).length),
        totalEnviadas: String(rows.filter(row => normalized(row.setor) === "enviado_convenio").length),
        vencidas25d: String(rows.filter(row => row.vencida).length), sla60h: String(rows.filter(row => row.sla).length),
        devolvidasErro: String(rows.filter(row => row.status === "devolvido_erro").length),
        nomePaciente: "NÃO EXIBIR PACIENTE", numeroGuia: "NÃO EXIBIR", hospitais: ["NÃO EXIBIR"] }], []];
    }),
    insert: vi.fn(), update: vi.fn(), delete: vi.fn(), transaction: vi.fn(),
  };
  mocks.getDb.mockResolvedValue(db);
  return db;
}
function aggregateQueries(db: ReturnType<typeof fakeDb>) {
  return db.queries.filter(q => q.sql.includes("FROM fabrica_"));
}
function expectIds(db: ReturnType<typeof fakeDb>, ids: number[]) {
  const queries = aggregateQueries(db);
  expect(queries).toHaveLength(3);
  for (const q of queries) {
    expect(q.sql).toContain(`hospital_estabelecimento_id IN (${ids.map(() => "?").join(", ")})`);
    expect(q.params.filter(value => typeof value === "number")).toEqual(ids);
    expect(q.sql).not.toMatch(/\bJOIN\b|hospital_estabelecimento_id IN \(\)|hospital_estabelecimento_id = 2160001/);
    if (q.sql.includes("FROM fabrica_metas")) {
      expect(q.sql).toMatch(/WHERE \(m\.hospital_estabelecimento_id IN \([?, ]+\) OR m\.hospital_estabelecimento_id IS NULL\) AND m\.competencia = \?/);
      expect(q.params).toEqual([...ids, "2026-11"]);
    } else {
      expect(q.sql).not.toContain("IS NULL)");
      expect(q.params).toEqual([...ids, "2026-11-01 00:00:00", "2026-11-30 23:59:59"]);
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", SECRET);
  vi.stubEnv("DATABASE_URL", "");
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("TODOS: emissão admin explícita e token opaco v2 separado de v1", () => {
  it("emite v2 aleatório com escopo dinâmico, sem lista/nomes e validade exata", async () => {
    const db = fakeDb();
    const provider = vi.spyOn(hospitalScope, "resolverHospitaisAutorizados");
    const { api, setHeader } = caller(ADMIN);
    const a = await api.emitirLink(INPUT);
    const b = await api.emitirLink(INPUT);
    expect(a.token).not.toBe(b.token);
    expect(a.expiresAt).toBe(NOW + VALIDITY);
    expect(Object.keys(a).sort()).toEqual(["expiresAt", "token"]);
    expect(Buffer.from(a.token, "base64url")[0]).toBe(2);
    expect(a.token.length).toBeLessThanOrEqual(1200);
    expect(a.token).not.toContain("2026-11");
    expect(open(a.token)).toEqual({ v: 2, escopo: "todos", issuerId: 71, competencia: "2026-11", issuedAt: NOW,
      expiresAt: NOW + VALIDITY, nonce: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    expect(provider).toHaveBeenCalledWith(ADMIN, undefined, "visualizar");
    expect(mocks.verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, CENTRAL, "visualizar");
    expect(db.activeQueries[0].params).toEqual(["sim"]);
    expect(db.activeQueries[0].sql).not.toContain("nome");
    expect(db.execute).not.toHaveBeenCalled();
    for (const header of [["Cache-Control", "no-store"], ["Referrer-Policy", "no-referrer"], ["X-Robots-Tag", "noindex,nofollow"]]) {
      expect(setHeader).toHaveBeenCalledWith(...header);
    }
  });
  it.each([null, { id: 71, role: "user" }, { id: 71, role: "tasy_user" }, { id: 0, role: "admin" }])("não-admin/identidade inválida não emite %s", async user => {
    await expect(emitirLinkPainelTvPublico(user, INPUT)).rejects.toMatchObject(DENIED);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([
    { competencia: "2026-11" }, { escopo: "todos", competencia: "2026-11", hospitalEstabelecimentoId: 20 },
    { escopo: "todos", competencia: "2026-11", hospitalEstabelecimentoId: CENTRAL },
    { escopo: "todos", competencia: "2026-11", hospitalIds: [20, 99] },
    { escopo: "todos", competencia: "2026-11", issuerId: 99 },
    { escopo: "todos", competencia: "2026-11", role: "admin", permissoes: [CENTRAL] },
    { escopo: "todos", competencia: "2026-11", issuedAt: NOW, expiresAt: NOW + VALIDITY },
    JSON.parse('{"escopo":"todos","competencia":"2026-11","__proto__":{"hospitalEstabelecimentoId":20}}'),
    { escopo: "TODOS", competencia: "2026-11" }, { escopo: "todos OR 1=1", competencia: "2026-11" },
    { escopo: null, competencia: "2026-11" }, { escopo: true, competencia: "2026-11" },
    { escopo: "todos", competencia: "2026-11' OR 1=1" }, { escopo: "todos", competencia: "0000-01" },
    { escopo: "todos", competencia: "2026-13" }, { escopo: "todos", competencia: "2026-1" },
    { hospitalEstabelecimentoId: null, competencia: "2026-11" },
  ])("input ambíguo/malicioso é negado antes de banco %s", async input => {
    expect(emitirLinkPainelTvSchema.safeParse(input).success).toBe(false);
    await expect(caller(ADMIN).api.emitirLink(input as any)).rejects.toMatchObject(DENIED);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it.each([{ ativos: [] }, { ativos: [CENTRAL] }])("sem hospital ativo real %s não emite", async ({ ativos }) => {
    const db = fakeDb({ ativos });
    await expect(caller(ADMIN).api.emitirLink(INPUT)).rejects.toMatchObject(DENIED);
    expect(db.execute).not.toHaveBeenCalled();
  });
  it("admin não dispensa permissão central na emissão", async () => {
    const db = fakeDb();
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(false);
    await expect(caller(ADMIN).api.emitirLink(INPUT)).rejects.toMatchObject(DENIED);
    expect(db.select).not.toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
  });
  it.each([undefined, "", "curta", " ".repeat(32)])("v2 sem chave forte nunca usa fallback %s", async secret => {
    vi.stubEnv("JWT_SECRET", secret);
    await expect(emitirLinkPainelTvPublico(ADMIN, INPUT)).rejects.toMatchObject(DENIED);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
});

describe("TODOS: consumo somente agregado, IN parametrizado e metas uma única vez", () => {
  it("token realmente emitido aceita consumo anônimo e soma hospitais sem cadastros/individuais", async () => {
    const db = fakeDb();
    const provider = vi.spyOn(hospitalScope, "resolverHospitaisAutorizados");
    const link = await caller(ADMIN).api.emitirLink(INPUT);
    const { api, setHeader } = caller();
    const result = await api.consultarIndicadores({ token: link.token });
    expectIds(db, [20, 31]);
    expect(db.execute).toHaveBeenCalledTimes(4);
    expect(db.queries[0]).toMatchObject({ sql: "SELECT id, role FROM users WHERE id = ? LIMIT 1", params: [71] });
    expect(db.queries.some(q => q.sql.includes("FROM estabelecimentos"))).toBe(false);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider).toHaveLastReturnedWith(expect.any(Promise));
    expect(result).toMatchObject({ hospitalNome: "Todos os Hospitais", competencia: "2026-11", expiresAt: link.expiresAt,
      updatedAt: NOW, totalContas: 6, valorTotal: 445.67, totalFaturadas: 4, totalEnviadas: 3,
      vencidas25d: 2, sla60h: 2, devolvidasErro: 1, metaContas: 360, metaValor: 3600 });
    expect(result.setores).toHaveLength(6);
    expect(result.setores.find(s => s.id === "enviado_convenio")).toMatchObject({ totalContas: 3, valorTotal: 222.22 });
    expect(result.setores.find(s => s.id === "faturamento")).toMatchObject({ totalContas: 1, valorTotal: 0, devolvidasErro: 1 });
    expect(result.setores.find(s => s.id === "limpeza_prontuario")).toMatchObject({ totalContas: 0, valorTotal: 0 });
    expect(result.setores.reduce((n, s) => n + s.totalContas, 0)).toBe(result.totalContas);
    expect(Math.round(result.setores.reduce((n, s) => n + s.valorTotal, 0) * 100)).toBe(44567);
    expect(Object.keys(result).sort()).toEqual(["hospitalNome", "competencia", "updatedAt", "expiresAt", "totalContas", "valorTotal",
      "totalFaturadas", "totalEnviadas", "metaContas", "metaValor", "vencidas25d", "sla60h", "devolvidasErro", "setores"].sort());
    for (const setor of result.setores) expect(Object.keys(setor).sort()).toEqual(["id", "nome", "totalContas", "valorTotal", "emFila", "emAndamento", "devolvidasErro"].sort());
    expect(JSON.stringify(result)).not.toMatch(/NÃO EXIBIR|Hospital Sintético|hospitalId|hospitalEstabelecimento|hospitais|nomePaciente|numeroGuia|usuario_nome|observacao|issuerId|nonce|password|email|contas":/);
    for (const q of db.queries) expect(q.sql).not.toMatch(/SELECT\s+\*|nome_paciente|numero_guia|usuario_nome|observacao|fabrica_historico|JOIN|e\.nome/);
    for (const operation of [db.insert, db.update, db.delete, db.transaction]) expect(operation).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  });
  it("metas globais NULL e específicas são somadas uma vez; central não é meta global no contrato autenticado", async () => {
    const db = fakeDb({ metas: METAS, contas: [...CONTAS, ...CONTAS, ...CONTAS] });
    const result = await consultarIndicadoresPainelTvPublico({ token: seal() });
    expect(result.totalContas).toBe(18);
    expect(result.metaContas).toBe(360);
    expect(result.metaValor).toBe(3600);
    const metas = aggregateQueries(db).find(q => q.sql.includes("FROM fabrica_metas"))!;
    expect(metas.sql).not.toMatch(/JOIN|GROUP BY|DISTINCT/);
    expect(metas.params).not.toContain(CENTRAL);
    expect(metas.params).not.toContain("PERFIL");
    expect((metas.sql.match(/hospital_estabelecimento_id IS NULL/g) ?? [])).toHaveLength(1);
  });
  it("TODOS aceita singleton autorizado, mas continua sem expor nome ou converter token para v1", async () => {
    const db = fakeDb({ ativos: [20, CENTRAL] });
    const token = seal();
    const result = await consultarIndicadoresPainelTvPublico({ token });
    expect(result.hospitalNome).toBe("Todos os Hospitais");
    expect(result.totalContas).toBe(2);
    expect(result.metaContas).toBe(330);
    expectIds(db, [20]);
    expect(open(token).v).toBe(2);
    expect(db.queries.some(q => q.sql.includes("FROM estabelecimentos"))).toBe(false);
  });
  it("conjunto declarado TODOS é dinâmico: reduz e expande somente com hospitais ativos atuais", async () => {
    const db = fakeDb();
    const link = await emitirLinkPainelTvPublico(ADMIN, INPUT);
    const cases = [
      { ativos: [20, 31, CENTRAL], ids: [20, 31], contas: 6, metas: 360 },
      { ativos: [31, CENTRAL], ids: [31], contas: 4, metas: 330 },
      { ativos: [44, 31, 20, CENTRAL], ids: [20, 31, 44], contas: 7, metas: 400 },
    ];
    for (const current of cases) {
      db.setAtivos(current.ativos);
      db.queries.length = 0;
      const result = await consultarIndicadoresPainelTvPublico({ token: link.token });
      expectIds(db, current.ids);
      expect(result.totalContas).toBe(current.contas);
      expect(result.metaContas).toBe(current.metas);
      expect(result.hospitalNome).toBe("Todos os Hospitais");
    }
    expect(db.select).toHaveBeenCalledTimes(4);
    // 2 verificações explícita/helper por request, sem autorização cacheada.
    expect(mocks.verificarPermissaoEstabelecimento.mock.calls.filter(call => call[1] === CENTRAL)).toHaveLength(8);
    expect(open(link.token)).not.toHaveProperty("hospitalIds");
  });
  it("ausência de contas/metas autorizadas produz zeros genuínos e seis setores", async () => {
    const db = fakeDb({ contas: [], metas: [] });
    const result = await consultarIndicadoresPainelTvPublico({ token: seal() });
    expectIds(db, [20, 31]);
    for (const key of ["totalContas", "valorTotal", "totalFaturadas", "totalEnviadas", "metaContas", "metaValor", "vencidas25d", "sla60h", "devolvidasErro"] as const) expect(result[key]).toBe(0);
    expect(result.setores).toHaveLength(6);
    for (const setor of result.setores) expect(setor).toMatchObject({ totalContas: 0, valorTotal: 0, emFila: 0, emAndamento: 0, devolvidasErro: 0 });
  });
  it("v1 pré-existente continua singleton e não absorve globais ou novos hospitais", async () => {
    const db = fakeDb({ ativos: [20, 31, 44, CENTRAL] });
    const legacy = { v: 1, issuerId: 71, hospitalId: 20, competencia: "2026-11", issuedAt: NOW,
      expiresAt: NOW + VALIDITY, nonce: randomBytes(16).toString("base64url") };
    const result = await consultarIndicadoresPainelTvPublico({ token: seal(legacy, 1) });
    expect(result.hospitalNome).toBe("Hospital Sintético 20");
    expect(result.totalContas).toBe(2);
    expect(result.valorTotal).toBe(100);
    expect(result.metaContas).toBe(30);
    expect(result.metaValor).toBe(300);
    for (const q of aggregateQueries(db)) {
      expect(q.sql).toContain("hospital_estabelecimento_id = ?");
      expect(q.sql).not.toContain("hospital_estabelecimento_id IN");
      expect(q.sql).not.toContain("hospital_estabelecimento_id IS NULL");
      expect(q.params.filter(value => typeof value === "number")).toEqual([20]);
    }
  });
});

describe("TODOS: revalidação, revogação e provider inválido falham fechados", () => {
  it.each([{ ativos: [] }, { ativos: [CENTRAL] }])("link emitido perde todos os hospitais ativos e nega sem SQL agregado %s", async ({ ativos }) => {
    const db = fakeDb();
    const link = await emitirLinkPainelTvPublico(ADMIN, INPUT);
    await consultarIndicadoresPainelTvPublico({ token: link.token });
    db.setAtivos(ativos);
    db.queries.length = 0;
    await expect(caller().api.consultarIndicadores({ token: link.token })).rejects.toMatchObject(INVALID);
    expect(db.queries).toHaveLength(1);
    expect(aggregateQueries(db)).toHaveLength(0);
  });
  it.each([[], [{ id: 71, role: "user" }], [{ id: 71, role: "tasy_user" }], [{ id: 99, role: "admin" }]].map(issuer => ({ issuer })))("emissor inexistente/revogado/substituído nega antes do helper %s", async ({ issuer }) => {
    const db = fakeDb();
    const link = await emitirLinkPainelTvPublico(ADMIN, INPUT);
    db.setIssuer(issuer);
    db.select.mockClear();
    const provider = vi.spyOn(hospitalScope, "resolverHospitaisAutorizados");
    await expect(caller().api.consultarIndicadores({ token: link.token })).rejects.toMatchObject(INVALID);
    expect(db.queries).toHaveLength(1);
    expect(db.select).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });
  it("perda da permissão central revoga link v2 a cada consumo", async () => {
    const db = fakeDb();
    const link = await emitirLinkPainelTvPublico(ADMIN, INPUT);
    await consultarIndicadoresPainelTvPublico({ token: link.token });
    db.queries.length = 0;
    db.select.mockClear();
    mocks.verificarPermissaoEstabelecimento.mockImplementation(async (_user, id) => id !== CENTRAL);
    await expect(caller().api.consultarIndicadores({ token: link.token })).rejects.toMatchObject(INVALID);
    expect(db.queries).toHaveLength(1);
    expect(db.select).not.toHaveBeenCalled();
  });
  it.each([[], [20, 20], [CENTRAL], [20, CENTRAL], ["20"], [0], [-1], [1.5], [NaN], [Infinity], [Number.MAX_SAFE_INTEGER + 1], null, undefined, {}, new Set([20])].map(invalidIds => ({ invalidIds })))("provider fora do contrato %s não emite nem consulta agregados", async ({ invalidIds }) => {
    const db = fakeDb();
    const provider = vi.spyOn(hospitalScope, "resolverHospitaisAutorizados").mockResolvedValue(invalidIds as any);
    await expect(emitirLinkPainelTvPublico(ADMIN, INPUT)).rejects.toMatchObject(DENIED);
    await expect(caller().api.consultarIndicadores({ token: seal() })).rejects.toMatchObject(INVALID);
    expect(provider).toHaveBeenCalledWith(ADMIN, undefined, "visualizar");
    expect(db.queries).toHaveLength(1);
    expect(aggregateQueries(db)).toHaveLength(0);
  });
  it("falha de provider não expõe causa e não fabrica zero de sucesso", async () => {
    const db = fakeDb();
    vi.spyOn(hospitalScope, "resolverHospitaisAutorizados").mockRejectedValue(new Error("SQL sintético hospital secreto usuario=71"));
    try { await caller().api.consultarIndicadores({ token: seal() }); expect.fail("deveria negar"); }
    catch (error) {
      expect(error).toMatchObject(INVALID);
      expect((error as any).cause).toBeUndefined();
      expect(String(error)).not.toMatch(/SQL|secreto|71/);
    }
    expect(aggregateQueries(db)).toHaveLength(0);
  });
  it("central explícita ainda é revalidada se provider global for defeituoso", async () => {
    const db = fakeDb();
    vi.spyOn(hospitalScope, "resolverHospitaisAutorizados").mockResolvedValue([20, 31]);
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(false);
    await expect(emitirLinkPainelTvPublico(ADMIN, INPUT)).rejects.toMatchObject(DENIED);
    await expect(consultarIndicadoresPainelTvPublico({ token: seal() })).rejects.toMatchObject(INVALID);
    expect(aggregateQueries(db)).toHaveLength(0);
  });
});

describe("TODOS: autenticação criptográfica/contrato v2 antes de qualquer leitura", () => {
  it.each([
    { escopo: "hospital" }, { escopo: "TODOS" }, { escopo: undefined }, { hospitalId: 20 }, { hospitalIds: [20, 31] },
    { hospitalEstabelecimentoId: CENTRAL }, { permissoes: [20, 31] }, { v: 1 }, { v: 3 }, { issuerId: "71" },
    { competencia: "2026-13" }, { competencia: "0000-01" }, { issuedAt: NOW + 1, expiresAt: NOW + VALIDITY + 1 },
    { expiresAt: NOW }, { expiresAt: NOW + VALIDITY + 1 }, { nonce: "" }, { nomePaciente: "NÃO EXIBIR" },
  ])("payload v2 autenticado mas inválido nega sem banco %s", async overrides => {
    await expect(caller().api.consultarIndicadores({ token: seal(payloadTodos(overrides)) })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it("troca de byte de versão/ciphertext/IV/tag nega antes de leituras", async () => {
    const bytes = Buffer.from(seal(), "base64url");
    for (const position of [0, 1, 13, 29, bytes.length - 1]) {
      const changed = Buffer.from(bytes);
      changed[position] ^= 1;
      await expect(consultarIndicadoresPainelTvPublico({ token: changed.toString("base64url") })).rejects.toMatchObject(INVALID);
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([1, 3])("v2 não permite envelope de outra versão %s", async version => {
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(payloadTodos(), version) })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("domínio v1 não autentica conteúdo de v2", async () => {
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(payloadTodos(), 2, domain(1)) })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("v1 opaco no domínio v2 não pode ser reinterpretado como hospital/TODOS", async () => {
    const legacy = { ...payloadTodos(), v: 1, hospitalId: 20 };
    delete (legacy as any).escopo;
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(legacy, 2) })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([undefined, "", "curta", "outra-chave-sintetica-forte-distinta-0123456789"])("chave v2 removida/rotacionada nega antes do banco %s", async secret => {
    const token = seal();
    vi.stubEnv("JWT_SECRET", secret);
    await expect(consultarIndicadoresPainelTvPublico({ token })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("expiração exata de 30 dias nega antes do banco", async () => {
    const token = seal();
    vi.setSystemTime(NOW + VALIDITY);
    await expect(consultarIndicadoresPainelTvPublico({ token })).rejects.toMatchObject(INVALID);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("expiração durante leitura nega antes de devolver DTO", async () => {
    const db = fakeDb();
    const original = db.execute.getMockImplementation()!;
    db.execute.mockImplementation(async query => {
      const result = await original(query);
      if (render(query).sql.includes("FROM fabrica_metas")) vi.setSystemTime(NOW + VALIDITY);
      return result;
    });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal() })).rejects.toMatchObject(INVALID);
  });
  it("limite v2 permanece 10/min/token, antes do banco e com erro sanitizado", async () => {
    const db = fakeDb();
    const token = seal();
    for (let i = 0; i < 10; i++) await caller().api.consultarIndicadores({ token });
    const calls = db.execute.mock.calls.length;
    await expect(caller().api.consultarIndicadores({ token })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS", message: "Limite de consultas da TV excedido. Tente novamente em instantes." });
    expect(db.execute).toHaveBeenCalledTimes(calls);
    vi.setSystemTime(NOW + 60000);
    await caller().api.consultarIndicadores({ token });
    expect(db.execute).toHaveBeenCalledTimes(calls + 4);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import { estabelecimentos } from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn() }));
vi.mock("./db", () => ({ ...mocks, verificarAcessoModulo: vi.fn() }));
import {
  consultarIndicadoresPainelTvPublico,
  criarLimitadorPainelTvPublico,
  emitirLinkPainelTvPublico,
  MENSAGEM_LINK_TV_INVALIDO,
} from "./fabricaPainelTvPublico";
import { fabricaPainelTvPublicoRouter } from "./routers/fabricaPainelTvPublicoRouter";

const SECRET = "chave-sintetica-exclusiva-de-teste-tv-publico-0123456789";
const DOMAIN = "safatle:tv-public:v1";
const NOW = new Date("2026-11-17T12:00:00Z").getTime();
const VALIDITY = 30 * 24 * 60 * 60 * 1000;
const ADMIN = { id: 71, role: "admin" };
const INVALID = { code: "NOT_FOUND", message: MENSAGEM_LINK_TV_INVALIDO };
const dialect = new MySqlDialect();
const render = (query: any) => dialect.sqlToQuery(query);

function syntheticPayload(overrides: Record<string, unknown> = {}) {
  return { v: 1, issuerId: 71, hospitalId: 20, competencia: "2026-11", issuedAt: NOW,
    expiresAt: NOW + VALIDITY, nonce: randomBytes(16).toString("base64url"), ...overrides };
}
function seal(payload: unknown, purpose = DOMAIN, secret = SECRET, version = 1) {
  const key = createHash("sha256").update(purpose).update("\0").update(secret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([version]), iv, cipher.getAuthTag(), body]).toString("base64url");
}
function open(token: string) {
  const bytes = Buffer.from(token, "base64url");
  const key = createHash("sha256").update(DOMAIN).update("\0").update(SECRET).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(1, 13));
  decipher.setAAD(Buffer.from(DOMAIN));
  decipher.setAuthTag(bytes.subarray(13, 29));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString("utf8"));
}

function fakeDb(options: {
  ativos?: number[]; issuer?: unknown; totais?: Record<string, unknown>; grupos?: Record<string, unknown>[];
  metas?: Record<string, unknown>; executeError?: Error;
} = {}) {
  const queries: ReturnType<typeof render>[] = [];
  const db = {
    queries,
    select: vi.fn((projection: unknown) => ({
      from: vi.fn((table: unknown) => ({
        where: vi.fn(async (condition: any) => {
          expect(table).toBe(estabelecimentos);
          expect(Object.keys(projection as object)).toEqual(["id"]);
          const rendered = render(condition);
          expect(rendered.params).toContain("sim");
          const hospitalId = rendered.params.find(value => typeof value === "number");
          return (options.ativos ?? [20, 31]).includes(hospitalId as number) ? [{ id: hospitalId }] : [];
        }),
      })),
    })),
    execute: vi.fn(async (query: any) => {
      const rendered = render(query);
      queries.push(rendered);
      if (options.executeError) throw options.executeError;
      expect(rendered.sql.trim()).toMatch(/^SELECT\b/);
      if (rendered.sql.includes("FROM users")) return [[options.issuer ?? { id: 71, role: "admin" }], []];
      if (rendered.sql.includes("FROM estabelecimentos")) return [[{ nome: `Hospital Sintético ${rendered.params[0]}`, name: "NÃO EXIBIR" }], []];
      if (rendered.sql.includes("FROM fabrica_metas")) return [[{ metaContas: "80", metaValor: "10000.25", observacao: "NÃO EXIBIR", ...(options.metas ?? {}) }], []];
      if (rendered.sql.includes("GROUP BY")) return [options.grupos ?? [
        { id: "recepcao", totalContas: "2", valorTotal: "100", emFila: "1", emAndamento: "1", devolvidasErro: "0", nomePaciente: "NÃO EXIBIR" },
        { id: "enviado_convenio", totalContas: "3", valorTotal: "0.00", emFila: "0", emAndamento: "0", devolvidasErro: "0", numeroGuia: "NÃO EXIBIR" },
      ], []];
      return [[{ totalContas: "5", valorTotal: "100.00", totalFaturadas: "3", totalEnviadas: "3",
        vencidas25d: "1", sla60h: "1", devolvidasErro: "0", nomePaciente: "NÃO EXIBIR", contas: ["NÃO EXIBIR"],
        ...(options.totais ?? {}) }], []];
    }),
    insert: vi.fn(), update: vi.fn(), delete: vi.fn(), transaction: vi.fn(),
  };
  mocks.getDb.mockResolvedValue(db);
  return db;
}
function caller(user: unknown = null) {
  const setHeader = vi.fn();
  return { setHeader, api: fabricaPainelTvPublicoRouter.createCaller({ user, req: {}, res: { setHeader } } as any) };
}
async function noReads(token: unknown) {
  await expect(consultarIndicadoresPainelTvPublico({ token } as any)).rejects.toMatchObject(INVALID);
  expect(mocks.getDb).not.toHaveBeenCalled();
  expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("JWT_SECRET", SECRET);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("emissão TV pública: somente admin e um hospital ativo específico", () => {
  it("emite payload v1 opaco e aleatório, hospital/competência fixos e validade exata de 30 dias", async () => {
    const db = fakeDb();
    const { api, setHeader } = caller(ADMIN);
    const input = { hospitalEstabelecimentoId: 20, competencia: "2026-11" };
    const link = await api.emitirLink(input);
    const segundo = await api.emitirLink(input);
    expect(Object.keys(link).sort()).toEqual(["expiresAt", "token"]);
    expect(link.expiresAt).toBe(NOW + VALIDITY);
    expect(link.token).not.toBe(segundo.token);
    expect(link.token.length).toBeLessThanOrEqual(1200);
    expect(link.token).not.toContain("2026-11");
    expect(open(link.token)).toEqual({ v: 1, issuerId: 71, hospitalId: 20, competencia: "2026-11", issuedAt: NOW,
      expiresAt: NOW + VALIDITY, nonce: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    expect(mocks.verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, 2160001, "visualizar");
    expect(mocks.verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, 20, "visualizar");
    expect(db.select).toHaveBeenCalled();
    expect(db.execute).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(db.insert).not.toHaveBeenCalled();
  });
  it.each([null, { id: 71, role: "user" }, { id: 71, role: "tasy_user" }])("anônimo/não-admin negado sem banco: %s", async user => {
    await expect(caller(user).api.emitirLink({ hospitalEstabelecimentoId: 20, competencia: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it.each([2160001, 0, -1, 1.5, Infinity, NaN])("nega hospital central/todos/não-inteiro %s", async hospitalEstabelecimentoId => {
    await expect(caller(ADMIN).api.emitirLink({ hospitalEstabelecimentoId, competencia: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each(["2026-00", "2026-13", "2026-1", "2026/11", "2026-11-01", " 2026-11", "0000-01"])('recusa competência não estrita "%s"', async competencia => {
    await expect(caller(ADMIN).api.emitirLink({ hospitalEstabelecimentoId: 20, competencia })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it.each([2160001, 20])("admin não dispensa permissão Central/hospital %s", async negado => {
    fakeDb();
    mocks.verificarPermissaoEstabelecimento.mockImplementation(async (_user, hospital) => hospital !== negado);
    await expect(emitirLinkPainelTvPublico(ADMIN, { hospitalEstabelecimentoId: 20, competencia: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("hospital inativo não emite mesmo para admin", async () => {
    fakeDb({ ativos: [31] });
    await expect(caller(ADMIN).api.emitirLink({ hospitalEstabelecimentoId: 20, competencia: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it.each(["", "curta", "x".repeat(31), " ".repeat(32)])("chave ausente/fraca nunca tem fallback (%s)", async key => {
    vi.stubEnv("JWT_SECRET", key);
    await expect(emitirLinkPainelTvPublico(ADMIN, { hospitalEstabelecimentoId: 20, competencia: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
});

describe("token: autenticidade, finalidade, expiração e campos antes de qualquer SELECT", () => {
  it.each(["", "aaa", "v1.a.b", "not/token", "x".repeat(1201), null, 10])("malformado é NOT_FOUND genérico, sem leituras (%s)", async token => noReads(token));
  it("alteração de ciphertext/IV/tag e versão é negada sem leituras", async () => {
    const original = Buffer.from(seal(syntheticPayload()), "base64url");
    for (const position of [0, 1, 13, 29, original.length - 1]) {
      const changed = Buffer.from(original); changed[position] ^= 1;
      await noReads(changed.toString("base64url"));
    }
  });
  it("purpose de outro token não serve para TV", async () => noReads(seal(syntheticPayload(), "safatle:outro:v1")));
  it("padding base64 alternativo não cria outra identidade para escapar do limiter", async () => noReads(`${seal(syntheticPayload())}=`));
  it("JWT/string legível nunca aceito", async () => noReads(Buffer.from(JSON.stringify(syntheticPayload())).toString("base64url")));
  it.each([
    { v: 2 }, { purpose: "outro" }, { issuerId: "71" }, { issuerId: 0 }, { issuerId: 1.5 },
    { hospitalId: 2160001 }, { hospitalId: 0 }, { hospitalId: 1.5 }, { competencia: "2026-13" },
    { issuedAt: NOW + 1, expiresAt: NOW + VALIDITY + 1 }, { expiresAt: NOW }, { issuedAt: NOW - VALIDITY, expiresAt: NOW },
    { expiresAt: NOW + VALIDITY + 1 }, { issuedAt: null }, { expiresAt: "123" }, { nonce: "" },
    { nonce: "x".repeat(21) }, { nonce: "x".repeat(23) }, { nomePaciente: "não pode existir" },
  ])("payload autenticado mas inválido %s não lê banco", async overrides => noReads(seal(syntheticPayload(overrides))));
  it("nega exatamente em expiresAt", async () => {
    const token = seal(syntheticPayload());
    vi.setSystemTime(NOW + VALIDITY);
    await noReads(token);
  });
  it.each(["", "curta", "x".repeat(31), "outra-chave-sintetica-de-32-ou-mais-caracteres"])("chave removida/rotacionada invalida links sem banco (%s)", async key => {
    const token = seal(syntheticPayload()); vi.stubEnv("JWT_SECRET", key); await noReads(token);
  });
  it("router público sanitiza também erros de parser e aplica headers em falhas", async () => {
    const { api, setHeader } = caller();
    for (const input of [{ token: "x".repeat(1201) }, { token: 1 }, {}, { token: "abc", hospitalId: 31 }]) {
      await expect(api.consultarIndicadores(input as any)).rejects.toMatchObject(INVALID);
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer");
    expect(setHeader).toHaveBeenCalledWith("X-Robots-Tag", "noindex,nofollow");
    expect(fabricaPainelTvPublicoRouter._def.procedures.consultarIndicadores._def.type).toBe("mutation");
  });
});

describe("consulta pública: revalidação a cada POST, agregados somente e whitelist", () => {
  it("consulta anônima aceita o token realmente emitido pelo admin sem transformá-lo", async () => {
    fakeDb();
    const link = await caller(ADMIN).api.emitirLink({ hospitalEstabelecimentoId: 20, competencia: "2026-11" });
    const result = await caller().api.consultarIndicadores({ token: link.token });
    expect(result.expiresAt).toBe(link.expiresAt);
    expect(result.hospitalNome).toBe("Hospital Sintético 20");
    expect(result.competencia).toBe("2026-11");
  });
  it("JWT_SECRET literalmente ausente impede emissão e consulta antes de qualquer leitura", async () => {
    const token = seal(syntheticPayload());
    vi.stubEnv("JWT_SECRET", undefined);
    await noReads(token);
    await expect(emitirLinkPainelTvPublico(ADMIN, { hospitalEstabelecimentoId: 20, competencia: "2026-11" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("anônimo consulta sem middleware autenticado e recebe exatamente o DTO autorizado", async () => {
    const db = fakeDb();
    const { api, setHeader } = caller();
    const result = await api.consultarIndicadores({ token: seal(syntheticPayload()) });
    expect(Object.keys(result).sort()).toEqual([
      "hospitalNome", "competencia", "updatedAt", "expiresAt", "totalContas", "valorTotal", "totalFaturadas", "totalEnviadas",
      "metaContas", "metaValor", "vencidas25d", "sla60h", "devolvidasErro", "setores",
    ].sort());
    expect(result.hospitalNome).toBe("Hospital Sintético 20");
    expect(result.competencia).toBe("2026-11");
    expect(result.updatedAt).toBe(NOW);
    expect(result.metaContas).toBe(80);
    expect(result.metaValor).toBe(10000.25);
    expect(result.setores).toHaveLength(6);
    for (const setor of result.setores) expect(Object.keys(setor).sort()).toEqual(["id", "nome", "totalContas", "valorTotal", "emFila", "emAndamento", "devolvidasErro"].sort());
    expect(JSON.stringify(result)).not.toMatch(/NÃO EXIBIR|nomePaciente|numeroGuia|observacao|password|issuer|nonce|email|usuario|faturista|pacientes/);
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
    expect(db.insert).not.toHaveBeenCalled(); expect(db.update).not.toHaveBeenCalled(); expect(db.delete).not.toHaveBeenCalled(); expect(db.transaction).not.toHaveBeenCalled();
    expect(db.execute).toHaveBeenCalledTimes(5);
    expect(db.queries[0].sql).toMatch(/SELECT id, role FROM users WHERE id = \?/);
    expect(db.queries[0].params).toEqual([71]);
    for (const { sql } of db.queries) expect(sql).not.toMatch(/SELECT\s+(?:\w+\.)?\*|nome_paciente|numero_guia|usuario_nome|observacao|fabrica_erros|historico|contas_convenio/);
  });
  it.each([{ id: 71, role: "user" }, { id: 71, role: "tasy_user" }, { id: 99, role: "admin" }])("emissor revogado/substituído negado antes de ler hospital/agregados (%s)", async issuer => {
    const db = fakeDb({ issuer });
    await expect(caller().api.consultarIndicadores({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
    expect(db.execute).toHaveBeenCalledTimes(1); expect(db.select).not.toHaveBeenCalled();
    expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it("emissor inexistente negado antes de ler hospital/agregados", async () => {
    const db = fakeDb(); db.execute.mockResolvedValueOnce([[], []]);
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
  it.each([2160001, 20])("perda de permissão Central/hospital %s invalida link já emitido", async revoked => {
    const db = fakeDb(); const token = seal(syntheticPayload());
    await consultarIndicadoresPainelTvPublico({ token });
    db.execute.mockClear();
    mocks.verificarPermissaoEstabelecimento.mockImplementation(async (_user, hospital) => hospital !== revoked);
    await expect(consultarIndicadoresPainelTvPublico({ token })).rejects.toMatchObject(INVALID);
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
  it("hospital desativado invalida link sem buscar agregados", async () => {
    const db = fakeDb({ ativos: [31] });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
  it("sem cache: cada request consulta papel, Central e hospital ativo novamente", async () => {
    const db = fakeDb(); const token = seal(syntheticPayload());
    await consultarIndicadoresPainelTvPublico({ token }); await consultarIndicadoresPainelTvPublico({ token });
    expect(db.execute).toHaveBeenCalledTimes(10);
    expect(db.select).toHaveBeenCalledTimes(2);
    expect(mocks.verificarPermissaoEstabelecimento.mock.calls.filter(call => call[1] === 2160001)).toHaveLength(2);
    expect(mocks.verificarPermissaoEstabelecimento.mock.calls.filter(call => call[1] === 20)).toHaveLength(4);
  });
  it("dois hospitais têm SQL parametrizada singleton, competência e metas independentes", async () => {
    const db = fakeDb();
    for (const hospitalId of [20, 31]) {
      db.queries.length = 0;
      const result = await consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload({ hospitalId })) });
      expect(result.hospitalNome).toBe(`Hospital Sintético ${hospitalId}`);
      for (const query of db.queries.filter(q => q.sql.includes("FROM fabrica_"))) {
        expect(query.sql).toContain("hospital_estabelecimento_id = ?");
        expect(query.params).toContain(hospitalId);
        expect(query.params).not.toContain(hospitalId === 20 ? 31 : 20);
        expect(query.sql).not.toMatch(/hospital_estabelecimento_id IS NULL|competencia = 'PERFIL'/);
        if (query.sql.includes("FROM fabrica_metas")) {
          expect(query.params).toEqual([hospitalId, "2026-11"]);
          expect(query.sql).toMatch(/SUM\(m.meta_quantidade_contas\)/);
          expect(query.sql).toMatch(/SUM\(m.meta_valor_faturado\)/);
        } else {
          expect(query.params).toContain("2026-11-01 00:00:00");
          expect(query.params).toContain("2026-11-30 23:59:59");
        }
      }
    }
  });
  it.each([["2024-02", "2024-02-29 23:59:59"], ["2100-02", "2100-02-28 23:59:59"], ["2026-12", "2026-12-31 23:59:59"]])("escopo mensal estrito %s", async (competencia, fim) => {
    const db = fakeDb(); await consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload({ competencia })) });
    expect(db.queries.find(q => q.sql.includes("FROM fabrica_contas"))?.params).toContain(fim);
  });
  it("zero final genuíno preservado: COALESCE null-only em totais e setores sem double count", async () => {
    const db = fakeDb({ totais: { valorTotal: "0.00" } });
    const result = await consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) });
    expect(result.valorTotal).toBe(0);
    const enviado = result.setores.find(s => s.id === "enviado_convenio")!;
    expect(enviado.valorTotal).toBe(0); expect(enviado.totalContas).toBe(3);
    expect(result.setores.filter(s => ["recursos", "finalizado", "enviado_convenio"].includes(s.id))).toHaveLength(1);
    for (const query of db.queries.filter(q => q.sql.includes("FROM fabrica_contas"))) {
      expect(query.sql).toContain("SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0))");
      expect(query.sql).not.toMatch(/valor_faturado_final > 0|JOIN/);
    }
    const grouped = db.queries.find(q => q.sql.includes("GROUP BY"))!;
    expect(grouped.sql).toContain("IN ('enviado_convenio', 'recursos', 'finalizado')");
    expect(grouped.sql).toContain("THEN 'enviado_convenio' ELSE fc.setor_atual END");
  });
  it("SQL segue prazos estritos, datas válidas e estados do helper, sem datas ausentes/futuras alertadas", async () => {
    const db = fakeDb(); await consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) });
    const query = db.queries.find(q => q.sql.includes("AS vencidas25d"))!.sql;
    expect(query).toContain("fc.data_alta IS NOT NULL");
    expect(query).toContain("YEAR(fc.data_alta) BETWEEN 1 AND 9999");
    expect(query).toContain("MONTH(fc.data_alta) BETWEEN 1 AND 12");
    expect(query).toContain("DAY(fc.data_alta) BETWEEN 1 AND DAY(LAST_DAY(CONCAT(");
    expect(query).toContain("fc.data_recebimento_safatle IS NOT NULL");
    expect(query).toContain("DATEDIFF(CURRENT_DATE(), fc.data_alta) > 25");
    expect(query).toContain("fc.setor_atual NOT IN ('enviado_convenio', 'recursos', 'finalizado')");
    expect(query).toContain("fc.setor_atual IN ('recepcao', 'faturamento') AND fc.status_setor <> 'concluido'");
    expect(query).toContain("TIMESTAMPDIFF(HOUR, fc.data_recebimento_safatle, CURRENT_TIMESTAMP()) > 60");
    expect(query).not.toContain(">= 25"); expect(query).not.toContain(">= 60");
  });
  it.each([null, undefined, "", "abc", "1oops", "1,2", "1e3", true, {}, NaN, Infinity])("aggregate inválido %s não vira zero silencioso", async value => {
    fakeDb({ totais: { valorTotal: value } });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1])("contagem inválida %s falha fechada", async value => {
    fakeDb({ totais: { totalContas: value } });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it("metas malformadas falham fechadas", async () => {
    fakeDb({ metas: { metaValor: null } });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it.each(["recursos", "<script>", "paciente"])("setor arbitrário/sem normalização SQL %s não entra na saída", async id => {
    fakeDb({ grupos: [{ id, totalContas: 1, valorTotal: 0, emFila: 0, emAndamento: 0, devolvidasErro: 0 }] });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it("grupo com número malformado ou duplicado não vira zero", async () => {
    fakeDb({ grupos: [{ id: "recepcao", totalContas: null, valorTotal: 0, emFila: 0, emAndamento: 0, devolvidasErro: 0 }] });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
    fakeDb({ grupos: [{ id: "recepcao" }, { id: "recepcao" }] });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it("erros de banco e causas não vazam SQL, credenciais, emissor ou configuração", async () => {
    fakeDb({ executeError: new Error("mysql://segredo@servidor/paciente tabela inexistente issuerId=71") });
    try { await caller().api.consultarIndicadores({ token: seal(syntheticPayload()) }); expect.fail("deveria negar"); }
    catch (error) { expect(error).toMatchObject(INVALID); expect((error as TRPCError).cause).toBeUndefined(); expect(String(error)).not.toMatch(/mysql|segredo|servidor|paciente|71/); }
  });
  it("db indisponível nunca gera DTO zero de sucesso", async () => {
    mocks.getDb.mockResolvedValue(null);
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it("resultado SQL malformado é genérico, não esconde corrupção como []", async () => {
    const db = fakeDb(); db.execute.mockResolvedValueOnce({ malformed: true });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
  it("expiração durante a leitura também nega resposta", async () => {
    const db = fakeDb(); const original = db.execute.getMockImplementation()!;
    db.execute.mockImplementation(async query => { const result = await original(query); vi.setSystemTime(NOW + VALIDITY); return result; });
    await expect(consultarIndicadoresPainelTvPublico({ token: seal(syntheticPayload()) })).rejects.toMatchObject(INVALID);
  });
});

describe("limitação local bounded: 10/min/token e máximo 200 buckets, sem cache/timer", () => {
  it("10 requests permitidos; décimo primeiro TOO_MANY_REQUESTS; recupera após 60s", () => {
    const limiter = criarLimitadorPainelTvPublico();
    for (let i = 0; i < 10; i++) limiter.consumir("token-sintetico", NOW);
    expect(() => limiter.consumir("token-sintetico", NOW + 59999)).toThrowError(TRPCError);
    try { limiter.consumir("token-sintetico", NOW); } catch (error) { expect(error).toMatchObject({ code: "TOO_MANY_REQUESTS" }); }
    limiter.consumir("token-sintetico", NOW + 60000);
    expect(limiter.tamanho).toBe(1);
  });
  it("não permite rajada 20 em virada de janela fixa; usa janela deslizante", () => {
    const limiter = criarLimitadorPainelTvPublico();
    limiter.consumir("token", NOW);
    for (let i = 0; i < 9; i++) limiter.consumir("token", NOW + 59000);
    limiter.consumir("token", NOW + 60000);
    expect(() => limiter.consumir("token", NOW + 60001)).toThrowError(TRPCError);
  });
  it("máximo 200; capacidade cheia nega novo bucket e não evacua ativo para contornar limite", () => {
    const limiter = criarLimitadorPainelTvPublico();
    for (let i = 0; i < 200; i++) limiter.consumir(`token-${i}`, NOW);
    for (let i = 0; i < 9; i++) limiter.consumir("token-0", NOW);
    expect(limiter.tamanho).toBe(200);
    for (let i = 200; i < 500; i++) expect(() => limiter.consumir(`token-${i}`, NOW)).toThrowError(TRPCError);
    expect(limiter.tamanho).toBe(200);
    expect(() => limiter.consumir("token-0", NOW)).toThrowError(TRPCError);
    limiter.consumir("novo", NOW + 60000); expect(limiter.tamanho).toBe(1);
  });
  it("endpoint aceita ritmo 30s + retry, sem cache e sem consumir banco quando limitado", async () => {
    const db = fakeDb(); const token = seal(syntheticPayload());
    for (let i = 0; i < 10; i++) await caller().api.consultarIndicadores({ token });
    const before = db.execute.mock.calls.length;
    await expect(caller().api.consultarIndicadores({ token })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS", message: expect.not.stringMatching(/SQL|hospital|issuer|token/) });
    expect(db.execute).toHaveBeenCalledTimes(before);
    for (let i = 1; i <= 4; i++) { vi.setSystemTime(NOW + i * 30000); if (i > 1) await caller().api.consultarIndicadores({ token }); }
  });
});

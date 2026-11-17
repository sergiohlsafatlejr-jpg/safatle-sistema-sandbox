import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { MENSAGENS_EMISSAO_TV, MENSAGEM_EMISSAO_TV_GENERICA } from "../shared/painelTvEmissaoFeedback";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(), verificarAcessoModulo: vi.fn() }));
vi.mock("./db", () => mocks);
import { emitirLinkPainelTvPublico, consultarIndicadoresPainelTvPublico, sanitizarErroEmissaoTv, MENSAGEM_LINK_TV_INVALIDO } from "./fabricaPainelTvPublico";
import { fabricaPainelTvPublicoRouter } from "./routers/fabricaPainelTvPublicoRouter";
const ADMIN = { id: 71, role: "admin" };
const TODOS = { escopo: "todos", competencia: "2026-11" } as const;
const HOSPITAL = { hospitalEstabelecimentoId: 20, competencia: "2026-11" };
const SECRET = "synthetic-feedback-only-not-production-32-chars";
const INTERNAL = "synthetic-internal-sensitive-marker";
function fakeDb(ids: number[] = [20, 31], malformed = false) {
  const where = vi.fn(async (condition: any) => {
    if (malformed) return null;
    const hospital = new MySqlDialect().sqlToQuery(condition).params.find(value => typeof value === "number");
    return ids.filter(id => hospital === undefined || id === hospital).map(id => ({ id }));
  });
  const db = { select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })), execute: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() };
  mocks.getDb.mockResolvedValue(db); return db;
}
function caller(user: unknown = ADMIN) {
  const setHeader = vi.fn();
  return { api: fabricaPainelTvPublicoRouter.createCaller({ user, req: {}, res: { setHeader } } as any), setHeader };
}
async function expectDiagnostic(call: Promise<unknown>, message: string) {
  const error = await call.catch(error => error);
  expect(error).toBeInstanceOf(TRPCError);
  expect(error).toMatchObject({ code: "FORBIDDEN", message });
  expect(error.cause).toBeUndefined();
  expect(JSON.stringify(error)).not.toContain(INTERNAL);
  expect(error.stack).not.toContain(INTERNAL);
  return error;
}
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("JWT_SECRET", SECRET); mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("emissão TV: diagnóstico somente administrativo e sem relaxar segurança", () => {
  it.each([undefined, "", "short", "x".repeat(31), " ".repeat(64)])("configuração inválida não chega a banco para todos ou v1 (%s)", async key => {
    vi.stubEnv("JWT_SECRET", key);
    for (const input of [TODOS, HOSPITAL]) {
      await expectDiagnostic(caller().api.emitirLink(input), MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA);
      expect(mocks.getDb).not.toHaveBeenCalled(); expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
    }
  });
  it("fronteira de 32 caracteres continua emitindo sem fallback e sem persistência", async () => {
    vi.stubEnv("JWT_SECRET", "x".repeat(32)); const db = fakeDb();
    for (const input of [TODOS, HOSPITAL]) {
      const result = await caller().api.emitirLink(input);
      expect(result.token).toMatch(/^[A-Za-z0-9_-]+$/); expect(result.expiresAt).toBeGreaterThan(Date.now());
    }
    expect(db.insert).not.toHaveBeenCalled(); expect(db.update).not.toHaveBeenCalled(); expect(db.delete).not.toHaveBeenCalled();
  });
  it.each([null, { id: 71, role: "user" }, { id: 71, role: "tasy_user" }])("não-admin não recebe informação de configuração (%s)", async user => {
    vi.stubEnv("JWT_SECRET", "short"); const { api } = caller(user);
    const error = await api.emitirLink(TODOS).catch(error => error);
    expect(error.code).toBe("FORBIDDEN"); expect(error.message).not.toContain("TV_CONFIGURACAO"); expect(error.message).not.toContain("JWT_SECRET");
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it.each([{ ...TODOS, competencia: "2026-13" }, { ...TODOS, issuerId: 1 }, { ...TODOS, hospitalEstabelecimentoId: 20 }, { hospitalEstabelecimentoId: 2160001, competencia: "2026-11" }])("parser inválido é feedback de entrada seguro (%s)", async input => {
    await expectDiagnostic(caller().api.emitirLink(input as any), MENSAGENS_EMISSAO_TV.TV_ENTRADA_INVALIDA);
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(mocks.verificarPermissaoEstabelecimento).not.toHaveBeenCalled();
  });
  it("negação efetiva da central vira código de acesso, sem conteúdo da permissão", async () => {
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(false);
    await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_ACESSO_NEGADO);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("conjunto vazio permanece bloqueado e retorna código de acesso/escopo", async () => {
    fakeDb([]); await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_ACESSO_NEGADO);
  });
  it("db indisponível é diagnóstico de validação, não de chave", async () => {
    mocks.getDb.mockResolvedValue(null);
    await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_VALIDACAO_INDISPONIVEL);
  });
  it("erro SQL ou erro inesperado do provider não sai pelo router nem pelo stack", async () => {
    mocks.verificarPermissaoEstabelecimento.mockRejectedValue(new Error(INTERNAL));
    await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_VALIDACAO_INDISPONIVEL);
  });
  it("retorno malformado da leitura não é corrigido silenciosamente", async () => {
    fakeDb([20, 31], true); await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_VALIDACAO_INDISPONIVEL);
  });
  it("falha após autorização não é apresentada como emissão confirmada", async () => {
    fakeDb(); vi.spyOn(Date, "now").mockReturnValue(NaN);
    try { await expectDiagnostic(caller().api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_EMISSAO_INDISPONIVEL); }
    finally { vi.restoreAllMocks(); }
  });
  it("sanitizador não confia em mensagem conhecida forjada pelo provider", () => {
    const forged = new TRPCError({ code: "FORBIDDEN", message: MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA, cause: new Error(INTERNAL) });
    const result = sanitizarErroEmissaoTv(forged);
    expect(result.message).toBe(MENSAGEM_EMISSAO_TV_GENERICA); expect(result.cause).toBeUndefined(); expect(result.stack).not.toContain(INTERNAL);
  });
  it("consulta pública mantém mensagem genérica mesmo com JWT inválido", async () => {
    vi.stubEnv("JWT_SECRET", "short"); const { api } = caller(null);
    const result = await api.consultarIndicadores({ token: "invalid-synthetic-token" }).catch(error => error);
    expect(result).toMatchObject({ code: "NOT_FOUND", message: MENSAGEM_LINK_TV_INVALIDO });
    expect(result.message).not.toContain("JWT_SECRET"); expect(result.message).not.toContain("TV_CONFIGURACAO");
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("headers permanecem no-store, no-referrer e noindex também em falha", async () => {
    vi.stubEnv("JWT_SECRET", "short"); const { api, setHeader } = caller();
    await expectDiagnostic(api.emitirLink(TODOS), MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA);
    expect(setHeader).toHaveBeenCalledWith("Cache-Control", "no-store"); expect(setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer"); expect(setHeader).toHaveBeenCalledWith("X-Robots-Tag", "noindex,nofollow");
  });
});

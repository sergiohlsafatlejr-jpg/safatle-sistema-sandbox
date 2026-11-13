import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { contratosConveniosRouter } from "./routers/contratosConveniosRouter";
import { getDb, verificarPermissaoEstabelecimento } from "./db";
import { storageGet, storagePut } from "./storage";
import { invokeLLM as globalLLM } from "./_core/llm";
import { invokeContratoOcr188 as invokeLLM } from "./contratosOcrIssue188Model";
import { gerarDossieContratualComIA, obterDossieContratual } from "./contratosConveniosDossieService";
import { contrato188, database188, documento188, pdf188, resposta188, TEXTO188, transporte188 } from "./contratosOcrIssue188Fixture";
vi.mock("./db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }),
  verificarPermissaoEstabelecimento: vi.fn(), verificarAcessoModulo: vi.fn(() => false) }));
vi.mock("./storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }),
  storagePut: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }) }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("REAL_LLM_FORBIDDEN"); }),
  listLLMModels: vi.fn(() => { throw Error("REAL_LIVE_CATALOG_FORBIDDEN"); }) }));
vi.mock("./contratosOcrIssue188Model", () => ({ invokeContratoOcr188: vi.fn(() => { throw Error("REAL_OCR_LLM_FORBIDDEN"); }) }));
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));
vi.mock("./contratosConveniosDossieService", () => ({
  gerarDossieContratualComIA: vi.fn(), obterDossieContratual: vi.fn(), sincronizarTabelaValoresDossie: vi.fn(),
  auditarCobrancaXmlPorContrato: vi.fn(), auditarGlosasPorContrato: vi.fn(), aplicarFundamentacaoContratualGlosas: vi.fn(),
}));
function prepared(docs: any[] = [documento188()], options: any = {}) {
  const wire = database188(docs, [contrato188()], options); vi.mocked(getDb).mockResolvedValue(wire.db);
  return wire;
}
const caller = (user: any = { id: 8, role: "user" }, extra: any = {}) => contratosConveniosRouter.createCaller({ user, ...extra } as any);
afterEach(() => { expect(globalLLM).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verificarPermissaoEstabelecimento).mockImplementation(async (_user, hospital, kind) => kind === "gerenciar" && hospital === 10);
  vi.mocked(storageGet).mockImplementation(async key => ({ key, url: "https://storage.example.invalid/sintetico.pdf" }));
  vi.mocked(invokeLLM).mockResolvedValue(resposta188());
  vi.stubGlobal("fetch", vi.fn(transporte188(pdf188())));
});
describe("Issue188 — tRPC real / Drizzle real / integrações sintéticas", () => {
  it("R01 leitor sem gerenciar bloqueado nas três mutações antes storage/IA", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    for (const action of [() => caller().executarOcrContrato({ contratoId: 7 }), () => caller().reanalisarDocumentoIA({ id: 42 }), () => caller().gerarDossieIA({ contratoId: 7 })]) {
      const wire = prepared(); await expect(action()).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(wire.updates).toBe(0);
    }
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled(); expect(gerarDossieContratualComIA).not.toHaveBeenCalled();
  });
  it("R02 anônimo bloqueado antes banco", async () => {
    prepared(); await expect(caller(null).executarOcrContrato({ contratoId: 7 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(getDb).not.toHaveBeenCalled();
  });
  it("R03 hospital do documento divergente bloqueado antes storage/IA mesmo gerente do contrato", async () => {
    const wire = prepared([documento188({ estabelecimentoId: 20, storageKey: "contratos-convenios/20/7/outro.pdf" })]);
    await expect(caller().reanalisarDocumentoIA({ id: 42 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(8, 10, "gerenciar");
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled(); expect(wire.updates).toBe(0);
  });
  it("R04 gerente não precisa ser uploader; vínculo contrato/hospital/key é rigoroso", async () => {
    const wire = prepared(); const r = await caller().reanalisarDocumentoIA({ id: 42, operacaoId: "SYN_OP42" });
    expect(r).toMatchObject({ success: true, contratoId: 7, estabelecimentoId: 10, id: 42, operacaoId: "SYN_OP42",
      ocrExecutado: true, integral: true, persistido: true, executados: 1, concluidos: 1, falhas: 0 });
    expect(wire.updates).toBe(1); expect(wire.commits).toBe(1); expect(invokeLLM).toHaveBeenCalledTimes(1);
  });
  it("R05 erro SQL individual é retorno sanitizado explícito, não erro raw", async () => {
    const wire = prepared(undefined, { failUpdateAt: 1 }); const r = await caller().reanalisarDocumentoIA({ id: 42 });
    expect(r).toMatchObject({ success: false, persistido: false, integral: true, motivo: "persistencia_falhou", falhas: 1 });
    expect(JSON.stringify(r)).not.toContain("SYNTHETIC_SQL_PRIVATE_DETAIL"); expect(wire.commits).toBe(0); expect(wire.rollbacks).toBe(1);
  });
  it("R06 obterDossie/listar/obter documentos não chama OCR/storage/IA/escrita", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true); const wire = prepared();
    vi.mocked(obterDossieContratual).mockResolvedValue({ contratoId: 7 } as any);
    await caller().obterDossie({ contratoId: 7 }); await caller().listarDocumentos({ contratoId: 7 }); await caller().obterDocumento({ id: 42 });
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled(); expect(wire.updates).toBe(0);
  });
  it("R07 OCR explícito parcialmente confirmado reporta efeitos; geração posterior bloqueia readonly", async () => {
    const wire = prepared([documento188(), documento188({ id: 43 })], { failUpdateAt: 2 });
    const r = await caller().executarOcrContrato({ contratoId: 7, operacaoId: "SYN_OCR_EXPLICITO" });
    expect(r).toMatchObject({ success: false, status: "parcial", motivo: "persistencia_falhou",
      executados: 2, concluidos: 1, falhas: 1, cancelados: 0,
      efeitos: { documentosPersistidos: 1, alteracoesParciais: true },
      totalPendentesOcr: 2, permanecemOcr: 1 });
    expect(wire.commits).toBe(1); expect(wire.rollbacks).toBe(1); expect(invokeLLM).toHaveBeenCalledTimes(2);
    const before = structuredClone(wire.state); const callsBefore = wire.calls.length;
    vi.clearAllMocks();
    await expect(caller().gerarDossieIA({ contratoId: 7 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("botões OCR") });
    expect(wire.state).toEqual(before); expect(wire.updates).toBe(2); expect(wire.commits).toBe(1);
    expect(wire.calls.slice(callsBefore).every(call => /^select/.test(call.sql))).toBe(true);
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); expect(JSON.stringify(r)).not.toContain("Nenhuma alteração parcial");
  });
  it("R07b dossiê falho em ação separada não afirma desfazer OCR integral já confirmado", async () => {
    const wire = prepared();
    const ocr = await caller().executarOcrContrato({ contratoId: 7 });
    expect(ocr).toMatchObject({ success: true, efeitos: { documentosPersistidos: 1 } });
    const before = structuredClone(wire.state); const callsBefore = wire.calls.length;
    vi.clearAllMocks(); vi.mocked(gerarDossieContratualComIA).mockRejectedValue(new Error("SYNTHETIC_DOSSIE_PRIVATE_DETAIL"));
    const error = await caller().gerarDossieIA({ contratoId: 7 }).catch(error => error);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.stringContaining("não são desfeitas") });
    expect(wire.commits).toBe(1); expect(gerarDossieContratualComIA).toHaveBeenCalledWith(7);
    expect(wire.updates).toBe(1); expect(wire.state).toEqual(before);
    expect(wire.calls.slice(callsBefore).every(call => /^select/.test(call.sql))).toBe(true);
    expect(storageGet).not.toHaveBeenCalled(); expect(storagePut).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
    expect(JSON.stringify(error)).not.toContain("PRIVATE_DETAIL"); expect(error.message).not.toContain("Nenhuma alteração parcial");
    expect(error.cause).toBeUndefined();
  });
  it("R08 falha IA em concluído-curto nunca retorna success=true", async () => {
    const wire = prepared([documento188({ status: "concluido", textoExtraido: "curto" })]); vi.mocked(invokeLLM).mockRejectedValue(new Error("SYNTHETIC_IA_OFFLINE"));
    expect(await caller().reanalisarDocumentoIA({ id: 42 })).toMatchObject({ success: false, status: "ocr_necessario", ocrExecutado: true, motivo: "ia_indisponivel", integral: false, persistido: false });
    expect(wire.updates).toBe(0);
  });
  it("R09 dossiê sem pendentes mantém geradoComIA/salvo/motivo na raiz e zero OCR", async () => {
    const wire = prepared([documento188({ status: "concluido", textoExtraido: TEXTO188 })]);
    const legado = { dossie: { contratoId: 7, versao: 1 }, geradoComIA: true, salvo: true, motivo: null };
    vi.mocked(gerarDossieContratualComIA).mockResolvedValue(legado as any);
    expect(await caller().gerarDossieIA({ contratoId: 7 })).toEqual(legado);
    expect(gerarDossieContratualComIA).toHaveBeenCalledTimes(1);
    expect(gerarDossieContratualComIA).toHaveBeenCalledWith(7);
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
    expect(wire.updates).toBe(0); expect(wire.commits).toBe(0);
    expect(wire.calls).toHaveLength(2); expect(wire.calls.every(call => /^select/.test(call.sql))).toBe(true);
    const count = wire.calls[1]; expect(count.sql).toMatch(/count\(\*\)/); expect(count.sql).toMatch(/CHAR_LENGTH/); expect(count.sql).toMatch(/ limit \?/);
    expect(count.params).toEqual([7, 10, "ocr_necessario", "concluido", 1]);
  });
  it("R10 fechamento HTTP durante LLM cancela logicamente e não escreve reply tardio", async () => {
    const wire = prepared(); const req = new EventEmitter(), res: any = new EventEmitter(); res.writableEnded = false;
    let resolve!: (v: any) => void; vi.mocked(invokeLLM).mockImplementation(() => new Promise(r => { resolve = r; }));
    const p = caller(undefined, { req, res }).reanalisarDocumentoIA({ id: 42 });
    for (let i = 0; i < 200 && !resolve; i++) await new Promise(r => setTimeout(r, 5));
    expect(resolve).toBeTypeOf("function"); res.emit("close");
    expect(await p).toMatchObject({ success: false, status: "cancelado", motivo: "cancelado", ocrExecutado: true, cancelados: 1 });
    resolve(resposta188()); await new Promise(r => setTimeout(r, 10)); expect(wire.updates).toBe(0);
    expect(req.listenerCount("aborted")).toBe(0); expect(res.listenerCount("close")).toBe(0);
  });
  it.each([
    ["ocr_necessario mesmo texto longo", { status: "ocr_necessario", textoExtraido: TEXTO188 }],
    ["concluído vazio", { status: "concluido", textoExtraido: "" }],
    ["concluído null", { status: "concluido", textoExtraido: null }],
    ["concluído 79 caracteres", { status: "concluido", textoExtraido: "x".repeat(79) }],
    ["concluído com espaços só", { status: "concluido", textoExtraido: " ".repeat(100) }],
  ])("R11 pendência %s bloqueia antes IA/storage ou qualquer mutação", async (_name, doc) => {
    const wire = prepared([documento188(doc)]); const before = structuredClone(wire.state);
    await expect(caller().gerarDossieIA({ contratoId: 7 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("antes de gerar o dossiê") });
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
    expect(storageGet).not.toHaveBeenCalled(); expect(storagePut).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    expect(wire.state).toEqual(before); expect(wire.updates).toBe(0); expect(wire.commits).toBe(0);
    expect(wire.calls).toHaveLength(2); expect(wire.calls.every(call => /^select/.test(call.sql))).toBe(true);
  });
  it.each(["sem_texto", "ia_indisponivel"] as const)("R12 fallback legado %s preservado, sem falso salvo", async motivo => {
    const wire = prepared(motivo === "sem_texto" ? [] : [documento188({ status: "concluido", textoExtraido: TEXTO188 })]);
    const legado = { dossie: { contratoId: 7, versao: 1 }, geradoComIA: false, salvo: false, motivo };
    vi.mocked(gerarDossieContratualComIA).mockResolvedValue(legado as any);
    expect(await caller().gerarDossieIA({ contratoId: 7 })).toEqual(legado);
    expect(wire.updates).toBe(0); expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  });
  it("R13 seletor restringe contrato/hospital e não classifica erro ou 80 caracteres como pendência", async () => {
    const wire = prepared([
      documento188({ textoExtraido: "x".repeat(80), status: "concluido" }),
      documento188({ id: 43, contratoId: 8 }), documento188({ id: 44, estabelecimentoId: 20 }),
      documento188({ id: 45, status: "erro", textoExtraido: "" }),
    ]);
    const legado = { dossie: { contratoId: 7 }, geradoComIA: true, salvo: true, motivo: null };
    vi.mocked(gerarDossieContratualComIA).mockResolvedValue(legado as any);
    expect(await caller().gerarDossieIA({ contratoId: 7 })).toEqual(legado);
    expect(wire.updates).toBe(0); expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  });
  it.each([1, 2])("R14 erro readonly DB na consulta %i é sanitizado e bloqueia todo efeito", async failSelectAt => {
    const wire = prepared([], { failSelectAt });
    const error = await caller().gerarDossieIA({ contratoId: 7 }).catch(error => error);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(error.message).not.toContain("PRIVATE_DETAIL");
    expect(JSON.stringify(error)).not.toContain("SYNTHETIC_SELECT_SQL"); expect(error.cause).toBeUndefined();
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); expect(wire.updates).toBe(0); expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  });
  it.each(["lote", "individual", "dossie"])("R15 runtime getDb/autorização %s nunca vaza raw", async kind => {
    const action = () => kind === "lote" ? caller().executarOcrContrato({ contratoId: 7 }) : kind === "individual" ? caller().reanalisarDocumentoIA({ id: 42 }) : caller().gerarDossieIA({ contratoId: 7 });
    for (const source of ["getDb", "permissao"]) {
      const wire = prepared();
      if (source === "getDb") vi.mocked(getDb).mockRejectedValueOnce(new Error("SYNTHETIC_DB_PRIVATE_DETAIL"));
      else vi.mocked(verificarPermissaoEstabelecimento).mockRejectedValueOnce(new Error("SYNTHETIC_AUTH_PRIVATE_DETAIL"));
      const error = await action().catch(error => error);
      expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(JSON.stringify(error)).not.toContain("PRIVATE_DETAIL");
      expect(error.cause).toBeUndefined(); expect(wire.updates).toBe(0);
    }
    expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled(); expect(gerarDossieContratualComIA).not.toHaveBeenCalled();
  });
  it("R16 banco indisponível mantém precondição e mensagem sanitizada", async () => {
    vi.mocked(getDb).mockResolvedValue(null);
    await expect(caller().gerarDossieIA({ contratoId: 7 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "Banco de dados indisponível." });
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  });
  it.each([-1, 0.5, "inválido", null])("R17 contagem inválida %s falha fechado", async countOverride => {
    const wire = prepared([], { countOverride });
    await expect(caller().gerarDossieIA({ contratoId: 7 })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); expect(wire.updates).toBe(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { contratosConveniosRouter } from "./routers/contratosConveniosRouter";
import { getDb, verificarPermissaoEstabelecimento } from "./db";
import { storageGet, storagePut } from "./storage";
import { invokeLLM } from "./_core/llm";
import { invokeContratoOcr188 } from "./contratosOcrIssue188Model";
import { executarOcrLocalContrato as motor } from "./contratosOcrLocal";
import { contrato188, database188, documento188, pdf188, TEXTO188, transporte188 } from "./contratosOcrIssue188Fixture";
import { documentoOcrConfirmado, mensagemOcr, type OrigemOcr } from "../client/src/lib/contratosOcrIssue188";
import { extrairLinhasTabelaValoresPdf } from "./contratosConveniosDossieService";

vi.mock("./db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }),
  verificarPermissaoEstabelecimento: vi.fn(), verificarAcessoModulo: vi.fn(() => false) }));
vi.mock("./storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }),
  storagePut: vi.fn(() => { throw Error("REAL_UPLOAD_FORBIDDEN"); }) }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("REAL_LLM_FORBIDDEN"); }),
  listLLMModels: vi.fn(() => { throw Error("REAL_CATALOG_FORBIDDEN"); }) }));
vi.mock("./contratosOcrIssue188Model", () => ({ invokeContratoOcr188: vi.fn(() => { throw Error("REAL_OCR_IA_FORBIDDEN"); }) }));
vi.mock("./contratosOcrLocal", () => ({ executarOcrLocalContrato: vi.fn(() => { throw Error("MOTOR_REQUIRES_FIXTURE"); }) }));
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));

const bytes = pdf188(3);
function resultado() {
  const paginasTexto = [1, 2, 3].map(numero => ({ numero, texto: numero === 1 ? TEXTO188 : "Anexo sintético. Pagamento em trinta dias e conferência de vigência e prazos no original." }));
  return { status: "concluido" as const, completo: true as const, paginas: 3, paginasLidas: 3,
    texto: paginasTexto.map(p => p.texto).join("\n\n"), paginasTexto };
}
let seq = 40000;
function preparado(extra: any = {}, options: any = {}) {
  const doc = documento188({ id: ++seq, paginas: 3, ...extra }, bytes);
  const wire = database188([doc], [contrato188()], options); vi.mocked(getDb).mockResolvedValue(wire.db);
  return { doc, wire };
}
const caller = (user: any = { id: 8, role: "user" }, extra: any = {}) => contratosConveniosRouter.createCaller({ user, ...extra } as any);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(verificarPermissaoEstabelecimento).mockImplementation(async (_u, h, kind) => h === 10 && kind === "gerenciar");
  vi.mocked(storageGet).mockImplementation(async key => ({ key, url: "https://storage.example.invalid/sintetico.pdf" }));
  vi.mocked(motor).mockResolvedValue(resultado()); vi.stubGlobal("fetch", vi.fn(transporte188(bytes)));
});
afterEach(() => {
  expect(invokeLLM).not.toHaveBeenCalled(); expect(invokeContratoOcr188).not.toHaveBeenCalled();
  expect(storagePut).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("PR152 — rotas LOCAL tRPC reais, sem IA/upload/DDL", () => {
  it("documento pendente existente 3 páginas, gerente não uploader, DTO completo e valores candidatos", async () => {
    const p = preparado(); const r = await caller().executarOcrLocalDocumento({ id: p.doc.id, operacaoId: "SYN_LOCAL" });
    expect(r).toMatchObject({ success: true, metodo: "local", operacaoId: "SYN_LOCAL", id: p.doc.id,
      paginasTotal: 3, paginasLidas: 3, integral: true, persistido: true, itensIdentificados: 2,
      executados: 1, concluidosConfirmados: 1, incertos: 0, falhas: 0, cancelados: 0 });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(8, 10, "gerenciar");
    expect(motor).toHaveBeenCalledTimes(1); expect(p.wire.commits).toBe(1);
    expect(p.wire.calls.every(c => /^(select|update|begin|commit|rollback)/i.test(c.sql))).toBe(true);
  });
  it("lote local explícito usa mesmo motor e preserva contadores", async () => {
    const p = preparado(); const r = await caller().executarOcrLocalContrato({ contratoId: 7, operacaoId: "SYN_BATCH" });
    expect(r).toMatchObject({ success: true, metodo: "local", totalPendentesOcr: 1, permanecemOcr: 0,
      executados: 1, concluidos: 1, concluidosConfirmados: 1, itensIdentificados: 2, operacaoId: "SYN_BATCH" });
    expect(p.wire.commits).toBe(1); expect(motor).toHaveBeenCalledTimes(1);
  });
  it.each(["individual", "lote"])("anônimo %s bloqueado antes banco/storage/motor", async kind => {
    const p = preparado(); const action = kind === "individual" ? caller(null).executarOcrLocalDocumento({ id: p.doc.id }) : caller(null).executarOcrLocalContrato({ contratoId: 7 });
    await expect(action).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(getDb).not.toHaveBeenCalled(); expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
  it.each(["individual", "lote"])("sem gerenciar %s antes storage/motor, input não concede auth", async kind => {
    const p = preparado(); vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    const forged: any = { id: p.doc.id, contratoId: 7, autorizacao: { gerenciar: true, estabelecimentoId: 10, contratoId: 7 }, modo: "ia" };
    const action = kind === "individual" ? caller().executarOcrLocalDocumento(forged) : caller().executarOcrLocalContrato(forged);
    await expect(action).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it.each(["user", "admin"])("hospital divergente bloqueado antes storage/motor até %s", async role => {
    const p = preparado({ estabelecimentoId: 20, storageKey: "contratos-convenios/20/7/scan.pdf" });
    await expect(caller({ id: 8, role }).executarOcrLocalDocumento({ id: p.doc.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("admin sem permissão explícita só no próprio vínculo hospital/contrato", async () => {
    const p = preparado(); vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    expect(await caller({ id: 8, role: "admin" }).executarOcrLocalDocumento({ id: p.doc.id })).toMatchObject({ success: true });
    expect(verificarPermissaoEstabelecimento).not.toHaveBeenCalled(); expect(motor).toHaveBeenCalledTimes(1);
  });
  it("já legível não invoca análise de cláusulas IA nem motor/storage", async () => {
    const p = preparado({ status: "concluido", textoExtraido: TEXTO188 }); const before = structuredClone(p.wire.state);
    expect(await caller().executarOcrLocalDocumento({ id: p.doc.id })).toMatchObject({ success: false, motivo: "estado_alterado", persistido: false, ocrExecutado: false });
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled(); expect(p.wire.state).toEqual(before);
  });
  it.each(["getDb", "permissao"])("falha %s sanitizada sem erro raw nem causa", async source => {
    const p = preparado();
    if (source === "getDb") vi.mocked(getDb).mockRejectedValueOnce(new Error("SYNTHETIC_PRIVATE_DB_DETAIL"));
    else vi.mocked(verificarPermissaoEstabelecimento).mockRejectedValueOnce(new Error("SYNTHETIC_PRIVATE_AUTH_DETAIL"));
    const error = await caller().executarOcrLocalDocumento({ id: p.doc.id }).catch(e => e);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(error.cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain("PRIVATE"); expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
  it("falha de motor sanitizada sem fallback automático e preserva motivo allowlisted", async () => {
    const p = preparado(); vi.mocked(motor).mockResolvedValue({ status: "ocr_necessario", completo: false,
      paginas: 0, paginasLidas: 0, motivo: "binarios_indisponiveis", avisoSeguro: "PRIVATE_MOTOR_DETAIL" });
    const r = await caller().executarOcrLocalDocumento({ id: p.doc.id });
    expect(r).toMatchObject({ success: false, metodo: "local", motivo: "binarios_indisponiveis", persistido: false });
    expect(JSON.stringify(r)).not.toContain("PRIVATE"); expect(r).not.toHaveProperty("textoExtraido"); expect(p.wire.updates).toBe(0);
  });
  it("cancelamento HTTP durante motor: nenhum write tardio, listeners liberados", async () => {
    const p = preparado(); const req = new EventEmitter(), res: any = new EventEmitter(); res.writableEnded = false;
    let release!: (v: any) => void; vi.mocked(motor).mockImplementation(() => new Promise(r => { release = r; }));
    const action = caller(undefined, { req, res }).executarOcrLocalDocumento({ id: p.doc.id });
    for (let i = 0; i < 200 && !release; i++) await new Promise(r => setTimeout(r, 5));
    expect(release).toBeTypeOf("function"); res.emit("close");
    expect(await action).toMatchObject({ success: false, motivo: "cancelado", ocrExecutado: true, cancelados: 1, persistido: false });
    release(resultado()); await new Promise(r => setTimeout(r, 15)); expect(p.wire.updates).toBe(0);
    expect(req.listenerCount("aborted")).toBe(0); expect(res.listenerCount("close")).toBe(0);
  });
  it.each([0, -1, 0.5])("ID %s inválido recusado antes banco", async id => {
    preparado(); await expect(caller().executarOcrLocalDocumento({ id })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(getDb).not.toHaveBeenCalled();
  });
  it.each(["individual", "lote"] as const)("motor/serviço/router reais %s: DTO aceito pela UI e candidatos iguais ao parser histórico", async kind => {
    expect(process.env.DATABASE_URL).toBe(""); expect(process.env.APP_DATABASE_URL).toBe("");
    expect(process.env.NODE_OPTIONS).toContain("network-guard.cjs");
    const raster = await readFile("server/fixtures/contratosOcrLocalExisting/tabela-3-paginas.pdf");
    const doc = documento188({ id: ++seq, paginas: 3, status: "concluido", textoExtraido: "x".repeat(79), nomeArquivo: "synthetic-real-router.pdf" }, raster);
    const wire = database188([doc], [contrato188()]); vi.mocked(getDb).mockResolvedValue(wire.db);
    vi.stubGlobal("fetch", vi.fn(transporte188(raster)));
    const real = await vi.importActual<typeof import("./contratosOcrLocal")>("./contratosOcrLocal");
    vi.mocked(motor).mockImplementation(real.executarOcrLocalContrato);
    const operacaoId = `SYN_REAL_${kind}`;
    const r = kind === "individual"
      ? await caller().executarOcrLocalDocumento({ id: doc.id, operacaoId })
      : await caller().executarOcrLocalContrato({ contratoId: 7, operacaoId });
    const documents = "documentos" in r ? r.documentos : [r];
    const candidates = documents.map(d => {
      expect(documentoOcrConfirmado(d)).toBe(true);
      expect(d).toMatchObject({ metodo: "local", paginasTotal: 3, paginasLidas: 3, integral: true, persistido: true });
      const indexed = extrairLinhasTabelaValoresPdf(d.textoExtraido!, d.nomeArquivo).length;
      expect(d.itensIdentificados).toBe(indexed); return indexed;
    });
    expect(r.itensIdentificados).toBe(candidates.reduce((sum, n) => sum + n, 0));
    const origem: OrigemOcr = { contratoId: 7, estabelecimentoId: 10, documentoIds: [doc.id],
      documentoId: kind === "individual" ? doc.id : undefined, metodo: "local", ocr: true, bases: [] };
    const message = mensagemOcr(r, origem, operacaoId);
    expect(message.texto).toContain("salvamento confirmado");
    expect(message.sucesso).toBe(r.itensIdentificados! > 0);
    expect(message.texto).toMatch(/candidato/); expect(message.texto).toMatch(/preços/);
    expect(message.texto).not.toMatch(/(?<!nem que a )tabela (?:está|esteja) pronta/);
    expect(wire.commits).toBe(1); expect(wire.updates).toBe(1);
    console.log("REAL_LOCAL_DTO_METADATA " + JSON.stringify({ kind, documents: documents.length,
      paginasTotal: documents.map(d => d.paginasTotal), paginasLidas: documents.map(d => d.paginasLidas),
      itensIdentificados: r.itensIdentificados, indexerCandidates: candidates, uiSucesso: message.sucesso,
      commitSimulado: wire.commits, realAI: false, precosConfirmadosPublicados: false }));
  }, 80000);
});

describe("PR152 — ocrPendente canônico na listagem autorizada sem texto/PDF", () => {
  const visualizar = () => vi.mocked(verificarPermissaoEstabelecimento)
    .mockImplementation(async (_u, h, kind) => h === 10 && kind === "visualizar");
  it.each([
    ["concluido", "x".repeat(79), true],
    ["concluido", "x".repeat(80), false],
    ["concluido", null, true],
    ["concluido", "  " + "x".repeat(79) + "  ", true],
    ["concluido", "  " + "x".repeat(80) + "  ", false],
    ["ocr_necessario", "x".repeat(80), true],
    ["processando", "", false],
    ["processando", null, false],
    ["erro", "ilegível", false],
    ["erro", null, false],
  ] as const)("status=%s texto=%j → pendência=%s", async (status, textoExtraido, ocrPendente) => {
    const p = preparado({ status, textoExtraido }); visualizar();
    const before = structuredClone(p.wire.state);
    const rows = await caller().listarDocumentos({ contratoId: 7 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: p.doc.id, contratoId: 7, estabelecimentoId: 10, status, ocrPendente });
    for (const key of ["textoExtraido", "storageKey", "downloadUrl", "pdf", "bytes"])
      expect(rows[0]).not.toHaveProperty(key);
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(8, 10, "visualizar");
    expect(p.wire.calls).toHaveLength(2); // SELECT completo já existente: contrato e documentos.
    expect(p.wire.calls.every(c => /^select\b/i.test(c.sql))).toBe(true);
    expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0);
    expect(p.wire.state).toEqual(before);
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
  it("anônimo não consulta banco nem publica metadados", async () => {
    preparado(); await expect(caller(null).listarDocumentos({ contratoId: 7 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(getDb).not.toHaveBeenCalled(); expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
  it("sem visualizar não lê documentos nem expõe pendências", async () => {
    const p = preparado({ status: "concluido", textoExtraido: null });
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().listarDocumentos({ contratoId: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(p.wire.calls).toHaveLength(1); expect(p.wire.calls[0].sql).not.toContain("contratos_convenios_documentos");
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
  it("hospital B recusado antes SELECT dos documentos mesmo com permissão só em A", async () => {
    const doc = documento188({ id: ++seq, contratoId: 8, estabelecimentoId: 20 }, bytes);
    const wire = database188([doc], [contrato188({ id: 8, estabelecimentoId: 20 })]);
    vi.mocked(getDb).mockResolvedValue(wire.db); visualizar();
    await expect(caller().listarDocumentos({ contratoId: 8 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(8, 20, "visualizar");
    expect(wire.calls).toHaveLength(1); expect(wire.calls[0].sql).not.toContain("contratos_convenios_documentos");
    expect(storageGet).not.toHaveBeenCalled(); expect(motor).not.toHaveBeenCalled();
  });
});

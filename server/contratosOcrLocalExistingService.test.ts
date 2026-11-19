import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executarOcrLocalDocumentoContrato as local, executarOcrLocalDocumentosContrato as lote,
  executarOcrDocumentoContrato as ia } from "./contratosConveniosPdfService";
import { auth188, contrato188, database188, documento188, pdf188, pdfDistinto188, resposta188,
  TEXTO188, transporte188 } from "./contratosOcrIssue188Fixture";
import { storagePut, storageGet } from "./storage";
import { invokeLLM } from "./_core/llm";
import { invokeContratoOcr188 } from "./contratosOcrIssue188Model";
import { getDb } from "./db";

vi.mock("./db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }) }));
vi.mock("./storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }),
  storagePut: vi.fn(() => { throw Error("REAL_UPLOAD_FORBIDDEN"); }) }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("REAL_LLM_FORBIDDEN"); }),
  listLLMModels: vi.fn(() => { throw Error("REAL_CATALOG_FORBIDDEN"); }) }));
vi.mock("./contratosOcrIssue188Model", () => ({ invokeContratoOcr188: vi.fn(() => { throw Error("REAL_OCR_LLM_FORBIDDEN"); }) }));
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));

function resultado(paginas = 2, extra: any = {}) {
  const paginasTexto = Array.from({ length: paginas }, (_, i) => ({ numero: i + 1,
    texto: i === 0 ? TEXTO188 : `ANEXO SINTÉTICO ${i + 1}: pagamento em trinta dias; conferir cláusulas no documento original.` }));
  return { status: "concluido" as const, completo: true as const, paginas, paginasLidas: paginas,
    texto: paginasTexto.map(p => p.texto).join("\n\n"), paginasTexto, ...extra };
}
let seq = 30000;
function preparado(extra: any = {}, options: any = {}, bytes = pdf188()) {
  const doc = documento188({ id: ++seq, ...extra }, bytes);
  const wire = database188([doc], [contrato188()], options);
  const deps = { database: wire.db, autorizacao: auth188,
    obterUrl: vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/local.pdf" })),
    transporte: vi.fn(transporte188(bytes)) as any,
    leitorLocal: vi.fn(async () => resultado(extra.paginas ?? 2)) as any,
    chamarLLM: vi.fn(() => { throw Error("IA_MUST_NOT_BE_CALLED"); }) as any };
  return { doc, wire, deps, bytes };
}
function preparadoLote(pages: number[], options: any = {}) {
  const map = new Map<string, Buffer>();
  const docs = pages.map(paginas => {
    const id = ++seq, storageKey = `contratos-convenios/10/7/scan_${id}.pdf`;
    const bytes = pdfDistinto188(id, paginas); map.set(storageKey, bytes);
    return documento188({ id, storageKey, paginas }, bytes);
  });
  const wire = database188(docs, [contrato188()], options);
  const p = preparado();
  const deps = { ...p.deps, database: wire.db,
    obterUrl: vi.fn(async (key: string) => ({ key, url: `https://storage.example.invalid/${encodeURIComponent(key)}` })),
    transporte: vi.fn(async (url: URL) => transporte188(map.get(decodeURIComponent(url.pathname.slice(1)))!)()) as any,
    leitorLocal: vi.fn(async (bytes: Buffer) => resultado(docs.find(d => d.tamanhoBytes === bytes.length)!.paginas)) as any };
  return { docs, wire, deps };
}
const until = async (fn: () => boolean) => {
  for (let i = 0; i < 300 && !fn(); i++) await new Promise(r => setTimeout(r, 5));
  expect(fn()).toBe(true);
};
beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  expect(storagePut).not.toHaveBeenCalled(); expect(storageGet).not.toHaveBeenCalled();
  expect(invokeLLM).not.toHaveBeenCalled(); expect(invokeContratoOcr188).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
});

describe("PR152 — OCR LOCAL somente documentos existentes, sem rede/IA/dados reais", () => {
  it("local 3 páginas pendentes: DTO completo, pontos determinísticos, duas linhas candidatas, um commit", async () => {
    const p = preparado({ paginas: 3 }, {}, pdf188(3)); const r = await local(p.doc, p.deps);
    expect(r).toMatchObject({ success: true, metodo: "local", itensIdentificados: 2, status: "concluido",
      paginas: 3, paginasTotal: 3, paginasLidas: 3, ocrExecutado: true, integral: true, persistido: true,
      persistenciaIncerta: false, executados: 1, concluidos: 1, concluidosConfirmados: 1, incertos: 0,
      falhas: 0, cancelados: 0, efeitos: { documentosPersistidos: 1, alteracoesPossiveis: false } });
    expect(r.textoExtraido).toContain("10101012"); expect(r.pontosImportantes).toEqual(expect.arrayContaining([
      expect.objectContaining({ categoria: "pagamento" }), expect.objectContaining({ categoria: "glosa_recurso" }) ]));
    expect(r.avisoSeguro).toContain("nenhum preço foi publicado");
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.commits).toBe(1); expect(p.wire.updates).toBe(1);
    expect(p.wire.calls.filter(c => c.sql.startsWith("select") && c.sql.includes("for update"))).toHaveLength(2);
    expect(p.wire.calls.filter(c => c.sql.startsWith("update")).every(c => c.sql.startsWith("update `contratos_convenios_documentos`"))).toBe(true);
  });
  it("admissão exata 32 MiB local; 32 MiB+1 e IA acima de 2 MiB recusadas antes storage", async () => {
    const base = pdf188(3); const bytes = Buffer.concat([base, Buffer.alloc(32 * 1024 * 1024 - base.length, 32)]);
    const p = preparado({ paginas: 3 }, {}, bytes); expect(await local(p.doc, p.deps)).toMatchObject({ success: true, paginasTotal: 3 });
    expect(p.deps.leitorLocal.mock.calls[0][0].length).toBe(32 * 1024 * 1024);
    const oversized = preparado({ tamanhoBytes: 32 * 1024 * 1024 + 1 });
    expect(await local(oversized.doc, oversized.deps)).toMatchObject({ motivo: "limite_bytes", ocrExecutado: false });
    expect(oversized.deps.obterUrl).not.toHaveBeenCalled();
    const ai = preparado({ tamanhoBytes: 2 * 1024 * 1024 + 1 });
    expect(await ia(ai.doc, ai.deps)).toMatchObject({ motivo: "limite_bytes", ocrExecutado: false });
    expect(ai.deps.obterUrl).not.toHaveBeenCalled(); expect(ai.deps.leitorLocal).not.toHaveBeenCalled();
  });
  it("já legível não reescrito e texto curto concluído admite local", async () => {
    const p = preparado({ status: "concluido", textoExtraido: TEXTO188 }); const before = structuredClone(p.wire.state);
    expect(await local(p.doc, p.deps)).toMatchObject({ success: false, motivo: "estado_alterado", ocrExecutado: false, persistido: false });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.leitorLocal).not.toHaveBeenCalled(); expect(p.wire.state).toEqual(before);
    const short = preparado({ status: "concluido", textoExtraido: "curto" });
    expect(await local(short.doc, short.deps)).toMatchObject({ success: true, persistido: true });
  });
  it.each([
    ["hospital", { estabelecimentoId: 20 }, "escopo_invalido"],
    ["namespace", { storageKey: "contratos-convenios/10/8/scan.pdf" }, "escopo_invalido"],
    ["manifest", { storageKey: "contratos-upload/7/2/manifest.json" }, "escopo_invalido"],
    ["traversal", { storageKey: "contratos-convenios/10/7/../scan.pdf" }, "escopo_invalido"],
    ["MIME metadata", { mimeType: "text/plain" }, "pdf_invalido"],
  ])("rejeita %s antes storage/motor", async (_name, extra, motivo) => {
    const p = preparado(extra); expect(await local(p.doc, p.deps)).toMatchObject({ motivo, persistido: false, ocrExecutado: false });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.leitorLocal).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("sem autorização e hospital canônico divergente rejeitados antes aquisição", async () => {
    const p = preparado(); expect(await local(p.doc, { ...p.deps, autorizacao: undefined })).toMatchObject({ motivo: "escopo_invalido" });
    p.wire.state.contracts[0].estabelecimentoId = 20;
    expect(await local(p.doc, p.deps)).toMatchObject({ motivo: "escopo_invalido" }); expect(p.deps.obterUrl).not.toHaveBeenCalled();
  });
  it.each(["hash", "MIME bytes", "length", "stale", "hospital antes motor"])("integridade %s falha antes motor", async kind => {
    const p = preparado();
    if (kind === "hash") { p.doc.sha256 = "a".repeat(64); p.wire.state.docs[0].sha256 = p.doc.sha256; }
    if (kind === "MIME bytes") p.deps.transporte = vi.fn(transporte188(p.bytes, { mime: "application/octet-stream" })) as any;
    if (kind === "length") p.deps.transporte = vi.fn(transporte188(p.bytes, { length: String(p.bytes.length + 1) })) as any;
    if (kind === "stale") p.wire.state.docs[0].updatedAt = new Date("2099-01-01T00:00:00Z");
    if (kind === "hospital antes motor") p.deps.transporte = vi.fn(async () => { p.wire.state.contracts[0].estabelecimentoId = 20; return transporte188(p.bytes)(); }) as any;
    expect(await local(p.doc, p.deps)).toMatchObject({ success: false, persistido: false, ocrExecutado: false });
    expect(p.deps.leitorLocal).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("pdfinfo independente: documento sem metadata/fake motor não reduz 26 páginas nem inventa count", async () => {
    const p = preparado({ paginas: null }, {}, pdf188(26));
    expect(await local(p.doc, p.deps)).toMatchObject({ paginasTotal: 26, motivo: "limite_paginas", ocrExecutado: false });
    expect(p.deps.leitorLocal).not.toHaveBeenCalled();
    const mismatch = preparado({ paginas: 2 }, {}, pdf188(3));
    expect(await local(mismatch.doc, mismatch.deps)).toMatchObject({ paginasTotal: 3, motivo: "pdf_invalido", ocrExecutado: false });
    expect(mismatch.deps.leitorLocal).not.toHaveBeenCalled();
    const fake = preparado({ paginas: null }); fake.deps.leitorLocal.mockResolvedValue(resultado(1));
    expect(await local(fake.doc, fake.deps)).toMatchObject({ paginasTotal: 2, motivo: "leitura_incompleta", persistido: false });
  });
  it.each([
    ["página vazia", resultado(2, { paginasTexto: [{ numero: 1, texto: TEXTO188 }, { numero: 2, texto: " " }] }), "leitura_incompleta"],
    ["duplicadas", resultado(2, { paginasTexto: [{ numero: 1, texto: TEXTO188 }, { numero: 1, texto: TEXTO188 }] }), "leitura_incompleta"],
    ["ordem trocada", resultado(2, { paginasTexto: [{ numero: 2, texto: TEXTO188 }, { numero: 1, texto: TEXTO188 }] }), "leitura_incompleta"],
    ["texto agregado fabricado", resultado(2, { texto: TEXTO188 + " INVENTADO" }), "resposta_invalida"],
    ["falso completo", resultado(2, { completo: false }), "leitura_incompleta"],
    ["contagem lida parcial", resultado(2, { paginasLidas: 1 }), "leitura_incompleta"],
    ["resumo sem páginas", resultado(2, { paginasTexto: [], texto: TEXTO188 }), "leitura_incompleta"],
  ])("nenhum parcial aceito: %s", async (_name, response, motivo) => {
    const p = preparado(); p.deps.leitorLocal.mockResolvedValue(response);
    const r = await local(p.doc, p.deps); expect(r).toMatchObject({ success: false, motivo, persistido: false, integral: false, itensIdentificados: 0 });
    expect(r).not.toHaveProperty("textoExtraido"); expect(r).not.toHaveProperty("pontosImportantes"); expect(p.wire.updates).toBe(0);
  });
  it.each(["binarios_indisponiveis", "pdf_protegido", "operacao_em_andamento", "cancelado", "prazo_esgotado"])("motivo seguro do motor %s não é substituído por falha genérica", async motivo => {
    const p = preparado(); p.deps.leitorLocal.mockResolvedValue({ status: "ocr_necessario", completo: false,
      paginas: 0, paginasLidas: 0, motivo, avisoSeguro: "SYNTHETIC_PRIVATE_DETAIL" });
    const r = await local(p.doc, p.deps); expect(r).toMatchObject({ success: false, motivo, persistido: false, itensIdentificados: 0 });
    expect(r).not.toHaveProperty("textoExtraido"); expect(JSON.stringify(r)).not.toContain("PRIVATE"); expect(p.wire.updates).toBe(0);
  });
  it("saída por página >64 KiB refutada sem truncamento nem write", async () => {
    const p = preparado(); const text = "Z".repeat(64 * 1024 + 1);
    p.deps.leitorLocal.mockResolvedValue(resultado(2, { paginasTexto: [{ numero: 1, texto: text }, { numero: 2, texto: TEXTO188 }], texto: `${text}\n\n${TEXTO188}` }));
    expect(await local(p.doc, p.deps)).toMatchObject({ motivo: "resposta_invalida", persistido: false }); expect(p.wire.updates).toBe(0);
  });
  it("entrada pública IA não aceita trocar limites pelo campo modo interno", async () => {
    const p = preparado({ tamanhoBytes: 2 * 1024 * 1024 + 1 });
    expect(await ia(p.doc, { ...p.deps, modo: "local" } as any)).toMatchObject({ motivo: "limite_bytes", ocrExecutado: false });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.leitorLocal).not.toHaveBeenCalled();
  });
  it("pontos resumo não contam como itens e texto insuficiente não vira sucesso", async () => {
    const p = preparado(); const response = resultado(2); response.paginasTexto.forEach(p => { p.texto = "Pagamento em trinta dias. Vigência contratual e prazo de recurso, confirmar integralmente no PDF original."; });
    response.texto = response.paginasTexto.map(p => p.texto).join("\n\n"); p.deps.leitorLocal.mockResolvedValue(response);
    expect(await local(p.doc, p.deps)).toMatchObject({ success: true, itensIdentificados: 0 });
    const short = preparado(); short.deps.leitorLocal.mockResolvedValue(resultado(2, { paginasTexto: [{ numero: 1, texto: "a" }, { numero: 2, texto: "b" }], texto: "a\n\nb" }));
    expect(await local(short.doc, short.deps)).toMatchObject({ motivo: "texto_insuficiente", persistido: false });
  });
  it("lock intermodo local ativo refuta IA antes storage/LLM; soltura após settle", async () => {
    const p = preparado(); let release!: (v: any) => void;
    p.deps.leitorLocal = vi.fn(() => new Promise(r => { release = r; })) as any;
    const first = local(p.doc, p.deps); await until(() => !!release);
    const urlCalls = p.deps.obterUrl.mock.calls.length;
    expect(await ia(p.doc, p.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    expect(p.deps.obterUrl.mock.calls).toHaveLength(urlCalls); expect(p.deps.chamarLLM).not.toHaveBeenCalled();
    release(resultado()); expect(await first).toMatchObject({ success: true });
  });
  it("lock intermodo IA ativa refuta local antes storage/motor", async () => {
    const p = preparado(); let release!: (v: any) => void;
    p.deps.chamarLLM = vi.fn(() => new Promise(r => { release = r; })) as any;
    const first = ia(p.doc, p.deps); await until(() => !!release);
    expect(await local(p.doc, p.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    expect(p.deps.leitorLocal).not.toHaveBeenCalled(); release(resposta188()); expect(await first).toMatchObject({ success: true });
  });
  it("reserva teto local antes download refuta outro documento até aquisição abortada terminar", async () => {
    const p = preparado(), q = preparado(); const controller = new AbortController();
    let entered = false, release!: () => void;
    p.deps.obterUrl = vi.fn(() => new Promise((_resolve, reject) => { entered = true; release = () => reject(Error("SYNTHETIC_STORAGE_RELEASE")); })) as any;
    const first = local(p.doc, { ...p.deps, signal: controller.signal }); await until(() => entered);
    expect(await local(q.doc, q.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    expect(q.deps.obterUrl).not.toHaveBeenCalled(); controller.abort();
    expect(await first).toMatchObject({ motivo: "cancelado", persistido: false }); release();
    expect(await local(q.doc, q.deps)).toMatchObject({ success: true });
  });
  it("reserva local não libera para documento distinto quando motor ignora cancelamento", async () => {
    const p = preparado(), q = preparado(); const controller = new AbortController(); let release!: (v: any) => void;
    p.deps.leitorLocal = vi.fn(() => new Promise(r => { release = r; })) as any;
    const first = local(p.doc, { ...p.deps, signal: controller.signal }); await until(() => !!release); controller.abort();
    expect(await first).toMatchObject({ motivo: "cancelado", persistido: false });
    expect(await local(q.doc, q.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    expect(q.deps.obterUrl).not.toHaveBeenCalled(); release(resultado()); await new Promise(r => setTimeout(r, 15));
    expect(await local(q.doc, q.deps)).toMatchObject({ success: true }); expect(p.wire.updates).toBe(0);
  });
  it("cancelamento/deadline bloqueia escrita tardia e reentrada até motor settle", async () => {
    const p = preparado(); let release!: (v: any) => void;
    p.deps.leitorLocal = vi.fn(() => new Promise(r => { release = r; })) as any;
    const first = local(p.doc, { ...p.deps, tempoMs: 150 }); await until(() => !!release);
    expect(await first).toMatchObject({ motivo: "prazo_esgotado", ocrExecutado: true, persistido: false });
    expect(await local(p.doc, p.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    release(resultado()); await new Promise(r => setTimeout(r, 15)); expect(p.wire.updates).toBe(0);
    p.deps.leitorLocal.mockResolvedValue(resultado()); expect(await local(p.doc, p.deps)).toMatchObject({ success: true });
  });
  it.each(["doc", "contrato"])("versão alterada durante OCR (%s) refutada no SELECT FOR UPDATE", async kind => {
    const p = preparado(); p.deps.leitorLocal.mockImplementation(async () => {
      if (kind === "doc") p.wire.state.docs[0].pontosImportantes = [{ adulterado: true }]; else p.wire.state.contracts[0].status = "inativo";
      return resultado();
    });
    expect(await local(p.doc, p.deps)).toMatchObject({ motivo: "estado_alterado", persistido: false, integral: true });
    expect(p.wire.updates).toBe(0); expect(p.wire.rollbacks).toBe(1);
  });
  it.each([
    ["CAS zero", { zeroRows: true }, "estado_alterado"],
    ["readback", { corruptReadback: true }, "persistencia_falhou"],
    ["update", { failUpdateAt: 1 }, "persistencia_falhou"],
  ])("%s: rollback confirmado e nenhum texto parcial", async (_name, options, motivo) => {
    const p = preparado({}, options); const r = await local(p.doc, p.deps);
    expect(r).toMatchObject({ motivo, persistido: false, integral: true, incertos: 0 });
    expect(r).not.toHaveProperty("textoExtraido"); expect(p.wire.rollbacks).toBe(1); expect(p.wire.commits).toBe(0);
    expect(p.wire.state.docs[0].textoExtraido).toBe(""); expect(JSON.stringify(r)).not.toContain("SYNTHETIC");
  });
  it.each([
    ["COMMIT ACK perdido", { commitAckLostAt: 1 }],
    ["rollback ACK perdido", { corruptReadback: true, rollbackError: new Error("SYNTHETIC_PRIVATE_ROLLBACK") }],
  ])("%s: quarentena compartilhada e reentrada IA só leitura", async (_name, options) => {
    const contratoId = ++seq;
    const p = preparado({ contratoId, storageKey: `contratos-convenios/10/${contratoId}/scan.pdf` }, options);
    p.wire.state.contracts[0].id = contratoId;
    p.deps.autorizacao = { ...auth188, contratoId };
    const r = await local(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, status: "incerto", persistido: null, persistenciaIncerta: true,
      concluidosConfirmados: 0, incertos: 1, efeitos: { documentosPersistidos: null, alteracoesPossiveis: true } });
    expect(r).not.toHaveProperty("textoExtraido"); const before = p.wire.calls.length;
    expect(await ia(p.doc, p.deps)).toMatchObject({ status: "incerto", persistido: null, ocrExecutado: false });
    expect(p.wire.calls.slice(before).every(c => c.sql.startsWith("select") && !c.sql.includes("for update"))).toBe(true);
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.deps.leitorLocal).toHaveBeenCalledTimes(1);
    if (options.commitAckLostAt) expect(await local(structuredClone(p.wire.state.docs[0]), p.deps)).toMatchObject({ status: "incerto",
      reconciliacao: { estado: "pos_estado_observado", novaPreviaNecessaria: false } });
  });
  it("lote três PDFs / 25 páginas e legível intocado", async () => {
    const p = preparadoLote([9, 8, 8]); const normal = documento188({ id: ++seq, status: "concluido", textoExtraido: TEXTO188 });
    p.wire.state.docs.push(normal);
    // Distinct-sized fixtures can share equal sizes for equal page counts, which is intentionally harmless.
    const r = await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps);
    expect(r).toMatchObject({ success: true, metodo: "local", totalPendentesOcr: 3, concluidos: 3, concluidosConfirmados: 3,
      executados: 3, paginasTotal: 25, paginasLidas: 25, permanecemOcr: 0, itensIdentificados: 6 });
    expect(p.wire.commits).toBe(3); expect(p.wire.state.docs.at(-1)!.textoExtraido).toBe(TEXTO188);
  });
  it("lote 4 documentos e bytes totais >32 MiB barrados no preflight antes storage", async () => {
    const p = preparadoLote([2, 2, 2, 2]); expect(await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps)).toMatchObject({ motivo: "limite_lote", executados: 0, falhas: 4 });
    expect(p.deps.obterUrl).not.toHaveBeenCalled();
    const q = preparadoLote([2, 2]); q.wire.state.docs.forEach(d => { d.tamanhoBytes = 17 * 1024 * 1024; });
    expect(await lote({ contratoId: 7, estabelecimentoId: 10 }, q.deps)).toMatchObject({ motivo: "limite_lote", executados: 0, falhas: 2 });
    expect(q.deps.obterUrl).not.toHaveBeenCalled(); expect(q.wire.updates).toBe(0);
  });
  it.each([null, -1, "inválido"])("lote contagem %s inválida falha fechado", async countOverride => {
    const p = preparadoLote([2], { countOverride });
    expect(await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps)).toMatchObject({ success: false, motivo: "persistencia_falhou", executados: 0 });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("lote MIME inválido em segundo documento não admite o primeiro storage/OCR", async () => {
    const p = preparadoLote([2, 2]); p.wire.state.docs[1].mimeType = "text/plain";
    expect(await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps)).toMatchObject({ success: false, motivo: "pdf_invalido", executados: 0 });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.leitorLocal).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("lote orçamento cumulativo 25 páginas impede OCR do documento que excederia", async () => {
    const p = preparadoLote([13, 13]); const r = await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps);
    expect(r).toMatchObject({ success: false, status: "parcial", concluidos: 1, falhas: 1, motivo: "limite_lote" });
    expect(p.deps.leitorLocal).toHaveBeenCalledTimes(1); expect(p.wire.commits).toBe(1);
  });
  it("lote primeiro confirmado / segundo COMMIT incerto interrompe terceiro", async () => {
    const p = preparadoLote([2, 2, 2], { commitAckLostAt: 2 }); const r = await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps);
    expect(r).toMatchObject({ success: false, status: "incerto", persistido: null, totalPendentesOcr: 3, concluidos: 1,
      concluidosConfirmados: 1, incertos: 1, falhas: 0, naoExecutados: 1, permanecemOcr: null });
    expect(p.deps.leitorLocal).toHaveBeenCalledTimes(2); expect(p.deps.obterUrl).toHaveBeenCalledTimes(2); expect(p.wire.commits).toBe(2);
    const before = p.wire.calls.length; expect(await lote({ contratoId: 7, estabelecimentoId: 10 }, p.deps)).toMatchObject({ status: "incerto", executados: 0 });
    expect(p.wire.calls.slice(before).every(c => c.sql.startsWith("select"))).toBe(true);
  });
  it("lote prazo global interrompe segundo/terceiro, contabiliza confirmado e não executados", async () => {
    const p = preparadoLote([2, 2, 2]); let release!: (v: any) => void;
    p.deps.leitorLocal.mockImplementationOnce(async () => resultado()).mockImplementationOnce(() => new Promise(r => { release = r; }));
    const pending = lote({ contratoId: 7, estabelecimentoId: 10 }, { ...p.deps, tempoMs: 220 });
    await until(() => !!release); const r = await pending;
    expect(r).toMatchObject({ success: false, status: "parcial", concluidosConfirmados: 1, executados: 2, cancelados: 2, naoExecutados: 1 });
    expect(p.deps.leitorLocal).toHaveBeenCalledTimes(2); expect(p.deps.obterUrl).toHaveBeenCalledTimes(2);
    release(resultado()); await new Promise(r => setTimeout(r, 15)); expect(p.wire.commits).toBe(1);
  });
});

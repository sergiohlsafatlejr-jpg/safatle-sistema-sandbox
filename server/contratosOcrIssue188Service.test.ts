import { beforeEach, describe, expect, it, vi } from "vitest";
import { executarOcrDocumentoContrato as ocr, executarOcrDocumentosContrato as bulk, normalizarTextoPdf } from "./contratosConveniosPdfService";
import { extrairLinhasTabelaValoresPdf } from "./contratosConveniosDossieService";
import { contratosConveniosDocumentos as table } from "../drizzle/schema";
import { OCR188_LIMITES, OCR188_SLOTS_LOCAIS, Ocr188Error, contarPaginasOcr188 } from "./contratosOcrIssue188";
import { auth188, contrato188, database188, documento188, pdf188, pdfDistinto188, resposta188, TEXTO188, transporte188 } from "./contratosOcrIssue188Fixture";
function prepared(extra: any = {}, options: any = {}, bytes = pdf188()) {
  const doc = documento188(extra, bytes); const wire = database188([doc], [contrato188()], options);
  const deps = { database: wire.db, autorizacao: auth188, obterUrl: vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/scan.pdf" })),
    transporte: vi.fn(transporte188(bytes)) as any, chamarLLM: vi.fn(async () => resposta188()) as any };
  return { doc, bytes, wire, deps };
}
const until = async (fn: () => boolean) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise(r => setTimeout(r, 5)); expect(fn()).toBe(true); };
beforeEach(() => { vi.clearAllMocks(); });
describe("Issue188 — serviço real, PDF real sintético, Drizzle real com wire simulado", () => {
  it("P01 prova parser em PDF real multipágina e limite 3 páginas antes da IA", async () => {
    expect(await contarPaginasOcr188(pdf188(2), new AbortController().signal)).toBe(2);
    const p = prepared({ paginas: 3 }, {}, pdf188(3));
    expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, paginasTotal: 3, motivo: "limite_paginas", ocrExecutado: false, persistido: false });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("P02 preserva assertions essenciais originais: texto, cláusulas, duas linhas, write única e file_url dos bytes verificados", async () => {
    const p = prepared(); const r = await ocr(p.doc, p.deps);
    expect(p.deps.chamarLLM).toHaveBeenCalledTimes(1);
    const payload = p.deps.chamarLLM.mock.calls[0][0];
    expect(payload.messages[1].content).toEqual(expect.arrayContaining([expect.objectContaining({ type: "file_url",
      file_url: { url: `data:application/pdf;base64,${p.bytes.toString("base64")}`, mime_type: "application/pdf" } })]));
    expect(r).toMatchObject({ status: "concluido", success: true, ocrExecutado: true, integral: true, persistido: true,
      paginas: 2, paginasTotal: 2, paginasLidas: 2, executados: 1, concluidos: 1, falhas: 0, cancelados: 0 });
    expect(r.textoExtraido).toContain("10101012"); expect(r.pontosImportantes!.length).toBeGreaterThanOrEqual(2);
    expect(p.wire.updates).toBe(1); expect(p.wire.commits).toBe(1);
    expect(p.wire.state.docs[0]).toMatchObject({ status: "concluido", paginas: 2, erroProcessamento: null });
    expect(extrairLinhasTabelaValoresPdf(r.textoExtraido!, r.nomeArquivo)).toEqual(expect.arrayContaining([
      ["10101012", expect.any(String), 185, "scan-sintetico.pdf"], ["40304361", expect.any(String), 28.5, "scan-sintetico.pdf"],
    ]));
    const sql = p.wire.calls.find(c => c.sql.startsWith("update"))!.sql;
    expect(sql).toMatch(/updatedAt/); expect(sql).toMatch(/sha256/); expect(sql).toMatch(/storageKey/); expect(sql).toMatch(/textoExtraido/); expect(sql).toMatch(/status/);
    expect(p.wire.calls.filter(c => c.sql.startsWith("select") && c.sql.includes("for update"))).toHaveLength(2);
    expect(p.wire.calls.filter(c => c.sql.startsWith("update")).every(c => c.sql.startsWith("update `contratos_convenios_documentos`"))).toBe(true);
  });
  it.each([
    ["S01 finish_reason length", resposta188(2, {}, "length"), "resposta_invalida"],
    ["S02 apenas uma página", resposta188(1), "leitura_incompleta"],
    ["S03 texto vazio com resumo longo", resposta188(2, { paginas: [{ numero: 1, completa: true, textoTranscrito: "" }, { numero: 2, completa: true, textoTranscrito: "" }] }), "leitura_incompleta"],
    ["S04 schema obrigatório ausente", { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ textoTranscrito: TEXTO188, pontos: [{ categoria: "INEXISTENTE" }] }) } }] }, "resposta_invalida"],
    ["S05 estimativa decimal 1000.5 não clampada", resposta188(2, { paginasTotal: 1000.5 }), "resposta_invalida"],
    ["S15 JSON sintaticamente inválido", { choices: [{ finish_reason: "stop", message: { content: "{INVALID_JSON" } }] }, "resposta_invalida"],
    ["página explicitamente incompleta", resposta188(2, { paginas: [{ numero: 1, completa: false, textoTranscrito: TEXTO188 }, { numero: 2, completa: true, textoTranscrito: TEXTO188 }] }), "leitura_incompleta"],
    ["páginas duplicadas", resposta188(2, { paginas: [{ numero: 1, completa: true, textoTranscrito: TEXTO188 }, { numero: 1, completa: true, textoTranscrito: TEXTO188 }] }), "leitura_incompleta"],
    ["ponto inválido não filtrado", resposta188(2, { pontos: [{ categoria: "INEXISTENTE", titulo: "S", resumo: TEXTO188, prioridade: "alta" }] }), "resposta_invalida"],
    ["schema com campo extra", resposta188(2, { fabricado: true }), "resposta_invalida"],
  ])("reprova %s sem persistência nem resumo fabricado", async (_label, response, motivo) => {
    const p = prepared(); p.deps.chamarLLM.mockResolvedValue(response);
    const r = await ocr(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, ocrExecutado: true, integral: false, persistido: false, motivo });
    expect(r).not.toHaveProperty("textoExtraido"); expect(r).not.toHaveProperty("pontosImportantes"); expect(p.wire.updates).toBe(0);
  });
  it("S06 banco null falha antes do storage e IA", async () => {
    const p = prepared(); const r = await ocr(p.doc, { ...p.deps, database: null });
    expect(r).toMatchObject({ success: false, ocrExecutado: false, persistido: false, motivo: "banco_indisponivel" });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.chamarLLM).not.toHaveBeenCalled();
  });
  it("S07 affectedRows zero faz rollback e nunca declara persistido", async () => {
    const p = prepared({}, { zeroRows: true }); const r = await ocr(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, integral: true, persistido: false, motivo: "estado_alterado" });
    expect(p.wire.updates).toBe(1); expect(p.wire.rollbacks).toBe(1); expect(p.wire.commits).toBe(0); expect(p.wire.state.docs[0].textoExtraido).toBe("");
  });
  it("S08 key divergente é recusada antes de aquisição e IA", async () => {
    const p = prepared(); p.deps.obterUrl.mockResolvedValue({ key: "outro-key", url: "https://crosshost.example.invalid/not-pdf.bin" });
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "pdf_invalido", persistido: false });
    expect(p.deps.transporte).not.toHaveBeenCalled(); expect(p.deps.chamarLLM).not.toHaveBeenCalled();
  });
  it("S09 URL relativa é recusada em vez de repassada ao LLM", async () => {
    const p = prepared(); p.deps.obterUrl.mockResolvedValue({ key: p.doc.storageKey, url: "/manus-storage/sintetico.pdf" });
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "storage_indisponivel", persistido: false });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled();
  });
  it("S10 storage indisponível não aciona fallback local ilegítimo", async () => {
    const p = prepared(); p.deps.obterUrl.mockRejectedValue(new Error("SYNTHETIC_STORAGE_FAILURE"));
    expect(await ocr(p.doc, p.deps)).toMatchObject({ status: "ocr_necessario", ocrExecutado: false, motivo: "storage_indisponivel" });
    expect(p.deps.transporte).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it.each(["mime", "hash", "tamanho", "cabecalho", "parser"])("bytes autorizados: rejeita %s divergente sem IA", async kind => {
    let p = prepared();
    if (kind === "mime") p.deps.transporte = vi.fn(transporte188(p.bytes, { mime: "application/octet-stream" })) as any;
    if (kind === "hash") p = prepared({ sha256: "a".repeat(64) });
    if (kind === "tamanho") p.deps.transporte = vi.fn(transporte188(p.bytes, { length: String(p.bytes.length + 1) })) as any;
    if (kind === "cabecalho" || kind === "parser") p = prepared({ paginas: null }, {}, Buffer.from(kind === "parser" ? "%PDF-1.4\nINVALID_STRUCTURE" : "NOT_PDF_FIXTURE"));
    expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, motivo: "pdf_invalido", persistido: false });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("S11 LONGTEXT/JSON multibyte >64KiB conservados sem truncar", async () => {
    const long = "Á".repeat(80000); expect(normalizarTextoPdf(long)).toHaveLength(80000);
    const p = prepared(); p.deps.chamarLLM.mockResolvedValue(resposta188(2, { paginas: [
      { numero: 1, completa: true, textoTranscrito: long.slice(0, 40000) }, { numero: 2, completa: true, textoTranscrito: long.slice(40000) },
    ] }));
    const r = await ocr(p.doc, p.deps);
    expect(r.persistido).toBe(false); // join separators exceed precisely declared 160000-byte output ceiling
    p.deps.chamarLLM.mockResolvedValue(resposta188(2, { paginas: [
      { numero: 1, completa: true, textoTranscrito: long.slice(0, 39999) }, { numero: 2, completa: true, textoTranscrito: long.slice(40000) },
    ] }));
    const r2 = await ocr(p.doc, p.deps); expect(r2.persistido).toBe(true); expect(Buffer.byteLength(r2.textoExtraido!)).toBe(159999);
    expect(table.textoExtraido.getSQLType()).toBe("longtext"); expect(table.pontosImportantes.getSQLType()).toBe("json");
    expect(typeof p.wire.state.docs[0].textoExtraido).toBe("string"); expect(Array.isArray(p.wire.state.docs[0].pontosImportantes)).toBe(true);
  });
  it("S12 cancelamento durante await LLM impede escrita tardia e informa tentativa iniciada", async () => {
    const p = prepared(); const controller = new AbortController(); let resolve!: (v: any) => void;
    p.deps.chamarLLM = vi.fn(() => new Promise(r => { resolve = r; })) as any;
    const pending = ocr(p.doc, { ...p.deps, signal: controller.signal });
    await until(() => p.deps.chamarLLM.mock.calls.length === 1); controller.abort();
    expect(await pending).toMatchObject({ success: false, motivo: "cancelado", ocrExecutado: true, cancelados: 1 });
    resolve(resposta188()); await new Promise(r => setTimeout(r, 10)); expect(p.wire.updates).toBe(0);
  });
  it("S13 nova chamada local pendente é refutada antes de IA", async () => {
    const p = prepared(); let resolve!: (v: any) => void; p.deps.chamarLLM = vi.fn(() => new Promise(r => { resolve = r; })) as any;
    const older = ocr(p.doc, p.deps); await until(() => p.deps.chamarLLM.mock.calls.length === 1);
    expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, motivo: "operacao_em_andamento", ocrExecutado: false });
    resolve(resposta188()); expect((await older).success).toBe(true); expect(p.wire.commits).toBe(1);
  });
  it("S13b snapshots concorrentes em módulos/réplicas distintos permitem só um commit", async () => {
    const p = prepared(); let resolve!: (v: any) => void; p.deps.chamarLLM = vi.fn(() => new Promise(r => { resolve = r; })) as any;
    const older = ocr(p.doc, p.deps); await until(() => p.deps.chamarLLM.mock.calls.length === 1);
    vi.resetModules(); const replica = await import("./contratosConveniosPdfService");
    const newer = await replica.executarOcrDocumentoContrato(p.doc, { ...p.deps, chamarLLM: vi.fn(async () => resposta188()) as any });
    expect(newer.success).toBe(true); resolve(resposta188());
    expect(await older).toMatchObject({ success: false, motivo: "estado_alterado", persistido: false });
    expect(p.wire.commits).toBe(1); expect(p.wire.updates).toBe(1); expect(p.wire.rollbacks).toBe(1);
  });
  it("S14 lote não conta status anterior concluído-curto como sucesso quando IA falha", async () => {
    const p = prepared({ status: "concluido", textoExtraido: "curto" }); p.deps.chamarLLM.mockRejectedValue(new Error("SYNTHETIC_LLM_FAILURE"));
    const r = await bulk({ contratoId: 7, estabelecimentoId: 10 }, p.deps);
    expect(r).toMatchObject({ totalPendentesOcr: 1, concluidos: 0, permanecemOcr: 1, executados: 1, falhas: 1, success: false });
    expect(r.documentos[0]).toMatchObject({ ocrExecutado: true, persistido: false, motivo: "ia_indisponivel" }); expect(p.wire.updates).toBe(0);
  });
  it("S16 falha DB e readback corrompido são sanitizados e rollback", async () => {
    for (const options of [{ failUpdateAt: 1 }, { corruptReadback: true }]) {
      const p = prepared({}, options); const r = await ocr(p.doc, p.deps);
      expect(r).toMatchObject({ success: false, persistido: false, motivo: "persistencia_falhou" });
      expect(JSON.stringify(r)).not.toContain("SYNTHETIC_SQL_PRIVATE_DETAIL"); expect(p.wire.rollbacks).toBe(1); expect(p.wire.commits).toBe(0);
    }
  });
  it("S17 lote 101 é barrado por count real antes de carregar lista/storage/LLM", async () => {
    const docs = Array.from({ length: 101 }, (_, i) => documento188({ id: i + 1, storageKey: `contratos-convenios/10/7/scan_${i + 1}.pdf` }, pdfDistinto188(i + 1))); const wire = database188(docs);
    expect(new Set(docs.map(d => d.sha256)).size).toBe(101);
    const p = prepared(); const r = await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...p.deps, database: wire.db });
    expect(r).toMatchObject({ totalPendentesOcr: 101, executados: 0, concluidos: 0, falhas: 101, permanecemOcr: 101, motivo: "limite_lote" });
    expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(wire.updates).toBe(0);
    expect(wire.calls.filter(c => c.sql.includes("count(*)"))).toHaveLength(1);
    expect(wire.calls.filter(c => c.sql.startsWith("select") && c.sql.includes("contratos_convenios_documentos"))).toHaveLength(1);
  });
  it("P03 assertions lote original: apenas pendente processado, concluído normal intocado", async () => {
    const doc = documento188(); const normal = documento188({ id: 41, status: "concluido", textoExtraido: TEXTO188 }, pdfDistinto188(41));
    expect(normal.sha256).not.toBe(doc.sha256);
    const wire = database188([normal, doc]); const p = prepared(); const r = await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...p.deps, database: wire.db });
    expect(r).toMatchObject({ success: true, totalPendentesOcr: 1, concluidos: 1, permanecemOcr: 0 });
    expect(r.documentos[0].id).toBe(42); expect(r.documentos[0].status).toBe("concluido"); expect(wire.updates).toBe(1);
    expect(wire.state.docs[0].textoExtraido).toBe(TEXTO188);
  });
  it("P04 limites bytes/meta/hospital/autorização reprovados antes de storage", async () => {
    for (const extra of [{ tamanhoBytes: OCR188_LIMITES.bytesPdf + 1 }, { storageKey: "outro/scan.pdf" }, { mimeType: "text/plain" }]) {
      const p = prepared(extra); const r = await ocr(p.doc, p.deps); expect(r.success).toBe(false); expect(p.deps.obterUrl).not.toHaveBeenCalled();
    }
    const p = prepared(); p.wire.state.contracts[0].estabelecimentoId = 20;
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "escopo_invalido" }); expect(p.deps.obterUrl).not.toHaveBeenCalled();
    expect(await ocr(p.doc, { ...p.deps, autorizacao: undefined })).toMatchObject({ motivo: "escopo_invalido" });
  });
  it("P05 documento ou contrato alterados durante LLM impedem persistência CAS", async () => {
    for (const kind of ["doc", "contrato"]) {
      const p = prepared(); p.deps.chamarLLM = vi.fn(async () => { if (kind === "doc") p.wire.state.docs[0].pontosImportantes = [{ novo: true }]; else p.wire.state.contracts[0].status = "inativo"; return resposta188(); }) as any;
      expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, motivo: "estado_alterado", persistido: false }); expect(p.wire.updates).toBe(0);
    }
  });
  it("P06 deadline lógico durante LLM responde sem write e refuta reentrada enquanto upstream segue pendente", async () => {
    const p = prepared(); let resolve!: (v: any) => void;
    p.deps.chamarLLM = vi.fn(() => new Promise(r => { resolve = r; })) as any;
    const pending = ocr(p.doc, { ...p.deps, tempoMs: 700 });
    await until(() => p.deps.chamarLLM.mock.calls.length === 1);
    expect(await pending).toMatchObject({ success: false, motivo: "prazo_esgotado", ocrExecutado: true, cancelados: 1 });
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "operacao_em_andamento", ocrExecutado: false });
    resolve(resposta188()); await new Promise(r => setTimeout(r, 10)); expect(p.wire.updates).toBe(0);
  });
  it("P07 cancelamento dentro await update faz rollback depois da resposta DB, sem commit tardio", async () => {
    const controller = new AbortController(); let entered = false, release!: () => void;
    const p = prepared({}, { beforeUpdate: async () => { entered = true; await new Promise<void>(r => { release = r; }); } });
    const pending = ocr(p.doc, { ...p.deps, signal: controller.signal });
    await until(() => entered); controller.abort(); release();
    expect(await pending).toMatchObject({ success: false, persistido: false, motivo: "cancelado", cancelados: 1 });
    expect(p.wire.updates).toBe(1); expect(p.wire.rollbacks).toBe(1); expect(p.wire.commits).toBe(0);
    expect(p.wire.state.docs[0].textoExtraido).toBe("");
  });
  it("P08 stream sem content-length não ultrapassa bytes registrados, cancela body e não chama IA", async () => {
    const p = prepared(); let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(p.bytes.length + 1)); }, cancel() { cancelled = true; } });
    p.deps.transporte = vi.fn(async () => new Response(stream, { headers: { "content-type": "application/pdf" } })) as any;
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "limite_bytes", ocrExecutado: false, persistido: false });
    expect(cancelled).toBe(true); expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("P09 quotas cumulativas bytes e páginas recusam novo PDF e não ampliam lote", async () => {
    const p = prepared();
    expect(await ocr(p.doc, { ...p.deps, acumulado: { bytes: OCR188_LIMITES.bytesLote, paginas: 0 } })).toMatchObject({ motivo: "limite_lote", ocrExecutado: false });
    expect(p.deps.obterUrl).not.toHaveBeenCalled();
    expect(await ocr(p.doc, { ...p.deps, acumulado: { bytes: 0, paginas: OCR188_LIMITES.paginasLote } })).toMatchObject({ motivo: "limite_lote", ocrExecutado: false, paginasTotal: 2 });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("P10 leitura de uma página informa 1/2 mas nunca persiste texto parcial", async () => {
    const p = prepared(); p.deps.chamarLLM.mockResolvedValue(resposta188(1));
    expect(await ocr(p.doc, p.deps)).toMatchObject({ paginasTotal: 2, paginasLidas: 1, integral: false, persistido: false, motivo: "leitura_incompleta" });
    expect(p.wire.updates).toBe(0);
  });
  it("P11 namespace final chunked autorizado aceito, manifesto/protegido/traversal falham fechado", async () => {
    const key = `contratos-upload/7/2/${"a".repeat(64)}/b${pdf188().length}/${"b".repeat(48)}/pdf/${"c".repeat(48)}.pdf`;
    const p = prepared({ storageKey: key }); expect((await ocr(p.doc, p.deps)).persistido).toBe(true);
    for (const bad of [key.replace("/pdf/", "/manifest/"), "contratos-convenios/10/7/../sintetico.pdf"]) {
      const v = prepared({ storageKey: bad }); expect(await ocr(v.doc, v.deps)).toMatchObject({ motivo: "escopo_invalido", ocrExecutado: false });
    }
    const encrypted = prepared({ paginas: null }, {}, Buffer.concat([pdf188(), Buffer.from("\n/Encrypt 1 0 R\n")]));
    expect(await ocr(encrypted.doc, encrypted.deps)).toMatchObject({ motivo: "pdf_invalido", ocrExecutado: false });
  });
  it("P12 mudança do hospital durante storage bloqueia IA no recheck imediatamente anterior", async () => {
    const p = prepared(); p.deps.transporte = vi.fn(async () => {
      p.wire.state.contracts[0].estabelecimentoId = 20;
      return transporte188(p.bytes)();
    }) as any;
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "estado_alterado", ocrExecutado: false, persistido: false });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("P13 limite positivo lote: cinco PDFs de duas páginas, cinco commits e dez páginas; sexto barrado", async () => {
    const p = prepared(); const map = new Map<string, Buffer>();
    const docs = Array.from({ length: 5 }, (_, i) => {
      const bytes = pdfDistinto188(i + 1), storageKey = `contratos-convenios/10/7/scan_${i + 1}.pdf`;
      map.set(storageKey, bytes); return documento188({ id: i + 1, storageKey }, bytes);
    });
    expect(new Set(docs.map(d => d.sha256)).size).toBe(5);
    p.deps.obterUrl = vi.fn(async (key: string) => ({ key, url: `https://storage.example.invalid/${encodeURIComponent(key)}` }));
    p.deps.transporte = vi.fn(async (url: URL) => transporte188(map.get(decodeURIComponent(url.pathname.slice(1)))!)()) as any;
    const wire = database188(docs);
    const r = await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...p.deps, database: wire.db });
    expect(r).toMatchObject({ success: true, totalPendentesOcr: 5, executados: 5, concluidos: 5, falhas: 0, paginasTotal: 10, paginasLidas: 10 });
    expect(wire.commits).toBe(5); expect(wire.updates).toBe(5);
    const sixth = documento188({ id: 6, storageKey: "contratos-convenios/10/7/scan_6.pdf" }, pdfDistinto188(6));
    const six = database188([...docs, sixth]); expect(new Set(six.state.docs.map(d => d.sha256)).size).toBe(6);
    p.deps.chamarLLM.mockClear();
    expect(await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...p.deps, database: six.db })).toMatchObject({ totalPendentesOcr: 6, motivo: "limite_lote", executados: 0, falhas: 6 });
    expect(p.deps.chamarLLM).not.toHaveBeenCalled();
  });
  it("P14/I12 COMMIT aplicado ACK perdido é incerto; reentrada só SELECT e prévia renovada, nunca retry automático", async () => {
    const p = prepared({ id: 14042 }, { commitAckLostAt: 1 });
    const r = await ocr(p.doc, p.deps);
    expect(p.wire.commits).toBe(1); expect(p.wire.rollbacks).toBe(1);
    expect(p.wire.state.docs[0]).toMatchObject({ status: "concluido" });
    expect(r).toMatchObject({ success: false, status: "incerto", persistido: null, persistenciaIncerta: true,
      motivo: "persistencia_incerta", concluidos: 0, concluidosConfirmados: 0, incertos: 1, falhas: 0,
      efeitos: { documentosPersistidos: null, documentosPersistidosConfirmados: 0, documentosPersistidosIncerto: 1, alteracoesParciais: null, alteracoesPossiveis: true } });
    expect(r).not.toHaveProperty("textoExtraido"); expect(JSON.stringify(r)).not.toContain("SYNTHETIC");
    p.deps.chamarLLM.mockClear(); p.deps.obterUrl.mockClear(); const before = p.wire.calls.length;
    expect(await ocr(p.doc, { ...p.deps, database: null })).toMatchObject({ persistido: null, status: "incerto", motivo: "persistencia_incerta" });
    const cancelled = new AbortController(); cancelled.abort();
    expect(await ocr(p.doc, { ...p.deps, signal: cancelled.signal })).toMatchObject({ persistido: null, status: "incerto", motivo: "persistencia_incerta" });
    const canonical = structuredClone(p.wire.state.docs[0]); p.wire.state.docs[0].updatedAt = new Date("2099-01-01T00:00:00Z");
    expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, persistido: null,
      reconciliacao: { estado: "releitura_necessaria", confirmaAutoriaCommit: false } });
    p.wire.state.docs[0] = canonical;
    expect(await ocr(p.doc, p.deps)).toMatchObject({ success: false, status: "incerto", persistido: null,
      reconciliacao: { somenteLeitura: true, estado: "pos_estado_observado", confirmaAutoriaCommit: false, novaPreviaNecessaria: true } });
    expect(await ocr(structuredClone(p.wire.state.docs[0]), p.deps)).toMatchObject({ success: false, persistido: null,
      reconciliacao: { estado: "pos_estado_observado", novaPreviaNecessaria: false, confirmaAutoriaCommit: false } });
    expect(p.wire.calls.slice(before).every(c => c.sql.startsWith("select") && !c.sql.includes("for update"))).toBe(true);
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(1);
  });
  it("P15/I13 lote 1 confirmado + 1 incerto informa efeitos possíveis, sem falso pending; interrompe terceiro PDF", async () => {
    const p = prepared(); const map = new Map<string, Buffer>();
    const docs = [15041, 15042, 15043].map(id => {
      const bytes = pdfDistinto188(id), storageKey = `contratos-convenios/10/7/scan_${id}.pdf`;
      map.set(storageKey, bytes); return documento188({ id, storageKey }, bytes);
    });
    const wire = database188(docs, [contrato188()], { commitAckLostAt: 2 });
    const deps = { ...p.deps, database: wire.db, obterUrl: vi.fn(async (key: string) => ({ key, url: `https://storage.example.invalid/${encodeURIComponent(key)}` })),
      transporte: vi.fn(async (url: URL) => transporte188(map.get(decodeURIComponent(url.pathname.slice(1)))!)()) as any };
    const r = await bulk({ contratoId: 7, estabelecimentoId: 10 }, deps);
    expect(r).toMatchObject({ success: false, status: "incerto", persistido: null, persistenciaIncerta: true, totalPendentesOcr: 3,
      concluidos: 1, concluidosConfirmados: 1, incertos: 1, falhas: 0, naoExecutados: 1, permanecemOcr: null,
      efeitos: { documentosPersistidos: null, documentosPersistidosConfirmados: 1, documentosPersistidosIncerto: 1, alteracoesParciais: null, alteracoesPossiveis: true } });
    expect(wire.commits).toBe(2); expect(wire.updates).toBe(2); expect(wire.state.docs[2].status).toBe("ocr_necessario");
    expect(deps.chamarLLM).toHaveBeenCalledTimes(2); const before = wire.calls.length;
    const cancelled = new AbortController(); cancelled.abort();
    expect(await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...deps, signal: cancelled.signal })).toMatchObject({ status: "incerto", persistido: null, permanecemOcr: null });
    expect(await bulk({ contratoId: 7, estabelecimentoId: 10 }, { ...deps, database: null })).toMatchObject({ status: "incerto", persistido: null, permanecemOcr: null });
    expect(await bulk({ contratoId: 7, estabelecimentoId: 10 }, deps)).toMatchObject({ success: false, status: "incerto", persistido: null,
      totalPendentesOcr: null, permanecemOcr: null, executados: 0, incertos: 1 });
    expect(wire.calls.slice(before).every(c => c.sql.startsWith("select") && !c.sql.includes("for update"))).toBe(true);
    expect(wire.updates).toBe(2); expect(deps.chamarLLM).toHaveBeenCalledTimes(2);
  });
  it("P16/I19 ACK perdido com rollback indisponível não afirma zero efeitos nem expõe SQL", async () => {
    const p = prepared({ id: 16042 }, { commitAckLostAt: 1, rollbackError: new Error("SYNTHETIC_ROLLBACK_SQL_PRIVATE_DETAIL") });
    const r = await ocr(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, status: "incerto", persistido: null, persistenciaIncerta: true,
      efeitos: { documentosPersistidos: null, alteracoesParciais: null, alteracoesPossiveis: true } });
    expect(p.wire.commits).toBe(1); expect(p.wire.state.docs[0].status).toBe("concluido"); expect(JSON.stringify(r)).not.toContain("SYNTHETIC");
    await ocr(structuredClone(p.wire.state.docs[0]), p.deps); // Explicit readonly reconciliation only.
  });
  it.each([new Error("SYNTHETIC_ROLLBACK_LOST"), new Ocr188Error("cancelado")])("P17 rollback que substitui guardError (%s) permanece incerto mesmo sem commit observado", async rollbackError => {
    const p = prepared({ id: rollbackError instanceof Ocr188Error ? 17043 : 17042 }, { corruptReadback: true, rollbackError });
    const r = await ocr(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, persistido: null, persistenciaIncerta: true, status: "incerto", motivo: "persistencia_incerta" });
    expect(p.wire.commits).toBe(0); expect(p.wire.rollbacks).toBe(1);
    const before = p.wire.calls.length;
    expect(await ocr(p.doc, p.deps)).toMatchObject({ persistido: null, ocrExecutado: false, status: "incerto" });
    expect(p.wire.calls.slice(before).every(c => c.sql.startsWith("select"))).toBe(true); expect(p.wire.updates).toBe(1);
  });
  it("P18 O18803 falha só devolve metadados, sem copiar/truncar LONGTEXT 400000 bytes e 65 pontos legados", async () => {
    const p = prepared({ id: 18042, textoExtraido: "Z".repeat(400000), pontosImportantes: Array.from({ length: 65 }, () =>
      ({ categoria: "partes", titulo: "T".repeat(161), resumo: "R".repeat(601), prioridade: "alta" })) });
    const before = structuredClone(p.wire.state.docs); p.deps.obterUrl.mockRejectedValue(new Error("SYNTHETIC_STORAGE_FAILURE"));
    const r = await ocr(p.doc, p.deps);
    expect(r).not.toHaveProperty("textoExtraido"); expect(r).not.toHaveProperty("pontosImportantes");
    expect(Buffer.byteLength(JSON.stringify(r))).toBeLessThan(2048); expect(p.wire.state.docs).toEqual(before); expect(p.wire.updates).toBe(0);
  });
  it("P19 O18804 overflow responde dentro do orçamento sem esperar cancel custom nunca resolvido", async () => {
    const p = prepared({ id: 19042 }); let cancelled = false, release!: () => void;
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(p.bytes.length + 1)); },
      cancel() { cancelled = true; return new Promise<void>(r => { release = r; }); } });
    p.deps.transporte = vi.fn(async () => new Response(stream, { headers: { "content-type": "application/pdf" } })) as any;
    const r = await ocr(p.doc, { ...p.deps, tempoMs: 250 });
    expect(r).toMatchObject({ motivo: "limite_bytes", persistido: false, ocrExecutado: false }); expect(cancelled).toBe(true);
    expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0); release();
  });
  it("P20 100 slots locais máximos, inclui quarentena incerta e upstream pendente; sem Set ilimitado ou IA", async () => {
    expect(OCR188_SLOTS_LOCAIS).toBe(100);
    const holders: Promise<unknown>[] = [], releases: (() => void)[] = []; let refused = false;
    for (let i = 0; i <= OCR188_SLOTS_LOCAIS; i++) {
      const p = prepared({ id: 20000 + i }); let entered = false;
      p.deps.obterUrl = vi.fn(() => new Promise((_resolve, reject) => { entered = true; releases.push(() => reject(new Error("SYNTHETIC_RELEASE"))); })) as any;
      let settled = false, result: any;
      holders.push(ocr(p.doc, p.deps).then(r => { settled = true; result = r; }));
      await until(() => entered || settled);
      if (settled) { expect(result).toMatchObject({ motivo: "limite_operacoes", ocrExecutado: false, persistido: false }); refused = true; break; }
    }
    expect(refused).toBe(true); expect(releases.length).toBeLessThanOrEqual(100); expect(releases.length).toBeGreaterThan(0);
    releases.forEach(release => release()); await Promise.all(holders);
    const p = prepared({ id: 21042 }); p.deps.obterUrl.mockRejectedValue(new Error("SYNTHETIC_STORAGE_FAILURE"));
    expect(await ocr(p.doc, p.deps)).toMatchObject({ motivo: "storage_indisponivel" });
  });
});

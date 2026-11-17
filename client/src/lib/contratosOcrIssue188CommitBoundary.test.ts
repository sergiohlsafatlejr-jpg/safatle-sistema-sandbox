import { describe, expect, it, vi } from "vitest";
import { executarOcrDocumentoContrato, executarOcrDocumentosContrato } from "../../../server/contratosConveniosPdfService";
import { auth188, contrato188, database188, documento188, pdfDistinto188, resposta188, transporte188 } from "../../../server/contratosOcrIssue188Fixture";
import { documentoOcrConfirmado, mensagemOcr, type OrigemOcr } from "./contratosOcrIssue188";

// Service + real installed parser/Drizzle on restricted synthetic wire; only
// external DB/storage/LLM are synthetic. JSON round trip is not HTTP proof.
const operacaoId = "synthetic-commit-boundary";
const origem: OrigemOcr = { contratoId: 807, estabelecimentoId: 810, documentoIds: [8041, 8042], ocr: true, bases: [] };
function preparar(lostAt?: number, corruptReadback = false) {
  const map = new Map<string, Buffer>();
  const docs = origem.documentoIds.map(id => {
    const bytes = pdfDistinto188(id), storageKey = `contratos-convenios/810/807/scan_${id}.pdf`;
    map.set(storageKey, bytes); return documento188({ id, contratoId: 807, estabelecimentoId: 810, storageKey }, bytes);
  });
  const wire = database188(docs, [contrato188({ id: 807, estabelecimentoId: 810 })], { commitAckLostAt: lostAt, corruptReadback });
  const deps = { database: wire.db, autorizacao: { ...auth188, contratoId: 807, estabelecimentoId: 810 }, operacaoId,
    obterUrl: vi.fn(async (key: string) => ({ key, url: `https://storage.example.invalid/${encodeURIComponent(key)}` })),
    transporte: vi.fn(async (url: URL) => transporte188(map.get(decodeURIComponent(url.pathname.slice(1)))!)()) as any,
    chamarLLM: vi.fn(async () => resposta188()) as any };
  return { docs, wire, deps };
}
describe("Issue188 fronteira JSON de serviço real e helper UI: ACK perdido não vira sucesso/pending falso", () => {
  it("lote real 1 confirmado + 1 incerto mantém ambos efeitos na UI e próximo lote é readonly", async () => {
    const p = preparar(2);
    const resposta = JSON.parse(JSON.stringify(await executarOcrDocumentosContrato({ contratoId: 807, estabelecimentoId: 810 }, p.deps)));
    expect(p.wire.commits).toBe(2); expect(resposta).toMatchObject({ success: false, status: "incerto", persistido: null,
      permanecemOcr: null, concluidosConfirmados: 1, incertos: 1, efeitos: { documentosPersistidos: null,
        documentosPersistidosConfirmados: 1, documentosPersistidosIncerto: 1, alteracoesPossiveis: true } });
    const aviso = mensagemOcr(resposta, origem, operacaoId);
    expect(aviso.sucesso).toBe(false); expect(aviso.texto).toContain("1 documento(s) com salvamento confirmado");
    expect(aviso.texto).toContain("1 documento(s) com alterações possíveis"); expect(aviso.texto).toContain("somente leitura");
    expect(aviso.texto).toContain("pendências não está confirmada"); expect(aviso.texto).not.toContain("OCR integral concluído");
    expect(resposta.documentos[1]).not.toHaveProperty("textoExtraido"); expect(resposta.documentos[1]).not.toHaveProperty("pontosImportantes");
    const before = p.wire.calls.length;
    const releitura = JSON.parse(JSON.stringify(await executarOcrDocumentosContrato({ contratoId: 807, estabelecimentoId: 810 }, p.deps)));
    expect(releitura).toMatchObject({ success: false, status: "incerto", persistido: null, executados: 0, totalPendentesOcr: null, permanecemOcr: null });
    expect(mensagemOcr(releitura, origem, operacaoId).sucesso).toBe(false);
    expect(p.wire.calls.slice(before).every(c => c.sql.startsWith("select") && !c.sql.includes("for update"))).toBe(true);
    expect(p.wire.updates).toBe(2); expect(p.deps.chamarLLM).toHaveBeenCalledTimes(2);
  });
  it("sucesso real preserva texto/pontos e flags positivas exatas na fronteira", async () => {
    const p = preparar(); const resposta = JSON.parse(JSON.stringify(await executarOcrDocumentoContrato(p.docs[0], p.deps)));
    expect(resposta).toMatchObject({ success: true, status: "concluido", ocrExecutado: true, integral: true, persistido: true, persistenciaIncerta: false });
    expect(resposta.textoExtraido).toContain("10101012"); expect(resposta.pontosImportantes).toHaveLength(2);
    expect(documentoOcrConfirmado(resposta)).toBe(true);
    expect(mensagemOcr(resposta, { ...origem, documentoId: 8041 }, operacaoId).sucesso).toBe(true);
  });
  it("readback corrompido + rollback real confirmado continua falso, zero efeitos e metadados sem texto", async () => {
    const p = preparar(undefined, true); const resposta = JSON.parse(JSON.stringify(await executarOcrDocumentoContrato(p.docs[0], p.deps)));
    expect(resposta).toMatchObject({ success: false, persistido: false, persistenciaIncerta: false, motivo: "persistencia_falhou",
      efeitos: { documentosPersistidos: 0, documentosPersistidosConfirmados: 0, documentosPersistidosIncerto: 0, alteracoesPossiveis: false } });
    expect(p.wire.commits).toBe(0); expect(p.wire.rollbacks).toBe(1); expect(p.wire.state.docs[0].textoExtraido).toBe("");
    expect(resposta).not.toHaveProperty("textoExtraido"); expect(resposta).not.toHaveProperty("pontosImportantes");
    expect(mensagemOcr(resposta, { ...origem, documentoId: 8041 }, operacaoId).sucesso).toBe(false);
  });
});

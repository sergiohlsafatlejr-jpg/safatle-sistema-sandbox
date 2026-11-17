import { describe, expect, it, vi } from "vitest";
import {
  executarOcrDocumentoContrato,
  executarOcrDocumentosContrato,
} from "./contratosConveniosPdfService";
import { extrairLinhasTabelaValoresPdf } from "./contratosConveniosDossieService";
import {
  auth188, contrato188, database188, documento188, pdf188, pdfDistinto188, resposta188, transporte188,
} from "./contratosOcrIssue188Fixture";

// Não há banco/storage/IA reais: PDF jsPDF de duas páginas, hash/bytes registrados,
// parser instalado real e driver/builders/transação Drizzle com wire sintético.
function preparar(extra: any = {}) {
  const bytes = pdf188(2);
  const documento = documento188(extra, bytes);
  const wire = database188([documento], [contrato188()]);
  const deps = {
    database: wire.db, autorizacao: auth188,
    obterUrl: vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/aditivo.pdf" })),
    transporte: vi.fn(transporte188(bytes)) as any,
    chamarLLM: vi.fn(async () => resposta188(2)) as any,
  };
  return { bytes, documento, wire, deps };
}

describe("OCR de PDFs Contratuais Digitalizados (ocr_necessario)", () => {
  it("extrai texto, cláusulas e itens de tabela de PDF digitalizado via file_url verificado e promove status para concluido", async () => {
    const p = preparar({ nomeArquivo: "aditivo-digitalizado-bradesco.pdf", paginas: null });
    const resultado = await executarOcrDocumentoContrato(p.documento, p.deps);

    expect(p.deps.chamarLLM).toHaveBeenCalledTimes(1);
    const payload = p.deps.chamarLLM.mock.calls[0][0];
    expect(payload.messages[1].content).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "file_url",
        file_url: {
          url: `data:application/pdf;base64,${p.bytes.toString("base64")}`,
          mime_type: "application/pdf",
        },
      }),
    ]));
    expect(resultado.status).toBe("concluido");
    expect(resultado.ocrExecutado).toBe(true);
    expect(resultado).toMatchObject({ success: true, integral: true, persistido: true });
    // A antiga estimativa 12 não é evidência: o PDF possui duas páginas REAIS.
    expect(resultado.paginas).toBe(2);
    expect(resultado.paginasTotal).toBe(2);
    expect(resultado.paginasLidas).toBe(2);
    expect(resultado.textoExtraido).toContain("10101012");
    expect(resultado.textoExtraido).toContain("40304361");
    expect(resultado.textoExtraido).toContain("Recurso de glosa em 60 dias");
    expect(resultado.pontosImportantes!.length).toBeGreaterThanOrEqual(2);
    expect(resultado.pontosImportantes).toEqual(expect.arrayContaining([
      expect.objectContaining({ categoria: "glosa_recurso" }),
      expect.objectContaining({ categoria: "tabelas_valores" }),
    ]));
    expect(p.wire.updates).toBe(1);
    expect(p.wire.commits).toBe(1);
    expect(p.wire.state.docs[0]).toMatchObject({ status: "concluido", paginas: 2, erroProcessamento: null });
    const sql = p.wire.calls.find(call => call.sql.startsWith("update"))!.sql;
    expect(sql).toMatch(/sha256/);
    expect(sql).toMatch(/updatedAt/);
    expect(sql).toMatch(/storageKey/);
    expect(p.wire.calls.filter(call => call.sql.includes("for update"))).toHaveLength(2);

    const itensTabela = extrairLinhasTabelaValoresPdf(resultado.textoExtraido!, resultado.nomeArquivo);
    expect(itensTabela).toHaveLength(2);
    expect(itensTabela).toEqual(expect.arrayContaining([
      ["10101012", expect.any(String), 185, "aditivo-digitalizado-bradesco.pdf"],
      ["40304361", expect.any(String), 28.5, "aditivo-digitalizado-bradesco.pdf"],
    ]));
  });

  it("preserva ocr_necessario sem gravar no banco quando storage ou IA estão indisponíveis", async () => {
    const storage = preparar();
    const anteriorStorage = structuredClone(storage.wire.state.docs[0]);
    storage.deps.obterUrl.mockRejectedValue(new Error("SYNTHETIC_STORAGE_PRIVATE_DETAIL"));
    const semStorage = await executarOcrDocumentoContrato(storage.documento, storage.deps);
    expect(semStorage).toMatchObject({
      status: "ocr_necessario", ocrExecutado: false, motivo: "storage_indisponivel",
      success: false, integral: false, persistido: false,
    });
    expect(storage.deps.transporte).not.toHaveBeenCalled();
    expect(storage.deps.chamarLLM).not.toHaveBeenCalled();
    expect(storage.wire.updates).toBe(0);
    expect(storage.wire.commits).toBe(0);
    expect(storage.wire.state.docs[0]).toEqual(anteriorStorage);

    const ia = preparar();
    const anteriorIA = structuredClone(ia.wire.state.docs[0]);
    ia.deps.chamarLLM.mockRejectedValue(new Error("SYNTHETIC_LLM_PRIVATE_DETAIL"));
    const semIA = await executarOcrDocumentoContrato(ia.documento, ia.deps);
    expect(semIA).toMatchObject({
      status: "ocr_necessario", ocrExecutado: true, motivo: "ia_indisponivel",
      success: false, integral: false, persistido: false,
    });
    // ocrExecutado significa chamada iniciada, não sucesso do provedor.
    expect(ia.deps.chamarLLM).toHaveBeenCalledTimes(1);
    expect(ia.wire.updates).toBe(0);
    expect(ia.wire.commits).toBe(0);
    expect(ia.wire.state.docs[0]).toEqual(anteriorIA);
    expect(JSON.stringify([semStorage, semIA])).not.toContain("PRIVATE_DETAIL");
  });

  it("executarOcrDocumentosContrato processa em lote apenas os documentos pendentes de OCR do contrato", async () => {
    const bytes = pdf188(2);
    const pesquisavel = documento188({
      id: 10, contratoId: 5, estabelecimentoId: 1,
      nomeArquivo: "contrato-base-pesquisavel.pdf", storageKey: "contratos-convenios/1/5/base.pdf",
      paginas: 5, status: "concluido",
      textoExtraido: "Texto suficientemente longo já extraído na importação inicial do contrato hospitalar com mais de oitenta caracteres válidos.",
    }, pdfDistinto188(10, 5));
    const pendente = documento188({
      id: 11, contratoId: 5, estabelecimentoId: 1,
      nomeArquivo: "aditivo-escaneado.pdf", storageKey: "contratos-convenios/1/5/aditivo.pdf",
    }, bytes);
    expect(pesquisavel.sha256).not.toBe(pendente.sha256);
    const wire = database188([pesquisavel, pendente], [contrato188({ id: 5, estabelecimentoId: 1 })]);
    const chamarLLM = vi.fn(async () => resposta188(2, {
      paginas: [
        { numero: 1, completa: true, textoTranscrito: "TERMO ADITIVO DIGITALIZADO - Reajuste linear de 7,5% sobre diárias, taxas e pacotes hospitalares vigentes a partir de 01/04/2026." },
        { numero: 2, completa: true, textoTranscrito: "ANEXO: condições sintéticas do termo aditivo e da tabela contratual." },
      ],
      pontos: [{ categoria: "tabelas_valores", titulo: "Reajuste linear de 7,5%", resumo: "Aplicação de 7,5% sobre diárias, taxas e pacotes a partir de 01/04/2026.", prioridade: "alta" }],
    }));
    const obterUrl = vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/aditivo.pdf" }));
    const lote = await executarOcrDocumentosContrato({ contratoId: 5, estabelecimentoId: 1 }, {
      database: wire.db, autorizacao: { contratoId: 5, estabelecimentoId: 1, gerenciar: true },
      obterUrl, transporte: vi.fn(transporte188(bytes)) as any, chamarLLM: chamarLLM as any,
    });

    expect(lote.totalPendentesOcr).toBe(1);
    expect(lote.concluidos).toBe(1);
    expect(lote.permanecemOcr).toBe(0);
    expect(lote.documentos).toHaveLength(1);
    expect(lote.documentos[0].id).toBe(11);
    expect(lote.documentos[0].status).toBe("concluido");
    expect(lote.documentos[0]).toMatchObject({ success: true, integral: true, persistido: true, paginasTotal: 2, paginasLidas: 2 });
    expect(lote.documentos[0].textoExtraido).toContain("Reajuste linear de 7,5%");
    expect(lote.documentos[0].pontosImportantes![0]).toMatchObject({ categoria: "tabelas_valores" });
    expect(wire.updates).toBe(1);
    expect(wire.commits).toBe(1);
    expect(chamarLLM).toHaveBeenCalledTimes(1);
    expect(obterUrl).toHaveBeenCalledTimes(1);
    expect(obterUrl).toHaveBeenCalledWith(pendente.storageKey, expect.any(AbortSignal));
    expect(wire.state.docs.find(doc => doc.id === 10)).toEqual(pesquisavel);
    expect(wire.calls.some(call => /count\(\*\)/i.test(call.sql) && /CHAR_LENGTH/.test(call.sql))).toBe(true);
    expect(wire.calls.filter(call => /^select/.test(call.sql) && /CHAR_LENGTH/.test(call.sql) && !/count\(/i.test(call.sql))
      .every(call => / limit \?/.test(call.sql))).toBe(true);
  });
});

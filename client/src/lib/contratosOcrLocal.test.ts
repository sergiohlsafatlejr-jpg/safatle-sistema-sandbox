import { describe, expect, it } from "vitest";
import { documentoOcrConfirmado, identidadeResultadoOcr, mensagemOcr, type OrigemOcr } from "./contratosOcrIssue188";
import { documentoPendenteOcrLocal, OCR_LOCAL_AVISO, OCR_LOCAL_LIMITES } from "./contratosOcrLocal";

const origem: OrigemOcr = { contratoId: 7, estabelecimentoId: 10, documentoId: 42,
  documentoIds: [42], ocr: true, metodo: "local", bases: [] };
const operacaoId = "synthetic-local-operation";
const documento = { id: 42, contratoId: 7, estabelecimentoId: 10, operacaoId,
  metodo: "local", success: true, status: "concluido", ocrExecutado: true,
  integral: true, persistido: true, paginasTotal: 2, paginasLidas: 2, itensIdentificados: 3 };
const lote = { ...documento, documentos: [documento], totalPendentesOcr: 1,
  concluidos: 1, permanecemOcr: 0, falhas: 0, cancelados: 0 };

describe("PR152 — DTO local próprio, candidatos sem prometer preços/tabela", () => {
  it("define limites corretos sem mudar upload ou IA", () => {
    expect(OCR_LOCAL_LIMITES).toEqual({ bytesPdf: 33554432, paginasPdf: 25,
      documentosLote: 3, bytesLote: 33554432, paginasLote: 25, prazoPdfMs: 75000, prazoLoteMs: 150000 });
    expect(OCR_LOCAL_AVISO).toMatch(/sem IA.*sem reimportar/);
    expect(OCR_LOCAL_AVISO).toContain("Sempre confira códigos e valores");
    expect(OCR_LOCAL_AVISO).toContain("não identificar todos os itens");
  });
  it.each([
    [{ status: "ocr_necessario" }, true], [{ status: "concluido" }, false],
    [{ status: "concluido", textoExtraido: "" }, true],
    [{ status: "erro", textoExtraido: "ilegível" }, false],
    [{ status: "processando", textoExtraido: "" }, false],
    [{ status: "concluido", textoExtraido: "x".repeat(79) }, true],
    [{ status: "concluido", textoExtraido: "x".repeat(80) }, false],
    [{ status: "concluido", textoExtraido: null }, false],
    [{ status: "concluido", ocrPendente: true }, true],
    [{ status: "concluido", ocrPendente: false }, false],
    [{ status: "concluido", textoExtraido: "  " + "x".repeat(79) + "  " }, true],
    [{ status: "concluido", textoExtraido: "  " + "x".repeat(80) + "  " }, false],
    [{ status: "concluido", ocrPendente: false, textoExtraido: "curto" }, true],
    [{ status: "erro", ocrPendente: true, textoExtraido: "ilegível" }, false],
    [{ status: "processando", ocrPendente: true }, false],
    [{ status: "importado", ocrPendente: true, textoExtraido: "" }, false],
    [{ status: "ocr_necessario", ocrPendente: false }, true],
  ] as const)("pendência explícita %j → %s", (doc, expected) => {
    expect(documentoPendenteOcrLocal(doc)).toBe(expected);
  });
  it("salvamento confirmado informa somente candidatos e exige conferência", () => {
    const message = mensagemOcr(documento, origem, operacaoId);
    expect(message.sucesso).toBe(true);
    expect(message.texto).toContain("salvamento confirmado");
    expect(message.texto).toContain("3 item(ns) candidato(s)");
    expect(message.texto).toContain("não são preços confirmados ou publicados");
    expect(message.texto).toContain("Confira códigos e valores");
  });
  it("zero candidatos adverte mesmo após OCR integral salvo", () => {
    const message = mensagemOcr({ ...documento, itensIdentificados: 0 }, origem, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain("salvamento confirmado");
    expect(message.texto).toContain("Nenhum item candidato");
    expect(message.texto).toContain("não significa");
    expect(message.texto).not.toMatch(/(?<!nem que a )tabela (?:está|esteja) pronta/);
  });
  it.each([undefined, null, "2", -1, 1.2, Infinity])("quantidade inválida %s não confirma candidatos", itensIdentificados => {
    expect(mensagemOcr({ ...documento, itensIdentificados }, origem, operacaoId).sucesso).toBe(false);
  });
  it.each(["ia", undefined, "LOCAL"])("método retornado %s nunca satisfaz operação local", metodo => {
    expect(identidadeResultadoOcr({ ...documento, metodo }, origem, operacaoId)).toBe(false);
    expect(mensagemOcr({ ...documento, metodo }, origem, operacaoId).sucesso).toBe(false);
  });
  it("resposta local não pode satisfazer handler IA", () => {
    expect(identidadeResultadoOcr(documento, { ...origem, metodo: "ia" }, operacaoId)).toBe(false);
  });
  it.each(["id", "contratoId", "estabelecimentoId", "operacaoId"])("identidade %s não transferida", field => {
    expect(mensagemOcr({ ...documento, [field]: "other" }, origem, operacaoId).sucesso).toBe(false);
  });
  it.each(["success", "integral", "persistido", "ocrExecutado"])("flag %s estrita", flag => {
    expect(mensagemOcr({ ...documento, [flag]: false }, origem, operacaoId).sucesso).toBe(false);
  });
  it.each([0, 1, undefined, "2", 26])("contagem páginas %s não confirma integral", paginasLidas => {
    expect(mensagemOcr({ ...documento, paginasLidas }, origem, operacaoId).sucesso).toBe(false);
  });
  it.each([0, undefined, "2", 26])("total páginas %s não confirma integral", paginasTotal => {
    expect(mensagemOcr({ ...documento, paginasTotal, paginasLidas: paginasTotal }, origem, operacaoId).sucesso).toBe(false);
  });
  it.each(["erro", "cancelado", "incerto", "ocr_necessario", "parcial"])("ilegível/erro %s nunca toast sucesso", status => {
    expect(mensagemOcr({ ...documento, status }, origem, operacaoId).sucesso).toBe(false);
  });
  it("incerteza preserva aviso, sem promover texto/candidatos a preços", () => {
    const result = { ...documento, persistenciaIncerta: true, efeitos: { documentosPersistidosIncerto: 1 } };
    expect(documentoOcrConfirmado(result)).toBe(false);
    const message = mensagemOcr(result, origem, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain("Não repita OCR automaticamente");
  });
  it("lote confirma cada identidade/método/página antes de anunciar salvamento", () => {
    const batchOrigin = { ...origem, documentoId: undefined };
    expect(mensagemOcr(lote, batchOrigin, operacaoId).sucesso).toBe(true);
    for (const extra of [{ metodo: "ia" }, { paginasLidas: 1 }, { persistido: false }, { id: 99 }])
      expect(mensagemOcr({ ...lote, documentos: [{ ...documento, ...extra }] }, batchOrigin, operacaoId).sucesso).toBe(false);
    expect(mensagemOcr({ ...lote, itensIdentificados: 0 }, batchOrigin, operacaoId).sucesso).toBe(false);
  });
  it("lote rejeita mais de3 PDFs, mais de25 páginas e candidatos contraditórios", () => {
    const docs = Array.from({ length: 4 }, (_, i) => ({ ...documento, id: 42 + i }));
    const batchOrigin = { ...origem, documentoId: undefined, documentoIds: docs.map(d => d.id) };
    expect(mensagemOcr({ ...lote, documentos: docs, totalPendentesOcr: 4, concluidos: 4, itensIdentificados: 12 }, batchOrigin, operacaoId).sucesso).toBe(false);
    const longDocs = docs.slice(0, 2).map(d => ({ ...d, paginasTotal: 13, paginasLidas: 13 }));
    expect(mensagemOcr({ ...lote, documentos: longDocs, totalPendentesOcr: 2, concluidos: 2, itensIdentificados: 6 }, batchOrigin, operacaoId).sucesso).toBe(false);
    expect(mensagemOcr({ ...lote, itensIdentificados: 99 }, batchOrigin, operacaoId).sucesso).toBe(false);
  });
  it.each([["limite_bytes", "32 MiB"], ["limite_paginas", "25 páginas"], ["limite_lote", "3 PDFs, 32 MiB e 25 páginas"]])("limite %s descreve motor local", (motivo, limite) => {
    const message = mensagemOcr({ ...documento, success: false, motivo }, origem, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain(limite);
    expect(message.texto).not.toMatch(/\b2 MiB/);
  });
});

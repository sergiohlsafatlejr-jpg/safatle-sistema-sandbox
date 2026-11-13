import { describe, expect, it } from "vitest";
import { documentoOcrConfirmado, identidadeResultadoOcr, mensagemOcr, type OrigemOcr } from "./contratosOcrIssue188";

const origem: OrigemOcr = { contratoId: 7, estabelecimentoId: 10, documentoId: 42,
  documentoIds: [42], ocr: true, bases: [] };
const operacaoId = "synthetic-operation";
const confirmado = { id: 42, contratoId: 7, estabelecimentoId: 10, operacaoId,
  success: true, status: "concluido", ocrExecutado: true, integral: true, persistido: true };

describe("Issue188 — resultado estrito, não herda status nem conta fallback", () => {
  it("aceita somente identidade e confirmação integral persistida", () => {
    expect(documentoOcrConfirmado(confirmado)).toBe(true);
    expect(identidadeResultadoOcr(confirmado, origem, operacaoId)).toBe(true);
    expect(mensagemOcr(confirmado, origem, operacaoId).sucesso).toBe(true);
  });
  for (const flag of ["success", "ocrExecutado", "integral", "persistido"] as const) {
    it(`rejeita ${flag} falso ou ausente`, () => {
      const missing: Record<string, unknown> = { ...confirmado }; delete missing[flag];
      expect(documentoOcrConfirmado(missing)).toBe(false);
      expect(mensagemOcr(missing, origem, operacaoId).sucesso).toBe(false);
      expect(mensagemOcr({ ...confirmado, [flag]: false }, origem, operacaoId).sucesso).toBe(false);
    });
  }
  for (const status of ["cancelado", "conflito", "erro", "ocr_necessario", "processando"]) {
    it(`não aceita final status ${status} mesmo com flags positivas`, () => {
      expect(mensagemOcr({ ...confirmado, status }, origem, operacaoId).sucesso).toBe(false);
    });
  }
  it("não transfere identidade ao contrato/hospital/documento atual", () => {
    for (const field of ["id", "contratoId", "estabelecimentoId", "operacaoId"])
      expect(identidadeResultadoOcr({ ...confirmado, [field]: "wrong" }, origem, operacaoId)).toBe(false);
  });
  it("lote valida documentos únicos e suas flags, identidade e contagem", () => {
    const loteOrigem = { ...origem, documentoId: undefined };
    const lote = { ...confirmado, totalPendentesOcr: 1, concluidos: 1, permanecemOcr: 0,
      falhas: 0, cancelados: 0, documentos: [confirmado] };
    expect(mensagemOcr(lote, loteOrigem, operacaoId).sucesso).toBe(true);
    for (const documento of [{ ...confirmado, ocrExecutado: false }, { ...confirmado, persistido: false },
      { ...confirmado, integral: false }, { ...confirmado, estabelecimentoId: 20 }])
      expect(mensagemOcr({ ...lote, documentos: [documento] }, loteOrigem, operacaoId).sucesso).toBe(false);
    expect(mensagemOcr({ ...lote, documentos: [] }, loteOrigem, operacaoId).sucesso).toBe(false);
    expect(mensagemOcr({ ...lote, totalPendentesOcr: 2, concluidos: 2, documentos: [confirmado, confirmado] }, loteOrigem, operacaoId).sucesso).toBe(false);
    expect(mensagemOcr({ ...lote, permanecemOcr: 1 }, loteOrigem, operacaoId).sucesso).toBe(false);
  });
  it("lote zero é informação, não nova leitura OCR concluída", () => {
    const message = mensagemOcr({ ...confirmado, totalPendentesOcr: 0, documentos: [] }, { ...origem, documentoId: undefined }, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain("Nenhuma nova leitura OCR");
  });
  it("mensagem parcial preserva efeitos confirmados sem renderizar raw motivo", () => {
    const message = mensagemOcr({ ...confirmado, success: false, status: "erro", motivo: "SYNTHETIC_SQL_PRIVATE_DETAIL",
      efeitos: { documentosPersistidos: 1, alteracoesParciais: true } }, origem, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain("efeitos parciais");
    expect(message.texto).not.toContain("SYNTHETIC_SQL_PRIVATE_DETAIL");
  });
  it("individual incerto nunca vira sucesso, informa alterações possíveis e exige releitura/renovação da prévia", () => {
    const result = { ...confirmado, success: false, status: "incerto", persistido: null, persistenciaIncerta: true,
      motivo: "persistencia_incerta", efeitos: { documentosPersistidos: null, documentosPersistidosConfirmados: 0,
        documentosPersistidosIncerto: 1, alteracoesParciais: null, alteracoesPossiveis: true } };
    const message = mensagemOcr(JSON.parse(JSON.stringify(result)), origem, operacaoId);
    expect(documentoOcrConfirmado(result)).toBe(false); expect(message.sucesso).toBe(false);
    expect(message.texto).toContain("Persistência OCR incerta"); expect(message.texto).toContain("1 documento(s) com alterações possíveis");
    expect(message.texto).toContain("somente leitura"); expect(message.texto).toContain("renove a prévia");
    expect(message.texto).not.toMatch(/Nenhuma alteração|0 documento|permanece.*OCR/);
  });
  it("lote serializado 1 confirmado + 1 incerto não inventa pending nem perde efeito confirmado", () => {
    const incerto = { ...confirmado, id: 43, success: false, status: "incerto", persistido: null, persistenciaIncerta: true };
    const lote = JSON.parse(JSON.stringify({ ...confirmado, success: false, status: "incerto", persistido: null,
      persistenciaIncerta: true, motivo: "persistencia_incerta", totalPendentesOcr: 2, concluidos: 1,
      concluidosConfirmados: 1, incertos: 1, permanecemOcr: null, documentos: [confirmado, incerto],
      efeitos: { documentosPersistidos: null, documentosPersistidosConfirmados: 1, documentosPersistidosIncerto: 1,
        alteracoesParciais: null, alteracoesPossiveis: true } }));
    const message = mensagemOcr(lote, { ...origem, documentoId: undefined, documentoIds: [42, 43] }, operacaoId);
    expect(message.sucesso).toBe(false); expect(message.texto).toContain("1 documento(s) com salvamento confirmado");
    expect(message.texto).toContain("1 documento(s) com alterações possíveis"); expect(message.texto).toContain("pendências não está confirmada");
    expect(message.texto).not.toMatch(/1.*permanece|Nenhuma alteração|OCR integral concluído/);
  });
  it.each(["success", "ocrExecutado", "integral", "persistido"])("flag positiva %s exige true exato, não truthy", flag => {
    for (const value of [1, "true", {}, null]) expect(documentoOcrConfirmado({ ...confirmado, [flag]: value })).toBe(false);
  });
  it.each([{ persistenciaIncerta: true }, { motivo: "persistencia_incerta" }, { incertos: 1 },
    { efeitos: { alteracoesPossiveis: true } }])("evidência incerta contradiz flags de sucesso (%j)", extra => {
    const result = { ...confirmado, ...extra };
    expect(documentoOcrConfirmado(result)).toBe(false); expect(mensagemOcr(result, origem, operacaoId).sucesso).toBe(false);
  });
});

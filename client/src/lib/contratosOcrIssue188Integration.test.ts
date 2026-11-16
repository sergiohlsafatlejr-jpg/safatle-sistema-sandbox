import { describe, expect, it } from "vitest";
import { mensagemResultadoIA } from "./contratoDossieIssue182";
import { mensagemOcr, type OrigemOcr } from "./contratosOcrIssue188";
import { dossieLegadoFixture } from "./contratosOcrIssue188Integration.fixture";

const origem: OrigemOcr = { contratoId: 7, estabelecimentoId: 10, documentoId: 42,
  documentoIds: [42], ocr: true, bases: [] };
const rejeitado = { id: 42, contratoId: 7, estabelecimentoId: 10, operacaoId: "SYN_BOUNDARY",
  success: false, status: "ocr_necessario", ocrExecutado: false, integral: false, persistido: false,
  efeitos: { documentosPersistidos: 0, alteracoesParciais: false } };

describe("Issue188 integração consumidor legado imutável", () => {
  it("forma legada na raiz confirma IA e salvamento, sem flags OCR inventadas", () => {
    const result = dossieLegadoFixture({ contratoId: 7 }, "sucesso");
    expect(Object.keys(result).sort()).toEqual(["dossie", "geradoComIA", "motivo", "salvo"]);
    expect(mensagemResultadoIA(result)).toEqual({ sucesso: true,
      texto: "Dossiê contratual enriquecido com IA. Salvamento confirmado." });
  });
  for (const motivo of ["sem_texto", "ia_indisponivel"] as const) it(`fallback ${motivo} não é sucesso nem salvamento`, () => {
    const mensagem = mensagemResultadoIA(dossieLegadoFixture({ contratoId: 7 }, motivo));
    expect(mensagem.sucesso).toBe(false);
    expect(mensagem.texto).toContain("sem enriquecimento com IA");
    expect(mensagem.texto).toContain("Não houve salvamento.");
  });
});
describe("Issue188 avisos estáticos de quota não certificam OCR", () => {
  for (const [motivo, esperado] of [
    ["limite_bytes", "até 2 MiB; o limite de upload permanece inalterado"],
    ["limite_paginas", "até 2 páginas. Documentos maiores permanecem pendentes, sem leitura parcial gravada"],
    ["limite_lote", "até 5 PDFs, 10 MiB e 10 páginas por lote"],
  ]) it(`aviso ${motivo} com identidade válida é honesto`, () => {
    const mensagem = mensagemOcr({ ...rejeitado, motivo }, origem, rejeitado.operacaoId);
    expect(mensagem.sucesso).toBe(false); expect(mensagem.texto).toContain(esperado);
    expect(mensagem.texto).toContain("Conclusão integral e salvamento não foram confirmados");
    expect(mensagem.texto).not.toContain("OCR integral concluído");
  });
  it("identidade inválida e motivo privado não escapam pela mensagem de quota", () => {
    const errado = mensagemOcr({ ...rejeitado, contratoId: 8, motivo: "limite_bytes" }, origem, rejeitado.operacaoId);
    expect(errado.sucesso).toBe(false); expect(errado.texto).not.toContain("2 MiB");
    const raw = mensagemOcr({ ...rejeitado, motivo: "SYNTHETIC_SQL_PRIVATE_DETAIL" }, origem, rejeitado.operacaoId);
    expect(raw.sucesso).toBe(false); expect(raw.texto).not.toContain("PRIVATE_DETAIL");
  });
});

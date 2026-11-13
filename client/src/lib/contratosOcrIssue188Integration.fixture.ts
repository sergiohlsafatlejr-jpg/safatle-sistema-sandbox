// Fixture de consumidor, não resposta de backend homologado.
// Forma exata ResultadoGeracaoDossieIA: contratosConveniosDossieService.ts,
// retornos sem_texto, ia_indisponivel e sucesso. O Router real é executado
// separadamente no teste IntegrationRouter, que pode capturar sua resposta.
export function dossieLegadoFixture(dossie: Record<string, unknown>, caso: "sucesso" | "sem_texto" | "ia_indisponivel") {
  return { dossie, geradoComIA: caso === "sucesso", salvo: caso === "sucesso",
    motivo: caso === "sucesso" ? null : caso };
}
// Mensagem contratada para a fronteira em transição. A captura do Router
// substitui esta mensagem no harness quando fornecida; não alegar integração
// de erro apenas com a fixture abaixo.
export const pendenteDossieFixture = { code: "PRECONDITION_FAILED",
  message: "Há documentos pendentes de OCR neste contrato. Use os botões OCR Agora ou Executar OCR antes de gerar o dossiê." };

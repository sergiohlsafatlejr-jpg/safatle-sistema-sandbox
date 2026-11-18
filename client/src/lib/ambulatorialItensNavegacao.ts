type IdDaLinha = number | string | null | undefined;

export interface GuiaAmbulatorialParaItens {
  numeroGuia?: string | null;
  hospitalEstabelecimentoId?: IdDaLinha;
  numeroLote?: string | null;
  arquivoXmlFinalId?: IdDaLinha;
  arquivoXmlFaturamentoId?: IdDaLinha;
  competencia?: string | null;
  // Identificadores operacionais da linha não são seletores da consulta XML.
  contaConvenioResumoId?: IdDaLinha;
  id?: IdDaLinha;
}

function idPositivo(value: IdDaLinha): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Navega pela identidade XML da linha, nunca pelo hospital global do usuário. */
export function montarLinkItensAmbulatoriais(guia: GuiaAmbulatorialParaItens): string | null {
  if (typeof guia.numeroGuia !== "string" || !guia.numeroGuia.trim()) return null;
  const hospitalId = idPositivo(guia.hospitalEstabelecimentoId);
  if (hospitalId === null) return null;

  const params = new URLSearchParams({
    numeroConta: guia.numeroGuia,
    estabelecimentoId: String(hospitalId),
    sourceHospitalId: String(hospitalId),
    origem: "XML",
  });

  for (const [key, value] of [["numeroLote", guia.numeroLote], ["competencia", guia.competencia]] as const) {
    if (value === null || value === undefined || value === "") continue;
    if (typeof value !== "string" || !value.trim()) return null;
    params.set(key, value);
  }

  const arquivo = guia.arquivoXmlFinalId === null || guia.arquivoXmlFinalId === undefined || guia.arquivoXmlFinalId === ""
    ? guia.arquivoXmlFaturamentoId : guia.arquivoXmlFinalId;
  if (arquivo !== null && arquivo !== undefined && arquivo !== "") {
    const id = idPositivo(arquivo);
    // Não remover silenciosamente um filtro XML que veio inválido na linha.
    if (id === null) return null;
    params.set("arquivoId", String(id));
  }
  // fabricaContaId/resumoId não filtram a consulta XML e ocultariam seu aviso contratual.
  return `/conta-convenio-detalhes?${params.toString()}`;
}

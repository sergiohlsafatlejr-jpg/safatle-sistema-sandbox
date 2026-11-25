export const MAX_ENVIAR_LOTES_ITENS_UI = 500;
export const MAX_ENVIAR_LOTES_GUIAS_UI = 200;

export type ParametrosIniciaisLotesUrl = {
  convenioId: number | null;
  dataPagamento: string;
};

/**
 * Lê de forma defensiva os parâmetros de URL enviados pela Etapa 2A
 * (`2A. Triagem Demonstrativo`) ao redirecionar para `3. Lotes XML / Excel`.
 */
export function lerParametrosIniciaisLotesUrl(search: string): ParametrosIniciaisLotesUrl {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const convRaw = params.get("convenioId")?.trim() || "";
  const convNum = /^\d+$/.test(convRaw) ? Number(convRaw) : NaN;
  const convenioId = Number.isSafeInteger(convNum) && convNum > 0 ? convNum : null;

  const dtRaw = params.get("dataPagamento")?.trim() || "";
  const dataPagamento = /^\d{4}-\d{2}-\d{2}$/.test(dtRaw) ? dtRaw : "";

  return { convenioId, dataPagamento };
}

/**
 * Monta a URL de destino na Etapa 3 (`3. Lotes XML / Excel`) pré-filtrando
 * convênio e data de pagamento somente quando há correspondência única no envio.
 */
export function montarUrlLotesPosEnvio(params: {
  convenioIds?: number[];
  datasPagamento?: string[];
  convenioFiltroId?: number;
  datasFiltro?: string[];
}): string {
  const search = new URLSearchParams();
  const convenios = (params.convenioIds || []).filter(id => Number.isSafeInteger(id) && id > 0);
  const datas = (params.datasPagamento || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));

  if (convenios.length === 1) {
    search.set("convenioId", String(convenios[0]));
  } else if (convenios.length === 0 && params.convenioFiltroId && params.convenioFiltroId > 0) {
    search.set("convenioId", String(params.convenioFiltroId));
  }

  if (datas.length === 1) {
    search.set("dataPagamento", datas[0]);
  } else if (datas.length === 0 && params.datasFiltro?.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(params.datasFiltro[0])) {
    search.set("dataPagamento", params.datasFiltro[0]);
  }

  const qs = search.toString();
  return qs ? `/envio-recursos-lote?${qs}` : "/envio-recursos-lote";
}

export const ERRO_COMMIT_INCERTO_ENVIAR_LOTES =
  "Não foi possível confirmar o preparo para Lotes XML / Excel. O resultado pode ser incerto; aguarde a releitura independente e confira os itens em 3. Lotes XML / Excel antes de tentar novamente. Não houve repetição automática.";

export type EnviarDemonstrativoParaLotesInputUi = {
  estabelecimentoId: number;
  convenioId?: number;
  competencias?: string[];
  datasPagto?: string[];
  protocolo?: string;
  recebimentoIds?: number[];
  guias?: string[];
  busca?: string;
  decisao?: "todos" | "recursar" | "aceita" | "pendente";
  guia?: string;
  item?: string;
  codigoGlosa?: string;
};

export type ResumoRespostaEnvioLotes = {
  promovidos: number;
  liberadosLegado: number;
  jaProntos: number;
  totalElegiveisLote: number;
  valorTotalLote: number;
  ignorados: {
    foraDoRecorte: number;
    aceitos: number;
    semDecisaoRecursar?: number;
    semJustificativa: number;
    jaEmLoteOuEnviado: number;
    pagosOuConflito: number;
  };
};

export function resumirMensagemIgnoradosEnvioLotes(
  ignorados: ResumoRespostaEnvioLotes["ignorados"],
): string | null {
  const partes: string[] = [];
  if ((ignorados.semDecisaoRecursar ?? 0) > 0) {
    partes.push(`${ignorados.semDecisaoRecursar} sem decisão "A recursar"`);
  }
  if (ignorados.semJustificativa > 0) partes.push(`${ignorados.semJustificativa} sem justificativa`);
  if (ignorados.aceitos > 0) partes.push(`${ignorados.aceitos} aceito(s)`);
  if (ignorados.jaEmLoteOuEnviado > 0) partes.push(`${ignorados.jaEmLoteOuEnviado} já em lote/enviado(s)`);
  if (ignorados.pagosOuConflito > 0) partes.push(`${ignorados.pagosOuConflito} pago(s) ou em conflito`);
  if (ignorados.foraDoRecorte > 0) partes.push(`${ignorados.foraDoRecorte} fora do recorte`);
  return partes.length > 0 ? partes.join(" · ") : null;
}

export type DecisaoAnalise = "recursar" | "aceitar";
export type FiltroDecisaoAnalise = "legado" | DecisaoAnalise;

/** Metadados confirmados, sem PKs clínicas e sem classificacaoAtual da prévia. */
export type ConfirmacaoDecisoesAnalise = {
  estabelecimentoId: number;
  convenioId?: number;
  aplicados: number;
  jaAplicados: number;
};

const idPositivo = (value: string | null) => {
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
};

export function lerEntradaDecisaoAnalise(search: string, estabelecimentoId: number) {
  const params = new URLSearchParams(search);
  const decisao = params.get("decisaoAnalise");
  const solicitada = params.has("decisaoAnalise");
  const hospital = idPositivo(params.get("hospital"));
  const convenio = idPositivo(params.get("convenio"));
  const valida = solicitada && (decisao === "recursar" || decisao === "aceitar") &&
    hospital === estabelecimentoId && (!params.has("convenio") || convenio !== undefined) &&
    ["decisaoAnalise", "hospital", "convenio"].every(key => params.getAll(key).length <= 1);
  return {
    filtro: (valida ? decisao : "legado") as FiltroDecisaoAnalise,
    convenio: valida && convenio ? String(convenio) : "todos",
    aviso: solicitada && !valida
      ? "Contexto do acesso por decisão inválido ou hospital diferente. Selecione o recorte novamente; nenhum hospital foi trocado automaticamente."
      : "",
  };
}

export function caminhoRecursoDecisoes(confirmacao: ConfirmacaoDecisoesAnalise) {
  if (!Number.isSafeInteger(confirmacao.estabelecimentoId) || confirmacao.estabelecimentoId <= 0 ||
    (confirmacao.convenioId !== undefined && (!Number.isSafeInteger(confirmacao.convenioId) || confirmacao.convenioId <= 0))) {
    return null;
  }
  const params = new URLSearchParams({ decisaoAnalise: "recursar", hospital: String(confirmacao.estabelecimentoId) });
  if (confirmacao.convenioId !== undefined) params.set("convenio", String(confirmacao.convenioId));
  return `/recurso-glosa-demonstrativo?${params}`;
}

export function rotuloDecisaoRegistrada(classificacao?: string | null) {
  if (classificacao === "recursar") return "A recursar (Sim)";
  if (classificacao === "aceitar") return "Glosa aceita (Não)";
  if (classificacao) return "Sem decisão Sim/Não registrada";
  return "Decisão individual não disponível";
}

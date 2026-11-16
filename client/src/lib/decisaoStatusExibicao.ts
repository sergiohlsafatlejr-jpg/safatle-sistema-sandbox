export type StatusDecisaoExibicao = {
  tipo: "recursar" | "aceitar" | "sem-decisao" | "mistas-parciais";
  rotulo: string;
  resumo?: string;
};

export type ContagensDecisaoExibicao = {
  qtdDecisaoRecursar?: unknown;
  qtdDecisaoAceitar?: unknown;
  qtdSemDecisao?: unknown;
};

const SEM_DECISAO: StatusDecisaoExibicao = {
  tipo: "sem-decisao",
  rotulo: "Sem decisão Sim/Não registrada",
};

/** Exibe apenas a classificação gravada; flags operacionais não são decisões. */
export function statusDecisaoIndividual(classificacaoGlosa: unknown): StatusDecisaoExibicao {
  if (classificacaoGlosa === "recursar") return { tipo: "recursar", rotulo: "A recursar (Sim)" };
  if (classificacaoGlosa === "aceitar") return { tipo: "aceitar", rotulo: "Glosa aceita (Não)" };
  return { ...SEM_DECISAO };
}

function contagem(valor: unknown): number | undefined {
  // COUNT pode vir como número ou string decimal. Não transformar null/boolean
  // em zero nem aceitar contagens fracionárias/negativas ou fora da precisão segura.
  const numero = typeof valor === "number" ? valor :
    typeof valor === "string" && /^\d+$/.test(valor) ? Number(valor) : undefined;
  return numero !== undefined && Number.isSafeInteger(numero) && numero >= 0 ? numero : undefined;
}

/** Usa exclusivamente as três contagens da leitura agrupada, nunca URL/filtro/status. */
export function statusDecisaoAgrupada(contagens: ContagensDecisaoExibicao): StatusDecisaoExibicao {
  const sim = contagem(contagens.qtdDecisaoRecursar);
  const nao = contagem(contagens.qtdDecisaoAceitar);
  const sem = contagem(contagens.qtdSemDecisao);
  if (sim === undefined || nao === undefined || sem === undefined) {
    return { ...SEM_DECISAO, resumo: "Contagens de decisão não disponíveis." };
  }
  if (sim > 0 && nao === 0 && sem === 0) return statusDecisaoIndividual("recursar");
  if (nao > 0 && sim === 0 && sem === 0) return statusDecisaoIndividual("aceitar");
  if (sim === 0 && nao === 0) return { ...SEM_DECISAO };
  return {
    tipo: "mistas-parciais",
    rotulo: "Decisões mistas/parciais",
    resumo: `Sim: ${sim} · Não: ${nao} · Sem decisão: ${sem}`,
  };
}

/** Escopo de atendimento restringe a população; nunca concede hospital ou setor. */
export const ESCOPOS_ATENDIMENTO_FABRICA = ["hospitalar", "ambulatorial_ps", "todos"] as const;
export type EscopoAtendimentoFabrica = (typeof ESCOPOS_ATENDIMENTO_FABRICA)[number];
export const TIPOS_AMBULATORIAL_PS = ["ambulatorio_sadt", "pronto_socorro"] as const;
export type TipoAmbulatorialPS = (typeof TIPOS_AMBULATORIAL_PS)[number];

export function ehTipoAmbulatorialPS(tipo: unknown): tipo is TipoAmbulatorialPS {
  return typeof tipo === "string" && (TIPOS_AMBULATORIAL_PS as readonly string[]).includes(tipo);
}

/** Os tipos válidos são fornecidos pelo enum canônico do chamador (sem importar schema no cliente).
 * undefined mantém o legado; seleção explícita vazia produz população vazia.
 * A validação RPC rejeita valores desconhecidos antes desta projeção.
 */
export function tiposNoEscopoAtendimento<T extends string>(
  tiposValidos: readonly T[],
  escopo: EscopoAtendimentoFabrica = "todos",
  tiposSelecionados?: readonly T[],
): T[] {
  return tiposValidos.filter(tipo =>
    (escopo === "todos" || (escopo === "ambulatorial_ps" ? ehTipoAmbulatorialPS(tipo) : !ehTipoAmbulatorialPS(tipo)))
    && (tiposSelecionados === undefined || tiposSelecionados.includes(tipo))
  );
}

/** Tipo integra a identidade da guia: o seletor de reimportação nunca é uma conversão. */
export function mesmoTipoReimportacaoAmbulatorialPS(tipoExistente: unknown, tipoSolicitado: TipoAmbulatorialPS): boolean {
  return ehTipoAmbulatorialPS(tipoExistente) && tipoExistente === tipoSolicitado;
}

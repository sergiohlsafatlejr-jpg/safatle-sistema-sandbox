/** Apresentação individual apenas: não altera o item, os totais ou a flag operacional. */
export function aceiteValorRecursoExibicao(item: {
  classificacaoGlosa?: unknown;
  glosaAceita?: unknown;
  valorRecurso: number;
}) {
  // A flag legada pode chegar como boolean, número ou string do driver.
  // Não usar truthiness: em particular, '0' não é aceite operacional.
  const aceiteOperacional = item.glosaAceita === true || item.glosaAceita === 1 || item.glosaAceita === '1';
  const aceiteDecisao = item.classificacaoGlosa === 'aceitar' || item.classificacaoGlosa === 'auto_aceitar';
  const aceita = aceiteDecisao || aceiteOperacional;
  return {
    aceita,
    aceiteDecisao,
    aceiteOperacional,
    origem: aceiteDecisao ? 'Decisão da análise (Não)' : aceiteOperacional ? 'Aceite operacional' : null,
    valorRecurso: aceita ? 0 : item.valorRecurso,
  };
}

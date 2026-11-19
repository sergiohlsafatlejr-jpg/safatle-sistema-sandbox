export function confirmarManualSadtValido(input: { revisao?: string; contaIds?: readonly number[]; declarado: boolean; protocolo: string; metodo: string }): boolean {
  const protocolo = input.protocolo.trim();
  return Boolean(input.revisao && /^[a-f0-9]{64}$/.test(input.revisao) && input.contaIds?.length && new Set(input.contaIds).size === input.contaIds.length && input.declarado && input.metodo === "manual" && protocolo.length >= 4 && !/^PROT-SADT-/i.test(protocolo) && !/[\u0000-\u001f]/.test(protocolo));
}
export function retiradasPendentesSadt<T extends { id: number }>(guias: readonly T[], idsProcessadas: readonly number[]): T[] {
  return guias.filter(g => !idsProcessadas.includes(Number(g.id)));
}
export function mesmaComposicaoSadt(idsExibidas: readonly number[] | undefined, idsRevisao: readonly number[]): boolean {
  return Boolean(idsExibidas && idsExibidas.length === new Set(idsExibidas).size && idsRevisao.length === new Set(idsRevisao).size && idsExibidas.length === idsRevisao.length && idsRevisao.every(id => idsExibidas.includes(id)));
}

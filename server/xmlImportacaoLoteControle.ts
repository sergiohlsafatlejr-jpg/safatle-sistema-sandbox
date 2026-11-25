/** Controle interno: nunca é recebido de payload público ou persistido. */
export type ControleConsumidorXml = {
  signal?: AbortSignal;
  /** Prazo absoluto além do signal: também detecta atraso do event loop/parser. */
  deadlineAtMs?: number;
};

export function assertConsumidorXmlAtivo(controle?: ControleConsumidorXml): void {
  if (
    controle?.signal?.aborted ||
    (controle?.deadlineAtMs !== undefined &&
      (!Number.isFinite(controle.deadlineAtMs) ||
        Date.now() >= controle.deadlineAtMs))
  ) {
    throw new Error("LOTE_PROCESSAMENTO_CANCELADO");
  }
}

export function erroControleConsumidorXml(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message === "LOTE_PROCESSAMENTO_CANCELADO" ||
      error.message === "LOTE_LEASE_PERDIDO" ||
      error.message === "LOTE_PUBLICACAO_ACK_INCERTO")
  );
}

// Registro em memória de execuções ativas neste processo para distinguir barreira
// de publicação armada por worker vivo de interrupção/quarentena real (sem alterar fencing).
const claimsAtivosNesteProcesso = new Map<number, string>();

export function registrarExecucaoLoteXmlAtiva(loteId: number, claimToken: string): void {
  if (Number.isSafeInteger(loteId) && loteId > 0 && claimToken) {
    claimsAtivosNesteProcesso.set(loteId, claimToken);
  }
}

export function encerrarExecucaoLoteXmlAtiva(loteId: number, claimToken: string): void {
  if (claimsAtivosNesteProcesso.get(loteId) === claimToken) {
    claimsAtivosNesteProcesso.delete(loteId);
  }
}

export function loteXmlEmExecucaoAtivaNesteProcesso(
  loteId: number,
  claimToken?: string | null
): boolean {
  const atual = claimsAtivosNesteProcesso.get(loteId);
  if (!atual) return false;
  return claimToken ? atual === claimToken : true;
}

export function limparExecucoesLoteXmlAtivas(): void {
  claimsAtivosNesteProcesso.clear();
}

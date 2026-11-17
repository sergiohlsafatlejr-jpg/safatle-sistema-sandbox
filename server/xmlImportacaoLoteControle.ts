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

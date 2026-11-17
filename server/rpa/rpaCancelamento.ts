import { TRPCError } from "@trpc/server";

/** Contexto da execução, compartilhado pelos consumidores existentes; sem timer paralelo. */
export interface ContextoCancelamentoRpa {
  signal?: AbortSignal;
  deadlineAt?: number;
}

export function verificarCancelamentoRpa(contexto?: ContextoCancelamentoRpa): void {
  if (contexto?.signal?.aborted ||
      (contexto?.deadlineAt !== undefined &&
        (!Number.isFinite(contexto.deadlineAt) || Date.now() >= contexto.deadlineAt))) {
    throw new TRPCError({ code: "TIMEOUT", message: "Execução RPA cancelada ou prazo esgotado." });
  }
}

/** Não preempta I/O já iniciado: impede iniciar a próxima fronteira após seu retorno. */
export async function fronteiraRpa<T>(
  contexto: ContextoCancelamentoRpa | undefined,
  efeito: () => PromiseLike<T>
): Promise<T> {
  verificarCancelamentoRpa(contexto);
  const resultado = await efeito();
  verificarCancelamentoRpa(contexto);
  return resultado;
}

export function propagarCancelamentoRpa(error: unknown, contexto?: ContextoCancelamentoRpa): void {
  verificarCancelamentoRpa(contexto);
  if (error instanceof TRPCError && error.code === "TIMEOUT") throw error;
}

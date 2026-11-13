import type { TrpcContext } from "./_core/context";
import { criarOrcamentoOcr188, OCR188_LIMITES } from "./contratosOcrIssue188";

export async function comCancelamentoHttpOcr188<T>(ctx: TrpcContext, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const close = () => { if (!ctx.res?.writableEnded) abort(); };
  ctx.req?.on?.("aborted", abort); ctx.res?.on?.("close", close);
  if (ctx.req?.aborted || (ctx.res?.destroyed && !ctx.res.writableEnded)) abort();
  try { return await run(controller.signal); }
  finally { ctx.req?.off?.("aborted", abort); ctx.res?.off?.("close", close); }
}
export { criarOrcamentoOcr188, OCR188_LIMITES };

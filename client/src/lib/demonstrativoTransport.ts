import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import type { AppRouter } from "../../../server/routers";

// Estas leituras independentes não podem esperar pela consulta mais lenta de um
// batch (lista/KPIs, metadados e detalhe). Todas as mutações mantêm o link batch.
const LEITURAS_DEMONSTRATIVO = new Set([
  "faturamentoUnificado.competenciasDemonstrativo",
  "faturamentoUnificado.conveniosDemonstrativo",
  "faturamentoUnificado.datasPagamentoDemonstrativo",
  "faturamentoUnificado.itensGlosadosDemonstrativo",
  "faturamentoUnificado.itensGlosadosDetalheGuiaDemonstrativo",
  "faturamentoUnificado.itensGlosadosDetalhePorItemDemonstrativo",
  "faturamentoUnificado.itensGlosadosDetalhePorMotivoDemonstrativo",
]);

export function isLeituraDemonstrativo(op: { type: string; path: string }): boolean {
  return op.type === "query" && LEITURAS_DEMONSTRATIVO.has(op.path);
}

export function criarLinkLeiturasDemonstrativo(
  options: Pick<Parameters<typeof httpBatchLink<AppRouter>>[0], "url" | "transformer" | "fetch">,
) {
  return splitLink<AppRouter>({
    condition: isLeituraDemonstrativo,
    true: httpLink<AppRouter>(options),
    false: httpBatchLink<AppRouter>(options),
  });
}

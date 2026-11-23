import { useMutation, useQuery } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
export const state: any = { calls: [], reads: [], pending: [], hold: false, holdReads: false, failReads: false,
  placeholder: false, override: {}, lotOverride: {}, callbacks: 0, toasts: [] };
export function row(h: number, id = h * 100 + 1) {
  return { id, hospitalEstabelecimentoId: h, hospitalNome: `Hospital Sintético ${h}`, convenioId: 55 + h,
    convenioNome: `Convênio Sintético ${h}`, numeroLote: `LOTE-SINTETICO-${h}`, numeroGuia: `GUIA-SINTETICA-${id}`,
    nomePaciente: `Pessoa Sintética ${id}`, tipoAtendimento: "ambulatorio_sadt", setorAtual: "faturamento",
    statusSetor: "devolvido_erro", statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1,
    arquivoXmlFinalId: 10 + h, contaConvenioResumoId: 20 + id, updatedAt: "2026-11-23T12:00:00.000Z",
    expectedVersion: "a".repeat(64), exigeAuditoriaExterna: false, valorRegraAuditoria: "0.00",
    podeLiberarAuditoriaExterna: false, podeRegistrarEnvio: false, valorFaturadoInicial: "990.00", valorFaturadoFinal: "0.00",
    ...state.override };
}
function data(endpoint: string, input: any) {
  const h = input?.hospitalEstabelecimentoId ?? 1;
  if (endpoint.endsWith("resumoLotesAmbulatoriais")) return { totalLotes: 1, totalGuiasGeral: 1, valorTotalGeral: "0.00",
    lotes: [{ hospitalEstabelecimentoId: h, convenioId: 55 + h, numeroLote: `LOTE-SINTETICO-${h}`,
      competencia: "2026-11", tipoAtendimento: "ambulatorio_sadt", arquivoXmlFinalId: 10 + h,
      convenioNome: `Convênio Sintético ${h}`, hospitalNome: `Hospital Sintético ${h}`, totalGuias: 1,
      guiasConformes: 1, guiasRevisadas: 0, guiasDivergentes: 0, guiasInelegiveis: 0, statusLote: "conforme",
      valorTotalLote: "0.00", ...state.lotOverride }] };
  return { contas: [row(h)], total: 1, totalPages: 1 };
}
const result = () => ({ mensagem: "Operação sintética: não transmitiu XML", numeroLote: "LOTE-SINTETICO", totalGuias: 1,
  guiasDivergentes: 0, guiasConformes: 1, guiasPendentes: 0, valorTotalLote: "0.00", enviadoDiretoConvenio: false });
function proxy(parts: string[] = []): any {
  return new Proxy({}, { get(_target, key) {
    const endpoint = parts.join(".");
    if (key === "_def") return () => ({ path: parts });
    if (key === "useQuery") return (input: any, options: any) => useQuery({
      queryKey: getQueryKey(proxy(parts), input, "query"), ...options,
      ...(state.placeholder ? { placeholderData: (previous: unknown) => previous } : {}),
      queryFn: () => { state.reads.push({ endpoint, input });
        if (state.failReads) return Promise.reject(new Error("Leitura fictícia falhou"));
        if (state.holdReads) return new Promise(() => {});
        return Promise.resolve(data(endpoint, input)); },
    });
    if (key === "useMutation") return (options: any) => useMutation({ ...options, mutationFn: (input: any) => {
      state.calls.push({ endpoint, input: structuredClone(input) });
      return state.hold ? new Promise((resolve, reject) => state.pending.push({ resolve, reject })) : Promise.resolve(result());
    } });
    return proxy([...parts, String(key)]);
  } });
}
export const trpc = proxy();
export const control = { state, row, resolve: () => state.pending.shift()?.resolve(result()),
  reject: () => state.pending.shift()?.reject(new Error("Mutação fictícia falhou")) };

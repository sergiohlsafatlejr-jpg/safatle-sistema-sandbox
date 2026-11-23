import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";

export const model: any = { hospital: 7, search: "", listState: "ready", detailState: "ready", scenario: "mixed", calls: [], queries: [], refetches: 0, commits: [], toasts: [], realQueries: false, delayList: false, delayDetails: false, pending: [] };
const base = { fonte: "demo", guia: "GUIA-SINTETICA", paciente: "Pessoa inteiramente fictícia", convenioId: 8, tipo: "Taxa", qtde: 1, dataExecucao: "2026-10-01", valorFaturado: 2200, valorPago: 200, valorGlosa: 2000, valorRecurso: 2000, classificacaoGlosa: "recursar", glosaAceita: false, codigoGlosa: "1701", motivoGlosa: "Motivo sintético", justificativa: "Defesa sintética preservada", recursoId: null };
export const rows = Object.freeze([
  Object.freeze({ ...base, id: 11, codigo: "PAGO", descricao: "Pagamento integral comprovado", valorGlosa: 1000, glosaAcatadaValor: "1000.00", glosaAcatadaSituacao: "paga", recursoId: 501 }),
  Object.freeze({ ...base, id: 12, codigo: "PARCIAL", descricao: "Pagamento parcial comprovado", glosaAcatadaValor: "234.56", glosaAcatadaSituacao: "paga", recursoId: 502 }),
  Object.freeze({ ...base, id: 13, codigo: "NAO", descricao: "Não sem pagamento", classificacaoGlosa: "aceitar", glosaAceita: true, motivoAceite: "Não recorrer sintético", dataAceite: "2026-10-01", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 14, codigo: "DEFERIDO", descricao: "Deferido sem recebimento", recursoStatus: "deferido", valorRecuperado: "2000.00", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 15, codigo: "TEXTO", descricao: "Texto acatado não prova", justificativa: "acatado, pago — texto fictício não comprova dinheiro", retornoConvenio: "acatado", motivoAceite: "glosa acatada", dataAceite: "2026-10-01", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 16, codigo: "AMBIGUO", descricao: "Vínculo compartilhado ambíguo", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo", recursoId: 503 }),
  Object.freeze({ ...base, id: 17, codigo: "INVALIDO", descricao: "Registro financeiro inválido", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "registro_invalido" }),
  Object.freeze({ ...base, id: 18, codigo: "SEM-CONTRATO", descricao: "Dado ausente não é zero", classificacaoGlosa: "aceitar", justificativa: "glosa acatada", valorRecuperado: "2000.00" }),
]);
const original = JSON.stringify(rows);
const novoHospital = [{ ...base, id: 91, guia: "GUIA-NOVO-ESCOPO", codigo: "NOVO-ESCOPO", descricao: "Pagamento no hospital fictício novo", glosaAcatadaValor: "77.01", glosaAcatadaSituacao: "paga" }];
const xmlRows = Object.freeze([
  Object.freeze({ ...base, id: 7101, fonte: "envio-informativo", somenteLeitura: true, codigo: "XML-A", descricao: "Item informativo XML A", valorFaturado: 10, valorPago: 0, valorGlosa: 10, valorRecurso: 10, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 7102, fonte: "envio-informativo", somenteLeitura: true, codigo: "XML-B", descricao: "Item informativo XML B", valorFaturado: 20, valorPago: 0, valorGlosa: 20, valorRecurso: 20, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
]);
const originalXml = JSON.stringify(xmlRows);
function details(input: any) {
  if (input.estabelecimentoId === 9) return novoHospital;
  if (model.scenario.startsWith("fallback")) return xmlRows.map(r => ({ ...r,
    ...(model.scenario === "fallback-source" ? { somenteLeitura: false } : {}),
    ...(model.scenario === "fallback-readonly" ? { fonte: "demo" } : {}),
    ...(model.scenario === "fallback-aceito" ? { glosaAceita: true } : {}),
  }));
  if (model.scenario === "zero" || input.busca === "sem pagamento" || input.convenioId === 9) return rows.map(r => ({ ...r, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }));
  if (model.scenario === "missing") return rows.map(({ glosaAcatadaValor, glosaAcatadaSituacao, ...r }: any) => r);
  return rows;
}
function list(input: any) {
  const zero = model.scenario === "zero" || input.busca === "sem pagamento" || input.convenioId === 9;
  const novo = input.estabelecimentoId === 9;
  const amount = novo ? "77.01" : zero ? "0.00" : input.competencias?.length ? "234.56" : input.datasPagto?.length ? "1000.00" : "1234.56";
  const quantity = amount === "0.00" ? 0 : amount === "1234.56" ? 2 : 1;
  const item = { guia: novo ? "GUIA-NOVO-ESCOPO" : "GUIA-SINTETICA", codigo: "ITEM-SINTETICO", descricao: "Grupo inteiramente sintético", codigoGlosa: "1701", motivoGlosa: "Motivo sintético", paciente: "Pessoa inteiramente fictícia", convenio: "Convênio inteiramente fictício", itensGlosados: novo ? 1 : 8, valorFaturado: 15000, valorPago: 3000, valorGlosa: 12000, valorRecursado: 6000, valorGlosaAceita: 2000, statusRecurso: "Iniciado", justificativasPreenchidas: 5, qtdDecisaoRecursar: 6, qtdDecisaoAceitar: 2, qtdSemDecisao: 0, ...(model.scenario === "missing" ? {} : { glosaAcatadaValor: amount, qtdGlosasAcatadas: quantity }) };
  return { items: [item], total: 1, totalPages: model.scenario === "paged" ? 2 : 1, resumo: { totalValorGlosa: 12000, totalValorRecurso: 6000, totalValorAceite: 2000, totalValorNaoTrabalhado: 4000, percentualAnalise: 75, ...(model.scenario === "missing" ? {} : { totalValorGlosaAcatada: amount, totalItensGlosaAcatada: quantity, totalItensAcatamentoSemComprovacao: 4, totalItensAcatamentoAmbiguo: 1, totalItensAcatamentoInvalido: 1 }) } };
}
export const useEstabelecimento = () => ({ estabelecimentoAtual: model.hospital ? { id: model.hospital, nome: "Hospital fictício" } : undefined });
export const useAuth = () => ({ user: { id: 1, role: "admin", name: "Pessoa fictícia" } });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const utils = new Proxy({}, { get: () => new Proxy({}, { get: () => ({ invalidate: async () => {} }) }) });
const queryCache = new Map<string, any>();
function procedure(name: string) { return {
  useQuery: (input: any = {}, opts: any = {}) => {
    model.queries.push([name, input, opts]);
    let data: any;
    if (name === "competenciasDemonstrativo") data = [{ competencia: "2026-10", total: 8 }, { competencia: "2026-09", total: 3 }];
    if (name === "conveniosDemonstrativo") data = [{ convenioId: 8, convenio: "Convênio fictício A", total: 8 }, { convenioId: 9, convenio: "Convênio fictício B", total: 4 }];
    if (name === "datasPagamentoDemonstrativo") data = [{ dataPagto: "2026-10-01", total: 8 }, { dataPagto: "2026-10-02", total: 3 }];
    if (name === "itensGlosadosDemonstrativo") data = list(model.listState === "placeholder" ? { ...input, estabelecimentoId: 7 } : input);
    if (name.startsWith("itensGlosadosDetalhe")) data = details(input);
    if (name === "list") data = [];
    const state = name === "itensGlosadosDemonstrativo" ? model.listState : name.startsWith("itensGlosadosDetalhe") ? model.detailState : "ready";
    if (state === "absent" || opts.enabled === false) data = undefined;
    // Referências estáveis por chave; flags de erro/placeholder/loading não são relaxadas.
    const cacheKey = JSON.stringify([name, input, model.scenario]);
    if (data !== undefined && state !== "placeholder") {
      if (state === "fetching") data = queryCache.get(cacheKey);
      else {
        if (!queryCache.has(cacheKey)) queryCache.set(cacheKey, data);
        data = queryCache.get(cacheKey);
      }
    }
    const financeiro = name === "itensGlosadosDemonstrativo" || name.startsWith("itensGlosadosDetalhe");
    const query = useQuery({
      queryKey: [name, input], enabled: financeiro && model.realQueries && opts.enabled !== false, retry: false, staleTime: Infinity,
      placeholderData: opts.placeholderData,
      queryFn: () => {
        const snapshot = data;
        const atrasar = name === "itensGlosadosDemonstrativo" ? model.delayList : model.delayDetails;
        return atrasar ? new Promise(resolve => model.pending.push({ name, input, resolve: () => resolve(snapshot) })) : Promise.resolve(snapshot);
      },
    });
    if (financeiro && model.realQueries) return query;
    return { data, isLoading: state === "loading", isFetching: ["loading", "fetching"].includes(state), isError: state === "error", isPlaceholderData: state === "placeholder", isStale: false, refetch: () => { model.refetches++; } };
  },
  useMutation: () => ({ isPending: false, mutate: (variables: any) => { model.calls.push([name, variables]); throw new Error("MUTAÇÃO PROIBIDA NA PROVA DE PAGAMENTO"); } }),
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_t, name: string) => procedure(name) }) });
function App() {
  const [, tick] = useState(0);
  useLayoutEffect(() => { model.commits.push({ hospital: model.hospital, text: document.body.textContent }); });
  Object.assign(window, { fixture: model, setFixture: (over: any) => { Object.assign(model, over); tick(x => x + 1); }, rawRowsUnchanged: () => original === JSON.stringify(rows) && originalXml === JSON.stringify(xmlRows), resolvePending: () => model.pending.splice(0).forEach((p: any) => p.resolve()) });
  return <><aside className="fixture-banner">DADOS INTEIRAMENTE FICTÍCIOS · PRÉVIA PRIVADA CHROMIUM OFFLINE · SEM BACKEND/BANCO/IA/STORAGE</aside><Page /></>;
}
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);

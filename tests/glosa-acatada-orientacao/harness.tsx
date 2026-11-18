import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";

export const model: any = { hospital: 7, search: "", listState: "ready", detailState: "ready", scenario: "mixed", calls: [], queries: [], commits: [], toasts: [], realQueries: false, delayList: false, delayDetails: false, pending: [] };
const base = { fonte: "demo", guia: "GUIA-FICTICIA-ORIENTACAO", paciente: "Pessoa inteiramente fictícia", convenioId: 8, tipo: "Taxa", qtde: 1, dataExecucao: "2026-10-01", valorFaturado: 123.45, valorPago: 0.00, valorGlosa: 123.45, valorRecurso: 123.45, classificacaoGlosa: "recursar", glosaAceita: false, codigoGlosa: "FICT-1701", motivoGlosa: "Motivo fictício", justificativa: "Defesa fictícia preservada", recursoId: null };
export const rows = Object.freeze([
  Object.freeze({ ...base, id: 11, codigo: "P1-FICTICIO", descricao: "Recuperação integral P1 fictícia", classificacaoGlosa: "aceitar", classificacaoMotivo: "LIMPEZA – Recurso ACATADO TOTAL pelo Convênio inteiramente fictício (prot. FICTICIA-ORIENTACAO) em 01/10/2026: R$ 123,45 recuperado. Glosa resolvida – baixar do pendente.", motivoAceite: "Decisão fictícia de não recorrer", glosaAcatadaValor: "123.45", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-10-01", glosaAcatadaManualValor: "0.00" }),
  Object.freeze({ ...base, id: 12, codigo: "P2-FICTICIO", descricao: "Recuperação parcial P2 fictícia", classificacaoMotivo: "Recurso acatado – R$ 45,60 recuperado.", glosaAcatadaValor: "45.60", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "0.00" }),
  Object.freeze({ ...base, id: 13, codigo: "NAO-PAGO", descricao: "Não recorrer sem pagamento", classificacaoGlosa: "aceitar", glosaAceita: true, classificacaoMotivo: "Não recorrer: análise fictícia", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 14, codigo: "TEXTO-SEM-PROVA", descricao: "Texto não reconhecido", classificacaoMotivo: "Recurso acatado, pagamento provável: anotação fictícia sem contrato", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 15, codigo: "AMBIGUO", descricao: "Orientação ambígua fictícia", classificacaoMotivo: "P2 Recurso acatado – R$ 45,60 recuperado", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo", glosaAcatadaFonte: null }),
  Object.freeze({ ...base, id: 16, codigo: "INVALIDO", descricao: "Registro inválido fictício", classificacaoMotivo: "P1 Recurso ACATADO TOTAL referência FICTICIA R$ 123,45 recuperado", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "registro_invalido", glosaAcatadaFonte: null }),
  Object.freeze({ ...base, id: 17, codigo: "NOTA-SEM-CONTRATO", descricao: "Nota P1 sem contrato explícito", classificacaoMotivo: "P1 Recurso ACATADO TOTAL referência FICTICIA R$ 123,45 recuperado", valorRecuperado: "123.45", dataAceite: "2026-10-01" }),
  Object.freeze({ ...base, id: 18, codigo: "DEFERIDO", descricao: "Deferido sem recebimento", recursoStatus: "deferido", valorRecuperado: "123.45", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
  Object.freeze({ ...base, id: 19, codigo: "CONFLITO-MANUAL", descricao: "Manual e orientação conflitantes fictícios", classificacaoMotivo: "Recurso acatado – R$ 123,45 recuperado.", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "conflito", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "45.60", dataAceite: "2026-10-01", dataPagamento: "2026-10-01" }),
  Object.freeze({ ...base, id: 20, codigo: "CONFLITO-NOTAS", descricao: "Orientações conflitantes fictícias", classificacaoMotivo: "Recurso acatado – R$ 123,45 recuperado.\nOrientação: Recurso acatado – R$ 45,60 recuperado.", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "conflito", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "0.00" }),
]);
const xmlRows = Object.freeze([
  Object.freeze({ ...base, id: 7101, codigo: "XML-FICTICIO-A", fonte: "envio-informativo", somenteLeitura: true, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao", classificacaoMotivo: "P2 Recurso acatado – R$ 45,60 recuperado" }),
  Object.freeze({ ...base, id: 7102, codigo: "XML-FICTICIO-B", fonte: "envio-informativo", somenteLeitura: true, valorGlosa: 45.60, valorRecurso: 45.60, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }),
]);
const original = JSON.stringify({ rows, xmlRows });
const totalCents = 12345n + 4560n;
const total = `${totalCents / 100n}.${String(totalCents % 100n).padStart(2, "0")}`;
function details(input: any) {
  if (input.estabelecimentoId === 9) return [{ ...base, id: 91, guia: "GUIA-NOVO-FICTICIO", codigo: "MANUAL-NOVO", glosaAcatadaValor: "45.60", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null }];
  if (model.scenario === "xml") return xmlRows;
  if (model.scenario === "paged") return rows.filter(r => r.id === 12 || r.id === 13);
  if (model.scenario === "manual") return rows.map(r => ({ ...r, ...(r.id === 11 ? { glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "123.45", dataPagamento: "2026-10-01" } : {}) }));
  if (model.scenario === "old") return rows.map(({ glosaAcatadaFonte, glosaAcatadaDataTextual, glosaAcatadaManualValor, ...r }: any) => r);
  if (model.scenario === "missing") return rows.map(({ glosaAcatadaFonte, glosaAcatadaDataTextual, glosaAcatadaManualValor, glosaAcatadaValor, glosaAcatadaSituacao, ...r }: any) => r);
  if (model.scenario === "onlyConflict") return rows.filter(r => r.id >= 19);
  if (model.scenario === "malformedConflict") return rows.map(r => ({ ...r, ...(r.id === 19 ? { glosaAcatadaValor: undefined } : {}) }));
  if (model.scenario === "malformedCounter") return rows.filter(r => r.id >= 19);
  if (model.scenario === "invalidDate") return rows.map(r => ({ ...r, ...(r.id === 11 ? { glosaAcatadaDataTextual: "2026-02-29", glosaAcatadaDataPagamento: "2026-10-01", dataAceite: "2026-10-01", dataPagamento: "2026-10-01" } : {}) }));
  if (model.scenario === "zero" || input.busca === "sem pagamento" || input.convenioId === 9) return rows.map(r => ({ ...r, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }));
  return rows;
}
function list(input: any) {
  const novo = input.estabelecimentoId === 9;
  const zero = ["zero", "onlyConflict", "malformedCounter"].includes(model.scenario) || input.busca === "sem pagamento" || input.convenioId === 9;
  const amount = zero ? "0.00" : novo || input.competencias?.length ? "45.60" : input.datasPagto?.length ? "123.45" : total;
  const quantity = zero ? 0 : amount === total ? 2 : 1;
  const item = { guia: novo ? "GUIA-NOVO-FICTICIO" : base.guia, codigo: "ITEM-FICTICIO-ORIENTACAO", descricao: "Grupo misto inteiramente fictício", codigoGlosa: base.codigoGlosa, motivoGlosa: base.motivoGlosa, paciente: base.paciente, convenio: "Convênio inteiramente fictício", itensGlosados: novo ? 1 : model.scenario === "paged" ? 2 : 10, valorFaturado: 123.45, valorPago: 0.00, valorGlosa: 123.45, valorRecursado: 45.60, valorGlosaAceita: 0.00, statusRecurso: "Iniciado", justificativasPreenchidas: 1, qtdDecisaoRecursar: 8, qtdDecisaoAceitar: 2, qtdSemDecisao: 0, ...(model.scenario === "missing" ? {} : { glosaAcatadaValor: model.scenario === "paged" ? "45.60" : amount, qtdGlosasAcatadas: model.scenario === "paged" ? 1 : quantity }) };
  return { items: [item], total: model.scenario === "paged" ? 2 : 1, totalPages: model.scenario === "paged" ? 2 : 1, resumo: { totalValorGlosa: 123.45, totalValorRecurso: 45.60, totalValorAceite: 0, totalValorNaoTrabalhado: 77.85, percentualAnalise: 75, ...(model.scenario === "missing" ? {} : { totalValorGlosaAcatada: amount, totalItensGlosaAcatada: quantity, totalItensAcatamentoSemComprovacao: model.scenario === "onlyConflict" ? 0 : 4, totalItensAcatamentoAmbiguo: model.scenario === "onlyConflict" ? 0 : 1, totalItensAcatamentoInvalido: model.scenario === "onlyConflict" ? 0 : 1, ...(model.scenario === "old" ? {} : { totalItensAcatamentoConflito: model.scenario === "malformedCounter" ? "0" : zero && model.scenario !== "onlyConflict" || novo ? 0 : 2 }) }) } };
}
export const useEstabelecimento = () => ({ estabelecimentoAtual: model.hospital ? { id: model.hospital, nome: "Hospital inteiramente fictício" } : undefined });
export const useAuth = () => ({ user: { id: 1, role: "admin", name: "Pessoa fictícia" } });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const utils = new Proxy({}, { get: () => new Proxy({}, { get: () => ({ invalidate: async () => {} }) }) });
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
    const financeiro = name === "itensGlosadosDemonstrativo" || name.startsWith("itensGlosadosDetalhe");
    const query = useQuery({ queryKey: [name, input], enabled: financeiro && model.realQueries && opts.enabled !== false, retry: false, staleTime: Infinity, placeholderData: opts.placeholderData, queryFn: () => {
      const snapshot = data;
      return (name === "itensGlosadosDemonstrativo" ? model.delayList : model.delayDetails) ? new Promise(resolve => model.pending.push({ name, input, resolve: () => resolve(snapshot) })) : Promise.resolve(snapshot);
    } });
    if (financeiro && model.realQueries) return query;
    return { data, isLoading: state === "loading", isFetching: ["loading", "fetching"].includes(state), isError: state === "error", isPlaceholderData: state === "placeholder", isStale: false, refetch: () => {} };
  },
  useMutation: () => ({ isPending: false, mutate: (variables: any) => { model.calls.push([name, variables]); throw new Error("MUTAÇÃO PROIBIDA NA PRÉVIA"); } }),
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_t, name: string) => procedure(name) }) });
function App() {
  const [, tick] = useState(0);
  useLayoutEffect(() => { model.commits.push({ hospital: model.hospital, text: document.body.textContent }); });
  Object.assign(window, { fixture: model, setFixture: (over: any) => { Object.assign(model, over); tick(x => x + 1); }, rawRowsUnchanged: () => original === JSON.stringify({ rows, xmlRows }), resolvePending: () => model.pending.splice(0).forEach((p: any) => p.resolve()) });
  return <><aside className="fixture-banner">HOSPITAL INTEIRAMENTE FICTÍCIO · PRÉVIA PRIVADA CHROMIUM OFFLINE · SEM BACKEND/BANCO/IA/ANEXOS</aside><Page /></>;
}
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);

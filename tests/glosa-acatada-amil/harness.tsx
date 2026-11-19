import React, { Profiler, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";

// Todas as referências, pessoas, valores e notas abaixo são fictícios.
// A projeção SQL/tRPC é simulada: este harness NÃO importa nem executa parser ou SQL.
export const note = "LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso 000001 – pago em 03/02/2026): R$ 80,00 recuperado. Saldo R$ 20,00 sem direito contratual (recomendado já atingido). Glosa resolvida – baixar do pendente.\nOrientação: Recurso acatado – R$ 80,00 recuperado. Situação no portal: Julgado: Acatado Total (100%).";
export const model: any = { hospital: 7, search: "", listState: "ready", detailState: "ready", scenario: "mixed", calls: [], queries: [], commits: [], toasts: [], realQueries: false, delayList: false, delayDetails: false, pending: [] };
const base = { fonte: "demo", guia: "GUIA-FICTICIA-AMIL", paciente: "Pessoa inteiramente fictícia", convenioId: 8, tipo: "Taxa", qtde: 1, dataExecucao: "2026-02-01", valorFaturado: 100, valorPago: 0, valorGlosa: 100, valorRecurso: 100, classificacaoGlosa: "recursar", glosaAceita: false, codigoGlosa: "FICT-AMIL", motivoGlosa: "Motivo inteiramente fictício", justificativa: "Defesa fictícia preservada", recursoId: null };
const unpaid = { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };
export const rows = Object.freeze([
  Object.freeze({ ...base, id: 11, codigo: "AMIL-FICTICIO-80", descricao: "Amil sintética glosa 100 recuperação 80", classificacaoGlosa: "aceitar", classificacaoMotivo: note, motivoGlosa: note, motivoAceite: "Não recorrer fictício: decisão separada do pagamento", dataAceite: "2026-02-03", glosaAcatadaValor: "80.00", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-02-03", glosaAcatadaManualValor: "0.00" }),
  Object.freeze({ ...base, id: 12, codigo: "NEGADO", descricao: "Negação textual sem pagamento", classificacaoMotivo: "LIMPEZA – Recurso NÃO ACATADO pela Amil: R$ 80,00 recuperado (anotação inválida fictícia).", ...unpaid }),
  Object.freeze({ ...base, id: 13, codigo: "FUTURO", descricao: "Pagamento futuro sem confirmação", classificacaoMotivo: "Recurso ACATADO pela Amil – previsto pagar R$ 80,00 em 03/02/2099.", dataPagamento: "2099-02-03", ...unpaid }),
  Object.freeze({ ...base, id: 14, codigo: "APROVACAO", descricao: "Aprovação não equivale a pagamento", classificacaoMotivo: "Situação no portal: Julgado: Acatado Total (100%). Valor aprovado R$ 100,00. Ainda não pago.", ...unpaid }),
  Object.freeze({ ...base, id: 15, codigo: "AMBIGUO", descricao: "Vínculo ambíguo fictício", classificacaoMotivo: note, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo" }),
  Object.freeze({ ...base, id: 16, codigo: "INVALIDO", descricao: "Registro inválido fictício", classificacaoMotivo: note, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "registro_invalido" }),
  Object.freeze({ ...base, id: 17, codigo: "SEM-PAYLOAD", descricao: "Nota válida sem contrato de pagamento", classificacaoMotivo: note, valorRecuperado: "80.00", dataPagamento: "2026-02-03" }),
  Object.freeze({ ...base, id: 18, codigo: "DEFERIDO", descricao: "Deferido sem recebimento", recursoStatus: "deferido", valorRecuperado: "80.00", dataAceite: "2026-02-03", ...unpaid }),
  Object.freeze({ ...base, id: 19, codigo: "CONFLITO-MANUAL", descricao: "Manual e nota conflitantes fictícios", classificacaoMotivo: note, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "conflito", glosaAcatadaManualValor: "20.00", dataPagamento: "2026-02-03" }),
  Object.freeze({ ...base, id: 20, codigo: "CONFLITO-NOTAS", descricao: "Notas conflitantes fictícias", classificacaoMotivo: note + "\nOrientação: Recurso acatado – R$ 20,00 recuperado.", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "conflito", glosaAcatadaManualValor: "0.00" }),
  Object.freeze({ ...base, id: 21, codigo: "VALOR-NEGATIVO", descricao: "Payload monetário inválido", classificacaoMotivo: note, glosaAcatadaValor: "-80.00", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada" }),
  Object.freeze({ ...base, id: 22, codigo: "PAGA-ZERO", descricao: "Situação paga com zero inválido", classificacaoMotivo: note, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "paga" }),
  Object.freeze({ ...base, id: 23, codigo: "SEM-PROVA-POSITIVO", descricao: "Situação não paga com valor positivo inválido", classificacaoMotivo: note, glosaAcatadaValor: "80.00", glosaAcatadaSituacao: "sem_comprovacao" }),
]);
const original = JSON.stringify(rows);
function newScope(input: any) { return input.estabelecimentoId === 9 || input.convenioId === 9; }
function details(input: any) {
  if (newScope(input)) return [{ ...base, id: 91, guia: "GUIA-NOVO-FICTICIO", codigo: "MANUAL-NOVO", glosaAcatadaValor: "20.00", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "recebimento_manual" }];
  if (model.scenario === "solo") return [rows[0]];
  if (model.scenario === "paged") return input.guia === "GUIA-FICTICIA-AMIL-PAGA" ? [{ ...rows[0], guia: input.guia }] : [rows[1]];
  if (model.scenario === "manual") return rows.map(r => r.id === 11 ? { ...r, glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "80.00" } : r);
  if (model.scenario === "old") return rows.map(({ glosaAcatadaFonte, glosaAcatadaDataTextual, glosaAcatadaManualValor, ...r }: any) => r);
  if (model.scenario === "missing") return rows.map(({ glosaAcatadaFonte, glosaAcatadaDataTextual, glosaAcatadaManualValor, glosaAcatadaValor, glosaAcatadaSituacao, ...r }: any) => r);
  if (model.scenario === "invalidDate") return rows.map(r => r.id === 11 ? { ...r, glosaAcatadaDataTextual: "2026-02-29", glosaAcatadaDataPagamento: "2026-02-03", dataPagamento: "2026-02-03" } : r);
  if (model.scenario === "onlyConflict" || model.scenario === "malformedCounter") return rows.filter(r => r.id === 19 || r.id === 20);
  if (model.scenario === "zero" || input.busca === "sem pagamento") return rows.map(r => ({ ...r, ...unpaid, glosaAcatadaFonte: null }));
  return rows;
}
function list(input: any) {
  const novo = newScope(input);
  const zero = ["zero", "onlyConflict", "malformedCounter"].includes(model.scenario) || input.busca === "sem pagamento";
  const amount = zero ? "0.00" : novo ? "20.00" : "80.00";
  const quantity = zero ? 0 : 1;
  const solo = model.scenario === "solo" || novo;
  // Somente listagem possui page; detalhes de um grupo não são paginados.
  const pagina = input.page;
  const paginado = model.scenario === "paged";
  const glosaGrupo = solo || paginado ? 100 : 1300;
  const guiaGrupo = novo ? "GUIA-NOVO-FICTICIO" : paginado && pagina === 2 ? "GUIA-FICTICIA-AMIL-PAGA" : base.guia;
  const item = { guia: guiaGrupo, codigo: "ITEM-FICTICIO-AMIL", descricao: "Grupo Amil inteiramente fictício", codigoGlosa: base.codigoGlosa, motivoGlosa: base.motivoGlosa, paciente: base.paciente, convenio: "Amil — convênio em fixture fictícia", itensGlosados: solo || paginado ? 1 : rows.length, valorFaturado: glosaGrupo, valorPago: 0, valorGlosa: glosaGrupo, valorRecursado: 0, valorGlosaAceita: paginado && pagina !== 2 ? 0 : 100, statusRecurso: "Iniciado", justificativasPreenchidas: 1, qtdDecisaoRecursar: solo || paginado && pagina === 2 ? 0 : paginado ? 1 : 12, qtdDecisaoAceitar: paginado && pagina !== 2 ? 0 : 1, qtdSemDecisao: 0, ...(model.scenario === "missing" ? {} : { glosaAcatadaValor: paginado && pagina !== 2 ? "0.00" : amount, qtdGlosasAcatadas: paginado && pagina !== 2 ? 0 : quantity }) };
  return { items: [item], total: model.scenario === "paged" ? 2 : 1, totalPages: model.scenario === "paged" ? 2 : 1, resumo: { totalValorGlosa: solo ? 100 : 1300, totalValorRecurso: 0, totalValorAceite: 100, totalValorNaoTrabalhado: solo ? 0 : 1200, percentualAnalise: 100, ...(model.scenario === "missing" ? {} : { totalValorGlosaAcatada: amount, totalItensGlosaAcatada: quantity, totalItensAcatamentoSemComprovacao: solo || zero ? 0 : 4, totalItensAcatamentoAmbiguo: solo || zero ? 0 : 1, totalItensAcatamentoInvalido: solo || zero ? 0 : 1, totalItensAcatamentoConflito: model.scenario === "malformedCounter" ? "0" : model.scenario === "onlyConflict" || !solo && !zero ? 2 : 0 }) } };
}
export const useEstabelecimento = () => ({ estabelecimentoAtual: model.hospital ? { id: model.hospital, nome: "Hospital inteiramente fictício" } : undefined });
export const useAuth = () => ({ user: { id: 1, role: "admin", name: "Pessoa fictícia" } });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const denied = (name: string, variables: any) => { model.calls.push([name, variables]); throw new Error("MUTAÇÃO PROIBIDA NA PRÉVIA"); };
const directClient = (parts: string[] = []): any => new Proxy({}, { get: (_target, name: string) => ["mutate", "mutateAsync"].includes(name) ? (variables: any) => denied(parts.join("."), variables) : directClient([...parts, name]) });
const utils = new Proxy({}, { get: (_target, name: string) => name === "client" ? directClient() : new Proxy({}, { get: () => ({ invalidate: async () => {} }) }) });
function procedure(name: string) { return {
  useQuery: (input: any = {}, opts: any = {}) => {
    model.queries.push([name, input, opts]);
    let data: any;
    if (name === "competenciasDemonstrativo") data = [{ competencia: "2026-02", total: 13 }, { competencia: "2026-01", total: 1 }];
    if (name === "conveniosDemonstrativo") data = [{ convenioId: 8, convenio: "Amil fictícia A", total: 13 }, { convenioId: 9, convenio: "Amil fictícia B", total: 1 }];
    if (name === "datasPagamentoDemonstrativo") data = [{ dataPagto: "2026-02-03", total: 13 }, { dataPagto: "2026-02-04", total: 1 }];
    if (name === "itensGlosadosDemonstrativo") data = list(model.listState === "placeholder" ? { ...input, estabelecimentoId: 7 } : input);
    if (name.startsWith("itensGlosadosDetalhe")) data = details(input);
    if (name === "list") data = [];
    const state = name === "itensGlosadosDemonstrativo" ? model.listState : name.startsWith("itensGlosadosDetalhe") ? model.detailState : "ready";
    if (state === "absent" || opts.enabled === false) data = undefined;
    const financeiro = name === "itensGlosadosDemonstrativo" || name.startsWith("itensGlosadosDetalhe");
    const query = useQuery({ queryKey: [name, input], enabled: financeiro && model.realQueries && opts.enabled !== false, retry: false, staleTime: Infinity, placeholderData: opts.placeholderData, queryFn: () => {
      const snapshot = data;
      return (name === "itensGlosadosDemonstrativo" ? model.delayList : model.delayDetails) ? new Promise((resolve, reject) => model.pending.push({ name, input, resolve: () => resolve(snapshot), reject: () => reject(new Error("ERRO TARDIO FICTÍCIO")) })) : Promise.resolve(snapshot);
    } });
    if (financeiro && model.realQueries) return query;
    return { data, isLoading: state === "loading", isFetching: ["loading", "fetching"].includes(state), isError: state === "error", isPlaceholderData: state === "placeholder", isStale: false, refetch: () => {} };
  },
  useMutation: () => {
    const blocked = (variables: any) => denied(name, variables);
    return { isPending: false, mutate: blocked, mutateAsync: blocked };
  },
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_t, name: string) => procedure(name) }) });
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
function App() {
  const [, tick] = useState(0);
  Object.assign(window, { fixture: model, syntheticRows: rows, syntheticNote: note, setFixture: (over: any) => { Object.assign(model, over); tick(x => x + 1); }, rawRowsUnchanged: () => original === JSON.stringify(rows), resolvePending: (reject = false) => model.pending.splice(0).forEach((p: any) => reject ? p.reject() : p.resolve()) });
  return <><aside className="mb-4 rounded-lg bg-amber-100 p-3 font-bold text-amber-950">DADOS INTEIRAMENTE FICTÍCIOS · AMIL SINTÉTICA · PRÉVIA PRIVADA CHROMIUM OFFLINE · PAYLOAD SIMULADO · SEM BACKEND/BANCO/IA/ANEXOS</aside><Profiler id="real-page" onRender={() => model.commits.push({ hospital: model.hospital, search: model.search, text: document.body.textContent })}><Page /></Profiler></>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);

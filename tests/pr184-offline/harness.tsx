import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";
export const model: any = { hospital: 7, search: "", fetching: false, error: false, calls: [], refetches: 0, toasts: [], mutations: [], queries: [] };
const base = { fonte: "demo", guia: "GUIA-FICTICIA", paciente: "Beneficiário fictício", tipo: "Taxa", qtde: 2, dataExecucao: "2025-06-01", convenioId: 8, valorFaturado: 230, valorPago: 150, valorGlosa: 80, valorRecurso: 80, classificacaoGlosa: "pendente", glosaAceita: false, codigoGlosa: "100", motivoGlosa: "Motivo fictício", recursoStatus: "sem_recurso", recursoId: null, valorContratadoUnitario: 100, valorContratadoTotal: 200, valorRecursoSugeridoContrato: 50, classificacaoContrato: "glosa_indevida", tabelaContratual: "Tabela TAXAS", vigenciaTabelaContratual: "2025-01-01" };
export const details = [
  { ...base, id: 11, codigo: "FICT-11", descricao: "Taxa fictícia contestável", justificativa: null },
  { ...base, id: 12, codigo: "FICT-12", descricao: "Justificativa manual fictícia", justificativa: "Texto manual fictício" },
  { ...base, id: 13, codigo: "FICT-13", descricao: "Decisão aceita preservada", classificacaoGlosa: "aceitar", valorRecurso: 80 },
  { ...base, id: 14, codigo: "FICT-14", descricao: "Recurso enviado preservado", recursoStatus: "recurso_enviado" },
  { ...base, id: 15, codigo: "FICT-15", descricao: "Preço sem base", classificacaoContrato: "indeterminado", valorRecursoSugeridoContrato: 0 },
];
const list = { items: [{ guia: "GUIA-FICTICIA", paciente: "Beneficiário fictício", convenio: "Convênio fictício", itensGlosados: 5, valorFaturado: 1150, valorPago: 750, valorGlosa: 400, valorRecursado: 320, valorGlosaAceita: 80, statusRecurso: "Pendente" }], total: 1, totalPages: 1, resumo: { totalValorGlosa: 400, totalValorRecurso: 160, totalValorAceite: 80, totalValorNaoTrabalhado: 160, percentualAnalise: 60 } };
export const useEstabelecimento = () => ({ estabelecimentoAtual: { id: model.hospital, nome: "Hospital fictício" } });
export const useAuth = () => ({ user: { id: 1, role: "admin", name: "Pessoa fictícia" } });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const utils = new Proxy({}, { get: () => new Proxy({}, { get: () => ({ invalidate: async () => {} }) }) });
function procedure(name: string) { return {
  useQuery: (input: any, opts: any = {}) => {
    model.queries.push([name, input, opts]);
    let data: any;
    if (name === "competenciasDemonstrativo") data = [{ competencia: "2025-06", total: 5 }];
    if (name === "conveniosDemonstrativo") data = [{ convenioId: 8, convenio: "Convênio fictício", total: 5 }];
    if (name === "datasPagamentoDemonstrativo") data = [{ dataPagto: "2025-06-01", total: 5 }];
    if (name === "itensGlosadosDemonstrativo") data = list;
    if (name.startsWith("itensGlosadosDetalhe")) data = details;
    if (name === "list") data = [];
    return { data, isLoading: false, isFetching: model.fetching && name.startsWith("itensGlosadosDetalhe"), isError: model.error && name.startsWith("itensGlosadosDetalhe"), isStale: false, refetch: () => { model.refetches++; } };
  },
  useMutation: (options: any = {}) => {
    const latest = useRef(options); latest.current = options;
    const [pending, setPending] = useState(false);
    return { isPending: pending, mutate: async (variables: any) => {
      model.calls.push([name, variables]); setPending(true);
      const context = await latest.current.onMutate?.(variables);
      model.mutations.push({ complete: (error = false) => {
        const result = { aplicados: 1, valorTotalSugerido: 50, ignorados: { ja_possui_justificativa: 0 } };
        if (error) latest.current.onError?.(new Error("Falha fictícia"), variables, context);
        else latest.current.onSuccess?.(result, variables, context);
        setPending(false);
      } });
    } };
  },
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_t, name: string) => procedure(name) }) });
function App() {
  const [, tick] = useState(0);
  Object.assign(window, { fixture: model, setFixture: (over: any) => { Object.assign(model, over); tick(x => x + 1); }, finishMutation: (error = false) => model.mutations.shift()?.complete(error) });
  return <><aside className="fixture-banner">PR #184 · PRÉVIA PRIVADA OFFLINE · TODOS OS DADOS SÃO FICTÍCIOS</aside><Page /></>;
}
createRoot(document.getElementById("root")!).render(<App />);

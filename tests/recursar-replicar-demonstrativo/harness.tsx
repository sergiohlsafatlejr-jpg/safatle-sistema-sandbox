import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";

type Row = Record<string, any>;
type CacheEntry = [string, Record<string, unknown>];
const detailProcedures = ["itensGlosadosDetalheGuiaDemonstrativo", "itensGlosadosDetalhePorItemDemonstrativo", "itensGlosadosDetalhePorMotivoDemonstrativo"];
export const SAVED = "  Defesa INTEIRAMENTE FICTÍCIA: cláusula sintética 7.\nPreservar espaços, acentos e quebra.  ";
// Contrato ATUAL da API: somenteLeitura e estabelecimentoId AUSENTES; convenioId é number.
const base: Row = { fonte: "demo", guia: "GUIA-FICTICIA-DOM", paciente: "Pessoa totalmente fictícia", convenioId: 8, protocolo: " 000123 ", tipo: "Taxa", qtde: 1, dataExecucao: "2026-10-01", valorFaturado: 123.45, valorPago: 0, valorGlosa: 123.45, valorRecurso: 0, classificacaoGlosa: null, glosaAceita: false, codigoGlosa: "FICT-DOM-1701", motivoGlosa: "Motivo inteiramente fictício", justificativa: null, recursoId: null, recursoStatus: "sem_recurso", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };
const row = (id: number, over: Row = {}) => ({ ...base, id, codigo: `FICT-${id}`, descricao: `Item fictício ${id}`, ...over });
const pending = Array.from({ length: 26 }, (_, i) => row(900001 + i, { classificacaoGlosa: i % 2 ? "pendente" : null }));
const accepted = row(900099, { glosaAceita: true, classificacaoGlosa: "aceitar", justificativa: "Texto fictício do aceite não marcado" });
const blockers = [
  row(900201, { classificacaoGlosa: "recursar" }), row(900202, { classificacaoGlosa: "auto_recursar" }),
  row(900203, { glosaAcatadaValor: "123.45", glosaAcatadaSituacao: "paga" }),
  row(900204, { glosaAcatadaValor: "12.34", glosaAcatadaSituacao: "paga" }),
  row(900205, { glosaAcatadaSituacao: "conflito", glosaAcatadaManualValor: "1.00" }),
  row(900206, { recursoId: 900700 }), row(900207, { recursoStatus: "recurso_enviado" }),
  row(900208, { classificacaoGlosa: "INDETERMINADA" }), row(900209, { glosaAceita: "false" }),
  row(900210, { glosaAcatadaSituacao: undefined }), row(900211, { glosaAcatadaValor: undefined }),
  row(900212, { valorGlosa: 0 }), row(900213, { glosaAcatadaManualValor: "3.00" }),
];
const replicate = [
  row(900300, { classificacaoGlosa: "aceitar", glosaAceita: true, glosaAcatadaSituacao: "paga", glosaAcatadaValor: "12.34", justificativa: SAVED, classificacaoMotivo: "ORIENTAÇÃO FICTÍCIA NÃO COPIAR" }),
  row(900301), row(900302, { justificativa: "" }), row(900303, { justificativa: "Justificativa existente fictícia preservada" }),
  row(900304), row(900305, { convenioId: 9 }),
  ...blockers.map((r, i) => ({ ...r, id: 900320 + i })),
  row(900350, { classificacaoGlosa: "recursar", classificacaoMotivo: "ORIENTAÇÃO FICTÍCIA NÃO É JUSTIFICATIVA", justificativa: null }),
  row(900351, { justificativa: "Segunda fonte fictícia salva" }),
];
const fixtures: Record<string, Row[]> = {
  pending: [...pending, accepted], blockers,
  replicate,
  // Respostas explicitamente arranjadas por Decisão, sem simular SQL/API real.
  decisionScoped: [
    row(900300, { classificacaoGlosa: "recursar", justificativa: SAVED }),
    row(900301, { classificacaoGlosa: "recursar", justificativa: null }),
    row(900302, { classificacaoGlosa: "pendente", justificativa: null }),
    row(900303, { classificacaoGlosa: "aceitar", glosaAceita: true, justificativa: "Aceite fictício salvo" }),
  ],
  overflow: Array.from({ length: 501 }, (_, i) => row(901000 + i)),
  informative: [row(900501, { fonte: "envio-informativo", somenteLeitura: true })],
  unknownSource: [row(900502, { fonte: "demo-desconhecido" })],
  duplicate: [row(900503), row(900503, { recursoId: 900800 })],
  orientationOnly: [row(900350, { classificacaoGlosa: "recursar", classificacaoMotivo: "ORIENTAÇÃO FICTÍCIA NÃO COPIAR" }), row(900301)],
};
for (const data of Object.values(fixtures)) { data.forEach(Object.freeze); Object.freeze(data); }
const originals = JSON.stringify(fixtures);
export const model = { fixtureVersion: "recursar-replicar-dom-v1", hospital: 7, user: 1, search: "", scenario: "pending", listState: "ready", detailState: "ready", revision: 1, overrides: {} as Record<string, Row>, calls: [] as any[], queries: [] as any[], invalidations: [] as CacheEntry[], refetches: [] as string[], toasts: [] as any[], pending: [] as any[], commits: [] as any[] };
let tickApp = () => {};
function details(input: { decisao?: string } = {}) {
  const idsByDecision: Record<string, number[]> = { recursar: [900300, 900301], pendente: [900302], aceita: [900303] };
  const rows = fixtures[model.scenario] || fixtures.pending;
  const ids = model.scenario === "decisionScoped" ? idsByDecision[input.decisao || "todos"] : undefined;
  return rows.filter(r => !ids || ids.includes(r.id)).map(r => ({ ...r, ...model.overrides[String(r.id)] }));
}
function list() { return { items: [{ guia: base.guia, codigo: "ITEM-FICTICIO-DOM", descricao: "Grupo completamente fictício", codigoGlosa: base.codigoGlosa, motivoGlosa: base.motivoGlosa, paciente: base.paciente, convenio: "Operadora fictícia A", protocolo: base.protocolo, itensGlosados: details().length, valorFaturado: 123.45, valorPago: 0, valorGlosa: 123.45, valorRecursado: 0, valorGlosaAceita: 123.45, statusRecurso: "Pendente", qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 1, qtdSemDecisao: 26, glosaAcatadaValor: "0.00", qtdGlosasAcatadas: 0 }], total: 1, totalPages: 1, resumo: { totalValorGlosa: 123.45, totalValorRecurso: 0, totalValorAceite: 123.45, totalValorNaoTrabalhado: 0, percentualAnalise: 0, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 27 } }; }
export const useEstabelecimento = () => ({ estabelecimentoAtual: model.hospital ? { id: model.hospital, nome: "Hospital completamente fictício" } : undefined });
export const useAuth = () => ({ user: model.user ? { id: model.user, role: "admin", name: "Usuário fictício" } : undefined });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const deferred = (name: string, input: any) => {
  model.calls.push([name, JSON.parse(JSON.stringify(input))]);
  return new Promise((resolve, reject) => model.pending.push({ name, input, resolve, reject }));
};
const client = { faturamentoUnificado: Object.fromEntries(["recursarItensMarcadosDemonstrativo", "replicarJustificativaItensMarcadosDemonstrativo"].map(name => [name, { mutate: (input: any) => deferred(name, input) }])) };
const invalidate = (name: string) => async (input = {}) => { model.invalidations.push([name, JSON.parse(JSON.stringify(input))]); };
const faturamentoUtils = new Proxy({ ...Object.fromEntries(["itensGlosadosDemonstrativo", ...detailProcedures, "competenciasDemonstrativo", "conveniosDemonstrativo", "datasPagamentoDemonstrativo"].map(name => [name, { invalidate: invalidate(name) }])), invalidate: invalidate("faturamentoUnificado") }, { get: (target, key: string) => { if (!(key in target)) throw new Error(`Cache inexistente na fixture: ${key}`); return (target as any)[key]; } });
const utils = { client, faturamentoUnificado: faturamentoUtils, aceiteAutomatico: { listar: { invalidate: invalidate("aceiteAutomatico.listar") } }, glosa: { invalidate: invalidate("glosa") }, recursos: { invalidate: invalidate("recursos") }, contratosConvenios: { invalidate: invalidate("contratosConvenios") } };
const queryCache = new Map<string, any>();
function procedure(name: string) { return {
  useQuery: (input: any = {}, opts: any = {}) => {
    model.queries.push([name, JSON.parse(JSON.stringify(input)), { enabled: opts.enabled }]);
    let data: any;
    if (name === "competenciasDemonstrativo") data = [{ competencia: "2026-10", total: 27 }, { competencia: "2026-09", total: 1 }];
    if (name === "conveniosDemonstrativo") data = [{ convenioId: 8, convenio: "Operadora fictícia A", total: 27 }, { convenioId: 9, convenio: "Operadora fictícia B", total: 1 }];
    if (name === "datasPagamentoDemonstrativo") data = [{ dataPagto: "2026-10-01", total: 27 }];
    if (name === "itensGlosadosDemonstrativo") data = list();
    if (detailProcedures.includes(name)) data = details(input);
    if (name === "list") data = [];
    const state = name === "itensGlosadosDemonstrativo" ? model.listState : detailProcedures.includes(name) ? model.detailState : "ready";
    if (opts.enabled === false || state === "absent") data = undefined;
    // Mock cache reproduz identidade imutável do React Query, não arrays novos por render.
    const cacheKey = JSON.stringify([name, input, model.hospital, model.revision, model.scenario, model.overrides]);
    if (data !== undefined) {
      if (!queryCache.has(cacheKey)) queryCache.set(cacheKey, data);
      data = queryCache.get(cacheKey);
    }
    return { data, dataUpdatedAt: model.revision, isLoading: state === "loading", isFetching: ["loading", "fetching"].includes(state), isError: state === "error", isPlaceholderData: state === "placeholder", isStale: false, refetch: () => { model.refetches.push(name); } };
  },
  useMutation: (opts: any = {}) => {
    const [isPending, setPending] = useState(false);
    return { isPending, mutate: (input: any) => {
      const context = opts.onMutate?.(input);
      setPending(true);
      deferred(name, input).then(data => { opts.onSuccess?.(data, input, context); opts.onSettled?.(data, null, input, context); }, err => { opts.onError?.(err, input, context); opts.onSettled?.(undefined, err, input, context); }).finally(() => setPending(false));
    } };
  },
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_target, name: string) => procedure(name) }) });
function App() {
  const [, tick] = useState(0);
  tickApp = () => tick(x => x + 1);
  useLayoutEffect(() => { model.commits.push({ hospital: model.hospital, user: model.user, revision: model.revision }); });
  Object.assign(window, {
    fixture: model, fixtureSaved: SAVED,
    setFixture: (over: Partial<typeof model>) => { Object.assign(model, over); tickApp(); },
    rawRowsUnchanged: () => originals === JSON.stringify(fixtures),
    resolveMutation: (outcome = "success", index = 0) => {
      const p = model.pending.splice(index, 1)[0]; if (!p) throw new Error("Não há RPC pendente na fixture");
      if (outcome === "error" || outcome === "commitUncertain") p.reject(new Error("SYNTHETIC_PRIVATE_SQL_SECRET_SHOULD_NEVER_APPEAR"));
      else p.resolve({ success: outcome !== "unconfirmed", aplicados: outcome === "zero" ? 0 : p.input.recebimentoIds?.length || 1, ignorados: {} });
    },
  });
  return <><aside className="fixture-banner">PRÉVIA PRIVADA · DADOS 100% FICTÍCIOS · CHROMIUM OFFLINE · SEM BACKEND, BANCO, IA OU PORTAL</aside><main className="fixture-main"><Page /></main></>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}><App /></QueryClientProvider>);

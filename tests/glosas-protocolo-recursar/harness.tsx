import React, { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Page from "../../client/src/pages/RecursoGlosaDemonstrativo";

export const model = { hospital: 7, search: "", listState: "ready", detailState: "ready", scenario: "mixed", calls: [] as unknown[], queries: [] as unknown[], refetches: [] as string[], toasts: [] as unknown[], commits: [] as unknown[], outcome: "success", pending: [] as Array<{ resolve: (v: unknown) => void; reject: (e: Error) => void }>, legacyPending: false };
const base = { fonte: "demo", guia: "GUIA-SINTETICA", paciente: "Pessoa fictícia", convenioId: 8, protocolo: "000123", tipo: "Taxa", qtde: 1, dataExecucao: "2026-10-01", valorFaturado: 123.45, valorPago: 0, valorGlosa: 123.45, valorRecurso: 0, classificacaoGlosa: "aceitar", glosaAceita: true, codigoGlosa: "FICT-1701", motivoGlosa: "Motivo sintético", justificativa: "Defesa sintética preservada", recursoId: null, recursoStatus: "sem_recurso", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };
export const rows = Object.freeze([
  Object.freeze({ ...base, id: 11, codigo: "ACEITO", descricao: "Aceite da equipe sintético" }),
  Object.freeze({ ...base, id: 12, codigo: "PAGO", descricao: "Recuperação sintética P2", classificacaoMotivo: "Recurso acatado – R$ 45,60 recuperado.", glosaAcatadaValor: "45.60", glosaAcatadaSituacao: "paga", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaManualValor: "0.00" }),
  Object.freeze({ ...base, id: 13, codigo: "VINCULADO", descricao: "Recurso vinculado sintético", recursoId: 99 }),
  Object.freeze({ ...base, id: 14, codigo: "CONFLITO", descricao: "Fontes conflitantes sintéticas", glosaAcatadaSituacao: "conflito", glosaAcatadaManualValor: "45.60" }),
  Object.freeze({ ...base, id: 15, codigo: "SEM-COBERTURA", descricao: "Contrato ausente sintético", glosaAcatadaValor: undefined, glosaAcatadaSituacao: undefined }),
  Object.freeze({ ...base, id: 16, codigo: "PENDENTE", descricao: "Sem aceite sintético", glosaAceita: false, classificacaoGlosa: "recursar", valorRecurso: 123.45 }),
]);
const original = JSON.stringify(rows);
function details() {
  if (model.scenario === "overflow") return Array.from({ length: 501 }, (_, i) => ({ ...base, id: i + 1, codigo: `SYNTH-${i}` }));
  if (model.scenario === "invalidIds") return [{ ...base, id: 0, codigo: "ZERO" }, { ...base, id: -1, codigo: "NEGATIVO" }, { ...base, id: 1.5, codigo: "FRACIONARIO" }, ...rows];
  if (model.scenario === "xml") return rows.map(r => ({ ...r, fonte: "envio-informativo", somenteLeitura: true }));
  if (model.scenario === "invisible") return rows.filter(r => r.id !== 11);
  return rows;
}
function list() {
  return { items: [{ guia: base.guia, codigo: "ITEM-SINTETICO", descricao: "Grupo sintético", codigoGlosa: base.codigoGlosa, motivoGlosa: base.motivoGlosa, paciente: base.paciente, convenio: "Convênio fictício A", protocolo: base.protocolo, itensGlosados: 6, valorFaturado: 123.45, valorPago: 0, valorGlosa: 123.45, valorRecursado: 123.45, valorGlosaAceita: 123.45, statusRecurso: "Iniciado", qtdDecisaoRecursar: 1, qtdDecisaoAceitar: 5, qtdSemDecisao: 0, glosaAcatadaValor: "45.60", qtdGlosasAcatadas: 1 }], total: 2, totalPages: 2, resumo: { totalValorGlosa: 246.90, totalValorRecurso: 123.45, totalValorAceite: 123.45, totalValorNaoTrabalhado: 0, percentualAnalise: 100, totalValorGlosaAcatada: "45.60", totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 3, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 1, totalItensAcatamentoConflito: 1 } };
}
export const useEstabelecimento = () => ({ estabelecimentoAtual: model.hospital ? { id: model.hospital, nome: "Hospital inteiramente fictício" } : undefined });
export const useAuth = () => ({ user: { id: 1, role: "admin", name: "Pessoa fictícia" } });
export const useSearch = () => model.search;
export const useLocation = () => ["/recurso-glosa-demonstrativo", () => {}];
export const toast = Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (s: string) => model.toasts.push([k, s])]));
export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
const client = { faturamentoUnificado: { recursarItensMarcadosDemonstrativo: { mutate: (input: unknown) => {
  model.calls.push(["recursarItensMarcadosDemonstrativo", input]);
  return new Promise((resolve, reject) => model.pending.push({ resolve, reject }));
} } } };
const utils = new Proxy({ client }, { get: (t, key) => key === "client" ? t.client : new Proxy({}, { get: () => ({ invalidate: async () => {} }) }) });
function procedure(name: string) { return {
  useQuery: (input: Record<string, unknown> = {}, opts: Record<string, unknown> = {}) => {
    model.queries.push([name, input, opts]);
    let data: unknown;
    if (name === "competenciasDemonstrativo") data = [{ competencia: "2026-10", total: 6 }];
    if (name === "conveniosDemonstrativo") data = [{ convenioId: 8, convenio: "Convênio fictício A", total: 6 }, { convenioId: 9, convenio: "Convênio fictício B", total: 4 }];
    if (name === "datasPagamentoDemonstrativo") data = [{ dataPagto: "2026-10-01", total: 6 }];
    if (name === "itensGlosadosDemonstrativo") data = list();
    if (name.startsWith("itensGlosadosDetalhe")) data = details();
    if (name === "list") data = [];
    const state = name === "itensGlosadosDemonstrativo" ? model.listState : name.startsWith("itensGlosadosDetalhe") ? model.detailState : "ready";
    if (state === "absent" || opts.enabled === false) data = undefined;
    return { data, isLoading: state === "loading", isFetching: ["loading", "fetching"].includes(state), isError: state === "error", isPlaceholderData: state === "placeholder", isStale: false, refetch: () => { model.refetches.push(name); } };
  },
  useMutation: () => ({ isPending: model.legacyPending, mutate: (input: unknown) => { model.calls.push([name, input]); } }),
}; }
export const trpc = new Proxy({ useUtils: () => utils }, { get: (target, key: string) => key === "useUtils" ? target.useUtils : new Proxy({}, { get: (_t, name: string) => procedure(name) }) });
function App() {
  const [, tick] = useState(0);
  useLayoutEffect(() => { model.commits.push({ hospital: model.hospital, text: document.body.textContent }); });
  Object.assign(window, { fixture: model, setFixture: (over: Partial<typeof model>) => { Object.assign(model, over); tick(x => x + 1); }, rawRowsUnchanged: () => original === JSON.stringify(rows), resolveMutation: () => {
    const pending = model.pending.splice(0);
    pending.forEach(p => model.outcome === "error" ? p.reject(new Error("SYNTHETIC_PRIVATE_SQL_SECRET_SHOULD_NEVER_APPEAR")) : p.resolve({ success: true, aplicados: model.outcome === "zero" ? 0 : 1, ignorados: { foraDoRecorte: 0, naoAceitos: 0, pagosOuConflito: model.outcome === "zero" ? 1 : 0, vinculados: 0 } }));
  } });
  return <><aside className="fixture-banner">HOSPITAL INTEIRAMENTE FICTÍCIO · PRÉVIA PRIVADA CHROMIUM OFFLINE · SEM BACKEND/BANCO/IA/PORTAL</aside><Page /></>;
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } })}><App /></QueryClientProvider>);

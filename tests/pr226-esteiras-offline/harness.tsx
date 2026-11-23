import React, { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useLocation, useSearch } from "wouter";
import App from "@/App";

// Somente DTOs fictícios. Cliente tRPC, auth e seleção são substituídos no bundle.
const hospitais = [{ id: 701, nome: "Hospital Fictício Aurora", possuiBuscaDiretaBanco: true }, { id: 702, nome: "Hospital Fictício Horizonte" }];
const convenios = [{ id: 801, nome: "Convênio Fictício Violeta", estabelecimentoId: 701 }];
const common = { hospitalEstabelecimentoId: 701, hospitalNome: hospitais[0].nome, convenioId: 801,
  convenioNome: convenios[0].nome, numeroAtendimento: "AT-FICTICIO", nomePaciente: "Pessoa Fictícia",
  setorAtual: "faturamento", statusSetor: "em_andamento", statusAuditoriaRegras: "pendente",
  totalDivergenciasRegras: 0, numeroContaHospital: null, numeroGuia: "00007 / A&B +? #ç",
  numeroLote: "LOTE-FICTICIO", arquivoXmlFinalId: 4101, contaConvenioResumoId: 5101,
  competencia: "2026/11", competenciaFaturamento: "2026-11", dataEntrada: "2026-11-01",
  dataRecebimentoConta: "2026-11-01", entradaSetorAtualEm: "2026-11-01", updatedAt: "2026-11-01T00:00:00.000Z",
  valorFaturadoInicial: 123.45, totalItensXml: 2, expectedVersion: "a".repeat(64), faturistaNome: "Operador Fictício" };
export const initialRows = [
  { ...common, id: 6101, tipoAtendimento: "internacao", nomePaciente: "Pessoa Hospitalar Fictícia A", numeroGuia: "GUIA-HOSP-A" },
  { ...common, id: 6102, tipoAtendimento: "cirurgico", nomePaciente: "Pessoa Hospitalar Fictícia B", numeroGuia: "GUIA-HOSP-B", numeroAtendimento: "AT-FICTICIO-B" },
  { ...common, id: 6201, tipoAtendimento: "ambulatorio_sadt", nomePaciente: "Pessoa SADT Fictícia", numeroLote: "LOTE-SADT" },
  { ...common, id: 6202, tipoAtendimento: "pronto_socorro", nomePaciente: "Pessoa PS Fictícia", numeroLote: "LOTE-PS", arquivoXmlFinalId: 4102 },
];
let revision = 0;
const listeners = new Set<() => void>();
export const fixture: any = { rows: structuredClone(initialRows), queries: [], mutations: [], requests: [], apiAttempts: [],
  allowModule: true, role: "admin", probes: [], toasts: [], refetches: [] };
function useRevision() { return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => revision); }
function setFixture(update: any) { Object.assign(fixture, update); revision += 1; listeners.forEach(listener => listener()); }
export function useAuth() { useRevision(); return { user: { id: 9001, role: fixture.role, name: "Operador Fictício", email: "offline@fixture.invalid" }, loading: false, isAuthenticated: true, logout() {} }; }
export function useEstabelecimento() {
  useRevision(); return { selecionado: true, isLoading: false, estabelecimentos: hospitais,
    estabelecimentoAtual: hospitais[0], setEstabelecimentoAtual() {}, isGestor: fixture.role === "admin",
    temAcessoModulo: () => fixture.allowModule, grupoServico: "faturista" };
}
export const TODOS_ESTABELECIMENTOS = { id: 0, nome: "Todos os Estabelecimentos" };
const perfil = { isGestorFabrica: true, verRelatoriosGerenciais: true,
  setoresPermitidos: ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "recursos"], cargoSetor: "Gestor Fictício" };
const aux = { hospitais, todosHospitaisEscopo: hospitais, convenios, colaboradores: [], meuPerfil: perfil, podeGerenciarEquipe: false };
function selectRows(input: any) {
  return fixture.rows.filter((row: any) =>
    (!input?.escopoAtendimento || input.escopoAtendimento === "todos" ||
      (input.escopoAtendimento === "hospitalar" ? !["ambulatorio_sadt", "pronto_socorro"].includes(row.tipoAtendimento) : ["ambulatorio_sadt", "pronto_socorro"].includes(row.tipoAtendimento))) &&
    (!input?.tipoAtendimento || input.tipoAtendimento === "todos" || input.tipoAtendimento === row.tipoAtendimento) &&
    (!input?.hospitalEstabelecimentoId || input.hospitalEstabelecimentoId === row.hospitalEstabelecimentoId) &&
    (!input?.numeroLote || input.numeroLote === row.numeroLote) &&
    (!input?.statusAuditoriaRegras || input.statusAuditoriaRegras === row.statusAuditoriaRegras));
}
const allowed = new Set(["dadosAuxiliares", "buscarPacientesSugestao", "meuDesempenhoSetor", "resumoSetores", "listarContas", "relatoriosGerenciais", "resumoLotesAmbulatoriais"]);
function queryData(name: string, input: any) {
  const rows = selectRows(input);
  if (name === "dadosAuxiliares") return aux;
  if (name === "buscarPacientesSugestao") return [];
  if (name === "listarContas") return { contas: rows, total: rows.length };
  if (name === "resumoSetores") return { setores: [{ setor: "faturamento", totalContas: rows.length, valorTotal: rows.length * 123.45, fila: rows.length }], totalGeralContas: rows.length, totalGeralValor: rows.length * 123.45 };
  if (name === "meuDesempenhoSetor") return { totalConcluidas: rows.length, porSetor: [], metas: [] };
  if (name === "relatoriosGerenciais") return { resumo: {}, producaoPorSetor: [], rankingFaturistas: [], metas: [], relatorioConvenios: [], indicadores: {}, resumoFechamentoCiclo: {}, cicloFechamentoConvenios: [] };
  if (name === "resumoLotesAmbulatoriais") {
    const lotes = rows.filter((r: any) => ["ambulatorio_sadt", "pronto_socorro"].includes(r.tipoAtendimento)).map((row: any) => ({
      ...row, totalGuias: 1, valorTotalLote: row.valorFaturadoInicial, guiasConformes: 0, guiasRevisadas: 0, guiasDivergentes: 0,
      guiasInelegiveis: row.statusAuditoriaRegras === "conforme" ? 0 : 1,
      statusLote: row.statusAuditoriaRegras === "conforme" ? "conforme" : "pendente" }));
    return { lotes, totalLotes: lotes.length, totalGuiasGeral: lotes.length, valorTotalGeral: lotes.length * 123.45 };
  }
}
function procedure(name: string) {
  return {
    useQuery(input: any, options: any = {}) {
      useRevision();
      if (!allowed.has(name)) throw new Error(`Query fora do recorte: ${name}`);
      fixture.queries.push({ name, input: structuredClone(input), enabled: options.enabled !== false });
      const data = options.enabled === false ? undefined : queryData(name, input);
      return { data, status: "success", isLoading: false, isFetching: false, isError: false, isPlaceholderData: false,
        refetch() { fixture.refetches.push(name); return Promise.resolve({ data }); } };
    },
    useMutation(options: any = {}) {
      useRevision();
      function mutate(input: any, callbacks: any = {}) {
        // Apenas chamadas locais registradas. Nunca carrega cliente/backend nem executa DML.
        if (!["buscarContaNoBancoHospital", "sincronizarContaDoBancoNaEsteira", "cadastrarContaRecepcao", "importarLoteAmbulatorialXml", "liberarLoteAmbulatorialEnvio"].includes(name)) throw new Error(`Mutação local fora do recorte: ${name}`);
        const index = fixture.requests.length;
        fixture.mutations.push({ name, input: structuredClone(input) });
        fixture.requests.push({ name, input: structuredClone(input), options, callbacks, done: false });
        return index;
      }
      return { isPending: false, mutate, mutateAsync: (input: any) => { mutate(input); return Promise.resolve({}); } };
    },
  };
}
export const trpc = new Proxy({}, { get: () => new Proxy({}, { get: (_target, key: string) => procedure(key) }) });
function resolveRequest(index: number, data: any, error?: string) {
  const req = fixture.requests[index]; if (!req || req.done) throw new Error("Request mock inexistente ou repetida"); req.done = true;
  for (const cb of [req.options, req.callbacks]) { if (error) cb.onError?.({ message: error }); else cb.onSuccess?.(data); }
  revision += 1; listeners.forEach(listener => listener());
}
export function DestinationProbe({ kind = "ContaConvenioDetalhes" }: { kind?: string }) {
  const [location] = useLocation(); const search = useSearch();
  const snapshot = { kind, location, params: Object.fromEntries(new URLSearchParams(search)) };
  fixture.probes.push(snapshot);
  return <section data-destination={kind}><h1>Destino fictício — {kind}</h1><p>Probe de rota; não monta tela de negócio ou backend.</p><pre data-probe>{JSON.stringify(snapshot)}</pre></section>;
}
export const IrrelevantPage = () => <p data-irrelevant-page>Conteúdo lazy fora do recorte — stub fictício.</p>;
export const OmittedComponent = () => null;
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) Object.defineProperty(window, name, { configurable: true, value: (...args: any[]) => { fixture.apiAttempts.push({ name, url: String(args[0]) }); throw new Error("API proibida no DOM offline"); } });
Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (...args: any[]) => { fixture.apiAttempts.push({ name: "sendBeacon", url: String(args[0]) }); return false; } });
Object.assign(window, { fixture, setFixture, initialRows, resolveRequest });
createRoot(document.getElementById("root")!).render(<><div className="sticky top-0 z-50 border-b bg-amber-100 text-amber-950 p-2 text-center text-sm font-semibold">PR226 · RUNNER DOM OFFLINE PRIVADO · DADOS FICTÍCIOS · NÃO É HOMOLOGAÇÃO/PRODUÇÃO</div><App /></>);

import React, { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useLocation, useSearch } from "wouter";
import App from "@/App";
import EsteiraAmbulatorialPanel from "@/components/EsteiraAmbulatorialPanel";

// Não representa pacientes/hospitais reais. Não importa cliente tRPC, backend ou XML.
const hospitais = [
  { id: 701, nome: "Hospital Fictício Aurora" },
  { id: 702, nome: "Hospital Fictício Horizonte" },
  { id: 990, nome: "Hospital Fictício do Filtro Global" },
];
const base = {
  numeroGuia: "00007 / A&B +? #ç", numeroContaHospital: "CONTA-FICTICIA",
  convenioId: 801, convenioNome: "Convênio Fictício Violeta",
  nomePaciente: "Pessoa Fictícia Aurora", hospitalEstabelecimentoId: 701,
  hospitalNome: hospitais[0].nome, numeroLote: "000L / &+? #ç",
  arquivoXmlFinalId: 4101, contaConvenioResumoId: 5101, competencia: "2026-07 / &+ç",
  dataEntrada: "2026-07-01", faturistaNome: "Operador Fictício",
  valorFaturadoInicial: 123.45, valorFaturadoFinal: 0, totalItensXml: 2,
  statusAuditoriaRegras: "pendente", totalDivergenciasRegras: 0,
  setorAtual: "faturamento", statusSetor: "em_andamento", updatedAt: "2026-07-01T00:00:00.000Z",
  avisoContratual: { status: "disponivel", totalItens: 2, acima: 1, abaixo: 0,
    conformes: 1, semBase: 0, indisponiveis: 0, diferencaAcima: "12.34", diferencaAbaixo: "0.00" },
};
export const initialRows = [
  { ...base, id: 6101 },
  { ...base, id: 6102, hospitalEstabelecimentoId: 702, hospitalNome: hospitais[1].nome,
    nomePaciente: "Pessoa Fictícia Horizonte", numeroLote: "000L-B", arquivoXmlFinalId: 4102,
    contaConvenioResumoId: 5102, competencia: undefined, valorFaturadoInicial: 234.56 },
];
let revision = 0;
const listeners = new Set<() => void>();
export const fixture: any = {
  rows: structuredClone(initialRows), globalHospital: "990", queries: [], mutations: [],
  refetches: [], authReads: 0, selectionReads: 0, blockedApis: [], probes: [],
};
function useRevision() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => revision);
}
function setFixture(update: any) {
  Object.assign(fixture, update);
  revision += 1;
  listeners.forEach((listener) => listener());
}
export const useAuth = () => {
  fixture.authReads += 1;
  return { user: { id: 9001, role: "admin", name: "Operador Fictício" }, loading: false, isAuthenticated: true };
};
export const useEstabelecimento = () => {
  fixture.selectionReads += 1;
  return { selecionado: true, isLoading: false, estabelecimentoAtual: { id: 990, nome: hospitais[2].nome } };
};
const allowedQueries = new Set(["resumoLotesAmbulatoriais", "listarContas"]);
function procedure(name: string) {
  return {
    useQuery(input: any) {
      useRevision();
      if (!allowedQueries.has(name)) throw new Error(`Query fora do recorte offline: ${name}`);
      fixture.queries.push({ name, input: structuredClone(input) });
      const data = name === "listarContas"
        ? { contas: fixture.rows, total: fixture.rows.length }
        : { lotes: [], totalLotes: 0, totalGuiasGeral: fixture.rows.length, valorTotalGeral: 358.01 };
      return { data, isLoading: false, isFetching: false, isError: false,
        refetch() { fixture.refetches.push(name); } };
    },
    useMutation() {
      return { isPending: false, mutate(input: unknown) {
        fixture.mutations.push({ name, input });
        throw new Error(`Mutação proibida na prova de navegação: ${name}`);
      } };
    },
  };
}
export const trpc = new Proxy({}, { get: () => new Proxy({}, { get: (_target, key: string) => procedure(key) }) });

// Estes probes são páginas lazy substituídas, NÃO a tela de negócio ContaConvenioDetalhes.
// O App real decide se a URL encontra a rota; o probe só lê a URL decidida pelo Wouter.
export function DestinationProbe({ kind = "ContaConvenioDetalhes" }: { kind?: string }) {
  const [location] = useLocation();
  const search = useSearch();
  const snapshot = { kind, location, search, params: Object.fromEntries(new URLSearchParams(search)) };
  fixture.probes.push(snapshot);
  return <section aria-label="Probe offline do destino" data-destination={kind}>
    <h1>Destino fictício de navegação — {kind}</h1>
    <p>Probe de rota/parâmetros. Não monta os hooks da tela de negócio nem consulta backend.</p>
    <pre data-probe>{JSON.stringify(snapshot, null, 2)}</pre>
  </section>;
}
export function FactoryFixture() {
  useRevision();
  const { user } = useAuth();
  if (!user) throw new Error("Autenticação fictícia ausente");
  return <main className="container py-4" data-offline-factory>
    <p className="mb-4 text-sm font-semibold">PRÉVIA OFFLINE · TODOS OS DADOS SÃO FICTÍCIOS · SOMENTE CLIQUE/ROTA/PARÂMETROS</p>
    <EsteiraAmbulatorialPanel hospitais={hospitais} convenios={[{ id: 801, nome: "Convênio Fictício Violeta" }]}
      hospitalFiltroGlobal={fixture.globalHospital} convenioFiltroGlobal="todos" />
  </main>;
}
export const IrrelevantPage = () => <p data-irrelevant-page>Página lazy fora do recorte (stub offline).</p>;

// Defesa em profundidade: API nenhuma pode escapar do isolamento, nem para fixture.invalid.
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"] as const) {
  Object.defineProperty(window, name, { configurable: true, value: function (...args: any[]) {
    fixture.blockedApis.push({ name, url: String(args[0] ?? "") });
    throw new Error(`API de rede proibida no DOM offline: ${name}`);
  } });
}
Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (...args: any[]) => {
  fixture.blockedApis.push({ name: "sendBeacon", url: String(args[0] ?? "") });
  return false;
} });
Object.assign(window, { fixture, setFixture, initialRows });
createRoot(document.getElementById("root")!).render(<App />);

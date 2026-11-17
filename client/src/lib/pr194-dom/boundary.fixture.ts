// @ts-nocheck -- fronteira de teste sintética; nunca importa backend, sessão ou banco.
import { useSyncExternalStore } from 'react';
import { useMutation } from '@tanstack/react-query';
export const calls: any[] = [], waiting: any[] = [], queries: any[] = [], invalidations: string[] = [], refetches: string[] = [];
export const state = { hospital: 101, loading: false, error: false, legacyEmpty: false, fixtureFallback: false, user: 1 };
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const cache = new Map();
export function refresh() { version++; cache.clear(); listeners.forEach(fn => fn()); }
export function useAuth() { useSyncExternalStore(subscribe, () => version); return { user: { id: state.user, name: "Usuário Sintético" } }; }
export function useEstabelecimento() {
  useSyncExternalStore(subscribe, () => version);
  return { estabelecimentoAtual: { id: state.hospital, nome: `Hospital Sintético ${state.hospital}` } };
}
const convenios = [{ id: 11, nome: 'Convênio Sintético A' }, { id: 22, nome: 'Convênio Sintético B' }];
const base = { fonte: 'demo', guia: 'GUIA-SINTETICA', paciente: 'Paciente sintético', lote: 'LOTE-SINTETICO', protocolo: 'PROTOCOLO-SINTETICO', dataExecucao: '2026-10-01', qtde: 1, valorFaturado: 120, valorPago: 20, valorGlosa: 100, valorRecurso: 100, codigoGlosa: '1701', motivoGlosa: 'Motivo sintético', tipo: 'Procedimento', convenioId: 11 };
export const rows = [
  { ...base, id: 801, codigo: 'COD-SIM', descricao: 'Procedimento sintético Sim', classificacaoGlosa: 'recursar', classificacaoMotivo: 'ORIENTAÇÃO SIM — somente leitura', justificativa: '', glosaAceita: false,
    classificacaoContrato: 'glosa_indevida', valorContratadoUnitario: 70, valorContratadoTotal: 70,
    valorRecursoSugeridoContrato: 50, tabelaContratual: 'Tabela TAXAS', vigenciaTabelaContratual: '2026-01-01' },
  { ...base, id: 802, codigo: 'COD-NAO', descricao: 'Procedimento sintético Não', classificacaoGlosa: 'aceitar', classificacaoMotivo: 'ORIENTAÇÃO NÃO — não é defesa', motivoAceite: 'Motivo Não sintético', dataAceite: '2026-11-13T12:00:00Z', justificativa: 'DEFESA ANTIGA preservada', glosaAceita: false },
  { ...base, id: 803, codigo: 'COD-MANUAL', descricao: 'Decisão manual sintética', classificacaoGlosa: 'recursar', classificacaoMotivo: 'ORIENTAÇÃO MANUAL registrada', justificativa: 'DEFESA MANUAL antiga', glosaAceita: true, motivoGlosa: 'Outro motivo sintético' },
];
function dataFor(name: string, input: any) {
  if (name === 'convenios.list') return convenios;
  if (name === 'glosa.itensGlosados') return { items: [], total: 0, resumo: { totalItens: 0, totalValorGlosado: 0, totalValorCobrado: 0, percentualGlosa: 0, porTipo: [], porMotivo: [], porMotivoTexto: [] } };
  if (name === 'glosa.itensGlosadosAceitos') return { items: [{ ...rows[1], convenioNome: 'Convênio Sintético A', codigo: 'COD-NAO', codigoItem: 'COD-NAO', descricao: 'Glosa Não sintética', tipoItem: 'Procedimentos', valorCobrado: 120, valorGlosado: 100, motivoAceite: 'Motivo Não sintético', dataAceite: '2026-11-13T12:00:00Z' }], total: 1, totalValorGlosado: 100 };
  if (name === 'glosa.resumo') return { categorias: [], valorTotalGlosado: 0 };
  if (name === 'faturamentoUnificado.competenciasDemonstrativo') return [{ competencia: '2026-10', total: 3 }];
  if (name === 'faturamentoUnificado.conveniosDemonstrativo') return convenios.map(c => ({ convenioId: c.id, convenio: c.nome, total: 3 }));
  if (name === 'faturamentoUnificado.datasPagamentoDemonstrativo') return [{ dataPagto: '2026-11-01', total: 3 }];
  if (name === 'faturamentoUnificado.itensGlosadosDemonstrativo') {
    const count = input.decisaoAnalise === 'aceitar' ? 1 : 2;
    const item = { guia: 'GUIA-SINTETICA', codigo: 'COD-SINTETICO', descricao: 'Grupo sintético', codigoGlosa: '1701', motivoGlosa: 'Motivo sintético', paciente: 'Paciente sintético', convenio: 'Convênio Sintético A', itensGlosados: count, valorFaturado: count * 120, valorPago: count * 20, valorGlosa: count * 100, valorRecursado: 0, valorGlosaAceita: 0, justificativasPreenchidas: 1, statusRecurso: 'Pendente' };
    // Paginação com duas páginas é cenário de controle da UI, não consulta financeira.
    return { items: [item], total: 1, totalPages: 2, resumo: { totalValorGlosa: 300, totalValorRecurso: 100, totalValorAceite: 100, totalValorNaoTrabalhado: 100, percentualAnalise: 0 } };
  }
  if (name.startsWith('faturamentoUnificado.itensGlosadosDetalhe')) {
    if (state.fixtureFallback) return [{ ...base, id: 900, codigo: 'RESUMO-SINTETICO', descricao: 'Resumo sem decisão individual', justificativa: '', glosaAceita: false }];
    const selected = rows.filter(r => (!input.decisaoAnalise || r.classificacaoGlosa === input.decisaoAnalise) && (!input.decisao || input.decisao === "todos" || (input.decisao === "aceita" ? r.classificacaoGlosa === "aceitar" || r.glosaAceita : input.decisao === "recursar" ? r.classificacaoGlosa === "recursar" && !r.glosaAceita : false)));
    return state.legacyEmpty ? selected.map(r => ({ ...r, justificativa: '' })) : selected;
  }
  return undefined;
}
function proxy(parts: string[] = []): any {
  return new Proxy({}, { get(_, key: string) {
    const name = parts.join('.');
    if (key === 'useUtils') return () => proxy();
    if (key === 'invalidate') return async () => { invalidations.push(name); };
    if (key === 'useMutation') return (opts: any = {}) => useMutation({ ...opts, retry: false, mutationFn: (payload: any) => {
      const call = { endpoint: name, payload: JSON.parse(JSON.stringify(payload)) };
      calls.push(call); return new Promise((resolve, reject) => waiting.push({ call, resolve, reject }));
    } });
    if (key === 'useQuery') return (input: any, opts: any = {}) => {
      useSyncExternalStore(subscribe, () => version);
      queries.push({ name, input: JSON.parse(JSON.stringify(input || {})), enabled: opts.enabled !== false });
      const cacheKey = JSON.stringify([name, input]);
      if (!cache.has(cacheKey)) cache.set(cacheKey, dataFor(name, input || {}));
      return { data: opts.enabled === false ? undefined : cache.get(cacheKey), isLoading: state.loading, isFetching: state.loading, isError: state.error, isStale: false, refetch: () => { refetches.push(name); } };
    };
    return proxy([...parts, key]);
  } });
}
export const trpc = proxy();

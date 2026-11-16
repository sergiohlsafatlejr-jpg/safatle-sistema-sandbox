// @ts-nocheck -- somente fixtures sintéticas; nenhuma importação de backend/sessão/banco.
import { useSyncExternalStore } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
export const calls: any[] = [], queries: any[] = [], pending: any[] = [];
export const state = { hospital: 101, delayDetails: false, visualCases: false };
let version = 0;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function refresh() { version++; listeners.forEach(fn => fn()); }
export function useEstabelecimento() {
  useSyncExternalStore(subscribe, () => version);
  return { estabelecimentoAtual: { id: state.hospital, nome: `Hospital FICTÍCIO ${state.hospital}` } };
}
function freeze(value: any): any {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const base = { fonte: 'demo', paciente: 'PACIENTE FICTÍCIO', lote: 'LOTE-FICTICIO', protocolo: 'PROTO-FICTICIO',
  dataExecucao: '2026-10-01', qtde: 1, valorFaturado: 120, valorPago: 20, valorGlosa: 100, valorRecurso: 75,
  codigoGlosa: '1701', motivoGlosa: 'MOTIVO FICTÍCIO', tipo: 'Procedimento', convenioId: 11,
  justificativa: 'JUSTIFICATIVA FICTÍCIA PRESERVADA', classificacaoMotivo: 'ORIENTAÇÃO FICTÍCIA GRAVADA' };
export const rows = freeze([
  { ...base, id: 801, guia: 'GUIA-SIM', codigo: 'COD-SIM', descricao: 'ITEM FICTÍCIO SIM', classificacaoGlosa: 'recursar', glosaAceita: true, glosaAceitaPor: 'Aceite Auto FICTÍCIO', recursoId: 10 },
  { ...base, id: 802, guia: 'GUIA-SIM', codigo: 'COD-SIM-2', descricao: 'ITEM FICTÍCIO SIM 2', classificacaoGlosa: 'recursar', glosaAceita: false },
  { ...base, id: 803, guia: 'GUIA-NAO', codigo: 'COD-NAO', descricao: 'ITEM FICTÍCIO NÃO', classificacaoGlosa: 'aceitar', glosaAceita: false, motivoAceite: 'MOTIVO NÃO FICTÍCIO', dataAceite: '2026-11-13T12:00:00Z', recursoId: 11 },
  { ...base, id: 804, guia: 'GUIA-MISTA', codigo: 'COD-MIX-SIM', descricao: 'ITEM FICTÍCIO MISTO SIM', classificacaoGlosa: 'recursar', glosaAceita: false },
  { ...base, id: 805, guia: 'GUIA-MISTA', codigo: 'COD-MIX-NAO', descricao: 'ITEM FICTÍCIO MISTO NÃO', classificacaoGlosa: 'aceitar', glosaAceita: true },
  { ...base, id: 806, guia: 'GUIA-MISTA', codigo: 'COD-MIX-SEM', descricao: 'ITEM FICTÍCIO MISTO SEM', classificacaoGlosa: null, glosaAceita: false },
  { ...base, id: 807, guia: 'GUIA-PARCIAL', codigo: 'COD-PARCIAL-SIM', descricao: 'ITEM FICTÍCIO PARCIAL SIM', classificacaoGlosa: 'recursar', glosaAceita: false },
  { ...base, id: 808, guia: 'GUIA-PARCIAL', codigo: 'COD-PARCIAL-SEM', descricao: 'ITEM FICTÍCIO PARCIAL SEM', classificacaoGlosa: null, glosaAceita: true },
  { ...base, id: 809, guia: 'GUIA-SEM', codigo: 'COD-NULL', descricao: 'ITEM FICTÍCIO SEM DECISÃO', classificacaoGlosa: null, glosaAceita: true },
  { ...base, id: 810, guia: 'GUIA-SEM', codigo: 'COD-OUTRA', descricao: 'ITEM FICTÍCIO OUTRA', classificacaoGlosa: 'auto_recursar', glosaAceita: false },
  { ...base, id: 811, guia: 'GUIA-INDISPONIVEL', codigo: 'COD-INDISP', descricao: 'ITEM FICTÍCIO SEM CONTAGENS', classificacaoGlosa: undefined, glosaAceita: false },
]);
// Decisões JÁ recebidas na abertura da página: nenhuma importação/callback/sessão.
export const visualRows = freeze([
  { ...base, id: 901, guia: 'GUIA-MISTA', codigo: 'NAO-FLAG-0', descricao: 'FICTÍCIO NÃO JÁ IMPORTADO', classificacaoGlosa: 'aceitar', glosaAceita: 0, valorRecurso: 125.5, glosaAceitaPor: 'OPERADOR FICTÍCIO NÃO EXIBIR COMO MANUAL' },
  { ...base, id: 902, guia: 'GUIA-MISTA', codigo: 'SIM-FLAG-0', descricao: 'FICTÍCIO SIM PRESERVADO', classificacaoGlosa: 'recursar', glosaAceita: '0', valorRecurso: 80 },
  { ...base, id: 903, guia: 'GUIA-MISTA', codigo: 'SEM-FLAG-0', descricao: 'FICTÍCIO SEM DECISÃO', classificacaoGlosa: null, glosaAceita: 0, valorRecurso: 65 },
  { ...base, id: 904, guia: 'GUIA-MISTA', codigo: 'OPERACIONAL', descricao: 'FICTÍCIO OPERACIONAL LEGADO', classificacaoGlosa: 'recursar', glosaAceita: true, valorRecurso: 50, glosaAceitaPor: 'OPERADOR FICTÍCIO LEGADO' },
  { ...base, id: 905, guia: 'GUIA-MISTA', codigo: 'INVALIDA', descricao: 'FICTÍCIO CLASSIFICAÇÃO INVÁLIDA', classificacaoGlosa: 'Aceitar', glosaAceita: '0', valorRecurso: 43 },
  { ...base, id: 906, guia: 'GUIA-MISTA', codigo: 'NAO-OPERACIONAL', descricao: 'FICTÍCIO NÃO COM FLAG LEGADA', classificacaoGlosa: 'aceitar', glosaAceita: true, valorRecurso: 140, glosaAceitaPor: 'OPERADOR FICTÍCIO NÃO EXIBIR COMO MANUAL' },
]);
const groupBase = { paciente: 'PACIENTE FICTÍCIO', convenio: 'CONVÊNIO FICTÍCIO', lote: 'LOTE-FICTICIO', protocolo: 'PROTO-FICTICIO', carteirinha: 'FICTICIA',
  valorFaturado: '240', valorPago: '40', valorGlosa: '200', valorRecursado: '75', valorGlosaAceita: '25', justificativasPreenchidas: 1,
  codigo: 'COD-FICTICIO', descricao: 'GRUPO FICTÍCIO', codigoGlosa: '1701', motivoGlosa: 'MOTIVO FICTÍCIO' };
export const groups = freeze([
  { ...groupBase, guia: 'GUIA-SIM', itensGlosados: 2, qtdDecisaoRecursar: 2, qtdDecisaoAceitar: 0, qtdSemDecisao: 0, statusRecurso: 'Pendente' },
  { ...groupBase, guia: 'GUIA-NAO', itensGlosados: 1, qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 1, qtdSemDecisao: 0, statusRecurso: 'Iniciado' },
  { ...groupBase, guia: 'GUIA-MISTA', itensGlosados: 3, qtdDecisaoRecursar: 1, qtdDecisaoAceitar: 1, qtdSemDecisao: 1, statusRecurso: 'Finalizado' },
  { ...groupBase, guia: 'GUIA-PARCIAL', itensGlosados: 2, qtdDecisaoRecursar: 1, qtdDecisaoAceitar: 0, qtdSemDecisao: 1, statusRecurso: 'Pendente' },
  { ...groupBase, guia: 'GUIA-SEM', itensGlosados: 2, qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 0, qtdSemDecisao: 2, statusRecurso: 'Finalizado' },
  // Classificação de grupo, URL e flags não podem suprir as contagens ausentes.
  { ...groupBase, guia: 'GUIA-INDISPONIVEL', itensGlosados: 1, classificacaoGlosa: 'recursar', statusRecurso: 'Iniciado', glosaAceita: true },
]);
export const resumo = freeze({ totalValorGlosa: 800, totalValorRecurso: 250, totalValorAceite: 120, totalValorNaoTrabalhado: 430, percentualAnalise: 46.25 });
export const raw = () => JSON.stringify({ rows, groups, resumo, visualRows });
export function dataFor(name: string, input: any) {
  if (name === 'motivosGlosa.list') return [];
  if (name.endsWith('competenciasDemonstrativo')) return [{ competencia: '2026-10', total: 11 }, { competencia: '2026-09', total: 1 }];
  if (name.endsWith('conveniosDemonstrativo')) return [{ convenioId: 11, convenio: 'CONVÊNIO FICTÍCIO A', total: 11 }, { convenioId: 22, convenio: 'CONVÊNIO FICTÍCIO B', total: 1 }];
  if (name.endsWith('datasPagamentoDemonstrativo')) return [{ dataPagto: '2026-11-01', total: 11 }];
  const otherScope = input.estabelecimentoId === 202 || input.convenioId === 22;
  const otherRow = freeze({ ...base, id: 900, guia: 'GUIA-NOVO-HOSPITAL', codigo: 'COD-NOVO', descricao: 'ITEM FICTÍCIO NOVO ESCOPO', classificacaoGlosa: 'aceitar', glosaAceita: false });
  if (name.endsWith('itensGlosadosDemonstrativo')) {
    // Contagens explícitas: fixture propositalmente contraria URL/filtro para
    // provar que a exibição não infere decisão a partir deles.
    const list = otherScope ? [{ ...groupBase, guia: otherRow.guia, itensGlosados: 1, qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 1, qtdSemDecisao: 0, statusRecurso: 'Pendente' }] : groups;
    const visible = state.visualCases && !otherScope ? [{ ...groupBase, guia: 'GUIA-MISTA', itensGlosados: 6, qtdDecisaoRecursar: 2, qtdDecisaoAceitar: 2, qtdSemDecisao: 2, statusRecurso: 'Iniciado' }] : list;
    return { items: input.agrupamento === 'guia' ? visible : [{ ...visible[0], codigo: 'COD-FICTICIO' }], total: visible.length, totalPages: 1, resumo };
  }
  if (name.startsWith('faturamentoUnificado.itensGlosadosDetalhe')) {
    if (otherScope) return [otherRow];
    if (state.visualCases) return visualRows;
    return input.guia ? rows.filter(r => r.guia === input.guia) : rows;
  }
  return null;
}
function proxy(parts: string[] = []): any {
  return new Proxy({}, { get(_, key: string) {
    const name = parts.join('.');
    if (key === 'useUtils') return () => proxy();
    if (key === 'invalidate') return async () => {};
    if (key === 'useMutation') return (opts: any = {}) => useMutation({ ...opts, retry: false, mutationFn: async (payload: any) => {
      calls.push({ endpoint: name, payload: JSON.parse(JSON.stringify(payload)) }); return { affected: 0 };
    } });
    if (key === 'useQuery') return (input: any, opts: any = {}) => useQuery({
      queryKey: [name, input || {}], enabled: opts.enabled !== false, retry: false, staleTime: Infinity,
      queryFn: async () => {
        const request = { name, input: JSON.parse(JSON.stringify(input || {})) }; queries.push(request);
        const result = dataFor(name, input || {});
        if (state.delayDetails && name.startsWith('faturamentoUnificado.itensGlosadosDetalhe')) {
          return new Promise(resolve => pending.push({ request, resolve: () => resolve(result) }));
        }
        return result;
      },
    });
    return proxy([...parts, key]);
  } });
}
export const trpc = proxy();

import React, { useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpBatchLink } from '@trpc/client';
import superjson from 'superjson';
import { trpc } from '../trpc';
import { criarLinkLeiturasDemonstrativo } from '../demonstrativoTransport';
import { EstabelecimentoProvider, useEstabelecimento } from '../../contexts/EstabelecimentoContext';
import Page from '../../pages/RecursoGlosaDemonstrativo';

export const LancamentoGlosaManualDialog = () => null;
export const ContratoDossieModal = () => null;
export const ImportarDecisoesGlosaDialog = () => null;
export const toast = Object.fromEntries(['success','error','info','warning'].map(key => [key, () => {}]));
const boot = (window as any).fixtureBoot || {};
const LIST = 'faturamentoUnificado.itensGlosadosDemonstrativo';
const OPT = 'faturamentoUnificado.competenciasDemonstrativo';
const model: any = { requests: [], operations: [], mutations: [], holds: new Set(boot.hold ? [boot.hold] : []), failures: {}, commits: [] };
const hospitals = [7,9].map(id => ({ id, nome: `Hospital fictício ${id}`, cnpj: null, endereco: null, ativo: 'sim' }));
const user = { id: 1, name: 'Usuário inteiramente fictício', role: 'admin' };
function list(input: any) {
  return { items: [{ guia: `GUIA-FICTICIA-${input.estabelecimentoId}`, paciente: 'Pessoa fictícia', convenio: 'Convênio fictício', convenioId: 8, itensGlosados: 1, valorFaturado: 100, valorPago: 0, valorGlosa: 100, valorRecursado: 0, valorGlosaAceita: 0, statusRecurso: 'Iniciado', justificativasPreenchidas: 0, qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 0, qtdSemDecisao: 1, glosaAcatadaValor: '12.34', qtdGlosasAcatadas: 1 }], total: 1, totalPages: 1,
    resumo: { totalValorGlosa: 100, totalValorRecurso: 0, totalValorAceite: 0, totalValorNaoTrabalhado: 100, percentualAnalise: 0, totalValorGlosaAcatada: '12.34', totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 } };
}
function reply(path: string, input: any) {
  if (path === 'auth.me') return user;
  if (path === 'permissoes.estabelecimentosPermitidos') return hospitals;
  if (path === 'permissoes.verificarGestor') return false;
  if (path === 'permissoes.minhasPermissoes') return [];
  if (path === 'motivosGlosa.list') return [];
  if (path === OPT) return [{ competencia: '2026-10', total: 1 }];
  if (path.endsWith('conveniosDemonstrativo')) return [{ convenioId: 8, convenio: 'Convênio fictício', total: 1 }];
  if (path.endsWith('datasPagamentoDemonstrativo')) return [{ dataPagto: '2026-10-01', total: 1 }];
  if (path === LIST) return list(input);
  if (path.startsWith('faturamentoUnificado.itensGlosadosDetalhe')) return [];
  if (path === 'contratosConvenios.obterContextoGlosa') return { possuiContratoAtivo: false };
  throw new Error(`Operação não autorizada no fixture: ${path}`);
}
const offlineFetch: typeof fetch = async (url, init) => {
  const parsed = new URL(String(url), 'http://fixture.invalid');
  if (parsed.origin !== 'http://fixture.invalid' || !parsed.pathname.startsWith('/api/trpc/')) throw new Error('Rede externa proibida');
  if (init?.method !== 'GET') { model.mutations.push(parsed.pathname); throw new Error('Mutações proibidas'); }
  const paths = parsed.pathname.slice('/api/trpc/'.length).split(',');
  const batched = parsed.searchParams.get('batch') === '1';
  const inputs = JSON.parse(parsed.searchParams.get('input') || '{}');
  model.requests.push(paths);
  const responses = paths.map((path, index) => {
    const input = superjson.deserialize(batched ? inputs[index] : inputs);
    const op: any = { path, input, settled: false };
    model.operations.push(op);
    return new Promise(resolve => {
      op.resolve = () => {
        if (op.settled) return;
        op.settled = true;
        const failure = model.failures[path] > 0;
        if (failure) model.failures[path]--;
        resolve(failure ? { error: superjson.serialize({ message: 'Falha sintética controlada', code: -32603, data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path } }) }
          : { result: { data: superjson.serialize(reply(path, input)) } });
      };
      if (!model.holds.has(path)) op.resolve();
    });
  });
  const result = await Promise.all(responses);
  return new Response(JSON.stringify(batched ? result : result[0]), { headers: { 'Content-Type': 'application/json' } });
};
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 5, refetchOnWindowFocus: false }, mutations: { retry: false } } });
const options = { url: '/api/trpc', transformer: superjson, fetch: offlineFetch };
const client = trpc.createClient({ links: [boot.baseline ? httpBatchLink(options) : criarLinkLeiturasDemonstrativo(options)] });
function Probe() {
  const context = useEstabelecimento();
  useLayoutEffect(() => { model.commits.push({ hospital: context.estabelecimentoAtual?.id, text: document.body.textContent }); });
  Object.assign(window, {
    fixture: model,
    changeHospital: (id: number | null) => context.setEstabelecimentoAtual(id === null ? null : id === 0 ? { id: 0, nome: 'Todos', cnpj: null, endereco: null, ativo: 'sim' } : hospitals.find(h => h.id === id)!),
    hold: (path: string) => model.holds.add(path),
    release: (path: string) => { model.holds.delete(path); model.operations.filter((op: any) => op.path === path && !op.settled).forEach((op: any) => op.resolve()); },
    fail: (path: string, count = 2) => model.failures[path] = count,
    refresh: () => queryClient.invalidateQueries({ predicate: query => JSON.stringify(query.queryKey).includes('itensGlosadosDemonstrativo') }),
    states: () => queryClient.getQueryCache().getAll().map(query => ({ key: query.queryKey, status: query.state.status, fetchStatus: query.state.fetchStatus, failureCount: query.state.fetchFailureCount })),
  });
  return <><aside>OFFLINE · providers/tRPC/TanStack reais · dados inteiramente fictícios</aside><output data-hospital>{context.estabelecimentoAtual?.id ?? 'null'}</output><output data-context-loading>{String(context.isLoading)}</output><Page /></>;
}
localStorage.setItem('hospital_estabelecimento_id', String(boot.hospital ?? 7));
createRoot(document.getElementById('root')!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><EstabelecimentoProvider><Probe /></EstabelecimentoProvider></QueryClientProvider></trpc.Provider>);

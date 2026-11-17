// @ts-nocheck -- fixture sintética de DOM real, nunca usada pela aplicação.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router, useLocation } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import * as XLSX from 'xlsx';
import { Toaster, toast } from 'sonner';
import AnaliseGlosa from 'bridge:analise';
import RecursoGlosaDemonstrativo from 'bridge:recurso';
import { calls, waiting, queries, invalidations, refetches, state, refresh } from './boundary.fixture';
const root = createRoot(document.getElementById('root')!);
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
let key = 0;
let instances = 0, instance = 0;
let recordCommits = false;
const commits: any[] = [];
let location = memoryLocation({ path: '/recurso-glosa-demonstrativo', record: true });
function Pages() {
  const [id] = React.useState(() => ++instances);
  instance = id;
  const [path] = useLocation();
  return path === '/analise-glosa' ? <AnaliseGlosa /> : <RecursoGlosaDemonstrativo />;
}
function observeCommit() {
  if (!recordCommits) return;
  const text = document.body.innerText;
  commits.push({ instance, list: queries.filter(q => q.name === 'faturamentoUnificado.itensGlosadosDemonstrativo').at(-1),
    readonly: text.includes('Conferência somente leitura'), invalidWarning: text.includes('Contexto do acesso por decisão inválido'),
    orientation: text.includes('ORIENTAÇÃO SIM'), editor: !!document.querySelector('input.h-6'),
    buttons: [...document.querySelectorAll('button')].filter(n => /Exportar Planilha|Lançar Glosa Manual|Gerar IA|Aceitar filtradas/.test(n.textContent)).map(n => ({ text: n.textContent, disabled: n.disabled })) });
}
function render() {
  flushSync(() => root.render(<QueryClientProvider client={client}><Router hook={location.hook} searchHook={location.searchHook}><React.Profiler id="bridge" onRender={observeCommit}><Pages key={key} /></React.Profiler></Router><Toaster /></QueryClientProvider>));
}
const reactProps = (node: any) => node?.[Object.keys(node || {}).find(k => k.startsWith('__reactProps$'))!];
let retained: any = {};
const storageSnapshot = () => { try { return { local: { ...localStorage }, session: { ...sessionStorage } }; } catch { return { unavailable: 'Opaque about:blank origin; no persistence allowed' }; } };
const snapshot = () => ({ instance, commits: [...commits], editors: document.querySelectorAll('input.h-6').length, text: document.body.innerText, calls: JSON.parse(JSON.stringify(calls)), waiting: waiting.length, invalidations: [...invalidations], refetches: [...refetches], queries: [...queries], history: [...location.history], inputs: [...document.querySelectorAll('input')].map(n => ({ value: n.value, type: n.type })), buttons: [...document.querySelectorAll('button')].map(n => ({ text: n.textContent, disabled: n.disabled })), clinicalStorage: storageSnapshot() });
function selectFiber(label: string) {
  const triggers = [...document.querySelectorAll('[role=combobox]')];
  const trigger = triggers.find(n => n.getAttribute('aria-label') === (label === 'convênio' ? 'Convênio do demonstrativo' : label)) || (label === 'convênio análise' ? triggers[2] : triggers[0]);
  let fiber = trigger?.[Object.keys(trigger || {}).find(k => k.startsWith('__reactFiber$'))!];
  while (fiber && !fiber.memoizedProps?.onValueChange) fiber = fiber.return;
  if (!fiber) throw new Error(`Select not found: ${label}`);
  return fiber;
}
const api = {
  fresh(path = '/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11', hospital = 101) {
    path ||= '/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11';
    toast.dismiss(); key++; Object.assign(state, { hospital, loading: false, error: false, legacyEmpty: false, fixtureFallback: false, user: 1 });
    calls.length = 0; waiting.length = 0; queries.length = 0; invalidations.length = 0; refetches.length = 0; retained = {};
    recordCommits = false; commits.length = 0;
    location = memoryLocation({ path, record: true }); refresh(); render();
  },
  observe() { recordCommits = true; commits.length = 0; },
  navigateQuery(path: string) { flushSync(() => location.navigate(path)); },
  user(id: number) { state.user = id; flushSync(refresh); },
  hospital(id: number) { state.hospital = id; flushSync(refresh); },
  status(loading: boolean, error: boolean) { state.loading = loading; state.error = error; flushSync(refresh); },
  fallback() { state.fixtureFallback = true; flushSync(refresh); },
  emptyLegacy() { state.legacyEmpty = true; flushSync(refresh); },
  select(label: string, value: string) {
    flushSync(() => selectFiber(label).memoizedProps.onValueChange(value));
  },
  multi(label: string, values: string[]) {
    const container = document.getElementById('root');
    const host = container?.[Object.keys(container).find(k => k.startsWith('__reactContainer$'))!];
    const find = (node: any): any => {
      if (!node) return null;
      if (node.memoizedProps?.ariaLabel === label && node.memoizedProps.onChange) return node;
      return find(node.child) || find(node.sibling);
    };
    const fiber = find(host.stateNode.current);
    if (!fiber?.memoizedProps.onChange) throw new Error(`MultiSelect not found: ${label}`);
    flushSync(() => fiber.memoizedProps.onChange(values));
  },
  search(value: string) {
    const input = document.querySelector('input[placeholder="Buscar guia, paciente, item..."]');
    flushSync(() => reactProps(input).onChange({ target: { value } }));
  },
  openSelect(label: string) { flushSync(() => selectFiber(label).memoizedProps.onOpenChange(true)); },
  captureSelect(label: string, name: string) {
    // O Provider Radix expõe um dispatcher estável que chama o callback MAIS
    // RECENTE. Para testar render retido, guardar o callback externo do produto.
    let fiber = selectFiber(label), handler;
    while (fiber) { if (fiber.memoizedProps?.onValueChange) handler = fiber.memoizedProps.onValueChange; fiber = fiber.return; }
    retained[name] = handler;
  },
  capture() {
    const buttons = [...document.querySelectorAll('button')];
    const find = (text: string) => reactProps(buttons.find(n => n.textContent.includes(text)))?.onClick;
    retained = { import: find('Importar decisões (Excel)'), kpi: reactProps(document.querySelector('[aria-label="Filtrar Aceite"]'))?.onClick, ia: find('Gerar IA'), bulk: find('Aceitar filtradas'), export: find('Exportar Planilha'), manual: find('Lançar Glosa Manual'), bridge: find('Abrir Recurso Demonstrativo') };
    retained.contract = find('Fundamentar R$');
    retained.contractBulk = find('Aplicar fundamentação contratual');
    retained.expand = reactProps([...document.querySelectorAll('tbody tr')].find(n => n.textContent.includes('GUIA-SINTETICA')))?.onClick;
    const editor = [...document.querySelectorAll('span')].find(n => n.textContent.includes('Clique para adicionar'));
    retained.editor = reactProps(editor)?.onClick;
    retained.blur = reactProps(document.querySelector('input.h-6'))?.onBlur;
    const accept = buttons.find(n => n.textContent.trim() === 'Aceitar');
    retained.accept = reactProps(accept)?.onClick;
    return Object.fromEntries(Object.entries(retained).map(([k,v]) => [k, typeof v]));
  },
  fire(kind: string, value?: string) { if (retained[kind]) flushSync(() => retained[kind](value ?? { stopPropagation() {} })); },
  resolve(overrides = {}) {
    const pending = waiting.shift(); if (!pending) throw new Error('No waiting import');
    if (pending.call.endpoint === 'faturamentoUnificado.aplicarSugestaoContratualDemonstrativo') {
      pending.resolve({ aplicados: 1, valorTotalSugerido: 50, ignorados: { ja_possui_justificativa: 0 }, ...overrides });
      return;
    }
    const linhas = pending.call.payload.linhas;
    pending.resolve({ totalLinhas: linhas.length, casados: linhas.length, naoEncontrados: 0, ignorados: 0, aRecursar: 1, aAceitar: 1,
      aplicados: pending.call.payload.aplicar ? linhas.length : 0, jaAplicados: 0, planoPrevio: 'opaque-synthetic-bridge', planoExpiraEm: Date.now() + 60000,
      resultados: linhas.map((l: any, i: number) => ({ linha: l.linha, status: 'casado', demonstrativoId: 801 + i, classificacaoAtual: 'aceitar', decisao: i ? 'aceitar' : 'recursar', guia: l.guiaOperadora, codigoItem: l.codigoItem, detalhe: 'Vínculo sintético' })), ...overrides });
  },
  captureImport() {
    const node = document.querySelector('[role="dialog"]'); let fiber = node?.[Object.keys(node || {}).find(k => k.startsWith('__reactFiber$'))!];
    while (fiber && !fiber.memoizedProps?.onImportado) fiber = fiber.return;
    retained.imported = fiber?.memoizedProps.onImportado;
    const apply = [...document.querySelectorAll('button')].find(n => n.textContent.includes('Aplicar '));
    retained.apply = reactProps(apply)?.onClick;
  },
  fireImported() { retained.imported?.({ estabelecimentoId: 101, convenioId: 11, aplicados: 2, jaAplicados: 0 }); },
  reject() { waiting.shift().reject(new Error('ERRO SINTÉTICO — sem aplicação confirmada')); },
  async upload() {
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['VAMOS RECURSAR?', 'Código Procedimento', 'Nº Guia Operadora', 'Justificativa / Orientação para Recurso', 'Sugestão da consultoria'],
      ['Sim', 'COD-SIM', 'GUIA-SINTETICA', 'ORIENTAÇÃO SIM — somente leitura', ''],
      ['Não', 'COD-NAO', 'GUIA-SINTETICA', 'ORIENTAÇÃO NÃO — não é defesa', 'Motivo Não sintético'],
      ['Avaliar', 'COD-AVALIAR', 'GUIA-SINTETICA', '', ''],
    ]), '8. Oportunidades');
    const file = new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], 'DECISOES-SINTETICAS.xlsx');
    const dt = new DataTransfer(); dt.items.add(file);
    const input = document.querySelector('input[type=file]'); input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  },
  snapshot,
};
window.bridge = api;
render();

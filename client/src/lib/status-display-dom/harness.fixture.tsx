// @ts-nocheck -- harness próprio offline; não depende de caminhos privados.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import RecursoGlosaDemonstrativo from 'status:recurso';
import { calls, queries, pending, state, refresh, raw } from './boundary.fixture';
const root = createRoot(document.getElementById('root')!);
let client, location, key = 0, instances = 0, instance = 0;
const commits: any[] = [];
let observe = false;
function Page() {
  const [id] = React.useState(() => ++instances); instance = id;
  return <RecursoGlosaDemonstrativo />;
}
function render() {
  flushSync(() => root.render(<QueryClientProvider client={client}><Router hook={location.hook} searchHook={location.searchHook}><React.Profiler id="status" onRender={() => {
    if (observe) commits.push({ instance, text: document.getElementById('root').innerText });
  }}><Page key={key} /></React.Profiler></Router></QueryClientProvider>));
}
function fresh(path = '/recurso-glosa-demonstrativo') {
  path ||= '/recurso-glosa-demonstrativo';
  if (client) { client.cancelQueries(); client.clear(); }
  key++; state.hospital = 101; state.delayDetails = false; state.visualCases = false;
  calls.length = 0; queries.length = 0; pending.length = 0; commits.length = 0; observe = false;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { retry: false } } });
  location = memoryLocation({ path, record: true }); refresh(); render();
}
function select(label: string, value: string) {
  // Mudanças de recorte usam o callback público do componente Select real.
  // Cliques de expansão, tabs e badges são eventos DOM reais no runner.
  const trigger = [...document.querySelectorAll('[role=combobox]')].find(n => n.getAttribute('aria-label') === label);
  let fiber = trigger?.[Object.keys(trigger).find(k => k.startsWith('__reactFiber$'))!];
  while (fiber && !fiber.memoizedProps?.onValueChange) fiber = fiber.return;
  if (!fiber) throw new Error(`Select ausente: ${label}`);
  flushSync(() => fiber.memoizedProps.onValueChange(value));
}
const api = {
  fresh, select,
  visual(path = '/recurso-glosa-demonstrativo') {
    fresh(path); state.visualCases = true; client.clear(); flushSync(refresh);
  },
  observe() { observe = true; commits.length = 0; },
  hospital(id: number) { state.hospital = id; flushSync(refresh); },
  navigate(path: string) { flushSync(() => location.navigate(path)); },
  delay() { state.delayDetails = true; },
  resolveLate() { state.delayDetails = false; pending.splice(0).forEach(p => p.resolve()); },
  snapshot() {
    const list = document.querySelector('[role=tabpanel][data-state=active] table');
    const groupRows = list ? [...list.tBodies[0].children].filter(n => n.children.length === 15) : [];
    const kpi = [...document.querySelectorAll('p')].find(n => n.textContent === 'Glosa Inicial')?.closest('.grid');
    return { instance, text: document.getElementById('root').innerText, calls: JSON.parse(JSON.stringify(calls)),
      queries: JSON.parse(JSON.stringify(queries)), pending: pending.length, raw: raw(), commits: [...commits],
      kpis: kpi ? [...kpi.children].map(n => [...n.querySelectorAll('p')].map(p => p.textContent).join('\n')) : [],
      groups: groupRows.map(n => ({ guia: n.children[1].textContent, money: [...n.children].slice(8, 13).map(c => c.textContent),
        decision: n.querySelector('[data-status-decisao]')?.innerText, operational: n.lastElementChild.textContent })),
      decisions: [...document.querySelectorAll('[data-decisao-registrada]')].map(n => ({ text: n.innerText, badge: n.querySelector('[data-slot=badge]')?.textContent || n.querySelector('span')?.textContent })),
      visual: [...document.querySelectorAll('[data-detalhe-id]')].map(n => {
        const value = n.querySelector('[data-valor-recurso-exibicao]'), accept = n.querySelector('[data-aceite-origem]') || value?.nextElementSibling;
        const badge = accept?.querySelector('[data-slot=badge]');
        const props = el => el?.[Object.keys(el).find(k => k.startsWith('__reactProps$'))];
        return { id: Number(n.dataset.detalheId), value: value?.textContent, valueEditor: !!value?.querySelector('input'),
          valueClickable: !!props(value?.querySelector('span'))?.onClick,
          origin: accept?.getAttribute('data-aceite-origem'), acceptText: accept?.textContent,
          badge: badge?.textContent?.trim(), destructive: badge?.className.includes('bg-destructive'),
          badgeClickable: !!props(badge)?.onClick, badgeTabIndex: badge?.getAttribute('tabindex'),
          acceptButton: [...(accept?.querySelectorAll('button') || [])].some(b => b.textContent?.trim() === 'Aceitar'),
          revertButton: [...(accept?.querySelectorAll('button') || [])].some(b => b.textContent?.includes('Voltar p/ recurso')),
          justification: n.lastElementChild.textContent,
        };
      }),
      inputs: [...document.querySelectorAll('input')].map(n => ({ value: n.value, type: n.type })),
      buttons: [...document.querySelectorAll('button')].map(n => ({ text: n.textContent, disabled: n.disabled })),
    };
  },
};
window.statusDisplay = api;
fresh();

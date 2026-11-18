#!/usr/bin/env node
'use strict';
require('./network-guard.cjs');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createRequire } = require('node:module');
const ROOT = path.resolve(__dirname, '../../../..');
const req = createRequire(path.join(ROOT, 'package.json'));
const OUT = process.env.DECISION_BRIDGE_EVIDENCE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'decision-bridge-dom-'));
if (process.env.DATABASE_URL !== '') throw new Error('DATABASE_URL must be explicitly empty');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const bundle = await req('esbuild').build({ entryPoints: [path.join(__dirname, 'harness.fixture.tsx')], write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [path.join(ROOT, 'node_modules')], define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'synthetic-boundaries', setup(build) {
    build.onResolve({ filter: /^bridge:/ }, a => ({ path: path.join(ROOT, 'client/src/pages', a.path === 'bridge:analise' ? 'AnaliseGlosa.tsx' : 'RecursoGlosaDemonstrativo.tsx') }));
    build.onResolve({ filter: /^@\// }, a => {
      if (a.path === '@/lib/trpc' || a.path === '@/contexts/EstabelecimentoContext') return { path: path.join(__dirname, 'boundary.fixture.ts') };
      if (a.path === '@/_core/hooks/useAuth' || a.path === '@/components/DashboardLayout') return { path: a.path, namespace: 'stub' };
      const p = path.resolve(ROOT, 'client/src', a.path.slice(2)); return { path: p + (fs.existsSync(p + '.tsx') ? '.tsx' : '.ts') };
    });
    build.onResolve({ filter: /^@shared\// }, a => ({ path: path.join(ROOT, 'shared', a.path.slice(8) + '.ts') }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'tsx', resolveDir: ROOT, contents: a.path.includes('useAuth') ? 'export const useAuth = () => ({user: {id: 1, name: "Usuário Sintético"}});' : 'export default function Layout({children}) {return <main>{children}</main>;}' }));
  } }] });
  const { default: puppeteer } = await import(require('node:url').pathToFileURL(req.resolve('puppeteer')).href);
  const browser = await puppeteer.launch({ executablePath: process.env.DECISION_BRIDGE_CHROMIUM || '/usr/bin/chromium', headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  const evidence = { synthetic: true, source: 'current-authorized-worktree', tests: [], errors: [], warnings: [], security: {} };
  let requests = 0;
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 1800, height: 1200 });
    await page.setRequestInterception(true); page.on('request', r => { requests++; r.abort(); });
    page.on('pageerror', e => evidence.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') evidence.warnings.push(m.text()); });
    const css = fs.readFileSync(path.join(__dirname, 'product-baseline.css'), 'utf8');
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><aside style="background:#fff1b8;color:#332700;padding:12px;font-weight:bold">PRÉVIA SINTÉTICA OFFLINE — componentes reais / CSS real do build anterior PR189 — sem dados reais, sem backend, sem publicação</aside><div id="root" style="padding:20px"></div></body></html>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const pause = (ms = 180) => new Promise(r => setTimeout(r, ms));
    const api = async (m, ...args) => { await page.evaluate((m,a) => window.bridge[m](...a), m,args); await pause(); };
    const snap = () => page.evaluate(() => window.bridge.snapshot());
    const fresh = p => api('fresh', p);
    const click = async text => { await page.evaluate(t => {
      const node = [...document.querySelectorAll('button')].find(n => n.textContent.includes(t));
      if (node?.getAttribute('role') === 'tab') node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      node?.click();
    },text); await pause(); };
    const expand = async () => { await page.evaluate(() => [...document.querySelectorAll('tr')].find(n => n.textContent.includes('GUIA-SINTETICA') && !n.closest('thead'))?.click()); await pause(); };
    const noWrites = s => s.calls.length === 0;
    const test = async (name, fn) => { try { const [ok, detail] = await fn(); evidence.tests.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); } catch(e) { evidence.tests.push({ name, ok: false, error: e.message }); console.log(`FAIL ${name} ${e.message}`); } };
    await pause();
    await test('sim_readonly_rows_manual_decision_and_warning', async () => {
      await fresh(); await expand(); const s = await snap();
      const read = await page.evaluate(() => [...document.querySelectorAll('[data-decisao-registrada]')].map(n => n.innerText));
      await page.screenshot({ path: path.join(OUT, 'sim-conferencia-sintetica.png'), fullPage: true });
      return [read.length === 2 && read.some(n => n.includes('ORIENTAÇÃO SIM')) && read.some(n => n.includes('ORIENTAÇÃO MANUAL')) && s.text.includes('não identifica o lote exato') && s.text.includes('as contagens podem diferir') && !s.text.includes('ORIENTAÇÃO NÃO') && noWrites(s), { read, snapshot: s }];
    });
    await test('click_focus_orientation_zero_mutations_editor_separate', async () => {
      await page.evaluate(() => { const n = document.querySelector('[data-decisao-registrada]'); n.click(); n.focus(); }); await pause();
      await click('Gerar IA'); await click('Aceitar filtradas'); await click('Exportar Planilha'); const s = await snap();
      return [noWrites(s) && !s.inputs.some(n => n.type !== 'file' && n.value.includes('ORIENTAÇÃO')) && !s.text.includes('Clique para adicionar') && s.text.includes('Sem justificativa de recurso') && s.text.includes('DEFESA MANUAL antiga'), s];
    });
    await test('new_filter_export_bulk_ia_manual_disabled', async () => {
      const s = await snap(); const names = ['Gerar IA', 'Aceitar filtradas', 'Exportar Planilha', 'Lançar Glosa Manual'];
      return [names.every(t => s.buttons.find(b => b.text.includes(t))?.disabled) && s.text.includes('o exportador existente não aplica o filtro') && noWrites(s), s];
    });
    await test('nao_readonly_aceite_not_operational_and_old_defense', async () => {
      await api('select', 'Decisão registrada', 'aceitar'); await expand(); const s = await snap();
      const cells = await page.evaluate(() => [...document.querySelectorAll('[data-decisao-registrada]')].map(n => n.innerText));
      await page.screenshot({ path: path.join(OUT, 'nao-conferencia-sintetica.png'), fullPage: true });
      const visual = await page.evaluate(() => {
        const row = document.querySelector('[data-detalhe-id="802"]');
        const badge = row?.querySelector('[data-aceite-origem] [data-slot=badge]');
        const props = badge?.[Object.keys(badge).find(k => k.startsWith('__reactProps$'))];
        return { value: row?.querySelector('[data-valor-recurso-exibicao]')?.textContent, badge: badge?.textContent.trim(), clickable: !!props?.onClick };
      });
      // Adaptação intencional: Não marcado -> Aceita (decisão) / valor potencial 0;
      // valor e flag originais da fixture continuam inalterados, nunca persistidos.
      return [cells.length === 1 && cells[0].includes('Não recorrer (Não)') && cells[0].includes('Motivo Não sintético') && cells[0].includes('13/11/2026') && s.text.includes('Decisão da análise (Não)') && visual.value === 'R$ 0,00' && visual.badge === 'Não recorrer' && !visual.clickable && s.text.includes('DEFESA ANTIGA preservada') && s.text.includes('podem divergir') && noWrites(s), { cells, visual, snapshot: s }];
    });
    for (const [tab, name] of [['Por Item','itensGlosadosDetalhePorItemDemonstrativo'], ['Por Motivo','itensGlosadosDetalhePorMotivoDemonstrativo']]) {
      await test(`query_filter_${name}`, async () => {
        await fresh(); await click(tab);
        await page.evaluate(() => document.querySelector('tbody tr')?.click()); await pause(); const s = await snap();
        const q = s.queries.filter(q => q.name.endsWith(name) && q.enabled).at(-1);
        return [q?.input.decisaoAnalise === 'recursar' && q.input.convenioId === 11 && q.input.estabelecimentoId === 101 && s.text.includes('ORIENTAÇÃO SIM') && noWrites(s), s];
      });
    }
    await test('convenio_and_decision_reset_details_and_pagination', async () => {
      await fresh(); await click('Próxima'); await expand(); await api('capture'); await api('select','convênio','22'); const c = await snap();
      await api('fire','ia'); await api('fire','bulk'); await api('fire','export'); await api('select','Decisão registrada','aceitar'); const d = await snap();
      const q = d.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1);
      return [!c.text.includes('ORIENTAÇÃO SIM') && c.text.includes('Página 1 de 2') && !d.text.includes('ORIENTAÇÃO SIM') && q.input.decisaoAnalise === 'aceitar' && q.input.convenioId === 22 && q.input.page === 1 && noWrites(d), { c,d }];
    });
    await test('hospital_switch_stale_actions_zero_mutations', async () => {
      await fresh(); await expand(); await api('capture'); await api('hospital',202); await api('fire','ia'); await api('fire','bulk'); await api('fire','export'); const s = await snap();
      const q = s.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1);
      return [q.input.estabelecimentoId === 202 && !q.input.convenioId && !q.input.decisaoAnalise && !s.text.includes('ORIENTAÇÃO SIM') && noWrites(s),s];
    });
    for (const [key, url] of [['hospital','decisaoAnalise=recursar&hospital=202&convenio=11'],['enum','decisaoAnalise=auto_recursar&hospital=101'],['convenio','decisaoAnalise=recursar&hospital=101&convenio=-1'],['duplicate','decisaoAnalise=recursar&decisaoAnalise=aceitar&hospital=101']]) {
      await test(`invalid_url_context_${key}_fails_closed`, async () => { await fresh(`/recurso-glosa-demonstrativo?${url}`); const s = await snap(); const q = s.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1); return [s.text.includes('Contexto do acesso por decisão inválido') && !q.input.decisaoAnalise && !q.input.convenioId && q.input.estabelecimentoId === 101 && noWrites(s),s]; });
    }
    await test('legacy_empty_editor_does_not_use_orientation', async () => {
      await fresh('/recurso-glosa-demonstrativo'); await api('emptyLegacy'); await expand();
      await page.evaluate(() => [...document.querySelectorAll('span')].find(n => n.textContent.includes('Clique para adicionar'))?.click()); await pause(); const s = await snap();
      await api('capture'); await api('select','Decisão registrada','recursar'); await api('fire','blur'); const after = await snap();
      return [s.inputs.some(n => n.type !== 'file' && n.value === '') && !s.inputs.some(n => n.value.includes('ORIENTAÇÃO')) && !s.buttons.find(b => b.text.includes('Exportar Planilha'))?.disabled && !after.inputs.some(n => n.value.includes('ORIENTAÇÃO')) && noWrites(after), { s,after }];
    });
    await test('legacy_retained_edit_accept_and_ia_after_filter_cannot_write', async () => {
      await fresh('/recurso-glosa-demonstrativo'); await expand(); await api('capture'); await api('select','Decisão registrada','recursar');
      for (const k of ['editor','accept','ia','bulk','export']) await api('fire',k);
      const s = await snap(); return [noWrites(s) && !s.text.includes('Clique para adicionar') && !s.inputs.some(n => n.value.includes('DEFESA')),s];
    });
    await test('old_loading_or_error_details_never_actions', async () => {
      await fresh('/recurso-glosa-demonstrativo'); await expand(); await api('capture'); await api('status',true,false); const loading = await snap(); await api('fire','ia'); await api('fire','bulk'); await api('status',false,true); const error = await snap(); await click('Gerar IA'); await api('fire','ia'); return [loading.text.includes('Carregando...') && error.text.includes('Não foi possível carregar') && noWrites(await snap()), { loading,error }];
    });
    await test('fallback_without_individual_decision_never_fabricates', async () => {
      await fresh(); await api('fallback'); await expand(); const s = await snap(); return [s.text.includes('Sem decisão Sim/Não registrada') && !s.text.includes('Orientação da análise:') && noWrites(s),s];
    });
    const lastList = s => s.queries.filter(q => q.name === 'faturamentoUnificado.itensGlosadosDemonstrativo').at(-1);
    const headersBlocked = s => ['Exportar Planilha', 'Lançar Glosa Manual'].every(t => s.buttons.find(b => b.text.includes(t))?.disabled);
    await test('d1_url_change_same_mounted_instance_all_commits_new_scope', async () => {
      await fresh(); await click('Próxima'); await expand(); await api('capture'); const before = await snap(); await api('observe');
      await api('navigateQuery','/recurso-glosa-demonstrativo?decisaoAnalise=aceitar&hospital=101&convenio=22');
      for (const k of ['ia','bulk','export','manual','expand']) await api('fire',k);
      const after = await snap(); const q = lastList(after);
      const correct = c => c.instance === before.instance && c.list?.enabled && c.list.input.decisaoAnalise === 'aceitar' && c.list.input.convenioId === 22 && c.list.input.page === 1 && c.readonly && !c.orientation && c.buttons.every(b => b.disabled);
      const transitionQueries = after.queries.slice(before.queries.length).filter(q => q.name === 'faturamentoUnificado.itensGlosadosDemonstrativo');
      await expand(); const detail = await snap(); const guide = detail.queries.filter(q => q.name.endsWith('itensGlosadosDetalheGuiaDemonstrativo') && q.enabled).at(-1);
      return [after.instance === before.instance && after.commits.length >= 1 && after.commits.every(correct) && transitionQueries.length > 0 && transitionQueries.every(q => q.input.decisaoAnalise === 'aceitar' && q.input.convenioId === 22 && q.input.page === 1) && q.input.decisaoAnalise === 'aceitar' && guide?.input.decisaoAnalise === 'aceitar' && guide.input.convenioId === 22 && detail.text.includes('Motivo Não sintético') && noWrites(detail), { before, after, detail }];
    });
    await test('d1_cold_hospital_zero_to_valid_never_legacy_or_export', async () => {
      await api('fresh','/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11',0);
      const cold = await snap(); await click('Exportar Planilha'); await click('Lançar Glosa Manual'); await expand(); await api('capture'); await api('observe');
      await api('hospital',101); await api('fire','export'); await api('fire','manual'); const warm = await snap();
      const correct = c => c.list?.enabled && c.list.input.estabelecimentoId === 101 && c.list.input.decisaoAnalise === 'recursar' && c.list.input.convenioId === 11 && c.readonly && !c.invalidWarning && c.buttons.every(b => b.disabled);
      const reads = warm.queries.slice(cold.queries.length).filter(q => q.name === 'faturamentoUnificado.itensGlosadosDemonstrativo');
      return [cold.instance === warm.instance && !lastList(cold).enabled && cold.text.includes('Contexto do acesso por decisão inválido') && headersBlocked(cold) && headersBlocked(warm) && warm.commits.length > 0 && warm.commits.every(correct) && reads.every(q => q.input.decisaoAnalise === 'recursar' && q.input.convenioId === 11) && noWrites(warm), { cold,warm }];
    });
    for (const [name,url,hospital] of [
      ['wrong_hospital','decisaoAnalise=recursar&hospital=202&convenio=11',101],
      ['zero_hospital','decisaoAnalise=aceitar&hospital=101&convenio=22',0],
      ['duplicate_hospital','decisaoAnalise=recursar&hospital=101&hospital=101',101],
      ['duplicate_decision','decisaoAnalise=recursar&decisaoAnalise=aceitar&hospital=101',101],
      ['duplicate_convenio','decisaoAnalise=recursar&hospital=101&convenio=11&convenio=22',101],
    ]) {
      await test(`d1_invalid_uri_${name}_never_opens_actions`, async () => {
        await fresh('/recurso-glosa-demonstrativo'); await expand(); await api('capture');
        if (!hospital) await api('hospital',0);
        await api('navigateQuery',`/recurso-glosa-demonstrativo?${url}`);
        for (const k of ['editor','accept','ia','bulk','export','manual','expand']) await api('fire',k);
        await click('Exportar Planilha'); await click('Lançar Glosa Manual'); await expand();
        await api('select','Decisão registrada','legado'); await api('status',true,false); await api('status',false,false);
        const s = await snap(); const details = s.queries.filter(q => q.name.startsWith('faturamentoUnificado.itensGlosadosDetalhe')).slice(-3);
        return [s.text.includes('Contexto do acesso por decisão inválido') && s.text.includes('não libera o modo legado') && !lastList(s).enabled && headersBlocked(s) && !s.text.includes('Clique para adicionar') && !s.inputs.some(n => n.value.includes('DEFESA')) && details.every(q => !q.enabled) && noWrites(s), s];
      });
    }
    await test('d1_manual_filter_and_convenio_persist_on_same_uri', async () => {
      await fresh(); const before = await snap(); await api('select','Decisão registrada','aceitar'); await api('select','convênio','22');
      await api('multi','Competências',['2026-10']); await api('multi','Datas de pagamento',['2026-11-01']); await api('search','BUSCA-SINTETICA');
      await api('status',true,false); await api('status',false,false); await api('hospital',101); await api('navigateQuery',before.history.at(-1)); await click('Próxima'); await expand();
      const manual = await snap(); const q = lastList(manual);
      await api('select','Decisão registrada','legado'); await api('status',true,false); await api('status',false,false); const legacy = await snap();
      return [manual.instance === before.instance && q.input.decisaoAnalise === 'aceitar' && q.input.convenioId === 22 && q.input.competencias[0] === '2026-10' && q.input.datasPagto[0] === '2026-11-01' && q.input.busca === 'BUSCA-SINTETICA' && q.input.page === 2 && headersBlocked(manual) && lastList(legacy).input.convenioId === 22 && !lastList(legacy).input.decisaoAnalise && !headersBlocked(legacy) && noWrites(legacy), { before, manual, legacy }];
    });
    for (const [label,name,value] of [['Decisão registrada','decision','legado'],['convênio','convenio','11']]) {
      await test(`d1_open_dropdown_${name}_uri_change_without_remount`, async () => {
        await fresh(); const before = await snap(); await api('openSelect',label); await api('captureSelect',label,'dropdown');
        const open = await page.evaluate(() => !!document.querySelector('[role=listbox]'));
        await api('navigateQuery','/recurso-glosa-demonstrativo?decisaoAnalise=aceitar&hospital=101&convenio=22');
        await api('fire','dropdown',value); const after = await snap();
        const closed = await page.evaluate(() => !document.querySelector('[role=listbox]'));
        await api('openSelect',label); await api('select',label,value); const explicit = await snap();
        return [open && closed && after.instance === before.instance && lastList(after).input.decisaoAnalise === 'aceitar' && lastList(after).input.convenioId === 22 && headersBlocked(after) && (name === 'decision' ? !lastList(explicit).input.decisaoAnalise : lastList(explicit).input.convenioId === 11) && noWrites(explicit), { before,after,explicit }];
      });
    }
    await test('d1_explicit_hospital_change_clears_all_filters_editors_retains_guards', async () => {
      await fresh('/recurso-glosa-demonstrativo'); await api('emptyLegacy'); await api('select','convênio','22');
      await api('multi','Competências',['2026-10']); await api('multi','Datas de pagamento',['2026-11-01']); await api('search','BUSCA-SINTETICA'); await click('Próxima'); await expand();
      await page.evaluate(() => [...document.querySelectorAll('span')].find(n => n.textContent.includes('Clique para adicionar'))?.click()); await pause();
      await api('capture'); const before = await snap(); await api('observe'); await api('hospital',202);
      for (const k of ['blur','accept','ia','bulk','export','manual','expand']) await api('fire',k);
      const after = await snap(); const q = lastList(after);
      const filled = lastList(before).input;
      return [before.editors === 1 && filled.competencias[0] === '2026-10' && filled.datasPagto[0] === '2026-11-01' && filled.busca === 'BUSCA-SINTETICA' && before.instance === after.instance && q.input.estabelecimentoId === 202 && !q.input.convenioId && !q.input.decisaoAnalise && q.input.competencias.length === 0 && q.input.datasPagto.length === 0 && !q.input.busca && q.input.page === 1 && after.commits.length > 0 && after.commits.every(c => !c.editor && !c.orientation && !c.list.input.convenioId && c.list.input.page === 1 && c.list.input.competencias.length === 0 && c.list.input.datasPagto.length === 0 && !c.list.input.busca) && after.editors === 0 && noWrites(after), {before,after}];
    });
    await test('d1_retained_legacy_handlers_stay_inert_after_uri_round_trip', async () => {
      await fresh('/recurso-glosa-demonstrativo'); await expand(); await api('capture'); await api('captureSelect','Decisão registrada','oldDecision');
      await api('navigateQuery','/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11');
      await api('navigateQuery','/recurso-glosa-demonstrativo'); await expand();
      for (const k of ['editor','accept','ia','bulk','export','manual']) await api('fire',k);
      await api('fire','oldDecision','aceitar'); const s = await snap();
      return [!lastList(s).input.decisaoAnalise && !s.inputs.some(n => n.value.includes('DEFESA')) && noWrites(s),s];
    });
    const importPreview = async () => { await fresh('/analise-glosa'); await api('select','convênio análise','22'); await click('Importar decisões'); await api('upload'); await api('resolve'); };
    await test('preview_no_bridge_no_invalidations', async () => { await importPreview(); const s = await snap(); return [!s.text.includes('Abrir Recurso Demonstrativo') && !s.invalidations.length && s.calls.length === 1 && s.calls[0].payload.aplicar === false && !s.history.some(h => h.includes('decisaoAnalise')),s]; });
    await test('apply_error_no_bridge_no_invalidations', async () => { await click('Aplicar'); await api('reject'); const s = await snap(); return [!s.text.includes('Abrir Recurso Demonstrativo') && !s.invalidations.length && s.calls.length === 2 && s.text.includes('Não foi possível confirmar'),s]; });
    await test('replay_no_new_import_no_bridge_no_invalidations', async () => { await importPreview(); await click('Aplicar'); await api('resolve',{ aplicados: 0, jaAplicados: 2 }); const s = await snap(); return [!s.text.includes('Abrir Recurso Demonstrativo') && !s.invalidations.length && s.text.includes('Nenhuma nova decisão'),s]; });
    await test('confirmed_import_invalidate_open_sim_preserves_context_only_reads', async () => {
      await importPreview(); await click('Aplicar'); await api('resolve'); const confirmed = await snap(); await click('Abrir Recurso Demonstrativo'); const dest = await snap(); await expand(); const detail = await snap();
      const q = dest.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1); const link = dest.history.at(-1);
      return [confirmed.invalidations.length === 7 && confirmed.text.includes('2 decisão(ões) aplicada(s)') && confirmed.text.includes('os recortes e contagens podem diferir') && link === '/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=22' && q.input.decisaoAnalise === 'recursar' && q.input.estabelecimentoId === 101 && q.input.convenioId === 22 && detail.calls.length === 2 && detail.calls.every(c => c.endpoint === 'recursos.importarDecisoesPlanilha') && detail.text.includes('A recursar (Sim)'), { confirmed,dest,detail }];
    });
    await test('confirmed_bridge_hospital_change_clears_and_retained_link_inert', async () => {
      await importPreview(); await click('Aplicar'); await api('resolve'); await api('capture'); await api('hospital',202); await api('fire','bridge'); const s = await snap(); await api('hospital',101); const back = await snap(); return [!s.text.includes('Abrir Recurso Demonstrativo') && s.history.at(-1) === '/analise-glosa' && !back.text.includes('Abrir Recurso Demonstrativo') && s.calls.length === 2,{s,back}];
    });
    await test('late_apply_after_hospital_change_no_bridge', async () => { await importPreview(); await click('Aplicar'); await api('hospital',202); await api('resolve'); const s = await snap(); return [!s.text.includes('Abrir Recurso Demonstrativo') && !s.invalidations.length && s.calls.length === 2,s]; });
    await test('nao_remains_existing_analysis_accepted_tab', async () => {
      await fresh('/analise-glosa'); await click('Glosas Aceitas'); const s = await snap(); return [s.text.includes('Motivo Não sintético') && s.text.includes('Glosas Aceitas') && noWrites(s),s];
    });
    evidence.security = { databaseUrlEmpty: process.env.DATABASE_URL === '', guard: 'self-loaded versioned guard plus explicit outer NODE_OPTIONS', network: 'all sockets/http/dns/fetch blocked including loopback; chromium private pipe; all renderer requests aborted', attemptedRendererRequests: requests, backendImported: false };
    evidence.summary = { total: evidence.tests.length, passed: evidence.tests.filter(t => t.ok).length, failed: evidence.tests.filter(t => !t.ok).length, browserErrors: evidence.errors.length };
    fs.writeFileSync(path.join(OUT,'dom-evidence.json'),JSON.stringify(evidence,null,2)+'\n');
    console.log(`RESULT ${evidence.summary.failed || evidence.errors.length ? 'FAIL' : 'GREEN'} ${JSON.stringify(evidence.summary)} ${OUT}`);
    if (evidence.summary.failed || evidence.errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

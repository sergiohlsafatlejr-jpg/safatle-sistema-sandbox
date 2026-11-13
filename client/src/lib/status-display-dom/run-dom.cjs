#!/usr/bin/env node
'use strict';
require('../decision-bridge-dom/network-guard.cjs');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createRequire } = require('node:module');
const ROOT = path.resolve(__dirname, '../../../..');
const req = createRequire(path.join(ROOT, 'package.json'));
const OUT = process.env.STATUS_DISPLAY_EVIDENCE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'status-display-dom-'));
if (process.env.DATABASE_URL !== '') throw new Error('DATABASE_URL must be explicitly empty');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const bundle = await req('esbuild').build({ entryPoints: [path.join(__dirname, 'harness.fixture.tsx')], write: false, bundle: true,
    platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [path.join(ROOT, 'node_modules')],
    define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'status-display-boundaries', setup(build) {
      build.onResolve({ filter: /^status:recurso$/ }, () => ({ path: path.join(ROOT, 'client/src/pages/RecursoGlosaDemonstrativo.tsx') }));
      build.onResolve({ filter: /^@\// }, a => {
        if (a.path === '@/lib/trpc' || a.path === '@/contexts/EstabelecimentoContext') return { path: path.join(__dirname, 'boundary.fixture.ts') };
        if (a.path === '@/_core/hooks/useAuth') return { path: a.path, namespace: 'stub' };
        const p = path.resolve(ROOT, 'client/src', a.path.slice(2)); return { path: p + (fs.existsSync(p + '.tsx') ? '.tsx' : '.ts') };
      });
      build.onResolve({ filter: /^@shared\// }, a => ({ path: path.join(ROOT, 'shared', a.path.slice(8) + '.ts') }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'tsx', contents: 'export const useAuth = () => ({user: {id: 1, name: "Usuário FICTÍCIO"}});' }));
    } }] });
  if (bundle.outputFiles[0].text.includes('mysql2') || bundle.outputFiles[0].text.includes('DATABASE_URL')) throw new Error('Backend/database reached browser bundle');
  const { default: puppeteer } = await import(req.resolve('puppeteer'));
  const browser = await puppeteer.launch({ executablePath: process.env.STATUS_DISPLAY_CHROMIUM || '/usr/bin/chromium',
    headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  const evidence = { synthetic: true, source: 'current-authorized-worktree-page', tests: [], errors: [], warnings: [], security: {} };
  let requests = 0;
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 2200, height: 1400 });
    await page.setRequestInterception(true); page.on('request', r => { requests++; r.abort(); });
    page.on('pageerror', e => evidence.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') evidence.warnings.push(m.text()); });
    const css = fs.readFileSync(path.join(ROOT, 'client/src/lib/decision-bridge-dom/product-baseline.css'), 'utf8');
    // CSS versionado só para a prévia de teste; nenhum asset remoto.
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><aside style="background:#fff1b8;color:#332700;padding:12px;font-weight:bold">DADOS FICTÍCIOS — PRÉVIA PRIVADA OFFLINE — CSS TESTE (baseline versionado) — sem backend/banco/rede/publicação</aside><div id="root" style="padding:20px"></div></body></html>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const pause = (ms = 130) => new Promise(r => setTimeout(r, ms));
    const api = async (m, ...args) => { await page.evaluate((m,a) => window.statusDisplay[m](...a), m,args); await pause(); };
    const snap = () => page.evaluate(() => window.statusDisplay.snapshot());
    const fresh = path => api('fresh', path);
    const expand = async guia => { await page.evaluate(g => {
      const n = [...document.querySelectorAll('tbody tr')].find(n => n.children.length === 15 && n.children[1].textContent === g);
      if (!n) throw new Error(`Guia ausente ${g}`); n.click();
    }, guia); await pause(); };
    const click = async text => { await page.evaluate(t => {
      const node = [...document.querySelectorAll('button')].find(n => n.textContent.includes(t));
      if (!node) throw new Error(`Botão ausente ${t}`);
      if (node.getAttribute('role') === 'tab') node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      node.click();
    }, text); await pause(); };
    const noWrites = s => s.calls.length === 0;
    const test = async (name, fn) => { try { const [ok, detail] = await fn(); evidence.tests.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); }
      catch(e) { evidence.tests.push({ name, ok: false, error: e.message }); console.log(`FAIL ${name} ${e.message}`); } };
    const recursarURL = '/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11';
    const aceitarURL = '/recurso-glosa-demonstrativo?decisaoAnalise=aceitar&hospital=101&convenio=11';
    await pause();
    const baseline = await snap();
    await test('decision_counts_not_url_or_operational_status', async () => {
      await fresh(recursarURL); const s = await snap();
      const by = g => s.groups.find(r => r.guia === g);
      const q = s.queries.find(q => q.name.endsWith('itensGlosadosDemonstrativo'));
      return [s.groups.length === 6 && q.input.decisaoAnalise === 'recursar' &&
        by('GUIA-SIM').decision === 'A recursar (Sim)' && by('GUIA-SIM').operational === 'Pendente' &&
        by('GUIA-NAO').decision === 'Glosa aceita (Não)' && by('GUIA-NAO').operational === 'Iniciado' &&
        by('GUIA-MISTA').decision.includes('Decisões mistas/parciais') && by('GUIA-MISTA').decision.includes('Sim: 1 · Não: 1 · Sem decisão: 1') && by('GUIA-MISTA').operational === 'Finalizado' &&
        by('GUIA-PARCIAL').decision.includes('Decisões mistas/parciais') && by('GUIA-PARCIAL').decision.includes('Não: 0') &&
        by('GUIA-SEM').decision === 'Sem decisão Sim/Não registrada' &&
        by('GUIA-INDISPONIVEL').decision.includes('Contagens de decisão não disponíveis.') &&
        s.text.includes('Andamento operacional') && s.text.includes('não altera aceite operacional, valores ou andamento') && noWrites(s), s];
    });
    await test('sim_badges_saved_and_operational_divergence_preserved', async () => {
      await expand('GUIA-SIM'); const s = await snap();
      return [s.decisions.length === 2 && s.decisions.every(d => d.badge === 'A recursar (Sim)') &&
        s.text.includes('Aceita (operacional)') && s.text.includes('Não marcado') && s.text.includes('Aceite Auto FICTÍCIO') &&
        s.text.includes('JUSTIFICATIVA FICTÍCIA PRESERVADA') && s.text.includes('podem divergir') && noWrites(s), s];
    });
    await test('click_decision_and_open_details_zero_mutations', async () => {
      await page.evaluate(() => document.querySelectorAll('[data-decisao-registrada]').forEach(n => { n.click(); n.querySelector('span')?.click(); }));
      await click('Gerar IA'); await click('Aceitar filtradas');
      await expand('GUIA-SIM'); await expand('GUIA-SIM'); const s = await snap();
      return [noWrites(s) && s.decisions.length === 2 && ['Gerar IA','Aceitar filtradas'].every(t => s.buttons.find(b => b.text.includes(t))?.disabled), s];
    });
    await test('nao_badge_does_not_accept_operational_or_overwrite_defense', async () => {
      await fresh(aceitarURL); await expand('GUIA-NAO'); const s = await snap();
      return [s.decisions.length === 1 && s.decisions[0].badge === 'Glosa aceita (Não)' &&
        s.text.includes('Não marcado') && s.text.includes('MOTIVO NÃO FICTÍCIO') && s.text.includes('JUSTIFICATIVA FICTÍCIA PRESERVADA') &&
        s.text.includes('R$ 75,00') && s.groups.find(g => g.guia === 'GUIA-SIM').decision === 'A recursar (Sim)' && noWrites(s), s];
    });
    await test('mixed_partial_and_null_other_individual_decisions', async () => {
      await fresh(); await expand('GUIA-MISTA'); const mixed = await snap();
      await expand('GUIA-PARCIAL'); const partial = await snap();
      await expand('GUIA-SEM'); const empty = await snap();
      await expand('GUIA-INDISPONIVEL'); const missing = await snap();
      return [mixed.decisions.map(d => d.badge).join('|') === 'A recursar (Sim)|Glosa aceita (Não)|Sem decisão Sim/Não registrada' &&
        partial.decisions.map(d => d.badge).join('|') === 'A recursar (Sim)|Sem decisão Sim/Não registrada' &&
        empty.decisions.length === 2 && empty.decisions.every(d => d.badge === 'Sem decisão Sim/Não registrada' && !d.text.includes('Orientação da análise:')) &&
        missing.decisions[0].badge === 'Sem decisão Sim/Não registrada' && noWrites(missing), { mixed, partial, empty, missing }];
    });
    await test('legacy_open_and_badge_click_preserve_operational_buttons', async () => {
      await fresh(); await expand('GUIA-SIM');
      await page.evaluate(() => document.querySelector('[data-decisao-registrada] span')?.click()); await pause();
      const s = await snap();
      return [noWrites(s) && s.buttons.some(b => b.text.trim() === 'Aceitar' && !b.disabled) &&
        s.buttons.some(b => b.text.includes('Gerar IA') && !b.disabled) && s.buttons.some(b => b.text.includes('Aceitar filtradas') && !b.disabled), s];
    });
    for (const tab of ['Por Item', 'Por Motivo']) await test(`details_badges_${tab.replaceAll(' ', '_')}`, async () => {
      await fresh(recursarURL); await click(tab);
      await page.evaluate(() => document.querySelector('[role=tabpanel][data-state=active] tbody tr').click()); await pause(); const s = await snap();
      return [s.decisions.length === 11 && s.decisions.some(d => d.badge === 'A recursar (Sim)') && s.decisions.some(d => d.badge === 'Glosa aceita (Não)') &&
        s.decisions.some(d => d.badge === 'Sem decisão Sim/Não registrada') && s.text.includes('Aceite operacional') && noWrites(s), s];
    });
    await test('hospital_switch_late_details_no_leak', async () => {
      await fresh(); await api('delay'); await expand('GUIA-SIM'); const before = await snap(); await api('observe');
      await api('hospital',202); await api('resolveLate'); const after = await snap(); await expand('GUIA-NOVO-HOSPITAL'); const newDetail = await snap();
      const q = after.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1);
      return [before.pending === 1 && before.text.includes('Carregando detalhes') && before.instance === after.instance &&
        q.input.estabelecimentoId === 202 && !q.input.convenioId && !q.input.decisaoAnalise &&
        after.commits.length > 0 && after.commits.every(c => !c.text.includes('ITEM FICTÍCIO SIM') && !c.text.includes('GUIA-SIM')) &&
        !after.text.includes('ITEM FICTÍCIO SIM') && newDetail.decisions[0].badge === 'Glosa aceita (Não)' && newDetail.text.includes('ITEM FICTÍCIO NOVO ESCOPO') && noWrites(newDetail), { before, after, newDetail }];
    });
    await test('same_hospital_scope_switch_late_details_no_leak', async () => {
      await fresh(recursarURL); await api('delay'); await expand('GUIA-SIM'); const before = await snap(); await api('observe');
      await api('navigate','/recurso-glosa-demonstrativo?decisaoAnalise=aceitar&hospital=101&convenio=22');
      await api('resolveLate'); const after = await snap(); await expand('GUIA-NOVO-HOSPITAL'); const detail = await snap();
      const q = after.queries.filter(q => q.name.endsWith('itensGlosadosDemonstrativo')).at(-1);
      return [before.pending === 1 && before.instance === after.instance && q.input.estabelecimentoId === 101 && q.input.convenioId === 22 && q.input.decisaoAnalise === 'aceitar' &&
        after.commits.every(c => !c.text.includes('ITEM FICTÍCIO SIM')) && !detail.text.includes('ITEM FICTÍCIO SIM') && detail.decisions[0].badge === 'Glosa aceita (Não)' && noWrites(detail), { before, after, detail }];
    });
    await test('totals_and_raw_flags_preserved', async () => {
      await fresh(); const s = await snap(); await expand('GUIA-NAO'); const detail = await snap();
      return [s.raw === baseline.raw && detail.raw === baseline.raw && JSON.stringify(s.kpis) === JSON.stringify(baseline.kpis) &&
        JSON.stringify(s.groups.map(g => g.money)) === JSON.stringify(baseline.groups.map(g => g.money)) &&
        s.kpis.join('|') === 'Glosa Inicial\nR$ 800,00|Recurso\nR$ 250,00|Refaturamento\nR$ 0,00|Aceite\nR$ 120,00|Não trabalhado\nR$ 430,00|Rec. Recebido\nR$ 0,00|Saldo aberto\nR$ 430,00' &&
        s.groups.every(g => g.money.join('|') === 'R$ 240,00|R$ 40,00|R$ 200,00|R$ 75,00|R$ 25,00') && noWrites(detail), { before: baseline, after: detail }];
    });
    await fresh(); await expand('GUIA-MISTA');
    await page.screenshot({ path: path.join(OUT, 'previa-status-ficticios.png'), fullPage: true });
    evidence.security = { databaseUrlEmpty: true, guard: 'versioned all-network guard plus explicit outer guard when run in validation',
      chromium: 'local headless private pipe; DNS disabled; renderer requests aborted', attemptedRendererRequests: requests,
      backendStarted: false, browserShared: false, realData: false };
    evidence.summary = { total: evidence.tests.length, passed: evidence.tests.filter(t => t.ok).length, failed: evidence.tests.filter(t => !t.ok).length, browserErrors: evidence.errors.length };
    fs.writeFileSync(path.join(OUT, 'dom-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(`RESULT ${evidence.summary.failed || evidence.errors.length ? 'FAIL' : 'GREEN'} ${JSON.stringify(evidence.summary)} ${OUT}`);
    if (evidence.summary.failed || evidence.errors.length) process.exitCode = 1;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

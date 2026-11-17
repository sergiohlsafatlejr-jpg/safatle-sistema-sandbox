#!/usr/bin/env node
'use strict';
require('../decision-bridge-dom/network-guard.cjs');
const fs = require('node:fs'), path = require('node:path');
const { createRequire } = require('node:module');
const ROOT = path.resolve(__dirname, '../../../..');
const req = createRequire(path.join(ROOT, 'package.json'));
const OUT = process.env.PR194_EVIDENCE_DIR;
const PRIVATE = process.env.PR194_PRIVATE_DIR;
if (!OUT || !PRIVATE || process.env.DATABASE_URL !== '') throw new Error('Explicit offline evidence paths and empty database required');
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(PRIVATE, { recursive: true });
(async () => {
  const bundle = await req('esbuild').build({ entryPoints: [path.join(__dirname, 'harness.fixture.tsx')], write: false, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', nodePaths: [path.join(ROOT, 'node_modules')], define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'synthetic-boundaries', setup(build) {
    build.onResolve({ filter: /^bridge:/ }, a => ({ path: path.join(ROOT, 'client/src/pages', a.path === 'bridge:analise' ? 'AnaliseGlosa.tsx' : 'RecursoGlosaDemonstrativo.tsx') }));
    build.onResolve({ filter: /^@\// }, a => {
      if (['@/lib/trpc', '@/contexts/EstabelecimentoContext', '@/_core/hooks/useAuth'].includes(a.path)) return { path: path.join(__dirname, 'boundary.fixture.ts') };
      if (a.path === '@/components/DashboardLayout') return { path: a.path, namespace: 'stub' };
      const p = path.resolve(ROOT, 'client/src', a.path.slice(2)); return { path: p + (fs.existsSync(p + '.tsx') ? '.tsx' : '.ts') };
    });
    build.onResolve({ filter: /^@shared\// }, a => ({ path: path.join(ROOT, 'shared', a.path.slice(8) + '.ts') }));
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'tsx', resolveDir: ROOT, contents: 'export default function Layout({children}) {return <main>{children}</main>;}' }));
  } }] });
  const { default: puppeteer } = await import(require('node:url').pathToFileURL(req.resolve('puppeteer')).href);
  const browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, pipe: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  const evidence = { synthetic: true, tests: [], errors: [], warnings: [] }; let requests = 0;
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 1800, height: 1200 });
    await page.setRequestInterception(true); page.on('request', r => { requests++; r.abort(); });
    page.on('pageerror', e => evidence.errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') evidence.warnings.push(m.text()); });
    const css = fs.readFileSync(path.join(__dirname, '../decision-bridge-dom/product-baseline.css'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><aside style="background:#fff1b8;color:#332700;padding:12px;font-weight:bold">PR194 — PRÉVIA PRIVADA SINTÉTICA OFFLINE — página/diálogo reais; CSS de baseline anterior; sem backend, dados reais ou publicação</aside><div id="root" style="padding:20px"></div></body></html>`;
    await page.setContent(html); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const pause = (ms = 320) => new Promise(r => setTimeout(r, ms));
    const api = async (m, ...a) => { await page.evaluate((m,a) => window.bridge[m](...a),m,a); await pause(); };
    const snap = () => page.evaluate(() => window.bridge.snapshot());
    const fresh = () => api('fresh', '/recurso-glosa-demonstrativo');
    const click = async text => { await page.evaluate(t => { const n = [...document.querySelectorAll('button')].find(n => n.textContent.includes(t)); n?.click(); },text); await pause(); };
    const expand = async () => { await page.evaluate(() => [...document.querySelectorAll('tbody tr')].find(n => n.textContent.includes('GUIA-SINTETICA'))?.click()); await pause(); };
    const list = s => s.queries.filter(q => q.name === 'faturamentoUnificado.itensGlosadosDemonstrativo').at(-1);
    const kpi = () => page.evaluate(() => [...document.querySelectorAll('[aria-label^="Filtrar"]')].map(n => ({ label: n.getAttribute('aria-label'), text: n.textContent, pressed: n.getAttribute('aria-pressed') })));
    const test = async (name, fn) => { try { const [ok, detail] = await fn(); evidence.tests.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); } catch(e) { evidence.tests.push({ name, ok: false, error: e.message }); console.log(`FAIL ${name}: ${e.message}`); } };
    await pause();
    await test('new_decision_kpis_preserve_scope_and_reset_details_page', async () => {
      await fresh(); const before = await kpi(); await click('Próxima'); await expand(); await api('capture');
      await page.click('[aria-label="Filtrar Aceite"]'); await pause(); const s = await snap(); const after = await kpi();
      await api('fire', 'ia'); await api('fire', 'bulk'); await api('fire','export');
      await page.screenshot({ path: path.join(OUT,'demonstrativo-filtro-aceitas.png'), fullPage: true });
      return [list(s).input.decisao === 'aceita' && list(s).input.page === 1 && !s.text.includes('Itens glosados da guia') && JSON.stringify(before.map(x=>x.text)) === JSON.stringify(after.map(x=>x.text)) && (await snap()).calls.length === 0, {before,after,s}];
    });
    await test('select_pending_recursar_all_and_kpi_toggle', async () => {
      for (const decisao of ['pendente','recursar','todos']) { await api('select','Decisão operacional',decisao); if (list(await snap()).input.decisao !== decisao) return [false,await snap()]; }
      await page.click('[aria-label="Filtrar Recurso"]'); await pause(); const first=list(await snap()); await page.click('[aria-label="Filtrar Recurso"]'); await pause(); const second=list(await snap());
      return [first.input.decisao === 'recursar' && second.input.decisao === 'todos' && (await snap()).calls.length === 0,{first,second}];
    });
    await test('export_operational_carries_new_decision_and_hospital_scope', async () => {
      await fresh(); await api('select','convênio','11'); await api('select','Decisão operacional','aceita'); await click('Exportar Planilha'); const s=await snap();
      const call=s.calls.at(-1); return [call?.endpoint === 'faturamentoUnificado.exportarPlanilhaRecursoDemonstrativo' && call.payload.decisao === 'aceita' && call.payload.estabelecimentoId === 101 && call.payload.convenioId === 11,{call}];
    });
    await test('sim_link_stays_readonly_import_export_kpis_blocked', async () => {
      await api('fresh','/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11'); await click('Importar decisões (Excel)'); await click('Exportar Planilha'); await page.evaluate(() => document.querySelector('[aria-label="Filtrar Aceite"]').click()); await pause(); await expand(); const s=await snap();
      return [s.calls.length === 0 && !documentFalse(s) && s.text.includes('Conferência somente leitura') && s.text.includes('ORIENTAÇÃO SIM') && list(s).input.decisaoAnalise === 'recursar' && !list(s).input.decisao,{s}];
    });
    function documentFalse(s) { return s.text.includes('Importar decisões de recurso (Excel)'); }
    await test('nao_accepted_zero_and_old_defense_do_not_regress', async () => {
      await api('fresh','/recurso-glosa-demonstrativo?decisaoAnalise=aceitar&hospital=101&convenio=11'); await expand();
      const visual=await page.evaluate(() => { const row=document.querySelector('[data-detalhe-id="802"]'); return { value: row?.querySelector('[data-valor-recurso-exibicao]')?.textContent, text:row?.textContent }; });
      return [visual.value === 'R$ 0,00' && visual.text.includes('DEFESA ANTIGA preservada') && visual.text.includes('Motivo Não sintético') && (await snap()).calls.length === 0,visual];
    });
    await test('direct_import_real_dialog_preview_only_scopes_hospital_convenio', async () => {
      await fresh(); await api('select','convênio','11'); await api('multi','Competências',['2026-10']); await click('Importar decisões (Excel)'); await api('upload'); const pending=await snap();
      const call=pending.calls.at(-1); await api('resolve'); const ready=await snap();
      await page.screenshot({path:path.join(OUT,'importacao-previa-ficticia.png'),fullPage:true});
      fs.writeFileSync(path.join(OUT,'PREVIA-PRIVADA-OFFLINE.html'), html.replace('<div id="root" style="padding:20px"></div>',`<div id="root" style="padding:20px"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script>`));
      return [call.endpoint==='recursos.importarDecisoesPlanilha' && call.payload.aplicar===false && call.payload.estabelecimentoId===101 && call.payload.convenioId===11 && !('competencias' in call.payload) && ready.text.includes('Isso não preenche a defesa') && ready.text.includes('os demais filtros da página não são herdados') && !ready.buttons.find(b=>b.text.includes('Aplicar 2'))?.disabled,{call,ready}];
    });
    await test('successful_apply_invalidates_all_domains_only_after_confirmation', async () => {
      const before=await snap(); if(before.invalidations.length) return [false,before]; await click('Aplicar 2'); const sent=await snap();
      await api('resolve'); const s=await snap();
      return [sent.calls.at(-1).payload.aplicar && sent.calls.at(-1).payload.planoPrevio==='opaque-synthetic-bridge' && ['glosa','faturamentoUnificado','recursos','contratosConvenios'].every(n=>s.invalidations.includes(n)) && !s.text.includes('Importar decisões de recurso (Excel)'),{sent,s}];
    });
    await test('replay_zero_apply_never_success_or_cache_invalidation', async () => {
      await fresh(); await click('Importar decisões (Excel)'); await api('upload'); await api('resolve'); await click('Aplicar 2'); await api('resolve',{aplicados:0,jaAplicados:2}); const s=await snap();
      return [s.invalidations.length===0 && s.text.includes('Nenhuma nova decisão foi importada') && s.calls.length===2,s];
    });
    for (const kind of ['hospital','user','convenio','decisao']) {
      await test(`stale_preview_and_retained_handlers_${kind}_cannot_apply_or_invalidate`,async()=>{
        await fresh(); await click('Importar decisões (Excel)'); await api('upload'); await api('resolve'); await api('captureImport'); const count=(await snap()).calls.length;
        if(kind==='hospital') await api('hospital',202);
        if(kind==='user') await api('user',2);
        if(kind==='convenio') await api('select','convênio','22');
        if(kind==='decisao') await api('select','Decisão operacional','aceita');
        await api('fire','apply'); await api('fireImported'); const s=await snap();
        return [s.calls.length===count && s.invalidations.length===0 && !s.text.includes('Importar decisões de recurso (Excel)'),s];
      });
    }
    await test('cancel_during_apply_truthful_warning_late_response_no_cache',async()=>{
      await fresh(); await click('Importar decisões (Excel)'); await api('upload'); await api('resolve'); await click('Aplicar 2'); const sent=await snap();
      await click('Cancelar'); await api('resolve'); const s=await snap();
      return [sent.text.includes('não interrompe nem desfaz') && s.invalidations.length===0 && !s.text.includes('Importar decisões de recurso (Excel)') && s.calls.length===2,{sent,s}];
    });
    await test('late_preview_after_cancel_and_reopen_no_apply',async()=>{
      await fresh(); await click('Importar decisões (Excel)'); await api('upload'); await click('Cancelar'); await click('Importar decisões (Excel)'); await api('resolve'); const s=await snap();
      return [s.calls.length===1 && s.buttons.find(b=>b.text.includes('Aplicar 0'))?.disabled && s.invalidations.length===0,s];
    });
    await test('divergent_apply_response_no_success_invalidation',async()=>{
      await fresh(); await click('Importar decisões (Excel)'); await api('upload'); await api('resolve'); await click('Aplicar 2'); await api('resolve',{aplicados:1}); const s=await snap();
      return [s.text.includes('Resposta divergente da prévia') && s.invalidations.length===0,s];
    });
    await test('composition_contract_filter_visible_ids_and_stale_response', async () => {
      await fresh(); await api('select','Decisão operacional','recursar'); await expand(); await api('capture');
      await click('Fundamentar R$'); const sent=await snap(); const call=sent.calls.at(-1);
      await api('select','Decisão operacional','aceita'); await api('fire','contract'); await api('fire','contractBulk');
      await api('resolve'); const s=await snap();
      return [call?.endpoint==='faturamentoUnificado.aplicarSugestaoContratualDemonstrativo' && call.payload.decisao==='recursar' && call.payload.estabelecimentoId===101 && call.payload.guia==='GUIA-SINTETICA' && JSON.stringify(call.payload.recebimentoIds)==='[801]' && !('valor' in call.payload) && !('classificacaoGlosa' in call.payload) && s.calls.length===1 && s.refetches.length===0 && !s.text.includes('Fundamentação contratual aplicada') && !s.text.includes('Itens glosados da guia'),{sent,s}];
    });
    await test('composition_import_confirmation_closes_contract_details_and_handlers', async () => {
      await fresh(); await expand(); await api('capture'); await click('Importar decisões (Excel)');
      await api('upload'); await api('resolve'); await click('Aplicar 2'); await api('resolve');
      await api('fire','contract'); await api('fire','contractBulk'); const s=await snap();
      return [s.calls.length===2 && s.calls.every(c=>c.endpoint==='recursos.importarDecisoesPlanilha') && !s.text.includes('Itens glosados da guia') && !s.text.includes('Fundamentar R$') && ['glosa','faturamentoUnificado','recursos','contratosConvenios'].every(n=>s.invalidations.includes(n)),s];
    });
    await test('composition_readonly_sim_keeps_contract_badge_but_blocks_actions', async () => {
      await api('fresh','/recurso-glosa-demonstrativo?decisaoAnalise=recursar&hospital=101&convenio=11');
      await expand(); await api('capture'); await api('fire','contract'); await api('fire','contractBulk'); const s=await snap();
      const contract=s.buttons.filter(b=>b.text.includes('Fundamentar R$') || b.text.includes('Aplicar fundamentação contratual'));
      return [s.text.includes('Comparativo contratual') && s.text.includes('ORIENTAÇÃO SIM') && contract.length===2 && contract.every(b=>b.disabled) && s.calls.length===0 && list(s).input.decisaoAnalise==='recursar' && !list(s).input.decisao,s];
    });
    evidence.summary={total:evidence.tests.length,passed:evidence.tests.filter(t=>t.ok).length,failed:evidence.tests.filter(t=>!t.ok).length};
    evidence.security={databaseUrlEmpty:true,backendImported:false,rendererRequestsAttempted:requests,rendererRequestsAllAborted:true,chromiumPrivatePipe:true,globalGuard:true};
    fs.writeFileSync(path.join(PRIVATE,'dom-evidence.json'),JSON.stringify(evidence,null,2)+'\n');
    fs.writeFileSync(path.join(OUT,'DOM-RESUMO.json'),JSON.stringify({synthetic:true,summary:evidence.summary,security:evidence.security,tests:evidence.tests.map(({name,ok})=>({name,ok})),pageErrors:evidence.errors.length},null,2)+'\n');
    console.log(`RESULT ${evidence.summary.failed || evidence.errors.length ? 'FAIL' : 'GREEN'} ${JSON.stringify(evidence.summary)}`);
    if(evidence.summary.failed || evidence.errors.length) process.exitCode=1;
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

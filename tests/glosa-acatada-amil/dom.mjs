import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer';
const fixtureDir = path.resolve(process.argv[2]);
const evidenceDir = path.dirname(fixtureDir);
const preview = path.join(evidenceDir, 'previa');
await mkdir(preview, { recursive: true });
const js = await readFile(path.join(fixtureDir, 'fixture.js'), 'utf8');
const css = await readFile(path.join(fixtureDir, 'fixture.css'), 'utf8');
const manifest = JSON.parse(await readFile(path.join(fixtureDir, 'manifest.json'), 'utf8'));
const evidence = { synthetic: true, mode: 'UI PAYLOAD: React/Radix/React Query e componente real; SQL/parser NÃO executados', tests: [], pageErrors: [], consoleErrors: [], requests: [], security: {}, manifest };
const browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, pipe: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--disable-default-apps', '--host-resolver-rules=MAP * ~NOTFOUND'] });
let page, mutationAttempts = 0;
const pause = (ms = 95) => new Promise(r => setTimeout(r, ms));
const test = async (name, fn) => { try { await fn(); evidence.tests.push({ name, ok: true }); console.log('PASS', name); } catch (e) { evidence.tests.push({ name, ok: false, error: e.stack }); console.log('FAIL', name, e.message); throw e; } };
const set = async over => { await page.evaluate(o => window.setFixture(o), over); await pause(); };
const text = sel => page.$eval(sel, el => el.innerText.trim());
const count = sel => page.$$eval(sel, els => els.length);
const body = () => text('body');
const kpi = () => text('[data-glosa-acatada-kpi] [data-glosa-acatada-valor]');
const row = id => `[data-detalhe-id="${id}"]`;
const detail = id => `${row(id)} [data-glosa-acatada-detalhe]`;
const exact = async (selector, label) => { await page.evaluate((sel, s) => {
  const el = [...document.querySelectorAll(sel)].find(e => e.textContent.trim() === s);
  if (!el) throw new Error(`Elemento ausente ${sel}: ${s}`);
  if (el.getAttribute('role') === 'tab') el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  el.click();
}, selector, label); await pause(); };
const expand = async (tab = 'guia', novo = false) => {
  await exact('[role=tabpanel][data-state=active] td', novo ? 'GUIA-NOVO-FICTICIO' : { guia: 'GUIA-FICTICIA-AMIL', item: 'ITEM-FICTICIO-AMIL', motivo: 'FICT-AMIL' }[tab]);
  await page.waitForSelector('[data-detalhe-id]', { timeout: 10000 });
};
const fresh = async (over = {}) => {
  if (page) { mutationAttempts += await page.evaluate(() => window.fixture?.calls.length || 0); await page.close(); }
  page = await browser.newPage();
  await page.setViewport({ width: 2200, height: 1200 });
  await page.setRequestInterception(true);
  page.on('request', r => { evidence.requests.push({ url: r.url(), method: r.method() }); r.abort(); });
  page.on('pageerror', e => evidence.pageErrors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') evidence.consoleErrors.push(m.text()); });
  await page.setOfflineMode(true);
  await page.setBypassServiceWorker(true);
  await page.setContent(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Amil sintética offline — sem backend</title><style>${css}</style></head><body><div id="root"></div></body></html>`);
  await page.addScriptTag({ content: js });
  await page.waitForSelector('[data-glosa-acatada-kpi]');
  await pause();
  if (Object.keys(over).length) await set(over);
};
const unpaid = async (id, label) => {
  assert.equal(await count(`${detail(id)} [data-glosa-acatada-badge], ${detail(id)} [data-glosa-acatada-origem], ${detail(id)} [data-glosa-acatada-data]`), 0);
  assert.ok((await text(detail(id))).includes(label), `item ${id}: ${await text(detail(id))}`);
};
const frozen = async () => assert.equal(await page.evaluate(() => window.rawRowsUnchanged()), true);
const origin80 = async () => {
  const payment = await text(detail(11));
  assert.equal(await text(`${detail(11)} > span`), 'R$ 80,00');
  assert.equal(await text(`${detail(11)} [data-glosa-acatada-badge]`), 'Recurso acatado');
  assert.equal(await text(`${detail(11)} [data-glosa-acatada-origem]`), 'Recuperação informada na orientação');
  assert.equal(await text(`${detail(11)} [data-glosa-acatada-data]`), 'Data informada na orientação: 03/02/2026');
  assert.ok(payment.includes('Pagamento parcial da glosa'));
  assert.ok(!/R\$ (100|160|20),00|comprovado|extrato|bancário|Recebimento manual/.test(payment));
};
const late = async ({ delayed = 'Details', reject = false, scope = 'hospital' } = {}) => {
  await fresh(); await set({ realQueries: true, ['delay' + delayed]: true });
  if (delayed === 'Details') {
    await page.waitForFunction(() => [...document.querySelectorAll('[role=tabpanel][data-state=active] td')].some(e => e.textContent.trim() === 'GUIA-FICTICIA-AMIL'));
    await exact('[role=tabpanel][data-state=active] td', 'GUIA-FICTICIA-AMIL');
  }
  await pause(); assert.equal(await page.evaluate(() => window.fixture.pending.length), 1);
  const next = scope === 'hospital' ? { hospital: 9 } : { search: '?hospital=7&convenio=9&decisaoAnalise=aceitar' };
  await set({ ...next, delayList: false, delayDetails: false });
  await page.waitForFunction(() => document.querySelector('[data-glosa-acatada-kpi] [data-glosa-acatada-valor]')?.textContent.trim() === 'R$ 20,00');
  await expand('guia', true);
  await page.evaluate(r => window.resolvePending(r), reject); await pause();
  assert.equal(await kpi(), 'R$ 20,00'); assert.equal(await count(row(11)), 0);
  assert.equal(await text(`${detail(91)} [data-glosa-acatada-origem]`), 'Recebimento manual registrado');
  assert.equal(await page.evaluate(s => window.fixture.commits.filter(c => s === 'hospital' ? c.hospital === 9 : c.search.includes('convenio=9')).every(c => !c.text.includes('GUIA-FICTICIA-AMIL') && !c.text.includes('Recuperação informada na orientação')), scope), true);
  await set(scope === 'hospital' ? { hospital: 7 } : { search: '' });
  await page.waitForFunction(() => document.querySelector('[data-glosa-acatada-kpi] [data-glosa-acatada-valor]')?.textContent.trim() === 'R$ 80,00');
  assert.ok(!(await body()).includes('GUIA-NOVO-FICTICIO'));
};
try {
  await fresh();
  for (const [tab, title] of [['guia', 'Por Guia/Paciente'], ['item', 'Por Item'], ['motivo', 'Por Motivo de Glosa']]) {
    await test(`amil_recuperacao80_nao100_160_20_${tab}`, async () => {
      if (tab !== 'guia') await exact('[role=tab]', title);
      assert.equal(await kpi(), 'R$ 80,00');
      const group = await text('[data-glosa-acatada-grupo]');
      assert.ok(group.includes('R$ 80,00') && group.includes('1 item(ns) pago(s)'));
      assert.equal(await count('[data-glosa-acatada-grupo] [data-glosa-acatada-badge]'), 0, 'Grupo misto não é todo pago');
      await expand(tab); assert.equal(await count('[data-detalhe-id]'), 13); await origin80();
      for (const id of [12,13,14,18]) await unpaid(id, 'Sem comprovação');
      await unpaid(15, 'Vínculo ambíguo'); await unpaid(16, 'Registro inválido');
      for (const id of [17,21,22,23]) await unpaid(id, 'Indisponível');
      for (const id of [19,20]) { await unpaid(id, 'Fontes conflitantes — fora do total'); assert.equal(await text(`${detail(id)} > span`), 'R$ 0,00'); }
      assert.equal(await text(`${row(11)} [data-valor-recurso-exibicao]`), 'R$ 0,00');
      assert.equal(await text(`${row(11)} [data-aceite-origem] [data-slot=badge]`), 'Não recorrer');
      assert.ok((await text(`${row(11)} [data-decisao-registrada]`)).includes('Não recorrer (Não)'));
      assert.equal(await page.evaluate(() => window.syntheticRows[0].glosaAceita), false);
      assert.equal(await page.evaluate(() => window.syntheticRows[0].valorGlosa), 100);
      await frozen();
    });
  }
  await test('solo_glosa100_aceite100_pagamento80_sem_residual_inventado', async () => {
    await fresh({ scenario: 'solo' }); await expand(); await origin80();
    assert.equal(await kpi(), 'R$ 80,00');
    assert.ok((await text('[aria-label="Filtrar Aceite"]')).includes('R$ 100,00'));
    assert.equal(await text('[data-saldo-classificacao]'), 'R$ 0,00');
    assert.ok((await body()).includes('não é subtraído novamente'));
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('p')].find(p => p.textContent === 'Glosa Inicial')?.parentElement.innerText.replace(/\s+/g, ' ')), 'Glosa Inicial R$ 100,00');
    assert.equal(await page.evaluate(() => window.syntheticRows[0].valorRecurso), 100);
    assert.equal(await page.evaluate(() => Object.keys(window.syntheticRows[0]).some(k => /residual|saldo/i.test(k))), false);
    assert.equal(await text(`${row(11)} td.text-red-600`), 'R$ 100,00');
  });
  await test('nota_duplicada_nao_soma_duas_vezes', async () => {
    assert.equal(await page.evaluate(() => window.syntheticRows[0].classificacaoMotivo === window.syntheticRows[0].motivoGlosa), true);
    assert.equal(await page.evaluate(() => (window.syntheticNote.match(/R\$ 80,00 recuperado/g) || []).length), 2);
    const coverage = await text('[data-cobertura-glosa-acatada]');
    for (const term of ['P3 Amil', 'somente o valor recuperado é somado', 'Acatado Total (100%) não são convertidos em pagamento', 'conta uma única vez', 'não conciliação bancária nem extrato']) assert.ok(coverage.includes(term), term);
    assert.equal(await kpi(), 'R$ 80,00'); assert.equal(await text(`${detail(11)} > span`), 'R$ 80,00');
  });
  await test('notas_sem_payload_nao_inferem_pagamento', async () => {
    await set({ scenario: 'missing' }); assert.equal(await kpi(), 'Indisponível');
    assert.equal(await count('[data-glosa-acatada-badge], [data-glosa-acatada-origem], [data-glosa-acatada-data]'), 0);
    assert.ok((await text(`${row(11)} [data-decisao-registrada]`)).includes('Recurso ACATADO pela Amil'));
    for (const id of [11,12,13,14,18]) await unpaid(id, 'Indisponível');
  });
  await test('manual_origem_sem_reinterpretar_texto', async () => {
    await set({ scenario: 'manual' }); assert.equal(await kpi(), 'R$ 80,00');
    assert.equal(await text(`${detail(11)} [data-glosa-acatada-origem]`), 'Recebimento manual registrado');
    assert.equal(await count(`${detail(11)} [data-glosa-acatada-data]`), 0);
  });
  await test('payload_antigo_sem_origem_inventada', async () => {
    await set({ scenario: 'old' }); assert.equal(await kpi(), 'R$ 80,00');
    assert.equal(await count(`${detail(11)} [data-glosa-acatada-badge]`), 1);
    assert.equal(await count('[data-glosa-acatada-origem], [data-glosa-acatada-data]'), 0);
  });
  await test('data_textual_invalida_sem_fallback_bancario', async () => {
    await set({ scenario: 'invalidDate' }); assert.equal(await count(`${detail(11)} [data-glosa-acatada-data]`), 0);
    assert.equal(await count(`${detail(11)} [data-glosa-acatada-badge]`), 1);
  });
  await test('somente_conflitos_zero_sem_soma_manual', async () => {
    await set({ scenario: 'onlyConflict' }); assert.equal(await kpi(), 'R$ 0,00');
    assert.equal(await count('[data-glosa-acatada-badge]'), 0); assert.equal(await count('[data-detalhe-id]'), 2);
    assert.ok((await text('[data-cobertura-glosa-acatada]')).includes('2 com fontes conflitantes — fora do total'));
  });
  await test('contador_malformado_invalida_resumo', async () => {
    await set({ scenario: 'malformedCounter' }); assert.equal(await kpi(), 'Indisponível');
    assert.ok(!(await text('[data-cobertura-glosa-acatada]')).includes('item(ns) com pagamento informado'));
  });
  await test('zero_confirmado_nao_indisponivel', async () => {
    await set({ scenario: 'zero' }); assert.equal(await kpi(), 'R$ 0,00'); assert.equal(await count('[data-glosa-acatada-badge]'), 0);
  });
  await test('header_recorte_integral_nao_soma_pagina', async () => {
    await fresh({ scenario: 'paged' }); await expand(); assert.equal(await kpi(), 'R$ 80,00');
    assert.ok((await text('[data-glosa-acatada-grupo]')).includes('R$ 0,00'));
    assert.equal(await count('[data-glosa-acatada-badge]'), 0);
    await page.evaluate(() => [...document.querySelectorAll('button')].find(e => e.textContent.includes('Próxima'))?.click()); await pause();
    assert.equal(await kpi(), 'R$ 80,00');
    assert.ok((await text('[data-glosa-acatada-grupo]')).includes('R$ 80,00'));
    const q = await page.evaluate(() => window.fixture.queries.filter(q => q[0] === 'itensGlosadosDemonstrativo').at(-1)[1]);
    assert.equal(q.page, 2);
    await exact('[role=tabpanel][data-state=active] td', 'GUIA-FICTICIA-AMIL-PAGA');
    await page.waitForSelector(row(11)); await origin80(); assert.equal(await kpi(), 'R$ 80,00');
  });
  await fresh(); await expand();
  for (const state of ['fetching','loading','error','placeholder','absent']) await test(`failclosed_${state}_lista_detalhe`, async () => {
    await set({ detailState: state }); assert.equal(await count('[data-detalhe-id], [data-glosa-acatada-origem], [data-glosa-acatada-badge]'), 0); assert.equal(await kpi(), 'R$ 80,00');
    await set({ detailState: 'ready' }); assert.equal(await count('[data-glosa-acatada-badge]'), 1);
    await set({ listState: state }); assert.equal(await kpi(), 'Indisponível'); assert.equal(await count('[data-glosa-acatada-grupo], [data-glosa-acatada-badge]'), 0);
    await set({ listState: 'ready' });
  });
  await test('conferencia_nao_separada_operacional_pagamento', async () => {
    await fresh({ search: '?hospital=7&convenio=8&decisaoAnalise=aceitar' }); await expand(); await origin80();
    assert.ok((await text(row(11))).includes('Não recorrer (Não)'));
    assert.equal(await page.$$eval(`${row(11)} button`, els => els.filter(e => e.textContent.includes('Voltar p/ recurso')).length), 0);
    assert.equal(await page.evaluate(() => window.syntheticRows[0].glosaAceita), false);
    assert.ok((await text(`${row(11)} [data-decisao-registrada]`)).includes('nenhuma defesa, aceite ou recurso foi alterado'));
  });
  await test('filtros_convenio_protocolo_competencia_preservam_payload', async () => {
    await fresh(); await page.type('[placeholder="Buscar guia, paciente, item..."]', 'sem pagamento'); await pause(); assert.equal(await kpi(), 'R$ 0,00');
    await page.$eval('[placeholder="Buscar guia, paciente, item..."]', el => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,''); el.dispatchEvent(new Event('input',{bubbles:true})); }); await pause();
    assert.equal(await kpi(), 'R$ 80,00');
    await page.type('[aria-label="Protocolo do demonstrativo"]', '000001'); await pause();
    const q = await page.evaluate(() => window.fixture.queries.filter(q => q[0] === 'itensGlosadosDemonstrativo').at(-1)[1]);
    assert.equal(q.protocolo, '000001'); assert.equal(q.estabelecimentoId, 7);
    await set({ search: '?hospital=7&convenio=9&decisaoAnalise=aceitar' }); assert.equal(await kpi(), 'R$ 20,00');
    await fresh(); await page.click('[role=combobox][aria-label="Competências"]'); await pause();
    await exact('[role=option]', '2026-02 (13)'); await page.keyboard.press('Escape'); await pause();
    let filtered = await page.evaluate(() => window.fixture.queries.filter(q => q[0] === 'itensGlosadosDemonstrativo').at(-1)[1]);
    assert.deepEqual(filtered.competencias, ['2026-02']); assert.equal(await kpi(), 'R$ 80,00');
    await page.click('[role=combobox][aria-label="Datas de pagamento"]'); await pause();
    await exact('[role=option]', '03/02/2026 (13)'); await page.keyboard.press('Escape'); await pause();
    filtered = await page.evaluate(() => window.fixture.queries.filter(q => q[0] === 'itensGlosadosDemonstrativo').at(-1)[1]);
    assert.deepEqual(filtered.datasPagto, ['2026-02-03']); assert.deepEqual(filtered.competencias, ['2026-02']); assert.equal(await kpi(), 'R$ 80,00');
  });
  await test('troca_hospital_lista_tardia_cache', () => late({ delayed: 'List' }));
  await test('troca_hospital_detalhe_tardio_cache', () => late());
  await test('erro_tardio_hospital_failclosed', () => late({ reject: true }));
  await test('recorte_mesmo_hospital_resposta_tardia', () => late({ scope: 'convenio' }));
  await test('escopo_hospital_ausente_ou_url_invalido', async () => {
    await fresh(); await expand(); await set({ hospital: 0 }); assert.equal(await kpi(), 'Indisponível'); assert.equal(await count('[data-glosa-acatada-badge]'), 0);
    await set({ hospital: 7, search: '?hospital=9&convenio=8&decisaoAnalise=aceitar' }); assert.equal(await kpi(), 'Indisponível'); assert.equal(await count('[data-detalhe-id]'), 0);
  });
  await test('clique_badge_financeiro_nao_muda_decisao_ou_mutacao', async () => {
    await fresh(); await expand(); await page.click(`${detail(11)} [data-glosa-acatada-badge]`); await pause();
    assert.equal(await page.evaluate(() => window.fixture.calls.length), 0); await origin80(); await frozen();
  });
  await test('previa_desktop_real_css_projeto_sintetica', async () => {
    await fresh({ scenario: 'solo' }); await expand(); await origin80();
    assert.ok((await body()).includes('DADOS INTEIRAMENTE FICTÍCIOS'));
    await page.screenshot({ path: path.join(preview,'desktop-amil-ficticia.png'), fullPage: true });
    await (await page.$('[data-glosa-acatada-kpi]')).screenshot({ path: path.join(preview,'cabecalho-pagamento80-ficticio.png') });
    await (await page.$(detail(11))).screenshot({ path: path.join(preview,'item-recuperacao80-ficticio.png') });
  });
  await test('previa_mobile_sintetica_sem_inferencia', async () => {
    await page.setViewport({ width: 390, height: 844 }); await pause();
    assert.equal(await kpi(), 'R$ 80,00');
    assert.ok((await (await page.$('[data-glosa-acatada-kpi]')).boundingBox()).width <= 390);
    await page.screenshot({ path: path.join(preview,'mobile-amil-ficticia.png'), fullPage: true });
  });
  await test('zero_mutations_rede_erros_raw_preservado', async () => {
    await frozen(); assert.equal(mutationAttempts + await page.evaluate(() => window.fixture.calls.length), 0);
    assert.deepEqual(evidence.pageErrors, []); assert.deepEqual(evidence.consoleErrors, []); assert.deepEqual(evidence.requests, []);
  });
} catch (e) { process.exitCode = 1; }
finally {
  if (page) { mutationAttempts += await page.evaluate(() => window.fixture?.calls.length || 0).catch(() => 0); }
  await browser.close();
  const chromium = execFileSync('/usr/bin/chromium', ['--version'], { encoding: 'utf8' }).trim();
  const sha = async p => createHash('sha256').update(await readFile(p)).digest('hex');
  evidence.security = { databaseUrlEmpty: true, backendStarted: false, mutations: mutationAttempts, realData: false, chromium, chromiumBinarySha256: await sha('/usr/lib/chromium/chromium'), guardSha256: await sha('/home/ubuntu/reports/issue168/network-guard.cjs'), nodeGuard: 'network-guard.cjs', browserTransport: 'private pipe; renderer offline + all requests aborted; DNS disabled', productModified: false };
  evidence.summary = { total: evidence.tests.length, passed: evidence.tests.filter(t => t.ok).length, failed: evidence.tests.filter(t => !t.ok).length };
  await writeFile(path.join(evidenceDir,'dom-amil-results.json'), JSON.stringify(evidence,null,2)+'\n');
  console.log(`RESULT ${process.exitCode ? 'FAIL' : 'GREEN'}: ${evidence.summary.passed} verificações DOM Amil`);
  assert.equal(evidence.summary.total, 29, 'Gate deve executar exatamente 29 casos');
}

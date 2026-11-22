#!/usr/bin/env node
'use strict';
const guard = require('node:path').join(__dirname, 'network-guard.cjs');
require(guard);
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const req = createRequire(path.join(root, 'package.json'));
const cache = process.env.RECURSAR_REPLICAR_DOM_CACHE_DIR;
const evidence = process.env.RECURSAR_REPLICAR_DOM_EVIDENCE_DIR;
for (const [name, dir] of Object.entries({ cache, evidence })) {
  if (!dir || !path.isAbsolute(dir)) throw new Error(`${name}: informe diretório privado absoluto explícito`);
  if (dir === root || dir.startsWith(root + '/')) throw new Error('Caches/evidências não podem estar no repositório');
  fs.mkdirSync(dir, { recursive: true });
}
assert.equal(process.env.DATABASE_URL, '', 'DATABASE_URL deve estar explicitamente vazio');
assert.equal(process.env.APP_DATABASE_URL, '', 'APP_DATABASE_URL deve estar explicitamente vazio');
const results = [], errors = [], externalRequests = [];
let browser, page;
const pass = (name, detail = {}) => { results.push({ name, status: 'pass', ...detail }); console.log('PASS', name); };
const test = async (name, fn) => {
  try { const detail = await fn(); pass(name, detail || {}); }
  catch (error) {
    results.push({ name, status: 'fail', message: error.message });
    console.error('FAIL', name, error.stack || error);
    if (page && !page.isClosed()) {
      fs.writeFileSync(path.join(evidence, name.replace(/[^a-z0-9_-]/gi, '_') + '.html.txt'), await page.content().catch(() => ''));
      fs.writeFileSync(path.join(evidence, name.replace(/[^a-z0-9_-]/gi, '_') + '.state.json'), JSON.stringify(await page.evaluate(() => ({ state: window.domProbe?.state, calls: window.fixture?.calls, toasts: window.fixture?.toasts })).catch(() => null), null, 2) + '\n');
    }
  }
};
const delay = () => new Promise(resolve => setTimeout(resolve, 110));
const state = () => page.evaluate(() => domProbe.state);
const calls = () => page.evaluate(() => fixture.calls);
const set = async over => { await page.evaluate(over => setFixture(over), over); await delay(); };
const clickSelector = async selector => { const el = await page.$(selector); assert.ok(el, selector); await el.click(); await el.dispose(); await delay(); };
const clickText = async (text, selector = 'button') => {
  const handle = await page.evaluateHandle(({ text, selector }) => [...document.querySelectorAll(selector)].find(el => el.textContent.trim() === text), { text, selector });
  const el = handle.asElement(); assert.ok(el, `Controle real ausente: ${text}`); await el.click(); await handle.dispose(); await delay();
};
const disabled = text => page.evaluate(text => { const el = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!el) throw new Error('Botão ausente: ' + text); return el.disabled; }, text);
const select = id => clickSelector(`[data-detalhe-id="${id}"] [role="checkbox"]`);
const selectIds = async ids => {
  await page.evaluate(ids => { for (const id of ids) { const el = document.querySelector(`[data-detalhe-id="${id}"] [role="checkbox"]`); if (!el) throw new Error('Checkbox ausente: ' + id); el.click(); } }, ids); await delay();
};
const selectAll = () => clickSelector('[role="checkbox"][aria-label="Selecionar todos os itens visíveis"]');
const fill = async (selector, text) => { await clickSelector(selector); await page.keyboard.down('Control'); await page.keyboard.press('A'); await page.keyboard.up('Control'); await page.keyboard.type(text); await delay(); };
const choose = async (label, text) => { await clickSelector(`[role="combobox"][aria-label="${label}"]`); await clickText(text, '[role="option"]'); };
const group = { guia: 'GUIA-FICTICIA-DOM', item: 'ITEM-FICTICIO-DOM', motivo: 'FICT-DOM-1701' };
const tabName = { guia: 'Por Guia/Paciente', item: 'Por Item', motivo: 'Por Motivo de Glosa' };
const expand = async (tab = 'guia') => {
  await clickText(group[tab], 'td');
  await page.waitForSelector('[data-detalhe-id]'); await delay();
};
const fresh = async (scenario = 'pending', tab = 'guia', protocol = '') => {
  await page.goto('http://recursar-replicar.fixture.invalid/index.html');
  await page.waitForFunction(() => typeof window.setFixture === 'function' && !!window.domProbe);
  await set({ scenario });
  if (protocol) await fill('input[aria-label="Protocolo do demonstrativo"]', protocol);
  if (tab !== 'guia') await clickText(tabName[tab]);
  await expand(tab);
};
const openRecursar = async () => { const s = await state(); await clickText(`Recursar marcados (${s.recursaveis.length})`); await page.waitForSelector('[role="dialog"]'); };
const openReplicar = async () => { const s = await state(); await clickText(`Replicar justificativa (${s.selectedIds.length})`); await page.waitForSelector('[role="dialog"]'); };
const source = async (id = 900300) => choose('Fonte da justificativa salva', `Recebimento ${id} · Operadora 8`);
const confirmReplicar = async () => { const s = await state(); await clickText(`Confirmar replicar justificativa (${s.previaReplicacao.destinosIds.length})`); };
const resolve = async outcome => { await page.evaluate(outcome => resolveMutation(outcome || 'success'), outcome); await delay(); await delay(); };
const captureOld = async kind => { await page.evaluate(kind => { window.oldConfirm = kind === 'recursar' ? domProbe.confirmarRecursar : domProbe.confirmarReplicarJustificativa; window.oldSource = domProbe.escolherFonteReplicar; }, kind); };
const invokeOld = async () => { await page.evaluate(() => { oldConfirm(); oldSource('900351'); }); await delay(); };
const originInvalidated = async input => {
  const actual = await page.evaluate(() => fixture.invalidations);
  const scope = { estabelecimentoId: input.estabelecimentoId, ...(input.convenioId !== undefined ? { convenioId: input.convenioId } : {}) };
  const names = ['itensGlosadosDemonstrativo', 'itensGlosadosDetalheGuiaDemonstrativo', 'itensGlosadosDetalhePorItemDemonstrativo', 'itensGlosadosDetalhePorMotivoDemonstrativo'];
  assert.equal(actual.length, 4, `Exatamente quatro invalidações da origem, uma por cache: ${JSON.stringify(actual)}`);
  assert.deepEqual(actual.map(x => x[0]).sort(), names.sort());
  assert.ok(actual.every(x => JSON.stringify(x[1]) === JSON.stringify(scope)), JSON.stringify({ actual, scope }));
  return actual;
};
const assertOnlyRpc = async name => { const c = await calls(); assert.equal(c.length, 1); assert.equal(c[0][0], name); return c[0][1]; };
const recursarRpc = 'recursarItensMarcadosDemonstrativo';
const replicarRpc = 'replicarJustificativaItensMarcadosDemonstrativo';
const pendingIds = Array.from({ length: 26 }, (_, i) => 900001 + i);
(async () => {
  const buildOutput = execFileSync(process.execPath, [path.join(__dirname, 'build.mjs'), cache], { cwd: root, encoding: 'utf8', timeout: 90000, maxBuffer: 4000000, env: { ...process.env, DATABASE_URL: '', APP_DATABASE_URL: '', NODE_OPTIONS: `--require ${guard}` } });
  console.log(buildOutput.trim());
  fs.copyFileSync(path.join(cache, 'build-metadata.json'), path.join(evidence, 'build-metadata.json'));
  const puppeteer = (await import(req.resolve('puppeteer'))).default;
  browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, pipe: true, userDataDir: path.join(cache, 'chromium-profile'), env: { HOME: cache, PATH: process.env.PATH, LANG: 'C.UTF-8', DATABASE_URL: '', APP_DATABASE_URL: '' }, args: ['--no-sandbox', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run', '--disable-default-apps', '--disable-domain-reliability', '--disable-features=MediaRouter,OptimizationHints', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setOfflineMode(true); await page.setBypassServiceWorker(true); await page.setRequestInterception(true);
  page.on('pageerror', e => errors.push(String(e)));
  const assets = Object.fromEntries(['index.html', 'fixture.js', 'fixture.css'].map(file => [file, fs.readFileSync(path.join(cache, file))]));
  page.on('request', async request => {
    const prefix = 'http://recursar-replicar.fixture.invalid/';
    if (request.url().startsWith(prefix)) {
      const file = request.url().slice(prefix.length);
      if (assets[file]) return request.respond({ status: 200, contentType: { 'index.html': 'text/html', 'fixture.js': 'text/javascript', 'fixture.css': 'text/css' }[file], body: assets[file] });
      if (file === 'favicon.ico') return request.respond({ status: 204, body: '' });
    }
    externalRequests.push(request.url()); return request.abort();
  });
  await test('isolamento_offline_pipe_e_fixture_api_atual', async () => {
    assert.equal(browser.wsEndpoint(), '', 'Chromium deve usar pipe, não websocket compartilhado');
    await fresh();
    const sample = await page.evaluate(() => { const q = domProbe.state; return { version: fixture.fixtureVersion, fontes: q.fontes, original: rawRowsUnchanged() }; });
    assert.equal(sample.version, 'recursar-replicar-dom-v1'); assert.equal(sample.original, true);
    assert.equal(fs.readFileSync(path.join(__dirname, 'harness.tsx'), 'utf8').includes('somenteLeitura: false'), false);
    return { fixture: '100% fictícia', apiFieldsAbsent: ['somenteLeitura', 'estabelecimentoId'], pipe: true };
  });
  for (const tab of ['guia', 'item', 'motivo']) {
    await test(`recursar_26_pendentes_aceito_desmarcado_${tab}`, async () => {
      await fresh('pending', tab, ' 000123 ');
      await selectAll(); await select(900099);
      const s = await state(); assert.equal(s.selectedVisible, 26); assert.deepEqual(s.selectedIds, pendingIds); assert.deepEqual(s.recursaveis, pendingIds); assert.equal(s.recursarHabilitado, true);
      assert.equal(await disabled('Recursar marcados (26)'), false);
      await openRecursar(); assert.equal((await calls()).length, 0);
      const text = await page.$eval('[role="dialog"]', el => el.textContent);
      assert.ok(text.includes('26 item(ns) elegível(is)')); assert.ok(text.includes('Não é estorno de pagamento'));
      // Dois cliques síncronos no controle real, antes de React renderizar isPending.
      await page.evaluate(() => { const b = [...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Confirmar recursar'); b.click(); b.click(); }); await delay();
      const input = await assertOnlyRpc(recursarRpc); assert.deepEqual(input.recebimentoIds, pendingIds); assert.equal(input.recebimentoIds.includes(900099), false); assert.equal(input.protocolo, ' 000123 '); assert.equal(input.estabelecimentoId, 7); assert.deepEqual(input.competencias, []); assert.deepEqual(input.datasPagto, []);
      assert.equal(input[{ guia: 'guia', item: 'item', motivo: 'codigoGlosa' }[tab]], group[tab]);
      const queries = await page.evaluate(() => fixture.queries.filter(q => q[2].enabled && q[0].startsWith('itensGlosados')));
      assert.ok(queries.some(q => q[1].protocolo === ' 000123 '));
      await resolve(); assert.deepEqual((await state()).selectedIds, []); await originInvalidated(input);
      assert.equal(await page.evaluate(() => rawRowsUnchanged()), true);
      return { selected: 26, eligible: 26, mockRpcs: 1, exactIds: pendingIds, protocol: ' 000123 ' };
    });
    await test(`replicar_fonte_explicita_texto_literal_so_marcados_${tab}`, async () => {
      await fresh('replicate', tab, ' 000123 '); await selectIds([900301, 900302]);
      await openReplicar(); assert.equal((await calls()).length, 0); assert.equal((await state()).replicarConfirmacao.fonteId, null);
      assert.equal(await disabled('Confirmar replicar justificativa (0)'), true);
      await source(); let s = await state(); assert.equal(s.previaReplicacao.justificativaEsperada, await page.evaluate(() => fixtureSaved)); assert.deepEqual(s.previaReplicacao.destinosIds, [900301, 900302]);
      assert.equal(await page.$eval('[aria-label="Prévia da justificativa salva"]', el => el.textContent), await page.evaluate(() => fixtureSaved));
      await page.evaluate(() => { const b = [...document.querySelectorAll('[role="dialog"] button')].find(b => /^Confirmar replicar justificativa/.test(b.textContent.trim())); b.click(); b.click(); }); await delay();
      const input = await assertOnlyRpc(replicarRpc); assert.deepEqual(input.recebimentoIds, [900301, 900302]); assert.equal(input.fonteRecebimentoId, 900300); assert.equal(input.justificativaEsperada, await page.evaluate(() => fixtureSaved)); assert.equal(input.sobrescreverExistentes, false); assert.equal(input.protocolo, ' 000123 '); assert.equal(input[{ guia: 'guia', item: 'item', motivo: 'codigoGlosa' }[tab]], group[tab]);
      assert.equal(Object.hasOwn(input, 'justificativa'), false); assert.equal(Object.hasOwn(input, 'classificacaoGlosa'), false); assert.equal(Object.hasOwn(input, 'valorRecurso'), false);
      assert.equal(input.decisao, 'todos');
      await resolve(); assert.deepEqual((await state()).selectedIds, []); await originInvalidated(input);
      return { mockRpcs: 1, sourceAcceptedAndPaid: true, sourceWritten: false, unmarkedExcluded: 900304, exactSelection: input.recebimentoIds };
    });
  }
  await test('recursar_ja_recursar_pagos_parciais_conflitos_vinculos_unknown_noop', async () => {
    await fresh('blockers'); await selectAll(); const s = await state(); assert.equal(s.recursaveis.length, 0); assert.equal(s.recursarHabilitado, false); assert.equal(await disabled('Recursar marcados (0)'), true);
    await page.evaluate(() => { domProbe.abrirConfirmacaoRecursar(); domProbe.confirmarRecursar(); }); await delay(); assert.deepEqual(await calls(), []);
    return { blockedRows: s.selectedIds.length, mockRpcs: 0 };
  });
  for (const scenario of ['informative', 'unknownSource', 'overflow', 'duplicate']) {
    await test(`recursar_replicar_bloqueiam_${scenario}`, async () => {
      await fresh(scenario);
      await page.evaluate(() => { domProbe.toggleSelecionarTodosDetalhe([]); domProbe.abrirConfirmacaoRecursar(); domProbe.confirmarRecursar(); domProbe.abrirConfirmacaoReplicar(); domProbe.confirmarReplicarJustificativa(); }); await delay();
      if (scenario === 'duplicate') await selectAll();
      const s = await state(); assert.equal(s.recursarHabilitado, false);
      if (scenario !== 'duplicate') assert.equal(s.replicarHabilitado, false);
      assert.deepEqual(await calls(), []); return { mockRpcs: 0, renderedRows: await page.$$eval('[data-detalhe-id]', els => els.length) };
    });
  }
  for (const value of [null, true, 0, 1, 'false', 'true', {}]) {
    const label = value === null ? 'null' : typeof value === 'object' ? 'object' : `${typeof value}_${String(value)}`;
    await test(`somenteLeitura_invalido_${label}`, async () => {
      await fresh(); await set({ overrides: { '900001': { somenteLeitura: value } }, revision: 2 });
      await page.evaluate(() => { domProbe.toggleSelecionarItem(900001); domProbe.abrirConfirmacaoRecursar(); domProbe.confirmarRecursar(); }); await delay();
      assert.equal((await state()).recursaveis.length, 0); assert.deepEqual(await calls(), []);
      return { value, mockRpcs: 0 };
    });
  }
  await test('somenteLeitura_false_explicito_valido_demo', async () => {
    await fresh(); await set({ overrides: { '900001': { somenteLeitura: false } }, revision: 2 }); await select(900001); assert.deepEqual((await state()).recursaveis, [900001]); await openRecursar(); await clickText('Confirmar recursar'); const input = await assertOnlyRpc(recursarRpc); await resolve(); return { mockRpcs: 1, exactIds: input.recebimentoIds };
  });
  await test('replicar_existentes_preservados_overwrite_explicito_mesma_operadora', async () => {
    await fresh('replicate'); await selectIds([900300, 900301, 900303, 900305, 900322, 900323, 900324, 900325]);
    await openReplicar(); await source(); let s = await state(); assert.deepEqual(s.previaReplicacao.destinosIds, [900301]); assert.equal(s.previaReplicacao.mantidosExistentes, 1); assert.equal(s.previaReplicacao.excluidos, 6); assert.equal(s.replicarConfirmacao.sobrescreverExistentes, false);
    assert.equal(await page.$eval('[aria-label="Sobrescrever justificativas existentes"]', el => el.getAttribute('data-state')), 'unchecked');
    await clickSelector('[aria-label="Sobrescrever justificativas existentes"]'); s = await state(); assert.deepEqual(s.previaReplicacao.destinosIds, [900301, 900303]); assert.equal(s.previaReplicacao.mantidosExistentes, 0); assert.equal(s.replicarConfirmacao.sobrescreverExistentes, true); assert.equal(s.previaReplicacao.destinosIds.includes(900300), false); assert.equal(s.previaReplicacao.destinosIds.includes(900305), false);
    await confirmReplicar(); const input = await assertOnlyRpc(replicarRpc); assert.equal(input.sobrescreverExistentes, true); assert.deepEqual(input.recebimentoIds, [900300, 900301, 900303, 900305, 900322, 900323, 900324, 900325]); await resolve();
    return { preservedDefault: 1, explicitOverwriteDestinations: [900301, 900303], sourceExcludedFromPreview: true, selectedIdsSentForServerRevalidation: true };
  });
  await test('replicar_texto_identico_noop_mesmo_overwrite', async () => {
    await fresh('replicate'); await set({ overrides: { '900301': { justificativa: await page.evaluate(() => fixtureSaved) } }, revision: 2 }); await select(900301); await openReplicar(); await source(); await clickSelector('[aria-label="Sobrescrever justificativas existentes"]'); assert.deepEqual((await state()).previaReplicacao.destinosIds, []); assert.equal(await disabled('Confirmar replicar justificativa (0)'), true); await page.evaluate(() => domProbe.confirmarReplicarJustificativa()); await delay(); assert.deepEqual(await calls(), []); return { mockRpcs: 0 };
  });
  await test('replicar_orientacao_sem_texto_salvo_nao_fonte', async () => {
    await fresh('orientationOnly'); await select(900301); await openReplicar(); assert.deepEqual((await state()).fontes, []); assert.equal(await disabled('Confirmar replicar justificativa (0)'), true); assert.ok(await page.$eval('[role="dialog"]', el => el.textContent.includes('Orientação da análise e rascunhos não podem ser usados'))); assert.deepEqual(await calls(), []);
  });
  await test('replicar_dados_desconhecidos_destinos_bloqueados', async () => {
    await fresh('replicate'); const ids = [900326, 900327, 900328, 900329, 900330, 900331, 900332]; await selectIds(ids); await openReplicar(); await source(); assert.deepEqual((await state()).previaReplicacao.destinosIds, []); assert.equal(await disabled('Confirmar replicar justificativa (0)'), true); assert.deepEqual(await calls(), []); return { ids, mockRpcs: 0 };
  });
  await test('filtros_protocolo_exatos_em_queries_e_ambas_rpc', async () => {
    for (const kind of ['recursar', 'replicar']) {
      await fresh(kind === 'recursar' ? 'pending' : 'replicate');
      await page.evaluate(() => { domProbe.trocarCompetencias(['2026-10']); }); await delay();
      await page.evaluate(() => domProbe.trocarDatasPagto(['2026-10-01'])); await delay();
      await choose('Convênio do demonstrativo', 'Operadora fictícia A (27)');
      await page.evaluate(() => domProbe.trocarDatasPagto(['2026-10-01'])); await delay();
      await fill('input[aria-label="Protocolo do demonstrativo"]', ' 000123 ');
      assert.equal(await page.$eval('input[aria-label="Protocolo do demonstrativo"]', el => el.maxLength), 50);
      await expand();
      await select(kind === 'recursar' ? 900001 : 900301);
      if (kind === 'recursar') { await openRecursar(); await clickText('Confirmar recursar'); } else { await openReplicar(); await source(); await confirmReplicar(); }
      const input = await assertOnlyRpc(kind === 'recursar' ? recursarRpc : replicarRpc); assert.equal(input.convenioId, 8); assert.deepEqual(input.competencias, ['2026-10']); assert.deepEqual(input.datasPagto, ['2026-10-01']); assert.equal(input.protocolo, ' 000123 ');
      const q = await page.evaluate(() => fixture.queries.filter(q => q[2].enabled && q[0] === 'itensGlosadosDetalheGuiaDemonstrativo').at(-1)[1]); assert.equal(q.protocolo, input.protocolo); assert.equal(q.convenioId, 8); assert.deepEqual(q.competencias, input.competencias); assert.deepEqual(q.datasPagto, input.datasPagto);
      await resolve(); await originInvalidated(input);
    }
    return { bothRpcs: true, protocolWhitespaceAndLeadingZerosPreserved: true };
  });
  await test('replicar_decisao_recursar_controle_real_payload_igual_query_tres_abas', async () => {
    const details = [];
    for (const tab of ['guia', 'item', 'motivo']) {
      await fresh('decisionScoped', tab, ' 000123 ');
      await choose('Decisão operacional', 'A Recursar'); await expand(tab);
      const rows = await page.evaluate(() => [...document.querySelectorAll('[data-detalhe-id]')].map(el => Number(el.getAttribute('data-detalhe-id'))));
      assert.deepEqual(rows, [900300, 900301]);
      const contract = await page.evaluate(() => fixture.queries.filter(q => q[2].enabled && q[0].startsWith('itensGlosadosDetalhe')).at(-1));
      assert.equal(contract[1].decisao, 'recursar');
      assert.equal(await page.$eval('[data-detalhe-id="900300"]', el => el.textContent.includes('Defesa INTEIRAMENTE FICTÍCIA')), true);
      assert.equal(await page.$eval('[data-detalhe-id="900301"]', el => el.textContent.includes('Defesa INTEIRAMENTE FICTÍCIA')), false);
      await select(900301); await openReplicar(); await source();
      assert.deepEqual((await state()).previaReplicacao.destinosIds, [900301]);
      await confirmReplicar(); const input = await assertOnlyRpc(replicarRpc);
      assert.equal(input.decisao, 'recursar'); assert.equal(input.decisao, contract[1].decisao);
      assert.equal(input.fonteRecebimentoId, 900300); assert.deepEqual(input.recebimentoIds, [900301]);
      assert.equal(input.justificativaEsperada, await page.evaluate(() => fixtureSaved));
      for (const key of ['estabelecimentoId', 'competencias', 'datasPagto', 'protocolo', { guia: 'guia', item: 'item', motivo: 'codigoGlosa' }[tab]]) assert.deepEqual(input[key], contract[1][key], key);
      await resolve(); const invalidations = await originInvalidated(input);
      assert.equal(await page.evaluate(() => rawRowsUnchanged()), true);
      details.push({ tab, decision: input.decisao, queryDecision: contract[1].decisao, visibleIds: rows, selectedIds: input.recebimentoIds, invalidations });
    }
    return { realControl: 'Decisão operacional', sourceClass: 'recursar', destinationClass: 'recursar', sourceSaved: true, destinationSaved: false, mockRpcsPerTab: 1, details };
  });
  await test('replicar_decisao_pendente_fonte_salva_some_sem_rpc', async () => {
    await fresh('decisionScoped'); assert.equal((await state()).fontes.includes(900300), true);
    await choose('Decisão operacional', 'Pendentes'); await expand();
    assert.deepEqual(await page.$$eval('[data-detalhe-id]', els => els.map(el => Number(el.getAttribute('data-detalhe-id')))), [900302]);
    assert.deepEqual((await state()).fontes, []);
    await select(900302); await openReplicar();
    assert.equal(await disabled('Confirmar replicar justificativa (0)'), true);
    await page.evaluate(() => { domProbe.escolherFonteReplicar('900300'); domProbe.confirmarReplicarJustificativa(); }); await delay();
    assert.deepEqual(await calls(), []);
    const query = await page.evaluate(() => fixture.queries.filter(q => q[2].enabled && q[0] === 'itensGlosadosDetalheGuiaDemonstrativo').at(-1)[1]);
    assert.equal(query.decisao, 'pendente');
    return { realControl: 'Decisão operacional', queryDecision: query.decisao, sourceFilteredOut: 900300, visiblePendingId: 900302, mockRpcs: 0, noUnrealisticPendingSuccess: true };
  });
  for (const kind of ['recursar', 'replicar']) {
    await test(`${kind}_dialogo_antigo_bloqueado_decisao_real_e_ABA`, async () => {
      await fresh(kind === 'recursar' ? 'pending' : 'replicate'); await select(kind === 'recursar' ? 900001 : 900301);
      if (kind === 'recursar') await openRecursar(); else { await openReplicar(); await source(); }
      await captureOld(kind);
      // O diálogo modal impede tocar o filtro externo; Escape fecha a UI,
      // mas a closure de confirmação capturada ainda contém o diálogo anterior.
      await page.keyboard.press('Escape'); await delay();
      // Radix mantém o overlay durante a animação de saída: não clicar através dele.
      await page.waitForFunction(() => !document.querySelector('[role="dialog"]') &&
        !document.querySelector('[data-slot="dialog-overlay"]') && getComputedStyle(document.body).pointerEvents !== 'none');
      await choose('Decisão operacional', 'Pendentes');
      assert.equal(await page.$$eval('[role="dialog"]', els => els.length), 0);
      assert.deepEqual((await state()).selectedIds, []);
      const query = await page.evaluate(() => fixture.queries.filter(q => q[2].enabled && q[0] === 'itensGlosadosDemonstrativo').at(-1)[1]);
      assert.equal(query.decisao, 'pendente');
      await invokeOld(); assert.deepEqual(await calls(), []);
      await choose('Decisão operacional', 'Todas'); await expand(); await select(kind === 'recursar' ? 900001 : 900301);
      await invokeOld(); assert.deepEqual(await calls(), []);
      assert.equal(await page.$$eval('[role="dialog"]', els => els.length), 0);
      return { realControl: 'Decisão operacional', decisionChanged: 'pendente', returnedDecision: 'todos', oldClosuresBlocked: true, mockRpcs: 0 };
    });
  }
  for (const kind of ['recursar', 'replicar']) {
    for (const change of ['selection', 'queryRevision', 'queryFetching', 'hospital', 'user', 'url', 'hospitalABA', 'userABA', 'selectionABA', 'queryABA']) {
      await test(`${kind}_dialogo_antigo_bloqueado_${change}`, async () => {
        await fresh(kind === 'recursar' ? 'pending' : 'replicate'); await select(kind === 'recursar' ? 900001 : 900301);
        if (kind === 'recursar') await openRecursar(); else { await openReplicar(); await source(); }
        await captureOld(kind);
        if (change === 'selection') {
          await page.evaluate(id => domProbe.toggleSelecionarItem(id), kind === 'recursar' ? 900002 : 900302);
          await delay(); assert.equal((await state()).selectedIds.length, 2, 'A fixture precisa efetivamente alterar a seleção');
        }
        else if (change === 'queryRevision') await set({ revision: 2 });
        else if (change === 'queryFetching') await set({ detailState: 'fetching' });
        else if (change === 'hospital') await set({ hospital: 9 });
        else if (change === 'user') await set({ user: 2 });
        else if (change === 'url') await set({ search: '?ficticio=outro' });
        else if (change === 'userABA') { await set({ user: 2 }); await set({ user: 1 }); }
        else if (change === 'queryABA') { await set({ detailState: 'fetching' }); await set({ detailState: 'ready' }); }
        else if (change === 'selectionABA') {
          const id = kind === 'recursar' ? 900002 : 900302;
          await page.evaluate(id => domProbe.toggleSelecionarItem(id), id); await delay();
          await page.evaluate(id => domProbe.toggleSelecionarItem(id), id); await delay();
          assert.equal((await state()).selectedIds.length, 1);
        }
        else { await set({ hospital: 9 }); await set({ hospital: 7 }); }
        await delay(); await invokeOld(); assert.deepEqual(await calls(), []);
        return { mockRpcs: 0, oldClosuresBlocked: true };
      });
    }
  }
  await test('recursar_selecao_alterada_bloqueia_confirmacao_retida', async () => {
    await fresh(); await select(900001); await openRecursar(); await captureOld('recursar'); await page.evaluate(() => domProbe.toggleSelecionarItem(900002)); await delay(); await invokeOld(); assert.deepEqual(await calls(), []); assert.equal((await state()).selectedIds.length, 2);
  });
  await test('replicar_fonte_texto_salvo_mudou_dialogo_antigo_bloqueado', async () => {
    await fresh('replicate'); await select(900301); await openReplicar(); await source(); await captureOld('replicar'); await set({ overrides: { '900300': { justificativa: 'Texto fictício salvo mudou' } }, revision: 2 }); await invokeOld(); assert.deepEqual(await calls(), []);
  });
  await test('replicar_fonte_escolhida_mudou_callback_antigo_nao_substitui_novo', async () => {
    await fresh('replicate'); await select(900301); await openReplicar(); await source(); await captureOld('replicar'); await source(900351); assert.equal((await state()).replicarConfirmacao.fonteId, 900351); await invokeOld(); assert.deepEqual(await calls(), []); assert.equal((await state()).replicarConfirmacao.fonteId, 900351);
  });
  await test('replicar_fonte_ABA_nao_revive_callback_antigo', async () => {
    await fresh('replicate'); await select(900301); await openReplicar(); await source(); await captureOld('replicar');
    await source(900351); await source(900300); await invokeOld(); assert.deepEqual(await calls(), []); assert.equal((await state()).replicarConfirmacao.fonteId, 900300);
  });
  await test('replicar_fonte_salva_removida_bloqueia_dialogo_retido', async () => {
    await fresh('replicate'); await select(900301); await openReplicar(); await source(); await captureOld('replicar');
    await set({ overrides: { '900300': { justificativa: null } }, revision: 2 }); await invokeOld(); assert.deepEqual(await calls(), []); assert.equal((await state()).fontes.includes(900300), false);
  });
  await test('replicar_readonly_invalido_na_fonte_e_destino_bloqueia', async () => {
    for (const value of [null, true, 0, 'false', {}]) {
      await fresh('replicate'); await select(900301); await openReplicar(); await source(); await captureOld('replicar');
      await set({ overrides: { '900300': { somenteLeitura: value } }, revision: 2 }); await invokeOld(); assert.equal((await state()).fontes.includes(900300), false); assert.deepEqual(await calls(), []);
      await fresh('replicate'); await set({ overrides: { '900301': { somenteLeitura: value } }, revision: 2 });
      await page.evaluate(() => domProbe.testOnlySelection([900301])); await delay();
      if ((await state()).replicarHabilitado) {
        await openReplicar(); await source(); assert.deepEqual((await state()).previaReplicacao.destinosIds, []);
        await page.evaluate(() => domProbe.confirmarReplicarJustificativa()); await delay();
      }
      assert.deepEqual(await calls(), []);
    }
    return { invalidVariants: 5, sourceAndDestination: true, mockRpcs: 0 };
  });
  for (const kind of ['recursar', 'replicar']) {
    for (const outcome of ['success', 'error', 'commitUncertain']) {
      await test(`${kind}_resposta_tardia_${outcome}_invalida_origem_sem_limpar_novo_escopo`, async () => {
        await fresh(kind === 'recursar' ? 'pending' : 'replicate'); await select(kind === 'recursar' ? 900001 : 900301);
        if (kind === 'recursar') { await openRecursar(); await clickText('Confirmar recursar'); } else { await openReplicar(); await source(); await confirmReplicar(); }
        const input = await assertOnlyRpc(kind === 'recursar' ? recursarRpc : replicarRpc);
        await set({ hospital: 9 }); await expand();
        // isPending bloqueia interação real. Setter test-only simula estado novo concorrente;
        // não autoriza nem envia RPC e não é usado nos fluxos positivos.
        await page.evaluate(kind => domProbe.testOnlySelection(kind === 'recursar' ? [900002] : [900302]), kind); await delay();
        const before = await state(); assert.equal(before.selectedIds.length, 1);
        const toastCount = await page.evaluate(() => fixture.toasts.length);
        await resolve(outcome); assert.deepEqual((await state()).selectedIds, before.selectedIds); assert.equal(await page.evaluate(() => fixture.toasts.length), toastCount); await originInvalidated(input); assert.equal((await calls()).length, 1);
        return { mockRpcs: 1, origin: 7, current: 9, newSelectionPreserved: true, raceUsesTestOnlySetter: true };
      });
    }
    for (const outcome of ['error', 'commitUncertain', 'zero']) {
      await test(`${kind}_${outcome}_sem_retry_sem_segredo`, async () => {
        await fresh(kind === 'recursar' ? 'pending' : 'replicate'); await select(kind === 'recursar' ? 900001 : 900301);
        if (kind === 'recursar') { await openRecursar(); await clickText('Confirmar recursar'); } else { await openReplicar(); await source(); await confirmReplicar(); }
        const input = await assertOnlyRpc(kind === 'recursar' ? recursarRpc : replicarRpc); await resolve(outcome); await delay(); assert.equal((await calls()).length, 1); assert.deepEqual((await state()).selectedIds, []); await originInvalidated(input);
        const messages = await page.evaluate(() => fixture.toasts); assert.equal(JSON.stringify(messages).includes('SYNTHETIC_PRIVATE_SQL_SECRET'), false); if (outcome !== 'zero') assert.ok(JSON.stringify(messages).includes('Não houve repetição automática')); return { mockRpcs: 1, automaticRetry: false, sanitizedError: true };
      });
    }
  }
  await test('salvar_edicao_exige_concluir_antes_replicar_sem_rascunho', async () => {
    await fresh('replicate'); await select(900301);
    const handle = await page.evaluateHandle(() => [...document.querySelectorAll('[data-detalhe-id="900351"] td span')].find(el => el.textContent.includes('Segunda fonte fictícia salva'))); assert.ok(handle.asElement()); await handle.asElement().click(); await handle.dispose(); await delay();
    await fill('[data-detalhe-id="900351"] input', 'RASCUNHO FICTÍCIO NÃO COPIAR');
    assert.equal((await state()).replicarHabilitado, false); assert.equal((await state()).fontes.includes(900351), false);
    await page.evaluate(() => domProbe.abrirConfirmacaoReplicar()); await delay(); assert.equal((await state()).replicarConfirmacao, null);
    await page.keyboard.press('Enter'); await delay(); const c = await calls(); assert.equal(c.length, 1); assert.equal(c[0][0], 'salvarJustificativaDemonstrativo'); assert.equal(c[0][1].justificativa, 'RASCUNHO FICTÍCIO NÃO COPIAR'); assert.equal((await state()).replicarHabilitado, false);
    await page.evaluate(() => domProbe.abrirConfirmacaoReplicar()); await delay(); assert.equal((await state()).replicarConfirmacao, null);
    await set({ overrides: { '900351': { justificativa: 'RASCUNHO FICTÍCIO NÃO COPIAR' } }, revision: 2 }); await resolve();
    assert.equal((await state()).editingJustificativa, null); assert.equal((await state()).replicarHabilitado, true);
    await openReplicar(); assert.equal((await state()).replicarConfirmacao.fonteId, null); await source(900351); assert.equal((await state()).previaReplicacao.justificativaEsperada, 'RASCUNHO FICTÍCIO NÃO COPIAR'); assert.equal((await calls()).filter(x => x[0] === replicarRpc).length, 0);
    return { saveMockRpcs: 1, replicaBeforeSave: 0, sourceExplicitAfterCompletion: true };
  });
  await test('previas_desktop_mobile_css_real_dados_ficticios', async () => {
    await fresh('replicate'); await selectIds([900301, 900302, 900303]); await openReplicar(); await source();
    await page.screenshot({ path: path.join(evidence, 'previa-desktop-1440.png'), fullPage: false });
    const desktop = await page.$eval('[role="dialog"]', el => ({ width: el.getBoundingClientRect().width, fontSize: getComputedStyle(el).fontSize, background: getComputedStyle(el).backgroundColor })); assert.ok(desktop.width > 400 && desktop.width < 900);
    await page.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 1 }); await delay();
    // Puppeteer recarrega ao mudar isMobile. Reabrir o fluxo real, sem reusar estado desktop.
    await fresh('replicate'); await selectIds([900301, 900302, 900303]); await openReplicar(); await source();
    await page.screenshot({ path: path.join(evidence, 'previa-mobile-390.png'), fullPage: false });
    const mobile = await page.$eval('[role="dialog"]', el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }));
    assert.ok(mobile.width <= 390); assert.deepEqual(await calls(), []);
    await page.setViewport({ width: 1440, height: 1000, isMobile: false });
    return { css: JSON.parse(fs.readFileSync(path.join(cache, 'build-metadata.json'), 'utf8')).cssSource, desktop, mobile, syntheticOnly: true };
  });
  await test('nenhum_erro_javascript_ou_pedido_externo', async () => { assert.deepEqual(errors, []); assert.deepEqual(externalRequests, []); return { errors: 0, externalRequests: 0 }; });
})().catch(error => { results.push({ name: 'runner_infrastructure', status: 'fail', message: error.stack || String(error) }); console.error(error.stack || error); }).finally(async () => {
  if (browser) await browser.close();
  const count = { passed: results.filter(x => x.status === 'pass').length, failed: results.filter(x => x.status === 'fail').length };
  fs.writeFileSync(path.join(evidence, 'results.json'), JSON.stringify({ syntheticOnly: true, productUnmodifiedByRunner: true, chromium: 'exclusive-local-puppeteer-offline-pipe', ...count, results, errors, externalRequests, limitations: ['RPCs são mocks: não verifica transação, banco, API real, IA ou produção.', 'Probe chama handlers reais somente para negativas/closures e injeta seleção apenas em corrida de callback tardio.', 'CSS da página real; banner e margens pertencem somente à fixture.', 'Nenhum push, commit, merge ou deploy.'] }, null, 2) + '\n');
  console.log(`RESULT ${count.failed ? 'FAIL' : 'GREEN'}: ${count.passed} passed, ${count.failed} failed; evidências: ${evidence}`);
  if (count.failed) process.exitCode = 1;
});

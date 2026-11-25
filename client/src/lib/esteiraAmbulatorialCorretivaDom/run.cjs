'use strict';
// Execute somente em env -i NODE_ENV=test, com network-guard.cjs e HOME/cache/TMP privados.
// Nenhum servidor, import de App/backend, conexão real, serviço ou dependência nova.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '../../../..');
const OUT = process.env.FRONTEND_DOM_OUT;
const REPORT = process.env.FRONTEND_DOM_REPORT;
if (process.env.NODE_ENV !== 'test' || !OUT || !REPORT || !process.env.NODE_OPTIONS?.includes('network-guard.cjs')
  || ['DATABASE_URL', 'APP_DATABASE_URL', 'DBURL', 'APPDBURL'].some(k => process.env[k])) throw Error('OFFLINE_ENV_REQUIRED');
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(REPORT, { recursive: true });
const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Page from './client/src/pages/EsteiraAmbulatorial';
import {control} from './client/src/lib/esteiraAmbulatorialCorretivaDom/transport';
import * as helpers from './client/src/lib/esteiraAmbulatorialCorretiva';
import {getQueryKey} from '@trpc/react-query';
const qc=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false,staleTime:0},mutations:{retry:false}}});
window.review={...control,qc,helpers,getQueryKey};
createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><Page/></QueryClientProvider>);`;
const select = `import React from 'react'; export const Select=({value,onValueChange,children})=><select value={value} onChange={e=>onValueChange(e.target.value)}>{children}</select>; export const SelectContent=({children})=><>{children}</>;export const SelectItem=({value,children})=><option value={value}>{children}</option>; export const SelectTrigger=()=>null;export const SelectValue=()=>null;`;
const plugin = { name: 'ambulatorial-offline-minimal-boundaries', setup(b) {
  b.onResolve({ filter: /^@\/lib\/trpc$/ }, () => ({ path: ROOT + '/client/src/lib/esteiraAmbulatorialCorretivaDom/transport.tsx' }));
  b.onResolve({ filter: /^@\/components\/(DashboardLayout|EsteiraAmbulatorialPanel)$/ }, () => ({ path: 'layout', namespace: 'offline' }));
  b.onResolve({ filter: /^@\/components\/ui\/select$/ }, () => ({ path: 'select', namespace: 'offline' }));
  b.onResolve({ filter: /^sonner$/ }, () => ({ path: 'toast', namespace: 'offline' }));
  b.onLoad({ filter: /.*/, namespace: 'offline' }, args => ({ contents: args.path === 'select' ? select : args.path === 'toast'
    ? `export const toast={success:()=>{},error:()=>{},warning:()=>{}};`
    : `import React from 'react';export default ({children})=><div>{children ?? 'Painel XML: fronteira fictícia mínima'}</div>;`, loader: 'tsx', resolveDir: ROOT }));
} };
(async () => {
  console.log('Compilando página TSX real, componentes Radix e transporte sintético');
  const bundle = await esbuild.build({ stdin: { contents: entry, loader: 'tsx', resolveDir: ROOT }, absWorkingDir: ROOT,
    tsconfig: ROOT + '/tsconfig.json', bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [plugin], logLevel: 'silent' });
  fs.writeFileSync(OUT + '/dom-bundle.js', bundle.outputFiles[0].text);
  // CSS da aplicação compilado diretamente; não é build global, não varre o projeto nem importa o backend.
  const pnpm = fs.realpathSync(ROOT + '/node_modules/.pnpm');
  const twPackage = fs.readdirSync(pnpm).find(p => p.startsWith('@tailwindcss+node@'));
  const twPath = path.join(pnpm, twPackage, 'node_modules/@tailwindcss/node');
  const { compile } = require(path.join(twPath, 'dist/index.js'));
  const source = fs.readFileSync(ROOT + '/client/src/index.css', 'utf8');
  const candidates = [...fs.readFileSync(ROOT + '/client/src/pages/EsteiraAmbulatorial.tsx', 'utf8').matchAll(/[A-Za-z0-9_:[\].%\/-]+/g)].map(m => m[0]);
  for (const f of ['dialog', 'button', 'card', 'badge', 'table', 'checkbox', 'tabs', 'input', 'textarea', 'label'])
    candidates.push(...[...fs.readFileSync(ROOT + `/client/src/components/ui/${f}.tsx`, 'utf8').matchAll(/[A-Za-z0-9_:[\].%\/-]+/g)].map(m => m[0]));
  const compiler = await compile(source, { base: ROOT + '/client/src', onDependency: () => {} });
  const css = compiler.build(candidates);
  fs.writeFileSync(OUT + '/app.css', css);
  const browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', pipe: true, headless: true,
    userDataDir: OUT + '/chrome', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-extensions', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  let page; const results = []; const pageErrors = []; const requests = [];
  const wait = () => new Promise(r => setTimeout(r, 100));
  const fresh = async () => {
    if (page) await page.close();
    page = await browser.newPage(); page.setDefaultTimeout(5000); await page.setViewport({ width: 1540, height: 1160 });
    page.on('pageerror', e => pageErrors.push(String(e)));
    // Chromium desenha input month com ícone SVG data: interno (não é rede).
    // Continua abortando tudo e contabiliza qualquer URL não embarcada, inclusive localhost/API.
    await page.setRequestInterception(true); page.on('request', r => { if (!r.url().startsWith('data:')) requests.push(r.url()); r.abort(); });
    await page.setContent('<html lang="pt-BR"><head></head><body><aside style="padding:10px;background:#fff3cd;color:#333">PRÉVIA PRIVADA · DADOS FICTÍCIOS · SEM XML/RPA/TISS/DB · Layout externo e select são fronteiras de teste</aside><div id="root"></div></body></html>');
    await page.addStyleTag({ content: css }); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => document.body.innerText.includes('Pessoa Sintética'));
    await wait();
  };
  const click = async text => { await page.evaluate(text => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!b) throw Error('BUTTON_MISSING_' + text); b.click(); }, text); await wait(); };
  const enabled = text => page.evaluate(text => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!b) throw Error('BUTTON_MISSING_' + text); return !b.disabled; }, text);
  const hospital = async h => { await page.select('select', String(h)); await wait(); };
  const sector = async text => { await page.evaluate(text => { const c = [...document.querySelectorAll('[data-slot="card"]')].find(c => c.textContent.includes(text)); if (!c) throw Error('CARD_MISSING'); c.click(); }, text); await wait(); };
  const check = async label => { await page.evaluate(label => { const c = [...document.querySelectorAll('[role="checkbox"]')].find(c => c.getAttribute('aria-label') === label); if (!c) throw Error('CHECKBOX_MISSING_' + label); c.click(); }, label); await wait(); };
  const input = async (selector, value) => { await page.evaluate((selector, value) => { const e = document.querySelector(selector); if (!e) throw Error('INPUT_MISSING'); const prototype = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); }, selector, value); await wait(); };
  const cache = async (changes = {}, family = 'listarContas') => { await page.evaluate((changes, family) => {
    Object.assign(window.review.state, changes);
    const prefix = 'fabricaFaturamento.' + family;
    void window.review.qc.invalidateQueries({ predicate: q => q.queryKey[0].join('.') === prefix });
  }, changes, family); await wait(); };
  const calls = () => page.evaluate(() => window.review.state.calls);
  const snap = () => page.evaluate(() => ({ text: document.body.innerText, calls: window.review.state.calls,
    checked: [...document.querySelectorAll('[role="checkbox"]')].map(c => ({ label: c.getAttribute('aria-label'), checked: c.getAttribute('aria-checked'), disabled: c.disabled })),
    dialogs: document.querySelectorAll('[role="dialog"]').length }));
  const record = async name => { results.push({ case: name, ...(await snap()) }); console.log('PASS ' + name); };
  try {
    await fresh(); await hospital(1);
    assert.equal(await enabled('Liberar p/ Limpeza'), true);
    assert((await snap()).text.includes('IPASGO > R$ 800 (7)'));
    await click('Liberar p/ Limpeza');
    assert.equal(await page.$eval('[role="dialog"] input', e => e.value), '');
    assert.equal(await page.$eval('[role="dialog"] textarea', e => e.value), '');
    assert((await snap()).text.includes('Versão ' + 'a'.repeat(64)));
    await record('KPI tipado e auditor/parecer vazios; identidade/snapshot/versão exibidos');
    await click('Cancelar');
    await cache({ override: { statusSetor: 'em_andamento', podeLiberarAuditoriaExterna: false } });
    await click('Avaliar Auditoria Externa');
    assert.equal(await enabled('Confirmar Avaliação Externa'), false);
    await click('Confirmar Avaliação Externa'); assert.equal((await calls()).length, 0);
    await input('[role="dialog"] input', 'Dra. Pessoa Fictícia CRM 123456');
    await check('Avaliação externa realizada nesta versão');
    await click('Confirmar Avaliação Externa');
    let payload = (await calls()).at(-1).input;
    assert.deepEqual(payload.contasEsperadas, [{ id: 101, expectedVersion: 'a'.repeat(64) }]);
    assert.equal(payload.confirmacaoAuditoriaExterna, true); assert.equal(payload.setorDestino, 'auditoria_externa');
    assert.equal(payload.statusDestino, 'concluido'); assert.equal(payload.auditorExternoNome, 'Dra. Pessoa Fictícia CRM 123456');
    await record('aprovação explícita distinta de avanço, payload contém versão original');

    await fresh(); await hospital(1); await check('Selecionar GUIA-FICTICIA-101');
    assert.equal((await snap()).checked.find(c => c.label === 'Selecionar todas').checked, 'true');
    await click('Próxima');
    assert.equal((await snap()).checked.find(c => c.label === 'Selecionar todas').checked, 'false');
    assert(!(await snap()).text.includes('guia(s) selecionada(s)'));
    await check('Selecionar todas'); assert.equal((await snap()).checked.find(c => c.label === 'Selecionar GUIA-FICTICIA-102').checked, 'true');
    await click('Anterior'); await check('Selecionar GUIA-FICTICIA-101'); await hospital(2); await hospital(1);
    assert.equal((await snap()).checked.find(c => c.label === 'Selecionar GUIA-FICTICIA-101').checked, 'false');
    await check('Selecionar GUIA-FICTICIA-101'); await sector('Faturamento'); await sector('Aud. Externa');
    assert.equal((await snap()).checked.find(c => c.label === 'Selecionar GUIA-FICTICIA-101').checked, 'false');
    await record('seleção só página atual, todas por pertencimento e contexto A-B-A sem ressuscitar');

    await click('Liberar p/ Limpeza'); await input('[role="dialog"] input', 'Nome Fictício Mantido');
    await cache({ holdReads: true });
    assert.equal(await enabled('Confirmar e Enviar para Limpeza'), false);
    assert.equal(await page.$eval('[role="dialog"] input', e => e.value), 'Nome Fictício Mantido');
    await click('Confirmar e Enviar para Limpeza'); assert.equal((await calls()).length, 0);
    await record('cache fetching mantém input visível, mas bloqueia confirmação e seleção');

    await fresh(); await hospital(1); await click('Liberar p/ Limpeza');
    await input('[role="dialog"] input', 'Texto Fictício Não Apagar'); await cache({ failReads: true });
    assert.equal(await enabled('Confirmar e Enviar para Limpeza'), false);
    assert.equal(await page.$eval('[role="dialog"] input', e => e.value), 'Texto Fictício Não Apagar');
    assert((await snap()).text.includes('Falha ao atualizar guias'));
    const readCount = await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('listarContas')).length);
    await wait(); assert.equal(await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('listarContas')).length), readCount);
    await record('cache erro bloqueado e sem retry automático');

    await fresh(); await hospital(1); await click('Liberar p/ Limpeza');
    await page.evaluate(() => {
      const q = window.review.qc.getQueryCache().getAll().find(q => q.queryKey[0].join('.') === 'fabricaFaturamento.listarContas' && q.queryKey[1]?.input?.hospitalEstabelecimentoId === 1);
      const original = q.state.data;
      window.review.qc.setQueryData(q.queryKey, { ...original, contas: original.contas.map(c => ({ ...c, expectedVersion: 'b'.repeat(64) })) });
      window.review.qc.setQueryData(q.queryKey, original);
    }); await wait();
    assert.equal(await enabled('Confirmar e Enviar para Limpeza'), false);
    await click('Confirmar e Enviar para Limpeza'); assert.equal((await calls()).length, 0);
    await record('cache versão A-B-A no mesmo tick invalida consentimento de modal');

    await fresh(); await hospital(1); await click('Liberar p/ Limpeza');
    await page.evaluate(() => {
      const s = document.querySelector('select');
      s.value = '2'; s.dispatchEvent(new Event('change', { bubbles: true }));
      s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true }));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Confirmar e Enviar para Limpeza').click();
    }); await wait(); assert.equal((await calls()).length, 0);
    await record('contexto hospital A-B-A e submit no mesmo tick não reutilizam consentimento antigo');

    await fresh(); await hospital(1); await check('Selecionar GUIA-FICTICIA-101'); await click('Liberar p/ Limpeza');
    await page.evaluate(() => { const key = [['auth', 'me'], { type: 'query' }]; window.review.qc.setQueryData(key, { id: 9002 }); window.review.qc.setQueryData(key, { id: 9001 }); });
    await wait(); assert.equal(await enabled('Confirmar e Enviar para Limpeza'), false);
    assert(!(await snap()).checked.some(c => c.label.startsWith('Selecionar GUIA') && c.checked === 'true'));
    await record('sessão A-B-A no mesmo tick invalida modal e seleção');

    await fresh(); await hospital(1); await page.evaluate(() => window.review.state.hold = true);
    await click('Liberar p/ Limpeza'); await click('Confirmar e Enviar para Limpeza');
    await click('Liberando...'); assert.equal((await calls()).length, 1);
    await click('Cancelar'); await hospital(2); await check('Selecionar GUIA-FICTICIA-201'); await click('Liberar p/ Limpeza');
    assert.equal((await snap()).dialogs, 1); assert.equal(await enabled('Confirmar e Enviar para Limpeza'), false);
    assert(!(await snap()).text.includes('Liberando...'));
    await page.evaluate(() => window.review.resolve()); await wait(); await wait();
    assert.equal((await snap()).dialogs, 1);
    assert.equal((await snap()).checked.find(c => c.label === 'Selecionar GUIA-FICTICIA-201').checked, 'true');
    assert.equal(await enabled('Confirmar e Enviar para Limpeza'), true);
    await record('duplicados serializados, callback antigo não fecha modal novo nem limpa seleção nova');

    await fresh(); await hospital(1); await check('Selecionar GUIA-FICTICIA-101'); await input('input[placeholder="Buscar paciente, guia, lote..."]', 'BUSCA-FICTICIA');
    assert(!(await snap()).text.includes('guia(s) selecionada(s)'));
    await check('Selecionar GUIA-FICTICIA-101'); await page.evaluate(() => { const s = document.querySelectorAll('select')[1]; s.value = '55'; s.dispatchEvent(new Event('change', { bubbles: true })); }); await wait();
    assert(!(await snap()).text.includes('guia(s) selecionada(s)'));
    await check('Selecionar GUIA-FICTICIA-101'); await click('Pronto Socorro (PS)');
    assert(!(await snap()).text.includes('guia(s) selecionada(s)'));
    await check('Selecionar GUIA-FICTICIA-101'); await page.focus('[role="tab"][data-state="inactive"]'); await page.keyboard.press('Enter'); await wait();
    assert((await snap()).text.includes('Painel XML: fronteira fictícia mínima'));
    await page.focus('[role="tab"][data-state="inactive"]'); await page.keyboard.press('Enter'); await wait();
    assert(!(await snap()).text.includes('guia(s) selecionada(s)'));
    await record('busca, tipo, aba importador e contexto invalidam seleção imediatamente');

    await fresh(); await hospital(1); await page.evaluate(() => window.review.state.hold = true);
    await click('Liberar p/ Limpeza'); await click('Confirmar e Enviar para Limpeza'); await click('Cancelar');
    await hospital(2); await click('Liberar p/ Limpeza'); await page.evaluate(() => window.review.reject()); await wait(); await wait();
    assert.equal((await snap()).dialogs, 1); assert.equal(await enabled('Confirmar e Enviar para Limpeza'), true);
    assert.equal((await calls()).length, 1);
    await record('falha tardia invalida origem sem fechar modal novo nem repetir mutação');

    await fresh();
    const oldRead = await page.evaluate(async () => {
      const tracker = window.review.helpers.criarEpochsAmbulatoriais(window.review.qc);
      const key = [['fabricaFaturamento', 'listarContas'], { type: 'query', input: { escopoAtendimento: 'ambulatorial_ps', hospitalEstabelecimentoId: 999 } }];
      let finish;
      const promise = window.review.qc.fetchQuery({ queryKey: key, queryFn: () => new Promise(r => { finish = r; }) }).catch(() => undefined);
      window.review.qc.setQueryData([['auth', 'me'], { type: 'query' }], { id: 9002 });
      finish({ contas: [] }); await promise;
      const q = window.review.qc.getQueryCache().find({ queryKey: key, exact: true });
      const fresh = !!q && tracker.frescaNaSessao(q.queryHash); tracker.dispose(); return fresh;
    });
    assert.equal(oldRead, false);
    await record('leitura sintética iniciada antes de mudança de sessão não ganha consentimento de modal');

    await fresh(); await hospital(1); await sector('Limpeza e Envio'); await click('Registrar Envio');
    assert.equal(await page.$eval('[role="dialog"] input', e => e.value), '');
    assert((await snap()).text.includes('Esta tela não transmite XML'));
    assert((await snap()).text.includes('Manual — envio realizado fora desta tela'));
    assert.equal(await enabled('Confirmar Envio ao Convênio'), false);
    await input('[role="dialog"] input', 'PROT-ENV-FICTICIO'); await check('Envio externo já realizado');
    assert.equal(await enabled('Confirmar Envio ao Convênio'), false);
    await input('[role="dialog"] input', 'EXT-FICTICIO-12345');
    assert.equal(await enabled('Confirmar Envio ao Convênio'), true);
    await click('Confirmar Envio ao Convênio'); payload = (await calls()).at(-1).input;
    assert.deepEqual(payload.dadosEnvioConvenio, { protocoloEnvio: 'EXT-FICTICIO-12345', metodoEnvio: 'manual', confirmacaoEnvioExterno: true });
    assert.deepEqual(payload.contasEsperadas, [{ id: 101, expectedVersion: 'a'.repeat(64) }]);
    await record('protocolo externo vazio sem fallback, checkbox obrigatório e payload manual explícito');

    await fresh(); await hospital(1); await sector('Limpeza e Envio');
    for (const override of [
      { statusSetor: 'fila', podeRegistrarEnvio: false }, { statusAuditoriaRegras: 'divergente', totalDivergenciasRegras: 1 },
      { expectedVersion: '' }, { arquivoXmlFinalId: null }, { contaConvenioResumoId: null }, { convenioId: null },
      { numeroLote: null }, { valorRegraAuditoria: null }, { podeRegistrarEnvio: false },
    ]) {
      await cache({ override }); assert.equal(await enabled('Registrar Envio'), false);
    }
    await record('ações bloqueadas por estado, versão, snapshot, identidade e capacidade negativa');

    await fresh(); await hospital(1); await cache({ extraRows: true, mixed: true }); await sector('Limpeza e Envio');
    await check('Selecionar todas'); await click('Registrar Envio das Selecionadas ao Convênio');
    assert.equal((await snap()).dialogs, 0); assert.equal((await calls()).length, 0);
    await record('envio em lote de identidades mistas é recusado');

    await fresh(); await hospital(1); await cache({ override: { exigeAuditoriaExterna: false, valorRegraAuditoria: '0.00', convenioNome: 'IPASGO por nome não prova identidade' } });
    await check('Selecionar todas');
    assert((await snap()).text.includes('Total: R$ 0,00')); assert(!(await snap()).text.includes('Auditor Obrigatório'));
    assert.equal(await page.evaluate(() => window.review.helpers.somarValoresAutoritativos(['0.00', '800.01', '799.99'])), '1600.00');
    await record('decimal autoritativo preserva zero e nome IPASGO não concede regra');

    await fresh(); await hospital(1); await cache({ setores: ['faturamento'] }, 'dadosAuxiliares');
    assert(!(await snap()).text.includes('Pessoa Sintética'));
    await sector('Faturamento'); assert((await snap()).text.includes('Pessoa Sintética'));
    await cache({ hospitais: [2] }, 'dadosAuxiliares'); assert.equal(await enabled('Enviar p/ Aud. Interna'), false);
    await record('perfil dadosAuxiliares guarda setores/hospitais sem conceder permissão backend');

    await fresh(); await hospital(1); await sector('Faturamento'); await click('Enviar p/ Aud. Interna');
    assert.equal((await calls()).at(-1).input.setorDestino, 'auditoria_interna');
    await sector('Aud. Interna'); await click('Enviar p/ Aud. Externa');
    assert.equal((await calls()).at(-1).input.setorDestino, 'auditoria_externa');
    await cache({ override: { exigeAuditoriaExterna: false } }); await click('Enviar p/ Limpeza');
    assert.equal((await calls()).at(-1).input.setorDestino, 'limpeza_prontuario');
    await sector('Aud. Externa');
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.title === 'Devolver com erro').click()); await wait();
    await input('[role="dialog"] textarea', 'Divergência sintética para correção'); await click('Confirmar Devolução');
    assert.equal((await calls()).at(-1).input.statusDestino, 'devolvido_erro');
    await record('faturamento→auditoria interna, regra externa autoritativa e devolução preservados');

    await fresh(); await hospital(1); await cache({ override: { statusSetor: 'fila' } }); await click('Iniciar Trabalho');
    assert.equal((await calls()).at(-1).input.responsavelDestinoId, 9001);
    await sector('Limpeza e Envio'); await cache({ override: { statusSetor: 'em_andamento' } }); await click('Concluir Trabalho');
    assert.equal((await calls()).at(-1).input.statusDestino, 'concluido');
    await record('iniciar/concluir trabalho exige estado/versão e mantém fluxo normal');

    await fresh(); await hospital(1); await page.evaluate(() => { window.review.state.placeholder = true; window.review.state.holdReads = true; });
    await hospital(2); assert.equal(await page.evaluate(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Liberar p/ Limpeza' && !b.disabled)), false);
    assert((await snap()).checked.every(c => c.disabled)); await record('placeholder da página anterior não habilita operações');

    await fresh();
    const familyChecks = await page.evaluate(() => {
      const f = window.review.helpers.pertenceOrigemAmbulatorial;
      const key = (name, input) => [['fabricaFaturamento', name], { type: 'query', input }];
      return ['listarContas', 'resumoSetores', 'resumoLotesAmbulatoriais', 'resumoLotesSadtLimpeza',
        'resumoLotesAmbulatoriaisLimpeza', 'revisaoLoteAmbulatorialLimpeza',
        'concluirLimpezaLoteAmbulatorial', 'registrarEnvioLoteAmbulatorialLimpeza'].map(name => [
        f(key(name, { escopoAtendimento: 'ambulatorial_ps', hospitalEstabelecimentoId: 1 }), [1]),
        f(key(name, { escopoAtendimento: 'ambulatorial_ps', hospitalEstabelecimentoId: 2 }), [1]),
      ]).concat([[f(key('listarContas', { escopoAtendimento: 'hospitalar', hospitalEstabelecimentoId: 1 }), [1]),
        f(key('revisaoLoteSadt', { hospitalEstabelecimentoId: 1 }), [1])]]);
    });
    assert.deepEqual(familyChecks, [...Array.from({ length: 8 }, () => [true,false]),[false,false]]);
    await record('invalidação inclui oito famílias (quatro endpoints novos) e variantes de origem; não internação/outras áreas');

    await fresh(); await hospital(1);
    await page.evaluate(() => Object.assign(window.review.state, { lotes: true, holdSummary: true }));
    await sector('Limpeza e Envio');
    await page.waitForFunction(() => window.review.state.pendingSummaries.some(p => p.user === 9001));
    await page.evaluate(() => {
      window.__lateSummarySeen = [];
      window.__summaryWatcher = new MutationObserver(() => {
        const text = document.querySelector('section[aria-label="Limpeza ambulatorial por lote"]')?.innerText ?? '';
        if (text.includes('SYN-SESSAO-9001')) window.__lateSummarySeen.push(text);
      });
      window.__summaryWatcher.observe(document.body, { subtree: true, childList: true, characterData: true });
      window.review.state.user = 9002;
      window.review.qc.setQueryData([['auth','me'],{type:'query'}], { id: 9002 });
    });
    await page.waitForFunction(() => window.review.qc.getQueryCache().getAll().some(q =>
      q.queryKey[0].join('.') === 'fabricaFaturamento.dadosAuxiliares' && q.state.data?.meuPerfil?.usuarioId === 9002 && q.state.fetchStatus === 'idle'));
    await page.waitForFunction(() => window.review.state.pendingSummaries.some(p => p.user === 9002));
    // Ordem exata da auditoria: B/perfil confirmado + B fetch novo, só então resposta A.
    await page.evaluate(() => window.review.resolveSummary(9001)); await wait();
    let summary = await page.$eval('section[aria-label="Limpeza ambulatorial por lote"]', e => e.innerText);
    assert(!summary.includes('SYN-SESSAO-9001')); assert(summary.includes('Carregando lotes e totais'));
    await page.screenshot({ path: REPORT + '/sessao-b-resposta-a-bloqueada-ficticia.png', fullPage: true });
    await page.evaluate(() => window.review.resolveSummary(9002)); await wait();
    summary = await page.$eval('section[aria-label="Limpeza ambulatorial por lote"]', e => e.innerText);
    assert(summary.includes('SYN-SESSAO-9002')); assert(!summary.includes('SYN-SESSAO-9001'));
    assert.deepEqual(await page.evaluate(() => window.__lateSummarySeen), []);
    assert.equal(await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('resumoLotesAmbulatoriaisLimpeza') && r.user === 9001).length), 1);
    assert.equal(await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('resumoLotesAmbulatoriaisLimpeza') && r.user === 9002).length), 1);
    await page.screenshot({ path: REPORT + '/sessao-b-nova-leitura-ficticia.png', fullPage: true });
    await record('TanStack REAL: sessão A pendente → sessão/perfil B → resposta A nunca exibida; fetch B novo confirmado');

    await page.evaluate(() => { window.review.state.holdSummary = false; window.review.state.setores = ['faturamento'];
      void window.review.qc.invalidateQueries({ queryKey: [['fabricaFaturamento','dadosAuxiliares']] }); });
    await wait(); await wait();
    summary = await page.$eval('section[aria-label="Limpeza ambulatorial por lote"]', e => e.innerText);
    assert(!summary.includes('SYN-SESSAO-9002'));
    const removed = await page.evaluate(() => window.review.qc.getQueryCache().getAll().filter(q =>
      ['fabricaFaturamento.resumoLotesAmbulatoriaisLimpeza','fabricaFaturamento.revisaoLoteAmbulatorialLimpeza'].includes(q.queryKey[0].join('.'))
      && (q.state.data !== undefined || q.state.fetchStatus !== 'idle')).length);
    assert.equal(removed, 0);
    await record('revogação de perfil do mesmo usuário bloqueia cards e remove cache de resumo/revisão');

    await fresh(); await hospital(1);
    await page.evaluate(() => Object.assign(window.review.state, { lotes: true, override: { statusSetor: 'em_andamento' } }));
    await sector('Limpeza e Envio');
    assert((await snap()).text.includes('Aguardando limpeza'));
    const reviewKey = [['fabricaFaturamento','revisaoLoteAmbulatorialLimpeza'],{type:'query',input:{hospitalEstabelecimentoId:1,convenioId:55,numeroLote:'SYN-SESSAO-9001',competencia:'2026/11',tipoAtendimento:'pronto_socorro',arquivoXmlFinalId:10}}];
    await page.evaluate(key => window.review.qc.setQueryData(key, { sintetico: true }), reviewKey);
    const beforeSummary = await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('resumoLotesAmbulatoriaisLimpeza')).length);
    await click('Concluir Trabalho');
    assert.equal((await calls()).at(-1).input.statusDestino, 'concluido');
    assert((await snap()).text.includes('Limpeza concluída'));
    assert.equal(await page.evaluate(key => window.review.qc.getQueryState(key)?.isInvalidated, reviewKey), true);
    assert.equal(await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('resumoLotesAmbulatoriaisLimpeza')).length), beforeSummary + 1);
    await record('ação individual concluída invalida revisão e refaz resumo; status do lote reflete conclusão');
    await page.evaluate(key => { window.review.qc.setQueryData(key, { sintetico: true }); window.review.state.concluded = false;
      [...document.querySelectorAll('button')].find(b => b.title === 'Atualizar dados').click(); }, reviewKey);
    await wait(); await wait();
    assert((await snap()).text.includes('Aguardando limpeza'));
    assert.equal(await page.evaluate(key => window.review.qc.getQueryState(key), reviewKey), undefined);
    assert(await page.evaluate(() => window.review.state.reads.filter(r => r.endpoint.endsWith('resumoLotesAmbulatoriaisLimpeza')).length) > beforeSummary + 1);
    await record('atualizar geral invalida/refaz resumo e descarta revisão de origem anterior');

    await fresh();
    await hospital(1); await sector('Limpeza e Envio'); await click('Registrar Envio');
    await page.screenshot({ path: REPORT + '/previa-ficticia.png', fullPage: true });
    await record('prévia privada com CSS real e dados fictícios');
    assert.deepEqual(pageErrors, []); assert.deepEqual(requests, []);
    fs.writeFileSync(OUT + '/dom-evidence.json', JSON.stringify({ results, pageErrors, requests }, null, 2) + '\n');
    console.log(`Concluído: ${results.length} checkpoints corretivos; zero rede e zero erros JS.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });

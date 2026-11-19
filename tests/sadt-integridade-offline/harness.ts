import { beforeAll, beforeEach, afterEach, afterAll, expect } from 'vitest';
import { build } from 'esbuild';
import puppeteer, { type Browser, type Page, type HTTPRequest } from 'puppeteer';
import superjson from 'superjson';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const A = { chaveGrupo: 'SYN-A', hospitalEstabelecimentoId: 101, hospitalNome: 'Hospital Sintético A', convenioId: 31, convenioNome: 'Convênio Sintético A', numeroLote: 'SYN-A', arquivoXmlFinalId: 401, contaIds: [11,12,13], totalGuias: 3, totalItens: 3, valorTotal: 3, guiasDivergentes: 0, guiasConformes: 3, guiasRevisadas: 0, guiasPendentesRegras: 0, possuiLoteDefinido: true, possuiXmlDisponivelEnvio: true, xmlLimpoReconciliado: true };
export const B = { ...A, chaveGrupo: 'SYN-B', hospitalEstabelecimentoId: 202, hospitalNome: 'Hospital Sintético B', convenioId: 32, convenioNome: 'Convênio Sintético B', numeroLote: 'SYN-B', arquivoXmlFinalId: 402, contaIds: [21,22,23] };
export const R = 'fabricaFaturamento.revisaoLoteSadt';
export const E = 'fabricaFaturamento.enviarLoteSadtConvenio';
export const U = 'fabricaFaturamento.importarXmlLimpoLoteSadt';
export const T = 'fabricaFaturamento.tratarGuiasRetiradasLoteSadt';
export const I = 'fabricaFaturamento.revisoesGuiasAdicionaisSadt';
export const review = (g = A, hash = g === A ? 'a' : 'b') => ({ contaIds: g.contaIds, revisaoEsperada: hash.repeat(64) });
export const reconciliation = (g = A) => ({ mensagem: 'Conciliação sintética registrada', hospitalEstabelecimentoId: g.hospitalEstabelecimentoId, convenioId: g.convenioId, convenioNome: g.convenioNome, numeroLote: g.numeroLote, arquivoId: g === A ? 501 : 502, revisaoOrigemEsperada: (g === A ? 'c' : 'd').repeat(64), totalGuiasXml: 1, valorTotalLote: 1, qtdConciliadasLimpeza: 1, qtdPuxadasSetorAnterior: 0, qtdNovasCriadas: 0, guiasConformes: 1, guiasDivergentes: 0, contaIdsDoLoteLimpo: [g.contaIds[0]], guiasForaDoXml: g.contaIds.slice(1).map((id, i) => ({ id, numeroGuia: `SYN-${id}`, nomePaciente: 'Pessoa sintética', valor: 1, revisaoEsperada: String(i + 1).repeat(64) })) });
type Call = { id: number; endpoint: string; input: any; method: string; completed?: boolean; error?: string };
export function createSadtHarness() {
  const project = path.resolve(import.meta.dirname, '../..');
  const output = path.resolve(process.env.SADT_INTEGRIDADE_TEST_OUTPUT || '/home/ubuntu/reports/pr208-corrective/sadt-dom/dom');
  let browser: Browser | undefined, page: Page, profile = '', bundle = '', calls: Call[] = [], pending = new Map<number, HTTPRequest>();
  let pageErrors: string[] = [], consoleErrors: string[] = [], unexpected: string[] = [], requests: any[] = [], expectedBlocked: string[] = [], serial = 0;
  const html = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>SADT sintético isolado</title><style>body{font:14px sans-serif;margin:0}button,input{padding:5px} [role="dialog"]{background:white;border:2px solid #3b82f6;z-index:50;position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);max-height:95vh;overflow:auto;padding:20px;min-width:620px} [data-slot="dialog-overlay"]{position:fixed;inset:0;background:#0005;z-index:49} [data-sonner-toaster]{z-index:100}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>';
  const answer = async (request: HTTPRequest, result: any, error = false) => request.respond({ status: error ? 409 : 200, contentType: 'application/json', body: JSON.stringify(error ? { error: superjson.serialize({ message: String(result), code: -32009, data: { code: 'CONFLICT', httpStatus: 409, path: new URL(request.url()).pathname.split('/').at(-1) } }) } : { result: { data: superjson.serialize(result) } }) });
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(''); expect(process.env.APP_DATABASE_URL).toBe('');
    expect(process.env.NODE_OPTIONS).toContain('--require=/home/ubuntu/reports/issue168/network-guard.cjs');
    await mkdir(output, { recursive: true });
    const built = await build({ entryPoints: [path.join(project, 'tests/sadt-integridade-offline/entry.tsx')], absWorkingDir: project, tsconfig: path.join(project, 'tsconfig.json'), bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    bundle = built.outputFiles[0].text;
    await writeFile(path.join(output, 'bundle.js'), bundle); await writeFile(path.join(output, 'offline.html'), html + '\n');
    profile = await mkdtemp(path.join(output, 'chromium-worker1-'));
    try { browser = await puppeteer.launch({ executablePath: '/usr/bin/chromium', headless: true, pipe: true, userDataDir: profile, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--disable-default-apps','--disable-extensions','--disable-features=Translate,MediaRouter,OptimizationHints','--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND'] }); }
    catch (e) { await rm(profile, { recursive: true, force: true }); throw e; }
    await writeFile(path.join(output, 'environment.json'), JSON.stringify({ syntheticOnly: true, transport: 'real tRPC httpLink + superjson / TanStack; Puppeteer HTTP interception', worker: 1, browserVersion: await browser.version(), browserPid: browser.process()?.pid, profile, bundleSha256: createHash('sha256').update(bundle).digest('hex'), databasesEmpty: true, nodeGuard: process.env.NODE_OPTIONS }, null, 2) + '\n');
  });
  beforeEach(async () => {
    calls = []; pending = new Map(); pageErrors = []; consoleErrors = []; unexpected = []; requests = []; expectedBlocked = []; serial = 0;
    page = await browser!.newPage(); page.setDefaultTimeout(4000); await page.setViewport({ width: 1440, height: 1100 });
    page.on('pageerror', e => pageErrors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    await page.setRequestInterception(true);
    page.on('request', request => { void (async () => {
      const url = new URL(request.url()); requests.push({ url: request.url(), method: request.method(), type: request.resourceType() });
      if (url.origin === 'https://sadt-integridade.offline' && url.pathname === '/') return request.respond({ status: 200, contentType: 'text/html', body: html });
      if (url.origin === 'https://sadt-integridade.offline' && url.pathname === '/bundle.js') return request.respond({ status: 200, contentType: 'text/javascript', body: bundle });
      if (url.origin === 'https://sadt-integridade.offline' && url.pathname === '/favicon.ico') return request.respond({ status: 204 });
      if (url.origin === 'https://sadt-integridade.offline' && url.pathname.startsWith('/api/trpc/')) {
        const endpoint = decodeURIComponent(url.pathname.slice('/api/trpc/'.length));
        const raw = request.method() === 'GET' ? url.searchParams.get('input') : request.postData();
        const call: Call = { id: ++serial, endpoint, method: request.method(), input: raw ? superjson.deserialize(JSON.parse(raw)) : undefined }; calls.push(call);
        if (endpoint === 'fabricaFaturamento.resumoLotesSadtLimpeza') { call.completed = true; return answer(request, { lotes: [A,B], totalLotes: 2, totalGuiasSadtLimpeza: 6, valorTotalSadtLimpeza: 6 }); }
        if ([R,E,U,T,I].includes(endpoint)) { pending.set(call.id, request); return; }
      }
      if (!expectedBlocked.includes(request.url())) unexpected.push(request.url());
      await request.abort('blockedbyclient');
    })().catch(e => { if (!page.isClosed()) pageErrors.push(`INTERCEPT:${String(e)}`); }); });
    await page.goto('https://sadt-integridade.offline/');
    await page.waitForFunction(() => !!(window as any).sadtControl && document.body.innerText.includes('Lote #SYN-A'));
  });
  afterEach(async context => {
    const name = context.task.name.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 130);
    try {
      await writeFile(path.join(output, `${name}.json`), JSON.stringify({ name: context.task.name, calls, requests, unexpected, expectedBlocked, pageErrors, consoleErrors, dom: await page.evaluate(() => document.body.innerText), controls: await page.evaluate(() => ({ buttons: [...document.querySelectorAll<HTMLButtonElement>('button')].map(b => ({ text: b.textContent?.trim(), disabled: b.disabled })), inputs: [...document.querySelectorAll<HTMLInputElement>('input')].map(i => ({ type: i.type, value: i.type === 'file' ? 'synthetic-file' : i.value, checked: i.checked })) })) }, null, 2) + '\n');
      await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    } finally { await page.close(); }
    expect(pageErrors).toEqual([]); expect(unexpected).toEqual([]);
  });
  afterAll(async () => {
    try { await browser?.close(); } finally {
      if (browser?.process() && browser.process()?.exitCode === null) browser.process()?.kill('SIGKILL');
      if (profile) await rm(profile, { recursive: true, force: true });
      await writeFile(path.join(output, 'chrome-closed.json'), JSON.stringify({ closed: true, exitCode: browser?.process()?.exitCode, profileRemoved: true }) + '\n');
    }
  });
  const settle = async () => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); };
  const click = async (text: string, prefix = false) => { await page.evaluate((text, prefix) => { const b = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => prefix ? b.textContent?.trim().startsWith(text) : b.textContent?.trim() === text); if (!b) throw new Error('BUTTON_MISSING:' + text); b.click(); }, text, prefix); await settle(); };
  const input = async (placeholder: string, value: string) => { await page.evaluate((placeholder, value) => { const e = [...document.querySelectorAll<HTMLInputElement>('input')].find(i => i.placeholder === placeholder); if (!e) throw new Error('INPUT_MISSING:' + placeholder); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); }, placeholder, value); await settle(); };
  const checkbox = async (label: string) => { await page.evaluate(label => { const l = [...document.querySelectorAll('label')].find(l => l.textContent?.includes(label)); const e = l?.querySelector<HTMLInputElement>('input[type="checkbox"]'); if (!e) throw new Error('CHECKBOX_MISSING:' + label); e.click(); }, label); await settle(); };
  const select = async (index: number, label: string) => { const el = (await page.$$('[role="dialog"] button[role="combobox"]'))[index]; await el.focus(); await page.keyboard.press('Space'); await page.waitForSelector('[role="option"]'); await page.evaluate(label => { const el = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(e => e.textContent?.trim() === label); if (!el) throw new Error('OPTION_MISSING:' + label); el.click(); }, label); await settle(); };
  const waitCall = async (endpoint: string, index = 0) => { await expect.poll(() => calls.filter(c => c.endpoint === endpoint).length, { timeout: 4000 }).toBeGreaterThan(index); return calls.filter(c => c.endpoint === endpoint)[index]; };
  const finish = async (endpoint: string, result: any, error = false, index = 0) => { const call = await waitCall(endpoint, index); const request = pending.get(call.id); if (!request) throw new Error('NO_PENDING:' + endpoint); pending.delete(call.id); call.completed = true; if (error) call.error = String(result); await answer(request, result, error); await settle(); };
  const open = async (g = A, type: 'enviar_lote' | 'upload_xml_limpo' = 'enviar_lote') => { await page.evaluate((g, tipo) => (window as any).sadtControl.action({ ...g, id: g.contaIds[0] }, tipo), g, type); await settle(); await waitCall(R); };
  const ready = async (g = A) => { await open(g); await finish(R, review(g)); await expect.poll(() => page.evaluate(() => document.querySelectorAll('[role="dialog"]').length)).toBe(1); };
  const declare = async (protocol = 'EXT-SYN-2026-001') => { await input('Protocolo fornecido pelo convênio', protocol); await checkbox('Declaro que enviei manualmente'); };
  const disabled = async (text = 'Registrar Confirmação Manual') => page.evaluate(text => { const b = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim().startsWith(text)); if (!b) throw new Error('BUTTON_MISSING:' + text); return b.disabled; }, text);
  const chooseFile = async () => { await page.evaluate(() => { const e = document.querySelector<HTMLInputElement>('input[type="file"]')!; const dt = new DataTransfer(); dt.items.add(new File(['<synthetic-SADT>no real XML</synthetic-SADT>'], 'sadt-sintetico.xml', { type: 'application/xml' })); e.files = dt.files; e.dispatchEvent(new Event('change', { bubbles: true })); }); await settle(); };
  const text = () => page.evaluate(() => document.body.innerText);
  return { get page() { return page; }, output, get calls() { return calls; }, get expectedBlocked() { return expectedBlocked; }, settle, click, input, checkbox, select, waitCall, finish, open, ready, declare, disabled, chooseFile, text };
}

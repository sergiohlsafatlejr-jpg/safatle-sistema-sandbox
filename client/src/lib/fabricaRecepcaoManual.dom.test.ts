import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Página, layout, componentes Radix e providers reais. Somente autenticação e
// transporte tRPC são substituídos. Sem HTTP server, DB, ERP ou dados reais.
const project = path.resolve(import.meta.dirname, "../../..");
const output = process.env.RECEPCAO_MANUAL_TEST_OUTPUT || "/home/ubuntu/reports/recepcao-manual/dom-local";
const source = `import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {TooltipProvider} from './client/src/components/ui/tooltip';
import {ThemeProvider} from './client/src/contexts/ThemeContext';
import {DisplayScaleProvider} from './client/src/contexts/DisplayScaleContext';
import {EstabelecimentoProvider} from './client/src/contexts/EstabelecimentoContext';
import FabricaFaturamento from './client/src/pages/FabricaFaturamento';
import {Toaster} from 'sonner';
window.recMock={calls:[],pending:[],queries:[],refetches:[],permitido:true,sugestoes:[{nomePaciente:'Paciente Sintético Recorrente',hospitalEstabelecimentoId:202,convenioId:22,tipoAtendimento:'cirurgico',numeroAtendimento:'ATD-ANTIGO',hospitalNome:'Hospital Sintético B',convenioNome:'Convênio Sintético B',ultimaGuia:'GUIA-ANTIGA',totalContasAnteriores:2}]};
window.recFixture={encontrada:true,mensagem:'Conta sintética encontrada',configSource:'fixture-offline',cabecalho:{nomePaciente:'Paciente Sintético A',numeroContaHospital:'SYN-001',numeroAtendimento:'ATD-001',numeroGuia:'GUIA-001',convenioId:11,convenioNome:'Convênio Sintético A',tipoAtendimento:'internacao',dataEntrada:'2026-11-01',dataAlta:'2026-11-02'},itensInfo:{possuiItensBaixados:true,totalItens:2,valorTotal:10}};
window.recMock.finish=(endpoint,result,fail=false,index=0)=>{const matches=window.recMock.pending.filter(p=>p.endpoint===endpoint);const pending=matches[index];if(!pending)throw new Error('NO_PENDING_'+endpoint);window.recMock.pending.splice(window.recMock.pending.indexOf(pending),1);fail?pending.reject(new Error(result||'Falha sintética')):pending.resolve(result);};
const root=createRoot(document.getElementById('root'));
const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
window.rerender=()=>root.render(<QueryClientProvider client={client}><ThemeProvider><DisplayScaleProvider><TooltipProvider><EstabelecimentoProvider><FabricaFaturamento/><Toaster/></EstabelecimentoProvider></TooltipProvider></DisplayScaleProvider></ThemeProvider></QueryClientProvider>);
window.rerender();window.ready=true;`;
const mock = `import {useMutation} from '@tanstack/react-query';
const hospitals=[{id:101,nome:'Hospital Sintético A',possuiBuscaDiretaBanco:true},{id:202,nome:'Hospital Sintético B',possuiBuscaDiretaBanco:false},{id:2160001,nome:'Safatle proprietário excluído'}];
const conventions=[{id:11,nome:'Convênio Sintético A',estabelecimentoId:101},{id:22,nome:'Convênio Sintético B',estabelecimentoId:202}];
const aux={hospitais:hospitals,convenios:conventions,colaboradores:[],meuPerfil:{isGestorFabrica:false,verRelatoriosGerenciais:false,setoresPermitidos:['recepcao'],cargoSetor:'Recepção'}};
const empty=[];
function dataFor(name){if(name==='fabricaFaturamento.dadosAuxiliares')return window.recMock.permitido?aux:{...aux,meuPerfil:{...aux.meuPerfil,setoresPermitidos:[]}};if(name==='fabricaFaturamento.buscarPacientesSugestao')return window.recMock.sugestoes;if(name==='permissoes.estabelecimentosPermitidos'||name==='permissoes.minhasPermissoes')return empty;if(name==='permissoes.verificarGestor')return false;return undefined;}
function proxy(parts=[]){return new Proxy({}, {get(_,key){const endpoint=parts.join('.');if(key==='useMutation')return (options={})=>useMutation({...options,mutationFn(input){window.recMock.calls.push({endpoint,input:JSON.parse(JSON.stringify(input))});return new Promise((resolve,reject)=>window.recMock.pending.push({endpoint,resolve,reject}));},retry:false});if(key==='useQuery')return (input,options)=>{window.recMock.queries.push({endpoint,input,enabled:options?.enabled});return {data:dataFor(endpoint),status:'success',isLoading:false,isFetching:false,isError:false,refetch:()=>{window.recMock.refetches.push(endpoint);return Promise.resolve({});}};};if(key==='useUtils')return ()=>({});return proxy([...parts,key]);}});}
export const trpc=proxy();`;
const auth = `export const useAuth=()=>({user:{id:9001,name:'Operador Sintético',role:'admin'},loading:false,logout:()=>{}});`;
let browser: Browser;
let page: Page;
let bundle: string;
let css = "";
let pageErrors: string[];
let unexpectedRequests: string[];
const endpointBusca = "fabricaFaturamento.buscarContaNoBancoHospital";
const endpointCadastro = "fabricaFaturamento.cadastrarContaRecepcao";

beforeAll(async () => {
  const compiled = await build({ stdin: { contents: source, resolveDir: project, sourcefile: "recepcao-manual-synthetic.tsx", loader: "tsx" }, absWorkingDir: project, tsconfig: path.join(project, "tsconfig.json"), bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "import.meta.env.VITE_OAUTH_PORTAL_URL": '"https://oauth.invalid"', "import.meta.env.VITE_APP_ID": '"synthetic-only"' }, plugins: [{ name: "recepcao-boundaries-synthetic-only", setup(builder) {
    builder.onResolve({ filter: /^(@\/lib\/trpc|@\/_core\/hooks\/useAuth)$/ }, args => ({ path: args.path, namespace: "offline" }));
    builder.onLoad({ filter: /.*/, namespace: "offline" }, args => ({ contents: args.path === "@/lib/trpc" ? mock : auth, loader: "js", resolveDir: project }));
  } }] });
  bundle = compiled.outputFiles[0].text;
  await mkdir(output, { recursive: true });
  try { css = await readFile(path.join(output, "app.css"), "utf8"); } catch { /* CSS não é requisito funcional do DOM. */ }
  await writeFile(path.join(output, "bundle.js"), bundle);
  await writeFile(path.join(output, "offline.html"), '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Recepção manual · prévia privada · dados sintéticos</title><link rel="stylesheet" href="app.css"></head><body><aside style="padding:8px;background:#fff3cd;color:#333">PRÉVIA PRIVADA · TODOS OS DADOS SÃO SINTÉTICOS · SEM SERVIDOR/DB/ERP</aside><div id="root"></div><script src="bundle.js"></script></body></html>\n');
  browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", headless: true, pipe: true, args: ["--no-sandbox", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps", "--disable-extensions", "--host-resolver-rules=MAP * ~NOTFOUND"] });
}, 60_000);
beforeEach(async () => {
  pageErrors = []; unexpectedRequests = [];
  page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.setViewport({ width: 1440, height: 1200 });
  page.on("pageerror", error => pageErrors.push(String(error)));
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (request.url().startsWith("data:")) { void request.continue(); return; }
    const url = new URL(request.url());
    if (url.hostname === "recepcao.offline" && url.pathname === "/fabrica-faturamento") void request.respond({ status: 200, contentType: "text/html", body: '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><aside style="padding:8px;background:#fff3cd;color:#333">PRÉVIA PRIVADA · DADOS SINTÉTICOS · SEM SERVIDOR/DB/ERP</aside><div id="root"></div><script src="/bundle.js"></script></body></html>' });
    else if (url.hostname === "recepcao.offline" && url.pathname === "/bundle.js") void request.respond({ status: 200, contentType: "text/javascript", body: bundle });
    else if (url.hostname === "recepcao.offline" && url.pathname === "/app.css") void request.respond({ status: 200, contentType: "text/css", body: css });
    else if (url.hostname === "recepcao.offline" && url.pathname === "/favicon.ico") void request.respond({ status: 204 });
    // Logo do layout também é substituído por SVG sintético, sem download.
    else if (request.resourceType() === "image" && url.hostname === "d2xsxph8kpxj0f.cloudfront.net") void request.respond({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#2563eb"/><text x="8" y="30" fill="white">SYN</text></svg>' });
    else { unexpectedRequests.push(request.url()); void request.abort(); }
  });
  await page.goto("http://recepcao.offline/fabrica-faturamento?aba=recepcao&setor=recepcao");
  await page.waitForSelector("form");
});
afterEach(async () => { await page.close(); expect(pageErrors).toEqual([]); expect(unexpectedRequests).toEqual([]); });
afterAll(async () => { await browser?.close(); });
const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const click = async (text: string) => {
  await page.evaluate(text => { const button = [...document.querySelectorAll("button")].find(b => b.textContent?.trim() === text); if (!button) throw new Error(`BUTTON_MISSING_${text}`); button.click(); }, text);
  await settle();
};
const input = async (placeholder: string, value: string) => {
  await page.evaluate((placeholder, value) => {
    const element = [...document.querySelectorAll<HTMLInputElement>("form input")].find(e => e.placeholder === placeholder);
    if (!element) throw new Error(`INPUT_MISSING_${placeholder}`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  }, placeholder, value);
  await settle();
};
const date = async (index: number, value: string) => {
  await page.evaluate((index, value) => { const e = document.querySelectorAll<HTMLInputElement>('form input[type="date"]')[index]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(e, value); e.dispatchEvent(new Event("input", { bubbles: true })); }, index, value);
  await settle();
};
const select = async (index: number, option: string) => {
  const element = (await page.$$('form button[role="combobox"]'))[index];
  await element.focus();
  await page.keyboard.press("Space");
  await page.waitForSelector('[role="option"]');
  await page.evaluate(option => { const element = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(e => e.textContent?.trim() === option); if (!element) throw new Error(`OPTION_MISSING_${option}`); element.click(); }, option);
  await settle();
};
const checkbox = async (label: string, clickIt = false) => {
  const value = await page.evaluate((label, clickIt) => { const l = [...document.querySelectorAll("form label")].find(l => l.textContent?.includes(label)); const input = l?.querySelector<HTMLInputElement>('input[type="checkbox"]'); if (!input) return null; if (clickIt) input.click(); return { checked: input.checked, disabled: input.disabled }; }, label, clickIt);
  await settle(); return value;
};
const calls = () => page.evaluate(() => (window as any).recMock.calls);
const lastPayload = () => page.evaluate(endpoint => (window as any).recMock.calls.filter((c: any) => c.endpoint === endpoint).at(-1)?.input, endpointCadastro);
const noBusca = async () => expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toEqual([]);
const save = async () => { await click("Cadastrar Conta e Continuar"); await page.waitForFunction(endpoint => (window as any).recMock.calls.some((c: any) => c.endpoint === endpoint), {}, endpointCadastro); };
const finish = async (endpoint: string, result: unknown, fail = false, index = 0) => { await page.evaluate((endpoint, result, fail, index) => (window as any).recMock.finish(endpoint, result, fail, index), endpoint, result, fail, index); await settle(); };
const startBusca = async () => { await click("Buscar Conta"); await page.waitForFunction(endpoint => (window as any).recMock.pending.some((c: any) => c.endpoint === endpoint), {}, endpointBusca); };
const resolveBusca = async (changes: Record<string, unknown> = {}) => { const fixture = await page.evaluate(() => (window as any).recFixture); await finish(endpointBusca, { ...fixture, ...changes }); };
const preview = async () => { await select(0, "Hospital Sintético A ⚡ (Integrado)"); await input("Ex: 584920", "SYN-001"); await startBusca(); await resolveBusca(); await page.waitForFunction('document.body.innerText.includes("Já importar os 2 itens")'); };
const preencherManual = async (hospital = "Hospital Sintético B") => { await select(1, hospital); await input("Ex: 584920", "SYN-MANUAL"); await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual"); await input("Opcional (será preenchido pelo XML)", "GUIA-MANUAL"); await date(0, "2026-11-01"); await date(1, "2026-11-02"); };

describe("Recepção manual — página React real em DOM Chromium offline", () => {
  it("hospital sem conexão: salvar com número/guia envia false, mantém proprietário e não busca ao selecionar/digitar/salvar", async () => {
    expect(await checkbox("Manter Hospital/Convênio")).toEqual({ checked: false, disabled: false });
    await preencherManual(); await select(2, "Convênio Sintético B");
    await noBusca();
    expect(await checkbox("Já importar")).toBeNull();
    await page.screenshot({ path: path.join(output, "manual-sem-integracao.png"), fullPage: true });
    await save();
    expect(await lastPayload()).toMatchObject({ hospitalEstabelecimentoId: 202, convenioId: 22, numeroContaHospital: "SYN-MANUAL", numeroGuia: "GUIA-MANUAL", sincronizarItensDoBanco: false });
    await noBusca();
    await finish(endpointCadastro, { mensagem: "Cadastro sintético salvo" });
    expect(await page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Selecione o hospital...", "Selecione o hospital de origem...", "Selecione o convênio..."]);
  });
  it("somente guia preserva fallback de número e envia false sem integração", async () => {
    await select(1, "Hospital Sintético B");
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual");
    await input("Opcional (será preenchido pelo XML)", "GUIA-MANUAL");
    await date(0, "2026-11-01"); await save();
    expect(await lastPayload()).toMatchObject({ numeroContaHospital: "GUIA-MANUAL", numeroGuia: "GUIA-MANUAL", sincronizarItensDoBanco: false }); await noBusca();
  });
  it("busca explícita funcional não marca opt-in e cadastro continua manual", async () => {
    await preview();
    expect(await checkbox("Já importar")).toEqual({ checked: false, disabled: false });
    expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toEqual([{ endpoint: endpointBusca, input: { hospitalEstabelecimentoId: 101, numeroConta: "SYN-001" } }]);
    await page.screenshot({ path: path.join(output, "busca-opcional-sem-optin.png"), fullPage: true });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("true somente após clique explícito; captura antes da invalidação e não persiste entre cadastros", async () => {
    await preview(); await checkbox("Já importar", true);
    expect(await checkbox("Já importar")).toEqual({ checked: true, disabled: false });
    await checkbox("Manter Hospital/Convênio", true);
    await page.screenshot({ path: path.join(output, "importacao-explicita.png"), fullPage: true });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(true);
    await finish(endpointCadastro, { mensagem: "Cadastro sintético salvo" });
    expect(await checkbox("Já importar")).toBeNull();
    expect(await page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Hospital Sintético A ⚡ (Integrado)", "Hospital Sintético A", "Convênio Sintético A"]);
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Próximo");
    await input("Opcional (será preenchido pelo XML)", "GUIA-PROXIMA");
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
    expect((await calls()).filter((c: any) => c.endpoint === endpointBusca)).toHaveLength(1);
  });
  it.each(["hospital", "numero", "guia", "atendimento", "paciente", "convenio", "tipo", "entrada", "alta", "recebimento"])("alteração de %s remove prévia e autorização explícita", async campo => {
    await preview(); await checkbox("Já importar", true);
    if (campo === "hospital") await select(1, "Hospital Sintético B");
    if (campo === "numero") await input("Ex: 584920", "SYN-NOVA");
    if (campo === "guia") await input("Opcional (será preenchido pelo XML)", "GUIA-NOVA");
    if (campo === "atendimento") await input("Ex: 1049281", "ATD-NOVO");
    if (campo === "paciente") await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Outro");
    if (campo === "convenio") await select(2, "Definir depois / Via XML");
    if (campo === "tipo") await select(3, "Hospital Dia");
    if (campo === "entrada") await date(0, "2026-11-03");
    if (campo === "alta") await date(1, "2026-11-03");
    if (campo === "recebimento") await date(2, "2026-11-04");
    expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual");
    await date(0, "2026-11-01"); await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("nova busca da mesma conta remove opt-in; sucesso não reaproveita autorização anterior", async () => {
    await preview(); await checkbox("Já importar", true); await startBusca();
    expect(await checkbox("Já importar")).toBeNull();
    await resolveBusca(); expect(await checkbox("Já importar")).toEqual({ checked: false, disabled: false });
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it.each(["erro", "nao-encontrada", "sem-itens"])("busca com %s não autoriza importação", async resultado => {
    await preview(); await checkbox("Já importar", true); await startBusca();
    if (resultado === "erro") await finish(endpointBusca, "Falha sintética", true);
    else if (resultado === "nao-encontrada") await resolveBusca({ encontrada: false, cabecalho: null });
    else await resolveBusca({ itensInfo: { possuiItensBaixados: false, totalItens: 0 } });
    expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético Manual"); await date(0, "2026-11-01");
    await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("falha de cadastro invalida opt-in para próxima tentativa", async () => {
    await preview(); await checkbox("Já importar", true); await save();
    expect((await lastPayload()).sincronizarItensDoBanco).toBe(true);
    await finish(endpointCadastro, "Falha sintética de cadastro", true);
    expect(await checkbox("Já importar")).toBeNull(); await save(); expect((await lastPayload()).sincronizarItensDoBanco).toBe(false);
  });
  it("sugestão preenche só nome, preserva hospital/convênio/conta/guia/atendimento/tipo/datas atuais", async () => {
    await preview(); await checkbox("Já importar", true);
    await page.focus('form input[placeholder="Digite o nome do paciente ou escolha uma sugestão de nome..."]'); await settle();
    await page.evaluate(() => { const b = [...document.querySelectorAll<HTMLButtonElement>("form button")].find(b => b.textContent?.includes("Paciente Sintético Recorrente")); if (!b) throw new Error("SUGESTAO_MISSING"); b.click(); }); await settle();
    expect(await checkbox("Já importar")).toBeNull(); await save();
    expect(await lastPayload()).toMatchObject({ nomePaciente: "Paciente Sintético Recorrente", hospitalEstabelecimentoId: 101, convenioId: 11, numeroContaHospital: "SYN-001", numeroGuia: "GUIA-001", numeroAtendimento: "ATD-001", tipoAtendimento: "internacao", dataEntrada: "2026-11-01", dataAlta: "2026-11-02", sincronizarItensDoBanco: false });
  });
  it("sugestão não seleciona hospital automaticamente quando nenhum foi escolhido", async () => {
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente");
    await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>("form button")].find(b => b.textContent?.includes("Paciente Sintético Recorrente"))!.click()); await settle();
    expect(await page.$$eval('form button[role="combobox"]', elements => elements.slice(0, 3).map(e => e.textContent))).toEqual(["Selecione o hospital...", "Selecione o hospital de origem...", "Selecione o convênio..."]);
    await click("Cadastrar Conta e Continuar"); expect(await calls()).toEqual([]);
  });
  it("resposta tardia de hospital anterior não preenche nem autoriza a nova conta", async () => {
    await select(1, "Hospital Sintético A"); await input("Ex: 584920", "SYN-001"); await startBusca();
    await select(1, "Hospital Sintético B"); await input("Ex: 584920", "SYN-NOVA");
    await resolveBusca(); expect(await checkbox("Já importar")).toBeNull();
    await input("Digite o nome do paciente ou escolha uma sugestão de nome...", "Paciente Sintético B"); await date(0, "2026-11-01"); await save();
    expect(await lastPayload()).toMatchObject({ hospitalEstabelecimentoId: 202, numeroContaHospital: "SYN-NOVA", nomePaciente: "Paciente Sintético B", sincronizarItensDoBanco: false });
  });
  it("permissão da Recepção e exclusão do hospital proprietário continuam presentes", async () => {
    const element = (await page.$$('form button[role="combobox"]'))[1]; await element.focus(); await page.keyboard.press("Space");
    expect(await page.$$eval('[role="option"]', options => options.map(o => o.textContent))).not.toContain("Safatle proprietário excluído");
    await page.keyboard.press("Escape");
    await page.evaluate(() => { (window as any).recMock.permitido = false; (window as any).rerender(); }); await settle();
    expect(await page.$("form")).toBeNull(); expect(await calls()).toEqual([]);
  });
});

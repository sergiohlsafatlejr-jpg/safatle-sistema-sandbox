import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MENSAGENS_EMISSAO_TV } from "@shared/painelTvEmissaoFeedback";

// DOM real, sem jsdom, bootstrap privado, HTTP server ou acesso ao backend.
// O transporte administrativo é a única substituição dos componentes do produto.
const project = path.resolve(import.meta.dirname, "../../..");
const source = `import React from 'react';
import {createRoot} from 'react-dom/client';
import PainelTvLinkDialog from './client/src/components/faturamento/PainelTvLinkDialog';
import FabricaPainelTvModal from './client/src/components/faturamento/FabricaPainelTvModal';
import PainelTvPublicoView from './client/src/components/faturamento/PainelTvPublicoView';
import PainelTvPublico from './client/src/pages/PainelTvPublico';
window.fixture={hospitalNome:'Todos os Hospitais',competencia:'2026-11',updatedAt:Date.now(),expiresAt:Date.now()+2592000000,totalContas:1240,valorTotal:2480000,totalFaturadas:980,totalEnviadas:850,metaContas:1400,metaValor:3200000,vencidas25d:18,sla60h:32,devolvidasErro:14,setores:['Recepção','Faturamento','Auditoria Interna','Auditoria Externa','Limpeza de Prontuário','Enviado / Recursos'].map((nome,i)=>({id:'setor'+i,nome,totalContas:[85,112,76,65,52,850][i],valorTotal:[170000,224000,152000,130000,104000,1700000][i],emFila:[60,74,40,32,24,0][i],emAndamento:[25,38,36,33,28,0][i],devolvidasErro:[0,8,4,2,0,0][i]}))};
window.tvMock={calls:[],pending:[],publicCalls:[],options:[],request(input){this.calls.push(input);return new Promise((resolve,reject)=>this.pending.push({resolve,reject}));},ok(token='ficticio_link_0123456789'){this.pending.shift().resolve({token,expiresAt:Date.now()+2592000000});},fail(error){this.pending.shift().reject(error??new Error('offline'));}};
window.clipboardMock={writes:[],pending:[]};
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(url){window.clipboardMock.writes.push(url);return new Promise((resolve,reject)=>window.clipboardMock.pending.push({resolve,reject}));}}});
const root=createRoot(document.getElementById('root'));
window.unmount=()=>root.render(null);
window.renderDialog=(props={})=>root.render(<PainelTvLinkDialog open isAdmin hospitalNome='Todos os Hospitais' competencia='2026-11' onClose={()=>root.render(null)} {...props}/>);
window.renderModal=(props={})=>root.render(<FabricaPainelTvModal open isAdmin hospitalNomeFiltro='Todos os Hospitais' competencia='2026-11' setoresVisiveis={[]} resumoSetores={undefined} relatoriosData={undefined} contasEsteira={[]} onRefresh={()=>{}} onClose={()=>root.render(null)} {...props}/>);
window.renderView=(data=window.fixture)=>root.render(<PainelTvPublicoView data={data}/>);
window.renderPublic=()=>root.render(<PainelTvPublico/>);
window.ready=true;`;
const mock = `export const trpc={fabricaPainelTvPublico:{emitirLink:{useMutation(options){window.tvMock.options.push(options);return {mutateAsync:(input)=>window.tvMock.request(input)};}}},useUtils:()=>({client:{fabricaPainelTvPublico:{consultarIndicadores:{mutate(input,options){if(!(options?.signal instanceof AbortSignal))throw new Error('REAL_SIGNAL_REQUIRED');window.tvMock.publicCalls.push({input,signal:options.signal});return Promise.resolve(window.fixture);}}}}})};`;
let browser: Browser;
let page: Page;
let bundle: string;
let pageErrors: string[];
let unexpectedRequests: string[];

beforeAll(async () => {
  const compiled = await build({ stdin: { contents: source, resolveDir: project, sourcefile: "painel-tv-dom-fixture.tsx", loader: "tsx" }, absWorkingDir: project, tsconfig: path.join(project, "tsconfig.json"), bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "trpc-synthetic-only", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/trpc$/ }, () => ({ path: "mock-trpc", namespace: "offline" }));
    builder.onLoad({ filter: /.*/, namespace: "offline" }, () => ({ contents: mock, loader: "js" }));
  } }] });
  bundle = compiled.outputFiles[0].text;
  const out = process.env.PAINEL_TV_TEST_OUTPUT || await mkdtemp(path.join(tmpdir(), "painel-tv-todos-dom-"));
  await writeFile(path.join(out, "bundle.js"), bundle);
  await writeFile(path.join(out, "offline.html"), '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Prévia privada · dados fictícios · Todos</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>\n');
  browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", headless: true, pipe: true, args: ["--no-sandbox", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps", "--disable-extensions", "--host-resolver-rules=MAP * ~NOTFOUND"] });
}, 30_000);
beforeEach(async () => {
  if (page) await page.close();
  pageErrors = []; unexpectedRequests = [];
  page = await browser.newPage();
  page.on("pageerror", error => pageErrors.push(String(error)));
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (request.url() === "http://tv.offline/dom") void request.respond({ status: 200, contentType: "text/html", body: '<!doctype html><html lang="pt-BR"><body><div id="root"></div><script src="/bundle.js"></script></body></html>' });
    else if (request.url() === "http://tv.offline/bundle.js") void request.respond({ status: 200, contentType: "text/javascript", body: bundle });
    else if (request.url() === "http://tv.offline/favicon.ico") void request.respond({ status: 204 });
    else { unexpectedRequests.push(request.url()); void request.abort(); }
  });
  await page.goto("http://tv.offline/dom");
  await page.waitForFunction("window.ready");
});
afterAll(async () => { await browser?.close(); });
const render = async (kind: string, props: Record<string, unknown> = {}) => {
  await page.evaluate((kind, props) => (window as any)[kind](props), kind, props);
  if (props.open !== false && props.isAdmin !== false) await page.waitForSelector(kind === "renderModal" ? "header" : '[role="dialog"]');
  else await page.waitForFunction('!document.querySelector("[role=dialog]")');
};
const click = async (label: string) => {
  await page.waitForFunction(label => [...document.querySelectorAll("button")].some(button => button.textContent?.trim() === label), {}, label);
  await page.evaluate(label => {
    const button = [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    if (!button) throw new Error(`Button missing: ${label}`);
    button.click();
  }, label);
};
const disabled = (label: string) => page.evaluate(label => [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === label)?.disabled, label);
const text = () => page.evaluate(() => document.body.innerText);
const noLink = async () => expect(await page.$("#painel-tv-link")).toBeNull();
const generate = async (count = 1) => { await click("Gerar link TV"); await page.waitForFunction(count => (window as any).tvMock.calls.length === count, {}, count); };
const resolve = async (token = "ficticio_link_0123456789") => { await page.evaluate(token => (window as any).tvMock.ok(token), token); await page.waitForSelector("#painel-tv-link"); };
const settle = () => page.evaluate(() => new Promise(requestAnimationFrame));

describe("Link TV Todos — componentes React reais em DOM offline", () => {
  it("admin na aba Todos tem botão habilitado e diálogo emite somente {escopo:'todos',competencia}", async () => {
    await render("renderModal");
    expect(await disabled("Link TV sem login")).toBe(false);
    expect(await text()).not.toContain("Selecione um hospital");
    await click("Link TV sem login"); await page.waitForSelector('[role="dialog"]');
    expect(await text()).toContain("Qualquer pessoa com este link verá os indicadores consolidados de todos os hospitais autorizados.");
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([]);
    await generate();
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([{ escopo: "todos", competencia: "2026-11" }]);
    await resolve();
    expect(await text()).toContain("Validade: 30 dias.");
    expect(await page.evaluate(() => (window as any).tvMock.options.every((o: any) => o.retry === false && o.gcTime === 0))).toBe(true);
    expect(pageErrors).toEqual([]); expect(unexpectedRequests).toEqual([]);
  });
  it("hospital único preserva payload legado e informação limitada àquele hospital", async () => {
    await render("renderModal", { hospitalEstabelecimentoId: 123, hospitalNomeFiltro: "Hospital Fictício A" });
    expect(await disabled("Link TV sem login")).toBe(false);
    await click("Link TV sem login"); await page.waitForSelector('[role="dialog"]');
    expect(await text()).toContain("indicadores agregados deste hospital.");
    expect(await text()).not.toContain("consolidados de todos os hospitais autorizados");
    await generate();
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([{ hospitalEstabelecimentoId: 123, competencia: "2026-11" }]);
  });
  it.each([false, undefined])("modal sem isAdmin (%s) não oferece emissão", async (isAdmin) => {
    await page.evaluate(isAdmin => (window as any).renderModal({ isAdmin }), isAdmin);
    await page.waitForSelector("header");
    expect(await text()).not.toContain("Link TV sem login");
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([]);
  });
  it("dialog direto não admin ou fechado não monta nem emite", async () => {
    await render("renderDialog", { isAdmin: false });
    await render("renderDialog", { open: false });
    expect(await page.$('[role="dialog"]')).toBeNull();
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([]);
  });
  it.each(["0000-01", "2026-00", "2026-13", "2026-1", ""])("competência inválida %s bloqueia Todos e hospital sem emitir", async competencia => {
    for (const hospitalEstabelecimentoId of [undefined, 123]) {
      await page.evaluate(props => (window as any).renderModal(props), { hospitalEstabelecimentoId, competencia });
      await page.waitForSelector("header");
      expect(await disabled("Link TV sem login")).toBe(true);
      await page.evaluate(props => (window as any).renderDialog(props), { hospitalEstabelecimentoId, competencia });
      await page.waitForSelector('[role="dialog"]');
      expect(await disabled("Gerar link TV")).toBe(true); await click("Gerar link TV");
      await noLink();
    }
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([]);
  });
  it.each([null, 0, -1, 2160001])("ID inválido %s não se transforma em Todos nem emite", async hospitalEstabelecimentoId => {
    await render("renderModal", { hospitalEstabelecimentoId });
    expect(await disabled("Link TV sem login")).toBe(true);
    await render("renderDialog", { hospitalEstabelecimentoId });
    expect(await disabled("Gerar link TV")).toBe(true); await click("Gerar link TV");
    expect(await page.evaluate(() => (window as any).tvMock.calls)).toEqual([]); await noLink();
  });
  it.each([[123, undefined], [undefined, 123]])("troca %s → %s remove URL antiga e descarta resposta tardia", async (antigo, novo) => {
    await page.evaluate(id => (window as any).renderDialog({ hospitalEstabelecimentoId: id }), antigo);
    await page.waitForSelector('[role="dialog"]'); await generate(); await resolve("url_antiga_0123456789");
    await click("Gerar novo link"); await noLink();
    await page.waitForFunction('(window.tvMock.calls.length===2)');
    await page.evaluate(id => (window as any).renderDialog({ hospitalEstabelecimentoId: id }), novo);
    await settle(); await noLink();
    await generate(3);
    await page.evaluate(() => (window as any).tvMock.ok("resposta_tardia_0123456789")); await settle(); await noLink();
    await resolve("url_nova_0123456789");
    const url = await page.$eval("#painel-tv-link", element => (element as HTMLTextAreaElement).value);
    expect(url).toContain("url_nova_"); expect(url).not.toContain("url_antiga_"); expect(url).not.toContain("resposta_tardia_");
    expect(await page.evaluate(() => (window as any).tvMock.calls.at(-1))).toEqual(novo === undefined ? { escopo: "todos", competencia: "2026-11" } : { hospitalEstabelecimentoId: novo, competencia: "2026-11" });
  });
  it("Todos → null não conserva link nem sucesso tardio", async () => {
    await render("renderDialog"); await generate(); await resolve();
    await click("Gerar novo link");
    await render("renderDialog", { hospitalEstabelecimentoId: null });
    await noLink(); expect(await disabled("Gerar link TV")).toBe(true);
    await page.evaluate(() => (window as any).tvMock.ok()); await settle(); await noLink();
  });
  it("troca de competência limpa link e ignora resposta da competência anterior", async () => {
    await render("renderDialog"); await generate(); await resolve(); await click("Gerar novo link");
    await render("renderDialog", { competencia: "2026-12" }); await noLink();
    await page.evaluate(() => (window as any).tvMock.ok()); await settle(); await noLink();
    await generate(3); expect(await page.evaluate(() => (window as any).tvMock.calls.at(-1))).toEqual({ escopo: "todos", competencia: "2026-12" });
    await resolve();
    await render("renderDialog", { competencia: "2026-13" }); await noLink(); expect(await disabled("Gerar link TV")).toBe(true);
  });
  it("fechar/reabrir e perder admin descartam resposta tardia e memória", async () => {
    await render("renderDialog"); await generate(); await click("Fechar");
    await render("renderDialog"); await page.evaluate(() => (window as any).tvMock.ok()); await settle(); await noLink();
    await generate(2); await resolve(); await click("Fechar");
    await render("renderDialog"); await noLink(); await generate(3);
    await render("renderDialog", { isAdmin: false }); await page.evaluate(() => (window as any).tvMock.ok());
    await render("renderDialog"); await noLink();
  });
  it("modal troca hospital ⇄ Todos fecha diálogo com link e descarta emissão pendente", async () => {
    await render("renderModal", { hospitalEstabelecimentoId: 123 }); await click("Link TV sem login"); await generate(); await resolve();
    await render("renderModal"); await page.waitForFunction('!document.querySelector("[role=dialog]")'); await noLink();
    await click("Link TV sem login"); await generate(2);
    await render("renderModal", { hospitalEstabelecimentoId: 123 }); await page.waitForFunction('!document.querySelector("[role=dialog]")');
    await page.evaluate(() => (window as any).tvMock.ok()); await click("Link TV sem login"); await page.waitForSelector('[role="dialog"]'); await noLink();
  });
  it("clipboard só confirma após sucesso; falha e troca de escopo não confirmam operação antiga", async () => {
    await render("renderDialog"); await generate(); await resolve(); await click("Copiar link");
    expect(await text()).not.toContain("Link copiado com sucesso.");
    expect(await disabled("Gerar novo link")).toBe(true);
    await page.evaluate(() => (window as any).clipboardMock.pending.shift().reject(new Error("negado")));
    await page.waitForFunction('document.body.innerText.includes("Não foi possível copiar.")');
    await click("Copiar link"); await page.evaluate(() => (window as any).clipboardMock.pending.shift().resolve());
    await page.waitForFunction('document.body.innerText.includes("Link copiado com sucesso.")');
    await click("Copiar link"); await render("renderDialog", { hospitalEstabelecimentoId: 123 });
    await page.evaluate(() => (window as any).clipboardMock.pending.shift().resolve()); await settle();
    expect(await text()).not.toContain("Link copiado com sucesso."); await noLink();
  });
  it("falha na nova emissão elimina URL anterior e não permite copiar link antigo", async () => {
    await render("renderDialog"); await generate(); await resolve(); await click("Gerar novo link"); await noLink();
    await page.evaluate(() => (window as any).tvMock.fail());
    await page.waitForFunction('document.body.innerText.includes("Não foi possível gerar o link.")'); await noLink();
    expect(await text()).not.toContain("Copiar link");
  });
  it.each(Object.entries(MENSAGENS_EMISSAO_TV))("diagnóstico %s mostra alerta vermelho e nunca um link/sucesso", async (code, message) => {
    await render("renderDialog"); await generate();
    await page.evaluate(message => (window as any).tvMock.fail({ message, data: { code: "FORBIDDEN" } }), message);
    await page.waitForFunction(code => document.querySelector('[role="alert"]')?.textContent?.includes(code), {}, code);
    expect(await page.$eval('[role="alert"]', element => element.className)).toContain("border-red-700");
    expect(await page.$eval('[role="alert"]', element => element.getAttribute("aria-live"))).toBe("assertive");
    expect(await text()).not.toContain("gerado com sucesso"); expect(await disabled("Gerar link TV")).toBe(false); await noLink();
    expect(await text()).not.toContain("Copiar link"); expect(pageErrors).toEqual([]); expect(unexpectedRequests).toEqual([]);
  });
  it("sucesso só aparece após retorno e usa status verde", async () => {
    await render("renderDialog"); await generate();
    expect(await text()).not.toContain("Link da TV gerado com sucesso"); await noLink();
    await resolve(); await page.waitForFunction('document.body.innerText.includes("Link da TV gerado com sucesso")');
    expect(await page.$eval('[role="status"]', element => element.className)).toContain("border-emerald-700");
    expect(await page.$('[role="alert"]')).toBeNull();
    await click("Gerar novo link"); await noLink(); expect(await text()).not.toContain("gerado com sucesso");
  });
  it.each([null, {}, { token: "curto", expiresAt: Date.now() + 86400000 }, { token: "token_invalid%0123456789", expiresAt: Date.now() + 86400000 }, { token: "token_ficticio_0123456789", expiresAt: 0 }, { token: "token_ficticio_0123456789", expiresAt: NaN }])("retorno inválido %s nunca anuncia sucesso nem mostra link", async result => {
    await render("renderDialog"); await generate();
    await page.evaluate(result => (window as any).tvMock.pending.shift().resolve(result), result);
    await page.waitForFunction('document.body.innerText.includes("TV_FALHA_NAO_IDENTIFICADA")');
    await noLink(); expect(await text()).not.toContain("gerado com sucesso"); expect(await page.$('[role="alert"]')).not.toBeNull();
    expect(await disabled("Gerar link TV")).toBe(false); expect(pageErrors).toEqual([]);
  });
  it("erro interno desconhecido mostra código neutro sem mensagem bruta", async () => {
    await render("renderDialog"); await generate();
    await page.evaluate(() => (window as any).tvMock.fail({ message: "internal-sensitive-marker", data: { code: "INTERNAL_SERVER_ERROR" } }));
    await page.waitForFunction('document.body.innerText.includes("TV_FALHA_NAO_IDENTIFICADA")');
    expect(await text()).not.toContain("internal-sensitive-marker"); await noLink();
  });
  it("falha da emissão anterior não invade o novo escopo", async () => {
    await render("renderDialog"); await generate();
    await render("renderDialog", { hospitalEstabelecimentoId: 123, hospitalNome: "Hospital Fictício A" });
    await page.evaluate(message => (window as any).tvMock.fail({ message, data: { code: "FORBIDDEN" } }), MENSAGENS_EMISSAO_TV.TV_CONFIGURACAO_INVALIDA);
    await settle(); expect(await page.$('[role="alert"]')).toBeNull(); await noLink();
    expect(await text()).not.toContain("TV_CONFIGURACAO_INVALIDA");
  });
  it("TV anônima mostra consolidado, rótulos neutros e nenhum cadastro, hospital individual ou equipe", async () => {
    await page.evaluate(() => (window as any).renderView({ ...(window as any).fixture, hospitais: [{ nome: "HOSPITAL INDIVIDUAL PROIBIDO" }], pacientes: [{ nome: "PACIENTE PROIBIDO" }], contas: [{ numero: "CONTA PROIBIDA" }], equipe: [{ nome: "EQUIPE PROIBIDA" }], cadastros: [{ nome: "CADASTRO PROIBIDO" }] }));
    await page.waitForSelector("main article");
    const conteudo = await text();
    expect(conteudo).toContain("Todos os Hospitais"); expect(conteudo).toContain("Indicadores consolidados"); expect(conteudo).toContain("Total do escopo na competência"); expect(conteudo).toContain("Totais do escopo e da competência");
    for (const proibido of ["HOSPITAL INDIVIDUAL PROIBIDO", "PACIENTE PROIBIDO", "CONTA PROIBIDA", "EQUIPE PROIBIDA", "CADASTRO PROIBIDO", "Total do hospital", "Totais do hospital"]) expect(conteudo).not.toContain(proibido);
    expect(await page.$$("main article")).toHaveLength(6); expect(await page.$$("table,textarea,a[href] ")).toHaveLength(0);
    expect(pageErrors).toEqual([]); expect(unexpectedRequests).toEqual([]);
    await page.evaluate(() => (window as any).renderView(null)); await page.waitForFunction('!document.querySelector("main article")');
    expect(await text()).toContain("Indicadores consolidados"); expect(await text()).not.toContain("Todos os Hospitais");
  });
});

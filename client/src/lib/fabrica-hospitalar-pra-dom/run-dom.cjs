const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { build } = require("esbuild");

const root = path.resolve(__dirname, "../../../..");
const host = path.join(__dirname, "host.mjs");
const errors = [];
let forbiddenRequests = 0;
const blockedUrls = [];
function mockModule(name) {
  if (name === "@/lib/trpc") return `export { trpc } from ${JSON.stringify(host)};`;
  if (name === "@/_core/hooks/useAuth") return 'export const useAuth = () => ({user:{id:1,role:"user"}});';
  if (name === "wouter") return 'export const useLocation = () => ["/fabrica",()=>{}]; export const useSearch = () => "setor=faturamento";';
  if (name === "@/components/DashboardLayout") return 'export default function Layout({children}) { return children; }';
  if (name === "@/components/ui/select") return `
    import React from "react";
    export function Select({children,value,onValueChange}) {
      return React.createElement("select",{value,onChange:e=>onValueChange?.(e.target.value)},children);
    }
    export function SelectItem({children,value}) { return React.createElement("option",{value},children); }
    export function SelectValue() { return null; }
    export function SelectTrigger() { return null; }
    export function SelectContent({children}) { return children; }
  `;
  return 'export default function Child() { return null; }';
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fabrica-pra-dom-"));
  let server;
  let browser;
  try {
    const result = await build({
      absWorkingDir: root,
      entryPoints: [host], bundle: true, write: false, format: "iife", platform: "browser",
      jsx: "automatic", define: { "process.env.NODE_ENV": '"test"' },
      tsconfig: path.join(root, "tsconfig.json"),
      plugins: [{ name: "pra-synthetic-only", setup(build) {
        build.onResolve({ filter: /^(wouter|@\/lib\/trpc|@\/_core\/hooks\/useAuth|@\/components\/DashboardLayout|@\/components\/ui\/select|@\/components\/faturamento\/(FabricaPainelTvModal|FabricaReuniaoMatinalPanel|PainelLotesSadtLimpeza))$/ }, args => ({ path: args.path, namespace: "pra-mock" }));
        build.onLoad({ filter: /.*/, namespace: "pra-mock" }, args => ({ contents: mockModule(args.path), loader: "js", resolveDir: root }));
      } }],
    });
    fs.writeFileSync(path.join(tmp, "bundle.js"), result.outputFiles[0].contents);
    server = http.createServer((req, res) => {
      if (req.url === "/bundle.js") {
        res.setHeader("Content-Type", "application/javascript"); res.end(result.outputFiles[0].contents);
      } else if (req.url === "/") {
        res.setHeader("Content-Type", "text/html");
        res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>PR A — host sintético offline</title><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
      } else { res.statusCode = 404; res.end(); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const { default: puppeteer } = await import("puppeteer");
    browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", request => {
      if (request.url().startsWith(origin + "/") || request.url().startsWith("data:")) request.continue();
      else { forbiddenRequests++; blockedUrls.push(request.url()); request.abort(); }
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(origin, { waitUntil: "networkidle0" });
    const readCards = () => page.$$eval('[aria-label^="Resumo hospitalar:"]', nodes => nodes.map(n => n.textContent).join("|"));
    const waitText = text => page.waitForFunction(t => Array.from(document.querySelectorAll('[aria-label^="Resumo hospitalar:"]')).some(n => n.textContent.includes(t)), { timeout: 10000 }, text);
    const waitRequests = count => page.waitForFunction(n => window.PRA?.requests().length >= n, { timeout: 10000 }, count);
    await waitRequests(1);
    assert.match(await readCards(), /Carregando\.\.\./);
    assert.doesNotMatch(await readCards(), /Fila:|Em curso:|R\$|Indisponível/);
    console.log("PASS initial_loading_no_fake_zero");

    await page.evaluate(() => window.PRA.reject(0));
    await waitText("Indisponível");
    assert.match(await page.$eval('[role="alert"]', n => n.textContent), /isso não significa zero contas/);
    assert.doesNotMatch(await page.$eval("body", n => n.textContent), /token_sintetico_NAO_EXIBIR|SELECT|paciente_sintetico/);
    await page.evaluate(() => Array.from(document.querySelectorAll("button")).find(n => n.textContent.trim() === "Tentar novamente").click());
    await waitRequests(2);
    assert.match(await readCards(), /Carregando\.\.\./);
    await page.evaluate(() => window.PRA.resolve(1, 0));
    await waitText("Fila: 0");
    assert.match(await readCards(), /R\$\s*0,00/);
    assert.match(await page.$eval("body", n => n.textContent), /Esteira de Setores \(0\)/);
    console.log("PASS sanitized_error_real_retry_recovers_real_zero");

    await page.evaluate(() => window.PRA.refetch());
    await waitRequests(3);
    await waitText("Carregando...");
    assert.doesNotMatch(await readCards(), /Fila:|Em curso:|R\$/);
    await page.evaluate(() => window.PRA.resolve(2, 73));
    await waitText("Fila: 73");
    await page.evaluate(() => window.PRA.refetch());
    await waitRequests(4);
    await waitText("Carregando...");
    await page.evaluate(() => window.PRA.reject(3));
    await waitText("Indisponível");
    assert.doesNotMatch(await readCards(), /73|7\.300/);
    console.log("PASS background_refetch_and_error_hide_cached_values");

    // Dispara recortes novos enquanto a resposta anterior ainda está pendente.
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll("select")).find(n => n.textContent.includes("Todos os Hospitais"));
      select.value = "20"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitRequests(5);
    await page.evaluate(() => {
      const select = Array.from(document.querySelectorAll("select")).find(n => n.textContent.includes("Todos os Hospitais"));
      select.value = "21"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitRequests(6);
    await page.evaluate(() => window.PRA.resolve(4, 876543));
    await waitText("Carregando...");
    assert.doesNotMatch(await readCards(), /876543|87\.654/);
    await page.evaluate(() => window.PRA.resolve(5, 19));
    await waitText("Fila: 19");
    assert.match(await page.$eval("body", n => n.textContent), /Esteira de Setores \(19\)/);
    console.log("PASS hospital_switch_late_previous_response_not_displayed");

    await page.evaluate(() => {
      const input = document.querySelector('input[type="month"]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(input, "2026-10"); input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await waitRequests(7);
    await waitText("Carregando...");
    assert.doesNotMatch(await readCards(), /Fila: 19/);
    await page.evaluate(() => window.PRA.resolve(6, 8));
    await waitText("Fila: 8");
    const requests = await page.evaluate(() => window.PRA.requests());
    assert.equal(requests.at(-1).input.escopoAtendimento, "hospitalar");
    assert.equal(requests.at(-1).input.hospitalEstabelecimentoId, 21);
    assert.equal(requests.at(-1).input.competenciaFaturamento, "2026-10");
    console.log("PASS competence_changes_query_key_and_hides_previous_counts");

    assert.equal(await page.evaluate(() => window.PRA.mutations()), 0);
    assert.equal(forbiddenRequests, 0, JSON.stringify(blockedUrls));
    // Chromium pode requisitar favicon no próprio host; não é erro de produto.
    assert.deepEqual(errors.filter(e => !e.includes("404 (Not Found)")), []);
    console.log("PASS zero_mutations_external_requests_react_errors");
    console.log("RESULT GREEN");
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

import { describe, expect, it } from "vitest";
import { build } from "esbuild";
import puppeteer from "puppeteer";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

/** Não inicia backend/servidor HTTP. HTML e toda API são respostas interceptadas. */
describe("PR200 — UI XML puro em Chromium, dados fictícios", () => {
  it("modo é opt-in, suprime fast-track, apresenta pendente e descarta arquivo após sucesso", async () => {
    const root = path.resolve(import.meta.dirname, "..");
    const privado = "/home/ubuntu/private/reconcile-six-20261118/pr200";
    await mkdir(privado, { recursive: true, mode: 0o700 });
    const bundle = await build({
      stdin: { contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
        import { httpBatchLink } from '@trpc/client';
        import superjson from 'superjson';
        import { trpc } from './client/src/lib/trpc';
        import Panel from './client/src/components/EsteiraAmbulatorialPanel';
        const queryClient = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
        const client = trpc.createClient({links:[httpBatchLink({url:'/api/trpc',transformer:superjson})]});
        createRoot(document.getElementById('root')).render(<trpc.Provider client={client} queryClient={queryClient}>
          <QueryClientProvider client={queryClient}><Panel hospitais={[{id:3,nome:'Hospital fictício PR200'}]}
          convenios={[{id:55,nome:'Operadora fictícia PR200',estabelecimentoId:3}]}
          hospitalFiltroGlobal="3" convenioFiltroGlobal="todos" /></QueryClientProvider></trpc.Provider>);
      `, resolveDir: root, sourcefile: "pr200-fixture.tsx", loader: "tsx" },
      absWorkingDir: root, bundle: true, write: false, platform: "browser", format: "iife",
      jsx: "automatic", alias: { "@": path.join(root, "client/src") },
      define: { "process.env.NODE_ENV": '"production"' },
    });
    const html = `<html><meta charset="utf-8"><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
    const xmlPath = path.join(privado, "ui-ficticio.xml");
    await writeFile(xmlPath, "<mensagemTISS><loteGuias><numeroLote>LOTE-FICTICIO</numeroLote></loteGuias></mensagemTISS>");
    const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", pipe: true, headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-component-update",
        "--disable-sync", "--no-first-run", "--host-resolver-rules=MAP * ~NOTFOUND"] });
    const mutations: any[] = [];
    const queries: any[] = [];
    const errors: string[] = [];
    const unexpected: string[] = [];
    let imported = false;
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 900 });
      page.on("pageerror", err => errors.push(String(err)));
      await page.setRequestInterception(true);
      page.on("request", async req => {
        const url = new URL(req.url());
        if (url.origin !== "http://127.0.0.1:40000") { unexpected.push(url.origin); await req.abort(); return; }
        if (url.pathname === "/") { await req.respond({ status: 200, contentType: "text/html", body: html }); return; }
        if (url.pathname === "/favicon.ico") { await req.respond({ status: 204 }); return; }
        if (!url.pathname.startsWith("/api/trpc/")) { unexpected.push(url.pathname); await req.abort(); return; }
        const names = url.pathname.slice("/api/trpc/".length).split(",");
        const input = JSON.parse(req.postData() || url.searchParams.get("input") || "{}");
        const responses = names.map((name, i) => {
          const value = input[String(i)]?.json || {};
          let data: any;
          if (name === "fabricaFaturamento.importarLoteAmbulatorialXml") {
            mutations.push(value); imported = true;
            data = { sucesso: true, entradaPuraSemComparativos: value.entradaPuraSemComparativos,
              guiasPendentes: value.entradaPuraSemComparativos ? 1 : 0, totalGuias: 1, guiasConformes: value.entradaPuraSemComparativos ? 0 : 1,
              guiasDivergentes: 0, enviadoDiretoConvenio: !value.entradaPuraSemComparativos, numeroLote: "LOTE-FICTICIO", valorTotalLote: 25,
              mensagem: "Importação fictícia concluída", totalItens: 1 };
          } else if (name === "fabricaFaturamento.listarContas") {
            queries.push(value);
            data = { total: imported ? 1 : 0, contas: imported ? [{ id: 1, numeroLote: "LOTE-FICTICIO", numeroGuia: "GUIA-FICTICIA",
              nomePaciente: "Beneficiário fictício", hospitalEstabelecimentoId: 3, hospitalNome: "Hospital fictício PR200",
              convenioId: 55, convenioNome: "Operadora fictícia PR200", statusAuditoriaRegras: "pendente", totalDivergenciasRegras: 0,
              setorAtual: "faturamento", statusSetor: "fila", valorFaturadoFinal: 25, totalItensXml: 1 }] : [] };
          } else if (name === "fabricaFaturamento.resumoLotesAmbulatoriais") {
            data = { lotes: imported ? [{ numeroLote: "LOTE-FICTICIO", hospitalEstabelecimentoId: 3,
              hospitalNome: "Hospital fictício PR200", convenioId: 55, convenioNome: "Operadora fictícia PR200",
              competencia: "2026/11", arquivoXmlFinalId: 100, totalGuias: 1, valorTotalLote: 25,
              guiasConformes: 0, guiasRevisadas: 0, guiasDivergentes: 0, guiasInelegiveis: 1, statusLote: "pendente" }] : [],
              totalLotes: imported ? 1 : 0, totalGuiasGeral: imported ? 1 : 0, valorTotalGeral: imported ? 25 : 0, totalGuiasDivergentesGeral: 0 };
          } else { unexpected.push(name); data = {}; }
          return { result: { data: { json: data } } };
        });
        await req.respond({ status: 200, contentType: "application/json", body: JSON.stringify(responses) });
      });
      await page.goto("http://127.0.0.1:40000/", { waitUntil: "networkidle0" });
      const labels = () => page.evaluate(() => Array.from(document.querySelectorAll('form input[type="checkbox"]')).map(el => ({
        checked: (el as HTMLInputElement).checked, disabled: (el as HTMLInputElement).disabled,
      })));
      expect(await labels()).toEqual([{ checked: false, disabled: false }, { checked: true, disabled: false }, { checked: false, disabled: false }]);
      await page.click('form input[type="checkbox"]');
      expect(await labels()).toEqual([{ checked: true, disabled: false }, { checked: false, disabled: true }, { checked: false, disabled: true }]);
      const file = await page.$('input[type="file"]');
      await file!.uploadFile(xmlPath);
      await page.click('button[type="submit"]');
      await page.waitForFunction(() => document.body.innerText.includes("pendentes (XML puro)")
        && document.body.innerText.includes("Pendente — não validada") && document.body.innerText.includes("inelegível(is) para envio"));
      expect(mutations).toHaveLength(1);
      expect(mutations[0]).toMatchObject({ hospitalEstabelecimentoId: 3, entradaPuraSemComparativos: true,
        enviarDiretoSeConforme: false, exigirSenhaSadt: false, nomeArquivo: "ui-ficticio.xml" });
      expect(queries.some(q => q.statusAuditoriaRegras === "pendente")).toBe(true);
      expect(await page.$eval('input[type="file"]', el => (el as HTMLInputElement).files!.length)).toBe(0);
      const body = await page.$eval("body", el => el.innerText);
      expect(body).toContain("Em Faturamento (Pendente)");
      expect(body).not.toContain("100% Conforme Regras");
      expect(body).not.toContain("Justificar / Liberar Selecionadas");
      expect(body).not.toContain("Enviar Lote ao Convênio");
      const badges = await page.$$eval('[data-slot="badge"]', els => els.map(el => el.textContent?.trim()));
      expect(badges).toContain("Pendente");
      expect(badges).not.toContain("100% OK");
      expect(await page.$$('table tbody input[type="checkbox"]')).toHaveLength(1);
      expect(await page.$$eval('table tbody input[type="checkbox"]', els => els.every(el => (el as HTMLInputElement).disabled))).toBe(true);
      await page.click('table thead input[type="checkbox"]');
      expect(await page.$eval("body", el => el.innerText)).not.toContain("Justificar / Liberar Selecionadas");
      await page.evaluate(() => {
        const label = Array.from(document.querySelectorAll("span")).find(el => el.textContent === "Lote #LOTE-FICTICIO");
        if (!label) throw new Error("Resumo do lote fictício não encontrado");
        (label as HTMLElement).click();
      });
      await page.waitForFunction(() => document.body.innerText.includes("Filtrado: Lote #LOTE-FICTICIO"));
      expect(queries.at(-1)).toMatchObject({ hospitalEstabelecimentoId: 3, convenioId: 55,
        numeroLote: "LOTE-FICTICIO", competenciaAmbulatorial: "2026/11", arquivoXmlFinalId: 100 });
      expect(queries.at(-1).statusAuditoriaRegras).not.toBe("divergente");
      await page.screenshot({ path: path.join(privado, "ui-pendente.png"), fullPage: true });
      await page.click('form input[type="checkbox"]');
      expect(await labels()).toEqual([{ checked: false, disabled: false }, { checked: true, disabled: false }, { checked: false, disabled: false }]);
      await file!.uploadFile(xmlPath);
      await page.click('button[type="submit"]');
      await page.waitForFunction(() => (document.querySelector('input[type="file"]') as HTMLInputElement).files!.length === 0);
      expect(mutations).toHaveLength(2);
      expect(mutations[1]).toMatchObject({ entradaPuraSemComparativos: false, enviarDiretoSeConforme: true });
      expect(errors).toEqual([]);
      expect(unexpected).toEqual([]);
      await writeFile(path.join(privado, "ui-evidencias.json"), JSON.stringify({ apiInterceptada: true, semBackend: true,
        chromium: await browser.version(), transporte: "pipe", resumoPendenteExercitado: true,
        mutacoes: mutations.map(({ conteudoBase64, ...campos }) => campos), queries: queries.length,
        pageErrors: errors.length, requisicoesInesperadas: unexpected }, null, 2));
    } finally { await browser.close(); }
  }, 60000);
});

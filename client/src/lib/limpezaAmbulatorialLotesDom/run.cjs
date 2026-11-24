"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const esbuild = require("esbuild");
// Infraestrutura Chromium já instalada no projeto (mesmo pipe dos testes DOM existentes).
const puppeteer = require("puppeteer");
const ROOT = path.resolve(__dirname, "../../../..");
const OUT = process.env.LIMPEZA_DOM_OUT;
if (
  process.env.NODE_ENV !== "test" ||
  !OUT ||
  !process.env.NODE_OPTIONS?.includes("network-guard.cjs") ||
  ["DATABASE_URL", "APP_DATABASE_URL", "DBURL", "APPDBURL"].some(
    k => process.env[k]
  )
)
  throw Error("OFFLINE_ENV_REQUIRED");
fs.mkdirSync(OUT, { recursive: true });
const entry = `import React,{useState,useRef,useSyncExternalStore} from 'react';import{createRoot}from'react-dom/client';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';
import Panel from './client/src/components/faturamento/PainelLotesAmbulatoriaisLimpeza';import{control}from'./client/src/lib/limpezaAmbulatorialLotesDom/transport';
import {criarEpochsAmbulatoriais} from './client/src/lib/esteiraAmbulatorialCorretiva';
const qc=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false},mutations:{retry:false}}});const epochs=criarEpochsAmbulatoriais(qc);window.review={...control,qc,epochs};
function Fixture(){useSyncExternalStore(epochs.subscribe,epochs.snapshot,epochs.snapshot);const[f,setF]=useState({hospitalFiltro:'1',convenioFiltro:'todos',competenciaFiltro:'2026-11',tipoAtendimentoFiltro:'todos'});const[g,setG]=useState(0);const gen=useRef(0);const[shown,setShown]=useState(true);const[names,setNames]=useState(true);window.review.filters=p=>{gen.current++;setG(gen.current);setF(x=>({...x,...p}));};window.review.hide=()=>setShown(false);window.review.show=()=>setShown(true);window.review.names=setNames;return shown?<Panel {...f} hospitais={names?[{id:1,nome:'Hospital Fictício Aurora'},{id:2,nome:'Hospital Fictício Horizonte'}]:[]} convenios={names?[{id:56,nome:'Convênio Fictício Azul'},{id:57,nome:'Convênio Fictício Verde'}]:[]} contexto={String(g)} queryScope={epochs.queryScope()} validarResumo={key=>{const q=qc.getQueryCache().find({queryKey:key,exact:true});return !!q&&!q.state.isInvalidated&&epochs.frescaNoQueryScope(q.queryHash);}} validarContexto={()=>g===gen.current}/>:null;}
createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><Fixture/></QueryClientProvider>);`;
const plugin = {
  name: "limpeza-offline-boundaries",
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/trpc$/ }, () => ({
      path: __dirname + "/transport.tsx",
    }));
    b.onResolve({ filter: /^sonner$/ }, () => ({
      path: "toast",
      namespace: "offline",
    }));
    b.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
      contents: `import{state}from'./client/src/lib/limpezaAmbulatorialLotesDom/transport';export const toast={success:m=>state.toasts.push(m),error:m=>state.toasts.push(m)};`,
      loader: "tsx",
      resolveDir: ROOT,
    }));
  },
};
(async () => {
  console.log(
    "Compilando TSX real + React + Radix + TanStack com tRPC sintético"
  );
  const bundle = await esbuild.build({
    stdin: { contents: entry, loader: "tsx", resolveDir: ROOT },
    absWorkingDir: ROOT,
    tsconfig: ROOT + "/tsconfig.json",
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    plugins: [plugin],
    logLevel: "silent",
  });
  const pnpm = fs.realpathSync(ROOT + "/node_modules/.pnpm");
  const tw = fs.readdirSync(pnpm).find(p => p.startsWith("@tailwindcss+node@"));
  const { compile } = require(
    path.join(pnpm, tw, "node_modules/@tailwindcss/node/dist/index.js")
  );
  const files = [
    "components/faturamento/PainelLotesAmbulatoriaisLimpeza",
    "components/ui/dialog",
    "components/ui/button",
    "components/ui/card",
    "components/ui/badge",
    "components/ui/input",
    "components/ui/label",
    "components/ui/checkbox",
  ];
  const candidates = files.flatMap(f =>
    [
      ...fs
        .readFileSync(ROOT + "/client/src/" + f + ".tsx", "utf8")
        .matchAll(/[A-Za-z0-9_:[\].%\/-]+/g),
    ].map(m => m[0])
  );
  const compiler = await compile(
    fs.readFileSync(ROOT + "/client/src/index.css", "utf8"),
    { base: ROOT + "/client/src", onDependency: () => {} }
  );
  const css = compiler.build(candidates);
  fs.writeFileSync(OUT + "/dom-bundle.js", bundle.outputFiles[0].text);
  fs.writeFileSync(OUT + "/app.css", css);
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium",
    pipe: true,
    headless: true,
    userDataDir: OUT + "/chrome",
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-default-apps",
      "--disable-extensions",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  let page;
  const results = [],
    errors = [],
    requests = [];
  const wait = () => new Promise(r => setTimeout(r, 100));
  const fresh = async (initial = {}) => {
    if (page) await page.close();
    page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setViewport({ width: 1440, height: 1050 });
    page.on("pageerror", e => errors.push(String(e)));
    await page.setRequestInterception(true);
    page.on("request", r => {
      requests.push(r.url());
      r.abort();
    });
    await page.setContent(
      '<html lang="pt-BR"><body><aside style="padding:14px;background:#fff3cd;color:#333;font-weight:600">PRÉVIA PRIVADA · DADOS TOTALMENTE FICTÍCIOS · SEM API/BANCO/TRANSMISSÃO</aside><main style="padding:24px"><div id="root"></div></main></body></html>'
    );
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.waitForFunction(() => !!window.review);
    await wait();
    if (Object.keys(initial).length) {
      await page.evaluate(initial => {
        Object.assign(window.review.state, initial);
        void window.review.qc.invalidateQueries();
      }, initial);
      await wait();
    }
  };
  const click = async text => {
    await page.evaluate(text => {
      const b = [...document.querySelectorAll("button")].find(
        b => b.textContent.trim() === text
      );
      if (!b) throw Error("BUTTON_MISSING_" + text);
      b.click();
    }, text);
    await wait();
  };
  const enabled = text =>
    page.evaluate(text => {
      const b = [...document.querySelectorAll("button")].find(
        b => b.textContent.trim() === text
      );
      if (!b) throw Error("BUTTON_MISSING_" + text);
      return !b.disabled;
    }, text);
  const input = async value => {
    await page.evaluate(value => {
      const e = document.querySelector(
        'input[aria-label="Protocolo externo real do lote"]'
      );
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      ).set.call(e, value);
      e.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
    await wait();
  };
  const check = async () => {
    await page.evaluate(() =>
      document
        .querySelector(
          '[aria-label="Declaro envio externo manual já realizado"]'
        )
        .click()
    );
    await wait();
  };
  const snap = () =>
    page.evaluate(() => ({
      text: document.body.innerText,
      calls: window.review.state.calls,
      reads: window.review.state.reads,
      invalidations: window.review.state.invalidations,
      toasts: window.review.state.toasts,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
    }));
  const record = async name => {
    results.push({ case: name, ...(await snap()) });
    console.log("PASS " + name);
  };
  const filters = async p => {
    await page.evaluate(p => window.review.filters(p), p);
    await wait();
  };
  const open = () => click("Revisar lote #FICTICIO-1");
  const chooseClean = () => click("Concluir limpeza de todo o lote");
  const chooseSend = () => click("Registrar envio externo manual");
  const confirmClean = "Confirmar conclusão da limpeza";
  const confirmSend = "Confirmar registro manual do envio";
  const reviews = async () =>
    (await snap()).reads.filter(x =>
      x.endpoint.endsWith("revisaoLoteAmbulatorialLimpeza")
    );
  try {
    await fresh();
    let s = await snap();
    assert(s.text.includes("Hospital Fictício Aurora"));
    assert(s.text.includes("Convênio Fictício Azul"));
    assert(s.text.includes("1825") === false);
    assert(s.text.includes("R$ 1.825,30"));
    assert(s.text.includes("9 itens"));
    assert.equal(s.calls.length, 0);
    await page.evaluate(() =>
      document.querySelector('[data-slot="card"]').click()
    );
    await wait();
    assert.equal((await snap()).dialogs, 0);
    assert.equal((await reviews()).length, 0);
    assert.equal(s.reads[0].input.competencia, "2026/11");
    await record(
      "cards informativos; nomes aux, agregados, status, competência normalizada; nenhum efeito ao clicar no card"
    );
    await open();
    assert((await snap()).text.includes("a".repeat(64)));
    assert.equal(await enabled("Registrar envio externo manual"), false);
    await chooseSend();
    assert.equal((await snap()).calls.length, 0);
    await chooseClean();
    const count = (await reviews()).length;
    await click(confirmClean);
    s = await snap();
    assert.equal(s.calls.length, 1);
    assert.deepEqual(s.calls[0].input, {
      hospitalEstabelecimentoId: 1,
      convenioId: 56,
      numeroLote: "FICTICIO-1",
      competencia: "2026/11",
      tipoAtendimento: "ambulatorio_sadt",
      arquivoXmlFinalId: 11,
      revisaoEsperada: "a".repeat(64),
    });
    assert.equal((await reviews()).length, count);
    assert.equal(s.dialogs, 0);
    for (const end of [
      "resumoLotesAmbulatoriaisLimpeza",
      "revisaoLoteAmbulatorialLimpeza",
      "resumoSetores",
      "listarContas",
    ])
      assert(s.invalidations.includes("fabricaFaturamento." + end));
    assert(!s.text.includes("PRIVATE INTERNAL"));
    await record(
      "conclusão integral usa exatamente hash apresentado, sem revisão silenciosa, fecha e invalida resumo/revisão/setores/contas"
    );
    await open();
    assert.equal((await reviews()).length, count + 1);
    assert((await snap()).text.includes("b".repeat(64)));
    await chooseSend();
    assert.equal(await enabled(confirmSend), false);
    await input("EXT-FICTICIO-123");
    assert.equal(await enabled(confirmSend), false);
    await check();
    await input("x");
    assert.equal(await enabled(confirmSend), false);
    await input("  EXT-FICTICIO-123  ");
    assert.equal(await enabled(confirmSend), true);
    const before = (await reviews()).length;
    await click(confirmSend);
    s = await snap();
    assert.equal(s.calls.length, 2);
    assert.deepEqual(s.calls[1].input, {
      hospitalEstabelecimentoId: 1,
      convenioId: 56,
      numeroLote: "FICTICIO-1",
      competencia: "2026/11",
      tipoAtendimento: "ambulatorio_sadt",
      arquivoXmlFinalId: 11,
      revisaoEsperada: "b".repeat(64),
      metodoEnvioConvenio: "manual",
      confirmacaoEnvioExterno: true,
      protocoloEnvio: "EXT-FICTICIO-123",
    });
    assert.equal((await reviews()).length, before);
    assert.equal(s.dialogs, 0);
    await record(
      "envio exige nova revisão, protocolo e declaração; payload manual integral correto sem transmissão"
    );
    for (const reason of [
      "Aprovação externa IPASGO acima de R$ 800 ausente ou obsoleta.",
      "Há divergências de auditoria no lote.",
      "Uma ou mais guias estão em outro setor.",
    ]) {
      await fresh({
        reviewOverride: {
          podeConcluir: false,
          podeRegistrarEnvio: false,
          bloqueiosLimpeza: [reason],
          bloqueiosEnvio: [reason],
        },
      });
      await open();
      assert((await snap()).text.includes(reason));
      assert.equal(await enabled("Concluir limpeza de todo o lote"), false);
      assert.equal(await enabled("Registrar envio externo manual"), false);
      await chooseClean();
      await chooseSend();
      assert.equal((await snap()).calls.length, 0);
      await record("bloqueio integral: " + reason);
    }
    await fresh({ concluded: true });
    await open();
    await chooseSend();
    await input("EXT-NÃO-HERDAR");
    await check();
    await click("Cancelar");
    await open();
    await chooseSend();
    assert.equal(
      await page.$eval(
        'input[aria-label="Protocolo externo real do lote"]',
        e => e.value
      ),
      ""
    );
    assert.equal(
      await page.$eval(
        '[aria-label="Declaro envio externo manual já realizado"]',
        e => e.getAttribute("aria-checked")
      ),
      "false"
    );
    await record(
      "fechar/reabrir limpa protocolo e declaração e busca revisão fresca"
    );
    for (const patch of [
      { hospitalFiltro: "2" },
      { convenioFiltro: "57" },
      { competenciaFiltro: "2026-12" },
      { tipoAtendimentoFiltro: "pronto_socorro" },
    ]) {
      await fresh({ holdReviews: true });
      await open();
      await filters(patch);
      await page.evaluate(() => window.review.resolveReview());
      await wait();
      assert.equal((await snap()).dialogs, 0);
      assert.equal((await snap()).calls.length, 0);
      await record(
        "resposta revisão tardia ignorada após filtro " + JSON.stringify(patch)
      );
    }
    await fresh({ holdReviews: true });
    await open();
    await click("Cancelar");
    await click("Revisar lote #FICTICIO-2");
    await page.evaluate(() => window.review.resolveReview(0));
    await wait();
    s = await snap();
    assert.equal(s.dialogs, 1);
    assert(s.text.includes("Lote #FICTICIO-2"));
    assert(!s.text.includes("a".repeat(64)));
    await page.evaluate(() =>
      window.review.resolveReview(0, { revisaoEsperada: "d".repeat(64) })
    );
    await wait();
    assert((await snap()).text.includes("d".repeat(64)));
    await chooseClean();
    await click(confirmClean);
    assert.equal((await snap()).calls[0].input.numeroLote, "FICTICIO-2");
    assert.equal((await snap()).calls[0].input.revisaoEsperada, "d".repeat(64));
    await record(
      "troca lote e revisão antiga não deslocam identidade nem hash do novo modal"
    );
    await fresh({ holdReviews: true });
    await open();
    await filters({ hospitalFiltro: "2" });
    await filters({ hospitalFiltro: "1" });
    await page.evaluate(() => window.review.resolveReview());
    await wait();
    assert.equal((await snap()).dialogs, 0);
    await record("filtro A-B-A não ressuscita consentimento antigo");
    await fresh({ holdReviews: true });
    await open();
    await click("Cancelar");
    await open();
    assert.equal((await reviews()).length, 2);
    await page.evaluate(() =>
      window.review.resolveReview(0, { revisaoEsperada: "c".repeat(64) })
    );
    await wait();
    assert(!(await snap()).text.includes("c".repeat(64)));
    await page.evaluate(() =>
      window.review.resolveReview(0, { revisaoEsperada: "d".repeat(64) })
    );
    await wait();
    assert((await snap()).text.includes("d".repeat(64)));
    await record(
      "fechar/reabrir mesma identidade cancela leitura anterior e não deduplica Promise obsoleta"
    );

    for (const action of ["resolveMutation", "rejectMutation"]) {
      await fresh({ holdMutations: true });
      await open();
      await chooseClean();
      await page.evaluate(text => {
        const b = [...document.querySelectorAll("button")].find(
          b => b.textContent.trim() === text
        );
        b.click();
        b.click();
      }, confirmClean);
      await wait();
      assert.equal((await snap()).calls.length, 1);
      assert((await snap()).text.includes("não aborta"));
      await click("Cancelar");
      await click("Revisar lote #FICTICIO-2");
      assert.equal(await enabled("Concluir limpeza de todo o lote"), false);
      await page.evaluate(action => window.review[action](), action);
      await wait();
      await wait();
      s = await snap();
      assert.equal(s.dialogs, 1);
      assert(s.text.includes("Lote #FICTICIO-2"));
      assert.equal(await enabled("Concluir limpeza de todo o lote"), false);
      assert.equal(s.calls.length, 1);
      assert.equal(s.toasts.length, 0);
      await record(
        "cancelamento lógico + duplo clique; " +
          action +
          " antigo não fecha/habilita revisão nova aberta durante mutação"
      );
    }
    await fresh({ holdMutations: true, concluded: true });
    await open();
    await chooseSend();
    await input("EXT-CAPTURADO-1");
    await check();
    await click(confirmSend);
    assert.equal(
      await page.$eval(
        'input[aria-label="Protocolo externo real do lote"]',
        e => e.disabled
      ),
      true
    );
    await click("Cancelar");
    await filters({ hospitalFiltro: "2" });
    await open();
    assert.equal(await enabled("Registrar envio externo manual"), false);
    await page.evaluate(() => window.review.resolveMutation());
    await wait();
    assert.equal((await snap()).dialogs, 1);
    assert.equal(await enabled("Registrar envio externo manual"), false);
    assert.equal(
      (await snap()).calls[0].input.protocoloEnvio,
      "EXT-CAPTURADO-1"
    );
    assert(!(await snap()).text.includes("EXT-CAPTURADO-1"));
    await record(
      "protocolo capturado da origem correta, input bloqueado durante mutação, callback não habilita nem herda protocolo em modal novo"
    );
    await fresh({ mutationError: "CONFLICT" });
    await open();
    await chooseClean();
    await click(confirmClean);
    s = await snap();
    assert.equal(s.dialogs, 0);
    assert(s.text.includes("Atualize os lotes e revise novamente"));
    assert(!s.text.includes("SELECT secret"));
    assert.equal(s.calls.length, 1);
    await wait();
    assert.equal((await snap()).calls.length, 1);
    assert.equal(await enabled("Revisar lote #FICTICIO-1"), false);
    await open();
    assert.equal((await snap()).dialogs, 0);
    await click("Atualizar lotes");
    assert.equal(await enabled("Revisar lote #FICTICIO-1"), true);
    await record(
      "CONFLICT fecha confirmação, exige atualizar/revisar, sanitiza e nunca retry"
    );
    for (const setup of [
      { failList: true },
      { empty: true },
      { holdList: true },
    ]) {
      await fresh(setup);
      s = await snap();
      if (setup.failList) {
        assert(s.text.includes("totais estão indisponíveis"));
        assert(!s.text.includes("0 lote(s)"));
        assert(!s.text.includes("Nenhum lote"));
        assert(!s.text.includes("SELECT secret"));
      } else if (setup.empty) assert(s.text.includes("Nenhum lote encontrado"));
      else assert(s.text.includes("Carregando lotes e totais"));
      await record("estado distinto da query " + JSON.stringify(setup));
    }
    await fresh({ failReview: true });
    await open();
    s = await snap();
    assert(s.text.includes("Não foi possível obter"));
    assert(!s.text.includes("SELECT secret"));
    assert(!s.text.includes("a".repeat(64)));
    await record(
      "erro interno revisão não vaza SQL/URL nem habilita ação/hash"
    );
    await fresh({
      reviewOverride: {
        identidade: {
          hospitalEstabelecimentoId: 99,
          convenioId: 99,
          numeroLote: "OUTRO",
          competencia: "2026/11",
          tipoAtendimento: "ambulatorio_sadt",
          arquivoXmlFinalId: 99,
        },
      },
    });
    await open();
    assert((await snap()).text.includes("não corresponde ao lote"));
    assert.equal((await snap()).calls.length, 0);
    await record("revisão de identidade discrepante bloqueada");
    await fresh({ reviewOverride: { revisaoEsperada: "bad" } });
    await open();
    assert((await snap()).text.includes("está inválida"));
    assert.equal((await snap()).calls.length, 0);
    await record("hash incompleto bloqueia revisão e capacidades");
    await fresh({ holdReviews: true });
    await open();
    await page.evaluate(() => window.review.hide());
    await wait();
    await page.evaluate(() => window.review.resolveReview());
    await wait();
    assert.equal((await snap()).dialogs, 0);
    await record("unmount invalida resposta de revisão");
    await fresh();
    await page.evaluate(() => window.review.names(false));
    await wait();
    assert((await snap()).text.includes("Hospital #1"));
    assert((await snap()).text.includes("Convênio #56"));
    await record("fallback de nomes usa IDs autorizados");
    await fresh();
    await filters({
      tipoAtendimentoFiltro: "pronto_socorro",
      competenciaFiltro: "2026/11",
    });
    await open();
    await chooseClean();
    await click(confirmClean);
    assert.equal(
      (await snap()).calls[0].input.tipoAtendimento,
      "pronto_socorro"
    );
    assert.equal((await snap()).calls[0].input.competencia, "2026/11");
    await record(
      "PS preservado, competência YYYY/MM preservada e sem contaIds"
    );
    await fresh({ concluded: true });
    await open();
    await chooseSend();
    await input("EXT-FICTICIO-ATUAL");
    await check();
    await page.evaluate(text => {
      document
        .querySelector(
          '[aria-label="Declaro envio externo manual já realizado"]'
        )
        .click();
      [...document.querySelectorAll("button")]
        .find(b => b.textContent.trim() === text)
        .click();
    }, confirmSend);
    await wait();
    assert.equal((await snap()).calls.length, 0);
    await record(
      "retirada da declaração e confirmar no mesmo tick não reutilizam consentimento do render anterior"
    );
    await fresh();
    await open();
    await chooseClean();
    await page.evaluate(text => {
      window.review.filters({ hospitalFiltro: "2" });
      window.review.filters({ hospitalFiltro: "1" });
      [...document.querySelectorAll("button")]
        .find(b => b.textContent.trim() === text)
        .click();
    }, confirmClean);
    await wait();
    assert.equal((await snap()).calls.length, 0);
    await record(
      "guarda síncrona do pai bloqueia filtro A-B-A e confirmação no mesmo tick"
    );
    await fresh({ concluded: true });
    await open();
    await chooseSend();
    await page.screenshot({
      path: OUT + "/registro-manual-ficticio.png",
      fullPage: true,
    });
    await fresh();
    await page.screenshot({
      path: OUT + "/painel-lotes-ficticios.png",
      fullPage: true,
    });
    await open();
    await chooseClean();
    await page.screenshot({
      path: OUT + "/revisao-lote-ficticio.png",
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    fs.writeFileSync(
      OUT + "/dom-evidence.json",
      JSON.stringify({ results, errors, requests }, null, 2) + "\n"
    );
    console.log(
      "Concluído: " +
        results.length +
        " checkpoints; zero rede e zero erros JS."
    );
  } catch (error) {
    fs.writeFileSync(
      OUT + "/dom-failure.json",
      JSON.stringify(
        {
          results,
          errors,
          requests,
          snapshot: page ? await snap() : null,
          error: String(error),
        },
        null,
        2
      ) + "\n"
    );
    throw error;
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error.stack);
  process.exitCode = 1;
});

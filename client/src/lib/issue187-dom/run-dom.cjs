#!/usr/bin/env node
"use strict";
// Adaptado de reports/release5199039/frontend-audit/run-dom.cjs; sem dependências de paths de relatório.
require("./network-guard.cjs");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const ROOT = path.resolve(__dirname, "../../../..");
const req = createRequire(path.join(ROOT, "package.json"));
const esbuild = req("esbuild");
const REF = process.env.ISSUE187_DOM_GIT_REF || "";
const OUT =
  process.env.ISSUE187_DOM_EVIDENCE_DIR ||
  fs.mkdtempSync(path.join(os.tmpdir(), "issue187-dom-"));
const EXPECT_RED = process.env.ISSUE187_DOM_EXPECT_RED === "1";
if (process.env.DATABASE_URL !== "")
  throw new Error("DATABASE_URL must be explicitly empty");
fs.mkdirSync(OUT, { recursive: true });
const source = p =>
  REF
    ? execFileSync("git", ["show", `${REF}:${p}`], {
        cwd: ROOT,
        encoding: "utf8",
      })
    : fs.readFileSync(path.join(ROOT, p), "utf8");
(async () => {
  const { default: puppeteer } = await import(require("node:url").pathToFileURL(req.resolve("puppeteer")).href);
  const bundle = await esbuild.build({
    entryPoints: [path.join(__dirname, "harness.fixture.tsx")],
    write: false,
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    nodePaths: [path.join(ROOT, "node_modules")],
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [
      {
        name: "synthetic-boundaries",
        setup(build) {
          build.onResolve({ filter: /^issue187:/ }, args => ({
            path: {
              "issue187:dialog":
                "client/src/components/glosas/ImportarDecisoesGlosaDialog.tsx",
              "issue187:page": "client/src/pages/AnaliseGlosa.tsx",
              "issue187:extraction": "shared/planilhaDecisoesGlosa.ts",
            }[args.path],
            namespace: "git-or-current",
          }));
          build.onLoad({ filter: /.*/, namespace: "git-or-current" }, args => ({
            loader: args.path.endsWith("tsx") ? "tsx" : "ts",
            resolveDir: path.dirname(path.join(ROOT, args.path)),
            contents: source(args.path),
          }));
          build.onResolve({ filter: /^@\// }, args => {
            if (args.path === "@/lib/trpc")
              return { path: path.join(__dirname, "trpc-boundary.fixture.ts") };
            if (args.path === "@/components/glosas/ImportarDecisoesGlosaDialog")
              return { path: "client/src/components/glosas/ImportarDecisoesGlosaDialog.tsx", namespace: "git-or-current" };
            if (
              [
                "@/_core/hooks/useAuth",
                "@/contexts/EstabelecimentoContext",
                "@/components/DashboardLayout",
              ].includes(args.path)
            )
              return { path: args.path, namespace: "audit-stub" };
            const p = path.resolve(ROOT, "client/src", args.path.slice(2));
            return { path: p + (fs.existsSync(p + ".tsx") ? ".tsx" : ".ts") };
          });
          build.onLoad({ filter: /.*/, namespace: "audit-stub" }, args => ({
            loader: "tsx",
            resolveDir: ROOT,
            contents: args.path.includes("useAuth")
              ? 'export const useAuth = () => ({user: {id: 1, name: "Usuário Sintético"}});'
              : args.path.includes("Estabelecimento")
                ? 'export const useEstabelecimento = () => ({estabelecimentoAtual: {id: 101, nome: "Hospital Sintético A"}});'
                : "export default function Layout({children}) {return <main>{children}</main>;}",
          }));
        },
      },
    ],
  });
  const browser = await puppeteer.launch({
    executablePath: process.env.ISSUE187_DOM_CHROMIUM || "/usr/bin/chromium",
    headless: true,
    pipe: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--no-first-run",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  const evidence = {
    source: REF || "current-worktree",
    synthetic: true,
    tests: [],
    scenarios: {},
    security: {},
    consoleErrors: [],
  };
  let blocked = 0;
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 960 });
    await page.setRequestInterception(true);
    page.on("request", r => {
      blocked++;
      r.abort();
    });
    page.on("pageerror", e => evidence.consoleErrors.push(e.message));
    await page.setContent(
      '<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px sans-serif}button,input{padding:6px;margin:4px}[data-slot=dialog-overlay]{position:fixed;inset:0;background:#ddd}[data-slot=dialog-content]{position:fixed;inset:5% 20%;background:white;padding:24px;overflow:auto;border:2px solid #333}[data-slot=dialog-close]{position:absolute;right:2px;top:2px}svg{height:16px;width:16px}[role=listbox]{background:white;border:1px solid black}</style></head><body><div style="position:fixed;top:4px;left:8px;z-index:99999;background:#ffd;padding:8px">PRÉVIA SINTÉTICA — sem dados reais, sem publicação<br>ISSUE #187 / OFFLINE / CSS DE TESTE (não valida responsividade)</div><div id="root"></div></body></html>'
    );
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const pause = (ms = 100) => new Promise(r => setTimeout(r, ms));
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const api = (method, ...args) =>
      ev(
        (m, a) => {
          window.audit[m](...a);
        },
        method,
        args
      );
    const snap = () => ev(() => window.audit.snapshot());
    const fresh = async props => {
      await api("fresh", props || {});
      await pause(360);
    };
    const upload = async (tag, delayed = false) => {
      await api("upload", tag, "Não", delayed);
      await pause();
    };
    const resolve = async (o = {}) => {
      await api("resolve", o);
      await pause();
    };
    const click = async text => {
      await ev(
        t =>
          [...document.querySelectorAll("button")]
            .find(b => b.textContent.includes(t))
            ?.click(),
        text
      );
      await pause();
    };
    const select = async (index, key) => {
      await ev(
        i => document.querySelectorAll("[role=combobox]")[i].focus(),
        index
      );
      await page.keyboard.press("Space");
      await pause();
      await page.keyboard.press(key);
      await page.keyboard.press("Enter");
      await pause();
    };
    const disabled = s =>
      s.buttons.find(b => b.text.includes("Aplicar"))?.disabled === true;
    const noSuccess = s =>
      !s.toasts.some(t => t.type === "success") &&
      s.imported === 0 &&
      !s.openChanges.includes(false);
    const record = (name, ok, details) => {
      evidence.tests.push({ name, ok: Boolean(ok) });
      evidence.scenarios[name] = details;
      console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
    };
    const test = async (name, fn) => {
      try {
        const [ok, details] = await fn();
        record(name, ok, details);
      } catch (e) {
        record(name, false, { error: e.message, snapshot: await snap() });
      }
    };
    const preview = async tag => {
      await fresh();
      await upload(tag);
      await resolve();
    };
    await pause();
    await test("explicitApply_token_same_payload", async () => {
      await fresh({ convenioInicial: "11" });
      await upload("TOKEN");
      const before = await snap();
      await resolve();
      await click("Aplicar");
      const pending = await snap();
      await resolve();
      const done = await snap();
      const p = pending.calls;
      return [
        before.calls.length === 1 &&
          before.calls[0].payload.aplicar === false &&
          p.length === 2 &&
          p[1].payload.planoPrevio === "opaque:SYNTHETIC:not-decoded" &&
          p[1].payload.estabelecimentoId === p[0].payload.estabelecimentoId &&
          p[1].payload.convenioId === 11 &&
          JSON.stringify(p[1].payload.linhas) ===
            JSON.stringify(p[0].payload.linhas) &&
          pending.imported === 0 &&
          done.imported === 1 &&
          done.toasts.some(t => t.type === "success"),
        { before, pending, done },
      ];
    });
    await test("hospital_after_preview_stale_handlers_sync", async () => {
      await preview("HOSP");
      const handlers = await ev(() => window.audit.capture());
      await api("setProps", { estabelecimentoId: 202 });
      await api("fire", "apply");
      await api("fire", "reanalisar");
      await api("fire", "file", "OLDHANDLER");
      await api("fire", "cancel");
      await pause();
      const s = await snap();
      return [
        s.calls.length === 1 && disabled(s) && !s.openChanges.length,
        { handlers, ...s },
      ];
    });
    await test("convenio_after_preview_requires_new_plan", async () => {
      await preview("CONV");
      await select(0, "ArrowDown");
      await click("Aplicar");
      const invalidated = await snap();
      await click("Reanalisar");
      const pending = await snap();
      await resolve({ planoPrevio: "new-convenio-plan" });
      await click("Aplicar");
      const applied = await snap();
      if (applied.waiting) await resolve();
      return [
        disabled(invalidated) &&
          invalidated.calls.length === 1 &&
          pending.calls[1]?.payload.convenioId === 11 &&
          !pending.calls[1]?.payload.aplicar &&
          applied.calls[2]?.payload.planoPrevio === "new-convenio-plan" &&
          applied.calls[2]?.payload.convenioId === 11,
        { invalidated, pending, applied },
      ];
    });
    for (const stage of ["read", "preview", "apply"])
      for (const scope of ["hospital", "convenio", "file"])
        await test(`${scope}_during_${stage}`, async () => {
          await fresh();
          await upload(`${scope}-${stage}`, stage === "read");
          if (stage === "apply") {
            await resolve();
            await click("Aplicar");
          }
          if (scope === "hospital")
            await api("setProps", { estabelecimentoId: 202 });
          if (scope === "convenio") await api("changeConvenio", "11");
          if (scope === "file") {
            await api("capture");
            await api("fire", "file", "REPLACEMENT");
          }
          await pause();
          const changed = await snap();
          if (stage === "read") {
            await api("releaseRead");
            await pause();
          } else await resolve();
          const late = await snap();
          const expectedCalls =
            scope === "file"
              ? stage === "read"
                ? 1
                : stage === "preview"
                  ? 2
                  : 3
              : stage === "read"
                ? 0
                : stage === "preview"
                  ? 1
                  : 2;
          const oldIgnored =
            late.calls.length === expectedCalls &&
            noSuccess(late) &&
            (scope === "file"
              ? late.text.includes("REPLACEMENT") &&
                !late.text.includes(`sintetico-${scope}-${stage}.xlsx`)
              : disabled(late));
          return [oldIgnored, { changed, late }];
        });
    for (const action of ["cancel", "escape", "externalClose"])
      for (const stage of ["read", "preview", "apply"])
        await test(`${action}_reopen_during_${stage}`, async () => {
          await fresh();
          await upload(`${action}-${stage}`, stage === "read");
          if (stage === "apply") {
            await resolve();
            await click("Aplicar");
          }
          if (action === "cancel") await click("Cancelar");
          else if (action === "escape") {
            await page.keyboard.press("Escape");
            await pause();
          } else {
            await api("setProps", { open: false });
            await pause();
          }
          const closed = await snap();
          await api("setProps", { open: true });
          await pause();
          const reopened = await snap();
          if (stage === "read") {
            await api("releaseRead");
            await pause();
          } else await resolve();
          const late = await snap();
          return [
            !closed.text.includes("Importar decisões de recurso") &&
              disabled(reopened) &&
              !reopened.file &&
              disabled(late) &&
              late.imported === 0 &&
              !late.toasts.length &&
              late.openChanges.length === reopened.openChanges.length,
            { closed, reopened, late },
          ];
        });
    for (const stage of ["read", "preview", "apply"])
      await test(`unmount_remount_${stage}`, async () => {
        await fresh();
        await upload(`UNMOUNT-${stage}`, stage === "read");
        if (stage === "apply") {
          await resolve();
          await click("Aplicar");
        }
        await api("unmount");
        await api("remount", { estabelecimentoId: 202 });
        await pause();
        if (stage === "read") {
          await api("releaseRead");
          await pause();
        } else await resolve();
        const s = await snap();
        return [disabled(s) && noSuccess(s) && !s.toasts.length && !s.file, s];
      });
    await test("callback_unmount_does_not_close_another_instance", async () => {
      await preview("CALLBACK");
      await api("importedUnmount");
      await click("Aplicar");
      await resolve();
      const s = await snap();
      return [
        s.imported === 1 &&
          !s.openChanges.length &&
          s.text.includes("Unmount sintético"),
        s,
      ];
    });
    await test("double_handler_apply_only_once", async () => {
      await preview("DOUBLE");
      await api("capture");
      await api("fire", "apply");
      await api("fire", "apply");
      await pause();
      const s = await snap();
      return [s.calls.length === 2 && s.waiting === 1, s];
    });
    await test("stale_select_handler_after_scope", async () => {
      await preview("SELECT");
      await api("capture");
      await api("setProps", { estabelecimentoId: 202, convenioInicial: "22" });
      await api("fire", "convenio", "todos");
      await pause();
      await upload("CURRENT");
      const s = await snap();
      return [
        s.calls.at(-1)?.payload.convenioId === 22 &&
          s.calls.at(-1)?.payload.estabelecimentoId === 202,
        s,
      ];
    });
    for (const [name, overrides] of [
      ["missing_token", { planoPrevio: null }],
      ["missing_ttl", { planoExpiraEm: null }],
      ["expired_preview", { planoExpiraEm: 1 }],
    ])
      await test(name, async () => {
        await fresh();
        await upload(name);
        await resolve(overrides);
        await click("Aplicar");
        const s = await snap();
        return [disabled(s) && s.calls.length === 1, s];
      });
    await test("expired_ttl_and_retained_apply", async () => {
      await fresh();
      await upload("TTL");
      await resolve({ planoExpiraEm: Date.now() + 450 });
      await api("capture");
      await pause(600);
      await api("fire", "apply");
      const s = await snap();
      return [
        disabled(s) && s.calls.length === 1 && s.text.includes("expirou"),
        s,
      ];
    });
    await test("ttl_during_apply_keeps_inflight_guard_and_truthful_outcome", async () => {
      const outcomes = [];
      for (const outcome of ["success", "error"]) {
        await fresh({ convenioInicial: "11" });
        await upload(`TTL-PENDING-${outcome}`);
        const expires = Date.now() + 900;
        await resolve({ planoExpiraEm: expires });
        await api("capture");
        await click("Aplicar");
        await click("Aplicar"); // Clique DOM real duplicado não pode reenviar.
        const pending = await snap();
        const pendingAt = Date.now();
        await pause(1100);
        const expired = await snap();
        const controls = await ev(() => ({
          fileDisabled: document.querySelector('input[type="file"]')?.disabled,
          convenioDisabled: document.querySelector('[role="combobox"]')?.disabled,
          statuses: [...document.querySelectorAll('[role="status"]')].map(n => n.innerText),
          dialogHtml: document.querySelector('[role="dialog"]')?.outerHTML,
        }));
        await click("Reanalisar");
        await click("Aplicar");
        await api("fire", "apply"); // Handler real retido antes do envio e do TTL.
        await api("fire", "reanalisar");
        await pause();
        const guarded = await snap();
        if (outcome === "success") await resolve();
        else {
          await api("reject", "Erro sintético tardio após TTL");
          await pause();
        }
        const returned = await snap();
        await click("Aplicar"); // Nenhum retry automático ou novo apply sem prévia.
        const done = await snap();
        const apply = pending.calls[1]?.payload;
        const expectedApply = { ...pending.calls[0]?.payload, aplicar: true,
          planoPrevio: "opaque:SYNTHETIC:not-decoded" };
        const guardOk = pendingAt < expires && pending.calls.length === 2 &&
          pending.waiting === 1 && expired.waiting === 1 &&
          expired.text.includes(`sintetico-TTL-PENDING-${outcome}.xlsx`) &&
          expired.text.includes("Vinculados") && controls.fileDisabled === true &&
          controls.convenioDisabled === true && disabled(expired) &&
          expired.buttons.find(b => b.text.includes("Reanalisar"))?.disabled === true &&
          /prazo local.*terminou.*aplicação já foi enviada.*Aguardando o resultado do servidor/i.test(controls.statuses.join(" ")) &&
          guarded.calls.length === 2 && guarded.waiting === 1 &&
          JSON.stringify(apply) === JSON.stringify(expectedApply);
        const resultOk = done.waiting === 0 && done.calls.length === 2 &&
          (outcome === "success"
            ? returned.imported === 1 && returned.openChanges.includes(false) &&
              returned.toasts.some(t => t.type === "success")
            : noSuccess(returned) && disabled(returned) &&
              returned.text.includes("Confira o resultado e reanalise") &&
              returned.toasts.some(t => t.type === "error"));
        outcomes.push({ outcome, ok: guardOk && resultOk, expires, pendingAt,
          pending, expired, controls, guarded, returned, done });
      }
      return [outcomes.every(o => o.ok), { outcomes }];
    });
    await test("cancel_during_apply_warns_not_rollback", async () => {
      const actions = [];
      for (const action of ["cancel", "escape", "x"]) {
        await preview(`CLOSE-PENDING-${action}`);
        await api("capture");
        await click("Aplicar");
        const pending = await snap();
        const warning = await ev(() => {
          const node = [...document.querySelectorAll('[role="status"]')]
            .find(n => n.textContent.includes("não interrompe nem desfaz"));
          const bounds = node?.getBoundingClientRect();
          return { text: node?.innerText, html: node?.outerHTML,
            visible: !!node && bounds.width > 0 && bounds.height > 0 &&
              getComputedStyle(node).visibility !== "hidden" &&
              getComputedStyle(node).display !== "none" };
        });
        if (action === "cancel") {
          await page.screenshot({
            path: path.join(OUT, "page-dialog-synthetic-offline.png"),
            fullPage: true,
          });
        }
        if (action === "cancel") await click("Cancelar");
        else if (action === "escape") {
          await page.keyboard.press("Escape");
          await pause();
        } else {
          await ev(() => document.querySelector('[data-slot="dialog-close"]').click());
          await pause();
        }
        const closed = await snap();
        await api("setProps", { open: true });
        await pause();
        const reopened = await snap();
        await api("fire", "apply");
        await api("fire", "reanalisar");
        await api("fire", "cancel");
        await resolve(); // Fechamento lógico não aborta a requisição já enviada.
        const late = await snap();
        const ok = warning.visible &&
          /Cancelar, Escape ou X não interrompe nem desfaz a aplicação já enviada/i.test(warning.text) &&
          /pode concluir no servidor.*confira o resultado antes de iniciar uma nova prévia/i.test(warning.text) &&
          pending.calls.length === 2 && pending.waiting === 1 &&
          !closed.text.includes("Importar decisões de recurso") && closed.waiting === 1 &&
          closed.openChanges.includes(false) && disabled(reopened) && !reopened.file &&
          late.calls.length === 2 && late.waiting === 0 && late.imported === 0 &&
          !late.toasts.length && disabled(late) &&
          late.openChanges.length === reopened.openChanges.length;
        actions.push({ action, ok, pending, warning, closed, reopened, late });
      }
      return [actions.every(a => a.ok), { actions }];
    });
    await test("preview_error_discards_old_plan", async () => {
      await preview("ERROR");
      await click("Reanalisar");
      await api("reject", "Erro sintético de prévia");
      await pause();
      await click("Aplicar");
      const s = await snap();
      return [
        disabled(s) &&
          s.calls.length === 2 &&
          s.toasts.some(t => t.type === "error"),
        s,
      ];
    });
    await test("apply_error_no_success_retry_requires_preview", async () => {
      await preview("ERRORAPPLY");
      await click("Aplicar");
      await api("reject", "Erro sintético de aplicação");
      await pause();
      await click("Aplicar");
      const s = await snap();
      return [
        disabled(s) &&
          s.calls.length === 2 &&
          noSuccess(s) &&
          s.toasts.some(t => t.type === "error"),
        s,
      ];
    });
    await test("late_error_ignored_after_scope", async () => {
      await fresh();
      await upload("LATEERROR");
      await api("setProps", { estabelecimentoId: 202 });
      await api("reject", "Erro antigo não deve aparecer");
      await pause();
      const s = await snap();
      return [
        disabled(s) && !s.toasts.length && !s.text.includes("Erro antigo"),
        s,
      ];
    });
    for (const [name, overrides] of [
      ["zero_apply", { aplicados: 0, casados: 0 }],
      ["mismatch_apply", { aplicados: 2 }],
      ["missing_jaAplicados", { jaAplicados: null }],
      ["already_applied", { aplicados: 0, jaAplicados: 1 }],
    ])
      await test(name, async () => {
        await preview(name);
        await click("Aplicar");
        await resolve(overrides);
        const s = await snap();
        return [
          disabled(s) &&
            noSuccess(s) &&
            s.text.includes(
              name === "already_applied" ? "Nenhuma nova decisão" : "divergente"
            ),
          s,
        ];
      });
    await test("partial_new_and_already_applied_truthful", async () => {
      await fresh();
      await upload("PARTIAL");
      await resolve({ casados: 2 });
      await click("Aplicar");
      await resolve({ casados: 2, aplicados: 1, jaAplicados: 1 });
      const s = await snap();
      return [
        s.imported === 1 &&
          s.toasts.some(
            t => t.type === "success" && t.text.includes("1 já aplicada")
          ),
        s,
      ];
    });
    await test("semantics_reordered_suggestion_preserved", async () => {
      const e = await ev(() => window.audit.extraction());
      return [
        e.reordered.linhas[0].observacao === "Motivo Sintético REORDER" &&
          e.semantics.linhas.length === 2 &&
          e.semantics.contagem.sim === 1 &&
          e.semantics.contagem.nao === 1 &&
          e.semantics.contagem.avaliar === 1 &&
          e.semantics.contagem.vazio === 1,
        e,
      ];
    });
    await test("overwrite_warning_declared", async () => {
      await fresh();
      await upload("OVERWRITE");
      await resolve({
        resultados: [
          { linha: 2, status: "casado", classificacaoAtual: "aceitar" },
        ],
      });
      const s = await snap();
      return [s.text.includes("serão sobrescritos"), s];
    });
    await test("page_filtered_open_and_export_adjacency", async () => {
      await api("page");
      await pause(360);
      const pageInitial = await snap();
      await select(2, "ArrowDown");
      await click("Importar decisões");
      const dialog = await snap();
      await upload("PAGE");
      const s = await snap();
      const names = pageInitial.buttons.map(b => b.text);
      const idx = names.findIndex(n => n.includes("Importar decisões"));
      return [
        names[idx + 1]?.includes("Exportar Excel") &&
          dialog.text.includes("Convênio Sintético A") &&
          s.calls[0]?.payload.convenioId === 11,
        { pageInitial, dialog, payload: s },
      ];
    });
    // Prova que requests do renderer são interceptados, sem servidor/Portal.
    await ev(() =>
      fetch("https://synthetic.example.invalid/offline-proof").catch(() => {})
    );
    await pause();
    // Captura suplementar já produzida no caso F2, antes do fechamento durante apply.
    evidence.security = {
      databaseUrlEmpty: process.env.DATABASE_URL === "",
      networkGuard:
        "local self-loaded; sockets/http/dns/fetch blocked incl loopback",
      externalRequestsBlocked: blocked,
      chromium:
        "private headless pipe; about:blank; host resolver disabled; no server",
    };
    const failures = evidence.tests.filter(t => !t.ok);
    evidence.summary = {
      passed: evidence.tests.length - failures.length,
      failed: failures.length,
      total: evidence.tests.length,
      expectedRed: EXPECT_RED,
    };
    if (evidence.consoleErrors.length)
      record("no_browser_errors", false, evidence.consoleErrors);
    fs.writeFileSync(
      path.join(OUT, "dom-evidence.json"),
      JSON.stringify(evidence, null, 2) + "\n"
    );
    console.log(
      `RESULT ${EXPECT_RED ? "RED" : "GREEN"} ${JSON.stringify(evidence.summary)} ${OUT}`
    );
    if (
      EXPECT_RED
        ? failures.length === 0
        : failures.length > 0 || evidence.consoleErrors.length > 0
    )
      process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

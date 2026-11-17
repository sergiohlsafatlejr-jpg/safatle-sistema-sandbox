import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
it("PR194 — DOM real offline: filtro/KPIs, importação direta, usuário/escopo/cancelamento/cache e zero de aceitas", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const report = process.env.PR194_EVIDENCE_DIR || mkdtempSync(resolve(tmpdir(), "pr194-dom-evidence-"));
  const privateDir = process.env.PR194_PRIVATE_DIR || resolve(report, "private");
  mkdirSync(privateDir, { recursive: true });
  const output = execFileSync(process.execPath, [resolve(import.meta.dirname, "pr194-dom/run-dom.cjs")], {
    cwd: root,
    env: {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME: "/home/ubuntu", LANG: "C.UTF-8",
      DATABASE_URL: "", JWT_SECRET: "pr194-offline-synthetic-only", TZ: "America/Sao_Paulo",
      NODE_OPTIONS: "--require=/home/ubuntu/reports/issue168/network-guard.cjs",
      PR194_EVIDENCE_DIR: report, PR194_PRIVATE_DIR: privateDir,
    },
    encoding: "utf8", timeout: 180_000, maxBuffer: 4_000_000,
  });
  writeFileSync(resolve(privateDir, "dom-suite.log"), output);
  expect(output).toContain("RESULT GREEN");
  expect(output).toContain("PASS successful_apply_invalidates_all_domains_only_after_confirmation");
  expect(output).toContain("PASS stale_preview_and_retained_handlers_user_cannot_apply_or_invalidate");
  expect(output).toContain("PASS nao_accepted_zero_and_old_defense_do_not_regress");
  expect(output).not.toContain("FAIL ");
}, 190_000);

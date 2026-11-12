import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("DOM real offline: plano opaco, escopo/TTL/cancelamento e callbacks por geração", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const harness = resolve(import.meta.dirname, "issue187-dom/run-dom.cjs");
  const output = execFileSync(process.execPath, [harness, "--no-cache"], {
    cwd: root,
    env: {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      HOME: process.env.HOME || homedir(),
      LANG: "C.UTF-8",
      DATABASE_URL: "",
      ...(process.env.ISSUE187_DOM_CHROMIUM
        ? { ISSUE187_DOM_CHROMIUM: process.env.ISSUE187_DOM_CHROMIUM }
        : {}),
      ...(process.env.ISSUE187_DOM_EVIDENCE_DIR
        ? { ISSUE187_DOM_EVIDENCE_DIR: process.env.ISSUE187_DOM_EVIDENCE_DIR }
        : {}),
    },
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 4_000_000,
  });
  expect(output).toContain("RESULT GREEN");
  expect(output).toContain("PASS hospital_after_preview_stale_handlers_sync");
  expect(output).toContain("PASS page_filtered_open_and_export_adjacency");
  expect(output).toContain("PASS ttl_during_apply_keeps_inflight_guard_and_truthful_outcome");
  expect(output).toContain("PASS cancel_during_apply_warns_not_rollback");
  expect(output).not.toContain("FAIL ");
}, 190_000);

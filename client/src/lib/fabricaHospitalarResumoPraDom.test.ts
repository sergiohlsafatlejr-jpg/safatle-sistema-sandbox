import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("PR A — DOM React19/TanStack real: retry e respostas atrasadas, transporte em memória", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const output = execFileSync(process.execPath, [resolve(import.meta.dirname, "fabrica-hospitalar-pra-dom/run-dom.cjs")], {
    cwd: root,
    // Ambiente mínimo explícito; não encaminha banco, tokens ou configuração da aplicação.
    env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: "/home/ubuntu", LANG: "C.UTF-8" },
    encoding: "utf8", timeout: 120000, maxBuffer: 1000000,
  });
  for (const check of [
    "initial_loading_no_fake_zero",
    "sanitized_error_real_retry_recovers_real_zero",
    "background_refetch_and_error_hide_cached_values",
    "hospital_switch_late_previous_response_not_displayed",
    "competence_changes_query_key_and_hides_previous_counts",
    "zero_mutations_external_requests_react_errors",
  ]) expect(output).toContain(`PASS ${check}`);
  expect(output).toContain("RESULT GREEN");
}, 130000);

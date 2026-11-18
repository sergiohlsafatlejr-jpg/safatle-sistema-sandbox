import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("página real em Chromium offline: glosa paga, parcial, não sem dinheiro e isolamento de escopo", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const output = execFileSync(process.execPath, [resolve(root, "tests/glosa-acatada-offline/run-dom.cjs")], {
    cwd: root,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || homedir(), LANG: "C.UTF-8", DATABASE_URL: "", ...(process.env.GLOSA_ACATADA_EVIDENCE_DIR ? { GLOSA_ACATADA_EVIDENCE_DIR: process.env.GLOSA_ACATADA_EVIDENCE_DIR } : {}) },
    encoding: "utf8", timeout: 210000, maxBuffer: 4000000,
  });
  expect(output).toContain("RESULT GREEN");
  for (const tab of ["guia", "item", "motivo"]) expect(output).toContain(`PASS pago_parcial_nao_deferido_texto_ambiguo_invalido_e_dado_ausente_${tab}`);
  expect(output).toContain("PASS troca_hospital_cache_refetch_erro_e_novo_recebimento_sem_vazamento");
  expect(output).toContain("PASS cifra_decimal_real_substitui_placeholder_sem_subtrair_pagamento_duas_vezes");
  expect(output).toContain("PASS raw_flags_valores_preservados_zero_mutations_erros_react_e_rede_externa");
  for (const scenario of ["fallback", "fallback-source", "fallback-readonly", "fallback-aceito"]) {
    for (const tab of ["guia", "item", "motivo"]) expect(output).toContain(`PASS fallback_dois_xml_clicks_e_handlers_bloqueados_${scenario}_${tab}`);
  }
  expect(output).toContain("PASS fallback_handlers_demo_retidos_individuais_blur_enter_lote_ia_e_modal_nao_mutam");
  expect(output).toContain("RESULT GREEN: 45 verificações DOM");
  expect(output).not.toContain("FAIL ");
}, 220000);

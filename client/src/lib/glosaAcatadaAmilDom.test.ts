import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("Amil sintética em Chromium offline: recuperação 80, glosa/aceite 100 e contrato fail-closed", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const evidence = process.env.GLOSA_ACATADA_AMIL_EVIDENCE_DIR;
  if (!evidence) throw new Error("Informe GLOSA_ACATADA_AMIL_EVIDENCE_DIR para o gate DOM privado");
  const output = execFileSync(process.execPath, [resolve(root, "tests/glosa-acatada-amil/run-dom.cjs")], {
    cwd: root,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || homedir(), LANG: "C.UTF-8", DATABASE_URL: "", NODE_OPTIONS: "--require=/home/ubuntu/reports/issue168/network-guard.cjs", GLOSA_ACATADA_AMIL_EVIDENCE_DIR: evidence },
    encoding: "utf8", timeout: 260000, maxBuffer: 4000000,
  });
  for (const tab of ["guia", "item", "motivo"]) expect(output).toContain(`PASS amil_recuperacao80_nao100_160_20_${tab}`);
  for (const check of ["solo_glosa100_aceite100_pagamento80_sem_residual_inventado", "nota_duplicada_nao_soma_duas_vezes", "notas_sem_payload_nao_inferem_pagamento", "header_recorte_integral_nao_soma_pagina", "troca_hospital_lista_tardia_cache", "troca_hospital_detalhe_tardio_cache", "erro_tardio_hospital_failclosed", "recorte_mesmo_hospital_resposta_tardia", "zero_mutations_rede_erros_raw_preservado"]) expect(output).toContain(`PASS ${check}`);
  expect(output).toContain("RESULT GREEN: 29 verificações DOM Amil");
  expect(output).not.toContain("FAIL ");
}, 270000);

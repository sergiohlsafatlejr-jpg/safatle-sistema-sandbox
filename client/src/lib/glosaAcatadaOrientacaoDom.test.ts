import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("orientação confirmada em Chromium offline: origem explícita, decisões separadas e total do recorte", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const evidence = process.env.GLOSA_ACATADA_ORIENTACAO_EVIDENCE_DIR;
  if (!evidence) throw new Error("Informe GLOSA_ACATADA_ORIENTACAO_EVIDENCE_DIR para o gate DOM privado");
  const output = execFileSync(process.execPath, [resolve(root, "tests/glosa-acatada-orientacao/run-dom.cjs")], {
    cwd: root,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || homedir(), LANG: "C.UTF-8", DATABASE_URL: "", NODE_OPTIONS: "--require /home/ubuntu/reports/issue168/network-guard.cjs", GLOSA_ACATADA_ORIENTACAO_EVIDENCE_DIR: evidence },
    encoding: "utf8", timeout: 210000, maxBuffer: 4000000,
  });
  for (const tab of ["guia", "item", "motivo"]) expect(output).toContain(`PASS orientacao_p1_p2_parcial_sem_pagamento_ambiguo_invalido_${tab}`);
  for (const check of ["manual_origem_registrada", "fixtures_antigas_sem_origem_inventada", "nota_sem_contrato_nao_inferida", "grupo_misto_e_header_integral_nao_somam_pagina", "respostas_tardias_hospital_lista_detalhe_cache", "xml_nao_mutavel", "zero_mutations_erros_react_rede_externa_e_raw_preservado"]) expect(output).toContain(`PASS ${check}`);
  expect(output).toContain("RESULT GREEN");
  expect(output).not.toContain("FAIL ");
}, 220000);

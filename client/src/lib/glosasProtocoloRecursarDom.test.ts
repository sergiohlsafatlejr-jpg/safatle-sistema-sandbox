import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { expect, it } from "vitest";

it("página REAL em Chromium offline: protocolo exato e recursar somente aceite elegível", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const evidence = process.env.GLOSAS_PROTOCOLO_RECURSAR_EVIDENCE_DIR;
  if (!evidence || !isAbsolute(evidence)) throw new Error("Informe GLOSAS_PROTOCOLO_RECURSAR_EVIDENCE_DIR privado absoluto");
  const output = execFileSync(process.execPath, [resolve(root, "tests/glosas-protocolo-recursar/run-dom.cjs")], {
    cwd: root,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || homedir(), LANG: "C.UTF-8", DATABASE_URL: "", NODE_OPTIONS: "--require /home/ubuntu/reports/issue168/network-guard.cjs", GLOSAS_PROTOCOLO_RECURSAR_EVIDENCE_DIR: evidence },
    encoding: "utf8", timeout: 210000, maxBuffer: 4000000,
  });
  for (const tab of ["guia", "item", "motivo"]) expect(output).toContain(`PASS confirmacao_selecao_mista_pago_excluido_protocolo_exato_${tab}`);
  for (const check of ["zero_sem_verde_sem_retry_dados_preservados", "error_sem_verde_sem_retry_dados_preservados", "scope_change_entre_confirmar_e_envio", "resposta_tardia_descartada_protocolo", "resposta_tardia_descartada_uri", "conferencia_read_only_aviso_transicao_explicita", "fallback_xml_somente_leitura_sem_mutacao", "zero_erros_react_rede_externa_preserva_recebimento_orientacao"]) expect(output).toContain(`PASS ${check}`);
  expect(output).toContain("RESULT GREEN");
  expect(output).not.toContain("FAIL ");
}, 220000);

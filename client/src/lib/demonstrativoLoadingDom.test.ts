import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { expect, it } from "vitest";

it("Demonstrativo real offline: transporte isolado, pending/failure/retry/disabled/hospital e cache seguro", () => {
  const root = resolve(import.meta.dirname, "../../..");
  const evidence = process.env.DEMONSTRATIVO_LOADING_EVIDENCE_DIR;
  if (!evidence || !isAbsolute(evidence)) throw new Error("DEMONSTRATIVO_LOADING_EVIDENCE_DIR privado absoluto obrigatório");
  const output = execFileSync(process.execPath, [resolve(import.meta.dirname, "demonstrativo-loading-dom/run-dom.cjs")], {
    cwd: root,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || homedir(), LANG: "C.UTF-8", DATABASE_URL: "", NODE_OPTIONS: "--require=/home/ubuntu/reports/issue168/network-guard.cjs", DEMONSTRATIVO_LOADING_EVIDENCE_DIR: evidence },
    encoding: "utf8", timeout: 190000, maxBuffer: 4000000,
  });
  for (const check of ["corrigido_lista_kpi_disponiveis_sem_esperar_opcoes_pendentes", "pending_resposta_real_exibe_itens_sem_loop_referencias", "refetch_bloqueia_cache_antigo_com_query_real", "falha_transitoria_retry_real_recupera_itens", "falha_final_sai_loading_bloqueia_cache_e_nao_finge_lista_vazia_sucesso", "botao_real_retry_apos_falha_final_recupera", "todos_id_zero_disabled_idle_nao_e_carregando", "hospital_trocado_resposta_tardia_nao_mostra_origem", "zero_mutacoes_erros_react_rede_externa"]) expect(output).toContain(`PASS ${check}`);
  expect(output).toContain("RESULT GREEN");
}, 200000);

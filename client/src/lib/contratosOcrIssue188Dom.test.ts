import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("Issue188 DOM real offline: integridade, concorrência, escopo, Issue182 e backend pendente", () => {
  const guard = resolve(import.meta.dirname, "contratosOcrIssue188Dom.networkGuard.cjs");
  const output = execFileSync(process.execPath, ["client/src/lib/contratosOcrIssue188Dom.harness.cjs"], {
    cwd: resolve(import.meta.dirname, "../../.."),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME || homedir(),
      LANG: "C.UTF-8", TZ: "America/Sao_Paulo", DATABASE_URL: "",
      NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --require=${JSON.stringify(guard)}`.trim(),
      ...(process.env.OCR_DOM_CHROMIUM ? { OCR_DOM_CHROMIUM: process.env.OCR_DOM_CHROMIUM } : {}),
      ...(process.env.OCR_DOM_EVIDENCE_DIR ? { OCR_DOM_EVIDENCE_DIR: process.env.OCR_DOM_EVIDENCE_DIR } : {}),
      ...(process.env.OCR_DOM_ROUTER_CAPTURE ? { OCR_DOM_ROUTER_CAPTURE: process.env.OCR_DOM_ROUTER_CAPTURE } : {}),
      ...(process.env.OCR_DOM_SKIP_SCREENSHOT ? { OCR_DOM_SKIP_SCREENSHOT: process.env.OCR_DOM_SKIP_SCREENSHOT } : {}),
    },
    encoding: "utf8", timeout: 190_000, maxBuffer: 4_000_000,
  });
  expect(output).toContain("PASS D01_passivo_sem_OCR");
  expect(output).toContain("PASS D05_A_tardio_nao_toca_B_mas_invalida_A");
  expect(output).toContain("PASS timeout_acompanhamento_nao_libera_backendpending");
  expect(output).toContain("PASS OCR_bloqueia_GERACAO_dossie_real_Issue182");
  expect(output).toContain("PASS I188_dossie_sucesso_LEGADO_raiz_confirma_IA_salvo_invalida_A");
  expect(output).toContain("PASS I188_actionPage_OCR_parcial_invalida_A_dossie_bloqueado_sem_novo_efeito_UI");
  expect(output).toContain("PASS I188_boundary_individual_2MiB_2paginas_sem_sucesso");
  expect(output).toContain("PASS I188_boundary_lote_5PDF_10MiB_10paginas_sem_sucesso");
  expect(output).toContain("PASS contratosOcrIssue188Dom");
  expect(output).not.toContain("FAIL ");
}, 210_000);

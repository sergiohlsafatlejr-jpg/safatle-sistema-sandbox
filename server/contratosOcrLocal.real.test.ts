import { execFile } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { criarLeitorContratoPdfArquivo } from "./contratosPdfArquivo";
import type { ContratoOcrLocalExecutor } from "./contratosOcrLocal";

const run = promisify(execFile);
let base: string;
let inputs: string;
let temps: string;
let engine: typeof import("./contratosOcrLocal");
const env = {
  LANG: "C",
  LC_ALL: "C",
  PATH: "/usr/bin:/bin",
  HOME: "/tmp",
  DATABASE_URL: "",
  APP_DATABASE_URL: "",
};
beforeAll(async () => {
  expect(process.env.DATABASE_URL).toBe("");
  expect(process.env.APP_DATABASE_URL).toBe("");
  expect(process.env.NODE_OPTIONS).toContain("network-guard.cjs");
  for (const bin of [
    "prlimit",
    "pdfinfo",
    "pdftoppm",
    "pdftotext",
    "tesseract",
  ])
    await fs.access(`/usr/bin/${bin}`, constants.X_OK);
  base = await fs.mkdtemp(path.join(tmpdir(), "contratos-ocr-local-real-"));
  inputs = path.join(base, "fixtures");
  temps = path.join(base, "work");
  await fs.mkdir(temps, { mode: 0o700 });
  await run(
    "/usr/bin/python3",
    [path.resolve("server/contratosOcrLocal.fixture.py"), inputs],
    { env, timeout: 15000, maxBuffer: 4096 }
  );
}, 20000);
beforeEach(async () => {
  vi.resetModules();
  engine = await import("./contratosOcrLocal");
});
afterAll(async () => {
  await fs.rm(base, { recursive: true, force: true });
});
const read = (name = "tabela-3-paginas.pdf") =>
  fs.readFile(path.join(inputs, name));
const options = () => ({ diretorioTemporarioBase: temps });
async function checkFailure(
  result: Awaited<ReturnType<typeof engine.executarOcrLocalContrato>>,
  motivo: string
) {
  expect(result).toMatchObject({
    status: "ocr_necessario",
    completo: false,
    motivo,
  });
  expect(result).not.toHaveProperty("texto");
  expect(result).not.toHaveProperty("paginasTexto");
  expect(await fs.readdir(temps)).toEqual([]);
}

describe("REAL local: PDF escaneado sintético português com tabela (sem rede/banco/IA)", () => {
  it("indexador existente confirma 3 páginas sem texto; OCR amplia antigo recorte de 2 e preserva tabela literal", async () => {
    // Import only pure existing factory in TEST, never the service/router/LLM/DB.
    const index = criarLeitorContratoPdfArquivo({
      normalizarTexto: t => t.trim(),
      extrairPontos: () => [],
    });
    const original = await index(path.join(inputs, "tabela-3-paginas.pdf"));
    expect(original).toMatchObject({
      paginas: 3,
      status: "ocr_necessario",
      textoExtraido: "",
    });
    const start = performance.now();
    const result = await engine.executarOcrLocalContrato(
      await read(),
      options()
    );
    expect(result).toMatchObject({
      status: "concluido",
      completo: true,
      paginas: 3,
      paginasLidas: 3,
    });
    if (result.status !== "concluido")
      throw new Error(`Synthetic OCR failed: ${result.motivo}`);
    expect(result.paginasTexto.map(p => p.numero)).toEqual([1, 2, 3]);
    for (const page of result.paginasTexto) {
      expect(page.texto).toContain(
        `CONTRATO SINTÉTICO - PÁGINA ${page.numero}`
      );
      expect(page.texto).toContain(
        `FIM DA PÁGINA ${page.numero} - DOCUMENTO DE TESTE`
      );
      expect(page.texto).toContain("00001234\tConsulta médica inicial\t123,45");
      expect(page.texto).toContain(
        "00123456\tExame de sangue completo\t1.234,56"
      );
      expect(page.texto).toContain("00000007\tProcedimento ambulatorial\t0,00");
      expect(page.texto).toContain(
        "12340000\tAvaliação clínica de rotina\t10,05"
      );
      expect(page.texto).toContain(
        "Referência: 00001234 / 00123456; delimitador |"
      );
      expect(page.texto).toContain("Vigência: 01/01/2026 até 31/12/2026.");
      expect(page.texto).toContain(
        "Pagamento em 30 dias; moeda R$; saldo 0,00."
      );
    }
    expect(result.texto).toBe(
      result.paginasTexto.map(p => p.texto).join("\n\n")
    );
    expect(performance.now() - start).toBeLessThan(75000);
    expect(await fs.readdir(temps)).toEqual([]);
    console.info(
      `Synthetic 3-page local OCR: ${Math.round(performance.now() - start)} ms; ${Buffer.byteLength(result.texto)} output bytes; no external calls`
    );
  }, 80000);
  it("página 3 ilegível/vazia recusa integralmente mesmo depois de 2 páginas boas", async () => {
    const result = await engine.executarOcrLocalContrato(
      await read("pagina-ilegivel.pdf"),
      options()
    );
    await checkFailure(result, "texto_insuficiente");
    expect(result).toMatchObject({ paginas: 3, paginasLidas: 2 });
  }, 80000);
  it("PDF protegido com senha sintética nunca aceita leitura", async () => {
    await checkFailure(
      await engine.executarOcrLocalContrato(
        await read("protegido.pdf"),
        options()
      ),
      "pdf_protegido"
    );
  }, 10000);
  it("PDF com startxref que Poppler pode reparar silenciosamente é recusado pela admissão", async () => {
    const bytes = await read();
    const text = bytes
      .toString("latin1")
      .replace(/startxref\n\d+/, "startxref\n0");
    await checkFailure(
      await engine.executarOcrLocalContrato(
        Buffer.from(text, "latin1"),
        options()
      ),
      "pdf_invalido"
    );
  }, 10000);
  it("xref com offset ativo incorreto, aceito silenciosamente por Poppler, não recebe sucesso OCR", async () => {
    const bytes = await read();
    const text = bytes
      .toString("latin1")
      .replace(/\d{10} 00000 n/, "9999999999 00000 n");
    const file = path.join(inputs, "xref-reparado.pdf");
    await fs.writeFile(file, Buffer.from(text, "latin1"), { mode: 0o600 });
    const repaired = await run("/usr/bin/pdfinfo", [file], {
      env,
      timeout: 5000,
      maxBuffer: 4096,
    });
    expect(repaired.stdout).toContain("Pages:           3");
    await checkFailure(
      await engine.executarOcrLocalContrato(
        Buffer.from(text, "latin1"),
        options()
      ),
      "pdf_invalido"
    );
  }, 10000);
  it("deadline real curto interrompe subprocesso e remove temporários", async () => {
    await checkFailure(
      await engine.executarOcrLocalContrato(await read(), {
        ...options(),
        tempoMs: 1,
      }),
      "prazo_esgotado"
    );
  }, 10000);
  it("cancelamento real durante Tesseract aguarda close, mantém slot e remove temporários", async () => {
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let childStarted = false;
    let during:
      | Awaited<ReturnType<typeof engine.executarOcrLocalContrato>>
      | undefined;
    const bytes = await read();
    const execute: ContratoOcrLocalExecutor = command => {
      const pending = engine.executarContratoOcrLocalLimitado(command);
      if (
        command.ferramenta === "tesseract" &&
        command.argumentos[0] !== "--list-langs"
      ) {
        childStarted = true;
        timer = setTimeout(() => {
          c.abort();
          void engine.executarOcrLocalContrato(bytes, options()).then(r => {
            during = r;
          });
        }, 5);
      }
      return pending;
    };
    const result = await engine.executarOcrLocalContrato(bytes, {
      ...options(),
      signal: c.signal,
      executar: execute,
    });
    if (timer) clearTimeout(timer);
    expect(childStarted).toBe(true);
    expect(during).toMatchObject({ motivo: "operacao_em_andamento" });
    await checkFailure(result, "cancelado");
  }, 20000);
});

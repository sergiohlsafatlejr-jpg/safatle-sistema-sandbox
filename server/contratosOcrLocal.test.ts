import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { promises as fs } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ContratoOcrLocalComando,
  ContratoOcrLocalExecutor,
  ContratoOcrLocalSaida,
} from "./contratosOcrLocal";

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
const pdf = Buffer.from(
  "%PDF-1.4\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n"
);
const header =
  "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";
const root = "1\t1\t0\t0\t0\t0\t0\t0\t1000\t1000\t-1\t";
const tokens = [
  "00001234",
  "Consulta",
  "médica",
  "inicial",
  "123,45",
  "00123456",
  "Descrição",
  "literal",
  "1.234,56",
  "0,00",
];
function tsv(conf = 96, words = tokens): string {
  return [
    header,
    root,
    ...words.map(
      (text, i) =>
        `5\t1\t1\t1\t${Math.floor(i / 10) + 1}\t${(i % 10) + 1}\t${20 + (i % 10) * 85}\t${20 + Math.floor(i / 10) * 8}\t60\t6\t${conf}\t${text}`
    ),
    "",
  ].join("\n");
}
function info(pages = 3): string {
  return `Pages: ${pages}\nEncrypted: no\n${Array.from({ length: Math.min(pages, 25) }, (_, i) => `Page ${i + 1} size: 500 x 500 pts\nPage ${i + 1} rot: 0\n`).join("")}`;
}
function saida(
  stdout: string | Buffer,
  diagnostico: ContratoOcrLocalSaida["diagnostico"] = "nenhum"
): ContratoOcrLocalSaida {
  return {
    stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout),
    diagnostico,
  };
}
let base: string;
let engine: typeof import("./contratosOcrLocal");
let calls: ContratoOcrLocalComando[];
let ocrText: string;
let metadata: string;
let hook:
  | ((c: ContratoOcrLocalComando) => Promise<ContratoOcrLocalSaida | undefined>)
  | undefined;
const executar: ContratoOcrLocalExecutor = async c => {
  calls.push(c);
  const overriden = await hook?.(c);
  if (overriden) return overriden;
  if (c.ferramenta === "pdfinfo") return saida(metadata);
  if (c.argumentos[0] === "--list-langs")
    return saida("List of available languages (2):\neng\npor\n");
  if (c.ferramenta === "pdftoppm") {
    await fs.writeFile(
      `${c.argumentos.at(-1)}.pgm`,
      Buffer.concat([
        Buffer.from("P5\n1000 1000\n255\n"),
        Buffer.alloc(1000 * 1000, 255),
      ])
    );
    return saida("");
  }
  return saida(ocrText);
};
function options(
  extra: Partial<Parameters<typeof engine.executarOcrLocalContrato>[1]> = {}
) {
  return { executar, diretorioTemporarioBase: base, ...extra };
}
async function fail(motivo: string, extra = {}) {
  const result = await engine.executarOcrLocalContrato(pdf, options(extra));
  expect(result).toMatchObject({
    status: "ocr_necessario",
    completo: false,
    motivo,
  });
  expect(result).not.toHaveProperty("texto");
  expect(result).not.toHaveProperty("paginasTexto");
  expect(JSON.stringify(result)).not.toContain("synthetic-private-secret");
  expect(await fs.readdir(base)).toEqual([]);
  return result;
}
beforeEach(async () => {
  vi.resetModules();
  mocks.spawn.mockReset();
  engine = await import("./contratosOcrLocal");
  base = await fs.mkdtemp(path.join(tmpdir(), "contratos-ocr-local-test-"));
  calls = [];
  ocrText = tsv();
  metadata = info();
  hook = undefined;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await fs.rm(base, { recursive: true, force: true });
});

describe("motor local: contrato e admissão fake", () => {
  it("exporta exatamente os limites compartilhados, imutáveis", () => {
    expect(engine.CONTRATOS_OCR_LOCAL_LIMITES).toEqual({
      bytesPdf: 33554432,
      paginasPdf: 25,
      documentosLote: 3,
      bytesLote: 33554432,
      paginasLote: 25,
      tempoDocumentoMs: 75000,
      tempoLoteMs: 150000,
    });
    expect(Object.isFrozen(engine.CONTRATOS_OCR_LOCAL_LIMITES)).toBe(true);
  });
  it("cobre 3 páginas em ordem, texto literal e cleanup sem chamada a serviço", async () => {
    const result = await engine.executarOcrLocalContrato(pdf, options());
    expect(result).toMatchObject({
      status: "concluido",
      completo: true,
      paginas: 3,
      paginasLidas: 3,
    });
    if (result.status !== "concluido") throw new Error("expected success");
    expect(result.paginasTexto.map(p => p.numero)).toEqual([1, 2, 3]);
    expect(result.texto).toBe(
      result.paginasTexto.map(p => p.texto).join("\n\n")
    );
    for (const t of tokens) expect(result.texto).toContain(t);
    expect(
      calls.filter(c => c.ferramenta === "pdftoppm").map(c => c.argumentos[1])
    ).toEqual(["1", "2", "3"]);
    expect(
      calls
        .filter(c => c.ferramenta === "tesseract")
        .slice(1)
        .every(
          c => c.argumentos.includes("por+eng") && c.argumentos.includes("tsv")
        )
    ).toBe(true);
    expect(await fs.readdir(base)).toEqual([]);
  });
  it("aceita 25 páginas em série, sem transformar limite de admissão em recorte", async () => {
    metadata = info(25);
    expect(await engine.executarOcrLocalContrato(pdf, options())).toMatchObject(
      { status: "concluido", paginas: 25, paginasLidas: 25 }
    );
    expect(calls.filter(c => c.ferramenta === "pdftoppm")).toHaveLength(25);
  });
  it.each([
    pdf.toString().replace("startxref\n9", "startxref\n0"),
    pdf.toString().replace("65535 f", "65535 z"),
    pdf.toString().replace("0 1", "0 50001"),
    pdf.toString().replace("/Size 1", "/Size 1 /Prev 9"),
    pdf.toString().replace("/Size 1", "/Size 1 /XRefStm 9"),
  ])("xref inválido/ambíguo não chega ao Poppler", async text => {
    expect(
      await engine.executarOcrLocalContrato(Buffer.from(text), options())
    ).toMatchObject({ motivo: "pdf_invalido" });
    expect(calls).toHaveLength(0);
    expect(await fs.readdir(base)).toEqual([]);
  });
  it("binário real indisponível não cria temporário nem subprocesso", async () => {
    vi.spyOn(fs, "access").mockRejectedValueOnce(
      new Error("ENOENT synthetic-private-secret")
    );
    const r = await engine.executarOcrLocalContrato(pdf, {
      diretorioTemporarioBase: base,
    });
    expect(r).toMatchObject({ motivo: "binarios_indisponiveis" });
    expect(JSON.stringify(r)).not.toContain("synthetic-private-secret");
    expect(mocks.spawn).not.toHaveBeenCalled();
    expect(await fs.readdir(base)).toEqual([]);
  });
  it.each([
    Buffer.alloc(0),
    Buffer.from("não é PDF"),
    Buffer.from("%PDF-1.4\nsem EOF"),
  ])("recusa PDF inválido sem processo", async bytes => {
    expect(
      await engine.executarOcrLocalContrato(bytes, options())
    ).toMatchObject({ motivo: "pdf_invalido" });
    expect(calls).toHaveLength(0);
  });
  it("recusa bytes acima de 32MiB antes de criar temporário", async () => {
    expect(
      await engine.executarOcrLocalContrato(Buffer.alloc(33554433), options())
    ).toMatchObject({ motivo: "limite_bytes" });
    expect(calls).toHaveLength(0);
    expect(await fs.readdir(base)).toEqual([]);
  });
  it("recusa 26 páginas sem render e preserva contagem", async () => {
    metadata = info(26);
    expect(await fail("limite_paginas")).toMatchObject({
      paginas: 26,
      paginasLidas: 0,
    });
    expect(calls).toHaveLength(1);
  });
  it("recusa PDF criptografado sem render", async () => {
    metadata = info().replace(
      "Encrypted: no",
      "Encrypted: yes (print:yes copy:no)"
    );
    await fail("pdf_protegido");
    expect(calls).toHaveLength(1);
  });
  it.each([
    "Pages: 3\nEncrypted: no\n",
    info() + "Pages: 3\n",
    info().replace("500 x 500", "0 x 500"),
    info().replace("500 x 500", "999999 x 500"),
    info().replace("Page 2 rot: 0", "Page 2 rot: 45"),
  ])("recusa metadados ambíguos e dimensões antes de render", async bad => {
    metadata = bad;
    await fail("pdf_invalido");
    expect(calls).toHaveLength(1);
  });
  it.each(["pdfinfo", "pdftoppm", "tesseract"] as const)(
    "recusa diagnóstico %s, incluindo reparação, sem vazar stderr",
    async tool => {
      hook = async c =>
        c.ferramenta === tool
          ? saida("synthetic-private-secret", "emitido")
          : undefined;
      await fail(tool === "pdfinfo" ? "pdf_invalido" : "leitura_incompleta");
    }
  );
  it("recusa ausência do idioma português", async () => {
    hook = async c =>
      c.argumentos[0] === "--list-langs" ? saida("eng\n") : undefined;
    await fail("binarios_indisponiveis");
  });
  it("falha de executor não expõe erro nem texto parcial", async () => {
    hook = async c => {
      if (c.ferramenta === "pdftoppm")
        throw new Error("synthetic-private-secret");
      return undefined;
    };
    await fail("leitura_incompleta");
  });
});

describe("texto e layout: recusa conservadora por página", () => {
  it("página 3 vazia invalida tudo, mesmo com >80 caracteres prévios", async () => {
    let page = 0;
    hook = async c => {
      if (c.ferramenta === "pdftoppm") page++;
      if (
        c.ferramenta === "tesseract" &&
        c.argumentos[0] !== "--list-langs" &&
        page === 3
      )
        return saida(`${header}\n${root}\n`);
      return undefined;
    };
    expect(await fail("texto_insuficiente")).toMatchObject({
      paginas: 3,
      paginasLidas: 2,
    });
  });
  it.each([0, 59, 75, 84])(
    "confiança %i insuficiente não aceita códigos/valores",
    async conf => {
      ocrText = tsv(conf);
      await fail("texto_insuficiente");
    }
  );
  it("nem 80 caracteres globais bastam se há poucos tokens na página", async () => {
    ocrText = tsv(96, ["x".repeat(100)]);
    await fail("texto_insuficiente");
  });
  it("reconstrói colunas com tab, sem remover zeros, delimitadores ou decimais", async () => {
    metadata = info(1);
    ocrText = [
      header,
      root,
      ...[
        "00001234",
        "Consulta",
        "médica",
        "123,45",
        "00123456",
        "Descrição",
        "literal",
        "0,00",
        "1.234,56",
        "Código",
        "Valor",
        "R$",
      ].map((s, i) => {
        const x = [20, 220, 290, 800][i % 4];
        return `5\t1\t1\t1\t${Math.floor(i / 4) + 1}\t${(i % 4) + 1}\t${x}\t${20 + Math.floor(i / 4) * 40}\t60\t20\t96\t${s}`;
      }),
      "",
    ].join("\n");
    const r = await engine.executarOcrLocalContrato(pdf, options());
    expect(r).toMatchObject({ status: "concluido" });
    if (r.status === "concluido")
      expect(r.texto).toContain("00001234\tConsulta médica\t123,45");
  });
  it.each([
    "garbage",
    tsv().replace("\t96\t", "\tNaN\t"),
    tsv().replace("\t96\t", "\t101\t"),
    tsv().replace("00001234", "secret\u0000"),
    tsv().replace("00001234", "code\u202e"),
    tsv().replace("\t60\t6\t", "\t99999\t6\t"),
    tsv() + tsv().split("\n")[2],
    tsv().replace("\t1000\t1000\t", "\t999\t1000\t"),
  ])("recusa TSV inválido, tokens fora da página ou ambíguos", async bad => {
    ocrText = bad;
    await fail("leitura_incompleta");
  });
  it("recusa UTF-8 incompleto sem truncar", async () => {
    hook = async c =>
      c.ferramenta === "tesseract" && c.argumentos[0] !== "--list-langs"
        ? saida(Buffer.from([0xc3]))
        : undefined;
    await fail("leitura_incompleta");
  });
  it("limita TSV da página mesmo no executor alternativo", async () => {
    hook = async c =>
      c.ferramenta === "tesseract" && c.argumentos[0] !== "--list-langs"
        ? saida(Buffer.alloc(1024 * 1024 + 1))
        : undefined;
    await fail("leitura_incompleta");
  });
  it("limita texto por página sem aceitar corte", async () => {
    ocrText = tsv(96, Array(700).fill("A".repeat(100)));
    await fail("leitura_incompleta");
  });
  it("limita texto total sem aceitar páginas parciais", async () => {
    metadata = info(12);
    ocrText = tsv(96, Array(1000).fill("A".repeat(50)));
    const r = await fail("leitura_incompleta");
    expect(r.paginasLidas).toBe(10);
  });
  it.each(["header", "dimension", "bytes", "mode"])(
    "recusa imagem inválida por %s",
    async kind => {
      hook = async c => {
        if (c.ferramenta !== "pdftoppm") return undefined;
        const f = `${c.argumentos.at(-1)}.pgm`;
        if (kind === "header") await fs.writeFile(f, "not PGM");
        if (kind === "dimension")
          await fs.writeFile(f, Buffer.from("P5\n2801 1000\n255\n"));
        if (kind === "bytes") await fs.writeFile(f, Buffer.alloc(8388609));
        if (kind === "mode") {
          await fs.writeFile(f, Buffer.from("P5\n1000 1000\n255\n"));
          await fs.chmod(f, 0o644);
        }
        return saida("");
      };
      await fail("leitura_incompleta");
    }
  );
});

describe("tempo, slot, taxa e temporários", () => {
  it("cancelamento prévio não cria processo nem temporário", async () => {
    const c = new AbortController();
    c.abort();
    await fail("cancelado", { signal: c.signal });
    expect(calls).toHaveLength(0);
  });
  it.each([0, -1, Number.NaN, Infinity])(
    "tempoMs inválido %s falha fechado",
    async tempoMs => {
      await fail("prazo_esgotado", { tempoMs });
      expect(calls).toHaveLength(0);
    }
  );
  it("prazo global não renova por página e não pode ser aumentado", async () => {
    let now = 1000;
    hook = async () => {
      now += 20000;
      return undefined;
    };
    await fail("prazo_esgotado", { agora: () => now, tempoMs: 999999 });
    expect(calls.map(c => c.timeoutMs)).toEqual([75000, 55000, 35000, 15000]);
  });
  it("relógio não monotônico falha fechado", async () => {
    let now = 1000;
    hook = async () => {
      now = 900;
      return undefined;
    };
    await fail("prazo_esgotado", { agora: () => now });
  });
  it("sinal durante OCR descarta duas páginas já lidas", async () => {
    const abort = new AbortController();
    let count = 0;
    hook = async c => {
      if (c.ferramenta === "pdftoppm" && ++count === 3) abort.abort();
      return undefined;
    };
    expect(await fail("cancelado", { signal: abort.signal })).toMatchObject({
      paginasLidas: 2,
    });
  });
  it("admissão simultânea não cria PDF nem enfileira Buffer", async () => {
    let release!: () => void;
    let start!: () => void;
    const begun = new Promise<void>(r => {
      start = r;
    });
    const wait = new Promise<void>(r => {
      release = r;
    });
    hook = async c => {
      if (c.ferramenta === "pdfinfo") {
        start();
        await wait;
      }
      return undefined;
    };
    const first = engine.executarOcrLocalContrato(pdf, options());
    await begun;
    const before = await fs.readdir(base);
    expect(await engine.executarOcrLocalContrato(pdf, options())).toMatchObject(
      { motivo: "operacao_em_andamento" }
    );
    expect(await fs.readdir(base)).toEqual(before);
    release();
    expect(await first).toMatchObject({ status: "concluido" });
    expect(await fs.readdir(base)).toEqual([]);
  });
  it("taxa local permite só 3 admissões/150s inclusive falhas, expira sem fila", async () => {
    let now = 1000;
    metadata = "invalid";
    for (let i = 0; i < 3; i++)
      await fail("pdf_invalido", { agora: () => now });
    expect(
      await engine.executarOcrLocalContrato(pdf, options({ agora: () => now }))
    ).toMatchObject({ motivo: "operacao_em_andamento" });
    expect(calls).toHaveLength(3);
    now = 151000;
    metadata = info(1);
    expect(
      await engine.executarOcrLocalContrato(pdf, options({ agora: () => now }))
    ).toMatchObject({ status: "concluido" });
  });
  it("temporários 0700, PDF readonly 0400, imagem 0600, uma imagem por vez", async () => {
    hook = async c => {
      expect((await fs.stat(c.diretorio)).mode & 0o777).toBe(0o700);
      expect(
        (await fs.stat(path.join(c.diretorio, "documento.pdf"))).mode & 0o777
      ).toBe(0o400);
      const entries = await fs.readdir(c.diretorio);
      expect(
        entries.filter(s => s.endsWith(".pgm")).length
      ).toBeLessThanOrEqual(1);
      if (c.ferramenta === "pdftoppm")
        expect((await fs.stat(`${c.argumentos.at(-1)}.pgm`)).mode & 0o777).toBe(
          0o600
        );
      return undefined;
    };
    expect(await engine.executarOcrLocalContrato(pdf, options())).toMatchObject(
      { status: "concluido" }
    );
    expect(await fs.readdir(base)).toEqual([]);
  });
});

describe("confirmação final e limpeza", () => {
  it.each(["cancelado", "prazo_esgotado", "leitura_incompleta"])(
    "%s durante cleanup não deixa devolver sucesso",
    async motivo => {
      let now = 1000;
      const abort = new AbortController();
      const rm = fs.rm.bind(fs);
      vi.spyOn(fs, "rm").mockImplementation(async (file, config) => {
        if (config?.recursive) {
          await rm(file, config);
          if (motivo === "cancelado") abort.abort();
          if (motivo === "prazo_esgotado") now += 75000;
          if (motivo === "leitura_incompleta")
            throw new Error("synthetic-private-secret");
          return;
        }
        return rm(file, config);
      });
      const result = await fail(motivo, {
        agora: () => now,
        signal: abort.signal,
      });
      expect(result).toMatchObject({ paginas: 3, paginasLidas: 3 });
    }
  );
  it("delimitador isolado com baixa confiança não é confirmado", async () => {
    ocrText = tsv(96, [...tokens, "|"]);
    ocrText = ocrText.replace(/96\t\|/, "40\t|");
    await fail("texto_insuficiente");
  });
});

function fakeChild() {
  // Runner tests do not spawn any real process.
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  mocks.spawn.mockReturnValue(child);
  return child;
}
function command(
  extra: Partial<ContratoOcrLocalComando> = {}
): ContratoOcrLocalComando {
  return {
    ferramenta: "tesseract",
    argumentos: ["synthetic.pgm", "stdout", "-l", "por+eng"],
    diretorio: base,
    timeoutMs: 1000,
    maxStdoutBytes: 100,
    ...extra,
  };
}
describe("runner: recursos/ambiente/close/saída", () => {
  it("prlimit, RAM/CPU/file caps e ambiente mínimo sem segredos herdados", async () => {
    process.env.OCR_SYNTHETIC_SECRET = "synthetic-private-secret";
    const child = fakeChild();
    const p = engine.executarContratoOcrLocalLimitado(command());
    child.stdout.write("texto");
    child.emit("close", 0, null);
    await expect(p).resolves.toEqual(saida("texto"));
    expect(mocks.spawn).toHaveBeenCalledWith(
      "/usr/bin/prlimit",
      expect.arrayContaining([
        "--as=268435456",
        "--cpu=1:1",
        "--core=0",
        "--fsize=8388608",
        "--nofile=64",
        "/usr/bin/tesseract",
      ]),
      expect.objectContaining({
        shell: false,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          LANG: "C",
          LC_ALL: "C",
          OMP_THREAD_LIMIT: "1",
          OMP_NUM_THREADS: "1",
          TMPDIR: base,
        },
      })
    );
    delete process.env.OCR_SYNTHETIC_SECRET;
  });
  it.each(["timeout", "abort"])(
    "%s usa SIGKILL e não resolve até close",
    async cause => {
      vi.useFakeTimers();
      const c = new AbortController();
      const child = fakeChild();
      const p = engine.executarContratoOcrLocalLimitado(
        command({ signal: c.signal })
      );
      let settled = false;
      void p.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      const rejection = expect(p).rejects.toMatchObject({
        motivo: cause === "abort" ? "cancelado" : "prazo_esgotado",
      });
      child.stdout.write("partial");
      if (cause === "abort") c.abort();
      else await vi.advanceTimersByTimeAsync(1001);
      await Promise.resolve();
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");
      expect(settled).toBe(false);
      child.emit("close", null, "SIGKILL");
      await rejection;
    }
  );
  it("wrapper mantém slot e temporário durante cancelamento até close do filho", async () => {
    const c = new AbortController();
    const child = fakeChild();
    let started!: () => void;
    const begun = new Promise<void>(r => {
      started = r;
    });
    mocks.spawn.mockImplementationOnce(() => {
      started();
      return child;
    });
    const p = engine.executarOcrLocalContrato(pdf, {
      signal: c.signal,
      diretorioTemporarioBase: base,
    });
    await begun;
    c.abort();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(await engine.executarOcrLocalContrato(pdf, options())).toMatchObject(
      { motivo: "operacao_em_andamento" }
    );
    expect(await fs.readdir(base)).toHaveLength(1);
    child.emit("close", null, "SIGKILL");
    expect(await p).toMatchObject({ motivo: "cancelado" });
    expect(await fs.readdir(base)).toEqual([]);
  });
  it.each(["stdout", "stderr"] as const)(
    "%s bounded stream mata sem truncamento",
    async stream => {
      const child = fakeChild();
      const p = engine.executarContratoOcrLocalLimitado(command());
      const rejection = expect(p).rejects.toMatchObject({
        motivo: "leitura_incompleta",
      });
      child[stream].write(Buffer.alloc(stream === "stdout" ? 101 : 8193));
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");
      child.emit("close", null, "SIGKILL");
      await rejection;
    }
  );
  it.each(["stdout", "stderr"] as const)(
    "erro no pipe %s falha fechado",
    async stream => {
      const child = fakeChild();
      const p = engine.executarContratoOcrLocalLimitado(command());
      const rejection = expect(p).rejects.toMatchObject({
        motivo: "leitura_incompleta",
      });
      child[stream].emit("error", new Error("synthetic-private-secret"));
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");
      child.emit("close", null, "SIGKILL");
      await rejection;
    }
  );
  it("sanitiza stderr antes de devolver; nenhuma mensagem raw", async () => {
    const child = fakeChild();
    const p = engine.executarContratoOcrLocalLimitado(command());
    child.stderr.write("synthetic-private-secret /private/document.pdf");
    child.emit("close", 0, null);
    await expect(p).resolves.toEqual({
      stdout: Buffer.alloc(0),
      diagnostico: "emitido",
    });
  });
  it("classifica senha sem expor diagnóstico", async () => {
    const child = fakeChild();
    const p = engine.executarContratoOcrLocalLimitado(command());
    const rejection = expect(p).rejects.toMatchObject({
      motivo: "pdf_protegido",
    });
    child.stderr.write(
      "Command Line Error: Incorrect password synthetic-private-secret"
    );
    child.emit("close", 1, null);
    await rejection;
  });
  it.each(["spawn", "exit", "signal"])(
    "falha %s nunca passa como sucesso",
    async cause => {
      const child = fakeChild();
      const p = engine.executarContratoOcrLocalLimitado(command());
      const rejection = expect(p).rejects.toMatchObject({
        motivo:
          cause === "spawn" ? "binarios_indisponiveis" : "leitura_incompleta",
      });
      if (cause === "spawn")
        child.emit("error", new Error("ENOENT synthetic-private-secret"));
      child.emit(
        "close",
        cause === "exit" ? 2 : null,
        cause === "signal" ? "SIGKILL" : null
      );
      await rejection;
    }
  );
  it("sinal previamente abortado não inicia filho", async () => {
    const c = new AbortController();
    c.abort();
    await expect(
      engine.executarContratoOcrLocalLimitado(command({ signal: c.signal }))
    ).rejects.toMatchObject({ motivo: "cancelado" });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

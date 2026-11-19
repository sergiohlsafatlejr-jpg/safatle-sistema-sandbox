import { spawn } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

/** Admission limits, NOT a capacity, accuracy or fidelity guarantee. */
export const CONTRATOS_OCR_LOCAL_LIMITES = Object.freeze({
  bytesPdf: 32 * 1024 * 1024,
  paginasPdf: 25,
  documentosLote: 3,
  bytesLote: 32 * 1024 * 1024,
  paginasLote: 25,
  tempoDocumentoMs: 75000,
  tempoLoteMs: 150000,
});

export type ContratoOcrLocalMotivo =
  | "pdf_invalido"
  | "pdf_protegido"
  | "limite_bytes"
  | "limite_paginas"
  | "prazo_esgotado"
  | "cancelado"
  | "binarios_indisponiveis"
  | "leitura_incompleta"
  | "texto_insuficiente"
  | "operacao_em_andamento";
export type ContratoOcrLocalResultado =
  | {
      status: "concluido";
      completo: true;
      paginas: number;
      paginasLidas: number;
      texto: string;
      paginasTexto: Array<{ numero: number; texto: string }>;
    }
  | {
      status: "ocr_necessario";
      completo: false;
      paginas: number;
      paginasLidas: number;
      motivo: ContratoOcrLocalMotivo;
      avisoSeguro: string;
    };

// The container has 512 MiB INCLUDING its in-memory /tmp. A child gets at most
// 256 MiB virtual address space and one OpenMP thread, with only one OCR slot.
// This is not an aggregate RSS guarantee for the application/Chromium/other readers.
const MEMORIA_FILHO = 256 * 1024 * 1024;
const MAX_LADO = 2800;
const MAX_IMAGEM_BYTES = 8 * 1024 * 1024;
const MAX_INFO_BYTES = 64 * 1024;
const MAX_TSV_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 8 * 1024;
const MAX_TEXTO_PAGINA_BYTES = 64 * 1024;
const MAX_TEXTO_TOTAL_BYTES = 512 * 1024;
const MAX_PALAVRAS_PAGINA = 6000;
const MAX_LINHAS_PAGINA = 1500;
const AVISOS: Readonly<Record<ContratoOcrLocalMotivo, string>> = Object.freeze({
  pdf_invalido:
    "O arquivo não pôde ser confirmado como PDF íntegro; nenhuma leitura foi aceita.",
  pdf_protegido:
    "PDF protegido ou criptografado; nenhuma leitura automática foi aceita.",
  limite_bytes:
    "O PDF excede o limite local de 32 MiB; nenhuma leitura foi aceita.",
  limite_paginas:
    "O PDF excede o limite local de 25 páginas; nenhuma leitura parcial foi aceita.",
  prazo_esgotado:
    "O prazo global de OCR local esgotou; nenhuma leitura parcial foi aceita.",
  cancelado: "OCR local cancelado; nenhuma leitura parcial foi aceita.",
  binarios_indisponiveis:
    "As ferramentas ou os idiomas do OCR local estão indisponíveis.",
  leitura_incompleta:
    "Não foi possível confirmar a leitura integral; o documento continua pendente de OCR.",
  texto_insuficiente:
    "Uma página não forneceu texto e confiança suficientes; o documento continua pendente de OCR.",
  operacao_em_andamento:
    "OCR local ocupado ou limite de frequência atingido; tente novamente após consultar o status.",
});

class FalhaLocal extends Error {
  constructor(readonly motivo: ContratoOcrLocalMotivo) {
    super(AVISOS[motivo]);
    this.name = "ContratoOcrLocalFalha";
  }
}
function falhar(motivo: ContratoOcrLocalMotivo): never {
  throw new FalhaLocal(motivo);
}
function pendente(
  motivo: ContratoOcrLocalMotivo,
  paginas = 0,
  paginasLidas = 0
): ContratoOcrLocalResultado {
  return {
    status: "ocr_necessario",
    completo: false,
    paginas,
    paginasLidas,
    motivo,
    avisoSeguro: AVISOS[motivo],
  };
}

export interface ContratoOcrLocalComando {
  ferramenta: "pdfinfo" | "pdftoppm" | "tesseract";
  argumentos: string[];
  diretorio: string;
  timeoutMs: number;
  maxStdoutBytes: number;
  signal?: AbortSignal;
}
export interface ContratoOcrLocalSaida {
  stdout: Buffer;
  // Only this allowlisted classification leaves the runner, never raw stderr.
  diagnostico: "nenhum" | "protegido" | "emitido";
}
export type ContratoOcrLocalExecutor = (
  comando: ContratoOcrLocalComando
) => Promise<ContratoOcrLocalSaida>;

/** Linux only: bounded streaming, no shell/secrets/network API, SIGKILL then
 * WAIT for close (including pipes) before settling and releasing the OCR slot.
 * prlimit execs the actual binary; it does not spawn a detached grandchild. */
export const executarContratoOcrLocalLimitado: ContratoOcrLocalExecutor =
  comando => {
    if (comando.signal?.aborted)
      return Promise.reject(new FalhaLocal("cancelado"));
    if (!Number.isFinite(comando.timeoutMs) || comando.timeoutMs <= 0)
      return Promise.reject(new FalhaLocal("prazo_esgotado"));
    return new Promise((resolve, reject) => {
      let child: ReturnType<typeof spawn>;
      try {
        const cpu = Math.max(1, Math.ceil(comando.timeoutMs / 1000));
        child = spawn(
          "/usr/bin/prlimit",
          [
            `--as=${MEMORIA_FILHO}`,
            `--cpu=${cpu}:${cpu}`,
            "--core=0",
            `--fsize=${MAX_IMAGEM_BYTES}`,
            "--nofile=64",
            "--",
            `/usr/bin/${comando.ferramenta}`,
            ...comando.argumentos,
          ],
          {
            shell: false,
            detached: false,
            windowsHide: true,
            cwd: comando.diretorio,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              LANG: "C",
              LC_ALL: "C",
              OMP_THREAD_LIMIT: "1",
              OMP_NUM_THREADS: "1",
              TMPDIR: comando.diretorio,
            },
          }
        );
      } catch {
        reject(new FalhaLocal("binarios_indisponiveis"));
        return;
      }
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let failure: FalhaLocal | undefined;
      const stop = (motivo: ContratoOcrLocalMotivo) => {
        if (failure) return;
        failure = new FalhaLocal(motivo);
        child.kill("SIGKILL");
      };
      const onAbort = () => stop("cancelado");
      const timer = setTimeout(() => stop("prazo_esgotado"), comando.timeoutMs);
      comando.signal?.addEventListener("abort", onAbort, { once: true });
      if (comando.signal?.aborted) onAbort();
      child.stdout!.on("data", (chunk: Buffer) => {
        if (failure) return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > comando.maxStdoutBytes) {
          stop("leitura_incompleta");
          return;
        }
        stdout.push(Buffer.from(chunk));
      });
      child.stderr!.on("data", (chunk: Buffer) => {
        if (failure) return;
        stderrBytes += chunk.length;
        if (stderrBytes > MAX_STDERR_BYTES) {
          stop("leitura_incompleta");
          return;
        }
        stderr.push(Buffer.from(chunk));
      });
      child.stdout!.on("error", () => stop("leitura_incompleta"));
      child.stderr!.on("error", () => stop("leitura_incompleta"));
      child.on("error", () => stop("binarios_indisponiveis"));
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        comando.signal?.removeEventListener("abort", onAbort);
        if (failure) {
          reject(failure);
          return;
        }
        // Password classification is bounded and internal; paths/content never leave it.
        const diagnostic = Buffer.concat(stderr, stderrBytes).toString("utf8");
        const protegido =
          /incorrect password|password required|encrypted|permission denied to (?:copy|extract)/i.test(
            diagnostic
          );
        if (protegido) {
          reject(new FalhaLocal("pdf_protegido"));
          return;
        }
        if (code !== 0 || signal) {
          reject(new FalhaLocal("leitura_incompleta"));
          return;
        }
        resolve({
          stdout: Buffer.concat(stdout, stdoutBytes),
          diagnostico: diagnostic.trim() ? "emitido" : "nenhum",
        });
      });
    });
  };

export interface ContratoOcrLocalOpcoes {
  signal?: AbortSignal;
  /** May shorten, never lengthen the 75s document-wide deadline. */
  tempoMs?: number;
  /** Trusted in-process test seams; never accept these from a request payload. */
  executar?: ContratoOcrLocalExecutor;
  agora?: () => number;
  diretorioTemporarioBase?: string;
}

function decodificar(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return falhar("leitura_incompleta");
  }
}
/** Poppler may silently rebuild broken xref tables. Bounded classic-table
 * checks reject that recovery before OCR. Unsupported xref streams/hybrid
 * tables fail closed, rather than claiming integrity without decoding them.
 * This is deliberately NOT a complete PDF conformance/security validator. */
function estruturaFinalValida(bytes: Buffer): boolean {
  const tail = bytes.subarray(-1024).toString("latin1");
  const match = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
  if (!match) return false;
  let offset = Number(match[1]);
  let entradas = 0;
  const vistos = new Set<number>();
  for (let revisao = 0; revisao < 32; revisao++) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 8 ||
      offset >= bytes.length - 16 ||
      vistos.has(offset)
    )
      return false;
    vistos.add(offset);
    const target = bytes
      .subarray(offset, Math.min(bytes.length, offset + 1024 * 1024))
      .toString("latin1");
    const inicio = /^xref[ \t]*(?:\r\n|\n|\r)/.exec(target);
    if (!inicio) return false;
    let pos = inicio[0].length;
    const objetos = new Set<number>();
    while (true) {
      const subsection = /^(\d+)[ \t]+(\d+)[ \t]*(?:\r\n|\n|\r)/.exec(
        target.slice(pos, pos + 80)
      );
      if (!subsection) break;
      const first = Number(subsection[1]);
      const count = Number(subsection[2]);
      if (
        !Number.isSafeInteger(first) ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        first + count > 1000000 ||
        (entradas += count) > 50000
      )
        return false;
      pos += subsection[0].length;
      for (let i = 0; i < count; i++) {
        const entry =
          /^(\d{10})[ \t](\d{5})[ \t]([nf])[ \t]*(?:\r\n|\n|\r)/.exec(
            target.slice(pos, pos + 32)
          );
        if (!entry || objetos.has(first + i)) return false;
        objetos.add(first + i);
        pos += entry[0].length;
        if (entry[3] === "n") {
          const ptr = Number(entry[1]);
          const gen = Number(entry[2]);
          if (ptr < 8 || ptr >= offset || gen > 65535) return false;
          const objectHeader = bytes.subarray(ptr, ptr + 80).toString("latin1");
          if (
            !new RegExp(`^${first + i}\\s+${gen}\\s+obj\\b`).test(objectHeader)
          )
            return false;
        }
      }
    }
    const trailer = /^trailer\s*<<([\s\S]*?)>>/.exec(
      target.slice(pos, pos + 4096)
    );
    if (
      !trailer ||
      /\/XRefStm\b/.test(trailer[1]) ||
      !/\/Size\s+\d+\b/.test(trailer[1])
    )
      return false;
    const prev = /\/Prev\s+(\d+)\b/.exec(trailer[1]);
    if (!prev) return true;
    const previous = Number(prev[1]);
    if (previous >= offset) return false;
    offset = previous;
  }
  return false;
}
function inteiro(value: string, minimo = 0): number {
  if (!/^\d+$/.test(value)) falhar("leitura_incompleta");
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < minimo) falhar("leitura_incompleta");
  return n;
}
interface Dimensoes {
  largura: number;
  altura: number;
}
function metadados(info: string): { paginas: number; dimensoes: Dimensoes[] } {
  const pages = [...info.matchAll(/^Pages:\s*(\d+)\s*$/gm)];
  const encrypted = [...info.matchAll(/^Encrypted:\s*(yes|no)\b.*$/gm)];
  if (pages.length !== 1 || encrypted.length !== 1) falhar("pdf_invalido");
  const paginas = inteiro(pages[0][1], 1);
  if (encrypted[0][1] === "yes") falhar("pdf_protegido");
  if (paginas > CONTRATOS_OCR_LOCAL_LIMITES.paginasPdf)
    falhar("limite_paginas");
  const dimensoes: Dimensoes[] = [];
  for (let n = 1; n <= paginas; n++) {
    const found = [
      ...info.matchAll(
        new RegExp(
          `^Page\\s+${n} size:\\s*([0-9.]+) x ([0-9.]+) pts[^\\r\\n]*$`,
          "gm"
        )
      ),
    ];
    const rotation = [
      ...info.matchAll(
        new RegExp(`^Page\\s+${n} rot:\\s*(0|90|180|270)\\s*$`, "gm")
      ),
    ];
    if (found.length !== 1 || rotation.length !== 1) falhar("pdf_invalido");
    const largura = Number(found[0][1]);
    const altura = Number(found[0][2]);
    if (
      ![largura, altura].every(v => Number.isFinite(v) && v >= 1 && v <= 14400)
    )
      falhar("pdf_invalido");
    dimensoes.push({ largura, altura });
  }
  return { paginas, dimensoes };
}
async function validarImagem(file: string): Promise<Dimensoes> {
  const handle = await fs.open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.size > MAX_IMAGEM_BYTES ||
      (stat.mode & 0o777) !== 0o600
    )
      falhar("leitura_incompleta");
    const header = Buffer.alloc(256);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    // Poppler's binary grayscale PGM: no image decoder, no compressed-image bomb.
    const match = /^P5\s+(\d+)\s+(\d+)\s+255\n/.exec(
      header.subarray(0, bytesRead).toString("ascii")
    );
    if (!match) falhar("leitura_incompleta");
    const largura = inteiro(match[1], 1);
    const altura = inteiro(match[2], 1);
    if (
      largura > MAX_LADO ||
      altura > MAX_LADO ||
      stat.size !== Buffer.byteLength(match[0], "ascii") + largura * altura
    )
      falhar("leitura_incompleta");
    return { largura, altura };
  } finally {
    await handle.close();
  }
}

interface Palavra {
  texto: string;
  conf: number;
  x: number;
  y: number;
  w: number;
  h: number;
  linha: string;
}
interface Linha {
  palavras: Palavra[];
  y: number;
  h: number;
}
/** TSV geometry reconstructs rows and column gaps, retaining literal tokens.
 * No spelling correction, numeric normalization, clause analysis or LLM.
 * Conservative confidence gates can reject readable PDFs, and cannot prove
 * that OCR has not omitted/misrecognized a high-confidence token. */
function lerTsv(tsv: string, imagem: Dimensoes): string {
  const rows = tsv.split(/\r?\n/);
  if (
    rows.shift() !==
    "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"
  )
    falhar("leitura_incompleta");
  const palavras: Palavra[] = [];
  const ids = new Set<string>();
  let raiz = false;
  for (const row of rows) {
    if (!row) continue;
    const c = row.split("\t");
    if (c.length !== 12) falhar("leitura_incompleta");
    const level = inteiro(c[0], 1);
    if (level > 5 || inteiro(c[1], 1) !== 1) falhar("leitura_incompleta");
    const block = inteiro(c[2]);
    const par = inteiro(c[3]);
    const line = inteiro(c[4]);
    const word = inteiro(c[5]);
    const x = inteiro(c[6]);
    const y = inteiro(c[7]);
    const w = inteiro(c[8]);
    const h = inteiro(c[9]);
    if (x + w > imagem.largura || y + h > imagem.altura)
      falhar("leitura_incompleta");
    if (level === 1) {
      if (
        raiz ||
        x !== 0 ||
        y !== 0 ||
        w !== imagem.largura ||
        h !== imagem.altura
      )
        falhar("leitura_incompleta");
      raiz = true;
    }
    if (level !== 5) {
      if (c[11] || c[10] !== "-1") falhar("leitura_incompleta");
      continue;
    }
    if (
      !raiz ||
      !block ||
      !par ||
      !line ||
      !word ||
      !w ||
      !h ||
      !/^\d+(?:\.\d+)?$/.test(c[10])
    )
      falhar("leitura_incompleta");
    const conf = Number(c[10]);
    const texto = c[11];
    if (
      !texto ||
      conf > 100 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(texto)
    )
      falhar("leitura_incompleta");
    const id = `${block}/${par}/${line}/${word}`;
    if (ids.has(id)) falhar("leitura_incompleta");
    ids.add(id);
    palavras.push({
      texto,
      conf,
      x,
      y,
      w,
      h,
      linha: `${block}/${par}/${line}`,
    });
    if (palavras.length > MAX_PALAVRAS_PAGINA) falhar("leitura_incompleta");
  }
  if (!raiz) falhar("leitura_incompleta");
  const legiveis = palavras.filter(p => /[\p{L}\p{N}]/u.test(p.texto));
  const caracteres = legiveis.reduce((n, p) => n + [...p.texto].length, 0);
  const media =
    legiveis.reduce((n, p) => n + p.conf * [...p.texto].length, 0) /
    Math.max(1, caracteres);
  if (
    legiveis.length < 6 ||
    caracteres < 40 ||
    media < 85 ||
    palavras.some(p => p.conf < 60 || (/\d/u.test(p.texto) && p.conf < 85))
  )
    falhar("texto_insuficiente");

  const grupos = new Map<string, Palavra[]>();
  for (const palavra of palavras) {
    const grupo = grupos.get(palavra.linha) ?? [];
    grupo.push(palavra);
    grupos.set(palavra.linha, grupo);
  }
  if (grupos.size > MAX_LINHAS_PAGINA) falhar("leitura_incompleta");
  const linhas: Linha[] = [...grupos.values()]
    .map(ps => {
      const y = Math.min(...ps.map(p => p.y));
      return { palavras: ps, y, h: Math.max(...ps.map(p => p.y + p.h)) - y };
    })
    .sort(
      (a, b) =>
        a.y - b.y ||
        Math.min(...a.palavras.map(p => p.x)) -
          Math.min(...b.palavras.map(p => p.x))
    );
  const reunidas: Linha[] = [];
  for (const linha of linhas) {
    const ultima = reunidas[reunidas.length - 1];
    const overlap = ultima
      ? Math.min(ultima.y + ultima.h, linha.y + linha.h) -
        Math.max(ultima.y, linha.y)
      : 0;
    if (ultima && overlap >= Math.min(ultima.h, linha.h) * 0.6) {
      ultima.palavras.push(...linha.palavras);
      ultima.h = Math.max(ultima.y + ultima.h, linha.y + linha.h) - ultima.y;
    } else reunidas.push(linha);
  }
  const texto = reunidas
    .map(linha => {
      const ps = linha.palavras.sort((a, b) => a.x - b.x);
      let saida = ps[0].texto;
      for (let i = 1; i < ps.length; i++) {
        const prev = ps[i - 1];
        const atual = ps[i];
        const gap = atual.x - (prev.x + prev.w);
        if (gap < -Math.min(prev.w, atual.w) * 0.15)
          falhar("leitura_incompleta");
        const charWidth = prev.w / Math.max(1, [...prev.texto].length);
        saida +=
          (gap > Math.max(24, charWidth * 2.5) ? "\t" : " ") + atual.texto;
      }
      return saida;
    })
    .join("\n");
  if (Buffer.byteLength(texto, "utf8") > MAX_TEXTO_PAGINA_BYTES)
    falhar("leitura_incompleta");
  return texto;
}

// Fail closed, no queue and no retained queued Buffers/tmp PDFs. This is local
// to this Node module/process, not a distributed/application-wide resource lock.
let ocupado = false;
let admissoes: number[] = [];
let ultimoRelogio = -Infinity;

/** Pure local OCR over an EXISTING PDF Buffer. Batch sums/deadline must be
 * enforced by the caller using LIMITES; this engine never loads storage/DB/LLM.
 * All admitted pages must pass, in order. Failure never exposes partial text. */
export async function executarOcrLocalContrato(
  bytes: Buffer,
  options: ContratoOcrLocalOpcoes = {}
): Promise<ContratoOcrLocalResultado> {
  const agora = options.agora ?? (() => performance.now());
  const inicio = agora();
  if (options.signal?.aborted) return pendente("cancelado");
  if (!Buffer.isBuffer(bytes) || !bytes.length) return pendente("pdf_invalido");
  if (bytes.length > CONTRATOS_OCR_LOCAL_LIMITES.bytesPdf)
    return pendente("limite_bytes");
  if (
    !/^%PDF-\d\.\d\b/.test(bytes.subarray(0, 16).toString("ascii")) ||
    !bytes.subarray(-1024).includes(Buffer.from("%%EOF"))
  )
    return pendente("pdf_invalido");
  const tempo = options.tempoMs ?? CONTRATOS_OCR_LOCAL_LIMITES.tempoDocumentoMs;
  if (!Number.isFinite(inicio) || !Number.isFinite(tempo) || tempo <= 0)
    return pendente("prazo_esgotado");
  const prazo =
    inicio + Math.min(tempo, CONTRATOS_OCR_LOCAL_LIMITES.tempoDocumentoMs);
  if (ocupado || inicio < ultimoRelogio)
    return pendente("operacao_em_andamento");
  admissoes = admissoes.filter(
    t => inicio - t < CONTRATOS_OCR_LOCAL_LIMITES.tempoLoteMs
  );
  if (admissoes.length >= CONTRATOS_OCR_LOCAL_LIMITES.documentosLote)
    return pendente("operacao_em_andamento");
  ocupado = true;
  admissoes.push(inicio);
  ultimoRelogio = inicio;
  let diretorio: string | undefined;
  let paginas = 0;
  let paginasLidas = 0;
  let leituraConfirmada = false;
  let ultimo = inicio;
  const restante = () => {
    if (options.signal?.aborted) falhar("cancelado");
    const now = agora();
    if (!Number.isFinite(now) || now < ultimo || now >= prazo)
      falhar("prazo_esgotado");
    ultimo = now;
    return Math.max(1, Math.floor(prazo - now));
  };
  const executar = options.executar ?? executarContratoOcrLocalLimitado;
  const run = async (
    ferramenta: ContratoOcrLocalComando["ferramenta"],
    argumentos: string[],
    maxStdoutBytes: number
  ) => {
    const result = await executar({
      ferramenta,
      argumentos,
      diretorio: diretorio!,
      timeoutMs: restante(),
      maxStdoutBytes,
      signal: options.signal,
    });
    restante();
    if (
      !result ||
      !Buffer.isBuffer(result.stdout) ||
      result.stdout.length > maxStdoutBytes
    )
      falhar("leitura_incompleta");
    if (result.diagnostico === "protegido") falhar("pdf_protegido");
    if (result.diagnostico !== "nenhum")
      falhar(ferramenta === "pdfinfo" ? "pdf_invalido" : "leitura_incompleta");
    return decodificar(result.stdout);
  };
  try {
    restante();
    if (!estruturaFinalValida(bytes)) falhar("pdf_invalido");
    if (!options.executar) {
      try {
        for (const binary of ["prlimit", "pdfinfo", "pdftoppm", "tesseract"]) {
          await fs.access(`/usr/bin/${binary}`, constants.X_OK);
          restante();
        }
      } catch (error) {
        if (error instanceof FalhaLocal) throw error;
        falhar("binarios_indisponiveis");
      }
    }
    restante();
    diretorio = await fs.mkdtemp(
      path.join(
        options.diretorioTemporarioBase ?? tmpdir(),
        "contratos-ocr-local-"
      )
    );
    await fs.chmod(diretorio, 0o700);
    const pdf = path.join(diretorio, "documento.pdf");
    await fs.writeFile(pdf, bytes, { flag: "wx", mode: 0o600 });
    await fs.chmod(pdf, 0o400);
    restante();
    // Preflight every page's dimensions BEFORE ANY render, with capped metadata.
    const info = await run(
      "pdfinfo",
      [
        "-enc",
        "UTF-8",
        "-box",
        "-f",
        "1",
        "-l",
        String(CONTRATOS_OCR_LOCAL_LIMITES.paginasPdf),
        pdf,
      ],
      MAX_INFO_BYTES
    );
    const count = /^Pages:\s*(\d+)\s*$/m.exec(info);
    if (count && Number.isSafeInteger(Number(count[1])))
      paginas = Number(count[1]);
    const meta = metadados(info);
    paginas = meta.paginas;
    const idiomas = await run("tesseract", ["--list-langs"], MAX_INFO_BYTES);
    const langs = new Set(idiomas.split(/\r?\n/).map(s => s.trim()));
    if (!langs.has("por") || !langs.has("eng"))
      falhar("binarios_indisponiveis");
    const paginasTexto: Array<{ numero: number; texto: string }> = [];
    let totalBytes = 0;
    for (let numero = 1; numero <= paginas; numero++) {
      restante();
      // Dimensions have been validated for this page, not guessed from page 1.
      if (!meta.dimensoes[numero - 1]) falhar("leitura_incompleta");
      const prefix = path.join(diretorio, "pagina");
      const image = `${prefix}.pgm`;
      try {
        await fs.writeFile(image, Buffer.alloc(0), { flag: "wx", mode: 0o600 });
        await run(
          "pdftoppm",
          [
            "-f",
            String(numero),
            "-l",
            String(numero),
            "-r",
            "144",
            "-scale-to",
            String(MAX_LADO),
            "-gray",
            "-singlefile",
            pdf,
            prefix,
          ],
          MAX_INFO_BYTES
        );
        const dimensoes = await validarImagem(image);
        restante();
        const tsv = await run(
          "tesseract",
          [
            image,
            "stdout",
            "-l",
            "por+eng",
            "--dpi",
            "144",
            "--psm",
            "6",
            "tsv",
          ],
          MAX_TSV_BYTES
        );
        const texto = lerTsv(tsv, dimensoes);
        totalBytes += Buffer.byteLength(texto, "utf8") + (numero > 1 ? 2 : 0);
        if (totalBytes > MAX_TEXTO_TOTAL_BYTES) falhar("leitura_incompleta");
        restante();
        paginasTexto.push({ numero, texto });
        paginasLidas++;
      } finally {
        await fs.rm(image, { force: true });
      }
    }
    restante();
    if (paginasLidas !== paginas) falhar("leitura_incompleta");
    leituraConfirmada = true;
    return {
      status: "concluido",
      completo: true,
      paginas,
      paginasLidas,
      texto: paginasTexto.map(p => p.texto).join("\n\n"),
      paginasTexto,
    };
  } catch (error) {
    // Never log/expose subprocess messages, paths, buffers, document text or secrets.
    return pendente(
      error instanceof FalhaLocal ? error.motivo : "leitura_incompleta",
      paginas,
      paginasLidas
    );
  } finally {
    try {
      if (diretorio) await fs.rm(diretorio, { recursive: true, force: true });
    } catch {
      return pendente("leitura_incompleta", paginas, paginasLidas);
    } finally {
      ocupado = false;
    }
    if (leituraConfirmada) {
      try {
        restante();
      } catch (error) {
        return pendente(
          error instanceof FalhaLocal ? error.motivo : "leitura_incompleta",
          paginas,
          paginasLidas
        );
      }
    }
  }
}

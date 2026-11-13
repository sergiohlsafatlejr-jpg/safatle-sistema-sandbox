import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { inflateSync } from "node:zlib";
import { Ocr188Error, type Ocr188Motivo } from "./contratosOcrIssue188";

// Dedicated OCR renderer: no upload/parser/core imports, temporary files, shell,
// network calls or inherited environment. These are admission limits, not OCR
// accuracy guarantees. Fixed host binaries must be provisioned by deployment.
const PDF_BYTES = 2 * 1024 * 1024;
const PNG_BYTES = 4 * 1024 * 1024;
const DIMENSION = 3000;
const PIXELS = 9_000_000;
const STDERR_BYTES = 4096;
const PAGE_MS = 12_000;
const TOTAL_MS = 24_000; // Includes the bounded, independent page-count check.
const ENV = Object.freeze({ PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" });
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const DATA_URL_BYTES = 11_200_000;

function interrompido(signal: AbortSignal): Ocr188Error {
  return new Ocr188Error(signal.reason instanceof Ocr188Error && signal.reason.motivo === "prazo_esgotado"
    ? "prazo_esgotado" : "cancelado");
}
function verificarPrazo(signal: AbortSignal, deadline: number) {
  if (signal.aborted) throw interrompido(signal);
  if (performance.now() >= deadline) throw new Ocr188Error("prazo_esgotado");
}

/** prlimit execs the selected fixed Poppler binary (same PID), not a shell or
 * Node wrapper. RLIMIT_AS/CPU are hard + soft ceilings; no core/file output.
 * Reject immediately on cancellation/overflow, SIGKILL and keep pipes draining
 * until close. A bounded cleanup fallback also covers a broken child/pipe. */
function executarPoppler(
  binary: "/usr/bin/pdfinfo" | "/usr/bin/pdftoppm", args: string[], bytes: Buffer,
  signal: AbortSignal, deadline: number, wallMs: number, stdoutLimit: number,
): Promise<Buffer> {
  verificarPrazo(signal, deadline);
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("/usr/bin/prlimit", [
        "--as=536870912:536870912", "--cpu=12:12", "--core=0:0", "--fsize=0:0", "--",
        binary, ...args,
      ], { shell: false, cwd: "/", env: ENV, stdio: ["pipe", "pipe", "pipe"] });
    } catch { reject(new Ocr188Error("ia_indisponivel")); return; }
    const output: Buffer[] = [];
    let outputBytes = 0, stderrBytes = 0, settled = false;
    let diagnostic = false, diagnosticInfrastructure = false, inputFailed = false;
    let diagnosticPrefix = Buffer.alloc(0);
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    const finish = (error?: Ocr188Error, value?: Buffer) => {
      if (settled) return;
      settled = true;
      cleanup();
      output.length = 0;
      if (error) reject(error); else resolve(value!);
    };
    const stop = (motivo: Ocr188Motivo) => {
      if (settled) return;
      try { child.kill("SIGKILL"); } catch { /* No raw process errors escape. */ }
      child.stdin?.destroy();
      finish(new Ocr188Error(motivo));
      cleanupTimer = setTimeout(() => {
        child.stdout?.destroy(); child.stderr?.destroy();
      }, 250);
      cleanupTimer.unref();
    };
    const abort = () => stop(interrompido(signal).motivo);
    const timer = setTimeout(() => stop("prazo_esgotado"), Math.min(wallMs, Math.max(1, deadline - performance.now())));
    timer.unref();
    signal.addEventListener("abort", abort, { once: true });
    child.stdout!.on("data", (chunk: Buffer) => {
      if (settled) return; // Flowing mode drains late output without retaining it.
      outputBytes += chunk.length;
      if (outputBytes > stdoutLimit) { stop("limite_bytes"); return; }
      output.push(chunk);
    });
    child.stderr!.on("data", (chunk: Buffer) => {
      if (settled) return;
      stderrBytes += chunk.length;
      if (stderrBytes > STDERR_BYTES) { stop("limite_bytes"); return; }
      diagnostic = true; // Includes repair warnings: never accept a repaired PDF.
      // Only classify an infrastructure diagnostic; never return/store its text.
      if (diagnosticPrefix.length < 8) diagnosticPrefix = Buffer.concat([
        diagnosticPrefix, chunk.subarray(0, 8 - diagnosticPrefix.length),
      ]);
      diagnosticInfrastructure ||= diagnosticPrefix.equals(Buffer.from("prlimit:"));
    });
    child.stdin!.on("error", () => { inputFailed = true; });
    child.stdout!.on("error", () => stop("pdf_invalido"));
    child.stderr!.on("error", () => stop("pdf_invalido"));
    child.on("error", () => stop("ia_indisponivel"));
    child.on("close", (code, killedBy) => {
      if (cleanupTimer) clearTimeout(cleanupTimer);
      if (settled) return;
      try {
        verificarPrazo(signal, deadline);
        if (diagnosticInfrastructure || code === 126 || code === 127) throw new Ocr188Error("ia_indisponivel");
        if (killedBy === "SIGXCPU" || killedBy === "SIGKILL") throw new Ocr188Error("prazo_esgotado");
        if (code !== 0 || diagnostic || inputFailed || !outputBytes) throw new Ocr188Error("pdf_invalido");
        finish(undefined, Buffer.concat(output, outputBytes));
      } catch (error) { finish(error instanceof Ocr188Error ? error : new Ocr188Error("pdf_invalido")); }
    });
    if (signal.aborted) { abort(); return; }
    try { child.stdin!.end(bytes); } catch { stop("pdf_invalido"); }
  });
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c >>> 0;
}
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Validate, do NOT re-encode/strip/resize. Accept only the canonical RGB8,
 * noninterlaced PNG produced by this pdftoppm invocation. CRC on every chunk,
 * exact zlib/scanline length and filters prevent truncated/concatenated output. */
function validarPng(png: Buffer): { largura: number; altura: number } {
  const invalid = () => { throw new Ocr188Error("pdf_invalido"); };
  if (png.length > PNG_BYTES) throw new Ocr188Error("limite_bytes");
  if (png.length < 57 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) invalid();
  let offset = 8, largura = 0, altura = 0, seenHeader = false, seenPhysical = false;
  let seenData = false, seenEnd = false;
  const idat: Buffer[] = [];
  while (offset < png.length) {
    if (png.length - offset < 12) invalid();
    const length = png.readUInt32BE(offset);
    if (length > png.length - offset - 12) invalid();
    const type = png.toString("latin1", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (crc32(png.subarray(offset + 4, offset + 8 + length)) !== png.readUInt32BE(offset + 8 + length)) invalid();
    if (!seenHeader && type !== "IHDR") invalid();
    if (type === "IHDR") {
      if (seenHeader || length !== 13) invalid();
      seenHeader = true;
      largura = data.readUInt32BE(0); altura = data.readUInt32BE(4);
      if (!largura || !altura || largura > DIMENSION || altura > DIMENSION || largura * altura > PIXELS) invalid();
      if (data[8] !== 8 || data[9] !== 2 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) invalid();
    } else if (type === "pHYs") {
      if (seenPhysical || seenData || length !== 9 || data[8] > 1) invalid();
      seenPhysical = true;
    } else if (type === "IDAT") {
      if (seenEnd) invalid();
      seenData = true; idat.push(data);
    } else if (type === "IEND") {
      if (!seenData || seenEnd || length !== 0 || offset + 12 !== png.length) invalid();
      seenEnd = true;
    } else invalid(); // Unknown/animated/metadata payloads fail closed.
    offset += length + 12;
  }
  if (!seenHeader || !seenData || !seenEnd || offset !== png.length) invalid();
  try {
    const compressed = Buffer.concat(idat);
    const rowBytes = largura * 3 + 1;
    const expected = rowBytes * altura; // At most 27,003,000 decoded bytes.
    // Node returns the engine with info:true; installed @types/node still
    // declares the Buffer-only overload. Keep the runtime shape explicit.
    const decoded = inflateSync(compressed, { maxOutputLength: expected, info: true }) as unknown as {
      buffer: Buffer; engine: { bytesWritten: number };
    };
    if (decoded.buffer.length !== expected || decoded.engine.bytesWritten !== compressed.length) invalid();
    for (let row = 0; row < altura; row++) if (decoded.buffer[row * rowBytes] > 4) invalid();
  } catch { invalid(); }
  return { largura, altura };
}

export async function renderizarPaginasOcr188(
  bytes: Buffer, paginas: number, signal: AbortSignal,
): Promise<Array<{ numero: number; dataUrl: string; largura: number; altura: number }>> {
  const deadline = performance.now() + TOTAL_MS;
  verificarPrazo(signal, deadline);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Ocr188Error("pdf_invalido");
  if (bytes.length > PDF_BYTES) throw new Ocr188Error("limite_bytes");
  if (!Number.isSafeInteger(paginas) || paginas < 1 || paginas > 2) throw new Ocr188Error("pdf_invalido");
  if (!/^%PDF-1\.[0-7](?:\r|\n)/.test(bytes.subarray(0, 16).toString("latin1")) &&
      !/^%PDF-2\.0(?:\r|\n)/.test(bytes.subarray(0, 16).toString("latin1"))) throw new Ocr188Error("pdf_invalido");
  if (/\/Encrypt\b/.test(bytes.toString("latin1"))) throw new Ocr188Error("pdf_invalido");
  // Snapshot caller-owned bytes before awaits: counting and rendering must use
  // the same content even if the caller subsequently mutates its Buffer.
  const pdf = Buffer.from(bytes);
  // pdfinfo is already installed with Poppler. Count in its OWN bounded process,
  // not the upload/parser pipeline; refuse caller/content count mismatches.
  const info = await executarPoppler("/usr/bin/pdfinfo", ["-"], pdf, signal, deadline, 2000, 16 * 1024);
  const text = info.toString("latin1");
  const counts = [...text.matchAll(/^Pages:\s+(\d+)\s*$/gm)];
  if (counts.length !== 1 || Number(counts[0][1]) !== paginas || !/^Encrypted:\s+no\s*$/m.test(text)) {
    throw new Ocr188Error("pdf_invalido");
  }
  const rendered: Array<{ numero: number; dataUrl: string; largura: number; altura: number }> = [];
  let dataUrlBytes = 0;
  for (let numero = 1; numero <= paginas; numero++) {
    const png = await executarPoppler("/usr/bin/pdftoppm", [
      "-png", "-singlefile", "-f", String(numero), "-l", String(numero),
      // Default MediaBox preserves the full page; a narrow CropBox must not
      // silently hide contractual text outside its visible rectangle.
      "-r", "144", "-scale-to", "3000", "-",
    ], pdf, signal, deadline, PAGE_MS, PNG_BYTES);
    verificarPrazo(signal, deadline);
    const dimensions = validarPng(png);
    verificarPrazo(signal, deadline);
    const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
    dataUrlBytes += Buffer.byteLength(dataUrl);
    if (dataUrlBytes > DATA_URL_BYTES) throw new Ocr188Error("limite_bytes");
    rendered.push({ numero, dataUrl, ...dimensions });
  }
  verificarPrazo(signal, deadline);
  return rendered;
}

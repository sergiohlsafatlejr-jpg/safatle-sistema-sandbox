import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { spawn } from "node:child_process";
import { deflateSync, inflateSync } from "node:zlib";
import { jsPDF } from "jspdf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Ocr188Error } from "./contratosOcrIssue188";
import { renderizarPaginasOcr188 as render } from "./contratosOcrIssue188Render";

// Test-only interception at the Node module boundary. Production API has no
// binary, spawn, env, timing or command argument supplied by its caller.
vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
const spawned = vi.mocked(spawn);
const signal = () => new AbortController().signal;
function pdf(pages = 1, width = 210, height = 297, narrowCropBox = false) {
  const doc = new jsPDF({ compress: false, unit: "mm", format: [width, height] });
  if (narrowCropBox) doc.internal.events.subscribe("putPage", () => {
    doc.internal.write("/CropBox [0 0 300 300]");
  });
  doc.setFileId("0123456789ABCDEF0123456789ABCDEF");
  doc.setCreationDate(new Date("2026-01-01T00:00:00Z"));
  for (let page = 1; page <= pages; page++) {
    if (page > 1) doc.addPage();
    doc.setFillColor(page === 1 ? 200 : 10, page === 1 ? 10 : 200, 10);
    doc.rect(0, 0, width, height, "F");
    doc.setTextColor(0, 0, 0); doc.text(`SYNTHETIC PAGE ${page}`, 10, 20);
  }
  return Buffer.from(doc.output("arraybuffer"));
}
function crc(bytes: Buffer) {
  let value = 0xffffffff;
  for (const b of bytes) {
    value ^= b;
    for (let i = 0; i < 8; i++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data = Buffer.alloc(0)) {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length); result.write(type, 4, "ascii"); data.copy(result, 8);
  result.writeUInt32BE(crc(result.subarray(4, data.length + 8)), data.length + 8);
  return result;
}
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function header(width = 1, height = 1) {
  const value = Buffer.alloc(13); value.writeUInt32BE(width); value.writeUInt32BE(height, 4);
  value[8] = 8; value[9] = 2; return value;
}
function png(options: { width?: number; height?: number; raw?: Buffer; compressed?: Buffer; extra?: Buffer; ihdr?: Buffer } = {}) {
  return Buffer.concat([signature, chunk("IHDR", options.ihdr ?? header(options.width, options.height)),
    ...(options.extra ? [options.extra] : []), chunk("IDAT", options.compressed ?? deflateSync(options.raw ?? Buffer.from([0, 200, 10, 10]))), chunk("IEND")]);
}
function info(pages = 1) { return Buffer.from(`Pages:          ${pages}\nEncrypted:      no\n`); }
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return child;
}
function simulated(options: { image?: Buffer; metadata?: Buffer; stderr?: Buffer; code?: number; run?: (child: ReturnType<typeof fakeChild>) => void } = {}) {
  const children: ReturnType<typeof fakeChild>[] = [];
  spawned.mockImplementation(((_file: string, args: string[]) => {
    const child = fakeChild(); children.push(child);
    const counter = args.includes("/usr/bin/pdfinfo");
    child.stdin.on("finish", () => queueMicrotask(() => {
      if (!counter && options.run) { options.run(child); return; }
      child.stdout.end(counter ? options.metadata ?? info() : options.image ?? png());
      if (!counter && options.stderr) child.stderr.write(options.stderr);
      child.stderr.end(); child.emit("close", counter ? 0 : options.code ?? 0, null);
    }));
    return child;
  }) as typeof spawn);
  return children;
}
async function rejected(promise: Promise<unknown>, motivo: string) {
  await expect(promise).rejects.toBeInstanceOf(Ocr188Error);
  await expect(promise).rejects.toMatchObject({ motivo, message: motivo });
}
beforeEach(async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
  spawned.mockReset().mockImplementation(actual.spawn);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("OCR188 renderer — installed real Poppler, synthetic PDFs only", () => {
  it("R01 renders two full ordered pages through stdin/stdout with distinct image content", async () => {
    const pages = await render(pdf(2), 2, signal());
    expect(pages.map(p => p.numero)).toEqual([1, 2]);
    expect(pages[0].dataUrl).not.toBe(pages[1].dataUrl);
    expect(pages.every(p => p.dataUrl.startsWith("data:image/png;base64,") && p.largura > 0 && p.altura > 0 && p.largura <= 3000 && p.altura <= 3000)).toBe(true);
    for (const page of pages) {
      const bytes = Buffer.from(page.dataUrl.split(",")[1], "base64");
      expect(bytes.subarray(0, 8)).toEqual(signature);
      expect(bytes.readUInt32BE(16)).toBe(page.largura); expect(bytes.readUInt32BE(20)).toBe(page.altura);
      let offset = 8; const compressed: Buffer[] = [];
      while (offset < bytes.length) {
        const length = bytes.readUInt32BE(offset);
        expect(bytes.readUInt32BE(offset + length + 8)).toBe(crc(bytes.subarray(offset + 4, offset + length + 8)));
        if (bytes.toString("ascii", offset + 4, offset + 8) === "IDAT") compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
        offset += length + 12;
      }
      expect(inflateSync(Buffer.concat(compressed)).length).toBe((page.largura * 3 + 1) * page.altura);
      expect(bytes.length).toBeLessThanOrEqual(4 * 1024 * 1024);
    }
    expect(pages.reduce((n, p) => n + Buffer.byteLength(p.dataUrl), 0)).toBeLessThanOrEqual(11_200_000);
    expect(spawned).toHaveBeenCalledTimes(3);
    const calls = spawned.mock.calls;
    expect(calls[0][1]).toContain("/usr/bin/pdfinfo");
    for (const [index, call] of calls.slice(1).entries()) {
      expect(call[0]).toBe("/usr/bin/prlimit");
      expect(call[1]).toEqual(["--as=536870912:536870912", "--cpu=12:12", "--core=0:0", "--fsize=0:0", "--", "/usr/bin/pdftoppm",
        "-png", "-singlefile", "-f", String(index + 1), "-l", String(index + 1), "-r", "144", "-scale-to", "3000", "-"]);
      expect(call[2]).toEqual({ shell: false, cwd: "/", env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" }, stdio: ["pipe", "pipe", "pipe"] });
    }
  });
  it("R02 preserves the full page aspect ratio, including wide synthetic documents", async () => {
    const [page] = await render(pdf(1, 420, 210), 1, signal());
    expect(Math.max(page.largura, page.altura)).toBe(3000);
    expect(Math.max(page.largura, page.altura) / Math.min(page.largura, page.altura)).toBeCloseTo(2, 2);
  });
  it("R02b preserves full MediaBox despite a narrow square CropBox", async () => {
    const bytes = pdf(1, 210, 297, true);
    expect(bytes.toString("latin1")).toContain("/CropBox [0 0 300 300]");
    const [page] = await render(bytes, 1, signal());
    expect(page.altura).toBe(3000);
    expect(page.altura / page.largura).toBeCloseTo(297 / 210, 2);
    expect(spawned.mock.calls.every(c => !(c[1] as string[]).includes("-cropbox"))).toBe(true);
  });
  it.each([[1, 2], [2, 1], [3, 2]])("R03 refuses actual page count %i when caller declares %i", async (actual, declared) => {
    await rejected(render(pdf(actual), declared, signal()), "pdf_invalido");
    expect(spawned).toHaveBeenCalledTimes(1);
  });
  it("R04 invalid PDF structure is rejected without raw Poppler diagnostics", async () => {
    await rejected(render(Buffer.from("%PDF-1.4\nPRIVATE_SYNTHETIC_BROKEN"), 1, signal()), "pdf_invalido");
  });
  it("R05 caller-owned PDF mutation cannot change bytes between count and render", async () => {
    const bytes = pdf(); const original = Buffer.from(bytes);
    const promise = render(bytes, 1, signal()); bytes.fill(0);
    expect((await promise)).toHaveLength(1); expect(original.subarray(0, 5).toString()).toBe("%PDF-");
  });
  it("R06 cancellation kills the real rendering child; no later page is launched", async () => {
    const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process");
    const controller = new AbortController(); let closed: Promise<unknown> | undefined;
    spawned.mockImplementation(((...args: Parameters<typeof spawn>) => {
      const child = actual.spawn(...args);
      if ((args[1] as string[]).includes("/usr/bin/pdftoppm")) {
        closed = new Promise(resolve => child.once("close", resolve));
        queueMicrotask(() => controller.abort(new Error("SYNTHETIC_PRIVATE_ABORT")));
      }
      return child;
    }) as typeof spawn);
    await rejected(render(pdf(2), 2, controller.signal), "cancelado");
    expect(closed).toBeDefined(); await closed; expect(spawned).toHaveBeenCalledTimes(2);
  });
});

describe("OCR188 renderer — bounded failures, no public injection API", () => {
  it.each([0, 3, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("R07 rejects page admission %s before spawning", async pages => {
    await rejected(render(pdf(), pages, signal()), "pdf_invalido"); expect(spawned).not.toHaveBeenCalled();
  });
  it.each([Buffer.alloc(0), Buffer.from("not PDF"), Buffer.from("%PDF-1.4\n/Encrypt 1 0 R")])("R08 rejects invalid/encrypted bytes before spawning", async bytes => {
    await rejected(render(bytes, 1, signal()), "pdf_invalido"); expect(spawned).not.toHaveBeenCalled();
  });
  it("R09 PDF above 2MiB is rejected before allocation/spawn", async () => {
    await rejected(render(Buffer.alloc(2 * 1024 * 1024 + 1), 1, signal()), "limite_bytes"); expect(spawned).not.toHaveBeenCalled();
  });
  it.each(["cancelado", "prazo_esgotado"])("R10 already aborted %s is sanitized without spawn", async motivo => {
    const controller = new AbortController(); controller.abort(motivo === "prazo_esgotado" ? new Ocr188Error(motivo) : new Error("PRIVATE"));
    await rejected(render(pdf(), 1, controller.signal), motivo); expect(spawned).not.toHaveBeenCalled();
  });
  it.each(["synchronous", "error", "missing", "limits"])("R11 unavailable binary/limits %s fails closed", async mode => {
    spawned.mockImplementation((() => {
      if (mode === "synchronous") throw new Error("PRIVATE_RUNTIME_PATH");
      const child = fakeChild();
      child.stdin.on("finish", () => queueMicrotask(() => {
        if (mode === "error") child.emit("error", new Error("PRIVATE_ENOENT"));
        else { child.stderr.write("prlimit: PRIVATE_EXEC_OR_LIMIT_ERROR"); child.emit("close", mode === "missing" ? 127 : 1, null); }
      }));
      return child;
    }) as typeof spawn);
    await rejected(render(pdf(), 1, signal()), "ia_indisponivel");
  });
  it("R12 stderr repair/warning with success exit is invalid, never leaked", async () => {
    simulated({ stderr: Buffer.from("Syntax Warning: SYNTHETIC_PRIVATE_CONTENT") });
    await rejected(render(pdf(), 1, signal()), "pdf_invalido");
  });
  it.each(["stdout", "stderr"])("R13 %s overflow kills and drains without waiting for close", async pipe => {
    const children = simulated({ run: child => child[pipe as "stdout" | "stderr"].write(Buffer.alloc(pipe === "stdout" ? 4 * 1024 * 1024 + 1 : 4097)) });
    await rejected(render(pdf(), 1, signal()), "limite_bytes"); expect(children[1].kill).toHaveBeenCalledWith("SIGKILL");
    children[1].stdout.write(Buffer.from("late")); children[1].stderr.write(Buffer.from("late"));
  });
  it("R14 wall deadline kills child that never closes, with no hung rejection", async () => {
    vi.useFakeTimers(); const children = simulated({ run: () => {} });
    const pending = render(pdf(), 1, signal()); const asserted = rejected(pending, "prazo_esgotado");
    await vi.advanceTimersByTimeAsync(12_000); await asserted;
    expect(children[1].kill).toHaveBeenCalledWith("SIGKILL");
    await vi.advanceTimersByTimeAsync(250); expect(children[1].stdout.destroyed).toBe(true); expect(children[1].stderr.destroyed).toBe(true);
  });
  it("R15 abort kills hanging child and does not wait on its pipes", async () => {
    const controller = new AbortController(); const children = simulated({ run: () => controller.abort() });
    await rejected(render(pdf(), 1, controller.signal), "cancelado"); expect(children[1].kill).toHaveBeenCalledWith("SIGKILL");
  });
  it("R16 absent/malformed/duplicated count and encrypted metadata fail closed", async () => {
    for (const metadata of [Buffer.from("Pages: broken\nEncrypted: no\n"), Buffer.concat([info(), info()]), Buffer.from("Pages: 1\nEncrypted: yes\n")]) {
      spawned.mockClear(); simulated({ metadata }); await rejected(render(pdf(), 1, signal()), "pdf_invalido"); expect(spawned).toHaveBeenCalledTimes(1);
    }
  });
  it.each([
    ["truncated PNG", () => png().subarray(0, -1)],
    ["IHDR CRC", () => { const p = png(); p[29] ^= 1; return p; }],
    ["IDAT CRC", () => { const p = png(); p[45] ^= 1; return p; }],
    ["IEND CRC", () => { const p = png(); p[p.length - 1] ^= 1; return p; }],
    ["over dimension", () => png({ width: 3001 })],
    ["zero dimension", () => png({ height: 0 })],
    ["trailing bytes", () => Buffer.concat([png(), Buffer.from("PRIVATE")])],
    ["unknown content chunk", () => png({ extra: chunk("tEXt", Buffer.from("PRIVATE")) })],
    ["duplicate IHDR", () => png({ extra: chunk("IHDR", header()) })],
    ["noncanonical IHDR", () => { const h = header(); h[12] = 1; return png({ ihdr: h }); }],
    ["truncated compressed data valid CRC", () => png({ compressed: deflateSync(Buffer.from([0, 1, 2, 3])).subarray(0, -1) })],
    ["compressed trailing payload", () => png({ compressed: Buffer.concat([deflateSync(Buffer.from([0, 1, 2, 3])), Buffer.from("PRIVATE")]) })],
    ["short decoded rows", () => png({ raw: Buffer.from([0, 1, 2]) })],
    ["long decoded rows", () => png({ raw: Buffer.from([0, 1, 2, 3, 4]) })],
    ["invalid row filter", () => png({ raw: Buffer.from([5, 1, 2, 3]) })],
    ["signature only", () => signature],
  ])("R17 rejects %s", async (_label, makeImage) => {
    simulated({ image: makeImage() }); await rejected(render(pdf(), 1, signal()), "pdf_invalido");
  });
  it("R18 accepts canonical validated PNG without altering its bytes", async () => {
    const image = png(); simulated({ image });
    expect(await render(pdf(), 1, signal())).toEqual([{ numero: 1, largura: 1, altura: 1, dataUrl: `data:image/png;base64,${image.toString("base64")}` }]);
  });
  it("R19 no parent secrets, Node options, HOME or attacker PATH reach child", async () => {
    vi.stubEnv("PATH", "/synthetic/untrusted"); vi.stubEnv("NODE_OPTIONS", "PRIVATE_OPTIONS"); vi.stubEnv("SYNTHETIC_SECRET", "PRIVATE");
    try {
      simulated(); await render(pdf(), 1, signal());
      for (const call of spawned.mock.calls) expect(call[2]?.env).toEqual({ PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" });
    } finally { vi.unstubAllEnvs(); }
  });
});

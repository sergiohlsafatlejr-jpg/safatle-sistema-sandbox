import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import type { ContratoConvenioPonto } from "./contratosConveniosPdfService";

// Limites conservadores de admissão, não capacidade/acurácia homologada do modelo.
export const OCR188_LIMITES = Object.freeze({ bytesPdf: 2 * 1024 * 1024, paginasPdf: 2,
  documentosLote: 5, bytesLote: 10 * 1024 * 1024, paginasLote: 10,
  tempoDocumentoMs: 90_000, tempoLoteMs: 150_000, textoBytes: 160_000,
  respostaBytes: 256_000, parserMs: 10_000, parserMemoriaMiB: 128 });
export type Ocr188Motivo = "storage_indisponivel" | "pdf_invalido" | "limite_bytes" |
  "limite_paginas" | "limite_lote" | "ia_indisponivel" | "resposta_invalida" |
  "leitura_incompleta" | "texto_insuficiente" | "banco_indisponivel" |
  "persistencia_falhou" | "estado_alterado" | "operacao_em_andamento" | "cancelado" |
  "prazo_esgotado" | "escopo_invalido" | "persistencia_incerta" | "limite_operacoes" |
  "pdf_protegido" | "binarios_indisponiveis";
export class Ocr188Error extends Error {
  constructor(public readonly motivo: Ocr188Motivo, public readonly paginasLidas = 0) { super(motivo); }
}
export type Ocr188Autorizacao = { contratoId: number; estabelecimentoId: number; gerenciar: true };
export type Ocr188Efeitos = {
  documentosPersistidos: number | null; documentosPersistidosConfirmados: number;
  documentosPersistidosIncerto: number; alteracoesParciais: boolean | null; alteracoesPossiveis: boolean;
};
export const OCR188_SLOTS_LOCAIS = 100;
export const operacaoOcr188Id = (id?: string) => id && /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : randomUUID();
export function fingerprintOcr188(value: unknown): string {
  const canonical = (v: any): any => v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.map(canonical) :
    v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
export function criarOrcamentoOcr188(ms: number, parent?: AbortSignal) {
  const controller = new AbortController();
  const started = performance.now();
  const abort = () => controller.abort(new Ocr188Error("cancelado"));
  const timer = setTimeout(() => controller.abort(new Ocr188Error("prazo_esgotado")), ms);
  timer.unref();
  parent?.addEventListener("abort", abort, { once: true });
  if (parent?.aborted) abort();
  const check = () => {
    if (performance.now() - started >= ms && !controller.signal.aborted) controller.abort(new Ocr188Error("prazo_esgotado"));
    if (controller.signal.aborted) throw controller.signal.reason;
  };
  return { signal: controller.signal, check,
    // Logical rejection only. The upstream core LLM has no AbortSignal: it can
    // continue fetch/retries and incur cost. This continuation owns NO write.
    async esperar<T>(promise: Promise<T>): Promise<T> {
      check();
      let rejectAbort: () => void = () => undefined;
      const stopped = new Promise<never>((_, reject) => {
        rejectAbort = () => reject(controller.signal.reason);
        controller.signal.addEventListener("abort", rejectAbort, { once: true });
      });
      try { const result = await Promise.race([promise, stopped]); check(); return result; }
      finally { controller.signal.removeEventListener("abort", rejectAbort); }
    },
    dispose() { clearTimeout(timer); parent?.removeEventListener("abort", abort); },
  };
}

// Isolated installed PDF.js parser, NOT the upload/Poppler pipeline. Reject
// encrypted documents (even empty-password), parser repair/diagnostics and
// unsupported structures. Bound heap/time/output before processing page tree.
const PARSER = String.raw`
const reject = () => { throw new Error('invalid'); };
let diagnostic = false;
console.log = console.warn = console.error = () => { diagnostic = true; };
const chunks = []; let bytes = 0;
process.stdin.on('data', b => { bytes += b.length; if(bytes > 2097152) process.exit(2); chunks.push(b); });
process.stdin.on('end', async () => {
 let doc;
 try {
  const input = Buffer.concat(chunks);
  if (/\/Encrypt\b/.test(input.toString('latin1'))) reject();
  const pdfjs = require(process.argv[1]); pdfjs.disableWorker = true;
  doc = await pdfjs.getDocument({ data: new Uint8Array(input), isEvalSupported: false, disableFontFace: true });
  const pages = doc.numPages;
  if (!Number.isSafeInteger(pages) || pages <= 0 || diagnostic) reject();
  if (pages <= 2) for (let i = 1; i <= pages; i++) await doc.getPage(i);
  if (diagnostic) reject();
  process.stdout.write(JSON.stringify({ pages }));
 } catch { process.exitCode = 2; }
 finally { if (doc) await doc.destroy(); }
});`;
export async function contarPaginasOcr188(bytes: Buffer, signal: AbortSignal): Promise<number> {
  signal.throwIfAborted();
  const require = createRequire(import.meta.url);
  const engine = require.resolve("pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${OCR188_LIMITES.parserMemoriaMiB}`, "-e", PARSER, engine],
      { stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "", ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}) } });
    let output = "", failed = false;
    const kill = () => { failed = true; child.kill("SIGKILL"); };
    const timer = setTimeout(kill, OCR188_LIMITES.parserMs); timer.unref();
    signal.addEventListener("abort", kill, { once: true });
    child.stdin.on("error", () => { failed = true; });
    child.stdout.on("data", b => { output += b.toString(); if (output.length > 256) kill(); });
    child.stderr.on("data", kill);
    child.on("error", () => { failed = true; });
    child.on("close", code => {
      clearTimeout(timer); signal.removeEventListener("abort", kill);
      if (signal.aborted) { reject(signal.reason); return; }
      try {
        const n: unknown = JSON.parse(output).pages;
        if (failed || code !== 0 || !Number.isSafeInteger(n) || Number(n) <= 0) throw new Error();
        resolve(Number(n));
      } catch { reject(new Ocr188Error("pdf_invalido")); }
    });
    if (signal.aborted) kill();
    child.stdin.end(bytes);
  });
}

const categorias = ["partes", "vigencia", "faturamento", "pagamento", "glosa_recurso", "tabelas_valores", "documentos", "obrigacoes", "rescisao", "dados_e_sigilo", "contatos"];
export const OCR188_SCHEMA = {
  type: "object", additionalProperties: false, required: ["paginasTotal", "paginas", "pontos"],
  properties: {
    paginasTotal: { type: "integer" },
    paginas: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["numero", "completa", "textoTranscrito"], properties: {
        numero: { type: "integer" }, completa: { type: "boolean" }, textoTranscrito: { type: "string" },
      } } },
    pontos: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["categoria", "titulo", "resumo", "prioridade"], properties: {
        categoria: { type: "string", enum: categorias }, titulo: { type: "string" }, resumo: { type: "string" },
        prioridade: { type: "string", enum: ["alta", "media", "baixa"] },
      } } },
  },
};
export function validarRespostaOcr188(response: any, total: number): { texto: string; pontos: ContratoConvenioPonto[]; paginasLidas: number } {
  const exact = (v: any, keys: string[]) => v && typeof v === "object" && !Array.isArray(v) &&
    Object.keys(v).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(v, k));
  const choice = response?.choices?.[0];
  if (response?.choices?.length !== 1 || choice?.finish_reason !== "stop" || typeof choice.message?.content !== "string" ||
      Buffer.byteLength(choice.message.content) > OCR188_LIMITES.respostaBytes) throw new Ocr188Error("resposta_invalida");
  let v: any;
  try { v = JSON.parse(choice.message.content); } catch { throw new Ocr188Error("resposta_invalida"); }
  if (!exact(v, ["paginasTotal", "paginas", "pontos"]) || !Number.isSafeInteger(v.paginasTotal) ||
      !Array.isArray(v.paginas) || !Array.isArray(v.pontos) || v.pontos.length > 64) throw new Ocr188Error("resposta_invalida");
  const completePages = new Set<number>();
  for (const p of v.paginas) {
    if (exact(p, ["numero", "completa", "textoTranscrito"]) && Number.isSafeInteger(p.numero) && p.numero >= 1 && p.numero <= total &&
        p.completa === true && typeof p.textoTranscrito === "string" && p.textoTranscrito.trim()) completePages.add(p.numero);
  }
  if (v.paginasTotal !== total || v.paginas.length !== total) throw new Ocr188Error("leitura_incompleta", completePages.size);
  for (const [i, p] of v.paginas.entries()) {
    if (!exact(p, ["numero", "completa", "textoTranscrito"]) || !Number.isSafeInteger(p.numero) || typeof p.completa !== "boolean" || typeof p.textoTranscrito !== "string") throw new Ocr188Error("resposta_invalida");
    if (p.numero !== i + 1 || !p.completa || !p.textoTranscrito.trim()) throw new Ocr188Error("leitura_incompleta", completePages.size);
  }
  for (const p of v.pontos) {
    if (!exact(p, ["categoria", "titulo", "resumo", "prioridade"]) || !categorias.includes(p.categoria) ||
        !["alta", "media", "baixa"].includes(p.prioridade) || typeof p.titulo !== "string" || !p.titulo.trim() || p.titulo.length > 160 ||
        typeof p.resumo !== "string" || !p.resumo.trim() || p.resumo.length > 600) throw new Ocr188Error("resposta_invalida");
  }
  const texto = v.paginas.map((p: any) => p.textoTranscrito).join("\n\n");
  if (Buffer.byteLength(texto) > OCR188_LIMITES.textoBytes) throw new Ocr188Error("resposta_invalida");
  if (texto.trim().length < 80) throw new Ocr188Error("texto_insuficiente");
  return { texto, pontos: v.pontos, paginasLidas: total };
}

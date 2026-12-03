import { isDeepStrictEqual } from "node:util";
import { performance } from "node:perf_hooks";
import { ENV } from "./_core/env";
import type { InvokeParams, InvokeResult } from "./_core/llm";
import { OCR188_LIMITES, OCR188_SCHEMA, Ocr188Error } from "./contratosOcrIssue188";

// Isolated OCR route: never import the core's default model, fallback or retries.
const MODEL = "gpt-6.1-sol";
const CATALOG_BYTES = 512 * 1024;
const REQUEST_BYTES = 14 * 1024 * 1024;
const PROMPT_BYTES = 8192;
const SCHEMA_NAME = "ocr_contrato_hospitalar_integridade";
const SCHEMA_JSON = JSON.stringify(OCR188_SCHEMA);
const EXPECTED_SCHEMA: unknown = JSON.parse(SCHEMA_JSON);
const TRUSTED_ORIGINS = new Set(["https://forge.manus.ai", "https://forge.manus.im"]);

type PaginaRenderizada = { numero: number; dataUrl: string; largura: number; altura: number };
// Dependency seam for offline synthetic tests only, never part of InvokeParams.
type SyntheticDependencies = {
  transportConfigForSyntheticTests?: { forgeApiUrl: string; forgeApiKey: string };
  fetch?: typeof globalThis.fetch;
  render?: (bytes: Buffer, paginas: number, signal: AbortSignal) => Promise<PaginaRenderizada[]>;
};
const unavailable = () => new Ocr188Error("ia_indisponivel");
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v) &&
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

// The signal is also checked against monotonic time. Timers alone cannot
// prevent a resolved promise from continuing before a delayed timer callback.
const deadlines = new WeakMap<AbortSignal, {
  at: number; parent: AbortSignal; controller: AbortController; reason: Ocr188Error;
}>();

function check(signal: AbortSignal): void {
  const budget = deadlines.get(signal);
  if (budget && !signal.aborted) {
    check(budget.parent);
    if (performance.now() >= budget.at) budget.controller.abort(budget.reason);
  }
  if (!signal.aborted) return;
  const reason = signal.reason;
  // Arbitrary AbortSignal reasons must not expose credentials/content either.
  if (reason instanceof Ocr188Error && ["cancelado", "prazo_esgotado", "ia_indisponivel"].includes(reason.motivo)) {
    throw new Ocr188Error(reason.motivo);
  }
  throw new Ocr188Error("cancelado");
}

function deadline(parent: AbortSignal, ms: number, reason: Ocr188Error) {
  check(parent);
  const controller = new AbortController();
  deadlines.set(controller.signal, { at: performance.now() + ms, parent, controller, reason });
  const abort = () => controller.abort(parent.reason);
  parent.addEventListener("abort", abort, { once: true });
  if (parent.aborted) abort();
  const timer = setTimeout(() => controller.abort(reason), ms);
  timer.unref();
  return { signal: controller.signal, dispose() {
    clearTimeout(timer); parent.removeEventListener("abort", abort); deadlines.delete(controller.signal);
  } };
}

async function boundedWait<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort: () => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => { try { check(signal); } catch (error) { reject(error); } };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try { const result = await Promise.race([promise, stopped]); check(signal); return result; }
  finally { signal.removeEventListener("abort", abort); }
}

function configuration(deps?: SyntheticDependencies) {
  if (deps && process.env.NODE_ENV !== "test") throw unavailable();
  const config = deps?.transportConfigForSyntheticTests ?? ENV;
  const raw = config.forgeApiUrl;
  if (typeof raw !== "string" || !raw || raw !== raw.trim() || /[\s?#\\]/.test(raw)) throw unavailable();
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !TRUSTED_ORIGINS.has(url.origin) || !["", "/"].includes(url.pathname)) throw unavailable();
  if (typeof config.forgeApiKey !== "string" || !config.forgeApiKey.trim() || /[\r\n]/.test(config.forgeApiKey)) throw unavailable();
  return { models: `${url.origin}/v1/models`, completions: `${url.origin}/v1/chat/completions`,
    headers: { authorization: `Bearer ${config.forgeApiKey}`, accept: "application/json" } };
}

function canonicalBase64(url: unknown, prefix: string, maxBytes: number): Buffer {
  if (typeof url !== "string" || !url.startsWith(prefix)) throw unavailable();
  const encoded = url.slice(prefix.length);
  if (!encoded || encoded.length > Math.ceil(maxBytes / 3) * 4 || encoded.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw unavailable();
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64") !== encoded) throw unavailable();
  return bytes;
}

function validateInput(params: InvokeParams, paginas: number) {
  if (!Number.isSafeInteger(paginas) || paginas < 1 || paginas > OCR188_LIMITES.paginasPdf ||
      !exact(params, ["messages", "response_format"])) throw unavailable();
  const messages = params.messages;
  if (!Array.isArray(messages) || messages.length !== 2) throw unavailable();
  const [system, user] = messages;
  if (!exact(system, ["role", "content"]) || system.role !== "system" || typeof system.content !== "string" || !system.content.trim() ||
      !exact(user, ["role", "content"]) || user.role !== "user" || !Array.isArray(user.content) || user.content.length !== 2) throw unavailable();
  const [text, file] = user.content;
  if (!exact(text, ["type", "text"]) || text.type !== "text" || typeof text.text !== "string" || !text.text.trim() ||
      Buffer.byteLength(system.content) + Buffer.byteLength(text.text) > PROMPT_BYTES ||
      !exact(file, ["type", "file_url"]) || file.type !== "file_url" ||
      !exact(file.file_url, ["url", "mime_type"]) || file.file_url.mime_type !== "application/pdf") throw unavailable();
  const format = params.response_format;
  if (!exact(format, ["type", "json_schema"]) || format.type !== "json_schema" ||
      !exact(format.json_schema, ["name", "strict", "schema"]) || format.json_schema.name !== SCHEMA_NAME ||
      format.json_schema.strict !== true || !isDeepStrictEqual(format.json_schema.schema, EXPECTED_SCHEMA)) throw unavailable();
  const bytes = canonicalBase64(file.file_url.url, "data:application/pdf;base64,", OCR188_LIMITES.bytesPdf);
  if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw unavailable();
  // Snapshot only the validated prompts. Never spread caller-supplied parameters.
  return { bytes, system: system.content, text: text.text };
}

function stopBody(response: Response) {
  // Cleanup must never hold the document budget hostage (including broken mocks).
  try { void response.body?.cancel().catch(() => undefined); } catch { /* no raw diagnostics */ }
}

async function readJson(response: Response, url: string, limit: number, signal: AbortSignal): Promise<unknown> {
  check(signal);
  if (response.status !== 200 || !response.ok || response.redirected || (response.url && response.url !== url) ||
      !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(response.headers.get("content-type") ?? "")) {
    stopBody(response); throw unavailable();
  }
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > limit)) {
    stopBody(response); throw unavailable();
  }
  if (!response.body) throw unavailable();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0, done = false;
  const cancel = () => { try { void reader.cancel().catch(() => undefined); } catch { /* sanitized */ } };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      check(signal);
      const item = await boundedWait(reader.read(), signal);
      if (item.done) { done = true; break; }
      if (!(item.value instanceof Uint8Array) || !item.value.byteLength || chunks.length >= 4096 ||
          size + item.value.byteLength > limit) throw unavailable();
      size += item.value.byteLength;
      chunks.push(item.value);
    }
    check(signal);
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
    if (!record(parsed) || Object.hasOwn(parsed, "error")) throw unavailable();
    check(signal);
    return parsed;
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!done) cancel();
    try { reader.releaseLock(); } catch { /* pending read/cancel is never awaited */ }
  }
}

function validateCatalog(catalog: unknown) {
  if (!record(catalog) || !Array.isArray(catalog.data) || !catalog.data.length || catalog.data.length > 10_000) throw unavailable();
  const ids = new Set<string>();
  let selected: Record<string, unknown> | undefined;
  for (const entry of catalog.data) {
    if (!record(entry) || typeof entry.id !== "string" || !entry.id || entry.id !== entry.id.trim() || ids.has(entry.id)) throw unavailable();
    ids.add(entry.id);
    if (entry.id === MODEL) selected = entry;
  }
  if (!selected) throw unavailable();
  if (Object.hasOwn(selected, "capabilities")) {
    const caps = selected.capabilities;
    if (!record(caps)) throw unavailable();
    for (const flag of ["supports_vision", "supports_response_format_json_schema", "supports_thinking"]) {
      if (Object.hasOwn(caps, flag) && caps[flag] !== true) throw unavailable();
    }
    if (Object.hasOwn(caps, "thinking_param") && caps.thinking_param !== "reasoning") throw unavailable();
    if (Object.hasOwn(caps, "max_output_tokens") &&
        (typeof caps.max_output_tokens !== "number" || !Number.isSafeInteger(caps.max_output_tokens) || caps.max_output_tokens < 16384)) throw unavailable();
  }
  if (selected.deprecated === true || selected.superseded === true ||
      (typeof selected.status === "string" && /deprecated|superseded|retired|shutdown/i.test(selected.status)) ||
      (typeof selected.description === "string" && /\b(?:deprecated|superseded|shutdown)\b/i.test(selected.description))) throw unavailable();
  const identities = new Set<string>([MODEL]);
  if (Object.hasOwn(selected, "response_model")) {
    const alias = selected.response_model;
    // Only the selected catalog entry can authorize an alias; another model's
    // ID is not an alias. Snapshot the validated string before rendering.
    if (typeof alias !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(alias) ||
        (alias !== MODEL && ids.has(alias))) throw unavailable();
    identities.add(alias);
  }
  return identities;
}

function pageParts(pages: PaginaRenderizada[], paginas: number) {
  if (!Array.isArray(pages) || pages.length !== paginas) throw unavailable();
  return pages.flatMap((page, index) => {
    if (!exact(page, ["numero", "dataUrl", "largura", "altura"]) || page.numero !== index + 1 ||
        !Number.isSafeInteger(page.largura) || !Number.isSafeInteger(page.altura) ||
        page.largura < 1 || page.altura < 1 || page.largura > 4096 || page.altura > 4096) throw unavailable();
    const bytes = canonicalBase64(page.dataUrl, "data:image/png;base64,", REQUEST_BYTES);
    if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw unavailable();
    return [{ type: "text", text: `Página ${page.numero} de ${paginas} (ordem verificada).` },
      { type: "image_url", image_url: { url: page.dataUrl, detail: "high" } }];
  });
}

const GEMINI_COMPAT_COMPLETIONS = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

/** Caller must first authorize/canonicalize scope, PDF bytes and actual page count. */
export async function invokeContratoOcr188(
  params: InvokeParams, signal: AbortSignal, paginas: number, deps?: SyntheticDependencies,
): Promise<InvokeResult> {
  const budget = deadline(signal, OCR188_LIMITES.tempoDocumentoMs, new Ocr188Error("prazo_esgotado"));
  try {
    check(budget.signal);
    const geminiKey = !deps && !ENV.forgeApiUrl ? (ENV.geminiApiKey ?? "").trim() : "";
    if (geminiKey && !/[\r\n]/.test(geminiKey)) {
      const geminiModel = (ENV.geminiModel ?? "gemini-2.5-flash").trim() || "gemini-2.5-flash";
      const input = validateInput(params, paginas);
      check(budget.signal);
      const render = (await import("./contratosOcrIssue188Render")).renderizarPaginasOcr188;
      check(budget.signal);
      const pages = await boundedWait(render(input.bytes, paginas, budget.signal), budget.signal);
      const body = JSON.stringify({
        model: geminiModel,
        max_tokens: 16384,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: [{ type: "text", text: input.text }, ...pageParts(pages, paginas)] },
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: SCHEMA_NAME, strict: true, schema: JSON.parse(SCHEMA_JSON) },
        },
      });
      if (Buffer.byteLength(body) > REQUEST_BYTES) throw unavailable();
      check(budget.signal);
      const response = await boundedWait(
        globalThis.fetch(GEMINI_COMPAT_COMPLETIONS, {
          method: "POST",
          headers: {
            authorization: `Bearer ${geminiKey}`,
            accept: "application/json",
            "content-type": "application/json",
          },
          body,
          redirect: "error",
          signal: budget.signal,
        }),
        budget.signal
      );
      const result = await readJson(response, GEMINI_COMPAT_COMPLETIONS, OCR188_LIMITES.respostaBytes, budget.signal);
      if (!record(result) || typeof result.model !== "string" || !result.model.trim()) throw unavailable();
      check(budget.signal);
      return result as unknown as InvokeResult;
    }

    const config = configuration(deps);
    const input = validateInput(params, paginas);
    const transport = deps?.fetch ?? globalThis.fetch;
    // No cache: every invocation verifies the current project catalog, without document bytes.
    const preflight = deadline(budget.signal, 10_000, unavailable());
    let responseIdentities: Set<string>;
    try {
      check(preflight.signal);
      const response = await boundedWait(transport(config.models, {
        method: "GET", headers: config.headers, redirect: "error", signal: preflight.signal,
      }), preflight.signal);
      responseIdentities = validateCatalog(await readJson(response, config.models, CATALOG_BYTES, preflight.signal));
      check(preflight.signal);
    } finally { preflight.dispose(); }
    check(budget.signal);
    const render = deps?.render ?? (await import("./contratosOcrIssue188Render")).renderizarPaginasOcr188;
    check(budget.signal);
    const pages = await boundedWait(render(input.bytes, paginas, budget.signal), budget.signal);
    const body = JSON.stringify({
      model: MODEL, reasoning: { effort: "high" }, max_completion_tokens: 16384,
      messages: [{ role: "system", content: input.system },
        { role: "user", content: [{ type: "text", text: input.text }, ...pageParts(pages, paginas)] }],
      response_format: { type: "json_schema", json_schema: { name: SCHEMA_NAME, strict: true, schema: JSON.parse(SCHEMA_JSON) } },
    });
    if (Buffer.byteLength(body) > REQUEST_BYTES) throw unavailable();
    check(budget.signal);
    // Exactly one POST, no retry/fallback, and no PDF/storage URL in this payload.
    const response = await boundedWait(transport(config.completions, {
      method: "POST", headers: { ...config.headers, "content-type": "application/json" }, body,
      redirect: "error", signal: budget.signal,
    }), budget.signal);
    const result = await readJson(response, config.completions, OCR188_LIMITES.respostaBytes, budget.signal);
    if (!record(result) || typeof result.model !== "string" || !responseIdentities.has(result.model)) throw unavailable();
    check(budget.signal);
    // The service owns finish_reason, OCR coverage/content/schema validation before any persistence.
    return result as unknown as InvokeResult;
  } catch (error) {
    check(budget.signal);
    if (error instanceof Ocr188Error && ["cancelado", "prazo_esgotado"].includes(error.motivo)) {
      throw new Ocr188Error(error.motivo);
    }
    throw unavailable();
  } finally { budget.dispose(); }
}

import { afterEach, describe, expect, it, vi } from "vitest";
import { performance } from "node:perf_hooks";
import { executarOcrDocumentoContrato } from "./contratosConveniosPdfService";
import { invokeLLM } from "./_core/llm";
import { auth188, contrato188, database188, documento188, pdf188, resposta188, transporte188 } from "./contratosOcrIssue188Fixture";

vi.mock("./db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }) }));
vi.mock("./storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }), storagePut: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }) }));
// Canonical origin is required by the real adapter; global fetch below is
// entirely mocked and the network guard forbids actual calls to this origin.
vi.mock("./_core/env", () => ({ ENV: { forgeApiUrl: "https://forge.manus.im", forgeApiKey: "SYNTHETIC_OCR_ONLY_NOT_A_REAL_KEY" } }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("GLOBAL_LLM_FORBIDDEN"); }) }));

let serial = 18000;
function preparar(options: Parameters<typeof database188>[2] = {}) {
  const bytes = pdf188(2), documento = documento188({ id: ++serial }, bytes);
  const wire = database188([documento], [contrato188()], options);
  const deps = { database: wire.db, autorizacao: auth188,
    obterUrl: vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/scan.pdf" })),
    transporte: vi.fn(transporte188(bytes)) as typeof fetch };
  return { bytes, documento, wire, deps };
}
function transporteModelo(options: { missing?: boolean; changedModel?: boolean; pause?: () => Promise<void>; response?: unknown;
  catalogExtra?: Record<string, unknown>; beforeCatalog?: () => void } = {}) {
  const payloads: any[] = [], methods: string[] = [];
  const fetchMock = vi.fn(async (url: any, init: any) => {
    const path = new URL(String(url)).pathname; methods.push(init.method ?? "GET");
    if (path === "/v1/models") {
      options.beforeCatalog?.();
      return Response.json({ data: options.missing ? [] : [{ id: "gpt-6.1-sol",
        capabilities: { supports_vision: true, supports_response_format_json_schema: true }, ...options.catalogExtra }] });
    }
    expect(path).toBe("/v1/chat/completions"); expect(init.method).toBe("POST");
    const payload = JSON.parse(init.body); payloads.push(payload);
    await options.pause?.();
    return Response.json(options.response ?? { ...resposta188(), model: options.changedModel ? "unapproved-model" : "gpt-6.1-sol", id: "synthetic-chat", created: 0 });
  });
  vi.stubGlobal("fetch", fetchMock); return { fetchMock, payloads, methods };
}
afterEach(() => { expect(invokeLLM).not.toHaveBeenCalled(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("Issue188 — default OCR dedicado, parser/render/Drizzle reais e zero APIs reais", () => {
  it("confirma modelo/imagens/schema sem usar helper global nem enviar PDF/storage URL ao POST", async () => {
    const p = preparar(), net = transporteModelo();
    const result = await executarOcrDocumentoContrato(p.documento, p.deps);
    expect(result).toMatchObject({ success: true, integral: true, persistido: true, paginasLidas: 2 });
    expect(p.wire.updates).toBe(1); expect(p.wire.commits).toBe(1);
    expect(net.methods).toEqual(["GET", "POST"]); expect(net.payloads).toHaveLength(1);
    const request = net.payloads[0];
    expect(request.model).toBe("gpt-6.1-sol"); expect(request.max_completion_tokens).toBe(16384);
    expect(request.reasoning).toEqual({ effort: "high" });
    expect(request.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true } });
    expect(request).not.toHaveProperty("max_tokens"); expect(request).not.toHaveProperty("thinking");
    const images = request.messages.flatMap((m: any) => Array.isArray(m.content) ? m.content : []).filter((c: any) => c.type === "image_url");
    expect(images).toHaveLength(2); expect(images.every((i: any) => i.image_url.url.startsWith("data:image/png;base64,") && i.image_url.detail === "high")).toBe(true);
    expect(JSON.stringify(request)).not.toContain("file_url"); expect(JSON.stringify(request)).not.toContain("application/pdf;base64");
    expect(JSON.stringify(request)).not.toContain("storage.example.invalid"); expect(JSON.stringify(request)).not.toContain(p.documento.storageKey);
  });
  it("alias autorizado no catálogo confirma persistência real sem trocar o modelo solicitado", async () => {
    const alias = "synthetic-approved-response-alias", p = preparar();
    const net = transporteModelo({ catalogExtra: { response_model: alias },
      response: { ...resposta188(), model: alias, id: "synthetic-alias", created: 0 } });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: true, integral: true, persistido: true });
    expect(p.wire.updates).toBe(1); expect(p.wire.commits).toBe(1);
    expect(net.methods).toEqual(["GET", "POST"]); expect(net.payloads[0].model).toBe("gpt-6.1-sol");
  });
  it("alias não autorizado não grava nem repete IA", async () => {
    const p = preparar(), net = transporteModelo({ catalogExtra: { response_model: "approved-alias" },
      response: { ...resposta188(), model: "different-alias", id: "synthetic", created: 0 } });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, persistido: false, motivo: "ia_indisponivel" });
    expect(net.methods).toEqual(["GET", "POST"]); expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0);
  });
  it("alias malformado falha antes de geração/persistência", async () => {
    const p = preparar(), net = transporteModelo({ catalogExtra: { response_model: null } });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, persistido: false, motivo: "ia_indisponivel" });
    expect(net.methods).toEqual(["GET"]); expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0);
  });
  it("catálogo vencido antes de callback do timer impede geração e persistência na rota padrão", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const p = preparar(), before = structuredClone(p.wire.state);
    const net = transporteModelo({ beforeCatalog: () => { clock.mockReturnValue(10_001); } });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, persistido: false, motivo: "ia_indisponivel" });
    expect(net.methods).toEqual(["GET"]); expect(net.payloads).toHaveLength(0);
    expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0); expect(p.wire.state).toEqual(before);
  });
  it("recusa catálogo sem o modelo, não chama outra rota nem atualiza documento", async () => {
    const p = preparar(), before = structuredClone(p.wire.state), net = transporteModelo({ missing: true });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, persistido: false, motivo: "ia_indisponivel" });
    expect(net.methods).toEqual(["GET"]); expect(net.payloads).toHaveLength(0);
    expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0); expect(p.wire.state).toEqual(before);
  });
  it("recusa identidade divergente antes de catálogo, renderização ou IA", async () => {
    const p = preparar(), net = transporteModelo();
    p.wire.state.contracts[0].estabelecimentoId = 20;
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, motivo: "escopo_invalido", ocrExecutado: false });
    expect(net.fetchMock).not.toHaveBeenCalled(); expect(p.deps.obterUrl).not.toHaveBeenCalled(); expect(p.wire.updates).toBe(0);
  });
  it("recusa provedor retornando outro modelo, sem repetir chamada ou usar fallback", async () => {
    const p = preparar(), net = transporteModelo({ changedModel: true });
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, integral: false, persistido: false });
    expect(net.payloads).toHaveLength(1); expect(p.wire.updates).toBe(0);
  });
  it("resposta atrasada depois de aborto não grava e não dispara retry", async () => {
    let release!: () => void; const paused = new Promise<void>(r => { release = r; });
    const p = preparar(), controller = new AbortController(), net = transporteModelo({ pause: () => paused });
    const pending = executarOcrDocumentoContrato(p.documento, { ...p.deps, signal: controller.signal });
    for (let i = 0; i < 600 && net.payloads.length === 0; i++) await new Promise(r => setTimeout(r, 10));
    expect(net.payloads).toHaveLength(1); controller.abort();
    expect(await pending).toMatchObject({ success: false, status: "cancelado", persistido: false });
    release(); await new Promise(r => setTimeout(r, 40));
    expect(p.wire.updates).toBe(0); expect(p.wire.commits).toBe(0); expect(net.payloads).toHaveLength(1);
  });
  it("ACK perdido continua incerto; reentrada só lê sem nova IA/render/storage/update", async () => {
    const p = preparar({ commitAckLostAt: 1 }), net = transporteModelo();
    const first = await executarOcrDocumentoContrato(p.documento, p.deps);
    expect(first).toMatchObject({ success: false, status: "incerto", persistido: null, persistenciaIncerta: true });
    expect(p.wire.commits).toBe(1); expect(p.wire.updates).toBe(1); expect(net.payloads).toHaveLength(1);
    const storageCalls = p.deps.obterUrl.mock.calls.length, beforeQueries = p.wire.calls.length;
    expect(await executarOcrDocumentoContrato(p.documento, p.deps)).toMatchObject({ success: false, status: "incerto", persistido: null,
      reconciliacao: { somenteLeitura: true, confirmaAutoriaCommit: false } });
    expect(net.payloads).toHaveLength(1); expect(p.deps.obterUrl).toHaveBeenCalledTimes(storageCalls);
    expect(p.wire.updates).toBe(1); expect(p.wire.calls.slice(beforeQueries).every(c => /^select/.test(c.sql))).toBe(true);
  });
});

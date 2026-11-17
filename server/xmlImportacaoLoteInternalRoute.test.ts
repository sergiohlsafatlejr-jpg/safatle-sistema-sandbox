import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  drenar: vi.fn(),
}));

vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: vi.fn() } }));
vi.mock("./db", () => ({
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  verificarAcessoModulo: vi.fn(),
  getRawPool: vi.fn(),
}));
vi.mock("./xmlImportacaoLoteService", () => ({
  criarIdempotencyKey: () => "chave-sintetica-000000000000",
  reservarLoteXmlImportacao: vi.fn(),
  confirmarPersistenciaLoteXml: vi.fn(),
}));
vi.mock("./xmlImportacaoLoteVault", () => ({
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
  armazenamentoXmlImportacaoPronto: () => true,
  classificarFalhaArmazenamentoXmlImportacao: () => "STORAGE_WRITE_FAILED",
  salvarXmlImportacaoProtegido: vi.fn(),
}));
vi.mock("./xmlImportacaoLoteWorker", () => ({
  dispararProcessamentoLoteXml: vi.fn(),
  drenarFilaLotesXmlImportacao: mocks.drenar,
}));

import { xmlImportacaoLoteUploadRouter } from "./xmlImportacaoLoteUpload";

async function startTestServer() {
  const app = express();
  app.use(xmlImportacaoLoteUploadRouter);
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const current = app.listen(0, "127.0.0.1", () => resolve(current));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  return { server, url: `http://127.0.0.1:${addr.port}` };
}

describe("POST /api/internal/xml-importacoes/processar", () => {
  const secret = "aB09".repeat(16);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    mocks.drenar.mockResolvedValue({ processados: 1, pendenteContinuacao: false, estado: "concluido", categoria: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejeita segredo inválido ou ausente com 403 antes de drenar a fila", async () => {
    const { server, url } = await startTestServer();
    try {
      const res = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: "errado" }),
      });
      expect(res.status).toBe(403);
      expect(mocks.drenar).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it("autentica com segredo dedicado e drena a fila dentro da requisição HTTP", async () => {
    const { server, url } = await startTestServer();
    try {
      const res = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        success: true,
        processados: 1,
        pendenteContinuacao: false,
        estado: "concluido",
        categoria: null,
      });
      expect(mocks.drenar).toHaveBeenCalledWith({ maxDurationMs: 120_000, signal: expect.any(AbortSignal) });
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it.each([
    ["quarentena", "LOTE_FASE_INCONCLUSIVA"],
    ["quarentena", "LOTE_PUBLICACAO_ACK_INCERTO"],
    ["interrompido", "LOTE_PROCESSAMENTO_CANCELADO"],
  ])("não anuncia sucesso para %s / %s mesmo após um lote processado", async (estado, categoria) => {
    mocks.drenar.mockResolvedValue({ processados: 1, pendenteContinuacao: false, estado, categoria });
    const { server, url } = await startTestServer();
    try {
      const res = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret }),
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ success: false, processados: 1, pendenteContinuacao: false, estado, categoria });
      expect(mocks.drenar).toHaveBeenCalledOnce();
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ENV } from "./_core/env";
import {
  forgeStorageConfigurado,
  s3StorageConfigurado,
  storageLocalDevAtivo,
} from "./_core/localDevStorage";
import { storageGet, storagePutFile } from "./storage";
import { invokeLLM } from "./_core/llm";
import { sdk } from "./_core/sdk";

describe("Self-hosted infrastructure adapters (RustFS S3 + Gemini + ENV)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("usa https://app.easyvision.com.br como PUBLIC_APP_URL padrão", () => {
    vi.stubEnv("PUBLIC_APP_URL", "");
    expect(ENV.publicAppUrl).toBe("https://app.easyvision.com.br");
  });

  it("detecta RustFS S3 configurado, ativa forgeStorageConfigurado e bloqueia localDevStorage", async () => {
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
    vi.stubEnv("S3_ENDPOINT", "http://rustfs:9000");
    vi.stubEnv("S3_PUBLIC_ENDPOINT", "https://data.safatle.com.br");
    vi.stubEnv("S3_BUCKET", "easyvision-files");
    vi.stubEnv("S3_ACCESS_KEY_ID", "ev_access_test");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "ev_secret_test");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("RPA_LOCAL_STORAGE", "true");

    expect(s3StorageConfigurado()).toBe(true);
    expect(forgeStorageConfigurado()).toBe(true);
    expect(storageLocalDevAtivo()).toBe(false);

    const ref = await storageGet("/arquivos/estab_1/lote_99.xml");
    expect(ref.key).toBe("arquivos/estab_1/lote_99.xml");
    const parsed = new URL(ref.url);
    expect(parsed.origin).toBe("https://data.safatle.com.br");
    expect(parsed.pathname).toBe("/easyvision-files/arquivos/estab_1/lote_99.xml");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
  });

  it("roteia invokeLLM diretamente para Google Gemini API quando GEMINI_API_KEY está definida", async () => {
    vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
    vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "synthetic-gemini-key");
    vi.stubEnv("GEMINI_MODEL", "gemini-2.5-flash");

    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init: init! });
        return new Response(
          JSON.stringify({
            id: "gem-1",
            created: 1,
            model: "gemini-2.5-flash",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      })
    );

    const res = await invokeLLM({
      messages: [{ role: "user", content: "Teste" }],
    });

    expect(res.choices[0].message.content).toBe("ok");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    const payload = JSON.parse(String(calls[0].init.body));
    expect(payload.model).toBe("gemini-2.5-flash");
    expect(payload).not.toHaveProperty("thinking");
  });

  it("autentica callback de cron interno assinado localmente sem consultar servidor OAuth externo", async () => {
    vi.stubEnv("JWT_SECRET", "synthetic-self-hosted-jwt-secret-key-32b");
    vi.stubEnv("OAUTH_SERVER_URL", "");
    vi.stubEnv("VITE_APP_ID", "easyvision-portal");

    const token = await sdk.signSession(
      {
        openId: "cron_internal",
        appId: "easyvision-portal",
        name: "Internal Heartbeat Scheduler",
        taskUid: "hb_test_12345",
      },
      { expiresInMs: 60_000 }
    );

    const user = await sdk.authenticateRequest({
      headers: { cookie: `app_session_id=${token}` },
    } as any);

    expect(user.isCron).toBe(true);
    expect(user.taskUid).toBe("hb_test_12345");
    expect(user.id).toBe(-1);
  });

  it("suporta storagePutFile em modo localDevStorage", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ev-putfile-"));
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmp);
    try {
      vi.stubEnv("BUILT_IN_FORGE_API_URL", "");
      vi.stubEnv("BUILT_IN_FORGE_API_KEY", "");
      vi.stubEnv("S3_ENDPOINT", "");
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("RPA_LOCAL_STORAGE", "true");

      const srcPdf = path.join(tmp, "source.pdf");
      const content = Buffer.from("%PDF-1.7\nteste\n%%EOF");
      fs.writeFileSync(srcPdf, content);

      const res = await storagePutFile("contratos/1/teste.pdf", srcPdf, "application/pdf");
      expect(res.key).toBe("contratos/1/teste.pdf");
      expect(res.url).toBe("local-dev://contratos/1/teste.pdf");
    } finally {
      cwdSpy.mockRestore();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

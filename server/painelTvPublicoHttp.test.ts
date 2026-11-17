import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import superjson from "superjson";
import { COOKIE_NAME } from "../shared/const";
const db = vi.hoisted(() => ({ getUserByOpenId: vi.fn(), upsertUser: vi.fn(), getDb: vi.fn(), verificarAcessoModulo: vi.fn(), verificarPermissaoEstabelecimento: vi.fn() }));
vi.mock("./db", () => db);
import { sdk } from "./_core/sdk";
import { createContext } from "./_core/context";
import { router, protectedProcedure } from "./_core/trpc";
import { fabricaPainelTvPublicoRouter } from "./routers/fabricaPainelTvPublicoRouter";
const PUBLIC = "fabricaPainelTvPublico.consultarIndicadores";
const PRIVATE = "privadoSintetico.ler";
const user = { id: 71, openId: "tv-http-synthetic-user", name: "Identidade Fictícia", role: "admin", sessionVersion: 0, estabelecimentoId: 731 };
const privateHandler = vi.fn(({ ctx }) => ({ id: ctx.user.id }));
const probe = router({ fabricaPainelTvPublico: fabricaPainelTvPublicoRouter, privadoSintetico: router({ ler: protectedProcedure.mutation(privateHandler) }) });
beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "tv-http-synthetic-key-never-production-0123456789");
  vi.stubEnv("DATABASE_URL", "");
  db.getUserByOpenId.mockReset().mockResolvedValue(user);
  db.upsertUser.mockReset().mockResolvedValue(undefined);
  db.getDb.mockReset().mockImplementation(() => { throw new Error("Banco real proibido"); });
  privateHandler.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); vi.unstubAllEnvs(); });
/** Adaptador Express e SDK reais, request/response em memória, sem listener. */
async function post(path: string, batch = false) {
  const token = await sdk.createSessionToken(user.openId, { name: user.name, sessionVersion: 0 });
  expect(await sdk.verifySession(token)).toMatchObject({ openId: user.openId });
  const auth = vi.spyOn(sdk, "authenticateRequest");
  const procedures = path.slice(path.lastIndexOf("/") + 1).split(",");
  const body = batch ? Object.fromEntries(procedures.map((p, i) => [String(i), superjson.serialize(p === PUBLIC ? { token: "INVALIDO" } : null)])) : superjson.serialize(procedures[0] === PUBLIC ? { token: "INVALIDO" } : null);
  const req = Object.assign(new EventEmitter(), { path, url: path + (batch ? "?batch=1" : ""), originalUrl: "/api/trpc" + path, method: "POST", headers: { host: "synthetic.invalid", "content-type": "application/json", cookie: `${COOKIE_NAME}=${token}` }, socket: { encrypted: false }, body });
  const contexts: Awaited<ReturnType<typeof createContext>>[] = [];
  const headers = new Map<string, string>();
  const chunks: Buffer[] = [];
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200, headersSent: false,
    setHeader(name: string, value: string) { headers.set(name.toLowerCase(), String(value)); },
    getHeader(name: string) { return headers.get(name.toLowerCase()); },
    write(chunk: string | Uint8Array) { this.headersSent = true; chunks.push(Buffer.from(chunk)); return true; },
    end(chunk?: string | Uint8Array) { if (chunk !== undefined) chunks.push(Buffer.from(chunk)); this.emit("finish"); },
  });
  const finished = new Promise<void>(resolve => res.once("finish", resolve));
  createExpressMiddleware({ router: probe, createContext: async opts => { const ctx = await createContext(opts); contexts.push(ctx); return ctx; } })(req as never, res as never);
  await finished;
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const responses = (Array.isArray(data) ? data : [data]).map(value => value.error ? { error: superjson.deserialize(value.error) as { data: { code: string; path: string } } } : { result: superjson.deserialize(value.result.data) });
  return { contexts, headers, responses, auth };
}
describe("TV pública no adaptador HTTP real sem efeitos de sessão", () => {
  for (const prefix of ["/", "/segmento-fake/", "/prefixo/extra/"]) {
    it(`token inválido com sessão válida: zero auth/escrita em ${prefix}`, async () => {
      const response = await post(prefix + PUBLIC);
      expect(response.contexts[0].user).toBeNull();
      expect(response.responses[0].error?.data).toMatchObject({ code: "NOT_FOUND", path: PUBLIC });
      expect(response.auth).not.toHaveBeenCalled();
      expect(db.upsertUser).not.toHaveBeenCalled();
      expect(db.getUserByOpenId).not.toHaveBeenCalled();
      expect(db.getDb).not.toHaveBeenCalled();
      expect(response.headers.get("cache-control")).toBe("no-store");
    });
    for (const paths of [[PUBLIC, PRIVATE], [PRIVATE, PUBLIC]]) {
      it(`batch misto ${prefix}${paths.join(",")}: não herda sessão`, async () => {
        const response = await post(prefix + paths.join(","), true);
        expect(response.contexts[0].user).toBeNull();
        expect(response.responses.find(value => value.error?.data.path === PRIVATE)?.error?.data.code).toBe("UNAUTHORIZED");
        expect(response.responses.find(value => value.error?.data.path === PUBLIC)?.error?.data.code).toBe("NOT_FOUND");
        expect(privateHandler).not.toHaveBeenCalled();
        expect(response.auth).not.toHaveBeenCalled();
        expect(db.upsertUser).not.toHaveBeenCalled();
        expect(db.getDb).not.toHaveBeenCalled();
      });
    }
  }
  it("preserva a autenticação privada e seu comportamento legado", async () => {
    const response = await post("/" + PRIVATE);
    expect(response.contexts[0].user).toEqual(user);
    expect(response.responses[0].result).toEqual({ id: user.id });
    expect(response.auth).toHaveBeenCalledTimes(1);
    expect(db.upsertUser).toHaveBeenCalledTimes(1);
    expect(privateHandler).toHaveBeenCalledTimes(1);
  });
});

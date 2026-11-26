import type { Express, NextFunction, Request as ExpressRequest, RequestHandler, Response as ExpressResponse } from "express";
import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";

/**
 * SOMENTE TESTES: Express/body-parser/multer e os handlers são reais; HTTP é simulado.
 * Request/Response web codificam/consomem bytes locais, inclusive FormData. Não há
 * servidor, listener, Socket, DNS, net, HTTP client ou chamada ao fetch global.
 * ficticio.local é apenas uma origem de identificação, nunca um destino acessado.
 * Não prova proxy/Cloud Run, TLS, framing HTTP, conexão, backpressure de rede ou
 * durabilidade/coordenação distribuída. SDK/DB/storage reais não são importados.
 */
const ORIGEM_DIRETA = "http://ficticio.local";

type Camada = {
  handle: RequestHandler & { stack?: Camada[] };
  route?: { stack: Camada[] };
};
type AppDireto = {
  handle(req: ExpressRequest, res: ExpressResponse, next: NextFunction): unknown;
  stack?: Camada[];
  _router?: { stack: Camada[] };
};
type Captura = {
  ativos: number;
  terminou: boolean;
  despachando: boolean;
  verificar(): void;
  falhar(error: unknown): void;
};

export type RouterDiretoContexto = {
  readonly baseUrl: string;
  readonly invocar: (request: Request) => Promise<Response>;
};

/** Transporte explícito por contexto; não modifica globalThis.fetch. */
export async function fetchDireto(
  contexto: RouterDiretoContexto,
  input: string | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(String(input));
  if (url.origin !== contexto.baseUrl || url.username || url.password || url.hash) {
    throw new Error("PR249_ROUTER_DIRETO_ORIGEM_INVALIDA");
  }
  // Construir Request e ler seu body NÃO realiza fetch nem resolução de nomes.
  return contexto.invocar(new Request(url, init));
}

/**
 * Express troca os protótipos de req/res. Preservamos como propriedades próprias
 * os métodos/getters dos streams mock, sem recorrer a IncomingMessage/ServerResponse.
 */
function preservarStream(stream: Readable | Writable): void {
  for (let proto = Object.getPrototypeOf(stream); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const key of Reflect.ownKeys(proto)) {
      if (key === "constructor" || Object.prototype.hasOwnProperty.call(stream, key)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(proto, key);
      if (descriptor) Object.defineProperty(stream, key, descriptor);
    }
  }
}

/**
 * Observa, sem substituir lógica/parsing/asserts, as promises dos handlers reais.
 * Express 4 não aguarda o retorno async: finish sozinho não prova que o finally
 * (por exemplo, cleanup multipart) terminou. A observação é local ao app/contexto
 * e à request; as referências originais são restauradas ao sair de comRouter.
 */
function observarHandlers(app: AppDireto, capturas: WeakMap<object, Captura>): () => void {
  const restaurar: Array<() => void> = [];
  const visitadas = new Set<Camada>();
  const visitar = (camadas: Camada[]) => {
    for (const camada of camadas) {
      if (visitadas.has(camada)) continue;
      visitadas.add(camada);
      const original = camada.handle;
      if (original.stack) visitar(original.stack);
      if (camada.route) visitar(camada.route.stack);
      // Mantém o contrato de aridade de error middleware do Express 4.
      if (original.length === 4) continue;
      camada.handle = function (this: unknown, req, res, next) {
        const captura = capturas.get(req);
        if (!captura) return original.call(this, req, res, next);
        captura.ativos++;
        try {
          const retorno: unknown = original.call(this, req, res, next);
          if (retorno && (typeof retorno === "object" || typeof retorno === "function") && "then" in retorno && typeof retorno.then === "function") {
            captura.ativos++;
            void Promise.resolve(retorno).then(
              () => { captura.ativos--; captura.verificar(); },
              error => { captura.ativos--; captura.falhar(error); },
            );
          }
        } finally {
          captura.ativos--;
          captura.verificar();
        }
      };
      restaurar.push(() => { camada.handle = original; });
    }
  };
  visitar(app.stack ?? app._router?.stack ?? []);
  return () => { for (const restauracao of restaurar.reverse()) restauracao(); };
}

/** Uma factory/app e suas capturas por escopo, inclusive scopes concorrentes. */
export async function comRouter<T>(
  app: Express,
  consumer: (contexto: RouterDiretoContexto) => Promise<T>,
  timeoutMs = 5_000,
): Promise<T> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new Error("PR249_ROUTER_DIRETO_TIMEOUT_INVALIDO");
  }
  const direto = app as unknown as AppDireto;
  if (typeof direto.handle !== "function") throw new Error("PR249_ROUTER_DIRETO_HANDLE_OBRIGATORIO");
  const capturas = new WeakMap<object, Captura>();
  const restaurar = observarHandlers(direto, capturas);
  let aberto = true;
  const contexto: RouterDiretoContexto = {
    baseUrl: ORIGEM_DIRETA,
    async invocar(request) {
      if (!aberto) throw new Error("PR249_ROUTER_DIRETO_CONTEXTO_ENCERRADO");
      const url = new URL(request.url);
      if (url.origin !== ORIGEM_DIRETA || url.username || url.password || url.hash) {
        throw new Error("PR249_ROUTER_DIRETO_ORIGEM_INVALIDA");
      }
      if (request.signal.aborted) throw new Error("PR249_ROUTER_DIRETO_REQUEST_ABORTADA");
      const body = Buffer.from(await request.arrayBuffer());
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
      if (headers["transfer-encoding"] || (headers["content-length"] !== undefined && headers["content-length"] !== String(body.length))) {
        throw new Error("PR249_ROUTER_DIRETO_FRAMING_NAO_SUPORTADO");
      }
      headers.host ??= url.host;
      headers["content-length"] = String(body.length);

      const req = new Readable({
        read() { this.push(body.length ? body : null); if (body.length) this.push(null); },
      });
      // Apenas metadados/eventos inertes necessários a Express/on-finished/multer.
      // Não é uma instância de net.Socket e não possui connect/listen.
      const peer = Object.assign(new EventEmitter(), { readable: true, writable: true, encrypted: false });
      Object.assign(req, {
        method: request.method, url: `${url.pathname}${url.search}`,
        originalUrl: `${url.pathname}${url.search}`, headers,
        httpVersion: "1.1", httpVersionMajor: 1, httpVersionMinor: 1,
        socket: peer, connection: peer, complete: false, aborted: false,
      });
      req.once("end", () => { Object.assign(req, { complete: true }); });

      const chunks: Buffer[] = [];
      const responseHeaders = new Map<string, string | number | readonly string[]>();
      const res = new Writable({
        write(chunk: Buffer | Uint8Array | string, encoding, callback) {
          Object.assign(res, { headersSent: true });
          chunks.push(Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(chunk as string, encoding));
          callback();
        },
        final(callback) { Object.assign(res, { headersSent: true }); callback(); },
      });
      preservarStream(req);
      preservarStream(res);
      const mockRes = Object.assign(res, {
        statusCode: 200, statusMessage: "", headersSent: false, finished: false,
        locals: {}, req, socket: peer, connection: peer,
      });
      const setHeader = (key: string, value: string | number | readonly string[]) => {
        if (mockRes.headersSent) throw new Error("PR249_ROUTER_DIRETO_HEADERS_JA_ENVIADOS");
        responseHeaders.set(key.toLowerCase(), value);
        return mockRes;
      };
      Object.assign(mockRes, {
        setHeader,
        getHeader: (key: string) => responseHeaders.get(key.toLowerCase()),
        getHeaders: () => Object.fromEntries(responseHeaders),
        getHeaderNames: () => [...responseHeaders.keys()],
        hasHeader: (key: string) => responseHeaders.has(key.toLowerCase()),
        removeHeader: (key: string) => { responseHeaders.delete(key.toLowerCase()); },
        writeHead(code: number, reasonOrHeaders?: string | Record<string, string>, extraHeaders?: Record<string, string>) {
          mockRes.statusCode = code;
          if (typeof reasonOrHeaders === "string") mockRes.statusMessage = reasonOrHeaders;
          const values = typeof reasonOrHeaders === "object" ? reasonOrHeaders : extraHeaders;
          if (values) for (const [key, value] of Object.entries(values)) setHeader(key, value);
          mockRes.headersSent = true;
          return mockRes;
        },
      });
      Object.assign(req, { res: mockRes });
      // Callbacks de write/end e eventos finish/error são do Writable real local.

      return new Promise<Response>((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          capturas.delete(req);
          request.signal.removeEventListener("abort", abortar);
          req.destroy();
        };
        const falhar = (error: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          res.destroy();
          reject(error instanceof Error ? error : new Error(String(error)));
        };
        const verificar = () => {
          if (settled || !captura.terminou || captura.despachando || captura.ativos !== 0) return;
          try {
            const outputHeaders = new Headers();
            for (const [key, value] of responseHeaders) {
              if (Array.isArray(value)) for (const item of value) outputHeaders.append(key, item);
              else outputHeaders.set(key, String(value));
            }
            const semBody = request.method === "HEAD" || [204, 205, 304].includes(mockRes.statusCode);
            const response = new Response(semBody ? null : new Uint8Array(Buffer.concat(chunks)), {
              status: mockRes.statusCode, statusText: mockRes.statusMessage, headers: outputHeaders,
            });
            settled = true;
            cleanup();
            resolve(response);
          } catch (error) { falhar(error); }
        };
        const captura: Captura = { ativos: 0, terminou: false, despachando: true, verificar, falhar };
        const abortar = () => falhar(new Error("PR249_ROUTER_DIRETO_REQUEST_ABORTADA"));
        const timer = setTimeout(() => falhar(new Error("PR249_ROUTER_DIRETO_NAO_CONCLUIDO")), timeoutMs);
        capturas.set(req, captura);
        request.signal.addEventListener("abort", abortar, { once: true });
        req.once("error", falhar);
        res.once("error", falhar);
        res.once("finish", () => { mockRes.finished = true; captura.terminou = true; verificar(); });
        try {
          direto.handle(req as unknown as ExpressRequest, mockRes as unknown as ExpressResponse, error => {
            falhar(error ?? new Error("PR249_ROUTER_DIRETO_ROTA_NAO_TRATADA"));
          });
        } catch (error) { falhar(error); }
        finally { captura.despachando = false; verificar(); }
      });
    },
  };
  try { return await consumer(contexto); }
  finally { aberto = false; restaurar(); }
}

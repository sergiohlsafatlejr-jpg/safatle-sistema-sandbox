import { Router, type Request, type Response } from "express";
import multer from "multer";
import { nanoid } from "nanoid";
import { createHash, randomBytes } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path, { extname } from "node:path";
import type { CatalogoFonte, CatalogoTipoItem } from "../drizzle/schema";
import {
  CATALOGO_UPLOAD_BASE_PATH,
  CATALOGO_UPLOAD_CHUNK_BYTES,
  CATALOGO_UPLOAD_MAX_FILE_BYTES,
  type CatalogoUploadParteConfirmada,
} from "../shared/catalogoMatMedUploadProtocol";
import type {
  importarCatalogoBrasindiceSimproDeArquivo,
  BancoCatalogoTiss,
  ResultadoImportacaoCatalogo,
} from "./catalogoBrasindiceSimproService";
import { validarDataReferenciaIso } from "./contratosPrecoAplicavel";
import {
  erroFinalizacaoIndisponivel,
  respostaFinalizacaoIncerta,
  type CatalogoFinalizacaoClaim,
  type CatalogoFinalizacaoResposta,
  type CatalogoFinalizacaoStore,
} from "./catalogoMatMedUploadFinalizacao";

const catalogoUploadDir = path.join(os.tmpdir(), "portal-safatle-catalogo-matmed");
const catalogoChunksFallbackDir = path.join(catalogoUploadDir, "chunks-dev");

const EXTENSOES_PERMITIDAS = new Set([
  ".zip",
  ".dbf",
  ".txt",
  ".csv",
  ".xlsx",
  ".xls",
  ".ods",
  ".xml",
]);

const SESSION_ID_RE = /^[a-f0-9]{48}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const CHUNK_STORAGE_KEY_RE =
  /^catalogo-matmed-uploads\/v1\/[a-f0-9]{48}\/(?:meta\.json|part-\d+\.bin)$/;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 horas
const MAX_META_BYTES = 64 * 1024;

function sanitizarNomeArquivo(name: string): string {
  return path.basename(name || "catalogo").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function tamanhoEsperadoBloco(tamanhoTotal: number, chunkSize: number, index: number): number {
  return Math.min(chunkSize, tamanhoTotal - index * chunkSize);
}

export interface CatalogoUploadSessaoMeta {
  version: 1;
  sessionId: string;
  userId: number;
  userName: string | null;
  estabelecimentoId: number | null;
  fonte: CatalogoFonte;
  uf: string | null;
  aliquotaIcms: number | null;
  edicao: string;
  vigenciaInicio: string;
  vigenciaFim: string | null;
  tipoItemPadrao?: CatalogoTipoItem;
  nomeArquivo: string;
  tamanhoBytes: number;
  chunkSize: number;
  totalChunks: number;
  expiresAt: number;
}

export interface CatalogoBlocosStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string, maxBytes: number): Promise<Buffer>;
}

export interface CatalogoTemporario {
  filePath: string;
  write(bytes: Buffer): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
  cleanup(): Promise<void>;
}

/** Diretório exclusivo por execução; posse do arquivo só existe após open(wx). */
export async function criarTemporarioCatalogo(
  nomeArquivo: string,
  root = catalogoUploadDir,
): Promise<CatalogoTemporario> {
  await fsp.mkdir(root, { recursive: true });
  const ownedDir = await fsp.mkdtemp(path.join(root, "assembled-"));
  const filePath = path.join(ownedDir, sanitizarNomeArquivo(nomeArquivo));
  let handle: Awaited<ReturnType<typeof fsp.open>>;
  try {
    handle = await fsp.open(filePath, "wx", 0o600);
  } catch (err) {
    // Sem posse do arquivo: só remover diretório vazio, nunca unlink(filePath).
    await fsp.rmdir(ownedDir).catch(() => undefined);
    throw err;
  }
  return {
    filePath,
    async write(bytes) {
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset);
        if (bytesWritten <= 0) throw new Error("Falha ao gravar arquivo temporário.");
        offset += bytesWritten;
      }
    },
    async sync() { await handle.sync(); },
    async close() { await handle.close(); },
    async cleanup() {
      await handle.close().catch(() => undefined);
      await fsp.rm(filePath, { force: true });
      await fsp.rmdir(ownedDir).catch(() => undefined);
    },
  };
}

export interface CatalogoUploadDeps {
  authenticate(req: Request): Promise<{ id: number; role: string; name?: string | null; email?: string | null } | null>;
  authorizeHospital(userId: number, estabelecimentoId: number): Promise<boolean>;
  getDb(): Promise<any>;
  storage: CatalogoBlocosStorage;
  importarArquivo(
    db: any,
    params: Parameters<typeof importarCatalogoBrasindiceSimproDeArquivo>[1],
  ): Promise<ResultadoImportacaoCatalogo>;
  chunkSize?: number;
  now?: () => number;
  finalizacao: CatalogoFinalizacaoStore;
  criarTemporario(nomeArquivo: string): Promise<CatalogoTemporario>;
}

async function lerStreamRequisicaoLimitado(
  req: Request,
  maxBytes: number,
): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw Object.assign(new Error("Bloco excede o tamanho máximo permitido."), { status: 413 });
    }
    return req.body;
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", (chunk: Buffer | Uint8Array | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        req.pause();
        fail(
          Object.assign(new Error("Bloco excede o tamanho máximo permitido."), { status: 413 }),
        );
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, total));
    });
    req.on("error", (err) => fail(err));
    req.on("aborted", () => fail(new Error("Envio do bloco interrompido pelo cliente.")));
  });
}

export function criarStorageBlocosCatalogo(): CatalogoBlocosStorage {
  return {
    async put(key: string, data: Buffer) {
      if (!CHUNK_STORAGE_KEY_RE.test(key)) {
        throw Object.assign(new Error("Chave de bloco inválida."), { status: 400 });
      }
      const { forgeStorageConfigurado, storageLocalDevAtivo } = await import("./_core/localDevStorage");
      if (forgeStorageConfigurado() || storageLocalDevAtivo()) {
        const { storagePut } = await import("./storage");
        await storagePut(key, data, "application/octet-stream");
        return;
      }
      if (process.env.NODE_ENV === "production") {
        throw Object.assign(
          new Error("Armazenamento durável indisponível para envio em blocos."),
          { status: 503 },
        );
      }
      const localPath = path.join(catalogoChunksFallbackDir, key);
      await fsp.mkdir(path.dirname(localPath), { recursive: true });
      await fsp.writeFile(localPath, data, { mode: 0o600 });
    },

    async get(key: string, maxBytes: number): Promise<Buffer> {
      if (!CHUNK_STORAGE_KEY_RE.test(key)) {
        throw Object.assign(new Error("Chave de bloco inválida."), { status: 400 });
      }
      const {
        forgeStorageConfigurado, storageLocalDevAtivo, LOCAL_DEV_STORAGE_SCHEME, lerBufferLocalDev,
      } = await import("./_core/localDevStorage");
      if (forgeStorageConfigurado() || storageLocalDevAtivo()) {
        const { storageGet } = await import("./storage");
        const { url } = await storageGet(key);
        if (url.startsWith(LOCAL_DEV_STORAGE_SCHEME)) {
          const buf = await lerBufferLocalDev(key);
          if (buf.length > maxBytes) {
            throw Object.assign(new Error("Bloco armazenado excede o limite esperado."), {
              status: 409,
            });
          }
          return buf;
        }
        const parsedUrl = new URL(url);
        if (
          !["http:", "https:"].includes(parsedUrl.protocol) ||
          parsedUrl.username ||
          parsedUrl.password
        ) {
          throw Object.assign(new Error("URL de armazenamento inválida."), { status: 503 });
        }
        const resp = await fetch(parsedUrl.href);
        if (!resp.ok || !resp.body) {
          await resp.body?.cancel().catch(() => undefined);
          throw Object.assign(new Error("Bloco de upload não encontrado ou indisponível."), {
            status: 404,
          });
        }
        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
              throw Object.assign(new Error("Bloco armazenado excede o limite esperado."), {
                status: 409,
              });
            }
            chunks.push(value);
          }
          return Buffer.concat(chunks, size);
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      }

      if (process.env.NODE_ENV === "production") {
        throw Object.assign(
          new Error("Armazenamento durável indisponível para envio em blocos."),
          { status: 503 },
        );
      }
      const localPath = path.join(catalogoChunksFallbackDir, key);
      const buf = await fsp.readFile(localPath).catch(() => {
        throw Object.assign(new Error("Sessão ou bloco de upload não encontrado."), {
          status: 404,
        });
      });
      if (buf.length > maxBytes) {
        throw Object.assign(new Error("Bloco armazenado excede o limite esperado."), {
          status: 409,
        });
      }
      return buf;
    },
  };
}

function validarMetadadosCatalogo(body: Record<string, unknown>): {
  fonte: CatalogoFonte;
  edicao: string;
  vigenciaInicio: string;
  vigenciaFim: string | null;
  estabelecimentoId: number | null;
  uf: string | null;
  aliquotaIcms: number | null;
  tipoItemPadrao?: CatalogoTipoItem;
} {
  const fonteRaw = String(body?.fonte ?? "").trim().toLowerCase();
  if (!["brasindice", "simpro", "tnumm"].includes(fonteRaw)) {
    throw Object.assign(new Error("Fonte inválida. Informe brasindice, simpro ou tnumm."), {
      status: 400,
    });
  }
  const fonte = fonteRaw as CatalogoFonte;

  const edicao = String(body?.edicao ?? "").trim().slice(0, 40);
  if (!edicao) {
    throw Object.assign(new Error("Informe o número ou competência da edição."), { status: 400 });
  }

  const vigenciaInicio = String(body?.vigenciaInicio ?? "").trim();
  const vigenciaFimRaw = String(body?.vigenciaFim ?? "").trim();
  try {
    validarDataReferenciaIso(vigenciaInicio);
    if (vigenciaFimRaw) validarDataReferenciaIso(vigenciaFimRaw);
  } catch (err) {
    throw Object.assign(
      new Error(err instanceof Error ? err.message : "Data de vigência inválida."),
      { status: 400 },
    );
  }

  const estabRaw =
    body?.estabelecimentoId === null || body?.estabelecimentoId === undefined
      ? ""
      : String(body.estabelecimentoId).trim();
  const estabelecimentoId =
    estabRaw && estabRaw !== "null" && Number(estabRaw) > 0 ? Number(estabRaw) : null;

  const ufRaw = String(body?.uf ?? "").trim().toUpperCase() || null;
  const icmsRaw =
    body?.aliquotaIcms === null || body?.aliquotaIcms === undefined
      ? ""
      : String(body.aliquotaIcms).trim();
  const aliquotaIcms =
    icmsRaw && Number.isFinite(Number(icmsRaw.replace(",", ".")))
      ? Number(icmsRaw.replace(",", "."))
      : null;

  const tipoRaw = String(body?.tipoItemPadrao ?? "").trim().toLowerCase();
  const tipoItemPadrao: CatalogoTipoItem | undefined = [
    "medicamento",
    "material",
    "dieta",
    "gas",
    "outros",
  ].includes(tipoRaw)
    ? (tipoRaw as CatalogoTipoItem)
    : undefined;

  return {
    fonte,
    edicao,
    vigenciaInicio,
    vigenciaFim: vigenciaFimRaw || null,
    estabelecimentoId,
    uf: ufRaw,
    aliquotaIcms,
    tipoItemPadrao,
  };
}

async function verificarAutorizacaoCatalogo(
  deps: Pick<CatalogoUploadDeps, "authorizeHospital">,
  user: { id: number; role: string },
  estabelecimentoId: number | null,
): Promise<void> {
  if (estabelecimentoId === null) {
    if (user.role !== "admin") {
      throw Object.assign(
        new Error("Apenas administradores podem atualizar a Base Global Safatle."),
        { status: 403 },
      );
    }
    return;
  }
  if (user.role !== "admin") {
    const ok = await deps.authorizeHospital(user.id, estabelecimentoId);
    if (!ok) {
      throw Object.assign(
        new Error("Sem permissão neste estabelecimento para importar catálogo."),
        { status: 403 },
      );
    }
  }
}

const uploadCatalogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      void fsp.mkdir(catalogoUploadDir, { recursive: true }).then(
        () => cb(null, catalogoUploadDir),
        (err: Error) => cb(err, catalogoUploadDir),
      );
    },
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${nanoid(10)}-${sanitizarNomeArquivo(file.originalname)}`),
  }),
  limits: {
    fileSize: CATALOGO_UPLOAD_MAX_FILE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = extname(file.originalname || "").toLowerCase();
    if (!EXTENSOES_PERMITIDAS.has(ext)) {
      cb(
        new Error(
          `Formato ${ext || "desconhecido"} não suportado. Envie .zip, .dbf, .txt, .csv, .xlsx, .xls ou .xml.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

function responderErroUpload(res: Response, err: unknown, fallback: string) {
  const status =
    typeof (err as { status?: unknown })?.status === "number"
      ? (err as { status: number }).status
      : 400;
  res.status(status).json({
    error: err instanceof Error ? err.message : fallback,
    ...((err as { code?: unknown })?.code === "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL"
      ? { code: "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL", retryable: false }
      : {}),
  });
}

export function criarCatalogoMatMedUploadRouter(depsOverride?: Partial<CatalogoUploadDeps>): Router {
  const getDb = depsOverride?.getDb ?? (async () => (await import("./db")).getDb());
  // Composição real só ao usar o store. Não carrega adapter/schema/conexão na
  // coleta ou no import da rota; DI do getter também vale para o adapter real.
  let storePromise: Promise<CatalogoFinalizacaoStore> | undefined;
  const obterStore = () => storePromise ??= import("./catalogoMatMedUploadFinalizacaoDb")
    .then(({ criarFinalizacaoCatalogoDb }) => criarFinalizacaoCatalogoDb(getDb));
  const finalizacaoDefault: CatalogoFinalizacaoStore = {
    async assertAvailable() {
      const store = await obterStore();
      if (!store.obterMetadadosPersistidos || !store.concluirEmTransacao) throw erroFinalizacaoIndisponivel();
      await store.assertAvailable();
    },
    async adquirir(claim) { return (await obterStore()).adquirir(claim); },
    async concluir(claim, resposta) { await (await obterStore()).concluir(claim, resposta); },
    async marcarIncerta(claim) { await (await obterStore()).marcarIncerta(claim); },
    async obterMetadadosPersistidos(sessionId, userId) {
      const store = await obterStore();
      if (!store.obterMetadadosPersistidos) throw erroFinalizacaoIndisponivel();
      return store.obterMetadadosPersistidos(sessionId, userId);
    },
    async concluirEmTransacao(tx, claim, resposta) {
      const store = await obterStore();
      if (!store.concluirEmTransacao) throw erroFinalizacaoIndisponivel();
      await store.concluirEmTransacao(tx, claim, resposta);
    },
  };
  const deps: CatalogoUploadDeps = {
    authenticate: async (req) => (await import("./_core/sdk")).sdk.authenticateRequest(req),
    authorizeHospital: async (userId, estabId) =>
      (await import("./db")).verificarPermissaoEstabelecimento(userId, estabId, "editar"),
    getDb,
    storage: criarStorageBlocosCatalogo(),
    importarArquivo: async (db, params) =>
      (await import("./catalogoBrasindiceSimproService")).importarCatalogoBrasindiceSimproDeArquivo(db, params),
    chunkSize: CATALOGO_UPLOAD_CHUNK_BYTES,
    now: () => Date.now(),
    finalizacao: finalizacaoDefault,
    criarTemporario: criarTemporarioCatalogo,
    ...depsOverride,
  };

  const chunkSizePadrao = deps.chunkSize ?? CATALOGO_UPLOAD_CHUNK_BYTES;
  const now = deps.now ?? (() => Date.now());
  const router = Router();

  const metaKey = (sessionId: string) => `catalogo-matmed-uploads/v1/${sessionId}/meta.json`;
  const partKey = (sessionId: string, index: number) =>
    `catalogo-matmed-uploads/v1/${sessionId}/part-${index}.bin`;

  async function carregarMetaSessao(
    sessionId: string,
    userId: number,
    permitirConsultaExpirada = false,
  ): Promise<CatalogoUploadSessaoMeta> {
    if (!SESSION_ID_RE.test(sessionId)) {
      throw Object.assign(new Error("Sessão de upload inválida."), { status: 404 });
    }
    // Identidade retida no banco não depende do TTL/disponibilidade do storage.
    // Erro no lookup durável NÃO é ausência nem autoriza fallback/retry novo.
    const persistida = await deps.finalizacao.obterMetadadosPersistidos?.(sessionId, userId);
    const raw = persistida === null || persistida === undefined
      ? await deps.storage.get(metaKey(sessionId), MAX_META_BYTES)
      : Buffer.from(persistida, "utf8");
    let parsed: CatalogoUploadSessaoMeta;
    try {
      if (raw.length > MAX_META_BYTES) throw new Error("META_LIMITE");
      parsed = JSON.parse(raw.toString("utf8")) as CatalogoUploadSessaoMeta;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("META_INVALIDA");
    } catch {
      throw Object.assign(new Error("Metadados da sessão de upload corrompidos."), { status: 409 });
    }
    if (parsed.version !== 1 || parsed.sessionId !== sessionId) {
      throw Object.assign(new Error("Sessão de upload inválida."), { status: 409 });
    }
    if (parsed.userId !== userId) {
      throw Object.assign(new Error("Sem permissão para acessar esta sessão de upload."), {
        status: 403,
      });
    }
    // Revalidar dados persistidos/storage antes de usar escopo, TTL ou manifesto;
    // nenhum valor inválido pode ser coercido silenciosamente para base global.
    try {
      if (!Number.isSafeInteger(parsed.userId) || parsed.userId <= 0 ||
          !(parsed.userName === null || typeof parsed.userName === "string") ||
          !(parsed.estabelecimentoId === null ||
            (Number.isSafeInteger(parsed.estabelecimentoId) && parsed.estabelecimentoId > 0)) ||
          !(parsed.uf === null || typeof parsed.uf === "string") ||
          !(parsed.aliquotaIcms === null ||
            (typeof parsed.aliquotaIcms === "number" && Number.isFinite(parsed.aliquotaIcms))) ||
          !Number.isSafeInteger(parsed.tamanhoBytes) || parsed.tamanhoBytes <= 0 ||
          parsed.tamanhoBytes > CATALOGO_UPLOAD_MAX_FILE_BYTES ||
          !Number.isSafeInteger(parsed.chunkSize) || parsed.chunkSize <= 0 ||
          parsed.chunkSize > CATALOGO_UPLOAD_CHUNK_BYTES ||
          !Number.isSafeInteger(parsed.totalChunks) ||
          parsed.totalChunks !== Math.ceil(parsed.tamanhoBytes / parsed.chunkSize) ||
          !Number.isSafeInteger(parsed.expiresAt) || parsed.expiresAt <= 0 ||
          typeof parsed.nomeArquivo !== "string" || !parsed.nomeArquivo ||
          sanitizarNomeArquivo(parsed.nomeArquivo) !== parsed.nomeArquivo ||
          !EXTENSOES_PERMITIDAS.has(extname(parsed.nomeArquivo).toLowerCase())) {
        throw new Error("META_INVALIDA");
      }
      const validada = validarMetadadosCatalogo(parsed as unknown as Record<string, unknown>);
      for (const campo of Object.keys(validada) as Array<keyof typeof validada>) {
        if (parsed[campo] !== validada[campo]) throw new Error("META_INVALIDA");
      }
    } catch {
      throw Object.assign(new Error("Metadados da sessão de upload corrompidos."), { status: 409 });
    }
    if (!permitirConsultaExpirada && now() >= parsed.expiresAt) {
      throw Object.assign(new Error("A sessão de upload expirou. Inicie o envio novamente."), {
        status: 410,
      });
    }
    return parsed;
  }

  // 1) Envio em blocos: iniciar sessão (evita limite de 32 MB / HTTP 413 no Cloud Run)
  router.post(`${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, async (req: Request, res: Response) => {
    try {
      const user = await deps.authenticate(req);
      if (!user) {
        res.status(401).json({ error: "Não autenticado." });
        return;
      }

      const metaReq = validarMetadadosCatalogo((req.body ?? {}) as Record<string, unknown>);
      await verificarAutorizacaoCatalogo(deps, user, metaReq.estabelecimentoId);

      const nomeArquivo = sanitizarNomeArquivo(String(req.body?.nomeArquivo ?? ""));
      const ext = extname(nomeArquivo).toLowerCase();
      if (!EXTENSOES_PERMITIDAS.has(ext)) {
        res.status(400).json({
          error: `Formato ${ext || "desconhecido"} não suportado. Envie .zip, .dbf, .txt, .csv, .xlsx, .xls ou .xml.`,
        });
        return;
      }

      const tamanhoBytes = Number(req.body?.tamanhoBytes);
      if (!Number.isSafeInteger(tamanhoBytes) || tamanhoBytes <= 0) {
        res.status(400).json({ error: "Tamanho do arquivo inválido." });
        return;
      }
      if (tamanhoBytes > CATALOGO_UPLOAD_MAX_FILE_BYTES) {
        res.status(413).json({
          error: "O arquivo excede o limite máximo permitido de 250 MB.",
        });
        return;
      }

      // Não aceitar bytes para um fluxo que não pode finalizar com segurança.
      await deps.finalizacao.assertAvailable();
      const sessionId = randomBytes(24).toString("hex");
      const totalChunks = Math.ceil(tamanhoBytes / chunkSizePadrao);
      const sessao: CatalogoUploadSessaoMeta = {
        version: 1,
        sessionId,
        userId: user.id,
        userName: user.name ?? user.email ?? null,
        estabelecimentoId: metaReq.estabelecimentoId,
        fonte: metaReq.fonte,
        uf: metaReq.uf,
        aliquotaIcms: metaReq.aliquotaIcms,
        edicao: metaReq.edicao,
        vigenciaInicio: metaReq.vigenciaInicio,
        vigenciaFim: metaReq.vigenciaFim,
        tipoItemPadrao: metaReq.tipoItemPadrao,
        nomeArquivo,
        tamanhoBytes,
        chunkSize: chunkSizePadrao,
        totalChunks,
        expiresAt: now() + SESSION_TTL_MS,
      };

      await deps.storage.put(metaKey(sessionId), Buffer.from(JSON.stringify(sessao), "utf8"));

      res.status(200).json({
        sessionId,
        chunkSize: chunkSizePadrao,
        totalChunks,
        maxFileBytes: CATALOGO_UPLOAD_MAX_FILE_BYTES,
      });
    } catch (err) {
      responderErroUpload(res, err, "Falha ao iniciar sessão de upload do catálogo.");
    }
  });

  // 2) Envio em blocos: receber 1 bloco binário (<= 4 MiB) com verificação SHA-256
  router.put(
    `${CATALOGO_UPLOAD_BASE_PATH}/:sessionId/blocos/:index`,
    async (req: Request, res: Response) => {
      try {
        const user = await deps.authenticate(req);
        if (!user) {
          res.status(401).json({ error: "Não autenticado." });
          return;
        }

        const sessionId = String(req.params.sessionId ?? "");
        const indexStr = String(req.params.index ?? "");
        if (!/^(0|[1-9][0-9]*)$/.test(indexStr)) {
          res.status(400).json({ error: "Índice de bloco inválido." });
          return;
        }
        const index = Number(indexStr);

        const claimedSha = String(req.header("x-chunk-sha256") ?? "")
          .trim()
          .toLowerCase();
        if (!SHA256_RE.test(claimedSha)) {
          res.status(400).json({ error: "Cabeçalho x-chunk-sha256 ausente ou inválido." });
          return;
        }

        const sessao = await carregarMetaSessao(sessionId, user.id);
        await verificarAutorizacaoCatalogo(deps, user, sessao.estabelecimentoId);
        await deps.finalizacao.assertAvailable();
        if (index >= sessao.totalChunks) {
          res.status(400).json({ error: "Índice de bloco fora dos limites da sessão." });
          return;
        }

        const expectedLen = tamanhoEsperadoBloco(sessao.tamanhoBytes, sessao.chunkSize, index);
        const bytes = await lerStreamRequisicaoLimitado(req, expectedLen);
        if (bytes.length !== expectedLen) {
          res.status(400).json({
            error: `Tamanho do bloco ${index} divergente (esperado ${expectedLen} bytes, recebido ${bytes.length}).`,
          });
          return;
        }

        const actualSha = sha256Hex(bytes);
        if (actualSha !== claimedSha) {
          res.status(422).json({
            error: `Integridade SHA-256 do bloco ${index} falhou. Reenvie o bloco.`,
          });
          return;
        }

        await deps.storage.put(partKey(sessionId, index), bytes);
        res.status(200).json({
          ok: true,
          index,
          byteLength: bytes.length,
          sha256: actualSha,
        });
      } catch (err) {
        responderErroUpload(res, err, "Falha ao gravar bloco do catálogo.");
      }
    },
  );

  // 3) Envio em blocos: remontar em arquivo temporário (streaming) e importar
  router.post(
    `${CATALOGO_UPLOAD_BASE_PATH}/:sessionId/finalizar`,
    async (req: Request, res: Response) => {
      let temporario: CatalogoTemporario | null = null;
      let claim: CatalogoFinalizacaoClaim | null = null;
      let claimAdquirido = false;
      let importadorIniciado = false;
      let persistenciaTerminalIniciada = false;
      let terminalConfirmado = false;
      try {
        const user = await deps.authenticate(req);
        if (!user) {
          res.status(401).json({ error: "Não autenticado." });
          return;
        }

        const sessionId = String(req.params.sessionId ?? "");
        // Resultado terminal deve poder ser consultado depois do TTL de envio.
        // O store impede claim novo expirado; auth/escopo continuam obrigatórios.
        const sessao = await carregarMetaSessao(sessionId, user.id, true);
        await verificarAutorizacaoCatalogo(deps, user, sessao.estabelecimentoId);

        const partsRaw = req.body?.parts;
        if (!Array.isArray(partsRaw) || partsRaw.length !== sessao.totalChunks) {
          res.status(400).json({
            error: `Número de blocos incompleto (esperado ${sessao.totalChunks}).`,
          });
          return;
        }

        const partsOrdenados: CatalogoUploadParteConfirmada[] = [];
        const vistos = new Set<number>();
        for (const p of partsRaw) {
          const idx = Number(p?.index);
          const hash = String(p?.sha256 ?? "")
            .trim()
            .toLowerCase();
          if (
            !Number.isSafeInteger(idx) ||
            idx < 0 ||
            idx >= sessao.totalChunks ||
            vistos.has(idx) ||
            !SHA256_RE.test(hash)
          ) {
            res.status(400).json({ error: "Lista de blocos confirmados inválida." });
            return;
          }
          vistos.add(idx);
          partsOrdenados.push({ index: idx, sha256: hash });
        }
        partsOrdenados.sort((a, b) => a.index - b.index);

        await deps.finalizacao.assertAvailable();
        const manifestHash = sha256Hex(Buffer.from(JSON.stringify([
          sessao.version, sessao.sessionId, sessao.userId, sessao.userName,
          sessao.estabelecimentoId, sessao.fonte, sessao.uf, sessao.aliquotaIcms,
          sessao.edicao, sessao.vigenciaInicio, sessao.vigenciaFim,
          sessao.tipoItemPadrao ?? null, sessao.nomeArquivo, sessao.tamanhoBytes,
          sessao.chunkSize, sessao.totalChunks, sessao.expiresAt, partsOrdenados,
        ]), "utf8"));
        claim = {
          sessionId, userId: user.id, estabelecimentoId: sessao.estabelecimentoId,
          manifestHash, executionId: randomBytes(24).toString("hex"),
          expiresAt: sessao.expiresAt, now: now(),
          metadataJson: JSON.stringify(sessao),
          partsJson: JSON.stringify(partsOrdenados),
        };
        const decisao = await deps.finalizacao.adquirir(claim);
        if (decisao.estado === "replay") {
          res.status(decisao.resposta.status).json(decisao.resposta.body);
          return;
        }
        if (decisao.estado === "incerto") {
          const resposta = respostaFinalizacaoIncerta();
          res.status(resposta.status).json(resposta.body);
          return;
        }
        if (decisao.estado !== "adquirido") {
          const expirado = decisao.estado === "expirado";
          res.status(expirado ? 410 : 409).json({
            error: expirado ? "A sessão de upload expirou."
              : decisao.estado === "conflito" ? "Sessão já vinculada a outro manifesto ou escopo."
              : "Finalização em andamento. Consulte a mesma sessão; não inicie outra importação.",
            code: expirado ? "CATALOGO_SESSAO_EXPIRADA"
              : decisao.estado === "conflito" ? "CATALOGO_FINALIZACAO_CONFLITO"
              : "CATALOGO_FINALIZACAO_EM_ANDAMENTO",
            retryable: false,
          });
          return;
        }
        claimAdquirido = true;
        if (claim.now >= sessao.expiresAt) {
          // Defesa contra adapter incompatível: nunca publicar claim novo expirado.
          throw Object.assign(new Error("A sessão de upload expirou."), { status: 410 });
        }

        const db = await deps.getDb();
        if (!db) {
          throw Object.assign(new Error("Banco de dados indisponível."), { status: 500 });
        }

        // Só guardar referência para cleanup depois de criação confirmada.
        temporario = await deps.criarTemporario(sessao.nomeArquivo);
        let totalMontado = 0;
        try {
          for (const part of partsOrdenados) {
            const expectedLen = tamanhoEsperadoBloco(
              sessao.tamanhoBytes,
              sessao.chunkSize,
              part.index,
            );
            const buf = await deps.storage.get(partKey(sessionId, part.index), expectedLen);
            if (buf.length !== expectedLen || sha256Hex(buf) !== part.sha256) {
              throw Object.assign(
                new Error(`Bloco ${part.index} corrompido ou divergente na remontagem.`),
                { status: 422 },
              );
            }
            await temporario.write(buf);
            totalMontado += buf.length;
          }
          await temporario.sync();
        } finally {
          await temporario.close().catch(() => undefined);
        }

        if (totalMontado !== sessao.tamanhoBytes) {
          throw Object.assign(
            new Error("Tamanho final do arquivo remontado diverge do esperado."),
            { status: 409 },
          );
        }

        importadorIniciado = true;
        const claimImportacao = claim;
        const resultado = await deps.importarArquivo(db, {
          filePath: temporario.filePath,
          nomeArquivoOriginal: sessao.nomeArquivo,
          estabelecimentoId: sessao.estabelecimentoId,
          fonte: sessao.fonte,
          uf: sessao.uf,
          aliquotaIcms: sessao.aliquotaIcms,
          edicao: sessao.edicao,
          vigenciaInicio: sessao.vigenciaInicio,
          vigenciaFim: sessao.vigenciaFim,
          tipoItemPadrao: sessao.tipoItemPadrao,
          importadoPorId: user.id,
          importadoPorNome: sessao.userName ?? undefined,
          autorizarGlobalAdmin: sessao.estabelecimentoId === null && user.role === "admin",
          // Callback server-only: jamais copiar req.body para params do writer.
          ...(deps.finalizacao.concluirEmTransacao ? {
            finalizacaoTransacional: async (tx: BancoCatalogoTiss, resultadoTransacional: ResultadoImportacaoCatalogo) => {
              await deps.finalizacao.concluirEmTransacao!(tx, claimImportacao, {
                status: 200, body: resultadoTransacional,
              });
            },
          } : {}),
        });

        persistenciaTerminalIniciada = true;
        // No adapter real isto só confirma o ACK/terminal já persistido na tx;
        // processing + HTTP 200 fora da tx deve ser rejeitado, nunca concluído.
        await deps.finalizacao.concluir(claim, { status: 200, body: resultado });
        terminalConfirmado = true;
        await temporario.cleanup().catch(() => undefined);
        temporario = null;
        res.status(200).json(resultado);
      } catch (err) {
        if (!claim || terminalConfirmado) {
          responderErroUpload(res, err, "Erro ao finalizar importação do catálogo.");
          return;
        }
        // Antes de chamar o writer, falhas são terminais e replay-safe; nenhum
        // efeito de catálogo ocorreu. NÃO liberar claim e reimportar às cegas.
        if (claimAdquirido && !importadorIniciado && !persistenciaTerminalIniciada) {
          const resposta: CatalogoFinalizacaoResposta = {
            status: typeof (err as { status?: unknown })?.status === "number"
              ? (err as { status: number }).status : 400,
            body: {
              error: err instanceof Error ? err.message : "Falha na remontagem do catálogo.",
              code: "CATALOGO_FINALIZACAO_FALHOU_ANTES_IMPORTACAO",
              retryable: false,
            },
          };
          try {
            persistenciaTerminalIniciada = true;
            await deps.finalizacao.concluir(claim, resposta);
            terminalConfirmado = true;
            res.status(resposta.status).json(resposta.body);
            return;
          } catch {
            // ACK de conclusão perdido: não sobrescrever terminal nem repetir.
          }
        }
        // Timeout/crash/erro do importer pode ocorrer depois do commit. Se o
        // store também falhar, o claim durável continua ocupado para reconciliação.
        await deps.finalizacao.marcarIncerta(claim).catch(() => undefined);
        const resposta = respostaFinalizacaoIncerta();
        res.status(resposta.status).json(resposta.body);
      } finally {
        await temporario?.cleanup().catch(() => undefined);
      }
    },
  );

  // Envio direto multipart (mantido para arquivos pequenos <= 4 MiB e compatibilidade)
  router.post(
    CATALOGO_UPLOAD_BASE_PATH,
    (req, res, next) => {
      uploadCatalogo.single("file")(req, res, (err) => {
        if (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : "Falha no upload do arquivo de catálogo.",
          });
          return;
        }
        next();
      });
    },
    async (req: Request, res: Response) => {
      const file = req.file;
      try {
        const user = await deps.authenticate(req);
        if (!user) {
          res.status(401).json({ error: "Não autenticado." });
          return;
        }
        if (!file) {
          res
            .status(400)
            .json({ error: "Selecione um arquivo (.txt, .dbf, .zip, .csv ou .xlsx)." });
          return;
        }

        const metaReq = validarMetadadosCatalogo((req.body ?? {}) as Record<string, unknown>);
        await verificarAutorizacaoCatalogo(deps, user, metaReq.estabelecimentoId);

        const db = await deps.getDb();
        if (!db) {
          res.status(500).json({ error: "Banco de dados indisponível." });
          return;
        }

        const resultado = await deps.importarArquivo(db, {
          filePath: file.path,
          nomeArquivoOriginal: file.originalname,
          estabelecimentoId: metaReq.estabelecimentoId,
          fonte: metaReq.fonte,
          uf: metaReq.uf,
          aliquotaIcms: metaReq.aliquotaIcms,
          edicao: metaReq.edicao,
          vigenciaInicio: metaReq.vigenciaInicio,
          vigenciaFim: metaReq.vigenciaFim,
          tipoItemPadrao: metaReq.tipoItemPadrao,
          importadoPorId: user.id,
          importadoPorNome: user.name ?? user.email ?? undefined,
          autorizarGlobalAdmin: metaReq.estabelecimentoId === null && user.role === "admin",
        });

        res.status(200).json(resultado);
      } catch (err) {
        responderErroUpload(res, err, "Erro ao importar arquivo de catálogo.");
      } finally {
        if (file?.path) {
          await fsp.rm(file.path, { force: true }).catch(() => undefined);
        }
      }
    },
  );

  return router;
}

export const catalogoMatMedUploadRouter = criarCatalogoMatMedUploadRouter();

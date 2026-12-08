// Camada unificada de armazenamento S3 nativo (RustFS / AWS S3 SigV4),
// mantendo compatibilidade com localDevStorage e fallback legado Forge.
import fs, { openAsBlob } from "node:fs";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ENV } from "./_core/env";
import {
  forgeProxyConfigurado,
  obterReferenciaLocalDev,
  s3StorageConfigurado,
  salvarObjetoLocalDev,
  storageLocalDevAtivo,
} from "./_core/localDevStorage";

const STORAGE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_RESPONSE_BYTES = 64 * 1024;
type StorageConfig = { baseUrl: string; apiKey: string };

type S3RuntimeCache = {
  signature: string;
  internalClient: S3Client;
  publicClient: S3Client;
  bucket: string;
  ttlSeconds: number;
};

let cachedS3: S3RuntimeCache | null = null;

function getS3Runtime(): S3RuntimeCache {
  const internalEndpoint = ENV.s3Endpoint.trim().replace(/\/+$/, "");
  const publicEndpoint = (ENV.s3PublicEndpoint.trim() || internalEndpoint).replace(/\/+$/, "");
  const region = ENV.s3Region.trim() || "us-east-1";
  const bucket = ENV.s3Bucket.trim();
  const accessKeyId = ENV.s3AccessKeyId.trim();
  const secretAccessKey = ENV.s3SecretAccessKey.trim();
  const ttlSeconds = ENV.s3UrlTtlSeconds;

  if (!internalEndpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "S3 storage credentials missing: set S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY"
    );
  }

  const signature = `${internalEndpoint}|${publicEndpoint}|${region}|${bucket}|${accessKeyId}|${secretAccessKey}|${ttlSeconds}`;
  if (cachedS3 && cachedS3.signature === signature) {
    return cachedS3;
  }

  const credentials = { accessKeyId, secretAccessKey };
  const internalClient = new S3Client({
    endpoint: internalEndpoint,
    region,
    forcePathStyle: true,
    credentials,
  });

  const publicClient =
    publicEndpoint === internalEndpoint
      ? internalClient
      : new S3Client({
          endpoint: publicEndpoint,
          region,
          forcePathStyle: true,
          credentials,
        });

  cachedS3 = { signature, internalClient, publicClient, bucket, ttlSeconds };
  return cachedS3;
}

function getStorageConfig(): StorageConfig {
  const { forgeApiUrl: baseUrl, forgeApiKey: apiKey } = ENV;
  if (!baseUrl || !apiKey) {
    throw new Error(
      "Storage credentials missing: configure S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY"
    );
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), apiKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function endpoint(baseUrl: string, operation: string, key: string): URL {
  const url = new URL(`v1/storage/${operation}`, `${baseUrl}/`);
  url.searchParams.set("path", key);
  return url;
}

function budget(parent?: AbortSignal) {
  const controller = new AbortController();
  const timer = parent
    ? undefined
    : setTimeout(() => controller.abort(new Error("Storage deadline exceeded.")), STORAGE_TIMEOUT_MS);
  timer?.unref();
  return {
    signal: parent ?? controller.signal,
    dispose: () => {
      if (timer) clearTimeout(timer);
    },
  };
}

async function signS3DownloadUrl(key: string): Promise<string> {
  const { publicClient, bucket, ttlSeconds } = getS3Runtime();
  const signed = await getSignedUrl(
    publicClient,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: ttlSeconds }
  );
  const validated = new URL(signed);
  if (!["http:", "https:"].includes(validated.protocol) || validated.username || validated.password) {
    throw new Error("Storage response invalid.");
  }
  return validated.href;
}

async function responseUrl(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Storage request failed (${response.status}).`);
  }
  const reader = response.body.getReader();
  let cancellation: Promise<void> | undefined;
  const cancel = () => (cancellation ??= reader.cancel().catch(() => undefined));
  const abort = () => {
    void cancel();
  };
  signal.addEventListener("abort", abort, { once: true });
  const bytes: Uint8Array[] = [];
  let size = 0;
  try {
    signal.throwIfAborted();
    while (true) {
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("Storage response invalid.");
      bytes.push(next.value);
    }
    const value: unknown = JSON.parse(Buffer.concat(bytes, size).toString("utf8"));
    if (!value || typeof value !== "object" || !("url" in value) || typeof value.url !== "string") {
      throw new Error("Storage response invalid.");
    }
    const url = new URL(value.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("Storage response invalid.");
    }
    return url.href;
  } finally {
    signal.removeEventListener("abort", abort);
    await cancel();
    reader.releaseLock();
  }
}

async function requestUrl(url: URL, init: RequestInit, signal?: AbortSignal): Promise<string> {
  const deadline = budget(signal);
  try {
    deadline.signal.throwIfAborted();
    const response = await fetch(url, { ...init, signal: deadline.signal });
    return await responseUrl(response, deadline.signal);
  } catch {
    throw new Error(deadline.signal.aborted ? "Storage request aborted." : "Storage request failed.");
  } finally {
    deadline.dispose();
  }
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
  signal?: AbortSignal
): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);

  if (s3StorageConfigurado()) {
    const deadline = budget(signal);
    try {
      deadline.signal.throwIfAborted();
      const { internalClient, bucket } = getS3Runtime();
      const body =
        typeof data === "string"
          ? Buffer.from(data, "utf8")
          : Buffer.isBuffer(data)
            ? data
            : Buffer.from(data);
      await internalClient.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ContentLength: body.byteLength,
        }),
        { abortSignal: deadline.signal }
      );
      deadline.signal.throwIfAborted();
      const url = await signS3DownloadUrl(key);
      return { key, url };
    } catch {
      throw new Error(deadline.signal.aborted ? "Storage request aborted." : "Storage request failed.");
    } finally {
      deadline.dispose();
    }
  }

  if (!forgeProxyConfigurado() && storageLocalDevAtivo()) {
    signal?.throwIfAborted();
    return await salvarObjetoLocalDev(key, data);
  }

  const { baseUrl, apiKey } = getStorageConfig();
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });
  const form = new FormData();
  form.append("file", blob, key.split("/").pop() || "file");
  const url = await requestUrl(
    endpoint(baseUrl, "upload", key),
    { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form },
    signal
  );
  return { key, url };
}

export async function storagePutFile(
  relKey: string,
  filePath: string,
  contentType = "application/octet-stream",
  signal?: AbortSignal
): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);

  if (s3StorageConfigurado()) {
    const deadline = budget(signal);
    let stream: fs.ReadStream | undefined;
    try {
      deadline.signal.throwIfAborted();
      const stat = await fs.promises.stat(filePath);
      const { internalClient, bucket } = getS3Runtime();
      stream = fs.createReadStream(filePath);
      await internalClient.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: stream,
          ContentType: contentType,
          ContentLength: stat.size,
        }),
        { abortSignal: deadline.signal }
      );
      deadline.signal.throwIfAborted();
      const url = await signS3DownloadUrl(key);
      return { key, url };
    } catch {
      stream?.destroy();
      throw new Error(deadline.signal.aborted ? "Storage request aborted." : "Storage request failed.");
    } finally {
      deadline.dispose();
    }
  }

  if (!forgeProxyConfigurado() && storageLocalDevAtivo()) {
    signal?.throwIfAborted();
    const bytes = await fs.promises.readFile(filePath);
    return await salvarObjetoLocalDev(key, bytes);
  }

  const deadline = budget(signal);
  try {
    deadline.signal.throwIfAborted();
    const { baseUrl, apiKey } = getStorageConfig();
    const form = new FormData();
    form.append("file", await openAsBlob(filePath, { type: contentType }), key.split("/").pop() || "file");
    const url = await requestUrl(
      endpoint(baseUrl, "upload", key),
      { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form },
      deadline.signal
    );
    return { key, url };
  } finally {
    deadline.dispose();
  }
}

export async function storageGet(
  relKey: string,
  signal?: AbortSignal
): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);

  if (s3StorageConfigurado()) {
    signal?.throwIfAborted();
    const url = await signS3DownloadUrl(key);
    signal?.throwIfAborted();
    return { key, url };
  }

  if (!forgeProxyConfigurado() && storageLocalDevAtivo()) {
    signal?.throwIfAborted();
    return await obterReferenciaLocalDev(key);
  }

  const { baseUrl, apiKey } = getStorageConfig();
  const url = await requestUrl(
    endpoint(baseUrl, "downloadUrl", key),
    { method: "GET", headers: { Authorization: `Bearer ${apiKey}` } },
    signal
  );
  return { key, url };
}

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { ENV } from "./env";

export const LOCAL_DEV_STORAGE_SCHEME = "local-dev://";

export function s3StorageConfigurado(): boolean {
  return Boolean(
    ENV.s3Endpoint.trim() &&
      ENV.s3Bucket.trim() &&
      ENV.s3AccessKeyId.trim() &&
      ENV.s3SecretAccessKey.trim()
  );
}

export function forgeProxyConfigurado(): boolean {
  return Boolean(
    (ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim()) ||
      (process.env.BUILT_IN_FORGE_API_URL?.trim() && process.env.BUILT_IN_FORGE_API_KEY?.trim())
  );
}

export function forgeStorageConfigurado(): boolean {
  return s3StorageConfigurado() || forgeProxyConfigurado();
}

export const storageDuravelConfigurado = forgeStorageConfigurado;

/**
 * Storage local exclusivo para desenvolvimento na máquina do operador quando
 * BUILT_IN_FORGE_API_URL / BUILT_IN_FORGE_API_KEY não estão configuradas.
 * Nunca ativa em produção nem sobrescreve o proxy Forge quando configurado.
 */
export function storageLocalDevAtivo(): boolean {
  if (forgeStorageConfigurado()) return false;
  if (ENV.isProduction || process.env.NODE_ENV !== "development") return false;
  return process.env.RPA_LOCAL_STORAGE?.trim().toLowerCase() === "true";
}

export function obterRaizStorageLocalDev(rootDirOverride?: string): string {
  return path.resolve(rootDirOverride ?? path.join(process.cwd(), ".local_storage"));
}

function normalizarESegurarChave(relKey: string): { key: string; segments: string[] } {
  const cleaned = String(relKey || "").replace(/^\/+/, "");
  if (!cleaned || /[\0\\:]/.test(cleaned)) {
    throw new Error("Chave de storage local inválida.");
  }
  const segments = cleaned.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    throw new Error("Chave de storage local fora do namespace permitido.");
  }
  return { key: segments.join("/"), segments };
}

function garantirCaminhoSeguroSemSymlink(
  rootDir: string,
  segments: string[],
  criarDiretorios: boolean
): string {
  if (criarDiretorios) {
    fs.mkdirSync(rootDir, { recursive: true, mode: 0o700 });
  }
  if (!fs.existsSync(rootDir) || fs.lstatSync(rootDir).isSymbolicLink() || !fs.statSync(rootDir).isDirectory()) {
    throw new Error("Raiz do storage local inválida.");
  }
  const rootReal = fs.realpathSync(rootDir);

  let current = rootDir;
  for (let i = 0; i < segments.length - 1; i++) {
    current = path.join(current, segments[i]);
    if (!fs.existsSync(current)) {
      if (!criarDiretorios) {
        throw new Error("Objeto não encontrado no storage local.");
      }
      fs.mkdirSync(current, { mode: 0o700 });
    }
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("Diretório de storage local inválido.");
    }
  }

  const realParent = fs.realpathSync(current);
  if (realParent !== rootReal && !realParent.startsWith(rootReal + path.sep)) {
    throw new Error("Storage local escapou do diretório autorizado.");
  }

  const filePath = path.join(current, segments[segments.length - 1]);
  const rel = path.relative(rootDir, filePath);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Caminho de storage local inválido.");
  }

  if (fs.existsSync(filePath)) {
    const fileStat = fs.lstatSync(filePath);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error("Objeto de storage local inválido.");
    }
    const realFile = fs.realpathSync(filePath);
    if (!realFile.startsWith(rootReal + path.sep)) {
      throw new Error("Objeto de storage local fora da raiz autorizada.");
    }
  }

  return filePath;
}

export async function salvarObjetoLocalDev(
  relKey: string,
  data: Buffer | Uint8Array | string,
  rootDirOverride?: string
): Promise<{ key: string; url: string }> {
  const { key, segments } = normalizarESegurarChave(relKey);
  const rootDir = obterRaizStorageLocalDev(rootDirOverride);
  const filePath = garantirCaminhoSeguroSemSymlink(rootDir, segments, true);
  const buffer = Buffer.isBuffer(data)
    ? data
    : data instanceof Uint8Array
      ? Buffer.from(data)
      : Buffer.from(String(data), "utf8");

  const tempPath = `${filePath}.tmp-${randomUUID()}`;
  try {
    await fs.promises.writeFile(tempPath, buffer, { mode: 0o600 });
    await fs.promises.rename(tempPath, filePath);
  } catch (error) {
    await fs.promises.unlink(tempPath).catch(() => undefined);
    throw error;
  }

  return { key, url: `${LOCAL_DEV_STORAGE_SCHEME}${key}` };
}

export async function obterReferenciaLocalDev(
  relKey: string,
  rootDirOverride?: string
): Promise<{ key: string; url: string }> {
  const { key, segments } = normalizarESegurarChave(relKey);
  const rootDir = obterRaizStorageLocalDev(rootDirOverride);
  const filePath = garantirCaminhoSeguroSemSymlink(rootDir, segments, false);
  if (!fs.existsSync(filePath)) {
    throw new Error("Objeto não encontrado no storage local.");
  }
  return { key, url: `${LOCAL_DEV_STORAGE_SCHEME}${key}` };
}

export async function lerBufferLocalDev(
  relKey: string,
  rootDirOverride?: string
): Promise<Buffer> {
  const { segments } = normalizarESegurarChave(relKey);
  const rootDir = obterRaizStorageLocalDev(rootDirOverride);
  const filePath = garantirCaminhoSeguroSemSymlink(rootDir, segments, false);
  if (!fs.existsSync(filePath)) {
    throw new Error("Objeto não encontrado no storage local.");
  }
  return fs.promises.readFile(filePath);
}

export const CATALOGO_UPLOAD_BASE_PATH = "/api/catalogo-matmed/upload";
export const CATALOGO_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB (bem abaixo do limite de 32 MB do Cloud Run)
export const CATALOGO_UPLOAD_DIRECT_MAX_BYTES = 4 * 1024 * 1024;
export const CATALOGO_UPLOAD_MAX_FILE_BYTES = 250 * 1024 * 1024; // 250 MiB (cobre DBF completo da Simpro)

export type CatalogoUploadFonte = "brasindice" | "simpro" | "tnumm";
export type CatalogoUploadTipoItem = "medicamento" | "material" | "dieta" | "gas" | "outros";

export interface CatalogoUploadIniciarRequest {
  fonte: CatalogoUploadFonte;
  edicao: string;
  vigenciaInicio: string;
  vigenciaFim?: string | null;
  estabelecimentoId?: number | null;
  uf?: string | null;
  aliquotaIcms?: string | number | null;
  tipoItemPadrao?: CatalogoUploadTipoItem;
  nomeArquivo: string;
  tamanhoBytes: number;
}

export interface CatalogoUploadIniciarResponse {
  sessionId: string;
  chunkSize: number;
  totalChunks: number;
  maxFileBytes: number;
}

export interface CatalogoUploadBlocoResponse {
  ok: true;
  index: number;
  byteLength: number;
  sha256: string;
}

export interface CatalogoUploadParteConfirmada {
  index: number;
  sha256: string;
}

export interface CatalogoUploadFinalizarRequest {
  parts: CatalogoUploadParteConfirmada[];
}

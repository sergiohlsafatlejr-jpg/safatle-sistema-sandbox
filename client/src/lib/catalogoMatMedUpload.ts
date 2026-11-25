import {
  CATALOGO_UPLOAD_BASE_PATH,
  CATALOGO_UPLOAD_CHUNK_BYTES,
  CATALOGO_UPLOAD_DIRECT_MAX_BYTES,
  CATALOGO_UPLOAD_MAX_FILE_BYTES,
  type CatalogoUploadFonte,
  type CatalogoUploadIniciarResponse,
  type CatalogoUploadParteConfirmada,
  type CatalogoUploadTipoItem,
} from "@shared/catalogoMatMedUploadProtocol";

export interface CatalogoUploadProgresso {
  fase: "enviando" | "processando";
  blocoAtual: number;
  totalBlocos: number;
  bytesEnviados: number;
  totalBytes: number;
  percentual: number;
}

export interface EnviarCatalogoMatMedParams {
  file: File;
  fonte: CatalogoUploadFonte;
  edicao: string;
  vigenciaInicio: string;
  vigenciaFim?: string;
  tipoItemPadrao: CatalogoUploadTipoItem;
  estabelecimentoId: number | null;
  uf: string;
  aliquotaIcms?: string;
  onProgress?: (progresso: CatalogoUploadProgresso) => void;
  transport?: typeof fetch;
}

async function calcularSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function extrairMensagemErro(resp: Response, fallback: string): Promise<string> {
  const json = await resp.json().catch(() => null);
  if (json && typeof json === "object" && "error" in json && typeof (json as any).error === "string") {
    return (json as any).error;
  }
  if (resp.status === 413) {
    return "Arquivo ou bloco excedeu o limite de tamanho aceito pelo servidor (HTTP 413).";
  }
  if (resp.status === 401) {
    return "Sessão expirada. Faça login novamente para importar o catálogo.";
  }
  if (resp.status === 504 || resp.status === 408) {
    return "Tempo limite excedido ao processar o catálogo. Verifique se a edição já foi gravada antes de tentar novamente.";
  }
  return `${fallback} (HTTP ${resp.status})`;
}

export async function enviarArquivoCatalogoMatMed<T = any>(
  params: EnviarCatalogoMatMedParams,
): Promise<T> {
  const { file } = params;
  const transport = params.transport ?? fetch;

  if (!file || file.size <= 0) {
    throw new Error("O arquivo selecionado está vazio.");
  }
  if (file.size > CATALOGO_UPLOAD_MAX_FILE_BYTES) {
    throw new Error(
      `O arquivo (${(file.size / (1024 * 1024)).toFixed(1)} MB) excede o limite máximo de 250 MB.`,
    );
  }

  // Arquivos pequenos (<= 4 MiB): envio direto multipart em 1 requisição
  if (file.size <= CATALOGO_UPLOAD_DIRECT_MAX_BYTES) {
    params.onProgress?.({
      fase: "processando",
      blocoAtual: 1,
      totalBlocos: 1,
      bytesEnviados: file.size,
      totalBytes: file.size,
      percentual: 100,
    });

    const formData = new FormData();
    formData.append("file", file);
    formData.append("fonte", params.fonte);
    formData.append("edicao", params.edicao.trim());
    formData.append("vigenciaInicio", params.vigenciaInicio);
    if (params.vigenciaFim) formData.append("vigenciaFim", params.vigenciaFim);
    formData.append("tipoItemPadrao", params.tipoItemPadrao);
    if (params.estabelecimentoId !== null) {
      formData.append("estabelecimentoId", String(params.estabelecimentoId));
    }
    formData.append("uf", params.uf);
    if (params.aliquotaIcms?.trim()) {
      formData.append("aliquotaIcms", params.aliquotaIcms.trim().replace(",", "."));
    }

    const resp = await transport(CATALOGO_UPLOAD_BASE_PATH, {
      method: "POST",
      body: formData,
      credentials: "include",
    });
    if (!resp.ok) {
      throw new Error(await extrairMensagemErro(resp, "Falha na importação"));
    }
    return (await resp.json()) as T;
  }

  // Arquivos grandes (> 4 MiB, ex.: Simpro .DBF/.ZIP): envio em blocos de 4 MiB (evita HTTP 413 do Cloud Run)
  const respIniciar = await transport(`${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      fonte: params.fonte,
      edicao: params.edicao.trim(),
      vigenciaInicio: params.vigenciaInicio,
      vigenciaFim: params.vigenciaFim || null,
      tipoItemPadrao: params.tipoItemPadrao,
      estabelecimentoId: params.estabelecimentoId,
      uf: params.uf,
      aliquotaIcms: params.aliquotaIcms?.trim()
        ? params.aliquotaIcms.trim().replace(",", ".")
        : null,
      nomeArquivo: file.name,
      tamanhoBytes: file.size,
    }),
  });
  if (!respIniciar.ok) {
    throw new Error(await extrairMensagemErro(respIniciar, "Falha ao iniciar envio em blocos"));
  }

  const sessao = (await respIniciar.json()) as CatalogoUploadIniciarResponse;
  const chunkSize = sessao.chunkSize || CATALOGO_UPLOAD_CHUNK_BYTES;
  const totalChunks = sessao.totalChunks || Math.ceil(file.size / chunkSize);
  const parts: CatalogoUploadParteConfirmada[] = [];

  for (let index = 0; index < totalChunks; index++) {
    const start = index * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    const arrayBuffer = await slice.arrayBuffer();
    const sha256 = await calcularSha256Hex(arrayBuffer);

    let enviado = false;
    let ultimoErro: Error | null = null;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const respBloco = await transport(
          `${CATALOGO_UPLOAD_BASE_PATH}/${sessao.sessionId}/blocos/${index}`,
          {
            method: "PUT",
            headers: {
              "content-type": "application/octet-stream",
              "x-chunk-sha256": sha256,
            },
            credentials: "include",
            body: slice,
          },
        );
        if (!respBloco.ok) {
          const msg = await extrairMensagemErro(
            respBloco,
            `Falha ao enviar bloco ${index + 1}/${totalChunks}`,
          );
          // Erros 4xx não são transientes — falha imediatamente
          if (respBloco.status >= 400 && respBloco.status < 500 && respBloco.status !== 408) {
            throw new Error(msg);
          }
          ultimoErro = new Error(msg);
          continue;
        }
        enviado = true;
        break;
      } catch (err) {
        ultimoErro = err instanceof Error ? err : new Error("Falha de rede ao enviar bloco.");
        if (tentativa === 2) throw ultimoErro;
      }
    }

    if (!enviado) {
      throw ultimoErro ?? new Error(`Não foi possível enviar o bloco ${index + 1}/${totalChunks}.`);
    }

    parts.push({ index, sha256 });
    params.onProgress?.({
      fase: "enviando",
      blocoAtual: index + 1,
      totalBlocos: totalChunks,
      bytesEnviados: end,
      totalBytes: file.size,
      percentual: Math.round((end / file.size) * 100),
    });
  }

  params.onProgress?.({
    fase: "processando",
    blocoAtual: totalChunks,
    totalBlocos: totalChunks,
    bytesEnviados: file.size,
    totalBytes: file.size,
    percentual: 100,
  });

  const respFinalizar = await transport(
    `${CATALOGO_UPLOAD_BASE_PATH}/${sessao.sessionId}/finalizar`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ parts }),
    },
  );
  if (!respFinalizar.ok) {
    throw new Error(await extrairMensagemErro(respFinalizar, "Falha ao processar arquivo enviado"));
  }
  return (await respFinalizar.json()) as T;
}

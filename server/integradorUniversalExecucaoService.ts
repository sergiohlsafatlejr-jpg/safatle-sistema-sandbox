import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getRawPool } from "./db";
import {
  createHeartbeatJob,
  deleteHeartbeatJob,
  updateHeartbeatJob,
} from "./_core/heartbeat";
import {
  executarQueryUniversal,
  extrairParametrosNomeados,
} from "./integradorUniversalConnector";
import {
  atualizarDescritorAgendamentoQuery,
  listarQueriesUniversal,
  obterQueryUniversalPorId,
  resolverConfigConexaoUniversal,
} from "./integradorUniversalStore";
import {
  UNIVERSAL_BI_TABLE_PREFIX,
  montarCronUtcUniversal,
  type UniversalFrequencia,
  type UniversalQueryPublica,
} from "../shared/integradorUniversal";

type SqlRow = RowDataPacket & Record<string, unknown>;

const BUSCA_CONTA_CACHE_TTL_MS = 60_000;
const BUSCA_CONTA_MAX_ROWS = 2000;
const BUSCA_CONTA_TIMEOUT_MS = 10_000;
const BATCH_MAX_ROWS = 100_000;
const BATCH_TIMEOUT_MS = 120_000;
const CHUNK_SIZE = 500;

type CacheEntry = {
  expiraEm: number;
  valor: {
    queryId: number;
    queryNome: string;
    conexaoNome: string;
    colunas: string[];
    linhas: Array<Record<string, unknown>>;
    totalLido: number;
    truncado: boolean;
    duracaoMs: number;
    consultadoEm: string;
  };
};

const buscaContaCache = new Map<string, CacheEntry>();

function limparCacheExpirado() {
  const agora = Date.now();
  for (const [k, v] of Array.from(buscaContaCache.entries())) {
    if (v.expiraEm <= agora) buscaContaCache.delete(k);
  }
}

async function requirePool() {
  const pool = await getRawPool();
  if (!pool) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Banco de dados do Portal indisponível.",
    });
  }
  return pool;
}

function normalizarDataBanco(valor: unknown): string | null {
  if (valor === null || valor === undefined || valor === "") return null;
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    return valor.toISOString().slice(0, 19).replace("T", " ");
  }
  const str = String(valor).trim();
  if (!str) return null;
  // ISO ou YYYY-MM-DD HH:mm:ss
  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}))?/.exec(str);
  if (isoMatch) {
    return `${isoMatch[1]} ${isoMatch[2] ?? "00:00:00"}`;
  }
  // DD/MM/YYYY
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}:\d{2}(?::\d{2})?))?/.exec(str);
  if (brMatch) {
    const hora = brMatch[4]
      ? brMatch[4].length === 5
        ? `${brMatch[4]}:00`
        : brMatch[4]
      : "00:00:00";
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]} ${hora}`;
  }
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 19).replace("T", " ");
  }
  return null;
}

function truncStr(valor: unknown, maxLen: number): string | null {
  if (valor === null || valor === undefined) return null;
  const s = String(valor).trim();
  if (!s) return null;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizarValorNumerico(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === "") return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  const str = String(valor).trim().replace(/\./g, "").replace(",", ".");
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function resolverCampoMapeado(
  row: Record<string, unknown>,
  mapeamento: Record<string, string>,
  campoDestino: string,
  aliasesFallback: string[] = []
): unknown {
  // 1. Procura no mapeamento explícito (origem -> destino)
  for (const [colOrigem, colDestino] of Object.entries(mapeamento)) {
    if (colDestino === campoDestino) {
      if (colOrigem in row) return row[colOrigem];
      const lower = colOrigem.toLowerCase();
      for (const k of Object.keys(row)) {
        if (k.toLowerCase() === lower) return row[k];
      }
    }
  }
  // 2. Fallback por nome direto ou alias conhecido
  const candidatos = [campoDestino, ...aliasesFallback];
  for (const cand of candidatos) {
    if (cand in row) return row[cand];
    const lower = cand.toLowerCase();
    for (const k of Object.keys(row)) {
      if (k.toLowerCase() === lower) return row[k];
    }
  }
  return null;
}

export async function testarQueryPreviewUniversal(input: {
  estabelecimentoId: number;
  conexaoId: number;
  querySql: string;
  parametrosTeste?: Record<string, string>;
}): Promise<{
  colunas: string[];
  linhas: Array<Record<string, unknown>>;
  totalLido: number;
  truncado: boolean;
  duracaoMs: number;
  parametrosDetectados: string[];
}> {
  const conexao = await resolverConfigConexaoUniversal(
    input.conexaoId,
    input.estabelecimentoId
  );
  const parametrosDetectados = extrairParametrosNomeados(input.querySql);
  const paramsMap: Record<string, unknown> = {
    estabelecimento_id: String(input.estabelecimentoId),
    ...(input.parametrosTeste ?? {}),
  };
  for (const p of parametrosDetectados) {
    if (!(p in paramsMap) || paramsMap[p] === undefined || paramsMap[p] === "") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Informe um valor de teste para o parâmetro :${p}.`,
      });
    }
  }

  try {
    const res = await executarQueryUniversal(
      conexao.config,
      input.querySql,
      paramsMap,
      {
        maxRows: 10,
        timeoutMs: 10_000,
        aplicarWrapperLimit: true,
      }
    );
    return {
      ...res,
      parametrosDetectados,
    };
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        error instanceof Error
          ? error.message
          : "Falha ao executar prévia da consulta na origem.",
    });
  }
}

/**
 * FASE 2 — Busca de Conta Direto (sob demanda / tempo real com cache curto).
 */
export async function buscarContaDiretoUniversal(input: {
  estabelecimentoId: number;
  queryId?: number;
  termo: string;
  forcarAtualizacao?: boolean;
}) {
  limparCacheExpirado();
  const termo = input.termo.trim();
  if (!termo) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Informe o número da conta, atendimento ou guia para consultar.",
    });
  }

  let query: UniversalQueryPublica;
  if (input.queryId) {
    query = await obterQueryUniversalPorId(input.queryId, input.estabelecimentoId);
    if (query.tipoUso !== "busca_conta_direto") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "A query selecionada não é do tipo Busca de Conta Direto.",
      });
    }
  } else {
    const todas = await listarQueriesUniversal(input.estabelecimentoId);
    const candidatas = todas.filter(
      q => q.tipoUso === "busca_conta_direto" && q.ativo
    );
    if (candidatas.length === 0) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "Nenhuma query ativa de Busca de Conta Direto cadastrada para este estabelecimento.",
      });
    }
    query = candidatas[0];
  }

  const cacheKey = `${input.estabelecimentoId}:${query.id}:${termo}`;
  if (!input.forcarAtualizacao) {
    const cached = buscaContaCache.get(cacheKey);
    if (cached && cached.expiraEm > Date.now()) {
      return { ...cached.valor, emCache: true };
    }
  }

  const conexao = await resolverConfigConexaoUniversal(
    query.conexaoId,
    input.estabelecimentoId
  );

  const paramsDetectados = extrairParametrosNomeados(query.querySql);
  const paramsMap: Record<string, unknown> = {
    estabelecimento_id: String(input.estabelecimentoId),
    numero_conta: termo,
    numero_atendimento: termo,
    numero_guia: termo,
    termo,
  };
  for (const p of paramsDetectados) {
    if (!(p in paramsMap)) paramsMap[p] = termo;
  }

  try {
    const res = await executarQueryUniversal(
      conexao.config,
      query.querySql,
      paramsMap,
      {
        maxRows: BUSCA_CONTA_MAX_ROWS,
        timeoutMs: BUSCA_CONTA_TIMEOUT_MS,
        aplicarWrapperLimit: true,
      }
    );

    const payload = {
      queryId: query.id,
      queryNome: query.nome,
      conexaoNome: conexao.nome,
      colunas: res.colunas,
      linhas: res.linhas,
      totalLido: res.totalLido,
      truncado: res.truncado,
      duracaoMs: res.duracaoMs,
      consultadoEm: new Date().toISOString(),
    };

    buscaContaCache.set(cacheKey, {
      expiraEm: Date.now() + BUSCA_CONTA_CACHE_TTL_MS,
      valor: payload,
    });

    return { ...payload, emCache: false };
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        error instanceof Error
          ? error.message
          : "Falha ao consultar a conta no banco do hospital.",
    });
  }
}

async function registrarLogExecucaoInicio(mapeamentoId: number): Promise<number> {
  const pool = await requirePool();
  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO integracao_sincronizacoes
      (mapeamentoId, status, registrosLidos, registrosInseridos, registrosAtualizados, registrosErro, iniciadoEm)
     VALUES (?, 'executando', 0, 0, 0, 0, NOW())`,
    [mapeamentoId]
  );
  return res.insertId;
}

async function finalizarLogExecucao(params: {
  logId: number;
  mapeamentoId: number;
  status: "sucesso" | "erro";
  lidos: number;
  inseridos: number;
  atualizados: number;
  erros: number;
  duracaoMs: number;
  erroMensagem?: string | null;
}) {
  const pool = await requirePool();
  await pool.execute(
    `UPDATE integracao_sincronizacoes
     SET status = ?, registrosLidos = ?, registrosInseridos = ?,
         registrosAtualizados = ?, registrosErro = ?, erroMensagem = ?,
         finalizadoEm = NOW(), duracaoMs = ?
     WHERE id = ?`,
    [
      params.status,
      params.lidos,
      params.inseridos,
      params.atualizados,
      params.erros,
      params.erroMensagem ? params.erroMensagem.slice(0, 1000) : null,
      params.duracaoMs,
      params.logId,
    ]
  );
  if (params.status === "sucesso") {
    await pool.execute(
      `UPDATE integracao_mapeamentos
       SET ultimaSincronizacao = NOW(),
           totalRegistrosImportados = ?
       WHERE id = ?`,
      [params.lidos, params.mapeamentoId]
    );
  }
}

/**
 * FASE 3 — Motor Batch Paginado para Atendimentos Hospitalares sem Faturar.
 * Promove com segurança para `atendimentos_unificados` preservando anotações/notificações.
 */
async function executarAtendimentosSemFaturar(
  query: UniversalQueryPublica,
  options: { apenasPrevia?: boolean; aprovarReducao?: boolean }
) {
  const inicio = Date.now();
  const conexao = await resolverConfigConexaoUniversal(
    query.conexaoId,
    query.estabelecimentoId
  );

  const paramsMap: Record<string, unknown> = {
    estabelecimento_id: String(query.estabelecimentoId),
  };
  const extraido = await executarQueryUniversal(
    conexao.config,
    query.querySql,
    paramsMap,
    {
      maxRows: BATCH_MAX_ROWS,
      timeoutMs: BATCH_TIMEOUT_MS,
      aplicarWrapperLimit: false,
    }
  );

  const origemSistema = (query.origemSistema || "UNIVERSAL").toUpperCase().slice(0, 40);
  const validos = new Map<
    string,
    {
      origemId: string;
      numero_atendimento: string;
      paciente: string;
      convenio: string;
      data_entrada: string;
      data_saida: string | null;
      tipo_atendimento: string | null;
      descricao_atendimento: string | null;
      codigo_saida: string | null;
      caracter_atendimento: string | null;
      codigo_servico: string | null;
      codigo_procedimento: string | null;
      destino_conta: string | null;
      valorConta: number | null;
      etapaConta: string | null;
      setorEtapa: string | null;
      medicoResp: string | null;
      crm: string | null;
      protTasy: string | null;
    }
  >();

  let invalidos = 0;

  for (const row of extraido.linhas) {
    const numAtendRaw = resolverCampoMapeado(
      row,
      query.mapeamentoColunas,
      "numero_atendimento",
      ["numatend", "nr_atendimento", "atendimento"]
    );
    const pacienteRaw = resolverCampoMapeado(
      row,
      query.mapeamentoColunas,
      "paciente",
      ["nomepac", "nm_paciente", "nome_paciente"]
    );
    const convenioRaw = resolverCampoMapeado(
      row,
      query.mapeamentoColunas,
      "convenio",
      ["nomeplaco", "nomeconv", "ds_convenio", "nome_convenio"]
    );
    const dataEntradaRaw = resolverCampoMapeado(
      row,
      query.mapeamentoColunas,
      "data_entrada",
      ["datatend", "dt_entrada", "data_admissao"]
    );

    const origemId = truncStr(numAtendRaw, 100);
    const paciente = truncStr(pacienteRaw, 255);
    const convenio = truncStr(convenioRaw, 255);
    const dataEntrada = normalizarDataBanco(dataEntradaRaw);

    if (!origemId || !paciente || !convenio || !dataEntrada) {
      invalidos++;
      continue;
    }

    validos.set(origemId, {
      origemId,
      numero_atendimento: origemId,
      paciente,
      convenio,
      data_entrada: dataEntrada,
      data_saida: normalizarDataBanco(
        resolverCampoMapeado(row, query.mapeamentoColunas, "data_saida", [
          "datasai",
          "dt_alta",
          "data_alta",
        ])
      ),
      tipo_atendimento: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "tipo_atendimento", [
          "tipoatend",
          "ie_tipo_atendimento",
        ]),
        50
      ),
      descricao_atendimento: truncStr(
        resolverCampoMapeado(
          row,
          query.mapeamentoColunas,
          "descricao_atendimento",
          ["tipoatendimentodescricao", "ds_tipo_atendimento"]
        ),
        255
      ),
      codigo_saida: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "codigo_saida", [
          "codtipsai",
        ]),
        50
      ),
      caracter_atendimento: truncStr(
        resolverCampoMapeado(
          row,
          query.mapeamentoColunas,
          "caracter_atendimento",
          ["carater"]
        ),
        50
      ),
      codigo_servico: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "codigo_servico", [
          "codserv",
        ]),
        100
      ),
      codigo_procedimento: truncStr(
        resolverCampoMapeado(
          row,
          query.mapeamentoColunas,
          "codigo_procedimento",
          ["procprin"]
        ),
        500
      ),
      destino_conta: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "destino_conta", [
          "codcc_destino",
          "centro_custo",
        ]),
        100
      ),
      valorConta: normalizarValorNumerico(
        resolverCampoMapeado(row, query.mapeamentoColunas, "valor_conta", [
          "valorconta",
          "vl_conta",
        ])
      ),
      etapaConta: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "etapa_conta", [
          "etapaconta",
        ]),
        100
      ),
      setorEtapa: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "setor_etapa", [
          "setoretapa",
        ]),
        100
      ),
      medicoResp: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "medico_resp", [
          "medicoresp",
        ]),
        255
      ),
      crm: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "crm", []),
        50
      ),
      protTasy: truncStr(
        resolverCampoMapeado(row, query.mapeamentoColunas, "protocolo", [
          "prottasy",
        ]),
        100
      ),
    });
  }

  const pool = await requirePool();
  const [existentesRows] = await pool.execute<SqlRow[]>(
    `SELECT id, origemId, ativoNaFonte
     FROM atendimentos_unificados
     WHERE estabelecimentoId = ? AND origemSistema = ?`,
    [query.estabelecimentoId, origemSistema]
  );

  const existentesMap = new Map<string, { id: number; ativo: number }>();
  let ativosAtuais = 0;
  for (const r of existentesRows) {
    const key = String(r.origemId ?? "");
    const ativo = Number(r.ativoNaFonte ?? 1);
    existentesMap.set(key, { id: Number(r.id), ativo });
    if (ativo === 1) ativosAtuais++;
  }

  let aInserir = 0;
  let aAtualizar = 0;
  let aInativar = 0;
  for (const key of Array.from(validos.keys())) {
    if (existentesMap.has(key)) aAtualizar++;
    else aInserir++;
  }
  const ausentesIds: number[] = [];
  if (query.modoCarga === "snapshot" && query.inativarAusentes) {
    for (const [key, info] of Array.from(existentesMap.entries())) {
      if (info.ativo === 1 && !validos.has(key)) {
        aInativar++;
        ausentesIds.push(info.id);
      }
    }
  }

  const quedaPercentual =
    ativosAtuais > 0 ? Math.round((aInativar / ativosAtuais) * 100) : 0;
  const bloqueioReducao =
    query.modoCarga === "snapshot" &&
    query.inativarAusentes &&
    ativosAtuais >= 20 &&
    quedaPercentual > query.limiteQuedaPercentual &&
    !options.aprovarReducao;

  if (options.apenasPrevia) {
    return {
      apenasPrevia: true,
      lidos: extraido.totalLido,
      validos: validos.size,
      invalidos,
      inseridos: aInserir,
      atualizados: aAtualizar,
      inativados: aInativar,
      bloqueioReducao,
      quedaPercentual,
      duracaoMs: Date.now() - inicio,
    };
  }

  if (validos.size === 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Nenhum registro válido encontrado na consulta; publicação cancelada para proteger os dados atuais.",
    });
  }

  if (bloqueioReducao) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Redução anômala detectada (${quedaPercentual}% dos atendimentos ativos seriam inativados, acima do limite de ${query.limiteQuedaPercentual}%). Revise a query ou aprove explicitamente a redução.`,
    });
  }

  const logId = await registrarLogExecucaoInicio(query.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const lista = Array.from(validos.values());
    for (let i = 0; i < lista.length; i += CHUNK_SIZE) {
      const chunk = lista.slice(i, i + CHUNK_SIZE);
      for (const item of chunk) {
        const existing = existentesMap.get(item.origemId);
        if (existing) {
          await conn.execute(
            `UPDATE atendimentos_unificados
             SET numero_atendimento = ?, paciente = ?, convenio = ?,
                 data_entrada = ?, data_saida = ?, tipo_atendimento = ?,
                 descricao_atendimento = ?, codigo_saida = ?, caracter_atendimento = ?,
                 codigo_servico = ?, codigo_procedimento = ?, destino_conta = ?,
                 valorConta = COALESCE(?, valorConta),
                 etapaConta = COALESCE(?, etapaConta),
                 setorEtapa = COALESCE(?, setorEtapa),
                 medicoResp = COALESCE(?, medicoResp),
                 crm = COALESCE(?, crm),
                 protTasy = COALESCE(?, protTasy),
                 ativoNaFonte = 1,
                 atualizadoEm = NOW()
             WHERE id = ? AND estabelecimentoId = ?`,
            [
              item.numero_atendimento,
              item.paciente,
              item.convenio,
              item.data_entrada,
              item.data_saida,
              item.tipo_atendimento,
              item.descricao_atendimento,
              item.codigo_saida,
              item.caracter_atendimento,
              item.codigo_servico,
              item.codigo_procedimento,
              item.destino_conta,
              item.valorConta,
              item.etapaConta,
              item.setorEtapa,
              item.medicoResp,
              item.crm,
              item.protTasy,
              existing.id,
              query.estabelecimentoId,
            ]
          );
        } else {
          await conn.execute(
            `INSERT INTO atendimentos_unificados
              (estabelecimentoId, origemSistema, origemId, numero_atendimento,
               paciente, convenio, data_entrada, data_saida, tipo_atendimento,
               descricao_atendimento, codigo_saida, caracter_atendimento,
               codigo_servico, codigo_procedimento, destino_conta,
               valorConta, etapaConta, setorEtapa, medicoResp, crm, protTasy,
               ativoNaFonte, criadoEm, atualizadoEm)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NOW(), NOW())`,
            [
              query.estabelecimentoId,
              origemSistema,
              item.origemId,
              item.numero_atendimento,
              item.paciente,
              item.convenio,
              item.data_entrada,
              item.data_saida,
              item.tipo_atendimento,
              item.descricao_atendimento,
              item.codigo_saida,
              item.caracter_atendimento,
              item.codigo_servico,
              item.codigo_procedimento,
              item.destino_conta,
              item.valorConta,
              item.etapaConta,
              item.setorEtapa,
              item.medicoResp,
              item.crm,
              item.protTasy,
            ]
          );
        }
      }
    }

    if (ausentesIds.length > 0) {
      for (let i = 0; i < ausentesIds.length; i += CHUNK_SIZE) {
        const idsChunk = ausentesIds.slice(i, i + CHUNK_SIZE);
        const placeholders = idsChunk.map(() => "?").join(",");
        await conn.execute(
          `UPDATE atendimentos_unificados
           SET ativoNaFonte = 0, atualizadoEm = NOW()
           WHERE estabelecimentoId = ? AND id IN (${placeholders})`,
          [query.estabelecimentoId, ...idsChunk]
        );
      }
    }

    await conn.commit();
    const duracaoMs = Date.now() - inicio;
    await finalizarLogExecucao({
      logId,
      mapeamentoId: query.id,
      status: "sucesso",
      lidos: extraido.totalLido,
      inseridos: aInserir,
      atualizados: aAtualizar,
      erros: invalidos,
      duracaoMs,
    });

    return {
      apenasPrevia: false,
      lidos: extraido.totalLido,
      validos: validos.size,
      invalidos,
      inseridos: aInserir,
      atualizados: aAtualizar,
      inativados: aInativar,
      bloqueioReducao: false,
      quedaPercentual,
      duracaoMs,
    };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    const duracaoMs = Date.now() - inicio;
    await finalizarLogExecucao({
      logId,
      mapeamentoId: query.id,
      status: "erro",
      lidos: extraido.totalLido,
      inseridos: 0,
      atualizados: 0,
      erros: invalidos,
      duracaoMs,
      erroMensagem: error instanceof Error ? error.message : "Erro ao publicar atendimentos.",
    });
    throw error;
  } finally {
    conn.release();
  }
}

function sanitizarColunaSql(nome: string, index: number): string {
  const clean = nome
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 50);
  if (!clean || /^_/.test(clean) || /^\d/.test(clean)) {
    return `col_${index + 1}`;
  }
  if (["id", "estabelecimento_id", "_integrador_chave", "_atualizado_em"].includes(clean)) {
    return `src_${clean}`;
  }
  return clean;
}

function inferirTipoColunaMysql(
  linhas: Array<Record<string, unknown>>,
  colOriginal: string
): string {
  let viuNumero = false;
  let viuDecimal = false;
  let viuData = false;
  let maxLen = 0;

  for (const row of linhas.slice(0, 200)) {
    const val = row[colOriginal];
    if (val === null || val === undefined || val === "") continue;
    if (val instanceof Date) {
      viuData = true;
      continue;
    }
    if (typeof val === "number") {
      viuNumero = true;
      if (!Number.isInteger(val)) viuDecimal = true;
      continue;
    }
    const str = String(val);
    maxLen = Math.max(maxLen, str.length);
  }

  if (viuData && !viuNumero && maxLen === 0) return "DATETIME NULL";
  if (viuNumero && maxLen === 0) {
    return viuDecimal ? "DECIMAL(18,4) NULL" : "BIGINT NULL";
  }
  if (maxLen > 255) return "TEXT NULL";
  return "VARCHAR(255) NULL";
}

function validarNomeTabelaBiSeguro(nomeTabela: string, estabelecimentoId: number): void {
  const esperadoPrefixo = `${UNIVERSAL_BI_TABLE_PREFIX}${estabelecimentoId}_`;
  if (
    !nomeTabela.startsWith(esperadoPrefixo) ||
    !/^[a-z0-9_]{8,64}$/.test(nomeTabela)
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Nome de tabela BI gerenciada inválido.",
    });
  }
}

/**
 * FASE 4 — Datasets de BI Gerenciados (tabela física `integ_bi_<estab>_<slug>`).
 */
async function executarDatasetBi(
  query: UniversalQueryPublica,
  options: { apenasPrevia?: boolean }
) {
  const inicio = Date.now();
  const nomeTabela = query.tabelaBiFisica;
  if (!nomeTabela) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Query de BI sem nome de dataset configurado.",
    });
  }
  validarNomeTabelaBiSeguro(nomeTabela, query.estabelecimentoId);

  const conexao = await resolverConfigConexaoUniversal(
    query.conexaoId,
    query.estabelecimentoId
  );

  const extraido = await executarQueryUniversal(
    conexao.config,
    query.querySql,
    { estabelecimento_id: String(query.estabelecimentoId) },
    {
      maxRows: BATCH_MAX_ROWS,
      timeoutMs: BATCH_TIMEOUT_MS,
      aplicarWrapperLimit: false,
    }
  );

  if (options.apenasPrevia) {
    return {
      apenasPrevia: true,
      lidos: extraido.totalLido,
      validos: extraido.totalLido,
      invalidos: 0,
      inseridos: extraido.totalLido,
      atualizados: 0,
      inativados: 0,
      bloqueioReducao: false,
      quedaPercentual: 0,
      duracaoMs: Date.now() - inicio,
      tabelaBiFisica: nomeTabela,
    };
  }

  const logId = await registrarLogExecucaoInicio(query.id);
  const pool = await requirePool();
  const conn = await pool.getConnection();

  try {
    const colunasOriginais = extraido.colunas;
    if (colunasOriginais.length === 0) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "A query de BI não retornou colunas/registros.",
      });
    }

    const colDefs = colunasOriginais.map((orig, idx) => ({
      orig,
      sqlName: sanitizarColunaSql(orig, idx),
      sqlType: inferirTipoColunaMysql(extraido.linhas, orig),
    }));

    // Garante existência da tabela física com collation utf8mb4_bin (MySQL 8.0)
    const colsCreateSql = colDefs
      .map(c => `\`${c.sqlName}\` ${c.sqlType}`)
      .join(",\n  ");
    await conn.query(
      `CREATE TABLE IF NOT EXISTS \`${nomeTabela}\` (
  \`id\` BIGINT AUTO_INCREMENT PRIMARY KEY,
  \`estabelecimento_id\` INT NOT NULL,
  \`_integrador_chave\` VARCHAR(128) NOT NULL,
  \`_atualizado_em\` DATETIME NOT NULL,
  ${colsCreateSql},
  UNIQUE KEY \`uq_bi_estab_chave\` (\`estabelecimento_id\`, \`_integrador_chave\`),
  INDEX \`idx_bi_estab\` (\`estabelecimento_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`
    );

    // Garante que colunas novas da query sejam adicionadas se evoluir
    const [existingColsRows] = await conn.execute<SqlRow[]>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [nomeTabela]
    );
    const existingCols = new Set(
      existingColsRows.map(r => String(r.COLUMN_NAME ?? "").toLowerCase())
    );
    for (const c of colDefs) {
      if (!existingCols.has(c.sqlName.toLowerCase())) {
        await conn.query(
          `ALTER TABLE \`${nomeTabela}\` ADD COLUMN \`${c.sqlName}\` ${c.sqlType}`
        );
      }
    }

    await conn.beginTransaction();

    if (query.modoCarga === "snapshot") {
      await conn.execute(
        `DELETE FROM \`${nomeTabela}\` WHERE estabelecimento_id = ?`,
        [query.estabelecimentoId]
      );
    }

    const colListSql = [
      "`estabelecimento_id`",
      "`_integrador_chave`",
      "`_atualizado_em`",
      ...colDefs.map(c => `\`${c.sqlName}\``),
    ].join(", ");

    const updateListSql = [
      "`_atualizado_em` = VALUES(`_atualizado_em`)",
      ...colDefs.map(c => `\`${c.sqlName}\` = VALUES(\`${c.sqlName}\`)`),
    ].join(", ");

    let inseridos = 0;
    let atualizados = 0;
    const agoraSql = new Date().toISOString().slice(0, 19).replace("T", " ");
    const campoChave = query.campoChave.trim();

    for (let i = 0; i < extraido.linhas.length; i += CHUNK_SIZE) {
      const chunk = extraido.linhas.slice(i, i + CHUNK_SIZE);
      const placeholdersPerRow = `(${new Array(3 + colDefs.length).fill("?").join(",")})`;
      const allPlaceholders = chunk.map(() => placeholdersPerRow).join(",");
      const flatValues: unknown[] = [];

      for (let idx = 0; idx < chunk.length; idx++) {
        const row = chunk[idx];
        let chave = "";
        if (campoChave && row[campoChave] !== undefined && row[campoChave] !== null) {
          chave = String(row[campoChave]).trim().slice(0, 120);
        }
        if (!chave) {
          chave = createHash("sha256")
            .update(JSON.stringify(row))
            .update(`:${i + idx}`)
            .digest("hex")
            .slice(0, 40);
        }

        flatValues.push(query.estabelecimentoId, chave, agoraSql);
        for (const c of colDefs) {
          const val = row[c.orig];
          if (val === undefined || val === null) {
            flatValues.push(null);
          } else if (val instanceof Date) {
            flatValues.push(val.toISOString().slice(0, 19).replace("T", " "));
          } else if (typeof val === "object") {
            flatValues.push(JSON.stringify(val));
          } else {
            flatValues.push(val);
          }
        }
      }

      const [res] = await conn.execute<ResultSetHeader>(
        `INSERT INTO \`${nomeTabela}\` (${colListSql})
         VALUES ${allPlaceholders}
         ON DUPLICATE KEY UPDATE ${updateListSql}`,
        flatValues
      );
      if (query.modoCarga === "snapshot") {
        inseridos += chunk.length;
      } else {
        // MySQL affectedRows = 1 para insert, 2 para update
        const changed = res.affectedRows - chunk.length;
        atualizados += Math.max(0, changed);
        inseridos += Math.max(0, chunk.length - Math.max(0, changed));
      }
    }

    await conn.execute(
      `UPDATE integracao_tabelas
       SET criadaNoBanco = 'sim', totalRegistros = ?
       WHERE estabelecimentoId = ? AND nome = ?`,
      [extraido.totalLido, query.estabelecimentoId, nomeTabela]
    );

    await conn.commit();
    const duracaoMs = Date.now() - inicio;
    await finalizarLogExecucao({
      logId,
      mapeamentoId: query.id,
      status: "sucesso",
      lidos: extraido.totalLido,
      inseridos,
      atualizados,
      erros: 0,
      duracaoMs,
    });

    return {
      apenasPrevia: false,
      lidos: extraido.totalLido,
      validos: extraido.totalLido,
      invalidos: 0,
      inseridos,
      atualizados,
      inativados: 0,
      bloqueioReducao: false,
      quedaPercentual: 0,
      duracaoMs,
      tabelaBiFisica: nomeTabela,
    };
  } catch (error) {
    await conn.rollback().catch(() => undefined);
    const duracaoMs = Date.now() - inicio;
    await finalizarLogExecucao({
      logId,
      mapeamentoId: query.id,
      status: "erro",
      lidos: extraido.totalLido,
      inseridos: 0,
      atualizados: 0,
      erros: 0,
      duracaoMs,
      erroMensagem: error instanceof Error ? error.message : "Erro ao atualizar dataset BI.",
    });
    throw error;
  } finally {
    conn.release();
  }
}

export async function executarQueryUniversalAgora(input: {
  queryId: number;
  estabelecimentoId: number;
  apenasPrevia?: boolean;
  aprovarReducao?: boolean;
}) {
  const query = await obterQueryUniversalPorId(
    input.queryId,
    input.estabelecimentoId
  );
  if (!query.ativo) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "A query selecionada está inativa.",
    });
  }
  if (query.tipoUso === "atendimentos_sem_faturar") {
    return executarAtendimentosSemFaturar(query, {
      apenasPrevia: input.apenasPrevia,
      aprovarReducao: input.aprovarReducao,
    });
  }
  if (query.tipoUso === "dataset_bi" || query.tipoUso === "faturamento") {
    return executarDatasetBi(query, { apenasPrevia: input.apenasPrevia });
  }
  throw new TRPCError({
    code: "BAD_REQUEST",
    message:
      "Queries de Busca de Conta Direto são executadas sob demanda na aba Busca de Conta.",
  });
}

export async function configurarAgendamentoUniversal(input: {
  queryId: number;
  estabelecimentoId: number;
  acao: "ativar" | "pausar" | "remover";
  frequencia?: UniversalFrequencia;
  horarioBrasilia?: string;
  actorId: number;
  userSessionToken: string;
}) {
  const query = await obterQueryUniversalPorId(
    input.queryId,
    input.estabelecimentoId
  );
  if (query.tipoUso === "busca_conta_direto") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Busca de Conta Direto é consulta sob demanda e não usa agendamento.",
    });
  }

  const freq = input.frequencia ?? query.frequencia;
  const horario = input.horarioBrasilia ?? query.horarioBrasilia ?? "07:00";

  if (input.acao === "remover") {
    if (query.taskUid) {
      await deleteHeartbeatJob(query.taskUid, input.userSessionToken).catch(() => undefined);
    }
    return atualizarDescritorAgendamentoQuery(query.id, query.estabelecimentoId, {
      frequencia: "manual",
      horarioBrasilia: horario,
      agendamentoAtivo: false,
      taskUid: null,
      actorId: input.actorId,
    });
  }

  if (input.acao === "pausar") {
    if (query.taskUid) {
      await updateHeartbeatJob(
        query.taskUid,
        { enable: false },
        input.userSessionToken
      );
    }
    return atualizarDescritorAgendamentoQuery(query.id, query.estabelecimentoId, {
      frequencia: freq,
      horarioBrasilia: horario,
      agendamentoAtivo: false,
      taskUid: query.taskUid,
      actorId: input.actorId,
    });
  }

  if (freq === "manual") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Escolha uma frequência recorrente (15min, 30min, 1h, 6h, 12h ou diário) para ativar o agendamento.",
    });
  }

  const cronUtc = montarCronUtcUniversal(freq, horario);
  let taskUid = query.taskUid;

  if (taskUid) {
    await updateHeartbeatJob(
      taskUid,
      {
        cron: cronUtc,
        enable: true,
        path: "/api/scheduled/integrador-universal",
        method: "POST",
        payload: { queryId: query.id },
      },
      input.userSessionToken
    );
  } else {
    const job = await createHeartbeatJob(
      {
        name: `integrador-universal-q${query.id}`,
        cron: cronUtc,
        path: "/api/scheduled/integrador-universal",
        method: "POST",
        payload: { queryId: query.id },
        description: `Integrador Universal (${query.tipoUso}) — unidade ${query.estabelecimentoId}`,
      },
      input.userSessionToken
    );
    taskUid = job.taskUid;
  }

  return atualizarDescritorAgendamentoQuery(query.id, query.estabelecimentoId, {
    frequencia: freq,
    horarioBrasilia: horario,
    agendamentoAtivo: true,
    taskUid,
    actorId: input.actorId,
  });
}

export async function listarHistoricoExecucoesUniversal(
  estabelecimentoId: number,
  limite = 30
) {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT s.id, s.mapeamentoId, m.nome AS queryNome, s.status,
            s.registrosLidos, s.registrosInseridos, s.registrosAtualizados,
            s.registrosErro, s.erroMensagem, s.iniciadoEm, s.finalizadoEm, s.duracaoMs
     FROM integracao_sincronizacoes s
     INNER JOIN integracao_mapeamentos m ON m.id = s.mapeamentoId
     WHERE m.estabelecimentoId = ?
     ORDER BY s.iniciadoEm DESC, s.id DESC
     LIMIT ?`,
    [estabelecimentoId, Math.min(Math.max(limite, 1), 100)]
  );
  return rows.map(r => ({
    id: Number(r.id),
    queryId: Number(r.mapeamentoId),
    queryNome: String(r.queryNome ?? ""),
    status: String(r.status ?? ""),
    registrosLidos: Number(r.registrosLidos ?? 0),
    registrosInseridos: Number(r.registrosInseridos ?? 0),
    registrosAtualizados: Number(r.registrosAtualizados ?? 0),
    registrosErro: Number(r.registrosErro ?? 0),
    erroMensagem: r.erroMensagem ? String(r.erroMensagem) : null,
    iniciadoEm:
      r.iniciadoEm instanceof Date
        ? r.iniciadoEm.toISOString()
        : String(r.iniciadoEm ?? ""),
    finalizadoEm:
      r.finalizadoEm instanceof Date
        ? r.finalizadoEm.toISOString()
        : r.finalizadoEm
          ? String(r.finalizadoEm)
          : null,
    duracaoMs: r.duracaoMs === null || r.duracaoMs === undefined ? null : Number(r.duracaoMs),
  }));
}

export async function listarDatasetsBiUniversal(estabelecimentoId: number) {
  const queries = await listarQueriesUniversal(estabelecimentoId);
  return queries
    .filter(q => q.tipoUso === "dataset_bi" && q.tabelaBiFisica)
    .map(q => ({
      queryId: q.id,
      nome: q.nome,
      descricao: q.descricao,
      tabelaFisica: q.tabelaBiFisica!,
      totalRegistros: q.totalRegistrosImportados,
      ultimaSincronizacao: q.ultimaSincronizacao,
      frequencia: q.frequencia,
      agendamentoAtivo: q.agendamentoAtivo,
    }));
}

export async function consultarDatasetBiUniversal(input: {
  estabelecimentoId: number;
  queryId: number;
  pagina?: number;
  tamanhoPagina?: number;
}) {
  const query = await obterQueryUniversalPorId(
    input.queryId,
    input.estabelecimentoId
  );
  if (query.tipoUso !== "dataset_bi" || !query.tabelaBiFisica) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Query selecionada não possui dataset BI gerenciado.",
    });
  }
  const nomeTabela = query.tabelaBiFisica;
  validarNomeTabelaBiSeguro(nomeTabela, input.estabelecimentoId);

  const pool = await requirePool();
  const pagina = Math.max(1, input.pagina ?? 1);
  const tamanhoPagina = Math.min(Math.max(10, input.tamanhoPagina ?? 50), 200);
  const offset = (pagina - 1) * tamanhoPagina;

  const [countRows] = await pool.execute<SqlRow[]>(
    `SELECT COUNT(*) AS total FROM \`${nomeTabela}\` WHERE estabelecimento_id = ?`,
    [input.estabelecimentoId]
  );
  const total = Number(countRows[0]?.total ?? 0);

  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT * FROM \`${nomeTabela}\`
     WHERE estabelecimento_id = ?
     ORDER BY id DESC
     LIMIT ? OFFSET ?`,
    [input.estabelecimentoId, tamanhoPagina, offset]
  );

  const colunas =
    rows.length > 0
      ? Object.keys(rows[0]).filter(
          c => !["id", "estabelecimento_id", "_integrador_chave"].includes(c)
        )
      : [];

  return {
    queryId: query.id,
    nome: query.nome,
    tabelaFisica: nomeTabela,
    total,
    pagina,
    tamanhoPagina,
    colunas,
    linhas: rows.map(r => {
      const limpo: Record<string, unknown> = {};
      for (const c of colunas) {
        const v = r[c];
        limpo[c] = v instanceof Date ? v.toISOString() : v;
      }
      return limpo;
    }),
  };
}

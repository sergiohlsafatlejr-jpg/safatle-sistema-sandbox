import { TRPCError } from "@trpc/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getRawPool, verificarPermissaoEstabelecimento } from "./db";
import {
  decryptUniversalPayload,
  encryptUniversalPayload,
  universalVaultKeyAvailable,
} from "./integradorUniversalVault";
import {
  compilarQueryUniversal,
  extrairParametrosNomeados,
  validarConfigRedeUniversal,
  type UniversalDbConfig,
} from "./integradorUniversalConnector";
import {
  UNIVERSAL_CONEXAO_MARKER,
  UNIVERSAL_QUERY_MARKER,
  nomeTabelaBiFisica,
  type UniversalConexaoInput,
  type UniversalConexaoPublica,
  type UniversalEscopoConexao,
  type UniversalFrequencia,
  type UniversalModoCarga,
  type UniversalPerfilTls,
  type UniversalQueryInput,
  type UniversalQueryPublica,
  type UniversalTipoBanco,
  type UniversalTipoUsoQuery,
} from "../shared/integradorUniversal";

type ConexaoVaultPayload = {
  v: 1;
  host: string;
  porta: number;
  banco: string;
  usuario: string;
  password: string;
  caCertPem: string | null;
  perfilTls: UniversalPerfilTls;
  escopo: UniversalEscopoConexao;
  atualizadoPor: number;
  atualizadoEm: string;
};

type ConexaoDescriptor = {
  marker: typeof UNIVERSAL_CONEXAO_MARKER;
  escopo: UniversalEscopoConexao;
  perfilTls: UniversalPerfilTls;
  descricao: string;
  hostResumo: string;
  bancoResumo: string;
  usuarioResumo: string;
  possuiCaCert: boolean;
};

export type QueryDescriptor = {
  marker: typeof UNIVERSAL_QUERY_MARKER;
  descricao: string;
  tipoUso: UniversalTipoUsoQuery;
  parametros: string[];
  mapeamentoColunas: Record<string, string>;
  tabelaBiSlug: string;
  tabelaBiFisica: string | null;
  modoCarga: UniversalModoCarga;
  origemSistema: string;
  inativarAusentes: boolean;
  limiteQuedaPercentual: number;
  horarioBrasilia: string;
  agendamentoAtivo: boolean;
  taskUid: string | null;
  revisao: number;
  atualizadoPor: number;
  atualizadoEm: string;
};

type SqlRow = RowDataPacket & Record<string, unknown>;

export async function verificarPermissaoGerenciarUniversal(
  user: { id: number; role: string },
  estabelecimentoId: number
): Promise<boolean> {
  if (user.role === "admin") return true;
  if (await verificarPermissaoEstabelecimento(user.id, estabelecimentoId, "gerenciar")) {
    return true;
  }
  return verificarPermissaoEstabelecimento(user.id, estabelecimentoId, "editar");
}

export async function verificarPermissaoUsarUniversal(
  user: { id: number; role: string },
  estabelecimentoId: number
): Promise<boolean> {
  if (user.role === "admin") return true;
  return verificarPermissaoEstabelecimento(user.id, estabelecimentoId, "visualizar");
}

export async function exigirPermissaoGerenciarUniversal(
  user: { id: number; role: string },
  estabelecimentoId: number
): Promise<void> {
  const ok = await verificarPermissaoGerenciarUniversal(user, estabelecimentoId);
  if (!ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Apenas administradores ou usuários liberados com permissão de gestão/edição nesta unidade podem configurar o Integrador.",
    });
  }
}

export async function exigirPermissaoUsarUniversal(
  user: { id: number; role: string },
  estabelecimentoId: number
): Promise<void> {
  const ok = await verificarPermissaoUsarUniversal(user, estabelecimentoId);
  if (!ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Você não possui acesso ao estabelecimento selecionado.",
    });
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

function parseJsonObject<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || !raw.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as T)
      : null;
  } catch {
    return null;
  }
}

function parseConexaoDescriptor(raw: unknown): ConexaoDescriptor | null {
  const obj = parseJsonObject<ConexaoDescriptor>(raw);
  if (!obj || obj.marker !== UNIVERSAL_CONEXAO_MARKER) return null;
  return obj;
}

export function parseQueryDescriptor(raw: unknown): QueryDescriptor | null {
  const obj = parseJsonObject<QueryDescriptor>(raw);
  if (!obj || obj.marker !== UNIVERSAL_QUERY_MARKER) return null;
  return obj;
}

function toIsoOrNull(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value);
  return str.length > 0 ? str : null;
}

function mapConexaoRowToPublica(row: SqlRow): UniversalConexaoPublica | null {
  const desc = parseConexaoDescriptor(row.descricao);
  if (!desc) return null;
  return {
    id: Number(row.id),
    nome: String(row.nome ?? ""),
    descricao: desc.descricao ?? "",
    tipo: String(row.tipo) as UniversalTipoBanco,
    escopo: desc.escopo,
    estabelecimentoId:
      row.estabelecimentoId === null || row.estabelecimentoId === undefined
        ? null
        : Number(row.estabelecimentoId),
    host: desc.hostResumo,
    porta: Number(row.porta ?? 5432),
    banco: desc.bancoResumo,
    usuario: desc.usuarioResumo,
    perfilTls: desc.perfilTls,
    possuiSenha: Boolean(row.senhaEncriptada),
    possuiCaCert: Boolean(desc.possuiCaCert),
    ativo: String(row.ativo) === "sim",
    statusConexao: (String(row.statusConexao ?? "nao_testado") as
      | "ok"
      | "erro"
      | "nao_testado"),
    ultimoTesteConexao: toIsoOrNull(row.ultimoTesteConexao),
    erroConexao: row.erroConexao ? String(row.erroConexao) : null,
    criadoEm: toIsoOrNull(row.criadoEm),
    atualizadoEm: toIsoOrNull(row.atualizadoEm),
  };
}

export async function listarConexoesUniversal(
  estabelecimentoId: number
): Promise<{
  chaveCofreDisponivel: boolean;
  conexoes: UniversalConexaoPublica[];
}> {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT id, nome, descricao, tipo, porta, senhaEncriptada, estabelecimentoId,
            ativo, statusConexao, ultimoTesteConexao, erroConexao, criadoEm, atualizadoEm
     FROM integracao_conexoes
     WHERE estabelecimentoId = ? OR estabelecimentoId IS NULL
     ORDER BY atualizadoEm DESC, id DESC`,
    [estabelecimentoId]
  );

  const conexoes = rows
    .map(mapConexaoRowToPublica)
    .filter((c): c is UniversalConexaoPublica => c !== null);

  return {
    chaveCofreDisponivel: universalVaultKeyAvailable(),
    conexoes,
  };
}

export async function resolverConfigConexaoUniversal(
  conexaoId: number,
  estabelecimentoId: number
): Promise<{
  id: number;
  nome: string;
  escopo: UniversalEscopoConexao;
  estabelecimentoId: number | null;
  config: UniversalDbConfig;
}> {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT id, nome, descricao, tipo, porta, senhaEncriptada, estabelecimentoId, ativo
     FROM integracao_conexoes
     WHERE id = ?
     LIMIT 1`,
    [conexaoId]
  );
  if (rows.length !== 1) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Conexão não encontrada.",
    });
  }
  const row = rows[0];
  const desc = parseConexaoDescriptor(row.descricao);
  if (!desc) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Conexão incompatível com o Integrador Universal.",
    });
  }
  if (
    row.estabelecimentoId !== null &&
    Number(row.estabelecimentoId) !== estabelecimentoId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Esta conexão pertence a outro estabelecimento.",
    });
  }
  if (String(row.ativo) !== "sim") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "A conexão selecionada está inativa.",
    });
  }
  const payload = decryptUniversalPayload<ConexaoVaultPayload>(
    String(row.senhaEncriptada ?? "")
  );

  return {
    id: Number(row.id),
    nome: String(row.nome ?? ""),
    escopo: desc.escopo,
    estabelecimentoId:
      row.estabelecimentoId === null ? null : Number(row.estabelecimentoId),
    config: {
      tipo: String(row.tipo) as UniversalTipoBanco,
      host: payload.host,
      port: payload.porta,
      database: payload.banco,
      user: payload.usuario,
      password: payload.password,
      perfilTls: payload.perfilTls,
      caCertPem: payload.caCertPem,
    },
  };
}

export async function prepararRascunhoConexaoUniversal(
  input: UniversalConexaoInput
): Promise<UniversalDbConfig> {
  let password = input.senha ?? "";
  let caCertPem: string | null = input.caCertPem?.trim() || null;

  if (input.id && (!password || (input.perfilTls === "ca_privada" && !caCertPem))) {
    const existente = await resolverConfigConexaoUniversal(
      input.id,
      input.estabelecimentoId
    );
    if (!password) password = existente.config.password;
    if (input.perfilTls === "ca_privada" && !caCertPem) {
      caCertPem = existente.config.caCertPem ?? null;
    }
  }

  if (!password) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Informe a senha da conexão.",
    });
  }

  const config: UniversalDbConfig = {
    tipo: input.tipo,
    host: input.host.trim(),
    port: input.porta,
    database: input.banco.trim(),
    user: input.usuario.trim(),
    password,
    perfilTls: input.perfilTls,
    caCertPem: input.perfilTls === "ca_privada" ? caCertPem : null,
  };
  try {
    validarConfigRedeUniversal(config);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof Error ? error.message : "Configuração inválida.",
    });
  }
  return config;
}

export async function salvarConexaoUniversal(
  input: UniversalConexaoInput,
  actor: { id: number; role: string }
): Promise<UniversalConexaoPublica> {
  if (!universalVaultKeyAvailable()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Chave de cofre EASYLOCAL_CONNECTION_ENCRYPTION_KEY indisponível no servidor.",
    });
  }
  if (input.escopo === "compartilhada" && actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Apenas administradores globais podem salvar conexões compartilhadas.",
    });
  }

  const config = await prepararRascunhoConexaoUniversal(input);
  const pool = await requirePool();

  const payload: ConexaoVaultPayload = {
    v: 1,
    host: config.host,
    porta: config.port,
    banco: config.database,
    usuario: config.user,
    password: config.password,
    caCertPem: config.caCertPem ?? null,
    perfilTls: config.perfilTls,
    escopo: input.escopo,
    atualizadoPor: actor.id,
    atualizadoEm: new Date().toISOString(),
  };

  const envelope = encryptUniversalPayload(payload);
  const descriptor: ConexaoDescriptor = {
    marker: UNIVERSAL_CONEXAO_MARKER,
    escopo: input.escopo,
    perfilTls: config.perfilTls,
    descricao: input.descricao ?? "",
    hostResumo: config.host,
    bancoResumo: config.database,
    usuarioResumo: config.user,
    possuiCaCert: Boolean(config.caCertPem),
  };

  const estabDbValue =
    input.escopo === "compartilhada" ? null : input.estabelecimentoId;
  const sslEnum = config.perfilTls === "rede_privada" ? "nao" : "sim";
  const ativoEnum = input.ativo ? "sim" : "nao";

  if (input.id) {
    const [existing] = await pool.execute<SqlRow[]>(
      `SELECT id, descricao, estabelecimentoId FROM integracao_conexoes WHERE id = ? LIMIT 1`,
      [input.id]
    );
    if (existing.length !== 1 || !parseConexaoDescriptor(existing[0].descricao)) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Conexão não encontrada para atualização.",
      });
    }
    const existingEstab = existing[0].estabelecimentoId;
    if (existingEstab === null && actor.role !== "admin") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Apenas administradores globais podem editar conexões compartilhadas.",
      });
    }
    if (
      existingEstab !== null &&
      Number(existingEstab) !== input.estabelecimentoId
    ) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Conexão pertence a outro estabelecimento.",
      });
    }

    await pool.execute(
      `UPDATE integracao_conexoes
       SET nome = ?, descricao = ?, tipo = ?, host = ?, porta = ?, banco = ?,
           usuario = ?, senhaEncriptada = ?, \`ssl\` = ?, estabelecimentoId = ?, ativo = ?
       WHERE id = ?`,
      [
        input.nome,
        JSON.stringify(descriptor),
        config.tipo,
        "cofre-cifrado",
        config.port,
        "cofre-cifrado",
        "cofre-cifrado",
        envelope,
        sslEnum,
        estabDbValue,
        ativoEnum,
        input.id,
      ]
    );
    const [updated] = await pool.execute<SqlRow[]>(
      `SELECT id, nome, descricao, tipo, porta, senhaEncriptada, estabelecimentoId,
              ativo, statusConexao, ultimoTesteConexao, erroConexao, criadoEm, atualizadoEm
       FROM integracao_conexoes WHERE id = ? LIMIT 1`,
      [input.id]
    );
    const pub = mapConexaoRowToPublica(updated[0]);
    if (!pub) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao ler conexão salva." });
    return pub;
  }

  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO integracao_conexoes
      (nome, descricao, tipo, host, porta, banco, usuario, senhaEncriptada, \`ssl\`, estabelecimentoId, ativo, statusConexao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nao_testado')`,
    [
      input.nome,
      JSON.stringify(descriptor),
      config.tipo,
      "cofre-cifrado",
      config.port,
      "cofre-cifrado",
      "cofre-cifrado",
      envelope,
      sslEnum,
      estabDbValue,
      ativoEnum,
    ]
  );

  const [created] = await pool.execute<SqlRow[]>(
    `SELECT id, nome, descricao, tipo, porta, senhaEncriptada, estabelecimentoId,
            ativo, statusConexao, ultimoTesteConexao, erroConexao, criadoEm, atualizadoEm
     FROM integracao_conexoes WHERE id = ? LIMIT 1`,
    [res.insertId]
  );
  const pub = mapConexaoRowToPublica(created[0]);
  if (!pub) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao ler conexão criada." });
  return pub;
}

export async function registrarStatusTesteConexao(
  conexaoId: number,
  sucesso: boolean,
  mensagemErro: string | null
): Promise<void> {
  const pool = await requirePool();
  await pool.execute(
    `UPDATE integracao_conexoes
     SET ultimoTesteConexao = NOW(),
         statusConexao = ?,
         erroConexao = ?
     WHERE id = ?`,
    [sucesso ? "ok" : "erro", sucesso ? null : (mensagemErro ?? "Falha de conexão"), conexaoId]
  );
}

export async function excluirConexaoUniversal(
  conexaoId: number,
  estabelecimentoId: number,
  actor: { id: number; role: string }
): Promise<void> {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT id, descricao, estabelecimentoId FROM integracao_conexoes WHERE id = ? LIMIT 1`,
    [conexaoId]
  );
  if (rows.length !== 1 || !parseConexaoDescriptor(rows[0].descricao)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Conexão não encontrada." });
  }
  if (rows[0].estabelecimentoId === null && actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Apenas administradores globais podem excluir conexões compartilhadas.",
    });
  }
  if (
    rows[0].estabelecimentoId !== null &&
    Number(rows[0].estabelecimentoId) !== estabelecimentoId
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Conexão pertence a outro estabelecimento.",
    });
  }

  const [refs] = await pool.execute<SqlRow[]>(
    `SELECT COUNT(*) AS total FROM integracao_mapeamentos WHERE conexaoOrigemId = ?`,
    [conexaoId]
  );
  if (Number(refs[0]?.total ?? 0) > 0) {
    throw new TRPCError({
      code: "CONFLICT",
      message:
        "Existem queries vinculadas a esta conexão. Exclua ou realoque as queries antes de remover a conexão.",
    });
  }

  await pool.execute(`DELETE FROM integracao_conexoes WHERE id = ?`, [conexaoId]);
}

async function obterOuCriarTabelaCatalogoUniversal(
  estabelecimentoId: number,
  nomeTabela: string,
  nomeExibicao: string,
  criadaNoBanco: "sim" | "nao"
): Promise<number> {
  const pool = await requirePool();
  const [existing] = await pool.execute<SqlRow[]>(
    `SELECT id FROM integracao_tabelas WHERE estabelecimentoId = ? AND nome = ? LIMIT 1`,
    [estabelecimentoId, nomeTabela]
  );
  if (existing.length === 1) {
    return Number(existing[0].id);
  }
  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO integracao_tabelas (nome, nomeExibicao, descricao, estabelecimentoId, criadaNoBanco, totalRegistros)
     VALUES (?, ?, ?, ?, ?, 0)`,
    [
      nomeTabela,
      nomeExibicao,
      JSON.stringify({ marker: UNIVERSAL_QUERY_MARKER }),
      estabelecimentoId,
      criadaNoBanco,
    ]
  );
  return res.insertId;
}

function mapQueryRowToPublica(row: SqlRow): UniversalQueryPublica | null {
  const desc = parseQueryDescriptor(row.descricao);
  if (!desc) return null;
  return {
    id: Number(row.id),
    estabelecimentoId: Number(row.estabelecimentoId),
    conexaoId: Number(row.conexaoOrigemId),
    conexaoNome: String(row.conexaoNome ?? ""),
    conexaoTipo: row.conexaoTipo ? (String(row.conexaoTipo) as UniversalTipoBanco) : null,
    nome: String(row.nome ?? ""),
    descricao: desc.descricao ?? "",
    tipoUso: desc.tipoUso,
    querySql: String(row.queryOrigem ?? ""),
    parametros: desc.parametros ?? [],
    mapeamentoColunas: desc.mapeamentoColunas ?? {},
    campoChave: String(row.campoChave ?? ""),
    tabelaBiSlug: desc.tabelaBiSlug ?? "",
    tabelaBiFisica: desc.tabelaBiFisica ?? null,
    modoCarga: desc.modoCarga ?? "snapshot",
    origemSistema: desc.origemSistema ?? "UNIVERSAL",
    inativarAusentes: Boolean(desc.inativarAusentes),
    limiteQuedaPercentual: Number(desc.limiteQuedaPercentual ?? 50),
    frequencia: (String(row.frequencia ?? "manual") as UniversalFrequencia),
    horarioBrasilia: desc.horarioBrasilia ?? "07:00",
    agendamentoAtivo: Boolean(desc.agendamentoAtivo),
    taskUid: desc.taskUid ?? null,
    ativo: String(row.ativo) === "sim",
    ultimaSincronizacao: toIsoOrNull(row.ultimaSincronizacao),
    totalRegistrosImportados: Number(row.totalRegistrosImportados ?? 0),
    revisao: Number(desc.revisao ?? 1),
  };
}

export async function listarQueriesUniversal(
  estabelecimentoId: number
): Promise<UniversalQueryPublica[]> {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT m.id, m.nome, m.descricao, m.conexaoOrigemId, m.tabelaDestinoId,
            m.queryOrigem, m.campoChave, m.frequencia, m.ativo, m.estabelecimentoId,
            m.ultimaSincronizacao, m.totalRegistrosImportados,
            c.nome AS conexaoNome, c.tipo AS conexaoTipo
     FROM integracao_mapeamentos m
     LEFT JOIN integracao_conexoes c ON c.id = m.conexaoOrigemId
     WHERE m.estabelecimentoId = ?
     ORDER BY m.atualizadoEm DESC, m.id DESC`,
    [estabelecimentoId]
  );

  return rows
    .map(mapQueryRowToPublica)
    .filter((q): q is UniversalQueryPublica => q !== null);
}

export async function obterQueryUniversalPorId(
  queryId: number,
  estabelecimentoId?: number
): Promise<UniversalQueryPublica> {
  const pool = await requirePool();
  const [rows] = await pool.execute<SqlRow[]>(
    `SELECT m.id, m.nome, m.descricao, m.conexaoOrigemId, m.tabelaDestinoId,
            m.queryOrigem, m.campoChave, m.frequencia, m.ativo, m.estabelecimentoId,
            m.ultimaSincronizacao, m.totalRegistrosImportados,
            c.nome AS conexaoNome, c.tipo AS conexaoTipo
     FROM integracao_mapeamentos m
     LEFT JOIN integracao_conexoes c ON c.id = m.conexaoOrigemId
     WHERE m.id = ?
     LIMIT 1`,
    [queryId]
  );
  if (rows.length !== 1) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Query não encontrada." });
  }
  const pub = mapQueryRowToPublica(rows[0]);
  if (!pub) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Registro não pertence ao Integrador Universal.",
    });
  }
  if (estabelecimentoId !== undefined && pub.estabelecimentoId !== estabelecimentoId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Query pertence a outro estabelecimento.",
    });
  }
  return pub;
}

export async function salvarQueryUniversal(
  input: UniversalQueryInput,
  actorId: number
): Promise<UniversalQueryPublica> {
  const conexao = await resolverConfigConexaoUniversal(
    input.conexaoId,
    input.estabelecimentoId
  );

  const parametrosDetectados = extrairParametrosNomeados(input.querySql);
  const dummyParams: Record<string, string> = {
    numero_conta: "0",
    termo: "0",
    estabelecimento_id: String(input.estabelecimentoId),
  };
  for (const p of parametrosDetectados) dummyParams[p] = "0";
  try {
    compilarQueryUniversal(input.querySql, dummyParams, conexao.config.tipo);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        error instanceof Error
          ? error.message
          : "Consulta SQL rejeitada pela validação somente leitura (SELECT/WITH).",
    });
  }

  const tabelaBiSlug =
    input.tipoUso === "dataset_bi"
      ? (input.tabelaBiSlug?.trim() ||
          input.nome
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9_]+/g, "_")
            .replace(/^_|_$/g, "")
            .slice(0, 32) ||
          "dataset")
      : "";
  const tabelaBiFisica =
    input.tipoUso === "dataset_bi"
      ? nomeTabelaBiFisica(input.estabelecimentoId, tabelaBiSlug)
      : null;

  const nomeTabelaCatalogo =
    tabelaBiFisica ??
    (input.tipoUso === "atendimentos_sem_faturar"
      ? "atendimentos_unificados"
      : `universal_${input.tipoUso}`);

  const tabelaDestinoId = await obterOuCriarTabelaCatalogoUniversal(
    input.estabelecimentoId,
    nomeTabelaCatalogo,
    input.tipoUso === "dataset_bi"
      ? `BI · ${input.nome}`
      : input.tipoUso === "atendimentos_sem_faturar"
        ? "Atendimentos Unificados"
        : `Consulta Direta · ${input.nome}`,
    tabelaBiFisica ? "nao" : "sim"
  );

  const pool = await requirePool();
  const modoImportacaoEnum =
    input.modoCarga === "incremental" ? "incremental" : "completa";
  const ativoEnum = input.ativo ? "sim" : "nao";

  if (input.id) {
    const atual = await obterQueryUniversalPorId(input.id, input.estabelecimentoId);
    const descriptor: QueryDescriptor = {
      marker: UNIVERSAL_QUERY_MARKER,
      descricao: input.descricao ?? "",
      tipoUso: input.tipoUso,
      parametros: parametrosDetectados,
      mapeamentoColunas: input.mapeamentoColunas ?? {},
      tabelaBiSlug,
      tabelaBiFisica,
      modoCarga: input.modoCarga,
      origemSistema: input.origemSistema || "UNIVERSAL",
      inativarAusentes: input.inativarAusentes ?? true,
      limiteQuedaPercentual: input.limiteQuedaPercentual ?? 50,
      horarioBrasilia: input.horarioBrasilia ?? "07:00",
      agendamentoAtivo: atual.agendamentoAtivo,
      taskUid: atual.taskUid,
      revisao: atual.revisao + 1,
      atualizadoPor: actorId,
      atualizadoEm: new Date().toISOString(),
    };

    await pool.execute(
      `UPDATE integracao_mapeamentos
       SET nome = ?, descricao = ?, conexaoOrigemId = ?, tabelaDestinoId = ?,
           queryOrigem = ?, campoChave = ?, frequencia = ?, ativo = ?, modoImportacao = ?
       WHERE id = ? AND estabelecimentoId = ?`,
      [
        input.nome,
        JSON.stringify(descriptor),
        input.conexaoId,
        tabelaDestinoId,
        input.querySql,
        input.campoChave || null,
        input.frequencia,
        ativoEnum,
        modoImportacaoEnum,
        input.id,
        input.estabelecimentoId,
      ]
    );
    return obterQueryUniversalPorId(input.id, input.estabelecimentoId);
  }

  const descriptor: QueryDescriptor = {
    marker: UNIVERSAL_QUERY_MARKER,
    descricao: input.descricao ?? "",
    tipoUso: input.tipoUso,
    parametros: parametrosDetectados,
    mapeamentoColunas: input.mapeamentoColunas ?? {},
    tabelaBiSlug,
    tabelaBiFisica,
    modoCarga: input.modoCarga,
    origemSistema: input.origemSistema || "UNIVERSAL",
    inativarAusentes: input.inativarAusentes ?? true,
    limiteQuedaPercentual: input.limiteQuedaPercentual ?? 50,
    horarioBrasilia: input.horarioBrasilia ?? "07:00",
    agendamentoAtivo: false,
    taskUid: null,
    revisao: 1,
    atualizadoPor: actorId,
    atualizadoEm: new Date().toISOString(),
  };

  const [res] = await pool.execute<ResultSetHeader>(
    `INSERT INTO integracao_mapeamentos
      (nome, descricao, conexaoOrigemId, tabelaDestinoId, queryOrigem, campoChave,
       frequencia, ativo, estabelecimentoId, modoImportacao, totalRegistrosImportados)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      input.nome,
      JSON.stringify(descriptor),
      input.conexaoId,
      tabelaDestinoId,
      input.querySql,
      input.campoChave || null,
      input.frequencia,
      ativoEnum,
      input.estabelecimentoId,
      modoImportacaoEnum,
    ]
  );

  return obterQueryUniversalPorId(res.insertId, input.estabelecimentoId);
}

export async function atualizarDescritorAgendamentoQuery(
  queryId: number,
  estabelecimentoId: number,
  patch: {
    frequencia?: UniversalFrequencia;
    horarioBrasilia?: string;
    agendamentoAtivo: boolean;
    taskUid: string | null;
    actorId: number;
  }
): Promise<UniversalQueryPublica> {
  const atual = await obterQueryUniversalPorId(queryId, estabelecimentoId);
  const pool = await requirePool();
  const descriptor: QueryDescriptor = {
    marker: UNIVERSAL_QUERY_MARKER,
    descricao: atual.descricao,
    tipoUso: atual.tipoUso,
    parametros: atual.parametros,
    mapeamentoColunas: atual.mapeamentoColunas,
    tabelaBiSlug: atual.tabelaBiSlug,
    tabelaBiFisica: atual.tabelaBiFisica,
    modoCarga: atual.modoCarga,
    origemSistema: atual.origemSistema,
    inativarAusentes: atual.inativarAusentes,
    limiteQuedaPercentual: atual.limiteQuedaPercentual,
    horarioBrasilia: patch.horarioBrasilia ?? atual.horarioBrasilia,
    agendamentoAtivo: patch.agendamentoAtivo,
    taskUid: patch.taskUid,
    revisao: atual.revisao,
    atualizadoPor: patch.actorId,
    atualizadoEm: new Date().toISOString(),
  };

  await pool.execute(
    `UPDATE integracao_mapeamentos
     SET descricao = ?, frequencia = ?
     WHERE id = ? AND estabelecimentoId = ?`,
    [
      JSON.stringify(descriptor),
      patch.frequencia ?? atual.frequencia,
      queryId,
      estabelecimentoId,
    ]
  );
  return obterQueryUniversalPorId(queryId, estabelecimentoId);
}

export async function excluirQueryUniversal(
  queryId: number,
  estabelecimentoId: number
): Promise<{ taskUid: string | null }> {
  const atual = await obterQueryUniversalPorId(queryId, estabelecimentoId);
  const pool = await requirePool();
  await pool.execute(
    `DELETE FROM integracao_mapeamentos WHERE id = ? AND estabelecimentoId = ?`,
    [queryId, estabelecimentoId]
  );
  return { taskUid: atual.taskUid };
}

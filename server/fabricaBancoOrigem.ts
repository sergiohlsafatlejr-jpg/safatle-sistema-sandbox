import { TRPCError } from "@trpc/server";
import { and, eq, like } from "drizzle-orm";
import { integracaoConexoes, integracaoMapeamentos, permissoesEstabelecimento, users } from "../drizzle/schema";
import { compileReadOnlyAccountQuery } from "./connectors/sqlQuerySafety";
import { MysqlConnector } from "./connectors/MysqlConnector";
import { SqlServerConnector } from "./connectors/SqlServerConnector";
import { OracleConnector } from "./connectors/OracleConnector";
import { EasyVisionConnector } from "./connectors/EasyVisionConnector";
import { ESTABELECIMENTO_CENTRAL_SAFATLE, type UsuarioHospital } from "./hospitalScope";
import { classifyRemoteAccountError, sanitizeRemoteAccountDiagnostic } from "./connectors/remoteAccountDiagnostic";
import { RemoteAccountReadError, REMOTE_ACCOUNT_READ_MESSAGE, REMOTE_ACCOUNT_CLEANUP_MESSAGE, newRemoteAccountAttempt } from "./remoteAccountReadError";
import { UNIVERSAL_CONEXAO_MARKER, UNIVERSAL_QUERY_MARKER, type UniversalPerfilTls, type UniversalTipoBanco } from "../shared/integradorUniversal";
import { decryptUniversalPayload } from "./integradorUniversalVault";
import { executarQueryUniversal, type UniversalDbConfig } from "./integradorUniversalConnector";

function tentarDecifrarConexaoUniversal(connection: any): UniversalDbConfig | null {
  if (typeof connection?.descricao !== "string" || !connection.descricao.includes(UNIVERSAL_CONEXAO_MARKER)) {
    return null;
  }
  const desc = JSON.parse(connection.descricao);
  if (!desc || desc.marker !== UNIVERSAL_CONEXAO_MARKER) return null;
  const payload = decryptUniversalPayload<{
    host: string;
    porta: number;
    banco: string;
    usuario: string;
    password: string;
    perfilTls: UniversalPerfilTls;
    caCertPem: string | null;
  }>(String(connection.senhaEncriptada ?? ""));
  return {
    tipo: String(connection.tipo) as UniversalTipoBanco,
    host: payload.host,
    port: Number(payload.porta),
    database: payload.banco,
    user: payload.usuario,
    password: payload.password,
    perfilTls: payload.perfilTls,
    caCertPem: payload.caCertPem,
  };
}

/** Não usa ENV nem cache/query_config sem conexão proprietária. Configuração ambígua não autoriza origem. */
export async function configuracaoFabricaBanco(
  db: any,
  hospitalId: number,
  options?: { preferirBuscaAtendimento?: boolean }
) {
  let resolvedMaps: any[] = [];
  if (options?.preferirBuscaAtendimento) {
    const atendMaps = await db.select().from(integracaoMapeamentos).where(and(
      eq(integracaoMapeamentos.estabelecimentoId, hospitalId), eq(integracaoMapeamentos.ativo, "sim"), like(integracaoMapeamentos.nome, "%Busca Atendimento%"),
    ));
    const universalAtend = atendMaps.filter(
      (m: any) => typeof m?.descricao === "string" && m.descricao.includes(UNIVERSAL_QUERY_MARKER)
    );
    if (universalAtend.length === 1) {
      resolvedMaps = universalAtend;
    }
  }
  if (resolvedMaps.length === 0) {
    const maps = await db.select().from(integracaoMapeamentos).where(and(
      eq(integracaoMapeamentos.estabelecimentoId, hospitalId), eq(integracaoMapeamentos.ativo, "sim"), like(integracaoMapeamentos.nome, "%Busca Conta%"),
    ));
    const universalMaps = maps.filter(
      (m: any) => typeof m?.descricao === "string" && m.descricao.includes(UNIVERSAL_QUERY_MARKER)
    );
    resolvedMaps = universalMaps.length > 0 ? universalMaps : maps;
  }
  if (resolvedMaps.length !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure exatamente um mapeamento Busca Conta ativo para o hospital proprietário." });
  const map = resolvedMaps[0];
  if (Number(map.estabelecimentoId) !== hospitalId || map.ativo !== "sim" || !map.queryOrigem || !map.conexaoOrigemId) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Mapeamento Busca Conta incompleto ou de outro hospital." });
  }
  const rows = await db.select().from(integracaoConexoes).where(and(
    eq(integracaoConexoes.id, map.conexaoOrigemId), eq(integracaoConexoes.estabelecimentoId, hospitalId), eq(integracaoConexoes.ativo, "sim"),
  ));
  const connection = rows[0];
  if (rows.length !== 1 || Number(connection.id) !== Number(map.conexaoOrigemId) || Number(connection.estabelecimentoId) !== hospitalId || connection.ativo !== "sim"
    || !["mysql", "sqlserver", "postgresql", "oracle"].includes(connection.tipo)
    || !connection.host || !connection.banco || !connection.usuario || !connection.senhaEncriptada || !connection.porta) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A conexão deve estar ativa, completa e pertencer ao hospital proprietário." });
  }
  // A query aprovada é a fonte do escopo: não inferir ERP/template nem substituir
  // JOINs, filtros ou identificadores. Binds são compilados pelo connector seguro.
  const query = String(map.queryOrigem);
  const universalConfig = tentarDecifrarConexaoUniversal(connection);
  if (universalConfig) {
    return {
      query,
      tipo: String(connection.tipo),
      configSource: `Integrador #${map.id}`,
      universalConfig,
      config: {
        host: universalConfig.host,
        port: universalConfig.port,
        database: universalConfig.database,
        user: universalConfig.user,
        password: universalConfig.password,
        ssl: universalConfig.perfilTls !== "rede_privada",
      },
    };
  }
  return { query, tipo: String(connection.tipo), configSource: `Integrador #${map.id}`,
    universalConfig: null as UniversalDbConfig | null,
    config: { host: connection.host, port: Number(connection.porta), database: connection.banco, user: connection.usuario,
      password: Buffer.from(connection.senhaEncriptada, "base64").toString("utf8"), ssl: connection.ssl === "sim" } };
}

/** Gate específico do diagnóstico: admin E gestão explícita no proprietário, sem bypass global. */
export async function podeVerDiagnosticoBuscaConta(db: any, hospitalId: number, usuario?: UsuarioHospital): Promise<boolean> {
  if (!usuario || usuario.role !== "admin" || !Number.isSafeInteger(usuario.id) || usuario.id <= 0 || !Number.isSafeInteger(hospitalId)
    || hospitalId <= 0 || hospitalId === ESTABELECIMENTO_CENTRAL_SAFATLE) return false;
  try {
    const admins = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, usuario.id)).limit(2);
    if (admins.length !== 1 || admins[0].id !== usuario.id || admins[0].role !== "admin") return false;
    const permissions = await db.select({ userId: permissoesEstabelecimento.userId,
      estabelecimentoId: permissoesEstabelecimento.estabelecimentoId, podeGerenciar: permissoesEstabelecimento.podeGerenciar,
    }).from(permissoesEstabelecimento).where(and(eq(permissoesEstabelecimento.userId, usuario.id),
      eq(permissoesEstabelecimento.estabelecimentoId, hospitalId))).limit(2);
    return permissions.length === 1 && permissions[0].userId === usuario.id
      && permissions[0].estabelecimentoId === hospitalId && permissions[0].podeGerenciar === "sim";
  } catch { return false; }
}

export async function lerContaFabricaBanco(
  db: any,
  hospitalId: number,
  numeroConta: string,
  usuario?: UsuarioHospital,
  options?: { preferirBuscaAtendimento?: boolean }
) {
  const attempt = newRemoteAccountAttempt();
  let origin: Awaited<ReturnType<typeof configuracaoFabricaBanco>>;
  try { origin = await configuracaoFabricaBanco(db, hospitalId, options); }
  catch (error) {
    const safeMessages = [
      "Configure exatamente um mapeamento Busca Conta ativo para o hospital proprietário.",
      "Mapeamento Busca Conta incompleto ou de outro hospital.",
      "A conexão deve estar ativa, completa e pertencer ao hospital proprietário.",
    ];
    let safeMessage: string | undefined;
    try {
      const code = Object.getOwnPropertyDescriptor(error, "code")?.value;
      const message = Object.getOwnPropertyDescriptor(error, "message")?.value;
      if (code === "PRECONDITION_FAILED" && typeof message === "string" && safeMessages.includes(message)) safeMessage = message;
    } catch { /* hostile descriptors/prototypes never escape the safe response */ }
    if (safeMessage) throw new TRPCError({ code: "PRECONDITION_FAILED", message: safeMessage });
    throw new RemoteAccountReadError(REMOTE_ACCOUNT_READ_MESSAGE);
  }
  const params = [numeroConta.trim()];
  if (origin.universalConfig) {
    try {
      const res = await executarQueryUniversal(
        origin.universalConfig,
        origin.query,
        {
          numero_conta: params[0],
          numero_atendimento: params[0],
          numero_guia: params[0],
          termo: params[0],
          estabelecimento_id: String(hospitalId),
        },
        { maxRows: 2000, timeoutMs: 10_000, aplicarWrapperLimit: true }
      );
      return { dados: res.linhas, configSource: origin.configSource, fonteDados: "BANCO_REMOTO" as const };
    } catch (error) {
      const tlsMode = origin.universalConfig.tipo === "oracle" ? "unknown" as const
        : origin.universalConfig.perfilTls === "rede_privada" ? "disabled" as const : "enabled" as const;
      const details = classifyRemoteAccountError(error, {
        phase: "query",
        tlsMode,
        driver: origin.universalConfig.tipo,
      });
      const authorized = await podeVerDiagnosticoBuscaConta(db, hospitalId, usuario);
      throw new RemoteAccountReadError(REMOTE_ACCOUNT_READ_MESSAGE,
        authorized ? details : undefined, authorized ? attempt : undefined);
    }
  }
  // Validação lexical e dos binds no dialeto ANTES de conectar.
  try { compileReadOnlyAccountQuery(origin.query, params, origin.tipo === "postgresql" ? "postgres" : origin.tipo as "mysql" | "sqlserver" | "oracle"); }
  catch { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Busca Conta exige uma única consulta parametrizada somente leitura SELECT/WITH." }); }
  const driver = origin.tipo as "mysql" | "sqlserver" | "oracle" | "postgresql";
  const tlsMode = driver === "oracle" ? "unknown" as const : origin.config.ssl ? "enabled" as const : "disabled" as const;
  let connector: MysqlConnector | SqlServerConnector | OracleConnector | EasyVisionConnector | undefined;
  let phase: "connect" | "query" | "cleanup" = "connect";
  let failed = false;
  let failure: unknown;
  let capturedDetails: ReturnType<typeof sanitizeRemoteAccountDiagnostic> = null;
  let dados: any[] = [];
  let invalidResponse = false;
  try {
    connector = driver === "mysql" ? new MysqlConnector(origin.config)
      : driver === "sqlserver" ? new SqlServerConnector(origin.config)
        : driver === "oracle" ? new OracleConnector(origin.config) : new EasyVisionConnector(origin.config);
    if (typeof connector.executarQuerySomenteLeitura !== "function" || !await connector.conectar()) throw new Error("ORIGIN_UNAVAILABLE");
    phase = "query";
    dados = await connector.executarQuerySomenteLeitura(origin.query, params);
    if (!Array.isArray(dados) || dados.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
      invalidResponse = true;
      throw new Error("ORIGIN_INVALID_RESPONSE");
    }
  } catch (error) {
    failed = true; failure = error;
    if (phase === "connect") {
      try { capturedDetails = sanitizeRemoteAccountDiagnostic(connector?.getDiagnosticoBuscaConta?.()); }
      catch { /* getter failure cannot expose raw infrastructure */ }
    }
  }
  finally {
    try { await connector?.desconectar(); }
    catch (error) {
      // Cleanup não pode substituir o diagnóstico original do handshake.
      if (!failed) { failed = true; failure = error; phase = "cleanup"; }
    }
  }
  if (failed) {
    let details = capturedDetails ?? classifyRemoteAccountError(failure, { phase, tlsMode, driver });
    if (invalidResponse) details = { category: "INVALID_RESPONSE", tlsMode };
    const authorized = await podeVerDiagnosticoBuscaConta(db, hospitalId, usuario);
    throw new RemoteAccountReadError(phase === "cleanup" ? REMOTE_ACCOUNT_CLEANUP_MESSAGE : REMOTE_ACCOUNT_READ_MESSAGE,
      authorized ? details : undefined, authorized ? attempt : undefined);
  }
  return { dados, configSource: origin.configSource, fonteDados: "BANCO_REMOTO" as const };
}

/**
 * Busca em lote (ex.: por `numfatura` no Warleine) para a Esteira Ambulatorial.
 * Exige exatamente 1 query Universal ativa com "Busca Lote" no nome para o hospital.
 */
export async function lerLoteAmbulatorialFabricaBanco(
  db: any,
  hospitalId: number,
  numeroLote: string
) {
  const loteLimpo = numeroLote.trim();
  if (!loteLimpo) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Informe o número do lote / fatura para buscar no banco do hospital.",
    });
  }

  const maps = await db
    .select()
    .from(integracaoMapeamentos)
    .where(
      and(
        eq(integracaoMapeamentos.estabelecimentoId, hospitalId),
        eq(integracaoMapeamentos.ativo, "sim"),
        like(integracaoMapeamentos.nome, "%Busca Lote%")
      )
    );
  const universalMaps = maps.filter(
    (m: any) =>
      typeof m?.descricao === "string" &&
      m.descricao.includes(UNIVERSAL_QUERY_MARKER)
  );
  if (universalMaps.length !== 1) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Cadastre exatamente uma query ativa com 'Busca Lote' no nome no Integrador Universal para este hospital (ex.: Busca Lote Ambulatorial — Warleine).",
    });
  }

  const map = universalMaps[0];
  const connRows = await db
    .select()
    .from(integracaoConexoes)
    .where(
      and(
        eq(integracaoConexoes.id, map.conexaoOrigemId),
        eq(integracaoConexoes.ativo, "sim")
      )
    );
  const connection = connRows[0];
  if (
    !connection ||
    (connection.estabelecimentoId !== null &&
      Number(connection.estabelecimentoId) !== hospitalId)
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Conexão do lote não encontrada ou pertence a outro estabelecimento.",
    });
  }

  const universalConfig = tentarDecifrarConexaoUniversal(connection);
  if (!universalConfig) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "A conexão de Busca Lote deve estar cadastrada no cofre do Integrador Universal.",
    });
  }

  try {
    const res = await executarQueryUniversal(
      universalConfig,
      String(map.queryOrigem),
      {
        numero_lote: loteLimpo,
        numfatura: loteLimpo,
        numero_conta: loteLimpo,
        termo: loteLimpo,
        estabelecimento_id: String(hospitalId),
      },
      { maxRows: 25_000, timeoutMs: 30_000, aplicarWrapperLimit: true }
    );
    return {
      dados: res.linhas,
      totalLido: res.totalLido,
      truncado: res.truncado,
      duracaoMs: res.duracaoMs,
      configSource: `Integrador #${map.id} (${map.nome})`,
      fonteDados: "BANCO_REMOTO" as const,
    };
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        error instanceof Error
          ? error.message
          : "Falha ao consultar o lote no banco do hospital.",
    });
  }
}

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

/** Não usa ENV nem cache/query_config sem conexão proprietária. Configuração ambígua não autoriza origem. */
export async function configuracaoFabricaBanco(db: any, hospitalId: number) {
  const maps = await db.select().from(integracaoMapeamentos).where(and(
    eq(integracaoMapeamentos.estabelecimentoId, hospitalId), eq(integracaoMapeamentos.ativo, "sim"), like(integracaoMapeamentos.nome, "%Busca Conta%"),
  ));
  if (maps.length !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Configure exatamente um mapeamento Busca Conta ativo para o hospital proprietário." });
  const map = maps[0];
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
  return { query, tipo: String(connection.tipo), configSource: `Integrador #${map.id}`,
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

export async function lerContaFabricaBanco(db: any, hospitalId: number, numeroConta: string, usuario?: UsuarioHospital) {
  const attempt = newRemoteAccountAttempt();
  let origin: Awaited<ReturnType<typeof configuracaoFabricaBanco>>;
  try { origin = await configuracaoFabricaBanco(db, hospitalId); }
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

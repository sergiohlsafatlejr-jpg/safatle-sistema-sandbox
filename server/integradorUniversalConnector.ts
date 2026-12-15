import { isIP } from "node:net";
import pg from "pg";
import mysql from "mysql2/promise";
// @ts-expect-error mssql does not include bundled declaration files
import sql from "mssql";
import { OracleConnector } from "./connectors/OracleConnector";
import {
  classifyRemoteAccountError,
  type RemoteAccountDiagnosticDetails,
} from "./connectors/remoteAccountDiagnostic";
import type {
  UniversalPerfilTls,
  UniversalTipoBanco,
} from "../shared/integradorUniversal";

export type UniversalDbConfig = {
  tipo: UniversalTipoBanco;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  perfilTls: UniversalPerfilTls;
  caCertPem?: string | null;
};

export type UniversalConnectionTestResult = {
  status: "conectado" | "falha_conexao";
  duracaoMs: number;
  diagnostico: RemoteAccountDiagnosticDetails | null;
  mensagem: string;
};

export type UniversalQueryExecutionResult = {
  colunas: string[];
  linhas: Array<Record<string, unknown>>;
  totalLido: number;
  truncado: boolean;
  duracaoMs: number;
};

export type UniversalCatalogoTabela = {
  schema: string;
  tabela: string;
  tipo: string;
};

const CLEANUP_TIMEOUT_MS = 1500;

/**
 * Valida regras de host e TLS antes de abrir qualquer socket.
 * Em `sistema` e `ca_privada`, exige DNS (não IP literal) para validar o certificado.
 * Em `rede_privada`, permite IP fixo ou DNS interno (ex.: allowlist/VPN hospitalar).
 */
export function validarConfigRedeUniversal(config: UniversalDbConfig): void {
  const host = config.host.trim();
  if (!host || host.length > 253) {
    throw new Error("Host inválido para conexão.");
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("Porta TCP inválida.");
  }
  if (config.perfilTls === "sistema" || config.perfilTls === "ca_privada") {
    if (isIP(host)) {
      throw new Error(
        "Perfis TLS com verificação de certificado exigem hostname DNS (não IP literal). Para conexão por IP em rede privada/allowlist, selecione o perfil Rede Privada."
      );
    }
  }
  if (config.perfilTls === "ca_privada") {
    const pem = (config.caCertPem ?? "").replace(/\\n/g, "\n").trim();
    if (
      !pem.includes("-----BEGIN CERTIFICATE-----") ||
      !pem.includes("-----END CERTIFICATE-----")
    ) {
      throw new Error("Certificado CA privado em formato PEM inválido.");
    }
  }
}

/**
 * Extrai parâmetros nomeados `:param` fora de strings literais e comentários SQL.
 * Ignora casts PostgreSQL `::tipo`.
 */
export function extrairParametrosNomeados(querySql: string): string[] {
  const encontrados = new Set<string>();
  let i = 0;
  const len = querySql.length;
  while (i < len) {
    const ch = querySql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < len) {
        if (querySql[i] === quote) {
          if (querySql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (querySql.startsWith("--", i)) {
      while (i < len && querySql[i] !== "\n") i++;
      continue;
    }
    if (querySql.startsWith("/*", i)) {
      const end = querySql.indexOf("*/", i + 2);
      i = end >= 0 ? end + 2 : len;
      continue;
    }
    if (ch === ":" && querySql[i + 1] === ":") {
      i += 2;
      continue;
    }
    if (ch === ":" && /[A-Za-z_]/.test(querySql[i + 1] ?? "")) {
      const start = i + 1;
      i += 2;
      while (i < len && /[A-Za-z0-9_]/.test(querySql[i] ?? "")) i++;
      encontrados.add(querySql.slice(start, i));
      continue;
    }
    i++;
  }
  return Array.from(encontrados);
}

const FORBIDDEN_SQL_WORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "CREATE",
  "MERGE",
  "GRANT",
  "REVOKE",
  "EXEC",
  "EXECUTE",
  "CALL",
  "COPY",
  "PRAGMA",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "LOCK",
  "UNLOCK",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "PREPARE",
  "DEALLOCATE",
  "SHUTDOWN",
  "KILL",
]);

function stripLiteralsAndComments(querySql: string): string {
  let out = "";
  let i = 0;
  const len = querySql.length;
  while (i < len) {
    const ch = querySql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < len) {
        if (querySql[i] === quote) {
          if (querySql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      out += " ";
      continue;
    }
    if (querySql.startsWith("--", i)) {
      while (i < len && querySql[i] !== "\n") i++;
      out += " ";
      continue;
    }
    if (querySql.startsWith("/*", i)) {
      if (/[!+]/.test(querySql[i + 2] ?? "")) {
        throw new Error("Comentários executáveis ou hints não são permitidos.");
      }
      const end = querySql.indexOf("*/", i + 2);
      if (end < 0) throw new Error("Comentário SQL não fechado.");
      i = end + 2;
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function validarSelectSomenteLeituraUniversal(querySql: string): void {
  if (typeof querySql !== "string" || !querySql.trim() || querySql.includes("\0")) {
    throw new Error("Consulta SQL inválida ou vazia.");
  }
  const stripped = stripLiteralsAndComments(querySql).trim().replace(/;+\s*$/, "");
  if (!stripped) throw new Error("Consulta SQL vazia.");
  if (stripped.includes(";")) {
    throw new Error("Múltiplas instruções SQL não são permitidas.");
  }
  const firstWord = /^([A-Za-z_]+)/.exec(stripped)?.[1]?.toUpperCase();
  if (firstWord !== "SELECT" && firstWord !== "WITH") {
    throw new Error("Apenas consultas SELECT ou WITH somente leitura são permitidas.");
  }
  const wordRegex = /\b([A-Za-z_][A-Za-z0-9_]*)\b(\s*\()?/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(stripped)) !== null) {
    const word = match[1].toUpperCase();
    const isFuncCall = Boolean(match[2]);
    if (FORBIDDEN_SQL_WORDS.has(word)) {
      throw new Error(`Instrução SQL não permitida em modo somente leitura: ${word}.`);
    }
    if ((word === "TRUNCATE" || word === "REPLACE") && !isFuncCall) {
      throw new Error(`Instrução SQL não permitida em modo somente leitura: ${word}.`);
    }
  }
}

/**
 * Converte parâmetros nomeados `:nome` para placeholders nativos de cada dialeto
 * fora de strings/comentários, preservando casts `::tipo`, e valida modo somente leitura.
 */
export function compilarQueryUniversal(
  querySql: string,
  paramsMap: Record<string, unknown>,
  tipoBanco: UniversalTipoBanco
): { sqlPosicional: string; sqlDialeto: string; values: unknown[]; names?: string[] } {
  validarSelectSomenteLeituraUniversal(querySql);

  let sqlPosicional = "";
  let sqlDialeto = "";
  const valuesPosicional: unknown[] = [];
  const valuesDialeto: unknown[] = [];
  const names: string[] = [];
  const indexByName = new Map<string, number>();

  let i = 0;
  const len = querySql.length;
  while (i < len) {
    const ch = querySql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      while (i < len) {
        if (querySql[i] === quote) {
          if (querySql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      const chunk = querySql.slice(start, i);
      sqlPosicional += chunk;
      sqlDialeto += chunk;
      continue;
    }
    if (querySql.startsWith("--", i)) {
      const start = i;
      while (i < len && querySql[i] !== "\n") i++;
      const chunk = querySql.slice(start, i);
      sqlPosicional += chunk;
      sqlDialeto += chunk;
      continue;
    }
    if (querySql.startsWith("/*", i)) {
      const start = i;
      const end = querySql.indexOf("*/", i + 2);
      i = end >= 0 ? end + 2 : len;
      const chunk = querySql.slice(start, i);
      sqlPosicional += chunk;
      sqlDialeto += chunk;
      continue;
    }
    if (ch === ":" && querySql[i + 1] === ":") {
      sqlPosicional += "::";
      sqlDialeto += "::";
      i += 2;
      continue;
    }
    if (ch === ":" && /[A-Za-z_]/.test(querySql[i + 1] ?? "")) {
      const start = i + 1;
      i += 2;
      while (i < len && /[A-Za-z0-9_]/.test(querySql[i] ?? "")) i++;
      const nome = querySql.slice(start, i);
      if (!(nome in paramsMap) || paramsMap[nome] === undefined) {
        throw new Error(`Parâmetro obrigatório ausente: :${nome}`);
      }
      const val = paramsMap[nome];
      let idx = indexByName.get(nome);
      if (!idx) {
        valuesPosicional.push(val);
        idx = valuesPosicional.length;
        indexByName.set(nome, idx);
      }
      sqlPosicional += `$${idx}`;

      if (tipoBanco === "postgresql") {
        sqlDialeto += `$${idx}`;
      } else if (tipoBanco === "oracle") {
        sqlDialeto += `:${idx}`;
      } else if (tipoBanco === "mysql") {
        sqlDialeto += "?";
        valuesDialeto.push(val);
      } else if (tipoBanco === "sqlserver") {
        const paramName = `p${valuesDialeto.length + 1}`;
        sqlDialeto += `@${paramName}`;
        names.push(paramName);
        valuesDialeto.push(val);
      }
      continue;
    }
    // Compatibilidade com queries legadas de Busca Conta que usam $1 ou ?
    if (
      (ch === "$" && querySql[i + 1] === "1" && !/[0-9]/.test(querySql[i + 2] ?? "")) ||
      ch === "?"
    ) {
      const val =
        paramsMap.numero_conta ??
        paramsMap.termo ??
        paramsMap.numero_atendimento;
      if (val === undefined) {
        throw new Error("Parâmetro obrigatório ausente: informe um valor de busca.");
      }
      const nome = "__posicional_1";
      let idx = indexByName.get(nome);
      if (!idx) {
        valuesPosicional.push(val);
        idx = valuesPosicional.length;
        indexByName.set(nome, idx);
      }
      sqlPosicional += `$${idx}`;
      if (tipoBanco === "postgresql") {
        sqlDialeto += `$${idx}`;
      } else if (tipoBanco === "oracle") {
        sqlDialeto += `:${idx}`;
      } else if (tipoBanco === "mysql") {
        sqlDialeto += "?";
        valuesDialeto.push(val);
      } else if (tipoBanco === "sqlserver") {
        const paramName = `p${valuesDialeto.length + 1}`;
        sqlDialeto += `@${paramName}`;
        names.push(paramName);
        valuesDialeto.push(val);
      }
      i += ch === "$" ? 2 : 1;
      continue;
    }
    sqlPosicional += ch;
    sqlDialeto += ch;
    i++;
  }

  const cleanPos = sqlPosicional.trim().replace(/;+\s*$/, "");
  const cleanDialeto = sqlDialeto.trim().replace(/;+\s*$/, "");

  return {
    sqlPosicional: cleanPos,
    sqlDialeto: cleanDialeto,
    values:
      tipoBanco === "mysql" || tipoBanco === "sqlserver"
        ? valuesDialeto
        : valuesPosicional,
    names: tipoBanco === "sqlserver" ? names : undefined,
  };
}

function buildPgSsl(config: UniversalDbConfig): pg.ClientConfig["ssl"] {
  if (config.perfilTls === "rede_privada") return false;
  if (config.perfilTls === "ca_privada") {
    return {
      ca: (config.caCertPem ?? "").replace(/\\n/g, "\n").trim(),
      rejectUnauthorized: true,
      servername: config.host.trim(),
    };
  }
  return {
    rejectUnauthorized: true,
    servername: config.host.trim(),
  };
}

async function closePgClient(client: pg.Client): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.end(),
      new Promise<void>(resolve => {
        timer = setTimeout(() => {
          try {
            const conn = client as unknown as {
              connection?: { stream?: { destroy(): void } };
            };
            conn.connection?.stream?.destroy();
          } catch {
            // noop
          }
          resolve();
        }, CLEANUP_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // noop
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function testarConexaoUniversal(
  config: UniversalDbConfig
): Promise<UniversalConnectionTestResult> {
  const inicio = Date.now();
  try {
    validarConfigRedeUniversal(config);
  } catch (error) {
    return {
      status: "falha_conexao",
      duracaoMs: Date.now() - inicio,
      diagnostico: null,
      mensagem:
        error instanceof Error ? error.message : "Configuração de rede inválida.",
    };
  }

  const tlsMode =
    config.tipo === "oracle"
      ? ("unknown" as const)
      : config.perfilTls === "rede_privada"
        ? ("disabled" as const)
        : ("enabled" as const);

  try {
    if (config.tipo === "postgresql") {
      const client = new pg.Client({
        host: config.host.trim(),
        port: config.port,
        database: config.database.trim(),
        user: config.user.trim(),
        password: config.password,
        ssl: buildPgSsl(config),
        connectionTimeoutMillis: 6000,
        query_timeout: 6000,
        statement_timeout: 6000,
        application_name: "easyvision-integrador-universal",
      });
      let started = false;
      try {
        await client.connect();
        await client.query("BEGIN READ ONLY");
        started = true;
        await client.query("SELECT 1 AS ok");
      } finally {
        if (started) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // noop
          }
        }
        await closePgClient(client);
      }
    } else if (config.tipo === "mysql") {
      const conn = await mysql.createConnection({
        host: config.host.trim(),
        port: config.port,
        database: config.database.trim(),
        user: config.user.trim(),
        password: config.password,
        ssl:
          config.perfilTls === "rede_privada"
            ? undefined
            : {
                ...(config.perfilTls === "ca_privada" && config.caCertPem
                  ? { ca: config.caCertPem.replace(/\\n/g, "\n").trim() }
                  : {}),
                rejectUnauthorized: true,
              },
        connectTimeout: 6000,
        multipleStatements: false,
      });
      try {
        await conn.query("START TRANSACTION READ ONLY");
        await conn.query("SELECT 1 AS ok");
        await conn.rollback();
      } finally {
        await conn.end().catch(() => undefined);
      }
    } else if (config.tipo === "sqlserver") {
      const pool = new sql.ConnectionPool({
        user: config.user.trim(),
        password: config.password,
        database: config.database.trim(),
        server: config.host.trim(),
        port: config.port,
        options: {
          encrypt: config.perfilTls !== "rede_privada",
          trustServerCertificate: false,
          connectTimeout: 6000,
        },
      });
      try {
        await pool.connect();
        await pool.request().query("SELECT 1 AS ok");
      } finally {
        await pool.close().catch(() => undefined);
      }
    } else if (config.tipo === "oracle") {
      const connector = new OracleConnector({
        host: config.host.trim(),
        port: config.port,
        database: config.database.trim(),
        user: config.user.trim(),
        password: config.password,
      });
      try {
        const ok = await connector.conectar();
        if (!ok) {
          const diag = connector.getDiagnosticoBuscaConta();
          return {
            status: "falha_conexao",
            duracaoMs: Date.now() - inicio,
            diagnostico: diag,
            mensagem: "Não foi possível estabelecer conexão com o banco Oracle.",
          };
        }
        await connector.executarQuery("SELECT 1 AS ok FROM DUAL");
      } finally {
        await connector.desconectar().catch(() => undefined);
      }
    }

    return {
      status: "conectado",
      duracaoMs: Date.now() - inicio,
      diagnostico: null,
      mensagem: "Conexão somente leitura validada com sucesso.",
    };
  } catch (error) {
    const diagnostico = classifyRemoteAccountError(error, {
      phase: "connect",
      tlsMode,
      driver: config.tipo,
    });
    return {
      status: "falha_conexao",
      duracaoMs: Date.now() - inicio,
      diagnostico,
      mensagem: mensagemDiagnosticoAmigavel(diagnostico),
    };
  }
}

function mensagemDiagnosticoAmigavel(
  diag: RemoteAccountDiagnosticDetails | null
): string {
  switch (diag?.category) {
    case "DNS":
      return "Falha de DNS: hostname não encontrado.";
    case "TIMEOUT":
      return "Tempo limite excedido: verifique porta, firewall ou liberação do IP 187.77.250.29.";
    case "CONNECTION_REFUSED":
    case "CONNECTION_ERROR":
      return "Conexão recusada ou rede inacessível: verifique host, porta e allowlist.";
    case "TLS_CERT_ERROR":
    case "TLS_ERROR":
      return "Falha TLS/Certificado: confira o perfil TLS, DNS ou certificado CA.";
    case "AUTH_FAILED":
    case "PG_HBA_REJECTED":
      return "Falha de autenticação ou pg_hba: usuário, senha, banco ou IP não autorizado.";
    case "QUERY_ERROR":
      return "Erro ao executar consulta somente leitura na origem.";
    default:
      return "Falha ao conectar na origem. Verifique host, porta, credenciais e perfil TLS.";
  }
}

function aplicarLimitePreviewSql(
  sqlQuery: string,
  tipoBanco: UniversalTipoBanco,
  maxRows: number
): string {
  const limitPlusOne = maxRows + 1;
  if (tipoBanco === "postgresql" || tipoBanco === "mysql") {
    return `SELECT * FROM (${sqlQuery}) AS _ev_q LIMIT ${limitPlusOne}`;
  }
  if (tipoBanco === "sqlserver") {
    return `SELECT TOP (${limitPlusOne}) * FROM (${sqlQuery}) AS _ev_q`;
  }
  // Oracle 12c+
  return `SELECT * FROM (${sqlQuery}) _ev_q FETCH FIRST ${limitPlusOne} ROWS ONLY`;
}

export async function executarQueryUniversal(
  config: UniversalDbConfig,
  querySql: string,
  paramsMap: Record<string, unknown>,
  options: { maxRows: number; timeoutMs: number; aplicarWrapperLimit?: boolean }
): Promise<UniversalQueryExecutionResult> {
  const inicio = Date.now();
  validarConfigRedeUniversal(config);
  const compiled = compilarQueryUniversal(querySql, paramsMap, config.tipo);
  const finalSql = options.aplicarWrapperLimit
    ? aplicarLimitePreviewSql(compiled.sqlDialeto, config.tipo, options.maxRows)
    : compiled.sqlDialeto;

  let rawRows: Array<Record<string, unknown>> = [];

  if (config.tipo === "postgresql") {
    const client = new pg.Client({
      host: config.host.trim(),
      port: config.port,
      database: config.database.trim(),
      user: config.user.trim(),
      password: config.password,
      ssl: buildPgSsl(config),
      connectionTimeoutMillis: Math.min(options.timeoutMs, 10000),
      query_timeout: options.timeoutMs,
      statement_timeout: options.timeoutMs,
      application_name: "easyvision-integrador-universal",
    });
    let started = false;
    try {
      await client.connect();
      await client.query("BEGIN READ ONLY");
      started = true;
      const result = await client.query(finalSql, compiled.values);
      rawRows = (result.rows ?? []) as Array<Record<string, unknown>>;
    } finally {
      if (started) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // noop
        }
      }
      await closePgClient(client);
    }
  } else if (config.tipo === "mysql") {
    const conn = await mysql.createConnection({
      host: config.host.trim(),
      port: config.port,
      database: config.database.trim(),
      user: config.user.trim(),
      password: config.password,
      ssl:
        config.perfilTls === "rede_privada"
          ? undefined
          : {
              ...(config.perfilTls === "ca_privada" && config.caCertPem
                ? { ca: config.caCertPem.replace(/\\n/g, "\n").trim() }
                : {}),
              rejectUnauthorized: true,
            },
      connectTimeout: Math.min(options.timeoutMs, 10000),
      multipleStatements: false,
    });
    try {
      await conn.query("START TRANSACTION READ ONLY");
      const [rows] = compiled.values.length
        ? await conn.execute({ sql: finalSql, timeout: options.timeoutMs }, compiled.values)
        : await conn.query({ sql: finalSql, timeout: options.timeoutMs });
      rawRows = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
      await conn.rollback();
    } finally {
      await conn.end().catch(() => undefined);
    }
  } else if (config.tipo === "sqlserver") {
    const pool = new sql.ConnectionPool({
      user: config.user.trim(),
      password: config.password,
      database: config.database.trim(),
      server: config.host.trim(),
      port: config.port,
      requestTimeout: options.timeoutMs,
      options: {
        encrypt: config.perfilTls !== "rede_privada",
        trustServerCertificate: false,
        connectTimeout: Math.min(options.timeoutMs, 10000),
      },
    });
    try {
      await pool.connect();
      const request = pool.request();
      (compiled.names ?? []).forEach((name, index) => {
        const value = compiled.values[index];
        const type =
          typeof value === "number"
            ? sql.Float
            : typeof value === "boolean"
              ? sql.Bit
              : value instanceof Date
                ? sql.DateTime2
                : sql.NVarChar(sql.MAX);
        request.input(name, type, value);
      });
      const result = await request.query(finalSql);
      rawRows = (result.recordset ?? []) as Array<Record<string, unknown>>;
    } finally {
      await pool.close().catch(() => undefined);
    }
  } else if (config.tipo === "oracle") {
    const connector = new OracleConnector({
      host: config.host.trim(),
      port: config.port,
      database: config.database.trim(),
      user: config.user.trim(),
      password: config.password,
    });
    try {
      const ok = await connector.conectar();
      if (!ok) {
        throw new Error("Não foi possível conectar ao banco Oracle.");
      }
      rawRows = (
        compiled.values.length === 1
          ? await connector.executarQuerySomenteLeitura(
              compiled.sqlPosicional,
              compiled.values
            )
          : await connector.executarQuery(
              finalSql,
              compiled.values
            )
      ) as Array<Record<string, unknown>>;
    } finally {
      await connector.desconectar().catch(() => undefined);
    }
  }

  const truncado = rawRows.length > options.maxRows;
  const linhas = truncado ? rawRows.slice(0, options.maxRows) : rawRows;
  const colunas =
    linhas.length > 0 ? Object.keys(linhas[0]) : [];

  return {
    colunas,
    linhas,
    totalLido: linhas.length,
    truncado,
    duracaoMs: Date.now() - inicio,
  };
}

export async function listarCatalogoUniversal(
  config: UniversalDbConfig
): Promise<UniversalCatalogoTabela[]> {
  let querySql: string;
  if (config.tipo === "postgresql") {
    querySql = `SELECT table_schema AS "schema", table_name AS "tabela", table_type AS "tipo"
FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY table_schema, table_name`;
  } else if (config.tipo === "mysql") {
    querySql = `SELECT TABLE_SCHEMA AS \`schema\`, TABLE_NAME AS \`tabela\`, TABLE_TYPE AS \`tipo\`
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
ORDER BY TABLE_NAME`;
  } else if (config.tipo === "sqlserver") {
    querySql = `SELECT TABLE_SCHEMA AS [schema], TABLE_NAME AS [tabela], TABLE_TYPE AS [tipo]
FROM INFORMATION_SCHEMA.TABLES
ORDER BY TABLE_SCHEMA, TABLE_NAME`;
  } else {
    querySql = `SELECT OWNER AS "schema", TABLE_NAME AS "tabela", 'BASE TABLE' AS "tipo"
FROM ALL_TABLES
WHERE OWNER NOT IN ('SYS', 'SYSTEM', 'OUTLN', 'XDB')
ORDER BY OWNER, TABLE_NAME`;
  }

  const res = await executarQueryUniversal(config, querySql, {}, {
    maxRows: 300,
    timeoutMs: 8000,
    aplicarWrapperLimit: true,
  });

  return res.linhas
    .map(row => ({
      schema: String(row.schema ?? row.SCHEMA ?? ""),
      tabela: String(row.tabela ?? row.TABELA ?? ""),
      tipo: String(row.tipo ?? row.TIPO ?? "TABLE"),
    }))
    .filter(item => item.tabela.length > 0);
}

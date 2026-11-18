import mysql from "mysql2/promise";
import { logger } from "../_core/logger";
import { compilePositionalQuery, compileReadOnlyAccountQuery } from "./sqlQuerySafety";
import { classifyRemoteAccountError, RemoteAccountConnectorError, type RemoteAccountDiagnosticDetails } from "./remoteAccountDiagnostic";

export interface MysqlConnectorConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  ssl?: any;
}

export class MysqlConnector {
  private connection: mysql.Connection | null = null;
  private config: MysqlConnectorConfig;
  private diagnosticoBuscaConta: RemoteAccountDiagnosticDetails | null = null;

  constructor(config: MysqlConnectorConfig) {
    this.config = config;
  }

  getDiagnosticoBuscaConta(): RemoteAccountDiagnosticDetails | null {
    return this.diagnosticoBuscaConta;
  }

  private diagnosticar(error: unknown, phase: "connect" | "query" | "cleanup"): RemoteAccountConnectorError {
    this.diagnosticoBuscaConta = classifyRemoteAccountError(error, {
      phase, tlsMode: this.config.ssl ? "enabled" : "disabled", driver: "mysql",
    });
    return new RemoteAccountConnectorError(this.diagnosticoBuscaConta);
  }

  async conectar(): Promise<boolean> {
    this.diagnosticoBuscaConta = null;
    try {
      this.connection = await mysql.createConnection({
        host: this.config.host,
        port: this.config.port,
        database: this.config.database,
        user: this.config.user,
        password: this.config.password,
        // Retain configured CA/client material, but never disable verification.
        ssl: this.config.ssl
          ? { ...(typeof this.config.ssl === "object" ? this.config.ssl : {}), rejectUnauthorized: true }
          : undefined,
        multipleStatements: false,
        connectTimeout: 10000,
      });
      logger.info({ message: "Conexão MySQL estabelecida com sucesso" });
      return true;
    } catch (error) {
      this.diagnosticar(error, "connect");
      // Driver messages can contain credentials, SQL or data. Do not forward them.
      logger.error({ message: "Erro ao conectar ao MySQL" });
      return false;
    }
  }

  async desconectar(): Promise<void> {
    const connection = this.connection;
    this.connection = null;
    if (connection) {
      try {
        await connection.end();
      } catch (error) {
        logger.error({ message: "Erro ao desconectar do MySQL" });
        throw this.diagnosticar(error, "cleanup");
      }
    }
  }

  /** Use a dedicated connector, without a pre-existing legacy transaction. */
  async executarQuerySomenteLeitura(query: string, params: unknown[]): Promise<any[]> {
    const compiled = compileReadOnlyAccountQuery(query, params, "mysql");
    if (!this.connection) throw new Error("Conexão não estabelecida");
    const connection = this.connection;
    let principal: RemoteAccountConnectorError | null = null;
    let resultRows: any[] = [];
    try {
      await connection.query("START TRANSACTION READ ONLY");
      const [rows] = await connection.execute(compiled.sql, compiled.values);
      resultRows = Array.isArray(rows) ? rows : [rows];
    } catch (error) {
      logger.error({ message: "Falha na consulta MySQL somente leitura" });
      principal = this.diagnosticar(error, "query");
    } finally {
      try {
        await connection.rollback();
      } catch (error) {
        if (!principal) principal = this.diagnosticar(error, "cleanup");
        this.connection = null;
        try { connection.destroy(); } catch { /* preserve rollback diagnostic; never forward raw cleanup errors */ }
        logger.error({ message: "Falha ao encerrar transação MySQL somente leitura" });
      }
    }
    if (principal) {
      this.diagnosticoBuscaConta = principal.diagnostic;
      throw principal;
    }
    return resultRows;
  }

  async executarQuery(query: string, params: unknown[] = []): Promise<any[]> {
    if (!this.connection) throw new Error("Conexão não estabelecida");
    // Validate before reaching the transport. A bind without a value fails closed.
    const compiled = compilePositionalQuery(query, params, "mysql");
    try {
      // Legacy parameterless consumers may issue statements unsupported by prepare.
      const [rows] = compiled.values.length
        ? await this.connection.execute(compiled.sql, compiled.values)
        : await this.connection.query(compiled.sql);
      return Array.isArray(rows) ? rows : [rows];
    } catch {
      logger.error({ message: "Erro ao executar query no MySQL" });
      throw new Error("Falha ao executar consulta no MySQL.");
    }
  }
}

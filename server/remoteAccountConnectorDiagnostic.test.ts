import { beforeEach, describe, expect, it, vi } from "vitest";
import { inspect } from "node:util";

const mocks = vi.hoisted(() => ({
  pgConnect: vi.fn(), pgEnd: vi.fn(), pgQuery: vi.fn(), pgRelease: vi.fn(), pgPool: vi.fn(),
  mysqlConnect: vi.fn(), mysqlQuery: vi.fn(), mysqlExecute: vi.fn(), mysqlRollback: vi.fn(), mysqlEnd: vi.fn(), mysqlDestroy: vi.fn(),
  sqlPool: vi.fn(), sqlConnect: vi.fn(), sqlClose: vi.fn(), sqlRequest: vi.fn(), sqlInput: vi.fn(), sqlQuery: vi.fn(),
  oracleConnect: vi.fn(), oracleExecute: vi.fn(), oracleRollback: vi.fn(), oracleClose: vi.fn(), oracleInit: vi.fn(),
  info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(),
}));
vi.mock("pg", () => ({ default: { Pool: mocks.pgPool } }));
vi.mock("mysql2/promise", () => ({ default: { createConnection: mocks.mysqlConnect } }));
vi.mock("mssql", () => ({ default: {
  ConnectionPool: mocks.sqlPool, Float: "Float", Bit: "Bit", DateTime2: "DateTime2",
  VarBinary: () => "VarBinary", NVarChar: () => "NVarChar", MAX: -1,
} }));
vi.mock("oracledb", () => ({ default: {
  getConnection: mocks.oracleConnect, initOracleClient: mocks.oracleInit,
  OUT_FORMAT_OBJECT: 4002, oracleClientVersionString: undefined,
} }));
vi.mock("./_core/logger", () => ({ logger: {
  info: mocks.info, error: mocks.error, warn: mocks.warn, debug: mocks.debug,
} }));

import { EasyVisionConnector, descreverErroConexaoPostgres } from "./connectors/EasyVisionConnector";
import { MysqlConnector } from "./connectors/MysqlConnector";
import { SqlServerConnector } from "./connectors/SqlServerConnector";
import { OracleConnector } from "./connectors/OracleConnector";
import { classifyRemoteAccountError, RemoteAccountConnectorError, sanitizeRemoteAccountDiagnostic, type RemoteAccountDiagnosticDetails } from "./connectors/remoteAccountDiagnostic";

type Driver = "postgresql" | "mysql" | "sqlserver" | "oracle";
const secrets = ["SQL-SENTINEL-SELECT-patient", "HOST-SENTINEL.example.invalid", "USER-SENTINEL", "PASSWORD-SENTINEL", "PACIENTE-SENTINEL", "DATABASE-SENTINEL", "CONNECTION-SENTINEL"];
const rawText = secrets.join(" | ");
const config = { host: secrets[1], database: secrets[5], user: secrets[2], password: secrets[3], port: 1234, ssl: true };
const accountQuery = `SELECT numconta FROM contas /* ${secrets[0]} */ WHERE numconta = $1`;
const accountParams = [secrets[4]];
const rawError = (code?: string, message = rawText) => Object.assign(new Error(message), {
  ...(code ? { code } : {}), sql: secrets[0], host: secrets[1], user: secrets[2], password: secrets[3], patient: secrets[4],
});
function assertSafe(value: unknown) {
  const serialized = inspect(value, { depth: 10 }) + JSON.stringify(value);
  for (const secret of secrets) expect(serialized).not.toContain(secret);
}
function logs() {
  return [mocks.info.mock.calls, mocks.error.mock.calls, mocks.warn.mock.calls, mocks.debug.mock.calls];
}
function classify(error: unknown, driver: Driver = "postgresql", phase: "connect" | "query" | "cleanup" = "connect") {
  return classifyRemoteAccountError(error, { phase, tlsMode: "enabled", driver });
}
function connector(driver: Driver, ssl = true) {
  const options = { ...config, ssl };
  switch (driver) {
    case "postgresql": return new EasyVisionConnector(options);
    case "mysql": return new MysqlConnector(options);
    case "sqlserver": return new SqlServerConnector(options);
    case "oracle": return new OracleConnector(options);
  }
}
function failConnect(driver: Driver, error: unknown) {
  const connect = { postgresql: mocks.pgConnect, mysql: mocks.mysqlConnect, sqlserver: mocks.sqlConnect, oracle: mocks.oracleConnect }[driver];
  connect.mockRejectedValueOnce(error);
}
function failQuery(driver: Driver, error: unknown) {
  if (driver === "postgresql") mocks.pgQuery.mockImplementation(async (sql: string) => {
    if (sql === accountQuery) throw error;
    return { rows: [] };
  });
  if (driver === "mysql") mocks.mysqlExecute.mockRejectedValueOnce(error);
  if (driver === "sqlserver") mocks.sqlQuery.mockRejectedValueOnce(error);
  if (driver === "oracle") mocks.oracleExecute.mockImplementation(async (sql: string) => {
    if (sql !== "SET TRANSACTION READ ONLY") throw error;
    return { rows: [] };
  });
}
async function capture(operation: Promise<unknown>): Promise<RemoteAccountConnectorError> {
  try { await operation; } catch (error) {
    expect(error).toBeInstanceOf(RemoteAccountConnectorError);
    assertSafe(error);
    const safe = error as RemoteAccountConnectorError;
    expect(safe.message).toBe("Falha na operação do banco remoto.");
    expect(safe.stack).toBe("RemoteAccountConnectorError: Falha na operação do banco remoto.");
    expect(Object.hasOwn(safe, "cause")).toBe(false);
    return safe;
  }
  throw new Error("Expected a safe connector rejection");
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pgQuery.mockResolvedValue({ rows: [] });
  mocks.pgConnect.mockResolvedValue({ query: mocks.pgQuery, release: mocks.pgRelease });
  mocks.pgEnd.mockResolvedValue(undefined);
  mocks.pgPool.mockImplementation(() => ({ connect: mocks.pgConnect, end: mocks.pgEnd }));
  mocks.mysqlQuery.mockResolvedValue([[]]); mocks.mysqlExecute.mockResolvedValue([[]]);
  mocks.mysqlRollback.mockResolvedValue(undefined); mocks.mysqlEnd.mockResolvedValue(undefined);
  mocks.mysqlConnect.mockResolvedValue({ query: mocks.mysqlQuery, execute: mocks.mysqlExecute, rollback: mocks.mysqlRollback, end: mocks.mysqlEnd, destroy: mocks.mysqlDestroy });
  mocks.sqlConnect.mockResolvedValue(undefined); mocks.sqlClose.mockResolvedValue(undefined);
  mocks.sqlQuery.mockResolvedValue({ recordset: [] });
  mocks.sqlRequest.mockReturnValue({ input: mocks.sqlInput, query: mocks.sqlQuery });
  mocks.sqlPool.mockImplementation(() => ({ connect: mocks.sqlConnect, close: mocks.sqlClose, request: mocks.sqlRequest }));
  mocks.oracleExecute.mockResolvedValue({ rows: [] }); mocks.oracleRollback.mockResolvedValue(undefined); mocks.oracleClose.mockResolvedValue(undefined);
  mocks.oracleConnect.mockResolvedValue({ execute: mocks.oracleExecute, rollback: mocks.oracleRollback, close: mocks.oracleClose });
});

describe("closed remote account diagnostic classifier", () => {
  it.each([
    ["ENOTFOUND", "DNS"], ["EAI_AGAIN", "DNS"], ["ETIMEDOUT", "TIMEOUT"], ["ETIMEOUT", "TIMEOUT"],
    ["ECONNREFUSED", "CONNECTION_REFUSED"], ["ECONNRESET", "CONNECTION_ERROR"],
    ["28P01", "AUTH_FAILED"], ["28000", "AUTH_FAILED"],
    ["CERT_HAS_EXPIRED", "TLS_CERT_ERROR"], ["DEPTH_ZERO_SELF_SIGNED_CERT", "TLS_CERT_ERROR"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "TLS_CERT_ERROR"], ["ERR_SSL_WRONG_VERSION_NUMBER", "TLS_ERROR"],
  ] as const)("classifies %s without forwarding original fields", (code, category) => {
    const result = classify(rawError(code));
    expect(result.category).toBe(category);
    expect(result.tlsMode).toBe("enabled");
    if (["28P01", "28000"].includes(code)) expect(result.sqlState).toBe(code);
    if (["ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ETIMEOUT", "ECONNREFUSED", "ECONNRESET"].includes(code)) expect(result.networkCode).toBe(code);
    assertSafe(result);
  });

  it.each([
    ["mysql", { code: "ER_ACCESS_DENIED_ERROR", sqlState: "28000" }, "AUTH_FAILED"],
    ["sqlserver", { code: "ELOGIN" }, "AUTH_FAILED"],
    ["sqlserver", { code: "EREQUEST", originalError: { info: { number: 18456, message: rawText } } }, "AUTH_FAILED"],
    ["oracle", { errorNum: 1017 }, "AUTH_FAILED"], ["oracle", { code: "ORA-28000" }, "AUTH_FAILED"],
    ["oracle", { errorNum: 12170 }, "TIMEOUT"], ["oracle", { code: "ORA-12541" }, "CONNECTION_REFUSED"],
    ["oracle", { errorNum: 29024 }, "TLS_CERT_ERROR"],
    ["mysql", { code: "ER_PARSE_ERROR", sqlState: "42000" }, "QUERY_ERROR"],
    ["postgresql", { code: "42P01" }, "QUERY_ERROR"],
  ] as const)("supports known driver signals (%s)", (driver, fields, category) => {
    const result = classify(Object.assign(rawError(), fields), driver, "query");
    expect(result.category).toBe(category);
    assertSafe(result);
  });

  it.each([
    ["getaddrinfo ENOTFOUND " + rawText, "DNS"], ["connect ECONNREFUSED " + rawText, "CONNECTION_REFUSED"],
    ["Connection timeout " + rawText, "TIMEOUT"], ["password authentication failed for user " + rawText, "AUTH_FAILED"],
    ["The server does not support SSL connections " + rawText, "TLS_ERROR"],
  ] as const)("recognizes driver messages internally but does not return them", (message, category) => {
    const result = classify(rawError(undefined, message));
    expect(result.category).toBe(category);
    assertSafe(result);
  });

  it("traverses bounded common wrappers and cycles, not unrelated fields", () => {
    const wrapper: any = rawError("EREQUEST");
    wrapper.cause = { originalError: { code: "ENOTFOUND", cause: wrapper } };
    wrapper.unrelated = { code: "ECONNREFUSED" };
    expect(classify(wrapper).category).toBe("DNS");
    assertSafe(classify(wrapper));
    const deep = { cause: { cause: { cause: { cause: { code: "ENOTFOUND" } } } } };
    expect(classify(deep).category).toBe("UNKNOWN");
  });

  it("does not invoke accessors, toString or toJSON, even on hostile errors", () => {
    const bomb = vi.fn(() => { throw new Error(rawText); });
    const error = Object.create({ code: "ENOTFOUND" });
    Object.defineProperty(error, "message", { get: bomb });
    Object.defineProperty(error, "cause", { get: bomb });
    error.toString = bomb; error.toJSON = bomb;
    expect(classify(error).category).toBe("UNKNOWN");
    expect(bomb).not.toHaveBeenCalled();
    expect(classify(new Proxy({}, { getOwnPropertyDescriptor: bomb })).category).toBe("UNKNOWN");
  });

  it("handles hostile prototype traps and forged safe-error diagnostic accessors", () => {
    const trap = vi.fn(() => { throw new Error(rawText); });
    expect(classify(new Proxy({}, { getPrototypeOf: trap })).category).toBe("UNKNOWN");
    const forged = Object.create(RemoteAccountConnectorError.prototype);
    Object.defineProperty(forged, "diagnostic", { get: trap });
    expect(classify(forged).category).toBe("UNKNOWN");
    // Only the proxy prototype check invokes its trap; the diagnostic getter is not read.
    expect(trap).toHaveBeenCalledOnce();
  });

  it.each([undefined, null, rawText, 42, {}, { message: "x".repeat(8193) }])("handles unknown/non-error/oversized inputs safely", error => {
    expect(classify(error)).toEqual({ category: "UNKNOWN", tlsMode: "enabled" });
  });

  it("rejects arbitrary code-shaped strings, and makes cleanup the relevant phase", () => {
    const result = classify({ code: secrets[3], sqlState: "ZZZZZ", message: rawText }, "mysql", "query");
    expect(result).toEqual({ category: "QUERY_ERROR", tlsMode: "enabled" });
    expect(classify(rawError("ENOTFOUND"), "postgresql", "cleanup")).toEqual({ category: "CLEANUP_ERROR", tlsMode: "enabled", networkCode: "ENOTFOUND" });
    assertSafe(result);
  });
});

describe("PostgreSQL HBA strict origin extraction", () => {
  const hba = (host: string) => rawError("28000", `no pg_hba.conf entry for host "${host}", user "${secrets[2]}", database "${secrets[5]}", no encryption ${rawText}`);
  it.each(["192.0.2.7", "203.0.113.19", "2001:db8::1", "::1", "::ffff:192.0.2.7"])("extracts only a valid HBA IP: %s", ip => {
    expect(classify(hba(ip))).toEqual({ category: "PG_HBA_REJECTED", tlsMode: "enabled", sqlState: "28000", sourceIp: ip });
    assertSafe(classify(hba(ip)));
  });
  it.each([
    secrets[1], "0127.0.0.1", "192.000.2.1", "127.1", "0x7f000001", "999.0.0.1", "2001:db8::1%eth0",
    "[2001:db8::1]", "192.0.2.1\n", "192.0.2.1\0", "192.0.2.1\"suffix", "192.0.2.1 ", "", "2001::db8::1",
  ])("omits malformed/non-IP origins: %s", ip => {
    expect(classify(hba(ip)).category).toBe("PG_HBA_REJECTED");
    expect(classify(hba(ip))).not.toHaveProperty("sourceIp");
  });
  it("rejects multiple host clauses, wrappers with distinct HBA messages and non-anchored HBA", () => {
    expect(classify(rawError("28000", `no pg_hba.conf entry for host "192.0.2.1", host "192.0.2.2"`))).not.toHaveProperty("sourceIp");
    expect(classify({ cause: hba("192.0.2.1"), originalError: hba("192.0.2.2") })).not.toHaveProperty("sourceIp");
    expect(classify(rawError("28000", `prefix no pg_hba.conf entry for host "192.0.2.1"`)).category).toBe("AUTH_FAILED");
    expect(classify(hba("192.0.2.1"), "mysql")).not.toHaveProperty("sourceIp");
    expect(classify(rawError(undefined, 'error for host "192.0.2.1"'))).not.toHaveProperty("sourceIp");
  });
  it("supports explicit pg_hba rejection, while TLS remains configured attempt mode", () => {
    const error = rawError("28000", 'pg_hba.conf rejects connection for host "2001:db8::9", user "synthetic", SSL encryption');
    expect(classifyRemoteAccountError(error, { phase: "connect", tlsMode: "disabled", driver: "postgresql" })).toEqual({
      category: "PG_HBA_REJECTED", tlsMode: "disabled", sqlState: "28000", sourceIp: "2001:db8::9",
    });
  });
  it("legacy formatter never returns raw fallback or origin IP", () => {
    for (const error of [hba("192.0.2.1"), rawError(), null, { toString: () => { throw new Error(rawText); } }]) {
      expect(descreverErroConexaoPostgres(error)).toBe("Falha ao conectar ao PostgreSQL.");
    }
  });
});

describe("diagnostic trust boundary and safe connector error", () => {
  it.each([null, {}, { category: rawText, tlsMode: "enabled" }, { category: "DNS", tlsMode: rawText }, { category: "DNS" }])("rejects invalid category/mode", value => {
    expect(sanitizeRemoteAccountDiagnostic(value)).toBeNull();
  });
  it("copies only allowed own data fields into a new frozen object", () => {
    const details = { category: "PG_HBA_REJECTED", tlsMode: "unknown", sourceIp: "192.0.2.9", sqlState: "28000", networkCode: "ECONNREFUSED", message: rawText, cause: rawError(), query: secrets[0] };
    const safe = sanitizeRemoteAccountDiagnostic(details)!;
    expect(safe).toEqual({ category: "PG_HBA_REJECTED", tlsMode: "unknown", sourceIp: "192.0.2.9", sqlState: "28000", networkCode: "ECONNREFUSED" });
    expect(safe).not.toBe(details); expect(Object.isFrozen(safe)).toBe(true); assertSafe(safe);
    details.sourceIp = "192.0.2.10";
    expect(safe.sourceIp).toBe("192.0.2.9");
  });
  it("omits arbitrary SQLSTATE/network/IP without inspecting messages", () => {
    expect(sanitizeRemoteAccountDiagnostic({ category: "DNS", tlsMode: "enabled", networkCode: rawText, sqlState: "ZZZZZ", sourceIp: "192.0.2.1", message: 'no pg_hba.conf entry for host "192.0.2.1"' })).toEqual({ category: "DNS", tlsMode: "enabled" });
    expect(sanitizeRemoteAccountDiagnostic({ category: "PG_HBA_REJECTED", tlsMode: "enabled", sourceIp: "0192.0.2.1" })).toEqual({ category: "PG_HBA_REJECTED", tlsMode: "enabled" });
  });

  it.each(["192.000.2.1", "0x7f000001", "127.1", "192.0.2.1\n", "2001:db8::1%eth0", "[2001:db8::1]", secrets[1]])("sanitizer also rejects malformed HBA sourceIp: %s", sourceIp => {
    expect(sanitizeRemoteAccountDiagnostic({ category: "PG_HBA_REJECTED", tlsMode: "unknown", sourceIp })).toEqual({ category: "PG_HBA_REJECTED", tlsMode: "unknown" });
  });

  it("never invokes getters in sanitizer and strips arbitrary fields in error constructor", () => {
    const getter = vi.fn(() => rawText);
    const details = Object.defineProperty({ category: "QUERY_ERROR", tlsMode: "enabled" }, "sqlState", { get: getter });
    expect(sanitizeRemoteAccountDiagnostic(details)).toEqual({ category: "QUERY_ERROR", tlsMode: "enabled" });
    expect(getter).not.toHaveBeenCalled();
    const error = new RemoteAccountConnectorError({ ...details, tlsMode: "enabled", category: "QUERY_ERROR", message: rawText, cause: rawError() } as RemoteAccountDiagnosticDetails);
    assertSafe(error);
    expect(classifyRemoteAccountError(error, { phase: "query", tlsMode: "disabled", driver: "sqlserver" })).toEqual({ category: "QUERY_ERROR", tlsMode: "disabled" });
  });
});

describe.each(["postgresql", "mysql", "sqlserver", "oracle"] as const)("%s mocked connector diagnostics", driver => {
  it.each(["ENOTFOUND", "ETIMEDOUT", "ECONNREFUSED", "CERT_HAS_EXPIRED"])("stores only classification on connection failure: %s", code => {
    const remote = connector(driver);
    failConnect(driver, rawError(code));
    return remote.conectar().then(ok => {
      expect(ok).toBe(false);
      const expected = classify(rawError(code), driver);
      expect(remote.getDiagnosticoBuscaConta()).toEqual({ ...expected, tlsMode: driver === "oracle" ? "unknown" : "enabled" });
      assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
      if (remote instanceof EasyVisionConnector) assertSafe(remote.getUltimoErro());
    });
  });
  it("resets diagnostic before reconnecting, including successful reuse", async () => {
    const remote = connector(driver);
    expect(remote.getDiagnosticoBuscaConta()).toBeNull();
    failConnect(driver, rawError("ETIMEDOUT"));
    expect(await remote.conectar()).toBe(false);
    expect(remote.getDiagnosticoBuscaConta()?.category).toBe("TIMEOUT");
    await remote.desconectar();
    expect(await remote.conectar()).toBe(true);
    expect(remote.getDiagnosticoBuscaConta()).toBeNull();
    if (remote instanceof EasyVisionConnector) expect(remote.getUltimoErro()).toBeNull();
    await remote.desconectar(); assertSafe(logs());
  });
  it("classifies query errors without SQL, credentials or patient fields", async () => {
    const remote = connector(driver); expect(await remote.conectar()).toBe(true);
    failQuery(driver, rawError(driver === "postgresql" ? "42P01" : "EREQUEST"));
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic.category).toBe("QUERY_ERROR");
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    assertSafe(logs()); assertSafe(remote.getDiagnosticoBuscaConta());
    await remote.desconectar();
  });
  it("preserves nested network classification during query", async () => {
    const remote = connector(driver); await remote.conectar();
    failQuery(driver, { code: "EREQUEST", message: rawText, originalError: { cause: rawError("ECONNRESET") } });
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic.category).toBe("CONNECTION_ERROR");
    expect(error.diagnostic.networkCode).toBe("ECONNRESET");
    assertSafe(logs()); await remote.desconectar();
  });
  it("classifies disconnect cleanup without leaking driver error", async () => {
    const remote = connector(driver); await remote.conectar();
    ({ postgresql: mocks.pgEnd, mysql: mocks.mysqlEnd, sqlserver: mocks.sqlClose, oracle: mocks.oracleClose })[driver].mockRejectedValueOnce(rawError("ECONNRESET"));
    const error = await capture(remote.desconectar());
    expect(error.diagnostic.category).toBe("CLEANUP_ERROR");
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    assertSafe(logs());
    await remote.desconectar();
  });
  it("successful read path preserves bindings and read-only/rollback commands", async () => {
    const remote = connector(driver); await remote.conectar();
    expect(await remote.executarQuerySomenteLeitura(accountQuery, accountParams)).toEqual([]);
    expect(remote.getDiagnosticoBuscaConta()).toBeNull();
    if (driver === "postgresql") {
      expect(mocks.pgQuery.mock.calls.map(call => call[0])).toEqual(["SELECT 1", "BEGIN READ ONLY", "SET LOCAL statement_timeout = 300000", accountQuery, "ROLLBACK"]);
      expect(mocks.pgQuery).toHaveBeenCalledWith(accountQuery, accountParams);
      expect(mocks.pgRelease).toHaveBeenLastCalledWith(false);
    }
    if (driver === "mysql") {
      expect(mocks.mysqlQuery).toHaveBeenCalledWith("START TRANSACTION READ ONLY");
      expect(mocks.mysqlExecute).toHaveBeenCalledWith(accountQuery.replace("$1", "?"), accountParams);
      expect(mocks.mysqlRollback).toHaveBeenCalledOnce();
    }
    if (driver === "sqlserver") {
      expect(mocks.sqlInput).toHaveBeenCalledWith("safatle_p1", "NVarChar", accountParams[0]);
      expect(mocks.sqlQuery).toHaveBeenCalledWith(accountQuery.replace("$1", "@safatle_p1"));
    }
    if (driver === "oracle") {
      expect(mocks.oracleExecute).toHaveBeenCalledWith("SET TRANSACTION READ ONLY");
      expect(mocks.oracleExecute).toHaveBeenCalledWith(accountQuery.replace("$1", ":safatle_p1"), { safatle_p1: accountParams[0] }, { autoCommit: false, outFormat: 4002 });
      expect(mocks.oracleRollback).toHaveBeenCalledOnce();
    }
    assertSafe(logs()); await remote.desconectar();
  });
});

describe("checkout and rollback diagnostic preservation", () => {
  it("PostgreSQL checkout failure remains a safe network error", async () => {
    const remote = connector("postgresql"); await remote.conectar();
    mocks.pgConnect.mockRejectedValueOnce(rawError("ENOTFOUND"));
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic.category).toBe("DNS"); assertSafe(logs());
  });
  it.each(["postgresql", "mysql", "oracle"] as const)("%s rollback failure destroys/discards connection and remains safe", async driver => {
    const remote = connector(driver); await remote.conectar();
    if (driver === "postgresql") mocks.pgQuery.mockImplementation(async sql => { if (sql === "ROLLBACK") throw rawError("ECONNRESET"); return { rows: [] }; });
    if (driver === "mysql") mocks.mysqlRollback.mockRejectedValueOnce(rawError("ECONNRESET"));
    if (driver === "oracle") mocks.oracleRollback.mockRejectedValueOnce(rawError("ECONNRESET"));
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic.category).toBe("CLEANUP_ERROR");
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    if (driver === "postgresql") expect(mocks.pgRelease).toHaveBeenLastCalledWith(true);
    if (driver === "mysql") expect(mocks.mysqlDestroy).toHaveBeenCalledOnce();
    if (driver === "oracle") expect(mocks.oracleClose).toHaveBeenCalledOnce();
    assertSafe(logs());
  });
  it.each(["postgresql", "mysql", "oracle"] as const)("%s preserves query ECONNREFUSED over rollback ETIMEDOUT and discards", async driver => {
    const remote = connector(driver); await remote.conectar();
    if (driver === "postgresql") mocks.pgQuery.mockImplementation(async sql => {
      if (sql === accountQuery) throw rawError("ECONNREFUSED");
      if (sql === "ROLLBACK") throw rawError("ETIMEDOUT");
      return { rows: [] };
    });
    if (driver === "mysql") {
      failQuery(driver, rawError("ECONNREFUSED"));
      mocks.mysqlRollback.mockRejectedValueOnce(rawError("ETIMEDOUT"));
    }
    if (driver === "oracle") {
      failQuery(driver, rawError("ECONNREFUSED"));
      mocks.oracleRollback.mockRejectedValueOnce(rawError("ETIMEDOUT"));
    }
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CONNECTION_REFUSED", networkCode: "ECONNREFUSED", tlsMode: driver === "oracle" ? "unknown" : "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    if (driver === "postgresql") {
      expect(mocks.pgQuery).toHaveBeenCalledWith("ROLLBACK");
      expect(mocks.pgRelease).toHaveBeenLastCalledWith(true);
    }
    if (driver === "mysql") {
      expect(mocks.mysqlRollback).toHaveBeenCalledOnce();
      expect(mocks.mysqlDestroy).toHaveBeenCalledOnce();
      await expect(remote.executarQuerySomenteLeitura(accountQuery, accountParams)).rejects.toThrow("Conexão não estabelecida");
      await remote.desconectar();
      expect(mocks.mysqlEnd).not.toHaveBeenCalled();
      expect(mocks.mysqlExecute).toHaveBeenCalledOnce();
    }
    if (driver === "oracle") {
      expect(mocks.oracleRollback).toHaveBeenCalledOnce();
      expect(mocks.oracleClose).toHaveBeenCalledOnce();
      await expect(remote.executarQuerySomenteLeitura(accountQuery, accountParams)).rejects.toThrow("Conexão não estabelecida");
      await remote.desconectar();
      expect(mocks.oracleClose).toHaveBeenCalledOnce();
      expect(mocks.oracleExecute).toHaveBeenCalledTimes(2);
    }
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it("PostgreSQL triple failure preserves query ECONNREFUSED and attempts release with destroy=true", async () => {
    const remote = connector("postgresql"); await remote.conectar();
    mocks.pgQuery.mockImplementation(async sql => {
      if (sql === accountQuery) throw rawError("ECONNREFUSED");
      if (sql === "ROLLBACK") throw rawError("ETIMEDOUT");
      return { rows: [] };
    });
    mocks.pgRelease.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CONNECTION_REFUSED", networkCode: "ECONNREFUSED", tlsMode: "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    expect(mocks.pgQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mocks.pgRelease).toHaveBeenLastCalledWith(true);
    expect(mocks.pgRelease).toHaveBeenCalledTimes(2);
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it("PostgreSQL rollback ETIMEDOUT outranks release ECONNRESET after query success", async () => {
    const remote = connector("postgresql"); await remote.conectar();
    mocks.pgQuery.mockImplementation(async sql => {
      if (sql === "ROLLBACK") throw rawError("ETIMEDOUT");
      return { rows: [{ numconta: "SYNTHETIC" }] };
    });
    mocks.pgRelease.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CLEANUP_ERROR", networkCode: "ETIMEDOUT", tlsMode: "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    expect(mocks.pgQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mocks.pgRelease).toHaveBeenLastCalledWith(true);
    expect(mocks.pgRelease).toHaveBeenCalledTimes(2);
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it("PostgreSQL query ECONNREFUSED outranks release ECONNRESET after rollback success", async () => {
    const remote = connector("postgresql"); await remote.conectar();
    failQuery("postgresql", rawError("ECONNREFUSED"));
    mocks.pgRelease.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CONNECTION_REFUSED", networkCode: "ECONNREFUSED", tlsMode: "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    expect(mocks.pgQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mocks.pgRelease).toHaveBeenLastCalledWith(false);
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it.each(["mysql", "oracle"] as const)("%s triple failure preserves query diagnostic and keeps the connection discarded", async driver => {
    const remote = connector(driver); await remote.conectar();
    failQuery(driver, rawError("ECONNREFUSED"));
    if (driver === "mysql") {
      mocks.mysqlRollback.mockRejectedValueOnce(rawError("ETIMEDOUT"));
      mocks.mysqlDestroy.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    }
    if (driver === "oracle") {
      mocks.oracleRollback.mockRejectedValueOnce(rawError("ETIMEDOUT"));
      mocks.oracleClose.mockRejectedValueOnce(rawError("ECONNRESET"));
    }
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CONNECTION_REFUSED", networkCode: "ECONNREFUSED", tlsMode: driver === "oracle" ? "unknown" : "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    await expect(remote.executarQuerySomenteLeitura(accountQuery, accountParams)).rejects.toThrow("Conexão não estabelecida");
    await remote.desconectar();
    if (driver === "mysql") {
      expect(mocks.mysqlRollback).toHaveBeenCalledOnce();
      expect(mocks.mysqlDestroy).toHaveBeenCalledOnce();
      expect(mocks.mysqlEnd).not.toHaveBeenCalled();
    }
    if (driver === "oracle") {
      expect(mocks.oracleRollback).toHaveBeenCalledOnce();
      expect(mocks.oracleClose).toHaveBeenCalledOnce();
    }
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it.each(["mysql", "oracle"] as const)("%s secondary cleanup failure cannot leak or replace rollback diagnostic", async driver => {
    const remote = connector(driver); await remote.conectar();
    if (driver === "mysql") { mocks.mysqlRollback.mockRejectedValueOnce(rawError("ETIMEDOUT")); mocks.mysqlDestroy.mockImplementationOnce(() => { throw rawError("ECONNRESET"); }); }
    if (driver === "oracle") { mocks.oracleRollback.mockRejectedValueOnce(rawError("ETIMEDOUT")); mocks.oracleClose.mockRejectedValueOnce(rawError("ECONNRESET")); }
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toMatchObject({ category: "CLEANUP_ERROR", networkCode: "ETIMEDOUT" });
    assertSafe(logs());
  });
  it("PostgreSQL release error does not escape raw", async () => {
    const remote = connector("postgresql"); await remote.conectar();
    mocks.pgQuery.mockResolvedValue({ rows: [{ numconta: "SYNTHETIC" }] });
    mocks.pgRelease.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    const error = await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams));
    expect(error.diagnostic).toEqual({ category: "CLEANUP_ERROR", networkCode: "ECONNRESET", tlsMode: "enabled" });
    expect(remote.getDiagnosticoBuscaConta()).toEqual(error.diagnostic);
    expect(mocks.pgQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mocks.pgRelease).toHaveBeenLastCalledWith(false);
    assertSafe(remote.getDiagnosticoBuscaConta()); assertSafe(logs());
  });
  it("PostgreSQL connect cleanup cannot replace original HBA diagnosis or leak", async () => {
    const remote = connector("postgresql");
    mocks.pgConnect.mockRejectedValueOnce(rawError("28000", `no pg_hba.conf entry for host "192.0.2.17", user "${secrets[2]}"`));
    mocks.pgEnd.mockRejectedValueOnce(rawError("ECONNRESET"));
    expect(await remote.conectar()).toBe(false);
    expect(remote.getDiagnosticoBuscaConta()).toEqual({ category: "PG_HBA_REJECTED", tlsMode: "enabled", sqlState: "28000", sourceIp: "192.0.2.17" });
    if (remote instanceof EasyVisionConnector) expect(remote.getUltimoErro()).not.toContain("192.0.2.17");
    assertSafe(logs());
  });
  it("PostgreSQL failed handshake probe discards checkout before ending pool and preserves primary failure", async () => {
    const remote = connector("postgresql");
    mocks.pgQuery.mockRejectedValueOnce(rawError("ETIMEDOUT"));
    mocks.pgRelease.mockImplementationOnce(() => { throw rawError("ECONNRESET"); });
    expect(await remote.conectar()).toBe(false);
    expect(mocks.pgRelease).toHaveBeenCalledWith(true);
    expect(mocks.pgRelease).toHaveBeenCalledOnce();
    expect(mocks.pgEnd).toHaveBeenCalledOnce();
    expect(mocks.pgRelease.mock.invocationCallOrder[0]).toBeLessThan(mocks.pgEnd.mock.invocationCallOrder[0]);
    expect(remote.getDiagnosticoBuscaConta()).toEqual({ category: "TIMEOUT", networkCode: "ETIMEDOUT", tlsMode: "enabled" });
    assertSafe(logs());
  });
  it("Oracle optional Thick Mode initialization never logs raw errors", async () => {
    mocks.oracleInit.mockImplementationOnce(() => { throw rawError(); });
    const remote = connector("oracle"); expect(await remote.conectar()).toBe(true);
    expect(mocks.warn).toHaveBeenCalled(); assertSafe(logs());
  });
});

describe("TLS flags unchanged; diagnostic mode describes the configured attempt only", () => {
  it.each([true, false])("PostgreSQL retains legacy rejectUnauthorized:false (ssl=%s)", async ssl => {
    const remote = connector("postgresql", ssl); await remote.conectar();
    expect(mocks.pgPool.mock.calls[0][0].ssl).toEqual(ssl ? { rejectUnauthorized: false } : false);
    failQuery("postgresql", rawError("42P01"));
    expect((await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams))).diagnostic.tlsMode).toBe(ssl ? "enabled" : "disabled");
  });
  it("MySQL retains configured certificate material and verification true", async () => {
    const remote = new MysqlConnector({ ...config, ssl: { ca: "SYNTHETIC-CA", cert: "SYNTHETIC-CERT", key: "SYNTHETIC-KEY", rejectUnauthorized: false } });
    await remote.conectar();
    expect(mocks.mysqlConnect.mock.calls[0][0].ssl).toEqual({ ca: "SYNTHETIC-CA", cert: "SYNTHETIC-CERT", key: "SYNTHETIC-KEY", rejectUnauthorized: true });
    assertSafe(logs());
  });
  it.each([true, false])("MySQL ssl=%s remains verified when enabled", async ssl => {
    const remote = connector("mysql", ssl); await remote.conectar();
    expect(mocks.mysqlConnect.mock.calls[0][0].ssl).toEqual(ssl ? { rejectUnauthorized: true } : undefined);
    failQuery("mysql", rawError());
    expect((await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams))).diagnostic.tlsMode).toBe(ssl ? "enabled" : "disabled");
  });
  it.each([true, false])("SQL Server preserves encrypt and trustServerCertificate:false (ssl=%s)", async ssl => {
    const remote = connector("sqlserver", ssl); await remote.conectar();
    expect(mocks.sqlPool.mock.calls[0][0].options).toEqual({ encrypt: ssl, trustServerCertificate: false, connectTimeout: 10000 });
    failQuery("sqlserver", rawError());
    expect((await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams))).diagnostic.tlsMode).toBe(ssl ? "enabled" : "disabled");
  });
  it("Oracle keeps TLS unknown, with no transport configuration added", async () => {
    const remote = connector("oracle"); await remote.conectar();
    expect(Object.keys(mocks.oracleConnect.mock.calls[0][0]).sort()).toEqual(["connectString", "password", "user"]);
    failQuery("oracle", rawError("CERT_HAS_EXPIRED"));
    expect((await capture(remote.executarQuerySomenteLeitura(accountQuery, accountParams))).diagnostic.tlsMode).toBe("unknown");
    assertSafe(logs());
  });
});

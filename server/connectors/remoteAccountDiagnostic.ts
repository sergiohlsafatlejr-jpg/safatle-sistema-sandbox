import { isIP } from "node:net";

export type RemoteAccountDiagnosticDetails = {
  category: "DNS" | "TIMEOUT" | "CONNECTION_REFUSED" | "PG_HBA_REJECTED" |
    "AUTH_FAILED" | "TLS_CERT_ERROR" | "TLS_ERROR" | "QUERY_ERROR" |
    "CONNECTION_ERROR" | "CLEANUP_ERROR" | "INVALID_RESPONSE" | "UNKNOWN";
  sqlState?: string;
  networkCode?: string;
  sourceIp?: string;
  /** Configured mode of this attempt, not evidence of negotiated TLS. */
  tlsMode: "enabled" | "disabled" | "unknown";
};

type DiagnosticOptions = {
  phase: "connect" | "query" | "cleanup";
  tlsMode: RemoteAccountDiagnosticDetails["tlsMode"];
  driver: "postgresql" | "mysql" | "sqlserver" | "oracle";
};

const categories = new Set<RemoteAccountDiagnosticDetails["category"]>([
  "DNS", "TIMEOUT", "CONNECTION_REFUSED", "PG_HBA_REJECTED", "AUTH_FAILED",
  "TLS_CERT_ERROR", "TLS_ERROR", "QUERY_ERROR", "CONNECTION_ERROR",
  "CLEANUP_ERROR", "INVALID_RESPONSE", "UNKNOWN",
]);
// Deliberately closed sets: never copy an arbitrary driver code or a code-shaped value.
const sqlStates = new Set([
  "08001", "08003", "08004", "08006", "08007", "08P01", "28000", "28P01",
  "3D000", "3F000", "42501", "42601", "42703", "42P01", "42000", "42S02",
  "42S22", "HY000", "HYT00", "HYT01", "57014", "53300", "53400", "53200",
  "57P01", "57P02", "57P03", "40001", "40P01", "22000", "22001", "22003",
  "22007", "22012", "22023", "22P02", "23000", "23502", "23503", "23505",
]);
const networkCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ESOCKETTIMEDOUT", "ETIMEOUT",
  "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ESOCKET",
]);
const certificateCodes = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_REVOKED",
  "ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED",
]);
const tlsCodes = new Set([
  "ERR_SSL_WRONG_VERSION_NUMBER", "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
  "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION", "ERR_SSL_UNSUPPORTED_PROTOCOL",
  "ERR_TLS_HANDSHAKE_TIMEOUT", "ERR_SSL_TLSV1_ALERT_UNKNOWN_CA",
]);
const message = "Falha na operação do banco remoto.";

// Inspect only named own data properties; do not enumerate, stringify or invoke getters.
function own(value: unknown, key: string): unknown {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return undefined;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor ? descriptor.value : undefined;
  } catch { return undefined; }
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length <= 8192 ? value : undefined;
}
function strictIp(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 45 || !/^[0-9a-fA-F:.]+$/.test(value)) return undefined;
  // node:net rejects IPv4 octal/leading zeros; the character set also rejects zones,
  // whitespace, controls, hostnames, quotes and bracketed IPv6 literals.
  return isIP(value) ? value : undefined;
}
export function sanitizeRemoteAccountDiagnostic(details: unknown): RemoteAccountDiagnosticDetails | null {
  const category = own(details, "category");
  const tlsMode = own(details, "tlsMode");
  if (!categories.has(category as RemoteAccountDiagnosticDetails["category"]) ||
    (tlsMode !== "enabled" && tlsMode !== "disabled" && tlsMode !== "unknown")) return null;
  const result: RemoteAccountDiagnosticDetails = {
    category: category as RemoteAccountDiagnosticDetails["category"],
    tlsMode,
  };
  const state = own(details, "sqlState");
  const network = own(details, "networkCode");
  if (typeof state === "string" && sqlStates.has(state)) result.sqlState = state;
  if (typeof network === "string" && networkCodes.has(network)) result.networkCode = network;
  if (result.category === "PG_HBA_REJECTED") {
    const ip = strictIp(own(details, "sourceIp"));
    if (ip) result.sourceIp = ip;
  }
  return Object.freeze(result);
}

function sanitized(details: unknown): RemoteAccountDiagnosticDetails {
  return sanitizeRemoteAccountDiagnostic(details) || Object.freeze({ category: "UNKNOWN", tlsMode: "unknown" });
}

export class RemoteAccountConnectorError extends Error {
  readonly diagnostic: RemoteAccountDiagnosticDetails;

  constructor(diagnostic: RemoteAccountDiagnosticDetails) {
    super(message);
    this.name = "RemoteAccountConnectorError";
    this.diagnostic = sanitized(diagnostic);
    // No original error/cause or original stack, even if the error is serialized.
    this.stack = `${this.name}: ${message}`;
  }
}

export function classifyRemoteAccountError(error: unknown, options: DiagnosticOptions): RemoteAccountDiagnosticDetails {
  let isConnectorError = false;
  try { isConnectorError = error instanceof RemoteAccountConnectorError; } catch { /* hostile prototype trap */ }
  if (isConnectorError) {
    const diagnostic = sanitizeRemoteAccountDiagnostic(own(error, "diagnostic"));
    if (diagnostic) return sanitized({ ...diagnostic, tlsMode: options.tlsMode,
      ...(options.phase === "cleanup" ? { category: "CLEANUP_ERROR" } : {}) });
  }
  const codes: string[] = [];
  const messages: string[] = [];
  const numbers: number[] = [];
  const states: string[] = [];
  const seen = new Set<unknown>();
  const queue: Array<{ value: unknown; depth: number }> = [{ value: error, depth: 0 }];
  // Bounded common wrappers only. originalError.info is used by SQL Server.
  while (queue.length && seen.size < 8) {
    const { value, depth } = queue.shift()!;
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    const code = text(own(value, "code"));
    const state = text(own(value, "sqlState")) ?? text(own(value, "sqlstate"));
    const msg = text(own(value, "message"));
    const number = own(value, "number");
    const errorNum = own(value, "errorNum");
    if (code) codes.push(code);
    if (state && sqlStates.has(state)) states.push(state);
    if (options.driver === "postgresql" && code && sqlStates.has(code)) states.push(code);
    if (msg) messages.push(msg);
    if (typeof number === "number") numbers.push(number);
    if (typeof errorNum === "number") numbers.push(errorNum);
    if (depth < 3) {
      for (const key of ["cause", "originalError", "info"]) {
        const child = own(value, key);
        if (child && typeof child === "object") queue.push({ value: child, depth: depth + 1 });
      }
    }
  }
  const hasCode = (...values: string[]) => codes.some(code => values.includes(code));
  const hasMessage = (pattern: RegExp) => messages.some(msg => pattern.test(msg));
  const hbaMessages = options.driver === "postgresql"
    ? messages.filter(msg => /^(?:no pg_hba\.conf entry|pg_hba\.conf rejects connection)(?: for host |$)/.test(msg)) : [];
  let category: RemoteAccountDiagnosticDetails["category"];
  if (options.phase === "cleanup") category = "CLEANUP_ERROR";
  else if (hbaMessages.length) category = "PG_HBA_REJECTED";
  else if (hasCode("ENOTFOUND", "EAI_AGAIN") || hasMessage(/^getaddrinfo (?:ENOTFOUND|EAI_AGAIN)\b/)) category = "DNS";
  else if (codes.some(code => certificateCodes.has(code)) ||
    (options.driver === "oracle" && (hasCode("ORA-29024") || numbers.includes(29024))) ||
    hasMessage(/^(?:self[- ]signed certificate|certificate (?:has expired|verify failed)|unable to verify (?:the )?first certificate)/i)) category = "TLS_CERT_ERROR";
  else if (codes.some(code => tlsCodes.has(code)) ||
    hasMessage(/^(?:The server does not support SSL connections|SSL connection error|TLS handshake failed|SSL handshake failed)/i)) category = "TLS_ERROR";
  else if (hasCode("ETIMEDOUT", "ESOCKETTIMEDOUT", "ETIMEOUT") || states.some(state => state === "HYT00" || state === "HYT01" || state === "57014") ||
    hasMessage(/\b(?:timeout|timed out)\b/i) ||
    (options.driver === "oracle" && (hasCode("NJS-510", "ORA-12170") || numbers.includes(12170)))) category = "TIMEOUT";
  else if (hasCode("ECONNREFUSED") || hasMessage(/^connect ECONNREFUSED\b/) ||
    (options.driver === "oracle" && (hasCode("ORA-12541") || numbers.includes(12541)))) category = "CONNECTION_REFUSED";
  else if (states.some(state => state === "28000" || state === "28P01") ||
    (options.driver === "mysql" && hasCode("ER_ACCESS_DENIED_ERROR", "ER_DBACCESS_DENIED_ERROR")) ||
    (options.driver === "sqlserver" && (hasCode("ELOGIN") || numbers.includes(18456))) ||
    (options.driver === "oracle" && (hasCode("ORA-01017", "ORA-28000", "ORA-28001") || numbers.some(n => [1017, 28000, 28001].includes(n)))) ||
    hasMessage(/^(?:password authentication failed|Access denied for user|Login failed for user|ORA-01017:|ORA-28000:|ORA-28001:)/i)) category = "AUTH_FAILED";
  else if (codes.some(code => networkCodes.has(code)) || states.some(state => state.startsWith("08"))) category = "CONNECTION_ERROR";
  else if (!codes.length && !messages.length && !states.length && !numbers.length) category = "UNKNOWN";
  else category = options.phase === "query" ? "QUERY_ERROR" : "CONNECTION_ERROR";

  const result: RemoteAccountDiagnosticDetails = { category, tlsMode: options.tlsMode };
  if (states.length) result.sqlState = states[0];
  const network = codes.find(code => networkCodes.has(code));
  if (network) result.networkCode = network;
  if (category === "PG_HBA_REJECTED" && hbaMessages.length === 1) {
    const msg = hbaMessages[0];
    // Anchor to the recognized HBA clause and reject any ambiguous host clauses.
    const host = msg.match(/^(?:no pg_hba\.conf entry|pg_hba\.conf rejects connection) for host "([^"\r\n]+)"(?:,|$)/)?.[1];
    if (!/[\x00-\x1f\x7f]/.test(msg) && (msg.match(/\bhost\s*"/gi) || []).length === 1) {
      const ip = strictIp(host);
      if (ip) result.sourceIp = ip;
    }
  }
  return sanitized(result);
}

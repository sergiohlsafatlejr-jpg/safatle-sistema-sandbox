import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

const rootUrl = new URL("../../", import.meta.url);
const realRead = fs.readFile;
const realExec = childProcess.execFile;

let gitCalls = 0;
let fsCalls = 0;
let gitDirty = false;
const fakeRevision = "d".repeat(40);

async function syntheticGit(command, args) {
  gitCalls += 1;
  assert.equal(command, "git");
  if (args[0] === "rev-parse") {
    return { stdout: Buffer.from(`${fakeRevision}\n`), stderr: "" };
  }
  if (args[0] === "diff") {
    if (gitDirty) throw new Error("dirty_worktree");
    return { stdout: Buffer.from(""), stderr: "" };
  }
  if (args[0] === "show") {
    const relative = args[1].slice(args[1].indexOf(":") + 1);
    const bytes = await realRead(new URL(relative, rootUrl));
    return { stdout: bytes, stderr: "" };
  }
  throw new Error(`unexpected git args: ${args.join(" ")}`);
}

childProcess.execFile = Object.assign(
  (cmd, args, _opts, cb) => {
    syntheticGit(cmd, args).then(
      (r) => cb(null, r.stdout, ""),
      (e) => cb(e)
    );
  },
  { [promisify.custom]: syntheticGit }
);
fs.readFile = async (...args) => {
  fsCalls += 1;
  return realRead(...args);
};
syncBuiltinESMExports();

const beforeImport = { gitCalls, fsCalls };
const executor = await import("../../scripts/migrations/0148-relatorios-catalogo-restrita.mjs");
assert.deepEqual(
  { gitCalls, fsCalls },
  beforeImport,
  "import do executor 0148 deve ser 100% inerte"
);

test.after(() => {
  childProcess.execFile = realExec;
  fs.readFile = realRead;
  syncBuiltinESMExports();
});

const fingerprint = "e".repeat(64);
const canonicalTarget = (host = "tidb-sintetico.safatle.internal") => ({
  reference: "tidb-prod-ref-0148",
  host,
  databaseName: "safatle_portal",
  serverProduct: "tidb",
  serverVersion: "8.0.11-TiDB-v8.5.3",
  certificateFingerprint: fingerprint,
});

function createSyntheticCluster({ failAtStatement = -1, preExistingTable = false } = {}) {
  let nextConnId = 200;
  const tables = new Map();
  const columns = [];
  const indexes = [];
  if (preExistingTable) {
    tables.set(executor.NEW_TABLES[0], "BASE TABLE");
  }
  const ledger = [
    {
      id: 108,
      hash: executor.EXPECTED_ARTIFACT_HASHES["drizzle/0147_ciclo_fechamento_convenios_esteira.sql"],
      created_at: 1795005130058,
    },
  ];
  let executedCount = 0;
  let stagedLedger = null;

  return {
    get ledger() {
      return ledger;
    },
    createConnection: async (target = canonicalTarget()) => {
      const cid = ++nextConnId;
      return {
        async getIdentity() {
          return {
            tlsVerified: true,
            host: target.host,
            certificateFingerprint: target.certificateFingerprint,
            databaseName: target.databaseName,
            serverVersion: target.serverVersion,
            serverProduct: "tidb",
            connectionId: cid,
          };
        },
        async query(sql) {
          if (sql.includes("information_schema`.`tables")) {
            return {
              rows: [...tables.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([TABLE_NAME, TABLE_TYPE]) => ({
                TABLE_NAME,
                TABLE_TYPE,
              })),
            };
          }
          if (sql.includes("ledger layout")) {
            return {
              rows: [
                { COLUMN_NAME: "id", COLUMN_TYPE: "bigint unsigned", IS_NULLABLE: "NO" },
                { COLUMN_NAME: "hash", COLUMN_TYPE: "text", IS_NULLABLE: "NO" },
                { COLUMN_NAME: "created_at", COLUMN_TYPE: "bigint", IS_NULLABLE: "YES" },
              ],
            };
          }
          if (sql.includes("information_schema`.`columns")) {
            return { rows: structuredClone(columns).sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.ORDINAL_POSITION - b.ORDINAL_POSITION) };
          }
          if (sql.includes("information_schema`.`statistics")) {
            return { rows: structuredClone(indexes).sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.INDEX_NAME.localeCompare(b.INDEX_NAME) || a.SEQ_IN_INDEX - b.SEQ_IN_INDEX) };
          }
          if (sql.includes("FROM `__drizzle_migrations`")) {
            return { rows: structuredClone(stagedLedger ?? ledger) };
          }
          if (sql.startsWith("SELECT COUNT(*) AS row_count FROM")) {
            return { rows: [{ row_count: 0 }] };
          }
          throw new Error(`unexpected query: ${sql}`);
        },
        async execute(sql, params = []) {
          if (sql.startsWith("INSERT INTO `__drizzle_migrations`")) {
            stagedLedger = [
              ...ledger,
              { id: ledger.length + 108, hash: params[0], created_at: params[1] },
            ];
            return { affectedRows: 1 };
          }
          executedCount += 1;
          if (executedCount === failAtStatement) {
            throw new Error("synthetic_ddl_failure");
          }
          const createMatch = /^CREATE TABLE `(\w+)`/i.exec(sql);
          if (createMatch) {
            const tbl = createMatch[1];
            tables.set(tbl, "BASE TABLE");
            const spec = executor.EXPECTED_NEW_TABLE_COLUMNS[tbl];
            spec.forEach(([name, type, nullable, def], idx) => {
              columns.push({
                TABLE_NAME: tbl,
                ORDINAL_POSITION: idx + 1,
                COLUMN_NAME: name,
                COLUMN_TYPE: type,
                IS_NULLABLE: nullable ? "YES" : "NO",
                COLUMN_DEFAULT: def === "current_timestamp" ? "(now())" : def,
              });
            });
            for (const expectedIdx of executor.EXPECTED_INDEXES.filter(
              (i) => i.table === tbl && i.unique
            )) {
              expectedIdx.columns.forEach((col, seq) => {
                indexes.push({
                  TABLE_NAME: tbl,
                  INDEX_NAME: expectedIdx.name,
                  SEQ_IN_INDEX: seq + 1,
                  COLUMN_NAME: col,
                  NON_UNIQUE: 0,
                });
              });
            }
            return { affectedRows: 0 };
          }
          const idxMatch = /^CREATE (UNIQUE )?INDEX `(\w+)` ON `(\w+)` \(([^)]+)\);?$/i.exec(sql);
          if (idxMatch) {
            const [, isUq, idxName, tbl, colList] = idxMatch;
            colList
              .split(",")
              .map((s) => s.replace(/`/g, "").trim())
              .forEach((col, seq) => {
                indexes.push({
                  TABLE_NAME: tbl,
                  INDEX_NAME: idxName,
                  SEQ_IN_INDEX: seq + 1,
                  COLUMN_NAME: col,
                  NON_UNIQUE: isUq ? 0 : 1,
                });
              });
            return { affectedRows: 0 };
          }
          throw new Error(`unhandled DDL: ${sql}`);
        },
        async beginTransaction() {
          stagedLedger = structuredClone(ledger);
        },
        async commit() {
          if (stagedLedger) {
            ledger.splice(0, ledger.length, ...stagedLedger);
            stagedLedger = null;
          }
        },
        async rollback() {
          stagedLedger = null;
        },
        async close() {},
      };
    },
  };
}

function approvalManifest(target) {
  const now = Date.now();
  return {
    approvedBy: "Sergio",
    issue: 34,
    scope: [executor.MIGRATION_TAG],
    approvalRevision: fakeRevision,
    gitRevision: fakeRevision,
    exactSql: executor.EXPECTED_SQL_SHA256,
    canonicalTarget: target,
    authorization: {
      reference: "issue-34-comment-0148-auth",
      operator: "Sergio",
      operation: "applyRestricted0148",
      only0148: true,
    },
    reservation: {
      reference: "issue-34-comment-0148-res",
      issue: 34,
      status: "MIGRAÇÃO RESERVADA",
      exclusive: true,
      migrationTag: executor.MIGRATION_TAG,
      revision: fakeRevision,
      operator: "Sergio",
    },
    backupExceptionOrProof: {
      migrationTag: executor.MIGRATION_TAG,
      approvedBy: "Sergio",
      confirmed: true,
      confirmationReference: "backup-0148-proof",
      kind: "proof",
    },
    window: {
      issuedAt: now - 1000,
      expiresAt: now + 60_000,
    },
  };
}

test("atestação local confirma statements e hashes imutáveis da 0148", async () => {
  gitDirty = false;
  const att = await executor.loadRestricted0148Attestation();
  assert.equal(att.ok, true, JSON.stringify(att));
  assert.equal(att.exactSql, executor.EXPECTED_SQL_SHA256);
});

test("preflight bloqueia tabela preexistente ou worktree suja", async () => {
  const target = canonicalTarget("tidb-preexist-0148.safatle.internal");
  const cluster = createSyntheticCluster({ preExistingTable: true });
  const resPre = await executor.preflightRestricted0148({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => approvalManifest(target),
  });
  assert.equal(resPre.ok, false);
  assert.equal(resPre.reason, "target_table_already_exists");

  gitDirty = true;
  const clusterClean = createSyntheticCluster();
  const resDirty = await executor.preflightRestricted0148({
    canonicalTarget: target,
    createConnection: () => clusterClean.createConnection(target),
    readIssueApprovalManifest: async () => approvalManifest(target),
  });
  gitDirty = false;
  assert.equal(resDirty.ok, false);
});

test("preflight + apply executa DDLs uma única vez, valida em conexão independente e grava marker 0148", async () => {
  gitDirty = false;
  const target = canonicalTarget("tidb-apply-ok-0148.safatle.internal");
  const manifest = approvalManifest(target);
  const cluster = createSyntheticCluster();
  const pre = await executor.preflightRestricted0148({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true, JSON.stringify(pre));

  const applied = await executor.applyRestricted0148({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(applied.ok, true, JSON.stringify(applied));
  assert.equal(applied.ddlVerifiedCount, executor.EXPECTED_STATEMENT_HASHES.length);
  assert.equal(cluster.ledger.length, 2);
});

test("falha parcial em DDL interrompe imediatamente sem gravar marker nem permitir retry automático", async () => {
  gitDirty = false;
  const target = canonicalTarget("tidb-apply-fail-0148.safatle.internal");
  const manifest = approvalManifest(target);
  const cluster = createSyntheticCluster({ failAtStatement: 1 });
  const pre = await executor.preflightRestricted0148({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true);

  const failed = await executor.applyRestricted0148({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "synthetic_ddl_failure");
  assert.equal(cluster.ledger.length, 1);

  const retry = await executor.applyRestricted0148({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(retry.ok, false);
  assert.equal(retry.reason, "issued_single_use_preflight_required");
});

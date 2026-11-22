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
const executor = await import("../../scripts/migrations/0149-tabelas-convenios-restrita.mjs");
assert.deepEqual(
  { gitCalls, fsCalls },
  beforeImport,
  "import do executor 0149 deve ser 100% inerte"
);

test.after(() => {
  childProcess.execFile = realExec;
  fs.readFile = realRead;
  syncBuiltinESMExports();
});

const fingerprint = "e".repeat(64);
const canonicalTarget = (host = "tidb-sintetico.safatle.internal") => ({
  reference: "tidb-prod-ref-0149",
  host,
  databaseName: "safatle_portal",
  serverProduct: "tidb",
  serverVersion: "8.0.11-TiDB-v8.5.3",
  certificateFingerprint: fingerprint,
});

function createSyntheticCluster({ failAtStatement = -1, preExistingColumn = false } = {}) {
  let nextConnId = 300;
  const createdTables = new Set();
  const tables = new Map([
    ["convenios", "BASE TABLE"],
    ["estabelecimentos", "BASE TABLE"],
    ["tabelasPreco", "BASE TABLE"],
    ["catalogo_brasindice_simpro", "BASE TABLE"],
  ]);
  const columns = [
    { TABLE_NAME: "convenios", ORDINAL_POSITION: 1, COLUMN_NAME: "id", COLUMN_TYPE: "int(11)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "estabelecimentos", ORDINAL_POSITION: 1, COLUMN_NAME: "id", COLUMN_TYPE: "int(11)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "tabelasPreco", ORDINAL_POSITION: 1, COLUMN_NAME: "id", COLUMN_TYPE: "int(11)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "catalogo_brasindice_simpro", ORDINAL_POSITION: 1, COLUMN_NAME: "id", COLUMN_TYPE: "int(11)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "catalogo_brasindice_simpro", ORDINAL_POSITION: 2, COLUMN_NAME: "fonte", COLUMN_TYPE: "enum('brasindice','simpro','tnumm')", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "catalogo_brasindice_simpro", ORDINAL_POSITION: 3, COLUMN_NAME: "codigo", COLUMN_TYPE: "varchar(64)", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
    { TABLE_NAME: "catalogo_brasindice_simpro", ORDINAL_POSITION: 4, COLUMN_NAME: "vigencia_inicio", COLUMN_TYPE: "date", IS_NULLABLE: "NO", COLUMN_DEFAULT: null },
  ];
  if (preExistingColumn) {
    columns.push({
      TABLE_NAME: "estabelecimentos",
      ORDINAL_POSITION: 2,
      COLUMN_NAME: "uf",
      COLUMN_TYPE: "varchar(2)",
      IS_NULLABLE: "YES",
      COLUMN_DEFAULT: "GO",
    });
  }
  const indexes = [
    { TABLE_NAME: "convenios", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
    { TABLE_NAME: "estabelecimentos", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
    { TABLE_NAME: "tabelasPreco", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
    { TABLE_NAME: "catalogo_brasindice_simpro", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
  ];
  const ledger = [
    {
      id: 108,
      hash: "30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8",
      created_at: 1795005130058,
    },
    {
      id: 109,
      hash: executor.EXPECTED_ARTIFACT_HASHES["drizzle/0148_central_relatorios_e_catalogo_tiss.sql"],
      created_at: 1795218448268,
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
              rows: [...tables.entries()]
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([TABLE_NAME, TABLE_TYPE]) => ({ TABLE_NAME, TABLE_TYPE })),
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
            return {
              rows: structuredClone(columns).sort(
                (a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.ORDINAL_POSITION - b.ORDINAL_POSITION
              ),
            };
          }
          if (sql.includes("information_schema`.`statistics")) {
            return {
              rows: structuredClone(indexes).sort(
                (a, b) =>
                  a.TABLE_NAME.localeCompare(b.TABLE_NAME) ||
                  a.INDEX_NAME.localeCompare(b.INDEX_NAME) ||
                  a.SEQ_IN_INDEX - b.SEQ_IN_INDEX
              ),
            };
          }
          if (sql.includes("FROM `__drizzle_migrations`")) {
            return { rows: structuredClone(stagedLedger ?? ledger) };
          }
          const countMatch = /SELECT COUNT\(\*\) AS row_count FROM `(\w+)`/.exec(sql);
          if (countMatch) {
            assert.equal(createdTables.has(countMatch[1]), true);
            return { rows: [{ row_count: 0 }] };
          }
          throw new Error(`unexpected query: ${sql}`);
        },
        async execute(sql, params = []) {
          if (sql.startsWith("INSERT INTO `__drizzle_migrations`")) {
            stagedLedger = [
              ...ledger,
              { id: 110, hash: params[0], created_at: params[1] },
            ];
            return { affectedRows: 1 };
          }
          executedCount += 1;
          if (executedCount === failAtStatement) {
            throw new Error("synthetic_ddl_failure");
          }
          const createMatch = /^CREATE TABLE `(\w+)`/.exec(sql);
          if (createMatch) {
            const tbl = createMatch[1];
            createdTables.add(tbl);
            tables.set(tbl, "BASE TABLE");
            const expectedCols = executor.EXPECTED_NEW_TABLE_COLUMNS[tbl];
            expectedCols.forEach(([name, type, nullable, def], idx) => {
              columns.push({
                TABLE_NAME: tbl,
                ORDINAL_POSITION: idx + 1,
                COLUMN_NAME: name,
                COLUMN_TYPE: type,
                IS_NULLABLE: nullable ? "YES" : "NO",
                COLUMN_DEFAULT: def === "current_timestamp" ? "(now())" : def,
              });
            });
            for (const expIdx of executor.EXPECTED_INDEXES.filter((i) => i.table === tbl && i.unique)) {
              expIdx.columns.forEach((col, i) => {
                indexes.push({
                  TABLE_NAME: tbl,
                  INDEX_NAME: expIdx.name,
                  SEQ_IN_INDEX: i + 1,
                  COLUMN_NAME: col,
                  NON_UNIQUE: 0,
                });
              });
            }
            return { affectedRows: 0 };
          }
          const alterMatch = /^ALTER TABLE `(\w+)` ADD `(\w+)` ([^;]+);?$/.exec(sql);
          if (alterMatch) {
            const [, tbl, col, rest] = alterMatch;
            const notNull = /\bNOT NULL\b/i.test(rest);
            const defMatch = /\bDEFAULT\s+('[^']*'|\d+(?:\.\d+)?)/i.exec(rest);
            const rawType = rest
              .replace(/\s+DEFAULT\s+('[^']*'|\d+(?:\.\d+)?)/i, "")
              .replace(/\s+NOT NULL/i, "")
              .trim();
            const nextPos = columns.filter((c) => c.TABLE_NAME === tbl).length + 1;
            columns.push({
              TABLE_NAME: tbl,
              ORDINAL_POSITION: nextPos,
              COLUMN_NAME: col,
              COLUMN_TYPE: rawType,
              IS_NULLABLE: notNull ? "NO" : "YES",
              COLUMN_DEFAULT: defMatch ? defMatch[1] : null,
            });
            return { affectedRows: 0 };
          }
          const idxMatch = /^CREATE INDEX `(\w+)` ON `(\w+)` \(([^)]+)\);?$/.exec(sql);
          if (idxMatch) {
            const [, idxName, tbl, colList] = idxMatch;
            colList
              .split(",")
              .map((s) => s.replace(/`/g, "").trim())
              .forEach((col, i) => {
                indexes.push({
                  TABLE_NAME: tbl,
                  INDEX_NAME: idxName,
                  SEQ_IN_INDEX: i + 1,
                  COLUMN_NAME: col,
                  NON_UNIQUE: 1,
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
      reference: "issue-34-comment-0149-auth",
      operator: "Sergio",
      operation: "applyRestricted0149",
      only0149: true,
    },
    reservation: {
      reference: "issue-34-comment-0149-res",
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
      confirmationReference: "backup-0149-proof",
      kind: "proof",
    },
    window: {
      issuedAt: now - 1_000,
      expiresAt: now + 120_000,
    },
  };
}

test("atestação local confirma os 15 statements e hashes imutáveis da 0149", async () => {
  const att = await executor.loadRestricted0149Attestation();
  assert.equal(att.ok, true);
  assert.equal(att.exactSql, executor.EXPECTED_SQL_SHA256);
  assert.equal(att.gitRevision, fakeRevision);
  assert.equal(executor.EXPECTED_STATEMENT_HASHES.length, 15);
});

test("preflight bloqueia coluna preexistente ou worktree suja", async () => {
  const target = canonicalTarget("preexist-0149.safatle.internal");
  const cluster = createSyntheticCluster({ preExistingColumn: true });
  const res = await executor.preflightRestricted0149({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => approvalManifest(target),
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "target_column_already_exists");

  gitDirty = true;
  try {
    const cleanCluster = createSyntheticCluster();
    const dirtyRes = await executor.preflightRestricted0149({
      canonicalTarget: target,
      createConnection: () => cleanCluster.createConnection(target),
      readIssueApprovalManifest: async () => approvalManifest(target),
    });
    assert.equal(dirtyRes.ok, false);
  } finally {
    gitDirty = false;
  }
});

test("preflight + apply executa 15 DDLs uma única vez, valida em conexão independente e grava marker 0149", async () => {
  const target = canonicalTarget("apply-0149-ok.safatle.internal");
  const cluster = createSyntheticCluster();
  const manifest = approvalManifest(target);

  const pre = await executor.preflightRestricted0149({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true, `preflight falhou: ${pre.reason}`);

  const applied = await executor.applyRestricted0149({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(applied.ok, true, `apply falhou: ${applied.reason}`);
  assert.equal(applied.phase, "complete");
  assert.equal(applied.ddlCount, 15);
  assert.equal(applied.ddlVerifiedCount, 15);
  assert.equal(cluster.ledger.length, 3);
  assert.equal(cluster.ledger[2].hash, executor.EXPECTED_SQL_SHA256);

  const reuse = await executor.applyRestricted0149({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(reuse.ok, false);
  assert.equal(reuse.reason, "issued_single_use_preflight_required");
});

test("falha parcial em DDL interrompe imediatamente sem gravar marker nem permitir retry automático", async () => {
  const target = canonicalTarget("fail-0149-mid.safatle.internal");
  const cluster = createSyntheticCluster({ failAtStatement: 5 });
  const manifest = approvalManifest(target);

  const pre = await executor.preflightRestricted0149({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true);

  const failed = await executor.applyRestricted0149({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.phase, "ddl");
  assert.equal(failed.ddlCount, 5);
  assert.equal(failed.ddlVerifiedCount, 4);
  assert.equal(failed.ddlOutcomeUncertain, true);
  assert.equal(failed.noRetry, true);
  assert.equal(cluster.ledger.length, 2);
});

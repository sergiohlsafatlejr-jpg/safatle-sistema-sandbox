import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { promisify } from "node:util";

const rootUrl = new URL("../../", import.meta.url);
const realRead = fs.readFile;
const realExec = childProcess.execFile;
const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");

let gitCalls = 0;
let fsCalls = 0;
let gitDirty = false;
const fakeRevision = "b".repeat(40);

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
const executor = await import("../../scripts/migrations/0147-ciclo-fechamento-restrita.mjs");
assert.deepEqual(
  { gitCalls, fsCalls },
  beforeImport,
  "import do executor 0147 deve ser 100% inerte"
);

test.after(() => {
  childProcess.execFile = realExec;
  fs.readFile = realRead;
  syncBuiltinESMExports();
});

const fingerprint = "c".repeat(64);
const canonicalTarget = (host = "tidb-sintetico.safatle.internal") => ({
  reference: "tidb-prod-ref-0147",
  host,
  databaseName: "safatle_portal",
  serverProduct: "tidb",
  serverVersion: "8.0.11-TiDB-v8.5.3",
  certificateFingerprint: fingerprint,
});

function createSyntheticCluster({ failAtStatement = -1, preExistingColumn = false } = {}) {
  let nextConnId = 100;
  let newTableCreated = false;
  const tables = new Map([
    ["convenios", "BASE TABLE"],
    ["fabrica_contas", "BASE TABLE"],
  ]);
  const columns = [
    {
      TABLE_NAME: "convenios",
      ORDINAL_POSITION: 1,
      COLUMN_NAME: "id",
      COLUMN_TYPE: "int(11)",
      IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null,
    },
    {
      TABLE_NAME: "convenios",
      ORDINAL_POSITION: 2,
      COLUMN_NAME: "nome",
      COLUMN_TYPE: "varchar(255)",
      IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null,
    },
    {
      TABLE_NAME: "fabrica_contas",
      ORDINAL_POSITION: 1,
      COLUMN_NAME: "id",
      COLUMN_TYPE: "int(11)",
      IS_NULLABLE: "NO",
      COLUMN_DEFAULT: null,
    },
  ];
  if (preExistingColumn) {
    columns.push({
      TABLE_NAME: "convenios",
      ORDINAL_POSITION: 3,
      COLUMN_NAME: "modo_fechamento",
      COLUMN_TYPE: "enum('mes_civil','regra_fixa','calendario_mensal')",
      IS_NULLABLE: "NO",
      COLUMN_DEFAULT: "mes_civil",
    });
  }
  const indexes = [
    { TABLE_NAME: "convenios", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
    { TABLE_NAME: "fabrica_contas", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
  ];
  const ledger = [
    {
      id: 106,
      hash: "cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1",
      created_at: 1793720945369,
    },
    {
      id: 107,
      hash: executor.EXPECTED_ARTIFACT_HASHES["drizzle/0146_painel_bi_personalizado.sql"],
      created_at: 1794400248375,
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
              rows: [...tables.entries()].map(([TABLE_NAME, TABLE_TYPE]) => ({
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
            return { rows: structuredClone(columns) };
          }
          if (sql.includes("information_schema`.`statistics")) {
            return { rows: structuredClone(indexes) };
          }
          if (sql.includes("FROM `__drizzle_migrations`")) {
            return { rows: structuredClone(stagedLedger ?? ledger) };
          }
          if (sql.includes("SELECT COUNT(*) AS row_count")) {
            assert.equal(newTableCreated, true);
            return { rows: [{ row_count: 0 }] };
          }
          throw new Error(`unexpected query: ${sql}`);
        },
        async execute(sql, params = []) {
          if (sql.startsWith("INSERT INTO `__drizzle_migrations`")) {
            stagedLedger = [
              ...ledger,
              { id: 108, hash: params[0], created_at: params[1] },
            ];
            return { affectedRows: 1 };
          }
          executedCount += 1;
          if (executedCount === failAtStatement) {
            throw new Error("synthetic_ddl_failure");
          }
          if (sql.startsWith("CREATE TABLE `convenio_calendario_fechamento`")) {
            newTableCreated = true;
            tables.set("convenio_calendario_fechamento", "BASE TABLE");
            const defs = [
              ["id", "int", "NO", null],
              ["convenio_id", "int", "NO", null],
              ["estabelecimento_id", "int", "YES", null],
              ["competencia", "varchar(7)", "NO", null],
              ["janela", "int", "NO", "1"],
              ["data_inicio_periodo", "date", "YES", null],
              ["data_fechamento", "date", "NO", null],
              ["observacao", "varchar(255)", "YES", null],
              ["atualizado_por_id", "int", "YES", null],
              ["created_at", "timestamp", "NO", "(now())"],
              ["updated_at", "timestamp", "NO", "(now())"],
            ];
            defs.forEach(([name, type, nullable, def], idx) => {
              columns.push({
                TABLE_NAME: "convenio_calendario_fechamento",
                ORDINAL_POSITION: idx + 1,
                COLUMN_NAME: name,
                COLUMN_TYPE: type,
                IS_NULLABLE: nullable,
                COLUMN_DEFAULT: def,
              });
            });
            indexes.push(
              { TABLE_NAME: "convenio_calendario_fechamento", INDEX_NAME: "PRIMARY", SEQ_IN_INDEX: 1, COLUMN_NAME: "id", NON_UNIQUE: 0 },
              { TABLE_NAME: "convenio_calendario_fechamento", INDEX_NAME: "uq_conv_cal_fechamento", SEQ_IN_INDEX: 1, COLUMN_NAME: "convenio_id", NON_UNIQUE: 0 },
              { TABLE_NAME: "convenio_calendario_fechamento", INDEX_NAME: "uq_conv_cal_fechamento", SEQ_IN_INDEX: 2, COLUMN_NAME: "competencia", NON_UNIQUE: 0 },
              { TABLE_NAME: "convenio_calendario_fechamento", INDEX_NAME: "uq_conv_cal_fechamento", SEQ_IN_INDEX: 3, COLUMN_NAME: "janela", NON_UNIQUE: 0 }
            );
            return { affectedRows: 0 };
          }
          const alterMatch = /^ALTER TABLE `(\w+)` ADD `(\w+)` ([^;]+);$/.exec(sql);
          if (alterMatch) {
            const [, tbl, col, rest] = alterMatch;
            const notNull = /\bNOT NULL\b/i.test(rest);
            const defMatch = /\bDEFAULT\s+('[^']*'|\d+)/i.exec(rest);
            const rawType = rest.replace(/\s+DEFAULT\s+('[^']*'|\d+)/i, "").replace(/\s+NOT NULL/i, "").trim();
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
          const idxMatch = /^CREATE INDEX `(\w+)` ON `(\w+)` \(([^)]+)\);$/.exec(sql);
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
      reference: "issue-34-comment-0147-auth",
      operator: "Sergio",
      operation: "applyRestricted0147",
      only0147: true,
    },
    reservation: {
      reference: "issue-34-comment-0147-res",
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
      confirmationReference: "backup-0147-proof",
      kind: "proof",
    },
    window: {
      issuedAt: now - 1_000,
      expiresAt: now + 120_000,
    },
  };
}

test("atestação local confirma os 16 statements e hashes imutáveis da 0147", async () => {
  const att = await executor.loadRestricted0147Attestation();
  assert.equal(att.ok, true);
  assert.equal(att.exactSql, executor.EXPECTED_SQL_SHA256);
  assert.equal(att.gitRevision, fakeRevision);
  assert.equal(executor.EXPECTED_STATEMENT_HASHES.length, 16);
});

test("preflight bloqueia coluna preexistente ou worktree suja", async () => {
  const target = canonicalTarget("preexist.safatle.internal");
  const cluster = createSyntheticCluster({ preExistingColumn: true });
  const res = await executor.preflightRestricted0147({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => approvalManifest(target),
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, "target_column_already_exists");

  gitDirty = true;
  try {
    const cleanCluster = createSyntheticCluster();
    const dirtyRes = await executor.preflightRestricted0147({
      canonicalTarget: target,
      createConnection: () => cleanCluster.createConnection(target),
      readIssueApprovalManifest: async () => approvalManifest(target),
    });
    assert.equal(dirtyRes.ok, false);
  } finally {
    gitDirty = false;
  }
});

test("preflight + apply executa 16 DDLs uma única vez, valida em conexão independente e grava marker 0147", async () => {
  const target = canonicalTarget("apply-ok.safatle.internal");
  const cluster = createSyntheticCluster();
  const manifest = approvalManifest(target);

  const pre = await executor.preflightRestricted0147({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true);

  const applied = await executor.applyRestricted0147({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.phase, "complete");
  assert.equal(applied.ddlCount, 16);
  assert.equal(applied.ddlVerifiedCount, 16);
  assert.equal(cluster.ledger.length, 3);
  assert.equal(cluster.ledger[2].hash, executor.EXPECTED_SQL_SHA256);

  // Reuso do mesmo preflight é bloqueado
  const reuse = await executor.applyRestricted0147({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(reuse.ok, false);
  assert.equal(reuse.reason, "issued_single_use_preflight_required");
});

test("falha parcial em DDL interrompe imediatamente sem gravar marker nem permitir retry automático", async () => {
  const target = canonicalTarget("fail-mid.safatle.internal");
  const cluster = createSyntheticCluster({ failAtStatement: 4 });
  const manifest = approvalManifest(target);

  const pre = await executor.preflightRestricted0147({
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(pre.ok, true);

  const failed = await executor.applyRestricted0147({
    preflight: pre,
    canonicalTarget: target,
    createConnection: () => cluster.createConnection(target),
    readIssueApprovalManifest: async () => manifest,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.phase, "ddl");
  assert.equal(failed.ddlCount, 4);
  assert.equal(failed.ddlVerifiedCount, 3);
  assert.equal(failed.ddlOutcomeUncertain, true);
  assert.equal(failed.noRetry, true);
  assert.equal(cluster.ledger.length, 2);
});

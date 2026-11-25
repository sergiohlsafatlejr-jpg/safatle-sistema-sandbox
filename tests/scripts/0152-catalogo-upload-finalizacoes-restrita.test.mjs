import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';

const root = new URL('../../', import.meta.url);
const realRead = fs.readFile, realHash = crypto.createHash, realExec = childProcess.execFile;
const hash = value => realHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const revision = 'a'.repeat(40), legacyDigest = 'ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452';
const m144 = { hash: '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8', created_at: 1793303472606 };
const priorTail = [
  { hash: 'cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1', created_at: 1793720945369 },
  { hash: '75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30', created_at: 1794400248375 },
  { hash: '30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8', created_at: 1795005130058 },
  { hash: 'fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4', created_at: 1795218448268 },
  { hash: '29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23', created_at: 1795218755190 },
  { hash: '076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8', created_at: 1795544416742 },
  { hash: 'ca9e7d3ec3c6b4e7432c00638a72130948826176793a42a99671df979dd6e61f', created_at: 1795612285702 },
];
const earlier = [...Array.from({ length: 104 }, (_, i) => ({ id: i + 1, hash: i < 3 ? `synthetic-legacy-${i}` : hash(`synthetic-${i}`), created_at: i + 1 })), { id: 105, ...m144 }];
const fixtureBytes = JSON.stringify(stable(earlier));
const baseline = [...clone(earlier), ...priorTail.map((m, idx) => ({ id: 106 + idx, ...m }))];
let remapFixtureHash = true, gitState = {}, gitCalls = 0, fsCalls = 0, artifactVariant = null;
function variantBytes(relative, bytes, source) {
  return artifactVariant?.relative === relative && artifactVariant.sources.includes(source)
    ? artifactVariant.transform(bytes) : bytes;
}
crypto.createHash = (...args) => {
  const real = realHash(...args), chunks = [];
  return {
    update(value, encoding) { chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value, encoding)); real.update(value, encoding); return this; },
    digest(encoding) {
      const exactFixture = Buffer.concat(chunks).toString() === fixtureBytes;
      return remapFixtureHash && args[0] === 'sha256' && encoding === 'hex' && exactFixture ? legacyDigest : real.digest(encoding);
    },
  };
};
async function syntheticGit(command, args) {
  gitCalls++; assert.equal(command, 'git');
  if (gitState.fail) throw new Error('SECRET Git diagnostic');
  let stdout;
  if (args[0] === 'rev-parse') stdout = `${gitState.revision ?? revision}\n`;
  else if (args[0] === 'status') stdout = gitState.dirty ? '?? untracked-sensitive-file\n' : '';
  else if (args[0] === 'show') {
    const relative = args[1].slice(args[1].indexOf(':') + 1);
    stdout = await realRead(new URL(relative, root));
    stdout = variantBytes(relative, stdout, 'head');
    if (gitState.changed === relative) stdout = Buffer.concat([stdout, Buffer.from('fixture-altered')]);
  } else throw new Error('unexpected Git command');
  return { stdout: Buffer.from(stdout), stderr: '' };
}
childProcess.execFile = Object.assign((command, args, _options, callback) => {
  syntheticGit(command, args).then(r => callback(null, r.stdout, ''), e => callback(e));
}, { [promisify.custom]: syntheticGit });
fs.readFile = async (...args) => {
  fsCalls++; const bytes = await realRead(...args), name = String(args[0]);
  return artifactVariant && name.endsWith(`/${artifactVariant.relative}`)
    ? variantBytes(artifactVariant.relative, bytes, 'filesystem') : bytes;
};
syncBuiltinESMExports();
const beforeImport = { gitCalls, fsCalls };
const api = await import('../../scripts/migrations/0152-catalogo-upload-finalizacoes-restrita.mjs');
assert.deepEqual({ gitCalls, fsCalls }, beforeImport, 'import deve ser 100% inerte');
test.after(() => { crypto.createHash = realHash; childProcess.execFile = realExec; fs.readFile = realRead; syncBuiltinESMExports(); });

const oldTests = await realRead(new URL('tests/scripts/0145-rpa-execucao-verificada.test.mjs', root), 'utf8');
const pem = oldTests.match(/const pem = `([\s\S]*?)`;/)[1];
const cert = new crypto.X509Certificate(pem), fingerprint = hash(cert.raw);
const exactSqlBytes = await realRead(new URL('drizzle/0152_catalogo_upload_finalizacoes.sql', root));
const exactSqlFile = exactSqlBytes.toString('utf8');

function buildBaseExistingCatalog() {
  const tables = [], columns = [], indexes = [], foreignKeys = [];
  for (const t of api.EXISTING_TABLES) {
    tables.push({ TABLE_NAME: t, TABLE_TYPE: 'BASE TABLE' });
    const spec = api.EXPECTED_BASELINE_TABLES[t];
    spec.columns.forEach((col, idx) => {
      columns.push({
        TABLE_NAME: t, ORDINAL_POSITION: idx + 1, COLUMN_NAME: col.name, COLUMN_TYPE: col.type,
        IS_NULLABLE: col.notNull ? 'NO' : 'YES', COLUMN_DEFAULT: col.default, EXTRA: col.extra,
      });
    });
    for (const ir of spec.indexRows) {
      indexes.push({
        TABLE_NAME: t, INDEX_NAME: ir.name, SEQ_IN_INDEX: ir.seq, COLUMN_NAME: ir.column,
        NON_UNIQUE: ir.nonUnique, SUB_PART: null, INDEX_TYPE: 'BTREE',
      });
    }
  }
  return { tables, columns, indexes, foreignKeys };
}

const baseLayout = [
  { COLUMN_NAME: 'id', ORDINAL_POSITION: 1, COLUMN_TYPE: 'bigint unsigned', IS_NULLABLE: 'NO', COLUMN_DEFAULT: null, EXTRA: 'auto_increment' },
  { COLUMN_NAME: 'hash', ORDINAL_POSITION: 2, COLUMN_TYPE: 'text', IS_NULLABLE: 'NO', COLUMN_DEFAULT: null, EXTRA: '' },
  { COLUMN_NAME: 'created_at', ORDINAL_POSITION: 3, COLUMN_TYPE: 'bigint', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, EXTRA: '' },
];
let sequence = 0;
class Database {
  constructor(options, target) {
    this.options = options; this.target = target;
    this.state = buildBaseExistingCatalog();
    options.mutateInitialState?.(this.state);
    this.createdTables = new Set();
    if (options.preexisting) {
      const firstNew = api.NEW_TABLES[0];
      this.state.tables.push({ TABLE_NAME: firstNew, TABLE_TYPE: 'BASE TABLE' });
    }
    this.ledger = clone(options.customLedger ?? baseline);
    this.layout = clone(baseLayout);
    this.events = []; this.sessions = []; this.lockOwner = null; this.ddlStep = 0;
    this.identityCalls = new Map();
    this.mutationCalls = [];
  }
  sortedPhysical() {
    const p = clone(this.state);
    p.tables.sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME));
    p.columns.sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.ORDINAL_POSITION - b.ORDINAL_POSITION);
    p.indexes.sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.INDEX_NAME.localeCompare(b.INDEX_NAME) || a.SEQ_IN_INDEX - b.SEQ_IN_INDEX);
    p.foreignKeys.sort((a, b) => a.TABLE_NAME.localeCompare(b.TABLE_NAME) || a.CONSTRAINT_NAME.localeCompare(b.CONSTRAINT_NAME));
    return p;
  }
  async connect() {
    if (this.options.reusedObject && this.sessions.length) return this.sessions[0];
    const db = this, id = this.sessions.length + 1;
    let closed = false, pending = null;
    const tls = this.options.sharedTls && this.sessions.length ? this.sessions[0].tls
      : Object.freeze({ verified: true, host: this.target.host, certificateFingerprint: fingerprint });
    const check = () => assert.equal(closed, false, 'sessão fechada não pode ser usada');
    const c = {
      tls,
      async getIdentity() {
        check(); const call = (db.identityCalls.get(id) ?? 0) + 1; db.identityCalls.set(id, call);
        await db.options.beforeIdentity?.({ db, id, call });
        return {
          ...db.target, tlsVerified: true, tls,
          connectionId: db.options.reusedSession ? 'same' : `session-${id}`, ...(db.options.identity?.(id, db.ddlStep > 0) ?? {}),
        };
      },
      async query(sql, params = []) {
        check(); db.events.push({ op: 'read', id, sql, params: clone(params) });
        const physical = db.sortedPhysical(); db.options.catalog?.(physical, db.ddlStep > 0, id);
        let value;
        if (sql.includes('0152 tables')) value = physical.tables;
        else if (sql.includes('0152 columns')) value = physical.columns;
        else if (sql.includes('0152 indexes')) value = physical.indexes;
        else if (sql.includes('0152 foreign keys')) value = physical.foreignKeys;
        else if (sql.includes('ledger layout')) value = db.layout;
        else if (sql.includes('COUNT(*)')) {
          const tblM = /FROM `(\w+)`/.exec(sql);
          const tbl = tblM?.[1] ?? '';
          const defaultCount = api.NEW_TABLES.includes(tbl) ? 0 : 14;
          const cnt = db.options.tableCounts ? db.options.tableCounts(tbl, db.ddlStep > 0, id) : (db.options.count ?? defaultCount);
          value = [{ row_count: cnt }];
        } else if (sql.includes('FROM `__drizzle_migrations`')) {
          if (sql.endsWith('FOR UPDATE')) {
            assert.notEqual(pending, null);
            assert.ok(db.lockOwner === null || db.lockOwner === id); db.lockOwner = id;
            db.options.onLock?.(db, pending);
          }
          value = pending ?? db.ledger;
        } else throw new Error('query fora da allowlist: ' + sql);
        value = clone(value); db.options.rows?.(value, sql, id, db.ddlStep > 0, pending !== null);
        return { rows: value };
      },
      async execute(sql, params = [], budget) {
        db.mutationCalls.push({ op: 'execute', sql, budget });
        check(); assertBudget(budget); db.events.push({ op: 'execute', id, sql, params: clone(params), budget });
        if (!sql.startsWith('INSERT INTO `__drizzle_migrations`')) {
          db.ddlStep += 1;
          if (db.options.failAtStep === db.ddlStep) throw new Error('SECRET DDL failure');
          if (!db.options.ackWithoutEffect) {
            const createM = /^CREATE TABLE `(\w+)`/.exec(sql);
            if (createM) {
              const tbl = createM[1];
              db.createdTables.add(tbl);
              db.state.tables.push({ TABLE_NAME: tbl, TABLE_TYPE: 'BASE TABLE' });
              const spec = api.EXPECTED_NEW_TABLES[tbl];
              spec.columns.forEach((col, i) => {
                db.state.columns.push({
                  TABLE_NAME: tbl, ORDINAL_POSITION: i + 1, COLUMN_NAME: col.name, COLUMN_TYPE: col.type,
                  IS_NULLABLE: col.notNull ? 'NO' : 'YES', COLUMN_DEFAULT: col.default, EXTRA: col.extra,
                });
              });
              for (const ir of spec.indexRows.filter(x => x.nonUnique === 0)) {
                db.state.indexes.push({
                  TABLE_NAME: tbl, INDEX_NAME: ir.name, SEQ_IN_INDEX: ir.seq, COLUMN_NAME: ir.column,
                  NON_UNIQUE: 0, SUB_PART: null, INDEX_TYPE: 'BTREE',
                });
              }
            } else {
              const alterM = /^ALTER TABLE `(\w+)` ADD `(\w+)`/.exec(sql);
              if (alterM) {
                const [, tbl, colName] = alterM;
                const col = api.EXPECTED_ALTERED_TABLES[tbl].addedColumns.find(x => x.name === colName);
                const pos = db.state.columns.filter(x => x.TABLE_NAME === tbl).length + 1;
                db.state.columns.push({
                  TABLE_NAME: tbl, ORDINAL_POSITION: pos, COLUMN_NAME: col.name, COLUMN_TYPE: col.type,
                  IS_NULLABLE: col.notNull ? 'NO' : 'YES', COLUMN_DEFAULT: col.default, EXTRA: col.extra,
                });
              } else {
                const idxM = /^CREATE INDEX `(\w+)` ON `(\w+)`/.exec(sql);
                if (idxM) {
                  const [, idxName, tbl] = idxM;
                  const rows = (api.EXPECTED_NEW_TABLES[tbl]?.indexRows ?? api.EXPECTED_ALTERED_TABLES[tbl]?.addedIndexRows ?? []).filter(r => r.name === idxName);
                  for (const ir of rows) {
                    db.state.indexes.push({
                      TABLE_NAME: tbl, INDEX_NAME: ir.name, SEQ_IN_INDEX: ir.seq, COLUMN_NAME: ir.column,
                      NON_UNIQUE: ir.nonUnique, SUB_PART: null, INDEX_TYPE: 'BTREE',
                    });
                  }
                }
              }
            }
          }
          db.options.afterStep?.(db, db.ddlStep);
          return { affectedRows: 0 };
        }
        assert.notEqual(pending, null); assert.equal(db.lockOwner, id);
        pending.push({ id: 113, hash: params[0], created_at: params[1] });
        db.options.pending?.(pending);
        if (db.options.failInsert) throw new Error('SECRET insert detail');
        return { affectedRows: db.options.affectedRows ?? 1 };
      },
      async beginTransaction() { check(); assert.equal(pending, null); db.events.push({ op: 'begin', id }); pending = clone(db.ledger); if (db.options.failBegin) throw new Error('SECRET begin'); },
      async commit(budget) { db.mutationCalls.push({ op: 'commit', budget }); check(); assertBudget(budget); assert.notEqual(pending, null); db.events.push({ op: 'commit', id, budget }); db.ledger = pending; pending = null; db.lockOwner = null; db.options.afterCommit?.(db); if (db.options.failCommit) throw new Error('SECRET commit'); },
      async rollback() { check(); db.events.push({ op: 'rollback', id }); pending = null; db.lockOwner = null; },
      async close() { assert.equal(closed, false); db.events.push({ op: 'close', id }); closed = true; },
    };
    if (db.options.missingMethod) delete c[db.options.missingMethod];
    db.sessions.push(c); return c;
  }
}
async function fixture(options = {}) {
  gitState = {}; remapFixtureHash = true;
  const canonicalTarget = {
    reference: 'synthetic-target', host: 'db.example.invalid', port: 4000, databaseName: `synthetic_${++sequence}`,
    serverProduct: 'tidb', serverVersion: '8.0.11-TiDB-v8.5.3-serverless', certificateFingerprint: fingerprint, certificatePem: pem,
  };
  const publicTarget = Object.fromEntries(Object.entries(canonicalTarget).filter(([k]) => k !== 'certificatePem'));
  const db = new Database(options, publicTarget), attestation = await api.loadRestricted0152Attestation();
  assert.equal(attestation.ok, true);
  const context = {
    db, manifest: {
      approvedBy: 'Sergio', issue: 34, scope: [api.MIGRATION_TAG], approvalRevision: revision, reviewRevision: revision,
      gitRevision: revision, reviewReference: 'synthetic-review-only', exactSql: api.EXPECTED_SQL_SHA256, fileSha256: clone(attestation.fileSha256),
      canonicalTarget: publicTarget, physicalContract: clone(api.EXPECTED_PHYSICAL_CONTRACT),
      authorization: {
        reference: 'synthetic-approval-only',
        operator: 'synthetic-operator',
        operation: 'applyRestricted0152',
        only0152: true,
        approvedBy: 'Sergio',
      },
      reservation: {
        reference: api.RESERVATION_REFERENCE, issue: 34, status: 'MIGRAÇÃO RESERVADA', exclusive: true,
        preparationOnly: false,
        migrationTag: api.MIGRATION_TAG, revision, operator: 'synthetic-operator',
      },
      backupExceptionOrProof: {
        kind: 'proof', approvedBy: 'Sergio', confirmed: true, migrationTag: api.MIGRATION_TAG,
        confirmationReference: 'synthetic-confirmation-only', riskReference: 'synthetic-risk-only',
        durable: true, restorationVerified: true, homologationVerified: true,
        homologationReference: 'synthetic-homologation', proofReference: 'synthetic-backup',
        restorationReference: 'synthetic-restore', recoveryOwner: 'Sergio', retentionReference: 'synthetic-retention',
      },
      window: {
        exclusive: true,
        reference: 'synthetic-window-0152',
        approvedBy: 'Sergio',
        issuedAt: Date.now(),
        expiresAt: Date.now() + 290000,
      },
    },
  };
  context.supervisorEvents = [];
  const consumed = new Set();
  context.consumedClaims = consumed;
  const respond = request => {
    context.supervisorEvents.push(clone(request));
    return { decision: 'continue', requestSha256: hash(JSON.stringify(stable(request))), nonce: request.nonce,
      runId: request.runId, manifestSha256: request.manifestSha256, reservationReference: api.RESERVATION_REFERENCE,
      sourceReference: 'synthetic-supervisor-only-NOT-HUMAN-APPROVAL', capturedAt: Date.now(),
      expiresAt: Math.min(Date.now() + 25000, context.manifest.window.expiresAt),
      taskReadAt: request.requestedAt, issueReadAt: request.requestedAt };
  };
  context.supervisor = {
    review: async request => respond(request),
    finalAuthorityFresh: async request => respond(request),
    claimOnce: async request => {
      context.supervisorEvents.push(clone(request));
      assert.equal(consumed.has(request.claimKey), false); consumed.add(request.claimKey);
      return { consumed: true, durable: true, noRetry: true, noTtl: true, claimKey: request.claimKey,
        runId: request.runId, requestSha256: hash(JSON.stringify(stable(request))), reference: 'synthetic-durable-claim-only' };
    },
  };
  context.options = {
    supervisor: context.supervisor, runId: `synthetic-run-${sequence}`, canonicalTarget, createConnection: db.connect.bind(db), readIssueApprovalManifest: async request => {
      assert.deepEqual(request, { issue: 34, migrationTag: api.MIGRATION_TAG, approvalRevision: revision }); return clone(context.manifest);
    },
  };
  return context;
}
async function run(c) {
  const preflight = await api.preflightRestricted0152(c.options); assert.equal(preflight.ok, true);
  return { preflight, result: await api.applyRestricted0152({ ...c.options, preflight }) };
}
const writes = db => db.events.filter(e => e.op === 'execute');
function noMarker(db) { assert.equal(writes(db).some(e => e.sql.startsWith('INSERT')), false); }
function assertBudget(budget) {
  assert.equal(budget.kind, 'restricted-0152-dispatch-budget-v1');
  assert.equal(budget.authorityEnvelope.kind, 'restricted-0152-authority-envelope-v1');
  for (const value of [budget, budget.authorityEnvelope, budget.authorityEnvelope.request, budget.authorityEnvelope.response]) assert.ok(Object.isFrozen(value));
  const { request, response } = budget.authorityEnvelope;
  assert.equal(budget.checkpoint, request.checkpoint); assert.equal(budget.runId, request.runId);
  assert.equal(response.requestSha256, hash(JSON.stringify(stable(request))));
  assert.equal(budget.deadlineAt, Math.min(response.expiresAt, response.capturedAt + api.MAX_AUTHORITY_AGE_MS,
    budget.windowExpiresAt, budget.preflightExpiresAt));
  assert.ok(Date.now() < budget.deadlineAt, 'mock adapter não aceita budget vencido');
}
function sanitized(value) {
  const text = JSON.stringify(value);
  for (const bad of ['SECRET', 'db.example.invalid', 'synthetic_', fingerprint, 'session-']) assert.equal(text.includes(bad), false);
  assert.equal(value.noRetry, true); assert.equal(value.retryAllowed, false);
}

// API real, sem mysql2/socket. Remapeamento SHA restrito à fixture sintética105 não prova ledger real.
test('import inerte, SQL exata 2DDL/15cols e pins históricos', async () => {
  assert.equal(hash(exactSqlBytes), api.EXPECTED_SQL_SHA256);
  assert.equal(api.MIGRATION_TIMESTAMP, 1795647948689);
  assert.equal(api.EXPECTED_PHYSICAL_CONTRACT.statements, 2);
  assert.equal(api.EXPECTED_PHYSICAL_CONTRACT.alteredTables, 0);
  assert.equal(api.EXPECTED_NEW_TABLES.catalogo_upload_finalizacoes.columns.length, 15);
  assert.deepEqual(exactSqlFile.split(/\s*-->\s*statement-breakpoint\s*/).map(s => hash(s.trim())), api.EXPECTED_STATEMENT_HASHES);
  for (const [relative, wanted] of Object.entries(api.EXPECTED_ARTIFACT_HASHES)) {
    assert.equal(hash(await realRead(new URL(relative, root))), wanted, relative);
  }
});
test('0151 import inerte e attestation recusa árvore0152 antes de conexão; pins antigos intactos', async () => {
  gitState = {}; const before = { fsCalls, gitCalls };
  const oldApi = await import('../../scripts/migrations/0151-cadastro-bases-mat-med-restrita.mjs');
  assert.deepEqual({ fsCalls, gitCalls }, before);
  assert.deepEqual(await oldApi.loadRestricted0151Attestation(), { ok: false, reason: 'local_attestation_failed' });
  let calls = 0;
  assert.equal((await oldApi.preflightRestricted0151({ createConnection: () => { calls++; throw Error('NEVER'); } })).ok, false);
  assert.equal(calls, 0);
  assert.equal(oldApi.EXPECTED_ARTIFACT_HASHES['drizzle/meta/_journal.json'], '6385d276d5d8348cf1699bd10617a8073f369fad11af859b3965bf3462f4ec23');
});
test('review local não autoriza produção; defaults e token fabricado não conectam', async () => {
  gitState = {}; let calls = 0;
  const r = await api.reviewRestricted0152({ createConnection: () => { calls++; }, readIssueApprovalManifest: () => { calls++; } });
  assert.equal(r.ok, true); assert.equal(r.productionAuthorized, false); assert.equal(calls, 0);
  assert.equal(r.mode, 'preparation-review-only');
  assert.equal((await api.preflightRestricted0152()).ok, false);
  assert.equal((await api.applyRestricted0152({ preflight: { ok: true } })).reason, 'issued_single_use_preflight_required');
});
test('real API sintética: TLS independente, claim único,2DDL,112→113,prefixo112 e prova pósCOMMIT', async () => {
  const c = await fixture(), { preflight, result } = await run(c);
  assert.equal(result.ok, true); assert.equal(result.phase, 'complete');
  assert.equal(result.ddlCount, 2); assert.equal(result.ddlVerifiedCount, 2); assert.equal(result.uncertain, false);
  assert.equal(c.db.ledger.length, 113); assert.deepEqual(c.db.ledger.slice(0, 112), baseline);
  assert.deepEqual(writes(c.db).slice(0, 2).map(e => e.sql), exactSqlFile.split(/\s*-->\s*statement-breakpoint\s*/).map(s => s.trim()));
  assert.deepEqual(writes(c.db).at(-1).params, [api.EXPECTED_SQL_SHA256, api.MIGRATION_TIMESTAMP]);
  assert.ok(c.db.sessions.length >= 6);
  const checkpoints = c.supervisorEvents.map(r => r.checkpoint);
  for (const k of ['preflight-review','claim-once','before-ddl-1','before-ddl-2','insert-final-authority','commit-final-authority']) assert.ok(checkpoints.includes(k), k);
  assert.equal(checkpoints.filter(k => k === 'claim-once').length, 1);
  assert.equal((await api.applyRestricted0152({ ...c.options, preflight })).ok, false);
  sanitized(preflight); sanitized(result);
});
test('baseline112 fixo: sem0151/contagem/tails/colisão/digest recapturado recusados', async () => {
  api.assert0152LedgerBaseline(baseline);
  assert.throws(() => api.assert0152LedgerBaseline(baseline.slice(0,111)), /baseline_count_invalid/);
  for (const mutate of [l => { l.at(-1).hash = 'f'.repeat(64); }, l => { l.at(-1).created_at = 1; }, l => { [l[106],l[107]] = [l[107],l[106]]; }, l => { l.at(-1).hash = api.EXPECTED_SQL_SHA256; }, l => { l.at(-1).created_at = api.MIGRATION_TIMESTAMP; }]) {
    const l = clone(baseline); mutate(l); assert.throws(() => api.assert0152LedgerBaseline(l));
  }
  remapFixtureHash = false;
  try { assert.throws(() => api.assert0152LedgerBaseline(baseline), /fixed_baseline_digest_invalid/); }
  finally { remapFixtureHash = true; }
  const c = await fixture({ customLedger: baseline.slice(0,111) });
  assert.equal((await api.preflightRestricted0152(c.options)).ok,false); assert.equal(writes(c.db).length,0);
});
test('post113 é prefixo112 integral imutável mais único marker0152', () => {
  const post = [...clone(baseline), { id:113, hash:api.EXPECTED_SQL_SHA256, created_at:api.MIGRATION_TIMESTAMP }];
  api.assert0152CommittedLedger(baseline,post);
  for (const mutate of [l => { l[5].hash = 'b'.repeat(64); }, l => { l[5].created_at++; }, l => { l[5].id = 300; }, l => { [l[0],l[1]] = [l[1],l[0]]; }, l => { l.at(-1).id = 112; }, l => { l.push(clone(l.at(-1))); }, l => { l.at(-1).hash = 'f'.repeat(64); }]) {
    const l=clone(post); mutate(l); assert.throws(() => api.assert0152CommittedLedger(baseline,l));
  }
});
test('layout,ausência tabela nova e estrutura predecessora estrita sem mutações no preflight', async () => {
  for (const mutate of [l=>{l[0].EXTRA='';},l=>{l[1].COLUMN_TYPE='varchar(64)';},l=>{l[2].IS_NULLABLE='NO';},l=>{l[1].ORDINAL_POSITION=3;}]) {
    const c=await fixture(); mutate(c.db.layout); assert.equal((await api.preflightRestricted0152(c.options)).ok,false); assert.equal(writes(c.db).length,0);
  }
  for (const opt of [{preexisting:true},{mutateInitialState:cat=>{cat.columns.find(r=>r.COLUMN_NAME==='nome').COLUMN_TYPE='text';}},{mutateInitialState:cat=>{cat.indexes[0].SUB_PART=10;}}]) {
    const c=await fixture(opt); assert.equal((await api.preflightRestricted0152(c.options)).ok,false); assert.equal(writes(c.db).length,0);
  }
});
test('reserva PREP atual,autoridade errada,escopo/revisão/pins falsos e janela/prova herdadas não conectam', async () => {
  const mutations=[m=>{m.reservation.preparationOnly=true;},m=>{delete m.reservation.preparationOnly;},m=>{m.reservation.reference='old-0151';},m=>{m.reservation.exclusive=false;},m=>{m.approvedBy='Outro';},m=>{m.authorization.approvedBy='Outro';},m=>{delete m.authorization.approvedBy;},m=>{m.authorization.only0152=false;},m=>{m.authorization.operation='applyRestricted0151';},m=>{m.scope.push('0151');},m=>{m.exactSql='f'.repeat(64);},m=>{m.gitRevision='b'.repeat(40);},m=>{m.fileSha256['drizzle/0152_catalogo_upload_finalizacoes.sql']='f'.repeat(64);},m=>{m.canonicalTarget.port++;},m=>{m.physicalContract.statements=1;},m=>{m.window.exclusive=false;},m=>{delete m.window.reference;},m=>{m.window.approvedBy='Outro';},m=>{m.window.expiresAt=Date.now()-1;},m=>{m.window.expiresAt=m.window.issuedAt+300001;},m=>{m.backupExceptionOrProof.homologationVerified=false;},m=>{delete m.backupExceptionOrProof.homologationReference;},m=>{m.backupExceptionOrProof.durable=false;},m=>{m.backupExceptionOrProof.restorationVerified=false;},m=>{m.backupExceptionOrProof.inheritedFrom='0151';},m=>{m.backupExceptionOrProof.reusedFrom='0150';}];
  for (const mutate of mutations) {
    const c=await fixture(); mutate(c.manifest); const r=await api.preflightRestricted0152(c.options);
    assert.equal(r.ok,false); assert.equal(c.db.sessions.length,0); assert.equal(writes(c.db).length,0); sanitized(r);
  }
});
test('exceção específica sintética0152 não exige aprovador humano adicional', async () => {
  const c=await fixture(); c.manifest.backupExceptionOrProof={kind:'exception',migrationTag:api.MIGRATION_TAG,approvedBy:'Sergio',confirmed:true,confirmationReference:'synthetic-specific-0152',riskReference:'synthetic-risk',exceptionAuthorized:true,waivedRequirements:['backup','recovery','homologation']};
  assert.equal((await run(c)).result.ok,true);
});
test('Git/pins locais estritos,arquivo fora doHEAD e fonte final não possuem fallback', async () => {
  for (const state of [{dirty:true},{fail:true},{changed:'drizzle/0152_catalogo_upload_finalizacoes.sql'},{changed:'drizzle/meta/0152_snapshot.json'},{changed:'drizzle/meta/_journal.json'},{changed:'drizzle/schema.ts'},{changed:'server/catalogoMatMedUploadFinalizacaoDb.ts'}]) {
    const c=await fixture(); gitState=state;
    try {const r=await api.preflightRestricted0152(c.options); assert.equal(r.ok,false); assert.equal(c.db.sessions.length,0); sanitized(r);}
    finally {gitState={};}
  }
});
test('supervisor obrigatório,false/null/nonce/fonte stale/recusa nunca usam autoridade anterior', async () => {
  for(const method of ['review','claimOnce','finalAuthorityFresh']) {const c=await fixture(); delete c.supervisor[method]; assert.equal((await api.preflightRestricted0152(c.options)).ok,false); assert.equal(c.db.sessions.length,0);}
  for(const mutate of [()=>false,()=>null,r=>({...r,decision:'stop'}),r=>({...r,nonce:'wrong'}),r=>({...r,requestSha256:'f'.repeat(64)}),r=>({...r,expiresAt:Date.now()-1}),r=>({...r,taskReadAt:0}),r=>({...r,issueReadAt:0})]) {
    const c=await fixture(),original=c.supervisor.finalAuthorityFresh; c.supervisor.finalAuthorityFresh=async request=>mutate(await original(request));
    assert.equal((await api.preflightRestricted0152(c.options)).ok,false); assert.equal(c.db.sessions.length,0);
  }
});
test('claim durável/noTTL antes de writer e chave só física; falha parcial mantém noRetry', async () => {
  for(const mutate of [()=>false,r=>({...r,durable:false}),r=>({...r,noTtl:false}),r=>({...r,consumed:false}),r=>({...r,claimKey:'f'.repeat(64)})]) {
    const c=await fixture(),original=c.supervisor.claimOnce; c.supervisor.claimOnce=async request=>mutate(await original(request));
    const p=await api.preflightRestricted0152(c.options); assert.equal(p.ok,true);
    const r=await api.applyRestricted0152({...c.options,preflight:p}); assert.equal(r.ok,false); assert.equal(writes(c.db).length,0); assert.equal(c.db.sessions.length,2); sanitized(r);
    const again=await api.preflightRestricted0152(c.options); assert.equal(again.ok,true);
    assert.equal((await api.applyRestricted0152({...c.options,preflight:again})).reason,'exclusive_execution_required');
  }
  const c=await fixture(); assert.equal((await run(c)).result.ok,true);
  const r=c.supervisorEvents.find(r=>r.checkpoint==='claim-once');
  assert.deepEqual(r.physicalTarget,{host:c.options.canonicalTarget.host,port:4000,databaseName:c.options.canonicalTarget.databaseName});
  assert.equal(r.claimKey,hash(JSON.stringify(stable(r.physicalTarget))));
});
test('TLS/sessões independentes e factory valida sem importar ou instanciar driver', async () => {
  for(const kind of ['reusedObject','reusedSession','sharedTls','preexisting']) {const c=await fixture({[kind]:true}); assert.equal((await api.preflightRestricted0152(c.options)).ok,false);}
  for(const identity of [{tlsVerified:false},{databaseName:'wrong'},{port:4001},{host:'wrong.example.invalid'},{certificateFingerprint:'f'.repeat(64)}]) {const c=await fixture({identity:()=>identity}); assert.equal((await api.preflightRestricted0152(c.options)).ok,false);}
  let calls=0; const mysql={createConnection:()=>{calls++; throw Error('NEVER instantiate driver');}};
  assert.throws(()=>api.createInjectedMysql2TlsFactory({mysql,connectionOptions:{host:'db.example.invalid',port:4000,database:'qa'}}));
  const f=api.createInjectedMysql2TlsFactory({mysql,connectionOptions:{host:'db.example.invalid',port:4000,database:'qa',ssl:{ca:'synthetic-ca',servername:'db.example.invalid',rejectUnauthorized:true,verifyIdentity:true}}});
  assert.equal(typeof f.createConnection,'function'); assert.equal(calls,0);
});
test('trocar callback/supervisor/run/target/root consome token sem DDL', async () => {
  for(const change of [c=>({createConnection:()=>c.db.connect()}),c=>({readIssueApprovalManifest:async()=>clone(c.manifest)}),c=>({supervisor:{...c.supervisor}}),()=>({runId:'another-run'}),()=>({root:'/synthetic/wrong'}),c=>({canonicalTarget:{...c.options.canonicalTarget,port:4001}})]) {
    const c=await fixture(),p=await api.preflightRestricted0152(c.options); assert.equal(p.ok,true);
    assert.equal((await api.applyRestricted0152({...c.options,...change(c),preflight:p})).ok,false); assert.equal(writes(c.db).length,0);
    assert.equal((await api.applyRestricted0152({...c.options,preflight:p})).ok,false);
  }
});
test('prova15cols/defaults/PK/UNIQUE/index/FKs/predecessores e contagens recusa marker', async () => {
  const mutations=[cat=>{cat.columns.find(r=>r.COLUMN_NAME==='session_id').COLUMN_TYPE='varchar(64)';},cat=>{cat.columns.find(r=>r.COLUMN_NAME==='estabelecimento_id'&&r.TABLE_NAME==='catalogo_upload_finalizacoes').IS_NULLABLE='NO';},cat=>{cat.columns.find(r=>r.COLUMN_NAME==='estado').COLUMN_DEFAULT="'terminal'";},cat=>{cat.columns.find(r=>r.COLUMN_NAME==='updated_at'&&r.TABLE_NAME==='catalogo_upload_finalizacoes').EXTRA='on update current_timestamp';},cat=>{cat.columns=cat.columns.filter(r=>r.COLUMN_NAME!=='response_hash');},cat=>{cat.columns.push({...cat.columns.find(r=>r.COLUMN_NAME==='response_hash'),COLUMN_NAME:'extra_col',ORDINAL_POSITION:16});},cat=>{cat.columns.find(r=>r.COLUMN_NAME==='response_hash').ORDINAL_POSITION=99;},cat=>{cat.indexes.find(r=>r.INDEX_NAME==='idx_cuf_user_scope').SUB_PART=10;},cat=>{cat.indexes.find(r=>r.INDEX_NAME==='uq_cuf_execution').NON_UNIQUE=1;},cat=>{cat.indexes.find(r=>r.INDEX_NAME==='PRIMARY'&&r.TABLE_NAME==='catalogo_upload_finalizacoes').COLUMN_NAME='execution_id';},cat=>{cat.foreignKeys.push({TABLE_NAME:'catalogo_upload_finalizacoes',REFERENCED_TABLE_NAME:'users',CONSTRAINT_NAME:'unexpected_fk'});},cat=>{cat.foreignKeys.push({TABLE_NAME:'other',REFERENCED_TABLE_NAME:'catalogo_upload_finalizacoes',CONSTRAINT_NAME:'unexpected_inbound'});},cat=>{cat.columns.find(r=>r.TABLE_NAME==='contrato_regras_auditoria').COLUMN_TYPE='text';}];
  for(const mutate of mutations) {
    const c=await fixture({catalog:(cat,created)=>{if(created)mutate(cat);}}),{result}=await run(c);
    assert.equal(result.ok,false); assert.equal(result.phase,'verify-ddl'); assert.equal(result.ddlCount,2); assert.equal(result.ddlVerifiedCount,0); assert.equal(result.uncertain,true); noMarker(c.db); sanitized(result);
  }
  for(const tableCounts of [(tbl)=>tbl==='catalogo_upload_finalizacoes'?1:14,(tbl,created)=>tbl==='catalogo_upload_finalizacoes'?0:created?15:14]) {
    const c=await fixture({tableCounts}),{result}=await run(c); assert.equal(result.ok,false); noMarker(c.db);
  }
});
test('ACK sem efeito,DDL parcial ou ACK perdido após efeito: sem retry ou marker', async () => {
  for(const options of [{ackWithoutEffect:true},{failAtStep:1},{failAtStep:2},{afterStep:()=>{throw Error('SECRET ACK lost after physical effect');}}]) {
    const c=await fixture(options),{preflight,result}=await run(c);
    assert.equal(result.ok,false); assert.equal(result.uncertain,true); assert.equal(result.ddlVerifiedCount,0); noMarker(c.db); sanitized(result);
    const n=writes(c.db).length; assert.equal((await api.applyRestricted0152({...c.options,preflight})).ok,false); assert.equal(writes(c.db).length,n);
  }
});
test('revogar/expirar apósDDL1 bloqueiaDDL2; freshfalse antesINSERT/COMMIT sem fallback', async () => {
  const c=await fixture(); c.db.options.afterStep=(_db,step)=>{if(step===1)c.manifest.reservation.exclusive=false;};
  const r=(await run(c)).result; assert.equal(r.ok,false); assert.equal(r.ddlCount,1); noMarker(c.db);
  const exp=await fixture(); let clock; const now=Date.now(); exp.db.options.afterStep=(_db,step)=>{if(step===1)clock=mock.method(Date,'now',()=>now+300001);};
  try {const r=(await run(exp)).result; assert.equal(r.ok,false); assert.equal(r.ddlCount,1); noMarker(exp.db);} finally {clock?.mock.restore();}
  for(const checkpoint of ['insert-final-authority','commit-final-authority']) {
    const c=await fixture(),original=c.supervisor.finalAuthorityFresh;
    c.supervisor.finalAuthorityFresh=async request=>request.checkpoint===checkpoint?false:original(request);
    const r=(await run(c)).result; assert.equal(r.ok,false); assert.equal(c.db.events.some(e=>e.op==='commit'),false); assert.equal(c.db.ledger.length,112); sanitized(r);
    if(checkpoint==='insert-final-authority')noMarker(c.db);
  }
});
test('FOR UPDATE/INSERT ACK/hash antigo alterado abortam antesCOMMIT', async () => {
  for(const options of [{onLock:(_db,pending)=>{pending[0].hash='f'.repeat(64);}},{failInsert:true},{affectedRows:0},{pending:pending=>{pending[5].hash='f'.repeat(64);}}]) {
    const c=await fixture(options),{result}=await run(c); assert.equal(result.ok,false); assert.equal(c.db.events.some(e=>e.op==='commit'),false); assert.equal(c.db.ledger.length,112); assert.ok(c.db.events.some(e=>e.op==='rollback')); sanitized(result);
  }
});
test('COMMITACK perdido ou pósCOMMIT divergente:uncerto sem rollback compensatório/retry', async () => {
  for(const options of [{failCommit:true},{afterCommit:db=>{db.ledger[5].hash='b'.repeat(64);}},{afterCommit:db=>{db.state.columns.find(r=>r.COLUMN_NAME==='response_hash').COLUMN_TYPE='text';}}]) {
    const c=await fixture(options),{preflight,result}=await run(c); assert.equal(result.ok,false); assert.equal(result.journalOutcomeUncertain,true); assert.equal(result.uncertain,true); assert.equal(c.db.events.some(e=>e.op==='rollback'),false); assert.equal(c.db.ledger.length,113); sanitized(result);
    const n=writes(c.db).length; assert.equal((await api.applyRestricted0152({...c.options,preflight})).ok,false); assert.equal(writes(c.db).length,n);
  }
});

// Regressões P1 preparadas: relógio determinístico e awaits sintéticos, nunca sleep/socket/driver real.
// Writer é sessão3: open1, inspect2/3, DDL4/5, prova6/7, BEGIN8, prova9/10,
// before-marker11, INSERT12, before-commit13, COMMIT14. Contadores não removem inspeções.
const mutationCases = [
  { checkpoint: 'before-ddl-1', ddl: 0, insert: false, identity: ({ id, call }) => id === 3 && call === 4 },
  { checkpoint: 'before-ddl-2', ddl: 1, insert: false, identity: ({ id, call }) => id === 3 && call === 5 },
  { checkpoint: 'insert-final-authority', ddl: 2, insert: false, identity: ({ id, call }) => id === 3 && call === 12 },
  { checkpoint: 'commit-final-authority', ddl: 2, insert: true, identity: ({ id, call }) => id === 3 && call === 14 },
];
async function stoppedAtMutation(c, preflight, result, expected) {
  assert.equal(result.ok, false); assert.equal(result.reason, 'stopped_no_retry'); sanitized(result);
  assert.equal(writes(c.db).filter(e => !e.sql.startsWith('INSERT')).length, expected.ddl);
  assert.equal(c.db.mutationCalls.filter(e => e.op === 'execute' && !e.sql.startsWith('INSERT')).length, expected.ddl,
    'não mascarar despacho tardio recusado pelo mock adapter');
  assert.equal(c.db.mutationCalls.some(e => e.op === 'execute' && e.sql.startsWith('INSERT')), expected.insert);
  assert.equal(c.db.mutationCalls.some(e => e.op === 'commit'), false);
  assert.equal(writes(c.db).some(e => e.sql.startsWith('INSERT')), expected.insert);
  assert.equal(c.db.events.some(e => e.op === 'commit'), false); assert.equal(c.db.ledger.length, 112);
  assert.deepEqual(c.db.ledger, baseline);
  assert.equal(c.consumedClaims.size, 1, 'claim externo permanece consumido, inclusive se não houve envio');
  assert.equal(c.supervisorEvents.filter(r => r.checkpoint === 'claim-once').length, 1);
  const before = c.db.events.filter(e => ['execute', 'commit'].includes(e.op)).length;
  assert.equal((await api.applyRestricted0152({ ...c.options, preflight })).reason, 'issued_single_use_preflight_required');
  const next = await api.preflightRestricted0152(c.options);
  if (next.ok) assert.equal((await api.applyRestricted0152({ ...c.options, preflight: next })).reason, 'exclusive_execution_required');
  assert.equal(c.db.events.filter(e => ['execute', 'commit'].includes(e.op)).length, before);
}
for (const expected of mutationCases) {
  test(`P1 identidade final atrasada até fim da janela: zero envio ${expected.checkpoint}, claim consumido`, async () => {
    let now = Date.now(), delayed = false;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const c = await fixture();
      c.db.options.beforeIdentity = async info => {
        if (!delayed && expected.identity(info, c)) {
          delayed = true; await Promise.resolve(); now = c.manifest.window.expiresAt;
        }
      };
      const { preflight, result } = await run(c);
      assert.equal(delayed, true, 'atraso atingiu identidade final correta');
      assert.equal(c.supervisorEvents.some(r => r.checkpoint === expected.checkpoint), false,
        'janela vencida durante identidade é recusada antes da autoridade final');
      await stoppedAtMutation(c, preflight, result, expected);
    } finally { clock.mock.restore(); }
  });
  test(`P1 resposta de autoridade atrasada até expiresAt: zero envio ${expected.checkpoint}`, async () => {
    let now = Date.now(), expired = false;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const c = await fixture(), original = c.supervisor.finalAuthorityFresh;
      c.supervisor.finalAuthorityFresh = async request => {
        const response = await original(request);
        if (request.checkpoint === expected.checkpoint) {
          response.expiresAt = response.capturedAt + 1;
          await Promise.resolve(); now = response.expiresAt; expired = true;
        }
        return response;
      };
      const { preflight, result } = await run(c); assert.equal(expired, true);
      await stoppedAtMutation(c, preflight, result, expected);
    } finally { clock.mock.restore(); }
  });
  test(`P1 nearExpiry 1ms vence após retorno/antes despacho: zero envio ${expected.checkpoint}`, async () => {
    let now = Date.now(), sample = 0, arm = false;
    // A primeira amostra após resposta ainda é válida; a próxima já é expiresAt.
    const clock = mock.method(Date, 'now', () => arm ? (sample++ === 0 ? now : now + 1) : now);
    try {
      const c = await fixture(), original = c.supervisor.finalAuthorityFresh;
      c.supervisor.finalAuthorityFresh = async request => {
        const response = await original(request);
        if (request.checkpoint === expected.checkpoint) {
          response.expiresAt = response.capturedAt + 1; arm = true;
        }
        return response;
      };
      const { preflight, result } = await run(c);
      assert.equal(arm, true); assert.ok(sample >= 2);
      arm = false; now += 1;
      await stoppedAtMutation(c, preflight, result, expected);
    } finally { clock.mock.restore(); }
  });
  test(`P1 nearExpiry válido: identidade anterior, envelope/budget preservados ${expected.checkpoint}`, async () => {
    let now = Date.now(), identitiesAtAuthority;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const c = await fixture(), original = c.supervisor.finalAuthorityFresh;
      c.supervisor.finalAuthorityFresh = async request => {
        const response = await original(request);
        if (request.checkpoint === expected.checkpoint) {
          identitiesAtAuthority = c.db.identityCalls.get(3);
          response.expiresAt = response.capturedAt + 1;
          // Identidade que surgisse DEPOIS desta autoridade venceria o lease (regressão original).
          c.db.options.beforeIdentity = async ({ id }) => { if (id === 3) { await Promise.resolve(); now += 1; } };
        }
        return response;
      };
      const originalExecute = c.db.connect.bind(c.db);
      c.options.createConnection = async () => {
        const session = await originalExecute();
        const execute = session.execute, commit = session.commit;
        const checkFinal = budget => {
          if (budget.checkpoint === expected.checkpoint) {
            assert.equal(c.db.identityCalls.get(3), identitiesAtAuthority, 'nenhuma identidade/await entre autoridade final e despacho');
            assert.equal(budget.authorityEnvelope.response.expiresAt, now + 1);
            c.db.options.beforeIdentity = undefined;
          }
        };
        session.execute = async (sql, params, budget) => { checkFinal(budget); return execute(sql, params, budget); };
        session.commit = async budget => { checkFinal(budget); return commit(budget); };
        return session;
      };
      const { result } = await run(c); assert.equal(result.ok, true); assert.ok(identitiesAtAuthority);
      const event = c.db.events.find(e => e.budget?.checkpoint === expected.checkpoint);
      assert.ok(event); assertBudget(event.budget);
      assert.equal(event.budget.deadlineAt, event.budget.authorityEnvelope.response.expiresAt);
    } finally { clock.mock.restore(); }
  });
  test(`P1 expiresAt durante validação síncrona: reamostra final bloqueia ${expected.checkpoint}`, async () => {
    let now = Date.now(), sample = 0, arm = false;
    // Resposta e início da guarda válidos; limite atingido depois dos hashes da guarda.
    const clock = mock.method(Date, 'now', () => arm ? (sample++ < 2 ? now : now + 1) : now);
    try {
      const c = await fixture(), original = c.supervisor.finalAuthorityFresh;
      c.supervisor.finalAuthorityFresh = async request => {
        const response = await original(request);
        if (request.checkpoint === expected.checkpoint) { response.expiresAt = response.capturedAt + 1; arm = true; }
        return response;
      };
      const { preflight, result } = await run(c); assert.ok(sample >= 3);
      arm = false; now += 1;
      await stoppedAtMutation(c, preflight, result, expected);
    } finally { clock.mock.restore(); }
  });
}
test('P1 identidade final atinge limite máximo preflight/janela 300s: zero DDL1', async () => {
  let now = Date.now(), delayed = false;
  const clock = mock.method(Date, 'now', () => now);
  try {
    const c = await fixture(); c.manifest.window.expiresAt = now + api.MAX_PREFLIGHT_AGE_MS;
    const preflight = await api.preflightRestricted0152(c.options); assert.equal(preflight.ok, true);
    c.db.options.beforeIdentity = async ({ id, call }) => {
      if (id === 3 && call === 4) { delayed = true; await Promise.resolve(); now = preflight.issuedAt + api.MAX_PREFLIGHT_AGE_MS; }
    };
    const result = await api.applyRestricted0152({ ...c.options, preflight });
    assert.equal(delayed, true); assert.equal(result.ok, false); assert.equal(writes(c.db).length, 0);
    assert.equal(c.consumedClaims.size, 1); sanitized(result);
  } finally { clock.mock.restore(); }
});
for (const [name, transform] of [
  ['CRLF', bytes => Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'))],
  ['newline extra', bytes => Buffer.concat([bytes, Buffer.from('\n')])],
  ['newline removido', bytes => bytes.subarray(0, bytes.length - 1)],
  ['corrupção byte', bytes => { const altered = Buffer.from(bytes); altered[0] ^= 1; return altered; }],
]) {
  test(`hash BRUTO SQL: ${name} no filesystem ou HEAD é recusado antes conexão`, async () => {
    for (const sources of [['filesystem'], ['filesystem', 'head']]) {
      const c = await fixture();
      artifactVariant = { relative: 'drizzle/0152_catalogo_upload_finalizacoes.sql', sources, transform };
      try {
        assert.notEqual(hash(transform(exactSqlBytes)), api.EXPECTED_SQL_SHA256);
        assert.deepEqual(await api.loadRestricted0152Attestation(), { ok: false, reason: 'local_attestation_failed' });
        const result = await api.preflightRestricted0152(c.options);
        assert.equal(result.ok, false); assert.equal(c.db.sessions.length, 0); assert.equal(writes(c.db).length, 0); sanitized(result);
      } finally { artifactVariant = null; }
    }
  });
}
test('hash BRUTO estrito: CRLF de schema/snapshot/review rejeitado sem conexão', async () => {
  for (const relative of ['drizzle/schema-catalogo-upload.ts', 'drizzle/meta/0152_snapshot.json', 'server/catalogoMatMedUploadFinalizacaoDb.ts']) {
    const c = await fixture(); artifactVariant = { relative, sources: ['filesystem'], transform: bytes => Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n')) };
    try {
      const result = await api.preflightRestricted0152(c.options);
      assert.equal(result.ok, false); assert.equal(c.db.sessions.length, 0); sanitized(result);
    } finally { artifactVariant = null; }
  }
});

// Regressões diretas P2/P1 da factory real: mysql/socket inteiramente falsos, sem rede/driver.
// Certificado B público e sintético, gerado offline; nenhuma chave privada é incorporada.
const factoryPeerBPem = `-----BEGIN CERTIFICATE-----
MIIDJzCCAg+gAwIBAgIBAjANBgkqhkiG9w0BAQsFADAdMRswGQYDVQQDDBJkYi5l
eGFtcGxlLmludmFsaWQwHhcNMjYxMTI1MjMzNDQ3WhcNMzYxMTIyMjMzNDQ3WjAd
MRswGQYDVQQDDBJkYi5leGFtcGxlLmludmFsaWQwggEiMA0GCSqGSIb3DQEBAQUA
A4IBDwAwggEKAoIBAQCgv83+mB+3JyTsc4OrMQZF/acdCK4TAy40G8Tox83PP+Xs
I3n8PKSSV+j6HhDp8fZ1LzOhkcaVF75faG7dlyCOD2ghc0+8hDRAWAs/wDMQyHch
sZfJ/hXV66PwBeu35ZIvcZ5Xh4l6m2zGebIPd5oH1NREytLY9Lt+xQ1YW0tUGgPn
JTxJxZER9G8D+4tYbZ20PHjiRbbML3lxbZfxqdTS/bnxomvBm0rk2SVY4S8jsTvt
SfeIUwLNlBcZTSPPnnmce3j5m2VOoSgwWKpldo80wLmjhdqbk7WbeRcnS/HBU98J
BSw//9NRKZ8zirBwmpwJkPcF70BHoGR4Zfv7wd5rAgMBAAGjcjBwMB0GA1UdDgQW
BBT8U1gK2GGXnnm1L/QcqRQq2NkX1jAfBgNVHSMEGDAWgBT8U1gK2GGXnnm1L/Qc
qRQq2NkX1jAPBgNVHRMBAf8EBTADAQH/MB0GA1UdEQQWMBSCEmRiLmV4YW1wbGUu
aW52YWxpZDANBgkqhkiG9w0BAQsFAAOCAQEAVo6i/EP2+j9Bhz9YGAzjSnPop7rq
WUjkORMzDjLoAZ2kC4g2zQqK5YO5lH0bb+EG2b4R1OjQdoABKcTIB7TlhzyZH4pY
bIL1S1+L5bdhKJ/cAjevGMGWf+APrYnFvc7Tg50DS0MwQRAIEVsisW2NSGzPM57L
A2XrpCATQbzsO3FXfF1g8Zh+PB7zx8RS1bzryAr5Mwk+K4Wy6uZHRS+9GkZQ2zj3
KhY4kGP6TTg/whoy5f4ikmM2ntl97ZaCWtwoJ3kQhZsoyDH1gqnYBas/pUmN6dMw
jnqiEqZirWVJmPViq/joALvyaQzFzsW2SbC0hXc1PEzpkEau1iiN82nCSw==
-----END CERTIFICATE-----`;
const factoryPeerB = new crypto.X509Certificate(factoryPeerBPem);
const factoryIdentitySql = '/* 0152 adapter identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`';

// Só é chamada quando estes testes forem autorizados/executados. Usa a fixture positiva
// existente, não fabrica/clona/reassina budget: conserva a referência original do evento.
async function captureFactoryDispatches(leaseMs = 25000) {
  const c = await fixture(), original = c.supervisor.finalAuthorityFresh;
  c.supervisor.finalAuthorityFresh = async request => {
    const response = await original(request);
    if (mutationCases.some(e => e.checkpoint === request.checkpoint)) {
      response.expiresAt = Math.min(response.capturedAt + leaseMs, c.manifest.window.expiresAt);
    }
    return response;
  };
  const { result } = await run(c);
  assert.equal(result.ok, true); assert.equal(result.noRetry, true); assert.equal(result.retryAllowed, false);
  const events = new Map(mutationCases.map(({ checkpoint }) => {
    const event = c.db.events.find(e => e.budget?.checkpoint === checkpoint);
    assert.ok(event, `budget real capturado no evento ${checkpoint}`);
    const call = c.db.mutationCalls.find(e => e.budget?.checkpoint === checkpoint);
    assert.strictEqual(event.budget, call.budget, 'preservar o objeto original enviado pelo núcleo');
    assertBudget(event.budget);
    return [checkpoint, event];
  }));
  return { target: c.options.canonicalTarget, events };
}
async function directFakeTlsFactory(target) {
  const state = { peer: cert.toLegacyObject(), peerReads: 0, identityCalls: 0, rawCalls: [], onPeer: undefined, closed: false };
  const socket = {
    encrypted: true, authorized: true, authorizationError: undefined,
    getPeerCertificate(detailed) {
      assert.equal(detailed, true); state.peerReads += 1; state.onPeer?.(); return state.peer;
    },
  };
  const raw = {
    connection: { stream: socket },
    async query(sql, params = []) {
      assert.equal(state.closed, false);
      if (sql === factoryIdentitySql) {
        state.identityCalls += 1;
        return [[{ database_name: target.databaseName, server_version: target.serverVersion, connection_id: 'synthetic-direct-factory' }], []];
      }
      // Contagem na entrada do raw, sem budget guard no fake que possa mascarar envio tardio.
      state.rawCalls.push({ op: 'query', sql, params: clone(params), at: Date.now() });
      return [{ affectedRows: 1 }, []];
    },
    async commit() { assert.equal(state.closed, false); state.rawCalls.push({ op: 'commit', at: Date.now() }); },
    async rollback() { throw new Error('rollback não pertence ao despacho direto desta fixture'); },
    async end() { state.closed = true; },
  };
  let connections = 0;
  const factory = api.createInjectedMysql2TlsFactory({
    mysql: { async createConnection(options) {
      connections += 1;
      assert.equal(options.host, target.host); assert.equal(options.port, target.port);
      assert.equal(options.database, target.databaseName); assert.equal(options.multipleStatements, false);
      assert.equal(options.ssl.rejectUnauthorized, true); assert.equal(options.ssl.verifyIdentity, true);
      return raw;
    } },
    connectionOptions: {
      host: target.host, port: target.port, database: target.databaseName,
      ssl: { ca: pem, servername: target.host, rejectUnauthorized: true, verifyIdentity: true },
    },
  });
  assert.equal(connections, 0, 'construir a factory é inerte');
  const session = await factory.createConnection(); assert.equal(connections, 1);
  const identity = await session.getIdentity();
  assert.equal(identity.certificateFingerprint, fingerprint); assert.equal(identity.databaseName, target.databaseName);
  assert.equal(identity.tlsVerified, true); assert.equal(state.identityCalls, 1); assert.deepEqual(state.rawCalls, []);
  return { session, state, identity };
}
function directFactoryDispatch(session, event, budget = event.budget) {
  return event.op === 'commit' ? session.commit(budget) : session.execute(event.sql, event.params, budget);
}
function assertNoDirectRaw(state) {
  assert.deepEqual(state.rawCalls, [], 'zero raw.query de mutação / raw.commit após identidade');
  assert.equal(state.identityCalls, 1, 'não adicionar identidade/await após pin final');
}
function hookExactShaDigest(bytes, onDigest) {
  const priorHash = crypto.createHash;
  const hashing = mock.method(crypto, 'createHash', (...args) => {
    const inner = priorHash(...args), chunks = [];
    return {
      update(value, encoding) {
        chunks.push(Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value, encoding));
        inner.update(value, encoding); return this;
      },
      digest(encoding) {
        const value = inner.digest(encoding);
        if (args[0] === 'sha256' && encoding === 'hex' && Buffer.concat(chunks).equals(bytes)) onDigest();
        return value;
      },
    };
  });
  syncBuiltinESMExports();
  return () => { hashing.mock.restore(); syncBuiltinESMExports(); };
}

for (const { checkpoint } of mutationCases) {
  test(`factory DIRETA budget ausente/inválido: zero raw ${checkpoint}`, async () => {
    let now = Date.now(), direct;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      // Passar undefined explicitamente aqui, sem usar o default do helper.
      const missing = () => event.op === 'commit' ? direct.session.commit() : direct.session.execute(event.sql, event.params);
      await assert.rejects(missing, /dispatch_budget_invalid/);
      await assert.rejects(() => directFactoryDispatch(direct.session, event, {}), /dispatch_budget_invalid/);
      assertNoDirectRaw(direct.state);
    } finally { try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA budget expirado: zero raw ${checkpoint}`, async () => {
    let now = Date.now(), direct;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      now = event.budget.deadlineAt;
      await assert.rejects(() => directFactoryDispatch(direct.session, event), /fresh_external_authority_required/);
      assertNoDirectRaw(direct.state);
    } finally { try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA peer consome último 1ms: zero raw ${checkpoint}`, async () => {
    let now = Date.now(), direct, consumed = false;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(1), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      assert.equal(event.budget.deadlineAt, now + 1);
      direct.state.onPeer = () => { consumed = true; now += 1; };
      await assert.rejects(() => directFactoryDispatch(direct.session, event), /fresh_external_authority_required/);
      assert.equal(consumed, true); assert.equal(now, event.budget.deadlineAt); assertNoDirectRaw(direct.state);
    } finally { try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA hash do peer consome último 1ms: zero raw ${checkpoint}`, async () => {
    let now = Date.now(), direct, restoreHash, hashes = 0;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(1), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      assert.equal(event.budget.deadlineAt, now + 1);
      restoreHash = hookExactShaDigest(cert.raw, () => { hashes += 1; now += 1; });
      await assert.rejects(() => directFactoryDispatch(direct.session, event), /fresh_external_authority_required/);
      assert.equal(hashes, 1); assert.equal(now, event.budget.deadlineAt); assertNoDirectRaw(direct.state);
    } finally { restoreHash?.(); try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA hash/vínculos vencem após amostra inicial: reamostra bloqueia raw ${checkpoint}`, async () => {
    let now = Date.now(), direct, restoreHash, hashes = 0;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(1), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      assert.equal(event.budget.deadlineAt, now + 1);
      const requestBytes = Buffer.from(JSON.stringify(stable(event.budget.authorityEnvelope.request)));
      // assertFreshAuthority já recebeu a amostra válida; o hash real avança o relógio.
      restoreHash = hookExactShaDigest(requestBytes, () => { hashes += 1; now += 1; });
      await assert.rejects(() => directFactoryDispatch(direct.session, event), /dispatch_budget_expired/);
      assert.equal(hashes, 1); assert.equal(now, event.budget.deadlineAt); assertNoDirectRaw(direct.state);
    } finally { restoreHash?.(); try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA budget positivo 1ms: pin/guarda/raw sem await ${checkpoint}`, async () => {
    let now = Date.now(), direct, microtaskRan = false;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(1), event = captured.events.get(checkpoint);
      direct = await directFakeTlsFactory(captured.target);
      assert.equal(event.budget.deadlineAt, now + 1);
      direct.state.onPeer = () => queueMicrotask(() => {
        microtaskRan = true; now += 1; direct.state.peer = factoryPeerB.toLegacyObject();
      });
      const result = await directFactoryDispatch(direct.session, event);
      assert.equal(direct.state.rawCalls.length, 1); assert.equal(direct.state.identityCalls, 1);
      const sent = direct.state.rawCalls[0];
      assert.equal(sent.op, event.op === 'commit' ? 'commit' : 'query');
      assert.ok(sent.at < event.budget.deadlineAt, 'raw invocado antes da microtask e do deadline');
      assert.equal(microtaskRan, true); assert.equal(now, event.budget.deadlineAt);
      if (event.op === 'execute') {
        assert.deepEqual(result, { affectedRows: 1 }); assert.equal(sent.sql, event.sql); assert.deepEqual(sent.params, event.params);
      }
    } finally { try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
  test(`factory DIRETA certA→certB válido mesmo host/hash diferente entre identidade e despacho: zero raw ${checkpoint}`, async () => {
    let now = Date.now(), direct;
    const clock = mock.method(Date, 'now', () => now);
    try {
      const captured = await captureFactoryDispatches(), event = captured.events.get(checkpoint);
      for (const candidate of [cert, factoryPeerB]) {
        assert.equal(candidate.checkHost(captured.target.host), captured.target.host);
        assert.ok(Date.parse(candidate.validFrom) <= now && now <= Date.parse(candidate.validTo));
      }
      assert.notEqual(hash(factoryPeerB.raw), fingerprint);
      direct = await directFakeTlsFactory(captured.target);
      assert.equal(direct.identity.certificateFingerprint, fingerprint);
      direct.state.peer = factoryPeerB.toLegacyObject();
      assert.ok(now < event.budget.deadlineAt, 'budget permanece válido: recusa deve ser pelo pin, não tempo');
      await assert.rejects(() => directFactoryDispatch(direct.session, event), /tls_peer_changed/);
      assertNoDirectRaw(direct.state);
    } finally { try { await direct?.session.close(); } finally { clock.mock.restore(); } }
  });
}

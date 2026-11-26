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
];
const earlier = [...Array.from({ length: 104 }, (_, i) => ({ id: i + 1, hash: i < 3 ? `synthetic-legacy-${i}` : hash(`synthetic-${i}`), created_at: i + 1 })), { id: 105, ...m144 }];
const fixtureBytes = JSON.stringify(stable(earlier));
const baseline = [...clone(earlier), ...priorTail.map((m, idx) => ({ id: 106 + idx, ...m }))];
let remapFixtureHash = true, gitState = {}, gitCalls = 0, fsCalls = 0;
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
    if (gitState.changed === relative) stdout = Buffer.concat([stdout, Buffer.from('fixture-altered')]);
  } else throw new Error('unexpected Git command');
  return { stdout: Buffer.from(stdout), stderr: '' };
}
childProcess.execFile = Object.assign((command, args, _options, callback) => {
  syntheticGit(command, args).then(r => callback(null, r.stdout, ''), e => callback(e));
}, { [promisify.custom]: syntheticGit });
fs.readFile = async (...args) => { fsCalls++; return realRead(...args); };
syncBuiltinESMExports();
const beforeImport = { gitCalls, fsCalls };
const api = await import('../../scripts/migrations/0151-cadastro-bases-mat-med-restrita.mjs');
assert.deepEqual({ gitCalls, fsCalls }, beforeImport, 'import deve ser 100% inerte');
test.after(() => { crypto.createHash = realHash; childProcess.execFile = realExec; fs.readFile = realRead; syncBuiltinESMExports(); });

const oldTests = await realRead(new URL('tests/scripts/0145-rpa-execucao-verificada.test.mjs', root), 'utf8');
const pem = oldTests.match(/const pem = `([\s\S]*?)`;/)[1];
const cert = new crypto.X509Certificate(pem), fingerprint = hash(cert.raw);
const exactSqlFile = (await realRead(new URL('drizzle/0151_cadastro_bases_mat_med.sql', root), 'utf8')).replace(/\r\n/g, '\n');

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
        check(); return {
          ...db.target, tlsVerified: true, tls,
          connectionId: db.options.reusedSession ? 'same' : `session-${id}`, ...(db.options.identity?.(id, db.ddlStep > 0) ?? {}),
        };
      },
      async query(sql, params = []) {
        check(); db.events.push({ op: 'read', id, sql, params: clone(params) });
        const physical = db.sortedPhysical(); db.options.catalog?.(physical, db.ddlStep > 0, id);
        let value;
        if (sql.includes('0151 tables')) value = physical.tables;
        else if (sql.includes('0151 columns')) value = physical.columns;
        else if (sql.includes('0151 indexes')) value = physical.indexes;
        else if (sql.includes('0151 foreign keys')) value = physical.foreignKeys;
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
      async execute(sql, params = []) {
        check(); db.events.push({ op: 'execute', id, sql, params: clone(params) });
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
        pending.push({ id: 112, hash: params[0], created_at: params[1] });
        db.options.pending?.(pending);
        if (db.options.failInsert) throw new Error('SECRET insert detail');
        return { affectedRows: db.options.affectedRows ?? 1 };
      },
      async beginTransaction() { check(); assert.equal(pending, null); db.events.push({ op: 'begin', id }); pending = clone(db.ledger); if (db.options.failBegin) throw new Error('SECRET begin'); },
      async commit() { check(); assert.notEqual(pending, null); db.events.push({ op: 'commit', id }); db.ledger = pending; pending = null; db.lockOwner = null; db.options.afterCommit?.(db); if (db.options.failCommit) throw new Error('SECRET commit'); },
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
    reference: 'synthetic-target', host: 'db.example.invalid', databaseName: `synthetic_${++sequence}`,
    serverProduct: 'tidb', serverVersion: '8.0.11-TiDB-v8.5.3-serverless', certificateFingerprint: fingerprint, certificatePem: pem,
  };
  const publicTarget = Object.fromEntries(Object.entries(canonicalTarget).filter(([k]) => k !== 'certificatePem'));
  const db = new Database(options, publicTarget), attestation = await api.loadRestricted0151Attestation();
  assert.equal(attestation.ok, true);
  const context = {
    db, manifest: {
      approvedBy: 'Sergio', issue: 34, scope: [api.MIGRATION_TAG], approvalRevision: revision, reviewRevision: revision,
      gitRevision: revision, reviewReference: 'synthetic-review-only', exactSql: api.EXPECTED_SQL_SHA256, fileSha256: clone(attestation.fileSha256),
      canonicalTarget: publicTarget, physicalContract: clone(api.EXPECTED_PHYSICAL_CONTRACT),
      authorization: {
        reference: 'synthetic-approval-only',
        operator: 'synthetic-operator',
        operation: 'applyRestricted0151',
        only0151: true,
        approvedBy: 'Sergio',
      },
      reservation: {
        reference: 'synthetic-reservation-only', issue: 34, status: 'MIGRAÇÃO RESERVADA', exclusive: true,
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
        reference: 'synthetic-window-0151',
        approvedBy: 'Sergio',
        issuedAt: Date.now(),
        expiresAt: Date.now() + 290000,
      },
    },
  };
  context.options = {
    canonicalTarget, createConnection: db.connect.bind(db), readIssueApprovalManifest: async request => {
      assert.deepEqual(request, { issue: 34, migrationTag: api.MIGRATION_TAG, approvalRevision: revision }); return clone(context.manifest);
    },
  };
  return context;
}
async function run(c) {
  const preflight = await api.preflightRestricted0151(c.options); assert.equal(preflight.ok, true);
  return { preflight, result: await api.applyRestricted0151({ ...c.options, preflight }) };
}
const writes = db => db.events.filter(e => e.op === 'execute');
function noMarker(db) { assert.equal(writes(db).some(e => e.sql.startsWith('INSERT')), false); }
function sanitized(value) {
  const text = JSON.stringify(value);
  for (const bad of ['SECRET', 'db.example.invalid', 'synthetic_', fingerprint, 'session-']) assert.equal(text.includes(bad), false);
  assert.equal(value.noRetry, true); assert.equal(value.retryAllowed, false);
}

test('import inerte, hash SQL exato e contrato físico 0146-grade', () => {
  assert.deepEqual({ gitCalls: beforeImport.gitCalls, fsCalls: beforeImport.fsCalls }, beforeImport);
  assert.equal(hash(exactSqlFile), api.EXPECTED_SQL_SHA256);
  assert.equal(api.EXPECTED_STATEMENT_HASHES.length, 11);
});

test('caminho completo: executa 11 DDLs exatas, prova física independente, lock e nova sessão pós-COMMIT (111 -> 112)', async () => {
  const c = await fixture(), { preflight, result } = await run(c);
  assert.equal(result.ok, true); assert.equal(result.phase, 'complete');
  assert.equal(result.ddlCount, 11); assert.equal(result.ddlVerifiedCount, 11); assert.equal(result.uncertain, false);
  assert.equal(c.db.ledger.length, 112);
  assert.deepEqual(c.db.ledger.slice(0, 111), baseline);
  assert.equal((await api.applyRestricted0151({ ...c.options, preflight })).ok, false);
  sanitized(preflight); sanitized(result);
});

test('negativo 1: recusa ledger sem 0150 (110 linhas), truncado ou digest histórico inválido', async () => {
  assert.throws(() => api.assert0151LedgerBaseline(baseline.slice(0, 110)), /baseline_count_invalid/);
  const cSem0150 = await fixture({ customLedger: baseline.slice(0, 110) });
  assert.equal((await api.preflightRestricted0151(cSem0150.options)).ok, false);
  remapFixtureHash = false;
  try { assert.throws(() => api.assert0151LedgerBaseline(baseline), /fixed_baseline_digest_invalid/); }
  finally { remapFixtureHash = true; }
});

test('negativo 2: recusa layout inválido e colisão de marker no ledger', async () => {
  for (const mutate of [l => { l[0].EXTRA = ''; }, l => { l[1].COLUMN_TYPE = 'varchar(64)'; }, l => { l[2].IS_NULLABLE = 'NO'; }, l => { l[1].ORDINAL_POSITION = 3; }]) {
    const c = await fixture(); mutate(c.db.layout);
    assert.equal((await api.preflightRestricted0151(c.options)).ok, false);
  }
  const colided = clone(baseline); colided.at(-1).hash = 'f'.repeat(64);
  assert.throws(() => api.assert0151LedgerBaseline(colided));
});

test('negativo 3: pós-COMMIT recusa reescrita de hash antigo ou COMMIT incerto sem rollback/retry', async () => {
  for (const opt of [{ failCommit: true }, { afterCommit: db => { db.ledger[5].hash = 'b'.repeat(64); } }]) {
    const c = await fixture(opt), { preflight, result } = await run(c);
    assert.equal(result.ok, false); assert.equal(result.journalOutcomeUncertain, true);
    assert.equal(c.db.events.some(e => e.op === 'rollback'), false);
    assert.equal((await api.applyRestricted0151({ ...c.options, preflight })).ok, false);
    sanitized(result);
  }
});

test('negativo 4: catálogo exige preservação integral de contrato_regras_auditoria, tabela nova vazia e sem FKs indevidas', async () => {
  const mutations = [
    cat => { const col = cat.columns.find(r => r.TABLE_NAME === 'bases_mat_med'); col.EXTRA = 'wrong_extra'; },
    cat => { cat.columns.push({ TABLE_NAME: 'bases_mat_med', ORDINAL_POSITION: 99, COLUMN_NAME: 'extra_col', COLUMN_TYPE: 'int', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, EXTRA: '' }); },
    cat => { const idx = cat.indexes.find(r => r.TABLE_NAME === 'bases_mat_med'); idx.SUB_PART = 10; },
    cat => { cat.foreignKeys.push({ TABLE_NAME: 'bases_mat_med', REFERENCED_TABLE_NAME: 'convenios', CONSTRAINT_NAME: 'fk_unexpected' }); },
    cat => { const idx = cat.columns.findIndex(r => r.TABLE_NAME === 'contrato_regras_auditoria' && r.COLUMN_NAME === 'mat_med_base_preco'); cat.columns.splice(idx, 1); },
  ];
  for (const mutate of mutations) {
    const c = await fixture({ catalog: (cat, created, id) => { if (created && id !== 3) mutate(cat); } });
    const { result } = await run(c);
    assert.equal(result.ok, false); assert.equal(result.phase, 'verify-ddl');
    assert.equal(result.ddlCount, 11); assert.equal(result.ddlVerifiedCount, 0); assert.equal(result.uncertain, true);
    noMarker(c.db); sanitized(result);
  }

  const cNotEmpty = await fixture({ tableCounts: (tbl, created) => created && tbl === 'bases_mat_med' ? 1 : 14 });
  const { result: rNotEmpty } = await run(cNotEmpty);
  assert.equal(rNotEmpty.ok, false); assert.equal(rNotEmpty.phase, 'verify-ddl'); noMarker(cNotEmpty.db);

  const cCountDrift = await fixture({ tableCounts: (tbl, created) => tbl === 'bases_mat_med' ? 0 : (created ? 15 : 14) });
  const { result: rDrift } = await run(cCountDrift);
  assert.equal(rDrift.ok, false); assert.equal(rDrift.phase, 'verify-ddl'); noMarker(cCountDrift.db);
});

test('negativo 5: revogação ou expiração após 1º DDL interrompe imediatamente antes do 2º DDL e do marker', async () => {
  const cRev = await fixture(); cRev.db.options.afterStep = (_db, step) => { if (step === 1) cRev.manifest.reservation.exclusive = false; };
  const { result: rRev } = await run(cRev);
  assert.equal(rRev.ok, false); assert.equal(rRev.ddlCount, 1); assert.equal(rRev.ddlVerifiedCount, 0); assert.equal(rRev.uncertain, true); noMarker(cRev.db);

  const cExp = await fixture(); const now = Date.now(); let clock;
  cExp.db.options.afterStep = (_db, step) => { if (step === 1) clock = mock.method(Date, 'now', () => now + 300001); };
  try {
    const { result: rExp } = await run(cExp);
    assert.equal(rExp.ok, false); assert.equal(rExp.ddlCount, 1); assert.equal(rExp.ddlVerifiedCount, 0); assert.equal(rExp.uncertain, true); noMarker(cExp.db);
  } finally { clock?.mock.restore(); }
});

test('negativo 6: troca de callbacks, sessão reutilizada, git sujo, TLS inseguro ou pré-existência bloqueiam', async () => {
  const c = await fixture(), p = await api.preflightRestricted0151(c.options);
  const rSwap = await api.applyRestricted0151({ ...c.options, preflight: p, createConnection: () => c.db.connect() });
  assert.equal(rSwap.ok, false); assert.equal(writes(c.db).length, 0);

  for (const kind of ['reusedObject', 'reusedSession', 'sharedTls', 'preexisting']) {
    const cBad = await fixture({ [kind]: true });
    assert.equal((await api.preflightRestricted0151(cBad.options)).ok, false);
  }

  const cDirty = await fixture(); gitState = { dirty: true };
  try { assert.equal((await api.preflightRestricted0151(cDirty.options)).ok, false); assert.equal(cDirty.db.sessions.length, 0); }
  finally { gitState = {}; }

  let connectCalls = 0;
  const mysql = { createConnection: () => { connectCalls++; throw new Error('must not connect'); } };
  assert.throws(() => api.createInjectedMysql2TlsFactory({ mysql, connectionOptions: { host: 'db.example.invalid', database: 'qa' } }));
  api.createInjectedMysql2TlsFactory({
    mysql,
    connectionOptions: { host: 'db.example.invalid', database: 'qa', ssl: { ca: 'synthetic-ca', servername: 'db.example.invalid', rejectUnauthorized: true, verifyIdentity: true } },
  });
  assert.equal(connectCalls, 0);
});

test('negativo 7: ACKs sem efeito físico real param em verify-ddl com ddlVerifiedCount=0 e uncertain=true', async () => {
  const c = await fixture({ ackWithoutEffect: true });
  const { result } = await run(c);
  assert.equal(result.ok, false); assert.equal(result.phase, 'verify-ddl');
  assert.equal(result.ddlCount, 11); assert.equal(result.ddlVerifiedCount, 0);
  assert.equal(result.ddlOutcomeUncertain, true); assert.equal(result.uncertain, true); noMarker(c.db); sanitized(result);
});

test('negativo 8 (E01): recusa reserva de preparação ou autorização/delegação contraditória antes de conectar', async () => {
  const cases = [
    m => { m.reservation.preparationOnly = true; },
    m => { delete m.reservation.preparationOnly; },
    m => { m.authorization.approvedBy = 'OutroAprovador'; },
    m => { delete m.authorization.approvedBy; },
    m => { m.authorization.migrationTag = '0150_permissoes_escopo_esteira'; },
    m => { m.reservation.approvedBy = 'OutroAprovador'; },
  ];
  for (const mutate of cases) {
    const c = await fixture();
    mutate(c.manifest);
    const res = await api.preflightRestricted0151(c.options);
    assert.equal(res.ok, false);
    assert.equal(res.phase, 'preflight');
    assert.equal(c.db.sessions.length, 0);
    assert.equal(writes(c.db).length, 0);
    sanitized(res);
  }
});

test('negativo 9 (E02): exige janela exclusiva, referência e aprovador coerentes com o pacote 0151 antes de conectar', async () => {
  const cases = [
    m => { m.window.exclusive = false; },
    m => { delete m.window.exclusive; },
    m => { delete m.window.reference; },
    m => { m.window.reference = 'x'; },
    m => { m.window.approvedBy = 'OutroAprovador'; },
    m => { delete m.window.approvedBy; },
    m => { m.window.migrationTag = '0150_permissoes_escopo_esteira'; },
  ];
  for (const mutate of cases) {
    const c = await fixture();
    mutate(c.manifest);
    const res = await api.preflightRestricted0151(c.options);
    assert.equal(res.ok, false);
    assert.equal(res.phase, 'preflight');
    assert.equal(c.db.sessions.length, 0);
    assert.equal(writes(c.db).length, 0);
    sanitized(res);
  }
});

test('negativo 10 (E03): exige prova de homologação no caminho proof ou exceção específica 0151 nunca herdada da 0150', async () => {
  const cases = [
    m => { m.backupExceptionOrProof.homologationVerified = false; },
    m => { delete m.backupExceptionOrProof.homologationVerified; },
    m => { delete m.backupExceptionOrProof.homologationReference; },
    m => {
      m.backupExceptionOrProof = {
        kind: 'exception',
        approvedBy: 'Sergio',
        confirmed: true,
        migrationTag: '0150_permissoes_escopo_esteira',
        confirmationReference: 'issue-34-comment-0150',
        riskReference: 'risk-0150',
        exceptionAuthorized: true,
        waivedRequirements: ['backup', 'recovery', 'homologation'],
      };
    },
    m => {
      m.backupExceptionOrProof = {
        kind: 'exception',
        approvedBy: 'Sergio',
        confirmed: true,
        migrationTag: api.MIGRATION_TAG,
        inheritedFrom: '0150_permissoes_escopo_esteira',
        confirmationReference: 'issue-34-comment-0151',
        riskReference: 'risk-0151',
        exceptionAuthorized: true,
        waivedRequirements: ['backup', 'recovery', 'homologation'],
      };
    },
  ];
  for (const mutate of cases) {
    const c = await fixture();
    mutate(c.manifest);
    const res = await api.preflightRestricted0151(c.options);
    assert.equal(res.ok, false);
    assert.equal(res.phase, 'preflight');
    assert.equal(c.db.sessions.length, 0);
    assert.equal(writes(c.db).length, 0);
    sanitized(res);
  }

  // Caminho de exceção específica própria da 0151 deve passar normalmente
  const cEx = await fixture();
  cEx.manifest.backupExceptionOrProof = {
    kind: 'exception',
    approvedBy: 'Sergio',
    confirmed: true,
    migrationTag: api.MIGRATION_TAG,
    confirmationReference: 'issue-34-excecao-0151',
    riskReference: 'risk-aceito-0151',
    exceptionAuthorized: true,
    waivedRequirements: ['backup', 'recovery', 'homologation'],
  };
  const { result: rEx } = await run(cEx);
  assert.equal(rEx.ok, true);
  assert.equal(rEx.phase, 'complete');
  sanitized(rEx);
});

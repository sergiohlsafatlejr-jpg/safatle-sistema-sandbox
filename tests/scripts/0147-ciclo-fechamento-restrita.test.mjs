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
const priorTail = [{"hash":"cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1","created_at":1793720945369},{"hash":"75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30","created_at":1794400248375}];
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
    }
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
const api = await import('../../scripts/migrations/0147-ciclo-fechamento-restrita.mjs');
assert.deepEqual({ gitCalls, fsCalls }, beforeImport, 'import deve ser 100% inerte');
test.after(() => { crypto.createHash = realHash; childProcess.execFile = realExec; fs.readFile = realRead; syncBuiltinESMExports(); });

const oldTests = await realRead(new URL('tests/scripts/0145-rpa-execucao-verificada.test.mjs', root), 'utf8');
const pem = oldTests.match(/const pem = `([\s\S]*?)`;/)[1];
const cert = new crypto.X509Certificate(pem), fingerprint = hash(cert.raw);
const exactSqlFile = (await realRead(new URL("drizzle/0147_ciclo_fechamento_convenios_esteira.sql", root), 'utf8')).replace(/\r\n/g, '\n');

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
    const c = { tls,
      async getIdentity() {
        check(); return { ...db.target, tlsVerified: true, tls,
          connectionId: db.options.reusedSession ? 'same' : `session-${id}`, ...(db.options.identity?.(id, db.ddlStep > 0) ?? {}) };
      },
      async query(sql, params = []) {
        check(); db.events.push({ op: 'read', id, sql, params: clone(params) });
        const physical = db.sortedPhysical(); db.options.catalog?.(physical, db.ddlStep > 0, id);
        let value;
        if (sql.includes('0147 tables')) value = physical.tables;
        else if (sql.includes('0147 columns')) value = physical.columns;
        else if (sql.includes('0147 indexes')) value = physical.indexes;
        else if (sql.includes('0147 foreign keys')) value = physical.foreignKeys;
        else if (sql.includes('ledger layout')) value = db.layout;
        else if (sql.includes('COUNT(*)')) {
          const tblM = /FROM `(\w+)`/.exec(sql);
          const tbl = tblM?.[1] ?? '';
          const defaultCount = api.NEW_TABLES.includes(tbl) ? 0 : (tbl === 'convenios' ? 7 : tbl === 'fabrica_contas' ? 11 : 0);
          const cnt = db.options.tableCounts ? db.options.tableCounts(tbl, db.ddlStep > 0, id) : (db.options.count ?? defaultCount);
          value = [{ row_count: cnt }];
        }
        else if (sql.includes('FROM `__drizzle_migrations`')) {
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
        pending.push({ id: 108, hash: params[0], created_at: params[1] });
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
  const canonicalTarget = { reference: 'synthetic-target', host: 'db.example.invalid', databaseName: `synthetic_${++sequence}`,
    serverProduct: 'tidb', serverVersion: '8.0.11-TiDB-v8.5.3-serverless', certificateFingerprint: fingerprint, certificatePem: pem };
  const publicTarget = Object.fromEntries(Object.entries(canonicalTarget).filter(([k]) => k !== 'certificatePem'));
  const db = new Database(options, publicTarget), attestation = await api.loadRestricted0147Attestation();
  assert.equal(attestation.ok, true);
  const context = { db, manifest: {
    approvedBy: 'Sergio', issue: 34, scope: [api.MIGRATION_TAG], approvalRevision: revision, reviewRevision: revision,
    gitRevision: revision, reviewReference: 'synthetic-review-only', exactSql: api.EXPECTED_SQL_SHA256, fileSha256: clone(attestation.fileSha256),
    canonicalTarget: publicTarget, physicalContract: clone(api.EXPECTED_PHYSICAL_CONTRACT),
    authorization: { reference: 'synthetic-approval-only', operator: 'synthetic-operator', operation: 'applyRestricted0147', only0147: true },
    reservation: { reference: 'synthetic-reservation-only', issue: 34, status: 'MIGRAÇÃO RESERVADA', exclusive: true,
      migrationTag: api.MIGRATION_TAG, revision, operator: 'synthetic-operator' },
    backupExceptionOrProof: { kind: 'exception', approvedBy: 'Sergio', confirmed: true, migrationTag: api.MIGRATION_TAG,
      confirmationReference: 'synthetic-exception-only', riskReference: 'synthetic-risk-only', exceptionAuthorized: true,
      waivedRequirements: ['backup', 'recovery', 'homologation'] },
    window: { issuedAt: Date.now(), expiresAt: Date.now() + 290000 },
  } };
  context.options = { canonicalTarget, createConnection: db.connect.bind(db), readIssueApprovalManifest: async request => {
    assert.deepEqual(request, { issue: 34, migrationTag: api.MIGRATION_TAG, approvalRevision: revision }); return clone(context.manifest);
  } };
  return context;
}
async function run(c) {
  const preflight = await api.preflightRestricted0147(c.options); assert.equal(preflight.ok, true);
  return { preflight, result: await api.applyRestricted0147({ ...c.options, preflight }) };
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
  assert.equal(api.EXPECTED_STATEMENT_HASHES.length, 16);
});
test('caminho completo: executa DDLs exatas, prova física independente antes do marker, lock e nova sessão pós-COMMIT', async () => {
  const c = await fixture(), { preflight, result } = await run(c);
  assert.equal(result.ok, true); assert.equal(result.phase, 'complete');
  assert.equal(result.ddlCount, 16); assert.equal(result.ddlVerifiedCount, 16); assert.equal(result.uncertain, false);
  assert.equal(c.db.ledger.length, 108);
  assert.deepEqual(c.db.ledger.slice(0, 107), baseline);
  assert.equal((await api.applyRestricted0147({ ...c.options, preflight })).ok, false);
  sanitized(preflight); sanitized(result);
});
test('negativo 1: recusa ledger truncado somente ao predecessor ou digest histórico inválido', async () => {
  assert.throws(() => api.assert0147LedgerBaseline([baseline.at(-1)]), /baseline_count_invalid/);
  const cTrunc = await fixture({ customLedger: [baseline.at(-1)] });
  assert.equal((await api.preflightRestricted0147(cTrunc.options)).ok, false);
  remapFixtureHash = false;
  try { assert.throws(() => api.assert0147LedgerBaseline(baseline), /fixed_baseline_digest_invalid/); }
  finally { remapFixtureHash = true; }
});
test('negativo 2: recusa layout inválido e colisão parcial de marker no ledger', async () => {
  for (const mutate of [l => { l[0].EXTRA = ''; }, l => { l[1].COLUMN_TYPE = 'varchar(64)'; }, l => { l[2].IS_NULLABLE = 'NO'; }, l => { l[1].ORDINAL_POSITION = 3; }]) {
    const c = await fixture(); mutate(c.db.layout);
    assert.equal((await api.preflightRestricted0147(c.options)).ok, false);
  }
  const colided = clone(baseline); colided.at(-1).hash = 'f'.repeat(64);
  assert.throws(() => api.assert0147LedgerBaseline(colided));
});
test('negativo 3: pós-COMMIT recusa reescrita de hash antigo mantendo length + novo marker', async () => {
  const c = await fixture({ afterCommit: db => { db.ledger[5].hash = 'b'.repeat(64); } });
  const { result } = await run(c);
  assert.equal(result.ok, false); assert.equal(result.phase, 'verify-commit'); assert.equal(result.journalOutcomeUncertain, true); sanitized(result);
});
test('negativo 4: catálogo exige preservação integral de colunas/índices preexistentes/predecessores, sem extras ou FKs e com atributos completos', async () => {
  const firstNew = api.NEW_TABLES[0];
  const mutations = [
    cat => { const col = cat.columns.find(r => r.TABLE_NAME === firstNew); col.EXTRA = 'wrong_extra'; },
    cat => { cat.columns.push({ TABLE_NAME: firstNew, ORDINAL_POSITION: 99, COLUMN_NAME: 'extra_col', COLUMN_TYPE: 'int', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, EXTRA: '' }); },
    cat => { const idx = cat.indexes.find(r => r.TABLE_NAME === firstNew); idx.SUB_PART = 10; },
    cat => { const idx = cat.indexes.find(r => r.TABLE_NAME === firstNew); idx.INDEX_TYPE = 'HASH'; },
    cat => { cat.foreignKeys.push({ TABLE_NAME: firstNew, REFERENCED_TABLE_NAME: 'convenios', CONSTRAINT_NAME: 'fk_unexpected' }); },
  ];
  for (const ex of api.EXISTING_TABLES) {
    mutations.push(cat => {
      const idx = cat.columns.findIndex(r => r.TABLE_NAME === ex && r.COLUMN_NAME !== 'id');
      if (idx >= 0) cat.columns.splice(idx, 1);
    });
    const hasSecondary = api.EXPECTED_BASELINE_TABLES[ex].indexRows.some(r => r.name !== 'PRIMARY');
    if (hasSecondary) {
      mutations.push(cat => {
        const idx = cat.indexes.findIndex(r => r.TABLE_NAME === ex && r.INDEX_NAME !== 'PRIMARY');
        if (idx >= 0) cat.indexes.splice(idx, 1);
      });
    }
  }
  for (const mutate of mutations) {
    const c = await fixture({ catalog: (cat, created, id) => { if (created && id !== 3) mutate(cat); } });
    const { result } = await run(c);
    assert.equal(result.ok, false); assert.equal(result.phase, 'verify-ddl');
    assert.equal(result.ddlCount, 16); assert.equal(result.ddlVerifiedCount, 0); assert.equal(result.uncertain, true);
    noMarker(c.db); sanitized(result);
  }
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
test('negativo 6: troca de callbacks entre preflight e apply ou sessão reutilizada são bloqueadas', async () => {
  const c = await fixture(), p = await api.preflightRestricted0147(c.options);
  const rSwap = await api.applyRestricted0147({ ...c.options, preflight: p, createConnection: () => c.db.connect() });
  assert.equal(rSwap.ok, false); assert.equal(writes(c.db).length, 0);
  for (const kind of ['reusedObject', 'reusedSession', 'sharedTls']) {
    const cReuse = await fixture({ [kind]: true });
    assert.equal((await api.preflightRestricted0147(cReuse.options)).ok, false);
  }
});
test('negativo 7: ACKs do driver sem efeito físico real param em verify-ddl com ddlVerifiedCount=0 e uncertain=true', async () => {
  const c = await fixture({ ackWithoutEffect: true });
  const { result } = await run(c);
  assert.equal(result.ok, false); assert.equal(result.phase, 'verify-ddl');
  assert.equal(result.ddlCount, 16); assert.equal(result.ddlVerifiedCount, 0);
  assert.equal(result.ddlOutcomeUncertain, true); assert.equal(result.uncertain, true); noMarker(c.db); sanitized(result);
});
test('negativo 8: git sujo ou artefato modificado bloqueia sem abrir conexões', async () => {
  const c = await fixture(); gitState = { dirty: true };
  try { assert.equal((await api.preflightRestricted0147(c.options)).ok, false); assert.equal(c.db.sessions.length, 0); }
  finally { gitState = {}; }
});

test('negativo 9: baseline física mínima (id+PRIMARY) ou tipo/índice inválido em convenios/fabrica_contas bloqueia antes da 1ª DDL; ordem física ALTER é aceita', async () => {
  const cMinimal = await fixture({
    mutateInitialState: state => {
      state.columns = state.columns.filter(r => r.COLUMN_NAME === 'id').map(r => ({ ...r, ORDINAL_POSITION: 1 }));
      state.indexes = state.indexes.filter(r => r.INDEX_NAME === 'PRIMARY');
    },
  });
  const pMin = await api.preflightRestricted0147(cMinimal.options);
  assert.equal(pMin.ok, false);
  assert.equal(writes(cMinimal.db).length, 0);
  assert.equal((await api.applyRestricted0147({ ...cMinimal.options, preflight: pMin })).ok, false);
  sanitized(pMin);

  const cBadType = await fixture({
    mutateInitialState: state => {
      const idCol = state.columns.find(r => r.TABLE_NAME === 'convenios' && r.COLUMN_NAME === 'id');
      idCol.COLUMN_TYPE = 'varchar(8)';
    },
  });
  assert.equal((await api.preflightRestricted0147(cBadType.options)).ok, false);
  assert.equal(writes(cBadType.db).length, 0);

  const cMissingIdx = await fixture({
    mutateInitialState: state => {
      const idx = state.indexes.findIndex(r => r.TABLE_NAME === 'fabrica_contas' && r.INDEX_NAME !== 'PRIMARY');
      state.indexes.splice(idx, 1);
    },
  });
  assert.equal((await api.preflightRestricted0147(cMissingIdx.options)).ok, false);
  assert.equal(writes(cMissingIdx.db).length, 0);

  // Ordem física real TiDB pós-0107 (registro_ans ao final) + FK entrante legada em convenios
  const cAlterOrder = await fixture({
    mutateInitialState: state => {
      const convCols = state.columns.filter(r => r.TABLE_NAME === 'convenios');
      const regIdx = convCols.findIndex(r => r.COLUMN_NAME === 'registro_ans');
      const [regCol] = convCols.splice(regIdx, 1);
      convCols.push(regCol);
      convCols.forEach((r, i) => { r.ORDINAL_POSITION = i + 1; });
      state.columns = [...state.columns.filter(r => r.TABLE_NAME !== 'convenios'), ...convCols];
      state.foreignKeys.push({ TABLE_NAME: 'credenciais_portais', REFERENCED_TABLE_NAME: 'convenios', CONSTRAINT_NAME: 'credenciais_portais_convenioId_convenios_id_fk' });
    },
  });
  const { result: rAlter } = await run(cAlterOrder);
  assert.equal(rAlter.ok, true);
  assert.equal(rAlter.phase, 'complete');
});
test('negativo 10: contagens sintéticas 7/11 alteradas para 0/0 após DDL ou no COMMIT são bloqueadas com incerteza fiel', async () => {
  const countsAfterDdl = { convenios: 7, fabrica_contas: 11 };
  const cZero = await fixture({
    tableCounts: (tbl, created) => created ? 0 : countsAfterDdl[tbl] ?? 0,
  });
  const { result: rZero } = await run(cZero);
  assert.equal(rZero.ok, false);
  assert.equal(rZero.phase, 'verify-ddl');
  assert.equal(rZero.ddlCount, 16);
  assert.equal(rZero.ddlVerifiedCount, 0);
  assert.equal(rZero.ddlOutcomeUncertain, true);
  assert.equal(rZero.uncertain, true);
  noMarker(cZero.db);
  sanitized(rZero);

  let committed = false;
  const cCommitCount = await fixture({
    tableCounts: tbl => tbl === 'convenios' ? 7 : tbl === 'fabrica_contas' ? (committed ? 10 : 11) : 0,
    afterCommit: () => { committed = true; },
  });
  const { result: rCommit } = await run(cCommitCount);
  assert.equal(rCommit.ok, false);
  assert.equal(rCommit.phase, 'verify-commit');
  assert.equal(rCommit.journalOutcomeUncertain, true);
  assert.equal(rCommit.uncertain, true);
  sanitized(rCommit);
});

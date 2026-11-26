import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as ex from '../../scripts/migrations/0153-limpeza-estruturas-vazias-restrita.mjs';

const sqlText = fs.readFileSync(path.join(ex.projectRoot, ex.SQL_PATH), 'utf8');
const plan = ex.buildPlan(sqlText);
const ledgerOk = () => [
  ...Array.from({ length: ex.LEDGER_ROWS_BEFORE - 1 }, (_, i) => ({ id: i + 1, hash: `h${i}`, created_at: 1000 + i })),
  { id: ex.LEDGER_ROWS_BEFORE, hash: ex.MARKER_0152.hash, created_at: ex.MARKER_0152.created_at },
];
const catalogOk = () => {
  const c = { tables: {}, columns: {}, inboundFks: {}, views: {}, columnFks: {} };
  for (const s of plan) {
    if (s.kind === 'table' && !ex.ABSENT_OK_TABLES.includes(s.table)) c.tables[s.table] = { rows: 0 };
    if (s.kind === 'column') { c.tables[s.table] = { rows: 10 }; c.columns[`${s.table}.${s.column}`] = { nonNull: 0, key: '', indexes: [] }; }
  }
  return c;
};

test('artefatos fixados e plano restrito aos 50 statements gerados', () => {
  const files = ex.attestFiles();
  assert.equal(Object.keys(files).length, 3);
  assert.equal(plan.length, 50);
  assert.equal(plan.filter(s => s.kind === 'table' && !s.extra).length, 15);
  assert.equal(plan.filter(s => s.kind === 'column').length, 35);
  assert.equal(plan.filter(s => s.extra).length, 0);
  assert.ok(!plan.some(s => s.table.startsWith('stagion_atendimentos_parados_')));
});

test('classify recusa qualquer statement fora de DROP TABLE / DROP COLUMN', () => {
  for (const s of ['DELETE FROM `x`;', 'DROP TABLE `x`; DROP TABLE `y`;', 'ALTER TABLE `x` ADD COLUMN `y` int;', 'TRUNCATE TABLE `x`;', 'DROP DATABASE `x`;'])
    assert.throws(() => ex.classify(s), /statement_fora_do_escopo/);
  assert.throws(() => ex.buildPlan(sqlText + '\n--> statement-breakpoint\nDROP TABLE `atendimentos`;'), /quantidade_de_statements/);
});

test('ledger: exige 113 linhas, 0152 no fim e ausência da 0153', () => {
  assert.equal(ex.evaluateLedger(ledgerOk()), true);
  assert.throws(() => ex.evaluateLedger(ledgerOk().slice(1)), /ledger_tamanho/);
  const semMarker = ledgerOk(); semMarker.at(-1).hash = 'outro';
  assert.throws(() => ex.evaluateLedger(semMarker), /ledger_sem_0152_no_fim/);
  const com0153 = ledgerOk(); com0153[5].hash = ex.EXPECTED_SQL_SHA256;
  assert.throws(() => ex.evaluateLedger(com0153), /ledger_ja_contem_0153/);
  const depois = [...ledgerOk(), { id: 999, hash: ex.EXPECTED_SQL_SHA256, created_at: ex.MIGRATION_TIMESTAMP }];
  assert.equal(ex.evaluateLedger(depois, { after: true }), true);
});

test('preflight aprova catálogo vazio e pula somente ausentes permitidas', () => {
  const r = ex.evaluatePreflight(plan, catalogOk());
  assert.equal(r.ok, true);
  assert.deepEqual(r.decisions.filter(d => d.action === 'pular_ausente').map(d => d.table).sort(), [...ex.ABSENT_OK_TABLES].sort());
  assert.equal(r.decisions.filter(d => d.action === 'executar').length, 47);
});

test('preflight reprova dados, FK, índice, PK, view e tabela inesperadamente ausente', () => {
  const t = plan.find(s => s.kind === 'table' && !s.extra && !ex.ABSENT_OK_TABLES.includes(s.table)).table;
  const col = plan.find(s => s.kind === 'column');
  const key = `${col.table}.${col.column}`;
  const casos = [
    [c => { c.tables[t].rows = 1; }, 'tabela_com_linhas'],
    [c => { c.inboundFks[t] = ['fk']; }, 'fk_entrante'],
    [c => { c.views[t] = ['v']; }, 'view_dependente'],
    [c => { delete c.tables[t]; }, 'tabela_ausente'],
    [c => { c.columns[key].nonNull = 3; }, 'coluna_com_valores'],
    [c => { c.columns[key].indexes = ['idx']; }, 'coluna_indexada'],
    [c => { c.columns[key].key = 'PRI'; }, 'coluna_chave_primaria'],
    [c => { c.columnFks[key] = ['fk']; }, 'coluna_em_fk'],
    [c => { delete c.columns[key]; }, 'coluna_ausente'],
  ];
  for (const [mut, esperado] of casos) {
    const c = catalogOk(); mut(c);
    const r = ex.evaluatePreflight(plan, c);
    assert.equal(r.ok, false, esperado);
    assert.ok(r.problems.some(p => p.startsWith(esperado)), esperado);
  }
});

// Conexão falsa que simula o banco a partir de um catálogo em memória.
function fakeDb({ rowsIn = null } = {}) {
  const tables = new Map();
  for (const s of plan) {
    if (s.kind === 'table' && !ex.ABSENT_OK_TABLES.includes(s.table)) tables.set(s.table, new Set(['id']));
    if (s.kind === 'column') { if (!tables.has(s.table)) tables.set(s.table, new Set(['id'])); tables.get(s.table).add(s.column); }
  }
  const ledger = ledgerOk();
  const executed = [];
  const q = async (sql, params = []) => {
    if (sql.startsWith('SELECT `id`, `hash`')) return [ledger.map(r => ({ ...r }))];
    if (sql.includes('table_type')) return [params[0].filter(t => tables.has(t)).map(t => ({ t }))];
    if (sql.includes('key_column_usage') || sql.includes('information_schema.views') || sql.includes('information_schema.statistics')) return [[]];
    if (sql.includes('`COLUMN_KEY`')) return [tables.get(params[0])?.has(params[1]) ? [{ k: '' }] : []];
    let m = /^SELECT COUNT\(\*\) AS n FROM `(\w+)`$/.exec(sql);
    if (m) return [[{ n: rowsIn === m[1] ? 1 : 0 }]];
    m = /^SELECT COUNT\(`(\w+)`\) AS n FROM `(\w+)`$/.exec(sql);
    if (m) return [[{ n: 0 }]];
    if (sql.startsWith('SELECT GET_LOCK') || sql.startsWith('SELECT RELEASE_LOCK')) return [[{ l: 1 }]];
    if (sql.startsWith('DROP TABLE')) { tables.delete(/`(\w+)`/.exec(sql)[1]); executed.push(sql); return [{}]; }
    m = /^ALTER TABLE `(\w+)` DROP COLUMN `(\w+)`;$/.exec(sql);
    if (m) { tables.get(m[1]).delete(m[2]); executed.push(sql); return [{}]; }
    if (sql.startsWith('INSERT INTO `__drizzle_migrations`')) { ledger.push({ id: 10_000, hash: params[0], created_at: params[1] }); return [{}]; }
    throw new Error('sql_inesperado:' + sql.slice(0, 60));
  };
  return { conn: { query: q, end: async () => {} }, executed, ledger };
}

const tmpBackup = () => {
  const dir = fs.mkdtempSync('/tmp/t0153-');
  const lines = plan.map(s => (s.kind === 'table' ? `-- tabela ${s.table}` : `-- coluna ${s.table}.${s.column}: x`));
  const f = path.join(dir, 'b.sql'); fs.writeFileSync(f, lines.join('\n')); return f;
};
const aplicarArgs = backup => ({ 'confirmo-sql-sha256': ex.EXPECTED_SQL_SHA256, backup });

test('aplicar recusa sem confirmação do hash, sem autorização ou sem backup', async () => {
  const f = tmpBackup();
  const db = fakeDb();
  const base = { modo: 'aplicar', connect: async () => db.conn, log: () => {} };
  await assert.rejects(ex.run({ ...base, args: { backup: f }, env: { MIGRACAO_0153_AUTORIZADA: 'sergio' } }), /confirmacao_sql/);
  await assert.rejects(ex.run({ ...base, args: aplicarArgs(f), env: {} }), /autorizacao_ausente/);
  await assert.rejects(ex.run({ ...base, args: aplicarArgs('/tmp/nao-existe.sql'), env: { MIGRACAO_0153_AUTORIZADA: 'sergio' } }), /backup_ausente/);
  assert.equal(db.executed.length, 0);
});

test('caminho feliz: 47 DDLs, marker no ledger e reaplicação recusada', async () => {
  const f = tmpBackup();
  const db = fakeDb();
  const opts = { modo: 'aplicar', args: aplicarArgs(f), env: { MIGRACAO_0153_AUTORIZADA: 'sergio' }, connect: async () => db.conn, log: () => {} };
  const r = await ex.run(opts);
  assert.equal(r.executed.length, 47);
  assert.equal(db.ledger.length, ex.LEDGER_ROWS_BEFORE + 1);
  assert.equal(db.ledger.at(-1).hash, ex.EXPECTED_SQL_SHA256);
  await ex.run({ ...opts, modo: 'poscheck' });
  await assert.rejects(ex.run(opts), /ledger_tamanho/);
});

test('aplicar aborta se a tabela ganhar linhas (preflight) e não executa DDL', async () => {
  const f = tmpBackup();
  const alvo = plan.find(s => s.kind === 'table' && !ex.ABSENT_OK_TABLES.includes(s.table)).table;
  const db = fakeDb({ rowsIn: alvo });
  await assert.rejects(ex.run({ modo: 'aplicar', args: aplicarArgs(f), env: { MIGRACAO_0153_AUTORIZADA: 'sergio' }, connect: async () => db.conn, log: () => {} }), /preflight_reprovado/);
  assert.equal(db.executed.length, 0);
});

test('backup recusa saída dentro do repositório', async () => {
  const db = fakeDb();
  await assert.rejects(ex.run({ modo: 'backup', args: { saida: path.join(ex.projectRoot, 'tmp-backup') }, connect: async () => db.conn, log: () => {} }), /saida_dentro_do_repositorio/);
});

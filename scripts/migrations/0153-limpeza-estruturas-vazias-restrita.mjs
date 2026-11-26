#!/usr/bin/env node
// Executor restrito da migração 0153 — limpeza de estruturas vazias e sem uso.
//
// Modos (padrão: preflight):
//   --modo=preflight   somente leitura; valida artefatos, ledger e banco e imprime o plano.
//   --modo=backup      somente leitura; grava a estrutura (SHOW CREATE TABLE + colunas) e o
//                      SQL de restauração em --saida=<diretório fora do repositório>.
//   --modo=aplicar     DDL destrutiva. Exige --confirmo-sql-sha256=<pin>, --backup=<arquivo>
//                      gerado pelo modo backup e MIGRACAO_0153_AUTORIZADA=sergio no ambiente.
//   --modo=poscheck    somente leitura; confirma o estado físico e o ledger depois da aplicação.
//
// Regras: nunca usa db:push/db:migrate, nunca lê o conteúdo das linhas (apenas COUNT),
// nunca imprime credenciais, host completo ou dados. Para na primeira falha ou incerteza.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRATION_TAG = '0153_limpeza_estruturas_vazias';
export const MIGRATION_TIMESTAMP = 1795721918902;
export const SQL_PATH = 'drizzle/0153_limpeza_estruturas_vazias.sql';
export const PINNED_FILES = Object.freeze({
  'drizzle/0153_limpeza_estruturas_vazias.sql': '8273bcfd31a1bb00bfce07cb15a0c66ceb86a0bc5a8d489bd442511a20d08479',
  'drizzle/meta/0153_snapshot.json': 'ab608eceec38c2bb6432d659a7c29645579afad0ed42a8dd1d1c7f276f4442c8',
  'drizzle/meta/_journal.json': '8937c65ee5e6dc0a7916027999fa734058e301e5f598acfbc519c2662ed83456',
});
export const EXPECTED_SQL_SHA256 = PINNED_FILES[SQL_PATH];
export const EXPECTED_STATEMENTS = 50;
// Último registro aplicado (0152, liberada em 26/11/2026) e tamanho do ledger antes da 0153.
export const MARKER_0152 = Object.freeze({ hash: 'f764ea41cbb18dec4edce814862a238744c9d5c782378de360cbea277aae7e34', created_at: 1795647948689 });
export const LEDGER_ROWS_BEFORE = 113;
// Tabelas que existem só no schema TypeScript e nunca foram criadas em produção: o DROP é pulado se ausentes.
export const ABSENT_OK_TABLES = Object.freeze(['atendimentos_historico', 'atendimentos_parados_staging', 'retorno_tiss_unificado']);
// Tabelas físicas fora do schema Drizzle (criadas pela reconciliação manual 0130), vazias e sem uso.
// As stagion_atendimentos_parados_* (vazias) continuam declaradas no schema e referenciadas pelo
// serviço de atendimentos parados; por isso ficam FORA da 0153. Nenhuma tabela extra fora do SQL gerado.
export const EXTRA_TABLES = Object.freeze([]);
const LOCK_NAME = 'safatle_migracao_0153';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const ident = name => {
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`identificador_invalido:${name}`);
  return '`' + name + '`';
};

export function parseStatements(sql) {
  return sql.replace(/\r\n/g, '\n').split('--> statement-breakpoint').map(s => s.trim()).filter(Boolean);
}

export function classify(statement) {
  let m = /^DROP TABLE `([A-Za-z0-9_]+)`;$/.exec(statement);
  if (m) return { kind: 'table', table: m[1], statement };
  m = /^ALTER TABLE `([A-Za-z0-9_]+)` DROP COLUMN `([A-Za-z0-9_]+)`;$/.exec(statement);
  if (m) return { kind: 'column', table: m[1], column: m[2], statement };
  throw new Error('statement_fora_do_escopo');
}

export function buildPlan(sqlText) {
  const statements = parseStatements(sqlText);
  if (statements.length !== EXPECTED_STATEMENTS) throw new Error(`quantidade_de_statements:${statements.length}`);
  const steps = statements.map(classify);
  const extras = EXTRA_TABLES.map(table => ({ kind: 'table', table, extra: true, statement: `DROP TABLE ${ident(table)};` }));
  return [...steps, ...extras];
}

export function attestFiles(root = projectRoot) {
  const out = {};
  for (const [rel, expected] of Object.entries(PINNED_FILES)) {
    const actual = sha256(fs.readFileSync(path.join(root, rel)));
    if (actual !== expected) throw new Error(`hash_divergente:${rel}`);
    out[rel] = actual;
  }
  const journal = JSON.parse(fs.readFileSync(path.join(root, 'drizzle/meta/_journal.json'), 'utf8'));
  const last = journal.entries.at(-1);
  if (last.tag !== MIGRATION_TAG || last.when !== MIGRATION_TIMESTAMP || last.idx !== 153) throw new Error('journal_divergente');
  return out;
}

// ---------- Avaliação pura (testável sem banco) ----------
export function evaluateLedger(ledger, { after = false } = {}) {
  const expected = after ? LEDGER_ROWS_BEFORE + 1 : LEDGER_ROWS_BEFORE;
  if (ledger.length !== expected) throw new Error(`ledger_tamanho:${ledger.length}`);
  const ids = ledger.map(r => BigInt(r.id));
  for (let i = 1; i < ids.length; i++) if (ids[i] <= ids[i - 1]) throw new Error('ledger_ordem');
  const pre = after ? ledger.slice(0, -1) : ledger;
  const last0152 = pre.at(-1);
  if (last0152.hash !== MARKER_0152.hash || String(last0152.created_at) !== String(MARKER_0152.created_at)) throw new Error('ledger_sem_0152_no_fim');
  const has0153 = pre.some(r => r.hash === EXPECTED_SQL_SHA256 || String(r.created_at) === String(MIGRATION_TIMESTAMP));
  if (has0153) throw new Error('ledger_ja_contem_0153');
  if (after) {
    const tail = ledger.at(-1);
    if (tail.hash !== EXPECTED_SQL_SHA256 || String(tail.created_at) !== String(MIGRATION_TIMESTAMP)) throw new Error('ledger_marker_0153_invalido');
  }
  return true;
}

// catalog: { tables: {nome: {rows}}, columns: {"t.c": {nonNull, key, indexes:[nome]}}, inboundFks: {t:[...]}, views: {t:[...]}, columnFks: {"t.c":[...]} }
export function evaluatePreflight(plan, catalog) {
  const problems = [];
  const decisions = [];
  for (const step of plan) {
    if (step.kind === 'table') {
      const info = catalog.tables[step.table];
      if (!info) {
        if (ABSENT_OK_TABLES.includes(step.table) || step.extra) { decisions.push({ ...step, action: 'pular_ausente' }); continue; }
        problems.push(`tabela_ausente:${step.table}`); continue;
      }
      if (info.rows !== 0) problems.push(`tabela_com_linhas:${step.table}`);
      if ((catalog.inboundFks[step.table] ?? []).length) problems.push(`fk_entrante:${step.table}`);
      if ((catalog.views[step.table] ?? []).length) problems.push(`view_dependente:${step.table}`);
      decisions.push({ ...step, action: 'executar' });
    } else {
      const key = `${step.table}.${step.column}`;
      const info = catalog.columns[key];
      if (!catalog.tables[step.table]) { problems.push(`tabela_ausente:${step.table}`); continue; }
      if (!info) { problems.push(`coluna_ausente:${key}`); continue; }
      if (info.nonNull !== 0) problems.push(`coluna_com_valores:${key}`);
      if (info.key === 'PRI') problems.push(`coluna_chave_primaria:${key}`);
      if ((info.indexes ?? []).length) problems.push(`coluna_indexada:${key}`);
      if ((catalog.columnFks[key] ?? []).length) problems.push(`coluna_em_fk:${key}`);
      if ((catalog.views[step.table] ?? []).length) problems.push(`view_dependente:${step.table}`);
      decisions.push({ ...step, action: 'executar' });
    }
  }
  return { ok: problems.length === 0, problems, decisions };
}

// ---------- Acesso ao banco (somente metadados e contagens) ----------
const rowsOf = r => (Array.isArray(r) ? r[0] : r);

export async function readLedger(conn) {
  return rowsOf(await conn.query('SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`'));
}

export async function inspect(conn, plan) {
  const tableNames = [...new Set(plan.map(s => s.table))];
  const existing = rowsOf(await conn.query(
    "SELECT `TABLE_NAME` AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND `TABLE_NAME` IN (?)", [tableNames]));
  const present = new Set(existing.map(r => r.t));
  const catalog = { tables: {}, columns: {}, inboundFks: {}, views: {}, columnFks: {} };
  for (const t of present) {
    const [{ n }] = rowsOf(await conn.query(`SELECT COUNT(*) AS n FROM ${ident(t)}`));
    catalog.tables[t] = { rows: Number(n) };
  }
  const fks = rowsOf(await conn.query(
    'SELECT `TABLE_NAME` AS t, `COLUMN_NAME` AS c, `REFERENCED_TABLE_NAME` AS rt, `CONSTRAINT_NAME` AS k FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND (`REFERENCED_TABLE_NAME` IN (?) OR `TABLE_NAME` IN (?)) AND `REFERENCED_TABLE_NAME` IS NOT NULL', [tableNames, tableNames]));
  for (const fk of fks) {
    if (tableNames.includes(fk.rt) && fk.t !== fk.rt) (catalog.inboundFks[fk.rt] ??= []).push(fk.k);
    (catalog.columnFks[`${fk.t}.${fk.c}`] ??= []).push(fk.k);
  }
  const views = rowsOf(await conn.query('SELECT `TABLE_NAME` AS v, `VIEW_DEFINITION` AS d FROM information_schema.views WHERE table_schema = DATABASE()'));
  for (const { v, d } of views) for (const t of tableNames) if (String(d ?? '').includes(t)) (catalog.views[t] ??= []).push(v);
  for (const step of plan.filter(s => s.kind === 'column')) {
    if (!present.has(step.table)) continue;
    const [col] = rowsOf(await conn.query(
      'SELECT `COLUMN_KEY` AS k FROM information_schema.columns WHERE table_schema = DATABASE() AND `TABLE_NAME` = ? AND `COLUMN_NAME` = ?', [step.table, step.column]));
    if (!col) continue;
    const idx = rowsOf(await conn.query(
      'SELECT DISTINCT `INDEX_NAME` AS i FROM information_schema.statistics WHERE table_schema = DATABASE() AND `TABLE_NAME` = ? AND `COLUMN_NAME` = ?', [step.table, step.column]));
    const [{ n }] = rowsOf(await conn.query(`SELECT COUNT(${ident(step.column)}) AS n FROM ${ident(step.table)}`));
    catalog.columns[`${step.table}.${step.column}`] = { nonNull: Number(n), key: col.k, indexes: idx.map(r => r.i) };
  }
  return catalog;
}

export async function buildBackup(conn, plan) {
  const lines = [`-- Backup de estrutura da 0153 (${new Date().toISOString()}). Sem dados: todas as estruturas estão vazias.`];
  const restore = ['-- Restauração da 0153: recria as tabelas e colunas removidas (vazias), na ordem original.'];
  const dropTables = [...new Set(plan.filter(s => s.kind === 'table').map(s => s.table))];
  const covered = [];
  const colRestores = [];
  for (const t of dropTables) {
    const r = rowsOf(await conn.query('SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND `TABLE_NAME` = ?', [t]));
    if (!r.length) { lines.push(`-- ${t}: ausente no destino (nada a salvar)`); continue; }
    const [row] = rowsOf(await conn.query(`SHOW CREATE TABLE ${ident(t)}`));
    const ddl = row['Create Table'];
    lines.push(`-- tabela ${t}`, `${ddl};`);
    restore.push(`${ddl.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ')};`);
    covered.push(t);
  }
  for (const t of [...new Set(plan.filter(s => s.kind === 'column').map(s => s.table))]) {
    const [row] = rowsOf(await conn.query(`SHOW CREATE TABLE ${ident(t)}`));
    lines.push(`-- estrutura completa antes da 0153 (referência): ${t}`, `${row['Create Table']};`);
  }
  for (const step of plan.filter(s => s.kind === 'column')) {
    const cols = rowsOf(await conn.query(
      'SELECT `COLUMN_NAME` AS c, `COLUMN_TYPE` AS ty, `IS_NULLABLE` AS nul, `COLUMN_DEFAULT` AS def, `EXTRA` AS ex, `COLUMN_COMMENT` AS cm, `ORDINAL_POSITION` AS pos FROM information_schema.columns WHERE table_schema = DATABASE() AND `TABLE_NAME` = ? ORDER BY `ORDINAL_POSITION`', [step.table]));
    const i = cols.findIndex(c => c.c === step.column);
    if (i < 0) throw new Error(`backup_coluna_ausente:${step.table}.${step.column}`);
    const c = cols[i];
    const def = c.def === null ? (c.nul === 'YES' ? ' DEFAULT NULL' : '') : ` DEFAULT ${/^(CURRENT_TIMESTAMP|now\(\))/i.test(c.def) ? c.def : `'${String(c.def).replace(/'/g, "''")}'`}`;
    const after = i === 0 ? ' FIRST' : ` AFTER ${ident(cols[i - 1].c)}`;
    const extra = String(c.ex ?? '').replace(/DEFAULT_GENERATED/gi, '').trim();
    const col = `${ident(c.c)} ${c.ty}${c.nul === 'NO' ? ' NOT NULL' : ' NULL'}${def}${extra ? ' ' + extra : ''}`;
    lines.push(`-- coluna ${step.table}.${step.column}: ${col} (posição ${c.pos})`);
    colRestores.push({ table: step.table, pos: Number(c.pos), sql: `ALTER TABLE ${ident(step.table)} ADD COLUMN ${col}${after};` });
    covered.push(`${step.table}.${step.column}`);
  }
  // Colunas recriadas em ordem crescente da posição original: cada AFTER aponta para uma coluna
  // mantida ou já recriada, reproduzindo a ordem física anterior.
  colRestores.sort((a, b) => (a.table === b.table ? a.pos - b.pos : a.table < b.table ? -1 : 1));
  return { backup: lines.join('\n') + '\n', restore: [...restore, ...colRestores.map(r => r.sql)].join('\n') + '\n', covered };
}

// ---------- Execução ----------
function report(obj) { process.stdout.write(JSON.stringify(obj, null, 1) + '\n'); }

export async function run({ modo = 'preflight', args = {}, env = process.env, connect, root = projectRoot, log = report } = {}) {
  const files = attestFiles(root);
  const plan = buildPlan(fs.readFileSync(path.join(root, SQL_PATH), 'utf8'));
  if (modo === 'aplicar') {
    if (args['confirmo-sql-sha256'] !== EXPECTED_SQL_SHA256) throw new Error('confirmacao_sql_ausente_ou_divergente');
    if (env.MIGRACAO_0153_AUTORIZADA !== 'sergio') throw new Error('autorizacao_ausente');
    if (!args.backup || !fs.existsSync(args.backup)) throw new Error('backup_ausente');
  }
  const conn = await connect();
  try {
    if (modo === 'poscheck') {
      const ledger = await readLedger(conn);
      evaluateLedger(ledger, { after: true });
      const catalog = await inspect(conn, plan);
      const restantes = [...Object.keys(catalog.tables).filter(t => plan.some(s => s.kind === 'table' && s.table === t)), ...Object.keys(catalog.columns)];
      if (restantes.length) throw new Error(`poscheck_estruturas_restantes:${restantes.join(',')}`);
      log({ ok: true, modo, ledger: ledger.length, removidas: plan.length });
      return { ok: true };
    }
    const ledger = await readLedger(conn);
    evaluateLedger(ledger);
    const catalog = await inspect(conn, plan);
    const result = evaluatePreflight(plan, catalog);
    const resumo = {
      modo, arquivos: Object.keys(files).length, ledger: ledger.length,
      executar: result.decisions.filter(d => d.action === 'executar').length,
      pular_ausentes: result.decisions.filter(d => d.action === 'pular_ausente').map(d => d.table),
      problemas: result.problems,
    };
    if (!result.ok) { log({ ok: false, ...resumo }); throw new Error('preflight_reprovado'); }
    if (modo === 'preflight') { log({ ok: true, ...resumo }); return { ok: true, result }; }
    if (modo === 'backup') {
      if (!args.saida) throw new Error('saida_ausente');
      const dir = path.resolve(args.saida);
      if (dir.startsWith(root + path.sep) || dir === root) throw new Error('saida_dentro_do_repositorio');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const b = await buildBackup(conn, plan);
      const bf = path.join(dir, '0153-backup-estrutura.sql');
      const rf = path.join(dir, '0153-restauracao.sql');
      fs.writeFileSync(bf, b.backup, { mode: 0o600 });
      fs.writeFileSync(rf, b.restore, { mode: 0o600 });
      log({ ok: true, ...resumo, backup: bf, backupSha256: sha256(b.backup), restauracao: rf, restauracaoSha256: sha256(b.restore), cobertos: b.covered.length });
      return { ok: true, backup: bf, restore: rf };
    }
    if (modo !== 'aplicar') throw new Error(`modo_desconhecido:${modo}`);
    const backupText = fs.readFileSync(args.backup, 'utf8');
    for (const d of result.decisions.filter(x => x.action === 'executar')) {
      const needle = d.kind === 'table' ? `-- tabela ${d.table}` : `-- coluna ${d.table}.${d.column}:`;
      if (!backupText.includes(needle)) throw new Error(`backup_nao_cobre:${d.table}${d.column ? '.' + d.column : ''}`);
    }
    const [{ l }] = rowsOf(await conn.query('SELECT GET_LOCK(?, 0) AS l', [LOCK_NAME]));
    if (Number(l) !== 1) throw new Error('lock_indisponivel');
    const executed = [];
    try {
      for (const d of result.decisions) {
        if (d.action !== 'executar') continue;
        // Rechecagem imediata antes de cada DDL: aborta se surgiu qualquer dado.
        if (d.kind === 'table') {
          const [{ n }] = rowsOf(await conn.query(`SELECT COUNT(*) AS n FROM ${ident(d.table)}`));
          if (Number(n) !== 0) throw new Error(`rechecagem_tabela_com_linhas:${d.table}`);
        } else {
          const [{ n }] = rowsOf(await conn.query(`SELECT COUNT(${ident(d.column)}) AS n FROM ${ident(d.table)}`));
          if (Number(n) !== 0) throw new Error(`rechecagem_coluna_com_valores:${d.table}.${d.column}`);
        }
        await conn.query(d.statement);
        executed.push(d.column ? `${d.table}.${d.column}` : d.table);
      }
      const after = await inspect(conn, plan);
      const restantes = [...Object.keys(after.tables).filter(t => plan.some(s => s.kind === 'table' && s.table === t)), ...Object.keys(after.columns)];
      if (restantes.length) throw new Error(`pos_ddl_estruturas_restantes:${restantes.join(',')}`);
      await conn.query('INSERT INTO `__drizzle_migrations` (`hash`, `created_at`) VALUES (?, ?)', [EXPECTED_SQL_SHA256, MIGRATION_TIMESTAMP]);
      evaluateLedger(await readLedger(conn), { after: true });
    } catch (err) {
      log({ ok: false, modo, executadas: executed.length, ultima: executed.at(-1) ?? null, erro: String(err.message).slice(0, 200) });
      throw err;
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
    }
    log({ ok: true, modo, executadas: executed.length, ledger: LEDGER_ROWS_BEFORE + 1 });
    return { ok: true, executed };
  } finally {
    await conn.end();
  }
}

async function defaultConnect(env = process.env) {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL_ausente');
  const { default: mysql } = await import('mysql2/promise');
  const u = new URL(url);
  return mysql.createConnection({
    host: u.hostname, port: Number(u.port || 4000), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database: u.pathname.slice(1), ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, multipleStatements: false,
  });
}

function parseArgs(argv) {
  return Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true]; }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  run({ modo: args.modo ?? 'preflight', args, connect: () => defaultConnect() })
    .then(() => process.exit(0))
    .catch(err => { process.stderr.write(`ERRO 0153: ${String(err.message).slice(0, 200)}\n`); process.exit(1); });
}

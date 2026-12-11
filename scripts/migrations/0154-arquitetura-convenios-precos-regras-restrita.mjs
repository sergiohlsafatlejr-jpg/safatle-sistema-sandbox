#!/usr/bin/env node
// Executor restrito da migração 0154 — arquitetura de convênios, preços e regras (modelo Tasy).
//
// Modos (padrão: preflight):
//   --modo=preflight   somente leitura; valida artefatos, ledger e banco e imprime o plano.
//   --modo=aplicar     DDL aditiva (CREATE TABLE / CREATE INDEX). Exige --confirmo-sql-sha256=<pin>
//                      e MIGRACAO_0154_AUTORIZADA=sergio no ambiente.
//   --modo=poscheck    somente leitura; confirma que todas as 7 tabelas e o ledger foram aplicados.
//
// Regras: nunca usa db:push/db:migrate, nunca imprime credenciais, host completo ou dados.
// Import inerte: nenhuma operação de I/O, rede ou banco ocorre ao importar este módulo.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRATION_TAG = '0154_arquitetura_convenios_precos_regras';
export const MIGRATION_TIMESTAMP = 1796938000000;
export const SQL_PATH = 'drizzle/0154_arquitetura_convenios_precos_regras.sql';
export const PINNED_FILES = Object.freeze({
  'drizzle/0154_arquitetura_convenios_precos_regras.sql':
    'd042706b491cab1cf77a464211c4f90433959c6058e6ddf0040ee00a6cee1a23',
  'drizzle/meta/_journal.json':
    '7cfa10d836b0c3cca13c668e51fee4d9429502962984dd48e26f4bf72fd42e3b',
});
export const EXPECTED_SQL_SHA256 = PINNED_FILES[SQL_PATH];
export const EXPECTED_STATEMENTS = 19;
export const NEW_TABLES = Object.freeze([
  'convenio_estabelecimento_config',
  'convenio_planos',
  'edicoes_tabela_preco',
  'edicoes_tabela_preco_itens',
  'convenio_tabelas_vinculo',
  'convenio_excecoes_preco',
  'convenio_regras_vinculo',
]);
const LOCK_NAME = 'safatle_migracao_0154';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function parseStatements(sql) {
  return sql
    .replace(/\r\n/g, '\n')
    .split('--> statement-breakpoint')
    .map(s => s.trim())
    .filter(Boolean);
}

export function classify(statement) {
  let m = /^CREATE TABLE `([A-Za-z0-9_]+)`\s*\([\s\S]+\);$/.exec(statement);
  if (m) {
    if (!NEW_TABLES.includes(m[1])) throw new Error(`tabela_fora_do_escopo:${m[1]}`);
    return { kind: 'create_table', table: m[1], statement };
  }
  m = /^CREATE INDEX `([A-Za-z0-9_]+)` ON `([A-Za-z0-9_]+)`\s*\([^)]+\);$/.exec(statement);
  if (m) {
    if (!NEW_TABLES.includes(m[2])) throw new Error(`indice_fora_do_escopo:${m[2]}`);
    return { kind: 'create_index', index: m[1], table: m[2], statement };
  }
  throw new Error('statement_fora_do_escopo');
}

export function buildPlan(sqlText) {
  const statements = parseStatements(sqlText);
  if (statements.length !== EXPECTED_STATEMENTS) {
    throw new Error(`quantidade_de_statements:${statements.length}`);
  }
  return statements.map(classify);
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
  if (last.tag !== MIGRATION_TAG || last.when !== MIGRATION_TIMESTAMP || last.idx !== 154) {
    throw new Error('journal_divergente');
  }
  return out;
}

export function evaluatePreflight({ existingTables, alreadyInLedger }) {
  const existingSet = new Set(existingTables);
  const conflicting = NEW_TABLES.filter(t => existingSet.has(t));
  const blockers = [];
  if (alreadyInLedger) blockers.push('migracao_0154_ja_registrada_no_ledger');
  if (conflicting.length > 0) blockers.push(`tabelas_ja_existem:${conflicting.join(',')}`);
  return { ok: blockers.length === 0, blockers, targetTables: [...NEW_TABLES] };
}

export function evaluatePoscheck({ existingTables, alreadyInLedger }) {
  const existingSet = new Set(existingTables);
  const missing = NEW_TABLES.filter(t => !existingSet.has(t));
  const blockers = [];
  if (!alreadyInLedger) blockers.push('migracao_0154_ausente_no_ledger');
  if (missing.length > 0) blockers.push(`tabelas_ausentes:${missing.join(',')}`);
  return { ok: blockers.length === 0, blockers, verifiedTables: NEW_TABLES.length - missing.length };
}

function parseArgs(argv) {
  const opts = { modo: 'preflight', confirmoSha256: '' };
  for (const arg of argv) {
    if (arg.startsWith('--modo=')) opts.modo = arg.slice(7);
    else if (arg.startsWith('--confirmo-sql-sha256=')) opts.confirmoSha256 = arg.slice(22);
  }
  if (!['preflight', 'aplicar', 'poscheck'].includes(opts.modo)) {
    throw new Error(`modo_invalido:${opts.modo}`);
  }
  return opts;
}

async function runCli() {
  const opts = parseArgs(process.argv.slice(2));
  attestFiles();
  const sqlText = fs.readFileSync(path.join(projectRoot, SQL_PATH), 'utf8');
  const plan = buildPlan(sqlText);

  const dbUrl = process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('DATABASE_URL ausente no ambiente');

  const mysql = await import('mysql2/promise');
  const conn = await mysql.createConnection(dbUrl);
  try {
    const [dbRows] = await conn.query('SELECT DATABASE() AS db');
    const schemaName = dbRows[0]?.db;
    if (!schemaName) throw new Error('banco_nao_selecionado');

    const [tblRows] = await conn.query(
      'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?',
      [schemaName]
    );
    const existingTables = tblRows.map(r => r.TABLE_NAME);

    let alreadyInLedger = false;
    try {
      const [ledRows] = await conn.query(
        'SELECT hash FROM __drizzle_migrations WHERE hash = ? LIMIT 1',
        [EXPECTED_SQL_SHA256]
      );
      alreadyInLedger = ledRows.length > 0;
    } catch {
      alreadyInLedger = false;
    }

    if (opts.modo === 'preflight') {
      const result = evaluatePreflight({ existingTables, alreadyInLedger });
      console.log(JSON.stringify({ modo: 'preflight', tag: MIGRATION_TAG, statements: plan.length, ...result }, null, 2));
      process.exitCode = result.ok ? 0 : 1;
      return;
    }

    if (opts.modo === 'poscheck') {
      const result = evaluatePoscheck({ existingTables, alreadyInLedger });
      console.log(JSON.stringify({ modo: 'poscheck', tag: MIGRATION_TAG, ...result }, null, 2));
      process.exitCode = result.ok ? 0 : 1;
      return;
    }

    if (process.env.MIGRACAO_0154_AUTORIZADA !== 'sergio') {
      throw new Error('autorizacao_ausente: defina MIGRACAO_0154_AUTORIZADA=sergio');
    }
    if (opts.confirmoSha256 !== EXPECTED_SQL_SHA256) {
      throw new Error('sha256_nao_confirmado');
    }

    const pre = evaluatePreflight({ existingTables, alreadyInLedger });
    if (!pre.ok) throw new Error(`preflight_falhou:${pre.blockers.join(';')}`);

    const [lockRows] = await conn.query('SELECT GET_LOCK(?, 10) AS got', [LOCK_NAME]);
    if (lockRows[0]?.got !== 1) throw new Error('lock_nao_obtido');

    try {
      for (const step of plan) {
        await conn.query(step.statement);
      }
      await conn.query(
        'INSERT INTO __drizzle_migrations (`hash`, `created_at`) VALUES (?, ?)',
        [EXPECTED_SQL_SHA256, MIGRATION_TIMESTAMP]
      );
      console.log(JSON.stringify({ modo: 'aplicar', status: 'aplicada', tag: MIGRATION_TAG, statements: plan.length }, null, 2));
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
    }
  } finally {
    await conn.end();
  }
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  runCli().catch(err => {
    console.error(`ERRO_0154: ${err.message}`);
    process.exitCode = 1;
  });
}

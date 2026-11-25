import { createHash, X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, domainToASCII } from 'node:url';
import path from 'node:path';

// Import inerte: nenhum arquivo, Git, ambiente, conexão ou comando SQL é lido/executado.
// Importa somente validação pura do ledger e factory inerte de 0149; não chama CLI ou executor anterior.
export const MIGRATION_TAG = '0150_permissoes_escopo_esteira';
export const MIGRATION_TIMESTAMP = 1795544416742;
export const EXPECTED_SQL_SHA256 = '076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8';
export const MAX_PREFLIGHT_AGE_MS = 300000;
export const REVIEWED_FILES = Object.freeze([
  'scripts/migrations/0150-permissoes-esteira-restrita.mjs',
  'scripts/migrations/0150-permissoes-esteira-restrita.test.mjs',
  'docs/migrations/0150-permissoes-esteira-restrita.md',
  'scripts/migrations/0150-product-pin.json',
  'scripts/migrations/0150-operador-restrito.mjs',
  'scripts/migrations/0150-operador-restrito.test.mjs',
  // Entrada Parent supervisionada: proposta inerte, depende de futuro controle/aceite exato.
  'scripts/migrations/0150-operador-parent-supervisionado.mjs',
  'scripts/migrations/0150-operador-parent-supervisionado.test.mjs',
  'docs/migrations/0150-operador-parent-supervisionado.md',
]);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const git = promisify(execFile);
const table = 'permissoesEstabelecimento';
// Artefatos imutáveis do HEAD de produto revisado; executor deve estar em revisão futura aprovada.
export const PRODUCT_REVISION = "83c0c68634efe757fbaf1eb8cb47da5d7f293375";
export const PRODUCT_TREE = "4c4f15dc6cd0ab954848a46d911df1c851908c63";
export const EXECUTOR_BASE_REVISION = "2b6a1d29f16a90e426a72237e75f9931b3ee4906";
export const RESERVATION_REFERENCE = "https://github.com/sergiohlsafatlejr-jpg/safatle-sistema/issues/34#issuecomment-7141226321";
const pins = Object.freeze({
  "scripts/migrations/0149-tabelas-convenios-restrita.mjs": "043e256f359305bbae7296321eaa69956fd9022d30bb03ea4457cb6f12a154da",
  "drizzle/schema.ts": "9dd39a966c1ca13ebd5b29fc8e9b4d9db0ae10f69c3bc62532ffe298e52dcd05",
  "drizzle/schema-integracao.ts": "33bfa5020b35f326100f2ca479086537d8f5a834efef0abc7dc4fd5c37de7889",
  "drizzle/schema-catalogo-tiss.ts": "a67fc24e36485ddddd3dc4c005a08187bce49934e12d478c521db80aad1ecba7",
  "drizzle/meta/_journal.json": "891d0265c27a821cb342f21aeb56b04ac8bac9d4659959826997fbda90ef4ec7",
  "drizzle/0144_fabrica_faturamento_safatle.sql": "8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8",
  "drizzle/meta/0144_snapshot.json": "0547cc08ff6a496ab9002e7a00d1567d0e8c0a15849ddc91dd1e9205c2e6b0ef",
  "drizzle/0145_rpa_fila_envio_xml_portal.sql": "cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1",
  "drizzle/meta/0145_snapshot.json": "f1e28098da86bf5cf152122330f0eb7038bafa43ab0504e28f71b653350fc7cf",
  "drizzle/0146_painel_bi_personalizado.sql": "75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30",
  "drizzle/meta/0146_snapshot.json": "5b1680148c9715694a1f5304f082acf285552cfea269836f43a7d10758d1645d",
  "drizzle/0147_ciclo_fechamento_convenios_esteira.sql": "30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8",
  "drizzle/meta/0147_snapshot.json": "e3531b4542b71026d55b6ddd5e4b7c37a7f4b850834879c42aaa86ee5a2d3ba9",
  "drizzle/0148_central_relatorios_e_catalogo_tiss.sql": "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4",
  "drizzle/meta/0148_snapshot.json": "5287fd220bdacac7a5b675b5abb9a88a4e9ca10793d5308f26d91935f1cb03f1",
  "drizzle/0149_tabelas_convenios_uf_recurso_glosa.sql": "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23",
  "drizzle/meta/0149_snapshot.json": "d969f3bf9786754271ade307bb52368affa0b78405d9c734e650c3cf502ce8ce",
  "drizzle/0150_permissoes_escopo_esteira.sql": "076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8",
  "drizzle/meta/0150_snapshot.json": "36e109ad93c5f6bf2c582534c71f340e31146e42eaf0459eb12aa00dc18b9359"
});
import { assert0149CommittedLedger, createInjectedMysql2TlsFactory as factory0149 } from "./0149-tabelas-convenios-restrita.mjs";
const prior149 = Object.freeze({ hash: "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23", created_at: 1795218755190 });
const marker = Object.freeze({ hash: EXPECTED_SQL_SHA256, created_at: MIGRATION_TIMESTAMP });
const methods = ['query', 'execute', 'getIdentity', 'close', 'beginTransaction', 'commit', 'rollback'];
const preflights = new WeakMap();
const activeTargets = new Set();
const attemptedTargets = new Set();
let firstAttestation;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const copy = value => structuredClone(value);
const stable = value => typeof value === 'bigint' ? String(value) : Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const norm = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ref = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{2,159}$/.test(value);
function need(value, code) { if (!value) throw new Error(code); }
function rows(result) {
  const value = result?.rows ?? result;
  need(Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row)), 'metadata_invalid');
  return copy(value);
}
function report(ok, phase, reason, state = {}) {
  const ddlUncertain = (state.ddlCount ?? 0) !== (state.ddlVerifiedCount ?? 0);
  const ledgerUncertain = Boolean(state.markerAttempted && !state.postCommitVerified);
  return Object.freeze({ ok, phase, reason, ddlCount: state.ddlCount ?? 0, ddlVerifiedCount: state.ddlVerifiedCount ?? 0,
    ddlOutcomeUncertain: ddlUncertain, journalOutcomeUncertain: ledgerUncertain,
    uncertain: ddlUncertain || ledgerUncertain, noRetry: true, retryAllowed: false,
    alteredTables: 1, addedColumns: 1, statements: 1 });
}
function hostOf(value) {
  need(typeof value === 'string' && value.length <= 253 && !/[\s/:@]/.test(value), 'target_invalid');
  const host = domainToASCII(value.toLowerCase().replace(/\.$/, ''));
  need(host && host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)), 'target_invalid');
  return host;
}
function targetOf(value) {
  need(value && ref(value.reference) && value.serverProduct === 'tidb'
    && typeof value.databaseName === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(value.databaseName)
    && typeof value.serverVersion === 'string' && /tidb/i.test(value.serverVersion)
    && digest(value.certificateFingerprint) && typeof value.certificatePem === 'string', 'target_invalid');
  const host = hostOf(value.host), cert = new X509Certificate(value.certificatePem), now = Date.now();
  need(sha(cert.raw) === value.certificateFingerprint && cert.checkHost(host)
    && Date.parse(cert.validFrom) <= now && now <= Date.parse(cert.validTo), 'certificate_invalid');
  return { reference: value.reference, host, databaseName: value.databaseName, serverProduct: value.serverProduct,
    serverVersion: value.serverVersion, certificateFingerprint: value.certificateFingerprint };
}
async function attest() {
  const command = args => git('git', args, { cwd: root, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
  const revision = String((await command(['rev-parse', 'HEAD'])).stdout).trim();
  need(/^[a-f0-9]{40}$/.test(revision), 'revision_invalid');
  await command(['merge-base', '--is-ancestor', EXECUTOR_BASE_REVISION, revision]);
  // Inclui untracked; novos scripts ainda não versionados impedem uso operacional.
  need(String((await command(['status', '--porcelain=v1', '--untracked-files=all'])).stdout).trim() === '', 'git_not_clean');
  const fileSha256 = {}, buffers = {};
  for (const relative of [...Object.keys(pins), ...REVIEWED_FILES]) {
    const bytes = await readFile(path.join(root, relative));
    const committed = (await command(['show', `${revision}:${relative}`])).stdout;
    need(bytes.equals(Buffer.from(committed)), 'artifact_not_in_revision');
    fileSha256[relative] = sha(bytes); buffers[relative] = bytes;
    need(!pins[relative] || fileSha256[relative] === pins[relative], 'immutable_artifact_changed');
  }
  need(String((await command(['rev-parse', 'HEAD'])).stdout).trim() === revision
    && String((await command(['status', '--porcelain=v1', '--untracked-files=all'])).stdout).trim() === '', 'git_changed');
  // Produto é atestado em objetos Git independentes; não é mesclado nesta branch de procedimento.
  const productPin = JSON.parse(buffers['scripts/migrations/0150-product-pin.json']);
  need(productPin.kind === 'proposal-only-not-approval' && productPin.productRevision === PRODUCT_REVISION
    && productPin.productTree === PRODUCT_TREE && productPin.mainAncestor === '260f345a62a62f75eaf046e0c11db24d1bf5a308'
    && productPin.fileSha256 && Object.keys(productPin.fileSha256).length === 15, 'product_pin_invalid');
  need(String((await command(['rev-parse', `${PRODUCT_REVISION}^{tree}`])).stdout).trim() === PRODUCT_TREE, 'product_tree_invalid');
  await command(['merge-base', '--is-ancestor', productPin.mainAncestor, PRODUCT_REVISION]);
  for (const [relative, expectedHash] of Object.entries(productPin.fileSha256)) {
    need(/^(server|client|shared|tests)\/[A-Za-z0-9._/-]+$/.test(relative) && digest(expectedHash), 'product_file_invalid');
    need(sha((await command(['show', `${PRODUCT_REVISION}:${relative}`])).stdout) === expectedHash, 'product_bytes_invalid');
  }
  // Todos imutáveis devem coincidir tanto na revisão de produto quanto no procedimento.
  for (const [relative, expectedHash] of Object.entries(pins))
    need(sha((await command(['show', `${PRODUCT_REVISION}:${relative}`])).stdout) === expectedHash, 'product_immutable_changed');
  const journal = JSON.parse(buffers['drizzle/meta/_journal.json']);
  const entries = journal.entries.filter(e => e.idx === 150 || e.tag === MIGRATION_TAG);
  need(entries.length === 1 && entries[0].idx === 150 && entries[0].when === MIGRATION_TIMESTAMP
    && entries[0].tag === MIGRATION_TAG, 'journal_0150_invalid');
  const snapshots = Object.fromEntries([146,147,148,149,150].map(n => [n, JSON.parse(buffers[`drizzle/meta/0${n}_snapshot.json`])]));
  for (const n of [147,148,149,150]) need(snapshots[n].prevId === snapshots[n-1].id, 'snapshot_chain_invalid');
  const sql = buffers[`drizzle/${MIGRATION_TAG}.sql`].toString('utf8');
  need(sql === "ALTER TABLE `permissoesEstabelecimento` ADD `somenteEsteira` enum('sim','nao') DEFAULT 'nao' NOT NULL;", 'one_exact_alter_required');
  const affected = new Set([table]);
  for (const n of [147,148,149]) for (const [t,spec] of Object.entries(snapshots[n].tables)) {
    if (!same(spec, snapshots[n-1].tables[t])) affected.add(t);
  }
  const expected = Object.fromEntries([...affected].sort().map(t => [t,snapshots[149].tables[t]]));
  need(Object.values(expected).every(Boolean) && !expected[table].columns.somenteEsteira, 'baseline_snapshot_invalid');
  expected[table] = { ...expected[table], relatedForeignKeys: Object.values(snapshots[149].tables).flatMap(t =>
    Object.values(t.foreignKeys ?? {}).filter(f => affected.has(f.tableFrom) || affected.has(f.tableTo)).flatMap(f =>
      f.columnsFrom.map((c,i) => ({TABLE_NAME:f.tableFrom,REFERENCED_TABLE_NAME:f.tableTo,CONSTRAINT_NAME:f.name,
        COLUMN_NAME:c,REFERENCED_COLUMN_NAME:f.columnsTo[i],ORDINAL_POSITION:i+1,DELETE_RULE:(f.onDelete??'no action').toUpperCase(),UPDATE_RULE:(f.onUpdate??'no action').toUpperCase()})))) };

  need(same(snapshots[150].tables[table].columns.somenteEsteira, {
    name:'somenteEsteira',type:"enum('sim','nao')",primaryKey:false,notNull:true,autoincrement:false,default:"'nao'"
  }), 'target_snapshot_invalid');
  const publicValue = { gitRevision: revision, exactSql: EXPECTED_SQL_SHA256, fileSha256 };
  // Fixa bytes na primeira atestação explícita desta instância, nunca no import.
  if (!firstAttestation) firstAttestation = copy(publicValue);
  need(same(firstAttestation, publicValue), 'process_artifacts_changed');
  return { publicValue, sql, expected };
}
/** Somente leitura local/Git; não concede aprovação ou preflight. */
export async function loadRestricted0150Attestation() {
  try { return { ok: true, ...(await attest()).publicValue }; }
  catch { return { ok: false, reason: 'local_attestation_failed' }; }
}
async function approval(options, attestation, target) {
  need(typeof options.readIssueApprovalManifest === 'function', 'approval_reader_required');
  // A fonte deve ser confiável, independente e revisada pelo parent; NÃO um eco dos gates.
  const m = await options.readIssueApprovalManifest(Object.freeze({ issue: 34, migrationTag: MIGRATION_TAG,
    approvalRevision: attestation.gitRevision }));
  need(m && typeof m === 'object' && m.approvedBy === 'Sergio' && m.issue === 34
    && same(m.scope, [MIGRATION_TAG]) && m.approvalRevision === attestation.gitRevision
    && m.reviewRevision === attestation.gitRevision && ref(m.reviewReference)
    && m.gitRevision === attestation.gitRevision && m.exactSql === attestation.exactSql
    && same(m.fileSha256, attestation.fileSha256) && same(m.canonicalTarget, target), 'approval_scope_invalid');
  need(m.productRevision === PRODUCT_REVISION && m.procedureRevision === attestation.gitRevision
    && ref(m.procedureReference) && same(m.physicalContract, {alteredTables:1,addedColumns:1,statements:1,rowCountInvariant:true}), 'procedure_scope_invalid');
  const a = m.authorization, r = m.reservation, b = m.backupExceptionOrProof, w = m.window, now = Date.now();
  need(a && ref(a.reference) && ref(a.operator) && a.operation === 'applyRestricted0150' && a.only0150 === true && a.approvedBy === 'Sergio' && a.productRevision === PRODUCT_REVISION && a.procedureRevision === attestation.gitRevision
    && r && r.reference === RESERVATION_REFERENCE && r.preparationOnly === false && r.issue === 34 && r.status === 'MIGRAÇÃO RESERVADA' && r.exclusive === true
    && r.migrationTag === MIGRATION_TAG && r.revision === attestation.gitRevision && r.operator === a.operator, 'reservation_or_authorization_invalid');
  need(b && b.migrationTag === MIGRATION_TAG && b.approvedBy === 'Sergio' && b.confirmed === true
    && ref(b.confirmationReference) && ref(b.riskReference)
    && ((b.kind === 'proof' && b.durable === true && b.restorationVerified === true
      && b.homologationVerified === true && ref(b.homologationReference) && ref(b.proofReference) && ref(b.restorationReference) && ref(b.recoveryOwner) && ref(b.retentionReference))
      || (b.kind === 'exception' && b.exceptionAuthorized === true && same(b.waivedRequirements, ['backup', 'recovery', 'homologation']))), 'backup_or_specific_exception_required');
  need(w && w.exclusive === true && ref(w.reference) && w.approvedBy === 'Sergio' && Number.isSafeInteger(w.issuedAt) && Number.isSafeInteger(w.expiresAt) && w.issuedAt <= now
    && now < w.expiresAt && w.expiresAt > w.issuedAt && w.expiresAt - w.issuedAt <= MAX_PREFLIGHT_AGE_MS, 'window_invalid');
  return copy(m);
}
const catalogQueries = Object.freeze({
  tables: '/* 0150 tables */ SELECT `TABLE_NAME`, `TABLE_TYPE` FROM `information_schema`.`tables` WHERE `table_schema` = DATABASE() AND `table_name` = ? ORDER BY `TABLE_NAME`',
  columns: '/* 0150 columns */ SELECT `TABLE_NAME`, `ORDINAL_POSITION`, `COLUMN_NAME`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT`, `EXTRA` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = ? ORDER BY `TABLE_NAME`, `ORDINAL_POSITION`',
  indexes: '/* 0150 indexes */ SELECT `TABLE_NAME`, `INDEX_NAME`, `SEQ_IN_INDEX`, `COLUMN_NAME`, `NON_UNIQUE`, `SUB_PART`, `INDEX_TYPE` FROM `information_schema`.`statistics` WHERE `table_schema` = DATABASE() AND `table_name` = ? ORDER BY `TABLE_NAME`, `INDEX_NAME`, `SEQ_IN_INDEX`',
  foreignKeys: '/* 0150 foreign keys */ SELECT k.TABLE_NAME, k.REFERENCED_TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_COLUMN_NAME, k.ORDINAL_POSITION, r.DELETE_RULE, r.UPDATE_RULE FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME WHERE k.CONSTRAINT_SCHEMA=DATABASE() AND (k.`table_name` = ? OR k.`referenced_table_name` = ?) ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION',

});
const layoutSql = '/* 0150 ledger layout */ SELECT `COLUMN_NAME`, `ORDINAL_POSITION`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT`, `EXTRA` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = \'__drizzle_migrations\' ORDER BY `ORDINAL_POSITION`';
const ledgerSql = '/* 0150 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`';
const countSql = 'SELECT COUNT(*) AS `row_count` FROM `permissoesEstabelecimento`';
const insertSql = 'INSERT INTO `__drizzle_migrations` (`hash`, `created_at`) VALUES (?, ?)';
const typeOf = value => norm(value).replace(/\b(int|bigint|smallint|tinyint|mediumint)\(\d+\)/g, '$1');
function defaultOf(value) {
  if (value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim();
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  if (/^\(?current_timestamp(?:\(\))?\)?$/i.test(text) || /^\(now\(\)\)$/i.test(text)) return 'current_timestamp';
  return text;
}
function extraOf(value) {
  return norm(value).replace(/\bdefault_generated\b/g, '').replace(/current_timestamp\(\)/g, 'current_timestamp').trim();
}
function layoutValid(layout) {
  const specs = [['id', 'bigint unsigned', 'no', 'auto_increment'], ['hash', 'text', 'no', ''], ['created_at', 'bigint', 'yes', '']];
  need(layout.length === 3 && specs.every(([name, type, nullable, extra], i) => {
    const r = layout[i]; return r.COLUMN_NAME === name && Number(r.ORDINAL_POSITION) === i + 1
      && typeOf(r.COLUMN_TYPE) === type && norm(r.IS_NULLABLE) === nullable && r.COLUMN_DEFAULT === null && norm(r.EXTRA) === extra;
  }), 'ledger_layout_invalid');
}
function decimal(value) {
  return ['number', 'string', 'bigint'].includes(typeof value) && /^\d+$/.test(String(value))
    && (typeof value !== 'number' || Number.isSafeInteger(value));
}
function ledgerRowsValid(ledger) {
  need(ledger.every(r => same(Object.keys(r).sort(), ['created_at', 'hash', 'id']) && decimal(r.id) && BigInt(r.id) > 0n
    && typeof r.hash === 'string' && r.hash.length > 0 && decimal(r.created_at)
    && Number.isSafeInteger(Number(r.created_at)) && Number(r.created_at) > 0)
    && new Set(ledger.map(r => String(BigInt(r.id)))).size === ledger.length, 'ledger_rows_invalid');
}
function exactMarker(ledger, wanted) {
  const related = ledger.filter(r => r.hash === wanted.hash || String(r.created_at) === String(wanted.created_at));
  need(related.length === 1 && related[0].hash === wanted.hash
    && String(related[0].created_at) === String(wanted.created_at), 'marker_invalid');
  return related[0];
}
/** Política fixa: 110 registros após 0149; jamais aceitar digest recapturado do destino. */
export function assert0150LedgerBaseline(ledger) {
  need(Array.isArray(ledger) && ledger.length === 110, 'baseline_count_invalid');
  ledgerRowsValid(ledger);
  need(!ledger.some(r => r.hash === marker.hash || String(r.created_at) === String(marker.created_at)), 'target_marker_already_present');
  const last = exactMarker(ledger, prior149);
  assert0149CommittedLedger(ledger.filter(r => r !== last), ledger);
}
export function assert0150CommittedLedger(baseline, observed) {
  assert0150LedgerBaseline(baseline); ledgerRowsValid(observed);
  const added = exactMarker(observed, marker);
  need(observed.length === 111 && same(observed.filter(r => r !== added), baseline)
    && baseline.every(r => BigInt(r.id) < BigInt(added.id)), 'committed_history_changed');
}
function columnsValid(cols,t,spec) {
  const expected = Object.values(spec.columns);
  need(cols.length === expected.length && new Set(cols.map(r=>r.COLUMN_NAME)).size === expected.length
    && cols.every((r,i)=>Number(r.ORDINAL_POSITION)===i+1), 'column_count_or_order_invalid');
  for(const c of expected) {
    const r=cols.find(r=>r.COLUMN_NAME===c.name);
    need(r && r.TABLE_NAME===t && typeOf(r.COLUMN_TYPE)===typeOf(c.type)
      && norm(r.IS_NULLABLE)===(c.notNull?'no':'yes') && defaultOf(r.COLUMN_DEFAULT)===defaultOf(c.default??null)
      && extraOf(r.EXTRA)===[c.autoincrement?'auto_increment':'',c.onUpdate?'on update current_timestamp':''].filter(Boolean).join(' '), 'column_contract_invalid');
  }
}
function indexesValid(idxs,t,spec) {
  const wanted=[];
  for(const p of Object.values(spec.compositePrimaryKeys??{})) p.columns.forEach((c,i)=>wanted.push({n:'PRIMARY',c,s:i+1,u:0}));
  for(const c of Object.values(spec.columns)) if(c.primaryKey && !wanted.some(x=>x.n==='PRIMARY')) wanted.push({n:'PRIMARY',c:c.name,s:1,u:0});
  for(const p of Object.values(spec.indexes??{})) p.columns.forEach((c,i)=>wanted.push({n:p.name,c,s:i+1,u:p.isUnique?0:1}));
  for(const p of Object.values(spec.uniqueConstraints??{})) p.columns.forEach((c,i)=>wanted.push({n:p.name,c,s:i+1,u:0}));
  need(idxs.length===wanted.length && wanted.every(x=>idxs.filter(r=>r.INDEX_NAME===x.n&&Number(r.SEQ_IN_INDEX)===x.s).length===1
    && idxs.some(r=>r.TABLE_NAME===t&&r.INDEX_NAME===x.n&&Number(r.SEQ_IN_INDEX)===x.s&&r.COLUMN_NAME===x.c
      && Number(r.NON_UNIQUE)===x.u&&r.SUB_PART===null&&norm(r.INDEX_TYPE)==='btree')), 'index_contract_invalid');
}
export function assert0150PhysicalBaseline(catalog, expected) {
  const tables=Object.keys(expected);
  need(catalog.tables.length===tables.length && tables.every(t=>catalog.tables.filter(r=>r.TABLE_NAME===t&&norm(r.TABLE_TYPE)==='base table').length===1), 'baseline_tables_invalid');
  need(!catalog.columns.some(r=>r.TABLE_NAME===table&&r.COLUMN_NAME==='somenteEsteira'), 'column_already_exists');
  need(catalog.columns.every(r=>tables.includes(r.TABLE_NAME))&&catalog.indexes.every(r=>tables.includes(r.TABLE_NAME)), 'catalog_unexpected_rows');
  const fk = Object.values(expected).flatMap(t=>t.relatedForeignKeys??[]);
  need(catalog.foreignKeys.length===fk.length && fk.every(f=>catalog.foreignKeys.filter(r=>same(r,f)).length===1), 'foreign_key_contract_invalid');
  for(const t of tables){columnsValid(catalog.columns.filter(r=>r.TABLE_NAME===t),t,expected[t]);indexesValid(catalog.indexes.filter(r=>r.TABLE_NAME===t),t,expected[t]);}
}
export function assert0150PostPhysical(before, observed) {
  need(same(before.tables,observed.tables)&&same(before.indexes,observed.indexes)&&same(before.foreignKeys,observed.foreignKeys), 'previous_catalog_changed');
  const added=observed.columns.filter(r=>r.TABLE_NAME===table&&r.COLUMN_NAME==='somenteEsteira');
  const old=observed.columns.filter(r=>!(r.TABLE_NAME===table&&r.COLUMN_NAME==='somenteEsteira'));
  const n=before.columns.filter(r=>r.TABLE_NAME===table).length;
  need(same(old,before.columns)&&added.length===1&&Number(added[0].ORDINAL_POSITION)===n+1
    && typeOf(added[0].COLUMN_TYPE)==="enum('sim','nao')"&&norm(added[0].IS_NULLABLE)==='no'
    && defaultOf(added[0].COLUMN_DEFAULT)==='nao'&&extraOf(added[0].EXTRA)==='', 'post_column_contract_invalid');
}
function connections(factory, target) {
  const objects = new WeakSet(), tlsObjects = new WeakSet(), sessions = new Set(), ids = new WeakMap(), openSet = new Set();
  async function close(c) { if (!openSet.delete(c)) return; try { await c.close(); } catch {} }
  async function identity(c, initial = false) {
    const v = await c.getIdentity(), tls = v?.tls;
    need(v?.tlsVerified === true && v.serverProduct === 'tidb' && v.databaseName === target.databaseName
      && v.serverVersion === target.serverVersion && hostOf(v.host) === target.host && v.certificateFingerprint === target.certificateFingerprint
      && tls && typeof tls === 'object' && tls.verified === true && hostOf(tls.host) === target.host
      && tls.certificateFingerprint === target.certificateFingerprint && ['number', 'string'].includes(typeof v.connectionId)
      && String(v.connectionId).length > 0, 'tls_target_or_session_invalid');
    if (initial) {
      need(!sessions.has(String(v.connectionId)) && !tlsObjects.has(tls), 'connection_not_independent');
      sessions.add(String(v.connectionId)); tlsObjects.add(tls); ids.set(c, { session: String(v.connectionId), tls });
    } else need(ids.get(c)?.session === String(v.connectionId) && ids.get(c)?.tls === tls, 'session_changed');
  }
  return { identity, close,
    async open() {
      const c = await factory();
      need(c && typeof c === 'object' && !objects.has(c), 'connection_not_independent');
      objects.add(c); openSet.add(c);
      try { need(methods.every(m => typeof c[m] === 'function'), 'adapter_contract_invalid'); await identity(c, true); return c; }
      catch (e) { await close(c); throw e; }
    },
    async cleanup() { for (const c of [...openSet]) await close(c); },
  };
}
async function inspect(c, registry, expected, created, baseline = null) {
  await registry.identity(c);
  const catalog = {}, names = Object.keys(expected), placeholders=names.map(()=>'?').join(', ');
  for(const [key,sql] of Object.entries(catalogQueries)) {
    // Queries fixas do modelo: expandir somente placeholders e parâmetros de artefatos atestados.
    const expanded=sql.replace(/`table_name` = \?/g,`\`table_name\` IN (${placeholders})`).replace(/`referenced_table_name` = \?/g,`\`referenced_table_name\` IN (${placeholders})`);
    catalog[key]=rows(await c.query(expanded,key==='foreignKeys'?[...names,...names]:names));
  }
  const layout=rows(await c.query(layoutSql,[])), ledger=rows(await c.query(ledgerSql,[]));layoutValid(layout);
  if(created) assert0150PostPhysical(baseline.catalog,catalog); else assert0150PhysicalBaseline(catalog,expected);
  const counts=rows(await c.query(countSql,[]));
  need(counts.length===1&&decimal(counts[0].row_count),'count_invalid');
  const count=String(BigInt(counts[0].row_count));
  if(created) need(count===baseline.count,'row_count_changed');
  await registry.identity(c);
  return {catalog,layout,ledger,count};
}
/** Não abrir conexões enquanto manifesto/backup/revisão estiverem pendentes. */
export async function preflightRestricted0150(options = {}) {
  let registry;
  try {
    need(typeof options.createConnection === 'function', 'connection_factory_required');
    const target = targetOf(options.canonicalTarget), attested = await attest();
    const manifest = await approval(options, attested.publicValue, target), issuedAt = Date.now();
    registry = connections(options.createConnection, target);
    const a = await registry.open(), b = await registry.open();
    const baseline = await inspect(a, registry, attested.expected, false), other = await inspect(b, registry, attested.expected, false);
    assert0150LedgerBaseline(baseline.ledger); assert0150LedgerBaseline(other.ledger);
    need(same(baseline, other), 'independent_baselines_changed');
    await registry.cleanup();
    need(Date.now() >= issuedAt && Date.now() - issuedAt < MAX_PREFLIGHT_AGE_MS, 'preflight_expired');
    need(same(manifest, await approval(options, attested.publicValue, target)), 'approval_changed');
    need(same(attested.publicValue, (await attest()).publicValue), 'attestation_changed');
    const token = Object.freeze({ ...report(true, 'preflight', 'ready'), issuedAt });
    preflights.set(token, { options: { ...options, canonicalTarget: copy(options.canonicalTarget) }, target, attested, manifest,
      issuedAt, registry, baseline });
    return token;
  } catch { return report(false, 'preflight', 'preflight_controls_failed'); }
  finally { await registry?.cleanup(); }
}
/** Escritas futuras restritas: única DDL versionada e marker tardio em transação. */
export async function applyRestricted0150(options = {}) {
  const state = options.preflight && preflights.get(options.preflight);
  if (!state) return report(false, 'apply', 'issued_single_use_preflight_required');
  preflights.delete(options.preflight);
  // Exclusão por alvo (não apenas factory). A exclusividade entre processos depende da reserva #34.
  const targetKey = `${state.target.host}/${state.target.databaseName}`;
  if (activeTargets.has(targetKey) || attemptedTargets.has(targetKey)) return report(false, 'apply', 'exclusive_execution_required');
  activeTargets.add(targetKey);
  let writer;
  const registry = state.registry;
  Object.assign(state, { ddlCount: 0, ddlVerifiedCount: 0, markerAttempted: false, postCommitVerified: false,
    transaction: false, commitAttempted: false, phase: 'controls' });
  const control = async () => {
    need(options.createConnection === state.options.createConnection
      && options.readIssueApprovalManifest === state.options.readIssueApprovalManifest
      && same(options.canonicalTarget, state.options.canonicalTarget), 'preflight_context_changed');
    need(Date.now() >= state.issuedAt && Date.now() - state.issuedAt < MAX_PREFLIGHT_AGE_MS, 'preflight_expired');
    need(same(targetOf(options.canonicalTarget), state.target), 'target_changed');
    need(same((await attest()).publicValue, state.attested.publicValue), 'artifacts_changed');
    need(same(await approval(options, state.attested.publicValue, state.target), state.manifest), 'approval_changed');
  };
  const check = async (c, created, committed = false) => {
    const observed = await inspect(c, registry, state.attested.expected, created, state.baseline);
    need(same(observed.layout, state.baseline.layout), 'ledger_layout_changed');
    if (committed) assert0150CommittedLedger(state.baseline.ledger, observed.ledger);
    else need(same(observed.ledger, state.baseline.ledger), 'ledger_history_changed');
    if (!created) need(same(observed, state.baseline), 'baseline_changed');
  };
  const independent = async (committed = false) => {
    const c = await registry.open(); try { await check(c, true, committed); } finally { await registry.close(c); }
  };
  try {
    await control(); writer = await registry.open(); await check(writer, false);
    await control(); await registry.identity(writer);
    attemptedTargets.add(targetKey); // Sem segundo ALTER neste processo, mesmo se o driver falhar antes da resposta.
    state.phase = 'ddl'; state.ddlCount = 1; // Conta a tentativa ANTES da chamada, inclusive timeout.
    await writer.execute(state.attested.sql, []);
    state.phase = 'verify-ddl';
    await independent(); await check(writer, true); state.ddlVerifiedCount = 1;
    await control();
    state.phase = 'marker'; state.transaction = true;
    await writer.beginTransaction(); // Contrato exige BEGIN PESSIMISTIC real no TiDB.
    await registry.identity(writer);
    need(same(rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])), state.baseline.ledger), 'locked_ledger_changed');
    await independent(); await check(writer, true);
    await control(); await registry.identity(writer);
    need(same(rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])), state.baseline.ledger), 'locked_ledger_changed');
    state.markerAttempted = true;
    const inserted = await writer.execute(insertSql, [EXPECTED_SQL_SHA256, MIGRATION_TIMESTAMP]);
    need(inserted?.affectedRows === 1, 'marker_insert_invalid');
    assert0150CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    await control(); await registry.identity(writer);
    assert0150CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    state.phase = 'commit'; state.commitAttempted = true;
    await writer.commit(); state.transaction = false;
    state.phase = 'verify-commit'; await independent(true); state.postCommitVerified = true;
    return report(true, 'complete', 'applied_and_independently_verified', state);
  } catch {
    // Nunca alegar que rollback desfaz ALTER nem tentar rollback de COMMIT ambíguo.
    if (writer && state.transaction && !state.commitAttempted) { try { await writer.rollback(); } catch {} }
    return report(false, state.phase, 'stopped_no_retry', state);
  } finally { await registry.cleanup(); activeTargets.delete(targetKey); }
}

/** Helper puro compartilhado: construir a factory não conecta e não lê ambiente.
 * O driver real só pode ser fornecido por wrapper independente revisado e autorizado.
 */
export function createInjectedMysql2TlsFactory(options = {}) { return factory0149(options); }

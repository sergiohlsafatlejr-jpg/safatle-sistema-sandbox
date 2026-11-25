import { createHash, X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, domainToASCII } from 'node:url';
import path from 'node:path';

// Import inerte: nenhum arquivo, Git, ambiente, conexão ou comando SQL é lido/executado.
// Modelo operacional 0146: sem CLI, sem descoberta de alvo, sem migrador geral e sem retry.
export const MIGRATION_TAG = '0151_cadastro_bases_mat_med';
export const MIGRATION_TIMESTAMP = 1795612285702;
export const EXPECTED_SQL_SHA256 = 'ca9e7d3ec3c6b4e7432c00638a72130948826176793a42a99671df979dd6e61f';
export const MAX_PREFLIGHT_AGE_MS = 300000;
export const REVIEWED_FILES = Object.freeze([
  'scripts/migrations/0151-cadastro-bases-mat-med-restrita.mjs',
  'tests/scripts/0151-cadastro-bases-mat-med-restrita.test.mjs',
  'docs/migrations/0151-cadastro-bases-mat-med-restrita.md',
]);
export const EXPECTED_ARTIFACT_HASHES = Object.freeze({
  'drizzle/0144_fabrica_faturamento_safatle.sql': '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8',
  'drizzle/0145_rpa_fila_envio_xml_portal.sql': 'cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1',
  'drizzle/0146_painel_bi_personalizado.sql': '75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30',
  'drizzle/0147_ciclo_fechamento_convenios_esteira.sql': '30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8',
  'drizzle/0148_central_relatorios_e_catalogo_tiss.sql': 'fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4',
  'drizzle/0149_tabelas_convenios_uf_recurso_glosa.sql': '29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23',
  'drizzle/0150_permissoes_escopo_esteira.sql': '076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8',
  'drizzle/0151_cadastro_bases_mat_med.sql': 'ca9e7d3ec3c6b4e7432c00638a72130948826176793a42a99671df979dd6e61f',
  'drizzle/meta/0149_snapshot.json': 'd969f3bf9786754271ade307bb52368affa0b78405d9c734e650c3cf502ce8ce',
  'drizzle/meta/0150_snapshot.json': '36e109ad93c5f6bf2c582534c71f340e31146e42eaf0459eb12aa00dc18b9359',
  'drizzle/meta/0151_snapshot.json': '56fc842b2af4ebe01ac278028aec5e80d70350cd03744e224ef7bef9485e494f',
  'drizzle/meta/_journal.json': '6385d276d5d8348cf1699bd10617a8073f369fad11af859b3965bf3462f4ec23',
  'drizzle/schema.ts': '9dd39a966c1ca13ebd5b29fc8e9b4d9db0ae10f69c3bc62532ffe298e52dcd05',
  'drizzle/schema-catalogo-tiss.ts': '7ece03ae477774260a774c431f75678487136ccaff56d6ef3a94513119546e45',
});
export const EXPECTED_STATEMENT_HASHES = Object.freeze([
  '633f2c00628fde980a40c7c138c4f6cf2bb1eb6ab3efd0e7daa7cbe9d7f15e91',
  '00aa9e65ba29ce89fa1a5bb07d17b635685b4fc5fcb795e80f3974c6519fe3ea',
  '137cfc310c16d5205d63bb23dad4ab54e2363089335a0a9a88d36cf80ef69527',
  'dba9dad3808b2dd6dc1a22c5c75452bcdafa8a4b7bd8294cc2bb008602d4db41',
  'd6f70d4c3942f8941654d72b1efa846379256c3b14b65385fb284be6cd891d49',
  '4e64eecc84312155a7d6558ddfc0e0fcb1d611d6a448bbcca91bebfbae7e7a0f',
  '6501d4f86426f1bdffb1d0c27aa789beee7b7169357ea9b2db225ae307ace02a',
  '82d2a2a2cd9d7eba5c0533729681014ff30c5048ea0124f716d9a2168d9d434f',
  '13d77c48cfbe8d4e42c6b24efe2a8f2006951ea7e8f9d788c2d7adba378f2c2a',
  '31be15a8d6cf892d98983e714bc77bfac3d0adfe1240969f2e55b6ab8e4cb4c3',
  '4e15d876872972ba2b8dd7d1963bd685f00a61e3a138c068f8fa6bd6663d6d65',
]);
export const EXPECTED_PHYSICAL_CONTRACT = Object.freeze({
  statements: 11,
  newTables: 1,
  newTableColumns: 12,
  alteredTables: 1,
  addedColumns: 9,
  primaryKeys: 1,
  uniqueIndexes: 1,
  secondaryIndexes: 1,
  emptyNewTables: true,
});
export const NEW_TABLES = Object.freeze(['bases_mat_med']);
export const ALTERED_TABLES = Object.freeze(['contrato_regras_auditoria']);
export const PREDECESSOR_TABLES = Object.freeze([]);
export const EXISTING_TABLES = Object.freeze(['contrato_regras_auditoria']);
export const ALL_TARGET_TABLES = Object.freeze([...NEW_TABLES, ...EXISTING_TABLES]);
export const EXPECTED_NEW_TABLES = Object.freeze({
  bases_mat_med: {
    columns: [
      { name: 'id', type: 'int', notNull: true, default: null, extra: 'auto_increment' },
      { name: 'nome', type: 'varchar(120)', notNull: true, default: null, extra: '' },
      { name: 'fonte', type: "enum('brasindice','simpro','tnumm','tabela_propria')", notNull: true, default: null, extra: '' },
      { name: 'base_preco', type: "enum('pf','pmc','pmvg','auto','nao_aplica')", notNull: true, default: "'pf'", extra: '' },
      { name: 'percentual_padrao', type: 'decimal(7,2)', notNull: true, default: "'0.00'", extra: '' },
      { name: 'descricao', type: 'varchar(500)', notNull: false, default: null, extra: '' },
      { name: 'padrao_sistema', type: "enum('sim','nao')", notNull: true, default: "'nao'", extra: '' },
      { name: 'ativo', type: "enum('sim','nao')", notNull: true, default: "'sim'", extra: '' },
      { name: 'atualizado_por_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'atualizado_por_nome', type: 'varchar(255)', notNull: false, default: null, extra: '' },
      { name: 'created_at', type: 'timestamp', notNull: true, default: '(now())', extra: '' },
      { name: 'updated_at', type: 'timestamp', notNull: true, default: '(now())', extra: 'on update current_timestamp' },
    ],
    indexRows: [
      { name: 'idx_bases_mat_med_fonte_ativo', column: 'fonte', seq: 1, nonUnique: 1, kind: 'secondary' },
      { name: 'idx_bases_mat_med_fonte_ativo', column: 'ativo', seq: 2, nonUnique: 1, kind: 'secondary' },
      { name: 'PRIMARY', column: 'id', seq: 1, nonUnique: 0, kind: 'pk' },
      { name: 'uq_bases_mat_med_nome', column: 'nome', seq: 1, nonUnique: 0, kind: 'unique' },
    ],
  },
});
export const EXPECTED_ALTERED_TABLES = Object.freeze({
  contrato_regras_auditoria: {
    addedColumns: [
      { name: 'brasindice_base_mat_med_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'brasindice_base_preco', type: "enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica')", notNull: false, default: null, extra: '' },
      { name: 'brasindice_restrito_base_mat_med_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'brasindice_restrito_base_preco', type: "enum('pf','pmvg','tabela_propria')", notNull: false, default: null, extra: '' },
      { name: 'brasindice_restrito_margem_deflator', type: 'decimal(7,2)', notNull: false, default: null, extra: '' },
      { name: 'simpro_base_mat_med_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'simpro_base_preco', type: "enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica')", notNull: false, default: null, extra: '' },
      { name: 'tnumm_base_mat_med_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'tnumm_base_preco', type: "enum('pf','pmc','pmvg','auto','tabela_propria','nao_aplica')", notNull: false, default: null, extra: '' },
    ],
    addedIndexRows: [],
  },
});
export const EXPECTED_BASELINE_TABLES = Object.freeze({
  contrato_regras_auditoria: {
    strictColumnOrder: true,
    strictIndexes: true,
    columns: [
      { name: 'id', type: 'int', notNull: true, default: null, extra: 'auto_increment' },
      { name: 'contrato_id', type: 'int', notNull: true, default: null, extra: '' },
      { name: 'estabelecimento_id', type: 'int', notNull: true, default: null, extra: '' },
      { name: 'convenio_id', type: 'int', notNull: true, default: null, extra: '' },
      { name: 'mat_med_base_preco', type: "enum('pf','pmc','pmvg','auto')", notNull: true, default: "'pf'", extra: '' },
      { name: 'brasindice_margem_deflator', type: 'decimal(7,2)', notNull: true, default: "'0.00'", extra: '' },
      { name: 'simpro_margem_deflator', type: 'decimal(7,2)', notNull: true, default: "'0.00'", extra: '' },
      { name: 'tnumm_margem_deflator', type: 'decimal(7,2)', notNull: true, default: "'0.00'", extra: '' },
      { name: 'priorizar_tabela_fixa_sobre_catalogo', type: "enum('sim','nao')", notNull: true, default: "'sim'", extra: '' },
      { name: 'prazo_envio_dias', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'alerta_preventivo_percentual', type: 'int', notNull: true, default: 80, extra: '' },
      { name: 'permite_acrescimo_urgencia', type: "enum('sim','nao')", notNull: true, default: "'nao'", extra: '' },
      { name: 'percentual_acrescimo_urgencia', type: 'decimal(6,2)', notNull: true, default: "'30.00'", extra: '' },
      { name: 'hora_inicio_noturno', type: 'varchar(5)', notNull: true, default: "'22:00'", extra: '' },
      { name: 'hora_fim_noturno', type: 'varchar(5)', notNull: true, default: "'07:00'", extra: '' },
      { name: 'horario_especial_fds', type: "enum('sim','nao')", notNull: true, default: "'sim'", extra: '' },
      { name: 'aplica_acrescimo_em', type: "enum('todos_procedimentos','honorarios_e_sadt','consultas_ps')", notNull: true, default: "'honorarios_e_sadt'", extra: '' },
      { name: 'origem_configuracao', type: "enum('manual','inferido_pdf','padrao_sistema')", notNull: true, default: "'padrao_sistema'", extra: '' },
      { name: 'observacoes_regra', type: 'varchar(1000)', notNull: false, default: null, extra: '' },
      { name: 'atualizado_por_id', type: 'int', notNull: false, default: null, extra: '' },
      { name: 'atualizado_por_nome', type: 'varchar(255)', notNull: false, default: null, extra: '' },
      { name: 'created_at', type: 'timestamp', notNull: true, default: '(now())', extra: '' },
      { name: 'updated_at', type: 'timestamp', notNull: true, default: '(now())', extra: 'on update current_timestamp' },
    ],
    indexRows: [
      { name: 'idx_cra_estab_convenio', column: 'estabelecimento_id', seq: 1, nonUnique: 1, kind: 'secondary' },
      { name: 'idx_cra_estab_convenio', column: 'convenio_id', seq: 2, nonUnique: 1, kind: 'secondary' },
      { name: 'PRIMARY', column: 'id', seq: 1, nonUnique: 0, kind: 'pk' },
      { name: 'uq_cra_contrato_id', column: 'contrato_id', seq: 1, nonUnique: 0, kind: 'unique' },
    ],
  },
});

const NO_INBOUND_FK_TABLES = Object.freeze(['bases_mat_med', 'contrato_regras_auditoria']);
const CHECK_ALTERED_ROW_COUNTS = true;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const gitExec = promisify(execFile);
const legacyDigest = 'ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452';
const marker0144 = Object.freeze({ hash: '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8', created_at: 1793303472606 });
const priorTailMarkers = Object.freeze([
  { hash: 'cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1', created_at: 1793720945369 },
  { hash: '75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30', created_at: 1794400248375 },
  { hash: '30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8', created_at: 1795005130058 },
  { hash: 'fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4', created_at: 1795218448268 },
  { hash: '29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23', created_at: 1795218755190 },
  { hash: '076f4ed2674f27706f9624a260ad8e373b21fe433976301ea3b5ba0038353ae8', created_at: 1795544416742 },
]);
const marker = Object.freeze({ hash: EXPECTED_SQL_SHA256, created_at: MIGRATION_TIMESTAMP });
const journalChain = Object.freeze([
  [144, '0144_fabrica_faturamento_safatle', 1793303472606],
  [145, '0145_rpa_fila_envio_xml_portal', 1793720945369],
  [146, '0146_painel_bi_personalizado', 1794400248375],
  [147, '0147_ciclo_fechamento_convenios_esteira', 1795005130058],
  [148, '0148_central_relatorios_e_catalogo_tiss', 1795218448268],
  [149, '0149_tabelas_convenios_uf_recurso_glosa', 1795218755190],
  [150, '0150_permissoes_escopo_esteira', 1795544416742],
  [151, '0151_cadastro_bases_mat_med', 1795612285702],
]);
const methods = ['query', 'execute', 'getIdentity', 'close', 'beginTransaction', 'commit', 'rollback'];
const preflights = new WeakMap();
const activeTargets = new Set();
const attemptedTargets = new Set();
const rootAttestations = new Map();

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const copy = value => structuredClone(value);
const normalizeLf = buf => Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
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
function parseStatements(sql) {
  return sql.split(/\s*-->\s*statement-breakpoint\s*/g).map(s => s.trim()).filter(Boolean);
}
function report(ok, phase, reason, state = {}) {
  const ddlUncertain = (state.ddlCount ?? 0) !== (state.ddlVerifiedCount ?? 0);
  const ledgerUncertain = Boolean(state.markerAttempted && !state.postCommitVerified);
  return Object.freeze({
    ok, phase, reason,
    ddlCount: state.ddlCount ?? 0,
    ddlVerifiedCount: state.ddlVerifiedCount ?? 0,
    ddlOutcomeUncertain: ddlUncertain,
    journalOutcomeUncertain: ledgerUncertain,
    uncertain: ddlUncertain || ledgerUncertain,
    noRetry: true,
    retryAllowed: false,
    ...EXPECTED_PHYSICAL_CONTRACT,
  });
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
  return {
    reference: value.reference, host, databaseName: value.databaseName, serverProduct: value.serverProduct,
    serverVersion: value.serverVersion, certificateFingerprint: value.certificateFingerprint,
  };
}
async function attest({ root = projectRoot } = {}) {
  const resolvedRoot = path.resolve(root);
  const command = args => gitExec('git', args, { cwd: resolvedRoot, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
  const revision = String((await command(['rev-parse', 'HEAD'])).stdout).trim().toLowerCase();
  need(/^[a-f0-9]{40}$/.test(revision), 'revision_invalid');
  need(String((await command(['status', '--porcelain=v1', '--untracked-files=all'])).stdout).trim() === '', 'git_not_clean');
  const fileSha256 = {}, buffers = {};
  for (const relative of [...Object.keys(EXPECTED_ARTIFACT_HASHES), ...REVIEWED_FILES]) {
    const bytes = normalizeLf(await readFile(path.join(resolvedRoot, relative)));
    const committed = normalizeLf(Buffer.from((await command(['show', `${revision}:${relative}`])).stdout));
    need(bytes.equals(committed), 'artifact_not_in_revision');
    fileSha256[relative] = sha(bytes); buffers[relative] = bytes;
    need(!EXPECTED_ARTIFACT_HASHES[relative] || fileSha256[relative] === EXPECTED_ARTIFACT_HASHES[relative], 'immutable_artifact_changed');
  }
  need(String((await command(['rev-parse', 'HEAD'])).stdout).trim().toLowerCase() === revision
    && String((await command(['status', '--porcelain=v1', '--untracked-files=all'])).stdout).trim() === '', 'git_changed');
  const journal = JSON.parse(buffers['drizzle/meta/_journal.json'].toString('utf8'));
  for (const [idx, tag, when] of journalChain) {
    const entries = (journal.entries ?? []).filter(e => e.idx === idx || e.tag === tag);
    need(entries.length === 1 && entries[0].idx === idx && entries[0].tag === tag && entries[0].when === when
      && fileSha256[`drizzle/${tag}.sql`] === EXPECTED_ARTIFACT_HASHES[`drizzle/${tag}.sql`], 'integrated_marker_invalid');
  }
  const snapPrev = JSON.parse(buffers['drizzle/meta/0150_snapshot.json'].toString('utf8'));
  const snapCurr = JSON.parse(buffers['drizzle/meta/0151_snapshot.json'].toString('utf8'));
  need(snapCurr.prevId === snapPrev.id
    && NEW_TABLES.every(t => Boolean(snapCurr.tables?.[t]) && !snapPrev.tables?.[t])
    && EXISTING_TABLES.every(t => Object.keys(snapPrev.tables?.[t]?.columns ?? {}).length === EXPECTED_BASELINE_TABLES[t].columns.length), 'snapshot_chain_invalid');
  const statements = parseStatements(buffers[`drizzle/${MIGRATION_TAG}.sql`].toString('utf8'));
  need(statements.length === EXPECTED_STATEMENT_HASHES.length
    && statements.every((stmt, idx) => sha(stmt) === EXPECTED_STATEMENT_HASHES[idx] && /;\s*$/.test(stmt) && (stmt.match(/;/g) ?? []).length === 1),
    'statement_hashes_invalid');
  const publicValue = { gitRevision: revision, exactSql: EXPECTED_SQL_SHA256, fileSha256 };
  if (!rootAttestations.has(resolvedRoot)) rootAttestations.set(resolvedRoot, copy(publicValue));
  need(same(rootAttestations.get(resolvedRoot), publicValue), 'process_artifacts_changed');
  return { publicValue, statements };
}
export async function loadRestricted0151Attestation(opts = {}) {
  try { return { ok: true, ...(await attest(opts)).publicValue }; }
  catch { return { ok: false, reason: 'local_attestation_failed' }; }
}
async function approval(options, attestation, target) {
  need(typeof options.readIssueApprovalManifest === 'function', 'approval_reader_required');
  const m = await options.readIssueApprovalManifest(Object.freeze({
    issue: 34, migrationTag: MIGRATION_TAG, approvalRevision: attestation.gitRevision,
  }));
  need(m && typeof m === 'object' && m.approvedBy === 'Sergio' && m.issue === 34
    && same(m.scope, [MIGRATION_TAG]) && m.approvalRevision === attestation.gitRevision
    && m.reviewRevision === attestation.gitRevision && ref(m.reviewReference)
    && m.gitRevision === attestation.gitRevision && m.exactSql === attestation.exactSql
    && same(m.fileSha256, attestation.fileSha256) && same(m.canonicalTarget, target), 'approval_scope_invalid');
  need(same(m.physicalContract, EXPECTED_PHYSICAL_CONTRACT), 'physical_scope_invalid');
  const a = m.authorization, r = m.reservation, b = m.backupExceptionOrProof, w = m.window, now = Date.now();
  need(a && ref(a.reference) && ref(a.operator) && a.operation === 'applyRestricted0151' && a.only0151 === true
    && a.approvedBy === 'Sergio'
    && (a.migrationTag === undefined || a.migrationTag === MIGRATION_TAG)
    && (a.revision === undefined || a.revision === attestation.gitRevision)
    && r && ref(r.reference) && r.preparationOnly === false && r.issue === 34 && r.status === 'MIGRAÇÃO RESERVADA' && r.exclusive === true
    && r.migrationTag === MIGRATION_TAG && r.revision === attestation.gitRevision && r.operator === a.operator
    && (r.approvedBy === undefined || r.approvedBy === 'Sergio'), 'reservation_or_authorization_invalid');
  need(b && b.migrationTag === MIGRATION_TAG && b.approvedBy === 'Sergio' && b.confirmed === true
    && ref(b.confirmationReference) && ref(b.riskReference)
    && (b.revision === undefined || b.revision === attestation.gitRevision)
    && (b.inheritedFrom === undefined || b.inheritedFrom === null)
    && (b.reusedFrom === undefined || b.reusedFrom === null)
    && ((b.kind === 'proof' && b.durable === true && b.restorationVerified === true
      && b.homologationVerified === true && ref(b.homologationReference)
      && ref(b.proofReference) && ref(b.restorationReference) && ref(b.recoveryOwner) && ref(b.retentionReference))
      || (b.kind === 'exception' && b.exceptionAuthorized === true && same(b.waivedRequirements, ['backup', 'recovery', 'homologation']))), 'backup_or_specific_exception_required');
  need(w && w.exclusive === true && ref(w.reference) && w.approvedBy === 'Sergio'
    && (w.migrationTag === undefined || w.migrationTag === MIGRATION_TAG)
    && (w.revision === undefined || w.revision === attestation.gitRevision)
    && Number.isSafeInteger(w.issuedAt) && Number.isSafeInteger(w.expiresAt) && w.issuedAt <= now
    && now < w.expiresAt && w.expiresAt > w.issuedAt && w.expiresAt - w.issuedAt <= MAX_PREFLIGHT_AGE_MS, 'window_invalid');
  return copy(m);
}
const placeholders = ALL_TARGET_TABLES.map(() => '?').join(', ');
const catalogQueries = Object.freeze({
  tables: `/* 0151 tables */ SELECT \`TABLE_NAME\`, \`TABLE_TYPE\` FROM \`information_schema\`.\`tables\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\``,
  columns: `/* 0151 columns */ SELECT \`TABLE_NAME\`, \`ORDINAL_POSITION\`, \`COLUMN_NAME\`, \`COLUMN_TYPE\`, \`IS_NULLABLE\`, \`COLUMN_DEFAULT\`, \`EXTRA\` FROM \`information_schema\`.\`columns\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`ORDINAL_POSITION\``,
  indexes: `/* 0151 indexes */ SELECT \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\`, \`COLUMN_NAME\`, \`NON_UNIQUE\`, \`SUB_PART\`, \`INDEX_TYPE\` FROM \`information_schema\`.\`statistics\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\``,
  foreignKeys: `/* 0151 foreign keys */ SELECT \`TABLE_NAME\`, \`REFERENCED_TABLE_NAME\`, \`CONSTRAINT_NAME\` FROM \`information_schema\`.\`referential_constraints\` WHERE \`constraint_schema\` = DATABASE() AND (\`table_name\` IN (${placeholders}) OR \`referenced_table_name\` IN (${placeholders})) ORDER BY \`TABLE_NAME\`, \`CONSTRAINT_NAME\``,
});
const layoutSql = '/* 0151 ledger layout */ SELECT `COLUMN_NAME`, `ORDINAL_POSITION`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT`, `EXTRA` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = \'__drizzle_migrations\' ORDER BY `ORDINAL_POSITION`';
const ledgerSql = '/* 0151 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`';
const insertSql = 'INSERT INTO `__drizzle_migrations` (`hash`, `created_at`) VALUES (?, ?)';
const typeOf = value => norm(value).replace(/\b(int|bigint|smallint|tinyint|mediumint)\(\d+\)/g, '$1');
function defaultOf(value) {
  if (value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim();
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  if (/^\(?current_timestamp(?:\(\))?\)?$/i.test(text) || /^\(?now\(\)\)?$/i.test(text)) return 'current_timestamp';
  return text;
}
function extraOf(value) {
  return norm(value).replace(/\bdefault_generated\b/g, '').replace(/current_timestamp\(\)/g, 'current_timestamp').replace(/\s+/g, ' ').trim();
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
/** Política fixa: 111 registros pós-0150; jamais aceitar digest recapturado do destino. */
export function assert0151LedgerBaseline(ledger) {
  need(Array.isArray(ledger) && ledger.length === 111, 'baseline_count_invalid');
  ledgerRowsValid(ledger);
  need(!ledger.some(r => r.hash === marker.hash || String(r.created_at) === String(marker.created_at)), 'target_marker_already_present');
  let remaining = [...ledger];
  let upperId = null;
  for (let i = priorTailMarkers.length - 1; i >= 0; i--) {
    const m = exactMarker(remaining, priorTailMarkers[i]);
    if (upperId !== null) need(BigInt(m.id) < upperId, 'historical_baseline_invalid');
    upperId = BigInt(m.id);
    remaining = remaining.filter(r => r !== m);
  }
  exactMarker(remaining, marker0144);
  need(remaining.length === 105
    && remaining.every(r => Number(r.created_at) <= marker0144.created_at && BigInt(r.id) < upperId)
    && remaining.filter(r => !digest(r.hash)).length === 3, 'historical_baseline_invalid');
  const ordered = [...remaining].sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1);
  need(sha(JSON.stringify(stable(ordered))) === legacyDigest, 'fixed_baseline_digest_invalid');
}
export function assert0151CommittedLedger(baseline, observed) {
  assert0151LedgerBaseline(baseline); ledgerRowsValid(observed);
  const added = exactMarker(observed, marker);
  need(observed.length === 112 && same(observed.filter(r => r !== added), baseline)
    && baseline.every(r => BigInt(r.id) < BigInt(added.id)), 'committed_history_changed');
}
function validateColumnAttrs(r, tbl, spec) {
  return Boolean(r) && r.TABLE_NAME === tbl && r.COLUMN_NAME === spec.name
    && typeOf(r.COLUMN_TYPE) === typeOf(spec.type) && norm(r.IS_NULLABLE) === (spec.notNull ? 'no' : 'yes')
    && defaultOf(r.COLUMN_DEFAULT) === defaultOf(spec.default)
    && typeof r.EXTRA === 'string' && extraOf(r.EXTRA) === spec.extra;
}
function validateColumnRow(r, tbl, pos, spec) {
  return validateColumnAttrs(r, tbl, spec) && Number(r.ORDINAL_POSITION) === pos;
}
function validateIndexRow(r, tbl, spec) {
  return Boolean(r) && r.TABLE_NAME === tbl && r.INDEX_NAME === spec.name && r.COLUMN_NAME === spec.column
    && [spec.nonUnique, String(spec.nonUnique)].includes(r.NON_UNIQUE)
    && Number(r.SEQ_IN_INDEX) === spec.seq && r.SUB_PART === null && norm(r.INDEX_TYPE) === 'btree';
}
function validateExactIndexSet(observedIdxs, tbl, expectedIndexRows) {
  return observedIdxs.length === expectedIndexRows.length && expectedIndexRows.every(ir => {
    const matches = observedIdxs.filter(r => r.INDEX_NAME === ir.name && Number(r.SEQ_IN_INDEX) === ir.seq);
    return matches.length === 1 && validateIndexRow(matches[0], tbl, ir);
  });
}
function assertBaselinePhysical(catalog) {
  const tblMap = new Map(catalog.tables.map(r => [r.TABLE_NAME, norm(r.TABLE_TYPE)]));
  need(catalog.tables.length === EXISTING_TABLES.length
    && NEW_TABLES.every(t => !tblMap.has(t))
    && EXISTING_TABLES.every(t => tblMap.get(t) === 'base table'), 'baseline_tables_invalid');
  need(catalog.columns.every(r => EXISTING_TABLES.includes(r.TABLE_NAME))
    && catalog.indexes.every(r => EXISTING_TABLES.includes(r.TABLE_NAME)), 'baseline_unexpected_rows');
  for (const t of NEW_TABLES) {
    need(!catalog.columns.some(r => r.TABLE_NAME === t)
      && !catalog.indexes.some(r => r.TABLE_NAME === t)
      && !catalog.foreignKeys.some(r => r.TABLE_NAME === t || r.REFERENCED_TABLE_NAME === t), 'target_already_exists');
  }
  need(catalog.foreignKeys.every(r => typeof r.TABLE_NAME === 'string' && r.TABLE_NAME.length > 0
    && typeof r.REFERENCED_TABLE_NAME === 'string' && r.REFERENCED_TABLE_NAME.length > 0
    && typeof r.CONSTRAINT_NAME === 'string' && r.CONSTRAINT_NAME.length > 0
    && !ALL_TARGET_TABLES.includes(r.TABLE_NAME)
    && !NO_INBOUND_FK_TABLES.includes(r.REFERENCED_TABLE_NAME)), 'baseline_fk_invalid');
  for (const t of EXISTING_TABLES) {
    const baseSpec = EXPECTED_BASELINE_TABLES[t];
    const cols = catalog.columns.filter(r => r.TABLE_NAME === t);
    const idxs = catalog.indexes.filter(r => r.TABLE_NAME === t);
    need(cols.length === baseSpec.columns.length
      && cols.every((r, i) => Number(r.ORDINAL_POSITION) === i + 1)
      && cols[0]?.COLUMN_NAME === 'id', 'baseline_columns_invalid');
    const colByName = new Map(cols.map(r => [r.COLUMN_NAME, r]));
    need(colByName.size === baseSpec.columns.length, 'baseline_columns_invalid');
    if (baseSpec.strictColumnOrder) {
      need(baseSpec.columns.every((c, i) => validateColumnRow(cols[i], t, i + 1, c)), 'baseline_columns_invalid');
    } else {
      need(baseSpec.columns.every(c => validateColumnAttrs(colByName.get(c.name), t, c)), 'baseline_columns_invalid');
    }
    if (baseSpec.strictIndexes) {
      need(validateExactIndexSet(idxs, t, baseSpec.indexRows), 'baseline_indexes_invalid');
    }
    const alterSpec = EXPECTED_ALTERED_TABLES[t];
    if (alterSpec) {
      need(alterSpec.addedColumns.every(c => !colByName.has(c.name))
        && alterSpec.addedIndexRows.every(ir => !idxs.some(r => r.INDEX_NAME === ir.name)), 'target_already_exists');
    }
  }
}
function assertPostDdlPhysical(baselineCatalog, observedCatalog) {
  const tblMap = new Map(observedCatalog.tables.map(r => [r.TABLE_NAME, norm(r.TABLE_TYPE)]));
  need(observedCatalog.tables.length === ALL_TARGET_TABLES.length
    && ALL_TARGET_TABLES.every(t => tblMap.get(t) === 'base table')
    && observedCatalog.columns.every(r => ALL_TARGET_TABLES.includes(r.TABLE_NAME))
    && observedCatalog.indexes.every(r => ALL_TARGET_TABLES.includes(r.TABLE_NAME)), 'table_or_fk_invalid');
  need(same(observedCatalog.foreignKeys, baselineCatalog.foreignKeys)
    && !observedCatalog.foreignKeys.some(r => ALL_TARGET_TABLES.includes(r.TABLE_NAME)
      || NO_INBOUND_FK_TABLES.includes(r.REFERENCED_TABLE_NAME)), 'table_or_fk_invalid');
  for (const t of NEW_TABLES) {
    const spec = EXPECTED_NEW_TABLES[t];
    const cols = observedCatalog.columns.filter(r => r.TABLE_NAME === t);
    const idxs = observedCatalog.indexes.filter(r => r.TABLE_NAME === t);
    need(cols.length === spec.columns.length && spec.columns.every((c, i) => validateColumnRow(cols[i], t, i + 1, c)), 'column_contract_invalid');
    need(validateExactIndexSet(idxs, t, spec.indexRows), 'index_contract_invalid');
  }
  for (const t of ALTERED_TABLES) {
    const spec = EXPECTED_ALTERED_TABLES[t];
    const beforeCols = baselineCatalog.columns.filter(r => r.TABLE_NAME === t);
    const afterCols = observedCatalog.columns.filter(r => r.TABLE_NAME === t);
    need(afterCols.length === beforeCols.length + spec.addedColumns.length
      && beforeCols.every((prev, i) => same(afterCols[i], prev))
      && spec.addedColumns.every((c, j) => validateColumnRow(afterCols[beforeCols.length + j], t, beforeCols.length + j + 1, c)), 'column_contract_invalid');
    const beforeIdxs = baselineCatalog.indexes.filter(r => r.TABLE_NAME === t);
    const afterIdxs = observedCatalog.indexes.filter(r => r.TABLE_NAME === t);
    need(afterIdxs.length === beforeIdxs.length + spec.addedIndexRows.length
      && beforeIdxs.every(prev => {
        const matches = afterIdxs.filter(r => r.INDEX_NAME === prev.INDEX_NAME && Number(r.SEQ_IN_INDEX) === Number(prev.SEQ_IN_INDEX));
        return matches.length === 1 && same(matches[0], prev);
      })
      && spec.addedIndexRows.every(ir => {
        const matches = afterIdxs.filter(r => r.INDEX_NAME === ir.name && Number(r.SEQ_IN_INDEX) === ir.seq);
        return matches.length === 1 && validateIndexRow(matches[0], t, ir);
      }), 'index_contract_invalid');
  }
  for (const t of PREDECESSOR_TABLES) {
    const beforeCols = baselineCatalog.columns.filter(r => r.TABLE_NAME === t);
    const afterCols = observedCatalog.columns.filter(r => r.TABLE_NAME === t);
    const beforeIdxs = baselineCatalog.indexes.filter(r => r.TABLE_NAME === t);
    const afterIdxs = observedCatalog.indexes.filter(r => r.TABLE_NAME === t);
    need(same(afterCols, beforeCols), 'predecessor_columns_changed');
    need(same(afterIdxs, beforeIdxs), 'predecessor_indexes_changed');
  }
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
  return {
    identity, close,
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
async function inspect(c, registry, created, baselineState = null) {
  await registry.identity(c);
  const catalog = {};
  for (const [key, sql] of Object.entries(catalogQueries)) {
    const params = key === 'foreignKeys' ? [...ALL_TARGET_TABLES, ...ALL_TARGET_TABLES] : [...ALL_TARGET_TABLES];
    catalog[key] = rows(await c.query(sql, params));
  }
  const layout = rows(await c.query(layoutSql, [])), ledger = rows(await c.query(ledgerSql, []));
  layoutValid(layout);
  const counts = {};
  if (created) {
    assertPostDdlPhysical(baselineState.catalog, catalog);
    for (const t of NEW_TABLES) {
      const count = rows(await c.query(`SELECT COUNT(*) AS \`row_count\` FROM \`${t}\``, []));
      need(count.length === 1 && decimal(count[0].row_count) && BigInt(count[0].row_count) === 0n, 'table_not_empty');
    }
    if (CHECK_ALTERED_ROW_COUNTS) {
      for (const t of ALTERED_TABLES) {
        const count = rows(await c.query(`SELECT COUNT(*) AS \`row_count\` FROM \`${t}\``, []));
        need(count.length === 1 && decimal(count[0].row_count) && BigInt(count[0].row_count) >= 0n, 'altered_table_count_invalid');
        counts[t] = String(BigInt(count[0].row_count));
      }
      need(same(counts, baselineState.counts), 'altered_table_count_changed');
    }
  } else {
    assertBaselinePhysical(catalog);
    if (CHECK_ALTERED_ROW_COUNTS) {
      for (const t of ALTERED_TABLES) {
        const count = rows(await c.query(`SELECT COUNT(*) AS \`row_count\` FROM \`${t}\``, []));
        need(count.length === 1 && decimal(count[0].row_count) && BigInt(count[0].row_count) >= 0n, 'altered_table_count_invalid');
        counts[t] = String(BigInt(count[0].row_count));
      }
    }
  }
  await registry.identity(c);
  return CHECK_ALTERED_ROW_COUNTS ? { catalog, layout, ledger, counts } : { catalog, layout, ledger };
}
export async function preflightRestricted0151(options = {}) {
  let registry;
  try {
    need(typeof options.createConnection === 'function', 'connection_factory_required');
    const root = options.root ?? projectRoot;
    const target = targetOf(options.canonicalTarget), attested = await attest({ root });
    const manifest = await approval(options, attested.publicValue, target), issuedAt = Date.now();
    registry = connections(options.createConnection, target);
    const a = await registry.open(), b = await registry.open();
    const baseline = await inspect(a, registry, false), other = await inspect(b, registry, false);
    assert0151LedgerBaseline(baseline.ledger); assert0151LedgerBaseline(other.ledger);
    need(same(baseline, other), 'independent_baselines_changed');
    await registry.cleanup();
    need(Date.now() >= issuedAt && Date.now() - issuedAt < MAX_PREFLIGHT_AGE_MS, 'preflight_expired');
    need(same(manifest, await approval(options, attested.publicValue, target)), 'approval_changed');
    need(same(attested.publicValue, (await attest({ root })).publicValue), 'attestation_changed');
    const token = Object.freeze({ ...report(true, 'preflight', 'ready'), issuedAt });
    preflights.set(token, {
      options: { ...options, canonicalTarget: copy(options.canonicalTarget) }, root, target, attested, manifest,
      issuedAt, registry, baseline,
    });
    return token;
  } catch { return report(false, 'preflight', 'preflight_controls_failed'); }
  finally { await registry?.cleanup(); }
}
export async function applyRestricted0151(options = {}) {
  const state = options.preflight && preflights.get(options.preflight);
  if (!state) return report(false, 'apply', 'issued_single_use_preflight_required');
  preflights.delete(options.preflight);
  const targetKey = `${state.target.host}/${state.target.databaseName}`;
  if (activeTargets.has(targetKey) || attemptedTargets.has(targetKey)) return report(false, 'apply', 'exclusive_execution_required');
  activeTargets.add(targetKey);
  let writer;
  const registry = state.registry;
  Object.assign(state, {
    ddlCount: 0, ddlVerifiedCount: 0, markerAttempted: false, postCommitVerified: false,
    transaction: false, commitAttempted: false, phase: 'controls',
  });
  const control = async () => {
    need(options.createConnection === state.options.createConnection
      && options.readIssueApprovalManifest === state.options.readIssueApprovalManifest
      && (options.root ?? projectRoot) === state.root
      && same(options.canonicalTarget, state.options.canonicalTarget), 'preflight_context_changed');
    need(Date.now() >= state.issuedAt && Date.now() - state.issuedAt < MAX_PREFLIGHT_AGE_MS, 'preflight_expired');
    need(same(targetOf(options.canonicalTarget), state.target), 'target_changed');
    need(same((await attest({ root: state.root })).publicValue, state.attested.publicValue), 'artifacts_changed');
    need(same(await approval(options, state.attested.publicValue, state.target), state.manifest), 'approval_changed');
  };
  const check = async (c, created, committed = false) => {
    const observed = await inspect(c, registry, created, state.baseline);
    need(same(observed.layout, state.baseline.layout), 'ledger_layout_changed');
    if (committed) assert0151CommittedLedger(state.baseline.ledger, observed.ledger);
    else need(same(observed.ledger, state.baseline.ledger), 'ledger_history_changed');
    if (!created) need(same(observed, state.baseline), 'baseline_changed');
  };
  const independent = async (committed = false) => {
    const c = await registry.open(); try { await check(c, true, committed); } finally { await registry.close(c); }
  };
  try {
    await control(); writer = await registry.open(); await check(writer, false);
    attemptedTargets.add(targetKey);
    state.phase = 'ddl';
    for (const stmt of state.attested.statements) {
      await control(); await registry.identity(writer);
      state.ddlCount += 1;
      await writer.execute(stmt, []);
    }
    state.phase = 'verify-ddl';
    await independent(); await check(writer, true);
    state.ddlVerifiedCount = state.attested.statements.length;
    await control();
    state.phase = 'marker'; state.transaction = true;
    await writer.beginTransaction();
    await registry.identity(writer);
    need(same(rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])), state.baseline.ledger), 'locked_ledger_changed');
    await independent(); await check(writer, true);
    await control(); await registry.identity(writer);
    need(same(rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])), state.baseline.ledger), 'locked_ledger_changed');
    state.markerAttempted = true;
    const inserted = await writer.execute(insertSql, [EXPECTED_SQL_SHA256, MIGRATION_TIMESTAMP]);
    need(inserted?.affectedRows === 1, 'marker_insert_invalid');
    assert0151CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    await control(); await registry.identity(writer);
    assert0151CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    state.phase = 'commit'; state.commitAttempted = true;
    await writer.commit(); state.transaction = false;
    state.phase = 'verify-commit'; await independent(true); state.postCommitVerified = true;
    return report(true, 'complete', 'applied_and_independently_verified', state);
  } catch {
    if (writer && state.transaction && !state.commitAttempted) { try { await writer.rollback(); } catch {} }
    return report(false, state.phase, 'stopped_no_retry', state);
  } finally { await registry.cleanup(); activeTargets.delete(targetKey); }
}
export function createInjectedMysql2TlsFactory({ mysql, connectionOptions } = {}) {
  need(mysql && typeof mysql.createConnection === 'function' && connectionOptions && typeof connectionOptions === 'object'
    && typeof connectionOptions.database === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(connectionOptions.database)
    && connectionOptions.ssl?.ca && connectionOptions.ssl.rejectUnauthorized === true
    && connectionOptions.ssl.verifyIdentity === true && connectionOptions.ssl.servername === connectionOptions.host
    && !connectionOptions.stream && connectionOptions.debug !== true && connectionOptions.multipleStatements !== true, 'injected_mysql2_tls_configuration_invalid');
  const host = hostOf(connectionOptions.host);
  const options = {
    ...copy(connectionOptions), host, multipleStatements: false,
    supportBigNumbers: true, bigNumberStrings: false,
    ssl: { ...copy(connectionOptions.ssl), rejectUnauthorized: true, verifyIdentity: true },
  };
  return {
    async createConnection() {
      let raw;
      try {
        raw = await mysql.createConnection(copy(options));
        const socket = raw?.connection?.stream;
        const peer = () => {
          need(raw.connection.stream === socket && socket?.encrypted === true && socket?.authorized === true
            && !socket.authorizationError, 'tls_handshake_invalid');
          const cert = socket.getPeerCertificate(true);
          need(cert?.raw && !checkServerIdentity(host, cert), 'tls_hostname_invalid');
          return sha(cert.raw);
        };
        const fingerprint = peer(), tls = Object.freeze({ verified: true, host, certificateFingerprint: fingerprint });
        return {
          async getIdentity() {
            need(peer() === fingerprint, 'tls_peer_changed');
            const [values] = await raw.query('/* 0151 adapter identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`');
            need(values?.length === 1, 'identity_invalid'); const r = values[0];
            return {
              tlsVerified: true, tls, host, certificateFingerprint: fingerprint, databaseName: r.database_name,
              serverVersion: r.server_version, serverProduct: /tidb/i.test(r.server_version) ? 'tidb' : 'other', connectionId: r.connection_id,
            };
          },
          async query(sql, params = []) { peer(); const [values] = await raw.query(sql, params); return { rows: values }; },
          async execute(sql, params = []) { peer(); const [value] = await raw.query(sql, params); return { affectedRows: value?.affectedRows }; },
          async beginTransaction() { peer(); await raw.query('BEGIN PESSIMISTIC'); },
          async commit() { peer(); await raw.commit(); },
          async rollback() { peer(); await raw.rollback(); },
          async close() { await raw.end(); },
        };
      } catch { try { await raw?.end?.(); } catch {} throw new Error('injected_mysql2_connection_failed'); }
    },
  };
}

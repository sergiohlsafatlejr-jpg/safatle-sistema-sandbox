/**
 * Executor restrito da migração 0149 (Tabelas de Preço Multi-Convênio, Catálogo UF/ICMS, Regras Contratuais e Esteira de Recurso de Glosa).
 *
 * Import inerte: não lê .env, DATABASE_URL, rede, certificados, Git ou arquivos no import.
 * Não executa db:migrate/db:push gerais, não possui CLI autoaplicável e para na primeira falha
 * sem retry automático, reparo ou compensação destrutiva.
 */
import { createHash } from "node:crypto";
import { checkServerIdentity } from "node:tls";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, domainToASCII } from "node:url";

const execFileAsync = promisify(execFile);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const projectRoot = path.resolve(moduleDir, "../..");

export const MIGRATION_TAG = "0149_tabelas_convenios_uf_recurso_glosa";
export const MIGRATION_TIMESTAMP = 1795218755190;
export const EXPECTED_SQL_SHA256 =
  "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23";
export const MAX_PREFLIGHT_AGE_MS = 300_000;

export const EXPECTED_ARTIFACT_HASHES = Object.freeze({
  "drizzle/0148_central_relatorios_e_catalogo_tiss.sql": "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4",
  "drizzle/meta/0148_snapshot.json": "5287fd220bdacac7a5b675b5abb9a88a4e9ca10793d5308f26d91935f1cb03f1",
  "drizzle/0149_tabelas_convenios_uf_recurso_glosa.sql": "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23",
  "drizzle/meta/0149_snapshot.json": "d969f3bf9786754271ade307bb52368affa0b78405d9c734e650c3cf502ce8ce",
  "drizzle/meta/_journal.json": "eba8fa9a46567b422dccf60add11d2ed9a351d5e464c735273234b5d13a544bf",
  "drizzle/schema.ts": "24e415444525a54157c71267650eba2341def8a0cd2b9455f76d68877acdf578",
  "drizzle/schema-catalogo-tiss.ts": "a67fc24e36485ddddd3dc4c005a08187bce49934e12d478c521db80aad1ecba7"
});

export const REVIEWED_FILES = Object.freeze([
  "scripts/migrations/0149-tabelas-convenios-restrita.mjs",
  "tests/scripts/0149-tabelas-convenios-restrita.test.mjs",
  "docs/migrations/0149-tabelas-convenios-uf-recurso-glosa.md",
]);

export const EXPECTED_STATEMENT_HASHES = Object.freeze([
  "b637253aa67c215a6f375fbd34798f369bcd917a00f514bc9abc9bdd62f67aa8",
  "7de872d20781140992b2694f7a0f01889c7c0ae66b6bab4574be95e8814c63ee",
  "3e567df1513aec6476f93568dd18378722a9fe541ae07037d933fdc0fe40065d",
  "a973476b8a3f6565bfa08983c7f3c9142c20fba30ab92c5a93b2d111aed195d0",
  "74da49ae8dc5eb06d0d5d9fef4b85f08d5592688edfb2666f3eeb3b4c043f3a9",
  "297d86fe46d895e185d78ba6bc341c6ea1ab98bd0f385e02b3aeff86dbbc5468",
  "5c7ae466a1c54de5deb25065d937e3fb6d478022be5428009f00a010cdc6d7b7",
  "dfa7526b3c1ca8cd927753ed166a76e7dc4029648cb832476502b66b1541d483",
  "2cba1ff77565c2841ce8e68cf1fc15239cbe0475c49069581c5d1ed36f547467",
  "489192b071756ae6f777d856fa9aceb1a839fac813e00cea1ac0bb4cbfe6f55d",
  "a8d75dbc0b97f86c7295aebcc76ab2e978c2bd06347374632ca4905a74148f3f",
  "93be059fedd1fe036e285841e87ae05c553e05e33429917093b776144dac8c4b",
  "f4f54d2c9c5c106ae3afe16889aef7543cd69e1020c56e6bba65e8c544f70a5e",
  "ff6879580f6f8802c381dc6d95f17430c18414d7a7338b4818052cc15e7b92bd",
  "43fa341a425a7f167cd0f2ffebd3126f9cf2efb23930bf95e10a6e6cd3c6f7c5"
]);

export const NEW_TABLES = Object.freeze([
  "contrato_regras_auditoria",
  "recursos_glosa_conciliacao_justificativas",
]);

export const ALTERED_TABLES = Object.freeze([
  "catalogo_brasindice_simpro",
  "convenios",
  "estabelecimentos",
  "tabelasPreco",
]);

export const ALL_TARGET_TABLES = Object.freeze([...NEW_TABLES, ...ALTERED_TABLES]);

export const EXPECTED_NEW_TABLE_COLUMNS = Object.freeze({
  contrato_regras_auditoria: [
    ["id", "int", false, null],
    ["contrato_id", "int", false, null],
    ["estabelecimento_id", "int", false, null],
    ["convenio_id", "int", false, null],
    ["mat_med_base_preco", "enum('pf','pmc','pmvg','auto')", false, "pf"],
    ["brasindice_margem_deflator", "decimal(7,2)", false, "0.00"],
    ["simpro_margem_deflator", "decimal(7,2)", false, "0.00"],
    ["tnumm_margem_deflator", "decimal(7,2)", false, "0.00"],
    ["priorizar_tabela_fixa_sobre_catalogo", "enum('sim','nao')", false, "sim"],
    ["prazo_envio_dias", "int", true, null],
    ["alerta_preventivo_percentual", "int", false, "80"],
    ["permite_acrescimo_urgencia", "enum('sim','nao')", false, "nao"],
    ["percentual_acrescimo_urgencia", "decimal(6,2)", false, "30.00"],
    ["hora_inicio_noturno", "varchar(5)", false, "22:00"],
    ["hora_fim_noturno", "varchar(5)", false, "07:00"],
    ["horario_especial_fds", "enum('sim','nao')", false, "sim"],
    ["aplica_acrescimo_em", "enum('todos_procedimentos','honorarios_e_sadt','consultas_ps')", false, "honorarios_e_sadt"],
    ["origem_configuracao", "enum('manual','inferido_pdf','padrao_sistema')", false, "padrao_sistema"],
    ["observacoes_regra", "varchar(1000)", true, null],
    ["atualizado_por_id", "int", true, null],
    ["atualizado_por_nome", "varchar(255)", true, null],
    ["created_at", "timestamp", false, "current_timestamp"],
    ["updated_at", "timestamp", false, "current_timestamp"],
  ],
  recursos_glosa_conciliacao_justificativas: [
    ["id", "int", false, null],
    ["estabelecimentoId", "int", false, null],
    ["conciliacaoId", "int", false, null],
    ["numeroGuia", "varchar(50)", false, null],
    ["codigoProcedimento", "varchar(50)", true, null],
    ["justificativa", "text", false, null],
    ["valorRecurso", "decimal(12,2)", true, null],
    ["classificacaoGlosa", "varchar(30)", false, "recursar"],
    ["origemSugestao", "varchar(30)", false, "manual"],
    ["atualizadoPorId", "int", true, null],
    ["createdAt", "timestamp", false, "current_timestamp"],
    ["updatedAt", "timestamp", false, "current_timestamp"],
  ],
});

export const EXPECTED_ADDED_COLUMNS = Object.freeze({
  convenios: {
    tipo_tabela_mat_med: {
      type: "enum('tabela_propria','brasindice_simpro','hibrida','somente_brasindice','somente_simpro')",
      nullable: false,
      defaultValue: "hibrida",
    },
    categoria_hospital_padrao: { type: "varchar(20)", nullable: true, defaultValue: null },
  },
  estabelecimentos: {
    uf: { type: "varchar(2)", nullable: true, defaultValue: "GO" },
  },
  tabelasPreco: {
    codigoAlternativo: { type: "varchar(50)", nullable: true, defaultValue: null },
  },
  catalogo_brasindice_simpro: {
    uf: { type: "varchar(2)", nullable: false, defaultValue: "BR" },
    aliquota_icms: { type: "decimal(5,2)", nullable: true, defaultValue: null },
    restrito_hospitalar: { type: "enum('sim','nao')", nullable: false, defaultValue: "nao" },
    generico: { type: "enum('sim','nao')", nullable: false, defaultValue: "nao" },
    registro_anvisa: { type: "varchar(32)", nullable: true, defaultValue: null },
    lista_pis_cofins: { type: "varchar(16)", nullable: true, defaultValue: null },
  },
});

export const EXPECTED_INDEXES = Object.freeze([
  { table: "contrato_regras_auditoria", name: "PRIMARY", columns: ["id"], unique: true },
  { table: "contrato_regras_auditoria", name: "uq_cra_contrato_id", columns: ["contrato_id"], unique: true },
  { table: "contrato_regras_auditoria", name: "idx_cra_estab_convenio", columns: ["estabelecimento_id", "convenio_id"], unique: false },
  { table: "recursos_glosa_conciliacao_justificativas", name: "PRIMARY", columns: ["id"], unique: true },
  { table: "recursos_glosa_conciliacao_justificativas", name: "uq_rg_conc_id", columns: ["estabelecimentoId", "conciliacaoId"], unique: true },
  { table: "recursos_glosa_conciliacao_justificativas", name: "idx_rg_conc_guia", columns: ["estabelecimentoId", "numeroGuia"], unique: false },
  { table: "catalogo_brasindice_simpro", name: "idx_cat_bs_fonte_uf_codigo", columns: ["fonte", "uf", "codigo", "vigencia_inicio"], unique: false },
]);

const MARKER_0148 = Object.freeze({
  hash: EXPECTED_ARTIFACT_HASHES["drizzle/0148_central_relatorios_e_catalogo_tiss.sql"],
  created_at: 1795218448268,
});
const MARKER_0149 = Object.freeze({
  hash: EXPECTED_SQL_SHA256,
  created_at: MIGRATION_TIMESTAMP,
});

const preflights = new WeakMap();
const activeTargets = new Set();
const attemptedTargets = new Set();

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const clone = (v) => structuredClone(v);
const stable = (v) =>
  typeof v === "bigint"
    ? String(v)
    : Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, stable(v[k])])
          )
        : v;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const norm = (v) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const normalizeLf = (buf) => Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
const validRef = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{2,159}$/.test(v);

function need(cond, code) {
  if (!cond) throw new Error(code);
}

function normalizeType(value) {
  return norm(value).replace(/\b(int|bigint|smallint|tinyint|mediumint)\(\d+\)/g, "$1");
}

function normalizeDefault(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  if (/^\(?current_timestamp(?:\(\))?\)?$/i.test(text) || /^\(now\(\)\)$/i.test(text)) {
    return "current_timestamp";
  }
  return text;
}

function parseStatements(sql) {
  return sql
    .split(/\s*-->\s*statement-breakpoint\s*/g)
    .map((s) => s.trim())
    .filter(Boolean);
}

function hostOf(value) {
  need(typeof value === "string" && value.length <= 253 && !/[\s/:@]/.test(value), "target_invalid");
  const host = domainToASCII(value.toLowerCase().replace(/\.$/, ""));
  need(
    host && host.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)),
    "target_invalid"
  );
  return host;
}

function targetOf(value) {
  need(value && typeof value === "object", "target_invalid");
  const host = hostOf(value.host);
  need(
    validRef(value.reference) &&
      typeof value.databaseName === "string" &&
      /^[A-Za-z0-9_]{1,64}$/.test(value.databaseName) &&
      value.serverProduct === "tidb" &&
      typeof value.serverVersion === "string" &&
      value.serverVersion.length > 0 &&
      typeof value.certificateFingerprint === "string" &&
      /^[a-f0-9]{64}$/.test(value.certificateFingerprint),
    "target_invalid"
  );
  return {
    reference: value.reference,
    host,
    databaseName: value.databaseName,
    serverProduct: "tidb",
    serverVersion: value.serverVersion,
    certificateFingerprint: value.certificateFingerprint,
  };
}

function buildReport(ok, phase, reason, state = {}) {
  const ddlUncertain = (state.ddlCount ?? 0) !== (state.ddlVerifiedCount ?? 0);
  const ledgerUncertain = Boolean(state.markerAttempted && !state.postCommitVerified);
  return Object.freeze({
    ok,
    phase,
    reason,
    ddlCount: state.ddlCount ?? 0,
    ddlVerifiedCount: state.ddlVerifiedCount ?? 0,
    ddlOutcomeUncertain: ddlUncertain,
    journalOutcomeUncertain: ledgerUncertain,
    uncertain: ddlUncertain || ledgerUncertain,
    noRetry: true,
    retryAllowed: false,
    newTables: NEW_TABLES.length,
    alteredTables: ALTERED_TABLES.length,
    addedColumns: 10,
    addedIndexes: 3,
    totalStatements: EXPECTED_STATEMENT_HASHES.length,
  });
}

async function attest({ root = projectRoot } = {}) {
  const git = (args) =>
    execFileAsync("git", args, { cwd: root, encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  const revision = String((await git(["rev-parse", "HEAD"])).stdout).trim().toLowerCase();
  need(/^[a-f0-9]{40}$/.test(revision), "revision_invalid");
  await git(["diff", "--quiet", "HEAD", "--", ...Object.keys(EXPECTED_ARTIFACT_HASHES), ...REVIEWED_FILES]);

  const fileSha256 = {};
  const buffers = {};
  for (const relative of [...Object.keys(EXPECTED_ARTIFACT_HASHES), ...REVIEWED_FILES]) {
    const localBytes = normalizeLf(await readFile(path.join(root, relative)));
    const committedBytes = normalizeLf(Buffer.from((await git(["show", `${revision}:${relative}`])).stdout));
    need(localBytes.equals(committedBytes), "artifact_not_in_revision");
    const digest = sha256(committedBytes);
    if (EXPECTED_ARTIFACT_HASHES[relative]) {
      need(digest === EXPECTED_ARTIFACT_HASHES[relative], "immutable_artifact_changed");
    }
    fileSha256[relative] = digest;
    buffers[relative] = committedBytes;
  }

  const journal = JSON.parse(buffers["drizzle/meta/_journal.json"].toString("utf8"));
  const entry148 = (journal.entries ?? []).filter((e) => e.idx === 148 || e.tag === "0148_central_relatorios_e_catalogo_tiss");
  const entry149 = (journal.entries ?? []).filter((e) => e.idx === 149 || e.tag === MIGRATION_TAG);
  need(
    entry148.length === 1 &&
      entry148[0].when === MARKER_0148.created_at &&
      entry149.length === 1 &&
      entry149[0].idx === 149 &&
      entry149[0].tag === MIGRATION_TAG &&
      entry149[0].when === MIGRATION_TIMESTAMP,
    "journal_identity_invalid"
  );

  const snap148 = JSON.parse(buffers["drizzle/meta/0148_snapshot.json"].toString("utf8"));
  const snap149 = JSON.parse(buffers["drizzle/meta/0149_snapshot.json"].toString("utf8"));
  need(
    snap149.prevId === snap148.id &&
      NEW_TABLES.every((t) => Boolean(snap149.tables?.[t])),
    "snapshot_chain_invalid"
  );

  const statements = parseStatements(buffers[`drizzle/${MIGRATION_TAG}.sql`].toString("utf8"));
  need(
    statements.length === EXPECTED_STATEMENT_HASHES.length &&
      statements.every((stmt, idx) => sha256(stmt) === EXPECTED_STATEMENT_HASHES[idx]),
    "statement_hashes_invalid"
  );

  return {
    publicValue: { gitRevision: revision, exactSql: EXPECTED_SQL_SHA256, fileSha256 },
    statements,
  };
}

export async function loadRestricted0149Attestation(opts = {}) {
  try {
    return { ok: true, ...(await attest(opts)).publicValue };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "local_attestation_failed" };
  }
}

async function verifyApprovalManifest(options, attestation, target) {
  need(typeof options.readIssueApprovalManifest === "function", "approval_reader_required");
  const m = await options.readIssueApprovalManifest(
    Object.freeze({
      issue: 34,
      migrationTag: MIGRATION_TAG,
      approvalRevision: attestation.gitRevision,
    })
  );
  need(
    m &&
      typeof m === "object" &&
      m.approvedBy === "Sergio" &&
      m.issue === 34 &&
      same(m.scope, [MIGRATION_TAG]) &&
      m.approvalRevision === attestation.gitRevision &&
      m.gitRevision === attestation.gitRevision &&
      m.exactSql === attestation.exactSql &&
      same(m.canonicalTarget, target),
    "approval_scope_invalid"
  );
  const a = m.authorization;
  const r = m.reservation;
  const b = m.backupExceptionOrProof;
  const w = m.window;
  const now = Date.now();
  need(
    a &&
      validRef(a.reference) &&
      validRef(a.operator) &&
      a.operation === "applyRestricted0149" &&
      a.only0149 === true &&
      r &&
      validRef(r.reference) &&
      r.issue === 34 &&
      r.status === "MIGRAÇÃO RESERVADA" &&
      r.exclusive === true &&
      r.migrationTag === MIGRATION_TAG &&
      r.revision === attestation.gitRevision &&
      r.operator === a.operator,
    "reservation_or_authorization_invalid"
  );
  need(
    b &&
      b.migrationTag === MIGRATION_TAG &&
      b.approvedBy === "Sergio" &&
      b.confirmed === true &&
      validRef(b.confirmationReference) &&
      (b.kind === "proof" || (b.kind === "exception" && b.exceptionAuthorized === true)),
    "backup_or_exception_invalid"
  );
  need(
    w &&
      Number.isSafeInteger(w.issuedAt) &&
      Number.isSafeInteger(w.expiresAt) &&
      w.issuedAt <= now &&
      now < w.expiresAt &&
      w.expiresAt - w.issuedAt <= MAX_PREFLIGHT_AGE_MS,
    "window_invalid"
  );
  return clone(m);
}

function rowsOf(res) {
  const val = res?.rows ?? res;
  need(Array.isArray(val), "metadata_invalid");
  return clone(val);
}

async function readCatalog(conn) {
  const placeholders = ALL_TARGET_TABLES.map(() => "?").join(", ");
  const tables = rowsOf(
    await conn.query(
      `/* 0149 tables */ SELECT \`TABLE_NAME\`, \`TABLE_TYPE\` FROM \`information_schema\`.\`tables\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\``,
      ALL_TARGET_TABLES
    )
  ).map((r) => ({ table: String(r.TABLE_NAME), type: norm(r.TABLE_TYPE) }));

  const columns = rowsOf(
    await conn.query(
      `/* 0149 columns */ SELECT \`TABLE_NAME\`, \`ORDINAL_POSITION\`, \`COLUMN_NAME\`, \`COLUMN_TYPE\`, \`IS_NULLABLE\`, \`COLUMN_DEFAULT\` FROM \`information_schema\`.\`columns\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`ORDINAL_POSITION\``,
      ALL_TARGET_TABLES
    )
  ).map((r) => ({
    table: String(r.TABLE_NAME),
    position: Number(r.ORDINAL_POSITION),
    name: String(r.COLUMN_NAME),
    type: normalizeType(r.COLUMN_TYPE),
    nullable: norm(r.IS_NULLABLE) === "yes",
    defaultValue: normalizeDefault(r.COLUMN_DEFAULT),
  }));

  const rawIndexes = rowsOf(
    await conn.query(
      `/* 0149 indexes */ SELECT \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\`, \`COLUMN_NAME\`, \`NON_UNIQUE\` FROM \`information_schema\`.\`statistics\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\``,
      ALL_TARGET_TABLES
    )
  );
  const idxMap = new Map();
  for (const r of rawIndexes) {
    const key = `${r.TABLE_NAME}\0${r.INDEX_NAME}`;
    const entry = idxMap.get(key) ?? {
      table: String(r.TABLE_NAME),
      name: String(r.INDEX_NAME),
      unique: Number(r.NON_UNIQUE) === 0,
      columns: [],
    };
    entry.columns.push(String(r.COLUMN_NAME));
    idxMap.set(key, entry);
  }
  const indexes = [...idxMap.values()];

  const layout = rowsOf(
    await conn.query(
      "/* 0149 ledger layout */ SELECT `COLUMN_NAME`, `COLUMN_TYPE`, `IS_NULLABLE` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = '__drizzle_migrations' ORDER BY `ORDINAL_POSITION`",
      []
    )
  );
  const ledger = rowsOf(
    await conn.query(
      "/* 0149 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`",
      []
    )
  );

  return { tables, columns, indexes, layout, ledger };
}

function assertBaselineState(state) {
  const names = state.layout.map((r) => String(r.COLUMN_NAME));
  need(same(names, ["id", "hash", "created_at"]), "ledger_layout_invalid");
  const has148 = state.ledger.filter(
    (r) => r.hash === MARKER_0148.hash && String(r.created_at) === String(MARKER_0148.created_at)
  );
  const has149 = state.ledger.filter(
    (r) => r.hash === MARKER_0149.hash || String(r.created_at) === String(MARKER_0149.created_at)
  );
  need(has148.length === 1 && has149.length === 0, "ledger_baseline_invalid");

  const tableSet = new Map(state.tables.map((t) => [t.table, t.type]));
  need(
    NEW_TABLES.every((t) => !tableSet.has(t)) &&
      ALTERED_TABLES.every((t) => tableSet.get(t) === "base table"),
    "physical_tables_baseline_invalid"
  );

  const colKeys = new Set(state.columns.map((c) => `${c.table}\0${c.name}`));
  for (const [tbl, cols] of Object.entries(EXPECTED_ADDED_COLUMNS)) {
    for (const col of Object.keys(cols)) {
      need(!colKeys.has(`${tbl}\0${col}`), "target_column_already_exists");
    }
  }
  for (const idx of EXPECTED_INDEXES) {
    need(
      !state.indexes.some((i) => i.table === idx.table && i.name === idx.name),
      "target_index_already_exists"
    );
  }
}

function assertPostDdlState(before, after, newTableRowCounts) {
  const tableSet = new Map(after.tables.map((t) => [t.table, t.type]));
  need(
    ALL_TARGET_TABLES.every((t) => tableSet.get(t) === "base table") &&
      NEW_TABLES.every((t) => Number(newTableRowCounts[t]) === 0),
    "post_ddl_table_invalid"
  );

  for (const tbl of NEW_TABLES) {
    const newTableCols = after.columns.filter((c) => c.table === tbl);
    const expectedCols = EXPECTED_NEW_TABLE_COLUMNS[tbl];
    need(
      newTableCols.length === expectedCols.length &&
        expectedCols.every(([name, type, nullable, def], idx) => {
          const c = newTableCols[idx];
          return (
            c.name === name &&
            c.type === type &&
            c.nullable === nullable &&
            c.defaultValue === def
          );
        }),
      "new_table_columns_invalid"
    );
  }

  const afterColMap = new Map(after.columns.map((c) => [`${c.table}\0${c.name}`, c]));
  for (const prev of before.columns) {
    const cur = afterColMap.get(`${prev.table}\0${prev.name}`);
    need(
      cur &&
        cur.type === prev.type &&
        cur.nullable === prev.nullable &&
        cur.defaultValue === prev.defaultValue,
      "existing_column_mutated"
    );
  }

  for (const [tbl, cols] of Object.entries(EXPECTED_ADDED_COLUMNS)) {
    for (const [name, spec] of Object.entries(cols)) {
      const cur = afterColMap.get(`${tbl}\0${name}`);
      need(
        cur &&
          cur.type === spec.type &&
          cur.nullable === spec.nullable &&
          cur.defaultValue === spec.defaultValue,
        "added_column_contract_invalid"
      );
    }
  }

  for (const expectedIdx of EXPECTED_INDEXES) {
    const found = after.indexes.find(
      (i) => i.table === expectedIdx.table && i.name === expectedIdx.name
    );
    need(
      found &&
        found.unique === expectedIdx.unique &&
        same(found.columns, expectedIdx.columns),
      "added_index_contract_invalid"
    );
  }
}

async function readNewTableCounts(conn) {
  const counts = {};
  for (const tbl of NEW_TABLES) {
    const rows = rowsOf(await conn.query(`SELECT COUNT(*) AS row_count FROM \`${tbl}\``, []));
    counts[tbl] = rows[0]?.row_count ?? -1;
  }
  return counts;
}

async function verifyConnectionIdentity(conn, target, seenSessions) {
  need(
    conn &&
      ["query", "execute", "getIdentity", "close", "beginTransaction", "commit", "rollback"].every(
        (fn) => typeof conn[fn] === "function"
      ),
    "adapter_contract_invalid"
  );
  const id = await conn.getIdentity();
  need(
    id?.tlsVerified === true &&
      id.serverProduct === "tidb" &&
      id.databaseName === target.databaseName &&
      id.serverVersion === target.serverVersion &&
      hostOf(id.host) === target.host &&
      id.certificateFingerprint === target.certificateFingerprint &&
      String(id.connectionId ?? "").length > 0,
    "tls_identity_invalid"
  );
  if (seenSessions) {
    const sid = String(id.connectionId);
    need(!seenSessions.has(sid), "connection_not_independent");
    seenSessions.add(sid);
  }
}

async function closeSafe(conn) {
  try {
    await conn?.close?.();
  } catch {}
}

export async function preflightRestricted0149(options = {}) {
  let connA;
  let connB;
  try {
    need(typeof options.createConnection === "function", "connection_factory_required");
    const target = targetOf(options.canonicalTarget);
    const attested = await attest({ root: options.root ?? projectRoot });
    const manifest = await verifyApprovalManifest(options, attested.publicValue, target);
    const issuedAt = Date.now();
    const sessions = new Set();

    connA = await options.createConnection();
    await verifyConnectionIdentity(connA, target, sessions);
    connB = await options.createConnection();
    await verifyConnectionIdentity(connB, target, sessions);

    const stateA = await readCatalog(connA);
    const stateB = await readCatalog(connB);
    need(same(stateA, stateB), "independent_reads_diverged");
    assertBaselineState(stateA);

    const token = Object.freeze({ ...buildReport(true, "preflight", "ready"), issuedAt });
    preflights.set(token, {
      options: { ...options, canonicalTarget: clone(options.canonicalTarget) },
      target,
      attested,
      manifest,
      issuedAt,
      baseline: stateA,
      sessions,
    });
    return token;
  } catch (err) {
    return buildReport(
      false,
      "preflight",
      err instanceof Error ? err.message : "preflight_controls_failed"
    );
  } finally {
    await closeSafe(connA);
    await closeSafe(connB);
  }
}

export async function applyRestricted0149(options = {}) {
  const ctx = options.preflight && preflights.get(options.preflight);
  if (!ctx) return buildReport(false, "apply", "issued_single_use_preflight_required");
  preflights.delete(options.preflight);

  const targetKey = `${ctx.target.host}/${ctx.target.databaseName}`;
  if (activeTargets.has(targetKey) || attemptedTargets.has(targetKey)) {
    return buildReport(false, "apply", "exclusive_execution_required");
  }
  activeTargets.add(targetKey);

  const state = {
    ddlCount: 0,
    ddlVerifiedCount: 0,
    markerAttempted: false,
    postCommitVerified: false,
    transaction: false,
    commitAttempted: false,
    phase: "controls",
  };

  let writer;
  let verifier;
  let postCommitConn;
  try {
    need(
      Date.now() >= ctx.issuedAt && Date.now() - ctx.issuedAt < MAX_PREFLIGHT_AGE_MS,
      "preflight_expired"
    );
    need(same(targetOf(options.canonicalTarget), ctx.target), "target_changed");
    const currentAttested = await attest({ root: options.root ?? projectRoot });
    need(same(currentAttested.publicValue, ctx.attested.publicValue), "artifacts_changed");
    need(
      same(await verifyApprovalManifest(options, ctx.attested.publicValue, ctx.target), ctx.manifest),
      "approval_changed"
    );

    writer = await options.createConnection();
    await verifyConnectionIdentity(writer, ctx.target, ctx.sessions);
    const beforeOnWriter = await readCatalog(writer);
    need(same(beforeOnWriter, ctx.baseline), "baseline_changed");

    attemptedTargets.add(targetKey);
    state.phase = "ddl";
    for (const stmt of ctx.attested.statements) {
      state.ddlCount += 1;
      await writer.execute(stmt, []);
      state.ddlVerifiedCount += 1;
    }

    state.phase = "verify-ddl";
    verifier = await options.createConnection();
    await verifyConnectionIdentity(verifier, ctx.target, ctx.sessions);
    const afterDdl = await readCatalog(verifier);
    const afterCounts = await readNewTableCounts(verifier);
    assertPostDdlState(ctx.baseline, afterDdl, afterCounts);
    need(same(afterDdl.ledger, ctx.baseline.ledger), "ledger_changed_during_ddl");

    state.phase = "marker";
    state.transaction = true;
    await writer.beginTransaction();
    const lockedLedger = rowsOf(
      await writer.query(
        "SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id` FOR UPDATE",
        []
      )
    );
    need(same(lockedLedger, ctx.baseline.ledger), "locked_ledger_changed");

    state.markerAttempted = true;
    const inserted = await writer.execute(
      "INSERT INTO `__drizzle_migrations` (`hash`, `created_at`) VALUES (?, ?)",
      [EXPECTED_SQL_SHA256, MIGRATION_TIMESTAMP]
    );
    need(inserted?.affectedRows === 1, "marker_insert_invalid");

    state.phase = "commit";
    state.commitAttempted = true;
    await writer.commit();
    state.transaction = false;

    state.phase = "verify-commit";
    postCommitConn = await options.createConnection();
    await verifyConnectionIdentity(postCommitConn, ctx.target, ctx.sessions);
    const committedState = await readCatalog(postCommitConn);
    const committedCounts = await readNewTableCounts(postCommitConn);
    assertPostDdlState(ctx.baseline, committedState, committedCounts);
    const markerRows = committedState.ledger.filter(
      (r) => r.hash === MARKER_0149.hash && String(r.created_at) === String(MARKER_0149.created_at)
    );
    need(
      markerRows.length === 1 &&
        committedState.ledger.length === ctx.baseline.ledger.length + 1,
      "committed_ledger_invalid"
    );
    state.postCommitVerified = true;

    return buildReport(true, "complete", "applied_and_independently_verified", state);
  } catch (err) {
    if (writer && state.transaction && !state.commitAttempted) {
      try {
        await writer.rollback();
      } catch {}
    }
    return buildReport(
      false,
      state.phase,
      err instanceof Error ? err.message : "stopped_no_retry",
      state
    );
  } finally {
    await closeSafe(postCommitConn);
    await closeSafe(verifier);
    await closeSafe(writer);
    activeTargets.delete(targetKey);
  }
}

export function createInjectedMysql2TlsFactory({ mysql, connectionOptions } = {}) {
  need(
    mysql &&
      typeof mysql.createConnection === "function" &&
      connectionOptions &&
      typeof connectionOptions === "object" &&
      typeof connectionOptions.database === "string" &&
      /^[A-Za-z0-9_]{1,64}$/.test(connectionOptions.database) &&
      connectionOptions.ssl?.ca &&
      connectionOptions.ssl.rejectUnauthorized === true &&
      connectionOptions.ssl.verifyIdentity === true &&
      connectionOptions.ssl.servername === connectionOptions.host &&
      connectionOptions.multipleStatements !== true,
    "injected_mysql2_tls_configuration_invalid"
  );
  const host = hostOf(connectionOptions.host);
  const options = {
    ...clone(connectionOptions),
    host,
    multipleStatements: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    ssl: { ...clone(connectionOptions.ssl), rejectUnauthorized: true, verifyIdentity: true },
  };
  return {
    async createConnection() {
      const raw = await mysql.createConnection(clone(options));
      const socket = raw?.connection?.stream;
      const peer = () => {
        need(
          socket?.encrypted === true && socket?.authorized === true && !socket.authorizationError,
          "tls_handshake_invalid"
        );
        const cert = socket.getPeerCertificate(true);
        need(cert?.raw && !checkServerIdentity(host, cert), "tls_hostname_invalid");
        return sha256(cert.raw);
      };
      const fingerprint = peer();
      return {
        async getIdentity() {
          need(peer() === fingerprint, "tls_peer_changed");
          const [values] = await raw.query(
            "/* 0149 identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`"
          );
          const r = values?.[0];
          need(r, "identity_invalid");
          return {
            tlsVerified: true,
            host,
            certificateFingerprint: fingerprint,
            databaseName: r.database_name,
            serverVersion: r.server_version,
            serverProduct: /tidb/i.test(r.server_version) ? "tidb" : "other",
            connectionId: r.connection_id,
          };
        },
        async query(sql, params = []) {
          peer();
          const [values] = await raw.query(sql, params);
          return { rows: values };
        },
        async execute(sql, params = []) {
          peer();
          const [value] = await raw.query(sql, params);
          return { affectedRows: value?.affectedRows };
        },
        async beginTransaction() {
          peer();
          await raw.query("BEGIN PESSIMISTIC");
        },
        async commit() {
          peer();
          await raw.commit();
        },
        async rollback() {
          peer();
          await raw.rollback();
        },
        async close() {
          await raw.end();
        },
      };
    },
  };
}

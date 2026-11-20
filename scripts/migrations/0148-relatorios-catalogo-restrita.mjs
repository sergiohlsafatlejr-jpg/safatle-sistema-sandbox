/**
 * Executor restrito da migração 0148 (Central de Relatórios Inteligentes: Portal, PDF e E-mail + Catálogo Brasíndice/SIMPRO/TNUMM e Satélite TISS).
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

export const MIGRATION_TAG = "0148_central_relatorios_e_catalogo_tiss";
export const MIGRATION_TIMESTAMP = 1795218448268;
export const EXPECTED_SQL_SHA256 = "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4";
export const MAX_PREFLIGHT_AGE_MS = 300_000;

export const EXPECTED_ARTIFACT_HASHES = Object.freeze({
  "drizzle/0147_ciclo_fechamento_convenios_esteira.sql": "30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8",
  "drizzle/meta/0147_snapshot.json": "e3531b4542b71026d55b6ddd5e4b7c37a7f4b850834879c42aaa86ee5a2d3ba9",
  "drizzle/0148_central_relatorios_e_catalogo_tiss.sql": "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4",
  "drizzle/meta/0148_snapshot.json": "5287fd220bdacac7a5b675b5abb9a88a4e9ca10793d5308f26d91935f1cb03f1",
  "drizzle/meta/_journal.json": "ad16af94bd33e78a8e6ae5c6cbef5a66e1a68951ad8252e59d4003ebc328128c",
  "drizzle/schema.ts": "09dadc86e911a7626b6848748a47bbc7f916f74af4f4a4f33cae5b0041462be0",
  "drizzle/schema-relatorios-inteligentes.ts": "025b003b36d86ba94d3fb7c322c1ad6dca28dbd7d6ad5aa83cb3bf165398ce31",
  "drizzle/schema-catalogo-tiss.ts": "c70e3c48764b00fec6340828727271845f905460c8d96bfead2351a201922c1a"
});

export const REVIEWED_FILES = Object.freeze([
  "scripts/migrations/0148-relatorios-catalogo-restrita.mjs",
  "tests/scripts/0148-relatorios-catalogo-restrita.test.mjs",
  "docs/migrations/0148-relatorios-catalogo-restrita.md",
]);

export const EXPECTED_STATEMENT_HASHES = Object.freeze([
  "ff0aa923b16cb1a01333497d63bdf3314d223dd84518e51018b480ef2a6d91b4",
  "b272dbc7afb6359a0a4d66952f64faa0a70372fc522601363baa9040d1c7252c",
  "4fc4e3adeb79ffa49a8fc8f48a5ddb015aa46c3193049fa1ae4805b9ccfe04e3",
  "1d1f2e1f576699a0b9b4698b80807d6800de1b6571686ff0b5d081acdae07136",
  "cefe27016886359998d95ffc99df718b7360cb38c4595fe2e5c4fe07e1a7d974",
  "18554be1a217027797c3ab0d022f2994106c9e320926f274cb7e0d352f1bd973",
  "f5f36c09c76a6695781410428db33086d55e9bbc6618658d9d7cd039044e1e60",
  "76d1aa4743e959e88257ee4e3c6f7b3ddf9f71b0293a027a44681a23b8860e2a",
  "e78ba7874ac49162e14f10feb9bf2a9fdb3943ce8882814cb572f82c348fce91",
  "ad12f4b9dbfc9b2bd73799e1e806ae2cccb5b71d82b1d041b3bc1442fa3e4990",
  "52532432cf67eaa4e5bb3f5c907cc6fe491dfec8c22ab46c83132e163517854a",
  "540c06e825d2a295e6deb2a9acb168de75681cc828234f1e42fdf5630e6abcdb",
  "bff0337b34c4c98717a2846f22d27ed7589d3c74fb2593132193c30599697376",
  "12a6963d941b026b8b2487a2f91941a05030394b35c130c9a803bfefa33b6532",
  "2f7c0cb1f872f2a474e8c4c86fd5bf290fe176caadd589982266220f6a5af171",
  "089b986e5c4594630368048579ea8f929c7f4ef3e87731ea682caaadb10f12aa",
  "38fb0a666bfbb6658eb16f60096d95236905571a5def095fd8050d5ce166548d",
  "5e60f390187e6ae5ecae4f67df3730f1c0faf7a046b027429a88e6f440050773"
]);

export const NEW_TABLES = Object.freeze(["catalogo_brasindice_simpro","relatorios_assinaturas_automaticas","relatorios_entregas_log","relatorios_inteligentes_gerados","xml_itens_auditoria_tiss"]);
export const EXPECTED_NEW_TABLE_COLUMNS = Object.freeze({
  "relatorios_assinaturas_automaticas": [
    [
      "id",
      "int",
      false,
      null
    ],
    [
      "estabelecimento_id",
      "int",
      false,
      null
    ],
    [
      "user_id",
      "int",
      false,
      null
    ],
    [
      "nome_destinatario",
      "varchar(255)",
      true,
      null
    ],
    [
      "tipos_relatorios_json",
      "json",
      false,
      null
    ],
    [
      "canal_entrega",
      "varchar(20)",
      false,
      "email"
    ],
    [
      "frequencia",
      "enum('mensal','semanal')",
      false,
      "mensal"
    ],
    [
      "dia_execucao",
      "int",
      false,
      "5"
    ],
    [
      "hora_execucao",
      "int",
      false,
      "8"
    ],
    [
      "ativo",
      "enum('sim','nao')",
      false,
      "sim"
    ],
    [
      "ultima_competencia_enviada",
      "varchar(30)",
      true,
      null
    ],
    [
      "ultimo_envio_em",
      "timestamp",
      true,
      null
    ],
    [
      "criado_por_id",
      "int",
      true,
      null
    ],
    [
      "created_at",
      "timestamp",
      false,
      "current_timestamp"
    ],
    [
      "updated_at",
      "timestamp",
      false,
      "current_timestamp"
    ]
  ],
  "relatorios_entregas_log": [
    [
      "id",
      "int",
      false,
      null
    ],
    [
      "estabelecimento_id",
      "int",
      false,
      null
    ],
    [
      "user_id",
      "int",
      true,
      null
    ],
    [
      "assinatura_id",
      "int",
      true,
      null
    ],
    [
      "tipo_relatorio",
      "varchar(60)",
      false,
      null
    ],
    [
      "competencia_referencia",
      "varchar(30)",
      false,
      null
    ],
    [
      "canal",
      "varchar(20)",
      false,
      null
    ],
    [
      "destino_mascarado",
      "varchar(120)",
      true,
      null
    ],
    [
      "chave_idempotencia",
      "varchar(128)",
      false,
      null
    ],
    [
      "external_message_id",
      "varchar(128)",
      true,
      null
    ],
    [
      "status",
      "enum('enviado','erro','ignorado')",
      false,
      "enviado"
    ],
    [
      "detalhe_erro",
      "text",
      true,
      null
    ],
    [
      "created_at",
      "timestamp",
      false,
      "current_timestamp"
    ]
  ],
  "relatorios_inteligentes_gerados": [
    [
      "id",
      "int",
      false,
      null
    ],
    [
      "estabelecimento_id",
      "int",
      false,
      null
    ],
    [
      "tipo_relatorio",
      "varchar(60)",
      false,
      null
    ],
    [
      "competencia_referencia",
      "varchar(20)",
      false,
      null
    ],
    [
      "competencia_comparacao",
      "varchar(20)",
      true,
      null
    ],
    [
      "parametros_hash",
      "varchar(64)",
      false,
      null
    ],
    [
      "snapshot_json",
      "json",
      false,
      null
    ],
    [
      "feedback_json",
      "json",
      false,
      null
    ],
    [
      "gerado_por_ia",
      "int",
      false,
      "1"
    ],
    [
      "gerado_por_user_id",
      "int",
      true,
      null
    ],
    [
      "canal_origem",
      "varchar(30)",
      false,
      "portal"
    ],
    [
      "created_at",
      "timestamp",
      false,
      "current_timestamp"
    ]
  ],
  "catalogo_brasindice_simpro": [
    [
      "id",
      "int",
      false,
      null
    ],
    [
      "estabelecimento_id",
      "int",
      true,
      null
    ],
    [
      "fonte",
      "enum('brasindice','simpro','tnumm')",
      false,
      null
    ],
    [
      "tipo_item",
      "enum('medicamento','material','dieta','gas','outros')",
      false,
      "medicamento"
    ],
    [
      "edicao",
      "varchar(40)",
      false,
      null
    ],
    [
      "codigo",
      "varchar(64)",
      false,
      null
    ],
    [
      "codigo_tuss",
      "varchar(64)",
      true,
      null
    ],
    [
      "codigo_ean",
      "varchar(32)",
      true,
      null
    ],
    [
      "codigo_tiss_tabela",
      "varchar(8)",
      true,
      null
    ],
    [
      "descricao",
      "varchar(500)",
      false,
      null
    ],
    [
      "laboratorio",
      "varchar(200)",
      true,
      null
    ],
    [
      "apresentacao",
      "varchar(255)",
      true,
      null
    ],
    [
      "unidade",
      "varchar(40)",
      true,
      null
    ],
    [
      "fator_fracionamento",
      "decimal(14,6)",
      false,
      "1.000000"
    ],
    [
      "valor_pf",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "valor_pmc",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "valor_pmvg",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "valor_unitario_pf",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "valor_unitario_pmc",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "valor_unitario_pmvg",
      "decimal(14,4)",
      true,
      null
    ],
    [
      "vigencia_inicio",
      "date",
      false,
      null
    ],
    [
      "vigencia_fim",
      "date",
      true,
      null
    ],
    [
      "ativo",
      "enum('sim','nao')",
      false,
      "sim"
    ],
    [
      "origem_arquivo",
      "varchar(255)",
      true,
      null
    ],
    [
      "importado_por_id",
      "int",
      true,
      null
    ],
    [
      "importado_por_nome",
      "varchar(255)",
      true,
      null
    ],
    [
      "created_at",
      "timestamp",
      false,
      "current_timestamp"
    ],
    [
      "updated_at",
      "timestamp",
      false,
      "current_timestamp"
    ]
  ],
  "xml_itens_auditoria_tiss": [
    [
      "id",
      "int",
      false,
      null
    ],
    [
      "arquivo_id",
      "int",
      false,
      null
    ],
    [
      "sequencial_item",
      "int",
      false,
      null
    ],
    [
      "estabelecimento_id",
      "int",
      true,
      null
    ],
    [
      "convenio_id",
      "int",
      true,
      null
    ],
    [
      "numero_guia_prestador",
      "varchar(50)",
      true,
      null
    ],
    [
      "numero_guia_operadora",
      "varchar(50)",
      true,
      null
    ],
    [
      "codigo_tabela",
      "varchar(8)",
      true,
      null
    ],
    [
      "codigo_item",
      "varchar(50)",
      false,
      null
    ],
    [
      "unidade_medida",
      "varchar(20)",
      true,
      null
    ],
    [
      "reducao_acrescimo",
      "decimal(10,4)",
      true,
      null
    ],
    [
      "hora_inicial",
      "varchar(12)",
      true,
      null
    ],
    [
      "hora_final",
      "varchar(12)",
      true,
      null
    ],
    [
      "via_acesso",
      "varchar(8)",
      true,
      null
    ],
    [
      "tecnica_utilizada",
      "varchar(8)",
      true,
      null
    ],
    [
      "carater_atendimento",
      "varchar(8)",
      true,
      null
    ],
    [
      "data_inicio_faturamento",
      "varchar(16)",
      true,
      null
    ],
    [
      "data_final_faturamento",
      "varchar(16)",
      true,
      null
    ],
    [
      "data_registro_transacao",
      "varchar(16)",
      true,
      null
    ],
    [
      "created_at",
      "timestamp",
      false,
      "current_timestamp"
    ],
    [
      "updated_at",
      "timestamp",
      false,
      "current_timestamp"
    ]
  ]
});
export const EXPECTED_INDEXES = Object.freeze([
  {
    "table": "relatorios_assinaturas_automaticas",
    "name": "PRIMARY",
    "columns": [
      "id"
    ],
    "unique": true
  },
  {
    "table": "relatorios_assinaturas_automaticas",
    "name": "idx_rel_assinatura_estab_ativo",
    "columns": [
      "estabelecimento_id",
      "ativo"
    ],
    "unique": false
  },
  {
    "table": "relatorios_assinaturas_automaticas",
    "name": "idx_rel_assinatura_user",
    "columns": [
      "user_id"
    ],
    "unique": false
  },
  {
    "table": "relatorios_entregas_log",
    "name": "PRIMARY",
    "columns": [
      "id"
    ],
    "unique": true
  },
  {
    "table": "relatorios_entregas_log",
    "name": "uq_rel_entrega_idempotencia",
    "columns": [
      "chave_idempotencia"
    ],
    "unique": true
  },
  {
    "table": "relatorios_entregas_log",
    "name": "idx_rel_entrega_estab_created",
    "columns": [
      "estabelecimento_id",
      "created_at"
    ],
    "unique": false
  },
  {
    "table": "relatorios_inteligentes_gerados",
    "name": "PRIMARY",
    "columns": [
      "id"
    ],
    "unique": true
  },
  {
    "table": "relatorios_inteligentes_gerados",
    "name": "idx_rel_int_estab_tipo_comp",
    "columns": [
      "estabelecimento_id",
      "tipo_relatorio",
      "competencia_referencia"
    ],
    "unique": false
  },
  {
    "table": "relatorios_inteligentes_gerados",
    "name": "idx_rel_int_estab_hash",
    "columns": [
      "estabelecimento_id",
      "parametros_hash"
    ],
    "unique": false
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "PRIMARY",
    "columns": [
      "id"
    ],
    "unique": true
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "idx_cat_bs_fonte_codigo",
    "columns": [
      "fonte",
      "codigo",
      "vigencia_inicio"
    ],
    "unique": false
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "idx_cat_bs_tuss",
    "columns": [
      "codigo_tuss"
    ],
    "unique": false
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "idx_cat_bs_ean",
    "columns": [
      "codigo_ean"
    ],
    "unique": false
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "idx_cat_bs_estab_fonte_edicao",
    "columns": [
      "estabelecimento_id",
      "fonte",
      "edicao"
    ],
    "unique": false
  },
  {
    "table": "catalogo_brasindice_simpro",
    "name": "idx_cat_bs_vigencia_ativo",
    "columns": [
      "fonte",
      "ativo",
      "vigencia_inicio"
    ],
    "unique": false
  },
  {
    "table": "xml_itens_auditoria_tiss",
    "name": "PRIMARY",
    "columns": [
      "id"
    ],
    "unique": true
  },
  {
    "table": "xml_itens_auditoria_tiss",
    "name": "uq_xml_iat_arquivo_seq",
    "columns": [
      "arquivo_id",
      "sequencial_item"
    ],
    "unique": true
  },
  {
    "table": "xml_itens_auditoria_tiss",
    "name": "idx_xml_iat_estab_guia_item",
    "columns": [
      "estabelecimento_id",
      "numero_guia_prestador",
      "codigo_item"
    ],
    "unique": false
  },
  {
    "table": "xml_itens_auditoria_tiss",
    "name": "idx_xml_iat_convenio_guia",
    "columns": [
      "convenio_id",
      "numero_guia_prestador"
    ],
    "unique": false
  },
  {
    "table": "xml_itens_auditoria_tiss",
    "name": "idx_xml_iat_arquivo",
    "columns": [
      "arquivo_id"
    ],
    "unique": false
  }
]);

const MARKER_PREV = Object.freeze({
  hash: EXPECTED_ARTIFACT_HASHES["drizzle/0147_ciclo_fechamento_convenios_esteira.sql"],
  created_at: 1795005130058,
});
const MARKER_CUR = Object.freeze({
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
    alteredTables: 0,
    addedColumns: 89,
    addedIndexes: EXPECTED_INDEXES.length,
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
  const entryPrev = (journal.entries ?? []).filter((e) => e.idx === 147 || e.tag === "0147_ciclo_fechamento_convenios_esteira");
  const entryCur = (journal.entries ?? []).filter((e) => e.idx === 148 || e.tag === MIGRATION_TAG);
  need(
    entryPrev.length === 1 &&
      entryPrev[0].when === MARKER_PREV.created_at &&
      entryCur.length === 1 &&
      entryCur[0].idx === 148 &&
      entryCur[0].tag === MIGRATION_TAG &&
      entryCur[0].when === MIGRATION_TIMESTAMP,
    "journal_identity_invalid"
  );

  const snapPrev = JSON.parse(buffers["drizzle/meta/0147_snapshot.json"].toString("utf8"));
  const snapCur = JSON.parse(buffers["drizzle/meta/0148_snapshot.json"].toString("utf8"));
  need(
    snapCur.prevId === snapPrev.id && NEW_TABLES.every((t) => Boolean(snapCur.tables?.[t])),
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

export async function loadRestricted0148Attestation(opts = {}) {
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
      a.operation === "applyRestricted0148" &&
      a.only0148 === true &&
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
  const tables = rowsOf(
    await conn.query(
      "/* 0148 tables */ SELECT `TABLE_NAME`, `TABLE_TYPE` FROM `information_schema`.`tables` WHERE `table_schema` = DATABASE() AND `table_name` IN (?, ?, ?, ?, ?) ORDER BY `TABLE_NAME`",
      [...NEW_TABLES]
    )
  ).map((r) => ({ table: String(r.TABLE_NAME), type: norm(r.TABLE_TYPE) }));

  const columns = rowsOf(
    await conn.query(
      "/* 0148 columns */ SELECT `TABLE_NAME`, `ORDINAL_POSITION`, `COLUMN_NAME`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` IN (?, ?, ?, ?, ?) ORDER BY `TABLE_NAME`, `ORDINAL_POSITION`",
      [...NEW_TABLES]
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
      "/* 0148 indexes */ SELECT `TABLE_NAME`, `INDEX_NAME`, `SEQ_IN_INDEX`, `COLUMN_NAME`, `NON_UNIQUE` FROM `information_schema`.`statistics` WHERE `table_schema` = DATABASE() AND `table_name` IN (?, ?, ?, ?, ?) ORDER BY `TABLE_NAME`, `INDEX_NAME`, `SEQ_IN_INDEX`",
      [...NEW_TABLES]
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
      "/* 0148 ledger layout */ SELECT `COLUMN_NAME`, `COLUMN_TYPE`, `IS_NULLABLE` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = '__drizzle_migrations' ORDER BY `ORDINAL_POSITION`",
      []
    )
  );
  const ledger = rowsOf(
    await conn.query(
      "/* 0148 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`",
      []
    )
  );

  return { tables, columns, indexes, layout, ledger };
}

function assertBaselineState(state) {
  const names = state.layout.map((r) => String(r.COLUMN_NAME));
  need(same(names, ["id", "hash", "created_at"]), "ledger_layout_invalid");
  const hasPrev = state.ledger.filter(
    (r) => r.hash === MARKER_PREV.hash && String(r.created_at) === String(MARKER_PREV.created_at)
  );
  const hasCur = state.ledger.filter(
    (r) => r.hash === MARKER_CUR.hash || String(r.created_at) === String(MARKER_CUR.created_at)
  );
  need(hasPrev.length === 1 && hasCur.length === 0, "ledger_baseline_invalid");

  const tableSet = new Map(state.tables.map((t) => [t.table, t.type]));
  for (const tbl of NEW_TABLES) {
    need(!tableSet.has(tbl), "target_table_already_exists");
  }
}

function assertPostDdlState(after, rowCountsByTable) {
  const tableSet = new Map(after.tables.map((t) => [t.table, t.type]));
  for (const tbl of NEW_TABLES) {
    need(
      tableSet.get(tbl) === "base table" && Number(rowCountsByTable[tbl]) === 0,
      "post_ddl_table_invalid"
    );
    const tblCols = after.columns.filter((c) => c.table === tbl);
    const expectedCols = EXPECTED_NEW_TABLE_COLUMNS[tbl];
    need(
      tblCols.length === expectedCols.length &&
        expectedCols.every(([name, type, nullable, def], idx) => {
          const c = tblCols[idx];
          return c.name === name && c.type === type && c.nullable === nullable && c.defaultValue === def;
        }),
      "new_table_columns_invalid"
    );
  }

  for (const expectedIdx of EXPECTED_INDEXES) {
    const found = after.indexes.find(
      (i) => i.table === expectedIdx.table && i.name === expectedIdx.name
    );
    need(
      found && found.unique === expectedIdx.unique && same(found.columns, expectedIdx.columns),
      "added_index_contract_invalid"
    );
  }
}

async function readNewTableRowCounts(conn) {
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

export async function preflightRestricted0148(options = {}) {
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

export async function applyRestricted0148(options = {}) {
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
    assertPostDdlState(afterDdl, await readNewTableRowCounts(verifier));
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
    assertPostDdlState(committedState, await readNewTableRowCounts(postCommitConn));
    const markerRows = committedState.ledger.filter(
      (r) => r.hash === MARKER_CUR.hash && String(r.created_at) === String(MARKER_CUR.created_at)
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
            "/* 0148 identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`"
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

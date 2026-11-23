import { createHash, X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, domainToASCII } from 'node:url';
import path from 'node:path';

// Import inerte: nenhum arquivo, Git, ambiente, conexão ou comando SQL é lido/executado.
// Modelo operacional 0146: sem CLI, sem descoberta de alvo, sem migrador geral e sem retry.
export const MIGRATION_TAG = "0148_central_relatorios_e_catalogo_tiss";
export const MIGRATION_TIMESTAMP = 1795218448268;
export const EXPECTED_SQL_SHA256 = "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4";
export const MAX_PREFLIGHT_AGE_MS = 300000;
export const REVIEWED_FILES = Object.freeze([
  "scripts/migrations/0148-relatorios-catalogo-restrita.mjs",
  "tests/scripts/0148-relatorios-catalogo-restrita.test.mjs",
  "docs/migrations/0148-relatorios-catalogo-restrita.md"
]);
export const EXPECTED_ARTIFACT_HASHES = Object.freeze({
  "drizzle/0144_fabrica_faturamento_safatle.sql": "8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8",
  "drizzle/0145_rpa_fila_envio_xml_portal.sql": "cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1",
  "drizzle/0146_painel_bi_personalizado.sql": "75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30",
  "drizzle/0147_ciclo_fechamento_convenios_esteira.sql": "30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8",
  "drizzle/0148_central_relatorios_e_catalogo_tiss.sql": "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4",
  "drizzle/meta/0146_snapshot.json": "5b1680148c9715694a1f5304f082acf285552cfea269836f43a7d10758d1645d",
  "drizzle/meta/0147_snapshot.json": "e3531b4542b71026d55b6ddd5e4b7c37a7f4b850834879c42aaa86ee5a2d3ba9",
  "drizzle/meta/0148_snapshot.json": "5287fd220bdacac7a5b675b5abb9a88a4e9ca10793d5308f26d91935f1cb03f1",
  "drizzle/meta/_journal.json": "ad16af94bd33e78a8e6ae5c6cbef5a66e1a68951ad8252e59d4003ebc328128c",
  "drizzle/schema.ts": "09dadc86e911a7626b6848748a47bbc7f916f74af4f4a4f33cae5b0041462be0",
  "drizzle/schema-relatorios-inteligentes.ts": "025b003b36d86ba94d3fb7c322c1ad6dca28dbd7d6ad5aa83cb3bf165398ce31",
  "drizzle/schema-catalogo-tiss.ts": "c70e3c48764b00fec6340828727271845f905460c8d96bfead2351a201922c1a"
});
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
export const EXPECTED_PHYSICAL_CONTRACT = Object.freeze({
  "statements": 18,
  "newTables": 5,
  "newTableColumns": 89,
  "alteredTables": 0,
  "addedColumns": 0,
  "primaryKeys": 5,
  "uniqueIndexes": 2,
  "secondaryIndexes": 13,
  "emptyNewTables": true
});
export const NEW_TABLES = Object.freeze(["catalogo_brasindice_simpro","relatorios_assinaturas_automaticas","relatorios_entregas_log","relatorios_inteligentes_gerados","xml_itens_auditoria_tiss"]);
export const ALTERED_TABLES = Object.freeze([]);
export const PREDECESSOR_TABLES = Object.freeze(["convenio_calendario_fechamento","convenios","fabrica_contas"]);
export const EXISTING_TABLES = Object.freeze(["convenio_calendario_fechamento","convenios","fabrica_contas"]);
export const ALL_TARGET_TABLES = Object.freeze([...NEW_TABLES, ...EXISTING_TABLES]);
export const EXPECTED_NEW_TABLES = Object.freeze({
  "catalogo_brasindice_simpro": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "fonte",
        "type": "enum('brasindice','simpro','tnumm')",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipo_item",
        "type": "enum('medicamento','material','dieta','gas','outros')",
        "notNull": true,
        "default": "'medicamento'",
        "extra": ""
      },
      {
        "name": "edicao",
        "type": "varchar(40)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo",
        "type": "varchar(64)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo_tuss",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo_ean",
        "type": "varchar(32)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo_tiss_tabela",
        "type": "varchar(8)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "descricao",
        "type": "varchar(500)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "laboratorio",
        "type": "varchar(200)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "apresentacao",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "unidade",
        "type": "varchar(40)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "fator_fracionamento",
        "type": "decimal(14,6)",
        "notNull": true,
        "default": "'1.000000'",
        "extra": ""
      },
      {
        "name": "valor_pf",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_pmc",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_pmvg",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_unitario_pf",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_unitario_pmc",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_unitario_pmvg",
        "type": "decimal(14,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "vigencia_inicio",
        "type": "date",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "vigencia_fim",
        "type": "date",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "ativo",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'sim'",
        "extra": ""
      },
      {
        "name": "origem_arquivo",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "importado_por_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "importado_por_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updated_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "idx_cat_bs_ean",
        "column": "codigo_ean",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_estab_fonte_edicao",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_estab_fonte_edicao",
        "column": "fonte",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_estab_fonte_edicao",
        "column": "edicao",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_codigo",
        "column": "fonte",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_codigo",
        "column": "codigo",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_codigo",
        "column": "vigencia_inicio",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_tuss",
        "column": "codigo_tuss",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_vigencia_ativo",
        "column": "fonte",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_vigencia_ativo",
        "column": "ativo",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_vigencia_ativo",
        "column": "vigencia_inicio",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      }
    ]
  },
  "relatorios_assinaturas_automaticas": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "user_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "nome_destinatario",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipos_relatorios_json",
        "type": "json",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "canal_entrega",
        "type": "varchar(20)",
        "notNull": true,
        "default": "'email'",
        "extra": ""
      },
      {
        "name": "frequencia",
        "type": "enum('mensal','semanal')",
        "notNull": true,
        "default": "'mensal'",
        "extra": ""
      },
      {
        "name": "dia_execucao",
        "type": "int",
        "notNull": true,
        "default": 5,
        "extra": ""
      },
      {
        "name": "hora_execucao",
        "type": "int",
        "notNull": true,
        "default": 8,
        "extra": ""
      },
      {
        "name": "ativo",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'sim'",
        "extra": ""
      },
      {
        "name": "ultima_competencia_enviada",
        "type": "varchar(30)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "ultimo_envio_em",
        "type": "timestamp",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "criado_por_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updated_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "idx_rel_assinatura_estab_ativo",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_assinatura_estab_ativo",
        "column": "ativo",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_assinatura_user",
        "column": "user_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      }
    ]
  },
  "relatorios_entregas_log": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "user_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "assinatura_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipo_relatorio",
        "type": "varchar(60)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia_referencia",
        "type": "varchar(30)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "canal",
        "type": "varchar(20)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "destino_mascarado",
        "type": "varchar(120)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "chave_idempotencia",
        "type": "varchar(128)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "external_message_id",
        "type": "varchar(128)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "status",
        "type": "enum('enviado','erro','ignorado')",
        "notNull": true,
        "default": "'enviado'",
        "extra": ""
      },
      {
        "name": "detalhe_erro",
        "type": "text",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      }
    ],
    "indexRows": [
      {
        "name": "idx_rel_entrega_estab_created",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_entrega_estab_created",
        "column": "created_at",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      },
      {
        "name": "uq_rel_entrega_idempotencia",
        "column": "chave_idempotencia",
        "seq": 1,
        "nonUnique": 0,
        "kind": "unique"
      }
    ]
  },
  "relatorios_inteligentes_gerados": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipo_relatorio",
        "type": "varchar(60)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia_referencia",
        "type": "varchar(20)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia_comparacao",
        "type": "varchar(20)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "parametros_hash",
        "type": "varchar(64)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "snapshot_json",
        "type": "json",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "feedback_json",
        "type": "json",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "gerado_por_ia",
        "type": "int",
        "notNull": true,
        "default": 1,
        "extra": ""
      },
      {
        "name": "gerado_por_user_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "canal_origem",
        "type": "varchar(30)",
        "notNull": true,
        "default": "'portal'",
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      }
    ],
    "indexRows": [
      {
        "name": "idx_rel_int_estab_hash",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_int_estab_hash",
        "column": "parametros_hash",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_int_estab_tipo_comp",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_int_estab_tipo_comp",
        "column": "tipo_relatorio",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rel_int_estab_tipo_comp",
        "column": "competencia_referencia",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      }
    ]
  },
  "xml_itens_auditoria_tiss": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "arquivo_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "sequencial_item",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "convenio_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_guia_prestador",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_guia_operadora",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo_tabela",
        "type": "varchar(8)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo_item",
        "type": "varchar(50)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "unidade_medida",
        "type": "varchar(20)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "reducao_acrescimo",
        "type": "decimal(10,4)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "hora_inicial",
        "type": "varchar(12)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "hora_final",
        "type": "varchar(12)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "via_acesso",
        "type": "varchar(8)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "tecnica_utilizada",
        "type": "varchar(8)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "carater_atendimento",
        "type": "varchar(8)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_inicio_faturamento",
        "type": "varchar(16)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_final_faturamento",
        "type": "varchar(16)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_registro_transacao",
        "type": "varchar(16)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updated_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "idx_xml_iat_arquivo",
        "column": "arquivo_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_xml_iat_convenio_guia",
        "column": "convenio_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_xml_iat_convenio_guia",
        "column": "numero_guia_prestador",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_xml_iat_estab_guia_item",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_xml_iat_estab_guia_item",
        "column": "numero_guia_prestador",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_xml_iat_estab_guia_item",
        "column": "codigo_item",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      },
      {
        "name": "uq_xml_iat_arquivo_seq",
        "column": "arquivo_id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "unique"
      },
      {
        "name": "uq_xml_iat_arquivo_seq",
        "column": "sequencial_item",
        "seq": 2,
        "nonUnique": 0,
        "kind": "unique"
      }
    ]
  }
});
export const EXPECTED_ALTERED_TABLES = Object.freeze({});
export const EXPECTED_BASELINE_TABLES = Object.freeze({
  "convenio_calendario_fechamento": {
    "strictColumnOrder": true,
    "strictIndexes": true,
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "convenio_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia",
        "type": "varchar(7)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "janela",
        "type": "int",
        "notNull": true,
        "default": 1,
        "extra": ""
      },
      {
        "name": "data_inicio_periodo",
        "type": "date",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_fechamento",
        "type": "date",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "observacao",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "atualizado_por_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updated_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "idx_conv_cal_comp",
        "column": "convenio_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_conv_cal_comp",
        "column": "competencia",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_conv_cal_estab",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      },
      {
        "name": "uq_conv_cal_fechamento",
        "column": "convenio_id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "unique"
      },
      {
        "name": "uq_conv_cal_fechamento",
        "column": "competencia",
        "seq": 2,
        "nonUnique": 0,
        "kind": "unique"
      },
      {
        "name": "uq_conv_cal_fechamento",
        "column": "janela",
        "seq": 3,
        "nonUnique": 0,
        "kind": "unique"
      }
    ]
  },
  "convenios": {
    "strictColumnOrder": false,
    "strictIndexes": false,
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "nome",
        "type": "varchar(255)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "registro_ans",
        "type": "varchar(10)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "estabelecimentoId",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "prazoRecursoGlosa",
        "type": "int",
        "notNull": false,
        "default": 30,
        "extra": ""
      },
      {
        "name": "modo_fechamento",
        "type": "enum('mes_civil','regra_fixa','calendario_mensal')",
        "notNull": true,
        "default": "'mes_civil'",
        "extra": ""
      },
      {
        "name": "periodicidade_fechamento",
        "type": "enum('mensal','quinzenal')",
        "notNull": true,
        "default": "'mensal'",
        "extra": ""
      },
      {
        "name": "dia_fechamento_1",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "dia_fechamento_2",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "sla_minimo_hospital_horas",
        "type": "int",
        "notNull": true,
        "default": 60,
        "extra": ""
      },
      {
        "name": "prazo_vencimento_guia_dias",
        "type": "int",
        "notNull": true,
        "default": 25,
        "extra": ""
      },
      {
        "name": "ativo",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'sim'",
        "extra": ""
      },
      {
        "name": "createdAt",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updatedAt",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      }
    ]
  },
  "fabrica_contas": {
    "strictColumnOrder": false,
    "strictIndexes": true,
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "hospital_estabelecimento_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "convenio_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "convenio_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_atendimento",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_conta_hospital",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_guia",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numero_lote",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "senha_autorizacao",
        "type": "varchar(64)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "nome_paciente",
        "type": "varchar(255)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipo_atendimento",
        "type": "enum('internacao','pronto_socorro','ambulatorio_sadt','hospital_dia','cirurgico')",
        "notNull": true,
        "default": "'internacao'",
        "extra": ""
      },
      {
        "name": "data_entrada",
        "type": "date",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_alta",
        "type": "date",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia_origem",
        "type": "varchar(7)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_corte_origem",
        "type": "date",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "competencia_faturamento",
        "type": "varchar(7)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "janela_fechamento",
        "type": "int",
        "notNull": false,
        "default": 1,
        "extra": ""
      },
      {
        "name": "data_corte_convenio",
        "type": "date",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "motivo_represamento_janela",
        "type": "enum('nenhum','atraso_hospital_pos_corte','atraso_hospital_sla_curto','atraso_esteira_safatle')",
        "notNull": true,
        "default": "'nenhum'",
        "extra": ""
      },
      {
        "name": "data_recebimento_safatle",
        "type": "datetime",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "setor_atual",
        "type": "enum('recepcao','faturamento','auditoria_interna','auditoria_externa','limpeza_prontuario','enviado_convenio','recursos','finalizado')",
        "notNull": true,
        "default": "'recepcao'",
        "extra": ""
      },
      {
        "name": "status_setor",
        "type": "enum('fila','em_andamento','devolvido_erro','aguardando_terceiro','concluido')",
        "notNull": true,
        "default": "'fila'",
        "extra": ""
      },
      {
        "name": "entrada_setor_atual_em",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "recepcionado_por_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "recepcionado_por_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "responsavel_atual_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "responsavel_atual_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "faturista_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "faturista_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "auditor_interno_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "auditor_interno_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "auditor_externo_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "limpeza_por_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "limpeza_por_nome",
        "type": "varchar(255)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor_faturado_inicial",
        "type": "decimal(14,2)",
        "notNull": false,
        "default": "'0.00'",
        "extra": ""
      },
      {
        "name": "valor_faturado_final",
        "type": "decimal(14,2)",
        "notNull": false,
        "default": "'0.00'",
        "extra": ""
      },
      {
        "name": "total_itens_xml",
        "type": "int",
        "notNull": false,
        "default": 0,
        "extra": ""
      },
      {
        "name": "arquivo_xml_faturamento_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "arquivo_xml_final_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "conta_convenio_resumo_id",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "status_auditoria_regras",
        "type": "enum('pendente','conforme','divergente','revisado')",
        "notNull": false,
        "default": "'pendente'",
        "extra": ""
      },
      {
        "name": "total_divergencias_regras",
        "type": "int",
        "notNull": false,
        "default": 0,
        "extra": ""
      },
      {
        "name": "score_risco_auditoria",
        "type": "int",
        "notNull": false,
        "default": 0,
        "extra": ""
      },
      {
        "name": "protocolo_envio_convenio",
        "type": "varchar(120)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "metodo_envio_convenio",
        "type": "enum('manual','rpa_portal','webservice_tiss')",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "data_envio_convenio",
        "type": "datetime",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "qtd_retrabalhos",
        "type": "int",
        "notNull": true,
        "default": 0,
        "extra": ""
      },
      {
        "name": "observacoes",
        "type": "text",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "ultimo_motivo_retorno",
        "type": "text",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "created_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": ""
      },
      {
        "name": "updated_at",
        "type": "timestamp",
        "notNull": true,
        "default": "(now())",
        "extra": "on update current_timestamp"
      }
    ],
    "indexRows": [
      {
        "name": "idx_fab_contas_atend",
        "column": "numero_atendimento",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_comp_fat",
        "column": "competencia_faturamento",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_comp_fat",
        "column": "data_corte_convenio",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_conv",
        "column": "convenio_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_guia",
        "column": "numero_guia",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_hosp",
        "column": "hospital_estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_paciente",
        "column": "nome_paciente",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_receb",
        "column": "data_recebimento_safatle",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_setor",
        "column": "setor_atual",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_fab_contas_setor",
        "column": "status_setor",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "PRIMARY",
        "column": "id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "pk"
      }
    ]
  }
});

const NO_INBOUND_FK_TABLES = Object.freeze(["catalogo_brasindice_simpro","relatorios_assinaturas_automaticas","relatorios_entregas_log","relatorios_inteligentes_gerados","xml_itens_auditoria_tiss","convenio_calendario_fechamento","fabrica_contas"]);
const CHECK_ALTERED_ROW_COUNTS = false;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const gitExec = promisify(execFile);
const legacyDigest = 'ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452';
const marker0144 = Object.freeze({ hash: '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8', created_at: 1793303472606 });
const priorTailMarkers = Object.freeze([{"hash":"cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1","created_at":1793720945369},{"hash":"75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30","created_at":1794400248375},{"hash":"30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8","created_at":1795005130058}]);
const marker = Object.freeze({ hash: EXPECTED_SQL_SHA256, created_at: MIGRATION_TIMESTAMP });
const journalChain = Object.freeze([[144,"0144_fabrica_faturamento_safatle",1793303472606],[145,"0145_rpa_fila_envio_xml_portal",1793720945369],[146,"0146_painel_bi_personalizado",1794400248375],[147,"0147_ciclo_fechamento_convenios_esteira",1795005130058],[148,"0148_central_relatorios_e_catalogo_tiss",1795218448268]]);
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
  return { reference: value.reference, host, databaseName: value.databaseName, serverProduct: value.serverProduct,
    serverVersion: value.serverVersion, certificateFingerprint: value.certificateFingerprint };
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
  const snapPrev = JSON.parse(buffers["drizzle/meta/0147_snapshot.json"].toString('utf8'));
  const snapCurr = JSON.parse(buffers["drizzle/meta/0148_snapshot.json"].toString('utf8'));
  need(snapCurr.prevId === snapPrev.id
    && NEW_TABLES.every(t => Boolean(snapCurr.tables?.[t]))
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
export async function loadRestricted0148Attestation(opts = {}) {
  try { return { ok: true, ...(await attest(opts)).publicValue }; }
  catch { return { ok: false, reason: 'local_attestation_failed' }; }
}
async function approval(options, attestation, target) {
  need(typeof options.readIssueApprovalManifest === 'function', 'approval_reader_required');
  const m = await options.readIssueApprovalManifest(Object.freeze({ issue: 34, migrationTag: MIGRATION_TAG,
    approvalRevision: attestation.gitRevision }));
  need(m && typeof m === 'object' && m.approvedBy === 'Sergio' && m.issue === 34
    && same(m.scope, [MIGRATION_TAG]) && m.approvalRevision === attestation.gitRevision
    && m.reviewRevision === attestation.gitRevision && ref(m.reviewReference)
    && m.gitRevision === attestation.gitRevision && m.exactSql === attestation.exactSql
    && same(m.fileSha256, attestation.fileSha256) && same(m.canonicalTarget, target), 'approval_scope_invalid');
  need(same(m.physicalContract, EXPECTED_PHYSICAL_CONTRACT), 'physical_scope_invalid');
  const a = m.authorization, r = m.reservation, b = m.backupExceptionOrProof, w = m.window, now = Date.now();
  need(a && ref(a.reference) && ref(a.operator) && a.operation === 'applyRestricted0148' && a.only0148 === true
    && r && ref(r.reference) && r.issue === 34 && r.status === 'MIGRAÇÃO RESERVADA' && r.exclusive === true
    && r.migrationTag === MIGRATION_TAG && r.revision === attestation.gitRevision && r.operator === a.operator, 'reservation_or_authorization_invalid');
  need(b && b.migrationTag === MIGRATION_TAG && b.approvedBy === 'Sergio' && b.confirmed === true
    && ref(b.confirmationReference) && ref(b.riskReference)
    && ((b.kind === 'proof' && b.durable === true && b.restorationVerified === true
      && ref(b.proofReference) && ref(b.restorationReference) && ref(b.recoveryOwner) && ref(b.retentionReference))
      || (b.kind === 'exception' && b.exceptionAuthorized === true && same(b.waivedRequirements, ['backup', 'recovery', 'homologation']))), 'backup_or_specific_exception_required');
  need(w && Number.isSafeInteger(w.issuedAt) && Number.isSafeInteger(w.expiresAt) && w.issuedAt <= now
    && now < w.expiresAt && w.expiresAt > w.issuedAt && w.expiresAt - w.issuedAt <= MAX_PREFLIGHT_AGE_MS, 'window_invalid');
  return copy(m);
}
const placeholders = ALL_TARGET_TABLES.map(() => '?').join(', ');
const catalogQueries = Object.freeze({
  tables: `/* 0148 tables */ SELECT \`TABLE_NAME\`, \`TABLE_TYPE\` FROM \`information_schema\`.\`tables\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\``,
  columns: `/* 0148 columns */ SELECT \`TABLE_NAME\`, \`ORDINAL_POSITION\`, \`COLUMN_NAME\`, \`COLUMN_TYPE\`, \`IS_NULLABLE\`, \`COLUMN_DEFAULT\`, \`EXTRA\` FROM \`information_schema\`.\`columns\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`ORDINAL_POSITION\``,
  indexes: `/* 0148 indexes */ SELECT \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\`, \`COLUMN_NAME\`, \`NON_UNIQUE\`, \`SUB_PART\`, \`INDEX_TYPE\` FROM \`information_schema\`.\`statistics\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\``,
  foreignKeys: `/* 0148 foreign keys */ SELECT \`TABLE_NAME\`, \`REFERENCED_TABLE_NAME\`, \`CONSTRAINT_NAME\` FROM \`information_schema\`.\`referential_constraints\` WHERE \`constraint_schema\` = DATABASE() AND (\`table_name\` IN (${placeholders}) OR \`referenced_table_name\` IN (${placeholders})) ORDER BY \`TABLE_NAME\`, \`CONSTRAINT_NAME\``,
});
const layoutSql = '/* 0148 ledger layout */ SELECT `COLUMN_NAME`, `ORDINAL_POSITION`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT`, `EXTRA` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = \'__drizzle_migrations\' ORDER BY `ORDINAL_POSITION`';
const ledgerSql = '/* 0148 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`';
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
export function assert0148LedgerBaseline(ledger) {
  need(Array.isArray(ledger) && ledger.length === 108, 'baseline_count_invalid');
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
export function assert0148CommittedLedger(baseline, observed) {
  assert0148LedgerBaseline(baseline); ledgerRowsValid(observed);
  const added = exactMarker(observed, marker);
  need(observed.length === 109 && same(observed.filter(r => r !== added), baseline)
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
    } else {
      const pkRows = idxs.filter(r => r.INDEX_NAME === 'PRIMARY');
      need(pkRows.length === 1 && validateIndexRow(pkRows[0], t, { name: 'PRIMARY', column: 'id', seq: 1, nonUnique: 0 })
        && baseSpec.indexRows.every(ir => idxs.some(r => validateIndexRow(r, t, ir)))
        && idxs.every(r => typeof r.INDEX_NAME === 'string' && r.INDEX_NAME.length > 0
          && Number.isSafeInteger(Number(r.SEQ_IN_INDEX)) && Number(r.SEQ_IN_INDEX) >= 1
          && colByName.has(r.COLUMN_NAME) && r.SUB_PART === null
          && [0, 1, '0', '1'].includes(r.NON_UNIQUE) && norm(r.INDEX_TYPE) === 'btree'), 'baseline_indexes_invalid');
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
export async function preflightRestricted0148(options = {}) {
  let registry;
  try {
    need(typeof options.createConnection === 'function', 'connection_factory_required');
    const root = options.root ?? projectRoot;
    const target = targetOf(options.canonicalTarget), attested = await attest({ root });
    const manifest = await approval(options, attested.publicValue, target), issuedAt = Date.now();
    registry = connections(options.createConnection, target);
    const a = await registry.open(), b = await registry.open();
    const baseline = await inspect(a, registry, false), other = await inspect(b, registry, false);
    assert0148LedgerBaseline(baseline.ledger); assert0148LedgerBaseline(other.ledger);
    need(same(baseline, other), 'independent_baselines_changed');
    await registry.cleanup();
    need(Date.now() >= issuedAt && Date.now() - issuedAt < MAX_PREFLIGHT_AGE_MS, 'preflight_expired');
    need(same(manifest, await approval(options, attested.publicValue, target)), 'approval_changed');
    need(same(attested.publicValue, (await attest({ root })).publicValue), 'attestation_changed');
    const token = Object.freeze({ ...report(true, 'preflight', 'ready'), issuedAt });
    preflights.set(token, { options: { ...options, canonicalTarget: copy(options.canonicalTarget) }, root, target, attested, manifest,
      issuedAt, registry, baseline });
    return token;
  } catch { return report(false, 'preflight', 'preflight_controls_failed'); }
  finally { await registry?.cleanup(); }
}
export async function applyRestricted0148(options = {}) {
  const state = options.preflight && preflights.get(options.preflight);
  if (!state) return report(false, 'apply', 'issued_single_use_preflight_required');
  preflights.delete(options.preflight);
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
    if (committed) assert0148CommittedLedger(state.baseline.ledger, observed.ledger);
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
    assert0148CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    await control(); await registry.identity(writer);
    assert0148CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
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
  const options = { ...copy(connectionOptions), host, multipleStatements: false,
    supportBigNumbers: true, bigNumberStrings: false,
    ssl: { ...copy(connectionOptions.ssl), rejectUnauthorized: true, verifyIdentity: true } };
  return { async createConnection() {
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
          const [values] = await raw.query('/* 0148 adapter identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`');
          need(values?.length === 1, 'identity_invalid'); const r = values[0];
          return { tlsVerified: true, tls, host, certificateFingerprint: fingerprint, databaseName: r.database_name,
            serverVersion: r.server_version, serverProduct: /tidb/i.test(r.server_version) ? 'tidb' : 'other', connectionId: r.connection_id };
        },
        async query(sql, params = []) { peer(); const [values] = await raw.query(sql, params); return { rows: values }; },
        async execute(sql, params = []) { peer(); const [value] = await raw.query(sql, params); return { affectedRows: value?.affectedRows }; },
        async beginTransaction() { peer(); await raw.query('BEGIN PESSIMISTIC'); },
        async commit() { peer(); await raw.commit(); },
        async rollback() { peer(); await raw.rollback(); },
        async close() { await raw.end(); },
      };
    } catch { try { await raw?.end?.(); } catch {} throw new Error('injected_mysql2_connection_failed'); }
  } };
}

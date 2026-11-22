import { createHash, X509Certificate } from 'node:crypto';
import { checkServerIdentity } from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, domainToASCII } from 'node:url';
import path from 'node:path';

// Import inerte: nenhum arquivo, Git, ambiente, conexão ou comando SQL é lido/executado.
// Modelo operacional 0146: sem CLI, sem descoberta de alvo, sem migrador geral e sem retry.
export const MIGRATION_TAG = "0149_tabelas_convenios_uf_recurso_glosa";
export const MIGRATION_TIMESTAMP = 1795218755190;
export const EXPECTED_SQL_SHA256 = "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23";
export const MAX_PREFLIGHT_AGE_MS = 300000;
export const REVIEWED_FILES = Object.freeze([
  "scripts/migrations/0149-tabelas-convenios-restrita.mjs",
  "tests/scripts/0149-tabelas-convenios-restrita.test.mjs",
  "docs/migrations/0149-tabelas-convenios-uf-recurso-glosa.md"
]);
export const EXPECTED_ARTIFACT_HASHES = Object.freeze({
  "drizzle/0144_fabrica_faturamento_safatle.sql": "8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8",
  "drizzle/0145_rpa_fila_envio_xml_portal.sql": "cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1",
  "drizzle/0146_painel_bi_personalizado.sql": "75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30",
  "drizzle/0147_ciclo_fechamento_convenios_esteira.sql": "30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8",
  "drizzle/0148_central_relatorios_e_catalogo_tiss.sql": "fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4",
  "drizzle/0149_tabelas_convenios_uf_recurso_glosa.sql": "29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23",
  "drizzle/meta/0147_snapshot.json": "e3531b4542b71026d55b6ddd5e4b7c37a7f4b850834879c42aaa86ee5a2d3ba9",
  "drizzle/meta/0148_snapshot.json": "5287fd220bdacac7a5b675b5abb9a88a4e9ca10793d5308f26d91935f1cb03f1",
  "drizzle/meta/0149_snapshot.json": "d969f3bf9786754271ade307bb52368affa0b78405d9c734e650c3cf502ce8ce",
  "drizzle/meta/_journal.json": "eba8fa9a46567b422dccf60add11d2ed9a351d5e464c735273234b5d13a544bf",
  "drizzle/schema.ts": "24e415444525a54157c71267650eba2341def8a0cd2b9455f76d68877acdf578",
  "drizzle/schema-catalogo-tiss.ts": "a67fc24e36485ddddd3dc4c005a08187bce49934e12d478c521db80aad1ecba7"
});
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
export const EXPECTED_PHYSICAL_CONTRACT = Object.freeze({
  "statements": 15,
  "newTables": 2,
  "newTableColumns": 35,
  "alteredTables": 4,
  "addedColumns": 10,
  "primaryKeys": 2,
  "uniqueIndexes": 2,
  "secondaryIndexes": 3,
  "emptyNewTables": true
});
export const NEW_TABLES = Object.freeze(["contrato_regras_auditoria","recursos_glosa_conciliacao_justificativas"]);
export const ALTERED_TABLES = Object.freeze(["catalogo_brasindice_simpro","convenios","estabelecimentos","tabelasPreco"]);
export const PREDECESSOR_TABLES = Object.freeze([]);
export const EXISTING_TABLES = Object.freeze(["catalogo_brasindice_simpro","convenios","estabelecimentos","tabelasPreco"]);
export const ALL_TARGET_TABLES = Object.freeze([...NEW_TABLES, ...EXISTING_TABLES]);
export const EXPECTED_NEW_TABLES = Object.freeze({
  "contrato_regras_auditoria": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "contrato_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "estabelecimento_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "convenio_id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "mat_med_base_preco",
        "type": "enum('pf','pmc','pmvg','auto')",
        "notNull": true,
        "default": "'pf'",
        "extra": ""
      },
      {
        "name": "brasindice_margem_deflator",
        "type": "decimal(7,2)",
        "notNull": true,
        "default": "'0.00'",
        "extra": ""
      },
      {
        "name": "simpro_margem_deflator",
        "type": "decimal(7,2)",
        "notNull": true,
        "default": "'0.00'",
        "extra": ""
      },
      {
        "name": "tnumm_margem_deflator",
        "type": "decimal(7,2)",
        "notNull": true,
        "default": "'0.00'",
        "extra": ""
      },
      {
        "name": "priorizar_tabela_fixa_sobre_catalogo",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'sim'",
        "extra": ""
      },
      {
        "name": "prazo_envio_dias",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "alerta_preventivo_percentual",
        "type": "int",
        "notNull": true,
        "default": 80,
        "extra": ""
      },
      {
        "name": "permite_acrescimo_urgencia",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'nao'",
        "extra": ""
      },
      {
        "name": "percentual_acrescimo_urgencia",
        "type": "decimal(6,2)",
        "notNull": true,
        "default": "'30.00'",
        "extra": ""
      },
      {
        "name": "hora_inicio_noturno",
        "type": "varchar(5)",
        "notNull": true,
        "default": "'22:00'",
        "extra": ""
      },
      {
        "name": "hora_fim_noturno",
        "type": "varchar(5)",
        "notNull": true,
        "default": "'07:00'",
        "extra": ""
      },
      {
        "name": "horario_especial_fds",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'sim'",
        "extra": ""
      },
      {
        "name": "aplica_acrescimo_em",
        "type": "enum('todos_procedimentos','honorarios_e_sadt','consultas_ps')",
        "notNull": true,
        "default": "'honorarios_e_sadt'",
        "extra": ""
      },
      {
        "name": "origem_configuracao",
        "type": "enum('manual','inferido_pdf','padrao_sistema')",
        "notNull": true,
        "default": "'padrao_sistema'",
        "extra": ""
      },
      {
        "name": "observacoes_regra",
        "type": "varchar(1000)",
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
        "name": "atualizado_por_nome",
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
        "name": "idx_cra_estab_convenio",
        "column": "estabelecimento_id",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cra_estab_convenio",
        "column": "convenio_id",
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
        "name": "uq_cra_contrato_id",
        "column": "contrato_id",
        "seq": 1,
        "nonUnique": 0,
        "kind": "unique"
      }
    ]
  },
  "recursos_glosa_conciliacao_justificativas": {
    "columns": [
      {
        "name": "id",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": "auto_increment"
      },
      {
        "name": "estabelecimentoId",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "conciliacaoId",
        "type": "int",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "numeroGuia",
        "type": "varchar(50)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigoProcedimento",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "justificativa",
        "type": "text",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "valorRecurso",
        "type": "decimal(12,2)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "classificacaoGlosa",
        "type": "varchar(30)",
        "notNull": true,
        "default": "'recursar'",
        "extra": ""
      },
      {
        "name": "origemSugestao",
        "type": "varchar(30)",
        "notNull": true,
        "default": "'manual'",
        "extra": ""
      },
      {
        "name": "atualizadoPorId",
        "type": "int",
        "notNull": false,
        "default": null,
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
        "name": "idx_rg_conc_guia",
        "column": "estabelecimentoId",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_rg_conc_guia",
        "column": "numeroGuia",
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
        "name": "uq_rg_conc_id",
        "column": "estabelecimentoId",
        "seq": 1,
        "nonUnique": 0,
        "kind": "unique"
      },
      {
        "name": "uq_rg_conc_id",
        "column": "conciliacaoId",
        "seq": 2,
        "nonUnique": 0,
        "kind": "unique"
      }
    ]
  }
});
export const EXPECTED_ALTERED_TABLES = Object.freeze({
  "catalogo_brasindice_simpro": {
    "addedColumns": [
      {
        "name": "uf",
        "type": "varchar(2)",
        "notNull": true,
        "default": "'BR'",
        "extra": ""
      },
      {
        "name": "aliquota_icms",
        "type": "decimal(5,2)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "restrito_hospitalar",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'nao'",
        "extra": ""
      },
      {
        "name": "generico",
        "type": "enum('sim','nao')",
        "notNull": true,
        "default": "'nao'",
        "extra": ""
      },
      {
        "name": "registro_anvisa",
        "type": "varchar(32)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "lista_pis_cofins",
        "type": "varchar(16)",
        "notNull": false,
        "default": null,
        "extra": ""
      }
    ],
    "addedIndexRows": [
      {
        "name": "idx_cat_bs_fonte_uf_codigo",
        "column": "fonte",
        "seq": 1,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_uf_codigo",
        "column": "uf",
        "seq": 2,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_uf_codigo",
        "column": "codigo",
        "seq": 3,
        "nonUnique": 1,
        "kind": "secondary"
      },
      {
        "name": "idx_cat_bs_fonte_uf_codigo",
        "column": "vigencia_inicio",
        "seq": 4,
        "nonUnique": 1,
        "kind": "secondary"
      }
    ]
  },
  "convenios": {
    "addedColumns": [
      {
        "name": "tipo_tabela_mat_med",
        "type": "enum('tabela_propria','brasindice_simpro','hibrida','somente_brasindice','somente_simpro')",
        "notNull": true,
        "default": "'hibrida'",
        "extra": ""
      },
      {
        "name": "categoria_hospital_padrao",
        "type": "varchar(20)",
        "notNull": false,
        "default": null,
        "extra": ""
      }
    ],
    "addedIndexRows": []
  },
  "estabelecimentos": {
    "addedColumns": [
      {
        "name": "uf",
        "type": "varchar(2)",
        "notNull": false,
        "default": "'GO'",
        "extra": ""
      }
    ],
    "addedIndexRows": []
  },
  "tabelasPreco": {
    "addedColumns": [
      {
        "name": "codigoAlternativo",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      }
    ],
    "addedIndexRows": []
  }
});
export const EXPECTED_BASELINE_TABLES = Object.freeze({
  "catalogo_brasindice_simpro": {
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
  "estabelecimentos": {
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
        "name": "cnpj",
        "type": "varchar(20)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "cnes",
        "type": "varchar(7)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "endereco",
        "type": "text",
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
  "tabelasPreco": {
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
        "name": "convenioId",
        "type": "int",
        "notNull": true,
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
        "name": "tipo",
        "type": "enum('diarias','mat_med','taxas','procedimentos')",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "procedimentoFonte",
        "type": "varchar(32)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "porte",
        "type": "varchar(100)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "numeroAuxiliares",
        "type": "int",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "tipoBeneficiario",
        "type": "varchar(150)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "valorPorteAnestesico",
        "type": "decimal(12,2)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "codigo",
        "type": "varchar(50)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "nome",
        "type": "text",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "valor",
        "type": "decimal(12,2)",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "vigenciaInicio",
        "type": "timestamp",
        "notNull": true,
        "default": null,
        "extra": ""
      },
      {
        "name": "unidade",
        "type": "varchar(50)",
        "notNull": false,
        "default": null,
        "extra": ""
      },
      {
        "name": "observacao",
        "type": "text",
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
  }
});

const NO_INBOUND_FK_TABLES = Object.freeze(["contrato_regras_auditoria","recursos_glosa_conciliacao_justificativas","catalogo_brasindice_simpro"]);
const CHECK_ALTERED_ROW_COUNTS = false;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const gitExec = promisify(execFile);
const legacyDigest = 'ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452';
const marker0144 = Object.freeze({ hash: '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8', created_at: 1793303472606 });
const priorTailMarkers = Object.freeze([{"hash":"cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1","created_at":1793720945369},{"hash":"75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30","created_at":1794400248375},{"hash":"30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8","created_at":1795005130058},{"hash":"fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4","created_at":1795218448268}]);
const marker = Object.freeze({ hash: EXPECTED_SQL_SHA256, created_at: MIGRATION_TIMESTAMP });
const journalChain = Object.freeze([[144,"0144_fabrica_faturamento_safatle",1793303472606],[145,"0145_rpa_fila_envio_xml_portal",1793720945369],[146,"0146_painel_bi_personalizado",1794400248375],[147,"0147_ciclo_fechamento_convenios_esteira",1795005130058],[148,"0148_central_relatorios_e_catalogo_tiss",1795218448268],[149,"0149_tabelas_convenios_uf_recurso_glosa",1795218755190]]);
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
  const snapPrev = JSON.parse(buffers["drizzle/meta/0148_snapshot.json"].toString('utf8'));
  const snapCurr = JSON.parse(buffers["drizzle/meta/0149_snapshot.json"].toString('utf8'));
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
export async function loadRestricted0149Attestation(opts = {}) {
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
  need(a && ref(a.reference) && ref(a.operator) && a.operation === 'applyRestricted0149' && a.only0149 === true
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
  tables: `/* 0149 tables */ SELECT \`TABLE_NAME\`, \`TABLE_TYPE\` FROM \`information_schema\`.\`tables\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\``,
  columns: `/* 0149 columns */ SELECT \`TABLE_NAME\`, \`ORDINAL_POSITION\`, \`COLUMN_NAME\`, \`COLUMN_TYPE\`, \`IS_NULLABLE\`, \`COLUMN_DEFAULT\`, \`EXTRA\` FROM \`information_schema\`.\`columns\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`ORDINAL_POSITION\``,
  indexes: `/* 0149 indexes */ SELECT \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\`, \`COLUMN_NAME\`, \`NON_UNIQUE\`, \`SUB_PART\`, \`INDEX_TYPE\` FROM \`information_schema\`.\`statistics\` WHERE \`table_schema\` = DATABASE() AND \`table_name\` IN (${placeholders}) ORDER BY \`TABLE_NAME\`, \`INDEX_NAME\`, \`SEQ_IN_INDEX\``,
  foreignKeys: `/* 0149 foreign keys */ SELECT \`TABLE_NAME\`, \`REFERENCED_TABLE_NAME\`, \`CONSTRAINT_NAME\` FROM \`information_schema\`.\`referential_constraints\` WHERE \`constraint_schema\` = DATABASE() AND (\`table_name\` IN (${placeholders}) OR \`referenced_table_name\` IN (${placeholders})) ORDER BY \`TABLE_NAME\`, \`CONSTRAINT_NAME\``,
});
const layoutSql = '/* 0149 ledger layout */ SELECT `COLUMN_NAME`, `ORDINAL_POSITION`, `COLUMN_TYPE`, `IS_NULLABLE`, `COLUMN_DEFAULT`, `EXTRA` FROM `information_schema`.`columns` WHERE `table_schema` = DATABASE() AND `table_name` = \'__drizzle_migrations\' ORDER BY `ORDINAL_POSITION`';
const ledgerSql = '/* 0149 ledger */ SELECT `id`, `hash`, `created_at` FROM `__drizzle_migrations` ORDER BY `id`';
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
export function assert0149LedgerBaseline(ledger) {
  need(Array.isArray(ledger) && ledger.length === 109, 'baseline_count_invalid');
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
export function assert0149CommittedLedger(baseline, observed) {
  assert0149LedgerBaseline(baseline); ledgerRowsValid(observed);
  const added = exactMarker(observed, marker);
  need(observed.length === 110 && same(observed.filter(r => r !== added), baseline)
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
export async function preflightRestricted0149(options = {}) {
  let registry;
  try {
    need(typeof options.createConnection === 'function', 'connection_factory_required');
    const root = options.root ?? projectRoot;
    const target = targetOf(options.canonicalTarget), attested = await attest({ root });
    const manifest = await approval(options, attested.publicValue, target), issuedAt = Date.now();
    registry = connections(options.createConnection, target);
    const a = await registry.open(), b = await registry.open();
    const baseline = await inspect(a, registry, false), other = await inspect(b, registry, false);
    assert0149LedgerBaseline(baseline.ledger); assert0149LedgerBaseline(other.ledger);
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
export async function applyRestricted0149(options = {}) {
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
    if (committed) assert0149CommittedLedger(state.baseline.ledger, observed.ledger);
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
    assert0149CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
    await control(); await registry.identity(writer);
    assert0149CommittedLedger(state.baseline.ledger, rows(await writer.query(`${ledgerSql} FOR UPDATE`, [])));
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
          const [values] = await raw.query('/* 0149 adapter identity */ SELECT DATABASE() AS `database_name`, VERSION() AS `server_version`, CONNECTION_ID() AS `connection_id`');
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

import {
  date,
  decimal,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const tipoItemTabelaArquiteturaValues = [
  "procedimentos",
  "diarias",
  "taxas",
  "mat_med",
] as const;
export type TipoItemTabelaArquitetura = (typeof tipoItemTabelaArquiteturaValues)[number];

export const fonteEdicaoTabelaValues = [
  "cbhpm",
  "amb",
  "tuss",
  "tabela_propria",
] as const;
export type FonteEdicaoTabela = (typeof fonteEdicaoTabelaValues)[number];

export const acomodacaoPadraoPlanoValues = [
  "enfermaria",
  "apartamento",
  "uti",
  "ambulatorial",
  "outros",
] as const;
export type AcomodacaoPadraoPlano = (typeof acomodacaoPadraoPlanoValues)[number];

export const escopoExcecaoPrecoValues = [
  "item",
  "grupo_especialidade",
  "tipo_atendimento",
] as const;
export type EscopoExcecaoPreco = (typeof escopoExcecaoPrecoValues)[number];

export const tipoAtendimentoExcecaoValues = [
  "internacao",
  "ps",
  "ambulatorial",
  "sadt",
] as const;
export type TipoAtendimentoExcecao = (typeof tipoAtendimentoExcecaoValues)[number];

export const modoCalculoExcecaoValues = [
  "valor_fixo",
  "percentual_ajuste",
  "nao_coberto",
] as const;
export type ModoCalculoExcecao = (typeof modoCalculoExcecaoValues)[number];

/**
 * Camada 2 do Convênio (estilo Tasy CONVENIO_ESTABELECIMENTO):
 * configuração operacional e contratual isolada por estabelecimento (hospital/cliente).
 * A tabela `convenios` atua como cadastro mestre único da operadora.
 */
export const convenioEstabelecimentoConfig = mysqlTable(
  "convenio_estabelecimento_config",
  {
    id: int("id").autoincrement().primaryKey(),
    convenioId: int("convenio_id").notNull(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    codigoInterno: varchar("codigo_interno", { length: 50 }),
    modoFechamento: mysqlEnum("modo_fechamento", [
      "mes_civil",
      "regra_fixa",
      "calendario_mensal",
    ])
      .default("mes_civil")
      .notNull(),
    periodicidadeFechamento: mysqlEnum("periodicidade_fechamento", [
      "mensal",
      "quinzenal",
    ])
      .default("mensal")
      .notNull(),
    diaFechamento1: int("dia_fechamento_1"),
    diaFechamento2: int("dia_fechamento_2"),
    slaMinimoHospitalHoras: int("sla_minimo_hospital_horas").default(60).notNull(),
    prazoVencimentoGuiaDias: int("prazo_vencimento_guia_dias").default(25).notNull(),
    prazoRecursoGlosa: int("prazo_recurso_glosa").default(30).notNull(),
    tipoTabelaMatMed: mysqlEnum("tipo_tabela_mat_med", [
      "tabela_propria",
      "brasindice_simpro",
      "hibrida",
      "somente_brasindice",
      "somente_simpro",
    ])
      .default("hibrida")
      .notNull(),
    categoriaHospitalPadrao: varchar("categoria_hospital_padrao", { length: 20 }),
    observacoes: text("observacoes"),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqConvenioEstab: uniqueIndex("uq_conv_estab_cfg").on(
      table.convenioId,
      table.estabelecimentoId
    ),
    estabAtivoIdx: index("idx_conv_estab_cfg_estab_ativo").on(
      table.estabelecimentoId,
      table.ativo
    ),
  })
);

export type ConvenioEstabelecimentoConfig = typeof convenioEstabelecimentoConfig.$inferSelect;
export type InsertConvenioEstabelecimentoConfig = typeof convenioEstabelecimentoConfig.$inferInsert;

/**
 * Planos / Categorias do Convênio por Estabelecimento (estilo Tasy CONVENIO_PLANO / Categoria).
 */
export const convenioPlanos = mysqlTable(
  "convenio_planos",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    convenioId: int("convenio_id").notNull(),
    codigo: varchar("codigo", { length: 50 }),
    subplano: varchar("subplano", { length: 120 }),
    categoria: varchar("categoria", { length: 80 }),
    nome: varchar("nome", { length: 120 }).notNull(),
    acomodacaoPadrao: mysqlEnum("acomodacao_padrao", acomodacaoPadraoPlanoValues)
      .default("enfermaria")
      .notNull(),
    fatorHonorarios: decimal("fator_honorarios", { precision: 6, scale: 4 })
      .default("1.0000")
      .notNull(),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqPlanoNome: uniqueIndex("uq_conv_plano_estab_conv_nome").on(
      table.estabelecimentoId,
      table.convenioId,
      table.nome
    ),
    estabConvIdx: index("idx_conv_plano_estab_conv").on(
      table.estabelecimentoId,
      table.convenioId,
      table.ativo
    ),
  })
);

export type ConvenioPlano = typeof convenioPlanos.$inferSelect;
export type InsertConvenioPlano = typeof convenioPlanos.$inferInsert;

/**
 * Catálogo Independente de Edições de Tabelas de Preço (reutilizável entre convênios).
 * estabelecimentoId = NULL => catálogo global Safatle; preenchido => tabela própria do hospital.
 */
export const edicoesTabelaPreco = mysqlTable(
  "edicoes_tabela_preco",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id"),
    nome: varchar("nome", { length: 160 }).notNull(),
    tipo: mysqlEnum("tipo", tipoItemTabelaArquiteturaValues).notNull(),
    fonte: mysqlEnum("fonte", fonteEdicaoTabelaValues)
      .default("tabela_propria")
      .notNull(),
    versao: varchar("versao", { length: 40 }),
    vigenciaInicio: date("vigencia_inicio", { mode: "string" }).notNull(),
    descricao: varchar("descricao", { length: 500 }),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    estabTipoAtivoIdx: index("idx_edicao_tab_estab_tipo_ativo").on(
      table.estabelecimentoId,
      table.tipo,
      table.ativo
    ),
    nomeIdx: index("idx_edicao_tab_nome").on(table.nome),
  })
);

export type EdicaoTabelaPreco = typeof edicoesTabelaPreco.$inferSelect;
export type InsertEdicaoTabelaPreco = typeof edicoesTabelaPreco.$inferInsert;

/**
 * Itens de cada Edição de Tabela de Preço reutilizável.
 */
export const edicoesTabelaPrecoItens = mysqlTable(
  "edicoes_tabela_preco_itens",
  {
    id: int("id").autoincrement().primaryKey(),
    edicaoTabelaId: int("edicao_tabela_id").notNull(),
    codigo: varchar("codigo", { length: 50 }).notNull(),
    codigoAlternativo: varchar("codigo_alternativo", { length: 50 }),
    nome: varchar("nome", { length: 500 }).notNull(),
    grupoEspecialidade: varchar("grupo_especialidade", { length: 120 }),
    porte: varchar("porte", { length: 40 }),
    numeroAuxiliares: int("numero_auxiliares"),
    uco: decimal("uco", { precision: 12, scale: 4 }),
    filmeM2: decimal("filme_m2", { precision: 10, scale: 4 }),
    valorPorteAnestesico: decimal("valor_porte_anestesico", { precision: 12, scale: 2 }),
    valorBase: decimal("valor_base", { precision: 12, scale: 2 }).notNull(),
    unidade: varchar("unidade", { length: 40 }),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    edicaoCodigoIdx: index("idx_edicao_item_edicao_codigo").on(
      table.edicaoTabelaId,
      table.codigo
    ),
    edicaoAltIdx: index("idx_edicao_item_edicao_alt").on(
      table.edicaoTabelaId,
      table.codigoAlternativo
    ),
    edicaoGrupoIdx: index("idx_edicao_item_edicao_grupo").on(
      table.edicaoTabelaId,
      table.grupoEspecialidade
    ),
  })
);

export type EdicaoTabelaPrecoItem = typeof edicoesTabelaPrecoItens.$inferSelect;
export type InsertEdicaoTabelaPrecoItem = typeof edicoesTabelaPrecoItens.$inferInsert;

/**
 * Vínculo de Edição de Tabela de Preço a um Convênio/Estabelecimento (e opcionalmente Plano/Contrato).
 */
export const convenioTabelasVinculo = mysqlTable(
  "convenio_tabelas_vinculo",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    convenioId: int("convenio_id").notNull(),
    planoId: int("plano_id"),
    contratoId: int("contrato_id"),
    edicaoTabelaId: int("edicao_tabela_id").notNull(),
    tipoItem: mysqlEnum("tipo_item", tipoItemTabelaArquiteturaValues).notNull(),
    fatorCh: decimal("fator_ch", { precision: 10, scale: 4 }),
    fatorUco: decimal("fator_uco", { precision: 10, scale: 4 }),
    valorFilme: decimal("valor_filme", { precision: 10, scale: 4 }),
    percentualAjuste: decimal("percentual_ajuste", { precision: 7, scale: 2 })
      .default("0.00")
      .notNull(),
    vigenciaInicio: date("vigencia_inicio", { mode: "string" }).notNull(),
    prioridade: int("prioridade").default(10).notNull(),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    observacoes: varchar("observacoes", { length: 500 }),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    estabConvTipoIdx: index("idx_conv_tab_vinc_estab_conv_tipo").on(
      table.estabelecimentoId,
      table.convenioId,
      table.tipoItem,
      table.ativo
    ),
    edicaoIdx: index("idx_conv_tab_vinc_edicao").on(table.edicaoTabelaId),
  })
);

export type ConvenioTabelaVinculo = typeof convenioTabelasVinculo.$inferSelect;
export type InsertConvenioTabelaVinculo = typeof convenioTabelasVinculo.$inferInsert;

/**
 * Exceções pontuais de preço (item a item) ou ajustes em bloco (grupo/especialidade ou tipo de atendimento).
 */
export const convenioExcecoesPreco = mysqlTable(
  "convenio_excecoes_preco",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    convenioId: int("convenio_id").notNull(),
    planoId: int("plano_id"),
    escopo: mysqlEnum("escopo", escopoExcecaoPrecoValues).default("item").notNull(),
    tipoItem: mysqlEnum("tipo_item", tipoItemTabelaArquiteturaValues).notNull(),
    codigoItem: varchar("codigo_item", { length: 50 }),
    grupoEspecialidade: varchar("grupo_especialidade", { length: 120 }),
    tipoAtendimento: mysqlEnum("tipo_atendimento", tipoAtendimentoExcecaoValues),
    modoCalculo: mysqlEnum("modo_calculo", modoCalculoExcecaoValues)
      .default("valor_fixo")
      .notNull(),
    valorFixo: decimal("valor_fixo", { precision: 12, scale: 2 }),
    percentualAjuste: decimal("percentual_ajuste", { precision: 7, scale: 2 }),
    vigenciaInicio: date("vigencia_inicio", { mode: "string" }).notNull(),
    motivo: varchar("motivo", { length: 500 }),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    estabConvEscopoIdx: index("idx_conv_exc_estab_conv_escopo").on(
      table.estabelecimentoId,
      table.convenioId,
      table.escopo,
      table.ativo
    ),
    codigoIdx: index("idx_conv_exc_codigo").on(table.codigoItem),
  })
);

export type ConvenioExcecaoPreco = typeof convenioExcecoesPreco.$inferSelect;
export type InsertConvenioExcecaoPreco = typeof convenioExcecoesPreco.$inferInsert;

/**
 * Vínculo seletivo de Regras da Biblioteca (`regrasNegocio`) a um Convênio/Estabelecimento,
 * com suporte a ativar/desativar e sobrescrever ação/prioridade localmente.
 */
export const convenioRegrasVinculo = mysqlTable(
  "convenio_regras_vinculo",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    convenioId: int("convenio_id").notNull(),
    planoId: int("plano_id"),
    regraNegocioId: int("regra_negocio_id").notNull(),
    ativoNoConvenio: mysqlEnum("ativo_no_convenio", ["sim", "nao"])
      .default("sim")
      .notNull(),
    overrideAcao: mysqlEnum("override_acao", [
      "alerta",
      "bloquear",
      "sugerir_adicao",
      "sugerir_remocao",
    ]),
    overridePrioridade: int("override_prioridade"),
    overrideObservacao: varchar("override_observacao", { length: 500 }),
    vigenciaInicio: date("vigencia_inicio", { mode: "string" }),
    atualizadoPorId: int("atualizado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqEstabConvRegra: uniqueIndex("uq_conv_regra_vinc_estab_conv_regra").on(
      table.estabelecimentoId,
      table.convenioId,
      table.regraNegocioId
    ),
    estabConvIdx: index("idx_conv_regra_vinc_estab_conv").on(
      table.estabelecimentoId,
      table.convenioId,
      table.ativoNoConvenio
    ),
  })
);

export type ConvenioRegraVinculo = typeof convenioRegrasVinculo.$inferSelect;
export type InsertConvenioRegraVinculo = typeof convenioRegrasVinculo.$inferInsert;

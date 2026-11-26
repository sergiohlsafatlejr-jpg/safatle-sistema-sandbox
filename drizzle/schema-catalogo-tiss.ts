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

export const catalogoFonteEnum = ["brasindice", "simpro", "tnumm"] as const;
export type CatalogoFonte = (typeof catalogoFonteEnum)[number];

export const catalogoTipoItemEnum = [
  "medicamento",
  "material",
  "dieta",
  "gas",
  "outros",
] as const;
export type CatalogoTipoItem = (typeof catalogoTipoItemEnum)[number];

/**
 * Catálogo versionado de materiais, medicamentos e taxas (Brasíndice, Simpro, TNUMM)
 * com vigência temporal, UF/ICMS estadual e suporte a override por hospital (`estabelecimentoId`) ou global (`NULL`).
 */
export const catalogoBrasindiceSimpro = mysqlTable(
  "catalogo_brasindice_simpro",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id"),
    fonte: mysqlEnum("fonte", catalogoFonteEnum).notNull(),
    uf: varchar("uf", { length: 2 }).default("BR").notNull(),
    aliquotaIcms: decimal("aliquota_icms", { precision: 5, scale: 2 }),
    tipoItem: mysqlEnum("tipo_item", catalogoTipoItemEnum).default("medicamento").notNull(),
    edicao: varchar("edicao", { length: 40 }).notNull(),
    codigo: varchar("codigo", { length: 64 }).notNull(),
    codigoTuss: varchar("codigo_tuss", { length: 64 }),
    codigoEan: varchar("codigo_ean", { length: 32 }),
    codigoTissTabela: varchar("codigo_tiss_tabela", { length: 8 }),
    descricao: varchar("descricao", { length: 500 }).notNull(),
    laboratorio: varchar("laboratorio", { length: 200 }),
    apresentacao: varchar("apresentacao", { length: 255 }),
    unidade: varchar("unidade", { length: 40 }),
    fatorFracionamento: decimal("fator_fracionamento", { precision: 14, scale: 6 })
      .default("1.000000")
      .notNull(),
    valorPf: decimal("valor_pf", { precision: 14, scale: 4 }),
    valorPmc: decimal("valor_pmc", { precision: 14, scale: 4 }),
    valorPmvg: decimal("valor_pmvg", { precision: 14, scale: 4 }),
    valorUnitarioPf: decimal("valor_unitario_pf", { precision: 14, scale: 4 }),
    valorUnitarioPmc: decimal("valor_unitario_pmc", { precision: 14, scale: 4 }),
    valorUnitarioPmvg: decimal("valor_unitario_pmvg", { precision: 14, scale: 4 }),
    restritoHospitalar: mysqlEnum("restrito_hospitalar", ["sim", "nao"]).default("nao").notNull(),
    generico: mysqlEnum("generico", ["sim", "nao"]).default("nao").notNull(),
    registroAnvisa: varchar("registro_anvisa", { length: 32 }),
    listaPisCofins: varchar("lista_pis_cofins", { length: 16 }),
    vigenciaInicio: date("vigencia_inicio").notNull(),
    vigenciaFim: date("vigencia_fim"),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    origemArquivo: varchar("origem_arquivo", { length: 255 }),
    importadoPorId: int("importado_por_id"),
    importadoPorNome: varchar("importado_por_nome", { length: 255 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    idxCatBsFonteCodigo: index("idx_cat_bs_fonte_codigo").on(
      table.fonte,
      table.codigo,
      table.vigenciaInicio,
    ),
    idxCatBsFonteUfCodigo: index("idx_cat_bs_fonte_uf_codigo").on(
      table.fonte,
      table.uf,
      table.codigo,
      table.vigenciaInicio,
    ),
    idxCatBsTuss: index("idx_cat_bs_tuss").on(table.codigoTuss),
    idxCatBsEan: index("idx_cat_bs_ean").on(table.codigoEan),
    idxCatBsEstabFonteEdicao: index("idx_cat_bs_estab_fonte_edicao").on(
      table.estabelecimentoId,
      table.fonte,
      table.edicao,
    ),
    idxCatBsVigenciaAtivo: index("idx_cat_bs_vigencia_ativo").on(
      table.fonte,
      table.ativo,
      table.vigenciaInicio,
    ),
  }),
);

export type CatalogoBrasindiceSimpro = typeof catalogoBrasindiceSimpro.$inferSelect;
export type InsertCatalogoBrasindiceSimpro = typeof catalogoBrasindiceSimpro.$inferInsert;

/**
 * Metadados TISS 3.02.00 estendidos por item de XML importado, usados em auditorias de:
 * - prazo de envio (dataFinalFaturamento / dataInicioFaturamento / dataRegistroTransacao)
 * - acréscimos/urgência/plantão (caraterAtendimento, horaInicial, horaFinal, reducaoAcrescimo)
 * - tabelas e técnicas cirúrgicas (codigoTabela, viaAcesso, tecnicaUtilizada, unidadeMedida)
 *
 * Mantida como tabela satélite indexada por `(arquivoId, sequencialItem)` para evitar risco
 * de regressão em queries legadas de `faturamento_tiss`.
 */
export const xmlItensAuditoriaTiss = mysqlTable(
  "xml_itens_auditoria_tiss",
  {
    id: int("id").autoincrement().primaryKey(),
    arquivoId: int("arquivo_id").notNull(),
    sequencialItem: int("sequencial_item").notNull(),
    estabelecimentoId: int("estabelecimento_id"),
    convenioId: int("convenio_id"),
    numeroGuiaPrestador: varchar("numero_guia_prestador", { length: 50 }),
    numeroGuiaOperadora: varchar("numero_guia_operadora", { length: 50 }),
    codigoTabela: varchar("codigo_tabela", { length: 8 }),
    codigoItem: varchar("codigo_item", { length: 50 }).notNull(),
    unidadeMedida: varchar("unidade_medida", { length: 20 }),
    reducaoAcrescimo: decimal("reducao_acrescimo", { precision: 10, scale: 4 }),
    horaInicial: varchar("hora_inicial", { length: 12 }),
    horaFinal: varchar("hora_final", { length: 12 }),
    viaAcesso: varchar("via_acesso", { length: 8 }),
    tecnicaUtilizada: varchar("tecnica_utilizada", { length: 8 }),
    caraterAtendimento: varchar("carater_atendimento", { length: 8 }),
    dataInicioFaturamento: varchar("data_inicio_faturamento", { length: 16 }),
    dataFinalFaturamento: varchar("data_final_faturamento", { length: 16 }),
    dataRegistroTransacao: varchar("data_registro_transacao", { length: 16 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqXmlIatArquivoSeq: uniqueIndex("uq_xml_iat_arquivo_seq").on(
      table.arquivoId,
      table.sequencialItem,
    ),
    idxXmlIatEstabGuiaItem: index("idx_xml_iat_estab_guia_item").on(
      table.estabelecimentoId,
      table.numeroGuiaPrestador,
      table.codigoItem,
    ),
    idxXmlIatConvenioGuia: index("idx_xml_iat_convenio_guia").on(
      table.convenioId,
      table.numeroGuiaPrestador,
    ),
    idxXmlIatArquivo: index("idx_xml_iat_arquivo").on(table.arquivoId),
  }),
);

export type XmlItemAuditoriaTiss = typeof xmlItensAuditoriaTiss.$inferSelect;
export type InsertXmlItemAuditoriaTiss = typeof xmlItensAuditoriaTiss.$inferInsert;

export const contratoMatMedBaseEnum = ["pf", "pmc", "pmvg", "auto"] as const;
export type ContratoMatMedBase = (typeof contratoMatMedBaseEnum)[number];

export const baseMatMedFonteEnum = [
  "brasindice",
  "simpro",
  "tnumm",
  "tabela_propria",
] as const;
export type BaseMatMedFonte = (typeof baseMatMedFonteEnum)[number];

export const baseMatMedTipoPrecoEnum = [
  "pf",
  "pmc",
  "pmvg",
  "auto",
  "nao_aplica",
] as const;
export type BaseMatMedTipoPreco = (typeof baseMatMedTipoPrecoEnum)[number];

export const contratoFonteBasePrecoEnum = [
  "pf",
  "pmc",
  "pmvg",
  "auto",
  "tabela_propria",
  "nao_aplica",
] as const;
export type ContratoFonteBasePreco = (typeof contratoFonteBasePrecoEnum)[number];

export const contratoRestritoBasePrecoEnum = [
  "pf",
  "pmvg",
  "tabela_propria",
] as const;
export type ContratoRestritoBasePreco = (typeof contratoRestritoBasePrecoEnum)[number];

export const contratoAplicaAcrescimoEnum = [
  "todos_procedimentos",
  "honorarios_e_sadt",
  "consultas_ps",
] as const;
export type ContratoAplicaAcrescimo = (typeof contratoAplicaAcrescimoEnum)[number];

/**
 * Cadastro global de Bases MAT/MED reutilizáveis nos contratos de convênios
 * (ex.: Brasíndice PF + 30%, Brasíndice PMC, Simpro PF, Tabela Própria Acordada).
 * No Brasíndice, a alíquota estadual (UF/ICMS) é selecionada automaticamente pela UF do hospital.
 */
export const basesMatMed = mysqlTable(
  "bases_mat_med",
  {
    id: int("id").autoincrement().primaryKey(),
    nome: varchar("nome", { length: 120 }).notNull(),
    fonte: mysqlEnum("fonte", baseMatMedFonteEnum).notNull(),
    basePreco: mysqlEnum("base_preco", baseMatMedTipoPrecoEnum)
      .default("pf")
      .notNull(),
    percentualPadrao: decimal("percentual_padrao", {
      precision: 7,
      scale: 2,
    })
      .default("0.00")
      .notNull(),
    descricao: varchar("descricao", { length: 500 }),
    padraoSistema: mysqlEnum("padrao_sistema", ["sim", "nao"])
      .default("nao")
      .notNull(),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    atualizadoPorId: int("atualizado_por_id"),
    atualizadoPorNome: varchar("atualizado_por_nome", { length: 255 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqBasesMatMedNome: uniqueIndex("uq_bases_mat_med_nome").on(table.nome),
    idxBasesMatMedFonteAtivo: index("idx_bases_mat_med_fonte_ativo").on(
      table.fonte,
      table.ativo,
    ),
  }),
);

export type BaseMatMedRegistro = typeof basesMatMed.$inferSelect;
export type InsertBaseMatMedRegistro = typeof basesMatMed.$inferInsert;

/**
 * Regras estruturadas de auditoria contratual por contrato (`contratoId`), cobrindo:
 * - Mat/Med (bases independentes por Brasíndice/Simpro/TNUMM + Restrito Hospitalar + Tabela Própria)
 * - Prazo de envio de contas/XML TISS após alta/execução
 * - Acréscimo de urgência / horário noturno / fim de semana
 */
export const contratoRegrasAuditoria = mysqlTable(
  "contrato_regras_auditoria",
  {
    id: int("id").autoincrement().primaryKey(),
    contratoId: int("contrato_id").notNull(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    convenioId: int("convenio_id").notNull(),
    matMedBasePreco: mysqlEnum("mat_med_base_preco", contratoMatMedBaseEnum)
      .default("pf")
      .notNull(),
    brasindiceBaseMatMedId: int("brasindice_base_mat_med_id"),
    brasindiceBasePreco: mysqlEnum("brasindice_base_preco", contratoFonteBasePrecoEnum),
    brasindiceMargemDeflator: decimal("brasindice_margem_deflator", {
      precision: 7,
      scale: 2,
    })
      .default("0.00")
      .notNull(),
    brasindiceRestritoBaseMatMedId: int("brasindice_restrito_base_mat_med_id"),
    brasindiceRestritoBasePreco: mysqlEnum(
      "brasindice_restrito_base_preco",
      contratoRestritoBasePrecoEnum,
    ),
    brasindiceRestritoMargemDeflator: decimal("brasindice_restrito_margem_deflator", {
      precision: 7,
      scale: 2,
    }),
    simproBaseMatMedId: int("simpro_base_mat_med_id"),
    simproBasePreco: mysqlEnum("simpro_base_preco", contratoFonteBasePrecoEnum),
    simproMargemDeflator: decimal("simpro_margem_deflator", {
      precision: 7,
      scale: 2,
    })
      .default("0.00")
      .notNull(),
    tnummBaseMatMedId: int("tnumm_base_mat_med_id"),
    tnummBasePreco: mysqlEnum("tnumm_base_preco", contratoFonteBasePrecoEnum),
    tnummMargemDeflator: decimal("tnumm_margem_deflator", {
      precision: 7,
      scale: 2,
    })
      .default("0.00")
      .notNull(),
    priorizarTabelaFixaSobreCatalogo: mysqlEnum(
      "priorizar_tabela_fixa_sobre_catalogo",
      ["sim", "nao"],
    )
      .default("sim")
      .notNull(),
    prazoEnvioDias: int("prazo_envio_dias"),
    alertaPreventivoPercentual: int("alerta_preventivo_percentual")
      .default(80)
      .notNull(),
    permiteAcrescimoUrgencia: mysqlEnum("permite_acrescimo_urgencia", ["sim", "nao"])
      .default("nao")
      .notNull(),
    percentualAcrescimoUrgencia: decimal("percentual_acrescimo_urgencia", {
      precision: 6,
      scale: 2,
    })
      .default("30.00")
      .notNull(),
    horaInicioNoturno: varchar("hora_inicio_noturno", { length: 5 })
      .default("22:00")
      .notNull(),
    horaFimNoturno: varchar("hora_fim_noturno", { length: 5 })
      .default("07:00")
      .notNull(),
    horarioEspecialFds: mysqlEnum("horario_especial_fds", ["sim", "nao"])
      .default("sim")
      .notNull(),
    aplicaAcrescimoEm: mysqlEnum("aplica_acrescimo_em", contratoAplicaAcrescimoEnum)
      .default("honorarios_e_sadt")
      .notNull(),
    origemConfiguracao: mysqlEnum("origem_configuracao", [
      "manual",
      "inferido_pdf",
      "padrao_sistema",
    ])
      .default("padrao_sistema")
      .notNull(),
    observacoesRegra: varchar("observacoes_regra", { length: 1000 }),
    atualizadoPorId: int("atualizado_por_id"),
    atualizadoPorNome: varchar("atualizado_por_nome", { length: 255 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqCraContratoId: uniqueIndex("uq_cra_contrato_id").on(table.contratoId),
    idxCraEstabConvenio: index("idx_cra_estab_convenio").on(
      table.estabelecimentoId,
      table.convenioId,
    ),
  }),
);

export type ContratoRegraAuditoria = typeof contratoRegrasAuditoria.$inferSelect;
export type InsertContratoRegraAuditoria = typeof contratoRegrasAuditoria.$inferInsert;

/**
 * Rascunhos e decisões de justificativa de recurso por item da Conciliação Cruzada
 * antes do fechamento em lote oficial (`lotesRecurso` / `recursosGlosaJustificativas`),
 * isolados por `estabelecimentoId` + `conciliacaoId`.
 */
export const recursosGlosaConciliacaoJustificativas = mysqlTable(
  "recursos_glosa_conciliacao_justificativas",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimentoId").notNull(),
    conciliacaoId: int("conciliacaoId").notNull(),
    numeroGuia: varchar("numeroGuia", { length: 50 }).notNull(),
    codigoProcedimento: varchar("codigoProcedimento", { length: 50 }),
    justificativa: text("justificativa").notNull(),
    valorRecurso: decimal("valorRecurso", { precision: 12, scale: 2 }),
    classificacaoGlosa: varchar("classificacaoGlosa", { length: 30 }).default("recursar").notNull(),
    origemSugestao: varchar("origemSugestao", { length: 30 }).default("manual").notNull(),
    atualizadoPorId: int("atualizadoPorId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    uqRgConcId: uniqueIndex("uq_rg_conc_id").on(table.estabelecimentoId, table.conciliacaoId),
    idxRgConcGuia: index("idx_rg_conc_guia").on(table.estabelecimentoId, table.numeroGuia),
  }),
);

export type RecursoGlosaConciliacaoJustificativa =
  typeof recursosGlosaConciliacaoJustificativas.$inferSelect;
export type InsertRecursoGlosaConciliacaoJustificativa =
  typeof recursosGlosaConciliacaoJustificativas.$inferInsert;

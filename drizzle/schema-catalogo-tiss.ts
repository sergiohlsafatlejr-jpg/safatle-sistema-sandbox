import {
  date,
  decimal,
  index,
  int,
  mysqlEnum,
  mysqlTable,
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
 * com vigência temporal e suporte a override por hospital (`estabelecimentoId`) ou global (`NULL`).
 */
export const catalogoBrasindiceSimpro = mysqlTable(
  "catalogo_brasindice_simpro",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id"),
    fonte: mysqlEnum("fonte", catalogoFonteEnum).notNull(),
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

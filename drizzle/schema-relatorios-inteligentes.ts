import {
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Histórico auditável e cache de relatórios executivos gerados pelo Motor Central
 * (Portal 1-Clique, Exportação PDF Executivo e Agendamento Automático por E-mail).
 */
export const relatoriosInteligentesGerados = mysqlTable(
  "relatorios_inteligentes_gerados",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    tipoRelatorio: varchar("tipo_relatorio", { length: 60 }).notNull(),
    competenciaReferencia: varchar("competencia_referencia", { length: 20 }).notNull(),
    competenciaComparacao: varchar("competencia_comparacao", { length: 20 }),
    parametrosHash: varchar("parametros_hash", { length: 64 }).notNull(),
    snapshotJson: json("snapshot_json").notNull(),
    feedbackJson: json("feedback_json").notNull(),
    geradoPorIa: int("gerado_por_ia").default(1).notNull(),
    geradoPorUserId: int("gerado_por_user_id"),
    canalOrigem: varchar("canal_origem", { length: 30 }).default("portal").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    estabTipoCompIdx: index("idx_rel_int_estab_tipo_comp").on(
      table.estabelecimentoId,
      table.tipoRelatorio,
      table.competenciaReferencia,
    ),
    estabHashIdx: index("idx_rel_int_estab_hash").on(
      table.estabelecimentoId,
      table.parametrosHash,
    ),
  }),
);

export type RelatorioInteligenteGerado = typeof relatoriosInteligentesGerados.$inferSelect;
export type InsertRelatorioInteligenteGerado = typeof relatoriosInteligentesGerados.$inferInsert;

/**
 * Assinaturas de envio automático (Mensal / Semanal) de relatórios executivos
 * por estabelecimento e usuário destinatário (E-mail institucional).
 */
export const relatoriosAssinaturasAutomaticas = mysqlTable(
  "relatorios_assinaturas_automaticas",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    userId: int("user_id").notNull(),
    nomeDestinatario: varchar("nome_destinatario", { length: 255 }),
    tiposRelatoriosJson: json("tipos_relatorios_json").notNull(),
    canalEntrega: varchar("canal_entrega", { length: 20 })
      .default("email")
      .notNull(),
    frequencia: mysqlEnum("frequencia", ["mensal", "semanal"]).default("mensal").notNull(),
    diaExecucao: int("dia_execucao").default(5).notNull(),
    horaExecucao: int("hora_execucao").default(8).notNull(),
    ativo: mysqlEnum("ativo", ["sim", "nao"]).default("sim").notNull(),
    ultimaCompetenciaEnviada: varchar("ultima_competencia_enviada", { length: 30 }),
    ultimoEnvioEm: timestamp("ultimo_envio_em"),
    criadoPorId: int("criado_por_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  },
  (table) => ({
    estabAtivoIdx: index("idx_rel_assinatura_estab_ativo").on(
      table.estabelecimentoId,
      table.ativo,
    ),
    userIdx: index("idx_rel_assinatura_user").on(table.userId),
  }),
);

export type RelatorioAssinaturaAutomatica = typeof relatoriosAssinaturasAutomaticas.$inferSelect;
export type InsertRelatorioAssinaturaAutomatica =
  typeof relatoriosAssinaturasAutomaticas.$inferInsert;

/**
 * Log auditável e chave de idempotência de entregas de relatórios executivos (E-mail).
 */
export const relatoriosEntregasLog = mysqlTable(
  "relatorios_entregas_log",
  {
    id: int("id").autoincrement().primaryKey(),
    estabelecimentoId: int("estabelecimento_id").notNull(),
    userId: int("user_id"),
    assinaturaId: int("assinatura_id"),
    tipoRelatorio: varchar("tipo_relatorio", { length: 60 }).notNull(),
    competenciaReferencia: varchar("competencia_referencia", { length: 30 }).notNull(),
    canal: varchar("canal", { length: 20 }).notNull(),
    destinoMascarado: varchar("destino_mascarado", { length: 120 }),
    chaveIdempotencia: varchar("chave_idempotencia", { length: 128 }).notNull(),
    externalMessageId: varchar("external_message_id", { length: 128 }),
    status: mysqlEnum("status", ["enviado", "erro", "ignorado"]).default("enviado").notNull(),
    detalheErro: text("detalhe_erro"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    idempotenciaUniqueIdx: uniqueIndex("uq_rel_entrega_idempotencia").on(table.chaveIdempotencia),
    estabCreatedIdx: index("idx_rel_entrega_estab_created").on(
      table.estabelecimentoId,
      table.createdAt,
    ),
  }),
);

export type RelatorioEntregaLog = typeof relatoriosEntregasLog.$inferSelect;
export type InsertRelatorioEntregaLog = typeof relatoriosEntregasLog.$inferInsert;

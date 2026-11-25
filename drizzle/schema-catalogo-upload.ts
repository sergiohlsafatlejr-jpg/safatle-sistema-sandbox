import { bigint, index, int, mysqlEnum, mysqlTable, text, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * Coordenação durável da finalização de catálogo, não fila/automações.
 * Identidade e tombstones NÃO são apagados por TTL; expiresAt limita somente
 * aquisição nova. Arquivo/partes continuam no storage, nunca nestas colunas.
 */
export const catalogoUploadFinalizacoes = mysqlTable(
  "catalogo_upload_finalizacoes",
  {
    sessionId: varchar("session_id", { length: 48 }).primaryKey(),
    userId: int("user_id").notNull(),
    estabelecimentoId: int("estabelecimento_id"),
    manifestHash: varchar("manifest_hash", { length: 64 }).notNull(),
    executionId: varchar("execution_id", { length: 48 }).notNull(),
    metadataJson: text("metadata_json").notNull(),
    partsJson: text("parts_json").notNull(),
    estado: mysqlEnum("estado", ["processando", "terminal", "incerto"])
      .default("processando")
      .notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
    finishedAt: bigint("finished_at", { mode: "number" }),
    responseStatus: int("response_status"),
    responseJson: text("response_json"),
    responseHash: varchar("response_hash", { length: 64 }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => ({
    uqCufExecution: uniqueIndex("uq_cuf_execution").on(table.executionId),
    idxCufUserScope: index("idx_cuf_user_scope").on(table.userId, table.estabelecimentoId),
  }),
);

export type CatalogoUploadFinalizacao = typeof catalogoUploadFinalizacoes.$inferSelect;
export type InsertCatalogoUploadFinalizacao = typeof catalogoUploadFinalizacoes.$inferInsert;

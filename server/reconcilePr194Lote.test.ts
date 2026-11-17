import { expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const mocks = vi.hoisted(() => ({ storage: vi.fn(), extract: vi.fn(), xml: vi.fn() }));
vi.mock("./storage", () => ({ storageGet: mocks.storage }));
vi.mock("./recursoExcelFallback", () => ({ extrairChaveXmlDaUrl: mocks.extract, extrairRecursosDoXml: mocks.xml }));
import { criarLoteRecurso, getRecursosLoteParaExportacao } from "./db";
const dialect = new MySqlDialect();
const lote = { id: 88, estabelecimentoId: 7, convenioId: 8, xmlUrl: "https://synthetic.invalid/never-fetch.xml", status: "pendente_envio" };
function chain(result: unknown[]) {
  const chain: any = { from: () => chain, where: () => chain, orderBy: () => chain, limit: async () => result,
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject) };
  return chain;
}
it.each([{ glosaAceita: 1 }, { glosaAceita: true }, { glosaAceita: 0, classificacaoGlosa: "aceitar" }, { glosaAceita: 0, classificacaoGlosa: "auto_aceitar" }])("lote com aceite %j bloqueia antes de legado/storage/XML", async aceito => {
  vi.clearAllMocks();
  const db = { select: vi.fn(() => chain([lote])), execute: vi.fn(async () => [[{ id: 1, ...aceito }]]) };
  await expect(getRecursosLoteParaExportacao(88, db)).rejects.toThrow("Lote contém glosas aceitas");
  expect(db.execute).toHaveBeenCalledTimes(1); expect(db.select).toHaveBeenCalledTimes(1);
  expect(mocks.storage).not.toHaveBeenCalled(); expect(mocks.extract).not.toHaveBeenCalled(); expect(mocks.xml).not.toHaveBeenCalled();
  const query = dialect.sqlToQuery(db.execute.mock.calls[0][0]);
  expect(query.params).toEqual([88, 7, 8]); expect(query.sql).toContain("d.glosa_aceita AS glosaAceita");
  expect(query.sql).toContain("CASE WHEN d.justificativa_recurso IS NULL THEN NULLIF(TRIM(d.classificacao_motivo), '') ELSE TRIM(d.justificativa_recurso) END");
});
it("reserva não aceita decisão Sim sem status operacional; zero seleção reverte sem INSERT", async () => {
  const insert = vi.fn(); const queries: any[] = []; let rollbacks = 0;
  const tx = { execute: vi.fn(async q => { queries.push(dialect.sqlToQuery(q)); return [[]]; }), insert };
  const db = { transaction: async (fn: any) => { try { return await fn(tx); } catch(e) { rollbacks++; throw e; } } };
  await expect(criarLoteRecurso({ convenioId: 8, estabelecimentoId: 7, userId: 1, recursosIds: [1] }, db)).rejects.toThrow("indisponíveis");
  expect(rollbacks).toBe(1); expect(insert).not.toHaveBeenCalled();
  expect(queries[0].sql).toContain("recurso_status = 'recurso_criado'");
  expect(queries[0].sql).toContain("recurso_id IS NULL"); expect(queries[0].sql).toContain("COALESCE(glosa_aceita, 0) = 0");
  expect(queries[0].sql).toContain("NOT IN ('aceitar', 'auto_aceitar')"); expect(queries[0].sql).toContain("FOR UPDATE");
  expect(queries[0].params).toEqual([1, 7, 8]);
});
it("ACK da reserva divergente reverte INSERT e não altera status para enviado", async () => {
  const queries: any[] = []; const persisted: unknown[] = []; let rollbacks = 0;
  const tx = { execute: vi.fn(async q => { const query=dialect.sqlToQuery(q); queries.push(query); return query.sql.trim().startsWith("SELECT") ? [[{ id: 1, valorGlosa: "10.00", valorRecurso: "10.00" }]] : [{ affectedRows: 0 }, []]; }),
    insert: () => ({ values: async (data: unknown) => { persisted.push(data); return [{ insertId: 88 }]; } }) };
  const db = { transaction: async (fn: any) => { const snapshot=[...persisted]; try { return await fn(tx); } catch(e) { persisted.splice(0,persisted.length,...snapshot);rollbacks++;throw e; } } };
  await expect(criarLoteRecurso({ convenioId: 8, estabelecimentoId: 7, userId: 1, recursosIds: [1] }, db)).rejects.toThrow("indisponíveis");
  expect(rollbacks).toBe(1); expect(persisted).toEqual([]);
  const update=queries.find(q=>q.sql.trim().startsWith("UPDATE")); expect(update.sql).toContain("SET recurso_id = ?");
  expect(update.sql).toContain("COALESCE(glosa_aceita, 0) = 0"); expect(update.sql).not.toContain("SET recurso_status");
});

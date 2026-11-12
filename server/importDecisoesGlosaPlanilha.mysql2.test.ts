import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
const deps = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: deps.getDb }));
import { importarDecisoesGlosaPlanilha as importar } from "./importDecisoesGlosaPlanilhaService";
import { candidato, entrada } from "./importDecisoesGlosaPlanilhaTestDb";

// Usa session/query builders/mapeadores/transação REAIS, substituindo só client.query mysql2.
// Nenhuma conexão/pool/socket é criada; FieldPacket[] vazio é a forma sintética do driver.
const itemOrder = ["id", "estabelecimentoId", "convenioId", "arquivoId", "origemTipo", "protocolo", "numeroGuia", "sequencialItem", "codigoItem", "valorGlosa", "codigoGlosa", "tipoLancamento", "classificacaoGlosa", "classificacaoConfianca", "classificacaoMotivo", "motivoAceite", "dataAceite", "recursoStatus", "recursoId", "dataImportacaoSistema"];
const historyOrder = ["id", "convenioId", "codigoGlosa", "codigoProcedimento", "tipoProcedimento", "decisao", "resultadoRecurso", "valorGlosado", "valorRecuperado", "motivoDecisao", "procedimentoId", "recursoId", "userId", "createdAt"];
const columnKeys: any = { classificacao_glosa: "classificacaoGlosa", classificacao_confianca: "classificacaoConfianca", classificacao_motivo: "classificacaoMotivo", motivo_aceite: "motivoAceite", data_aceite: "dataAceite" };
const driverDate = (v: any) => v instanceof Date ? v.toISOString().slice(0, 19).replace("T", " ") : v;
function transporte(options: any = {}) {
  const state: any = { item: candidato(), history: [], calls: [], before: null };
  const client = {
    async query(query: any, params: any[]) {
      const text = typeof query === "string" ? query : query.sql;
      state.calls.push({ sql: text, params: [...params] });
      const header = { affectedRows: 0, insertId: 0, warningStatus: 0, serverStatus: 2, changedRows: 0, fieldCount: 0, info: "" };
      if (text.startsWith("set transaction") || text.startsWith("start transaction") || text === "begin") {
        state.before = structuredClone({ item: state.item, history: state.history });
        return [header, []];
      }
      if (text === "commit") return [header, []];
      if (text === "rollback") { Object.assign(state, state.before); return [header, []]; }
      if (text.startsWith("select") && text.includes("from `demonstrativo`")) return [[itemOrder.map(k => driverDate(state.item[k]))], []];
      if (text.startsWith("select") && text.includes("from `decisoesGlosa`")) return [state.history.map((h: any) => historyOrder.map(k => driverDate(h[k]))), []];
      if (text.startsWith("update `demonstrativo`")) {
        if (options.zeroUpdate) return [header, []];
        const assignments = [...text.split(" where ")[0].matchAll(/`([^`]+)` = \?/g)].map(m => columnKeys[m[1]]);
        assignments.forEach((key, index) => { if (!key) throw new Error("Unknown synthetic assignment"); state.item[key] = params[index]; });
        return [{ ...header, affectedRows: 1, changedRows: 1 }, []];
      }
      if (text.startsWith("insert into `decisoesGlosa`")) {
        if (options.failInsert) throw new Error("SYNTHETIC_PRIVATE_DRIVER_ERROR");
        const columns = text.slice(text.indexOf("("), text.indexOf(")")).match(/`([^`]+)`/g)!.map(x => x.slice(1, -1));
        const values = text.slice(text.indexOf("values (") + 8, text.lastIndexOf(")")).split(/,\s*/);
        let index = 0;
        const h: any = {};
        columns.forEach((key, i) => { h[key] = values[i] === "?" ? params[index++] : null; });
        h.id = state.history.length + 1; h.createdAt = "2026-01-01 00:00:00";
        state.history.push(h);
        return [{ ...header, affectedRows: 1, insertId: h.id }, []];
      }
      throw new Error("Unexpected synthetic driver query");
    },
  };
  const db = drizzle({ client: client as any, logger: false });
  deps.getDb.mockResolvedValue(db);
  return state;
}
beforeEach(() => vi.clearAllMocks());
describe("Driver shape real Drizzle/mysql2 com client sintético sem rede", () => {
  it("prévia, lock, UPDATE/INSERT headers, Date encoder e postleitura reais", async () => {
    const s = transporte(); const p = await importar(entrada());
    const a = { ...entrada(), aplicar: true, planoPrevio: p.planoPrevio };
    expect((await importar(a)).aplicados).toBe(1); expect((await importar(a)).jaAplicados).toBe(1); expect(s.history).toHaveLength(1);
    expect(s.calls.some((q: any) => q.sql.includes("for update"))).toBe(true);
    const update = s.calls.find((q: any) => q.sql.startsWith("update"));
    expect(update.sql).toContain("`estabelecimentoId` = ?"); expect(update.sql).toContain("`convenio_id` <=> ?");
    expect(update.sql).toContain("BINARY `demonstrativo`.`classificacao_glosa` <=> BINARY ?");
    expect(update.sql).toContain("`demonstrativo`.`data_importacao_sistema` <=> ?");
    expect(update.params.some((p: any) => typeof p === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.000$/.test(p))).toBe(true);
  });
  it("falha de INSERT chama rollback real e serviço não propaga mensagem do driver", async () => {
    const s = transporte({ failInsert: true }); const p = await importar(entrada());
    const e: any = await importar({ ...entrada(), aplicar: true, planoPrevio: p.planoPrevio }).catch(e => e);
    expect(e.code).toBe("INTERNAL_SERVER_ERROR"); expect(e.message).not.toContain("SYNTHETIC"); expect(e.cause).toBeUndefined();
    expect(s.item.classificacaoGlosa).toBe("pendente"); expect(s.history).toHaveLength(0); expect(s.calls.some((q: any) => q.sql === "rollback")).toBe(true);
  });
  it("zero affectedRows real não passa ao INSERT nem retorna sucesso", async () => {
    const s = transporte({ zeroUpdate: true }); const p = await importar(entrada());
    await expect(importar({ ...entrada(), aplicar: true, planoPrevio: p.planoPrevio })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(s.calls.some((q: any) => q.sql.startsWith("insert"))).toBe(false); expect(s.history).toHaveLength(0);
  });
});

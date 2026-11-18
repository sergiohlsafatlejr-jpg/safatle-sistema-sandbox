import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns, type SQL } from "drizzle-orm";
import { contasConvenioItens, contasConvenioResumo, fabricaContas, tabelasPreco } from "../drizzle/schema";
const m = vi.hoisted(() => ({ getDb: vi.fn(), permission: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.getDb, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./contaContextoMedicoDrizzle", () => ({ criarServicoContaContextoMedicoParaUsuario: vi.fn() }));
vi.mock("./connectors/WarleineConnector", () => ({ WarleineConnector: class {} }));
vi.mock("./connectors/EasyVisionConnector", () => ({ EasyVisionConnector: class {} }));
vi.mock("./connectors/OracleConnector", () => ({ OracleConnector: class {} }));
vi.mock("./connectors/SqlServerConnector", () => ({ SqlServerConnector: class {} }));
vi.mock("./connectors/MysqlConnector", () => ({ MysqlConnector: class {} }));
import { contasConvenioRouter } from "./routers/contasConvenioRouter";
import { enriquecerItensContaComContrato } from "./cobrancaContratualItensConta";
const dialect = new MySqlDialect();
const base = { numeroConta: "SYN-CONTA", estabelecimentoId: 10, origem: "XML" as const };
const caller = () => contasConvenioRouter.createCaller({ user: { id: 7, role: "user" }, req: {}, res: {} } as any);
function item(extra = {}) {
  return { id: 1, ...base, convenioId: 20, codigoItem: "SYN-X", codigoItemTuss: null, quantidade: "2.0000",
    valorUnitario: "999.0000", valorTotal: "150.00", dataExecucao: new Date("2026-02-10T12:00:00Z"),
    numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", statusAnalise: "revisado", divergencias: [{ tipo: "SYN" }], ...extra };
}
function fixture(options: { itens?: ReturnType<typeof item>[]; falha?: boolean } = {}) {
  const original = options.itens ?? [item()];
  const queries: { table: unknown; sql: string; params: unknown[] }[] = [];
  const contaAtual = { id: 91, hospitalEstabelecimentoId: 10, convenioId: 20, numeroGuia: "SYN-CONTA", numeroLote: "SYN-LOTE",
    tipoAtendimento: "ambulatorio_sadt", arquivoXmlFinalId: 8, contaConvenioResumoId: 90, updatedAt: "2026-11-02T12:00:00.000Z" };
  const itensAtuais = original.filter(row => row.origem === "XML" && row.estabelecimentoId === 10 && row.convenioId === 20
    && row.numeroConta === "SYN-CONTA" && row.numeroLote === "SYN-LOTE" && row.arquivoId === 8 && row.competencia === "2026/02");
  const snapshotAtual = { id: 90, origem: "XML", estabelecimentoId: 10, convenioId: 20, numeroConta: "SYN-CONTA", numeroLote: "SYN-LOTE",
    arquivoHospitalId: 8, competencia: "2026/02", totalItens: itensAtuais.length,
    valorTotal: itensAtuais.reduce((soma, row) => soma + Number(row.valorTotal), 0).toFixed(2) };
  const price = (id: number, valor: string, date: string, extra = {}) => ({ id, estabelecimentoId: 10, convenioId: 20, codigo: "SYN-X", nome: "Sintético", valor,
    tipo: "procedimentos", procedimentoFonte: "dados_completo", ativo: "sim", porte: null, vigenciaInicio: new Date(date), ...extra });
  const db = {
    select: vi.fn((projection?: Record<string, unknown>) => {
      let table: unknown; let query: ReturnType<MySqlDialect["sqlToQuery"]>;
      const chain = {
        from(t: unknown) { table = t; return chain; }, innerJoin() { return chain; },
        where(q: SQL) { query = dialect.sqlToQuery(q); queries.push({ table, ...query }); return chain; },
        orderBy() { return chain; }, groupBy() { return chain; },
        then(resolve: (rows: unknown[]) => unknown, reject: (e: Error) => unknown) {
          if (table === tabelasPreco) return (options.falha ? Promise.reject(new Error("SYN_PRIVATE_FAILURE")) : Promise.resolve([
            price(1, "100.00", "2026-01-01"), price(2, "200.00", "2026-03-01"),
            price(3, "999.00", "2026-01-01", { estabelecimentoId: 99 }),
          ])).then(resolve, reject);
          if (table === fabricaContas || table === contasConvenioResumo) {
            const rows = table === fabricaContas ? [contaAtual] : [snapshotAtual];
            const columns = Object.fromEntries(Object.entries(getTableColumns(table)).map(([k, v]) => [v.name, k]));
            const pairs = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)].map(match => {
              const index = (query.sql.slice(0, match.index).match(/\?/g) ?? []).length;
              return [columns[match[1]], query.params[index]] as const;
            });
            return Promise.resolve(rows.filter(row => pairs.every(([key, value]) => (row as any)[key] === value))).then(resolve, reject);
          }
          if (projection) return Promise.resolve([]).then(resolve, reject);
          const columns = Object.fromEntries(Object.entries(getTableColumns(contasConvenioItens)).map(([k, v]) => [v.name, k]));
          const pairs = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)].map(match => {
            const index = (query.sql.slice(0, match.index).match(/\?/g) ?? []).length;
            return [columns[match[1]], query.params[index]] as const;
          });
          return Promise.resolve(original.filter(row => pairs.every(([key, value]) => (row as any)[key] === value))).then(resolve, reject);
        },
      }; return chain;
    }),
    execute: vi.fn(), update: vi.fn(), insert: vi.fn(), delete: vi.fn(), transaction: vi.fn(),
  };
  m.getDb.mockResolvedValue(db);
  return { db, queries, original };
}
function noWrites(db: ReturnType<typeof fixture>["db"]) {
  for (const fn of [db.execute, db.update, db.insert, db.delete, db.transaction]) expect(fn).not.toHaveBeenCalled();
}
beforeEach(() => { vi.clearAllMocks(); m.permission.mockResolvedValue(true); });
describe("PR186 — aviso contratual explícito e read-only", () => {
  it.each([undefined, false])("XML puro preserva retorno exato e não consulta preços (%s)", async incluirComparativoContratual => {
    const f = fixture(); const r = await caller().listarItens({ ...base, incluirComparativoContratual });
    expect(r.items).toEqual(f.original); expect(f.queries.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f.db);
  });
  it("opt-in compara o total XML real sem sobrescrever unitário, status, divergências ou itens", async () => {
    const f = fixture(); const before = structuredClone(f.original); const r = await caller().listarItens({ ...base, incluirComparativoContratual: true });
    expect(r.items[0]).toMatchObject({ ...f.original[0], valorContratadoTabela: 100, valorContratadoTotal: 200, diferencaContratoXml: 50,
      statusCobrancaContrato: "cobranca_menor_contrato" });
    expect(r.items[0]).not.toHaveProperty("valorFaturado"); expect(f.original).toEqual(before); noWrites(f.db);
    const prices = f.queries.find(q => q.table === tabelasPreco)!;
    expect(prices.params).toEqual(expect.arrayContaining([10, 20, "2026-02-10", "SYN-X"]));
    expect(prices.sql).toContain("EXISTS"); expect(prices.sql).not.toContain("CURDATE");
  });
  it("isola hospital, conta, lote, arquivo e competência antes de enriquecer", async () => {
    const expected = item(); const f = fixture({ itens: [expected, item({ id: 2, estabelecimentoId: 99 }), item({ id: 3, numeroConta: "OUTRA" }),
      item({ id: 4, arquivoId: 9 }), item({ id: 5, numeroLote: "OUTRO" }), item({ id: 6, competencia: "2026/03" })] });
    const r = await caller().listarItens({ ...base, numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", incluirComparativoContratual: true });
    expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject(expected); noWrites(f.db);
  });
  it("isolamento automático do XML mais recente exclui itens do recorte anterior do aviso", async () => {
    const f = fixture({ itens: [item({ id: 1, arquivoId: 7, valorTotal: "999.00" }), item({ id: 2, arquivoId: 8 })] });
    const r = await caller().listarItens({ ...base, incluirComparativoContratual: true });
    expect(r.loteIsoladoAutomaticamente).toBe(true); expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ id: 2, diferencaContratoXml: 50 }); noWrites(f.db);
  });
  it.each(["hospital", "central", "anonymous"])("nega %s antes de ler conta/preço", async mode => {
    const f = fixture(); m.permission.mockResolvedValue(false);
    if (mode === "central") m.permission.mockResolvedValue(true); // Acesso central não concede hospital proprietário.
    const c = mode === "anonymous" ? contasConvenioRouter.createCaller({ user: null, req: {}, res: {} } as any) : caller();
    await expect(c.listarItens({ ...base, estabelecimentoId: mode === "central" ? 2160001 : 10, incluirComparativoContratual: true }))
      .rejects.toMatchObject({ code: mode === "central" ? "BAD_REQUEST" : mode === "anonymous" ? "UNAUTHORIZED" : "FORBIDDEN" });
    expect(f.db.select).not.toHaveBeenCalled(); noWrites(f.db);
  });
  it("origem ambígua não permite opt-in; BANCO sem referência continua fechado", async () => {
    const f = fixture();
    await expect(caller().listarItens({ numeroConta: base.numeroConta, estabelecimentoId: 10, incluirComparativoContratual: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().listarItens({ ...base, origem: "BANCO_CLIENTE", incluirComparativoContratual: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.queries.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f.db);
  });
  it("falha contratual é indisponível sem expor causa nem perder o XML", async () => {
    const f = fixture({ falha: true }); const r = await caller().listarItens({ ...base, incluirComparativoContratual: true });
    expect(r.items[0]).toMatchObject({ ...f.original[0], statusCobrancaContrato: "auditoria_indisponivel", valorContratadoTotal: null });
    expect(JSON.stringify(r)).not.toContain("SYN_PRIVATE_FAILURE"); noWrites(f.db);
  });
  it("datas diferentes, TUSS, duplicados e zero preservam sem fallback para unitário", async () => {
    const f = fixture(); const rows = await enriquecerItensContaComContrato(f.db as any, 10, [item(), item({ dataExecucao: new Date("2026-03-10"), codigoItem: "LOCAL", codigoItemTuss: "SYN-X" }),
      item({ quantidade: "0.0000", valorTotal: "0.00" }), item({ dataExecucao: null }), item({ valorTotal: null })]);
    expect(rows.map(r => r.id)).toEqual([1, 1, 1, 1, 1]); expect(rows.map(r => r.valorContratadoTotal)).toEqual([200, 400, 0, null, 200]);
    expect(rows.map(r => r.diferencaContratoXml)).toEqual([50, 250, 0, null, null]); noWrites(f.db);
  });
});

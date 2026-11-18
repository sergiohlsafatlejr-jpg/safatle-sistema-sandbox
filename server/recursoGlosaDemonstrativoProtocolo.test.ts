import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { montarRecorteRecursoGlosaDemonstrativoSql, montarRecorteRecursoGlosaDemonstrativoVinculadoSql, normalizarRecorteRecursoGlosaDemonstrativo } from "../shared/recursoGlosaDemonstrativoFiltros";
const m = vi.hoisted(() => ({ execute: vi.fn(), enrich: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ execute: m.execute }), getRawPool: vi.fn() }));
vi.mock("./glosaContratualDemonstrativo", () => ({ enriquecerGlosaContratualDemonstrativo: m.enrich }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw new Error("REAL_IA_PROIBIDA"); }) }));
import { itensGlosadosDemonstrativo, itensGlosadosDetalheGuiaDemonstrativo, itensGlosadosDetalhePorItemDemonstrativo, itensGlosadosDetalhePorMotivoDemonstrativo, exportarPlanilhaRecursoDemonstrativo, replicarJustificativasDemonstrativo } from "./faturamentoUnificadoService";
const dialect = new MySqlDialect();
const compile = (q: Parameters<MySqlDialect["sqlToQuery"]>[0]) => dialect.sqlToQuery(q);
const resumo = { totalItens: 0, totalGuias: 0, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 };
const recorte = { estabelecimentoId: 7, convenioId: 8, competencias: ["2025-06"], datasPagto: ["2025-06-01"], protocolo: "00012" };
beforeEach(() => {
  vi.clearAllMocks(); m.enrich.mockImplementation(async (_db, _h, rows) => rows);
  m.execute.mockImplementation(async q => {
    const text = compile(q).sql;
    if (text.includes("as totalItens,")) return [[resumo], []];
    if (text.includes("SELECT COUNT(DISTINCT")) return [[{ total: 0 }], []];
    if (/UPDATE demonstrativo/.test(text)) return [{ affectedRows: 0 }, []];
    return [[], []];
  });
});
describe("protocolo estruturado exato", () => {
  it.each(["00012", "0", "012", "A\\B", "\\' OR 1=1 --", "P%_", "á"])("normaliza e protege %s em modo padrão e NO_BACKSLASH_ESCAPES", protocolo => {
    expect(normalizarRecorteRecursoGlosaDemonstrativo({ estabelecimentoId: 7, protocolo: ` ${protocolo} ` }).protocolo).toBe(protocolo);
    const bound = compile(montarRecorteRecursoGlosaDemonstrativoVinculadoSql("d", { estabelecimentoId: 7, protocolo }));
    expect(bound.sql).toBe("d.estabelecimentoId = 7 AND d.protocolo = ?"); expect(bound.params).toEqual([protocolo]);
    const legacy = montarRecorteRecursoGlosaDemonstrativoSql("d", { estabelecimentoId: 7, protocolo });
    const match = /d\.protocolo = CONVERT\(X'([0-9a-f]+)' USING utf8mb4\)/.exec(legacy);
    expect(match).not.toBeNull(); expect(Buffer.from(match![1], "hex").toString("utf8")).toBe(protocolo);
    expect(legacy).not.toContain("LIKE"); expect(legacy).not.toContain("\\"); expect(legacy).not.toContain("protocoloOrizon");
  });
  it.each(["", " ", "x".repeat(51), 123, null])("protocolo inválido %j nunca some silenciosamente", protocolo => {
    expect(() => normalizarRecorteRecursoGlosaDemonstrativo({ estabelecimentoId: 7, protocolo } as any)).toThrow();
  });
  it("revalida recorte normalizado e alias, sem confiar em flags artificiais", () => {
    const p = normalizarRecorteRecursoGlosaDemonstrativo(recorte);
    expect(() => montarRecorteRecursoGlosaDemonstrativoSql("d", { ...p, estabelecimentoId: "7 OR 1=1" } as any)).toThrow();
    expect(() => montarRecorteRecursoGlosaDemonstrativoSql("d", { ...p, competencias: ["x' --"] })).toThrow();
    expect(() => montarRecorteRecursoGlosaDemonstrativoVinculadoSql("d; DROP", p)).toThrow();
  });
  it.each(["guia", "item", "motivo"] as const)("lista/%s, count e resumo recebem o mesmo protocolo; apresentação não altera KPIs", async agrupamento => {
    await itensGlosadosDemonstrativo({ ...recorte, agrupamento, decisao: "aceita" });
    const qs = m.execute.mock.calls.map(([q]) => compile(q)); expect(qs).toHaveLength(3);
    for (const q of qs) {
      expect(q.sql).toContain(montarRecorteRecursoGlosaDemonstrativoSql("d", recorte));
      expect(q.sql).not.toContain("protocolo LIKE");
    }
    expect(qs[0].sql).toContain(") = 'aceita'"); expect(qs[1].sql).toContain(") = 'aceita'"); expect(qs[2].sql).not.toContain(") = 'aceita'");
  });
  it.each([
    () => itensGlosadosDetalheGuiaDemonstrativo({ ...recorte, guia: "G" }),
    () => itensGlosadosDetalhePorItemDemonstrativo({ ...recorte, item: "X" }),
    () => itensGlosadosDetalhePorMotivoDemonstrativo({ ...recorte, codigoGlosa: "100" }),
  ])("detalhe conserva o protocolo exato", async call => {
    await call(); expect(compile(m.execute.mock.calls[0][0]).sql).toContain(montarRecorteRecursoGlosaDemonstrativoSql("d", recorte));
  });
  it("filtro protocolo impede fallback de PK de resumo para XML informativo", async () => {
    m.execute.mockResolvedValueOnce([[{ id: 11, fonte: "demo", codigo: null, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }], []]);
    expect(await itensGlosadosDetalheGuiaDemonstrativo({ ...recorte, guia: "G" })).toHaveLength(1); expect(m.execute).toHaveBeenCalledTimes(1);
  });
  it("exportação usa protocolo vinculado, conserva calendário e zeros à esquerda", async () => {
    const protocolo = "00012\\' OR 1=1 --"; await exportarPlanilhaRecursoDemonstrativo({ ...recorte, protocolo });
    const q = compile(m.execute.mock.calls[1][0]); expect(q.sql).toContain("d.protocolo = ?"); expect(q.params).toContain(protocolo); expect(q.sql).not.toContain(protocolo);
    expect(q.sql).toContain("'%Y-%m'"); expect(q.sql).toContain("'%Y-%m-%d'");
  });
  it("replicação imperativa não descarta protocolo recebido", async () => {
    await replicarJustificativasDemonstrativo({ ...recorte, recebimentoIds: [11], justificativa: "J" });
    const q = compile(m.execute.mock.calls[0][0]); expect(q.sql).toContain(montarRecorteRecursoGlosaDemonstrativoSql("d", { ...recorte, recebimentoIds: [11] }));
  });
});

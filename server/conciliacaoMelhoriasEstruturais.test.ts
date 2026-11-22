import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const mockExecute = vi.fn();
const mockPoolQuery = vi.fn();
const mockCriarLoteRecurso = vi.fn();
vi.mock("./db", () => ({
  getDb: vi.fn(async () => ({ execute: mockExecute })),
  getRawPool: vi.fn(() => ({ query: mockPoolQuery })),
  criarLoteRecurso: (...args: any[]) => mockCriarLoteRecurso(...args),
}));
import {
  TOLERANCIA_CONCILIACAO_REAIS_PADRAO, dentroToleranciaConciliacao,
  enviarGuiasConciliacaoParaLoteUnificado, executarConciliacaoAutomatica,
  mesclarRecebimentosExcelEDemonstrativo, montarSqlDeletePreservandoTrabalhados,
  popularDeIntegFaturado, salvarJustificativaConciliacao,
} from "./faturamentoUnificadoService";
const dialect = new MySqlDialect();
const extrairSql = (q: any) => typeof q === "string" ? q : dialect.sqlToQuery(q).sql;
function mockConciliacao(faturamento: any[], excel: any[] = [], demonstrativo: any[] = [], preservados: any[] = []) {
  mockExecute.mockImplementation(async q => {
    const s = extrairSql(q);
    if (s.includes("information_schema.TABLES")) return [[{ nome: "recursos_glosa_justificativas" }]];
    if (s.includes("LIMIT 0")) return [[]];
    if (s.includes("FROM faturamento_unificado fu")) return [faturamento];
    if (s.includes("FROM recebimentos_excel re")) return [excel];
    if (s.includes("FROM demonstrativo d")) return [demonstrativo];
    if (s.includes("SELECT faturamentoUnificadoId")) return [preservados];
    if (/^\s*(DELETE|UPDATE)/.test(s)) return [{ affectedRows: 1 }];
    return [[]];
  });
}
const fat = (id: number, extra = {}) => ({ id, codigoItem: "10101012", codigoItemTuss: null,
  numeroGuia: "GUIA-SINTETICA", contaNumero: "CONTA-SINTETICA", pacienteNome: "BENEFICIARIO SINTETICO",
  carteiraBeneficiario: "CARTEIRA-SINTETICA", convenioId: 20, competencia: "2026-03",
  dataExecucao: "2026-03-01", valorFaturado: 150, quantidade: 1, ...extra });
const rec = (id: number, extra = {}) => ({ id, numeroGuia: "GUIA-SINTETICA", codigoItem: "10101012",
  nomeBeneficiario: "BENEFICIARIO SINTETICO", carteira: "CARTEIRA-SINTETICA", valorPago: 150,
  valorGlosa: 0, situacao: "PAGO", quantidade: 1, dataExecucao: "2026-03-01", ...extra });
describe("Melhorias Estruturais da Conciliação Cruzada — contrato corretiva220", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mockExecute.mockReset(); mockPoolQuery.mockReset(); mockCriarLoteRecurso.mockReset();
    mockExecute.mockResolvedValue([[]]); mockPoolQuery.mockResolvedValue([{ affectedRows: 1 }]);
  });
  it("usa R$0,05 como teto e bloqueia falsos conciliados em contas de alto valor", () => {
    expect(TOLERANCIA_CONCILIACAO_REAIS_PADRAO).toBe(0.05);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.96, valorGlosaExplicita: 0 })).toBe(true);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.94, valorGlosaExplicita: 0 })).toBe(false);
    expect(dentroToleranciaConciliacao({ valorFaturado: 50000, valorPago: 49550, valorGlosaExplicita: 0, toleranciaPercentual: 5 })).toBe(false);
    expect(dentroToleranciaConciliacao({ valorFaturado: 100, valorPago: 99.946 })).toBe(false);
  });
  it("classifica corte de R$450 em conta de R$50.000 como glosa_parcial", async () => {
    mockConciliacao([fat(1, { valorFaturado: 50000 })], [rec(100, { valorPago: 49550 })]);
    const res = await executarConciliacaoAutomatica({ estabelecimentoId: 1, competencia: "2026-03" });
    expect(res.totalConciliados).toBe(0); expect(res.totalGlosaParcial).toBe(1); expect(res.divergencias[0]?.diferenca).toBe(450);
    const consultas = mockExecute.mock.calls.map(([q]) => extrairSql(q));
    expect(consultas.findIndex(q => q.includes("FROM tabelasPreco"))).toBeLessThan(consultas.findIndex(q => q.includes("DELETE FROM conciliados_automatico")));
  });
  it("gera DELETE protegido por aceite, lote, justificativas e vínculo manual", () => {
    const s = montarSqlDeletePreservandoTrabalhados("WHERE estabelecimentoId = 7", true);
    for (const parte of ["AND NOT (", "COALESCE(glosaAceita, 0) = 1", "xmlRecursoLoteId IS NOT NULL", "statusRecursoItem IS NOT NULL", "metodoConciliacao = 'manual'", "recursos_glosa_justificativas"]) expect(s).toContain(parte);
  });
  it("não duplica faturado preservado nem reutiliza recebimento já vinculado", async () => {
    mockConciliacao([fat(10), fat(11)], [], [rec(777)], [{ faturamentoUnificadoId: 10, recebimentoId: 777,
      recebimentoOrigem: "demonstrativo", numeroGuia: "GUIA-SINTETICA", statusConciliacao: "conciliado" }]);
    const res = await executarConciliacaoAutomatica({ estabelecimentoId: 1, competencia: "2026-03" });
    expect(res.totalJaConciliados).toBe(1); expect(res.totalConciliados).toBe(0); expect(res.totalGlosaTotal).toBe(1);
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    const s = String(mockPoolQuery.mock.calls[0][0]); expect(s).toContain("(11,"); expect(s).not.toContain("(10,");
  });
  it("desduplica por data e ocorrência mantendo IDs reais das duas fontes", () => {
    const excel = [rec(50, { codigoItem: "60000635", valorPago: 420 })];
    const dem = [rec(50, { codigoItem: "60000635", valorPago: 420 }), rec(50, { codigoItem: "60000635", valorPago: 420, dataExecucao: "2026-03-02" }), rec(51, { codigoItem: "60000635", valorPago: 420 })];
    const { itens, demExtrasCount } = mesclarRecebimentosExcelEDemonstrativo(excel, dem);
    expect(demExtrasCount).toBe(2); expect(itens).toHaveLength(3);
    expect(itens.map(i => ({ id: i.id, uid: i._uid, data: i.dataExecucao }))).toEqual([
      { id: 50, uid: "excel:50", data: "2026-03-01" }, { id: 50, uid: "demonstrativo:50", data: "2026-03-02" }, { id: 51, uid: "demonstrativo:51", data: "2026-03-01" },
    ]);
  });
  it("prioriza mapeamento do hospital e restringe convênios ao hospital/global", async () => {
    mockExecute.mockImplementation(async q => extrairSql(q).includes("COUNT(*) as total") ? [[{ total: 5 }]] : [{ affectedRows: 1 }]);
    expect((await popularDeIntegFaturado(77, "2026-03")).total).toBe(5);
    const s = extrairSql(mockExecute.mock.calls[1][0]); expect(s).toContain("LEFT JOIN convenio_mapeamento cm");
    expect(s).toContain("cm.estabelecimentoId = ig.estabelecimento_id");
    expect(s).toContain("c.estabelecimentoId = ig.estabelecimento_id OR c.estabelecimentoId IS NULL");
  });
  it("justificativa sem transação disponível exige autor e não inicia IO", async () => {
    await expect(salvarJustificativaConciliacao({ estabelecimentoId: 10, conciliadoId: 555, userId: 42, justificativa: "Sintética" })).rejects.toThrow("Transação");
    expect(mockExecute).not.toHaveBeenCalled(); expect(mockPoolQuery).not.toHaveBeenCalled();
  });
  it("enviarGuiasConciliacaoParaLoteUnificado valida seleção antes de IO e delega ao criarLoteRecurso oficial", async () => {
    await expect(enviarGuiasConciliacaoParaLoteUnificado({ estabelecimentoId: 10, userId: 3 })).rejects.toThrow("Selecione");
    expect(mockExecute).not.toHaveBeenCalled();
    mockCriarLoteRecurso.mockResolvedValueOnce({ loteId: 901, numeroLote: "L20261122001" });
    mockExecute.mockImplementation(async (q: any) => {
      const s = extrairSql(q);
      if (s.includes("information_schema.TABLES")) return [[{ nome: "recursos_glosa_conciliacao_justificativas" }]];
      if (s.includes("LIMIT 0") || s.includes("LEFT JOIN conciliados_automatico ca")) return [[]];
      if (s.includes("FROM conciliados_automatico ca")) {
        return [[{ id: 55, convenioId: 20, convenio: "IPASGO", numeroGuia: "GUIA-SINTETICA", codigoItem: "10101012", descricaoItem: "Consulta", justificativaAtual: "Defesa contratual" }]];
      }
      return [[]];
    });
    const res = await enviarGuiasConciliacaoParaLoteUnificado({
      estabelecimentoId: 10,
      userId: 3,
      guias: ["GUIA-SINTETICA"],
      protocoloEnvio: "PROTOCOLO-SINTETICO",
    });
    expect(mockCriarLoteRecurso).toHaveBeenCalledWith(expect.objectContaining({
      convenioId: 20,
      estabelecimentoId: 10,
      userId: 3,
      conciliacaoIds: [55],
      protocoloEnvio: "PROTOCOLO-SINTETICO",
    }));
    expect(res.lotesCriados).toHaveLength(1);
    expect(res.lotesCriados[0].loteId).toBe(901);
  });
});

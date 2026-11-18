import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ execute: vi.fn(), enrich: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ execute: m.execute }), getRawPool: vi.fn() }));
vi.mock("./glosaContratualDemonstrativo", () => ({ enriquecerGlosaContratualDemonstrativo: m.enrich }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw new Error("REAL_IA_PROIBIDA"); }) }));
import { itensGlosadosDetalheGuiaDemonstrativo, itensGlosadosDetalhePorItemDemonstrativo, itensGlosadosDetalhePorMotivoDemonstrativo } from "./faturamentoUnificadoService";
const row = { id: 11, fonte: "demo", convenioId: "8", codigo: "X", dataExecucao: "2025-06-01", qtde: "0.000", valorFaturado: "0.30", valorPago: "0.10", valorGlosa: "0.20", valorRecurso: "0.00", glosaAceita: 1, classificacaoGlosa: "aceitar", justificativa: "manual", recursoId: 50, recursoStatus: "recurso_enviado", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };
beforeEach(() => { vi.clearAllMocks(); m.execute.mockResolvedValue([[row]]); m.enrich.mockImplementation(async (_db, _h, rows) => rows.map((r: any) => ({ ...r, classificacaoContrato: "indeterminado", valorRecursoSugeridoContrato: 0 }))); });
describe("PR184 integração mínima serviço", () => {
  it.each([
    ["guia", () => itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G" })],
    ["item", () => itensGlosadosDetalhePorItemDemonstrativo({ estabelecimentoId: 7, item: "X" })],
    ["motivo", () => itensGlosadosDetalhePorMotivoDemonstrativo({ estabelecimentoId: 7, codigoGlosa: "100" })],
  ] as const)("%s enriquece decimais brutos sem modificar decisões nem quantidade", async (_name, call) => {
    const result = await call(); expect(m.enrich).toHaveBeenCalledWith(expect.anything(), 7, [row]);
    expect(result[0]).toMatchObject({ qtde: "0.000", valorRecurso: 0, glosaAceita: true, classificacaoGlosa: "aceitar", justificativa: "manual", recursoId: 50, recursoStatus: "recurso_enviado", classificacaoContrato: "indeterminado", valorRecursoSugeridoContrato: 0 });
    expect(row.valorGlosa).toBe("0.20");
  });
  it("fallback do XML de envio não ganha comparativo nem botão por PK de resumo compartilhada", async () => {
    m.execute.mockResolvedValueOnce([[{ ...row, codigo: null }]]).mockResolvedValueOnce([[{ ...row, codigo: "X" }, { ...row, codigo: "Y" }]]);
    const result = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G" });
    expect(result).toHaveLength(2); expect(result.every(r => !("classificacaoContrato" in r))).toBe(true); expect(m.enrich).toHaveBeenCalledTimes(1);
  });
  it("decisão registrada não aciona fallback de uma PK-resumo", async () => {
    m.execute.mockResolvedValueOnce([[{ ...row, codigo: null }]]);
    const result = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G", decisaoAnalise: "aceitar" });
    expect(result).toHaveLength(1); expect(m.execute).toHaveBeenCalledTimes(1);
  });
});

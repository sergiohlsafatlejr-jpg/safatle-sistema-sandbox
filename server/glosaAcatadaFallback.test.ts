import { beforeEach, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const mocks = vi.hoisted(() => ({ execute: vi.fn(), getDb: vi.fn(), audit: vi.fn(), llm: vi.fn(), sync: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: vi.fn() }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.llm }));
vi.mock("./syncDemonstrativo", () => ({ syncDemonstrativoByArquivo: mocks.sync }));
vi.mock("./glosaContratualDemonstrativo", () => ({ enriquecerGlosaContratualDemonstrativo: mocks.audit }));
import { itensGlosadosDetalheGuiaDemonstrativo } from "./faturamentoUnificadoService";

const dialect = new MySqlDialect();
const queries: string[] = [];
const resumo = Object.freeze({ id: 4242, fonte: "demo", guia: "SYNTH-PK", codigo: null, convenioId: 8,
  valorFaturado: "30.00", valorPago: "0.00", valorGlosa: "30.00", valorRecurso: "30.00", glosaAceita: 0,
  glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" });
const xml = Object.freeze([
  Object.freeze({ id: "7101", fonte: "envio-informativo", guia: "SYNTH-PK", convenioId: 8, codigo: "XML-A", descricao: "Item XML A", tipo: "Taxa", qtde: 1, dataExecucao: "2026-02-03", valorFaturado: "10.00", valorPago: "0.00", valorGlosa: "10.00", valorRecurso: "10.00", glosaAceita: 0, codigoGlosa: "100", motivoGlosa: "Motivo da guia", justificativa: "Defesa da guia" }),
  Object.freeze({ id: "7102", fonte: "envio-informativo", guia: "SYNTH-PK", convenioId: 8, codigo: "XML-B", descricao: "Item XML B", tipo: "Material", qtde: 2, dataExecucao: "2026-02-04", valorFaturado: "20.00", valorPago: "0.00", valorGlosa: "20.00", valorRecurso: "20.00", glosaAceita: 0, codigoGlosa: "100", motivoGlosa: "Motivo da guia", justificativa: "Defesa da guia" }),
]);
const original = JSON.stringify({ resumo, xml });
beforeEach(() => {
  vi.clearAllMocks(); queries.length = 0;
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.audit.mockImplementation(async (_db, _hospital, rows) => rows);
  mocks.execute.mockImplementation(async q => {
    const text = dialect.sqlToQuery(q).sql; queries.push(text);
    expect(text.trim()).toMatch(/^SELECT\b/);
    expect(text).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|FOR UPDATE)\b/);
    if (text.includes("FROM faturamento_tiss ft")) {
      // Assert invertido da reprodução independente: agora a SQL usa a PK do XML.
      expect(text).toMatch(/SELECT\s+ft\.id as id, 'envio-informativo' as fonte/);
      expect(text).not.toMatch(/SELECT\s+4242 as id|recursosGlosa|\bSUM\(|\/\s*COUNT/);
      expect(text).toContain("0 as valorPago");
      expect(text).toContain("COALESCE(ft.valor_faturado, ft.valor_unitario * ft.quantidade, 0) as valorFaturado");
      expect(text).toContain("COALESCE(ft.valor_faturado, ft.valor_unitario * ft.quantidade, 0) as valorGlosa");
      expect(text).toContain("WHERE ft.numero_guia_prestador = 'SYNTH-PK'");
      expect(text).toContain("AND ft.estabelecimentoId = 7");
      return [xml];
    }
    return [[resumo]];
  });
});
it("REGRESSÃO P2: dois IDs XML distintos, informativos, sem copiar PK nem pagamento/rateio do resumo", async () => {
  const rows = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, convenioId: 8, guia: "SYNTH-PK" });
  expect(rows).toHaveLength(2);
  expect(rows.map(r => r.id)).toEqual([7101, 7102]);
  expect(rows.every(r => r.id !== resumo.id && r.fonte === "envio-informativo" && r.somenteLeitura === true)).toBe(true);
  rows.forEach((r, i) => {
    expect(r).toMatchObject({ ...xml[i], id: Number(xml[i].id), valorFaturado: Number(xml[i].valorFaturado), valorPago: 0, valorGlosa: Number(xml[i].valorGlosa), valorRecurso: Number(xml[i].valorRecurso), glosaAceita: false, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao", somenteLeitura: true });
    expect(r).not.toHaveProperty("recursoId");
    expect(r).not.toHaveProperty("resumoId");
  });
  expect(JSON.stringify({ resumo, xml })).toBe(original);
  expect(resumo).toMatchObject({ valorGlosa: "30.00", glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" });
  expect(mocks.execute).toHaveBeenCalledTimes(2); expect(mocks.llm).not.toHaveBeenCalled(); expect(mocks.sync).not.toHaveBeenCalled();
  console.log("REGRESSAO_P2_CORRIGIDA", JSON.stringify({ ids: rows.map(r => r.id), fontes: rows.map(r => r.fonte), somenteLeitura: rows.map(r => r.somenteLeitura), codigos: rows.map(r => r.codigo), glosaAcatada: rows.map(r => r.glosaAcatadaValor), resumoOriginal: resumo.valorGlosa }));
});
it("mapper impõe fonte informativa e somenteLeitura mesmo diante de campos conflitantes do mock", async () => {
  mocks.execute.mockImplementationOnce(async q => { queries.push(dialect.sqlToQuery(q).sql); return [[resumo]]; })
    .mockImplementationOnce(async q => { queries.push(dialect.sqlToQuery(q).sql); return [[{ ...xml[0], fonte: "demo", somenteLeitura: false, glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" }]]; });
  const rows = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, convenioId: 8, guia: "SYNTH-PK" });
  expect(rows[0]).toMatchObject({ id: 7101, fonte: "envio-informativo", somenteLeitura: true, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao", valorPago: 0 });
});
it.each([{ decisaoAnalise: "recursar" as const }, { decisaoAnalise: "aceitar" as const }, { decisao: "aceita" as const }])("filtro %j conserva o resumo demo real, sem expandir fallback", async filtro => {
  const rows = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, convenioId: 8, guia: "SYNTH-PK", ...filtro });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: 4242, fonte: "demo", valorGlosa: 30, glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" });
  expect(rows[0]).not.toHaveProperty("somenteLeitura");
  expect(mocks.execute).toHaveBeenCalledTimes(1);
  expect(queries[0]).not.toContain("faturamento_tiss");
});

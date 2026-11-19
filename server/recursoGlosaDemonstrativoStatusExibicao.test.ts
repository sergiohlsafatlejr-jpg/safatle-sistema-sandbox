import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), getDb: vi.fn(), rawPool: vi.fn(), llm: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: mocks.rawPool }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.llm }));
import { itensGlosadosDemonstrativo } from "./faturamentoUnificadoService";

type Agrupamento = "guia" | "item" | "motivo";
type Fixture = {
  classificacaoGlosa: string | null;
  estabelecimentoId: number;
  convenioId: number;
  pagamento: string;
  descricao: string;
  valorGlosa: number;
};
const agrupamentos: Agrupamento[] = ["guia", "item", "motivo"];
const scope = {
  estabelecimentoId: 7, convenioId: 8,
  competencia: "2026-01", competencias: ["2026-02", "2026-03"],
  dataPagto: "2026-01-01", datasPagto: ["2026-02-03", "2026-03-04"],
  busca: "O'X", page: 2, pageSize: 10,
};
const base: Omit<Fixture, "classificacaoGlosa"> = {
  estabelecimentoId: 7, convenioId: 8, pagamento: "2026-02-03", descricao: "O'X", valorGlosa: 10,
};
const legacyResumo = {
  totalItens: "7", totalGuias: "2", totalValorFaturado: "170.50", totalValorPago: "70.25",
  totalValorGlosa: "100.25", totalValorRecurso: "35.75", totalValorAceite: "14.50",
  totalValorNaoTrabalhado: "50.00", totalItensAnalisados: "3",
  totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: "0",
  totalItensAcatamentoSemComprovacao: "7", totalItensAcatamentoAmbiguo: "0", totalItensAcatamentoInvalido: "0",
};
const expectedResumo = {
  totalItens: 7, totalGuias: 2, totalValorFaturado: 170.5, totalValorPago: 70.25,
  totalValorGlosa: 100.25, totalValorRecurso: 35.75, totalValorAceite: 14.5,
  totalValorNaoTrabalhado: 50, totalItensAnalisados: 3, percentualAnalise: 42.86,
  totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0,
  totalItensAcatamentoSemComprovacao: 7, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0,
};
function legacyItem(agrupamento: Agrupamento, statusRecurso: string) {
  const common = { glosaAcatadaValor: "0.00", qtdGlosasAcatadas: 0, convenio: "Convênio sintético", itensGlosados: "7", valorFaturado: "170.50", valorPago: "70.25", valorGlosa: "100.25" };
  if (agrupamento === "guia") return { ...common, guia: "G-1", paciente: "Fixture sintética", protocolo: "P-1", lote: "L-1", carteirinha: "C-1", valorRecursado: "65.50", valorGlosaAceita: "14.50", statusRecurso };
  if (agrupamento === "item") return { ...common, codigo: "4030", descricao: "Item sintético", tipo: "Procedimento", justificativasPreenchidas: null };
  return { ...common, codigoGlosa: "100", motivoGlosa: "Motivo sintético", justificativasPreenchidas: null };
}
function sqlText(query: any): string { return query.queryChunks[0].value[0]; }
const queries = () => mocks.execute.mock.calls.map(([q]) => sqlText(q));

// Avaliador de fixture em memória, NÃO banco nem homologação do dialeto SQL.
// Os predicados/projeções são extraídos do SELECT efetivamente emitido.
function selectedRows(text: string, fixtures: Fixture[]) {
  const hospital = Number(text.match(/d\.estabelecimentoId = (\d+)/)![1]);
  const convenio = Number(text.match(/d\.convenio_id = (\d+)/)![1]);
  const months = text.match(/DATE_FORMAT\(d\.data_pagamento, '%Y-%m'\) IN \(([^)]+)\)/)![1];
  const days = text.match(/DATE_FORMAT\(d\.data_pagamento, '%Y-%m-%d'\) IN \(([^)]+)\)/)![1];
  const search = text.match(/d\.descricao_item LIKE '%((?:''|[^'])*)%'/)![1].replace(/''/g, "'");
  const decision = text.match(/AND d\.classificacao_glosa = '(recursar|aceitar)'/)?.[1];
  expect(text).toContain("AND d.valor_glosa > 0");
  return fixtures.filter(r => r.estabelecimentoId === hospital && r.convenioId === convenio
    && months.includes(`'${r.pagamento.slice(0, 7)}'`) && days.includes(`'${r.pagamento}'`)
    && r.descricao.includes(search) && r.valorGlosa > 0 && (!decision || r.classificacaoGlosa === decision));
}
function decisionCounts(text: string, rows: Fixture[]) {
  const result: Record<string, number> = {};
  for (const alias of ["qtdDecisaoRecursar", "qtdDecisaoAceitar"]) {
    const match = text.match(new RegExp(`SUM\\(CASE u\\.classificacaoGlosa WHEN '([^']+)' THEN 1 ELSE 0 END\\) as ${alias}`));
    expect(match, `projeção de ${alias}`).not.toBeNull();
    result[alias] = rows.filter(r => r.classificacaoGlosa === match![1]).length;
  }
  expect(text).toContain("SUM(CASE WHEN u.classificacaoGlosa IS NULL OR u.classificacaoGlosa NOT IN ('recursar', 'aceitar') THEN 1 ELSE 0 END) as qtdSemDecisao");
  result.qtdSemDecisao = rows.filter(r => r.classificacaoGlosa === null || !["recursar", "aceitar"].includes(r.classificacaoGlosa)).length;
  return result;
}
function installFixture(agrupamento: Agrupamento, decisions: (string | null)[], status = "Pendente") {
  const fixtures: Fixture[] = decisions.map(classificacaoGlosa => ({ ...base, classificacaoGlosa }));
  // Sentinelas fora de cada dimensão: nunca participam das contagens.
  fixtures.push(...[
    { estabelecimentoId: 9 }, { convenioId: 9 }, { pagamento: "2026-01-03" },
    { pagamento: "2026-02-04" }, { descricao: "fora da busca" }, { valorGlosa: 0 },
  ].map(extra => ({ ...base, classificacaoGlosa: "recursar", ...extra })));
  mocks.execute.mockImplementation(async query => {
    const text = sqlText(query);
    expect(text.trim()).toMatch(/^SELECT\b/);
    const rows = selectedRows(text, fixtures);
    if (text.includes("as totalItens,")) return [[{ ...legacyResumo }]];
    if (text.startsWith("SELECT COUNT(DISTINCT")) return [[{ total: "11" }]];
    return [[{ ...legacyItem(agrupamento, status), ...decisionCounts(text, rows) }]];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.execute.mockImplementation(async q => sqlText(q).includes("as totalItens,") ? [[{ totalItens: 0, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0 }]] : [[]]);
});
afterEach(() => {
  for (const text of queries()) expect(text.trim()).toMatch(/^SELECT\b/);
  expect(queries().join("\n")).not.toMatch(/\b(ALTER|CREATE|DROP|TRUNCATE|INSERT|UPDATE|DELETE)\b/);
  expect(mocks.rawPool).not.toHaveBeenCalled();
  expect(mocks.llm).not.toHaveBeenCalled();
});

const scenarios = [
  { name: "Sim / recursar", decisions: Array(7).fill("recursar"), counts: [7, 0, 0], status: "Pendente" },
  { name: "Não / aceitar", decisions: Array(7).fill("aceitar"), counts: [0, 7, 0], status: "Pendente" },
  { name: "mistura de Sim, Não e ausência", decisions: ["recursar", "aceitar", "recursar", "aceitar", null, "auto_recursar", "auto_aceitar"], counts: [2, 2, 3], status: "Iniciado" },
  { name: "não classificado, null e outros valores", decisions: [null, null, "", "auto_recursar", "auto_aceitar", "desconhecido", "pendente"], counts: [0, 0, 7], status: "Finalizado" },
];
describe("contagens de decisão somente para exibição", () => {
  for (const agrupamento of agrupamentos) {
    it.each(scenarios)(`${agrupamento}: $name preserva integralmente valores, KPIs, status e paginação`, async scenario => {
      installFixture(agrupamento, scenario.decisions, scenario.status);
      const result = await itensGlosadosDemonstrativo({ ...scope, agrupamento });
      const [qtdDecisaoRecursar, qtdDecisaoAceitar, qtdSemDecisao] = scenario.counts;
      expect(result).toEqual({
        items: [{ ...legacyItem(agrupamento, scenario.status), qtdDecisaoRecursar, qtdDecisaoAceitar, qtdSemDecisao }],
        total: 11, page: 2, pageSize: 10, totalPages: 2, resumo: expectedResumo,
      });
      expect(queries()).toHaveLength(3);
      expect(queries()[0]).toContain("LIMIT 10 OFFSET 10");
      expect(qtdDecisaoRecursar + qtdDecisaoAceitar + qtdSemDecisao).toBe(7);
    });
    it.each(["recursar", "aceitar"] as const)(`${agrupamento}: contagens respeitam o filtro atual %s, sem contar o grupo inteiro`, async decisaoAnalise => {
      installFixture(agrupamento, scenarios[2].decisions);
      const result = await itensGlosadosDemonstrativo({ ...scope, agrupamento, decisaoAnalise });
      expect(result.items[0]).toMatchObject({ qtdDecisaoRecursar: decisaoAnalise === "recursar" ? 2 : 0,
        qtdDecisaoAceitar: decisaoAnalise === "aceitar" ? 2 : 0, qtdSemDecisao: 0 });
      for (const text of queries()) expect(text).toContain(`AND d.classificacao_glosa = '${decisaoAnalise}'`);
    });
  }
});

describe("SQL do demonstrativo preservando recorte, joins e projeções de aceite/decisão", () => {
  it.each(agrupamentos)("%s: mantém recorte por estabelecimento, contagens de decisão e expressão unificada de aceite", async agrupamento => {
    await itensGlosadosDemonstrativo({ ...scope, agrupamento, decisaoAnalise: "aceitar" });
    expect(queries()).toHaveLength(3);
    for (const sql of queries()) {
      expect(sql).toContain("d.estabelecimentoId = 7");
      expect(sql).toContain("d.convenio_id = 8");
      expect(sql).toContain("AND d.classificacao_glosa = 'aceitar'");
    }
    // Count preserva filtros, mas não precisa projetar os cálculos financeiros.
    // Lista e resumo continuam obrigados à expressão unificada de aceite.
    for (const index of [0, 2]) {
      expect(queries()[index]).toContain("COALESCE(d.glosa_aceita, 0) = 1 OR COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar', 'auto_aceitar')");
    }
    expect(queries()[1]).toContain("FROM demonstrativo d WHERE");
    expect(queries()[1]).not.toMatch(/\bJOIN\b|glosaAcatada|rg_ac/);
    expect(queries()[0]).toContain("qtdDecisaoRecursar");
    expect(queries()[0]).toContain("qtdDecisaoAceitar");
    expect(queries()[0]).toContain("qtdSemDecisao");
  });
});

import { readFileSync } from "node:fs";
import Decimal from "decimal.js";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  camposGlosaAcatada, camposGlosaAcatadaAgrupada, resumoGlosaAcatada,
  sqlGlosaAcatadaDemonstrativo, SQL_GLOSA_ACATADA_AGRUPADA, SQL_GLOSA_ACATADA_RESUMO, MOTIVOS_GLOSA_ACATADA_1A1_SQL,
} from "./glosaAcatadaDemonstrativo";
import { montarFiltroDecisaoDemonstrativoSql } from "../shared/recursoGlosaDemonstrativoFiltros";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), execute: vi.fn(), llm: vi.fn(), sync: vi.fn(), audit: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: vi.fn() }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.llm }));
vi.mock("./syncDemonstrativo", () => ({ syncDemonstrativoByArquivo: mocks.sync }));
vi.mock("./glosaContratualDemonstrativo", () => ({ enriquecerGlosaContratualDemonstrativo: mocks.audit }));
import * as service from "./faturamentoUnificadoService";

const dialect = new MySqlDialect();
const sqlText = (q: any) => dialect.sqlToQuery(q).sql;
const queries = () => mocks.execute.mock.calls.map(([q]) => sqlText(q));
const emptyResumo = {
  totalItens: 0, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0,
  totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0,
};
const scope = { estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02", "2026-03"], datasPagto: ["2026-02-03", "2026-03-04"] };
const detailCalls = [
  ["guia", (extra = {}) => service.itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "SYNTH", ...extra })],
  ["item", (extra = {}) => service.itensGlosadosDetalhePorItemDemonstrativo({ ...scope, item: "X", ...extra })],
  ["motivo", (extra = {}) => service.itensGlosadosDetalhePorMotivoDemonstrativo({ ...scope, codigoGlosa: "100", ...extra })],
] as const;
const item = { id: 1, fonte: "demo", guia: "SYNTH", codigo: "X", convenioId: 8,
  valorFaturado: "100.00", valorPago: "80.00", valorGlosa: "20.00", valorRecurso: "20.00",
  glosaAceita: 0, glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.audit.mockImplementation(async (_db, _hospital, rows) => rows);
  mocks.execute.mockImplementation(async q => sqlText(q).includes("as totalItens,") ? [[emptyResumo]] : [[]]);
});
afterEach(() => {
  for (const q of queries()) expect(q.trim()).toMatch(/^SELECT\b/);
  expect(queries().join("\n")).not.toMatch(/\b(ALTER|CREATE|DROP|TRUNCATE|INSERT|UPDATE|DELETE|FOR UPDATE)\b/);
  expect(mocks.llm).not.toHaveBeenCalled(); expect(mocks.sync).not.toHaveBeenCalled();
});

function assertProofSql(text: string) {
  const { join, colunas } = sqlGlosaAcatadaDemonstrativo();
  // O WHERE interno de candidatos varia pelo recorte; o join manual e os CASEs não.
  expect(text).toContain(join.split("LEFT JOIN (")[0]);
  expect(text).toContain(colunas);
  expect(text).toContain("WHEN d.recurso_id IS NULL THEN 'sem_comprovacao'");
  expect(text).toContain("WHEN rg_ac.status = 'cancelado' THEN 'sem_comprovacao'");
  expect(text).toContain("rg_ac.valorRecebido > 0 AND rg_ac.dataPagamento IS NOT NULL THEN 'paga'");
  // {0,1} mantém a mesma validação monetária sem introduzir um falso bind
  // no transporte mysql2.query. As guardas de valor/status/escopo são iguais.
  expect(text).toContain("'^[0-9]{1,8}([.][0-9]{1,2}){0,1}$'");
  expect(text).toContain("DAY(rg_ac.dataPagamento) > DAY(LAST_DAY(rg_ac.dataPagamento))");
  const exists = [...text.matchAll(/EXISTS \(SELECT 1 FROM demonstrativo d_ac_outro\s+WHERE ([^)]+)\)/g)];
  // Novas colunas de fonte/data/confirmação repetem o mesmo CASE; nenhuma
  // cópia pode perder a guarda global original, nem restringi-la ao recorte.
  expect(exists).toHaveLength(13);
  for (const match of exists) expect(match[1]).toBe("d_ac_outro.recurso_id = d.recurso_id AND d_ac_outro.id <> d.id");
  expect(text).not.toMatch(/MIN\(|\/\s*COUNT/);
  const paymentSql = sqlGlosaAcatadaDemonstrativo().colunas;
  expect(paymentSql).not.toMatch(/valorRecuperado|valor_pago|classificacao_glosa|glosa_aceita|justificativa|respostaConvenio/);
  expect(paymentSql).toContain("go_ac.estado_nota = 'valida'");
  expect(text).toContain("dn.classificacao_motivo");
}

describe("SELECTs de pagamento e recorte", () => {
  for (const agrupamento of ["guia", "item", "motivo"] as const) {
    it.each([undefined, "recursar", "aceitar"] as const)(`${agrupamento}: filtros coesos e ambiguidade global com decisão análise %s`, async decisaoAnalise => {
      await service.itensGlosadosDemonstrativo({ ...scope, agrupamento, decisaoAnalise, busca: "O'X", page: 2, pageSize: 10 });
      expect(queries()).toHaveLength(3);
      for (const [i, q] of queries().entries()) {
        if (i === 1) expect(q).not.toMatch(/\bJOIN\b|glosaAcatada|FROM \(/);
        else assertProofSql(q);
        expect(q).toContain("d.estabelecimentoId = 7 AND d.convenio_id = 8");
        expect(q).toContain("IN ('2026-02', '2026-03')");
        expect(q).toContain("IN ('2026-02-03', '2026-03-04')");
        expect(q).toContain("LIKE '%O''X%'");
        if (decisaoAnalise) expect(q).toContain(`AND d.classificacao_glosa = '${decisaoAnalise}'`);
      }
      expect(queries()[0]).toContain(SQL_GLOSA_ACATADA_AGRUPADA);
      expect(queries()[2]).toContain(SQL_GLOSA_ACATADA_RESUMO);
      expect(queries()[0]).toContain("LIMIT 10 OFFSET 10");
      expect(queries()[2]).not.toContain("LIMIT");
    });
    it.each(["todos", "recursar", "aceita", "pendente"] as const)(`${agrupamento}: decisão apresentação %s não entra no KPI`, async decisao => {
      await service.itensGlosadosDemonstrativo({ ...scope, agrupamento, decisao, decisaoAnalise: "recursar" });
      const filtro = montarFiltroDecisaoDemonstrativoSql(decisao);
      if (filtro) {
        expect(queries()[0]).toContain(filtro); expect(queries()[1]).toContain(filtro);
        expect(queries()[2]).not.toContain(filtro);
      }
      for (const q of queries()) expect(q).toContain("AND d.classificacao_glosa = 'recursar'");
    });
  }
  for (const [name, call] of detailCalls) {
    it(`${name}: join por PK/identidade conserva linhas e valores originais`, async () => {
      mocks.execute.mockResolvedValue([[{ ...item, glosaAcatadaValor: "0.10", glosaAcatadaSituacao: "paga" }, { ...item, id: 2 }]]);
      const result = await call({ decisaoAnalise: "aceitar", decisao: "aceita" });
      expect(result).toHaveLength(2); expect(result.map(r => r.id)).toEqual([1, 2]);
      expect(result[0]).toMatchObject({ valorPago: 80, valorGlosa: 20, valorRecurso: 20, glosaAcatadaValor: "0.10", glosaAcatadaSituacao: "paga" });
      expect(queries()).toHaveLength(1); assertProofSql(queries()[0]);
      expect(queries()[0]).toContain("AND d.classificacao_glosa = 'aceitar'");
      expect(queries()[0]).toContain(montarFiltroDecisaoDemonstrativoSql("aceita"));
      expect(queries()[0]).not.toMatch(/\bDISTINCT\b|GROUP BY/);
    });
    it(`${name}: falha SQL não se torna zero`, async () => {
      mocks.execute.mockRejectedValue(new Error("SYNTH_SQL_FAILED"));
      await expect(call()).rejects.toThrow("SYNTH_SQL_FAILED"); expect(mocks.audit).not.toHaveBeenCalled();
    });
    it(`${name}: contrato ausente não se torna zero`, async () => {
      mocks.execute.mockResolvedValue([[{ ...item, glosaAcatadaValor: undefined }]]);
      await expect(call()).rejects.toThrow("contrato de leitura inválido"); expect(mocks.audit).not.toHaveBeenCalled();
    });
  }
  it("arrays vazios preservam Todas com hospital obrigatório", async () => {
    await service.itensGlosadosDemonstrativo({ estabelecimentoId: 7, competencias: [], datasPagto: [], agrupamento: "guia" });
    for (const [i, q] of queries().entries()) {
      expect(q).toContain("d.estabelecimentoId = 7"); expect(q).not.toContain("DATE_FORMAT(d.data_pagamento");
      if (i === 1) expect(q).not.toMatch(/\bJOIN\b|glosaAcatada|FROM \(/); else assertProofSql(q);
    }
  });
  it("competência e data singulares preservam o filtro original", async () => {
    await service.itensGlosadosDemonstrativo({ estabelecimentoId: 7, convenioId: 8, competencia: "2026-02", dataPagto: "2026-02-03", agrupamento: "guia" });
    for (const q of queries()) { expect(q).toContain("DATE_FORMAT(d.data_pagamento, '%Y-%m') IN ('2026-02')"); expect(q).toContain("DATE_FORMAT(d.data_pagamento, '%Y-%m-%d') IN ('2026-02-03')"); }
  });
  it.each([{ estabelecimentoId: 0 }, { convenioId: -1 }, { competencias: ["2026-13"] }, { datasPagto: ["2026-02-29"] }])("entrada inválida %j falha antes do banco", async extra => {
    await expect(service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia", ...extra })).rejects.toThrow(); expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("banco indisponível é erro explícito", async () => {
    mocks.getDb.mockResolvedValue(null);
    await expect(service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia" })).rejects.toThrow("Database não disponível");
  });
  it("falha SQL no resumo é erro explícito", async () => {
    mocks.execute.mockImplementation(async q => { if (sqlText(q).includes("as totalItens,")) throw new Error("SYNTH_SQL_FAILED"); return [[]]; });
    await expect(service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia" })).rejects.toThrow("SYNTH_SQL_FAILED");
  });
  it("fallback XML nunca repete recebimento nem rateia o resumo", async () => {
    mocks.execute.mockResolvedValueOnce([[{ ...item, codigo: null, glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" }]])
      .mockResolvedValueOnce([[{ ...item, id: 701, fonte: "envio-informativo", codigo: "A", glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" }, { ...item, id: 702, fonte: "envio-informativo", codigo: "B" }]]);
    const result = await service.itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "SYNTH" });
    expect(result).toHaveLength(2);
    for (const row of result) expect(row).toMatchObject({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" });
    expect(queries()[1]).toContain("FROM faturamento_tiss ft"); expect(queries()[1]).not.toContain("recursosGlosa");
  });
});

// Avaliador de fixtures dos predicados emitidos: NÃO executa banco nem homologa SQL.
// Assertions acima vinculam o avaliador à identidade, status, valor/data e EXISTS reais.
type Demo = { id: number; recursoId: number | null; hospital: number; convenio: number; guia: string; codigo: string; data: string; decisao: string; descricao: string; valorGlosa: string };
type Recurso = { id: number; hospital: number; convenio: number; guia: string; codigo: string; status: string | null; recebido: unknown; pagamento: string | null };
const demo: Demo = { id: 1, recursoId: 10, hospital: 7, convenio: 8, guia: "SYNTH", codigo: "X", data: "2026-02-03", decisao: "recursar", descricao: "BUSCA", valorGlosa: "20.00" };
const recurso: Recurso = { id: 10, hospital: 7, convenio: 8, guia: "SYNTH", codigo: "X", status: "deferido", recebido: "7.50", pagamento: "2026-02-04 15:00:00" };
function fixtureProof(d: Demo, all: Demo[], resources: Recurso[]) {
  const zero = (glosaAcatadaSituacao: string) => ({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao });
  if (d.recursoId === null) return zero("sem_comprovacao");
  const r = resources.find(r => r.id === d.recursoId && r.hospital === d.hospital && r.convenio === d.convenio && r.guia === d.guia && r.codigo === d.codigo);
  if (!r || !d.guia.trim() || !d.codigo.trim()) return zero("registro_invalido");
  if (r.status === "cancelado") return zero("sem_comprovacao");
  if (!r.status || !["rascunho", "pendente_envio", "enviado", "em_analise", "deferido", "deferido_parcial", "indeferido"].includes(r.status)) return zero("registro_invalido");
  if (all.some(o => o.recursoId === d.recursoId && o.id !== d.id)) return zero("vinculo_ambiguo");
  if (r.recebido !== null && (typeof r.recebido !== "string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(r.recebido))) return zero("registro_invalido");
  if (r.pagamento !== null) {
    const date = r.pagamento.slice(0, 10); const parsed = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || Number(date.slice(0, 4)) < 1000) return zero("registro_invalido");
  }
  if (r.recebido !== null && new Decimal(r.recebido as string).gt(0) && r.pagamento !== null) return { glosaAcatadaValor: new Decimal(r.recebido as string).toFixed(2), glosaAcatadaSituacao: "paga" };
  return zero("sem_comprovacao");
}

describe("cenários sintéticos de recebimento manual (mock dos predicados SQL)", () => {
  it.each([
    ["deferido sem recebimento", { recebido: null }, "sem_comprovacao"],
    ["aprovado sem data", { pagamento: null }, "sem_comprovacao"],
    ["zero com data", { recebido: "0.00" }, "sem_comprovacao"],
    ["ambos ausentes", { recebido: null, pagamento: null }, "sem_comprovacao"],
    ["negativo", { recebido: "-1.00" }, "registro_invalido"],
    ["malformado", { recebido: "pago" }, "registro_invalido"],
    ["vírgula", { recebido: "1,25" }, "registro_invalido"],
    ["expoente", { recebido: "1e2" }, "registro_invalido"],
    ["três casas", { recebido: "1.001" }, "registro_invalido"],
    ["fora DECIMAL(10,2)", { recebido: "100000000.00" }, "registro_invalido"],
    ["data zero", { pagamento: "0000-00-00 00:00:00" }, "registro_invalido"],
    ["data impossível", { pagamento: "2026-02-30 00:00:00" }, "registro_invalido"],
    ["data vazia", { pagamento: "" }, "registro_invalido"],
    ["cancelado pago", { status: "cancelado" }, "sem_comprovacao"],
    ["status inválido", { status: "pago" }, "registro_invalido"],
    ["status nulo", { status: null }, "registro_invalido"],
  ] as const)("%s", async (_name, extra, situacao) => {
    const proof = fixtureProof(demo, [demo], [{ ...recurso, ...extra }]);
    mocks.execute.mockImplementation(async q => { assertProofSql(sqlText(q)); return [[{ ...item, ...proof }]]; });
    const rows = await detailCalls[1][1](); expect(rows[0]).toMatchObject({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: situacao });
  });
  it.each(["rascunho", "pendente_envio", "enviado", "em_analise", "deferido", "deferido_parcial", "indeferido"])("status %s não substitui prova de pagamento nem a impede", status => {
    const result = fixtureProof(demo, [demo], [{ ...recurso, status }]); expect(camposGlosaAcatada(result)).toEqual({ glosaAcatadaValor: "7.50", glosaAcatadaSituacao: "paga" });
  });
  it.each(["hospital", "convenio", "guia", "codigo", "id"] as const)("divergência %s não atribui recebimento", key => {
    const other = { ...recurso, [key]: typeof recurso[key] === "number" ? 99 : "OTHER" };
    expect(fixtureProof(demo, [demo], [other])).toEqual({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "registro_invalido" });
  });
  it("sem recurso direto nunca usa candidato por identidade ou texto", () => {
    expect(fixtureProof({ ...demo, recursoId: null }, [demo], [recurso])).toEqual({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" });
  });
  it.each([{ data: "2025-01-01" }, { hospital: 99 }, { convenio: 99 }, { guia: "OUTSIDE" }, { codigo: "OTHER" }, { decisao: "aceitar" }, { descricao: "FORA" }, { valorGlosa: "0.00" }])("segunda referência fora do recorte %j bloqueia globalmente", extra => {
    const other = { ...demo, id: 2, ...extra };
    expect(fixtureProof(demo, [demo, other], [recurso])).toEqual({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo" });
  });
  it("reimportação repetida bloqueia as duas linhas: sem MIN nem rateio", () => {
    const all = [demo, { ...demo, id: 2 }];
    for (const d of all) expect(fixtureProof(d, all, [recurso])).toEqual({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo" });
  });
  it("pagamento parcial conserva valor recebido exato, não valor da glosa", () => {
    expect(fixtureProof(demo, [demo], [{ ...recurso, recebido: "0.01" }]).glosaAcatadaValor).toBe("0.01");
    expect(fixtureProof(demo, [demo], [{ ...recurso, recebido: "99999999.99" }]).glosaAcatadaValor).toBe("99999999.99");
  });
  it("SQL não exige aprovação/status deferido para recebimento existente", () => {
    const text = sqlGlosaAcatadaDemonstrativo().colunas;
    expect(text).not.toMatch(/status\s*=\s*'deferido'|valorRecuperado|respostaConvenio|observacoesPagamento/);
  });
});

describe("catálogo descritivo de motivos 1:1", () => {
  it("catálogo duplicado não pode multiplicar recebimento em detalhe ou grupo motivo", async () => {
    await service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "motivo" });
    expect(queries()[0]).toContain(`LEFT JOIN ${MOTIVOS_GLOSA_ACATADA_1A1_SQL} mg ON`);
    mocks.execute.mockClear();
    await detailCalls[1][1]();
    expect(queries()[0]).toContain(`LEFT JOIN ${MOTIVOS_GLOSA_ACATADA_1A1_SQL} mg ON`);
    expect(queries()[0]).toContain(`LEFT JOIN ${MOTIVOS_GLOSA_ACATADA_1A1_SQL} mg2 ON`);
    expect(MOTIVOS_GLOSA_ACATADA_1A1_SQL).toContain("m_ac_outro.codigo = m_ac.codigo AND m_ac_outro.id <> m_ac.id");
    expect(MOTIVOS_GLOSA_ACATADA_1A1_SQL).not.toMatch(/MIN\(|MAX\(|LIMIT|GROUP BY/);
  });
});

describe("contrato, precisão e cobertura", () => {
  it.each([undefined, null, "", "NaN", "Infinity", "-0.01", "0.001", "1e2", "1,25", 0.1])("valor de driver inválido %j é indisponibilidade", glosaAcatadaValor => {
    expect(() => camposGlosaAcatada({ glosaAcatadaValor, glosaAcatadaSituacao: "paga" })).toThrow("contrato de leitura inválido");
  });
  it.each([undefined, null, "pago", "aprovada"])("situação inválida %j é indisponibilidade", glosaAcatadaSituacao => {
    expect(() => camposGlosaAcatada({ glosaAcatadaValor: "1.00", glosaAcatadaSituacao })).toThrow();
  });
  it.each(["sem_comprovacao", "vinculo_ambiguo", "registro_invalido"])("%s exige zero, nunca pagamento", glosaAcatadaSituacao => {
    expect(camposGlosaAcatada({ glosaAcatadaValor: "0", glosaAcatadaSituacao }).glosaAcatadaValor).toBe("0.00");
    expect(() => camposGlosaAcatada({ glosaAcatadaValor: "1.00", glosaAcatadaSituacao })).toThrow();
  });
  it("paga exige valor positivo e limite vigente do recurso", () => {
    expect(() => camposGlosaAcatada({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "paga" })).toThrow();
    expect(() => camposGlosaAcatada({ glosaAcatadaValor: "100000000.00", glosaAcatadaSituacao: "paga" })).toThrow();
  });
  it("somatório SQL explicitamente DECIMAL e retorno string sem float", () => {
    expect(SQL_GLOSA_ACATADA_AGRUPADA).toContain("SUM(CAST(u.glosaAcatadaValor AS DECIMAL(10,2)))");
    expect(SQL_GLOSA_ACATADA_RESUMO).toContain("SUM(CAST(u.glosaAcatadaValor AS DECIMAL(10,2)))");
    const huge = "9007199254740993.21";
    expect(camposGlosaAcatadaAgrupada({ glosaAcatadaValor: huge, qtdGlosasAcatadas: 999999999, itensGlosados: 999999999 }).glosaAcatadaValor).toBe(huge);
    expect(camposGlosaAcatada({ glosaAcatadaValor: "00000001.2", glosaAcatadaSituacao: "paga" }).glosaAcatadaValor).toBe("1.20");
  });
  it.each([{}, [], null, undefined, [emptyResumo, emptyResumo]])("resumo ausente/contêiner malformado %j não é zero aprovado", rows => { expect(() => resumoGlosaAcatada(rows)).toThrow(); });
  it("resumo vazio real contém todos campos e cobertura zero", () => {
    expect(resumoGlosaAcatada([emptyResumo])).toEqual({ totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0 });
  });
  it("contagens cobrem todas linhas, inclusive sem recurso e inválidas", async () => {
    const r = { ...emptyResumo, totalItens: "5", totalValorGlosaAcatada: "0.30", totalItensGlosaAcatada: "2", totalItensAcatamentoSemComprovacao: "1", totalItensAcatamentoAmbiguo: "1", totalItensAcatamentoInvalido: "1" };
    mocks.execute.mockImplementation(async q => {
      const text = sqlText(q);
      if (text.includes("as totalItens,")) return [[r]];
      if (text.startsWith("SELECT COUNT(DISTINCT")) return [[{ total: 1 }]];
      return [[{ guia: "SYNTH", itensGlosados: 5, glosaAcatadaValor: "0.30", qtdGlosasAcatadas: "2" }]];
    });
    const result = await service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia" });
    expect(result.items[0]).toMatchObject({ glosaAcatadaValor: "0.30", qtdGlosasAcatadas: 2 });
    expect(result.resumo).toMatchObject({ totalValorGlosaAcatada: "0.30", totalItensGlosaAcatada: 2, totalItensAcatamentoSemComprovacao: 1, totalItensAcatamentoAmbiguo: 1, totalItensAcatamentoInvalido: 1 });
  });
  it.each([{ totalItens: 1 }, { totalValorGlosaAcatada: undefined }, { totalItensGlosaAcatada: -1 }, { totalItensAcatamentoAmbiguo: "1.1" }, { totalItensAcatamentoInvalido: Number.MAX_SAFE_INTEGER + 1 }])("resumo inconsistente %j falha fechado", extra => { expect(() => resumoGlosaAcatada([{ ...emptyResumo, ...extra }])).toThrow(); });
  it("grupo com valor sem contagem, pago acima de itens e valor numérico falha fechado", () => {
    for (const r of [{ glosaAcatadaValor: "1.00", qtdGlosasAcatadas: 0, itensGlosados: 1 }, { glosaAcatadaValor: "1.00", qtdGlosasAcatadas: 2, itensGlosados: 1 }, { glosaAcatadaValor: 0.1, qtdGlosasAcatadas: 1, itensGlosados: 1 }]) expect(() => camposGlosaAcatadaAgrupada(r)).toThrow();
  });
  it("leitura não chama serviços de escrita, IA, ERP, exportação ou armazenamento", () => {
    const source = readFileSync(new URL("./faturamentoUnificadoService.ts", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("export async function itensGlosadosDemonstrativo("), source.indexOf("/**\n * Salvar justificativa de recurso no demonstrativo"));
    expect(body).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|invokeLLM|syncDemonstrativo|upload|exportarPlanilha|verificarGuiaFinalizadaECriarRecursos)\b/);
    const helper = readFileSync(new URL("./glosaAcatadaDemonstrativo.ts", import.meta.url), "utf8");
    expect(helper).not.toMatch(/\b(getDb|execute|fetch|setInterval|setTimeout|writeFile|invokeLLM)\(/);
  });
});

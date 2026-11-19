import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { montarFiltroDecisaoAnaliseDemonstrativoSql, type DecisaoAnaliseDemonstrativo } from "../shared/recursoGlosaDemonstrativoDecisao";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), getDb: vi.fn(), llm: vi.fn(), sync: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: vi.fn() }));
vi.mock("./_core/llm", () => ({ invokeLLM: mocks.llm }));
vi.mock("./syncDemonstrativo", () => ({ syncDemonstrativoByArquivo: mocks.sync }));
import {
  itensGlosadosDemonstrativo,
  itensGlosadosDetalheGuiaDemonstrativo,
  itensGlosadosDetalhePorItemDemonstrativo,
  itensGlosadosDetalhePorMotivoDemonstrativo,
} from "./faturamentoUnificadoService";

function sqlText(query: any): string { return query.queryChunks[0].value[0]; }
const queries = () => mocks.execute.mock.calls.map(([q]) => sqlText(q));
const pagamentoSemComprovacao = { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" };
const resumoPagamentoSemComprovacao = (totalItens: number) => ({
  totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0,
  totalItensAcatamentoSemComprovacao: totalItens, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0,
});
const scope = { estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02", "2026-03"], datasPagto: ["2026-02-03", "2026-03-04"] };
const details = [
  { name: "guia", run: (extra: any) => itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "G-1", ...extra }) },
  { name: "item", run: (extra: any) => itensGlosadosDetalhePorItemDemonstrativo({ ...scope, item: "4030", ...extra }) },
  { name: "motivo", run: (extra: any) => itensGlosadosDetalhePorMotivoDemonstrativo({ ...scope, codigoGlosa: "100", ...extra }) },
];
const reads = [
  { name: "lista", run: (extra: any) => itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia", ...extra }) },
  ...details,
];
const decisions = [undefined, "recursar", "aceitar"] as const;
const classificationFields = [
  ["classificacao_glosa", "classificacaoGlosa"], ["classificacao_motivo", "classificacaoMotivo"],
  ["motivo_aceite", "motivoAceite"], ["data_aceite", "dataAceite"],
];

// Avaliador sintético dos predicados emitidos, não um banco/validação física de SQL.
const fixtures = ["recursar", "aceitar", null, "auto_recursar", "auto_aceitar", "recursar"].map((decision, i) => ({
  ...pagamentoSemComprovacao, id: i + 11, estabelecimentoId: 7, convenioId: 8, pagamento: "2026-02-03", guia: "G-1", codigo: "4030",
  codigoGlosa: "100", protocolo: `P-${i}`, lote: `L-${i}`, classificacaoGlosa: decision,
  classificacaoMotivo: `Orientação ${i}`, motivoAceite: decision === "aceitar" ? "Motivo registrado" : null,
  dataAceite: decision === "aceitar" ? "2026-11-13" : null,
  justificativa: null, glosaAceita: 0, valorFaturado: "20", valorPago: "10", valorGlosa: "10", valorRecurso: "10",
}));
const outside = [
  { ...fixtures[0], id: 80, estabelecimentoId: 9 }, { ...fixtures[0], id: 81, convenioId: 9 },
  { ...fixtures[0], id: 82, pagamento: "2026-01-03" }, { ...fixtures[0], id: 83, pagamento: "2026-02-04" },
  { ...fixtures[0], id: 84, valorGlosa: "0" },
];
function syntheticExecute(q: unknown) {
  const text = sqlText(q);
  const decision = text.match(/AND d\.classificacao_glosa = '(recursar|aceitar)'/)?.[1];
  const incluiDecisaoAceite = text.includes("COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar', 'auto_aceitar')");
  const rows = [...fixtures, ...outside].filter(r => r.estabelecimentoId === 7 && r.convenioId === 8
    && ["2026-02", "2026-03"].includes(r.pagamento.slice(0, 7))
    && ["2026-02-03", "2026-03-04"].includes(r.pagamento)
    && Number(r.valorGlosa) > 0 && (!decision || r.classificacaoGlosa === decision))
    .map(r => {
      const aceitaPorDecisao = incluiDecisaoAceite && (r.classificacaoGlosa === "aceitar" || r.classificacaoGlosa === "auto_aceitar");
      const glosaAceita = r.glosaAceita === 1 || aceitaPorDecisao ? 1 : 0;
      return {
        ...r,
        glosaAceita,
        valorRecurso: glosaAceita ? "0" : r.valorRecurso,
      };
    });
  const totalValorAceite = rows.reduce((acc, r) => acc + (r.glosaAceita ? Number(r.valorGlosa) : 0), 0);
  const totalValorNaoTrabalhado = rows.reduce((acc, r) => acc + (r.glosaAceita ? 0 : Number(r.valorGlosa)), 0);
  const totalItensAnalisados = rows.filter(r => r.glosaAceita === 1).length;
  if (text.includes("as totalItens,")) return [[{ ...resumoPagamentoSemComprovacao(rows.length), totalItens: rows.length, totalGuias: rows.length ? 1 : 0,
    totalValorFaturado: rows.length * 20, totalValorPago: rows.length * 10, totalValorGlosa: rows.length * 10,
    totalValorRecurso: 0, totalValorAceite, totalValorNaoTrabalhado, totalItensAnalisados }]];
  if (text.startsWith("SELECT COUNT(DISTINCT")) return [[{ total: rows.length ? 1 : 0 }]];
  if (text.includes("GROUP BY u.guia")) return [[{
    glosaAcatadaValor: "0.00", qtdGlosasAcatadas: 0, guia: "G-1", itensGlosados: rows.length, valorGlosa: rows.length * 10,
    valorRecursado: totalValorNaoTrabalhado, valorGlosaAceita: totalValorAceite,
    statusRecurso: totalItensAnalisados === 0 ? "Pendente" : totalItensAnalisados === rows.length ? "Finalizado" : "Iniciado",
  }]];
  return [rows];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.execute.mockImplementation(async q => sqlText(q).includes("as totalItens,") ? [[{ totalItens: 0, ...resumoPagamentoSemComprovacao(0) }]] : [[]]);
});
afterEach(() => {
  for (const text of queries()) expect(text.trim()).toMatch(/^SELECT\b/);
  expect(queries().join("\n")).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)\b/);
  expect(mocks.llm).not.toHaveBeenCalled();
  expect(mocks.sync).not.toHaveBeenCalled();
});

describe("decisão registrada: schema dedicado", () => {
  it("omite o predicado somente para undefined e aceita apenas os dois estados explícitos", () => {
    expect(montarFiltroDecisaoAnaliseDemonstrativoSql(undefined)).toBe("");
    expect(montarFiltroDecisaoAnaliseDemonstrativoSql("recursar")).toBe(" AND d.classificacao_glosa = 'recursar'");
    expect(montarFiltroDecisaoAnaliseDemonstrativoSql("aceitar")).toBe(" AND d.classificacao_glosa = 'aceitar'");
  });
  for (const read of reads) {
    it.each([null, "", "Sim", "Não", "auto_recursar", "auto_aceitar", "recursar' OR 1=1 --", ["recursar"]])(
      `${read.name}: rejeita decisão inválida %j antes de abrir banco`, async decisaoAnalise => {
        await expect(read.run({ decisaoAnalise })).rejects.toThrow();
        expect(mocks.getDb).not.toHaveBeenCalled();
      },
    );
  }
});

describe("predicado coeso em lista/COUNT/KPIs e três detalhes", () => {
  for (const agrupamento of ["guia", "item", "motivo"] as const) {
    it.each(decisions)(`lista ${agrupamento}: classificação estrita %s nos três SELECTs`, async decisaoAnalise => {
      await itensGlosadosDemonstrativo({ ...scope, agrupamento, decisaoAnalise, busca: "O'X", page: 2, pageSize: 10 });
      expect(queries()).toHaveLength(3);
      expect(queries()[0]).toContain("LIMIT 10 OFFSET 10");
      for (const [i, text] of queries().entries()) {
        expect(text).toContain("d.estabelecimentoId = 7 AND d.convenio_id = 8");
        expect(text).toContain("IN ('2026-02', '2026-03')");
        expect(text).toContain("IN ('2026-02-03', '2026-03-04')");
        expect(text).toContain("LIKE '%O''X%'");
        if (decisaoAnalise) expect(text).toContain(`AND d.classificacao_glosa = '${decisaoAnalise}'`);
        else expect(text).not.toContain("AND d.classificacao_glosa");
        // DEM-02: vínculo explícito evita multiplicar origens e exige a mesma identidade.
        if (i === 1) expect(text).not.toMatch(/\bJOIN\b|glosaAcatada|FROM \(/);
        else {
          expect(text).toContain("LEFT JOIN recursosGlosa rg_d ON rg_d.id = d.recurso_id");
          expect(text).toContain("rg_d.guiaNumero = d.numero_guia AND rg_d.codigoProcedimento = d.codigo_item");
          expect(text).toContain("rg_d.estabelecimentoId = d.estabelecimentoId AND rg_d.convenioId = d.convenio_id");
          expect(text).toContain("rg_d.status <> 'cancelado'");
        }
        expect(text).not.toContain("classificacaoGlosa =");
      }
    });
  }
  for (const read of details) {
    it.each(decisions)(`${read.name}: mesmo filtro, PK e projeção para %s`, async decisaoAnalise => {
      mocks.execute.mockImplementation(syntheticExecute);
      const rows = await read.run({ decisaoAnalise });
      expect(rows.map((r: any) => r.id)).toEqual(decisaoAnalise === "recursar" ? [11, 16] : decisaoAnalise === "aceitar" ? [12] : [11, 12, 13, 14, 15, 16]);
      expect(queries()).toHaveLength(1);
      for (const [column, alias] of classificationFields) expect(queries()[0]).toContain(`d.${column} as ${alias}`);
      expect(queries()[0]).toContain("d.id, 'demo' as fonte");
      expect(queries()[0]).not.toMatch(/\b(DISTINCT|MAX\(|faturamento_tiss|recebimentos_excel)\b/);
      // Recebimento manual: o novo JOIN legítimo deve seguir somente PK + identidade.
      expect(queries()[0].match(/LEFT JOIN recursosGlosa/g)).toHaveLength(1);
      expect(queries()[0]).toContain("LEFT JOIN recursosGlosa rg_ac ON rg_ac.id = d.recurso_id");
      expect(queries()[0]).toContain("rg_ac.guiaNumero = d.numero_guia AND rg_ac.codigoProcedimento = d.codigo_item");
      expect(queries()[0]).toContain("rg_ac.estabelecimentoId = d.estabelecimentoId AND rg_ac.convenioId = d.convenio_id");
      expect(queries()[0]).toContain("WHEN rg_ac.status = 'cancelado' THEN 'sem_comprovacao'");
      expect(queries()[0]).toContain("d_ac_outro.recurso_id = d.recurso_id AND d_ac_outro.id <> d.id");
      expect(queries()[0]).not.toMatch(/GROUP BY|MIN\(|JOIN demonstrativo d_ac_outro/);
      for (const r of rows) {
        const ehAceite = r.classificacaoGlosa === "aceitar" || r.classificacaoGlosa === "auto_aceitar";
        expect(r).toMatchObject({
          justificativa: null,
          glosaAceita: ehAceite,
          valorRecurso: ehAceite ? 0 : 10,
          valorGlosa: 10,
          valorPago: 10,
          valorFaturado: 20,
        });
        expect(r.classificacaoMotivo).toBe(fixtures.find(f => f.id === r.id)!.classificacaoMotivo);
      }
      if (decisaoAnalise === "aceitar") expect(rows[0]).toMatchObject({ motivoAceite: "Motivo registrado", dataAceite: "2026-11-13", glosaAceita: true, valorRecurso: 0 });
    });
  }
  it.each(decisions)("cabeçalho e KPIs levam decisão aceitar/auto_aceitar para glosa aceita e valor recurso zero (%s)", async decisaoAnalise => {
    mocks.execute.mockImplementation(syntheticExecute);
    const result = await itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia", decisaoAnalise });
    const count = decisaoAnalise === "recursar" ? 2 : decisaoAnalise === "aceitar" ? 1 : 6;
    const aceiteQtd = decisaoAnalise === "recursar" ? 0 : decisaoAnalise === "aceitar" ? 1 : 2;
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({
      itensGlosados: count,
      valorGlosa: count * 10,
      valorGlosaAceita: aceiteQtd * 10,
      valorRecursado: (count - aceiteQtd) * 10,
    });
    expect(result.resumo).toMatchObject({
      totalItens: count,
      totalValorGlosa: count * 10,
      totalValorRecurso: 0,
      totalValorAceite: aceiteQtd * 10,
      totalValorNaoTrabalhado: (count - aceiteQtd) * 10,
      totalItensAnalisados: aceiteQtd,
    });
    const text = queries().join("\n");
    expect(text).toContain("COALESCE(d.glosa_aceita, 0) = 1 OR COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar', 'auto_aceitar')");
  });
});

describe("multiplicidade e fallback", () => {
  it.each(details)("$name preserva divergências operacionais e valores originais sem preencher defesa pela orientação", async read => {
    mocks.execute.mockResolvedValue([[
      { ...fixtures[0], classificacaoGlosa: "recursar", justificativa: "Defesa preexistente", glosaAceita: 1, valorRecurso: "3.75",
        classificacaoMotivo: null, motivoAceite: null, dataAceite: null },
      { ...fixtures[1], classificacaoGlosa: "aceitar", justificativa: "Defesa antiga", glosaAceita: 0, valorRecurso: "2.50" },
    ]]);
    const rows = await read.run({ decisaoAnalise: "recursar" });
    expect(rows[0]).toMatchObject({ classificacaoGlosa: "recursar", justificativa: "Defesa preexistente", glosaAceita: true, valorRecurso: 3.75,
      classificacaoMotivo: null, motivoAceite: null, dataAceite: null });
    expect(rows[1]).toMatchObject({ classificacaoGlosa: "aceitar", justificativa: "Defesa antiga", glosaAceita: false, valorRecurso: 2.5 });
    // Este mock testa apenas o mapeamento pós-SELECT; a exclusão pela SQL é coberta acima.
  });
  it.each(details)("$name preserva PKs e linhas repetidas sem Map/deduplicação", async read => {
    mocks.execute.mockResolvedValue([[fixtures[0], fixtures[5], fixtures[0]]]);
    const rows = await read.run({ decisaoAnalise: "recursar" });
    expect(rows.map((r: any) => r.id)).toEqual([11, 16, 11]);
    expect(rows.map((r: any) => r.protocolo)).toEqual(["P-0", "P-5", "P-0"]);
  });
  it.each(["recursar", "aceitar"] as DecisaoAnaliseDemonstrativo[])("%s mantém uma PK resumo sem consultar envio", async decisaoAnalise => {
    const summary = { ...fixtures[0], id: 100, codigo: null, classificacaoGlosa: decisaoAnalise };
    mocks.execute.mockResolvedValue([[summary]]);
    const rows = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G-1", decisaoAnalise });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 100, codigo: null, classificacaoGlosa: decisaoAnalise });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(queries()[0]).not.toContain("faturamento_tiss");
  });
  it("sem parâmetro preserva fallback legado sem espalhar os quatro campos sobre itens de envio", async () => {
    mocks.execute.mockResolvedValueOnce([[{ ...fixtures[0], id: 100, codigo: null }]])
      .mockResolvedValueOnce([[{ id: 701, fonte: "envio-informativo", codigo: "A", valorFaturado: "4", valorPago: "0", valorGlosa: "4", valorRecurso: "4" },
        { id: 702, fonte: "envio-informativo", codigo: "B", valorFaturado: "6", valorPago: "0", valorGlosa: "6", valorRecurso: "6" }]]);
    const rows = await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G-1" });
    expect(rows).toHaveLength(2);
    expect(queries()[1]).toContain("FROM faturamento_tiss ft");
    for (const [, alias] of classificationFields) expect(queries()[1]).not.toContain(alias);
    expect(rows[0]).not.toHaveProperty("classificacaoGlosa");
  });
  it.each(reads)("$name retorna vazio sem fallback se a decisão não encontra itens", async read => {
    await read.run({ decisaoAnalise: "aceitar" });
    expect(queries().join("\n")).not.toContain("faturamento_tiss");
  });
});

describe("recorte seguro e limites preservados", () => {
  it.each(reads)("$name rejeita hospital, convênio, calendário e arrays inválidos antes do banco", async read => {
    for (const extra of [{ estabelecimentoId: 0 }, { convenioId: -1 }, { competencias: ["2026-13"] }, { datasPagto: ["2026-02-29"] }]) {
      await expect(read.run({ ...extra, decisaoAnalise: "recursar" })).rejects.toThrow();
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("arrays vazios preservam Todas nas dimensões, sem remover decisão ou hospital", async () => {
    await itensGlosadosDemonstrativo({ estabelecimentoId: 7, competencias: [], datasPagto: [], agrupamento: "guia", decisaoAnalise: "recursar" });
    for (const text of queries()) {
      expect(text).toContain("d.estabelecimentoId = 7");
      expect(text).toContain("AND d.classificacao_glosa = 'recursar'");
      expect(text).not.toContain("DATE_FORMAT(d.data_pagamento");
    }
  });
  it("chaves textuais escapadas e SEM_CODIGO mantêm predicados distintos", async () => {
    await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G'1", decisaoAnalise: "recursar" });
    await itensGlosadosDetalhePorItemDemonstrativo({ estabelecimentoId: 7, item: "I'1", decisaoAnalise: "recursar" });
    await itensGlosadosDetalhePorMotivoDemonstrativo({ estabelecimentoId: 7, codigoGlosa: "M'1", decisaoAnalise: "recursar" });
    await itensGlosadosDetalhePorMotivoDemonstrativo({ estabelecimentoId: 7, codigoGlosa: "SEM_CODIGO", decisaoAnalise: "recursar" });
    expect(queries()[0]).toContain("d.numero_guia = 'G''1'");
    expect(queries()[1]).toContain("d.codigo_item = 'I''1'");
    expect(queries()[2]).toContain("= 'M''1'");
    expect(queries()[3]).toContain("IS NULL AND d.valor_glosa > 0 AND d.classificacao_glosa = 'recursar'");
  });
  it("as quatro leituras não têm chamadas de escrita, criação, exportação, upload, sync ou IA", () => {
    const source = readFileSync(new URL("./faturamentoUnificadoService.ts", import.meta.url), "utf8");
    const readings = source.slice(source.indexOf("export async function itensGlosadosDemonstrativo("), source.indexOf("export async function salvarJustificativaDemonstrativo("));
    expect(readings).not.toMatch(/\b(INSERT|UPDATE|DELETE|invokeLLM|syncDemonstrativo|verificarGuiaFinalizadaECriarRecursos|upload|exportarPlanilha)\b/);
    expect(readings).not.toMatch(/\bSET\s/);
    const shared = readFileSync(new URL("../shared/recursoGlosaDemonstrativoFiltros.ts", import.meta.url), "utf8");
    expect(shared).not.toContain("decisaoAnalise");
  });
});

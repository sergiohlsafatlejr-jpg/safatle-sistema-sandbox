import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { readFileSync } from "node:fs";
import { decisaoDemonstrativoSchema, decisaoApresentacaoDemonstrativoSql, montarFiltroDecisaoDemonstrativoSql } from "../shared/recursoGlosaDemonstrativoFiltros";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), execute: vi.fn() }));
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: vi.fn() }));
import * as service from "./faturamentoUnificadoService";
const dialect = new MySqlDialect();
const queries = () => mocks.execute.mock.calls.map(([q]) => dialect.sqlToQuery(q));
const scope = { estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02"], datasPagto: ["2026-02-03"] };
const list = (extra = {}) => service.itensGlosadosDemonstrativo({ ...scope, agrupamento: "guia", ...extra });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.getDb.mockResolvedValue({ execute: mocks.execute });
  mocks.execute.mockImplementation(async q => {
    const text = dialect.sqlToQuery(q).sql;
    if (text.includes("as totalItens,")) return [[{ totalItens: 4, totalGuias: 1, totalValorGlosa: 400, totalValorRecurso: 100, totalValorAceite: 200, totalValorNaoTrabalhado: 100, totalItensAnalisados: 2 }]];
    if (text.startsWith("SELECT COUNT(DISTINCT")) return [[{ total: 1 }]];
    return [[]];
  });
});
describe("PR194 — filtro de apresentação, não andamento operacional", () => {
  it.each(["todos", "recursar", "aceita", "pendente"] as const)("schema e SQL %s são fechados e resumo conserva escopo", async decisao => {
    expect(decisaoDemonstrativoSchema.parse(decisao)).toBe(decisao);
    const result = await list({ decisao, busca: "SINTÉTICO" });
    const sqls = queries().map(q => q.sql);
    for (const sql of sqls) {
      expect(sql).toContain("d.estabelecimentoId = 7");
      expect(sql).toContain("d.convenio_id = 8");
      expect(sql).toContain("'2026-02'");
      expect(sql).toContain("'2026-02-03'");
      expect(sql).toContain("%SINTÉTICO%");
      expect(sql.trim()).toMatch(/^SELECT/);
    }
    const filter = montarFiltroDecisaoDemonstrativoSql(decisao);
    if (filter) {
      expect(sqls[0]).toContain(filter);
      expect(sqls[1]).toContain(filter);
      expect(sqls[2]).not.toContain(filter);
    }
    expect(result.resumo).toMatchObject({ totalItens: 4, totalValorGlosa: 400, totalValorRecurso: 100, totalValorAceite: 200, totalValorNaoTrabalhado: 100 });
    expect(sqls[2]).toContain("u.decisaoStatus = 'recursar'");
    expect(sqls[2]).toContain("u.decisaoStatus = 'pendente'");
    expect(sqls[0]).toContain("WHEN rg_d.id IS NOT NULL THEN 'recurso_criado'");
    expect(sqls[0]).not.toContain("WHEN d.classificacao_glosa = 'recursar' THEN 'recurso_criado'");
  });
  it("conferência estrita Sim/Não permanece separada e não recebe novo filtro no KPI", async () => {
    await list({ decisaoAnalise: "recursar", decisao: "pendente" });
    for (const { sql } of queries()) expect(sql).toContain("AND d.classificacao_glosa = 'recursar'");
    expect(queries()[2].sql).not.toContain(montarFiltroDecisaoDemonstrativoSql("pendente"));
  });
  it.each(["guia", "item", "motivo"] as const)("detalhe %s usa o filtro e nunca substitui defesa por orientação", async name => {
    if (name === "guia") await service.itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "SYNTH", decisao: "aceita" });
    if (name === "item") await service.itensGlosadosDetalhePorItemDemonstrativo({ ...scope, item: "SYNTH", decisao: "aceita" });
    if (name === "motivo") await service.itensGlosadosDetalhePorMotivoDemonstrativo({ ...scope, codigoGlosa: "100", decisao: "aceita" });
    expect(queries()[0].sql).toContain(montarFiltroDecisaoDemonstrativoSql("aceita"));
    expect(queries()[0].sql).toContain("d.justificativa_recurso as justificativa");
    expect(queries()[0].sql).toContain("d.classificacao_motivo as classificacaoMotivo");
    expect(queries()[0].sql).toContain("THEN 0");
  });
  it("resumo XML de envio não fabrica decisões individuais sob filtro", async () => {
    mocks.execute.mockResolvedValue([[{ id: 1, codigo: null, valorGlosa: 10, valorPago: 0, valorFaturado: 10, valorRecurso: 10 }]]);
    await service.itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "SYNTH", decisao: "recursar" });
    expect(mocks.execute).toHaveBeenCalledTimes(1);
    expect(queries()[0].sql).not.toContain("FROM faturamento_tiss");
  });
  it.each(["Sim", "aceitar", "recurso_criado", "' OR 1=1", null, 1])("entrada inválida %s falha antes de DB", async decisao => {
    await expect(list({ decisao })).rejects.toThrow();
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("SQL de decisão dá prioridade conservadora a aceites e valida alias", () => {
    const sql = decisaoApresentacaoDemonstrativoSql();
    expect(sql).toContain("glosa_aceita, 0) = 1 OR");
    expect(sql.indexOf("THEN 'aceita'")).toBeLessThan(sql.indexOf("THEN 'recursar'"));
    expect(() => decisaoApresentacaoDemonstrativoSql("d;DROP")).toThrow();
  });
});
describe("PR194 — Excel e mutações", () => {
  it("exporta decisão/motivo reais, separa orientação/defesa, zera aceitas e preserva recorte", async () => {
    mocks.execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[
      { guia: "SYNTH-A", valorGlosa: 10, valorRecursado: 10, glosaAceita: 1, decisaoStatus: "aceita", motivoAceite: "Sugestão sintética", orientacaoAnalise: "Orientação — não defesa", justificativa: "Defesa antiga" },
      { guia: "SYNTH-B", valorGlosa: 20, valorRecursado: 20, glosaAceita: 0, decisaoStatus: "recursar", orientacaoAnalise: "Orientação Sim", justificativa: "" },
    ]]);
    const result = await service.exportarPlanilhaRecursoDemonstrativo({ ...scope, decisao: "todos" });
    expect(result.dados[0]).toMatchObject({ "Decisão": "Glosa Aceita", "Motivo do Aceite": "Sugestão sintética", "Valor Recursado": 0, "Justificativa para o pagamento": "Defesa antiga", "Orientação da análise (não é defesa)": "Orientação — não defesa" });
    expect(result.dados[1]).toMatchObject({ "Decisão": "A Recursar", "Motivo do Aceite": "", "Justificativa para o pagamento": "" });
    expect(result.totais).toMatchObject({ totalValorGlosado: 30, totalValorRecursado: 20 });
    expect(queries()[1].params).toContain(7); expect(queries()[1].params).toContain(8);
  });
  it("exportação filtrada conserva apenasRecursados como defesa preenchida, não somente orientação", async () => {
    await service.exportarPlanilhaRecursoDemonstrativo({ ...scope, decisao: "recursar", apenasRecursados: true });
    const sql = queries()[1].sql;
    expect(sql).toContain(montarFiltroDecisaoDemonstrativoSql("recursar").slice(5));
    expect(sql).toContain("d.justificativa_recurso IS NOT NULL");
    expect(sql).toContain("NOT (COALESCE(d.glosa_aceita, 0) = 1 OR");
  });
  it("defesa explícita sincroniza motivo e preserva status terminal/FK; apagá-la não revoga decisão importada", async () => {
    await service.salvarJustificativaDemonstrativo(1, "Defesa nova", "demo", 7);
    expect(queries()[0].sql).toContain("classificacao_motivo = 'Defesa nova'");
    expect(queries()[0].sql).toContain("WHEN recurso_status IN ('recurso_enviado', 'recurso_deferido', 'recurso_indeferido') THEN recurso_status");
    expect(queries()[0].sql).toContain("WHERE id = 1 AND estabelecimentoId = 7");
    mocks.execute.mockClear();
    await service.salvarJustificativaDemonstrativo(1, "", "demo", 7);
    expect(queries()[0].sql).not.toContain("classificacao_motivo = NULL");
    expect(queries()[0].sql).not.toContain("classificacao_glosa = 'pendente'");
  });
  it.each([true, false])("aceite bidirecional %s conserva status terminal em individual e lote", async aceita => {
    mocks.execute.mockResolvedValue([{ affectedRows: 2 }, []]);
    await service.marcarGlosaAceitaDemonstrativo(1, aceita, "Sintético", "demo", 7);
    const result = await service.marcarGlosaAceitaEmLoteDemonstrativo([{ id: 1, fonte: "demo" }, { id: 2, fonte: "demo" }], aceita, "Sintético", 7);
    expect(result.affected).toBe(2);
    for (const { sql } of queries()) {
      expect(sql).toContain("WHEN recurso_status IN ('recurso_enviado', 'recurso_deferido', 'recurso_indeferido') THEN recurso_status");
      expect(sql).toContain("estabelecimentoId = 7");
      expect(sql).toContain(aceita ? "classificacao_glosa = 'aceitar'" : "THEN 'recursar'");
    }
  });
  it("cinco projeções XML têm fallback, sem substituir seleção/status/reserva por Sim", () => {
    const db = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
    for (const name of ["getDetalhesLoteRecurso", "getRecursosAgrupadosPorConvenio", "getRecursosDoConvenio", "getRecursosLoteParaExportacao", "gerarXmlsRecursoGlosaPorProtocolo"]) {
      const start = db.indexOf(`export async function ${name}(`);
      const end = db.indexOf("\nexport async function ", start + 1);
      const body = db.slice(start, end > 0 ? end : undefined);
      expect(body).toMatch(/CASE WHEN (?:d\.)?justificativa_recurso IS NULL THEN NULLIF\(TRIM\((?:d\.)?classificacao_motivo\), ''\) ELSE TRIM\((?:d\.)?justificativa_recurso\) END/);
      expect(body).not.toContain("classificacao_glosa IN ('recursar', 'auto_recursar')");
      if (name.includes("Convenio")) {
        expect(body).toContain("d.recurso_status = 'recurso_criado'");
        expect(body).toContain("d.recurso_id IS NULL");
        expect(body).toContain("COALESCE(d.glosa_aceita, 0) = 0");
        expect(body).toContain("NOT IN ('aceitar', 'auto_aceitar')");
      }
    }
  });
});

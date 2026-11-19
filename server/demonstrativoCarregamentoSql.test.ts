import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { normalizarRecorteRecursoGlosaDemonstrativo, montarRecorteRecursoGlosaDemonstrativoSql } from "../shared/recursoGlosaDemonstrativoFiltros";
import { sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";
import { sqlGlosaAcatadaOrientacaoJoin } from "./glosaAcatadaOrientacao";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
const m = vi.hoisted(() => ({ execute: vi.fn(), enrich: vi.fn() }));
vi.mock("./db", () => ({ getDb: async () => ({ execute: m.execute }), getRawPool: vi.fn() }));
vi.mock("./glosaContratualDemonstrativo", () => ({ enriquecerGlosaContratualDemonstrativo: m.enrich }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw new Error("REAL_IA_PROIBIDA"); }) }));
vi.mock("./syncDemonstrativo", () => ({ syncDemonstrativoByArquivo: vi.fn(() => { throw new Error("SYNC_PROIBIDO"); }) }));
import * as service from "./faturamentoUnificadoService";
const dialect = new MySqlDialect();
const text = (q: any) => dialect.sqlToQuery(q).sql;
const scope = { estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02", "2026-02"], datasPagto: ["2026-02-03"], protocolo: " d.busca ' \\ " };
const empty = { totalItens: 0, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 0 };
beforeEach(() => {
  vi.clearAllMocks(); m.enrich.mockImplementation(async (_db, _h, rows) => rows);
  m.execute.mockImplementation(async q => text(q).includes("as totalItens,") ? [[empty]] : [[]]);
});
function assertCandidates(q: string, s = scope) {
  expect(q).toContain(`FROM demonstrativo dn LEFT JOIN convenios cn ON cn.id = dn.convenio_id\n        WHERE ${montarRecorteRecursoGlosaDemonstrativoSql("dn", normalizarRecorteRecursoGlosaDemonstrativo(s))} AND (LOCATE(`);
  expect(q).toContain("dn.classificacao_motivo) > 0 OR LOCATE(");
  expect(q).not.toContain("dn.valor_glosa > 0");
  expect(q).toContain(") go_ac ON go_ac.id = d.id");
  const witnesses = [...q.matchAll(/EXISTS \(SELECT 1 FROM demonstrativo d_ac_outro\s+WHERE ([^)]+)\)/g)];
  expect(witnesses).toHaveLength(13);
  witnesses.forEach(w => expect(w[1]).toBe("d_ac_outro.recurso_id = d.recurso_id AND d_ac_outro.id <> d.id"));
  expect(q).toContain("o.estabelecimentoId = x.estabelecimentoId AND o.convenio_id = x.convenio_id");
  expect(q).not.toMatch(/o\.data_pagamento|o\.protocolo|d_ac_outro\.estabelecimentoId|c_outro\.id IN/);
}
describe("carregamento demonstrativo — shape mínimo e compatibilidade", () => {
  it.each(["guia", "item", "motivo"] as const)("%s: count direto conserva decisão, busca e recorte; financeiro mantém prova global", async agrupamento => {
    const busca = "d.numero_guia O'X";
    await service.itensGlosadosDemonstrativo({ ...scope, agrupamento, busca, decisaoAnalise: "recursar", decisao: "aceita", page: 2, pageSize: 10 });
    const qs = m.execute.mock.calls.map(([q]) => text(q)); expect(qs).toHaveLength(3);
    const [items, count, resumo] = qs;
    assertCandidates(items); assertCandidates(resumo);
    expect(count).not.toMatch(/\bJOIN\b|FROM \(|go_ac|rg_ac|glosaAcatada|\bEXISTS\b/);
    const key = agrupamento === "guia" ? "d.numero_guia" : agrupamento === "item" ? "d.codigo_item" : `COALESCE(${CODIGO_GLOSA_DEMONSTRATIVO_SQL("d")}, 'SEM_CODIGO')`;
    expect(count).toContain(`SELECT COUNT(DISTINCT ${key}) as total FROM demonstrativo d WHERE `);
    qs.forEach(q => {
      expect(q).toContain(montarRecorteRecursoGlosaDemonstrativoSql("d", normalizarRecorteRecursoGlosaDemonstrativo(scope)));
      expect(q).toContain("AND d.classificacao_glosa = 'recursar'");
      expect(q).toContain("LIKE '%d.numero_guia O''X%'"); // literal nunca vira dn.numero_guia
    });
    expect(items).toContain(") = 'aceita'"); expect(count).toContain(") = 'aceita'"); expect(resumo).not.toContain(") = 'aceita'");
    expect(items).toContain("LIMIT 10 OFFSET 10"); expect(resumo).not.toContain("LIMIT");
  });
  it.each([
    () => service.itensGlosadosDetalheGuiaDemonstrativo({ ...scope, guia: "d.guia'" }),
    () => service.itensGlosadosDetalhePorItemDemonstrativo({ ...scope, item: "d.item'" }),
    () => service.itensGlosadosDetalhePorMotivoDemonstrativo({ ...scope, codigoGlosa: "SEM_CODIGO" }),
  ])("cada detalhe propaga recorte normalizado sem recortar testemunhas", async call => {
    await call(); expect(m.execute).toHaveBeenCalledTimes(1); assertCandidates(text(m.execute.mock.calls[0][0]));
  });
  it.each([0, -1, "7 OR 1=1", null, NaN])("helper revalida hospital inválido %j", estabelecimentoId => {
    const invalid = { ...normalizarRecorteRecursoGlosaDemonstrativo(scope), estabelecimentoId } as any;
    expect(() => sqlGlosaAcatadaOrientacaoJoin(invalid)).toThrow(); expect(() => sqlGlosaAcatadaDemonstrativo(invalid)).toThrow();
  });
  it("helper revalida arrays e protocolo, sem depender das flags tipadas", () => {
    const normalized = normalizarRecorteRecursoGlosaDemonstrativo(scope);
    for (const extra of [{ competencias: ["2026-13"] }, { datasPagto: ["2026-02-30"] }, { recebimentoIds: [0] }, { protocolo: " " }]) {
      expect(() => sqlGlosaAcatadaDemonstrativo({ ...normalized, ...extra })).toThrow();
    }
  });
  it("default global mantém prefixos privados, wrapper Unicode e contrato manual, sem filtro monetário", () => {
    const before = sqlGlosaAcatadaDemonstrativo();
    const scoped = sqlGlosaAcatadaDemonstrativo(normalizarRecorteRecursoGlosaDemonstrativo({ estabelecimentoId: 7, competencias: [], datasPagto: [] }));
    expect(before.colunas).toBe(scoped.colunas);
    expect(before.join).not.toContain("WHERE dn.estabelecimentoId");
    expect(before.join).toContain("WHERE (LOCATE('LIMPEZA – Recurso ACATADO TOTAL pelo ', dn.classificacao_motivo) > 0 OR LOCATE('Recurso acatado – R$ ', dn.classificacao_motivo) > 0)");
    expect(before.join).not.toContain("dn.valor_glosa > 0");
    expect(before.join).not.toContain("?"); expect(before.colunas).toContain("{0,1}");
    expect(before.join).toContain("\nOrientação: "); expect(before.join).not.toContain("CHAR(10)");
  });
});

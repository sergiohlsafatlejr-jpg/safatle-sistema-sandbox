import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const state = vi.hoisted(() => ({ db: null as any, old: false }));
vi.mock("./db", () => ({ getDb: async () => state.db, getRawPool: () => { throw new Error("RAW_DB_PROHIBITED"); } }));
vi.mock("./_core/llm", () => ({ invokeLLM: () => { throw new Error("REAL_IA_PROHIBITED"); } }));
vi.mock("./conciliacaoJobManager", () => ({}));
vi.mock("./xmlRecursoService", () => ({}));
vi.mock("./exportacaoConciliacaoService", () => ({}));
vi.mock("./marcarGlosadoService", () => ({}));
vi.mock("./glosaContratualDemonstrativo", async importOriginal => {
  const actual = await importOriginal<any>();
  return { ...actual, enriquecerGlosaContratualDemonstrativo: async (...args: any[]) => {
    if (state.old && process.env.GLOSA_PERFORMANCE_BASELINE_MODULE) {
      const old = await import(/* @vite-ignore */ process.env.GLOSA_PERFORMANCE_BASELINE_MODULE);
      return old.enriquecerGlosaContratualDemonstrativo(...args);
    }
    return actual.enriquecerGlosaContratualDemonstrativo(...args);
  } };
});
import { itensGlosadosDetalheGuiaDemonstrativo, itensGlosadosDetalhePorItemDemonstrativo, itensGlosadosDetalhePorMotivoDemonstrativo } from "./faturamentoUnificadoService";
const dialect = new MySqlDialect();
const measurements: any[] = [];
function banco(n: number) {
  let calls = 0;
  const rows = Array.from({ length: n }, (_, i) => ({ id: i + 1, fonte: "demo", guia: "G-SYN", convenioId: 8, codigo: "X", tipo: "taxas", codigoGlosa: "100", dataExecucao: "2026-06-01", qtde: "2.000", valorFaturado: "230.00", valorPago: "150.00", valorGlosa: "80.00", valorRecurso: "0.00", glosaAceita: 1, classificacaoGlosa: "aceitar", recursoId: 19, recursoStatus: "recurso_enviado", justificativa: "SINTETICA", glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }));
  const db: any = { execute: async (q: any) => {
    calls++; const query = dialect.sqlToQuery(q);
    expect(query.sql).not.toMatch(/FOR UPDATE|UPDATE demonstrativo|INSERT /);
    if (/FROM contratos_convenios/.test(query.sql)) return [[{ id: 1, dataInicio: "2026-01-01", dataFim: "2026-12-31", status: "vencido" }]];
    if (/FROM tabelasPreco/.test(query.sql)) return [[{ id: 1, convenioId: 8, estabelecimentoId: 7, codigo: "X", tipo: "taxas", nome: "Sintetico", valor: "100.00", vigenciaInicio: "2026-01-01", ativo: "sim", porte: null }]];
    if (/SELECT \* FROM/.test(query.sql)) return [structuredClone(rows)];
    throw new Error("UNMODELLED_SQL");
  } };
  return { db, get calls() { return calls; } };
}
describe("abertura de conta real: enriquecimento somente leitura em lotes", () => {
  it.each([50, 200, 1000])("guia %i conserva todos os valores/decisões e reduz consultas", async n => {
    const outputs: any[] = []; const counts: number[] = [];
    for (const old of [true, false]) {
      const b = banco(n); state.db = b.db; state.old = old;
      outputs.push(await itensGlosadosDetalheGuiaDemonstrativo({ estabelecimentoId: 7, guia: "G-SYN" }));
      counts.push(b.calls);
    }
    expect(outputs[1]).toEqual(outputs[0]);
    expect(outputs[1]).toHaveLength(n);
    expect(outputs[1].every((r: any) => r.valorPago === 150 && r.valorGlosa === 80 && r.valorRecurso === 0 && r.glosaAceita === true && r.recursoId === 19 && r.valorRecursoSugeridoContrato === 50)).toBe(true);
    expect(counts[1]).toBe(3);
    expect(counts[0]).toBe(process.env.GLOSA_PERFORMANCE_BASELINE_MODULE ? 1 + 2 * n : 3);
    measurements.push({ kind: "detail-guia", n, before: counts[0], after: counts[1] });
    if (process.env.GLOSA_PERFORMANCE_METRICS) fs.writeFileSync(process.env.GLOSA_PERFORMANCE_METRICS.replace("measurements.json", "detail-measurements.json"), JSON.stringify({ runtime: process.version, baseline: process.env.GLOSA_PERFORMANCE_BASELINE_MODULE ? "main-real" : "new-real", measurements }, null, 2) + "\n");
  });
  it.each(["item", "motivo"])("detalhe %s conserva as mesmas 50 linhas e somente 3 consultas", async kind => {
    const b = banco(50); state.db = b.db; state.old = false;
    const result = kind === "item" ? await itensGlosadosDetalhePorItemDemonstrativo({ estabelecimentoId: 7, item: "X" }) : await itensGlosadosDetalhePorMotivoDemonstrativo({ estabelecimentoId: 7, codigoGlosa: "100" });
    expect(result).toHaveLength(50);
    expect(b.calls).toBe(3);
    expect(result.every(r => r.valorPago === 150 && r.valorGlosa === 80 && r.valorRecurso === 0)).toBe(true);
  });
});

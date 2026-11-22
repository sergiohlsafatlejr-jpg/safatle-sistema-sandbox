import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ calls: [] as any[], excel: true }));
vi.mock("./db", () => ({ getDb: async () => null, getRawPool: async () => ({ query: async (sql: string, params: any[]) => {
  state.calls.push({ sql, params });
  if (sql.includes("SELECT nome FROM estabelecimentos")) return [[{ nome: "SINTETICO" }]];
  if (sql.includes("recebimentos_excel") && !state.excel) return [[]];
  if (sql.includes("GROUP BY comp")) return [[{ comp: params.includes("CONVENIO-A") ? "2026/07" : "2026/10", pago: 100, informado: 110, glosado: 10, glosa: 10, pacientes: 2, sessoes: 3 }]];
  if (sql.includes("GROUP BY d.convenio_id")) return [[{ chave: "3", nome: params.includes("CONVENIO-A") ? "CONVENIO-A" : "CONVENIO-B", pago: 100, glosado: 10, processado: 110, glosa: 10 }]];
  if (sql.includes("GROUP BY codigo")) return [[{ codigo: "20103093", descricao: "SINTETICO", nome: "SINTETICO", motivo_nome: "SINTETICO", pago: 100, glosado: 10, glosa: 10, qtd: 1, sessoes: 3 }]];
  return [[{ informado: 110, pago: 100, glosa: 10, processado: 110, glosado: 10, qtd_itens: 1, pacientes: 2 }]];
} }) }));
import { coletarSnapshotGlosasBi } from "./services/relatoriosInteligentes/adaptersFase1";
import { coletarSnapshotLaboratorio, coletarSnapshotOxUti, coletarSnapshotFisioterapia, coletarSnapshotVisitaHospitalar, coletarSnapshotUltrassom } from "./services/relatoriosInteligentes/adaptersFase2";
const input = { estabelecimentoId: 10, tipoRelatorio: "laboratorio" as const, convenioFiltro: "CONVENIO-A", modoFonte: "AUTO" as const, criterioPeriodo: "AUTO" as const, forcarRegeracao: true };
beforeEach(() => { state.calls = []; state.excel = true; });
describe("F04 recorte uniforme queries/âncora/driver/KPI", () => {
  for (const [tipo, collect] of [["laboratorio", coletarSnapshotLaboratorio], ["ox_uti", coletarSnapshotOxUti], ["visita_hospitalar", coletarSnapshotVisitaHospitalar], ["ultrassom", coletarSnapshotUltrassom], ["glosas_bi", coletarSnapshotGlosasBi], ["fisioterapia", coletarSnapshotFisioterapia]] as const) {
    it(`${tipo}: todas as queries de dados usam convênio A, inclusive AUTO e rankings`, async () => {
      const out = await collect({ ...input, tipoRelatorio: tipo });
      expect(out.competenciaReferencia).toBe("2026/07");
      const queries = state.calls.filter(c => /FROM demonstrativo d|FROM recebimentos_excel re/.test(c.sql));
      expect(queries.length).toBeGreaterThan(0);
      for (const q of queries) { expect(q.params).toContain("CONVENIO-A"); expect(q.sql).toMatch(/TRIM\(\?\)/); expect((q.sql.match(/\?/g) || []).length).toBe(q.params.length); }
      expect(out.rankingPrincipal.some(d => d.nome === "CONVENIO-B")).toBe(false);
    });
  }
  it("fisioterapia fallback mantém o recorte", async () => { state.excel = false; const out = await coletarSnapshotFisioterapia({ ...input, tipoRelatorio: "fisioterapia" }); expect(out.competenciaReferencia).toBe("2026/07"); expect(state.calls.filter(c => c.sql.includes("FROM demonstrativo d")).every(c => c.params.includes("CONVENIO-A"))).toBe(true); });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { arquivos, faturamentoTiss, xmlItensAuditoriaTiss } from "../drizzle/schema";
const state = vi.hoisted(() => ({
  financial: [] as any[], satellite: [] as any[], failSatellite: false, locks: 0,
  financialChunks: 0, satelliteChunks: 0, loseLease: "" as string, leaseChecks: 0, failAck: false,
}));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => db }));
const db: any = { transaction: async (fn: any) => {
  const oldFinancial = state.financial.slice(), oldSatellite = state.satellite.slice();
  const tx: any = {
    execute: async () => {
      ++state.leaseChecks;
      const lost = state.loseLease === "financial" && state.financialChunks > 0 || state.loseLease === "satellite" && state.satelliteChunks > 0;
      return [lost ? [] : [{ id: 99 }], []];
    },
    select: () => ({ from: (table: any) => {
      const b: any = { where: () => b, limit: () => b, for: () => { ++state.locks; return b; }, then: (ok: any) => Promise.resolve(table === arquivos ? [{ id: 22, estabelecimentoId: 10, convenioId: 3 }] : table === faturamentoTiss ? state.financial : state.satellite).then(ok) }; return b;
    } }),
    delete: (table: any) => ({ where: async () => { if (table === faturamentoTiss) state.financial = []; else state.satellite = []; } }),
    insert: (table: any) => ({ values: async (rows: any[]) => {
      if (table === xmlItensAuditoriaTiss && state.failSatellite) throw new Error("SATELLITE_INSERT_FAIL");
      if (table === faturamentoTiss) ++state.financialChunks; else ++state.satelliteChunks;
      (table === faturamentoTiss ? state.financial : state.satellite).push(...rows);
    } }),
  };
  let result: any;
  try { result = await fn(tx); } catch (error) { state.financial = oldFinancial; state.satellite = oldSatellite; throw error; }
  // ACK incerto depois do callback simula dados já confirmados, não rollback falso.
  if (state.failAck) throw new Error("COMMIT_ACK_LOST");
  return result;
} };
import { replaceFaturamentoTissByArquivo } from "./db";
const financial = [{ arquivoId: 22, sequencialItem: 1, estabelecimentoId: 10, convenioId: 3, codigoItem: "S", numeroGuiaPrestador: "G1" }];
const audit = { arquivoId: 22, estabelecimentoId: 10, itens: [{ sequencialItem: 1, proc: { codigo: "S", guiaNumero: "G1" } as any }] };
beforeEach(() => {
  vi.stubEnv("APP_DATABASE_URL", "mysql://synthetic.invalid/never-connected");
  Object.assign(state, { financial: [{ codigoItem: "OLD" }], satellite: [{ estabelecimentoId: 10, codigoItem: "OLD" }], failSatellite: false, locks: 0, financialChunks: 0, satelliteChunks: 0, loseLease: "", leaseChecks: 0, failAck: false });
});
describe("F06 produto replace financeiro/satélite — transação mockada, zero DB real", () => {
  it("falha satélite restaura ambos antes do commit", async () => { state.failSatellite = true; await expect(replaceFaturamentoTissByArquivo(22, financial as any, undefined, undefined, audit)).rejects.toThrow("SATELLITE_INSERT_FAIL"); expect(state.financial[0].codigoItem).toBe("OLD"); expect(state.satellite[0].codigoItem).toBe("OLD"); });
  it("publicação íntegra troca ambos usando a âncora do arquivo", async () => { expect(await replaceFaturamentoTissByArquivo(22, financial as any, undefined, undefined, audit)).toBe(1); expect(state.financial[0].codigoItem).toBe("S"); expect(state.satellite[0].codigoItem).toBe("S"); expect(state.locks).toBeGreaterThan(0); });
  it("cancelamento antes da transação preserva ambos", async () => { const signal = AbortSignal.abort(); await expect(replaceFaturamentoTissByArquivo(22, financial as any, undefined, { signal }, audit)).rejects.toThrow("LOTE_PROCESSAMENTO_CANCELADO"); expect(state.financial[0].codigoItem).toBe("OLD"); expect(state.satellite[0].codigoItem).toBe("OLD"); });
  for (const stage of ["financial", "satellite"]) {
    it(`lease perdida após primeiro chunk ${stage} aborta financeiro e satélite`, async () => {
      const size = stage === "financial" ? 1001 : 251;
      const records = Array.from({ length: size }, (_, i) => ({ ...financial[0], sequencialItem: i + 1 }));
      const auditoria = { ...audit, itens: records.map(row => ({ sequencialItem: row.sequencialItem, proc: { codigo: "S", guiaNumero: "G1" } as any })) };
      state.loseLease = stage;
      await expect(replaceFaturamentoTissByArquivo(22, records as any, { id: 99, claimToken: "SYNTHETIC" }, undefined, auditoria)).rejects.toThrow("LOTE_LEASE_PERDIDO");
      expect(state.financial[0].codigoItem).toBe("OLD"); expect(state.satellite[0].codigoItem).toBe("OLD");
      expect(stage === "financial" ? state.financialChunks : state.satelliteChunks).toBe(1);
      expect(state.leaseChecks).toBeGreaterThan(1);
    });
  }
  it("ACK perdido após callback não é sucesso nem rollback anunciado", async () => {
    state.failAck = true;
    await expect(replaceFaturamentoTissByArquivo(22, financial as any, undefined, undefined, audit)).rejects.toThrow("LOTE_PUBLICACAO_ACK_INCERTO");
    expect(state.financial[0].codigoItem).toBe("S"); expect(state.satellite[0].codigoItem).toBe("S");
  });
});

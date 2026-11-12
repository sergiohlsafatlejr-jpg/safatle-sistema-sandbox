import { beforeEach, describe, expect, it, vi } from "vitest";
const deps = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: deps.getDb }));
import { importarDecisoesGlosaPlanilha as importar } from "./importDecisoesGlosaPlanilhaService";
import { bancoSintetico, candidato, entrada, linha } from "./importDecisoesGlosaPlanilhaTestDb";

/**
 * Regressão de produção (TiDB): a prévia falhava com INTERNAL_SERVER_ERROR porque
 * START TRANSACTION ... READ ONLY é "noop function" no TiDB. Também cobre volume:
 * planilha real tem ~2.600 linhas Sim/Não; leituras não podem ser N+1 por item.
 * Dados exclusivamente sintéticos.
 */
const N = 510; // cruza o limite de lote (500) sem tornar o banco sintético lento
function cenario() {
  const rows = Array.from({ length: N }, (_, i) => candidato({
    id: 1000 + i, numeroGuia: `G-${i}`, codigoItem: `C-${i}`, protocolo: `P-${i}`, sequencialItem: 1,
  }));
  const linhas = rows.map((r, i) => linha({
    linha: i + 4, decisao: i % 2 ? "Sim" : "Não", guiaOperadora: r.numeroGuia, codigoItem: r.codigoItem,
    protocolo: r.protocolo, sequencialItem: 1, valorGlosa: "10.00",
  }));
  return { rows, linhas };
}

beforeEach(() => vi.clearAllMocks());

describe("Importação de decisões — compatibilidade TiDB e volume", () => {
  it("prévia não usa transação READ ONLY (rejeitada pelo TiDB) e mantém snapshot consistente", async () => {
    const fake = bancoSintetico([candidato()]);
    deps.getDb.mockResolvedValue(fake.db);
    await importar(entrada());
    expect(fake.state.txConfigs[0]).toEqual({ isolationLevel: "repeatable read", withConsistentSnapshot: true });
    expect(fake.state.txConfigs[0]).not.toHaveProperty("accessMode");
    expect(fake.state.updates).toBe(0);
    expect(fake.state.inserts).toBe(0);
    expect(fake.state.locks).toHaveLength(0);
  });

  it(`prévia e aplicação de ${N} linhas usam leituras em lote, não uma consulta por item`, async () => {
    const { rows, linhas } = cenario();
    const fake = bancoSintetico(rows);
    deps.getDb.mockResolvedValue(fake.db);
    const payload = entrada({ linhas });

    const previa = await importar(payload);
    expect(previa).toMatchObject({ casados: N, aRecursar: N / 2, aAceitar: N / 2, aplicados: 0 });
    const selectsPrevia = fake.state.selects.length;
    expect(selectsPrevia).toBeLessThanOrEqual(10);

    const r = await importar({ ...payload, aplicar: true, planoPrevio: previa.planoPrevio });
    expect(r.aplicados).toBe(N);
    expect(fake.state.updates).toBe(N);
    expect(fake.state.inserts).toBe(N);
    expect(fake.state.history).toHaveLength(N);
    const selectsAplicacao = fake.state.selects.length - selectsPrevia;
    // 2 leituras com lock (itens + histórico) antes e 2 depois, em lotes de 500.
    expect(selectsAplicacao).toBeLessThanOrEqual(8);
    expect(fake.state.selects.slice(selectsPrevia).every((s: any) => s.lock)).toBe(true);
    expect(new Set(fake.state.locks)).toEqual(new Set(rows.map(row => row.id)));
    expect(fake.state.rows.filter((row: any) => row.classificacaoGlosa === "aceitar")).toHaveLength(N / 2);
  }, 180_000);

  it("histórico pré-existente é preservado e conferido por item na leitura em lote", async () => {
    const fake = bancoSintetico([candidato(), candidato({ id: 11, numeroGuia: "G-2", codigoItem: "C-2" })]);
    fake.state.history.push({ id: 1, procedimentoId: 11, decisao: "recursar", convenioId: 30, codigoGlosa: "2012",
      codigoProcedimento: "C-2", tipoProcedimento: null, valorGlosado: "10.00", motivoDecisao: "anterior", userId: 1,
      resultadoRecurso: null, valorRecuperado: null, recursoId: null, createdAt: new Date("2026-01-01T00:00:00Z") });
    deps.getDb.mockResolvedValue(fake.db);
    const payload = entrada({ linhas: [linha(), linha({ linha: 5, guiaOperadora: "G-2", codigoItem: "C-2", decisao: "Sim" })] });
    const previa = await importar(payload);
    const r = await importar({ ...payload, aplicar: true, planoPrevio: previa.planoPrevio });
    expect(r.aplicados).toBe(2);
    expect(fake.state.history.map((h: any) => [h.id, h.procedimentoId])).toEqual([[1, 11], [2, 10], [3, 11]]);
  });

  it("item que sai do escopo entre prévia e aplicação continua bloqueando tudo (CONFLICT, sem escrita)", async () => {
    const fake = bancoSintetico([candidato(), candidato({ id: 11, numeroGuia: "G-2", codigoItem: "C-2" })]);
    deps.getDb.mockResolvedValue(fake.db);
    const payload = entrada({ linhas: [linha(), linha({ linha: 5, guiaOperadora: "G-2", codigoItem: "C-2" })] });
    const previa = await importar(payload);
    fake.state.rows[1].convenioId = 99;
    await expect(importar({ ...payload, aplicar: true, planoPrevio: previa.planoPrevio })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fake.state.updates).toBe(0);
    expect(fake.state.history).toHaveLength(0);
  });
});

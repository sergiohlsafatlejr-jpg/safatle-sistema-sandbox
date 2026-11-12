import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const deps = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: deps.getDb }));
import { importarDecisoesGlosaPlanilha as importar } from "./importDecisoesGlosaPlanilhaService";
import { bancoSintetico, candidato, entrada, linha } from "./importDecisoesGlosaPlanilhaTestDb";
import { TRPCError } from "@trpc/server";

function banco(rows = [candidato()], options: any = {}) {
  const fake = bancoSintetico(rows, options);
  deps.getDb.mockResolvedValue(fake.db);
  return fake;
}
async function preparar(payload: any = entrada()) {
  const previa = await importar(payload);
  return { previa, aplicar: { ...payload, aplicar: true, planoPrevio: previa.planoPrevio } };
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());
describe("Serviço real — apenas memória sintética, transações e predicados Drizzle reais", () => {
  it("dataAceite é a aplicação após nove minutos de prévia e replay não recalcula nem grava", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-12T15:00:00Z"));
    const f = banco();
    const p = await preparar();
    expect(f.state.rows[0].dataAceite).toBeNull();
    vi.setSystemTime(new Date("2026-11-12T15:09:00.987Z"));
    expect((await importar(p.aplicar)).aplicados).toBe(1);
    expect(f.state.rows[0].dataAceite.toISOString()).toBe("2026-11-12T15:09:00.000Z");
    vi.setSystemTime(new Date("2026-11-12T15:09:30Z"));
    expect((await importar(p.aplicar)).jaAplicados).toBe(1);
    expect(f.state.rows[0].dataAceite.toISOString()).toBe("2026-11-12T15:09:00.000Z");
    expect(f.state.updates).toBe(1);
    expect(f.state.history).toHaveLength(1);
  });
  it("prévia sem escrita fixa IDs, TTL e ignora outros escopos/glosa zero", async () => {
    const f = banco([candidato(), candidato({ id: 11, estabelecimentoId: 9 }), candidato({ id: 12, convenioId: 31 }), candidato({ id: 13, valorGlosa: "0.00" })]);
    const { previa } = await preparar();
    expect(previa).toMatchObject({ casados: 1, aplicados: 0, jaAplicados: 0 });
    expect(previa.resultados[0].demonstrativoId).toBe(10);
    expect(previa.planoPrevio).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(previa.planoExpiraEm - Date.now()).toBeGreaterThan(599000);
    expect(f.state.updates).toBe(0); expect(f.state.history).toHaveLength(0);
    expect(f.state.txConfigs[0]).toEqual({ isolationLevel: "repeatable read", accessMode: "read only", withConsistentSnapshot: true });
  });
  it("Não usa Sugestão e orientação, conserva glosa original e Sim limpa aceite sem restringir sobrescrita", async () => {
    const f = banco([candidato({ classificacaoGlosa: "recursar", recursoStatus: "recurso_enviado", recursoId: 88, origemTipo: "xml" })]);
    const p = await preparar(entrada({ linhas: [linha({ valorGlosa: "999.00" })] }));
    expect((await importar(p.aplicar)).aplicados).toBe(1);
    expect(f.state.rows[0]).toMatchObject({ classificacaoGlosa: "aceitar", motivoAceite: "Sugestão sintética", valorGlosa: "10.00", classificacaoMotivo: "Sugestão sintética\nOrientação: Orientação sintética", recursoStatus: "recurso_enviado", recursoId: 88, origemTipo: "xml" });
    expect(f.state.history[0]).toMatchObject({ valorGlosado: "10.00", userId: 7, convenioId: 30 });
    const segundo = await preparar(entrada({ linhas: [linha({ decisao: "Sim" })] }));
    await importar(segundo.aplicar);
    expect(f.state.rows[0]).toMatchObject({ classificacaoGlosa: "recursar", motivoAceite: null, dataAceite: null, classificacaoMotivo: "Orientação sintética" });
  });
  it("rollback do UPDATE quando primeiro INSERT falha e não permite replay cego", async () => {
    const f = banco(undefined, { failInsertAt: 1 }); const p = await preparar();
    const error: any = await importar(p.aplicar).catch(e => e);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(error.message).not.toContain("SYNTHETIC"); expect(error.cause).toBeUndefined();
    expect(f.state.rows[0].classificacaoGlosa).toBe("pendente"); expect(f.state.history).toHaveLength(0); expect(f.state.rollbacks).toBe(1);
    f.options.failInsertAt = 0;
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" }); expect(f.state.updates).toBe(1);
  });
  it.each(["update", "insert"])("rollback do lote inteiro quando segundo %s falha", async falha => {
    const f = banco([candidato({ id: 20 }), candidato({ id: 10 })], falha === "update" ? { failUpdateAt: 2 } : { failInsertAt: 2 });
    const p = await preparar(entrada({ linhas: [linha(), linha({ linha: 5 })] }));
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(f.state.rows.map((r: any) => r.classificacaoGlosa)).toEqual(["pendente", "pendente"]); expect(f.state.history).toHaveLength(0);
    expect(f.state.locks.slice(0, 2)).toEqual([10, 20]);
  });
  it.each(["zeroUpdate", "zeroInsert"])("%s nunca informa sucesso ou deixa história parcial", async option => {
    const f = banco(undefined, { [option]: true }); const p = await preparar();
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(f.state.rows[0].classificacaoGlosa).toBe("pendente"); expect(f.state.history).toHaveLength(0);
    if (option === "zeroUpdate") expect(f.state.inserts).toBe(0);
  });
  it("postleitura detecta UPDATE sem estado desejado e histórico alterado", async () => {
    const f = banco(undefined, { afterInsert: (s: any) => { s.history[0].motivoDecisao = "INCONSISTENTE"; } }); const p = await preparar();
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(f.state.history).toHaveLength(0);
    const g = banco(undefined, { afterUpdate: (s: any) => { s.rows[0].classificacaoGlosa = "pendente"; } }); const q = await preparar();
    await expect(importar(q.aplicar)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(g.state.history).toHaveLength(0);
  });
  it("aceita header direto e tupla mysql2 e verifica histórico uma única vez", async () => {
    const f = banco(undefined, { directHeader: true }); const p = await preparar();
    expect((await importar(p.aplicar)).aplicados).toBe(1);
    const replay = await importar(p.aplicar);
    expect(replay).toMatchObject({ aplicados: 0, jaAplicados: 1 }); expect(replay.resultados).toEqual(p.previa.resultados);
    expect(f.state.history).toHaveLength(1); expect(f.state.updates).toBe(1);
  });
  it("congelamento dos IDs não rematch após entrada de outro candidato/convênio, e convênio continua opcional", async () => {
    const f = banco([candidato({ id: 20 })]); const p = await preparar(entrada({ convenioId: undefined }));
    f.state.rows.push(candidato({ id: 10, convenioId: 31 }));
    const r = await importar(p.aplicar);
    expect(r.resultados[0].demonstrativoId).toBe(20); expect(f.state.history[0]).toMatchObject({ procedimentoId: 20, convenioId: 30 });
    expect(f.state.rows.find((r: any) => r.id === 10).classificacaoGlosa).toBe("pendente");
  });
  it.each(["estabelecimentoId", "convenioId", "classificacaoGlosa", "classificacaoMotivo", "valorGlosa", "codigoItem", "recursoStatus", "dataImportacaoSistema"])("versão/escopo %s alterado invalida antes de escrever", async key => {
    const f = banco(); const p = await preparar();
    f.state.rows[0][key] = key.endsWith("Id") ? 99 : key === "dataImportacaoSistema" ? new Date("2026-02-01T00:00:00Z") : "ALTERADO";
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" }); expect(f.state.updates).toBe(0); expect(f.state.history).toHaveLength(0);
  });
  it("remoção, histórico externo e escopo mudando após leitura são fail-closed", async () => {
    const f = banco(); const p = await preparar(); f.state.rows = [];
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" });
    const g = banco(); const q = await preparar(); g.state.history.push({ id: 1, procedimentoId: 10 });
    await expect(importar(q.aplicar)).rejects.toMatchObject({ code: "CONFLICT" }); expect(g.state.updates).toBe(0);
    const h = banco(undefined, { beforeUpdate: (s: any) => { s.rows[0].estabelecimentoId = 9; } }); const t = await preparar();
    await expect(importar(t.aplicar)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(h.state.inserts).toBe(0);
  });
  it("duas prévias concorrentes opostas: só uma aplicação e outra conflita após lock corrente", async () => {
    const f = banco(); const a = await preparar(); const b = await preparar(entrada({ linhas: [linha({ decisao: "Sim" })] }));
    const r = await Promise.allSettled([importar(a.aplicar), importar(b.aplicar)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find(x => x.status === "rejected") as PromiseRejectedResult).reason.code).toBe("CONFLICT"); expect(f.state.history).toHaveLength(1);
  });
  it("mesmo token simultâneo não duplica, replay terminado é verificado", async () => {
    const f = banco(); const p = await preparar();
    const r = await Promise.allSettled([importar(p.aplicar), importar(p.aplicar)]);
    expect(r.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await importar(p.aplicar)).jaAplicados).toBe(1); expect(f.state.history).toHaveLength(1);
  });
  it.each(["userId", "estabelecimentoId", "convenioId", "linhas"])("troca de %s ou token forjado não escreve", async key => {
    const f = banco(); const p = await preparar(); const novo = key === "linhas" ? [linha({ observacao: "OUTRA" })] : 99;
    await expect(importar({ ...p.aplicar, [key]: novo })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(importar({ ...p.aplicar, planoPrevio: "forjado" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(f.state.updates).toBe(0);
  });
  it("TTL expira e versão/histórico divergente depois da aplicação não são replay aceito", async () => {
    const f = banco(); const p = await preparar(); await importar(p.aplicar); f.state.history = [];
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" });
    vi.spyOn(Date, "now").mockReturnValue(p.previa.planoExpiraEm + 1);
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" }); vi.restoreAllMocks(); expect(f.state.updates).toBe(1);
  });
  it("resposta perdida após commit só permite postverificação sem INSERT duplicado", async () => {
    const f = banco(); const p = await preparar(); f.options.failCommitAfter = true;
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    f.options.failCommitAfter = false;
    expect((await importar(p.aplicar)).jaAplicados).toBe(1); expect(f.state.history).toHaveLength(1); expect(f.state.updates).toBe(1);
  });
  it("COMMIT não confirmado com rollback não é replay e nunca reescreve", async () => {
    const f = banco(); const p = await preparar(); f.options.failCommitBefore = true;
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); f.options.failCommitBefore = false;
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" }); expect(f.state.history).toHaveLength(0); expect(f.state.updates).toBe(1);
  });
  it("Avaliar/vazio permanecem ignorados e lote sem casados é seguro", async () => {
    const f = banco(); const p = await preparar(entrada({ linhas: [linha({ decisao: "Avaliar" }), linha({ linha: 5, decisao: "" })] }));
    expect(p.previa.ignorados).toBe(2); expect((await importar(p.aplicar)).aplicados).toBe(0); expect(f.state.updates).toBe(0);
  });
  it("mesma PK em dois lotes de guias não duplica lock/escrita/histórico", async () => {
    const f = banco([candidato({ numeroGuia: "0001" })]);
    const extras = Array.from({ length: 250 }, (_, i) => linha({ linha: i + 10, decisao: "Avaliar", guiaOperadora: `00X${i}` }));
    const payload = entrada({ linhas: [linha({ guiaOperadora: "0001" }), ...extras, linha({ linha: 500, decisao: "Avaliar", guiaOperadora: "1" })] });
    const p = await preparar(payload); expect((await importar(p.aplicar)).aplicados).toBe(1);
    expect(f.state.history).toHaveLength(1); expect(f.state.updates).toBe(1);
  });
  it("plano expirando enquanto aguarda locks não escreve", async () => {
    const f = banco(); const p = await preparar();
    const now = vi.spyOn(Date, "now");
    f.options.beforeLock = () => { now.mockReturnValue(p.previa.planoExpiraEm + 1); };
    await expect(importar(p.aplicar)).rejects.toMatchObject({ code: "CONFLICT" });
    now.mockRestore(); expect(f.state.updates).toBe(0);
  });
  it.each([-1, 0, 1.5])("linha inválida %s é rejeitada antes de obter DB", async numero => {
    await expect(importar(entrada({ linhas: [linha({ linha: numero })] }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(deps.getDb).not.toHaveBeenCalled();
  });
  it("duplicadas e aplicar sem plano são rejeitados, erros de DB/TRPC não vazam mensagem ou cause", async () => {
    await expect(importar(entrada({ linhas: [linha(), linha()] }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(importar(entrada({ aplicar: true }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(deps.getDb).not.toHaveBeenCalled();
    for (const erro of [new Error("SYNTHETIC_PRIVATE_SQL"), new TRPCError({ code: "CONFLICT", message: "SYNTHETIC_PRIVATE_SQL", cause: new Error("PRIVATE") })]) {
      deps.getDb.mockRejectedValue(erro);
      const e: any = await importar(entrada()).catch(e => e); expect(e.message).not.toContain("SYNTHETIC"); expect(e.cause).toBeUndefined();
    }
  });
});

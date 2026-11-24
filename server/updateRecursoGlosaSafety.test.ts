import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const boundary = vi.hoisted(() => ({ database: null as any }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => new Proxy({}, { get: (_target, key) => boundary.database[key] }) }));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirAcessoRecurso: vi.fn(async () => ({ id: 9011, estabelecimentoId: 7, convenioId: 8 })),
  exigirAcessoEstabelecimento: vi.fn(), exigirConvenioDoEstabelecimento: vi.fn(), exigirAcessoLote: vi.fn(),
}));
import { updateRecursoGlosa } from "./db";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
const dialect = new MySqlDialect();
const scope = { estabelecimentoId: 7, convenioId: 8 };
function fake(extra: Record<string, unknown> = {}, options: { refs?: any[]; affected?: unknown; lie?: boolean; lateRef?: boolean; historyFail?: boolean } = {}) {
  const row: any = { id: 9011, ...scope, guiaNumero: "QA-GUIA", codigoProcedimento: "QA-ITEM", status: "rascunho", loteId: null, valorRecebido: null, valorRecuperado: null, dataEnvioRecurso: null, protocoloRecurso: null, dataResposta: null, dataPagamento: null, justificativaRecurso: "DEFESA SINTÉTICA", ...extra };
  const refs = [...(options.refs ?? [])], queries: any[] = [], writes: any[] = [], history: any[] = [];
  let commits = 0, rollbacks = 0, refReads = 0;
  const tx: any = {
    select: () => { let table: any; const chain: any = { from: (t: any) => { table = t; return chain; }, where: (q: any) => { queries.push(dialect.sqlToQuery(q)); return chain; }, limit: () => chain, for: (lock: string) => { queries.push({ lock }); return chain; }, then: (resolve: any, reject: any) => Promise.resolve(table?.status ? [{ ...row }] : refs.map(x => ({ ...x }))).then(resolve, reject) }; return chain; },
    execute: async (q: any) => { const c = dialect.sqlToQuery(q); queries.push(c); if (/FROM demonstrativo/.test(c.sql)) { refReads++; if (options.lateRef && refReads === 2) refs.push({ id: 2, estabelecimentoId: 99, convenio_id: 8, numero_guia: "QA-GUIA", codigo_item: "QA-ITEM" }); return [refs.slice(0, 2).map(x => ({ ...x }))]; } if (/UPDATE demonstrativo/.test(c.sql)) { const [status, id] = c.params; const ref = refs.find(x => x.id === id); if (!ref) return [{ affectedRows: 0 }]; ref.recurso_status = status; return [{ affectedRows: 1 }]; } throw Error("Unexpected synthetic SQL"); },
    update: () => ({ set: (data: any) => ({ where: async (q: any) => { writes.push({ data, where: dialect.sqlToQuery(q) }); if (!options.lie && options.affected !== 0) Object.assign(row, data); return [{ affectedRows: options.affected ?? 1 }]; } }) }),
    insert: () => ({ values: async (v: any) => { if (options.historyFail) throw Error("synthetic history failure"); history.push(v); return [{ affectedRows: 1 }]; } }),
  };
  const database: any = { ...tx, transaction: async (fn: any) => { const before = { ...row }; try { const result = await fn(tx); commits++; return result; } catch (e) { Object.assign(row, before); history.length = 0; rollbacks++; throw e; } } };
  boundary.database = database;
  return { row, refs, writes, queries, history, database, stats: () => ({ commits, rollbacks }) };
}
// Sixth argument injects ONLY the DB boundary; no product body/helper is mocked.
const run = (f: ReturnType<typeof fake>, data: any, expectedScope: any = scope) => {
  // URL fictícia apenas seleciona drizzle mockado; namespace/guard impedem qualquer conexão.
  process.env.DATABASE_URL = "mysql://root@127.0.0.1:14000/qa_only";
  return (updateRecursoGlosa as any)(9011, 1, data, "QA sintético", expectedScope, f.database);
};
describe("PR235 F5 — writer real fail closed", () => {
  it("preserva cancelado mesmo na tentativa genérica de envio", async () => {
    const f = fake({ status: "cancelado" });
    // Original body can resolve; safe expectation deliberately does not require a throw.
    await run(f, { status: "enviado" }).catch(() => undefined);
    expect(f.row.status).toBe("cancelado"); expect(f.writes).toHaveLength(0);
  });
  it("bloqueia também edição/pagamento em cancelado", async () => { const f = fake({ status: "cancelado" }); await expect(run(f, { valorRecebido: "0.00" })).rejects.toThrow(); expect(f.writes).toHaveLength(0); });
  it("nega mudança de hospital após autorização antiga", async () => { const f = fake({ estabelecimentoId: 99 }); await expect(run(f, { status: "enviado" })).rejects.toThrow(); expect(f.writes).toHaveLength(0); });
  it("exige escopo autorizado explícito mesmo em chamada interna", async () => { const f = fake(); await expect(run(f, { prioridade: "alta" }, null)).rejects.toThrow(); expect(f.writes).toHaveLength(0); });
  it("não registra pagamento em rascunho nem reenvia evidência já aplicada", async () => { for (const [extra, patch] of [[{}, { valorRecebido: "0.00" }], [{ protocoloRecurso: "QA anterior" }, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") }]]) { const f = fake(extra); await expect(run(f, patch)).rejects.toThrow(); expect(f.writes).toHaveLength(0); } });
  it("edição legítima canonicaliza decimal sem perder valor nem quebrar readback", async () => { const f = fake(); await run(f, { valorGlosado: "1.5" }); expect(f.row.valorGlosado).toBe("1.50"); expect(f.stats().commits).toBe(1); });
  it("nega alteração de identidade/lote pelo helper genérico", async () => { const f = fake(); await expect(run(f, { loteId: 88 })).rejects.toThrow(); expect(f.writes).toHaveLength(0); });
  it("nega envio de recurso pertencente a lote", async () => { const f = fake({ loteId: 88 }); await expect(run(f, { status: "enviado" })).rejects.toThrow(); expect(f.writes).toHaveLength(0); });
  it("nega transição terminal para rascunho e resposta antes de envio", async () => { for (const [status, next] of [["deferido", "rascunho"], ["rascunho", "deferido"]]) { const f = fake({ status }); await expect(run(f, { status: next })).rejects.toThrow(); expect(f.writes).toHaveLength(0); } });
  it("testemunha global limita retorno e rejeita referência irmã cross-tenant", async () => { const f = fake({}, { refs: [{ id: 1, estabelecimentoId: 7, convenio_id: 8, numero_guia: "QA-GUIA", codigo_item: "QA-ITEM" }, { id: 2, estabelecimentoId: 99 }] }); await expect(run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") })).rejects.toThrow(); expect(f.writes).toHaveLength(0); expect(f.queries.some(q => /LIMIT 2 FOR UPDATE/.test(q.sql))).toBe(true); });
  it("referência única em escopo/identidade errados é rejeitada", async () => { const f = fake({}, { refs: [{ id: 1, estabelecimentoId: 99, convenio_id: 8 }] }); await expect(run(f, { status: "enviado" })).rejects.toThrow(); });
  it("revalida exclusividade após UPDATE e reverte referência concorrente", async () => { const f = fake({}, { lateRef: true }); await expect(run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") })).rejects.toThrow(); expect(f.row.status).toBe("rascunho"); expect(f.stats()).toEqual({ commits: 0, rollbacks: 1 }); });
  it("CAS zero/desconhecido/mentiroso nunca confirma escrita", async () => { for (const options of [{ affected: 0 }, { affected: "1" }, { lie: true }]) { const f = fake({}, options); await expect(run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") })).rejects.toThrow(); expect(f.row.status).toBe("rascunho"); expect(f.history).toHaveLength(0); } });
  it("envio legítimo confirma lock/CAS/readback/histórico na mesma TX", async () => { const f = fake(); await run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z"), protocoloRecurso: "QA" }); expect(f.row.status).toBe("enviado"); expect(f.stats()).toEqual({ commits: 1, rollbacks: 0 }); expect(f.history).toHaveLength(1); expect(f.writes[0].where.sql).toMatch(/status/); expect(f.writes[0].where.sql).toMatch(/estabelecimentoId/); expect(f.queries.some(q => q.lock === "update")).toBe(true); });
  it("referência legítima única propaga estado na mesma TX e confirma readback", async () => {
    const f = fake({}, { refs: [{ id: 1, estabelecimentoId: 7, convenio_id: 8, numero_guia: "QA-GUIA", codigo_item: "QA-ITEM", recurso_status: "recurso_criado" }] });
    await run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") });
    expect(f.row.status).toBe("enviado"); expect(f.refs[0].recurso_status).toBe("recurso_enviado"); expect(f.stats().commits).toBe(1);
  });
  it("pagamento legítimo conserva zero em recurso já enviado", async () => { const f = fake({ status: "deferido", loteId: 88 }); await run(f, { valorRecebido: "0.00", dataPagamento: new Date("2026-10-30T12:00:00Z") }); expect(f.row.valorRecebido).toBe("0.00"); expect(f.stats().commits).toBe(1); });
  it("falha de histórico reverte recurso, sem confirmação parcial", async () => { const f = fake({}, { historyFail: true }); await expect(run(f, { status: "enviado", dataEnvioRecurso: new Date("2026-10-30T12:00:00Z") })).rejects.toThrow(); expect(f.row.status).toBe("rascunho"); });
});

describe("PR235 F5 — endpoints reais usando writer real", () => {
  const ctx = { user: { id: 1, role: "admin", name: "QA" }, req: {}, res: {} } as TrpcContext;
  it.each(["enviar", "update", "registrarResposta", "atualizarPagamentoItem"])("%s não retoma cancelado após autorização", async endpoint => {
    const f = fake({ status: "cancelado" });
    process.env.DATABASE_URL = "mysql://root@127.0.0.1:14000/qa_only";
    const caller = appRouter.createCaller(ctx).recursos;
    const inputs: Record<string, any> = { enviar: { id: 9011, protocoloRecurso: "QA" }, update: { id: 9011, data: { status: "enviado" } }, registrarResposta: { id: 9011, status: "deferido", respostaConvenio: "QA" }, atualizarPagamentoItem: { recursoId: 9011, valorRecebido: "0.00", dataPagamento: "2026-10-30" } };
    await expect((caller as any)[endpoint](inputs[endpoint])).rejects.toThrow();
    expect(f.row.status).toBe("cancelado"); expect(f.writes).toHaveLength(0);
    // Prova que não foi só parsing: o writer entrou na TX real fake.
    expect(f.stats().rollbacks).toBe(1);
  });
});

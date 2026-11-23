import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";
vi.mock("./db", () => ({ getDb: () => { throw new Error("REAL_DB_PROHIBITED"); }, getRawPool: () => { throw new Error("REAL_DB_PROHIBITED"); } }));
vi.mock("./_core/llm", () => ({ invokeLLM: () => { throw new Error("REAL_IA_PROHIBITED"); } }));
import { enriquecerGlosaContratualDemonstrativo as enrich, enriquecerGlosasConciliacaoComTabelasETipo } from "./glosaContratualDemonstrativo";
import { construirRegraPadrao } from "./contratoRegrasAuditoriaService";
const dialect = new MySqlDialect();
const metrics: unknown[] = [];
const item = (over: any = {}) => ({ id: 1, convenioId: 8, codigo: "SYN-1", tipo: "taxas", dataExecucao: "2026-06-01", qtde: "2.000", valorPago: "15.00", valorGlosa: "20.00", glosaAceita: 1, valorRecurso: "0.00", classificacaoGlosa: "aceitar", recursoId: 19, recursoStatus: "recurso_enviado", justificativa: "SINTETICA", ...over });
const contract = (over: any = {}) => ({ id: 11, estabelecimentoId: 7, convenioId: 8, dataInicio: "2026-01-01", dataFim: "2026-12-31", status: "ativo", ...over });
const price = (over: any = {}) => ({ id: 1, convenioId: 8, estabelecimentoId: 7, codigo: "SYN-1", codigoAlternativo: null, nome: "Sintetico", valor: "20.00", tipo: "taxas", porte: null, procedimentoFonte: null, vigenciaInicio: "2026-01-01", ativo: "sim", ...over });
const catalog = (over: any = {}) => ({ id: 1, estabelecimentoId: null, fonte: "brasindice", uf: "GO", aliquotaIcms: "19.00", codigo: "SYN-1", ativo: "sim", edicao: "SYN-1", vigenciaInicio: "2026-01-01", vigenciaFim: null, descricao: "Sintetico", fatorFracionamento: "1", valorPf: "10.1234", valorUnitarioPf: "10.1234", ...over });
function banco(opts: { contratos?: any[]; precos?: any[]; catalogo?: any[]; mode?: string; fail?: string; uf?: string; saved?: boolean; priority?: "sim" | "nao" } = {}) {
  const counts: Record<string, number> = {};
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let active = 0, maxActive = 0;
  const contratos = opts.contratos ?? [contract()];
  const precos = opts.precos ?? [price()];
  const cats = opts.catalogo ?? [catalog()];
  async function read(name: string, rows: any[]) {
    counts[name] = (counts[name] ?? 0) + 1;
    active++; maxActive = Math.max(maxActive, active);
    try { await Promise.resolve(); if (opts.fail === name) throw new Error("SYNTHETIC_FAIL"); return structuredClone(rows); }
    finally { active--; }
  }
  const db: any = {
    execute: async (q: any) => {
      const query = dialect.sqlToQuery(q); queries.push(query);
      const isContract = query.sql.includes("FROM contratos_convenios");
      if (!isContract && !query.sql.includes("FROM tabelasPreco")) throw new Error("UNMODELLED_SQL");
      const branches = query.sql.split(/\) UNION ALL \(/);
      let offset = 0;
      const rows = branches.flatMap(branch => {
        const tagged = branch.includes("AS contextoLeituraContratual");
        const tag = tagged ? query.params[offset++] : undefined;
        const args = query.params.slice(offset, offset + 5); offset += 5;
        let selected: any[];
        if (isContract) {
          const [h, c, , data] = args;
          // Match the original SQL comparison, not civil-date normalization.
          selected = contratos.filter(r => r.estabelecimentoId === h && r.convenioId === c &&
            ["ativo", "vencendo", "renovado", "vencido"].includes(r.status) && r.dataInicio != null && r.dataInicio <= String(data) &&
            (r.dataFim >= String(data) || (r.dataFim == null && ["ativo", "vencendo"].includes(r.status))));
        } else {
          const [c, h, code, , data] = args;
          selected = precos.filter(r => r.convenioId === c && (r.estabelecimentoId === h || r.estabelecimentoId == null) &&
            (r.codigo === code || r.codigoAlternativo === code) && String(r.vigenciaInicio).slice(0, 10) <= String(data));
        }
        return selected.map(r => tagged ? { ...r, contextoLeituraContratual: tag } : r);
      });
      expect(offset).toBe(query.params.length);
      return [await read(isContract ? "execute_contract" : "execute_price", rows), []];
    },
    select: (fields: any) => ({ from: (table: any) => {
      const name = table[Symbol.for("drizzle:Name")]; let params: any[] = [];
      const chain: any = {
        where: (condition: any) => { params = dialect.sqlToQuery(sql`${condition}`).params; return chain; },
        limit: () => chain, orderBy: () => chain,
        then: (resolve: any, reject: any) => {
          if (fields?.tipoTabelaMatMed) return read("select_mode", [{ id: params[0], tipoTabelaMatMed: opts.mode ?? "somente_brasindice" }]).then(resolve, reject);
          if (fields?.uf) return read("select_uf", [{ uf: opts.uf ?? "GO" }]).then(resolve, reject);
          if (name === "contratos_convenios") return read("select_contract_rule", contratos.filter(r => r.estabelecimentoId === params[0] && r.convenioId === params[1])).then(resolve, reject);
          if (name === "contrato_regras_auditoria") {
            const c = contratos.find(r => r.id === params[0]);
            return read("select_saved_rule", opts.saved === false ? [] : [{ ...construirRegraPadrao({ contratoId: c.id, estabelecimentoId: c.estabelecimentoId, convenioId: c.convenioId }), origemConfiguracao: "manual", brasindiceMargemDeflator: "10", simproMargemDeflator: "0", priorizarTabelaFixaSobreCatalogo: opts.priority ?? "sim" }]).then(resolve, reject);
          }
          if (name === "contratos_convenios_documentos") return read("select_documents", []).then(resolve, reject);
          if (name === "catalogo_brasindice_simpro") return read("select_catalog", cats.filter(r => (r.estabelecimentoId == null || r.estabelecimentoId === params[0]) && r.ativo === "sim" && [r.codigo, r.codigoTuss, r.codigoEan].some(code => code && params.includes(code)))).then(resolve, reject);
          return Promise.reject(new Error("UNMODELLED_SELECT:" + name)).then(resolve, reject);
        },
      }; return chain;
    } }),
  };
  return { db, counts, queries, get calls() { return Object.values(counts).reduce((a, b) => a + b, 0); }, get maxActive() { return maxActive; } };
}
// The private offline runner supplies the untouched main implementation. Ordinary
// CI also checks compositional equivalence against independent single-item reads.
async function baseline(db: any, h: number, items: any[]) {
  if (process.env.GLOSA_PERFORMANCE_BASELINE_MODULE) {
    const old = await import(/* @vite-ignore */ process.env.GLOSA_PERFORMANCE_BASELINE_MODULE);
    return old.enriquecerGlosaContratualDemonstrativo(db, h, items);
  }
  const result = [];
  for (const it of items) result.push(...await enrich(db, h, [it]));
  return result;
}
async function equivalent(items: any[], opts: Parameters<typeof banco>[0] = {}, h = 7) {
  const oldDb = banco(opts), newDb = banco(opts);
  const before = await baseline(oldDb.db, h, items);
  const after = await enrich(newDb.db, h, items);
  expect(after).toEqual(before);
  after.forEach((r, i) => { for (const [key, value] of Object.entries(items[i])) expect((r as any)[key]).toEqual(value); });
  expect(newDb.maxActive).toBeLessThanOrEqual(1);
  expect(newDb.queries.every(q => !/FOR UPDATE|UPDATE |INSERT |DELETE /i.test(q.sql))).toBe(true);
  return { before, after, oldDb, newDb };
}
describe("glosa contratual: leitura em lotes sem alteração financeira", () => {
  it.each([50, 200, 1000])("mede função real taxas %i com códigos repetidos e únicos", async n => {
    for (const unique of [false, true]) {
      const items = Array.from({ length: n }, (_, i) => item({ id: i + 1, codigo: unique ? `SYN-${i + 1}` : "SYN-1", qtde: i % 2 ? "1.000" : "2.000" }));
      const prices = unique ? items.map((r, i) => price({ id: i + 1, codigo: r.codigo })) : [price()];
      const start = performance.now(); const r = await equivalent(items, { precos: prices });
      expect(r.after.every(x => x.classificacaoContrato === "glosa_indevida")).toBe(true);
      expect(r.newDb.calls).toBe(unique ? 1 + Math.ceil(n / 100) : 2);
      if (process.env.GLOSA_PERFORMANCE_BASELINE_MODULE) expect(r.oldDb.calls).toBe(2 * n);
      metrics.push({ kind: "taxas", n, unique, before: r.oldDb.calls, after: r.newDb.calls, beforeCounts: r.oldDb.counts, afterCounts: r.newDb.counts, maxConcurrent: r.newDb.maxActive, wallMs: performance.now() - start });
    }
  });
  it.each([50, 200, 1000])("mede cadeia MatMed real %i própria/catalogo", async n => {
    for (const mode of ["tabela_propria", "somente_brasindice"]) {
      const r = await equivalent(Array.from({ length: n }, (_, i) => item({ id: i + 1, tipo: "medicamento", codigoTabela: "20" })), { mode, precos: [price({ tipo: "mat_med" })] });
      expect(r.newDb.calls).toBe(mode === "tabela_propria" ? 5 : 7);
      expect(r.after[0].valorContratadoUnitario).toBe(mode === "tabela_propria" ? 20 : 11.1357);
      metrics.push({ kind: "MatMed", mode, n, before: r.oldDb.calls, after: r.newDb.calls, beforeCounts: r.oldDb.counts, afterCounts: r.newDb.counts, maxConcurrent: r.newDb.maxActive });
    }
    if (process.env.GLOSA_PERFORMANCE_METRICS) fs.writeFileSync(process.env.GLOSA_PERFORMANCE_METRICS, JSON.stringify({ runtime: process.version, baseline: process.env.GLOSA_PERFORMANCE_BASELINE_MODULE ? "main-real" : "single-item-real", kind: "db-mock-NOT-TiDB", metrics }, null, 2) + "\n");
  });
  it.each([50, 200, 1000])("MatMed códigos únicos %i mantém atribuição individual e deduplica contratos/preços", async n => {
    const items = Array.from({ length: n }, (_, i) => item({ id: i + 1, tipo: "medicamento", codigoTabela: "20", codigo: `SYN-${i + 1}` }));
    const catalogo = items.map((r, i) => catalog({ id: i + 1, codigo: r.codigo }));
    const r = await equivalent(items, { precos: [], catalogo });
    expect(r.after.every(x => x.valorContratadoUnitario === 11.1357)).toBe(true);
    expect(r.newDb.calls).toBe(4 + Math.ceil(n / 100) + 2 * n);
    metrics.push({ kind: "MatMed-unique", n, before: r.oldDb.calls, after: r.newDb.calls, beforeCounts: r.oldDb.counts, afterCounts: r.newDb.counts, maxConcurrent: r.newDb.maxActive });
    if (process.env.GLOSA_PERFORMANCE_METRICS) fs.writeFileSync(process.env.GLOSA_PERFORMANCE_METRICS, JSON.stringify({ runtime: process.version, baseline: process.env.GLOSA_PERFORMANCE_BASELINE_MODULE ? "main-real" : "single-item-real", kind: "db-mock-NOT-TiDB", metrics }, null, 2) + "\n");
  });
  it("MatMed 50 datas preserva vigência individual e agrupa referências da mesma regra", async () => {
    const items = Array.from({ length: 50 }, (_, i) => item({ id: i + 1, tipo: "medicamento", codigoTabela: "20", dataExecucao: new Date(Date.UTC(2026, 0, 2 + i)).toISOString().slice(0, 10) }));
    const r = await equivalent(items, { precos: [], catalogo: [catalog(), catalog({ id: 2, edicao: "SYN-2", vigenciaInicio: "2026-02-01", valorUnitarioPf: "20" })] });
    expect(r.after[0].valorContratadoUnitario).toBe(11.1357);
    expect(r.after.at(-1)?.valorContratadoUnitario).toBe(22);
    expect(r.newDb.calls).toBe(154);
    metrics.push({ kind: "MatMed-distinct-dates", n: 50, before: r.oldDb.calls, after: r.newDb.calls, beforeCounts: r.oldDb.counts, afterCounts: r.newDb.counts, maxConcurrent: r.newDb.maxActive });
    if (process.env.GLOSA_PERFORMANCE_METRICS) fs.writeFileSync(process.env.GLOSA_PERFORMANCE_METRICS, JSON.stringify({ runtime: process.version, baseline: process.env.GLOSA_PERFORMANCE_BASELINE_MODULE ? "main-real" : "single-item-real", kind: "db-mock-NOT-TiDB", metrics }, null, 2) + "\n");
  });
  it.each(["ausente", "historico", "empate"])("alias legado não normalizado não contamina outro código: %s", async caso => {
    const b = catalog({ id: 2, codigo: "B", codigoTuss: " ALIAS", valorUnitarioPf: "30", vigenciaInicio: "2026-04-01" });
    const c = catalog({ id: 3, codigo: "C", codigoTuss: "ALIAS", valorUnitarioPf: "10",
      vigenciaInicio: caso === "empate" ? "2026-04-01" : "2026-01-01" });
    const items = [item({ codigo: "ALIAS", tipo: "medicamento", codigoTabela: "20" }),
      item({ id: 2, codigo: "B", tipo: "medicamento", codigoTabela: "20" })];
    const r = await equivalent(items, { mode: "somente_brasindice", precos: [], catalogo: caso === "ausente" ? [b] : [b, c] });
    expect(r.after[0]).toMatchObject(caso === "ausente"
      ? { classificacaoContrato: "auditoria_indisponivel", valorContratadoUnitario: null, valorRecursoSugeridoContrato: 0 }
      : { classificacaoContrato: "glosa_indevida", valorContratadoUnitario: 11, valorContratadoTotal: 22, valorRecursoSugeridoContrato: 7 });
    expect(r.after[1]).toMatchObject({ valorContratadoUnitario: 33, valorContratadoTotal: 66, valorRecursoSugeridoContrato: 20 });
  });
  it.each([undefined, null, "0", -1, 100, 0.5])("rótulo inválido do driver %s não reatribui preço/contrato", async tag => {
    const db = { execute: async () => [[{ ...contract(), contextoLeituraContratual: tag }]] } as any;
    const result = await enrich(db, 7, [item(), item({ dataExecucao: "2026-06-02" })]);
    expect(result.every(x => x.classificacaoContrato === "auditoria_indisponivel")).toBe(true);
  });
  it("isola convênios/datas/históricos e aceita custo zero/decimais sem alterar aceite", async () => {
    const items = [item(), item({ codigo: "ZERO", qtde: "3.000", valorPago: "0.00" }), item({ codigo: "CENT", qtde: "3.000", valorPago: "0.29", valorGlosa: "0.01" }), item({ dataExecucao: "2026-03-01" }), item({ dataExecucao: "2026-06-02", convenioId: 9 }), item({ convenioId: 10 }), item({ qtde: "0.000" }), item({ codigo: "" })];
    const r = await equivalent(items, { contratos: [contract(), contract({ id: 12, convenioId: 9 })], precos: [price(), price({ id: 2, valor: "30.00", vigenciaInicio: "2026-06-01" }), price({ id: 3, codigo: "ZERO", valor: "0.00" }), price({ id: 4, codigo: "CENT", valor: "0.10" }), price({ id: 5, convenioId: 9, valor: "90.00" }), price({ id: 6, estabelecimentoId: null, valor: "10.00" }), price({ id: 7, estabelecimentoId: 99, valor: "999.00" }), price({ id: 8, vigenciaInicio: "2027-01-01", valor: "999.00" })] });
    expect(r.after.map(x => x.valorContratadoUnitario)).toEqual([30, 0, 0.1, 20, 90, null, 30, null]);
    expect(r.after[2].valorRecursoSugeridoContrato).toBe(0.01);
  });
  it.each([7, 9])("caches por requisição não misturam hospital %i/global", async h => {
    const r = await equivalent([item()], { contratos: [contract({ estabelecimentoId: h })], precos: [price({ estabelecimentoId: null, valor: "1.00" }), price({ id: 2, estabelecimentoId: h, valor: String(h) + ".00" }), price({ id: 3, estabelecimentoId: 99 })] }, h);
    expect(r.after[0].valorContratadoUnitario).toBe(h);
    const b = banco({ precos: [price({ valor: "37.00" })] });
    expect((await enrich(b.db, 7, [item()]))[0].valorContratadoUnitario).toBe(37);
    expect(b.calls).toBe(2);
  });
  it.each([
    { contratos: [] },
    { contratos: [contract(), contract({ id: 12 })] },
    { contratos: [contract({ status: "renovado", dataFim: null })] },
    { contratos: [contract({ dataInicio: "2026-06-01 12:00:00" })] },
    { precos: [price(), price({ id: 2 })] },
    { precos: [price(), price({ id: 2, ativo: "nao", vigenciaInicio: "2026-05-01" })] },
    { precos: [price({ codigo: "A", codigoAlternativo: "SYN-1" }), price({ id: 2, codigo: "B", codigoAlternativo: "SYN-1" })] },
    { precos: [price(), price({ id: 2, tipo: "diarias" })] },
    { precos: [price({ procedimentoFonte: "preco_portes" })] },
  ])("preserva ausência/ambiguidade e predicados exatos %j", async opts => {
    const r = await equivalent([item(), item({ id: 2, dataExecucao: "2026-06-02" })], opts);
    expect(r.after[0].classificacaoContrato).toBe("indeterminado");
  });
  it("preserva limites inclusivos de contratos e DATE no preço", async () => {
    const r = await equivalent([item({ dataExecucao: "2026-01-01" }), item({ dataExecucao: "2026-12-31" }), item({ dataExecucao: "2027-01-01" })], { contratos: [contract({ status: "vencido" })], precos: [price({ vigenciaInicio: "2026-01-01 23:59:00" })] });
    expect(r.after.map(x => x.classificacaoContrato)).toEqual(["glosa_indevida", "glosa_indevida", "indeterminado"]);
  });
  it("MatMed agrupa códigos sem contaminar origem/tipo, edição, UF/ICMS ou vigência", async () => {
    const items = [item({ tipo: "medicamento", codigoTabela: "20" }), item({ tipo: "material", codigoTabela: "19" }), item({ tipo: "medicamento", codigoTabela: "20", codigo: "SYN-2" }), item({ tipo: "medicamento", codigoTabela: "20", dataExecucao: "2026-02-01" })];
    const r = await equivalent(items, { mode: "brasindice_simpro", precos: [], catalogo: [catalog(), catalog({ id: 2, fonte: "simpro", valorUnitarioPf: "25" }), catalog({ id: 3, codigo: "SYN-2", valorUnitarioPf: "3" }), catalog({ id: 4, vigenciaInicio: "2026-04-01", edicao: "SYN-2", valorUnitarioPf: "20" }), catalog({ id: 5, uf: "SP", aliquotaIcms: "18.00", valorUnitarioPf: "90" }), catalog({ id: 6, uf: "GO", aliquotaIcms: "invalido", valorUnitarioPf: "90" }), catalog({ id: 7, estabelecimentoId: 99, valorUnitarioPf: "90" })] });
    expect(r.after.map(x => x.valorContratadoUnitario)).toEqual([22, 25, 3.3, 11.1357]);
    expect(r.after[0].tabelaContratual).toContain("Ed. SYN-2");
    expect(r.newDb.calls).toBeLessThan(r.oldDb.calls);
  });
  it.each(["hibrida", "tabela_propria_e_brasindice_simpro", "somente_simpro", "brasindice_simpro"])("modo %s e prioridade manual mantêm seleção antiga", async mode => {
    for (const priority of ["sim", "nao"] as const) {
      const r = await equivalent([item({ tipo: "medicamento", codigoTabela: "20" }), item({ tipo: "material", codigoTabela: "19" })], { mode, priority, precos: [price({ tipo: "mat_med" })], catalogo: [catalog(), catalog({ id: 2, fonte: "simpro", valorUnitarioPf: "25" })] });
      const onlyCatalog = ["somente_simpro", "brasindice_simpro"].includes(mode);
      expect(r.after.map(x => x.valorContratadoUnitario)).toEqual(mode === "tabela_propria_e_brasindice_simpro" ? [null, null] :
        onlyCatalog || priority === "nao" ? (mode === "somente_simpro" ? [25, 25] : [11.1357, 25]) : [20, 20]);
    }
  });
  it("mesmo código cruza contratos/datas sem compartilhar regra e mantém código com delimitador", async () => {
    const r = await equivalent([item({ tipo: "medicamento", codigoTabela: "20", dataExecucao: "2026-03-01" }), item({ tipo: "medicamento", codigoTabela: "20", dataExecucao: "2026-06-01" }), item({ tipo: "medicamento", codigoTabela: "20", codigo: "SYN::2" })], { precos: [], contratos: [contract({ dataFim: "2026-03-31" }), contract({ id: 12, dataInicio: "2026-04-01" })], catalogo: [catalog(), catalog({ id: 2, codigo: "SYN::2", valorUnitarioPf: "20" })] });
    expect(r.after.map(x => x.valorContratadoUnitario)).toEqual([11.1357, 11.1357, 22]);
    expect(r.newDb.counts.select_saved_rule).toBe(2);
  });
  it.each(["select_uf", "select_catalog", "execute_price", "execute_contract"])("falha %s mantém fail-closed integral", async fail => {
    const b = banco({ fail });
    const items = [item({ codigo: "" }), item({ tipo: "medicamento", codigoTabela: "20" })];
    const result = await enrich(b.db, 7, items);
    expect(result.every(x => x.classificacaoContrato === "auditoria_indisponivel" && x.valorRecursoSugeridoContrato === 0)).toBe(true);
    expect(result[1]).toMatchObject({ glosaAceita: 1, valorRecurso: "0.00", recursoId: 19 });
  });
  it("sem regra manual salva, catálogo ausente/ambíguo e MatMed própria permanecem fechados", async () => {
    const items = [item({ tipo: "medicamento", codigoTabela: "20" })];
    for (const opts of [{ saved: false }, { catalogo: [] }, { catalogo: [catalog(), catalog({ id: 2 })] }, { catalogo: [catalog(), catalog({ id: 2, aliquotaIcms: "17.00" })] }]) {
      const r = await equivalent(items, opts);
      expect(r.after[0].valorRecursoSugeridoContrato).toBe(0);
      expect(["indeterminado", "auditoria_indisponivel"]).toContain(r.after[0].classificacaoContrato);
    }
  });
  it("caminho bloqueante de conciliação mantém duas rechecagens e locks por item", async () => {
    const b = banco();
    const rows = [1, 2].map(id => ({ id, convenioId: 8, codigoItem: "SYN-1", tipoItem: "taxas", dataExecucao: "2026-06-01", quantidade: "2.000", valorPago: "15.00", valorGlosa: "20.00" }));
    const result = await enriquecerGlosasConciliacaoComTabelasETipo(b.db, 7, rows, true);
    expect(result.every(x => x.valorRecursoSugeridoContrato === 20)).toBe(true);
    expect(b.calls).toBe(4);
    expect(b.queries.every(q => q.sql.includes("FOR UPDATE") && !q.sql.includes("UNION ALL"))).toBe(true);
  });
});

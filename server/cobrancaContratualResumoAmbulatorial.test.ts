import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const m = vi.hoisted(() => ({ getDb: vi.fn(), permission: vi.fn() }));
vi.mock("./db", async original => ({ ...(await original<any>()), getDb: m.getDb, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./contaContextoMedicoDrizzle", () => ({ criarServicoContaContextoMedicoParaUsuario: vi.fn() }));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: vi.fn() }));
vi.mock("./fabricaXmlSeguro", () => ({ criarArquivoXmlFabricaProtegido: vi.fn(), confirmarArquivoXmlFabrica: vi.fn(), decodificarXmlFabricaBase64: vi.fn() }));
vi.mock("./connectors/EasyVisionConnector", () => ({ EasyVisionConnector: class {} }));
vi.mock("./connectors/OracleConnector", () => ({ OracleConnector: class {} }));
vi.mock("./connectors/MysqlConnector", () => ({ MysqlConnector: class {} }));
vi.mock("./connectors/SqlServerConnector", () => ({ SqlServerConnector: class {} }));
import { contasConvenioItens, contasConvenioResumo, fabricaContas, estabelecimentos, permissoesEstabelecimento, tabelasPreco } from "../drizzle/schema";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { enriquecerResumoAmbulatorial, resumirContratoAmbulatorial, type ContaAvisoAmbulatorial } from "./cobrancaContratualResumoAmbulatorial";
const dialect = new MySqlDialect();
const user = { id: 71, role: "user" };
const account = { id: 9, hospitalEstabelecimentoId: 20, convenioId: 30, numeroGuia: "SYN-GUIA", numeroLote: "SYN-LOTE",
  tipoAtendimento: "ambulatorio_sadt", arquivoXmlFinalId: 8, contaConvenioResumoId: 80, updatedAt: "2026-11-01T12:00:00.000Z",
  statusAuditoriaRegras: "revisado", totalDivergenciasRegras: 0, setorAtual: "faturamento", statusSetor: "em_andamento" };
const item = (extra = {}) => ({ id: 1, estabelecimentoId: 20, convenioId: 30, numeroConta: "SYN-GUIA", numeroLote: "SYN-LOTE",
  origem: "XML", arquivoId: 8, competencia: "2026/02", dataExecucao: "2026-02-10", codigoItem: "SYN-X", quantidade: "2.0000",
  valorUnitario: "999.0000", valorTotal: "150.00", statusAnalise: "revisado", divergencias: [{ tipo: "SYN" }], ...extra });
const price = (id: number, valor: string, vigenciaInicio: string, extra = {}) => ({ id, convenioId: 30, estabelecimentoId: 20,
  codigo: "SYN-X", nome: "Sintético", valor, vigenciaInicio, ativo: "sim", tipo: "procedimentos", procedimentoFonte: "dados_completo", ...extra });
function fixture(opts: any = {}) {
  const itens = opts.itens ?? [item()];
  const summary = { id: 80, estabelecimentoId: 20, convenioId: 30, numeroConta: "SYN-GUIA", numeroLote: "SYN-LOTE", origem: "XML",
    arquivoHospitalId: 8, competencia: "2026/02", totalItens: itens.length, valorTotal: "150.00", ...opts.snapshot };
  const state = new Map<any, any[]>([
    [fabricaContas, opts.accounts ?? [{ ...account, ...opts.account }]], [contasConvenioResumo, opts.snapshots ?? [summary]],
    [contasConvenioItens, itens], [tabelasPreco, opts.prices ?? [price(1, "100.00", "2026-01-01"), price(2, "200.00", "2026-03-01"), price(3, "999.00", "2026-01-01", { estabelecimentoId: 99 })]],
    [estabelecimentos, [{ id: 20, ativo: "sim" }, { id: 99, ativo: "sim" }]],
    [permissoesEstabelecimento, [{ userId: 71, estabelecimentoId: 20, podeVisualizar: "sim" }]],
  ]);
  const reads: { table?: unknown; sql: string; params: unknown[] }[] = [];
  let accountReads = 0;
  function filtered(table: any, q: { sql: string; params: unknown[] }) {
    const columns = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, value]: any) => [value.name, key]));
    const pairs = [...q.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)].map(match => [columns[match[1]], q.params[(q.sql.slice(0, match.index).match(/\?/g) ?? []).length]]);
    let rows = (state.get(table) ?? []).filter(row => pairs.every(([key, value]) => row[key as string] === value));
    if (table === fabricaContas) {
      accountReads++;
      if (opts.changedAfterPrice && accountReads === 2) rows = rows.map(r => ({ ...r, arquivoXmlFinalId: 88, contaConvenioResumoId: 880 }));
      if (q.sql.includes("EXISTS")) rows = rows.filter(row => (state.get(contasConvenioResumo) ?? []).some(s => s.id === row.contaConvenioResumoId && s.origem === "XML"
        && s.estabelecimentoId === row.hospitalEstabelecimentoId && s.convenioId === row.convenioId && s.numeroConta === row.numeroGuia
        && s.numeroLote === row.numeroLote && s.arquivoHospitalId === row.arquivoXmlFinalId && q.params.includes(s.competencia)));
    }
    return rows;
  }
  const db: any = {
    select: vi.fn((projection: any) => {
      let table: any, query: any;
      const chain: any = { from(t: any) { table = t; return chain; }, innerJoin() { return chain; },
        where(q: any) { query = dialect.sqlToQuery(q); reads.push({ table, ...query }); return chain; },
        orderBy() { return chain; }, limit() { return chain; },
        then(resolve: any, reject: any) {
          if (opts.fail === table) return Promise.reject(new Error("SYN_PRIVATE_SELECT_FAILURE")).then(resolve, reject);
          const rows = table === tabelasPreco ? state.get(table) : filtered(table, query);
          return Promise.resolve(!projection || table === tabelasPreco ? rows : rows.map((r: any) => Object.fromEntries(Object.keys(projection).map(key => [key, r[key]])))).then(resolve, reject);
        },
      }; return chain;
    }),
    execute: vi.fn(async (s: any) => {
      const q = dialect.sqlToQuery(s); reads.push(q);
      if (q.sql.includes("fabrica_metas")) return [[{ observacao: JSON.stringify({ cargoSetor: "Sintético", setoresPermitidos: opts.sectors ?? ["faturamento"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false }) }], []];
      const rows = state.get(fabricaContas)!.filter(a => a.hospitalEstabelecimentoId === 20 && (opts.sectors ?? ["faturamento"]).includes(a.setorAtual));
      if (q.sql.includes("COUNT(*)")) return [[{ total: rows.length }], []];
      const cols = getTableColumns(fabricaContas);
      return [rows.map(a => Object.fromEntries(Object.entries(a).map(([key, value]) => [(cols as any)[key]?.name ?? key, value]))), []];
    }),
    insert: vi.fn(), update: vi.fn(), delete: vi.fn(), transaction: vi.fn(),
  };
  m.getDb.mockResolvedValue(db);
  return { db, reads, state, summary, itens };
}
function noWrites(f: ReturnType<typeof fixture>) {
  for (const op of [f.db.insert, f.db.update, f.db.delete, f.db.transaction]) expect(op).not.toHaveBeenCalled();
  expect(f.reads.every(q => !/\b(UPDATE|INSERT|DELETE|ALTER|CREATE|DROP)\b/i.test(q.sql))).toBe(true);
}
const caller = (u: any = user) => fabricaFaturamentoRouter.createCaller({ user: u, req: {}, res: {} } as any);
const list = { hospitalEstabelecimentoId: 20, tipoAtendimento: "ambulatorio_sadt" as const };
beforeEach(() => { vi.clearAllMocks(); m.permission.mockResolvedValue(true); });
describe("PR186 — agregado de listagem sobre XML vigente (somente leitura)", () => {
  it.each([undefined, false])("opt-in %s não acrescenta campos ou consultas de XML/preços", async incluirComparativoContratual => {
    const f = fixture(); const r = await caller().listarContas({ ...list, incluirComparativoContratual });
    expect(r.contas[0]).not.toHaveProperty("avisoContratual");
    expect(f.reads.some(q => [contasConvenioItens, contasConvenioResumo, tabelasPreco].includes(q.table as any))).toBe(false); noWrites(f);
  });
  it("router mantém status revisado/regras zero e publica aviso atual independente do erro histórico", async () => {
    const f = fixture(); const before = structuredClone(f.itens); const r = await caller().listarContas({ ...list, incluirComparativoContratual: true });
    expect(r.contas[0]).toMatchObject({ statusAuditoriaRegras: "revisado", totalDivergenciasRegras: 0,
      avisoContratual: { status: "disponivel", totalItens: 1, acima: 0, abaixo: 1, diferencaAbaixo: "50.00" } });
    expect(f.reads.some(q => q.sql.includes("fabrica_erros_conta"))).toBe(false); expect(f.itens).toEqual(before); noWrites(f);
  });
  it("isola exatamente hospital/convênio/conta/lote/XML/competência e ignora versões históricas/bancárias", async () => {
    const f = fixture({ itens: [item(), item({ id: 2, estabelecimentoId: 99 }), item({ id: 3, convenioId: 99 }), item({ id: 4, numeroConta: "OUTRA" }),
      item({ id: 5, numeroLote: "OUTRO" }), item({ id: 6, arquivoId: 7 }), item({ id: 7, competencia: "2026/03" }), item({ id: 8, origem: "BANCO_CLIENTE" })], snapshot: { totalItens: 1 } });
    expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ totalItens: 1, abaixo: 1 });
    const q = f.reads.find(q => q.table === contasConvenioItens)!;
    expect(q.params).toEqual(["XML", 20, 30, "SYN-GUIA", "SYN-LOTE", 8, "2026/02"]); noWrites(f);
  });
  it("duas guias/hospitais na coleção não contaminam o agregado da guia", async () => {
    const f = fixture(); const r = await enriquecerResumoAmbulatorial(f.db, [account, { ...account, id: 10, hospitalEstabelecimentoId: 99 }, { ...account, id: 11, numeroGuia: "OUTRA" }]);
    expect(r.map(c => c.avisoContratual?.status)).toEqual(["disponivel", "indeterminado", "indeterminado"]); noWrites(f);
  });
  it.each(["arquivoXmlFinalId", "contaConvenioResumoId", "convenioId", "numeroGuia", "numeroLote", "updatedAt"])("campo %s ausente não gera base nem zero", async key => {
    const f = fixture(); expect(await resumirContratoAmbulatorial(f.db, { ...account, [key]: null } as ContaAvisoAmbulatorial)).toMatchObject({ status: "indeterminado", totalItens: null });
    expect(f.db.select).not.toHaveBeenCalled(); noWrites(f);
  });
  it("snapshot duplicado ou de origem ambígua não é escolhido arbitrariamente", async () => {
    for (const snapshots of [[{ ...fixture().summary }, { ...fixture().summary, id: 81 }], [{ ...fixture().summary, origem: "BANCO_CLIENTE" }]]) {
      const f = fixture({ snapshots }); expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "indeterminado", acima: null });
      expect(f.reads.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f);
    }
  });
  it("duas contas da mesma identidade vigente ou ponteiro stale fecham sem somar", async () => {
    for (const accounts of [[account, { ...account, id: 10 }], [{ ...account, arquivoXmlFinalId: 7 }], [{ ...account, updatedAt: "2026-11-02T12:00:00.000Z" }]]) {
      const f = fixture({ accounts }); expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "indeterminado", totalItens: null }); noWrites(f);
    }
  });
  it("troca de versão durante os preços descarta agregado, sem erro financeiro fabricado", async () => {
    const f = fixture({ changedAfterPrice: true }); expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "indeterminado", diferencaAbaixo: null }); noWrites(f);
  });
  it("zero autoritativo é vazio explícito, não ausência conforme; perda de itens não vira zero", async () => {
    const f = fixture({ itens: [], snapshot: { totalItens: 0, valorTotal: "0.00" } });
    expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "disponivel", totalItens: 0, acima: 0, abaixo: 0, conformes: 0 });
    expect(f.reads.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f);
    const lost = fixture({ itens: [], snapshot: { totalItens: 1, valorTotal: "150.00" } });
    expect(await resumirContratoAmbulatorial(lost.db, account)).toMatchObject({ status: "indeterminado", totalItens: null }); noWrites(lost);
  });
  it.each([{ totalItens: 2 }, { valorTotal: "999.00" }, { valorTotal: null }])("totais inconsistentes %s não provam agregado", async snapshot => {
    const f = fixture({ snapshot }); expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "indeterminado", abaixo: null }); noWrites(f);
  });
  it.each([contasConvenioResumo, contasConvenioItens, tabelasPreco])("falha em leitura %s preserva listagem e não vira zero", async fail => {
    const f = fixture({ fail }); const r = await caller().listarContas({ ...list, incluirComparativoContratual: true });
    expect(r.contas).toHaveLength(1); expect(r.contas[0].avisoContratual).toMatchObject({ status: "indisponivel", acima: null, abaixo: null,
      conformes: null, diferencaAcima: null, diferencaAbaixo: null });
    expect(JSON.stringify(r)).not.toContain("SYN_PRIVATE_SELECT_FAILURE"); noWrites(f);
  });
  it("datas individuais/decimal/TUSS/duplicados/zero sem cancelar acima com abaixo", async () => {
    const f = fixture({ itens: [item({ valorTotal: "200.00" }), item({ id: 2, quantidade: "1.0000", valorTotal: "250.01", dataExecucao: "2026-03-10", codigoItem: "LOCAL", codigoItemTuss: "SYN-X" }),
      item({ id: 3, valorTotal: "150.00" }), item({ id: 4, quantidade: "0.0000", valorTotal: "0.00" }), item({ id: 5, valorTotal: "200.00", dataExecucao: null })], snapshot: { valorTotal: "800.01" } });
    expect(await resumirContratoAmbulatorial(f.db, account)).toEqual({ status: "parcial", totalItens: 5, acima: 1, abaixo: 1, conformes: 2,
      semBase: 1, indisponiveis: 0, diferencaAcima: "50.01", diferencaAbaixo: "50.00" });
    const prices = f.reads.filter(q => q.table === tabelasPreco);
    expect(prices.map(q => q.params)).toEqual(expect.arrayContaining([expect.arrayContaining(["2026-02-10", 20, 30]), expect.arrayContaining(["2026-03-10", 20, 30])])); noWrites(f);
  });
  it("sem preço elegível permanece parcial, nunca verde ou conforme zero", async () => {
    const f = fixture({ prices: [] }); expect(await resumirContratoAmbulatorial(f.db, account)).toMatchObject({ status: "parcial", semBase: 1, conformes: 0 }); noWrites(f);
  });
  it("seleção sem tipo explícito ou bancária/internação não habilita agregado", async () => {
    const f = fixture(); const r = await caller().listarContas({ hospitalEstabelecimentoId: 20, incluirComparativoContratual: true });
    expect(r.contas[0]).not.toHaveProperty("avisoContratual");
    const e = await enriquecerResumoAmbulatorial(f.db, [{ ...account, tipoAtendimento: "internacao" }]);
    expect(e[0]).not.toHaveProperty("avisoContratual"); expect(f.reads.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f);
  });
  it.each(["hospital", "anonimo"])("nega %s sem ler XML/preços", async mode => {
    const f = fixture(); if (mode === "hospital") m.permission.mockImplementation(async (_u, h) => h === 2160001);
    await expect(caller(mode === "anonimo" ? null : user).listarContas({ ...list, incluirComparativoContratual: true })).rejects.toMatchObject({ code: mode === "anonimo" ? "UNAUTHORIZED" : "FORBIDDEN" });
    expect(f.db.select).not.toHaveBeenCalled(); noWrites(f);
  });
  it("router só agrega contas da página/hospitais/setores autorizados", async () => {
    const f = fixture({ accounts: [account, { ...account, id: 10, hospitalEstabelecimentoId: 99 }, { ...account, id: 11, setorAtual: "recursos" }] });
    const r = await caller().listarContas({ ...list, incluirComparativoContratual: true }); expect(r.contas.map(c => c.id)).toEqual([9]);
    const listQuery = f.reads.find(q => q.sql.includes("fc.*"))!;
    expect(listQuery.sql).toContain("fc.hospital_estabelecimento_id"); expect(listQuery.sql).toContain("fc.setor_atual");
    expect(listQuery.params).toEqual(expect.arrayContaining([20, "faturamento"])); noWrites(f);
  });
});

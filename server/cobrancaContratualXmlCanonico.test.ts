import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns, type SQL } from "drizzle-orm";
import { contasConvenioItens, contasConvenioResumo, fabricaContas, tabelasPreco } from "../drizzle/schema";
const m = vi.hoisted(() => ({ getDb: vi.fn(), permission: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.getDb, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./contaContextoMedicoDrizzle", () => ({ criarServicoContaContextoMedicoParaUsuario: vi.fn() }));
vi.mock("./connectors/WarleineConnector", () => ({ WarleineConnector: class {} }));
vi.mock("./connectors/EasyVisionConnector", () => ({ EasyVisionConnector: class {} }));
vi.mock("./connectors/OracleConnector", () => ({ OracleConnector: class {} }));
vi.mock("./connectors/SqlServerConnector", () => ({ SqlServerConnector: class {} }));
vi.mock("./connectors/MysqlConnector", () => ({ MysqlConnector: class {} }));
import { contasConvenioRouter } from "./routers/contasConvenioRouter";
import { enriquecerItensContaComContrato } from "./cobrancaContratualItensConta";
const dialect = new MySqlDialect();
const base = { numeroConta: "SYN-CONTA", estabelecimentoId: 10, origem: "XML" as const };
const caller = () => contasConvenioRouter.createCaller({ user: { id: 7, role: "user" }, req: {}, res: {} } as any);
function item(extra = {}) {
  return { id: 1, ...base, convenioId: 20, codigoItem: "SYN-X", codigoItemTuss: null, quantidade: "2.0000",
    valorUnitario: "999.0000", valorTotal: "150.00", dataExecucao: new Date("2026-02-10T12:00:00Z"),
    numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", statusAnalise: "revisado", divergencias: [{ tipo: "SYN" }], ...extra };
}
function fixture(options: { itens?: ReturnType<typeof item>[]; falha?: boolean } = {}) {
  const original = options.itens ?? [item()];
  const queries: { table: unknown; sql: string; params: unknown[] }[] = [];
  const price = (id: number, valor: string, date: string, extra = {}) => ({ id, estabelecimentoId: 10, convenioId: 20, codigo: "SYN-X", nome: "Sintético", valor,
    tipo: "procedimentos", procedimentoFonte: "dados_completo", ativo: "sim", porte: null, vigenciaInicio: new Date(date), ...extra });
  const db = {
    select: vi.fn((projection?: Record<string, unknown>) => {
      let table: unknown; let query: ReturnType<MySqlDialect["sqlToQuery"]>;
      const chain = {
        from(t: unknown) { table = t; return chain; }, innerJoin() { return chain; },
        where(q: SQL) { query = dialect.sqlToQuery(q); queries.push({ table, ...query }); return chain; },
        orderBy() { return chain; }, groupBy() { return chain; },
        then(resolve: (rows: unknown[]) => unknown, reject: (e: Error) => unknown) {
          if (table === tabelasPreco) return (options.falha ? Promise.reject(new Error("SYN_PRIVATE_FAILURE")) : Promise.resolve([
            price(1, "100.00", "2026-01-01"), price(2, "200.00", "2026-03-01"),
            price(3, "999.00", "2026-01-01", { estabelecimentoId: 99 }),
          ])).then(resolve, reject);
          if (table === contasConvenioResumo) return Promise.resolve([]).then(resolve, reject);
          if (projection) return Promise.resolve([]).then(resolve, reject);
          const columns = Object.fromEntries(Object.entries(getTableColumns(contasConvenioItens)).map(([k, v]) => [v.name, k]));
          const pairs = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)].map(match => {
            const index = (query.sql.slice(0, match.index).match(/\?/g) ?? []).length;
            return [columns[match[1]], query.params[index]] as const;
          });
          return Promise.resolve(original.filter(row => pairs.every(([key, value]) => (row as any)[key] === value))).then(resolve, reject);
        },
      }; return chain;
    }),
    execute: vi.fn(), update: vi.fn(), insert: vi.fn(), delete: vi.fn(), transaction: vi.fn(),
  };
  m.getDb.mockResolvedValue(db);
  return { db, queries, original };
}
function noWrites(db: ReturnType<typeof fixture>["db"]) {
  for (const fn of [db.execute, db.update, db.insert, db.delete, db.transaction]) expect(fn).not.toHaveBeenCalled();
}
beforeEach(() => { vi.clearAllMocks(); m.permission.mockResolvedValue(true); });

describe("Revisão independente — aviso por item exige XML atual não ambíguo", () => {
  it("não publica conformidade contratual quando o único item pertence a XML histórico e a conta vigente aponta outro arquivo", async () => {
    const f = fixture();
    const vigente = { id: 91, hospitalEstabelecimentoId: 10, convenioId: 20, numeroGuia: "SYN-CONTA", numeroLote: "SYN-LOTE", tipoAtendimento: "ambulatorio_sadt", arquivoXmlFinalId: 9, contaConvenioResumoId: 90, updatedAt: "2026-11-02T12:00:00.000Z" };
    const snapshot = { id: 90, origem: "XML", estabelecimentoId: 10, convenioId: 20, numeroConta: "SYN-CONTA", numeroLote: "SYN-LOTE", arquivoHospitalId: 9, competencia: "2026/02", totalItens: 1, valorTotal: "200.00" };
    const oldSelect = f.db.select;
    let canonicalReads = 0;
    f.db.select = vi.fn((projection?: Record<string, unknown>) => {
      const chain = oldSelect(projection);
      const from = chain.from.bind(chain);
      chain.from = (table: unknown) => {
        if (table === fabricaContas || table === contasConvenioResumo) {
          canonicalReads++;
          chain.then = (resolve: any, reject: any) => Promise.resolve(table === fabricaContas ? [vigente] : [snapshot]).then(resolve, reject);
        }
        return from(table);
      };
      return chain;
    });
    const r = await caller().listarItens({ ...base, numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", incluirComparativoContratual: true });
    noWrites(f.db);
    expect(r.items[0].arquivoId).toBe(8);
    expect(r.items[0].statusCobrancaContrato, "XML histórico não pode ser tratado como comparação disponível do XML vigente").toBe("indeterminado");
  });
  it("não publica comparação disponível sem resumo XML autoritativo que confirme os itens", async () => {
    const f = fixture();
    const r = await caller().listarItens({ ...base, numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", incluirComparativoContratual: true });
    noWrites(f.db);
    expect(r.items[0].statusCobrancaContrato, "sem snapshot XML atual a comparação deve permanecer indeterminada").toBe("indeterminado");
  });
});

const contaAtual = { id: 91, hospitalEstabelecimentoId: 10, convenioId: 20, numeroGuia: "SYN-CONTA", numeroLote: "SYN-LOTE",
  tipoAtendimento: "ambulatorio_sadt", arquivoXmlFinalId: 8, contaConvenioResumoId: 90, updatedAt: "2026-11-02T12:00:00.000Z" };
const resumoAtual = { id: 90, origem: "XML", estabelecimentoId: 10, convenioId: 20, numeroConta: "SYN-CONTA", numeroLote: "SYN-LOTE",
  arquivoHospitalId: 8, competencia: "2026/02", totalItens: 1, valorTotal: "150.00" };
function canonicalFixture(options: { itens?: ReturnType<typeof item>[]; accounts?: unknown[]; snapshots?: unknown[];
  account?: Record<string, unknown>; snapshot?: Record<string, unknown>; afterPrice?: "versao" | "ponteiros" | "duplicada";
  fail?: unknown; changedItem?: boolean } = {}) {
  const f = fixture({ itens: options.itens });
  const state = new Map<unknown, any[]>([
    [fabricaContas, options.accounts ?? [{ ...contaAtual, ...options.account }]],
    [contasConvenioResumo, options.snapshots ?? [{ ...resumoAtual, ...options.snapshot }]],
  ]);
  const oldSelect = f.db.select;
  f.db.select = vi.fn((projection?: Record<string, unknown>) => {
    const chain = oldSelect(projection), from = chain.from.bind(chain), where = chain.where.bind(chain);
    const then = chain.then.bind(chain);
    let table: unknown, query: ReturnType<MySqlDialect["sqlToQuery"]>;
    chain.where = (sql: SQL) => { query = dialect.sqlToQuery(sql); return where(sql); };
    chain.from = t => { table = t; return from(t); };
    chain.then = (resolve: any, reject: any) => {
      if (options.fail === table) return Promise.reject(new Error("SYN_CANONICAL_FAILURE")).then(resolve, reject);
      if (state.has(table)) {
        const columns = Object.fromEntries(Object.entries(getTableColumns(table as any)).map(([k, v]: any) => [v.name, k]));
        const pairs = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*=\s*\?/g)].map(match =>
          [columns[match[1]], query.params[(query.sql.slice(0, match.index).match(/\?/g) ?? []).length]]);
        let rows = (state.get(table) ?? []).filter(row => pairs.every(([key, value]) => row[key as string] === value));
        if (table === fabricaContas && query.sql.includes("EXISTS")) rows = rows.filter(row => (state.get(contasConvenioResumo) ?? []).some(s =>
          s.id === row.contaConvenioResumoId && s.origem === "XML" && s.estabelecimentoId === row.hospitalEstabelecimentoId
          && s.convenioId === row.convenioId && s.numeroConta === row.numeroGuia && s.numeroLote === row.numeroLote
          && s.arquivoHospitalId === row.arquivoXmlFinalId && query.params.includes(s.competencia)));
        return Promise.resolve(rows).then(resolve, reject);
      }
      return then((rows: any[]) => {
        if (table === tabelasPreco && options.afterPrice) {
          const current = state.get(fabricaContas) ?? [];
          state.set(fabricaContas, options.afterPrice === "duplicada" ? [...current, { ...contaAtual, id: 92 }]
            : current.map(row => options.afterPrice === "versao" ? { ...row, updatedAt: "2026-11-03T12:00:00.000Z" }
              : { ...row, arquivoXmlFinalId: 9, contaConvenioResumoId: 99 }));
        }
        if (table === contasConvenioItens && options.changedItem && !projection && query.params.includes(20))
          rows = rows.map(row => ({ ...row, quantidade: "3.0000" }));
        return resolve(rows);
      }, reject);
    };
    return chain;
  });
  return f;
}
const optIn = { ...base, numeroLote: "SYN-LOTE", arquivoId: 8, competencia: "2026/02", incluirComparativoContratual: true };
function expectClosed(r: any, f: ReturnType<typeof fixture>, status = "indeterminado", prices = false) {
  expect(r.items).toHaveLength(f.original.length);
  for (const row of r.items) expect(row).toMatchObject({ valorContratadoTabela: null, valorContratadoTotal: null,
    diferencaContratoXml: null, statusAuditoriaContrato: status, statusCobrancaContrato: status === "indisponivel" ? "auditoria_indisponivel" : "indeterminado" });
  expect(f.queries.some(q => q.table === tabelasPreco)).toBe(prices); noWrites(f.db);
}
describe("P2-01 — guarda compartilhada por item antes e depois dos preços", () => {
  it("XML canônico único publica comparação e consulta identidade/versão com binds exatos", async () => {
    const f = canonicalFixture(); const before = structuredClone(f.original);
    const r = await caller().listarItens(optIn);
    expect(r.items[0]).toMatchObject({ ...f.original[0], statusAuditoriaContrato: "disponivel", statusCobrancaContrato: "cobranca_menor_contrato",
      valorContratadoTotal: 200, diferencaContratoXml: 50 });
    expect(f.original).toEqual(before); noWrites(f.db);
    const accounts = f.queries.filter(q => q.table === fabricaContas);
    expect(accounts).toHaveLength(3); expect(accounts[0].params).toEqual([10, 20, "SYN-CONTA", "SYN-LOTE"]);
    expect(accounts.slice(1).every(q => q.sql.includes("EXISTS"))).toBe(true);
    expect(f.queries.find(q => q.table === contasConvenioResumo)?.params).toEqual(["XML", 10, 20, "SYN-CONTA", "SYN-LOTE", 8]);
  });
  it.each([undefined, false])("sem opt-in %s preserva histórico e não consulta conta/resumo/preços", async incluirComparativoContratual => {
    const f = canonicalFixture({ account: { arquivoXmlFinalId: 9 } });
    const r = await caller().listarItens({ ...optIn, incluirComparativoContratual });
    expect(r.items).toEqual(f.original);
    expect(f.queries.some(q => [fabricaContas, contasConvenioResumo, tabelasPreco].includes(q.table as any))).toBe(false); noWrites(f.db);
  });
  it.each([
    { accounts: [] }, { accounts: [contaAtual, { ...contaAtual, id: 92 }] },
    { account: { arquivoXmlFinalId: 9 } }, { account: { contaConvenioResumoId: 99 } }, { account: { updatedAt: null } },
    { account: { arquivoXmlFinalId: null } }, { account: { contaConvenioResumoId: null } }, { account: { tipoAtendimento: "desconhecido" } },
    { snapshots: [] }, { snapshots: [resumoAtual, { ...resumoAtual, id: 92 }] },
    { snapshot: { origem: "BANCO_CLIENTE" } }, { snapshot: { estabelecimentoId: 99 } }, { snapshot: { convenioId: 99 } },
    { snapshot: { competencia: "2026/13" } }, { snapshot: { totalItens: 2 } }, { snapshot: { valorTotal: "999.00" } },
    { snapshot: { valorTotal: null } },
  ])("identidade/ponteiro/resumo inconsistente fecha antes dos preços: %j", async options => {
    const f = canonicalFixture(options); expectClosed(await caller().listarItens(optIn), f);
  });
  it.each([null, "", "NaN", "-1.00"])("valor XML inválido %s não vira soma zero nem preço disponível", async valorTotal => {
    const f = canonicalFixture({ itens: [item({ valorTotal })], snapshot: { valorTotal: "0.00" } });
    expectClosed(await caller().listarItens(optIn), f);
  });
  it.each(["versao", "ponteiros", "duplicada"] as const)("mudança %s durante preço descarta todos os valores do aviso", async afterPrice => {
    const f = canonicalFixture({ afterPrice }); expectClosed(await caller().listarItens(optIn), f, "indeterminado", true);
  });
  it.each([fabricaContas, contasConvenioResumo])("falha da guarda em %s é neutra/sanitizada e não compara", async fail => {
    const f = canonicalFixture({ fail }); const r = await caller().listarItens(optIn);
    expectClosed(r, f, "indisponivel"); expect(JSON.stringify(r)).not.toContain("SYN_CANONICAL_FAILURE");
  });
  it("falha ao ler itens canônicos preserva o XML legado e não compara", async () => {
    const f = canonicalFixture({ fail: contasConvenioItens });
    const { enriquecerItensXmlAtuaisComContrato } = await import("./cobrancaContratualItensConta");
    const items = await enriquecerItensXmlAtuaisComContrato(f.db as any, 10, f.original as any);
    expectClosed({ items }, f, "indisponivel"); expect(JSON.stringify(items)).not.toContain("SYN_CANONICAL_FAILURE");
  });
  it("IDs duplicados no snapshot não são somados nem comparados", async () => {
    const f = canonicalFixture({ itens: [item(), item()], snapshot: { totalItens: 2, valorTotal: "300.00" } });
    expectClosed(await caller().listarItens(optIn), f);
  });
  it("mudança de campos financeiros entre leitura legada/canônica não publica aviso", async () => {
    const f = canonicalFixture({ changedItem: true }); expectClosed(await caller().listarItens(optIn), f);
  });
  it("zero autoritativo válido compara sem fallback ao unitário", async () => {
    const f = canonicalFixture({ itens: [item({ quantidade: "0.0000", valorTotal: "0.00" })], snapshot: { valorTotal: "0.00" } });
    const r = await caller().listarItens(optIn);
    expect(r.items[0]).toMatchObject({ valorTotal: "0.00", valorUnitario: "999.0000", valorContratadoTotal: 0,
      diferencaContratoXml: 0, statusCobrancaContrato: "conforme_contrato" }); noWrites(f.db);
  });
  it("tipoItem pode ser subconjunto após validar quantidade/soma do snapshot inteiro", async () => {
    const f = canonicalFixture({ itens: [item({ tipoItem: "A" }), item({ id: 2, tipoItem: "B" })], snapshot: { totalItens: 2, valorTotal: "300.00" } });
    const r = await caller().listarItens({ ...optIn, tipoItem: "A" });
    expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ id: 1, valorContratadoTotal: 200, diferencaContratoXml: 50 }); noWrites(f.db);
  });
  it("timestamp Date real do Drizzle confirma a mesma versão sem cast", async () => {
    const f = canonicalFixture({ account: { updatedAt: new Date(contaAtual.updatedAt) } });
    const r = await caller().listarItens(optIn);
    expect(r.items[0]).toMatchObject({ statusAuditoriaContrato: "disponivel", diferencaContratoXml: 50 }); noWrites(f.db);
  });
  it("isolamento legado por maior arquivo não autoriza comparação de versão não canônica", async () => {
    const f = canonicalFixture({ itens: [item(), item({ id: 2, arquivoId: 9 })] });
    const r = await caller().listarItens({ ...base, incluirComparativoContratual: true });
    expect(r.loteIsoladoAutomaticamente).toBe(true);
    expect(r.items).toHaveLength(1); expect(r.items[0]).toMatchObject({ id: 2, arquivoId: 9, statusCobrancaContrato: "indeterminado",
      statusAuditoriaContrato: "indeterminado", valorContratadoTotal: null, diferencaContratoXml: null });
    expect(f.queries.some(q => q.table === tabelasPreco)).toBe(false); noWrites(f.db);
  });
});

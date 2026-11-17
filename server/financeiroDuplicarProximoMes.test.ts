import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getDb: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
}));

import { getDb, verificarPermissaoEstabelecimento } from "./db";
import { financeiroRouter } from "./routers/financeiroRouter";
import { somarDiasCivis, somarMesesCivis } from "../shared/financeiroCivilDate";

const caller = () => financeiroRouter.createCaller({ user: { id: 42, role: "admin" }, req: {}, res: {} } as any);
const original = (id = 10, extra = {}) => ({
  id, empresaId: 1, categoriaId: 3, tipoId: 4, custoId: 5, bancoId: 2, centroCustoId: 6, clienteId: 7,
  descricao: "Fixture sintética", valor: "10.00", dataVencimento: new Date("2026-01-31T12:00:00Z"),
  dataPagamento: new Date("2026-01-31T12:00:00Z"), pago: "sim", dataRecebimento: new Date("2026-01-31T12:00:00Z"), recebido: "sim",
  observacoes: "Fixture", tipoServico: "Fixture", descricaoServico: "Fixture", boletoSolicitacaoId: "synthetic-boleto",
  boletoLinhaDigitavel: "synthetic-line", boletoPixCopiaCola: "synthetic-pix", notaFiscalKey: "synthetic-nf", emailEnviado: "sim", ...extra,
});

/** Interpreta somente os predicados de PK/escopo da fixture. Não certifica locks
 * físicos; autorização e consumidores reais NÃO são substituídos por helpers. */
function mockFinanceiroDb({ transacoes = [] as any[], recebiveis = [] as any[], revokeOnTx = false } = {}) {
  const tables: Record<string, any[]> = {
    fin_transacoes: transacoes, fin_recebiveis: recebiveis,
    fin_empresas: [{ id: 1, estabelecimentoId: 1 }],
    fin_bancos: [{ id: 2, estabelecimentoId: 1 }, { id: 3, estabelecimentoId: 1 }],
    fin_clientes: [{ id: 7, empresaId: 1 }, { id: 8, empresaId: 1 }],
    users: [{ id: 42, role: "user" }],
    permissoesEstabelecimento: [{ id: 1, userId: 42, estabelecimentoId: 1, podeEditar: "sim" }],
  };
  const inserted: Record<string, any[]> = { fin_transacoes: [], fin_recebiveis: [] };
  const locks: string[] = [];
  const dialect = new MySqlDialect();
  const select = (inTx: boolean) => () => ({ from: (table: any) => {
    const name = getTableName(table);
    let query: any;
    const chain: any = {
      where(q: any) { query = q; return chain; },
      limit() { return chain; },
      for(mode: string) { expect(inTx).toBe(true); expect(mode).toBe("update"); locks.push(name); return chain; },
      then(resolve: any, reject: any) {
        try {
          const { params, sql } = dialect.sqlToQuery(query);
          let rows = tables[name] ?? [];
          if (name === "fin_transacoes" || name === "fin_recebiveis") {
            const ids = params.slice(0, -1);
            const unit = params[params.length - 1];
            expect(sql).toContain(" IN (SELECT ");
            rows = rows.filter(r => ids.includes(r.id) && tables.fin_empresas.some(e => e.id === r.empresaId && e.estabelecimentoId === unit));
          } else if (name === "permissoesEstabelecimento") rows = rows.filter(r => r.userId === params[0] && r.estabelecimentoId === params[1]);
          else if (name === "fin_empresas" || name === "fin_bancos") rows = rows.filter(r => r.id === params[0] && r.estabelecimentoId === params[1]);
          else rows = rows.filter(r => r.id === params[0]);
          resolve(rows.map(r => ({ ...r })));
        } catch (e) { reject(e); }
      },
    };
    return chain;
  } });
  const transaction = vi.fn(async (fn: any) => {
    if (revokeOnTx) tables.permissoesEstabelecimento = [];
    const staged: { name: string; row: any }[] = [];
    const ret = await fn({
      select: select(true),
      insert: (table: any) => ({ values: async (rows: any) => {
        const name = getTableName(table);
        for (const row of Array.isArray(rows) ? rows : [rows]) staged.push({ name, row });
        return [{ insertId: 100 }];
      } }),
    });
    for (const { name, row } of staged) inserted[name].push(row);
    return ret;
  });
  vi.mocked(getDb).mockResolvedValue({ select: select(false), transaction } as any);
  return { tables, inserted, locks, transaction };
}

beforeEach(() => { vi.clearAllMocks(); vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true); });

describe("somarMesesCivis - regra de vencimento preservada", () => {
  it("mantém dia, aceita timestamp e vira o ano", () => {
    expect(somarMesesCivis("2026-11-11", 1)).toBe("2026-12-11");
    expect(somarMesesCivis("2026-12-15", 1)).toBe("2027-01-15");
    expect(somarMesesCivis("2026-11-30", 1)).toBe("2026-12-30");
    expect(somarMesesCivis("2026-11-01T00:00:00.000Z", 1)).toBe("2026-12-01");
  });
  it("ajusta dias 29–31, incluindo bissexto", () => {
    for (const dia of [29, 30, 31]) expect(somarMesesCivis(`2026-01-${dia}`, 1)).toBe("2026-02-28");
    expect(somarMesesCivis("2028-01-31", 1)).toBe("2028-02-29");
    for (const mes of [3, 5, 8, 10]) expect(somarMesesCivis(`2026-${String(mes).padStart(2, "0")}-31`, 1)).toBe(`2026-${String(mes + 1).padStart(2, "0")}-30`);
  });
  it("rejeita datas inválidas, inteiros inválidos e limites de origem/destino", () => {
    expect(() => somarMesesCivis("2026-02-31", 1)).toThrow();
    for (const fn of [somarMesesCivis, somarDiasCivis]) {
      expect(() => fn("2026-11-11", 1.5)).toThrow();
      expect(() => fn("9999-12-31", 1)).toThrow(/fora do limite/i);
      expect(() => fn("1900-01-01", -1)).toThrow(/fora do limite/i);
      for (const delta of [-1, 0, 1]) expect(() => fn("1899-12-31", delta)).toThrow(/fora do limite/i);
    }
  });
});

for (const kind of ["transacoes", "recebiveis"] as const) describe(`cópias ${kind} com autorização transacional`, () => {
  const copy = (ids: number[], months?: number) => caller()[kind].duplicarEmLote({ ids, estabelecimentoId: 1, ...(months === undefined ? {} : { avancarMeses: months }) });
  it("bloqueia avanço mensal inclusive replay/sobreposição/edição até existir identidade durável", async () => {
    const mock = mockFinanceiroDb({ [kind]: [original(10), original(11)] });
    for (const ids of [[10], [10, 11], [11]]) await expect(copy(ids, 1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    mock.tables[kind === "transacoes" ? "fin_transacoes" : "fin_recebiveis"][0].descricao = "Fixture editada";
    await expect(copy([10], 1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mock.inserted.fin_transacoes).toHaveLength(0);
    expect(mock.inserted.fin_recebiveis).toHaveLength(0);
  });
  it("preserva DTO, mesma data e reset na cópia comum individual e em lote, sem documento/cobrança/envio", async () => {
    for (const individual of [true, false]) {
      const mock = mockFinanceiroDb({ [kind]: [original()] });
      if (individual) await expect(caller()[kind].duplicar({ id: 10, estabelecimentoId: 1 })).resolves.toEqual({ id: 100 });
      else await expect(copy([10])).resolves.toEqual({ count: 1 });
      const rows = mock.inserted[kind === "transacoes" ? "fin_transacoes" : "fin_recebiveis"];
      expect(rows).toHaveLength(1);
      const comum = { empresaId: 1, bancoId: 2, descricao: "Fixture sintética (cópia)", valor: "10.00", dataVencimento: new Date("2026-01-31T12:00:00Z"), observacoes: "Fixture", userId: 42 };
      expect(rows[0]).toEqual(kind === "transacoes"
        ? { ...comum, categoriaId: 3, tipoId: 4, custoId: 5, centroCustoId: 6, dataPagamento: null, pago: "nao" }
        : { ...comum, clienteId: 7, tipoId: 4, dataRecebimento: null, recebido: "nao", tipoServico: "Fixture", descricaoServico: "Fixture" });
      expect(mock.locks.slice(0, 3)).toEqual(["users", "permissoesEstabelecimento", "fin_empresas"]);
      expect(mock.locks).toContain("fin_bancos");
    }
  });
  it("nega revogação confirmada antes da transação nos caminhos individual, lote e mensal", async () => {
    for (const method of ["individual", "lote", "mensal"]) {
      const mock = mockFinanceiroDb({ [kind]: [original()], revokeOnTx: true });
      const request = method === "individual" ? caller()[kind].duplicar({ id: 10, estabelecimentoId: 1 }) : copy([10], method === "mensal" ? 1 : undefined);
      await expect(request).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mock.inserted.fin_transacoes).toHaveLength(0);
      expect(mock.inserted.fin_recebiveis).toHaveLength(0);
    }
  });
  it("preserva recusa de banco/cliente incompatível antes de qualquer inserção", async () => {
    const mock = mockFinanceiroDb({ [kind]: [original(10, kind === "transacoes" ? { bancoId: 999 } : { clienteId: 999 })] });
    await expect(copy([10])).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mock.inserted.fin_transacoes).toHaveLength(0);
    expect(mock.inserted.fin_recebiveis).toHaveLength(0);
  });
});

describe("entrada e controles positivos", () => {
  it("rejeita avanço inválido, IDs duplicados e permissão inicial negada antes da transação", async () => {
    const mock = mockFinanceiroDb();
    for (const meses of [0, -1, 1.5, 121]) await expect(caller().transacoes.duplicarEmLote({ ids: [10], estabelecimentoId: 1, avancarMeses: meses })).rejects.toThrow();
    await expect(caller().recebiveis.duplicarEmLote({ ids: [10, 10], estabelecimentoId: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().transacoes.duplicarEmLote({ ids: [10], estabelecimentoId: 1, avancarMeses: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mock.transaction).not.toHaveBeenCalled();
  });
  it("exige autorização atual em listar/criar mesmo com admin stale", async () => {
    mockFinanceiroDb();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().transacoes.listar({ estabelecimentoId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().transacoes.criar({ estabelecimentoId: 1, empresaId: 1, descricao: "Fixture", valor: "10.00", dataVencimento: "2026-10-01" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("preserva dois clientes legítimos com metadados iguais na cópia comum", async () => {
    const mock = mockFinanceiroDb({ recebiveis: [original(10, { clienteId: 7 }), original(11, { clienteId: 8 })] });
    for (const id of [10, 11]) await caller().recebiveis.duplicarEmLote({ ids: [id], estabelecimentoId: 1 });
    expect(mock.inserted.fin_recebiveis.map(r => r.clienteId)).toEqual([7, 8]);
  });
});

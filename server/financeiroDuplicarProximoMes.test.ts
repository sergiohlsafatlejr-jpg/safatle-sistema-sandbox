import { beforeEach, describe, expect, it, vi } from "vitest";
import { finBancos, finClientes, finRecebiveis, finTransacoes } from "../drizzle/schema";

vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(),
  getDb: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
}));

import { getDb, verificarPermissaoEstabelecimento } from "./db";
import { financeiroRouter } from "./routers/financeiroRouter";
import { somarDiasCivis, somarMesesCivis } from "../shared/financeiroCivilDate";

const caller = () => financeiroRouter.createCaller({ user: { id: 42, role: "admin" }, req: {}, res: {} } as any);

function mockFinanceiroDb({
  transacoes = [] as any[],
  recebiveis = [] as any[],
  bancos = [{ id: 2, estabelecimentoId: 1 }, { id: 3, estabelecimentoId: 1 }] as any[],
  clientes = [{ id: 7, empresaId: 1 }] as any[],
  forUpdateInTx = true,
} = {}) {
  const insertedTransacoes: any[] = [];
  const insertedRecebiveis: any[] = [];
  const lockCalls: string[] = [];

  const selectFrom = (table: unknown, inTx: boolean) => ({
    where: () => {
      const rows = table === finTransacoes
        ? (inTx && lockCalls.length > 0 && lockCalls.length % 2 === 1 ? [...transacoes, ...insertedTransacoes] : transacoes)
        : table === finRecebiveis
          ? (inTx && lockCalls.length > 0 && lockCalls.length % 2 === 1 ? [...recebiveis, ...insertedRecebiveis] : recebiveis)
          : table === finBancos
            ? bancos
            : table === finClientes
              ? clientes
              : [];
      const chain: any = Promise.resolve(rows);
      chain.limit = () => Promise.resolve(rows);
      chain.for = (mode: string) => {
        lockCalls.push(`${inTx ? "tx" : "db"}:${mode}`);
        return Promise.resolve(forUpdateInTx ? rows : []);
      };
      return chain;
    },
  });

  const tx = {
    select: () => ({ from: (table: unknown) => selectFrom(table, true) }),
    insert: (table: unknown) => ({
      values: async (rows: any) => {
        const list = Array.isArray(rows) ? rows : [rows];
        if (table === finTransacoes) insertedTransacoes.push(...list);
        if (table === finRecebiveis) insertedRecebiveis.push(...list);
        return [{ insertId: 100 }];
      },
    }),
  };

  const transaction = vi.fn(async (fn: any) => fn(tx));
  vi.mocked(getDb).mockResolvedValue({
    select: () => ({ from: (table: unknown) => selectFrom(table, false) }),
    transaction,
  } as any);

  return { insertedTransacoes, insertedRecebiveis, lockCalls, transaction };
}

describe("somarMesesCivis - regra de vencimento", () => {
  it("mantém o mesmo dia quando o mês seguinte possui esse dia e vira o ano em dezembro", () => {
    expect(somarMesesCivis("2026-11-11", 1)).toBe("2026-12-11");
    expect(somarMesesCivis("2026-12-15", 1)).toBe("2027-01-15");
    expect(somarMesesCivis("2026-11-30", 1)).toBe("2026-12-30");
    expect(somarMesesCivis("2026-11-01T00:00:00.000Z", 1)).toBe("2026-12-01");
  });

  it("ajusta dias 29, 30 e 31 para o último dia válido do mês destino (inclusive ano bissexto)", () => {
    expect(somarMesesCivis("2026-01-31", 1)).toBe("2026-02-28");
    expect(somarMesesCivis("2026-01-30", 1)).toBe("2026-02-28");
    expect(somarMesesCivis("2026-01-29", 1)).toBe("2026-02-28");
    expect(somarMesesCivis("2028-01-31", 1)).toBe("2028-02-29");
    expect(somarMesesCivis("2026-03-31", 1)).toBe("2026-04-30");
    expect(somarMesesCivis("2026-05-31", 1)).toBe("2026-06-30");
    expect(somarMesesCivis("2026-08-31", 1)).toBe("2026-09-30");
    expect(somarMesesCivis("2026-10-31", 1)).toBe("2026-11-30");
  });

  it("rejeita datas inválidas ou quantidade de meses não inteira", () => {
    expect(() => somarMesesCivis("2026-02-31", 1)).toThrow();
    expect(() => somarMesesCivis("2026-11-11", 1.5)).toThrow();
  });
});

describe("duplicarEmLote para o próximo mês", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
  });

  it("duplica contas a pagar para o próximo mês mantendo descrição original e ajustando vencimento", async () => {
    const mock = mockFinanceiroDb({
      transacoes: [
        {
          id: 10,
          empresaId: 1,
          categoriaId: 3,
          tipoId: null,
          custoId: null,
          bancoId: 2,
          centroCustoId: 4,
          descricao: "Unimed",
          valor: "13800.00",
          dataVencimento: new Date("2026-01-31T00:00:00.000Z"),
          dataPagamento: new Date("2026-01-31T00:00:00.000Z"),
          pago: "sim",
          observacoes: "Mensalidade",
        },
        {
          id: 11,
          empresaId: 1,
          categoriaId: 5,
          tipoId: null,
          custoId: null,
          bancoId: null,
          centroCustoId: 6,
          descricao: "Enel",
          valor: "250.64",
          dataVencimento: new Date("2026-12-15T12:00:00.000Z"),
          dataPagamento: null,
          pago: "nao",
          observacoes: null,
        },
      ],
    });

    const result = await caller().transacoes.duplicarEmLote({
      ids: [10, 11],
      estabelecimentoId: 1,
      avancarMeses: 1,
    });

    expect(result).toEqual({ count: 2 });
    expect(mock.transaction).toHaveBeenCalledTimes(1);
    expect(mock.lockCalls).toEqual(["tx:update", "tx:update"]);
    expect(mock.insertedTransacoes).toHaveLength(2);
    expect(mock.insertedTransacoes[0]).toMatchObject({
      empresaId: 1,
      categoriaId: 3,
      bancoId: 2,
      centroCustoId: 4,
      descricao: "Unimed",
      valor: "13800.00",
      dataPagamento: null,
      pago: "nao",
      observacoes: "Mensalidade",
      userId: 42,
    });
    expect(mock.insertedTransacoes[0].dataVencimento.toISOString()).toBe("2026-02-28T12:00:00.000Z");
    expect(mock.insertedTransacoes[1].descricao).toBe("Enel");
    expect(mock.insertedTransacoes[1].dataVencimento.toISOString()).toBe("2027-01-15T12:00:00.000Z");
  });

  it("mantém '(cópia)' e mesma data civil na duplicação comum em lote de contas a pagar", async () => {
    const mock = mockFinanceiroDb({
      transacoes: [
        {
          id: 20,
          empresaId: 1,
          categoriaId: null,
          tipoId: null,
          custoId: null,
          bancoId: null,
          centroCustoId: null,
          descricao: "Carro",
          valor: "9760.00",
          dataVencimento: new Date("2026-11-11T00:00:00.000Z"),
          dataPagamento: new Date("2026-11-16T12:00:00.000Z"),
          pago: "sim",
          observacoes: null,
        },
      ],
    });

    const result = await caller().transacoes.duplicarEmLote({
      ids: [20],
      estabelecimentoId: 1,
    });

    expect(result).toEqual({ count: 1 });
    expect(mock.insertedTransacoes[0].descricao).toBe("Carro (cópia)");
    expect(mock.insertedTransacoes[0].dataVencimento.toISOString()).toBe("2026-11-11T12:00:00.000Z");
    expect(mock.insertedTransacoes[0].pago).toBe("nao");
    expect(mock.insertedTransacoes[0].dataPagamento).toBeNull();
  });

  it("duplica contas a receber para o próximo mês sem copiar boleto/NF e com lock transacional", async () => {
    const mock = mockFinanceiroDb({
      recebiveis: [
        {
          id: 30,
          empresaId: 1,
          clienteId: 7,
          tipoId: 2,
          bancoId: 3,
          descricao: "Fatura Unimed",
          valor: "45000.00",
          dataVencimento: new Date("2026-03-31T00:00:00.000Z"),
          dataRecebimento: new Date("2026-04-01T12:00:00.000Z"),
          recebido: "sim",
          tipoServico: "Consulta",
          descricaoServico: "Lote mensal",
          boletoSolicitacaoId: "fin-b1:c:PROTOCOL",
          boletoLinhaDigitavel: "12345",
          boletoPixCopiaCola: "000201",
          notaFiscalKey: "fin-nf/v1/key",
          emailEnviado: "sim",
          observacoes: "Obs",
        },
      ],
    });

    const result = await caller().recebiveis.duplicarEmLote({
      ids: [30],
      estabelecimentoId: 1,
      avancarMeses: 1,
    });

    expect(result).toEqual({ count: 1 });
    expect(mock.transaction).toHaveBeenCalledTimes(1);
    expect(mock.lockCalls).toEqual(["tx:update", "tx:update"]);
    expect(mock.insertedRecebiveis).toHaveLength(1);
    expect(mock.insertedRecebiveis[0]).toEqual({
      empresaId: 1,
      clienteId: 7,
      tipoId: 2,
      bancoId: 3,
      descricao: "Fatura Unimed",
      valor: "45000.00",
      dataVencimento: new Date("2026-04-30T12:00:00.000Z"),
      dataRecebimento: null,
      recebido: "nao",
      tipoServico: "Consulta",
      descricaoServico: "Lote mensal",
      observacoes: "Obs",
      userId: 42,
    });
  });

  it("rejeita avancarMeses inválido ou permissão negada antes de gravar", async () => {
    const mock = mockFinanceiroDb();
    await expect(caller().transacoes.duplicarEmLote({ ids: [1], estabelecimentoId: 1, avancarMeses: 0 })).rejects.toThrow();
    await expect(caller().recebiveis.duplicarEmLote({ ids: [1], estabelecimentoId: 1, avancarMeses: -1 })).rejects.toThrow();
    await expect(caller().transacoes.duplicarEmLote({ ids: [1], estabelecimentoId: 1, avancarMeses: 1.5 })).rejects.toThrow();

    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().transacoes.duplicarEmLote({ ids: [1], estabelecimentoId: 1, avancarMeses: 1 })).rejects.toThrow();
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});


describe("Endurecimento financeiro (replay mensal, consistência de cópia, revogação e limites civis)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
  });

  it("rejeita replay de duplicarEmLote com avancarMeses quando o mês de destino já possui cópia correspondente", async () => {
    const mock = mockFinanceiroDb({
      transacoes: [
        {
          id: 10,
          empresaId: 1,
          categoriaId: 3,
          tipoId: null,
          custoId: null,
          bancoId: 2,
          centroCustoId: 4,
          descricao: "Unimed",
          valor: "13800.00",
          dataVencimento: new Date("2026-01-31T00:00:00.000Z"),
          dataPagamento: null,
          pago: "nao",
          observacoes: null,
        },
      ],
    });

    await expect(caller().transacoes.duplicarEmLote({ ids: [10], estabelecimentoId: 1, avancarMeses: 1 })).resolves.toEqual({ count: 1 });
    await expect(caller().transacoes.duplicarEmLote({ ids: [10], estabelecimentoId: 1, avancarMeses: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mock.insertedTransacoes).toHaveLength(1);
  });

  it("bloqueia cópia quando banco ou cliente não pertence ao estabelecimento/empresa", async () => {
    mockFinanceiroDb({
      transacoes: [
        {
          id: 50, empresaId: 1, categoriaId: null, tipoId: null, custoId: null, bancoId: 999,
          centroCustoId: null, descricao: "Banco Alheio", valor: "100.00",
          dataVencimento: new Date("2026-01-10T12:00:00.000Z"), dataPagamento: null, pago: "nao", observacoes: null,
        },
      ],
      recebiveis: [
        {
          id: 60, empresaId: 1, clienteId: 888, tipoId: null, bancoId: 3,
          descricao: "Cliente Alheio", valor: "200.00",
          dataVencimento: new Date("2026-01-10T12:00:00.000Z"), dataRecebimento: null, recebido: "nao",
          tipoServico: null, descricaoServico: null, observacoes: null,
        },
      ],
    });

    await expect(caller().transacoes.duplicarEmLote({ ids: [50], estabelecimentoId: 1, avancarMeses: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().recebiveis.duplicarEmLote({ ids: [60], estabelecimentoId: 1, avancarMeses: 1 })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("exige permissão estrita mesmo quando ctx.user.role === 'admin' foi revogado no banco", async () => {
    mockFinanceiroDb();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);

    await expect(caller().transacoes.listar({ estabelecimentoId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().transacoes.criar({
      estabelecimentoId: 1, empresaId: 1, descricao: "Conta", valor: "10.00", dataVencimento: "2026-10-01",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("impõe limites civis estritos em somarMesesCivis e somarDiasCivis", () => {
    expect(() => somarMesesCivis("9999-12-01", 1)).toThrow(/fora do limite/i);
    expect(() => somarDiasCivis("9999-12-31", 1)).toThrow(/fora do limite/i);
    expect(() => somarMesesCivis("1899-12-01", 1)).toThrow(/fora do limite/i);
  });
});
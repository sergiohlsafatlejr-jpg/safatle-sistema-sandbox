import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  auditLog,
  baseMatMedFonteEnum,
  baseMatMedTipoPrecoEnum,
  basesMatMed,
  catalogoBrasindiceSimpro,
  contratoFonteBasePrecoEnum,
  contratoRegrasAuditoria,
  contratoRestritoBasePrecoEnum,
  contratosConvenios,
  convenios,
  estabelecimentos,
} from "../drizzle/schema";
import {
  BASES_MAT_MED_PADRAO,
  baseMatMedFonteValues,
  baseMatMedTipoPrecoValues,
  criarBaseMatMedSchema,
  formatarFormulaBaseMatMed,
  formatarRotuloPadraoCmedRestrito,
} from "../shared/basesMatMed";
import {
  contratoFonteBasePrecoValues,
  contratoRestritoBasePrecoValues,
  regrasContrato220Schema,
} from "../shared/contratoRegras220";
import {
  alternarAtivoBaseMatMed,
  atualizarBaseMatMed,
  criarBaseMatMed,
  listarBasesMatMed,
  restaurarBasesPadraoMatMed,
} from "./basesMatMedService";
import {
  avaliarGlosaContraRegraContratual,
  avaliarItemXmlContraRegraContratual,
  baseContratoPorFonte,
  buscarReferenciaMatMedNoMapa,
  clonarRegrasParaNovaVigencia,
  construirRegraPadrao,
  decidirFonteMatMedItem,
  itemRestritoRoteadoTabelaPropria,
  podeConsultarTabelaPropriaParaItem,
  resolverReferenciasMatMedParaItens,
  salvarRegrasAuditoriaContrato,
} from "./contratoRegrasAuditoriaService";

const mockRouterState = vi.hoisted(() => ({
  db: vi.fn(),
  perm: vi.fn(),
  access: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mockRouterState.db,
  verificarPermissaoEstabelecimento: mockRouterState.perm,
}));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirConvenioDoEstabelecimento: mockRouterState.access,
}));

import { catalogoMatMedRouter } from "./routers/catalogoMatMedRouter";

function criarDbBasesMock(init?: {
  bases?: any[];
  contratos?: any[];
  convenios?: any[];
  estabelecimentos?: any[];
  regrasSalvas?: any[];
  catalogo?: any[];
  missingBasesTable?: boolean;
  transformarLeitura?: (table: any, rows: any[], numeroLeitura: number) => any[];
  semBloqueio?: (table: any, cond: any) => boolean;
}) {
  const state = {
    bases: (init?.bases ?? []).map((b, i) => ({
      id: b.id ?? i + 1,
      padraoSistema: "nao",
      ativo: "sim",
      descricao: null,
      atualizadoPorId: null,
      atualizadoPorNome: null,
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      ...b,
    })),
    contratos: init?.contratos ?? [],
    convenios: (init?.convenios ?? [{ id: 2, estabelecimentoId: 1, nome: "CONV", tipoTabelaMatMed: "hibrida" }]).map(
      (c) => ({ tipoTabelaMatMed: "hibrida", ...c }),
    ),
    estabelecimentos: init?.estabelecimentos ?? [{ id: 1, uf: "GO" }],
    regrasSalvas: init?.regrasSalvas ?? [],
    catalogo: init?.catalogo ?? [],
    auditorias: [] as any[],
  };

  let nextBaseId = Math.max(0, ...state.bases.map((b) => Number(b.id) || 0)) + 1;
  let nextRegraId = Math.max(0, ...state.regrasSalvas.map((r) => Number(r.id) || 0)) + 1;

  const dialect = new MySqlDialect();
  const evalWhere = (rows: any[], cond: any): any[] => {
    if (!cond) return rows;
    const { sql, params } = dialect.sqlToQuery(cond);
    // For compound OR queries (like catalogo lookup with escopo/codigo/tuss/ean), return all active rows and let service filter
    if (/\bor\b/i.test(sql)) {
      return rows;
    }
    const readCol = (row: any, col: string) => {
      const camel = col.replace(/_([a-z])/g, (_: string, c: string) => c.toUpperCase());
      return row[camel] !== undefined ? row[camel] : row[col];
    };
    let idx = 0;
    const predicates: Array<(row: any) => boolean> = [];
    const tokenRegex = /`([a-zA-Z0-9_]+)`\s*(=|in)\s*(\((?:\?(?:,\s*\?)*)\)|\?)/gi;
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(sql)) !== null) {
      const col = m[1];
      const op = m[2].toLowerCase();
      const rhs = m[3];
      if (op === "=") {
        const expected = params[idx++];
        predicates.push((row) => readCol(row, col) === expected);
      } else {
        const count = (rhs.match(/\?/g) ?? []).length;
        const expectedList = params.slice(idx, idx + count);
        idx += count;
        predicates.push((row) => expectedList.includes(readCol(row, col)));
      }
    }
    if (predicates.length === 0) return rows;
    return rows.filter((row) => predicates.every((fn) => fn(row)));
  };

  const getRows = (table: any): any[] => {
    if (table === basesMatMed) {
      if (init?.missingBasesTable) {
        const err: any = new Error("Table 'bases_mat_med' doesn't exist");
        err.code = "ER_NO_SUCH_TABLE";
        throw err;
      }
      return state.bases;
    }
    if (table === contratosConvenios) return state.contratos;
    if (table === convenios) return state.convenios;
    if (table === estabelecimentos) return state.estabelecimentos;
    if (table === contratoRegrasAuditoria) return state.regrasSalvas;
    if (table === catalogoBrasindiceSimpro) return state.catalogo;
    return [];
  };

  // Fora do state para que o rollback não apague a prova das solicitações de lock.
  const bloqueios: Array<{ table: any; cond: any; sql: string; params: unknown[]; modo: string }> = [];
  const makeChain = (table: any, cond?: any) => {
    const resolveRows = () => {
      const rows = evalWhere(getRows(table), cond);
      const n = (leituras.get(table) ?? 0) + 1;
      leituras.set(table, n);
      return init?.transformarLeitura?.(table, rows, n) ?? rows;
    };
    const bloquear = async (modo: string, limite?: number) => {
      const { sql, params } = cond ? dialect.sqlToQuery(cond) : { sql: "", params: [] };
      bloqueios.push({ table, cond, sql, params, modo });
      const rows = resolveRows();
      return limite === undefined ? rows : rows.slice(0, limite);
    };
    const semBloqueio = init?.semBloqueio?.(table, cond) ?? false;
    const chain: any = {
      where: (w: any) => makeChain(table, w),
      orderBy: () => chain,
      limit: (n: number) => {
        const limitedChain: any = {
          for: semBloqueio ? undefined : (modo: string) => bloquear(modo, n),
          then: (res: any, rej: any) => Promise.resolve(resolveRows().slice(0, n)).then(res, rej),
        };
        return limitedChain;
      },
      for: semBloqueio ? undefined : (modo: string) => bloquear(modo),
      then: (res: any, rej: any) => Promise.resolve(resolveRows()).then(res, rej),
    };
    return chain;
  };

  const leituras = new Map<any, number>();
  const db: any = {
    state,
    bloqueios,
    select: () => ({
      from: (table: any) => makeChain(table),
    }),
    insert: (table: any) => ({
      values: async (val: any) => {
        if (table === basesMatMed) {
          if (init?.missingBasesTable) {
            const err: any = new Error("Table 'bases_mat_med' doesn't exist");
            err.code = "ER_NO_SUCH_TABLE";
            throw err;
          }
          const row = {
            id: nextBaseId++,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            updatedAt: new Date("2026-01-01T00:00:00Z"),
            ...val,
          };
          state.bases.push(row);
          return [{ affectedRows: 1, insertId: row.id }];
        }
        if (table === contratoRegrasAuditoria) {
          const row = {
            id: nextRegraId++,
            createdAt: new Date("2026-01-01T00:00:00Z"),
            updatedAt: new Date("2026-01-01T00:00:00Z"),
            ...val,
          };
          state.regrasSalvas.push(row);
          return [{ affectedRows: 1, insertId: row.id }];
        }
        if (table === auditLog) {
          state.auditorias.push(val);
          return [{ affectedRows: 1 }];
        }
        return [{ affectedRows: 1 }];
      },
    }),
    update: (table: any) => ({
      set: (patch: any) => ({
        where: async (cond: any) => {
          const rows = evalWhere(getRows(table), cond);
          for (const row of rows) {
            Object.assign(row, patch, { updatedAt: new Date("2026-01-02T00:00:00Z") });
          }
          return [{ affectedRows: rows.length }];
        },
      }),
    }),
    transaction: async (fn: any) => {
      const antes = structuredClone(state);
      try {
        return await fn(db);
      } catch (err) {
        Object.assign(state, antes);
        throw err;
      }
    },
  };

  return db;
}

function verificarBloqueiosClone(db: any, origemId: number, destinoId: number, quantidade = 4) {
  const consultas = [
    ...[origemId, destinoId].sort((a, b) => a - b).map((id) =>
      [contratosConvenios, eq(contratosConvenios.id, id)] as const),
    [contratoRegrasAuditoria, eq(contratoRegrasAuditoria.contratoId, origemId)] as const,
    [contratoRegrasAuditoria, eq(contratoRegrasAuditoria.contratoId, destinoId)] as const,
  ].slice(0, quantidade);
  expect(db.bloqueios).toHaveLength(quantidade);
  consultas.forEach(([table, cond], indice) => {
    const { sql, params } = new MySqlDialect().sqlToQuery(cond);
    expect(db.bloqueios[indice].table).toBe(table);
    expect(db.bloqueios[indice].cond).toBeDefined();
    expect(db.bloqueios[indice]).toMatchObject({ sql, params, modo: "update" });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRouterState.perm.mockResolvedValue(true);
  mockRouterState.access.mockResolvedValue(undefined);
});

describe("Cadastro Global de Bases MAT/MED — schemas, CRUD e permissões", () => {
  it("mantém paridade exata entre enums Drizzle e Zod compartilhados", () => {
    expect([...baseMatMedFonteValues]).toEqual([...baseMatMedFonteEnum]);
    expect([...baseMatMedTipoPrecoValues]).toEqual([...baseMatMedTipoPrecoEnum]);
    expect([...contratoFonteBasePrecoValues]).toEqual([...contratoFonteBasePrecoEnum]);
    expect([...contratoRestritoBasePrecoValues]).toEqual([...contratoRestritoBasePrecoEnum]);
  });

  it("valida consistência entre fonte e basePreco no schema de criação", () => {
    for (const seed of BASES_MAT_MED_PADRAO) {
      expect(criarBaseMatMedSchema.safeParse(seed).success).toBe(true);
    }
    expect(
      criarBaseMatMedSchema.safeParse({
        nome: "Tabela Própria Inválida",
        fonte: "tabela_propria",
        basePreco: "pf",
        percentualPadrao: 0,
      }).success,
    ).toBe(false);
    expect(
      criarBaseMatMedSchema.safeParse({
        nome: "Brasíndice Inválido",
        fonte: "brasindice",
        basePreco: "nao_aplica",
        percentualPadrao: 30,
      }).success,
    ).toBe(false);
    expect(
      formatarFormulaBaseMatMed({ fonte: "brasindice", basePreco: "pf", percentualPadrao: 30 }),
    ).toBe("PF +30%");
    expect(
      formatarFormulaBaseMatMed({ fonte: "brasindice", basePreco: "pmc", percentualPadrao: 0 }),
    ).toBe("PMC");
    expect(
      formatarFormulaBaseMatMed({ fonte: "simpro", basePreco: "pf", percentualPadrao: 0 }),
    ).toBe("PF");
    expect(
      formatarFormulaBaseMatMed({
        fonte: "tabela_propria",
        basePreco: "nao_aplica",
        percentualPadrao: 0,
      }),
    ).toBe("Tabela Própria (preço final)");
    // PROD-248-02: Tabela Própria é preço final fixo (rejeita % != 0)
    expect(
      criarBaseMatMedSchema.safeParse({
        nome: "Tabela Própria com Margem Indevida",
        fonte: "tabela_propria",
        basePreco: "nao_aplica",
        percentualPadrao: 30,
      }).success,
    ).toBe(false);
    expect(formatarRotuloPadraoCmedRestrito(0)).toBe(
      "Padrão CMED (PF herdando margem do Brasíndice: 0%)",
    );
    expect(formatarRotuloPadraoCmedRestrito(15)).toBe(
      "Padrão CMED (PF herdando margem do Brasíndice: +15%)",
    );
    expect(formatarRotuloPadraoCmedRestrito(-10)).toBe(
      "Padrão CMED (PF herdando margem do Brasíndice: -10%)",
    );
  });

  it("restaura as 4 bases padrão idempotentemente e permite criar, editar e desativar com auditoria", async () => {
    const db = criarDbBasesMock();

    const r1 = await restaurarBasesPadraoMatMed(db, {
      atualizadoPorId: 1,
      atualizadoPorNome: "Sergio",
    });
    expect(r1.inseridas).toBe(4);

    const r2 = await restaurarBasesPadraoMatMed(db, {
      atualizadoPorId: 1,
      atualizadoPorNome: "Sergio",
    });
    expect(r2.inseridas).toBe(0);

    const listadas = await listarBasesMatMed(db, { somenteAtivas: true });
    expect(listadas.migrationPendente).toBe(false);
    expect(listadas.bases.map((b) => b.nome)).toEqual(
      expect.arrayContaining([
        "Brasíndice — PF + 30%",
        "Brasíndice — PMC",
        "Simpro — PF",
        "Tabela Própria Acordada",
      ]),
    );

    const criada = await criarBaseMatMed(db, {
      nome: "Brasíndice — PF - 10%",
      fonte: "brasindice",
      basePreco: "pf",
      percentualPadrao: -10,
      descricao: "Deflator de 10% sobre PF",
      atualizadoPorId: 1,
      atualizadoPorNome: "Sergio",
    });
    expect(criada.percentualPadrao).toBe(-10);

    await expect(
      criarBaseMatMed(db, {
        nome: "Brasíndice — PF - 10%",
        fonte: "brasindice",
        basePreco: "pf",
        percentualPadrao: -10,
        atualizadoPorId: 1,
      }),
    ).rejects.toThrow(/Já existe uma Base MAT\/MED/);

    const editada = await atualizarBaseMatMed(db, {
      id: criada.id,
      nome: "Brasíndice — PF - 12%",
      fonte: "brasindice",
      basePreco: "pf",
      percentualPadrao: -12,
      descricao: "Atualizado",
      atualizadoPorId: 1,
    });
    expect(editada.percentualPadrao).toBe(-12);

    const desativada = await alternarAtivoBaseMatMed(db, {
      id: criada.id,
      ativo: "nao",
      atualizadoPorId: 1,
    });
    expect(desativada.ativo).toBe("nao");

    const soAtivas = await listarBasesMatMed(db, { somenteAtivas: true });
    expect(soAtivas.bases.some((b) => b.id === criada.id)).toBe(false);
    expect(db.state.auditorias.length).toBeGreaterThanOrEqual(4);
  });

  it("degrada com segurança quando a migração 0151 ainda não foi aplicada", async () => {
    const db = criarDbBasesMock({ missingBasesTable: true });
    const res = await listarBasesMatMed(db);
    expect(res).toEqual({ bases: [], migrationPendente: true });
  });

  it("router protege escrita global apenas para admin e permite leitura autenticada", async () => {
    const db = criarDbBasesMock({
      bases: [
        {
          id: 1,
          nome: "Brasíndice — PF + 30%",
          fonte: "brasindice",
          basePreco: "pf",
          percentualPadrao: "30.00",
          padraoSistema: "sim",
        },
      ],
    });
    mockRouterState.db.mockResolvedValue(db);

    const callerUser = catalogoMatMedRouter.createCaller({
      user: { id: 10, role: "user", name: "Operador", openId: "u10" },
      req: {},
      res: {},
    } as any);
    const callerAdmin = catalogoMatMedRouter.createCaller({
      user: { id: 1, role: "admin", name: "Sergio", openId: "u1" },
      req: {},
      res: {},
    } as any);

    const lista = await callerUser.listarBases({ somenteAtivas: true });
    expect(lista.bases).toHaveLength(1);

    await expect(
      callerUser.criarBase({
        nome: "Simpro — PF + 15%",
        fonte: "simpro",
        basePreco: "pf",
        percentualPadrao: 15,
      }),
    ).rejects.toBeInstanceOf(TRPCError);

    const criada = await callerAdmin.criarBase({
      nome: "Simpro — PF + 15%",
      fonte: "simpro",
      basePreco: "pf",
      percentualPadrao: 15,
    });
    expect(criada.nome).toBe("Simpro — PF + 15%");
    expect(criada.percentualPadrao).toBe(15);
  });
});

describe("Motor de preços do contrato — Brasíndice, Simpro, Restrito Hospitalar e Tabela Própria", () => {
  it("aplica bases e percentuais independentes na mesma vigência (Brasíndice PF + 30% e Simpro PF 0%)", async () => {
    const db = criarDbBasesMock({
      estabelecimentos: [{ id: 1, uf: "GO" }],
      catalogo: [
        {
          id: 101,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "MED001",
          codigoTuss: "MED001",
          codigoEan: null,
          codigoTissTabela: "20",
          descricao: "Medicamento Comum 500mg",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000",
          valorUnitarioPf: "100.0000",
          valorPmc: "145.0000",
          valorUnitarioPmc: "145.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 102,
          estabelecimentoId: null,
          fonte: "simpro",
          uf: "BR",
          aliquotaIcms: null,
          tipoItem: "material",
          edicao: "2026-10-30",
          codigo: "MAT001",
          codigoTuss: "MAT001",
          codigoEan: null,
          codigoTissTabela: "18",
          descricao: "Cateter Venoso",
          fatorFracionamento: "1.000000",
          valorPf: "50.0000",
          valorUnitarioPf: "50.0000",
          valorPmc: "80.0000",
          valorUnitarioPmc: "80.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const regra = {
      ...construirRegraPadrao({
        contratoId: 10,
        estabelecimentoId: 1,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      matMedBasePreco: "pf" as const,
      brasindiceBasePreco: "pf" as const,
      brasindiceMargemDeflator: 30,
      simproBasePreco: "pf" as const,
      simproMargemDeflator: 0,
    };

    const mapa = await resolverReferenciasMatMedParaItens(db, {
      estabelecimentoId: 1,
      regra,
      itens: [
        { codigoItem: "MED001", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
        { codigoItem: "MAT001", dataExecucao: "2026-05-10", codigoTabela: "18", tipoItem: "material" },
      ],
    });

    const refMed = mapa.get("MED001::2026-05-10::brasindice");
    const refMat = mapa.get("MAT001::2026-05-10::simpro");

    expect(refMed?.baseUtilizada).toBe("pf");
    expect(refMed?.valorUnitarioBase).toBe(130);
    expect(refMed?.fonteTexto).toContain("PF +30%");

    expect(refMat?.baseUtilizada).toBe("pf");
    expect(refMat?.valorUnitarioBase).toBe(50);
    expect(refMat?.fonteTexto).toContain("PF 0%");
  });

  it("aplica Brasíndice PMC para medicamentos comuns, PF + 30% para Restrito Hospitalar e Simpro PF no mesmo contrato", async () => {
    const db = criarDbBasesMock({
      estabelecimentos: [{ id: 1, uf: "GO" }],
      catalogo: [
        {
          id: 201,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "MED_COMUM",
          codigoTuss: "MED_COMUM",
          codigoTissTabela: "20",
          descricao: "Antibiótico Oral",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000",
          valorUnitarioPf: "100.0000",
          valorPmc: "140.0000",
          valorUnitarioPmc: "140.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 202,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "MED_RESTRITO",
          codigoTuss: "MED_RESTRITO",
          codigoTissTabela: "20",
          descricao: "Fentanil Inj (Restrito Hospitalar)",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000",
          valorUnitarioPf: "100.0000",
          valorPmc: null,
          valorUnitarioPmc: null,
          restritoHospitalar: "sim",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 203,
          estabelecimentoId: null,
          fonte: "simpro",
          uf: "BR",
          tipoItem: "material",
          edicao: "2026-10-30",
          codigo: "MAT_SIMPRO",
          codigoTuss: "MAT_SIMPRO",
          codigoTissTabela: "18",
          descricao: "Seringa 10ml",
          fatorFracionamento: "1.000000",
          valorPf: "20.0000",
          valorUnitarioPf: "20.0000",
          valorPmc: "35.0000",
          valorUnitarioPmc: "35.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const regra = {
      ...construirRegraPadrao({
        contratoId: 11,
        estabelecimentoId: 1,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      matMedBasePreco: "pmc" as const,
      brasindiceBasePreco: "pmc" as const,
      brasindiceMargemDeflator: 0,
      brasindiceRestritoBasePreco: "pf" as const,
      brasindiceRestritoMargemDeflator: 30,
      simproBasePreco: "pf" as const,
      simproMargemDeflator: 0,
    };

    const mapa = await resolverReferenciasMatMedParaItens(db, {
      estabelecimentoId: 1,
      regra,
      itens: [
        { codigoItem: "MED_COMUM", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
        { codigoItem: "MED_RESTRITO", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
        { codigoItem: "MAT_SIMPRO", dataExecucao: "2026-05-10", codigoTabela: "18", tipoItem: "material" },
      ],
    });

    expect(mapa.get("MED_COMUM::2026-05-10::brasindice")?.valorUnitarioBase).toBe(140);
    expect(mapa.get("MED_COMUM::2026-05-10::brasindice")?.baseUtilizada).toBe("pmc");

    const refRestrito = mapa.get("MED_RESTRITO::2026-05-10::brasindice");
    expect(refRestrito?.valorUnitarioBase).toBe(130);
    expect(refRestrito?.baseUtilizada).toBe("pf");
    expect(refRestrito?.fonteTexto).toContain("[Restrito Hosp.]");

    const refSimpro = mapa.get("MAT_SIMPRO::2026-05-10::simpro");
    expect(refSimpro?.valorUnitarioBase).toBe(20);
    expect(refSimpro?.baseUtilizada).toBe("pf");
  });

  it("respeita Tabela Própria Acordada para Simpro enquanto mantém Brasíndice PF + 30%", async () => {
    const db = criarDbBasesMock({
      estabelecimentos: [{ id: 1, uf: "GO" }],
      catalogo: [
        {
          id: 301,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "MED_B",
          codigoTuss: "MED_B",
          codigoTissTabela: "20",
          descricao: "Dipirona",
          fatorFracionamento: "1.000000",
          valorPf: "10.0000",
          valorUnitarioPf: "10.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 302,
          estabelecimentoId: null,
          fonte: "simpro",
          uf: "BR",
          tipoItem: "material",
          edicao: "2026-10-30",
          codigo: "MAT_S",
          codigoTuss: "MAT_S",
          codigoTissTabela: "18",
          descricao: "Luva Cirúrgica",
          fatorFracionamento: "1.000000",
          valorPf: "15.0000",
          valorUnitarioPf: "15.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const regra = {
      ...construirRegraPadrao({
        contratoId: 12,
        estabelecimentoId: 1,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      matMedBasePreco: "pf" as const,
      brasindiceBasePreco: "pf" as const,
      brasindiceMargemDeflator: 30,
      simproBasePreco: "tabela_propria" as const,
      simproMargemDeflator: 0,
    };

    expect(baseContratoPorFonte("simpro", regra)).toBe("tabela_propria");

    const mapa = await resolverReferenciasMatMedParaItens(db, {
      estabelecimentoId: 1,
      regra,
      itens: [
        { codigoItem: "MED_B", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
        { codigoItem: "MAT_S", dataExecucao: "2026-05-10", codigoTabela: "18", tipoItem: "material" },
      ],
    });

    expect(mapa.get("MED_B::2026-05-10::brasindice")?.valorUnitarioBase).toBe(13);
    expect(mapa.get("MAT_S::2026-05-10::simpro")).toBeUndefined();

    const avaliacaoMat = avaliarItemXmlContraRegraContratual({
      codigoItem: "MAT_S",
      descricaoItem: "Luva Cirúrgica",
      quantidade: 2,
      valorUnitarioXml: 12,
      valorTotalXml: 24,
      dataExecucao: "2026-05-10",
      tipoItem: "material",
      metadadosTiss: { codigoTabela: "18" },
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 12,
        descricao: "Luva Cirúrgica (Acordada)",
        fonteTexto: "Tabela Própria Convênio",
      },
      regra,
    });
    expect(avaliacaoMat.origemPreco).toBe("tabela_portal");
    expect(avaliacaoMat.valorTotalContrato).toBe(24);
    expect(avaliacaoMat.statusCobranca).toBe("conforme");
  });

  it("salva vínculo com Bases MAT/MED cadastradas, valida compatibilidade de fonte e clona para nova vigência", async () => {
    const db = criarDbBasesMock({
      bases: [
        { id: 1, nome: "Brasíndice — PF + 30%", fonte: "brasindice", basePreco: "pf", percentualPadrao: "30.00" },
        { id: 2, nome: "Brasíndice — PMC", fonte: "brasindice", basePreco: "pmc", percentualPadrao: "0.00" },
        { id: 3, nome: "Simpro — PF", fonte: "simpro", basePreco: "pf", percentualPadrao: "0.00" },
        { id: 4, nome: "Tabela Própria Acordada", fonte: "tabela_propria", basePreco: "nao_aplica", percentualPadrao: "0.00" },
      ],
      contratos: [
        { id: 50, estabelecimentoId: 1, convenioId: 2, status: "ativo" },
        { id: 51, estabelecimentoId: 1, convenioId: 2, status: "ativo" },
      ],
    });

    // Rejeita vincular base Simpro no campo Brasíndice
    await expect(
      salvarRegrasAuditoriaContrato(db, {
        contratoId: 50,
        matMedBasePreco: "pf",
        brasindiceBaseMatMedId: 3,
        brasindiceBasePreco: "pf",
        brasindiceMargemDeflator: 0,
        simproMargemDeflator: 0,
        tnummMargemDeflator: 0,
        priorizarTabelaFixaSobreCatalogo: "sim",
        prazoEnvioDias: 60,
        alertaPreventivoPercentual: 80,
        permiteAcrescimoUrgencia: "nao",
        percentualAcrescimoUrgencia: 30,
        horaInicioNoturno: "22:00",
        horaFimNoturno: "07:00",
        horarioEspecialFds: "sim",
        aplicaAcrescimoEm: "honorarios_e_sadt",
      }),
    ).rejects.toThrow(/fonte incompatível/);

    // Rejeita vincular base PMC como fallback de Restrito Hospitalar
    await expect(
      salvarRegrasAuditoriaContrato(db, {
        contratoId: 50,
        matMedBasePreco: "pmc",
        brasindiceBaseMatMedId: 2,
        brasindiceBasePreco: "pmc",
        brasindiceMargemDeflator: 0,
        brasindiceRestritoBaseMatMedId: 2,
        brasindiceRestritoBasePreco: "pf",
        brasindiceRestritoMargemDeflator: 30,
        simproBaseMatMedId: 3,
        simproBasePreco: "pf",
        simproMargemDeflator: 0,
        tnummMargemDeflator: 0,
        priorizarTabelaFixaSobreCatalogo: "sim",
        prazoEnvioDias: 60,
        alertaPreventivoPercentual: 80,
        permiteAcrescimoUrgencia: "nao",
        percentualAcrescimoUrgencia: 30,
        horaInicioNoturno: "22:00",
        horaFimNoturno: "07:00",
        horarioEspecialFds: "sim",
        aplicaAcrescimoEm: "honorarios_e_sadt",
      }),
    ).rejects.toThrow(/não pode usar PMC/);

    // Salva combinação válida: Brasíndice PMC + Restrito PF +28% (exceção na vigência) + Simpro PF
    const salva = await salvarRegrasAuditoriaContrato(db, {
      contratoId: 50,
      matMedBasePreco: "pmc",
      brasindiceBaseMatMedId: 2,
      brasindiceBasePreco: "pmc",
      brasindiceMargemDeflator: 0,
      brasindiceRestritoBaseMatMedId: 1,
      brasindiceRestritoBasePreco: "pf",
      brasindiceRestritoMargemDeflator: 28,
      simproBaseMatMedId: 3,
      simproBasePreco: "pf",
      simproMargemDeflator: 0,
      tnummBaseMatMedId: 4,
      tnummBasePreco: "tabela_propria",
      tnummMargemDeflator: 0,
      priorizarTabelaFixaSobreCatalogo: "sim",
      prazoEnvioDias: 60,
      alertaPreventivoPercentual: 80,
      permiteAcrescimoUrgencia: "nao",
      percentualAcrescimoUrgencia: 30,
      horaInicioNoturno: "22:00",
      horaFimNoturno: "07:00",
      horarioEspecialFds: "sim",
      aplicaAcrescimoEm: "honorarios_e_sadt",
      atualizadoPorId: 1,
      atualizadoPorNome: "Sergio",
    });

    expect(salva.brasindiceBaseMatMedId).toBe(2);
    expect(salva.brasindiceBasePreco).toBe("pmc");
    expect(salva.brasindiceRestritoBaseMatMedId).toBe(1);
    expect(salva.brasindiceRestritoBasePreco).toBe("pf");
    expect(salva.brasindiceRestritoMargemDeflator).toBe(28);
    expect(salva.simproBaseMatMedId).toBe(3);
    expect(salva.simproBasePreco).toBe("pf");
    expect(salva.tnummBaseMatMedId).toBe(4);
    expect(salva.tnummBasePreco).toBe("tabela_propria");

    // Clona para nova vigência e confirma que todos os campos novos foram preservados
    const clone = await clonarRegrasParaNovaVigencia(db, {
      contratoOrigemId: 50,
      contratoDestinoId: 51,
      estabelecimentoId: 1,
      convenioId: 2,
      atualizadoPorId: 1,
      atualizadoPorNome: "Sergio",
    });
    expect(clone.copiadas).toBe(true);
    expect(clone.regra?.brasindiceBaseMatMedId).toBe(2);
    expect(clone.regra?.brasindiceRestritoBaseMatMedId).toBe(1);
    expect(clone.regra?.brasindiceRestritoMargemDeflator).toBe(28);
    expect(clone.regra?.simproBaseMatMedId).toBe(3);
    expect(clone.regra?.tnummBasePreco).toBe("tabela_propria");

    // Schema aceita o objeto salvo
    expect(
      regrasContrato220Schema.safeParse({
        contratoId: 51,
        estabelecimentoId: 1,
        matMedBasePreco: clone.regra!.matMedBasePreco,
        brasindiceBaseMatMedId: clone.regra!.brasindiceBaseMatMedId,
        brasindiceBasePreco: clone.regra!.brasindiceBasePreco,
        brasindiceMargemDeflator: clone.regra!.brasindiceMargemDeflator,
        brasindiceRestritoBaseMatMedId: clone.regra!.brasindiceRestritoBaseMatMedId,
        brasindiceRestritoBasePreco: clone.regra!.brasindiceRestritoBasePreco,
        brasindiceRestritoMargemDeflator: clone.regra!.brasindiceRestritoMargemDeflator,
        simproBaseMatMedId: clone.regra!.simproBaseMatMedId,
        simproBasePreco: clone.regra!.simproBasePreco,
        simproMargemDeflator: clone.regra!.simproMargemDeflator,
        tnummBaseMatMedId: clone.regra!.tnummBaseMatMedId,
        tnummBasePreco: clone.regra!.tnummBasePreco,
        tnummMargemDeflator: clone.regra!.tnummMargemDeflator,
        priorizarTabelaFixaSobreCatalogo: clone.regra!.priorizarTabelaFixaSobreCatalogo,
        prazoEnvioDias: clone.regra!.prazoEnvioDias,
        alertaPreventivoPercentual: clone.regra!.alertaPreventivoPercentual,
        permiteAcrescimoUrgencia: clone.regra!.permiteAcrescimoUrgencia,
        percentualAcrescimoUrgencia: clone.regra!.percentualAcrescimoUrgencia,
        horaInicioNoturno: clone.regra!.horaInicioNoturno,
        horaFimNoturno: clone.regra!.horaFimNoturno,
        horarioEspecialFds: clone.regra!.horarioEspecialFds,
        aplicaAcrescimoEm: clone.regra!.aplicaAcrescimoEm,
        observacoesRegra: clone.regra!.observacoesRegra,
      }).success,
    ).toBe(true);
  });

  it("PROD-248-02: rejeita percentual diferente de 0% quando qualquer fonte do contrato usa Tabela Própria", () => {
    const baseValida = {
      contratoId: 90,
      estabelecimentoId: 1,
      matMedBasePreco: "pf" as const,
      brasindiceBasePreco: "pf" as const,
      brasindiceMargemDeflator: 0,
      brasindiceRestritoBasePreco: null,
      brasindiceRestritoMargemDeflator: null,
      simproBasePreco: "pf" as const,
      simproMargemDeflator: 0,
      tnummBasePreco: "pf" as const,
      tnummMargemDeflator: 0,
      priorizarTabelaFixaSobreCatalogo: "sim" as const,
      prazoEnvioDias: 60,
      alertaPreventivoPercentual: 80,
      permiteAcrescimoUrgencia: "nao" as const,
      percentualAcrescimoUrgencia: 30,
      horaInicioNoturno: "22:00",
      horaFimNoturno: "07:00",
      horarioEspecialFds: "sim" as const,
      aplicaAcrescimoEm: "honorarios_e_sadt" as const,
      observacoesRegra: null,
    };

    expect(
      regrasContrato220Schema.safeParse({
        ...baseValida,
        brasindiceBasePreco: "tabela_propria",
        brasindiceMargemDeflator: 30,
      }).success,
    ).toBe(false);
    expect(
      regrasContrato220Schema.safeParse({
        ...baseValida,
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: 15,
      }).success,
    ).toBe(false);
    expect(
      regrasContrato220Schema.safeParse({
        ...baseValida,
        tnummBasePreco: "tabela_propria",
        tnummMargemDeflator: -5,
      }).success,
    ).toBe(false);
    expect(
      regrasContrato220Schema.safeParse({
        ...baseValida,
        brasindiceBasePreco: "pmc",
        brasindiceRestritoBasePreco: "tabela_propria",
        brasindiceRestritoMargemDeflator: 10,
      }).success,
    ).toBe(false);
    // 0% (ou null no Restrito) é aceito
    expect(
      regrasContrato220Schema.safeParse({
        ...baseValida,
        brasindiceBasePreco: "pmc",
        brasindiceRestritoBasePreco: "tabela_propria",
        brasindiceRestritoMargemDeflator: 0,
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: 0,
      }).success,
    ).toBe(true);
  });

  it("PROD-248-03: Restrito Hospitalar sem alternativa herda explicitamente a margem geral do Brasíndice sobre PF", async () => {
    const db = criarDbBasesMock({
      estabelecimentos: [{ id: 1, uf: "GO" }],
      catalogo: [
        {
          id: 401,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "MED_RH",
          codigoTuss: "MED_RH",
          codigoTissTabela: "20",
          descricao: "Propofol Restrito",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000",
          valorUnitarioPf: "100.0000",
          valorPmc: null,
          valorUnitarioPmc: null,
          restritoHospitalar: "sim",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const regra = {
      ...construirRegraPadrao({
        contratoId: 13,
        estabelecimentoId: 1,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      matMedBasePreco: "pmc" as const,
      brasindiceBasePreco: "pmc" as const,
      brasindiceMargemDeflator: 15,
      brasindiceRestritoBasePreco: null,
      brasindiceRestritoMargemDeflator: null,
    };

    const mapa = await resolverReferenciasMatMedParaItens(db, {
      estabelecimentoId: 1,
      regra,
      itens: [{ codigoItem: "MED_RH", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" }],
    });
    const ref = buscarReferenciaMatMedNoMapa(mapa, {
      codigoItem: "MED_RH",
      dataExecucao: "2026-05-10",
      codigoTabela: "20",
      tipoItem: "medicamento",
    });
    expect(ref?.baseUtilizada).toBe("pf");
    expect(ref?.valorUnitarioBase).toBe(115);
    expect(ref?.fonteTexto).toContain("PF +15%");
  });

  it("Obs 1 & Obs 2: recusa novo vínculo a base inativa/tipo divergente/auto no Restrito e preserva vínculo histórico inativo", async () => {
    const db = criarDbBasesMock({
      bases: [
        { id: 1, nome: "Bras PF +30%", fonte: "brasindice", basePreco: "pf", percentualPadrao: "30.00", ativo: "sim" },
        { id: 2, nome: "Bras PMC", fonte: "brasindice", basePreco: "pmc", percentualPadrao: "0.00", ativo: "sim" },
        { id: 3, nome: "Bras Auto", fonte: "brasindice", basePreco: "auto", percentualPadrao: "0.00", ativo: "sim" },
        { id: 4, nome: "Simpro Inativa", fonte: "simpro", basePreco: "pf", percentualPadrao: "0.00", ativo: "nao" },
      ],
      contratos: [{ id: 60, estabelecimentoId: 1, convenioId: 2, status: "ativo" }],
      regrasSalvas: [
        {
          id: 900,
          contratoId: 60,
          estabelecimentoId: 1,
          convenioId: 2,
          matMedBasePreco: "pf",
          brasindiceBaseMatMedId: 1,
          brasindiceBasePreco: "pf",
          brasindiceMargemDeflator: "30.00",
          brasindiceRestritoBaseMatMedId: null,
          brasindiceRestritoBasePreco: null,
          brasindiceRestritoMargemDeflator: null,
          simproBaseMatMedId: 4, // vínculo histórico já salvo antes de a base ser desativada
          simproBasePreco: "pf",
          simproMargemDeflator: "0.00",
          tnummBaseMatMedId: null,
          tnummBasePreco: "pf",
          tnummMargemDeflator: "0.00",
          priorizarTabelaFixaSobreCatalogo: "sim",
          prazoEnvioDias: 60,
          alertaPreventivoPercentual: 80,
          permiteAcrescimoUrgencia: "nao",
          percentualAcrescimoUrgencia: "30.00",
          horaInicioNoturno: "22:00",
          horaFimNoturno: "07:00",
          horarioEspecialFds: "sim",
          aplicaAcrescimoEm: "honorarios_e_sadt",
          origemConfiguracao: "manual",
          observacoesRegra: null,
        },
      ],
    });

    const basePayload = {
      contratoId: 60,
      matMedBasePreco: "pmc" as const,
      brasindiceBaseMatMedId: 2,
      brasindiceBasePreco: "pmc" as const,
      brasindiceMargemDeflator: 0,
      simproBaseMatMedId: 4, // preserva vínculo histórico inativo já salvo
      simproBasePreco: "pf" as const,
      simproMargemDeflator: 0,
      tnummMargemDeflator: 0,
      priorizarTabelaFixaSobreCatalogo: "sim" as const,
      prazoEnvioDias: 60,
      alertaPreventivoPercentual: 80,
      permiteAcrescimoUrgencia: "nao" as const,
      percentualAcrescimoUrgencia: 30,
      horaInicioNoturno: "22:00",
      horaFimNoturno: "07:00",
      horarioEspecialFds: "sim" as const,
      aplicaAcrescimoEm: "honorarios_e_sadt" as const,
    };

    // Obs 2: Rejeita base 'auto' no Restrito Hospitalar
    await expect(
      salvarRegrasAuditoriaContrato(db, {
        ...basePayload,
        brasindiceRestritoBaseMatMedId: 3,
        brasindiceRestritoBasePreco: "pf",
        brasindiceRestritoMargemDeflator: 10,
      }),
    ).rejects.toThrow(/não pode usar base 'auto'/);

    // Obs 1: Rejeita basePreco incompatível com a Base selecionada (base 1 é PF, contrato diz PMC)
    await expect(
      salvarRegrasAuditoriaContrato(db, {
        ...basePayload,
        brasindiceBaseMatMedId: 1,
        brasindiceBasePreco: "pmc",
      }),
    ).rejects.toThrow(/diverge da Base/);

    // Opção A: outro preço/fallback mudou, portanto o ID antigo sozinho não autoriza a exceção.
    await expect(salvarRegrasAuditoriaContrato(db, basePayload)).rejects.toThrow(/inativa/);
    // Preservação exige TODA a seção MAT/MED igual, admitindo somente metadados novos.
    const preservado = await salvarRegrasAuditoriaContrato(db, {
      ...basePayload,
      matMedBasePreco: "pf",
      brasindiceBaseMatMedId: 1,
      brasindiceBasePreco: "pf",
      brasindiceMargemDeflator: 30,
      tnummBasePreco: "pf",
      observacoesRegra: "Metadado atualizado sem reprecificar",
    });
    expect(preservado.simproBaseMatMedId).toBe(4);

    // Obs 1: Rejeita NOVO vínculo a base inativa em outro contrato
    db.state.contratos.push({ id: 61, estabelecimentoId: 1, convenioId: 2, status: "ativo" });
    await expect(
      salvarRegrasAuditoriaContrato(db, {
        ...basePayload,
        contratoId: 61,
        simproBaseMatMedId: 4,
      }),
    ).rejects.toThrow(/inativa/);
  });

  it("códigos coincidentes entre Brasíndice e Simpro não sofrem contaminação cruzada quando Simpro usa Tabela Própria", async () => {
    const db = criarDbBasesMock({
      estabelecimentos: [{ id: 1, uf: "GO" }],
      catalogo: [
        {
          id: 501,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "COD_IGUAL",
          codigoTuss: "COD_IGUAL",
          codigoTissTabela: "20",
          descricao: "Med Brasíndice",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000",
          valorUnitarioPf: "100.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 502,
          estabelecimentoId: null,
          fonte: "simpro",
          uf: "BR",
          tipoItem: "material",
          edicao: "2026-10-30",
          codigo: "COD_IGUAL",
          codigoTuss: "COD_IGUAL",
          codigoTissTabela: "18",
          descricao: "Mat Simpro Catálogo",
          fatorFracionamento: "1.000000",
          valorPf: "90.0000",
          valorUnitarioPf: "90.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const regra = {
      ...construirRegraPadrao({
        contratoId: 14,
        estabelecimentoId: 1,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      matMedBasePreco: "pf" as const,
      brasindiceBasePreco: "pf" as const,
      brasindiceMargemDeflator: 30,
      simproBasePreco: "tabela_propria" as const,
      simproMargemDeflator: 0,
    };

    const mapa = await resolverReferenciasMatMedParaItens(db, {
      estabelecimentoId: 1,
      regra,
      itens: [
        { codigoItem: "COD_IGUAL", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
        { codigoItem: "COD_IGUAL", dataExecucao: "2026-05-10", codigoTabela: "18", tipoItem: "material" },
      ],
    });

    const refMed = buscarReferenciaMatMedNoMapa(mapa, {
      codigoItem: "COD_IGUAL",
      dataExecucao: "2026-05-10",
      codigoTabela: "20",
      tipoItem: "medicamento",
    });
    const refMat = buscarReferenciaMatMedNoMapa(mapa, {
      codigoItem: "COD_IGUAL",
      dataExecucao: "2026-05-10",
      codigoTabela: "18",
      tipoItem: "material",
    });

    expect(refMed?.valorUnitarioBase).toBe(130);
    expect(refMed?.catalogoFonte).toBe("brasindice");
    expect(refMat).toBeUndefined();
    expect(
      itemRestritoRoteadoTabelaPropria(mapa, {
        codigoItem: "COD_IGUAL",
        dataExecucao: "2026-05-10",
        codigoTabela: "18",
        tipoItem: "material",
      }),
    ).toBe(false);

    const decisaoMat = decidirFonteMatMedItem({
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 42,
        descricao: "Mat Tabela Própria",
        fonteTexto: "Tabela Própria",
      },
      catalogoMatMed: refMed, // mesmo que alguém passe ref errada, não pode contaminar Simpro
      regra,
      codigoTabela: "18",
      tipoItem: "material",
      ehMatMedExplicito: true,
    });
    expect(decisaoMat.origemEscolhida).toBe("tabela_portal");
    expect(decisaoMat.referencia?.valorUnitarioBase).toBe(42);
  });

  it.each(["somente_brasindice", "somente_simpro"] as const)(
    "PROD-248-07 (%s): limita decisão MAT/MED ao universo MAT/MED, preservando Tabela Própria e acréscimo legítimo de urgência em procedimentos",
    (modo) => {
      const regra = {
        ...construirRegraPadrao({
          contratoId: 91,
          estabelecimentoId: 1,
          convenioId: 2,
          tipoTabelaMatMed: modo,
        }),
        matMedBasePreco: "pf" as const,
        brasindiceBasePreco: "pf" as const,
        brasindiceMargemDeflator: 0,
        simproBasePreco: "pf" as const,
        simproMargemDeflator: 0,
        permiteAcrescimoUrgencia: "sim" as const,
        percentualAcrescimoUrgencia: 30,
        aplicaAcrescimoEm: "honorarios_e_sadt" as const,
      };

      const tabelaProc = {
        origem: "tabela_portal" as const,
        valorUnitarioBase: 100,
        descricao: "Consulta em Pronto-Socorro",
        fonteTexto: "Tabela Própria Convênio",
      };

      // 1) Procedimento TISS 22 (tipoItem nulo e explícito) mantém Tabela Própria e acusa divergência (100 vs 150)
      expect(
        podeConsultarTabelaPropriaParaItem({
          regra,
          codigoTabela: "22",
          tipoItem: null,
        }),
      ).toBe(true);
      const decisaoProc = decidirFonteMatMedItem({
        tabelaPortal: tabelaProc,
        regra,
        codigoTabela: "22",
        tipoItem: null,
      });
      expect(decisaoProc.origemEscolhida).toBe("tabela_portal");
      expect(decisaoProc.exigeCatalogoSemFallback).toBe(false);
      expect(decisaoProc.referencia?.valorUnitarioBase).toBe(100);

      for (const tipoItem of [null, "procedimento"] as const) {
        const avalDivergente = avaliarItemXmlContraRegraContratual({
          codigoItem: "10101012",
          descricaoItem: "Consulta Eletiva",
          quantidade: 1,
          valorUnitarioXml: 150,
          valorTotalXml: 150,
          dataExecucao: "2026-05-12", // terça-feira
          tipoItem,
          tabelaPortal: tabelaProc,
          metadadosTiss: {
            codigoTabela: "22",
            tipoItem,
            caraterAtendimento: "1",
            horaInicial: "10:00",
          },
          regra,
        });
        expect(avalDivergente.origemPreco).toBe("tabela_portal");
        expect(avalDivergente.valorUnitarioContrato).toBe(100);
        expect(avalDivergente.valorTotalContrato).toBe(100);
        expect(avalDivergente.diferencaTotal).toBe(50);
        expect(avalDivergente.statusCobranca).toBe("acima_contrato");
      }

      // 2) Diárias e taxas também preservam Tabela Própria sem cair em catálogo
      const avalDiaria = avaliarItemXmlContraRegraContratual({
        codigoItem: "60000554",
        descricaoItem: "Diária Apartamento",
        quantidade: 1,
        valorUnitarioXml: 300,
        valorTotalXml: 300,
        dataExecucao: "2026-05-12",
        tipoItem: "diarias",
        tabelaPortal: {
          origem: "tabela_portal",
          valorUnitarioBase: 250,
          descricao: "Diária Apartamento",
          fonteTexto: "Tabela Própria",
        },
        regra,
      });
      expect(avalDiaria.origemPreco).toBe("tabela_portal");
      expect(avalDiaria.valorUnitarioContrato).toBe(250);
      expect(avalDiaria.diferencaTotal).toBe(50);
      expect(avalDiaria.statusCobranca).toBe("acima_contrato");

      // 3) Acréscimo legítimo de urgência (+30%) sobre procedimento em somente_brasindice / somente_simpro
      const avalUrgConforme = avaliarItemXmlContraRegraContratual({
        codigoItem: "10101012",
        descricaoItem: "Consulta PS Noturna",
        quantidade: 1,
        valorUnitarioXml: 130,
        valorTotalXml: 130,
        dataExecucao: "2026-05-12",
        tipoItem: null,
        tabelaPortal: tabelaProc,
        metadadosTiss: {
          codigoTabela: "22",
          caraterAtendimento: "2",
          horaInicial: "23:15",
          reducaoAcrescimo: 1.3,
        },
        regra,
      });
      expect(avalUrgConforme.origemPreco).toBe("tabela_portal");
      expect(avalUrgConforme.acrescimoUrgenciaElegivel).toBe(true);
      expect(avalUrgConforme.acrescimoUrgenciaAplicado).toBe(true);
      expect(avalUrgConforme.valorUnitarioContrato).toBe(130);
      expect(avalUrgConforme.diferencaTotal).toBe(0);
      expect(avalUrgConforme.statusCobranca).toBe("conforme");

      const avalUrgOmitida = avaliarItemXmlContraRegraContratual({
        codigoItem: "10101012",
        descricaoItem: "Consulta PS Noturna",
        quantidade: 1,
        valorUnitarioXml: 100,
        valorTotalXml: 100,
        dataExecucao: "2026-05-12",
        tipoItem: "procedimento",
        tabelaPortal: tabelaProc,
        metadadosTiss: {
          codigoTabela: "22",
          caraterAtendimento: "2",
          horaInicial: "23:15",
          reducaoAcrescimo: 1,
        },
        regra,
      });
      expect(avalUrgOmitida.origemPreco).toBe("tabela_portal");
      expect(avalUrgOmitida.oportunidadeAcrescimoUrgencia).toBe(true);
      expect(avalUrgOmitida.valorOportunidadeAcrescimo).toBe(30);
      expect(avalUrgOmitida.valorUnitarioContrato).toBe(130);
      expect(avalUrgOmitida.statusCobranca).toBe("subfaturado");

      // 4) Defesa de glosa em procedimento (incluindo urgência) também preserva Tabela Própria
      const glosaProc = avaliarGlosaContraRegraContratual({
        codigoItem: "10101012",
        descricaoItem: "Consulta PS Noturna",
        numeroGuia: "G-248-07",
        quantidade: 1,
        valorFaturado: 130,
        valorPago: 100,
        valorGlosa: 30,
        dataExecucao: "2026-05-12",
        motivoGlosa: "Glosa de acréscimo de urgência/horário especial",
        refContrato: "Contrato 91",
        docRef: "",
        prazoRecursoGlosa: "30 dias",
        tabelaPortal: tabelaProc,
        metadadosTiss: {
          codigoTabela: "22",
          caraterAtendimento: "2",
          horaInicial: "23:15",
        },
        regra,
      });
      expect(glosaProc.classificacaoContrato).toBe("glosa_indevida_abaixo_contrato");
      expect(glosaProc.fundamentoRegraTipo).toBe("acrescimo_urgencia");
      expect(glosaProc.valorContratadoTabela).toBe(130);
      expect(glosaProc.valorRecursoSugerido).toBe(30);

      // 5) Controle negativo: item realmente MAT/MED continua fail-closed (sem fallback silencioso) e sem acréscimo de urgência
      expect(
        podeConsultarTabelaPropriaParaItem({
          regra,
          codigoTabela: "20",
          tipoItem: "medicamento",
        }),
      ).toBe(false);
      const decisaoMatMedSemCatalogo = decidirFonteMatMedItem({
        tabelaPortal: {
          origem: "tabela_portal",
          valorUnitarioBase: 60,
          descricao: "Medicamento Próprio",
          fonteTexto: "Tabela Própria",
        },
        regra,
        codigoTabela: "20",
        tipoItem: "medicamento",
      });
      expect(decisaoMatMedSemCatalogo.origemEscolhida).toBe("nenhuma");
      expect(decisaoMatMedSemCatalogo.exigeCatalogoSemFallback).toBe(true);

      const avalMatMedUrg = avaliarItemXmlContraRegraContratual({
        codigoItem: "MED_900",
        descricaoItem: "Medicamento Urgência",
        quantidade: 1,
        valorUnitarioXml: 80,
        valorTotalXml: 80,
        dataExecucao: "2026-05-12",
        tipoItem: "medicamento",
        catalogoMatMed: {
          origem: "catalogo_matmed",
          valorUnitarioBase: 80,
          descricao: "Medicamento Urgência",
          fonteTexto: modo === "somente_brasindice" ? "Brasíndice Ed. 1102" : "Simpro Ed. 2026",
          catalogoFonte: modo === "somente_brasindice" ? "brasindice" : "simpro",
        },
        metadadosTiss: {
          codigoTabela: "20",
          caraterAtendimento: "2",
          horaInicial: "23:15",
        },
        regra,
      });
      expect(avalMatMedUrg.origemPreco).toBe("catalogo_matmed");
      expect(avalMatMedUrg.acrescimoUrgenciaElegivel).toBe(false);
      expect(avalMatMedUrg.valorUnitarioContrato).toBe(80);
      expect(avalMatMedUrg.statusCobranca).toBe("conforme");
    },
  );
});


describe("P2 #248 — coerência do tipo efetivo no vínculo ao preset", () => {
  function payloadP2() {
    return {
      contratoId: 90,
      matMedBasePreco: "pf" as const,
      brasindiceMargemDeflator: 15,
      simproMargemDeflator: -5,
      tnummMargemDeflator: 0,
      priorizarTabelaFixaSobreCatalogo: "sim" as const,
      prazoEnvioDias: 60,
      alertaPreventivoPercentual: 80,
      permiteAcrescimoUrgencia: "nao" as const,
      percentualAcrescimoUrgencia: 30,
      horaInicioNoturno: "22:00",
      horaFimNoturno: "07:00",
      horarioEspecialFds: "sim" as const,
      aplicaAcrescimoEm: "honorarios_e_sadt" as const,
    };
  }

  const campos = [
    ["brasindice", "brasindiceBaseMatMedId", "brasindiceBasePreco"],
    ["simpro", "simproBaseMatMedId", "simproBasePreco"],
    ["tnumm", "tnummBaseMatMedId", "tnummBasePreco"],
  ] as const;

  it.each(campos)("%s: tipo null/omitido precisa concordar com o fallback legado", async (fonte, campoId, campoTipo) => {
    for (const tipo of [null, undefined]) {
      for (const basePreco of ["pmc", "pmvg", "auto", "nao_aplica"]) {
        const db = criarDbBasesMock({
          bases: [{ id: 1, nome: "Preset divergente", fonte: basePreco === "nao_aplica" ? "tabela_propria" : fonte, basePreco }],
          contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
        });
        const entrada = { ...payloadP2(), [campoId]: 1, ...(tipo === null ? { [campoTipo]: null } : {}) };
        await expect(salvarRegrasAuditoriaContrato(db, entrada)).rejects.toThrow(/Tipo de preço 'pf' diverge da Base/);
        expect(db.state.regrasSalvas).toEqual([]);
      }
    }
  });

  it.each(campos)("%s: aceita fallback coerente sem materializar tipo nem copiar margem do preset", async (fonte, campoId, campoTipo) => {
    for (const tipo of [null, undefined]) {
      const db = criarDbBasesMock({
        bases: [{ id: 1, nome: "Preset PF +80", fonte, basePreco: "pf", percentualPadrao: "80.00" }],
        contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
      });
      const entrada = { ...payloadP2(), [campoId]: 1, ...(tipo === null ? { [campoTipo]: null } : {}) };
      const salva = await salvarRegrasAuditoriaContrato(db, entrada);
      expect(salva[campoId]).toBe(1);
      expect(salva[campoTipo]).toBeNull();
      expect(baseContratoPorFonte(fonte, salva)).toBe("pf");
      expect(db.state.regrasSalvas[0]).toMatchObject({
        [campoTipo]: null,
        brasindiceMargemDeflator: "15.00",
        simproMargemDeflator: "-5.00",
        tnummMargemDeflator: "0.00",
      });
    }
  });

  it("tipo efetivo considera o legado informado, não um PF fixo; sem ID não exige preset", async () => {
    const db = criarDbBasesMock({
      bases: [{ id: 1, nome: "PMC", fonte: "brasindice", basePreco: "pmc" }],
      contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
    });
    const salva = await salvarRegrasAuditoriaContrato(db, {
      ...payloadP2(), matMedBasePreco: "pmc", brasindiceBaseMatMedId: 1,
    });
    expect(salva.brasindiceBasePreco).toBeNull();
    expect(baseContratoPorFonte("brasindice", salva)).toBe("pmc");
    expect(await salvarRegrasAuditoriaContrato(db, payloadP2())).toMatchObject({ matMedBasePreco: "pf" });
  });

  it("Restrito null/omitido valida PF efetivo sem criar override nem perder margem herdada", async () => {
    for (const tipo of [null, undefined]) {
      for (const basePreco of ["pf", "pmvg", "nao_aplica"]) {
        const db = criarDbBasesMock({
          bases: [{ id: 1, nome: "Restrito", fonte: basePreco === "nao_aplica" ? "tabela_propria" : "brasindice", basePreco }],
          contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
        });
        const entrada = {
          ...payloadP2(),
          matMedBasePreco: "pmc" as const,
          brasindiceRestritoBaseMatMedId: 1,
          ...(tipo === null ? { brasindiceRestritoBasePreco: null } : {}),
          brasindiceRestritoMargemDeflator: null,
        };
        if (basePreco === "pf") {
          const salva = await salvarRegrasAuditoriaContrato(db, entrada);
          expect(salva.brasindiceRestritoBasePreco).toBeNull();
          expect(salva.brasindiceRestritoMargemDeflator).toBeNull();
          expect(salva.brasindiceMargemDeflator).toBe(15);
        } else {
          await expect(salvarRegrasAuditoriaContrato(db, entrada)).rejects.toThrow(/Tipo de preço 'pf' diverge da Base/);
          expect(db.state.regrasSalvas).toEqual([]);
        }
      }
    }
  });

  it("não reprecifica regra persistida quando preset passa a divergir; preserva fingerprint exato e só edita metadados", async () => {
    const db = criarDbBasesMock({
      bases: [{ id: 1, nome: "PF", fonte: "brasindice", basePreco: "pf", percentualPadrao: "80.00" }],
      contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
    });
    const entrada = { ...payloadP2(), brasindiceBaseMatMedId: 1, brasindiceBasePreco: null };
    await salvarRegrasAuditoriaContrato(db, entrada);
    const antes = structuredClone(db.state.regrasSalvas);
    db.state.bases[0].basePreco = "pmc";
    const salva = await salvarRegrasAuditoriaContrato(db, { ...entrada, observacoesRegra: "Sem alterar preço" });
    expect(salva.brasindiceBasePreco).toBeNull();
    expect(salva.brasindiceMargemDeflator).toBe(15);
    expect(db.state.regrasSalvas[0]).toMatchObject({
      brasindiceBaseMatMedId: antes[0].brasindiceBaseMatMedId,
      brasindiceBasePreco: antes[0].brasindiceBasePreco,
      brasindiceMargemDeflator: antes[0].brasindiceMargemDeflator,
    });
    const preservada = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, {
      ...entrada, simproMargemDeflator: -4,
    })).rejects.toThrow(/diverge da Base/);
    expect(db.state.regrasSalvas).toEqual(preservada);
  });
});

describe("PR253 — opção A: histórico MAT/MED restrito ao fingerprint integral persistido", () => {
  const contratoOrigem = { id: 2530, estabelecimentoId: 1, convenioId: 2, status: "ativo" };
  const contratoDestino = { ...contratoOrigem, id: 2531 };
  const paramsClone = {
    contratoOrigemId: 2530,
    contratoDestinoId: 2531,
    estabelecimentoId: 1,
    convenioId: 2,
    atualizadoPorId: 1,
    atualizadoPorNome: "Autor sintético",
  };
  const entrada = () => ({
    contratoId: 2530,
    matMedBasePreco: "pmc" as const,
    brasindiceBaseMatMedId: 11,
    brasindiceBasePreco: "pmc" as const,
    brasindiceMargemDeflator: 15,
    brasindiceRestritoBaseMatMedId: 12,
    brasindiceRestritoBasePreco: null,
    brasindiceRestritoMargemDeflator: null,
    simproBaseMatMedId: 13,
    simproBasePreco: "pf" as const,
    simproMargemDeflator: -5,
    tnummBaseMatMedId: 14,
    tnummBasePreco: "tabela_propria" as const,
    tnummMargemDeflator: 0,
    priorizarTabelaFixaSobreCatalogo: "sim" as const,
    prazoEnvioDias: 60,
    alertaPreventivoPercentual: 80,
    permiteAcrescimoUrgencia: "nao" as const,
    percentualAcrescimoUrgencia: 30,
    horaInicioNoturno: "22:00",
    horaFimNoturno: "07:00",
    horarioEspecialFds: "sim" as const,
    aplicaAcrescimoEm: "honorarios_e_sadt" as const,
  });
  const bases = () => [
    { id: 11, nome: "Bras PMC", fonte: "brasindice", basePreco: "pmc", percentualPadrao: "80.00" },
    { id: 12, nome: "Restrito PF", fonte: "brasindice", basePreco: "pf", percentualPadrao: "30.00" },
    { id: 13, nome: "Simpro PF", fonte: "simpro", basePreco: "pf", percentualPadrao: "50.00" },
    { id: 14, nome: "Tabela própria", fonte: "tabela_propria", basePreco: "nao_aplica", percentualPadrao: "0.00" },
  ];
  async function fixture(patchEntrada: Record<string, unknown> = {}, init: Parameters<typeof criarDbBasesMock>[0] = {}) {
    const db = criarDbBasesMock({
      bases: bases(), contratos: [{ ...contratoOrigem }, { ...contratoDestino }], ...init,
    });
    const input = { ...entrada(), ...patchEntrada } as Parameters<typeof salvarRegrasAuditoriaContrato>[1];
    await salvarRegrasAuditoriaContrato(db, input);
    return { db, input };
  }
  const financeiro = (row: any) => Object.fromEntries([
    "matMedBasePreco", "brasindiceBaseMatMedId", "brasindiceBasePreco", "brasindiceMargemDeflator",
    "brasindiceRestritoBaseMatMedId", "brasindiceRestritoBasePreco", "brasindiceRestritoMargemDeflator",
    "simproBaseMatMedId", "simproBasePreco", "simproMargemDeflator",
    "tnummBaseMatMedId", "tnummBasePreco", "tnummMargemDeflator", "priorizarTabelaFixaSobreCatalogo",
  ].map((key) => [key, row[key]]));

  it.each([
    ["inativa", null, { ativo: "nao" }],
    ["fonte Brasíndice", 11, { fonte: "simpro" }],
    ["fonte Restrito", 12, { fonte: "tnumm" }],
    ["fonte Simpro", 13, { fonte: "brasindice" }],
    ["tipo Brasíndice", 11, { basePreco: "pmvg" }],
    ["tipo Restrito", 12, { basePreco: "auto" }],
    ["tipo Simpro", 13, { basePreco: "auto" }],
    ["fonte/tipo TNUMM Tabela Própria", 14, { fonte: "tnumm", basePreco: "auto" }],
    ["todos", null, { ativo: "nao", fonte: "tnumm", basePreco: "auto" }],
  ] as Array<[string, number | null, Record<string, string>]>) (
    "save e clone qualificados preservam exatamente preços quando cadastro mudou: %s", async (_mudanca, id, patch) => {
      const { db, input } = await fixture();
      const antes = financeiro(structuredClone(db.state.regrasSalvas[0]));
      for (const base of db.state.bases) {
        if (id === null || base.id === id) Object.assign(base, patch);
        // Mudar só fonte/tipo em um catálogo não pode fabricar um par cadastral corrupto.
        expect((base.fonte === "tabela_propria") !== (base.basePreco === "nao_aplica")).toBe(false);
        base.percentualPadrao = base.fonte === "tabela_propria" ? "0.00" : "999.00";
      }
      const salva = await salvarRegrasAuditoriaContrato(db, {
        ...input, observacoesRegra: "Metadado sem alteração financeira", prazoEnvioDias: 90,
        atualizadoPorId: 1, atualizadoPorNome: "Autor sintético",
      });
      expect(salva.prazoEnvioDias).toBe(90);
      expect(financeiro(db.state.regrasSalvas[0])).toEqual(antes);
      expect(salva.brasindiceRestritoBasePreco).toBeNull();
      expect(salva.brasindiceRestritoMargemDeflator).toBeNull();
      const clone = await clonarRegrasParaNovaVigencia(db, paramsClone);
      expect(clone.copiadas).toBe(true);
      expect(clone.regra).toMatchObject({
        contratoId: 2531, estabelecimentoId: 1, convenioId: 2, origemConfiguracao: "manual",
        brasindiceMargemDeflator: 15, brasindiceRestritoBasePreco: null,
        brasindiceRestritoMargemDeflator: null, simproMargemDeflator: -5, tnummMargemDeflator: 0,
      });
      expect(financeiro(db.state.regrasSalvas.find((r: any) => r.contratoId === 2531))).toEqual(antes);
      expect(mockRouterState.access).toHaveBeenCalledWith(1, 2, 1, "gerenciar", db);
      verificarBloqueiosClone(db, paramsClone.contratoOrigemId, paramsClone.contratoDestinoId);
      expect(db.state.auditorias).toHaveLength(1);
      expect(db.state.auditorias[0]).toMatchObject({ tipoAcao: "clone", usuarioId: 1, estabelecimentoId: 1 });
    },
  );

  it.each([11, 12, 13, 14])(
    "pares fonte/tipo conhecidos inválidos no vínculo #%s não autorizam save nem clone histórico", async (id) => {
      for (const par of [
        { fonte: "tnumm", basePreco: "nao_aplica" },
        { fonte: "tabela_propria", basePreco: "auto" },
      ]) {
        const { db, input } = await fixture();
        Object.assign(db.state.bases.find((base: any) => base.id === id), par);
        const antes = structuredClone(db.state);
        const insert = vi.spyOn(db, "insert");
        const update = vi.spyOn(db, "update");
        await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(
          "Estado, fonte ou tipo cadastral MAT/MED não confirmado",
        );
        expect(db.state).toEqual(antes);
        await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(
          "Estado, fonte ou tipo cadastral MAT/MED não confirmado",
        );
        expect(db.state).toEqual(antes);
        expect(insert).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        expect(db.state.auditorias).toEqual([]);
      }
    },
  );

  it("mudança de percentualPadrao do fornecedor nunca copia margem nem no novo vínculo nem no histórico", async () => {
    const { db, input } = await fixture();
    db.state.bases[0].percentualPadrao = "999.00";
    await salvarRegrasAuditoriaContrato(db, { ...input, simproMargemDeflator: -4 });
    expect(db.state.regrasSalvas[0].brasindiceMargemDeflator).toBe("15.00");
    expect(db.state.regrasSalvas[0].simproMargemDeflator).toBe("-4.00");
    await clonarRegrasParaNovaVigencia(db, paramsClone);
    expect(db.state.regrasSalvas[1].brasindiceMargemDeflator).toBe("15.00");
    expect(db.state.regrasSalvas[1].simproMargemDeflator).toBe("-4.00");
  });

  it.each([
    ["ID Brasíndice", { brasindiceBaseMatMedId: 15 }],
    ["ID Restrito", { brasindiceRestritoBaseMatMedId: null }],
    ["ID Simpro", { simproBaseMatMedId: null }],
    ["ID TNUMM", { tnummBaseMatMedId: null }],
    ["tipo Brasíndice mesmo ID", { brasindiceBasePreco: "pf" }],
    ["tipo Simpro mesmo ID", { simproBasePreco: "pmvg" }],
    ["tipo TNUMM mesmo ID", { tnummBasePreco: "nao_aplica" }],
    ["margem Brasíndice mesmo ID", { brasindiceMargemDeflator: 16 }],
    ["margem Simpro mesmo ID", { simproMargemDeflator: -4 }],
    ["base legada/fallback", { matMedBasePreco: "pf" }],
    ["habilitação Restrito via fallback", { brasindiceBasePreco: null, matMedBasePreco: "pf" }],
    ["null herdado para override PF margem null", { brasindiceRestritoBasePreco: "pf" }],
    ["margem Restrito raw mesmo tipo null", { brasindiceRestritoMargemDeflator: 0 }],
    ["prioridade tabela fixa/fallback", { priorizarTabelaFixaSobreCatalogo: "nao" }],
    ["raw fonte null versus override idêntico", { simproBasePreco: null, matMedBasePreco: "pf" }],
  ] as Array<[string, Record<string, unknown>]>) (
    "fingerprint integral recusa %s enquanto há cadastro inativo, sem escrever", async (_rotulo, patch) => {
      const { db, input } = await fixture();
      db.state.bases.push({ ...db.state.bases[0], id: 15, ativo: "sim" });
      // Restrito permanece inativo mesmo se o primeiro ID mudar; não há exceção por campo isolado.
      db.state.bases[1].ativo = "nao";
      db.state.bases[0].ativo = "nao";
      const antes = structuredClone(db.state.regrasSalvas);
      await expect(salvarRegrasAuditoriaContrato(db, { ...input, ...patch } as any)).rejects.toThrow();
      expect(db.state.regrasSalvas).toEqual(antes);
    },
  );

  it("margem Restrito explícita não pode mudar, ainda que IDs e tipos continuem iguais", async () => {
    const { db, input } = await fixture({ brasindiceRestritoBasePreco: "pf", brasindiceRestritoMargemDeflator: 30 });
    db.state.bases[1].ativo = "nao";
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, {
      ...input, brasindiceRestritoMargemDeflator: 31,
    })).rejects.toThrow(/inativa/);
    expect(db.state.regrasSalvas).toEqual(antes);
  });

  it.each([
    ["null herdado", null, null],
    ["override PF com margem null", "pf", null],
    ["override PF zero", "pf", 0],
    ["override PF trinta", "pf", 30],
    ["Tabela Própria zero", "tabela_propria", 0],
  ] as const)("clone mantém representação original do Restrito: %s", async (_nome, tipo, margem) => {
    const { db, input } = await fixture({
      brasindiceRestritoBaseMatMedId: tipo === "tabela_propria" ? 14 : 12,
      brasindiceRestritoBasePreco: tipo, brasindiceRestritoMargemDeflator: margem,
    });
    db.state.bases.forEach((base: any) => { base.ativo = "nao"; });
    const antes = financeiro(structuredClone(db.state.regrasSalvas[0]));
    await salvarRegrasAuditoriaContrato(db, { ...input, observacoesRegra: "Somente metadados" });
    const clone = await clonarRegrasParaNovaVigencia(db, paramsClone);
    expect(clone.regra?.brasindiceRestritoBasePreco).toBe(tipo);
    expect(clone.regra?.brasindiceRestritoMargemDeflator).toBe(margem);
    expect(financeiro(db.state.regrasSalvas[1])).toEqual(antes);
  });

  it("não colapsa null PF herdado com raw margem existente ao salvar ou clonar", async () => {
    const { db, input } = await fixture();
    // Row real legado pode reter margem inoperante junto ao tipo null; não fabricar override.
    db.state.regrasSalvas[0].brasindiceRestritoMargemDeflator = "15.00";
    db.state.bases[1].ativo = "nao";
    const antes = financeiro(structuredClone(db.state.regrasSalvas[0]));
    await salvarRegrasAuditoriaContrato(db, { ...input, brasindiceRestritoMargemDeflator: 15 });
    await clonarRegrasParaNovaVigencia(db, paramsClone);
    expect(financeiro(db.state.regrasSalvas[1])).toEqual(antes);
    expect(db.state.regrasSalvas[1].brasindiceRestritoBasePreco).toBeNull();
    expect(db.state.regrasSalvas[1].brasindiceRestritoMargemDeflator).toBe("15.00");
  });

  it.each(["ausente", "ambigua"])("base %s nunca é legitimada pelo histórico (save e clone)", async (modo) => {
    const { db, input } = await fixture();
    if (modo === "ausente") db.state.bases = db.state.bases.filter((b: any) => b.id !== 12);
    else db.state.bases.push({ ...db.state.bases[1] });
    const antes = structuredClone(db.state.regrasSalvas);
    const mensagem = modo === "ausente" ? /não encontrada/ : /ambígua/;
    await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(mensagem);
    expect(db.state.regrasSalvas).toEqual(antes);
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(mensagem);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it.each(["inativa", "fonte", "tipo"])("novo vínculo não manual/persistido não autoriza base %s", async (modo) => {
    const db = criarDbBasesMock({ bases: bases(), contratos: [{ ...contratoOrigem }, { ...contratoDestino }] });
    if (modo === "inativa") db.state.bases[0].ativo = "nao";
    if (modo === "fonte") db.state.bases[0].fonte = "simpro";
    if (modo === "tipo") db.state.bases[0].basePreco = "pf";
    await expect(salvarRegrasAuditoriaContrato(db, entrada())).rejects.toThrow();
    expect(db.state.regrasSalvas).toEqual([]);
  });

  it.each(["inferido_pdf", "padrao_sistema", null])("origem %s não qualifica save histórico nem clone", async (origem) => {
    const { db, input } = await fixture();
    db.state.regrasSalvas[0].origemConfiguracao = origem;
    db.state.bases[0].ativo = "nao";
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(/inativa/);
    expect(await clonarRegrasParaNovaVigencia(db, paramsClone)).toEqual({ copiadas: false, regra: null });
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it("cliente não pode forjar prova histórica no input público", async () => {
    const db = criarDbBasesMock({ bases: bases(), contratos: [{ ...contratoDestino }] });
    db.state.bases[0].ativo = "nao";
    await expect(salvarRegrasAuditoriaContrato(db, {
      ...entrada(), contratoId: 2531, origemPersistidaClone: { ...entrada(), origemConfiguracao: "manual" },
    } as any)).rejects.toThrow();
    expect(db.state.regrasSalvas).toEqual([]);
    // Até um terceiro argumento em runtime é ignorado pelo wrapper de dois parâmetros.
    await expect((salvarRegrasAuditoriaContrato as any)(db, {
      ...entrada(), contratoId: 2531,
    }, { ...entrada(), id: 1, estabelecimentoId: 1, convenioId: 2, origemConfiguracao: "manual" })).rejects.toThrow(/inativa/);
    expect(db.state.regrasSalvas).toEqual([]);
  });

  it.each(["regra duplicada", "scope hospital", "scope convenio", "id persistido inválido"])(
    "save e clone recusam origem persistida incoerente: %s", async (modo) => {
      const { db, input } = await fixture();
      if (modo === "regra duplicada") db.state.regrasSalvas.push({ ...db.state.regrasSalvas[0], id: 999 });
      if (modo === "scope hospital") db.state.regrasSalvas[0].estabelecimentoId = 9;
      if (modo === "scope convenio") db.state.regrasSalvas[0].convenioId = 9;
      if (modo === "id persistido inválido") db.state.regrasSalvas[0].id = 0;
      db.state.bases[0].ativo = "nao";
      const antes = structuredClone(db.state.regrasSalvas);
      await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(/ambígua|Escopo|Identidade/);
      await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/ambígua|Escopo|Identidade/);
      expect(db.state.regrasSalvas).toEqual(antes);
      expect(db.state.auditorias).toEqual([]);
    },
  );

  it("DAL devolvendo contratoId diferente não constitui prova de origem", async () => {
    let adverso = false;
    const { db, input } = await fixture({}, {
      transformarLeitura: (table, rows) => adverso && table === contratoRegrasAuditoria
        ? rows.map((row) => ({ ...row, contratoId: 999 })) : rows,
    });
    adverso = true;
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(/Escopo/);
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Escopo/);
    expect(db.state.regrasSalvas).toEqual(antes);
  });

  it.each(["scope hospital", "scope convenio", "ambígua"])("destino %s bloqueia clonagem", async (modo) => {
    const { db, input } = await fixture();
    await salvarRegrasAuditoriaContrato(db, { ...input, contratoId: 2531 });
    if (modo === "scope hospital") db.state.regrasSalvas[1].estabelecimentoId = 9;
    if (modo === "scope convenio") db.state.regrasSalvas[1].convenioId = 9;
    if (modo === "ambígua") db.state.regrasSalvas.push({ ...db.state.regrasSalvas[1], id: 999 });
    db.state.bases[0].ativo = "nao";
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Escopo|ambígua/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it.each(["margem", "override Restrito", "prioridade", "não manual"])(
    "destino conflitante (%s) não é sobrescrito ao usar exceção histórica", async (modo) => {
      const { db, input } = await fixture();
      await salvarRegrasAuditoriaContrato(db, { ...input, contratoId: 2531 });
      if (modo === "margem") db.state.regrasSalvas[1].simproMargemDeflator = "-4.00";
      if (modo === "override Restrito") db.state.regrasSalvas[1].brasindiceRestritoBasePreco = "pf";
      if (modo === "prioridade") db.state.regrasSalvas[1].priorizarTabelaFixaSobreCatalogo = "nao";
      if (modo === "não manual") db.state.regrasSalvas[1].origemConfiguracao = "inferido_pdf";
      db.state.bases[0].ativo = "nao";
      const antes = structuredClone(db.state.regrasSalvas);
      await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Destino conflitante/);
      expect(db.state.regrasSalvas).toEqual(antes);
      expect(db.state.auditorias).toEqual([]);
    },
  );

  it("destino manual financeiramente idêntico permite clone histórico idempotente e auditado", async () => {
    const { db, input } = await fixture();
    await salvarRegrasAuditoriaContrato(db, { ...input, contratoId: 2531, observacoesRegra: "Destino anterior" });
    const antes = financeiro(structuredClone(db.state.regrasSalvas[1]));
    db.state.bases.forEach((b: any) => { b.ativo = "nao"; });
    expect((await clonarRegrasParaNovaVigencia(db, paramsClone)).copiadas).toBe(true);
    expect(financeiro(db.state.regrasSalvas[1])).toEqual(antes);
    expect(db.state.regrasSalvas).toHaveLength(2);
    expect(db.state.auditorias).toHaveLength(1);
  });

  it.each([
    ["hospital origem", 0, "estabelecimentoId"], ["hospital destino", 1, "estabelecimentoId"],
    ["convênio origem", 0, "convenioId"], ["convênio destino", 1, "convenioId"],
  ] as const)("contrato em outro %s não recebe exceção histórica", async (_nome, indice, campo) => {
    const { db } = await fixture();
    db.state.contratos[indice][campo] = 9;
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Escopo divergente/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it("permissão gerenciar negada/autor ausente/transação ausente bloqueiam clone antes de mutação", async () => {
    const { db } = await fixture();
    const antes = structuredClone(db.state.regrasSalvas);
    mockRouterState.access.mockRejectedValueOnce(new Error("Sem permissão gerenciar"));
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/permissão/);
    await expect(clonarRegrasParaNovaVigencia(db, { ...paramsClone, atualizadoPorId: null })).rejects.toThrow(/Autor/);
    await expect(clonarRegrasParaNovaVigencia({ ...db, transaction: undefined }, paramsClone)).rejects.toThrow(/Transação/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it.each([NaN, Infinity, -Infinity, 15.001, 15.0000001])("decimal input %s não é arredondado para fingir histórico", async (margem) => {
    const { db, input } = await fixture();
    db.state.bases[0].ativo = "nao";
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, { ...input, brasindiceMargemDeflator: margem })).rejects.toThrow();
    expect(db.state.regrasSalvas).toEqual(antes);
  });

  it.each(["NaN", "Infinity", "15.001", "15.0000001", "", "15abc", null])(
    "decimal persistido %s não é convertido silenciosamente a zero ou arredondado no save/clone", async (margem) => {
      const { db, input } = await fixture();
      db.state.regrasSalvas[0].brasindiceMargemDeflator = margem;
      db.state.bases[0].ativo = "nao";
      const antes = structuredClone(db.state.regrasSalvas);
      await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(/Decimal/);
      await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Decimal/);
      expect(db.state.regrasSalvas).toEqual(antes);
    },
  );

  it("decimal equivalente sem perda aceita paridade numérica, preservando null de Restrito", async () => {
    const { db, input } = await fixture();
    db.state.regrasSalvas[0].brasindiceMargemDeflator = "15.0";
    db.state.bases[0].ativo = "nao";
    await salvarRegrasAuditoriaContrato(db, input);
    expect(db.state.regrasSalvas[0].brasindiceMargemDeflator).toBe("15.00");
    expect(db.state.regrasSalvas[0].brasindiceRestritoMargemDeflator).toBeNull();
  });

  it.each(["scope", "financeiro", "ambíguo"])("readback clone %s falha com rollback e sem auditoria", async (modo) => {
    let adverso = false;
    const { db } = await fixture({}, {
      transformarLeitura: (table, rows) => {
        if (!adverso || table !== contratoRegrasAuditoria || rows[0]?.contratoId !== 2531) return rows;
        if (modo === "ambíguo") return [rows[0], { ...rows[0], id: 999 }];
        return rows.map((row) => ({ ...row, ...(modo === "scope"
          ? { estabelecimentoId: 9 } : { brasindiceMargemDeflator: "16.00" }) }));
      },
    });
    db.state.bases[0].ativo = "nao";
    const antes = structuredClone(db.state.regrasSalvas);
    adverso = true;
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow(/Readback|Escopo/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it("insert sem affectedRows confirmado falha clone com rollback", async () => {
    const { db } = await fixture();
    db.state.bases[0].ativo = "nao";
    const insertReal = db.insert;
    db.insert = (table: any) => table === contratoRegrasAuditoria
      ? { values: async () => [{ affectedRows: 0 }] } : insertReal(table);
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, paramsClone)).rejects.toThrow();
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });
});

describe("PR253 — gates DAL complementares da prova histórica", () => {
  function config() {
    const { estabelecimentoId, convenioId, tipoTabelaMatMed, origemConfiguracao, salvaNoBanco, ...input } =
      construirRegraPadrao({ contratoId: 2540, estabelecimentoId: 1, convenioId: 2 });
    return { ...input, brasindiceBaseMatMedId: 1, brasindiceMargemDeflator: 15 };
  }
  async function fixture(init: Parameters<typeof criarDbBasesMock>[0] = {}) {
    const db = criarDbBasesMock({
      bases: [{ id: 1, nome: "PF", fonte: "brasindice", basePreco: "pf", percentualPadrao: "80.00" }],
      contratos: [{ id: 2540, estabelecimentoId: 1, convenioId: 2 }, { id: 2541, estabelecimentoId: 1, convenioId: 2 }],
      ...init,
    });
    await salvarRegrasAuditoriaContrato(db, config());
    db.state.bases[0].ativo = "nao";
    return db;
  }
  const cloneParams = { contratoOrigemId: 2540, contratoDestinoId: 2541, estabelecimentoId: 1, convenioId: 2, atualizadoPorId: 1 };

  it("contrato duplicado não pode ser ocultado por limit(1), no save ou clone", async () => {
    const db = await fixture();
    db.state.contratos.push({ ...db.state.contratos[0] });
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, config())).rejects.toThrow(/ambíguo/);
    await expect(clonarRegrasParaNovaVigencia(db, cloneParams)).rejects.toThrow(/ambíguo/);
    expect(db.state.regrasSalvas).toEqual(antes);
  });

  it("modo de convênio ambíguo bloqueia clone antes de escrever", async () => {
    const db = await fixture();
    db.state.convenios.push({ ...db.state.convenios[0] });
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, cloneParams)).rejects.toThrow(/Modo MatMed/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it("origem ausente não é inferida de PDF, IA ou fallback para clonar", async () => {
    const db = await fixture();
    db.state.regrasSalvas = [];
    expect(await clonarRegrasParaNovaVigencia(db, cloneParams)).toEqual({ copiadas: false, regra: null });
    expect(db.state.regrasSalvas).toEqual([]);
    expect(db.state.auditorias).toEqual([]);
  });

  it.each([
    ["contrato origem", contratosConvenios, 2540, "Bloqueio contratual obrigatório indisponível para clonagem", 0],
    ["contrato destino", contratosConvenios, 2541, "Bloqueio contratual obrigatório indisponível para clonagem", 1],
    ["regra origem", contratoRegrasAuditoria, 2540, "Bloqueio de origem obrigatório indisponível para clonagem", 2],
    ["regra destino", contratoRegrasAuditoria, 2541, "Bloqueio de destino obrigatório indisponível para clonagem", 3],
  ] as const)("%s sem suporte for(update) chega ao próprio guard, sem mutação ou auditoria", async (_nome, tabelaAlvo, id, mensagem, anteriores) => {
    let adverso = false;
    let retiradas = 0;
    const dialect = new MySqlDialect();
    const predicadoAlvo = dialect.sqlToQuery(tabelaAlvo === contratosConvenios
      ? eq(contratosConvenios.id, id) : eq(contratoRegrasAuditoria.contratoId, id));
    const db = await fixture({
      semBloqueio: (table, cond) => {
        if (!adverso || table !== tabelaAlvo || !cond) return false;
        const query = dialect.sqlToQuery(cond);
        const retirar = query.sql === predicadoAlvo.sql && query.params.length === 1 && query.params[0] === id;
        if (retirar) retiradas++;
        return retirar;
      },
    });
    const antes = structuredClone(db.state);
    const insert = vi.spyOn(db, "insert");
    const update = vi.spyOn(db, "update");
    adverso = true;
    await expect(clonarRegrasParaNovaVigencia(db, cloneParams)).rejects.toThrow(mensagem);
    expect(retiradas).toBe(1);
    verificarBloqueiosClone(db, cloneParams.contratoOrigemId, cloneParams.contratoDestinoId, anteriores);
    expect(db.state).toEqual(antes);
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(db.state.auditorias).toEqual([]);
  });

  it.each([false, true])("clone positivo solicita for(update) com tabela/predicado corretos (destino persistido=%s)", async (destinoPersistido) => {
    const db = await fixture();
    if (destinoPersistido) {
      await clonarRegrasParaNovaVigencia(db, cloneParams);
      db.bloqueios.length = 0;
      db.state.auditorias = [];
    }
    expect((await clonarRegrasParaNovaVigencia(db, cloneParams)).copiadas).toBe(true);
    verificarBloqueiosClone(db, cloneParams.contratoOrigemId, cloneParams.contratoDestinoId);
    expect(db.state.regrasSalvas).toHaveLength(2);
    expect(db.state.auditorias).toHaveLength(1);
  });

  it("update noop affectedRows=0 exige readback e mantém preço exato", async () => {
    const db = await fixture();
    db.update = () => ({ set: () => ({ where: async () => [{ affectedRows: 0 }] }) });
    const antes = structuredClone(db.state.regrasSalvas);
    await salvarRegrasAuditoriaContrato(db, config());
    expect(db.state.regrasSalvas).toEqual(antes);
    await expect(salvarRegrasAuditoriaContrato(db, {
      ...config(), observacoesRegra: "Update não aconteceu",
    })).rejects.toThrow(/Readback/);
    expect(db.state.regrasSalvas).toEqual(antes);
  });

  it("update affectedRows >1 não é confirmado mesmo em destino historicamente idêntico", async () => {
    const db = await fixture();
    await clonarRegrasParaNovaVigencia(db, cloneParams);
    db.state.auditorias = [];
    db.update = () => ({ set: () => ({ where: async () => [{ affectedRows: 2 }] }) });
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, cloneParams)).rejects.toThrow(/Persistência/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });

  it("auditoria clone sem affectedRows=1 reverte clone na mesma TX", async () => {
    const db = await fixture();
    const insertReal = db.insert;
    db.insert = (table: any) => table === auditLog
      ? { values: async () => [{ affectedRows: 0 }] } : insertReal(table);
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(clonarRegrasParaNovaVigencia(db, cloneParams)).rejects.toThrow(/Escrita não confirmada/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });
});

describe("PR253 — cadastro inválido não é histórico autorizado", () => {
  it.each([
    ["ativo", null], ["ativo", "desconhecido"], ["fonte", "desconhecida"], ["basePreco", "desconhecido"],
  ])("recusa %s=%s mesmo com fingerprint da regra integralmente igual", async (campo, valor) => {
    const db = criarDbBasesMock({
      bases: [{ id: 1, nome: "PF", fonte: "brasindice", basePreco: "pf" }],
      contratos: [{ id: 2550, estabelecimentoId: 1, convenioId: 2 }, { id: 2551, estabelecimentoId: 1, convenioId: 2 }],
    });
    const { estabelecimentoId, convenioId, tipoTabelaMatMed, origemConfiguracao, salvaNoBanco, ...config } =
      construirRegraPadrao({ contratoId: 2550, estabelecimentoId: 1, convenioId: 2 });
    const input = { ...config, brasindiceBaseMatMedId: 1 };
    await salvarRegrasAuditoriaContrato(db, input);
    db.state.bases[0][campo] = valor;
    const antes = structuredClone(db.state.regrasSalvas);
    await expect(salvarRegrasAuditoriaContrato(db, input)).rejects.toThrow(/cadastral MAT\/MED não confirmado/);
    await expect(clonarRegrasParaNovaVigencia(db, {
      contratoOrigemId: 2550, contratoDestinoId: 2551, estabelecimentoId: 1, convenioId: 2, atualizadoPorId: 1,
    })).rejects.toThrow(/cadastral MAT\/MED não confirmado/);
    expect(db.state.regrasSalvas).toEqual(antes);
    expect(db.state.auditorias).toEqual([]);
  });
});

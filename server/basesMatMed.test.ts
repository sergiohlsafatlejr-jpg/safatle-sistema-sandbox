import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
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

  const makeChain = (table: any, cond?: any) => {
    const resolveRows = () => evalWhere(getRows(table), cond);
    const chain: any = {
      where: (w: any) => makeChain(table, w),
      orderBy: () => chain,
      limit: (n: number) => {
        const limitedChain: any = {
          for: async () => resolveRows().slice(0, n),
          then: (res: any, rej: any) => Promise.resolve(resolveRows().slice(0, n)).then(res, rej),
        };
        return limitedChain;
      },
      for: async () => resolveRows(),
      then: (res: any, rej: any) => Promise.resolve(resolveRows()).then(res, rej),
    };
    return chain;
  };

  const db: any = {
    state,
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
    transaction: async (fn: any) => fn(db),
  };

  return db;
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

    // Obs 1: Permite preservar vínculo histórico inativo já salvo (simproBaseMatMedId=4)
    const preservado = await salvarRegrasAuditoriaContrato(db, basePayload);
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

  it("não reprecifica regra persistida quando preset passa a divergir; save falha antes de escrever", async () => {
    const db = criarDbBasesMock({
      bases: [{ id: 1, nome: "PF", fonte: "brasindice", basePreco: "pf", percentualPadrao: "80.00" }],
      contratos: [{ id: 90, estabelecimentoId: 1, convenioId: 2 }],
    });
    const entrada = { ...payloadP2(), brasindiceBaseMatMedId: 1, brasindiceBasePreco: null };
    await salvarRegrasAuditoriaContrato(db, entrada);
    const antes = structuredClone(db.state.regrasSalvas);
    db.state.bases[0].basePreco = "pmc";
    await expect(salvarRegrasAuditoriaContrato(db, entrada)).rejects.toThrow(/diverge da Base/);
    expect(db.state.regrasSalvas).toEqual(antes);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  catalogoBrasindiceSimpro,
  contratoRegrasAuditoria,
  contratosConvenios,
  convenios,
  estabelecimentos,
} from "../drizzle/schema";
import type { PrecoAplicavel } from "./contratosPrecoAplicavel";

const { acessoMock } = vi.hoisted(() => ({ acessoMock: vi.fn() }));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirAcessoEstabelecimento: acessoMock,
}));
vi.mock("./services/comparadorPadroes", async (original) => ({
  ...(await original<typeof import("./services/comparadorPadroes")>()),
  compararItensComPadroes: vi.fn(async () => ({
    statusGeral: "conforme",
    divergencias: [],
    scoreRisco: { score: 0 },
  })),
}));

import { validarGuiaAmbulatorial } from "./services/esteiraAmbulatorialService";
import {
  aplicarSugestaoContratualDemonstrativo,
  enriquecerGlosaContratualDemonstrativo,
} from "./glosaContratualDemonstrativo";

const dialect = new MySqlDialect();

function criarDbConsumidoresMock(params: {
  estabelecimentoId: number;
  uf?: string;
  convenioId: number;
  tipoTabelaMatMed: "tabela_propria" | "brasindice_simpro" | "somente_brasindice" | "somente_simpro" | "hibrida";
  contratoId: number;
  regraRow: Record<string, any>;
  catalogo: any[];
  precosPortal: PrecoAplicavel[];
  itensDemonstrativo?: any[];
}) {
  const state = {
    estabelecimentos: [{ id: params.estabelecimentoId, uf: params.uf ?? "GO" }],
    convenios: [
      {
        id: params.convenioId,
        estabelecimentoId: params.estabelecimentoId,
        nome: "CONV_TESTE",
        tipoTabelaMatMed: params.tipoTabelaMatMed,
      },
    ],
    contratos: [
      {
        id: params.contratoId,
        estabelecimentoId: params.estabelecimentoId,
        convenioId: params.convenioId,
        dataInicio: new Date("2026-01-01T00:00:00Z"),
        dataFim: new Date("2026-12-31T00:00:00Z"),
        status: "ativo",
      },
    ],
    regras: [
      {
        id: 1,
        contratoId: params.contratoId,
        estabelecimentoId: params.estabelecimentoId,
        convenioId: params.convenioId,
        matMedBasePreco: "pf",
        brasindiceBaseMatMedId: null,
        brasindiceBasePreco: "pf",
        brasindiceMargemDeflator: "0.00",
        brasindiceRestritoBaseMatMedId: null,
        brasindiceRestritoBasePreco: null,
        brasindiceRestritoMargemDeflator: null,
        simproBaseMatMedId: null,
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
        ...params.regraRow,
      },
    ],
    catalogo: params.catalogo,
    precosPortal: params.precosPortal,
    itensDemonstrativo: params.itensDemonstrativo ?? [],
    updatesDemonstrativo: [] as Array<{ id: number; valor: string; texto: string }>,
  };

  const evalWhere = (rows: any[], cond: any): any[] => {
    if (!cond) return rows;
    const { sql, params: sqlParams } = dialect.sqlToQuery(cond);
    if (/\bor\b/i.test(sql)) return rows;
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
        const expected = sqlParams[idx++];
        predicates.push((row) => readCol(row, col) === expected);
      } else {
        const count = (rhs.match(/\?/g) ?? []).length;
        const expectedList = sqlParams.slice(idx, idx + count);
        idx += count;
        predicates.push((row) => expectedList.includes(readCol(row, col)));
      }
    }
    if (predicates.length === 0) return rows;
    return rows.filter((row) => predicates.every((fn) => fn(row)));
  };

  const getRows = (table: any): any[] => {
    if (table === estabelecimentos) return state.estabelecimentos;
    if (table === convenios) return state.convenios;
    if (table === contratosConvenios) return state.contratos;
    if (table === contratoRegrasAuditoria) return state.regras;
    if (table === catalogoBrasindiceSimpro) return state.catalogo;
    return [];
  };

  const makeChain = (table: any, cond?: any) => {
    const resolveRows = () => evalWhere(getRows(table), cond);
    const chain: any = {
      where: (w: any) => makeChain(table, w),
      orderBy: () => chain,
      limit: (n: number) => ({
        for: async () => resolveRows().slice(0, n),
        then: (res: any, rej: any) => Promise.resolve(resolveRows().slice(0, n)).then(res, rej),
      }),
      for: async () => resolveRows(),
      then: (res: any, rej: any) => Promise.resolve(resolveRows()).then(res, rej),
    };
    return chain;
  };

  const pending: Array<{ id: number; valor: string; texto: string }> = [];

  const execute = vi.fn(async (q: any) => {
    const { sql, params: sqlParams } = dialect.sqlToQuery(q);
    if (/SELECT d\.id/.test(sql)) {
      return [state.itensDemonstrativo];
    }
    if (/FROM contratos_convenios/.test(sql)) {
      const unionBranches = sql.split(/UNION ALL/i);
      if (unionBranches.length > 1 || /contextoLeituraContratual/.test(sql)) {
        const out: any[] = [];
        let paramOffset = 0;
        for (const branch of unionBranches) {
          const count = (branch.match(/\?/g) ?? []).length;
          const ctx = /contextoLeituraContratual/.test(branch) ? Number(sqlParams[paramOffset]) : undefined;
          paramOffset += count;
          for (const c of state.contratos) {
            out.push({
              ...(ctx !== undefined ? { contextoLeituraContratual: ctx } : {}),
              id: c.id,
              dataInicio: "2026-01-01",
              dataFim: "2026-12-31",
              status: c.status,
            });
          }
        }
        return [out];
      }
      return [
        state.contratos.map((c) => ({
          id: c.id,
          dataInicio: "2026-01-01",
          dataFim: "2026-12-31",
          status: c.status,
        })),
      ];
    }
    if (/FROM tabelasPreco/.test(sql)) {
      const unionBranches = sql.split(/UNION ALL/i);
      if (unionBranches.length > 1 || /contextoLeituraContratual/.test(sql)) {
        const out: any[] = [];
        let paramOffset = 0;
        for (const branch of unionBranches) {
          const count = (branch.match(/\?/g) ?? []).length;
          const branchParams = sqlParams.slice(paramOffset, paramOffset + count);
          paramOffset += count;
          // params: [ctx, convenioId, estabId, codigo, codigo, data]
          const ctx = Number(branchParams[0]);
          const codigo = String(branchParams[3]);
          for (const p of state.precosPortal) {
            if (p.codigo === codigo || p.codigoAlternativo === codigo) {
              out.push({ contextoLeituraContratual: ctx, ...p });
            }
          }
        }
        return [out];
      }
      const codigo = String(sqlParams[2]);
      return [state.precosPortal.filter((p) => p.codigo === codigo || p.codigoAlternativo === codigo)];
    }
    if (/FROM contrato_regras_auditoria/.test(sql) && /FOR UPDATE/.test(sql)) {
      return [state.regras.map((r) => ({ id: r.id }))];
    }
    if (/FROM catalogo_brasindice_simpro/.test(sql) && /FOR UPDATE/.test(sql)) {
      return [state.catalogo.map((c) => ({ id: c.id }))];
    }
    if (/UPDATE demonstrativo/.test(sql)) {
      const rec = {
        texto: String(sqlParams[0]),
        valor: String(sqlParams[1]),
        id: Number(sqlParams[2]),
      };
      pending.push(rec);
      return [{ affectedRows: 1 }];
    }
    if (/SELECT valor_recurso/.test(sql)) {
      const last = pending.at(-1)!;
      return [
        [
          {
            valorRecurso: last.valor,
            justificativa: last.texto,
            recursoStatus: "recurso_criado",
            recursoId: null,
            glosaAceita: 0,
            classificacaoGlosa: "pendente",
          },
        ],
      ];
    }
    throw new Error(`Unexpected SQL in consumer mock: ${sql}`);
  });

  const db: any = {
    state,
    select: () => ({ from: (table: any) => makeChain(table) }),
    execute,
    transaction: async (fn: any) => {
      const res = await fn(db);
      state.updatesDemonstrativo.push(...pending.splice(0, pending.length));
      return res;
    },
  };
  return db;
}

function mapaPrecos(precos: PrecoAplicavel[]) {
  const m = new Map<string, PrecoAplicavel[]>();
  for (const p of precos) {
    const arr = m.get(p.codigo) ?? [];
    arr.push(p);
    m.set(p.codigo, arr);
  }
  return m;
}

function guiaBase(procedimentos: any[]) {
  return {
    numeroGuia: "G-248-01",
    nomePaciente: "Paciente Teste Sintetico",
    carteiraBeneficiario: "123456789",
    senhaAutorizacao: "SENHA123",
    numeroGuiaOperadora: "OP123",
    procedimentos,
    itensPadronizados: [],
  };
}

function itemDemo(over: Record<string, any>) {
  return {
    id: 1,
    convenioId: 2,
    convenioCanonicoId: 2,
    convenioEstabelecimentoId: 1,
    codigo: "X",
    descricao: "Item Sintetico",
    dataExecucao: "2026-05-10",
    qtde: "1.000",
    valorPago: "0.00",
    valorGlosa: "500.00",
    glosaAceita: 0,
    classificacaoGlosa: "pendente",
    recursoStatus: "sem_recurso",
    recursoId: null,
    justificativa: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  acessoMock.mockResolvedValue(undefined);
});

describe("PROD-248-01 — Decisão canônica MAT/MED nos consumidores reais (Esteira + Demonstrativo lote/individual)", () => {
  it("brasindice_simpro com Simpro=Tabela Própria e Brasíndice=PF+30%: Esteira e Demonstrativo (lote e individual) aceitam Simpro própria e Brasíndice catálogo", async () => {
    const precosPortal: PrecoAplicavel[] = [
      {
        id: 10,
        convenioId: 2,
        estabelecimentoId: 1,
        codigo: "MAT_PROP",
        nome: "Cateter Acordado",
        tipo: "mat_med",
        valor: "45.00",
        vigenciaInicio: new Date("2026-01-01Z"),
        ativo: "sim",
        porte: null,
      },
    ];
    const catalogo = [
      {
        id: 101,
        estabelecimentoId: null,
        fonte: "brasindice",
        uf: "GO",
        aliquotaIcms: "19.00",
        tipoItem: "medicamento",
        edicao: "1102",
        codigo: "MED_PF30",
        codigoTuss: "MED_PF30",
        codigoTissTabela: "20",
        descricao: "Dipirona 500mg",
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
    ];
    const itensDemo = [
      itemDemo({ id: 1, codigo: "MAT_PROP", codigoTabela: "18", tipo: "material", valorPago: "30.00", valorGlosa: "15.00" }),
      itemDemo({ id: 2, codigo: "MED_PF30", codigoTabela: "20", tipo: "medicamento", valorPago: "100.00", valorGlosa: "30.00" }),
    ];

    const db = criarDbConsumidoresMock({
      estabelecimentoId: 1,
      convenioId: 2,
      contratoId: 10,
      tipoTabelaMatMed: "brasindice_simpro",
      regraRow: {
        matMedBasePreco: "pf",
        brasindiceBasePreco: "pf",
        brasindiceMargemDeflator: "30.00",
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: "0.00",
      },
      catalogo,
      precosPortal,
      itensDemonstrativo: itensDemo,
    });

    // 1) Esteira Ambulatorial real
    const resEsteira = await validarGuiaAmbulatorial(
      db,
      {
        hospitalEstabId: 1,
        convenioId: 2,
        convenioNome: "CONV_TESTE",
        exigirSenhaSadt: false,
        regraAuditoria: null,
        mapaPrecosPorCodigo: mapaPrecos(precosPortal),
        regrasAtivas: [],
      },
      guiaBase([
        { codigo: "MAT_PROP", descricao: "Cateter Acordado", quantidade: 1, valorUnitario: 45, valorTotal: 45, dataExecucao: "2026-05-10", codigoTabela: "18", tipoDespesa: "material" },
        { codigo: "MED_PF30", descricao: "Dipirona 500mg", quantidade: 1, valorUnitario: 130, valorTotal: 130, dataExecucao: "2026-05-10", codigoTabela: "20", tipoDespesa: "medicamento" },
      ]),
    );
    expect(resEsteira.erros.filter((e) => e.camada === "TABELA_PRECO")).toHaveLength(0);

    // 2) Demonstrativo em lote (compararItensEmLote)
    const lote = await enriquecerGlosaContratualDemonstrativo(db, 1, itensDemo);
    expect(lote[0]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 45,
      valorRecursoSugeridoContrato: 15,
    });
    expect(lote[1]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 130,
      valorRecursoSugeridoContrato: 30,
    });

    // 3) Demonstrativo individual com lock (compararItens bloquear=true)
    const ind = await aplicarSugestaoContratualDemonstrativo(db, {
      estabelecimentoId: 1,
      userId: 99,
      recebimentoIds: [1, 2],
    });
    expect(ind.aplicados).toBe(2);
    expect(db.state.updatesDemonstrativo).toEqual([
      expect.objectContaining({ id: 1, valor: "15.00" }),
      expect.objectContaining({ id: 2, valor: "30.00" }),
    ]);
  });

  it("brasindice_simpro com Brasíndice=PMC e Restrito=Tabela Própria: item Restrito vai para Tabela Própria, mas item comum ausente do catálogo FALHA sem fallback (Obs 3)", async () => {
    const precosPortal: PrecoAplicavel[] = [
      {
        id: 20,
        convenioId: 2,
        estabelecimentoId: 1,
        codigo: "MED_RESTRITO",
        nome: "Fentanil Tabela Própria",
        tipo: "mat_med",
        valor: "88.00",
        vigenciaInicio: new Date("2026-01-01Z"),
        ativo: "sim",
        porte: null,
      },
      {
        id: 21,
        convenioId: 2,
        estabelecimentoId: 1,
        codigo: "MED_COMUM_SEM_CAT",
        nome: "Comum na Tabela Própria (NÃO deve liberar fallback)",
        tipo: "mat_med",
        valor: "60.00",
        vigenciaInicio: new Date("2026-01-01Z"),
        ativo: "sim",
        porte: null,
      },
    ];
    const catalogo = [
      {
        id: 201,
        estabelecimentoId: null,
        fonte: "brasindice",
        uf: "GO",
        aliquotaIcms: "19.00",
        tipoItem: "medicamento",
        edicao: "1102",
        codigo: "MED_RESTRITO",
        codigoTuss: "MED_RESTRITO",
        codigoTissTabela: "20",
        descricao: "Fentanil Inj",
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
    ];

    const itensDemo = [
      itemDemo({ id: 10, codigo: "MED_RESTRITO", codigoTabela: "20", tipo: "medicamento", valorPago: "50.00", valorGlosa: "38.00" }),
      itemDemo({ id: 11, codigo: "MED_COMUM_SEM_CAT", codigoTabela: "20", tipo: "medicamento", valorPago: "40.00", valorGlosa: "20.00" }),
    ];

    const db = criarDbConsumidoresMock({
      estabelecimentoId: 1,
      convenioId: 2,
      contratoId: 11,
      tipoTabelaMatMed: "brasindice_simpro",
      regraRow: {
        matMedBasePreco: "pmc",
        brasindiceBasePreco: "pmc",
        brasindiceMargemDeflator: "0.00",
        brasindiceRestritoBasePreco: "tabela_propria",
        brasindiceRestritoMargemDeflator: "0.00",
        simproBasePreco: "pf",
        simproMargemDeflator: "0.00",
      },
      catalogo,
      precosPortal,
      itensDemonstrativo: itensDemo,
    });

    const ctxEsteira = {
      hospitalEstabId: 1,
      convenioId: 2,
      convenioNome: "CONV_TESTE",
      exigirSenhaSadt: false,
      regraAuditoria: null,
      mapaPrecosPorCodigo: mapaPrecos(precosPortal),
      regrasAtivas: [],
    };

    // 1A) Esteira: item Restrito resolve pela Tabela Própria (88.00) sem erro
    const resRestrito = await validarGuiaAmbulatorial(
      db,
      ctxEsteira,
      guiaBase([
        { codigo: "MED_RESTRITO", descricao: "Fentanil Inj", quantidade: 1, valorUnitario: 88, valorTotal: 88, dataExecucao: "2026-05-10", codigoTabela: "20", tipoDespesa: "medicamento" },
      ]),
    );
    expect(resRestrito.erros.filter((e) => e.camada === "TABELA_PRECO")).toHaveLength(0);

    // 1B) NEGATIVA OBRIGATÓRIA (Obs 3): item comum ausente do catálogo DEVE falhar na Esteira (sem fallback para tabelasPreco!)
    await expect(
      validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          { codigo: "MED_COMUM_SEM_CAT", descricao: "Comum Ausente", quantidade: 1, valorUnitario: 60, valorTotal: 60, dataExecucao: "2026-05-10", codigoTabela: "20", tipoDespesa: "medicamento" },
        ]),
      ),
    ).rejects.toThrow(/Não foi possível concluir a validação ambulatorial/);

    // 2) Demonstrativo em lote: Restrito -> 88.00 (glosa_indevida), Comum ausente -> auditoria_indisponivel
    const lote = await enriquecerGlosaContratualDemonstrativo(db, 1, itensDemo);
    expect(lote[0]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 88,
      valorRecursoSugeridoContrato: 38,
    });
    expect(lote[1]).toMatchObject({
      statusAuditoriaContrato: "indisponivel",
      classificacaoContrato: "auditoria_indisponivel",
    });

    // 3) Demonstrativo individual com lock: aplica apenas no Restrito e ignora comum indisponível
    const ind = await aplicarSugestaoContratualDemonstrativo(db, {
      estabelecimentoId: 1,
      userId: 99,
      recebimentoIds: [10, 11],
    });
    expect(ind.aplicados).toBe(1);
    expect(db.state.updatesDemonstrativo).toEqual([
      expect.objectContaining({ id: 10, valor: "38.00" }),
    ]);
  });

  it("hibrida com priorizarTabelaFixaSobreCatalogo='nao' e Simpro=Tabela Própria: paridade entre Esteira e Demonstrativo (lote e individual)", async () => {
    const precosPortal: PrecoAplicavel[] = [
      {
        id: 30,
        convenioId: 2,
        estabelecimentoId: 1,
        codigo: "MAT_HIB",
        nome: "Prótese Tabela Própria",
        tipo: "mat_med",
        valor: "85.00",
        vigenciaInicio: new Date("2026-01-01Z"),
        ativo: "sim",
        porte: null,
      },
    ];
    const catalogo = [
      {
        id: 301,
        estabelecimentoId: null,
        fonte: "simpro",
        uf: "BR",
        tipoItem: "material",
        edicao: "2026-10-30",
        codigo: "MAT_HIB",
        codigoTuss: "MAT_HIB",
        codigoTissTabela: "18",
        descricao: "Prótese Simpro Catálogo",
        fatorFracionamento: "1.000000",
        valorPf: "50.0000",
        valorUnitarioPf: "50.0000",
        restritoHospitalar: "nao",
        vigenciaInicio: new Date("2026-01-01"),
        vigenciaFim: null,
        ativo: "sim",
      },
    ];
    const itensDemo = [
      itemDemo({ id: 20, codigo: "MAT_HIB", codigoTabela: "18", tipo: "material", valorPago: "50.00", valorGlosa: "35.00" }),
    ];

    const db = criarDbConsumidoresMock({
      estabelecimentoId: 1,
      convenioId: 2,
      contratoId: 12,
      tipoTabelaMatMed: "hibrida",
      regraRow: {
        matMedBasePreco: "pf",
        brasindiceBasePreco: "pf",
        brasindiceMargemDeflator: "30.00",
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: "0.00",
        priorizarTabelaFixaSobreCatalogo: "nao",
      },
      catalogo,
      precosPortal,
      itensDemonstrativo: itensDemo,
    });

    // Esteira: cobrando 85.00 (Tabela Própria) é 100% conforme (não cai no Simpro 50.00!)
    const resEsteira = await validarGuiaAmbulatorial(
      db,
      {
        hospitalEstabId: 1,
        convenioId: 2,
        convenioNome: "CONV_TESTE",
        exigirSenhaSadt: false,
        regraAuditoria: null,
        mapaPrecosPorCodigo: mapaPrecos(precosPortal),
        regrasAtivas: [],
      },
      guiaBase([
        { codigo: "MAT_HIB", descricao: "Prótese Tabela Própria", quantidade: 1, valorUnitario: 85, valorTotal: 85, dataExecucao: "2026-05-10", codigoTabela: "18", tipoDespesa: "material" },
      ]),
    );
    expect(resEsteira.erros.filter((e) => e.camada === "TABELA_PRECO")).toHaveLength(0);

    // Demonstrativo em lote: escolhe Tabela Própria (85.00), não Simpro (50.00)
    const lote = await enriquecerGlosaContratualDemonstrativo(db, 1, itensDemo);
    expect(lote[0]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 85,
      valorRecursoSugeridoContrato: 35,
    });

    // Demonstrativo individual: idem (85.00 -> recurso 35.00)
    const ind = await aplicarSugestaoContratualDemonstrativo(db, {
      estabelecimentoId: 1,
      userId: 99,
      recebimentoIds: [20],
    });
    expect(ind.aplicados).toBe(1);
    expect(db.state.updatesDemonstrativo).toEqual([
      expect.objectContaining({ id: 20, valor: "35.00" }),
    ]);
  });

  it("códigos coincidentes (999888) em Brasíndice, Simpro e Tabela Própria: sem contaminação cruzada na Esteira e no Demonstrativo (lote/individual)", async () => {
    const precosPortal: PrecoAplicavel[] = [
      {
        id: 40,
        convenioId: 2,
        estabelecimentoId: 1,
        codigo: "999888",
        nome: "Material Coincidente Acordado",
        tipo: "mat_med",
        valor: "42.00",
        vigenciaInicio: new Date("2026-01-01Z"),
        ativo: "sim",
        porte: null,
      },
    ];
    const catalogo = [
      {
        id: 401,
        estabelecimentoId: null,
        fonte: "brasindice",
        uf: "GO",
        aliquotaIcms: "19.00",
        tipoItem: "medicamento",
        edicao: "1102",
        codigo: "999888",
        codigoTuss: "999888",
        codigoTissTabela: "20",
        descricao: "Med Coincidente Brasíndice",
        fatorFracionamento: "1.000000",
        valorPf: "100.0000",
        valorUnitarioPf: "100.0000",
        restritoHospitalar: "nao",
        vigenciaInicio: new Date("2026-01-01"),
        vigenciaFim: null,
        ativo: "sim",
      },
      {
        id: 402,
        estabelecimentoId: null,
        fonte: "simpro",
        uf: "BR",
        tipoItem: "material",
        edicao: "2026-10-30",
        codigo: "999888",
        codigoTuss: "999888",
        codigoTissTabela: "18",
        descricao: "Mat Coincidente Simpro",
        fatorFracionamento: "1.000000",
        valorPf: "90.0000",
        valorUnitarioPf: "90.0000",
        restritoHospitalar: "nao",
        vigenciaInicio: new Date("2026-01-01"),
        vigenciaFim: null,
        ativo: "sim",
      },
    ];
    const itensDemo = [
      itemDemo({ id: 31, codigo: "999888", codigoTabela: "18", tipo: "material", valorPago: "30.00", valorGlosa: "12.00" }),
      itemDemo({ id: 32, codigo: "999888", codigoTabela: "20", tipo: "medicamento", valorPago: "100.00", valorGlosa: "30.00" }),
    ];

    const db = criarDbConsumidoresMock({
      estabelecimentoId: 1,
      convenioId: 2,
      contratoId: 13,
      tipoTabelaMatMed: "brasindice_simpro",
      regraRow: {
        matMedBasePreco: "pf",
        brasindiceBasePreco: "pf",
        brasindiceMargemDeflator: "30.00",
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: "0.00",
      },
      catalogo,
      precosPortal,
      itensDemonstrativo: itensDemo,
    });

    // Esteira: material 999888 -> 42.00 (Tabela Própria) e medicamento 999888 -> 130.00 (Brasíndice PF+30%)
    const resEsteira = await validarGuiaAmbulatorial(
      db,
      {
        hospitalEstabId: 1,
        convenioId: 2,
        convenioNome: "CONV_TESTE",
        exigirSenhaSadt: false,
        regraAuditoria: null,
        mapaPrecosPorCodigo: mapaPrecos(precosPortal),
        regrasAtivas: [],
      },
      guiaBase([
        { codigo: "999888", descricao: "Mat Coincidente", quantidade: 1, valorUnitario: 42, valorTotal: 42, dataExecucao: "2026-05-10", codigoTabela: "18", tipoDespesa: "material" },
        { codigo: "999888", descricao: "Med Coincidente", quantidade: 1, valorUnitario: 130, valorTotal: 130, dataExecucao: "2026-05-10", codigoTabela: "20", tipoDespesa: "medicamento" },
      ]),
    );
    expect(resEsteira.erros.filter((e) => e.camada === "TABELA_PRECO")).toHaveLength(0);

    // Demonstrativo em lote
    const lote = await enriquecerGlosaContratualDemonstrativo(db, 1, itensDemo);
    expect(lote[0]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 42,
      valorRecursoSugeridoContrato: 12,
    });
    expect(lote[1]).toMatchObject({
      classificacaoContrato: "glosa_indevida",
      valorContratadoTotal: 130,
      valorRecursoSugeridoContrato: 30,
    });

    // Demonstrativo individual com lock
    const ind = await aplicarSugestaoContratualDemonstrativo(db, {
      estabelecimentoId: 1,
      userId: 99,
      recebimentoIds: [31, 32],
    });
    expect(ind.aplicados).toBe(2);
    expect(db.state.updatesDemonstrativo).toEqual([
      expect.objectContaining({ id: 31, valor: "12.00" }),
      expect.objectContaining({ id: 32, valor: "30.00" }),
    ]);
  });

  it.each(["somente_brasindice", "somente_simpro"] as const)(
    "PROD-248-07 (%s): validarGuiaAmbulatorial preserva Tabela Própria para procedimentos/consultas (divergência 100 vs 150) e aplica acréscimo legítimo de urgência sem consultar catálogo",
    async (modo) => {
      const precosPortal: PrecoAplicavel[] = [
        {
          id: 501,
          convenioId: 2,
          estabelecimentoId: 1,
          codigo: "10101012",
          nome: "Consulta em Pronto-Socorro",
          tipo: "procedimentos",
          valor: "100.00",
          vigenciaInicio: new Date("2026-01-01Z"),
          ativo: "sim",
          porte: null,
        },
        {
          id: 502,
          convenioId: 2,
          estabelecimentoId: 1,
          codigo: "MED_AUSENTE_CAT",
          nome: "Medicamento Sem Catálogo (NÃO pode fazer fallback)",
          tipo: "mat_med",
          valor: "60.00",
          vigenciaInicio: new Date("2026-01-01Z"),
          ativo: "sim",
          porte: null,
        },
      ];
      const catalogo = [
        {
          id: 601,
          estabelecimentoId: null,
          fonte: modo === "somente_brasindice" ? "brasindice" : "simpro",
          uf: modo === "somente_brasindice" ? "GO" : "BR",
          aliquotaIcms: modo === "somente_brasindice" ? "19.00" : null,
          tipoItem: modo === "somente_brasindice" ? "medicamento" : "material",
          edicao: "2026-05",
          codigo: "MATMED_OK",
          codigoTuss: "MATMED_OK",
          codigoTissTabela: modo === "somente_brasindice" ? "20" : "18",
          descricao: "Item Catálogo Oficial",
          fatorFracionamento: "1.000000",
          valorPf: "80.0000",
          valorUnitarioPf: "80.0000",
          restritoHospitalar: "nao",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ];
      const itensDemo = [
        itemDemo({
          id: 50,
          codigo: "10101012",
          codigoTabela: "22",
          tipo: "procedimentos",
          valorPago: "70.00",
          valorGlosa: "30.00",
        }),
      ];

      const db = criarDbConsumidoresMock({
        estabelecimentoId: 1,
        convenioId: 2,
        contratoId: 20,
        tipoTabelaMatMed: modo,
        regraRow: {
          matMedBasePreco: "pf",
          brasindiceBasePreco: "pf",
          brasindiceMargemDeflator: "0.00",
          simproBasePreco: "pf",
          simproMargemDeflator: "0.00",
          permiteAcrescimoUrgencia: "sim",
          percentualAcrescimoUrgencia: "30.00",
          horaInicioNoturno: "22:00",
          horaFimNoturno: "07:00",
          horarioEspecialFds: "sim",
          aplicaAcrescimoEm: "honorarios_e_sadt",
        },
        catalogo,
        precosPortal,
        itensDemonstrativo: itensDemo,
      });

      let consultasCatalogo = 0;
      const origSelect = db.select;
      db.select = () => {
        const res = origSelect();
        const origFrom = res.from;
        return {
          from: (table: any) => {
            if (table === catalogoBrasindiceSimpro) consultasCatalogo += 1;
            return origFrom(table);
          },
        };
      };

      const ctxEsteira = {
        hospitalEstabId: 1,
        convenioId: 2,
        convenioNome: "CONV_TESTE",
        exigirSenhaSadt: false,
        regraAuditoria: null,
        mapaPrecosPorCodigo: mapaPrecos(precosPortal),
        regrasAtivas: [],
      };

      // 1) Procedimento TISS 22 sem tipoDespesa (contratado 100 vs cobrado 150) -> divergente com impacto 50 e ZERO leitura do catálogo
      const resDivergente = await validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          {
            codigo: "10101012",
            descricao: "Consulta Eletiva",
            quantidade: 1,
            valorUnitario: 150,
            valorTotal: 150,
            dataExecucao: "2026-05-12", // terça-feira
            dataRegistroTransacao: "2026-05-20",
            codigoTabela: "22",
            tipoDespesa: null,
            crmMedico: "12345",
            caraterAtendimento: "1",
            horaInicial: "10:00",
          },
        ]),
      );
      expect(consultasCatalogo).toBe(0);
      expect(resDivergente.statusAuditoriaRegras).toBe("divergente");
      const errosPreco = resDivergente.erros.filter(
        (e) => e.camada === "TABELA_PRECO" && e.tipoErro === "preco_divergente",
      );
      expect(errosPreco).toHaveLength(1);
      expect(errosPreco[0]).toMatchObject({
        severidade: "critico",
        codigoItem: "10101012",
        impactoFinanceiro: 50,
        valorEsperado: "R$ 100.00",
        valorEncontrado: "R$ 150.00",
      });

      // 2) Procedimento TISS 22 com acréscimo legítimo de urgência (+30% -> R$ 130):
      //    2A) Faturado a R$ 130 -> 100% conforme (sem falso positivo)
      const resUrgenciaConforme = await validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          {
            codigo: "10101012",
            descricao: "Consulta PS Noturna",
            quantidade: 1,
            valorUnitario: 130,
            valorTotal: 130,
            dataExecucao: "2026-05-12",
            dataRegistroTransacao: "2026-05-20",
            codigoTabela: "22",
            tipoDespesa: "procedimento",
            crmMedico: "12345",
            caraterAtendimento: "2",
            horaInicial: "23:15",
            reducaoAcrescimo: 1.3,
          },
        ]),
      );
      expect(consultasCatalogo).toBe(0);
      expect(resUrgenciaConforme.statusAuditoriaRegras).toBe("conforme");
      expect(resUrgenciaConforme.erros).toHaveLength(0);

      //    2B) Faturado a R$ 100 (omitiu +30% de urgência) -> alerta de oportunidade R$ 30 contra teto R$ 130
      const resUrgenciaOmitida = await validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          {
            codigo: "10101012",
            descricao: "Consulta PS Noturna",
            quantidade: 1,
            valorUnitario: 100,
            valorTotal: 100,
            dataExecucao: "2026-05-12",
            dataRegistroTransacao: "2026-05-20",
            codigoTabela: "22",
            tipoDespesa: null,
            crmMedico: "12345",
            caraterAtendimento: "2",
            horaInicial: "23:15",
            reducaoAcrescimo: 1,
          },
        ]),
      );
      expect(consultasCatalogo).toBe(0);
      expect(resUrgenciaOmitida.statusAuditoriaRegras).toBe("divergente");
      const errosUrgOmitida = resUrgenciaOmitida.erros.filter((e) => e.camada === "TABELA_PRECO");
      expect(errosUrgOmitida).toHaveLength(1);
      expect(errosUrgOmitida[0]).toMatchObject({
        tipoErro: "preco_divergente",
        severidade: "alerta",
        impactoFinanceiro: 30,
        valorEsperado: "R$ 130.00",
        valorEncontrado: "R$ 100.00",
      });

      //    2C) Faturado a R$ 150 (acima do teto de urgência R$ 130) -> crítico de R$ 20
      const resUrgenciaAcima = await validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          {
            codigo: "10101012",
            descricao: "Consulta PS Noturna",
            quantidade: 1,
            valorUnitario: 150,
            valorTotal: 150,
            dataExecucao: "2026-05-12",
            dataRegistroTransacao: "2026-05-20",
            codigoTabela: "22",
            tipoDespesa: "procedimento",
            crmMedico: "12345",
            caraterAtendimento: "2",
            horaInicial: "23:15",
            reducaoAcrescimo: 1.5,
          },
        ]),
      );
      expect(consultasCatalogo).toBe(0);
      expect(resUrgenciaAcima.statusAuditoriaRegras).toBe("divergente");
      const errosUrgAcima = resUrgenciaAcima.erros.filter((e) => e.camada === "TABELA_PRECO");
      expect(errosUrgAcima).toHaveLength(1);
      expect(errosUrgAcima[0]).toMatchObject({
        tipoErro: "preco_divergente",
        severidade: "critico",
        impactoFinanceiro: 20,
        valorEsperado: "R$ 130.00",
        valorEncontrado: "R$ 150.00",
      });

      // 3) Controle negativo: item MAT/MED real presente no catálogo NÃO recebe +30% de urgência,
      //    e item MAT/MED ausente do catálogo continua fail-closed sem fallback para Tabela Própria!
      const resMatMedCat = await validarGuiaAmbulatorial(
        db,
        ctxEsteira,
        guiaBase([
          {
            codigo: "MATMED_OK",
            descricao: "Item Catálogo Oficial",
            quantidade: 1,
            valorUnitario: 104, // tentou cobrar +30% sobre 80 -> DEVE acusar divergência de R$ 24!
            valorTotal: 104,
            dataExecucao: "2026-05-12",
            dataRegistroTransacao: "2026-05-20",
            codigoTabela: modo === "somente_brasindice" ? "20" : "18",
            tipoDespesa: modo === "somente_brasindice" ? "medicamento" : "material",
            caraterAtendimento: "2",
            horaInicial: "23:15",
          },
        ]),
      );
      expect(consultasCatalogo).toBeGreaterThan(0);
      expect(resMatMedCat.statusAuditoriaRegras).toBe("divergente");
      const errosMatMed = resMatMedCat.erros.filter((e) => e.camada === "TABELA_PRECO");
      expect(errosMatMed).toHaveLength(1);
      expect(errosMatMed[0]).toMatchObject({
        severidade: "critico",
        impactoFinanceiro: 24,
        valorEsperado: "R$ 80.00",
        valorEncontrado: "R$ 104.00",
      });

      await expect(
        validarGuiaAmbulatorial(
          db,
          ctxEsteira,
          guiaBase([
            {
              codigo: "MED_AUSENTE_CAT",
              descricao: "Medicamento Sem Catálogo",
              quantidade: 1,
              valorUnitario: 60,
              valorTotal: 60,
              dataExecucao: "2026-05-12",
              dataRegistroTransacao: "2026-05-20",
              codigoTabela: null,
              tipoDespesa: null,
            },
          ]),
        ),
      ).rejects.toThrow(/Não foi possível concluir a validação ambulatorial/);

      // 4) Paridade no Demonstrativo (lote e individual): procedimento TISS 22 preserva Tabela Própria (100.00)
      const lote = await enriquecerGlosaContratualDemonstrativo(db, 1, itensDemo);
      expect(lote[0]).toMatchObject({
        classificacaoContrato: "glosa_indevida",
        valorContratadoTotal: 100,
        valorRecursoSugeridoContrato: 30,
      });
      const ind = await aplicarSugestaoContratualDemonstrativo(db, {
        estabelecimentoId: 1,
        userId: 99,
        recebimentoIds: [50],
      });
      expect(ind.aplicados).toBe(1);
      expect(db.state.updatesDemonstrativo).toEqual([
        expect.objectContaining({ id: 50, valor: "30.00" }),
      ]);
    },
  );
});

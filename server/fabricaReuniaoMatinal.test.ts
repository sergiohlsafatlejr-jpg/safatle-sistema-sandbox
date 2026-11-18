import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { TRPCError } from "@trpc/server";

const scope = vi.hoisted(() => ({
  exigirAcessoFabrica: vi.fn(),
  exigirHospitalProprietario: vi.fn(),
  resolverHospitaisAutorizados: vi.fn(),
  autorizarLoteHospitalar: vi.fn(),
}));

vi.mock("./hospitalScope", () => ({
  ...scope,
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
}));

vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
}));

vi.mock("./xmlImportacaoLoteVault", () => ({
  armazenamentoXmlImportacaoPronto: () => true,
  criarChaveStorageXmlImportacao: () => "cofre-sintetico.enc",
  salvarXmlImportacaoProtegido: vi.fn(),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));

vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: vi.fn(),
}));

import {
  avaliarRitmoMeta,
  calcularDiasUteisCompetencia,
  calcularScoreUrgenciaContaReuniao,
  CRON_REUNIAO_MATINAL_PADRAO,
} from "../shared/fabricaReuniaoMatinal";
import { getDb, verificarPermissaoEstabelecimento } from "./db";
import {
  executarAgenteReuniaoMatinalDiaria,
  obterReuniaoMatinalConsolidada,
  obterReuniaoMatinalIndividual,
} from "./services/agentes/fabricaReuniaoMatinalService";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";

const dialect = new MySqlDialect();

const contasFixture = [
  {
    id: 101,
    hospitalId: 20,
    hospitalNome: "Hospital Alfa",
    convenioNome: "Unimed",
    nomePaciente: "Paciente Atraso 60h",
    numeroAtendimento: "AT101",
    numeroContaHospital: "C101",
    numeroGuia: "G101",
    setorAtual: "faturamento",
    statusSetor: "em_andamento",
    entradaSetorAtualEm: "2026-11-12T08:00:00-03:00",
    dataEntrada: "2026-10-15",
    dataAlta: "2026-10-18",
    dataRecebimentoSafatle: "2026-11-12 08:00:00",
    responsavelAtualId: 71,
    responsavelAtualNome: "Faturista Ana",
    faturistaId: 71,
    faturistaNome: "Faturista Ana",
    valorFaturadoInicial: "12000.00",
    valorFaturadoFinal: "12500.00",
    qtdRetrabalhos: 0,
    ultimoMotivoRetorno: null,
    horasNoSetorAtual: 72,
  },
  {
    id: 102,
    hospitalId: 20,
    hospitalNome: "Hospital Alfa",
    convenioNome: "Bradesco",
    nomePaciente: "Paciente Devolvido Erro",
    numeroAtendimento: "AT102",
    numeroContaHospital: "C102",
    numeroGuia: "G102",
    setorAtual: "faturamento",
    statusSetor: "devolvido_erro",
    entradaSetorAtualEm: "2026-11-15T10:00:00-03:00",
    dataEntrada: "2026-11-01",
    dataAlta: "2026-11-05",
    dataRecebimentoSafatle: "2026-11-14 09:00:00",
    responsavelAtualId: null,
    responsavelAtualNome: null,
    faturistaId: 71,
    faturistaNome: "Faturista Ana",
    valorFaturadoInicial: "5000.00",
    valorFaturadoFinal: "0.00",
    qtdRetrabalhos: 1,
    ultimoMotivoRetorno: "Faltou taxa de sala no XML",
    horasNoSetorAtual: 21,
  },
  {
    id: 103,
    hospitalId: 20,
    hospitalNome: "Hospital Alfa",
    convenioNome: "Cassi",
    nomePaciente: "Paciente Auditoria Interna",
    numeroAtendimento: "AT103",
    numeroContaHospital: "C103",
    numeroGuia: "G103",
    setorAtual: "auditoria_interna",
    statusSetor: "fila",
    entradaSetorAtualEm: "2026-11-13T08:00:00-03:00",
    dataEntrada: "2026-11-01",
    dataAlta: "2026-11-05",
    dataRecebimentoSafatle: "2026-11-12 08:00:00",
    responsavelAtualId: null,
    responsavelAtualNome: null,
    faturistaId: 71,
    faturistaNome: "Faturista Ana",
    valorFaturadoInicial: "8000.00",
    valorFaturadoFinal: "8000.00",
    qtdRetrabalhos: 0,
    ultimoMotivoRetorno: null,
    horasNoSetorAtual: 48,
  },
  {
    id: 104,
    hospitalId: 31,
    hospitalNome: "Hospital Beta",
    convenioNome: "Ipasgo",
    nomePaciente: "Paciente Outro Hospital",
    numeroAtendimento: "AT104",
    numeroContaHospital: "C104",
    numeroGuia: "G104",
    setorAtual: "faturamento",
    statusSetor: "fila",
    entradaSetorAtualEm: "2026-11-10T08:00:00-03:00",
    dataEntrada: "2026-10-20",
    dataAlta: "2026-10-25",
    dataRecebimentoSafatle: "2026-11-10 08:00:00",
    responsavelAtualId: null,
    responsavelAtualNome: null,
    faturistaId: null,
    faturistaNome: null,
    valorFaturadoInicial: "9000.00",
    valorFaturadoFinal: "0.00",
    qtdRetrabalhos: 0,
    ultimoMotivoRetorno: null,
    horasNoSetorAtual: 120,
  },
];

function createMockDb(options?: { tabelaReuniaoAusente?: boolean; gestorRelatorios?: boolean }) {
  const perfis = [
    {
      id: 1,
      usuario_id: 71,
      usuario_nome: "Faturista Ana",
      observacao: JSON.stringify({
        cargoSetor: "Faturista Sênior",
        setoresPermitidos: ["faturamento"],
        hospitaisPermitidos: [20],
        verRelatoriosGerenciais: false,
      }),
    },
    {
      id: 2,
      usuario_id: 90,
      usuario_nome: "Gestor Carlos",
      observacao: JSON.stringify({
        cargoSetor: "Coordenador Faturamento",
        setoresPermitidos: ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "recursos"],
        hospitaisPermitidos: [20],
        verRelatoriosGerenciais: options?.gestorRelatorios ?? true,
      }),
    },
  ];

  const metas = [
    {
      id: 50,
      competencia: "2026-11",
      setor: "faturamento",
      usuario_id: 71,
      usuario_nome: "Faturista Ana",
      hospital_estabelecimento_id: 20,
      hospitalNome: "Hospital Alfa",
      meta_quantidade_contas: 40,
      meta_valor_faturado: "100000.00",
      meta_sla_horas: 48,
    },
    {
      id: 51,
      competencia: "2026-11",
      setor: "faturamento",
      usuario_id: null,
      usuario_nome: "Equipe Geral Faturamento",
      hospital_estabelecimento_id: 20,
      hospitalNome: "Hospital Alfa",
      meta_quantidade_contas: 120,
      meta_valor_faturado: "300000.00",
      meta_sla_horas: 48,
    },
  ];

  const execute = vi.fn(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    const sqlText = query.sql.replace(/\s+/g, " ").trim();

    if (sqlText.includes("FROM estabelecimentos")) {
      return [[{ id: 20, nome: "Hospital Alfa" }], []];
    }
    if (sqlText.includes("FROM fabrica_contas fc") && sqlText.includes("NOT IN ('enviado_convenio', 'finalizado')")) {
      // Simula filtragem pelo IN de hospital
      const allowedHospIds = query.params.filter((p) => typeof p === "number");
      return [contasFixture.filter((c) => allowedHospIds.includes(c.hospitalId)), []];
    }
    if (sqlText.includes("FROM fabrica_erros_conta")) {
      return [[{ contaId: 102, qtdErros: 2 }], []];
    }
    if (sqlText.includes("FROM fabrica_contas fc") && sqlText.includes("totalRecebidas")) {
      return [[{ totalRecebidas: 70, totalFaturadas: 55, totalEnviadasConvenio: 35, valorTotalFaturado: 150000 }], []];
    }
    if (sqlText.includes("FROM fabrica_historico_fluxo") && sqlText.includes("GROUP BY usuario_id, hospital_estabelecimento_id")) {
      return [[{ usuarioId: 71, hospitalId: 20, recepcionadas: 0, faturadas: 20, valorFaturado: 45000, auditadasInterna: 0, auditadasExterna: 0, enviadasConvenio: 0, totalMovimentadas: 20 }], []];
    }
    if (sqlText.includes("FROM fabrica_historico_fluxo") && sqlText.includes("GROUP BY usuario_id")) {
      return [[{ usuarioId: 71, recepcionadas: 0, faturadas: 20, valorFaturado: 45000, auditadasInterna: 0, auditadasExterna: 0, enviadasConvenio: 0, totalMovimentadas: 20, tempoMedioSegundos: 1800 }], []];
    }
    if (sqlText.includes("FROM fabrica_historico_fluxo")) {
      return [[{ setor: "faturamento", qtd: 55, valor: 150000 }], []];
    }
    if (sqlText.includes("FROM fabrica_metas") && sqlText.includes("competencia = 'PERFIL'") && sqlText.includes("LIMIT 1")) {
      const uid = query.params[0];
      return [perfis.filter((p) => p.usuario_id === uid), []];
    }
    if (sqlText.includes("FROM fabrica_metas") && sqlText.includes("competencia = 'PERFIL'")) {
      return [perfis, []];
    }
    if (sqlText.includes("FROM fabrica_metas")) {
      return [metas, []];
    }
    if (sqlText.includes("FROM users u")) {
      return [[
        { id: 71, name: "Faturista Ana", email: "ana@safatle.test", role: "user" },
        { id: 90, name: "Gestor Carlos", email: "carlos@safatle.test", role: "user" },
      ], []];
    }
    return [[], []];
  });

  const missingErr = Object.assign(new Error("Table 'fabrica_reunioes_matinais' doesn't exist"), {
    code: "ER_NO_SUCH_TABLE",
    errno: 1146,
  });

  const select = vi.fn(() => ({
    from: () => ({
      where: () => ({
        then: (
          onFulfilled?: (val: any[]) => unknown,
          onRejected?: (err: unknown) => unknown
        ) =>
          (options?.tabelaReuniaoAusente
            ? Promise.reject(missingErr)
            : Promise.resolve([])
          ).then(onFulfilled, onRejected),
        limit: async () => {
          if (options?.tabelaReuniaoAusente) throw missingErr;
          return [];
        },
        orderBy: () => ({
          limit: async () => {
            if (options?.tabelaReuniaoAusente) throw missingErr;
            return [];
          },
        }),
      }),
    }),
  }));

  const insert = vi.fn(() => ({
    values: () => ({
      onDuplicateKeyUpdate: async () => {
        if (options?.tabelaReuniaoAusente) throw missingErr;
        return [{ insertId: 1 }];
      },
    }),
  }));

  return { execute, select, insert };
}

describe("Agente de Reunião Matinal da Esteira de Faturamento", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([20]);
  });

  it("calcula dias úteis da competência e ritmo diário necessário da meta", () => {
    const cal = calcularDiasUteisCompetencia("2026-11", "2026-11-16");
    // Novembro/2026 possui 21 dias úteis (seg-sex)
    expect(cal.diasUteisTotal).toBe(21);
    expect(cal.diasUteisDecorridos).toBe(10);
    expect(cal.diasUteisRestantes).toBe(11);

    const avaliacao = avaliarRitmoMeta({
      metaQuantidadeContas: 40,
      realizadoQuantidadeContas: 20,
      metaValorFaturado: 100000,
      realizadoValorFaturado: 45000,
      calendario: cal,
    });
    expect(avaliacao.percentualQuantidade).toBe(50);
    expect(avaliacao.faltaQuantidade).toBe(20);
    expect(avaliacao.ritmoDiarioQtdNecessario).toBe(1.8);
    expect(avaliacao.faltaValor).toBe(55000);
    expect(avaliacao.ritmoDiarioValorNecessario).toBe(5000);
    expect(avaliacao.statusRitmo).toBe("no_ritmo");

    const atrasada = avaliarRitmoMeta({
      metaQuantidadeContas: 100,
      realizadoQuantidadeContas: 10,
      metaValorFaturado: 0,
      realizadoValorFaturado: 0,
      calendario: cal,
    });
    expect(atrasada.statusRitmo).toBe("atrasada");
  });

  it("ordena contas por urgência priorizando devolução c/ erro e vencimentos críticos", () => {
    const scoreErro = calcularScoreUrgenciaContaReuniao({
      statusSetor: "devolvido_erro",
      guiaVencida25Dias: false,
      guiaEmAlertaPreventivo: false,
      prazoFaturamento60hEstourado: false,
      prazoFaturamento60hEmAlerta: false,
      paradaCriticaNoSetor: false,
      paradaNoSetor: false,
      horasNoSetor: 12,
      errosPendentesQtd: 1,
      valorFaturado: 3000,
    });
    const scoreParada = calcularScoreUrgenciaContaReuniao({
      statusSetor: "fila",
      guiaVencida25Dias: false,
      guiaEmAlertaPreventivo: false,
      prazoFaturamento60hEstourado: false,
      prazoFaturamento60hEmAlerta: false,
      paradaCriticaNoSetor: true,
      paradaNoSetor: true,
      horasNoSetor: 50,
      errosPendentesQtd: 0,
      valorFaturado: 3000,
    });
    expect(scoreErro).toBeGreaterThan(scoreParada);
  });

  it("gera relatório individual isolado por setor e hospital com fallback determinístico", async () => {
    const db = createMockDb();
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await obterReuniaoMatinalIndividual({
      usuario: { id: 71, role: "user", name: "Faturista Ana", email: "ana@safatle.test" },
      dataReferencia: "2026-11-16",
      forcarRegeracao: true,
      deps: {
        agora: new Date("2026-11-16T07:30:00-03:00"),
        llmCaller: vi.fn().mockRejectedValue(new Error("LLM indisponível no teste")),
      },
    });

    const rel = res.relatorio;
    expect(rel.usuarioId).toBe(71);
    expect(rel.geradoPorIa).toBe(false);
    // Só enxerga setor "faturamento" do hospital 20 (contas 101 e 102; nunca 103 auditoria_interna nem 104 hospital 31)
    const idsVisiveis = [
      ...rel.demandas.atribuidasAoUsuario.map((c) => c.id),
      ...rel.demandas.filaSetorPrioritaria.map((c) => c.id),
    ];
    expect(idsVisiveis).toContain(101);
    expect(idsVisiveis).toContain(102);
    expect(idsVisiveis).not.toContain(103);
    expect(idsVisiveis).not.toContain(104);

    // Conta 101 tem >24h no setor, >60h na Safatle e >25d da alta (18/10 -> 16/11 = 29d)
    expect(rel.resumoNumeros.devolvidasComErro).toBe(1);
    expect(rel.resumoNumeros.contasParadasMais24h).toBe(1);
    expect(rel.resumoNumeros.sla60hEstouradas).toBe(1);
    expect(rel.resumoNumeros.guiasVencidas25d).toBe(1);
    expect(rel.metas[0]?.individual).toBe(true);
    expect(rel.metas[0]?.realizadoQuantidadeContas).toBe(20);
    expect(rel.metas[0]?.percentualQuantidade).toBe(50);
  });

  it("usa o briefing estruturado pela IA quando o modelo responde JSON válido", async () => {
    const db = createMockDb({ tabelaReuniaoAusente: true });
    vi.mocked(getDb).mockResolvedValue(db as any);

    const llmCaller = vi.fn().mockResolvedValue({
      choices: [
        {
          message: {
            role: "assistant",
            content: JSON.stringify({
              manchete: "Ana: foco na conta devolvida #102 e no SLA estourado #101",
              resumoReuniao: "Pauta gerada com sucesso pela IA.",
              focoPrincipalHoje: "Regularizar #102 e concluir #101.",
              alertasCriticos: ["Conta #101 com 72h no setor."],
              planoAcaoDia: [
                {
                  prioridade: "imediata",
                  acao: "Corrigir devolução da conta #102",
                  motivo: "Falta taxa de sala.",
                },
              ],
              mensagemMeta: "Meta em 50% (20/40 contas).",
            }),
          },
        },
      ],
    });

    const res = await obterReuniaoMatinalIndividual({
      usuario: { id: 71, role: "user", name: "Faturista Ana" },
      dataReferencia: "2026-11-16",
      forcarRegeracao: true,
      deps: { agora: new Date("2026-11-16T07:30:00-03:00"), llmCaller },
    });

    // Continua funcionando graciosamente mesmo sem a tabela 0150 migrada ainda
    expect(res.persistidoEmBanco).toBe(false);
    expect(res.relatorio.geradoPorIa).toBe(true);
    expect(res.relatorio.briefingIa.manchete).toContain("#102");
  });

  it("bloqueia acesso de operador comum ao consolidado e ao relatório de outro usuário", async () => {
    const db = createMockDb();
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(verificarPermissaoEstabelecimento).mockImplementation(async (_uid, estabId, acao) => {
      return estabId === 2160001 && acao === "visualizar";
    });

    await expect(
      obterReuniaoMatinalConsolidada({
        usuario: { id: 71, role: "user", name: "Faturista Ana" },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      obterReuniaoMatinalIndividual({
        usuario: { id: 71, role: "user", name: "Faturista Ana" },
        targetUsuarioId: 90,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("gera relatório consolidado da reunião com visão por setor, colaborador e metas", async () => {
    const db = createMockDb({ gestorRelatorios: true });
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await obterReuniaoMatinalConsolidada({
      usuario: { id: 90, role: "user", name: "Gestor Carlos" },
      dataReferencia: "2026-11-16",
      forcarRegeracao: true,
      deps: {
        agora: new Date("2026-11-16T07:30:00-03:00"),
        llmCaller: vi.fn().mockRejectedValue(new Error("offline")),
      },
    });

    expect(res.relatorio.resumoGeral.totalContasAtivasEsteira).toBe(3); // 101, 102, 103 (hospital 20)
    expect(res.relatorio.resumoGeral.totalDevolvidasErro).toBe(1);
    expect(res.relatorio.resumoGeral.totalParadasMais24h).toBe(2); // 101 (72h) e 103 (48h)
    expect(res.relatorio.colaboradores.length).toBeGreaterThanOrEqual(1);
    expect(res.relatorio.porSetor.some((s) => s.setor === "faturamento")).toBe(true);
    expect(res.relatorio.porSetor.some((s) => s.setor === "auditoria_interna")).toBe(true);
  });

  it("expõe as procedures tRPC protegidas na Fábrica e agenda 07:30 seg-sex no JobScheduler", async () => {
    const db = createMockDb();
    vi.mocked(getDb).mockResolvedValue(db as any);

    scope.exigirAcessoFabrica.mockRejectedValueOnce(
      new TRPCError({ code: "FORBIDDEN", message: "Sem acesso à central SAFATLE." })
    );

    const caller = fabricaFaturamentoRouter.createCaller({
      user: { id: 71, role: "user", name: "Faturista Ana", email: "ana@safatle.test" },
      req: {},
      res: {},
    } as any);

    await expect(caller.obterMinhaReuniaoMatinal()).rejects.toMatchObject({ code: "FORBIDDEN" });

    const schedulerSrc = readFileSync(
      new URL("./_core/jobScheduler.ts", import.meta.url),
      "utf8"
    );
    expect(schedulerSrc).toContain("initializeFabricaReuniaoMatinalCron()");
    expect(schedulerSrc).toContain("CRON_REUNIAO_MATINAL_PADRAO");
    expect(CRON_REUNIAO_MATINAL_PADRAO).toBe("30 7 * * 1-5");

    const batchRes = await executarAgenteReuniaoMatinalDiaria(
      new Date("2026-11-16T07:30:00-03:00"),
      { llmCaller: vi.fn().mockRejectedValue(new Error("skip")) }
    );
    expect(batchRes.dataReferencia).toBe("2026-11-16");
    expect(batchRes.totalUsuariosProcessados).toBe(2);
    expect(batchRes.totalConsolidadosProcessados).toBe(1);
  });
});

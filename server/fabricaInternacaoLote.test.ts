import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  compararContaComPadroes: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  popular: vi.fn(),
  persistirCatalogo: vi.fn(),
  sequencialItem: vi.fn((idx: number) => idx + 1),
  scope: {
    exigirAcessoFabrica: vi.fn(),
    exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(),
    autorizarLoteHospitalar: vi.fn(),
  },
}));

vi.mock("./db", async (original) => ({
  ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb,
  getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({
  ...mocks.scope,
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
}));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/comparadorPadroes", () => ({
  compararContaComPadroes: mocks.compararContaComPadroes,
  executarComparacaoESalvar: vi.fn(),
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml,
  confirmarArquivoXmlFabrica: mocks.confirmarXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: mocks.popular,
}));
vi.mock("./catalogoBrasindiceSimproService", () => ({
  persistirXmlItensAuditoriaTissEmTransacao: mocks.persistirCatalogo,
  sequencialItemTissPorArquivo: mocks.sequencialItem,
}));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import {
  fabricaContas,
  fabricaErrosConta,
  fabricaHistoricoFluxo,
  contasConvenioResumo,
  convenios,
  credenciaisPortais,
} from "../drizzle/schema";

const usuario = {
  id: 91,
  role: "admin",
  name: "Operador Internação IPASGO",
  email: "internacao@safatle.test",
};

const caller = () =>
  fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);

const perfilCompleto = {
  cargoSetor: "Faturamento e Limpeza",
  setoresPermitidos: [
    "recepcao",
    "faturamento",
    "auditoria_interna",
    "auditoria_externa",
    "limpeza_prontuario",
    "recursos",
  ],
  hospitaisPermitidos: [3],
  verRelatoriosGerenciais: true,
};

function criarContaInternacao(id: number, extras: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroAtendimento: `ATEND-${id}`,
    numeroContaHospital: `30050${id}`,
    numeroGuia: `30050${id}`,
    numeroLote: `LOTE-FAB-${id}`,
    senhaAutorizacao: `SENHA-${id}`,
    tipoAtendimento: "internacao",
    dataEntrada: "2026-11-01",
    dataAlta: "2026-11-10",
    dataRecebimentoSafatle: "2026-11-12 08:00:00",
    setorAtual: "limpeza_prontuario",
    statusSetor: "fila",
    statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 100 + id,
    arquivoXmlFinalId: null,
    contaConvenioResumoId: 2000 + id,
    nomePaciente: `Paciente Internação ${id}`,
    valorFaturadoInicial: "4500.00",
    valorFaturadoFinal: "4500.00",
    totalItensXml: 15,
    qtdRetrabalhos: 0,
    faturistaId: 42,
    faturistaNome: "Faturista Hospital",
    entradaSetorAtualEm: new Date("2026-11-18T08:00:00Z"),
    updatedAt: new Date("2026-11-18T08:00:00Z"),
    ...extras,
  };
}

const campos: Record<string, string> = {
  id: "id",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId",
  convenio_id: "convenioId",
  numero_guia: "numeroGuia",
  numero_lote: "numeroLote",
  arquivo_xml_final_id: "arquivoXmlFinalId",
  conta_convenio_resumo_id: "contaConvenioResumoId",
  tipo_atendimento: "tipoAtendimento",
  setor_atual: "setorAtual",
  status_setor: "statusSetor",
  status_auditoria_regras: "statusAuditoriaRegras",
  total_divergencias_regras: "totalDivergenciasRegras",
  updated_at: "updatedAt",
  fabrica_conta_id: "fabricaContaId",
  corrigido: "corrigido",
  estabelecimentoId: "estabelecimentoId",
};

const dialect = new MySqlDialect();
function corresponde(row: any, condition: any) {
  if (!condition) return true;
  const { sql, params } = dialect.sqlToQuery(condition);
  const regex = /`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi;
  let index = 0;
  for (const match of sql.matchAll(regex)) {
    const quantidade = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + quantidade);
    index += quantidade;
    const value = row[campos[match[1]] || match[1]];
    const normalizar = (v: any) =>
      v instanceof Date
        ? v.toISOString().slice(0, 19).replace("T", " ")
        : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)
          ? v.slice(0, 19).replace("T", " ")
          : v;
    if (!valores.some((v) => normalizar(v) === normalizar(value))) return false;
  }
  return true;
}

function criarBancoMock(
  contasIniciais: any[],
  opcoes: { perfil?: any; resumoSqlRows?: any[] } = {}
) {
  let estado = {
    contas: structuredClone(contasIniciais),
    snapshots: [] as any[],
    erros: [] as any[],
    historico: [] as any[],
    convenios: [
      {
        id: 55,
        estabelecimentoId: 3,
        nome: "IPASGO",
        registroAns: "417548",
        ativo: "sim",
        modoFechamento: "mes_civil",
        periodicidadeFechamento: "mensal",
      },
    ],
    credenciais: [
      {
        id: 1,
        estabelecimentoId: 3,
        convenioId: 55,
        registroAns: "417548",
        ativo: "sim",
      },
    ],
  };
  let nextId = 8000;

  const execute = vi.fn(async (query: any) => {
    const texto = dialect.sqlToQuery(query).sql;
    if (texto.includes("competencia = 'PERFIL'")) {
      return [[{ observacao: JSON.stringify(opcoes.perfil || perfilCompleto) }], []];
    }
    if (texto.includes("FROM fabrica_contas fc") && opcoes.resumoSqlRows) {
      return [opcoes.resumoSqlRows, []];
    }
    return [[], []];
  });

  const makeFromHandler = (pendente: typeof estado) => (table: any) => {
    function rows() {
      if (table === fabricaContas) return pendente.contas;
      if (table === contasConvenioResumo) return pendente.snapshots;
      if (table === fabricaErrosConta) return pendente.erros;
      if (table === convenios) return pendente.convenios;
      if (table === credenciaisPortais) return pendente.credenciais;
      return [];
    }
    const baseRows = () => structuredClone(rows());
    const builder: any = {
      then: (resolve: any, reject: any) => Promise.resolve(baseRows()).then(resolve, reject),
      where: (condition: any) => {
        const filtered = () =>
          structuredClone(rows().filter((r: any) => corresponde(r, condition)));
        return {
          then: (resolve: any, reject: any) =>
            Promise.resolve(filtered()).then(resolve, reject),
          limit: (n: number) => Promise.resolve(filtered().slice(0, n)),
          for: async () => filtered(),
        };
      },
    };
    return builder;
  };

  const outer: any = {
    execute,
    select: () => ({
      from: makeFromHandler(estado),
    }),
    update: (table: any) => ({
      set: (values: any) => ({
        where: async (condition: any) => {
          const target =
            table === fabricaContas
              ? estado.contas
              : table === contasConvenioResumo
                ? estado.snapshots
                : table === fabricaErrosConta
                  ? estado.erros
                  : [];
          const encontrados = target.filter((r: any) => corresponde(r, condition));
          encontrados.forEach((row: any) => Object.assign(row, values));
          return [{ affectedRows: encontrados.length }];
        },
      }),
    }),
    insert: (table: any) => ({
      values: async (values: any) => {
        const lista = Array.isArray(values) ? values : [values];
        let lastInsertId = 0;
        for (const item of lista) {
          const id = ++nextId;
          lastInsertId = id;
          if (table === fabricaContas) {
            estado.contas.push({ id, updatedAt: new Date(), ...item });
          } else if (table === contasConvenioResumo) {
            estado.snapshots.push({ id, ...item });
          } else if (table === fabricaHistoricoFluxo) {
            estado.historico.push({ id, ...item });
          } else if (table === fabricaErrosConta) {
            estado.erros.push({ id, ...item });
          }
        }
        return [{ insertId: lastInsertId }];
      },
    }),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
      return fn(outer);
    }),
  };

  mocks.getDb.mockResolvedValue(outer);
  return { outer, estado: () => estado };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  mocks.getConvenioById.mockImplementation(async (id: number) => ({
    id,
    estabelecimentoId: 3,
    nome: "IPASGO",
    registroAns: "417548",
    ativo: "sim",
  }));
  mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
  mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined);
  mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
  mocks.scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
  mocks.compararContaComPadroes.mockResolvedValue({
    statusGeral: "conforme",
    totalDivergencias: 0,
    totalAlertas: 0,
    scoreRisco: { score: 0 },
    divergencias: [],
  });
  mocks.criarXml.mockResolvedValue(901);
  mocks.confirmarXml.mockResolvedValue(undefined);
  mocks.popular.mockResolvedValue({ inseridos: 1 });
  mocks.persistirCatalogo.mockResolvedValue(undefined);
});

describe("Lotes de Internação (IPASGO e demais convênios — Múltiplas Contas por Lote em Quantidade Livre)", () => {
  it("Setor 2 (Faturamento): distribui 1 XML de lote para múltiplas contas de internação na fila e alerta guias fora da fila", async () => {
    const contaFat1 = criarContaInternacao(1, {
      numeroGuia: "300501",
      setorAtual: "faturamento",
      valorFaturadoInicial: "0.00",
      valorFaturadoFinal: "0.00",
      arquivoXmlFaturamentoId: null,
    });
    const contaFat2 = criarContaInternacao(2, {
      numeroGuia: "300502",
      setorAtual: "faturamento",
      valorFaturadoInicial: "0.00",
      valorFaturadoFinal: "0.00",
      arquivoXmlFaturamentoId: null,
    });
    const contaJaEmLimpeza = criarContaInternacao(3, {
      numeroGuia: "300503",
      setorAtual: "limpeza_prontuario",
    });

    const db = criarBancoMock([contaFat1, contaFat2, contaJaEmLimpeza]);

    mocks.parseXML.mockResolvedValue({
      success: true,
      procedimentos: [
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 3200,
          valorTotal: 3200,
          guiaNumero: "300501",
          numeroLote: "45890",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 1",
          dataExecucao: new Date("2026-11-05T12:00:00Z"),
        },
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 5800,
          valorTotal: 5800,
          guiaNumero: "300502",
          numeroLote: "45890",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 2",
          dataExecucao: new Date("2026-11-06T12:00:00Z"),
        },
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 1900,
          valorTotal: 1900,
          guiaNumero: "300503",
          numeroLote: "45890",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 3",
          dataExecucao: new Date("2026-11-07T12:00:00Z"),
        },
      ],
    });

    const res = await caller().importarLoteInternacaoFaturamentoXml({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      nomeArquivo: "lote_ipasgo_45890.xml",
      conteudoBase64: Buffer.from("<xml/>").toString("base64"),
      avancarSetorAutomatico: true,
    });

    expect(res.sucesso).toBe(true);
    expect(res.numeroLote).toBe("45890");
    expect(res.totalGuiasXml).toBe(3);
    expect(res.qtdContasVinculadas).toBe(2);
    expect(res.valorTotalVinculado).toBe(9000);
    expect(res.contaIdsVinculadas).toEqual([1, 2]);
    expect(res.guiasForaDaFilaFaturamento).toHaveLength(1);
    expect(res.guiasForaDaFilaFaturamento[0]).toMatchObject({
      numeroGuia: "300503",
      setorEncontrado: "limpeza_prontuario",
    });

    const contasAtualizadas = db.estado().contas;
    expect(contasAtualizadas.find((c) => c.id === 1)?.setorAtual).toBe("auditoria_interna");
    expect(contasAtualizadas.find((c) => c.id === 1)?.numeroLote).toBe("45890");
    expect(contasAtualizadas.find((c) => c.id === 2)?.setorAtual).toBe("auditoria_interna");
    expect(contasAtualizadas.find((c) => c.id === 2)?.numeroLote).toBe("45890");
    // A conta 3 que já estava na Limpeza não foi alterada pelo upload do Faturamento
    expect(contasAtualizadas.find((c) => c.id === 3)?.setorAtual).toBe("limpeza_prontuario");
  });

  it("Setor 5 (Limpeza): vincula APENAS contas que já estejam no Setor 5 e gera alerta explícito para guias fora da fila", async () => {
    const contaLimpeza1 = criarContaInternacao(10, {
      numeroGuia: "500101",
      setorAtual: "limpeza_prontuario",
      numeroLote: "77001",
    });
    const contaLimpeza2 = criarContaInternacao(11, {
      numeroGuia: "500102",
      setorAtual: "limpeza_prontuario",
      numeroLote: "77001",
    });
    const contaLimpezaRetirada = criarContaInternacao(12, {
      numeroGuia: "500103",
      setorAtual: "limpeza_prontuario",
      numeroLote: "77001",
    });
    const contaAindaEmAuditoriaExterna = criarContaInternacao(13, {
      numeroGuia: "500104",
      setorAtual: "auditoria_externa",
      numeroLote: null,
    });

    const db = criarBancoMock([
      contaLimpeza1,
      contaLimpeza2,
      contaLimpezaRetirada,
      contaAindaEmAuditoriaExterna,
    ]);

    mocks.parseXML.mockResolvedValue({
      success: true,
      procedimentos: [
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 4000,
          valorTotal: 4000,
          guiaNumero: "500101",
          numeroLote: "77001",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 10",
          dataExecucao: new Date("2026-11-10T12:00:00Z"),
        },
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 6200,
          valorTotal: 6200,
          guiaNumero: "500102",
          numeroLote: "77001",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 11",
          dataExecucao: new Date("2026-11-10T12:00:00Z"),
        },
        // Guia 500104 ainda está em auditoria_externa -> NÃO deve ser puxada, deve gerar alerta
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 3100,
          valorTotal: 3100,
          guiaNumero: "500104",
          numeroLote: "77001",
          registroANS: "417548",
          pacienteNome: "Paciente Internação 13",
          dataExecucao: new Date("2026-11-10T12:00:00Z"),
        },
        // Guia 500999 não existe na esteira -> NÃO deve ser criada, deve gerar alerta
        {
          codigo: "10102019",
          quantidade: 1,
          valorUnitario: 2500,
          valorTotal: 2500,
          guiaNumero: "500999",
          numeroLote: "77001",
          registroANS: "417548",
          pacienteNome: "Paciente Não Recepcionado",
          dataExecucao: new Date("2026-11-10T12:00:00Z"),
        },
      ],
    });

    const res = await caller().importarXmlLimpoLoteInternacao({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      nomeArquivo: "ipasgo_internacao_lote_77001_limpo.xml",
      conteudoBase64: Buffer.from("<xml/>").toString("base64"),
      numeroLoteOrigem: "77001",
      contaIdsEsperadasLimpeza: [10, 11, 12],
    });

    expect(res.sucesso).toBe(true);
    expect(res.numeroLote).toBe("77001");
    expect(res.totalGuiasXml).toBe(4);
    expect(res.qtdConciliadasLimpeza).toBe(2);
    expect(res.valorTotalLote).toBe(10200);
    expect(res.contaIdsDoLoteLimpo).toEqual([10, 11]);

    // Alerta de guias do XML que estavam fora da fila da Limpeza (não puxou e não criou!)
    expect(res.guiasXmlForaDaFilaLimpeza).toHaveLength(2);
    expect(res.guiasXmlForaDaFilaLimpeza[0]).toMatchObject({
      numeroGuia: "500104",
      setorEncontrado: "auditoria_externa",
      setorRotulo: "4. Auditoria Externa",
    });
    expect(res.guiasXmlForaDaFilaLimpeza[1]).toMatchObject({
      numeroGuia: "500999",
      setorEncontrado: null,
      setorRotulo: "Não cadastrada na esteira",
    });

    // Alerta da conta 12 que estava no lote na Limpeza mas não veio no XML
    expect(res.guiasForaDoXml).toHaveLength(1);
    expect(res.guiasForaDoXml[0]).toMatchObject({
      id: 12,
      numeroGuia: "500103",
    });

    // Verifica que a conta 13 permaneceu intacta em auditoria_externa e nenhuma conta nova foi criada
    expect(db.estado().contas).toHaveLength(4);
    expect(db.estado().contas.find((c) => c.id === 13)?.setorAtual).toBe("auditoria_externa");
  });

  it("Setor 5 → Setor 6: envia todas as contas do Lote de Internação juntas com um único protocolo", async () => {
    const contasLote = Array.from({ length: 12 }, (_, idx) =>
      criarContaInternacao(100 + idx, {
        numeroGuia: `900${idx}`,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        setorAtual: "limpeza_prontuario",
        statusSetor: "concluido",
        valorFaturadoFinal: "2500.00",
      })
    );

    const db = criarBancoMock(contasLote);

    const res = await caller().enviarLoteInternacaoConvenio({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      numeroLote: "88450",
      arquivoXmlFinalId: 901,
      contaIds: contasLote.map((c) => c.id),
      metodoEnvioConvenio: "manual",
      protocoloEnvio: "PROT-IPASGO-2026-88450",
    });

    expect(res.sucesso).toBe(true);
    expect(res.totalGuiasEnviadas).toBe(12);
    expect(res.valorTotalEnviado).toBe(30000);
    expect(res.protocoloEnvio).toBe("PROT-IPASGO-2026-88450");

    for (const c of db.estado().contas) {
      expect(c.setorAtual).toBe("enviado_convenio");
      expect(c.statusSetor).toBe("concluido");
      expect(c.protocoloEnvioConvenio).toBe("PROT-IPASGO-2026-88450");
      expect(c.numeroLote).toBe("88450");
    }
  });

  it("Setor 5 (Limpeza): agrupa resumo de lotes de Internação tratando placeholders LOTE-FAB-X como Sem Lote Fechado", async () => {
    criarBancoMock([], {
      resumoSqlRows: [
        {
          id: 21,
          hospitalEstabelecimentoId: 3,
          hospitalNome: "Hospital Samaritano",
          convenioId: 55,
          convenioNome: "IPASGO",
          numeroLote: "LOTE-FAB-21",
          arquivoXmlFaturamentoId: 101,
          arquivoXmlFinalId: null,
          limpezaPorId: null,
          statusAuditoriaRegras: "conforme",
          totalDivergenciasRegras: 0,
          totalItensXml: 12,
          valorFaturadoInicial: "3500.00",
          valorFaturadoFinal: "3500.00",
          updatedAt: "2026-11-20T10:00:00.000Z",
        },
        {
          id: 22,
          hospitalEstabelecimentoId: 3,
          hospitalNome: "Hospital Samaritano",
          convenioId: 55,
          convenioNome: "IPASGO",
          numeroLote: "LOTE-FAB-22",
          arquivoXmlFaturamentoId: 102,
          arquivoXmlFinalId: null,
          limpezaPorId: null,
          statusAuditoriaRegras: "conforme",
          totalDivergenciasRegras: 0,
          totalItensXml: 18,
          valorFaturadoInicial: "4200.00",
          valorFaturadoFinal: "4200.00",
          updatedAt: "2026-11-20T10:05:00.000Z",
        },
        {
          id: 23,
          hospitalEstabelecimentoId: 3,
          hospitalNome: "Hospital Samaritano",
          convenioId: 55,
          convenioNome: "IPASGO",
          numeroLote: "99120",
          arquivoXmlFaturamentoId: 103,
          arquivoXmlFinalId: 500,
          limpezaPorId: 91,
          statusAuditoriaRegras: "conforme",
          totalDivergenciasRegras: 0,
          totalItensXml: 25,
          valorFaturadoInicial: "8000.00",
          valorFaturadoFinal: "8000.00",
          updatedAt: "2026-11-20T10:10:00.000Z",
        },
      ],
    });

    const res = await caller().resumoLotesInternacaoLimpeza({
      hospitalEstabelecimentoId: 3,
    });

    expect(res.totalLotes).toBe(2);
    expect(res.totalContasInternacaoLimpeza).toBe(3);
    expect(res.valorTotalInternacaoLimpeza).toBe(15700);

    const semLote = res.lotes.find((l) => !l.possuiLoteDefinido);
    expect(semLote).toBeDefined();
    expect(semLote?.totalGuias).toBe(2);
    expect(semLote?.contaIds).toEqual([21, 22]);

    const comLote = res.lotes.find((l) => l.numeroLote === "99120");
    expect(comLote).toBeDefined();
    expect(comLote?.possuiLoteDefinido).toBe(true);
    expect(comLote?.xmlLimpoReconciliado).toBe(true);
    expect(comLote?.totalGuias).toBe(1);
  });

  it("Setor 5 (Limpeza): agrupa manualmente N contas em um lote de Internação e trata contas retiradas do XML", async () => {
    const c1 = criarContaInternacao(31, { setorAtual: "limpeza_prontuario", numeroLote: null });
    const c2 = criarContaInternacao(32, { setorAtual: "limpeza_prontuario", numeroLote: null });
    const c3 = criarContaInternacao(33, { setorAtual: "limpeza_prontuario", numeroLote: null });
    const db = criarBancoMock([c1, c2, c3]);

    const resAgrupar = await caller().agruparContasLoteInternacaoLimpeza({
      contaIds: [31, 32, 33],
      numeroLote: "55400",
    });

    expect(resAgrupar.sucesso).toBe(true);
    expect(resAgrupar.numeroLote).toBe("55400");
    expect(db.estado().contas.every((c) => c.numeroLote === "55400")).toBe(true);

    // Tratar conta 33 como retirada do XML e devolvida ao Faturamento com erro
    const resRetirada = await caller().tratarContasRetiradasLoteInternacao({
      contaIds: [33],
      acao: "devolver_faturamento",
      motivo: "Faltou assinatura médica na evolução de alta",
    });

    expect(resRetirada.sucesso).toBe(true);
    const contaDevolvida = db.estado().contas.find((c) => c.id === 33);
    expect(contaDevolvida?.setorAtual).toBe("faturamento");
    expect(contaDevolvida?.statusSetor).toBe("devolvido_erro");
    expect(contaDevolvida?.numeroLote).toBeNull();
    expect(db.estado().erros).toHaveLength(1);
  });

  it("Setor 5 (Envio): bloqueia envio quando o lote contém conta de outro convênio", async () => {
    const cIpasgo = criarContaInternacao(41, {
      convenioId: 55,
      numeroLote: "88450",
      setorAtual: "limpeza_prontuario",
    });
    const cOutro = criarContaInternacao(42, {
      convenioId: 99,
      convenioNome: "UNIMED",
      numeroLote: "88450",
      setorAtual: "limpeza_prontuario",
    });
    criarBancoMock([cIpasgo, cOutro]);

    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        contaIds: [41, 42],
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "PROT-IPASGO-CROSS",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

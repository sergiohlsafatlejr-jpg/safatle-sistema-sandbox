import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  validarGuia: vi.fn(),
  contexto: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  popular: vi.fn(),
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
vi.mock("./services/esteiraAmbulatorialService", () => ({
  carregarContextoRegrasConvenioAmbulatorial: mocks.contexto,
  validarGuiaAmbulatorial: mocks.validarGuia,
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml,
  confirmarArquivoXmlFabrica: mocks.confirmarXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: mocks.popular,
}));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import {
  fabricaContas,
  fabricaErrosConta,
  fabricaHistoricoFluxo,
  contasConvenioResumo,
} from "../drizzle/schema";

const usuario = {
  id: 88,
  role: "user",
  name: "Operador Limpeza SADT",
  email: "limpeza@safatle.test",
};
const caller = () =>
  fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);

const perfilLimpeza = {
  cargoSetor: "Limpeza e Envio",
  setoresPermitidos: ["limpeza_prontuario"],
  hospitaisPermitidos: [3],
  verRelatoriosGerenciais: false,
};

function criarContaSadt(id: number, extras: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroAtendimento: `2606420${id}`,
    numeroContaHospital: `2606420${id}`,
    numeroGuia: `2606420${id}`,
    numeroLote: "18029",
    tipoAtendimento: "ambulatorio_sadt",
    dataEntrada: "2026-11-12",
    dataAlta: "2026-11-12",
    dataRecebimentoSafatle: "2026-11-18 08:00:00",
    setorAtual: "limpeza_prontuario",
    statusSetor: "fila",
    statusAuditoriaRegras: "pendente",
    totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 100,
    arquivoXmlFinalId: 100,
    contaConvenioResumoId: 1000 + id,
    nomePaciente: `Beneficiário Cart. 14173800${id}`,
    valorFaturadoInicial: "250.00",
    valorFaturadoFinal: "250.00",
    totalItensXml: 5,
    qtdRetrabalhos: 0,
    faturistaId: 42,
    faturistaNome: "Faturista Origem",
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
};

const dialect = new MySqlDialect();
function corresponde(row: any, condition: any) {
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
  if (index !== params.length) {
    throw new Error(`Condição não reconhecida no mock: ${sql}`);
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
  };
  let nextId = 5000;
  const commits = vi.fn();
  const rollbacks = vi.fn();

  const execute = vi.fn(async (query: any) => {
    const texto = dialect.sqlToQuery(query).sql;
    if (texto.includes("competencia = 'PERFIL'")) {
      return [[{ observacao: JSON.stringify(opcoes.perfil || perfilLimpeza) }], []];
    }
    if (texto.includes("FROM fabrica_contas fc") && opcoes.resumoSqlRows) {
      return [opcoes.resumoSqlRows, []];
    }
    return [[], []];
  });

  const outer = {
    execute,
    select: () => ({
      from: () => Promise.resolve([]),
    }),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
      const pendente = structuredClone(estado);
      function rows(table: any) {
        if (table === fabricaContas) return pendente.contas;
        if (table === contasConvenioResumo) return pendente.snapshots;
        if (table === fabricaErrosConta) return pendente.erros;
        return [];
      }
      const tx = {
        execute,
        select: () => ({
          from: (table: any) => ({
            where: (condition: any) => ({
              for: async () =>
                structuredClone(rows(table).filter((r: any) => corresponde(r, condition))),
            }),
          }),
        }),
        update: (table: any) => ({
          set: (values: any) => ({
            where: async (condition: any) => {
              const encontrados = rows(table).filter((r: any) => corresponde(r, condition));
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
                pendente.contas.push({ id, updatedAt: new Date(), ...item });
              } else if (table === contasConvenioResumo) {
                pendente.snapshots.push({ id, ...item });
              } else if (table === fabricaHistoricoFluxo) {
                pendente.historico.push({ id, ...item });
              } else if (table === fabricaErrosConta) {
                pendente.erros.push({ id, ...item });
              }
            }
            return [{ insertId: lastInsertId }];
          },
        }),
      };

      try {
        const res = await fn(tx);
        estado = pendente;
        commits();
        return res;
      } catch (err) {
        rollbacks();
        throw err;
      }
    }),
  };

  mocks.getDb.mockResolvedValue(outer);
  return { outer, commits, rollbacks, estado: () => estado };
}

const validacaoConforme = {
  statusAuditoriaRegras: "conforme" as const,
  totalDivergencias: 0,
  scoreRisco: 0,
  erros: [],
  divergenciasPadrao: [],
  resumoMotivoRetorno: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  mocks.getConvenioById.mockImplementation(async (id: number) => ({
    id,
    estabelecimentoId: 3,
    nome: "IPASGO",
    ativo: "sim",
  }));
  mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
  mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined);
  mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
  mocks.contexto.mockResolvedValue({});
  mocks.validarGuia.mockResolvedValue(validacaoConforme);
  mocks.criarXml.mockResolvedValue(777);
  mocks.confirmarXml.mockResolvedValue(undefined);
  mocks.popular.mockResolvedValue({ inseridos: 1 });
});

describe("Setor 5 (Limpeza / Envio) — Tratamento em Lote Único para Contas SADT", () => {
  it("agrupa guias SADT na Limpeza por hospital, convênio, lote e arquivo XML", async () => {
    criarBancoMock([], {
      resumoSqlRows: [
        {
          id: 1,
          hospitalEstabelecimentoId: 3,
          hospitalNome: "Instituto do Rim",
          convenioId: 55,
          convenioNome: "Ipasgo",
          numeroLote: "18029",
          arquivoXmlFaturamentoId: 100,
          arquivoXmlFinalId: 100,
          limpezaPorId: null,
          statusAuditoriaRegras: "pendente",
          totalDivergenciasRegras: 0,
          totalItensXml: 6,
          valorFaturadoInicial: "248.90",
          valorFaturadoFinal: "248.90",
          updatedAt: "2026-11-18T10:00:00.000Z",
        },
        {
          id: 2,
          hospitalEstabelecimentoId: 3,
          hospitalNome: "Instituto do Rim",
          convenioId: 55,
          convenioNome: "Ipasgo",
          numeroLote: "18029",
          arquivoXmlFaturamentoId: 100,
          arquivoXmlFinalId: 100,
          limpezaPorId: null,
          statusAuditoriaRegras: "conforme",
          totalDivergenciasRegras: 0,
          totalItensXml: 5,
          valorFaturadoInicial: "383.71",
          valorFaturadoFinal: "383.71",
          updatedAt: "2026-11-18T10:05:00.000Z",
        },
      ],
    });

    const res = await caller().resumoLotesSadtLimpeza({ hospitalEstabelecimentoId: 3 });
    expect(res.totalLotes).toBe(1);
    expect(res.totalGuiasSadtLimpeza).toBe(2);
    expect(res.valorTotalSadtLimpeza).toBeCloseTo(632.61, 2);
    expect(res.lotes[0]).toMatchObject({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      numeroLote: "18029",
      arquivoXmlFinalId: 100,
      possuiXmlDisponivelEnvio: true,
      xmlLimpoReconciliado: false,
      totalGuias: 2,
      guiasConformes: 1,
      guiasPendentesRegras: 1,
      contaIds: [1, 2],
    });
  });

  it("importa 1 único XML SADT limpo, concilia Limpeza + setor anterior + guia nova e destaca guia retirada do lote", async () => {
    const guiaEmLimpezaMantida = criarContaSadt(1, { numeroGuia: "26064200" });
    const guiaEmLimpezaRetirada = criarContaSadt(2, { numeroGuia: "26476238" });
    const guiaEmAuditoriaExterna = criarContaSadt(3, {
      numeroGuia: "26999111",
      setorAtual: "auditoria_externa",
      numeroLote: null,
      arquivoXmlFinalId: null,
    });

    const db = criarBancoMock([
      guiaEmLimpezaMantida,
      guiaEmLimpezaRetirada,
      guiaEmAuditoriaExterna,
    ]);

    mocks.parseXML.mockResolvedValue({
      success: true,
      procedimentos: [
        {
          codigo: "40304361",
          quantidade: 1,
          valorUnitario: 300,
          valorTotal: 300,
          guiaNumero: "26064200",
          numeroLote: "18029",
          pacienteNome: "Beneficiário 1",
          pacienteCarteirinha: "141738004",
          dataExecucao: new Date("2026-11-12T12:00:00Z"),
        },
        {
          codigo: "40304361",
          quantidade: 1,
          valorUnitario: 410,
          valorTotal: 410,
          guiaNumero: "26999111",
          numeroLote: "18029",
          pacienteNome: "Beneficiário Puxado",
          pacienteCarteirinha: "999888777",
          dataExecucao: new Date("2026-11-12T12:00:00Z"),
        },
        {
          codigo: "40304361",
          quantidade: 1,
          valorUnitario: 190,
          valorTotal: 190,
          guiaNumero: "27000555",
          numeroLote: "18029",
          pacienteNome: "Beneficiário Novo no XML",
          pacienteCarteirinha: "555444333",
          dataExecucao: new Date("2026-11-12T12:00:00Z"),
        },
      ],
    });

    const res = await caller().importarXmlLimpoLoteSadt({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      nomeArquivo: "sadt_lote_18029_limpo.xml",
      conteudoBase64: Buffer.from("<xml/>").toString("base64"),
      numeroLoteOrigem: "18029",
      arquivoXmlFinalIdOrigem: 100,
      contaIdsEsperadasLimpeza: [1, 2],
    });

    // Gravou apenas 1 único arquivo XML no cofre para as 3 guias
    expect(mocks.criarXml).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({
      sucesso: true,
      arquivoId: 777,
      numeroLote: "18029",
      totalGuiasXml: 3,
      qtdConciliadasLimpeza: 1,
      qtdPuxadasSetorAnterior: 1,
      qtdNovasCriadas: 1,
      valorTotalLote: 900,
    });

    // Destacou exatamente a guia #26476238 que estava no lote na Limpeza mas saiu do XML final
    expect(res.guiasForaDoXml).toHaveLength(1);
    expect(res.guiasForaDoXml[0]).toMatchObject({
      id: 2,
      numeroGuia: "26476238",
    });

    // A guia retirada permaneceu com arquivoXmlFinalId antigo (100), isolada do novo lote limpo (777)
    const estadoContas = db.estado().contas;
    expect(estadoContas.find((c) => c.id === 2)?.arquivoXmlFinalId).toBe(100);
    expect(
      estadoContas.filter((c) => c.arquivoXmlFinalId === 777 && c.setorAtual === "limpeza_prontuario")
    ).toHaveLength(3);
  });

  it("permite manter guia retirada na Limpeza (sem lote) ou devolver ao Faturamento com erro", async () => {
    const g1 = criarContaSadt(10, { numeroGuia: "GUIA-RET-1" });
    const g2 = criarContaSadt(11, { numeroGuia: "GUIA-RET-2" });
    const db = criarBancoMock([g1, g2]);

    await caller().tratarGuiasRetiradasLoteSadt({
      contaIds: [10],
      acao: "manter_limpeza_sem_lote",
      motivo: "Aguardando senha complementar p/ próxima remessa",
    });

    const aposManter = db.estado().contas.find((c) => c.id === 10)!;
    expect(aposManter.setorAtual).toBe("limpeza_prontuario");
    expect(aposManter.numeroLote).toBeNull();
    expect(aposManter.arquivoXmlFinalId).toBeNull();

    await caller().tratarGuiasRetiradasLoteSadt({
      contaIds: [11],
      acao: "devolver_faturamento",
      motivo: "Faltou autorização da guia no sistema do hospital",
    });

    const aposDevolver = db.estado().contas.find((c) => c.id === 11)!;
    expect(aposDevolver.setorAtual).toBe("faturamento");
    expect(aposDevolver.statusSetor).toBe("devolvido_erro");
    expect(aposDevolver.qtdRetrabalhos).toBe(1);
    expect(db.estado().erros).toHaveLength(1);
  });

  it("envia todas as guias conciliadas do Lote SADT juntas com 1 único protocolo sem enviar guia não conciliada", async () => {
    const limpa1 = criarContaSadt(1, {
      numeroGuia: "26064200",
      arquivoXmlFinalId: 777,
      statusAuditoriaRegras: "conforme",
      valorFaturadoFinal: "300.00",
    });
    const limpa2 = criarContaSadt(2, {
      numeroGuia: "26999111",
      arquivoXmlFinalId: 777,
      statusAuditoriaRegras: "conforme",
      valorFaturadoFinal: "410.00",
    });
    const retiradaArquivoAntigo = criarContaSadt(3, {
      numeroGuia: "26476238",
      arquivoXmlFinalId: 100,
      statusAuditoriaRegras: "conforme",
    });

    const db = criarBancoMock([limpa1, limpa2, retiradaArquivoAntigo]);

    const resEnvio = await caller().enviarLoteSadtConvenio({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      numeroLote: "18029",
      arquivoXmlFinalId: 777,
      contaIds: [1, 2],
      metodoEnvioConvenio: "manual",
      protocoloEnvio: "PROT-IPASGO-18029",
    });

    expect(resEnvio).toMatchObject({
      sucesso: true,
      numeroLote: "18029",
      protocoloEnvio: "PROT-IPASGO-18029",
      totalGuiasEnviadas: 2,
      valorTotalEnviado: 710,
    });

    const estadoFinal = db.estado().contas;
    expect(estadoFinal.find((c) => c.id === 1)).toMatchObject({
      setorAtual: "enviado_convenio",
      statusSetor: "concluido",
      protocoloEnvioConvenio: "PROT-IPASGO-18029",
    });
    expect(estadoFinal.find((c) => c.id === 2)).toMatchObject({
      setorAtual: "enviado_convenio",
      statusSetor: "concluido",
      protocoloEnvioConvenio: "PROT-IPASGO-18029",
    });
    // Guia retirada (arquivo 100) NÃO foi enviada junto!
    expect(estadoFinal.find((c) => c.id === 3)?.setorAtual).toBe("limpeza_prontuario");
  });

  it("exige confirmação e justificativa explícita caso o lote SADT possua guia divergente", async () => {
    const divergente = criarContaSadt(1, {
      arquivoXmlFinalId: 777,
      statusAuditoriaRegras: "divergente",
      totalDivergenciasRegras: 1,
    });
    const db = criarBancoMock([divergente]);

    await expect(
      caller().enviarLoteSadtConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "18029",
        arquivoXmlFinalId: 777,
      })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    expect(db.estado().contas[0].setorAtual).toBe("limpeza_prontuario");

    const ok = await caller().enviarLoteSadtConvenio({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      numeroLote: "18029",
      arquivoXmlFinalId: 777,
      permitirComDivergenciaRegra: true,
      justificativaDivergencia: "Autorizado contratualmente com aditivo vigente",
    });

    expect(ok.totalGuiasEnviadas).toBe(1);
    expect(db.estado().contas[0]).toMatchObject({
      setorAtual: "enviado_convenio",
      statusAuditoriaRegras: "revisado",
      totalDivergenciasRegras: 0,
    });
  });

  it("bloqueia perfil sem permissão de Limpeza/Recursos de importar ou enviar lote SADT", async () => {
    criarBancoMock([criarContaSadt(1, { arquivoXmlFinalId: 777 })], {
      perfil: {
        cargoSetor: "Recepcionista",
        setoresPermitidos: ["recepcao"],
        hospitaisPermitidos: [3],
        verRelatoriosGerenciais: false,
      },
    });

    await expect(
      caller().enviarLoteSadtConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "18029",
        arquivoXmlFinalId: 777,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

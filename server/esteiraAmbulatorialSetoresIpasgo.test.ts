import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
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
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: mocks.popular }));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { convenios, convenioCalendarioFechamento, credenciaisPortais, arquivos, faturamentoTiss } from "../drizzle/schema";

const usuario = { id: 71, role: "admin", name: "Auditor IPASGO Test", email: "auditor@example.test" };
const caller = () => fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);

function createSelectChain(rows: any[] = []) {
  return {
    where: vi.fn().mockImplementation(() => createSelectChain(rows)),
    limit: vi.fn().mockImplementation(() => createSelectChain(rows)),
    for: vi.fn().mockImplementation(() => createSelectChain(rows)),
    then: (resolve: any, reject?: any) => Promise.resolve(rows).then(resolve, reject),
  };
}

describe("Esteira Ambulatorial & Pronto Socorro — Regra IPASGO > R$ 800 e Setores Operacionais", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scope.exigirAcessoFabrica.mockResolvedValue(true);
    mocks.scope.exigirHospitalProprietario.mockResolvedValue(true);
    mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
    mocks.scope.autorizarLoteHospitalar.mockResolvedValue(true);
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    mocks.getConvenioById.mockResolvedValue({ id: 55, nome: "IPASGO SAUDE", estabelecimentoId: 3, registroAns: "417548" });
    mocks.criarXml.mockResolvedValue(101);
    mocks.confirmarXml.mockResolvedValue(undefined);
    mocks.popular.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("importação XML: guia IPASGO > R$ 800 vai obrigatoriamente para Auditoria Externa (status fila) mesmo com enviarDiretoSeConforme=true", async () => {
    const procsXml = [
      {
        guiaNumero: "GUIA-IPASGO-001",
        pacienteNome: "PACIENTE IPASGO ACIMA DE 800",
        pacienteCarteirinha: "987654321",
        senha: "SENHA-123",
        codigo: "40101010",
        descricao: "TOMOGRAFIA COMPUTADORIZADA",
        quantidade: 1,
        valorUnitario: 850.0,
        valorTotal: 850.0,
        tipoDespesa: "Procedimentos",
        dataExecucao: "2026-10-15",
        registroANS: "417548",
      },
    ];

    mocks.parseXML.mockResolvedValue({ success: true, procedimentos: procsXml });
    mocks.contexto.mockResolvedValue({ id: 55, nome: "IPASGO SAUDE" });
    mocks.validarGuia.mockResolvedValue({
      statusAuditoriaRegras: "conforme",
      totalDivergencias: 0,
      scoreRisco: 0,
      erros: [],
      divergenciasPadrao: [],
      resumoMotivoRetorno: null,
    });

    const contasInseridas: any[] = [];
    const financeirosInseridos: any[] = [];

    const mockDb = {
      execute: vi.fn().mockImplementation(async (query: any) => {
        return [[{ id: 1, codigoPrestador: "05562645000131" }], []];
      }),
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation((table: any) => {
          if (table === credenciaisPortais) {
            return createSelectChain([{ id: 1, estabelecimentoId: 3, convenioId: 55, registroAns: "417548", ativo: "sim" }]);
          }
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3, nome: "IPASGO SAUDE", registroAns: "417548" }]);
          }
          if (table === arquivos) {
            return createSelectChain([{ id: 101, estabelecimentoId: 3, convenioId: 55 }]);
          }
          if (table === faturamentoTiss) {
            return createSelectChain(financeirosInseridos);
          }
          return createSelectChain([]);
        }),
      })),
      insert: vi.fn().mockImplementation((table: any) => ({
        values: vi.fn().mockImplementation((val: any) => {
          if (table === faturamentoTiss) {
            if (Array.isArray(val)) financeirosInseridos.push(...val);
            else financeirosInseridos.push(val);
          } else {
            if (Array.isArray(val)) contasInseridas.push(...val);
            else contasInseridas.push(val);
          }
          return [{ insertId: 501 }];
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
        }),
      }),
      delete: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
      }),
      transaction: vi.fn().mockImplementation(async (cb: any) => cb(mockDb)),
    };

    mocks.getDb.mockResolvedValue(mockDb);

    const input = {
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      convenioNome: "IPASGO SAUDE",
      nomeArquivo: "lote_ipasgo_sadt.xml",
      conteudoBase64: Buffer.from("<xml>test</xml>").toString("base64"),
      tipoAtendimento: "ambulatorio_sadt" as const,
      enviarDiretoSeConforme: true, confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "EXT-SYN-778899",
    };

    const res = await caller().importarLoteAmbulatorialXml(input);

    expect(res.sucesso).toBe(true);
    expect(res.totalCriadas).toBe(1);

    const contaCriada = contasInseridas.find(
      (c) => c.nomePaciente === "PACIENTE IPASGO ACIMA DE 800"
    );
    expect(contaCriada).toBeDefined();
    expect(contaCriada.setorAtual).toBe("auditoria_externa");
    expect(contaCriada.statusSetor).toBe("fila");
    expect(contaCriada.ultimoMotivoRetorno).toContain("Auditoria Externa Obrigatória IPASGO");
  });

  it("importação XML: guia IPASGO <= R$ 800 vai para enviado_convenio quando enviarDiretoSeConforme=true", async () => {
    const procsXml = [
      {
        guiaNumero: "GUIA-IPASGO-002",
        pacienteNome: "PACIENTE IPASGO PEQUENO VALOR",
        pacienteCarteirinha: "123456789",
        senha: "SENHA-123",
        codigo: "40101010",
        descricao: "HEMOGRAMA COMPLETO",
        quantidade: 1,
        valorUnitario: 120.0,
        valorTotal: 120.0, // <= 800
        tipoDespesa: "Procedimentos",
        dataExecucao: "2026-10-15",
        registroANS: "417548",
      },
    ];

    mocks.parseXML.mockResolvedValue({ success: true, procedimentos: procsXml });
    mocks.contexto.mockResolvedValue({ id: 55, nome: "IPASGO SAUDE" });
    mocks.validarGuia.mockResolvedValue({
      statusAuditoriaRegras: "conforme",
      totalDivergencias: 0,
      scoreRisco: 0,
      erros: [],
      divergenciasPadrao: [],
      resumoMotivoRetorno: null,
    });

    const contasInseridas: any[] = [];
    const financeirosInseridos: any[] = [];

    const mockDb = {
      execute: vi.fn().mockImplementation(async () => [[{ id: 1, codigoPrestador: "05562645000131" }], []]),
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation((table: any) => {
          if (table === credenciaisPortais) {
            return createSelectChain([{ id: 1, estabelecimentoId: 3, convenioId: 55, registroAns: "417548", ativo: "sim" }]);
          }
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3, nome: "IPASGO SAUDE", registroAns: "417548" }]);
          }
          if (table === arquivos) {
            return createSelectChain([{ id: 101, estabelecimentoId: 3, convenioId: 55 }]);
          }
          if (table === faturamentoTiss) {
            return createSelectChain(financeirosInseridos);
          }
          return createSelectChain([]);
        }),
      })),
      insert: vi.fn().mockImplementation((table: any) => ({
        values: vi.fn().mockImplementation((val: any) => {
          if (table === faturamentoTiss) {
            if (Array.isArray(val)) financeirosInseridos.push(...val);
            else financeirosInseridos.push(val);
          } else {
            if (Array.isArray(val)) contasInseridas.push(...val);
            else contasInseridas.push(val);
          }
          return [{ insertId: 502 }];
        }),
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
        }),
      }),
      delete: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
      }),
      transaction: vi.fn().mockImplementation(async (cb: any) => cb(mockDb)),
    };

    mocks.getDb.mockResolvedValue(mockDb);

    const input = {
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      convenioNome: "IPASGO SAUDE",
      nomeArquivo: "lote_ipasgo_pequeno.xml",
      conteudoBase64: Buffer.from("<xml>test</xml>").toString("base64"),
      tipoAtendimento: "ambulatorio_sadt" as const,
      enviarDiretoSeConforme: true, confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "EXT-SYN-778899",
    };

    const res = await caller().importarLoteAmbulatorialXml(input);
    expect(res.sucesso).toBe(true);

    const contaCriada = contasInseridas.find(
      (c) => c.nomePaciente === "PACIENTE IPASGO PEQUENO VALOR"
    );
    expect(contaCriada).toBeDefined();
    expect(contaCriada.setorAtual).toBe("enviado_convenio");
    expect(contaCriada.statusSetor).toBe("concluido");
  });

});

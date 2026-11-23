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
    mocks.getConvenioById.mockResolvedValue({ id: 55, nome: "IPASGO SAUDE", estabelecimentoId: 3, registroAns: "359017" });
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
        registroANS: "359017",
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
            return createSelectChain([{ id: 1, estabelecimentoId: 3, convenioId: 55, registroAns: "359017", ativo: "sim" }]);
          }
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3, nome: "IPASGO SAUDE", registroAns: "359017" }]);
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
      enviarDiretoSeConforme: true,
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
        registroANS: "359017",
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
            return createSelectChain([{ id: 1, estabelecimentoId: 3, convenioId: 55, registroAns: "359017", ativo: "sim" }]);
          }
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3, nome: "IPASGO SAUDE", registroAns: "359017" }]);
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
      enviarDiretoSeConforme: true,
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

  it("transicionarSetor: bloqueia envio direto para limpeza_prontuario de guia IPASGO > 800 que não passou pela auditoria externa", async () => {
    const contaIpasgo800 = {
      id: 999,
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      convenioNome: "IPASGO SAUDE",
      numeroGuia: "GUIA-IPASGO-999",
      nomePaciente: "PACIENTE BLOQUEADO SEM AUDITOR",
      tipoAtendimento: "pronto_socorro",
      setorAtual: "faturamento",
      statusSetor: "fila",
      valorFaturadoInicial: "1200.00",
      valorFaturadoFinal: "1200.00",
      faturistaId: 71,
      faturistaNome: "Faturista",
      entradaSetorAtualEm: new Date(),
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation((table: any) => {
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3 }]);
          }
          if (table === convenioCalendarioFechamento) {
            return createSelectChain([]);
          }
          return createSelectChain([contaIpasgo800]);
        }),
      })),
      execute: vi.fn().mockImplementation(async (query: any) => {
        return [[], []];
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue([{ insertId: 1 }]),
      }),
    };

    mocks.getDb.mockResolvedValue(mockDb);

    await expect(
      caller().transicionarSetor({
        contaIds: [999],
        setorDestino: "limpeza_prontuario",
        statusDestino: "fila",
      })
    ).rejects.toThrow(
      /A conta\/guia.*IPASGO possui valor de R\$ 1200\.00.*deve obrigatoriamente passar pelo setor de Auditoria Externa/
    );
  });

  it("transicionarSetor: permite avançar para limpeza_prontuario a partir de auditoria_externa registrando o auditor", async () => {
    const contaIpasgo800 = {
      id: 999,
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      convenioNome: "IPASGO SAUDE",
      numeroGuia: "GUIA-IPASGO-999",
      nomePaciente: "PACIENTE LIBERADO PELO AUDITOR",
      tipoAtendimento: "pronto_socorro",
      setorAtual: "auditoria_externa", // Já está na auditoria externa!
      statusSetor: "fila",
      valorFaturadoInicial: "1200.00",
      valorFaturadoFinal: "1200.00",
      faturistaId: 71,
      faturistaNome: "Faturista",
      entradaSetorAtualEm: new Date(),
    };

    const mockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockImplementation((table: any) => {
          if (table === convenios) {
            return createSelectChain([{ id: 55, estabelecimentoId: 3 }]);
          }
          if (table === convenioCalendarioFechamento) {
            return createSelectChain([]);
          }
          return createSelectChain([contaIpasgo800]);
        }),
      })),
      execute: vi.fn().mockResolvedValue([[], []]),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue([{ insertId: 1 }]),
      }),
    };

    mocks.getDb.mockResolvedValue(mockDb);

    const res = await caller().transicionarSetor({
      contaIds: [999],
      setorDestino: "limpeza_prontuario",
      statusDestino: "fila",
      auditorExternoNome: "Dr. Roberto Costa - Auditor IPASGO",
      observacao: "Conferido e aprovado pelo auditor do convênio.",
    });

    expect(res.sucesso).toBe(true);
    expect(res.mensagem).toContain("1 conta(s) movimentada(s) com sucesso");
  });
});

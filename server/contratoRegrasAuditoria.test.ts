import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
vi.mock("./recursoGlosaPermissions", () => ({
  exigirConvenioDoEstabelecimento: vi.fn().mockResolvedValue(undefined),
  exigirAcessoEstabelecimento: vi.fn().mockResolvedValue(undefined),
}));
import {
  avaliarGlosaContraRegraContratual,
  avaliarItemXmlContraRegraContratual,
  construirRegraPadrao,
  ehFimDeSemanaIso,
  estaNoHorarioNoturno,
  inferirRegrasAuditoriaDeTextoContrato,
  clonarRegrasParaNovaVigencia,
  obterRegraAuditoriaPorConvenioHospital,
  obterRegrasAuditoriaContrato,
  salvarRegrasAuditoriaContrato,
  verificarElegibilidadeAcrescimoUrgencia,
} from "./contratoRegrasAuditoriaService";
import {
  carregarContextoRegrasConvenioAmbulatorial,
  validarGuiaAmbulatorial,
} from "./services/esteiraAmbulatorialService";
import {
  catalogoBrasindiceSimpro,
  contratosConvenios,
  contratosConveniosDocumentos,
  contratoRegrasAuditoria,
  convenios,
  itensRegraNegocio,
  regrasNegocio,
  tabelasPreco,
  xmlItensAuditoriaTiss,
  estabelecimentos,
} from "../drizzle/schema";

describe("contratoRegrasAuditoriaService — regras puras e inferência", () => {
  it("infere Mat/Med (PF/PMC/PMVG + margens), prazo de envio e acréscimo de urgência de texto contratual", () => {
    const texto = `
      CLÁUSULA 4 - MEDICAMENTOS E MATERIAIS:
      Os medicamentos serão remunerados pela tabela Brasíndice Preço de Fábrica (PF) com deflator de 10%.
      Os materiais hospitalares observarão tabela Simpro +38% sobre o Preço de Fábrica.
      CLÁUSULA 7 - PRAZO DE ENVIO DAS CONTAS:
      O hospital deverá realizar o envio das contas e arquivos XML em até 60 dias após a alta do paciente.
      O pagamento pela operadora ocorrerá em 30 dias após entrega do protocolo.
      CLÁUSULA 9 - URGÊNCIA E EMERGÊNCIA:
      Haverá acréscimo de 30% nos casos de urgência e emergência ou atendimento em horário noturno das 22h00 às 07h00 e finais de semana.
    `;

    const regra = inferirRegrasAuditoriaDeTextoContrato({
      contratoId: 10,
      estabelecimentoId: 1,
      convenioId: 2,
      textosDocumentos: [texto],
    });

    expect(regra.origemConfiguracao).toBe("inferido_pdf");
    expect(regra.matMedBasePreco).toBe("pf");
    expect(regra.brasindiceMargemDeflator).toBe(-10);
    expect(regra.simproMargemDeflator).toBe(38);
    expect(regra.prazoEnvioDias).toBe(60);
    expect(regra.permiteAcrescimoUrgencia).toBe("sim");
    expect(regra.percentualAcrescimoUrgencia).toBe(30);
    expect(regra.horaInicioNoturno).toBe("22:00");
    expect(regra.horaFimNoturno).toBe("07:00");
  });

  it("respeita vedação explícita de acréscimo de urgência e detecta PMVG", () => {
    const regra = inferirRegrasAuditoriaDeTextoContrato({
      contratoId: 11,
      estabelecimentoId: 1,
      convenioId: 3,
      textosDocumentos: [
        "Medicamentos oncológicos base PMVG. Fica expressamente vedado acréscimo de urgência ou adicional noturno.",
      ],
    });

    expect(regra.matMedBasePreco).toBe("pmvg");
    expect(regra.permiteAcrescimoUrgencia).toBe("nao");
  });

  it("avalia corretamente janela noturna que cruza meia-noite e finais de semana em UTC", () => {
    expect(estaNoHorarioNoturno("22:00", "22:00", "07:00")).toBe(true);
    expect(estaNoHorarioNoturno("23:45", "22:00", "07:00")).toBe(true);
    expect(estaNoHorarioNoturno("06:59:59", "22:00", "07:00")).toBe(true);
    expect(estaNoHorarioNoturno("07:00", "22:00", "07:00")).toBe(false);
    expect(estaNoHorarioNoturno("14:30", "22:00", "07:00")).toBe(false);

    // 2026-11-14 é sábado, 2026-11-15 é domingo, 2026-11-13 é sexta
    expect(ehFimDeSemanaIso("2026-11-14")).toBe(true);
    expect(ehFimDeSemanaIso("2026-11-15")).toBe(true);
    expect(ehFimDeSemanaIso("2026-11-13")).toBe(false);
  });

  it("não aplica adicional clínico de 30% de urgência sobre Materiais/Medicamentos (tabelas 19/20)", () => {
    const regra = {
      ...construirRegraPadrao({ contratoId: 1, estabelecimentoId: 1, convenioId: 1 }),
      permiteAcrescimoUrgencia: "sim" as const,
      percentualAcrescimoUrgencia: 30,
    };
    const matMedUrg = verificarElegibilidadeAcrescimoUrgencia(
      {
        codigoItem: "000123",
        codigoTabela: "20",
        tipoItem: "medicamento",
        dataExecucao: "2026-11-14",
        metadados: { caraterAtendimento: "2", horaInicial: "23:30", codigoTabela: "20" },
      },
      regra
    );
    expect(matMedUrg.elegivel).toBe(false);

    const procUrg = verificarElegibilidadeAcrescimoUrgencia(
      {
        codigoItem: "10101012",
        codigoTabela: "22",
        tipoItem: "procedimento",
        dataExecucao: "2026-11-14",
        metadados: { caraterAtendimento: "2", horaInicial: "23:30", codigoTabela: "22" },
      },
      regra
    );
    expect(procUrg.elegivel).toBe(true);
    expect(procUrg.fatorEsperado).toBe(1.3);
  });
});

describe("avaliarItemXmlContraRegraContratual — XML x Contrato (Urgência, Prazo e Mat/Med)", () => {
  const regraUrgencia60d = {
    ...construirRegraPadrao({ contratoId: 1, estabelecimentoId: 1, convenioId: 1 }),
    permiteAcrescimoUrgencia: "sim" as const,
    percentualAcrescimoUrgencia: 30,
    prazoEnvioDias: 60,
    alertaPreventivoPercentual: 80,
  };

  it("evita falso positivo de acima_contrato quando acréscimo de +30% permitido foi cobrado no XML", () => {
    const aval = avaliarItemXmlContraRegraContratual({
      codigoItem: "10101012",
      descricaoItem: "Consulta PS",
      quantidade: 1,
      valorUnitarioXml: 195,
      valorTotalXml: 195,
      dataExecucao: "2026-10-10",
      senha: "S1",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 150,
        descricao: "Consulta",
        fonteTexto: "Tabela Portal #1",
      },
      metadadosTiss: {
        caraterAtendimento: "2",
        horaInicial: "23:10",
        reducaoAcrescimo: 1.3,
        dataFinalFaturamento: "2026-10-10",
        dataRegistroTransacao: "2026-10-20",
      },
      regra: regraUrgencia60d,
    });

    expect(aval.statusCobranca).toBe("conforme");
    expect(aval.acrescimoUrgenciaAplicado).toBe(true);
    expect(aval.oportunidadeAcrescimoUrgencia).toBe(false);
    expect(aval.valorTotalContrato).toBe(195);
    expect(aval.diferencaTotal).toBe(0);
    expect(aval.prazoEnvio?.status).toBe("dentro_prazo");
  });

  it("detecta acréscimo de urgência NÃO cobrado como oportunidade de receita no XML", () => {
    const aval = avaliarItemXmlContraRegraContratual({
      codigoItem: "10101012",
      descricaoItem: "Consulta Noturna",
      quantidade: 2,
      valorUnitarioXml: 150,
      valorTotalXml: 300,
      dataExecucao: "2026-10-12",
      senha: "S2",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 150,
        descricao: "Consulta",
        fonteTexto: "Tabela Portal #1",
      },
      metadadosTiss: {
        caraterAtendimento: "2",
        horaInicial: "23:45",
        reducaoAcrescimo: 1,
        dataFinalFaturamento: "2026-10-12",
        dataRegistroTransacao: "2026-12-02", // 51 dias >= 48 (80% de 60) -> alerta preventivo
      },
      regra: regraUrgencia60d,
    });

    expect(aval.oportunidadeAcrescimoUrgencia).toBe(true);
    expect(aval.valorOportunidadeAcrescimo).toBe(90); // 2 * 45
    expect(aval.valorTotalContrato).toBe(390); // 2 * 195
    expect(aval.statusCobranca).toBe("subfaturado");
    expect(aval.prazoEnvio?.status).toBe("alerta_preventivo");
    expect(aval.prazoEnvio?.diasAposAlta).toBe(51);
  });

  it("detecta oportunidade de acréscimo de urgência mesmo quando não há preço base cadastrado (sem_tabela)", () => {
    const aval = avaliarItemXmlContraRegraContratual({
      codigoItem: "20102030",
      descricaoItem: "Atendimento emergência sem preço na tabela",
      quantidade: 1,
      valorUnitarioXml: 200,
      valorTotalXml: 200,
      dataExecucao: "2026-11-14", // Sábado
      senha: "S3",
      metadadosTiss: {
        horaInicial: "14:00",
        dataFinalFaturamento: "2026-11-14",
        dataRegistroTransacao: "2027-02-01", // 79 dias > 60 -> fora do prazo
      },
      regra: regraUrgencia60d,
    });

    expect(aval.statusCobranca).toBe("sem_tabela");
    expect(aval.oportunidadeAcrescimoUrgencia).toBe(true);
    expect(aval.valorOportunidadeAcrescimo).toBe(60);
    expect(aval.prazoEnvio?.status).toBe("fora_prazo");
    expect(aval.alertaRegra).toContain("Oportunidade");
    expect(aval.alertaRegra).toContain("fora do prazo");
  });
});

describe("avaliarGlosaContraRegraContratual — Defesa Automática de Glosas", () => {
  const regra = {
    ...construirRegraPadrao({ contratoId: 9, estabelecimentoId: 1, convenioId: 2 }),
    prazoEnvioDias: 60,
    permiteAcrescimoUrgencia: "sim" as const,
    percentualAcrescimoUrgencia: 30,
  };

  it("comprova intempestividade indevida pelos metadados TISS quando enviado dentro dos 60 dias", () => {
    const res = avaliarGlosaContraRegraContratual({
      codigoItem: "10101012",
      descricaoItem: "Consulta PS",
      numeroGuia: "G-100",
      quantidade: 1,
      valorFaturado: 150,
      valorPago: 0,
      valorGlosa: 150,
      dataExecucao: "2026-08-01",
      codigoGlosa: "3001",
      motivoGlosa: "Cobrança fora do prazo contratual",
      refContrato: "Contrato nº 2026/01",
      docRef: " (contrato.pdf)",
      prazoRecursoGlosa: "30 dias",
      metadadosTiss: {
        dataFinalFaturamento: "2026-08-05",
        dataRegistroTransacao: "2026-08-29", // 24 dias <= 60 dias
      },
      regra,
    });

    expect(res.classificacaoContrato).toBe("glosa_indevida_abaixo_contrato");
    expect(res.fundamentoRegraTipo).toBe("prazo_envio");
    expect(res.valorRecursoSugerido).toBe(150);
    expect(res.justificativaContratualSugerida).toContain("24 dia(s)");
    expect(res.justificativaContratualSugerida).toContain("60 dia(s)");
  });

  it("reconhece glosa procedente de prazo quando XML realmente excedeu o limite do contrato", () => {
    const res = avaliarGlosaContraRegraContratual({
      codigoItem: "10101012",
      descricaoItem: "Consulta",
      numeroGuia: "G-101",
      quantidade: 1,
      valorFaturado: 150,
      valorPago: 0,
      valorGlosa: 150,
      dataExecucao: "2026-06-01",
      codigoGlosa: "3001",
      motivoGlosa: "Envio fora do prazo estabelecido",
      refContrato: "Contrato nº 2026/01",
      docRef: "",
      prazoRecursoGlosa: "30 dias",
      metadadosTiss: {
        dataFinalFaturamento: "2026-06-01",
        dataRegistroTransacao: "2026-08-15", // 75 dias > 60
      },
      regra,
    });

    expect(res.classificacaoContrato).toBe("ajuste_contratual_legitimo");
    expect(res.fundamentoRegraTipo).toBe("prazo_envio");
    expect(res.valorRecursoSugerido).toBe(0);
  });

  it("contesta glosa sobre adicional de urgência com prova de horário noturno/urgência", () => {
    const res = avaliarGlosaContraRegraContratual({
      codigoItem: "10101012",
      descricaoItem: "Consulta Noturna",
      numeroGuia: "G-200",
      quantidade: 1,
      valorFaturado: 195,
      valorPago: 150,
      valorGlosa: 45,
      dataExecucao: "2026-10-05",
      motivoGlosa: "Glosa de acréscimo de horário especial / urgência",
      refContrato: "Contrato nº 2026/01",
      docRef: "",
      prazoRecursoGlosa: "30 dias",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 150,
        descricao: "Consulta",
        fonteTexto: "Tabela Portal #10",
      },
      metadadosTiss: {
        caraterAtendimento: "2",
        horaInicial: "23:15",
      },
      regra,
    });

    expect(res.classificacaoContrato).toBe("glosa_indevida_abaixo_contrato");
    expect(res.fundamentoRegraTipo).toBe("acrescimo_urgencia");
    expect(res.valorContratadoTabela).toBe(195);
    expect(res.valorRecursoSugerido).toBe(45);
    expect(res.justificativaContratualSugerida).toContain("+30%");
  });

  it("defende glosa de medicamento com citação exata do catálogo Brasíndice PF -10%", () => {
    const res = avaliarGlosaContraRegraContratual({
      codigoItem: "90001122",
      descricaoItem: "Medicamento Oncológico",
      numeroGuia: "G-300",
      quantidade: 2,
      valorFaturado: 90,
      valorPago: 70,
      valorGlosa: 20,
      dataExecucao: "2026-10-05",
      motivoGlosa: "Divergência de valor medicamento",
      refContrato: "Contrato nº 2026/01",
      docRef: "",
      prazoRecursoGlosa: "30 dias",
      catalogoMatMed: {
        origem: "catalogo_matmed",
        valorUnitarioBase: 45,
        descricao: "Medicamento Oncológico",
        fonteTexto: "Brasíndice Ed. 1050 (PF -10%; vigência 2026-09-01)",
        catalogoFonte: "brasindice",
        edicaoCatalogo: "1050",
        baseUtilizada: "pf",
        margemAplicadaPercentual: -10,
      },
      regra,
    });

    expect(res.classificacaoContrato).toBe("glosa_indevida_abaixo_contrato");
    expect(res.fundamentoRegraTipo).toBe("matmed_catalogo");
    expect(res.valorContratadoTabela).toBe(90);
    expect(res.valorRecursoSugerido).toBe(20);
    expect(res.justificativaContratualSugerida).toContain("Brasíndice Ed. 1050");
  });
});

describe("Integração DB & Esteira Ambulatorial (Etapa 3)", () => {
  function criarDbMock(dados: {
    contratos?: any[];
    documentos?: any[];
    regrasSalvas?: any[];
    tabelas?: any[];
    catalogo?: any[];
    convenios?: any[];
  }) {
    const store = {
      regrasSalvas: [...(dados.regrasSalvas ?? [])],
    };

    const makeChain = (rows: any[]) => {
      const resolved = Promise.resolve(rows);
      return Object.assign(resolved, {
        where: () => Object.assign(Promise.resolve(rows), {
          limit: async (n: number) => rows.slice(0, n),
          for: async () => rows,
          orderBy: () => Object.assign(Promise.resolve(rows), { limit: async (n: number) => rows.slice(0, n) }),
        }),
        limit: async (n: number) => rows.slice(0, n),
      });
    };

    const mockDb: any = {
      store,
      transaction: vi.fn(async (fn: any) => fn(mockDb)),
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === contratosConvenios) return makeChain(dados.contratos ?? []);
          if (table === contratosConveniosDocumentos) return makeChain(dados.documentos ?? []);
          if (table === contratoRegrasAuditoria) return makeChain(store.regrasSalvas);
          if (table === tabelasPreco) return makeChain(dados.tabelas ?? []);
          if (table === catalogoBrasindiceSimpro) return makeChain(dados.catalogo ?? []);
          if (table === convenios) return makeChain(dados.convenios?.map(c => ({ tipoTabelaMatMed: "hibrida", ...c })) ??
            (dados.contratos ?? []).map(c => ({ id: c.convenioId, tipoTabelaMatMed: "hibrida" })));
          if (table === estabelecimentos) return makeChain([{ uf: "GO" }]);
          if (table === regrasNegocio || table === itensRegraNegocio || table === xmlItensAuditoriaTiss) {
            return makeChain([]);
          }
          return makeChain([]);
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: async (val: any) => {
          if (table === contratoRegrasAuditoria) {
            store.regrasSalvas.push({ id: store.regrasSalvas.length + 1, ...val });
          }
          return [{ insertId: 1, affectedRows: 1 }];
        },
      })),
      update: vi.fn((table: unknown) => ({
        set: (val: any) => ({
          where: async () => {
            if (table === contratoRegrasAuditoria && store.regrasSalvas.length > 0) {
              Object.assign(store.regrasSalvas[0], val);
            }
            return [{ affectedRows: 1 }];
          },
        }),
      })),
    };
    return mockDb;
  }

  it("salva e recarrega regras estruturadas via CRUD de contrato_regras_auditoria", async () => {
    const db = criarDbMock({
      contratos: [{ id: 5, estabelecimentoId: 1, convenioId: 2, status: "ativo" }],
    });

    const inicial = await obterRegrasAuditoriaContrato(db, { contratoId: 5 });
    expect(inicial?.salvaNoBanco).toBe(false);
    expect(inicial?.origemConfiguracao).toBe("padrao_sistema");

    const salva = await salvarRegrasAuditoriaContrato(db, {
      contratoId: 5,
      matMedBasePreco: "pmc",
      brasindiceMargemDeflator: -5,
      simproMargemDeflator: 38,
      tnummMargemDeflator: 0,
      priorizarTabelaFixaSobreCatalogo: "sim",
      prazoEnvioDias: 45,
      alertaPreventivoPercentual: 80,
      permiteAcrescimoUrgencia: "sim",
      percentualAcrescimoUrgencia: 30,
      horaInicioNoturno: "22:00",
      horaFimNoturno: "07:00",
      horarioEspecialFds: "sim",
      aplicaAcrescimoEm: "honorarios_e_sadt",
      observacoesRegra: "Regra anual 2026",
    });

    expect(salva.salvaNoBanco).toBe(true);
    expect(salva.origemConfiguracao).toBe("manual");
    expect(salva.prazoEnvioDias).toBe(45);
    expect(salva.simproMargemDeflator).toBe(38);
  });

  it("esteira ambulatorial aplica Brasíndice/Simpro e não bloqueia urgência (+30%) autorizada em contrato", async () => {
    const db = criarDbMock({
      convenios: [{ id: 55, estabelecimentoId: 3, nome: "UNIMED TESTE", ativo: "sim" }],
      contratos: [
        {
          id: 99,
          estabelecimentoId: 3,
          convenioId: 55,
          status: "ativo",
          dataInicio: new Date("2026-01-01"),
          dataFim: new Date("2026-12-31"),
        },
      ],
      regrasSalvas: [
        {
          id: 1,
          contratoId: 99,
          estabelecimentoId: 3,
          convenioId: 55,
          matMedBasePreco: "pf",
          brasindiceMargemDeflator: "-10.00",
          simproMargemDeflator: "38.00",
          tnummMargemDeflator: "0.00",
          priorizarTabelaFixaSobreCatalogo: "sim",
          prazoEnvioDias: 60,
          alertaPreventivoPercentual: 80,
          permiteAcrescimoUrgencia: "sim",
          percentualAcrescimoUrgencia: "30.00",
          horaInicioNoturno: "22:00",
          horaFimNoturno: "07:00",
          horarioEspecialFds: "sim",
          aplicaAcrescimoEm: "honorarios_e_sadt",
          origemConfiguracao: "manual",
        },
      ],
      tabelas: [
        {
          id: 1,
          convenioId: 55,
          estabelecimentoId: 3,
          tipo: "procedimentos",
          codigo: "10101012",
          nome: "Consulta PS",
          valor: "150.00",
          vigenciaInicio: new Date("2026-01-01"),
          ativo: "sim",
        },
      ],
      catalogo: [
        {
          id: 10,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO", aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1060",
          codigo: "90001122",
          codigoTuss: "90001122",
          codigoEan: null,
          codigoTissTabela: "20",
          descricao: "Dipirona 1g",
          fatorFracionamento: "1.000000",
          valorPf: "10.0000",
          valorUnitarioPf: "10.0000",
          vigenciaInicio: new Date("2026-01-01"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    });

    const ctx = await carregarContextoRegrasConvenioAmbulatorial(db, {
      hospitalEstabId: 3,
      convenioId: 55,
      convenioNome: "UNIMED TESTE",
    });

    expect(ctx.regraAuditoria).toBeNull(); // R04: contexto sem data não escolhe regra atual
    const porData = await obterRegraAuditoriaPorConvenioHospital(db, { estabelecimentoId: 3, convenioId: 55, dataReferencia: "2026-10-10" });
    expect(porData?.permiteAcrescimoUrgencia).toBe("sim"); expect(porData?.brasindiceMargemDeflator).toBe(-10);

    // 1) Consulta urgência faturada com +30% (R$ 195) + Dipirona Brasíndice PF-10% (R$ 9,00) = CONFORME!
    const ok = await validarGuiaAmbulatorial(db, ctx, {
      numeroGuia: "G-OK",
      nomePaciente: "PACIENTE TESTE",
      carteiraBeneficiario: "123456789",
      senhaAutorizacao: "SENHA1",
      numeroGuiaOperadora: null,
      procedimentos: [
        {
          codigo: "10101012",
          codigoTabela: "22",
          descricao: "Consulta PS",
          quantidade: 1,
          valorUnitario: 195,
          valorTotal: 195,
          dataExecucao: new Date("2026-10-10T00:00:00Z"),
          crmMedico: "12345",
          caraterAtendimento: "2",
          horaInicial: "23:30",
          reducaoAcrescimo: 1.3,
          dataFinalFaturamento: "2026-10-10",
          dataRegistroTransacao: "2026-10-15",
        },
        {
          codigo: "90001122",
          codigoTabela: "20",
          tipoDespesa: "medicamento",
          descricao: "Dipirona 1g",
          quantidade: 1,
          valorUnitario: 9,
          valorTotal: 9,
          dataExecucao: new Date("2026-10-10T00:00:00Z"),
          crmMedico: "12345",
          dataFinalFaturamento: "2026-10-10",
          dataRegistroTransacao: "2026-10-15",
        },
      ],
      itensPadronizados: [
        { codigoItem: "10101012", descricaoItem: "Consulta PS", quantidade: 1, valorUnitario: 195, valorTotal: 195, convenioId: 55, dataExecucao: new Date("2026-10-10T00:00:00Z") },
        { codigoItem: "90001122", descricaoItem: "Dipirona 1g", quantidade: 1, valorUnitario: 9, valorTotal: 9, convenioId: 55, dataExecucao: new Date("2026-10-10T00:00:00Z") },
      ],
    });

    expect(ok.statusAuditoriaRegras).toBe("conforme");
    expect(ok.erros).toHaveLength(0);

    // 2) Consulta noturna sem cobrança do +30% + envio fora dos 60 dias -> detecta ambos alertas!
    const omissao = await validarGuiaAmbulatorial(db, ctx, {
      numeroGuia: "G-OMISSAO",
      nomePaciente: "PACIENTE TESTE",
      carteiraBeneficiario: "123456789",
      senhaAutorizacao: "SENHA2",
      numeroGuiaOperadora: null,
      procedimentos: [
        {
          codigo: "10101012",
          codigoTabela: "22",
          descricao: "Consulta PS Noturna",
          quantidade: 1,
          valorUnitario: 150,
          valorTotal: 150,
          dataExecucao: new Date("2026-08-01T00:00:00Z"),
          crmMedico: "12345",
          horaInicial: "23:00",
          dataFinalFaturamento: "2026-08-01",
          dataRegistroTransacao: "2026-10-15", // 75 dias > 60
        },
      ],
      itensPadronizados: [
        { codigoItem: "10101012", descricaoItem: "Consulta PS Noturna", quantidade: 1, valorUnitario: 150, valorTotal: 150, convenioId: 55, dataExecucao: new Date("2026-08-01T00:00:00Z") },
      ],
    });

    expect(omissao.statusAuditoriaRegras).toBe("divergente");
    expect(omissao.erros.some(e => e.descricaoErro.includes("acréscimo de urgência/horário especial não cobrado"))).toBe(true);
    expect(omissao.erros.some(e => e.descricaoErro.includes("fora do prazo contratual"))).toBe(true);
  });

  function criarDbVigenciasMock() {
    const store = {
      contratos: [
        {
          id: 5,
          estabelecimentoId: 3,
          convenioId: 55,
          numeroContrato: "CTR-2024",
          status: "inativo",
          dataInicio: new Date("2024-01-01T00:00:00Z"),
          dataFim: new Date("2024-12-31T00:00:00Z"),
        },
        {
          id: 10,
          estabelecimentoId: 3,
          convenioId: 55,
          numeroContrato: "CTR-2025",
          status: "renovado",
          dataInicio: new Date("2025-01-01T00:00:00Z"),
          dataFim: new Date("2025-12-31T00:00:00Z"),
        },
        {
          id: 20,
          estabelecimentoId: 3,
          convenioId: 55,
          numeroContrato: "CTR-2026",
          status: "ativo",
          dataInicio: new Date("2026-01-01T00:00:00Z"),
          dataFim: new Date("2026-12-31T00:00:00Z"),
        },
        {
          id: 30,
          estabelecimentoId: 3,
          convenioId: 56,
          numeroContrato: "CTR-SEM-REGRA",
          status: "ativo",
          dataInicio: new Date("2026-01-01T00:00:00Z"),
          dataFim: new Date("2026-12-31T00:00:00Z"),
        },
      ] as any[],
      regrasSalvas: [
        {
          id: 1,
          contratoId: 10,
          estabelecimentoId: 3,
          convenioId: 55,
          origemConfiguracao: "manual",
          matMedBasePreco: "pf",
          brasindiceMargemDeflator: "-10.00",
          simproMargemDeflator: "20.00",
          tnummMargemDeflator: "0.00",
          priorizarTabelaFixaSobreCatalogo: "sim",
          prazoEnvioDias: 30,
          alertaPreventivoPercentual: 80,
          permiteAcrescimoUrgencia: "sim",
          percentualAcrescimoUrgencia: "30.00",
          horaInicioNoturno: "22:00",
          horaFimNoturno: "07:00",
          horarioEspecialFds: "sim",
          aplicaAcrescimoEm: "honorarios_e_sadt",
          observacoesRegra: "Regra 2025",
        },
        {
          id: 2,
          contratoId: 20,
          estabelecimentoId: 3,
          convenioId: 55,
          origemConfiguracao: "manual",
          matMedBasePreco: "pmc",
          brasindiceMargemDeflator: "-5.00",
          simproMargemDeflator: "35.00",
          tnummMargemDeflator: "0.00",
          priorizarTabelaFixaSobreCatalogo: "sim",
          prazoEnvioDias: 60,
          alertaPreventivoPercentual: 85,
          permiteAcrescimoUrgencia: "sim",
          percentualAcrescimoUrgencia: "30.00",
          horaInicioNoturno: "22:00",
          horaFimNoturno: "07:00",
          horarioEspecialFds: "sim",
          aplicaAcrescimoEm: "honorarios_e_sadt",
          observacoesRegra: "Regra 2026",
        },
      ] as any[],
    };

    const dialect = new MySqlDialect();
    const filtrarRows = (_table: unknown, rows: any[], cond: any) => {
      if (!cond) return rows;
      const { sql, params } = dialect.sqlToQuery(cond);
      // Este double só usa eq/AND; um predicado novo não pode silenciosamente ampliar o escopo.
      const termos = sql.replace(/[()]/g, "").trim().split(/\s+and\s+/i);
      const colunas = termos.map((termo) => {
        const match = /^(?:`[a-zA-Z0-9_]+`\.)?`([a-zA-Z0-9_]+)`\s*=\s*\?$/.exec(termo.trim());
        if (!match) throw new Error(`Predicado não suportado na fixture de vigências: ${sql}`);
        return match[1];
      });
      if (colunas.length !== params.length) throw new Error("Parâmetros Drizzle divergentes na fixture de vigências");
      return rows.filter((row) => colunas.every((coluna, indice) => {
        const camel = coluna.replace(/_([a-z])/g, (_: string, letra: string) => letra.toUpperCase());
        return (row[camel] !== undefined ? row[camel] : row[coluna]) === params[indice];
      }));
    };

    const makeChain = (table: unknown, rows: any[]) => {
      const resolved = Promise.resolve(rows);
      return Object.assign(resolved, {
        where: (cond: any) => {
          const filtered = filtrarRows(table, rows, cond);
          const sliceChain = (n: number) =>
            Object.assign(Promise.resolve(filtered.slice(0, n)), {
              for: async () => filtered.slice(0, n),
            });
          return Object.assign(Promise.resolve(filtered), {
            for: async () => filtered,
            limit: (n: number) => sliceChain(n),
            orderBy: () =>
              Object.assign(Promise.resolve(filtered), {
                limit: (n: number) => sliceChain(n),
              }),
          });
        },
        limit: async (n: number) => rows.slice(0, n),
      });
    };

    const vigDb: any = {
      store,
      transaction: vi.fn(async (fn: any) => fn(vigDb)),
      select: vi.fn(() => ({
        from: (table: unknown) => {
          if (table === contratosConvenios) return makeChain(table, store.contratos);
          if (table === contratoRegrasAuditoria) return makeChain(table, store.regrasSalvas);
          if (table === convenios) return makeChain(table, [{ id: 55, tipoTabelaMatMed: "hibrida" }, { id: 56, tipoTabelaMatMed: "hibrida" }]);
          return makeChain(table, []);
        },
      })),
      insert: vi.fn((table: unknown) => ({
        values: async (val: any) => {
          if (table === contratoRegrasAuditoria) {
            store.regrasSalvas.push({ id: store.regrasSalvas.length + 1, ...val });
          }
          return [{ insertId: store.regrasSalvas.length || 1, affectedRows: 1 }];
        },
      })),
      update: vi.fn((table: unknown) => ({
        set: (val: any) => ({
          where: async (cond: any) => {
            if (table === contratoRegrasAuditoria) {
              const alvos = filtrarRows(table, store.regrasSalvas, cond);
              alvos.forEach((r) => Object.assign(r, val));
              return [{ affectedRows: alvos.length }];
            }
            return [{ affectedRows: 1 }];
          },
        }),
      })),
    };
    return vigDb;
  }

  it("seleciona regra retroativa pela dataReferencia entre contrato 2025 (renovado) e 2026 (ativo)", async () => {
    const db = criarDbVigenciasMock();

    const regra2025 = await obterRegraAuditoriaPorConvenioHospital(db, {
      estabelecimentoId: 3,
      convenioId: 55,
      dataReferencia: "2025-06-15",
    });
    expect(regra2025?.contratoId).toBe(10);
    expect(regra2025?.prazoEnvioDias).toBe(30);
    expect(regra2025?.brasindiceMargemDeflator).toBe(-10);

    const regra2026 = await obterRegraAuditoriaPorConvenioHospital(db, {
      estabelecimentoId: 3,
      convenioId: 55,
      dataReferencia: "2026-03-10",
    });
    expect(regra2026?.contratoId).toBe(20);
    expect(regra2026?.prazoEnvioDias).toBe(60);
    expect(regra2026?.matMedBasePreco).toBe("pmc");

    const regraAtual = await obterRegraAuditoriaPorConvenioHospital(db, {
      estabelecimentoId: 3,
      convenioId: 55,
    });
    expect(regraAtual).toBeNull(); // R04: ausência de data não pode selecionar futuro/atual
  });

  it("fixture de vigências aplica predicado Drizzle em where, inclusive for(update) sem limit", async () => {
    const db = criarDbVigenciasMock();
    const ctr30 = db.store.contratos.find((row: any) => row.id === 30);
    expect(await db.select().from(contratosConvenios).where(eq(contratosConvenios.id, 30))).toEqual([ctr30]);
    expect(await db.select().from(contratosConvenios).where(and(
      eq(contratosConvenios.id, 30), eq(contratosConvenios.estabelecimentoId, 3), eq(contratosConvenios.convenioId, 56),
    )).for("update")).toEqual([ctr30]);
    expect(await db.select().from(contratosConvenios).where(and(
      eq(contratosConvenios.id, 30), eq(contratosConvenios.convenioId, 55),
    ))).toEqual([]);
    expect(await db.select().from(contratoRegrasAuditoria).where(and(
      eq(contratoRegrasAuditoria.id, 2), eq(contratoRegrasAuditoria.contratoId, 20),
      eq(contratoRegrasAuditoria.estabelecimentoId, 3), eq(contratoRegrasAuditoria.convenioId, 55),
    )).for("update")).toEqual([db.store.regrasSalvas[1]]);
    expect(await db.select().from(contratoRegrasAuditoria).where(eq(contratoRegrasAuditoria.contratoId, 30))).toEqual([]);
    expect(await db.select().from(convenios).where(eq(convenios.id, 56))).toEqual([{ id: 56, tipoTabelaMatMed: "hibrida" }]);

    // Duplicatas devem continuar visíveis: corrigir a fixture não significa relaxar a unicidade do serviço.
    db.store.contratos.push({ ...ctr30 });
    expect(await db.select().from(contratosConvenios).where(eq(contratosConvenios.id, 30)).for("update")).toHaveLength(2);
    await expect(clonarRegrasParaNovaVigencia(db, {
      contratoOrigemId: 30, contratoDestinoId: 20, estabelecimentoId: 3, convenioId: 56, atualizadoPorId: 1,
    })).rejects.toThrow("Contrato 30 não encontrado ou ambíguo para clonagem de regras");
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("clonarRegrasParaNovaVigencia copia regras salvas para o novo contrato e ignora padrão genérico", async () => {
    const db = criarDbVigenciasMock();
    db.store.contratos.push({
      id: 21,
      estabelecimentoId: 3,
      convenioId: 55,
      numeroContrato: "CTR-2027",
      status: "ativo",
      dataInicio: new Date("2027-01-01T00:00:00Z"),
      dataFim: new Date("2027-12-31T00:00:00Z"),
    });

    const cloneOk = await clonarRegrasParaNovaVigencia(db, {
      contratoOrigemId: 20,
      contratoDestinoId: 21,
      estabelecimentoId: 3,
      convenioId: 55,
      atualizadoPorId: 1,
      atualizadoPorNome: "Gestor",
    });

    expect(cloneOk.copiadas).toBe(true);
    expect(cloneOk.regra?.contratoId).toBe(21);
    expect(cloneOk.regra?.matMedBasePreco).toBe("pmc");
    expect(cloneOk.regra?.simproMargemDeflator).toBe(35);
    expect(cloneOk.regra?.prazoEnvioDias).toBe(60);

    // #30 já pertence à fixture inicial; não inserir um segundo contrato com a mesma identidade.
    expect(db.store.contratos.filter((row: any) => row.id === 30)).toHaveLength(1);
    db.store.contratos.push(
      {
        id: 31,
        estabelecimentoId: 3,
        convenioId: 56,
        numeroContrato: "CTR-31",
        status: "ativo",
        dataInicio: new Date("2027-01-01T00:00:00Z"),
        dataFim: new Date("2027-12-31T00:00:00Z"),
      },
      {
        id: 99,
        estabelecimentoId: 9,
        convenioId: 55,
        numeroContrato: "CTR-OUTRO-HOSP",
        status: "ativo",
        dataInicio: new Date("2027-01-01T00:00:00Z"),
        dataFim: new Date("2027-12-31T00:00:00Z"),
      },
    );

    const cloneSemRegra = await clonarRegrasParaNovaVigencia(db, {
      contratoOrigemId: 30,
      contratoDestinoId: 31,
      estabelecimentoId: 3,
      convenioId: 56,
      atualizadoPorId: 1,
    });
    expect(cloneSemRegra.copiadas).toBe(false);
    expect(cloneSemRegra.regra).toBeNull();

    // Cross-hospital e cross-convênio bloqueados integralmente antes de gravar
    await expect(
      clonarRegrasParaNovaVigencia(db, {
        contratoOrigemId: 20,
        contratoDestinoId: 99,
        estabelecimentoId: 3,
        convenioId: 55,
        atualizadoPorId: 1,
      }),
    ).rejects.toThrow("Escopo divergente");

    await expect(
      clonarRegrasParaNovaVigencia(db, {
        contratoOrigemId: 20,
        contratoDestinoId: 31,
        estabelecimentoId: 3,
        convenioId: 55,
        atualizadoPorId: 1,
      }),
    ).rejects.toThrow("Escopo divergente");
  });
});

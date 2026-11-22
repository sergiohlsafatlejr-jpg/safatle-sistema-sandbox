import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import {
  avaliarItemXmlContraRegraContratual,
  construirRegraPadrao,
} from "./contratoRegrasAuditoriaService";
import { selecionarPrecosAplicaveis } from "./contratosPrecoAplicavel";
import { parsePlanilhaTabelaPrecoConvenio } from "./tabelasPrecoImportService";

function criarBufferWorkbook(
  abas: Array<{ nome: string; linhas: unknown[][] }>,
  bookType: "xlsx" | "xls" = "xlsx",
): Buffer {
  const wb = XLSX.utils.book_new();
  for (const aba of abas) {
    const ws = XLSX.utils.aoa_to_sheet(aba.linhas);
    XLSX.utils.book_append_sheet(wb, ws, aba.nome);
  }
  return XLSX.write(wb, { type: "buffer", bookType }) as Buffer;
}

describe("tabelasPrecoImportService — IPASGO, Vivacom e Seleção Multi-Convênio", () => {
  it("importa IPASGO Serviços Hospitalares com seleção de Categoria (A/B/C/D), código TUSS + Próprio e separação Diárias x Taxas", async () => {
    const buffer = criarBufferWorkbook([
      {
        nome: "SERVIÇOS HOSPITALARES",
        linhas: [
          [
            "CÓDIGO TUSS",
            "CÓDIGO PRÓPRIO",
            "DESCRIÇÃO DO SERVIÇO",
            "CATEGORIA A",
            "CATEGORIA B",
            "CATEGORIA C",
            "CATEGORIA D",
          ],
          ["60000635", "101001", "DIÁRIA DE APARTAMENTO STANDARD", 420.5, 380.0, 340.0, 300.0],
          ["60000775", "101020", "DIÁRIA DE UTI ADULTO TIPO II", 1150.0, 1020.0, 910.0, 800.0],
          ["60023104", "202010", "TAXA DE SALA CIRÚRGICA PORTE 3", 310.0, 285.0, 260.0, 230.0],
          ["60099999", "999999", "ITEM ISENTO SEM COBRANÇA", "---", "---", "---", "---"],
        ],
      },
    ]);

    const catA = await parsePlanilhaTabelaPrecoConvenio({
      buffer,
      formatoArquivo: "excel",
      tipoSelecionado: "diarias",
      categoriaHospitalIpasgo: "A",
      separarDiariasETaxas: true,
      vigenciaPadrao: "2026-09-01",
    });

    expect(catA.layoutDetectado).toBe("ipasgo_servicos_hospitalares");
    expect(catA.requerCategoriaIpasgo).toBe(true);
    expect(catA.itens).toHaveLength(3);
    expect(catA.contagemPorTipo.diarias).toBe(2);
    expect(catA.contagemPorTipo.taxas).toBe(1);

    expect(catA.itens[0].codigo).toBe("60000635");
    expect(catA.itens[0].codigoAlternativo).toBe("101001");
    expect(catA.itens[0].valor).toBe("420.50");
    expect(catA.itens[0].tipo).toBe("diarias");
    expect(catA.itens[2].tipo).toBe("taxas");

    const catC = await parsePlanilhaTabelaPrecoConvenio({
      buffer,
      formatoArquivo: "excel",
      tipoSelecionado: "diarias",
      categoriaHospitalIpasgo: "C",
      separarDiariasETaxas: true,
      vigenciaPadrao: "2026-09-01",
    });
    expect(catC.itens[0].valor).toBe("340.00");
    expect(catC.itens[2].valor).toBe("260.00");
  });

  it("importa IPASGO TGE pulando aba 0 vazia, lendo cabeçalho na linha 5 e exigindo modalidade explícita sem fallback ambulatorial", async () => {
    const buffer = criarBufferWorkbook([
      { nome: "CAPA VAZIA", linhas: [] },
      {
        nome: "TGE IPASGO",
        linhas: [
          ["INSTITUTO DE ASSISTÊNCIA DOS SERVIDORES PÚBLICOS DE GOIÁS - IPASGO"],
          ["TABELA GERAL DE PROCEDIMENTOS MÉDICOS - VIGÊNCIA 09/2026"],
          [],
          [],
          [
            "COD_PROCEDIMENTO",
            "COD_SECUNDARIO",
            "DESC_PROCEDIMENTO",
            "VALOR_AMBULATORIO",
            "VALOR_INTERNACAO",
            "QTD_AUXILIARES",
            "PORTE_ANESTESICO",
          ],
          ["31001017", "00010030", "APENDICECTOMIA VIDEOLAPAROSCOPICA", 890.0, 1240.0, 2, 5],
          ["10101012", "00000101", "CONSULTA EM CONSULTORIO", 135.0, 0, 0, 0],
        ],
      },
    ]);

    await expect(parsePlanilhaTabelaPrecoConvenio({ buffer, formatoArquivo: "excel", tipoSelecionado: "procedimentos",
      modalidadeProcedimentoIpasgo: "auto_hospitalar", vigenciaPadrao: "2026-09-01" })).rejects.toThrow("modalidade");
    const parsedAuto = await parsePlanilhaTabelaPrecoConvenio({
      buffer,
      formatoArquivo: "excel",
      tipoSelecionado: "procedimentos",
      modalidadeProcedimentoIpasgo: "internacao",
      vigenciaPadrao: "2026-09-01",
    });

    expect(parsedAuto.layoutDetectado).toBe("ipasgo_procedimentos_tge");
    expect(parsedAuto.abaUtilizada).toBe("TGE IPASGO");
    expect(parsedAuto.linhaCabecalho).toBe(5);
    expect(parsedAuto.itens).toHaveLength(1);
    expect(parsedAuto.itens[0].codigo).toBe("31001017");
    expect(parsedAuto.itens[0].codigoAlternativo).toBe("00010030");
    expect(parsedAuto.itens[0].valor).toBe("1240.00");
    expect(parsedAuto.itens[0].numeroAuxiliares).toBe(2);
    expect(parsedAuto.itens.some(i => i.codigo === "10101012")).toBe(false); // não cai em ambulatorial

    const parsedAmb = await parsePlanilhaTabelaPrecoConvenio({
      buffer,
      formatoArquivo: "excel",
      tipoSelecionado: "procedimentos",
      modalidadeProcedimentoIpasgo: "ambulatorial",
      vigenciaPadrao: "2026-09-01",
    });
    expect(parsedAmb.itens[0].valor).toBe("890.00");
  });

  it("importa Vivacom Diárias/Taxas e Honorários (.xls) extraindo data de vigência do banner da linha 1", async () => {
    const bufferHonorarios = criarBufferWorkbook(
      [
        {
          nome: "Plan1",
          linhas: [
            ["Maternidade Ela - Vigência a partir de 15/08/2026"],
            [
              "Código Procedimento",
              "Descrição Procedimento",
              "Valor Unit. Procedimento",
              "Valor Unit. Anestesia",
              "Qtd. Auxiliares",
            ],
            ["31309054", "PARTO CESARIANO", 1850.0, 620.0, 1],
            ["10101039", "CONSULTA EM PRONTO SOCORRO", 180.0, 0, 0],
          ],
        },
      ],
      "xls",
    );

    const parsedHon = await parsePlanilhaTabelaPrecoConvenio({
      buffer: bufferHonorarios,
      formatoArquivo: "excel",
      tipoSelecionado: "procedimentos",
    });

    expect(parsedHon.layoutDetectado).toBe("vivacom_procedimentos");
    expect(parsedHon.itens).toHaveLength(2);
    expect(parsedHon.itens[0].valor).toBe("1850.00");
    expect(parsedHon.itens[0].valorPorteAnestesico).toBe("620.00");
    expect(parsedHon.itens[0].vigenciaInicio.toISOString().slice(0, 10)).toBe("2026-08-15");

    const bufferDiarias = criarBufferWorkbook(
      [
        {
          nome: "Diarias",
          linhas: [
            [
              "CÓDIGO PROCEDIMENTO",
              "DESCRIÇÃO PROCEDIMENTO",
              "UNIDADE MEDIDA",
              "INÍCIO VIGÊNCIA",
              "VALOR ACORDADO",
            ],
            ["60000500", "DIÁRIA DE ENFERMARIA", "DIA", "01/07/2026", "295,00"],
            ["60025000", "TAXA DE OXIGÊNIO POR HORA", "HR", "01/07/2026", "18,50"],
          ],
        },
      ],
      "xls",
    );

    const parsedDia = await parsePlanilhaTabelaPrecoConvenio({
      buffer: bufferDiarias,
      formatoArquivo: "excel",
      tipoSelecionado: "diarias",
      separarDiariasETaxas: true,
    });
    expect(parsedDia.layoutDetectado).toBe("vivacom_diarias_taxas");
    expect(parsedDia.contagemPorTipo.diarias).toBe(1);
    expect(parsedDia.contagemPorTipo.taxas).toBe(1);
  });

  it("resolve preço por codigoAlternativo (código próprio IPASGO) e respeita convenios.tipoTabelaMatMed", () => {
    const selecionados = selecionarPrecosAplicaveis(
      [
        {
          id: 1,
          convenioId: 10,
          estabelecimentoId: 2,
          codigo: "60000635",
          codigoAlternativo: "101001",
          nome: "DIÁRIA DE APARTAMENTO",
          valor: "420.50",
          tipo: "diarias",
          porte: null,
          vigenciaInicio: new Date("2026-09-01T00:00:00Z"),
          ativo: "sim",
        },
      ],
      {
        estabelecimentoId: 2,
        convenioId: 10,
        codigos: ["101001"],
        dataReferencia: "2026-10-10",
      },
    );
    expect(selecionados).toHaveLength(1);
    expect(selecionados[0].valor).toBe("420.50");

    // Convênio configurado como "tabela_propria" ignora catálogo global Brasíndice/Simpro
    const regraPropria = construirRegraPadrao({
      contratoId: 1,
      estabelecimentoId: 2,
      convenioId: 10,
      tipoTabelaMatMed: "tabela_propria",
    });
    const avalPropria = avaliarItemXmlContraRegraContratual({
      codigoItem: "90112233",
      descricaoItem: "CEFTRIAXONA 1G",
      quantidade: 1,
      valorUnitarioXml: 22,
      valorTotalXml: 22,
      tipoItem: "medicamento",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 22,
        descricao: "CEFTRIAXONA 1G (Tabela Própria)",
        fonteTexto: "Tabela Própria Convênio",
      },
      catalogoMatMed: {
        origem: "catalogo_matmed",
        valorUnitarioBase: 15,
        descricao: "CEFTRIAXONA 1G (Brasíndice)",
        fonteTexto: "Brasíndice Ed. 1102",
        catalogoFonte: "brasindice",
      },
      regra: regraPropria,
    });
    expect(avalPropria.origemPreco).toBe("tabela_portal");
    expect(avalPropria.valorTotalContrato).toBe(22);
    expect(avalPropria.statusCobranca).toBe("conforme");

    // Convênio configurado como "brasindice_simpro" usa Base Global para Mat/Med, mantendo Tabela Própria para Procedimentos!
    const regraGlobal = construirRegraPadrao({
      contratoId: 1,
      estabelecimentoId: 2,
      convenioId: 10,
      tipoTabelaMatMed: "brasindice_simpro",
    });
    const avalMatMedGlobal = avaliarItemXmlContraRegraContratual({
      codigoItem: "90112233",
      descricaoItem: "CEFTRIAXONA 1G",
      quantidade: 1,
      valorUnitarioXml: 15,
      valorTotalXml: 15,
      tipoItem: "medicamento",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 22,
        descricao: "Tabela Antiga",
        fonteTexto: "Tabela Própria",
      },
      catalogoMatMed: {
        origem: "catalogo_matmed",
        valorUnitarioBase: 15,
        descricao: "CEFTRIAXONA 1G",
        fonteTexto: "Brasíndice Ed. 1102 (PF 0%)",
        catalogoFonte: "brasindice",
      },
      regra: regraGlobal,
    });
    expect(avalMatMedGlobal.origemPreco).toBe("catalogo_matmed");
    expect(avalMatMedGlobal.valorTotalContrato).toBe(15);

    const avalProcNoModoGlobal = avaliarItemXmlContraRegraContratual({
      codigoItem: "31001017",
      descricaoItem: "APENDICECTOMIA",
      quantidade: 1,
      valorUnitarioXml: 1240,
      valorTotalXml: 1240,
      tipoItem: "procedimento",
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 1240,
        descricao: "APENDICECTOMIA (TGE)",
        fonteTexto: "Tabela Própria TGE",
      },
      regra: regraGlobal,
    });
    expect(avalProcNoModoGlobal.origemPreco).toBe("tabela_portal");
    expect(avalProcNoModoGlobal.valorTotalContrato).toBe(1240);
  });
});

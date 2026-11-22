import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { CatalogoBrasindiceSimpro } from "../drizzle/schema";
import {
  calcularValorUnitarioReferenciaMatMed,
  inferirFontePorCodigoTabelaTiss,
  isMissingCatalogoTissTableError,
  listarCatalogoBrasindiceSimpro,
  normalizarDataCatalogo,
  parseArquivoCatalogoBrasindiceSimpro,
  parseDecimalFlexible,
  resumoCatalogoBrasindiceSimpro,
  selecionarReferenciaMatMedAplicavel,
  substituirXmlItensAuditoriaTissPorArquivo,
} from "./catalogoBrasindiceSimproService";

function criarItemCatalogo(overrides: Partial<CatalogoBrasindiceSimpro>): CatalogoBrasindiceSimpro {
  return {
    id: 1,
    estabelecimentoId: null,
    fonte: "brasindice",
    tipoItem: "medicamento",
    edicao: "1040",
    codigo: "000100",
    codigoTuss: "90001000",
    codigoEan: "7891000100001",
    codigoTissTabela: "20",
    descricao: "MEDICAMENTO TESTE",
    laboratorio: "LAB A",
    apresentacao: "AMP 5ML CX 10",
    unidade: "AMP",
    fatorFracionamento: "10.000000",
    valorPf: "200.0000",
    valorPmc: "260.0000",
    valorPmvg: null,
    valorUnitarioPf: "20.0000",
    valorUnitarioPmc: "26.0000",
    valorUnitarioPmvg: null,
    vigenciaInicio: new Date("2026-01-01T12:00:00.000Z"),
    vigenciaFim: null,
    ativo: "sim",
    origemArquivo: null,
    importadoPorId: null,
    importadoPorNome: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("catalogoBrasindiceSimproService", () => {
  it("converte números BR/US e datas (ISO, DD/MM/AAAA e serial Excel)", () => {
    expect(parseDecimalFlexible("R$ 1.234,56")?.toString()).toBe("1234.56");
    expect(parseDecimalFlexible("0,70")?.toString()).toBe("0.7");
    expect(parseDecimalFlexible("45.8901")?.toString()).toBe("45.8901");

    expect(normalizarDataCatalogo("15/04/2026")).toBe("2026-04-15");
    expect(normalizarDataCatalogo("2026-04-15")).toBe("2026-04-15");
    expect(normalizarDataCatalogo(46127)).toBe("2026-04-15");
  });

  it("importa CSV com cabeçalhos em português, acentos e calcula valor unitário por fracionamento", () => {
    const csv = [
      "\uFEFFCódigo;Código TUSS;EAN;Descrição;Laboratório;Unidade;Fator Fracionamento;PF;PMC",
      "001122;90112233;7890001122334;CEFTRIAXONA 1G FA;EMS;FA;8;R$ 100,00;R$ 138,00",
      "009988;;;;;;;12,50;",
    ].join("\n");

    const parsed = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: Buffer.from(csv, "utf8").toString("base64"),
      nomeArquivo: "brasindice_1042.csv",
      fonte: "brasindice",
      edicao: "1042",
      vigenciaInicio: "2026-04-01",
    });

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(1);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigo).toBe("001122");
    expect(parsed.itens[0].codigoTuss).toBe("90112233");
    expect(parsed.itens[0].codigoTissTabela).toBe("20");
    expect(parsed.itens[0].valorPf).toBe("100.0000");
    expect(parsed.itens[0].valorUnitarioPf).toBe("12.5000");
    expect(parsed.itens[0].valorUnitarioPmc).toBe("17.2500");
  });

  it("importa arquivo Excel (.xlsx) para Simpro preservando tipo material e vigência", () => {
    const ws = XLSX.utils.json_to_sheet([
      {
        codigo: "SIMP-900",
        tuss: "70900111",
        descricao: "CATETER VENOSO PERIFERICO 20G",
        unidade: "UN",
        fator: 50,
        pf: "250.00",
        pmvg: "210.00",
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Simpro");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const parsed = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: buffer.toString("base64"),
      nomeArquivo: "simpro_2026_05.xlsx",
      fonte: "simpro",
      edicao: "2026-05",
      vigenciaInicio: "2026-05-01",
      vigenciaFim: "2026-05-31",
      tipoItemPadrao: "material",
    });

    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigoTissTabela).toBe("18");
    expect(parsed.itens[0].valorUnitarioPf).toBe("5.0000");
    expect(parsed.itens[0].valorUnitarioPmvg).toBe("4.2000");
    expect(parsed.itens[0].vigenciaFim).toBe("2026-05-31");
  });

  it("resolve vigência temporal, override do hospital > global, tabela TISS e margem/deflator", () => {
    const candidatos: CatalogoBrasindiceSimpro[] = [
      criarItemCatalogo({
        id: 10,
        edicao: "1040",
        vigenciaInicio: new Date("2026-01-01T12:00:00.000Z"),
        vigenciaFim: new Date("2026-02-28T12:00:00.000Z"),
        valorUnitarioPf: "10.0000",
      }),
      criarItemCatalogo({
        id: 20,
        edicao: "1041",
        vigenciaInicio: new Date("2026-03-01T12:00:00.000Z"),
        vigenciaFim: null,
        valorUnitarioPf: "12.0000",
      }),
      criarItemCatalogo({
        id: 30,
        estabelecimentoId: 7,
        edicao: "1041-HOSP",
        vigenciaInicio: new Date("2026-03-01T12:00:00.000Z"),
        vigenciaFim: null,
        valorUnitarioPf: "11.5000",
      }),
    ];

    // Item executado em fevereiro -> Edição 1040 (mesmo com Edição 1041 já importada depois)
    const emFev = selecionarReferenciaMatMedAplicavel(candidatos, {
      estabelecimentoId: 7,
      fontePreferencial: inferirFontePorCodigoTabelaTiss("20"),
      codigoItem: "000100",
      dataExecucao: "2026-02-15",
    });
    expect(emFev?.item.edicao).toBe("1040");

    // Item executado em março pelo hospital 7 via TUSS -> prevalece override do hospital
    const emMarHosp = selecionarReferenciaMatMedAplicavel(candidatos, {
      estabelecimentoId: 7,
      fontePreferencial: "brasindice",
      codigoItem: "90001000",
      dataExecucao: "2026-03-10",
    });
    expect(emMarHosp?.matchTipo).toBe("codigo_tuss");
    expect(emMarHosp?.item.id).toBe(30);

    // Aplicação de taxa Simpro +38% sobre PF 11,50 => 15,87
    const calcComMargem = calcularValorUnitarioReferenciaMatMed(emMarHosp!.item, {
      basePreco: "pf",
      fatorConversaoPercentual: 100,
      margemOuDeflatorPercentual: 38,
    });
    expect(calcComMargem?.valorUnitarioBase).toBe(11.5);
    expect(calcComMargem?.valorUnitarioCalculado).toBe(15.87);

    // Aplicação de deflator -10% sobre PF 10,00 => 9,00
    const calcDeflator = calcularValorUnitarioReferenciaMatMed(emFev!.item, {
      basePreco: "pf",
      margemOuDeflatorPercentual: -10,
    });
    expect(calcDeflator?.valorUnitarioCalculado).toBe(9);
  });

  it("nega writer sem transação e informa tabela de catálogo ausente nas leituras", async () => {
    const dbMockSemInsert = { selectDistinct: async () => [], delete: async () => [] };
    await expect(substituirXmlItensAuditoriaTissPorArquivo(dbMockSemInsert, {
      arquivoId: 99,
      itens: [
        {
          sequencialItem: 1,
          proc: { codigo: "31001017", codigoTabela: "22" },
        },
      ],
    })).rejects.toThrow("TRANSACAO_SATELITE_TISS_OBRIGATORIA");

    const errTabelaAusente = Object.assign(
      new Error("Table 'safatle.catalogo_brasindice_simpro' doesn't exist"),
      { code: "ER_NO_SUCH_TABLE", errno: 1146 },
    );
    expect(isMissingCatalogoTissTableError(errTabelaAusente)).toBe(true);

    const failingBuilder: any = {
      where: () => failingBuilder,
      groupBy: () => failingBuilder,
      orderBy: () => failingBuilder,
      limit: () => failingBuilder,
      offset: () => failingBuilder,
      then: (_resolve: unknown, reject?: (err: unknown) => unknown) =>
        Promise.reject(errTabelaAusente).then(undefined, reject),
    };

    const dbTabelaAusente = {
      select: () => ({
        from: () => failingBuilder,
      }),
      insert: () => {
        throw errTabelaAusente;
      },
      update: () => {
        throw errTabelaAusente;
      },
      delete: () => failingBuilder,
    };

    const lista = await listarCatalogoBrasindiceSimpro(dbTabelaAusente, {});
    expect(lista.migrationPendente).toBe(true);
    expect(lista.itens).toEqual([]);

    const resumo = await resumoCatalogoBrasindiceSimpro(dbTabelaAusente);
    expect(resumo.migrationPendente).toBe(true);
    expect(resumo.edicoes).toEqual([]);
  });
});

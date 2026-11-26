import { DBFFile } from "dbffile";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import type { CatalogoBrasindiceSimpro } from "../drizzle/schema";
import {
  calcularValorUnitarioReferenciaMatMed,
  inferirFontePorCodigoTabelaTiss,
  isMissingCatalogoTissTableError,
  listarCatalogoBrasindiceSimpro,
  normalizarDataCatalogo,
  normalizarRegistroDbfSimpro,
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
    uf: "GO",
    aliquotaIcms: "19.00",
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
    restritoHospitalar: "nao",
    generico: "nao",
    registroAnvisa: null,
    listaPisCofins: null,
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
      uf: "GO",
      edicao: "1042",
      vigenciaInicio: "2026-04-01",
    });

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(1);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigo).toBe("001122");
    expect(parsed.itens[0].uf).toBe("GO");
    expect(parsed.itens[0].aliquotaIcms).toBe("19.00");
    expect(parsed.itens[0].codigoTuss).toBe("90112233");
    expect(parsed.itens[0].codigoTissTabela).toBe("20");
    expect(parsed.itens[0].valorPf).toBe("100.0000");
    expect(parsed.itens[0].valorUnitarioPf).toBe("12.5000");
    expect(parsed.itens[0].valorUnitarioPmc).toBe("17.2500");
  });

  it("importa TXT oficial quinzenal do Brasíndice (16 colunas sem cabeçalho, PFB + PMC e Restrito Hosp.)", () => {
    const linhasTxt = [
      '"0104","EMS","12345","CEFTRIAXONA","0010","1G FA CX 10 (Restrito Hosp.)","150.00","10","PFB","15.00","1102","0.00","S","7891234567890","0000123456","90112233"',
      '"0208","MEDLEY","54321","DIPIRONA SODICA","0001","500MG CX 20 COMP","20.00","20","PFB","1.00","1102","0.00","N","7899876543210","0000654321","90223344"',
      '"0208","MEDLEY","54321","DIPIRONA SODICA","0001","500MG CX 20 COMP","27.60","20","PMC","1.38","1102","0.00","N","7899876543210","0000654321","90223344"',
    ].join("\r\n");

    const parsed = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: Buffer.from(linhasTxt, "latin1").toString("base64"),
      nomeArquivo: "Medicamentos - TXT D Brasíndice Edição 1102.txt",
      fonte: "brasindice",
      uf: "GO",
      aliquotaIcms: 19,
      edicao: "1102",
      vigenciaInicio: "2026-10-15",
    });

    expect(parsed.totalErros).toBe(0);
    // As 2 linhas de DIPIRONA (PFB e PMC) são mescladas em 1 único registro!
    expect(parsed.itens).toHaveLength(2);

    const restrito = parsed.itens.find((i) => i.codigoTuss === "90112233")!;
    expect(restrito.restritoHospitalar).toBe("sim");
    expect(restrito.valorPf).toBe("150.0000");
    expect(restrito.valorUnitarioPf).toBe("15.0000");
    expect(restrito.uf).toBe("GO");
    expect(restrito.aliquotaIcms).toBe("19.00");

    const dipirona = parsed.itens.find((i) => i.codigoTuss === "90223344")!;
    expect(dipirona.valorUnitarioPf).toBe("1.0000");
    expect(dipirona.valorUnitarioPmc).toBe("1.3800");
    expect(dipirona.restritoHospitalar).toBe("nao");

    // Regra CMED: medicamento Restrito Hospitalar bloqueia PMC e aplica PF automaticamente
    const itemRestritoDb = criarItemCatalogo({
      restritoHospitalar: "sim",
      valorUnitarioPf: "15.0000",
      valorUnitarioPmc: "20.7000",
    });
    const calcCmed = calcularValorUnitarioReferenciaMatMed(itemRestritoDb, {
      basePreco: "pmc",
      margemOuDeflatorPercentual: 0,
    });
    expect(calcCmed?.baseUtilizada).toBe("pf");
    expect(calcCmed?.valorUnitarioCalculado).toBe(15);
  });

  it("normaliza registro oficial .DBF da Simpro (MSG_BANCO_COMPLETO) e lê arquivo DBF binário", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "simpro-test-"));
    const dbfPath = path.join(tmpDir, "MSG_BANCO_COMPLETO_301026.dbf");
    try {
      const dbf = await DBFFile.create(dbfPath, [
        { name: "CD_SIMPRO", type: "C", size: 12 },
        { name: "CD_TUSS", type: "C", size: 12 },
        { name: "DESCRICAO", type: "C", size: 80 },
        { name: "FABR", type: "C", size: 30 },
        { name: "PC_EM_FAB", type: "N", size: 12, decs: 2 },
        { name: "PC_FR_FAB", type: "N", size: 12, decs: 4 },
        { name: "QTDE_EMBAL", type: "N", size: 10, decs: 2 },
        { name: "CD_MERCADO", type: "C", size: 4 },
        { name: "REG_ANVISA", type: "C", size: 20 },
      ]);
      await dbf.appendRecords([
        {
          CD_SIMPRO: "0001234567",
          CD_TUSS: "70123456",
          DESCRICAO: "SERINGA DESCARTAVEL 10ML BICO LUER LOCK",
          FABR: "BD",
          PC_EM_FAB: 250.0,
          PC_FR_FAB: 2.5,
          QTDE_EMBAL: 100,
          CD_MERCADO: "20",
          REG_ANVISA: "10033430001",
        },
      ]);

      const reopened = await DBFFile.open(dbfPath);
      const records = await reopened.readRecords();
      expect(records).toHaveLength(1);

      const norm = normalizarRegistroDbfSimpro(records[0] as Record<string, unknown>, {
        edicaoPadrao: "2026-10-30",
        vigenciaInicioPadrao: "2026-10-30",
      });

      expect(norm).not.toBeNull();
      expect(norm!.fonte).toBe("simpro");
      expect(norm!.uf).toBe("BR");
      expect(norm!.tipoItem).toBe("material");
      expect(norm!.codigo).toBe("0001234567");
      expect(norm!.codigoTuss).toBe("70123456");
      expect(norm!.valorPf).toBe("250.0000");
      expect(norm!.valorUnitarioPf).toBe("2.5000");
      expect(norm!.fatorFracionamento).toBe("100.000000");
      expect(norm!.registroAnvisa).toBe("10033430001");
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("isola corretamente Brasíndice por UF (GO 19% vs SP 18%) mantendo Simpro nacional (BR)", () => {
    const candidatos: CatalogoBrasindiceSimpro[] = [
      criarItemCatalogo({
        id: 1,
        fonte: "brasindice",
        uf: "GO",
        aliquotaIcms: "19.00",
        edicao: "1102",
        codigo: "90001000",
        valorUnitarioPf: "100.0000",
      }),
      criarItemCatalogo({
        id: 2,
        fonte: "brasindice",
        uf: "SP",
        aliquotaIcms: "18.00",
        edicao: "1102",
        codigo: "90001000",
        valorUnitarioPf: "98.7800",
      }),
      criarItemCatalogo({
        id: 3,
        fonte: "simpro",
        uf: "BR",
        aliquotaIcms: null,
        edicao: "2026-10-30",
        codigo: "70005555",
        codigoTuss: "70005555",
        valorUnitarioPf: "12.5000",
      }),
    ];

    const hospitalGo = selecionarReferenciaMatMedAplicavel(candidatos, {
      ufHospital: "GO",
      codigoItem: "90001000",
      dataExecucao: "2026-10-20",
    });
    expect(hospitalGo?.item.uf).toBe("GO");
    expect(hospitalGo?.item.valorUnitarioPf).toBe("100.0000");

    const hospitalSp = selecionarReferenciaMatMedAplicavel(candidatos, {
      ufHospital: "SP",
      codigoItem: "90001000",
      dataExecucao: "2026-10-20",
    });
    expect(hospitalSp?.item.uf).toBe("SP");
    expect(hospitalSp?.item.valorUnitarioPf).toBe("98.7800");

    // Hospital de MG sem Brasíndice MG carregado NÃO mistura a alíquota de SP/GO, mas enxerga o Simpro Nacional (BR)
    const hospitalMgBras = selecionarReferenciaMatMedAplicavel(candidatos, {
      ufHospital: "MG",
      codigoItem: "90001000",
      dataExecucao: "2026-10-20",
    });
    expect(hospitalMgBras).toBeNull();

    const hospitalMgSimpro = selecionarReferenciaMatMedAplicavel(candidatos, {
      ufHospital: "MG",
      codigoItem: "70005555",
      dataExecucao: "2026-10-20",
    });
    expect(hospitalMgSimpro?.item.fonte).toBe("simpro");
    expect(hospitalMgSimpro?.item.valorUnitarioPf).toBe("12.5000");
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
      uf: "BR",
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

    const emFev = selecionarReferenciaMatMedAplicavel(candidatos, {
      estabelecimentoId: 7,
      ufHospital: "GO",
      fontePreferencial: inferirFontePorCodigoTabelaTiss("20"),
      codigoItem: "000100",
      dataExecucao: "2026-02-15",
    });
    expect(emFev?.item.edicao).toBe("1040");

    const emMarHosp = selecionarReferenciaMatMedAplicavel(candidatos, {
      estabelecimentoId: 7,
      ufHospital: "GO",
      fontePreferencial: "brasindice",
      codigoItem: "90001000",
      dataExecucao: "2026-03-10",
    });
    expect(emMarHosp?.matchTipo).toBe("codigo_tuss");
    expect(emMarHosp?.item.id).toBe(30);

    const calcComMargem = calcularValorUnitarioReferenciaMatMed(emMarHosp!.item, {
      basePreco: "pf",
      fatorConversaoPercentual: 100,
      margemOuDeflatorPercentual: 38,
    });
    expect(calcComMargem?.valorUnitarioBase).toBe(11.5);
    expect(calcComMargem?.valorUnitarioCalculado).toBe(15.87);

    const calcDeflator = calcularValorUnitarioReferenciaMatMed(emFev!.item, {
      basePreco: "pf",
      margemOuDeflatorPercentual: -10,
    });
    expect(calcDeflator?.valorUnitarioCalculado).toBe(9);
  });

  it("importa TXT oficial Brasíndice com cabeçalho, 13 colunas (Mat/Sol), itens 0.00 e marcador EOF (Ctrl-Z) sem abortar", () => {
    const linhasTxt = [
      '"COD_LAB","LABORATORIO","COD_MED","DESCRICAO","COD_APRES","APRESENTACAO","PRECO_EMB","FATOR","TIPO","PRECO_UNIT","EDICAO","IPI","PIS_COFINS"',
      '"001","UNIAO QUIMICA","04111","ERGOMETRIN (Restrito Hosp.)","ALHB","0,2 MG/ML CX 50","117.96","50","PFB","2.36","1102","0.00","S"',
      '"001","UNIAO QUIMICA","04111","ERGOMETRIN (Restrito Hosp.)","ALHB","0,2 MG/ML CX 50","0.00","50","PMC","0.00","1102","0.00","S"',
      '"002","EMS","05555","ITEM DESCONTINUADO SEM PRECO","0001","CX 10","0.00","10","PFB","0.00","1102","0.00","N"',
      "\x1a",
    ].join("\r\n");

    const parsed = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: Buffer.from(linhasTxt, "latin1").toString("base64"),
      nomeArquivo: "mat_brasindice_1102.txt",
      fonte: "brasindice",
      uf: "GO",
      aliquotaIcms: 19,
      edicao: "1102",
      vigenciaInicio: "2026-11-01",
      tipoItemPadrao: "material",
    });

    expect(parsed.formatoDetectado).toBe("brasindice_txt_oficial");
    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigo).toBe("00104111ALHB");
    expect(parsed.itens[0].valorUnitarioPf).toBe("2.3600");
    expect(parsed.itens[0].valorUnitarioPmc).toBeNull();
  });

  it("importa Excel (.xlsx) Brasíndice com linhas de banner/título no topo e colunas PFB / PMC 20%", () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["BRASÍNDICE ELETRÔNICO - EDIÇÃO 1105"],
      ["ICMS 20% - TABELA DE MEDICAMENTOS"],
      [],
      ["COD_MED", "DESCRICAO", "LABORATORIO", "FATOR", "PF 20%", "PMC 20%"],
      ["901122", "DIPIRONA 500MG", "MEDLEY", "20", "24,00", "33,00"],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Brasindice");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    const parsed = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: buffer.toString("base64"),
      nomeArquivo: "Brasindice_1105.xlsx",
      fonte: "brasindice",
      uf: "DF",
      aliquotaIcms: 20,
      edicao: "1105",
      vigenciaInicio: "2026-11-01",
    });

    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigo).toBe("901122");
    expect(parsed.itens[0].valorUnitarioPf).toBe("1.2000");
    expect(parsed.itens[0].valorUnitarioPmc).toBe("1.6500");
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

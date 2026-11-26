import { describe, expect, it } from "vitest";
import { parseArquivoCatalogoBrasindiceSimpro } from "./catalogoBrasindiceSimproService";

// Dados exclusivamente sintéticos. Executar somente no runner isolado do parent.
function parseCatalogo(texto: string, nomeArquivo = "PR249F05.csv") {
  return parseArquivoCatalogoBrasindiceSimpro({
    conteudoBase64: Buffer.from(texto, "utf8").toString("base64"),
    nomeArquivo,
    fonte: "brasindice",
    uf: "SP",
    aliquotaIcms: 18,
    edicao: "PR249F05",
    vigenciaInicio: "2026-11-01",
  });
}

function entreAspas(valor: string): string {
  return `"${valor.replace(/"/g, '""')}"`;
}

const delimitadores = [
  { nome: "semicolon", delimiter: ";" },
  { nome: "tab", delimiter: "\t" },
  { nome: "pipe", delimiter: "|" },
  { nome: "comma", delimiter: "," },
];

function linhaTxtOficial(tipoPreco: string, preco: string): string[] {
  return [
    "001", "LAB SINTETICO", "04111", "ITEM SINTETICO, A; B | C",
    "ALHB", "0,2 MG/ML CX 50", preco, "50", tipoPreco,
    tipoPreco === "PMC" ? "3.0000" : "2.0000", "1102", "0.00", "S",
  ];
}

const cabecalhoTxt = [
  "COD_LAB", "LABORATORIO", "COD_MED", "DESCRICAO", "COD_APRES", "APRESENTACAO",
  "PRECO_EMB", "FATOR", "TIPO", "PRECO_UNIT", "EDICAO", "IPI", "PIS_COFINS",
];

describe("PR249F05 — detecção quote-aware de delimitador do catálogo", () => {
  it("não deixa descrições/decimais BR dominar o semicolon (reprodução F05, dez linhas)", () => {
    const linhas = Array.from({ length: 10 }, (_, idx) =>
      `MED-${idx};ITEM SINTETICO, A, B, C, D;118,00;218,00;108,00;1`,
    );
    const parsed = parseCatalogo([
      "codigo;descricao;pf_18;pmc_18;pmvg_18;fator",
      ...linhas,
    ].join("\n"));

    expect(parsed.formatoDetectado).toBe("tabular");
    expect(parsed.totalLidas).toBe(10);
    expect(parsed.totalErros).toBe(0);
    expect(parsed.errosAmostra).toEqual([]);
    expect(parsed.itens).toHaveLength(10);
    for (const [idx, item] of parsed.itens.entries()) {
      expect(item.codigo).toBe(`MED-${idx}`);
      expect(item.descricao).toBe("ITEM SINTETICO, A, B, C, D");
      expect(item.valorPf).toBe("118.0000");
      expect(item.valorPmc).toBe("218.0000");
      expect(item.valorPmvg).toBe("108.0000");
    }
  });

  it("usa cabeçalho reconhecido para desempatar estruturas igualmente consistentes, sem favorecer largura", () => {
    const parsed = parseCatalogo([
      "codigo;descricao;pf;observacao, A, B, C, D, E, F, G, H",
      "MED-1;ITEM;12,50;nota, A, B, C, D, E, F, G",
      "MED-2;ITEM;13,50;nota, A, B, C, D, E, F, G",
    ].join("\n"));

    // Comma também produz largura constante (9), maior que semicolon (4).
    expect(parsed.totalErros).toBe(0);
    expect(parsed.totalLidas).toBe(2);
    expect(parsed.itens.map((item) => item.valorPf)).toEqual(["12.5000", "13.5000"]);
  });

  it("usa consistência de colunas quando o cabeçalho não contém o par código/descrição reconhecido", () => {
    const parsed = parseCatalogo([
      "codigo;texto_nao_reconhecido;pf",
      "MED-1;ITEM SINTETICO, A, B, C, D;12,50",
      "MED-2;ITEM SINTETICO, A;25,00",
    ].join("\n"));

    // O detector escolhe semicolon, mas não inventa um alias para texto.
    expect(parsed.totalLidas).toBe(2);
    expect(parsed.itens).toHaveLength(0);
    expect(parsed.totalErros).toBe(2);
    expect(parsed.errosAmostra.map((erro) => erro.motivo))
      .toEqual(["Descrição ausente", "Descrição ausente"]);
  });

  it.each(delimitadores)("aceita $nome com BOM, CRLF, vazios, acentos e delimitadores dentro de aspas", ({ delimiter }) => {
    const descricao = 'ITEM, A; B | C\t"SINTETICO"';
    const header = ["Código", "Descrição", "PF", "Fator Fracionamento"].join(delimiter);
    const rows = [
      ["MED-1", descricao, "12,50", "2"],
      ["MED-2", descricao, "25,00", "2"],
    ].map((row) => row.map(entreAspas).join(delimiter));
    const parsed = parseCatalogo(`\uFEFF\r\n  \r\n${header}\r\n\r\n${rows[0]}\r\n  \r\n${rows[1]}\r\n`);

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens.map((item) => item.descricao)).toEqual([descricao, descricao]);
    expect(parsed.itens.map((item) => item.valorUnitarioPf)).toEqual(["6.2500", "12.5000"]);
  });

  it.each(delimitadores)("preserva vírgulas de dados com $nome, citando-as apenas quando comma é o separador", ({ delimiter }) => {
    const descricao = "ITEM SINTETICO, A, B, C, D";
    const row = delimiter === ","
      ? ["MED-1", entreAspas(descricao), entreAspas("12,50")]
      : ["MED-1", descricao, "12,50"];
    const parsed = parseCatalogo([
      ["codigo", "descricao", "pf"].join(delimiter),
      row.join(delimiter),
    ].join("\n"));

    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].descricao).toBe(descricao);
    expect(parsed.itens[0].valorPf).toBe("12.5000");
  });

  it.each(delimitadores)("amostra registros lógicos com $nome, preservando aspas escapadas e mais de 12 linhas físicas", ({ delimiter }) => {
    const descricao = `ITEM "SINTETICO"\n${Array.from({ length: 14 }, () => "A, B; C | D").join("\n")}`;
    const parsed = parseCatalogo([
      ["codigo", "descricao", "pf"].join(delimiter),
      ["MED-1", descricao, "12,50"].map(entreAspas).join(delimiter),
      ["MED-2", "ITEM FINAL", "25,00"].map(entreAspas).join(delimiter),
    ].join("\n"));

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens[0].descricao).toBe(descricao);
    expect(parsed.itens[1].codigo).toBe("MED-2");
    expect(parsed.itens[1].valorPf).toBe("25.0000");
  });

  it.each(delimitadores)("preserva TXT oficial $nome sem cabeçalho sem alterar o parser TXT", ({ delimiter }) => {
    const texto = [linhaTxtOficial("PFB", "100.00"), linhaTxtOficial("PMC", "150.00")]
      .map((row) => row.map(entreAspas).join(delimiter)).join("\r\n");
    const parsed = parseCatalogo(`\uFEFF\r\n${texto}\r\n\x1a`, "PR249F05.txt");

    expect(parsed.formatoDetectado).toBe("brasindice_txt_oficial");
    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].codigo).toBe("00104111ALHB");
    expect(parsed.itens[0].valorPf).toBe("100.0000");
    expect(parsed.itens[0].valorPmc).toBe("150.0000");
  });

  it("preserva TXT oficial com cabeçalho, banner inicial e EOF no caminho comma", () => {
    const texto = [
      "BRASINDICE ELETRONICO — EDICAO 1102",
      cabecalhoTxt.map(entreAspas).join(","),
      linhaTxtOficial("PFB", "100.00").map(entreAspas).join(","),
      linhaTxtOficial("PMC", "150.00").map(entreAspas).join(","),
      "\x1a",
    ].join("\r\n");
    const parsed = parseCatalogo(texto, "PR249F05.txt");

    expect(parsed.formatoDetectado).toBe("brasindice_txt_oficial");
    expect(parsed.totalErros).toBe(0);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.itens[0].valorPf).toBe("100.0000");
    expect(parsed.itens[0].valorPmc).toBe("150.0000");
  });

  it("continua encaminhando linha semanticamente inválida ao normalizador, sem descartá-la na detecção", () => {
    const parsed = parseCatalogo([
      "codigo;descricao;pf",
      "MED-1;ITEM SINTETICO, A, B, C, D;12,50",
      ";ITEM SEM CODIGO, A, B, C, D;10,00",
    ].join("\n"));

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(1);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.errosAmostra[0].motivo).toBe("Código ausente");
  });

  it("não descarta linha de largura divergente nem troca delimitador por causa dela", () => {
    const parsed = parseCatalogo([
      "codigo;descricao;pf",
      "MED-1;ITEM SINTETICO, A, B, C, D;12,50",
      "MED-2;ITEM SEM PRECO, A, B, C, D",
    ].join("\n"));

    expect(parsed.totalLidas).toBe(2);
    expect(parsed.totalErros).toBe(1);
    expect(parsed.itens).toHaveLength(1);
    expect(parsed.errosAmostra[0].motivo).toContain("sem valor PF, PMC ou PMVG válido");
  });

  it("falha fechado se dois delimitadores têm cabeçalhos válidos e igual consistência", () => {
    const texto = [
      "codigo;descricao;pf;,codigo,descricao,pf",
      "MED-S;ITEM SEMICOLON;12;,MED-C,ITEM COMMA,13",
    ].join("\n");

    expect(() => parseCatalogo(texto)).toThrow(/Delimitador CSV ambíguo/);
  });

  it("não resolve empate genuíno de estrutura desconhecida pela ordem fixa dos candidatos", () => {
    expect(() => parseCatalogo("campo_a;campo_b,campo_c\nvalor_a;valor_b,valor_c"))
      .toThrow(/Delimitador CSV ambíguo/);
  });
});

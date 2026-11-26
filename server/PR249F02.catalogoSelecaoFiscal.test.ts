import { describe, expect, it, vi } from "vitest";
import {
  importarCatalogoBrasindiceSimpro,
  normalizarLinhasCatalogo,
  parseArquivoCatalogoBrasindiceSimpro,
} from "./catalogoBrasindiceSimproService";

const defaults = {
  fonte: "brasindice" as const,
  uf: "SP",
  aliquotaIcms: 18,
  edicaoPadrao: "PR249F02-SINTETICA",
  vigenciaInicioPadrao: "2026-11-01",
};

function normalizar(
  precos: Record<string, unknown>,
  opcoes: Partial<Parameters<typeof normalizarLinhasCatalogo>[1]> = {},
) {
  return normalizarLinhasCatalogo([
    { codigo: "F02-001", descricao: "ITEM SINTETICO PR249F02", fator: "10", ...precos },
  ], { ...defaults, ...opcoes });
}

function esperarRejeicao(
  precos: Record<string, unknown>,
  motivo: RegExp,
  opcoes: Partial<Parameters<typeof normalizarLinhasCatalogo>[1]> = {},
) {
  const resultado = normalizar(precos, opcoes);
  expect(resultado.itens).toEqual([]);
  expect(resultado.totalErros).toBe(1);
  expect(resultado.errosAmostra).toHaveLength(1);
  expect(resultado.errosAmostra[0].linha).toBe(2);
  expect(resultado.errosAmostra[0].motivo).toMatch(motivo);
}

// Executar somente pelo runner isolado do parent; nenhuma conexão/SDK/serviço real.
describe("PR249F02 — seleção fiscal dos aliases tabulares PF/PMC", () => {
  it("regressão 22/18: seleciona PF/PMC 18%, sem depender da ordem dos aliases ou das colunas", () => {
    for (const precos of [
      { PF_22: "122", PF_18: "118", PMC_22: "222", PMC_18: "218" },
      { PMC_18: "218", PMC_22: "222", PF_18: "118", PF_22: "122" },
    ]) {
      const resultado = normalizar(precos);
      expect(resultado.totalErros).toBe(0);
      expect(resultado.itens).toHaveLength(1);
      expect(resultado.itens[0]).toMatchObject({
        uf: "SP", aliquotaIcms: "18.00", valorPf: "118.0000", valorPmc: "218.0000",
        valorUnitarioPf: "11.8000", valorUnitarioPmc: "21.8000",
      });
    }
  });

  it.each([
    { aliquota: 0, pf: "PF0", pmc: "PMC0" },
    { aliquota: 12, pf: "PF_12", pmc: "PMC 12%" },
    { aliquota: 17, pf: "PFB_17", pmc: "PMC_17" },
    { aliquota: 18, pf: "Preço Fábrica 18%", pmc: "PMC (18%)" },
    { aliquota: 19, pf: "PF_19", pmc: "PMC_19" },
    { aliquota: 19.5, pf: "PF_19_5", pmc: "PMC 19,5%" },
    { aliquota: 20, pf: "PFB_20", pmc: "PMC_20" },
    { aliquota: 20.5, pf: "PF 20.5%", pmc: "PMC_20_5" },
    { aliquota: 21, pf: "PF_21", pmc: "PMC_21" },
    { aliquota: 22, pf: "PF_22", pmc: "PMC_22" },
  ])("seleciona percentual exato $aliquota, inclusive decimal e zero", ({ aliquota, pf, pmc }) => {
    const resultado = normalizar({
      [pf]: "120", [pmc]: "220", PF_16: "116", PMC_16: "216",
    }, { aliquotaIcms: aliquota });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      valorPf: "120.0000", valorPmc: "220.0000", aliquotaIcms: aliquota.toFixed(2),
    });
  });

  it("respeita alíquota explicitamente confirmada diferente do default da UF", () => {
    const resultado = normalizar({ PF_22: "122", PF_18: "118", PMC_22: "222", PMC_18: "218" }, {
      aliquotaIcms: 22,
    });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      uf: "SP", aliquotaIcms: "22.00", valorPf: "122.0000", valorPmc: "222.0000",
    });
  });

  it("mantém o default UF existente apenas quando há coluna percentual correspondente", () => {
    const resultado = normalizar({ PF_18: "118", PF_22: "122" }, { aliquotaIcms: undefined });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({ aliquotaIcms: "18.00", valorPf: "118.0000" });
    esperarRejeicao({ PF_22: "122" }, /Nenhuma coluna valorPf corresponde ao ICMS 18%/, {
      aliquotaIcms: undefined,
    });
  });

  it.each([
    { PF_22: "122", PMC_18: "218" },
    { PF_18: "118", PMC_22: "222" },
    { PF_22: "122", PF: "122", PMC: "218" },
    { PF_22: "118", PMC_22: "218" },
  ])("rejeita percentual diferente, mesmo se preço/genérico for igual ($PF_22)", (precos) => {
    esperarRejeicao(precos, /Nenhuma coluna .* corresponde ao ICMS 18%/);
  });

  it.each([
    { PF_18: "", PF_22: "122" },
    { PF_18: null, PF: "118", PF_22: "122" },
    { PF_18: "NAO_E_PRECO", PF_22: "122" },
    { PF_18: "118", PMC_18: "", PMC_22: "222" },
  ])("não usa outra alíquota, genérico ou outra base como fallback de coluna fiscal inválida", (precos) => {
    esperarRejeicao(precos, /ICMS confirmado está vazia|Valor inválido/);
  });

  it.each([undefined, null, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejeita percentual desconhecido com múltiplas opções (%s), sem inferir por preço/ordem",
    (aliquotaIcms) => {
      esperarRejeicao({ PF_22: "122", PF_18: "118", PMC_18: "218" }, /Alíquota ICMS desconhecida/, {
        uf: "BR", aliquotaIcms,
      });
    },
  );

  it("não inventa alíquota nem mesmo a partir de uma única coluna percentual sem confirmação", () => {
    esperarRejeicao({ PF_18: "118" }, /Alíquota ICMS desconhecida/, { uf: "BR", aliquotaIcms: null });
  });

  it("preços iguais em vários percentuais não confirmam alíquota desconhecida", () => {
    esperarRejeicao({ PF_18: "118", PF_22: "118", PF: "118" }, /Alíquota ICMS desconhecida/, {
      uf: "BR", aliquotaIcms: null,
    });
  });

  it.each([-1, 101])("não confirma alíquota fora da faixa (%s)", (aliquotaIcms) => {
    esperarRejeicao({ PF_18: "118" }, /Alíquota ICMS desconhecida/, { aliquotaIcms });
  });

  it("não seleciona percentual cuja precisão seria alterada pelo metadado persistido", () => {
    esperarRejeicao({ "PF 18,001%": "118" }, /Alíquota ICMS desconhecida/, { aliquotaIcms: 18.001 });
  });

  it.each([
    "PF 18%/22%", "PF 18-22%", "PF 18% e 22%", "PF 18_22_5%", "PF_101", "PF %",
    "PF (18%", "PF 18%)", "PF %18", "PF -18%", "PF ICMS desconhecido", "PF ISENTO%",
  ])(
    "rejeita cabeçalho percentual ambíguo/inválido %s mesmo com genérico preenchido",
    (coluna) => esperarRejeicao({ [coluna]: "118", PF: "118" }, /Cabeçalho fiscal ambíguo|Percentual fiscal inválido/),
  );

  it.each([
    { PF_18: "118", "Preço Fábrica 18%": "118.0001" },
    { PF_18: "118", PF: "118.0001" },
    { PF: "118", PFB: "118.0001" },
    { PMC_18: "218", PMC: "218.0001" },
    { PF_18: "118", "PF 18%": "118.0001" },
  ])("rejeita aliases conflitantes com Decimal exato, antes do arredondamento", (precos) => {
    esperarRejeicao(precos, /Colunas conflitantes/);
  });

  it("não perde conflito entre cabeçalhos que colidem após normalização", () => {
    esperarRejeicao({ "PF 18%": "118", "PF (18%)": "119", PMC_18: "218" }, /Colunas conflitantes/);
  });

  it("aceita aliases equivalentes exatos e genéricos corroborados pela coluna selecionada", () => {
    const resultado = normalizar({
      PF_22: "122", PF_18: "118", "Preço Fábrica 18%": "R$ 118,00", PF: "118.00000",
      PFB: 118, PMC_18: "218", PMC: "218,0000",
    });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({ valorPf: "118.0000", valorPmc: "218.0000" });
  });

  it("preserva cabeçalhos genéricos da edição única sem opções percentuais", () => {
    const resultado = normalizar({ PF: "100", PMC: "138", PF_unitario: "10", PMC_unitario: "13,8" });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      uf: "SP", aliquotaIcms: "18.00", valorPf: "100.0000", valorPmc: "138.0000",
      valorUnitarioPf: "10.0000", valorUnitarioPmc: "13.8000",
    });
  });

  it("preserva os cabeçalhos genéricos e a precedência oficial Simpro sem percentuais", () => {
    const resultado = normalizar({
      PC_EM_FAB: "100", PC_FR_FAB: "10", PC_EM_USU: "138", PC_EM_VEN: "140",
      PC_FR_USU: "13.8", PC_FR_VEN: "14",
    }, { fonte: "simpro", uf: "BR", aliquotaIcms: null });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      fonte: "simpro", aliquotaIcms: null, valorPf: "100.0000", valorPmc: "138.0000",
      valorUnitarioPf: "10.0000", valorUnitarioPmc: "13.8000",
    });
  });

  it("não aplica percentuais Brasíndice à fonte sem contexto fiscal persistível", () => {
    esperarRejeicao({ PF_18: "118", PF_22: "122" }, /Alíquota ICMS desconhecida/, {
      fonte: "simpro", uf: "BR", aliquotaIcms: 18,
    });
  });

  it("seleciona também aliases unitários percentuais para não manter preço de outra alíquota", () => {
    const resultado = normalizar({
      PF_unitario_22: "12.2", PF_unitario_18: "11.8",
      PMC_unitario_22: "22.2", PMC_unitario_18: "21.8",
    });
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      valorPf: "118.0000", valorPmc: "218.0000", valorUnitarioPf: "11.8000", valorUnitarioPmc: "21.8000",
    });
  });

  it.each([
    { PF_18: "118", PF_unitario: "12.2" },
    { PF: "122", PF_unitario_18: "11.8" },
    { PMC_18: "218", PMC_unitario: "22.2" },
    { PF_18: "118", PF_unitario_22: "12.2" },
  ])("rejeita unitário que contradiz a seleção fiscal da embalagem", (precos) => {
    esperarRejeicao(precos, /Colunas de embalagem\/unitário conflitantes|Nenhuma coluna/);
  });

  it("coluna percentual vazia em uma linha não permite fallback só naquela linha", () => {
    const resultado = normalizarLinhasCatalogo([
      { codigo: "F02-001", descricao: "VALIDA", PF_18: "118", PF_22: "122" },
      { codigo: "F02-002", descricao: "INVALIDA", PF_18: "", PF_22: "122" },
    ], defaults);
    expect(resultado.totalErros).toBe(1);
    expect(resultado.itens).toHaveLength(1);
    expect(resultado.itens[0]).toMatchObject({ codigo: "F02-001", valorPf: "118.0000" });
    expect(resultado.errosAmostra[0].linha).toBe(3);
  });

  it("erro fiscal bloqueia a edição inteira antes de entrar na transação (banco apenas mockado)", async () => {
    const db = {
      select: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
      transaction: vi.fn(async () => { throw new Error("Transação não deveria ser chamada"); }),
    };
    await expect(importarCatalogoBrasindiceSimpro(db, {
      estabelecimentoId: 7, fonte: "brasindice", uf: "SP", aliquotaIcms: 18,
      edicao: "PR249F02-SINTETICA", vigenciaInicio: "2026-11-01",
      itensManuais: [
        { codigo: "F02-001", descricao: "VALIDA", PF_18: "118", PF_22: "122" },
        { codigo: "F02-002", descricao: "INVALIDA", PF_22: "122" },
      ],
    })).rejects.toThrow("Edição inválida: nenhuma linha será publicada");
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("regressão pela entrada CSV tabular real, sem alterar detector ou TXT", () => {
    const csv = [
      "codigo;descricao;fator;PF_22;PF_18;PMC_22;PMC_18",
      "F02-001;ITEM SINTETICO;10;122;118;222;218",
    ].join("\n");
    const resultado = parseArquivoCatalogoBrasindiceSimpro({
      conteudoBase64: Buffer.from(csv).toString("base64"), nomeArquivo: "PR249F02.csv",
      fonte: defaults.fonte, uf: defaults.uf, aliquotaIcms: defaults.aliquotaIcms,
      edicao: defaults.edicaoPadrao, vigenciaInicio: defaults.vigenciaInicioPadrao,
    });
    expect(resultado.formatoDetectado).toBe("tabular");
    expect(resultado.totalErros).toBe(0);
    expect(resultado.itens[0]).toMatchObject({
      aliquotaIcms: "18.00", valorPf: "118.0000", valorPmc: "218.0000",
    });
  });
});

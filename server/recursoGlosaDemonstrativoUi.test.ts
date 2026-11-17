import { describe, expect, it } from "vitest";
import {
  chaveMotivoGlosa,
  criarEscopoDemonstrativo,
  derivarOpcoesMotivoGlosa,
  escopoMudou,
  extrairCodigoGlosaNumerico,
  filtrarDetalhePorMotivos,
  idsRecebimentosVisiveis,
  isItemAceitoDemonstrativo,
  reconciliarIdsSelecionados,
  reconciliarSelecao,
  resumirCodigosAceiteAutomatico,
} from "../client/src/components/recurso-glosa/recursoGlosaDemonstrativo";

describe("helpers da UI do demonstrativo de recurso de glosa", () => {
  const detalhes = [
    { id: 0, codigoGlosa: "1714", motivoGlosa: "texto A" },
    { id: 2, codigoGlosa: "1714", motivoGlosa: "outro texto" },
    { id: 3, codigoGlosa: "1426", motivoGlosa: "texto B" },
    { id: 4, codigoGlosa: null, motivoGlosa: null },
  ];

  it("mantém [] como todas as opções ao recortar uma seleção", () => {
    expect(filtrarDetalhePorMotivos(detalhes, [])).toEqual(detalhes);
  });

  it("deriva motivos por combinação de código e texto, inclusive dados ausentes", () => {
    const opcoes = derivarOpcoesMotivoGlosa(detalhes);

    expect(opcoes).toHaveLength(4);
    expect(opcoes.map((opcao) => opcao.label)).toEqual([
      "1714 · texto A",
      "1714 · outro texto",
      "1426 · texto B",
      "— · —",
    ]);
    expect(new Set(opcoes.map((opcao) => opcao.value)).size).toBe(4);
  });

  it("filtra somente o detalhe do item pela combinação exata, sem ocultar texto ambíguo", () => {
    const apenasTextoA = chaveMotivoGlosa({ codigoGlosa: "1714", motivoGlosa: "texto A" });

    expect(filtrarDetalhePorMotivos(detalhes, [apenasTextoA]).map((detalhe) => detalhe.id)).toEqual([0]);
  });

  it("reconcilia filtros dependentes e detecta mudança de escopo para reset", () => {
    const escopoInicial = criarEscopoDemonstrativo({
      estabelecimentoId: 7,
      competencias: ["2026-02"],
      datasPagto: ["2026-03-04"],
      convenioId: 12,
    });
    const escopoComNovoConvenio = criarEscopoDemonstrativo({
      estabelecimentoId: 7,
      competencias: ["2026-02"],
      datasPagto: ["2026-03-04"],
      convenioId: 13,
    });

    expect(reconciliarSelecao(["2026-03-04", "invalida"], ["2026-03-04"])).toEqual(["2026-03-04"]);
    expect(escopoMudou(escopoInicial, escopoComNovoConvenio)).toBe(true);
    expect(escopoMudou(escopoInicial, escopoInicial)).toBe(false);
  });

  it("usa somente IDs visíveis nas ações e preserva ID zero", () => {
    expect(idsRecebimentosVisiveis([
      { id: 0 },
      { id: 2 },
      { id: 2 },
      { id: Number.NaN },
    ])).toEqual([0, 2]);
  });

  it("identifica aceite operacional e de decisão (aceitar/auto_aceitar)", () => {
    expect(isItemAceitoDemonstrativo({ glosaAceita: true, classificacaoGlosa: "pendente" })).toBe(true);
    expect(isItemAceitoDemonstrativo({ glosaAceita: 1 })).toBe(true);
    expect(isItemAceitoDemonstrativo({ glosaAceita: "1" })).toBe(true);
    expect(isItemAceitoDemonstrativo({ glosaAceita: false, classificacaoGlosa: "aceitar" })).toBe(true);
    expect(isItemAceitoDemonstrativo({ glosaAceita: 0, classificacaoGlosa: "auto_aceitar" })).toBe(true);
    expect(isItemAceitoDemonstrativo({ glosaAceita: false, classificacaoGlosa: "recursar" })).toBe(false);
    expect(isItemAceitoDemonstrativo({ glosaAceita: 0, classificacaoGlosa: null })).toBe(false);
  });

  it("extrai código de glosa explícito ou prefixado no motivo", () => {
    expect(extrairCodigoGlosaNumerico(" 1708 ", "Outro motivo")).toBe("1708");
    expect(extrairCodigoGlosaNumerico(null, "1708 - Cobrança em duplicidade")).toBe("1708");
    expect(extrairCodigoGlosaNumerico("", "Sem prefixo numérico")).toBeNull();
    expect(extrairCodigoGlosaNumerico(null, null)).toBeNull();
  });

  it("resume códigos para aceite automático respeitando escopo de convênio e itens sem código", () => {
    const linhas = [
      { codigoGlosa: "1708", motivoGlosa: "Duplicidade", convenioId: 10, convenioNome: "Amil" },
      { codigoGlosa: null, motivoGlosa: "1708 - Duplicidade", convenioId: 10, convenioNome: "Amil" },
      { codigoGlosa: "1708", motivoGlosa: "Duplicidade", convenioId: 20, convenioNome: "Unimed" },
      { codigoGlosa: "", motivoGlosa: "Justificativa textual sem código", convenioId: 10, convenioNome: "Amil" },
    ];

    const porConvenio = resumirCodigosAceiteAutomatico(linhas, "por_convenio");
    expect(porConvenio.itensSemCodigo).toBe(1);
    expect(porConvenio.grupos).toEqual([
      { codigoGlosa: "1708", motivoGlosa: "Duplicidade", convenioId: 10, convenioNome: "Amil", quantidade: 2 },
      { codigoGlosa: "1708", motivoGlosa: "Duplicidade", convenioId: 20, convenioNome: "Unimed", quantidade: 1 },
    ]);

    const todos = resumirCodigosAceiteAutomatico(linhas, "todos_convenios");
    expect(todos.itensSemCodigo).toBe(1);
    expect(todos.grupos).toEqual([
      { codigoGlosa: "1708", motivoGlosa: "Duplicidade", convenioId: null, convenioNome: null, quantidade: 3 },
    ]);
  });

  it("reconcilia IDs selecionados mantendo apenas os visíveis (incluindo ID zero)", () => {
    const vazio = new Set<number>();
    expect(reconciliarIdsSelecionados(vazio, [{ id: 1 }])).toBe(vazio);

    const selecao = new Set([0, 2, 99]);
    expect(Array.from(reconciliarIdsSelecionados(selecao, [{ id: 0 }, { id: 1 }, { id: 2 }]))).toEqual([0, 2]);
  });
});

import { describe, expect, it } from "vitest";
import { centavosGlosaAcatada, detalheGlosaAcatadaExibicao, formatarGlosaAcatada, grupoGlosaAcatadaExibicao, resumoGlosaAcatadaExibicao } from "./glosaAcatadaExibicao";

const resumo = { totalValorGlosaAcatada: "1234.56", totalItensGlosaAcatada: 2, totalItensAcatamentoSemComprovacao: 4, totalItensAcatamentoAmbiguo: 1, totalItensAcatamentoInvalido: 1 };
describe("glosa acatada é paga — contrato exclusivo do demonstrativo", () => {
  it.each([undefined, null, false, true, 0, 1234.56, "", "1", "1.0", "01.00", "-1.00", "1,00", "R$ 1.00", "1e2", "NaN", "Infinity", " 1.00", "1.000"])("não aceita cifra inválida %s nem cria falso zero", valor => {
    expect(centavosGlosaAcatada(valor)).toBeUndefined();
    expect(formatarGlosaAcatada(valor)).toBe("Indisponível");
  });
  it.each([["0.00", "R$ 0,00"], ["0.01", "R$ 0,01"], ["1234.56", "R$ 1.234,56"], ["9007199254740993.21", "R$ 9.007.199.254.740.993,21"]])("formata %s sem perda de precisão", (valor, esperado) => {
    expect(formatarGlosaAcatada(valor)).toBe(esperado);
  });
  it("usa exclusivamente os totais novos e preserva contagens de exclusões", () => {
    expect(resumoGlosaAcatadaExibicao(resumo)).toEqual({ disponivel: true, valor: "R$ 1.234,56", pagos: 2, semComprovacao: 4, ambiguos: 1, invalidos: 1 });
  });
  it("zero provado é diferente de contrato ausente", () => {
    expect(resumoGlosaAcatadaExibicao({ ...resumo, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0 }).valor).toBe("R$ 0,00");
    expect(resumoGlosaAcatadaExibicao(undefined).valor).toBe("Indisponível");
    expect(resumoGlosaAcatadaExibicao({ totalValorGlosaAceite: 1200, totalValorRecurso: 1200 }).valor).toBe("Indisponível");
  });
  it.each(Object.keys(resumo))("campo resumo ausente %s invalida o contrato", chave => {
    const parcial = { ...resumo } as Record<string, unknown>; delete parcial[chave];
    expect(resumoGlosaAcatadaExibicao(parcial).disponivel).toBe(false);
  });
  it.each([-1, 0.5, "2", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("contagem inválida %s é indisponível", quantidade => {
    expect(resumoGlosaAcatadaExibicao({ ...resumo, totalItensGlosaAcatada: quantidade }).disponivel).toBe(false);
    expect(grupoGlosaAcatadaExibicao({ glosaAcatadaValor: "1.00", qtdGlosasAcatadas: quantidade }).disponivel).toBe(false);
  });
  it("total e quantidade contraditórios não simulam pagamento", () => {
    for (const [valor, quantidade] of [["0.00", 1], ["1.00", 0]]) {
      expect(grupoGlosaAcatadaExibicao({ glosaAcatadaValor: valor, qtdGlosasAcatadas: quantidade }).disponivel).toBe(false);
      expect(resumoGlosaAcatadaExibicao({ ...resumo, totalValorGlosaAcatada: valor, totalItensGlosaAcatada: quantidade }).disponivel).toBe(false);
    }
  });
  it("agrupamento usa contrato novo sem recorrer a valorPago ou aceite", () => {
    expect(grupoGlosaAcatadaExibicao({ glosaAcatadaValor: "1234.56", qtdGlosasAcatadas: 2, valorPago: 9000 }).valor).toBe("R$ 1.234,56");
    expect(grupoGlosaAcatadaExibicao({ valorPago: 500, valorGlosaAceita: 500 }).valor).toBe("Indisponível");
  });
  it("pago integral tem badge sem parcial", () => {
    expect(detalheGlosaAcatadaExibicao({ glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "paga", valorGlosa: 100 })).toEqual({ paga: true, parcial: false, disponivel: true, valor: "R$ 100,00", observacao: "Pagamento comprovado" });
  });
  it.each([100, "100", "100.0", "100.00"])("pagamento parcial compara valor recebido com a glosa %s", valorGlosa => {
    const r = detalheGlosaAcatadaExibicao({ glosaAcatadaValor: "20.25", glosaAcatadaSituacao: "paga", valorGlosa });
    expect(r.paga).toBe(true); expect(r.parcial).toBe(true); expect(r.observacao).toBe("Pagamento parcial da glosa");
  });
  it.each(["sem_comprovacao", "vinculo_ambiguo", "registro_invalido"])("%s fica sem badge e fora de pago", glosaAcatadaSituacao => {
    const r = detalheGlosaAcatadaExibicao({ glosaAcatadaValor: "0.00", glosaAcatadaSituacao, valorGlosa: 100 });
    expect(r.paga).toBe(false); expect(r.valor).toBe("R$ 0,00"); expect(r.disponivel).toBe(true);
  });
  it.each([
    { classificacaoGlosa: "aceitar", glosaAceita: true, motivoAceite: "acatado", dataAceite: "2026-11-01", valorRecuperado: 100 },
    { recursoStatus: "deferido", valorRecuperado: 100, valorRecebido: 100, dataPagamento: "2026-11-01" },
    { justificativa: "glosa acatada paga", retornoConvenio: "acatado", motivoGlosa: "pago", valorPago: 100 },
  ])("nenhuma decisão, texto ou aprovação substitui a prova do servidor %#", item => {
    expect(detalheGlosaAcatadaExibicao(item).paga).toBe(false);
    expect(detalheGlosaAcatadaExibicao(item).valor).toBe("Indisponível");
  });
  it.each([
    { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "paga" },
    { glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "sem_comprovacao" },
    { glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "vinculo_ambiguo" },
    { glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "registro_invalido" },
    { glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "deferido" },
    { glosaAcatadaValor: 100, glosaAcatadaSituacao: "paga" },
  ])("contrato inconsistente %# não deve comprovar valor", item => {
    const r = detalheGlosaAcatadaExibicao(item); expect(r.disponivel).toBe(false); expect(r.valor).toBe("Indisponível");
  });
  it("helper não altera flags, valores nem orientações da decisão", () => {
    const item = Object.freeze({ classificacaoGlosa: "aceitar", glosaAceita: false, valorRecurso: 200, valorGlosa: 100, glosaAcatadaValor: "25.00", glosaAcatadaSituacao: "paga" });
    const antes = JSON.stringify(item); detalheGlosaAcatadaExibicao(item); grupoGlosaAcatadaExibicao(item);
    expect(JSON.stringify(item)).toBe(antes);
  });
});

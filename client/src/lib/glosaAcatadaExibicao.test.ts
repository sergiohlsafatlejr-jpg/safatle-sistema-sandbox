import { describe, expect, it } from "vitest";
import { centavosGlosaAcatada, detalheGlosaAcatadaExibicao, formatarGlosaAcatada, grupoGlosaAcatadaExibicao, resumoGlosaAcatadaExibicao, GLOSA_ACATADA_COBERTURA } from "./glosaAcatadaExibicao";
import { camposGlosaAcatada, resumoGlosaAcatada } from "../../../server/glosaAcatadaDemonstrativo";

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
    expect(detalheGlosaAcatadaExibicao({ glosaAcatadaValor: "100.00", glosaAcatadaSituacao: "paga", valorGlosa: 100 })).toEqual({ paga: true, parcial: false, disponivel: true, valor: "R$ 100,00", observacao: "Pagamento informado pelo servidor", origem: undefined, dataTextual: undefined });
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

describe("origem confirmada de pagamento ao hospital — orientação legada", () => {
  const pago = { valorGlosa: "123.45", glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123.45" };
  it.each([
    "P1 Recurso ACATADO TOTAL referência FICTICIA-ORIENTACAO R$ 123,45 recuperado",
    "P2 Recurso acatado – R$ 123,45 recuperado",
  ])("usa origem explícita do servidor, independentemente do texto %s", classificacaoMotivo => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, classificacaoMotivo, glosaAcatadaFonte: "orientacao_legada" })).toMatchObject({ paga: true, parcial: false, valor: "R$ 123,45", origem: "Recuperação informada na orientação" });
  });
  it("pagamento parcial mantém valor do contrato, não do texto", () => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaValor: "45.60", glosaAcatadaFonte: "orientacao_legada", classificacaoMotivo: "P2 Recurso acatado – R$ 123,45 recuperado" })).toMatchObject({ paga: true, parcial: true, valor: "R$ 45,60", origem: "Recuperação informada na orientação", observacao: "Pagamento parcial da glosa" });
  });
  it("recebimento manual mantém origem registrada mesmo com texto legado", () => {
    const r = detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: "2026-10-01", glosaAcatadaDataPagamento: "2026-10-01", classificacaoMotivo: "P2 Recurso acatado – R$ 45,60 recuperado" });
    expect(r.origem).toBe("Recebimento manual registrado"); expect(r.dataTextual).toBeUndefined();
  });
  it.each([undefined, null, "origem_desconhecida"])("origem opcional %s não inventa nota ou manual", glosaAcatadaFonte => {
    const r = detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte, classificacaoMotivo: "P2 Recurso acatado – R$ 123,45 recuperado" });
    expect(r.paga).toBe(true); expect(r.valor).toBe("R$ 123,45"); expect(r.origem).toBeUndefined();
    expect(r.observacao).not.toMatch(/comprovado|bancári|extrato|orientação|manual/i);
  });
  it.each([{}, { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao" }, { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "vinculo_ambiguo" }, { glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "registro_invalido" }, { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123,45" }])("nota e origem sem contrato pago válido não marcam pagamento %#", contrato => {
    const r = detalheGlosaAcatadaExibicao({ ...contrato, classificacaoMotivo: "P1 Recurso ACATADO TOTAL referência FICTICIA R$ 123,45 recuperado", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-10-01" });
    expect(r.paga).toBe(false); expect(r.origem).toBeUndefined(); expect(r.dataTextual).toBeUndefined();
  });
  it("origem não depende de palavras do cliente", () => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, classificacaoMotivo: "Sem padrão reconhecível no cliente", glosaAcatadaFonte: "orientacao_legada" }).origem).toBe("Recuperação informada na orientação");
  });
  it.each([undefined, null, "", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "0000-01-01", "0999-01-01", "1900-02-29", "2026-10-1", "2026-10-01T00:00:00Z", 123])("data opcional inválida %s não é inferida", glosaAcatadaDataTextual => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual, glosaAcatadaDataPagamento: "2026-10-01", dataAceite: "2026-10-01", dataPagamento: "2026-10-01" }).dataTextual).toBeUndefined();
  });
  it("data civil bissexta não desloca o dia pelo fuso", () => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2024-02-29" }).dataTextual).toBe("29/02/2024");
  });
  it("não recorrer e valores permanecem imutáveis junto do status pago", () => {
    const r = Object.freeze({ ...pago, classificacaoGlosa: "aceitar", glosaAceita: false, valorRecurso: "123.45", classificacaoMotivo: "P2 Recurso acatado – R$ 123,45 recuperado", glosaAcatadaFonte: "orientacao_legada" });
    const antes = JSON.stringify(r); expect(detalheGlosaAcatadaExibicao(r).paga).toBe(true); expect(JSON.stringify(r)).toBe(antes);
  });
  it("aviso restringe padrões ao servidor e rejeita alegação bancária", () => {
    expect(GLOSA_ACATADA_COBERTURA).toContain("somente nos padrões legados reconhecidos pelo servidor");
    expect(GLOSA_ACATADA_COBERTURA).toContain("P1 Recurso ACATADO TOTAL"); expect(GLOSA_ACATADA_COBERTURA).toContain("P2 Recurso acatado");
    expect(GLOSA_ACATADA_COBERTURA).toContain("não conciliação bancária nem extrato");
  });
});

describe("integração frontend com mappers backend reais — sem DB", () => {
  const pago = { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123.45" };
  const conflito = { glosaAcatadaSituacao: "conflito", glosaAcatadaValor: "0.00", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "45.60" };
  const resumoMisto = { totalItens: 3, totalValorGlosaAcatada: "123.45", totalItensGlosaAcatada: 1, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 2 };
  it("P1 conserva origem e data textual civil realmente projetadas pelo mapper", () => {
    const mapeado = camposGlosaAcatada({ ...pago, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-10-01", glosaAcatadaManualValor: "0.00" });
    expect(detalheGlosaAcatadaExibicao({ ...mapeado, valorGlosa: "123.45", dataAceite: "2026-10-02", dataPagamento: "2026-10-02" })).toMatchObject({ disponivel: true, paga: true, parcial: false, valor: "R$ 123,45", origem: "Recuperação informada na orientação", dataTextual: "01/10/2026" });
  });
  it("P2 parcial mantém data desconhecida, sem fallback de aceite ou pagamento", () => {
    const mapeado = camposGlosaAcatada({ ...pago, glosaAcatadaValor: "45.60", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: null });
    expect(detalheGlosaAcatadaExibicao({ ...mapeado, valorGlosa: "123.45", dataAceite: "2026-10-01", glosaAcatadaDataPagamento: "2026-10-01" })).toMatchObject({ paga: true, parcial: true, valor: "R$ 45,60", dataTextual: undefined });
  });
  it("manual real não recebe data textual nem soma sua parcela diagnóstica", () => {
    const mapeado = camposGlosaAcatada({ ...pago, glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "123.45" });
    expect(detalheGlosaAcatadaExibicao(mapeado)).toMatchObject({ paga: true, valor: "R$ 123,45", origem: "Recebimento manual registrado", dataTextual: undefined });
  });
  it("conflito real exibe zero combinado, sem badge, origem ou data; manual permanece diagnóstico", () => {
    const mapeado = Object.freeze(camposGlosaAcatada(conflito));
    expect(mapeado.glosaAcatadaManualValor).toBe("45.60");
    expect(detalheGlosaAcatadaExibicao({ ...mapeado, valorGlosa: "123.45", classificacaoMotivo: "Recurso acatado – R$ 123,45 recuperado.", dataAceite: "2026-10-01", dataPagamento: "2026-10-01" })).toEqual({ disponivel: true, paga: false, parcial: false, valor: "R$ 0,00", observacao: "Fontes conflitantes — fora do total", origem: undefined, dataTextual: undefined });
    expect(mapeado).toEqual(conflito);
  });
  it("resumo misto real mantém total canônico e conta conflitos sem somar manual", () => {
    const mapeado = resumoGlosaAcatada([resumoMisto]);
    expect(resumoGlosaAcatadaExibicao(mapeado)).toEqual({ disponivel: true, valor: "R$ 123,45", pagos: 1, semComprovacao: 0, ambiguos: 0, invalidos: 0, conflitos: 2 });
    expect(grupoGlosaAcatadaExibicao({ glosaAcatadaValor: mapeado.totalValorGlosaAcatada, qtdGlosasAcatadas: mapeado.totalItensGlosaAcatada, glosaAcatadaManualValor: "45.60" })).toMatchObject({ disponivel: true, valor: "R$ 123,45", quantidade: 1 });
  });
  it("resumo composto exclusivamente por conflitos prova zero, não pagamento", () => {
    const mapeado = resumoGlosaAcatada([{ ...resumoMisto, totalItens: 2, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0 }]);
    expect(resumoGlosaAcatadaExibicao(mapeado)).toMatchObject({ disponivel: true, valor: "R$ 0,00", pagos: 0, conflitos: 2 });
  });
  it("fixtures PR210 realmente mapeadas sem opcionais continuam disponíveis sem inferir zero de conflitos", () => {
    const { totalItensAcatamentoConflito, ...antigo } = resumoMisto;
    const mapeado = resumoGlosaAcatada([{ ...antigo, totalItens: 1 }]);
    expect(resumoGlosaAcatadaExibicao(mapeado).disponivel).toBe(true);
    expect(resumoGlosaAcatadaExibicao(mapeado)).not.toHaveProperty("conflitos");
    expect(detalheGlosaAcatadaExibicao(camposGlosaAcatada(pago))).toMatchObject({ paga: true, valor: "R$ 123,45", origem: undefined, dataTextual: undefined });
  });
  it.each([null, "0", "2", -1, 0.5, NaN, Infinity, false, {}, Number.MAX_SAFE_INTEGER + 1])("contador opcional presente malformado %s não confirma zero", totalItensAcatamentoConflito => {
    const r = resumoGlosaAcatadaExibicao({ ...resumoMisto, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoConflito });
    expect(r.disponivel).toBe(false); expect(r.valor).toBe("Indisponível"); expect(r.conflitos).toBeUndefined();
  });
  it("contador opcional zero explicitamente válido é preservado", () => {
    expect(resumoGlosaAcatadaExibicao({ ...resumoMisto, totalItensAcatamentoConflito: 0 })).toMatchObject({ disponivel: true, conflitos: 0 });
  });
  it("backend real rejeita cobertura que esconde conflito omitido e valor positivo no conflito", () => {
    const { totalItensAcatamentoConflito, ...incompleto } = resumoMisto;
    expect(() => resumoGlosaAcatada([incompleto])).toThrow(/contrato de leitura inválido/);
    expect(() => camposGlosaAcatada({ ...conflito, glosaAcatadaValor: "123.45" })).toThrow(/contrato de leitura inválido/);
    expect(detalheGlosaAcatadaExibicao({ ...conflito, glosaAcatadaValor: "123.45" })).toMatchObject({ disponivel: false, paga: false, valor: "Indisponível" });
  });
  it.each([undefined, null, "", "123,45", 0, "-45.60"])("valor combinado de conflito malformado %s não é substituído pela parcela manual", glosaAcatadaValor => {
    expect(detalheGlosaAcatadaExibicao({ ...conflito, glosaAcatadaValor })).toMatchObject({ disponivel: false, paga: false, valor: "Indisponível" });
  });
  it.each([null, "", "45,60", 0, "-45.60"])("manual diagnóstico presente malformado %s não comprova zero", glosaAcatadaManualValor => {
    expect(detalheGlosaAcatadaExibicao({ ...conflito, glosaAcatadaManualValor })).toMatchObject({ disponivel: false, paga: false, valor: "Indisponível" });
  });
  it.each([undefined, null, "origem_desconhecida", "recebimento_manual"])("data textual sem origem legada %s não é exibida", glosaAcatadaFonte => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte, glosaAcatadaDataTextual: "2026-10-01" }).dataTextual).toBeUndefined();
  });
  it("campo antigo de data nunca é usado, mesmo com origem legada explícita", () => {
    expect(detalheGlosaAcatadaExibicao({ ...pago, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataPagamento: "2026-10-01", dataAceite: "2026-10-01", dataPagamento: "2026-10-01" }).dataTextual).toBeUndefined();
  });
  it.each(["2026-02-29", "2026-10-01T00:00:00Z", "0999-01-01"])("mapper real rejeita ISO textual inválido %s antes do helper", glosaAcatadaDataTextual => {
    expect(() => camposGlosaAcatada({ ...pago, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual })).toThrow(/contrato de leitura inválido/);
  });
});

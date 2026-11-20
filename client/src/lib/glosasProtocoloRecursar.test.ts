import { describe, expect, it } from "vitest";
import { criarEscopoDemonstrativo, idsRecursaveisDemonstrativo, isItemAceitoDemonstrativo, isItemRecursavelDemonstrativo, MAX_PROTOCOLO_DEMONSTRATIVO, MAX_RECURSAR_MARCADOS_DEMONSTRATIVO } from "@/components/recurso-glosa/recursoGlosaDemonstrativo";

const base = { id: 11, fonte: "demo", glosaAceita: true, classificacaoGlosa: "aceitar", recursoId: null, recursoStatus: null, valorGlosa: 25, glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaValor: "0.00" };

describe("protocolo estruturado exato", () => {
  const scope = (protocolo?: string) => criarEscopoDemonstrativo({ estabelecimentoId: 7, competencias: [], datasPagto: [], protocolo });
  it("não apara espaços, não perde zeros e inclui filtro no cache/escopo", () => {
    expect(JSON.parse(scope(" 000123 ")).protocolo).toBe(" 000123 ");
    expect(scope("000123")).not.toBe(scope("123"));
    expect(scope("000123")).not.toBe(scope(" 000123 "));
    expect(scope("000123")).not.toBe(scope());
    expect(scope("")).toBe(scope());
    expect(scope(" ")).not.toBe(scope());
    expect(MAX_PROTOCOLO_DEMONSTRATIVO).toBe(50);
    expect(MAX_RECURSAR_MARCADOS_DEMONSTRATIVO).toBe(500);
  });
});

describe("recursar aceite da equipe, não estornar pagamento", () => {
  it.each([true, 1, "1"])("aceite operacional %s", glosaAceita => {
    expect(isItemRecursavelDemonstrativo({ ...base, glosaAceita, classificacaoGlosa: null })).toBe(true);
  });
  it.each(["aceitar", "auto_aceitar"])("aceite registrado %s", classificacaoGlosa => {
    const row = { ...base, classificacaoGlosa, glosaAceita: false };
    expect(isItemAceitoDemonstrativo(row)).toBe(true);
    expect(isItemRecursavelDemonstrativo(row)).toBe(true);
  });
  it.each([
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "45.60" },
    { glosaAcatadaSituacao: "conflito" }, { glosaAcatadaSituacao: "vinculo_ambiguo" },
    { glosaAcatadaSituacao: "registro_invalido" }, { glosaAcatadaSituacao: undefined },
    { glosaAcatadaSituacao: "desconhecida" }, { glosaAcatadaValor: undefined },
    { glosaAcatadaValor: "45.60" }, { glosaAcatadaValor: 0 }, { glosaAcatadaManualValor: "malformado" },
    { glosaAcatadaManualValor: "1.00" }, { valorGlosa: 0 }, { valorGlosa: undefined },
    { valorGlosa: NaN }, { valorGlosa: -1 }, { valorGlosa: "inválido" },
    { recursoId: 123 }, { recursoId: 0 }, { recursoId: "" }, { recursoId: undefined },
    { recursoStatus: "enviado" }, { recursoStatus: "deferido" }, { recursoStatus: undefined },
    { fonte: "envio-informativo" }, { fonte: undefined }, { somenteLeitura: true },
    { somenteLeitura: null }, { somenteLeitura: 0 }, { somenteLeitura: "false" },
    { id: 0 }, { id: -1 }, { id: 1.5 }, { id: NaN }, { id: Number.MAX_SAFE_INTEGER + 1 },
    { glosaAceita: false, classificacaoGlosa: "recursar" },
  ])("exclui dados inelegíveis ou cobertura ausente: %j", override => {
    expect(isItemRecursavelDemonstrativo({ ...base, ...override })).toBe(false);
  });
  it("seleção mista usa somente IDs elegíveis, reais e únicos; preserva fixture", () => {
    const rows = Object.freeze([Object.freeze(base), Object.freeze({ ...base, id: 12, glosaAcatadaSituacao: "paga", glosaAcatadaValor: "45.60" }), Object.freeze({ ...base, id: 13, recursoId: 99 }), Object.freeze(base)]);
    const snapshot = JSON.stringify(rows);
    expect(idsRecursaveisDemonstrativo([...rows])).toEqual([11]);
    expect(JSON.stringify(rows)).toBe(snapshot);
  });
  it("estado legado sem_recurso permite aceite não pago", () => {
    expect(isItemRecursavelDemonstrativo({ ...base, recursoStatus: "sem_recurso" })).toBe(true);
  });
  it("recurso_criado sem vínculo permite reverter somente a decisão de aceite não paga", () => {
    expect(idsRecursaveisDemonstrativo([{ ...base, glosaAceita: false, recursoStatus: "recurso_criado" }])).toEqual([11]);
    expect(idsRecursaveisDemonstrativo([{ ...base, recursoStatus: "recurso_criado", recursoId: 123 }])).toEqual([]);
  });
  it.each(["", "recurso_enviado", "recurso_deferido", "recurso_indeferido", "desconhecido"])("não autoriza estado fora do contrato: %s", recursoStatus => {
    expect(isItemRecursavelDemonstrativo({ ...base, recursoStatus })).toBe(false);
  });
  it("duplicata conflitante não autoriza a PK", () => {
    expect(idsRecursaveisDemonstrativo([base, { ...base, glosaAcatadaSituacao: "conflito" }])).toEqual([]);
  });
  it.each([null, "pendente"])("pendente %s permite marcar A recursar com flag conhecida de não aceite", classificacaoGlosa => {
    for (const glosaAceita of [null, false, 0, "0"]) {
      expect(isItemRecursavelDemonstrativo({ ...base, classificacaoGlosa, glosaAceita })).toBe(true);
    }
  });
  it.each(["recursar", "auto_recursar"])("%s sem aceite já registrado é noop; aceite operacional mantém reversão legada", classificacaoGlosa => {
    for (const glosaAceita of [false, null, 0, "0"]) {
      expect(isItemRecursavelDemonstrativo({ ...base, classificacaoGlosa, glosaAceita })).toBe(false);
    }
    for (const glosaAceita of [true, 1, "1"]) {
      expect(isItemRecursavelDemonstrativo({ ...base, classificacaoGlosa, glosaAceita })).toBe(true);
    }
  });
  it.each([
    { classificacaoGlosa: undefined }, { classificacaoGlosa: "desconhecida" },
    { classificacaoGlosa: "refaturar" }, { glosaAceita: undefined }, { glosaAceita: "false" },
    { glosaAceita: "true" }, { glosaAceita: 2 },
  ])("falha fechada para valores de decisão desconhecidos: %j", override => {
    expect(isItemRecursavelDemonstrativo({ ...base, ...override })).toBe(false);
  });
  it("contador inclui aceitos e pendentes, exclui já A recursar", () => {
    const rows = [base, { ...base, id: 12, classificacaoGlosa: "pendente", glosaAceita: false },
      { ...base, id: 13, classificacaoGlosa: null, glosaAceita: null },
      { ...base, id: 14, classificacaoGlosa: "auto_recursar", glosaAceita: false }];
    expect(idsRecursaveisDemonstrativo(rows)).toEqual([11, 12, 13]);
  });
});

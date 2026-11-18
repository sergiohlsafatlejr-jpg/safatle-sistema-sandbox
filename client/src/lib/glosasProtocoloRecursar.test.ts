import { describe, expect, it } from "vitest";
import { criarEscopoDemonstrativo, idsRecursaveisDemonstrativo, isItemAceitoDemonstrativo, isItemRecursavelDemonstrativo, MAX_PROTOCOLO_DEMONSTRATIVO, MAX_RECURSAR_MARCADOS_DEMONSTRATIVO } from "@/components/recurso-glosa/recursoGlosaDemonstrativo";

const base = { id: 11, fonte: "demo", glosaAceita: true, classificacaoGlosa: "aceitar", recursoId: null, recursoStatus: null, glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaValor: "0.00" };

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
    { recursoId: 123 }, { recursoId: 0 }, { recursoId: "" }, { recursoId: undefined },
    { recursoStatus: "enviado" }, { recursoStatus: "deferido" },
    { fonte: "envio-informativo" }, { fonte: undefined }, { somenteLeitura: true },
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
});

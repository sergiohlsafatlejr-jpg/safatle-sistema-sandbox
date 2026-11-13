import { describe, expect, it } from "vitest";
import { statusDecisaoAgrupada, statusDecisaoIndividual } from "./decisaoStatusExibicao";

describe("status da decisão — somente exibição", () => {
  it.each([
    ["recursar", "A recursar (Sim)"], ["aceitar", "Glosa aceita (Não)"],
    [null, "Sem decisão Sim/Não registrada"], [undefined, "Sem decisão Sim/Não registrada"],
    ["auto_recursar", "Sem decisão Sim/Não registrada"], ["pendente", "Sem decisão Sim/Não registrada"],
    [true, "Sem decisão Sim/Não registrada"], ["Sim", "Sem decisão Sim/Não registrada"],
  ])("classificação gravada %s => %s", (valor, rotulo) => {
    expect(statusDecisaoIndividual(valor).rotulo).toBe(rotulo);
  });

  it.each([
    [3, 0, 0, "A recursar (Sim)"], [0, 2, 0, "Glosa aceita (Não)"],
    [0, 0, 4, "Sem decisão Sim/Não registrada"], [0, 0, 0, "Sem decisão Sim/Não registrada"],
    [2, 1, 0, "Decisões mistas/parciais"], [2, 0, 1, "Decisões mistas/parciais"],
    [0, 1, 1, "Decisões mistas/parciais"], [2, 1, 3, "Decisões mistas/parciais"],
    ["2", "0", "0", "A recursar (Sim)"],
  ])("contagens %s/%s/%s => %s", (sim, nao, sem, rotulo) => {
    expect(statusDecisaoAgrupada({ qtdDecisaoRecursar: sim, qtdDecisaoAceitar: nao, qtdSemDecisao: sem }).rotulo).toBe(rotulo);
  });

  it("resumo informa as contagens recebidas, sem criar valores", () => {
    expect(statusDecisaoAgrupada({ qtdDecisaoRecursar: 2, qtdDecisaoAceitar: 1, qtdSemDecisao: 3 })).toEqual({
      tipo: "mistas-parciais", rotulo: "Decisões mistas/parciais", resumo: "Sim: 2 · Não: 1 · Sem decisão: 3",
    });
  });

  it.each([undefined, null, -1, 1.5, NaN, Infinity, true, "", "-1", "2.5", "2x", Number.MAX_SAFE_INTEGER + 1])(
    "contagem ausente/inválida %s não fabrica homogeneidade", valor => {
      const result = statusDecisaoAgrupada({ qtdDecisaoRecursar: 2, qtdDecisaoAceitar: 0, qtdSemDecisao: valor });
      expect(result.rotulo).toBe("Sem decisão Sim/Não registrada");
      expect(result.resumo).toBe("Contagens de decisão não disponíveis.");
    },
  );

  it("não usa classificação do grupo, URL, flag operacional ou filtro; não modifica a entrada", () => {
    const entrada = Object.freeze({ qtdDecisaoRecursar: 0, qtdDecisaoAceitar: 1, qtdSemDecisao: 0,
      classificacaoGlosa: "recursar", decisaoAnalise: "recursar", statusRecurso: "Finalizado", glosaAceita: false,
      valorGlosa: 999, valorRecurso: 777 });
    expect(statusDecisaoAgrupada(entrada).rotulo).toBe("Glosa aceita (Não)");
    expect(entrada.glosaAceita).toBe(false);
    expect(entrada.valorRecurso).toBe(777);
  });
});

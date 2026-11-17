import { describe, expect, it } from "vitest";
import { contestavelPorContrato, idsContestaveisContrato, resumirComparativoContratual } from "../client/src/components/recurso-glosa/recursoGlosaContrato";
describe("PR184 UI contratual", () => {
  const base = { id: 1, classificacaoContrato: "glosa_indevida" as const, valorRecursoSugeridoContrato: 50.1 };
  it("mantém os dois comportamentos originais: IDs deduplicados e resumo em centavos", () => {
    const linhas = [base, { ...base, id: 2, valorRecursoSugeridoContrato: 0.2, justificativa: "manual" }, { ...base, id: 3, glosaAceita: true }, { id: 4, classificacaoContrato: "glosa_contratual_legitima" as const }, { id: 5, classificacaoContrato: "conforme_contrato" as const }, { id: 6, classificacaoContrato: "sem_preco_tabela" as const }, { id: 7, classificacaoContrato: "indeterminado" as const }, { id: 8, classificacaoContrato: "auditoria_indisponivel" as const }, { id: 9 }];
    expect(idsContestaveisContrato([...linhas, base])).toEqual([1,2]);
    expect(resumirComparativoContratual(linhas)).toEqual({ total: 9, contestaveis: 2, contestaveisComJustificativa: 1, valorRecuperavel: 50.3, legitimas: 1, conformes: 1, semPreco: 1, semBase: 2, indisponiveis: 1 });
  });
  it.each([{ glosaAceita: true }, { glosaAceita: 1 }, { glosaAceita: "1" }, { classificacaoGlosa: "aceitar" }, { classificacaoGlosa: "auto_aceitar" }, { recursoId: 4 }, { recursoStatus: "recurso_enviado" }, { recursoStatus: "recurso_deferido" }, { fonte: "excel" }, { id: 0 }, { valorRecursoSugeridoContrato: NaN }, { valorRecursoSugeridoContrato: Infinity }])("não autoriza ação contratual em %j", over => {
    const row = { ...base, ...over }; expect(contestavelPorContrato(row)).toBe(false); expect(resumirComparativoContratual([row]).valorRecuperavel).toBe(0);
  });
  it("flag string zero não é aceite; helpers não mutam linha", () => {
    const row = { ...base, glosaAceita: "0" }; expect(contestavelPorContrato(row)).toBe(true); expect(row).toEqual({ ...base, glosaAceita: "0" });
  });
});

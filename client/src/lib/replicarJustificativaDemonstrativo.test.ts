import { describe, expect, it } from "vitest";
import {
  fontesJustificativaSalvaDemonstrativo, isItemSeguroReplicarJustificativa,
  justificativaSalvaReplicavel, previaReplicarJustificativaDemonstrativo,
  MAX_JUSTIFICATIVA_REPLICAR, MAX_REPLICAR_JUSTIFICATIVA_MARCADOS,
  type ReplicarJustificativaRow,
} from "@/components/recurso-glosa/replicarJustificativaDemonstrativo";

const fonte = Object.freeze({ id: 11, estabelecimentoId: 7, convenioId: 8, fonte: "demo", somenteLeitura: false,
  justificativa: "  Defesa salva\ntexto exato  ", classificacaoGlosa: "recursar", glosaAceita: false,
  recursoId: null, recursoStatus: null, valorGlosa: 25, glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaValor: "0.00" });
const destino = Object.freeze({ ...fonte, id: 12, justificativa: null, classificacaoGlosa: "pendente" });
const previa = (rows: ReplicarJustificativaRow[] = [fonte, destino], selected = [11, 12], id: number | null = 11, overwrite = false) =>
  previaReplicarJustificativaDemonstrativo(rows, selected, id, 7, overwrite);

describe("replicar somente justificativa salva", () => {
  it("exige fonte explícita e não a escolhe automaticamente", () => {
    expect(previa(undefined, undefined, null).fonte).toBeNull();
    expect(previa(undefined, undefined, null).destinosIds).toEqual([]);
    expect(previa().justificativaEsperada).toBe(fonte.justificativa);
    expect(previa().destinosIds).toEqual([12]);
    expect(previa().excluidos).toBe(1);
  });
  it("preserva fonte mesmo marcada e só considera destinos selecionados e visíveis", () => {
    expect(previa([fonte, destino], [11, 999]).destinosIds).toEqual([]);
    expect(previa([fonte, destino], [12, 12]).destinosIds).toEqual([12]);
    expect(previa([destino], [12], 11).fonte).toBeNull();
  });
  it("não toma orientação ou edição como justificativa salva", () => {
    expect(justificativaSalvaReplicavel({ ...fonte, justificativa: null, classificacaoMotivo: "orientação" } as any)).toBeNull();
    expect(fontesJustificativaSalvaDemonstrativo([fonte, destino], 7, 11)).toEqual([]);
    expect(fontesJustificativaSalvaDemonstrativo([fonte, destino], 7).map(r => r.id)).toEqual([11]);
  });
  it.each([null, undefined, "", " \n ", 123, "a".repeat(MAX_JUSTIFICATIVA_REPLICAR + 1)])("fonte com texto inválido %j não é oferecida", justificativa => {
    expect(justificativaSalvaReplicavel({ ...fonte, justificativa })).toBeNull();
  });
  it("mantém existentes por padrão e sobrescreve só com opção explícita", () => {
    const preenchido = { ...destino, justificativa: "Outra defesa" };
    expect(previa([fonte, preenchido]).mantidosExistentes).toBe(1);
    expect(previa([fonte, preenchido]).destinosIds).toEqual([]);
    expect(previa([fonte, preenchido], [11, 12], 11, true).destinosIds).toEqual([12]);
  });
  it("aceita o contrato atual fonte demo sem somenteLeitura ou estabelecimentoId", () => {
    const { somenteLeitura: _fonteLeitura, estabelecimentoId: _fonteHospital, ...fonteApi } = fonte;
    const { somenteLeitura: _destinoLeitura, estabelecimentoId: _destinoHospital, ...destinoApi } = destino;
    expect(fontesJustificativaSalvaDemonstrativo([fonteApi, destinoApi], 7).map(row => row.id)).toEqual([11]);
    expect(previa([fonteApi, destinoApi]).destinosIds).toEqual([12]);
  });
  it.each([true, null, "false", "0", 0, 1])("não oferece fonte com somenteLeitura inválido %j", somenteLeitura => {
    expect(fontesJustificativaSalvaDemonstrativo([{ ...fonte, somenteLeitura }], 7)).toEqual([]);
  });
  it.each([false, true])("texto idêntico não anuncia alteração, sobrescrever=%s", overwrite => {
    const igual = { ...destino, justificativa: fonte.justificativa };
    expect(previa([fonte, igual], [11, 12], 11, overwrite).destinosIds).toEqual([]);
    expect(previa([fonte, igual], [11, 12], 11, overwrite).excluidos).toBe(2);
  });
  it.each([
    { convenioId: 9 }, { convenioId: null }, { convenioId: "8" }, { estabelecimentoId: 9 },
    { estabelecimentoId: null }, { fonte: "envio-informativo" }, { fonte: undefined },
    { somenteLeitura: true }, { somenteLeitura: null }, { somenteLeitura: "false" },
    { recursoId: 99 }, { recursoId: undefined }, { recursoStatus: "enviado" }, { recursoStatus: undefined },
    { classificacaoGlosa: "aceitar" }, { classificacaoGlosa: "auto_aceitar" }, { classificacaoGlosa: undefined },
    { glosaAceita: true }, { glosaAceita: "false" }, { glosaAceita: undefined },
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "1.00" }, { glosaAcatadaSituacao: "conflito" },
    { glosaAcatadaSituacao: "vinculo_ambiguo" }, { glosaAcatadaSituacao: undefined },
    { glosaAcatadaValor: undefined }, { glosaAcatadaValor: "1.00" },
    { valorGlosa: 0 }, { valorGlosa: -1 }, { valorGlosa: "invalido" }, { valorGlosa: undefined },
    { justificativa: undefined }, { justificativa: 123 }, { id: 0 }, { id: NaN }, { id: 1.1 },
  ])("bloqueia destino sem prova ou diferente operadora/hospital: %j", override => {
    expect(previa([fonte, { ...destino, ...override }] as any).destinosIds).toEqual([]);
  });
  it("fonte aceita, paga ou vinculada só é lida e preservada, não autorizada como destino", () => {
    const paga = { ...fonte, glosaAceita: true, recursoId: 99, glosaAcatadaSituacao: "paga", glosaAcatadaValor: "1.00" };
    expect(fontesJustificativaSalvaDemonstrativo([paga], 7).map(row => row.id)).toEqual([11]);
    expect(previa([paga, destino], [11, 12]).destinosIds).toEqual([12]);
    expect(isItemSeguroReplicarJustificativa(paga, 7)).toBe(false);
  });
  it.each([null, "pendente", "recursar", "auto_recursar"])("permite classificação segura %s sem a alterar", classificacaoGlosa => {
    expect(isItemSeguroReplicarJustificativa({ ...destino, classificacaoGlosa }, 7)).toBe(true);
  });
  it("bloqueia duplicatas conflitantes da fonte e destinos", () => {
    expect(previa([fonte, { ...fonte, justificativa: "texto mudou" }, destino]).fonte).toBeNull();
    expect(previa([fonte, destino, { ...destino, recursoId: 99 }] as any).destinosIds).toEqual([]);
    expect(previa([fonte, destino, destino]).destinosIds).toEqual([12]);
  });
  it("prévia não muda valores, classificação, status ou texto das fixtures", () => {
    const rows = Object.freeze([fonte, destino]);
    const snapshot = JSON.stringify(rows);
    previa([...rows]);
    expect(JSON.stringify(rows)).toBe(snapshot);
    expect(MAX_REPLICAR_JUSTIFICATIVA_MARCADOS).toBe(500);
  });
});

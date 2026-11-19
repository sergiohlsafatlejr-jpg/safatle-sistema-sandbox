import { describe, expect, it } from "vitest";
import { confirmarManualSadtValido, retiradasPendentesSadt, mesmaComposicaoSadt } from "./sadtConfirmacao";
const base = { revisao: "a".repeat(64), contaIds: [1, 2], declarado: true, protocolo: "SYN-EXTERNAL-ACK", metodo: "manual" };
describe("UI SADT — callbacks seguros sem Chromium", () => {
  it("confirma somente protocolo externo após declaração e revisão completa", () => expect(confirmarManualSadtValido(base)).toBe(true));
  it.each([{ declarado: false }, { protocolo: " " }, { protocolo: "PROT-SADT-3-1" }, { metodo: "rpa_portal" }, { metodo: "webservice_tiss" }, { revisao: undefined }, { contaIds: [1, 1] }])("guarda bloqueia %j", extra => expect(confirmarManualSadtValido({ ...base, ...extra })).toBe(false));
  it("callback de retirada parcial não marca outras como tratadas", () => { const restantes = retiradasPendentesSadt([{ id: 1 }, { id: 2 }, { id: 3 }], [2]); expect(restantes).toEqual([{ id: 1 }, { id: 3 }]); expect(restantes.length === 0).toBe(false); });
  it("callback concluído somente após processamento de todas as retiradas", () => expect(retiradasPendentesSadt([{ id: 1 }], [1])).toEqual([]));
  it("revisão de subconjunto não é aceita pelo modal", () => { expect(mesmaComposicaoSadt([1], [1, 2])).toBe(false); expect(mesmaComposicaoSadt(undefined, [1])).toBe(false); expect(mesmaComposicaoSadt([1, 2], [2, 1])).toBe(true); });
});

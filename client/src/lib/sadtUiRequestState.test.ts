import { describe, expect, it } from "vitest";
import { createSadtUiRequestState, sadtUiIdsContext, sadtUiRevisaoValida } from "./sadtUiRequestState";

describe("SADT UI request tickets — fail closed", () => {
  it("aceita somente o ticket corrente do mesmo contexto", () => {
    const state = createSadtUiRequestState();
    const ticket = state.issue("hospital101/conv31/loteA/arquivo401/11,12,13");
    expect(state.isCurrent(ticket, ticket.context)).toBe(true);
    expect(state.isCurrent(ticket, "hospital202/conv32/loteB/arquivo402/21,22,23")).toBe(false);
    expect(state.isCurrent(undefined, ticket.context)).toBe(false);
    expect(Object.isFrozen(ticket)).toBe(true);
  });
  it("cancelamento/fechamento invalida ticket mesmo sem outra emissão", () => {
    const state = createSadtUiRequestState(); const old = state.issue("A");
    state.invalidate(); expect(state.isCurrent(old, "A")).toBe(false);
  });
  it("nova revisão invalida a anterior inclusive na mesma chave", () => {
    const state = createSadtUiRequestState(); const old = state.issue("A"); const next = state.issue("A");
    expect(state.isCurrent(old, "A")).toBe(false); expect(state.isCurrent(next, "A")).toBe(true);
  });
  it("ABA de contexto não ressuscita ticket de sessão antiga", () => {
    const state = createSadtUiRequestState(); const old = state.issue("A");
    state.invalidate(); state.issue("B"); state.invalidate(); const next = state.issue("A");
    expect(state.isCurrent(old, "A")).toBe(false); expect(state.isCurrent(next, "A")).toBe(true);
  });
  it("operações múltiplas não permitem callback antigo no ticket mais novo", () => {
    const state = createSadtUiRequestState(); const first = state.issue("A"); const second = state.issue("B"); const third = state.issue("A");
    expect(state.isCurrent(first, "A")).toBe(false); expect(state.isCurrent(second, "B")).toBe(false);
    expect(state.isCurrent(third, "A")).toBe(true);
  });
  it("cada relógio é isolado mesmo com geração e serial iguais", () => {
    const left = createSadtUiRequestState(); const right = createSadtUiRequestState();
    const ticket = left.issue("A"); right.issue("A");
    expect(right.isCurrent(ticket, "A")).toBe(false); expect(left.isCurrent(ticket, "A")).toBe(true);
  });
  it("File usa identidade não nome/tamanho/metadados iguais", () => {
    const state = createSadtUiRequestState(); const file = { name: "synthetic.xml", size: 1 }; const twin = { ...file };
    const ticket = state.issue("A", file);
    expect(state.isCurrent(ticket, "A", file)).toBe(true);
    expect(state.isCurrent(ticket, "A", twin)).toBe(false);
    expect(state.isCurrent(ticket, "A")).toBe(false);
  });
  it("retornar ao mesmo File depois de editar não ressuscita await", () => {
    const state = createSadtUiRequestState(); const file = {}; const old = state.issue("A", file);
    state.invalidate(); const next = state.issue("A", file);
    expect(state.isCurrent(old, "A", file)).toBe(false); expect(state.isCurrent(next, "A", file)).toBe(true);
  });
  it("canonicaliza conjunto sem alterar original nem remover duplicados", () => {
    const ids = [13,11,12]; expect(sadtUiIdsContext(ids)).toEqual([11,12,13]); expect(ids).toEqual([13,11,12]);
    expect(sadtUiIdsContext([11,11])).toEqual([11,11]); expect(sadtUiIdsContext(undefined)).toBe(null);
  });
  it.each([undefined, "", "a", "g".repeat(64), "a".repeat(63), "a".repeat(65), 123])("bloqueia revisão inválida %s", value => {
    expect(sadtUiRevisaoValida(value)).toBe(false);
  });
  it("aceita revisão SHA256 lowercase integral", () => expect(sadtUiRevisaoValida("a".repeat(64))).toBe(true));
});

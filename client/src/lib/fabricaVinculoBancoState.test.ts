import { describe, expect, it } from "vitest";
import { FabricaVinculoBancoState } from "./fabricaVinculoBancoState";
const a = { id: 9, hospitalEstabelecimentoId: 20, numeroAtendimento: "AT-A", expectedVersion: "a".repeat(64) };
describe("modal vínculo — tickets voláteis", () => {
  it("consome apenas uma vez e permite segunda busca", () => {
    const s = new FabricaVinculoBancoState(); s.open(a); const t = s.begin(a)!;
    expect(s.consume(t)).toBe(true); expect(s.consume(t)).toBe(false);
    expect(s.consume(s.begin(a)!)).toBe(true);
  });
  it.each(["id", "hospitalEstabelecimentoId", "numeroAtendimento", "expectedVersion"])("troca de %s recusa ticket e pedido de alvo antigo", key => {
    const s = new FabricaVinculoBancoState(); s.open(a); const t = s.begin(a)!;
    const b = { ...a, [key]: typeof a[key as keyof typeof a] === "number" ? 99 : "OUTRO" };
    s.open(b); expect(s.consume(t)).toBe(false); expect(s.begin(a)).toBeNull(); expect(s.matches(b)).toBe(true);
  });
  it("fechar/reabrir a mesma identidade invalida abertura antiga", () => {
    const s = new FabricaVinculoBancoState(); s.open(a); const t = s.begin(a)!;
    s.close(); expect(s.isOpen).toBe(false); s.open(a); expect(s.consume(t)).toBe(false);
    expect(s.begin(a)!.opening).not.toBe(t.opening);
  });
  it("digitação/invalidação recusa sucesso e erro antigos", () => {
    const s = new FabricaVinculoBancoState(); s.open(a); const t = s.begin(a)!; s.invalidate();
    expect(s.isCurrent(t)).toBe(false); expect(s.consume(t)).toBe(false); expect(s.matches(a)).toBe(true);
  });
  it("nova consulta ou sync substitui geração anterior", () => {
    const s = new FabricaVinculoBancoState(); s.open(a); const old = s.begin(a)!; const next = s.begin(a)!;
    expect(next.generation).toBeGreaterThan(old.generation); expect(s.consume(old)).toBe(false); expect(s.consume(next)).toBe(true);
  });
});

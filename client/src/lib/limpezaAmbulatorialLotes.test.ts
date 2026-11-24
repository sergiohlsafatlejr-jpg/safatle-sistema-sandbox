import { describe, expect, it } from "vitest";
import {
  chaveIdentidadeLimpeza,
  erroSeguroLimpeza,
  filtrosLimpezaAmbulatorial,
  hashRevisaoLimpezaValido,
  identidadeDentroFiltros,
  identidadeLimpezaAmbulatorial,
  moedaLoteLimpeza,
  protocoloManualLimpezaValido,
} from "./limpezaAmbulatorialLotes";
const filtros = {
  hospitalFiltro: "1",
  convenioFiltro: "56",
  competenciaFiltro: "2026-11",
  tipoAtendimentoFiltro: "pronto_socorro",
};
const identidade = {
  hospitalEstabelecimentoId: 1,
  convenioId: 56,
  numeroLote: "FICTICIO",
  competencia: "2026/11",
  tipoAtendimento: "pronto_socorro" as const,
  arquivoXmlFinalId: 11,
};
describe("limpeza ambulatorial por lote — guardas frontend", () => {
  it("normaliza mês YYYY-MM e mantém YYYY/MM com PS", () => {
    expect(filtrosLimpezaAmbulatorial(filtros)).toEqual({
      hospitalEstabelecimentoId: 1,
      convenioId: 56,
      competencia: "2026/11",
      tipoAtendimento: "pronto_socorro",
    });
    expect(
      filtrosLimpezaAmbulatorial({ ...filtros, competenciaFiltro: "2026/11" })
    ).toEqual(filtrosLimpezaAmbulatorial(filtros));
  });
  it("todos/todas não envia IDs ou competência inválida", () => {
    expect(
      filtrosLimpezaAmbulatorial({
        hospitalFiltro: "todos",
        convenioFiltro: "todos",
        competenciaFiltro: "",
        tipoAtendimentoFiltro: "todos",
      })
    ).toEqual({
      hospitalEstabelecimentoId: undefined,
      convenioId: undefined,
      competencia: undefined,
      tipoAtendimento: "todos",
    });
    for (const patch of [
      { hospitalFiltro: "0" },
      { convenioFiltro: "abc" },
      { competenciaFiltro: "2026-13" },
      { tipoAtendimentoFiltro: "internacao" },
    ])
      expect(filtrosLimpezaAmbulatorial({ ...filtros, ...patch })).toBeNull();
  });
  it("identidade integral não transmite dados da listagem/contaIds", () => {
    const expanded = {
      ...identidade,
      contaIds: [1],
      paciente: "NÃO ENVIAR",
      totalGuias: 1,
    };
    expect(identidadeLimpezaAmbulatorial(expanded)).toEqual(identidade);
    expect(chaveIdentidadeLimpeza(expanded)).toEqual(
      chaveIdentidadeLimpeza(identidade)
    );
    for (const patch of [
      { hospitalEstabelecimentoId: 2 },
      { convenioId: 57 },
      { numeroLote: "OUTRO" },
      { competencia: "2026/10" },
      { tipoAtendimento: "ambulatorio_sadt" as const },
      { arquivoXmlFinalId: 12 },
    ])
      expect(chaveIdentidadeLimpeza({ ...identidade, ...patch })).not.toEqual(
        chaveIdentidadeLimpeza(identidade)
      );
  });
  it("não permite transportar lote para filtros discrepantes", () => {
    const normalized = filtrosLimpezaAmbulatorial(filtros)!;
    expect(identidadeDentroFiltros(identidade, normalized)).toBe(true);
    for (const patch of [
      { hospitalEstabelecimentoId: 2 },
      { convenioId: 57 },
      { competencia: "2026/10" },
      { tipoAtendimento: "ambulatorio_sadt" as const },
    ])
      expect(
        identidadeDentroFiltros({ ...identidade, ...patch }, normalized)
      ).toBe(false);
  });
  it("exige hash SHA256 completo e protocolo externo obrigatório", () => {
    expect(hashRevisaoLimpezaValido("a".repeat(64))).toBe(true);
    for (const value of [undefined, "", "a".repeat(63), "z".repeat(64)])
      expect(hashRevisaoLimpezaValido(value)).toBe(false);
    expect(protocoloManualLimpezaValido("  EXT-FICTICIO-123  ")).toBe(true);
    for (const value of ["", "  ", "ab", "a".repeat(121), "EXT\n123"])
      expect(protocoloManualLimpezaValido(value)).toBe(false);
  });
  it("não perde precisão monetária nem disfarça erro como zero", () => {
    expect(moedaLoteLimpeza("9007199254740993.12")).toBe(
      "R$ 9.007.199.254.740.993,12"
    );
    expect(moedaLoteLimpeza("0.00")).toBe("R$ 0,00");
    expect(moedaLoteLimpeza("error")).toBe("Valor indisponível");
  });
  it("sanitiza SQL/URLs internas, diferencia conflito e excesso de grupos", () => {
    for (const phase of ["listagem", "revisao", "mutacao"] as const)
      expect(
        erroSeguroLimpeza(
          new Error("SELECT DATABASE_URL https://private.local/patient"),
          phase
        )
      ).not.toMatch(/SELECT|DATABASE_URL|https|patient/);
    expect(
      erroSeguroLimpeza({ data: { code: "CONFLICT" } }, "mutacao")
    ).toMatch(/Atualize os lotes e revise novamente/);
    expect(
      erroSeguroLimpeza({ data: { code: "BAD_REQUEST" } }, "listagem")
    ).toMatch(/100 grupos/);
  });
});

import { describe, expect, it } from "vitest";
import { identidadeBuscaRecepcao, podeImportarItensBuscaRecepcao, type IdentidadeRecepcao } from "./fabricaRecepcaoManual";

const dados: IdentidadeRecepcao = {
  hospitalId: "101", numeroContaHospital: "SYN-001", numeroGuia: "GUIA-SYN",
  numeroAtendimento: "ATD-SYN", nomePaciente: "Paciente Sintético A",
  convenioId: "11", convenioNome: "Convênio Sintético A", tipoAtendimento: "internacao",
  dataEntrada: "2026-11-01", dataAlta: "2026-11-02", dataRecebimento: "2026-11-03",
};
const identidade = identidadeBuscaRecepcao(dados);
const preview = { encontrada: true, cabecalho: { numeroContaHospital: "SYN-001" }, itensInfo: { possuiItensBaixados: true } };

describe("Recepção manual — importação remota somente opt-in atual", () => {
  it("número e guia preenchidos não autorizam importação sem prévia", () => {
    expect(podeImportarItensBuscaRecepcao(false, null, null, identidade)).toBe(false);
    expect(podeImportarItensBuscaRecepcao(true, null, null, identidade)).toBe(false);
  });
  it("prévia com itens não autoriza sem escolha explícita", () => {
    expect(podeImportarItensBuscaRecepcao(false, preview, identidade, identidade)).toBe(false);
  });
  it("autoriza somente escolha explícita com prévia completa e identidade atual", () => {
    expect(podeImportarItensBuscaRecepcao(true, preview, identidade, identidade)).toBe(true);
  });
  it.each([null, {}, { encontrada: false }, { encontrada: true }, { encontrada: true, cabecalho: { numeroContaHospital: "  " }, itensInfo: { possuiItensBaixados: true } }, { encontrada: true, cabecalho: { numeroContaHospital: "SYN-001" }, itensInfo: { possuiItensBaixados: false } }])("prévia inválida ou sem itens nunca autoriza: %s", (invalido) => {
    expect(podeImportarItensBuscaRecepcao(true, invalido, identidade, identidade)).toBe(false);
  });
  it.each(Object.keys(dados) as (keyof IdentidadeRecepcao)[])("alteração em %s invalida a identidade e a autorização", (campo) => {
    const atual = identidadeBuscaRecepcao({ ...dados, [campo]: `${dados[campo]}-alterado` });
    expect(atual).not.toBe(identidade);
    expect(podeImportarItensBuscaRecepcao(true, preview, identidade, atual)).toBe(false);
  });
  it("identidade invalidada não volta a autorizar nem ao retornar à mesma conta", () => {
    expect(podeImportarItensBuscaRecepcao(true, preview, null, identidade)).toBe(false);
  });
  it("serialização é determinística e não confunde campos separados por delimitadores", () => {
    expect(identidadeBuscaRecepcao({ ...dados })).toBe(identidade);
    expect(identidadeBuscaRecepcao({ ...dados, nomePaciente: "A|B", numeroGuia: "C" }))
      .not.toBe(identidadeBuscaRecepcao({ ...dados, nomePaciente: "A", numeroGuia: "B|C" }));
  });
});

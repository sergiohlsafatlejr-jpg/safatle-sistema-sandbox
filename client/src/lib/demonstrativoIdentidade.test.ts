import { describe, expect, it } from "vitest";
import { indexarDicionarioDemonstrativo } from "../components/recurso-glosa/demonstrativoIdentidade";
import { resolverGlosaDicionario } from "../../../shared/glossaryGlosas";

describe("dicionário indexado do demonstrativo", () => {
  const motivos = [
    { codigo: " 1701 ", descricao: "Personalizado fictício", grupo: " Grupo " },
    { codigo: "1701", descricao: "Duplicado não prevalece" },
    { codigo: "9999", descricao: "" },
    { codigo: "9999", descricao: "Duplicado não deve prevalecer sobre vazio" },
    { codigo: "FICT", descricao: " Código alfanumérico fictício " },
  ];
  const resolver = indexarDicionarioDemonstrativo(motivos);
  it.each([
    [null, null],
    ["", ""],
    ["1701", "1701 - Operadora fictícia"],
    ["1701 - Texto", null],
    [null, "1701: Descrição operadora"],
    ["9999", "Fallback fictício"],
    ["FICT", "Texto sintético"],
    ["Código não catalogado", "Outro texto"],
    ["12345678901234567890", ""],
  ])("mantém o resolver original para %s / %s", (codigo, motivo) => {
    expect(resolver(codigo, motivo)).toEqual(
      resolverGlosaDicionario(codigo, motivo, motivos)
    );
  });
  it("reconstruir índice incorpora alteração do cache, sem alterar origem", () => {
    const antes = JSON.stringify(motivos);
    expect(
      indexarDicionarioDemonstrativo([
        { codigo: "1701", descricao: "Nova revisão" },
      ])("1701")?.descricao
    ).toBe("Nova revisão");
    expect(JSON.stringify(motivos)).toBe(antes);
  });
});

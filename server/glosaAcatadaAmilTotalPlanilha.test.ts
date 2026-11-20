import { describe, expect, it } from "vitest";
import {
  interpretarGlosaAcatadaOrientacao as parse,
  ORIENTACAO_P2_REGEX, ORIENTACAO_P3_REGEX, ORIENTACAO_P4_REGEX,
  ORIENTACAO_P3_CAUDA_REGEX, ORIENTACAO_P3_CAUDA_PARCIAL_REGEX, ORIENTACAO_WRAPPER,
} from "./glosaAcatadaOrientacao";

// Referências, datas e valores inventados; nenhum Excel ou dado hospitalar.
const p4 = (valor = "120,00", data = "10/06/2026", ref = "123456") =>
  `LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso ${ref} – pago em ${data}): R$ ${valor} recuperado. Glosa resolvida – baixar do pendente.`;
const p3 = (valor = "90,00", saldo = "30,00") => p4(valor).replace(" Glosa resolvida", ` Saldo R$ ${saldo} sem direito contratual (recomendado já atingido). Glosa resolvida`);
const total = (valor = "120,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Total (100%).`;
const parcial = (valor = "90,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Parcial.`;
const p2 = (valor = "90,00") => `Recurso acatado – R$ ${valor} recuperado.`;
const wrapper = (head = p4(), tail = total()) => `${head}${ORIENTACAO_WRAPPER}${tail}`;
const interpretar = (texto: unknown, glosa = "120.00", nome: string | null = "Amil") => parse(texto, nome, glosa);
const semValor = (estado: string) => ({ estado, valor: null, dataTextual: null });

describe("Amil planilha: P4 TOTAL sem Saldo, igualdade do próprio item", () => {
  it.each([p4(), wrapper()])("reconhece o texto fechado com uma única recuperação: %s", texto => {
    expect(interpretar(texto)).toEqual({ estado: "valida", valor: "120.00", dataTextual: "2026-06-10" });
  });
  it.each([
    ["0,01", "0.01", "0.01"], ["0,30", "0.30", "0.30"], ["120,00", "120", "120.00"],
    ["1.234,56", "1234.56", "1234.56"], ["12.345.678,90", "12345678.90", "12345678.90"],
    ["99.999.999,99", "99999999.99", "99999999.99"], ["99999999,99", "99999999.99", "99999999.99"],
  ])("igualdade decimal BR sem arredondar %s = %s", (valor, glosa, canonico) => {
    for (const texto of [p4(valor), wrapper(p4(valor), total(valor))]) {
      expect(interpretar(texto, glosa)).toEqual({ estado: "valida", valor: canonico, dataTextual: "2026-06-10" });
    }
  });
  it.each([
    ["90,00", "120.00"], ["119,99", "120.00"], ["120,01", "120.00"], ["0,00", "0.00"],
    ["0,00", "120.00"], ["120,00", "0"], ["120,00", "-120.00"], ["120,00", "120.001"],
    ["120,00", "120,00"], ["120,00", "NaN"], ["120,00", ""], ["100000000,00", "100000000.00"],
  ])("sem Saldo só paga positivo e exatamente igual: %s / %s", (valor, glosa) => {
    expect(interpretar(p4(valor), glosa)).toEqual(semValor("invalida"));
    expect(interpretar(wrapper(p4(valor), total(valor)), glosa)).toEqual(semValor("invalida"));
  });
  it.each(["", "-120,00", "+120,00", "0120,00", "120.00", "120,000", "1,234.56", "1.23,45", "1e2,00", "NaN", "∞", "１２０,００", "999.999.999,99"]) ("moeda fechada: %s", valor => {
    expect(interpretar(p4(valor)).estado).toBe("invalida");
    expect(interpretar(wrapper(p4(), total(valor))).estado).toBe("invalida");
  });
  it.each(["120.00\n", "120.00\r", "120.00\t", "120.00\x00", "120.00\x7f"]) ("glosa com controle não paga: %s", glosa => {
    expect(interpretar(p4(), glosa)).toEqual(semValor("invalida"));
  });
  it("valor divergente de cauda válida é conflito, sem escolher/somar", () => {
    expect(interpretar(wrapper(p4(), total("90,00")))).toEqual(semValor("conflito"));
  });
  it.each([parcial("120,00"), p2("120,00"), total("0,00"), total("120,01"), `${total()} Não.`, total().replace("100%", "90%")])("P4 aceita somente cauda Total exata: %s", tail => {
    expect(interpretar(wrapper(p4(), tail))).toEqual(semValor("invalida"));
  });
});

describe("Amil planilha: P3 COM Saldo admite Parcial e preserva Total", () => {
  it.each([p3(), wrapper(p3(), parcial()), wrapper(p3(), total("90,00"))])("90 recuperado + 30 saldo = 120; não paga saldo: %s", texto => {
    expect(interpretar(texto)).toEqual({ estado: "valida", valor: "90.00", dataTextual: "2026-06-10" });
  });
  it.each([
    ["0,10", "0,20", "0.30"], ["0,01", "0,29", "0.30"], ["120,00", "0,00", "120.00"],
    ["1.234,56", "2.345,67", "3580.23"], ["99.999.999,98", "0,01", "99999999.99"],
  ])("cauda Parcial mantém soma decimal %s + %s = %s", (valor, saldo, glosa) => {
    expect(interpretar(wrapper(p3(valor, saldo), parcial(valor)), glosa)).toEqual(interpretar(p3(valor, saldo), glosa));
    expect(interpretar(wrapper(p3(valor, saldo), parcial(valor)), glosa).estado).toBe("valida");
  });
  it.each([["90,00", "29,99"], ["90,00", "30,01"], ["0,00", "120,00"], ["90,00", "-30,00"], ["90,00", "030,00"]])("soma ou moeda inválida não paga %s + %s", (valor, saldo) => {
    expect(interpretar(wrapper(p3(valor, saldo), parcial(valor)))).toEqual(semValor("invalida"));
  });
  it.each([parcial("30,00"), parcial("89,99")])("cauda não pode usar saldo ou outro valor: %s", tail => {
    expect(interpretar(wrapper(p3(), tail))).toEqual(semValor("conflito"));
  });
  it.each([p2(), parcial("0,00"), parcial("120,01"), parcial().replace("Parcial.", "Parcial (100%)."), `${parcial()} Estorno.`, parcial().replace("Situação", "Situacao")])("sem relaxar cauda Parcial: %s", tail => {
    expect(interpretar(wrapper(p3(), tail))).toEqual(semValor("invalida"));
  });
  it("catálogos separados: enriquecidas não viram P2; P4 não vira P3", () => {
    expect(new RegExp(ORIENTACAO_P4_REGEX).test(p4())).toBe(true);
    expect(new RegExp(ORIENTACAO_P3_REGEX).test(p4())).toBe(false);
    expect(new RegExp(ORIENTACAO_P4_REGEX).test(p3())).toBe(false);
    expect(new RegExp(ORIENTACAO_P3_CAUDA_REGEX).test(total())).toBe(true);
    expect(new RegExp(ORIENTACAO_P3_CAUDA_PARCIAL_REGEX).test(parcial())).toBe(true);
    for (const tail of [total(), parcial()]) expect(new RegExp(ORIENTACAO_P2_REGEX).test(tail)).toBe(false);
  });
});

describe("Amil planilha: nome, referência, data e texto permanecem fechados", () => {
  it.each([null, "amil", "AMIL", "Amil ", " Amil", "Amil Saúde", "Amiĺ", "Bradesco", "Convênio Sintético", "Amil' OR 1=1 --", "Amil\x00"]) ("convênio exatamente Amil, sem alias: %s", nome => {
    for (const texto of [p4(), wrapper(), wrapper(p3(), parcial())]) expect(interpretar(texto, "120.00", nome)).toEqual(semValor("invalida"));
  });
  it.each(["29/02/2024", "29/02/2000", "01/01/1000", "31/12/9999"]) ("data civil válida: %s", data => {
    expect(interpretar(p4("120,00", data)).estado).toBe("valida");
    expect(interpretar(wrapper(p4("120,00", data))).estado).toBe("valida");
  });
  it.each(["", "29/02/2026", "31/04/2026", "29/02/2100", "00/06/2026", "10/00/2026", "10/13/2026", "10/06/0000", "10/06/0999", "1/06/2026", "10/6/2026", "10/06/26", "2026-06-10", "10/06/２０２６"]) ("data inválida/ausente: %s", data => {
    expect(interpretar(p4("120,00", data))).toEqual(semValor("invalida"));
    expect(interpretar(wrapper(p4("120,00", data)))).toEqual(semValor("invalida"));
  });
  it.each(["0", "000008", "0".repeat(30)]) ("referência numérica ASCII de 1–30 dígitos: %s", ref => {
    expect(interpretar(p4("120,00", "10/06/2026", ref)).estado).toBe("valida");
  });
  it.each(["", "0".repeat(31), "123456A", "+123456", "-123456", "123456/01", " 123456", "123456 ", "１２３４５６", "Orizon 123456", "Não 123456", "123\t456", "123\n456", "123456' OR 1=1 --"]) ("referência fechada inválida: %s", ref => {
    expect(interpretar(p4("120,00", "10/06/2026", ref))).toEqual(semValor("invalida"));
  });
  it.each([
    (s: string) => `Não: ${s}`, (s: string) => `Hipótese: ${s}`, (s: string) => `Será pago: ${s}`,
    (s: string) => `“${s}”`, (s: string) => ` ${s}`, (s: string) => `${s} `,
    (s: string) => `${s} Estorno.`, (s: string) => `${s} Aguardando pagamento.`, (s: string) => `${s}\n`,
    (s: string) => `${s}\r\n`, (s: string) => `${s}\t`, (s: string) => `${s}\x00`, (s: string) => `${s}\x7f`,
    (s: string) => s.replace(" pago em ", " não pago em "), (s: string) => s.replace(" pago em ", " será pago em "),
    (s: string) => s.replace(" – pago em 10/06/2026", ""), (s: string) => s.replaceAll("–", "-"),
    (s: string) => s.replace("pela Amil", "pela AMIL"), (s: string) => s.replace("portal Amil", "portal amil"),
    (s: string) => s.replace("pela Amil", "pela Bradesco"), (s: string) => s.replace(/R\$ [0-9.,]+/, "USD 120,00"),
    (s: string) => s.replace("recuperado.", "estornado."), (s: string) => s.replace("pendente.", "pendente"),
  ])("negação, controle, pontuação, moeda ou texto extra não paga", alterar => {
    for (const texto of [p4(), wrapper(), wrapper(p3(), parcial())]) expect(interpretar(alterar(texto)).estado).not.toBe("valida");
  });
  it.each([total(), parcial(), "Situação no portal: Julgado: Acatado Total (100%).", "Situação no portal: Julgado: Acatado Parcial.", "Não", "Saldo R$ 120,00", null, undefined])("status/cauda/Não/saldo isolado não é pagamento: %s", texto => {
    const actual = interpretar(texto);
    expect(actual.estado).not.toBe("valida"); expect(actual.valor).toBeNull(); expect(actual.dataTextual).toBeNull();
  });
  it.each(["\r\nOrientação: ", "\nOrientacao: ", "\nOrientação:  ", "\n", " Orientação: "]) ("wrapper não é normalizado: %s", delimitador => {
    expect(interpretar(`${p4()}${delimitador}${total()}`).estado).not.toBe("valida");
  });
  it.each([`${total()}${ORIENTACAO_WRAPPER}${p4()}`, `${wrapper()}${ORIENTACAO_WRAPPER}${total()}`, `${p4()}${ORIENTACAO_WRAPPER}${p4()}`, `${p4()}\n${total()}`])("múltiplas afirmações fora do wrapper são conflito: %s", texto => {
    expect(interpretar(texto)).toEqual(semValor("conflito"));
  });
  it("P1/P2 Bradesco/Orizon e Não são preservados sem ampliar outras caudas", () => {
    const p1 = "LIMPEZA – Recurso ACATADO TOTAL pelo Bradesco (prot. Orizon 000008) em 10/06/2026: R$ 90,00 recuperado. Glosa resolvida – baixar do pendente.";
    expect(parse(p1, "Bradesco", "120.00")).toEqual({ estado: "valida", valor: "90.00", dataTextual: "2026-06-10" });
    expect(parse(wrapper(p1, p2()), "Bradesco", "120.00")).toEqual(parse(p1, "Bradesco", "120.00"));
    expect(parse(p2(), "Bradesco", "120.00")).toEqual({ estado: "valida", valor: "90.00", dataTextual: null });
    for (const tail of [total("90,00"), parcial()]) expect(parse(wrapper(p1, tail), "Bradesco", "120.00")).toEqual(semValor("invalida"));
    expect(interpretar("Não")).toEqual(semValor("ausente"));
  });
});

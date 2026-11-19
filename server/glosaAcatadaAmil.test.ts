import { describe, expect, it } from "vitest";
import {
  interpretarGlosaAcatadaOrientacao as parse,
  ORIENTACAO_P1_REGEX, ORIENTACAO_P2_REGEX, ORIENTACAO_P3_REGEX,
  ORIENTACAO_P3_CAUDA_REGEX, ORIENTACAO_WRAPPER, sqlGlosaAcatadaOrientacaoJoin,
} from "./glosaAcatadaOrientacao";

// Apenas convênio; referências, datas e valores abaixo são fixtures fictícias.
const p3 = (recuperado = "80,00", saldo = "20,00", data = "03/02/2026", referencia = "000001") =>
  `LIMPEZA – Recurso ACATADO pela Amil (portal Amil – recurso ${referencia} – pago em ${data}): R$ ${recuperado} recuperado. Saldo R$ ${saldo} sem direito contratual (recomendado já atingido). Glosa resolvida – baixar do pendente.`;
const cauda = (valor = "80,00") => `Recurso acatado – R$ ${valor} recuperado. Situação no portal: Julgado: Acatado Total (100%).`;
const p2 = (valor = "80,00") => `Recurso acatado – R$ ${valor} recuperado.`;
const composta = (head = p3(), tail = cauda()) => `${head}${ORIENTACAO_WRAPPER}${tail}`;
const interpretar = (texto: unknown, glosa = "100.00", nome: string | null = "Amil") => parse(texto, nome, glosa);
const semValor = (estado: string) => ({ estado, valor: null, dataTextual: null });

// Teste independente; não importa módulos de testes com side-effects Vitest.
describe("Amil P3: catálogo fechado e aritmética decimal", () => {
  it.each([p3(), composta()])("recuperado 80 + saldo 20 = glosa 100, sem repetição: %s", texto => {
    expect(interpretar(texto)).toEqual({ estado: "valida", valor: "80.00", dataTextual: "2026-02-03" });
  });
  it.each([
    ["100,00", "0,00", "100.00", "100.00"],
    ["0,01", "0,00", "0.01", "0.01"],
    ["0,10", "0,20", "0.30", "0.10"],
    ["0,01", "0,29", "0.30", "0.01"],
    ["1.080,00", "20,00", "1100.00", "1080.00"],
    ["1.234,56", "2.345,67", "3580.23", "1234.56"],
    ["12.345.678,90", "0,01", "12345678.91", "12345678.90"],
    ["99.999.999,99", "0,00", "99999999.99", "99999999.99"],
    ["99.999.999,98", "0,01", "99999999.99", "99999999.98"],
    ["99999999,99", "99999999,99", "199999999.98", "99999999.99"],
  ])("decimal BR válido %s + %s = %s", (recuperado, saldo, glosa, valor) => {
    for (const texto of [p3(recuperado, saldo), composta(p3(recuperado, saldo), cauda(recuperado))]) {
      expect(interpretar(texto, glosa)).toEqual({ estado: "valida", valor, dataTextual: "2026-02-03" });
    }
  });
  it.each([
    ["80,00", "19,99", "100.00"], ["80,00", "20,01", "100.00"],
    ["100,01", "0,00", "100.00"], ["0,00", "100,00", "100.00"],
    ["80,00", "20,00", "0"], ["80,00", "20,00", "-100.00"],
    ["80,00", "20,00", "100.001"], ["80,00", "20,00", "100,00"],
    ["80,00", "20,00", "NaN"], ["80,00", "20,00", ""],
    ["100000000,00", "0,00", "100000000.00"],
    ["80,00", "100000000,00", "100000080.00"],
  ])("soma/range inválido %s + %s com glosa %s não paga", (recuperado, saldo, glosa) => {
    expect(interpretar(p3(recuperado, saldo), glosa)).toEqual(semValor("invalida"));
  });
  it.each(["", "-20,00", "+20,00", "020,00", "20.00", "20,000", "1,234.56", "1.23,45", "1e2,00", "NaN", "∞", "２０,００", "999.999.999,99"])("moeda BR estrita em ambos os campos: %s", invalido => {
    expect(interpretar(p3(invalido, "20,00")).estado).toBe("invalida");
    expect(interpretar(p3("80,00", invalido)).estado).toBe("invalida");
  });
  it("wrapper divergente é conflito, sem adição ou escolha de valor", () => {
    expect(interpretar(composta(p3(), cauda("70,00")))).toEqual(semValor("conflito"));
  });
  it.each([cauda("0,00"), cauda("100,01"), cauda("-80,00"), cauda("080,00"), p2(), `${cauda()} Estorno.`])("cauda fora do catálogo/range torna wrapper inválido: %s", tail => {
    expect(interpretar(composta(p3(), tail))).toEqual(semValor("invalida"));
  });
  it.each([
    cauda().replace("100%", "80%"), cauda().replace("Acatado Total", "Acatado Parcial"),
    cauda().replace("Situação", "Situacao"), cauda().replace("recuperado.", "recuperado. Não."),
    cauda().replace("recuperado.", "recuperado.\n"), `${cauda()}\n`, `${cauda()}\x00`,
  ])("cauda só aceita o literal completo aprovado: %s", tail => {
    expect(interpretar(composta(p3(), tail))).toEqual(semValor("invalida"));
  });
  it.each(["100.00\n", "100.00\t", "100.00\x00"])("controle em glosa não permite pagamento: %s", glosa => {
    expect(interpretar(p3(), glosa)).toEqual(semValor("invalida"));
  });
});

describe("Amil P3: nome literal, data e referência ASCII", () => {
  it.each([null, "amil", "AMIL", "Amil ", " Amil", "Amil Saúde", "Amil Assistência", "Amiĺ", "Bradesco", "Convênio Fictício"])("não usa aliases ou normalização: %s", nome => {
    expect(interpretar(p3(), "100.00", nome)).toEqual(semValor("invalida"));
    expect(interpretar(composta(), "100.00", nome)).toEqual(semValor("invalida"));
  });
  it.each(["29/02/2024", "29/02/2000", "01/01/1000", "31/12/9999"])("data civil válida de quatro dígitos: %s", data => {
    expect(interpretar(p3("80,00", "20,00", data)).estado).toBe("valida");
  });
  it.each(["29/02/2026", "31/04/2026", "29/02/2100", "00/02/2026", "03/00/2026", "03/13/2026", "03/02/0000", "03/02/0999", "3/02/2026", "03/2/2026", "03/02/26", "03/02/02026", "2026-02-03", "03/02/２０２６"])("data inválida: %s", data => {
    expect(interpretar(p3("80,00", "20,00", data))).toEqual(semValor("invalida"));
  });
  it.each(["0", "000001", "0".repeat(30)])("referência fictícia numérica 1–30 ASCII: %s", ref => {
    expect(interpretar(p3("80,00", "20,00", "03/02/2026", ref)).estado).toBe("valida");
  });
  it.each(["", "0".repeat(31), "000001A", "+000001", "-000001", "000001/01", " 000001", "000001 ", "０００００１", "Orizon 000001", "Não 000001", "Estorno 000001", "000\t001", "000\n001"])("referência inválida: %s", ref => {
    expect(interpretar(p3("80,00", "20,00", "03/02/2026", ref))).toEqual(semValor("invalida"));
  });
});

describe("Amil P3: nenhuma extração genérica nem afirmação fora da composição", () => {
  it.each([
    (s: string) => `Não: ${s}`, (s: string) => `Hipótese: ${s}`, (s: string) => `Será pago: ${s}`,
    (s: string) => `“${s}”`, (s: string) => `'${s}'`, (s: string) => `${s} Estorno.`,
    (s: string) => `${s} Aguardando pagamento.`, (s: string) => `${s} texto extra`,
    (s: string) => ` ${s}`, (s: string) => `${s} `, (s: string) => `${s}\n`,
    (s: string) => `${s}\r\n`, (s: string) => `${s}\t`, (s: string) => `${s}\x00`,
    (s: string) => `${s}\x7f`, (s: string) => s.replace(" pago em ", " será pago em "),
    (s: string) => s.replace(" pago em ", " não pago em "),
    (s: string) => s.replace("(recomendado já atingido)", "(recomendação já atingido)"),
    (s: string) => s.replace("portal Amil", "portal amil"),
    (s: string) => s.replace("pela Amil", "pela AMIL"), (s: string) => s.replaceAll("–", "-"),
    (s: string) => s.replace("80,00 recuperado", "80,00 estornado"),
    (s: string) => s.replace("R$ 80,00", "USD 80,00"),
  ])("negação/futuro/citação/controle/texto extra rejeitado integralmente", modificar => {
    expect(interpretar(modificar(p3())).estado).not.toBe("valida");
    expect(interpretar(modificar(composta())).estado).not.toBe("valida");
  });
  it.each(["Amil", "Bradesco", "Convênio Fictício"])("frase curta enriquecida isolada NÃO é pagamento para %s", nome => {
    expect(interpretar(cauda(), "100.00", nome)).toEqual(semValor("invalida"));
    expect(interpretar("Situação no portal: Julgado: Acatado Total (100%).", "100.00", nome)).toEqual(semValor("ausente"));
  });
  it.each([
    `${p3()}\n${cauda()}`, `${cauda()}${ORIENTACAO_WRAPPER}${p3()}`,
    `${composta()}${ORIENTACAO_WRAPPER}${cauda()}`, `${p3()}${ORIENTACAO_WRAPPER}${p3()}`,
  ])("múltiplas afirmações fora do wrapper fechado ficam conflitantes: %s", texto => {
    expect(interpretar(texto)).toEqual(semValor("conflito"));
  });
  it.each(["\r\nOrientação: ", "\nOrientacao: ", "\nOrientação:  "])("delimitador não normalizado: %s", wrapper => {
    expect(interpretar(`${p3()}${wrapper}${cauda()}`).estado).not.toBe("valida");
  });
  it("prefixo P3 embedded identifica pendência, nunca recupera substring", () => {
    expect(interpretar(`Citação: ${p3()}`)).toEqual(semValor("invalida"));
    expect(interpretar(`Citação: ${p3()} ${p2()}`)).toEqual(semValor("conflito"));
  });
  it("P1/P2 Bradesco e Orizon continuam intocados; P1 não aceita cauda Julgado", () => {
    const p1 = "LIMPEZA – Recurso ACATADO TOTAL pelo Bradesco (prot. Orizon 000001) em 03/02/2026: R$ 80,00 recuperado. Glosa resolvida – baixar do pendente.";
    expect(parse(p1, "Bradesco", "100.00")).toEqual({ estado: "valida", valor: "80.00", dataTextual: "2026-02-03" });
    expect(parse(`${p1}${ORIENTACAO_WRAPPER}${p2()}`, "Bradesco", "100.00")).toEqual(parse(p1, "Bradesco", "100.00"));
    expect(parse(p2(), "Bradesco", "100.00")).toEqual({ estado: "valida", valor: "80.00", dataTextual: null });
    expect(parse(`${p1}${ORIENTACAO_WRAPPER}${cauda()}`, "Bradesco", "100.00")).toEqual(semValor("invalida"));
  });
  it("SQL usa catálogo compartilhado, casts binários e DECIMAL, sem mutação ou interrogação", () => {
    const sql = sqlGlosaAcatadaOrientacaoJoin();
    for (const regex of [ORIENTACAO_P1_REGEX, ORIENTACAO_P2_REGEX, ORIENTACAO_P3_REGEX, ORIENTACAO_P3_CAUDA_REGEX]) expect(sql).toContain(regex);
    expect(sql).toContain("CAST(n.convenio_nome AS BINARY) = CAST('Amil' AS BINARY)");
    expect(sql).toContain("AS DECIMAL(12,2)");
    for (const alias of ["dn", "o"]) expect(sql).toContain(`'LIMPEZA – Recurso ACATADO pela Amil ', ${alias}.classificacao_motivo`);
    expect(sql).not.toContain("?");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE INTO|ALTER|DROP|CREATE)\b/i);
    expect(sql).not.toMatch(/\bON\b[^\n]*\bSELECT\b/);
    expect(sql).not.toMatch(/data_aceite|dataAceite|nome_beneficiario|MIN\(|MAX\(/);
  });
});

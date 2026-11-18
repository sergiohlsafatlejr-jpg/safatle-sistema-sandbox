import { describe, expect, it } from "vitest";
import { interpretarGlosaAcatadaOrientacao as parse, ORIENTACAO_P1_REGEX, ORIENTACAO_P2_REGEX, sqlGlosaAcatadaOrientacaoJoin } from "./glosaAcatadaOrientacao";
import { camposGlosaAcatada, GLOSA_ACATADA_SINTETICA, resumoGlosaAcatada, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";

const convenio = "Convênio Sintético";
export const p1 = (valor = "123,45", data = "03/02/2026", nome = convenio, referencia = "SYNTH-REF") => `LIMPEZA – Recurso ACATADO TOTAL pelo ${nome} (prot. ${referencia}) em ${data}: R$ ${valor} recuperado. Glosa resolvida – baixar do pendente.`;
export const p2 = (valor = "123,45") => `Recurso acatado – R$ ${valor} recuperado.`;
const interpretar = (texto: unknown) => parse(texto, convenio, "123.45");
// Protocolo numérico fictício, exclusivamente em contexto sintético.
const referenciaOrizonSintetica = "Orizon 000001";

describe("orientação legada: catálogo inteiro, sem inferência ou cumulatividade", () => {
  it("P1 paga com valor próprio e data textual validada, não dataAceite", () => {
    expect(interpretar(p1())).toEqual({ estado: "valida", valor: "123.45", dataTextual: "2026-02-03" });
  });
  it("P2 paga sem recurso e sem data financeira; data permanece desconhecida", () => {
    expect(interpretar(p2("45,60"))).toEqual({ estado: "valida", valor: "45.60", dataTextual: null });
  });
  it("composição conhecida writer Não repete a afirmação uma vez", () => {
    expect(interpretar(`${p1()}\nOrientação: ${p2()}`)).toEqual(interpretar(p1()));
    expect(interpretar(`${p1()}\nOrientação: ${p2("45,60")}`).estado).toBe("conflito");
  });
  it.each([
    ["0,00", "invalida"], ["-45,60", "invalida"], ["+45,60", "invalida"], ["45.60", "invalida"],
    ["45,600", "invalida"], ["045,60", "invalida"], ["1,234.56", "invalida"], ["1.23,45", "invalida"],
    ["1e2,00", "invalida"], ["123,46", "invalida"], ["999.999.999,99", "invalida"],
  ])("decimal BR estrito %s não vira pagamento", (valor, estado) => { expect(interpretar(p2(valor)).estado).toBe(estado); });
  it("agrupamento BR válido acima da glosa individual nunca é truncado", () => {
    expect(parse(p2("1.123,45"), convenio, "123.45")).toEqual({ estado: "invalida", valor: null, dataTextual: null });
  });
  it.each(["29/02/2026", "31/04/2026", "00/02/2026", "03/00/2026", "03/13/2026", "03/02/0000", "03/02/0999"])("data civil inválida %s", data => { expect(interpretar(p1("123,45", data)).estado).toBe("invalida"); });
  it.each(["29/02/2024", "29/02/2000", "31/12/2026"])("data civil válida %s", data => { expect(interpretar(p1("123,45", data)).estado).toBe("valida"); });
  it("século não bissexto", () => { expect(interpretar(p1("123,45", "29/02/2100")).estado).toBe("invalida"); });
  it.each([null, "convênio Sintético", "CONVÊNIO SINTÉTICO", "Convenio Sintetico", "Convênio Sintético ", "Outro Sintético"])("convênio estritamente exato %s", nome => { expect(parse(p1(), nome, "123.45").estado).toBe("invalida"); });
  it.each([
    (s: string) => `Hipótese: ${s}`, (s: string) => `Não: ${s}`, (s: string) => `“${s}”`,
    (s: string) => `${s} Estorno.`, (s: string) => `${s} Aguardando pagamento.`,
    (s: string) => `${s}\n`, (s: string) => ` ${s}`, (s: string) => s.replaceAll("–", "-"),
  ])("texto arbitrário/negativa/citação/estorno/travessão não aprovado é inválido", modificar => { expect(interpretar(modificar(p2())).estado).not.toBe("valida"); });
  it.each(["Não", "aceitar", "deferido", "valorRecuperado: 123,45", "", null, undefined])("sem padrão %s não infere pagamento", texto => { expect(interpretar(texto)).toEqual({ estado: "ausente", valor: null, dataTextual: null }); });
  it.each([`${p1()}\n${p2()}`, `${p2()}\nOrientação: ${p1()}`, `${p1()}\nOrientação: ${p2()}\nOrientação: ${p2()}`])("múltiplas notas fora da composição fechada são conflito", texto => { expect(interpretar(texto).estado).toBe("conflito"); });
  it.each(["", "SYNTH REF", "SYNTH:REF", "SYNTH (REF)", "SYNTH\nREF"])("protocolo fora do segmento fechado %s", ref => { expect(interpretar(p1().replace("SYNTH-REF", ref)).estado).toBe("invalida"); });
});

describe("referência P1 Orizon numérica fechada — fixtures sintéticas", () => {
  it.each([referenciaOrizonSintetica, "Orizon 0", `Orizon ${"0".repeat(30)}`])("aceita referência fictícia %s com 1–30 dígitos ASCII", referencia => {
    expect(interpretar(p1("123,45", "03/02/2026", convenio, referencia))).toEqual({ estado: "valida", valor: "123.45", dataTextual: "2026-02-03" });
  });
  it("P1 Orizon + wrapper P2 de mesmo valor reconhece uma única afirmação, sem somar", () => {
    const texto = p1("123,45", "03/02/2026", convenio, referenciaOrizonSintetica);
    expect(interpretar(`${texto}\nOrientação: ${p2()}`)).toEqual({ estado: "valida", valor: "123.45", dataTextual: "2026-02-03" });
  });
  it.each(["Não Orizon 000001", "Estorno Orizon 000001", "Orizon Não 000001", "Orizon Estorno 000001"])("negação/estorno na referência não vira pagamento: %s", referencia => {
    expect(interpretar(p1("123,45", "03/02/2026", convenio, referencia))).toEqual({ estado: "invalida", valor: null, dataTextual: null });
  });
  it.each([
    "Orizon ", `Orizon ${"0".repeat(31)}`, "Orizon  000001", " Orizon 000001", "Orizon 000001 ",
    "orizon 000001", "ORIZON 000001", "Orizon +000001", "Orizon -000001", "Orizon 000001A", "Orizon 000001/01",
    "Orizon\t000001", "Orizon\n000001", "Orizon\r\n000001", "Orizon\u00a0000001", "Orizon ０００００１",
  ])("referência Orizon malformada fica inválida: %s", referencia => {
    expect(interpretar(p1("123,45", "03/02/2026", convenio, referencia))).toEqual({ estado: "invalida", valor: null, dataTextual: null });
  });
});

describe("SQL e contrato somente leitura", () => {
  it("mesmos regex TS/SQL; fonte derivada evita subquery ON", () => {
    const join = sqlGlosaAcatadaOrientacaoJoin();
    expect(join).toContain(ORIENTACAO_P1_REGEX); expect(join).toContain(ORIENTACAO_P2_REGEX);
    expect(join).toContain("COLLATE utf8mb4_bin"); expect(join).toContain("CAST(o.numero_guia AS BINARY)");
    expect(join).toContain("o.sequencial_item = x.sequencial_item"); expect(join).toContain("o.sequencial_item IS NULL");
    expect(join).toContain("cn.estabelecimentoId as convenio_hospital");
    expect(join).not.toMatch(/\bON\b[^\n]*\bSELECT\b/);
    expect(join).not.toMatch(/MIN\(|MAX\(|GROUP BY|nome_beneficiario|arquivo_id\s*=/);
    expect(join).toContain("o.id <> x.id"); // global, sem restrição de data/arquivo/busca/glosa
  });
  it("todos os SELECTs chamadores recebem mesma situação/valor/fonte", () => {
    const { join, colunas } = sqlGlosaAcatadaDemonstrativo();
    expect(join).toContain(sqlGlosaAcatadaOrientacaoJoin());
    expect(colunas).toContain("rg_ac.valorRecebido > 0 OR rg_ac.dataPagamento IS NOT NULL");
    expect(colunas).toContain("OR rg_ac.status = 'cancelado'");
    expect(colunas).toContain("THEN 'conflito'");
    expect(colunas).toContain("as glosaAcatadaFonte");
    expect(colunas).toContain("as glosaAcatadaManualValor");
    expect(colunas).not.toMatch(/valorRecuperado|data_aceite|justificativa|historico|observacoesPagamento/);
  });
  it("colunas opcionais preservam fixtures PR210 e validam origem/data", () => {
    const antiga = { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "123.45" };
    expect(camposGlosaAcatada(antiga)).toEqual(antiga);
    expect(camposGlosaAcatada({ ...antiga, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: null })).toMatchObject({ glosaAcatadaDataTextual: null });
    expect(camposGlosaAcatada({ ...antiga, glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-02-03" })).toMatchObject({ glosaAcatadaDataTextual: "2026-02-03" });
    for (const extra of [{ glosaAcatadaFonte: "deferido" }, { glosaAcatadaFonte: null }, { glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2026-02-29" }, { glosaAcatadaFonte: "recebimento_manual", glosaAcatadaDataTextual: "2026-02-03" }]) expect(() => camposGlosaAcatada({ ...antiga, ...extra })).toThrow();
  });
  it("conflito tem zero combinado e preserva manual elegível, sem soma", () => {
    expect(camposGlosaAcatada({ glosaAcatadaSituacao: "conflito", glosaAcatadaValor: "0.00", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "123.45" })).toMatchObject({ glosaAcatadaManualValor: "123.45", glosaAcatadaValor: "0.00" });
    expect(() => camposGlosaAcatada({ glosaAcatadaSituacao: "conflito", glosaAcatadaValor: "123.45" })).toThrow();
    const resumo = { totalItens: 1, totalValorGlosaAcatada: "0.00", totalItensGlosaAcatada: 0, totalItensAcatamentoSemComprovacao: 0, totalItensAcatamentoAmbiguo: 0, totalItensAcatamentoInvalido: 0, totalItensAcatamentoConflito: 1 };
    expect(resumoGlosaAcatada([resumo])).toMatchObject({ totalItensAcatamentoConflito: 1 });
  });
  it("XML nunca carrega fonte nem parcela manual", () => {
    expect(GLOSA_ACATADA_SINTETICA).toMatchObject({ glosaAcatadaValor: "0.00", glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "0.00" });
  });
});

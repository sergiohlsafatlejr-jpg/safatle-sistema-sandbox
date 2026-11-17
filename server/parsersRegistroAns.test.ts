import { describe, expect, it } from "vitest";
import { parseXML } from "./parsers";

describe("parsers - fallback registroANS e cabecalhoConsulta", () => {
  it("extrai registroANS de cabecalho.destino e cabecalhoConsulta como fallback", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
  <ans:cabecalho>
    <ans:destino>
      <ans:registroANS>382876</ans:registroANS>
    </ans:destino>
  </ans:cabecalho>
  <ans:prestadorParaOperadora>
    <ans:loteGuias>
      <ans:numeroLote>600</ans:numeroLote>
      <ans:guiasTISS>
        <ans:guiaConsulta>
          <ans:cabecalhoConsulta>
            <ans:numeroGuiaPrestador>CONS-600</ans:numeroGuiaPrestador>
          </ans:cabecalhoConsulta>
          <ans:dadosAtendimento>
            <ans:dataAtendimento>2026-05-02</ans:dataAtendimento>
            <ans:procedimento>
              <ans:codigoTabela>22</ans:codigoTabela>
              <ans:codigoProcedimento>10101012</ans:codigoProcedimento>
              <ans:valorProcedimento>180.00</ans:valorProcedimento>
            </ans:procedimento>
          </ans:dadosAtendimento>
        </ans:guiaConsulta>
      </ans:guiasTISS>
    </ans:loteGuias>
  </ans:prestadorParaOperadora>
</ans:mensagemTISS>`;

    const result = await parseXML(Buffer.from(xml, "utf8"));
    expect(result.success).toBe(true);
    expect(result.procedimentos).toHaveLength(1);
    expect(result.procedimentos[0].registroANS).toBe("382876");
    expect(result.procedimentos[0].guiaNumero).toBe("CONS-600");
  });

  it.each([false, true])("preserva e rejeita ANS conflitante mesmo em guia sem itens (%s)", async semItens => {
    const xml = `<mensagemTISS><cabecalho><destino><registroANS>777777</registroANS></destino></cabecalho>
      <prestadorParaOperadora><loteGuias><guiasTISS><guiaConsulta>
        <cabecalhoConsulta><registroANS>888888</registroANS><numeroGuiaPrestador>SYN</numeroGuiaPrestador></cabecalhoConsulta>
        ${semItens ? "" : "<dadosAtendimento><procedimento><codigoProcedimento>10101012</codigoProcedimento><valorProcedimento>20.00</valorProcedimento></procedimento></dadosAtendimento>"}
      </guiaConsulta></guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`;
    const result = await parseXML(xml);
    expect(result.success).toBe(false);
    expect(result.registrosANS).toEqual(["777777", "888888"]);
    expect(result.rawData).toBeDefined();
    expect(result.error).toBe("O XML contém registros ANS conflitantes no cabeçalho ou nas guias.");
    expect(result.procedimentos).toHaveLength(semItens ? 0 : 1);
  });

  it("não confunde representação equivalente de ANS com conflito", async () => {
    const result = await parseXML(`<mensagemTISS><cabecalho><registroANS>005711</registroANS></cabecalho>
      <prestadorParaOperadora><loteGuias><guiasTISS><guiaConsulta>
        <cabecalhoConsulta><registroANS>5711</registroANS></cabecalhoConsulta>
      </guiaConsulta></guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
    expect(result.success).toBe(true);
    expect(result.registrosANS).toEqual(["005711", "5711"]);
  });

  it("preserva todos os cabeçalhos sem fabricar item para guia vazia ou sem código", async () => {
    const guia = (numero: string, item = "") => `<guiaConsulta><cabecalhoConsulta>
      <numeroGuiaPrestador>${numero}</numeroGuiaPrestador><registroANS>777777</registroANS>
      </cabecalhoConsulta>${item}</guiaConsulta>`;
    const result = await parseXML(`<mensagemTISS><prestadorParaOperadora><loteGuias><guiasTISS>
      ${guia("SYN1", "<dadosAtendimento><procedimento><codigoProcedimento>10101012</codigoProcedimento></procedimento></dadosAtendimento>")}
      ${guia("X".repeat(21))}
      ${guia("SYN3", "<dadosAtendimento><procedimento><valorProcedimento>1</valorProcedimento></procedimento></dadosAtendimento>")}
      ${guia("SYN3")}
      </guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
    expect(result.success).toBe(true);
    expect(result.procedimentos).toHaveLength(1);
    expect(result.registrosANS).toEqual(["777777"]);
    expect(result.guias?.map(g => g.guiaNumero)).toEqual(["SYN1", "X".repeat(21), "SYN3", "SYN3"]);
    expect(result.guias?.map(g => g.itensSemCodigo)).toEqual([0, 0, 1, 0]);
    expect(result.guias?.every(g => g.registroANS === "777777")).toBe(true);
  });

  it("preserva multiplicidade de procedimentos e serviços e sinaliza nó sem código", async () => {
    const procedimento = "<procedimentoExecutado><procedimento><codigoProcedimento>40304361</codigoProcedimento></procedimento></procedimentoExecutado>";
    const servico = "<servicosExecutados><procedimento><codigoProcedimento>SYN-TAXA</codigoProcedimento></procedimento></servicosExecutados>";
    const result = await parseXML(`<mensagemTISS><prestadorParaOperadora><loteGuias><guiasTISS>
      <guiaSP-SADT><cabecalhoGuia><numeroGuiaPrestador>SYN1</numeroGuiaPrestador></cabecalhoGuia>
      <procedimentosExecutados>${procedimento.repeat(2)}<procedimentoExecutado/></procedimentosExecutados>
      <outrasDespesas><despesa><codigoDespesa>7</codigoDespesa>${servico.repeat(2)}<servicosExecutados/></despesa></outrasDespesas>
      </guiaSP-SADT></guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
    expect(result.procedimentos.map(p => p.codigo)).toEqual(["40304361", "40304361", "SYN-TAXA", "SYN-TAXA"]);
    expect(result.guias).toEqual([expect.objectContaining({ guiaNumero: "SYN1", itensSemCodigo: 2 })]);
  });
});

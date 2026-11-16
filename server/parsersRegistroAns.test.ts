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
});

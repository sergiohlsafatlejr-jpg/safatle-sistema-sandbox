import { describe, expect, it } from "vitest";
import { parseXML } from "./parsers";

describe("parsers - TISS 3.02.00 auditoria contratual", () => {
  it("extrai dataRegistroTransacao, caraterAtendimento, dataFinalFaturamento, codigoTabela, reducaoAcrescimo (fator e tag direta), horarios e tecnica", async () => {
    const xml = `<?xml version="1.0" encoding="ISO-8859-1"?>
<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
  <ans:cabecalho>
    <ans:identificacaoTransacao>
      <ans:tipoTransacao>ENVIO_LOTE_GUIAS</ans:tipoTransacao>
      <ans:sequencialTransacao>9001</ans:sequencialTransacao>
      <ans:dataRegistroTransacao>2026-04-20</ans:dataRegistroTransacao>
    </ans:identificacaoTransacao>
  </ans:cabecalho>
  <ans:prestadorParaOperadora>
    <ans:loteGuias>
      <ans:numeroLote>202604</ans:numeroLote>
      <ans:guiasTISS>
        <ans:guiaResumoInternacao>
          <ans:cabecalhoGuia>
            <ans:registroANS>123456</ans:registroANS>
            <ans:numeroGuiaPrestador>GUIA-INT-001</ans:numeroGuiaPrestador>
          </ans:cabecalhoGuia>
          <ans:dadosAutorizacao>
            <ans:numeroGuiaOperadora>OP-7788</ans:numeroGuiaOperadora>
            <ans:senha>SENHA123</ans:senha>
          </ans:dadosAutorizacao>
          <ans:dadosInternacao>
            <ans:caraterAtendimento>2</ans:caraterAtendimento>
            <ans:dataInicioFaturamento>2026-04-01</ans:dataInicioFaturamento>
            <ans:dataFinalFaturamento>2026-04-10</ans:dataFinalFaturamento>
          </ans:dadosInternacao>
          <ans:procedimentosExecutados>
            <ans:procedimentoExecutado>
              <ans:dataExecucao>2026-04-02</ans:dataExecucao>
              <ans:horaInicial>22:15:00</ans:horaInicial>
              <ans:horaFinal>23:45:00</ans:horaFinal>
              <ans:procedimento>
                <ans:codigoTabela>22</ans:codigoTabela>
                <ans:codigoProcedimento>31001017</ans:codigoProcedimento>
                <ans:descricaoProcedimento>LAPAROTOMIA EXPLORADORA</ans:descricaoProcedimento>
              </ans:procedimento>
              <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
              <ans:viaAcesso>2</ans:viaAcesso>
              <ans:tecnicaUtilizada>2</ans:tecnicaUtilizada>
              <ans:reducaoAcrescimo>1,30</ans:reducaoAcrescimo>
              <ans:valorUnitario>1500.00</ans:valorUnitario>
              <ans:valorTotal>1950.00</ans:valorTotal>
            </ans:procedimentoExecutado>
            <ans:procedimentoExecutado>
              <ans:dataExecucao>2026-04-02</ans:dataExecucao>
              <ans:procedimento>
                <ans:codigoTabela>22</ans:codigoTabela>
                <ans:codigoProcedimento>31002021</ans:codigoProcedimento>
                <ans:descricaoProcedimento>APENDICECTOMIA VIA DIFERENTE</ans:descricaoProcedimento>
              </ans:procedimento>
              <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
              <ans:viaAcesso>3</ans:viaAcesso>
              <ans:tecnicaUtilizada>1</ans:tecnicaUtilizada>
              <ans:fatorReducaoAcrescimo>0.70</ans:fatorReducaoAcrescimo>
              <ans:valorUnitario>900.00</ans:valorUnitario>
              <ans:valorTotal>630.00</ans:valorTotal>
            </ans:procedimentoExecutado>
          </ans:procedimentosExecutados>
          <ans:outrasDespesas>
            <ans:despesa>
              <ans:codigoDespesa>02</ans:codigoDespesa>
              <ans:servicosExecutados>
                <ans:dataExecucao>2026-04-03</ans:dataExecucao>
                <ans:codigoTabela>20</ans:codigoTabela>
                <ans:codigoProcedimento>00045678</ans:codigoProcedimento>
                <ans:descricaoProcedimento>ANTIBIOTICO AMP</ans:descricaoProcedimento>
                <ans:quantidadeExecutada>2</ans:quantidadeExecutada>
                <ans:unidadeMedida>AMP</ans:unidadeMedida>
                <ans:reducaoAcrescimo>1.00</ans:reducaoAcrescimo>
                <ans:valorUnitario>120.50</ans:valorUnitario>
                <ans:valorTotal>241.00</ans:valorTotal>
              </ans:servicosExecutados>
            </ans:despesa>
            <ans:despesa>
              <ans:codigoDespesa>03</ans:codigoDespesa>
              <ans:servicosExecutados>
                <ans:dataExecucao>2026-04-03</ans:dataExecucao>
                <ans:codigoTabela>18</ans:codigoTabela>
                <ans:codigoProcedimento>00099911</ans:codigoProcedimento>
                <ans:descricaoProcedimento>FIO CIRURGICO</ans:descricaoProcedimento>
                <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
                <ans:unidadeMedida>UN</ans:unidadeMedida>
                <ans:valorUnitario>89.00</ans:valorUnitario>
                <ans:valorTotal>89.00</ans:valorTotal>
              </ans:servicosExecutados>
            </ans:despesa>
          </ans:outrasDespesas>
        </ans:guiaResumoInternacao>
      </ans:guiasTISS>
    </ans:loteGuias>
  </ans:prestadorParaOperadora>
</ans:mensagemTISS>`;

    const result = await parseXML(Buffer.from(xml, "utf8"));
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.procedimentos).toHaveLength(4);

    const procUrgencia = result.procedimentos[0];
    expect(procUrgencia.codigo).toBe("31001017");
    expect(procUrgencia.codigoTabela).toBe("22");
    expect(procUrgencia.reducaoAcrescimo).toBe(1.3);
    expect(procUrgencia.horaInicial).toBe("22:15:00");
    expect(procUrgencia.horaFinal).toBe("23:45:00");
    expect(procUrgencia.viaAcesso).toBe("2");
    expect(procUrgencia.tecnicaUtilizada).toBe("2");
    expect(procUrgencia.caraterAtendimento).toBe("2");
    expect(procUrgencia.dataInicioFaturamento).toBe("2026-04-01");
    expect(procUrgencia.dataFinalFaturamento).toBe("2026-04-10");
    expect(procUrgencia.dataRegistroTransacao).toBe("2026-04-20");

    const procVia = result.procedimentos[1];
    expect(procVia.codigo).toBe("31002021");
    expect(procVia.reducaoAcrescimo).toBe(0.7);
    expect(procVia.viaAcesso).toBe("3");
    expect(procVia.tecnicaUtilizada).toBe("1");

    const medBrasindice = result.procedimentos[2];
    expect(medBrasindice.codigoDespesa).toBe("02");
    expect(medBrasindice.codigoTabela).toBe("20");
    expect(medBrasindice.unidadeMedida).toBe("AMP");
    expect(medBrasindice.reducaoAcrescimo).toBe(1);
    expect(medBrasindice.dataFinalFaturamento).toBe("2026-04-10");
    expect(medBrasindice.dataRegistroTransacao).toBe("2026-04-20");

    const matSimpro = result.procedimentos[3];
    expect(matSimpro.codigoDespesa).toBe("03");
    expect(matSimpro.codigoTabela).toBe("18");
    expect(matSimpro.unidadeMedida).toBe("UN");
  });

  it("usa dataAtendimento e dadosAtendimento/procedimento/codigoTabela como fallback em Guia Consulta", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<mensagemTISS>
  <cabecalho>
    <identificacaoTransacao>
      <dataRegistroTransacao>2026-05-15</dataRegistroTransacao>
    </identificacaoTransacao>
  </cabecalho>
  <prestadorParaOperadora>
    <loteGuias>
      <numeroLote>500</numeroLote>
      <guiasTISS>
        <guiaConsulta>
          <cabecalhoGuia>
            <registroANS>654321</registroANS>
            <numeroGuiaPrestador>CONS-01</numeroGuiaPrestador>
          </cabecalhoGuia>
          <dadosAtendimento>
            <dataAtendimento>2026-05-02</dataAtendimento>
            <procedimento>
              <codigoTabela>22</codigoTabela>
              <codigoProcedimento>10101012</codigoProcedimento>
              <valorProcedimento>180.00</valorProcedimento>
            </procedimento>
          </dadosAtendimento>
        </guiaConsulta>
      </guiasTISS>
    </loteGuias>
  </prestadorParaOperadora>
</mensagemTISS>`;

    const result = await parseXML(Buffer.from(xml, "utf8"));
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(result.procedimentos).toHaveLength(1);
    expect(result.procedimentos[0].codigo).toBe("10101012");
    expect(result.procedimentos[0].codigoTabela).toBe("22");
    expect(result.procedimentos[0].dataFinalFaturamento).toBe("2026-05-02");
    expect(result.procedimentos[0].dataRegistroTransacao).toBe("2026-05-15");
  });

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

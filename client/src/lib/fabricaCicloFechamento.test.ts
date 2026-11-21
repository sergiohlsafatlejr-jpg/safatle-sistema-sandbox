import { describe, expect, it } from "vitest";
import {
  avaliarCicloFechamentoConta,
  resolverJanelasDaCompetencia,
  type ItemCalendarioFechamentoInput,
  type RegraFechamentoConvenioInput,
} from "./fabricaCicloFechamento";
import { calcularAlertasPrazoContaFabrica } from "./fabricaPrazosAlertas";

describe("fabricaCicloFechamento — Janelas por Convênio e Responsabilidade Hospital vs. Safatle", () => {
  const regraDia20: RegraFechamentoConvenioInput = {
    modoFechamento: "regra_fixa",
    periodicidadeFechamento: "mensal",
    diaFechamento1: 20,
    slaMinimoHospitalHoras: 60,
    prazoVencimentoGuiaDias: 30,
  };

  it("resolve regra fixa mensal (dia 20) e rola alta pós-corte (22/11) naturalmente para 12/2026 sem perda", () => {
    const agora = new Date("2026-11-23T10:00:00");
    const aval = avaliarCicloFechamentoConta(
      {
        dataEntrada: "2026-11-18",
        dataAlta: "2026-11-22",
        dataRecebimentoSafatle: "2026-11-23 08:00:00",
        setorAtual: "faturamento",
        regraConvenio: regraDia20,
      },
      agora
    );

    expect(aval.competenciaOrigem).toBe("2026-12");
    expect(aval.dataCorteOrigem).toBe("2026-12-20");
    expect(aval.competenciaFaturamento).toBe("2026-12");
    expect(aval.perdeuJanelaOrigem).toBe(false);
    expect(aval.motivoRepresamentoJanela).toBe("nenhum");
    expect(aval.responsavelPerdaJanela).toBe("nenhum");
  });

  it("prioriza Calendário Mensal variável (ex.: antecipação de Dezembro para 14/12) sobre regra fixa", () => {
    const calendario: ItemCalendarioFechamentoInput[] = [
      {
        competencia: "2026-11",
        janela: 1,
        dataFechamento: "2026-11-19",
        observacao: "Antecipado feriado Consciência Negra",
      },
      {
        competencia: "2026-12",
        janela: 1,
        dataFechamento: "2026-12-14",
        observacao: "Recesso fim de ano",
      },
    ];

    const janelasNov = resolverJanelasDaCompetencia(2026, 11, regraDia20, calendario);
    expect(janelasNov[0].dataCorte).toBe("2026-11-19");
    expect(janelasNov[0].origemRegra).toBe("calendario");

    const janelasDez = resolverJanelasDaCompetencia(2026, 12, regraDia20, calendario);
    expect(janelasDez[0].dataCorte).toBe("2026-12-14");
  });

  it("suporta convênio quinzenal (dias 10 e 25) alocando cada alta na quinzena correta", () => {
    const regraQuinzenal: RegraFechamentoConvenioInput = {
      modoFechamento: "regra_fixa",
      periodicidadeFechamento: "quinzenal",
      diaFechamento1: 10,
      diaFechamento2: 25,
    };

    const q1 = avaliarCicloFechamentoConta(
      {
        dataEntrada: "2026-11-01",
        dataAlta: "2026-11-05",
        dataRecebimentoSafatle: "2026-11-06",
        setorAtual: "faturamento",
        regraConvenio: regraQuinzenal,
      },
      new Date("2026-11-08T10:00:00")
    );
    expect(q1.competenciaFaturamento).toBe("2026-11");
    expect(q1.janelaFechamento).toBe(1);
    expect(q1.dataCorteConvenio).toBe("2026-11-10");
    expect(q1.fechamentoProximo3Dias).toBe(true);

    const q2 = avaliarCicloFechamentoConta(
      {
        dataEntrada: "2026-11-11",
        dataAlta: "2026-11-14",
        dataRecebimentoSafatle: "2026-11-15",
        setorAtual: "faturamento",
        regraConvenio: regraQuinzenal,
      },
      new Date("2026-11-16T10:00:00")
    );
    expect(q2.competenciaFaturamento).toBe("2026-11");
    expect(q2.janelaFechamento).toBe(2);
    expect(q2.dataCorteConvenio).toBe("2026-11-25");
  });

  it("classifica como atraso_hospital_pos_corte quando o hospital entrega a conta após o fechamento da janela da alta", () => {
    const aval = avaliarCicloFechamentoConta(
      {
        dataEntrada: "2026-11-05",
        dataAlta: "2026-11-10",
        dataRecebimentoSafatle: "2026-11-22",
        setorAtual: "faturamento",
        regraConvenio: regraDia20,
      },
      new Date("2026-11-22T10:00:00")
    );

    expect(aval.competenciaOrigem).toBe("2026-11");
    expect(aval.dataCorteOrigem).toBe("2026-11-20");
    expect(aval.perdeuJanelaOrigem).toBe(true);
    expect(aval.motivoRepresamentoJanela).toBe("atraso_hospital_pos_corte");
    expect(aval.responsavelPerdaJanela).toBe("hospital");
    expect(aval.competenciaFaturamento).toBe("2026-12");
    expect(aval.dataCorteConvenio).toBe("2026-12-20");
  });

  it("classifica como atraso_hospital_sla_curto quando entregue < 60h do corte e não enviada a tempo, mas mérito se enviada", () => {
    const inputBase = {
      dataEntrada: "2026-11-10",
      dataAlta: "2026-11-15",
      dataRecebimentoSafatle: "2026-11-19 14:00:00",
      regraConvenio: regraDia20,
    };

    const antesCorte = avaliarCicloFechamentoConta(
      { ...inputBase, setorAtual: "faturamento" },
      new Date("2026-11-19T16:00:00")
    );
    expect(antesCorte.perdeuJanelaOrigem).toBe(false);
    expect(antesCorte.entregaHospitalComSlaCurto).toBe(true);
    expect(antesCorte.fechamentoProximo3Dias).toBe(true);

    const enviadaNoPrazo = avaliarCicloFechamentoConta(
      {
        ...inputBase,
        setorAtual: "enviado_convenio",
        dataEnvioConvenio: "2026-11-20 18:00:00",
      },
      new Date("2026-11-21T10:00:00")
    );
    expect(enviadaNoPrazo.entregueNaJanelaOrigem).toBe(true);
    expect(enviadaNoPrazo.perdeuJanelaOrigem).toBe(false);
    expect(enviadaNoPrazo.motivoRepresamentoJanela).toBe("nenhum");

    const naoDeuTempo = avaliarCicloFechamentoConta(
      { ...inputBase, setorAtual: "auditoria_interna" },
      new Date("2026-11-21T09:00:00")
    );
    expect(naoDeuTempo.perdeuJanelaOrigem).toBe(true);
    expect(naoDeuTempo.motivoRepresamentoJanela).toBe("atraso_hospital_sla_curto");
    expect(naoDeuTempo.responsavelPerdaJanela).toBe("hospital");
    expect(naoDeuTempo.competenciaFaturamento).toBe("2026-12");
  });

  it("classifica como atraso_esteira_safatle quando hospital entrega com >= 60h antes do corte e a conta perde o fechamento", () => {
    const aval = avaliarCicloFechamentoConta(
      {
        dataEntrada: "2026-11-05",
        dataAlta: "2026-11-10",
        dataRecebimentoSafatle: "2026-11-12 08:00:00",
        setorAtual: "auditoria_externa",
        regraConvenio: regraDia20,
      },
      new Date("2026-11-21T09:00:00")
    );

    expect(aval.perdeuJanelaOrigem).toBe(true);
    expect(aval.motivoRepresamentoJanela).toBe("atraso_esteira_safatle");
    expect(aval.responsavelPerdaJanela).toBe("safatle");
    expect(aval.competenciaOrigem).toBe("2026-11");
    expect(aval.competenciaFaturamento).toBe("2026-12");
  });

  it("integra prazo customizado de guia e alerta de corte próximo em calcularAlertasPrazoContaFabrica", () => {
    const alerta = calcularAlertasPrazoContaFabrica(
      {
        dataAlta: "2026-10-20",
        dataRecebimentoSafatle: "2026-11-16 10:00:00",
        setorAtual: "faturamento",
        statusSetor: "em_andamento",
        prazoVencimentoGuiaDias: 30,
        dataCorteConvenio: "2026-11-19",
        motivoRepresamentoJanela: "atraso_hospital_pos_corte",
      },
      new Date("2026-11-17T10:00:00")
    );

    expect(alerta.prazoVencimentoGuiaDiasEfetivo).toBe(30);
    expect(alerta.guiaVencida25Dias).toBe(false);
    expect(alerta.guiaEmAlertaPreventivo).toBe(true);
    expect(alerta.fechamentoConvenioProximo3d).toBe(true);
    expect(alerta.diasRestantesCorteConvenio).toBe(2);
    expect(alerta.possuiRepresamentoJanela).toBe(true);
  });
});


describe("regressões civis e janelas efetivas fail-closed PR209", () => {
  it("override civil impossível não degrada para regra fixa", () => {
    expect(() => resolverJanelasDaCompetencia(2026, 2, { modoFechamento: "regra_fixa", diaFechamento1: 20 },
      [{ competencia: "2026-02", dataFechamento: "2026-02-29" }])).toThrow("Calendário inválido");
  });
  it("bissexto válido e corte fora da competência preservam exceção contratual", () => {
    expect(resolverJanelasDaCompetencia(2028, 2, { modoFechamento: "calendario_mensal" },
      [{ competencia: "2028-02", dataFechamento: "2028-03-01" }])[0].dataCorte).toBe("2028-03-01");
  });
  it("override parcial não pode duplicar a janela fallback efetiva", () => {
    expect(() => resolverJanelasDaCompetencia(2026, 2, { periodicidadeFechamento: "quinzenal", diaFechamento1: 15, diaFechamento2: 28 },
      [{ competencia: "2026-02", janela: 1, dataFechamento: "2026-02-28" }])).toThrow("janelas efetivas");
  });
});

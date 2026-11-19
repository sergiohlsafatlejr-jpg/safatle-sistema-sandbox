import { describe, expect, it } from "vitest";
import { parseDataReuniaoSaoPaulo, calcularAlertasPrazoReuniaoSaoPaulo } from "./services/agentes/fabricaReuniaoPrazoSaoPaulo";
import { obterDataReferenciaSaoPaulo } from "../shared/fabricaReuniaoMatinal";

describe(`Adapter exclusivo Reunião São Paulo (TZ runtime: ${process.env.TZ})`, () => {
  it("SQL/civil -03 e instante ISO com TZ preservados, civil chegada padrão 08h", () => {
    expect(parseDataReuniaoSaoPaulo("2026-11-15 20:00:00")?.toISOString()).toBe("2026-11-15T23:00:00.000Z");
    expect(parseDataReuniaoSaoPaulo("2026-11-15",8)?.toISOString()).toBe("2026-11-15T11:00:00.000Z");
    expect(parseDataReuniaoSaoPaulo("15/11/2026")?.toISOString()).toBe("2026-11-15T15:00:00.000Z");
    expect(parseDataReuniaoSaoPaulo("2026-11-15T20:00:00Z")?.toISOString()).toBe("2026-11-15T20:00:00.000Z");
    expect(parseDataReuniaoSaoPaulo("2026-11-15T20:00:00+05:30")?.toISOString()).toBe("2026-11-15T14:30:00.000Z");
    expect(parseDataReuniaoSaoPaulo(new Date("2026-11-15T20:00:00Z"))?.toISOString()).toBe("2026-11-15T20:00:00.000Z");
  });
  it.each(["2026-02-30 10:00:00","2026-11-15T25:00:00Z","2026-11-15T23:60:00-03:00","2026-11-15T20:00:00+14:01","2026-11-15T20:00:00+15:00","2026-11-15T20:00:00+03:99","foo","2026-13-01","31/02/2026"])("não enfraquece parser estrito: %s", (value) => { expect(parseDataReuniaoSaoPaulo(value)).toBeNull(); });
  it("R10/F6 chegada e noite consistentes: 59h, chave 17/11 e 25 dias da alta", () => {
    const a=calcularAlertasPrazoReuniaoSaoPaulo({dataRecebimentoSafatle:"2026-11-15 20:00:00",entradaSetorAtualEm:"2026-11-15 20:00:00",horasNoSetorAtual:999,setorAtual:"faturamento"},new Date("2026-11-18T07:30:00-03:00"));
    expect(a.horasDesdeChegadaSafatle).toBe(59); expect(a.horasNoSetor).toBe(59); expect(a.prazoFaturamento60hEstourado).toBe(false);
    const noite=new Date("2026-11-18T00:30:00Z"); expect(obterDataReferenciaSaoPaulo(noite)).toBe("2026-11-17");
    const b=calcularAlertasPrazoReuniaoSaoPaulo({dataAlta:"2026-10-23",setorAtual:"faturamento"},noite);
    expect(b.diasDesdeAlta).toBe(25); expect(b.guiaVencida25Dias).toBe(false); expect(b.guiaEmAlertaPreventivo).toBe(true);
  });
  it("preserva guia >25d e SLA >60h com threshold em horas inteiras", () => {
    const input={dataAlta:"2026-10-23",dataRecebimentoSafatle:"2026-11-15 20:00:00",setorAtual:"faturamento"};
    const a=calcularAlertasPrazoReuniaoSaoPaulo(input,new Date("2026-11-18T08:59:59-03:00")); expect(a.horasDesdeChegadaSafatle).toBe(60); expect(a.prazoFaturamento60hEstourado).toBe(false); expect(a.diasDesdeAlta).toBe(26); expect(a.guiaVencida25Dias).toBe(true);
    const b=calcularAlertasPrazoReuniaoSaoPaulo(input,new Date("2026-11-18T09:00:00-03:00")); expect(b.horasDesdeChegadaSafatle).toBe(61); expect(b.prazoFaturamento60hEstourado).toBe(true);
    const final=calcularAlertasPrazoReuniaoSaoPaulo({...input,setorAtual:"enviado_convenio"},new Date("2026-11-18T09:00:00-03:00")); expect(final.guiaVencida25Dias).toBe(false); expect(final.prazoFaturamento60hEstourado).toBe(false);
  });
  it("alta meia-noite UTC civil preservada; chegada meia-noite UTC continua instante", () => {
    const now=new Date("2026-11-18T07:30:00-03:00");
    for(const dataAlta of ["2026-10-23","2026-10-23T00:00:00Z",new Date("2026-10-23T00:00:00Z")]) expect(calcularAlertasPrazoReuniaoSaoPaulo({dataAlta,setorAtual:"faturamento"},now).diasDesdeAlta).toBe(26);
    expect(calcularAlertasPrazoReuniaoSaoPaulo({dataRecebimentoSafatle:"2026-11-16T00:00:00Z",setorAtual:"faturamento"},now).horasDesdeChegadaSafatle).toBe(58);
  });
  it("virada DST histórica não muda contagem civil; SQL sem zona mantém contrato -03", () => {
    expect(parseDataReuniaoSaoPaulo("2018-11-04 00:30:00")?.toISOString()).toBe("2018-11-04T03:30:00.000Z");
    const a=calcularAlertasPrazoReuniaoSaoPaulo({dataAlta:"2018-11-03",setorAtual:"faturamento"},new Date("2018-11-05T00:30:00-02:00")); expect(a.diasDesdeAlta).toBe(2);
    expect(obterDataReferenciaSaoPaulo(new Date("2018-11-05T01:30:00Z"))).toBe("2018-11-04");
  });
});

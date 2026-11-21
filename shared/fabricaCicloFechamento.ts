import { parseDataAltaPrazo, parseDataPrazoEstrita } from "./fabricaPrazoDatas";

export const SLA_MINIMO_HOSPITAL_PADRAO_HORAS = 60;
export const PRAZO_GUIA_PADRAO_DIAS = 25;
export const ALERTA_FECHAMENTO_PROXIMO_DIAS = 3;

export type ModoFechamentoConvenio =
  | "mes_civil"
  | "regra_fixa"
  | "calendario_mensal";

export type PeriodicidadeFechamentoConvenio = "mensal" | "quinzenal";

export type MotivoRepresamentoJanela =
  | "nenhum"
  | "atraso_hospital_pos_corte"
  | "atraso_hospital_sla_curto"
  | "atraso_esteira_safatle";

export type ResponsavelPerdaJanela = "nenhum" | "hospital" | "safatle";

export interface RegraFechamentoConvenioInput {
  modoFechamento?: ModoFechamentoConvenio | string | null;
  periodicidadeFechamento?: PeriodicidadeFechamentoConvenio | string | null;
  diaFechamento1?: number | null;
  diaFechamento2?: number | null;
  slaMinimoHospitalHoras?: number | null;
  prazoVencimentoGuiaDias?: number | null;
}

export interface ItemCalendarioFechamentoInput {
  competencia: string; // YYYY-MM
  janela?: number | null; // 1 ou 2
  dataInicioPeriodo?: string | null; // YYYY-MM-DD
  dataFechamento: string; // YYYY-MM-DD
  observacao?: string | null;
}

/** Calendário civil: cortes podem atravessar a competência (exceções contratuais),
 * mas cada competência/janela é única, início <= corte e janela 1 < janela 2.
 * A ausência de override permite a regra fixa; um override inválido nunca vira fallback.
 */
export function validarItensCalendarioFechamento(
  itens: readonly ItemCalendarioFechamentoInput[],
  periodicidade?: string | null
): void {
  const vistos = new Map<string, ItemCalendarioFechamentoInput>();
  const civil = (data: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
    return !!m && Number(m[1]) >= 2020 && Number(m[1]) <= 2100
      && Number(m[2]) >= 1 && Number(m[2]) <= 12
      && Number(m[3]) >= 1 && Number(m[3]) <= ultimoDiaDoMesCivil(Number(m[1]), Number(m[2]));
  };
  for (const item of itens) {
    const janela = item.janela ?? 1;
    if (!/^(20[2-9]\d|2100)-(0[1-9]|1[0-2])$/.test(item.competencia)
      || ![1, 2].includes(janela) || (periodicidade === "mensal" && janela !== 1)
      || !civil(item.dataFechamento)
      || (item.dataInicioPeriodo != null && (!civil(item.dataInicioPeriodo) || item.dataInicioPeriodo > item.dataFechamento))) {
      throw new Error("Calendário inválido: confira as datas civis, o período e a periodicidade.");
    }
    const chave = `${item.competencia}:${janela}`;
    if (vistos.has(chave)) throw new Error("Calendário inválido: competência/janela duplicada.");
    vistos.set(chave, item);
  }
  for (const item of itens) {
    const segunda = vistos.get(`${item.competencia}:2`);
    const primeira = vistos.get(`${item.competencia}:1`);
    if (primeira && segunda && primeira.dataFechamento >= segunda.dataFechamento) {
      throw new Error("Calendário inválido: o corte da janela 1 deve preceder o da janela 2.");
    }
  }
}

export interface JanelaFechamentoResolvida {
  competencia: string; // YYYY-MM
  janela: number; // 1 ou 2
  dataCorte: string; // YYYY-MM-DD
  origemRegra: "calendario" | "regra_fixa" | "mes_civil";
  observacaoCalendario?: string | null;
}

export interface AvaliacaoCicloContaInput {
  dataEntrada?: string | Date | null;
  dataAlta?: string | Date | null;
  dataRecebimentoSafatle?: string | Date | null;
  dataEnvioConvenio?: string | Date | null;
  setorAtual?: string | null;
  regraConvenio?: RegraFechamentoConvenioInput | null;
  calendarioConvenio?: readonly ItemCalendarioFechamentoInput[] | null;
}

export interface AvaliacaoCicloContaResultado {
  competenciaOrigem: string;
  janelaOrigem: number;
  dataCorteOrigem: string;
  dataCorteOrigemFormatada: string;

  competenciaFaturamento: string;
  janelaFechamento: number;
  dataCorteConvenio: string;
  dataCorteConvenioFormatada: string;
  origemRegraAtiva: "calendario" | "regra_fixa" | "mes_civil";

  slaMinimoHospitalHoras: number;
  prazoVencimentoGuiaDias: number;
  horasAntecedenciaHospitalNoCorteOrigem: number | null;
  entregaHospitalComSlaCurto: boolean;
  entregaHospitalAposCorteOrigem: boolean;

  entregueAoConvenio: boolean;
  entregueNaJanelaOrigem: boolean;
  perdeuJanelaOrigem: boolean;
  motivoRepresamentoJanela: MotivoRepresamentoJanela;
  responsavelPerdaJanela: ResponsavelPerdaJanela;

  diasRestantesCorteAtivo: number;
  fechamentoProximo3Dias: boolean;
  corteAtivoEstourado: boolean;
  resumoRegraCurto: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function ultimoDiaDoMesCivil(ano: number, mes: number): number {
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  return [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1] || 30;
}

function clampDiaNoMes(ano: number, mes: number, dia: number): number {
  const max = ultimoDiaDoMesCivil(ano, mes);
  return Math.min(Math.max(1, Math.trunc(dia)), max);
}

export function formatarDataIsoParaBR(iso?: string | null): string {
  if (!iso) return "-";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso).trim());
  if (!m) return String(iso);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function extrairDataCivilIso(
  raw: string | Date | null | undefined,
  fallbackAgora: Date = new Date()
): string {
  if (typeof raw === "string") {
    const s = raw.trim();
    const mIso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (mIso) {
      const d = parseDataAltaPrazo(`${mIso[1]}-${mIso[2]}-${mIso[3]}`);
      if (d) return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
    const dParsed = parseDataAltaPrazo(s);
    if (dParsed) {
      return `${dParsed.getFullYear()}-${pad2(dParsed.getMonth() + 1)}-${pad2(dParsed.getDate())}`;
    }
  } else if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    const dParsed = parseDataAltaPrazo(raw);
    if (dParsed) {
      return `${dParsed.getFullYear()}-${pad2(dParsed.getMonth() + 1)}-${pad2(dParsed.getDate())}`;
    }
  }
  return `${fallbackAgora.getFullYear()}-${pad2(fallbackAgora.getMonth() + 1)}-${pad2(fallbackAgora.getDate())}`;
}

function somarMeses(ano: number, mes: number, delta: number): { ano: number; mes: number } {
  const total = ano * 12 + (mes - 1) + delta;
  const novoAno = Math.floor(total / 12);
  const novoMes = (total % 12) + 1;
  return { ano: novoAno, mes: novoMes };
}

function fimDoDiaCivilLocal(isoYYYYMMDD: string): Date {
  const [y, m, d] = isoYYYYMMDD.split("-").map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999);
}

function meioDiaCivilLocal(isoYYYYMMDD: string): Date {
  const [y, m, d] = isoYYYYMMDD.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function descreverRegraFechamentoConvenio(
  regra?: RegraFechamentoConvenioInput | null
): string {
  const modo = regra?.modoFechamento || "mes_civil";
  const per = regra?.periodicidadeFechamento === "quinzenal" ? "quinzenal" : "mensal";
  if (modo === "calendario_mensal") {
    return per === "quinzenal"
      ? "Calendário variável (2 janelas/mês)"
      : "Calendário variável mês a mês";
  }
  if (modo === "regra_fixa" && regra?.diaFechamento1) {
    if (per === "quinzenal") {
      const d1 = clampDiaNoMes(2026, 1, regra.diaFechamento1);
      const d2 = regra.diaFechamento2 ? clampDiaNoMes(2026, 1, regra.diaFechamento2) : 30;
      return `Quinzenal fixo (dias ${pad2(d1)} e ${pad2(d2)})`;
    }
    return `Mensal fixo (todo dia ${pad2(clampDiaNoMes(2026, 1, regra.diaFechamento1))})`;
  }
  return "Mês civil fechado (01 ao último dia)";
}

/**
 * Resolve as janelas de fechamento de uma competência (YYYY-MM) respeitando a prioridade:
 * 1) Calendário Mensal específico daquela competência/janela (inclusive exceções de feriado/dezembro)
 * 2) Regra Fixa do convênio (mensal diaFechamento1 ou quinzenal diaFechamento1 + diaFechamento2)
 * 3) Mês Civil (último dia do mês)
 */
export function resolverJanelasDaCompetencia(
  ano: number,
  mes: number,
  regra?: RegraFechamentoConvenioInput | null,
  calendario?: readonly ItemCalendarioFechamentoInput[] | null
): JanelaFechamentoResolvida[] {
  validarItensCalendarioFechamento(calendario || [], regra?.periodicidadeFechamento);
  const comp = `${ano}-${pad2(mes)}`;
  const periodicidade: PeriodicidadeFechamentoConvenio =
    regra?.periodicidadeFechamento === "quinzenal" ? "quinzenal" : "mensal";
  const modo = (regra?.modoFechamento || "mes_civil") as ModoFechamentoConvenio;

  const itensComp = (calendario || []).filter(
    (c) =>
      c &&
      String(c.competencia || "").trim() === comp &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(c.dataFechamento || "").slice(0, 10))
  );

  const resolverUmaJanela = (numJanela: 1 | 2): JanelaFechamentoResolvida => {
    const itemCal = itensComp.find((c) => Number(c.janela || 1) === numJanela);
    if (itemCal) {
      const dataIso = String(itemCal.dataFechamento).slice(0, 10);
      if (parseDataAltaPrazo(dataIso)) {
        return {
          competencia: comp,
          janela: numJanela,
          dataCorte: dataIso,
          origemRegra: "calendario",
          observacaoCalendario: itemCal.observacao || null,
        };
      }
    }

    if (periodicidade === "quinzenal") {
      const diaPadrao1 =
        regra?.diaFechamento1 && regra.diaFechamento1 >= 1
          ? clampDiaNoMes(ano, mes, regra.diaFechamento1)
          : 15;
      const diaPadrao2Bruto =
        regra?.diaFechamento2 && regra.diaFechamento2 >= 1
          ? clampDiaNoMes(ano, mes, regra.diaFechamento2)
          : ultimoDiaDoMesCivil(ano, mes);
      const diaPadrao2 = Math.max(
        Math.min(ultimoDiaDoMesCivil(ano, mes), diaPadrao1 + 1),
        diaPadrao2Bruto
      );
      const diaEscolhido = numJanela === 1 ? diaPadrao1 : diaPadrao2;
      const usaFixa =
        modo === "regra_fixa" ||
        Boolean(regra?.diaFechamento1 || regra?.diaFechamento2);
      return {
        competencia: comp,
        janela: numJanela,
        dataCorte: `${comp}-${pad2(diaEscolhido)}`,
        origemRegra: usaFixa ? "regra_fixa" : "mes_civil",
      };
    }

    if (
      (modo === "regra_fixa" || modo === "calendario_mensal") &&
      regra?.diaFechamento1 &&
      regra.diaFechamento1 >= 1
    ) {
      const dia = clampDiaNoMes(ano, mes, regra.diaFechamento1);
      return {
        competencia: comp,
        janela: 1,
        dataCorte: `${comp}-${pad2(dia)}`,
        origemRegra: "regra_fixa",
      };
    }

    const ult = ultimoDiaDoMesCivil(ano, mes);
    return {
      competencia: comp,
      janela: 1,
      dataCorte: `${comp}-${pad2(ult)}`,
      origemRegra: "mes_civil",
    };
  };

  const janelas =
    periodicidade === "quinzenal"
      ? [resolverUmaJanela(1), resolverUmaJanela(2)]
      : [resolverUmaJanela(1)];

  if (janelas.length === 2 && janelas[0].dataCorte >= janelas[1].dataCorte) {
    throw new Error("Calendário inválido: janelas efetivas devem ter cortes distintos e ordenados.");
  }
  return janelas.sort((a, b) => a.dataCorte.localeCompare(b.dataCorte));
}

/**
 * Encontra a primeira janela de fechamento cuja dataCorte >= dataCivilIso (YYYY-MM-DD).
 */
export function encontrarPrimeiraJanelaAberta(
  dataCivilIso: string,
  regra?: RegraFechamentoConvenioInput | null,
  calendario?: readonly ItemCalendarioFechamentoInput[] | null
): JanelaFechamentoResolvida {
  const [anoRef, mesRef] = dataCivilIso.slice(0, 7).split("-").map(Number);
  const candidatas: JanelaFechamentoResolvida[] = [];
  for (let delta = -1; delta <= 3; delta++) {
    const { ano, mes } = somarMeses(anoRef, mesRef, delta);
    candidatas.push(...resolverJanelasDaCompetencia(ano, mes, regra, calendario));
  }
  candidatas.sort((a, b) => a.dataCorte.localeCompare(b.dataCorte));

  const encontrada = candidatas.find((j) => j.dataCorte >= dataCivilIso);
  if (encontrada) return encontrada;

  const { ano: proxAno, mes: proxMes } = somarMeses(anoRef, mesRef, 1);
  return resolverJanelasDaCompetencia(proxAno, proxMes, regra, calendario)[0];
}

function encontrarProximaJanelaAposCorte(
  dataCorteAnteriorIso: string,
  dataMinimaIso: string,
  regra?: RegraFechamentoConvenioInput | null,
  calendario?: readonly ItemCalendarioFechamentoInput[] | null
): JanelaFechamentoResolvida {
  const [y, m, d] = dataCorteAnteriorIso.split("-").map(Number);
  const diaSeguinte = new Date(y, m - 1, d + 1, 12, 0, 0);
  const diaSeguinteIso = `${diaSeguinte.getFullYear()}-${pad2(diaSeguinte.getMonth() + 1)}-${pad2(diaSeguinte.getDate())}`;
  const alvoIso = diaSeguinteIso >= dataMinimaIso ? diaSeguinteIso : dataMinimaIso;
  return encontrarPrimeiraJanelaAberta(alvoIso, regra, calendario);
}

/**
 * Avalia de ponta a ponta a competência/janela da conta e apura separadamente
 * se eventual perda de janela decorreu de atraso do Hospital ou da Esteira Safatle.
 */
export function avaliarCicloFechamentoConta(
  input: AvaliacaoCicloContaInput,
  agora: Date = new Date()
): AvaliacaoCicloContaResultado {
  const regra = input.regraConvenio || null;
  const calendario = input.calendarioConvenio || null;

  const slaMinimoHospitalHoras =
    typeof regra?.slaMinimoHospitalHoras === "number" &&
    Number.isFinite(regra.slaMinimoHospitalHoras) &&
    regra.slaMinimoHospitalHoras >= 0
      ? regra.slaMinimoHospitalHoras
      : SLA_MINIMO_HOSPITAL_PADRAO_HORAS;

  const prazoVencimentoGuiaDias =
    typeof regra?.prazoVencimentoGuiaDias === "number" &&
    Number.isFinite(regra.prazoVencimentoGuiaDias) &&
    regra.prazoVencimentoGuiaDias >= 1
      ? Math.trunc(regra.prazoVencimentoGuiaDias)
      : PRAZO_GUIA_PADRAO_DIAS;

  const dataBaseEventoIso = extrairDataCivilIso(
    input.dataAlta || input.dataEntrada || input.dataRecebimentoSafatle,
    agora
  );
  const janelaOrigem = encontrarPrimeiraJanelaAberta(
    dataBaseEventoIso,
    regra,
    calendario
  );

  const fimCorteOrigem = fimDoDiaCivilLocal(janelaOrigem.dataCorte);
  const chegadaDate = input.dataRecebimentoSafatle
    ? parseDataPrazoEstrita(input.dataRecebimentoSafatle, 8)
    : null;

  const horasAntecedenciaHospitalNoCorteOrigem = chegadaDate
    ? Math.round(((fimCorteOrigem.getTime() - chegadaDate.getTime()) / 3600000) * 10) / 10
    : null;

  const entregaHospitalAposCorteOrigem =
    horasAntecedenciaHospitalNoCorteOrigem !== null &&
    horasAntecedenciaHospitalNoCorteOrigem < 0;

  const entregaHospitalComSlaCurto =
    horasAntecedenciaHospitalNoCorteOrigem !== null &&
    horasAntecedenciaHospitalNoCorteOrigem >= 0 &&
    horasAntecedenciaHospitalNoCorteOrigem < slaMinimoHospitalHoras;

  const setorAtual = String(input.setorAtual || "faturamento");
  const entregueAoConvenio =
    setorAtual === "enviado_convenio" ||
    setorAtual === "recursos" ||
    setorAtual === "finalizado";

  const envioDate = input.dataEnvioConvenio
    ? parseDataPrazoEstrita(input.dataEnvioConvenio, 12)
    : null;

  const entregueNaJanelaOrigem =
    entregueAoConvenio &&
    (!envioDate || envioDate.getTime() <= fimCorteOrigem.getTime()) &&
    !entregaHospitalAposCorteOrigem;

  const corteOrigemJaPassou = agora.getTime() > fimCorteOrigem.getTime();
  const enviouDepoisDoCorteOrigem =
    entregueAoConvenio &&
    Boolean(envioDate && envioDate.getTime() > fimCorteOrigem.getTime());

  let motivoRepresamentoJanela: MotivoRepresamentoJanela = "nenhum";
  let responsavelPerdaJanela: ResponsavelPerdaJanela = "nenhum";
  let perdeuJanelaOrigem = false;

  if (entregueNaJanelaOrigem) {
    motivoRepresamentoJanela = "nenhum";
    responsavelPerdaJanela = "nenhum";
    perdeuJanelaOrigem = false;
  } else if (entregaHospitalAposCorteOrigem) {
    motivoRepresamentoJanela = "atraso_hospital_pos_corte";
    responsavelPerdaJanela = "hospital";
    perdeuJanelaOrigem = true;
  } else if (corteOrigemJaPassou || enviouDepoisDoCorteOrigem) {
    perdeuJanelaOrigem = true;
    if (entregaHospitalComSlaCurto) {
      motivoRepresamentoJanela = "atraso_hospital_sla_curto";
      responsavelPerdaJanela = "hospital";
    } else {
      motivoRepresamentoJanela = "atraso_esteira_safatle";
      responsavelPerdaJanela = "safatle";
    }
  }

  // Determina a janela ativa (atual) da conta:
  // - Se entregue na janela original ou ainda dentro da janela original -> mantém janelaOrigem
  // - Se já foi enviada após o corte original -> usa a janela da data de envio (ou próxima após o corte)
  // - Se perdeu a janela original e segue aberta -> rola para a próxima janela aberta a partir do recebimento
  let janelaAtiva = janelaOrigem;
  if (perdeuJanelaOrigem) {
    if (entregueAoConvenio && envioDate) {
      const envioIso = extrairDataCivilIso(envioDate, agora);
      janelaAtiva = encontrarProximaJanelaAposCorte(
        janelaOrigem.dataCorte,
        envioIso,
        regra,
        calendario
      );
    } else {
      const hojeIsoParaJanela = extrairDataCivilIso(agora, agora);
      const recebIso = chegadaDate
        ? extrairDataCivilIso(chegadaDate, agora)
        : dataBaseEventoIso;
      const baseBusca =
        recebIso >= hojeIsoParaJanela ? recebIso : hojeIsoParaJanela;
      janelaAtiva = encontrarProximaJanelaAposCorte(
        janelaOrigem.dataCorte,
        baseBusca,
        regra,
        calendario
      );
    }
  }

  const hojeIso = extrairDataCivilIso(agora, agora);
  const diasRestantesCorteAtivo = Math.round(
    (meioDiaCivilLocal(janelaAtiva.dataCorte).getTime() -
      meioDiaCivilLocal(hojeIso).getTime()) /
      86400000
  );

  const fechamentoProximo3Dias =
    !entregueAoConvenio &&
    diasRestantesCorteAtivo >= 0 &&
    diasRestantesCorteAtivo <= ALERTA_FECHAMENTO_PROXIMO_DIAS;

  const corteAtivoEstourado =
    !entregueAoConvenio && diasRestantesCorteAtivo < 0;

  return {
    competenciaOrigem: janelaOrigem.competencia,
    janelaOrigem: janelaOrigem.janela,
    dataCorteOrigem: janelaOrigem.dataCorte,
    dataCorteOrigemFormatada: formatarDataIsoParaBR(janelaOrigem.dataCorte),

    competenciaFaturamento: janelaAtiva.competencia,
    janelaFechamento: janelaAtiva.janela,
    dataCorteConvenio: janelaAtiva.dataCorte,
    dataCorteConvenioFormatada: formatarDataIsoParaBR(janelaAtiva.dataCorte),
    origemRegraAtiva: janelaAtiva.origemRegra,

    slaMinimoHospitalHoras,
    prazoVencimentoGuiaDias,
    horasAntecedenciaHospitalNoCorteOrigem,
    entregaHospitalComSlaCurto,
    entregaHospitalAposCorteOrigem,

    entregueAoConvenio,
    entregueNaJanelaOrigem,
    perdeuJanelaOrigem,
    motivoRepresamentoJanela,
    responsavelPerdaJanela,

    diasRestantesCorteAtivo,
    fechamentoProximo3Dias,
    corteAtivoEstourado,
    resumoRegraCurto: descreverRegraFechamentoConvenio(regra),
  };
}

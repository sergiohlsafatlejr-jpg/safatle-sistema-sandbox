import { parseDataAltaPrazo, parseDataPrazoEstrita } from "./fabricaPrazoDatas";

export const PRAZO_VENCIMENTO_GUIA_DIAS = 25;
export const ALERTA_PREVENTIVO_GUIA_DIAS = 20;
export const PRAZO_FATURAMENTO_SAFATLE_HORAS = 60;
export const ALERTA_PREVENTIVO_FATURAMENTO_HORAS = 48;
export const ALERTA_CORTE_CONVENIO_PROXIMO_DIAS = 3;

export interface ContaFabricaPrazoInput {
  dataEntrada?: string | Date | null;
  dataAlta?: string | Date | null;
  dataRecebimentoSafatle?: string | Date | null;
  entradaSetorAtualEm?: string | Date | null;
  horasNoSetorAtual?: number | null;
  horasNaSafatle?: number | null;
  diasDesdeAlta?: number | null;
  setorAtual?: string | null;
  statusSetor?: string | null;
  prazoVencimentoGuiaDias?: number | null;
  dataCorteConvenio?: string | Date | null;
  competenciaFaturamento?: string | null;
  motivoRepresamentoJanela?: string | null;
}

export interface AlertaPrazoContaFabrica {
  prazoVencimentoGuiaDiasEfetivo: number;
  possuiDataAlta: boolean;
  dataBaseAltaFormatada: string;
  dataVencimentoGuia: Date | null;
  dataVencimentoGuiaFormatada: string;
  diasDesdeAlta: number | null;
  diasRestantesGuia: number | null;
  diasExcedidosGuia: number;
  guiaEntregueConvenio: boolean;
  guiaVencida25Dias: boolean;
  guiaEmAlertaPreventivo: boolean;

  horasNoSetor: number;
  diasParadosNoSetor: number;
  tempoParadoSetorFormatado: string;

  possuiDataRecebimentoSafatle: boolean;
  dataChegadaSafatle: Date | null;
  dataLimiteFaturamento60h: Date | null;
  dataLimiteFaturamento60hFormatada: string;
  horasDesdeChegadaSafatle: number | null;
  horasRestantesFaturamento60h: number | null;
  horasExcedidasFaturamento60h: number;
  contaPendenteFaturamento: boolean;
  prazoFaturamento60hEstourado: boolean;
  prazoFaturamento60hEmAlerta: boolean;

  possuiDataCorteConvenio: boolean;
  dataCorteConvenioFormatada: string;
  diasRestantesCorteConvenio: number | null;
  fechamentoConvenioProximo3d: boolean;
  fechamentoConvenioEstourado: boolean;
  possuiRepresamentoJanela: boolean;

  possuiAlertaCriticoPrazo: boolean;
  deveDestacarLinhaComoErro: boolean;
}

function formatarDataCurtaBR(d: Date | null): string {
  if (!d || isNaN(d.getTime())) return "-";
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const ano = d.getFullYear();
  return `${dia}/${mes}/${ano}`;
}

function formatarDataHoraCurtaBR(d: Date | null): string {
  if (!d || isNaN(d.getTime())) return "-";
  const dia = String(d.getDate()).padStart(2, "0");
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const hora = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dia}/${mes} às ${hora}:${min}`;
}

/**
 * Faz o parse da data de chegada na Safatle preservando o horário quando disponível,
 * ou assumindo 08:00:00 do dia civil quando informada apenas a data (padrão da Recepção Safatle).
 */
export function parseDataChegadaSafatle(raw: string | Date | null | undefined): Date | null {
  return parseDataPrazoEstrita(raw, 8);
}

/**
 * Calcula todos os indicadores e alertas de prazo de uma conta na Esteira de Faturamento:
 * 1) Prazo de vencimento da guia: 25 dias (ou customizado do convênio) a partir da Data de Alta.
 * 2) Alerta de dias parados no setor com destaque visual igual ao alerta de erro.
 * 3) Prazo de faturamento Safatle: 60 horas a partir da chegada na Safatle.
 * 4) Data de corte / fechamento da janela ativa do convênio.
 */
export function calcularAlertasPrazoContaFabrica(
  conta: ContaFabricaPrazoInput,
  agora: Date = new Date()
): AlertaPrazoContaFabrica {
  const setorAtual = String(conta.setorAtual || "faturamento");
  const statusSetor = String(conta.statusSetor || "fila");

  const prazoGuiaEfetivo =
    typeof conta.prazoVencimentoGuiaDias === "number" &&
    Number.isFinite(conta.prazoVencimentoGuiaDias) &&
    conta.prazoVencimentoGuiaDias >= 1
      ? Math.trunc(conta.prazoVencimentoGuiaDias)
      : PRAZO_VENCIMENTO_GUIA_DIAS;

  const alertaPreventivoGuiaDias = Math.max(1, prazoGuiaEfetivo - 5);

  const guiaEntregueConvenio =
    setorAtual === "enviado_convenio" ||
    setorAtual === "recursos" ||
    setorAtual === "finalizado";

  const contaPendenteFaturamento =
    (setorAtual === "faturamento" || setorAtual === "recepcao") &&
    statusSetor !== "concluido";

  const horasInformadas = conta.horasNoSetorAtual;
  let horasNoSetor =
    typeof horasInformadas === "number" && Number.isFinite(horasInformadas)
      ? Math.max(0, horasInformadas)
      : 0;
  if (horasInformadas == null && conta.entradaSetorAtualEm) {
    const dEntradaSetor = parseDataPrazoEstrita(conta.entradaSetorAtualEm);
    if (dEntradaSetor) {
      horasNoSetor = Math.max(
        0,
        Math.floor((agora.getTime() - dEntradaSetor.getTime()) / 3600000)
      );
    }
  }
  const diasParadosNoSetor = Math.floor(horasNoSetor / 24);
  const horasRestoSetor = horasNoSetor % 24;
  const tempoParadoSetorFormatado =
    diasParadosNoSetor > 0
      ? `${diasParadosNoSetor}d ${horasRestoSetor}h (${horasNoSetor}h)`
      : `${horasNoSetor}h`;

  const dataAltaDate = parseDataAltaPrazo(conta.dataAlta);
  const possuiDataAlta = Boolean(dataAltaDate);

  const agoraMeioDia = new Date(
    agora.getFullYear(),
    agora.getMonth(),
    agora.getDate(),
    12,
    0,
    0
  );

  let dataVencimentoGuia: Date | null = null;
  let diasDesdeAlta: number | null = null;
  let diasRestantesGuia: number | null = null;
  let diasExcedidosGuia = 0;

  if (dataAltaDate) {
    const inicioAltaMeioDia = new Date(
      dataAltaDate.getFullYear(),
      dataAltaDate.getMonth(),
      dataAltaDate.getDate(),
      12,
      0,
      0
    );

    dataVencimentoGuia = new Date(inicioAltaMeioDia.getTime());
    dataVencimentoGuia.setDate(dataVencimentoGuia.getDate() + prazoGuiaEfetivo);

    diasDesdeAlta = Math.max(
      0,
      Math.round((agoraMeioDia.getTime() - inicioAltaMeioDia.getTime()) / 86400000)
    );
    diasRestantesGuia = prazoGuiaEfetivo - diasDesdeAlta;
    diasExcedidosGuia = Math.max(0, diasDesdeAlta - prazoGuiaEfetivo);
  }

  const guiaVencida25Dias =
    !guiaEntregueConvenio &&
    diasDesdeAlta !== null &&
    diasDesdeAlta > prazoGuiaEfetivo;

  const guiaEmAlertaPreventivo =
    !guiaEntregueConvenio &&
    !guiaVencida25Dias &&
    diasDesdeAlta !== null &&
    diasDesdeAlta >= alertaPreventivoGuiaDias;

  const dataChegadaSafatle = parseDataChegadaSafatle(conta.dataRecebimentoSafatle);
  const possuiDataRecebimentoSafatle = Boolean(dataChegadaSafatle);

  let dataLimiteFaturamento60h: Date | null = null;
  let horasDesdeChegadaSafatle: number | null = null;
  let horasRestantesFaturamento60h: number | null = null;
  let horasExcedidasFaturamento60h = 0;

  if (dataChegadaSafatle) {
    dataLimiteFaturamento60h = new Date(
      dataChegadaSafatle.getTime() + PRAZO_FATURAMENTO_SAFATLE_HORAS * 3600000
    );

    const diffHoras = Math.max(
      0,
      Math.floor((agora.getTime() - dataChegadaSafatle.getTime()) / 3600000)
    );
    horasDesdeChegadaSafatle =
      typeof conta.horasNaSafatle === "number" &&
      Number.isFinite(conta.horasNaSafatle) &&
      conta.horasNaSafatle > diffHoras
        ? conta.horasNaSafatle
        : diffHoras;

    horasRestantesFaturamento60h =
      PRAZO_FATURAMENTO_SAFATLE_HORAS - horasDesdeChegadaSafatle;
    horasExcedidasFaturamento60h = Math.max(
      0,
      horasDesdeChegadaSafatle - PRAZO_FATURAMENTO_SAFATLE_HORAS
    );
  }

  const prazoFaturamento60hEstourado =
    contaPendenteFaturamento &&
    horasDesdeChegadaSafatle !== null &&
    horasDesdeChegadaSafatle > PRAZO_FATURAMENTO_SAFATLE_HORAS;

  const prazoFaturamento60hEmAlerta =
    contaPendenteFaturamento &&
    !prazoFaturamento60hEstourado &&
    horasDesdeChegadaSafatle !== null &&
    horasDesdeChegadaSafatle >= ALERTA_PREVENTIVO_FATURAMENTO_HORAS;

  const dataCorteDate = parseDataAltaPrazo(conta.dataCorteConvenio);
  const possuiDataCorteConvenio = Boolean(dataCorteDate);
  let diasRestantesCorteConvenio: number | null = null;
  if (dataCorteDate) {
    const corteMeioDia = new Date(
      dataCorteDate.getFullYear(),
      dataCorteDate.getMonth(),
      dataCorteDate.getDate(),
      12,
      0,
      0
    );
    diasRestantesCorteConvenio = Math.round(
      (corteMeioDia.getTime() - agoraMeioDia.getTime()) / 86400000
    );
  }

  const fechamentoConvenioProximo3d =
    !guiaEntregueConvenio &&
    diasRestantesCorteConvenio !== null &&
    diasRestantesCorteConvenio >= 0 &&
    diasRestantesCorteConvenio <= ALERTA_CORTE_CONVENIO_PROXIMO_DIAS;

  const fechamentoConvenioEstourado =
    !guiaEntregueConvenio &&
    diasRestantesCorteConvenio !== null &&
    diasRestantesCorteConvenio < 0;

  const possuiRepresamentoJanela =
    Boolean(conta.motivoRepresamentoJanela) &&
    conta.motivoRepresamentoJanela !== "nenhum";

  const possuiAlertaCriticoPrazo =
    guiaVencida25Dias ||
    prazoFaturamento60hEstourado ||
    fechamentoConvenioEstourado;

  const deveDestacarLinhaComoErro =
    statusSetor === "devolvido_erro" || possuiAlertaCriticoPrazo;

  return {
    prazoVencimentoGuiaDiasEfetivo: prazoGuiaEfetivo,
    possuiDataAlta,
    dataBaseAltaFormatada: formatarDataCurtaBR(dataAltaDate),
    dataVencimentoGuia,
    dataVencimentoGuiaFormatada: formatarDataCurtaBR(dataVencimentoGuia),
    diasDesdeAlta,
    diasRestantesGuia,
    diasExcedidosGuia,
    guiaEntregueConvenio,
    guiaVencida25Dias,
    guiaEmAlertaPreventivo,

    horasNoSetor,
    diasParadosNoSetor,
    tempoParadoSetorFormatado,

    possuiDataRecebimentoSafatle,
    dataChegadaSafatle,
    dataLimiteFaturamento60h,
    dataLimiteFaturamento60hFormatada: formatarDataHoraCurtaBR(dataLimiteFaturamento60h),
    horasDesdeChegadaSafatle,
    horasRestantesFaturamento60h,
    horasExcedidasFaturamento60h,
    contaPendenteFaturamento,
    prazoFaturamento60hEstourado,
    prazoFaturamento60hEmAlerta,

    possuiDataCorteConvenio,
    dataCorteConvenioFormatada: formatarDataCurtaBR(dataCorteDate),
    diasRestantesCorteConvenio,
    fechamentoConvenioProximo3d,
    fechamentoConvenioEstourado,
    possuiRepresamentoJanela,

    possuiAlertaCriticoPrazo,
    deveDestacarLinhaComoErro,
  };
}

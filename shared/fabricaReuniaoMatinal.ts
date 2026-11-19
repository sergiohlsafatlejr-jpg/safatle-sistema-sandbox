import { z } from "zod";

export const HORAS_CONTA_PARADA_SETOR_ALERTA = 24;
export const HORAS_CONTA_PARADA_SETOR_CRITICA = 48;
export const CRON_REUNIAO_MATINAL_PADRAO = "30 7 * * 1-5";

export const SETORES_LABELS_REUNIAO: Record<string, string> = {
  recepcao: "1. Recepção",
  faturamento: "2. Faturamento",
  auditoria_interna: "3. Aud. Interna",
  auditoria_externa: "4. Aud. Externa",
  limpeza_prontuario: "5. Limpeza / Envio",
  enviado_convenio: "6. Enviado / Recursos",
  recursos: "6. Recursos",
  finalizado: "Finalizado",
};

export const STATUS_SETOR_LABELS_REUNIAO: Record<string, string> = {
  fila: "Na Fila",
  em_andamento: "Em Andamento",
  devolvido_erro: "Devolvido c/ Erro",
  aguardando_terceiro: "Aguardando Terceiro",
  concluido: "Concluído",
};

export type StatusRitmoMeta =
  | "batida"
  | "no_ritmo"
  | "atencao"
  | "atrasada"
  | "sem_meta";

export type PrioridadeAcaoReuniao = "imediata" | "alta" | "normal";

export type CategoriaDemandaReuniao =
  | "devolvida_erro"
  | "parada_critica"
  | "atribuida_mim"
  | "fila_setor";

export interface ContaDemandaReuniaoItem {
  id: number;
  hospitalEstabelecimentoId: number;
  hospitalNome: string;
  convenioNome: string;
  nomePaciente: string;
  numeroAtendimento: string | null;
  numeroContaHospital: string | null;
  numeroGuia: string | null;
  setorAtual: string;
  statusSetor: string;
  responsavelAtualId: number | null;
  responsavelAtualNome: string | null;
  faturistaId: number | null;
  faturistaNome: string | null;
  valorFaturado: number;
  qtdRetrabalhos: number;
  ultimoMotivoRetorno: string | null;
  horasNoSetor: number;
  diasParadosNoSetor: number;
  tempoParadoSetorFormatado: string;
  horasDesdeChegadaSafatle: number | null;
  diasDesdeAlta: number | null;
  diasRestantesGuia: number | null;
  prazoFaturamento60hEstourado: boolean;
  prazoFaturamento60hEmAlerta: boolean;
  guiaVencida25Dias: boolean;
  guiaEmAlertaPreventivo: boolean;
  paradaNoSetor: boolean;
  paradaCriticaNoSetor: boolean;
  errosPendentesQtd: number;
  categoriaDemanda: CategoriaDemandaReuniao;
  scoreUrgencia: number;
}

export interface MetaUsuarioReuniao {
  metaId: number;
  setor: string;
  hospitalEstabelecimentoId: number | null;
  hospitalNome: string;
  individual: boolean;
  usuarioId: number | null;
  usuarioNome: string;
  metaQuantidadeContas: number;
  realizadoQuantidadeContas: number;
  percentualQuantidade: number;
  faltaQuantidade: number;
  ritmoDiarioQtdNecessario: number;
  metaValorFaturado: number;
  realizadoValorFaturado: number;
  percentualValor: number;
  faltaValor: number;
  ritmoDiarioValorNecessario: number;
  metaSlaHoras: number;
  statusRitmo: StatusRitmoMeta;
}

export interface BriefingIaReuniao {
  manchete: string;
  resumoReuniao: string;
  focoPrincipalHoje: string;
  alertasCriticos: string[];
  planoAcaoDia: Array<{
    prioridade: PrioridadeAcaoReuniao;
    acao: string;
    motivo: string;
  }>;
  mensagemMeta: string;
}

export const briefingIaReuniaoSchema = z.object({
  manchete: z.string().min(1),
  resumoReuniao: z.string().min(1),
  focoPrincipalHoje: z.string().min(1),
  alertasCriticos: z.array(z.string()).default([]),
  planoAcaoDia: z
    .array(
      z.object({
        prioridade: z.enum(["imediata", "alta", "normal"]),
        acao: z.string().min(1),
        motivo: z.string().min(1),
      })
    )
    .default([]),
  mensagemMeta: z.string().min(1),
});

export interface CalendarioCompetenciaReuniao {
  competencia: string;
  dataReferencia: string;
  diasUteisTotal: number;
  diasUteisDecorridos: number;
  diasUteisRestantes: number;
  percentualMesDecorrido: number;
}

export interface ProducaoMesUsuarioReuniao {
  recepcionadas: number;
  faturadas: number;
  valorFaturado: number;
  auditadasInterna: number;
  auditadasExterna: number;
  enviadasConvenio: number;
  totalMovimentadas: number;
  tempoMedioMinutos: number;
}

export interface RelatorioIndividualReuniao {
  dataReferencia: string;
  competencia: string;
  geradoEmIso: string;
  origemGeracao: "cron_0730" | "manual" | "tempo_real";
  usuarioId: number;
  usuarioNome: string;
  usuarioEmail: string;
  cargoSetor: string;
  setoresPermitidos: string[];
  hospitaisEscopoIds: number[];
  calendario: CalendarioCompetenciaReuniao;
  resumoNumeros: {
    totalDemandasAtivas: number;
    minhasAtribuidas: number;
    filaDoMeuSetor: number;
    devolvidasComErro: number;
    contasParadasMais24h: number;
    contasParadasMais48h: number;
    sla60hEstouradas: number;
    sla60hAlerta: number;
    guiasVencidas25d: number;
    guiasAlerta20d: number;
    valorTotalEmRisco: number;
    errosPendentesCorrecao: number;
  };
  producaoMes: ProducaoMesUsuarioReuniao;
  metas: MetaUsuarioReuniao[];
  demandas: {
    atribuidasAoUsuario: ContaDemandaReuniaoItem[];
    devolvidasErro: ContaDemandaReuniaoItem[];
    contasParadas: ContaDemandaReuniaoItem[];
    filaSetorPrioritaria: ContaDemandaReuniaoItem[];
  };
  briefingIa: BriefingIaReuniao;
  geradoPorIa: boolean;
}

export interface ResumoSetorReuniao {
  setor: string;
  label: string;
  totalContas: number;
  emFila: number;
  emAndamento: number;
  devolvidasErro: number;
  paradasMais24h: number;
  paradasMais48h: number;
  sla60hEstouradas: number;
  guiasVencidas25d: number;
  valorTotal: number;
  mediaHorasNoSetor: number;
}

export interface ResumoColaboradorNaReuniao {
  hospitaisEscopoIds: number[];
  usuarioId: number;
  usuarioNome: string;
  usuarioEmail: string;
  cargoSetor: string;
  setoresPermitidos: string[];
  demandasAtribuidas: number;
  filaDisponivelSetor: number;
  devolvidasErro: number;
  contasParadas: number;
  alertasPrazoCriticos: number;
  produzidoContasMes: number;
  produzidoValorMes: number;
  metaPrincipal: MetaUsuarioReuniao | null;
  topContasCriticas: ContaDemandaReuniaoItem[];
  pautaResumo: string;
}

export interface RelatorioConsolidadoReuniao {
  setoresEscopo: string[];
  dataReferencia: string;
  competencia: string;
  geradoEmIso: string;
  origemGeracao: "cron_0730" | "manual" | "tempo_real";
  hospitaisEscopoIds: number[];
  calendario: CalendarioCompetenciaReuniao;
  resumoGeral: {
    totalContasAtivasEsteira: number;
    valorAtivoEsteira: number;
    totalFilaSemResponsavel: number;
    totalDevolvidasErro: number;
    totalParadasMais24h: number;
    totalParadasMais48h: number;
    totalSla60hEstouradas: number;
    totalGuiasVencidas25d: number;
    valorEmRiscoPrazo: number;
    totalFaturadasMes: number;
    valorFaturadoMes: number;
    totalEnviadasMes: number;
  };
  porSetor: ResumoSetorReuniao[];
  metasGerais: MetaUsuarioReuniao[];
  colaboradores: ResumoColaboradorNaReuniao[];
  contasCriticasSemResponsavel: ContaDemandaReuniaoItem[];
  topContasParadasGeral: ContaDemandaReuniaoItem[];
  briefingIa: BriefingIaReuniao;
  geradoPorIa: boolean;
}

/**
 * Formata uma data no fuso oficial de São Paulo para chave civil YYYY-MM-DD.
 */
export function dataCivilReuniaoValida(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [ano, mes, dia] = match.slice(1).map(Number);
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  return ano >= 1 && ano <= 9999 && mes >= 1 && mes <= 12 && dia >= 1 &&
    dia <= [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
}

export const dataReferenciaReuniaoSchema = z.string().refine(dataCivilReuniaoValida, {
  message: "Data de referência deve ser uma data civil válida (YYYY-MM-DD).",
});

export function obterDataReferenciaSaoPaulo(agora: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

/**
 * Calcula dias úteis (segunda a sexta) totais, decorridos até a data de referência e restantes no mês.
 */
export function calcularDiasUteisCompetencia(
  competencia: string,
  dataReferenciaIso: string
): CalendarioCompetenciaReuniao {
  const compMatch = /^(\d{4})-(\d{2})$/.exec(competencia);
  const refMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dataReferenciaIso);

  if (!compMatch || !dataCivilReuniaoValida(`${competencia}-01`) || !dataCivilReuniaoValida(dataReferenciaIso)) {
    throw new Error("Competência ou data civil inválida para a reunião.");
  }
  const ano = Number(compMatch[1]);
  const mes = Number(compMatch[2]);
  const fim = new Date(0);
  fim.setUTCFullYear(ano, mes, 0);
  const ultimoDiaMes = fim.getUTCDate();

  let refDia = ultimoDiaMes + 1;
  if (refMatch) {
    const refAno = Number(refMatch[1]);
    const refMes = Number(refMatch[2]);
    const dia = Number(refMatch[3]);
    if (refAno === ano && refMes === mes) {
      refDia = Math.min(ultimoDiaMes, Math.max(1, dia));
    } else if (refAno < ano || (refAno === ano && refMes < mes)) {
      refDia = 0;
    }
  }

  let diasUteisTotal = 0;
  let diasUteisDecorridos = 0;
  let diasUteisRestantes = 0;

  for (let d = 1; d <= ultimoDiaMes; d++) {
    const civil = new Date(0);
    civil.setUTCFullYear(ano, mes - 1, d);
    const dow = civil.getUTCDay();
    const ehDiaUtil = dow >= 1 && dow <= 5;
    if (!ehDiaUtil) continue;
    diasUteisTotal += 1;
    if (d < refDia) {
      diasUteisDecorridos += 1;
    } else {
      // Inclui o próprio dia da reunião matinal como dia útil disponível para produção!
      diasUteisRestantes += 1;
    }
  }

  const percentualMesDecorrido =
    diasUteisTotal > 0
      ? Math.min(100, Math.round((diasUteisDecorridos / diasUteisTotal) * 100))
      : 100;

  return {
    competencia: `${ano}-${String(mes).padStart(2, "0")}`,
    dataReferencia: dataReferenciaIso,
    diasUteisTotal,
    diasUteisDecorridos,
    diasUteisRestantes,
    percentualMesDecorrido,
  };
}

/**
 * Avalia atingimento da meta mensal e calcula o ritmo diário necessário nos dias úteis restantes.
 */
export function avaliarRitmoMeta(params: {
  metaQuantidadeContas: number;
  realizadoQuantidadeContas: number;
  metaValorFaturado: number;
  realizadoValorFaturado: number;
  calendario: CalendarioCompetenciaReuniao;
}): {
  percentualQuantidade: number;
  faltaQuantidade: number;
  ritmoDiarioQtdNecessario: number;
  percentualValor: number;
  faltaValor: number;
  ritmoDiarioValorNecessario: number;
  statusRitmo: StatusRitmoMeta;
} {
  const metaQtd = Math.max(0, Number(params.metaQuantidadeContas) || 0);
  const realQtd = Math.max(0, Number(params.realizadoQuantidadeContas) || 0);
  const metaVal = Math.max(0, Number(params.metaValorFaturado) || 0);
  const realVal = Math.max(0, Number(params.realizadoValorFaturado) || 0);

  if (metaQtd <= 0 && metaVal <= 0) {
    return {
      percentualQuantidade: 0,
      faltaQuantidade: 0,
      ritmoDiarioQtdNecessario: 0,
      percentualValor: 0,
      faltaValor: 0,
      ritmoDiarioValorNecessario: 0,
      statusRitmo: "sem_meta",
    };
  }

  const percentualQuantidade =
    metaQtd > 0 ? Math.min(999, Math.round((realQtd / metaQtd) * 100)) : 0;
  const faltaQuantidade = Math.max(0, metaQtd - realQtd);

  const percentualValor =
    metaVal > 0 ? Math.min(999, Math.round((realVal / metaVal) * 100)) : 0;
  const faltaValor = Math.max(0, Number((metaVal - realVal).toFixed(2)));

  const diasRest = Math.max(1, params.calendario.diasUteisRestantes);
  const ritmoDiarioQtdNecessario =
    faltaQuantidade > 0 ? Number((faltaQuantidade / diasRest).toFixed(1)) : 0;
  const ritmoDiarioValorNecessario =
    faltaValor > 0 ? Number((faltaValor / diasRest).toFixed(2)) : 0;

  // Avalia status usando a métrica principal configurada (ou a menor entre qtd e valor quando ambas existem).
  const percentuaisAtivos: number[] = [];
  if (metaQtd > 0) percentuaisAtivos.push(percentualQuantidade);
  if (metaVal > 0) percentuaisAtivos.push(percentualValor);
  const percEfetivo =
    percentuaisAtivos.length > 0 ? Math.min(...percentuaisAtivos) : 0;

  let statusRitmo: StatusRitmoMeta;
  if (percEfetivo >= 100) {
    statusRitmo = "batida";
  } else {
    const esperadoAteOntem = params.calendario.percentualMesDecorrido;
    const gap = esperadoAteOntem - percEfetivo;
    if (gap <= 5) {
      statusRitmo = "no_ritmo";
    } else if (gap <= 20) {
      statusRitmo = "atencao";
    } else {
      statusRitmo = "atrasada";
    }
  }

  return {
    percentualQuantidade,
    faltaQuantidade,
    ritmoDiarioQtdNecessario,
    percentualValor,
    faltaValor,
    ritmoDiarioValorNecessario,
    statusRitmo,
  };
}

/**
 * Calcula pontuação de prioridade para ordenar filas da reunião matinal.
 */
export function calcularScoreUrgenciaContaReuniao(conta: {
  statusSetor: string;
  guiaVencida25Dias: boolean;
  guiaEmAlertaPreventivo: boolean;
  prazoFaturamento60hEstourado: boolean;
  prazoFaturamento60hEmAlerta: boolean;
  paradaCriticaNoSetor: boolean;
  paradaNoSetor: boolean;
  horasNoSetor: number;
  errosPendentesQtd: number;
  valorFaturado: number;
}): number {
  let score = 0;
  if (conta.statusSetor === "devolvido_erro") score += 1000;
  if (conta.guiaVencida25Dias) score += 800;
  if (conta.prazoFaturamento60hEstourado) score += 650;
  if (conta.paradaCriticaNoSetor) score += 450;
  if (conta.guiaEmAlertaPreventivo) score += 300;
  if (conta.prazoFaturamento60hEmAlerta) score += 250;
  if (conta.paradaNoSetor) score += 150;
  if (conta.errosPendentesQtd > 0) score += 120;
  score += Math.min(100, Math.floor(conta.horasNoSetor / 2));
  if (conta.valorFaturado >= 20000) score += 40;
  else if (conta.valorFaturado >= 5000) score += 20;
  return score;
}

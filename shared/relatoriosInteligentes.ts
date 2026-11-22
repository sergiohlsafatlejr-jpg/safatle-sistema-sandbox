import { z } from "zod";

export const TIPO_RELATORIO_INTELIGENTE_VALUES = [
  "book_fechamento_mensal",
  "painel_executivo",
  "faturado_recebido",
  "glosas_bi",
  "comparativo_mes_a_mes",
  "visita_hospitalar",
  "ox_uti",
  "laboratorio",
  "ultrassom",
  "fisioterapia",
  "atendimentos_bi",
  "custos_bi",
] as const;

export const tipoRelatorioInteligenteSchema = z.enum(TIPO_RELATORIO_INTELIGENTE_VALUES);
export type TipoRelatorioInteligente = z.infer<typeof tipoRelatorioInteligenteSchema>;

export type ModuloPermissaoRelatorio =
  | "relFaturadoRecebido"
  | "relatoriosGlosasBi"
  | "relComparativoMesAMes"
  | "relVisitaHospitalar"
  | "relVisitasFaturadasXml"
  | "relOxUti"
  | "relOxUtiFaturado"
  | "relResumoPacienteOxUti"
  | "relLaboratorio"
  | "relUltrassom"
  | "relFisioterapia"
  | "relAtendimentos"
  | "relCustos";

export type CategoriaRelatorioInteligente =
  | "consolidado"
  | "financeiro"
  | "glosas"
  | "setorial"
  | "operacional";

export interface DefinicaoRelatorioInteligente {
  id: TipoRelatorioInteligente;
  titulo: string;
  tituloCurto: string;
  subtitulo: string;
  categoria: CategoriaRelatorioInteligente;
  /** Lista de módulos; basta possuir um deles quando modoPermissao = "qualquer" */
  permissoesAceitas: readonly ModuloPermissaoRelatorio[];
  modoPermissao: "todas" | "qualquer";
  ordemExibicao: number;
  iconeChave: string;
}

export const CATALOGO_RELATORIOS_INTELIGENTES: Record<
  TipoRelatorioInteligente,
  DefinicaoRelatorioInteligente
> = {
  book_fechamento_mensal: {
    id: "book_fechamento_mensal",
    titulo: "Book Executivo de Fechamento Mensal",
    tituloCurto: "Fechamento Executivo Completo",
    subtitulo: "Consolidação executiva de Ciclo da Receita, Glosas e Linhas de Produção ativas",
    categoria: "consolidado",
    permissoesAceitas: ["relFaturadoRecebido", "relatoriosGlosasBi"],
    modoPermissao: "qualquer",
    ordemExibicao: 1,
    iconeChave: "crown",
  },
  painel_executivo: {
    id: "painel_executivo",
    titulo: "Relatório Executivo — Painel BI 360º",
    tituloCurto: "Painel BI Executivo",
    subtitulo: "Produzido, Faturado, Recebido, Saldo a Receber, Glosas e Setores",
    categoria: "financeiro",
    permissoesAceitas: ["relFaturadoRecebido"],
    modoPermissao: "todas",
    ordemExibicao: 2,
    iconeChave: "sparkles",
  },
  faturado_recebido: {
    id: "faturado_recebido",
    titulo: "Relatório Executivo — Faturado x Recebido",
    tituloCurto: "Faturado x Recebido",
    subtitulo: "Conversão em caixa, variações por convênio e acompanhamento de saldo em aberto",
    categoria: "financeiro",
    permissoesAceitas: ["relFaturadoRecebido"],
    modoPermissao: "todas",
    ordemExibicao: 3,
    iconeChave: "bar-chart",
  },
  glosas_bi: {
    id: "glosas_bi",
    titulo: "Diagnóstico Executivo e Feedback de Glosas",
    tituloCurto: "Análise e Feedback de Glosas",
    subtitulo: "Variação mensal da taxa de glosa, convênios/códigos TISS ofensores e recursos",
    categoria: "glosas",
    permissoesAceitas: ["relatoriosGlosasBi"],
    modoPermissao: "todas",
    ordemExibicao: 4,
    iconeChave: "alert-triangle",
  },
  comparativo_mes_a_mes: {
    id: "comparativo_mes_a_mes",
    titulo: "Análise de Evolução — Comparativo Mês a Mês",
    tituloCurto: "Comparativo Mês a Mês",
    subtitulo: "Sazonalidade anual, crescimento/retração por convênio e giro de contas",
    categoria: "financeiro",
    permissoesAceitas: ["relComparativoMesAMes"],
    modoPermissao: "todas",
    ordemExibicao: 5,
    iconeChave: "trending-up",
  },
  visita_hospitalar: {
    id: "visita_hospitalar",
    titulo: "Relatório Executivo — Visita Hospitalar",
    tituloCurto: "Visita Hospitalar",
    subtitulo: "Produção médica (TUSS 10102019), visitas pagas, glosadas e sem retorno por CRM/convênio",
    categoria: "setorial",
    permissoesAceitas: ["relVisitaHospitalar", "relVisitasFaturadasXml"],
    modoPermissao: "qualquer",
    ordemExibicao: 6,
    iconeChave: "stethoscope",
  },
  ox_uti: {
    id: "ox_uti",
    titulo: "Relatório Executivo — UTI & Oxigenoterapia",
    tituloCurto: "UTI & Oxigenoterapia",
    subtitulo: "Faturamento, recebimento, diárias, gases, materiais/medicamentos e glosas em UTI",
    categoria: "setorial",
    permissoesAceitas: ["relOxUti", "relOxUtiFaturado", "relResumoPacienteOxUti"],
    modoPermissao: "qualquer",
    ordemExibicao: 7,
    iconeChave: "bed",
  },
  laboratorio: {
    id: "laboratorio",
    titulo: "Relatório Executivo — SADT Laboratório",
    tituloCurto: "Laboratório",
    subtitulo: "Exames laboratoriais (grupos TUSS 402/403), conversão paga, ticket e glosas",
    categoria: "setorial",
    permissoesAceitas: ["relLaboratorio"],
    modoPermissao: "todas",
    ordemExibicao: 8,
    iconeChave: "flask",
  },
  ultrassom: {
    id: "ultrassom",
    titulo: "Relatório Executivo — Diagnóstico por Ultrassom",
    tituloCurto: "Ultrassom",
    subtitulo: "Exames de ultrassonografia, desempenho por convênio, ticket médio e glosas",
    categoria: "setorial",
    permissoesAceitas: ["relUltrassom"],
    modoPermissao: "todas",
    ordemExibicao: 9,
    iconeChave: "activity",
  },
  fisioterapia: {
    id: "fisioterapia",
    titulo: "Relatório Executivo — Assistência Fisioterapêutica",
    tituloCurto: "Fisioterapia",
    subtitulo: "Sessões pagas, pacientes atendidos, ticket médio por guia e evolução mensal",
    categoria: "setorial",
    permissoesAceitas: ["relFisioterapia"],
    modoPermissao: "todas",
    ordemExibicao: 10,
    iconeChave: "heart-pulse",
  },
  atendimentos_bi: {
    id: "atendimentos_bi",
    titulo: "Relatório Executivo — Giro de Atendimentos & Esteira",
    tituloCurto: "BI de Atendimentos",
    subtitulo: "Volume de entradas, etapas represadas, envelhecimento de contas e valor parado",
    categoria: "operacional",
    permissoesAceitas: ["relAtendimentos"],
    modoPermissao: "todas",
    ordemExibicao: 11,
    iconeChave: "users",
  },
  custos_bi: {
    id: "custos_bi",
    titulo: "Relatório Executivo — Estrutura de Custos & Tabelas",
    tituloCurto: "Custos Hospitalares",
    subtitulo: "Custo estoque vs. fatura, medicamentos/taxas críticos e posicionamento por tabela",
    categoria: "operacional",
    permissoesAceitas: ["relCustos"],
    modoPermissao: "todas",
    ordemExibicao: 12,
    iconeChave: "dollar-sign",
  },
};

export type UnidadeMetrica = "BRL" | "PERCENT" | "INTEIRO";
export type SentidoPositivoMetrica = "maior_melhor" | "menor_melhor" | "informativo";
export type TendenciaMetrica = "alta" | "queda" | "estavel";
export type AvaliacaoVariacao = "positivo" | "atencao" | "neutro";

export interface KpiComparativoItem {
  chave: string;
  label: string;
  unidade: UnidadeMetrica;
  sentidoPositivo: SentidoPositivoMetrica;
  valorAtual: number;
  valorAnterior: number | null;
  media3Meses: number | null;
  deltaAbsoluto: number | null;
  /** Variação relativa em % para moedas/inteiros, ou variação em p.p. quando unidade === "PERCENT" */
  deltaRelativo: number | null;
  unidadeDelta: "PERCENT" | "PP";
  tendencia: TendenciaMetrica;
  avaliacao: AvaliacaoVariacao;
  descricaoAuxiliar?: string;
}

export interface DriverVariacaoItem {
  dimensao: string; // Ex: "Convênio", "Motivo TISS", "Setor", "Procedimento", "Médico"
  chave: string;
  nome: string;
  valorAtual: number;
  valorAnterior: number | null;
  deltaAbsoluto: number | null;
  deltaPercentual: number | null;
  participacaoAtualPct: number;
  taxaSecundariaPct?: number | null;
  observacao?: string;
}

export interface SerieMensalPonto {
  competencia: string; // YYYY/MM
  competenciaLabel: string; // MM/YYYY
  metricaPrincipal: number;
  metricaSecundaria?: number;
  taxaPct?: number;
}

export interface CapituloBookConsolidado {
  tipo: Exclude<TipoRelatorioInteligente, "book_fechamento_mensal">;
  titulo: string;
  kpisPrincipais: KpiComparativoItem[];
  topDrivers: DriverVariacaoItem[];
  sinteseDeterministica: string;
}

export interface SnapshotVariacaoRelatorio {
  tipo: TipoRelatorioInteligente;
  titulo: string;
  subtitulo: string;
  estabelecimentoId: number;
  estabelecimentoNome: string;
  fonteDadosLabel: string;
  competenciaReferencia: string; // YYYY/MM
  competenciaComparacao: string | null; // YYYY/MM (M-1 ou escolhida)
  competenciasDisponiveis: string[];
  geradoEmIso: string;
  kpis: KpiComparativoItem[];
  maioresAltas: DriverVariacaoItem[];
  maioresQuedas: DriverVariacaoItem[];
  rankingPrincipal: DriverVariacaoItem[];
  rankingSecundario: DriverVariacaoItem[];
  serieHistorica: SerieMensalPonto[];
  parametrosOrigem?: Pick<ParametrosGeracaoRelatorio, "modoFonte" | "criterioPeriodo" | "convenioFiltro">;
  /** Escopo completo validado ao gerar; snapshots legados sem atestado são negados. */
  autorizacaoBook?: { versao: 1; estabelecimentoId: number; modulos: string[] };
  capitulosConsolidados?: CapituloBookConsolidado[];
  notasMetodologicas: string[];
}

export const acaoPlanoExecutivoSchema = z.object({
  prioridade: z.enum(["ALTA", "MEDIA", "MONITORAR"]),
  area: z.string(),
  acao: z.string(),
  impactoEstimadoBrl: z.number().nullable(),
});
export type AcaoPlanoExecutivo = z.infer<typeof acaoPlanoExecutivoSchema>;

export const driverExplicadoIASchema = z.object({
  dimensao: z.string(),
  item: z.string(),
  impactoResumo: z.string(),
  causaOuAcaoSugerida: z.string(),
});
export type DriverExplicadoIA = z.infer<typeof driverExplicadoIASchema>;

export const feedbackExecutivoIASchema = z.object({
  resumoExecutivo: z.string(),
  analiseVariacoesMes: z.string(),
  destaquesPositivos: z.array(z.string()),
  pontosAtencao: z.array(z.string()),
  driversExplicados: z.array(driverExplicadoIASchema),
  planoAcao: z.array(acaoPlanoExecutivoSchema),
  geradoPorIA: z.boolean().default(true),
});

export type FeedbackExecutivoIA = z.infer<typeof feedbackExecutivoIASchema>;

export interface RelatorioInteligenteCompleto {
  idHistorico?: number;
  snapshot: SnapshotVariacaoRelatorio;
  feedback: FeedbackExecutivoIA;
}

export const parametrosGeracaoRelatorioSchema = z.object({
  estabelecimentoId: z.number().int().positive(),
  tipoRelatorio: tipoRelatorioInteligenteSchema,
  competenciaReferencia: z.string().trim().max(20).optional(),
  competenciaComparacao: z.string().trim().max(20).optional(),
  modoFonte: z.enum(["AUTO", "OFICIAL", "WARLEINE", "XML", "BANCO_CSV"]).default("AUTO"),
  criterioPeriodo: z.enum(["AUTO", "FATURAMENTO", "PAGAMENTO"]).default("AUTO"),
  convenioFiltro: z.string().trim().max(255).optional(),
  forcarRegeracao: z.boolean().default(false),
  idHistorico: z.number().int().positive().optional(),
});

export type ParametrosGeracaoRelatorio = z.infer<typeof parametrosGeracaoRelatorioSchema>;

export const frequenciaAssinaturaRelatorioSchema = z.enum(["mensal", "semanal"]);
export type FrequenciaAssinaturaRelatorio = z.infer<typeof frequenciaAssinaturaRelatorioSchema>;

export const canalEntregaRelatorioSchema = z.enum(["email"]);
export type CanalEntregaRelatorio = z.infer<typeof canalEntregaRelatorioSchema>;

// ============================================================================
// Utilitários Puros Determinísticos (Competência e Matemática MoM)
// ============================================================================

const round2 = (v: number): number => {
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
};

/**
 * Normaliza formatos '2026/10', '2026-10', '10/2026' ou '10-2026' para 'YYYY/MM'.
 */
export function normalizarCompetenciaRelatorio(raw?: string | null): string | null {
  if (!raw) return null;
  const limpo = String(raw).trim();
  if (!limpo || limpo === "all" || limpo === "todas") return null;

  const isoMatch = /^(\d{4})[/-](\d{1,2})$/.exec(limpo);
  if (isoMatch) {
    const ano = Number(isoMatch[1]);
    const mes = Number(isoMatch[2]);
    if (ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12) {
      return `${ano}/${String(mes).padStart(2, "0")}`;
    }
  }

  const brMatch = /^(\d{1,2})[/-](\d{4})$/.exec(limpo);
  if (brMatch) {
    const mes = Number(brMatch[1]);
    const ano = Number(brMatch[2]);
    if (ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12) {
      return `${ano}/${String(mes).padStart(2, "0")}`;
    }
  }

  return null;
}

const NOMES_MESES_CURTOS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
];

export function formatarCompetenciaPtBr(comp?: string | null): string {
  const norm = normalizarCompetenciaRelatorio(comp);
  if (!norm) return comp?.trim() || "Período Geral";
  const [ano, mes] = norm.split("/");
  const idx = Number(mes) - 1;
  return `${NOMES_MESES_CURTOS[idx] || mes}/${ano}`;
}

export function formatarCompetenciaNumericaPtBr(comp?: string | null): string {
  const norm = normalizarCompetenciaRelatorio(comp);
  if (!norm) return comp?.trim() || "Geral";
  const [ano, mes] = norm.split("/");
  return `${mes}/${ano}`;
}

export function obterCompetenciaAnterior(comp: string): string | null {
  const norm = normalizarCompetenciaRelatorio(comp);
  if (!norm) return null;
  const [anoStr, mesStr] = norm.split("/");
  let ano = Number(anoStr);
  let mes = Number(mesStr) - 1;
  if (mes < 1) {
    mes = 12;
    ano -= 1;
  }
  return `${ano}/${String(mes).padStart(2, "0")}`;
}

/**
 * Calcula de forma 100% determinística a variação absoluta, relativa (% ou p.p.),
 * tendência e avaliação semântica de negócio (evitando classificar alta de glosa como positiva).
 */
export function construirKpiComparativo(params: {
  chave: string;
  label: string;
  unidade: UnidadeMetrica;
  sentidoPositivo: SentidoPositivoMetrica;
  valorAtual: number;
  valorAnterior?: number | null;
  valoresTrimestreAnterior?: number[];
  descricaoAuxiliar?: string;
}): KpiComparativoItem {
  const valorAtual = round2(Number(params.valorAtual || 0));
  const temAnterior =
    params.valorAnterior !== undefined &&
    params.valorAnterior !== null &&
    Number.isFinite(params.valorAnterior);
  const valorAnterior = temAnterior ? round2(Number(params.valorAnterior)) : null;

  const trimValidos = (params.valoresTrimestreAnterior || []).filter((n) => Number.isFinite(n));
  const media3Meses =
    trimValidos.length > 0
      ? round2(trimValidos.reduce((acc, v) => acc + v, 0) / trimValidos.length)
      : null;

  const unidadeDelta: "PERCENT" | "PP" = params.unidade === "PERCENT" ? "PP" : "PERCENT";

  if (valorAnterior === null) {
    return {
      chave: params.chave,
      label: params.label,
      unidade: params.unidade,
      sentidoPositivo: params.sentidoPositivo,
      valorAtual,
      valorAnterior: null,
      media3Meses,
      deltaAbsoluto: null,
      deltaRelativo: null,
      unidadeDelta,
      tendencia: "estavel",
      avaliacao: "neutro",
      descricaoAuxiliar: params.descricaoAuxiliar,
    };
  }

  const deltaAbsoluto = round2(valorAtual - valorAnterior);
  let deltaRelativo: number | null = null;

  if (params.unidade === "PERCENT") {
    // Taxas percentuais variam em pontos percentuais (p.p.)
    deltaRelativo = deltaAbsoluto;
  } else if (Math.abs(valorAnterior) > 0.0001) {
    deltaRelativo = round2(((valorAtual - valorAnterior) / Math.abs(valorAnterior)) * 100);
  } else if (Math.abs(valorAtual) > 0.0001) {
    deltaRelativo = valorAtual > 0 ? 100 : -100;
  } else {
    deltaRelativo = 0;
  }

  // Limiar de estabilidade: < 0,05 p.p. para taxas ou < 0,1% para valores
  const limiar = params.unidade === "PERCENT" ? 0.05 : 0.1;
  const magnitude = Math.abs(deltaRelativo ?? 0);
  const tendencia: TendenciaMetrica =
    magnitude < limiar ? "estavel" : deltaAbsoluto > 0 ? "alta" : "queda";

  let avaliacao: AvaliacaoVariacao = "neutro";
  if (tendencia !== "estavel" && params.sentidoPositivo !== "informativo") {
    if (params.sentidoPositivo === "maior_melhor") {
      avaliacao = tendencia === "alta" ? "positivo" : "atencao";
    } else {
      avaliacao = tendencia === "queda" ? "positivo" : "atencao";
    }
  }

  return {
    chave: params.chave,
    label: params.label,
    unidade: params.unidade,
    sentidoPositivo: params.sentidoPositivo,
    valorAtual,
    valorAnterior,
    media3Meses,
    deltaAbsoluto,
    deltaRelativo,
    unidadeDelta,
    tendencia,
    avaliacao,
    descricaoAuxiliar: params.descricaoAuxiliar,
  };
}

/**
 * Consolida dois rankings (atual vs anterior) por chave e extrai maiores altas, quedas e ranking atual.
 */
export function calcularDriversVariacao(params: {
  dimensao: string;
  atual: Array<{ chave: string; nome: string; valor: number; taxaSecundariaPct?: number | null; observacao?: string }>;
  anterior?: Array<{ chave: string; nome: string; valor: number }> | null;
  limite?: number;
}): {
  rankingAtual: DriverVariacaoItem[];
  maioresAltas: DriverVariacaoItem[];
  maioresQuedas: DriverVariacaoItem[];
} {
  const limite = params.limite ?? 8;
  const totalAtual = params.atual.reduce((acc, item) => acc + Math.max(0, Number(item.valor || 0)), 0);
  const temComparacao = Array.isArray(params.anterior);

  const mapaAnterior = new Map<string, { nome: string; valor: number }>();
  if (temComparacao && params.anterior) {
    for (const row of params.anterior) {
      mapaAnterior.set(row.chave, { nome: row.nome, valor: round2(Number(row.valor || 0)) });
    }
  }

  const chavesUnicas = new Set<string>([
    ...params.atual.map((r) => r.chave),
    ...(temComparacao ? [...mapaAnterior.keys()] : []),
  ]);

  const mapaAtual = new Map(params.atual.map((r) => [r.chave, r]));
  const todos: DriverVariacaoItem[] = [];

  for (const chave of chavesUnicas) {
    const rowAtual = mapaAtual.get(chave);
    const rowAnt = mapaAnterior.get(chave);
    const valorAtual = round2(Number(rowAtual?.valor || 0));
    const valorAnterior = temComparacao ? round2(Number(rowAnt?.valor || 0)) : null;
    const deltaAbsoluto = valorAnterior !== null ? round2(valorAtual - valorAnterior) : null;
    let deltaPercentual: number | null = null;
    if (valorAnterior !== null) {
      if (Math.abs(valorAnterior) > 0.0001) {
        deltaPercentual = round2(((valorAtual - valorAnterior) / Math.abs(valorAnterior)) * 100);
      } else if (Math.abs(valorAtual) > 0.0001) {
        deltaPercentual = valorAtual > 0 ? 100 : -100;
      } else {
        deltaPercentual = 0;
      }
    }

    todos.push({
      dimensao: params.dimensao,
      chave,
      nome: rowAtual?.nome || rowAnt?.nome || chave,
      valorAtual,
      valorAnterior,
      deltaAbsoluto,
      deltaPercentual,
      participacaoAtualPct: totalAtual > 0 ? round2((Math.max(0, valorAtual) / totalAtual) * 100) : 0,
      taxaSecundariaPct: rowAtual?.taxaSecundariaPct ?? null,
      observacao: rowAtual?.observacao,
    });
  }

  const rankingAtual = todos
    .filter((d) => d.valorAtual > 0)
    .sort((a, b) => b.valorAtual - a.valorAtual)
    .slice(0, limite);

  const maioresAltas = temComparacao
    ? todos
        .filter((d) => (d.deltaAbsoluto ?? 0) > 0.01)
        .sort((a, b) => (b.deltaAbsoluto ?? 0) - (a.deltaAbsoluto ?? 0))
        .slice(0, 5)
    : [];

  const maioresQuedas = temComparacao
    ? todos
        .filter((d) => (d.deltaAbsoluto ?? 0) < -0.01)
        .sort((a, b) => (a.deltaAbsoluto ?? 0) - (b.deltaAbsoluto ?? 0))
        .slice(0, 5)
    : [];

  return { rankingAtual, maioresAltas, maioresQuedas };
}

export function formatarValorMetricaPtBr(valor: number | null | undefined, unidade: UnidadeMetrica): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return "-";
  if (unidade === "BRL") {
    return valor.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  if (unidade === "PERCENT") {
    return `${valor.toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}%`;
  }
  return Math.round(valor).toLocaleString("pt-BR");
}

export function formatarDeltaKpiPtBr(kpi: KpiComparativoItem): string {
  if (kpi.deltaRelativo === null) return "Sem base anterior";
  const sinal = kpi.deltaRelativo > 0 ? "+" : "";
  const sufixo = kpi.unidadeDelta === "PP" ? " p.p." : "%";
  return `${sinal}${kpi.deltaRelativo.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}${sufixo}`;
}

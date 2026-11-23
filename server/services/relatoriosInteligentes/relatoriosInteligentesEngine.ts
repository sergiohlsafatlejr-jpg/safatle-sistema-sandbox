import crypto from "crypto";
import { and, desc, eq, gte } from "drizzle-orm";
import { relatoriosInteligentesGerados } from "../../../drizzle/schema";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  feedbackExecutivoIASchema,
  formatarCompetenciaPtBr,
  formatarDeltaKpiPtBr,
  formatarValorMetricaPtBr,
  normalizarCompetenciaRelatorio,
  parametrosGeracaoRelatorioSchema,
  type AcaoPlanoExecutivo,
  type CapituloBookConsolidado,
  type DriverExplicadoIA,
  type DriverVariacaoItem,
  type FeedbackExecutivoIA,
  type KpiComparativoItem,
  type ParametrosGeracaoRelatorio,
  type RelatorioInteligenteCompleto,
  type SnapshotVariacaoRelatorio,
  type TipoRelatorioInteligente,
} from "../../../shared/relatoriosInteligentes";
import { ENV } from "../../_core/env";
import { invokeLLM } from "../../_core/llm";
import { getDb } from "../../db";
import {
  coletarSnapshotFaturadoRecebido,
  coletarSnapshotGlosasBi,
  coletarSnapshotPainelExecutivo,
  obterNomeEstabelecimentoSeguro,
} from "./adaptersFase1";
import {
  coletarSnapshotAtendimentosBi,
  coletarSnapshotComparativoMesAMes,
  coletarSnapshotCustosBi,
  coletarSnapshotFisioterapia,
  coletarSnapshotLaboratorio,
  coletarSnapshotOxUti,
  coletarSnapshotUltrassom,
  coletarSnapshotVisitaHospitalar,
} from "./adaptersFase2";
import {
  exigirPermissaoRelatorioInteligente,
  listarModulosPermitidosNoEstabelecimento,
  type IdentidadeUsuarioRelatorio,
} from "./rbacRelatoriosService";

export type CanalOrigemRelatorio = "portal" | "agendado" | "email";

/**
 * Detecta ausência das tabelas da migração `0148_central_relatorios_inteligentes`
 * sem executar DDL em runtime (Zero Runtime DDL).
 */
export function isMissingRelatoriosInteligentesTableError(err: unknown): boolean {
  const e = err as {
    code?: string;
    errno?: number;
    sqlState?: string;
    message?: string;
    cause?: unknown;
  } | null;
  if (!e) return false;
  if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146 || e.sqlState === "42S02") {
    return true;
  }
  const msg = String(e.message || "");
  if (
    /relatorios_inteligentes_gerados|relatorios_assinaturas_automaticas|relatorios_entregas_log/i.test(
      msg,
    ) &&
    /doesn't exist|does not exist|Table .* doesn't exist/i.test(msg)
  ) {
    return true;
  }
  if (e.cause && e.cause !== err) {
    return isMissingRelatoriosInteligentesTableError(e.cause);
  }
  return false;
}

function sugerirCausaOuAcaoDriver(
  tipo: TipoRelatorioInteligente,
  driver: DriverVariacaoItem,
): { area: string; orientacao: string } {
  const dim = driver.dimensao.toLowerCase();
  if (tipo === "glosas_bi" || dim.includes("motivo") || dim.includes("glosa")) {
    return {
      area: "Auditoria de Contas & Recursos de Glosa",
      orientacao:
        "Priorizar revisão documental das guias e lote de recurso dentro do prazo contratual TISS junto à operadora.",
    };
  }
  if (tipo === "atendimentos_bi" || dim.includes("etapa") || dim.includes("esteira")) {
    return {
      area: "Faturamento & Recepção/Auditoria Interna",
      orientacao:
        "Destravar pendências de prontuário/autorização das contas represadas para acelerar fechamento de lote.",
    };
  }
  if (tipo === "custos_bi" || dim.includes("tabela") || dim.includes("custo")) {
    return {
      area: "Comercial & Controladoria Hospitalar",
      orientacao:
        "Revisar defasagem entre custo de reposição em estoque e reembolso contratual de materiais/medicamentos.",
    };
  }
  if (
    tipo === "visita_hospitalar" ||
    tipo === "ox_uti" ||
    tipo === "laboratorio" ||
    tipo === "ultrassom" ||
    tipo === "fisioterapia"
  ) {
    return {
      area: "Coordenação Setorial & Faturamento",
      orientacao:
        "Conferir vínculo de guias/autorizações prévias e retorno de demonstrativos dos itens executados no setor.",
    };
  }
  return {
    area: "Ciclo da Receita & Contas a Receber",
    orientacao:
      "Conciliar lotes faturados versus baixas financeiras e acionar cobrança estruturada sobre saldo em aberto.",
  };
}

function resumirCapituloDeterministico(
  titulo: string,
  kpis: KpiComparativoItem[],
  compRef: string,
  compAnt: string | null,
): string {
  if (kpis.length === 0) {
    return `${titulo}: sem movimentação registrada em ${formatarCompetenciaPtBr(compRef)}.`;
  }
  const partes = kpis.slice(0, 3).map((k) => {
    const val = formatarValorMetricaPtBr(k.valorAtual, k.unidade);
    if (k.deltaRelativo === null || !compAnt) {
      return `${k.label}: ${val}`;
    }
    return `${k.label}: ${val} (${formatarDeltaKpiPtBr(k)} vs ${formatarCompetenciaPtBr(compAnt)})`;
  });
  return `${partes.join(" | ")}.`;
}

/**
 * Gera análise executiva 100% determinística em português corporativo a partir
 * dos KPIs e drivers pré-calculados. Usado também como fallback imediato caso a IA esteja indisponível.
 */
export function gerarFeedbackDeterministico(
  snapshot: SnapshotVariacaoRelatorio,
): FeedbackExecutivoIA {
  const refLabel = formatarCompetenciaPtBr(snapshot.competenciaReferencia);
  const compLabel = snapshot.competenciaComparacao
    ? formatarCompetenciaPtBr(snapshot.competenciaComparacao)
    : null;

  const kpiPrincipal = snapshot.kpis[0];
  const kpiSecundario = snapshot.kpis[1];
  const kpiTerciario = snapshot.kpis[2];

  let resumoExecutivo = `Fechamento de ${refLabel} — ${snapshot.estabelecimentoNome} (${snapshot.titulo}). `;
  if (kpiPrincipal) {
    const v1 = formatarValorMetricaPtBr(kpiPrincipal.valorAtual, kpiPrincipal.unidade);
    const d1 =
      compLabel && kpiPrincipal.deltaRelativo !== null
        ? ` (${formatarDeltaKpiPtBr(kpiPrincipal)} frente a ${compLabel})`
        : "";
    resumoExecutivo += `O indicador central "${kpiPrincipal.label}" atingiu ${v1}${d1}`;
    if (kpiSecundario) {
      const v2 = formatarValorMetricaPtBr(kpiSecundario.valorAtual, kpiSecundario.unidade);
      const d2 =
        compLabel && kpiSecundario.deltaRelativo !== null
          ? ` (${formatarDeltaKpiPtBr(kpiSecundario)})`
          : "";
      resumoExecutivo += `, acompanhado de "${kpiSecundario.label}" em ${v2}${d2}`;
    }
    if (kpiTerciario) {
      const v3 = formatarValorMetricaPtBr(kpiTerciario.valorAtual, kpiTerciario.unidade);
      resumoExecutivo += ` e "${kpiTerciario.label}" em ${v3}`;
    }
    resumoExecutivo += ".";
  } else {
    resumoExecutivo += "Não foram localizados lançamentos consolidados para os filtros informados neste período.";
  }

  // Análise de variações mês a mês e média trimestral
  const frasesVariacao: string[] = [];
  if (compLabel) {
    for (const kpi of snapshot.kpis.slice(0, 5)) {
      if (kpi.deltaRelativo === null) continue;
      const valAtual = formatarValorMetricaPtBr(kpi.valorAtual, kpi.unidade);
      const valAnt = formatarValorMetricaPtBr(kpi.valorAnterior, kpi.unidade);
      const mediaTxt =
        kpi.media3Meses !== null
          ? `, ante média trimestral de ${formatarValorMetricaPtBr(kpi.media3Meses, kpi.unidade)}`
          : "";
      frasesVariacao.push(
        `${kpi.label}: ${valAtual} vs ${valAnt} em ${compLabel} (${formatarDeltaKpiPtBr(kpi)}${mediaTxt})`,
      );
    }
  }
  const analiseVariacoesMes =
    frasesVariacao.length > 0
      ? `Comparativo ${refLabel} x ${compLabel}: ${frasesVariacao.join("; ")}.`
      : `Competência ${refLabel} analisada como linha de base inicial (sem histórico anterior imediato para cálculo de variação mensal).`;

  const destaquesPositivos: string[] = [];
  const pontosAtencao: string[] = [];

  for (const kpi of snapshot.kpis) {
    const valFmt = formatarValorMetricaPtBr(kpi.valorAtual, kpi.unidade);
    const deltaFmt = formatarDeltaKpiPtBr(kpi);
    if (kpi.avaliacao === "positivo") {
      destaquesPositivos.push(
        `${kpi.label} evoluiu favoravelmente para ${valFmt} (${deltaFmt} em relação ao período anterior).`,
      );
    } else if (kpi.avaliacao === "atencao") {
      pontosAtencao.push(
        `${kpi.label} exige acompanhamento em ${valFmt} (${deltaFmt} em relação ao período anterior).`,
      );
    }
  }

  // Complementa destaques e atenção com os drivers de maior impacto
  const sentidoGeralMenorMelhor = snapshot.tipo === "glosas_bi";
  if (sentidoGeralMenorMelhor) {
    for (const queda of snapshot.maioresQuedas.slice(0, 2)) {
      destaquesPositivos.push(
        `Redução em ${queda.dimensao} "${queda.nome}": ${formatarValorMetricaPtBr(Math.abs(queda.deltaAbsoluto || 0), "BRL")} a menos no mês.`,
      );
    }
    for (const alta of snapshot.maioresAltas.slice(0, 3)) {
      pontosAtencao.push(
        `Aumento de glosa em ${alta.dimensao} "${alta.nome}": +${formatarValorMetricaPtBr(alta.deltaAbsoluto || 0, "BRL")} (${alta.participacaoAtualPct.toFixed(1)}% do total atual).`,
      );
    }
  } else {
    for (const alta of snapshot.maioresAltas.slice(0, 2)) {
      destaquesPositivos.push(
        `Expansão em ${alta.dimensao} "${alta.nome}": +${formatarValorMetricaPtBr(alta.deltaAbsoluto || 0, "BRL")} no período (${alta.participacaoAtualPct.toFixed(1)}% de participação).`,
      );
    }
    for (const queda of snapshot.maioresQuedas.slice(0, 2)) {
      pontosAtencao.push(
        `Retração em ${queda.dimensao} "${queda.nome}": ${formatarValorMetricaPtBr(queda.deltaAbsoluto || 0, "BRL")} frente à competência anterior.`,
      );
    }
  }

  if (destaquesPositivos.length === 0 && snapshot.rankingPrincipal.length > 0) {
    const lider = snapshot.rankingPrincipal[0];
    destaquesPositivos.push(
      `Principal representatividade no período: ${lider.dimensao} "${lider.nome}" com ${formatarValorMetricaPtBr(lider.valorAtual, "BRL")} (${lider.participacaoAtualPct.toFixed(1)}% do total).`,
    );
  }
  if (destaquesPositivos.length === 0) {
    destaquesPositivos.push(
      `Indicadores estruturados para ${refLabel} prontos para acompanhamento gerencial contínuo.`,
    );
  }

  if (pontosAtencao.length === 0 && snapshot.rankingSecundario.length > 0) {
    const sec = snapshot.rankingSecundario[0];
    pontosAtencao.push(
      `Monitorar concentração em ${sec.dimensao} "${sec.nome}" (${formatarValorMetricaPtBr(sec.valorAtual, "BRL")} — ${sec.participacaoAtualPct.toFixed(1)}% de participação).`,
    );
  }
  if (pontosAtencao.length === 0) {
    pontosAtencao.push(
      "Sem desvios negativos relevantes na comparação mensal; manter rotina de conciliação preventiva.",
    );
  }

  // Drivers explicados
  const candidatosDrivers: DriverVariacaoItem[] = [
    ...snapshot.maioresAltas.slice(0, 2),
    ...snapshot.maioresQuedas.slice(0, 2),
    ...snapshot.rankingPrincipal.slice(0, 3),
    ...snapshot.rankingSecundario.slice(0, 2),
  ];
  const vistos = new Set<string>();
  const driversExplicados: DriverExplicadoIA[] = [];
  for (const d of candidatosDrivers) {
    const idUnico = `${d.dimensao}:${d.chave}`;
    if (vistos.has(idUnico)) continue;
    vistos.add(idUnico);

    const valAtualFmt = formatarValorMetricaPtBr(d.valorAtual, "BRL");
    let impactoResumo = `Atual: ${valAtualFmt} (${d.participacaoAtualPct.toFixed(1)}% do total)`;
    if (d.deltaAbsoluto !== null) {
      const sinal = d.deltaAbsoluto > 0 ? "+" : "";
      impactoResumo += ` | Variação: ${sinal}${formatarValorMetricaPtBr(d.deltaAbsoluto, "BRL")}`;
    }
    if (d.taxaSecundariaPct !== null && d.taxaSecundariaPct !== undefined) {
      impactoResumo += ` | Taxa associada: ${d.taxaSecundariaPct.toFixed(2)}%`;
    }

    const { orientacao } = sugerirCausaOuAcaoDriver(snapshot.tipo, d);
    driversExplicados.push({
      dimensao: d.dimensao,
      item: d.nome,
      impactoResumo,
      causaOuAcaoSugerida: d.observacao ? `${d.observacao}. ${orientacao}` : orientacao,
    });
    if (driversExplicados.length >= 5) break;
  }

  // Plano de Ação Executivo Priorizado
  const planoAcao: AcaoPlanoExecutivo[] = [];
  const kpisAtencao = snapshot.kpis.filter((k) => k.avaliacao === "atencao");

  if (kpisAtencao.length > 0) {
    for (const k of kpisAtencao.slice(0, 2)) {
      const impactoBrl =
        k.unidade === "BRL"
          ? Math.round(Math.abs(k.deltaAbsoluto ?? k.valorAtual) * 100) / 100
          : null;
      planoAcao.push({
        prioridade: "ALTA",
        area:
          snapshot.tipo === "glosas_bi"
            ? "Auditoria & Recursos de Glosa"
            : snapshot.tipo === "atendimentos_bi"
              ? "Faturamento & Giro de Contas"
              : "Gestão do Ciclo da Receita",
        acao: `Atuar sobre a variação de "${k.label}" (${formatarValorMetricaPtBr(k.valorAtual, k.unidade)}; ${formatarDeltaKpiPtBr(k)}) revisando os principais ofensores da competência ${refLabel}.`,
        impactoEstimadoBrl: impactoBrl,
      });
    }
  }

  const principalDriverAcao =
    (sentidoGeralMenorMelhor ? snapshot.maioresAltas[0] : snapshot.maioresQuedas[0]) ||
    snapshot.rankingSecundario[0] ||
    snapshot.rankingPrincipal[0];

  if (principalDriverAcao) {
    const { area, orientacao } = sugerirCausaOuAcaoDriver(snapshot.tipo, principalDriverAcao);
    planoAcao.push({
      prioridade: planoAcao.length === 0 ? "ALTA" : "MEDIA",
      area,
      acao: `Foco em ${principalDriverAcao.dimensao} "${principalDriverAcao.nome}": ${orientacao}`,
      impactoEstimadoBrl:
        principalDriverAcao.valorAtual > 0
          ? Math.round(principalDriverAcao.valorAtual * 100) / 100
          : null,
    });
  }

  planoAcao.push({
    prioridade: "MONITORAR",
    area: "Governança Executiva & Fechamento",
    acao: `Validar conciliação final da competência ${refLabel} junto às operadoras e acompanhar evolução semanal no Portal Safatle.`,
    impactoEstimadoBrl: null,
  });

  return {
    resumoExecutivo,
    analiseVariacoesMes,
    destaquesPositivos: destaquesPositivos.slice(0, 4),
    pontosAtencao: pontosAtencao.slice(0, 4),
    driversExplicados,
    planoAcao: planoAcao.slice(0, 4),
    geradoPorIA: false,
  };
}

async function gerarFeedbackComIAOuFallback(
  snapshot: SnapshotVariacaoRelatorio,
): Promise<FeedbackExecutivoIA> {
  const fallback = gerarFeedbackDeterministico(snapshot);
  if (!ENV.forgeApiKey || snapshot.kpis.length === 0) {
    return fallback;
  }

  try {
    const payloadContextual = {
      hospital: snapshot.estabelecimentoNome,
      relatorio: snapshot.titulo,
      fonte: snapshot.fonteDadosLabel,
      competenciaReferencia: formatarCompetenciaPtBr(snapshot.competenciaReferencia),
      competenciaComparacao: snapshot.competenciaComparacao
        ? formatarCompetenciaPtBr(snapshot.competenciaComparacao)
        : null,
      kpis: snapshot.kpis.map((k) => ({
        indicador: k.label,
        valorAtualFormatado: formatarValorMetricaPtBr(k.valorAtual, k.unidade),
        valorAnteriorFormatado:
          k.valorAnterior !== null ? formatarValorMetricaPtBr(k.valorAnterior, k.unidade) : null,
        media3MesesFormatada:
          k.media3Meses !== null ? formatarValorMetricaPtBr(k.media3Meses, k.unidade) : null,
        variacaoFormatada: formatarDeltaKpiPtBr(k),
        avaliacaoNegocio: k.avaliacao,
      })),
      maioresAltas: snapshot.maioresAltas.slice(0, 4).map((d) => ({
        dimensao: d.dimensao,
        nome: d.nome,
        atual: formatarValorMetricaPtBr(d.valorAtual, "BRL"),
        delta: formatarValorMetricaPtBr(d.deltaAbsoluto, "BRL"),
        participacaoPct: d.participacaoAtualPct,
      })),
      maioresQuedas: snapshot.maioresQuedas.slice(0, 4).map((d) => ({
        dimensao: d.dimensao,
        nome: d.nome,
        atual: formatarValorMetricaPtBr(d.valorAtual, "BRL"),
        delta: formatarValorMetricaPtBr(d.deltaAbsoluto, "BRL"),
        participacaoPct: d.participacaoAtualPct,
      })),
      rankingPrincipal: snapshot.rankingPrincipal.slice(0, 5).map((d) => ({
        dimensao: d.dimensao,
        nome: d.nome,
        atual: formatarValorMetricaPtBr(d.valorAtual, "BRL"),
        participacaoPct: d.participacaoAtualPct,
        taxaAssociadaPct: d.taxaSecundariaPct,
      })),
      rankingSecundario: snapshot.rankingSecundario.slice(0, 5).map((d) => ({
        dimensao: d.dimensao,
        nome: d.nome,
        atual: formatarValorMetricaPtBr(d.valorAtual, "BRL"),
        participacaoPct: d.participacaoAtualPct,
      })),
      capitulosBook: (snapshot.capitulosConsolidados || []).map((c) => ({
        titulo: c.titulo,
        sintese: c.sinteseDeterministica,
      })),
    };

    const llmResult = await invokeLLM({
      messages: [
        {
          role: "system",
          content:
            "Você é um Diretor Executivo de Ciclo da Receita e Auditoria Hospitalar no Brasil (Portal Safatle). " +
            "Sua missão é redigir um diagnóstico executivo objetivo, elegante e acionável em português (pt-BR) para a diretoria do hospital. " +
            "REGRA ABSOLUTA DE INTEGRIDADE NUMÉRICA: NUNCA invente, estime ou recalcule números. Cite EXCLUSIVAMENTE os valores exatos fornecidos no JSON. " +
            "Para 'impactoEstimadoBrl' no plano de ação, use apenas valores numéricos reais presentes nos KPIs/drivers ou null quando qualitativo.",
        },
        {
          role: "user",
          content: `Gere o feedback executivo estruturado para os seguintes indicadores auditados:\n${JSON.stringify(payloadContextual, null, 2)}`,
        },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "feedback_executivo_relatorio",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: [
              "resumoExecutivo",
              "analiseVariacoesMes",
              "destaquesPositivos",
              "pontosAtencao",
              "driversExplicados",
              "planoAcao",
            ],
            properties: {
              resumoExecutivo: { type: "string" },
              analiseVariacoesMes: { type: "string" },
              destaquesPositivos: {
                type: "array",
                items: { type: "string" },
              },
              pontosAtencao: {
                type: "array",
                items: { type: "string" },
              },
              driversExplicados: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["dimensao", "item", "impactoResumo", "causaOuAcaoSugerida"],
                  properties: {
                    dimensao: { type: "string" },
                    item: { type: "string" },
                    impactoResumo: { type: "string" },
                    causaOuAcaoSugerida: { type: "string" },
                  },
                },
              },
              planoAcao: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["prioridade", "area", "acao", "impactoEstimadoBrl"],
                  properties: {
                    prioridade: {
                      type: "string",
                      enum: ["ALTA", "MEDIA", "MONITORAR"],
                    },
                    area: { type: "string" },
                    acao: { type: "string" },
                    impactoEstimadoBrl: {
                      type: ["number", "null"],
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const rawContent = llmResult.choices?.[0]?.message?.content;
    const textContent =
      typeof rawContent === "string"
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((p) => (p.type === "text" ? p.text : "")).join("")
          : "";

    if (!textContent) return fallback;

    const parsedObj = JSON.parse(textContent);
    const validado = feedbackExecutivoIASchema.safeParse({
      ...parsedObj,
      geradoPorIA: true,
    });
    if (!validado.success) {
      return fallback;
    }
    return validado.data;
  } catch (err) {
    console.warn(
      "[RelatoriosInteligentes] Fallback determinístico acionado na síntese executiva:",
      (err as Error)?.message || err,
    );
    return fallback;
  }
}

async function despacharColetaSnapshotUnitario(
  params: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  switch (params.tipoRelatorio) {
    case "painel_executivo":
      return coletarSnapshotPainelExecutivo(params);
    case "faturado_recebido":
      return coletarSnapshotFaturadoRecebido(params);
    case "glosas_bi":
      return coletarSnapshotGlosasBi(params);
    case "comparativo_mes_a_mes":
      return coletarSnapshotComparativoMesAMes(params);
    case "visita_hospitalar":
      return coletarSnapshotVisitaHospitalar(params);
    case "ox_uti":
      return coletarSnapshotOxUti(params);
    case "laboratorio":
      return coletarSnapshotLaboratorio(params);
    case "ultrassom":
      return coletarSnapshotUltrassom(params);
    case "fisioterapia":
      return coletarSnapshotFisioterapia(params);
    case "atendimentos_bi":
      return coletarSnapshotAtendimentosBi(params);
    case "custos_bi":
      return coletarSnapshotCustosBi(params);
    default:
      throw new Error(`Tipo de relatório unitário inválido: ${params.tipoRelatorio}`);
  }
}

async function coletarSnapshotBookFechamentoMensal(
  input: ParametrosGeracaoRelatorio,
  user: IdentidadeUsuarioRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.book_fechamento_mensal;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const modulosPermitidos = await listarModulosPermitidosNoEstabelecimento(
    user,
    input.estabelecimentoId,
  );

  // Determina a competência âncora a partir do relatório principal autorizado (Financeiro ou Glosas)
  let ancoraSnapshot: SnapshotVariacaoRelatorio | null = null;
  if (modulosPermitidos.has("relFaturadoRecebido")) {
    ancoraSnapshot = await coletarSnapshotPainelExecutivo({
      ...input,
      tipoRelatorio: "painel_executivo",
    });
  } else if (modulosPermitidos.has("relatoriosGlosasBi")) {
    ancoraSnapshot = await coletarSnapshotGlosasBi({
      ...input,
      tipoRelatorio: "glosas_bi",
    });
  }

  const competenciaReferencia =
    ancoraSnapshot?.competenciaReferencia ||
    normalizarCompetenciaRelatorio(input.competenciaReferencia) ||
    `${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, "0")}`;

  const competenciaComparacao =
    ancoraSnapshot?.competenciaComparacao ??
    normalizarCompetenciaRelatorio(input.competenciaComparacao);

  const parametrosAlinhados: Omit<ParametrosGeracaoRelatorio, "tipoRelatorio"> = {
    ...input,
    competenciaReferencia,
    competenciaComparacao: competenciaComparacao || undefined,
  };

  // Lista estritamente os capítulos cujos módulos o usuário possui permissão
  const tiposSubCapitulos: Array<{
    tipo: Exclude<TipoRelatorioInteligente, "book_fechamento_mensal">;
    obrigatorioNoBook: boolean;
  }> = [];

  if (modulosPermitidos.has("relFaturadoRecebido")) {
    tiposSubCapitulos.push({ tipo: "faturado_recebido", obrigatorioNoBook: true });
  }
  if (modulosPermitidos.has("relatoriosGlosasBi")) {
    tiposSubCapitulos.push({ tipo: "glosas_bi", obrigatorioNoBook: true });
  }
  if (
    modulosPermitidos.has("relVisitaHospitalar") ||
    modulosPermitidos.has("relVisitasFaturadasXml")
  ) {
    tiposSubCapitulos.push({ tipo: "visita_hospitalar", obrigatorioNoBook: false });
  }
  if (
    modulosPermitidos.has("relOxUti") ||
    modulosPermitidos.has("relOxUtiFaturado") ||
    modulosPermitidos.has("relResumoPacienteOxUti")
  ) {
    tiposSubCapitulos.push({ tipo: "ox_uti", obrigatorioNoBook: false });
  }
  if (modulosPermitidos.has("relLaboratorio")) {
    tiposSubCapitulos.push({ tipo: "laboratorio", obrigatorioNoBook: false });
  }
  if (modulosPermitidos.has("relUltrassom")) {
    tiposSubCapitulos.push({ tipo: "ultrassom", obrigatorioNoBook: false });
  }
  if (modulosPermitidos.has("relFisioterapia")) {
    tiposSubCapitulos.push({ tipo: "fisioterapia", obrigatorioNoBook: false });
  }
  if (modulosPermitidos.has("relAtendimentos")) {
    tiposSubCapitulos.push({ tipo: "atendimentos_bi", obrigatorioNoBook: false });
  }
  if (modulosPermitidos.has("relCustos")) {
    tiposSubCapitulos.push({ tipo: "custos_bi", obrigatorioNoBook: false });
  }

  const resultados = await Promise.allSettled(
    tiposSubCapitulos.map(async (item) => ({
      ...item,
      snapshot: await despacharColetaSnapshotUnitario({
        ...parametrosAlinhados,
        tipoRelatorio: item.tipo,
      }),
    })),
  );

  const capitulosConsolidados: CapituloBookConsolidado[] = [];
  const snapshotsAtivos: SnapshotVariacaoRelatorio[] = [];

  for (const res of resultados) {
    if (res.status !== "fulfilled") continue;
    const { tipo, obrigatorioNoBook, snapshot: sub } = res.value;
    const temMovimento = sub.kpis.some(
      (k) => Math.abs(k.valorAtual) > 0.001 || Math.abs(k.valorAnterior || 0) > 0.001,
    );
    if (!obrigatorioNoBook && !temMovimento) continue;

    snapshotsAtivos.push(sub);
    capitulosConsolidados.push({
      tipo,
      titulo: CATALOGO_RELATORIOS_INTELIGENTES[tipo].tituloCurto,
      kpisPrincipais: sub.kpis.slice(0, 4),
      topDrivers: sub.rankingPrincipal.slice(0, 3),
      sinteseDeterministica: resumirCapituloDeterministico(
        CATALOGO_RELATORIOS_INTELIGENTES[tipo].tituloCurto,
        sub.kpis,
        sub.competenciaReferencia,
        sub.competenciaComparacao,
      ),
    });
  }

  // Consolida KPIs executivos no topo sem duplicar chaves
  const kpisTopo: KpiComparativoItem[] = [];
  const chavesKpi = new Set<string>();
  const fontesKpi = ancoraSnapshot ? [ancoraSnapshot, ...snapshotsAtivos] : snapshotsAtivos;
  for (const s of fontesKpi) {
    for (const k of s.kpis) {
      if (chavesKpi.has(k.chave)) continue;
      chavesKpi.add(k.chave);
      kpisTopo.push(k);
      if (kpisTopo.length >= 8) break;
    }
    if (kpisTopo.length >= 8) break;
  }

  const baseDrivers = ancoraSnapshot || snapshotsAtivos[0];
  const competenciasDisponiveis = [
    ...new Set(
      fontesKpi.flatMap((s) => s.competenciasDisponiveis),
    ),
  ].sort((a, b) => b.localeCompare(a));

  return {
    tipo: "book_fechamento_mensal",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel:
      ancoraSnapshot?.fonteDadosLabel ||
      `Consolidação Multissetorial (${capitulosConsolidados.length} capítulos autorizados)`,
    competenciaReferencia,
    competenciaComparacao: competenciaComparacao || null,
    competenciasDisponiveis,
    geradoEmIso: new Date().toISOString(),
    kpis: kpisTopo,
    maioresAltas: baseDrivers?.maioresAltas || [],
    maioresQuedas: baseDrivers?.maioresQuedas || [],
    rankingPrincipal: baseDrivers?.rankingPrincipal || [],
    rankingSecundario: baseDrivers?.rankingSecundario || [],
    serieHistorica: baseDrivers?.serieHistorica || [],
    capitulosConsolidados,
    notasMetodologicas: [
      `Book Executivo gerado consolidando ${capitulosConsolidados.length} linha(s) de relatório habilitadas para o perfil do usuário.`,
      ...(ancoraSnapshot?.notasMetodologicas || []),
    ],
  };
}

function calcularHashParametros(
  params: ParametrosGeracaoRelatorio,
  escopoModulosKey: string,
): string {
  const canonico = JSON.stringify({
    versao: "pr216-corretiva-v1",
    e: params.estabelecimentoId,
    t: params.tipoRelatorio,
    r: normalizarCompetenciaRelatorio(params.competenciaReferencia) || "AUTO_LATEST",
    c: normalizarCompetenciaRelatorio(params.competenciaComparacao) || "AUTO_PREV",
    f: params.modoFonte,
    p: params.criterioPeriodo,
    v: (params.convenioFiltro || "").trim().toUpperCase(),
    m: escopoModulosKey,
  });
  return crypto.createHash("sha256").update(canonico).digest("hex");
}

function bookCompativel(snapshot: SnapshotVariacaoRelatorio, estabelecimentoId: number, modulos: Set<string>): boolean {
  const auth = snapshot?.autorizacaoBook;
  return snapshot?.tipo === "book_fechamento_mensal" && snapshot.estabelecimentoId === estabelecimentoId &&
    auth?.versao === 1 && auth.estabelecimentoId === estabelecimentoId && Array.isArray(auth.modulos) &&
    JSON.stringify(auth.modulos) === JSON.stringify([...modulos].sort());
}

export async function validarAutorizacaoSnapshotAtual(snapshot: SnapshotVariacaoRelatorio, user: IdentidadeUsuarioRelatorio): Promise<void> {
  await exigirPermissaoRelatorioInteligente(user, snapshot.estabelecimentoId, snapshot.tipo);
  if (snapshot.tipo === "book_fechamento_mensal" && !bookCompativel(snapshot, snapshot.estabelecimentoId, await listarModulosPermitidosNoEstabelecimento(user, snapshot.estabelecimentoId))) throw new Error("Escopo completo do Book alterado/revogado. Gere novamente.");
}

/**
 * Ponto de entrada centralizado para geração de qualquer relatório inteligente
 * (Portal 1-Clique, E-mail ou Agendamento Automático).
 */
export async function gerarRelatorioInteligente(
  rawParams: ParametrosGeracaoRelatorio,
  opcoes: {
    user: IdentidadeUsuarioRelatorio;
    canalOrigem?: CanalOrigemRelatorio;
  },
): Promise<RelatorioInteligenteCompleto> {
  const params = parametrosGeracaoRelatorioSchema.parse(rawParams);
  if (params.idHistorico !== undefined) {
    const historico = await obterRelatorioHistoricoPorId({ user: opcoes.user, estabelecimentoId: params.estabelecimentoId, historicoId: params.idHistorico });
    const origem = historico?.snapshot.parametrosOrigem;
    if (!historico || !origem || historico.snapshot.tipo !== params.tipoRelatorio ||
      origem.modoFonte !== params.modoFonte || origem.criterioPeriodo !== params.criterioPeriodo ||
      (origem.convenioFiltro || "").trim() !== (params.convenioFiltro || "").trim() ||
      normalizarCompetenciaRelatorio(params.competenciaReferencia) !== historico.snapshot.competenciaReferencia ||
      (normalizarCompetenciaRelatorio(params.competenciaComparacao) || null) !== historico.snapshot.competenciaComparacao) throw new Error("Snapshot histórico não corresponde ao contexto atual. Gere novamente.");
    return historico;
  }
  await exigirPermissaoRelatorioInteligente(
    opcoes.user,
    params.estabelecimentoId,
    params.tipoRelatorio,
  );

  // Para o Book Consolidado, inclui os módulos permitidos do usuário no hash do cache
  // impedindo que um perfil restrito receba capítulos cacheados de um administrador.
  let escopoModulosKey = "UNIT";
  if (params.tipoRelatorio === "book_fechamento_mensal") {
    const mods = await listarModulosPermitidosNoEstabelecimento(
      opcoes.user,
      params.estabelecimentoId,
    );
    escopoModulosKey = [...mods].sort().join(",");
  }

  const parametrosHash = calcularHashParametros(params, escopoModulosKey);
  const db = await getDb();

  if (!params.forcarRegeracao && db) {
    try {
      const limiteCache = new Date(Date.now() - 30 * 60 * 1000); // 30 min TTL
      const [cached] = await db
        .select()
        .from(relatoriosInteligentesGerados)
        .where(
          and(
            eq(relatoriosInteligentesGerados.estabelecimentoId, params.estabelecimentoId),
            eq(relatoriosInteligentesGerados.parametrosHash, parametrosHash),
            gte(relatoriosInteligentesGerados.createdAt, limiteCache),
          ),
        )
        .orderBy(desc(relatoriosInteligentesGerados.id))
        .limit(1);

      if (cached) {
        const snapObj =
          typeof cached.snapshotJson === "string"
            ? (JSON.parse(cached.snapshotJson) as SnapshotVariacaoRelatorio)
            : (cached.snapshotJson as SnapshotVariacaoRelatorio);
        const fbRaw =
          typeof cached.feedbackJson === "string"
            ? JSON.parse(cached.feedbackJson)
            : cached.feedbackJson;
        const fbValid = feedbackExecutivoIASchema.safeParse(fbRaw);
        if (snapObj && snapObj.estabelecimentoId === params.estabelecimentoId && snapObj.tipo === params.tipoRelatorio && fbValid.success &&
          (params.tipoRelatorio !== "book_fechamento_mensal" || bookCompativel(snapObj, params.estabelecimentoId, await listarModulosPermitidosNoEstabelecimento(opcoes.user, params.estabelecimentoId)))) {
          return {
            idHistorico: cached.id,
            snapshot: snapObj,
            feedback: fbValid.data,
          };
        }
      }
    } catch (err) {
      if (!isMissingRelatoriosInteligentesTableError(err)) {
        console.warn("[RelatoriosInteligentes] Falha ao consultar cache:", err);
      }
    }
  }

  const snapshot =
    params.tipoRelatorio === "book_fechamento_mensal"
      ? await coletarSnapshotBookFechamentoMensal(params, opcoes.user)
      : await despacharColetaSnapshotUnitario(params);

  if (params.tipoRelatorio === "book_fechamento_mensal") {
    const atuais = await listarModulosPermitidosNoEstabelecimento(opcoes.user, params.estabelecimentoId);
    if ([...atuais].sort().join(",") !== escopoModulosKey) throw new Error("Permissões alteradas durante a geração do Book. Gere novamente.");
    snapshot.autorizacaoBook = { versao: 1, estabelecimentoId: params.estabelecimentoId, modulos: [...atuais].sort() };
  }
  snapshot.parametrosOrigem = { modoFonte: params.modoFonte, criterioPeriodo: params.criterioPeriodo, convenioFiltro: params.convenioFiltro };
  const feedback = await gerarFeedbackComIAOuFallback(snapshot);
  await exigirPermissaoRelatorioInteligente(opcoes.user, params.estabelecimentoId, params.tipoRelatorio);
  if (params.tipoRelatorio === "book_fechamento_mensal" && !bookCompativel(snapshot, params.estabelecimentoId, await listarModulosPermitidosNoEstabelecimento(opcoes.user, params.estabelecimentoId))) throw new Error("Permissões do Book revogadas durante a síntese.");

  let idHistorico: number | undefined;
  if (db) {
    try {
      const [insertRes] = await db.insert(relatoriosInteligentesGerados).values({
        estabelecimentoId: params.estabelecimentoId,
        tipoRelatorio: params.tipoRelatorio,
        competenciaReferencia: snapshot.competenciaReferencia,
        competenciaComparacao: snapshot.competenciaComparacao,
        parametrosHash,
        snapshotJson: snapshot,
        feedbackJson: feedback,
        geradoPorIa: feedback.geradoPorIA ? 1 : 0,
        geradoPorUserId: opcoes.user.id,
        canalOrigem: opcoes.canalOrigem || "portal",
      });
      if (insertRes && typeof insertRes.insertId === "number" && insertRes.insertId > 0) {
        idHistorico = insertRes.insertId;
      }
    } catch (err) {
      if (!isMissingRelatoriosInteligentesTableError(err)) {
        console.warn("[RelatoriosInteligentes] Falha ao gravar histórico:", err);
      }
    }
  }

  return {
    idHistorico,
    snapshot,
    feedback,
  };
}

export async function listarHistoricoRelatoriosInteligentes(params: {
  user: IdentidadeUsuarioRelatorio;
  estabelecimentoId: number;
  tipoRelatorio?: TipoRelatorioInteligente;
  limite?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  const modulosPermitidos = await listarModulosPermitidosNoEstabelecimento(
    params.user,
    params.estabelecimentoId,
  );
  if (modulosPermitidos.size === 0) return [];

  try {
    const condicoes = [
      eq(relatoriosInteligentesGerados.estabelecimentoId, params.estabelecimentoId),
    ];
    if (params.tipoRelatorio) {
      condicoes.push(eq(relatoriosInteligentesGerados.tipoRelatorio, params.tipoRelatorio));
    }

    const rows = await db
      .select({
        snapshotJson: relatoriosInteligentesGerados.snapshotJson,
        id: relatoriosInteligentesGerados.id,
        tipoRelatorio: relatoriosInteligentesGerados.tipoRelatorio,
        competenciaReferencia: relatoriosInteligentesGerados.competenciaReferencia,
        competenciaComparacao: relatoriosInteligentesGerados.competenciaComparacao,
        geradoPorIa: relatoriosInteligentesGerados.geradoPorIa,
        canalOrigem: relatoriosInteligentesGerados.canalOrigem,
        createdAt: relatoriosInteligentesGerados.createdAt,
      })
      .from(relatoriosInteligentesGerados)
      .where(and(...condicoes))
      .orderBy(desc(relatoriosInteligentesGerados.id))
      .limit(Math.min(Math.max(params.limite || 20, 1), 50));

    const modulosAtuais = await listarModulosPermitidosNoEstabelecimento(params.user, params.estabelecimentoId);
    return rows.filter((r) => {
      if (r.tipoRelatorio === "book_fechamento_mensal") {
        const snapshot = typeof r.snapshotJson === "string" ? JSON.parse(r.snapshotJson) : r.snapshotJson;
        if (!bookCompativel(snapshot as SnapshotVariacaoRelatorio, params.estabelecimentoId, modulosAtuais)) return false;
      }
      const def =
        CATALOGO_RELATORIOS_INTELIGENTES[r.tipoRelatorio as TipoRelatorioInteligente];
      if (!def) return false;
      if (def.modoPermissao === "todas") {
        return def.permissoesAceitas.every((m) => modulosAtuais.has(m));
      }
      return def.permissoesAceitas.some((m) => modulosAtuais.has(m));
    }).map(({ snapshotJson: _snapshot, ...metadata }) => metadata);
  } catch (err) {
    if (isMissingRelatoriosInteligentesTableError(err)) return [];
    throw err;
  }
}

export async function obterRelatorioHistoricoPorId(params: {
  user: IdentidadeUsuarioRelatorio;
  estabelecimentoId: number;
  historicoId: number;
}): Promise<RelatorioInteligenteCompleto | null> {
  const db = await getDb();
  if (!db) return null;

  try {
    const [row] = await db
      .select()
      .from(relatoriosInteligentesGerados)
      .where(
        and(
          eq(relatoriosInteligentesGerados.id, params.historicoId),
          eq(relatoriosInteligentesGerados.estabelecimentoId, params.estabelecimentoId),
        ),
      )
      .limit(1);

    if (!row) return null;

    await exigirPermissaoRelatorioInteligente(
      params.user,
      params.estabelecimentoId,
      row.tipoRelatorio as TipoRelatorioInteligente,
    );

    const snapshot =
      typeof row.snapshotJson === "string"
        ? (JSON.parse(row.snapshotJson) as SnapshotVariacaoRelatorio)
        : (row.snapshotJson as SnapshotVariacaoRelatorio);
    if (snapshot.estabelecimentoId !== params.estabelecimentoId || snapshot.tipo !== row.tipoRelatorio) return null;
    if (row.tipoRelatorio === "book_fechamento_mensal" && !bookCompativel(snapshot, params.estabelecimentoId, await listarModulosPermitidosNoEstabelecimento(params.user, params.estabelecimentoId))) return null;
    const fbRaw =
      typeof row.feedbackJson === "string" ? JSON.parse(row.feedbackJson) : row.feedbackJson;
    const feedback = feedbackExecutivoIASchema.parse(fbRaw);

    return {
      idHistorico: row.id,
      snapshot,
      feedback,
    };
  } catch (err) {
    if (isMissingRelatoriosInteligentesTableError(err)) return null;
    throw err;
  }
}

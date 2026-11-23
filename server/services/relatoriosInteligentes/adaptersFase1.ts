import { recorteConvenioDemonstrativo } from "./recorteConvenio";
import type { RowDataPacket } from "mysql2/promise";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  calcularDriversVariacao,
  construirKpiComparativo,
  formatarCompetenciaPtBr,
  normalizarCompetenciaRelatorio,
  obterCompetenciaAnterior,
  type ParametrosGeracaoRelatorio,
  type SerieMensalPonto,
  type SnapshotVariacaoRelatorio,
} from "../../../shared/relatoriosInteligentes";
import { getRawPool } from "../../db";
import {
  buscarDadosPainelBiExecutivo,
  type BiModoFonte,
  type PainelBiExecutivoResponse,
} from "../../painelBiPersonalizadoService";

export function resolverCompetenciasAlvo(
  competenciasDesc: string[],
  solicitadaRef?: string | null,
  solicitadaComp?: string | null,
): {
  competenciaReferencia: string;
  competenciaComparacao: string | null;
  competenciasTrimestre: string[];
  notaComparacao: string | null;
} {
  const unicasDesc = [...new Set(competenciasDesc.map((c) => normalizarCompetenciaRelatorio(c)).filter(Boolean) as string[])]
    .sort((a, b) => b.localeCompare(a));

  const hoje = new Date();
  const padraoHoje = `${hoje.getFullYear()}/${String(hoje.getMonth() + 1).padStart(2, "0")}`;

  const normRef = normalizarCompetenciaRelatorio(solicitadaRef);
  const competenciaReferencia = normRef || unicasDesc[0] || padraoHoje;

  const normComp = normalizarCompetenciaRelatorio(solicitadaComp);
  let competenciaComparacao: string | null = null;
  let notaComparacao: string | null = null;

  if (normComp && normComp !== competenciaReferencia) {
    competenciaComparacao = normComp;
  } else {
    const m1 = obterCompetenciaAnterior(competenciaReferencia);
    if (m1 && unicasDesc.includes(m1)) {
      competenciaComparacao = m1;
    } else {
      const anteriorDisponivel = unicasDesc.find((c) => c < competenciaReferencia) || null;
      competenciaComparacao = anteriorDisponivel;
      if (anteriorDisponivel && m1 && anteriorDisponivel !== m1) {
        notaComparacao = `Sem movimentação em ${formatarCompetenciaPtBr(m1)}; comparação realizada contra a competência imediatamente anterior disponível (${formatarCompetenciaPtBr(anteriorDisponivel)}).`;
      }
    }
  }

  const competenciasTrimestre = unicasDesc
    .filter((c) => c < competenciaReferencia)
    .slice(0, 3);

  return {
    competenciaReferencia,
    competenciaComparacao,
    competenciasTrimestre,
    notaComparacao,
  };
}

export async function obterNomeEstabelecimentoSeguro(estabelecimentoId: number): Promise<string> {
  const pool = await getRawPool();
  if (!pool) return `Estabelecimento #${estabelecimentoId}`;
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT nome FROM estabelecimentos WHERE id = ? LIMIT 1",
    [estabelecimentoId],
  );
  return String(rows[0]?.nome || `Estabelecimento #${estabelecimentoId}`).trim();
}

async function carregarPainelResolvendoFonte(
  input: ParametrosGeracaoRelatorio,
): Promise<{ geral: PainelBiExecutivoResponse; modoEfetivo: BiModoFonte }> {
  const criterioPeriodoXml =
    input.criterioPeriodo === "FATURAMENTO" || input.criterioPeriodo === "PAGAMENTO"
      ? input.criterioPeriodo
      : undefined;
  const convenios = input.convenioFiltro ? [input.convenioFiltro] : undefined;

  if (input.modoFonte === "BANCO_CSV" || input.modoFonte === "WARLEINE") {
    const geral = await buscarDadosPainelBiExecutivo({
      estabelecimentoId: input.estabelecimentoId,
      modoFonte: "BANCO_CSV",
      subFonteBanco: input.modoFonte === "WARLEINE" ? "WARLEINE" : undefined,
      convenios,
    });
    return { geral, modoEfetivo: "BANCO_CSV" };
  }

  if (input.modoFonte === "XML") {
    const geral = await buscarDadosPainelBiExecutivo({
      estabelecimentoId: input.estabelecimentoId,
      modoFonte: "XML",
      criterioPeriodoXml,
      convenios,
    });
    return { geral, modoEfetivo: "XML" };
  }

  // Modo AUTO / OFICIAL: prioriza XML Oficial; se vazio na unidade, consulta Banco/CSV
  const xmlGeral = await buscarDadosPainelBiExecutivo({
    estabelecimentoId: input.estabelecimentoId,
    modoFonte: "XML",
    criterioPeriodoXml,
    convenios,
  });

  if (xmlGeral.porCompetencia.length > 0) {
    return { geral: xmlGeral, modoEfetivo: "XML" };
  }

  const bancoGeral = await buscarDadosPainelBiExecutivo({
    estabelecimentoId: input.estabelecimentoId,
    modoFonte: "BANCO_CSV",
    convenios,
  });

  if (bancoGeral.porCompetencia.length > 0) {
    return { geral: bancoGeral, modoEfetivo: "BANCO_CSV" };
  }

  return { geral: xmlGeral, modoEfetivo: "XML" };
}

function criarSnapshotSemConexao(
  input: ParametrosGeracaoRelatorio,
  estabelecimentoNome: string,
): SnapshotVariacaoRelatorio {
  const def = CATALOGO_RELATORIOS_INTELIGENTES[input.tipoRelatorio];
  const hoje = new Date();
  const compPadrao =
    normalizarCompetenciaRelatorio(input.competenciaReferencia) ||
    `${hoje.getFullYear()}/${String(hoje.getMonth() + 1).padStart(2, "0")}`;
  return {
    tipo: input.tipoRelatorio,
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel: "Base Oficial",
    competenciaReferencia: compPadrao,
    competenciaComparacao: null,
    competenciasDisponiveis: [],
    geradoEmIso: new Date().toISOString(),
    kpis: [],
    maioresAltas: [],
    maioresQuedas: [],
    rankingPrincipal: [],
    rankingSecundario: [],
    serieHistorica: [],
    notasMetodologicas: ["Conexão com banco de dados temporariamente indisponível."],
  };
}

/**
 * 1) Adaptador: Painel BI Executivo 360º (`painel_executivo`)
 */
export async function coletarSnapshotPainelExecutivo(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const pool = await getRawPool();
  if (!pool) {
    return criarSnapshotSemConexao(
      { ...input, tipoRelatorio: "painel_executivo" },
      `Estabelecimento #${input.estabelecimentoId}`,
    );
  }
  const def = CATALOGO_RELATORIOS_INTELIGENTES.painel_executivo;
  const { geral, modoEfetivo } = await carregarPainelResolvendoFonte(input);

  const competenciasDisp = geral.porCompetencia
    .map((c) => normalizarCompetenciaRelatorio(c.chave))
    .filter(Boolean) as string[];

  const {
    competenciaReferencia,
    competenciaComparacao,
    competenciasTrimestre,
    notaComparacao,
  } = resolverCompetenciasAlvo(
    competenciasDisp,
    input.competenciaReferencia,
    input.competenciaComparacao,
  );

  const criterioPeriodoXml =
    input.criterioPeriodo === "FATURAMENTO" || input.criterioPeriodo === "PAGAMENTO"
      ? input.criterioPeriodo
      : undefined;
  const convenios = input.convenioFiltro ? [input.convenioFiltro] : undefined;

  const [painelAtual, painelAnt] = await Promise.all([
    buscarDadosPainelBiExecutivo({
      estabelecimentoId: input.estabelecimentoId,
      modoFonte: modoEfetivo,
      competencias: [competenciaReferencia],
      criterioPeriodoXml,
      convenios,
    }),
    competenciaComparacao
      ? buscarDadosPainelBiExecutivo({
          estabelecimentoId: input.estabelecimentoId,
          modoFonte: modoEfetivo,
          competencias: [competenciaComparacao],
          criterioPeriodoXml,
          convenios,
        })
      : Promise.resolve(null),
  ]);

  const mapaComp = new Map(
    geral.porCompetencia.map((row) => [normalizarCompetenciaRelatorio(row.chave) || row.chave, row]),
  );
  const trimRows = competenciasTrimestre
    .map((c) => mapaComp.get(c))
    .filter(Boolean) as typeof geral.porCompetencia;

  const rAtu = painelAtual.resumo;
  const rAnt = painelAnt?.resumo ?? null;

  const kpis = [
    construirKpiComparativo({
      chave: "faturado",
      label: "Valor Faturado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.faturado,
      valorAnterior: rAnt?.faturado ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.faturado),
    }),
    construirKpiComparativo({
      chave: "recebido",
      label: "Valor Recebido",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.recebido,
      valorAnterior: rAnt?.recebido ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.recebido),
    }),
    construirKpiComparativo({
      chave: "pct_recebido",
      label: "Conversão Recebida (%)",
      unidade: "PERCENT",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.pctRecebido,
      valorAnterior: rAnt?.pctRecebido ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.pctRecebido),
    }),
    construirKpiComparativo({
      chave: "a_receber",
      label: "Saldo a Receber",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: rAtu.aReceber,
      valorAnterior: rAnt?.aReceber ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.aReceber),
    }),
    construirKpiComparativo({
      chave: "glosa",
      label: "Glosa no Período",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: rAtu.glosa,
      valorAnterior: rAnt?.glosa ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.glosa),
    }),
    construirKpiComparativo({
      chave: "pct_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: rAtu.pctGlosa,
      valorAnterior: rAnt?.pctGlosa ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.pctGlosa),
    }),
  ];

  const driversConvenio = calcularDriversVariacao({
    dimensao: "Convênio (Faturado)",
    atual: painelAtual.porConvenio.map((c) => ({
      chave: c.chave,
      nome: c.label,
      valor: c.faturado,
      taxaSecundariaPct: c.pctGlosa,
      observacao: `Recebido: R$ ${c.recebido.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
    })),
    anterior: painelAnt
      ? painelAnt.porConvenio.map((c) => ({
          chave: c.chave,
          nome: c.label,
          valor: c.faturado,
        }))
      : null,
  });

  const driversSetor = calcularDriversVariacao({
    dimensao: "Setor / Linha de Produção",
    atual: painelAtual.porSetor.map((s) => ({
      chave: s.chave,
      nome: s.label,
      valor: s.faturado,
      taxaSecundariaPct: s.pctGlosa,
    })),
    anterior: painelAnt
      ? painelAnt.porSetor.map((s) => ({
          chave: s.chave,
          nome: s.label,
          valor: s.faturado,
        }))
      : null,
  });

  const serieHistorica: SerieMensalPonto[] = [...geral.porCompetencia]
    .sort((a, b) => a.chave.localeCompare(b.chave))
    .slice(-12)
    .map((p) => ({
      competencia: normalizarCompetenciaRelatorio(p.chave) || p.chave,
      competenciaLabel: formatarCompetenciaPtBr(p.chave),
      metricaPrincipal: p.faturado,
      metricaSecundaria: p.recebido,
      taxaPct: p.pctGlosa,
    }));

  const fonteLabel =
    geral.fonteAtiva.subFonteResolvida === "WARLEINE"
      ? "Painel BI Executivo — Base Banco / Warleine"
      : geral.fonteAtiva.subFonteResolvida === "RECEBIMENTO_GERAL"
        ? "Painel BI Executivo — Recebimento Geral"
        : `Painel BI Executivo — XML Oficial (${geral.fonteAtiva.criterioPeriodoXml})`;

  const notas = [
    `Fonte ativa consolidada: ${fonteLabel}.`,
    ...(notaComparacao ? [notaComparacao] : []),
  ];

  return {
    tipo: "painel_executivo",
    titulo: geral.configCliente?.tituloRelatorio || def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome: geral.estabelecimento.nome,
    fonteDadosLabel: fonteLabel,
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversConvenio.maioresAltas,
    maioresQuedas: driversConvenio.maioresQuedas,
    rankingPrincipal: driversConvenio.rankingAtual,
    rankingSecundario: driversSetor.rankingAtual,
    serieHistorica,
    notasMetodologicas: notas,
  };
}

/**
 * 2) Adaptador: Faturado x Recebido / Ciclo da Receita (`faturado_recebido`)
 */
export async function coletarSnapshotFaturadoRecebido(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const pool = await getRawPool();
  if (!pool) {
    return criarSnapshotSemConexao(
      { ...input, tipoRelatorio: "faturado_recebido" },
      `Estabelecimento #${input.estabelecimentoId}`,
    );
  }
  const def = CATALOGO_RELATORIOS_INTELIGENTES.faturado_recebido;
  const { geral, modoEfetivo } = await carregarPainelResolvendoFonte(input);

  const competenciasDisp = geral.porCompetencia
    .map((c) => normalizarCompetenciaRelatorio(c.chave))
    .filter(Boolean) as string[];

  const {
    competenciaReferencia,
    competenciaComparacao,
    competenciasTrimestre,
    notaComparacao,
  } = resolverCompetenciasAlvo(
    competenciasDisp,
    input.competenciaReferencia,
    input.competenciaComparacao,
  );

  const criterioPeriodoXml =
    input.criterioPeriodo === "FATURAMENTO" || input.criterioPeriodo === "PAGAMENTO"
      ? input.criterioPeriodo
      : undefined;
  const convenios = input.convenioFiltro ? [input.convenioFiltro] : undefined;

  const [painelAtual, painelAnt] = await Promise.all([
    buscarDadosPainelBiExecutivo({
      estabelecimentoId: input.estabelecimentoId,
      modoFonte: modoEfetivo,
      competencias: [competenciaReferencia],
      criterioPeriodoXml,
      convenios,
    }),
    competenciaComparacao
      ? buscarDadosPainelBiExecutivo({
          estabelecimentoId: input.estabelecimentoId,
          modoFonte: modoEfetivo,
          competencias: [competenciaComparacao],
          criterioPeriodoXml,
          convenios,
        })
      : Promise.resolve(null),
  ]);

  const mapaComp = new Map(
    geral.porCompetencia.map((row) => [normalizarCompetenciaRelatorio(row.chave) || row.chave, row]),
  );
  const trimRows = competenciasTrimestre
    .map((c) => mapaComp.get(c))
    .filter(Boolean) as typeof geral.porCompetencia;

  const rAtu = painelAtual.resumo;
  const rAnt = painelAnt?.resumo ?? null;

  const kpis = [
    construirKpiComparativo({
      chave: "faturado",
      label: "Total Faturado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.faturado,
      valorAnterior: rAnt?.faturado ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.faturado),
    }),
    construirKpiComparativo({
      chave: "recebido",
      label: "Total Recebido (Caixa)",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.recebido,
      valorAnterior: rAnt?.recebido ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.recebido),
    }),
    construirKpiComparativo({
      chave: "pct_recebido",
      label: "Taxa de Conversão em Caixa",
      unidade: "PERCENT",
      sentidoPositivo: "maior_melhor",
      valorAtual: rAtu.pctRecebido,
      valorAnterior: rAnt?.pctRecebido ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.pctRecebido),
    }),
    construirKpiComparativo({
      chave: "a_receber",
      label: "Saldo em Aberto (A Receber)",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: rAtu.aReceber,
      valorAnterior: rAnt?.aReceber ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.aReceber),
    }),
    construirKpiComparativo({
      chave: "glosa",
      label: "Glosa Retida no Ciclo",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: rAtu.glosa,
      valorAnterior: rAnt?.glosa ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.glosa),
    }),
    construirKpiComparativo({
      chave: "qtd_contas",
      label: "Volume de Contas",
      unidade: "INTEIRO",
      sentidoPositivo: "informativo",
      valorAtual: rAtu.qtdContas,
      valorAnterior: rAnt?.qtdContas ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.qtdContas),
    }),
  ];

  // Drivers principais: variação de Recebimento por Convênio
  const driversRecebimento = calcularDriversVariacao({
    dimensao: "Convênio (Recebimento)",
    atual: painelAtual.porConvenio.map((c) => ({
      chave: c.chave,
      nome: c.label,
      valor: c.recebido,
      taxaSecundariaPct: c.pctRecebido,
      observacao: `Faturado: R$ ${c.faturado.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} | Em aberto: R$ ${c.aReceber.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
    })),
    anterior: painelAnt
      ? painelAnt.porConvenio.map((c) => ({
          chave: c.chave,
          nome: c.label,
          valor: c.recebido,
        }))
      : null,
  });

  // Ranking secundário: maiores saldos em aberto (A Receber) por convênio
  const driversSaldoAberto = calcularDriversVariacao({
    dimensao: "Convênio (Saldo em Aberto)",
    atual: painelAtual.porConvenio
      .filter((c) => c.aReceber > 0)
      .map((c) => ({
        chave: c.chave,
        nome: c.label,
        valor: c.aReceber,
        taxaSecundariaPct: c.pctRecebido,
        observacao: `Conversão: ${c.pctRecebido.toFixed(1)}%`,
      })),
    anterior: painelAnt
      ? painelAnt.porConvenio.map((c) => ({
          chave: c.chave,
          nome: c.label,
          valor: c.aReceber,
        }))
      : null,
  });

  const serieHistorica: SerieMensalPonto[] = [...geral.porCompetencia]
    .sort((a, b) => a.chave.localeCompare(b.chave))
    .slice(-12)
    .map((p) => ({
      competencia: normalizarCompetenciaRelatorio(p.chave) || p.chave,
      competenciaLabel: formatarCompetenciaPtBr(p.chave),
      metricaPrincipal: p.faturado,
      metricaSecundaria: p.recebido,
      taxaPct: p.pctRecebido,
    }));

  const fonteLabel =
    geral.fonteAtiva.subFonteResolvida === "WARLEINE"
      ? "Faturado x Recebido — Base Warleine"
      : `Faturado x Recebido Unificado (${geral.fonteAtiva.criterioPeriodoXml})`;

  return {
    tipo: "faturado_recebido",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome: geral.estabelecimento.nome,
    fonteDadosLabel: fonteLabel,
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversRecebimento.maioresAltas,
    maioresQuedas: driversRecebimento.maioresQuedas,
    rankingPrincipal: driversRecebimento.rankingAtual,
    rankingSecundario: driversSaldoAberto.rankingAtual,
    serieHistorica,
    notasMetodologicas: [
      `Consolidação unificada sem dupla contagem entre XML, planilha e ajustes (${fonteLabel}).`,
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 3) Adaptador: Diagnóstico e Feedback de Glosas (`glosas_bi`)
 */
export async function coletarSnapshotGlosasBi(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.glosas_bi;
  const pool = await getRawPool();
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  if (!pool) {
    return criarSnapshotSemConexao(
      { ...input, tipoRelatorio: "glosas_bi" },
      estabelecimentoNome,
    );
  }

  const usarWarleineExplicito =
    input.modoFonte === "WARLEINE" || input.modoFonte === "BANCO_CSV";

  if (pool && !usarWarleineExplicito) {
    const [mesesRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') AS comp,
         SUM(CAST(COALESCE(d.valor_pago, 0) + COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS processado,
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosado
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND COALESCE(d.data_referencia, d.data_pagamento) IS NOT NULL
       GROUP BY comp
       HAVING SUM(COALESCE(d.valor_pago, 0) + COALESCE(d.valor_glosa, 0)) > 0
       ORDER BY comp DESC
       LIMIT 24`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : [])],
    );

    if (mesesRows.length > 0) {
      const competenciasDisp = mesesRows.map((r) => String(r.comp));
      const {
        competenciaReferencia,
        competenciaComparacao,
        competenciasTrimestre,
        notaComparacao,
      } = resolverCompetenciasAlvo(
        competenciasDisp,
        input.competenciaReferencia,
        input.competenciaComparacao,
      );

      const aceiteCond = `(COALESCE(d.glosa_aceita, 0) = 1 OR COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar','auto_aceitar'))`;
      const recursoCond = `(COALESCE(d.classificacao_glosa, 'pendente') NOT IN ('aceitar','auto_aceitar') AND (COALESCE(d.recurso_status, 'sem_recurso') IN ('recurso_criado','recurso_enviado','recurso_deferido','recurso_indeferido') OR COALESCE(d.classificacao_glosa, 'pendente') IN ('recursar','auto_recursar')))`;
      const pendenteCond = `(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2)) > 0 AND NOT (${aceiteCond}) AND NOT (${recursoCond}))`;

      const consultarKpiMes = async (comp: string) => {
        const params: Array<string | number> = [input.estabelecimentoId, comp];
        let convSql = "";
        if (input.convenioFiltro) {
          convSql = recorteConvenioDemonstrativo(input.convenioFiltro);
          params.push(input.convenioFiltro);
        }
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT
             SUM(CAST(COALESCE(d.valor_pago, 0) + COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS processado,
             SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
             SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosado,
             SUM(CASE WHEN ${aceiteCond} THEN CAST(d.valor_glosa AS DECIMAL(14,2)) ELSE 0 END) AS aceita,
             SUM(CASE WHEN ${recursoCond} THEN CAST(d.valor_glosa AS DECIMAL(14,2)) ELSE 0 END) AS recursada,
             SUM(CASE WHEN ${pendenteCond} THEN CAST(d.valor_glosa AS DECIMAL(14,2)) ELSE 0 END) AS pendente,
             SUM(CASE WHEN COALESCE(d.valor_glosa, 0) > 0 THEN 1 ELSE 0 END) AS qtd_itens
           FROM demonstrativo d
           LEFT JOIN convenios c ON c.id = d.convenio_id
           WHERE d.estabelecimentoId = ?
             AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
             ${convSql}`,
          params,
        );
        const r = rows[0] || {};
        const processado = Number(r.processado || 0);
        const glosado = Number(r.glosado || 0);
        const taxa = processado > 0 ? Number(((glosado / processado) * 100).toFixed(2)) : 0;
        return {
          processado,
          pago: Number(r.pago || 0),
          glosado,
          taxa,
          aceita: Number(r.aceita || 0),
          recursada: Number(r.recursada || 0),
          pendente: Number(r.pendente || 0),
          qtdItens: Number(r.qtd_itens || 0),
        };
      };

      const consultarConveniosMes = async (comp: string) => {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT
             COALESCE(CAST(d.convenio_id AS CHAR), 'SEM_ID') AS chave,
             COALESCE(NULLIF(TRIM(c.nome), ''), CONCAT('Convênio ', COALESCE(d.convenio_id, 0))) AS nome,
             SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosado,
             SUM(CAST(COALESCE(d.valor_pago, 0) + COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS processado
           FROM demonstrativo d
           LEFT JOIN convenios c ON c.id = d.convenio_id
           WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
             AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
           GROUP BY d.convenio_id, c.nome
           HAVING SUM(COALESCE(d.valor_glosa, 0)) > 0
           ORDER BY glosado DESC
           LIMIT 20`,
          [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
        );
        return rows.map((r) => {
          const glosado = Number(r.glosado || 0);
          const proc = Number(r.processado || 0);
          return {
            chave: String(r.chave),
            nome: String(r.nome),
            valor: glosado,
            taxaSecundariaPct: proc > 0 ? Number(((glosado / proc) * 100).toFixed(2)) : 0,
          };
        });
      };

      const consultarMotivosMes = async (comp: string) => {
        // Deduplica motivosGlosa por prioridade do hospital antes do JOIN para impedir fanout
        const [rows] = await pool.query<RowDataPacket[]>(
          `WITH motivos_unicos AS (
             SELECT codigo, descricao, descricaoSimplificada,
                    ROW_NUMBER() OVER (
                      PARTITION BY TRIM(codigo)
                      ORDER BY CASE WHEN estabelecimentoId = ? THEN 0 ELSE 1 END, id ASC
                    ) AS rn
             FROM motivosGlosa
             WHERE ativo = 'sim' AND (estabelecimentoId = ? OR estabelecimentoId IS NULL)
           )
           SELECT
             COALESCE(NULLIF(TRIM(d.codigo_glosa), ''), 'S/MOTIVO') AS codigo,
             COALESCE(
               NULLIF(TRIM(mu.descricaoSimplificada), ''),
               NULLIF(TRIM(mu.descricao), ''),
               NULLIF(TRIM(d.erro_tiss), ''),
               'Sem motivo informado'
             ) AS motivo_nome,
             SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosado,
             COUNT(*) AS qtd
           FROM demonstrativo d
           LEFT JOIN motivos_unicos mu
             ON mu.rn = 1 AND TRIM(mu.codigo) = TRIM(COALESCE(d.codigo_glosa, ''))
           WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
             AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
             AND COALESCE(d.valor_glosa, 0) > 0
           GROUP BY codigo, motivo_nome
           ORDER BY glosado DESC
           LIMIT 15`,
          [input.estabelecimentoId,
            input.estabelecimentoId,
            input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []),
            comp],
        );
        return rows.map((r) => ({
          chave: String(r.codigo),
          nome: `${r.codigo} — ${r.motivo_nome}`,
          valor: Number(r.glosado || 0),
          observacao: `${Number(r.qtd || 0).toLocaleString("pt-BR")} itens`,
        }));
      };

      const [kpiAtual, kpiAnt, convAtual, convAnt, motAtual, motAnt] = await Promise.all([
        consultarKpiMes(competenciaReferencia),
        competenciaComparacao ? consultarKpiMes(competenciaComparacao) : Promise.resolve(null),
        consultarConveniosMes(competenciaReferencia),
        competenciaComparacao ? consultarConveniosMes(competenciaComparacao) : Promise.resolve(null),
        consultarMotivosMes(competenciaReferencia),
        competenciaComparacao ? consultarMotivosMes(competenciaComparacao) : Promise.resolve(null),
      ]);

      const mapaSerie = new Map(
        mesesRows.map((r) => {
          const proc = Number(r.processado || 0);
          const glosa = Number(r.glosado || 0);
          return [
            String(r.comp),
            {
              processado: proc,
              glosado: glosa,
              taxa: proc > 0 ? Number(((glosa / proc) * 100).toFixed(2)) : 0,
            },
          ];
        }),
      );
      const trimSeries = competenciasTrimestre
        .map((c) => mapaSerie.get(c))
        .filter(Boolean) as Array<{ processado: number; glosado: number; taxa: number }>;

      const kpis = [
        construirKpiComparativo({
          chave: "valor_glosado",
          label: "Valor Glosado",
          unidade: "BRL",
          sentidoPositivo: "menor_melhor",
          valorAtual: kpiAtual.glosado,
          valorAnterior: kpiAnt?.glosado ?? null,
          valoresTrimestreAnterior: trimSeries.map((s) => s.glosado),
        }),
        construirKpiComparativo({
          chave: "taxa_glosa",
          label: "Taxa de Glosa (%)",
          unidade: "PERCENT",
          sentidoPositivo: "menor_melhor",
          valorAtual: kpiAtual.taxa,
          valorAnterior: kpiAnt?.taxa ?? null,
          valoresTrimestreAnterior: trimSeries.map((s) => s.taxa),
        }),
        construirKpiComparativo({
          chave: "valor_processado",
          label: "Valor Processado",
          unidade: "BRL",
          sentidoPositivo: "maior_melhor",
          valorAtual: kpiAtual.processado,
          valorAnterior: kpiAnt?.processado ?? null,
          valoresTrimestreAnterior: trimSeries.map((s) => s.processado),
        }),
        construirKpiComparativo({
          chave: "glosa_recursada",
          label: "Glosa em Recurso / Defendida",
          unidade: "BRL",
          sentidoPositivo: "maior_melhor",
          valorAtual: kpiAtual.recursada,
          valorAnterior: kpiAnt?.recursada ?? null,
        }),
        construirKpiComparativo({
          chave: "glosa_aceita",
          label: "Glosa Aceita (Perda Real)",
          unidade: "BRL",
          sentidoPositivo: "menor_melhor",
          valorAtual: kpiAtual.aceita,
          valorAnterior: kpiAnt?.aceita ?? null,
        }),
        construirKpiComparativo({
          chave: "glosa_pendente",
          label: "Pendente de Análise",
          unidade: "BRL",
          sentidoPositivo: "menor_melhor",
          valorAtual: kpiAtual.pendente,
          valorAnterior: kpiAnt?.pendente ?? null,
        }),
      ];

      const driversConvenio = calcularDriversVariacao({
        dimensao: "Convênio (Glosa)",
        atual: convAtual,
        anterior: convAnt,
      });

      const driversMotivo = calcularDriversVariacao({
        dimensao: "Motivo TISS",
        atual: motAtual,
        anterior: motAnt,
      });

      const serieHistorica: SerieMensalPonto[] = [...mesesRows]
        .reverse()
        .slice(-12)
        .map((r) => {
          const proc = Number(r.processado || 0);
          const glosa = Number(r.glosado || 0);
          return {
            competencia: String(r.comp),
            competenciaLabel: formatarCompetenciaPtBr(String(r.comp)),
            metricaPrincipal: glosa,
            metricaSecundaria: proc,
            taxaPct: proc > 0 ? Number(((glosa / proc) * 100).toFixed(2)) : 0,
          };
        });

      return {
        tipo: "glosas_bi",
        titulo: def.titulo,
        subtitulo: def.subtitulo,
        estabelecimentoId: input.estabelecimentoId,
        estabelecimentoNome,
        fonteDadosLabel: "BI Oficial de Demonstrativos (Retornos TISS / Operadoras)",
        competenciaReferencia,
        competenciaComparacao,
        competenciasDisponiveis: competenciasDisp,
        geradoEmIso: new Date().toISOString(),
        kpis,
        maioresAltas: driversConvenio.maioresAltas,
        maioresQuedas: driversConvenio.maioresQuedas,
        rankingPrincipal: driversConvenio.rankingAtual,
        rankingSecundario: driversMotivo.rankingAtual,
        serieHistorica,
        notasMetodologicas: [
          "Classificação consolidada entre glosa aceita (perda definitiva), glosa defendida em recurso e saldo pendente de triagem.",
          ...(notaComparacao ? [notaComparacao] : []),
        ],
      };
    }
  }

  // Fallback / Fonte Warleine ou Banco CSV
  const geralBanco = await buscarDadosPainelBiExecutivo({
    estabelecimentoId: input.estabelecimentoId,
    modoFonte: "BANCO_CSV",
    subFonteBanco: input.modoFonte === "WARLEINE" ? "WARLEINE" : undefined,
    convenios: input.convenioFiltro ? [input.convenioFiltro] : undefined,
  });

  const competenciasDisp = geralBanco.porCompetencia
    .map((c) => normalizarCompetenciaRelatorio(c.chave))
    .filter(Boolean) as string[];

  const {
    competenciaReferencia,
    competenciaComparacao,
    competenciasTrimestre,
    notaComparacao,
  } = resolverCompetenciasAlvo(
    competenciasDisp,
    input.competenciaReferencia,
    input.competenciaComparacao,
  );

  const [atu, ant] = await Promise.all([
    buscarDadosPainelBiExecutivo({
      estabelecimentoId: input.estabelecimentoId,
      modoFonte: "BANCO_CSV",
      competencias: [competenciaReferencia],
    }),
    competenciaComparacao
      ? buscarDadosPainelBiExecutivo({
          estabelecimentoId: input.estabelecimentoId,
          modoFonte: "BANCO_CSV",
          competencias: [competenciaComparacao],
        })
      : Promise.resolve(null),
  ]);

  const mapaComp = new Map(
    geralBanco.porCompetencia.map((r) => [normalizarCompetenciaRelatorio(r.chave) || r.chave, r]),
  );
  const trimRows = competenciasTrimestre
    .map((c) => mapaComp.get(c))
    .filter(Boolean) as typeof geralBanco.porCompetencia;

  const kpis = [
    construirKpiComparativo({
      chave: "valor_glosado",
      label: "Valor Glosado",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.resumo.glosa,
      valorAnterior: ant?.resumo.glosa ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.glosa),
    }),
    construirKpiComparativo({
      chave: "taxa_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.resumo.pctGlosa,
      valorAnterior: ant?.resumo.pctGlosa ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.pctGlosa),
    }),
    construirKpiComparativo({
      chave: "faturado",
      label: "Valor Faturado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.resumo.faturado,
      valorAnterior: ant?.resumo.faturado ?? null,
      valoresTrimestreAnterior: trimRows.map((r) => r.faturado),
    }),
    construirKpiComparativo({
      chave: "glosa_em_recurso",
      label: "Glosa em Recurso",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.resumo.glosaEmRecurso,
      valorAnterior: ant?.resumo.glosaEmRecurso ?? null,
    }),
    construirKpiComparativo({
      chave: "glosa_recuperada",
      label: "Glosa Recuperada",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.resumo.glosaRecuperada,
      valorAnterior: ant?.resumo.glosaRecuperada ?? null,
    }),
    construirKpiComparativo({
      chave: "glosa_aceita",
      label: "Glosa Aceita",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.resumo.glosaAceita,
      valorAnterior: ant?.resumo.glosaAceita ?? null,
    }),
  ];

  const driversConv = calcularDriversVariacao({
    dimensao: "Convênio (Glosa)",
    atual: atu.porConvenio
      .filter((c) => c.glosa > 0)
      .map((c) => ({
        chave: c.chave,
        nome: c.label,
        valor: c.glosa,
        taxaSecundariaPct: c.pctGlosa,
      })),
    anterior: ant
      ? ant.porConvenio.map((c) => ({ chave: c.chave, nome: c.label, valor: c.glosa }))
      : null,
  });

  const driversMot = calcularDriversVariacao({
    dimensao: "Motivo de Glosa",
    atual: atu.porMotivoGlosa.map((m) => ({
      chave: m.codigo,
      nome: `${m.codigo} — ${m.motivo}`,
      valor: m.glosa,
      observacao: `${m.quantidade.toLocaleString("pt-BR")} ocorrências`,
    })),
    anterior: ant
      ? ant.porMotivoGlosa.map((m) => ({
          chave: m.codigo,
          nome: `${m.codigo} — ${m.motivo}`,
          valor: m.glosa,
        }))
      : null,
  });

  return {
    tipo: "glosas_bi",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome: geralBanco.estabelecimento.nome || estabelecimentoNome,
    fonteDadosLabel: "BI de Glosas — Base Integrada / Warleine",
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversConv.maioresAltas,
    maioresQuedas: driversConv.maioresQuedas,
    rankingPrincipal: driversConv.rankingAtual,
    rankingSecundario: driversMot.rankingAtual,
    serieHistorica: [...geralBanco.porCompetencia]
      .sort((a, b) => a.chave.localeCompare(b.chave))
      .slice(-12)
      .map((p) => ({
        competencia: normalizarCompetenciaRelatorio(p.chave) || p.chave,
        competenciaLabel: formatarCompetenciaPtBr(p.chave),
        metricaPrincipal: p.glosa,
        metricaSecundaria: p.faturado,
        taxaPct: p.pctGlosa,
      })),
    notasMetodologicas: [
      "Dados consolidados a partir da base integrada do estabelecimento.",
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

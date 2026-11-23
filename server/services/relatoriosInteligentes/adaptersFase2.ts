import { recorteConvenioDemonstrativo, recorteConvenioExcel } from "./recorteConvenio";
import type { RowDataPacket } from "mysql2/promise";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  calcularDriversVariacao,
  construirKpiComparativo,
  formatarCompetenciaPtBr,
  normalizarCompetenciaRelatorio,
  type ParametrosGeracaoRelatorio,
  type SerieMensalPonto,
  type SnapshotVariacaoRelatorio,
  type TipoRelatorioInteligente,
} from "../../../shared/relatoriosInteligentes";
import { getAtendimentosBiDashboard } from "../../atendimentosBiService";
import { getRawPool } from "../../db";
import { obterConfiguracaoFonte } from "../../fonteRelatoriosService";
import { buscarMetricasCustosDashboard } from "../../relatorioCustos";
import { buscarCustosPorConvenioSamaritano } from "../../relatorioCustosSamaritano";
import { sqlValoresRelatorioOxUti } from "../../relatorioOxUtiValores";
import {
  obterNomeEstabelecimentoSeguro,
  resolverCompetenciasAlvo,
} from "./adaptersFase1";

const CODIGOS_ULTRASSOM = [
  "40901122",
  "40901351",
  "40901769",
  "40901033",
  "40901114",
  "40901386",
  "40901203",
  "40901211",
  "40901181",
];

/**
 * Helper genérico e parametrizado para linhas setoriais baseadas em `demonstrativo`
 * (Visita Hospitalar, Laboratório, Ultrassom).
 */
async function coletarSnapshotDemonstrativoSetorial(params: {
  input: ParametrosGeracaoRelatorio;
  tipo: Extract<TipoRelatorioInteligente, "visita_hospitalar" | "laboratorio" | "ultrassom">;
  clausulaCodigoSql: string;
  fonteLabel: string;
  dimensaoItemLabel: string;
}): Promise<SnapshotVariacaoRelatorio> {
  const { input, tipo, clausulaCodigoSql, fonteLabel, dimensaoItemLabel } = params;
  const def = CATALOGO_RELATORIOS_INTELIGENTES[tipo];
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const pool = await getRawPool();

  if (!pool) {
    return {
      tipo,
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: fonteLabel,
      competenciaReferencia: normalizarCompetenciaRelatorio(input.competenciaReferencia) || "2026/01",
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

  const [mesesRows] = await pool.query<RowDataPacket[]>(
    `SELECT
       DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') AS comp,
       SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
       SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosa,
       COUNT(*) AS qtd
     FROM demonstrativo d
     WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
       AND COALESCE(d.data_referencia, d.data_pagamento) IS NOT NULL
       AND (${clausulaCodigoSql})
     GROUP BY comp
     ORDER BY comp DESC
     LIMIT 24`,
    [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : [])],
  );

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

  const consultarMes = async (comp: string) => {
    const queryParams: Array<string | number> = [input.estabelecimentoId, comp];
    let convSql = "";
    if (input.convenioFiltro) {
      convSql = recorteConvenioDemonstrativo(input.convenioFiltro);
      queryParams.push(input.convenioFiltro);
    }

    const [resRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosa,
         COUNT(*) AS qtd_itens,
         COUNT(DISTINCT d.numero_guia) AS qtd_guias
       FROM demonstrativo d
       LEFT JOIN convenios c ON c.id = d.convenio_id
       WHERE d.estabelecimentoId = ?
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
         AND (${clausulaCodigoSql})
         ${convSql}`,
      queryParams,
    );

    const [convRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(CAST(d.convenio_id AS CHAR), 'SEM_CONV') AS chave,
         COALESCE(NULLIF(TRIM(c.nome), ''), 'Sem convênio') AS nome,
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosa,
         COUNT(*) AS qtd
       FROM demonstrativo d
       LEFT JOIN convenios c ON c.id = d.convenio_id
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
         AND (${clausulaCodigoSql})
       GROUP BY d.convenio_id, c.nome
       ORDER BY pago DESC
       LIMIT 15`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );

    const [itemRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(NULLIF(TRIM(d.codigo_item), ''), 'S/COD') AS codigo,
         MIN(COALESCE(NULLIF(TRIM(d.descricao_item), ''), 'Procedimento')) AS descricao,
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(CAST(COALESCE(d.valor_glosa, 0) AS DECIMAL(14,2))) AS glosa,
         COUNT(*) AS qtd
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
         AND (${clausulaCodigoSql})
       GROUP BY codigo
       ORDER BY pago DESC
       LIMIT 15`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );

    const r = resRows[0] || {};
    const pago = Number(r.pago || 0);
    const glosa = Number(r.glosa || 0);
    const processado = pago + glosa;
    const qtdItens = Number(r.qtd_itens || 0);
    const taxaGlosa = processado > 0 ? Number(((glosa / processado) * 100).toFixed(2)) : 0;
    const ticketMedio = qtdItens > 0 ? Number((pago / qtdItens).toFixed(2)) : 0;

    return {
      pago,
      glosa,
      processado,
      qtdItens,
      qtdGuias: Number(r.qtd_guias || 0),
      taxaGlosa,
      ticketMedio,
      convenios: convRows.map((c) => {
        const p = Number(c.pago || 0);
        const g = Number(c.glosa || 0);
        const proc = p + g;
        return {
          chave: String(c.chave),
          nome: String(c.nome),
          valor: p,
          taxaSecundariaPct: proc > 0 ? Number(((g / proc) * 100).toFixed(2)) : 0,
          observacao: `${Number(c.qtd || 0).toLocaleString("pt-BR")} itens | Glosa: R$ ${g.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
        };
      }),
      itens: itemRows.map((i) => ({
        chave: String(i.codigo),
        nome: `${i.codigo} — ${i.descricao}`,
        valor: Number(i.pago || 0),
        observacao: `${Number(i.qtd || 0).toLocaleString("pt-BR")} realizados`,
      })),
    };
  };

  const [atu, ant] = await Promise.all([
    consultarMes(competenciaReferencia),
    competenciaComparacao ? consultarMes(competenciaComparacao) : Promise.resolve(null),
  ]);

  const mapaSerie = new Map(
    mesesRows.map((r) => {
      const p = Number(r.pago || 0);
      const g = Number(r.glosa || 0);
      const qtd = Number(r.qtd || 0);
      const proc = p + g;
      return [
        String(r.comp),
        {
          pago: p,
          glosa: g,
          processado: proc,
          qtd,
          taxaGlosa: proc > 0 ? Number(((g / proc) * 100).toFixed(2)) : 0,
          ticket: qtd > 0 ? Number((p / qtd).toFixed(2)) : 0,
        },
      ];
    }),
  );

  const trimRows = competenciasTrimestre
    .map((c) => mapaSerie.get(c))
    .filter(Boolean) as Array<{
    pago: number;
    glosa: number;
    processado: number;
    qtd: number;
    taxaGlosa: number;
    ticket: number;
  }>;

  const kpis = [
    construirKpiComparativo({
      chave: "valor_pago",
      label: "Valor Pago no Setor",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.pago,
      valorAnterior: ant?.pago ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.pago),
    }),
    construirKpiComparativo({
      chave: "valor_processado",
      label: "Valor Processado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.processado,
      valorAnterior: ant?.processado ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.processado),
    }),
    construirKpiComparativo({
      chave: "valor_glosa",
      label: "Valor Glosado no Setor",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.glosa,
      valorAnterior: ant?.glosa ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.glosa),
    }),
    construirKpiComparativo({
      chave: "taxa_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.taxaGlosa,
      valorAnterior: ant?.taxaGlosa ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.taxaGlosa),
    }),
    construirKpiComparativo({
      chave: "qtd_itens",
      label: "Quantidade de Procedimentos",
      unidade: "INTEIRO",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.qtdItens,
      valorAnterior: ant?.qtdItens ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.qtd),
    }),
    construirKpiComparativo({
      chave: "ticket_medio",
      label: "Ticket Médio Pago",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.ticketMedio,
      valorAnterior: ant?.ticketMedio ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.ticket),
    }),
  ];

  const driversConv = calcularDriversVariacao({
    dimensao: "Convênio (Valor Pago)",
    atual: atu.convenios,
    anterior: ant ? ant.convenios : null,
  });

  const driversItem = calcularDriversVariacao({
    dimensao: dimensaoItemLabel,
    atual: atu.itens,
    anterior: ant ? ant.itens : null,
  });

  const serieHistorica: SerieMensalPonto[] = [...mesesRows]
    .reverse()
    .slice(-12)
    .map((r) => {
      const p = Number(r.pago || 0);
      const g = Number(r.glosa || 0);
      const proc = p + g;
      return {
        competencia: String(r.comp),
        competenciaLabel: formatarCompetenciaPtBr(String(r.comp)),
        metricaPrincipal: p,
        metricaSecundaria: g,
        taxaPct: proc > 0 ? Number(((g / proc) * 100).toFixed(2)) : 0,
      };
    });

  return {
    tipo,
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel: fonteLabel,
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversConv.maioresAltas,
    maioresQuedas: driversConv.maioresQuedas,
    rankingPrincipal: driversConv.rankingAtual,
    rankingSecundario: driversItem.rankingAtual,
    serieHistorica,
    notasMetodologicas: [
      `Recorte apurado pela competência de referência/pagamento do demonstrativo (${fonteLabel}).`,
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 4) Comparativo Mês a Mês (`comparativo_mes_a_mes`)
 */
export async function coletarSnapshotComparativoMesAMes(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.comparativo_mes_a_mes;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const pool = await getRawPool();
  const config = await obterConfiguracaoFonte(input.estabelecimentoId);

  if (!pool) {
    return {
      tipo: "comparativo_mes_a_mes",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: "Comparativo Mês a Mês",
      competenciaReferencia: "2026/01",
      competenciaComparacao: null,
      competenciasDisponiveis: [],
      geradoEmIso: new Date().toISOString(),
      kpis: [],
      maioresAltas: [],
      maioresQuedas: [],
      rankingPrincipal: [],
      rankingSecundario: [],
      serieHistorica: [],
      notasMetodologicas: [],
    };
  }

  let usarContasConvenio = config.fonteFaturamento !== "integ_faturado";
  let rows: RowDataPacket[] = [];

  if (!usarContasConvenio) {
    const [integRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         REPLACE(SUBSTRING(TRIM(mesprod), 1, 7), '-', '/') AS comp,
         COALESCE(NULLIF(TRIM(nomeconv), ''), 'SEM CONVÊNIO') AS convenio,
         COALESCE(SUM(CAST(REPLACE(REPLACE(vl_faturado, ',', '.'), ' ', '') AS DECIMAL(14,2))), 0) AS faturado,
         COUNT(DISTINCT numconta) AS contas
       FROM integ_faturado
       WHERE estabelecimento_id = ?
         ${input.convenioFiltro ? " AND TRIM(COALESCE(nomeconv, '')) = TRIM(?)" : ""}
         AND mesprod IS NOT NULL AND TRIM(mesprod) <> ''
       GROUP BY comp, convenio
       HAVING faturado > 0
       ORDER BY comp DESC`,
      [input.estabelecimentoId, ...(input.convenioFiltro ? [input.convenioFiltro] : [])],
    );
    rows = integRows;
    if (rows.length === 0) {
      usarContasConvenio = true;
    }
  }

  if (usarContasConvenio) {
    const params: Array<string | number> = [input.estabelecimentoId];
    let origemSql = "";
    if (config.origemPreferida === "XML" || config.origemPreferida === "BANCO_CLIENTE") {
      origemSql = " AND origem = ?";
      params.push(config.origemPreferida);
    }
    if (input.convenioFiltro) params.push(input.convenioFiltro);
    const [cciRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         REPLACE(SUBSTRING(TRIM(competencia), 1, 7), '-', '/') AS comp,
         COALESCE(NULLIF(TRIM(convenio), ''), 'SEM CONVÊNIO') AS convenio,
         COALESCE(SUM(CAST(valorTotal AS DECIMAL(14,2))), 0) AS faturado,
         COUNT(DISTINCT numeroConta) AS contas
       FROM contas_convenio_itens
       WHERE estabelecimentoId = ?
         AND competencia IS NOT NULL AND TRIM(competencia) <> ''
         AND valorTotal > 0
         ${origemSql}
         ${input.convenioFiltro ? " AND TRIM(COALESCE(convenio, '')) = TRIM(?)" : ""}
       GROUP BY comp, convenio
       ORDER BY comp DESC`,
      params,
    );
    rows = cciRows;
  }

  const porMes = new Map<
    string,
    { faturado: number; contas: number; convenios: Map<string, { faturado: number; contas: number }> }
  >();

  for (const r of rows) {
    const comp = normalizarCompetenciaRelatorio(String(r.comp || ""));
    if (!comp) continue;
    if (input.convenioFiltro && String(r.convenio).trim() !== input.convenioFiltro.trim()) {
      continue;
    }
    const bucket = porMes.get(comp) || { faturado: 0, contas: 0, convenios: new Map() };
    const fat = Number(r.faturado || 0);
    const cts = Number(r.contas || 0);
    bucket.faturado += fat;
    bucket.contas += cts;
    const convKey = String(r.convenio || "SEM CONVÊNIO").trim();
    const convAtual = bucket.convenios.get(convKey) || { faturado: 0, contas: 0 };
    convAtual.faturado += fat;
    convAtual.contas += cts;
    bucket.convenios.set(convKey, convAtual);
    porMes.set(comp, bucket);
  }

  const competenciasDisp = [...porMes.keys()].sort((a, b) => b.localeCompare(a));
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

  const [anoRefStr, mesRefStr] = competenciaReferencia.split("/");
  const compYoY = `${Number(anoRefStr) - 1}/${mesRefStr}`;

  const bAtu = porMes.get(competenciaReferencia) || { faturado: 0, contas: 0, convenios: new Map() };
  const bAnt = competenciaComparacao ? porMes.get(competenciaComparacao) ?? null : null;
  const bYoY = porMes.get(compYoY) ?? null;
  const trimRows = competenciasTrimestre
    .map((c) => porMes.get(c))
    .filter(Boolean) as Array<{ faturado: number; contas: number }>;

  const ticketAtu = bAtu.contas > 0 ? bAtu.faturado / bAtu.contas : 0;
  const ticketAnt = bAnt && bAnt.contas > 0 ? bAnt.faturado / bAnt.contas : null;

  const kpis = [
    construirKpiComparativo({
      chave: "faturado_mes",
      label: "Faturado no Mês (vs M-1)",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: bAtu.faturado,
      valorAnterior: bAnt?.faturado ?? null,
      valoresTrimestreAnterior: trimRows.map((t) => t.faturado),
    }),
    construirKpiComparativo({
      chave: "faturado_yoy",
      label: `Comparativo Anual (vs ${formatarCompetenciaPtBr(compYoY)})`,
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: bAtu.faturado,
      valorAnterior: bYoY?.faturado ?? null,
      descricaoAuxiliar: bYoY
        ? `Base anual ${formatarCompetenciaPtBr(compYoY)}`
        : "Sem base no mesmo mês do ano anterior",
    }),
    construirKpiComparativo({
      chave: "contas_mes",
      label: "Contas Faturadas",
      unidade: "INTEIRO",
      sentidoPositivo: "maior_melhor",
      valorAtual: bAtu.contas,
      valorAnterior: bAnt?.contas ?? null,
      valoresTrimestreAnterior: trimRows.map((t) => t.contas),
    }),
    construirKpiComparativo({
      chave: "ticket_medio_conta",
      label: "Ticket Médio por Conta",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: ticketAtu,
      valorAnterior: ticketAnt,
    }),
  ];

  const driversConv = calcularDriversVariacao({
    dimensao: "Convênio (Variação MoM)",
    atual: [...bAtu.convenios.entries()].map(([nome, v]) => ({
      chave: nome,
      nome,
      valor: v.faturado,
      observacao: `${v.contas.toLocaleString("pt-BR")} contas`,
    })),
    anterior: bAnt
      ? [...bAnt.convenios.entries()].map(([nome, v]) => ({
          chave: nome,
          nome,
          valor: v.faturado,
        }))
      : null,
  });

  const driversYoY = calcularDriversVariacao({
    dimensao: `Convênio (vs ${formatarCompetenciaPtBr(compYoY)})`,
    atual: [...bAtu.convenios.entries()].map(([nome, v]) => ({
      chave: nome,
      nome,
      valor: v.faturado,
    })),
    anterior: bYoY
      ? [...bYoY.convenios.entries()].map(([nome, v]) => ({
          chave: nome,
          nome,
          valor: v.faturado,
        }))
      : null,
  });

  const serieHistorica: SerieMensalPonto[] = [...porMes.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([comp, val]) => ({
      competencia: comp,
      competenciaLabel: formatarCompetenciaPtBr(comp),
      metricaPrincipal: Number(val.faturado.toFixed(2)),
      metricaSecundaria: val.contas,
    }));

  return {
    tipo: "comparativo_mes_a_mes",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel: usarContasConvenio
      ? "Contas Convênio (XML / Base Hospitalar)"
      : "Faturamento Integrado (ERP / Warleine)",
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversConv.maioresAltas,
    maioresQuedas: driversConv.maioresQuedas,
    rankingPrincipal: driversConv.rankingAtual,
    rankingSecundario: driversYoY.maioresAltas.length > 0 ? driversYoY.maioresAltas : driversConv.rankingAtual,
    serieHistorica,
    notasMetodologicas: [
      "Análise dupla: variação sequencial Mês contra Mês Anterior (M-1) e sazonalidade contra o mesmo mês do ano anterior (YoY).",
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 5) Visita Hospitalar (`visita_hospitalar`) — TUSS 10102019
 */
export async function coletarSnapshotVisitaHospitalar(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  return coletarSnapshotDemonstrativoSetorial({
    input,
    tipo: "visita_hospitalar",
    clausulaCodigoSql: "REGEXP_REPLACE(COALESCE(d.codigo_item, ''), '[^0-9]', '') = '10102019'",
    fonteLabel: "Demonstrativos & Visitas Hospitalares (TUSS 10102019)",
    dimensaoItemLabel: "Código / Descrição Visita",
  });
}

/**
 * 6) UTI & Oxigenoterapia (`ox_uti`)
 */
export async function coletarSnapshotOxUti(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.ox_uti;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const pool = await getRawPool();
  const sqlVal = sqlValoresRelatorioOxUti("d");

  if (!pool) {
    return {
      tipo: "ox_uti",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: "Relatório UTI & Oxigenoterapia",
      competenciaReferencia: "2026/01",
      competenciaComparacao: null,
      competenciasDisponiveis: [],
      geradoEmIso: new Date().toISOString(),
      kpis: [],
      maioresAltas: [],
      maioresQuedas: [],
      rankingPrincipal: [],
      rankingSecundario: [],
      serieHistorica: [],
      notasMetodologicas: [],
    };
  }

  const [mesesRows] = await pool.query<RowDataPacket[]>(
    `SELECT
       DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') AS comp,
       SUM(CAST(${sqlVal.valorInformado} AS DECIMAL(14,2))) AS informado,
       SUM(CAST(${sqlVal.valorPago} AS DECIMAL(14,2))) AS pago,
       SUM(CAST(${sqlVal.valorGlosa} AS DECIMAL(14,2))) AS glosa,
       COUNT(DISTINCT COALESCE(NULLIF(TRIM(d.carteira_beneficiario), ''), d.numero_guia)) AS pacientes
     FROM demonstrativo d
     WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
       AND COALESCE(d.data_referencia, d.data_pagamento) IS NOT NULL
     GROUP BY comp
     HAVING informado > 0
     ORDER BY comp DESC
     LIMIT 24`,
    [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : [])],
  );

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

  const consultarDetalheMes = async (comp: string) => {
    const [resRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         SUM(CAST(${sqlVal.valorInformado} AS DECIMAL(14,2))) AS informado,
         SUM(CAST(${sqlVal.valorPago} AS DECIMAL(14,2))) AS pago,
         SUM(CAST(${sqlVal.valorGlosa} AS DECIMAL(14,2))) AS glosa,
         COUNT(DISTINCT COALESCE(NULLIF(TRIM(d.carteira_beneficiario), ''), d.numero_guia)) AS pacientes
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );

    const [convRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(CAST(d.convenio_id AS CHAR), 'SEM_ID') AS chave,
         COALESCE(NULLIF(TRIM(c.nome), ''), 'Sem convênio') AS nome,
         SUM(CAST(${sqlVal.valorPago} AS DECIMAL(14,2))) AS pago,
         SUM(CAST(${sqlVal.valorGlosa} AS DECIMAL(14,2))) AS glosa
       FROM demonstrativo d
       LEFT JOIN convenios c ON c.id = d.convenio_id
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
       GROUP BY d.convenio_id, c.nome
       ORDER BY pago DESC
       LIMIT 15`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );

    const [tipoRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(NULLIF(TRIM(d.tipo_lancamento), ''), 'Procedimento / Taxa / Gases') AS tipo,
         SUM(CAST(${sqlVal.valorPago} AS DECIMAL(14,2))) AS pago,
         SUM(CAST(${sqlVal.valorGlosa} AS DECIMAL(14,2))) AS glosa
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
       GROUP BY tipo
       ORDER BY pago DESC
       LIMIT 10`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );

    const r = resRows[0] || {};
    const inf = Number(r.informado || 0);
    const pago = Number(r.pago || 0);
    const glosa = Number(r.glosa || 0);
    const pac = Number(r.pacientes || 0);
    return {
      informado: inf,
      pago,
      glosa,
      pacientes: pac,
      taxaGlosa: inf > 0 ? Number(((glosa / inf) * 100).toFixed(2)) : 0,
      convenios: convRows.map((c) => {
        const p = Number(c.pago || 0);
        const g = Number(c.glosa || 0);
        return {
          chave: String(c.chave),
          nome: String(c.nome),
          valor: p,
          taxaSecundariaPct: p + g > 0 ? Number(((g / (p + g)) * 100).toFixed(2)) : 0,
        };
      }),
      tipos: tipoRows.map((t) => ({
        chave: String(t.tipo),
        nome: String(t.tipo),
        valor: Number(t.pago || 0),
        observacao: `Glosa: R$ ${Number(t.glosa || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
      })),
    };
  };

  const [atu, ant] = await Promise.all([
    consultarDetalheMes(competenciaReferencia),
    competenciaComparacao ? consultarDetalheMes(competenciaComparacao) : Promise.resolve(null),
  ]);

  const mapaSerie = new Map(
    mesesRows.map((r) => {
      const inf = Number(r.informado || 0);
      const pago = Number(r.pago || 0);
      const glosa = Number(r.glosa || 0);
      return [
        String(r.comp),
        {
          informado: inf,
          pago,
          glosa,
          pacientes: Number(r.pacientes || 0),
          taxaGlosa: inf > 0 ? Number(((glosa / inf) * 100).toFixed(2)) : 0,
        },
      ];
    }),
  );
  const trimRows = competenciasTrimestre
    .map((c) => mapaSerie.get(c))
    .filter(Boolean) as Array<{
    informado: number;
    pago: number;
    glosa: number;
    pacientes: number;
    taxaGlosa: number;
  }>;

  const kpis = [
    construirKpiComparativo({
      chave: "valor_informado",
      label: "Valor Informado / Cobrado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.informado,
      valorAnterior: ant?.informado ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.informado),
    }),
    construirKpiComparativo({
      chave: "valor_pago",
      label: "Valor Efetivamente Pago",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.pago,
      valorAnterior: ant?.pago ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.pago),
    }),
    construirKpiComparativo({
      chave: "valor_glosa",
      label: "Glosa Apurada (UTI / Ox)",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.glosa,
      valorAnterior: ant?.glosa ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.glosa),
    }),
    construirKpiComparativo({
      chave: "taxa_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.taxaGlosa,
      valorAnterior: ant?.taxaGlosa ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.taxaGlosa),
    }),
    construirKpiComparativo({
      chave: "pacientes_guias",
      label: "Pacientes / carteiras atendidas",
      unidade: "INTEIRO",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.pacientes,
      valorAnterior: ant?.pacientes ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.pacientes),
    }),
  ];

  const driversConv = calcularDriversVariacao({
    dimensao: "Convênio (Pago UTI/Ox)",
    atual: atu.convenios,
    anterior: ant ? ant.convenios : null,
  });

  const driversTipo = calcularDriversVariacao({
    dimensao: "Grupo de Despesa / Lançamento",
    atual: atu.tipos,
    anterior: ant ? ant.tipos : null,
  });

  return {
    tipo: "ox_uti",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel: "Demonstrativos UTI & Oxigenoterapia (Regra Financeira Oficial)",
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversConv.maioresAltas,
    maioresQuedas: driversConv.maioresQuedas,
    rankingPrincipal: driversConv.rankingAtual,
    rankingSecundario: driversTipo.rankingAtual,
    serieHistorica: [...mesesRows]
      .reverse()
      .slice(-12)
      .map((r) => {
        const inf = Number(r.informado || 0);
        const pago = Number(r.pago || 0);
        const glosa = Number(r.glosa || 0);
        return {
          competencia: String(r.comp),
          competenciaLabel: formatarCompetenciaPtBr(String(r.comp)),
          metricaPrincipal: pago,
          metricaSecundaria: glosa,
          taxaPct: inf > 0 ? Number(((glosa / inf) * 100).toFixed(2)) : 0,
        };
      }),
    notasMetodologicas: [
      "Valores reconciliados pela regra oficial de separação pago/glosa/em análise de UTI.",
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 7) Laboratório (`laboratorio`) — Grupos TUSS 402 e 403
 */
export async function coletarSnapshotLaboratorio(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  return coletarSnapshotDemonstrativoSetorial({
    input,
    tipo: "laboratorio",
    clausulaCodigoSql:
      "REPLACE(COALESCE(d.codigo_item, ''), '.', '') LIKE '402%' OR REPLACE(COALESCE(d.codigo_item, ''), '.', '') LIKE '403%'",
    fonteLabel: "SADT Laboratório Clínico & Anatomia (TUSS 402/403)",
    dimensaoItemLabel: "Exame Laboratorial",
  });
}

/**
 * 8) Ultrassom (`ultrassom`) — Códigos TUSS oficiais da unidade
 */
export async function coletarSnapshotUltrassom(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const inList = CODIGOS_ULTRASSOM.map((c) => `'${c}'`).join(", ");
  return coletarSnapshotDemonstrativoSetorial({
    input,
    tipo: "ultrassom",
    clausulaCodigoSql: `REPLACE(COALESCE(d.codigo_item, ''), '.', '') IN (${inList})`,
    fonteLabel: "SADT Diagnóstico por Ultrassonografia (TUSS 40901)",
    dimensaoItemLabel: "Exame de Ultrassom",
  });
}

/**
 * 9) Fisioterapia (`fisioterapia`) — TUSS 20103093 e 20203047
 */
export async function coletarSnapshotFisioterapia(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.fisioterapia;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const pool = await getRawPool();

  if (!pool) {
    return {
      tipo: "fisioterapia",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: "Relatório de Fisioterapia",
      competenciaReferencia: "2026/01",
      competenciaComparacao: null,
      competenciasDisponiveis: [],
      geradoEmIso: new Date().toISOString(),
      kpis: [],
      maioresAltas: [],
      maioresQuedas: [],
      rankingPrincipal: [],
      rankingSecundario: [],
      serieHistorica: [],
      notasMetodologicas: [],
    };
  }

  // Prioriza `recebimentos_excel` (mesma base de RelatorioFisioterapiaRouter), com fallback para `demonstrativo`
  const [excelMeses] = await pool.query<RowDataPacket[]>(
    `SELECT
       DATE_FORMAT(COALESCE(re.data_referencia, re.data_pagto, re.data_pagamento), '%Y/%m') AS comp,
       SUM(CAST(COALESCE(re.valor_pagamento, 0) AS DECIMAL(14,2))) AS pago,
       SUM(COALESCE(re.quantidade, 1)) AS sessoes,
       COUNT(DISTINCT CONCAT(COALESCE(re.nome_beneficiario, ''), '|', COALESCE(re.numero_guia, ''))) AS pacientes
     FROM recebimentos_excel re
     WHERE re.estabelecimentoId = ?
       ${recorteConvenioExcel(input.convenioFiltro)}
       AND REPLACE(COALESCE(re.item, ''), '.', '') IN ('20103093', '20203047')
       AND COALESCE(re.valor_pagamento, 0) > 0
       AND COALESCE(re.data_referencia, re.data_pagto, re.data_pagamento) IS NOT NULL
     GROUP BY comp
     ORDER BY comp DESC
     LIMIT 24`,
    [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : [])],
  );

  let mesesRows = excelMeses;
  let origemFisio: "EXCEL" | "DEMONSTRATIVO" = "EXCEL";

  if (mesesRows.length === 0) {
    origemFisio = "DEMONSTRATIVO";
    const [demMeses] = await pool.query<RowDataPacket[]>(
      `SELECT
         DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') AS comp,
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(COALESCE(d.quantidade, 1)) AS sessoes,
         COUNT(DISTINCT COALESCE(d.numero_guia, '')) AS pacientes
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND REPLACE(COALESCE(d.codigo_item, ''), '.', '') IN ('20103093', '20203047')
         AND COALESCE(d.data_referencia, d.data_pagamento) IS NOT NULL
       GROUP BY comp
       ORDER BY comp DESC
       LIMIT 24`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : [])],
    );
    mesesRows = demMeses;
  }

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

  const mapaMes = new Map(
    mesesRows.map((r) => {
      const pago = Number(r.pago || 0);
      const sessoes = Number(r.sessoes || 0);
      const pacientes = Number(r.pacientes || 0);
      return [
        String(r.comp),
        {
          pago,
          sessoes,
          pacientes,
          ticketSessao: sessoes > 0 ? Number((pago / sessoes).toFixed(2)) : 0,
        },
      ];
    }),
  );

  const consultarItensFisio = async (comp: string) => {
    if (origemFisio === "EXCEL") {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT
           REPLACE(COALESCE(re.item, ''), '.', '') AS codigo,
           MIN(COALESCE(NULLIF(TRIM(re.item_desc), ''), 'Sessão Fisioterapia')) AS nome,
           SUM(CAST(COALESCE(re.valor_pagamento, 0) AS DECIMAL(14,2))) AS pago,
           SUM(COALESCE(re.quantidade, 1)) AS sessoes
         FROM recebimentos_excel re
         WHERE re.estabelecimentoId = ?
       ${recorteConvenioExcel(input.convenioFiltro)}
           AND REPLACE(COALESCE(re.item, ''), '.', '') IN ('20103093', '20203047')
           AND COALESCE(re.valor_pagamento, 0) > 0
           AND DATE_FORMAT(COALESCE(re.data_referencia, re.data_pagto, re.data_pagamento), '%Y/%m') = ?
         GROUP BY codigo
         ORDER BY pago DESC`,
        [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
      );
      return rows.map((r) => ({
        chave: String(r.codigo),
        nome: `${r.codigo} — ${r.nome}`,
        valor: Number(r.pago || 0),
        observacao: `${Number(r.sessoes || 0).toLocaleString("pt-BR")} sessões`,
      }));
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         REPLACE(COALESCE(d.codigo_item, ''), '.', '') AS codigo,
         MIN(COALESCE(NULLIF(TRIM(d.descricao_item), ''), 'Sessão Fisioterapia')) AS nome,
         SUM(CAST(COALESCE(d.valor_pago, 0) AS DECIMAL(14,2))) AS pago,
         SUM(COALESCE(d.quantidade, 1)) AS sessoes
       FROM demonstrativo d
       WHERE d.estabelecimentoId = ?
       ${recorteConvenioDemonstrativo(input.convenioFiltro)}
         AND REPLACE(COALESCE(d.codigo_item, ''), '.', '') IN ('20103093', '20203047')
         AND DATE_FORMAT(COALESCE(d.data_referencia, d.data_pagamento), '%Y/%m') = ?
       GROUP BY codigo
       ORDER BY pago DESC`,
      [input.estabelecimentoId,...(input.convenioFiltro ? [input.convenioFiltro] : []), comp],
    );
    return rows.map((r) => ({
      chave: String(r.codigo),
      nome: `${r.codigo} — ${r.nome}`,
      valor: Number(r.pago || 0),
      observacao: `${Number(r.sessoes || 0).toLocaleString("pt-BR")} sessões`,
    }));
  };

  const [itensAtu, itensAnt] = await Promise.all([
    consultarItensFisio(competenciaReferencia),
    competenciaComparacao ? consultarItensFisio(competenciaComparacao) : Promise.resolve(null),
  ]);

  const atu = mapaMes.get(competenciaReferencia) || {
    pago: 0,
    sessoes: 0,
    pacientes: 0,
    ticketSessao: 0,
  };
  const ant = competenciaComparacao ? mapaMes.get(competenciaComparacao) ?? null : null;
  const trimRows = competenciasTrimestre
    .map((c) => mapaMes.get(c))
    .filter(Boolean) as Array<{ pago: number; sessoes: number; pacientes: number; ticketSessao: number }>;

  const kpis = [
    construirKpiComparativo({
      chave: "valor_pago",
      label: "Total Pago Fisioterapia",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.pago,
      valorAnterior: ant?.pago ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.pago),
    }),
    construirKpiComparativo({
      chave: "sessoes",
      label: "Total de Sessões Pagas",
      unidade: "INTEIRO",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.sessoes,
      valorAnterior: ant?.sessoes ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.sessoes),
    }),
    construirKpiComparativo({
      chave: "pacientes",
      label: "Guias / Pacientes Atendidos",
      unidade: "INTEIRO",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.pacientes,
      valorAnterior: ant?.pacientes ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.pacientes),
    }),
    construirKpiComparativo({
      chave: "ticket_sessao",
      label: "Valor Médio por Sessão",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: atu.ticketSessao,
      valorAnterior: ant?.ticketSessao ?? null,
      valoresTrimestreAnterior: trimRows.map((s) => s.ticketSessao),
    }),
  ];

  const driversProcedimento = calcularDriversVariacao({
    dimensao: "Procedimento Fisiátrico",
    atual: itensAtu,
    anterior: itensAnt,
  });

  return {
    tipo: "fisioterapia",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel:
      origemFisio === "EXCEL"
        ? "Demonstrativos Fisioterapia (Recebimentos Consolidados)"
        : "Demonstrativos Fisioterapia (TISS XML)",
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversProcedimento.maioresAltas,
    maioresQuedas: driversProcedimento.maioresQuedas,
    rankingPrincipal: driversProcedimento.rankingAtual,
    rankingSecundario: [],
    serieHistorica: [...mesesRows]
      .reverse()
      .slice(-12)
      .map((r) => ({
        competencia: String(r.comp),
        competenciaLabel: formatarCompetenciaPtBr(String(r.comp)),
        metricaPrincipal: Number(r.pago || 0),
        metricaSecundaria: Number(r.sessoes || 0),
      })),
    notasMetodologicas: [
      "Apuração por data de referência do demonstrativo para os códigos 20103093 e 20203047.",
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 10) BI de Atendimentos & Esteira (`atendimentos_bi`)
 */
export async function coletarSnapshotAtendimentosBi(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.atendimentos_bi;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);

  const geral = await getAtendimentosBiDashboard({
    estabelecimentoId: input.estabelecimentoId,
    convenio: input.convenioFiltro,
    limite: 15,
  });

  const competenciasDisp = geral.porMesEntrada
    .map((m) => normalizarCompetenciaRelatorio(m.chave))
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

  const mesEntradaRef = competenciaReferencia.replace("/", "-");
  const mesEntradaComp = competenciaComparacao ? competenciaComparacao.replace("/", "-") : null;

  const [atu, ant] = await Promise.all([
    getAtendimentosBiDashboard({
      estabelecimentoId: input.estabelecimentoId,
      mesEntrada: mesEntradaRef,
      convenio: input.convenioFiltro,
      limite: 15,
    }),
    mesEntradaComp
      ? getAtendimentosBiDashboard({
          estabelecimentoId: input.estabelecimentoId,
          mesEntrada: mesEntradaComp,
          convenio: input.convenioFiltro,
          limite: 15,
        })
      : Promise.resolve(null),
  ]);

  const mapaMes = new Map(
    geral.porMesEntrada.map((m) => [normalizarCompetenciaRelatorio(m.chave) || m.chave, m]),
  );
  const trimRows = competenciasTrimestre
    .map((c) => mapaMes.get(c))
    .filter(Boolean) as typeof geral.porMesEntrada;

  const valorEnvelhecidoAtu = atu.porPermanencia
    .filter((p) => ["31-60 DIAS", "61-90 DIAS", "90+ DIAS"].includes(p.chave))
    .reduce((acc, p) => acc + p.valor, 0);
  const valorEnvelhecidoAnt = ant
    ? ant.porPermanencia
        .filter((p) => ["31-60 DIAS", "61-90 DIAS", "90+ DIAS"].includes(p.chave))
        .reduce((acc, p) => acc + p.valor, 0)
    : null;

  const kpis = [
    construirKpiComparativo({
      chave: "valor_pendente",
      label: "Valor em Contas Pendentes",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.resumo.valor,
      valorAnterior: ant?.resumo.valor ?? null,
      valoresTrimestreAnterior: trimRows.map((t) => t.valor),
    }),
    construirKpiComparativo({
      chave: "qtd_atendimentos",
      label: "Atendimentos Pendentes",
      unidade: "INTEIRO",
      sentidoPositivo: "menor_melhor",
      valorAtual: atu.resumo.quantidade,
      valorAnterior: ant?.resumo.quantidade ?? null,
      valoresTrimestreAnterior: trimRows.map((t) => t.quantidade),
    }),
    construirKpiComparativo({
      chave: "valor_acima_30d",
      label: "Represado > 30 Dias",
      unidade: "BRL",
      sentidoPositivo: "menor_melhor",
      valorAtual: valorEnvelhecidoAtu,
      valorAnterior: valorEnvelhecidoAnt,
    }),
    construirKpiComparativo({
      chave: "sem_saida",
      label: "Valor Sem Alta / Saída",
      unidade: "BRL",
      sentidoPositivo: "informativo",
      valorAtual: atu.resumo.valorSemSaida,
      valorAnterior: ant?.resumo.valorSemSaida ?? null,
    }),
    construirKpiComparativo({
      chave: "ticket_medio",
      label: "Ticket Médio por Conta",
      unidade: "BRL",
      sentidoPositivo: "informativo",
      valorAtual: atu.resumo.ticketMedio,
      valorAnterior: ant?.resumo.ticketMedio ?? null,
    }),
  ];

  const driversEtapa = calcularDriversVariacao({
    dimensao: "Etapa da Esteira",
    atual: atu.porEtapa.map((e) => ({
      chave: e.chave,
      nome: e.chave,
      valor: e.valor,
      observacao: `${e.quantidade.toLocaleString("pt-BR")} contas`,
    })),
    anterior: ant
      ? ant.porEtapa.map((e) => ({ chave: e.chave, nome: e.chave, valor: e.valor }))
      : null,
  });

  const driversConv = calcularDriversVariacao({
    dimensao: "Convênio (Valor Pendente)",
    atual: atu.porConvenio.map((c) => ({
      chave: c.chave,
      nome: c.chave,
      valor: c.valor,
      observacao: `${c.quantidade.toLocaleString("pt-BR")} contas`,
    })),
    anterior: ant
      ? ant.porConvenio.map((c) => ({ chave: c.chave, nome: c.chave, valor: c.valor }))
      : null,
  });

  return {
    tipo: "atendimentos_bi",
    titulo: def.titulo,
    subtitulo: def.subtitulo,
    estabelecimentoId: input.estabelecimentoId,
    estabelecimentoNome,
    fonteDadosLabel: "BI de Atendimentos Unificados (Contas Ativas Sem Título)",
    competenciaReferencia,
    competenciaComparacao,
    competenciasDisponiveis: competenciasDisp,
    geradoEmIso: new Date().toISOString(),
    kpis,
    maioresAltas: driversEtapa.maioresAltas,
    maioresQuedas: driversEtapa.maioresQuedas,
    rankingPrincipal: driversEtapa.rankingAtual,
    rankingSecundario: driversConv.rankingAtual,
    serieHistorica: [...geral.porMesEntrada]
      .sort((a, b) => a.chave.localeCompare(b.chave))
      .slice(-12)
      .map((m) => ({
        competencia: normalizarCompetenciaRelatorio(m.chave) || m.chave,
        competenciaLabel: formatarCompetenciaPtBr(m.chave),
        metricaPrincipal: m.valor,
        metricaSecundaria: m.quantidade,
      })),
    notasMetodologicas: [
      geral.metodologia.privacidade,
      geral.metodologia.pendencia,
      ...(notaComparacao ? [notaComparacao] : []),
    ],
  };
}

/**
 * 11) Estrutura de Custos & Tabelas (`custos_bi`)
 */
export async function coletarSnapshotCustosBi(
  input: ParametrosGeracaoRelatorio,
): Promise<SnapshotVariacaoRelatorio> {
  const def = CATALOGO_RELATORIOS_INTELIGENTES.custos_bi;
  const estabelecimentoNome = await obterNomeEstabelecimentoSeguro(input.estabelecimentoId);
  const SAMARITANO_ID = 2280016;

  if (input.estabelecimentoId === SAMARITANO_ID) {
    const resSam = await buscarCustosPorConvenioSamaritano(input.estabelecimentoId, {
      convenio: input.convenioFiltro,
    });
    const competenciasDisp = (resSam.competenciasDisponiveis || [])
      .map((c: string) => normalizarCompetenciaRelatorio(c))
      .filter(Boolean) as string[];

    const { competenciaReferencia, competenciaComparacao } = resolverCompetenciasAlvo(
      competenciasDisp,
      input.competenciaReferencia,
      input.competenciaComparacao,
    );

    const [atu, ant] = await Promise.all([
      buscarCustosPorConvenioSamaritano(input.estabelecimentoId, {
        competencia: competenciaReferencia,
        convenio: input.convenioFiltro,
      }),
      competenciaComparacao
        ? buscarCustosPorConvenioSamaritano(input.estabelecimentoId, {
            competencia: competenciaComparacao,
            convenio: input.convenioFiltro,
          })
        : Promise.resolve(null),
    ]);

    const totAtu = atu.kpis;
    const totAnt = ant?.kpis ?? null;

    const kpis = [
      construirKpiComparativo({
        chave: "total_cobrado",
        label: "Receita Cobrada (Itens Custeados)",
        unidade: "BRL",
        sentidoPositivo: "maior_melhor",
        valorAtual: Number(totAtu.valorFaturadoTotal || 0),
        valorAnterior: totAnt ? Number(totAnt.valorFaturadoTotal || 0) : null,
      }),
      construirKpiComparativo({
        chave: "total_custo",
        label: "Custo Total Apurado",
        unidade: "BRL",
        sentidoPositivo: "menor_melhor",
        valorAtual: Number(totAtu.custoTotal || 0),
        valorAnterior: totAnt ? Number(totAnt.custoTotal || 0) : null,
      }),
      construirKpiComparativo({
        chave: "margem_bruta",
        label: "Margem Bruta (R$)",
        unidade: "BRL",
        sentidoPositivo: "maior_melhor",
        valorAtual: Number(totAtu.margemTotal || 0),
        valorAnterior: totAnt ? Number(totAnt.margemTotal || 0) : null,
      }),
      construirKpiComparativo({
        chave: "margem_pct",
        label: "Margem Percentual (%)",
        unidade: "PERCENT",
        sentidoPositivo: "maior_melhor",
        valorAtual: Number(totAtu.margemMediaPercent || 0),
        valorAnterior: totAnt ? Number(totAnt.margemMediaPercent || 0) : null,
      }),
    ];

    const driversConv = calcularDriversVariacao({
      dimensao: "Convênio (Custo Total)",
      atual: (atu.resumoPorConvenio || []).map((c) => ({
        chave: String(c.convenio || "Convênio"),
        nome: String(c.convenio || "Convênio"),
        valor: Number(c.totalCusto || 0),
        taxaSecundariaPct: Number(c.margemPercent || 0),
        observacao: `Margem: ${Number(c.margemPercent || 0).toFixed(1)}%`,
      })),
      anterior: ant
        ? (ant.resumoPorConvenio || []).map((c) => ({
            chave: String(c.convenio || "Convênio"),
            nome: String(c.convenio || "Convênio"),
            valor: Number(c.totalCusto || 0),
          }))
        : null,
    });

    return {
      tipo: "custos_bi",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: "Custos por Convênio & Margem Operacional",
      competenciaReferencia,
      competenciaComparacao,
      competenciasDisponiveis: competenciasDisp,
      geradoEmIso: new Date().toISOString(),
      kpis,
      maioresAltas: driversConv.maioresAltas,
      maioresQuedas: driversConv.maioresQuedas,
      rankingPrincipal: driversConv.rankingAtual,
      rankingSecundario: [],
      serieHistorica: [],
      notasMetodologicas: ["Apuração direta de receita cobrada versus custo de insumos por convênio."],
    };
  }

  if (input.convenioFiltro) throw new Error("Recorte por convênio indisponível no catálogo consolidado de custos desta unidade. Fluxo bloqueado (F04).");

  // Demais unidades: Dashboard de Custos (Cache Local / Tabelas MatMed)
  const hoje = new Date();
  const compAtual = `${hoje.getFullYear()}/${String(hoje.getMonth() + 1).padStart(2, "0")}`;

  try {
    const metricas = await buscarMetricasCustosDashboard(input.estabelecimentoId);
    const spreadMedioPct =
      metricas.custoMedioEstoque > 0
        ? Number(
            (
              ((metricas.valorMedioMM - metricas.custoMedioEstoque) /
                metricas.custoMedioEstoque) *
              100
            ).toFixed(2),
          )
        : 0;

    const kpis = [
      construirKpiComparativo({
        chave: "total_produtos",
        label: "Itens Mat/Med Mapeados",
        unidade: "INTEIRO",
        sentidoPositivo: "informativo",
        valorAtual: metricas.totalProdutos,
      }),
      construirKpiComparativo({
        chave: "custo_medio_estoque",
        label: "Custo Médio de Estoque",
        unidade: "BRL",
        sentidoPositivo: "menor_melhor",
        valorAtual: metricas.custoMedioEstoque,
      }),
      construirKpiComparativo({
        chave: "valor_medio_fatura",
        label: "Valor Médio Tabela MM",
        unidade: "BRL",
        sentidoPositivo: "maior_melhor",
        valorAtual: metricas.valorMedioMM,
      }),
      construirKpiComparativo({
        chave: "spread_medio",
        label: "Spread Médio Tabela vs Estoque",
        unidade: "PERCENT",
        sentidoPositivo: "maior_melhor",
        valorAtual: spreadMedioPct,
      }),
    ];

    const rankingEstoque = metricas.topCustoEstoque.slice(0, 10).map((p) => ({
      dimensao: "Produto (Maior Custo Estoque)",
      chave: p.codprod,
      nome: `${p.codprod} — ${p.descricao}`,
      valorAtual: Number(p.custoEstoque || 0),
      valorAnterior: null,
      deltaAbsoluto: null,
      deltaPercentual: null,
      participacaoAtualPct: 0,
      observacao: p.tipoprod,
    }));

    const rankingTabelas = metricas.porTabelaPreco.slice(0, 10).map((t) => ({
      dimensao: "Tabela de Preço",
      chave: t.codigo,
      nome: `${t.codigo} — ${t.nome}`,
      valorAtual: Number(t.total || 0),
      valorAnterior: null,
      deltaAbsoluto: null,
      deltaPercentual: null,
      participacaoAtualPct: 0,
      observacao: "Produtos vinculados",
    }));

    return {
      tipo: "custos_bi",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: `Catálogo de Custos (${metricas.fonte === "cache_local" ? "Cache Sincronizado" : "Base Integrada"})`,
      competenciaReferencia: compAtual,
      competenciaComparacao: null,
      competenciasDisponiveis: [compAtual],
      geradoEmIso: new Date().toISOString(),
      kpis,
      maioresAltas: [],
      maioresQuedas: [],
      rankingPrincipal: rankingEstoque,
      rankingSecundario: rankingTabelas,
      serieHistorica: [],
      notasMetodologicas: [
        "Posicionamento consolidado de custos de estoque frente aos valores praticados nas tabelas de faturamento.",
      ],
    };
  } catch {
    return {
      tipo: "custos_bi",
      titulo: def.titulo,
      subtitulo: def.subtitulo,
      estabelecimentoId: input.estabelecimentoId,
      estabelecimentoNome,
      fonteDadosLabel: "Catálogo de Custos Hospitalares",
      competenciaReferencia: compAtual,
      competenciaComparacao: null,
      competenciasDisponiveis: [compAtual],
      geradoEmIso: new Date().toISOString(),
      kpis: [],
      maioresAltas: [],
      maioresQuedas: [],
      rankingPrincipal: [],
      rankingSecundario: [],
      serieHistorica: [],
      notasMetodologicas: [
        "Nenhum cache de custos sincronizado encontrado para este estabelecimento no período.",
      ],
    };
  }
}

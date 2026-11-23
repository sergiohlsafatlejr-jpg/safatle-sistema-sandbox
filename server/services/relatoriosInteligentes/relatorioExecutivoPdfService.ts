import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  DEFAULT_BI_CLIENT_CONFIG,
  resolveBiThemePalette,
  type BiClientConfig,
} from "../../../shared/biPersonalizadoConfig";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  formatarCompetenciaPtBr,
  formatarDeltaKpiPtBr,
  formatarValorMetricaPtBr,
  type RelatorioInteligenteCompleto,
  type SnapshotVariacaoRelatorio,
} from "../../../shared/relatoriosInteligentes";
import { obterConfiguracaoBiCliente } from "../../painelBiPersonalizadoService";

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizarLogoUrlSegura(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function extrairHexSeguro(corCss: string | undefined, padraoHex: string): string {
  if (!corCss) return padraoHex;
  const m = /#[0-9a-fA-F]{6}/.exec(corCss);
  return m ? m[0] : padraoHex;
}

function hexParaRgb(hex: string): [number, number, number] {
  const limpo = hex.replace("#", "");
  if (limpo.length !== 6) return [15, 33, 61];
  return [
    parseInt(limpo.slice(0, 2), 16),
    parseInt(limpo.slice(2, 4), 16),
    parseInt(limpo.slice(4, 6), 16),
  ];
}

export function gerarNomeArquivoPdfRelatorio(snapshot: SnapshotVariacaoRelatorio): string {
  const def = CATALOGO_RELATORIOS_INTELIGENTES[snapshot.tipo];
  const slugTitulo = (def?.tituloCurto || snapshot.tipo)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  const slugHosp = snapshot.estabelecimentoNome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 36);
  const compSlug = snapshot.competenciaReferencia.replace(/[^0-9]+/g, "-");
  return `Safatle_${slugTitulo}_${slugHosp || snapshot.estabelecimentoId}_${compSlug}.pdf`;
}

export function construirHtmlExecutivoRelatorio(
  relatorio: RelatorioInteligenteCompleto,
  biConfig: BiClientConfig,
): string {
  const { snapshot, feedback } = relatorio;
  const palette = resolveBiThemePalette(biConfig);
  const corPrimaria = extrairHexSeguro(palette.tableHeaderBg, "#0f213d");
  const corDestaque = extrairHexSeguro(palette.accentColor, "#e87a1e");
  const nomeHospital = biConfig.nomeExibicao?.trim() || snapshot.estabelecimentoNome;
  const rodape = biConfig.rodapeTexto?.trim() || "PORTAL SAFATLE — INTELIGÊNCIA DO CICLO DA RECEITA";
  const logoSegura = sanitizarLogoUrlSegura(biConfig.logoUrl);

  const refFmt = formatarCompetenciaPtBr(snapshot.competenciaReferencia);
  const compFmt = snapshot.competenciaComparacao
    ? formatarCompetenciaPtBr(snapshot.competenciaComparacao)
    : "Sem base anterior";
  const dataGeracao = new Date(snapshot.geradoEmIso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
  });

  const kpisHtml = snapshot.kpis
    .map((k) => {
      const badgeClass =
        k.avaliacao === "positivo"
          ? "badge-pos"
          : k.avaliacao === "atencao"
            ? "badge-neg"
            : "badge-neu";
      const seta = k.tendencia === "alta" ? "▲" : k.tendencia === "queda" ? "▼" : "•";
      const antTxt =
        k.valorAnterior !== null
          ? `Ant: ${escapeHtml(formatarValorMetricaPtBr(k.valorAnterior, k.unidade))}`
          : "Base inicial";
      const medTxt =
        k.media3Meses !== null
          ? ` | Méd. 3M: ${escapeHtml(formatarValorMetricaPtBr(k.media3Meses, k.unidade))}`
          : "";

      return `
        <div class="kpi-card">
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-value">${escapeHtml(formatarValorMetricaPtBr(k.valorAtual, k.unidade))}</div>
          <div class="kpi-delta-row">
            <span class="badge ${badgeClass}">${seta} ${escapeHtml(formatarDeltaKpiPtBr(k))}</span>
          </div>
          <div class="kpi-sub">${antTxt}${medTxt}</div>
        </div>
      `;
    })
    .join("");

  const positivosHtml = feedback.destaquesPositivos
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");
  const atencaoHtml = feedback.pontosAtencao
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");

  const driversHtml =
    feedback.driversExplicados.length > 0
      ? `
      <div class="section">
        <div class="section-title">Principais Vetores de Variação (Drivers do Mês)</div>
        <table>
          <thead>
            <tr>
              <th style="width:16%">Dimensão</th>
              <th style="width:26%">Item / Operadora / Setor</th>
              <th style="width:28%">Impacto Mensurado</th>
              <th style="width:30%">Diagnóstico & Orientação</th>
            </tr>
          </thead>
          <tbody>
            ${feedback.driversExplicados
              .map(
                (d) => `
              <tr>
                <td><strong>${escapeHtml(d.dimensao)}</strong></td>
                <td>${escapeHtml(d.item)}</td>
                <td>${escapeHtml(d.impactoResumo)}</td>
                <td>${escapeHtml(d.causaOuAcaoSugerida)}</td>
              </tr>`,
              )
              .join("")}
          </tbody>
        </table>
      </div>`
      : "";

  const planoAcaoHtml =
    feedback.planoAcao.length > 0
      ? `
      <div class="section">
        <div class="section-title">Plano de Ação Executivo Priorizado</div>
        <table>
          <thead>
            <tr>
              <th style="width:12%">Prioridade</th>
              <th style="width:22%">Área Responsável</th>
              <th style="width:48%">Ação Recomendada</th>
              <th style="width:18%; text-align:right">Impacto Estimado</th>
            </tr>
          </thead>
          <tbody>
            ${feedback.planoAcao
              .map((a) => {
                const prioClass =
                  a.prioridade === "ALTA"
                    ? "prio-alta"
                    : a.prioridade === "MEDIA"
                      ? "prio-media"
                      : "prio-mon";
                const impTxt =
                  a.impactoEstimadoBrl !== null
                    ? formatarValorMetricaPtBr(a.impactoEstimadoBrl, "BRL")
                    : "Qualitativo";
                return `
                  <tr>
                    <td><span class="prio ${prioClass}">${escapeHtml(a.prioridade)}</span></td>
                    <td><strong>${escapeHtml(a.area)}</strong></td>
                    <td>${escapeHtml(a.acao)}</td>
                    <td style="text-align:right; font-weight:600">${escapeHtml(impTxt)}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
      : "";

  const capitulosHtml =
    snapshot.capitulosConsolidados && snapshot.capitulosConsolidados.length > 0
      ? `
      <div class="section">
        <div class="section-title">Capítulos Setoriais Consolidados (Book Mensal)</div>
        ${snapshot.capitulosConsolidados
          .map(
            (cap) => `
          <div class="chapter-box">
            <div class="chapter-header">${escapeHtml(cap.titulo)}</div>
            <div class="chapter-summary">${escapeHtml(cap.sinteseDeterministica)}</div>
          </div>`,
          )
          .join("")}
      </div>`
      : "";

  const rankingHtml =
    snapshot.rankingPrincipal.length > 0
      ? `
      <div class="section">
        <div class="section-title">Ranking de Representatividade no Período (${escapeHtml(refFmt)})</div>
        <table>
          <thead>
            <tr>
              <th>Dimensão</th>
              <th>Descrição</th>
              <th style="text-align:right">Valor Atual</th>
              <th style="text-align:right">Variação Mês</th>
              <th style="text-align:right">Part. %</th>
            </tr>
          </thead>
          <tbody>
            ${snapshot.rankingPrincipal
              .slice(0, 8)
              .map((r) => {
                const varTxt =
                  r.deltaAbsoluto !== null
                    ? `${r.deltaAbsoluto > 0 ? "+" : ""}${formatarValorMetricaPtBr(r.deltaAbsoluto, "BRL")}`
                    : "-";
                return `
                  <tr>
                    <td>${escapeHtml(r.dimensao)}</td>
                    <td><strong>${escapeHtml(r.nome)}</strong></td>
                    <td style="text-align:right">${escapeHtml(formatarValorMetricaPtBr(r.valorAtual, "BRL"))}</td>
                    <td style="text-align:right">${escapeHtml(varTxt)}</td>
                    <td style="text-align:right">${r.participacaoAtualPct.toFixed(1)}%</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 11px;
      line-height: 1.45;
      padding: 18px 22px;
    }
    .header {
      background: ${corPrimaria};
      color: #ffffff;
      padding: 18px 22px;
      border-radius: 10px;
      border-bottom: 4px solid ${corDestaque};
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
    }
    .header-left h1 {
      font-size: 17px;
      font-weight: 700;
      margin-bottom: 3px;
      letter-spacing: -0.2px;
    }
    .header-left .hosp {
      font-size: 13px;
      color: #e2e8f0;
      font-weight: 600;
    }
    .header-left .sub {
      font-size: 10px;
      color: #cbd5e1;
      margin-top: 3px;
    }
    .header-right {
      text-align: right;
    }
    .header-logo {
      max-height: 42px;
      max-width: 140px;
      object-fit: contain;
      background: #ffffff;
      padding: 4px 8px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .comp-pill {
      display: inline-block;
      background: ${corDestaque};
      color: #ffffff;
      font-weight: 700;
      font-size: 10.5px;
      padding: 4px 10px;
      border-radius: 999px;
    }
    .meta-line {
      font-size: 9px;
      color: #cbd5e1;
      margin-top: 4px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin-bottom: 16px;
    }
    .kpi-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-left: 4px solid ${corPrimaria};
      border-radius: 8px;
      padding: 10px 12px;
      break-inside: avoid;
    }
    .kpi-label {
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: #475569;
      font-weight: 700;
    }
    .kpi-value {
      font-size: 15.5px;
      font-weight: 800;
      color: #0f172a;
      margin: 3px 0 5px 0;
    }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 9.5px;
      font-weight: 700;
    }
    .badge-pos { background: #dcfce7; color: #166534; }
    .badge-neg { background: #fee2e2; color: #991b1b; }
    .badge-neu { background: #e2e8f0; color: #334155; }
    .kpi-sub {
      font-size: 9px;
      color: #64748b;
      margin-top: 4px;
    }
    .exec-box {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 14px;
      break-inside: avoid;
    }
    .exec-box h2 {
      font-size: 12px;
      color: ${corPrimaria};
      margin-bottom: 5px;
      text-transform: uppercase;
      letter-spacing: 0.4px;
    }
    .exec-box p {
      font-size: 11px;
      color: #1e293b;
      margin-bottom: 6px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-bottom: 14px;
    }
    .list-card {
      border-radius: 8px;
      padding: 10px 12px;
      break-inside: avoid;
    }
    .list-pos { background: #f0fdf4; border: 1px solid #bbf7d0; }
    .list-neg { background: #fef2f2; border: 1px solid #fecaca; }
    .list-card h3 {
      font-size: 11px;
      margin-bottom: 6px;
      font-weight: 700;
    }
    .list-pos h3 { color: #166534; }
    .list-neg h3 { color: #991b1b; }
    .list-card ul { padding-left: 15px; }
    .list-card li { margin-bottom: 4px; font-size: 10.5px; color: #1e293b; }
    .section { margin-bottom: 15px; break-inside: avoid; }
    .section-title {
      font-size: 11.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.4px;
      color: ${corPrimaria};
      border-bottom: 2px solid ${corDestaque};
      padding-bottom: 4px;
      margin-bottom: 8px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
    }
    th {
      background: ${corPrimaria};
      color: #ffffff;
      text-align: left;
      padding: 6px 8px;
      font-weight: 700;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    tr:nth-child(even) td { background: #f8fafc; }
    .prio {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 9px;
      font-weight: 700;
    }
    .prio-alta { background: #fee2e2; color: #991b1b; }
    .prio-media { background: #fef3c7; color: #92400e; }
    .prio-mon { background: #e0f2fe; color: #075985; }
    .chapter-box {
      border: 1px solid #e2e8f0;
      border-left: 3px solid ${corDestaque};
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 6px;
      background: #f8fafc;
    }
    .chapter-header { font-weight: 700; color: ${corPrimaria}; font-size: 10.5px; }
    .chapter-summary { color: #334155; font-size: 10px; margin-top: 2px; }
    .footer {
      margin-top: 16px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      display: flex;
      justify-content: space-between;
      font-size: 9px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-left">
      <div class="hosp">${escapeHtml(nomeHospital)}</div>
      <h1>${escapeHtml(snapshot.titulo)}</h1>
      <div class="sub">${escapeHtml(snapshot.subtitulo)} • Fonte: ${escapeHtml(snapshot.fonteDadosLabel)}</div>
    </div>
    <div class="header-right">
      ${logoSegura ? `<img class="header-logo" src="${escapeHtml(logoSegura)}" alt="Logo" /><br/>` : ""}
      <span class="comp-pill">Ref: ${escapeHtml(refFmt)} (vs ${escapeHtml(compFmt)})</span>
      <div class="meta-line">Emitido em ${escapeHtml(dataGeracao)}</div>
    </div>
  </div>

  <div class="kpi-grid">
    ${kpisHtml}
  </div>

  <div class="exec-box">
    <h2>Diagnóstico Executivo (${feedback.geradoPorIA ? "Síntese Assistida por IA Auditada" : "Síntese Determinística"})</h2>
    <p>${escapeHtml(feedback.resumoExecutivo)}</p>
    <p style="color:#475569; font-size:10px; margin-bottom:0">${escapeHtml(feedback.analiseVariacoesMes)}</p>
  </div>

  <div class="two-col">
    <div class="list-card list-pos">
      <h3>Destaques Positivos</h3>
      <ul>${positivosHtml}</ul>
    </div>
    <div class="list-card list-neg">
      <h3>Pontos de Atenção</h3>
      <ul>${atencaoHtml}</ul>
    </div>
  </div>

  ${planoAcaoHtml}
  ${driversHtml}
  ${capitulosHtml}
  ${rankingHtml}

  <div class="footer">
    <span>${escapeHtml(rodape)}</span>
    <span>Documento Confidencial • Uso Exclusivo da Gestão Hospitalar</span>
  </div>
</body>
</html>`;
}

function renderizarPdfFallbackJsPdf(
  relatorio: RelatorioInteligenteCompleto,
  biConfig: BiClientConfig,
): Buffer {
  const { snapshot, feedback } = relatorio;
  const palette = resolveBiThemePalette(biConfig);
  const rgbPrimaria = hexParaRgb(extrairHexSeguro(palette.tableHeaderBg, "#0f213d"));
  const rgbDestaque = hexParaRgb(extrairHexSeguro(palette.accentColor, "#e87a1e"));
  const nomeHospital = biConfig.nomeExibicao?.trim() || snapshot.estabelecimentoNome;
  const refFmt = formatarCompetenciaPtBr(snapshot.competenciaReferencia);
  const compFmt = snapshot.competenciaComparacao
    ? formatarCompetenciaPtBr(snapshot.competenciaComparacao)
    : "Sem base anterior";

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const larguraUtil = 182;

  // Cabeçalho Institucional
  doc.setFillColor(...rgbPrimaria);
  doc.rect(14, 12, larguraUtil, 26, "F");
  doc.setFillColor(...rgbDestaque);
  doc.rect(14, 37, larguraUtil, 1.5, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text(nomeHospital.slice(0, 65), 18, 19);
  doc.setFontSize(13);
  doc.text(snapshot.titulo.slice(0, 65), 18, 26);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Competencia: ${refFmt} (vs ${compFmt}) | Fonte: ${snapshot.fonteDadosLabel}`, 18, 33);

  let cursorY = 45;

  // Tabela de KPIs
  if (snapshot.kpis.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [["Indicador", "Valor Atual", "Mes Anterior", "Media 3M", "Variacao"]],
      body: snapshot.kpis.map((k) => [
        k.label,
        formatarValorMetricaPtBr(k.valorAtual, k.unidade),
        k.valorAnterior !== null ? formatarValorMetricaPtBr(k.valorAnterior, k.unidade) : "-",
        k.media3Meses !== null ? formatarValorMetricaPtBr(k.media3Meses, k.unidade) : "-",
        formatarDeltaKpiPtBr(k),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: rgbPrimaria, textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
    cursorY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || cursorY) + 6;
  }

  // Resumo Executivo
  doc.setTextColor(...rgbPrimaria);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("Diagnostico Executivo", 14, cursorY);
  cursorY += 5;

  doc.setTextColor(30, 41, 59);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const linhasResumo = doc.splitTextToSize(feedback.resumoExecutivo, larguraUtil);
  doc.text(linhasResumo, 14, cursorY);
  cursorY += linhasResumo.length * 4.3 + 3;

  const linhasVar = doc.splitTextToSize(feedback.analiseVariacoesMes, larguraUtil);
  doc.text(linhasVar, 14, cursorY);
  cursorY += linhasVar.length * 4.3 + 5;

  // Destaques e Pontos de Atenção
  autoTable(doc, {
    startY: cursorY,
    head: [["Destaques Positivos", "Pontos de Atencao"]],
    body: Array.from({
      length: Math.max(feedback.destaquesPositivos.length, feedback.pontosAtencao.length),
    }).map((_, idx) => [
      feedback.destaquesPositivos[idx] ? `• ${feedback.destaquesPositivos[idx]}` : "",
      feedback.pontosAtencao[idx] ? `• ${feedback.pontosAtencao[idx]}` : "",
    ]),
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: rgbPrimaria, textColor: [255, 255, 255] },
    margin: { left: 14, right: 14 },
  });
  cursorY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || cursorY) + 6;

  // Plano de Ação
  if (feedback.planoAcao.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [["Prioridade", "Area", "Acao Recomendada", "Impacto Est."]],
      body: feedback.planoAcao.map((a) => [
        a.prioridade,
        a.area,
        a.acao,
        a.impactoEstimadoBrl !== null
          ? formatarValorMetricaPtBr(a.impactoEstimadoBrl, "BRL")
          : "Qualitativo",
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: rgbPrimaria, textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
    cursorY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || cursorY) + 6;
  }

  // Capítulos do Book Consolidado
  if (snapshot.capitulosConsolidados && snapshot.capitulosConsolidados.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [["Capitulo Consolidado", "Sintese do Periodo"]],
      body: snapshot.capitulosConsolidados.map((c) => [c.titulo, c.sinteseDeterministica]),
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: rgbPrimaria, textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
    cursorY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || cursorY) + 6;
  }

  // Ranking Principal
  if (snapshot.rankingPrincipal.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      head: [["Dimensao", "Item", "Valor Atual", "Variacao", "Part. %"]],
      body: snapshot.rankingPrincipal.slice(0, 8).map((r) => [
        r.dimensao,
        r.nome,
        formatarValorMetricaPtBr(r.valorAtual, "BRL"),
        r.deltaAbsoluto !== null ? formatarValorMetricaPtBr(r.deltaAbsoluto, "BRL") : "-",
        `${r.participacaoAtualPct.toFixed(1)}%`,
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: rgbPrimaria, textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
  }

  const arrayBuffer = doc.output("arraybuffer");
  return Buffer.from(arrayBuffer);
}

/**
 * Renderiza o PDF Executivo Corporativo do relatório inteligente utilizando
 * a identidade visual do estabelecimento (`estabelecimento_bi_personalizado`).
 * Tenta renderização HTML fiel via Puppeteer e faz fallback automático para jsPDF caso Chromium não esteja disponível.
 */
export async function renderizarPdfRelatorioInteligente(
  relatorio: RelatorioInteligenteCompleto,
): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
  let biConfig: BiClientConfig = DEFAULT_BI_CLIENT_CONFIG;
  try {
    biConfig = await obterConfiguracaoBiCliente(relatorio.snapshot.estabelecimentoId);
  } catch {
    biConfig = DEFAULT_BI_CLIENT_CONFIG;
  }

  const fileName = gerarNomeArquivoPdfRelatorio(relatorio.snapshot);
  const html = construirHtmlExecutivoRelatorio(relatorio, biConfig);

  if (process.env.VITEST !== "true") {
    let browser: Awaited<ReturnType<typeof import("puppeteer")["default"]["launch"]>> | null = null;
    try {
      const puppeteer = (await import("puppeteer")).default;
      browser = await puppeteer.launch({
        headless: true,
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
      });
      const page = await browser.newPage();
      await page.setRequestInterception(true);
      page.on("request", (req) => {
        const url = req.url();
        if (url === "about:blank" || url.startsWith("data:image/")) {
          req.continue();
          return;
        }
        // Permite apenas imagens HTTPS externas já validadas (logo do hospital)
        if (req.resourceType() === "image" && sanitizarLogoUrlSegura(url)) {
          req.continue();
          return;
        }
        req.abort();
      });

      await page.setContent(html, { waitUntil: "load", timeout: 15_000 });
      const pdfBytes = await page.pdf({
        format: "A4",
        printBackground: true,
        margin: { top: "10mm", right: "8mm", bottom: "12mm", left: "8mm" },
      });
      return {
        buffer: Buffer.from(pdfBytes),
        fileName,
        mimeType: "application/pdf",
      };
    } catch (err) {
      console.warn(
        "[RelatorioExecutivoPdf] Fallback jsPDF acionado:",
        (err as Error)?.message || err,
      );
    } finally {
      if (browser) {
        await browser.close().catch(() => undefined);
      }
    }
  }

  const fallbackBuffer = renderizarPdfFallbackJsPdf(relatorio, biConfig);
  return {
    buffer: fallbackBuffer,
    fileName,
    mimeType: "application/pdf",
  };
}

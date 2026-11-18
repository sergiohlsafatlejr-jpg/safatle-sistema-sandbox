import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import {
  SETORES_LABELS_REUNIAO,
  STATUS_SETOR_LABELS_REUNIAO,
  type ContaDemandaReuniaoItem,
  type MetaUsuarioReuniao,
  type RelatorioConsolidadoReuniao,
  type RelatorioIndividualReuniao,
} from "@shared/fabricaReuniaoMatinal";

function fmtBrl(valor: number): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function fmtDataBr(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "-");
}

function labelStatusRitmo(status: MetaUsuarioReuniao["statusRitmo"]): string {
  switch (status) {
    case "batida":
      return "Meta Batida";
    case "no_ritmo":
      return "No Ritmo";
    case "atencao":
      return "Atenção";
    case "atrasada":
      return "Atrasada";
    default:
      return "Sem Meta";
  }
}

function descreverRiscoConta(c: ContaDemandaReuniaoItem): string {
  const flags: string[] = [];
  if (c.statusSetor === "devolvido_erro") flags.push("Devolvida c/ Erro");
  if (c.guiaVencida25Dias) flags.push(`Guia >25d (${c.diasDesdeAlta}d)`);
  else if (c.guiaEmAlertaPreventivo) flags.push(`Alerta Guia (${c.diasDesdeAlta}d)`);
  if (c.prazoFaturamento60hEstourado) flags.push(`SLA >60h (${c.horasDesdeChegadaSafatle}h)`);
  else if (c.prazoFaturamento60hEmAlerta) flags.push(`Alerta 48h (${c.horasDesdeChegadaSafatle}h)`);
  if (c.paradaCriticaNoSetor) flags.push(`Parada ${c.tempoParadoSetorFormatado}`);
  else if (c.paradaNoSetor) flags.push(`Parada ${c.tempoParadoSetorFormatado}`);
  return flags.join(" | ") || STATUS_SETOR_LABELS_REUNIAO[c.statusSetor] || c.statusSetor;
}

function desenharCabecalho(
  doc: jsPDF,
  titulo: string,
  subtitulo: string,
  dataReferencia: string
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 24, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(titulo, margin, 10);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(subtitulo, margin, 17);
  doc.text(`Ref.: ${fmtDataBr(dataReferencia)}`, pageWidth - margin, 10, { align: "right" });
  doc.text(`Gerado: ${new Date().toLocaleString("pt-BR")}`, pageWidth - margin, 17, {
    align: "right",
  });
}

function adicionarRodapePaginas(doc: jsPDF) {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(210, 214, 220);
    doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10);
    doc.setFontSize(7);
    doc.setTextColor(120, 125, 135);
    doc.text(
      "Portal Safatle — Agente de Reunião Matinal da Esteira de Faturamento",
      margin,
      pageHeight - 6
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - margin, pageHeight - 6, {
      align: "right",
    });
  }
}

export function gerarPdfReuniaoIndividual(relatorio: RelatorioIndividualReuniao): void {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();

  desenharCabecalho(
    doc,
    `REUNIÃO MATINAL DA ESTEIRA — ${relatorio.usuarioNome.toUpperCase()}`,
    `${relatorio.cargoSetor} • Competência ${relatorio.competencia} (${relatorio.calendario.diasUteisDecorridos}/${relatorio.calendario.diasUteisTotal} dias úteis)`,
    relatorio.dataReferencia
  );

  let y = 30;
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text(relatorio.briefingIa.manchete, margin, y);
  y += 5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const resumoLinhas = doc.splitTextToSize(relatorio.briefingIa.resumoReuniao, pageWidth - margin * 2);
  doc.text(resumoLinhas, margin, y);
  y += resumoLinhas.length * 4 + 3;

  // Bloco de indicadores + Meta
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [[
      "Minhas Atribuídas",
      "Fila do Setor",
      "Devolvidas c/ Erro",
      "Paradas >24h",
      "SLA 60h Estourado",
      "Guias >25d",
      "Valor em Risco",
      "Faturadas no Mês",
    ]],
    body: [[
      String(relatorio.resumoNumeros.minhasAtribuidas),
      String(relatorio.resumoNumeros.filaDoMeuSetor),
      String(relatorio.resumoNumeros.devolvidasComErro),
      String(relatorio.resumoNumeros.contasParadasMais24h),
      String(relatorio.resumoNumeros.sla60hEstouradas),
      String(relatorio.resumoNumeros.guiasVencidas25d),
      fmtBrl(relatorio.resumoNumeros.valorTotalEmRisco),
      `${relatorio.producaoMes.faturadas} (${fmtBrl(relatorio.producaoMes.valorFaturado)})`,
    ]],
    styles: { fontSize: 8, halign: "center" },
    headStyles: { fillColor: [30, 58, 138] },
  });
  y = (doc as any).lastAutoTable.finalY + 5;

  if (relatorio.metas.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[
        "Escopo Meta",
        "Setor",
        "Hospital",
        "Contas (Real/Meta)",
        "Valor (Real/Meta)",
        "Ritmo/Dia Útil",
        "Situação",
      ]],
      body: relatorio.metas.map((m) => [
        m.individual ? "Individual" : "Geral Setor",
        SETORES_LABELS_REUNIAO[m.setor] || m.setor,
        m.hospitalNome,
        `${m.realizadoQuantidadeContas}/${m.metaQuantidadeContas} (${m.percentualQuantidade}%)`,
        `${fmtBrl(m.realizadoValorFaturado)} / ${fmtBrl(m.metaValorFaturado)} (${m.percentualValor}%)`,
        `${m.ritmoDiarioQtdNecessario} cts | ${fmtBrl(m.ritmoDiarioValorNecessario)}`,
        labelStatusRitmo(m.statusRitmo),
      ]),
      styles: { fontSize: 7.8 },
      headStyles: { fillColor: [5, 150, 105] },
    });
    y = (doc as any).lastAutoTable.finalY + 5;
  }

  if (relatorio.briefingIa.planoAcaoDia.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [["Prioridade", "Ação Recomendada para Hoje", "Motivo / Impacto"]],
      body: relatorio.briefingIa.planoAcaoDia.map((a) => [
        a.prioridade.toUpperCase(),
        a.acao,
        a.motivo,
      ]),
      styles: { fontSize: 7.8 },
      headStyles: { fillColor: [51, 65, 85] },
      columnStyles: { 0: { cellWidth: 26, fontStyle: "bold" } },
    });
    y = (doc as any).lastAutoTable.finalY + 5;
  }

  const contasCriticasMapa = new Map<number, ContaDemandaReuniaoItem>();
  for (const c of [
    ...relatorio.demandas.devolvidasErro,
    ...relatorio.demandas.contasParadas,
    ...relatorio.demandas.atribuidasAoUsuario,
  ]) {
    contasCriticasMapa.set(c.id, c);
  }
  const contasTabela = [...contasCriticasMapa.values()].slice(0, 60);

  if (contasTabela.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[
        "Conta",
        "Paciente",
        "Hospital",
        "Convênio",
        "Setor",
        "Parado no Setor",
        "Alertas / Situação",
        "Valor",
      ]],
      body: contasTabela.map((c) => [
        `#${c.id}${c.numeroGuia ? `\nG:${c.numeroGuia}` : ""}`,
        c.nomePaciente,
        c.hospitalNome,
        c.convenioNome,
        SETORES_LABELS_REUNIAO[c.setorAtual] || c.setorAtual,
        c.tempoParadoSetorFormatado,
        descreverRiscoConta(c),
        fmtBrl(c.valorFaturado),
      ]),
      styles: { fontSize: 7.3 },
      headStyles: { fillColor: [185, 28, 28] },
    });
  }

  adicionarRodapePaginas(doc);
  const slugNome = relatorio.usuarioNome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .slice(0, 28);
  doc.save(`Reuniao_Matinal_${slugNome}_${relatorio.dataReferencia}.pdf`);
}

export function gerarPdfReuniaoConsolidada(relatorio: RelatorioConsolidadoReuniao): void {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();

  desenharCabecalho(
    doc,
    "REUNIÃO MATINAL DA ESTEIRA DE FATURAMENTO — VISÃO CONSOLIDADA",
    `Competência ${relatorio.competencia} • ${relatorio.calendario.diasUteisDecorridos}/${relatorio.calendario.diasUteisTotal} dias úteis (restam ${relatorio.calendario.diasUteisRestantes})`,
    relatorio.dataReferencia
  );

  let y = 30;
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text(relatorio.briefingIa.manchete, margin, y);
  y += 5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const resumoLinhas = doc.splitTextToSize(relatorio.briefingIa.resumoReuniao, pageWidth - margin * 2);
  doc.text(resumoLinhas, margin, y);
  y += resumoLinhas.length * 4 + 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [[
      "Contas Ativas",
      "Valor na Esteira",
      "Sem Responsável",
      "Devolvidas c/ Erro",
      "Paradas >24h",
      "SLA >60h",
      "Guias >25d",
      "Faturado no Mês",
    ]],
    body: [[
      String(relatorio.resumoGeral.totalContasAtivasEsteira),
      fmtBrl(relatorio.resumoGeral.valorAtivoEsteira),
      String(relatorio.resumoGeral.totalFilaSemResponsavel),
      String(relatorio.resumoGeral.totalDevolvidasErro),
      String(relatorio.resumoGeral.totalParadasMais24h),
      String(relatorio.resumoGeral.totalSla60hEstouradas),
      String(relatorio.resumoGeral.totalGuiasVencidas25d),
      `${relatorio.resumoGeral.totalFaturadasMes} (${fmtBrl(relatorio.resumoGeral.valorFaturadoMes)})`,
    ]],
    styles: { fontSize: 8, halign: "center" },
    headStyles: { fillColor: [15, 23, 42] },
  });
  y = (doc as any).lastAutoTable.finalY + 5;

  if (relatorio.porSetor.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[
        "Setor",
        "Total",
        "Fila",
        "Em Curso",
        "Devolvidas",
        "Paradas >24h",
        "SLA >60h",
        "Guias >25d",
        "Média Horas",
        "Valor",
      ]],
      body: relatorio.porSetor.map((s) => [
        s.label,
        String(s.totalContas),
        String(s.emFila),
        String(s.emAndamento),
        String(s.devolvidasErro),
        String(s.paradasMais24h),
        String(s.sla60hEstouradas),
        String(s.guiasVencidas25d),
        `${s.mediaHorasNoSetor}h`,
        fmtBrl(s.valorTotal),
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [30, 58, 138] },
    });
    y = (doc as any).lastAutoTable.finalY + 5;
  }

  if (relatorio.colaboradores.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[
        "Colaborador",
        "Cargo",
        "Em Posse",
        "Fila Setor",
        "Devolvidas",
        "Paradas >24h",
        "Prazos Críticos",
        "Produzido Mês",
        "Meta",
      ]],
      body: relatorio.colaboradores.map((c) => [
        c.usuarioNome,
        c.cargoSetor,
        String(c.demandasAtribuidas),
        String(c.filaDisponivelSetor),
        String(c.devolvidasErro),
        String(c.contasParadas),
        String(c.alertasPrazoCriticos),
        `${c.produzidoContasMes} (${fmtBrl(c.produzidoValorMes)})`,
        c.metaPrincipal
          ? `${c.metaPrincipal.percentualQuantidade}% (${labelStatusRitmo(c.metaPrincipal.statusRitmo)})`
          : "Sem meta",
      ]),
      styles: { fontSize: 7.5 },
      headStyles: { fillColor: [5, 150, 105] },
    });
    y = (doc as any).lastAutoTable.finalY + 5;
  }

  if (relatorio.topContasParadasGeral.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [[
        "Conta",
        "Paciente",
        "Hospital",
        "Setor",
        "Responsável",
        "Parado",
        "Risco / Alerta",
        "Valor",
      ]],
      body: relatorio.topContasParadasGeral.slice(0, 40).map((c) => [
        `#${c.id}`,
        c.nomePaciente,
        c.hospitalNome,
        SETORES_LABELS_REUNIAO[c.setorAtual] || c.setorAtual,
        c.responsavelAtualNome || "Fila Geral",
        c.tempoParadoSetorFormatado,
        descreverRiscoConta(c),
        fmtBrl(c.valorFaturado),
      ]),
      styles: { fontSize: 7.3 },
      headStyles: { fillColor: [185, 28, 28] },
    });
  }

  adicionarRodapePaginas(doc);
  doc.save(`Reuniao_Matinal_Esteira_Consolidada_${relatorio.dataReferencia}.pdf`);
}

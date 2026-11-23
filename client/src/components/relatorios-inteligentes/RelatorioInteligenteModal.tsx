import React, { useEffect, useRef, useState } from "react";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  formatarCompetenciaPtBr,
  formatarDeltaKpiPtBr,
  formatarValorMetricaPtBr,
  normalizarCompetenciaRelatorio,
  type RelatorioInteligenteCompleto,
  type TipoRelatorioInteligente,
} from "@shared/relatoriosInteligentes";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  FileText,
  Loader2,
  Mail,
  Minus,
  RefreshCw,
  Sparkles,
  Target,
} from "lucide-react";
import { toast } from "sonner";

export interface RelatorioInteligenteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  estabelecimentoId: number;
  estabelecimentoNome?: string;
  tipoInicial: TipoRelatorioInteligente;
  competenciaInicial?: string | null;
  convenioInicial?: string | null;
  modoFonteInicial?: "AUTO" | "OFICIAL" | "WARLEINE" | "XML" | "BANCO_CSV";
  criterioPeriodoInicial?: "AUTO" | "FATURAMENTO" | "PAGAMENTO";
}

function baixarBase64ComoArquivo(base64: string, fileName: string, mimeType: string) {
  const binStr = window.atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function RelatorioInteligenteModal({
  open,
  onOpenChange,
  estabelecimentoId,
  estabelecimentoNome,
  tipoInicial,
  competenciaInicial,
  convenioInicial,
  modoFonteInicial = "AUTO",
  criterioPeriodoInicial = "AUTO",
}: RelatorioInteligenteModalProps) {
  const inicialKey = JSON.stringify([open, estabelecimentoId, tipoInicial, competenciaInicial, convenioInicial, modoFonteInicial, criterioPeriodoInicial]);
  const [selecao, setSelecao] = useState({ key: inicialKey, tipo: tipoInicial, comp: normalizarCompetenciaRelatorio(competenciaInicial) || "AUTO" });
  const tipoAtivo = selecao.key === inicialKey ? selecao.tipo : tipoInicial;
  const competenciaSelecionada = selecao.key === inicialKey ? selecao.comp : normalizarCompetenciaRelatorio(competenciaInicial) || "AUTO";
  const setTipoAtivo = (tipo: TipoRelatorioInteligente) => setSelecao({ key: inicialKey, tipo, comp: competenciaSelecionada });
  const setCompetenciaSelecionada = (comp: string) => setSelecao({ key: inicialKey, tipo: tipoAtivo, comp });
  const usuarioQuery = trpc.auth.me.useQuery(undefined, { enabled: open, staleTime: 0, refetchOnMount: "always" });
  const usuarioId = usuarioQuery.data?.id;
  const catalogoQuery = trpc.relatoriosInteligentes.catalogoPermitido.useQuery(
    { estabelecimentoId, usuarioId },
    { enabled: open && estabelecimentoId > 0 && !!usuarioId, staleTime: 0, gcTime: 0, refetchOnMount: "always" },
  );
  const relatoriosPermitidos = catalogoQuery.data?.relatorios || [];
  const autorizado = !!usuarioId && !usuarioQuery.isError && !usuarioQuery.isFetching && !catalogoQuery.isError && !catalogoQuery.isFetching &&
    catalogoQuery.data?.contextoAutorizacao.usuarioId === usuarioId && relatoriosPermitidos.some(r => r.id === tipoAtivo);
  const contextoKey = JSON.stringify([inicialKey, usuarioId, catalogoQuery.data?.contextoAutorizacao, autorizado, tipoAtivo, competenciaSelecionada]);
  const contextoRef = useRef({ key: contextoKey, open });
  contextoRef.current = { key: contextoKey, open };
  const geracaoRef = useRef(0);
  const [resultado, setResultado] = useState<{ key: string; geracao: number; dados: RelatorioInteligenteCompleto } | null>(null);
  const [pendente, setPendente] = useState<{ key: string; geracao: number } | null>(null);
  const relatorioAtual = open && autorizado && resultado?.key === contextoKey && resultado.geracao === geracaoRef.current ? resultado.dados : null;
  const gerarMutation = trpc.relatoriosInteligentes.gerar.useMutation();
  const exportarPdfMutation = trpc.relatoriosInteligentes.exportarPdf.useMutation();
  const enviarEmailMutation = trpc.relatoriosInteligentes.enviarMeuEmail.useMutation();
  const parametrosBase = (tipo: TipoRelatorioInteligente, comp: string, forcarRegeracao = false) => ({
    estabelecimentoId, tipoRelatorio: tipo,
    competenciaReferencia: comp === "AUTO" ? undefined : comp,
    convenioFiltro: convenioInicial && convenioInicial !== "all" && convenioInicial !== "todos" ? convenioInicial : undefined,
    modoFonte: modoFonteInicial, criterioPeriodo: criterioPeriodoInicial, forcarRegeracao,
  });
  const dispararGeracao = async (tipoAlvo: TipoRelatorioInteligente, compAlvo: string, forcarRegeracao = false) => {
    // Mudança de seleção é gerada pelo efeito após o render da identidade nova.
    if (tipoAlvo !== tipoAtivo || compAlvo !== competenciaSelecionada) return;
    if (!open || !autorizado || estabelecimentoId <= 0) return;
    const key = contextoKey;
    const geracao = ++geracaoRef.current;
    setResultado(null);
    setPendente({ key, geracao });
    const atual = () => contextoRef.current.open && contextoRef.current.key === key && geracaoRef.current === geracao;
    try {
      const dados = await gerarMutation.mutateAsync(parametrosBase(tipoAlvo, compAlvo, forcarRegeracao));
      if (atual() && dados.snapshot.estabelecimentoId === estabelecimentoId && dados.snapshot.tipo === tipoAlvo) setResultado({ key, geracao, dados });
    } catch (err) {
      if (atual()) { setResultado(null); toast.error(err instanceof Error ? err.message : "Falha ao gerar diagnóstico executivo."); }
    } finally {
      if (atual()) setPendente(null);
    }
  };
  useEffect(() => {
    setResultado(null);
    ++geracaoRef.current;
    if (open && autorizado) void dispararGeracao(tipoAtivo, competenciaSelecionada);
    return () => { ++geracaoRef.current; };
    // Todas as entradas e a autorização estão incluídas na identidade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contextoKey]);
  const parametrosAtuais = relatorioAtual?.idHistorico ? {
    idHistorico: relatorioAtual.idHistorico,
    ...parametrosBase(tipoAtivo, relatorioAtual.snapshot.competenciaReferencia),
    competenciaComparacao: relatorioAtual.snapshot.competenciaComparacao || undefined,
  } : null;
  const executarAcao = async (canal: "pdf" | "email") => {
    if (!parametrosAtuais || !relatorioAtual || pendente?.key === contextoKey) return;
    const key = contextoKey, geracao = geracaoRef.current;
    const atual = () => contextoRef.current.open && contextoRef.current.key === key && geracaoRef.current === geracao;
    try {
      if (canal === "pdf") {
        const arq = await exportarPdfMutation.mutateAsync(parametrosAtuais);
        if (atual()) { baixarBase64ComoArquivo(arq.base64, arq.fileName, arq.mimeType); toast.success("PDF Executivo gerado com sucesso!"); }
      } else {
        const res = await enviarEmailMutation.mutateAsync(parametrosAtuais);
        if (atual()) toast.success(`Relatório executivo enviado por e-mail para ${res.destinoMascarado}!`);
      }
    } catch (err) { if (atual()) toast.error(err instanceof Error ? err.message : "Falha na entrega do relatório."); }
  };
  const podeGerarBook = relatoriosPermitidos.some((r) => r.id === "book_fechamento_mensal");
  const competenciasOpcoes = relatorioAtual?.snapshot.competenciasDisponiveis || [];
  const carregando = pendente?.key === contextoKey;

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next) { contextoRef.current.open = false; ++geracaoRef.current; setResultado(null); }
      onOpenChange(next);
    }}>
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto p-0 gap-0 border-slate-200 bg-slate-50">
        {/* Cabeçalho Corporativo */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-teal-950 text-white px-6 py-5 rounded-t-lg border-b-4 border-amber-500">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-3 pr-6">
              <div>
                <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Central de Relatórios Inteligentes • {estabelecimentoNome || `Unidade #${estabelecimentoId}`}</span>
                </div>
                <DialogTitle className="text-lg sm:text-xl font-bold text-white mt-1">
                  {relatorioAtual?.snapshot.titulo ||
                    CATALOGO_RELATORIOS_INTELIGENTES[tipoAtivo]?.titulo}
                </DialogTitle>
                <DialogDescription className="text-slate-300 text-xs mt-0.5">
                  {relatorioAtual?.snapshot.subtitulo ||
                    CATALOGO_RELATORIOS_INTELIGENTES[tipoAtivo]?.subtitulo}
                </DialogDescription>
              </div>

              {podeGerarBook && tipoAtivo !== "book_fechamento_mensal" && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setTipoAtivo("book_fechamento_mensal");
                    dispararGeracao("book_fechamento_mensal", competenciaSelecionada, false);
                  }}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-semibold text-xs shadow-sm"
                >
                  <Crown className="h-3.5 w-3.5 mr-1.5" />
                  Gerar Book Mensal Completo
                </Button>
              )}
            </div>
          </DialogHeader>

          {/* Barra de Controles e Ações Multicanal */}
          <div className="mt-4 pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {relatoriosPermitidos.length > 1 && (
                <Select
                  value={tipoAtivo}
                  onValueChange={(val) => {
                    const novoTipo = val as TipoRelatorioInteligente;
                    setTipoAtivo(novoTipo);
                    dispararGeracao(novoTipo, competenciaSelecionada, false);
                  }}
                >
                  <SelectTrigger className="h-8 w-[220px] bg-white/10 border-white/20 text-white text-xs">
                    <SelectValue placeholder="Tipo de Relatório" />
                  </SelectTrigger>
                  <SelectContent>
                    {relatoriosPermitidos.map((r) => (
                      <SelectItem key={r.id} value={r.id} className="text-xs">
                        {r.tituloCurto}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select
                value={competenciaSelecionada}
                onValueChange={(val) => {
                  setCompetenciaSelecionada(val);
                  dispararGeracao(tipoAtivo, val, false);
                }}
              >
                <SelectTrigger className="h-8 w-[175px] bg-white/10 border-white/20 text-white text-xs">
                  <SelectValue placeholder="Competência" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="AUTO" className="text-xs">
                    Última competência
                  </SelectItem>
                  {competenciasOpcoes.map((comp) => (
                    <SelectItem key={comp} value={comp} className="text-xs">
                      {formatarCompetenciaPtBr(comp)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={carregando}
                onClick={() => dispararGeracao(tipoAtivo, competenciaSelecionada, true)}
                className="h-8 bg-white/10 hover:bg-white/20 border-white/20 text-white text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${carregando ? "animate-spin" : ""}`} />
                Atualizar Análise
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={carregando || exportarPdfMutation.isPending || !parametrosAtuais}
                onClick={() => void executarAcao("pdf")}
                className="h-8 bg-white text-slate-900 hover:bg-slate-100 font-semibold text-xs"
              >
                {exportarPdfMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                )}
                Baixar PDF Executivo
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={carregando || enviarEmailMutation.isPending || !parametrosAtuais}
                onClick={() => void executarAcao("email")}
                className="h-8 bg-white/10 hover:bg-white/20 border-white/20 text-white text-xs"
              >
                {enviarEmailMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Mail className="h-3.5 w-3.5 mr-1.5" />
                )}
                E-mail
              </Button>
            </div>
          </div>
        </div>

        {/* Corpo do Relatório */}
        <div className="p-5 sm:p-6 space-y-5">
          {carregando ? (
            <div className="flex flex-col items-center justify-center py-16 text-center bg-white rounded-xl border border-slate-200">
              <Loader2 className="h-9 w-9 animate-spin text-teal-600 mb-3" />
              <p className="text-sm font-semibold text-slate-800">
                Consolidando indicadores auditados, variações mensais e feedback executivo...
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Comparando competência atual, mês anterior (M-1) e média móvel trimestral.
              </p>
            </div>
          ) : !relatorioAtual ? (
            <div className="p-10 text-center bg-white rounded-xl border border-slate-200 text-sm text-slate-500">
              Selecione uma competência e clique em Atualizar Análise para gerar o diagnóstico.
            </div>
          ) : (
            <>
              {/* Faixa de Metadados */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-white px-4 py-2.5 rounded-xl border border-slate-200">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-slate-900">
                    Referência: {formatarCompetenciaPtBr(relatorioAtual.snapshot.competenciaReferencia)}
                  </span>
                  <span>•</span>
                  <span>
                    Comparação:{" "}
                    <strong>
                      {relatorioAtual.snapshot.competenciaComparacao
                        ? formatarCompetenciaPtBr(relatorioAtual.snapshot.competenciaComparacao)
                        : "Base inicial"}
                    </strong>
                  </span>
                  <span>•</span>
                  <span>Fonte: {relatorioAtual.snapshot.fonteDadosLabel}</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-500">
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    {relatorioAtual.feedback.geradoPorIA
                      ? "Síntese Assistida por IA Auditada"
                      : "Síntese Determinística"}
                  </span>
                </div>
              </div>

              {/* Grid de KPIs com Variação MoM e Média 3M */}
              {relatorioAtual.snapshot.kpis.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {relatorioAtual.snapshot.kpis.map((kpi) => {
                    const badgeStyle =
                      kpi.avaliacao === "positivo"
                        ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                        : kpi.avaliacao === "atencao"
                          ? "bg-rose-100 text-rose-800 border-rose-200"
                          : "bg-slate-100 text-slate-700 border-slate-200";
                    return (
                      <div
                        key={kpi.chave}
                        className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            {kpi.label}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badgeStyle}`}
                          >
                            {kpi.tendencia === "alta" ? (
                              <ArrowUpRight className="h-3 w-3" />
                            ) : kpi.tendencia === "queda" ? (
                              <ArrowDownRight className="h-3 w-3" />
                            ) : (
                              <Minus className="h-3 w-3" />
                            )}
                            {formatarDeltaKpiPtBr(kpi)}
                          </span>
                        </div>
                        <div className="text-xl font-extrabold text-slate-900 mt-2">
                          {formatarValorMetricaPtBr(kpi.valorAtual, kpi.unidade)}
                        </div>
                        <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
                          <span>
                            Anterior:{" "}
                            <strong className="text-slate-700">
                              {kpi.valorAnterior !== null
                                ? formatarValorMetricaPtBr(kpi.valorAnterior, kpi.unidade)
                                : "-"}
                            </strong>
                          </span>
                          {kpi.media3Meses !== null && (
                            <span>
                              Méd. 3M:{" "}
                              <strong className="text-slate-700">
                                {formatarValorMetricaPtBr(kpi.media3Meses, kpi.unidade)}
                              </strong>
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Síntese Executiva */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-800">
                  <FileText className="h-4 w-4" />
                  <span>Diagnóstico Executivo do Período</span>
                </div>
                <p className="text-sm text-slate-800 leading-relaxed">
                  {relatorioAtual.feedback.resumoExecutivo}
                </p>
                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-100">
                  {relatorioAtual.feedback.analiseVariacoesMes}
                </p>
              </div>

              {/* Destaques Positivos & Pontos de Atenção */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-emerald-50/70 rounded-xl border border-emerald-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-800 mb-2.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span>Destaques Positivos</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-800">
                    {relatorioAtual.feedback.destaquesPositivos.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-emerald-600 font-bold mt-0.5">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="bg-rose-50/70 rounded-xl border border-rose-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-800 mb-2.5">
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                    <span>Pontos de Atenção & Ofensores</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-800">
                    {relatorioAtual.feedback.pontosAtencao.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="text-rose-600 font-bold mt-0.5">•</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Plano de Ação Priorizado */}
              {relatorioAtual.feedback.planoAcao.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                  <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
                    <Target className="h-4 w-4 text-amber-600" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Plano de Ação Executivo Priorizado
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-semibold">Prioridade</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Área Responsável</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Ação Recomendada</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Impacto Estimado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {relatorioAtual.feedback.planoAcao.map((acao, idx) => {
                          const pBadge =
                            acao.prioridade === "ALTA"
                              ? "bg-rose-100 text-rose-800"
                              : acao.prioridade === "MEDIA"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-sky-100 text-sky-800";
                          return (
                            <tr key={idx} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded font-bold text-[10px] ${pBadge}`}
                                >
                                  {acao.prioridade}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 font-semibold text-slate-800">
                                {acao.area}
                              </td>
                              <td className="px-4 py-2.5 text-slate-700">{acao.acao}</td>
                              <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                                {acao.impactoEstimadoBrl !== null
                                  ? formatarValorMetricaPtBr(acao.impactoEstimadoBrl, "BRL")
                                  : "Qualitativo"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Drivers Explicados */}
              {relatorioAtual.feedback.driversExplicados.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
                  <div className="px-5 py-3.5 border-b border-slate-100">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Principais Vetores de Variação (Drivers por Convênio / Código / Setor)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-semibold">Dimensão</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Item</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Impacto Mensurado</th>
                          <th className="px-4 py-2.5 text-left font-semibold">Orientação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {relatorioAtual.feedback.driversExplicados.map((drv, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2.5 font-semibold text-slate-600">
                              {drv.dimensao}
                            </td>
                            <td className="px-4 py-2.5 font-bold text-slate-900">{drv.item}</td>
                            <td className="px-4 py-2.5 text-slate-700">{drv.impactoResumo}</td>
                            <td className="px-4 py-2.5 text-slate-600">{drv.causaOuAcaoSugerida}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Capítulos Consolidados (Book Mensal) */}
              {relatorioAtual.snapshot.capitulosConsolidados &&
                relatorioAtual.snapshot.capitulosConsolidados.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-800">
                      <BookOpenCheck className="h-4 w-4 text-teal-600" />
                      <span>Capítulos Consolidados do Fechamento Mensal</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {relatorioAtual.snapshot.capitulosConsolidados.map((cap) => (
                        <div
                          key={cap.tipo}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 hover:border-teal-300 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-bold text-xs text-slate-900">{cap.titulo}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setTipoAtivo(cap.tipo);
                                dispararGeracao(cap.tipo, competenciaSelecionada, false);
                              }}
                              className="text-[11px] font-semibold text-teal-700 hover:underline"
                            >
                              Detalhar →
                            </button>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {cap.sinteseDeterministica}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

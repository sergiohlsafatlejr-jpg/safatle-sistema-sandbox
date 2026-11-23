import { useState, useMemo, useCallback, useEffect } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import DashboardLayout from "@/components/DashboardLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { 
  Search, Filter, Download, Eye, CheckCircle2, AlertCircle, AlertTriangle, XCircle, Clock,
  DollarSign, TrendingUp, TrendingDown, FileText, Building2, ArrowUpDown,
  ChevronDown, ChevronUp, RefreshCw, Link2, Database, Loader2, Unlink,
  Zap, RotateCcw, BarChart3, Info, ListChecks, Table2, ChevronRight, ArrowLeft,
  Ban, Undo2, CheckSquare, FileCode, Package, ExternalLink, FileDown, PlusCircle
} from "lucide-react";
import * as XLSX from "xlsx";
import { formatDateBR, formatDateTimeBR } from "@/lib/dateUtils";
import { getConciliacaoStatusLabel } from "@/lib/conciliacaoStatus";
import HupConciliacaoPiloto from "@/components/HupConciliacaoPiloto";
import ConciliacaoGuiasTabela from "@/components/ConciliacaoGuiasTabela";
import { EsteiraRecursoGlosaNav } from "@/components/recurso-glosa/EsteiraRecursoGlosaNav";
import { chaveContextoConciliacao, lerFonteConciliacao, lerContextoBanco, salvarFonteConciliacao, salvarContextoBanco, limparBuscasDeOutrosUsuarios } from "@/lib/conciliacaoBancoContexto";

export default function ConciliacaoCruzada() {
  const { user } = useAuth();
  const { estabelecimentoAtual, temAcessoModuloNoEstabelecimento } = useEstabelecimento();
  const unidade = estabelecimentoAtual?.id || 0;
  const permitido = temAcessoModuloNoEstabelecimento("conciliacaoContasPagas", unidade);
  useEffect(() => { limparBuscasDeOutrosUsuarios(user?.id); }, [user?.id]);
  // Remontar ao trocar usuário/unidade/permissão elimina estado e detalhes antigos.
  return <ConciliacaoCruzadaAtual key={`${user?.id || 0}:${unidade}:${permitido}`} />;
}

function ConciliacaoCruzadaAtual() {
  const { user } = useAuth();
  const {
    estabelecimentos,
    estabelecimentoAtual,
    setEstabelecimentoAtual,
    visualizandoTodos,
    temAcessoModuloNoEstabelecimento,
  } = useEstabelecimento();
  const estabelecimentoId = estabelecimentoAtual?.id || 0;
  const utils = trpc.useUtils();
  const estabelecimentosComAcesso = useMemo(
    () => estabelecimentos.filter(estabelecimento =>
      temAcessoModuloNoEstabelecimento('conciliacaoContasPagas', estabelecimento.id)
    ),
    [estabelecimentos, temAcessoModuloNoEstabelecimento]
  );

  const bancoDisponivel = estabelecimentoId === 1260036
    && temAcessoModuloNoEstabelecimento("conciliacaoContasPagas", estabelecimentoId);
  const contextoKey = chaveContextoConciliacao(user?.id, estabelecimentoId);
  const [fonteDados, setFonteDados] = useState<"base" | "banco">(() => lerFonteConciliacao(contextoKey, bancoDisponivel));
  const [contextoInicial] = useState(() => bancoDisponivel ? lerContextoBanco(contextoKey) : null);
  const [paginaBanco, setPaginaBanco] = useState(fonteDados === "banco" ? contextoInicial?.pagina || 1 : 1);
  const [atualizacaoBanco, setAtualizacaoBanco] = useState(0);
  const fonteBanco = fonteDados === "banco" && bancoDisponivel;
  // Fallback por falta de permissão não é uma escolha explícita da Base atual.
  useEffect(() => {
    if (bancoDisponivel) salvarFonteConciliacao(contextoKey, fonteDados);
  }, [contextoKey, bancoDisponivel, fonteDados]);
  const { data: opcoesBanco, isFetching: carregandoOpcoesBanco, error: erroOpcoesBanco, refetch: refetchOpcoesBanco } = trpc.hupConciliacaoPiloto.opcoes.useQuery(
    { estabelecimentoId }, { enabled: fonteBanco, retry: false, staleTime: 0 },
  );

  // Aba ativa
  // Abrir primeiro a origem importada. A aba "Conciliados" só contém dados
  // depois que o cruzamento foi executado e, por isso, podia parecer vazia
  // mesmo com milhares de XMLs corretamente processados.
  const [abaAtiva, setAbaAtiva] = useState("faturamento");

  // Filtros compartilhados - persistidos em localStorage
  const storageKey = `conciliacao_filtros_${estabelecimentoId}`;
  const savedFilters = useMemo(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  }, [storageKey]);
  const [competenciaFiltro, setCompetenciaFiltro] = useState<string>(fonteBanco ? contextoInicial?.competencia || "todos" : savedFilters?.competencia || "todos");
  const [convenioFiltro, setConvenioFiltro] = useState(fonteBanco ? contextoInicial?.convenio || "todos" : savedFilters?.convenio || "todos");
  const [statusFiltro, setStatusFiltro] = useState(fonteBanco ? contextoInicial?.status || "todos" : savedFilters?.status || "todos");
  const [loteXmlFiltro, setLoteXmlFiltro] = useState(fonteBanco ? "todos" : savedFilters?.loteXml || "todos");
  const [loteRetornoFiltro, setLoteRetornoFiltro] = useState(fonteBanco ? "todos" : savedFilters?.loteRetorno || "todos");
  const [dataPagtoFiltro, setDataPagtoFiltro] = useState(fonteBanco ? contextoInicial?.dataPagto || "todos" : savedFilters?.dataPagto || "todos");
  const [filtrosCarregadosPara, setFiltrosCarregadosPara] = useState(estabelecimentoId);

  // Recarregar os filtros próprios ao trocar de estabelecimento. Sem esta
  // hidratação, filtros de um hospital eram copiados para o seguinte e podiam
  // ocultar CASSI/Vivacom até o usuário limpar tudo manualmente.
  useEffect(() => {
    if (fonteBanco) return;
    let filtros: any = null;
    try {
      const salvo = localStorage.getItem(storageKey);
      filtros = salvo ? JSON.parse(salvo) : null;
    } catch {
      filtros = null;
    }

    setCompetenciaFiltro(filtros?.competencia || "todos");
    setConvenioFiltro(filtros?.convenio || "todos");
    setStatusFiltro(filtros?.status || "todos");
    setLoteXmlFiltro(filtros?.loteXml || "todos");
    setLoteRetornoFiltro(filtros?.loteRetorno || "todos");
    setDataPagtoFiltro(filtros?.dataPagto || "todos");
    setPaginaAtual(0);
    setPaginaConciliados(0);
    setPaginaXmlRetorno(0);
    setBusca("");
    setGuiaConciliadaSelecionada(null);
    setFiltrosCarregadosPara(estabelecimentoId);
  }, [estabelecimentoId, storageKey, fonteBanco]);

  // Salvar somente após carregar a chave do estabelecimento atual, evitando
  // sobrescrever o novo hospital com o estado do hospital anterior.
  useEffect(() => {
    if (fonteDados === "banco" || fonteBanco || filtrosCarregadosPara !== estabelecimentoId) return;
    try { localStorage.setItem(storageKey, JSON.stringify({
      competencia: competenciaFiltro,
      convenio: convenioFiltro,
      status: statusFiltro,
      loteXml: loteXmlFiltro,
      loteRetorno: loteRetornoFiltro,
      dataPagto: dataPagtoFiltro,
    })); } catch { /* Navegação continua sem persistência quando o storage é bloqueado. */ }
  }, [competenciaFiltro, convenioFiltro, statusFiltro, loteXmlFiltro, loteRetornoFiltro, dataPagtoFiltro, storageKey, estabelecimentoId, filtrosCarregadosPara, fonteBanco, fonteDados]);
  const [loteXmlOpen, setLoteXmlOpen] = useState(false);
  const [loteRetornoOpen, setLoteRetornoOpen] = useState(false);
  const [busca, setBusca] = useState(fonteBanco ? contextoInicial?.busca || "" : "");
  useEffect(() => {
    if (!fonteBanco) return;
    salvarContextoBanco(contextoKey, { competencia: competenciaFiltro, convenio: convenioFiltro, status: statusFiltro, dataPagto: dataPagtoFiltro, pagina: paginaBanco, busca });
  }, [contextoKey, fonteBanco, competenciaFiltro, convenioFiltro, statusFiltro, dataPagtoFiltro, paginaBanco, busca]);
  const [paginaAtual, setPaginaAtual] = useState(0);
  const ITENS_POR_PAGINA = 50;

  // Paginação da aba conciliados (agrupado por guia)
  const [paginaConciliados, setPaginaConciliados] = useState(0);

  // Tela de detalhes de guia conciliada (drill-down)
  const [guiaConciliadaSelecionada, setGuiaConciliadaSelecionada] = useState<any>(null);

  // Modal de detalhes da guia (aba faturamento)
  const [guiaSelecionada, setGuiaSelecionada] = useState<{ contaNumero?: string; numeroGuia?: string } | null>(null);
  const [modalDetalhesAberto, setModalDetalhesAberto] = useState(false);

  // Modal de vinculacao manual
  const [modalVinculacaoAberto, setModalVinculacaoAberto] = useState(false);
  const [buscaVinculacao, setBuscaVinculacao] = useState("");
  const [faturamentoParaVincular, setFaturamentoParaVincular] = useState<any>(null);

  // Modal de resultado da conciliacao
  const [modalResultadoAberto, setModalResultadoAberto] = useState(false);
  const [resultadoConciliacao, setResultadoConciliacao] = useState<any>(null);

  // Job de conciliação assíncrona
  const [conciliacaoJobId, setConciliacaoJobId] = useState<string | null>(null);
  const [conciliacaoEmAndamento, setConciliacaoEmAndamento] = useState(false);

  // Geração de XML de recurso
  const [guiasSelecionadasXml, setGuiasSelecionadasXml] = useState<Set<string>>(new Set());
  const [modalXmlAberto, setModalXmlAberto] = useState(false);
  const [xmlRegistroANS, setXmlRegistroANS] = useState("");
  const [xmlCnpjOperadora, setXmlCnpjOperadora] = useState("");
  const [xmlNumeroProtocolo, setXmlNumeroProtocolo] = useState("");
  const [xmlDataProtocolo, setXmlDataProtocolo] = useState("");

  // Paginação da aba XML Retorno
  const [paginaXmlRetorno, setPaginaXmlRetorno] = useState(0);
  const XML_RETORNO_POR_PAGINA = 50;

  // Resetar página quando filtros mudarem
  useEffect(() => {
    setPaginaXmlRetorno(0);
  }, [competenciaFiltro, convenioFiltro, loteXmlFiltro, loteRetornoFiltro, dataPagtoFiltro]);

  // Glosa de itens não recebidos
  const [itensSelecionadosGlosa, setItensSelecionadosGlosa] = useState<Set<number>>(new Set());
  const [modalGlosaAberto, setModalGlosaAberto] = useState(false);
  const [motivoGlosa, setMotivoGlosa] = useState("");
  const [codigoGlosa, setCodigoGlosa] = useState("");
  const [modoGlosa, setModoGlosa] = useState<'selecionados' | 'todos'>('selecionados');

  // Conciliação manual - vinculação de itens
  const [modalVinculacaoManualAberto, setModalVinculacaoManualAberto] = useState(false);
  const [filtroStatusItens, setFiltroStatusItens] = useState<string>('todos');
  const [itensAcrescimoSelecionados, setItensAcrescimoSelecionados] = useState<number[]>([]);
  const [itemCandidatoSelecionado, setItemCandidatoSelecionado] = useState<number | null>(null);

  // ===== QUERIES PARA ABA CONCILIADOS =====

  // Competências da conciliados_automatico
  const { data: competenciasConciliados } = trpc.faturamentoUnificado.competenciasConciliados.useQuery(
    { estabelecimentoId },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Convênios da conciliados_automatico
  const { data: conveniosConciliados } = trpc.faturamentoUnificado.conveniosConciliados.useQuery(
    { estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Convênio ID numérico para filtro
  const convenioIdNum = useMemo(() => {
    if (convenioFiltro === "todos") return undefined;
    const n = Number(convenioFiltro);
    return isNaN(n) ? undefined : n;
  }, [convenioFiltro]);

  // Lotes do XML TISS (enviado)
  const { data: lotesXml } = trpc.faturamentoUnificado.lotesXmlTiss.useQuery(
    { estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined, convenioId: convenioIdNum },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Lotes do retorno/demonstrativo
  const { data: lotesRetorno } = trpc.faturamentoUnificado.lotesRetorno.useQuery(
    { estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined, convenioId: convenioIdNum },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Datas de pagamento disponíveis
  const { data: datasPagamento } = trpc.faturamentoUnificado.datasPagamento.useQuery(
    { estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined, convenioId: convenioIdNum },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // ===== QUERY PARA SEPARAÇÃO PRÓPRIO/TERCEIRO =====
  const { data: codigosPrestador } = trpc.faturamentoUnificado.codigosPrestadorEstabelecimento.useQuery(
    { estabelecimentoId },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Filtro de tipo de prestador (próprio/terceiro)
  const [filtroPrestador, setFiltroPrestador] = useState<'todos' | 'proprio' | 'terceiro'>('todos');

  // Função para verificar se uma guia é de terceiro
  // Terceiro = código do prestador executante NÃO está entre os códigos PRÓPRIOS cadastrados
  const isTerceiro = useCallback((guia: any) => {
    // Primeiro: verificar pelo statusGuia se disponível (vem do backend)
    if (guia.statusGuia === 'terceiro') return true;
    // Segundo: verificar pelo código do prestador executante vs próprios
    if (!codigosPrestador?.codigosProprios?.length) return false;
    const codExec = guia.codigoPrestadorExecutante;
    if (!codExec) return false;
    // Se o código NÃO está nos próprios, é terceiro
    return !codigosPrestador.codigosProprios.includes(codExec);
  }, [codigosPrestador]);

  // ===== QUERIES PARA ABA XML RECURSO =====

  // Guias glosadas disponíveis para geração de XML (com paginação)
  const { data: guiasGlosadasData, isLoading: isLoadingGuiasGlosadas, refetch: refetchGuiasGlosadas } = trpc.faturamentoUnificado.guiasGlosadasDisponiveis.useQuery(
    {
      estabelecimentoId,
      convenioId: convenioIdNum,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
      loteXml: loteXmlFiltro !== "todos" ? loteXmlFiltro : undefined,
      loteRetorno: loteRetornoFiltro !== "todos" ? loteRetornoFiltro : undefined,
      limit: XML_RETORNO_POR_PAGINA,
      offset: paginaXmlRetorno * XML_RETORNO_POR_PAGINA,
    },
    { enabled: !fonteBanco && estabelecimentoId > 0 && abaAtiva === "xml_recurso" }
  );
  const guiasGlosadas = guiasGlosadasData?.items;
  const totalGuiasGlosadas = guiasGlosadasData?.total || 0;
  const totalPaginasXmlRetorno = Math.ceil(totalGuiasGlosadas / XML_RETORNO_POR_PAGINA);

  // Histórico de XMLs gerados
  const { data: xmlsGerados, isLoading: isLoadingXmlsGerados, refetch: refetchXmlsGerados } = trpc.faturamentoUnificado.listarXmlsGerados.useQuery(
    {
      estabelecimentoId,
      convenioId: convenioIdNum,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
    },
    { enabled: !fonteBanco && estabelecimentoId > 0 && abaAtiva === "xml_recurso" }
  );

  // Resumo agrupado por guia (aba conciliados - tabela principal)
  const { data: dadosGuiasConciliadas, isLoading: isLoadingGuiasConciliadas, refetch: refetchGuiasConciliadas } = trpc.faturamentoUnificado.resumoConciliadosPorGuia.useQuery(
    {
      estabelecimentoId,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
      convenioId: convenioIdNum,
      statusConciliacao: statusFiltro !== "todos" ? statusFiltro : undefined,
      busca: busca || undefined,
      loteXml: loteXmlFiltro !== "todos" ? loteXmlFiltro : undefined,
      loteRetorno: loteRetornoFiltro !== "todos" ? loteRetornoFiltro : undefined,
      dataPagto: dataPagtoFiltro !== "todos" ? dataPagtoFiltro : undefined,
      filtroPrestador: filtroPrestador !== "todos" ? filtroPrestador : undefined,
      limit: ITENS_POR_PAGINA,
      offset: paginaConciliados * ITENS_POR_PAGINA,
    },
    { enabled: !fonteBanco && estabelecimentoId > 0 && abaAtiva === "conciliados" && !guiaConciliadaSelecionada }
  );

  // Resumo totais dos conciliados
  const { data: resumoConciliados, refetch: refetchResumo } = trpc.faturamentoUnificado.resumoConciliados.useQuery(
    {
      estabelecimentoId,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
      convenioId: convenioIdNum,
      dataPagto: dataPagtoFiltro !== "todos" ? dataPagtoFiltro : undefined,
    },
    { enabled: !fonteBanco && estabelecimentoId > 0 && abaAtiva === "conciliados" }
  );

  // Itens detalhados de uma guia conciliada (drill-down)
  const { data: itensConciliadosGuia, isLoading: isLoadingItensConciliados, refetch: refetchItensConciliados } = trpc.faturamentoUnificado.itensConciliadosPorGuia.useQuery(
    {
      estabelecimentoId,
      numeroGuia: guiaConciliadaSelecionada?.numeroGuia || undefined,
      contaNumero: guiaConciliadaSelecionada?.contaNumero || undefined,
    },
    { enabled: !fonteBanco && !!guiaConciliadaSelecionada && estabelecimentoId > 0 }
  );

  // ===== QUERIES PARA ABA FATURAMENTO UNIFICADO =====

  // Competências do faturamento_unificado
  const { data: competencias } = trpc.faturamentoUnificado.competencias.useQuery(
    { estabelecimentoId },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Convênios do faturamento_unificado
  const { data: convenios } = trpc.faturamentoUnificado.convenios.useQuery(
    { estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined },
    { enabled: !fonteBanco && estabelecimentoId > 0 }
  );

  // Resumo por guia (aba faturamento)
  const { data: dadosGuias, isLoading, refetch } = trpc.faturamentoUnificado.resumoPorGuia.useQuery(
    {
      estabelecimentoId,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
      convenio: convenioFiltro !== "todos" ? convenioFiltro : undefined,
      statusConciliacao: statusFiltro !== "todos" ? statusFiltro : undefined,
      busca: busca || undefined,
      loteXml: loteXmlFiltro !== "todos" ? loteXmlFiltro : undefined,
      loteRetorno: loteRetornoFiltro !== "todos" ? loteRetornoFiltro : undefined,
      limite: ITENS_POR_PAGINA,
      offset: paginaAtual * ITENS_POR_PAGINA,
    },
    { enabled: !fonteBanco && estabelecimentoId > 0 && abaAtiva === "faturamento" }
  );

  // Itens da guia selecionada (modal faturamento)
  const { data: itensGuia, isLoading: isLoadingItens } = trpc.faturamentoUnificado.itensPorGuia.useQuery(
    {
      estabelecimentoId,
      contaNumero: guiaSelecionada?.contaNumero || undefined,
      numeroGuia: guiaSelecionada?.numeroGuia || undefined,
    },
    { enabled: !fonteBanco && !!guiaSelecionada && estabelecimentoId > 0 }
  );

  // Recebimentos candidatos para vinculação manual
  const { data: recebimentosCandidatos, isLoading: isLoadingCandidatos } = trpc.faturamentoUnificado.buscarRecebimentosCandidatos.useQuery(
    {
      estabelecimentoId,
      pacienteNome: buscaVinculacao || undefined,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
    },
    { enabled: !fonteBanco && modalVinculacaoAberto && buscaVinculacao.length >= 3 && estabelecimentoId > 0 }
  );

  // ===== MUTATIONS =====

  const popularTudo = trpc.faturamentoUnificado.popularTudo.useMutation({
    onSuccess: (data) => {
      const partes = [];
      if (data.warleine.total > 0) partes.push(`${data.warleine.total} Warleine`);
      if (data.xmlTiss.total > 0) partes.push(`${data.xmlTiss.total} XML TISS`);
      if (data.tasyStaging?.total > 0) partes.push(`${data.tasyStaging.total} Tasy`);
      toast.success(`Faturamento unificado: ${partes.join(' + ')} = ${data.totalGeral} itens`);
      refetch();
    },
    onError: (err) => toast.error(`Erro ao popular: ${err.message}`),
  });

  const vincularGuia = trpc.faturamentoUnificado.vincularGuia.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.atualizados} itens vinculados com sucesso`);
      setModalVinculacaoAberto(false);
      refetch();
    },
    onError: (err) => toast.error(`Erro ao vincular: ${err.message}`),
  });

  const conciliarAuto = trpc.faturamentoUnificado.conciliarAutomaticamente.useMutation({
    onSuccess: (data: any) => {
      if (data.jobId) {
        setConciliacaoJobId(data.jobId);
        setConciliacaoEmAndamento(true);
        toast.info('Conciliação iniciada em background. Acompanhe o progresso...');
      }
    },
    onError: (err) => toast.error(`Erro na conciliação: ${err.message}`),
  });

  // Polling do status do job de conciliação
  const { data: statusJob } = trpc.faturamentoUnificado.statusConciliacao.useQuery(
    { jobId: conciliacaoJobId || '' },
    {
      enabled: !fonteBanco && !!conciliacaoJobId && conciliacaoEmAndamento,
      refetchInterval: conciliacaoEmAndamento ? 3000 : false,
    }
  );

  // Reagir ao status do job
  useEffect(() => {
    if (!statusJob || !conciliacaoEmAndamento) return;
    
    if (statusJob.status === 'concluido') {
      setConciliacaoEmAndamento(false);
      if (statusJob.resultado && statusJob.resultado.totalProcessados > 0) {
        setResultadoConciliacao(statusJob.resultado);
        setModalResultadoAberto(true);
        const r = statusJob.resultado;
        toast.success(`Conciliação concluída: ${r.totalConciliados} conciliados, ${r.totalGlosaTotal || 0} glosa total, ${r.totalGlosaParcial || 0} glosa parcial, ${r.totalNaoRecebidos || 0} sem pagamento${r.totalTerceiros ? `, ${r.totalTerceiros} terceiros` : ''}`);
        refetch();
        refetchGuiasConciliadas();
        refetchResumo();
      } else if (statusJob.erro) {
        // Concluído mas com mensagem informativa (ex: sem demonstrativos)
        toast.warning(statusJob.erro, { duration: 10000 });
      } else {
        toast.info('Conciliação concluída: nenhum item processado.');
      }
    } else if (statusJob.status === 'erro') {
      setConciliacaoEmAndamento(false);
      toast.error(`Erro na conciliação: ${statusJob.erro || 'Erro desconhecido'}`);
    }
  }, [statusJob?.status, statusJob?.resultado]);

  // Atualizar KPIs internos da guia quando os itens são re-buscados
  useEffect(() => {
    if (guiaConciliadaSelecionada && itensConciliadosGuia && itensConciliadosGuia.length > 0) {
      const itensAtivos = itensConciliadosGuia.filter((i: any) => i.statusConciliacao !== 'absorvido');
      const valorFaturado = itensAtivos.reduce((s: number, i: any) => s + Number(i.valorFaturado || 0), 0);
      const valorPago = itensAtivos.reduce((s: number, i: any) => s + Number(i.valorPago || 0), 0);
      const valorGlosa = itensAtivos.reduce((s: number, i: any) => s + Number(i.valorGlosa || 0), 0);
      const diferenca = itensAtivos.reduce((s: number, i: any) => s + (Number(i.diferenca || 0) < 0 ? Number(i.diferenca) : 0), 0);
      const totalItens = itensAtivos.length;
      const itensDesassociados = itensAtivos.filter((i: any) => ['nao_recebido', 'divergente', 'acrescimo'].includes(i.statusConciliacao)).length;
      const statusGuia = itensDesassociados > 0 ? 'nao_conciliado' : valorPago === 0 ? 'sem_pagamento' : 'conciliado';
      
      setGuiaConciliadaSelecionada((prev: any) => ({
        ...prev,
        valorFaturado,
        valorPago,
        valorGlosa,
        diferenca,
        totalItens,
        itensDesassociados,
        statusGuia,
      }));
    }
  }, [itensConciliadosGuia]);

  const resetarConc = trpc.faturamentoUnificado.resetarConciliacao.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.resetados} registros de conciliação removidos`);
      refetch();
      refetchGuiasConciliadas();
      refetchResumo();
      setGuiaConciliadaSelecionada(null);
    },
    onError: (err) => toast.error(`Erro ao resetar: ${err.message}`),
  });

  // Mutations de glosa
  const glosarItensMut = trpc.faturamentoUnificado.glosarItens.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.atualizados} itens marcados como glosa`);
      setItensSelecionadosGlosa(new Set());
      setModalGlosaAberto(false);
      setMotivoGlosa("");
      setCodigoGlosa("");
      refetchItensConciliados();
      refetchGuiasConciliadas();
      refetchResumo();
    },
    onError: (err) => toast.error(`Erro ao glosar: ${err.message}`),
  });

  const glosarTodosMut = trpc.faturamentoUnificado.glosarTodosNaoRecebidosPorGuia.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.atualizados} itens marcados como glosa`);
      setModalGlosaAberto(false);
      setMotivoGlosa("");
      setCodigoGlosa("");
      refetchItensConciliados();
      refetchGuiasConciliadas();
      refetchResumo();
    },
    onError: (err) => toast.error(`Erro ao glosar: ${err.message}`),
  });

  const reverterGlosaMut = trpc.faturamentoUnificado.reverterGlosa.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.atualizados} itens revertidos para não recebido`);
      setItensSelecionadosGlosa(new Set());
      refetchItensConciliados();
      refetchGuiasConciliadas();
      refetchResumo();
    },
    onError: (err) => toast.error(`Erro ao reverter glosa: ${err.message}`),
  });

  // Mutation de vinculação manual
  const vincularManualMut = trpc.faturamentoUnificado.vincularItensManual.useMutation({
    onSuccess: (data) => {
      if (data.sucesso) {
        toast.success(data.mensagem);
        setModalVinculacaoManualAberto(false);
        setItensAcrescimoSelecionados([]);
        setItemCandidatoSelecionado(null);
        refetchItensConciliados();
        refetchGuiasConciliadas();
        refetchResumo();
      } else {
        toast.error(data.mensagem);
      }
    },
    onError: (err) => toast.error(`Erro ao vincular: ${err.message}`),
  });

  const desvincularManualMut = trpc.faturamentoUnificado.desvincularItensManual.useMutation({
    onSuccess: (data) => {
      if (data.sucesso) {
        toast.success(data.mensagem);
        refetchItensConciliados();
        refetchGuiasConciliadas();
        refetchResumo();
      } else {
        toast.error(data.mensagem);
      }
    },
    onError: (err) => toast.error(`Erro ao desvincular: ${err.message}`),
  });

  // Confirmação manual de glosa sem motivo informado (código 9999)
  const marcarGlosadoMut = trpc.faturamentoUnificado.marcarItemComoGlosado.useMutation({
    onSuccess: (data) => {
      if (data.sucesso) {
        toast.success(data.mensagem);
        refetchItensConciliados();
        refetchGuiasConciliadas();
        refetchResumo();
      } else {
        toast.error(data.mensagem);
      }
    },
    onError: (err) => toast.error(`Erro ao marcar como glosado: ${err.message}`),
  });

  // Mutation de geração de XML
  const gerarXmlMut = trpc.faturamentoUnificado.gerarXmlRecurso.useMutation({
    onSuccess: (data) => {
      toast.success(`XML gerado com sucesso! ${data.totalGuias} guia(s), ${data.totalItens} itens, ${formatarMoeda(data.valorTotalGlosado)} glosados`);
      setGuiasSelecionadasXml(new Set());
      setModalXmlAberto(false);
      refetchGuiasGlosadas();
      refetchXmlsGerados();
      // Abrir o download
      if (data.xmlUrl) {
        window.open(data.xmlUrl, '_blank');
      }
    },
    onError: (err) => toast.error(`Erro ao gerar XML: ${err.message}`),
  });

  // ===== HELPERS =====

  const formatarMoeda = (valor: number) => {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valor || 0);
  };

  const formatarCompetencia = (comp: string | null) => {
    if (!comp) return '-';
    const match = comp.match(/(\d{4})-(\d{2})/);
    if (match) return `${match[2]}/${match[1]}`;
    return comp;
  };

  const getStatusBadge = (status: string, item?: any) => {
    const statusVisual = getConciliacaoStatusLabel(status, item);
    switch (statusVisual) {
      case 'Associado':
        return <Badge className="bg-green-500 hover:bg-green-600"><CheckCircle2 className="w-3 h-3 mr-1" /> Associado</Badge>;
      case 'Acréscimo':
        return <Badge className="bg-teal-500 hover:bg-teal-600"><TrendingUp className="w-3 h-3 mr-1" /> Acréscimo</Badge>;
      case 'Terceiro':
        return <Badge className="bg-purple-500 hover:bg-purple-600"><CheckCircle2 className="w-3 h-3 mr-1" /> Terceiro</Badge>;
      case 'Desassociado':
      default:
        return <Badge className="bg-gray-500 hover:bg-gray-600"><Clock className="w-3 h-3 mr-1" /> Desassociado</Badge>;
    }
  };

  const getMetodoBadge = (metodo: string | null, item?: any) => {
    if (!metodo) return <span className="text-muted-foreground text-xs">-</span>;
    // Se é manual e tem executadoPor, mostrar nome do usuário
    if (metodo === 'manual' || metodo === 'conciliacao_manual') {
      const nomeUsuario = item?.executadoPorNome || item?.executadoPor;
      if (nomeUsuario) {
        return <Badge variant="outline" className="text-xs bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-300">{nomeUsuario}</Badge>;
      }
      return <Badge variant="outline" className="text-xs bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-300">Manual</Badge>;
    }
    // Todos os métodos automáticos mostram "Sistema"
    return <Badge variant="outline" className="text-xs bg-green-50 dark:bg-green-950 text-green-700 dark:text-green-300 border-green-300">Sistema</Badge>;
  };

  const abrirDetalhes = (conta: any) => {
    setGuiaSelecionada({ contaNumero: conta.contaNumero, numeroGuia: conta.numeroGuia });
    setModalDetalhesAberto(true);
  };

  const abrirVinculacao = (conta: any) => {
    setFaturamentoParaVincular(conta);
    setBuscaVinculacao(conta.pacienteNome || "");
    setModalVinculacaoAberto(true);
  };

  const confirmarVinculacao = (recebimento: any) => {
    if (!faturamentoParaVincular) return;
    const ids = faturamentoParaVincular.ids ? 
      (typeof faturamentoParaVincular.ids === 'string' ? faturamentoParaVincular.ids.split(',').map(Number) : [faturamentoParaVincular.ids]) :
      [faturamentoParaVincular.id];
    vincularGuia.mutate({
      faturamentoIds: ids,
      recebimentoId: recebimento.id,
      recebimentoOrigem: recebimento.origem || 'excel',
    });
  };

  const executarConciliacaoAutomatica = async () => {
    const competencia = competenciaFiltro !== "todos" ? competenciaFiltro : undefined;
    try {
      // Os arquivos enviados podem terminar depois do demonstrativo de retorno.
      // Atualizar a camada unificada imediatamente antes do cruzamento garante
      // que a conciliação use todos os XMLs que já concluíram o processamento.
      await popularTudo.mutateAsync({ estabelecimentoId, competencia });
      setAbaAtiva("conciliados");
      conciliarAuto.mutate({
        estabelecimentoId,
        competencia,
        convenioId: convenioIdNum,
      });
    } catch {
      // O onError da mutation já apresenta a mensagem operacional ao usuário.
    }
  };

  const executarReset = () => {
    if (!confirm("Tem certeza que deseja resetar a conciliação? Todos os registros de conciliação serão removidos.")) return;
    resetarConc.mutate({
      estabelecimentoId,
      competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
      convenioId: convenioIdNum,
    });
  };

  const [exportandoConciliados, setExportandoConciliados] = useState(false);

  // Exportar TODOS os conciliados filtrados para Excel (busca completa no backend sem limitar à página de 50)
  const exportarConciliadosExcel = async () => {
    setExportandoConciliados(true);
    try {
      const resultadoCompleto = await utils.faturamentoUnificado.resumoConciliadosPorGuia.fetch({
        estabelecimentoId,
        competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined,
        convenioId: convenioIdNum,
        statusConciliacao: statusFiltro !== "todos" ? statusFiltro : undefined,
        busca: busca || undefined,
        loteXml: loteXmlFiltro !== "todos" ? loteXmlFiltro : undefined,
        loteRetorno: loteRetornoFiltro !== "todos" ? loteRetornoFiltro : undefined,
        dataPagto: dataPagtoFiltro !== "todos" ? dataPagtoFiltro : undefined,
        filtroPrestador: filtroPrestador !== "todos" ? filtroPrestador : undefined,
        limit: 10000,
        offset: 0,
      });
      const guias = resultadoCompleto?.items || dadosGuiasConciliadas?.items || [];
      if (!guias.length) {
        toast.warning("Nenhuma guia encontrada para exportar.");
        return;
      }

      const dados = guias.map((g: any) => ({
        'Guia': g.guia || '-',
        'Paciente': g.pacienteNome || '-',
        'Convênio': g.convenio || String(g.convenioId || '-'),
        'Competência': formatarCompetencia(g.competencia),
        'Tipo Prestador': isTerceiro(g) ? 'Terceiro' : 'Próprio',
        'Lote': g.loteXml || g.loteRetorno || '-',
        'Protocolo': g.protocoloXml || g.protocoloRetorno || '-',
        'Origem': g.origemSistema || '-',
        'Total Itens': Number(g.totalItens || 0),
        'Valor Faturado': Number(g.valorFaturado || 0),
        'Valor Recebido': Number(g.valorPago || 0),
        'Valor Glosado': Number(g.valorGlosa || 0),
        'Acréscimo': Number(g.diferenca || 0) < 0 ? Math.abs(Number(g.diferenca)) : 0,
        'Status': g.statusGuia === 'conciliado' ? 'Conciliado' : g.statusGuia === 'sem_pagamento' ? 'Sem Pagamento' : 'Não Conciliado',
        'Itens Desassociados': Number(g.itensDesassociados || 0),
        'Itens Conciliados': Number(g.itensConciliados || 0),
        'Itens Acréscimo': Number(g.itensAcrescimos || g.itensDivergentes || 0),
      }));

      const wb = XLSX.utils.book_new();

      if (resumoConciliados) {
        const wsResumo = XLSX.utils.json_to_sheet([{
          'Total Guias Exportadas': guias.length,
          'Total Conciliados': resumoConciliados.totalConciliados,
          'Total Acréscimos': resumoConciliados.totalAcrescimos || resumoConciliados.totalDivergentes || 0,
          'Total Não Recebidos': resumoConciliados.totalNaoRecebidos,
          'Valor Total Faturado': resumoConciliados.valorTotalFaturado,
          'Valor Total Pago': resumoConciliados.valorTotalPago,
          'Valor Total Glosa': resumoConciliados.valorTotalGlosa,
          'Valor Total Acréscimo': resumoConciliados.valorTotalDiferenca || 0,
        }]);
        XLSX.utils.book_append_sheet(wb, wsResumo, 'Resumo');
      }

      const wsGuias = XLSX.utils.json_to_sheet(dados);
      XLSX.utils.book_append_sheet(wb, wsGuias, 'Guias Conciliadas');

      XLSX.writeFile(wb, `conciliacao_automatica_${new Date().toISOString().split('T')[0]}.xlsx`);
      toast.success(`${guias.length} guia(s) exportada(s) para Excel!`);
    } catch (err: any) {
      toast.error(err?.message || "Erro ao exportar planilha.");
    } finally {
      setExportandoConciliados(false);
    }
  };

  // Exportar faturamento para Excel
  const exportarFaturamentoExcel = () => {
    if (!dadosGuias?.contas?.length) return;
    const dados = dadosGuias.contas.map((c: any) => ({
      'Guia/Conta': c.contaNumero || c.numeroGuia || '-',
      'Paciente': c.pacienteNome || '-',
      'Convênio': c.convenio || '-',
      'Competência': formatarCompetencia(c.competencia),
      'Origem': c.origemSistema || '-',
      'Total Itens': c.totalItens || 0,
      'Valor Faturado': Number(c.valorFaturado || 0),
      'Valor Pago': Number(c.valorPago || 0),
      'Valor Glosado': Number(c.valorGlosa || 0),
      'Status': c.statusConciliacao || 'pendente',
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(dados);
    XLSX.utils.book_append_sheet(wb, ws, 'Faturamento');
    XLSX.writeFile(wb, `faturamento_unificado_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const resumo = dadosGuias?.resumo;
  const contas = dadosGuias?.contas || [];
  const totalPaginas = Math.ceil((dadosGuias?.total || 0) / ITENS_POR_PAGINA);

  const guiasConciliadasTodas = dadosGuiasConciliadas?.items || [];
  const guiasConciliadas = useMemo(() => {
    if (filtroPrestador === 'todos') return guiasConciliadasTodas;
    return guiasConciliadasTodas.filter((g: any) => {
      const terceiro = isTerceiro(g);
      return filtroPrestador === 'terceiro' ? terceiro : !terceiro;
    });
  }, [guiasConciliadasTodas, filtroPrestador, isTerceiro]);
  const guiasTerceiros = useMemo(() => guiasConciliadasTodas.filter((g: any) => isTerceiro(g)), [guiasConciliadasTodas, isTerceiro]);
  const guiasProprias = useMemo(() => guiasConciliadasTodas.filter((g: any) => !isTerceiro(g)), [guiasConciliadasTodas, isTerceiro]);
  const totalPaginasConciliados = Math.ceil((dadosGuiasConciliadas?.total || 0) / ITENS_POR_PAGINA);

  // Competências e convênios dependem da aba ativa
  const competenciasAtivas = fonteBanco ? opcoesBanco?.competencias.map(c => ({ competencia: c.replace("/", "-"), total: undefined })) : abaAtiva === "conciliados" ? competenciasConciliados : competencias;
  const conveniosAtivos = fonteBanco ? opcoesBanco?.convenios.map(c => ({ convenioId: c.id, convenio: c.nome, total: undefined })) : abaAtiva === "conciliados" ? conveniosConciliados : convenios;

  if (!estabelecimentoId) {
    return (
      <DashboardLayout>
        <div className="p-6 space-y-6">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Link2 className="w-7 h-7 text-primary" />
              Conciliação Cruzada
            </h1>
            <p className="text-muted-foreground mt-1">
              {visualizandoTodos
                ? "Selecione um estabelecimento autorizado para visualizar e processar a conciliação."
                : "Selecione um estabelecimento para visualizar a conciliação."}
            </p>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-primary" />
                Estabelecimentos com acesso à conciliação
              </CardTitle>
            </CardHeader>
            <CardContent>
              {estabelecimentosComAcesso.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {estabelecimentosComAcesso.map(estabelecimento => (
                    <button
                      key={estabelecimento.id}
                      type="button"
                      onClick={() => setEstabelecimentoAtual(estabelecimento)}
                      className="group rounded-xl border bg-card p-5 text-left transition-all hover:border-primary hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="rounded-lg bg-primary/10 p-2.5 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                            <Building2 className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{estabelecimento.nome}</p>
                            <p className="text-sm text-muted-foreground mt-1">
                              Abrir conciliação deste estabelecimento
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="w-5 h-5 text-muted-foreground group-hover:text-primary shrink-0" />
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="py-10 text-center">
                  <Building2 className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
                  <p className="font-medium">Nenhum estabelecimento autorizado</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Solicite ao gestor a permissão de Conciliação de Contas Pagas.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="p-6 space-y-4 flex flex-col h-[calc(100vh-4rem)] overflow-hidden">
        {/* Seção fixa: cabeçalho + filtros */}
        <div className="flex-shrink-0 space-y-3">
        <EsteiraRecursoGlosaNav etapaAtiva="conciliacao" />
        {/* Cabeçalho */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
              <Link2 className="w-5 h-5 sm:w-7 sm:h-7 text-primary" />
              Conciliação Cruzada
            </h1>
            <p className="text-muted-foreground text-sm sm:text-base">Cruzamento do faturamento com recebimentos</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Button 
              variant="outline" 
              onClick={() => { if (!fonteBanco) popularTudo.mutate({ estabelecimentoId, competencia: competenciaFiltro !== "todos" ? competenciaFiltro : undefined }); }}
              title={fonteBanco ? "Importação para a base persistida não faz parte desta consulta Banco" : undefined}
              disabled={fonteBanco || popularTudo.isPending}
            >
              {popularTudo.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Database className="w-4 h-4 mr-2" />}
              Popular Dados
            </Button>
            {bancoDisponivel && <Button variant={fonteBanco ? "default" : "outline"}
              onClick={() => {
                if (!fonteBanco) {
                  const anterior = lerContextoBanco(contextoKey);
                  if (anterior) { setCompetenciaFiltro(anterior.competencia); setConvenioFiltro(anterior.convenio); }
                  setPaginaBanco(anterior?.pagina || 1); setBusca(anterior?.busca || "");
                  setFonteDados("banco"); setStatusFiltro(anterior?.status || "todos"); setLoteXmlFiltro("todos"); setLoteRetornoFiltro("todos"); setDataPagtoFiltro(anterior?.dataPagto || "todos"); setFiltroPrestador("todos");
                  setGuiaConciliadaSelecionada(null); setGuiaSelecionada(null); setModalDetalhesAberto(false); setModalVinculacaoAberto(false); setModalXmlAberto(false); setModalGlosaAberto(false); setModalVinculacaoManualAberto(false); setModalResultadoAberto(false);
                } else { setAtualizacaoBanco(n => n + 1); void refetchOpcoesBanco(); }
              }}
              title="Buscar somente faturado publicado no Banco, comparando com demonstrativos sem gravar vínculos"
              disabled={popularTudo.isPending || conciliarAuto.isPending || conciliacaoEmAndamento}>
              <Database className="w-4 h-4 mr-2" />Buscar dados do banco
            </Button>}
            {fonteBanco && <Button variant="outline" onClick={() => { setFiltrosCarregadosPara(-1); setFonteDados("base"); }}>Base atual</Button>}
            <Button 
              className="bg-primary hover:bg-primary/90"
              onClick={() => { if (!fonteBanco) void executarConciliacaoAutomatica(); }}
              title={fonteBanco ? "Conciliação persistida ainda não habilitada para a fonte Banco" : undefined}
              disabled={fonteBanco || popularTudo.isPending || conciliarAuto.isPending || conciliacaoEmAndamento}
            >
              {(popularTudo.isPending || conciliarAuto.isPending || conciliacaoEmAndamento) ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Zap className="w-4 h-4 mr-2" />}
              {popularTudo.isPending
                ? "Atualizando dados..."
                : conciliacaoEmAndamento && statusJob?.progresso
                ? `Conciliando ${statusJob.progresso.competenciaAtual || ''} (${statusJob.progresso.competenciasProcessadas}/${statusJob.progresso.competenciasTotal}) - ${(statusJob.progresso.itensProcessados || 0).toLocaleString('pt-BR')} itens${statusJob.progresso.tempoDecorrido ? ` - ${Math.floor(statusJob.progresso.tempoDecorrido / 60)}min${statusJob.progresso.tempoDecorrido % 60}s` : ''}...`
                : conciliarAuto.isPending 
                  ? "Iniciando..." 
                  : "Conciliar Automaticamente"}
            </Button>
            <Button 
              variant="outline" 
              onClick={() => { if (!fonteBanco) executarReset(); }}
              title={fonteBanco ? "Esta consulta não possui vínculos gravados para resetar" : undefined}
              disabled={fonteBanco || resetarConc.isPending}
              className="text-orange-600 border-orange-300 hover:bg-orange-50"
            >
              {resetarConc.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RotateCcw className="w-4 h-4 mr-2" />}
              Resetar
            </Button>
            <Button variant="outline" onClick={() => { if (fonteBanco) { setAtualizacaoBanco(n => n + 1); void refetchOpcoesBanco(); } else { refetch(); refetchGuiasConciliadas(); refetchResumo(); } }}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Atualizar
            </Button>
          </div>
        </div>

        {/* Filtros */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <Filter className="w-5 h-5" />
              Filtros
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3 sm:gap-4">
              <div>
                <Label className="font-semibold text-primary">Competência</Label>
                <Select value={competenciaFiltro} onValueChange={(v) => { setCompetenciaFiltro(v); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                  <SelectTrigger className="border-primary" aria-label="Competência">
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todas</SelectItem>
                    {competenciasAtivas?.map((c: any) => (
                      <SelectItem key={c.competencia} value={c.competencia}>
                        {formatarCompetencia(c.competencia)}{c.total != null ? ` (${c.total} itens)` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Convênio</Label>
                <Select value={convenioFiltro} onValueChange={(v) => { setConvenioFiltro(v); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                  <SelectTrigger aria-label="Convênio">
                    <SelectValue placeholder="Todos" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos</SelectItem>
                    {conveniosAtivos?.map((c: any) => (
                      <SelectItem key={String(c.convenioId || c.convenio)} value={String(c.convenioId || c.convenio)}>
                        {c.convenio || `Convênio ${c.convenioId}`}{c.total != null ? ` (${c.total})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Status Conciliação</Label>
                <Select value={statusFiltro} onValueChange={(v) => { setStatusFiltro(v); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                  <SelectTrigger aria-label="Status Conciliação"><SelectValue placeholder="Todos" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos</SelectItem>
                    {fonteBanco ? <>
                      <SelectItem value="candidato">Candidato à revisão</SelectItem>
                      <SelectItem value="ambiguo">Ambíguo</SelectItem>
                      <SelectItem value="sem_candidato">Sem candidato</SelectItem>
                      <SelectItem value="medico_direto">Médico direto</SelectItem>
                      <SelectItem value="dados_incompletos">Dados incompletos</SelectItem>
                      <SelectItem value="misto">Situação mista</SelectItem>
                    </> : <>
                      <SelectItem value="conciliado">Conciliado</SelectItem>
                      <SelectItem value="nao_conciliado">Não Conciliado</SelectItem>
                      <SelectItem value="sem_pagamento_guia">Sem Pagamento</SelectItem>
                    </>}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Lote XML (Enviado)</Label>
                <Popover open={loteXmlOpen} onOpenChange={setLoteXmlOpen}>
                  <PopoverTrigger asChild>
                    <Button disabled={fonteBanco} title={fonteBanco ? "Lote XML não se aplica ao faturado do Banco" : undefined} variant="outline" role="combobox" aria-expanded={loteXmlOpen} className="w-full justify-between font-normal h-9 bg-transparent">
                      {fonteBanco ? "Não se aplica" : loteXmlFiltro === "todos" ? "Todos" : `Lote ${loteXmlFiltro}`}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[280px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Pesquisar lote..." />
                      <CommandList>
                        <CommandEmpty>Nenhum lote encontrado.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem value="todos" onSelect={() => { setLoteXmlFiltro("todos"); setLoteXmlOpen(false); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                            <Check className={cn("mr-2 h-4 w-4", loteXmlFiltro === "todos" ? "opacity-100" : "opacity-0")} />
                            Todos
                          </CommandItem>
                          {lotesXml?.map((l: any) => (
                            <CommandItem key={l.lote} value={`lote ${l.lote} ${l.total} itens`} onSelect={() => { setLoteXmlFiltro(l.lote); setLoteXmlOpen(false); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                              <Check className={cn("mr-2 h-4 w-4", loteXmlFiltro === l.lote ? "opacity-100" : "opacity-0")} />
                              Lote {l.lote} ({l.total} itens)
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
              <div>
                <Label>Lote Retorno (Convênio)</Label>
                <Popover open={loteRetornoOpen} onOpenChange={setLoteRetornoOpen}>
                  <PopoverTrigger asChild>
                    <Button disabled={fonteBanco} title={fonteBanco ? "Filtro por lote do retorno ainda não disponível nesta consulta Banco" : undefined} variant="outline" role="combobox" aria-expanded={loteRetornoOpen} className="w-full justify-between font-normal h-9 bg-transparent">
                      {fonteBanco ? "Todos os processados" : loteRetornoFiltro === "todos" ? "Todos" : (() => { const found = lotesRetorno?.find((l: any) => l.lote === loteRetornoFiltro); return found?.protocolo ? `Lote ${loteRetornoFiltro} (Prot. ${found.protocolo})` : `Lote ${loteRetornoFiltro}`; })()}
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[320px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Pesquisar lote ou protocolo..." />
                      <CommandList>
                        <CommandEmpty>Nenhum lote encontrado.</CommandEmpty>
                        <CommandGroup>
                          <CommandItem value="todos" onSelect={() => { setLoteRetornoFiltro("todos"); setLoteRetornoOpen(false); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                            <Check className={cn("mr-2 h-4 w-4", loteRetornoFiltro === "todos" ? "opacity-100" : "opacity-0")} />
                            Todos
                          </CommandItem>
                          {lotesRetorno?.map((l: any) => (
                            <CommandItem key={l.lote} value={`lote ${l.lote} protocolo ${l.protocolo || ''} ${l.total} itens`} onSelect={() => { setLoteRetornoFiltro(l.lote); setLoteRetornoOpen(false); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                              <Check className={cn("mr-2 h-4 w-4", loteRetornoFiltro === l.lote ? "opacity-100" : "opacity-0")} />
                              Lote {l.lote} {l.protocolo ? `(Prot. ${l.protocolo})` : ''} ({l.total} itens)
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
              <div className="lg:col-span-2 xl:col-span-1">
                <Label>Buscar</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    id="conciliacao-busca" aria-label="Buscar" placeholder={fonteBanco ? "Guia, conta, TUSS..." : "Guia, conta, paciente..."}
                    value={busca}
                    onChange={(e) => { setBusca(e.target.value); setPaginaAtual(0); setPaginaConciliados(0); }}
                    className="pl-9"
                  />
                </div>
              </div>
              {(fonteBanco || abaAtiva === 'conciliados' || abaAtiva === 'xml_recurso') && (
                <div>
                  <Label>Prestador</Label>
                  <Select disabled={fonteBanco} value={filtroPrestador} onValueChange={(v) => setFiltroPrestador(v as any)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos</SelectItem>
                      <SelectItem value="proprio">Próprio</SelectItem>
                      <SelectItem value="terceiro">Terceiros</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {fonteBanco ? <div><Label>Data Pagamento</Label><Select value={dataPagtoFiltro} onValueChange={setDataPagtoFiltro}><SelectTrigger aria-label="Data Pagamento"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todas</SelectItem><SelectItem value="mes">Selecionar mês</SelectItem>{/^\d{4}-\d{2}$/.test(dataPagtoFiltro) && <SelectItem value={dataPagtoFiltro}>{dataPagtoFiltro.slice(5)}/{dataPagtoFiltro.slice(0, 4)}</SelectItem>}</SelectContent></Select>{dataPagtoFiltro !== "todos" && <Input className="mt-2" aria-label="Mês do pagamento" type="month" value={dataPagtoFiltro === "mes" ? "" : dataPagtoFiltro} onChange={e => setDataPagtoFiltro(e.target.value || "mes")} />}</div> : abaAtiva === 'conciliados' && (
                <div>
                  <Label>Data Pagamento</Label>
                  <Select value={dataPagtoFiltro} onValueChange={(v) => { setDataPagtoFiltro(v); setPaginaAtual(0); setPaginaConciliados(0); setGuiaConciliadaSelecionada(null); }}>
                    <SelectTrigger>
                      <SelectValue placeholder="Todas" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todas</SelectItem>
                      {datasPagamento?.map((dp: any) => (
                        <SelectItem key={dp.dataPagto} value={dp.dataPagto}>
                          {new Date(dp.dataPagto + 'T12:00:00').toLocaleDateString('pt-BR')} ({dp.total})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
        </div>

        {/* Seção scrollável: abas + conteúdo */}
        <div className="flex-1 overflow-y-auto space-y-4">
        {/* Abas */}
        {fonteBanco ? <>
          {carregandoOpcoesBanco && <p className="text-sm text-muted-foreground" role="status">Carregando fonte Banco…</p>}
          {erroOpcoesBanco ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar a fonte Banco.</p> : opcoesBanco ? <HupConciliacaoPiloto
            key={estabelecimentoId} estabelecimentoId={estabelecimentoId}
            competencia={competenciaFiltro !== "todos" && opcoesBanco?.competencias.includes(competenciaFiltro.replace("-", "/")) ? competenciaFiltro.replace("-", "/") : undefined}
            convenioId={opcoesBanco?.convenios.some(c => c.id === convenioIdNum) ? convenioIdNum : undefined}
            status={statusFiltro as "todos" | "candidato" | "ambiguo" | "sem_candidato" | "medico_direto" | "dados_incompletos" | "misto"}
            busca={busca} mesPagamento={dataPagtoFiltro === "todos" ? undefined : dataPagtoFiltro}
            pagina={paginaBanco} onPaginaChange={setPaginaBanco}
            atualizacao={atualizacaoBanco} /> : null}
        </> : <Tabs value={abaAtiva} onValueChange={(v) => { setAbaAtiva(v); setGuiaConciliadaSelecionada(null); }}>
          <TabsList className="grid w-full grid-cols-3 max-w-xl">
            <TabsTrigger value="conciliados" className="flex items-center gap-2">
              <ListChecks className="w-4 h-4" />
              Conciliados
              {resumoConciliados && (resumoConciliados.totalConciliados + (resumoConciliados.totalGlosaTotal || 0) + (resumoConciliados.totalGlosaParcial || 0) + (resumoConciliados.totalNaoRecebidos || 0)) > 0 && (
                <Badge variant="secondary" className="ml-1 text-xs">
                  {resumoConciliados.totalConciliados + (resumoConciliados.totalGlosaTotal || 0) + (resumoConciliados.totalGlosaParcial || 0) + (resumoConciliados.totalNaoRecebidos || 0)}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="faturamento" className="flex items-center gap-2">
              <Table2 className="w-4 h-4" />
              Faturamento Unificado
            </TabsTrigger>
            <TabsTrigger value="xml_recurso" className="flex items-center gap-2">
              <FileCode className="w-4 h-4" />
              XML Retorno
              {guiasGlosadas && guiasGlosadas.length > 0 && (
                <Badge variant="secondary" className="ml-1 text-xs">
                  {guiasGlosadas.filter((g: any) => !Number(g.xmlGerado)).length}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {/* ==================== ABA CONCILIADOS ==================== */}
          <TabsContent value="conciliados" className="space-y-4 mt-4">
            {/* Se tem guia selecionada, mostra tela de detalhes */}
            {guiaConciliadaSelecionada ? (
              <div className="space-y-4">
                {/* Botão Voltar + Resumo da Guia */}
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div className="flex items-center gap-4">
                    <Button variant="outline" onClick={() => setGuiaConciliadaSelecionada(null)}>
                      <ArrowLeft className="w-4 h-4 mr-2" />
                      Voltar para Lista
                    </Button>
                    <div>
                      <h2 className="text-lg font-bold">
                        Guia: {guiaConciliadaSelecionada.guia || guiaConciliadaSelecionada.numeroGuia || guiaConciliadaSelecionada.contaNumero}
                      </h2>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm text-muted-foreground">
                          {guiaConciliadaSelecionada.pacienteNome || '-'} | {guiaConciliadaSelecionada.convenio || `Convênio ${guiaConciliadaSelecionada.convenioId}`} | {formatarCompetencia(guiaConciliadaSelecionada.competencia)}
                        </p>
                        {Number(guiaConciliadaSelecionada.totalContas) > 1 && (
                          <Badge variant="outline" className="text-xs bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-300" title="Esta guia aparece em múltiplos lotes/contas (Alta Administrativa)">
                            Alta Administrativa ({guiaConciliadaSelecionada.totalContas} contas)
                          </Badge>
                        )}
                        {Number(guiaConciliadaSelecionada.itensAgrupados) > 0 && (
                          <Badge variant="outline" className="text-xs bg-cyan-50 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300 border-cyan-300" title="Itens duplicados foram agrupados para conciliação">
                            {guiaConciliadaSelecionada.itensAgrupados} itens agrupados
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  {Number(guiaConciliadaSelecionada.valorGlosa) > 0 && (
                    <a
                      href="/recurso-glosa-conciliacao"
                      className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-purple-700 transition-colors"
                    >
                      <FileCode className="w-3.5 h-3.5" />
                      Gerar Recurso de Glosa (com Contrato)
                    </a>
                  )}
                </div>

                {/* Cards resumo da guia - formato colorido igual tela principal */}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
                  <Card className="bg-gradient-to-br from-blue-500 to-blue-600 text-white">
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Faturado</p>
                      <p className="text-lg font-bold">{formatarMoeda(Number(guiaConciliadaSelecionada.valorFaturado))}</p>
                      <p className="text-[10px] opacity-70">{guiaConciliadaSelecionada.totalItens} itens</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-gradient-to-br from-green-500 to-green-600 text-white">
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Recebido</p>
                      <p className="text-lg font-bold">{formatarMoeda(Number(guiaConciliadaSelecionada.valorPago))}</p>
                      <p className="text-[10px] opacity-70">
                        {Number(guiaConciliadaSelecionada.valorFaturado) > 0 
                          ? ((Number(guiaConciliadaSelecionada.valorPago) / Number(guiaConciliadaSelecionada.valorFaturado)) * 100).toFixed(0) + '%'
                          : '-'}
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-gradient-to-br from-red-600 to-red-700 text-white">
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Glosado</p>
                      <p className="text-lg font-bold">{formatarMoeda(Number(guiaConciliadaSelecionada.valorGlosa))}</p>
                      <p className="text-[10px] opacity-70">
                        {Number(guiaConciliadaSelecionada.valorFaturado) > 0 
                          ? ((Number(guiaConciliadaSelecionada.valorGlosa) / Number(guiaConciliadaSelecionada.valorFaturado)) * 100).toFixed(0) + '% do faturado'
                          : '-'}
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-gradient-to-br from-teal-500 to-teal-600 text-white">
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Acréscimo</p>
                      <p className="text-lg font-bold">
                        {Number(guiaConciliadaSelecionada.diferenca) < 0 ? formatarMoeda(Math.abs(Number(guiaConciliadaSelecionada.diferenca))) : '-'}
                      </p>
                      <p className="text-[10px] opacity-70">Pagos s/ faturamento</p>
                    </CardContent>
                  </Card>
                  <Card className={`bg-gradient-to-br ${guiaConciliadaSelecionada.statusGuia === 'conciliado' ? 'from-emerald-500 to-emerald-600' : guiaConciliadaSelecionada.statusGuia === 'sem_pagamento' ? 'from-gray-500 to-gray-600' : 'from-orange-500 to-orange-600'} text-white`}>
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Status</p>
                      <p className="text-lg font-bold">
                        {guiaConciliadaSelecionada.statusGuia === 'conciliado' ? 'Conciliado' : guiaConciliadaSelecionada.statusGuia === 'sem_pagamento' ? 'Sem Pgto' : 'Não Conciliado'}
                      </p>
                      <p className="text-[10px] opacity-70">{guiaConciliadaSelecionada.totalItens} itens</p>
                    </CardContent>
                  </Card>
                  <Card className={`bg-gradient-to-br ${Number(guiaConciliadaSelecionada.itensDesassociados || 0) > 0 ? 'from-amber-500 to-amber-600' : 'from-slate-500 to-slate-600'} text-white`}>
                    <CardContent className="p-2">
                      <p className="text-xs opacity-80">Desassociados</p>
                      <p className="text-lg font-bold">{guiaConciliadaSelecionada.itensDesassociados || 0}</p>
                      <p className="text-[10px] opacity-70">itens pendentes</p>
                    </CardContent>
                  </Card>
                </div>

                {/* Tabela de itens detalhados */}
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between flex-wrap gap-3">
                      <CardTitle className="text-lg flex items-center gap-2">
                        <FileText className="w-5 h-5" />
                        Itens da Guia ({itensConciliadosGuia?.filter((i: any) => i.statusConciliacao !== 'absorvido').length || 0})
                      </CardTitle>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Select value={filtroStatusItens} onValueChange={setFiltroStatusItens}>
                          <SelectTrigger className="w-[180px] h-8 text-xs">
                            <SelectValue placeholder="Filtrar status" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="todos">Todos os Itens</SelectItem>
                            <SelectItem value="desassociados">Somente Desassociados</SelectItem>
                            <SelectItem value="associados">Somente Associados</SelectItem>
                            <SelectItem value="acrescimos">Somente Acréscimos</SelectItem>
                          </SelectContent>
                        </Select>
                        {/* Botões de ação de glosa */}
                        {itensConciliadosGuia && itensConciliadosGuia.some((i: any) => i.statusConciliacao === 'nao_recebido' || i.statusConciliacao === 'divergente' || i.statusConciliacao === 'acrescimo') && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-purple-600 border-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950"
                              onClick={() => {
                                setModoGlosa('todos');
                                setModalGlosaAberto(true);
                              }}
                            >
                              <Ban className="w-4 h-4 mr-1" />
                              Glosar Não Recebidos/Acréscimos
                            </Button>
                            {itensSelecionadosGlosa.size > 0 && (
                              <Button
                                size="sm"
                                className="bg-purple-600 hover:bg-purple-700"
                                onClick={() => {
                                  setModoGlosa('selecionados');
                                  setModalGlosaAberto(true);
                                }}
                              >
                                <CheckSquare className="w-4 h-4 mr-1" />
                                Glosar Selecionados ({itensSelecionadosGlosa.size})
                              </Button>
                            )}
                          </>
                        )}
                        {/* Botão reverter glosa */}
                        {itensConciliadosGuia && itensConciliadosGuia.some((i: any) => i.statusConciliacao === 'glosado') && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-orange-600 border-orange-300 hover:bg-orange-50 dark:hover:bg-orange-950"
                            onClick={() => {
                              const glosadoIds = itensConciliadosGuia
                                .filter((i: any) => i.statusConciliacao === 'glosado' && (itensSelecionadosGlosa.size === 0 || itensSelecionadosGlosa.has(i.id)))
                                .map((i: any) => i.id)
                                .filter(Boolean);
                              if (!glosadoIds.length) { toast.error('Nenhum item glosado para reverter'); return; }
                              if (!confirm(`Reverter ${glosadoIds.length} item(ns) glosado(s) para "Não Recebido"?`)) return;
                              reverterGlosaMut.mutate({ ids: glosadoIds, estabelecimentoId });
                            }}
                            disabled={reverterGlosaMut.isPending}
                          >
                            {reverterGlosaMut.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Undo2 className="w-4 h-4 mr-1" />}
                            Reverter Glosa
                          </Button>
                        )}
                        {/* Botão vincular manualmente (conciliação manual) */}
                        {itensConciliadosGuia && (
                          itensConciliadosGuia.some((i: any) => i.statusConciliacao === 'acrescimo') &&
                          itensConciliadosGuia.some((i: any) => ['glosa_total', 'sem_pagamento', 'nao_recebido', 'desassociado'].includes(i.statusConciliacao))
                        ) && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-blue-600 border-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950"
                            onClick={() => {
                              setItensAcrescimoSelecionados([]);
                              setItemCandidatoSelecionado(null);
                              setModalVinculacaoManualAberto(true);
                            }}
                          >
                            <Link2 className="w-4 h-4 mr-1" />
                            Vincular Itens
                          </Button>
                        )}
                        {/* Botão desvincular (se houver itens vinculados manualmente) */}
                        {itensConciliadosGuia && itensConciliadosGuia.some((i: any) => i.metodoConciliacao === 'manual' && i.statusConciliacao !== 'absorvido') && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950"
                            onClick={() => {
                              const manualIds = itensConciliadosGuia
                                .filter((i: any) => i.metodoConciliacao === 'manual' && i.statusConciliacao !== 'absorvido')
                                .map((i: any) => i.id)
                                .filter(Boolean);
                              if (!manualIds.length) { toast.error('Nenhum item vinculado manualmente'); return; }
                              if (!confirm(`Desvincular ${manualIds.length} item(ns) conciliado(s) manualmente?`)) return;
                              desvincularManualMut.mutate({ itemId: manualIds[0], estabelecimentoId });
                            }}
                            disabled={desvincularManualMut.isPending}
                          >
                            {desvincularManualMut.isPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Unlink className="w-4 h-4 mr-1" />}
                            Desvincular
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {isLoadingItensConciliados ? (
                      <div className="space-y-2">
                        {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                      </div>
                    ) : itensConciliadosGuia && itensConciliadosGuia.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full">
                          <thead>
                            <tr className="border-b bg-muted/50">
                              <th className="p-3 w-10">
                                <Checkbox
                                  checked={itensConciliadosGuia.filter((i: any) => i.statusConciliacao === 'nao_recebido' || i.statusConciliacao === 'glosado' || i.statusConciliacao === 'divergente' || i.statusConciliacao === 'acrescimo').length > 0 && itensConciliadosGuia.filter((i: any) => i.statusConciliacao === 'nao_recebido' || i.statusConciliacao === 'glosado' || i.statusConciliacao === 'divergente' || i.statusConciliacao === 'acrescimo').every((i: any) => itensSelecionadosGlosa.has(i.id))}
                                  onCheckedChange={(checked) => {
                                    const novos = new Set(itensSelecionadosGlosa);
                                    itensConciliadosGuia.filter((i: any) => i.statusConciliacao === 'nao_recebido' || i.statusConciliacao === 'glosado' || i.statusConciliacao === 'divergente' || i.statusConciliacao === 'acrescimo').forEach((i: any) => {
                                      if (checked) novos.add(i.id); else novos.delete(i.id);
                                    });
                                    setItensSelecionadosGlosa(novos);
                                  }}
                                />
                              </th>
                              <th className="text-left p-3 font-medium">Código</th>
                              <th className="text-left p-3 font-medium min-w-[200px]">Descrição</th>
                              <th className="text-center p-3 font-medium">Tipo</th>
                              <th className="text-center p-3 font-medium">Data Exec.</th>
                              <th className="text-center p-3 font-medium">Qtd</th>
                              <th className="text-right p-3 font-medium">Faturado</th>
                              <th className="text-right p-3 font-medium">Fat. Processado</th>
                              <th className="text-right p-3 font-medium">Recebido</th>
                              <th className="text-right p-3 font-medium">Glosa</th>
                              <th className="text-left p-3 font-medium min-w-[150px]">Motivo Glosa</th>
                              <th className="text-right p-3 font-medium">Acréscimo</th>
                              <th className="text-center p-3 font-medium">Status</th>
                              <th className="text-center p-3 font-medium">Método</th>
                              <th className="text-center p-3 font-medium">Ação</th>
                            </tr>
                          </thead>
                          <tbody>
                            {itensConciliadosGuia.filter((item: any) => {
                              if (item.statusConciliacao === 'absorvido') return false;
                              if (filtroStatusItens === 'desassociados') {
                                return ['nao_recebido', 'sem_pagamento', 'pendente'].includes(item.statusConciliacao) || (item.codigoGlosa === '9999' && !item.metodoConciliacao);
                              }
                              if (filtroStatusItens === 'associados') {
                                return ['conciliado', 'glosa_total', 'glosa_parcial', 'conciliado_manual'].includes(item.statusConciliacao) || (item.metodoConciliacao && item.statusConciliacao !== 'acrescimo');
                              }
                              if (filtroStatusItens === 'acrescimos') {
                                return item.statusConciliacao === 'acrescimo' || item.statusConciliacao === 'divergente';
                              }
                              return true;
                            }).map((item: any, index: number) => (
                              <tr key={item.id || index} className={`border-b hover:bg-muted/50 ${
                                (item.statusConciliacao === 'divergente' || item.statusConciliacao === 'acrescimo') ? 'bg-teal-50/50 dark:bg-teal-950/20' :
                                item.statusConciliacao === 'nao_recebido' ? 'bg-red-50/50 dark:bg-red-950/20' :
                                item.statusConciliacao === 'glosado' ? 'bg-purple-50/50 dark:bg-purple-950/20' :
                                item.statusConciliacao === 'acrescimo' ? 'bg-teal-50/50 dark:bg-teal-950/20' : ''
                              }`}>
                                <td className="p-3">
                                  {(item.statusConciliacao === 'nao_recebido' || item.statusConciliacao === 'glosado' || item.statusConciliacao === 'divergente' || item.statusConciliacao === 'acrescimo') && item.id ? (
                                    <Checkbox
                                      checked={itensSelecionadosGlosa.has(item.id)}
                                      onCheckedChange={(checked) => {
                                        const novos = new Set(itensSelecionadosGlosa);
                                        if (checked) novos.add(item.id); else novos.delete(item.id);
                                        setItensSelecionadosGlosa(novos);
                                      }}
                                    />
                                  ) : null}
                                </td>
                                <td className="p-3 font-mono text-sm">{item.codigoItem || '-'}</td>
                                <td className="p-3 text-sm max-w-[200px] truncate" title={item.descricaoItem}>{item.descricaoItem || '-'}</td>
                                <td className="p-3 text-center">
                                  {item.tipoItem ? (
                                    <Badge variant="outline" className="text-xs">{item.tipoItem}</Badge>
                                  ) : '-'}
                                </td>
                                <td className="p-3 text-center text-xs text-muted-foreground">
                                  {item.dataExecucao ? formatDateBR(item.dataExecucao) : '-'}
                                </td>
                                <td className="p-3 text-center">{Number(item.quantidade) || 1}</td>
                                <td className="p-3 text-right font-medium text-blue-600">{formatarMoeda(Number(item.valorFaturado))}</td>
                                <td className="p-3 text-right font-medium text-purple-600">{formatarMoeda(Number(item.valorFaturadoProcessado || 0))}</td>
                                <td className="p-3 text-right font-medium text-green-600">{formatarMoeda(Number(item.valorPago))}</td>
                                <td className={`p-3 text-right font-medium ${Number(item.valorGlosa) > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                                  <div>{formatarMoeda(Number(item.valorGlosa))}</div>
                                  {item.valorContratadoTabela !== undefined && (
                                    <div className="mt-0.5 text-[10px] font-normal">
                                      <span className={item.classificacaoAuditoriaContrato === 'glosa_indevida_abaixo_contrato' ? 'text-red-700 font-semibold' : 'text-muted-foreground'}>
                                        Tab: {formatarMoeda(Number(item.valorContratadoTabela))}
                                        {item.classificacaoAuditoriaContrato === 'glosa_indevida_abaixo_contrato' ? ' (Glosa Indevida)' : item.classificacaoAuditoriaContrato === 'ajuste_contratual_legitimo' ? ' (Ajuste Tab.)' : ''}
                                      </span>
                                    </div>
                                  )}
                                </td>
                                <td className="p-3 text-sm max-w-[250px]" title={item.codigoGlosa ? `Cód: ${item.codigoGlosa}${item.motivoGlosa ? ' - ' + item.motivoGlosa : ''}${item.grupoGlosa ? ' [' + item.grupoGlosa + ']' : ''}` : ''}>
                                  {item.codigoGlosa ? (
                                    <div className="text-red-600">
                                      <span className="font-mono text-xs bg-red-100 dark:bg-red-950 px-1 py-0.5 rounded">{item.codigoGlosa}</span>
                                      {item.motivoGlosa && (
                                        <p className="text-xs mt-0.5 leading-tight line-clamp-2">{item.motivoGlosa}</p>
                                      )}
                                      {item.grupoGlosa && (
                                        <span className="text-[10px] text-muted-foreground">[{item.grupoGlosa}]</span>
                                      )}
                                    </div>
                                  ) : '-'}
                                </td>
                                <td className={`p-3 text-right font-medium ${Number(item.diferenca) < 0 ? 'text-teal-600' : 'text-gray-400'}`}>
                                  {Number(item.diferenca) < 0 ? formatarMoeda(Math.abs(Number(item.diferenca))) : '-'}
                                </td>
                                <td className="p-3 text-center">
                                  {getStatusBadge(item.statusConciliacao, item)}
                                  {item.competenciaPagamento && (
                                    <div className="mt-1">
                                      <Badge variant="outline" className="text-[10px] bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-300">
                                        Pago em {item.competenciaPagamento.replace(/^(\d{4})-(\d{2})$/, '$2/$1')}
                                      </Badge>
                                    </div>
                                  )}
                                </td>
                                <td className="p-3 text-center">{getMetodoBadge(item.metodoConciliacao, item)}</td>
                                <td className="p-3 text-center">
                                  {item.codigoGlosa === '9999' &&
                                   item.statusConciliacao === 'glosa_total' &&
                                   !item.metodoConciliacao && item.id ? (
                                    <Button
                                      type="button"
                                      size="icon"
                                      variant="outline"
                                      className="h-7 w-7 text-purple-600 border-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950"
                                      title="Marcar manualmente como glosado"
                                      aria-label={`Marcar item ${item.codigoItem || ''} como glosado`}
                                      disabled={marcarGlosadoMut.isPending}
                                      onClick={() => {
                                        if (window.confirm('Confirmar este item como glosado? A glosa será mantida e apenas o status será alterado.')) {
                                          marcarGlosadoMut.mutate({
                                            itemId: Number(item.id),
                                            estabelecimentoId,
                                          });
                                        }
                                      }}
                                    >
                                      <CheckCircle2 className="h-4 w-4" />
                                    </Button>
                                  ) : item.statusConciliacao === 'glosado' && item.metodoConciliacao === 'manual_confirmacao' ? (
                                    <Badge variant="outline" className="text-[10px] text-purple-700 border-purple-300">Confirmado</Badge>
                                  ) : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="bg-muted/30 font-medium">
                            <tr className="border-t-2">
                              <td className="p-3"></td>
                              <td className="p-3" colSpan={4}>Total</td>
                              <td className="p-3 text-center">{itensConciliadosGuia.reduce((s: number, i: any) => s + (Number(i.quantidade) || 1), 0)}</td>
                              <td className="p-3 text-right text-blue-600">{formatarMoeda(itensConciliadosGuia.reduce((s: number, i: any) => s + Number(i.valorFaturado || 0), 0))}</td>
                              <td className="p-3 text-right text-purple-600">{formatarMoeda(itensConciliadosGuia.reduce((s: number, i: any) => s + Number(i.valorFaturadoProcessado || 0), 0))}</td>
                              <td className="p-3 text-right text-green-600">{formatarMoeda(itensConciliadosGuia.reduce((s: number, i: any) => s + Number(i.valorPago || 0), 0))}</td>
                              <td className="p-3 text-right text-red-600">{formatarMoeda(itensConciliadosGuia.reduce((s: number, i: any) => s + Number(i.valorGlosa || 0), 0))}</td>
                              <td></td>
                              <td className="p-3 text-right text-teal-600">{formatarMoeda(Math.abs(itensConciliadosGuia.reduce((s: number, i: any) => s + (Number(i.diferenca || 0) < 0 ? Number(i.diferenca) : 0), 0)))}</td>
                              <td colSpan={3}></td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    ) : (
                      <p className="text-center text-muted-foreground py-8">Nenhum item encontrado para esta guia.</p>
                    )}
                  </CardContent>
                </Card>
              </div>
            ) : (
              /* Lista de guias agrupadas */
              <>
                {/* Cards de Resumo da Conciliação */}
                {resumoConciliados && (resumoConciliados.totalConciliados + (resumoConciliados.totalGlosaTotal || 0) + (resumoConciliados.totalGlosaParcial || 0) + (resumoConciliados.totalNaoRecebidos || 0) + (resumoConciliados.totalTerceiros || 0)) > 0 ? (
                  <>
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2">
                      <Card className="bg-gradient-to-br from-green-500 to-green-600 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Conciliados</p>
                          <p className="text-lg font-bold">{resumoConciliados.totalConciliados}</p>
                          <p className="text-[10px] opacity-70">{formatarMoeda(resumoConciliados.valorTotalPago)}</p>
                        </CardContent>
                      </Card>

                      <Card className="bg-gradient-to-br from-red-600 to-red-700 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Glosa Total</p>
                          <p className="text-lg font-bold">{resumoConciliados.totalGlosaTotal || 0}</p>
                          <p className="text-[10px] opacity-70">{formatarMoeda(resumoConciliados.valorTotalGlosa)}</p>
                        </CardContent>
                      </Card>

                      <Card className="bg-gradient-to-br from-orange-500 to-orange-600 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Glosa Parcial</p>
                          <p className="text-lg font-bold">{resumoConciliados.totalGlosaParcial || 0}</p>
                          <p className="text-[10px] opacity-70">Parcialmente glosado</p>
                        </CardContent>
                      </Card>

                      <Card className="bg-gradient-to-br from-yellow-500 to-yellow-600 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Sem Pagamento</p>
                          <p className="text-lg font-bold">{resumoConciliados.totalNaoRecebidos || 0}</p>
                          <p className="text-[10px] opacity-70">Sem retorno</p>
                        </CardContent>
                      </Card>

                      {(resumoConciliados.totalTerceiros || 0) > 0 && (
                        <Card className="bg-gradient-to-br from-slate-500 to-slate-600 text-white">
                          <CardContent className="p-2">
                            <p className="text-xs opacity-80">Terceiros</p>
                            <p className="text-lg font-bold">{resumoConciliados.totalTerceiros}</p>
                            <p className="text-[10px] opacity-70">Pago ao terceiro</p>
                          </CardContent>
                        </Card>
                      )}

                      {(resumoConciliados.totalAcrescimos || 0) > 0 && (
                        <Card className="bg-gradient-to-br from-teal-500 to-teal-600 text-white">
                          <CardContent className="p-2">
                            <p className="text-xs opacity-80">Acréscimos</p>
                            <p className="text-lg font-bold">{resumoConciliados.totalAcrescimos}</p>
                            <p className="text-[10px] opacity-70">Pagos s/ faturamento</p>
                          </CardContent>
                        </Card>
                      )}

                      <Card className="bg-gradient-to-br from-blue-500 to-blue-600 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Total Faturado</p>
                          <p className="text-lg font-bold">{formatarMoeda(resumoConciliados.valorTotalFaturado)}</p>
                          <p className="text-[10px] opacity-70">Pago: {formatarMoeda(resumoConciliados.valorTotalPago)}</p>
                        </CardContent>
                      </Card>

                      <Card className="bg-gradient-to-br from-rose-500 to-rose-600 text-white">
                        <CardContent className="p-2">
                          <p className="text-xs opacity-80">Glosa</p>
                          <p className="text-lg font-bold">{formatarMoeda(resumoConciliados.valorTotalGlosa)}</p>
                          <p className="text-[10px] opacity-70">Diferença: {formatarMoeda(resumoConciliados.valorTotalDiferenca)}</p>
                        </CardContent>
                      </Card>
                    </div>

                    {/* Barra de progresso */}
                    {(() => {
                      const total = resumoConciliados.totalConciliados + (resumoConciliados.totalGlosaTotal || 0) + (resumoConciliados.totalGlosaParcial || 0) + (resumoConciliados.totalNaoRecebidos || 0) + (resumoConciliados.totalTerceiros || 0);
                      if (total === 0) return null;
                      return (
                        <div className="space-y-2">
                          <div className="flex h-6 rounded-full overflow-hidden bg-muted">
                            {resumoConciliados.totalConciliados > 0 && (
                              <div className="bg-green-500 flex items-center justify-center text-white text-xs font-medium"
                                style={{ width: `${(resumoConciliados.totalConciliados / total) * 100}%` }}>
                                {((resumoConciliados.totalConciliados / total) * 100).toFixed(0)}%
                              </div>
                            )}
                            {(resumoConciliados.totalGlosaTotal || 0) > 0 && (
                              <div className="bg-red-600 flex items-center justify-center text-white text-xs font-medium"
                                style={{ width: `${((resumoConciliados.totalGlosaTotal || 0) / total) * 100}%` }}>
                                {(((resumoConciliados.totalGlosaTotal || 0) / total) * 100).toFixed(0)}%
                              </div>
                            )}
                            {(resumoConciliados.totalGlosaParcial || 0) > 0 && (
                              <div className="bg-orange-500 flex items-center justify-center text-white text-xs font-medium"
                                style={{ width: `${((resumoConciliados.totalGlosaParcial || 0) / total) * 100}%` }}>
                                {(((resumoConciliados.totalGlosaParcial || 0) / total) * 100).toFixed(0)}%
                              </div>
                            )}
                            {(resumoConciliados.totalNaoRecebidos || 0) > 0 && (
                              <div className="bg-yellow-500 flex items-center justify-center text-white text-xs font-medium"
                                style={{ width: `${((resumoConciliados.totalNaoRecebidos || 0) / total) * 100}%` }}>
                                {(((resumoConciliados.totalNaoRecebidos || 0) / total) * 100).toFixed(0)}%
                              </div>
                            )}
                            {(resumoConciliados.totalTerceiros || 0) > 0 && (
                              <div className="bg-slate-500 flex items-center justify-center text-white text-xs font-medium"
                                style={{ width: `${((resumoConciliados.totalTerceiros || 0) / total) * 100}%` }}>
                                {(((resumoConciliados.totalTerceiros || 0) / total) * 100).toFixed(0)}%
                              </div>
                            )}
                          </div>
                          <div className="flex gap-4 text-xs text-muted-foreground flex-wrap">
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-green-500 inline-block" /> Conciliado</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-red-600 inline-block" /> Glosa Total</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-orange-500 inline-block" /> Glosa Parcial</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-yellow-500 inline-block" /> Sem Pagamento</span>
                            <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-slate-500 inline-block" /> Terceiro</span>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                ) : null}

                {/* Tabela de Guias Agrupadas */}
                <Card>
                  <CardHeader className="pb-3 flex flex-row items-center justify-between">
                    <CardTitle className="text-lg">
                      Guias Conciliadas ({dadosGuiasConciliadas?.total || 0})
                    </CardTitle>
                    <Button variant="outline" size="sm" onClick={exportarConciliadosExcel} disabled={!guiasConciliadas.length || exportandoConciliados}>
                      {exportandoConciliados ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
                      {exportandoConciliados ? "Exportando..." : "Exportar Excel (Completo)"}
                    </Button>
                  </CardHeader>
                  <CardContent>
                    {isLoadingGuiasConciliadas ? (
                      <div className="space-y-2">
                        {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                      </div>
                    ) : guiasConciliadas.length === 0 ? (
                      <div className="text-center py-8 text-muted-foreground">
                        <ListChecks className="w-12 h-12 mx-auto mb-4 opacity-50" />
                        <p>Nenhum resultado de conciliação encontrado.</p>
                        <p className="text-sm mt-2">Clique em "Conciliar Automaticamente" para executar o cruzamento.</p>
                      </div>
                    ) : (
                      <>
                        <ConciliacaoGuiasTabela
                          rows={guiasConciliadas.map((guia: any, index: number) => ({
                            chave: `${guia.guia}-${index}`,
                            guia: guia.guia || "",
                            paciente: guia.pacienteNome || null,
                            competencia: guia.competencia || "",
                            lote: guia.loteXml || guia.loteRetorno || null,
                            protocolo: guia.protocoloXml || guia.protocoloRetorno || null,
                            totalItens: Number(guia.totalItens || 0),
                            valorFaturado: String(guia.valorFaturado ?? 0),
                            valorRecebido: String(guia.valorPago ?? 0),
                            valorGlosado: String(guia.valorGlosa ?? 0),
                            valorAcrescimo: Number(guia.diferenca) < 0 ? String(Math.abs(Number(guia.diferenca))) : null,
                            statusLabel: guia.statusGuia === "conciliado" ? "Conciliado" : guia.statusGuia === "sem_pagamento" ? "Sem Pagamento" : "Não Conciliado",
                            statusVariant: guia.statusGuia === "conciliado" ? "conciliado" as const : guia.statusGuia === "sem_pagamento" ? "sem_pagamento" as const : "nao_conciliado" as const,
                            desassociados: Number(guia.itensDesassociados || 0),
                            dots: [
                              ...(Number(guia.itensConciliados) > 0 ? [{label:`${guia.itensConciliados} OK`,color:"bg-green-500"}] : []),
                              ...(Number(guia.itensAcrescimos || guia.itensDivergentes) > 0 ? [{label:`${guia.itensAcrescimos || guia.itensDivergentes} acrésc.`,color:"bg-teal-500"}] : []),
                              ...(Number(guia.itensNaoRecebidos) > 0 ? [{label:`${guia.itensNaoRecebidos} N/R`,color:"bg-red-500"}] : []),
                              ...(Number(guia.itensTerceiros) > 0 ? [{label:`${guia.itensTerceiros} terceiro(s)`,color:"bg-orange-500"}] : []),
                              ...(Number(guia.itensGlosados) > 0 ? [{label:`${guia.itensGlosados} glosado(s)`,color:"bg-red-700"}] : []),
                            ],
                            pacienteBadges: <>
                              {Number(guia.totalContas) > 1 && <Badge variant="outline" className="ml-1 text-[10px] bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-300">Alta Adm.</Badge>}
                              {Number(guia.itensAgrupados) > 0 && <Badge variant="outline" className="ml-1 text-[10px] bg-cyan-50 dark:bg-cyan-950 text-cyan-700 dark:text-cyan-300 border-cyan-300">{guia.itensAgrupados} agrup.</Badge>}
                              {isTerceiro(guia) && <Badge variant="outline" className="ml-1 text-[10px] bg-orange-50 dark:bg-orange-950 text-orange-700 dark:text-orange-300 border-orange-300">Terceiro</Badge>}
                            </>,
                          }))}
                          formatarCompetencia={formatarCompetencia}
                          onAbrir={chave => {
                            const guia = guiasConciliadas.find((g: any, index: number) => `${g.guia}-${index}` === chave);
                            if (guia) setGuiaConciliadaSelecionada(guia);
                          }}
                        />

                        {/* Paginação */}
                        {totalPaginasConciliados > 1 && (
                          <div className="flex flex-col sm:flex-row items-center justify-between mt-4 gap-2">
                            <p className="text-sm text-muted-foreground">
                              Página {paginaConciliados + 1} de {totalPaginasConciliados} ({dadosGuiasConciliadas?.total} guias)
                            </p>
                            <div className="flex gap-2">
                              <Button variant="outline" size="sm" onClick={() => setPaginaConciliados(p => Math.max(0, p - 1))} disabled={paginaConciliados === 0}>
                                Anterior
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => setPaginaConciliados(p => Math.min(totalPaginasConciliados - 1, p + 1))} disabled={paginaConciliados >= totalPaginasConciliados - 1}>
                                Próxima
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </CardContent>
                </Card>
              </>
            )}
          </TabsContent>

          {/* ==================== ABA FATURAMENTO UNIFICADO ==================== */}
          <TabsContent value="faturamento" className="space-y-4 mt-4">
            {/* Cards de Resumo do Faturamento */}
            {isLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {[...Array(4)].map((_, i) => (
                  <Card key={i}><CardContent className="p-4"><Skeleton className="h-4 w-24 mb-2" /><Skeleton className="h-8 w-32" /></CardContent></Card>
                ))}
              </div>
            ) : resumo && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <Card className="bg-gradient-to-br from-blue-500 to-blue-600 text-white">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm opacity-80">Total Faturado</p>
                        <p className="text-2xl font-bold">{formatarMoeda(Number(resumo.totalFaturado))}</p>
                        <p className="text-xs opacity-70">{resumo.totalContas} guias / {resumo.totalItens} itens</p>
                      </div>
                      <DollarSign className="w-10 h-10 opacity-50" />
                    </div>
                  </CardContent>
                </Card>

                <Card className="bg-gradient-to-br from-green-500 to-green-600 text-white">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm opacity-80">Total Pago</p>
                        <p className="text-2xl font-bold">{formatarMoeda(Number(resumo.totalPago))}</p>
                        <p className="text-xs opacity-70">
                          {Number(resumo.totalFaturado) > 0 
                            ? ((Number(resumo.totalPago) / Number(resumo.totalFaturado)) * 100).toFixed(1) 
                            : 0}%
                        </p>
                      </div>
                      <TrendingUp className="w-10 h-10 opacity-50" />
                    </div>
                  </CardContent>
                </Card>

                <Card className="bg-gradient-to-br from-red-500 to-red-600 text-white">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm opacity-80">Total Glosado</p>
                        <p className="text-2xl font-bold">{formatarMoeda(Number(resumo.totalGlosado))}</p>
                        <p className="text-xs opacity-70">
                          {Number(resumo.totalFaturado) > 0 
                            ? ((Number(resumo.totalGlosado) / Number(resumo.totalFaturado)) * 100).toFixed(1) 
                            : 0}%
                        </p>
                      </div>
                      <TrendingDown className="w-10 h-10 opacity-50" />
                    </div>
                  </CardContent>
                </Card>

                <Card className="bg-gradient-to-br from-purple-500 to-purple-600 text-white">
                  <CardContent className="p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm opacity-80">Status</p>
                        <div className="flex gap-2 mt-1 text-xs flex-wrap">
                          <span className="bg-white/20 px-2 py-0.5 rounded">{resumo.itensConciliados} OK</span>
                          <span className="bg-white/20 px-2 py-0.5 rounded">{resumo.itensAcrescimos || resumo.itensDivergentes} Acrésc.</span>
                        </div>
                        <div className="flex gap-2 mt-1 text-xs flex-wrap">
                          <span className="bg-white/20 px-2 py-0.5 rounded">{resumo.itensPendentes} Pend.</span>
                          <span className="bg-white/20 px-2 py-0.5 rounded">{resumo.itensNaoRecebidos} N/R</span>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Tabela de Guias */}
            <Card>
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <CardTitle className="text-lg">
                  Guias / Contas ({dadosGuias?.total || 0})
                </CardTitle>
                <Button variant="outline" size="sm" onClick={exportarFaturamentoExcel} disabled={!contas.length}>
                  <Download className="w-4 h-4 mr-2" />
                  Exportar Excel
                </Button>
              </CardHeader>
              <CardContent>
                {isLoading ? (
                  <div className="space-y-2">
                    {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                  </div>
                ) : contas.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <FileText className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>Nenhuma guia encontrada.</p>
                    <p className="text-sm mt-2">Clique em "Popular Dados" para importar do Warleine e XML TISS.</p>
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b">
                            <th className="text-left p-3 font-medium">Guia/Conta</th>
                            <th className="text-left p-3 font-medium">Paciente</th>
                            <th className="text-left p-3 font-medium">Convênio</th>
                            <th className="text-left p-3 font-medium">Comp.</th>
                            <th className="text-center p-3 font-medium">Origem</th>
                            <th className="text-center p-3 font-medium">Itens</th>
                            <th className="text-right p-3 font-medium">Faturado</th>
                            <th className="text-right p-3 font-medium">Pago</th>
                            <th className="text-right p-3 font-medium">Glosado</th>
                            <th className="text-center p-3 font-medium">Status</th>
                            <th className="text-center p-3 font-medium">Ações</th>
                          </tr>
                        </thead>
                        <tbody>
                          {contas.map((conta: any, index: number) => (
                            <tr key={`${conta.contaNumero || conta.numeroGuia}-${index}`} className="border-b hover:bg-muted/50">
                              <td className="p-3">
                                <div className="font-medium font-mono text-sm">{conta.contaNumero || conta.numeroGuia || '-'}</div>
                              </td>
                              <td className="p-3 text-sm max-w-[200px] truncate" title={conta.pacienteNome}>
                                {conta.pacienteNome || '-'}
                              </td>
                              <td className="p-3 text-sm max-w-[150px] truncate" title={conta.convenio}>
                                {conta.convenio || '-'}
                              </td>
                              <td className="p-3 text-sm">{formatarCompetencia(conta.competencia)}</td>
                              <td className="p-3 text-center">
                                <Badge variant="outline" className="text-xs">
                                  {conta.origemSistema === 'WARLEINE' ? 'Warleine' : 'XML'}
                                </Badge>
                              </td>
                              <td className="p-3 text-center">{conta.totalItens || 0}</td>
                              <td className="p-3 text-right font-medium text-blue-600">{formatarMoeda(Number(conta.valorFaturado))}</td>
                              <td className="p-3 text-right font-medium text-green-600">{formatarMoeda(Number(conta.valorPago))}</td>
                              <td className="p-3 text-right font-medium text-red-600">{formatarMoeda(Number(conta.valorGlosa))}</td>
                              <td className="p-3 text-center">{getStatusBadge(conta.statusConciliacao || 'pendente')}</td>
                              <td className="p-3 text-center">
                                <div className="flex items-center justify-center gap-1">
                                  <Button variant="ghost" size="sm" onClick={() => abrirDetalhes(conta)} title="Ver detalhes">
                                    <Eye className="w-4 h-4" />
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => abrirVinculacao(conta)} title="Vincular com recebimento">
                                    <Link2 className="w-4 h-4" />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Paginação */}
                    {totalPaginas > 1 && (
                      <div className="flex flex-col sm:flex-row items-center justify-between mt-4 gap-2">
                        <p className="text-sm text-muted-foreground">
                          Página {paginaAtual + 1} de {totalPaginas} ({dadosGuias?.total} guias)
                        </p>
                        <div className="flex gap-2">
                          <Button variant="outline" size="sm" onClick={() => setPaginaAtual(p => Math.max(0, p - 1))} disabled={paginaAtual === 0}>
                            Anterior
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => setPaginaAtual(p => Math.min(totalPaginas - 1, p + 1))} disabled={paginaAtual >= totalPaginas - 1}>
                            Próxima
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ==================== ABA XML RECURSO ==================== */}
          <TabsContent value="xml_recurso" className="space-y-4 mt-4">
            {/* Cards de resumo */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Card className="bg-purple-50 dark:bg-purple-950 border-purple-200">
                <CardContent className="p-4 text-center">
                  <Ban className="w-6 h-6 mx-auto text-purple-600 mb-1" />
                  <p className="text-xs text-muted-foreground">Total de Guias</p>
                  <p className="text-2xl font-bold text-purple-600">{guiasGlosadas?.length || 0}</p>
                </CardContent>
              </Card>
              <Card className="bg-orange-50 dark:bg-orange-950 border-orange-200">
                <CardContent className="p-4 text-center">
                  <FileCode className="w-6 h-6 mx-auto text-orange-600 mb-1" />
                  <p className="text-xs text-muted-foreground">Pendentes XML</p>
                  <p className="text-2xl font-bold text-orange-600">{guiasGlosadas?.filter((g: any) => !Number(g.xmlGerado)).length || 0}</p>
                </CardContent>
              </Card>
              <Card className="bg-green-50 dark:bg-green-950 border-green-200">
                <CardContent className="p-4 text-center">
                  <CheckCircle2 className="w-6 h-6 mx-auto text-green-600 mb-1" />
                  <p className="text-xs text-muted-foreground">XML Gerados</p>
                  <p className="text-2xl font-bold text-green-600">{guiasGlosadas?.filter((g: any) => Number(g.xmlGerado)).length || 0}</p>
                </CardContent>
              </Card>
              <Card className="bg-blue-50 dark:bg-blue-950 border-blue-200">
                <CardContent className="p-4 text-center">
                  <DollarSign className="w-6 h-6 mx-auto text-blue-600 mb-1" />
                  <p className="text-xs text-muted-foreground">Valor Total Faturado</p>
                  <p className="text-lg font-bold text-blue-600">{formatarMoeda(guiasGlosadas?.reduce((sum: number, g: any) => sum + Number(g.valorFaturado || 0), 0) || 0)}</p>
                </CardContent>
              </Card>
            </div>

            {/* Ações em lote */}
            {guiasSelecionadasXml.size > 0 && (
              <Card className="border-primary bg-primary/5">
                <CardContent className="p-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckSquare className="w-5 h-5 text-primary" />
                    <span className="font-medium">{guiasSelecionadasXml.size} guia(s) selecionada(s)</span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setGuiasSelecionadasXml(new Set())}
                    >
                      Limpar Seleção
                    </Button>
                    <Button
                      size="sm"
                      className="bg-purple-600 hover:bg-purple-700"
                      onClick={() => setModalXmlAberto(true)}
                    >
                      <FileCode className="w-4 h-4 mr-2" />
                      Gerar XML em Lote ({guiasSelecionadasXml.size} guias)
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Tabela de guias glosadas */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Ban className="w-5 h-5 text-purple-600" />
                    Guias Disponíveis para XML
                  </CardTitle>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const naoGeradas = guiasGlosadas?.filter((g: any) => !Number(g.xmlGerado)).map((g: any) => String(g.numeroGuia)) || [];
                        setGuiasSelecionadasXml(new Set(naoGeradas));
                      }}
                    >
                      Selecionar Todas Pendentes
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const todas = guiasGlosadas?.map((g: any) => String(g.numeroGuia)) || [];
                        setGuiasSelecionadasXml(new Set(todas));
                      }}
                    >
                      Selecionar Todas
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {isLoadingGuiasGlosadas ? (
                  <div className="space-y-2">
                    {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                  </div>
                ) : guiasGlosadas && guiasGlosadas.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="p-2 w-10">
                            <Checkbox
                              checked={guiasSelecionadasXml.size > 0 && guiasSelecionadasXml.size === guiasGlosadas.length}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  const todas = guiasGlosadas.map((g: any) => String(g.numeroGuia));
                                  setGuiasSelecionadasXml(new Set(todas));
                                } else {
                                  setGuiasSelecionadasXml(new Set());
                                }
                              }}
                            />
                          </th>
                          <th className="text-left p-2 font-medium">Guia</th>
                          <th className="text-left p-2 font-medium">Convênio</th>
                          <th className="text-left p-2 font-medium">Competência</th>
                          <th className="text-left p-2 font-medium">Lote</th>
                          <th className="text-left p-2 font-medium">Protocolo</th>
                          <th className="text-center p-2 font-medium">Itens</th>
                          <th className="text-right p-2 font-medium">Valor Faturado</th>
                          <th className="text-right p-2 font-medium">Valor Recebido</th>
                          <th className="text-right p-2 font-medium">Valor Glosado</th>
                          <th className="text-center p-2 font-medium">XML</th>
                          <th className="text-center p-2 font-medium">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {guiasGlosadas.filter((g: any) => {
                          if (filtroPrestador === 'todos') return true;
                          const terceiro = isTerceiro(g);
                          return filtroPrestador === 'terceiro' ? terceiro : !terceiro;
                        }).map((guia: any) => {
                          const xmlGerado = Number(guia.xmlGerado) > 0;
                          const guiaKey = String(guia.numeroGuia);
                          const terceiro = isTerceiro(guia);
                          return (
                            <tr key={guiaKey} className={`border-b hover:bg-muted/30 ${terceiro ? 'bg-orange-50/50 dark:bg-orange-950/20' : ''} ${xmlGerado ? 'bg-green-50/50 dark:bg-green-950/20' : ''}`}>
                              <td className="p-2">
                                <Checkbox
                                  checked={guiasSelecionadasXml.has(guiaKey)}
                                  onCheckedChange={(checked) => {
                                    const newSet = new Set(guiasSelecionadasXml);
                                    if (checked) newSet.add(guiaKey);
                                    else newSet.delete(guiaKey);
                                    setGuiasSelecionadasXml(newSet);
                                  }}
                                />
                              </td>
                              <td className="p-2 font-mono text-sm font-medium">
                                {guia.numeroGuia}
                                {terceiro && (
                                  <Badge variant="outline" className="ml-1 text-[10px] bg-orange-50 dark:bg-orange-950 text-orange-700 dark:text-orange-300 border-orange-300">Terceiro</Badge>
                                )}
                              </td>
                              <td className="p-2 text-sm">{guia.convenio || '-'}</td>
                              <td className="p-2 text-sm">{formatarCompetencia(guia.competencia)}</td>
                              <td className="p-2 text-sm font-mono">{guia.loteXml || guia.loteRetorno || '-'}</td>
                              <td className="p-2 text-sm font-mono">{guia.protocoloXml || guia.protocoloRetorno || '-'}</td>
                              <td className="p-2 text-center">{guia.totalItens}</td>
                              <td className="p-2 text-right text-blue-600 font-medium">{formatarMoeda(Number(guia.valorFaturado))}</td>
                              <td className="p-2 text-right text-green-600 font-medium">{formatarMoeda(Number(guia.valorPago))}</td>
                              <td className="p-2 text-right text-red-600 font-medium">{formatarMoeda(Number(guia.valorGlosa))}</td>
                              <td className="p-2 text-center">
                                {xmlGerado ? (
                                  <Badge className="bg-green-500 hover:bg-green-600">
                                    <CheckCircle2 className="w-3 h-3 mr-1" />
                                    Gerado
                                  </Badge>
                                ) : (
                                  <Badge variant="outline" className="text-orange-600 border-orange-300">
                                    <Clock className="w-3 h-3 mr-1" />
                                    Pendente
                                  </Badge>
                                )}
                              </td>
                              <td className="p-2 text-center">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className={xmlGerado ? "text-blue-600 border-blue-300 hover:bg-blue-50" : "text-purple-600 border-purple-300 hover:bg-purple-50"}
                                  onClick={() => {
                                    setGuiasSelecionadasXml(new Set([guiaKey]));
                                    setModalXmlAberto(true);
                                  }}
                                >
                                  <FileCode className="w-3 h-3 mr-1" />
                                  {xmlGerado ? 'Regerar' : 'Gerar XML'}
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {/* Controles de paginação */}
                    {totalPaginasXmlRetorno > 1 && (
                      <div className="flex items-center justify-between mt-4 pt-4 border-t">
                        <p className="text-sm text-muted-foreground">
                          Mostrando {paginaXmlRetorno * XML_RETORNO_POR_PAGINA + 1}–{Math.min((paginaXmlRetorno + 1) * XML_RETORNO_POR_PAGINA, totalGuiasGlosadas)} de {totalGuiasGlosadas} guias
                        </p>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={paginaXmlRetorno === 0}
                            onClick={() => setPaginaXmlRetorno(p => p - 1)}
                          >
                            Anterior
                          </Button>
                          <span className="text-sm font-medium">
                            Pág. {paginaXmlRetorno + 1} / {totalPaginasXmlRetorno}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={paginaXmlRetorno >= totalPaginasXmlRetorno - 1}
                            onClick={() => setPaginaXmlRetorno(p => p + 1)}
                          >
                            Próxima
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Ban className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>Nenhuma guia conciliada encontrada.</p>
                    <p className="text-sm">Execute a conciliação automática primeiro.</p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Histórico de XMLs gerados */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg flex items-center gap-2">
                  <Package className="w-5 h-5 text-green-600" />
                  Histórico de XMLs Gerados
                </CardTitle>
              </CardHeader>
              <CardContent>
                {isLoadingXmlsGerados ? (
                  <div className="space-y-2">
                    {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
                  </div>
                ) : xmlsGerados && xmlsGerados.registros.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="text-left p-2 font-medium">Arquivo</th>
                          <th className="text-left p-2 font-medium">Convênio</th>
                          <th className="text-left p-2 font-medium">Tipo</th>
                          <th className="text-center p-2 font-medium">Guias</th>
                          <th className="text-center p-2 font-medium">Itens</th>
                          <th className="text-right p-2 font-medium">Valor Glosado</th>
                          <th className="text-left p-2 font-medium">Data Geração</th>
                          <th className="text-center p-2 font-medium">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {xmlsGerados.registros.map((xml: any) => (
                          <tr key={xml.id} className="border-b hover:bg-muted/30">
                            <td className="p-2 text-sm font-mono">{xml.nomeArquivo}</td>
                            <td className="p-2 text-sm">{xml.convenioNome || '-'}</td>
                            <td className="p-2">
                              <Badge variant="outline" className="text-xs">
                                {xml.tipo === 'lote' ? 'Lote' : 'Individual'}
                              </Badge>
                            </td>
                            <td className="p-2 text-center">{xml.totalGuias}</td>
                            <td className="p-2 text-center">{xml.totalItens}</td>
                            <td className="p-2 text-right text-red-600 font-medium">{formatarMoeda(Number(xml.valorTotalGlosado))}</td>
                            <td className="p-2 text-sm">{xml.createdAt ? formatDateTimeBR(xml.createdAt) : '-'}</td>
                            <td className="p-2 text-center">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  if (xml.xmlUrl) window.open(xml.xmlUrl, '_blank');
                                }}
                              >
                                <FileDown className="w-3 h-3 mr-1" />
                                Download
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Package className="w-12 h-12 mx-auto mb-4 opacity-50" />
                    <p>Nenhum XML gerado ainda.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>}

        </div>

        {!fonteBanco && <>
        {/* Modal de Geração de XML */}
        <Dialog open={modalXmlAberto} onOpenChange={setModalXmlAberto}>
          <DialogContent className="max-w-[600px]">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileCode className="w-5 h-5 text-purple-600" />
                Gerar XML de Recurso de Glosa
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="bg-muted/50 p-3 rounded-lg">
                <p className="text-sm font-medium">Guias selecionadas: <span className="text-purple-600">{guiasSelecionadasXml.size}</span></p>
                <p className="text-xs text-muted-foreground mt-1">
                  {Array.from(guiasSelecionadasXml).slice(0, 10).join(', ')}
                  {guiasSelecionadasXml.size > 10 && ` e mais ${guiasSelecionadasXml.size - 10}...`}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Registro ANS (opcional)</Label>
                  <Input
                    placeholder="Ex: 346659"
                    value={xmlRegistroANS}
                    onChange={(e) => setXmlRegistroANS(e.target.value)}
                  />
                </div>
                <div>
                  <Label>CNPJ Operadora (opcional)</Label>
                  <Input
                    placeholder="Ex: 01234567000100"
                    value={xmlCnpjOperadora}
                    onChange={(e) => setXmlCnpjOperadora(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Número Protocolo (opcional)</Label>
                  <Input
                    placeholder="Preenchido automaticamente"
                    value={xmlNumeroProtocolo}
                    onChange={(e) => setXmlNumeroProtocolo(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Data Protocolo (opcional)</Label>
                  <Input
                    type="date"
                    value={xmlDataProtocolo}
                    onChange={(e) => setXmlDataProtocolo(e.target.value)}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                O XML será gerado no formato TISS (Demonstrativo de Análise de Conta) compatível com importação no TASY.
                Campos opcionais serão preenchidos automaticamente quando possível.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setModalXmlAberto(false)}>Cancelar</Button>
              <Button
                className="bg-purple-600 hover:bg-purple-700"
                onClick={() => {
                  const guias = Array.from(guiasSelecionadasXml);
                  // Pegar o convenioId da primeira guia selecionada
                  const primeiraGuia = guiasGlosadas?.find((g: any) => String(g.numeroGuia) === guias[0]);
                  gerarXmlMut.mutate({
                    estabelecimentoId,
                    guias,
                    convenioId: primeiraGuia?.convenioId ? Number(primeiraGuia.convenioId) : undefined,
                    registroANS: xmlRegistroANS || undefined,
                    cnpjOperadora: xmlCnpjOperadora || undefined,
                    numeroProtocolo: xmlNumeroProtocolo || undefined,
                    dataProtocolo: xmlDataProtocolo || undefined,
                  });
                }}
                disabled={gerarXmlMut.isPending || guiasSelecionadasXml.size === 0}
              >
                {gerarXmlMut.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <FileCode className="w-4 h-4 mr-2" />
                )}
                {gerarXmlMut.isPending ? 'Gerando...' : `Gerar XML (${guiasSelecionadasXml.size} guia${guiasSelecionadasXml.size > 1 ? 's' : ''})`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Detalhes da Guia (aba faturamento) */}
        <Dialog open={modalDetalhesAberto} onOpenChange={setModalDetalhesAberto}>
          <DialogContent className="max-w-[95vw] max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileText className="w-5 h-5" />
                Detalhes da Guia: {guiaSelecionada?.contaNumero || guiaSelecionada?.numeroGuia}
              </DialogTitle>
            </DialogHeader>

            {isLoadingItens ? (
              <div className="space-y-4">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-40 w-full" />
              </div>
            ) : itensGuia && itensGuia.length > 0 ? (
              <div className="space-y-4">
                <div className="overflow-x-auto max-h-[500px]">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-background">
                      <tr className="border-b">
                        <th className="text-left p-2 font-medium">Código</th>
                        <th className="text-left p-2 font-medium min-w-[250px]">Descrição</th>
                        <th className="text-left p-2 font-medium">Tipo</th>
                        <th className="text-center p-2 font-medium">Qtd</th>
                        <th className="text-right p-2 font-medium">Faturado (XML)</th>
                        <th className="text-right p-2 font-medium">Tabela Contrato</th>
                        <th className="text-right p-2 font-medium">Pago</th>
                        <th className="text-right p-2 font-medium">Glosado</th>
                        <th className="text-left p-2 font-medium">Data Exec.</th>
                        <th className="text-center p-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {itensGuia.map((item: any, index: number) => (
                        <tr key={item.id || index} className={`border-b ${Number(item.valorGlosado) > 0 ? 'bg-red-50 dark:bg-red-950/30' : ''}`}>
                          <td className="p-2 font-mono text-sm">{item.codigoItem || '-'}</td>
                          <td className="p-2 text-sm">{item.descricaoItem || '-'}</td>
                          <td className="p-2"><Badge variant="secondary" className="text-xs">{item.tipoItem || '-'}</Badge></td>
                          <td className="p-2 text-center">{item.quantidade || 1}</td>
                          <td className="p-2 text-right text-blue-600">{formatarMoeda(Number(item.valorFaturado ?? item.valorTotal ?? 0))}</td>
                          <td className="p-2 text-right">
                            {item.valorContratadoTotal != null ? (
                              <div className="flex flex-col items-end">
                                <span className="font-semibold text-emerald-700">{formatarMoeda(Number(item.valorContratadoTotal))}</span>
                                {item.statusCobrancaContrato === 'cobranca_menor_contrato' && (
                                  <Badge className="bg-red-600 text-white text-[10px] px-1 py-0">Cobrado a Menor</Badge>
                                )}
                                {item.statusCobrancaContrato === 'cobranca_maior_contrato' && (
                                  <Badge className="bg-amber-500 text-white text-[10px] px-1 py-0">Acima da Tabela</Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground" title={
                                item.statusAuditoriaContrato === 'indisponivel' || item.statusCobrancaContrato === 'auditoria_indisponivel'
                                  ? 'Falha na auditoria contratual. Não representa ausência de tabela ou preço.'
                                  : item.statusAuditoriaContrato === 'indeterminado' || item.statusCobrancaContrato === 'indeterminado'
                                    ? 'Não há base temporal/preço aplicável autoritativo para este item. Nenhum valor foi estimado.'
                                    : 'Sem preço contratual aplicável informado para este item.'
                              }>{item.statusAuditoriaContrato === 'indisponivel' || item.statusCobrancaContrato === 'auditoria_indisponivel'
                                  ? 'Auditoria indisponível'
                                  : item.statusAuditoriaContrato === 'indeterminado' || item.statusCobrancaContrato === 'indeterminado'
                                    ? 'Base indeterminada' : '—'}</span>
                            )}
                          </td>
                          <td className="p-2 text-right text-green-600">{formatarMoeda(Number(item.valorPago))}</td>
                          <td className="p-2 text-right text-red-600">{formatarMoeda(Number(item.valorGlosado ?? item.valorGlosa ?? 0))}</td>
                          <td className="p-2 text-sm">{item.dataExecucao ? formatDateBR(item.dataExecucao) : '-'}</td>
                          <td className="p-2 text-center">{getStatusBadge(item.statusConciliacao || 'pendente', item)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="text-center text-muted-foreground py-8">Nenhum item encontrado para esta guia.</p>
            )}
          </DialogContent>
        </Dialog>

        {/* Modal de Vinculação Manual */}
        <Dialog open={modalVinculacaoAberto} onOpenChange={setModalVinculacaoAberto}>
          <DialogContent className="max-w-[800px] max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Link2 className="w-5 h-5" />
                Vincular Guia com Recebimento
              </DialogTitle>
            </DialogHeader>

            {faturamentoParaVincular && (
              <div className="space-y-4">
                <Card className="bg-blue-50 dark:bg-blue-950">
                  <CardContent className="p-4">
                    <p className="text-sm font-medium text-blue-700 dark:text-blue-300">Guia/Conta do Faturamento</p>
                    <div className="grid grid-cols-2 gap-2 mt-2 text-sm">
                      <div><span className="text-muted-foreground">Guia:</span> {faturamentoParaVincular.contaNumero || faturamentoParaVincular.numeroGuia}</div>
                      <div><span className="text-muted-foreground">Paciente:</span> {faturamentoParaVincular.pacienteNome || '-'}</div>
                      <div><span className="text-muted-foreground">Convênio:</span> {faturamentoParaVincular.convenio || '-'}</div>
                      <div><span className="text-muted-foreground">Valor:</span> {formatarMoeda(Number(faturamentoParaVincular.valorFaturado))}</div>
                    </div>
                  </CardContent>
                </Card>

                <div>
                  <Label>Buscar recebimento por nome do paciente (min. 3 caracteres)</Label>
                  <div className="relative mt-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input placeholder="Nome do paciente..." value={buscaVinculacao} onChange={(e) => setBuscaVinculacao(e.target.value)} className="pl-9" />
                  </div>
                </div>

                {isLoadingCandidatos ? (
                  <div className="space-y-2">
                    {[...Array(3)].map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
                  </div>
                ) : recebimentosCandidatos && recebimentosCandidatos.length > 0 ? (
                  <div className="space-y-2 max-h-[300px] overflow-y-auto">
                    {recebimentosCandidatos.map((rec: any) => (
                      <Card key={`${rec.origem}-${rec.id}`} className="hover:bg-muted/50 cursor-pointer" onClick={() => confirmarVinculacao(rec)}>
                        <CardContent className="p-3">
                          <div className="flex items-center justify-between">
                            <div className="text-sm">
                              <div className="font-medium">{rec.nomeBeneficiario || '-'}</div>
                              <div className="text-muted-foreground">
                                Guia: {rec.numeroGuia || '-'} | Código: {rec.codigoItem || '-'} | {rec.descricaoItem || '-'}
                              </div>
                              <div className="text-muted-foreground">
                                Pago: <span className="text-green-600 font-medium">{formatarMoeda(Number(rec.valorPago))}</span>
                                {Number(rec.valorGlosa) > 0 && (
                                  <> | Glosa: <span className="text-red-600">{formatarMoeda(Number(rec.valorGlosa))}</span></>
                                )}
                              </div>
                            </div>
                            <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); confirmarVinculacao(rec); }}>
                              <Link2 className="w-4 h-4 mr-1" />
                              Vincular
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : buscaVinculacao.length >= 3 ? (
                  <p className="text-center text-muted-foreground py-4">Nenhum recebimento encontrado para "{buscaVinculacao}".</p>
                ) : (
                  <p className="text-center text-muted-foreground py-4">Digite pelo menos 3 caracteres para buscar.</p>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Modal de Resultado da Conciliação Automática */}
        <Dialog open={modalResultadoAberto} onOpenChange={setModalResultadoAberto}>
          <DialogContent className="max-w-[700px] max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-primary" />
                Resultado da Conciliação Automática
              </DialogTitle>
            </DialogHeader>

            {resultadoConciliacao && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Card className="bg-blue-50 dark:bg-blue-950">
                    <CardContent className="p-3 text-center">
                      <p className="text-xs text-muted-foreground">Processados</p>
                      <p className="text-2xl font-bold text-blue-600">{resultadoConciliacao.totalProcessados}</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-green-50 dark:bg-green-950">
                    <CardContent className="p-3 text-center">
                      <p className="text-xs text-muted-foreground">Conciliados</p>
                      <p className="text-2xl font-bold text-green-600">{resultadoConciliacao.totalConciliados}</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-red-50 dark:bg-red-950">
                    <CardContent className="p-3 text-center">
                      <p className="text-xs text-muted-foreground">Glosa Total</p>
                      <p className="text-2xl font-bold text-red-600">{resultadoConciliacao.totalGlosaTotal || 0}</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-orange-50 dark:bg-orange-950">
                    <CardContent className="p-3 text-center">
                      <p className="text-xs text-muted-foreground">Glosa Parcial</p>
                      <p className="text-2xl font-bold text-orange-600">{resultadoConciliacao.totalGlosaParcial || 0}</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-yellow-50 dark:bg-yellow-950">
                    <CardContent className="p-3 text-center">
                      <p className="text-xs text-muted-foreground">Sem Pagamento</p>
                      <p className="text-2xl font-bold text-yellow-600">{resultadoConciliacao.totalNaoRecebidos || 0}</p>
                    </CardContent>
                  </Card>
                  {(resultadoConciliacao.totalTerceiros || 0) > 0 && (
                    <Card className="bg-orange-50 dark:bg-orange-950">
                      <CardContent className="p-3 text-center">
                        <p className="text-xs text-muted-foreground">Terceiros</p>
                        <p className="text-2xl font-bold text-orange-600">{resultadoConciliacao.totalTerceiros}</p>
                      </CardContent>
                    </Card>
                  )}
                </div>

                {/* Métodos de matching */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Info className="w-4 h-4" />
                      Métodos de Matching Utilizados
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4">
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Guia + Código:</span>
                        <span className="font-medium">{resultadoConciliacao.detalhes?.conciliadosPorGuiaCodigo || 0}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Guia + TUSS:</span>
                        <span className="font-medium">{resultadoConciliacao.detalhes?.conciliadosPorGuiaCodigoTuss || 0}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Vinculação (de-para):</span>
                        <span className="font-medium">{resultadoConciliacao.detalhes?.conciliadosPorVinculacao || 0}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Paciente + Código:</span>
                        <span className="font-medium">{resultadoConciliacao.detalhes?.conciliadosPorPacienteCodigo || 0}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Carteira + Código:</span>
                        <span className="font-medium">{resultadoConciliacao.detalhes?.conciliadosPorCarteiraCodigo || 0}</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Top divergências */}
                {resultadoConciliacao.divergencias && resultadoConciliacao.divergencias.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-yellow-500" />
                        Top Divergências ({resultadoConciliacao.divergencias.length})
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="p-0">
                      <div className="overflow-x-auto max-h-[250px]">
                        <table className="w-full text-sm">
                          <thead className="sticky top-0 bg-background">
                            <tr className="border-b">
                              <th className="text-left p-2">Guia</th>
                              <th className="text-left p-2">Código</th>
                              <th className="text-right p-2">Faturado</th>
                              <th className="text-right p-2">Recebido</th>
                              <th className="text-right p-2">Acréscimo</th>
                            </tr>
                          </thead>
                          <tbody>
                            {resultadoConciliacao.divergencias.slice(0, 20).map((d: any, i: number) => (
                              <tr key={i} className="border-b hover:bg-muted/50">
                                <td className="p-2 font-mono">{d.numeroGuia}</td>
                                <td className="p-2 font-mono">{d.codigoItem}</td>
                                <td className="p-2 text-right text-blue-600">{formatarMoeda(d.valorFaturado)}</td>
                                <td className="p-2 text-right text-green-600">{formatarMoeda(d.valorRecebido)}</td>
                                <td className={`p-2 text-right font-medium text-teal-600`}>
                                  {d.diferenca < 0 ? formatarMoeda(Math.abs(d.diferenca)) : '-'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {resultadoConciliacao.divergencias.length > 20 && (
                        <p className="text-xs text-muted-foreground text-center py-2">
                          Mostrando 20 de {resultadoConciliacao.divergencias.length} divergências. Exporte para Excel para ver todas.
                        </p>
                      )}
                    </CardContent>
                  </Card>
                )}

                <DialogFooter>
                  <Button variant="outline" onClick={() => setModalResultadoAberto(false)}>
                    Fechar
                  </Button>
                  <Button variant="outline" onClick={() => { setModalResultadoAberto(false); setAbaAtiva("conciliados"); }}>
                    <ListChecks className="w-4 h-4 mr-2" />
                    Ver Conciliados
                  </Button>
                </DialogFooter>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Modal de Glosa */}
        <Dialog open={modalGlosaAberto} onOpenChange={setModalGlosaAberto}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Ban className="w-5 h-5 text-purple-600" />
                Marcar como Glosa
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="bg-purple-50 dark:bg-purple-950 border border-purple-200 dark:border-purple-800 rounded-lg p-3">
                <p className="text-sm text-purple-700 dark:text-purple-300">
                  {modoGlosa === 'todos' ? (
                    <>Todos os itens <strong>Não Recebidos</strong> desta guia serão marcados como <strong>Glosados</strong>. O valor da glosa será o valor faturado de cada item.</>
                  ) : (
                    <><strong>{itensSelecionadosGlosa.size}</strong> item(ns) selecionado(s) serão marcados como <strong>Glosados</strong>. O valor da glosa será o valor faturado de cada item.</>
                  )}
                </p>
              </div>
              <div>
                <Label>Código da Glosa (opcional)</Label>
                <Input
                  placeholder="Ex: 1001, A001, etc."
                  value={codigoGlosa}
                  onChange={(e) => setCodigoGlosa(e.target.value)}
                />
              </div>
              <div>
                <Label>Motivo da Glosa (opcional)</Label>
                <Textarea
                  placeholder="Descreva o motivo da glosa..."
                  value={motivoGlosa}
                  onChange={(e) => setMotivoGlosa(e.target.value)}
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setModalGlosaAberto(false)}>Cancelar</Button>
              <Button
                className="bg-purple-600 hover:bg-purple-700"
                onClick={() => {
                  if (modoGlosa === 'todos') {
                    glosarTodosMut.mutate({
                      estabelecimentoId,
                      numeroGuia: guiaConciliadaSelecionada?.numeroGuia || undefined,
                      contaNumero: guiaConciliadaSelecionada?.contaNumero || undefined,
                      codigoGlosa: codigoGlosa || undefined,
                      motivoGlosa: motivoGlosa || 'Item não recebido no demonstrativo',
                    });
                  } else {
                    const ids = Array.from(itensSelecionadosGlosa);
                    glosarItensMut.mutate({
                      ids,
                      estabelecimentoId,
                      codigoGlosa: codigoGlosa || undefined,
                      motivoGlosa: motivoGlosa || 'Item não recebido no demonstrativo',
                    });
                  }
                }}
                disabled={glosarItensMut.isPending || glosarTodosMut.isPending}
              >
                {(glosarItensMut.isPending || glosarTodosMut.isPending) ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Ban className="w-4 h-4 mr-2" />
                )}
                Confirmar Glosa
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal de Vinculação Manual */}
        <Dialog open={modalVinculacaoManualAberto} onOpenChange={setModalVinculacaoManualAberto}>
          <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Link2 className="w-5 h-5 text-blue-600" />
                Conciliação Manual - Vincular Itens
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Selecione um ou mais itens de <strong>acréscimo</strong> (pagos pelo convênio com código diferente) e vincule ao item <strong>não recebido/glosado</strong> correspondente.
              </p>

              {/* Lista de itens de acréscimo */}
              <div>
                <Label className="text-sm font-semibold text-teal-700">Itens de Acréscimo (pagos com código diferente)</Label>
                {itensAcrescimoSelecionados.length > 0 && (
                  <span className="ml-2 text-sm text-teal-600 font-medium">
                    {itensAcrescimoSelecionados.length} selecionado(s) | Total: {formatarMoeda(
                      itensConciliadosGuia?.filter((i: any) => itensAcrescimoSelecionados.includes(i.id))
                        .reduce((sum: number, i: any) => sum + (Number(i.valorPago) || 0), 0) || 0
                    )}
                  </span>
                )}
                <div className="mt-2 border rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-teal-50 dark:bg-teal-950/30 border-b">
                        <th className="p-2 w-10"></th>
                        <th className="p-2 text-left">Código</th>
                        <th className="p-2 text-left">Descrição</th>
                        <th className="p-2 text-right">Valor Pago</th>
                      </tr>
                    </thead>
                    <tbody>
                      {itensConciliadosGuia?.filter((i: any) => i.statusConciliacao === 'acrescimo').map((item: any) => (
                        <tr 
                          key={item.id} 
                          className={`border-b cursor-pointer hover:bg-teal-50 dark:hover:bg-teal-950/20 ${
                            itensAcrescimoSelecionados.includes(item.id) ? 'bg-teal-100 dark:bg-teal-900/40 ring-2 ring-teal-500' : ''
                          }`}
                          onClick={() => {
                            setItensAcrescimoSelecionados(prev => 
                              prev.includes(item.id) 
                                ? prev.filter(id => id !== item.id)
                                : [...prev, item.id]
                            );
                          }}
                        >
                          <td className="p-2 text-center">
                            <input type="checkbox" checked={itensAcrescimoSelecionados.includes(item.id)} readOnly className="accent-teal-600" />
                          </td>
                          <td className="p-2 font-mono">{item.codigoItem}</td>
                          <td className="p-2">{item.descricaoItem}</td>
                          <td className="p-2 text-right font-medium text-green-600">{formatarMoeda(Number(item.valorPago))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Seta de vinculação */}
              {itensAcrescimoSelecionados.length > 0 && (
                <div className="flex items-center justify-center">
                  <div className="flex items-center gap-2 text-blue-600">
                    <ChevronDown className="w-5 h-5" />
                    <span className="text-sm font-medium">Vincular a</span>
                    <ChevronDown className="w-5 h-5" />
                  </div>
                </div>
              )}

              {/* Lista de itens não recebidos/glosados */}
              {itensAcrescimoSelecionados.length > 0 && (
                <div>
                  <Label className="text-sm font-semibold text-red-700">Itens Não Recebidos / Glosados / Desassociados (faturados sem pagamento)</Label>
                  <div className="mt-2 border rounded-lg overflow-hidden">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="bg-red-50 dark:bg-red-950/30 border-b">
                          <th className="p-2 w-10"></th>
                          <th className="p-2 text-left">Código</th>
                          <th className="p-2 text-left">Descrição</th>
                          <th className="p-2 text-right">Valor Faturado</th>
                          <th className="p-2 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itensConciliadosGuia?.filter((i: any) => ['glosa_total', 'sem_pagamento', 'nao_recebido', 'desassociado'].includes(i.statusConciliacao)).map((item: any) => (
                          <tr 
                            key={item.id} 
                            className={`border-b cursor-pointer hover:bg-red-50 dark:hover:bg-red-950/20 ${
                              itemCandidatoSelecionado === item.id ? 'bg-red-100 dark:bg-red-900/40 ring-2 ring-red-500' : ''
                            }`}
                            onClick={() => setItemCandidatoSelecionado(item.id)}
                          >
                            <td className="p-2 text-center">
                              <input type="radio" checked={itemCandidatoSelecionado === item.id} readOnly className="accent-red-600" />
                            </td>
                            <td className="p-2 font-mono">{item.codigoItem}</td>
                            <td className="p-2">{item.descricaoItem}</td>
                            <td className="p-2 text-right font-medium text-blue-600">{formatarMoeda(Number(item.valorFaturado))}</td>
                            <td className="p-2 text-center">
                              <Badge variant="outline" className="text-xs">
                                {item.statusConciliacao === 'glosa_total' ? 'Glosa Total' : 
                                 item.statusConciliacao === 'sem_pagamento' ? 'Sem Pagamento' : 
                                 item.statusConciliacao === 'desassociado' ? 'Desassociado' : 'Não Recebido'}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => { setModalVinculacaoManualAberto(false); setItensAcrescimoSelecionados([]); setItemCandidatoSelecionado(null); }}>Cancelar</Button>
              <Button
                className="bg-blue-600 hover:bg-blue-700"
                onClick={() => {
                  if (itensAcrescimoSelecionados.length === 0 || !itemCandidatoSelecionado) {
                    toast.error('Selecione pelo menos um item de acréscimo e um item não recebido/glosado');
                    return;
                  }
                  vincularManualMut.mutate({
                    estabelecimentoId,
                    itemAcrescimoIds: itensAcrescimoSelecionados,
                    itemGlosaId: itemCandidatoSelecionado,
                  });
                }}
                disabled={itensAcrescimoSelecionados.length === 0 || !itemCandidatoSelecionado || vincularManualMut.isPending}
              >
                {vincularManualMut.isPending ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Link2 className="w-4 h-4 mr-2" />
                )}
                Confirmar Vinculação
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </>}
      </div>
    </DashboardLayout>
  );
}

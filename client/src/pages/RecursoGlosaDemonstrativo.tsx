import { useEffect, useMemo, useState, useRef, Fragment } from "react";
import { trpc } from "@/lib/trpc";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Search, ChevronDown, ChevronRight, Sparkles, Copy, Check, Ban, Users, ListTree, Tag, ArrowLeft, BarChart3, FileText, FilePlus2, Download, Loader2, BookOpen, Gavel } from "lucide-react";
import * as XLSX from "xlsx";
import { resolverGlosaDicionario } from "@shared/glossaryGlosas";
import { LancamentoGlosaManualDialog } from "@/components/LancamentoGlosaManualDialog";
import { ContratoDossieModal } from "@/components/ContratoDossieModal";
import { AVISO_CONTEXTO_INDETERMINADO, DOSSIE_STALE_TIME } from "@/lib/contratoDossieIssue182";
import { useLocation, useSearch } from "wouter";
import { lerEntradaDecisaoAnalise, type FiltroDecisaoAnalise } from "@/lib/decisaoAnaliseBridge";
import { statusDecisaoAgrupada, statusDecisaoIndividual, type StatusDecisaoExibicao } from "@/lib/decisaoStatusExibicao";
import { aceiteValorRecursoExibicao } from "@/lib/aceiteValorRecursoExibicao";
import { RecursoGlosaMultiSelect } from "@/components/recurso-glosa/RecursoGlosaMultiSelect";
import { MAX_RECEBIMENTO_IDS_DEMONSTRATIVO } from "@shared/recursoGlosaDemonstrativoFiltros";
import {
  criarEscopoDemonstrativo,
  derivarOpcoesMotivoGlosa,
  filtrarDetalhePorMotivos,
  idsRecebimentosVisiveis,
  mesmaSelecao,
  normalizarSelecao,
  reconciliarSelecao,
} from "@/components/recurso-glosa/recursoGlosaDemonstrativo";

export default function RecursoGlosaDemonstrativo() {
  const { estabelecimentoAtual } = useEstabelecimento();
  const { user } = useAuth();
  const estabelecimentoId = estabelecimentoAtual?.id || 0;
  const search = useSearch();
  const entrada = lerEntradaDecisaoAnalise(search, estabelecimentoId);
  const assinaturaEntrada = JSON.stringify([search, estabelecimentoId]);
  const cicloEntrada = useRef({ assinatura: assinaturaEntrada, geracao: 0 });
  if (cicloEntrada.current.assinatura !== assinaturaEntrada) {
    cicloEntrada.current = { assinatura: assinaturaEntrada, geracao: cicloEntrada.current.geracao + 1 };
  }
  const tokenEntrada = JSON.stringify([assinaturaEntrada, cicloEntrada.current.geracao]);
  const [entradaIncorporada, setEntradaIncorporada] = useState(tokenEntrada);
  const incorporacaoPendente = entradaIncorporada !== tokenEntrada;
  const [filtroDecisaoSalvo, setFiltroDecisao] = useState<FiltroDecisaoAnalise>(entrada.filtro);
  const filtroDecisao = incorporacaoPendente ? entrada.filtro : filtroDecisaoSalvo;
  const modoConferencia = filtroDecisao !== "legado";
  const decisaoAnalise = modoConferencia ? filtroDecisao as "recursar" | "aceitar" : undefined;
  // URL inválida não é autorização para abrir silenciosamente o modo operacional.
  const entradaBloqueada = !!entrada.aviso;
  const operacaoBloqueada = modoConferencia || entradaBloqueada || !estabelecimentoId;
  const [menuDecisao, setMenuDecisao] = useState<string | null>(null);
  const [menuConvenio, setMenuConvenio] = useState<string | null>(null);

  // States
  // Array vazio significa "todas" no novo contrato do demonstrativo.
  const [competenciasSalvas, setCompetenciasSelecionadas] = useState<string[]>([]);
  const [convenioSalvo, setConvenioId] = useState<string>(entrada.convenio);
  const [datasPagtoSalvas, setDatasPagtoSelecionadas] = useState<string[]>([]);
  const [buscaSalva, setBusca] = useState("");
  // Nenhuma query/controle vê filtros do hospital ou URI anteriores, nem no
  // primeiro render antes do effect. A mesma assinatura preserva ajustes manuais.
  const competenciasSelecionadas = useMemo(() => incorporacaoPendente ? [] : competenciasSalvas, [incorporacaoPendente, competenciasSalvas]);
  const convenioId = incorporacaoPendente ? entrada.convenio : convenioSalvo;
  const datasPagtoSelecionadas = useMemo(() => incorporacaoPendente ? [] : datasPagtoSalvas, [incorporacaoPendente, datasPagtoSalvas]);
  const busca = incorporacaoPendente ? "" : buscaSalva;
  const [agrupamento, setAgrupamento] = useState<"guia" | "item" | "motivo">("guia");
  const [expandedGuia, setExpandedGuia] = useState<string | null>(null);
  const [expandedItem, setExpandedItem] = useState<string | null>(null);
  const [expandedMotivo, setExpandedMotivo] = useState<string | null>(null);
  const [motivosInternosSelecionados, setMotivosInternosSelecionados] = useState<string[]>([]);
  const [detailScope, setDetailScope] = useState<string | null>(null);
  const [editingJustificativa, setEditingJustificativa] = useState<{ id: number; value: string; fonte?: string } | null>(null);
  const [editingValorRecurso, setEditingValorRecurso] = useState<{ id: number; value: string; fonte?: string } | null>(null);
  const [pageSalva, setPage] = useState(1);
  const page = incorporacaoPendente ? 1 : pageSalva;
  const [dialogGlosaManualOpen, setDialogGlosaManualOpen] = useState(false);
  const utils = trpc.useUtils();
  const { data: motivosGlosaDb } = trpc.motivosGlosa.list.useQuery();

  const convenioIdNumero = convenioId !== "todos" ? Number(convenioId) : undefined;
  const scopeKey = useMemo(() => JSON.stringify([criarEscopoDemonstrativo({
    estabelecimentoId,
    competencias: competenciasSelecionadas,
    datasPagto: datasPagtoSelecionadas,
    convenioId: convenioIdNumero,
  }), tokenEntrada, filtroDecisao, agrupamento, busca, page]), [estabelecimentoId, competenciasSelecionadas, datasPagtoSelecionadas, convenioIdNumero, tokenEntrada, filtroDecisao, agrupamento, busca, page]);
  // Guardar também handlers retidos: uma resposta/ação de render antigo não escreve no escopo novo.
  const escopoVigente = useRef(scopeKey);
  escopoVigente.current = scopeKey;
  const operacaoVigenteBloqueada = useRef(operacaoBloqueada);
  operacaoVigenteBloqueada.current = operacaoBloqueada;
  const acoesVigentesPermitidas = useRef(false);
  const assinaturaAcao = JSON.stringify([scopeKey, detailScope, expandedGuia, expandedItem, expandedMotivo, motivosInternosSelecionados]);
  const cicloAcao = useRef({ assinatura: assinaturaAcao, geracao: 0 });
  if (cicloAcao.current.assinatura !== assinaturaAcao) {
    cicloAcao.current = { assinatura: assinaturaAcao, geracao: cicloAcao.current.geracao + 1 };
  }
  const geracaoAcaoRender = cicloAcao.current.geracao;
  const renderVigente = () => escopoVigente.current === scopeKey &&
    cicloAcao.current.geracao === geracaoAcaoRender;

  const limparEstadoDetalhe = () => {
    setExpandedGuia(null);
    setExpandedItem(null);
    setExpandedMotivo(null);
    setMotivosInternosSelecionados([]);
    setDetailScope(null);
    setEditingJustificativa(null);
    setEditingValorRecurso(null);
  };

  // Hospital e URI são incorporados juntos. Não há effects concorrentes que
  // apliquem o link e depois o apaguem ao carregar/trocar o hospital.
  useEffect(() => {
    if (!incorporacaoPendente || escopoVigente.current !== scopeKey) return;
    limparEstadoDetalhe();
    setCompetenciasSelecionadas([]);
    setConvenioId(entrada.convenio);
    setDatasPagtoSelecionadas([]);
    setBusca("");
    setFiltroDecisao(entrada.filtro);
    setDialogGlosaManualOpen(false);
    setPage(1);
    setEntradaIncorporada(tokenEntrada);
  }, [tokenEntrada, incorporacaoPendente, entrada.convenio, entrada.filtro, scopeKey]);

  // Queries
  const { data: competencias } = trpc.faturamentoUnificado.competenciasDemonstrativo.useQuery(
    { estabelecimentoId },
    { enabled: !!estabelecimentoId }
  );
  const { data: convenios } = trpc.faturamentoUnificado.conveniosDemonstrativo.useQuery(
    {
      estabelecimentoId,
      competencias: competenciasSelecionadas,
      datasPagto: datasPagtoSelecionadas,
    },
    { enabled: !!estabelecimentoId }
  );
  const { data: datasPagamento } = trpc.faturamentoUnificado.datasPagamentoDemonstrativo.useQuery(
    {
      estabelecimentoId,
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
    },
    { enabled: !!estabelecimentoId }
  );
  const { data: itensGlosados, isLoading, isFetching: listaAtualizando, isError: listaComErro, refetch } = trpc.faturamentoUnificado.itensGlosadosDemonstrativo.useQuery(
    {
      estabelecimentoId,
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
      agrupamento,
      busca: busca || undefined,
      page,
      pageSize: 50,
    },
    { enabled: !!estabelecimentoId && !entradaBloqueada }
  );

  const isScopeAtual = !incorporacaoPendente && !entradaBloqueada && !!estabelecimentoId && detailScope === scopeKey;
  const { data: detalheGuia, refetch: refetchDetalheGuia, isLoading: detalheGuiaCarregando, isFetching: detalheGuiaAtualizando, isError: detalheGuiaComErro } = trpc.faturamentoUnificado.itensGlosadosDetalheGuiaDemonstrativo.useQuery(
    {
      estabelecimentoId,
      guia: expandedGuia || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
    },
    { enabled: !!expandedGuia && agrupamento === 'guia' && isScopeAtual }
  );

  const { data: detalheItem, refetch: refetchDetalheItem, isLoading: detalheItemCarregando, isFetching: detalheItemAtualizando, isError: detalheItemComErro } = trpc.faturamentoUnificado.itensGlosadosDetalhePorItemDemonstrativo.useQuery(
    {
      estabelecimentoId,
      item: expandedItem || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
    },
    { enabled: !!expandedItem && agrupamento === 'item' && isScopeAtual }
  );

  const { data: detalheMotivo, refetch: refetchDetalheMotivo, isLoading: detalheMotivoCarregando, isFetching: detalheMotivoAtualizando, isError: detalheMotivoComErro } = trpc.faturamentoUnificado.itensGlosadosDetalhePorMotivoDemonstrativo.useQuery(
    {
      estabelecimentoId,
      codigoGlosa: expandedMotivo || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
    },
    { enabled: !!expandedMotivo && agrupamento === 'motivo' && isScopeAtual }
  );

  const [dossieModalAberto, setDossieModalAberto] = useState(false);
  const [dossieContratoId, setDossieContratoId] = useState<number | null>(null);
  const dossieEscopoAtual = JSON.stringify([scopeKey, agrupamento, busca, page, motivosInternosSelecionados]);
  const [dossieEscopoOrigem, setDossieEscopoOrigem] = useState<string | null>(null);
  useEffect(() => {
    setDossieModalAberto(false);
    setDossieContratoId(null);
    setDossieEscopoOrigem(null);
  }, [dossieEscopoAtual]);
  const [dossieAbaInicial, setDossieAbaInicial] = useState<string>("glosas");

  const contextoContratualQuery = trpc.contratosConvenios.obterContextoGlosa.useQuery(
    {
      estabelecimentoId,
      convenioId: convenioIdNumero,
    },
    { enabled: !!estabelecimentoId && estabelecimentoId > 0 && isScopeAtual, staleTime: DOSSIE_STALE_TIME }
  );

  const contextoContratual = !contextoContratualQuery.isFetching && !contextoContratualQuery.isError &&
    !contextoContratualQuery.isStale ? contextoContratualQuery.data : undefined;

  const competenciaOptions = useMemo(() => (competencias || []).map((competencia: any) => ({
    value: competencia.competencia,
    label: `${competencia.competencia} (${competencia.total})`,
  })), [competencias]);
  const dataPagtoOptions = useMemo(() => (datasPagamento || []).map((data: any) => ({
    value: data.dataPagto,
    label: `${new Date(`${data.dataPagto}T12:00:00`).toLocaleDateString('pt-BR')} (${data.total})`,
  })), [datasPagamento]);

  // A API retorna opções dependentes do escopo. A reconciliação é feita em
  // effects para não disparar reset durante a renderização nem reter seleção inválida.
  useEffect(() => {
    if (incorporacaoPendente || escopoVigente.current !== scopeKey || !competencias) return;
    const reconciliadas = reconciliarSelecao(competenciasSelecionadas, competenciaOptions.map((option) => option.value));
    if (!mesmaSelecao(competenciasSelecionadas, reconciliadas)) {
      limparEstadoDetalhe();
      setCompetenciasSelecionadas(reconciliadas);
      setPage(1);
    }
  }, [competencias, competenciaOptions, competenciasSelecionadas, incorporacaoPendente, scopeKey]);

  useEffect(() => {
    if (incorporacaoPendente || escopoVigente.current !== scopeKey || !convenios || convenioId === 'todos') return;
    // Opções tardias/ausentes não podem ampliar o convênio solicitado pela URI.
    // A leitura mantém o ID e sua validação no servidor; escolha manual é explícita.
    if (!entradaBloqueada && convenioId === entrada.convenio) return;
    const aindaDisponivel = convenios.some((convenio: any) => String(convenio.convenioId) === convenioId);
    if (!aindaDisponivel) {
      limparEstadoDetalhe();
      setConvenioId('todos');
      setDatasPagtoSelecionadas([]);
      setPage(1);
    }
  }, [convenioId, convenios, entrada.convenio, entradaBloqueada, incorporacaoPendente, scopeKey]);

  useEffect(() => {
    if (incorporacaoPendente || escopoVigente.current !== scopeKey || !datasPagamento) return;
    const reconciliadas = reconciliarSelecao(datasPagtoSelecionadas, dataPagtoOptions.map((option) => option.value));
    if (!mesmaSelecao(datasPagtoSelecionadas, reconciliadas)) {
      limparEstadoDetalhe();
      setDatasPagtoSelecionadas(reconciliadas);
      setPage(1);
    }
  }, [dataPagtoOptions, datasPagamento, datasPagtoSelecionadas, incorporacaoPendente, scopeKey]);

  // Mutations
  const salvarJustificativaMutation = trpc.faturamentoUnificado.salvarJustificativaDemonstrativo.useMutation({
    onSuccess: () => {
      toast.success("Justificativa salva!");
      setEditingJustificativa(null);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
    },
  });

  const salvarValorRecursoMutation = trpc.faturamentoUnificado.salvarValorRecursoDemonstrativo.useMutation({
    onSuccess: () => {
      toast.success("Valor recurso salvo!");
      setEditingValorRecurso(null);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const marcarGlosaAceitaMutation = trpc.faturamentoUnificado.marcarGlosaAceitaDemonstrativo.useMutation({
    onSuccess: () => {
      toast.success("Glosa aceita atualizada!");
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const aceitarEmLoteMutation = trpc.faturamentoUnificado.marcarGlosaAceitaEmLoteDemonstrativo.useMutation({
    onSuccess: (data) => {
      toast.success(`Glosa aceita marcada em ${data.affected} itens!`);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const gerarIAMutation = trpc.faturamentoUnificado.gerarJustificativasIADemonstrativo.useMutation({
    onSuccess: (data: any) => {
      if (data?.contextoContratual?.possuiContratoAtivo) {
        toast.success("Justificativas geradas com IA fundamentadas no Contrato e PDFs do Convênio!");
      } else {
        toast.success("Justificativas geradas com IA!");
      }
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
    },
    onError: (err) => toast.error(`Erro IA: ${err.message}`),
  });

  const replicarMutation = trpc.faturamentoUnificado.replicarJustificativasDemonstrativo.useMutation({
    onSuccess: (data) => {
      toast.success(`Justificativa replicada para ${data.affected} itens!`);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
    onError: (err) => toast.error(`Erro: ${err.message}`),
  });

  // Handlers
  const handleSalvarJustificativa = () => {
    if (!editingJustificativa || !podeAgirNoDetalhe()) return;
    salvarJustificativaMutation.mutate({
      recebimentoId: editingJustificativa.id,
      justificativa: editingJustificativa.value,
      fonte: editingJustificativa.fonte,
      estabelecimentoId,
      guia: expandedGuia || undefined,
    });
  };

  const handleSalvarValorRecurso = () => {
    if (!editingValorRecurso || !podeAgirNoDetalhe()) return;
    salvarValorRecursoMutation.mutate({
      recebimentoId: editingValorRecurso.id,
      valor: parseFloat(editingValorRecurso.value) || 0,
      fonte: editingValorRecurso.fonte,
    });
  };

  const handleGerarIA = (ids: number[]) => {
    if (ids.length === 0 || !podeAgirNoDetalhe()) return;
    gerarIAMutation.mutate({ estabelecimentoId, recebimentoIds: ids });
  };

  const handleReplicar = ({
    justificativa,
    item,
    codigoGlosa,
    recebimentoIds,
  }: {
    justificativa: string;
    item?: string;
    codigoGlosa?: string;
    recebimentoIds: number[];
  }) => {
    if (!podeAgirNoDetalhe()) return;
    if (!justificativa || recebimentoIds.length === 0) {
      toast.error("Preencha uma justificativa antes de replicar");
      return;
    }
    replicarMutation.mutate({
      estabelecimentoId,
      competencias: competenciasSelecionadas,
      datasPagto: datasPagtoSelecionadas,
      convenioId: convenioIdNumero,
      item,
      codigoGlosa,
      justificativa,
      recebimentoIds,
    });
  };

  const handleAceitarTodas = (items: Array<{id: number; fonte: string}>) => {
    if (items.length === 0 || !podeAgirNoDetalhe()) return;
    aceitarEmLoteMutation.mutate({ items, aceita: true, estabelecimentoId, guia: expandedGuia || undefined });
  };

  const resetarPorFiltro = () => {
    limparEstadoDetalhe();
    setPage(1);
  };

  const trocarCompetencias = (selecionadas: string[]) => {
    if (!renderVigente()) return;
    resetarPorFiltro();
    setCompetenciasSelecionadas(normalizarSelecao(selecionadas));
  };

  const trocarDatasPagto = (selecionadas: string[]) => {
    if (!renderVigente()) return;
    resetarPorFiltro();
    setDatasPagtoSelecionadas(normalizarSelecao(selecionadas));
  };

  const trocarConvenio = (proximoConvenioId: string) => {
    if (!renderVigente() || (menuConvenio !== null && menuConvenio !== tokenEntrada)) return;
    resetarPorFiltro();
    setConvenioId(proximoConvenioId);
    setDatasPagtoSelecionadas([]);
  };

  const trocarMotivosInternos = (selecionados: string[]) => {
    if (!renderVigente()) return;
    setEditingJustificativa(null);
    setEditingValorRecurso(null);
    setMotivosInternosSelecionados(normalizarSelecao(selecionados));
    setPage(1);
  };

  const abrirDetalhe = (tipo: 'guia' | 'item' | 'motivo', valor: string, aberto: boolean) => {
    if (!renderVigente() || incorporacaoPendente || entradaBloqueada || !estabelecimentoId || listaAtualizando || listaComErro) return;
    setEditingJustificativa(null);
    setEditingValorRecurso(null);
    setMotivosInternosSelecionados([]);
    setExpandedGuia(tipo === 'guia' && aberto ? valor : null);
    setExpandedItem(tipo === 'item' && aberto ? valor : null);
    setExpandedMotivo(tipo === 'motivo' && aberto ? valor : null);
    setDetailScope(aberto ? scopeKey : null);
  };

  const formatCurrency = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`;
  const formatDate = (d: string | null) => {
    if (!d) return '-';
    const parts = d.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return d;
  };

  const listaVisivel = entradaBloqueada || !estabelecimentoId ? undefined : itensGlosados;
  const items = listaVisivel?.items || [];
  const totalPages = listaVisivel?.totalPages || 1;
  const detalheGuiaAtual = isScopeAtual ? (detalheGuia || []) : [];
  const detalheItemAtual = isScopeAtual ? (detalheItem || []) : [];
  const detalheMotivoAtual = isScopeAtual ? (detalheMotivo || []) : [];
  const opcoesMotivosInternos = useMemo(
    () => derivarOpcoesMotivoGlosa(detalheItemAtual),
    [detalheItemAtual],
  );
  const detalheItemFiltrado = useMemo(
    () => filtrarDetalhePorMotivos(detalheItemAtual, motivosInternosSelecionados),
    [detalheItemAtual, motivosInternosSelecionados],
  );
  const excedeLimiteAcoes = (rows: Array<{ id: number }>) => idsRecebimentosVisiveis(rows).length > MAX_RECEBIMENTO_IDS_DEMONSTRATIVO;
  const acoesGuiaBloqueadas = operacaoBloqueada || !isScopeAtual || !detalheGuia || detalheGuiaCarregando || detalheGuiaAtualizando || detalheGuiaComErro || excedeLimiteAcoes(detalheGuiaAtual);
  const acoesItemBloqueadas = operacaoBloqueada || !isScopeAtual || !detalheItem || detalheItemCarregando || detalheItemAtualizando || detalheItemComErro || excedeLimiteAcoes(detalheItemFiltrado);
  const acoesMotivoBloqueadas = operacaoBloqueada || !isScopeAtual || !detalheMotivo || detalheMotivoCarregando || detalheMotivoAtualizando || detalheMotivoComErro || excedeLimiteAcoes(detalheMotivoAtual);
  acoesVigentesPermitidas.current = !operacaoBloqueada &&
    !(agrupamento === 'guia' ? acoesGuiaBloqueadas : agrupamento === 'item' ? acoesItemBloqueadas : acoesMotivoBloqueadas);
  const podeAgirNoDetalhe = () => renderVigente() && acoesVigentesPermitidas.current;
  const podeOperar = () => renderVigente() && !operacaoVigenteBloqueada.current;

  // Não remover automaticamente um motivo durante refetch: isso ampliaria a
  // seleção para "Todos". Apenas a troca explícita de item/filtro limpa o recorte.

  const [, navigate] = useLocation();

  const exportarPlanilhaMutation = trpc.faturamentoUnificado.exportarPlanilhaRecursoDemonstrativo.useMutation({
    onSuccess: (res) => {
      if (!res.dados || res.dados.length === 0) {
        toast.info("Nenhum item encontrado para exportar com os filtros atuais.");
        return;
      }
      const ws = XLSX.utils.json_to_sheet(res.dados);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Recursos Demonstrativo");
      const totaisSheet = XLSX.utils.json_to_sheet([
        {
          "Total de Itens": res.totais.totalItens,
          "Total Valor Glosado": res.totais.totalValorGlosado,
          "Total Valor Recursado": res.totais.totalValorRecursado,
        },
      ]);
      XLSX.utils.book_append_sheet(wb, totaisSheet, "Totais");
      const dataStr = new Date().toISOString().split("T")[0];
      XLSX.writeFile(wb, `recurso_glosa_demonstrativo_${dataStr}.xlsx`);
      toast.success(`Planilha exportada com sucesso (${res.totais.totalItens} itens)!`);
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao exportar planilha de recurso.");
    },
  });

  const handleExportarPlanilha = () => {
    if (!podeOperar()) return;
    exportarPlanilhaMutation.mutate({
      estabelecimentoId,
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      busca: busca || undefined,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate('/analise-glosa')} title="Voltar">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-xl font-bold sm:text-2xl">Recurso Glosa Demonstrativo</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => { if (podeOperar()) setDialogGlosaManualOpen(true); }}
            disabled={operacaoBloqueada}
            className="text-xs border-blue-300 text-blue-700 hover:bg-blue-50"
          >
            <FilePlus2 className="h-4 w-4 mr-1.5" />
            Lançar Glosa Manual (Ex: FUSEX)
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportarPlanilha}
            disabled={operacaoBloqueada || exportarPlanilhaMutation.isPending}
            className="text-xs"
          >
            {exportarPlanilhaMutation.isPending ? (
              <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
            ) : (
              <Download className="h-4 w-4 mr-1.5" />
            )}
            Exportar Planilha Recurso (Excel)
          </Button>
          <Badge variant="outline" className="text-xs">Fonte: Demonstrativo XML + Excel + Manual</Badge>
        </div>
        <LancamentoGlosaManualDialog
          open={dialogGlosaManualOpen && !operacaoBloqueada && !incorporacaoPendente}
          onOpenChange={open => { if (podeOperar()) setDialogGlosaManualOpen(open); }}
          estabelecimentoId={estabelecimentoId}
          convenioIdInicial={convenioIdNumero}
          onSuccess={() => {
            void utils.faturamentoUnificado.competenciasDemonstrativo.invalidate();
            void utils.faturamentoUnificado.conveniosDemonstrativo.invalidate();
            void utils.faturamentoUnificado.datasPagamentoDemonstrativo.invalidate();
            void refetch();
          }}
        />
      </div>

      <div className="text-xs text-muted-foreground space-y-1">
        <p>Apresentação do valor potencial por item: decisão da análise (Não / aceitar) exibe Aceita e Vlr Recurso R$ 0,00, somente leitura. Sim e sem decisão mantêm o valor atual, salvo aceite operacional já marcado.</p>
        <p>Esta apresentação não altera aceite operacional, valores ou andamento do recurso no banco. A flag operacional não muda. Totais dos agrupamentos, indicadores/KPIs e Excel permanecem operacionais, com a regra existente do backend; podem divergir do zero exibido no detalhe, inclusive em guias mistas.</p>
      </div>

      {/* Filtros */}
      <Card>
        <CardContent className="pt-4">
          <div className="mb-3 space-y-1 max-w-sm">
            <label className="text-xs font-medium text-muted-foreground">Decisão registrada</label>
            <Select value={filtroDecisao} open={menuDecisao === tokenEntrada}
              onOpenChange={open => { if (renderVigente()) setMenuDecisao(open ? tokenEntrada : null); }}
              onValueChange={value => {
              if (!renderVigente() || (menuDecisao !== null && menuDecisao !== tokenEntrada)) return;
              if (value !== 'legado' && value !== 'recursar' && value !== 'aceitar') return;
              resetarPorFiltro();
              setDialogGlosaManualOpen(false);
              setFiltroDecisao(value);
            }}>
              <SelectTrigger aria-label="Decisão registrada"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="legado">Todos — modo legado</SelectItem>
                <SelectItem value="recursar">A recursar (Sim)</SelectItem>
                <SelectItem value="aceitar">Glosa aceita (Não)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {entrada.aviso && <p role="alert" className="mb-3 text-sm text-amber-700">{entrada.aviso}</p>}
          {entradaBloqueada && <p role="status" className="mb-3 text-sm text-amber-700">Leitura do recorte, edição, ações e exportação bloqueadas até validar o acesso no hospital corrente. O carregamento do hospital não libera o modo legado.</p>}
          {modoConferencia && <div role="status" className="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm space-y-1">
            <p><strong>Conferência somente leitura — decisão registrada.</strong> O recorte atual usa a classificação {filtroDecisao}, inclusive decisões manuais; não identifica o lote exato de uma planilha.</p>
            <p>Hospital, convênio, competências, datas e busca delimitam esta tela. A análise usa outro recorte; as contagens podem diferir. Não representa recurso criado, enviado ou finalizado.</p>
            <p>Orientação não é justificativa de defesa. Glosa aceita (Não) significa classificação aceitar, não alteração da flag operacional de aceite. O detalhe exibe valor potencial zero para essa decisão; totais, indicadores, Excel e andamento mantêm o significado operacional legado.</p>
            <p><strong>Exportação desabilitada neste modo:</strong> o exportador existente não aplica o filtro de decisão. Volte a Todos — modo legado para exportar, conferindo o novo escopo. Edição, aceite, ações em lote e IA também estão bloqueados.</p>
          </div>}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Competências</label>
              <RecursoGlosaMultiSelect
                ariaLabel="Competências"
                options={competenciaOptions}
                selected={competenciasSelecionadas}
                onChange={trocarCompetencias}
                placeholder="Todas"
                allLabel="Todas"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Convênio</label>
              <Select value={convenioId} onValueChange={trocarConvenio} open={menuConvenio === tokenEntrada}
                onOpenChange={open => { if (renderVigente()) setMenuConvenio(open ? tokenEntrada : null); }}>
                <SelectTrigger aria-label="Convênio do demonstrativo"><SelectValue placeholder="Convênio" /></SelectTrigger>
                <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                {convenios?.map((c: any) => (
                  <SelectItem key={c.convenioId} value={String(c.convenioId)}>
                    {c.convenio || `Conv. ${c.convenioId}`} ({c.total})
                  </SelectItem>
                ))}
              </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Datas de pagamento</label>
              <RecursoGlosaMultiSelect
                ariaLabel="Datas de pagamento"
                options={dataPagtoOptions}
                selected={datasPagtoSelecionadas}
                onChange={trocarDatasPagto}
                placeholder="Todas"
                allLabel="Todas"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">Busca</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar guia, paciente, item..."
                  className="pl-9"
                  value={busca}
                  onChange={(e) => { if (!renderVigente()) return; resetarPorFiltro(); setBusca(e.target.value); }}
                />
              </div>
            </div>

            <div className="text-sm text-muted-foreground flex items-center">
              {listaVisivel ? `${listaVisivel.total} registros` : ''}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Base Contratual Vinculada para Análise de Recurso de Glosa */}
      {contextoContratual && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/60 dark:bg-blue-950/20 dark:border-blue-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <FileText className="h-4 w-4 text-blue-600 mt-0.5 shrink-0" />
            <div className="text-xs">
              <span className="font-semibold text-blue-900 dark:text-blue-200">
                Contexto contratual do recurso:
              </span>{" "}
              {contextoContratual.possuiContratoAtivo && contextoContratual.dataReferencia ? (
                <span className="text-blue-800 dark:text-blue-300">
                  {contextoContratual.contratos.length} contrato(s) ativo(s) (
                  {contextoContratual.contratos.map((c: any) => `${c.convenioNome}${c.numeroContrato ? ` #${c.numeroContrato}` : ""}`).join(", ")})
                  {" · "}
                  <strong>{contextoContratual.documentos.length} PDF(s) contratual(is) lido(s)</strong>
                  {contextoContratual.regrasNegocio.length > 0 ? ` · ${contextoContratual.regrasNegocio.length} regra(s) contratual(is)` : ""}
                </span>
              ) : (
                <span className="text-muted-foreground">
                  {AVISO_CONTEXTO_INDETERMINADO}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {contextoContratual.dataReferencia && contextoContratual.contratos?.[0]?.id && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs border-indigo-300 text-indigo-800 hover:bg-indigo-50"
                  disabled={operacaoBloqueada}
                  onClick={() => {
                    if (!podeOperar()) return;
                    setDossieContratoId(contextoContratual.contratos[0].id);
                    setDossieAbaInicial("resumo");
                    setDossieEscopoOrigem(dossieEscopoAtual);
                    setDossieModalAberto(true);
                  }}
                >
                  <BookOpen className="h-3.5 w-3.5 mr-1" />
                  Pontos de Atenção do Contrato
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-xs bg-purple-600 hover:bg-purple-700 text-white"
                  disabled={operacaoBloqueada}
                  onClick={() => {
                    if (!podeOperar()) return;
                    setDossieContratoId(contextoContratual.contratos[0].id);
                    setDossieAbaInicial("glosas");
                    setDossieEscopoOrigem(dossieEscopoAtual);
                    setDossieModalAberto(true);
                  }}
                >
                  <Gavel className="h-3.5 w-3.5 mr-1" />
                  Defesa Contratual em Lote
                </Button>
              </>
            )}
            <a
              href="/contratos-convenios"
              className="text-xs font-medium text-blue-700 hover:underline shrink-0"
            >
              Gerenciar Contratos / PDFs →
            </a>
          </div>
        </div>
      )}

      {/* KPIs */}
      {listaVisivel?.resumo && (() => {
        const resumo = listaVisivel.resumo;
        const glosaInicial = resumo.totalValorGlosa;
        const recurso = resumo.totalValorRecurso || 0;
        const refaturamento = 0; // Placeholder - será preenchido quando implementado
        const aceite = resumo.totalValorAceite || 0;
        const naoTrabalhado = resumo.totalValorNaoTrabalhado || 0;
        const recRecebido = 0; // Placeholder - será preenchido com dados do acompanhamento
        const saldoAberto = glosaInicial - recurso - refaturamento - aceite - recRecebido;
        return (
          <div className="space-y-3">
            {/* KPIs no estilo do modelo - linha única com todos os indicadores */}
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground mb-3">Indicadores operacionais — não recalculados pelo valor potencial exibido no detalhe.</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4">
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Glosa Inicial</p>
                  <p className="text-sm font-bold text-red-600">{formatCurrency(glosaInicial)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Recurso</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(recurso)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Refaturamento</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(refaturamento)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Aceite</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(aceite)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Não trabalhado</p>
                  <p className="text-sm font-bold text-red-600">{formatCurrency(naoTrabalhado)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Rec. Recebido</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(recRecebido)}</p>
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Saldo aberto</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(Math.max(saldoAberto, 0))}</p>
                </div>
              </div>
            </div>
            {/* Barra de progresso da análise */}
            <div className="rounded-lg border bg-card p-3 flex flex-col items-start gap-3 md:flex-row md:items-center md:gap-4">
              <div className="flex items-center gap-2 shrink-0">
                <BarChart3 className="h-4 w-4 text-purple-600" />
                <span className="text-sm font-medium">Análise das glosas do período</span>
              </div>
              <div className="w-full md:flex-1">
                <div className="w-full bg-gray-200 rounded-full h-4 dark:bg-gray-700">
                  <div className="bg-purple-600 h-4 rounded-full transition-all flex items-center justify-end pr-2" style={{ width: `${Math.max(Math.min(resumo.percentualAnalise || 0, 100), 8)}%` }}>
                    <span className="text-[10px] font-bold text-white">{resumo.percentualAnalise?.toFixed(2) || '0.00'}%</span>
                  </div>
                </div>
              </div>
              {(resumo.percentualAnalise || 0) < 100 && (
                <p className="max-w-full text-xs text-red-500 font-bold md:shrink-0">Atenção! Podem haver glosas não submetidas</p>
              )}
            </div>
          </div>
        );
      })()}

      {/* Tabs de agrupamento */}
      <Tabs value={agrupamento} onValueChange={(v) => { if (!renderVigente()) return; setAgrupamento(v as any); resetarPorFiltro(); }}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="guia" className="gap-1"><Users className="h-4 w-4" /> Por Guia/Paciente</TabsTrigger>
          <TabsTrigger value="item" className="gap-1"><ListTree className="h-4 w-4" /> Por Item</TabsTrigger>
          <TabsTrigger value="motivo" className="gap-1"><Tag className="h-4 w-4" /> Por Motivo de Glosa</TabsTrigger>
        </TabsList>
        <p className="text-xs text-muted-foreground mt-2">Totais operacionais dos agrupamentos — preservados, inclusive para guias com decisões mistas.</p>

        {/* TAB GUIA */}
        <TabsContent value="guia">
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 border-b">
                    <tr>
                      <th className="p-2 text-left w-8"></th>
                      <th className="p-2 text-left">Guia</th>
                      <th className="p-2 text-left">Paciente</th>
                      <th className="p-2 text-left">Lote</th>
                      <th className="p-2 text-left">Protocolo</th>
                      <th className="p-2 text-left">Carteirinha</th>
                      <th className="p-2 text-left">Convênio</th>
                      <th className="p-2 text-right">Itens Glosados</th>
                      <th className="p-2 text-right">Valor Faturado</th>
                      <th className="p-2 text-right">Valor Pago</th>
                      <th className="p-2 text-right">Valor Glosa</th>
                      <th className="p-2 text-right">Vlr Recursado</th>
                      <th className="p-2 text-right">Vlr Aceita</th>
                      <th className="p-2 text-left">Status da decisão</th>
                      <th className="p-2 text-left">Andamento operacional</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={15} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={15} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
                    ) : items.map((item: any) => (
                      <Fragment key={item.guia}>
                        <tr className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => abrirDetalhe('guia', item.guia, expandedGuia !== item.guia)}>
                          <td className="p-2">{expandedGuia === item.guia ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                          <td className="p-2 font-mono text-xs">{item.guia}</td>
                          <td className="p-2">{item.paciente}</td>
                          <td className="p-2 font-mono text-xs">{item.lote || '-'}</td>
                          <td className="p-2 font-mono text-xs">{item.protocolo || '-'}</td>
                          <td className="p-2 font-mono text-xs">{item.carteirinha || '-'}</td>
                          <td className="p-2">{item.convenio}</td>
                          <td className="p-2 text-right">{item.itensGlosados}</td>
                          <td className="p-2 text-right">{formatCurrency(Number(item.valorFaturado))}</td>
                          <td className="p-2 text-right">{formatCurrency(Number(item.valorPago))}</td>
                          <td className="p-2 text-right text-red-600 font-medium">{formatCurrency(Number(item.valorGlosa))}</td>
                          <td className="p-2 text-right text-blue-600">{formatCurrency(Number(item.valorRecursado || 0))}</td>
                          <td className="p-2 text-right text-orange-600">{formatCurrency(Number(item.valorGlosaAceita || 0))}</td>
                          <td className="p-2" data-status-decisao="guia">{renderStatusDecisao(statusDecisaoAgrupada(item))}</td>
                          <td className="p-2">
                            <Badge variant={item.statusRecurso === 'Finalizado' ? 'default' : item.statusRecurso === 'Iniciado' ? 'secondary' : 'outline'} className="text-xs">
                              {item.statusRecurso || 'Pendente'}
                            </Badge>
                          </td>
                        </tr>
                        {expandedGuia === item.guia && (
                          <tr key={`${item.guia}-detail`}>
                            <td colSpan={15} className="p-0">
                              <div className="bg-muted/20 p-4 border-b">
                                <div className="flex items-center justify-between mb-3">
                                  <span className="text-sm font-medium">Itens glosados da guia {item.guia} ({detalheGuiaAtual.length} itens)</span>
                                  <div className="flex gap-2">
                                    <Button size="sm" variant="outline" onClick={() => handleGerarIA(idsRecebimentosVisiveis(detalheGuiaAtual))} disabled={acoesGuiaBloqueadas || gerarIAMutation.isPending}>
                                      <Sparkles className="h-3 w-3 mr-1" /> Gerar IA ({detalheGuiaAtual.length} filtradas)
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => handleAceitarTodas(detalheGuiaAtual.filter((d: any) => !d.glosaAceita).map((d: any) => ({ id: d.id, fonte: d.fonte || 'demo' })))} disabled={acoesGuiaBloqueadas || aceitarEmLoteMutation.isPending}>
                                      <Ban className="h-3 w-3 mr-1" /> Aceitar filtradas ({detalheGuiaAtual.filter((d: any) => !d.glosaAceita).length})
                                    </Button>
                                  </div>
                                </div>
                                {renderDetalheTable(detalheGuiaAtual, 'guia', detalheGuiaCarregando || detalheGuiaAtualizando, detalheGuiaComErro)}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB ITEM */}
        <TabsContent value="item">
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 border-b">
                    <tr>
                      <th className="p-2 text-left w-8"></th>
                      <th className="p-2 text-left">Código</th>
                      <th className="p-2 text-left">Descrição</th>
                      <th className="p-2 text-left">Tipo</th>
                      <th className="p-2 text-left">Justificativa</th>
                      <th className="p-2 text-left">Convênio</th>
                      <th className="p-2 text-right">Itens Glosados</th>
                      <th className="p-2 text-right">Valor Faturado</th>
                      <th className="p-2 text-right">Valor Pago</th>
                      <th className="p-2 text-right">Valor Glosa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
                    ) : items.map((item: any) => (
                      <Fragment key={item.codigo}>
                        <tr className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => abrirDetalhe('item', item.codigo, expandedItem !== item.codigo)}>
                          <td className="p-2">{expandedItem === item.codigo ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                          <td className="p-2 font-mono text-xs">{item.codigo}</td>
                          <td className="p-2">{item.descricao}</td>
                          <td className="p-2">{item.tipo || '-'}</td>
                          <td className="p-2 text-xs text-muted-foreground">{item.justificativasPreenchidas}/{item.itensGlosados} preenchidas</td>
                          <td className="p-2">{item.convenio}</td>
                          <td className="p-2 text-right">{item.itensGlosados}</td>
                          <td className="p-2 text-right">{formatCurrency(Number(item.valorFaturado))}</td>
                          <td className="p-2 text-right">{formatCurrency(Number(item.valorPago))}</td>
                          <td className="p-2 text-right text-red-600 font-medium">{formatCurrency(Number(item.valorGlosa))}</td>
                        </tr>
                        {expandedItem === item.codigo && (
                          <tr key={`${item.codigo}-detail`}>
                            <td colSpan={10} className="p-0">
                              <div className="bg-muted/20 p-4 border-b">
                                <div className="mb-3 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                                  <div>
                                    <span className="text-sm font-medium">Guias com item {item.codigo} ({detalheItemFiltrado.length}/{detalheItemAtual.length} ocorrências exibidas)</span>
                                  </div>
                                  <div className="min-w-[280px] xl:w-[320px]">
                                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Motivo de glosa no item</label>
                                    <RecursoGlosaMultiSelect
                                      ariaLabel="Motivo de glosa no item"
                                      options={opcoesMotivosInternos}
                                      selected={motivosInternosSelecionados}
                                      onChange={trocarMotivosInternos}
                                      placeholder="Todos os motivos"
                                      allLabel="Todos os motivos"
                                    />
                                  </div>
                                  <div className="flex gap-2">
                                    <Button size="sm" variant="outline" onClick={() => handleGerarIA(idsRecebimentosVisiveis(detalheItemFiltrado))} disabled={acoesItemBloqueadas || detalheItemFiltrado.length === 0 || gerarIAMutation.isPending}>
                                      <Sparkles className="h-3 w-3 mr-1" /> Gerar IA ({detalheItemFiltrado.length} filtradas)
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => {
                                      const firstWithJustificativa = detalheItemFiltrado.find((d: any) => d.justificativa);
                                      if (firstWithJustificativa) handleReplicar({
                                        justificativa: firstWithJustificativa.justificativa,
                                        item: item.codigo,
                                        recebimentoIds: idsRecebimentosVisiveis(detalheItemFiltrado),
                                      });
                                      else toast.error("Preencha ao menos uma justificativa antes de replicar");
                                    }} disabled={acoesItemBloqueadas || detalheItemFiltrado.length === 0 || replicarMutation.isPending}>
                                      <Copy className="h-3 w-3 mr-1" /> Replicar filtradas ({detalheItemFiltrado.length})
                                    </Button>
                                    <Button size="sm" variant="outline" onClick={() => handleAceitarTodas(detalheItemFiltrado.filter((d: any) => !d.glosaAceita).map((d: any) => ({ id: d.id, fonte: d.fonte || 'demo' })))} disabled={acoesItemBloqueadas || aceitarEmLoteMutation.isPending}>
                                      <Ban className="h-3 w-3 mr-1" /> Aceitar filtradas ({detalheItemFiltrado.filter((d: any) => !d.glosaAceita).length})
                                    </Button>
                                  </div>
                                </div>
                                {renderDetalheTable(detalheItemFiltrado, 'item', detalheItemCarregando || detalheItemAtualizando, detalheItemComErro)}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB MOTIVO */}
        <TabsContent value="motivo">
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 border-b">
                    <tr>
                      <th className="p-2 text-left w-8"></th>
                      <th className="p-2 text-left">Código Glosa</th>
                      <th className="p-2 text-left">Motivo</th>
                      <th className="p-2 text-left">Justificativa</th>
                      <th className="p-2 text-left">Convênio</th>
                      <th className="p-2 text-right">Itens Glosados</th>
                      <th className="p-2 text-right">Valor Faturado</th>
                      <th className="p-2 text-right">Valor Pago</th>
                      <th className="p-2 text-right">Valor Glosa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={9} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
                    ) : items.map((item: any) => {
                      const motivoKey = item.codigoGlosa || 'SEM_CODIGO';
                      return (
                        <Fragment key={motivoKey}>
                          <tr className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => abrirDetalhe('motivo', motivoKey, expandedMotivo !== motivoKey)}>
                            <td className="p-2">{expandedMotivo === motivoKey ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                            <td className="p-2 font-mono text-xs">{item.codigoGlosa === 'SEM_CODIGO' ? '-' : item.codigoGlosa}</td>
                            <td className="p-2">{item.motivoGlosa || '-'}</td>
                            <td className="p-2 text-xs text-muted-foreground">{item.justificativasPreenchidas}/{item.itensGlosados} preenchidas</td>
                            <td className="p-2">{item.convenio}</td>
                            <td className="p-2 text-right">{item.itensGlosados}</td>
                            <td className="p-2 text-right">{formatCurrency(Number(item.valorFaturado))}</td>
                            <td className="p-2 text-right">{formatCurrency(Number(item.valorPago))}</td>
                            <td className="p-2 text-right text-red-600 font-medium">{formatCurrency(Number(item.valorGlosa))}</td>
                          </tr>
                          {expandedMotivo === motivoKey && (
                            <tr key={`${motivoKey}-detail`}>
                              <td colSpan={9} className="p-0">
                                <div className="bg-muted/20 p-4 border-b">
                                  <div className="flex items-center justify-between mb-3">
                                  <span className="text-sm font-medium">Itens com motivo {item.codigoGlosa === 'SEM_CODIGO' ? 'Sem código' : item.codigoGlosa} ({detalheMotivoAtual.length} ocorrências)</span>
                                  <div className="flex gap-2">
                                      <Button size="sm" variant="outline" onClick={() => handleGerarIA(idsRecebimentosVisiveis(detalheMotivoAtual))} disabled={acoesMotivoBloqueadas || gerarIAMutation.isPending}>
                                        <Sparkles className="h-3 w-3 mr-1" /> Gerar IA ({detalheMotivoAtual.length} filtradas)
                                      </Button>
                                      <Button size="sm" variant="outline" onClick={() => {
                                        const firstWithJustificativa = detalheMotivoAtual.find((d: any) => d.justificativa);
                                        if (firstWithJustificativa) handleReplicar({
                                          justificativa: firstWithJustificativa.justificativa,
                                          codigoGlosa: motivoKey,
                                          recebimentoIds: idsRecebimentosVisiveis(detalheMotivoAtual),
                                        });
                                        else toast.error("Preencha ao menos uma justificativa antes de replicar");
                                      }} disabled={acoesMotivoBloqueadas || detalheMotivoAtual.length === 0 || replicarMutation.isPending}>
                                        <Copy className="h-3 w-3 mr-1" /> Replicar filtradas ({detalheMotivoAtual.length})
                                      </Button>
                                      <Button size="sm" variant="outline" onClick={() => handleAceitarTodas(detalheMotivoAtual.filter((d: any) => !d.glosaAceita).map((d: any) => ({ id: d.id, fonte: d.fonte || 'demo' })))} disabled={acoesMotivoBloqueadas || aceitarEmLoteMutation.isPending}>
                                        <Ban className="h-3 w-3 mr-1" /> Aceitar filtradas ({detalheMotivoAtual.filter((d: any) => !d.glosaAceita).length})
                                      </Button>
                                    </div>
                                  </div>
                                  {renderDetalheTable(detalheMotivoAtual, 'motivo', detalheMotivoCarregando || detalheMotivoAtualizando, detalheMotivoComErro)}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Paginação */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => { if (!renderVigente()) return; resetarPorFiltro(); setPage(page - 1); }}>Anterior</Button>
          <span className="text-sm text-muted-foreground">Página {page} de {totalPages}</span>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => { if (!renderVigente()) return; resetarPorFiltro(); setPage(page + 1); }}>Próxima</Button>
        </div>
      )}

      {!operacaoBloqueada && !incorporacaoPendente && dossieModalAberto && dossieEscopoOrigem === dossieEscopoAtual && <ContratoDossieModal
        key={`${dossieEscopoAtual}:${dossieContratoId}`}
        escopo={dossieEscopoAtual}
        open={dossieModalAberto}
        onOpenChange={value => { if (!podeOperar()) return; setDossieModalAberto(value); if (!value) { setDossieContratoId(null); setDossieEscopoOrigem(null); } }}
        contratoId={dossieContratoId}
        abaInicial={dossieAbaInicial}
      />}
    </div>
  );

  function renderStatusDecisao(status: StatusDecisaoExibicao) {
    return <div className="space-y-1">
      <Badge variant="outline" className={`text-xs ${status.tipo === 'recursar' ? 'border-blue-300 bg-blue-50 text-blue-800' : status.tipo === 'aceitar' ? 'border-orange-300 bg-orange-50 text-orange-800' : status.tipo === 'mistas-parciais' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'text-muted-foreground'}`}>
        {status.rotulo}
      </Badge>
      {status.resumo && <p className="text-[10px] text-muted-foreground">{status.resumo}</p>}
    </div>;
  }

  // Função auxiliar para renderizar tabela de detalhe
  function renderDetalheTable(data: any[], tipo: 'guia' | 'item' | 'motivo', carregando = false, comErro = false) {
    if (carregando) return <p className="text-sm text-muted-foreground">Carregando detalhes...</p>;
    if (comErro) return <p role="alert" className="text-sm text-destructive">Não foi possível carregar os detalhes deste item.</p>;
    if (!data || data.length === 0) return <p className="text-sm text-muted-foreground">Nenhum item encontrado</p>;
    return (
      <div className="overflow-x-auto">
        {excedeLimiteAcoes(data) && <p role="status" className="mb-2 text-xs text-amber-700">As ações em lote aceitam até {MAX_RECEBIMENTO_IDS_DEMONSTRATIVO} registros. Reduza o período ou selecione um motivo para continuar; nenhuma linha será omitida automaticamente.</p>}
        <table className="w-full text-xs" aria-label={tipo === 'item' ? 'Guias do item' : undefined}>
          <thead className="bg-background border-b">
            <tr>
              {tipo !== 'guia' && <th className="p-2 text-left">Guia</th>}
              {tipo !== 'guia' && <th className="p-2 text-left">Paciente</th>}
              {tipo !== 'guia' && <th className="p-2 text-left">Lote</th>}
              {tipo !== 'guia' && <th className="p-2 text-left">Protocolo</th>}
              {tipo === 'guia' && <th className="p-2 text-left">Código</th>}
              {tipo === 'guia' && <th className="p-2 text-left">Descrição</th>}
              {tipo === 'guia' && <th className="p-2 text-left">Tipo</th>}
              <th className="p-2 text-left">Data</th>
              <th className="p-2 text-right">Qtde</th>
              <th className="p-2 text-right">Faturado</th>
              <th className="p-2 text-right">Pago</th>
              <th className="p-2 text-right">Glosa</th>
              <th className="p-2 text-left">Cód. Glosa</th>
              <th className="p-2 text-left">Motivo</th>
              <th className="p-2 text-right">Vlr Recurso</th>
              <th className="p-2 text-center">Aceite / decisão<span className="block text-[10px] font-normal">Decisão não muda a flag operacional</span></th>
              <th className="p-2 text-left">Status da decisão / orientação da análise</th>
              <th className="p-2 text-left">Justificativa do recurso</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row: any, index: number) => {
              const exibicao = aceiteValorRecursoExibicao(row);
              return (
              <tr key={`${row.id}:${index}`} className="border-b hover:bg-muted/20" data-detalhe-id={row.id}>
                {tipo !== 'guia' && <td className="p-2 font-mono">{row.guia}</td>}
                {tipo !== 'guia' && <td className="p-2">{row.paciente}</td>}
                {tipo !== 'guia' && <td className="p-2 font-mono">{row.lote || '-'}</td>}
                {tipo !== 'guia' && <td className="p-2 font-mono">{row.protocolo || '-'}</td>}
                {tipo === 'guia' && <td className="p-2 font-mono">{row.codigo}</td>}
                {tipo === 'guia' && <td className="p-2 max-w-[200px] truncate">{row.descricao}</td>}
                {tipo === 'guia' && <td className="p-2">{row.tipo || '-'}</td>}
                <td className="p-2">{formatDate(row.dataExecucao)}</td>
                <td className="p-2 text-right">{row.qtde}</td>
                <td className="p-2 text-right">{formatCurrency(row.valorFaturado)}</td>
                <td className="p-2 text-right">{formatCurrency(row.valorPago)}</td>
                <td className="p-2 text-right text-red-600">{formatCurrency(row.valorGlosa)}</td>
                <td className="p-2 font-mono" title={resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.textoFormatado || ""}>{row.codigoGlosa || '-'}</td>
                <td className="p-2 max-w-[180px] truncate" title={resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.descricao || row.motivoGlosa || ""}>{resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.descricao || row.motivoGlosa}</td>
                <td className="p-2 text-right" data-valor-recurso-exibicao>
                  {exibicao.aceita ? (
                    <span className="text-muted-foreground">{formatCurrency(exibicao.valorRecurso)}</span>
                  ) : !podeAgirNoDetalhe() ? (
                    <span>{formatCurrency(row.valorRecurso)}</span>
                  ) : editingValorRecurso?.id === row.id ? (
                    <div className="flex items-center gap-1">
                      <Input
                        className="h-6 w-20 text-xs"
                        value={editingValorRecurso!.value}
                        onChange={(e) => setEditingValorRecurso({ ...editingValorRecurso!, value: e.target.value })}
                        onKeyDown={(e) => e.key === 'Enter' && handleSalvarValorRecurso()}
                        onBlur={handleSalvarValorRecurso}
                        autoFocus
                      />
                    </div>
                  ) : (
                    <span className="cursor-pointer text-blue-600 hover:underline" onClick={(e) => { e.stopPropagation(); if (!podeAgirNoDetalhe()) return; setEditingValorRecurso({ id: row.id, value: String(row.valorRecurso), fonte: row.fonte }); }}>
                      {formatCurrency(row.valorRecurso)}
                    </span>
                  )}
                </td>
                <td className="p-2 text-center" data-aceite-origem={exibicao.origem || undefined}>
                  {exibicao.aceiteDecisao ? (
                    <>
                      <Badge variant="destructive" className="text-xs" title="Decisão da análise (Não) — somente exibição; não muda a flag operacional">
                        <Ban className="h-3 w-3 mr-1" /> Aceita
                      </Badge>
                      <p className="text-[10px] text-muted-foreground">{exibicao.origem}</p>
                    </>
                  ) : !podeAgirNoDetalhe() ? (
                    <span>{exibicao.aceiteOperacional ? 'Aceita (operacional)' : 'Não marcado'}</span>
                  ) : exibicao.aceiteOperacional ? (
                    <Badge variant="destructive" className="text-xs cursor-pointer" onClick={(e) => { e.stopPropagation(); if (!podeAgirNoDetalhe()) return; marcarGlosaAceitaMutation.mutate({ recebimentoId: row.id, aceita: false, fonte: row.fonte, estabelecimentoId, guia: expandedGuia || row.guia }); }}>
                      <Ban className="h-3 w-3 mr-1" /> Aceita
                    </Badge>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={(e) => { e.stopPropagation(); if (!podeAgirNoDetalhe()) return; marcarGlosaAceitaMutation.mutate({ recebimentoId: row.id, aceita: true, fonte: row.fonte, estabelecimentoId, guia: expandedGuia || row.guia }); }}>
                      <Check className="h-3 w-3 mr-1" /> Aceitar
                    </Button>
                  )}
                  {!exibicao.aceiteDecisao && row.glosaAceitaPor && (
                    <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                      {row.glosaAceitaPor.includes('Aceite Auto') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 text-[9px] font-semibold border border-purple-200">
                          <svg className="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                          Auto
                        </span>
                      )}
                      {row.glosaAceitaPor}
                    </div>
                  )}
                </td>
                <td className="p-2 min-w-[240px] max-w-sm" data-decisao-registrada>
                  {renderStatusDecisao(statusDecisaoIndividual(row.classificacaoGlosa))}
                  {(row.classificacaoGlosa === 'recursar' || row.classificacaoGlosa === 'aceitar') && <>
                    <p className="whitespace-pre-wrap break-words">Orientação da análise: {row.classificacaoMotivo || 'Não informada'}</p>
                    {row.classificacaoGlosa === 'aceitar' && <>
                      <p className="whitespace-pre-wrap break-words">Motivo do aceite (decisão): {row.motivoAceite || 'Não informado'}</p>
                      <p>Data da decisão de aceite: {row.dataAceite ? new Date(row.dataAceite).toLocaleDateString('pt-BR') : 'Não informada'}</p>
                    </>}
                    {((row.classificacaoGlosa === 'recursar' && exibicao.aceiteOperacional) || (row.classificacaoGlosa === 'aceitar' && (row.justificativa || row.recursoId))) &&
                      <p className="text-amber-700">Decisão e dados operacionais existentes podem divergir; nenhuma defesa, aceite ou recurso foi alterado por esta conferência.</p>}
                  </>}
                </td>
                <td className="p-2">
                  {!podeAgirNoDetalhe() ? (
                    <span className="whitespace-pre-wrap">{row.justificativa || 'Sem justificativa de recurso'}</span>
                  ) : editingJustificativa?.id === row.id ? (
                    <div className="flex items-center gap-1">
                      <Input
                        className="h-6 text-xs"
                        value={editingJustificativa!.value}
                        onChange={(e) => setEditingJustificativa({ ...editingJustificativa!, value: e.target.value })}
                        onKeyDown={(e) => e.key === 'Enter' && handleSalvarJustificativa()}
                        onBlur={handleSalvarJustificativa}
                        autoFocus
                      />
                    </div>
                  ) : (
                    <span
                      className={`cursor-pointer hover:underline ${row.justificativa ? 'text-green-700' : 'text-muted-foreground italic'}`}
                      onClick={(e) => { e.stopPropagation(); if (!podeAgirNoDetalhe()) return; setEditingJustificativa({ id: row.id, value: row.justificativa || '', fonte: row.fonte }); }}
                    >
                      {row.justificativa || 'Clique para adicionar'} ✏️
                    </span>
                  )}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
}

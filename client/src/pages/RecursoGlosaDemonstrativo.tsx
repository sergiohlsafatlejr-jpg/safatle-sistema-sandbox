import { useEffect, useMemo, useState, useRef, Fragment } from "react";
import { trpc } from "@/lib/trpc";
import { useMutation } from "@tanstack/react-query";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { useAuth } from "@/_core/hooks/useAuth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Search, ChevronDown, ChevronRight, Sparkles, Copy, Check, Ban, Users, ListTree, Tag, ArrowLeft, BarChart3, FileText, FilePlus2, Download, Loader2, BookOpen, Gavel, RotateCcw, Zap, Scale } from "lucide-react";
import * as XLSX from "xlsx";
import { resolverGlosaDicionario } from "@shared/glossaryGlosas";
import { LancamentoGlosaManualDialog } from "@/components/LancamentoGlosaManualDialog";
import { ContratoDossieModal } from "@/components/ContratoDossieModal";
import { AVISO_CONTEXTO_INDETERMINADO, DOSSIE_STALE_TIME } from "@/lib/contratoDossieIssue182";
import { useLocation, useSearch } from "wouter";
import { lerEntradaDecisaoAnalise, type FiltroDecisaoAnalise } from "@/lib/decisaoAnaliseBridge";
import { statusDecisaoAgrupada, statusDecisaoIndividual, type StatusDecisaoExibicao } from "@/lib/decisaoStatusExibicao";
import { aceiteValorRecursoExibicao } from "@/lib/aceiteValorRecursoExibicao";
import { detalheGlosaAcatadaExibicao, grupoGlosaAcatadaExibicao, resumoGlosaAcatadaExibicao, GLOSA_ACATADA_COBERTURA } from "@/lib/glosaAcatadaExibicao";
import { RecursoGlosaMultiSelect } from "@/components/recurso-glosa/RecursoGlosaMultiSelect";
import {
  BarraSeparacaoTipoGlosa,
  CelulaTipoGlosaBadge,
  EsteiraRecursoGlosaNav,
} from "@/components/recurso-glosa/EsteiraRecursoGlosaNav";
import type { NaturezaOperacionalGlosa } from "@shared/classificacaoTipoGlosa";
import { MAX_RECEBIMENTO_IDS_DEMONSTRATIVO, type DecisaoDemonstrativo } from "@shared/recursoGlosaDemonstrativoFiltros";
import {
  fontesJustificativaSalvaDemonstrativo, previaReplicarJustificativaDemonstrativo,
  MAX_REPLICAR_JUSTIFICATIVA_MARCADOS,
  type ReplicarJustificativaItensMarcadosInput,
} from "@/components/recurso-glosa/replicarJustificativaDemonstrativo";
import {
  criarEscopoDemonstrativo,
  derivarOpcoesMotivoGlosa,
  filtrarDetalhePorMotivos,
  idsRecebimentosVisiveis,
  isItemAceitoDemonstrativo,
  idsRecursaveisDemonstrativo,
  MAX_PROTOCOLO_DEMONSTRATIVO,
  MAX_RECURSAR_MARCADOS_DEMONSTRATIVO,
  type RecursarItensMarcadosDemonstrativoInput,
  mesmaSelecao,
  normalizarSelecao,
  reconciliarSelecao,
  resumirCodigosAceiteAutomatico,
} from "@/components/recurso-glosa/recursoGlosaDemonstrativo";

import { ImportarDecisoesGlosaDialog } from "@/components/glosas/ImportarDecisoesGlosaDialog";
import {
  CLASSIFICACAO_CONTRATO_UI, contestavelPorContrato, idsContestaveisContrato,
  resumirComparativoContratual, type ClassificacaoGlosaContrato,
} from "@/components/recurso-glosa/recursoGlosaContrato";

export default function RecursoGlosaDemonstrativo() {
  const [filtroTipoGlosa, setFiltroTipoGlosa] = useState<NaturezaOperacionalGlosa | "todas">("todas");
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
  const decisaoAnalise = filtroDecisao !== "legado" ? filtroDecisao as "recursar" | "aceitar" : undefined;
  const modoConferencia = entrada.filtro !== "legado" && filtroDecisao !== "legado";
  // URL inválida não é autorização para abrir silenciosamente o modo operacional.
  const entradaBloqueada = !!entrada.aviso;
  const operacaoBloqueada = modoConferencia || entradaBloqueada || !estabelecimentoId;
  const [decisaoSalva, setDecisaoApresentacao] = useState<DecisaoDemonstrativo>("todos");
  const decisao = incorporacaoPendente ? "todos" : decisaoSalva;
  const [importacaoAberta, setImportacaoAberta] = useState<string | null>(null);
  const [menuDecisao, setMenuDecisao] = useState<string | null>(null);
  const [menuConvenio, setMenuConvenio] = useState<string | null>(null);

  // States
  // Array vazio significa "todas" no novo contrato do demonstrativo.
  const [competenciasSalvas, setCompetenciasSelecionadas] = useState<string[]>([]);
  const [convenioSalvo, setConvenioId] = useState<string>(entrada.convenio);
  const [datasPagtoSalvas, setDatasPagtoSelecionadas] = useState<string[]>([]);
  const [buscaSalva, setBusca] = useState("");
  const [protocoloSalvo, setProtocolo] = useState("");
  // Nenhuma query/controle vê filtros do hospital ou URI anteriores, nem no
  // primeiro render antes do effect. A mesma assinatura preserva ajustes manuais.
  const competenciasSelecionadas = useMemo(() => incorporacaoPendente ? [] : competenciasSalvas, [incorporacaoPendente, competenciasSalvas]);
  const convenioId = incorporacaoPendente ? entrada.convenio : convenioSalvo;
  const datasPagtoSelecionadas = useMemo(() => incorporacaoPendente ? [] : datasPagtoSalvas, [incorporacaoPendente, datasPagtoSalvas]);
  const busca = incorporacaoPendente ? "" : buscaSalva;
  const protocolo = incorporacaoPendente ? "" : protocoloSalvo;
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
  const [selectedDetalheIds, setSelectedDetalheIds] = useState<Set<number>>(() => new Set());
  const [aceiteAutoModalOpen, setAceiteAutoModalOpen] = useState(false);
  const [aceiteAutoEscopoConvenio, setAceiteAutoEscopoConvenio] = useState<"por_convenio" | "todos_convenios">("por_convenio");
  const [aceiteAutoMotivo, setAceiteAutoMotivo] = useState("");
  const [aceiteAutoAplicarDemais, setAceiteAutoAplicarDemais] = useState(false);
  const [recursarConfirmacao, setRecursarConfirmacao] = useState<{ token: string; ids: number[] } | null>(null);
  const [replicarConfirmacao, setReplicarConfirmacao] = useState<{
    tokenBase: string; fonteId: number | null; justificativaEsperada: string | null; sobrescreverExistentes: boolean;
  } | null>(null);
  const replicarEmCurso = useRef(false);
  const utils = trpc.useUtils();
  const clienteRecursar = utils.client;
  const { data: motivosGlosaDb } = trpc.motivosGlosa.list.useQuery();

  const convenioIdNumero = convenioId !== "todos" ? Number(convenioId) : undefined;
  const scopeKey = useMemo(() => JSON.stringify([criarEscopoDemonstrativo({
    estabelecimentoId,
    competencias: competenciasSelecionadas,
    datasPagto: datasPagtoSelecionadas,
    convenioId: convenioIdNumero,
    protocolo,
    decisao,
  }), tokenEntrada, filtroDecisao, agrupamento, busca, page]), [estabelecimentoId, competenciasSelecionadas, datasPagtoSelecionadas, convenioIdNumero, protocolo, tokenEntrada, filtroDecisao, decisao, agrupamento, busca, page]);
  // Remontar o diálogo por geração também ao mudar usuário/contexto; token nunca revive.
  const assinaturaImportacao = JSON.stringify([scopeKey, user?.id]);
  const cicloImportacao = useRef({ assinatura: assinaturaImportacao, geracao: 0 });
  if (cicloImportacao.current.assinatura !== assinaturaImportacao) {
    cicloImportacao.current = { assinatura: assinaturaImportacao, geracao: cicloImportacao.current.geracao + 1 };
  }
  const geracaoImportacaoRender = cicloImportacao.current.geracao;
  const tokenImportacao = JSON.stringify([assinaturaImportacao, geracaoImportacaoRender]);
  // Guardar também handlers retidos: uma resposta/ação de render antigo não escreve no escopo novo.
  const escopoVigente = useRef(scopeKey);
  escopoVigente.current = scopeKey;
  const operacaoVigenteBloqueada = useRef(operacaoBloqueada);
  operacaoVigenteBloqueada.current = operacaoBloqueada;
  const acoesVigentesPermitidas = useRef(false);
  const detalheInformativoVigente = useRef(false);
  const assinaturaAcao = JSON.stringify([scopeKey, user?.id, detailScope, expandedGuia, expandedItem, expandedMotivo, motivosInternosSelecionados]);
  const cicloAcao = useRef({ assinatura: assinaturaAcao, geracao: 0 });
  if (cicloAcao.current.assinatura !== assinaturaAcao) {
    cicloAcao.current = { assinatura: assinaturaAcao, geracao: cicloAcao.current.geracao + 1 };
  }
  const geracaoAcaoRender = cicloAcao.current.geracao;
  const paginaMontada = useRef(true);
  useEffect(() => { paginaMontada.current = true; return () => { paginaMontada.current = false; }; }, []);
  const renderVigente = () => paginaMontada.current && escopoVigente.current === scopeKey &&
    cicloAcao.current.geracao === geracaoAcaoRender;

  const limparEstadoDetalhe = () => {
    setExpandedGuia(null);
    setExpandedItem(null);
    setExpandedMotivo(null);
    setMotivosInternosSelecionados([]);
    setDetailScope(null);
    setEditingJustificativa(null);
    setEditingValorRecurso(null);
    setSelectedDetalheIds(new Set());
    setAceiteAutoModalOpen(false);
    setRecursarConfirmacao(null);
    setReplicarConfirmacao(null);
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
    setProtocolo("");
    setFiltroDecisao(entrada.filtro);
    setDecisaoApresentacao("todos");
    setImportacaoAberta(null);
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
  const { data: itensGlosados, dataUpdatedAt: listaRevisao, isLoading, isFetching: listaAtualizando, isError: listaComErro, isPlaceholderData: listaPlaceholder, refetch } = trpc.faturamentoUnificado.itensGlosadosDemonstrativo.useQuery(
    {
      estabelecimentoId,
      ...(protocolo !== "" ? { protocolo } : {}),
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
      decisao: modoConferencia ? undefined : decisao,
      agrupamento,
      busca: busca || undefined,
      page,
      pageSize: 50,
    },
    { enabled: !!estabelecimentoId && !entradaBloqueada, placeholderData: undefined }
  );

  const isScopeAtual = !incorporacaoPendente && !entradaBloqueada && !!estabelecimentoId && detailScope === scopeKey;
  const { data: detalheGuia, dataUpdatedAt: detalheGuiaRevisao, refetch: refetchDetalheGuia, isLoading: detalheGuiaCarregando, isFetching: detalheGuiaAtualizando, isError: detalheGuiaComErro, isPlaceholderData: detalheGuiaPlaceholder } = trpc.faturamentoUnificado.itensGlosadosDetalheGuiaDemonstrativo.useQuery(
    {
      estabelecimentoId,
      ...(protocolo !== "" ? { protocolo } : {}),
      guia: expandedGuia || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
      decisao: modoConferencia ? undefined : decisao,
    },
    { enabled: !!expandedGuia && agrupamento === 'guia' && isScopeAtual, placeholderData: undefined }
  );

  const { data: detalheItem, dataUpdatedAt: detalheItemRevisao, refetch: refetchDetalheItem, isLoading: detalheItemCarregando, isFetching: detalheItemAtualizando, isError: detalheItemComErro, isPlaceholderData: detalheItemPlaceholder } = trpc.faturamentoUnificado.itensGlosadosDetalhePorItemDemonstrativo.useQuery(
    {
      estabelecimentoId,
      ...(protocolo !== "" ? { protocolo } : {}),
      item: expandedItem || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
      decisao: modoConferencia ? undefined : decisao,
    },
    { enabled: !!expandedItem && agrupamento === 'item' && isScopeAtual, placeholderData: undefined }
  );

  const { data: detalheMotivo, dataUpdatedAt: detalheMotivoRevisao, refetch: refetchDetalheMotivo, isLoading: detalheMotivoCarregando, isFetching: detalheMotivoAtualizando, isError: detalheMotivoComErro, isPlaceholderData: detalheMotivoPlaceholder } = trpc.faturamentoUnificado.itensGlosadosDetalhePorMotivoDemonstrativo.useQuery(
    {
      estabelecimentoId,
      ...(protocolo !== "" ? { protocolo } : {}),
      codigoGlosa: expandedMotivo || "",
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      decisaoAnalise,
      decisao: modoConferencia ? undefined : decisao,
    },
    { enabled: !!expandedMotivo && agrupamento === 'motivo' && isScopeAtual, placeholderData: undefined }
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
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (_data, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.success("Justificativa salva!");
      setEditingJustificativa(null);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const salvarValorRecursoMutation = trpc.faturamentoUnificado.salvarValorRecursoDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (_data, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.success("Valor recurso salvo!");
      setEditingValorRecurso(null);
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const marcarGlosaAceitaMutation = trpc.faturamentoUnificado.marcarGlosaAceitaDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (_data, variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.success(variables.aceita ? "Glosa aceita atualizada!" : "Glosa retornada para recurso!");
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const aceitarEmLoteMutation = trpc.faturamentoUnificado.marcarGlosaAceitaEmLoteDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (data, variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.success(
        variables.aceita
          ? `Glosa aceita marcada em ${data.affected} item(ns)!`
          : `${data.affected} item(ns) retornado(s) para recurso!`,
      );
      setSelectedDetalheIds(new Set());
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
  });

  const colocarEmAceiteAutomaticoMutation = trpc.faturamentoUnificado.colocarEmAceiteAutomaticoDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (data, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      const partes = [`${data.itensMarcados} item(ns) em aceite automático`];
      if (data.regrasCriadas > 0) partes.push(`${data.regrasCriadas} regra(s) criada(s)`);
      if (data.itensAdicionaisMarcados > 0) partes.push(`+${data.itensAdicionaisMarcados} pendente(s) aplicado(s)`);
      toast.success(partes.join(" · "));
      setAceiteAutoModalOpen(false);
      setRecursarConfirmacao(null);
      setAceiteAutoMotivo("");
      setAceiteAutoAplicarDemais(false);
      setSelectedDetalheIds(new Set());
      void utils.aceiteAutomatico.listar.invalidate();
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
    onError: (_err, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.error("Não foi possível concluir a operação. Atualize o detalhe e confira o resultado antes de tentar novamente.");
    },
  });

  const gerarIAMutation = trpc.faturamentoUnificado.gerarJustificativasIADemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (data: any, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      if (data?.contextoContratual?.possuiContratoAtivo) {
        toast.success("Justificativas geradas com IA fundamentadas no Contrato e PDFs do Convênio!");
      } else {
        toast.success("Justificativas geradas com IA!");
      }
      setSelectedDetalheIds(new Set());
      refetchDetalheGuia();
      refetchDetalheItem();
      refetchDetalheMotivo();
      refetch();
    },
    onError: (_err, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.error("Não foi possível concluir a operação. Atualize o detalhe e confira o resultado antes de tentar novamente.");
    },
  });

  const aplicarContratoMutation = trpc.faturamentoUnificado.aplicarSugestaoContratualDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (res, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      if (res.aplicados > 0) toast.success(`Fundamentação contratual aplicada em ${res.aplicados} item(ns) · ${formatCurrency(res.valorTotalSugerido)} em recurso`);
      else toast.info("Nenhum item foi alterado pela fundamentação contratual.");
      const mantidos = res.ignorados.ja_possui_justificativa;
      if (mantidos > 0) toast.info(`${mantidos} item(ns) com justificativa existente foram mantidos.`);
      const outros = Object.values(res.ignorados).reduce((total, qtd) => total + qtd, 0) - mantidos;
      if (outros > 0) toast.warning(`${outros} item(ns) ignorados (aceitos, vinculados, fora do recorte ou não contestáveis).`);
      setSelectedDetalheIds(new Set());
      refetchDetalheGuia(); refetchDetalheItem(); refetchDetalheMotivo(); refetch();
    },
    onError: (err, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.error(`Erro ao aplicar fundamentação contratual: ${err.message}`);
    },
  });

  const handleAplicarContrato = (rows: any[], sobrescreverJustificativa = false) => {
    if (!podeAgirNoDetalhe() || aplicarContratoMutation.isPending) return;
    const ids = idsContestaveisContrato(rows).filter(id => detalheAtivoRows.some((r: any) => r.id === id));
    if (!ids.length || ids.length > MAX_RECEBIMENTO_IDS_DEMONSTRATIVO) return;
    aplicarContratoMutation.mutate({
      estabelecimentoId, recebimentoIds: ids, sobrescreverJustificativa,
      convenioId: convenioIdNumero, competencias: competenciasSelecionadas, datasPagto: datasPagtoSelecionadas,
      decisao,
      guia: agrupamento === 'guia' ? expandedGuia || undefined : undefined,
      item: agrupamento === 'item' ? expandedItem || undefined : undefined,
      codigoGlosa: agrupamento === 'motivo' ? expandedMotivo || undefined : undefined,
    });
  };
  const handleAplicarContratoItem = (row: any) => {
    if (!podeAgirNoDetalhe() || aplicarContratoMutation.isPending) return;
    const sobrescrever = !!String(row.justificativa ?? "").trim();
    if (sobrescrever && !window.confirm("Este item já possui justificativa. Substituir explicitamente a justificativa e o valor de recurso pela fundamentação contratual?")) return;
    handleAplicarContrato([row], sobrescrever);
  };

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
      estabelecimentoId,
    });
  };

  const handleGerarIA = (ids: number[]) => {
    if (ids.length === 0 || !podeAgirNoDetalhe()) return;
    gerarIAMutation.mutate({ estabelecimentoId, recebimentoIds: ids });
  };

  const handleAceitarTodas = (items: Array<{id: number; fonte: string}>) => {
    if (items.length === 0 || !podeAgirNoDetalhe()) return;
    aceitarEmLoteMutation.mutate({ items, aceita: true, estabelecimentoId, guia: expandedGuia || undefined });
  };

  // Compatibilidade de handlers/testes legados: nunca desfaz aceite em massa
  // sem seleção vigente e confirmação do novo contrato protegido.
  const handleVoltarParaRecursoEmLote = (items: Array<{ id: number; fonte: string }>) => {
    if (!podeAgirNoDetalhe() || !items.length || items.some(row => row.fonte !== "demo") ||
      !mesmaSelecao(items.map(row => String(row.id)).sort(), selectedRecursaveisIds.map(String).sort())) return;
    abrirConfirmacaoRecursar();
  };

  const toggleSelecionarItem = (id: number) => {
    if (!podeAgirNoDetalhe() || !detalheAtivoRows.some(row => row.id === id && row.fonte === "demo" && Number.isSafeInteger(row.id) && row.id > 0 && !row.somenteLeitura)) return;
    setSelectedDetalheIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelecionarTodosDetalhe = (rows: any[]) => {
    if (!podeAgirNoDetalhe()) return;
    const ids = idsRecebimentosVisiveis(rows.filter(row => row.fonte === "demo" && Number.isSafeInteger(row.id) && row.id > 0 && !row.somenteLeitura));
    if (ids.length === 0) return;
    setSelectedDetalheIds((prev) => {
      const todosMarcados = ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (todosMarcados) {
        for (const id of ids) next.delete(id);
      } else {
        for (const id of ids) next.add(id);
      }
      return next;
    });
  };

  const abrirModalAceiteAutomatico = () => {
    if (!podeAgirNoDetalhe() || selectedUniqueIds.length === 0) return;
    setAceiteAutoEscopoConvenio("por_convenio");
    setAceiteAutoMotivo("");
    setAceiteAutoAplicarDemais(false);
    setAceiteAutoModalOpen(true);
  };

  const confirmarAceiteAutomatico = () => {
    if (!podeAgirNoDetalhe() || selectedUniqueIds.length === 0) return;
    colocarEmAceiteAutomaticoMutation.mutate({
      estabelecimentoId,
      recebimentoIds: selectedUniqueIds,
      escopoConvenio: aceiteAutoEscopoConvenio,
      motivoAceite: aceiteAutoMotivo.trim() || undefined,
      aplicarNosDemaisPendentes: aceiteAutoAplicarDemais,
      guia: expandedGuia || undefined,
    });
  };

  const resetarPorFiltro = () => {
    setImportacaoAberta(null);
    setDialogGlosaManualOpen(false);
    limparEstadoDetalhe();
    setPage(1);
  };

  const trocarDecisaoApresentacao = (valor: DecisaoDemonstrativo) => {
    if (!renderVigente() || modoConferencia || entradaBloqueada) return;
    resetarPorFiltro();
    setDecisaoApresentacao(valor);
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
    setSelectedDetalheIds(new Set());
    setAceiteAutoModalOpen(false);
    setRecursarConfirmacao(null);
    setMotivosInternosSelecionados(normalizarSelecao(selecionados));
    setPage(1);
  };

  const abrirDetalhe = (tipo: 'guia' | 'item' | 'motivo', valor: string, aberto: boolean) => {
    if (!renderVigente() || incorporacaoPendente || entradaBloqueada || !estabelecimentoId || listaAtualizando || listaComErro) return;
    setEditingJustificativa(null);
    setEditingValorRecurso(null);
    setSelectedDetalheIds(new Set());
    setAceiteAutoModalOpen(false);
    setRecursarConfirmacao(null);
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

  // Nunca exibir recebimentos de placeholder/cache enquanto o recorte é atualizado.
  const listaVisivel = incorporacaoPendente || entradaBloqueada || !estabelecimentoId || isLoading || listaAtualizando || listaComErro || listaPlaceholder ? undefined : itensGlosados;
  const glosaAcatadaResumo = resumoGlosaAcatadaExibicao(listaVisivel?.resumo);
  const items = listaVisivel?.items || [];
  const totalPages = listaVisivel?.totalPages || 1;
  const detalheGuiaAtual = isScopeAtual && listaVisivel && !detalheGuiaCarregando && !detalheGuiaAtualizando && !detalheGuiaComErro && !detalheGuiaPlaceholder ? (detalheGuia || []) : [];
  const detalheItemAtual = isScopeAtual && listaVisivel && !detalheItemCarregando && !detalheItemAtualizando && !detalheItemComErro && !detalheItemPlaceholder ? (detalheItem || []) : [];
  const detalheMotivoAtual = isScopeAtual && listaVisivel && !detalheMotivoCarregando && !detalheMotivoAtualizando && !detalheMotivoComErro && !detalheMotivoPlaceholder ? (detalheMotivo || []) : [];
  const opcoesMotivosInternos = useMemo(
    () => derivarOpcoesMotivoGlosa(detalheItemAtual),
    [detalheItemAtual],
  );
  const detalheItemFiltrado = useMemo(
    () => filtrarDetalhePorMotivos(detalheItemAtual, motivosInternosSelecionados),
    [detalheItemAtual, motivosInternosSelecionados],
  );
  const detalheAtivoRows = agrupamento === 'guia'
    ? detalheGuiaAtual
    : agrupamento === 'item'
      ? detalheItemFiltrado
      : detalheMotivoAtual;
  const detalheAtivoInformativo = detalheAtivoRows.some((row: any) => row.somenteLeitura || row.fonte === 'envio-informativo');
  detalheInformativoVigente.current = detalheAtivoInformativo;
  const avisoDetalheInformativo = 'Itens informativos do XML; decisões são do resumo da guia';
  const selectedVisibleRows = useMemo(
    () => detalheAtivoInformativo ? [] : detalheAtivoRows.filter((row: any) => selectedDetalheIds.has(row.id)),
    [detalheAtivoRows, selectedDetalheIds, detalheAtivoInformativo],
  );
  useEffect(() => {
    const visiveis = new Set(detalheAtivoInformativo ? [] : detalheAtivoRows
      .filter(row => row.fonte === "demo" && Number.isSafeInteger(row.id) && row.id > 0 && !row.somenteLeitura).map(row => row.id));
    setSelectedDetalheIds(prev => {
      const next = new Set([...prev].filter(id => visiveis.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [detalheAtivoRows, detalheAtivoInformativo]);
  const selectedUniqueIds = useMemo(
    () => idsRecebimentosVisiveis(selectedVisibleRows),
    [selectedVisibleRows],
  );
  const selectedNaoAceitos = useMemo(
    () => selectedVisibleRows.filter((row: any) => !isItemAceitoDemonstrativo(row)),
    [selectedVisibleRows],
  );
  const selectedRecursaveisIds = useMemo(
    () => idsRecursaveisDemonstrativo(selectedVisibleRows),
    [selectedVisibleRows],
  );
  const assinaturaRecursar = JSON.stringify([scopeKey, geracaoAcaoRender, selectedUniqueIds,
    selectedRecursaveisIds, user?.id, isLoading, listaAtualizando, listaComErro, listaPlaceholder,
    itensGlosados, detalheGuia, detalheItem, detalheMotivo,
    listaRevisao, detalheGuiaRevisao, detalheItemRevisao, detalheMotivoRevisao,
    detalheGuiaCarregando, detalheGuiaAtualizando, detalheGuiaComErro, detalheGuiaPlaceholder,
    detalheItemCarregando, detalheItemAtualizando, detalheItemComErro, detalheItemPlaceholder,
    detalheMotivoCarregando, detalheMotivoAtualizando, detalheMotivoComErro, detalheMotivoPlaceholder,
    salvarJustificativaMutation.isPending, salvarValorRecursoMutation.isPending, marcarGlosaAceitaMutation.isPending,
    aceitarEmLoteMutation.isPending, colocarEmAceiteAutomaticoMutation.isPending, gerarIAMutation.isPending, aplicarContratoMutation.isPending]);
  // Recursar/copiar têm travas próprias, não integram sua própria assinatura com
  // isPending: iniciar a mutação não pode tornar sua resposta automaticamente velha.
  const cicloRecursar = useRef({ assinatura: assinaturaRecursar, geracao: 0 });
  if (cicloRecursar.current.assinatura !== assinaturaRecursar) {
    cicloRecursar.current = { assinatura: assinaturaRecursar, geracao: cicloRecursar.current.geracao + 1 };
  }
  const tokenRecursar = JSON.stringify([assinaturaRecursar, cicloRecursar.current.geracao]);
  const tokenRecursarVigente = useRef(tokenRecursar);
  tokenRecursarVigente.current = tokenRecursar;
  const recursarEmCurso = useRef(false);
  const invalidarCachesRecursarOrigem = (input: RecursarItensMarcadosDemonstrativoInput) => {
    // Uma conclusão tardia ainda altera o banco da origem. A-B-A não pode
    // reapresentar um cache anterior ao COMMIT como se estivesse atualizado.
    const escopo = { estabelecimentoId: input.estabelecimentoId,
      ...(input.convenioId !== undefined ? { convenioId: input.convenioId } : {}) };
    void Promise.all([
      utils.faturamentoUnificado.itensGlosadosDemonstrativo.invalidate(escopo),
      utils.faturamentoUnificado.itensGlosadosDetalheGuiaDemonstrativo.invalidate(escopo),
      utils.faturamentoUnificado.itensGlosadosDetalhePorItemDemonstrativo.invalidate(escopo),
      utils.faturamentoUnificado.itensGlosadosDetalhePorMotivoDemonstrativo.invalidate(escopo),
    ]).catch(() => {});
  };
  const fontesReplicacao = fontesJustificativaSalvaDemonstrativo(detalheAtivoRows, estabelecimentoId, editingJustificativa?.id);
  const assinaturaReplicarBase = JSON.stringify([tokenRecursar, editingJustificativa]);
  const cicloReplicarBase = useRef({ assinatura: assinaturaReplicarBase, geracao: 0 });
  if (cicloReplicarBase.current.assinatura !== assinaturaReplicarBase) {
    cicloReplicarBase.current = { assinatura: assinaturaReplicarBase, geracao: cicloReplicarBase.current.geracao + 1 };
  }
  const tokenReplicarBase = JSON.stringify([assinaturaReplicarBase, cicloReplicarBase.current.geracao]);
  const previaReplicacao = previaReplicarJustificativaDemonstrativo(detalheAtivoRows, selectedUniqueIds,
    replicarConfirmacao?.fonteId ?? null, estabelecimentoId, replicarConfirmacao?.sobrescreverExistentes ?? false);
  const assinaturaReplicar = JSON.stringify([tokenReplicarBase, replicarConfirmacao, previaReplicacao]);
  const cicloReplicar = useRef({ assinatura: assinaturaReplicar, geracao: 0 });
  if (cicloReplicar.current.assinatura !== assinaturaReplicar) {
    cicloReplicar.current = { assinatura: assinaturaReplicar, geracao: cicloReplicar.current.geracao + 1 };
  }
  const tokenReplicar = JSON.stringify([assinaturaReplicar, cicloReplicar.current.geracao]);
  const tokenReplicarVigente = useRef(tokenReplicar);
  tokenReplicarVigente.current = tokenReplicar;
  const replicarItensMutation = useMutation({
    retry: false,
    mutationFn: ({ input }: { input: ReplicarJustificativaItensMarcadosInput; token: string }) =>
      clienteRecursar.faturamentoUnificado.replicarJustificativaItensMarcadosDemonstrativo.mutate(input),
    onSuccess: (res, origem) => {
      if (tokenReplicarVigente.current !== origem.token || !renderVigente()) return;
      if (res.success !== true) {
        toast.error("Não foi possível confirmar a cópia. Atualize o detalhe e confira o resultado antes de tentar novamente.");
      } else if (res.aplicados > 0) toast.success(`Justificativa replicada em ${res.aplicados} item(ns). Somente o texto foi alterado.`);
      else toast.info("Nenhuma justificativa foi alterada; o servidor revalidou os itens e manteve os destinos inelegíveis ou com texto existente.");
      const ignorados = Object.values(res.ignorados).reduce((total, qtd) => total + qtd, 0);
      if (ignorados > 0) toast.info(`${ignorados} item(ns) ignorado(s) pelo servidor. A fonte foi preservada.`);
      setSelectedDetalheIds(new Set());
      setReplicarConfirmacao(null);
    },
    onError: (_err, origem) => {
      if (tokenReplicarVigente.current !== origem.token || !renderVigente()) return;
      toast.error("Não foi possível confirmar a cópia. O resultado pode ser incerto; atualize o detalhe e confira os itens antes de tentar novamente. Não houve repetição automática.");
      setSelectedDetalheIds(new Set());
      setReplicarConfirmacao(null);
    },
    onSettled: (_res, _err, origem) => {
      // Invalidar a ORIGEM mesmo em resposta tardia, unmount ou COMMIT incerto.
      invalidarCachesRecursarOrigem(origem.input);
      replicarEmCurso.current = false;
    },
  });
  const recursarItensMutation = useMutation({
    retry: false,
    mutationFn: ({ input }: { input: RecursarItensMarcadosDemonstrativoInput; token: string }) =>
      clienteRecursar.faturamentoUnificado.recursarItensMarcadosDemonstrativo.mutate(input),
    onSuccess: (res, origem) => {
      if (tokenRecursarVigente.current !== origem.token || !renderVigente()) {
        // onSettled invalida a origem uma única vez, mesmo em resposta tardia.
        return;
      }
      if (res.aplicados > 0) toast.success(`${res.aplicados} item(ns) retornado(s) para A recursar.`);
      else toast.info("Nenhum item foi alterado; o servidor revalidou a elegibilidade e o recorte.");
      const ignorados = Object.values(res.ignorados).reduce((total, qtd) => total + qtd, 0);
      if (ignorados > 0) toast.info(`${ignorados} item(ns) ignorado(s): fora do recorte, já A recursar, decisão inelegível, pagos/conflitantes ou vinculados.`);
      setSelectedDetalheIds(new Set());
      setRecursarConfirmacao(null);
      // Sem atualização otimista de valores ou Glosa acatada: leitura do servidor.
      void refetch();
      if (agrupamento === "guia") void refetchDetalheGuia();
      else if (agrupamento === "item") void refetchDetalheItem();
      else void refetchDetalheMotivo();
    },
    onError: (_err, origem) => {
      if (tokenRecursarVigente.current !== origem.token || !renderVigente()) {
        // COMMIT incerto exige releitura da origem, nunca retry da mutação.
        // A releitura por invalidação é centralizada em onSettled.
        return;
      }
      toast.error("Não foi possível confirmar a operação. O resultado pode ser incerto; atualize o detalhe e confira os itens antes de tentar novamente. Não houve repetição automática.");
      setSelectedDetalheIds(new Set());
      setRecursarConfirmacao(null);
      // Releitura não é reenvio da mutação, inclusive se o COMMIT ficou incerto.
      void refetch();
      if (agrupamento === "guia") void refetchDetalheGuia();
      else if (agrupamento === "item") void refetchDetalheItem();
      else void refetchDetalheMotivo();
    },
    onSettled: (_res, _err, origem) => {
      invalidarCachesRecursarOrigem(origem.input);
      recursarEmCurso.current = false;
    },
  });
  const previewAceiteAutomatico = useMemo(
    () => resumirCodigosAceiteAutomatico(selectedVisibleRows, aceiteAutoEscopoConvenio),
    [selectedVisibleRows, aceiteAutoEscopoConvenio],
  );
  const excedeLimiteAcoes = (rows: Array<{ id: number }>) => idsRecebimentosVisiveis(rows).length > MAX_RECEBIMENTO_IDS_DEMONSTRATIVO;
  const acoesGuiaBloqueadas = detalheAtivoInformativo || operacaoBloqueada || !isScopeAtual || !listaVisivel || detalheGuiaPlaceholder || !detalheGuia || detalheGuiaCarregando || detalheGuiaAtualizando || detalheGuiaComErro || excedeLimiteAcoes(detalheGuiaAtual);
  const acoesItemBloqueadas = detalheAtivoInformativo || operacaoBloqueada || !isScopeAtual || !listaVisivel || detalheItemPlaceholder || !detalheItem || detalheItemCarregando || detalheItemAtualizando || detalheItemComErro || excedeLimiteAcoes(detalheItemFiltrado);
  const acoesMotivoBloqueadas = detalheAtivoInformativo || operacaoBloqueada || !isScopeAtual || !listaVisivel || detalheMotivoPlaceholder || !detalheMotivo || detalheMotivoCarregando || detalheMotivoAtualizando || detalheMotivoComErro || excedeLimiteAcoes(detalheMotivoAtual);
  acoesVigentesPermitidas.current = !!user?.id && !operacaoBloqueada && !recursarItensMutation.isPending && !replicarItensMutation.isPending &&
    !(agrupamento === 'guia' ? acoesGuiaBloqueadas : agrupamento === 'item' ? acoesItemBloqueadas : acoesMotivoBloqueadas);
  const podeAgirNoDetalhe = () => {
    if (detalheInformativoVigente.current) {
      toast.warning(avisoDetalheInformativo);
      return false;
    }
    return renderVigente() && acoesVigentesPermitidas.current && !recursarEmCurso.current && !replicarEmCurso.current;
  };
  const podeOperar = () => renderVigente() && !operacaoVigenteBloqueada.current;

  const mutacaoDetalhePendente = recursarItensMutation.isPending || salvarJustificativaMutation.isPending ||
    salvarValorRecursoMutation.isPending || marcarGlosaAceitaMutation.isPending || aceitarEmLoteMutation.isPending ||
    colocarEmAceiteAutomaticoMutation.isPending || gerarIAMutation.isPending || replicarItensMutation.isPending || aplicarContratoMutation.isPending;
  const recursarHabilitado = acoesVigentesPermitidas.current && !mutacaoDetalhePendente &&
    selectedRecursaveisIds.length > 0 && selectedUniqueIds.length <= MAX_RECURSAR_MARCADOS_DEMONSTRATIVO;
  const recursarPermissaoVigente = useRef(recursarHabilitado);
  recursarPermissaoVigente.current = recursarHabilitado;
  const abrirConfirmacaoRecursar = () => {
    if (!podeAgirNoDetalhe() || !recursarHabilitado || !recursarPermissaoVigente.current || recursarEmCurso.current || tokenRecursarVigente.current !== tokenRecursar) return;
    setReplicarConfirmacao(null);
    setRecursarConfirmacao({ token: tokenRecursar, ids: [...selectedRecursaveisIds] });
  };
  const confirmarRecursar = () => {
    if (!podeAgirNoDetalhe() || !recursarHabilitado || !recursarPermissaoVigente.current || recursarEmCurso.current || !recursarConfirmacao ||
      recursarConfirmacao.token !== tokenRecursarVigente.current || recursarConfirmacao.token !== tokenRecursar ||
      !mesmaSelecao(recursarConfirmacao.ids.map(String), selectedRecursaveisIds.map(String))) return;
    recursarEmCurso.current = true;
    setRecursarConfirmacao(null);
    recursarItensMutation.mutate({ token: tokenRecursar, input: {
      estabelecimentoId, convenioId: convenioIdNumero, competencias: competenciasSelecionadas,
      datasPagto: datasPagtoSelecionadas, ...(protocolo !== "" ? { protocolo } : {}),
      recebimentoIds: [...selectedRecursaveisIds],
      guia: agrupamento === "guia" ? expandedGuia || undefined : undefined,
      item: agrupamento === "item" ? expandedItem || undefined : undefined,
      codigoGlosa: agrupamento === "motivo" ? expandedMotivo || undefined : undefined,
    } });
  };
  const replicarHabilitado = acoesVigentesPermitidas.current && !mutacaoDetalhePendente && !editingJustificativa &&
    selectedUniqueIds.length > 0 && selectedUniqueIds.length <= MAX_REPLICAR_JUSTIFICATIVA_MARCADOS;
  const replicarPermissaoVigente = useRef(replicarHabilitado);
  replicarPermissaoVigente.current = replicarHabilitado;
  const replicarDialogVigente = !!replicarConfirmacao && replicarConfirmacao.tokenBase === tokenReplicarBase &&
    (!replicarConfirmacao.fonteId || replicarConfirmacao.justificativaEsperada === previaReplicacao.justificativaEsperada);
  const podeAlterarDialogReplicar = () => podeAgirNoDetalhe() && replicarHabilitado && replicarPermissaoVigente.current &&
    tokenReplicarVigente.current === tokenReplicar && replicarDialogVigente;
  const abrirConfirmacaoReplicar = () => {
    if (!podeAgirNoDetalhe() || !replicarHabilitado || !replicarPermissaoVigente.current || tokenReplicarVigente.current !== tokenReplicar) return;
    setRecursarConfirmacao(null);
    // Não escolhe o primeiro texto; a fonte precisa ser indicada pelo usuário.
    setReplicarConfirmacao({ tokenBase: tokenReplicarBase, fonteId: null, justificativaEsperada: null, sobrescreverExistentes: false });
  };
  const escolherFonteReplicar = (idTexto: string) => {
    if (!podeAlterarDialogReplicar()) return;
    const fonte = fontesReplicacao.find(row => String(row.id) === idTexto);
    if (!fonte || typeof fonte.justificativa !== "string") return;
    setReplicarConfirmacao({ ...replicarConfirmacao!, fonteId: fonte.id, justificativaEsperada: fonte.justificativa });
  };
  const confirmarReplicarJustificativa = () => {
    if (!podeAlterarDialogReplicar() || !previaReplicacao.fonte || !previaReplicacao.justificativaEsperada ||
      previaReplicacao.destinosIds.length === 0 || selectedUniqueIds.length > MAX_REPLICAR_JUSTIFICATIVA_MARCADOS) return;
    replicarEmCurso.current = true;
    // Mantém a identidade do diálogo enquanto pending, sem auto-invalidar callbacks.
    replicarItensMutation.mutate({ token: tokenReplicar, input: {
      estabelecimentoId, convenioId: convenioIdNumero, competencias: competenciasSelecionadas,
      datasPagto: datasPagtoSelecionadas, decisao, ...(protocolo !== "" ? { protocolo } : {}),
      fonteRecebimentoId: previaReplicacao.fonte.id, justificativaEsperada: previaReplicacao.justificativaEsperada,
      recebimentoIds: [...selectedUniqueIds], sobrescreverExistentes: replicarConfirmacao!.sobrescreverExistentes,
      guia: agrupamento === "guia" ? expandedGuia || undefined : undefined,
      item: agrupamento === "item" ? expandedItem || undefined : undefined,
      codigoGlosa: agrupamento === "motivo" ? expandedMotivo || undefined : undefined,
    } });
  };

  // Não remover automaticamente um motivo durante refetch: isso ampliaria a
  // seleção para "Todos". Apenas a troca explícita de item/filtro limpa o recorte.

  const [, navigate] = useLocation();

  const exportarPlanilhaMutation = trpc.faturamentoUnificado.exportarPlanilhaRecursoDemonstrativo.useMutation({
    onMutate: () => ({ scope: scopeKey, geracao: geracaoAcaoRender }),
    onSuccess: (res, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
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
    onError: (_err, _variables, origem) => {
      if (!origem || escopoVigente.current !== origem.scope || cicloAcao.current.geracao !== origem.geracao) return;
      toast.error("Não foi possível exportar o recorte atual. Nenhuma planilha foi gerada.");
    },
  });

  const handleExportarPlanilha = () => {
    if (!podeOperar()) return;
    exportarPlanilhaMutation.mutate({
      estabelecimentoId,
      ...(protocolo !== "" ? { protocolo } : {}),
      competencias: competenciasSelecionadas,
      convenioId: convenioIdNumero,
      datasPagto: datasPagtoSelecionadas,
      busca: busca || undefined,
      decisao,
    });
  };

  return (
    <div className="space-y-4">
      <EsteiraRecursoGlosaNav etapaAtiva="triagem_demonstrativo" />
      <div className="flex flex-col items-start gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => navigate('/analise-glosa')} title="Voltar">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-xl font-bold sm:text-2xl">Recurso Glosa Demonstrativo</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={operacaoBloqueada || !user?.id}
            onClick={() => { if (podeOperar() && user?.id) setImportacaoAberta(tokenImportacao); }}>
            Importar decisões (Excel)
          </Button>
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
        <ImportarDecisoesGlosaDialog
          key={tokenImportacao}
          open={importacaoAberta === tokenImportacao && !operacaoBloqueada && !incorporacaoPendente}
          onOpenChange={open => { if (renderVigente()) setImportacaoAberta(open ? tokenImportacao : null); }}
          estabelecimentoId={estabelecimentoId || undefined}
          convenios={convenios?.map((c: any) => ({ id: Number(c.convenioId), nome: c.convenio || `Convênio ${c.convenioId}` }))}
          convenioInicial={convenioId}
          onImportado={(confirmacao) => {
            if (!podeOperar() || cicloImportacao.current.assinatura !== assinaturaImportacao ||
                cicloImportacao.current.geracao !== geracaoImportacaoRender ||
                confirmacao.estabelecimentoId !== estabelecimentoId || confirmacao.aplicados <= 0) return;
            limparEstadoDetalhe();
            setImportacaoAberta(null);
            setPage(1);
            void utils.glosa.invalidate();
            void utils.faturamentoUnificado.invalidate();
            void utils.recursos.invalidate();
            void utils.contratosConvenios.invalidate();
          }}
        />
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

      <div className="text-xs text-muted-foreground">
        <p>Itens marcados como aceitos (manual, automático ou pela decisão da análise) representam <strong>não recorrer</strong>: têm o valor somado em <strong>Aceite</strong> e <strong>Vlr Aceita</strong>, mas isso não significa dinheiro pago. Você pode marcar itens específicos para Aceite Automático ou clicar em <strong>Recursar marcados</strong> para marcar pendentes como <strong>A recursar</strong> e desfazer aceite dos elegíveis. <strong>Replicar justificativa</strong> copia somente um texto já salvo para os outros marcados da mesma operadora; não muda a classificação. São ações separadas, não estornam pagamentos, não usam IA e não criam nem enviam recurso no portal. <strong>Glosa acatada</strong> significa pagamento ao hospital informado pelo servidor, inclusive recuperação na orientação legada reconhecida, separado da decisão da análise. O item pago é marcado como <strong>Recurso acatado</strong>; sua origem não comprova conciliação bancária.</p>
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
                <SelectItem value="legado">Todos — modo operacional</SelectItem>
                <SelectItem value="recursar">A recursar (Sim)</SelectItem>
                <SelectItem value="aceitar">Não recorrer (Não)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="mb-3 max-w-sm space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Decisão — apresentação operacional</label>
            <Select value={decisao} disabled={modoConferencia || entradaBloqueada}
              onValueChange={value => { if (["todos", "recursar", "aceita", "pendente"].includes(value)) trocarDecisaoApresentacao(value as DecisaoDemonstrativo); }}>
              <SelectTrigger aria-label="Decisão operacional"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todas</SelectItem>
                <SelectItem value="recursar">A Recursar</SelectItem>
                <SelectItem value="aceita">Não recorrer (aceite)</SelectItem>
                <SelectItem value="pendente">Pendentes</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Filtra a tabela; KPIs conservam o escopo. A recursar é potencial, não recurso criado ou enviado.</p>
          </div>
          {entrada.aviso && <p role="alert" className="mb-3 text-sm text-amber-700">{entrada.aviso}</p>}
          {entradaBloqueada && <p role="status" className="mb-3 text-sm text-amber-700">Leitura do recorte, edição, ações e exportação bloqueadas até validar o acesso no hospital corrente. O carregamento do hospital não libera o modo legado.</p>}
          {modoConferencia && <div role="status" className="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm space-y-2">
            <div className="space-y-1">
              <p><strong>Conferência somente leitura — decisão registrada.</strong> O recorte atual usa a classificação {filtroDecisao}, inclusive decisões manuais; não identifica o lote exato de uma planilha.</p>
              <p>Hospital, convênio, competências, datas, protocolo exato e busca delimitam esta tela. A análise usa outro recorte; as contagens podem diferir. Esta apresentação não altera aceite operacional, valores ou andamento no banco. <strong>Exportação desabilitada neste modo:</strong> o exportador existente não aplica o filtro de decisão. Para editar justificativas, aceitar itens, colocar em aceite automático, voltar itens para recurso ou exportar, habilite o modo operacional.</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs bg-white"
              onClick={() => {
                if (!renderVigente()) return;
                resetarPorFiltro();
                setFiltroDecisao("legado");
              }}
            >
              Voltar ao modo operacional (habilitar edição)
            </Button>
          </div>}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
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
              <label htmlFor="protocolo-demonstrativo" className="text-xs font-medium text-muted-foreground">Protocolo do demonstrativo</label>
              <Input id="protocolo-demonstrativo" aria-label="Protocolo do demonstrativo" type="text"
                maxLength={MAX_PROTOCOLO_DEMONSTRATIVO} value={protocolo} placeholder="Protocolo exato (opcional)"
                onChange={e => { if (!renderVigente()) return; resetarPorFiltro(); setProtocolo(e.target.value); }} />
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-muted-foreground">Exato; mantém zeros e espaços. Não é protocolo Orizon.</span>
                {protocolo !== "" && <Button size="sm" variant="ghost" className="h-6 px-1 text-xs" aria-label="Limpar filtro Protocolo"
                  onClick={() => { if (!renderVigente()) return; resetarPorFiltro(); setProtocolo(""); }}>Limpar</Button>}
              </div>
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
      {!listaVisivel?.resumo && renderGlosaAcatadaCabecalho()}
      {listaVisivel?.resumo && (() => {
        const resumo = listaVisivel.resumo;
        const glosaInicial = resumo.totalValorGlosa;
        const recurso = resumo.totalValorRecurso || 0;
        const refaturamento = 0; // Placeholder - será preenchido quando implementado
        const aceite = resumo.totalValorAceite || 0;
        const naoTrabalhado = resumo.totalValorNaoTrabalhado || 0;
        // Saldo de classificação, não de caixa: pagamento pode sobrepor recurso/aceite.
        const saldoAberto = glosaInicial - recurso - refaturamento - aceite;
        return (
          <div className="space-y-3">
            {/* KPIs no estilo do modelo - linha única com todos os indicadores */}
            <div className="rounded-lg border bg-card p-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4">
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Glosa Inicial</p>
                  <p className="text-sm font-bold text-red-600">{formatCurrency(glosaInicial)}</p>
                </div>
                <button type="button" aria-label="Filtrar Recurso" aria-pressed={decisao === "recursar"} disabled={modoConferencia || entradaBloqueada} onClick={() => trocarDecisaoApresentacao(decisao === "recursar" ? "todos" : "recursar")} className="text-center rounded-md hover:bg-muted/60">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Recurso</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(recurso)}</p>
                </button>
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Refaturamento</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(refaturamento)}</p>
                </div>
                <button type="button" aria-label="Filtrar Aceite" aria-pressed={decisao === "aceita"} disabled={modoConferencia || entradaBloqueada} onClick={() => trocarDecisaoApresentacao(decisao === "aceita" ? "todos" : "aceita")} className="text-center rounded-md hover:bg-muted/60">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Aceite</p>
                  <p className="text-sm font-bold text-green-600">{formatCurrency(aceite)}</p>
                </button>
                <button type="button" aria-label="Filtrar Não trabalhado" aria-pressed={decisao === "pendente"} disabled={modoConferencia || entradaBloqueada} onClick={() => trocarDecisaoApresentacao(decisao === "pendente" ? "todos" : "pendente")} className="text-center rounded-md hover:bg-muted/60">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Não trabalhado</p>
                  <p className="text-sm font-bold text-red-600">{formatCurrency(naoTrabalhado)}</p>
                </button>
                {renderGlosaAcatadaCabecalho()}
                <div className="text-center">
                  <p className="text-xs font-bold text-muted-foreground mb-1">Saldo aberto</p>
                  <p className="text-sm font-bold text-green-600" data-saldo-classificacao>{formatCurrency(Math.max(saldoAberto, 0))}</p>
                </div>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Saldo aberto é saldo de classificação da análise, não saldo de caixa. Composição: glosa inicial − recurso − refaturamento − aceite. O pagamento da glosa acatada pode se sobrepor a recurso/aceite e não é subtraído novamente.</p>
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

      <div className="space-y-1 text-xs text-muted-foreground" data-cobertura-glosa-acatada>
        <p>{GLOSA_ACATADA_COBERTURA}</p>
        <p>O cabeçalho acompanha o recorte vigente de hospital, convênio, competências, datas, protocolo exato e busca; a decisão operacional filtra a tabela, não os KPIs. O motivo interno restringe somente o detalhe.</p>
        {glosaAcatadaResumo.disponivel && <p>{glosaAcatadaResumo.pagos} item(ns) com pagamento informado · {glosaAcatadaResumo.semComprovacao} sem comprovação · {glosaAcatadaResumo.ambiguos} com vínculo ambíguo · {glosaAcatadaResumo.invalidos} inválido(s){glosaAcatadaResumo.conflitos !== undefined && <> · {glosaAcatadaResumo.conflitos} com fontes conflitantes — fora do total</>}.</p>}
      </div>

      {listaComErro && <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>Não foi possível carregar o recorte atual. Os pagamentos anteriores não são exibidos.</p>
        <Button variant="outline" size="sm" disabled={listaAtualizando || incorporacaoPendente || entradaBloqueada || !estabelecimentoId}
          onClick={() => { if (renderVigente() && !incorporacaoPendente && !entradaBloqueada && estabelecimentoId) void refetch(); }}>
          Tentar carregar novamente
        </Button>
      </div>}
      {(isLoading || listaAtualizando || listaPlaceholder) && <p role="status" className="text-sm text-muted-foreground">Atualizando o recorte; glosa acatada indisponível até confirmar os dados atuais.</p>}

      {/* Tabs de agrupamento */}
      <Tabs value={agrupamento} onValueChange={(v) => { if (!renderVigente()) return; setAgrupamento(v as any); resetarPorFiltro(); }}>
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="guia" className="gap-1"><Users className="h-4 w-4" /> Por Guia/Paciente</TabsTrigger>
          <TabsTrigger value="item" className="gap-1"><ListTree className="h-4 w-4" /> Por Item</TabsTrigger>
          <TabsTrigger value="motivo" className="gap-1"><Tag className="h-4 w-4" /> Por Motivo de Glosa</TabsTrigger>
        </TabsList>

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
                      <th className="p-2 text-right" title="Pagamento da glosa informado pelo servidor, separado do valor pago original">Glosa acatada</th>
                      <th className="p-2 text-left">Status da decisão</th>
                      <th className="p-2 text-left">Andamento operacional</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={16} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={16} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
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
                          {renderGlosaAcatadaGrupo(item)}
                          <td className="p-2" data-status-decisao="guia">{renderStatusDecisao(statusDecisaoAgrupada(item))}</td>
                          <td className="p-2">
                            <Badge variant={item.statusRecurso === 'Finalizado' ? 'default' : item.statusRecurso === 'Iniciado' ? 'secondary' : 'outline'} className="text-xs">
                              {item.statusRecurso || 'Pendente'}
                            </Badge>
                          </td>
                        </tr>
                        {expandedGuia === item.guia && (
                          <tr key={`${item.guia}-detail`}>
                            <td colSpan={16} className="p-0">
                              <div className="bg-muted/20 p-4 border-b">
                                <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between mb-3">
                                  <span className="text-sm font-medium">Itens glosados da guia {item.guia} ({detalheGuiaAtual.length} itens)</span>
                                  {renderAcoesDetalhe(detalheGuiaAtual, acoesGuiaBloqueadas)}
                                </div>
                                {renderDetalheTable(detalheGuiaAtual, 'guia', detalheGuiaCarregando || detalheGuiaAtualizando, detalheGuiaComErro, acoesGuiaBloqueadas)}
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
                      <th className="p-2 text-right" title="Pagamento da glosa informado pelo servidor, separado do valor pago original">Glosa acatada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={11} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={11} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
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
                          {renderGlosaAcatadaGrupo(item)}
                        </tr>
                        {expandedItem === item.codigo && (
                          <tr key={`${item.codigo}-detail`}>
                            <td colSpan={11} className="p-0">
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
                                  {renderAcoesDetalhe(detalheItemFiltrado, acoesItemBloqueadas, { item: item.codigo })}
                                </div>
                                {renderDetalheTable(detalheItemFiltrado, 'item', detalheItemCarregando || detalheItemAtualizando, detalheItemComErro, acoesItemBloqueadas)}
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
              <th className="p-2 text-left">Tipo de Glosa</th>
                      <th className="p-2 text-left">Justificativa</th>
                      <th className="p-2 text-left">Convênio</th>
                      <th className="p-2 text-right">Itens Glosados</th>
                      <th className="p-2 text-right">Valor Faturado</th>
                      <th className="p-2 text-right">Valor Pago</th>
                      <th className="p-2 text-right">Valor Glosa</th>
                      <th className="p-2 text-right" title="Pagamento da glosa informado pelo servidor, separado do valor pago original">Glosa acatada</th>
                    </tr>
                  </thead>
                  <tbody>
                    {isLoading ? (
                      <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">Carregando...</td></tr>
                    ) : items.length === 0 ? (
                      <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">Nenhum item encontrado</td></tr>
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
                            {renderGlosaAcatadaGrupo(item)}
                          </tr>
                          {expandedMotivo === motivoKey && (
                            <tr key={`${motivoKey}-detail`}>
                              <td colSpan={10} className="p-0">
                                <div className="bg-muted/20 p-4 border-b">
                                  <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between mb-3">
                                    <span className="text-sm font-medium">Itens com motivo {item.codigoGlosa === 'SEM_CODIGO' ? 'Sem código' : item.codigoGlosa} ({detalheMotivoAtual.length} ocorrências)</span>
                                    {renderAcoesDetalhe(detalheMotivoAtual, acoesMotivoBloqueadas, { codigoGlosa: motivoKey })}
                                  </div>
                                  {renderDetalheTable(detalheMotivoAtual, 'motivo', detalheMotivoCarregando || detalheMotivoAtualizando, detalheMotivoComErro, acoesMotivoBloqueadas)}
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

      {replicarItensMutation.isPending && <p role="status" className="text-sm text-muted-foreground">Replicando justificativa; aguarde a confirmação do servidor. Nenhuma repetição automática será feita.</p>}
      {recursarItensMutation.isPending && <p role="status" className="text-sm text-muted-foreground">Marcando elegíveis como A recursar; aguarde a confirmação do servidor.</p>}

      <Dialog open={!!recursarConfirmacao && recursarConfirmacao.token === tokenRecursar && recursarHabilitado}
        onOpenChange={open => { if (!open) setRecursarConfirmacao(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Recursar itens marcados?</DialogTitle>
            <DialogDescription>Marcar pendentes como A recursar e desfazer aceite em {recursarConfirmacao?.ids.length ?? 0} item(ns) elegível(is).</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p>Marca pendentes como <strong>A recursar</strong> e desfaz o aceite da equipe (Glosa aceita / Não recorrer) nos aceitos elegíveis, restaurando o valor a recursar. <strong>Não é estorno de pagamento.</strong></p>
            <p>Recebimentos e orientações de pagamento são preservados. Não usa IA, não cria recurso nem envia ao portal e não altera regras de aceite automático para futuras importações.</p>
            <p>Somente itens reais do demonstrativo, sem pagamento, conflito ou recurso vinculado. O servidor revalida o recorte antes de aplicar.</p>
            {selectedVisibleRows.length > selectedRecursaveisIds.length && <p className="text-amber-700">{selectedVisibleRows.length - selectedRecursaveisIds.length} item(ns) marcado(s) excluído(s) por inelegibilidade.</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecursarConfirmacao(null)}>Cancelar</Button>
            <Button onClick={confirmarRecursar} disabled={!recursarHabilitado}>Confirmar recursar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={replicarDialogVigente && replicarHabilitado}
        onOpenChange={open => { if (!open && podeAlterarDialogReplicar()) setReplicarConfirmacao(null); }}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Replicar justificativa nos itens marcados</DialogTitle>
            <DialogDescription>Escolha explicitamente uma justificativa já salva de um item visível. A cópia modifica somente a justificativa, não marca A recursar.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <label className="block space-y-1">
              <span className="font-medium">Fonte da justificativa salva (obrigatória)</span>
              <Select value={replicarConfirmacao?.fonteId ? String(replicarConfirmacao.fonteId) : ""} onValueChange={escolherFonteReplicar}>
                <SelectTrigger aria-label="Fonte da justificativa salva"><SelectValue placeholder="Escolha um item fonte" /></SelectTrigger>
                <SelectContent>
                  {fontesReplicacao.map(row => <SelectItem key={row.id} value={String(row.id)}>
                    Recebimento {row.id} · Operadora {String(row.convenioId)}
                  </SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            {fontesReplicacao.length === 0 && <p role="status" className="text-amber-700">Nenhum item visível possui justificativa salva e elegível. Orientação da análise e rascunhos não podem ser usados como fonte.</p>}
            {previaReplicacao.fonte && <>
              <p>Fonte: recebimento <strong>{previaReplicacao.fonte.id}</strong> (preservado). Destinos somente deste hospital e da mesma operadora <strong>{String(previaReplicacao.fonte.convenioId)}</strong>, na fonte demonstrativo.</p>
              <div className="max-h-48 overflow-y-auto rounded border bg-muted/30 p-3 whitespace-pre-wrap break-words" aria-label="Prévia da justificativa salva">{previaReplicacao.justificativaEsperada}</div>
              <p role="status">{selectedUniqueIds.length} marcado(s) · {previaReplicacao.destinosIds.length} destino(s) elegível(is) · {previaReplicacao.mantidosExistentes} justificativa(s) existente(s) mantida(s) · {previaReplicacao.excluidos} excluído(s), incluindo a fonte se marcada.</p>
              <p className="max-h-20 overflow-y-auto break-words text-xs">IDs dos destinos previstos: {previaReplicacao.destinosIds.join(", ") || "Nenhum"}.</p>
            </>}
            <label className="flex items-start gap-2">
              <Checkbox aria-label="Sobrescrever justificativas existentes" checked={replicarConfirmacao?.sobrescreverExistentes ?? false}
                onCheckedChange={valor => {
                  if (!podeAlterarDialogReplicar()) return;
                  setReplicarConfirmacao({ ...replicarConfirmacao!, sobrescreverExistentes: valor === true });
                }} />
              <span>Sobrescrever justificativas existentes nos destinos elegíveis (opcional; desmarcado por padrão).</span>
            </label>
            <p className="text-xs text-muted-foreground">Pagos, conflitos, vínculos, aceitos e dados desconhecidos são excluídos. O servidor confere novamente fonte, texto salvo exato, seleção e recorte. Classificação, valores, pagamento e status são preservados. Não usa IA, não cria nem envia recurso ao portal.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { if (podeAlterarDialogReplicar()) setReplicarConfirmacao(null); }}>Cancelar</Button>
            <Button onClick={confirmarReplicarJustificativa} disabled={!replicarHabilitado || !previaReplicacao.fonte || previaReplicacao.destinosIds.length === 0}>
              Confirmar replicar justificativa ({previaReplicacao.destinosIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={aceiteAutoModalOpen && isScopeAtual && !operacaoBloqueada && !detalheAtivoInformativo} onOpenChange={(open) => { if (open && !podeAgirNoDetalhe()) return; if (!colocarEmAceiteAutomaticoMutation.isPending) setAceiteAutoModalOpen(open); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-purple-600" />
              Colocar em Glosa Aceita Automática
            </DialogTitle>
            <DialogDescription>
              Os {selectedUniqueIds.length} item(ns) marcado(s) serão aceitos automaticamente e os respectivos códigos de glosa serão cadastrados na regra de Aceite Automático para futuras importações.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-sm">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Códigos de glosa identificados nos itens selecionados</label>
              {previewAceiteAutomatico.grupos.length === 0 ? (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2">
                  Os itens selecionados não possuem código de glosa informado; eles serão marcados apenas como aceitos manualmente (sem regra automática por código).
                </p>
              ) : (
                <div className="max-h-36 overflow-y-auto border rounded-md divide-y">
                  {previewAceiteAutomatico.grupos.map((g) => (
                    <div key={`${g.codigoGlosa}:${g.convenioId ?? 'TODOS'}`} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-mono font-semibold">{g.codigoGlosa}</span>
                        {g.motivoGlosa && <span className="text-muted-foreground ml-1.5 truncate">- {g.motivoGlosa}</span>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant="outline" className="text-[10px]">
                          {g.convenioNome || (g.convenioId ? `Conv. ${g.convenioId}` : "Todos os convênios")}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">{g.quantidade} item(ns)</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {previewAceiteAutomatico.itensSemCodigo > 0 && previewAceiteAutomatico.grupos.length > 0 && (
                <p className="text-[11px] text-amber-700">
                  {previewAceiteAutomatico.itensSemCodigo} item(ns) sem código de glosa serão aceitos manualmente sem criar regra automática.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Abrangência da regra automática</label>
              <Select value={aceiteAutoEscopoConvenio} onValueChange={(v) => setAceiteAutoEscopoConvenio(v as "por_convenio" | "todos_convenios")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="por_convenio">Somente para o convênio de cada item</SelectItem>
                  <SelectItem value="todos_convenios">Para todos os convênios deste hospital</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Motivo do aceite automático (opcional)</label>
              <Textarea
                rows={2}
                placeholder="Ex: Glosa procedente conforme regra do convênio..."
                value={aceiteAutoMotivo}
                onChange={(e) => setAceiteAutoMotivo(e.target.value)}
              />
            </div>

            <label className="flex items-start gap-2 text-xs cursor-pointer select-none">
              <Checkbox
                checked={aceiteAutoAplicarDemais}
                onCheckedChange={(v) => setAceiteAutoAplicarDemais(Boolean(v))}
                className="mt-0.5"
              />
              <span>Aplicar também aos demais itens pendentes com este(s) código(s) neste hospital</span>
            </label>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAceiteAutoModalOpen(false)} disabled={colocarEmAceiteAutomaticoMutation.isPending}>
              Cancelar
            </Button>
            <Button
              onClick={confirmarAceiteAutomatico}
              disabled={colocarEmAceiteAutomaticoMutation.isPending || selectedUniqueIds.length === 0}
              className="bg-purple-600 hover:bg-purple-700 text-white"
            >
              {colocarEmAceiteAutomaticoMutation.isPending ? (
                <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Aplicando...</>
              ) : (
                <><Zap className="h-3.5 w-3.5 mr-1.5" /> Confirmar Aceite Automático</>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );

  function renderGlosaAcatadaCabecalho() {
    return <div className="rounded-md border border-green-200 bg-green-50 p-2 text-center dark:border-green-800 dark:bg-green-950/30" data-glosa-acatada-kpi>
      <p className="mb-1 text-xs font-bold text-green-800 dark:text-green-300">Glosa acatada</p>
      <p className="text-[10px] text-green-700 dark:text-green-300">Pagamento ao hospital</p>
      <p className="text-sm font-bold text-green-700 dark:text-green-300" data-glosa-acatada-valor>{glosaAcatadaResumo.valor}</p>
    </div>;
  }

  function renderGlosaAcatadaGrupo(item: unknown) {
    const pagamento = grupoGlosaAcatadaExibicao(item);
    return <td className="p-2 text-right text-green-700" data-glosa-acatada-grupo>
      <span>{pagamento.valor}</span>
      {pagamento.disponivel && <span className="block text-[10px] text-muted-foreground">{pagamento.quantidade} item(ns) pago(s)</span>}
    </td>;
  }

  function renderStatusDecisao(status: StatusDecisaoExibicao) {
    return <div className="space-y-1">
      <Badge variant="outline" className={`text-xs ${status.tipo === 'recursar' ? 'border-blue-300 bg-blue-50 text-blue-800' : status.tipo === 'aceitar' ? 'border-orange-300 bg-orange-50 text-orange-800' : status.tipo === 'mistas-parciais' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'text-muted-foreground'}`}>
        {status.tipo === 'aceitar' ? 'Não recorrer (Não)' : status.rotulo}
      </Badge>
      {status.resumo && <p className="text-[10px] text-muted-foreground">{status.resumo}</p>}
    </div>;
  }

  function renderAcoesDetalhe(
    rows: any[],
    bloqueadas: boolean,
    _replicarAlvo?: { item?: string; codigoGlosa?: string },
  ) {
    const naoAceitos = rows.filter((d: any) => !isItemAceitoDemonstrativo(d));
    const idsNaoAceitos = idsRecebimentosVisiveis(naoAceitos);
    const mutacaoEmCurso = mutacaoDetalhePendente;

    if (selectedVisibleRows.length > 0) {
      return (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5">
          {selectedUniqueIds.length > MAX_RECURSAR_MARCADOS_DEMONSTRATIVO && <p role="status" className="w-full text-xs text-amber-700">Recursar marcados aceita até 500 itens. Reduza a seleção; nenhum item será omitido automaticamente.</p>}
          <span className="text-xs font-semibold text-blue-900">
            {selectedVisibleRows.length} item(ns) marcado(s)
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={mutacaoDetalhePendente}
            onClick={() => { if (podeAgirNoDetalhe() && !mutacaoDetalhePendente) setSelectedDetalheIds(new Set()); }}
          >
            Limpar
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs bg-white"
            onClick={() => handleAceitarTodas(selectedNaoAceitos.map((d: any) => ({ id: d.id, fonte: d.fonte || 'demo' })))}
            disabled={bloqueadas || selectedNaoAceitos.length === 0 || mutacaoEmCurso}
          >
            <Ban className="h-3 w-3 mr-1" /> Aceitar selecionados ({selectedNaoAceitos.length})
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-purple-300 bg-purple-50 text-purple-800 hover:bg-purple-100"
            onClick={abrirModalAceiteAutomatico}
            disabled={bloqueadas || selectedUniqueIds.length === 0 || mutacaoEmCurso}
          >
            <Zap className="h-3 w-3 mr-1" /> Aceite Automático ({selectedUniqueIds.length})
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-blue-300 bg-white text-blue-700 hover:bg-blue-50"
            onClick={abrirConfirmacaoRecursar}
            disabled={!recursarHabilitado}
          >
            <RotateCcw className="h-3 w-3 mr-1" /> Recursar marcados ({selectedRecursaveisIds.length})
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs bg-white"
            onClick={() => handleGerarIA(selectedUniqueIds)}
            disabled={bloqueadas || selectedUniqueIds.length === 0 || mutacaoEmCurso}
          >
            <Sparkles className="h-3 w-3 mr-1" /> Gerar IA ({selectedUniqueIds.length})
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs bg-white"
            onClick={abrirConfirmacaoReplicar} disabled={bloqueadas || !replicarHabilitado}>
            <Copy className="h-3 w-3 mr-1" /> Replicar justificativa ({selectedUniqueIds.length})
          </Button>
          {selectedUniqueIds.length !== selectedRecursaveisIds.length && <p role="status" className="w-full text-xs text-amber-700">
            {selectedUniqueIds.length} marcado(s), {selectedRecursaveisIds.length} elegível(is) para A recursar. Já A recursar, pagos, conflitos, vinculados, dados desconhecidos ou sem comprovação são excluídos.
          </p>}
          {selectedRecursaveisIds.length === 0 && <p role="status" className="w-full text-xs text-muted-foreground">Nenhum marcado pode mudar para A recursar neste recorte. Itens já A recursar não precisam desta ação; pendentes e aceitos exigem comprovação válida de ausência de pagamento e vínculo.</p>}
          {editingJustificativa && <p role="status" className="w-full text-xs text-amber-700">Salve ou feche a edição antes de replicar. Rascunhos não são justificativas salvas.</p>}
        </div>
      );
    }

    return (
      <div className="flex flex-wrap gap-2">
        {detalheAtivoInformativo && <p role="status" className="w-full text-xs text-amber-700">{avisoDetalheInformativo}</p>}
        <Button size="sm" variant="outline" onClick={() => handleGerarIA(idsNaoAceitos)} disabled={bloqueadas || idsNaoAceitos.length === 0 || mutacaoEmCurso}>
          <Sparkles className="h-3 w-3 mr-1" /> Gerar IA ({idsNaoAceitos.length} filtradas)
        </Button>
        <Button size="sm" variant="outline" onClick={() => handleAceitarTodas(naoAceitos.map((d: any) => ({ id: d.id, fonte: d.fonte || 'demo' })))} disabled={bloqueadas || naoAceitos.length === 0 || mutacaoEmCurso}>
          <Ban className="h-3 w-3 mr-1" /> Aceitar filtradas ({naoAceitos.length})
        </Button>
        <Button size="sm" variant="outline" className="border-blue-300 text-blue-700 hover:bg-blue-50" disabled>
          <RotateCcw className="h-3 w-3 mr-1" /> Recursar marcados (0)
        </Button>
        <p className="w-full text-xs text-muted-foreground">Marque itens pendentes ou aceitos para A recursar, ou marque destinos para replicar justificativa salva. Pagos, vinculados, conflitos ou sem cobertura válida são excluídos.</p>
      </div>
    );
  }

  // Faixa-resumo do comparativo contratual (calculado no servidor por item)
  function renderResumoContratual(data: any[], acoesBloqueadas: boolean) {
    if (!data.some((row: any) => row.classificacaoContrato)) return null;
    const alvo = selectedVisibleRows.length > 0 ? selectedVisibleRows : data;
    const r = resumirComparativoContratual(alvo);
    if (r.indisponiveis === r.total) {
      return <p role="status" className="mb-2 text-xs text-red-700">Comparativo contratual indisponível no momento. Tente novamente em instantes.</p>;
    }
    return (
      <div className="mb-3 flex flex-col gap-2 rounded-md border border-indigo-200 bg-indigo-50/60 p-2.5 text-xs dark:border-indigo-800 dark:bg-indigo-950/20 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1 font-semibold text-indigo-900 dark:text-indigo-200"><Scale className="h-3.5 w-3.5" /> Comparativo contratual</span>
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">{r.contestaveis} contestáve{r.contestaveis === 1 ? 'l' : 'is'} · {formatCurrency(r.valorRecuperavel)} sugerido (revisar)</span>
          {r.legitimas > 0 && <span className="text-slate-600 dark:text-slate-300">{r.legitimas} glosa(s) procede(m) pelo contrato</span>}
          {r.conformes > 0 && <span className="text-sky-700 dark:text-sky-300">{r.conformes} com preço OK (analisar motivo)</span>}
          {r.semPreco > 0 && <span className="text-amber-700 dark:text-amber-300">{r.semPreco} sem preço na tabela</span>}
          {r.semBase > 0 && <span className="text-muted-foreground">{r.semBase} sem base contratual</span>}
          {r.indisponiveis > 0 && <span className="text-red-700">{r.indisponiveis} indisponível(is)</span>}
        </div>
        <Button
          size="sm"
          className="h-7 shrink-0 bg-emerald-600 text-xs text-white hover:bg-emerald-700"
          title={r.contestaveisComJustificativa > 0 ? `${r.contestaveisComJustificativa} item(ns) com justificativa existente serão mantidos` : 'Aplica valor de recurso e justificativa contratual nos itens contestáveis'}
          disabled={acoesBloqueadas || r.contestaveis === 0 || aplicarContratoMutation.isPending}
          onClick={() => handleAplicarContrato(alvo)}
        >
          {aplicarContratoMutation.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Gavel className="mr-1 h-3 w-3" />}
          Aplicar fundamentação contratual ({r.contestaveis})
        </Button>
      </div>
    );
  }

  // Colunas "Contratado" e "Contrato" da tabela de detalhe
  function renderCelulasContrato(row: any, acoesBloqueadas: boolean) {
    const ui = row.classificacaoContrato ? CLASSIFICACAO_CONTRATO_UI[row.classificacaoContrato as ClassificacaoGlosaContrato] : undefined;
    const detalhePreco = row.valorContratadoUnitario != null
      ? `Unitário contratado ${formatCurrency(Number(row.valorContratadoUnitario))}${row.tabelaContratual ? ` · ${row.tabelaContratual}` : ''}${row.vigenciaTabelaContratual ? ` (vigente desde ${formatDate(row.vigenciaTabelaContratual)})` : ''}`
      : undefined;
    return (
      <>
        <td className="p-2 text-right" title={detalhePreco}>
          {row.valorContratadoTotal != null ? (
            formatCurrency(Number(row.valorContratadoTotal))
          ) : row.valorContratadoUnitario != null ? (
            <span className="text-muted-foreground">{formatCurrency(Number(row.valorContratadoUnitario))}/un</span>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
        </td>
        <td className="p-2">
          {ui ? (
            <div className="flex flex-col items-start gap-0.5">
              <Badge variant="outline" className={`text-[10px] ${ui.className}`} title={ui.descricao}>{ui.label}</Badge>
              {row.tabelaContratual && (
                <span className="text-[10px] text-muted-foreground max-w-[140px] truncate" title={row.tabelaContratual}>
                  {row.tabelaContratual}
                </span>
              )}
              {contestavelPorContrato(row) && (
                <button
                  type="button"
                  className="text-[10px] font-medium text-emerald-700 hover:underline disabled:opacity-50"
                  disabled={acoesBloqueadas || operacaoBloqueada || aplicarContratoMutation.isPending}
                  title="Aplicar valor de recurso e fundamentação contratual neste item"
                  onClick={(e) => { e.stopPropagation(); handleAplicarContratoItem(row); }}
                >
                  Fundamentar {formatCurrency(Number(row.valorRecursoSugeridoContrato))}
                </button>
              )}
            </div>
          ) : (
            <span className="text-muted-foreground">-</span>
          )}
        </td>
      </>
    );
  }

  // Função auxiliar para renderizar tabela de detalhe
  function renderDetalheTable(data: any[], tipo: 'guia' | 'item' | 'motivo', carregando = false, comErro = false, acoesBloqueadas = false) {
    if (carregando) return <p className="text-sm text-muted-foreground">Carregando detalhes...</p>;
    if (comErro) return <p role="alert" className="text-sm text-destructive">Não foi possível carregar os detalhes deste item.</p>;
    if (!data || data.length === 0) return <p className="text-sm text-muted-foreground">Nenhum item encontrado</p>;
    const dataExibida = filtroTipoGlosa === "todas" ? data : data.filter((row: any) => row.naturezaGlosa === filtroTipoGlosa);
    const idsVisiveis = idsRecebimentosVisiveis(dataExibida);
    const totalMarcados = detalheAtivoInformativo ? 0 : idsVisiveis.filter((id) => selectedDetalheIds.has(id)).length;
    const todosMarcados = idsVisiveis.length > 0 && totalMarcados === idsVisiveis.length;
    const algunsMarcados = totalMarcados > 0 && !todosMarcados;
    const checkboxDesabilitado = operacaoBloqueada || acoesBloqueadas || mutacaoDetalhePendente;

    return (
      <div className="overflow-x-auto">
        {excedeLimiteAcoes(data) && <p role="status" className="mb-2 text-xs text-amber-700">As ações em lote aceitam até {MAX_RECEBIMENTO_IDS_DEMONSTRATIVO} registros. Reduza o período ou selecione um motivo para continuar; nenhuma linha será omitida automaticamente.</p>}
        <BarraSeparacaoTipoGlosa
          itens={data}
          filtroAtivo={filtroTipoGlosa}
          onChangeFiltro={setFiltroTipoGlosa}
        />
        {renderResumoContratual(dataExibida, acoesBloqueadas || operacaoBloqueada)}
        <table className="w-full text-xs" aria-label={tipo === 'item' ? 'Guias do item' : undefined}>
          <thead className="bg-background border-b">
            <tr>
              <th className="p-2 text-center w-9">
                <Checkbox
                  aria-label="Selecionar todos os itens visíveis"
                  checked={todosMarcados ? true : algunsMarcados ? "indeterminate" : false}
                  disabled={checkboxDesabilitado || idsVisiveis.length === 0}
                  onCheckedChange={() => toggleSelecionarTodosDetalhe(dataExibida)}
                />
              </th>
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
              <th className="p-2 text-right" title="Pagamento ao hospital informado pelo servidor; origem indicada no item">Glosa acatada<span className="block text-[10px] font-normal">Pagamento ao hospital</span></th>
              <th className="p-2 text-right" title="Valor total da tabela vigente na data histórica de execução">Contratado</th>
              <th className="p-2 text-left">Contrato</th>
              <th className="p-2 text-left">Cód. Glosa</th>
              <th className="p-2 text-left">Motivo</th>
              <th className="p-2 text-right">Vlr Recurso</th>
              <th className="p-2 text-center">Aceite / decisão<span className="block text-[10px] font-normal">{modoConferencia ? "Somente leitura — Decisão não muda a flag operacional" : "Aceitar ou voltar p/ recurso"}</span></th>
              <th className="p-2 text-left">Status da decisão / orientação da análise</th>
              <th className="p-2 text-left">Justificativa do recurso</th>
            </tr>
          </thead>
          <tbody>
            {dataExibida.map((row: any, index: number) => {
              const exibicao = aceiteValorRecursoExibicao(row);
              const pagamento = detalheGlosaAcatadaExibicao(row);
              const selecionado = !detalheAtivoInformativo && selectedDetalheIds.has(row.id);
              const isAceiteAuto = Boolean(row.glosaAceitaPor && (row.glosaAceitaPor.includes('Aceite Auto') || row.glosaAceitaPor.includes('(Auto:')));
              return (
              <tr key={`${row.id}:${index}`} className={`border-b hover:bg-muted/20 ${selecionado ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}`} data-detalhe-id={row.id}>
                <td className="p-2 text-center" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    aria-label={`Selecionar item ${row.codigo || row.id}`}
                    checked={selecionado}
                    disabled={checkboxDesabilitado || row.fonte !== "demo" || !Number.isSafeInteger(row.id) || row.id <= 0 || !!row.somenteLeitura}
                    onCheckedChange={() => toggleSelecionarItem(row.id)}
                  />
                </td>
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
                <td className="p-2 text-right" data-glosa-acatada-detalhe>
                  <span className={pagamento.paga ? 'font-semibold text-green-700' : 'text-muted-foreground'}>{pagamento.valor}</span>
                  {pagamento.paga && <Badge variant="outline" className="mt-1 border-green-300 bg-green-50 text-green-800" data-glosa-acatada-badge>Recurso acatado</Badge>}
                  <p className="mt-1 text-[10px] text-muted-foreground">{pagamento.observacao}</p>
                  {pagamento.origem && <p className="mt-1 text-[10px] text-muted-foreground" data-glosa-acatada-origem>{pagamento.origem}</p>}
                  {pagamento.dataTextual && <p className="mt-1 text-[10px] text-muted-foreground" data-glosa-acatada-data>Data informada na orientação: {pagamento.dataTextual}</p>}
                </td>
                {renderCelulasContrato(row, acoesBloqueadas)}
                <td className="p-2 font-mono" title={resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.textoFormatado || ""}>{row.codigoGlosa || '-'}</td>
                <td className="p-2 max-w-[180px] truncate" title={resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.descricao || row.motivoGlosa || ""}>{resolverGlosaDicionario(row.codigoGlosa, row.motivoGlosa, motivosGlosaDb as any[])?.descricao || row.motivoGlosa}</td>
                <td className="p-2"><CelulaTipoGlosaBadge row={row} /></td>
                <td className="p-2 text-right" data-valor-recurso-exibicao>
                  {exibicao.aceita ? (
                    <span className="text-muted-foreground">{formatCurrency(exibicao.valorRecurso)}</span>
                  ) : !acoesVigentesPermitidas.current ? (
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
                  {exibicao.aceita ? (
                    <div className="flex flex-col items-center gap-1">
                      <Badge variant="destructive" className="text-xs">
                        <Ban className="h-3 w-3 mr-1" /> Não recorrer
                      </Badge>
                      {!exibicao.aceiteDecisao && exibicao.aceiteOperacional && row.glosaAceitaPor ? (
                        <div className="text-[10px] text-muted-foreground flex items-center justify-center gap-1 max-w-[160px]" title={row.glosaAceitaPor}>
                          {isAceiteAuto && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-700 text-[9px] font-semibold border border-purple-200 shrink-0">
                              <Zap className="h-2.5 w-2.5" />
                              Auto
                            </span>
                          )}
                          <span className="truncate">{row.glosaAceitaPor}</span>
                        </div>
                      ) : exibicao.origem ? (
                        <p className="text-[10px] text-muted-foreground">{exibicao.origem}</p>
                      ) : null}
                      {acoesVigentesPermitidas.current && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-[11px] border-blue-300 text-blue-700 hover:bg-blue-50"
                          disabled={marcarGlosaAceitaMutation.isPending || recursarItensMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!podeAgirNoDetalhe()) return;
                            marcarGlosaAceitaMutation.mutate({
                              recebimentoId: row.id,
                              aceita: false,
                              fonte: row.fonte,
                              estabelecimentoId,
                              guia: expandedGuia || row.guia,
                            });
                          }}
                        >
                          <RotateCcw className="h-3 w-3 mr-1" /> Voltar p/ recurso
                        </Button>
                      )}
                    </div>
                  ) : !acoesVigentesPermitidas.current ? (
                    <span>Não marcado</span>
                  ) : (
                    <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={(e) => { e.stopPropagation(); if (!podeAgirNoDetalhe()) return; marcarGlosaAceitaMutation.mutate({ recebimentoId: row.id, aceita: true, fonte: row.fonte, estabelecimentoId, guia: expandedGuia || row.guia }); }}>
                      <Check className="h-3 w-3 mr-1" /> Aceitar
                    </Button>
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
                    {modoConferencia && ((row.classificacaoGlosa === 'recursar' && exibicao.aceiteOperacional) || (row.classificacaoGlosa === 'aceitar' && (row.justificativa || row.recursoId))) &&
                      <p className="text-amber-700">Decisão e dados operacionais existentes podem divergir; nenhuma defesa, aceite ou recurso foi alterado por esta conferência.</p>}
                  </>}
                </td>
                <td className="p-2">
                  {!acoesVigentesPermitidas.current ? (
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

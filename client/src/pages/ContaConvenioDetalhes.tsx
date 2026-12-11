import { useAuth } from "@/_core/hooks/useAuth";
import DashboardLayout from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { trpc } from "@/lib/trpc";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { ConvenioHubModal } from "@/components/convenio-hub/ConvenioHubModal";
import {
  ArrowLeft,
  Download, 
  RefreshCw, 
  Calendar, 
  FileSpreadsheet,
  CreditCard,
  Hash,
  User,
  DollarSign,
  FileText,
  Receipt,
  Package,
  Pill,
  Syringe,
  Bed,
  Stethoscope,
  Activity,
  Shield,
  Key,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  BarChart3,
  Loader2,
  Eye,
  ArrowUpDown,
  ShieldAlert,
  Info,
  XCircle,
  ThumbsUp,
  ThumbsDown,
  Pencil,
  MessageSquare,
  UserCheck,
  History,
  ClipboardCheck,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  FileWarning,
  Wrench,
  Brain,
  Lightbulb,
  Undo2,
  CheckSquare,
  Square,
  Printer,
  ClipboardList,
  FileCheck,
  FileSearch,
  Filter,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import React, { useMemo, useState, useCallback } from "react";
import { useLocation, useSearch } from "wouter";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import {
  formatDateBR,
  formatDateTimeBR,
  toInputDateValue,
} from "@/lib/dateUtils";
import ContaConvenioWarleineDetalhes from "./ContaConvenioWarleineDetalhes";
import {
  ContaContextoMedico,
  type ContaContextoMedicoScopeState,
} from "@/components/contas/ContaContextoMedico";
import { ProntuarioPdfAnexos } from "@/components/contas/ProntuarioPdfAnexos";
import { montarScopeContaContextoMedico } from "@/lib/contaContextoMedicoScope";
import { CobrancaContratualAviso } from "@/components/contas/CobrancaContratualAviso";

// Formatar valor em reais
const formatCurrency = (value: number | string | null | undefined) => {
  const num = typeof value === "string" ? parseFloat(value) : value;
  if (num === null || num === undefined || isNaN(num)) return "R$ 0,00";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(num);
};

// Formatar data

// Formatar data e hora

// Ícones por tipo de item
const getTipoIcon = (tipo: string) => {
  const tipoLower = (tipo || "").toLowerCase();
  if (tipoLower.includes("medicamento") || tipoLower.includes("med"))
    return Pill;
  if (tipoLower.includes("material") || tipoLower.includes("mat"))
    return Package;
  if (tipoLower.includes("diária") || tipoLower.includes("diaria")) return Bed;
  if (tipoLower.includes("taxa")) return Receipt;
  if (tipoLower.includes("procedimento") || tipoLower.includes("proc"))
    return Stethoscope;
  if (tipoLower.includes("exame")) return Activity;
  if (tipoLower.includes("sadt")) return Syringe;
  return FileText;
};

// Cores por tipo de item
const getTipoColor = (tipo: string) => {
  const tipoLower = (tipo || "").toLowerCase();
  if (tipoLower.includes("medicamento") || tipoLower.includes("med"))
    return "bg-green-100 text-green-800";
  if (tipoLower.includes("material") || tipoLower.includes("mat"))
    return "bg-blue-100 text-blue-800";
  if (tipoLower.includes("diária") || tipoLower.includes("diaria"))
    return "bg-purple-100 text-purple-800";
  if (tipoLower.includes("taxa")) return "bg-yellow-100 text-yellow-800";
  if (tipoLower.includes("procedimento") || tipoLower.includes("proc"))
    return "bg-red-100 text-red-800";
  if (tipoLower.includes("exame")) return "bg-cyan-100 text-cyan-800";
  if (tipoLower.includes("sadt")) return "bg-orange-100 text-orange-800";
  return "bg-gray-100 text-gray-800";
};

// Badge de status
const StatusBadge = ({ status }: { status: string }) => {
  switch (status) {
    case "conforme":
      return (
        <Badge className="bg-green-100 text-green-800 border-green-200">
          <CheckCircle2 className="h-3 w-3 mr-1" />
          Conforme
        </Badge>
      );
    case "divergente":
      return (
        <Badge className="bg-red-100 text-red-800 border-red-200">
          <AlertTriangle className="h-3 w-3 mr-1" />
          Divergente
        </Badge>
      );
    case "revisado":
      return (
        <Badge className="bg-blue-100 text-blue-800 border-blue-200">
          <Eye className="h-3 w-3 mr-1" />
          Revisado
        </Badge>
      );
    default:
      return (
        <Badge className="bg-yellow-100 text-yellow-800 border-yellow-200">
          <Clock className="h-3 w-3 mr-1" />
          Pendente
        </Badge>
      );
  }
};

// Badge de severidade
const SeveridadeBadge = ({ severidade }: { severidade: string }) => {
  switch (severidade) {
    case "critico":
      return (
        <Badge
          variant="destructive"
          className="text-sm px-3 py-1 font-bold shadow-sm"
        >
          <XCircle className="h-4 w-4 mr-1.5" />
          Crítico
        </Badge>
      );
    case "alerta":
      return (
        <Badge className="bg-orange-200 text-orange-900 border-orange-400 dark:bg-orange-900 dark:text-orange-100 dark:border-orange-600 text-sm px-3 py-1 font-bold shadow-sm">
          <AlertTriangle className="h-4 w-4 mr-1.5" />
          Alerta
        </Badge>
      );
    case "aviso":
      return (
        <Badge className="bg-yellow-200 text-yellow-900 border-yellow-400 dark:bg-yellow-900 dark:text-yellow-100 dark:border-yellow-600 text-sm px-3 py-1 font-bold shadow-sm">
          <AlertTriangle className="h-4 w-4 mr-1.5" />
          Aviso
        </Badge>
      );
    case "info":
      return (
        <Badge className="bg-blue-200 text-blue-900 border-blue-400 dark:bg-blue-900 dark:text-blue-100 dark:border-blue-600 text-sm px-3 py-1 font-bold shadow-sm">
          <Info className="h-4 w-4 mr-1.5" />
          Info
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="text-sm px-3 py-1 font-bold">
          <Info className="h-4 w-4 mr-1.5" />
          {severidade || "Info"}
        </Badge>
      );
  }
};

// Badge de decisão do auditor
const DecisaoBadge = ({ decisao }: { decisao: string }) => {
  switch (decisao) {
    case "aceitar":
      return (
        <Badge className="bg-green-200 text-green-900 border-green-400 dark:bg-green-900 dark:text-green-100 dark:border-green-600 text-sm px-3 py-1 font-bold shadow-sm">
          <ThumbsUp className="h-4 w-4 mr-1.5" />
          Aceita
        </Badge>
      );
    case "rejeitar":
      return (
        <Badge className="bg-red-200 text-red-900 border-red-400 dark:bg-red-900 dark:text-red-100 dark:border-red-600 text-sm px-3 py-1 font-bold shadow-sm">
          <ThumbsDown className="h-4 w-4 mr-1.5" />
          Rejeitada
        </Badge>
      );
    case "ignorar":
      return (
        <Badge className="bg-gray-200 text-gray-900 border-gray-400 dark:bg-gray-700 dark:text-gray-100 dark:border-gray-500 text-sm px-3 py-1 font-bold shadow-sm">
          <XCircle className="h-4 w-4 mr-1.5" />
          Ignorada
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="text-sm px-3 py-1 font-bold">
          {decisao}
        </Badge>
      );
  }
};

function ContaConvenioDetalhesPadrao() {
  const { user } = useAuth();
  const { estabelecimentoAtual } = useEstabelecimento();
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const params = new URLSearchParams(searchString);
  
  const numeroConta = params.get("numeroConta") || "";
  const sourceHospitalId = parseInt(params.get("sourceHospitalId") || "0");
  const estabelecimentoId =
    sourceHospitalId ||
    parseInt(params.get("estabelecimentoId") || "0") ||
    estabelecimentoAtual?.id ||
    0;
  const numeroLoteUrl = params.get("numeroLote") || undefined;
  const arquivoIdUrl = parseInt(params.get("arquivoId") || "0") || undefined;
  const fabricaContaIdUrl = parseInt(params.get("fabricaContaId") || "0") || undefined;
  const competencia = params.get("competencia") || undefined;
  const resumoIdUrl = parseInt(params.get("resumoId") || "0") || undefined;
  const escopoBanco = params.get("origem") === "BANCO_CLIENTE"
    ? { origem: "BANCO_CLIENTE" as const, fabricaContaId: fabricaContaIdUrl, resumoId: resumoIdUrl }
    : params.get("origem") === "XML" ? { origem: "XML" as const } : {};

  const [loteFiltroAtivo, setLoteFiltroAtivo] = useState<string | undefined>(numeroLoteUrl);
  const [arquivoFiltroAtivo, setArquivoFiltroAtivo] = useState<number | undefined>(arquivoIdUrl);
  const numeroLote = loteFiltroAtivo || numeroLoteUrl;

  const [activeTab, setActiveTab] = useState("itens");
  const [tipoFiltro, setTipoFiltro] = useState<string | null>(null);
  const [feedbackDialog, setFeedbackDialog] = useState<{
    open: boolean;
    div: any;
    acao: "aceitar" | "rejeitar" | "ajustar";
  }>({ open: false, div: null, acao: "aceitar" });
  const [feedbackObs, setFeedbackObs] = useState("");
  const [feedbackValor, setFeedbackValor] = useState("");
  const [historicoDialog, setHistoricoDialog] = useState<{
    open: boolean;
    div: any;
  }>({ open: false, div: null });
  const [filtroFeedback, setFiltroFeedback] = useState<string>("todos");
  const [resultadoContextoMedico, setResultadoContextoMedico] = useState<{
    estado: "nao_solicitado" | "aplicado" | "incompleto";
    mensagem: string | null;
    fontes: number;
    itensFaltantes: number;
    divergencias: Array<{
      codigoItem: string;
      descricaoItem?: string;
      severidade: "alerta" | "critico";
      mensagem: string;
    }>;
  } | null>(null);

  // Estado para aba de Falhas de Prontuário
  const [falhaDialog, setFalhaDialog] = useState(false);
  const [falhaCategoria, setFalhaCategoria] = useState("");
  const [falhaTipo, setFalhaTipo] = useState("");
  const [falhaDescricao, setFalhaDescricao] = useState("");
  const [falhaSeveridade, setFalhaSeveridade] = useState<
    "leve" | "moderada" | "grave" | "critica"
  >("moderada");

  // Estado para comparativo de reimportação
  const [comparativoReimport, setComparativoReimport] = useState<{
    hadPreviousData: boolean;
    valorAnterior: number;
    valorNovo: number;
    diferencaValor: number;
    totalItensAnterior: number;
    totalItensNovo: number;
    itensAlterados: Array<{
      codigoItem: string;
      descricaoItem: string;
      campo: string;
      valorAntigo: string;
      valorNovo: string;
    }>;
    itensAdicionados: number;
    itensRemovidos: number;
    valorItensAdicionados: number;
    valorItensRemovidos: number;
    diferencaAlteracoes: number;
    listaItensAdicionados: Array<{
      codigoItem: string;
      descricaoItem: string;
      valorTotal: string;
      quantidade: string;
    }>;
    listaItensRemovidos: Array<{
      codigoItem: string;
      descricaoItem: string;
      valorTotal: string;
      quantidade: string;
    }>;
    statusAjustesAuditoria?: Array<{
      tipoAjuste: string;
      codigoItem: string;
      descricaoItem: string;
      dataExecucao: string | null;
      quantidadeOriginal: string | null;
      quantidadeAjustada: string | null;
      valorOriginal: string | null;
      valorAjustado: string | null;
      quantidadeAtual: string | null;
      valorAtual: string | null;
      status: string;
      observacao: string;
    }>;
    totalAjustesCorrigidos?: number;
    totalAjustesParciais?: number;
    totalAjustesNaoCorrigidos?: number;
  } | null>(null);

  // Estado para aba de Ajustes de Itens
  const [ajusteDialog, setAjusteDialog] = useState<{
    open: boolean;
    tipo:
      | "ALTERAR_QUANTIDADE"
      | "ALTERAR_VALOR"
      | "ADICIONAR_ITEM"
      | "REMOVER_ITEM"
      | "ALTERAR_SETOR";
    item?: any;
  }>({ open: false, tipo: "ALTERAR_QUANTIDADE" });
  const [ajusteQtd, setAjusteQtd] = useState("");
  const [ajusteValor, setAjusteValor] = useState("");
  const [ajusteCodigo, setAjusteCodigo] = useState("");
  const [ajusteDescricao, setAjusteDescricao] = useState("");
  const [ajusteTipoItem, setAjusteTipoItem] = useState("PROCEDIMENTO");
  const [ajusteJustificativa, setAjusteJustificativa] = useState("");
  const [ajusteSetor, setAjusteSetor] = useState("");
  const [ajusteSetorNovoItem, setAjusteSetorNovoItem] = useState("");
  const [ajusteDataNovoItem, setAjusteDataNovoItem] = useState("");

  // Filtros para a tabela de itens na aba Ajustes
  const [filtroSetorAjuste, setFiltroSetorAjuste] = useState<string>("todos");
  const [filtroDataAjuste, setFiltroDataAjuste] = useState<string>("");
  const [filtroTipoItemAjuste, setFiltroTipoItemAjuste] =
    useState<string>("todos");
  const [filtroStatusAuditoriaAjuste, setFiltroStatusAuditoriaAjuste] =
    useState<string>("todos");
  const [itensAuditadosOtimista, setItensAuditadosOtimista] = useState<
    Record<number, boolean>
  >({});

  // Buscar itens da conta na nova tabela
  const {
    data: itensData,
    isLoading,
    refetch,
  } = trpc.contasConvenio.listarItens.useQuery(
    {
      numeroConta,
      estabelecimentoId,
      ...escopoBanco,
      tipoItem: tipoFiltro || undefined,
      numeroLote: loteFiltroAtivo,
      arquivoId: arquivoFiltroAtivo,
      competencia,
    },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );
  const loteExibicao = loteFiltroAtivo || (itensData as any)?.loteAtivo?.numeroLote || numeroLote;
  const arquivoExibicao = arquivoFiltroAtivo || (itensData as any)?.loteAtivo?.arquivoId || undefined;
  const itensContaInteira = trpc.contasConvenio.listarItens.useQuery(
    {
      numeroConta,
      estabelecimentoId,
      ...escopoBanco,
      numeroLote: loteExibicao,
      arquivoId: arquivoExibicao,
      competencia,
    },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Mutaçao para buscar/sincronizar Prontuários Médicos e Prescrições
  const buscarProntuarioMutation =
    trpc.contasConvenio.buscarProntuario.useMutation({
      onSuccess: data => {
      if (data.fonte === "BANCO_REMOTO") {
          toast.success(
            `Prontuários importados com sucesso! Encontradas ${data.prescricoes.length} prescrições.`
          );
        refetch(); // Recarrega divergências
      } else {
          toast.success(
            `Prontuário carregado do cache local (${data.prescricoes.length} prescrições).`
          );
      }
    },
      onError: err => {
        if (err.message.includes("Mapeamento clínico não configurado")) {
          toast.message(
            "Integração de prescrições não configurada. Isso não impede o anexo de PDF protegido."
          );
          return;
        }
        toast.error(`Falha ao buscar prontuário: ${err.message}`);
      },
  });

  // A integração clínica externa é opcional e só é chamada por ação explícita.
  // Isso evita erro de mapeamento ao abrir uma conta e não interfere no PDF protegido.

  // Buscar divergências
  const {
    data: divergenciasData,
    isLoading: isLoadingDiv,
    refetch: refetchDivergencias,
  } = trpc.contasConvenio.getDivergencias.useQuery(
    {
      numeroConta,
      estabelecimentoId,
      ...escopoBanco,
      numeroLote: loteExibicao,
      arquivoId: arquivoExibicao,
    },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Buscar falhas de prontuário
  const { data: falhasData, refetch: refetchFalhas } =
    trpc.auditoria.listarFalhas.useQuery(
    { numeroConta, estabelecimentoId },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Buscar ajustes de auditoria
  const { data: ajustesData, refetch: refetchAjustes } =
    trpc.auditoria.listarAjustes.useQuery(
    { numeroConta, estabelecimentoId },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Buscar status na Esteira da Fábrica de Faturamento Safatle
  const { data: contaFabrica, refetch: refetchContaFabrica } =
    trpc.fabricaFaturamento.obterPorNumeroConta.useQuery(
      {
        numeroConta,
        estabelecimentoId,
        fabricaContaId: fabricaContaIdUrl,
        numeroLote: loteExibicao,
        arquivoId: arquivoExibicao,
      },
      { enabled: !!numeroConta }
    );

  const transicionarFabricaMutation =
    trpc.fabricaFaturamento.transicionarSetor.useMutation({
      onSuccess: () => {
        toast.success("Setor da conta atualizado na Fábrica de Faturamento!");
        refetchContaFabrica();
      },
      onError: (err) => toast.error(err.message),
    });

  // Buscar categorias de falhas
  const { data: categoriasFalhas } = trpc.auditoria.categoriasFalhas.useQuery();

  // Buscar sugestões inteligentes de falhas
  const { data: sugestoesFalhas } = trpc.auditoria.sugestoesFalhas.useQuery(
    {
      estabelecimentoId,
      convenio: itensData?.items?.[0]?.convenio || undefined,
    },
    { enabled: !!estabelecimentoId }
  );

  // Buscar sugestões de ajustes
  const { data: sugestoesAjustes } = trpc.auditoria.sugestoesAjustes.useQuery(
    {
      estabelecimentoId,
      convenio: itensData?.items?.[0]?.convenio || undefined,
    },
    { enabled: !!estabelecimentoId }
  );

  // Auditoria automática integrada (Cascata Tasy + Brasíndice + Simpro + detecção automática de acomodação)
  const [hubConvenioAberto, setHubConvenioAberto] = useState(false);
  const conveniosListaQuery = trpc.convenios.list.useQuery(
    {},
    { enabled: !!estabelecimentoId && !!numeroConta }
  );
  const convenioResolvidoConta = useMemo(() => {
    const lista = conveniosListaQuery.data ?? [];
    const itemRef = itensData?.items?.[0];
    if (itemRef?.convenioId) {
      const porId = lista.find((c: any) => Number(c.id) === Number(itemRef.convenioId));
      if (porId) return porId;
    }
    const alvo = String(itemRef?.convenio ?? "").trim().toLowerCase();
    if (!alvo) return null;
    return (
      lista.find((c: any) => String(c.nome ?? "").trim().toLowerCase() === alvo) ??
      lista.find((c: any) => {
        const n = String(c.nome ?? "").trim().toLowerCase();
        return n.includes(alvo) || alvo.includes(n);
      }) ??
      null
    );
  }, [conveniosListaQuery.data, itensData?.items]);

  const auditoriaCascataAutoQuery = trpc.convenioArquitetura.simularContaExistente.useQuery(
    {
      estabelecimentoId,
      convenioId: Number(convenioResolvidoConta?.id ?? 0),
      numeroConta,
    },
    {
      enabled:
        estabelecimentoId > 0 &&
        Boolean(numeroConta) &&
        Number(convenioResolvidoConta?.id ?? 0) > 0,
    }
  );

  const mapaAuditoriaCascata = useMemo(() => {
    const m = new Map<number, (typeof auditoriaCascataAutoQuery.data extends { itens: infer T } ? T extends Array<infer I> ? I : never : never)>();
    for (const it of auditoriaCascataAutoQuery.data?.itens ?? []) {
      m.set(it.id, it);
    }
    return m;
  }, [auditoriaCascataAutoQuery.data]);

  // Mutations para falhas
  const registrarFalhaMutation = trpc.auditoria.registrarFalha.useMutation({
    onSuccess: () => {
      toast.success("Falha de prontuário registrada!");
      setFalhaDialog(false);
      setFalhaCategoria("");
      setFalhaTipo("");
      setFalhaDescricao("");
      setFalhaSeveridade("moderada");
      refetchFalhas();
    },
    onError: err => toast.error(err.message),
  });

  const atualizarStatusFalhaMutation =
    trpc.auditoria.atualizarStatusFalha.useMutation({
      onSuccess: () => {
        toast.success("Status atualizado!");
        refetchFalhas();
      },
      onError: err => toast.error(err.message),
  });

  const removerFalhaMutation = trpc.auditoria.removerFalha.useMutation({
    onSuccess: () => {
      toast.success("Falha removida!");
      refetchFalhas();
    },
    onError: err => toast.error(err.message),
  });

  // Mutations para ajustes
  const registrarAjusteMutation = trpc.auditoria.registrarAjuste.useMutation({
    onSuccess: () => {
      toast.success("Ajuste registrado com sucesso!");
      setAjusteDialog({ open: false, tipo: "ALTERAR_QUANTIDADE" });
      setAjusteQtd("");
      setAjusteValor("");
      setAjusteCodigo("");
      setAjusteDescricao("");
      setAjusteJustificativa("");
      setAjusteSetor("");
      setAjusteSetorNovoItem("");
      setAjusteDataNovoItem("");
      refetchAjustes();
      refetch(); // Recarregar itens
    },
    onError: err => toast.error(err.message),
  });

  const reverterAjusteMutation = trpc.auditoria.reverterAjuste.useMutation({
    onSuccess: () => {
      toast.success("Ajuste revertido!");
      setItensAuditadosOtimista({});
      refetchAjustes();
      refetch();
    },
    onError: err => toast.error(err.message),
  });

  const marcarItensAuditadosMutation =
    trpc.auditoria.marcarItensAuditados.useMutation({
      onSuccess: () => {
        refetch();
      },
      onError: err => {
        setItensAuditadosOtimista({});
        toast.error(err.message);
      },
    });

  // Mapa de ajustes ativos por itemId (para destacar itens ajustados na aba Ajustes)
  const ajustesAplicadosPorItemId = useMemo(() => {
    const map = new Map<number, any[]>();
    if (!ajustesData) return map;
    for (const aj of ajustesData) {
      if (aj.status === "revertido") continue;
      if (aj.itemId) {
        if (!map.has(aj.itemId)) map.set(aj.itemId, []);
        map.get(aj.itemId)!.push(aj);
      }
    }
    return map;
  }, [ajustesData]);

  // Verifica se um item já foi auditado pela enfermagem (revisado manualmente ou com ajuste aplicado)
  const isItemAuditadoEnfermagem = useCallback(
    (item: any): boolean => {
      if (!item) return false;
      if (item.id && item.id in itensAuditadosOtimista) {
        return itensAuditadosOtimista[item.id];
      }
      if (item.statusAnalise === "revisado") return true;
      if (item.id && ajustesAplicadosPorItemId.has(item.id)) return true;
      return false;
    },
    [itensAuditadosOtimista, ajustesAplicadosPorItemId]
  );

  // Resolve a data de execução do item referente a um ajuste do histórico
  const obterDataItemAjuste = useCallback(
    (ajuste: any) => {
      if (ajuste?.dataExecucao) return ajuste.dataExecucao;
      const listaItens = itensData?.items || [];
      if (ajuste?.itemId) {
        const porId = listaItens.find((it: any) => it.id === ajuste.itemId);
        if (porId?.dataExecucao) return porId.dataExecucao;
      }
      if (ajuste?.codigoItem) {
        const porCodigoRevisado = listaItens.find(
          (it: any) =>
            it.codigoItem === ajuste.codigoItem &&
            it.statusAnalise === "revisado" &&
            it.dataExecucao
        );
        if (porCodigoRevisado?.dataExecucao) {
          return porCodigoRevisado.dataExecucao;
        }
        const porCodigo = listaItens.find(
          (it: any) => it.codigoItem === ajuste.codigoItem && it.dataExecucao
        );
        if (porCodigo?.dataExecucao) return porCodigo.dataExecucao;
      }
      return null;
    },
    [itensData?.items]
  );

  const handleToggleItemAuditado = useCallback(
    (item: any) => {
      if (!item?.id) return;
      const novoValor = !isItemAuditadoEnfermagem(item);
      setItensAuditadosOtimista(prev => ({ ...prev, [item.id]: novoValor }));
      marcarItensAuditadosMutation.mutate({
        numeroConta,
        estabelecimentoId,
        itemIds: [item.id],
        auditado: novoValor,
      });
    },
    [
      isItemAuditadoEnfermagem,
      marcarItensAuditadosMutation,
      numeroConta,
      estabelecimentoId,
    ]
  );

  const handleMarcarItensVisiveisAuditados = useCallback(
    (itensVisiveis: any[], auditado: boolean) => {
      const ids = itensVisiveis
        .map((it: any) => it.id)
        .filter((id): id is number => typeof id === "number" && id > 0);
      if (ids.length === 0) return;
      setItensAuditadosOtimista(prev => {
        const next = { ...prev };
        for (const id of ids) next[id] = auditado;
        return next;
      });
      marcarItensAuditadosMutation.mutate(
        {
          numeroConta,
          estabelecimentoId,
          itemIds: ids,
          auditado,
        },
        {
          onSuccess: () => {
            toast.success(
              auditado
                ? `${ids.length} item(ns) marcado(s) como auditado(s)!`
                : `Marcação removida de ${ids.length} item(ns).`
            );
          },
        }
      );
    },
    [marcarItensAuditadosMutation, numeroConta, estabelecimentoId]
  );

  // Buscar feedbacks existentes para esta conta
  const { data: feedbacksData, refetch: refetchFeedbacks } =
    trpc.contasConvenio.listarFeedbacks.useQuery(
    {
      numeroConta,
      estabelecimentoId,
    },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Log de Análise - Padrões/Gabaritos Usados
  const logsAnaliseQuery = trpc.contasConvenio.getLogsAnalise.useQuery(
    { numeroConta, estabelecimentoId: Number(estabelecimentoId) },
    { enabled: !!numeroConta && !!estabelecimentoId }
  );

  // Criar um mapa de feedbacks por chave (codigoItem + tipoDivergencia)
  const feedbackMap = useMemo(() => {
    const map = new Map<string, any[]>();
    if (!feedbacksData) return map;
    for (const fb of feedbacksData) {
      const key = `${fb.codigoItem || ""}_${fb.tipoDivergencia}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(fb);
    }
    return map;
  }, [feedbacksData]);

  // Resumo de feedbacks
  const feedbackResumo = useMemo(() => {
    if (!feedbacksData)
      return { total: 0, aceitas: 0, rejeitadas: 0, ignoradas: 0 };
    return {
      total: feedbacksData.length,
      aceitas: feedbacksData.filter((f: any) => f.decisao === "aceitar").length,
      rejeitadas: feedbacksData.filter((f: any) => f.decisao === "rejeitar")
        .length,
      ignoradas: feedbacksData.filter((f: any) => f.decisao === "ignorar")
        .length,
    };
  }, [feedbacksData]);

  // Função para obter feedback mais recente de uma divergência
  const getFeedbackForDiv = (div: any) => {
    const key = `${div.codigoItem || ""}_${div.tipo}`;
    const feedbacks = feedbackMap.get(key);
    if (!feedbacks || feedbacks.length === 0) return null;
    // Retorna o mais recente
    return feedbacks[0];
  };

  // Filtrar divergências por status de feedback
  const divergenciasFiltradas = useMemo(() => {
    if (!divergenciasData?.divergencias) return [];
    if (filtroFeedback === "todos") return divergenciasData.divergencias;
    
    return divergenciasData.divergencias.filter((div: any) => {
      const fb = getFeedbackForDiv(div);
      if (filtroFeedback === "pendente") return !fb;
      if (filtroFeedback === "aceitar") return fb?.decisao === "aceitar";
      if (filtroFeedback === "rejeitar") return fb?.decisao === "rejeitar";
      return true;
    });
  }, [divergenciasData?.divergencias, filtroFeedback, feedbackMap]);

  // Mutation para registrar feedback
  const feedbackMutation = trpc.contasConvenio.registrarFeedback.useMutation({
    onSuccess: () => {
      toast.success("Feedback do auditor registrado com sucesso!");
      setFeedbackDialog({ open: false, div: null, acao: "aceitar" });
      setFeedbackObs("");
      setFeedbackValor("");
      refetchFeedbacks();
    },
    onError: err => toast.error(err.message),
  });

  const handleFeedback = (
    div: any,
    acao: "aceitar" | "rejeitar" | "ajustar"
  ) => {
    if (acao === "aceitar") {
      // Aceitar direto sem dialog
      feedbackMutation.mutate({
        numeroConta,
        estabelecimentoId,
        padraoId: div.padraoId,
        codigoItem: div.codigoItem,
        tipoDivergencia: div.tipo,
        acao: "aceitar",
      });
    } else {
      // Abrir dialog para rejeitar ou ajustar
      setFeedbackDialog({ open: true, div, acao });
      setFeedbackObs("");
      setFeedbackValor(div.valorEsperado?.toString() || "");
    }
  };

  const submitFeedback = () => {
    if (!feedbackDialog.div) return;
    feedbackMutation.mutate({
      numeroConta,
      estabelecimentoId,
      padraoId: feedbackDialog.div.padraoId,
      codigoItem: feedbackDialog.div.codigoItem,
      tipoDivergencia: feedbackDialog.div.tipo,
      acao: feedbackDialog.acao === "ajustar" ? "ajustar" : "rejeitar",
      observacao: feedbackObs || undefined,
      valorSugerido:
        feedbackDialog.acao === "ajustar" ? feedbackValor : undefined,
    });
  };

  // Mutation para comparar com padrões
  const gerarSnapshotMutation = trpc.conferencia.gerarSnapshot.useMutation({
    onSuccess: result => {
      toast.success(
        `Snapshot gerado! ${result.resumo.totalItens} itens, ${result.resumo.divergenciasAceitas} divergências, ${result.resumo.falhasAbertas} falhas, ${result.resumo.ajustes} ajustes salvos.`
      );
    },
    onError: err => toast.error(err.message),
  });

  // Prévia remota somente leitura: a escrita versionada ocorre na Esteira.
  const reimportarMutation = trpc.contasConvenio.buscarConta.useMutation({
    onSuccess: (result: any) => {
      toast.info(`Prévia consultada: ${result.totalItens} itens na origem. Nenhum item, valor ou histórico foi alterado. Use a Esteira para sincronizar.`);
    },
    onError: err => toast.error(`Erro ao consultar prévia: ${err.message}`),
  });

  const compararMutation = trpc.contasConvenio.compararComPadroes.useMutation({
    onSuccess: result => {
      setResultadoContextoMedico({
        estado: result.contextoMedico.estado,
        mensagem: result.contextoMedico.mensagem,
        fontes: result.contextoMedico.fontes,
        itensFaltantes: result.contextoMedico.itensFaltantes,
        divergencias: result.contextoMedico.divergencias.map(divergencia => ({
          codigoItem: divergencia.codigoItem,
          descricaoItem: divergencia.descricaoItem,
          severidade: divergencia.severidade,
          mensagem: divergencia.mensagem,
        })),
      });
      setActiveTab("divergencias");
      if (result.statusGeral === "incompleta") {
        toast.warning(result.contextoMedico.mensagem ?? "Comparação incompleta: revise o contexto médico da mesma versão hospitalar.");
      } else if (result.contextoMedico.itensFaltantes > 0) {
        toast.warning(`${result.contextoMedico.itensFaltantes} item(ns) médico(s) informativo(s) requer(em) revisão.`);
      } else if (result.statusGeral === "conforme") {
        toast.success(`Conta conforme! ${result.totalItensAnalisados} itens analisados.`);
      } else {
        toast.warning(`${result.totalDivergencias} divergência(s) encontrada(s)`);
      }
      refetch();
      refetchDivergencias();
      logsAnaliseQuery.refetch();
      itensContaInteira.refetch();
      contextoMedicoItens.refetch();
    },
    onError: err => toast.error(err.message),
  });

  // Dados da conta (primeiro item para info geral)
  const primeiroItem = itensData?.items?.[0];
  const resumoGeral = itensData?.resumoGeral;
  const resumoPorTipo = itensData?.resumoPorTipo || [];
  const totalDivergenciasSalvas = Number(
    divergenciasData?.resumo?.total ?? divergenciasData?.divergencias?.length ?? 0
  );
  const totalDivergentesExibido = Math.max(
    Number(resumoGeral?.totalDivergentes || 0),
    totalDivergenciasSalvas
  );
  const contextoMedicoScopeState =
    useMemo<ContaContextoMedicoScopeState>(() => {
    return montarScopeContaContextoMedico({
      estabelecimentoId,
      numeroConta,
      items: itensContaInteira.data?.items ?? [],
    });
  }, [estabelecimentoId, itensContaInteira.data?.items, numeroConta]);
  const executarComparacaoComContextoMedico = () => {
    if (params.get("origem") === "BANCO_CLIENTE" || primeiroItem?.origem === "BANCO_CLIENTE") {
      toast.info("A revisão bancária usa a coleção exata da sincronização. Abra a Esteira para atualizar o snapshot e sua auditoria, sem substituir o histórico.");
      return;
    }
    if (contextoMedicoScopeState.ready) {
      compararMutation.mutate({
        numeroConta,
        estabelecimentoId,
        contextoMedicoScope: contextoMedicoScopeState.scope,
      });
      return;
    }
    toast.warning("Comparação bloqueada: abra uma versão hospitalar com escopo médico único antes de validar itens faltantes.");
  };

  const handleCobrarItemFaltante = (div: any) => {
    setAjusteCodigo(div.codigoItem || "");
    setAjusteDescricao(div.descricaoItem || div.descricao || "");
    setAjusteQtd(String(div.detalhes?.quantidadeMedia || 1));
    setAjusteValor(
      div.detalhes?.valorMedio ? String(div.detalhes.valorMedio) : ""
    );
    setAjusteTipoItem("MATERIAL");
    setAjusteSetorNovoItem(div.setor || "");
    setAjusteDataNovoItem(toInputDateValue(primeiroItem?.dataExecucao));
    setAjusteJustificativa(
      `Inclusão de item obrigatório apontado pelo gabarito (${div.codigoItem || ""})`
    );
    setAjusteDialog({ open: true, tipo: "ADICIONAR_ITEM" });
  };

  const exibirContextoMedico = contextoMedicoScopeState.ready;
  const contextoMedicoConsultaInput = useMemo(
    () =>
      contextoMedicoScopeState.ready
        ? { scope: contextoMedicoScopeState.scope }
        : null,
    [contextoMedicoScopeState]
  );
  const contextoMedicoItens = trpc.contaContextoMedico.consultar.useQuery(
    contextoMedicoConsultaInput ?? {
      scope: {
        estabelecimentoId: 1,
        convenioId: 1,
        numeroConta: "_",
        arquivoHospitalId: 1,
      },
    },
    { enabled: Boolean(contextoMedicoConsultaInput) }
  );
  const procedimentosMedicosInformativos = useMemo(
    () =>
      (contextoMedicoItens.data?.fontes ?? []).flatMap(fonte =>
        fonte.procedimentos.map(procedimento => ({
          codigo: procedimento.codigo,
          descricao: procedimento.descricao,
          dataExecucao: procedimento.dataExecucao,
          profissionais: procedimento.profissionais,
        }))
      ),
    [contextoMedicoItens.data?.fontes]
  );

  // Mantém o resumo do contexto médico visível mesmo após sair e voltar na conta
  const resumoContextoMedicoExibido = useMemo(() => {
    if (resultadoContextoMedico) return resultadoContextoMedico;
    if (!exibirContextoMedico || !contextoMedicoItens.data) return null;

    const divsMedicasSalvas = (divergenciasData?.divergencias ?? []).filter(
      (d: any) => d.detalhes?.origem === "contexto_medico_informativo"
    );
    const elegiveis = (contextoMedicoItens.data.candidatos ?? []).filter(
      c => c.elegivel
    );
    const confirmado =
      contextoMedicoItens.data.contexto?.status === "confirmado"
        ? elegiveis.find(
            c => c.padraoId === contextoMedicoItens.data?.contexto?.padraoId
          )
        : undefined;
    const gabaritoAtivo =
      confirmado ?? (elegiveis.length === 1 ? elegiveis[0] : undefined);

    if (divsMedicasSalvas.length === 0 && !gabaritoAtivo) return null;

    const faltantesCount = divsMedicasSalvas.filter(
      (d: any) => d.tipo === "ITEM_FALTANTE"
    ).length;

    return {
      estado: "aplicado" as const,
      mensagem:
        divsMedicasSalvas.length > 0
          ? `Composição comparada com procedimentos médicos informativos${gabaritoAtivo ? ` (${gabaritoAtivo.nome})` : ""}; ${divsMedicasSalvas.length} apontamento(s) salvo(s) na conta.`
          : `Composição comparada com procedimentos médicos informativos${gabaritoAtivo ? ` (${gabaritoAtivo.nome})` : ""}, sem item obrigatório ou condicional pendente.`,
      fontes: contextoMedicoItens.data.fontes.length,
      itensFaltantes: faltantesCount,
      divergencias: divsMedicasSalvas.map((d: any) => ({
        codigoItem: d.codigoItem,
        descricaoItem: d.descricaoItem,
        severidade: d.severidade,
        mensagem: d.mensagem,
      })),
    };
  }, [
    resultadoContextoMedico,
    exibirContextoMedico,
    contextoMedicoItens.data,
    divergenciasData?.divergencias,
  ]);

  // ============================================================
  // DADOS CONSOLIDADOS PARA RELATÓRIO DO FATURISTA
  // ============================================================
  const relatorioFaturistaData = useMemo(() => {
    const items: Array<{
      origem: string;
      codigo: string;
      descricaoItem: string;
      descricaoApontamento: string;
      severidade: string;
      decisaoAuditor: string;
      observacaoAuditor: string;
      impactoFinanceiro: number | null;
      acaoNecessaria: string;
    }> = [];

    // 1. Divergências encontradas na comparação com padrões
    if (divergenciasData?.divergencias) {
      for (const div of divergenciasData.divergencias) {
        const fb = getFeedbackForDiv(div);
        const diferenca =
          div.detalhes?.diferencaTotal != null
            ? parseFloat(div.detalhes.diferencaTotal)
            : div.diferenca != null
              ? parseFloat(div.diferenca)
              : null;
        
        let acaoNecessaria = "Verificar e corrigir";
        if (div.tipo === "PRECO")
          acaoNecessaria =
            diferenca != null && diferenca < 0
              ? "Ajustar valor cobrado abaixo da Tabela de Preços"
              : "Revisar valor cobrado acima da Tabela de Preços";
        else if (div.tipo === "VALOR_ACIMA")
          acaoNecessaria = "Revisar valor cobrado";
        else if (div.tipo === "VALOR_ABAIXO")
          acaoNecessaria = "Verificar se valor está correto";
        else if (div.tipo === "QUANTIDADE_DIVERGENTE" || div.tipo === "QUANTIDADE" || div.tipo === "COMPOSICAO")
          acaoNecessaria = "Corrigir quantidade";
        else if (div.tipo === "ITEM_NAO_PADRAO")
          acaoNecessaria = "Verificar se item é procedente";
        else if (div.tipo === "ITEM_DUPLICADO")
          acaoNecessaria = "Remover duplicidade";
        else if (div.tipo === "ITEM_FALTANTE")
          acaoNecessaria = "Adicionar item faltante";

        if (fb?.decisao === "aceitar") {
          acaoNecessaria = "Corrigir conforme auditoria (aceita)";
        } else if (fb?.decisao === "rejeitar") {
          acaoNecessaria = "Sem ação (rejeitada pelo auditor)";
        }

        items.push({
          origem: "DIVERGÊNCIA",
          codigo: div.codigoItem || "",
          descricaoItem: div.descricaoItem || "",
          descricaoApontamento:
            div.mensagem || div.descricao || div.tipo || "-",
          severidade: div.severidade || "info",
          decisaoAuditor: fb?.decisao || "",
          observacaoAuditor: fb?.justificativa || "",
          impactoFinanceiro: diferenca,
          acaoNecessaria,
        });
      }
    }

    // 2. Falhas de prontuário
    if (falhasData) {
      for (const falha of falhasData) {
        let acaoNecessaria = "Providenciar documentação";
        if (falha.status === "corrigida") acaoNecessaria = "Já corrigida";
        else if (falha.status === "justificada")
          acaoNecessaria = "Justificada - verificar";

        items.push({
          origem: "FALHA PRONTUÁRIO",
          codigo: "",
          descricaoItem: falha.categoriaFalha || "",
          descricaoApontamento:
            falha.tipoFalha + (falha.descricao ? ` - ${falha.descricao}` : ""),
          severidade: falha.severidade || "moderada",
          decisaoAuditor: falha.status || "aberta",
          observacaoAuditor: "",
          impactoFinanceiro: null,
          acaoNecessaria,
        });
      }
    }

    // 3. Ajustes de auditoria aplicados
    if (ajustesData) {
      for (const ajuste of ajustesData) {
        let descricao = "";
        let impacto: number | null = null;

        if (ajuste.tipoAjuste === "ALTERAR_QUANTIDADE") {
          descricao = `Quantidade alterada: ${ajuste.quantidadeOriginal} → ${ajuste.quantidadeAjustada}`;
          const valorUnit = parseFloat(ajuste.valorOriginal || "0");
          const qtdOrig = parseFloat(ajuste.quantidadeOriginal || "0");
          const qtdAjust = parseFloat(ajuste.quantidadeAjustada || "0");
          impacto = (qtdAjust - qtdOrig) * valorUnit;
        } else if (ajuste.tipoAjuste === "ALTERAR_VALOR") {
          descricao = `Valor alterado: ${formatCurrency(ajuste.valorOriginal)} → ${formatCurrency(ajuste.valorAjustado)}`;
          impacto =
            parseFloat(ajuste.valorAjustado || "0") -
            parseFloat(ajuste.valorOriginal || "0");
        } else if (ajuste.tipoAjuste === "ADICIONAR_ITEM") {
          descricao = `Item adicionado à conta`;
          impacto =
            parseFloat(ajuste.valorAjustado || "0") *
            parseFloat(ajuste.quantidadeAjustada || "1");
        } else if (ajuste.tipoAjuste === "REMOVER_ITEM") {
          descricao = `Item removido da conta`;
          impacto = -(
            parseFloat(ajuste.valorOriginal || "0") *
            parseFloat(ajuste.quantidadeOriginal || "1")
          );
        } else if (ajuste.tipoAjuste === "ALTERAR_SETOR") {
          descricao = `Setor alterado: ${ajuste.setorOriginal || "N/D"} → ${ajuste.setorAjustado || "N/D"}`;
          impacto = null;
        }

        const dataItemRef = obterDataItemAjuste(ajuste);
        if (dataItemRef) {
          descricao += ` | Data do item: ${formatDateBR(dataItemRef)}`;
        }
        if (ajuste.justificativa) {
          descricao += ` | Motivo: ${ajuste.justificativa}`;
        }

        items.push({
          origem: "AJUSTE",
          codigo: ajuste.codigoItem || "",
          descricaoItem: ajuste.descricaoItem || "",
          descricaoApontamento: descricao,
          severidade: "info",
          decisaoAuditor: ajuste.status || "aplicado",
          observacaoAuditor: ajuste.usuarioNome
            ? `Por ${ajuste.usuarioNome}`
            : "",
          impactoFinanceiro: impacto,
          acaoNecessaria:
            ajuste.status === "revertido"
              ? "Revertido - sem ação"
              : "Aplicar no faturamento",
        });
      }
    }

    return items;
  }, [divergenciasData, falhasData, ajustesData, feedbackMap, obterDataItemAjuste]);

  // Exportar Relatório do Faturista para Excel
  const handleExportRelatorioFaturista = () => {
    if (!relatorioFaturistaData.length) return;

    const data = relatorioFaturistaData.map((item, index) => ({
      "#": index + 1,
      Origem: item.origem,
      "Código Item": item.codigo || "-",
      "Descrição Item": item.descricaoItem || "-",
      Apontamento: item.descricaoApontamento,
      Severidade: item.severidade,
      "Decisão Auditor": item.decisaoAuditor || "Pendente",
      "Observação Auditor": item.observacaoAuditor || "-",
      "Impacto Financeiro":
        item.impactoFinanceiro != null ? item.impactoFinanceiro : "-",
      "Ação Necessária": item.acaoNecessaria,
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    
    // Ajustar largura das colunas
    ws["!cols"] = [
      { wch: 5 },   // #
      { wch: 18 },  // Origem
      { wch: 15 },  // Código
      { wch: 30 },  // Descrição Item
      { wch: 50 },  // Apontamento
      { wch: 12 },  // Severidade
      { wch: 15 },  // Decisão
      { wch: 40 },  // Observação
      { wch: 18 },  // Impacto
      { wch: 35 },  // Ação
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Relatório Auditoria");
    XLSX.writeFile(
      wb,
      `relatorio_auditoria_conta_${numeroConta}_${new Date().toISOString().split("T")[0]}.xlsx`
    );
    toast.success("Relatório exportado com sucesso!");
  };

  // Exportar para Excel
  const handleExportExcel = () => {
    if (!itensData?.items?.length) return;

    const data = itensData.items.map((item: any) => ({
      "Nº Conta": item.numeroConta,
      "Tipo Item": item.tipoItem || "-",
      Código: item.codigoItem || "-",
      Descrição: item.descricaoItem || "-",
      Setor: item.setor || "-",
      Quantidade: parseFloat(item.quantidade || "1"),
      "Valor Unitário": parseFloat(item.valorUnitario || "0"),
      "Valor Total": parseFloat(item.valorTotal || "0"),
      "Data Execução": formatDateBR(item.dataExecucao),
      Status: item.statusAnalise || "pendente",
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Itens");
    XLSX.writeFile(
      wb,
      `conta_${numeroConta}_${new Date().toISOString().split("T")[0]}.xlsx`
    );
  };

  // Voltar para lista (preserva filtros via history)
  const handleVoltar = () => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      setLocation("/conta-convenio");
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <Button variant="outline" size="sm" onClick={handleVoltar}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Voltar
            </Button>
            <div>
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight">
                Conta {numeroConta}
                {loteExibicao && (
                  <span className="text-lg text-muted-foreground ml-2">
                    | Lote {loteExibicao}
                  </span>
                )}
              </h1>
              <p className="text-muted-foreground">
                {primeiroItem?.convenio || "Convênio não identificado"} | 
                Paciente: {primeiroItem?.pacienteNome || "-"}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button 
              size="sm" 
              variant="outline"
              className="border-amber-200 text-amber-700 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-950"
              onClick={() => {
                executarComparacaoComContextoMedico();
              }}
              disabled={compararMutation.isPending}
            >
              {compararMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldAlert className="mr-2 h-4 w-4" />
              )}
              Reanalisar
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Atualizar
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-blue-200 text-blue-700 hover:bg-blue-50"
              onClick={() => {
                if (params.get("origem") === "BANCO_CLIENTE" || primeiroItem?.origem === "BANCO_CLIENTE") {
                  setLocation("/fabrica-faturamento?aba=esteira&setor=faturamento");
                  return;
                }
                if (
                  confirm(
                    "Consultar uma prévia no banco do hospital?\n\nEsta consulta é somente leitura e não substitui itens ou histórico. A sincronização é feita pela Esteira."
                  )
                ) {
                  reimportarMutation.mutate({
                    numeroConta,
                    estabelecimentoId,
                    forceRemote: true,
                  });
                }
              }}
              disabled={reimportarMutation.isPending}
            >
              {reimportarMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Database className="mr-2 h-4 w-4" />
              )}
              {params.get("origem") === "BANCO_CLIENTE" ? "Sincronizar pela Esteira" : "Prévia no Banco"}
            </Button>
            <Button 
              size="sm"
              onClick={handleExportExcel}
              disabled={!itensData?.items?.length}
            >
              <FileSpreadsheet className="mr-2 h-4 w-4" />
              Exportar Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
              onClick={() =>
                gerarSnapshotMutation.mutate({ numeroConta, estabelecimentoId })
              }
              disabled={gerarSnapshotMutation.isPending}
            >
              {gerarSnapshotMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileCheck className="mr-2 h-4 w-4" />
              )}
              Gerar Snapshot
            </Button>
          </div>
        </div>

        {/* Alerta & Seletor de Lotes XML quando o paciente possui múltiplas contas parciais na mesma Guia */}
        {((itensData as any)?.lotesDisponiveis?.length || 0) > 1 && (
          <Card className="border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/30">
            <CardContent className="p-4 flex flex-col gap-3">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-amber-600 text-white">
                      Guia com {(itensData as any).lotesDisponiveis.length} Lotes / Contas Parciais
                    </Badge>
                    <span className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                      Isolamento por Lote XML Ativo — Exibindo somente a conta parcial selecionada (sem somar outras parciais da guia {numeroConta})
                    </span>
                  </div>
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    Este paciente possui múltiplas contas/arquivos XML importados com o mesmo número de guia ({numeroConta}). Selecione abaixo qual lote/arquivo XML deseja auditar:
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {((itensData as any).lotesDisponiveis as Array<{
                  arquivoId: number | null;
                  numeroLote: string | null;
                  competencia: string | null;
                  totalItens: number;
                  valorTotal: number;
                }>).map((loteOpt, idx) => {
                  const loteAtivoObj = (itensData as any)?.loteAtivo;
                  const isSelected =
                    (arquivoExibicao && loteOpt.arquivoId === arquivoExibicao) ||
                    (!arquivoExibicao &&
                      loteExibicao &&
                      loteOpt.numeroLote === loteExibicao) ||
                    (!arquivoExibicao &&
                      !loteExibicao &&
                      loteAtivoObj &&
                      loteOpt.arquivoId === loteAtivoObj.arquivoId &&
                      loteOpt.numeroLote === loteAtivoObj.numeroLote);
                  return (
                    <Button
                      key={`${loteOpt.arquivoId || 0}-${loteOpt.numeroLote || idx}`}
                      size="sm"
                      variant={isSelected ? "default" : "outline"}
                      className={
                        isSelected
                          ? "bg-amber-700 hover:bg-amber-800 text-white"
                          : "border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                      }
                      onClick={() => {
                        setArquivoFiltroAtivo(loteOpt.arquivoId || undefined);
                        setLoteFiltroAtivo(loteOpt.numeroLote || undefined);
                      }}
                    >
                      Lote: {loteOpt.numeroLote || "S/L"}{" "}
                      {loteOpt.arquivoId ? `(Arq #${loteOpt.arquivoId})` : ""} •{" "}
                      {loteOpt.totalItens} itens • R${" "}
                      {Number(loteOpt.valorTotal || 0).toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </Button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Banner da Esteira da Fábrica de Faturamento Safatle */}
        {contaFabrica && (
          <Card className="border-indigo-200 bg-gradient-to-r from-indigo-50/80 via-white to-violet-50/80 dark:from-indigo-950/30 dark:to-violet-950/30">
            <CardContent className="p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge className="bg-indigo-600 text-white">
                    Fábrica Safatle • Setor:{" "}
                    {contaFabrica.setorAtual === "recepcao"
                      ? "1. Recepção"
                      : contaFabrica.setorAtual === "faturamento"
                        ? "2. Faturamento"
                        : contaFabrica.setorAtual === "auditoria_interna"
                          ? "3. Auditoria Interna"
                          : contaFabrica.setorAtual === "auditoria_externa"
                            ? "4. Auditoria Externa"
                            : contaFabrica.setorAtual === "limpeza_prontuario"
                              ? "5. Limpeza e Envio"
                              : contaFabrica.setorAtual === "recursos"
                                ? "6. Setor de Recursos"
                                : "Finalizada"}
                  </Badge>
                  {contaFabrica.hospitalNome && (
                    <Badge variant="outline" className="border-indigo-300 text-indigo-800">
                      Hospital: {contaFabrica.hospitalNome}
                    </Badge>
                  )}
                  {contaFabrica.faturistaNome && (
                    <span className="text-xs text-muted-foreground">
                      Faturista: <strong>{contaFabrica.faturistaNome}</strong>
                    </span>
                  )}
                  {(contaFabrica.qtdRetrabalhos || 0) > 0 && (
                    <Badge variant="destructive" className="text-xs">
                      {contaFabrica.qtdRetrabalhos}x Retorno(s) p/ Faturamento
                    </Badge>
                  )}
                </div>
                {contaFabrica.ultimoMotivoRetorno && (
                  <p className="text-xs text-red-600 font-medium">
                    Último erro apontado: {contaFabrica.ultimoMotivoRetorno}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {(contaFabrica.setorAtual === "auditoria_interna" ||
                  contaFabrica.setorAtual === "auditoria_externa") && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-red-300 text-red-700 hover:bg-red-50"
                    disabled={transicionarFabricaMutation.isPending}
                    onClick={() => {
                      const descricaoErro = window.prompt(
                        "Descreva o erro encontrado para devolver ao Faturamento (será contabilizado no Relatório de Erros do Faturista):"
                      );
                      if (!descricaoErro || !descricaoErro.trim()) return;
                      transicionarFabricaMutation.mutate({
                        contaIds: [contaFabrica.id],
                        setorDestino: "faturamento",
                        statusDestino: "devolvido_erro",
                        registrarErro: {
                          tipoErro: "outro",
                          codigoItem: null,
                          descricaoErro: descricaoErro.trim(),
                          impactoFinanceiro: 0,
                        },
                        observacao: `Devolvido via Conta Convênio: ${descricaoErro.trim()}`,
                      });
                    }}
                  >
                    <Undo2 className="h-3.5 w-3.5 mr-1.5" />
                    Devolver p/ Faturamento (Erro)
                  </Button>
                )}

                {contaFabrica.setorAtual === "auditoria_interna" && (
                  <Button
                    size="sm"
                    className="bg-purple-600 hover:bg-purple-700 text-white"
                    disabled={transicionarFabricaMutation.isPending}
                    onClick={() =>
                      transicionarFabricaMutation.mutate({
                        contaIds: [contaFabrica.id],
                        setorDestino: "auditoria_externa",
                        observacao: "Aprovado na Auditoria Interna via Conta Convênio",
                      })
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                    Aprovar → Auditoria Externa
                  </Button>
                )}

                {contaFabrica.setorAtual === "auditoria_externa" && (
                  <Button
                    size="sm"
                    className="bg-amber-600 hover:bg-amber-700 text-white"
                    disabled={transicionarFabricaMutation.isPending}
                    onClick={() =>
                      transicionarFabricaMutation.mutate({
                        contaIds: [contaFabrica.id],
                        setorDestino: "limpeza_prontuario",
                        observacao: "Aprovado na Auditoria Externa → Limpeza de Prontuários",
                      })
                    }
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                    Aprovar → Limpeza de Prontuários
                  </Button>
                )}

                <Button
                  size="sm"
                  variant="ghost"
                  className="text-indigo-700 hover:bg-indigo-100"
                  onClick={() => setLocation("/fabrica-faturamento")}
                >
                  Abrir Fábrica
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Informações da Conta */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Receipt className="h-5 w-5" />
              Informações da Conta
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="flex items-start gap-3">
                <Hash className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">
                    Número da Conta
                  </p>
                  <p className="font-semibold font-mono">{numeroConta}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Package className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Convênio</p>
                  <p className="font-semibold">
                    {primeiroItem?.convenio || "-"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <User className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Paciente</p>
                  <p className="font-semibold">
                    {primeiroItem?.pacienteNome || "-"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CreditCard className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Carteirinha</p>
                  <p className="font-semibold">
                    {primeiroItem?.carteiraBeneficiario || "-"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Calendar className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Data Execução</p>
                  <p className="font-semibold">
                    {formatDateBR(primeiroItem?.dataExecucao)}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Database className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Origem</p>
                  <p className="font-semibold">
                    {primeiroItem?.origem === "BANCO_CLIENTE"
                      ? "Banco Hospital"
                      : primeiroItem?.origem || "-"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <DollarSign className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">Valor Total</p>
                  <p className="font-semibold text-green-600">
                    {formatCurrency(resumoGeral?.valorTotal)}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <FileText className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm text-muted-foreground">
                    Total de Itens
                  </p>
                  <p className="font-semibold">
                    {resumoGeral?.totalItens || 0}
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* KPIs por Tipo */}
        <div>
          <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
            <Activity className="h-5 w-5" />
            Valores por Tipo de Item
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card "Todos" */}
            <Card 
              className={`cursor-pointer transition-all ${!tipoFiltro ? "ring-2 ring-primary" : "hover:shadow-md"}`}
              onClick={() => setTipoFiltro(null)}
            >
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Todos</p>
                    <p className="text-2xl font-bold text-emerald-600">
                      {formatCurrency(resumoGeral?.valorTotal)}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {resumoGeral?.totalItens || 0} itens
                    </p>
                  </div>
                  <div className="p-3 rounded-full bg-gray-100 text-gray-800">
                    <FileText className="h-6 w-6" />
                  </div>
                </div>
              </CardContent>
            </Card>
            {resumoPorTipo.map((kpi: any) => {
              const TipoIcon = getTipoIcon(kpi.tipoItem);
              const tipoColor = getTipoColor(kpi.tipoItem);
              const isActive = tipoFiltro === kpi.tipoItem;
              
              return (
                <Card 
                  key={kpi.tipoItem} 
                  className={`cursor-pointer transition-all ${isActive ? "ring-2 ring-primary" : "hover:shadow-md"}`}
                  onClick={() => setTipoFiltro(isActive ? null : kpi.tipoItem)}
                >
                  <CardContent className="pt-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-muted-foreground">
                          {kpi.tipoItem || "Outros"}
                        </p>
                        <p className="text-2xl font-bold text-emerald-600">
                          {formatCurrency(kpi.valorTotal)}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          {kpi.totalItens}{" "}
                          {kpi.totalItens === 1 ? "item" : "itens"}
                        </p>
                      </div>
                      <div className={`p-3 rounded-full ${tipoColor}`}>
                        <TipoIcon className="h-6 w-6" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Totais de Análise */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Card className="bg-gradient-to-br from-blue-50 to-blue-100 dark:from-blue-950 dark:to-blue-900">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">
                    Total de Itens
                  </p>
                  <p className="text-3xl font-bold">
                    {resumoGeral?.totalItens || 0}
                  </p>
                </div>
                <FileText className="h-10 w-10 text-blue-500" />
              </div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-green-50 to-green-100 dark:from-green-950 dark:to-green-900">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Conformes</p>
                  <p className="text-3xl font-bold text-green-600">
                    {Number(resumoGeral?.totalConformes || 0)}
                  </p>
                </div>
                <CheckCircle2 className="h-10 w-10 text-green-500" />
              </div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-red-50 to-red-100 dark:from-red-950 dark:to-red-900">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Divergentes</p>
                  <p className="text-3xl font-bold text-red-600">
                    {totalDivergentesExibido}
                  </p>
                </div>
                <AlertTriangle className="h-10 w-10 text-red-500" />
              </div>
              {divergenciasData?.resumo?.porSeveridade &&
                totalDivergentesExibido > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-red-200/50">
                  {divergenciasData.resumo.porSeveridade.critico > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-red-200/60 text-red-800">
                        <XCircle className="h-3 w-3" />
                        {divergenciasData.resumo.porSeveridade.critico} crítico
                        {divergenciasData.resumo.porSeveridade.critico > 1
                          ? "s"
                          : ""}
                    </span>
                  )}
                  {divergenciasData.resumo.porSeveridade.alerta > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-orange-200/60 text-orange-800">
                        <AlertTriangle className="h-3 w-3" />
                        {divergenciasData.resumo.porSeveridade.alerta} alerta
                        {divergenciasData.resumo.porSeveridade.alerta > 1
                          ? "s"
                          : ""}
                    </span>
                  )}
                  {divergenciasData.resumo.porSeveridade.aviso > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-yellow-200/60 text-yellow-800">
                        <AlertTriangle className="h-3 w-3" />
                        {divergenciasData.resumo.porSeveridade.aviso} aviso
                        {divergenciasData.resumo.porSeveridade.aviso > 1
                          ? "s"
                          : ""}
                    </span>
                  )}
                  {(divergenciasData.resumo.porTipo?.ITEM_FALTANTE || 0) > 0 && (
                    <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-red-600 text-white font-semibold">
                      {divergenciasData.resumo.porTipo.ITEM_FALTANTE} faltante
                      {divergenciasData.resumo.porTipo.ITEM_FALTANTE > 1
                        ? "s"
                        : ""}
                    </span>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-emerald-50 to-emerald-100 dark:from-emerald-950 dark:to-emerald-900">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Valor Total</p>
                  <p className="text-3xl font-bold text-emerald-600">
                    {formatCurrency(resumoGeral?.valorTotal)}
                  </p>
                </div>
                <DollarSign className="h-10 w-10 text-emerald-500" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Card de Comparativo de Reimportação */}
        {comparativoReimport && (
          <Card className="border-2 border-amber-400 bg-gradient-to-br from-amber-50 to-orange-50 dark:from-amber-950/30 dark:to-orange-950/30">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <RefreshCw className="h-5 w-5" />
                  Resultado da Reimportação
                </CardTitle>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => setComparativoReimport(null)}
                >
                  <XCircle className="h-4 w-4" />
                </Button>
              </div>
              <CardDescription className="text-amber-700 dark:text-amber-400">
                Comparação entre os dados anteriores e os dados recém importados
                do banco do hospital
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {/* Resumo Geral - Valores */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-white/70 dark:bg-gray-800/50 border">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">
                    Valor Anterior
                  </p>
                  <p className="text-xl font-bold text-gray-600 dark:text-gray-300">
                    {formatCurrency(comparativoReimport.valorAnterior)}
                  </p>
                </div>
                <div className="p-4 rounded-lg bg-white/70 dark:bg-gray-800/50 border">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">
                    Valor Atual
                  </p>
                  <p className="text-xl font-bold text-emerald-600">
                    {formatCurrency(comparativoReimport.valorNovo)}
                  </p>
                </div>
                <div
                  className={`p-4 rounded-lg border ${
                    comparativoReimport.diferencaValor > 0
                      ? "bg-green-50 dark:bg-green-950/30 border-green-200"
                      : comparativoReimport.diferencaValor < 0
                        ? "bg-red-50 dark:bg-red-950/30 border-red-200"
                        : "bg-gray-50 dark:bg-gray-800/50 border-gray-200"
                  }`}
                >
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">
                    Diferença Total
                  </p>
                  <p
                    className={`text-xl font-bold ${
                  comparativoReimport.diferencaValor > 0 
                        ? "text-green-600"
                    : comparativoReimport.diferencaValor < 0 
                          ? "text-red-600"
                          : "text-gray-500"
                    }`}
                  >
                    {comparativoReimport.diferencaValor > 0 ? "+" : ""}
                    {formatCurrency(comparativoReimport.diferencaValor)}
                  </p>
                </div>
              </div>

              {/* Detalhamento da Diferença */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="p-4 rounded-lg bg-white/70 dark:bg-gray-800/50 border">
                  <p className="text-xs text-muted-foreground uppercase tracking-wider">
                    Itens
                  </p>
                  <p className="text-sm mt-1">
                    <span className="font-semibold">
                      {comparativoReimport.totalItensAnterior}
                    </span>
                    <span className="text-muted-foreground mx-2">→</span>
                    <span className="font-semibold">
                      {comparativoReimport.totalItensNovo}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {comparativoReimport.itensAdicionados > 0 && (
                      <Badge className="bg-green-100 text-green-800 text-xs">
                        +{comparativoReimport.itensAdicionados} novo
                        {comparativoReimport.itensAdicionados > 1 ? "s" : ""}
                      </Badge>
                    )}
                    {comparativoReimport.itensRemovidos > 0 && (
                      <Badge className="bg-red-100 text-red-800 text-xs">
                        -{comparativoReimport.itensRemovidos} removido
                        {comparativoReimport.itensRemovidos > 1 ? "s" : ""}
                      </Badge>
                    )}
                    {comparativoReimport.itensAlterados.length > 0 && (
                      <Badge className="bg-amber-100 text-amber-800 text-xs">
                        {comparativoReimport.itensAlterados.length} alteraçõ
                        {comparativoReimport.itensAlterados.length > 1
                          ? "es"
                          : "ão"}
                      </Badge>
                    )}
                    {comparativoReimport.itensAlterados.length === 0 &&
                      comparativoReimport.itensAdicionados === 0 &&
                      comparativoReimport.itensRemovidos === 0 && (
                        <Badge className="bg-gray-100 text-gray-600 text-xs">
                          Nenhuma alteração detectada
                        </Badge>
                    )}
                  </div>
                </div>
                {comparativoReimport.valorItensRemovidos > 0 && (
                  <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200">
                    <p className="text-xs text-red-600 uppercase tracking-wider">
                      Valor Itens Excluídos
                    </p>
                    <p className="text-xl font-bold text-red-600">
                      -{formatCurrency(comparativoReimport.valorItensRemovidos)}
                    </p>
                    <p className="text-xs text-red-500 mt-1">
                      {comparativoReimport.itensRemovidos}{" "}
                      {comparativoReimport.itensRemovidos === 1
                        ? "item removido"
                        : "itens removidos"}
                    </p>
                  </div>
                )}
                {comparativoReimport.valorItensAdicionados > 0 && (
                  <div className="p-4 rounded-lg bg-green-50 dark:bg-green-950/30 border border-green-200">
                    <p className="text-xs text-green-600 uppercase tracking-wider">
                      Valor Itens Adicionados
                    </p>
                    <p className="text-xl font-bold text-green-600">
                      +
                      {formatCurrency(
                        comparativoReimport.valorItensAdicionados
                      )}
                    </p>
                    <p className="text-xs text-green-500 mt-1">
                      {comparativoReimport.itensAdicionados}{" "}
                      {comparativoReimport.itensAdicionados === 1
                        ? "item novo"
                        : "itens novos"}
                    </p>
                  </div>
                )}
                {comparativoReimport.diferencaAlteracoes !== 0 && (
                  <div
                    className={`p-4 rounded-lg border ${
                      comparativoReimport.diferencaAlteracoes > 0
                        ? "bg-blue-50 dark:bg-blue-950/30 border-blue-200"
                        : "bg-orange-50 dark:bg-orange-950/30 border-orange-200"
                    }`}
                  >
                    <p className="text-xs text-muted-foreground uppercase tracking-wider">
                      Dif. Alterações de Valor
                    </p>
                    <p
                      className={`text-xl font-bold ${
                    comparativoReimport.diferencaAlteracoes > 0 
                          ? "text-blue-600"
                          : "text-orange-600"
                      }`}
                    >
                      {comparativoReimport.diferencaAlteracoes > 0 ? "+" : ""}
                      {formatCurrency(comparativoReimport.diferencaAlteracoes)}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {comparativoReimport.itensAlterados.length}{" "}
                      {comparativoReimport.itensAlterados.length === 1
                        ? "item com valor alterado"
                        : "itens com valor alterado"}
                    </p>
                  </div>
                )}
              </div>

              {/* Tabela de Itens Excluídos */}
              {comparativoReimport.listaItensRemovidos &&
                comparativoReimport.listaItensRemovidos.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold mb-3 flex items-center gap-2 text-red-700 dark:text-red-400">
                    <Trash2 className="h-4 w-4" />
                      Itens Excluídos ({comparativoReimport.itensRemovidos}) —
                      Total:{" "}
                      {formatCurrency(comparativoReimport.valorItensRemovidos)}
                  </h3>
                  <div className="rounded-md border border-red-200 overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-red-50 dark:bg-red-950/20">
                            <TableHead className="font-semibold">
                              Código
                            </TableHead>
                            <TableHead className="font-semibold">
                              Descrição
                            </TableHead>
                            <TableHead className="font-semibold text-center">
                              Qtd
                            </TableHead>
                            <TableHead className="font-semibold text-right">
                              Valor
                            </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                          {comparativoReimport.listaItensRemovidos.map(
                            (item, idx) => (
                              <TableRow
                                key={idx}
                                className="bg-red-50/30 dark:bg-red-950/10"
                              >
                                <TableCell className="font-mono text-sm text-red-700">
                                  {item.codigoItem}
                                </TableCell>
                                <TableCell className="text-sm max-w-[250px] truncate text-red-700">
                                  {item.descricaoItem}
                                </TableCell>
                                <TableCell className="text-center text-red-600">
                                  {item.quantidade}
                                </TableCell>
                                <TableCell className="text-right font-mono text-red-600 font-semibold line-through">
                                  {item.valorTotal}
                                </TableCell>
                          </TableRow>
                            )
                          )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Tabela de Itens Adicionados */}
              {comparativoReimport.listaItensAdicionados &&
                comparativoReimport.listaItensAdicionados.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold mb-3 flex items-center gap-2 text-green-700 dark:text-green-400">
                    <Plus className="h-4 w-4" />
                      Itens Adicionados ({comparativoReimport.itensAdicionados})
                      — Total:{" "}
                      {formatCurrency(
                        comparativoReimport.valorItensAdicionados
                      )}
                  </h3>
                  <div className="rounded-md border border-green-200 overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-green-50 dark:bg-green-950/20">
                            <TableHead className="font-semibold">
                              Código
                            </TableHead>
                            <TableHead className="font-semibold">
                              Descrição
                            </TableHead>
                            <TableHead className="font-semibold text-center">
                              Qtd
                            </TableHead>
                            <TableHead className="font-semibold text-right">
                              Valor
                            </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                          {comparativoReimport.listaItensAdicionados.map(
                            (item, idx) => (
                              <TableRow
                                key={idx}
                                className="bg-green-50/30 dark:bg-green-950/10"
                              >
                                <TableCell className="font-mono text-sm text-green-700">
                                  {item.codigoItem}
                                </TableCell>
                                <TableCell className="text-sm max-w-[250px] truncate text-green-700">
                                  {item.descricaoItem}
                                </TableCell>
                                <TableCell className="text-center text-green-600">
                                  {item.quantidade}
                                </TableCell>
                                <TableCell className="text-right font-mono text-green-600 font-semibold">
                                  {item.valorTotal}
                                </TableCell>
                          </TableRow>
                            )
                          )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Tabela de Itens Alterados */}
              {comparativoReimport.itensAlterados.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold mb-3 flex items-center gap-2 text-amber-800 dark:text-amber-300">
                    <Pencil className="h-4 w-4" />
                    Itens com Valor Alterado (
                    {comparativoReimport.itensAlterados.length})
                  </h3>
                  <div className="rounded-md border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-amber-50 dark:bg-amber-950/20">
                          <TableHead className="font-semibold">
                            Código
                          </TableHead>
                          <TableHead className="font-semibold">
                            Descrição
                          </TableHead>
                          <TableHead className="font-semibold">Campo</TableHead>
                          <TableHead className="font-semibold text-right">
                            Valor Anterior
                          </TableHead>
                          <TableHead className="font-semibold text-center">
                            →
                          </TableHead>
                          <TableHead className="font-semibold text-right">
                            Valor Atual
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {comparativoReimport.itensAlterados.map((item, idx) => (
                          <TableRow
                            key={idx}
                            className="bg-white dark:bg-gray-900"
                          >
                            <TableCell className="font-mono text-sm">
                              {item.codigoItem}
                            </TableCell>
                            <TableCell className="text-sm max-w-[200px] truncate">
                              {item.descricaoItem}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs">
                                {item.campo}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-red-600 line-through">
                              {item.valorAntigo}
                            </TableCell>
                            <TableCell className="text-center text-muted-foreground">
                              →
                            </TableCell>
                            <TableCell className="text-right font-mono text-green-600 font-semibold">
                              {item.valorNovo}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              {/* Status dos Ajustes da Auditoria */}
              {comparativoReimport.statusAjustesAuditoria &&
                comparativoReimport.statusAjustesAuditoria.length > 0 && (
                <div className="mt-6">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold flex items-center gap-2 text-purple-800 dark:text-purple-300">
                      <Shield className="h-4 w-4" />
                        Verificação dos Ajustes da Auditoria (
                        {comparativoReimport.statusAjustesAuditoria.length})
                    </h3>
                    <div className="flex gap-2">
                        {(comparativoReimport.totalAjustesCorrigidos || 0) >
                          0 && (
                        <Badge className="bg-green-100 text-green-800 text-xs">
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                            {comparativoReimport.totalAjustesCorrigidos}{" "}
                            corrigido
                            {(comparativoReimport.totalAjustesCorrigidos || 0) >
                            1
                              ? "s"
                              : ""}
                        </Badge>
                      )}
                        {(comparativoReimport.totalAjustesParciais || 0) >
                          0 && (
                        <Badge className="bg-amber-100 text-amber-800 text-xs">
                            {comparativoReimport.totalAjustesParciais} parcial
                            {(comparativoReimport.totalAjustesParciais || 0) > 1
                              ? "is"
                              : ""}
                        </Badge>
                      )}
                        {(comparativoReimport.totalAjustesNaoCorrigidos || 0) >
                          0 && (
                        <Badge className="bg-red-100 text-red-800 text-xs">
                          <XCircle className="h-3 w-3 mr-1" />
                            {comparativoReimport.totalAjustesNaoCorrigidos} não
                            corrigido
                            {(comparativoReimport.totalAjustesNaoCorrigidos ||
                              0) > 1
                              ? "s"
                              : ""}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="rounded-md border border-purple-200 overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-purple-100 dark:bg-purple-950/40">
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Status
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Tipo
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Código
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Data Exec.
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Descrição
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200 text-center">
                              Auditoria
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200 text-center">
                              Atual (Banco)
                            </TableHead>
                            <TableHead className="font-bold text-purple-900 dark:text-purple-200">
                              Observação
                            </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                          {comparativoReimport.statusAjustesAuditoria.map(
                            (aj, idx) => {
                              const statusColor =
                                aj.status === "corrigido"
                                  ? "text-green-700 bg-green-50 dark:bg-green-950/20"
                                  : aj.status === "parcialmente_corrigido"
                                    ? "text-amber-700 bg-amber-50 dark:bg-amber-950/20"
                                    : "text-red-700 bg-red-50 dark:bg-red-950/20";
                              const statusIcon =
                                aj.status === "corrigido" ? (
                                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                                ) : aj.status === "parcialmente_corrigido" ? (
                                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                                ) : (
                                  <XCircle className="h-4 w-4 text-red-600" />
                                );
                              const statusLabel =
                                aj.status === "corrigido"
                                  ? "Corrigido"
                                  : aj.status === "parcialmente_corrigido"
                                    ? "Parcial"
                                    : aj.status === "item_nao_encontrado"
                                      ? "Não Encontrado"
                                      : "Não Corrigido";

                          // Formatar o que a auditoria pediu
                              let auditoriaTexto = "";
                              if (aj.tipoAjuste === "ALTERAR_QUANTIDADE") {
                                auditoriaTexto = `Qtd: ${aj.quantidadeOriginal || "?"} → ${aj.quantidadeAjustada || "?"}`;
                              } else if (aj.tipoAjuste === "ALTERAR_VALOR") {
                                auditoriaTexto = `R$ ${parseFloat(aj.valorOriginal || "0").toFixed(2)} → R$ ${parseFloat(aj.valorAjustado || "0").toFixed(2)}`;
                              } else if (aj.tipoAjuste === "ADICIONAR_ITEM") {
                                auditoriaTexto = `Adicionar (Qtd: ${aj.quantidadeAjustada || "?"})`;
                              } else if (aj.tipoAjuste === "REMOVER_ITEM") {
                            auditoriaTexto = `Remover item`;
                          } else {
                            auditoriaTexto = aj.tipoAjuste;
                          }

                          // Valor atual do banco
                              let atualTexto = "-";
                              if (
                                aj.quantidadeAtual !== null &&
                                aj.valorAtual !== null
                              ) {
                                atualTexto = `Qtd: ${aj.quantidadeAtual} / R$ ${parseFloat(aj.valorAtual || "0").toFixed(2)}`;
                          } else if (aj.quantidadeAtual !== null) {
                            atualTexto = `Qtd: ${aj.quantidadeAtual}`;
                          } else if (aj.valorAtual !== null) {
                                atualTexto = `R$ ${parseFloat(aj.valorAtual || "0").toFixed(2)}`;
                          }

                          // Tipo badge
                              const tipoBadge =
                                aj.tipoAjuste === "ALTERAR_QUANTIDADE"
                                  ? "Qtd"
                                  : aj.tipoAjuste === "ALTERAR_VALOR"
                                    ? "Valor"
                                    : aj.tipoAjuste === "ADICIONAR_ITEM"
                                      ? "+ Item"
                                      : aj.tipoAjuste === "REMOVER_ITEM"
                                        ? "- Item"
                                  : aj.tipoAjuste;

                          return (
                                <TableRow
                                  key={idx}
                                  className={`${statusColor} border-b-2 border-opacity-30 ${aj.status === "corrigido" ? "border-green-400" : aj.status === "parcialmente_corrigido" ? "border-amber-400" : "border-red-400"}`}
                                >
                              <TableCell>
                                <div className="flex items-center gap-2 min-w-[120px]">
                                      <div
                                        className={`p-1.5 rounded-full ${aj.status === "corrigido" ? "bg-green-200 dark:bg-green-900" : aj.status === "parcialmente_corrigido" ? "bg-amber-200 dark:bg-amber-900" : "bg-red-200 dark:bg-red-900"}`}
                                      >
                                    {statusIcon}
                                  </div>
                                      <span className="text-sm font-bold">
                                        {statusLabel}
                                      </span>
                                </div>
                              </TableCell>
                              <TableCell>
                                    <Badge
                                      variant="outline"
                                      className={`text-xs font-bold px-2 py-1 ${aj.tipoAjuste === "ADICIONAR_ITEM" ? "bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-900 dark:text-blue-200" : aj.tipoAjuste === "REMOVER_ITEM" ? "bg-red-100 text-red-800 border-red-300 dark:bg-red-900 dark:text-red-200" : "bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-900 dark:text-purple-200"}`}
                                    >
                                      {tipoBadge}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="font-mono text-sm font-bold">
                                    {aj.codigoItem}
                                  </TableCell>
                                  <TableCell className="text-sm font-medium text-blue-700 dark:text-blue-300">
                                    {aj.dataExecucao || "-"}
                                  </TableCell>
                                  <TableCell className="text-sm max-w-[200px] truncate font-medium">
                                    {aj.descricaoItem}
                                  </TableCell>
                                  <TableCell className="text-center text-sm font-bold">
                                    {auditoriaTexto}
                                  </TableCell>
                                  <TableCell className="text-center text-sm font-bold">
                                    {atualTexto}
                                  </TableCell>
                                  <TableCell className="text-sm max-w-[220px] font-medium">
                                    {aj.observacao}
                                  </TableCell>
                            </TableRow>
                          );
                            }
                          )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Tabs: Itens, Divergências e Auditoria */}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList
            className={`grid w-full ${exibirContextoMedico ? "grid-cols-8 max-w-6xl" : "grid-cols-7 max-w-5xl"}`}
          >
            <TabsTrigger value="itens" className="flex items-center gap-2">
              <FileText className="h-4 w-4" />
              Itens ({itensData?.items?.length || 0}{!tipoFiltro && procedimentosMedicosInformativos.length > 0 ? ` + ${procedimentosMedicosInformativos.length} médico(s)` : ""})
            </TabsTrigger>
            <TabsTrigger
              value="divergencias"
              className="flex items-center gap-2"
            >
              <AlertTriangle className="h-4 w-4" />
              Divergências ({divergenciasData?.divergencias?.length || 0})
            </TabsTrigger>
            <TabsTrigger
              value="prontuario-clinico"
              className="flex items-center gap-2 text-blue-700 bg-blue-50/50 hover:bg-blue-100 data-[state=active]:bg-blue-100 data-[state=active]:text-blue-900 border-x border-white"
            >
              <Pill className="h-4 w-4" />
              Apoio Clínico
            </TabsTrigger>
            {exibirContextoMedico ? (
              <TabsTrigger
                value="contexto-medico"
                className="flex items-center gap-2 text-sky-700 bg-sky-50/50 hover:bg-sky-100 data-[state=active]:bg-sky-100 data-[state=active]:text-sky-900 border-x border-white"
              >
                <Stethoscope className="h-4 w-4" />
                Contexto médico
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="falhas" className="flex items-center gap-2">
              <FileWarning className="h-4 w-4" />
              Falta Doc ({falhasData?.length || 0})
            </TabsTrigger>
            <TabsTrigger value="ajustes" className="flex items-center gap-2">
              <Wrench className="h-4 w-4" />
              Ajustes ({ajustesData?.length || 0})
            </TabsTrigger>
            <TabsTrigger value="auditoria" className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4" />
              Auditoria ({feedbackResumo.total})
            </TabsTrigger>
            <TabsTrigger
              value="relatorio-faturista"
              className="flex items-center gap-2"
            >
              <ClipboardList className="h-4 w-4" />
              Rel. Faturista
            </TabsTrigger>
          </TabsList>

          {/* Tab: Itens */}
          <TabsContent value="itens">
            <Card>
              <CardHeader className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                <CardTitle className="text-lg flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Itens da Conta {tipoFiltro && `- ${tipoFiltro}`}
                </CardTitle>
                {auditoriaCascataAutoQuery.data && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {auditoriaCascataAutoQuery.data.acomodacaoDetectada !== "nao_identificada" && (
                      <Badge variant="outline" className="border-indigo-300 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/30 dark:text-indigo-200">
                        Acomodação auto: {auditoriaCascataAutoQuery.data.acomodacaoDetectada} ({auditoriaCascataAutoQuery.data.fatorHonorariosPlano.toFixed(2)}x)
                      </Badge>
                    )}
                    <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800">
                      Conformes: {auditoriaCascataAutoQuery.data.resumo.itensConformes}
                    </Badge>
                    <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                      Divergentes: {auditoriaCascataAutoQuery.data.resumo.itensDivergentes}
                    </Badge>
                    {auditoriaCascataAutoQuery.data.resumo.itensCodigoInvalido > 0 && (
                      <Badge variant="destructive" className="text-xs">
                        ⚠ {auditoriaCascataAutoQuery.data.resumo.itensCodigoInvalido} cód. ausente(s) Simpro/Brasíndice
                      </Badge>
                    )}
                    <Badge variant="secondary">
                      Dif. Regras: R$ {auditoriaCascataAutoQuery.data.resumo.diferencaTotalAuditada.toFixed(2)}
                    </Badge>
                    {convenioResolvidoConta && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                        onClick={() => setHubConvenioAberto(true)}
                      >
                        Hub {convenioResolvidoConta.nome}
                      </Button>
                    )}
                  </div>
                )}
              </CardHeader>
              <CardContent>
                {params.get("origem") === "XML" && !fabricaContaIdUrl && !resumoIdUrl && !isLoading && !!itensData?.items.length && (
                  <CobrancaContratualAviso
                    key={JSON.stringify([estabelecimentoId, numeroConta, loteExibicao, arquivoExibicao, competencia])}
                    escopo={{ estabelecimentoId, numeroConta, numeroLote: loteExibicao, arquivoId: arquivoExibicao, competencia }}
                  />
                )}
                {isLoading ? (
                  <div className="space-y-4">
                    {[1, 2, 3, 4, 5].map(i => (
                      <Skeleton key={i} className="h-12 w-full" />
                    ))}
                  </div>
                ) : !itensData?.items?.length ? (
                  <div className="text-center py-8">
                    <FileText className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                    <p className="text-muted-foreground">
                      Nenhum item encontrado para esta conta
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>#</TableHead>
                          <TableHead>Tipo</TableHead>
                          <TableHead>Código</TableHead>
                          <TableHead>Descrição</TableHead>
                          <TableHead>Setor</TableHead>
                          <TableHead>Data Exec.</TableHead>
                          <TableHead className="text-right">Qtd</TableHead>
                          <TableHead className="text-right">
                            Valor Unit.
                          </TableHead>
                          <TableHead className="text-right">
                            Valor Total
                          </TableHead>
                          <TableHead className="text-right">
                            Esperado (Regra)
                          </TableHead>
                          <TableHead className="text-right">
                            Diferença
                          </TableHead>
                          <TableHead>Regra / Origem</TableHead>
                          <TableHead>Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {itensData.items.map((item: any, index: number) => {
                          const TipoIcon = getTipoIcon(item.tipoItem);
                          const tipoColor = getTipoColor(item.tipoItem);
                          const hasDivergencias =
                            item.divergencias &&
                            (item.divergencias as any[]).length > 0;
                          const auditItem = mapaAuditoriaCascata.get(Number(item.id));
                          const ehAlertaCodigo =
                            auditItem?.camadaVencedora === "codigo_ausente_simpro" ||
                            auditItem?.camadaVencedora === "codigo_ausente_brasindice";
                          
                          return (
                            <TableRow
                              key={item.id || index}
                              className={
                                ehAlertaCodigo
                                  ? "bg-amber-50/60 dark:bg-amber-950/20"
                                  : hasDivergencias
                                    ? "bg-red-50/50"
                                    : ""
                              }
                            >
                              <TableCell className="font-medium">
                                {index + 1}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className={tipoColor}>
                                  <TipoIcon className="h-3 w-3 mr-1" />
                                  {item.tipoItem || "-"}
                                </Badge>
                              </TableCell>
                              <TableCell className="font-mono text-sm">
                                {item.codigoItem || "-"}
                              </TableCell>
                              <TableCell
                                className="max-w-xs truncate"
                                title={item.descricaoItem}
                              >
                                {item.descricaoItem || "-"}
                              </TableCell>
                              <TableCell>
                                {item.setor ? (
                                  <Badge
                                    variant="outline"
                                    className="text-xs bg-blue-50 text-blue-700 border-blue-200"
                                  >
                                    {item.setor}
                                  </Badge>
                                ) : (
                                  "-"
                                )}
                              </TableCell>
                              <TableCell>
                                {formatDateBR(item.dataExecucao)}
                              </TableCell>
                              <TableCell className="text-right">
                                {item.quantidade || 1}
                              </TableCell>
                              <TableCell className="text-right">
                                {formatCurrency(item.valorUnitario)}
                              </TableCell>
                              <TableCell className="text-right font-semibold text-emerald-600">
                                {formatCurrency(item.valorTotal)}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs">
                                {auditItem?.valorTotalEsperado != null
                                  ? formatCurrency(auditItem.valorTotalEsperado)
                                  : "—"}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs">
                                {auditItem?.diferencaTotal != null ? (
                                  <span
                                    className={
                                      Math.abs(auditItem.diferencaTotal) <= 0.05
                                        ? "text-emerald-600 font-medium"
                                        : "text-red-600 font-semibold"
                                    }
                                  >
                                    {formatCurrency(auditItem.diferencaTotal)}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell className="max-w-[200px]">
                                {auditItem ? (
                                  <div className="space-y-0.5" title={auditItem.detalheCalculo}>
                                    <Badge
                                      variant={
                                        auditItem.status === "conforme"
                                          ? "default"
                                          : auditItem.status === "divergente" || ehAlertaCodigo
                                            ? "destructive"
                                            : "secondary"
                                      }
                                      className="text-[10px]"
                                    >
                                      {auditItem.camadaVencedora === "codigo_ausente_simpro"
                                        ? "⚠ Cód. ausente SIMPRO"
                                        : auditItem.camadaVencedora === "codigo_ausente_brasindice"
                                          ? "⚠ Cód. ausente BRASÍNDICE"
                                          : auditItem.camadaVencedora === "sem_tabela_convenio"
                                            ? "Sem tabela convênio"
                                            : auditItem.camadaVencedora}
                                    </Badge>
                                    <div className="text-[10px] text-muted-foreground truncate">
                                      {auditItem.detalheCalculo}
                                    </div>
                                  </div>
                                ) : (
                                  "—"
                                )}
                              </TableCell>
                              <TableCell>
                                <StatusBadge
                                  status={item.statusAnalise || "pendente"}
                                />
                              </TableCell>
                            </TableRow>
                          );
                        })}
                        {!tipoFiltro
                          ? procedimentosMedicosInformativos.map((procedimento, index) => {
                              const profissionais = procedimento.profissionais
                                .map(profissional => profissional.nome)
                                .filter(Boolean)
                                .join(", ");
                              return (
                                <TableRow
                                  key={`medico-${procedimento.codigo}-${procedimento.dataExecucao ?? "sem-data"}-${index}`}
                                  className="bg-sky-50/60"
                                >
                                  <TableCell className="font-medium">
                                    {(itensData?.items?.length || 0) + index + 1}
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      variant="outline"
                                      className="border-sky-300 bg-sky-100 text-sky-800"
                                    >
                                      <Stethoscope className="mr-1 h-3 w-3" />
                                      Médico direto
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="font-mono text-sm">
                                    {procedimento.codigo || "-"}
                                  </TableCell>
                                  <TableCell
                                    className="max-w-xs truncate"
                                    title={profissionais || procedimento.descricao}
                                  >
                                    {procedimento.descricao || "Procedimento médico informativo"}
                                    {profissionais ? (
                                      <span className="block text-xs text-muted-foreground">
                                        {profissionais}
                                      </span>
                                    ) : null}
                                  </TableCell>
                                  <TableCell>-</TableCell>
                                  <TableCell>{formatDateBR(procedimento.dataExecucao)}</TableCell>
                                  <TableCell className="text-right">—</TableCell>
                                  <TableCell className="text-right">—</TableCell>
                                  <TableCell className="text-right font-semibold text-sky-700">
                                    —
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      variant="outline"
                                      className="border-sky-300 text-sky-800"
                                    >
                                      Informativo
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              );
                            })
                          : null}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            {exibirContextoMedico &&
            !contextoMedicoItens.isLoading &&
            procedimentosMedicosInformativos.length === 0 ? (
              <p className="px-1 text-sm text-muted-foreground">
                Nenhum procedimento médico foi associado com segurança a esta versão hospitalar ainda.
              </p>
            ) : null}
          </TabsContent>

          {/* Tab: Divergências */}
          <TabsContent value="divergencias" className="space-y-4">
            {resumoContextoMedicoExibido ? (
              <Card className={resumoContextoMedicoExibido.estado === "incompleto" ? "border-amber-300 bg-amber-50/60" : resumoContextoMedicoExibido.itensFaltantes > 0 ? "border-orange-300 bg-orange-50/60" : "border-emerald-300 bg-emerald-50/60"}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Stethoscope className="h-5 w-5 text-sky-700" />
                    Resultado informativo do XML de honorários
                  </CardTitle>
                  <CardDescription>
                    {resumoContextoMedicoExibido.mensagem ?? "Resultado médico informativo."} Os apontamentos de composição ficam salvos na tabela de divergências abaixo para auditoria.
                  </CardDescription>
                </CardHeader>
                {resumoContextoMedicoExibido.estado === "incompleto" ||
                (!divergenciasData?.divergencias?.length &&
                  resumoContextoMedicoExibido.divergencias.length > 0) ? (
                  <CardContent>
                    {resumoContextoMedicoExibido.estado === "incompleto" ? (
                      <p className="text-sm text-amber-900">Revise o XML hospitalar e a associação médica na aba "Contexto médico" antes de concluir a conta.</p>
                    ) : (
                      <ul className="space-y-2">
                        {resumoContextoMedicoExibido.divergencias.map(divergencia => (
                          <li key={`${divergencia.codigoItem}-${divergencia.severidade}`} className="rounded-md border border-orange-200 bg-white/80 px-3 py-2 text-sm">
                            <span className="font-medium">{divergencia.descricaoItem || divergencia.codigoItem}</span>
                            <span className="ml-2 text-muted-foreground">({divergencia.codigoItem})</span>
                            <p className="mt-1 text-muted-foreground">{divergencia.mensagem}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardContent>
                ) : null}
              </Card>
            ) : null}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-red-500" />
                    Divergências Encontradas
                  </CardTitle>
                  {/* Filtro por status de feedback */}
                  {divergenciasData?.divergencias?.length ? (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">
                        Filtrar:
                      </span>
                      <Select
                        value={filtroFeedback}
                        onValueChange={setFiltroFeedback}
                      >
                        <SelectTrigger className="w-[180px] h-8">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">
                            Todas ({divergenciasData.divergencias.length})
                          </SelectItem>
                          <SelectItem value="pendente">
                            Pendentes (
                            {
                              divergenciasData.divergencias.filter(
                                (d: any) => !getFeedbackForDiv(d)
                              ).length
                            }
                            )
                          </SelectItem>
                          <SelectItem value="aceitar">
                            Aceitas (
                            {
                              divergenciasData.divergencias.filter(
                                (d: any) =>
                                  getFeedbackForDiv(d)?.decisao === "aceitar"
                              ).length
                            }
                            )
                          </SelectItem>
                          <SelectItem value="rejeitar">
                            Rejeitadas (
                            {
                              divergenciasData.divergencias.filter(
                                (d: any) =>
                                  getFeedbackForDiv(d)?.decisao === "rejeitar"
                              ).length
                            }
                            )
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent>
                {isLoadingDiv ? (
                  <div className="space-y-4">
                    {[1, 2, 3].map(i => (
                      <Skeleton key={i} className="h-12 w-full" />
                    ))}
                  </div>
                ) : !divergenciasData?.divergencias?.length ? (
                  <div className="text-center py-8">
                    <CheckCircle2 className="mx-auto h-12 w-12 text-green-500 mb-4" />
                    <h3 className="text-lg font-medium">
                      Nenhuma divergência encontrada
                    </h3>
                    <p className="text-muted-foreground mb-4">
                      Execute a comparação com padrões para verificar a conta.
                    </p>
                    <Button 
                      variant="outline"
                      onClick={() =>
                        executarComparacaoComContextoMedico()
                      }
                      disabled={compararMutation.isPending}
                    >
                      {compararMutation.isPending ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <BarChart3 className="mr-2 h-4 w-4" />
                      )}
                      Comparar com Padrões
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Banner de Alerta para Itens Faltantes */}
                    {(() => {
                      const itensFaltantes =
                        divergenciasData.divergencias.filter(
                          (d: any) => d.tipo === "ITEM_FALTANTE"
                        );
                      if (itensFaltantes.length === 0) return null;
                      return (
                        <div className="rounded-lg border-2 border-red-500 bg-red-50 p-4 shadow-md">
                          <div className="flex items-start gap-3">
                            <div className="flex-shrink-0 rounded-full bg-red-600 p-2">
                              <AlertTriangle className="h-5 w-5 text-white" />
                            </div>
                            <div className="flex-1">
                              <h4 className="text-base font-bold text-red-800 flex items-center gap-2">
                                ATENÇÃO: {itensFaltantes.length} Item(ns)
                                Faltante(s) na Conta
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white">
                                  AÇÃO NECESSÁRIA
                                </span>
                              </h4>
                              <p className="text-sm text-red-700 mt-1">
                                Os seguintes itens estão definidos no
                                gabarito/regra mas NÃO foram encontrados na
                                conta:
                              </p>
                              <div className="mt-2 space-y-1">
                                {itensFaltantes.map(
                                  (item: any, idx: number) => (
                                    <div
                                      key={idx}
                                      className="flex items-center gap-2 bg-white/70 rounded px-3 py-1.5 border border-red-200"
                                    >
                                    <XCircle className="h-4 w-4 text-red-600 flex-shrink-0" />
                                      <span className="font-mono text-sm font-bold text-red-800">
                                        {item.codigoItem}
                                      </span>
                                      <span className="text-sm text-red-700">
                                        {item.descricaoItem || item.descricao}
                                      </span>
                                      {item.valorEsperado != null && (
                                      <span className="ml-auto text-sm font-medium text-red-600">
                                          Valor esperado: R${" "}
                                          {Number(
                                            item.valorEsperado
                                          ).toLocaleString("pt-BR", {
                                            minimumFractionDigits: 2,
                                          })}
                                      </span>
                                    )}
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        className="ml-auto h-7 text-xs border-red-300 text-red-700 hover:bg-red-100"
                                        onClick={() =>
                                          handleCobrarItemFaltante(item)
                                        }
                                      >
                                        <Plus className="h-3 w-3 mr-1" />
                                        Cobrar Item
                                      </Button>
                                  </div>
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Score de Risco + Resumo de Divergências */}
                    <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                      {/* Score de Risco */}
                      {(() => {
                        const score = divergenciasData.scoreRisco as
                          | number
                          | null;
                        const detalhes = divergenciasData.detalhesRisco as any;
                        const nivel =
                          detalhes?.nivel ||
                          (score != null
                            ? score >= 70
                              ? "CRÍTICO"
                              : score >= 50
                                ? "ALTO"
                                : score >= 30
                                  ? "MÉDIO"
                                  : "BAIXO"
                            : null);
                        if (score == null) return null;
                        return (
                          <Card
                            className={`border-2 ${
                              score >= 70
                                ? "border-red-500 bg-red-50/30"
                                : score >= 40
                                  ? "border-orange-500 bg-orange-50/30"
                                  : "border-green-500 bg-green-50/30"
                            }`}
                          >
                            <CardContent className="p-4">
                              <div className="flex items-center justify-between">
                                <div>
                                  <p className="text-sm text-muted-foreground">
                                    Score de Risco
                                  </p>
                                  <p
                                    className={`text-3xl font-bold ${
                                      score >= 70
                                        ? "text-red-600"
                                        : score >= 40
                                          ? "text-orange-600"
                                          : "text-green-600"
                                    }`}
                                  >
                                    {score}
                                    <span className="text-sm font-normal text-muted-foreground">
                                      /100
                                    </span>
                                  </p>
                                  <p
                                    className={`text-xs font-medium mt-1 ${
                                      nivel === "CRÍTICO"
                                        ? "text-red-600"
                                        : nivel === "ALTO"
                                          ? "text-orange-600"
                                          : nivel === "MÉDIO"
                                            ? "text-yellow-600"
                                            : "text-green-600"
                                    }`}
                                  >
                                    {nivel}
                                  </p>
                                </div>
                                <div
                                  className={`h-12 w-12 rounded-full flex items-center justify-center ${
                                    score >= 70
                                      ? "bg-red-100"
                                      : score >= 40
                                        ? "bg-orange-100"
                                        : "bg-green-100"
                                  }`}
                                >
                                  <Shield
                                    className={`h-6 w-6 ${
                                      score >= 70
                                        ? "text-red-600"
                                        : score >= 40
                                          ? "text-orange-600"
                                          : "text-green-600"
                                    }`}
                                  />
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })()}
                      <Card className="border-red-200">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground">
                                Total Divergências
                              </p>
                              <p className="text-2xl font-bold text-red-600">
                                {divergenciasData.resumo.total}
                              </p>
                            </div>
                            <AlertTriangle className="h-8 w-8 text-red-500" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card className="border-red-200">
                        <CardContent className="p-4">
                          <div>
                            <p className="text-sm text-muted-foreground mb-2">
                              Por Severidade
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {Object.entries(
                                divergenciasData.resumo.porSeveridade
                              ).map(([sev, count]) => (
                                <div
                                  key={sev}
                                  className="flex items-center gap-1"
                                >
                                  <SeveridadeBadge severidade={sev} />
                                  <span className="text-sm font-medium">
                                    ({count as number})
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                      <Card className="border-orange-200">
                        <CardContent className="p-4">
                          <div>
                            <p className="text-sm text-muted-foreground mb-2">
                              Por Tipo
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {Object.entries(
                                divergenciasData.resumo.porTipo
                              ).map(([tipo, count]) => (
                                <Badge
                                  key={tipo}
                                  variant="outline"
                                  className="text-xs"
                                >
                                  {tipo}: {count as number}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                      {/* Card de Feedback do Auditor */}
                      <Card className="border-indigo-200 bg-indigo-50/30">
                        <CardContent className="p-4">
                          <div>
                            <p className="text-sm text-muted-foreground mb-2 flex items-center gap-1">
                              <UserCheck className="h-3.5 w-3.5" />
                              Feedback Auditoria
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <Badge className="bg-green-100 text-green-700 border-green-200 text-xs">
                                <ThumbsUp className="h-3 w-3 mr-1" />
                                {feedbackResumo.aceitas}
                              </Badge>
                              <Badge className="bg-red-100 text-red-700 border-red-200 text-xs">
                                <ThumbsDown className="h-3 w-3 mr-1" />
                                {feedbackResumo.rejeitadas}
                              </Badge>
                              <Badge className="bg-yellow-100 text-yellow-700 border-yellow-200 text-xs">
                                <Clock className="h-3 w-3 mr-1" />
                                {(divergenciasData?.divergencias?.length || 0) -
                                  feedbackResumo.aceitas -
                                  feedbackResumo.rejeitadas}
                              </Badge>
                            </div>
                            {feedbackResumo.total > 0 && (
                              <div className="mt-2">
                                <div className="w-full bg-gray-200 rounded-full h-1.5">
                                  <div 
                                    className="bg-indigo-600 h-1.5 rounded-full transition-all" 
                                    style={{ 
                                      width: `${Math.round((feedbackResumo.total / (divergenciasData?.divergencias?.length || 1)) * 100)}%`,
                                    }}
                                  />
                                </div>
                                <p className="text-xs text-muted-foreground mt-1">
                                  {Math.round(
                                    (feedbackResumo.total /
                                      (divergenciasData?.divergencias?.length ||
                                        1)) *
                                      100
                                  )}
                                  % auditado
                                </p>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    </div>

                    {/* Log de Análise - Padrões/Gabaritos Usados */}
                    {logsAnaliseQuery.data?.logs?.length
                      ? (() => {
                      const logs = logsAnaliseQuery.data.logs;
                      const ultimaAnalise = logs[0];
                          const logsUltimaAnalise = logs.filter(
                            (l: any) =>
                              l.criadoEm &&
                              ultimaAnalise.criadoEm &&
                              Math.abs(
                                new Date(l.criadoEm).getTime() -
                                  new Date(ultimaAnalise.criadoEm).getTime()
                              ) < 5000
                      );
                      return (
                        <Card className="border-indigo-200 bg-indigo-50/30 dark:bg-indigo-950/20">
                          <CardContent className="p-4">
                            <div className="flex items-center justify-between mb-3">
                              <div className="flex items-center gap-2">
                                <FileSearch className="h-4 w-4 text-indigo-600" />
                                    <h4 className="font-semibold text-sm">
                                      Log de Análise - Padrões Utilizados
                                    </h4>
                              </div>
                              <span className="text-xs text-muted-foreground">
                                    Última análise:{" "}
                                    {ultimaAnalise.criadoEm
                                      ? formatDateTimeBR(ultimaAnalise.criadoEm)
                                      : "-"}
                              </span>
                            </div>
                            <div className="space-y-2">
                                  {logsUltimaAnalise.map(
                                    (log: any, idx: number) => (
                                      <div
                                        key={idx}
                                        className="flex items-center gap-3 p-2 rounded-lg bg-white/60 dark:bg-gray-800/40 border border-indigo-100 dark:border-indigo-800"
                                      >
                                        <div
                                          className={`px-2 py-1 rounded text-xs font-medium ${
                                    log.isGabarito === 1 
                                              ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                                              : log.padraoTipo === "nenhum"
                                                ? "bg-gray-100 text-gray-600 border border-gray-200"
                                                : "bg-blue-100 text-blue-800 border border-blue-200"
                                          }`}
                                        >
                                          {log.isGabarito === 1
                                            ? "Gabarito"
                                            : log.padraoTipo === "nenhum"
                                              ? "Nenhum"
                                              : "Padrão"}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                          <p className="text-sm font-medium truncate">
                                            {log.padraoNome || "-"}
                                          </p>
                                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                            {log.setorPadrao && (
                                              <span>
                                                Setor: {log.setorPadrao}
                                              </span>
                                            )}
                                            {log.convenioNome && (
                                              <span>
                                                Convênio: {log.convenioNome}
                                              </span>
                                            )}
                                            {log.motivoSelecao && (
                                              <span className="italic">
                                                {log.motivoSelecao}
                                              </span>
                                            )}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 text-xs">
                                          {(log.divergenciasCritico || 0) >
                                            0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                                              {log.divergenciasCritico} crít.
                                            </span>
                                    )}
                                          {(log.divergenciasAlerta || 0) >
                                            0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-700">
                                              {log.divergenciasAlerta} alerta
                                            </span>
                                    )}
                                    {(log.divergenciasAviso || 0) > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-700">
                                              {log.divergenciasAviso} aviso
                                            </span>
                                    )}
                                    {log.scoreMatch ? (
                                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">
                                              Score: {log.scoreMatch}
                                            </span>
                                    ) : null}
                                  </div>
                                </div>
                                    )
                                  )}
                            </div>
                            {logs.length > logsUltimaAnalise.length && (
                              <p className="text-xs text-muted-foreground mt-2">
                                    {logs.length - logsUltimaAnalise.length}{" "}
                                    análise(s) anterior(es) registrada(s)
                              </p>
                            )}
                          </CardContent>
                        </Card>
                      );
                        })()
                      : null}

                    {/* Tabela de Divergências */}
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Severidade</TableHead>
                            <TableHead>Tipo</TableHead>
                            <TableHead>Item</TableHead>
                            <TableHead>Descrição da Divergência</TableHead>
                            <TableHead className="text-right">
                              Valor Cobrado
                            </TableHead>
                            <TableHead className="text-right">
                              Valor Esperado
                            </TableHead>
                            <TableHead className="text-right">
                              Diferença
                            </TableHead>
                            <TableHead className="text-center">
                              Status Auditoria
                            </TableHead>
                            <TableHead className="text-center">Ações</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {/* Ordenar: ITEM_FALTANTE e críticos primeiro */}
                          {[...divergenciasFiltradas]
                            .sort((a: any, b: any) => {
                              const sevOrder: Record<string, number> = {
                                critico: 0,
                                alerta: 1,
                                aviso: 2,
                                info: 3,
                              };
                              const tipoOrder = (t: string) =>
                                t === "ITEM_FALTANTE" ? -1 : 0;
                              const diff =
                                tipoOrder(a.tipo) - tipoOrder(b.tipo);
                            if (diff !== 0) return diff;
                              return (
                                (sevOrder[a.severidade] ?? 4) -
                                (sevOrder[b.severidade] ?? 4)
                              );
                            })
                            .map((div: any, index: number) => {
                            const fb = getFeedbackForDiv(div);
                              const isItemFaltante =
                                div.tipo === "ITEM_FALTANTE";
                            const rowBg = fb 
                              ? fb.decisao === "aceitar" 
                                ? "bg-green-50/50" 
                                : fb.decisao === "rejeitar" 
                                  ? "bg-red-50/30 opacity-60" 
                                  : ""
                              : isItemFaltante
                                ? "bg-red-100 border-l-4 border-l-red-600 animate-pulse-subtle"
                                : div.severidade === "critico" 
                                  ? "bg-red-50/50" 
                                  : "";
                            
                            return (
                              <TableRow key={index} className={rowBg}>
                                <TableCell>
                                  {isItemFaltante ? (
                                    <div className="flex items-center gap-1">
                                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold bg-red-600 text-white shadow-sm">
                                        <XCircle className="h-3.5 w-3.5" />
                                        CRÍTICO
                                      </span>
                                    </div>
                                  ) : (
                                      <SeveridadeBadge
                                        severidade={div.severidade}
                                      />
                                  )}
                                </TableCell>
                                <TableCell>
                                  {isItemFaltante ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-bold bg-red-100 text-red-800 border border-red-300">
                                      <AlertTriangle className="h-3.5 w-3.5" />
                                      ITEM FALTANTE
                                    </span>
                                  ) : (
                                      <Badge
                                        variant="outline"
                                        className="text-xs"
                                      >
                                      {div.tipo}
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div>
                                      <p
                                        className={`font-mono text-sm ${isItemFaltante ? "font-bold text-red-700" : ""}`}
                                      >
                                        {div.codigoItem || "-"}
                                      </p>
                                      <p
                                        className={`text-xs truncate max-w-[200px] ${isItemFaltante ? "text-red-600 font-medium" : "text-muted-foreground"}`}
                                        title={div.descricaoItem}
                                      >
                                      {div.descricaoItem || "-"}
                                    </p>
                                  </div>
                                </TableCell>
                                <TableCell className="max-w-xs">
                                    <p
                                      className={`text-sm ${isItemFaltante ? "font-semibold text-red-700" : ""}`}
                                    >
                                      {div.mensagem || div.descricao || "-"}
                                    </p>
                                </TableCell>
                                <TableCell className="text-right font-mono">
                                    {div.tipo === "QUANTIDADE" || div.tipo === "COMPOSICAO"
                                      ? div.valorEncontrado || "-"
                                      : div.valorCobrado != null
                                        ? formatCurrency(div.valorCobrado)
                                        : "-"}
                                </TableCell>
                                <TableCell className="text-right font-mono">
                                    {div.tipo === "QUANTIDADE" || div.tipo === "COMPOSICAO"
                                      ? div.valorEsperado || "-"
                                      : div.valorEsperado != null
                                        ? formatCurrency(div.valorEsperado)
                                        : "-"}
                                </TableCell>
                                <TableCell className="text-right font-mono">
                                  {div.diferenca != null ? (
                                      <span
                                        className={
                                          parseFloat(div.diferenca) > 0
                                            ? "text-red-600 font-medium"
                                            : "text-amber-600 font-medium"
                                        }
                                      >
                                      {formatCurrency(div.diferenca)}
                                    </span>
                                    ) : (
                                      "-"
                                    )}
                                </TableCell>
                                {/* Status de Auditoria */}
                                <TableCell className="text-center">
                                  {fb ? (
                                    <div className="flex flex-col items-center gap-1">
                                      <DecisaoBadge decisao={fb.decisao} />
                                      <TooltipProvider>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <button 
                                              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-0.5 cursor-pointer"
                                                onClick={() =>
                                                  setHistoricoDialog({
                                                    open: true,
                                                    div,
                                                  })
                                                }
                                            >
                                              <UserCheck className="h-3 w-3" />
                                                {fb.usuarioNome?.split(
                                                  " "
                                                )[0] || "Auditor"}
                                            </button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                              <p>
                                                {fb.usuarioNome} em{" "}
                                                {formatDateTimeBR(fb.createdAt)}
                                              </p>
                                              {fb.justificativa && (
                                                <p className="text-xs mt-1 max-w-xs">
                                                  {fb.justificativa}
                                                </p>
                                              )}
                                          </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    </div>
                                  ) : (
                                      <Badge
                                        variant="outline"
                                        className="text-xs text-yellow-600 border-yellow-300 bg-yellow-50"
                                      >
                                        <Clock className="h-3 w-3 mr-1" />
                                        Pendente
                                    </Badge>
                                  )}
                                </TableCell>
                                {/* Ações */}
                                <TableCell>
                                  <div className="flex items-center justify-center gap-1">
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                              variant={
                                                fb?.decisao === "aceitar"
                                                  ? "default"
                                                  : "ghost"
                                              }
                                            size="icon"
                                            className={`h-7 w-7 ${
                                              fb?.decisao === "aceitar" 
                                                ? "bg-green-600 text-white hover:bg-green-700" 
                                                : "text-green-600 hover:text-green-700 hover:bg-green-50"
                                            }`}
                                              onClick={() =>
                                                handleFeedback(div, "aceitar")
                                              }
                                              disabled={
                                                feedbackMutation.isPending
                                              }
                                          >
                                            <ThumbsUp className="h-4 w-4" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          {fb?.decisao === "aceitar" 
                                            ? "Divergência aceita - clique para reconfirmar" 
                                            : "Aceitar divergência (padrão correto)"}
                                        </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                              variant={
                                                fb?.decisao === "rejeitar"
                                                  ? "default"
                                                  : "ghost"
                                              }
                                            size="icon"
                                            className={`h-7 w-7 ${
                                              fb?.decisao === "rejeitar" 
                                                ? "bg-red-600 text-white hover:bg-red-700" 
                                                : "text-red-600 hover:text-red-700 hover:bg-red-50"
                                            }`}
                                              onClick={() =>
                                                handleFeedback(div, "rejeitar")
                                              }
                                              disabled={
                                                feedbackMutation.isPending
                                              }
                                          >
                                            <ThumbsDown className="h-4 w-4" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          {fb?.decisao === "rejeitar" 
                                            ? "Divergência rejeitada - clique para alterar" 
                                            : "Rejeitar divergência (falso positivo)"}
                                        </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-7 w-7 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                                              onClick={() =>
                                                handleFeedback(div, "ajustar")
                                              }
                                              disabled={
                                                feedbackMutation.isPending
                                              }
                                          >
                                            <Pencil className="h-4 w-4" />
                                          </Button>
                                        </TooltipTrigger>
                                          <TooltipContent>
                                            Ajustar valor esperado
                                          </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                    {isItemFaltante && (
                                      <TooltipProvider>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="h-7 w-7 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
                                              onClick={() =>
                                                handleCobrarItemFaltante(div)
                                              }
                                            >
                                              <Plus className="h-4 w-4" />
                                            </Button>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            Cobrar item faltante (abrir ajuste de inclusão)
                                          </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    )}
                                    {/* Botão de histórico */}
                                    {fb && (
                                      <TooltipProvider>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <Button
                                              variant="ghost"
                                              size="icon"
                                              className="h-7 w-7 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50"
                                                onClick={() =>
                                                  setHistoricoDialog({
                                                    open: true,
                                                    div,
                                                  })
                                                }
                                            >
                                              <History className="h-4 w-4" />
                                            </Button>
                                          </TooltipTrigger>
                                            <TooltipContent>
                                              Ver histórico de feedbacks
                                            </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    )}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
          {/* Tab: Prontuário Clínico */}
          <TabsContent value="prontuario-clinico" className="space-y-4">
            <Card>
              <CardHeader className="bg-blue-50/50">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2 text-blue-900">
                      <Stethoscope className="h-5 w-5" />
                      Apoio Clínico
                    </CardTitle>
                    <CardDescription className="text-blue-700/80">
                      Prescrições externas são opcionais. O anexo de PDF protegido é independente da integração do prontuário.
                    </CardDescription>
                  </div>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    className="border-blue-300 text-blue-700 hover:bg-blue-100"
                    onClick={() =>
                      buscarProntuarioMutation.mutate({
                        numeroConta,
                        estabelecimentoId,
                        forceRemote: true,
                      })
                    }
                    disabled={buscarProntuarioMutation.isPending}
                  >
                    {buscarProntuarioMutation.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-2 h-4 w-4" />
                    )}
                    Buscar no Integrador
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="pt-6">
                {buscarProntuarioMutation.isPending ? (
                  <div className="flex flex-col items-center justify-center py-10">
                    <Loader2 className="h-8 w-8 animate-spin text-blue-500 mb-4" />
                    <p className="text-sm text-muted-foreground">
                      Buscando informações clínicas no servidor...
                    </p>
                  </div>
                ) : !buscarProntuarioMutation.data?.prescricoes?.length ? (
                  <div className="text-center py-12 bg-gray-50/50 rounded-lg border border-dashed">
                    <Pill className="mx-auto h-12 w-12 text-gray-400 mb-4 opacity-50" />
                    <h3 className="text-lg font-medium text-gray-900">
                      Nenhuma prescrição consultada
                    </h3>
                    <p className="text-sm text-gray-500 mt-2 max-w-md mx-auto">
                      A busca no Integrador só é feita quando você seleciona “Buscar no Integrador”.
                      Se não houver mapeamento clínico, isso não bloqueia o anexo seguro de PDF.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-sm text-blue-600 bg-blue-50 px-3 py-2 rounded-md">
                      <Info className="h-4 w-4" />
                      <span>
                        Sincronizou{" "}
                        <strong>
                          {buscarProntuarioMutation.data.prescricoes.length}
                        </strong>{" "}
                        prescrições (
                        {buscarProntuarioMutation.data.fonte === "CACHE_LOCAL"
                          ? "Do Cache Local"
                          : "Direto do Prontuário Eletrônico"}
                        )
                      </span>
                    </div>
                    
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader className="bg-muted/50">
                          <TableRow>
                            <TableHead className="w-[120px]">
                              Data Reg.
                            </TableHead>
                            <TableHead className="w-[100px]">Código</TableHead>
                            <TableHead>Descrição do Item</TableHead>
                            <TableHead className="w-[80px] text-right">
                              Qtd
                            </TableHead>
                            <TableHead>Via</TableHead>
                            <TableHead>Frequência</TableHead>
                            <TableHead className="w-[180px]">
                              Médico Solicitante
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {buscarProntuarioMutation.data.prescricoes.map(
                            (presc: any) => (
                            <TableRow key={presc.id}>
                              <TableCell className="text-sm">
                                  {presc.dataPrescricao
                                    ? formatDateTimeBR(presc.dataPrescricao)
                                    : "-"}
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {presc.codigoItem || "-"}
                                </TableCell>
                                <TableCell className="font-medium text-sm">
                                  {presc.descricaoItem || "-"}
                                </TableCell>
                                <TableCell className="text-right">
                                  {parseFloat(presc.quantidade || "1").toFixed(
                                    2
                                  )}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {presc.viaAdministracao || "-"}
                                </TableCell>
                                <TableCell className="text-xs">
                                  {presc.frequencia || "-"}
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground break-words max-w-[180px]">
                                {presc.medico || "-"}
                              </TableCell>
                            </TableRow>
                            )
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
            {exibirContextoMedico && contextoMedicoScopeState.ready ? (
              <ProntuarioPdfAnexos scope={contextoMedicoScopeState.scope} />
            ) : null}
          </TabsContent>
          {exibirContextoMedico ? (
            <TabsContent value="contexto-medico">
              <ContaContextoMedico scopeState={contextoMedicoScopeState} />
            </TabsContent>
          ) : null}

          {/* Tab: Falhas de Prontuário */}
          <TabsContent value="falhas">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <FileWarning className="h-5 w-5 text-amber-500" />
                      Falhas de Prontuário
                    </CardTitle>
                    <CardDescription>
                      Registre falhas encontradas no prontuário do paciente
                      durante a auditoria
                    </CardDescription>
                  </div>
                  <Button onClick={() => setFalhaDialog(true)} size="sm">
                    <Plus className="h-4 w-4 mr-2" />
                    Registrar Falha
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {/* Sugestões Inteligentes */}
                {sugestoesFalhas && sugestoesFalhas.length > 0 && (
                  <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <Brain className="h-4 w-4 text-amber-600" />
                      <span className="text-sm font-medium text-amber-800">
                        Sugestões baseadas no aprendizado
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {sugestoesFalhas.map((s: any, i: number) => (
                        <Button
                          key={i}
                          variant="outline"
                          size="sm"
                          className="text-xs border-amber-300 hover:bg-amber-100"
                          onClick={() => {
                            setFalhaCategoria(
                              s.dadosAprendizado?.categoriaFalha || ""
                            );
                            setFalhaTipo(s.dadosAprendizado?.tipoFalha || "");
                            setFalhaSeveridade(
                              s.dadosAprendizado?.severidade || "moderada"
                            );
                            setFalhaDialog(true);
                          }}
                        >
                          <Lightbulb className="h-3 w-3 mr-1 text-amber-500" />
                          {s.dadosAprendizado?.tipoFalha || "Falha"}
                          <Badge variant="outline" className="ml-1 text-[10px]">
                            {s.totalOcorrencias}x
                          </Badge>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Lista de falhas registradas */}
                {!falhasData?.length ? (
                  <div className="text-center py-8">
                    <FileWarning className="mx-auto h-12 w-12 text-muted-foreground mb-4 opacity-50" />
                    <h3 className="text-lg font-medium">
                      Nenhuma falha registrada
                    </h3>
                    <p className="text-muted-foreground">
                      Clique em "Registrar Falha" para documentar problemas
                      encontrados no prontuário.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {falhasData.map((falha: any) => (
                      <div
                        key={falha.id}
                        className={`p-4 rounded-lg border ${
                          falha.status === "corrigida"
                            ? "border-green-200 bg-green-50/50"
                            : falha.status === "justificada"
                              ? "border-blue-200 bg-blue-50/50"
                              : falha.severidade === "critica"
                                ? "border-red-300 bg-red-50/50"
                                : falha.severidade === "grave"
                                  ? "border-orange-200 bg-orange-50/50"
                                  : "border-yellow-200 bg-yellow-50/50"
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <Badge variant="outline" className="text-xs">
                                {falha.categoriaFalha}
                              </Badge>
                              <Badge
                                className={`text-xs ${
                                  falha.severidade === "critica"
                                    ? "bg-red-100 text-red-800"
                                    : falha.severidade === "grave"
                                      ? "bg-orange-100 text-orange-800"
                                      : falha.severidade === "moderada"
                                        ? "bg-yellow-100 text-yellow-800"
                                        : "bg-gray-100 text-gray-800"
                                }`}
                              >
                                {falha.severidade}
                              </Badge>
                              <Badge
                                className={`text-xs ${
                                  falha.status === "corrigida"
                                    ? "bg-green-100 text-green-800"
                                    : falha.status === "justificada"
                                      ? "bg-blue-100 text-blue-800"
                                      : "bg-yellow-100 text-yellow-800"
                                }`}
                              >
                                {falha.status}
                              </Badge>
                            </div>
                            <p className="font-medium text-sm">
                              {falha.tipoFalha}
                            </p>
                            {falha.descricao && (
                              <p className="text-sm text-muted-foreground mt-1">
                                {falha.descricao}
                              </p>
                            )}
                            <p className="text-xs text-muted-foreground mt-2">
                              Registrado por {falha.usuarioNome} em{" "}
                              {formatDateTimeBR(falha.createdAt)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 ml-4">
                            {falha.status === "aberta" && (
                              <>
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 text-green-600 hover:text-green-700 hover:bg-green-100"
                                        onClick={() =>
                                          atualizarStatusFalhaMutation.mutate({
                                            id: falha.id,
                                            status: "corrigida",
                                          })
                                        }
                                      >
                                        <CheckCircle2 className="h-4 w-4" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      Marcar como corrigida
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 text-blue-600 hover:text-blue-700 hover:bg-blue-100"
                                        onClick={() =>
                                          atualizarStatusFalhaMutation.mutate({
                                            id: falha.id,
                                            status: "justificada",
                                          })
                                        }
                                      >
                                        <MessageSquare className="h-4 w-4" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      Marcar como justificada
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              </>
                            )}
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-red-500 hover:text-red-600 hover:bg-red-100"
                                    onClick={() =>
                                      removerFalhaMutation.mutate({
                                        id: falha.id,
                                      })
                                    }
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>Remover falha</TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab: Ajustes de Itens */}
          <TabsContent value="ajustes">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Wrench className="h-5 w-5 text-blue-500" />
                      Ajustes de Auditoria
                    </CardTitle>
                    <CardDescription>
                      Altere quantidades, valores ou adicione itens faltantes na
                      conta
                    </CardDescription>
                  </div>
                  <Button
                    onClick={() =>
                      setAjusteDialog({ open: true, tipo: "ADICIONAR_ITEM" })
                    }
                    size="sm"
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Adicionar Item
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {/* Sugestões de Ajustes */}
                {sugestoesAjustes && sugestoesAjustes.length > 0 && (
                  <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <Brain className="h-4 w-4 text-blue-600" />
                      <span className="text-sm font-medium text-blue-800">
                        Ajustes frequentes aprendidos
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {sugestoesAjustes.map((s: any, i: number) => (
                        <Badge
                          key={i}
                          variant="outline"
                          className="text-xs border-blue-300 bg-blue-50"
                        >
                          <Lightbulb className="h-3 w-3 mr-1 text-blue-500" />
                          {s.descricaoItem || s.codigoItem || "Item"}:{" "}
                          {s.dadosAprendizado?.direcao || s.tipoAprendizado}
                          <span className="ml-1 text-muted-foreground">
                            ({s.totalOcorrencias}x)
                          </span>
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {/* Painel de Progresso de Auditoria da Enfermagem */}
                {(() => {
                  const todosItens = itensData?.items || [];
                  const totalItensConta = todosItens.length;
                  if (totalItensConta === 0) return null;
                  const totalAuditados = todosItens.filter((it: any) =>
                    isItemAuditadoEnfermagem(it)
                  ).length;
                  const totalComAjuste = todosItens.filter(
                    (it: any) => it.id && ajustesAplicadosPorItemId.has(it.id)
                  ).length;
                  const totalPendentes = Math.max(
                    0,
                    totalItensConta - totalAuditados
                  );
                  const percentualAuditado = Math.round(
                    (totalAuditados / totalItensConta) * 100
                  );

                  return (
                    <div className="mb-4 p-3 rounded-lg border border-emerald-200 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-950/20">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <ClipboardCheck className="h-4 w-4 text-emerald-600" />
                          <span className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                            Marcador de Auditoria da Enfermagem
                          </span>
                          <Badge className="bg-emerald-600 text-white text-xs">
                            {totalAuditados} de {totalItensConta} auditados (
                            {percentualAuditado}%)
                          </Badge>
                          {totalPendentes > 0 && (
                            <Badge
                              variant="outline"
                              className="text-xs border-amber-300 bg-amber-50 text-amber-800"
                            >
                              {totalPendentes} pendente
                              {totalPendentes > 1 ? "s" : ""}
                            </Badge>
                          )}
                          {totalComAjuste > 0 && (
                            <Badge
                              variant="outline"
                              className="text-xs border-blue-300 bg-blue-50 text-blue-800"
                            >
                              {totalComAjuste} com ajuste
                            </Badge>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">
                          Marque na coluna <strong>Auditado</strong> os itens já
                          conferidos no prontuário
                        </span>
                      </div>
                      <div className="w-full bg-emerald-100 dark:bg-emerald-900/40 rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-emerald-600 h-2 rounded-full transition-all duration-300"
                          style={{ width: `${percentualAuditado}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Filtros para a tabela de itens */}
                <div className="mb-4">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-[180px]">
                      <Label className="text-xs text-muted-foreground mb-1 block">
                        Filtrar por Setor
                      </Label>
                      <Select
                        value={filtroSetorAjuste}
                        onValueChange={setFiltroSetorAjuste}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue placeholder="Todos os setores" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">
                            Todos os setores
                          </SelectItem>
                          <SelectItem value="sem_setor">
                            Sem setor definido
                          </SelectItem>
                          {(() => {
                            const setores = new Set<string>();
                            itensData?.items?.forEach((item: any) => {
                              if (item.setor) setores.add(item.setor);
                            });
                            return Array.from(setores)
                              .sort()
                              .map(s => (
                                <SelectItem key={s} value={s}>
                                  {s}
                                </SelectItem>
                            ));
                          })()}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex-1 min-w-[180px]">
                      <Label className="text-xs text-muted-foreground mb-1 block">
                        Filtrar por Data
                      </Label>
                      <Input
                        type="date"
                        className="h-9"
                        value={filtroDataAjuste}
                        onChange={e => setFiltroDataAjuste(e.target.value)}
                      />
                    </div>
                    <div className="flex-1 min-w-[180px]">
                      <Label className="text-xs text-muted-foreground mb-1 block">
                        Filtrar por Tipo de Item
                      </Label>
                      <Select
                        value={filtroTipoItemAjuste}
                        onValueChange={setFiltroTipoItemAjuste}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue placeholder="Todos os tipos" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">Todos os tipos</SelectItem>
                          <SelectItem value="sem_tipo">
                            Sem tipo definido
                          </SelectItem>
                          {(() => {
                            const tipos = new Set<string>();
                            itensData?.items?.forEach((item: any) => {
                              if (item.tipoItem) tipos.add(item.tipoItem);
                            });
                            const labelMap: Record<string, string> = {
                              PROCEDIMENTO: "Procedimento",
                              DIARIA: "Di\u00e1ria",
                              MAT_MED: "Mat/Med",
                              TAXA: "Taxa",
                              GASES: "G\u00e1s Medicinal",
                              procedimento: "Procedimento",
                              diaria: "Di\u00e1ria",
                              taxa: "Taxa",
                              medicamento: "Medicamento",
                              material: "Material",
                              gas: "G\u00e1s Medicinal",
                            };
                            return Array.from(tipos)
                              .sort()
                              .map(t => (
                                <SelectItem key={t} value={t}>
                                  {labelMap[t] || t}
                                </SelectItem>
                            ));
                          })()}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex-1 min-w-[180px]">
                      <Label className="text-xs text-muted-foreground mb-1 block">
                        Status de Auditoria
                      </Label>
                      <Select
                        value={filtroStatusAuditoriaAjuste}
                        onValueChange={setFiltroStatusAuditoriaAjuste}
                      >
                        <SelectTrigger className="h-9">
                          <SelectValue placeholder="Todos os itens" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">Todos os itens</SelectItem>
                          <SelectItem value="pendentes">
                            Não auditados (pendentes)
                          </SelectItem>
                          <SelectItem value="auditados">
                            Já auditados pela enfermagem
                          </SelectItem>
                          <SelectItem value="ajustados">
                            Com ajuste aplicado
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {(filtroSetorAjuste !== "todos" ||
                      filtroDataAjuste ||
                      filtroTipoItemAjuste !== "todos" ||
                      filtroStatusAuditoriaAjuste !== "todos") && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-9"
                        onClick={() => {
                          setFiltroSetorAjuste("todos");
                          setFiltroDataAjuste("");
                          setFiltroTipoItemAjuste("todos");
                          setFiltroStatusAuditoriaAjuste("todos");
                        }}
                      >
                        <XCircle className="h-4 w-4 mr-1" /> Limpar filtros
                      </Button>
                    )}
                  </div>
                </div>

                {/* Tabela de itens editáveis */}
                {(() => {
                  const itensFiltradosAjuste = (itensData?.items || []).filter(
                    (item: any) => {
                      if (filtroSetorAjuste !== "todos") {
                        if (filtroSetorAjuste === "sem_setor") {
                          if (item.setor) return false;
                        } else {
                          if (item.setor !== filtroSetorAjuste) return false;
                        }
                      }
                      if (filtroDataAjuste && item.dataExecucao) {
                        const itemDate = toInputDateValue(item.dataExecucao);
                        if (itemDate !== filtroDataAjuste) return false;
                      } else if (filtroDataAjuste && !item.dataExecucao) {
                        return false;
                      }
                      if (filtroTipoItemAjuste !== "todos") {
                        if (filtroTipoItemAjuste === "sem_tipo") {
                          if (item.tipoItem) return false;
                        } else {
                          if (item.tipoItem !== filtroTipoItemAjuste)
                            return false;
                        }
                      }
                      if (filtroStatusAuditoriaAjuste !== "todos") {
                        const auditado = isItemAuditadoEnfermagem(item);
                        const temAjuste = Boolean(
                          item.id && ajustesAplicadosPorItemId.has(item.id)
                        );
                        if (
                          filtroStatusAuditoriaAjuste === "pendentes" &&
                          auditado
                        )
                          return false;
                        if (
                          filtroStatusAuditoriaAjuste === "auditados" &&
                          !auditado
                        )
                          return false;
                        if (
                          filtroStatusAuditoriaAjuste === "ajustados" &&
                          !temAjuste
                        )
                          return false;
                      }
                      return true;
                    }
                  );

                  const total = itensData?.items?.length || 0;
                  const shown = itensFiltradosAjuste.length;
                  const todosVisiveisAuditados =
                    shown > 0 &&
                    itensFiltradosAjuste.every((it: any) =>
                      isItemAuditadoEnfermagem(it)
                    );

                  return (
                    <div className="mb-6">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <h4 className="text-sm font-medium flex items-center gap-2">
                          <FileText className="h-4 w-4" />
                          Itens da Conta (clique para ajustar ou marcar como
                          auditado)
                          {(filtroSetorAjuste !== "todos" ||
                            filtroDataAjuste ||
                            filtroTipoItemAjuste !== "todos" ||
                            filtroStatusAuditoriaAjuste !== "todos") && (
                            <Badge variant="secondary" className="text-xs ml-2">
                              {shown} de {total}
                            </Badge>
                          )}
                        </h4>
                        {shown > 0 && (
                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className={
                                todosVisiveisAuditados
                                  ? "h-8 text-xs border-gray-300 text-gray-700"
                                  : "h-8 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                              }
                              disabled={marcarItensAuditadosMutation.isPending}
                              onClick={() =>
                                handleMarcarItensVisiveisAuditados(
                                  itensFiltradosAjuste,
                                  !todosVisiveisAuditados
                                )
                              }
                            >
                              {todosVisiveisAuditados ? (
                                <>
                                  <Square className="h-3.5 w-3.5 mr-1.5" />
                                  Desmarcar visíveis ({shown})
                                </>
                              ) : (
                                <>
                                  <CheckSquare className="h-3.5 w-3.5 mr-1.5" />
                                  Marcar visíveis como auditados ({shown})
                                </>
                              )}
                            </Button>
                          </div>
                        )}
                      </div>
                      {isLoading ? (
                        <div className="space-y-2">
                          {[1, 2, 3].map(i => (
                            <Skeleton key={i} className="h-10 w-full" />
                          ))}
                        </div>
                      ) : !itensData?.items?.length ? (
                        <p className="text-muted-foreground text-center py-4">
                          Nenhum item na conta
                        </p>
                      ) : (
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="w-[90px] text-center">
                                  Auditado
                                </TableHead>
                                <TableHead>Código</TableHead>
                                <TableHead>Descrição</TableHead>
                                <TableHead>Tipo</TableHead>
                                <TableHead>Setor</TableHead>
                                <TableHead>Data</TableHead>
                                <TableHead className="text-right">
                                  Qtd
                                </TableHead>
                                <TableHead className="text-right">
                                  Valor Unit.
                                </TableHead>
                                <TableHead className="text-right">
                                  Valor Total
                                </TableHead>
                                <TableHead>Ações</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {itensFiltradosAjuste.map(
                                (item: any, index: number) => {
                                  const auditado =
                                    isItemAuditadoEnfermagem(item);
                                  const ajustesDoItem = item.id
                                    ? ajustesAplicadosPorItemId.get(item.id) ||
                                      []
                                    : [];

                                  return (
                                    <TableRow
                                      key={item.id || index}
                                      className={
                                        auditado
                                          ? "bg-emerald-50/60 dark:bg-emerald-950/20 border-l-4 border-l-emerald-500 transition-colors"
                                          : "transition-colors"
                                      }
                                    >
                                      <TableCell className="text-center">
                                        <TooltipProvider>
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleToggleItemAuditado(item)
                                                }
                                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                                  auditado
                                                    ? "bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-200"
                                                    : "bg-gray-100 text-gray-600 border border-gray-200 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-400"
                                                }`}
                                                aria-label={
                                                  auditado
                                                    ? `Desmarcar item ${item.codigoItem || ""} como auditado`
                                                    : `Marcar item ${item.codigoItem || ""} como auditado`
                                                }
                                              >
                                                {auditado ? (
                                                  <>
                                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                                    <span>Auditado</span>
                                                  </>
                                                ) : (
                                                  <>
                                                    <Square className="h-3.5 w-3.5 text-gray-400" />
                                                    <span>Marcar</span>
                                                  </>
                                                )}
                                              </button>
                                            </TooltipTrigger>
                                            <TooltipContent>
                                              {auditado
                                                ? "Item já auditado pela enfermagem (clique para desmarcar)"
                                                : "Clique para marcar este item como auditado"}
                                            </TooltipContent>
                                          </Tooltip>
                                        </TooltipProvider>
                                      </TableCell>
                                      <TableCell className="font-mono text-sm">
                                        {item.codigoItem || "-"}
                                      </TableCell>
                                      <TableCell className="max-w-[240px]">
                                        <div className="flex flex-col gap-1">
                                          <span
                                            className="truncate"
                                            title={item.descricaoItem}
                                          >
                                            {item.descricaoItem || "-"}
                                          </span>
                                          {ajustesDoItem.length > 0 && (
                                            <div className="flex flex-wrap gap-1">
                                              {ajustesDoItem.map(
                                                (aj: any, ajIdx: number) => (
                                                  <Badge
                                                    key={aj.id || ajIdx}
                                                    variant="outline"
                                                    className="text-[10px] px-1.5 py-0 bg-blue-50 text-blue-700 border-blue-200"
                                                  >
                                                    {aj.tipoAjuste ===
                                                    "ALTERAR_QUANTIDADE"
                                                      ? `Ajustado Qtd (${aj.quantidadeOriginal} → ${aj.quantidadeAjustada})`
                                                      : aj.tipoAjuste ===
                                                          "ALTERAR_VALOR"
                                                        ? `Ajustado Valor`
                                                        : aj.tipoAjuste ===
                                                            "ALTERAR_SETOR"
                                                          ? `Ajustado Setor (${aj.setorAjustado})`
                                                          : aj.tipoAjuste ===
                                                              "ADICIONAR_ITEM"
                                                            ? "Item Adicionado"
                                                            : "Ajustado"}
                                                  </Badge>
                                                )
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      </TableCell>
                                      <TableCell>
                                        {(() => {
                                          const labelMap: Record<
                                            string,
                                            string
                                          > = {
                                            PROCEDIMENTO: "Proc",
                                            DIARIA: "Di\u00e1ria",
                                            MAT_MED: "Mat/Med",
                                            TAXA: "Taxa",
                                            GASES: "G\u00e1s",
                                            procedimento: "Proc",
                                            diaria: "Di\u00e1ria",
                                            taxa: "Taxa",
                                            medicamento: "Med",
                                            material: "Mat",
                                            gas: "G\u00e1s",
                                          };
                                          const colorMap: Record<
                                            string,
                                            string
                                          > = {
                                            PROCEDIMENTO:
                                              "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
                                            procedimento:
                                              "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
                                            DIARIA:
                                              "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300",
                                            diaria:
                                              "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300",
                                            MAT_MED:
                                              "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
                                            medicamento:
                                              "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
                                            material:
                                              "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
                                            TAXA: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
                                            taxa: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
                                            GASES:
                                              "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300",
                                            gas: "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300",
                                          };
                                          const tipo = item.tipoItem || "";
                                          const label =
                                            labelMap[tipo] || tipo || "N/D";
                                          const color =
                                            colorMap[tipo] ||
                                            "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400";
                                          return (
                                            <Badge
                                              className={`text-xs font-normal whitespace-nowrap ${color}`}
                                            >
                                              {label}
                                            </Badge>
                                          );
                                        })()}
                                      </TableCell>
                                      <TableCell>
                                        <Badge
                                          variant="outline"
                                          className="text-xs font-normal whitespace-nowrap"
                                        >
                                          {item.setor || "N/D"}
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-sm whitespace-nowrap">
                                        {item.dataExecucao
                                          ? formatDateBR(item.dataExecucao)
                                          : "-"}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {item.quantidade || 1}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatCurrency(item.valorUnitario)}
                                      </TableCell>
                                      <TableCell className="text-right font-semibold">
                                        {formatCurrency(item.valorTotal)}
                                      </TableCell>
                                      <TableCell>
                                        <div className="flex items-center gap-1">
                                          <TooltipProvider>
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  className="h-7 w-7"
                                                  onClick={() => {
                                                    setAjusteDialog({
                                                      open: true,
                                                      tipo: "ALTERAR_QUANTIDADE",
                                                      item,
                                                    });
                                                    setAjusteQtd(
                                                      item.quantidade?.toString() ||
                                                        "1"
                                                    );
                                                    setAjusteValor(
                                                      item.valorUnitario?.toString() ||
                                                        "0"
                                                    );
                                                  }}
                                                >
                                                  <Hash className="h-3.5 w-3.5" />
                                                </Button>
                                              </TooltipTrigger>
                                              <TooltipContent>
                                                Alterar quantidade
                                              </TooltipContent>
                                            </Tooltip>
                                          </TooltipProvider>
                                          <TooltipProvider>
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  className="h-7 w-7"
                                                  onClick={() => {
                                                    setAjusteDialog({
                                                      open: true,
                                                      tipo: "ALTERAR_VALOR",
                                                      item,
                                                    });
                                                    setAjusteValor(
                                                      item.valorUnitario?.toString() ||
                                                        "0"
                                                    );
                                                    setAjusteQtd(
                                                      item.quantidade?.toString() ||
                                                        "1"
                                                    );
                                                  }}
                                                >
                                                  <DollarSign className="h-3.5 w-3.5" />
                                                </Button>
                                              </TooltipTrigger>
                                              <TooltipContent>
                                                Alterar valor
                                              </TooltipContent>
                                            </Tooltip>
                                          </TooltipProvider>
                                          <TooltipProvider>
                                            <Tooltip>
                                              <TooltipTrigger asChild>
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  className="h-7 w-7"
                                                  onClick={() => {
                                                    setAjusteDialog({
                                                      open: true,
                                                      tipo: "ALTERAR_SETOR",
                                                      item,
                                                    });
                                                    setAjusteSetor(
                                                      item.setor || ""
                                                    );
                                                  }}
                                                >
                                                  <Bed className="h-3.5 w-3.5" />
                                                </Button>
                                              </TooltipTrigger>
                                              <TooltipContent>
                                                Alterar setor
                                              </TooltipContent>
                                            </Tooltip>
                                          </TooltipProvider>
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  );
                                }
                              )}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Histórico de Ajustes */}
                {ajustesData && ajustesData.length > 0 && (
                  <div>
                    <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
                      <History className="h-4 w-4" />
                      Histórico de Ajustes ({ajustesData.length})
                    </h4>
                    <div className="space-y-2">
                      {ajustesData.map((ajuste: any) => {
                        const dataItemAjuste = obterDataItemAjuste(ajuste);
                        return (
                          <div
                            key={ajuste.id}
                            className={`p-3 rounded-lg border ${
                              ajuste.status === "aplicado"
                                ? "border-green-200 bg-green-50/50"
                                : ajuste.status === "revertido"
                                  ? "border-gray-200 bg-gray-50/50 opacity-60"
                                  : "border-yellow-200 bg-yellow-50/50"
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                  <Badge variant="outline" className="text-xs">
                                    {ajuste.tipoAjuste === "ALTERAR_QUANTIDADE"
                                      ? "Qtd"
                                      : ajuste.tipoAjuste === "ALTERAR_VALOR"
                                        ? "Valor"
                                        : ajuste.tipoAjuste === "ADICIONAR_ITEM"
                                          ? "+ Item"
                                          : ajuste.tipoAjuste ===
                                              "ALTERAR_SETOR"
                                            ? "Setor"
                                            : "- Item"}
                                  </Badge>
                                  <Badge
                                    className={`text-xs ${
                                      ajuste.status === "aplicado"
                                        ? "bg-green-100 text-green-800"
                                        : ajuste.status === "revertido"
                                          ? "bg-gray-100 text-gray-800"
                                          : "bg-yellow-100 text-yellow-800"
                                    }`}
                                  >
                                    {ajuste.status}
                                  </Badge>
                                  <span className="font-mono text-xs">
                                    {ajuste.codigoItem || "-"}
                                  </span>
                                  <Badge
                                    variant="outline"
                                    className="text-xs bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 flex items-center gap-1"
                                  >
                                    <Calendar className="h-3 w-3" />
                                    Data do item:{" "}
                                    {dataItemAjuste
                                      ? formatDateBR(dataItemAjuste)
                                      : "Não informada"}
                                  </Badge>
                                </div>
                                <p className="text-sm">
                                  {ajuste.descricaoItem || "Item sem descrição"}
                                </p>
                                {ajuste.tipoAjuste === "ALTERAR_QUANTIDADE" && (
                                  <p className="text-xs text-muted-foreground">
                                    Quantidade: {ajuste.quantidadeOriginal} →{" "}
                                    {ajuste.quantidadeAjustada}
                                  </p>
                                )}
                                {ajuste.tipoAjuste === "ALTERAR_VALOR" && (
                                  <p className="text-xs text-muted-foreground">
                                    Valor:{" "}
                                    {formatCurrency(ajuste.valorOriginal)} →{" "}
                                    {formatCurrency(ajuste.valorAjustado)}
                                  </p>
                                )}
                                {ajuste.tipoAjuste === "ALTERAR_SETOR" && (
                                  <p className="text-xs text-muted-foreground">
                                    Setor: {ajuste.setorOriginal || "N/D"} →{" "}
                                    {ajuste.setorAjustado || "N/D"}
                                  </p>
                                )}
                                {ajuste.justificativa && (
                                  <p className="text-xs text-muted-foreground italic mt-1">
                                    "{ajuste.justificativa}"
                                  </p>
                                )}
                                <p className="text-xs text-muted-foreground mt-1">
                                  Data do item:{" "}
                                  <strong>
                                    {dataItemAjuste
                                      ? formatDateBR(dataItemAjuste)
                                      : "-"}
                                  </strong>{" "}
                                  • Alterado por {ajuste.usuarioNome} em{" "}
                                  {formatDateTimeBR(ajuste.createdAt)}
                                </p>
                              </div>
                              {ajuste.status === "aplicado" && (
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        className="h-8 w-8 text-orange-500 hover:text-orange-600 hover:bg-orange-100"
                                        onClick={() =>
                                          reverterAjusteMutation.mutate({
                                            id: ajuste.id,
                                          })
                                        }
                                      >
                                        <Undo2 className="h-4 w-4" />
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      Reverter ajuste
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab: Auditoria (Histórico de Feedbacks) */}
          <TabsContent value="auditoria">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <ClipboardCheck className="h-5 w-5 text-indigo-600" />
                  Histórico de Auditoria
                </CardTitle>
                <CardDescription>
                  Registro de todos os feedbacks dos auditores sobre as
                  divergências desta conta
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!feedbacksData?.length ? (
                  <div className="text-center py-8">
                    <ClipboardCheck className="mx-auto h-12 w-12 text-muted-foreground mb-4 opacity-50" />
                    <h3 className="text-lg font-medium">
                      Nenhum feedback registrado
                    </h3>
                    <p className="text-muted-foreground">
                      Use os botões de ação na aba "Divergências" para registrar
                      feedbacks de auditoria.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Resumo de Auditoria */}
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                      <Card className="border-indigo-200">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground">
                                Total Feedbacks
                              </p>
                              <p className="text-2xl font-bold text-indigo-600">
                                {feedbackResumo.total}
                              </p>
                            </div>
                            <ClipboardCheck className="h-8 w-8 text-indigo-500" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card className="border-green-200">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground">
                                Aceitas
                              </p>
                              <p className="text-2xl font-bold text-green-600">
                                {feedbackResumo.aceitas}
                              </p>
                            </div>
                            <ThumbsUp className="h-8 w-8 text-green-500" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card className="border-red-200">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground">
                                Rejeitadas
                              </p>
                              <p className="text-2xl font-bold text-red-600">
                                {feedbackResumo.rejeitadas}
                              </p>
                            </div>
                            <ThumbsDown className="h-8 w-8 text-red-500" />
                          </div>
                        </CardContent>
                      </Card>
                      <Card className="border-yellow-200">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div>
                              <p className="text-sm text-muted-foreground">
                                Pendentes
                              </p>
                              <p className="text-2xl font-bold text-yellow-600">
                                {(divergenciasData?.divergencias?.length || 0) -
                                  feedbackResumo.aceitas -
                                  feedbackResumo.rejeitadas}
                              </p>
                            </div>
                            <Clock className="h-8 w-8 text-yellow-500" />
                          </div>
                        </CardContent>
                      </Card>
                    </div>

                    {/* Tabela de Feedbacks */}
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Data/Hora</TableHead>
                            <TableHead>Auditor</TableHead>
                            <TableHead>Item</TableHead>
                            <TableHead>Tipo Divergência</TableHead>
                            <TableHead>Decisão</TableHead>
                            <TableHead>Justificativa</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {feedbacksData.map((fb: any) => (
                            <TableRow key={fb.id}>
                              <TableCell className="text-sm whitespace-nowrap">
                                {formatDateTimeBR(fb.createdAt)}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <div className="h-6 w-6 rounded-full bg-indigo-100 flex items-center justify-center">
                                    <UserCheck className="h-3.5 w-3.5 text-indigo-600" />
                                  </div>
                                  <span className="text-sm font-medium">
                                    {fb.usuarioNome || "Auditor"}
                                  </span>
                                </div>
                              </TableCell>
                              <TableCell>
                                <span className="font-mono text-sm">
                                  {fb.codigoItem || "-"}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-xs">
                                  {fb.tipoDivergencia}
                                </Badge>
                              </TableCell>
                              <TableCell>
                                <DecisaoBadge decisao={fb.decisao} />
                              </TableCell>
                              <TableCell className="max-w-xs">
                                <p
                                  className="text-sm text-muted-foreground truncate"
                                  title={fb.justificativa}
                                >
                                  {fb.justificativa || "-"}
                                </p>
                                {fb.dadosDivergencia?.valorSugerido && (
                                  <p className="text-xs text-blue-600 mt-0.5">
                                    Valor sugerido:{" "}
                                    {formatCurrency(
                                      fb.dadosDivergencia.valorSugerido
                                    )}
                                  </p>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Tab: Relatório para Faturista */}
          <TabsContent value="relatorio-faturista">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-lg flex items-center gap-2">
                      <ClipboardList className="h-5 w-5 text-violet-600" />
                      Relatório de Itens Auditados para Faturista
                    </CardTitle>
                    <CardDescription>
                      Consolidação de todos os apontamentos da auditoria que
                      precisam de ação do faturista
                    </CardDescription>
                  </div>
                  <Button 
                    size="sm" 
                    onClick={handleExportRelatorioFaturista}
                    disabled={!relatorioFaturistaData.length}
                  >
                    <FileSpreadsheet className="mr-2 h-4 w-4" />
                    Exportar Relatório
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {(() => {
                  // Filtrar para mostrar apenas: ajustes do auditor + divergências críticas/alerta
                  const dadosFiltrados = relatorioFaturistaData.filter(r => {
                    // Sempre mostrar ajustes realizados pelo auditor
                    if (r.origem === "AJUSTE") return true;
                    // Mostrar divergências apenas se forem críticas ou alerta
                    if (r.origem === "DIVERGÊNCIA") {
                      return (
                        r.severidade === "critico" ||
                        r.severidade === "critica" ||
                        r.severidade === "alerta" ||
                        r.severidade === "grave"
                      );
                    }
                    // Mostrar falhas de prontuário apenas se forem graves
                    if (r.origem === "FALHA PRONTUÁRIO") {
                      return (
                        r.severidade === "critica" ||
                        r.severidade === "grave" ||
                        r.severidade === "alta"
                      );
                    }
                    return false;
                  });

                  const totalAjustes = dadosFiltrados.filter(
                    r => r.origem === "AJUSTE"
                  ).length;
                  const totalDivCriticas = dadosFiltrados.filter(
                    r => r.origem === "DIVERGÊNCIA"
                  ).length;
                  const totalFalhasGraves = dadosFiltrados.filter(
                    r => r.origem === "FALHA PRONTUÁRIO"
                  ).length;
                  const totalOcultos =
                    relatorioFaturistaData.length - dadosFiltrados.length;

                  if (
                    !dadosFiltrados.length &&
                    !relatorioFaturistaData.length
                  ) {
                    return (
                      <div className="text-center py-8">
                        <ClipboardList className="mx-auto h-12 w-12 text-muted-foreground mb-4 opacity-50" />
                        <h3 className="text-lg font-medium">
                          Nenhum apontamento de auditoria
                        </h3>
                        <p className="text-muted-foreground">
                          Quando a auditoria registrar divergências, falhas de
                          prontuário ou ajustes, eles aparecerão aqui
                          consolidados.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-6">
                      {/* Info: itens filtrados */}
                      {totalOcultos > 0 && (
                        <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
                          <Filter className="h-4 w-4 flex-shrink-0" />
                          <span>
                            Exibindo <strong>{dadosFiltrados.length}</strong>{" "}
                            apontamentos relevantes (ajustes do auditor +
                            alertas críticos).{" "}
                            <span className="text-blue-600">
                              {totalOcultos} divergências de baixa severidade
                              foram ocultadas.
                            </span>
                          </span>
                        </div>
                      )}

                      {/* Resumo do Relatório */}
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                        <Card className="border-blue-200 bg-blue-50/30">
                          <CardContent className="p-4">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Ajustes do Auditor
                                </p>
                                <p className="text-2xl font-bold text-blue-600">
                                  {totalAjustes}
                                </p>
                              </div>
                              <Wrench className="h-8 w-8 text-blue-500" />
                            </div>
                          </CardContent>
                        </Card>
                        <Card className="border-red-200 bg-red-50/30">
                          <CardContent className="p-4">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Divergências Críticas
                                </p>
                                <p className="text-2xl font-bold text-red-600">
                                  {totalDivCriticas}
                                </p>
                              </div>
                              <AlertTriangle className="h-8 w-8 text-red-500" />
                            </div>
                          </CardContent>
                        </Card>
                        <Card className="border-amber-200 bg-amber-50/30">
                          <CardContent className="p-4">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Falhas Graves
                                </p>
                                <p className="text-2xl font-bold text-amber-600">
                                  {totalFalhasGraves}
                                </p>
                              </div>
                              <FileWarning className="h-8 w-8 text-amber-500" />
                            </div>
                          </CardContent>
                        </Card>
                        <Card className="border-violet-200 bg-violet-50/30">
                          <CardContent className="p-4">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm text-muted-foreground">
                                  Total Exibido
                                </p>
                                <p className="text-2xl font-bold text-violet-600">
                                  {dadosFiltrados.length}
                                </p>
                                {totalOcultos > 0 && (
                                  <p className="text-xs text-muted-foreground">
                                    de {relatorioFaturistaData.length} total
                                  </p>
                                )}
                              </div>
                              <ClipboardList className="h-8 w-8 text-violet-500" />
                            </div>
                          </CardContent>
                        </Card>
                      </div>

                      {!dadosFiltrados.length ? (
                        <div className="text-center py-8">
                          <CheckCircle2 className="mx-auto h-12 w-12 text-green-500 mb-4" />
                          <h3 className="text-lg font-medium text-green-700">
                            Nenhum apontamento crítico
                          </h3>
                          <p className="text-muted-foreground">
                            Não há ajustes do auditor nem divergências críticas
                            para esta conta.
                            {totalOcultos > 0 &&
                              ` (${totalOcultos} divergências de baixa severidade foram ocultadas)`}
                          </p>
                        </div>
                      ) : (
                        <>
                          {/* Tabela do Relatório */}
                          <div className="overflow-x-auto">
                            <Table>
                              <TableHeader>
                                <TableRow className="bg-muted/50">
                                  <TableHead className="w-[40px]">#</TableHead>
                                  <TableHead>Origem</TableHead>
                                  <TableHead>Item / Código</TableHead>
                                  <TableHead>
                                    Descrição do Apontamento
                                  </TableHead>
                                  <TableHead>Severidade</TableHead>
                                  <TableHead>Decisão Auditor</TableHead>
                                  <TableHead className="text-right">
                                    Impacto Financeiro
                                  </TableHead>
                                  <TableHead>Ação Necessária</TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>
                                {dadosFiltrados.map((item, index) => (
                                  <TableRow
                                    key={`${item.origem}-${index}`}
                                    className={`${
                                      item.severidade === "critico" ||
                                      item.severidade === "critica"
                                        ? "bg-red-50/50"
                                        : item.severidade === "grave" ||
                                            item.severidade === "alerta"
                                          ? "bg-orange-50/50"
                                          : ""
                                    }`}
                                  >
                                    <TableCell className="font-medium text-muted-foreground">
                                      {index + 1}
                                    </TableCell>
                                    <TableCell>
                                      <Badge
                                        className={`text-xs ${
                                          item.origem === "DIVERGÊNCIA"
                                            ? "bg-red-100 text-red-800 border-red-200"
                                            : item.origem === "FALHA PRONTUÁRIO"
                                              ? "bg-amber-100 text-amber-800 border-amber-200"
                                              : "bg-blue-100 text-blue-800 border-blue-200"
                                        }`}
                                      >
                                        {item.origem}
                                      </Badge>
                                    </TableCell>
                                    <TableCell>
                                      <div>
                                        <p className="font-mono text-sm">
                                          {item.codigo || "-"}
                                        </p>
                                        <p
                                          className="text-xs text-muted-foreground truncate max-w-[180px]"
                                          title={item.descricaoItem}
                                        >
                                          {item.descricaoItem || "-"}
                                        </p>
                                      </div>
                                    </TableCell>
                                    <TableCell className="max-w-xs">
                                      <p className="text-sm">
                                        {item.descricaoApontamento}
                                      </p>
                                      {item.observacaoAuditor && (
                                        <p className="text-xs text-indigo-600 mt-1 italic">
                                          <UserCheck className="h-3 w-3 inline mr-1" />
                                          {item.observacaoAuditor}
                                        </p>
                                      )}
                                    </TableCell>
                                    <TableCell>
                                      {item.severidade === "critico" ||
                                      item.severidade === "critica" ? (
                                        <Badge
                                          variant="destructive"
                                          className="text-xs"
                                        >
                                          <XCircle className="h-3 w-3 mr-1" />
                                          Crítico
                                        </Badge>
                                      ) : item.severidade === "alerta" ||
                                        item.severidade === "grave" ? (
                                        <Badge className="bg-orange-100 text-orange-800 border-orange-200 text-xs">
                                          <AlertTriangle className="h-3 w-3 mr-1" />
                                          Alto
                                        </Badge>
                                      ) : item.severidade === "moderada" ? (
                                        <Badge className="bg-yellow-100 text-yellow-800 border-yellow-200 text-xs">
                                          <Info className="h-3 w-3 mr-1" />
                                          Médio
                                        </Badge>
                                      ) : (
                                        <Badge
                                          variant="outline"
                                          className="text-xs"
                                        >
                                          <Info className="h-3 w-3 mr-1" />
                                          Info
                                        </Badge>
                                      )}
                                    </TableCell>
                                    <TableCell>
                                      {item.decisaoAuditor ? (
                                        <DecisaoBadge
                                          decisao={item.decisaoAuditor}
                                        />
                                      ) : (
                                        <Badge
                                          variant="outline"
                                          className="text-xs text-yellow-600 border-yellow-300"
                                        >
                                          Pendente
                                        </Badge>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-mono">
                                      {item.impactoFinanceiro != null &&
                                      item.impactoFinanceiro !== 0 ? (
                                        <span
                                          className={
                                            item.impactoFinanceiro > 0
                                              ? "text-red-600 font-semibold"
                                              : "text-green-600"
                                          }
                                        >
                                          {formatCurrency(
                                            item.impactoFinanceiro
                                          )}
                                        </span>
                                      ) : (
                                        <span className="text-muted-foreground">
                                          -
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell>
                                      <p className="text-sm font-medium text-violet-700">
                                        {item.acaoNecessaria}
                                      </p>
                                    </TableCell>
                                  </TableRow>
                                ))}
                              </TableBody>
                            </Table>
                          </div>

                          {/* Rodapé com total de impacto */}
                          {(() => {
                            const totalImpacto = dadosFiltrados.reduce(
                              (acc, r) => acc + (r.impactoFinanceiro || 0),
                              0
                            );
                            return totalImpacto !== 0 ? (
                              <div className="flex items-center justify-end gap-4 p-4 bg-muted/50 rounded-lg">
                                <span className="text-sm font-medium text-muted-foreground">
                                  Impacto Financeiro Total:
                                </span>
                                <span
                                  className={`text-xl font-bold ${totalImpacto > 0 ? "text-red-600" : "text-green-600"}`}
                                >
                                  {formatCurrency(totalImpacto)}
                                </span>
                              </div>
                            ) : null;
                          })()}
                        </>
                      )}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Dialog de Feedback */}
        <Dialog
          open={feedbackDialog.open}
          onOpenChange={open => setFeedbackDialog(prev => ({ ...prev, open }))}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {feedbackDialog.acao === "rejeitar" ? (
                  <>
                    <ThumbsDown className="h-5 w-5 text-red-500" /> Rejeitar
                    Divergência
                  </>
                ) : (
                  <>
                    <Pencil className="h-5 w-5 text-blue-500" /> Ajustar Valor
                  </>
                )}
              </DialogTitle>
              <DialogDescription>
                {feedbackDialog.acao === "rejeitar"
                  ? "Informe o motivo da rejeição. Isso ajudará a refinar os padrões de cobrança."
                  : "Informe o valor correto esperado. Isso ajustará o padrão de cobrança."}
              </DialogDescription>
            </DialogHeader>

            {feedbackDialog.div && (
              <div className="space-y-4">
                <div className="bg-muted/50 p-3 rounded-lg space-y-1">
                  <p className="text-sm">
                    <strong>Item:</strong> {feedbackDialog.div.codigoItem} -{" "}
                    {feedbackDialog.div.descricaoItem}
                  </p>
                  <p className="text-sm">
                    <strong>Tipo:</strong> {feedbackDialog.div.tipo}
                  </p>
                  <p className="text-sm">
                    <strong>Mensagem:</strong>{" "}
                    {feedbackDialog.div.mensagem ||
                      feedbackDialog.div.descricao}
                  </p>
                </div>

                {feedbackDialog.acao === "ajustar" && (
                  <div className="space-y-2">
                    <Label htmlFor="valor-sugerido">
                      Valor Correto Esperado
                    </Label>
                    <Input
                      id="valor-sugerido"
                      type="text"
                      value={feedbackValor}
                      onChange={e => setFeedbackValor(e.target.value)}
                      placeholder="Ex: 150.00"
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="observacao">
                    {feedbackDialog.acao === "rejeitar"
                      ? "Motivo da Rejeição"
                      : "Observação"}
                  </Label>
                  <Textarea
                    id="observacao"
                    value={feedbackObs}
                    onChange={e => setFeedbackObs(e.target.value)}
                    placeholder={
                      feedbackDialog.acao === "rejeitar"
                      ? "Ex: Este item é cobrado separadamente neste convênio..."
                        : "Ex: O valor correto conforme tabela do convênio é..."
                    }
                    rows={3}
                  />
                </div>
              </div>
            )}

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() =>
                  setFeedbackDialog({ open: false, div: null, acao: "aceitar" })
                }
              >
                Cancelar
              </Button>
              <Button
                onClick={submitFeedback}
                disabled={feedbackMutation.isPending}
                variant={
                  feedbackDialog.acao === "rejeitar" ? "destructive" : "default"
                }
              >
                {feedbackMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : feedbackDialog.acao === "rejeitar" ? (
                  <ThumbsDown className="mr-2 h-4 w-4" />
                ) : (
                  <Pencil className="mr-2 h-4 w-4" />
                )}
                {feedbackDialog.acao === "rejeitar"
                  ? "Rejeitar"
                  : "Salvar Ajuste"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog de Registrar Falha de Prontuário */}
        <Dialog open={falhaDialog} onOpenChange={setFalhaDialog}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileWarning className="h-5 w-5 text-amber-500" />
                Registrar Falha de Prontuário
              </DialogTitle>
              <DialogDescription>
                Selecione a categoria e o tipo de falha encontrada no
                prontuário.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Categoria da Falha</Label>
                <Select
                  value={falhaCategoria}
                  onValueChange={v => {
                    setFalhaCategoria(v);
                    setFalhaTipo("");
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione a categoria" />
                  </SelectTrigger>
                  <SelectContent>
                    {categoriasFalhas &&
                      Object.entries(categoriasFalhas).map(
                        ([key, cat]: [string, any]) => (
                          <SelectItem key={key} value={key}>
                            {cat.label}
                          </SelectItem>
                        )
                      )}
                  </SelectContent>
                </Select>
              </div>
              {falhaCategoria && categoriasFalhas && (
                <div className="space-y-2">
                  <Label>Tipo de Falha</Label>
                  <Select value={falhaTipo} onValueChange={setFalhaTipo}>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione o tipo" />
                    </SelectTrigger>
                    <SelectContent>
                      {(categoriasFalhas as any)[falhaCategoria]?.falhas?.map(
                        (f: string) => (
                          <SelectItem key={f} value={f}>
                            {f}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-2">
                <Label>Severidade</Label>
                <Select
                  value={falhaSeveridade}
                  onValueChange={(v: any) => setFalhaSeveridade(v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="leve">Leve</SelectItem>
                    <SelectItem value="moderada">Moderada</SelectItem>
                    <SelectItem value="grave">Grave</SelectItem>
                    <SelectItem value="critica">Crítica</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Observações / Motivo</Label>
                <Textarea
                  value={falhaDescricao}
                  onChange={e => setFalhaDescricao(e.target.value)}
                  placeholder="Descreva os motivos que levaram à marcação desta falha..."
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setFalhaDialog(false)}>
                Cancelar
              </Button>
              <Button
                onClick={() => {
                  if (!falhaCategoria || !falhaTipo) {
                    toast.error("Selecione a categoria e o tipo da falha");
                    return;
                  }
                  registrarFalhaMutation.mutate({
                    numeroConta,
                    estabelecimentoId,
                    tipoFalha: falhaTipo,
                    categoriaFalha: falhaCategoria,
                    descricao: falhaDescricao || undefined,
                    severidade: falhaSeveridade,
                  });
                }}
                disabled={registrarFalhaMutation.isPending}
              >
                {registrarFalhaMutation.isPending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                Registrar Falha
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog de Ajuste de Item */}
        <Dialog
          open={ajusteDialog.open}
          onOpenChange={open => setAjusteDialog(prev => ({ ...prev, open }))}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Wrench className="h-5 w-5 text-blue-500" />
                {ajusteDialog.tipo === "ADICIONAR_ITEM"
                  ? "Adicionar Item Faltante"
                  : ajusteDialog.tipo === "ALTERAR_QUANTIDADE"
                    ? "Alterar Quantidade"
                    : ajusteDialog.tipo === "ALTERAR_SETOR"
                      ? "Alterar Setor"
                      : "Alterar Valor"}
              </DialogTitle>
              <DialogDescription>
                {ajusteDialog.tipo === "ADICIONAR_ITEM"
                  ? "Adicione um item que está faltando na conta."
                  : ajusteDialog.tipo === "ALTERAR_SETOR"
                  ? "Corrija o setor do item para o setor correto."
                  : `Ajuste ${ajusteDialog.tipo === "ALTERAR_QUANTIDADE" ? "a quantidade" : "o valor"} do item.`}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {ajusteDialog.item && (
                <div className="bg-muted/50 p-3 rounded-lg">
                  <p className="text-sm">
                    <strong>Item:</strong> {ajusteDialog.item.codigoItem} -{" "}
                    {ajusteDialog.item.descricaoItem}
                  </p>
                  {ajusteDialog.tipo === "ALTERAR_SETOR" ? (
                    <p className="text-sm">
                      <strong>Setor atual:</strong>{" "}
                      {ajusteDialog.item.setor || "Não definido"} |{" "}
                      <strong>Data:</strong>{" "}
                      {ajusteDialog.item.dataExecucao
                        ? formatDateBR(ajusteDialog.item.dataExecucao)
                        : "-"}
                    </p>
                  ) : (
                    <p className="text-sm">
                      <strong>Qtd atual:</strong> {ajusteDialog.item.quantidade}{" "}
                      | <strong>Valor atual:</strong>{" "}
                      {formatCurrency(ajusteDialog.item.valorUnitario)} |{" "}
                      <strong>Data:</strong>{" "}
                      {ajusteDialog.item.dataExecucao
                        ? formatDateBR(ajusteDialog.item.dataExecucao)
                        : "-"}
                    </p>
                  )}
                </div>
              )}
              {ajusteDialog.tipo === "ADICIONAR_ITEM" && (
                <>
                  <div className="space-y-2">
                    <Label>Tipo do Item</Label>
                    <Select
                      value={ajusteTipoItem}
                      onValueChange={setAjusteTipoItem}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="PROCEDIMENTO">
                          Procedimento
                        </SelectItem>
                        <SelectItem value="MEDICAMENTO">Medicamento</SelectItem>
                        <SelectItem value="MATERIAL">Material</SelectItem>
                        <SelectItem value="TAXA">Taxa</SelectItem>
                        <SelectItem value="DIARIA">Diária</SelectItem>
                        <SelectItem value="SADT">SADT</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Código do Item</Label>
                    <Input
                      value={ajusteCodigo}
                      onChange={e => setAjusteCodigo(e.target.value)}
                      placeholder="Ex: 10101012"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Descrição</Label>
                    <Input
                      value={ajusteDescricao}
                      onChange={e => setAjusteDescricao(e.target.value)}
                      placeholder="Descrição do item"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label>Setor</Label>
                      <Input
                        value={ajusteSetorNovoItem}
                        onChange={e => setAjusteSetorNovoItem(e.target.value)}
                        placeholder="Ex: Centro Cirúrgico, UTI..."
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Data do Item</Label>
                      <Input
                        type="date"
                        value={ajusteDataNovoItem}
                        onChange={e => setAjusteDataNovoItem(e.target.value)}
                      />
                    </div>
                  </div>
                </>
              )}
              {(ajusteDialog.tipo === "ALTERAR_QUANTIDADE" ||
                ajusteDialog.tipo === "ADICIONAR_ITEM") && (
                <div className="space-y-2">
                  <Label>
                    {ajusteDialog.tipo === "ADICIONAR_ITEM"
                      ? "Quantidade"
                      : "Nova Quantidade"}
                  </Label>
                  <Input
                    type="number"
                    value={ajusteQtd}
                    onChange={e => setAjusteQtd(e.target.value)}
                    placeholder="Ex: 2"
                  />
                </div>
              )}
              {(ajusteDialog.tipo === "ALTERAR_VALOR" ||
                ajusteDialog.tipo === "ADICIONAR_ITEM") && (
                <div className="space-y-2">
                  <Label>
                    {ajusteDialog.tipo === "ADICIONAR_ITEM"
                      ? "Valor Unitário"
                      : "Novo Valor Unitário"}
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={ajusteValor}
                    onChange={e => setAjusteValor(e.target.value)}
                    placeholder="Ex: 150.00"
                  />
                </div>
              )}
              {ajusteDialog.tipo === "ALTERAR_SETOR" && (
                <div className="space-y-2">
                  <Label>Novo Setor</Label>
                  <Input
                    value={ajusteSetor}
                    onChange={e => setAjusteSetor(e.target.value)}
                    placeholder="Ex: UTI, Centro Cirúrgico, Enfermaria..."
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label>Justificativa</Label>
                <Textarea
                  value={ajusteJustificativa}
                  onChange={e => setAjusteJustificativa(e.target.value)}
                  placeholder="Motivo do ajuste..."
                  rows={2}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() =>
                  setAjusteDialog({ open: false, tipo: "ALTERAR_QUANTIDADE" })
                }
              >
                Cancelar
              </Button>
              <Button
                onClick={() => {
                  registrarAjusteMutation.mutate({
                    numeroConta,
                    estabelecimentoId,
                    tipoAjuste: ajusteDialog.tipo,
                    itemId: ajusteDialog.item?.id,
                    snapshotItemId:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? primeiroItem?.id
                        : undefined,
                    codigoItem:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? ajusteCodigo
                        : ajusteDialog.item?.codigoItem,
                    descricaoItem:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? ajusteDescricao
                        : ajusteDialog.item?.descricaoItem,
                    quantidadeOriginal:
                      ajusteDialog.item?.quantidade?.toString(),
                    valorOriginal: ajusteDialog.item?.valorUnitario?.toString(),
                    quantidadeAjustada: ajusteQtd || undefined,
                    valorAjustado: ajusteValor || undefined,
                    tipoItemAdicionado:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? ajusteTipoItem
                        : undefined,
                    setorNovoItem:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? ajusteSetorNovoItem || undefined
                        : undefined,
                    dataNovoItem:
                      ajusteDialog.tipo === "ADICIONAR_ITEM"
                        ? ajusteDataNovoItem || undefined
                        : undefined,
                    setorOriginal:
                      ajusteDialog.tipo === "ALTERAR_SETOR"
                        ? ajusteDialog.item?.setor || ""
                        : undefined,
                    setorAjustado:
                      ajusteDialog.tipo === "ALTERAR_SETOR"
                        ? ajusteSetor
                        : undefined,
                    justificativa: ajusteJustificativa || undefined,
                  });
                }}
                disabled={registrarAjusteMutation.isPending}
              >
                {registrarAjusteMutation.isPending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                {ajusteDialog.tipo === "ADICIONAR_ITEM"
                  ? "Adicionar Item"
                  : ajusteDialog.tipo === "ALTERAR_SETOR"
                    ? "Salvar Setor"
                    : "Salvar Ajuste"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog de Histórico de Feedbacks */}
        <Dialog
          open={historicoDialog.open}
          onOpenChange={open => setHistoricoDialog(prev => ({ ...prev, open }))}
        >
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <History className="h-5 w-5 text-indigo-500" />
                Histórico de Feedbacks
              </DialogTitle>
              <DialogDescription>
                {historicoDialog.div && (
                  <>
                    Feedbacks para: {historicoDialog.div.codigoItem} -{" "}
                    {historicoDialog.div.tipo}
                  </>
                )}
              </DialogDescription>
            </DialogHeader>

            {historicoDialog.div &&
              (() => {
              const key = `${historicoDialog.div.codigoItem || ""}_${historicoDialog.div.tipo}`;
              const feedbacks = feedbackMap.get(key) || [];
              
              if (feedbacks.length === 0) {
                return (
                  <div className="text-center py-4">
                      <p className="text-muted-foreground">
                        Nenhum feedback registrado para esta divergência.
                      </p>
                  </div>
                );
              }

              return (
                <div className="space-y-3 max-h-[400px] overflow-y-auto">
                  {feedbacks.map((fb: any, i: number) => (
                      <div
                        key={fb.id}
                        className={`p-3 rounded-lg border ${
                          fb.decisao === "aceitar"
                            ? "border-green-200 bg-green-50/50"
                            : fb.decisao === "rejeitar"
                              ? "border-red-200 bg-red-50/50"
                              : "border-gray-200 bg-gray-50/50"
                        }`}
                      >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <div className="h-6 w-6 rounded-full bg-indigo-100 flex items-center justify-center">
                            <UserCheck className="h-3.5 w-3.5 text-indigo-600" />
                          </div>
                            <span className="text-sm font-medium">
                              {fb.usuarioNome || "Auditor"}
                            </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <DecisaoBadge decisao={fb.decisao} />
                            <span className="text-xs text-muted-foreground">
                              {formatDateTimeBR(fb.createdAt)}
                            </span>
                        </div>
                      </div>
                      {fb.justificativa && (
                        <p className="text-sm text-muted-foreground mt-1 pl-8">
                          "{fb.justificativa}"
                        </p>
                      )}
                      {fb.dadosDivergencia?.valorSugerido && (
                        <p className="text-xs text-blue-600 mt-1 pl-8">
                            Valor sugerido:{" "}
                            {formatCurrency(fb.dadosDivergencia.valorSugerido)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              );
            })()}
          </DialogContent>
        </Dialog>

        {hubConvenioAberto && convenioResolvidoConta && estabelecimentoId > 0 && (
          <ConvenioHubModal
            open={hubConvenioAberto}
            onOpenChange={open => {
              setHubConvenioAberto(open);
              if (!open) auditoriaCascataAutoQuery.refetch();
            }}
            estabelecimentoId={estabelecimentoId}
            convenioId={Number(convenioResolvidoConta.id)}
            convenioNome={convenioResolvidoConta.nome}
            registroAns={convenioResolvidoConta.registroAns}
          />
        )}
      </div>
    </DashboardLayout>
  );
}

export default function ContaConvenioDetalhes() {
  const search = useSearch();
  const params = new URLSearchParams(search);
  if (params.get("fonte") === "WARLEINE") {
    return <ContaConvenioWarleineDetalhes />;
  }
  return <ContaConvenioDetalhesPadrao />;
}

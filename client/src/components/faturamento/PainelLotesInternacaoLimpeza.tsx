import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Download,
  FileText,
  Filter,
  FolderPlus,
  Layers,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
  X,
} from "lucide-react";

export interface FiltroLoteInternacaoLimpezaAtivo {
  chaveGrupo: string;
  hospitalEstabelecimentoId: number;
  convenioId: number | null;
  convenioNome: string;
  numeroLote: string | null;
  arquivoXmlFinalId: number | null;
  possuiLoteDefinido: boolean;
  totalGuias: number;
}

export interface AcaoLinhaInternacaoLimpeza {
  nonce: number;
  tipo: "upload_xml_limpo" | "enviar_lote" | "agrupar_lote";
  conta?: any;
  contaIdsSelecionadas?: number[];
}

interface PainelLotesInternacaoLimpezaProps {
  hospitais: Array<{ id: number; nome: string }>;
  convenios: Array<{
    id: number;
    nome: string;
    codigo?: string | null;
    registroAns?: string | null;
    estabelecimentoId?: number | null;
  }>;
  hospitalFiltro: string;
  convenioFiltro: string;
  competenciaFiltro: string;
  filtroLoteAtivo: FiltroLoteInternacaoLimpezaAtivo | null;
  onChangeFiltroLote: (filtro: FiltroLoteInternacaoLimpezaAtivo | null) => void;
  onRecarregarEsteira: () => void;
  acaoExternaLinha: AcaoLinhaInternacaoLimpeza | null;
  onLimparAcaoExternaLinha: () => void;
  onAbrirUploadIndividualFallback?: (conta: any) => void;
}

const ERRO_COMMIT_INCERTO_LIMPEZA =
  "Não foi possível confirmar a operação do lote de internação. O resultado pode ser incerto; aguarde a releitura da fila antes de tentar novamente. Não houve repetição automática.";

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
  if (val === 0 || val === "0" || val === "0.00") return "R$ 0,00";
  if (!n || isNaN(n)) return "R$ 0,00";
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function downloadBase64File(base64: string, fileName: string, mime = "application/zip") {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function PainelLotesInternacaoLimpeza({
  hospitais,
  convenios,
  hospitalFiltro,
  convenioFiltro,
  competenciaFiltro,
  filtroLoteAtivo,
  onChangeFiltroLote,
  onRecarregarEsteira,
  acaoExternaLinha,
  onLimparAcaoExternaLinha,
  onAbrirUploadIndividualFallback,
}: PainelLotesInternacaoLimpezaProps) {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );

  // Chave canônica de sessão + escopo (qualquer mudança incrementa scopeEpoch e fecha modais)
  const scopeKey = useMemo(
    () =>
      JSON.stringify([
        user?.id ?? null,
        hospitalFiltro,
        convenioFiltro,
        competenciaFiltro,
      ]),
    [user?.id, hospitalFiltro, convenioFiltro, competenciaFiltro]
  );

  const scopeEpochRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  if (prevScopeKeyRef.current !== scopeKey) {
    prevScopeKeyRef.current = scopeKey;
    scopeEpochRef.current += 1;
  }

  const modalUploadEpochRef = useRef(0);
  const modalEnvioEpochRef = useRef(0);
  const modalAgruparEpochRef = useRef(0);

  // Travas síncronas antes de qualquer await / mutate (impede double-submit)
  const submitUploadLockRef = useRef(false);
  const submitEnvioLockRef = useRef(false);
  const submitAgruparLockRef = useRef(false);
  const submitRetiradasLockRef = useRef(false);
  const submitZipLockRef = useRef(false);
  const [uploadSubmitting, setUploadSubmitting] = useState(false);

  const [paginaLotes, setPaginaLotes] = useState(0);
  useEffect(() => setPaginaLotes(0), [scopeKey]);

  const resumoQuery = trpc.fabricaFaturamento.resumoLotesInternacaoLimpeza.useQuery(
    {
      hospitalEstabelecimentoId:
        hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
      convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
      pagina: paginaLotes,
      tamanhoPagina: 20,
      competenciaFaturamento:
        competenciaFiltro !== "todas" ? competenciaFiltro : undefined,
    },
    {
      enabled: !!user?.id,
      placeholderData: () => undefined,
    }
  );

  const resumoInternacao = resumoQuery.data;
  const loadingLotes = resumoQuery.isLoading;
  const fetchingLotes = resumoQuery.isFetching;
  const erroLotes = resumoQuery.isError;
  const placeholderLotes = resumoQuery.isPlaceholderData;
  const dataUpdatedAt = resumoQuery.dataUpdatedAt;
  const refetchLotesInternacao = resumoQuery.refetch;

  // Dados frescos bloqueiam ações em loading, fetching, erro, placeholder ou sessão ausente
  const painelBloqueado =
    !user?.id || loadingLotes || fetchingLotes || erroLotes || placeholderLotes;
  const lotes = painelBloqueado ? [] : resumoInternacao?.lotes || [];
  // Ref síncrono de geração: protege também closures iniciadas antes de um await.
  const reviewEpochRef = useRef(0);
  const reviewKey = `${scopeKey}:${paginaLotes}:${painelBloqueado}:${dataUpdatedAt}`;
  const previousReviewKeyRef = useRef(reviewKey);
  if (previousReviewKeyRef.current !== reviewKey) {
    previousReviewKeyRef.current = reviewKey;
    reviewEpochRef.current += 1;
  }

  // Modal 1: Upload Único & Conciliação do XML Limpo de Lote de Internação
  const [modalUploadOpen, setModalUploadOpen] = useState(false);
  const [modalUploadScopeSnapshot, setModalUploadScopeSnapshot] = useState<string>("");
  const [contaReferenciaIndividual, setContaReferenciaIndividual] = useState<any | null>(null);
  const [upHospitalId, setUpHospitalId] = useState<string>("");
  const [upConvenioId, setUpConvenioId] = useState<string>("auto");
  const [upNumeroLoteManual, setUpNumeroLoteManual] = useState<string>("");
  const [upNumeroLoteOrigem, setUpNumeroLoteOrigem] = useState<string | null>(null);
  const [upContaIdsEsperadas, setUpContaIdsEsperadas] = useState<number[]>([]);
  const [arquivoXmlLimpo, setArquivoXmlLimpo] = useState<File | null>(null);
  const [resultadoConciliacao, setResultadoConciliacao] = useState<any | null>(null);
  const [idsRetiradasSelecionadas, setIdsRetiradasSelecionadas] = useState<number[]>([]);
  const [motivoRetiradas, setMotivoRetiradas] = useState<string>("");
  const [retiradasJaTratadas, setRetiradasJaTratadas] = useState<boolean>(false);

  // Modal 2: Registro Manual Explícito de Envio do Lote de Internação ao Convênio
  const [modalEnvioLoteOpen, setModalEnvioLoteOpen] = useState(false);
  const [loteAlvoEnvio, setLoteAlvoEnvio] = useState<{
    scopeKey: string;
    scopeEpoch: number;
    modalEpoch: number;
    userId: number;
    dataUpdatedAt: number;
    hospitalEstabelecimentoId: number;
    hospitalNome: string;
    convenioId: number;
    convenioNome: string;
    numeroLote: string;
    arquivoXmlFinalId: number;
    revisaoLote: string;
    totalGuias: number;
    valorTotal: number;
    guiasDivergentes: number;
    xmlLimpoReconciliado: boolean;
    contaIds: number[];
  } | null>(null);
  const [confirmacaoEnvioExterno, setConfirmacaoEnvioExterno] = useState<boolean>(false);
  const [protocoloEnvioLote, setProtocoloEnvioLote] = useState<string>("");

  // Modal 3: Agrupar / Definir Nº do Lote Manualmente na Limpeza
  const [modalAgruparOpen, setModalAgruparOpen] = useState(false);
  const [agruparSnapshot, setAgruparSnapshot] = useState<{
    scopeKey: string;
    scopeEpoch: number;
    modalEpoch: number;
    userId: number;
    contaIds: number[];
    revisaoLote?: string;
  } | null>(null);
  const [numeroLoteAgrupamento, setNumeroLoteAgrupamento] = useState<string>("");

  // Fechar e invalidar imediatamente todos os modais ao trocar sessão/usuário/hospital/filtros
  useEffect(() => {
    modalUploadEpochRef.current += 1;
    modalEnvioEpochRef.current += 1;
    modalAgruparEpochRef.current += 1;
    setModalUploadOpen(false);
    setModalEnvioLoteOpen(false);
    setModalAgruparOpen(false);
    setLoteAlvoEnvio(null);
    setAgruparSnapshot(null);
    setResultadoConciliacao(null);
    setArquivoXmlLimpo(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [scopeKey]);

  useEffect(() => {
    modalEnvioEpochRef.current += 1;
    modalAgruparEpochRef.current += 1;
    setModalEnvioLoteOpen(false);
    setModalAgruparOpen(false);
    setLoteAlvoEnvio(null);
    setAgruparSnapshot(null);
    setConfirmacaoEnvioExterno(false);
    setProtocoloEnvioLote("");
    setNumeroLoteAgrupamento("");
    if (filtroLoteAtivo) onChangeFiltroLote(null);
    if (submitUploadLockRef.current || (modalUploadOpen && !resultadoConciliacao)) {
      modalUploadEpochRef.current += 1;
      setModalUploadOpen(false);
      setArquivoXmlLimpo(null);
      setUpContaIdsEsperadas([]);
    }
    // Um resultado de importação confirmado é informativo, não revisão para enviar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewKey]);

  const recarregarTudoInternacao = () => {
    void refetchLotesInternacao();
    onRecarregarEsteira();
  };

  // Referências de origem por mutação para descartar callbacks tardios fora da geração de origem
  const uploadOriginRef = useRef<{ scopeEpoch: number; modalEpoch: number } | null>(null);
  const retiradasOriginRef = useRef<{ scopeEpoch: number; modalEpoch: number } | null>(null);
  const agruparOriginRef = useRef<{ scopeEpoch: number; modalEpoch: number } | null>(null);
  const envioOriginRef = useRef<{ scopeEpoch: number; modalEpoch: number } | null>(null);

  const tratarErroMutacao = (err: unknown) => {
    const code = (err as any)?.data?.code;
    if (
      code === "BAD_REQUEST" ||
      code === "FORBIDDEN" ||
      code === "NOT_FOUND" ||
      code === "CONFLICT" ||
      code === "PRECONDITION_FAILED"
    ) {
      toast.error((err as Error).message);
      return;
    }
    toast.error(ERRO_COMMIT_INCERTO_LIMPEZA);
  };

  const importarXmlLimpoMutation =
    trpc.fabricaFaturamento.importarXmlLimpoLoteInternacao.useMutation({
      retry: false,
      onSuccess: (res) => {
        const origin = uploadOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalUploadEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        setResultadoConciliacao(res);
        setArquivoXmlLimpo(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        const idsFora = (res.guiasForaDoXml || []).map((g: any) => Number(g.id));
        setIdsRetiradasSelecionadas(idsFora);
        setRetiradasJaTratadas(idsFora.length === 0);
        if (idsFora.length > 0) {
          toast.warning(res.mensagem);
        } else {
          toast.success(res.mensagem);
        }
      },
      onError: (err) => {
        const origin = uploadOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalUploadEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        tratarErroMutacao(err);
      },
      onSettled: () => {
        submitUploadLockRef.current = false;
        if (mountedRef.current) setUploadSubmitting(false);
      },
    });

  const tratarRetiradasMutation =
    trpc.fabricaFaturamento.tratarContasRetiradasLoteInternacao.useMutation({
      retry: false,
      onSuccess: (res) => {
        const origin = retiradasOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalUploadEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        toast.success(res.mensagem);
        setRetiradasJaTratadas(true);
        setIdsRetiradasSelecionadas([]);
      },
      onError: (err) => {
        const origin = retiradasOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalUploadEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        tratarErroMutacao(err);
      },
      onSettled: () => {
        submitRetiradasLockRef.current = false;
      },
    });

  const agruparContasMutation =
    trpc.fabricaFaturamento.agruparContasLoteInternacaoLimpeza.useMutation({
      retry: false,
      onSuccess: (res) => {
        const origin = agruparOriginRef.current;
        // Callback antigo JAMAIS fecha modal novo
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalAgruparEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        toast.success(res.mensagem);
        setModalAgruparOpen(false);
        setAgruparSnapshot(null);
        setNumeroLoteAgrupamento("");
      },
      onError: (err) => {
        const origin = agruparOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalAgruparEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        tratarErroMutacao(err);
      },
      onSettled: () => {
        submitAgruparLockRef.current = false;
      },
    });

  const enviarLoteMutation =
    trpc.fabricaFaturamento.enviarLoteInternacaoConvenio.useMutation({
      retry: false,
      onSuccess: (res) => {
        const origin = envioOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalEnvioEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        toast.success(res.mensagem);
        setModalEnvioLoteOpen(false);
        setLoteAlvoEnvio(null);
        setConfirmacaoEnvioExterno(false);
        setProtocoloEnvioLote("");
        if (filtroLoteAtivo) {
          onChangeFiltroLote(null);
        }
      },
      onError: (err) => {
        const origin = envioOriginRef.current;
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalEnvioEpochRef.current
        ) {
          return;
        }
        recarregarTudoInternacao();
        tratarErroMutacao(err);
      },
      onSettled: () => {
        submitEnvioLockRef.current = false;
      },
    });

  const baixarZipMutation =
    trpc.fabricaFaturamento.baixarZipLotesInternacaoLimpeza.useMutation({
      retry: false,
      onSuccess: (res) => {
        downloadBase64File(res.conteudoBase64, res.nomeArquivoZip);
        toast.success(
          `ZIP gerado com ${res.totalArquivosXmlDistintos} arquivo(s) XML único(s) (${res.totalGuias} conta(s)).`,
        );
      },
      onError: (err) => tratarErroMutacao(err),
      onSettled: () => {
        submitZipLockRef.current = false;
      },
    });

  const abrirModalUploadParaGrupo = (
    grupo?: {
      hospitalEstabelecimentoId: number;
      convenioId: number | null;
      numeroLote: string | null;
      contaIds: number[];
    },
    contaIndividualRef?: any
  ) => {
    if (painelBloqueado) return;
    modalUploadEpochRef.current += 1;
    setModalUploadScopeSnapshot(scopeKey);
    setResultadoConciliacao(null);
    setArquivoXmlLimpo(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setMotivoRetiradas("");
    setIdsRetiradasSelecionadas([]);
    setRetiradasJaTratadas(false);
    setContaReferenciaIndividual(contaIndividualRef || null);

    if (grupo) {
      setUpHospitalId(String(grupo.hospitalEstabelecimentoId));
      setUpConvenioId(grupo.convenioId ? String(grupo.convenioId) : "auto");
      const ehPlaceholder = /^LOTE-FAB-\d+$/i.test(String(grupo.numeroLote || ""));
      const loteLimpo = grupo.numeroLote && !ehPlaceholder ? grupo.numeroLote : "";
      setUpNumeroLoteManual(loteLimpo);
      setUpNumeroLoteOrigem(loteLimpo || null);
      setUpContaIdsEsperadas(grupo.contaIds || []);
    } else {
      const hospDefault =
        hospitalFiltro !== "todos"
          ? hospitalFiltro
          : hospitaisValidos[0]
            ? String(hospitaisValidos[0].id)
            : "";
      setUpHospitalId(hospDefault);
      setUpConvenioId(convenioFiltro !== "todos" ? convenioFiltro : "auto");
      setUpNumeroLoteManual("");
      setUpNumeroLoteOrigem(null);
      setUpContaIdsEsperadas([]);
    }

    setModalUploadOpen(true);
  };

  const abrirModalEnvioParaGrupo = (grupo: {
    hospitalEstabelecimentoId: number;
    hospitalNome: string;
    convenioId: number | null;
    convenioNome: string;
    numeroLote: string | null;
    arquivoXmlFinalId: number | null;
    revisaoLote: string;
    totalGuias: number;
    valorTotal: number;
    guiasDivergentes: number;
    xmlLimpoReconciliado: boolean;
    contaIds: number[];
  }) => {
    if (painelBloqueado || !user?.id) return;
    if (!grupo.convenioId || !grupo.numeroLote || !grupo.arquivoXmlFinalId || !grupo.xmlLimpoReconciliado) {
      toast.error(
        "Concilie primeiro o XML Limpo íntegro do lote inteiro (sem divergências e com todas as contas concluídas) antes de registrar o envio manual."
      );
      return;
    }

    modalEnvioEpochRef.current += 1;
    setLoteAlvoEnvio({
      scopeKey,
      scopeEpoch: scopeEpochRef.current,
      modalEpoch: modalEnvioEpochRef.current,
      userId: user.id,
      dataUpdatedAt,
      hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
      hospitalNome: grupo.hospitalNome,
      convenioId: grupo.convenioId,
      convenioNome: grupo.convenioNome,
      numeroLote: grupo.numeroLote,
      arquivoXmlFinalId: grupo.arquivoXmlFinalId,
      revisaoLote: grupo.revisaoLote,
      totalGuias: grupo.totalGuias,
      valorTotal: grupo.valorTotal,
      guiasDivergentes: grupo.guiasDivergentes,
      xmlLimpoReconciliado: grupo.xmlLimpoReconciliado,
      contaIds: [...grupo.contaIds].sort((a, b) => a - b),
    });
    setConfirmacaoEnvioExterno(false);
    setProtocoloEnvioLote("");
    setModalEnvioLoteOpen(true);
  };

  const abrirModalAgruparContas = (
    contaIds: number[],
    numeroLoteSugerido?: string | null,
    revisaoLote?: string
  ) => {
    if (painelBloqueado || !user?.id) return;
    modalAgruparEpochRef.current += 1;
    setAgruparSnapshot({
      scopeKey,
      scopeEpoch: scopeEpochRef.current,
      modalEpoch: modalAgruparEpochRef.current,
      userId: user.id,
      contaIds: [...contaIds].sort((a, b) => a - b),
      revisaoLote,
    });
    const ehPlaceholder = /^LOTE-FAB-\d+$/i.test(String(numeroLoteSugerido || ""));
    setNumeroLoteAgrupamento(
      numeroLoteSugerido && !ehPlaceholder ? numeroLoteSugerido : ""
    );
    setModalAgruparOpen(true);
  };

  useEffect(() => {
    if (!acaoExternaLinha || painelBloqueado) return;
    const { tipo, conta, contaIdsSelecionadas } = acaoExternaLinha;
    onLimparAcaoExternaLinha();

    if (tipo === "agrupar_lote" && contaIdsSelecionadas && contaIdsSelecionadas.length > 0) {
      abrirModalAgruparContas(contaIdsSelecionadas, conta?.numeroLote || null);
      return;
    }

    if (!conta) return;
    const numLoteRaw = conta.numeroLote ? String(conta.numeroLote).trim() : null;
    const ehPlaceholder = /^LOTE-FAB-\d+$/i.test(String(numLoteRaw || ""));
    const numLoteConta = numLoteRaw && !ehPlaceholder ? numLoteRaw : null;
    const convIdConta = conta.convenioId ? Number(conta.convenioId) : null;

    const grupoCorrespondente = lotes.find(
      (g) =>
        g.hospitalEstabelecimentoId === Number(conta.hospitalEstabelecimentoId) &&
        (g.convenioId ?? null) === convIdConta &&
        (g.numeroLote ?? null) === numLoteConta
    );

    if (tipo === "upload_xml_limpo") {
      abrirModalUploadParaGrupo(
        grupoCorrespondente || {
          hospitalEstabelecimentoId: Number(conta.hospitalEstabelecimentoId),
          convenioId: convIdConta,
          numeroLote: numLoteConta,
          contaIds:
            contaIdsSelecionadas && contaIdsSelecionadas.length > 0
              ? contaIdsSelecionadas
              : [Number(conta.id)],
        },
        conta
      );
    } else if (tipo === "enviar_lote" && grupoCorrespondente) {
      abrirModalEnvioParaGrupo(grupoCorrespondente);
    } else if (tipo === "enviar_lote") {
      toast.error("Atualize e concilie o XML limpo do lote antes de registrar o envio manual.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acaoExternaLinha, lotes, painelBloqueado]);

  const conveniosDoHospitalUpload = useMemo(() => {
    if (!upHospitalId) return convenios;
    return convenios.filter(
      (c) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(upHospitalId)
    );
  }, [convenios, upHospitalId]);

  const handleExecutarUploadXmlLimpo = async () => {
    if (
      submitUploadLockRef.current ||
      importarXmlLimpoMutation.isPending ||
      painelBloqueado ||
      !modalUploadOpen ||
      modalUploadScopeSnapshot !== scopeKey
    ) {
      return;
    }
    if (!upHospitalId) {
      toast.error("Selecione o Hospital do lote de Internação.");
      return;
    }
    if (!arquivoXmlLimpo) {
      toast.error("Selecione o arquivo XML do lote de Internação gerado pelo sistema do hospital.");
      return;
    }

    const originReviewEpoch = reviewEpochRef.current;
    const originScopeEpoch = scopeEpochRef.current;
    const originModalEpoch = modalUploadEpochRef.current;
    submitUploadLockRef.current = true;
    setUploadSubmitting(true);
    uploadOriginRef.current = { scopeEpoch: originScopeEpoch, modalEpoch: originModalEpoch };

    try {
      const base64 = await fileToBase64(arquivoXmlLimpo);
      if (
        !mountedRef.current ||
        originReviewEpoch !== reviewEpochRef.current ||
        originScopeEpoch !== scopeEpochRef.current ||
        originModalEpoch !== modalUploadEpochRef.current
      ) {
        submitUploadLockRef.current = false;
        if (mountedRef.current) setUploadSubmitting(false);
        return;
      }

      const convObj =
        upConvenioId && upConvenioId !== "auto"
          ? convenios.find((c) => String(c.id) === upConvenioId)
          : null;

      importarXmlLimpoMutation.mutate({
        hospitalEstabelecimentoId: Number(upHospitalId),
        convenioId: convObj ? Number(convObj.id) : null,
        convenioNome: convObj ? convObj.nome : null,
        nomeArquivo: arquivoXmlLimpo.name,
        conteudoBase64: base64,
        numeroLoteManual: upNumeroLoteManual.trim() || null,
        numeroLoteOrigem: upNumeroLoteOrigem,
        contaIdsEsperadasLimpeza:
          upContaIdsEsperadas.length > 0 ? upContaIdsEsperadas : undefined,
      });
    } catch {
      submitUploadLockRef.current = false;
      if (mountedRef.current) {
        setUploadSubmitting(false);
        toast.error("Não foi possível ler o arquivo XML selecionado.");
      }
    }
  };

  const handleTratarRetiradas = (
    acao: "manter_limpeza_sem_lote" | "devolver_faturamento"
  ) => {
    if (
      submitRetiradasLockRef.current ||
      tratarRetiradasMutation.isPending ||
      modalUploadScopeSnapshot !== scopeKey
    ) {
      return;
    }
    if (idsRetiradasSelecionadas.length === 0) {
      toast.error("Selecione pelo menos uma conta retirada do arquivo.");
      return;
    }
    submitRetiradasLockRef.current = true;
    retiradasOriginRef.current = {
      scopeEpoch: scopeEpochRef.current,
      modalEpoch: modalUploadEpochRef.current,
    };
    tratarRetiradasMutation.mutate({
      contaIds: idsRetiradasSelecionadas,
      acao,
      motivo: motivoRetiradas.trim() || null,
    });
  };

  const handleAvancarEnvioPosConciliacao = () => {
    if (!resultadoConciliacao || !user?.id || modalUploadScopeSnapshot !== scopeKey) return;
    if (resultadoConciliacao.guiasDivergentes > 0) {
      toast.error("Existem contas divergentes neste lote; revise a auditoria antes de registrar o envio.");
      return;
    }
    const grupoFresco = lotes.find(g => g.arquivoXmlFinalId === Number(resultadoConciliacao.arquivoId));
    if (painelBloqueado || !grupoFresco) {
      toast.error("Aguarde a releitura confirmada e revise o lote atualizado antes de abrir novo registro.");
      return;
    }
    modalUploadEpochRef.current += 1;
    setModalUploadOpen(false);
    abrirModalEnvioParaGrupo(grupoFresco);
  };

  const envioModalFresco =
    !!loteAlvoEnvio &&
    !painelBloqueado &&
    loteAlvoEnvio.dataUpdatedAt === dataUpdatedAt &&
    lotes.some(g => g.revisaoLote === loteAlvoEnvio.revisaoLote && g.arquivoXmlFinalId === loteAlvoEnvio.arquivoXmlFinalId && JSON.stringify([...g.contaIds].sort((a,b)=>a-b)) === JSON.stringify(loteAlvoEnvio.contaIds)) &&
    loteAlvoEnvio.scopeKey === scopeKey &&
    loteAlvoEnvio.scopeEpoch === scopeEpochRef.current &&
    loteAlvoEnvio.modalEpoch === modalEnvioEpochRef.current &&
    loteAlvoEnvio.userId === user?.id &&
    loteAlvoEnvio.xmlLimpoReconciliado &&
    loteAlvoEnvio.guiasDivergentes === 0 &&
    Boolean(loteAlvoEnvio.revisaoLote) &&
    confirmacaoEnvioExterno &&
    protocoloEnvioLote.trim().length >= 3;

  const handleConfirmarEnvioLote = () => {
    if (
      !envioModalFresco ||
      !loteAlvoEnvio ||
      submitEnvioLockRef.current ||
      enviarLoteMutation.isPending
    ) {
      return;
    }
    const protocolo = protocoloEnvioLote.trim();
    if (/^PROT-(?:INT|SAF|AMB|SADT|ENV)(?:-|$)/i.test(protocolo)) {
      toast.error("Informe o protocolo externo real obtido no portal do convênio (protocolos sintéticos não são aceitos).");
      return;
    }

    submitEnvioLockRef.current = true;
    envioOriginRef.current = {
      scopeEpoch: loteAlvoEnvio.scopeEpoch,
      modalEpoch: loteAlvoEnvio.modalEpoch,
    };

    enviarLoteMutation.mutate({
      hospitalEstabelecimentoId: loteAlvoEnvio.hospitalEstabelecimentoId,
      convenioId: loteAlvoEnvio.convenioId,
      numeroLote: loteAlvoEnvio.numeroLote,
      arquivoXmlFinalId: loteAlvoEnvio.arquivoXmlFinalId,
      contaIds: loteAlvoEnvio.contaIds,
      revisaoEsperada: loteAlvoEnvio.revisaoLote,
      confirmacaoEnvioExterno: true,
      metodoEnvioConvenio: "manual",
      protocoloEnvio: protocolo,
    });
  };

  const handleConfirmarAgrupamento = () => {
    if (
      !agruparSnapshot ||
      painelBloqueado ||
      submitAgruparLockRef.current ||
      agruparContasMutation.isPending ||
      agruparSnapshot.scopeKey !== scopeKey ||
      agruparSnapshot.scopeEpoch !== scopeEpochRef.current ||
      agruparSnapshot.modalEpoch !== modalAgruparEpochRef.current ||
      agruparSnapshot.userId !== user?.id
    ) {
      return;
    }

    submitAgruparLockRef.current = true;
    agruparOriginRef.current = {
      scopeEpoch: agruparSnapshot.scopeEpoch,
      modalEpoch: agruparSnapshot.modalEpoch,
    };
    agruparContasMutation.mutate({
      contaIds: agruparSnapshot.contaIds,
      numeroLote: numeroLoteAgrupamento.trim() || null,
      ...(agruparSnapshot.revisaoLote ? { revisaoEsperada: agruparSnapshot.revisaoLote } : {}),
    });
  };

  const handleBaixarZipHospital = (hospitalId: number, arquivoIds: number[]) => {
    if (painelBloqueado || submitZipLockRef.current || baixarZipMutation.isPending) return;
    const unicos = [...new Set(arquivoIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
    if (unicos.length === 0) {
      toast.error("Nenhum arquivo XML limpo elegível para exportar neste hospital.");
      return;
    }
    submitZipLockRef.current = true;
    baixarZipMutation.mutate({
      hospitalEstabelecimentoId: hospitalId,
      arquivoXmlFinalIds: unicos,
    });
  };

  const zipElegiveisPorHospital = useMemo(() => {
    const mapa = new Map<number, { hospitalNome: string; arquivoIds: Set<number> }>();
    for (const l of lotes) {
      if (!l.xmlLimpoReconciliado || !l.arquivoXmlFinalId) continue;
      let entry = mapa.get(l.hospitalEstabelecimentoId);
      if (!entry) {
        entry = { hospitalNome: l.hospitalNome, arquivoIds: new Set<number>() };
        mapa.set(l.hospitalEstabelecimentoId, entry);
      }
      entry.arquivoIds.add(l.arquivoXmlFinalId);
    }
    return [...mapa.entries()].map(([hospitalId, info]) => ({
      hospitalId,
      hospitalNome: info.hospitalNome,
      arquivoIds: [...info.arquivoIds].sort((a, b) => a - b),
    }));
  }, [lotes]);

  return (
    <>
      {!painelBloqueado && <div className="flex items-center gap-2 text-xs">
        <Button variant="outline" disabled={paginaLotes === 0} onClick={() => setPaginaLotes(p => p - 1)}>Página anterior</Button>
        <span>Página {paginaLotes + 1} • totais do escopo completo • ZIP somente desta página</span>
        <Button variant="outline" disabled={!resumoInternacao?.paginacao?.temProximaPagina} onClick={() => setPaginaLotes(p => p + 1)}>Próxima página</Button>
      </div>}
      {/* PAINEL DE LOTES DE INTERNAÇÃO NO SETOR 5 (LIMPEZA / ENVIO) */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/45 dark:bg-emerald-950/20 p-4 space-y-3 mt-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                Lotes de Internação para Limpeza & Registro de Envio (Múltiplas Contas por Lote)
              </span>
              {!painelBloqueado && lotes.length > 0 && (
                <Badge className="bg-emerald-700 text-white text-[11px]">
                  {resumoInternacao?.totalLotes || 0} lote(s) •{" "}
                  {resumoInternacao?.totalContasInternacaoLimpeza || 0} conta(s) •{" "}
                  {resumoInternacao?.totalArquivosXmlDistintos || 0} XML(s) único(s) •{" "}
                  {resumoInternacao?.totalProtocolosDistintos || 0} protocolo(s) •{" "}
                  {formatCurrency(resumoInternacao?.valorTotalInternacaoLimpeza || 0)}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Concilie o XML limpo de internação (<strong>guiaResumoInternacao</strong>) com manifesto
              íntegro, confira contagens distintas de XMLs/protocolos, baixe o ZIP deduplicado por
              hospital e registre o envio manual somente com protocolo externo real.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {filtroLoteAtivo && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChangeFiltroLote(null)}
                className="h-8 gap-1 text-xs border-emerald-300 bg-white dark:bg-slate-900"
              >
                <X className="h-3.5 w-3.5" />
                Limpar Filtro de Lote
              </Button>
            )}
            {zipElegiveisPorHospital.map((hz) => (
              <Button
                key={hz.hospitalId}
                type="button"
                size="sm"
                variant="outline"
                disabled={painelBloqueado || baixarZipMutation.isPending}
                onClick={() => handleBaixarZipHospital(hz.hospitalId, hz.arquivoIds)}
                className="h-8 gap-1.5 text-xs border-emerald-300 text-emerald-900 bg-white dark:bg-slate-900"
                title={`Baixar ZIP deduplicado (${hz.arquivoIds.length} XML único(s)) do hospital ${hz.hospitalNome}`}
              >
                <Download className="h-3.5 w-3.5" />
                ZIP {hz.hospitalNome} ({hz.arquivoIds.length} XML)
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              disabled={painelBloqueado}
              onClick={() => abrirModalUploadParaGrupo()}
              className="h-8 gap-1.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar XML Limpo de Lote (Internação)
            </Button>
          </div>
        </div>

        {erroLotes ? (
          <div className="rounded-lg border border-red-300 bg-red-50/90 dark:bg-red-950/30 p-3 flex items-center justify-between gap-3 text-xs text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
              <span>
                Falha ao carregar os lotes de Internação da Limpeza. Ações bloqueadas sobre cache
                antigo até nova leitura confirmada.
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void refetchLotesInternacao()}
              className="h-7 text-xs bg-white dark:bg-slate-900 shrink-0"
            >
              <RefreshCw className="h-3 w-3 mr-1" />
              Tentar novamente
            </Button>
          </div>
        ) : loadingLotes || fetchingLotes ? (
          <div className="text-xs text-muted-foreground py-2 flex items-center gap-1.5">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            Atualizando lotes de Internação em Limpeza...
          </div>
        ) : lotes.length === 0 ? (
          <div className="text-xs text-muted-foreground py-1">
            Nenhuma conta de Internação aguardando no Setor 5 com os filtros atuais.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {lotes.map((lote) => {
              const isFiltrado = filtroLoteAtivo?.chaveGrupo === lote.chaveGrupo;
              const podeEnviarManual =
                !painelBloqueado &&
                lote.xmlLimpoReconciliado &&
                Boolean(lote.arquivoXmlFinalId) &&
                lote.guiasDivergentes === 0;
              return (
                <Card
                  key={lote.chaveGrupo}
                  className={`shadow-xs transition-all ${
                    isFiltrado
                      ? "border-2 border-emerald-700 bg-white dark:bg-slate-900"
                      : "border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/80"
                  }`}
                >
                  <CardContent className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-xs flex items-center gap-1 text-foreground truncate">
                          <Building2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                          <span className="truncate">{lote.hospitalNome}</span>
                        </div>
                        <div className="text-xs font-medium text-muted-foreground truncate">
                          {lote.convenioNome}
                        </div>
                      </div>

                      {lote.possuiLoteDefinido ? (
                        <Badge
                          variant="secondary"
                          className="font-mono text-[11px] bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200 shrink-0"
                        >
                          Lote #{lote.numeroLote}
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-amber-300 bg-amber-50 text-amber-800 shrink-0"
                        >
                          Sem Lote Fechado
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-baseline justify-between gap-2 border-y border-slate-100 dark:border-slate-800 py-2">
                      <div className="text-xs">
                        <span className="text-base font-bold text-foreground">
                          {lote.totalGuias}
                        </span>{" "}
                        <span className="text-muted-foreground">
                          conta(s) • {lote.totalItens} itens • {lote.totalArquivosXmlDistintos} XML(s) • {lote.totalProtocolosDistintos} prot.
                        </span>
                      </div>
                      <div className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                        {formatCurrency(lote.valorTotal)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {lote.xmlLimpoReconciliado ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-emerald-50 text-emerald-800 border-emerald-300"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5 mr-1" />
                          XML Limpo Conciliado
                        </Badge>
                      ) : lote.possuiLoteDefinido ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-sky-50 text-sky-800 border-sky-200"
                        >
                          Agrupado (Conciliação Pendente)
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-amber-50 text-amber-800 border-amber-300"
                        >
                          Aguardando Lote / XML Limpo
                        </Badge>
                      )}

                      {lote.guiasConformes > 0 && (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-emerald-200 text-emerald-700"
                        >
                          {lote.guiasConformes} OK
                        </Badge>
                      )}
                      {lote.guiasRevisadas > 0 && (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-indigo-200 text-indigo-700"
                        >
                          {lote.guiasRevisadas} revisada(s)
                        </Badge>
                      )}
                      {lote.guiasDivergentes > 0 && (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-red-50 border-red-200 text-red-700"
                        >
                          <AlertTriangle className="h-2.5 w-2.5 mr-1" />
                          {lote.guiasDivergentes} divergente(s)
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant={isFiltrado ? "default" : "ghost"}
                        disabled={painelBloqueado}
                        onClick={() =>
                          onChangeFiltroLote(
                            isFiltrado
                              ? null
                              : {
                                  chaveGrupo: lote.chaveGrupo,
                                  hospitalEstabelecimentoId: lote.hospitalEstabelecimentoId,
                                  convenioId: lote.convenioId,
                                  convenioNome: lote.convenioNome,
                                  numeroLote: lote.numeroLote,
                                  arquivoXmlFinalId: lote.arquivoXmlFinalId,
                                  possuiLoteDefinido: lote.possuiLoteDefinido,
                                  totalGuias: lote.totalGuias,
                                }
                          )
                        }
                        className="h-7 px-2 text-[11px] gap-1"
                        title="Filtrar a tabela abaixo para exibir somente as contas deste lote de Internação"
                      >
                        <Filter className="h-3 w-3" />
                        {isFiltrado ? "Filtrado" : `Ver (${lote.totalGuias})`}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={painelBloqueado}
                        onClick={() =>
                          abrirModalAgruparContas(lote.contaIds, lote.numeroLote, lote.revisaoLote)
                        }
                        className="h-7 px-2 text-[11px] gap-1"
                        title="Definir ou alterar o Nº do Lote destas contas de Internação"
                      >
                        <FolderPlus className="h-3 w-3" />
                        Nº Lote
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={painelBloqueado}
                        onClick={() => abrirModalUploadParaGrupo(lote)}
                        className="h-7 px-2.5 text-[11px] gap-1 border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                      >
                        <Upload className="h-3 w-3" />
                        XML Limpo
                      </Button>

                      {lote.xmlLimpoReconciliado && lote.arquivoXmlFinalId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={painelBloqueado || baixarZipMutation.isPending}
                          onClick={() =>
                            handleBaixarZipHospital(lote.hospitalEstabelecimentoId, [
                              lote.arquivoXmlFinalId!,
                            ])
                          }
                          className="h-7 px-2 text-[11px] gap-1"
                          title="Baixar ZIP com o XML único deste lote"
                        >
                          <Download className="h-3 w-3" />
                          ZIP
                        </Button>
                      )}

                      <Button
                        type="button"
                        size="sm"
                        disabled={!podeEnviarManual}
                        onClick={() => abrirModalEnvioParaGrupo(lote)}
                        className="h-7 px-2.5 text-[11px] gap-1 ml-auto bg-cyan-600 hover:bg-cyan-700 text-white"
                        title={
                          podeEnviarManual
                            ? "Registrar envio manual externo já realizado com protocolo real"
                            : "Exige XML Limpo conciliado, 100% das contas concluídas e sem divergências"
                        }
                      >
                        <Send className="h-3 w-3" />
                        Registrar Envio ({lote.totalGuias})
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* MODAL 1: UPLOAD ÚNICO & CONCILIAÇÃO DO ARQUIVO XML LIMPO DE LOTE DE INTERNAÇÃO */}
      <Dialog
        open={modalUploadOpen && modalUploadScopeSnapshot === scopeKey && !!user?.id}
        onOpenChange={(next) => {
          if (!next) {
            modalUploadEpochRef.current += 1;
            setModalUploadOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-emerald-700" />
              {resultadoConciliacao
                ? `Conciliação Concluída — Lote Internação #${resultadoConciliacao.numeroLote}`
                : "Importar XML Limpo de Lote de Internação (Manifesto Integral)"}
            </DialogTitle>
            <DialogDescription>
              {resultadoConciliacao
                ? "Confira o resultado da conciliação das contas na Limpeza e trate eventuais contas retiradas antes do registro de envio."
                : "Suba o arquivo XML de guiaResumoInternacao exportado pelo hospital. Todas as guias presentes no arquivo devem estar elegíveis na fila do Setor 5 (Limpeza) do mesmo hospital e convênio."}
            </DialogDescription>
          </DialogHeader>

          {!resultadoConciliacao ? (
            <div className="space-y-4 py-2">
              {upContaIdsEsperadas.length > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-xs text-emerald-950 dark:text-emerald-200">
                  Conciliando sobre{" "}
                  {upNumeroLoteOrigem ? (
                    <>
                      o lote atual <strong>#{upNumeroLoteOrigem}</strong>
                    </>
                  ) : (
                    "o grupo selecionado"
                  )}{" "}
                  (<strong>{upContaIdsEsperadas.length} conta(s)</strong> aguardando na Limpeza).
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Hospital (Estabelecimento) *</Label>
                  <Select value={upHospitalId} onValueChange={setUpHospitalId} disabled={uploadSubmitting}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Selecione..." />
                    </SelectTrigger>
                    <SelectContent>
                      {hospitaisValidos.map((h) => (
                        <SelectItem key={h.id} value={String(h.id)}>
                          {h.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Convênio</Label>
                  <Select value={upConvenioId} onValueChange={setUpConvenioId} disabled={uploadSubmitting}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Auto pelo Registro ANS..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Detectar pelo XML (Registro ANS)</SelectItem>
                      {conveniosDoHospitalUpload.map((c) => (
                        <SelectItem key={c.id} value={String(c.id)}>
                          {c.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Nº do Lote Final (Opcional)</Label>
                  <Input
                    value={upNumeroLoteManual}
                    onChange={(e) => setUpNumeroLoteManual(e.target.value)}
                    maxLength={64}
                    disabled={uploadSubmitting}
                    placeholder="Extraído do XML..."
                    className="h-9 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="border-2 border-dashed border-emerald-300 dark:border-emerald-800 rounded-xl p-5 text-center space-y-2.5 bg-emerald-50/30 dark:bg-emerald-950/20">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xml,text/xml,application/xml"
                  className="hidden"
                  onChange={(e) => setArquivoXmlLimpo(e.target.files?.[0] || null)}
                />
                <FileText className="h-9 w-9 text-emerald-700 mx-auto" />
                {arquivoXmlLimpo ? (
                  <div className="flex items-center justify-center gap-2 text-xs font-semibold text-emerald-700">
                    <span>
                      {arquivoXmlLimpo.name} ({Math.round(arquivoXmlLimpo.size / 1024)} KB)
                    </span>
                    <button
                      type="button"
                      className="text-red-600 hover:underline"
                      disabled={uploadSubmitting}
                      onClick={() => setArquivoXmlLimpo(null)}
                    >
                      Remover
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Selecione o arquivo XML do Lote de Internação exportado pelo sistema do hospital
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadSubmitting}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Escolher XML do Lote de Internação
                </Button>
              </div>

              {contaReferenciaIndividual && onAbrirUploadIndividualFallback && (
                <div className="pt-1 border-t flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Abriu a partir da Conta #{contaReferenciaIndividual.numeroContaHospital || contaReferenciaIndividual.numeroGuia}.
                  </span>
                  <button
                    type="button"
                    className="text-primary underline font-medium"
                    onClick={() => {
                      const alvo = contaReferenciaIndividual;
                      modalUploadEpochRef.current += 1;
                      setModalUploadOpen(false);
                      onAbrirUploadIndividualFallback(alvo);
                    }}
                  >
                    Usar upload individual (1 conta)
                  </button>
                </div>
              )}

              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={uploadSubmitting}
                  onClick={() => {
                    modalUploadEpochRef.current += 1;
                    setModalUploadOpen(false);
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleExecutarUploadXmlLimpo}
                  disabled={!arquivoXmlLimpo || !upHospitalId || uploadSubmitting || importarXmlLimpoMutation.isPending || painelBloqueado}
                  className="gap-2 bg-emerald-700 hover:bg-emerald-800 text-white"
                >
                  {uploadSubmitting || importarXmlLimpoMutation.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Conciliando Contas na Limpeza...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      Importar e Conciliar Contas da Limpeza
                    </>
                  )}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="font-bold text-sm text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Arquivo Único Vinculado • Lote #{resultadoConciliacao.numeroLote} (
                    {resultadoConciliacao.convenioNome})
                  </div>
                  <div className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                    {resultadoConciliacao.qtdConciliadasLimpeza} conta(s) vinculada(s) •{" "}
                    {formatCurrency(resultadoConciliacao.valorTotalLote)}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  <Badge variant="outline" className="bg-white dark:bg-slate-900">
                    Guias no XML: {resultadoConciliacao.totalGuiasXml}
                  </Badge>
                  <Badge variant="outline" className="bg-white dark:bg-slate-900">
                    Vinculadas na Limpeza: {resultadoConciliacao.qtdConciliadasLimpeza}
                  </Badge>
                  <Badge
                    variant="outline"
                    className="bg-emerald-100 text-emerald-900 border-emerald-300"
                  >
                    Conformes: {resultadoConciliacao.guiasConformes}
                  </Badge>
                  {resultadoConciliacao.guiasDivergentes > 0 && (
                    <Badge
                      variant="outline"
                      className="bg-red-100 text-red-900 border-red-300"
                    >
                      Com divergência nas regras: {resultadoConciliacao.guiasDivergentes}
                    </Badge>
                  )}
                </div>
              </div>

              {Array.isArray(resultadoConciliacao.guiasForaDoXml) &&
                resultadoConciliacao.guiasForaDoXml.length > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/85 dark:bg-amber-950/30 p-4 space-y-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-xs">
                        <div className="font-bold text-sm text-amber-950 dark:text-amber-100">
                          {resultadoConciliacao.guiasForaDoXml.length} conta(s) que estavam no lote
                          na Limpeza NÃO vieram neste XML final
                        </div>
                        <p className="text-amber-900/90 dark:text-amber-200/90">
                          Escolha abaixo se deseja mantê-las na fila de Limpeza ou devolvê-las ao
                          Faturamento para correção:
                        </p>
                      </div>
                    </div>

                    {retiradasJaTratadas ? (
                      <div className="rounded-lg bg-emerald-100/80 border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        Contas fora do XML já foram tratadas com sucesso!
                      </div>
                    ) : (
                      <>
                        <div className="max-h-40 overflow-y-auto rounded-lg border bg-white dark:bg-slate-900 divide-y">
                          {resultadoConciliacao.guiasForaDoXml.map((g: any) => {
                            const checked = idsRetiradasSelecionadas.includes(Number(g.id));
                            return (
                              <label
                                key={g.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-muted/50"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const idNum = Number(g.id);
                                      if (e.target.checked) {
                                        setIdsRetiradasSelecionadas([
                                          ...idsRetiradasSelecionadas,
                                          idNum,
                                        ]);
                                      } else {
                                        setIdsRetiradasSelecionadas(
                                          idsRetiradasSelecionadas.filter((x) => x !== idNum)
                                        );
                                      }
                                    }}
                                  />
                                  <span className="font-mono font-semibold text-primary">
                                    Conta #{g.numeroGuia}
                                  </span>
                                  <span className="truncate">{g.nomePaciente}</span>
                                </div>
                                <span className="font-semibold shrink-0">
                                  {formatCurrency(g.valor)}
                                </span>
                              </label>
                            );
                          })}
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">
                            Observação / Motivo da retirada do lote (Opcional)
                          </Label>
                          <Input
                            value={motivoRetiradas}
                            onChange={(e) => setMotivoRetiradas(e.target.value)}
                            placeholder="Ex: Conta aguardando assinatura/anexo, ficará para o próximo lote..."
                            className="h-8 text-xs bg-white dark:bg-slate-900"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                              idsRetiradasSelecionadas.length === 0 ||
                              tratarRetiradasMutation.isPending
                            }
                            onClick={() => handleTratarRetiradas("manter_limpeza_sem_lote")}
                            className="h-8 text-xs bg-white dark:bg-slate-900"
                          >
                            Manter na Limpeza p/ Próximo Lote ({idsRetiradasSelecionadas.length})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={
                              idsRetiradasSelecionadas.length === 0 ||
                              tratarRetiradasMutation.isPending
                            }
                            onClick={() => handleTratarRetiradas("devolver_faturamento")}
                            className="h-8 text-xs gap-1"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Devolver ao Faturamento c/ Erro ({idsRetiradasSelecionadas.length})
                          </Button>
                        </div>
                      </>
                    )}
                  </div>
                )}

              <DialogFooter className="gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    modalUploadEpochRef.current += 1;
                    setModalUploadOpen(false);
                  }}
                >
                  Concluir e Fechar
                </Button>
                <Button
                  disabled={
                    resultadoConciliacao.guiasDivergentes > 0 ||
                    (Array.isArray(resultadoConciliacao.guiasForaDoXml) &&
                      resultadoConciliacao.guiasForaDoXml.length > 0 &&
                      !retiradasJaTratadas)
                  }
                  onClick={handleAvancarEnvioPosConciliacao}
                  className="gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white"
                >
                  <Send className="h-4 w-4" />
                  Registrar Envio Manual do Lote #{resultadoConciliacao.numeroLote}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 2: REGISTRO MANUAL EXPLÍCITO DE ENVIO DO LOTE DE INTERNAÇÃO */}
      <Dialog
        open={
          modalEnvioLoteOpen &&
          !!loteAlvoEnvio &&
          loteAlvoEnvio.scopeKey === scopeKey &&
          loteAlvoEnvio.scopeEpoch === scopeEpochRef.current &&
          loteAlvoEnvio.userId === user?.id &&
          !painelBloqueado
        }
        onOpenChange={(next) => {
          if (!next && !enviarLoteMutation.isPending) {
            modalEnvioEpochRef.current += 1;
            setModalEnvioLoteOpen(false);
            setLoteAlvoEnvio(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-cyan-600" />
              Registrar Envio Manual — Lote #{loteAlvoEnvio?.numeroLote} ({loteAlvoEnvio?.convenioNome})
            </DialogTitle>
            <DialogDescription>
              <strong>{loteAlvoEnvio?.hospitalNome}</strong> •{" "}
              <strong>{loteAlvoEnvio?.convenioNome}</strong> • Arquivo XML #
              {loteAlvoEnvio?.arquivoXmlFinalId}
              <br />
              Esta ação <strong>não transmite XML</strong>; registra apenas o protocolo real de um
              envio já realizado no portal do convênio para todas as{" "}
              <strong>{loteAlvoEnvio?.totalGuias} conta(s)</strong> (
              <strong>{formatCurrency(loteAlvoEnvio?.valorTotal)}</strong>).
            </DialogDescription>
          </DialogHeader>

          {loteAlvoEnvio && (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Protocolo Externo Real do Portal do Convênio *</Label>
                <Input
                  value={protocoloEnvioLote}
                  disabled={enviarLoteMutation.isPending}
                  onChange={(e) => setProtocoloEnvioLote(e.target.value)}
                  placeholder="Informe o protocolo oficial retornado pelo convênio"
                  className="font-mono text-xs"
                />
              </div>

              <label className="flex items-start gap-2 rounded-lg border border-cyan-200 bg-cyan-50/80 dark:bg-cyan-950/30 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmacaoEnvioExterno}
                  disabled={enviarLoteMutation.isPending}
                  onChange={(e) => setConfirmacaoEnvioExterno(e.target.checked)}
                />
                <span>
                  Confirmo que o arquivo XML #{loteAlvoEnvio.arquivoXmlFinalId} do Lote{" "}
                  <strong>#{loteAlvoEnvio.numeroLote}</strong> já foi efetivamente transmitido
                  manualmente no portal do convênio e que o protocolo informado é autêntico.
                </span>
              </label>

              <p className="text-[11px] text-muted-foreground">
                Envios automatizados por Robô RPA ou Webservice TISS acontecem exclusivamente pela
                fila RPA autorizada com ACK externo correlacionado.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              disabled={enviarLoteMutation.isPending}
              onClick={() => {
                modalEnvioEpochRef.current += 1;
                setModalEnvioLoteOpen(false);
                setLoteAlvoEnvio(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarEnvioLote}
              disabled={!envioModalFresco || enviarLoteMutation.isPending}
              className="gap-2 bg-cyan-600 hover:bg-cyan-700 text-white"
            >
              <Send className="h-4 w-4" />
              {enviarLoteMutation.isPending
                ? "Registrando Envio..."
                : `Confirmar Registro Manual (${loteAlvoEnvio?.totalGuias || 0} contas)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 3: AGRUPAR / DEFINIR Nº DO LOTE DE INTERNAÇÃO NA LIMPEZA */}
      <Dialog
        open={
          modalAgruparOpen &&
          !!agruparSnapshot &&
          agruparSnapshot.scopeKey === scopeKey &&
          agruparSnapshot.scopeEpoch === scopeEpochRef.current &&
          agruparSnapshot.userId === user?.id &&
          !painelBloqueado
        }
        onOpenChange={(next) => {
          if (!next && !agruparContasMutation.isPending) {
            modalAgruparEpochRef.current += 1;
            setModalAgruparOpen(false);
            setAgruparSnapshot(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderPlus className="h-5 w-5 text-emerald-700" />
              Agrupar Contas em Lote de Internação ({agruparSnapshot?.contaIds.length ?? 0} conta(s))
            </DialogTitle>
            <DialogDescription>
              Defina o número do lote gerado pelo sistema do hospital para agrupar essas{" "}
              <strong>{agruparSnapshot?.contaIds.length ?? 0} conta(s)</strong> de internação na Limpeza.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Número do Lote do Hospital</Label>
              <Input
                value={numeroLoteAgrupamento}
                disabled={agruparContasMutation.isPending}
                onChange={(e) => setNumeroLoteAgrupamento(e.target.value)}
                placeholder="Ex: 45890 (deixe em branco p/ desvincular do lote)"
                className="font-mono"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              disabled={agruparContasMutation.isPending}
              onClick={() => {
                modalAgruparEpochRef.current += 1;
                setModalAgruparOpen(false);
                setAgruparSnapshot(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarAgrupamento}
              disabled={agruparContasMutation.isPending || painelBloqueado || !agruparSnapshot}
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              {agruparContasMutation.isPending
                ? "Salvando..."
                : numeroLoteAgrupamento.trim()
                  ? `Salvar Lote #${numeroLoteAgrupamento.trim()}`
                  : "Desvincular de Lote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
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

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );

  const {
    data: resumoInternacao,
    isLoading: loadingLotes,
    refetch: refetchLotesInternacao,
  } = trpc.fabricaFaturamento.resumoLotesInternacaoLimpeza.useQuery({
    hospitalEstabelecimentoId:
      hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
    competenciaFaturamento:
      competenciaFiltro !== "todas" ? competenciaFiltro : undefined,
  });

  const lotes = resumoInternacao?.lotes || [];

  // Modal 1: Upload Único & Conciliação do XML Limpo de Lote de Internação
  const [modalUploadOpen, setModalUploadOpen] = useState(false);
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

  // Modal 2: Envio Único do Lote de Internação ao Convênio
  const [modalEnvioLoteOpen, setModalEnvioLoteOpen] = useState(false);
  const [loteAlvoEnvio, setLoteAlvoEnvio] = useState<{
    hospitalEstabelecimentoId: number;
    hospitalNome: string;
    convenioId: number;
    convenioNome: string;
    numeroLote: string;
    arquivoXmlFinalId: number | null;
    totalGuias: number;
    valorTotal: number;
    guiasDivergentes: number;
    contaIds: number[];
  } | null>(null);
  const [numeroLoteEnvioEditavel, setNumeroLoteEnvioEditavel] = useState<string>("");
  const [metodoEnvioLote, setMetodoEnvioLote] = useState<
    "rpa_portal" | "webservice_tiss" | "manual"
  >("rpa_portal");
  const [protocoloEnvioLote, setProtocoloEnvioLote] = useState<string>("");
  const [confirmarComDivergencia, setConfirmarComDivergencia] = useState<boolean>(false);
  const [justificativaDivergencia, setJustificativaDivergencia] = useState<string>("");

  // Modal 3: Agrupar / Definir Nº do Lote Manualmente na Limpeza
  const [modalAgruparOpen, setModalAgruparOpen] = useState(false);
  const [contaIdsParaAgrupar, setContaIdsParaAgrupar] = useState<number[]>([]);
  const [numeroLoteAgrupamento, setNumeroLoteAgrupamento] = useState<string>("");

  const recarregarTudoInternacao = () => {
    refetchLotesInternacao();
    onRecarregarEsteira();
  };

  const importarXmlLimpoMutation =
    trpc.fabricaFaturamento.importarXmlLimpoLoteInternacao.useMutation({
      onSuccess: (res) => {
        setResultadoConciliacao(res);
        setArquivoXmlLimpo(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        const idsFora = (res.guiasForaDoXml || []).map((g: any) => Number(g.id));
        setIdsRetiradasSelecionadas(idsFora);
        setRetiradasJaTratadas(idsFora.length === 0);
        if (
          idsFora.length > 0 ||
          (Array.isArray(res.guiasXmlForaDaFilaLimpeza) &&
            res.guiasXmlForaDaFilaLimpeza.length > 0)
        ) {
          toast.warning(res.mensagem);
        } else {
          toast.success(res.mensagem);
        }
        recarregarTudoInternacao();
      },
      onError: (err) => toast.error(err.message),
    });

  const tratarRetiradasMutation =
    trpc.fabricaFaturamento.tratarContasRetiradasLoteInternacao.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setRetiradasJaTratadas(true);
        setIdsRetiradasSelecionadas([]);
        recarregarTudoInternacao();
      },
      onError: (err) => toast.error(err.message),
    });

  const agruparContasMutation =
    trpc.fabricaFaturamento.agruparContasLoteInternacaoLimpeza.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setModalAgruparOpen(false);
        setContaIdsParaAgrupar([]);
        setNumeroLoteAgrupamento("");
        recarregarTudoInternacao();
      },
      onError: (err) => toast.error(err.message),
    });

  const enviarLoteMutation =
    trpc.fabricaFaturamento.enviarLoteInternacaoConvenio.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setModalEnvioLoteOpen(false);
        setLoteAlvoEnvio(null);
        if (filtroLoteAtivo) {
          onChangeFiltroLote(null);
        }
        recarregarTudoInternacao();
      },
      onError: (err) => toast.error(err.message),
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
    totalGuias: number;
    valorTotal: number;
    guiasDivergentes: number;
    contaIds: number[];
  }) => {
    if (!grupo.convenioId) {
      toast.error(
        "Estas contas ainda não possuem convênio vinculado. Importe o XML Limpo do Lote de Internação antes de enviar."
      );
      abrirModalUploadParaGrupo({
        hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
        convenioId: grupo.convenioId,
        numeroLote: grupo.numeroLote,
        contaIds: grupo.contaIds,
      });
      return;
    }

    const ehPlaceholder = /^LOTE-FAB-\d+$/i.test(String(grupo.numeroLote || ""));
    const loteInicial =
      grupo.numeroLote && !ehPlaceholder
        ? grupo.numeroLote
        : `LOTE-INT-${grupo.hospitalEstabelecimentoId}-${Date.now().toString().slice(-5)}`;

    setLoteAlvoEnvio({
      hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
      hospitalNome: grupo.hospitalNome,
      convenioId: grupo.convenioId,
      convenioNome: grupo.convenioNome,
      numeroLote: loteInicial,
      arquivoXmlFinalId: grupo.arquivoXmlFinalId,
      totalGuias: grupo.totalGuias,
      valorTotal: grupo.valorTotal,
      guiasDivergentes: grupo.guiasDivergentes,
      contaIds: grupo.contaIds,
    });
    setNumeroLoteEnvioEditavel(loteInicial);
    setMetodoEnvioLote("rpa_portal");
    setProtocoloEnvioLote("");
    setConfirmarComDivergencia(false);
    setJustificativaDivergencia("");
    setModalEnvioLoteOpen(true);
  };

  const abrirModalAgruparContas = (contaIds: number[], numeroLoteSugerido?: string | null) => {
    setContaIdsParaAgrupar(contaIds);
    const ehPlaceholder = /^LOTE-FAB-\d+$/i.test(String(numeroLoteSugerido || ""));
    setNumeroLoteAgrupamento(
      numeroLoteSugerido && !ehPlaceholder ? numeroLoteSugerido : ""
    );
    setModalAgruparOpen(true);
  };

  useEffect(() => {
    if (!acaoExternaLinha) return;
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
    } else if (tipo === "enviar_lote") {
      abrirModalEnvioParaGrupo(
        grupoCorrespondente || {
          hospitalEstabelecimentoId: Number(conta.hospitalEstabelecimentoId),
          hospitalNome: conta.hospitalNome || `Hospital #${conta.hospitalEstabelecimentoId}`,
          convenioId: convIdConta,
          convenioNome: conta.convenioNome || "Convênio",
          numeroLote: numLoteConta,
          arquivoXmlFinalId: conta.arquivoXmlFinalId
            ? Number(conta.arquivoXmlFinalId)
            : conta.arquivoXmlFaturamentoId
              ? Number(conta.arquivoXmlFaturamentoId)
              : null,
          totalGuias:
            contaIdsSelecionadas && contaIdsSelecionadas.length > 0
              ? contaIdsSelecionadas.length
              : 1,
          valorTotal:
            Number(conta.valorFaturadoFinal) || Number(conta.valorFaturadoInicial) || 0,
          guiasDivergentes: conta.statusAuditoriaRegras === "divergente" ? 1 : 0,
          contaIds:
            contaIdsSelecionadas && contaIdsSelecionadas.length > 0
              ? contaIdsSelecionadas
              : [Number(conta.id)],
        }
      );
    }
  }, [acaoExternaLinha, lotes]);

  const conveniosDoHospitalUpload = useMemo(() => {
    if (!upHospitalId) return convenios;
    return convenios.filter(
      (c) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(upHospitalId)
    );
  }, [convenios, upHospitalId]);

  const handleExecutarUploadXmlLimpo = async () => {
    if (!upHospitalId) {
      toast.error("Selecione o Hospital do lote de Internação.");
      return;
    }
    if (!arquivoXmlLimpo) {
      toast.error("Selecione o arquivo XML do lote de Internação gerado pelo sistema do hospital.");
      return;
    }

    const base64 = await fileToBase64(arquivoXmlLimpo);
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
  };

  const handleTratarRetiradas = (
    acao: "manter_limpeza_sem_lote" | "devolver_faturamento"
  ) => {
    if (idsRetiradasSelecionadas.length === 0) {
      toast.error("Selecione pelo menos uma conta retirada do arquivo.");
      return;
    }
    tratarRetiradasMutation.mutate({
      contaIds: idsRetiradasSelecionadas,
      acao,
      motivo: motivoRetiradas.trim() || null,
    });
  };

  const handleAvancarEnvioPosConciliacao = () => {
    if (!resultadoConciliacao) return;
    const hospObj = hospitais.find(
      (h) => Number(h.id) === Number(resultadoConciliacao.hospitalEstabelecimentoId)
    );
    setModalUploadOpen(false);
    abrirModalEnvioParaGrupo({
      hospitalEstabelecimentoId: Number(resultadoConciliacao.hospitalEstabelecimentoId),
      hospitalNome:
        hospObj?.nome || `Hospital #${resultadoConciliacao.hospitalEstabelecimentoId}`,
      convenioId: Number(resultadoConciliacao.convenioId),
      convenioNome: resultadoConciliacao.convenioNome || "Convênio",
      numeroLote: resultadoConciliacao.numeroLote,
      arquivoXmlFinalId: Number(resultadoConciliacao.arquivoId),
      totalGuias: Number(resultadoConciliacao.qtdConciliadasLimpeza),
      valorTotal: Number(resultadoConciliacao.valorTotalLote),
      guiasDivergentes: Number(resultadoConciliacao.guiasDivergentes) || 0,
      contaIds: resultadoConciliacao.contaIdsDoLoteLimpo || [],
    });
  };

  const handleConfirmarEnvioLote = () => {
    if (!loteAlvoEnvio) return;
    const numLoteFinal = numeroLoteEnvioEditavel.trim() || loteAlvoEnvio.numeroLote;
    if (!numLoteFinal) {
      toast.error("Informe o Número do Lote de Internação para registrar o envio.");
      return;
    }
    if (loteAlvoEnvio.guiasDivergentes > 0 && !confirmarComDivergencia) {
      toast.error(
        "Confirme o envio com justificativa técnica ou revise as contas divergentes antes de enviar."
      );
      return;
    }
    if (
      loteAlvoEnvio.guiasDivergentes > 0 &&
      confirmarComDivergencia &&
      justificativaDivergencia.trim().length < 3
    ) {
      toast.error("Informe a justificativa técnica/contratual para as divergências do lote.");
      return;
    }

    enviarLoteMutation.mutate({
      hospitalEstabelecimentoId: loteAlvoEnvio.hospitalEstabelecimentoId,
      convenioId: loteAlvoEnvio.convenioId,
      numeroLote: numLoteFinal,
      arquivoXmlFinalId: loteAlvoEnvio.arquivoXmlFinalId,
      contaIds: loteAlvoEnvio.contaIds,
      metodoEnvioConvenio: metodoEnvioLote,
      protocoloEnvio: protocoloEnvioLote.trim() || null,
      permitirComDivergenciaRegra: confirmarComDivergencia,
      justificativaDivergencia: justificativaDivergencia.trim() || null,
    });
  };

  return (
    <>
      {/* PAINEL DE LOTES DE INTERNAÇÃO NO SETOR 5 (LIMPEZA / ENVIO) */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/45 dark:bg-emerald-950/20 p-4 space-y-3 mt-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="text-sm font-bold text-emerald-950 dark:text-emerald-100">
                Lotes de Internação para Limpeza & Envio Único (Múltiplas Contas por Lote)
              </span>
              {lotes.length > 0 && (
                <Badge className="bg-emerald-700 text-white text-[11px]">
                  {resumoInternacao?.totalLotes || 0} grupo(s)/lote(s) •{" "}
                  {resumoInternacao?.totalContasInternacaoLimpeza || 0} conta(s) •{" "}
                  {formatCurrency(resumoInternacao?.valorTotalInternacaoLimpeza || 0)}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Para convênios como <strong>IPASGO</strong> (e demais convênios que aceitam várias
              contas de internação por lote, em quantidade livre), suba{" "}
              <strong>1 único XML do lote de internação</strong> ou agrupe as contas na Limpeza para
              fazer o <strong>envio único</strong> com um só protocolo.{" "}
              <em>
                Apenas contas que já estão na fila do Setor 5 (Limpeza) são vinculadas (guias fora
                da fila geram alerta).
              </em>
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
            <Button
              type="button"
              size="sm"
              onClick={() => abrirModalUploadParaGrupo()}
              className="h-8 gap-1.5 text-xs bg-emerald-700 hover:bg-emerald-800 text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar XML Limpo de Lote (Internação)
            </Button>
          </div>
        </div>

        {loadingLotes ? (
          <div className="text-xs text-muted-foreground py-2 flex items-center gap-1.5">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            Agrupando contas de Internação em Limpeza...
          </div>
        ) : lotes.length === 0 ? (
          <div className="text-xs text-muted-foreground py-1">
            Nenhuma conta de Internação aguardando no Setor 5 com os filtros atuais.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {lotes.map((lote) => {
              const isFiltrado = filtroLoteAtivo?.chaveGrupo === lote.chaveGrupo;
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
                          conta(s) • {lote.totalItens} itens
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
                          Agrupado em Lote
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
                        onClick={() =>
                          abrirModalAgruparContas(lote.contaIds, lote.numeroLote)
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
                        onClick={() => abrirModalUploadParaGrupo(lote)}
                        className="h-7 px-2.5 text-[11px] gap-1 border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                      >
                        <Upload className="h-3 w-3" />
                        XML Limpo
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        onClick={() => abrirModalEnvioParaGrupo(lote)}
                        className="h-7 px-2.5 text-[11px] gap-1 ml-auto bg-cyan-600 hover:bg-cyan-700 text-white"
                      >
                        <Send className="h-3 w-3" />
                        Enviar Lote ({lote.totalGuias})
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
      <Dialog open={modalUploadOpen} onOpenChange={setModalUploadOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-emerald-700" />
              {resultadoConciliacao
                ? `Conciliação Concluída — Lote Internação #${resultadoConciliacao.numeroLote}`
                : "Importar XML Limpo de Lote de Internação (Múltiplas Contas no Mesmo Lote)"}
            </DialogTitle>
            <DialogDescription>
              {resultadoConciliacao
                ? "Confira o resultado da conciliação das contas na Limpeza e eventuais alertas de guias fora da fila antes de enviar o lote ao convênio."
                : "Suba 1 única vez o arquivo XML do lote de internação exportado pelo hospital (quantidade livre de contas). O sistema vincula apenas as contas que já estejam na fila do Setor 5 (Limpeza) e alerta caso alguma guia do XML esteja fora da fila."}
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
                  (<strong>{upContaIdsEsperadas.length} conta(s)</strong> aguardando na Limpeza). Se
                  alguma dessas contas tiver saído do arquivo XML final, ou se o XML trouxer alguma
                  guia que não está na Limpeza, o sistema alertará no próximo passo.
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Hospital (Estabelecimento) *</Label>
                  <Select value={upHospitalId} onValueChange={setUpHospitalId}>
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
                  <Select value={upConvenioId} onValueChange={setUpConvenioId}>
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
                  onClick={() => fileInputRef.current?.click()}
                >
                  Escolher XML do Lote de Internação
                </Button>
              </div>

              {contaReferenciaIndividual && onAbrirUploadIndividualFallback && (
                <div className="pt-1 border-t flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Abriu a partir da Conta #{contaReferenciaIndividual.numeroContaHospital || contaReferenciaIndividual.numeroGuia}. Deseja anexar
                    XML apenas nessa conta isolada (+ Honorários)?
                  </span>
                  <button
                    type="button"
                    className="text-primary underline font-medium"
                    onClick={() => {
                      const alvo = contaReferenciaIndividual;
                      setModalUploadOpen(false);
                      onAbrirUploadIndividualFallback(alvo);
                    }}
                  >
                    Usar upload individual (1 conta)
                  </button>
                </div>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={() => setModalUploadOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  onClick={handleExecutarUploadXmlLimpo}
                  disabled={!arquivoXmlLimpo || importarXmlLimpoMutation.isPending}
                  className="gap-2 bg-emerald-700 hover:bg-emerald-800 text-white"
                >
                  {importarXmlLimpoMutation.isPending ? (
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
            /* PASSO 2: RESUMO DA CONCILIAÇÃO + ALERTA DE GUIAS FORA DA FILA + TRATAMENTO DE RETIRADAS */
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

              {/* ALERTA 1: GUIAS PRESENTES NO XML QUE NÃO ESTAVAM NA FILA DO SETOR 5 (LIMPEZA) */}
              {Array.isArray(resultadoConciliacao.guiasXmlForaDaFilaLimpeza) &&
                resultadoConciliacao.guiasXmlForaDaFilaLimpeza.length > 0 && (
                  <div className="rounded-xl border border-red-300 bg-red-50/90 dark:bg-red-950/30 p-4 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-xs">
                        <div className="font-bold text-sm text-red-950 dark:text-red-100">
                          Alerta: {resultadoConciliacao.guiasXmlForaDaFilaLimpeza.length} guia(s) do
                          XML NÃO estavam na fila do Setor 5 (Limpeza) e não foram vinculadas
                        </div>
                        <p className="text-red-900/90 dark:text-red-200/90">
                          Conforme a regra da esteira de Internação, apenas contas que já chegaram na
                          fila de Limpeza são vinculadas ao lote de envio. Confira abaixo onde estão
                          as guias fora da fila:
                        </p>
                      </div>
                    </div>

                    <div className="max-h-44 overflow-y-auto rounded-lg border border-red-200 bg-white dark:bg-slate-900 divide-y">
                      {resultadoConciliacao.guiasXmlForaDaFilaLimpeza.map(
                        (g: any, idx: number) => (
                          <div
                            key={`${g.numeroGuia}-${idx}`}
                            className="px-3 py-2 text-xs space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-mono font-semibold text-red-700 dark:text-red-400">
                                  Guia #{g.numeroGuia}
                                </span>
                                <span className="font-medium truncate">{g.nomePaciente}</span>
                                <Badge
                                  variant="outline"
                                  className="text-[10px] border-red-300 text-red-800 bg-red-50"
                                >
                                  {g.setorRotulo}
                                </Badge>
                              </div>
                              <span className="font-semibold shrink-0">
                                {formatCurrency(g.valorTotal)}
                              </span>
                            </div>
                            <div className="text-[11px] text-muted-foreground">{g.motivo}</div>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )}

              {/* ALERTA 2: CONTAS QUE ESTAVAM NO LOTE NA LIMPEZA MAS NÃO VIERAM NESTE XML */}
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
                          Essas contas <strong>não serão enviadas</strong> neste lote. Escolha
                          abaixo se deseja mantê-las na fila de Limpeza (aguardando um próximo lote)
                          ou devolvê-las ao Faturamento para correção:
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
                <Button variant="outline" onClick={() => setModalUploadOpen(false)}>
                  Concluir e Fechar
                </Button>
                <Button
                  onClick={handleAvancarEnvioPosConciliacao}
                  className="gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white"
                >
                  <Send className="h-4 w-4" />
                  Enviar Lote #{resultadoConciliacao.numeroLote} ao Convênio Agora (
                  {resultadoConciliacao.qtdConciliadasLimpeza} contas)
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 2: ENVIO FINAL UNIFICADO DO LOTE DE INTERNAÇÃO AO CONVÊNIO */}
      <Dialog open={modalEnvioLoteOpen} onOpenChange={setModalEnvioLoteOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-cyan-600" />
              Enviar Lote de Internação ao Convênio ({loteAlvoEnvio?.convenioNome})
            </DialogTitle>
            <DialogDescription>
              <strong>{loteAlvoEnvio?.hospitalNome}</strong> •{" "}
              <strong>{loteAlvoEnvio?.convenioNome}</strong>
              <br />
              Todas as <strong>{loteAlvoEnvio?.totalGuias} conta(s)</strong> deste lote (
              <strong>{formatCurrency(loteAlvoEnvio?.valorTotal)}</strong>) avançarão juntas para{" "}
              <strong>Enviado / Recursos</strong> com o mesmo número de lote e protocolo.
            </DialogDescription>
          </DialogHeader>

          {loteAlvoEnvio && (
            <div className="space-y-4 py-2">
              {loteAlvoEnvio.guiasDivergentes > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-3 space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    Este lote possui {loteAlvoEnvio.guiasDivergentes} conta(s) com divergência nas
                    regras contratuais.
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={confirmarComDivergencia}
                      onChange={(e) => setConfirmarComDivergencia(e.target.checked)}
                    />
                    Autorizar e justificar o envio deste lote mesmo com divergência apontada
                  </label>
                  {confirmarComDivergencia && (
                    <div className="space-y-1">
                      <Label className="text-xs">Justificativa Técnica / Contratual *</Label>
                      <Textarea
                        rows={2}
                        value={justificativaDivergencia}
                        onChange={(e) => setJustificativaDivergencia(e.target.value)}
                        placeholder="Informe o motivo técnico/contratual para liberar o lote..."
                        className="text-xs bg-white dark:bg-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Nº do Lote de Internação *</Label>
                  <Input
                    value={numeroLoteEnvioEditavel}
                    onChange={(e) => setNumeroLoteEnvioEditavel(e.target.value)}
                    placeholder="Ex: 45890"
                    className="font-mono text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Mecanismo de Envio</Label>
                  <Select
                    value={metodoEnvioLote}
                    onValueChange={(v: any) => setMetodoEnvioLote(v)}
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="rpa_portal">
                        Robô RPA Safatle — Portal do Convênio
                      </SelectItem>
                      <SelectItem value="webservice_tiss">
                        Webservice TISS (SOAP/ANS)
                      </SelectItem>
                      <SelectItem value="manual">
                        Protocolo Manual (Já enviado no portal)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>
                  Número de Protocolo Único do Lote{" "}
                  {metodoEnvioLote !== "manual" && "(Gerado automaticamente se em branco)"}
                </Label>
                <Input
                  value={protocoloEnvioLote}
                  onChange={(e) => setProtocoloEnvioLote(e.target.value)}
                  placeholder="Ex: PROT-IPASGO-2026-994812"
                />
              </div>

              <div className="rounded-lg bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 p-3 text-xs text-cyan-800 dark:text-cyan-300">
                Todas as <strong>{loteAlvoEnvio.totalGuias} conta(s)</strong> de Internação ficarão
                registradas sob o Lote <strong>#{numeroLoteEnvioEditavel || loteAlvoEnvio.numeroLote}</strong>{" "}
                no hospital <strong>{loteAlvoEnvio.hospitalNome}</strong>, mantendo cada paciente
                individualizado para conciliação de demonstrativos e Recurso de Glosa.
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalEnvioLoteOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarEnvioLote}
              disabled={enviarLoteMutation.isPending}
              className="gap-2 bg-cyan-600 hover:bg-cyan-700 text-white"
            >
              <Send className="h-4 w-4" />
              {enviarLoteMutation.isPending
                ? "Enviando Lote..."
                : `Confirmar Envio do Lote (${loteAlvoEnvio?.totalGuias || 0} contas)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL 3: AGRUPAR / DEFINIR Nº DO LOTE DE INTERNAÇÃO NA LIMPEZA */}
      <Dialog open={modalAgruparOpen} onOpenChange={setModalAgruparOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderPlus className="h-5 w-5 text-emerald-700" />
              Agrupar Contas em Lote de Internação ({contaIdsParaAgrupar.length} conta(s))
            </DialogTitle>
            <DialogDescription>
              Defina o número do lote gerado pelo sistema do hospital para agrupar essas{" "}
              <strong>{contaIdsParaAgrupar.length} conta(s)</strong> de internação na Limpeza (sem
              limite fixo de quantidade).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Número do Lote do Hospital</Label>
              <Input
                value={numeroLoteAgrupamento}
                onChange={(e) => setNumeroLoteAgrupamento(e.target.value)}
                placeholder="Ex: 45890 (deixe em branco p/ desvincular do lote)"
                className="font-mono"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setModalAgruparOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                agruparContasMutation.mutate({
                  contaIds: contaIdsParaAgrupar,
                  numeroLote: numeroLoteAgrupamento.trim() || null,
                })
              }
              disabled={agruparContasMutation.isPending}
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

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
  Layers,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
  X,
} from "lucide-react";

export interface FiltroLoteSadtLimpezaAtivo {
  chaveGrupo: string;
  hospitalEstabelecimentoId: number;
  convenioId: number | null;
  convenioNome: string;
  numeroLote: string | null;
  arquivoXmlFinalId: number | null;
  possuiLoteDefinido: boolean;
  totalGuias: number;
}

export interface AcaoLinhaSadtLimpeza {
  nonce: number;
  tipo: "upload_xml_limpo" | "enviar_lote";
  conta: any;
}

interface PainelLotesSadtLimpezaProps {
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
  filtroLoteAtivo: FiltroLoteSadtLimpezaAtivo | null;
  onChangeFiltroLote: (filtro: FiltroLoteSadtLimpezaAtivo | null) => void;
  onRecarregarEsteira: () => void;
  acaoExternaLinha: AcaoLinhaSadtLimpeza | null;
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

export default function PainelLotesSadtLimpeza({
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
}: PainelLotesSadtLimpezaProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );

  // Query de lotes SADT parados na Limpeza
  const {
    data: resumoSadt,
    isLoading: loadingLotes,
    refetch: refetchLotesSadt,
  } = trpc.fabricaFaturamento.resumoLotesSadtLimpeza.useQuery({
    hospitalEstabelecimentoId:
      hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
    competenciaFaturamento:
      competenciaFiltro !== "todas" ? competenciaFiltro : undefined,
  });

  const lotes = resumoSadt?.lotes || [];

  // Estado Modal 1: Upload Único & Conciliação do Lote SADT Limpo
  const [modalUploadOpen, setModalUploadOpen] = useState(false);
  const [contaReferenciaIndividual, setContaReferenciaIndividual] = useState<any | null>(null);
  const [upHospitalId, setUpHospitalId] = useState<string>("");
  const [upConvenioId, setUpConvenioId] = useState<string>("auto");
  const [upNumeroLoteManual, setUpNumeroLoteManual] = useState<string>("");
  const [upNumeroLoteOrigem, setUpNumeroLoteOrigem] = useState<string | null>(null);
  const [upArquivoXmlOrigemId, setUpArquivoXmlOrigemId] = useState<number | null>(null);
  const [upContaIdsEsperadas, setUpContaIdsEsperadas] = useState<number[]>([]);
  const [upExigirSenhaSadt, setUpExigirSenhaSadt] = useState<boolean>(false);
  const [arquivoXmlLimpo, setArquivoXmlLimpo] = useState<File | null>(null);
  const [resultadoConciliacao, setResultadoConciliacao] = useState<any | null>(null);
  const [idsRetiradasSelecionadas, setIdsRetiradasSelecionadas] = useState<number[]>([]);
  const [motivoRetiradas, setMotivoRetiradas] = useState<string>("");
  const [retiradasJaTratadas, setRetiradasJaTratadas] = useState<boolean>(false);

  // Estado Modal 2: Envio Único do Lote SADT ao Convênio
  const [modalEnvioLoteOpen, setModalEnvioLoteOpen] = useState(false);
  const [loteAlvoEnvio, setLoteAlvoEnvio] = useState<{
    hospitalEstabelecimentoId: number;
    hospitalNome: string;
    convenioId: number;
    convenioNome: string;
    numeroLote: string;
    arquivoXmlFinalId: number;
    totalGuias: number;
    valorTotal: number;
    guiasDivergentes: number;
    contaIds?: number[];
  } | null>(null);
  const [metodoEnvioLote, setMetodoEnvioLote] = useState<
    "rpa_portal" | "webservice_tiss" | "manual"
  >("rpa_portal");
  const [protocoloEnvioLote, setProtocoloEnvioLote] = useState<string>("");
  const [confirmarComDivergencia, setConfirmarComDivergencia] = useState<boolean>(false);
  const [justificativaDivergencia, setJustificativaDivergencia] = useState<string>("");

  const recarregarTudoSadt = () => {
    refetchLotesSadt();
    onRecarregarEsteira();
  };

  const importarXmlLimpoMutation =
    trpc.fabricaFaturamento.importarXmlLimpoLoteSadt.useMutation({
      onSuccess: (res) => {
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
        recarregarTudoSadt();
      },
      onError: (err) => toast.error(err.message),
    });

  const tratarRetiradasMutation =
    trpc.fabricaFaturamento.tratarGuiasRetiradasLoteSadt.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setRetiradasJaTratadas(true);
        setIdsRetiradasSelecionadas([]);
        recarregarTudoSadt();
      },
      onError: (err) => toast.error(err.message),
    });

  const enviarLoteMutation =
    trpc.fabricaFaturamento.enviarLoteSadtConvenio.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setModalEnvioLoteOpen(false);
        setLoteAlvoEnvio(null);
        if (filtroLoteAtivo) {
          onChangeFiltroLote(null);
        }
        recarregarTudoSadt();
      },
      onError: (err) => toast.error(err.message),
    });

  const abrirModalUploadParaGrupo = (
    grupo?: {
      hospitalEstabelecimentoId: number;
      convenioId: number | null;
      numeroLote: string | null;
      arquivoXmlFinalId: number | null;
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
      setUpNumeroLoteManual(grupo.numeroLote || "");
      setUpNumeroLoteOrigem(grupo.numeroLote || null);
      setUpArquivoXmlOrigemId(grupo.arquivoXmlFinalId || null);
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
      setUpArquivoXmlOrigemId(null);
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
    contaIds?: number[];
  }) => {
    if (!grupo.arquivoXmlFinalId || !grupo.numeroLote || !grupo.convenioId) {
      toast.info(
        "Importe primeiro o arquivo XML Limpo do Lote SADT para vincular todas as guias ao mesmo arquivo antes de enviar ao convênio."
      );
      abrirModalUploadParaGrupo({
        hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
        convenioId: grupo.convenioId,
        numeroLote: grupo.numeroLote,
        arquivoXmlFinalId: grupo.arquivoXmlFinalId,
        contaIds: grupo.contaIds || [],
      });
      return;
    }

    setLoteAlvoEnvio({
      hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
      hospitalNome: grupo.hospitalNome,
      convenioId: grupo.convenioId,
      convenioNome: grupo.convenioNome,
      numeroLote: grupo.numeroLote,
      arquivoXmlFinalId: grupo.arquivoXmlFinalId,
      totalGuias: grupo.totalGuias,
      valorTotal: grupo.valorTotal,
      guiasDivergentes: grupo.guiasDivergentes,
      contaIds: grupo.contaIds,
    });
    setMetodoEnvioLote("rpa_portal");
    setProtocoloEnvioLote("");
    setConfirmarComDivergencia(false);
    setJustificativaDivergencia("");
    setModalEnvioLoteOpen(true);
  };

  // Intercepta cliques vindos dos botões das linhas individuais SADT na tabela do Setor 5
  useEffect(() => {
    if (!acaoExternaLinha) return;
    const { tipo, conta } = acaoExternaLinha;
    onLimparAcaoExternaLinha();

    const numLoteConta = conta.numeroLote ? String(conta.numeroLote).trim() : null;
    const arqIdConta = conta.arquivoXmlFinalId ? Number(conta.arquivoXmlFinalId) : null;
    const convIdConta = conta.convenioId ? Number(conta.convenioId) : null;

    const grupoCorrespondente = lotes.find(
      (g) =>
        g.hospitalEstabelecimentoId === Number(conta.hospitalEstabelecimentoId) &&
        (g.convenioId ?? null) === convIdConta &&
        (g.numeroLote ?? null) === (numLoteConta || null) &&
        (g.arquivoXmlFinalId ?? null) === arqIdConta
    );

    if (tipo === "upload_xml_limpo") {
      abrirModalUploadParaGrupo(
        grupoCorrespondente || {
          hospitalEstabelecimentoId: Number(conta.hospitalEstabelecimentoId),
          convenioId: convIdConta,
          numeroLote: numLoteConta,
          arquivoXmlFinalId: arqIdConta,
          contaIds: [Number(conta.id)],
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
          arquivoXmlFinalId: arqIdConta,
          totalGuias: 1,
          valorTotal:
            Number(conta.valorFaturadoFinal) || Number(conta.valorFaturadoInicial) || 0,
          guiasDivergentes: conta.statusAuditoriaRegras === "divergente" ? 1 : 0,
          contaIds: [Number(conta.id)],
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
      toast.error("Selecione o Hospital do lote SADT.");
      return;
    }
    if (!arquivoXmlLimpo) {
      toast.error("Selecione o arquivo XML limpo gerado pelo ERP do hospital.");
      return;
    }
    if (upNumeroLoteManual.trim().length > 20) {
      toast.error("O Nº do Lote deve ter no máximo 20 caracteres.");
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
      arquivoXmlFinalIdOrigem: upArquivoXmlOrigemId,
      contaIdsEsperadasLimpeza:
        upContaIdsEsperadas.length > 0 ? upContaIdsEsperadas : undefined,
      exigirSenhaSadt: upExigirSenhaSadt,
    });
  };

  const handleTratarRetiradas = (acao: "manter_limpeza_sem_lote" | "devolver_faturamento") => {
    if (idsRetiradasSelecionadas.length === 0) {
      toast.error("Selecione pelo menos uma guia retirada do arquivo.");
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
      totalGuias: Number(resultadoConciliacao.totalGuiasXml),
      valorTotal: Number(resultadoConciliacao.valorTotalLote),
      guiasDivergentes: Number(resultadoConciliacao.guiasDivergentes) || 0,
      contaIds: resultadoConciliacao.contaIdsDoLoteLimpo,
    });
  };

  const handleConfirmarEnvioLote = () => {
    if (!loteAlvoEnvio) return;
    if (loteAlvoEnvio.guiasDivergentes > 0 && !confirmarComDivergencia) {
      toast.error(
        "Confirme o envio com justificativa técnica ou revise as guias divergentes antes de enviar."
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
      numeroLote: loteAlvoEnvio.numeroLote,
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
      {/* PAINEL DE CARDS DE LOTES SADT NO TOPO DO SETOR 5 */}
      <div className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/45 dark:bg-indigo-950/20 p-4 space-y-3 mt-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="text-sm font-bold text-indigo-950 dark:text-indigo-100">
                Lotes Ambulatoriais / SADT para Limpeza & Envio Único
              </span>
              {lotes.length > 0 && (
                <Badge className="bg-indigo-600 text-white text-[11px]">
                  {resumoSadt?.totalLotes || 0} lote(s) •{" "}
                  {resumoSadt?.totalGuiasSadtLimpeza || 0} guias •{" "}
                  {formatCurrency(resumoSadt?.valorTotalSadtLimpeza || 0)}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              O ERP hospitalar gera <strong>1 único XML SADT contendo todas as guias</strong>.
              Suba o arquivo XML limpo apenas 1 vez por lote para conciliar todas as guias e faça o{" "}
              <strong>envio único</strong> com um só protocolo.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {filtroLoteAtivo && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChangeFiltroLote(null)}
                className="h-8 gap-1 text-xs border-indigo-300 bg-white dark:bg-slate-900"
              >
                <X className="h-3.5 w-3.5" />
                Limpar Filtro de Lote
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => abrirModalUploadParaGrupo()}
              className="h-8 gap-1.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar XML Limpo de Lote SADT
            </Button>
          </div>
        </div>

        {loadingLotes ? (
          <div className="text-xs text-muted-foreground py-2 flex items-center gap-1.5">
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            Agrupando lotes SADT em Limpeza...
          </div>
        ) : lotes.length === 0 ? (
          <div className="text-xs text-muted-foreground py-1">
            Nenhuma guia Ambulatório / SADT aguardando no Setor 5 com os filtros atuais (você
            ainda pode clicar em <strong>Importar XML Limpo de Lote SADT</strong> acima para puxar
            e conciliar um lote direto na Limpeza).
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
                      ? "border-2 border-indigo-600 bg-white dark:bg-slate-900"
                      : "border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/80"
                  }`}
                >
                  <CardContent className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-xs flex items-center gap-1 text-foreground truncate">
                          <Building2 className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                          <span className="truncate">{lote.hospitalNome}</span>
                        </div>
                        <div className="text-xs font-medium text-muted-foreground truncate">
                          {lote.convenioNome}
                        </div>
                      </div>

                      {lote.possuiLoteDefinido ? (
                        <Badge
                          variant="secondary"
                          className="font-mono text-[11px] bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200 shrink-0"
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
                          guia(s) • {lote.totalItens} itens
                        </span>
                      </div>
                      <div className="text-sm font-bold text-indigo-700 dark:text-indigo-300">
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
                      ) : lote.possuiXmlDisponivelEnvio ? (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-sky-50 text-sky-800 border-sky-200"
                        >
                          XML Inicial Vinculado
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-amber-50 text-amber-800 border-amber-300"
                        >
                          Aguardando XML do Lote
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
                      {lote.guiasPendentesRegras > 0 && (
                        <Badge variant="outline" className="text-[10px] text-muted-foreground">
                          {lote.guiasPendentesRegras} s/ validação SADT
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
                        title="Filtrar a tabela abaixo para exibir somente as guias deste lote SADT"
                      >
                        <Filter className="h-3 w-3" />
                        {isFiltrado ? "Filtrado" : `Ver (${lote.totalGuias})`}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => abrirModalUploadParaGrupo(lote)}
                        className="h-7 px-2.5 text-[11px] gap-1 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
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

      {/* MODAL 1: UPLOAD ÚNICO & CONCILIAÇÃO DO ARQUIVO XML LIMPO SADT */}
      <Dialog open={modalUploadOpen} onOpenChange={setModalUploadOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-indigo-600" />
              {resultadoConciliacao
                ? `Conciliação Concluída — Lote SADT #${resultadoConciliacao.numeroLote}`
                : "Importar XML Limpo de Lote SADT (Upload Único p/ Todas as Guias)"}
            </DialogTitle>
            <DialogDescription>
              {resultadoConciliacao
                ? "Confira abaixo o resultado da conciliação de todas as guias do arquivo XML único antes de concluir ou enviar ao convênio."
                : "Envie 1 única vez o arquivo XML SADT pós-limpeza. O sistema concilia todas as guias do lote de uma só vez, valida regras e identifica eventuais guias retiradas."}
            </DialogDescription>
          </DialogHeader>

          {!resultadoConciliacao ? (
            <div className="space-y-4 py-2">
              {upNumeroLoteOrigem && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 dark:bg-indigo-950/30 p-3 text-xs text-indigo-950 dark:text-indigo-200">
                  Conciliando sobre o lote atual <strong>#{upNumeroLoteOrigem}</strong> (
                  <strong>{upContaIdsEsperadas.length} guia(s)</strong> aguardando na Limpeza). Se
                  alguma dessas guias tiver saído do arquivo XML final, o sistema avisará no próximo
                  passo.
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
                    maxLength={20}
                    placeholder="Extraído do XML..."
                    className="h-9 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="border-2 border-dashed border-indigo-300 dark:border-indigo-800 rounded-xl p-5 text-center space-y-2.5 bg-indigo-50/30 dark:bg-indigo-950/20">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xml,text/xml,application/xml"
                  className="hidden"
                  onChange={(e) => setArquivoXmlLimpo(e.target.files?.[0] || null)}
                />
                <FileText className="h-9 w-9 text-indigo-600 mx-auto" />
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
                    Selecione o arquivo XML final do Lote SADT exportado pelo sistema do hospital
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Escolher XML do Lote SADT
                </Button>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={upExigirSenhaSadt}
                  onChange={(e) => setUpExigirSenhaSadt(e.target.checked)}
                />
                Exigir preenchimento de Senha de Autorização em todas as guias SADT deste lote
              </label>

              {contaReferenciaIndividual && onAbrirUploadIndividualFallback && (
                <div className="pt-1 border-t flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Abriu a partir da Guia #{contaReferenciaIndividual.numeroGuia}. Deseja anexar
                    XML apenas nessa guia isolada?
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
                    Usar upload individual (1 guia)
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
                  className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {importarXmlLimpoMutation.isPending ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Conciliando Guias do XML...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      Importar e Conciliar Todas as Guias
                    </>
                  )}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            /* PASSO 2: RESUMO DA CONCILIAÇÃO + TRATAMENTO DE GUIAS RETIRADAS */
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="font-bold text-sm text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Arquivo Único Vinculado • Lote #{resultadoConciliacao.numeroLote} (
                    {resultadoConciliacao.convenioNome})
                  </div>
                  <div className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                    {resultadoConciliacao.totalGuiasXml} guia(s) •{" "}
                    {formatCurrency(resultadoConciliacao.valorTotalLote)}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  <Badge variant="outline" className="bg-white dark:bg-slate-900">
                    Conciliadas na Limpeza: {resultadoConciliacao.qtdConciliadasLimpeza}
                  </Badge>
                  {resultadoConciliacao.qtdPuxadasSetorAnterior > 0 && (
                    <Badge
                      variant="outline"
                      className="bg-blue-50 text-blue-800 border-blue-200"
                    >
                      Puxadas de setores anteriores: {resultadoConciliacao.qtdPuxadasSetorAnterior}
                    </Badge>
                  )}
                  {resultadoConciliacao.qtdNovasCriadas > 0 && (
                    <Badge
                      variant="outline"
                      className="bg-indigo-50 text-indigo-800 border-indigo-200"
                    >
                      Guias novas espelhadas do XML: {resultadoConciliacao.qtdNovasCriadas}
                    </Badge>
                  )}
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

              {/* ALERTA E DECISÃO PARA GUIAS QUE SAÍRAM DO ARQUIVO NA LIMPEZA */}
              {Array.isArray(resultadoConciliacao.guiasForaDoXml) &&
                resultadoConciliacao.guiasForaDoXml.length > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/85 dark:bg-amber-950/30 p-4 space-y-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 text-xs">
                        <div className="font-bold text-sm text-amber-950 dark:text-amber-100">
                          {resultadoConciliacao.guiasForaDoXml.length} guia(s) que estavam no lote
                          na Limpeza NÃO vieram neste XML final
                        </div>
                        <p className="text-amber-900/90 dark:text-amber-200/90">
                          Essas guias <strong>não serão enviadas</strong> neste lote. Escolha abaixo
                          se deseja mantê-las na fila de Limpeza (aguardando um próximo arquivo
                          SADT) ou devolvê-las ao Faturamento para correção:
                        </p>
                      </div>
                    </div>

                    {retiradasJaTratadas ? (
                      <div className="rounded-lg bg-emerald-100/80 border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        Guias fora do XML já foram tratadas com sucesso!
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
                                    Guia #{g.numeroGuia}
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
                            placeholder="Ex: Guia sem assinatura/autorização, ficará para a próxima remessa..."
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
                  {resultadoConciliacao.totalGuiasXml} guias)
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 2: ENVIO FINAL UNIFICADO DO LOTE SADT AO CONVÊNIO */}
      <Dialog open={modalEnvioLoteOpen} onOpenChange={setModalEnvioLoteOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-cyan-600" />
              Enviar Lote SADT Único ao Convênio (#{loteAlvoEnvio?.numeroLote})
            </DialogTitle>
            <DialogDescription>
              <strong>{loteAlvoEnvio?.hospitalNome}</strong> •{" "}
              <strong>{loteAlvoEnvio?.convenioNome}</strong>
              <br />
              Todas as <strong>{loteAlvoEnvio?.totalGuias} guia(s)</strong> deste arquivo (
              <strong>{formatCurrency(loteAlvoEnvio?.valorTotal)}</strong>) avançarão juntas para{" "}
              <strong>Enviado / Recursos</strong> com o mesmo protocolo.
            </DialogDescription>
          </DialogHeader>

          {loteAlvoEnvio && (
            <div className="space-y-4 py-2">
              {loteAlvoEnvio.guiasDivergentes > 0 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-3 space-y-2.5 text-xs">
                  <div className="font-semibold text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    Este lote possui {loteAlvoEnvio.guiasDivergentes} guia(s) com divergência nas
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

              <div className="space-y-2">
                <Label>Mecanismo de Envio do Arquivo SADT</Label>
                <Select
                  value={metodoEnvioLote}
                  onValueChange={(v: any) => setMetodoEnvioLote(v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="rpa_portal">
                      Robô RPA Safatle — Envio no Portal do Convênio
                    </SelectItem>
                    <SelectItem value="webservice_tiss">
                      Webservice TISS (Transmissão Direta SOAP/ANS)
                    </SelectItem>
                    <SelectItem value="manual">
                      Protocolo Manual (Arquivo do lote já enviado no portal)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>
                  Número de Protocolo Único do Lote{" "}
                  {metodoEnvioLote !== "manual" && "(Gerado automaticamente se em branco)"}
                </Label>
                <Input
                  value={protocoloEnvioLote}
                  onChange={(e) => setProtocoloEnvioLote(e.target.value)}
                  placeholder="Ex: PROT-2026-994812"
                />
              </div>

              <div className="rounded-lg bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 p-3 text-xs text-cyan-800 dark:text-cyan-300">
                O arquivo XML único do Lote <strong>#{loteAlvoEnvio.numeroLote}</strong> permanece
                vinculado às <strong>{loteAlvoEnvio.totalGuias} guia(s)</strong> no hospital{" "}
                <strong>{loteAlvoEnvio.hospitalNome}</strong> para futura conciliação de retorno e
                Recurso de Glosa individual por guia.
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
                : `Confirmar Envio do Lote (${loteAlvoEnvio?.totalGuias || 0} guias)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

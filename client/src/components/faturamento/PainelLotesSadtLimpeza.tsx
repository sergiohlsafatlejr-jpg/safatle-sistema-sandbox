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
import { confirmarManualSadtValido, retiradasPendentesSadt, mesmaComposicaoSadt } from "@/lib/sadtConfirmacao";
import { createSadtUiRequestState, sadtUiIdsContext, sadtUiRevisaoValida, type SadtUiRequestTicket } from "@/lib/sadtUiRequestState";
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
  const utils = trpc.useUtils();
  const [upIdsAdicionais, setUpIdsAdicionais] = useState("");
  const [upRevisaoEsperada, setUpRevisaoEsperada] = useState<string | undefined>();
  const [envioRevisaoEsperada, setEnvioRevisaoEsperada] = useState<string | undefined>();
  const [confirmarEnvioManual, setConfirmarEnvioManual] = useState(false);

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
  >("manual");
  const [protocoloEnvioLote, setProtocoloEnvioLote] = useState<string>("");
  const [confirmarComDivergencia, setConfirmarComDivergencia] = useState<boolean>(false);
  const [justificativaDivergencia, setJustificativaDivergencia] = useState<string>("");

  const recarregarTudoSadt = () => {
    refetchLotesSadt();
    onRecarregarEsteira();
  };

  // Revisão e operação têm relógios distintos: escolher File não reaproveita um
  // submit, mas tampouco apaga uma revisão íntegra da mesma origem.
  const requests = useRef({
    uploadReview: createSadtUiRequestState(), upload: createSadtUiRequestState(),
    envioReview: createSadtUiRequestState(), envio: createSadtUiRequestState(),
    retiradas: createSadtUiRequestState(),
  }).current;
  const uploadReviewBinding = useRef<SadtUiRequestTicket | undefined>(undefined);
  const envioReviewBinding = useRef<SadtUiRequestTicket | undefined>(undefined);
  const [uploadSubmitting, setUploadSubmitting] = useState(false);
  const [envioSubmitting, setEnvioSubmitting] = useState(false);
  const [retiradasSubmitting, setRetiradasSubmitting] = useState(false);
  const [upContextoInvalidado, setUpContextoInvalidado] = useState(false);
  const busy = useRef({ upload: false, envio: false, retiradas: false });
  const filtroContext = JSON.stringify([hospitalFiltro, convenioFiltro, competenciaFiltro, filtroLoteAtivo]);
  const originContext = (hospital: string, convenio: string, lote: string | null, arquivo: number | null, ids: readonly number[]) =>
    JSON.stringify([filtroContext, hospital, convenio, lote, arquivo, sadtUiIdsContext(ids)]);
  const envioContext = (alvo: typeof loteAlvoEnvio) => JSON.stringify([filtroContext, alvo && {
    ...alvo, contaIds: sadtUiIdsContext(alvo.contaIds),
  }]);
  const uploadOriginContext = originContext(upHospitalId, upConvenioId, upNumeroLoteOrigem, upArquivoXmlOrigemId, upContaIdsEsperadas);
  const uploadContext = JSON.stringify([uploadOriginContext, upNumeroLoteManual.trim(), upIdsAdicionais,
    upExigirSenhaSadt, upRevisaoEsperada, upContextoInvalidado]);
  const manualContext = JSON.stringify([envioContext(loteAlvoEnvio), envioRevisaoEsperada,
    confirmarEnvioManual, metodoEnvioLote, protocoloEnvioLote.trim(), confirmarComDivergencia, justificativaDivergencia.trim()]);
  const retiradasContext = JSON.stringify([filtroContext, resultadoConciliacao,
    sadtUiIdsContext(idsRetiradasSelecionadas), motivoRetiradas.trim()]);
  const current = useRef({ uploadOriginContext, uploadContext, manualContext, retiradasContext,
    envioOriginContext: envioContext(loteAlvoEnvio), file: arquivoXmlLimpo, uploadOpen: modalUploadOpen, envioOpen: modalEnvioLoteOpen });
  current.current = { uploadOriginContext, uploadContext, manualContext, retiradasContext,
    envioOriginContext: envioContext(loteAlvoEnvio), file: arquivoXmlLimpo, uploadOpen: modalUploadOpen, envioOpen: modalEnvioLoteOpen };

  const invalidarOperacaoUpload = () => { requests.upload.invalidate(); busy.current.upload = false; setUploadSubmitting(false); };
  const invalidarOperacaoEnvio = () => { requests.envio.invalidate(); busy.current.envio = false; setEnvioSubmitting(false); };
  const invalidarRetiradas = () => { requests.retiradas.invalidate(); busy.current.retiradas = false; setRetiradasSubmitting(false); };
  const fecharUpload = () => {
    requests.uploadReview.invalidate(); uploadReviewBinding.current = undefined;
    invalidarOperacaoUpload(); invalidarRetiradas();
    current.current.uploadOpen = false;
    setUpRevisaoEsperada(undefined); setModalUploadOpen(false);
  };
  const fecharEnvio = () => {
    requests.envioReview.invalidate(); envioReviewBinding.current = undefined;
    invalidarOperacaoEnvio(); current.current.envioOpen = false;
    setEnvioRevisaoEsperada(undefined); setModalEnvioLoteOpen(false); setLoteAlvoEnvio(null);
  };
  // Mudanças de filtros vindas do pai também invalidam continuations. A checagem
  // por contexto nos handlers não depende da execução tardia deste effect.
  useEffect(() => { fecharUpload(); fecharEnvio(); }, [filtroContext]);
  useEffect(() => () => {
    Object.values(requests).forEach(state => state.invalidate());
    current.current.uploadOpen = false; current.current.envioOpen = false;
  }, [requests]);

  const importarXmlLimpoMutation = trpc.fabricaFaturamento.importarXmlLimpoLoteSadt.useMutation();
  const tratarRetiradasMutation = trpc.fabricaFaturamento.tratarGuiasRetiradasLoteSadt.useMutation();
  const enviarLoteMutation = trpc.fabricaFaturamento.enviarLoteSadtConvenio.useMutation();

  const mudarContextoUpload = (hospital: string, convenio: string) => {
    // Uma origem de grupo não pode ser transportada para outro hospital/convênio.
    requests.uploadReview.invalidate(); uploadReviewBinding.current = undefined;
    invalidarOperacaoUpload(); invalidarRetiradas();
    setUpContextoInvalidado(upContextoInvalidado || Boolean(upArquivoXmlOrigemId || upNumeroLoteOrigem || upContaIdsEsperadas.length));
    setUpHospitalId(hospital); setUpConvenioId(convenio);
    setUpNumeroLoteOrigem(null); setUpArquivoXmlOrigemId(null); setUpContaIdsEsperadas([]);
    setUpNumeroLoteManual(""); setUpIdsAdicionais(""); setUpRevisaoEsperada(undefined);
    setArquivoXmlLimpo(null); setResultadoConciliacao(null); setContaReferenciaIndividual(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const abrirModalUploadParaGrupo = async (
    grupo?: {
      hospitalEstabelecimentoId: number;
      convenioId: number | null;
      numeroLote: string | null;
      arquivoXmlFinalId: number | null;
      contaIds: number[];
    },
    contaIndividualRef?: any
  ) => {
    grupo = grupo ? { ...grupo, contaIds: [...grupo.contaIds] } : undefined;
    fecharEnvio(); fecharUpload();
    setUpContextoInvalidado(false);
    setUpExigirSenhaSadt(false);
    setUpRevisaoEsperada(undefined);
    setUpIdsAdicionais("");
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

    const contexto = originContext(
      grupo ? String(grupo.hospitalEstabelecimentoId) : (hospitalFiltro !== "todos" ? hospitalFiltro : String(hospitaisValidos[0]?.id || "")),
      grupo ? (grupo.convenioId ? String(grupo.convenioId) : "auto") : (convenioFiltro !== "todos" ? convenioFiltro : "auto"),
      grupo?.numeroLote || null, grupo?.arquivoXmlFinalId || null, grupo?.contaIds || []);
    const ticket = requests.uploadReview.issue(contexto);
    uploadReviewBinding.current = ticket;
    current.current.uploadOriginContext = contexto; current.current.uploadOpen = true;
    const ativo = () => current.current.uploadOpen && requests.uploadReview.isCurrent(ticket, current.current.uploadOriginContext);
    setModalUploadOpen(true);
    if (grupo?.arquivoXmlFinalId && grupo?.numeroLote && grupo?.convenioId) {
      try {
        const revisao = await utils.fabricaFaturamento.revisaoLoteSadt.fetch({ hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId, convenioId: grupo.convenioId, numeroLote: grupo.numeroLote, arquivoXmlFinalId: grupo.arquivoXmlFinalId });
        if (!ativo()) return;
        if (!sadtUiRevisaoValida(revisao.revisaoEsperada)) throw new Error("Revisão SADT inválida.");
        if (!mesmaComposicaoSadt(grupo.contaIds, revisao.contaIds)) throw new Error("Composição mudou; atualize o grupo antes de importar.");
        setUpRevisaoEsperada(revisao.revisaoEsperada);
      } catch (err) { if (ativo()) toast.error(err instanceof Error ? err.message : "Não foi possível validar revisão SADT."); }
    }
  };

  const abrirModalEnvioParaGrupo = async (grupo: {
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
    grupo = { ...grupo, contaIds: grupo.contaIds ? [...grupo.contaIds] : undefined };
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

    fecharUpload(); fecharEnvio();
    const alvo = {
      hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId,
      hospitalNome: grupo.hospitalNome,
      convenioId: grupo.convenioId,
      convenioNome: grupo.convenioNome,
      numeroLote: grupo.numeroLote,
      arquivoXmlFinalId: grupo.arquivoXmlFinalId,
      totalGuias: grupo.totalGuias,
      valorTotal: grupo.valorTotal,
      guiasDivergentes: grupo.guiasDivergentes,
      contaIds: grupo.contaIds ? [...grupo.contaIds] : undefined,
    };
    setLoteAlvoEnvio(alvo);
    const contexto = envioContext(alvo);
    const ticket = requests.envioReview.issue(contexto);
    envioReviewBinding.current = ticket;
    current.current.envioOriginContext = contexto; current.current.envioOpen = true;
    const ativo = () => current.current.envioOpen && requests.envioReview.isCurrent(ticket, current.current.envioOriginContext);
    setMetodoEnvioLote("manual");
    setEnvioRevisaoEsperada(undefined);
    setConfirmarEnvioManual(false);
    setProtocoloEnvioLote("");
    setConfirmarComDivergencia(false);
    setJustificativaDivergencia("");
    setModalEnvioLoteOpen(true);
    try {
      const revisao = await utils.fabricaFaturamento.revisaoLoteSadt.fetch({ hospitalEstabelecimentoId: grupo.hospitalEstabelecimentoId, convenioId: grupo.convenioId, numeroLote: grupo.numeroLote, arquivoXmlFinalId: grupo.arquivoXmlFinalId });
      if (!ativo()) return;
      if (!sadtUiRevisaoValida(revisao.revisaoEsperada)) throw new Error("Revisão SADT inválida.");
      if (!mesmaComposicaoSadt(grupo.contaIds, revisao.contaIds)) throw new Error("Composição completa mudou; atualize a tela e não confirme subconjunto do XML.");
      setEnvioRevisaoEsperada(revisao.revisaoEsperada);
    } catch (err) { if (ativo()) toast.error(err instanceof Error ? err.message : "Não foi possível validar revisão SADT."); }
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

    if (!current.current.uploadOpen || busy.current.upload) return;
    if (upContextoInvalidado || (upArquivoXmlOrigemId && (!sadtUiRevisaoValida(upRevisaoEsperada) ||
      !requests.uploadReview.isCurrent(uploadReviewBinding.current, current.current.uploadOriginContext)))) {
      toast.error("Revisão de origem indisponível/obsoleta. Atualize o lote antes de importar."); return;
    }
    const convObj = upConvenioId !== "auto" ? convenios.find(c => String(c.id) === upConvenioId) : null;
    const ids = upIdsAdicionais.trim() ? upIdsAdicionais.split(",").map(id => Number(id.trim())) : [];
    if ((upConvenioId !== "auto" && !convObj) || (convObj?.estabelecimentoId && Number(convObj.estabelecimentoId) !== Number(upHospitalId)) ||
      (ids.length && !convObj) || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
      toast.error("IDs adicionais exigem convênio selecionado e IDs SADT positivos únicos."); return;
    }
    // Capturar input e File antes do primeiro await; edições/cancel invalidam o ticket.
    const file = arquivoXmlLimpo;
    const input = {
      hospitalEstabelecimentoId: Number(upHospitalId), convenioId: convObj ? Number(convObj.id) : null,
      convenioNome: convObj ? convObj.nome : null, nomeArquivo: file.name,
      numeroLoteManual: upNumeroLoteManual.trim() || null, numeroLoteOrigem: upNumeroLoteOrigem,
      arquivoXmlFinalIdOrigem: upArquivoXmlOrigemId, contaIdsEsperadasLimpeza: [...upContaIdsEsperadas],
      revisaoOrigemEsperada: upRevisaoEsperada, exigirSenhaSadt: upExigirSenhaSadt,
    };
    const ticket = requests.upload.issue(uploadContext, file);
    const ativo = () => current.current.uploadOpen && requests.upload.isCurrent(ticket, current.current.uploadContext, current.current.file);
    busy.current.upload = true;
    setUploadSubmitting(true);
    try {
      const base64 = await fileToBase64(file);
      if (!ativo()) return;
      const contasAdicionaisEsperadas = ids.length ? await utils.fabricaFaturamento.revisoesGuiasAdicionaisSadt.fetch({
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId, convenioId: convObj!.id, contaIds: ids,
      }) : [];
      if (!ativo()) return;
      if (!mesmaComposicaoSadt(ids, contasAdicionaisEsperadas.map(c => c.id)) ||
        contasAdicionaisEsperadas.some(c => !sadtUiRevisaoValida(c.revisao))) throw new Error("Revisões dos IDs adicionais inválidas; atualize antes de importar.");
      const res = await importarXmlLimpoMutation.mutateAsync({ ...input, conteudoBase64: base64, contasAdicionaisEsperadas });
      if (!ativo()) return;
      // Lote final/arquivo novo podem legitimamente mudar na conciliação; hospital
      // e convênio explicitamente selecionados não podem mudar na resposta.
      if (Number(res.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId ||
        (input.convenioId && Number(res.convenioId) !== input.convenioId)) throw new Error("Resposta de conciliação não corresponde ao contexto solicitado.");
      setResultadoConciliacao(res); setArquivoXmlLimpo(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      const idsFora = (res.guiasForaDoXml || []).map((g: any) => Number(g.id));
      setIdsRetiradasSelecionadas(idsFora); setRetiradasJaTratadas(idsFora.length === 0);
      if (idsFora.length) toast.warning(res.mensagem); else toast.success(res.mensagem);
      recarregarTudoSadt();
    } catch (err) { if (ativo()) toast.error(err instanceof Error ? err.message : "Não foi possível importar o XML SADT."); }
    finally { if (ativo()) { busy.current.upload = false; setUploadSubmitting(false); } }
  };

  const handleTratarRetiradas = async (acao: "manter_limpeza_sem_lote" | "devolver_faturamento") => {
    if (!current.current.uploadOpen || !resultadoConciliacao || busy.current.retiradas) return;
    if (idsRetiradasSelecionadas.length === 0) { toast.error("Selecione pelo menos uma guia retirada do arquivo."); return; }
    const resultado = resultadoConciliacao;
    const input = {
      contaIds: [...idsRetiradasSelecionadas], arquivoConciliadoId: resultado.arquivoId,
      revisaoOrigemEsperada: resultado.revisaoOrigemEsperada,
      revisoesEsperadas: resultado.guiasForaDoXml.filter((g: any) => idsRetiradasSelecionadas.includes(Number(g.id))).map((g: any) => ({ id: Number(g.id), revisao: g.revisaoEsperada })),
      acao, motivo: motivoRetiradas.trim() || null,
    };
    const ticket = requests.retiradas.issue(retiradasContext);
    const ativo = () => current.current.uploadOpen && requests.retiradas.isCurrent(ticket, current.current.retiradasContext);
    busy.current.retiradas = true;
    setRetiradasSubmitting(true);
    try {
      const res = await tratarRetiradasMutation.mutateAsync(input);
      if (!ativo()) return;
      if (!Array.isArray(res.contaIdsProcessadas) || new Set(res.contaIdsProcessadas).size !== res.contaIdsProcessadas.length ||
        res.contaIdsProcessadas.some((id: number) => !input.contaIds.includes(id))) throw new Error("Resposta de retirada não corresponde às guias solicitadas.");
      const restantes = retiradasPendentesSadt(resultado.guiasForaDoXml || [], res.contaIdsProcessadas);
      setResultadoConciliacao((atual: any) => atual === resultado ? { ...atual, guiasForaDoXml: restantes } : atual);
      setRetiradasJaTratadas(restantes.length === 0); setIdsRetiradasSelecionadas([]);
      toast.success(res.mensagem); recarregarTudoSadt();
    } catch (err) { if (ativo()) toast.error(err instanceof Error ? err.message : "Não foi possível tratar as retiradas."); }
    finally { if (ativo()) { busy.current.retiradas = false; setRetiradasSubmitting(false); } }
  };

  const handleAvancarEnvioPosConciliacao = () => {
    if (!resultadoConciliacao) return;
    const hospObj = hospitais.find(
      (h) => Number(h.id) === Number(resultadoConciliacao.hospitalEstabelecimentoId)
    );
    fecharUpload();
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

  const handleConfirmarEnvioLote = async () => {
    if (!loteAlvoEnvio || !current.current.envioOpen || busy.current.envio) return;
    if (!requests.envioReview.isCurrent(envioReviewBinding.current, current.current.envioOriginContext)) return;
    if (!confirmarManualSadtValido({ revisao: envioRevisaoEsperada, contaIds: loteAlvoEnvio.contaIds, declarado: confirmarEnvioManual, protocolo: protocoloEnvioLote, metodo: metodoEnvioLote })) { toast.error("Informe protocolo externo e declare envio manual já realizado, com revisão integral válida."); return; }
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

    const input = {
      hospitalEstabelecimentoId: loteAlvoEnvio.hospitalEstabelecimentoId,
      convenioId: loteAlvoEnvio.convenioId,
      numeroLote: loteAlvoEnvio.numeroLote,
      arquivoXmlFinalId: loteAlvoEnvio.arquivoXmlFinalId,
      contaIds: [...loteAlvoEnvio.contaIds!],
      revisaoEsperada: envioRevisaoEsperada!,
      confirmarEnvioManual,
      metodoEnvioConvenio: metodoEnvioLote,
      protocoloEnvio: protocoloEnvioLote.trim() || null,
      permitirComDivergenciaRegra: confirmarComDivergencia,
      justificativaDivergencia: justificativaDivergencia.trim() || null,
    };
    const ticket = requests.envio.issue(manualContext);
    const ativo = () => current.current.envioOpen && requests.envio.isCurrent(ticket, current.current.manualContext);
    busy.current.envio = true;
    setEnvioSubmitting(true);
    try {
      const res = await enviarLoteMutation.mutateAsync(input);
      if (!ativo()) return;
      toast.success(res.mensagem);
      fecharEnvio();
      if (filtroLoteAtivo) onChangeFiltroLote(null);
      recarregarTudoSadt();
    } catch (err) { if (ativo()) toast.error(err instanceof Error ? err.message : "Não foi possível registrar a confirmação manual."); }
    finally { if (ativo()) { busy.current.envio = false; setEnvioSubmitting(false); } }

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
              <strong>envio único assistido no portal</strong>; depois registre aqui a confirmação manual com protocolo externo obrigatório.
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
                        Confirmar Manual ({lote.totalGuias})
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
      <Dialog open={modalUploadOpen} onOpenChange={(open) => { if (!open) fecharUpload(); }}>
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

              {upContextoInvalidado && <p role="alert" className="text-xs text-amber-800">Hospital/convênio alterado: origem descartada. Feche e reabra o grupo atualizado ou use Importar XML Limpo de Lote SADT para iniciar explicitamente um novo lote.</p>}
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Hospital (Estabelecimento) *</Label>
                  <Select value={upHospitalId} onValueChange={(id) => { if (id !== upHospitalId) mudarContextoUpload(id, "auto"); }}>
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
                  <Select value={upConvenioId} onValueChange={(id) => { if (id !== upConvenioId) mudarContextoUpload(upHospitalId, id); }}>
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
                    onChange={(e) => { invalidarOperacaoUpload(); setUpNumeroLoteManual(e.target.value); }}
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
                  onChange={(e) => { invalidarOperacaoUpload(); setArquivoXmlLimpo(e.target.files?.[0] || null); }}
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
                      onClick={() => { invalidarOperacaoUpload(); setArquivoXmlLimpo(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}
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

              <div className="space-y-1.5">
                <Label className="text-xs">IDs de guias SADT de setores anteriores (opcional, separados por vírgula)</Label>
                <Input value={upIdsAdicionais} onChange={e => { invalidarOperacaoUpload(); setUpIdsAdicionais(e.target.value); }} placeholder="IDs reais da esteira, com acesso ao setor de origem" />
                <p className="text-xs text-muted-foreground">Para puxar contas existentes, informe os IDs exatos. O servidor valida tipo SADT, hospital, convênio, setor autorizado e revisão de cada snapshot; não escolhe homônimos nem converte internação.</p>
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={upExigirSenhaSadt}
                  onChange={(e) => { invalidarOperacaoUpload(); setUpExigirSenhaSadt(e.target.checked); }}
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
                      fecharUpload();
                      onAbrirUploadIndividualFallback(alvo);
                    }}
                  >
                    Usar upload individual (1 guia)
                  </button>
                </div>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={fecharUpload}>
                  Cancelar
                </Button>
                <Button
                  onClick={handleExecutarUploadXmlLimpo}
                  disabled={!arquivoXmlLimpo || uploadSubmitting}
                  className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {uploadSubmitting ? (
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
                                      invalidarRetiradas();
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
                            onChange={(e) => { invalidarRetiradas(); setMotivoRetiradas(e.target.value); }}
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
                              retiradasSubmitting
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
                              retiradasSubmitting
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
                <Button variant="outline" onClick={fecharUpload}>
                  Concluir e Fechar
                </Button>
                <Button
                  onClick={handleAvancarEnvioPosConciliacao}
                  className="gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white"
                >
                  <Send className="h-4 w-4" />
                  Confirmar Manual após Envio Assistido (Lote #{resultadoConciliacao.numeroLote},
                  {resultadoConciliacao.totalGuiasXml} guias)
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 2: ENVIO FINAL UNIFICADO DO LOTE SADT AO CONVÊNIO */}
      <Dialog open={modalEnvioLoteOpen} onOpenChange={(open) => { if (!open) fecharEnvio(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-cyan-600" />
              Confirmar Envio Manual SADT (#{loteAlvoEnvio?.numeroLote})
            </DialogTitle>
            <DialogDescription>
              <strong>{loteAlvoEnvio?.hospitalNome}</strong> •{" "}
              <strong>{loteAlvoEnvio?.convenioNome}</strong>
              <br />
              Todas as <strong>{loteAlvoEnvio?.totalGuias} guia(s)</strong> deste arquivo (
              <strong>{formatCurrency(loteAlvoEnvio?.valorTotal)}</strong>) avançarão juntas para{" "}
              <strong>Enviado / Recursos</strong> somente após sua declaração de envio externo e protocolo do convênio. Esta tela não transmite XML. O adapter existente é assistido; SOAP/autodispatch não estão implementados neste endpoint.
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
                      onChange={(e) => { invalidarOperacaoEnvio(); setConfirmarComDivergencia(e.target.checked); }}
                    />
                    Divergências devem ser revisadas coerentemente em contas, snapshots e itens antes de confirmar. Justificativa nesta tela não libera o lote.
                  </label>
                  {confirmarComDivergencia && (
                    <div className="space-y-1">
                      <Label className="text-xs">Justificativa Técnica / Contratual *</Label>
                      <Textarea
                        rows={2}
                        value={justificativaDivergencia}
                        onChange={(e) => { invalidarOperacaoEnvio(); setJustificativaDivergencia(e.target.value); }}
                        placeholder="Informe o motivo técnico/contratual para liberar o lote..."
                        className="text-xs bg-white dark:bg-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label>Confirmação manual após envio assistido</Label>
                <p className="text-xs text-muted-foreground">Realize o envio no portal pelo modo assistido existente, confira o recebimento e então registre o protocolo externo. Esta confirmação não aciona robô ou webservice.</p>
                <Label>Número de Protocolo Externo do Convênio *</Label>
                <Input value={protocoloEnvioLote} onChange={(e) => { invalidarOperacaoEnvio(); setProtocoloEnvioLote(e.target.value); }} placeholder="Protocolo fornecido pelo convênio" />
                <label className="flex gap-2 text-xs"><input type="checkbox" checked={confirmarEnvioManual} onChange={(e) => { invalidarOperacaoEnvio(); setConfirmarEnvioManual(e.target.checked); }} />Declaro que enviei manualmente este XML completo pelo portal assistido e conferi o protocolo externo informado.</label>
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
            <Button variant="outline" onClick={fecharEnvio}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarEnvioLote}
              disabled={envioSubmitting || !envioRevisaoEsperada || !confirmarEnvioManual || protocoloEnvioLote.trim().length < 4 || loteAlvoEnvio?.guiasDivergentes !== 0}
              className="gap-2 bg-cyan-600 hover:bg-cyan-700 text-white"
            >
              <Send className="h-4 w-4" />
              {envioSubmitting
                ? "Registrando Confirmação..."
                : `Registrar Confirmação Manual (${loteAlvoEnvio?.totalGuias || 0} guias)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

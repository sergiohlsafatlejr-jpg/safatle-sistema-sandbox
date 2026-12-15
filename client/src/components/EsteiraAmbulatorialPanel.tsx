import { useState, useRef, useMemo, useEffect, useSyncExternalStore } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { criarEpochsAmbulatoriais, invalidarOrigemAmbulatorial, assinaturaSnapshot } from "@/lib/esteiraAmbulatorialCorretiva";
import { AVISO_ENVIO_PANEL, dadosEnvioManualPanel, identidadeLotePanelValida, type IdentidadeLotePanel, type SnapshotGuiaPanel } from "@/lib/esteiraAmbulatorialPanelCorretiva";
import { montarLinkItensAmbulatoriais } from "@/lib/ambulatorialItensNavegacao";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { CobrancaContratualResumoAviso } from "@/components/contas/CobrancaContratualResumoAviso";
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  Send,
  Search,
  FileText,
  Filter,
  ShieldCheck,
  ShieldAlert,
  Eye,
  RefreshCw,
  Layers,
  CheckCheck,
  Sparkles,
  Database,
} from "lucide-react";

interface EsteiraAmbulatorialPanelProps {
  hospitais: Array<{ id: number; nome: string; cnpj?: string | null; cnes?: string | null }>;
  convenios: Array<{
    id: number;
    nome: string;
    codigo?: string | null;
    registroAns?: string | null;
    estabelecimentoId?: number | null;
  }>;
  hospitalFiltroGlobal: string;
  convenioFiltroGlobal: string;
  onRecarregarEsteiraGeral?: () => void;
}

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
  if (!n || isNaN(n)) return "R$ 0,00";
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDateStr(d: string | Date | null | undefined) {
  if (!d) return "-";
  const s = typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const parts = s.split("-");
  if (parts.length !== 3) return String(d);
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export default function EsteiraAmbulatorialPanel({
  hospitais,
  convenios,
  hospitalFiltroGlobal,
  convenioFiltroGlobal,
  onRecarregarEsteiraGeral,
}: EsteiraAmbulatorialPanelProps) {
  const [, setLocation] = useLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();
  const [epochs] = useState(() => criarEpochsAmbulatoriais(qc));
  useSyncExternalStore(epochs.subscribe, epochs.snapshot, epochs.snapshot);
  useEffect(() => () => epochs.dispose(), [epochs]);
  const montadoRef = useRef(true);
  useEffect(() => { montadoRef.current = true; return () => { montadoRef.current = false; }; }, []);
  const contador = useRef(0n);
  const token = () => (++contador.current).toString();
  const geracaoRef = useRef("0");
  const [geracao, setGeracao] = useState("0");
  const invalidarContexto = () => { geracaoRef.current = token(); setGeracao(geracaoRef.current); };
  const contextoProps = JSON.stringify([hospitalFiltroGlobal, convenioFiltroGlobal, hospitais, convenios]);
  const contextoPropsRef = useRef(contextoProps);
  if (contextoPropsRef.current !== contextoProps) {
    contextoPropsRef.current = contextoProps;
    geracaoRef.current = token();
  }
  const contextoAtualRef = useRef("");
  type Origem = { token: string; contexto: string; geracao: string; sessao: string; leitura: string; familia: "guias" | "lotes" | "importacao"; hospitais: number[]; };
  const origemJustificativaRef = useRef<Origem | null>(null);
  const origemEnvioRef = useRef<Origem | null>(null);
  const operacaoRef = useRef<Origem | null>(null);
  const [operacao, setOperacao] = useState<Origem | null>(null);
  const [origemJustificativa, setOrigemJustificativa] = useState<Origem | null>(null);
  const [origemEnvio, setOrigemEnvio] = useState<Origem | null>(null);
  const [loteAlvoEnvio, setLoteAlvoEnvio] = useState<IdentidadeLotePanel | null>(null);
  const [confirmacaoLote, setConfirmacaoLote] = useState(false);
  const [protocoloLote, setProtocoloLote] = useState("");
  const [confirmacaoImportacao, setConfirmacaoImportacao] = useState(false);
  const [confirmacaoJustificativa, setConfirmacaoJustificativa] = useState(false);
  const formularioRef = useRef("0");
  const mudarFormulario = (limparResultado = true) => { formularioRef.current = token(); setConfirmacaoImportacao(false); setImpProtocoloManual(""); if (limparResultado) setUltimoResultadoImportacao(null); };

  // Estado do Importador de Lote Direto do Banco (Warleine / numfatura)
  const [bancoHospitalId, setBancoHospitalId] = useState<string>(
    hospitalFiltroGlobal !== "todos" ? hospitalFiltroGlobal : ""
  );
  const [bancoNumeroLote, setBancoNumeroLote] = useState<string>("");
  const [bancoTipoAtendimento, setBancoTipoAtendimento] = useState<
    "ambulatorio_sadt" | "pronto_socorro"
  >("ambulatorio_sadt");
  const [bancoDestinoInicial, setBancoDestinoInicial] = useState<
    "faturamento" | "limpeza_prontuario" | "enviado_convenio"
  >("enviado_convenio");
  const [bancoProtocoloEnvio, setBancoProtocoloEnvio] = useState<string>("");
  const [previaLoteBanco, setPreviaLoteBanco] = useState<{
    encontrada: boolean;
    numeroLote: string;
    configSource: string;
    duracaoMs: number;
    totalGuias: number;
    totalItens: number;
    valorTotal: number;
    convenioId: number | null;
    convenioNome: string;
    competencia: string | null;
    amostraGuias: Array<{
      numeroConta: string | null;
      numeroGuia: string;
      paciente: string;
      totalItens: number;
      valorTotal: number;
    }>;
  } | null>(null);

  const preverLoteBancoMutation =
    trpc.fabricaFaturamento.preverLoteAmbulatorialBanco.useMutation({
      onSuccess: (res) => {
        setPreviaLoteBanco(res);
        if (!res.encontrada) {
          toast.warning(`Nenhuma guia encontrada para o lote #${res.numeroLote} no banco.`);
        } else {
          toast.success(
            `Prévia do Lote #${res.numeroLote}: ${res.totalGuias} guia(s), ${res.totalItens} item(ns) (${res.duracaoMs} ms).`
          );
        }
      },
      onError: (err) => toast.error(err.message),
    });

  const importarLoteBancoMutation =
    trpc.fabricaFaturamento.importarLoteAmbulatorialBanco.useMutation({
      onSuccess: (res) => {
        toast.success(
          `Lote #${res.numeroLote} importado do banco: ${res.criadas} criada(s), ${res.atualizadas} atualizada(s), ${res.totalItensImportados} item(ns).`
        );
        setPreviaLoteBanco(null);
        setBancoNumeroLote("");
        lotesQuery.refetch();
        guiasQuery.refetch();
        onRecarregarEsteiraGeral?.();
      },
      onError: (err) => toast.error(err.message),
    });

  // Estado do Importador de Lote XML Ambulatorial
  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );
  const [impHospitalId, setImpHospitalId] = useState<string>(
    hospitalFiltroGlobal !== "todos"
      ? hospitalFiltroGlobal
      : hospitaisValidos[0]
        ? String(hospitaisValidos[0].id)
        : ""
  );
  const [impTipoAtendimento, setImpTipoAtendimento] = useState<"ambulatorio_sadt" | "pronto_socorro">("ambulatorio_sadt");
  const [impConvenioId, setImpConvenioId] = useState<string>("auto");
  const [impNumeroLoteManual, setImpNumeroLoteManual] = useState<string>("");
  const [impEntradaPuraSemComparativos, setImpEntradaPuraSemComparativos] = useState<boolean>(false);
  const [impEnviarDireto, setImpEnviarDireto] = useState<boolean>(false);
  const [impExigirSenhaSadt, setImpExigirSenhaSadt] = useState<boolean>(false);

  const [impProtocoloManual, setImpProtocoloManual] = useState<string>("");
  const [arquivoXmlLote, setArquivoXmlLote] = useState<File | null>(null);
  const [ultimoResultadoImportacao, setUltimoResultadoImportacao] = useState<any | null>(null);

  const [filtroTipoAtendimento, setFiltroTipoAtendimento] = useState<"todos" | "ambulatorio_sadt" | "pronto_socorro">("todos");

  // Filtros da Esteira Ambulatorial
  const [loteSelecionado, setLoteSelecionado] = useState<string>("todos");
  const [identidadeLoteSelecionado, setIdentidadeLoteSelecionado] = useState<{
    hospitalEstabelecimentoId: number;
    convenioId: number;
    numeroLote: string;
    competencia: string;
    arquivoXmlFinalId: number;
    tipoAtendimento: "ambulatorio_sadt" | "pronto_socorro";
  } | null>(null);
  const [filtroConformidade, setFiltroConformidade] = useState<
    "todas" | "pendentes" | "divergentes" | "conformes" | "revisadas" | "enviadas"
  >("todas");
  const [buscaGuia, setBuscaGuia] = useState<string>("");
  const [selecao, setSelecao] = useState<{ origem: string; ids: number[] }>({ origem: "", ids: [] });
  const setGuiasSelecionadas = (ids: number[]) => setSelecao({ origem: origemSelecaoAtual(), ids });

  const chaveAvisoContratual = JSON.stringify([hospitalFiltroGlobal, convenioFiltroGlobal, filtroTipoAtendimento,
    identidadeLoteSelecionado, loteSelecionado, filtroConformidade, buscaGuia]);
  const [avisoContratual, setAvisoContratual] = useState<{ chave: string; ativo: boolean } | null>(null);
  const leituraAvisoContratual = avisoContratual?.chave === chaveAvisoContratual && avisoContratual.ativo;
  useEffect(() => { setAvisoContratual(null); }, [chaveAvisoContratual]);

  useEffect(() => {
    setLoteSelecionado("todos");
    setIdentidadeLoteSelecionado(null);
    setGuiasSelecionadas([]);
  }, [hospitalFiltroGlobal, convenioFiltroGlobal, filtroTipoAtendimento]);

  // Modal de Justificativa / Liberação de Divergência
  const [modalJustificativaOpen, setModalJustificativaOpen] = useState<boolean>(false);
  const [contasAlvoJustificativa, setContasAlvoJustificativa] = useState<number[]>([]);
  const [snapshotsAlvoJustificativa, setSnapshotsAlvoJustificativa] = useState<SnapshotGuiaPanel[]>([]);
  const [guiasAlvoJustificativa, setGuiasAlvoJustificativa] = useState<NonNullable<typeof guiasData>["contas"]>([]);
  const [textoJustificativa, setTextoJustificativa] = useState<string>("");
  const [enviarAposJustificar, setEnviarAposJustificar] = useState<boolean>(false);
  const [protocoloLiberacao, setProtocoloLiberacao] = useState<string>("");

  const hospitalQueryId =
    hospitalFiltroGlobal !== "todos" ? Number(hospitalFiltroGlobal) : undefined;
  const convenioQueryId =
    convenioFiltroGlobal !== "todos" ? Number(convenioFiltroGlobal) : undefined;

  // Query 1: Resumo dos Lotes Ambulatoriais
  const lotesInput = {
    hospitalEstabelecimentoId: hospitalQueryId,
    convenioId: convenioQueryId,
    tipoAtendimento: filtroTipoAtendimento,
  };
  const lotesQuery = trpc.fabricaFaturamento.resumoLotesAmbulatoriais.useQuery(lotesInput, { retry: false });
  const { data: resumoLotesData, isLoading: loadingLotes } = lotesQuery;

  // Query 2: Listagem de Guias Ambulatoriais (cada guia = 1 conta em fabrica_contas)
  const guiasInput = {
    escopoAtendimento: "ambulatorial_ps" as const,
    tipoAtendimento: identidadeLoteSelecionado?.tipoAtendimento
      ?? (filtroTipoAtendimento === "todos" ? undefined : filtroTipoAtendimento),
    hospitalEstabelecimentoId: identidadeLoteSelecionado?.hospitalEstabelecimentoId ?? hospitalQueryId,
    convenioId: identidadeLoteSelecionado?.convenioId ?? convenioQueryId,
    numeroLote: loteSelecionado !== "todos" ? loteSelecionado : undefined,
    competenciaAmbulatorial: identidadeLoteSelecionado?.competencia,
    arquivoXmlFinalId: identidadeLoteSelecionado?.arquivoXmlFinalId,
    setorAtual: filtroConformidade === "enviadas" ? "enviado_convenio" as const : undefined,
    statusAuditoriaRegras:
      filtroConformidade === "pendentes"
        ? "pendente" as const
        : filtroConformidade === "divergentes"
          ? "divergente" as const
          : filtroConformidade === "conformes"
            ? "conforme" as const
            : filtroConformidade === "revisadas"
              ? "revisado" as const
              : undefined,
    apenasComDivergencia: filtroConformidade === "divergentes" ? true : undefined,
    search: buscaGuia.trim() || undefined,
    incluirComparativoContratual: leituraAvisoContratual ? true : undefined,
    page: 1,
    pageSize: 300,
  };
  const guiasQuery = trpc.fabricaFaturamento.listarContas.useQuery(guiasInput, { retry: false });
  const { data: guiasData, isLoading: loadingGuias, isFetching: consultandoGuias, isError: erroGuias } = guiasQuery;
  const guiasKey = getQueryKey(trpc.fabricaFaturamento.listarContas, guiasInput, "query");
  const lotesKey = getQueryKey(trpc.fabricaFaturamento.resumoLotesAmbulatoriais, lotesInput, "query");
  const consulta = (familia: "guias" | "lotes") => qc.getQueryCache().find({ queryKey: familia === "guias" ? guiasKey : lotesKey, exact: true });
  const leitura = (familia: "guias" | "lotes") => epochs.leitura(consulta(familia)?.queryHash ?? "");
  const fresca = (familia: "guias" | "lotes") => {
    const q = consulta(familia), result = familia === "guias" ? guiasQuery : lotesQuery;
    return q?.state.status === "success" && q.state.fetchStatus === "idle" && !q.state.isInvalidated
      && !result.isFetching && !result.isError && !result.isPlaceholderData && epochs.frescaNaSessao(q.queryHash);
  };
  const contextoAtual = JSON.stringify([contextoProps, geracao, hospitalFiltroGlobal, convenioFiltroGlobal, filtroTipoAtendimento,
    identidadeLoteSelecionado, loteSelecionado, filtroConformidade, buscaGuia, leituraAvisoContratual]);
  contextoAtualRef.current = contextoAtual;
  const origemSelecaoAtual = () => `${contextoAtual}/${geracaoRef.current}/${epochs.sessao()}/${leitura("guias")}`;
  const guiasSelecionadas = fresca("guias") && selecao.origem === origemSelecaoAtual() ? selecao.ids.filter(id => guiasData?.contas.some(g => g.id === id)) : [];
  const capturar = (familia: Origem["familia"], hospitaisOrigem: number[]): Origem | null => {
    if (geracaoRef.current !== geracao || (familia !== "importacao" && !fresca(familia))) return null;
    return { token: token(), contexto: contextoAtual, geracao: geracaoRef.current, sessao: epochs.sessao(),
      leitura: familia === "importacao" ? formularioRef.current : leitura(familia), familia, hospitais: hospitaisOrigem };
  };
  const mesmaOrigem = (o: Origem) => montadoRef.current && o.contexto === contextoAtualRef.current && o.geracao === geracaoRef.current && o.sessao === epochs.sessao()
    && (o.familia !== "importacao" || o.leitura === formularioRef.current);
  const origemValida = (o: Origem | null) => !!o && mesmaOrigem(o)
    && (o.familia === "importacao" ? o.leitura === formularioRef.current : fresca(o.familia) && o.leitura === leitura(o.familia));
  useEffect(() => {
    setGeracao(geracaoRef.current);
    mudarFormulario(); setUltimoResultadoImportacao(null);
    setImpHospitalId(hospitalFiltroGlobal !== "todos" ? hospitalFiltroGlobal : String(hospitaisValidos[0]?.id ?? ""));
    setImpConvenioId("auto"); setArquivoXmlLote(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [contextoProps]);

  const operacaoNesteContexto = !!operacao && mesmaOrigem(operacao);
  const recarregarTudoAmbulatorial = () => {
    invalidarContexto(); setGuiasSelecionadas([]);
    void invalidarOrigemAmbulatorial(qc, hospitalQueryId ? [hospitalQueryId] : undefined);
    onRecarregarEsteiraGeral?.();
  };
  const importarLoteMutation = trpc.fabricaFaturamento.importarLoteAmbulatorialXml.useMutation({ retry: false });
  const justificarMutation = trpc.fabricaFaturamento.justificarELiberarGuiasAmbulatoriais.useMutation({ retry: false });
  const liberarLoteMutation = trpc.fabricaFaturamento.liberarLoteAmbulatorialEnvio.useMutation({ retry: false });
  const executar = async (o: Origem | null, acao: () => Promise<{ mensagem: string }>, sucesso: () => void) => {
    if (!o || operacaoRef.current || !origemValida(o)) { toast.error("Atualize a leitura e revise o contexto da operação."); return; }
    operacaoRef.current = o; setOperacao(o);
    try {
      const res = await acao();
      const outraOrigem = [origemJustificativaRef.current, origemEnvioRef.current].some(m => m && m.token !== o.token);
      if (mesmaOrigem(o) && !outraOrigem) { sucesso(); toast.success(res.mensagem); onRecarregarEsteiraGeral?.(); }
    } catch (err) {
      if (mesmaOrigem(o)) toast.error(err instanceof Error ? err.message : "Não foi possível registrar a operação.");
    } finally {
      try { await invalidarOrigemAmbulatorial(qc, o.hospitais); }
      finally { if (operacaoRef.current?.token === o.token) { operacaoRef.current = null; setOperacao(null); } }
    }
  };

  const fileToBase64 = async (file: File): Promise<string> => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
  };

  const handleImportarLoteXml = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!impHospitalId) {
      toast.error("Selecione o Hospital (Estabelecimento) do lote ambulatorial.");
      return;
    }
    if (!arquivoXmlLote) {
      toast.error("Selecione o arquivo XML do lote ambulatorial.");
      return;
    }
    if (impNumeroLoteManual.trim().length > 20) {
      toast.error("Nº do lote deve ter no máximo 20 caracteres. Corrija antes de importar o XML.");
      return;
    }
    const enviar = !impEntradaPuraSemComparativos && impEnviarDireto;
    const envio = dadosEnvioManualPanel(enviar, confirmacaoImportacao, impProtocoloManual);
    if (!envio) { toast.error("Confirme explicitamente o envio externo já realizado e informe seu protocolo real."); return; }
    if (!hospitaisValidos.some(h => h.id === Number(impHospitalId))) { toast.error("Hospital não autorizado neste contexto."); return; }
    const convSelecionado = impConvenioId !== "auto" ? conveniosDoHospitalImportacao.find(c => String(c.id) === impConvenioId) : null;
    if (impConvenioId !== "auto" && !convSelecionado) { toast.error("Convênio não pertence ao hospital selecionado."); return; }
    const origem = capturar("importacao", [Number(impHospitalId)]);
    const arquivo = arquivoXmlLote;
    const formulario = formularioRef.current;
    const input = {
      hospitalEstabelecimentoId: Number(impHospitalId), convenioId: convSelecionado?.id ?? null,
      convenioNome: convSelecionado?.nome ?? null, nomeArquivo: arquivo.name,
      numeroLoteManual: impNumeroLoteManual.trim() || null, tipoAtendimento: impTipoAtendimento,
      entradaPuraSemComparativos: impEntradaPuraSemComparativos, enviarDiretoSeConforme: enviar,
      exigirSenhaSadt: impEntradaPuraSemComparativos ? false : impExigirSenhaSadt, ...envio,
    };
    await executar(origem, async () => {
      const base64 = await fileToBase64(arquivo);
      if (!origemValida(origem) || formulario !== formularioRef.current) throw new Error("Contexto do XML mudou durante a leitura. Revise antes de importar.");
      const res = await importarLoteMutation.mutateAsync({ ...input, conteudoBase64: base64 });
      if (origem && mesmaOrigem(origem) && formulario === formularioRef.current) setUltimoResultadoImportacao(res);
      return res;
    }, () => {
      if (formulario !== formularioRef.current) return;
      setArquivoXmlLote(null); if (fileInputRef.current) fileInputRef.current.value = "";
      mudarFormulario(false); setImpEnviarDireto(false);
    });
  };

  const guiaRevisavel = (g: NonNullable<typeof guiasData>["contas"][number]) =>
    g.statusAuditoriaRegras === "divergente" && Number(g.totalDivergenciasRegras) > 0
    && ["devolvido_erro", "em_andamento"].includes(g.statusSetor)
    && ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario"].includes(g.setorAtual)
    && hospitaisValidos.some(h => h.id === g.hospitalEstabelecimentoId)
    && convenios.some(c => c.id === g.convenioId && (!c.estabelecimentoId || c.estabelecimentoId === g.hospitalEstabelecimentoId))
    && (hospitalQueryId === undefined || g.hospitalEstabelecimentoId === hospitalQueryId)
    && (convenioQueryId === undefined || g.convenioId === convenioQueryId)
    && Number(g.arquivoXmlFinalId) > 0 && Number(g.contaConvenioResumoId) > 0
    && typeof g.exigeAuditoriaExterna === "boolean"
    && !!g.updatedAt && Number.isFinite(Date.parse(g.updatedAt)) && /^[a-f0-9]{64}$/.test(g.expectedVersion ?? "");
  const handleAbrirJustificativa = (ids: number[]) => {
    const idsUnicos = [...new Set(ids)];
    const alvos = idsUnicos.map(id => guiasData?.contas.find(g => g.id === id));
    if (!idsUnicos.length || alvos.some(g => !g || !guiaRevisavel(g))) { toast.error("Snapshot/estado indisponível. Atualize e selecione novamente."); return; }
    const guias = alvos.filter((g): g is NonNullable<typeof g> => !!g);
    const origem = capturar("guias", [...new Set(guias.map(g => g.hospitalEstabelecimentoId))]);
    if (!origem) { toast.error("Aguarde uma leitura atual das guias."); return; }
    origemJustificativaRef.current = origem; setOrigemJustificativa(origem);
    setGuiasAlvoJustificativa(guias.map(g => ({ ...g })));
    // DTO humano original: nunca substituir os snapshots por uma releitura no submit.
    setSnapshotsAlvoJustificativa(guias.map(g => ({ contaId: g.id, arquivoXmlFinalId: Number(g.arquivoXmlFinalId),
      contaConvenioResumoId: Number(g.contaConvenioResumoId), updatedAt: g.updatedAt! })));
    setContasAlvoJustificativa(idsUnicos); setTextoJustificativa(""); setEnviarAposJustificar(false);
    setProtocoloLiberacao(""); setConfirmacaoJustificativa(false); setModalJustificativaOpen(true);
  };
  const justificativaAtual = () => origemValida(origemJustificativa) && guiasAlvoJustificativa.length > 0
    && guiasAlvoJustificativa.every(g => {
      const atual = guiasData?.contas.find(a => a.id === g.id);
      return atual && guiaRevisavel(atual) && assinaturaSnapshot(g) === assinaturaSnapshot(atual);
    });
  const fecharJustificativa = () => { origemJustificativaRef.current = null; setOrigemJustificativa(null); setModalJustificativaOpen(false); };
  const handleConfirmarJustificativa = () => {
    if (!justificativaAtual()) { toast.error("Leitura ou versão mudou. Reabra e revise as guias."); return; }
    if (textoJustificativa.trim().length < 3) { toast.error("Informe a justificativa técnica/contratual."); return; }
    const envio = dadosEnvioManualPanel(enviarAposJustificar, confirmacaoJustificativa, protocoloLiberacao);
    if (!envio) { toast.error("Confirme o envio externo já realizado e seu protocolo real."); return; }
    if (enviarAposJustificar && guiasAlvoJustificativa.some(g => g.exigeAuditoriaExterna)) {
      toast.error("A revisão exige nova aprovação externa antes do envio. Justifique sem envio."); return;
    }
    const origem = origemJustificativa;
    void executar(origem, () => justificarMutation.mutateAsync({ contaIds: [...contasAlvoJustificativa],
      expectedSnapshots: snapshotsAlvoJustificativa.map(s => ({ ...s })), justificativa: textoJustificativa.trim(),
      enviarAoConvenioAgora: enviarAposJustificar, ...envio }), () => {
      if (origemJustificativaRef.current?.token === origem?.token) fecharJustificativa();
    });
  };
  const handleAbrirEnvioLote = (identidade: IdentidadeLotePanel) => {
    if (!identidadeLotePanelValida(identidade) || !hospitaisValidos.some(h => h.id === identidade.hospitalEstabelecimentoId)
      || !convenios.some(c => c.id === identidade.convenioId && (!c.estabelecimentoId || c.estabelecimentoId === identidade.hospitalEstabelecimentoId))) {
      toast.error("Identidade hospital/convênio/XML indisponível."); return;
    }
    const origem = capturar("lotes", [identidade.hospitalEstabelecimentoId]);
    if (!origem) { toast.error("Atualize os lotes antes de registrar envio."); return; }
    origemEnvioRef.current = origem; setOrigemEnvio(origem); setLoteAlvoEnvio({ ...identidade });
    setProtocoloLote(""); setConfirmacaoLote(false);
  };
  const fecharEnvioLote = () => { origemEnvioRef.current = null; setOrigemEnvio(null); setLoteAlvoEnvio(null); };
  const handleConfirmarEnvioLote = () => {
    const envio = dadosEnvioManualPanel(true, confirmacaoLote, protocoloLote);
    if (!loteAlvoEnvio || !origemValida(origemEnvio) || !envio) { toast.error("Revise o lote atual e confirme envio externo/protocolo real."); return; }
    const origem = origemEnvio;
    void executar(origem, () => liberarLoteMutation.mutateAsync({ ...loteAlvoEnvio, ...envio }), () => {
      if (origemEnvioRef.current?.token === origem?.token) fecharEnvioLote();
    });
  };

  const lotes = resumoLotesData?.lotes || [];
  const guias = guiasData?.contas || [];

  const conveniosDoHospitalImportacao = useMemo(() => {
    if (!impHospitalId) return convenios;
    return convenios.filter(
      (c) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(impHospitalId)
    );
  }, [convenios, impHospitalId]);

  const guiasDivergentesVisiveis = guias.filter(guiaRevisavel);

  return (
    <div className="space-y-6">
      {/* ============================================================
          0. IMPORTAÇÃO EM LOTE DIRETO DO BANCO DO HOSPITAL (WARLEINE / NUMFATURA)
         ============================================================ */}
      <Card className="border-t-4 border-t-cyan-600 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Database className="h-5 w-5 text-cyan-600" />
              Importar Lote Direto do Banco do Hospital (Warleine · numfatura)
            </CardTitle>
            <Badge variant="outline" className="border-cyan-300 text-cyan-800 bg-cyan-50">
              Integrador Universal • Todas as guias do lote de uma vez
            </Badge>
          </div>
          <CardDescription>
            Informe o <strong>Hospital</strong> e o <strong>Nº do Lote / Fatura (<code>numfatura</code>)</strong> para buscar e importar todas as contas/guias e itens do lote direto do ERP sem precisar gerar XML.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div className="space-y-1.5">
              <Label>Hospital *</Label>
              <Select
                value={bancoHospitalId}
                onValueChange={(v) => {
                  setBancoHospitalId(v);
                  setPreviaLoteBanco(null);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Selecione o hospital..." />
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
              <Label>Tipo do Lote</Label>
              <Select
                value={bancoTipoAtendimento}
                onValueChange={(v) => {
                  if (v === "ambulatorio_sadt" || v === "pronto_socorro") {
                    setBancoTipoAtendimento(v);
                  }
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ambulatorio_sadt">Ambulatório / SADT</SelectItem>
                  <SelectItem value="pronto_socorro">Pronto Socorro / Urgência</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Nº do Lote / Fatura (numfatura) *</Label>
              <Input
                placeholder="Ex.: 147898"
                value={bancoNumeroLote}
                onChange={(e) => {
                  setBancoNumeroLote(e.target.value);
                  setPreviaLoteBanco(null);
                }}
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={
                  !bancoHospitalId ||
                  !bancoNumeroLote.trim() ||
                  preverLoteBancoMutation.isPending
                }
                onClick={() =>
                  preverLoteBancoMutation.mutate({
                    hospitalEstabelecimentoId: Number(bancoHospitalId),
                    numeroLote: bancoNumeroLote.trim(),
                  })
                }
                className="flex-1 gap-1.5 border-cyan-300 text-cyan-800 hover:bg-cyan-50"
              >
                <Search className="h-4 w-4" />
                {preverLoteBancoMutation.isPending ? "Buscando..." : "Prévia do Lote"}
              </Button>
            </div>
          </div>

          {previaLoteBanco && previaLoteBanco.encontrada && (
            <div className="rounded-lg border border-cyan-200 bg-cyan-50/40 p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm">
                  <strong>Lote #{previaLoteBanco.numeroLote}</strong> · Convênio:{" "}
                  <strong>{previaLoteBanco.convenioNome}</strong> ·{" "}
                  <strong>{previaLoteBanco.totalGuias} guia(s)</strong> ·{" "}
                  <strong>{previaLoteBanco.totalItens} item(ns)</strong> · Total:{" "}
                  <strong>{formatCurrency(previaLoteBanco.valorTotal)}</strong>
                  {previaLoteBanco.competencia ? ` · Comp: ${previaLoteBanco.competencia}` : ""}
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3 items-end">
                <div className="space-y-1">
                  <Label className="text-xs">Destino do Lote (sem auditoria)</Label>
                  <Select
                    value={bancoDestinoInicial}
                    onValueChange={(v) => {
                      if (
                        v === "faturamento" ||
                        v === "limpeza_prontuario" ||
                        v === "enviado_convenio"
                      ) {
                        setBancoDestinoInicial(v);
                      }
                    }}
                  >
                    <SelectTrigger className="h-9 bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="enviado_convenio">Direto p/ Enviado ao Convênio</SelectItem>
                      <SelectItem value="limpeza_prontuario">Direto p/ Limpeza / Pronto p/ Envio</SelectItem>
                      <SelectItem value="faturamento">Faturamento (Fila normal)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {bancoDestinoInicial === "enviado_convenio" && (
                  <div className="space-y-1">
                    <Label className="text-xs">Protocolo de Envio (opcional)</Label>
                    <Input
                      className="h-9 bg-background"
                      placeholder={`Padrão: LOTE-${previaLoteBanco.numeroLote}`}
                      value={bancoProtocoloEnvio}
                      onChange={(e) => setBancoProtocoloEnvio(e.target.value)}
                    />
                  </div>
                )}
                <Button
                  type="button"
                  disabled={importarLoteBancoMutation.isPending}
                  onClick={() =>
                    importarLoteBancoMutation.mutate({
                      hospitalEstabelecimentoId: Number(bancoHospitalId),
                      numeroLote: previaLoteBanco.numeroLote,
                      tipoAtendimento: bancoTipoAtendimento,
                      convenioId: previaLoteBanco.convenioId,
                      competenciaManual: previaLoteBanco.competencia,
                      destinoInicial: bancoDestinoInicial,
                      protocoloEnvio: bancoProtocoloEnvio.trim() || null,
                    })
                  }
                  className="h-9 gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {importarLoteBancoMutation.isPending
                    ? "Importando Lote..."
                    : `Importar ${previaLoteBanco.totalGuias} Guia(s)`}
                </Button>
              </div>
              {previaLoteBanco.amostraGuias.length > 0 && (
                <div className="max-h-40 overflow-auto rounded border bg-background">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="h-8 text-xs">Conta</TableHead>
                        <TableHead className="h-8 text-xs">Guia</TableHead>
                        <TableHead className="h-8 text-xs">Paciente</TableHead>
                        <TableHead className="h-8 text-xs text-right">Itens</TableHead>
                        <TableHead className="h-8 text-xs text-right">Valor</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {previaLoteBanco.amostraGuias.map((g, i) => (
                        <TableRow key={`${g.numeroGuia}-${i}`}>
                          <TableCell className="py-1.5 text-xs font-mono">{g.numeroConta || "-"}</TableCell>
                          <TableCell className="py-1.5 text-xs font-mono">{g.numeroGuia}</TableCell>
                          <TableCell className="py-1.5 text-xs">{g.paciente}</TableCell>
                          <TableCell className="py-1.5 text-xs text-right">{g.totalItens}</TableCell>
                          <TableCell className="py-1.5 text-xs text-right font-medium">
                            {formatCurrency(g.valorTotal)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ============================================================
          1. PAINEL DE IMPORTAÇÃO DE LOTE XML AMBULATORIAL + REGRAS
         ============================================================ */}
      <div className="grid lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 border-t-4 border-t-indigo-600 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <Layers className="h-5 w-5 text-indigo-600" />
                Setor Faturamento Ambulatorial & PS — Importação de Lote XML
              </CardTitle>
              <Badge className="bg-indigo-100 text-indigo-800 border-indigo-300">
                Auto-Recepção em Lote • Sem digitação na Recepção
              </Badge>
            </div>
            <CardDescription>
              Importe o XML em modo de validação ou selecione explicitamente <strong>XML puro</strong>. XML puro registra guias <strong>Pendentes</strong>, sem comparativos e sem envio automático; mantém as verificações de documento, hospital, convênio e identidade. Para validar depois, reimporte em modo de validação.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleImportarLoteXml} className="space-y-4">
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <Label>Tipo do Lote *</Label>
                  <Select value={impTipoAtendimento} onValueChange={(value) => {
                    if (value === "ambulatorio_sadt" || value === "pronto_socorro") {
                      mudarFormulario(); setImpTipoAtendimento(value);
                      setUltimoResultadoImportacao(null);
                    }
                  }}>
                    <SelectTrigger className="w-full" aria-label="Tipo do Lote"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ambulatorio_sadt">Ambulatório / SADT</SelectItem>
                      <SelectItem value="pronto_socorro">Pronto Socorro / Urgência</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Hospital (Estabelecimento) *</Label>
                  <Select value={impHospitalId} onValueChange={value => { mudarFormulario(); setImpHospitalId(value); setImpConvenioId("auto"); setArquivoXmlLote(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Selecione o hospital..." />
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
                  <Label>Convênio</Label>
                  <Select value={impConvenioId} onValueChange={value => { mudarFormulario(); setImpConvenioId(value); }}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Detectar pelo Registro ANS..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">
                        Detectar automático pelo XML (Registro ANS)
                      </SelectItem>
                      {conveniosDoHospitalImportacao.map((c) => (
                        <SelectItem key={c.id} value={String(c.id)}>
                          {c.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Nº do Lote (Opcional, máximo 20 caracteres)</Label>
                  <Input
                    value={impNumeroLoteManual}
                    onChange={(e) => { mudarFormulario(); setImpNumeroLoteManual(e.target.value); }}
                    maxLength={20}
                    placeholder="Extraído automático do XML..."
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 items-end">
                <div className="space-y-1.5">
                  <Label>Arquivo XML do Lote Ambulatorial (Múltiplas Guias) *</Label>
                  <Input
                    ref={fileInputRef}
                    type="file"
                    accept=".xml,text/xml,application/xml"
                    onChange={(e) => { mudarFormulario(); setArquivoXmlLote(e.target.files?.[0] || null); }}
                    className="cursor-pointer"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Registro de envio assistido (sem transmissão automática)</Label>
                  <Select
                    value="manual"
                    onValueChange={() => {}}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="rpa_portal" disabled>
                        RPA Portal — indisponível
                      </SelectItem>
                      <SelectItem value="webservice_tiss" disabled>
                        Webservice TISS — indisponível
                      </SelectItem>
                      <SelectItem value="manual">
                        Protocolo Manual no Portal
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="rounded-lg border p-3.5 bg-indigo-50/50 dark:bg-indigo-950/20 space-y-2.5">
                <label className="flex items-start gap-2 text-sm font-medium cursor-pointer pb-2 border-b border-indigo-200/60 dark:border-indigo-800/50">
                  <input
                    type="checkbox"
                    checked={impEntradaPuraSemComparativos}
                    disabled={!!operacao}
                    onChange={(e) => { mudarFormulario(false); setImpEnviarDireto(false); setImpEntradaPuraSemComparativos(e.target.checked); }}
                    className="h-4 w-4 mt-0.5 rounded border-gray-300"
                  />
                  <span>
                    <strong>Entrada XML puro (sem comparativos):</strong> Dar entrada das guias no Faturamento como{" "}
                    <strong>Pendente</strong>, sem validar Tabela de Preços, Regras/Gabaritos ou Campos TISS e sem envio automático ao convênio
                  </span>
                </label>

                <div className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${impEntradaPuraSemComparativos ? "opacity-50" : ""}`}>
                  <label className={`flex items-center gap-2 text-sm font-medium ${impEntradaPuraSemComparativos ? "cursor-not-allowed" : "cursor-pointer"}`}>
                    <input
                      type="checkbox"
                      checked={!impEntradaPuraSemComparativos && impEnviarDireto}
                      disabled={impEntradaPuraSemComparativos}
                      onChange={(e) => { mudarFormulario(); setImpEnviarDireto(e.target.checked); }}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <span>
                      <strong>Envio assistido:</strong> Registrar em <strong>Enviado ao Convênio</strong> apenas após envio externo confirmado. Não transmite XML.
                    </span>
                  </label>

                  <label className={`flex items-center gap-2 text-xs text-muted-foreground ${impEntradaPuraSemComparativos ? "cursor-not-allowed" : "cursor-pointer"}`}>
                    <input
                      type="checkbox"
                      checked={!impEntradaPuraSemComparativos && impExigirSenhaSadt}
                      disabled={impEntradaPuraSemComparativos}
                      onChange={(e) => { mudarFormulario(); setImpExigirSenhaSadt(e.target.checked); }}
                      className="h-3.5 w-3.5 rounded border-gray-300"
                    />
                    Exigir senha de autorização em todas as guias SADT
                  </label>
                </div>
              </div>

              <p role="note" className="text-sm text-amber-800">{AVISO_ENVIO_PANEL}</p>
              {!impEntradaPuraSemComparativos && impEnviarDireto && <label className="flex gap-2 text-sm">
                <input type="checkbox" aria-label="Envio externo já realizado — importação" checked={confirmacaoImportacao}
                  onChange={e => setConfirmacaoImportacao(e.target.checked)} />
                Confirmo que já realizei o envio externo deste XML e informarei o protocolo real.
              </label>}
              <div className="space-y-1.5">
                <Label>Protocolo do envio externo (obrigatório para registrar envio assistido)</Label>
                <Input aria-label="Protocolo externo — importação" value={impProtocoloManual} onChange={e => setImpProtocoloManual(e.target.value)}
                  placeholder="Protocolo confirmado no portal do convênio" maxLength={120} />
                <p className="text-xs text-muted-foreground">XML limpo de PS pode ser recusado por fluxos legados restritos a SADT. Nenhum envio automático ou novo agendamento é executado por esta tela.</p>
              </div>
              <div className="flex justify-end gap-3">
                <Button
                  type="submit"
                  disabled={!!operacao}
                  className="gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6"
                >
                  <Upload className="h-4 w-4" />
                  {importarLoteMutation.isPending
                    ? impEntradaPuraSemComparativos
                      ? "Desmembrando Guias do XML..."
                      : "Desmembrando Guias e Validando Regras..."
                    : impEntradaPuraSemComparativos
                      ? "Importar XML Puro (Sem Comparativos)"
                      : "Importar Lote XML e Validar Regras do Convênio"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Card Lateral: Validador Triplo de Regras Ambulatoriais */}
        <Card className="border-t-4 border-t-emerald-600 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              Motor de Regras Ambulatorial (3 Camadas)
            </CardTitle>
            <CardDescription>
              {impEntradaPuraSemComparativos
                ? "XML puro selecionado: estas 3 camadas não serão executadas. Guias permanecem pendentes, sem liberação automática."
                : "Verificações executadas em modo de validação (não no XML puro):"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="p-2.5 rounded-lg border bg-muted/40 space-y-1">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  1
                </Badge>
                Tabela de Preços Contratual
              </div>
              <p className="text-muted-foreground">
                Compara o valor unitário cobrado em cada exame/procedimento/mat/med do XML com a tabela vigente do convênio.
              </p>
            </div>

            <div className="p-2.5 rounded-lg border bg-muted/40 space-y-1">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  2
                </Badge>
                Gabaritos e Regras de Cobrança
              </div>
              <p className="text-muted-foreground">
                Verifica itens obrigatórios faltantes, códigos incompatíveis/proibidos e limites de quantidade por procedimento.
              </p>
            </div>

            <div className="p-2.5 rounded-lg border bg-muted/40 space-y-1">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                  3
                </Badge>
                Campos Obrigatórios TISS
              </div>
              <p className="text-muted-foreground">
                Valida carteirinha do beneficiário, senha de autorização SADT, CRM/prestador executante e itens com valor zerado.
              </p>
            </div>

            {ultimoResultadoImportacao && (
              <div
                className={`p-3 rounded-lg border ${
                  ultimoResultadoImportacao.entradaPuraSemComparativos || (ultimoResultadoImportacao.guiasPendentes ?? 0) > 0
                    ? "bg-slate-50 border-slate-300 text-slate-900 dark:bg-slate-900/40 dark:text-slate-200"
                    : ultimoResultadoImportacao.guiasDivergentes > 0
                      ? "bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                      : "bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
                }`}
              >
                <div className="font-bold text-xs flex items-center justify-between">
                  <span>Último Lote: #{ultimoResultadoImportacao.numeroLote}</span>
                  <span>{formatCurrency(ultimoResultadoImportacao.valorTotalLote)}</span>
                </div>
                <div className="mt-1 text-[11px]">
                  Total: <strong>{ultimoResultadoImportacao.totalGuias} guias</strong> •{" "}
                  {ultimoResultadoImportacao.entradaPuraSemComparativos || (ultimoResultadoImportacao.guiasPendentes ?? 0) > 0 ? (
                    <span className="text-amber-700 dark:text-amber-300 font-semibold">
                      {ultimoResultadoImportacao.guiasPendentes ?? ultimoResultadoImportacao.totalGuias} pendentes (XML puro)
                    </span>
                  ) : (
                    <>
                      <span className="text-emerald-700 font-semibold">
                        {ultimoResultadoImportacao.guiasConformes} OK
                      </span>{" "}
                      •{" "}
                      <span className="text-red-600 font-semibold">
                        {ultimoResultadoImportacao.guiasDivergentes} c/ divergência
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ============================================================
          2. SELETOR DE LOTES AMBULATORIAIS IMPORTADOS
         ============================================================ */}
      <Card className="shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4 text-indigo-600" />
                Lotes XML Ambulatoriais na Esteira ({resumoLotesData?.totalLotes || 0} lotes •{" "}
                {resumoLotesData?.totalGuiasGeral || 0} guias •{" "}
                {formatCurrency(resumoLotesData?.valorTotalGeral || 0)})
              </CardTitle>
              <CardDescription>
                Clique em um lote para filtrar suas guias ou liberar o lote inteiro para Envio ao Convênio.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-md border p-0.5 bg-muted/40" aria-label="Filtro de tipo de atendimento">
                {([['todos', 'Todos'], ['ambulatorio_sadt', 'SADT / Exames'], ['pronto_socorro', 'Pronto Socorro (PS)']] as const).map(([tipo, label]) => (
                  <Button key={tipo} type="button" size="sm" variant={filtroTipoAtendimento === tipo ? "default" : "ghost"}
                    aria-pressed={filtroTipoAtendimento === tipo} onClick={() => { invalidarContexto(); setFiltroTipoAtendimento(tipo); }}>{label}</Button>
                ))}
              </div>
              {loteSelecionado !== "todos" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    invalidarContexto(); setLoteSelecionado("todos");
                    setIdentidadeLoteSelecionado(null);
                    setGuiasSelecionadas([]);
                  }}
                >
                  Mostrar Todos os Lotes
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={recarregarTudoAmbulatorial}
                className="gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Atualizar
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {!fresca("lotes") && <p role="status" className="mb-3 text-sm">{lotesQuery.isError ? "Falha ao atualizar lotes; ações bloqueadas." : "Atualizando lotes; ações bloqueadas até leitura atual."}</p>}
          {loadingLotes ? (
            <div className="text-sm text-muted-foreground py-4 text-center">
              Carregando lotes ambulatoriais...
            </div>
          ) : lotes.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              Nenhum lote ambulatorial importado ainda para este filtro. Use o painel acima para importar um arquivo XML com múltiplas guias.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {lotes.map((lote: any) => {
                const identidade = {
                  hospitalEstabelecimentoId: lote.hospitalEstabelecimentoId,
                  convenioId: lote.convenioId,
                  numeroLote: lote.numeroLote,
                  competencia: lote.competencia,
                  arquivoXmlFinalId: lote.arquivoXmlFinalId,
                  tipoAtendimento: lote.tipoAtendimento,
                };
                const identidadeSegura = identidadeLotePanelValida(identidade);
                const chave = JSON.stringify(identidade);
                const selecionado = chave === JSON.stringify(identidadeLoteSelecionado);
                const temErro = lote.guiasDivergentes > 0 || lote.guiasInelegiveis > 0;
                const jaEnviado = lote.statusLote === "enviado_convenio";

                return (
                  <div
                    key={chave}
                    onClick={() => {
                      if (!fresca("lotes") || !identidadeSegura) {
                        toast.error("Lote sem identidade XML segura. Revise a vinculação antes de operar.");
                        return;
                      }
                      invalidarContexto(); setLoteSelecionado(
                        selecionado ? "todos" : String(lote.numeroLote)
                      );
                      setIdentidadeLoteSelecionado(selecionado ? null : identidade);
                      setGuiasSelecionadas([]);
                      if (lote.guiasDivergentes > 0) {
                        setFiltroConformidade("divergentes");
                      } else {
                        setFiltroConformidade("todas");
                      }
                    }}
                    className={`cursor-pointer rounded-xl border p-3.5 transition-all hover:shadow-md ${
                      selecionado
                        ? "ring-2 ring-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/30"
                        : "bg-card"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-sm flex items-center gap-1.5">
                          <span>Lote #{lote.numeroLote}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {lote.tipoAtendimento === "pronto_socorro" ? "PS" : "SADT"}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground truncate max-w-[190px]">
                          {lote.convenioNome} • {lote.hospitalNome}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {lote.competencia || "Snapshot indisponível"} • XML #{lote.arquivoXmlFinalId || "-"}
                        </div>
                      </div>
                      {jaEnviado ? (
                        <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px]">
                          Enviado
                        </Badge>
                      ) : temErro ? (
                        <Badge variant="destructive" className="text-[10px]">
                          {lote.guiasDivergentes > 0 ? `${lote.guiasDivergentes} c/ Erro` : "Pendente"}
                        </Badge>
                      ) : (
                        <Badge className="bg-blue-100 text-blue-800 border-blue-300 text-[10px]">
                          100% OK
                        </Badge>
                      )}
                    </div>

                    <div className="mt-3 flex items-baseline justify-between">
                      <span className="text-lg font-extrabold">
                        {lote.totalGuias} guia(s)
                      </span>
                      <span className="text-xs font-semibold text-foreground">
                        {formatCurrency(lote.valorTotalLote)}
                      </span>
                    </div>

                    <div className="mt-2 pt-2 border-t flex items-center justify-between text-[11px]">
                      <span className="text-emerald-700 font-medium">
                        ✓ {lote.guiasConformes + lote.guiasRevisadas} conformes
                      </span>
                      <span
                        className={
                          lote.guiasDivergentes > 0
                            ? "text-red-600 font-bold"
                            : temErro && !jaEnviado
                              ? "text-amber-700 font-semibold"
                              : "text-muted-foreground"
                        }
                      >
                        {lote.guiasDivergentes === 0 && lote.guiasInelegiveis > 0 && !jaEnviado
                          ? `${lote.guiasInelegiveis} inelegível(is) para envio`
                          : `⚠ ${lote.guiasDivergentes} divergentes`}
                      </span>
                    </div>

                    {!jaEnviado && !temErro && (
                      <div className="mt-2.5 pt-2 border-t">
                        <Button
                          size="sm"
                          className="w-full h-7 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                          disabled={operacaoNesteContexto || !fresca("lotes") || !identidadeSegura}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAbrirEnvioLote(identidade);
                          }}
                        >
                          <Send className="h-3 w-3" />
                          Registrar envio assistido do lote
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ============================================================
          3. TABELA DE GUIAS AMBULATORIAIS (CONTAS SEPARADAS POR PACIENTE)
         ============================================================ */}
      <Card className="shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <CardTitle className="text-lg flex items-center gap-2">
                Guias Ambulatoriais Desmembradas
                {loteSelecionado !== "todos" && (
                  <Badge className="bg-indigo-100 text-indigo-800 border-indigo-300">
                    Filtrado: Lote #{loteSelecionado}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription>
                Cada guia do XML é uma conta individual na esteira. Se houver divergência nas regras do convênio, corrija/reimporte o XML ou justifique para liberar o envio.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant={filtroConformidade === "todas" ? "default" : "outline"}
                onClick={() => { invalidarContexto(); setFiltroConformidade("todas"); }}
                className="h-8 text-xs"
              >
                Todas ({guiasData?.total || 0})
              </Button>
              <Button
                size="sm"
                variant={filtroConformidade === "pendentes" ? "default" : "outline"}
                onClick={() => { invalidarContexto(); setFiltroConformidade("pendentes"); }}
                className="h-8 text-xs"
              >
                Pendentes
              </Button>
              <Button
                size="sm"
                variant={
                  filtroConformidade === "divergentes" ? "destructive" : "outline"
                }
                onClick={() => { invalidarContexto(); setFiltroConformidade("divergentes"); }}
                className="h-8 text-xs gap-1"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Apenas com Divergência ({resumoLotesData?.totalGuiasDivergentesGeral || 0})
              </Button>
              <Button
                size="sm"
                variant={filtroConformidade === "conformes" ? "default" : "outline"}
                onClick={() => { invalidarContexto(); setFiltroConformidade("conformes"); }}
                className="h-8 text-xs"
              >
                100% Conformes
              </Button>
              <Button
                size="sm"
                variant={filtroConformidade === "revisadas" ? "default" : "outline"}
                onClick={() => { invalidarContexto(); setFiltroConformidade("revisadas"); }}
                className="h-8 text-xs"
              >
                Revisadas / Justificadas
              </Button>
              <Button
                size="sm"
                variant={filtroConformidade === "enviadas" ? "default" : "outline"}
                onClick={() => { invalidarContexto(); setFiltroConformidade("enviadas"); }}
                className="h-8 text-xs"
              >
                Enviadas ao Convênio ({resumoLotesData?.totalGuiasEnviadasGeral || 0})
              </Button>
            </div>
          </div>

          {/* Barra de Busca e Ações em Massa */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3">
            <div className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
              <Input
                value={buscaGuia}
                onChange={(e) => { invalidarContexto(); setBuscaGuia(e.target.value); }}
                placeholder="Buscar por paciente, nº da guia, lote ou convênio..."
                className="pl-9 h-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {guiasDivergentesVisiveis.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 text-xs gap-1.5 border-amber-400 text-amber-800 hover:bg-amber-50"
                  disabled={!fresca("guias") || operacaoNesteContexto}
                  onClick={() =>
                    handleAbrirJustificativa(
                      guiasDivergentesVisiveis.map((g: any) => g.id)
                    )
                  }
                >
                  <CheckCheck className="h-4 w-4" />
                  Justificar Todas as {guiasDivergentesVisiveis.length} Divergente(s) e Liberar Lote
                </Button>
              )}

              {guiasSelecionadas.length > 0 && (
                <Button
                  size="sm"
                  className="h-9 text-xs gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white"
                  disabled={!fresca("guias") || operacaoNesteContexto}
                  onClick={() => handleAbrirJustificativa(guiasSelecionadas)}
                >
                  <Sparkles className="h-4 w-4" />
                  Justificar / Liberar Selecionadas ({guiasSelecionadas.length})
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <label className="mb-3 flex flex-wrap items-center gap-2 text-xs font-semibold">
            Modo de leitura da listagem
            <select className="rounded border bg-background p-2 text-foreground"
              value={leituraAvisoContratual ? "aviso_contratual" : "xml_puro"}
              onChange={event => { invalidarContexto(); setAvisoContratual({ chave: chaveAvisoContratual, ativo: event.target.value === "aviso_contratual" }); }}>
              <option value="xml_puro">XML puro (sem comparativo)</option>
              <option value="aviso_contratual">XML x Contrato (apenas aviso)</option>
            </select>
          </label>
          {leituraAvisoContratual && <p className="mb-3 text-xs text-muted-foreground">
            Aviso somente leitura, por guia e snapshot XML vigente; não retém, justifica, libera nem altera as regras da esteira.
          </p>}
          {leituraAvisoContratual && erroGuias && <p role="status" className="mb-3 text-xs">
            Comparativo indisponível. Nenhuma ausência de divergência pode ser inferida.
          </p>}
          {!fresca("guias") && <p role="status" className="mb-3 text-sm">{erroGuias ? "Falha ao atualizar guias; ações bloqueadas." : "Atualizando guias; seleção e ações bloqueadas."}</p>}
          {loadingGuias ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Carregando guias ambulatoriais...
            </div>
          ) : guias.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground border rounded-lg">
              Nenhuma guia ambulatorial encontrada para os filtros selecionados.
            </div>
          ) : (
            <div className="rounded-lg border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        checked={
                          guiasDivergentesVisiveis.length > 0 &&
                          guiasDivergentesVisiveis.every((g: any) => guiasSelecionadas.includes(g.id))
                        }
                        aria-label="Selecionar todas as divergentes" disabled={!fresca("guias") || operacaoNesteContexto}
                        onChange={(e) => {
                          if (!fresca("guias")) return;
                          if (e.target.checked) {
                            setGuiasSelecionadas(guiasDivergentesVisiveis.map((g: any) => g.id));
                          } else {
                            setGuiasSelecionadas([]);
                          }
                        }}
                        className="h-4 w-4 rounded border-gray-300"
                      />
                    </TableHead>
                    <TableHead>Lote / Guia</TableHead>
                    <TableHead>Paciente</TableHead>
                    <TableHead>Hospital / Convênio</TableHead>
                    <TableHead className="text-right">Itens / Valor</TableHead>
                    <TableHead>Comparativo Regras do Convênio</TableHead>
                    <TableHead>Status na Esteira</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {guias.map((g: any) => {
                    const isDivergente = g.statusAuditoriaRegras === "divergente";
                    const isRevisado = g.statusAuditoriaRegras === "revisado";
                    const isPendente = g.statusAuditoriaRegras === "pendente";
                    const isEnviado = g.setorAtual === "enviado_convenio";
                    const checked = guiasSelecionadas.includes(g.id);
                    const linkItens = montarLinkItensAmbulatoriais(g);

                    return (
                      <TableRow
                        key={g.id}
                        className={
                          isDivergente
                            ? "bg-red-50/40 dark:bg-red-950/20"
                            : isEnviado
                              ? "bg-emerald-50/20 dark:bg-emerald-950/10"
                              : ""
                        }
                      >
                        <TableCell>
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={`Selecionar guia ${g.id}`}
                            disabled={!fresca("guias") || operacaoNesteContexto || !guiasDivergentesVisiveis.some((guia: any) => guia.id === g.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setGuiasSelecionadas([...new Set([...guiasSelecionadas, g.id])]);
                              } else {
                                setGuiasSelecionadas(guiasSelecionadas.filter(id => id !== g.id));
                              }
                            }}
                            className="h-4 w-4 rounded border-gray-300"
                          />
                        </TableCell>

                        <TableCell>
                          <div className="font-bold text-xs text-indigo-700 dark:text-indigo-400">
                            Lote #{g.numeroLote || "-"}
                          </div>
                          <div className="font-mono text-xs font-semibold">
                            Guia: {g.numeroGuia || g.numeroContaHospital || "-"}
                            <Badge variant="outline" className={g.tipoAtendimento === "pronto_socorro" ? "ml-2 text-amber-800 bg-amber-50" : "ml-2 text-indigo-800 bg-indigo-50"}>
                              {g.tipoAtendimento === "pronto_socorro" ? "PS" : "SADT"}
                            </Badge>
                          </div>
                          {g.senhaAutorizacao && (
                            <div className="text-[11px] text-muted-foreground">
                              Senha: {g.senhaAutorizacao}
                            </div>
                          )}
                        </TableCell>

                        <TableCell>
                          <div className="font-semibold text-sm">{g.nomePaciente}</div>
                          <div className="text-[11px] text-muted-foreground">
                            Atend: {formatDateStr(g.dataEntrada)} • Faturista:{" "}
                            {g.faturistaNome || "-"}
                          </div>
                        </TableCell>

                        <TableCell>
                          <div className="text-xs font-semibold">{g.convenioNome}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {g.hospitalNome}
                          </div>
                        </TableCell>

                        <TableCell className="text-right">
                          <div className="font-bold text-sm">
                            {formatCurrency(
                              g.valorRegraAuditoria ?? g.valorFaturadoFinal ?? g.valorFaturadoInicial
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {g.totalItensXml || 0} item(ns)
                          </div>
                        </TableCell>

                        <TableCell className="max-w-xs">
                          {isDivergente ? (
                            <div className="space-y-1">
                              <Badge variant="destructive" className="gap-1 text-[10px]">
                                <ShieldAlert className="h-3 w-3" />
                                {g.totalDivergenciasRegras || 1} Divergência(s) nas Regras
                              </Badge>
                              {g.ultimoMotivoRetorno && (
                                <p className="text-[11px] text-red-700 dark:text-red-300 leading-snug line-clamp-2">
                                  {g.ultimoMotivoRetorno}
                                </p>
                              )}
                            </div>
                          ) : isRevisado ? (
                            <div className="space-y-1">
                              <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px]">
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Revisada / Justificada
                              </Badge>
                              {g.observacoes && (
                                <p className="text-[11px] text-muted-foreground line-clamp-1">
                                  {g.observacoes}
                                </p>
                              )}
                            </div>
                          ) : isPendente ? (
                            <Badge variant="outline" className="border-slate-400 text-slate-700 bg-slate-50 text-[10px]">
                              Pendente — não validada
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[10px]">
                              <CheckCircle2 className="h-3 w-3 mr-1" />
                              100% Conforme Regras
                            </Badge>
                          )}
                          {leituraAvisoContratual && <CobrancaContratualResumoAviso
                            resumo={erroGuias ? undefined : g.avisoContratual} carregando={consultandoGuias} />}
                        </TableCell>

                        <TableCell>
                          {isEnviado ? (
                            <div className="space-y-0.5">
                              <Badge className="bg-emerald-600 text-white text-[10px]">
                                Enviado ao Convênio
                              </Badge>
                              {g.protocoloEnvioConvenio && (
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  {g.protocoloEnvioConvenio}
                                </div>
                              )}
                            </div>
                          ) : isDivergente ? (
                            <Badge
                              variant="outline"
                              className="border-red-400 text-red-700 bg-red-50 text-[10px]"
                            >
                              Retida no Faturamento (Erro)
                            </Badge>
                          ) : isPendente ? (
                            <Badge
                              variant="outline"
                              className="border-amber-400 text-amber-800 bg-amber-50 text-[10px]"
                            >
                              Em Faturamento (Pendente)
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="border-blue-400 text-blue-700 bg-blue-50 text-[10px]"
                            >
                              Pronta p/ Envio
                            </Badge>
                          )}
                        </TableCell>

                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs gap-1"
                              disabled={!fresca("guias") || !linkItens}
                              title={linkItens ? "Abrir itens deste XML" : "Identidade da guia indisponível. Atualize a listagem."}
                              onClick={() => {
                                if (fresca("guias") && linkItens) setLocation(linkItens);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Itens
                            </Button>

                            {guiasDivergentesVisiveis.some((guia: any) => guia.id === g.id) && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-xs border-amber-400 text-amber-800 hover:bg-amber-50"
                                disabled={!fresca("guias") || operacaoNesteContexto}
                                onClick={() => handleAbrirJustificativa([g.id])}
                              >
                                Justificar / Liberar
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ============================================================
          MODAL: JUSTIFICAR DIVERGÊNCIA AMBULATORIAL E LIBERAR ENVIO
         ============================================================ */}
      <Dialog open={modalJustificativaOpen} onOpenChange={open => { if (!open) fecharJustificativa(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-indigo-600" />
              Justificar Divergência e Liberar ({contasAlvoJustificativa.length} guia(s))
            </DialogTitle>
            <DialogDescription>
              Use quando a divergência apontada pelo motor de regras possui respaldo contratual ou autorização especial. Caso seja um erro real de digitação, corrija no sistema do hospital e reimporte o XML do lote.
            </DialogDescription>
          </DialogHeader>

          <p role="note" className="text-sm text-amber-800">{AVISO_ENVIO_PANEL}</p>
          {!justificativaAtual() && <p role="status">Leitura/contexto/versão mudou. Reabra o modal para revisar; o texto não foi apagado.</p>}
          <div className="text-xs break-all">{guiasAlvoJustificativa.map(g => <p key={g.id}>Guia #{g.id} · Hospital #{g.hospitalEstabelecimentoId} · Convênio #{g.convenioId} · Lote {g.numeroLote} · XML #{g.arquivoXmlFinalId} · Resumo #{g.contaConvenioResumoId} · Versão {g.expectedVersion}</p>)}</div>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Justificativa Técnica / Contratual *</Label>
              <Textarea
                rows={3}
                value={textoJustificativa}
                onChange={(e) => setTextoJustificativa(e.target.value)}
                placeholder="Ex: Valor negociado em aditivo contratual / Atendimento de urgência dispensado de senha prévia..."
              />
            </div>

            <div className="rounded-lg border p-3 bg-muted/40 space-y-3">
              <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={enviarAposJustificar}
                  onChange={(e) => { setConfirmacaoJustificativa(false); setProtocoloLiberacao(""); setEnviarAposJustificar(e.target.checked); }}
                  className="h-4 w-4 rounded border-gray-300"
                />
                Registrar envio assistido da(s) guia(s) após confirmação externa (não transmite XML)
              </label>

              {enviarAposJustificar && <label className="flex gap-2 text-sm"><input type="checkbox"
                aria-label="Envio externo já realizado — justificativa" checked={confirmacaoJustificativa}
                onChange={e => setConfirmacaoJustificativa(e.target.checked)} />Confirmo o envio externo já realizado destas guias.</label>}
              {guiasAlvoJustificativa.some(g => g.exigeAuditoriaExterna) && <p className="text-xs text-amber-800">Revisão invalida aprovação anterior: justifique sem envio e obtenha nova aprovação externa antes de enviar.</p>}
              {enviarAposJustificar && (
                <div className="space-y-1.5">
                  <Label className="text-xs">
                    Protocolo do envio externo (obrigatório para registrar envio assistido)
                  </Label>
                  <Input
                    aria-label="Protocolo externo — justificativa" maxLength={120}
                    value={protocoloLiberacao}
                    onChange={(e) => setProtocoloLiberacao(e.target.value)}
                    placeholder="Protocolo real recebido no envio externo"
                    className="h-8 text-xs"
                  />
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={fecharJustificativa}
            >
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarJustificativa}
              disabled={!!operacao || !justificativaAtual() || textoJustificativa.trim().length < 3 || !dadosEnvioManualPanel(enviarAposJustificar, confirmacaoJustificativa, protocoloLiberacao) || (enviarAposJustificar && guiasAlvoJustificativa.some(g => g.exigeAuditoriaExterna))}
              className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
            >
              <Send className="h-4 w-4" />
              {justificarMutation.isPending
                ? "Processando..."
                : enviarAposJustificar
                  ? "Confirmar Revisão e Registrar Envio Manual"
                  : "Confirmar Revisão"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!loteAlvoEnvio} onOpenChange={open => { if (!open) fecharEnvioLote(); }}>
        <DialogContent className="max-w-lg"><DialogHeader><DialogTitle>Registrar envio manual do lote</DialogTitle>
          <DialogDescription>Confira a identidade do XML e declare somente o envio já realizado externamente.</DialogDescription></DialogHeader>
          <p role="note" className="text-sm text-amber-800">{AVISO_ENVIO_PANEL}</p>
          <p className="text-xs">Hospital #{loteAlvoEnvio?.hospitalEstabelecimentoId} · Convênio #{loteAlvoEnvio?.convenioId} · Lote {loteAlvoEnvio?.numeroLote} · {loteAlvoEnvio?.tipoAtendimento} · Competência {loteAlvoEnvio?.competencia} · XML #{loteAlvoEnvio?.arquivoXmlFinalId}</p>
          {!origemValida(origemEnvio) && <p role="status">Leitura ou contexto mudou. Reabra e revise este lote antes de confirmar.</p>}
          <p className="text-sm">Método: manual — envio realizado fora desta tela.</p>
          <label className="flex gap-2 text-sm"><input type="checkbox" aria-label="Envio externo já realizado — lote" checked={confirmacaoLote}
            onChange={e => setConfirmacaoLote(e.target.checked)} />Confirmo que já realizei o envio externo deste lote.</label>
          <Input aria-label="Protocolo externo — lote" value={protocoloLote} onChange={e => setProtocoloLote(e.target.value)} maxLength={120} placeholder="Protocolo real recebido no envio externo" />
          <DialogFooter><Button variant="outline" onClick={fecharEnvioLote}>Cancelar</Button>
            <Button onClick={handleConfirmarEnvioLote} disabled={!!operacao || !origemValida(origemEnvio) || !dadosEnvioManualPanel(true, confirmacaoLote, protocoloLote)}>Confirmar Registro Manual do Lote</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

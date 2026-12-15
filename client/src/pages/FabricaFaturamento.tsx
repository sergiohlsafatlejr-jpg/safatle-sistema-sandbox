import { useState, useMemo, useRef, useEffect } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { useAuth } from "@/_core/hooks/useAuth";

import { FabricaBuscaBancoState } from "@/lib/fabricaBuscaBancoState";
import { FabricaVinculoBancoState } from "@/lib/fabricaVinculoBancoState";
import { identidadeBuscaRecepcao, podeImportarItensBuscaRecepcao } from "@/lib/fabricaRecepcaoManual";

import FabricaPainelTvModal from "@/components/faturamento/FabricaPainelTvModal";
import FabricaReuniaoMatinalPanel from "@/components/faturamento/FabricaReuniaoMatinalPanel";
import PainelLotesSadtLimpeza, {
  type AcaoLinhaSadtLimpeza,
  type FiltroLoteSadtLimpezaAtivo,
} from "@/components/faturamento/PainelLotesSadtLimpeza";
import PainelLotesInternacaoLimpeza, {
  type AcaoLinhaInternacaoLimpeza,
  type FiltroLoteInternacaoLimpezaAtivo,
} from "@/components/faturamento/PainelLotesInternacaoLimpeza";
import ModalLoteInternacaoFaturamento from "@/components/faturamento/ModalLoteInternacaoFaturamento";

import {
  criarEscopoPainelTv,
  dadosConsultaPainelTv,
  descreverAmostraPainelTv,
  LIMITE_AMOSTRA_SETOR,
  LIMITE_AMOSTRA_TV,
  mensagemEstadoPainelTv,
} from "@/lib/fabricaPainelTvDados";
import { caminhoContaFabricaImportada, caminhoContaFabricaBancoCliente } from "@/lib/fabricaContaDestino";
import {
  calcularAlertasPrazoContaFabrica,
  PRAZO_FATURAMENTO_SAFATLE_HORAS,
  PRAZO_VENCIMENTO_GUIA_DIAS,
} from "@/lib/fabricaPrazosAlertas";
import { avaliarCicloFechamentoConta } from "@/lib/fabricaCicloFechamento";
import { Database, Layers, Tv, Zap } from "lucide-react";
import { podeAcessarSetorVisivelFabrica, resolverAcessoFabrica, resolverAbaFabrica, resolverSelecaoSetorFabrica } from "@/lib/fabricaSetoresVisiveis";
import type { SetorConsultaFabrica } from "@shared/fabricaSetores";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { Progress } from "@/components/ui/progress";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { useLocation, useSearch } from "wouter";
import * as XLSX from "xlsx";
import {
  Factory,
  Inbox,
  FileText,
  ClipboardCheck,
  Stethoscope,
  Sparkles,
  Send,
  Gavel,
  Plus,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ArrowRight,
  RotateCcw,
  Search,
  Building2,
  UserCheck,
  UserPlus,
  UserMinus,
  ShieldCheck,
  BarChart3,
  Target,
  ShieldAlert,
  Timer,
  Download,
  Eye,
  Play,
  Bot,
  Trash2,
  RefreshCw,
  CalendarDays,
  Link2,
} from "lucide-react";

type SetorFabrica = SetorConsultaFabrica;

const SETORES_CONFIG: Array<{
  id: SetorFabrica;
  numero: number;
  nome: string;
  curto: string;
  descricao: string;
  corBadge: string;
  corBorda: string;
  icon: any;
}> = [
  {
    id: "recepcao",
    numero: 1,
    nome: "1. Recepção de Contas",
    curto: "Recepção",
    descricao: "Cadastro inicial das contas entregues pelos hospitais",
    corBadge: "bg-slate-100 text-slate-800 border-slate-300",
    corBorda: "border-t-slate-500",
    icon: Inbox,
  },
  {
    id: "faturamento",
    numero: 2,
    nome: "2. Setor de Faturamento",
    curto: "Faturamento",
    descricao: "Lançamento no ERP do hospital e importação do XML",
    corBadge: "bg-blue-100 text-blue-800 border-blue-300",
    corBorda: "border-t-blue-600",
    icon: FileText,
  },
  {
    id: "auditoria_interna",
    numero: 3,
    nome: "3. Auditoria Interna",
    curto: "Aud. Interna",
    descricao: "Comparativo automático de regras/gabaritos e revisão interna",
    corBadge: "bg-amber-100 text-amber-800 border-amber-300",
    corBorda: "border-t-amber-500",
    icon: ClipboardCheck,
  },
  {
    id: "auditoria_externa",
    numero: 4,
    nome: "4. Auditoria Externa",
    curto: "Aud. Externa",
    descricao: "Auditoria médica e de enfermagem externa",
    corBadge: "bg-purple-100 text-purple-800 border-purple-300",
    corBorda: "border-t-purple-600",
    icon: Stethoscope,
  },
  {
    id: "limpeza_prontuario",
    numero: 5,
    nome: "5. Limpeza de Prontuários",
    curto: "Limpeza / Envio",
    descricao: "Limpeza pós-auditoria, XML final e envio automático ao convênio",
    corBadge: "bg-cyan-100 text-cyan-800 border-cyan-300",
    corBorda: "border-t-cyan-600",
    icon: Sparkles,
  },
  {
    id: "enviado_convenio",
    numero: 6,
    nome: "6. Enviado / Recursos",
    curto: "Enviado / Recursos",
    descricao: "Protocoladas no convênio, conciliação e recurso de glosa",
    corBadge: "bg-emerald-100 text-emerald-800 border-emerald-300",
    corBorda: "border-t-emerald-600",
    icon: Gavel,
  },
];

const TIPO_ATENDIMENTO_LABELS: Record<string, string> = {
  internacao: "Internação",
  pronto_socorro: "Pronto Socorro / Urgência",
  ambulatorio_sadt: "Ambulatório / SADT",
  hospital_dia: "Hospital Dia",
  cirurgico: "Cirúrgico",
};

const TIPO_ERRO_LABELS: Record<string, string> = {
  regra_gabarito: "Divergência de Regra / Gabarito",
  item_faltante: "Item Faltante na Conta",
  quantidade_divergente: "Quantidade Divergente",
  preco_divergente: "Preço / Tabela Divergente",
  falha_prontuario: "Falha / Falta de Documento em Prontuário",
  dados_cadastrais: "Erro de Dados Cadastrais / Guia",
  autorizacao_senha: "Erro de Senha / Autorização",
  outro: "Outro Erro Operacional",
};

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

export default function FabricaFaturamento() {
  const utils = typeof trpc.useUtils === "function" ? trpc.useUtils() : null;
  const { user } = useAuth();
  const invalidarCachesPermissoesEquipe = () => {
    if (typeof utils?.permissoes?.invalidate === "function") {
      void utils.permissoes.invalidate().catch(() => {});
    }
    if (typeof utils?.fabricaFaturamento?.dadosAuxiliares?.invalidate === "function") {
      void utils.fabricaFaturamento.dadosAuxiliares.invalidate().catch(() => {});
    }
  };
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const urlParams = new URLSearchParams(searchString);
  const abaInicial = urlParams.get("aba") || "esteira";

  const [abaSolicitada, setAbaPrincipal] = useState<string>(abaInicial);
  const [setorSolicitado, setSetorSelecionado] = useState<string>(
    urlParams.get("setor") || "faturamento"
  );

  // Filtros da Esteira
  const [hospitalFiltro, setHospitalFiltro] = useState<string>("todos");
  const [convenioFiltro, setConvenioFiltro] = useState<string>("todos");
  const [statusFiltro, setStatusFiltro] = useState<string>("todos");
  const [faturistaFiltro, setFaturistaFiltro] = useState<string>("todos");
  const [filtroFilaRapida, setFiltroFilaRapida] = useState<
    "todas" | "minhas" | "fila_geral" | "devolvidas" | "guia_vencida_25d" | "sla_60h_estourado" | "fecha_3d" | "represadas_hospital" | "represadas_safatle"
  >("todas");
  const [buscaTexto, setBuscaTexto] = useState<string>("");
  const [competenciaEsteiraFiltro, setCompetenciaEsteiraFiltro] = useState<string>("todas");
  const [selecionadas, setSelecionadas] = useState<number[]>([]);

  // Formulário 1 - Cadastro Inicial na Recepção de Contas
  const hojeStr = new Date().toISOString().slice(0, 10);
  const [recHospitalId, setRecHospitalId] = useState<string>("");
  const [recConvenioId, setRecConvenioId] = useState<string>("");
  const [recNomePaciente, setRecNomePaciente] = useState<string>("");
  const [mostrarSugestoesPaciente, setMostrarSugestoesPaciente] = useState<boolean>(false);
  const [recNumeroAtendimento, setRecNumeroAtendimento] = useState<string>("");
  const [recNumeroGuia, setRecNumeroGuia] = useState<string>("");
  const [recNumeroContaHospital, setRecNumeroContaHospital] = useState<string>("");
  const [recConvenioNomeBanco, setRecConvenioNomeBanco] = useState<string>("");
  const [recSincronizarItensDoBanco, setRecSincronizarItensDoBanco] = useState<boolean>(false);
  const [previewBuscaBanco, setPreviewBuscaBanco] = useState<any | null>(null);
  const identidadePreviewBanco = useRef<string | null>(null);
  const buscaBancoState = useRef(new FabricaBuscaBancoState());
  const tentativasSyncBanco = useRef(new Map<number, { version: string; key: string; contaAlvo?: string }>());
  const [modalVincularContaBancoOpen, setModalVincularContaBancoOpen] = useState(false);
  const [contaAlvoVinculoBanco, setContaAlvoVinculoBanco] = useState<any | null>(null);
  const [numeroContaVinculoInput, setNumeroContaVinculoInput] = useState("");
  const [previewVinculoBanco, setPreviewVinculoBanco] = useState<any | null>(null);
  const [erroVinculoBanco, setErroVinculoBanco] = useState<string | null>(null);
  const vinculoBancoState = useRef(new FabricaVinculoBancoState());
  const [consultaVinculoPendente, setConsultaVinculoPendente] = useState(false);
  const [syncVinculoPendente, setSyncVinculoPendente] = useState(false);
  const invalidarOperacaoVinculoBanco = () => {
    vinculoBancoState.current.invalidate();
    setConsultaVinculoPendente(false);
    setSyncVinculoPendente(false);
    setPreviewVinculoBanco(null);
    setErroVinculoBanco(null);
  };
  const fecharModalVincularContaBanco = () => {
    vinculoBancoState.current.close();
    invalidarOperacaoVinculoBanco();
    setModalVincularContaBancoOpen(false);
    setContaAlvoVinculoBanco(null);
    setNumeroContaVinculoInput("");
  };
  const [recTipoAtendimento, setRecTipoAtendimento] = useState<
    "internacao" | "pronto_socorro" | "ambulatorio_sadt" | "hospital_dia" | "cirurgico"
  >("internacao");
  const [recDataEntrada, setRecDataEntrada] = useState<string>(hojeStr);
  const [recDataAlta, setRecDataAlta] = useState<string>(hojeStr);
  const [recDataRecebimento, setRecDataRecebimento] = useState<string>(hojeStr);
  const [recObservacoes, setRecObservacoes] = useState<string>("");
  const [recEncaminharDireto, setRecEncaminharDireto] = useState<boolean>(true);
  const [recFaturistaId, setRecFaturistaId] = useState<string>("fila_geral");
  const [manterDadosFixos, setManterDadosFixos] = useState<boolean>(false);

  const identidadeAtualRecepcao = identidadeBuscaRecepcao({
    hospitalId: recHospitalId,
    numeroContaHospital: recNumeroContaHospital,
    numeroGuia: recNumeroGuia,
    numeroAtendimento: recNumeroAtendimento,
    nomePaciente: recNomePaciente,
    convenioId: recConvenioId,
    convenioNome: recConvenioNomeBanco,
    tipoAtendimento: recTipoAtendimento,
    dataEntrada: recDataEntrada,
    dataAlta: recDataAlta,
    dataRecebimento: recDataRecebimento,
  });
  const previewBancoAtualValido = podeImportarItensBuscaRecepcao(
    true, previewBuscaBanco, identidadePreviewBanco.current, identidadeAtualRecepcao,
  );

  const invalidarBuscaBanco = () => {
    buscaBancoState.current.invalidate();
    identidadePreviewBanco.current = null;
    setRecSincronizarItensDoBanco(false);
    setPreviewBuscaBanco(null);
  };
  const limparDadosDependentesRecepcao = () => {
    setRecNomePaciente("");
    setMostrarSugestoesPaciente(false);
    setRecConvenioId("");
    setRecConvenioNomeBanco("");
    setRecNumeroAtendimento("");
    setRecNumeroGuia("");
    setRecDataEntrada("");
    setRecDataAlta("");
    setRecTipoAtendimento("internacao");
    setRecObservacoes("");
  };
  const alterarHospitalRecepcao = (hospitalId: string) => {
    invalidarBuscaBanco();
    limparDadosDependentesRecepcao();
    setRecNumeroContaHospital("");
    setRecHospitalId(hospitalId);
  };
  const alterarNumeroContaRecepcao = (numeroConta: string) => {
    invalidarBuscaBanco();
    limparDadosDependentesRecepcao();
    setRecNumeroContaHospital(numeroConta);
  };
  useEffect(() => () => buscaBancoState.current.invalidate(), []);

  // Modal de Importação de XML na Conta (Setor 2: Faturamento, Setor 3: Aud. Interna e Setor 5: Limpeza)
  const [modalXmlOpen, setModalXmlOpen] = useState(false);
  const [contaAlvoXml, setContaAlvoXml] = useState<any | null>(null);
  const [etapaXml, setEtapaXml] = useState<"faturamento" | "limpeza_final">("faturamento");
  const [arquivoXmlFile, setArquivoXmlFile] = useState<File | null>(null);
  const [arquivoXmlHonorariosFile, setArquivoXmlHonorariosFile] = useState<File | null>(null);
  const fileXmlInputRef = useRef<HTMLInputElement>(null);
  const fileXmlHonorariosInputRef = useRef<HTMLInputElement>(null);

  // Modal de Configuração / Inclusão de Perfil de Colaborador por Setor / Hospital
  const [modalPerfilOpen, setModalPerfilOpenState] = useState(false);
  const equipeEpoch = useRef(0);
  const equipeSessao = useRef({ id: user?.id, epoch: 0 });
  if (equipeSessao.current.id !== user?.id) {
    equipeSessao.current = { id: user?.id, epoch: equipeSessao.current.epoch + 1 };
    equipeEpoch.current++;
  }
  const setModalPerfilOpen = (open: boolean) => {
    equipeEpoch.current++;
    setModalPerfilOpenState(open);
  };
  const [colabAlvoPerfil, setColabAlvoPerfil] = useState<any | null>(null);
  const [usuarioAdicionarId, setUsuarioAdicionarId] = useState<number | null>(null);
  const [buscaUsuarioAdicionar, setBuscaUsuarioAdicionar] = useState<string>("");
  const [buscaEquipeAtiva, setBuscaEquipeAtiva] = useState<string>("");
  const [perfilCargoSetor, setPerfilCargoSetor] = useState<string>("Faturista");
  const [perfilSetores, setPerfilSetores] = useState<string[]>(["faturamento"]);
  const [perfilHospitais, setPerfilHospitais] = useState<number[]>([]);
  const [perfilVerRelatorios, setPerfilVerRelatorios] = useState<boolean>(false);
  const [perfilSomenteViaSafatle, setPerfilSomenteViaSafatle] = useState<boolean>(true);

  // Modal de Confirmação de Remoção de Colaborador da Esteira
  const [modalRemoverColabOpen, setModalRemoverColabOpenState] = useState(false);
  const setModalRemoverColabOpen = (open: boolean) => {
    equipeEpoch.current++;
    setModalRemoverColabOpenState(open);
  };
  const [colabAlvoRemover, setColabAlvoRemover] = useState<any | null>(null);
  const [removerDevolverContas, setRemoverDevolverContas] = useState<boolean>(true);
  const [removerLimparPermissoes, setRemoverLimparPermissoes] = useState<boolean>(true);
  const [removerMotivo, setRemoverMotivo] = useState<string>("");

  // Modal de Devolução com Erro (Auditoria Interna / Externa -> Faturamento)
  const [modalErroOpen, setModalErroOpen] = useState(false);
  const [contaAlvoErro, setContaAlvoErro] = useState<any | null>(null);
  const [tipoErro, setTipoErro] = useState<string>("regra_gabarito");
  const [codigoItemErro, setCodigoItemErro] = useState<string>("");
  const [descricaoErro, setDescricaoErro] = useState<string>("");
  const [impactoFinanceiroErro, setImpactoFinanceiroErro] = useState<string>("0");

  // Modal de Envio ao Convênio (Setor 5: Limpeza Pós -> Enviado ao Convênio)
  const [modalEnvioOpen, setModalEnvioOpen] = useState(false);
  const [contaAlvoEnvio, setContaAlvoEnvio] = useState<any | null>(null);
  const [metodoEnvio, setMetodoEnvio] = useState<"rpa_portal" | "webservice_tiss" | "manual">(
    "rpa_portal"
  );
  const [protocoloEnvio, setProtocoloEnvio] = useState<string>("");
  const [filtroLoteSadtLimpeza, setFiltroLoteSadtLimpeza] =
    useState<FiltroLoteSadtLimpezaAtivo | null>(null);
  const [acaoLinhaSadtLimpeza, setAcaoLinhaSadtLimpeza] =
    useState<AcaoLinhaSadtLimpeza | null>(null);
  const [filtroLoteInternacaoLimpeza, setFiltroLoteInternacaoLimpeza] =
    useState<FiltroLoteInternacaoLimpezaAtivo | null>(null);
  const [acaoLinhaInternacaoLimpeza, setAcaoLinhaInternacaoLimpeza] =
    useState<AcaoLinhaInternacaoLimpeza | null>(null);
  const [modalLoteInternacaoFatOpen, setModalLoteInternacaoFatOpen] = useState(false);

  // Filtros e Estado dos Relatórios SAFATLE
  const [competenciaRelatorio, setCompetenciaRelatorio] = useState<string>(
    new Date().toISOString().slice(0, 7)
  );
  const [hospitalRelatorioFiltro, setHospitalRelatorioFiltro] = useState<string>("todos");
  const [abaRelatorio, setAbaRelatorio] = useState<string>("producao");
  const [painelTvOpen, setPainelTvOpen] = useState<boolean>(urlParams.get("tv") === "1");

  // Modal de Nova Meta
  const [modalMetaOpen, setModalMetaOpen] = useState(false);
  const [metaSetor, setMetaSetor] = useState<SetorFabrica>("faturamento");
  const [metaUsuarioId, setMetaUsuarioId] = useState<string>("todos");
  const [metaHospitalId, setMetaHospitalId] = useState<string>("todos");
  const [metaQtdContas, setMetaQtdContas] = useState<string>("100");
  const [metaValor, setMetaValor] = useState<string>("500000");
  const [metaSlaHoras, setMetaSlaHoras] = useState<string>("48");

  // Queries tRPC
  const { data: auxData, status: auxStatus, refetch: refetchAuxData } = trpc.fabricaFaturamento.dadosAuxiliares.useQuery(undefined, {
    retry: false,
    staleTime: 30000,
  });
  const hospitais = auxData?.hospitais || [];
  const todosHospitaisEscopo = auxData?.todosHospitaisEscopo || hospitais;
  const listaConvenios = auxData?.convenios || [];
  const colaboradores = auxData?.colaboradores || [];
  const usuariosDisponiveisParaEsteira = (auxData as any)?.usuariosDisponiveisParaEsteira || [];
  const meuPerfil = auxData?.meuPerfil;
  const acessoFabrica = useMemo(() => resolverAcessoFabrica(auxData, auxStatus), [auxData, auxStatus]);
  const { perfilValido, podeConsultarSetores, podeGerenciarEquipe, podeVerRelatorios, podeRecepcionar } = acessoFabrica;
  const setoresVisiveis = useMemo(() => SETORES_CONFIG.filter((setor) =>
    acessoFabrica.setoresVisiveis.some((id) => id === setor.id)
  ), [acessoFabrica]);
  // Derivação síncrona: não consultar/renderizar a seleção crua da URL nem corrigir estado em loop.
  const setorSelecionado = resolverSelecaoSetorFabrica(acessoFabrica, setorSolicitado);
  const abaPrincipal = resolverAbaFabrica(acessoFabrica, abaSolicitada === "ambulatorial" ? "esteira" : abaSolicitada);
  const podeListarContas = podeConsultarSetores && setorSelecionado !== null;

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    setAbaPrincipal(params.get("aba") || "esteira");
    setSetorSelecionado(params.get("setor") || "faturamento");
    setSelecionadas([]);
  }, [searchString]);

  useEffect(() => {
    setSelecionadas([]);
  }, [setorSelecionado, perfilValido]);

  useEffect(() => {
    setFiltroLoteSadtLimpeza(null);
    setFiltroLoteInternacaoLimpeza(null);
  }, [setorSelecionado, hospitalFiltro, convenioFiltro, competenciaEsteiraFiltro]);

  const equipeAutorizadaAtual = useRef(podeGerenciarEquipe);
  equipeAutorizadaAtual.current = podeGerenciarEquipe;
  const ticketEquipe = () => ({ epoch: equipeEpoch.current, sessao: equipeSessao.current.epoch, usuario: equipeSessao.current.id });
  const ticketEquipeAtual = (ticket: ReturnType<typeof ticketEquipe>) =>
    ticket.epoch === equipeEpoch.current && ticket.sessao === equipeSessao.current.epoch &&
    ticket.usuario === equipeSessao.current.id && ticket.usuario != null && equipeAutorizadaAtual.current;
  useEffect(() => {
    equipeEpoch.current++;
    setModalPerfilOpenState(false);
    setModalRemoverColabOpenState(false);
    setColabAlvoPerfil(null);
    setUsuarioAdicionarId(null);
    setBuscaUsuarioAdicionar("");
    setColabAlvoRemover(null);
    setSelecionadas([]);
  }, [user?.id]);
  useEffect(() => () => { equipeEpoch.current++; }, []);

  // Sugestões de autocompletar pacientes recorrentes na Recepção
  const { data: sugestoesPacientes } = trpc.fabricaFaturamento.buscarPacientesSugestao.useQuery(
    {
      termo: recNomePaciente.trim(),
      hospitalEstabelecimentoId: recHospitalId ? Number(recHospitalId) : undefined,
    },
    {
      enabled: podeRecepcionar && abaPrincipal === "recepcao" && recNomePaciente.trim().length >= 2 && mostrarSugestoesPaciente,
    }
  );

  // Meu desempenho pessoal no mês
  const { data: meuDesempenho, refetch: refetchMeuDesempenho } =
    trpc.fabricaFaturamento.meuDesempenhoSetor.useQuery({
      escopoAtendimento: "hospitalar",
      competencia: competenciaRelatorio,
    }, { enabled: podeConsultarSetores });

  const resumoConsulta = trpc.fabricaFaturamento.resumoSetores.useQuery({
    escopoAtendimento: "hospitalar",
    hospitalEstabelecimentoId:
      hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
    competenciaFaturamento:
      competenciaEsteiraFiltro !== "todas" ? competenciaEsteiraFiltro : undefined,
  }, { enabled: podeConsultarSetores, placeholderData: () => undefined });
  // Mesma proteção da TV: sem fallback para cache durante atualização/erro,
  // nem placeholder do hospital, convênio ou competência anterior.
  const resumoAtual = dadosConsultaPainelTv(resumoConsulta, podeConsultarSetores);
  const resumoSetores = resumoAtual.data;
  const refetchResumo = resumoConsulta.refetch;
  const resumoCarregando = resumoAtual.estado === "carregando";
  const rotuloResumoIndisponivel = resumoCarregando ? "Carregando..." : "Indisponível";

  const permissaoConsultaContas = { enabled: podeListarContas };
  const listagemConsulta = trpc.fabricaFaturamento.listarContas.useQuery({
    escopoAtendimento: "hospitalar",
    setorAtual: setorSelecionado && setorSelecionado !== "todos" ? setorSelecionado : undefined,
    statusSetor: statusFiltro !== "todos" ? (statusFiltro as any) : undefined,
    hospitalEstabelecimentoId:
      hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
    competenciaFaturamento:
      competenciaEsteiraFiltro !== "todas" ? competenciaEsteiraFiltro : undefined,
    faturistaId: faturistaFiltro !== "todos" ? Number(faturistaFiltro) : undefined,
    search: buscaTexto || undefined,
    page: 1,
    pageSize: LIMITE_AMOSTRA_SETOR,
    ...(setorSelecionado === "limpeza_prontuario" && filtroLoteSadtLimpeza
      ? {
          tipoAtendimento: "ambulatorio_sadt" as const,
          hospitalEstabelecimentoId: filtroLoteSadtLimpeza.hospitalEstabelecimentoId,
          convenioId: filtroLoteSadtLimpeza.convenioId ?? undefined,
          numeroLote: filtroLoteSadtLimpeza.numeroLote ?? undefined,
          apenasSemLote: !filtroLoteSadtLimpeza.possuiLoteDefinido ? true : undefined,
          arquivoXmlFinalId: filtroLoteSadtLimpeza.arquivoXmlFinalId ?? undefined,
          apenasSemArquivoXmlFinal: !filtroLoteSadtLimpeza.arquivoXmlFinalId
            ? true
            : undefined,
        }
      : {}),
    ...(setorSelecionado === "limpeza_prontuario" && filtroLoteInternacaoLimpeza
      ? {
          escopoAtendimento: "hospitalar" as const,
          hospitalEstabelecimentoId: filtroLoteInternacaoLimpeza.hospitalEstabelecimentoId,
          convenioId: filtroLoteInternacaoLimpeza.convenioId ?? undefined,
          numeroLote: filtroLoteInternacaoLimpeza.numeroLote ?? undefined,
          ...(filtroLoteInternacaoLimpeza.arquivoXmlFinalId
            ? { arquivoXmlFinalId: filtroLoteInternacaoLimpeza.arquivoXmlFinalId }
            : {}),
          apenasSemLoteFechadoInternacao: !filtroLoteInternacaoLimpeza.possuiLoteDefinido
            ? true
            : undefined,
        }
      : {}),
  }, { ...permissaoConsultaContas, placeholderData: () => undefined });
  const listagemAtual = dadosConsultaPainelTv(listagemConsulta, podeListarContas);
  const listagemData = listagemAtual.data;
  const loadingContas = listagemAtual.estado === "carregando";
  const refetchContas = listagemConsulta.refetch;

  useEffect(() => {
    fecharModalVincularContaBanco();
  }, [hospitalFiltro, setorSelecionado, perfilValido]);
  useEffect(() => {
    if (!contaAlvoVinculoBanco) return;
    const atual = listagemData?.contas?.find((c: any) => c.id === contaAlvoVinculoBanco.id);
    if (atual && !vinculoBancoState.current.matches(atual)) fecharModalVincularContaBanco();
  }, [listagemData, contaAlvoVinculoBanco]);
  useEffect(() => () => vinculoBancoState.current.close(), []);

  // TV e relatórios compartilham hospital/competência. A esteira operacional
  // continua com filtros independentes; nenhum deles é um fallback para a TV.
  const escopoTv = criarEscopoPainelTv(hospitalRelatorioFiltro, competenciaRelatorio);
  const permissaoConsultaRelatorios = { enabled: podeVerRelatorios };
  const relatoriosConsulta = trpc.fabricaFaturamento.relatoriosGerenciais.useQuery(
    {
      escopoAtendimento: "hospitalar",
      competencia: competenciaRelatorio,
      hospitalEstabelecimentoId:
        hospitalRelatorioFiltro !== "todos" ? Number(hospitalRelatorioFiltro) : undefined,
    },
    { ...permissaoConsultaRelatorios, enabled: permissaoConsultaRelatorios.enabled && escopoTv !== null, placeholderData: () => undefined }
  );
  const relatoriosAtuais = dadosConsultaPainelTv(relatoriosConsulta, podeVerRelatorios, escopoTv !== null);
  const relatoriosData = relatoriosAtuais.data;
  const refetchRelatorios = relatoriosConsulta.refetch;

  const resumoTvConsulta = trpc.fabricaFaturamento.resumoSetores.useQuery({
    escopoAtendimento: "hospitalar",
    hospitalEstabelecimentoId: escopoTv?.hospitalEstabelecimentoId,
    dataInicio: escopoTv?.dataInicio,
    dataFim: escopoTv?.dataFim,
  }, { enabled: painelTvOpen && podeConsultarSetores && escopoTv !== null, placeholderData: () => undefined });
  const resumoTvAtual = dadosConsultaPainelTv(resumoTvConsulta, podeConsultarSetores, escopoTv !== null);

  const listagemTvConsulta =
    trpc.fabricaFaturamento.listarContas.useQuery(
      {
        escopoAtendimento: "hospitalar",
        hospitalEstabelecimentoId: escopoTv?.hospitalEstabelecimentoId,
        dataInicio: escopoTv?.dataInicio,
        dataFim: escopoTv?.dataFim,
        page: 1,
        pageSize: LIMITE_AMOSTRA_TV,
      },
      { enabled: painelTvOpen && podeConsultarSetores && escopoTv !== null, placeholderData: () => undefined }
    );
  const listagemTvAtual = dadosConsultaPainelTv(listagemTvConsulta, podeConsultarSetores, escopoTv !== null);
  const refetchContasTv = listagemTvConsulta.refetch;

  const recarregarTudo = () => {
    refetchAuxData();
    if (podeConsultarSetores) {
      refetchResumo();
      refetchMeuDesempenho();
      utils?.fabricaFaturamento?.resumoLotesSadtLimpeza?.invalidate?.();
    }
    if (podeListarContas) refetchContas();
    if (podeVerRelatorios && escopoTv) refetchRelatorios();
    if (painelTvOpen && podeConsultarSetores && escopoTv) {
      resumoTvConsulta.refetch();
      refetchContasTv();
    }
  };

  // Mutations
  const cadastrarMutation = trpc.fabricaFaturamento.cadastrarContaRecepcao.useMutation({
    onSuccess: (res) => {
      toast.success(res.mensagem);
      invalidarBuscaBanco();
      setRecNomePaciente("");
      setMostrarSugestoesPaciente(false);
      setRecNumeroAtendimento("");
      setRecNumeroGuia("");
      setRecNumeroContaHospital("");
      setRecConvenioNomeBanco("");
      setPreviewBuscaBanco(null);
      setRecObservacoes("");
      if (!manterDadosFixos) {
        setRecHospitalId("");
        setRecConvenioId("");
      }
      recarregarTudo();
    },
    onError: (err) => {
      invalidarBuscaBanco();
      toast.error(err.message);
    },
  });

  const buscarContaVinculoMutation =
    trpc.fabricaFaturamento.buscarContaNoBancoHospital.useMutation();

  const buscarContaBancoRecepcaoMutation =
    trpc.fabricaFaturamento.buscarContaNoBancoHospital.useMutation();

  const consultarPorAtendimentoNoVinculo = (conta: any) => {
    const numAtend = String(conta?.numeroAtendimento || "").trim();
    if (!numAtend) return;
    invalidarOperacaoVinculoBanco();
    const ticket = vinculoBancoState.current.begin(conta);
    if (!ticket) return;
    setConsultaVinculoPendente(true);
    buscarContaVinculoMutation.mutate(
      { hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId, numeroConta: numAtend },
      {
        onSuccess: (res) => {
          if (!vinculoBancoState.current.consume(ticket)) return;
          setConsultaVinculoPendente(false);
          if (!res.encontrada || !res.cabecalho) {
            setErroVinculoBanco(res.mensagem || "Atendimento não localizado no banco do hospital.");
            return;
          }
          setPreviewVinculoBanco(res);
          if (!res.somenteAtendimento && res.cabecalho.numeroContaHospital) {
            setNumeroContaVinculoInput(res.cabecalho.numeroContaHospital);
          } else {
            setErroVinculoBanco(
              `O atendimento #${numAtend} ainda não possui Nº da Conta gerado no sistema do hospital. Fature no ERP do hospital ou digite o Nº da Conta manualmente abaixo.`
            );
          }
        },
        onError: (err) => {
          if (!vinculoBancoState.current.consume(ticket)) return;
          setConsultaVinculoPendente(false);
          setErroVinculoBanco(err.message || "Erro ao consultar atendimento no banco do hospital.");
        },
      }
    );
  };

  const abrirModalVincularContaBanco = (conta: any) => {
    vinculoBancoState.current.open(conta);
    invalidarOperacaoVinculoBanco();
    setContaAlvoVinculoBanco(conta);
    setNumeroContaVinculoInput("");
    setPreviewVinculoBanco(null);
    setErroVinculoBanco(null);
    setModalVincularContaBancoOpen(true);
    // Abrir não autoriza consulta remota: somente clique explícito.
  };

  const sincronizarContaBancoEsteiraMutation =
    trpc.fabricaFaturamento.sincronizarContaDoBancoNaEsteira.useMutation();

  const sincronizarContaBanco = (conta: any, numeroContaOverride?: string) => {
    if (!conta.expectedVersion || !/^[a-f0-9]{64}$/.test(conta.expectedVersion)) {
      toast.error("Atualize a Esteira para obter a revisão vigente antes de sincronizar.");
      return;
    }
    const contaVinculada = String(conta.numeroContaHospital || "").trim();
    const contaAlvo = contaVinculada || String(numeroContaOverride || "").trim();
    if (!contaAlvo) {
      abrirModalVincularContaBanco(conta);
      return;
    }
    const peloModal = !contaVinculada;
    const ticket = peloModal ? vinculoBancoState.current.begin(conta) : null;
    if (peloModal && !ticket) return;
    if (peloModal) {
      setConsultaVinculoPendente(false);
      setSyncVinculoPendente(true);
    }
    const anterior = tentativasSyncBanco.current.get(conta.id);
    const tentativa =
      anterior?.version === conta.expectedVersion && anterior?.contaAlvo === contaAlvo
        ? anterior
        : { version: conta.expectedVersion, key: crypto.randomUUID(), contaAlvo };
    tentativasSyncBanco.current.set(conta.id, tentativa);
    sincronizarContaBancoEsteiraMutation.mutate({
      fabricaContaId: conta.id,
      numeroContaOverride: contaVinculada ? undefined : contaAlvo,
      expectedVersion: tentativa.version,
      idempotencyKey: tentativa.key,
      avancarParaAuditoriaInterna: false,
    }, {
      onSuccess: (res) => {
        if (ticket ? !vinculoBancoState.current.consume(ticket) : vinculoBancoState.current.isOpen) return;
        // Não remover uma tentativa nova quando a antiga retorna.
        if (tentativasSyncBanco.current.get(conta.id) === tentativa) tentativasSyncBanco.current.delete(conta.id);
        if (("reconciliacaoRestrita" in res && res.reconciliacaoRestrita) || ("possuiItensBaixados" in res && res.possuiItensBaixados)) {
          toast.success(res.mensagem);
        } else {
          toast.warning(res.mensagem);
        }
        if (ticket) fecharModalVincularContaBanco();
        recarregarTudo();
      },
      onError: (err) => {
        if (ticket ? !vinculoBancoState.current.consume(ticket) : vinculoBancoState.current.isOpen) return;
        if (ticket) {
          setSyncVinculoPendente(false);
          setErroVinculoBanco(err.message);
        } else toast.error(err.message);
      },
    });
  };

  const handleBuscarContaNoBancoRecepcao = () => {
    if (!recHospitalId) {
      toast.error("Selecione primeiro o Hospital (Estabelecimento) para buscar a conta no banco.");
      return;
    }
    const num = (recNumeroContaHospital || recNumeroAtendimento || recNumeroGuia).trim();
    if (!num) {
      toast.error("Digite o Nº da Conta do Hospital para buscar.");
      return;
    }
    invalidarBuscaBanco();
    const ticket = buscaBancoState.current.begin(Number(recHospitalId), num);
    limparDadosDependentesRecepcao();
    buscarContaBancoRecepcaoMutation.mutate({
      hospitalEstabelecimentoId: Number(recHospitalId),
      numeroConta: num,
    }, {
      onSuccess: (res) => {
        if (!buscaBancoState.current.consume(ticket)) return;
        invalidarBuscaBanco();
        limparDadosDependentesRecepcao();
        if (!res.encontrada || !res.cabecalho) {
          toast.error(res.mensagem);
          return;
        }
        const cab = res.cabecalho;
        identidadePreviewBanco.current = identidadeBuscaRecepcao({
          hospitalId: recHospitalId,
          numeroContaHospital: cab.numeroContaHospital || "",
          numeroGuia: cab.numeroGuia || "",
          numeroAtendimento: cab.numeroAtendimento || "",
          nomePaciente: cab.nomePaciente || "",
          convenioId: cab.convenioId ? String(cab.convenioId) : "",
          convenioNome: cab.convenioNome || "",
          tipoAtendimento: cab.tipoAtendimento || "internacao",
          dataEntrada: cab.dataEntrada || "",
          dataAlta: cab.dataAlta || "",
          dataRecebimento: recDataRecebimento,
        });
        setPreviewBuscaBanco(res);
        setRecNomePaciente(cab.nomePaciente || "");
        setRecNumeroContaHospital(cab.numeroContaHospital || "");
        setRecNumeroAtendimento(cab.numeroAtendimento || "");
        setRecNumeroGuia(cab.numeroGuia || "");
        setRecConvenioId(cab.convenioId ? String(cab.convenioId) : "");
        setRecConvenioNomeBanco(cab.convenioNome || "");
        setRecTipoAtendimento(cab.tipoAtendimento || "internacao");
        setRecDataEntrada(cab.dataEntrada || "");
        setRecDataAlta(cab.dataAlta || "");
        setMostrarSugestoesPaciente(false);
        toast.success(res.mensagem);
      },
      onError: (err) => {
        if (!buscaBancoState.current.consume(ticket)) return;
        invalidarBuscaBanco();
        toast.error(err.message);
      },
    });
  };

  const assumirMutation = trpc.fabricaFaturamento.assumirConta.useMutation({
    onSuccess: (res) => {
      toast.success(res.mensagem);
      setSelecionadas([]);
      recarregarTudo();
    },
    onError: (err) => toast.error(err.message),
  });

  const atribuirResponsavelMutation =
    trpc.fabricaFaturamento.atribuirResponsavelConta.useMutation({
      onSuccess: (res) => {
        toast.success(res.mensagem);
        setSelecionadas([]);
        recarregarTudo();
      },
      onError: (err) => toast.error(err.message),
    });

  // Callbacks pertencem à operação capturada, não ao observer/modal atualmente aberto.
  const salvarPerfilColaboradorMutation = trpc.fabricaFaturamento.salvarPerfilColaborador.useMutation({ retry: false });
  const salvarPerfilEquipe = (input: Parameters<typeof salvarPerfilColaboradorMutation.mutate>[0]) => {
    const ticket = ticketEquipe();
    salvarPerfilColaboradorMutation.mutate(input, {
      onSuccess: (res) => {
        if (!ticketEquipeAtual(ticket)) return;
        toast.success(res.mensagem);
        setModalPerfilOpenState(false);
        setColabAlvoPerfil(null);
        setUsuarioAdicionarId(null);
        setBuscaUsuarioAdicionar("");
        refetchAuxData();
      },
      onError: (err) => { if (ticketEquipeAtual(ticket)) toast.error(err.message); },
      onSettled: () => { if (ticketEquipeAtual(ticket)) invalidarCachesPermissoesEquipe(); },
    });
  };

  const removerColaboradorEsteiraMutation = trpc.fabricaFaturamento.removerColaboradorEsteira.useMutation({ retry: false });
  const removerPerfilEquipe = (input: Parameters<typeof removerColaboradorEsteiraMutation.mutate>[0]) => {
    const ticket = ticketEquipe();
    removerColaboradorEsteiraMutation.mutate(input, {
      onSuccess: (res) => {
        if (!ticketEquipeAtual(ticket)) return;
        toast.success(res.mensagem);
        if (res.hospitaisPortalMantidos > 0) toast.info(`Observação: o usuário manteve acesso direto ao portal de ${res.hospitaisPortalMantidos} estabelecimento(s) configurado(s) em Gerenciar Permissões.`);
        setModalRemoverColabOpenState(false);
        setColabAlvoRemover(null);
        setRemoverMotivo("");
        refetchAuxData();
        recarregarTudo();
      },
      onError: (err) => {
        if (!ticketEquipeAtual(ticket)) return;
        const code = (err as any)?.data?.code;
        if (code === "BAD_REQUEST" || code === "FORBIDDEN" || code === "NOT_FOUND" || code === "CONFLICT" || code === "PRECONDITION_FAILED") {
          toast.error(err.message);
          return;
        }
        toast.error("Não foi possível confirmar a remoção do colaborador. O resultado pode ser incerto; aguarde a releitura da equipe antes de tentar novamente. Não houve repetição automática.");
      },
      onSettled: () => { if (ticketEquipeAtual(ticket)) invalidarCachesPermissoesEquipe(); },
    });
  };

  const liberarAcessoEquipeMutation = trpc.fabricaFaturamento.liberarAcessoEquipeRecepcao.useMutation({ retry: false });
  const sincronizarEquipe = () => {
    const ticket = ticketEquipe();
    liberarAcessoEquipeMutation.mutate(undefined, {
      onSuccess: (res) => {
        if (!ticketEquipeAtual(ticket)) return;
        toast.success(res.mensagem);
        refetchAuxData();
        recarregarTudo();
      },
      onError: (err) => { if (ticketEquipeAtual(ticket)) toast.error(err.message); },
      onSettled: () => { if (ticketEquipeAtual(ticket)) invalidarCachesPermissoesEquipe(); },
    });
  };

  const transicionarMutation = trpc.fabricaFaturamento.transicionarSetor.useMutation({
    onSuccess: (res) => {
      toast.success(res.mensagem);
      setSelecionadas([]);
      setModalErroOpen(false);
      setModalEnvioOpen(false);
      recarregarTudo();
    },
    onError: (err) => toast.error(err.message),
  });

  const importarXmlMutation = trpc.fabricaFaturamento.importarXmlNaConta.useMutation({
    onSuccess: (res) => {
      toast.success(res.mensagem);
      setModalXmlOpen(false);
      setArquivoXmlFile(null);
      setArquivoXmlHonorariosFile(null);
      setContaAlvoXml(null);
      recarregarTudo();
      setLocation(caminhoContaFabricaImportada(res.destinoContaConvenio));
    },
    onError: (err) => toast.error(err.message),
  });

  const vincularLoteMutation =
    trpc.fabricaFaturamento.vincularAutomaticoComContaConvenio.useMutation({
      onSuccess: (res) => {
        if (res.totalVinculadas > 0) {
          toast.success(res.mensagem);
        } else {
          toast.info(res.mensagem);
        }
        recarregarTudo();
      },
      onError: (err) => toast.error(err.message),
    });

  const salvarMetaMutation = trpc.fabricaFaturamento.salvarMeta.useMutation({
    onSuccess: () => {
      toast.success("Meta cadastrada com sucesso!");
      setModalMetaOpen(false);
      if (podeVerRelatorios) refetchRelatorios();
    if (painelTvOpen && podeConsultarSetores) refetchContasTv();
    },
    onError: (err) => toast.error(err.message),
  });

  const excluirMetaMutation = trpc.fabricaFaturamento.excluirMeta.useMutation({
    onSuccess: () => {
      toast.success("Meta removida.");
      if (podeVerRelatorios) refetchRelatorios();
    if (painelTvOpen && podeConsultarSetores) refetchContasTv();
    },
  });

  const excluirContaMutation = trpc.fabricaFaturamento.excluirConta.useMutation({
    onSuccess: () => {
      toast.success("Conta excluída da esteira.");
      recarregarTudo();
    },
  });

  // Cálculo automático de dias de internação e delay no formulário de Recepção
  const infoDatasRecepcao = useMemo(() => {
    if (!recDataEntrada || !recDataAlta) return null;
    const dEnt = new Date(recDataEntrada);
    const dAlta = new Date(recDataAlta);
    const dRec = recDataRecebimento ? new Date(recDataRecebimento) : new Date();
    const diasInternado = Math.max(
      0,
      Math.round((dAlta.getTime() - dEnt.getTime()) / 86400000)
    );
    const diasAtrasoEntregaHospital = Math.max(
      0,
      Math.round((dRec.getTime() - dAlta.getTime()) / 86400000)
    );
    return { diasInternado, diasAtrasoEntregaHospital };
  }, [recDataEntrada, recDataAlta, recDataRecebimento]);

  const handleCadastrarRecepcao = (e: React.FormEvent) => {
    e.preventDefault();
    if (buscarContaBancoRecepcaoMutation.isPending) {
      toast.error("Aguarde o resultado da busca antes de cadastrar a conta.");
      return;
    }
    if (!recHospitalId) {
      toast.error("Selecione o Hospital (Estabelecimento) de origem da conta.");
      return;
    }
    if (!recNomePaciente.trim()) {
      toast.error("Informe o nome do paciente.");
      return;
    }
    // Capture antes de invalidar: o reset de React é assíncrono, o ref não é.
    const sincronizarItensDoBanco = podeImportarItensBuscaRecepcao(
      recSincronizarItensDoBanco, previewBuscaBanco,
      identidadePreviewBanco.current, identidadeAtualRecepcao,
    );
    invalidarBuscaBanco();
    cadastrarMutation.mutate({
      hospitalEstabelecimentoId: Number(recHospitalId),
      convenioId: recConvenioId && recConvenioId !== "nenhum" ? Number(recConvenioId) : null,
      convenioNome: recConvenioNomeBanco || null,
      numeroContaHospital: recNumeroContaHospital.trim() || null,
      sincronizarItensDoBanco,
      numeroAtendimento: recNumeroAtendimento || null,
      numeroGuia: recNumeroGuia || null,
      nomePaciente: recNomePaciente,
      tipoAtendimento: recTipoAtendimento,
      dataEntrada: recDataEntrada,
      dataAlta: recDataAlta || null,
      dataRecebimentoSafatle: recDataRecebimento,
      observacoes: recObservacoes || null,
      encaminharDiretoFaturamento: recEncaminharDireto,
      faturistaId:
        recFaturistaId && recFaturistaId !== "fila_geral" ? Number(recFaturistaId) : null,
    });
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

  const handleConfirmarImportacaoXml = async () => {
    if (!contaAlvoXml) return;
    if (!arquivoXmlFile && !arquivoXmlHonorariosFile) {
      toast.error("Selecione o XML da Conta Hospitalar e/ou o XML dos Honorários Médicos.");
      return;
    }
    const base64Conta = arquivoXmlFile ? await fileToBase64(arquivoXmlFile) : "";
    const base64Hon = arquivoXmlHonorariosFile
      ? await fileToBase64(arquivoXmlHonorariosFile)
      : null;

    importarXmlMutation.mutate({
      fabricaContaId: contaAlvoXml.id,
      nomeArquivo: arquivoXmlFile?.name || "",
      conteudoBase64: base64Conta,
      nomeArquivoHonorarios: arquivoXmlHonorariosFile?.name || null,
      conteudoHonorariosBase64: base64Hon,
      etapaXml,
      avancarSetorAutomatico:
        etapaXml === "faturamento" && contaAlvoXml.setorAtual === "faturamento",
    });
  };

  const handleConfirmarDevolucaoErro = () => {
    if (!contaAlvoErro) return;
    if (!descricaoErro.trim()) {
      toast.error("Descreva o erro encontrado para orientar a correção do faturista.");
      return;
    }
    transicionarMutation.mutate({
      contaIds: [contaAlvoErro.id],
      setorDestino: "faturamento",
      statusDestino: "devolvido_erro",
      registrarErro: {
        tipoErro: tipoErro as any,
        codigoItem: codigoItemErro || null,
        descricaoErro: descricaoErro.trim(),
        impactoFinanceiro: parseFloat(impactoFinanceiroErro) || 0,
      },
    });
  };

  const handleConfirmarEnvioConvenio = () => {
    if (!contaAlvoEnvio) return;
    transicionarMutation.mutate({
      contaIds: [contaAlvoEnvio.id],
      setorDestino: "enviado_convenio",
      statusDestino: "concluido",
      dadosEnvioConvenio: {
        metodoEnvio,
        protocoloEnvio: protocoloEnvio || null,
      },
      observacao:
        metodoEnvio === "rpa_portal"
          ? "Enviado automaticamente via Robô RPA Safatle para o portal do convênio"
          : metodoEnvio === "webservice_tiss"
            ? "Transmitido via Webservice TISS padrão ANS"
            : `Envio registrado com protocolo ${protocoloEnvio}`,
    });
  };

  const exportarRelatorioExcel = () => {
    if (!relatoriosData) return;
    const wb = XLSX.utils.book_new();

    const wsProd = XLSX.utils.json_to_sheet(
      relatoriosData.producaoPorFuncionario.map((p: any) => ({
        Colaborador: p.usuarioNome,
        "Contas Recepcionadas": p.contasRecepcionadas,
        "Contas Faturadas": p.contasFaturadas,
        "Valor Faturado (R$)": p.valorFaturado,
        "Auditadas (Interna)": p.contasAuditadasInterna,
        "Auditadas (Externa)": p.contasAuditadasExterna,
        "Limpas e Enviadas": p.contasLimpasEnviadas,
        "Tempo Médio por Etapa (min)": p.tempoMedioMinutos,
      }))
    );
    XLSX.utils.book_append_sheet(wb, wsProd, "Producao_Funcionarios");

    const wsErros = XLSX.utils.json_to_sheet(
      relatoriosData.listaErrosRecentes.map((e: any) => ({
        Hospital: e.hospitalNome,
        Paciente: e.nomePaciente,
        "Guia / Atendimento": e.numeroGuia,
        Faturista: e.faturistaNome,
        Auditor: e.auditorNome,
        "Setor que Apontou": e.setorOrigemErro,
        "Tipo de Erro": TIPO_ERRO_LABELS[e.tipoErro] || e.tipoErro,
        "Código Item": e.codigoItem || "-",
        Descrição: e.descricaoErro,
        "Impacto (R$)": e.impactoFinanceiro,
        Corrigido: e.corrigido === "sim" ? "Sim" : "Não",
      }))
    );
    XLSX.utils.book_append_sheet(wb, wsErros, "Erros_de_Contas");

    const wsSla = XLSX.utils.json_to_sheet(
      relatoriosData.slaPorHospital.map((s: any) => ({
        Hospital: s.hospitalNome,
        "Total de Contas": s.totalContas,
        "Contas Entregues ao Convênio": s.contasEntregues,
        "Contas em Aberto na Fábrica": s.contasEmAberto,
        "Média Dias (Alta -> Recebimento Safatle)": s.mediaDiasAltaParaRecebimento,
        "Média Dias (Recebimento -> Envio Convênio)": s.mediaDiasRecebimentoParaEnvio,
      }))
    );
    XLSX.utils.book_append_sheet(wb, wsSla, "Tempo_Entrega_SLA");

    if (relatoriosData.fechamentoPorConvenio?.length) {
      const wsFech = XLSX.utils.json_to_sheet(
        relatoriosData.fechamentoPorConvenio.map((f: any) => ({
          Hospital: f.hospitalNome,
          Convênio: f.convenioNome,
          "Regra de Fechamento": f.regraDescricao,
          "Data(s) de Corte no Mês": f.datasCorteFormatadas,
          "Total da Janela (Qtd)": f.totalJanelaQtd,
          "Total da Janela (R$)": f.totalJanelaValor,
          "Entregues na Janela (Qtd)": f.entreguesNaJanelaQtd,
          "Entregues na Janela (R$)": f.entreguesNaJanelaValor,
          "% Entrega na Janela": `${f.percentualEntregaJanela}%`,
          "Em Aberto Vigente (Qtd)": f.emAbertoNoPrazoQtd,
          "Perda Janela - Atraso Hospital Pós-Corte": f.perdaHospitalPosCorteQtd,
          "Perda Janela - Atraso Hospital < SLA": f.perdaHospitalSlaCurtoQtd,
          "Perda Janela - Total Hospital (Qtd)": f.perdaHospitalTotalQtd,
          "Perda Janela - Total Hospital (R$)": f.perdaHospitalValor,
          "Perda Janela - Atraso Safatle (Qtd)": f.perdaSafatleQtd,
          "Perda Janela - Atraso Safatle (R$)": f.perdaSafatleValor,
          "Roladas de Mês Anterior (Qtd)": f.roladasDeMesAnteriorQtd,
          "Roladas de Mês Anterior (R$)": f.roladasDeMesAnteriorValor,
        }))
      );
      XLSX.utils.book_append_sheet(wb, wsFech, "Fechamento_Convenios");
    }

    XLSX.writeFile(wb, `Relatorios_Fabrica_Safatle_${competenciaRelatorio}.xlsx`);
    toast.success("Relatório Excel exportado com sucesso!");
  };

  const contasListaBruta = useMemo(() => podeListarContas
    ? (listagemData?.contas || []).filter((conta: { setorAtual: string }) =>
      acessoFabrica.setoresConsulta.some((setor) => setor === conta.setorAtual)
    )
    : [], [listagemData, podeListarContas, acessoFabrica]);
  const contasLista = useMemo(() => {
    if (filtroFilaRapida === "minhas" && meuPerfil?.usuarioId) {
      return contasListaBruta.filter(
        (c: any) =>
          c.responsavelAtualId === meuPerfil.usuarioId ||
          c.faturistaId === meuPerfil.usuarioId
      );
    }
    if (filtroFilaRapida === "fila_geral") {
      return contasListaBruta.filter(
        (c: any) => !c.responsavelAtualId && c.statusSetor === "fila"
      );
    }
    if (filtroFilaRapida === "devolvidas") {
      return contasListaBruta.filter((c: any) => c.statusSetor === "devolvido_erro");
    }
    if (filtroFilaRapida === "guia_vencida_25d") {
      return contasListaBruta.filter(
        (c: any) => calcularAlertasPrazoContaFabrica(c).guiaVencida25Dias
      );
    }
    if (filtroFilaRapida === "fecha_3d") {
      return contasListaBruta.filter(
        (c: any) =>
          Boolean(c.fechamentoProximo3Dias) ||
          calcularAlertasPrazoContaFabrica(c).fechamentoConvenioProximo3d
      );
    }
    if (filtroFilaRapida === "represadas_hospital") {
      return contasListaBruta.filter(
        (c: any) => c.responsavelPerdaJanela === "hospital"
      );
    }
    if (filtroFilaRapida === "represadas_safatle") {
      return contasListaBruta.filter(
        (c: any) => c.responsavelPerdaJanela === "safatle"
      );
    }
    if (filtroFilaRapida === "sla_60h_estourado") {
      return contasListaBruta.filter(
        (c: any) => calcularAlertasPrazoContaFabrica(c).prazoFaturamento60hEstourado
      );
    }
    return contasListaBruta;
  }, [contasListaBruta, filtroFilaRapida, meuPerfil?.usuarioId]);

  const resumoPrazosSetor = useMemo(() => {
    let guiasVencidas25d = 0;
    let guiasEmAtencao20a25d = 0;
    let guiasNoPrazo25d = 0;
    let sla60hEstourado = 0;
    let sla60hEmAtencao = 0;
    let sla60hNoPrazo = 0;
    let fechaProximos3d = 0;
    let represadasHospital = 0;
    let represadasSafatle = 0;

    for (const c of contasListaBruta) {
      const a = calcularAlertasPrazoContaFabrica(c);
      if (!a.guiaEntregueConvenio && (c.fechamentoProximo3Dias || a.fechamentoConvenioProximo3d)) {
        fechaProximos3d++;
      }
      if (c.responsavelPerdaJanela === "hospital") represadasHospital++;
      if (c.responsavelPerdaJanela === "safatle") represadasSafatle++;
      if (!a.guiaEntregueConvenio && a.possuiDataAlta) {
        if (a.guiaVencida25Dias) guiasVencidas25d++;
        else if (a.guiaEmAlertaPreventivo) guiasEmAtencao20a25d++;
        else guiasNoPrazo25d++;
      }
      if (a.contaPendenteFaturamento && a.possuiDataRecebimentoSafatle) {
        if (a.prazoFaturamento60hEstourado) sla60hEstourado++;
        else if (a.prazoFaturamento60hEmAlerta) sla60hEmAtencao++;
        else sla60hNoPrazo++;
      }
    }

    return {
      guiasVencidas25d,
      guiasEmAtencao20a25d,
      guiasNoPrazo25d,
      sla60hEstourado,
      sla60hEmAtencao,
      sla60hNoPrazo,
      fechaProximos3d,
      represadasHospital,
      represadasSafatle,
    };
  }, [contasListaBruta]);

  const previewCicloRecepcao = useMemo(() => {
    if (!recDataEntrada && !recDataAlta) return null;
    const convSel =
      recConvenioId && recConvenioId !== "nenhum"
        ? listaConvenios.find((c: any) => String(c.id) === String(recConvenioId))
        : null;
    return {
      convenioNome: convSel?.nome || null,
      avaliacao: avaliarCicloFechamentoConta({
        dataEntrada: recDataEntrada,
        dataAlta: recDataAlta || null,
        dataRecebimentoSafatle: recDataRecebimento || hojeStr,
        setorAtual: "recepcao",
        regraConvenio: convSel || null,
        calendarioConvenio: convSel?.calendarioFechamento || null,
      }),
    };
  }, [recConvenioId, recDataEntrada, recDataAlta, recDataRecebimento, listaConvenios, hojeStr]);

  if (!perfilValido) {
    return (
      <DashboardLayout>
        <Card role="status">
          <CardHeader>
            <CardTitle>Esteira de Faturamento Safatle</CardTitle>
            <CardDescription>
              {auxStatus === "pending"
                ? "Carregando seu perfil de acesso..."
                : "Não foi possível validar seu perfil de acesso. Os setores permanecem bloqueados."}
            </CardDescription>
          </CardHeader>
          {auxStatus !== "pending" && (
            <CardContent>
              <Button variant="outline" onClick={() => refetchAuxData()}>Tentar novamente</Button>
            </CardContent>
          )}
        </Card>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <FabricaPainelTvModal
          open={painelTvOpen}
          onClose={() => setPainelTvOpen(false)}
          isAdmin={user?.role === "admin"}
          hospitalEstabelecimentoId={hospitalRelatorioFiltro !== "todos" ? Number(hospitalRelatorioFiltro) : undefined}
          competencia={competenciaRelatorio}
          hospitalNomeFiltro={
            "TV local Hospitalar • " + (hospitalRelatorioFiltro !== "todos"
              ? hospitais.find((h: any) => String(h.id) === hospitalRelatorioFiltro)?.nome ||
                "Hospital Filtrado"
              : "Todos os Hospitais") + " • Link público: consolidado legado (inclui SADT/PS)"
          }
          setoresVisiveis={setoresVisiveis}
          resumoSetores={resumoTvAtual.data}
          relatoriosData={relatoriosData}
          estadoResumo={resumoTvAtual.estado}
          estadoRelatorios={relatoriosAtuais.estado}
          estadoContas={listagemTvAtual.estado}
          contasEsteira={listagemTvAtual.data?.contas ?? []}
          totalContasAmostra={listagemTvAtual.data?.total}
          onRefresh={recarregarTudo}
        />

        {/* Cabeçalho Principal */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b pb-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-primary/10 text-primary">
              <Factory className="h-7 w-7" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight">
                  Esteira de Faturamento Hospitalar
                </h1>
                <Badge variant="outline" className="border-blue-300 text-blue-700 bg-blue-50">
                  Internação • Hospital Dia • Cirúrgico
                </Badge>
                <Badge className="bg-primary/15 text-primary border-primary/30">
                  {meuPerfil?.isGestorFabrica
                    ? "Visão Gestor • 6 Setores"
                    : `${meuPerfil?.cargoSetor || "Operacional"} • ${setoresVisiveis.length} Setor(es)`}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Recepção de Contas → Faturamento (ERP Hospital + 2 XMLs) → Auditoria Interna (Regras + Honorários) → Auditoria Externa → Limpeza e Envio → Recursos
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {podeRecepcionar && (
              <Button
                variant={abaPrincipal === "recepcao" ? "default" : "outline"}
                onClick={() => setAbaPrincipal("recepcao")}
                className="gap-2"
              >
                <Plus className="h-4 w-4" />
                1. Recepcionar Conta
              </Button>
            )}
            <Button
              variant={abaPrincipal === "esteira" ? "default" : "outline"}
              onClick={() => setAbaPrincipal("esteira")}
              className="gap-2"
            >
              <Factory className="h-4 w-4" />
              Esteira de Setores ({resumoSetores?.totalGeralContas ?? rotuloResumoIndisponivel})
            </Button>
            {podeConsultarSetores && (
              <Button
                variant="outline"
                onClick={() => setLocation("/esteira-ambulatorial")}
                className="gap-2 border-indigo-300"
              >
                <FileText className="h-4 w-4" />
                Esteira Ambulatorial & PS ↗
              </Button>
            )}
            {podeConsultarSetores && (
              <Button
                variant={abaPrincipal === "reuniao" ? "default" : "outline"}
                onClick={() => setAbaPrincipal("reuniao")}
                className="gap-2 border-indigo-400 text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300"
              >
                <Bot className="h-4 w-4" />
                Reunião Matinal (07:30)
              </Button>
            )}
            {podeVerRelatorios && (
              <Button
                variant={abaPrincipal === "relatorios" ? "default" : "outline"}
                onClick={() => setAbaPrincipal("relatorios")}
                className="gap-2"
              >
                <BarChart3 className="h-4 w-4" />
                Relatórios & Metas Safatle
              </Button>
            )}
            {podeConsultarSetores && (
              <Button
                variant="outline"
                onClick={() => setPainelTvOpen(true)}
                className="gap-2 border-blue-500 text-blue-700 bg-blue-50/70 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 font-semibold"
                title="Abre o Painel de Gestão à Vista em Tela Cheia para TV com Metas, Setores e Convênios"
              >
                <Tv className="h-4 w-4" />
                Modo Painel TV
              </Button>
            )}
            {podeGerenciarEquipe && (
              <Button
                variant={abaPrincipal === "equipe" ? "default" : "outline"}
                onClick={() => setAbaPrincipal("equipe")}
                className="gap-2"
              >
                <UserCheck className="h-4 w-4" />
                Equipe & Setores ({colaboradores.length})
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => setLocation("/conta-convenio")}
              className="gap-2"
            >
              <Eye className="h-4 w-4" />
              Ver no Conta Convênio
            </Button>
          </div>
        </div>

        {/* Cards dos Setores Liberados para o Colaborador */}
        {podeConsultarSetores && resumoAtual.estado !== "pronto" && (
          <div
            role={resumoAtual.estado === "erro" ? "alert" : "status"}
            aria-live={resumoAtual.estado === "erro" ? "assertive" : "polite"}
            className="rounded-lg border bg-muted/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="text-sm text-muted-foreground">
              {resumoCarregando
                ? "Carregando o resumo hospitalar do recorte atual. As contagens serão exibidas após a consulta."
                : "Não foi possível carregar o resumo hospitalar do recorte atual. As contagens estão indisponíveis; isso não significa zero contas."}
            </p>
            {!resumoCarregando && (
              <Button
                variant="outline"
                size="sm"
                disabled={resumoConsulta.isFetching}
                onClick={() => { void refetchResumo(); }}
              >
                <RefreshCw className={`h-4 w-4 mr-2 ${resumoConsulta.isFetching ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden="true" />
                {resumoConsulta.isFetching ? "Tentando novamente..." : "Tentar novamente"}
              </Button>
            )}
          </div>
        )}
        <div
          className={`grid grid-cols-2 md:grid-cols-3 ${setoresVisiveis.length >= 6 ? "xl:grid-cols-6" : setoresVisiveis.length === 5 ? "xl:grid-cols-5" : setoresVisiveis.length === 4 ? "xl:grid-cols-4" : setoresVisiveis.length === 3 ? "xl:grid-cols-3" : "xl:grid-cols-2"} gap-3`}
        >
          {setoresVisiveis.map((setor) => {
            const dados = resumoSetores?.porSetor?.[setor.id];
            const Icon = setor.icon;
            const ativo = abaPrincipal === "esteira" && setorSelecionado === setor.id;

            return (
              <Card
                key={setor.id}
                aria-label={`Resumo hospitalar: ${setor.curto}`}
                aria-busy={resumoCarregando}
                onClick={() => {
                  setSetorSelecionado(setor.id);
                  setAbaPrincipal("esteira");
                  setSelecionadas([]);
                }}
                className={`cursor-pointer transition-all hover:shadow-md border-t-4 ${setor.corBorda} ${
                  ativo ? "ring-2 ring-primary bg-primary/5" : ""
                }`}
              >
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Setor {setor.numero}
                    </span>
                    <Icon className="h-4 w-4 text-primary" />
                  </div>
                  <div className="font-bold text-sm leading-snug">{setor.curto}</div>
                  {dados ? (
                    <>
                      <div className="flex items-baseline justify-between pt-1">
                        <span className="text-2xl font-extrabold">{dados.totalContas}</span>
                        <span className="text-xs font-medium text-muted-foreground">
                          {formatCurrency(dados.valorTotal)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t">
                        <span>Fila: {dados.emFila}</span>
                        <span>Em curso: {dados.emAndamento}</span>
                      </div>
                      {dados.devolvidasErro > 0 && (
                        <Badge variant="destructive" className="w-full justify-center text-[10px] py-0">
                          {dados.devolvidasErro} devolvida(s) c/ erro
                        </Badge>
                      )}
                    </>
                  ) : (
                    <div className="pt-1 text-sm font-medium text-muted-foreground min-h-[57px]">
                      {rotuloResumoIndisponivel}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* Painel Compacto: Meu Desempenho e Meta Individual no Setor */}
        {podeConsultarSetores && meuDesempenho && (
          <div className="rounded-xl border bg-slate-50/70 dark:bg-slate-900/40 px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Badge variant="outline" className="bg-background font-semibold">
                <Target className="h-3.5 w-3.5 mr-1 text-primary" />
                Minha Produção ({meuDesempenho.competencia})
              </Badge>
              <span>
                Em andamento comigo:{" "}
                <strong className="text-blue-700">{meuDesempenho.minhasEmAndamento || 0}</strong>
              </span>
              <span>•</span>
              <span>
                Recepcionadas: <strong>{meuDesempenho.recepcionadasMes || 0}</strong>
              </span>
              <span>•</span>
              <span>
                Faturadas c/ XML:{" "}
                <strong className="text-emerald-700">
                  {meuDesempenho.faturadasMes || 0} ({formatCurrency(meuDesempenho.valorFaturadoMes)})
                </strong>
              </span>
              <span>•</span>
              <span>
                Auditadas:{" "}
                <strong>
                  {(meuDesempenho.auditadasInternaMes || 0) +
                    (meuDesempenho.auditadasExternaMes || 0)}
                </strong>
              </span>
              <span>•</span>
              <span>
                Enviadas: <strong>{meuDesempenho.limpasEnviadasMes || 0}</strong>
              </span>
              {(meuDesempenho.minhasDevolvidasErro || 0) > 0 && (
                <Badge variant="destructive" className="text-[10px]">
                  {meuDesempenho.minhasDevolvidasErro} devolvida(s) p/ correção
                </Badge>
              )}
            </div>

            {meuDesempenho.metas && meuDesempenho.metas.length > 0 && (
              <div className="flex items-center gap-3 min-w-[240px]">
                <div className="flex-1 space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="font-medium">
                      Meta do Mês ({meuDesempenho.metas[0].metaQuantidadeContas} contas)
                    </span>
                    <span className="font-bold text-primary">
                      {Math.min(
                        100,
                        Math.round(
                          (((meuDesempenho.faturadasMes || 0) +
                            (meuDesempenho.auditadasInternaMes || 0) +
                            (meuDesempenho.recepcionadasMes || 0)) /
                            Math.max(1, meuDesempenho.metas[0].metaQuantidadeContas)) *
                            100
                        )
                      )}
                      %
                    </span>
                  </div>
                  <Progress
                    value={Math.min(
                      100,
                      Math.round(
                        (((meuDesempenho.faturadasMes || 0) +
                          (meuDesempenho.auditadasInternaMes || 0) +
                          (meuDesempenho.recepcionadasMes || 0)) /
                          Math.max(1, meuDesempenho.metas[0].metaQuantidadeContas)) *
                          100
                      )
                    )}
                    className="h-2"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* ====
            ABA 1: CADASTRO INICIAL — RECEPÇÃO DE CONTAS
           ==== */}
        {abaPrincipal === "recepcao" && podeRecepcionar && (
          <div className="grid lg:grid-cols-3 gap-6">
            <Card className="lg:col-span-2 border-t-4 border-t-primary shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Inbox className="h-5 w-5 text-primary" />
                  1. Recepção de Contas — Cadastro Inicial de Prontuários
                </CardTitle>
                <CardDescription>
                  Cadastre manualmente as contas entregues pelos hospitais. Selecione o Hospital e o Convênio e informe os dados do atendimento atual. Sugestões preenchem apenas o nome do paciente; a integração com o hospital é opcional, pelo botão Buscar Conta.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCadastrarRecepcao} className="space-y-4">
                  {/* Barra de Busca Direta no Sistema do Hospital pelo Nº da Conta */}
                  <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-gradient-to-r from-indigo-50/80 via-blue-50/50 to-emerald-50/40 dark:from-indigo-950/30 dark:to-emerald-950/20 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="h-8 w-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                          <Database className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                            Busca Direta no Banco do Hospital (Integrador de Dados)
                            <Badge variant="outline" className="bg-indigo-100 text-indigo-800 border-indigo-300 text-[10px]">
                              Por Nº da Conta
                            </Badge>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Opcional, para hospitais com integração configurada: clique em Buscar Conta para consultar os dados. Sem conexão, preencha manualmente; itens só serão importados se você marcar a opção após a busca.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-5 space-y-1">
                        <Label className="text-xs font-medium">1º Hospital (Estabelecimento) *</Label>
                        <Select
                          value={recHospitalId}
                          onValueChange={alterarHospitalRecepcao}
                        >
                          <SelectTrigger className="bg-background h-9">
                            <SelectValue placeholder="Selecione o hospital..." />
                          </SelectTrigger>
                          <SelectContent>
                            {hospitais
                              .filter((h: any) => h.id !== 2160001)
                              .map((h: any) => (
                                <SelectItem key={h.id} value={String(h.id)}>
                                  {h.nome}
                                  {h.possuiBuscaDiretaBanco ? " ⚡ (Integrado)" : ""}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="sm:col-span-4 space-y-1">
                        <Label className="text-xs font-medium">2º Nº da Conta ou Atendimento no Hospital</Label>
                        <Input
                          value={recNumeroContaHospital}
                          onChange={(e) => alterarNumeroContaRecepcao(e.target.value)}
                          placeholder="Ex: 3267455 ou 147314"
                          className="bg-background h-9 font-mono"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <Button
                          type="button"
                          onClick={handleBuscarContaNoBancoRecepcao}
                          disabled={buscarContaBancoRecepcaoMutation.isPending}
                          className="w-full h-9 gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white"
                        >
                          {buscarContaBancoRecepcaoMutation.isPending ? (
                            <>
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              Buscando...
                            </>
                          ) : (
                            <>
                              <Search className="h-3.5 w-3.5" />
                              Buscar Conta
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {previewBuscaBanco && (
                      <div
                        className={`rounded-lg border p-3 text-xs space-y-2 ${
                          previewBuscaBanco.itensInfo?.possuiItensBaixados
                            ? "bg-emerald-50/90 border-emerald-300 text-emerald-950 dark:bg-emerald-950/30 dark:text-emerald-100"
                            : "bg-amber-50/90 border-amber-300 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold flex items-center gap-1.5">
                            {previewBuscaBanco.itensInfo?.possuiItensBaixados ? (
                              <>
                                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                                <span>
                                  Conta #{previewBuscaBanco.cabecalho?.numeroContaHospital} com{" "}
                                  <strong>{previewBuscaBanco.itensInfo.totalItens} itens baixados</strong> (
                                  {formatCurrency(previewBuscaBanco.itensInfo.valorTotal)})
                                </span>
                              </>
                            ) : (
                              <>
                                <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                                <span>
                                  {previewBuscaBanco.somenteAtendimento
                                    ? `Atendimento #${previewBuscaBanco.cabecalho?.numeroAtendimento} localizado sem conta faturada no hospital ainda — `
                                    : `Conta #${previewBuscaBanco.cabecalho?.numeroContaHospital} localizada apenas com `}
                                  <strong>cabeçalho (sem itens baixados ainda)</strong>
                                </span>
                              </>
                            )}
                          </div>
                          <Badge variant="outline" className="text-[10px] bg-white/80">
                            Fonte: {previewBuscaBanco.configSource}
                          </Badge>
                        </div>

                        {previewBuscaBanco.itensInfo?.possuiItensBaixados ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/70">
                            <span>
                              O hospital já possui itens nesta conta. Se você optar por importá-los, será gravada uma versão para revisão; ausência de comparação completa mantém a auditoria pendente.
                            </span>
                          </div>
                        ) : (
                          <p className="text-[11px] opacity-90">
                            {previewBuscaBanco.somenteAtendimento
                              ? "Os dados do atendimento foram preenchidos para criar a conta no portal da Safatle (sem Nº da Conta ainda). Após faturar no sistema do hospital, clique em \"Buscar Conta no Banco\" no "
                              : "Como o sistema do hospital ainda não possui as baixas de farmácia/setores para esta conta, ela será aberta no "}
                            <strong>Setor 2 (Faturamento)</strong> com os dados do paciente preenchidos para lançamento no ERP.
                          </p>
                        )}

                        {previewBuscaBanco.contaExistenteNaEsteira && (
                          <div className="rounded bg-red-100/90 border border-red-300 px-2.5 py-1.5 text-red-900 font-medium flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                            Atenção: Esta conta já consta na Esteira (ID #{previewBuscaBanco.contaExistenteNaEsteira.id} — Setor:{" "}
                            {previewBuscaBanco.contaExistenteNaEsteira.setorAtual}).
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox"
                      checked={recSincronizarItensDoBanco && previewBancoAtualValido}
                      disabled={!previewBancoAtualValido}
                      onChange={(e) => setRecSincronizarItensDoBanco(e.target.checked && previewBancoAtualValido)}
                      className="mt-1 h-4 w-4 rounded" />
                    <span>Importar itens do banco ao cadastrar (opcional).
                      {!previewBancoAtualValido && <span className="block text-xs text-muted-foreground">Disponível somente após Buscar Conta retornar itens para os dados atuais. Cadastro manual não consulta nem importa itens.</span>}
                    </span>
                  </label>
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Hospital (Estabelecimento) *</Label>
                      <Select value={recHospitalId} onValueChange={alterarHospitalRecepcao}>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione o hospital de origem..." />
                        </SelectTrigger>
                        <SelectContent>
                          {hospitais
                            .filter((h: any) => h.id !== 2160001)
                            .map((h: any) => (
                              <SelectItem key={h.id} value={String(h.id)}>
                                {h.nome}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Convênio (Plano de Saúde)</Label>
                      <Select value={recConvenioId} onValueChange={(value) => { invalidarBuscaBanco(); setRecConvenioId(value); setRecConvenioNomeBanco(""); }}>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione o convênio..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="nenhum">Definir depois / Via XML</SelectItem>
                          {listaConvenios
                            .filter(
                              (c: any) =>
                                !recHospitalId ||
                                !c.estabelecimentoId ||
                                Number(c.estabelecimentoId) === Number(recHospitalId)
                            )
                            .map((c: any) => (
                              <SelectItem key={c.id} value={String(c.id)}>
                                {c.nome}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2 space-y-2 relative">
                      <div className="flex items-center justify-between">
                        <Label>Nome do Paciente *</Label>
                        <span className="text-[11px] text-muted-foreground">
                          Busca automática de pacientes recorrentes
                        </span>
                      </div>
                      <Input
                        value={recNomePaciente}
                        onChange={(e) => {
                          invalidarBuscaBanco();
                          setRecNomePaciente(e.target.value);
                          setMostrarSugestoesPaciente(true);
                        }}
                        onFocus={() => setMostrarSugestoesPaciente(true)}
                        placeholder="Digite o nome do paciente ou escolha uma sugestão de nome..."
                        required
                      />
                      {mostrarSugestoesPaciente &&
                        recNomePaciente.trim().length >= 2 &&
                        (sugestoesPacientes?.length || 0) > 0 && (
                          <div className="absolute z-30 left-0 right-0 top-[68px] rounded-lg border bg-popover shadow-lg max-h-60 overflow-y-auto divide-y">
                            <div className="px-3 py-1.5 bg-muted/60 text-[11px] font-semibold text-muted-foreground flex items-center justify-between">
                              <span>
                                Pacientes já cadastrados ({sugestoesPacientes?.length}) — clique para preencher apenas o nome
                              </span>
                              <button
                                type="button"
                                className="text-xs hover:underline"
                                onClick={() => setMostrarSugestoesPaciente(false)}
                              >
                                Fechar
                              </button>
                            </div>
                            {sugestoesPacientes?.map((sug: any, idx: number) => (
                              <button
                                key={`${sug.nomePaciente}-${idx}`}
                                type="button"
                                className="w-full text-left px-3 py-2 hover:bg-primary/10 transition-colors flex items-center justify-between gap-2"
                                onClick={() => {
                                  invalidarBuscaBanco();
                                  setRecNomePaciente(sug.nomePaciente);
                                  setMostrarSugestoesPaciente(false);
                                  toast.success(
                                    "Nome selecionado. Hospital, convênio e dados do atendimento atual foram preservados."
                                  );
                                }}
                              >
                                <div>
                                  <div className="font-semibold text-sm">{sug.nomePaciente}</div>
                                  <div className="text-xs text-muted-foreground">
                                    {sug.hospitalNome || "Hospital"} •{" "}
                                    {sug.convenioNome || "Convênio"}
                                    {sug.ultimaGuia ? ` • Última Guia: #${sug.ultimaGuia}` : ""}
                                  </div>
                                </div>
                                <Badge variant="secondary" className="text-[10px] shrink-0">
                                  {sug.totalContasAnteriores || 1} conta(s)
                                </Badge>
                              </button>
                            ))}
                          </div>
                        )}
                    </div>

                    <div className="space-y-2">
                      <Label>Tipo de Atendimento *</Label>
                      <Select
                        value={recTipoAtendimento}
                        onValueChange={(v: any) => { invalidarBuscaBanco(); setRecTipoAtendimento(v); }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="internacao">Internação</SelectItem>
                          <SelectItem value="pronto_socorro">Pronto Socorro / Urgência</SelectItem>
                          <SelectItem value="ambulatorio_sadt">Ambulatório / SADT</SelectItem>
                          <SelectItem value="hospital_dia">Hospital Dia</SelectItem>
                          <SelectItem value="cirurgico">Cirúrgico</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Nº do Atendimento / Prontuário no Hospital</Label>
                      <Input
                        value={recNumeroAtendimento}
                        onChange={(e) => { invalidarBuscaBanco(); setRecNumeroAtendimento(e.target.value); }}
                        placeholder="Ex: 1049281"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Nº da Guia / Conta (se já houver)</Label>
                      <Input
                        value={recNumeroGuia}
                        onChange={(e) => { invalidarBuscaBanco(); setRecNumeroGuia(e.target.value); }}
                        placeholder="Opcional (será preenchido pelo XML)"
                      />
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label>Data de Entrada (Internação) *</Label>
                      <Input
                        type="date"
                        value={recDataEntrada}
                        onChange={(e) => { invalidarBuscaBanco(); setRecDataEntrada(e.target.value); }}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Data da Alta *</Label>
                      <Input
                        type="date"
                        value={recDataAlta}
                        onChange={(e) => { invalidarBuscaBanco(); setRecDataAlta(e.target.value); }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Data do Recebimento na Safatle *</Label>
                      <Input
                        type="date"
                        value={recDataRecebimento}
                        onChange={(e) => { invalidarBuscaBanco(); setRecDataRecebimento(e.target.value); }}
                        required
                      />
                    </div>
                  </div>

                  {previewCicloRecepcao && (
                    <div
                      className={`rounded-lg border px-4 py-3 text-xs space-y-1.5 ${
                        previewCicloRecepcao.avaliacao.entregaHospitalAposCorteOrigem
                          ? "bg-amber-50/90 border-amber-300 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
                          : previewCicloRecepcao.avaliacao.entregaHospitalComSlaCurto
                            ? "bg-orange-50/80 border-orange-300 text-orange-950 dark:bg-orange-950/30 dark:text-orange-100"
                            : "bg-indigo-50/70 border-indigo-200 text-indigo-950 dark:bg-indigo-950/30 dark:text-indigo-100"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold flex items-center gap-1.5">
                          <CalendarDays className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                          Janela de Fechamento Alvo:{" "}
                          <strong className="font-mono">
                            {previewCicloRecepcao.avaliacao.competenciaFaturamento}
                          </strong>
                          {previewCicloRecepcao.avaliacao.janelaFechamento === 2
                            ? " (2ª Quinzena)"
                            : ""}{" "}
                          • Corte em{" "}
                          <strong>
                            {previewCicloRecepcao.avaliacao.dataCorteConvenioFormatada}
                          </strong>
                        </span>
                        <Badge variant="outline" className="text-[10px] bg-background">
                          {previewCicloRecepcao.convenioNome
                            ? `${previewCicloRecepcao.convenioNome} • ${previewCicloRecepcao.avaliacao.resumoRegraCurto}`
                            : "Sem convênio selecionado (Mês Civil padrão)"}
                        </Badge>
                      </div>
                      {previewCicloRecepcao.avaliacao.entregaHospitalAposCorteOrigem && (
                        <div className="font-medium text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          Atenção: Pela data da alta, esta conta pertencia à janela{" "}
                          <strong>{previewCicloRecepcao.avaliacao.competenciaOrigem}</strong> (corte{" "}
                          {previewCicloRecepcao.avaliacao.dataCorteOrigemFormatada}), mas o hospital entregou após o corte — será apurada como{" "}
                          <strong>Perda de Janela por Atraso do Hospital</strong> e rolada para{" "}
                          {previewCicloRecepcao.avaliacao.competenciaFaturamento}.
                        </div>
                      )}
                      {!previewCicloRecepcao.avaliacao.entregaHospitalAposCorteOrigem &&
                        previewCicloRecepcao.avaliacao.entregaHospitalComSlaCurto && (
                          <div className="font-medium text-orange-800 dark:text-orange-200 flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-orange-600" />
                            Entrega Hospitalar em cima do corte (&lt;{" "}
                            {previewCicloRecepcao.avaliacao.slaMinimoHospitalHoras}h antes de{" "}
                            {previewCicloRecepcao.avaliacao.dataCorteOrigemFormatada}): prioridade máxima de envio hoje!
                          </div>
                        )}
                    </div>
                  )}
                  {infoDatasRecepcao && (
                    <div className="flex flex-wrap items-center gap-4 rounded-lg bg-muted/60 px-4 py-2.5 text-xs">
                      <span>
                        <strong>Permanência no Hospital:</strong> {infoDatasRecepcao.diasInternado} dia(s)
                      </span>
                      <span>•</span>
                      <span>
                        <strong>Tempo Alta → Entrega na Safatle:</strong>{" "}
                        <span
                          className={
                            infoDatasRecepcao.diasAtrasoEntregaHospital > 10
                              ? "text-red-600 font-bold"
                              : "text-emerald-700 font-semibold"
                          }
                        >
                          {infoDatasRecepcao.diasAtrasoEntregaHospital} dia(s) após a alta
                        </span>
                      </span>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>Observações da Recepção</Label>
                    <Textarea
                      rows={2}
                      value={recObservacoes}
                      onChange={(e) => setRecObservacoes(e.target.value)}
                      placeholder="Ex: Prontuário físico completo, aguardando descrição cirúrgica, prioridade UTI..."
                    />
                  </div>

                  <div className="rounded-lg border p-4 bg-blue-50/40 dark:bg-blue-950/20 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={recEncaminharDireto}
                          onChange={(e) => setRecEncaminharDireto(e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        Encaminhar imediatamente para o Setor de Faturamento ao salvar
                      </label>

                      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          checked={manterDadosFixos}
                          onChange={(e) => setManterDadosFixos(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-gray-300"
                        />
                        Manter Hospital/Convênio para digitação rápida em lote
                      </label>
                    </div>

                    {recEncaminharDireto && (
                      <div className="grid sm:grid-cols-2 gap-3 pt-1">
                        <div className="space-y-1">
                          <Label className="text-xs">
                            Atribuir a um Faturista específico (Opcional)
                          </Label>
                          <Select value={recFaturistaId} onValueChange={setRecFaturistaId}>
                            <SelectTrigger className="h-9 bg-background">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="fila_geral">
                                Deixar na Fila Geral do Setor de Faturamento
                              </SelectItem>
                              {colaboradores.map((u: any) => (
                                <SelectItem key={u.id} value={String(u.id)}>
                                  {u.nome}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end gap-3 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setAbaPrincipal("esteira")}
                    >
                      Ver Fila da Esteira
                    </Button>
                    <Button
                      type="submit"
                      disabled={cadastrarMutation.isPending}
                      className="gap-2 px-6"
                    >
                      <Plus className="h-4 w-4" />
                      {cadastrarMutation.isPending
                        ? "Registrando..."
                        : "Cadastrar Conta e Continuar"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Card Lateral de Instruções do Fluxo */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Fluxo Automático da Conta</CardTitle>
                <CardDescription>
                  O que acontece após o cadastro na Recepção:
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <div className="flex gap-3">
                  <Badge className="h-6 w-6 rounded-full p-0 flex items-center justify-center shrink-0">
                    1
                  </Badge>
                  <div>
                    <p className="font-semibold">Recepção → Faturamento</p>
                    <p className="text-xs text-muted-foreground">
                      A conta entra na fila do faturista com a data de entrada, alta, recebimento e hospital vinculado.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Badge className="h-6 w-6 rounded-full p-0 flex items-center justify-center shrink-0">
                    2
                  </Badge>
                  <div>
                    <p className="font-semibold">Lançamento no ERP + Importação XML</p>
                    <p className="text-xs text-muted-foreground">
                      Após digitar no sistema do hospital, o faturista anexa o XML. O sistema envia o XML automaticamente para o estabelecimento do hospital e para o módulo <strong>Conta Convênio</strong>.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Badge className="h-6 w-6 rounded-full p-0 flex items-center justify-center shrink-0">
                    3
                  </Badge>
                  <div>
                    <p className="font-semibold">Auditoria Interna (Motor de Regras)</p>
                    <p className="text-xs text-muted-foreground">
                      O Motor de Regras compara automaticamente os itens com os gabaritos do hospital/Safatle. Se houver erro, devolve ao faturista contabilizando no relatório de qualidade.
                    </p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <Badge className="h-6 w-6 rounded-full p-0 flex items-center justify-center shrink-0">
                    4
                  </Badge>
                  <div>
                    <p className="font-semibold">Auditoria Externa → Limpeza Pós</p>
                    <p className="text-xs text-muted-foreground">
                      Após a auditoria externa, avança para Limpeza de Prontuários, importa o XML corrigido e dispara o envio automático ao convênio.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ====
            ABA 2: ESTEIRA OPERACIONAL DOS 6 SETORES
           ==== */}
        {abaPrincipal === "esteira" && !podeConsultarSetores && (
          <Card role="status">
            <CardHeader>
              <CardTitle>Nenhum setor liberado</CardTitle>
              <CardDescription>
                Seu perfil não possui setores autorizados na esteira. Solicite ao gestor a configuração do seu acesso.
              </CardDescription>
            </CardHeader>
          </Card>
        )}
        {abaPrincipal === "esteira" && podeListarContas && (
          <Card className="shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    {setorSelecionado === "todos"
                      ? "Contas dos Setores Liberados"
                      : SETORES_CONFIG.find((s) => s.id === setorSelecionado)?.nome}
                  </CardTitle>
                  <CardDescription>
                    {setorSelecionado === "todos"
                      ? "Visão consolidada apenas dos setores autorizados no seu perfil"
                      : SETORES_CONFIG.find((s) => s.id === setorSelecionado)?.descricao}
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(meuPerfil?.isGestorFabrica || setoresVisiveis.length > 1) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSetorSelecionado("todos")}
                      className={setorSelecionado === "todos" ? "bg-primary/10 border-primary font-semibold" : ""}
                    >
                      Ver Todos os Setores Liberados
                    </Button>
                  )}

                  {setoresVisiveis.some((s) => s.id === "faturamento") &&
                    setoresVisiveis.length > 1 && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSetorSelecionado("faturamento");
                          setFiltroFilaRapida("todas");
                        }}
                        className={
                          setorSelecionado === "faturamento"
                            ? "bg-amber-50 border-amber-400 text-amber-900 font-semibold"
                            : ""
                        }
                      >
                        Contas Encaminhadas p/ Faturamento
                      </Button>
                    )}

                  {(setorSelecionado === "faturamento" || setorSelecionado === "recepcao") && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setModalLoteInternacaoFatOpen(true)}
                        className="gap-1.5 border-emerald-300 text-emerald-800 bg-emerald-50/70 hover:bg-emerald-100"
                        title="Suba 1 único XML contendo várias contas de internação para distribuir automaticamente cada conta na fila do Faturamento"
                      >
                        <Layers className="h-4 w-4" />
                        Importar XML de Lote (Internação)
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          vincularLoteMutation.mutate({
                            hospitalEstabelecimentoId:
                              hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
                          })
                        }
                        disabled={vincularLoteMutation.isPending}
                        className="gap-1.5 border-blue-300 text-blue-700 hover:bg-blue-50"
                      >
                        <Link2 className="h-4 w-4" />
                        {vincularLoteMutation.isPending
                          ? "Sincronizando..."
                          : "Vincular Automático c/ Lotes XML"}
                      </Button>
                    </>
                  )}

                  {podeRecepcionar && (
                    <Button
                      size="sm"
                      onClick={() => setAbaPrincipal("recepcao")}
                      className="gap-1.5"
                    >
                      <Plus className="h-4 w-4" />
                      Nova Conta na Recepção
                    </Button>
                  )}
                </div>
              </div>

              <p role="status" className="text-xs text-muted-foreground pt-2">
                {listagemAtual.estado === "pronto"
                  ? descreverAmostraPainelTv(contasListaBruta.length, listagemData?.total, LIMITE_AMOSTRA_SETOR)
                  : `AMOSTRA da página (até ${LIMITE_AMOSTRA_SETOR} contas): ${mensagemEstadoPainelTv(listagemAtual.estado)}. Atalhos indisponíveis até atualizar.`}
              </p>
              {/* Atalhos Rápidos de Fila (Minhas Contas / Fila Geral / Devolvidas) */}
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "todas" ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setFiltroFilaRapida("todas")}
                >
                  Todas da Amostra ({contasListaBruta.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "minhas" ? "default" : "outline"}
                  className="h-7 text-xs gap-1"
                  onClick={() => setFiltroFilaRapida("minhas")}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Minhas Contas (
                  {
                    contasListaBruta.filter(
                      (c: any) =>
                        meuPerfil?.usuarioId &&
                        (c.responsavelAtualId === meuPerfil.usuarioId ||
                          c.faturistaId === meuPerfil.usuarioId)
                    ).length
                  }
                  )
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "fila_geral" ? "default" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setFiltroFilaRapida("fila_geral")}
                >
                  Fila Geral Disponível (
                  {
                    contasListaBruta.filter(
                      (c: any) => !c.responsavelAtualId && c.statusSetor === "fila"
                    ).length
                  }
                  )
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "devolvidas" ? "destructive" : "outline"}
                  className="h-7 text-xs"
                  onClick={() => setFiltroFilaRapida("devolvidas")}
                >
                  Devolvidas c/ Erro (
                  {contasListaBruta.filter((c: any) => c.statusSetor === "devolvido_erro").length})
                </Button>
              </div>

              {/*Atalhos Extras de Prazo (25d Alta & 60h Safatle) */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "guia_vencida_25d" ? "destructive" : "outline"}
                  className={`h-7 text-xs gap-1 ${
                    filtroFilaRapida !== "guia_vencida_25d" &&
                    resumoPrazosSetor.guiasVencidas25d > 0
                      ? "border-red-400 text-red-700 bg-red-50/70 hover:bg-red-100 dark:bg-red-950/30 dark:text-red-300"
                      : filtroFilaRapida !== "guia_vencida_25d"
                        ? "border-blue-300 text-blue-700 dark:text-blue-300"
                        : ""
                  }`}
                  onClick={() => setFiltroFilaRapida("guia_vencida_25d")}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Vencimento Guia &gt; {PRAZO_VENCIMENTO_GUIA_DIAS}d Alta (
                  {resumoPrazosSetor.guiasVencidas25d})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "sla_60h_estourado" ? "destructive" : "outline"}
                  className={`h-7 text-xs gap-1 ${
                    filtroFilaRapida !== "sla_60h_estourado" &&
                    resumoPrazosSetor.sla60hEstourado > 0
                      ? "border-red-400 text-red-700 bg-red-50/70 hover:bg-red-100 dark:bg-red-950/30 dark:text-red-300"
                      : ""
                  }`}
                  onClick={() => setFiltroFilaRapida("sla_60h_estourado")}
                >
                  <Timer className="h-3.5 w-3.5" />
                  Prazo Faturamento &gt; {PRAZO_FATURAMENTO_SAFATLE_HORAS}h Safatle (
                  {resumoPrazosSetor.sla60hEstourado})
                </Button>
              </div>

              {/* Painel de Gestão de Prazos do Faturamento (Vencimento Guia 25d da Alta & SLA 60h Chegada Safatle) */}
              {contasListaBruta.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                  <div
                    onClick={() =>
                      setFiltroFilaRapida(
                        filtroFilaRapida === "guia_vencida_25d" ? "todas" : "guia_vencida_25d"
                      )
                    }
                    className={`cursor-pointer rounded-lg border px-3.5 py-2.5 text-xs transition-all flex flex-wrap items-center justify-between gap-3 ${
                      resumoPrazosSetor.guiasVencidas25d > 0
                        ? "bg-red-50/70 dark:bg-red-950/25 border-red-300 dark:border-red-800"
                        : "bg-blue-50/60 dark:bg-blue-950/25 border-blue-200 dark:border-blue-800"
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="font-semibold flex items-center gap-1.5 text-blue-700 dark:text-blue-300">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        Prazo de Vencimento das Guias ({PRAZO_VENCIMENTO_GUIA_DIAS} dias da Data Alta)
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        A guia não pode ficar sem entregar em {PRAZO_VENCIMENTO_GUIA_DIAS} dias após a alta hospitalar.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Badge
                        variant="outline"
                        className="bg-blue-100/80 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-200 text-[10px]"
                      >
                        No prazo: {resumoPrazosSetor.guiasNoPrazo25d}
                      </Badge>
                      {resumoPrazosSetor.guiasEmAtencao20a25d > 0 && (
                        <Badge
                          variant="outline"
                          className="bg-amber-100 text-amber-800 border-amber-300 text-[10px]"
                        >
                          20–25d: {resumoPrazosSetor.guiasEmAtencao20a25d}
                        </Badge>
                      )}
                      <Badge
                        variant={resumoPrazosSetor.guiasVencidas25d > 0 ? "destructive" : "secondary"}
                        className="text-[10px]"
                      >
                        Vencidas (&gt;{PRAZO_VENCIMENTO_GUIA_DIAS}d): {resumoPrazosSetor.guiasVencidas25d}
                      </Badge>
                    </div>
                  </div>

                  <div
                    onClick={() =>
                      setFiltroFilaRapida(
                        filtroFilaRapida === "sla_60h_estourado" ? "todas" : "sla_60h_estourado"
                      )
                    }
                    className={`cursor-pointer rounded-lg border px-3.5 py-2.5 text-xs transition-all flex flex-wrap items-center justify-between gap-3 ${
                      resumoPrazosSetor.sla60hEstourado > 0
                        ? "bg-red-50/70 dark:bg-red-950/25 border-red-300 dark:border-red-800"
                        : "bg-slate-50/80 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div
                        className={`font-semibold flex items-center gap-1.5 ${
                          resumoPrazosSetor.sla60hEstourado > 0
                            ? "text-red-700 dark:text-red-400"
                            : "text-foreground"
                        }`}
                      >
                        <Timer className="h-3.5 w-3.5 shrink-0 text-primary" />
                        Prazo de Faturamento Safatle ({PRAZO_FATURAMENTO_SAFATLE_HORAS}h da chegada na Safatle)
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Tempo máximo de {PRAZO_FATURAMENTO_SAFATLE_HORAS} horas a partir da chegada na Safatle para fazer a conta.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Badge
                        variant="outline"
                        className="bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 text-[10px]"
                      >
                        Até {PRAZO_FATURAMENTO_SAFATLE_HORAS}h: {resumoPrazosSetor.sla60hNoPrazo}
                      </Badge>
                      {resumoPrazosSetor.sla60hEmAtencao > 0 && (
                        <Badge
                          variant="outline"
                          className="bg-amber-100 text-amber-800 border-amber-300 text-[10px]"
                        >
                          48–60h: {resumoPrazosSetor.sla60hEmAtencao}
                        </Badge>
                      )}
                      <Badge
                        variant={resumoPrazosSetor.sla60hEstourado > 0 ? "destructive" : "secondary"}
                        className="text-[10px]"
                      >
                        Acima de {PRAZO_FATURAMENTO_SAFATLE_HORAS}h: {resumoPrazosSetor.sla60hEstourado}
                      </Badge>
                    </div>
                  </div>
                </div>
              )}

              {/* Barra de Filtros */}
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "fecha_3d" ? "default" : "outline"}
                  className={`h-7 text-xs gap-1 ${
                    filtroFilaRapida !== "fecha_3d" && resumoPrazosSetor.fechaProximos3d > 0
                      ? "border-indigo-400 text-indigo-800 bg-indigo-50/80 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:text-indigo-200"
                      : ""
                  }`}
                  onClick={() =>
                    setFiltroFilaRapida(
                      filtroFilaRapida === "fecha_3d" ? "todas" : "fecha_3d"
                    )
                  }
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Fecha ≤ 3d no Convênio ({resumoPrazosSetor.fechaProximos3d})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filtroFilaRapida === "represadas_hospital" ? "default" : "outline"}
                  className={`h-7 text-xs gap-1 ${
                    filtroFilaRapida !== "represadas_hospital" &&
                    resumoPrazosSetor.represadasHospital > 0
                      ? "border-amber-400 text-amber-900 bg-amber-50/80 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200"
                      : ""
                  }`}
                  onClick={() =>
                    setFiltroFilaRapida(
                      filtroFilaRapida === "represadas_hospital"
                        ? "todas"
                        : "represadas_hospital"
                    )
                  }
                >
                  <Building2 className="h-3.5 w-3.5" />
                  Perda Janela: Atraso Hospital ({resumoPrazosSetor.represadasHospital})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    filtroFilaRapida === "represadas_safatle" ? "destructive" : "outline"
                  }
                  className={`h-7 text-xs gap-1 ${
                    filtroFilaRapida !== "represadas_safatle" &&
                    resumoPrazosSetor.represadasSafatle > 0
                      ? "border-red-400 text-red-800 bg-red-50/80 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-200"
                      : ""
                  }`}
                  onClick={() =>
                    setFiltroFilaRapida(
                      filtroFilaRapida === "represadas_safatle"
                        ? "todas"
                        : "represadas_safatle"
                    )
                  }
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Perda Janela: Atraso Safatle ({resumoPrazosSetor.represadasSafatle})
                </Button>

                <div className="ml-auto flex items-center gap-1.5">
                  <Label className="text-xs text-muted-foreground whitespace-nowrap">
                    Janela / Competência:
                  </Label>
                  <Input
                    type="month"
                    value={
                      competenciaEsteiraFiltro === "todas"
                        ? ""
                        : competenciaEsteiraFiltro
                    }
                    onChange={(e) =>
                      setCompetenciaEsteiraFiltro(e.target.value || "todas")
                    }
                    className="h-7 w-36 text-xs"
                    title="Filtra a esteira pela competência de fechamento calculada pelo calendário de cada convênio"
                  />
                  {competenciaEsteiraFiltro !== "todas" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setCompetenciaEsteiraFiltro("todas")}
                    >
                      Todas
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3">
                <div className="relative">
                  <Search className="h-4 w-4 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    placeholder="Buscar paciente, guia, atend..."
                    value={buscaTexto}
                    onChange={(e) => setBuscaTexto(e.target.value)}
                  />
                </div>

                <Select
                  value={hospitalFiltro}
                  onValueChange={(val) => {
                    setHospitalFiltro(val);
                    if (val !== "todos" && convenioFiltro !== "todos") {
                      const convAtual = listaConvenios.find(
                        (c: any) => String(c.id) === convenioFiltro
                      );
                      if (
                        convAtual?.estabelecimentoId &&
                        Number(convAtual.estabelecimentoId) !== Number(val)
                      ) {
                        setConvenioFiltro("todos");
                      }
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Filtrar Hospital..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Hospitais</SelectItem>
                    {hospitais
                      .filter((h: any) => h.id !== 2160001)
                      .map((h: any) => (
                        <SelectItem key={h.id} value={String(h.id)}>
                          {h.nome}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>

                <Select value={convenioFiltro} onValueChange={setConvenioFiltro}>
                  <SelectTrigger>
                    <SelectValue placeholder="Filtrar Convênio..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Convênios</SelectItem>
                    {listaConvenios
                      .filter(
                        (c: any) =>
                          hospitalFiltro === "todos" ||
                          !c.estabelecimentoId ||
                          Number(c.estabelecimentoId) === Number(hospitalFiltro)
                      )
                      .map((c: any) => {
                        const hospitalNome =
                          hospitalFiltro === "todos" && c.estabelecimentoId
                            ? hospitais.find(
                                (h: any) => Number(h.id) === Number(c.estabelecimentoId)
                              )?.nome
                            : null;
                        return (
                          <SelectItem key={c.id} value={String(c.id)}>
                            {hospitalNome ? `${c.nome} · ${hospitalNome}` : c.nome}
                          </SelectItem>
                        );
                      })}
                  </SelectContent>
                </Select>

                <Select value={statusFiltro} onValueChange={setStatusFiltro}>
                  <SelectTrigger>
                    <SelectValue placeholder="Status no Setor..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Status</SelectItem>
                    <SelectItem value="fila">Aguardando na Fila</SelectItem>
                    <SelectItem value="em_andamento">Em Andamento</SelectItem>
                    <SelectItem value="devolvido_erro">Devolvido com Erro (Retrabalho)</SelectItem>
                    <SelectItem value="concluido">Concluído</SelectItem>
                  </SelectContent>
                </Select>

                <Select value={faturistaFiltro} onValueChange={setFaturistaFiltro}>
                  <SelectTrigger>
                    <SelectValue placeholder="Filtrar Faturista..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Colaboradores</SelectItem>
                    {colaboradores.map((u: any) => (
                      <SelectItem key={u.id} value={String(u.id)}>
                        {u.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {setorSelecionado === "limpeza_prontuario" && (
                <>
                  <PainelLotesInternacaoLimpeza
                    hospitais={hospitais}
                    convenios={listaConvenios}
                    hospitalFiltro={hospitalFiltro}
                    convenioFiltro={convenioFiltro}
                    competenciaFiltro={competenciaEsteiraFiltro}
                    filtroLoteAtivo={filtroLoteInternacaoLimpeza}
                    onChangeFiltroLote={(filtro) => {
                      setFiltroLoteInternacaoLimpeza(filtro);
                      if (filtro) setFiltroLoteSadtLimpeza(null);
                    }}
                    onRecarregarEsteira={recarregarTudo}
                    acaoExternaLinha={acaoLinhaInternacaoLimpeza}
                    onLimparAcaoExternaLinha={() => setAcaoLinhaInternacaoLimpeza(null)}
                    onAbrirUploadIndividualFallback={(contaIndividual) => {
                      setContaAlvoXml(contaIndividual);
                      setEtapaXml("limpeza_final");
                      setArquivoXmlFile(null);
                      setArquivoXmlHonorariosFile(null);
                      setModalXmlOpen(true);
                    }}
                  />
                  <PainelLotesSadtLimpeza
                    hospitais={hospitais}
                    convenios={listaConvenios}
                    hospitalFiltro={hospitalFiltro}
                    convenioFiltro={convenioFiltro}
                    competenciaFiltro={competenciaEsteiraFiltro}
                    filtroLoteAtivo={filtroLoteSadtLimpeza}
                    onChangeFiltroLote={(filtro) => {
                      setFiltroLoteSadtLimpeza(filtro);
                      if (filtro) setFiltroLoteInternacaoLimpeza(null);
                    }}
                    onRecarregarEsteira={recarregarTudo}
                    acaoExternaLinha={acaoLinhaSadtLimpeza}
                    onLimparAcaoExternaLinha={() => setAcaoLinhaSadtLimpeza(null)}
                    onAbrirUploadIndividualFallback={(contaIndividual) => {
                      setContaAlvoXml(contaIndividual);
                      setEtapaXml("limpeza_final");
                      setArquivoXmlFile(null);
                      setArquivoXmlHonorariosFile(null);
                      setModalXmlOpen(true);
                    }}
                  />
                </>
              )}

              {/* Barra de Ações em Lote quando há contas selecionadas */}
              {selecionadas.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-primary/10 border border-primary/30 rounded-lg px-4 py-2.5 mt-3">
                  <span className="text-sm font-semibold">
                    {selecionadas.length} conta(s) selecionada(s)
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => assumirMutation.mutate({ contaIds: selecionadas })}
                    >
                      <UserCheck className="h-4 w-4 mr-1.5" />
                      Assumir Selecionadas
                    </Button>
                    {podeGerenciarEquipe && (
                      <Select
                        onValueChange={(val) =>
                          atribuirResponsavelMutation.mutate({
                            contaIds: selecionadas,
                            responsavelId: val === "fila_geral" ? null : Number(val),
                          })
                        }
                      >
                        <SelectTrigger className="h-8 w-52 bg-background text-xs">
                          <SelectValue placeholder="Direcionar p/ Colaborador..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="fila_geral">Devolver p/ Fila Geral</SelectItem>
                          {colaboradores.map((u: any) => (
                            <SelectItem key={u.id} value={String(u.id)}>
                              Direcionar: {u.nome}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {setorSelecionado === "recepcao" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          transicionarMutation.mutate({
                            contaIds: selecionadas,
                            setorDestino: "faturamento",
                          })
                        }
                      >
                        <ArrowRight className="h-4 w-4 mr-1.5" />
                        Encaminhar p/ Faturamento
                      </Button>
                    )}
                    {setorSelecionado === "auditoria_interna" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          transicionarMutation.mutate({
                            contaIds: selecionadas,
                            setorDestino: "auditoria_externa",
                          })
                        }
                      >
                        <ArrowRight className="h-4 w-4 mr-1.5" />
                        Aprovar p/ Auditoria Externa
                      </Button>
                    )}
                    {setorSelecionado === "auditoria_externa" && (
                      <Button
                        size="sm"
                        onClick={() =>
                          transicionarMutation.mutate({
                            contaIds: selecionadas,
                            setorDestino: "limpeza_prontuario",
                          })
                        }
                      >
                        <ArrowRight className="h-4 w-4 mr-1.5" />
                        Enviar p/ Limpeza de Prontuários
                      </Button>
                    )}
                    {setorSelecionado === "faturamento" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setModalLoteInternacaoFatOpen(true)}
                        className="border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100"
                      >
                        <Layers className="h-4 w-4 mr-1.5" />
                        Importar XML de Lote p/ Selecionadas ({selecionadas.length})
                      </Button>
                    )}
                    {setorSelecionado === "limpeza_prontuario" && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const primeira = contasLista.find((c: any) =>
                              selecionadas.includes(c.id)
                            );
                            setAcaoLinhaInternacaoLimpeza({
                              nonce: Date.now(),
                              tipo: "agrupar_lote",
                              conta: primeira,
                              contaIdsSelecionadas: selecionadas,
                            });
                          }}
                          className="bg-background"
                        >
                          <Layers className="h-4 w-4 mr-1.5" />
                          Agrupar em Lote (#)
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const primeira = contasLista.find((c: any) =>
                              selecionadas.includes(c.id)
                            );
                            if (primeira) {
                              setAcaoLinhaInternacaoLimpeza({
                                nonce: Date.now(),
                                tipo: "upload_xml_limpo",
                                conta: primeira,
                                contaIdsSelecionadas: selecionadas,
                              });
                            }
                          }}
                          className="border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100"
                        >
                          <Upload className="h-4 w-4 mr-1.5" />
                          XML Limpo do Lote ({selecionadas.length})
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            const primeira = contasLista.find((c: any) =>
                              selecionadas.includes(c.id)
                            );
                            if (primeira) {
                              setAcaoLinhaInternacaoLimpeza({
                                nonce: Date.now(),
                                tipo: "enviar_lote",
                                conta: primeira,
                                contaIdsSelecionadas: selecionadas,
                              });
                            }
                          }}
                          className="bg-cyan-600 hover:bg-cyan-700 text-white"
                        >
                          <Send className="h-4 w-4 mr-1.5" />
                          Enviar Lote ao Convênio ({selecionadas.length})
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </CardHeader>

            <CardContent>
              {loadingContas ? (
                <div className="py-12 text-center text-muted-foreground">
                  Carregando contas da esteira...
                </div>
              ) : contasLista.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <Inbox className="h-10 w-10 text-muted-foreground mx-auto opacity-50" />
                  <p className="text-muted-foreground font-medium">
                    Nenhuma conta encontrada neste setor com os filtros atuais.
                  </p>
                  {setorSelecionado === "recepcao" && podeRecepcionar && (
                    <Button onClick={() => setAbaPrincipal("recepcao")} className="gap-2">
                      <Plus className="h-4 w-4" />
                      Cadastrar Primeira Conta na Recepção
                    </Button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <input
                            type="checkbox"
                            checked={
                              contasLista.length > 0 &&
                              selecionadas.length === contasLista.length
                            }
                            onChange={(e) =>
                              setSelecionadas(
                                e.target.checked ? contasLista.map((c: any) => c.id) : []
                              )
                            }
                          />
                        </TableHead>
                        <TableHead className="min-w-[13rem]">Paciente / Atendimento</TableHead>
                        <TableHead className="min-w-[9rem]">Hospital & Convênio</TableHead>
                        <TableHead className="min-w-[10.5rem]">Entrada / Alta / Receb.</TableHead>
                        <TableHead className="min-w-[7.5rem]">Setor & Status</TableHead>
                        <TableHead className="min-w-[10rem]">XML / Regras Auditoria</TableHead>
                        <TableHead className="min-w-[9.5rem]">Responsável / Fila</TableHead>
                        <TableHead className="text-right min-w-[11rem]">Ações do Setor</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {contasLista.map((conta: any) => {
                        const setorInfo = SETORES_CONFIG.find(
                          (s) =>
                            s.id ===
                            (conta.setorAtual === "recursos" || conta.setorAtual === "finalizado"
                              ? "enviado_convenio"
                              : conta.setorAtual)
                        );
                        const isChecked = selecionadas.includes(conta.id);
                        const alertaPrazo = calcularAlertasPrazoContaFabrica(conta);

                        return (
                          <TableRow
                            key={conta.id}
                            className={
                              alertaPrazo.deveDestacarLinhaComoErro
                                ? "bg-red-50/60 dark:bg-red-950/20"
                                : ""
                            }
                          >
                            <TableCell>
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelecionadas([...selecionadas, conta.id]);
                                  } else {
                                    setSelecionadas(
                                      selecionadas.filter((id) => id !== conta.id)
                                    );
                                  }
                                }}
                              />
                            </TableCell>

                            <TableCell className="max-w-[20rem] xl:max-w-[24rem] 2xl:max-w-[30rem]">
                              <div className="font-semibold text-foreground">
                                {conta.nomePaciente}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                                <Badge variant="outline" className="text-[10px] py-0">
                                  {TIPO_ATENDIMENTO_LABELS[conta.tipoAtendimento] ||
                                    conta.tipoAtendimento}
                                </Badge>
                                {conta.numeroContaHospital && (
                                  <span className="font-mono text-indigo-700 dark:text-indigo-300">
                                    Conta: #{conta.numeroContaHospital}
                                  </span>
                                )}
                                {conta.numeroAtendimento && (
                                  <span>Atend: #{conta.numeroAtendimento}</span>
                                )}
                                {conta.numeroGuia && (
                                  <span className="font-mono text-primary">
                                    Guia: #{conta.numeroGuia}
                                  </span>
                                )}
                                {conta.numeroLote && (
                                  <Badge
                                    variant="secondary"
                                    className="text-[10px] py-0 font-mono bg-blue-100 text-blue-800"
                                  >
                                    Lote XML: #{conta.numeroLote}
                                  </Badge>
                                )}
                              </div>
                              {alertaPrazo.guiaVencida25Dias && (
                                <div className="mt-1 text-xs text-red-600 dark:text-red-400 font-medium flex items-center gap-1">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                  Alerta Venc. Guia ({PRAZO_VENCIMENTO_GUIA_DIAS}d):{" "}
                                  {alertaPrazo.diasDesdeAlta}d pós-alta (venceu em{" "}
                                  {alertaPrazo.dataVencimentoGuiaFormatada}) • Parada há{" "}
                                  {alertaPrazo.tempoParadoSetorFormatado} no setor
                                </div>
                              )}
                              {alertaPrazo.guiaEmAlertaPreventivo && (
                                <div className="mt-1 text-xs text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1">
                                  <Clock className="h-3.5 w-3.5 shrink-0" />
                                  Atenção Venc. Guia: {alertaPrazo.diasDesdeAlta}d pós-alta (restam{" "}
                                  {alertaPrazo.diasRestantesGuia}d p/ {PRAZO_VENCIMENTO_GUIA_DIAS}d) •{" "}
                                  {alertaPrazo.tempoParadoSetorFormatado} no setor
                                </div>
                              )}
                              {alertaPrazo.prazoFaturamento60hEstourado && (
                                <div className="mt-1 text-xs text-red-600 dark:text-red-400 font-medium flex items-center gap-1">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                  Prazo Faturamento ({PRAZO_FATURAMENTO_SAFATLE_HORAS}h) excedido:{" "}
                                  {alertaPrazo.horasDesdeChegadaSafatle}h desde chegada na Safatle (+
                                  {alertaPrazo.horasExcedidasFaturamento60h}h além do limite •{" "}
                                  {alertaPrazo.tempoParadoSetorFormatado} no setor)
                                </div>
                              )}
                              {conta.ultimoMotivoRetorno &&
                                conta.statusSetor === "devolvido_erro" && (
                                  <div className="mt-1 text-xs text-red-600 font-medium flex items-center gap-1">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                    Erro apontado: {conta.ultimoMotivoRetorno}
                                  </div>
                                )}
                            </TableCell>

                            <TableCell>
                              <div className="font-medium flex items-center gap-1 text-sm">
                                <Building2 className="h-3.5 w-3.5 text-primary shrink-0" />
                                {conta.hospitalNome}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {conta.convenioNome}
                                {conta.competenciaFaturamento && (
                                  <div className="mt-1 space-y-1">
                                    <Badge
                                      variant="outline"
                                      className={`text-[10px] py-0 font-normal ${
                                        conta.fechamentoProximo3Dias
                                          ? "bg-indigo-100 text-indigo-900 border-indigo-400 font-semibold dark:bg-indigo-950 dark:text-indigo-200"
                                          : "bg-slate-50 text-slate-700 border-slate-300 dark:bg-slate-900 dark:text-slate-300"
                                      }`}
                                      title={conta.resumoRegraFechamento || ""}
                                    >
                                      <CalendarDays className="h-2.5 w-2.5 mr-1 inline" />
                                      Janela {conta.competenciaFaturamento}
                                      {conta.janelaFechamento === 2 ? " (2ªQ)" : ""} • Corte{" "}
                                      {conta.dataCorteConvenioFormatada || "-"}
                                      {typeof conta.diasRestantesCorteAtivo === "number" &&
                                        !alertaPrazo.guiaEntregueConvenio && (
                                          <span className="ml-1 font-semibold">
                                            (
                                            {conta.diasRestantesCorteAtivo === 0
                                              ? "fecha hoje!"
                                              : conta.diasRestantesCorteAtivo > 0
                                                ? `${conta.diasRestantesCorteAtivo}d`
                                                : `vencido`}
                                            )
                                          </span>
                                        )}
                                    </Badge>
                                    {conta.perdeuJanelaOrigem && (
                                      <div>
                                        <Badge
                                          variant={
                                            conta.responsavelPerdaJanela === "safatle"
                                              ? "destructive"
                                              : "outline"
                                          }
                                          className={`text-[10px] py-0 ${
                                            conta.responsavelPerdaJanela === "hospital"
                                              ? "bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-950/50 dark:text-amber-200"
                                              : ""
                                          }`}
                                        >
                                          {conta.motivoRepresamentoJanela ===
                                          "atraso_hospital_pos_corte"
                                            ? `Perdeu ${conta.competenciaOrigem}: Hospital pós-corte`
                                            : conta.motivoRepresamentoJanela ===
                                                "atraso_hospital_sla_curto"
                                              ? `Perdeu ${conta.competenciaOrigem}: Hospital <${conta.slaMinimoHospitalHoras || 60}h`
                                              : `Perdeu ${conta.competenciaOrigem}: Atraso Safatle`}
                                        </Badge>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </TableCell>

                            <TableCell className="text-xs space-y-0.5">
                              <div>
                                <span className="text-muted-foreground">Ent:</span>{" "}
                                {formatDateStr(conta.dataEntrada)}
                              </div>
                              <div>
                                <span className="text-muted-foreground">Alta:</span>{" "}
                                {formatDateStr(conta.dataAlta)}
                                {alertaPrazo.possuiDataAlta && !alertaPrazo.guiaEntregueConvenio && (
                                  <div className="mt-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                                    Venc. Guia ({PRAZO_VENCIMENTO_GUIA_DIAS}d):{" "}
                                    {alertaPrazo.dataVencimentoGuiaFormatada}{" "}
                                    <span
                                      className={
                                        alertaPrazo.guiaVencida25Dias
                                          ? "text-red-600 dark:text-red-400 font-bold"
                                          : alertaPrazo.guiaEmAlertaPreventivo
                                            ? "text-amber-600 dark:text-amber-400 font-bold"
                                            : "text-blue-600 dark:text-blue-400 font-normal"
                                      }
                                    >
                                      (
                                      {alertaPrazo.guiaVencida25Dias
                                        ? `${alertaPrazo.diasDesdeAlta}d pós-alta • +${alertaPrazo.diasExcedidosGuia}d`
                                        : `restam ${alertaPrazo.diasRestantesGuia}d`}
                                      )
                                    </span>
                                  </div>
                                )}
                              </div>
                              <div>
                                <span className="text-muted-foreground">Safatle:</span>{" "}
                                <span className="font-medium">
                                  {formatDateStr(conta.dataRecebimentoSafatle)}
                                  {alertaPrazo.possuiDataRecebimentoSafatle &&
                                    alertaPrazo.contaPendenteFaturamento && (
                                      <div
                                        className={`mt-0.5 text-[11px] font-semibold ${
                                          alertaPrazo.prazoFaturamento60hEstourado
                                            ? "text-red-600 dark:text-red-400"
                                            : alertaPrazo.prazoFaturamento60hEmAlerta
                                              ? "text-amber-600 dark:text-amber-400"
                                              : "text-blue-600 dark:text-blue-400"
                                        }`}
                                      >
                                        Prazo {PRAZO_FATURAMENTO_SAFATLE_HORAS}h:{" "}
                                        {alertaPrazo.horasDesdeChegadaSafatle}h/
                                        {PRAZO_FATURAMENTO_SAFATLE_HORAS}h{" "}
                                        <span className="font-normal">
                                          (
                                          {alertaPrazo.prazoFaturamento60hEstourado
                                            ? `+${alertaPrazo.horasExcedidasFaturamento60h}h atraso`
                                            : `restam ${alertaPrazo.horasRestantesFaturamento60h}h`}
                                          )
                                        </span>
                                      </div>
                                    )}
                                </span>
                              </div>
                            </TableCell>

                            <TableCell>
                              <div className="space-y-1">
                                <Badge
                                  variant="outline"
                                  className={setorInfo?.corBadge || ""}
                                >
                                  {conta.setorAtual === "finalizado"
                                    ? "Finalizado"
                                    : setorInfo?.curto || conta.setorAtual}
                                </Badge>
                                {!alertaPrazo.guiaEntregueConvenio && (
                                  <div>
                                    <Badge
                                      variant={
                                        alertaPrazo.possuiAlertaCriticoPrazo
                                          ? "destructive"
                                          : "outline"
                                      }
                                      className={`text-[10px] ${
                                        !alertaPrazo.possuiAlertaCriticoPrazo
                                          ? "border-blue-300 text-blue-700 bg-blue-50/60 dark:bg-blue-950/40 dark:text-blue-300"
                                          : ""
                                      }`}
                                    >
                                      Parada: {alertaPrazo.tempoParadoSetorFormatado}
                                    </Badge>
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5">
                                  {conta.statusSetor === "devolvido_erro" ? (
                                    <Badge variant="destructive" className="text-[10px]">
                                      Devolvido c/ Erro ({conta.qtdRetrabalhos}x)
                                    </Badge>
                                  ) : conta.statusSetor === "em_andamento" ? (
                                    <Badge className="bg-blue-600 text-[10px]">
                                      Em Andamento
                                    </Badge>
                                  ) : conta.statusSetor === "concluido" ? (
                                    <Badge className="bg-emerald-600 text-[10px]">
                                      Concluído
                                    </Badge>
                                  ) : (
                                    <Badge variant="secondary" className="text-[10px]">
                                      Na Fila ({conta.horasNoSetorAtual}h)
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </TableCell>

                            <TableCell>
                              {conta.totalItensXml > 0 ? (
                                <div className="space-y-1 text-xs">
                                  <div className="font-semibold text-foreground">
                                    {!conta.arquivoXmlFinalId && !conta.arquivoXmlFaturamentoId && (
                                      <Badge
                                        variant="outline"
                                        className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] mr-1.5"
                                      >
                                        <Database className="h-2.5 w-2.5 mr-1" />
                                        Banco Hospital
                                      </Badge>
                                    )}
                                    {formatCurrency(
                                      conta.valorFaturadoFinal || conta.valorFaturadoInicial
                                    )}{" "}
                                    <span className="text-muted-foreground font-normal">
                                      ({conta.totalItensXml} itens)
                                    </span>
                                  </div>
                                  {(Boolean(
                                    conta.arquivoXmlFaturamentoId &&
                                      conta.arquivoXmlFinalId &&
                                      Number(conta.arquivoXmlFinalId) !==
                                        Number(conta.arquivoXmlFaturamentoId)
                                  ) ||
                                    (conta.qtdRetrabalhos > 0 &&
                                      conta.statusSetor !== "devolvido_erro")) && (
                                    <div className="flex flex-col gap-0.5">
                                      <Badge
                                        variant="outline"
                                        className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] w-fit"
                                      >
                                        <CheckCircle2 className="h-3 w-3 mr-1" />
                                        XML Corrigido pelo Faturista
                                      </Badge>
                                      {Number(conta.valorFaturadoInicial) > 0 &&
                                        Number(conta.valorFaturadoFinal) !==
                                          Number(conta.valorFaturadoInicial) && (
                                          <span className="text-[10px] text-muted-foreground">
                                            1º XML: {formatCurrency(conta.valorFaturadoInicial)} → Atual:{" "}
                                            {formatCurrency(conta.valorFaturadoFinal)}
                                          </span>
                                        )}
                                    </div>
                                  )}
                                  {conta.statusAuditoriaRegras === "divergente" ? (
                                    <Badge
                                      variant="outline"
                                      className="bg-red-50 text-red-700 border-red-200 text-[10px]"
                                    >
                                      <AlertTriangle className="h-3 w-3 mr-1" />
                                      {conta.totalDivergenciasRegras} divergência(s) na regra
                                    </Badge>
                                  ) : conta.statusAuditoriaRegras === "revisado" ? (
                                    <Badge
                                      variant="outline"
                                      className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px]"
                                    >
                                      <CheckCircle2 className="h-3 w-3 mr-1" />
                                      Revisado / Justificado
                                    </Badge>
                                  ) : conta.statusAuditoriaRegras === "conforme" ? (
                                    <Badge
                                      variant="outline"
                                      className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]"
                                    >
                                      <CheckCircle2 className="h-3 w-3 mr-1" />
                                      Conforme nas Regras
                                    </Badge>
                                  ) : (
                                    <Badge
                                      variant="outline"
                                      className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]"
                                    >
                                      <AlertTriangle className="h-3 w-3 mr-1" />
                                      Comparação pendente/incompleta
                                    </Badge>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground italic">
                                  {conta.contaConvenioResumoId > 0 && !(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId)
                                    ? "Banco: snapshot vazio — comparação pendente"
                                    : "Aguardando Busca no Banco / XML"}
                                </span>
                              )}
                            </TableCell>

                            <TableCell className="text-xs space-y-1">
                              <Select
                                value={
                                  conta.responsavelAtualId
                                    ? String(conta.responsavelAtualId)
                                    : "fila_geral"
                                }
                                onValueChange={(val) =>
                                  atribuirResponsavelMutation.mutate({
                                    contaIds: [conta.id],
                                    responsavelId: val === "fila_geral" ? null : Number(val),
                                  })
                                }
                              >
                                <SelectTrigger className="h-7 w-full min-w-[8.5rem] max-w-[11rem] text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="fila_geral">Fila Geral do Setor</SelectItem>
                                  {colaboradores.map((u: any) => (
                                    <SelectItem key={u.id} value={String(u.id)}>
                                      {u.nome}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {conta.faturistaNome && (
                                <div className="text-[11px] text-muted-foreground">
                                  Fat: {conta.faturistaNome}
                                </div>
                              )}
                              {conta.protocoloEnvioConvenio && (
                                <div className="text-[11px] font-mono text-emerald-700">
                                  Prot: {conta.protocoloEnvioConvenio}
                                </div>
                              )}
                            </TableCell>

                            <TableCell className="text-right">
                              <div className="ml-auto flex max-w-[16.5rem] 2xl:max-w-[23rem] items-center justify-end gap-1.5 flex-wrap">
                                {/* AÇÕES DO SETOR 1: RECEPÇÃO */}
                                {conta.setorAtual === "recepcao" && (
                                  <Button
                                    size="sm"
                                    onClick={() =>
                                      transicionarMutation.mutate({
                                        contaIds: [conta.id],
                                        setorDestino: "faturamento",
                                      })
                                    }
                                    className="h-8 gap-1 text-xs"
                                  >
                                    Enviar p/ Faturamento
                                    <ArrowRight className="h-3.5 w-3.5" />
                                  </Button>
                                )}

                                {/* AÇÕES DO SETOR 2: FATURAMENTO */}
                                {/* AÇÕES DO SETOR 2: FATURAMENTO */}
                                {conta.setorAtual === "faturamento" && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={Boolean(conta.numeroContaHospital) && sincronizarContaBancoEsteiraMutation.isPending}
                                      onClick={() => sincronizarContaBanco(conta)}
                                      className="h-8 gap-1 text-xs border-indigo-300 text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100"
                                      title="Busca ou atualiza os itens da conta diretamente no banco de dados do hospital (sem precisar exportar XML)"
                                    >
                                      <Zap className="h-3.5 w-3.5" />
                                      {conta.totalItensXml > 0 ? "Atualizar do Banco" : "Buscar Conta no Banco"}
                                    </Button>
                                    {conta.totalItensXml === 0 && conta.contaConvenioResumoId > 0 &&
                                      !(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) &&
                                      (conta.numeroContaHospital || conta.numeroGuia) && (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() => setLocation(caminhoContaFabricaBancoCliente({
                                            estabelecimentoId: conta.hospitalEstabelecimentoId,
                                            numeroConta: conta.numeroContaHospital || conta.numeroGuia,
                                            fabricaContaId: conta.id,
                                            resumoId: conta.contaConvenioResumoId,
                                          }))}
                                          className="h-8 gap-1 text-xs"
                                          title="Consultar a coleção vazia confirmada, sem considerar a comparação conforme"
                                        >
                                          <Eye className="h-3.5 w-3.5" />
                                          Ver snapshot vazio
                                        </Button>
                                      )}
                                    {conta.totalItensXml > 0 && (conta.numeroContaHospital || conta.numeroGuia) && (
                                      <>
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() => {
                                            const numRef = conta.numeroContaHospital || conta.numeroGuia;
                                            if (conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) {
                                              setLocation(
                                                `/conta-convenio-detalhes?numeroConta=${encodeURIComponent(
                                                  numRef
                                                )}&origem=XML&sourceHospitalId=${
                                                  conta.hospitalEstabelecimentoId
                                                }&estabelecimentoId=${
                                                  conta.hospitalEstabelecimentoId
                                                }&numeroLote=${encodeURIComponent(
                                                  conta.numeroLote || ""
                                                )}&arquivoId=${
                                                  conta.arquivoXmlFinalId ||
                                                  conta.arquivoXmlFaturamentoId ||
                                                  ""
                                                }&fabricaContaId=${conta.id}`
                                              );
                                            } else {
                                              setLocation(
                                                caminhoContaFabricaBancoCliente({
                                                  estabelecimentoId: conta.hospitalEstabelecimentoId,
                                                  numeroConta: numRef,
                                                  fabricaContaId: conta.id,
                                                  resumoId: conta.contaConvenioResumoId,
                                                })
                                              );
                                            }
                                          }}
                                          className="h-8 gap-1 text-xs border-emerald-300 text-emerald-800 bg-emerald-50/60 hover:bg-emerald-100"
                                          title="Abrir itens cobrados e pré-auditoria do Motor de Regras"
                                        >
                                          <Eye className="h-3.5 w-3.5" />
                                          Auditar Itens ({conta.totalItensXml})
                                        </Button>
                                        <Button
                                          size="sm"
                                          onClick={() =>
                                            transicionarMutation.mutate({
                                              contaIds: [conta.id],
                                              setorDestino: "auditoria_interna",
                                            })
                                          }
                                          className="h-8 gap-1 text-xs bg-emerald-600 hover:bg-emerald-700"
                                          title="Concluir faturamento desta conta e enviar para Auditoria Interna"
                                        >
                                          Enviar p/ Aud. Interna
                                          <ArrowRight className="h-3.5 w-3.5" />
                                        </Button>
                                      </>
                                    )}
                                  </>
                                )}
                                {conta.setorAtual === "faturamento" && (
                                  <>
                                    {conta.statusSetor === "fila" && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          assumirMutation.mutate({ contaIds: [conta.id] })
                                        }
                                        className="h-8 text-xs"
                                      >
                                        Assumir
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      onClick={() => {
                                        setContaAlvoXml(conta);
                                        setEtapaXml("faturamento");
                                        setArquivoXmlFile(null);
                                        setArquivoXmlHonorariosFile(null);
                                        setModalXmlOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs bg-blue-600 hover:bg-blue-700"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      Importar XML (Conta + Honorários)
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES DO SETOR 3: AUDITORIA INTERNA */}
                                {/* AÇÕES DO SETOR 3: AUDITORIA INTERNA */}
                                {conta.setorAtual === "auditoria_interna" && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={Boolean(conta.numeroContaHospital) && sincronizarContaBancoEsteiraMutation.isPending}
                                      onClick={() => sincronizarContaBanco(conta)}
                                      className="h-8 gap-1 text-xs border-indigo-300 text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100"
                                      title="Reimportar itens diretamente do banco do hospital para conferir se os ajustes foram realizados"
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      Atualizar do Banco
                                    </Button>
                                    {!(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) && (conta.numeroContaHospital || conta.numeroGuia) && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          setLocation(
                                            caminhoContaFabricaBancoCliente({
                                              estabelecimentoId: conta.hospitalEstabelecimentoId,
                                              numeroConta: conta.numeroContaHospital || conta.numeroGuia,
                                              fabricaContaId: conta.id,
                                              resumoId: conta.contaConvenioResumoId,
                                            })
                                          )
                                        }
                                        className="h-8 gap-1 text-xs"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                        Auditar Regras (Banco)
                                      </Button>
                                    )}
                                  </>
                                )}
                                {conta.setorAtual === "auditoria_interna" && (
                                  <>
                                    {conta.statusSetor === "fila" && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          assumirMutation.mutate({ contaIds: [conta.id] })
                                        }
                                        className="h-8 text-xs"
                                      >
                                        Assumir
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setContaAlvoXml(conta);
                                        setEtapaXml("faturamento");
                                        setArquivoXmlFile(null);
                                        setArquivoXmlHonorariosFile(null);
                                        setModalXmlOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs border-blue-200 text-blue-700"
                                      title="Anexar XML dos Honorários Médicos para ativar regras por procedimento"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      + XML Honorários
                                    </Button>
                                    {conta.numeroGuia && (conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          setLocation(
                                            `/conta-convenio-detalhes?numeroConta=${encodeURIComponent(
                                              conta.numeroGuia
                                            )}&origem=XML&sourceHospitalId=${
                                              conta.hospitalEstabelecimentoId
                                            }&estabelecimentoId=${
                                              conta.hospitalEstabelecimentoId
                                            }&numeroLote=${encodeURIComponent(
                                              conta.numeroLote || ""
                                            )}&arquivoId=${
                                              conta.arquivoXmlFinalId ||
                                              conta.arquivoXmlFaturamentoId ||
                                              ""
                                            }&fabricaContaId=${conta.id}`
                                          )
                                        }
                                        className="h-8 gap-1 text-xs"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                        Auditar Regras (Lote Isolado)
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      onClick={() => {
                                        setContaAlvoErro(conta);
                                        setDescricaoErro("");
                                        setCodigoItemErro("");
                                        setImpactoFinanceiroErro("0");
                                        setModalErroOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Devolver c/ Erro
                                    </Button>
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        transicionarMutation.mutate({
                                          contaIds: [conta.id],
                                          setorDestino: "auditoria_externa",
                                        })
                                      }
                                      className="h-8 gap-1 text-xs bg-emerald-600 hover:bg-emerald-700"
                                    >
                                      Aprovar → Aud. Externa
                                      <ArrowRight className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES DO SETOR 4: AUDITORIA EXTERNA */}
                                {conta.setorAtual === "auditoria_externa" && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setContaAlvoErro(conta);
                                        setDescricaoErro("");
                                        setModalErroOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs text-red-600 border-red-200"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Devolver Faturamento
                                    </Button>
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        transicionarMutation.mutate({
                                          contaIds: [conta.id],
                                          setorDestino: "limpeza_prontuario",
                                        })
                                      }
                                      className="h-8 gap-1 text-xs bg-purple-600 hover:bg-purple-700"
                                    >
                                      Mudar p/ Limpeza Prontuário
                                      <ArrowRight className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES DO SETOR 5: LIMPEZA DE PRONTUÁRIOS E ENVIO */}
                                {conta.setorAtual === "limpeza_prontuario" &&
                                  !(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) &&
                                  !conta.dataEnvioConvenio && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={Boolean(conta.numeroContaHospital) && sincronizarContaBancoEsteiraMutation.isPending}
                                      onClick={() => sincronizarContaBanco(conta)}
                                      className="h-8 gap-1 text-xs border-indigo-300 text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100"
                                      title="Busca ou atualiza a última versão limpa da conta diretamente no banco de dados do hospital"
                                    >
                                      <Zap className="h-3.5 w-3.5" />
                                      {conta.totalItensXml > 0 ? "Atualizar do Banco" : "Buscar Conta no Banco"}
                                    </Button>
                                  )}
                                {conta.setorAtual === "limpeza_prontuario" &&
                                  conta.tipoAtendimento === "ambulatorio_sadt" && (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          setAcaoLinhaSadtLimpeza({
                                            nonce: Date.now(),
                                            tipo: "upload_xml_limpo",
                                            conta,
                                          })
                                        }
                                        className="h-8 gap-1 text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                                        title="Importar 1 único arquivo XML SADT limpo para conciliar todas as guias deste lote"
                                      >
                                        <Layers className="h-3.5 w-3.5" />
                                        XML Limpo (Lote SADT)
                                      </Button>
                                      <Button
                                        size="sm"
                                        onClick={() =>
                                          setAcaoLinhaSadtLimpeza({
                                            nonce: Date.now(),
                                            tipo: "enviar_lote",
                                            conta,
                                          })
                                        }
                                        className="h-8 gap-1 text-xs bg-cyan-600 hover:bg-cyan-700"
                                        title="Enviar todas as guias deste Lote SADT juntas em um único envio/protocolo"
                                      >
                                        <Send className="h-3.5 w-3.5" />
                                        Enviar Lote SADT
                                      </Button>
                                    </>
                                  )}
                                {conta.setorAtual === "limpeza_prontuario" &&
                                  conta.tipoAtendimento !== "ambulatorio_sadt" && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        setAcaoLinhaInternacaoLimpeza({
                                          nonce: Date.now(),
                                          tipo: "upload_xml_limpo",
                                          conta,
                                        })
                                      }
                                      className="h-8 gap-1 text-xs border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                                      title="Importar 1 único arquivo XML de Lote de Internação para conciliar as contas deste lote na Limpeza (ou usar upload individual)"
                                    >
                                      <Layers className="h-3.5 w-3.5" />
                                      XML Limpo (Lote)
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setContaAlvoXml(conta);
                                        setEtapaXml("limpeza_final");
                                        setArquivoXmlFile(null);
                                        setArquivoXmlHonorariosFile(null);
                                        setModalXmlOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs"
                                      title="Atualizar XML apenas desta conta isolada (+ Honorários)"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      XML (1 Conta)
                                    </Button>
                                    <Button
                                      size="sm"
                                      onClick={() => {
                                        const somenteBanco =
                                          !(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) &&
                                          Number(conta.contaConvenioResumoId || 0) > 0;
                                        if (somenteBanco) {
                                          setContaAlvoEnvio(conta);
                                          setMetodoEnvio("manual");
                                          setProtocoloEnvio("");
                                          setModalEnvioOpen(true);
                                          return;
                                        }
                                        setAcaoLinhaInternacaoLimpeza({
                                          nonce: Date.now(),
                                          tipo: "enviar_lote",
                                          conta,
                                        });
                                      }}
                                      className="h-8 gap-1 text-xs bg-cyan-600 hover:bg-cyan-700"
                                      title={
                                        !(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) &&
                                        Number(conta.contaConvenioResumoId || 0) > 0
                                          ? "Registrar envio ao convênio usando a conta sincronizada pelo banco do hospital"
                                          : "Enviar todas as contas deste Lote de Internação juntas com um único protocolo"
                                      }
                                    >
                                      <Send className="h-3.5 w-3.5" />
                                      {!(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) &&
                                      Number(conta.contaConvenioResumoId || 0) > 0
                                        ? "Enviar ao Convênio"
                                        : "Enviar Lote"}
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES DO SETOR 6: ENVIADO / RECURSOS */}
                                {(conta.setorAtual === "enviado_convenio" ||
                                  conta.setorAtual === "recursos") && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setContaAlvoXml(conta);
                                        setEtapaXml("limpeza_final");
                                        setArquivoXmlFile(null);
                                        setArquivoXmlHonorariosFile(null);
                                        setModalXmlOpen(true);
                                      }}
                                      className="h-8 gap-1 text-xs"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      {conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId
                                        ? "Atualizar XML"
                                        : "Enviar XML ao Hospital"}
                                    </Button>
                                  )}
                                {(conta.setorAtual === "enviado_convenio" ||
                                  conta.setorAtual === "recursos" ||
                                  conta.setorAtual === "finalizado") && (
                                  <>
                                    {conta.numeroGuia && (conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId) && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                          setLocation(
                                            `/conta-convenio-detalhes?numeroConta=${encodeURIComponent(
                                              conta.numeroGuia
                                            )}&origem=XML&sourceHospitalId=${
                                              conta.hospitalEstabelecimentoId
                                            }&estabelecimentoId=${
                                              conta.hospitalEstabelecimentoId
                                            }&numeroLote=${encodeURIComponent(
                                              conta.numeroLote || ""
                                            )}&arquivoId=${
                                              conta.arquivoXmlFinalId ||
                                              conta.arquivoXmlFaturamentoId ||
                                              ""
                                            }&fabricaContaId=${conta.id}`
                                          )
                                        }
                                        className="h-8 gap-1 text-xs"
                                      >
                                        <Eye className="h-3.5 w-3.5" />
                                        Ver Conta
                                      </Button>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => setLocation("/analise-glosa")}
                                      className="h-8 gap-1 text-xs"
                                    >
                                      <Gavel className="h-3.5 w-3.5" />
                                      Recurso de Glosa
                                    </Button>
                                  </>
                                )}

                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Deseja remover a conta de ${conta.nomePaciente} da esteira?`
                                      )
                                    ) {
                                      excluirContaMutation.mutate({ id: conta.id });
                                    }
                                  }}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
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
        )}

        {/* ====
            ABA 3: RELATÓRIOS GERENCIAIS SAFATLE (PRODUÇÃO, METAS, ERROS, SLA)
           ==== */}
        {abaPrincipal === "reuniao" && podeConsultarSetores && (
          <FabricaReuniaoMatinalPanel
            podeConsultarSetores={podeConsultarSetores}
            podeVerRelatorios={podeVerRelatorios}
            hospitais={hospitais.filter((h: any) => h.id !== 2160001)}
            colaboradores={colaboradores}
            meuUsuarioId={meuPerfil?.usuarioId ?? null}
            onAbrirContaNaEsteira={({ setorAtual, busca }) => {
              const destino =
                setorAtual === "recursos" || setorAtual === "finalizado"
                  ? "enviado_convenio"
                  : setorAtual;
              setSetorSelecionado(destino);
              setBuscaTexto(busca);
              setAbaPrincipal("esteira");
            }}
          />
        )}

        {abaPrincipal === "relatorios" && (
          <div className="space-y-6">
            <Card>
              <CardHeader className="pb-4">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5 text-primary" />
                      Relatórios Gerenciais Safatle — Fábrica de Faturamento
                    </CardTitle>
                    <CardDescription>
                      Acompanhamento de Produção por Funcionário, Metas de Faturamento, Erros de Contas e Tempo de Entrega (SLA)
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs whitespace-nowrap">Competência:</Label>
                      <Input
                        type="month"
                        value={competenciaRelatorio}
                        onChange={(e) => setCompetenciaRelatorio(e.target.value)}
                        className="w-40 h-9"
                      />
                    </div>

                    <Select
                      value={hospitalRelatorioFiltro}
                      onValueChange={setHospitalRelatorioFiltro}
                    >
                      <SelectTrigger className="w-52 h-9">
                        <SelectValue placeholder="Todos os Hospitais" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="todos">Todos os Hospitais</SelectItem>
                        {hospitais
                          .filter((h: any) => h.id !== 2160001)
                          .map((h: any) => (
                            <SelectItem key={h.id} value={String(h.id)}>
                              {h.nome}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={exportarRelatorioExcel}
                      className="gap-1.5"
                    >
                      <Download className="h-4 w-4" />
                      Exportar Excel
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent>
                <div className="mb-4 flex items-center justify-between rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 px-4 py-3">
                  <div className="flex items-center gap-2.5 text-xs">
                    <Tv className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div>
                      <span className="font-bold text-foreground">
                        Modo Painel TV — Gestão à Vista para o Setor:
                      </span>{" "}
                      <span className="text-muted-foreground">
                        Usa o hospital e a competência dos relatórios acima, sem filtro de convênio. Resumo total separado da amostra de até 500 contas e seus alertas, com atualização e rotação automáticas.
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setPainelTvOpen(true)}
                    className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                  >
                    <Tv className="h-4 w-4" />
                    Abrir Painel TV (Tela Cheia)
                  </Button>
                </div>

                {/* KPIs Resumo da Competência */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                  <div className="rounded-xl border p-4 bg-slate-50/50 dark:bg-slate-900/30">
                    <span className="text-xs text-muted-foreground">
                      Contas Recebidas no Mês
                    </span>
                    <div className="text-2xl font-bold mt-1">
                      {relatoriosData?.resumoPeriodo?.totalRecebidas || 0}
                    </div>
                  </div>
                  <div className="rounded-xl border p-4 bg-blue-50/50 dark:bg-blue-950/20">
                    <span className="text-xs text-muted-foreground">
                      Contas Faturadas (Com XML)
                    </span>
                    <div className="text-2xl font-bold text-blue-700 mt-1">
                      {relatoriosData?.resumoPeriodo?.totalFaturadas || 0}
                    </div>
                  </div>
                  <div className="rounded-xl border p-4 bg-emerald-50/50 dark:bg-emerald-950/20">
                    <span className="text-xs text-muted-foreground">
                      Volume Total Faturado
                    </span>
                    <div className="text-2xl font-bold text-emerald-700 mt-1">
                      {formatCurrency(relatoriosData?.resumoPeriodo?.valorTotalFaturado)}
                    </div>
                  </div>
                  <div className="rounded-xl border p-4 bg-purple-50/50 dark:bg-purple-950/20">
                    <span className="text-xs text-muted-foreground">
                      Enviadas aos Convênios
                    </span>
                    <div className="text-2xl font-bold text-purple-700 mt-1">
                      {relatoriosData?.resumoPeriodo?.totalEnviadasConvenio || 0}
                    </div>
                  </div>
                </div>

                <Tabs value={abaRelatorio} onValueChange={setAbaRelatorio}>
                  <TabsList className="grid grid-cols-2 md:grid-cols-5 w-full mb-6">
                    <TabsTrigger value="producao" className="gap-1.5">
                      <UserCheck className="h-4 w-4" />
                      1. Produção por Funcionário
                    </TabsTrigger>
                    <TabsTrigger value="metas" className="gap-1.5">
                      <Target className="h-4 w-4" />
                      2. Metas de Faturamento
                    </TabsTrigger>
                    <TabsTrigger value="erros" className="gap-1.5">
                      <ShieldAlert className="h-4 w-4" />
                      3. Erros de Contas
                    </TabsTrigger>
                    <TabsTrigger value="sla" className="gap-1.5">
                      <Timer className="h-4 w-4" />
                      4. Tempo de Entrega (SLA)
                    </TabsTrigger>
                    <TabsTrigger value="fechamento" className="gap-1.5">
                      <CalendarDays className="h-4 w-4" />
                      5. Fechamento Convênios
                    </TabsTrigger>
                  </TabsList>

                  {/* SUB-ABA 1: PRODUÇÃO POR FUNCIONÁRIO */}
                  <TabsContent value="producao">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Funcionário</TableHead>
                          <TableHead className="text-center">Recepcionadas</TableHead>
                          <TableHead className="text-center">Contas Faturadas</TableHead>
                          <TableHead className="text-right">Valor Faturado (R$)</TableHead>
                          <TableHead className="text-center">Auditoria Interna</TableHead>
                          <TableHead className="text-center">Auditoria Externa</TableHead>
                          <TableHead className="text-center">Limpeza / Envio</TableHead>
                          <TableHead className="text-center">Tempo Médio / Conta</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(relatoriosData?.producaoPorFuncionario || []).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={8}
                              className="text-center py-8 text-muted-foreground"
                            >
                              Nenhuma movimentação registrada neste período.
                            </TableCell>
                          </TableRow>
                        ) : (
                          relatoriosData?.producaoPorFuncionario.map((p: any, idx: number) => (
                            <TableRow key={idx}>
                              <TableCell className="font-semibold">
                                {p.usuarioNome}
                              </TableCell>
                              <TableCell className="text-center">
                                {p.contasRecepcionadas}
                              </TableCell>
                              <TableCell className="text-center font-bold text-blue-700">
                                {p.contasFaturadas}
                              </TableCell>
                              <TableCell className="text-right font-semibold text-emerald-700">
                                {formatCurrency(p.valorFaturado)}
                              </TableCell>
                              <TableCell className="text-center">
                                {p.contasAuditadasInterna}
                              </TableCell>
                              <TableCell className="text-center">
                                {p.contasAuditadasExterna}
                              </TableCell>
                              <TableCell className="text-center">
                                {p.contasLimpasEnviadas}
                              </TableCell>
                              <TableCell className="text-center">
                                {p.tempoMedioMinutos > 0
                                  ? `${p.tempoMedioMinutos} min`
                                  : "-"}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TabsContent>

                  {/* SUB-ABA 2: METAS DE FATURAMENTO */}
                  <TabsContent value="metas" className="space-y-4">
                    <div className="flex justify-between items-center">
                      <p className="text-sm text-muted-foreground">
                        Defina metas mensais de quantidade de contas e valor faturado por colaborador, setor ou hospital.
                      </p>
                      <Button
                        size="sm"
                        onClick={() => setModalMetaOpen(true)}
                        className="gap-1.5"
                      >
                        <Plus className="h-4 w-4" />
                        Nova Meta para {competenciaRelatorio}
                      </Button>
                    </div>

                    <div className="grid md:grid-cols-2 gap-4">
                      {(relatoriosData?.metas || []).length === 0 ? (
                        <div className="col-span-2 text-center py-8 border rounded-xl text-muted-foreground">
                          Nenhuma meta cadastrada para a competência {competenciaRelatorio}. Clique em "Nova Meta" para configurar.
                        </div>
                      ) : (
                        relatoriosData?.metas.map((m: any) => {
                          const prodUser = m.usuarioId
                            ? relatoriosData.producaoPorFuncionario.find(
                                (p: any) => p.usuarioId === m.usuarioId
                              )
                            : null;
                          const qtdRealizada = prodUser
                            ? prodUser.contasFaturadas || prodUser.totalContasMovimentadas
                            : relatoriosData.resumoPeriodo.totalFaturadas;
                          const valorRealizado = prodUser
                            ? prodUser.valorFaturado
                            : relatoriosData.resumoPeriodo.valorTotalFaturado;

                          const percQtd =
                            m.metaQuantidadeContas > 0
                              ? Math.min(
                                  100,
                                  Math.round((qtdRealizada / m.metaQuantidadeContas) * 100)
                                )
                              : 0;
                          const percValor =
                            m.metaValorFaturado > 0
                              ? Math.min(
                                  100,
                                  Math.round((valorRealizado / m.metaValorFaturado) * 100)
                                )
                              : 0;

                          return (
                            <Card key={m.id} className="border-l-4 border-l-primary">
                              <CardContent className="p-4 space-y-3">
                                <div className="flex items-start justify-between">
                                  <div>
                                    <div className="font-bold">{m.usuarioNome}</div>
                                    <div className="text-xs text-muted-foreground">
                                      Setor: {m.setor.toUpperCase()} • {m.hospitalNome}
                                    </div>
                                  </div>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7"
                                    onClick={() => excluirMetaMutation.mutate({ id: m.id })}
                                  >
                                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                                  </Button>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex justify-between text-xs">
                                    <span>
                                      Meta de Contas: {qtdRealizada} / {m.metaQuantidadeContas}
                                    </span>
                                    <span className="font-bold">{percQtd}%</span>
                                  </div>
                                  <Progress value={percQtd} className="h-2" />
                                </div>

                                {m.metaValorFaturado > 0 && (
                                  <div className="space-y-1">
                                    <div className="flex justify-between text-xs">
                                      <span>
                                        Meta Financeira: {formatCurrency(valorRealizado)} /{" "}
                                        {formatCurrency(m.metaValorFaturado)}
                                      </span>
                                      <span className="font-bold">{percValor}%</span>
                                    </div>
                                    <Progress value={percValor} className="h-2" />
                                  </div>
                                )}
                              </CardContent>
                            </Card>
                          );
                        })
                      )}
                    </div>
                  </TabsContent>

                  {/* SUB-ABA 3: RELATÓRIO DE ERROS DE CONTAS */}
                  <TabsContent value="erros" className="space-y-6">
                    <div className="grid md:grid-cols-2 gap-6">
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm">
                            Erros Apontados por Faturista (Retrabalho)
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Faturista</TableHead>
                                <TableHead className="text-center">Contas c/ Erro</TableHead>
                                <TableHead className="text-center">Total Erros</TableHead>
                                <TableHead className="text-right">Impacto (R$)</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {(relatoriosData?.errosPorFaturista || []).length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    colSpan={4}
                                    className="text-center py-4 text-muted-foreground"
                                  >
                                    Zero erros registrados no período!
                                  </TableCell>
                                </TableRow>
                              ) : (
                                relatoriosData?.errosPorFaturista.map(
                                  (ef: any, idx: number) => (
                                    <TableRow key={idx}>
                                      <TableCell className="font-medium">
                                        {ef.faturistaNome}
                                      </TableCell>
                                      <TableCell className="text-center">
                                        {ef.contasComErro}
                                      </TableCell>
                                      <TableCell className="text-center font-bold text-red-600">
                                        {ef.totalErros}
                                      </TableCell>
                                      <TableCell className="text-right">
                                        {formatCurrency(ef.impactoFinanceiroTotal)}
                                      </TableCell>
                                    </TableRow>
                                  )
                                )
                              )}
                            </TableBody>
                          </Table>
                        </CardContent>
                      </Card>

                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm">
                            Erros por Tipo / Regra Violada
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Tipo de Erro</TableHead>
                                <TableHead>Origem</TableHead>
                                <TableHead className="text-center">Qtd</TableHead>
                                <TableHead className="text-right">Impacto (R$)</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {(relatoriosData?.errosPorTipo || []).length === 0 ? (
                                <TableRow>
                                  <TableCell
                                    colSpan={4}
                                    className="text-center py-4 text-muted-foreground"
                                  >
                                    Nenhum erro classificado no período.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                relatoriosData?.errosPorTipo.map((et: any, idx: number) => (
                                  <TableRow key={idx}>
                                    <TableCell className="font-medium">
                                      {TIPO_ERRO_LABELS[et.tipoErro] || et.tipoErro}
                                    </TableCell>
                                    <TableCell className="text-xs uppercase">
                                      {et.setorOrigem}
                                    </TableCell>
                                    <TableCell className="text-center font-bold">
                                      {et.quantidade}
                                    </TableCell>
                                    <TableCell className="text-right">
                                      {formatCurrency(et.impactoFinanceiro)}
                                    </TableCell>
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </CardContent>
                      </Card>
                    </div>
                  </TabsContent>

                  {/* SUB-ABA 4: TEMPO DE ENTREGA DE CONTAS (SLA) */}
                  <TabsContent value="sla" className="space-y-6">
                    <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      {SETORES_CONFIG.map((s) => {
                        const row = (relatoriosData?.slaPorSetor || []).find(
                          (r: any) => r.setor === s.id
                        );
                        return (
                          <div key={s.id} className="rounded-lg border p-3 text-center">
                            <div className="text-xs text-muted-foreground">{s.curto}</div>
                            <div className="text-xl font-bold mt-1">
                              {row ? `${row.mediaHoras}h` : "0h"}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              Tempo médio no setor
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Hospital (Estabelecimento)</TableHead>
                          <TableHead className="text-center">Total de Contas</TableHead>
                          <TableHead className="text-center">
                            Média Dias (Alta → Receb. Safatle)
                          </TableHead>
                          <TableHead className="text-center">
                            Média Dias (Receb. Safatle → Envio Convênio)
                          </TableHead>
                          <TableHead className="text-center">Contas Entregues</TableHead>
                          <TableHead className="text-center">Em Aberto na Fábrica</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(relatoriosData?.slaPorHospital || []).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={6}
                              className="text-center py-8 text-muted-foreground"
                            >
                              Sem dados de SLA para o período selecionado.
                            </TableCell>
                          </TableRow>
                        ) : (
                          relatoriosData?.slaPorHospital.map((s: any, idx: number) => (
                            <TableRow key={idx}>
                              <TableCell className="font-semibold">
                                {s.hospitalNome}
                              </TableCell>
                              <TableCell className="text-center">{s.totalContas}</TableCell>
                              <TableCell className="text-center">
                                <Badge variant="outline">
                                  {s.mediaDiasAltaParaRecebimento} dias
                                </Badge>
                              </TableCell>
                              <TableCell className="text-center">
                                <Badge className="bg-blue-100 text-blue-800 border-blue-200">
                                  {s.mediaDiasRecebimentoParaEnvio} dias
                                </Badge>
                              </TableCell>
                              <TableCell className="text-center font-bold text-emerald-700">
                                {s.contasEntregues}
                              </TableCell>
                              <TableCell className="text-center font-semibold text-amber-700">
                                {s.contasEmAberto}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TabsContent>
                  {/* SUB-ABA 5: FECHAMENTO POR CONVÊNIO (HOSPITAL X SAFATLE) */}
                  <TabsContent value="fechamento" className="space-y-6">
                    <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/25 p-4 text-xs space-y-1">
                      <div className="font-bold text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
                        <CalendarDays className="h-4 w-4 text-indigo-600" />
                        Mensuração por Ciclo de Fechamento de cada Convênio vs. Responsabilidade de Perda de Janela
                      </div>
                      <p className="text-muted-foreground">
                        Enquanto a aba <strong>Produção &amp; Metas</strong> mede o mês civil fechado (01 a 30/31) para produtividade interna, esta visão avalia cada conta contra a <strong>data real de corte do seu convênio</strong> (fixa ou calendário variável do mês), separando contas entregues no prazo, perdas de janela causadas por atraso de entrega do <strong>Hospital</strong> (entregue pós-corte ou com menos de 60h) e perdas de janela por atraso interno na <strong>Esteira Safatle</strong>.
                      </p>
                      <p className="text-muted-foreground">
                        <strong>Competência ativa ({competenciaRelatorio}): {relatoriosData?.resumoFechamentoCiclo?.competenciaAtivaQtd || 0} contas</strong> — mesma janela calculada dos filtros, totais e páginas da esteira, inclusive contas legadas e rolagem temporal. Os indicadores de origem abaixo preservam a apuração de responsabilidade e não são o total do filtro ativo.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                      <div className="rounded-xl border p-3.5 bg-slate-50/70 dark:bg-slate-900/40">
                        <span className="text-[11px] text-muted-foreground block">
                          Demanda de Origem ({competenciaRelatorio})
                        </span>
                        <div className="text-xl font-bold mt-1">
                          {relatoriosData?.resumoFechamentoCiclo?.totalJanelaQtd || 0} contas
                        </div>
                        <div className="text-xs font-medium text-muted-foreground">
                          {formatCurrency(
                            relatoriosData?.resumoFechamentoCiclo?.totalJanelaValor
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl border p-3.5 bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200">
                        <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium block">
                          Entregues Dentro do Corte
                        </span>
                        <div className="text-xl font-bold text-emerald-700 mt-1">
                          {relatoriosData?.resumoFechamentoCiclo?.entreguesNaJanelaQtd || 0} contas
                        </div>
                        <div className="text-xs font-semibold text-emerald-700">
                          {formatCurrency(
                            relatoriosData?.resumoFechamentoCiclo?.entreguesNaJanelaValor
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl border p-3.5 bg-blue-50/60 dark:bg-blue-950/25 border-blue-200">
                        <span className="text-[11px] text-blue-800 dark:text-blue-300 font-medium block">
                          Em Aberto (Corte Vigente)
                        </span>
                        <div className="text-xl font-bold text-blue-700 mt-1">
                          {relatoriosData?.resumoFechamentoCiclo?.emAbertoNoPrazoQtd || 0} contas
                        </div>
                        <div className="text-xs font-medium text-blue-700">
                          {formatCurrency(
                            relatoriosData?.resumoFechamentoCiclo?.emAbertoNoPrazoValor
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl border p-3.5 bg-amber-50/80 dark:bg-amber-950/30 border-amber-300">
                        <span className="text-[11px] text-amber-900 dark:text-amber-200 font-semibold block">
                          Perda Janela: Atraso Hospital
                        </span>
                        <div className="text-xl font-bold text-amber-800 dark:text-amber-300 mt-1">
                          {relatoriosData?.resumoFechamentoCiclo?.perdaHospitalTotalQtd || 0} contas
                        </div>
                        <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                          {formatCurrency(
                            relatoriosData?.resumoFechamentoCiclo?.perdaHospitalValor
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl border p-3.5 bg-red-50/80 dark:bg-red-950/30 border-red-300">
                        <span className="text-[11px] text-red-900 dark:text-red-200 font-semibold block">
                          Perda Janela: Atraso Safatle
                        </span>
                        <div className="text-xl font-bold text-red-700 dark:text-red-300 mt-1">
                          {relatoriosData?.resumoFechamentoCiclo?.perdaSafatleQtd || 0} contas
                        </div>
                        <div className="text-xs font-semibold text-red-700 dark:text-red-300">
                          {formatCurrency(
                            relatoriosData?.resumoFechamentoCiclo?.perdaSafatleValor
                          )}
                        </div>
                      </div>
                    </div>

                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Hospital &amp; Convênio</TableHead>
                          <TableHead>Regra / Data(s) Corte</TableHead>
                          <TableHead className="text-center">Total de Origem</TableHead>
                          <TableHead className="text-center">Entregues no Corte</TableHead>
                          <TableHead className="text-center">Em Aberto</TableHead>
                          <TableHead className="text-center">
                            Perda: Atraso Hospital
                          </TableHead>
                          <TableHead className="text-center">
                            Perda: Atraso Safatle
                          </TableHead>
                          <TableHead className="text-center">
                            Roladas de Mês Ant.
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(relatoriosData?.fechamentoPorConvenio || []).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={8}
                              className="text-center py-8 text-muted-foreground"
                            >
                              Nenhuma conta associada às janelas de fechamento de {competenciaRelatorio}.
                            </TableCell>
                          </TableRow>
                        ) : (
                          relatoriosData?.fechamentoPorConvenio.map(
                            (fc: any, idx: number) => (
                              <TableRow key={idx}>
                                <TableCell>
                                  <div className="font-semibold">{fc.convenioNome}</div>
                                  <div className="text-xs text-muted-foreground">
                                    {fc.hospitalNome}
                                  </div>
                                </TableCell>
                                <TableCell className="text-xs">
                                  <div className="font-medium text-indigo-700 dark:text-indigo-300">
                                    Corte: {fc.datasCorteFormatadas}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {fc.regraDescricao}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-bold">{fc.totalJanelaQtd}</div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {formatCurrency(fc.totalJanelaValor)}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-bold text-emerald-700">
                                    {fc.entreguesNaJanelaQtd} ({fc.percentualEntregaJanela}%)
                                  </div>
                                  <div className="text-[11px] text-emerald-700">
                                    {formatCurrency(fc.entreguesNaJanelaValor)}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-semibold text-blue-700">
                                    {fc.emAbertoNoPrazoQtd}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {formatCurrency(fc.emAbertoNoPrazoValor)}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-bold text-amber-800 dark:text-amber-300">
                                    {fc.perdaHospitalTotalQtd}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {formatCurrency(fc.perdaHospitalValor)}
                                    {fc.perdaHospitalTotalQtd > 0 && (
                                      <span className="block text-[10px]">
                                        ({fc.perdaHospitalPosCorteQtd} pós-corte •{" "}
                                        {fc.perdaHospitalSlaCurtoQtd} &lt;60h)
                                      </span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-bold text-red-600">
                                    {fc.perdaSafatleQtd}
                                  </div>
                                  <div className="text-[11px] text-red-600">
                                    {formatCurrency(fc.perdaSafatleValor)}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-medium">
                                    {fc.roladasDeMesAnteriorQtd}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {formatCurrency(fc.roladasDeMesAnteriorValor)}
                                  </div>
                                </TableCell>
                              </TableRow>
                            )
                          )
                        )}
                      </TableBody>
                    </Table>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ====
            ABA 4: EQUIPE & PERMISSÕES POR SETOR / HOSPITAIS
           ==== */}
        {abaPrincipal === "equipe" && podeGerenciarEquipe && (() => {
          const termoEquipe = buscaEquipeAtiva.trim().toLowerCase();
          const colaboradoresFiltradosEquipe = termoEquipe
            ? colaboradores.filter(
                (u: any) =>
                  String(u.nome || "").toLowerCase().includes(termoEquipe) ||
                  String(u.email || "").toLowerCase().includes(termoEquipe) ||
                  String(u.cargoSetor || "").toLowerCase().includes(termoEquipe)
              )
            : colaboradores;

          const abrirModalAdicionarColaborador = () => {
            setColabAlvoPerfil(null);
            setUsuarioAdicionarId(null);
            setBuscaUsuarioAdicionar("");
            setPerfilCargoSetor("Faturista");
            setPerfilSetores(["faturamento"]);
            setPerfilHospitais([]);
            setPerfilVerRelatorios(false);
            setPerfilSomenteViaSafatle(true);
            setModalPerfilOpen(true);
          };

          return (
            <Card className="shadow-sm border-t-4 border-t-primary">
              <CardHeader>
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <UserCheck className="h-5 w-5 text-primary" />
                      Equipe Ativa da Esteira por Setor & Hospital — Fábrica Safatle
                    </CardTitle>
                    <CardDescription>
                      Apenas os colaboradores listados abaixo participam da Esteira de Faturamento, dos seletores de responsável/metas e da Reunião Matinal.
                      Por padrão, o colaborador acessa <strong>exclusivamente via Central SAFATLE</strong> (sem exibir outros estabelecimentos no seletor).
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={sincronizarEquipe}
                      disabled={liberarAcessoEquipeMutation.isPending || colaboradores.length === 0}
                      className="gap-2"
                      title="Reaplica o modo Somente SAFATLE e os hospitais de cada membro ativo da Esteira sem afetar outros usuários do sistema"
                    >
                      <RefreshCw className={`h-4 w-4 ${liberarAcessoEquipeMutation.isPending ? "animate-spin" : ""}`} />
                      {liberarAcessoEquipeMutation.isPending
                        ? "Sincronizando..."
                        : "Sincronizar Equipe Ativa"}
                    </Button>
                    <Button
                      size="sm"
                      onClick={abrirModalAdicionarColaborador}
                      className="gap-2"
                    >
                      <UserPlus className="h-4 w-4" />
                      Adicionar Colaborador à Esteira
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="default" className="bg-primary/90">
                      {colaboradores.length} ativo(s) na Esteira
                    </Badge>
                    <Badge variant="outline" className="text-muted-foreground">
                      {usuariosDisponiveisParaEsteira.length} usuário(s) fora da Esteira
                    </Badge>
                  </div>
                  <div className="relative w-full sm:w-72">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                    <Input
                      value={buscaEquipeAtiva}
                      onChange={(e) => setBuscaEquipeAtiva(e.target.value)}
                      placeholder="Filtrar equipe por nome, e-mail ou cargo..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                </div>

                {colaboradores.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-10 text-center space-y-3 bg-muted/20">
                    <UserCheck className="h-10 w-10 text-muted-foreground mx-auto opacity-70" />
                    <div>
                      <div className="font-semibold text-sm">
                        Nenhum colaborador adicionado à Esteira ainda
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                        Adicione apenas as pessoas que realmente operam a Esteira de Faturamento. Usuários fora desta lista não aparecem nos responsáveis, metas ou Reunião Matinal.
                      </p>
                    </div>
                    <Button size="sm" onClick={abrirModalAdicionarColaborador} className="gap-2">
                      <UserPlus className="h-4 w-4" />
                      Adicionar primeiro colaborador
                    </Button>
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Colaborador</TableHead>
                        <TableHead>Função / Cargo</TableHead>
                        <TableHead>Setores Liberados na Fábrica</TableHead>
                        <TableHead>Hospitais Atendidos</TableHead>
                        <TableHead className="text-center">Acesso Estabelecimentos</TableHead>
                        <TableHead className="text-center">Contas em Curso</TableHead>
                        <TableHead className="text-center">Relatórios</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {colaboradoresFiltradosEquipe.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={8} className="text-center py-8 text-xs text-muted-foreground">
                            Nenhum colaborador encontrado para "{buscaEquipeAtiva}".
                          </TableCell>
                        </TableRow>
                      ) : (
                        colaboradoresFiltradosEquipe.map((u: any) => {
                          const setoresLabels = (u.setoresPermitidos || []).map(
                            (sid: string) =>
                              SETORES_CONFIG.find((s) => s.id === sid)?.curto || sid
                          );
                          const hospLabels =
                            !u.hospitaisPermitidos || u.hospitaisPermitidos.length === 0
                              ? ["Todos os Hospitais"]
                              : u.hospitaisPermitidos.map(
                                  (hid: number) =>
                                    todosHospitaisEscopo.find((h: any) => h.id === hid)?.nome ||
                                    `Hospital #${hid}`
                                );
                          const somenteSafatle = u.somenteViaSafatle !== false;
                          return (
                            <TableRow key={u.id}>
                              <TableCell>
                                <div className="font-semibold">{u.nome}</div>
                                <div className="text-xs text-muted-foreground">{u.email}</div>
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline">{u.cargoSetor || "Operacional"}</Badge>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-wrap gap-1">
                                  {setoresLabels.map((lbl: string, idx: number) => (
                                    <Badge key={idx} variant="secondary" className="text-[10px]">
                                      {lbl}
                                    </Badge>
                                  ))}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-wrap gap-1">
                                  {hospLabels.map((hl: string, idx: number) => (
                                    <Badge
                                      key={idx}
                                      variant="outline"
                                      className="text-[10px] bg-slate-50"
                                    >
                                      {hl}
                                    </Badge>
                                  ))}
                                </div>
                              </TableCell>
                              <TableCell className="text-center">
                                {somenteSafatle ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] bg-blue-50 text-blue-700 border-blue-200 gap-1"
                                    title="Entra direto na SAFATLE e não vê outros hospitais no seletor"
                                  >
                                    <ShieldCheck className="h-3 w-3" />
                                    Somente SAFATLE
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] bg-amber-50 text-amber-800 border-amber-200"
                                    title="Pode alternar diretamente para os portais dos hospitais no seletor"
                                  >
                                    SAFATLE + Portais
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-center font-bold text-blue-700">
                                {u.contasEmAndamento || 0}
                              </TableCell>
                              <TableCell className="text-center">
                                {u.verRelatoriosGerenciais ? (
                                  <Badge className="bg-emerald-600 text-[10px]">Liberado</Badge>
                                ) : (
                                  <Badge variant="outline" className="text-[10px]">
                                    Meta Individual
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setColabAlvoPerfil(u);
                                      setUsuarioAdicionarId(u.id);
                                      setPerfilCargoSetor(u.cargoSetor || "Faturista");
                                      setPerfilSetores(
                                        Array.isArray(u.setoresPermitidos) &&
                                          u.setoresPermitidos.length > 0
                                          ? u.setoresPermitidos
                                          : ["faturamento"]
                                      );
                                      setPerfilHospitais(
                                        Array.isArray(u.hospitaisPermitidos)
                                          ? u.hospitaisPermitidos
                                          : []
                                      );
                                      setPerfilVerRelatorios(Boolean(u.verRelatoriosGerenciais));
                                      setPerfilSomenteViaSafatle(u.somenteViaSafatle !== false);
                                      setModalPerfilOpen(true);
                                    }}
                                  >
                                    Configurar
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 gap-1"
                                    title="Remover usuário da Esteira de Faturamento"
                                    onClick={() => {
                                      setColabAlvoRemover(u);
                                      setRemoverDevolverContas(true);
                                      setRemoverLimparPermissoes(true);
                                      setRemoverMotivo("");
                                      setModalRemoverColabOpen(true);
                                    }}
                                  >
                                    <UserMinus className="h-3.5 w-3.5" />
                                    Remover
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })
                      )}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          );
        })()}
      </div>

      {/* ====
          MODAL 1: IMPORTAR XML TISS NA CONTA (SUPORTA 2 ARQUIVOS: CONTA + HONORÁRIOS)
         ==== */}
      <Dialog open={modalXmlOpen && podeAcessarSetorVisivelFabrica(acessoFabrica, contaAlvoXml?.setorAtual)} onOpenChange={setModalXmlOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5 text-primary" />
              {etapaXml === "faturamento"
                ? "Importar XML da Conta Faturada (Conta + Honorários)"
                : "Importar XML Final Pós-Limpeza"}
            </DialogTitle>
            <DialogDescription>
              Paciente: <strong>{contaAlvoXml?.nomePaciente}</strong> • Hospital:{" "}
              <strong>{contaAlvoXml?.hospitalNome}</strong>
              {contaAlvoXml?.numeroGuia ? (
                <>
                  {" "}
                  • Guia: <strong>#{contaAlvoXml.numeroGuia}</strong>
                </>
              ) : null}
              <br />O sistema aceita <strong>2 arquivos XML</strong> (1º XML da Conta Hospitalar + 2º XML dos Honorários Médicos) para que o{" "}
              <strong>Motor de Regras e Gabaritos</strong> identifique o procedimento cirúrgico/clínico dos honorários e audite automaticamente a conta.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* 1º ARQUIVO: XML DA CONTA HOSPITALAR */}
            <div className="border-2 border-dashed rounded-xl p-4 text-center space-y-2 bg-slate-50/50 dark:bg-slate-900/20">
              <div className="flex items-center justify-between text-xs font-semibold text-left px-1">
                <span className="text-primary">
                  1º Arquivo: XML da Conta Hospitalar (Internação / SADT / Despesas)
                </span>
                {contaAlvoXml?.totalItensXml > 0 && !arquivoXmlFile && (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                    Já importado ({contaAlvoXml.totalItensXml} itens) — opcional substituir
                  </Badge>
                )}
              </div>
              <input
                ref={fileXmlInputRef}
                type="file"
                accept=".xml"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  if (!files || files.length === 0) {
                    setArquivoXmlFile(null);
                    return;
                  }
                  setArquivoXmlFile(files[0]);
                  if (files.length >= 2) {
                    setArquivoXmlHonorariosFile(files[1]);
                    toast.info(
                      "2 arquivos XML selecionados: Conta Hospitalar + Honorários Médicos!"
                    );
                  }
                }}
              />
              <FileText className="h-8 w-8 text-primary mx-auto" />
              {arquivoXmlFile ? (
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-emerald-700">
                  <span>
                    Conta: {arquivoXmlFile.name} ({Math.round(arquivoXmlFile.size / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    className="text-red-600 hover:underline"
                    onClick={() => setArquivoXmlFile(null)}
                  >
                    Remover
                  </button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Selecione o XML da Conta Hospitalar (ou selecione os 2 XMLs de uma só vez)
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileXmlInputRef.current?.click()}
              >
                Escolher XML da Conta Hospitalar
              </Button>
            </div>

            {/* 2º ARQUIVO: XML DOS HONORÁRIOS MÉDICOS (CONTEXTO MÉDICO PARA MOTOR DE REGRAS) */}
            <div className="border-2 border-dashed border-blue-300 dark:border-blue-800 rounded-xl p-4 text-center space-y-2 bg-blue-50/30 dark:bg-blue-950/20">
              <div className="flex items-center justify-between text-xs font-semibold text-left px-1">
                <span className="text-blue-700 dark:text-blue-300">
                  2º Arquivo: XML dos Honorários Médicos (Ativa Regras por Procedimento / Gabarito)
                </span>
                <Badge variant="secondary" className="text-[10px]">
                  Motor de Regras
                </Badge>
              </div>
              <input
                ref={fileXmlHonorariosInputRef}
                type="file"
                accept=".xml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setArquivoXmlHonorariosFile(f);
                }}
              />
              <Stethoscope className="h-8 w-8 text-blue-600 mx-auto" />
              {arquivoXmlHonorariosFile ? (
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-blue-700">
                  <span>
                    Honorários: {arquivoXmlHonorariosFile.name} (
                    {Math.round(arquivoXmlHonorariosFile.size / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    className="text-red-600 hover:underline"
                    onClick={() => setArquivoXmlHonorariosFile(null)}
                  >
                    Remover
                  </button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Anexe o XML dos Honorários Médicos (SP/SADT ou Honorários) para vincular os procedimentos médicos à conta hospitalar e disparar os gabaritos do Motor de Regras
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="border-blue-300 text-blue-700 hover:bg-blue-50"
                onClick={() => fileXmlHonorariosInputRef.current?.click()}
              >
                Escolher XML dos Honorários Médicos
              </Button>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalXmlOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarImportacaoXml}
              disabled={
                (!arquivoXmlFile && !arquivoXmlHonorariosFile) ||
                importarXmlMutation.isPending
              }
              className="gap-2"
            >
              <CheckCircle2 className="h-4 w-4" />
              {importarXmlMutation.isPending
                ? "Processando XML(s) e Regras..."
                : arquivoXmlFile && arquivoXmlHonorariosFile
                  ? "Importar 2 XMLs (Conta + Honorários) e Auditar Regras"
                  : !arquivoXmlFile && arquivoXmlHonorariosFile
                    ? "Vincular XML de Honorários e Reavaliar Regras"
                    : etapaXml === "faturamento"
                      ? "Importar XML e Enviar p/ Auditoria Interna"
                      : "Salvar XML Final no Hospital"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 5: CONFIGURAR / ADICIONAR COLABORADOR NA ESTEIRA
         ==== */}
      <Dialog open={modalPerfilOpen && podeGerenciarEquipe} onOpenChange={setModalPerfilOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {colabAlvoPerfil ? (
                <>
                  <UserCheck className="h-5 w-5 text-primary" />
                  Permissões por Setor — {colabAlvoPerfil.nome}
                </>
              ) : (
                <>
                  <UserPlus className="h-5 w-5 text-primary" />
                  Adicionar Colaborador à Esteira
                </>
              )}
            </DialogTitle>
            <DialogDescription>
              Configure quais setores da Esteira de Faturamento este colaborador pode acessar e operar, mantendo sua tela focada na Central SAFATLE e nos hospitais atendidos.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {!colabAlvoPerfil && (
              <div className="space-y-2">
                <Label>Selecionar Usuário do Sistema *</Label>
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    value={buscaUsuarioAdicionar}
                    onChange={(e) => setBuscaUsuarioAdicionar(e.target.value)}
                    placeholder="Buscar usuário por nome ou e-mail..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <div className="rounded-lg border max-h-40 overflow-y-auto divide-y">
                  {(() => {
                    const termo = buscaUsuarioAdicionar.trim().toLowerCase();
                    const filtrados = usuariosDisponiveisParaEsteira.filter(
                      (u: any) =>
                        !termo ||
                        String(u.nome || "").toLowerCase().includes(termo) ||
                        String(u.email || "").toLowerCase().includes(termo)
                    );
                    if (filtrados.length === 0) {
                      return (
                        <div className="p-3 text-center text-xs text-muted-foreground">
                          {usuariosDisponiveisParaEsteira.length === 0
                            ? "Todos os usuários cadastrados já estão ativos na Esteira."
                            : "Nenhum usuário encontrado para a busca."}
                        </div>
                      );
                    }
                    return filtrados.map((u: any) => {
                      const selected = usuarioAdicionarId === u.id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => setUsuarioAdicionarId(u.id)}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                            selected
                              ? "bg-primary/10 text-primary font-semibold"
                              : "hover:bg-muted/60"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium">{u.nome}</div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              {u.email}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {u.statusEsteira === "removido" && (
                              <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300 bg-amber-50">
                                Removido anteriormente
                              </Badge>
                            )}
                            {selected && <CheckCircle2 className="h-4 w-4 text-primary" />}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>Função / Cargo na Esteira de Faturamento</Label>
              <Input
                value={perfilCargoSetor}
                onChange={(e) => setPerfilCargoSetor(e.target.value)}
                placeholder="Ex: Faturista, Auditora Interna, Recepção, Limpeza..."
              />
            </div>

            <div className="space-y-2">
              <Label>Setores Liberados para este Colaborador *</Label>
              <div className="grid grid-cols-2 gap-2 rounded-lg border p-3">
                {[
                  { id: "recepcao", nome: "1. Recepção de Contas" },
                  { id: "faturamento", nome: "2. Setor de Faturamento" },
                  { id: "auditoria_interna", nome: "3. Auditoria Interna" },
                  { id: "auditoria_externa", nome: "4. Auditoria Externa" },
                  { id: "limpeza_prontuario", nome: "5. Limpeza / Envio" },
                  { id: "recursos", nome: "6. Enviado / Recursos" },
                ].map((s) => {
                  const checked = perfilSetores.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className="flex items-center gap-2 text-xs font-medium cursor-pointer p-1.5 rounded hover:bg-muted/60"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setPerfilSetores([...perfilSetores, s.id]);
                          } else {
                            setPerfilSetores(perfilSetores.filter((x) => x !== s.id));
                          }
                        }}
                      />
                      {s.nome}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Hospitais Atendidos na Esteira</Label>
                <span className="text-[11px] text-muted-foreground">
                  Em branco = atende todos os hospitais autorizados
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-lg border p-3 max-h-40 overflow-y-auto">
                {todosHospitaisEscopo
                  .filter((h: any) => h.id !== 2160001)
                  .map((h: any) => {
                    const checked = perfilHospitais.includes(h.id);
                    return (
                      <label
                        key={h.id}
                        className="flex items-center gap-2 text-xs cursor-pointer p-1 rounded hover:bg-muted/60"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPerfilHospitais([...perfilHospitais, h.id]);
                            } else {
                              setPerfilHospitais(
                                perfilHospitais.filter((id) => id !== h.id)
                              );
                            }
                          }}
                        />
                        {h.nome}
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50/60 dark:bg-blue-950/20 dark:border-blue-900 p-3 space-y-1">
              <label className="flex items-start gap-2 text-xs font-semibold text-blue-950 dark:text-blue-100 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={perfilSomenteViaSafatle}
                  onChange={(e) => setPerfilSomenteViaSafatle(e.target.checked)}
                />
                <span>
                  Acesso exclusivo pela Central SAFATLE (ocultar demais estabelecimentos)
                </span>
              </label>
              <p className="text-[11px] text-blue-800/90 dark:text-blue-200/80 pl-5">
                Recomendado: ao fazer login, o colaborador entra automaticamente na SAFATLE e não vê outros hospitais nem &quot;Todos os Estabelecimentos&quot; no menu lateral. Dentro da Esteira e Contas Feitas, ele opera normalmente os hospitais selecionados acima.
              </p>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={perfilVerRelatorios}
                onChange={(e) => setPerfilVerRelatorios(e.target.checked)}
              />
              Permitir visualizar a aba completa de Relatórios Gerenciais Safatle (Coordenador/Supervisor)
            </label>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalPerfilOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                const targetId = colabAlvoPerfil?.id || usuarioAdicionarId;
                if (!targetId) {
                  toast.error("Selecione o usuário que deseja adicionar à Esteira.");
                  return;
                }
                if (perfilSetores.length === 0) {
                  toast.error("Selecione pelo menos 1 setor para o colaborador.");
                  return;
                }
                salvarPerfilEquipe({
                  colaboradorId: targetId,
                  cargoSetor: perfilCargoSetor.trim() || "Operacional",
                  setoresPermitidos: perfilSetores as any,
                  hospitaisPermitidos: perfilHospitais,
                  verRelatoriosGerenciais: perfilVerRelatorios,
                  somenteViaSafatle: perfilSomenteViaSafatle,
                });
              }}
              disabled={salvarPerfilColaboradorMutation.isPending}
            >
              {colabAlvoPerfil
                ? "Salvar Permissões do Colaborador"
                : "Adicionar à Esteira"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 5B: CONFIRMAR REMOÇÃO DE COLABORADOR DA ESTEIRA
         ==== */}
      <Dialog open={modalRemoverColabOpen && podeGerenciarEquipe} onOpenChange={setModalRemoverColabOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <UserMinus className="h-5 w-5" />
              Remover Colaborador da Esteira
            </DialogTitle>
            <DialogDescription>
              Confirme a remoção de <strong>{colabAlvoRemover?.nome}</strong> ({colabAlvoRemover?.email}) da Esteira de Faturamento.
              A conta do usuário no sistema continuará existindo — apenas o acesso à Esteira será revogado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            {(colabAlvoRemover?.contasEmAndamento || 0) > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Este colaborador possui <strong>{colabAlvoRemover.contasEmAndamento} conta(s) em andamento</strong> sob sua responsabilidade.
                </span>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs font-medium cursor-pointer p-2 rounded-lg border hover:bg-muted/40">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={removerDevolverContas}
                onChange={(e) => setRemoverDevolverContas(e.target.checked)}
              />
              <span>
                Devolver contas em andamento atribuídas a este colaborador para a Fila Geral do setor
              </span>
            </label>

            <label className="flex items-start gap-2 text-xs font-medium cursor-pointer p-2 rounded-lg border hover:bg-muted/40">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={removerLimparPermissoes}
                onChange={(e) => setRemoverLimparPermissoes(e.target.checked)}
              />
              <span>
                Limpar vínculos hospitalares criados exclusivamente pela Esteira (preserva acessos diretos a portais e módulos Safatle como Financeiro/RH/Contratos)
              </span>
            </label>

            <div className="space-y-1.5">
              <Label className="text-xs">Motivo da remoção (opcional — auditoria)</Label>
              <Input
                value={removerMotivo}
                onChange={(e) => setRemoverMotivo(e.target.value)}
                placeholder="Ex: Usuário atua apenas no Financeiro / Hospital cliente..."
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalRemoverColabOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (!colabAlvoRemover) return;
                removerPerfilEquipe({
                  colaboradorId: colabAlvoRemover.id,
                  devolverContasParaFila: removerDevolverContas,
                  limparPermissoesEsteira: removerLimparPermissoes,
                  motivo: removerMotivo.trim() || undefined,
                });
              }}
              disabled={removerColaboradorEsteiraMutation.isPending}
              className="gap-1.5"
            >
              <UserMinus className="h-4 w-4" />
              {removerColaboradorEsteiraMutation.isPending
                ? "Removendo..."
                : "Confirmar Remoção"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 2: DEVOLVER CONTA COM ERRO PARA O FATURAMENTO
         ==== */}
      <Dialog open={modalErroOpen && podeAcessarSetorVisivelFabrica(acessoFabrica, contaAlvoErro?.setorAtual)} onOpenChange={setModalErroOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-600">
              <RotateCcw className="h-5 w-5" />
              Devolver Conta ao Faturamento (Registrar Erro)
            </DialogTitle>
            <DialogDescription>
              Paciente: <strong>{contaAlvoErro?.nomePaciente}</strong> • Faturista:{" "}
              <strong>{contaAlvoErro?.faturistaNome || "Fila Geral"}</strong>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Classificação do Erro *</Label>
              <Select value={tipoErro} onValueChange={setTipoErro}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(TIPO_ERRO_LABELS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Código TUSS / Item (Opcional)</Label>
                <Input
                  value={codigoItemErro}
                  onChange={(e) => setCodigoItemErro(e.target.value)}
                  placeholder="Ex: 10102019"
                />
              </div>
              <div className="space-y-2">
                <Label>Impacto Financeiro Estimado (R$)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={impactoFinanceiroErro}
                  onChange={(e) => setImpactoFinanceiroErro(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Descrição da Correção Necessária *</Label>
              <Textarea
                rows={3}
                value={descricaoErro}
                onChange={(e) => setDescricaoErro(e.target.value)}
                placeholder="Descreva o que o faturista precisa corrigir no sistema de gestão do hospital..."
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalErroOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmarDevolucaoErro}
              disabled={transicionarMutation.isPending}
            >
              Confirmar Devolução ao Faturamento
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 3: ENVIO AUTOMÁTICO DO XML AO CONVÊNIO (SETOR 5 -> SETOR 6)
         ==== */}
      <Dialog open={modalEnvioOpen && podeAcessarSetorVisivelFabrica(acessoFabrica, contaAlvoEnvio?.setorAtual)} onOpenChange={setModalEnvioOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Send className="h-5 w-5 text-cyan-600" />
              Enviar XML Limpo ao Convênio ({contaAlvoEnvio?.convenioNome})
            </DialogTitle>
            <DialogDescription>
              Hospital: <strong>{contaAlvoEnvio?.hospitalNome}</strong> • Paciente:{" "}
              <strong>{contaAlvoEnvio?.nomePaciente}</strong>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Mecanismo de Envio</Label>
              <Select
                value={metodoEnvio}
                onValueChange={(v: any) => setMetodoEnvio(v)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rpa_portal">
                    Robô RPA Safatle — Envio Automático no Portal do Convênio
                  </SelectItem>
                  <SelectItem value="webservice_tiss">
                    Webservice TISS (Transmissão Direta SOAP/ANS)
                  </SelectItem>
                  <SelectItem value="manual">
                    Protocolo Manual (Já enviado no portal)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>
                Número de Protocolo do Convênio{" "}
                {metodoEnvio !== "manual" && "(Gerado automaticamente se em branco)"}
              </Label>
              <Input
                value={protocoloEnvio}
                onChange={(e) => setProtocoloEnvio(e.target.value)}
                placeholder="Ex: PROT-2026-994812"
              />
            </div>

            <div className="rounded-lg bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 p-3 text-xs text-cyan-800 dark:text-cyan-300">
              Ao confirmar, o XML final permanece vinculado ao estabelecimento{" "}
              <strong>{contaAlvoEnvio?.hospitalNome}</strong> para conciliação automática com os demonstrativos de pagamento e módulo de Recurso de Glosa.
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalEnvioOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleConfirmarEnvioConvenio}
              disabled={transicionarMutation.isPending}
              className="gap-2 bg-cyan-600 hover:bg-cyan-700"
            >
              <Send className="h-4 w-4" />
              Confirmar Envio e Avançar p/ Recursos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 4: CADASTRAR NOVA META DE FATURAMENTO
         ==== */}
      <Dialog open={modalMetaOpen && podeVerRelatorios} onOpenChange={setModalMetaOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nova Meta — Competência {competenciaRelatorio}</DialogTitle>
            <DialogDescription>
              Configure a meta mensal de produção por funcionário, setor e hospital.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Setor</Label>
                <Select
                  value={metaSetor}
                  onValueChange={(v: any) => setMetaSetor(v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SETORES_CONFIG.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.curto}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Funcionário</Label>
                <Select value={metaUsuarioId} onValueChange={setMetaUsuarioId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Meta Geral do Setor</SelectItem>
                    {colaboradores.map((u: any) => (
                      <SelectItem key={u.id} value={String(u.id)}>
                        {u.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Hospital (Estabelecimento)</Label>
              <Select value={metaHospitalId} onValueChange={setMetaHospitalId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Hospitais</SelectItem>
                  {hospitais
                    .filter((h: any) => h.id !== 2160001)
                    .map((h: any) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label>Meta Qtd Contas</Label>
                <Input
                  type="number"
                  value={metaQtdContas}
                  onChange={(e) => setMetaQtdContas(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Meta Valor (R$)</Label>
                <Input
                  type="number"
                  step="1000"
                  value={metaValor}
                  onChange={(e) => setMetaValor(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>SLA Máximo (Horas)</Label>
                <Input
                  type="number"
                  value={metaSlaHoras}
                  onChange={(e) => setMetaSlaHoras(e.target.value)}
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalMetaOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={() =>
                salvarMetaMutation.mutate({
                  competencia: competenciaRelatorio,
                  setor: metaSetor,
                  usuarioId: metaUsuarioId !== "todos" ? Number(metaUsuarioId) : null,
                  hospitalEstabelecimentoId:
                    metaHospitalId !== "todos" ? Number(metaHospitalId) : null,
                  metaQuantidadeContas: parseInt(metaQtdContas) || 0,
                  metaValorFaturado: parseFloat(metaValor) || 0,
                  metaSlaHoras: parseInt(metaSlaHoras) || 48,
                })
              }
              disabled={salvarMetaMutation.isPending}
            >
              Salvar Meta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====
          MODAL 6: VINCULAR Nº DA CONTA DO HOSPITAL E IMPORTAR ITENS (SETOR 2)
         ==== */}
      <Dialog
        open={modalVincularContaBancoOpen}
        onOpenChange={(open) => {
          if (!open) fecharModalVincularContaBanco();
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-indigo-600" />
              Buscar Itens no Banco do Hospital
            </DialogTitle>
            <DialogDescription>
              Esta conta foi criada pela Recepção apenas com os dados do atendimento. Informe o{" "}
              <strong>Nº da Conta</strong> gerado após o faturamento no sistema do hospital (ou consulte explicitamente pelo atendimento).
            </DialogDescription>
          </DialogHeader>

          {contaAlvoVinculoBanco && (
            <div className="space-y-4 py-2">
              <div className="rounded-lg border bg-muted/40 p-3 text-xs space-y-1">
                <div className="font-semibold text-sm">{contaAlvoVinculoBanco.nomePaciente}</div>
                <div className="text-muted-foreground">
                  {contaAlvoVinculoBanco.hospitalNome} • {contaAlvoVinculoBanco.convenioNome}
                </div>
                {contaAlvoVinculoBanco.numeroAtendimento && (
                  <div className="font-mono text-foreground">
                    Atendimento: #{contaAlvoVinculoBanco.numeroAtendimento}
                  </div>
                )}
              </div>

              {contaAlvoVinculoBanco.numeroAtendimento && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    Consultar atendimento #{contaAlvoVinculoBanco.numeroAtendimento} no banco do hospital:
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => consultarPorAtendimentoNoVinculo(contaAlvoVinculoBanco)}
                    disabled={consultaVinculoPendente || syncVinculoPendente}
                    className="h-8 gap-1.5 text-xs shrink-0"
                  >
                    {consultaVinculoPendente ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        Consultando...
                      </>
                    ) : (
                      <>
                        <Search className="h-3.5 w-3.5" />
                        Localizar pelo Atendimento
                      </>
                    )}
                  </Button>
                </div>
              )}

              {previewVinculoBanco && !previewVinculoBanco.somenteAtendimento && previewVinculoBanco.cabecalho?.numeroContaHospital && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/30 p-3 text-xs text-emerald-950 dark:text-emerald-100 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    Conta #{previewVinculoBanco.cabecalho.numeroContaHospital} localizada no hospital
                  </div>
                  <div>
                    <strong>{previewVinculoBanco.itensInfo?.totalItens || 0} itens</strong> • Valor total:{" "}
                    <strong>{formatCurrency(previewVinculoBanco.itensInfo?.valorTotal || 0)}</strong>
                  </div>
                </div>
              )}

              {erroVinculoBanco && (
                <div className="rounded-lg border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-3 text-xs text-amber-950 dark:text-amber-100 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{erroVinculoBanco}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  Nº da Conta gerado no sistema do hospital *
                </Label>
                <Input
                  value={numeroContaVinculoInput}
                  onChange={(e) => {
                    invalidarOperacaoVinculoBanco();
                    setNumeroContaVinculoInput(e.target.value);
                  }}
                  placeholder="Ex: 147320"
                  className="font-mono"
                />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={fecharModalVincularContaBanco}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (!contaAlvoVinculoBanco) return;
                if (!numeroContaVinculoInput.trim()) {
                  toast.error("Informe o Nº da Conta gerado no hospital.");
                  return;
                }
                sincronizarContaBanco(contaAlvoVinculoBanco, numeroContaVinculoInput.trim());
              }}
              disabled={syncVinculoPendente || !numeroContaVinculoInput.trim()}
              className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {syncVinculoPendente ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  Importando...
                </>
              ) : (
                <>
                  <Zap className="h-3.5 w-3.5" />
                  Vincular e Importar Itens
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ModalLoteInternacaoFaturamento
        open={modalLoteInternacaoFatOpen}
        onOpenChange={setModalLoteInternacaoFatOpen}
        hospitais={hospitais}
        convenios={listaConvenios}
        hospitalFiltro={hospitalFiltro}
        convenioFiltro={convenioFiltro}
        contaIdsSelecionadas={setorSelecionado === "faturamento" ? selecionadas : []}
        onRecarregarEsteira={recarregarTudo}
      />
    </DashboardLayout>
  );
}

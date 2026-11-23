import { useState, useMemo } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import EsteiraAmbulatorialPanel from "@/components/EsteiraAmbulatorialPanel";
import { trpc } from "@/lib/trpc";
import { useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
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
import { toast } from "sonner";
import {
  Layers,
  Hospital,
  Building2,
  RefreshCw,
  ArrowRight,
  Activity,
  FileText,
  ClipboardCheck,
  Stethoscope,
  Sparkles,
  Send,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Search,
  ShieldAlert,
  ArrowUpRight,
  X,
  RotateCcw,
} from "lucide-react";

type SetorAmbulatorial =
  | "faturamento"
  | "auditoria_interna"
  | "auditoria_externa"
  | "limpeza_prontuario"
  | "enviado_convenio";

const SETORES_AMBULATORIAL: Array<{
  id: SetorAmbulatorial;
  numero: number;
  nome: string;
  curto: string;
  descricao: string;
  corBadge: string;
  corBorda: string;
  icon: any;
}> = [
  {
    id: "faturamento",
    numero: 1,
    nome: "1. Faturamento & Lotes",
    curto: "Faturamento",
    descricao: "Lançamento e importação em massa de lotes XML (SADT / PS)",
    corBadge: "bg-blue-100 text-blue-800 border-blue-300",
    corBorda: "border-t-blue-600",
    icon: FileText,
  },
  {
    id: "auditoria_interna",
    numero: 2,
    nome: "2. Auditoria Interna",
    curto: "Aud. Interna",
    descricao: "Conferência técnica automática de regras, gabaritos e valores",
    corBadge: "bg-amber-100 text-amber-800 border-amber-300",
    corBorda: "border-t-amber-500",
    icon: ClipboardCheck,
  },
  {
    id: "auditoria_externa",
    numero: 3,
    nome: "3. Auditoria Externa",
    curto: "Aud. Externa",
    descricao: "Auditoria do convênio. Regra obrigatória: IPASGO > R$ 800,00",
    corBadge: "bg-purple-100 text-purple-800 border-purple-300",
    corBorda: "border-t-purple-600",
    icon: Stethoscope,
  },
  {
    id: "limpeza_prontuario",
    numero: 4,
    nome: "4. Limpeza e Envio",
    curto: "Limpeza e Envio",
    descricao: "Higienização pós-auditoria, conferência e preparação da remessa",
    corBadge: "bg-cyan-100 text-cyan-800 border-cyan-300",
    corBorda: "border-t-cyan-600",
    icon: Sparkles,
  },
  {
    id: "enviado_convenio",
    numero: 5,
    nome: "5. Setor Enviado",
    curto: "Setor Enviado",
    descricao: "Guias protocoladas no convênio, conciliação e recursos",
    corBadge: "bg-emerald-100 text-emerald-800 border-emerald-300",
    corBorda: "border-t-emerald-600",
    icon: Send,
  },
];

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
  if (!n || isNaN(n)) return "R$ 0,00";
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function ehIpasgoAcima800(conta: any): boolean {
  const isIpasgo = (conta.convenioNome || "").toUpperCase().includes("IPASGO");
  const valor = Number(conta.valorFaturadoFinal || conta.valorFaturadoInicial || 0);
  return isIpasgo && valor > 800;
}

export default function EsteiraAmbulatorial() {
  const [, setLocation] = useLocation();

  // Modo de visualização: "esteira" (Pipeline de Setores) ou "lotes" (Importador XML)
  const [modoVisualizacao, setModoVisualizacao] = useState<"esteira" | "lotes">("esteira");

  // Filtros Globais
  const [hospitalFiltro, setHospitalFiltro] = useState<string>("todos");
  const [convenioFiltro, setConvenioFiltro] = useState<string>("todos");

  // Filtros da Esteira
  const [setorSelecionado, setSetorSelecionado] = useState<SetorAmbulatorial>("auditoria_externa");
  const [tipoAtendimentoFiltro, setTipoAtendimentoFiltro] = useState<string>("todos");
  const [statusFiltro, setStatusFiltro] = useState<string>("todos");
  const [apenasIpasgoAcima800, setApenasIpasgoAcima800] = useState<boolean>(false);
  const [buscaTexto, setBuscaTexto] = useState<string>("");
  const [paginaAtual, setPaginaAtual] = useState<number>(1);

  // Seleção múltipla para ações em lote
  const [selecionadas, setSelecionadas] = useState<number[]>([]);

  // Modais Operacionais
  const [modalAuditoriaExternaOpen, setModalAuditoriaExternaOpen] = useState(false);
  const [modalEnvioOpen, setModalEnvioOpen] = useState(false);
  const [modalDevolverErroOpen, setModalDevolverErroOpen] = useState(false);

  // Campos dos Modais
  const [contasAlvoModal, setContasAlvoModal] = useState<any[]>([]);
  const [auditorExternoNomeInput, setAuditorExternoNomeInput] = useState("");
  const [observacaoModal, setObservacaoModal] = useState("");
  const [protocoloEnvioInput, setProtocoloEnvioInput] = useState("");
  const [metodoEnvioSelect, setMetodoEnvioSelect] = useState<"rpa_portal" | "webservice_tiss" | "manual">("rpa_portal");
  const [tipoErroSelect, setTipoErroSelect] = useState<string>("regra_gabarito");
  const [descricaoErroInput, setDescricaoErroInput] = useState("");

  const {
    data: auxData,
    refetch: refetchAux,
  } = trpc.fabricaFaturamento.dadosAuxiliares.useQuery(undefined, {
    retry: false,
  });

  const hospitais = auxData?.hospitais || [];
  const convenios = auxData?.convenios || [];

  const conveniosFiltrados = useMemo(() => {
    if (hospitalFiltro === "todos") return convenios;
    return convenios.filter(
      (c: any) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(hospitalFiltro)
    );
  }, [convenios, hospitalFiltro]);

  // Resumo dos setores para o escopo ambulatorial e pronto socorro
  const {
    data: resumoSetores,
    refetch: refetchResumo,
    isLoading: loadingResumo,
  } = trpc.fabricaFaturamento.resumoSetores.useQuery({
    escopoAtendimento: "ambulatorial_ps",
    hospitalEstabelecimentoId: hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
  });

  // Listagem de guias do setor selecionado
  const {
    data: listagemData,
    refetch: refetchContas,
    isLoading: loadingContas,
  } = trpc.fabricaFaturamento.listarContas.useQuery({
    escopoAtendimento: "ambulatorial_ps",
    setorAtual: setorSelecionado,
    tipoAtendimento: tipoAtendimentoFiltro !== "todos" ? (tipoAtendimentoFiltro as any) : undefined,
    statusSetor: statusFiltro !== "todos" ? (statusFiltro as any) : undefined,
    apenasIpasgoAcima800: setorSelecionado === "auditoria_externa" && apenasIpasgoAcima800 ? true : undefined,
    hospitalEstabelecimentoId: hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined,
    convenioId: convenioFiltro !== "todos" ? Number(convenioFiltro) : undefined,
    search: buscaTexto.trim() || undefined,
    page: paginaAtual,
    pageSize: 30,
  });

  const contas = listagemData?.contas || [];
  const totalPaginas = listagemData?.totalPages || 1;
  const totalContas = listagemData?.total || 0;

  // Transição de Setor
  const transicionarMutation = trpc.fabricaFaturamento.transicionarSetor.useMutation({
    onSuccess: (res) => {
      toast.success(res.mensagem);
      setSelecionadas([]);
      setModalAuditoriaExternaOpen(false);
      setModalEnvioOpen(false);
      setModalDevolverErroOpen(false);
      recarregarTudo();
    },
    onError: (err) => toast.error(err.message),
  });

  const recarregarTudo = () => {
    refetchAux();
    refetchResumo();
    refetchContas();
  };

  // Indicador de IPASGO > R$ 800 na Auditoria Externa
  const ipasgoAcima800EmAuditoria = (resumoSetores?.porSetor?.auditoria_externa as any)?.ipasgoAcima800 || 0;

  // Helpers para ações nos modais
  const abrirModalAuditoriaExterna = (contasAlvo: any[]) => {
    setContasAlvoModal(contasAlvo);
    // Sugere o auditor se houver IPASGO
    const temIpasgo = contasAlvo.some(ehIpasgoAcima800);
    setAuditorExternoNomeInput(temIpasgo ? "Auditor IPASGO" : "");
    setObservacaoModal(temIpasgo ? "Conferido e liberado pelo auditor do convênio IPASGO." : "");
    setModalAuditoriaExternaOpen(true);
  };

  const confirmarAuditoriaExterna = () => {
    if (contasAlvoModal.length === 0) return;
    const temIpasgo = contasAlvoModal.some(ehIpasgoAcima800);
    if (temIpasgo && !auditorExternoNomeInput.trim()) {
      toast.error("Para guias do IPASGO acima de R$ 800,00, informe o nome do Auditor do Convênio.");
      return;
    }

    transicionarMutation.mutate({
      contaIds: contasAlvoModal.map((c) => c.id),
      setorDestino: "limpeza_prontuario",
      statusDestino: "fila",
      auditorExternoNome: auditorExternoNomeInput.trim() || undefined,
      observacao: observacaoModal.trim() || `Liberado da Auditoria Externa para Limpeza e Envio`,
    });
  };

  const abrirModalRegistrarEnvio = (contasAlvo: any[]) => {
    setContasAlvoModal(contasAlvo);
    const prim = contasAlvo[0];
    const dataHora = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    setProtocoloEnvioInput(
      prim?.numeroLote
        ? `PROT-ENV-${prim.numeroLote.slice(0, 16)}`
        : `PROT-AMB-${dataHora}-${Math.floor(1000 + Math.random() * 9000)}`
    );
    setMetodoEnvioSelect("rpa_portal");
    setModalEnvioOpen(true);
  };

  const confirmarRegistroEnvio = () => {
    if (contasAlvoModal.length === 0) return;
    if (!protocoloEnvioInput.trim()) {
      toast.error("Informe o Nº do Protocolo de Envio.");
      return;
    }

    transicionarMutation.mutate({
      contaIds: contasAlvoModal.map((c) => c.id),
      setorDestino: "enviado_convenio",
      statusDestino: "concluido",
      dadosEnvioConvenio: {
        protocoloEnvio: protocoloEnvioInput.trim(),
        metodoEnvio: metodoEnvioSelect,
      },
      observacao: `Envio registrado ao convênio. Protocolo: ${protocoloEnvioInput.trim()} (${metodoEnvioSelect})`,
    });
  };

  const abrirModalDevolverErro = (contasAlvo: any[]) => {
    setContasAlvoModal(contasAlvo);
    setTipoErroSelect("regra_gabarito");
    setDescricaoErroInput("");
    setModalDevolverErroOpen(true);
  };

  const confirmarDevolverErro = () => {
    if (contasAlvoModal.length === 0) return;
    if (!descricaoErroInput.trim()) {
      toast.error("Descreva o motivo da divergência / retorno.");
      return;
    }

    transicionarMutation.mutate({
      contaIds: contasAlvoModal.map((c) => c.id),
      setorDestino: "faturamento",
      statusDestino: "devolvido_erro",
      registrarErro: {
        tipoErro: tipoErroSelect as any,
        descricaoErro: descricaoErroInput.trim(),
      },
      observacao: `Retornado para correção: ${descricaoErroInput.trim()}`,
    });
  };

  const toggleSelecionarTodas = () => {
    if (selecionadas.length === contas.length) {
      setSelecionadas([]);
    } else {
      setSelecionadas(contas.map((c: any) => c.id));
    }
  };

  const toggleSelecionada = (id: number) => {
    setSelecionadas((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const contasSelecionadasObj = useMemo(() => {
    return contas.filter((c: any) => selecionadas.includes(c.id));
  }, [contas, selecionadas]);

  const totalValorSelecionado = useMemo(() => {
    return contasSelecionadasObj.reduce(
      (acc: number, c: any) => acc + Number(c.valorFaturadoFinal || c.valorFaturadoInicial || 0),
      0
    );
  }, [contasSelecionadasObj]);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* ============================================================
            CABEÇALHO DA ESTEIRA AMBULATORIAL & PRONTO SOCORRO
           ============================================================ */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-sm">
                <Layers className="h-6 w-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-2xl font-bold tracking-tight">
                    Esteira Ambulatorial & Pronto Socorro
                  </h1>
                  <Badge className="bg-indigo-100 text-indigo-800 border-indigo-300">
                    SADT / Exames • Pronto Socorro • Consultas
                  </Badge>
                  <Badge variant="outline" className="text-emerald-700 border-emerald-300 bg-emerald-50">
                    Validação por Lote • Envio Assistido
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground mt-0.5">
                  Processamento de guias e lotes ambulatoriais de alto volume com esteira operacional completa:
                  Faturamento, Auditoria Interna, <strong>Auditoria Externa (IPASGO &gt; R$ 800)</strong>, Limpeza e Envio, e Setor Enviado.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => setLocation("/fabrica-faturamento")}
              className="gap-2 border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
            >
              <Hospital className="h-4 w-4 text-primary" />
              Ir para Esteira Hospitalar (Internação)
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={recarregarTudo}
              title="Atualizar dados"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* ============================================================
            SELEÇÃO DE MODO: ESTEIRA DE SETORES vs IMPORTAÇÃO DE LOTES
           ============================================================ */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <Tabs
            value={modoVisualizacao}
            onValueChange={(val) => setModoVisualizacao(val as any)}
            className="w-full md:w-auto"
          >
            <TabsList className="grid grid-cols-2 w-full md:w-[480px]">
              <TabsTrigger value="esteira" className="gap-2 text-xs md:text-sm">
                <Activity className="h-4 w-4 text-indigo-600" />
                Esteira de Setores (Guias & Fluxo)
              </TabsTrigger>
              <TabsTrigger value="lotes" className="gap-2 text-xs md:text-sm">
                <Layers className="h-4 w-4 text-emerald-600" />
                Importação & Lotes XML
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="text-xs text-muted-foreground flex items-center gap-1.5">
            <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              Regra IPASGO Ambulatorial: Guias <strong>acima de R$ 800,00</strong> passam obrigatoriamente pelo auditor do convênio.
            </span>
          </div>
        </div>

        {/* ============================================================
            FILTROS GLOBAIS DE HOSPITAL E CONVÊNIO
           ============================================================ */}
        <Card className="shadow-xs bg-muted/20 border">
          <CardContent className="p-3.5">
            <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-3 items-center">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5" />
                  Hospital (Estabelecimento)
                </span>
                <Select
                  value={hospitalFiltro}
                  onValueChange={(val) => {
                    setHospitalFiltro(val);
                    setConvenioFiltro("todos");
                    setPaginaAtual(1);
                  }}
                >
                  <SelectTrigger className="h-9 bg-background">
                    <SelectValue placeholder="Todos os Hospitais" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Hospitais</SelectItem>
                    {hospitais.map((h: any) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <span className="text-xs font-semibold text-muted-foreground uppercase flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5" />
                  Convênio
                </span>
                <Select
                  value={convenioFiltro}
                  onValueChange={(val) => {
                    setConvenioFiltro(val);
                    setPaginaAtual(1);
                  }}
                >
                  <SelectTrigger className="h-9 bg-background">
                    <SelectValue placeholder="Todos os Convênios" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Convênios</SelectItem>
                    {conveniosFiltrados.map((c: any) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-end text-xs text-muted-foreground pt-4">
                <span>
                  Ambiente isolado da internação: <strong>Pronto Socorro (PS)</strong> e <strong>SADT</strong> processados sem travar metas cirúrgicas/UTI.
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ============================================================
            CONTEÚDO DA ABA 1: ESTEIRA DE SETORES
           ============================================================ */}
        {modoVisualizacao === "esteira" && (
          <div className="space-y-6">
            {/* ALERTA CRÍTICO: IPASGO > R$ 800 NA AUDITORIA EXTERNA */}
            {ipasgoAcima800EmAuditoria > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/90 dark:bg-amber-950/40 p-4 text-amber-950 dark:text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-sm">
                      Atenção Auditoria: {ipasgoAcima800EmAuditoria} guia(s) do convênio IPASGO acima de R$ 800,00 na Auditoria Externa
                    </div>
                    <div className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">
                      No ambulatorial do IPASGO, todos os pacientes acima de R$ 800,00 devem passar obrigatoriamente pela conferência do auditor do convênio antes de serem liberados para limpeza e envio.
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSetorSelecionado("auditoria_externa");
                    setApenasIpasgoAcima800(true);
                    setPaginaAtual(1);
                  }}
                  className="border-amber-400 bg-white hover:bg-amber-100 text-amber-900 shrink-0 text-xs font-semibold gap-1.5"
                >
                  <Stethoscope className="h-3.5 w-3.5" />
                  Ver Guias IPASGO &gt; R$ 800
                </Button>
              </div>
            )}

            {/* CARDS DOS 5 SETORES DA ESTEIRA AMBULATORIAL */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
              {SETORES_AMBULATORIAL.map((setor) => {
                const dados: any = resumoSetores?.porSetor?.[setor.id] || {
                  totalContas: 0,
                  devolvidasErro: 0,
                  emAndamento: 0,
                  emFila: 0,
                  ipasgoAcima800: 0,
                  valorTotal: 0,
                  mediaHorasNoSetor: 0,
                };
                const Icon = setor.icon;
                const ativo = setorSelecionado === setor.id;

                return (
                  <Card
                    key={setor.id}
                    onClick={() => {
                      setSetorSelecionado(setor.id);
                      setApenasIpasgoAcima800(false);
                      setPaginaAtual(1);
                      setSelecionadas([]);
                    }}
                    className={`cursor-pointer transition-all hover:shadow-md border-t-4 ${setor.corBorda} ${
                      ativo ? "ring-2 ring-indigo-600 bg-indigo-50/40 dark:bg-indigo-950/20" : ""
                    }`}
                  >
                    <CardContent className="p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {setor.curto}
                        </span>
                        <div className="p-1.5 rounded-md bg-muted/60 text-foreground">
                          <Icon className="h-4 w-4" />
                        </div>
                      </div>

                      <div className="flex items-baseline justify-between">
                        <div className="text-2xl font-bold">{dados.totalContas}</div>
                        <span className="text-xs font-medium text-emerald-600">
                          {formatCurrency(dados.valorTotal)}
                        </span>
                      </div>

                      {/* BADGE ESPECIAL DESTAQUE IPASGO NO CARD DA AUDITORIA EXTERNA */}
                      {setor.id === "auditoria_externa" && dados.ipasgoAcima800 > 0 && (
                        <div className="rounded-md bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900 flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 text-amber-600" />
                          <span>{dados.ipasgoAcima800} IPASGO &gt; R$ 800</span>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1 pt-1 text-[11px]">
                        {dados.emFila > 0 && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-background">
                            Fila: {dados.emFila}
                          </Badge>
                        )}
                        {dados.emAndamento > 0 && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-blue-50 text-blue-700 border-blue-200">
                            Andamento: {dados.emAndamento}
                          </Badge>
                        )}
                        {dados.devolvidasErro > 0 && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-red-50 text-red-700 border-red-200">
                            Erro: {dados.devolvidasErro}
                          </Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* BARRA DE FILTROS DO SETOR E PESQUISA */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border rounded-xl p-3 bg-background shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                {/* FILTRO DE TIPO DE ATENDIMENTO (SADT vs PS) */}
                <div className="flex items-center rounded-lg border bg-muted/30 p-0.5">
                  <Button
                    size="sm"
                    variant={tipoAtendimentoFiltro === "todos" ? "secondary" : "ghost"}
                    onClick={() => {
                      setTipoAtendimentoFiltro("todos");
                      setPaginaAtual(1);
                    }}
                    className="h-7 text-xs px-2.5 font-medium"
                  >
                    Todos os Tipos
                  </Button>
                  <Button
                    size="sm"
                    variant={tipoAtendimentoFiltro === "pronto_socorro" ? "secondary" : "ghost"}
                    onClick={() => {
                      setTipoAtendimentoFiltro("pronto_socorro");
                      setPaginaAtual(1);
                    }}
                    className="h-7 text-xs px-2.5 font-medium text-amber-700"
                  >
                    Pronto Socorro (PS)
                  </Button>
                  <Button
                    size="sm"
                    variant={tipoAtendimentoFiltro === "ambulatorio_sadt" ? "secondary" : "ghost"}
                    onClick={() => {
                      setTipoAtendimentoFiltro("ambulatorio_sadt");
                      setPaginaAtual(1);
                    }}
                    className="h-7 text-xs px-2.5 font-medium text-indigo-700"
                  >
                    SADT / Exames
                  </Button>
                </div>

                {/* FILTRO DE STATUS NO SETOR */}
                <Select
                  value={statusFiltro}
                  onValueChange={(val) => {
                    setStatusFiltro(val);
                    setPaginaAtual(1);
                  }}
                >
                  <SelectTrigger className="h-8 text-xs w-[140px]">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Status</SelectItem>
                    <SelectItem value="fila">Em Fila</SelectItem>
                    <SelectItem value="em_andamento">Em Andamento</SelectItem>
                    <SelectItem value="devolvido_erro">Devolvido com Erro</SelectItem>
                    <SelectItem value="concluido">Concluído</SelectItem>
                  </SelectContent>
                </Select>

                {/* BOTÃO ESPECIAL IPASGO > 800 NA AUDITORIA EXTERNA */}
                {setorSelecionado === "auditoria_externa" && (
                  <Button
                    size="sm"
                    variant={apenasIpasgoAcima800 ? "default" : "outline"}
                    onClick={() => {
                      setApenasIpasgoAcima800(!apenasIpasgoAcima800);
                      setPaginaAtual(1);
                    }}
                    className={`h-8 text-xs gap-1.5 font-semibold ${
                      apenasIpasgoAcima800
                        ? "bg-amber-600 hover:bg-amber-700 text-white"
                        : "border-amber-300 text-amber-800 hover:bg-amber-50"
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    ⚠️ IPASGO &gt; R$ 800 ({(resumoSetores?.porSetor?.auditoria_externa as any)?.ipasgoAcima800 || 0})
                  </Button>
                )}
              </div>

              {/* BUSCA POR TEXTO */}
              <div className="relative w-full md:w-[280px]">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={buscaTexto}
                  onChange={(e) => {
                    setBuscaTexto(e.target.value);
                    setPaginaAtual(1);
                  }}
                  placeholder="Buscar paciente, guia, lote..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
            </div>

            {/* BARRA DE AÇÕES EM LOTE QUANDO GUIAS SELECIONADAS */}
            {selecionadas.length > 0 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/90 dark:bg-indigo-950/40 p-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-3">
                  <Badge className="bg-indigo-600 text-white text-xs">
                    {selecionadas.length} guia(s) selecionada(s)
                  </Badge>
                  <span className="text-xs font-semibold text-foreground">
                    Total: {formatCurrency(totalValorSelecionado)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* AÇÕES DE AUDITORIA EXTERNA */}
                  {setorSelecionado === "auditoria_externa" && (
                    <Button
                      size="sm"
                      onClick={() => abrirModalAuditoriaExterna(contasSelecionadasObj)}
                      className="h-8 text-xs gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Liberar Selecionadas para Limpeza e Envio
                    </Button>
                  )}

                  {/* AÇÕES DE LIMPEZA E ENVIO */}
                  {setorSelecionado === "limpeza_prontuario" && (
                    <Button
                      size="sm"
                      onClick={() => abrirModalRegistrarEnvio(contasSelecionadasObj)}
                      className="h-8 text-xs gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white font-medium"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Registrar Envio das Selecionadas ao Convênio
                    </Button>
                  )}

                  {/* DEVOLVER COM ERRO */}
                  {setorSelecionado !== "faturamento" && setorSelecionado !== "enviado_convenio" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => abrirModalDevolverErro(contasSelecionadasObj)}
                      className="h-8 text-xs gap-1.5 border-red-300 text-red-700 hover:bg-red-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Devolver Selecionadas com Erro
                    </Button>
                  )}

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelecionadas([])}
                    className="h-8 text-xs text-muted-foreground"
                  >
                    Desmarcar Todas
                  </Button>
                </div>
              </div>
            )}

            {/* TABELA DE GUIAS OPERACIONAIS DO SETOR */}
            <Card className="shadow-xs overflow-hidden">
              <div className="p-4 border-b flex items-center justify-between flex-wrap gap-2">
                <div className="space-y-0.5">
                  <div className="font-semibold text-base flex items-center gap-2">
                    <span>
                      {SETORES_AMBULATORIAL.find((s) => s.id === setorSelecionado)?.nome}
                    </span>
                    <Badge variant="outline" className="text-xs">
                      {totalContas} guias encontradas
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {SETORES_AMBULATORIAL.find((s) => s.id === setorSelecionado)?.descricao}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead className="w-[40px]">
                        <Checkbox
                          checked={contas.length > 0 && selecionadas.length === contas.length}
                          onCheckedChange={toggleSelecionarTodas}
                          aria-label="Selecionar todas"
                        />
                      </TableHead>
                      <TableHead className="text-xs font-semibold">Nº Guia / Lote</TableHead>
                      <TableHead className="text-xs font-semibold">Paciente / Beneficiário</TableHead>
                      <TableHead className="text-xs font-semibold">Hospital & Convênio</TableHead>
                      <TableHead className="text-xs font-semibold">Tipo</TableHead>
                      <TableHead className="text-xs font-semibold text-right">Valor Total</TableHead>
                      <TableHead className="text-xs font-semibold text-center">Status no Setor</TableHead>
                      <TableHead className="text-xs font-semibold">Regras & Auditoria</TableHead>
                      <TableHead className="text-xs font-semibold text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loadingContas ? (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center py-8 text-muted-foreground text-sm">
                          Carregando guias do setor...
                        </TableCell>
                      </TableRow>
                    ) : contas.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center py-10 space-y-2">
                          <CheckCircle2 className="h-8 w-8 text-muted-foreground/50 mx-auto" />
                          <div className="text-sm font-medium text-foreground">
                            Nenhuma guia ambulatorial/PS neste setor com os filtros aplicados.
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Utilize a aba "Importação & Lotes XML" para carregar arquivos XML TISS de SADT e Pronto Socorro.
                          </p>
                        </TableCell>
                      </TableRow>
                    ) : (
                      contas.map((conta: any) => {
                        const ehIpasgo800 = ehIpasgoAcima800(conta);
                        const isSelected = selecionadas.includes(conta.id);
                        const valorConta = Number(conta.valorFaturadoFinal || conta.valorFaturadoInicial || 0);

                        return (
                          <TableRow
                            key={conta.id}
                            className={`hover:bg-muted/40 transition-colors ${
                              ehIpasgo800 && setorSelecionado === "auditoria_externa"
                                ? "bg-amber-50/40 dark:bg-amber-950/20"
                                : ""
                            }`}
                          >
                            <TableCell>
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleSelecionada(conta.id)}
                                aria-label={`Selecionar ${conta.numeroGuia || conta.id}`}
                              />
                            </TableCell>

                            {/* Nº GUIA / LOTE */}
                            <TableCell className="font-mono text-xs">
                              <div className="font-semibold text-foreground">
                                {conta.numeroGuia || `#${conta.id}`}
                              </div>
                              {conta.numeroLote && (
                                <div className="text-[11px] text-muted-foreground">
                                  Lote: {conta.numeroLote}
                                </div>
                              )}
                              {conta.senhaAutorizacao && (
                                <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                                  Senha: {conta.senhaAutorizacao}
                                </div>
                              )}
                            </TableCell>

                            {/* PACIENTE */}
                            <TableCell className="text-xs">
                              <div className="font-medium text-foreground">
                                {conta.nomePaciente}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                Entrada: {conta.dataEntrada}
                              </div>
                            </TableCell>

                            {/* HOSPITAL & CONVÊNIO */}
                            <TableCell className="text-xs">
                              <div className="font-medium text-foreground">
                                {conta.hospitalNome || `Hospital #${conta.hospitalEstabelecimentoId}`}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className={`text-[11px] ${ehIpasgo800 ? "font-bold text-amber-700" : "text-muted-foreground"}`}>
                                  {conta.convenioNome || "Convênio não identificado"}
                                </span>
                                {ehIpasgo800 && (
                                  <Badge className="bg-amber-500 text-white text-[9px] px-1 py-0 font-bold">
                                    IPASGO &gt; 800
                                  </Badge>
                                )}
                              </div>
                            </TableCell>

                            {/* TIPO DE ATENDIMENTO */}
                            <TableCell className="text-xs">
                              {conta.tipoAtendimento === "pronto_socorro" ? (
                                <Badge className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] whitespace-nowrap">
                                  Pronto Socorro (PS)
                                </Badge>
                              ) : (
                                <Badge className="bg-indigo-100 text-indigo-800 border-indigo-300 text-[10px] whitespace-nowrap">
                                  SADT / Exames
                                </Badge>
                              )}
                            </TableCell>

                            {/* VALOR */}
                            <TableCell className="text-right text-xs font-semibold">
                              <div className={ehIpasgo800 ? "text-amber-800 font-bold" : "text-foreground"}>
                                {formatCurrency(valorConta)}
                              </div>
                              {ehIpasgo800 && (
                                <div className="text-[10px] text-amber-600 font-medium">
                                  Auditor Obrigatório
                                </div>
                              )}
                            </TableCell>

                            {/* STATUS NO SETOR */}
                            <TableCell className="text-center text-xs">
                              {conta.statusSetor === "fila" && (
                                <Badge variant="outline" className="bg-slate-50 text-slate-700 border-slate-300 text-[10px]">
                                  Em Fila
                                </Badge>
                              )}
                              {conta.statusSetor === "em_andamento" && (
                                <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-300 text-[10px]">
                                  Em Andamento
                                </Badge>
                              )}
                              {conta.statusSetor === "devolvido_erro" && (
                                <Badge variant="outline" className="bg-red-50 text-red-700 border-red-300 text-[10px]">
                                  Devolvido c/ Erro
                                </Badge>
                              )}
                              {conta.statusSetor === "concluido" && (
                                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-[10px]">
                                  Concluído
                                </Badge>
                              )}
                            </TableCell>

                            {/* REGRAS & AUDITORIA */}
                            <TableCell className="text-xs">
                              {ehIpasgo800 && setorSelecionado === "auditoria_externa" ? (
                                <div className="space-y-0.5">
                                  <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px]">
                                    ⚠️ Auditoria Externa Obrigatória
                                  </Badge>
                                  <div className="text-[10px] text-muted-foreground">
                                    Valor &gt; R$ 800,00 exige auditor
                                  </div>
                                </div>
                              ) : conta.statusAuditoriaRegras === "conforme" ? (
                                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-[10px]">
                                  Regras Conformes
                                </Badge>
                              ) : conta.statusAuditoriaRegras === "divergente" ? (
                                <Badge variant="outline" className="bg-red-50 text-red-700 border-red-300 text-[10px]">
                                  {conta.totalDivergenciasRegras || 1} divergência(s)
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground text-[11px]">-</span>
                              )}
                              {conta.auditorExternoNome && (
                                <div className="text-[10px] text-purple-700 mt-0.5">
                                  Auditor: {conta.auditorExternoNome}
                                </div>
                              )}
                              {conta.protocoloEnvioConvenio && (
                                <div className="text-[10px] text-emerald-700 font-mono mt-0.5">
                                  Prot: {conta.protocoloEnvioConvenio}
                                </div>
                              )}
                            </TableCell>

                            {/* AÇÕES POR LINHA */}
                            <TableCell className="text-right text-xs">
                              <div className="flex items-center justify-end gap-1.5">
                                {/* AÇÕES SETOR 3: AUDITORIA EXTERNA */}
                                {setorSelecionado === "auditoria_externa" && (
                                  <>
                                    <Button
                                      size="sm"
                                      onClick={() => abrirModalAuditoriaExterna([conta])}
                                      className="h-7 text-xs px-2.5 bg-indigo-600 hover:bg-indigo-700 text-white gap-1"
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      Liberar p/ Limpeza
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => abrirModalDevolverErro([conta])}
                                      className="h-7 text-xs px-2 text-red-700 hover:bg-red-50"
                                      title="Devolver com erro"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES SETOR 4: LIMPEZA E ENVIO */}
                                {setorSelecionado === "limpeza_prontuario" && (
                                  <>
                                    <Button
                                      size="sm"
                                      onClick={() => abrirModalRegistrarEnvio([conta])}
                                      className="h-7 text-xs px-2.5 bg-cyan-600 hover:bg-cyan-700 text-white gap-1"
                                    >
                                      <Send className="h-3 w-3" />
                                      Registrar Envio
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => abrirModalDevolverErro([conta])}
                                      className="h-7 text-xs px-2 text-red-700 hover:bg-red-50"
                                      title="Devolver com erro"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                    </Button>
                                  </>
                                )}

                                {/* AÇÕES SETOR 1 / 2: FATURAMENTO E AUDITORIA INTERNA */}
                                {(setorSelecionado === "faturamento" || setorSelecionado === "auditoria_interna") && (
                                  <Button
                                    size="sm"
                                    onClick={() => {
                                      // Se for IPASGO > 800, avança para Auditoria Externa; caso contrário para Limpeza
                                      const destino = ehIpasgo800 ? "auditoria_externa" : "limpeza_prontuario";
                                      transicionarMutation.mutate({
                                        contaIds: [conta.id],
                                        setorDestino: destino,
                                        statusDestino: "fila",
                                        observacao: ehIpasgo800
                                          ? "Encaminhado para Auditoria Externa obrigatória (IPASGO > R$ 800)"
                                          : "Avançado para Limpeza e Envio",
                                      });
                                    }}
                                    className="h-7 text-xs px-2.5 bg-blue-600 hover:bg-blue-700 text-white gap-1"
                                  >
                                    <ArrowRight className="h-3 w-3" />
                                    {ehIpasgo800 ? "Enviar p/ Aud. Externa" : "Enviar p/ Limpeza"}
                                  </Button>
                                )}

                                {/* AÇÕES SETOR 5: ENVIADO */}
                                {setorSelecionado === "enviado_convenio" && (
                                  <div className="text-[11px] text-muted-foreground font-mono">
                                    {conta.dataEnvioConvenio
                                      ? conta.dataEnvioConvenio.slice(0, 10)
                                      : "Protocolado"}
                                  </div>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* PAGINAÇÃO */}
              {totalPaginas > 1 && (
                <div className="p-3 border-t flex items-center justify-between text-xs text-muted-foreground">
                  <div>
                    Página {paginaAtual} de {totalPaginas} ({totalContas} guias no total)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={paginaAtual <= 1}
                      onClick={() => setPaginaAtual((p) => Math.max(1, p - 1))}
                      className="h-7 text-xs"
                    >
                      Anterior
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={paginaAtual >= totalPaginas}
                      onClick={() => setPaginaAtual((p) => Math.min(totalPaginas, p + 1))}
                      className="h-7 text-xs"
                    >
                      Próxima
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
        )}

        {/* ============================================================
            CONTEÚDO DA ABA 2: IMPORTAÇÃO & LOTES XML (ALTO VOLUME)
           ============================================================ */}
        {modoVisualizacao === "lotes" && (
          <EsteiraAmbulatorialPanel
            hospitais={hospitais}
            convenios={convenios}
            hospitalFiltroGlobal={hospitalFiltro}
            convenioFiltroGlobal={convenioFiltro}
            onRecarregarEsteiraGeral={recarregarTudo}
          />
        )}
      </div>

      {/* ============================================================
          MODAL 1: APROVAÇÃO DE AUDITORIA EXTERNA (COM NOME DO AUDITOR)
         ============================================================ */}
      <Dialog open={modalAuditoriaExternaOpen} onOpenChange={setModalAuditoriaExternaOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Stethoscope className="h-5 w-5 text-purple-600" />
              Liberar Auditoria Externa para Limpeza e Envio
            </DialogTitle>
            <DialogDescription className="text-xs">
              Confirme a avaliação do auditor do convênio para avançar {contasAlvoModal.length} guia(s) selecionada(s).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* AVISO IPASGO SE HOUVER */}
            {contasAlvoModal.some(ehIpasgoAcima800) && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  Regra IPASGO: Identificação Obrigatória do Auditor
                </div>
                <div>
                  Este lote contém pacientes do convênio <strong>IPASGO acima de R$ 800,00</strong>. Informe o nome completo ou CRM do auditor do convênio que revisou os procedimentos.
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">
                Nome do Auditor do Convênio {contasAlvoModal.some(ehIpasgoAcima800) ? "*" : "(Opcional)"}
              </Label>
              <Input
                value={auditorExternoNomeInput}
                onChange={(e) => setAuditorExternoNomeInput(e.target.value)}
                placeholder="Ex: Dr. Carlos Ramos - Auditor Médico IPASGO"
                className="text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Parecer / Observações da Auditoria Externa</Label>
              <Textarea
                value={observacaoModal}
                onChange={(e) => setObservacaoModal(e.target.value)}
                placeholder="Ex: Itens e procedimentos validados conforme gabarito do convênio. Liberado para faturamento e limpeza."
                rows={3}
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setModalAuditoriaExternaOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              size="sm"
              onClick={confirmarAuditoriaExterna}
              disabled={transicionarMutation.isPending}
              className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5 text-xs font-medium"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {transicionarMutation.isPending ? "Liberando..." : "Confirmar e Enviar para Limpeza"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ============================================================
          MODAL 2: REGISTRAR ENVIO AO CONVÊNIO
         ============================================================ */}
      <Dialog open={modalEnvioOpen} onOpenChange={setModalEnvioOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Send className="h-5 w-5 text-cyan-600" />
              Registrar Envio ao Convênio
            </DialogTitle>
            <DialogDescription className="text-xs">
              Gere o protocolo e mova {contasAlvoModal.length} guia(s) do setor Limpeza e Envio para o Setor Enviado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Nº do Protocolo de Envio *</Label>
              <Input
                value={protocoloEnvioInput}
                onChange={(e) => setProtocoloEnvioInput(e.target.value)}
                placeholder="Ex: PROT-AMB-20261123-145"
                className="text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Método de Envio</Label>
              <Select value={metodoEnvioSelect} onValueChange={(val: any) => setMetodoEnvioSelect(val)}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rpa_portal">Robô / RPA Portal do Convênio</SelectItem>
                  <SelectItem value="webservice_tiss">Webservice TISS (Conexão Direta)</SelectItem>
                  <SelectItem value="manual">Upload Manual / Protocolo Físico</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setModalEnvioOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              size="sm"
              onClick={confirmarRegistroEnvio}
              disabled={transicionarMutation.isPending}
              className="bg-cyan-600 hover:bg-cyan-700 text-white gap-1.5 text-xs font-medium"
            >
              <Send className="h-3.5 w-3.5" />
              {transicionarMutation.isPending ? "Registrando..." : "Confirmar Envio ao Convênio"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ============================================================
          MODAL 3: DEVOLVER COM ERRO PARA FATURAMENTO
         ============================================================ */}
      <Dialog open={modalDevolverErroOpen} onOpenChange={setModalDevolverErroOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-red-700">
              <RotateCcw className="h-5 w-5 text-red-600" />
              Devolver Guia com Divergência
            </DialogTitle>
            <DialogDescription className="text-xs">
              Mova {contasAlvoModal.length} guia(s) de volta para o Setor de Faturamento para correção.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Tipo de Divergência *</Label>
              <Select value={tipoErroSelect} onValueChange={setTipoErroSelect}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="regra_gabarito">Divergência de Regra / Gabarito</SelectItem>
                  <SelectItem value="preco_divergente">Preço Unitário / Tabela Divergente</SelectItem>
                  <SelectItem value="autorizacao_senha">Falta de Senha / Autorização Inválida</SelectItem>
                  <SelectItem value="quantidade_divergente">Quantidade de Procedimentos Incorreta</SelectItem>
                  <SelectItem value="falha_prontuario">Laudo ou Relatório Pendente</SelectItem>
                  <SelectItem value="outro">Outro Motivo</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Descrição do Erro / Instruções de Correção *</Label>
              <Textarea
                value={descricaoErroInput}
                onChange={(e) => setDescricaoErroInput(e.target.value)}
                placeholder="Descreva detalhadamente o erro para que o faturista possa providenciar a retificação..."
                rows={3}
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setModalDevolverErroOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              size="sm"
              onClick={confirmarDevolverErro}
              disabled={transicionarMutation.isPending}
              className="bg-red-600 hover:bg-red-700 text-white gap-1.5 text-xs font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {transicionarMutation.isPending ? "Devolvendo..." : "Confirmar Devolução"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}

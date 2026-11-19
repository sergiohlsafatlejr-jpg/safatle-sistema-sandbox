import { useMemo, useState } from "react";
import {
  SETORES_LABELS_REUNIAO,
  STATUS_SETOR_LABELS_REUNIAO,
  type BriefingIaReuniao,
  type ContaDemandaReuniaoItem,
  type MetaUsuarioReuniao,
  type RelatorioConsolidadoReuniao,
  type RelatorioIndividualReuniao,
} from "@shared/fabricaReuniaoMatinal";
import {
  gerarPdfReuniaoConsolidada,
  gerarPdfReuniaoIndividual,
} from "@/lib/fabricaReuniaoPdfGenerator";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Target,
  UserCheck,
  Users,
} from "lucide-react";

interface FabricaReuniaoMatinalPanelProps {
  podeConsultarSetores: boolean;
  podeVerRelatorios: boolean;
  hospitais: Array<{ id: number; nome: string }>;
  colaboradores: Array<{ id: number; nome: string; cargoSetor?: string }>;
  meuUsuarioId: number | null;
  onAbrirContaNaEsteira: (params: { setorAtual: string; busca: string }) => void;
}

function fmtMoeda(valor: number | null | undefined): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function fmtDataBr(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || "-");
}

function obterDataHojeSaoPaulo(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function badgeStatusRitmo(status: MetaUsuarioReuniao["statusRitmo"]) {
  switch (status) {
    case "batida":
      return <Badge className="bg-emerald-600 text-white">Meta Batida</Badge>;
    case "no_ritmo":
      return <Badge className="bg-blue-600 text-white">No Ritmo</Badge>;
    case "atencao":
      return <Badge className="bg-amber-500 text-white">Atenção</Badge>;
    case "atrasada":
      return <Badge variant="destructive">Abaixo do Ritmo</Badge>;
    default:
      return <Badge variant="outline">Sem Meta</Badge>;
  }
}

function badgeOrigemGeracao(origem: string, geradoPorIa: boolean) {
  const origemLabel =
    origem === "cron_0730"
      ? "Snapshot automático legado"
      : origem === "manual"
        ? "Atualizado Manualmente"
        : "Leitura em Tempo Real";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="outline" className="gap-1 text-xs">
        <Clock className="h-3 w-3" />
        {origemLabel}
      </Badge>
      <Badge
        variant="secondary"
        className={`gap-1 text-xs ${
          geradoPorIa
            ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200"
            : ""
        }`}
      >
        <Sparkles className="h-3 w-3" />
        {geradoPorIa ? "Briefing IA" : "Briefing Estruturado"}
      </Badge>
    </div>
  );
}

function BlocoBriefingIa({
  briefing,
  calendario,
}: {
  briefing: BriefingIaReuniao;
  calendario: RelatorioIndividualReuniao["calendario"];
}) {
  return (
    <Card className="border-l-4 border-l-indigo-600 bg-gradient-to-r from-indigo-50/60 via-background to-slate-50/40 dark:from-indigo-950/20">
      <CardHeader className="pb-3">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-indigo-600 text-white">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <CardTitle className="text-base">{briefing.manchete}</CardTitle>
              <CardDescription className="text-xs">
                Pauta do 1º Horário • {fmtDataBr(calendario.dataReferencia)} •{" "}
                {calendario.diasUteisDecorridos}/{calendario.diasUteisTotal} dias úteis decorridos
                (restam {calendario.diasUteisRestantes} no mês)
              </CardDescription>
            </div>
          </div>
          <Badge variant="outline" className="w-fit text-xs">
            Mês em {calendario.percentualMesDecorrido}% dos dias úteis
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm leading-relaxed text-foreground">{briefing.resumoReuniao}</p>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-lg border bg-background/80 p-3 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5" />
              Foco Principal de Hoje & Ações
            </div>
            <p className="text-sm font-medium">{briefing.focoPrincipalHoje}</p>
            <div className="space-y-2 pt-1">
              {briefing.planoAcaoDia.map((item, idx) => (
                <div
                  key={idx}
                  className="text-xs rounded-md border p-2 flex items-start gap-2 bg-slate-50/70 dark:bg-slate-900/40"
                >
                  <Badge
                    variant={
                      item.prioridade === "imediata"
                        ? "destructive"
                        : item.prioridade === "alta"
                          ? "default"
                          : "secondary"
                    }
                    className="text-[10px] shrink-0 uppercase"
                  >
                    {item.prioridade}
                  </Badge>
                  <div>
                    <div className="font-semibold text-foreground">{item.acao}</div>
                    <div className="text-muted-foreground">{item.motivo}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="rounded-lg border bg-background/80 p-3 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <Target className="h-3.5 w-3.5" />
                Termômetro da Meta
              </div>
              <p className="text-sm">{briefing.mensagemMeta}</p>
            </div>

            <div className="rounded-lg border bg-background/80 p-3 space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" />
                Alertas Críticos da Esteira
              </div>
              {briefing.alertasCriticos.length === 0 ? (
                <p className="text-xs text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Nenhum alerta crítico registrado neste recorte.
                </p>
              ) : (
                <ul className="space-y-1 text-xs text-foreground list-disc pl-4">
                  {briefing.alertasCriticos.map((alerta, idx) => (
                    <li key={idx}>{alerta}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function CardsMetasReuniao({ metas }: { metas: MetaUsuarioReuniao[] }) {
  if (metas.length === 0) {
    return (
      <Card>
        <CardContent className="py-6 text-center text-sm text-muted-foreground">
          Nenhuma meta cadastrada na aba <strong>Relatórios & Metas</strong> para esta competência/escopo.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid md:grid-cols-2 gap-4">
      {metas.map((m) => (
        <Card key={m.metaId} className="border-t-4 border-t-emerald-600">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-sm">{m.usuarioNome}</div>
                <div className="text-xs text-muted-foreground">
                  {SETORES_LABELS_REUNIAO[m.setor] || m.setor} • {m.hospitalNome} •{" "}
                  {m.individual ? "Meta Individual" : "Meta Geral do Setor"}
                </div>
              </div>
              {badgeStatusRitmo(m.statusRitmo)}
            </div>

            {m.metaQuantidadeContas > 0 && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span>
                    Contas: <strong>{m.realizadoQuantidadeContas}</strong> /{" "}
                    {m.metaQuantidadeContas}
                  </span>
                  <span className="font-bold">{m.percentualQuantidade}%</span>
                </div>
                <Progress value={Math.min(100, m.percentualQuantidade)} className="h-2" />
                <div className="text-[11px] text-muted-foreground flex justify-between">
                  <span>
                    {m.faltaQuantidade > 0
                      ? `Faltam ${m.faltaQuantidade} conta(s)`
                      : "Meta de contas atingida!"}
                  </span>
                  {m.faltaQuantidade > 0 && (
                    <span className="font-semibold text-foreground">
                      Ritmo: {m.ritmoDiarioQtdNecessario}/dia útil
                    </span>
                  )}
                </div>
              </div>
            )}

            {m.metaValorFaturado > 0 && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span>
                    Valor: <strong>{fmtMoeda(m.realizadoValorFaturado)}</strong> /{" "}
                    {fmtMoeda(m.metaValorFaturado)}
                  </span>
                  <span className="font-bold">{m.percentualValor}%</span>
                </div>
                <Progress value={Math.min(100, m.percentualValor)} className="h-2" />
                <div className="text-[11px] text-muted-foreground flex justify-between">
                  <span>
                    {m.faltaValor > 0
                      ? `Faltam ${fmtMoeda(m.faltaValor)}`
                      : "Meta financeira atingida!"}
                  </span>
                  {m.faltaValor > 0 && (
                    <span className="font-semibold text-foreground">
                      Ritmo: {fmtMoeda(m.ritmoDiarioValorNecessario)}/dia útil
                    </span>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function TabelaContasReuniao({
  contas,
  emptyMessage,
  onAbrirConta,
}: {
  contas: ContaDemandaReuniaoItem[];
  emptyMessage: string;
  onAbrirConta: (params: { setorAtual: string; busca: string }) => void;
}) {
  if (contas.length === 0) {
    return (
      <div className="rounded-lg border py-8 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Conta / Paciente</TableHead>
          <TableHead>Hospital / Convênio</TableHead>
          <TableHead>Setor / Status</TableHead>
          <TableHead>Responsável</TableHead>
          <TableHead>Tempo Parado & Prazos</TableHead>
          <TableHead className="text-right">Valor</TableHead>
          <TableHead className="text-right">Ação</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {contas.map((c) => (
          <TableRow
            key={c.id}
            className={
              c.statusSetor === "devolvido_erro" ||
              c.guiaVencida25Dias ||
              c.prazoFaturamento60hEstourado
                ? "bg-red-50/60 dark:bg-red-950/20"
                : c.paradaNoSetor
                  ? "bg-amber-50/50 dark:bg-amber-950/20"
                  : ""
            }
          >
            <TableCell>
              <div className="font-semibold text-sm">{c.nomePaciente}</div>
              <div className="text-xs text-muted-foreground">
                Conta #{c.id}
                {c.numeroGuia ? ` • Guia ${c.numeroGuia}` : ""}
                {c.numeroAtendimento ? ` • Atend. ${c.numeroAtendimento}` : ""}
              </div>
              {c.ultimoMotivoRetorno && (
                <div className="text-[11px] text-red-700 dark:text-red-300 mt-0.5 line-clamp-2">
                  Motivo retorno: {c.ultimoMotivoRetorno}
                </div>
              )}
            </TableCell>
            <TableCell>
              <div className="text-xs font-medium">{c.hospitalNome}</div>
              <div className="text-xs text-muted-foreground">{c.convenioNome}</div>
            </TableCell>
            <TableCell>
              <div className="text-xs font-medium">
                {SETORES_LABELS_REUNIAO[c.setorAtual] || c.setorAtual}
              </div>
              <Badge
                variant={c.statusSetor === "devolvido_erro" ? "destructive" : "outline"}
                className="text-[10px] mt-0.5"
              >
                {STATUS_SETOR_LABELS_REUNIAO[c.statusSetor] || c.statusSetor}
              </Badge>
            </TableCell>
            <TableCell className="text-xs">
              {c.responsavelAtualNome || (
                <span className="text-muted-foreground italic">Fila Geral</span>
              )}
            </TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-1">
                <Badge
                  variant={c.paradaCriticaNoSetor ? "destructive" : c.paradaNoSetor ? "secondary" : "outline"}
                  className="text-[10px]"
                >
                  {c.tempoParadoSetorFormatado} no setor
                </Badge>
                {c.prazoFaturamento60hEstourado && (
                  <Badge variant="destructive" className="text-[10px]">
                    SLA &gt;60h ({c.horasDesdeChegadaSafatle}h)
                  </Badge>
                )}
                {!c.prazoFaturamento60hEstourado && c.prazoFaturamento60hEmAlerta && (
                  <Badge className="bg-amber-500 text-white text-[10px]">
                    Alerta 48h ({c.horasDesdeChegadaSafatle}h)
                  </Badge>
                )}
                {c.guiaVencida25Dias && (
                  <Badge variant="destructive" className="text-[10px]">
                    Guia &gt;25d ({c.diasDesdeAlta}d)
                  </Badge>
                )}
                {!c.guiaVencida25Dias && c.guiaEmAlertaPreventivo && (
                  <Badge className="bg-amber-500 text-white text-[10px]">
                    Alta {c.diasDesdeAlta}d/25d
                  </Badge>
                )}
              </div>
            </TableCell>
            <TableCell className="text-right font-semibold text-xs">
              {fmtMoeda(c.valorFaturado)}
            </TableCell>
            <TableCell className="text-right">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1"
                onClick={() =>
                  onAbrirConta({
                    setorAtual: c.setorAtual,
                    busca: c.numeroGuia || c.numeroAtendimento || c.nomePaciente,
                  })
                }
              >
                Abrir
                <ArrowRight className="h-3 w-3" />
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function FabricaReuniaoMatinalPanel({
  podeConsultarSetores,
  podeVerRelatorios,
  hospitais,
  colaboradores,
  meuUsuarioId,
  onAbrirContaNaEsteira,
}: FabricaReuniaoMatinalPanelProps) {
  const utils = trpc.useUtils();
  const hoje = useMemo(() => obterDataHojeSaoPaulo(), []);
  const [dataSelecionada, setDataSelecionada] = useState<string>(hoje);
  const [modoVisao, setModoVisao] = useState<"consolidado" | "individual">(
    podeVerRelatorios ? "consolidado" : "individual"
  );
  const [usuarioAlvoId, setUsuarioAlvoId] = useState<string>("meu");
  const [hospitalFiltro, setHospitalFiltro] = useState<string>("todos");
  const [atualizandoManual, setAtualizandoManual] = useState<boolean>(false);

  const hospitalIdNum =
    hospitalFiltro !== "todos" ? Number(hospitalFiltro) : undefined;
  const targetUserNum =
    podeVerRelatorios && usuarioAlvoId !== "meu"
      ? Number(usuarioAlvoId)
      : undefined;

  const visaoEfetiva = podeVerRelatorios ? modoVisao : "individual";

  const consolidadaQuery =
    trpc.fabricaFaturamento.obterReuniaoMatinalConsolidada.useQuery(
      {
        dataReferencia: dataSelecionada,
        hospitalEstabelecimentoId: hospitalIdNum,
      },
      {
        enabled: podeConsultarSetores && podeVerRelatorios && visaoEfetiva === "consolidado",
      }
    );

  const individualQuery =
    trpc.fabricaFaturamento.obterMinhaReuniaoMatinal.useQuery(
      {
        dataReferencia: dataSelecionada,
        targetUsuarioId: targetUserNum,
        hospitalEstabelecimentoId: hospitalIdNum,
      },
      {
        enabled: podeConsultarSetores && visaoEfetiva === "individual",
      }
    );

  const gerarEquipeMutation =
    trpc.fabricaFaturamento.gerarReuniaoMatinalEquipeAgora.useMutation();

  const datasDisponiveis = useMemo(() => {
    const lista =
      visaoEfetiva === "consolidado"
        ? consolidadaQuery.data?.datasDisponiveis
        : individualQuery.data?.datasDisponiveis;
    return [...new Set([hoje, dataSelecionada, ...(lista || [])])]
      .filter(Boolean)
      .sort()
      .reverse();
  }, [consolidadaQuery.data, individualQuery.data, hoje, dataSelecionada, visaoEfetiva]);

  const handleAtualizarAgora = async () => {
    if (dataSelecionada !== obterDataHojeSaoPaulo()) {
      toast.error("Datas passadas são somente leitura de snapshot. Selecione Hoje para gerar.");
      return;
    }
    setAtualizandoManual(true);
    try {
      if (visaoEfetiva === "consolidado" && podeVerRelatorios) {
        const res = await gerarEquipeMutation.mutateAsync({
          dataReferencia: dataSelecionada,
          hospitalEstabelecimentoId: hospitalIdNum,
        });
        await utils.fabricaFaturamento.obterReuniaoMatinalConsolidada.invalidate();
        await utils.fabricaFaturamento.obterMinhaReuniaoMatinal.invalidate();
        toast.success(
          `Reunião matinal atualizada! ${res.totalIndividuaisGerados} relatório(s) individual(is) gerado(s).`
        );
      } else {
        const atualizado = await utils.fabricaFaturamento.obterMinhaReuniaoMatinal.fetch({
          dataReferencia: dataSelecionada,
          targetUsuarioId: targetUserNum,
          hospitalEstabelecimentoId: hospitalIdNum,
          forcarRegeracao: true,
        });
        utils.fabricaFaturamento.obterMinhaReuniaoMatinal.setData(
          {
            dataReferencia: dataSelecionada,
            targetUsuarioId: targetUserNum,
            hospitalEstabelecimentoId: hospitalIdNum,
          },
          atualizado
        );
        toast.success("Relatório individual atualizado com os dados atuais da esteira!");
      }
    } catch (err: any) {
      toast.error(err?.message || "Não foi possível atualizar a reunião matinal.");
    } finally {
      setAtualizandoManual(false);
    }
  };

  const handleExportarPdf = () => {
    if ((consolidadaQuery.error && visaoEfetiva === "consolidado") ||
        (individualQuery.error && visaoEfetiva === "individual")) return;
    if (visaoEfetiva === "consolidado" && consolidadaQuery.data?.relatorio) {
      gerarPdfReuniaoConsolidada(consolidadaQuery.data.relatorio);
      toast.success("PDF consolidado da Reunião Matinal gerado!");
      return;
    }
    if (individualQuery.data?.relatorio) {
      gerarPdfReuniaoIndividual(individualQuery.data.relatorio);
      toast.success("PDF individual da Reunião Matinal gerado!");
    }
  };

  const carregando =
    visaoEfetiva === "consolidado"
      ? consolidadaQuery.isLoading
      : individualQuery.isLoading;

  const erroConsulta =
    visaoEfetiva === "consolidado"
      ? consolidadaQuery.error
      : individualQuery.error;

  const relatorioInd: RelatorioIndividualReuniao | undefined =
    individualQuery.data?.relatorio;
  const relatorioCons: RelatorioConsolidadoReuniao | undefined =
    consolidadaQuery.data?.relatorio;

  const persistidoEmBanco =
    visaoEfetiva === "consolidado"
      ? consolidadaQuery.data?.persistidoEmBanco
      : individualQuery.data?.persistidoEmBanco;

  return (
    <div className="space-y-6">
      {/* Barra de Controles da Reunião Matinal */}
      <Card className="border-t-4 border-t-indigo-600 shadow-sm">
        <CardHeader className="pb-4">
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Bot className="h-5 w-5 text-indigo-600" />
                  Agente de Reunião Matinal — Esteira de Faturamento
                </CardTitle>
                <Badge variant="outline" className="text-xs">
                  Manual assistida • Automático indisponível
                </Badge>
              </div>
              <CardDescription>
                Leitura no escopo autorizado por usuário, hospital e setor: demandas prioritárias, contas paradas, alertas de prazo (60h / 25d) e acompanhamento de metas mensais.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {podeVerRelatorios && (
                <div className="flex rounded-lg border p-0.5 bg-muted/40">
                  <Button
                    size="sm"
                    variant={visaoEfetiva === "consolidado" ? "default" : "ghost"}
                    onClick={() => setModoVisao("consolidado")}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Users className="h-3.5 w-3.5" />
                    Reunião Geral
                  </Button>
                  <Button
                    size="sm"
                    variant={visaoEfetiva === "individual" ? "default" : "ghost"}
                    onClick={() => setModoVisao("individual")}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Por Usuário
                  </Button>
                </div>
              )}

              {podeVerRelatorios && visaoEfetiva === "individual" && (
                <Select value={usuarioAlvoId} onValueChange={setUsuarioAlvoId}>
                  <SelectTrigger className="w-[210px] h-9 text-xs">
                    <SelectValue placeholder="Selecionar colaborador" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="meu">Meu Relatório Individual</SelectItem>
                    {colaboradores
                      .filter((c) => c.id !== meuUsuarioId)
                      .map((c) => (
                        <SelectItem key={c.id} value={String(c.id)}>
                          {c.nome} {c.cargoSetor ? `(${c.cargoSetor})` : ""}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}

              {podeVerRelatorios && (
                <Select value={hospitalFiltro} onValueChange={setHospitalFiltro}>
                  <SelectTrigger className="w-[190px] h-9 text-xs">
                    <SelectValue placeholder="Hospital" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os Hospitais</SelectItem>
                    {hospitais.map((h) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <Select value={dataSelecionada} onValueChange={setDataSelecionada}>
                <SelectTrigger className="w-[155px] h-9 text-xs">
                  <Calendar className="h-3.5 w-3.5 mr-1.5" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {datasDisponiveis.map((d) => (
                    <SelectItem key={d} value={d}>
                      {fmtDataBr(d)} {d === hoje ? "(Hoje)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                size="sm"
                variant="outline"
                onClick={handleAtualizarAgora}
                disabled={atualizandoManual || carregando || dataSelecionada !== hoje}
                className="h-9 gap-1.5 text-xs"
              >
                {atualizandoManual ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Atualizar Agora
              </Button>

              <Button
                size="sm"
                onClick={handleExportarPdf}
                disabled={carregando || Boolean(erroConsulta) || (!relatorioCons && !relatorioInd)}
                className="h-9 gap-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar PDF
              </Button>
            </div>
          </div>

          <p className="mt-3 text-xs text-muted-foreground">
            Geração de equipe manual assistida, restrita à gestão autorizada. Automação indisponível e desligada por padrão (DefaultOff); configuração futura requer autorização separada. Datas passadas consultam somente snapshots do escopo atual.
          </p>
          {persistidoEmBanco === false && !carregando && (
            <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
              Snapshot disponível apenas na memória deste processo, não durável entre reinicializações. Persistência futura exige configuração e validação separadas; nenhuma migração é aplicada por esta tela.
            </div>
          )}
        </CardHeader>
      </Card>

      {carregando && (
        <Card>
          <CardContent className="py-12 flex flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
            <div className="text-sm font-medium">
              O agente está lendo a esteira de faturamento e montando o briefing matinal...
            </div>
          </CardContent>
        </Card>
      )}

      {erroConsulta && !carregando && (
        <Card className="border-red-300">
          <CardContent className="py-6 text-sm text-red-700">
            Falha ao carregar a reunião matinal: {erroConsulta.message}
          </CardContent>
        </Card>
      )}

      {/* VISÃO CONSOLIDADA (GESTORES) */}
      {!carregando && !erroConsulta && visaoEfetiva === "consolidado" && relatorioCons && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            {badgeOrigemGeracao(relatorioCons.origemGeracao, relatorioCons.geradoPorIa)}
            <span className="text-xs text-muted-foreground">
              Gerado em {new Date(relatorioCons.geradoEmIso).toLocaleString("pt-BR")}
            </span>
          </div>

          <BlocoBriefingIa
            briefing={relatorioCons.briefingIa}
            calendario={relatorioCons.calendario}
          />

          {/* KPIs Gerais */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Contas Ativas</div>
                <div className="text-2xl font-bold mt-1">
                  {relatorioCons.resumoGeral.totalContasAtivasEsteira}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {fmtMoeda(relatorioCons.resumoGeral.valorAtivoEsteira)}
                </div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-red-500">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Devolvidas c/ Erro</div>
                <div className="text-2xl font-bold text-red-600 mt-1">
                  {relatorioCons.resumoGeral.totalDevolvidasErro}
                </div>
                <div className="text-[11px] text-muted-foreground">Retrabalho imediato</div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-amber-500">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Paradas &gt;24h</div>
                <div className="text-2xl font-bold text-amber-700 mt-1">
                  {relatorioCons.resumoGeral.totalParadasMais24h}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioCons.resumoGeral.totalParadasMais48h} críticas (&gt;48h)
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">SLA 60h / Guia 25d</div>
                <div className="text-2xl font-bold text-red-700 mt-1">
                  {relatorioCons.resumoGeral.totalSla60hEstouradas +
                    relatorioCons.resumoGeral.totalGuiasVencidas25d}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioCons.resumoGeral.totalSla60hEstouradas} 60h •{" "}
                  {relatorioCons.resumoGeral.totalGuiasVencidas25d} 25d
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Fila Sem Responsável</div>
                <div className="text-2xl font-bold mt-1">
                  {relatorioCons.resumoGeral.totalFilaSemResponsavel}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioCons.contasCriticasSemResponsavel.length} crítica(s) sem dono
                </div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-emerald-600">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Faturado no Mês</div>
                <div className="text-2xl font-bold text-emerald-700 mt-1">
                  {relatorioCons.resumoGeral.totalFaturadasMes}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {fmtMoeda(relatorioCons.resumoGeral.valorFaturadoMes)}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Metas da Competência */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Target className="h-4 w-4 text-emerald-600" />
              Metas da Esteira ({relatorioCons.competencia})
            </h3>
            <CardsMetasReuniao metas={relatorioCons.metasGerais} />
          </div>

          {/* Sub-abas da Reunião Geral */}
          <Tabs defaultValue="usuarios" className="space-y-4">
            <TabsList className="grid grid-cols-2 md:grid-cols-4 w-full">
              <TabsTrigger value="usuarios">
                1. Por Usuário ({relatorioCons.colaboradores.length})
              </TabsTrigger>
              <TabsTrigger value="setores">
                2. Gargalos por Setor ({relatorioCons.porSetor.length})
              </TabsTrigger>
              <TabsTrigger value="sem_dono">
                3. Críticas Sem Dono ({relatorioCons.contasCriticasSemResponsavel.length})
              </TabsTrigger>
              <TabsTrigger value="paradas_geral">
                4. Top Contas Paradas ({relatorioCons.topContasParadasGeral.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="usuarios">
              <Card>
                <CardContent className="pt-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Usuário da Esteira</TableHead>
                        <TableHead>Setores</TableHead>
                        <TableHead className="text-center">Em Posse</TableHead>
                        <TableHead className="text-center">Fila Setor</TableHead>
                        <TableHead className="text-center">Devolvidas</TableHead>
                        <TableHead className="text-center">Paradas &gt;24h</TableHead>
                        <TableHead className="text-center">Produzido Mês</TableHead>
                        <TableHead>Meta</TableHead>
                        <TableHead className="text-right">Relatório Individual</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {relatorioCons.colaboradores.map((c) => (
                        <TableRow key={c.usuarioId}>
                          <TableCell>
                            <div className="font-semibold text-sm">{c.usuarioNome}</div>
                            <div className="text-xs text-muted-foreground">{c.cargoSetor}</div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1">
                              {c.setoresPermitidos.map((s) => (
                                <Badge key={s} variant="outline" className="text-[10px]">
                                  {SETORES_LABELS_REUNIAO[s] || s}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-center font-semibold">
                            {c.demandasAtribuidas}
                          </TableCell>
                          <TableCell className="text-center text-muted-foreground">
                            {c.filaDisponivelSetor}
                          </TableCell>
                          <TableCell className="text-center">
                            {c.devolvidasErro > 0 ? (
                              <Badge variant="destructive">{c.devolvidasErro}</Badge>
                            ) : (
                              "0"
                            )}
                          </TableCell>
                          <TableCell className="text-center">
                            {c.contasParadas > 0 ? (
                              <Badge className="bg-amber-500 text-white">{c.contasParadas}</Badge>
                            ) : (
                              "0"
                            )}
                          </TableCell>
                          <TableCell className="text-center text-xs">
                            <div className="font-semibold">{c.produzidoContasMes} cts</div>
                            <div className="text-muted-foreground">
                              {fmtMoeda(c.produzidoValorMes)}
                            </div>
                          </TableCell>
                          <TableCell>
                            {c.metaPrincipal ? (
                              <div className="space-y-1 min-w-[130px]">
                                <div className="flex items-center justify-between gap-1 text-xs">
                                  <span>{c.metaPrincipal.percentualQuantidade}%</span>
                                  {badgeStatusRitmo(c.metaPrincipal.statusRitmo)}
                                </div>
                                <Progress
                                  value={Math.min(100, c.metaPrincipal.percentualQuantidade)}
                                  className="h-1.5"
                                />
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">Sem meta</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setUsuarioAlvoId(String(c.usuarioId));
                                setModoVisao("individual");
                              }}
                            >
                              Ver Briefing
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="setores">
              <Card>
                <CardContent className="pt-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Setor da Esteira</TableHead>
                        <TableHead className="text-center">Total</TableHead>
                        <TableHead className="text-center">Fila</TableHead>
                        <TableHead className="text-center">Em Curso</TableHead>
                        <TableHead className="text-center">Devolvidas</TableHead>
                        <TableHead className="text-center">Paradas &gt;24h</TableHead>
                        <TableHead className="text-center">Paradas &gt;48h</TableHead>
                        <TableHead className="text-center">SLA &gt;60h / Guia &gt;25d</TableHead>
                        <TableHead className="text-center">Média no Setor</TableHead>
                        <TableHead className="text-right">Valor em Fluxo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {relatorioCons.porSetor.map((s) => (
                        <TableRow key={s.setor}>
                          <TableCell className="font-semibold">{s.label}</TableCell>
                          <TableCell className="text-center font-bold">{s.totalContas}</TableCell>
                          <TableCell className="text-center">{s.emFila}</TableCell>
                          <TableCell className="text-center">{s.emAndamento}</TableCell>
                          <TableCell className="text-center text-red-600 font-semibold">
                            {s.devolvidasErro}
                          </TableCell>
                          <TableCell className="text-center text-amber-700 font-semibold">
                            {s.paradasMais24h}
                          </TableCell>
                          <TableCell className="text-center text-red-700 font-semibold">
                            {s.paradasMais48h}
                          </TableCell>
                          <TableCell className="text-center text-xs">
                            {s.sla60hEstouradas} / {s.guiasVencidas25d}
                          </TableCell>
                          <TableCell className="text-center">{s.mediaHorasNoSetor}h</TableCell>
                          <TableCell className="text-right font-semibold">
                            {fmtMoeda(s.valorTotal)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="sem_dono">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioCons.contasCriticasSemResponsavel}
                    emptyMessage="Nenhuma conta crítica parada na fila geral sem responsável."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="paradas_geral">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioCons.topContasParadasGeral}
                    emptyMessage="Nenhuma conta parada ou com alerta crítico na esteira."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      )}

      {/* VISÃO INDIVIDUAL (POR USUÁRIO DA ESTEIRA) */}
      {!carregando && !erroConsulta && visaoEfetiva === "individual" && relatorioInd && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            {badgeOrigemGeracao(relatorioInd.origemGeracao, relatorioInd.geradoPorIa)}
            <span className="text-xs text-muted-foreground">
              Colaborador: <strong>{relatorioInd.usuarioNome}</strong> ({relatorioInd.cargoSetor}) •{" "}
              Gerado em {new Date(relatorioInd.geradoEmIso).toLocaleString("pt-BR")}
            </span>
          </div>

          <BlocoBriefingIa
            briefing={relatorioInd.briefingIa}
            calendario={relatorioInd.calendario}
          />

          {/* KPIs Individuais */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Atribuídas a Mim</div>
                <div className="text-2xl font-bold text-blue-700 mt-1">
                  {relatorioInd.resumoNumeros.minhasAtribuidas}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  + {relatorioInd.resumoNumeros.filaDoMeuSetor} na fila do setor
                </div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-red-500">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Devolvidas c/ Erro</div>
                <div className="text-2xl font-bold text-red-600 mt-1">
                  {relatorioInd.resumoNumeros.devolvidasComErro}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioInd.resumoNumeros.errosPendentesCorrecao} apontamento(s)
                </div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-amber-500">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Contas Paradas &gt;24h</div>
                <div className="text-2xl font-bold text-amber-700 mt-1">
                  {relatorioInd.resumoNumeros.contasParadasMais24h}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioInd.resumoNumeros.contasParadasMais48h} críticas (&gt;48h)
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Risco de Prazo</div>
                <div className="text-2xl font-bold text-red-700 mt-1">
                  {relatorioInd.resumoNumeros.sla60hEstouradas +
                    relatorioInd.resumoNumeros.guiasVencidas25d}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {relatorioInd.resumoNumeros.sla60hEstouradas} SLA 60h •{" "}
                  {relatorioInd.resumoNumeros.guiasVencidas25d} Guia 25d
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Valor em Risco</div>
                <div className="text-lg font-bold mt-1">
                  {fmtMoeda(relatorioInd.resumoNumeros.valorTotalEmRisco)}
                </div>
                <div className="text-[11px] text-muted-foreground">Paradas / Erros / Prazos</div>
              </CardContent>
            </Card>
            <Card className="border-l-4 border-l-emerald-600">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Produzido no Mês</div>
                <div className="text-2xl font-bold text-emerald-700 mt-1">
                  {relatorioInd.producaoMes.faturadas || relatorioInd.producaoMes.totalMovimentadas}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {fmtMoeda(relatorioInd.producaoMes.valorFaturado)}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Metas do Usuário */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Target className="h-4 w-4 text-emerald-600" />
              Acompanhamento de Metas ({relatorioInd.competencia})
            </h3>
            <CardsMetasReuniao metas={relatorioInd.metas} />
          </div>

          {/* Listas de Demandas do Usuário */}
          <Tabs defaultValue="paradas" className="space-y-4">
            <TabsList className="grid grid-cols-2 md:grid-cols-4 w-full">
              <TabsTrigger value="paradas" className="gap-1">
                <Clock className="h-3.5 w-3.5" />
                Paradas & Prazos ({relatorioInd.demandas.contasParadas.length})
              </TabsTrigger>
              <TabsTrigger value="devolvidas" className="gap-1">
                <RotateCcw className="h-3.5 w-3.5" />
                Devolvidas c/ Erro ({relatorioInd.demandas.devolvidasErro.length})
              </TabsTrigger>
              <TabsTrigger value="minhas" className="gap-1">
                <UserCheck className="h-3.5 w-3.5" />
                Atribuídas ({relatorioInd.demandas.atribuidasAoUsuario.length})
              </TabsTrigger>
              <TabsTrigger value="fila" className="gap-1">
                <Layers className="h-3.5 w-3.5" />
                Fila do Setor ({relatorioInd.demandas.filaSetorPrioritaria.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="paradas">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioInd.demandas.contasParadas}
                    emptyMessage="Nenhuma conta parada ou com alerta de prazo no seu escopo."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="devolvidas">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioInd.demandas.devolvidasErro}
                    emptyMessage="Nenhuma conta devolvida com erro pendente."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="minhas">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioInd.demandas.atribuidasAoUsuario}
                    emptyMessage="Nenhuma conta atribuída diretamente a você neste momento."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="fila">
              <Card>
                <CardContent className="pt-4">
                  <TabelaContasReuniao
                    contas={relatorioInd.demandas.filaSetorPrioritaria}
                    emptyMessage="Nenhuma conta aguardando na fila geral do(s) seu(s) setor(es)."
                    onAbrirConta={onAbrirContaNaEsteira}
                  />
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
}

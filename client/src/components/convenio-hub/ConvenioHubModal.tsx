import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { toast } from "sonner";
import {
  Building2,
  FileText,
  Layers,
  ShieldCheck,
  Sparkles,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  BookOpen,
  SlidersHorizontal,
} from "lucide-react";
import { ContratoDossieModal } from "@/components/ContratoDossieModal";
import { RegrasPrecoContrato220 } from "@/components/RegrasPrecoContrato220";

export interface ConvenioHubModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  estabelecimentoId: number;
  estabelecimentoNome?: string;
  convenioId: number;
  convenioNome: string;
  registroAns?: string | null;
}

const hojeIso = () => new Date().toISOString().slice(0, 10);

export function ConvenioHubModal({
  open,
  onOpenChange,
  estabelecimentoId,
  estabelecimentoNome,
  convenioId,
  convenioNome,
  registroAns,
}: ConvenioHubModalProps) {
  const [aba, setAba] = useState("estabelecimento");
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();

  // ========================
  // ABA 1: CONFIG ESTABELECIMENTO
  // ========================
  const configQuery = trpc.convenioArquitetura.obterConfigEstabelecimento.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && estabelecimentoId > 0 && convenioId > 0 }
  );

  const [ativoLocal, setAtivoLocal] = useState<"sim" | "nao">("sim");
  const [codigoInterno, setCodigoInterno] = useState("");
  const [modoFechamento, setModoFechamento] = useState<"mes_civil" | "regra_fixa" | "calendario_mensal">("mes_civil");
  const [periodicidadeFechamento, setPeriodicidadeFechamento] = useState<"mensal" | "quinzenal">("mensal");
  const [diaFechamento1, setDiaFechamento1] = useState("");
  const [diaFechamento2, setDiaFechamento2] = useState("");
  const [slaMinimo, setSlaMinimo] = useState("60");
  const [prazoGuia, setPrazoGuia] = useState("25");
  const [prazoGlosa, setPrazoGlosa] = useState("30");
  const [tipoTabelaMatMed, setTipoTabelaMatMed] = useState<
    "tabela_propria" | "brasindice_simpro" | "hibrida" | "somente_brasindice" | "somente_simpro"
  >("hibrida");
  const [categoriaHospitalPadrao, setCategoriaHospitalPadrao] = useState("");
  const [observacoesLocal, setObservacoesLocal] = useState("");

  useEffect(() => {
    const cfg = configQuery.data;
    if (!cfg) return;
    setAtivoLocal(cfg.ativo);
    setCodigoInterno(cfg.codigoInterno ?? "");
    setModoFechamento(cfg.modoFechamento);
    setPeriodicidadeFechamento(cfg.periodicidadeFechamento);
    setDiaFechamento1(cfg.diaFechamento1 != null ? String(cfg.diaFechamento1) : "");
    setDiaFechamento2(cfg.diaFechamento2 != null ? String(cfg.diaFechamento2) : "");
    setSlaMinimo(String(cfg.slaMinimoHospitalHoras));
    setPrazoGuia(String(cfg.prazoVencimentoGuiaDias));
    setPrazoGlosa(String(cfg.prazoRecursoGlosa));
    setTipoTabelaMatMed(cfg.tipoTabelaMatMed);
    setCategoriaHospitalPadrao(cfg.categoriaHospitalPadrao ?? "");
    setObservacoesLocal(cfg.observacoes ?? "");
  }, [configQuery.data]);

  const salvarConfigMut = trpc.convenioArquitetura.salvarConfigEstabelecimento.useMutation({
    onSuccess: () => {
      toast.success("Configuração do convênio salva para este estabelecimento.");
      utils.convenioArquitetura.obterConfigEstabelecimento.invalidate({ estabelecimentoId, convenioId });
      utils.convenioArquitetura.listarConfigsEstabelecimento.invalidate({ estabelecimentoId });
    },
    onError: err => toast.error(err.message),
  });

  // ========================
  // ABA 2: PLANOS / SUBPLANOS & CATEGORIAS
  // ========================
  const planosQuery = trpc.convenioArquitetura.listarPlanos.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && estabelecimentoId > 0 && convenioId > 0 }
  );
  const [novoPlanoCodigo, setNovoPlanoCodigo] = useState("");
  const [novoPlanoSubplano, setNovoPlanoSubplano] = useState("");
  const [novoPlanoCategoria, setNovoPlanoCategoria] = useState("");
  const [novoPlanoNome, setNovoPlanoNome] = useState("");
  const [novoPlanoAcomodacao, setNovoPlanoAcomodacao] = useState<
    "enfermaria" | "apartamento" | "uti" | "ambulatorial" | "outros"
  >("enfermaria");
  const [novoPlanoFatorHon, setNovoPlanoFatorHon] = useState("1.00");

  const salvarPlanoMut = trpc.convenioArquitetura.salvarPlano.useMutation({
    onSuccess: () => {
      toast.success("Plano / categoria salvo com sucesso.");
      setNovoPlanoCodigo("");
      setNovoPlanoSubplano("");
      setNovoPlanoCategoria("");
      setNovoPlanoNome("");
      setNovoPlanoAcomodacao("enfermaria");
      setNovoPlanoFatorHon("1.00");
      utils.convenioArquitetura.listarPlanos.invalidate({ estabelecimentoId, convenioId });
    },
    onError: err => toast.error(err.message),
  });

  // ========================
  // ABA 3: CONTRATOS & DOSSIÊ (CADASTRO + GESTÃO INLINE)
  // ========================
  const contratosQuery = trpc.contratosConvenios.listar.useQuery(
    { estabelecimentoId },
    { enabled: open && aba === "contratos" && estabelecimentoId > 0 && convenioId > 0 }
  );
  const contratosDoConvenio = (contratosQuery.data ?? []).filter(
    (c: any) => Number(c.convenioId) === convenioId
  );
  const [dossieContratoId, setDossieContratoId] = useState<number | null>(null);
  const [regra220ContratoId, setRegra220ContratoId] = useState<number | null>(null);

  const [contratoFormAberto, setContratoFormAberto] = useState(false);
  const [contratoEditId, setContratoEditId] = useState<number | null>(null);
  const [contratoNumero, setContratoNumero] = useState("");
  const [contratoInicio, setContratoInicio] = useState(hojeIso());
  const [contratoFim, setContratoFim] = useState("");
  const [contratoDiasAviso, setContratoDiasAviso] = useState("45");
  const [contratoStatus, setContratoStatus] = useState<
    "ativo" | "vencendo" | "vencido" | "inativo" | "renovado"
  >("ativo");
  const [contratoEmail, setContratoEmail] = useState("");
  const [contratoReajuste, setContratoReajuste] = useState("");
  const [contratoObs, setContratoObs] = useState("");

  const limparFormContrato = () => {
    setContratoEditId(null);
    setContratoNumero("");
    setContratoInicio(hojeIso());
    setContratoFim("");
    setContratoDiasAviso("45");
    setContratoStatus("ativo");
    setContratoEmail("");
    setContratoReajuste("");
    setContratoObs("");
    setContratoFormAberto(false);
  };

  const criarContratoMut = trpc.contratosConvenios.criar.useMutation({
    onSuccess: () => {
      toast.success("Contrato cadastrado neste convênio!");
      limparFormContrato();
      utils.contratosConvenios.listar.invalidate({ estabelecimentoId });
    },
    onError: err => toast.error(err.message),
  });

  const atualizarContratoMut = trpc.contratosConvenios.atualizar.useMutation({
    onSuccess: () => {
      toast.success("Contrato atualizado!");
      limparFormContrato();
      utils.contratosConvenios.listar.invalidate({ estabelecimentoId });
    },
    onError: err => toast.error(err.message),
  });

  const abrirEdicaoContrato = (c: any) => {
    setContratoEditId(c.id);
    setContratoNumero(c.numeroContrato ?? "");
    setContratoInicio(c.dataInicio ? String(c.dataInicio).slice(0, 10) : "");
    setContratoFim(c.dataFim ? String(c.dataFim).slice(0, 10) : "");
    setContratoDiasAviso(String(c.diasAvisoVencimento ?? 45));
    setContratoStatus(c.status ?? "ativo");
    setContratoEmail(c.emailContato ?? "");
    setContratoReajuste(c.reajusteProposto != null ? String(c.reajusteProposto) : "");
    setContratoObs(c.observacoes ?? "");
    setContratoFormAberto(true);
  };

  // ========================
  // ABA 4: TABELAS VINCULADAS, EXCEÇÕES E SIMULADOR
  // ========================
  const resumoLegadoQuery = trpc.convenioArquitetura.resumoTabelaLegada.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && aba === "precos" && estabelecimentoId > 0 && convenioId > 0 }
  );
  const edicoesQuery = trpc.convenioArquitetura.listarEdicoesTabela.useQuery(
    { estabelecimentoId, apenasAtivas: true },
    { enabled: open && aba === "precos" && estabelecimentoId > 0 }
  );
  const vinculosTabQuery = trpc.convenioArquitetura.listarVinculosTabela.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && aba === "precos" && estabelecimentoId > 0 && convenioId > 0 }
  );
  const excecoesQuery = trpc.convenioArquitetura.listarExcecoesPreco.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && aba === "precos" && estabelecimentoId > 0 && convenioId > 0 }
  );

  const [vincEdicaoId, setVincEdicaoId] = useState("");
  const [vincTipoItem, setVincTipoItem] = useState<"procedimentos" | "diarias" | "taxas" | "mat_med">("procedimentos");
  const [vincPlanoId, setVincPlanoId] = useState("todos");
  const [vincPct, setVincPct] = useState("0");
  const [vincUco, setVincUco] = useState("");
  const [vincFilme, setVincFilme] = useState("");
  const [vincVigencia, setVincVigencia] = useState(hojeIso());

  const salvarVinculoTabMut = trpc.convenioArquitetura.salvarVinculoTabela.useMutation({
    onSuccess: () => {
      toast.success("Edição de tabela vinculada ao convênio.");
      setVincEdicaoId("");
      setVincPct("0");
      utils.convenioArquitetura.listarVinculosTabela.invalidate({ estabelecimentoId, convenioId });
    },
    onError: err => toast.error(err.message),
  });

  const [excEscopo, setExcEscopo] = useState<"item" | "grupo_especialidade" | "tipo_atendimento">("item");
  const [excTipoItem, setExcTipoItem] = useState<"procedimentos" | "diarias" | "taxas" | "mat_med">("procedimentos");
  const [excCodigo, setExcCodigo] = useState("");
  const [excGrupo, setExcGrupo] = useState("");
  const [excModo, setExcModo] = useState<"valor_fixo" | "percentual_ajuste" | "nao_coberto">("valor_fixo");
  const [excValor, setExcValor] = useState("");
  const [excPct, setExcPct] = useState("");
  const [excVigencia, setExcVigencia] = useState(hojeIso());
  const [excMotivo, setExcMotivo] = useState("");

  const salvarExcecaoMut = trpc.convenioArquitetura.salvarExcecaoPreco.useMutation({
    onSuccess: () => {
      toast.success("Exceção de preço registrada.");
      setExcCodigo("");
      setExcGrupo("");
      setExcValor("");
      setExcPct("");
      setExcMotivo("");
      utils.convenioArquitetura.listarExcecoesPreco.invalidate({ estabelecimentoId, convenioId });
    },
    onError: err => toast.error(err.message),
  });

  // Simulador em cascata
  const [simCodigo, setSimCodigo] = useState("");
  const [simData, setSimData] = useState(hojeIso());
  const [simPlanoId, setSimPlanoId] = useState("todos");
  const [simAtivo, setSimAtivo] = useState(false);

  const simulacaoQuery = trpc.convenioArquitetura.simularPreco.useQuery(
    {
      estabelecimentoId,
      convenioId,
      planoId: simPlanoId === "todos" ? null : Number(simPlanoId),
      codigo: simCodigo.trim(),
      dataReferencia: simData,
    },
    { enabled: simAtivo && simCodigo.trim().length > 0 }
  );

  // Auditoria ao vivo de conta existente (contas_convenio_itens)
  const [contaNumero, setContaNumero] = useState("");
  const [contaAtivo, setContaAtivo] = useState(false);
  const simularContaQuery = trpc.convenioArquitetura.simularContaExistente.useQuery(
    {
      estabelecimentoId,
      convenioId,
      numeroConta: contaNumero.trim(),
      planoId: simPlanoId === "todos" ? null : Number(simPlanoId),
    },
    { enabled: contaAtivo && contaNumero.trim().length > 0 }
  );

  // ========================
  // ABA 5: REGRAS APLICADAS
  // ========================
  const regrasQuery = trpc.convenioArquitetura.listarRegrasEfetivas.useQuery(
    { estabelecimentoId, convenioId },
    { enabled: open && aba === "regras" && estabelecimentoId > 0 && convenioId > 0 }
  );

  const salvarVinculoRegraMut = trpc.convenioArquitetura.salvarVinculoRegra.useMutation({
    onSuccess: () => {
      toast.success("Regra atualizada para este convênio.");
      utils.convenioArquitetura.listarRegrasEfetivas.invalidate({ estabelecimentoId, convenioId });
    },
    onError: err => toast.error(err.message),
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="w-[95vw] max-w-[1280px] sm:max-w-[1280px] max-h-[92vh] overflow-y-auto p-6">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2 text-xl">
              <Building2 className="h-5 w-5 text-primary" />
              Hub do Convênio — {convenioNome}
              {registroAns && (
                <Badge variant="outline" className="font-mono text-xs">
                  ANS {registroAns}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="text-sm">
              Parametrização isolada para{" "}
              <span className="font-medium text-foreground">
                {estabelecimentoNome || `Estabelecimento #${estabelecimentoId}`}
              </span>{" "}
              (modelo em 2 camadas: operadora única + vínculos locais de planos, contratos, preços e regras).
            </DialogDescription>
          </DialogHeader>

          <Tabs value={aba} onValueChange={setAba} className="w-full mt-2">
            <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto gap-1 p-1">
              <TabsTrigger value="estabelecimento" className="gap-1.5 py-2 text-xs sm:text-sm">
                <SlidersHorizontal className="h-4 w-4 shrink-0" />
                Estabelecimento
              </TabsTrigger>
              <TabsTrigger value="planos" className="gap-1.5 py-2 text-xs sm:text-sm">
                <Layers className="h-4 w-4 shrink-0" />
                Planos ({planosQuery.data?.length ?? 0})
              </TabsTrigger>
              <TabsTrigger value="contratos" className="gap-1.5 py-2 text-xs sm:text-sm">
                <FileText className="h-4 w-4 shrink-0" />
                Contratos & Dossiê
              </TabsTrigger>
              <TabsTrigger value="precos" className="gap-1.5 py-2 text-xs sm:text-sm">
                <Sparkles className="h-4 w-4 shrink-0" />
                Preços & Exceções
              </TabsTrigger>
              <TabsTrigger value="regras" className="gap-1.5 py-2 text-xs sm:text-sm">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Regras Aplicadas
              </TabsTrigger>
            </TabsList>

            {/* ================= ABA 1: ESTABELECIMENTO ================= */}
            <TabsContent value="estabelecimento" className="space-y-4 pt-3">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base">Configuração Operacional no Hospital</CardTitle>
                      <CardDescription>
                        Estes parâmetros valem apenas para este estabelecimento e não interferem nos demais clientes.
                      </CardDescription>
                    </div>
                    <Badge variant={configQuery.data?.origem === "estabelecimento" ? "default" : "secondary"}>
                      {configQuery.data?.origem === "estabelecimento"
                        ? "Configurado localmente"
                        : "Usando padrão da operadora"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <Label>Status neste Estabelecimento</Label>
                    <Select value={ativoLocal} onValueChange={v => setAtivoLocal(v as "sim" | "nao")}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sim">Habilitado (Ativo)</SelectItem>
                        <SelectItem value="nao">Desabilitado (Inativo)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Código Interno / ERP (ex: cd_convenio Tasy)</Label>
                    <Input
                      value={codigoInterno}
                      onChange={e => setCodigoInterno(e.target.value)}
                      placeholder="Ex: 14 ou TASY-014"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Política de Tabela Mat/Med</Label>
                    <Select
                      value={tipoTabelaMatMed}
                      onValueChange={v => setTipoTabelaMatMed(v as typeof tipoTabelaMatMed)}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="hibrida">Híbrida (Própria + Brasíndice/Simpro)</SelectItem>
                        <SelectItem value="tabela_propria">Somente Tabela Própria</SelectItem>
                        <SelectItem value="brasindice_simpro">Brasíndice + Simpro</SelectItem>
                        <SelectItem value="somente_brasindice">Somente Brasíndice</SelectItem>
                        <SelectItem value="somente_simpro">Somente Simpro</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Modo de Fechamento</Label>
                    <Select
                      value={modoFechamento}
                      onValueChange={v => setModoFechamento(v as typeof modoFechamento)}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mes_civil">Mês Civil</SelectItem>
                        <SelectItem value="regra_fixa">Regra Fixa (Dia do Mês)</SelectItem>
                        <SelectItem value="calendario_mensal">Calendário Mensal Variável</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Periodicidade</Label>
                    <Select
                      value={periodicidadeFechamento}
                      onValueChange={v => setPeriodicidadeFechamento(v as typeof periodicidadeFechamento)}
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensal">Mensal</SelectItem>
                        <SelectItem value="quinzenal">Quinzenal</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <Label>Dia Fech. 1</Label>
                      <Input
                        type="number"
                        min={1}
                        max={31}
                        value={diaFechamento1}
                        onChange={e => setDiaFechamento1(e.target.value)}
                        placeholder="Ex: 25"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Dia Fech. 2</Label>
                      <Input
                        type="number"
                        min={1}
                        max={31}
                        value={diaFechamento2}
                        onChange={e => setDiaFechamento2(e.target.value)}
                        placeholder="Opcional"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label>SLA Hospital (horas)</Label>
                    <Input type="number" value={slaMinimo} onChange={e => setSlaMinimo(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Prazo Venc. Guia (dias)</Label>
                    <Input type="number" value={prazoGuia} onChange={e => setPrazoGuia(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Prazo Recurso Glosa (dias)</Label>
                    <Input type="number" value={prazoGlosa} onChange={e => setPrazoGlosa(e.target.value)} />
                  </div>

                  <div className="space-y-1.5">
                    <Label>Categoria do Hospital (Ex: IPASGO)</Label>
                    <Input
                      value={categoriaHospitalPadrao}
                      onChange={e => setCategoriaHospitalPadrao(e.target.value)}
                      placeholder="Ex: A, B, C ou vazio (padrão)"
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1.5">
                    <Label>Observações Locais</Label>
                    <Input
                      value={observacoesLocal}
                      onChange={e => setObservacoesLocal(e.target.value)}
                      placeholder="Particularidades comerciais ou operacionais deste hospital..."
                    />
                  </div>

                  <div className="md:col-span-3 flex justify-end">
                    <Button
                      disabled={salvarConfigMut.isPending}
                      onClick={() =>
                        salvarConfigMut.mutate({
                          estabelecimentoId,
                          convenioId,
                          ativo: ativoLocal,
                          codigoInterno: codigoInterno.trim() || null,
                          modoFechamento,
                          periodicidadeFechamento,
                          diaFechamento1: diaFechamento1 ? Number(diaFechamento1) : null,
                          diaFechamento2: diaFechamento2 ? Number(diaFechamento2) : null,
                          slaMinimoHospitalHoras: Number(slaMinimo) || 60,
                          prazoVencimentoGuiaDias: Number(prazoGuia) || 25,
                          prazoRecursoGlosa: Number(prazoGlosa) || 30,
                          tipoTabelaMatMed,
                          categoriaHospitalPadrao: categoriaHospitalPadrao.trim() || null,
                          observacoes: observacoesLocal.trim() || null,
                        })
                      }
                    >
                      {salvarConfigMut.isPending ? "Salvando..." : "Salvar Configuração do Estabelecimento"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* ================= ABA 2: PLANOS / SUBPLANOS & CATEGORIAS ================= */}
            <TabsContent value="planos" className="space-y-4 pt-3">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Subplanos, Planos &amp; Categorias (Enfermaria / Apartamento)</CardTitle>
                  <CardDescription>
                    Separe modalidades do mesmo pagador (ex.: Unimed Goiânia vs. Unimed Intercâmbio) e a categoria/acomodação. O <strong>Fator de Honorários</strong> (ex.: 2.00x em Apartamento) é aplicado automaticamente apenas em Honorários Médicos/Procedimentos sem duplicar tabelas.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
                    <div className="space-y-1">
                      <Label>Subplano / Modalidade</Label>
                      <Input
                        value={novoPlanoSubplano}
                        onChange={e => setNovoPlanoSubplano(e.target.value)}
                        placeholder="Ex: Unimed Intercâmbio"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Categoria</Label>
                      <Input
                        value={novoPlanoCategoria}
                        onChange={e => setNovoPlanoCategoria(e.target.value)}
                        placeholder="Ex: Apartamento / Executivo"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Nome de Exibição</Label>
                      <Input
                        value={novoPlanoNome}
                        onChange={e => setNovoPlanoNome(e.target.value)}
                        placeholder="Ex: Intercâmbio - Apartamento"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Código</Label>
                      <Input
                        value={novoPlanoCodigo}
                        onChange={e => setNovoPlanoCodigo(e.target.value)}
                        placeholder="Ex: INT-APT"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Acomodação</Label>
                      <Select
                        value={novoPlanoAcomodacao}
                        onValueChange={v => {
                          const acom = v as typeof novoPlanoAcomodacao;
                          setNovoPlanoAcomodacao(acom);
                          if (acom === "apartamento") setNovoPlanoFatorHon("2.00");
                          else if (acom === "enfermaria") setNovoPlanoFatorHon("1.00");
                        }}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="enfermaria">Enfermaria (1x)</SelectItem>
                          <SelectItem value="apartamento">Apartamento (2x)</SelectItem>
                          <SelectItem value="uti">UTI</SelectItem>
                          <SelectItem value="ambulatorial">Ambulatorial</SelectItem>
                          <SelectItem value="outros">Outros</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Fator Honorários</Label>
                      <Input
                        type="number"
                        step="0.05"
                        min="0.1"
                        max="10"
                        value={novoPlanoFatorHon}
                        onChange={e => setNovoPlanoFatorHon(e.target.value)}
                      />
                    </div>
                    <div className="md:col-span-6 flex justify-end">
                      <Button
                        disabled={
                          !(novoPlanoNome.trim() || novoPlanoSubplano.trim() || novoPlanoCategoria.trim()) ||
                          salvarPlanoMut.isPending
                        }
                        onClick={() => {
                          const nomeFinal =
                            novoPlanoNome.trim() ||
                            [novoPlanoSubplano.trim(), novoPlanoCategoria.trim()].filter(Boolean).join(" - ");
                          salvarPlanoMut.mutate({
                            estabelecimentoId,
                            convenioId,
                            codigo: novoPlanoCodigo.trim() || null,
                            subplano: novoPlanoSubplano.trim() || null,
                            categoria: novoPlanoCategoria.trim() || null,
                            nome: nomeFinal,
                            acomodacaoPadrao: novoPlanoAcomodacao,
                            fatorHonorarios: Number(novoPlanoFatorHon) || 1,
                            ativo: "sim",
                          });
                        }}
                      >
                        <Plus className="h-4 w-4 mr-1" /> Adicionar Subplano / Categoria
                      </Button>
                    </div>
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Código</TableHead>
                        <TableHead>Subplano / Modalidade</TableHead>
                        <TableHead>Categoria / Plano</TableHead>
                        <TableHead>Acomodação</TableHead>
                        <TableHead>Fator Honorários</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ação</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(planosQuery.data ?? []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="text-center text-muted-foreground py-6">
                            Nenhum subplano/categoria cadastrado para este convênio neste hospital.
                          </TableCell>
                        </TableRow>
                      ) : (
                        (planosQuery.data ?? []).map(plano => (
                          <TableRow key={plano.id}>
                            <TableCell className="font-mono text-xs">{plano.codigo || "—"}</TableCell>
                            <TableCell className="text-xs font-medium">{plano.subplano || "Geral"}</TableCell>
                            <TableCell>
                              <div className="font-medium">{plano.nome}</div>
                              {plano.categoria && (
                                <div className="text-xs text-muted-foreground">{plano.categoria}</div>
                              )}
                            </TableCell>
                            <TableCell className="capitalize">{plano.acomodacaoPadrao}</TableCell>
                            <TableCell>
                              <Badge variant={Number(plano.fatorHonorarios) > 1 ? "default" : "outline"}>
                                {Number(plano.fatorHonorarios || 1).toFixed(2)}x
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <Badge variant={plano.ativo === "sim" ? "default" : "secondary"}>
                                {plano.ativo === "sim" ? "Ativo" : "Inativo"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  salvarPlanoMut.mutate({
                                    id: plano.id,
                                    estabelecimentoId,
                                    convenioId,
                                    codigo: plano.codigo,
                                    subplano: plano.subplano,
                                    categoria: plano.categoria,
                                    nome: plano.nome,
                                    acomodacaoPadrao: plano.acomodacaoPadrao,
                                    fatorHonorarios: Number(plano.fatorHonorarios || 1),
                                    ativo: plano.ativo === "sim" ? "nao" : "sim",
                                  })
                                }
                              >
                                {plano.ativo === "sim" ? "Desativar" : "Reativar"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* ================= ABA 3: CONTRATOS & DOSSIÊ ================= */}
            <TabsContent value="contratos" className="space-y-4 pt-3">
              <Card>
                <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-base">Contratos Vigentes e Histórico</CardTitle>
                    <CardDescription>
                      Cadastre, edite e gerencie os contratos, Dossiê (PDF/OCR) e Regras de Preço/Auditoria diretamente dentro deste convênio.
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        if (contratoFormAberto && contratoEditId === null) {
                          limparFormContrato();
                        } else {
                          limparFormContrato();
                          setContratoFormAberto(true);
                        }
                      }}
                    >
                      <Plus className="h-4 w-4 mr-1" />
                      {contratoFormAberto && contratoEditId === null ? "Fechar Formulário" : "Novo Contrato"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        onOpenChange(false);
                        setLocation("/contratos-convenios");
                      }}
                    >
                      Painel Geral de Vencimentos
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {contratoFormAberto && (
                    <div className="rounded-lg border bg-muted/30 p-4 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="font-semibold text-sm">
                          {contratoEditId ? `Editar Contrato #${contratoEditId}` : "Novo Contrato neste Convênio"}
                        </h4>
                        <Button variant="ghost" size="sm" onClick={limparFormContrato}>
                          Cancelar
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                        <div className="space-y-1">
                          <Label>Nº do Contrato</Label>
                          <Input
                            value={contratoNumero}
                            onChange={e => setContratoNumero(e.target.value)}
                            placeholder="Ex: CT-2026-001"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Vigência Início</Label>
                          <Input
                            type="date"
                            value={contratoInicio}
                            onChange={e => setContratoInicio(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Vigência Fim (opcional)</Label>
                          <Input
                            type="date"
                            value={contratoFim}
                            onChange={e => setContratoFim(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Status</Label>
                          <Select
                            value={contratoStatus}
                            onValueChange={v => setContratoStatus(v as typeof contratoStatus)}
                          >
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ativo">Ativo</SelectItem>
                              <SelectItem value="vencendo">Vencendo</SelectItem>
                              <SelectItem value="vencido">Vencido</SelectItem>
                              <SelectItem value="renovado">Renovado</SelectItem>
                              <SelectItem value="inativo">Inativo</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Aviso Vencimento (dias)</Label>
                          <Input
                            type="number"
                            value={contratoDiasAviso}
                            onChange={e => setContratoDiasAviso(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>E-mail Negociação</Label>
                          <Input
                            type="email"
                            value={contratoEmail}
                            onChange={e => setContratoEmail(e.target.value)}
                            placeholder="negociacao@operadora.com.br"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Reajuste Proposto (%)</Label>
                          <Input
                            type="number"
                            step="0.01"
                            value={contratoReajuste}
                            onChange={e => setContratoReajuste(e.target.value)}
                            placeholder="Ex: 8.5"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Observações</Label>
                          <Input
                            value={contratoObs}
                            onChange={e => setContratoObs(e.target.value)}
                            placeholder="Condições gerais, aditivos..."
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={limparFormContrato}>
                          Cancelar
                        </Button>
                        <Button
                          size="sm"
                          disabled={criarContratoMut.isPending || atualizarContratoMut.isPending}
                          onClick={() => {
                            if (contratoEditId) {
                              atualizarContratoMut.mutate({
                                id: contratoEditId,
                                numeroContrato: contratoNumero.trim() || undefined,
                                dataInicio: contratoInicio || undefined,
                                dataFim: contratoFim || undefined,
                                status: contratoStatus,
                                emailContato: contratoEmail.trim() || undefined,
                                reajusteProposto: contratoReajuste ? Number(contratoReajuste) : undefined,
                                observacoes: contratoObs.trim() || undefined,
                              });
                            } else {
                              criarContratoMut.mutate({
                                estabelecimentoId,
                                convenioId,
                                numeroContrato: contratoNumero.trim() || undefined,
                                dataInicio: contratoInicio || undefined,
                                dataFim: contratoFim || undefined,
                                diasAvisoVencimento: Number(contratoDiasAviso) || 45,
                                status: contratoStatus,
                                emailContato: contratoEmail.trim() || undefined,
                                reajusteProposto: contratoReajuste ? Number(contratoReajuste) : undefined,
                                observacoes: contratoObs.trim() || undefined,
                              });
                            }
                          }}
                        >
                          {contratoEditId ? "Salvar Alterações" : "Cadastrar Contrato"}
                        </Button>
                      </div>
                    </div>
                  )}

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Nº Contrato</TableHead>
                        <TableHead>Vigência</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Ações</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {contratosDoConvenio.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={4} className="text-center text-muted-foreground py-6">
                            Nenhum contrato cadastrado para este convênio neste hospital. Clique em &quot;Novo Contrato&quot; acima para cadastrar.
                          </TableCell>
                        </TableRow>
                      ) : (
                        contratosDoConvenio.map((c: any) => (
                          <TableRow key={c.id}>
                            <TableCell className="font-medium">{c.numeroContrato || `Contrato #${c.id}`}</TableCell>
                            <TableCell className="text-xs">
                              {c.dataInicio ? String(c.dataInicio).slice(0, 10) : "—"} até{" "}
                              {c.dataFim ? String(c.dataFim).slice(0, 10) : "Indeterminado"}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="capitalize">
                                {c.status || "ativo"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right space-x-2">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => abrirEdicaoContrato(c)}
                              >
                                Editar
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDossieContratoId(c.id)}
                              >
                                <BookOpen className="h-3.5 w-3.5 mr-1" /> Dossiê / PDFs
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => setRegra220ContratoId(c.id)}
                              >
                                Regras Mat/Med & Urgência
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>

            {/* ================= ABA 4: PREÇOS & EXCEÇÕES ================= */}
            <TabsContent value="precos" className="space-y-4 pt-3">
              {/* Resumo das Tabelas Próprias já cadastradas em /tabelas-preco + atalho Brasíndice/Simpro */}
              <Card className="border-emerald-200 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/15">
                <CardHeader className="pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">Tabelas Próprias já cadastradas neste Convênio</CardTitle>
                    <CardDescription>
                      Itens ativos em <strong>Tabelas por Convênio</strong> entram automaticamente na cascata de preço (com suporte a Fator 2x em Apartamento e Exceções). Regras detalhadas de <strong>Brasíndice (PMC / Restrito PF + %)</strong> e <strong>Simpro (Deflator)</strong> ficam em <em>Contratos &amp; Dossiê → Regras Mat/Med &amp; Urgência</em>.
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button variant="outline" size="sm" onClick={() => setAba("contratos")}>
                      Configurar Brasíndice / Simpro
                    </Button>
                    <Button variant="outline" size="sm" asChild>
                      <a href="/tabelas-preco">Abrir Tabelas de Preço</a>
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                    <div className="rounded-md border bg-background p-2.5">
                      <div className="text-xs text-muted-foreground">Procedimentos</div>
                      <div className="text-lg font-bold">{resumoLegadoQuery.data?.procedimentos ?? 0}</div>
                    </div>
                    <div className="rounded-md border bg-background p-2.5">
                      <div className="text-xs text-muted-foreground">Diárias</div>
                      <div className="text-lg font-bold">{resumoLegadoQuery.data?.diarias ?? 0}</div>
                    </div>
                    <div className="rounded-md border bg-background p-2.5">
                      <div className="text-xs text-muted-foreground">Taxas</div>
                      <div className="text-lg font-bold">{resumoLegadoQuery.data?.taxas ?? 0}</div>
                    </div>
                    <div className="rounded-md border bg-background p-2.5">
                      <div className="text-xs text-muted-foreground">Mat / Med (Própria)</div>
                      <div className="text-lg font-bold">{resumoLegadoQuery.data?.mat_med ?? 0}</div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Vínculo de Edições Reutilizáveis */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">1. Vínculos de Edições de Tabela (Catálogo Reutilizável)</CardTitle>
                  <CardDescription>
                    Vincule edições cadastradas no módulo Tabelas de Preço com fatores/ajustes específicos deste convênio.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
                    <div className="md:col-span-2 space-y-1">
                      <Label>Edição de Tabela</Label>
                      <Select value={vincEdicaoId} onValueChange={setVincEdicaoId}>
                        <SelectTrigger><SelectValue placeholder="Selecione uma edição..." /></SelectTrigger>
                        <SelectContent>
                          {(edicoesQuery.data ?? []).map(ed => (
                            <SelectItem key={ed.id} value={String(ed.id)}>
                              {ed.nome} ({ed.tipo} • {ed.totalItens} itens)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Tipo</Label>
                      <Select value={vincTipoItem} onValueChange={v => setVincTipoItem(v as typeof vincTipoItem)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="procedimentos">Procedimentos</SelectItem>
                          <SelectItem value="diarias">Diárias</SelectItem>
                          <SelectItem value="taxas">Taxas</SelectItem>
                          <SelectItem value="mat_med">Mat/Med</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Plano</Label>
                      <Select value={vincPlanoId} onValueChange={setVincPlanoId}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">Todos os planos</SelectItem>
                          {(planosQuery.data ?? []).map(p => (
                            <SelectItem key={p.id} value={String(p.id)}>
                              {p.subplano ? `${p.subplano} — ` : ""}
                              {p.nome} ({Number(p.fatorHonorarios || 1).toFixed(2)}x)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>% Ajuste</Label>
                      <Input type="number" step="0.01" value={vincPct} onChange={e => setVincPct(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label>Vigência</Label>
                      <Input type="date" value={vincVigencia} onChange={e => setVincVigencia(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label>Fator UCO</Label>
                      <Input type="number" step="0.01" value={vincUco} onChange={e => setVincUco(e.target.value)} placeholder="Opcional" />
                    </div>
                    <div className="space-y-1">
                      <Label>Valor Filme m²</Label>
                      <Input type="number" step="0.01" value={vincFilme} onChange={e => setVincFilme(e.target.value)} placeholder="Opcional" />
                    </div>
                    <div className="md:col-span-4 flex justify-end">
                      <Button
                        disabled={!vincEdicaoId || salvarVinculoTabMut.isPending}
                        onClick={() =>
                          salvarVinculoTabMut.mutate({
                            estabelecimentoId,
                            convenioId,
                            planoId: vincPlanoId === "todos" ? null : Number(vincPlanoId),
                            edicaoTabelaId: Number(vincEdicaoId),
                            tipoItem: vincTipoItem,
                            fatorUco: vincUco ? Number(vincUco) : null,
                            valorFilme: vincFilme ? Number(vincFilme) : null,
                            percentualAjuste: Number(vincPct) || 0,
                            vigenciaInicio: vincVigencia,
                            prioridade: 10,
                            ativo: "sim",
                          })
                        }
                      >
                        <Plus className="h-4 w-4 mr-1" /> Vincular Edição
                      </Button>
                    </div>
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Edição</TableHead>
                        <TableHead>Tipo</TableHead>
                        <TableHead>Ajuste</TableHead>
                        <TableHead>Vigência</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(vinculosTabQuery.data ?? []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground py-4">
                            Nenhuma edição vinculada ainda.
                          </TableCell>
                        </TableRow>
                      ) : (
                        (vinculosTabQuery.data ?? []).map(v => (
                          <TableRow key={v.id}>
                            <TableCell className="font-medium">{v.edicaoNome}</TableCell>
                            <TableCell className="capitalize">{v.tipoItem}</TableCell>
                            <TableCell>{Number(v.percentualAjuste) >= 0 ? `+${v.percentualAjuste}%` : `${v.percentualAjuste}%`}</TableCell>
                            <TableCell className="text-xs">{v.vigenciaInicio}</TableCell>
                            <TableCell>
                              <Badge variant={v.ativo === "sim" ? "default" : "secondary"}>{v.ativo}</Badge>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              {/* Exceções Pontuais / Em Bloco */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">2. Exceções de Preço (Item Fixo ou Ajuste em Bloco)</CardTitle>
                  <CardDescription>
                    Sobrepõe a tabela geral para um código específico, especialidade/grupo ou tipo de atendimento.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
                    <div className="space-y-1">
                      <Label>Escopo</Label>
                      <Select value={excEscopo} onValueChange={v => setExcEscopo(v as typeof excEscopo)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="item">Item específico</SelectItem>
                          <SelectItem value="grupo_especialidade">Grupo / Especialidade</SelectItem>
                          <SelectItem value="tipo_atendimento">Tipo Atendimento</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Tipo</Label>
                      <Select value={excTipoItem} onValueChange={v => setExcTipoItem(v as typeof excTipoItem)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="procedimentos">Procedimentos</SelectItem>
                          <SelectItem value="diarias">Diárias</SelectItem>
                          <SelectItem value="taxas">Taxas</SelectItem>
                          <SelectItem value="mat_med">Mat/Med</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>{excEscopo === "item" ? "Código Item" : "Grupo / Especialidade"}</Label>
                      {excEscopo === "item" ? (
                        <Input value={excCodigo} onChange={e => setExcCodigo(e.target.value)} placeholder="Ex: 30101018" />
                      ) : (
                        <Input value={excGrupo} onChange={e => setExcGrupo(e.target.value)} placeholder="Ex: Cardiologia" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label>Modo</Label>
                      <Select value={excModo} onValueChange={v => setExcModo(v as typeof excModo)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="valor_fixo">Valor Fixo (R$)</SelectItem>
                          <SelectItem value="percentual_ajuste">% Ajuste</SelectItem>
                          <SelectItem value="nao_coberto">Não Coberto</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>{excModo === "valor_fixo" ? "Valor (R$)" : excModo === "percentual_ajuste" ? "Percentual (%)" : "Valor"}</Label>
                      {excModo === "valor_fixo" ? (
                        <Input type="number" step="0.01" value={excValor} onChange={e => setExcValor(e.target.value)} placeholder="250.00" />
                      ) : excModo === "percentual_ajuste" ? (
                        <Input type="number" step="0.01" value={excPct} onChange={e => setExcPct(e.target.value)} placeholder="15" />
                      ) : (
                        <Input disabled value="Não coberto" />
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label>Vigência</Label>
                      <Input type="date" value={excVigencia} onChange={e => setExcVigencia(e.target.value)} />
                    </div>
                    <div className="md:col-span-4 space-y-1">
                      <Label>Motivo / Aditivo</Label>
                      <Input value={excMotivo} onChange={e => setExcMotivo(e.target.value)} placeholder="Ex: Aditivo 2026 cláusula 4.2" />
                    </div>
                    <div className="md:col-span-2 flex justify-end">
                      <Button
                        disabled={salvarExcecaoMut.isPending}
                        onClick={() =>
                          salvarExcecaoMut.mutate({
                            estabelecimentoId,
                            convenioId,
                            escopo: excEscopo,
                            tipoItem: excTipoItem,
                            codigoItem: excEscopo === "item" ? excCodigo.trim() : null,
                            grupoEspecialidade: excEscopo === "grupo_especialidade" ? excGrupo.trim() : null,
                            tipoAtendimento: excEscopo === "tipo_atendimento" ? "internacao" : null,
                            modoCalculo: excModo,
                            valorFixo: excModo === "valor_fixo" ? Number(excValor) : null,
                            percentualAjuste: excModo === "percentual_ajuste" ? Number(excPct) : null,
                            vigenciaInicio: excVigencia,
                            motivo: excMotivo.trim() || null,
                            ativo: "sim",
                          })
                        }
                      >
                        <Plus className="h-4 w-4 mr-1" /> Salvar Exceção
                      </Button>
                    </div>
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Escopo</TableHead>
                        <TableHead>Alvo</TableHead>
                        <TableHead>Regra</TableHead>
                        <TableHead>Vigência</TableHead>
                        <TableHead>Motivo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(excecoesQuery.data ?? []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground py-4">
                            Nenhuma exceção cadastrada.
                          </TableCell>
                        </TableRow>
                      ) : (
                        (excecoesQuery.data ?? []).map(ex => (
                          <TableRow key={ex.id}>
                            <TableCell className="text-xs capitalize">{ex.escopo.replace("_", " ")}</TableCell>
                            <TableCell className="font-mono text-xs">
                              {ex.codigoItem || ex.grupoEspecialidade || ex.tipoAtendimento}
                            </TableCell>
                            <TableCell>
                              {ex.modoCalculo === "valor_fixo"
                                ? `R$ ${Number(ex.valorFixo).toFixed(2)}`
                                : ex.modoCalculo === "percentual_ajuste"
                                  ? `${ex.percentualAjuste}%`
                                  : "Não coberto"}
                            </TableCell>
                            <TableCell className="text-xs">{ex.vigenciaInicio}</TableCell>
                            <TableCell className="text-xs text-muted-foreground">{ex.motivo || "—"}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              {/* Simulador de Cascata */}
              <Card className="border-primary/30">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Search className="h-4 w-4 text-primary" />
                    3. Simulador de Preço em Cascata (Diagnóstico)
                  </CardTitle>
                  <CardDescription>
                    Teste um código e veja exatamente qual camada (Exceção → Tabela Fixa → Edição Vinculada) venceu.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
                    <div className="space-y-1">
                      <Label>Código TUSS / Procedimento</Label>
                      <Input
                        value={simCodigo}
                        onChange={e => {
                          setSimCodigo(e.target.value);
                          setSimAtivo(false);
                        }}
                        placeholder="Ex: 30101018"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Plano (opcional)</Label>
                      <Select value={simPlanoId} onValueChange={v => { setSimPlanoId(v); setSimAtivo(false); }}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">Geral do Convênio</SelectItem>
                          {(planosQuery.data ?? []).map(p => (
                            <SelectItem key={p.id} value={String(p.id)}>
                              {p.subplano ? `${p.subplano} — ` : ""}
                              {p.nome} ({Number(p.fatorHonorarios || 1).toFixed(2)}x)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Data de Referência</Label>
                      <Input type="date" value={simData} onChange={e => { setSimData(e.target.value); setSimAtivo(false); }} />
                    </div>
                    <Button disabled={!simCodigo.trim()} onClick={() => setSimAtivo(true)}>
                      Simular Cascata
                    </Button>
                  </div>

                  {simAtivo && simulacaoQuery.data && (
                    <div className="rounded-md border p-3 bg-muted/40 space-y-1 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">
                          {simulacaoQuery.data.encontrado
                            ? simulacaoQuery.data.coberto
                              ? `Preço Final: R$ ${Number(simulacaoQuery.data.valorFinal).toFixed(2)}`
                              : "Item NÃO COBERTO"
                            : "Preço não encontrado"}
                        </span>
                        <Badge variant="outline">{simulacaoQuery.data.camadaVencedora}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">{simulacaoQuery.data.fonteDescricao}</p>
                      <p className="text-xs">{simulacaoQuery.data.detalheCalculo}</p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Auditoria ao Vivo de Conta Existente (XML / Sistema) */}
              <Card className="border-indigo-300 dark:border-indigo-900">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <FileText className="h-4 w-4 text-indigo-600" />
                    4. Testar Regras em uma Conta Existente (XML / Sistema)
                  </CardTitle>
                  <CardDescription>
                    Informe o número de uma conta já importada (ex.: <strong>137312163</strong>) para auditar item por item contra Cascata Tasy (Exceção → Tabela Própria → Edição Vinculada × Fator Apartamento) + <strong>Brasíndice (PMC / Restrito PF + %)</strong> + <strong>Simpro</strong>.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
                    <div className="md:col-span-2 space-y-1">
                      <Label>Número da Conta</Label>
                      <Input
                        value={contaNumero}
                        onChange={e => {
                          setContaNumero(e.target.value);
                          setContaAtivo(false);
                        }}
                        placeholder="Ex: 137312163"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Plano / Acomodação</Label>
                      <Select value={simPlanoId} onValueChange={v => { setSimPlanoId(v); setContaAtivo(false); }}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="todos">Geral (1.00x)</SelectItem>
                          {(planosQuery.data ?? []).map(p => (
                            <SelectItem key={p.id} value={String(p.id)}>
                              {p.subplano ? `${p.subplano} — ` : ""}
                              {p.nome} ({Number(p.fatorHonorarios || 1).toFixed(2)}x)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      disabled={!contaNumero.trim() || simularContaQuery.isFetching}
                      onClick={() => setContaAtivo(true)}
                    >
                      {simularContaQuery.isFetching ? "Auditando..." : "Auditar Conta Agora"}
                    </Button>
                  </div>

                  {contaAtivo && simularContaQuery.data && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                        <div className="rounded border p-2 bg-background">
                          <div className="text-muted-foreground">Itens na Conta</div>
                          <div className="text-base font-bold">{simularContaQuery.data.resumo.totalItens}</div>
                        </div>
                        <div className="rounded border p-2 bg-emerald-50/60 dark:bg-emerald-950/20">
                          <div className="text-emerald-800 dark:text-emerald-300">Conformes</div>
                          <div className="text-base font-bold text-emerald-700">{simularContaQuery.data.resumo.itensConformes}</div>
                        </div>
                        <div className="rounded border p-2 bg-amber-50/60 dark:bg-amber-950/20">
                          <div className="text-amber-800 dark:text-amber-300">Divergentes</div>
                          <div className="text-base font-bold text-amber-700">{simularContaQuery.data.resumo.itensDivergentes}</div>
                        </div>
                        <div className="rounded border p-2 bg-background">
                          <div className="text-muted-foreground">Sem Tabela</div>
                          <div className="text-base font-bold">{simularContaQuery.data.resumo.itensSemTabela}</div>
                        </div>
                        <div className="rounded border p-2 bg-background">
                          <div className="text-muted-foreground">Diferença Auditada</div>
                          <div className="text-base font-bold">
                            R$ {simularContaQuery.data.resumo.diferencaTotalAuditada.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      {simularContaQuery.data.itens.length === 0 ? (
                        <div className="text-center text-sm text-muted-foreground py-4">
                          Nenhum item encontrado para a conta <strong>{simularContaQuery.data.numeroConta}</strong> neste estabelecimento.
                        </div>
                      ) : (
                        <div className="max-h-[380px] overflow-y-auto rounded border">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Código</TableHead>
                                <TableHead>Item</TableHead>
                                <TableHead className="text-right">Qtd</TableHead>
                                <TableHead className="text-right">Cobrado</TableHead>
                                <TableHead className="text-right">Esperado</TableHead>
                                <TableHead className="text-right">Dif.</TableHead>
                                <TableHead>Regra / Status</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {simularContaQuery.data.itens.map(it => (
                                <TableRow key={it.id}>
                                  <TableCell className="font-mono text-xs">{it.codigo}</TableCell>
                                  <TableCell className="text-xs max-w-[260px]">
                                    <div className="font-medium truncate" title={it.descricao}>{it.descricao}</div>
                                    <div className="text-[11px] text-muted-foreground truncate" title={it.detalheCalculo}>
                                      {it.detalheCalculo}
                                    </div>
                                  </TableCell>
                                  <TableCell className="text-right text-xs">{it.quantidade}</TableCell>
                                  <TableCell className="text-right font-mono text-xs">
                                    R$ {it.valorTotalCobrado.toFixed(2)}
                                  </TableCell>
                                  <TableCell className="text-right font-mono text-xs">
                                    {it.valorTotalEsperado !== null ? `R$ ${it.valorTotalEsperado.toFixed(2)}` : "—"}
                                  </TableCell>
                                  <TableCell className="text-right font-mono text-xs">
                                    {it.diferencaTotal !== null ? `R$ ${it.diferencaTotal.toFixed(2)}` : "—"}
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      variant={
                                        it.status === "conforme"
                                          ? "default"
                                          : it.status === "divergente"
                                            ? "destructive"
                                            : "secondary"
                                      }
                                      className="text-[10px]"
                                    >
                                      {it.camadaVencedora}
                                    </Badge>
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
            </TabsContent>

            {/* ================= ABA 5: REGRAS APLICADAS ================= */}
            <TabsContent value="regras" className="space-y-4 pt-3">
              <Card>
                <CardHeader className="pb-3 flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base">Regras de Negócio Aplicadas</CardTitle>
                    <CardDescription>
                      Visão unificada das regras exclusivas deste convênio e regras herdadas/vinculadas da Biblioteca.
                    </CardDescription>
                  </div>
                  <Button variant="outline" size="sm" asChild>
                    <a href="/regras-negocio">Abrir Biblioteca de Regras</a>
                  </Button>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Regra</TableHead>
                        <TableHead>Origem</TableHead>
                        <TableHead>Ação Efetiva</TableHead>
                        <TableHead>Status no Convênio</TableHead>
                        <TableHead className="text-right">Controle Local</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(regrasQuery.data ?? []).length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground py-6">
                            Nenhuma regra ativa encontrada para este convênio/estabelecimento.
                          </TableCell>
                        </TableRow>
                      ) : (
                        (regrasQuery.data ?? []).map(r => (
                          <TableRow key={r.regraId}>
                            <TableCell>
                              <div className="font-medium">{r.nome}</div>
                              <div className="text-xs text-muted-foreground font-mono">
                                Proc: {r.codigoProcedimentoPrincipal} • {r.tipoVerificacao}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs">
                                {r.origem === "exclusiva_convenio"
                                  ? "Exclusiva"
                                  : r.origem === "biblioteca_vinculada"
                                    ? "Biblioteca (Override)"
                                    : "Biblioteca Global"}
                              </Badge>
                            </TableCell>
                            <TableCell className="capitalize text-xs">{r.acaoEfetiva}</TableCell>
                            <TableCell>
                              {r.ativoNoConvenio === "sim" ? (
                                <Badge className="gap-1 bg-green-600"><CheckCircle2 className="h-3 w-3" /> Ativa</Badge>
                              ) : (
                                <Badge variant="secondary" className="gap-1"><XCircle className="h-3 w-3" /> Desativada</Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={salvarVinculoRegraMut.isPending}
                                onClick={() =>
                                  salvarVinculoRegraMut.mutate({
                                    estabelecimentoId,
                                    convenioId,
                                    regraNegocioId: r.regraId,
                                    ativoNoConvenio: r.ativoNoConvenio === "sim" ? "nao" : "sim",
                                  })
                                }
                              >
                                {r.ativoNoConvenio === "sim" ? "Desligar aqui" : "Reativar aqui"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>

      {dossieContratoId !== null && (
        <ContratoDossieModal
          escopo={`hub:${estabelecimentoId}:${convenioId}`}
          open={dossieContratoId !== null}
          onOpenChange={aberto => !aberto && setDossieContratoId(null)}
          contratoId={dossieContratoId}
        />
      )}

      {regra220ContratoId !== null && (
        <RegrasPrecoContrato220
          open={regra220ContratoId !== null}
          onClose={() => setRegra220ContratoId(null)}
          contratoId={regra220ContratoId}
          estabelecimentoId={estabelecimentoId}
          convenioId={convenioId}
          convenioNome={convenioNome}
        />
      )}
    </>
  );
}

// Tela de Convênios - CRUD completo com associação de prestadores e Ciclo de Fechamento por Convênio
import { useState, useMemo, useEffect, useRef } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { SAFATLE_ESTABELECIMENTO_ID } from "@shared/const";
import {
  descreverRegraFechamentoConvenio,
  validarItensCalendarioFechamento,
  ultimoDiaDoMesCivil,
  type ModoFechamentoConvenio,
  type PeriodicidadeFechamentoConvenio,
} from "@/lib/fabricaCicloFechamento";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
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
  Plus,
  Search,
  Pencil,
  ToggleLeft,
  ToggleRight,
  FileText,
  Building2,
  ChevronDown,
  ChevronRight,
  Link2,
  CalendarDays,
  Clock,
  Database,
  Sparkles,
  Trash2,
  Layers,
} from "lucide-react";
import { ConvenioHubModal } from "@/components/convenio-hub/ConvenioHubModal";

type TipoTabelaMatMedConvenio =
  | "tabela_propria"
  | "brasindice_simpro"
  | "hibrida"
  | "somente_brasindice"
  | "somente_simpro";

const LABELS_TIPO_TABELA_MAT_MED: Record<TipoTabelaMatMedConvenio, string> = {
  hibrida: "Híbrida (Própria + Brasíndice/Simpro)",
  tabela_propria: "Tabela Própria do Convênio",
  brasindice_simpro: "Brasíndice + Simpro (Base Global)",
  somente_brasindice: "Somente Brasíndice (Base Global)",
  somente_simpro: "Somente Simpro (Base Global)",
};

const MESES_NOMES = [
  "01 - Janeiro",
  "02 - Fevereiro",
  "03 - Março",
  "04 - Abril",
  "05 - Maio",
  "06 - Junho",
  "07 - Julho",
  "08 - Agosto",
  "09 - Setembro",
  "10 - Outubro",
  "11 - Novembro",
  "12 - Dezembro",
];

type LinhaCalendarioEdit = {
  id?: number;
  competencia: string;
  mesLabel: string;
  janela1Data: string;
  janela1Id?: number;
  janela2Data: string;
  janela2Id?: number;
  observacao: string;
};

export default function Convenios() {
  const { estabelecimentoAtual } = useEstabelecimento();
  // Desmontagem por identidade: callbacks e respostas do hospital anterior não editam o novo.
  return <ConveniosPorHospital key={estabelecimentoAtual?.id ?? "central"} />;
}

function ConveniosPorHospital() {
  const [busca, setBusca] = useState("");
  const [filtroContrato, setFiltroContrato] = useState<"todos" | "vencido" | "vencendo" | "sem_contrato">("todos");
  const [hubConvenio, setHubConvenio] = useState<any>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editando, setEditando] = useState<any>(null);
  const [nome, setNome] = useState("");
  const [codigo, setCodigo] = useState("");
  const [registroAns, setRegistroAns] = useState("");
  const [prazoRecurso, setPrazoRecurso] = useState(30);
  const [modoFechamento, setModoFechamento] =
    useState<ModoFechamentoConvenio>("mes_civil");
  const [periodicidadeFechamento, setPeriodicidadeFechamento] =
    useState<PeriodicidadeFechamentoConvenio>("mensal");
  const [diaFechamento1, setDiaFechamento1] = useState<string>("20");
  const [diaFechamento2, setDiaFechamento2] = useState<string>("30");
  const [slaMinimoHospitalHoras, setSlaMinimoHospitalHoras] = useState<number>(60);
  const [prazoVencimentoGuiaDias, setPrazoVencimentoGuiaDias] = useState<number>(25);
  const [tipoTabelaMatMed, setTipoTabelaMatMed] =
    useState<TipoTabelaMatMedConvenio>("hibrida");
  const [categoriaHospitalPadrao, setCategoriaHospitalPadrao] =
    useState<string>("nenhuma");

  const [estabelecimentoIdForm, setEstabelecimentoIdForm] = useState<string>("");
  const [filtroHospital, setFiltroHospital] = useState<string>("todos");
  const [expandedConvenio, setExpandedConvenio] = useState<number | null>(null);

  // Dialog de prestador
  const [prestadorDialogOpen, setPrestadorDialogOpen] = useState(false);
  const [prestadorConvenioId, setPrestadorConvenioId] = useState<number | null>(null);
  const [prestadorEstabelecimentoId, setPrestadorEstabelecimentoId] = useState<number | null>(null);
  const [prestadorCodigo, setPrestadorCodigo] = useState("");
  const [prestadorNome, setPrestadorNome] = useState("");

  // Dialog de Calendário Mensal de Fechamento
  const [calendarioDialogOpen, setCalendarioDialogOpen] = useState(false);
  const [convenioAlvoCalendario, setConvenioAlvoCalendario] = useState<any | null>(null);
  const [anoCalendario, setAnoCalendario] = useState<number>(new Date().getFullYear());
  const [diaBasePreenchimento, setDiaBasePreenchimento] = useState<string>("20");
  const [linhasCalendario, setLinhasCalendario] = useState<LinhaCalendarioEdit[]>([]);
  const [exclusoesCalendario, setExclusoesCalendario] = useState<number[]>([]);
  const [calendarioInicializado, setCalendarioInicializado] = useState(false);
  const [calendarioOcupado, setCalendarioOcupado] = useState(false);
  const calendarioEditado = useRef(false);
  const sessaoCalendario = useRef(0);
  const montado = useRef(true);
  const sessaoCadastro = useRef(0);
  useEffect(() => { montado.current = true; return () => { montado.current = false; sessaoCalendario.current++; }; }, []);
  const encerrarCalendario = () => {
    sessaoCalendario.current++;
    setCalendarioDialogOpen(false);
    setConvenioAlvoCalendario(null);
    setLinhasCalendario([]);
    setExclusoesCalendario([]);
    setCalendarioInicializado(false);
    calendarioEditado.current = false;
  };

  const utils = trpc.useUtils();
  const { estabelecimentoAtual } = useEstabelecimento();
  const { data: estabelecimentos } = trpc.estabelecimentos.list.useQuery();
  const hospitaisReais = useMemo(
    () =>
      (estabelecimentos || []).filter(
        (e: any) => Number(e.id) !== SAFATLE_ESTABELECIMENTO_ID
      ),
    [estabelecimentos]
  );
  const hospitalContextoId =
    estabelecimentoAtual?.id &&
    estabelecimentoAtual.id !== 0 &&
    estabelecimentoAtual.id !== SAFATLE_ESTABELECIMENTO_ID
      ? estabelecimentoAtual.id
      : undefined;
  const isVisaoCentral = !hospitalContextoId;
  const { data: convenios, isLoading } = trpc.convenios.list.useQuery({
    estabelecimentoId: hospitalContextoId,
  });

  const contratosResumoQuery = trpc.contratosConvenios.listar.useQuery(
    { estabelecimentoId: hospitalContextoId },
    { retry: false }
  );

  const statusContratoPorConvenio = useMemo(() => {
    const mapa = new Map<
      number,
      { situacao: "vencido" | "vencendo" | "vigente"; label: string }
    >();
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    for (const c of contratosResumoQuery.data ?? []) {
      const convId = Number((c as any).convenioId);
      if (!convId || (c as any).status === "inativo") continue;

      const dataFimRaw = (c as any).dataFim ? String((c as any).dataFim).slice(0, 10) : null;
      const diasAviso = Number((c as any).diasAvisoVencimento ?? 45) || 45;
      let situacao: "vencido" | "vencendo" | "vigente" = "vigente";
      let label = dataFimRaw
        ? `Contrato até ${dataFimRaw.split("-").reverse().join("/")}`
        : "Contrato vigente";

      if ((c as any).status === "vencido") {
        situacao = "vencido";
        label = dataFimRaw
          ? `Contrato vencido (${dataFimRaw.split("-").reverse().join("/")})`
          : "Contrato vencido";
      } else if (dataFimRaw) {
        const dtFim = new Date(`${dataFimRaw}T00:00:00`);
        const diffDias = Math.ceil((dtFim.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDias < 0) {
          situacao = "vencido";
          label = `Contrato vencido há ${Math.abs(diffDias)}d`;
        } else if (diffDias <= diasAviso || (c as any).status === "vencendo") {
          situacao = "vencendo";
          label = `Contrato vence em ${diffDias}d`;
        }
      }

      const atual = mapa.get(convId);
      const peso = (s: "vencido" | "vencendo" | "vigente") => (s === "vencido" ? 3 : s === "vencendo" ? 2 : 1);
      if (!atual || peso(situacao) > peso(atual.situacao)) {
        mapa.set(convId, { situacao, label });
      }
    }
    return mapa;
  }, [contratosResumoQuery.data]);

  const resumoContratos = useMemo(() => {
    let vencidos = 0;
    let vencendo = 0;
    let semContrato = 0;
    for (const c of convenios || []) {
      const st = statusContratoPorConvenio.get(Number((c as any).id));
      if (!st) semContrato++;
      else if (st.situacao === "vencido") vencidos++;
      else if (st.situacao === "vencendo") vencendo++;
    }
    return { vencidos, vencendo, semContrato };
  }, [convenios, statusContratoPorConvenio]);

  const { data: calendarioCarregado, isLoading: calendarioCarregando, isFetching: calendarioBuscando, isError: calendarioErro } =
    trpc.convenios.listarCalendarioFechamento.useQuery(
      {
        convenioId: convenioAlvoCalendario?.id || 0,
        ano: anoCalendario,
      },
      {
        enabled: calendarioDialogOpen && Boolean(convenioAlvoCalendario?.id),
      }
    );

  useEffect(() => {
    if (!calendarioDialogOpen || !convenioAlvoCalendario || calendarioCarregando || calendarioErro
      || calendarioBuscando || calendarioCarregado === undefined || calendarioEditado.current) return;
    const itens = calendarioCarregado;
    const novasLinhas: LinhaCalendarioEdit[] = MESES_NOMES.map((mesLabel, idx) => {
      const mesNum = String(idx + 1).padStart(2, "0");
      const comp = `${anoCalendario}-${mesNum}`;
      const j1 = itens.find(
        (i: any) => i.competencia === comp && Number(i.janela || 1) === 1
      );
      const j2 = itens.find(
        (i: any) => i.competencia === comp && Number(i.janela || 1) === 2
      );
      return {
        competencia: comp,
        mesLabel,
        janela1Data: j1?.dataFechamento ? String(j1.dataFechamento).slice(0, 10) : "",
        janela1Id: j1?.id,
        janela2Data: j2?.dataFechamento ? String(j2.dataFechamento).slice(0, 10) : "",
        janela2Id: j2?.id,
        observacao: j1?.observacao || j2?.observacao || "",
      };
    });
    setLinhasCalendario(novasLinhas);
    setCalendarioInicializado(true);
  }, [calendarioDialogOpen, convenioAlvoCalendario, anoCalendario, calendarioCarregado, calendarioCarregando, calendarioBuscando, calendarioErro]);

  const invalidarCiclo = async () => {
    // Prefixos completos incluem hospital, convênio, competência, usuário e demais filtros.
    // Não refetch do observador atual: a mutação pode ter terminado em outra identidade.
    await Promise.all([
      utils.convenios.list.invalidate(),
      utils.convenios.listarCalendarioFechamento.invalidate(),
      utils.fabricaFaturamento.dadosAuxiliares.invalidate(),
      utils.fabricaFaturamento.listarContas.invalidate(),
      utils.fabricaFaturamento.resumoSetores.invalidate(),
      utils.fabricaFaturamento.relatoriosGerenciais.invalidate(),
      utils.fabricaFaturamento.resumoLotesSadtLimpeza.invalidate(),
    ]);
  };

  const createMutation = trpc.convenios.create.useMutation({ onSuccess: () => { void invalidarCiclo().catch(() => { if (montado.current) toast.error("Regra salva, mas falhou a atualização das consultas. Recarregue a tela."); }); } });
  const updateMutation = trpc.convenios.update.useMutation({ onSuccess: () => { void invalidarCiclo().catch(() => { if (montado.current) toast.error("Regra salva, mas falhou a atualização das consultas. Recarregue a tela."); }); } });

  const salvarCalendarioMutation = trpc.convenios.salvarCalendarioFechamento.useMutation({
    onSuccess: () => { void invalidarCiclo().catch(() => { if (montado.current) toast.error("Regra salva, mas falhou a atualização das consultas. Recarregue a tela."); }); },
  });
  const excluirItemCalendarioMutation = trpc.convenios.excluirItemCalendarioFechamento.useMutation({
    onSuccess: () => { void invalidarCiclo().catch(() => { if (montado.current) toast.error("Regra salva, mas falhou a atualização das consultas. Recarregue a tela."); }); },
  });

  const upsertPrestadorMutation = trpc.convenios.upsertPrestador.useMutation({
    onSuccess: () => {
      toast.success("Prestador vinculado com sucesso!");
      if (expandedConvenio) {
        utils.convenios.listarPrestadores.invalidate({
          convenioId: expandedConvenio,
        });
      }
      fecharPrestadorDialog();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const excluirPrestadorMutation = trpc.convenios.excluirPrestador.useMutation({
    onSuccess: () => {
      toast.success("Prestador removido!");
      if (expandedConvenio) {
        utils.convenios.listarPrestadores.invalidate({
          convenioId: expandedConvenio,
        });
      }
    },
    onError: (err: any) => toast.error(err.message),
  });

  const fecharDialog = () => {
    sessaoCadastro.current++;
    setDialogOpen(false);
    setEditando(null);
    setNome("");
    setCodigo("");
    setRegistroAns("");
    setPrazoRecurso(30);
    setModoFechamento("mes_civil");
    setPeriodicidadeFechamento("mensal");
    setDiaFechamento1("20");
    setDiaFechamento2("30");
    setSlaMinimoHospitalHoras(60);
    setPrazoVencimentoGuiaDias(25);
    setTipoTabelaMatMed("hibrida");
    setCategoriaHospitalPadrao("nenhuma");
    setEstabelecimentoIdForm("");
  };

  const fecharPrestadorDialog = () => {
    setPrestadorDialogOpen(false);
    setPrestadorConvenioId(null);
    setPrestadorEstabelecimentoId(null);
    setPrestadorCodigo("");
    setPrestadorNome("");
  };

  const abrirEditar = (conv: any) => {
    sessaoCadastro.current++;
    setEditando(conv);
    setNome(conv.nome);
    setCodigo(conv.codigo || "");
    setRegistroAns(conv.registroAns || "");
    setPrazoRecurso(conv.prazoRecursoGlosa || 30);
    setModoFechamento((conv.modoFechamento as ModoFechamentoConvenio) || "mes_civil");
    setPeriodicidadeFechamento(
      (conv.periodicidadeFechamento as PeriodicidadeFechamentoConvenio) || "mensal"
    );
    setDiaFechamento1(conv.diaFechamento1 ? String(conv.diaFechamento1) : "20");
    setDiaFechamento2(conv.diaFechamento2 ? String(conv.diaFechamento2) : "30");
    setSlaMinimoHospitalHoras(
      conv.slaMinimoHospitalHoras != null ? Number(conv.slaMinimoHospitalHoras) : 60
    );
    setPrazoVencimentoGuiaDias(
      conv.prazoVencimentoGuiaDias != null ? Number(conv.prazoVencimentoGuiaDias) : 25
    );
    setTipoTabelaMatMed(
      (conv.tipoTabelaMatMed as TipoTabelaMatMedConvenio) || "hibrida"
    );
    setCategoriaHospitalPadrao(conv.categoriaHospitalPadrao || "nenhuma");
    setEstabelecimentoIdForm(
      conv.estabelecimentoId &&
        Number(conv.estabelecimentoId) !== SAFATLE_ESTABELECIMENTO_ID
        ? String(conv.estabelecimentoId)
        : ""
    );
    setDialogOpen(true);
  };

  const abrirNovo = () => {
    sessaoCadastro.current++;
    setEditando(null);
    setNome("");
    setCodigo("");
    setRegistroAns("");
    setPrazoRecurso(30);
    setModoFechamento("mes_civil");
    setPeriodicidadeFechamento("mensal");
    setDiaFechamento1("20");
    setDiaFechamento2("30");
    setSlaMinimoHospitalHoras(60);
    setPrazoVencimentoGuiaDias(25);
    setTipoTabelaMatMed("hibrida");
    setCategoriaHospitalPadrao("nenhuma");
    setEstabelecimentoIdForm(
      hospitalContextoId
        ? String(hospitalContextoId)
        : filtroHospital !== "todos" && filtroHospital !== "legado"
          ? filtroHospital
          : ""
    );
    setDialogOpen(true);
  };

  const abrirCalendario = (conv: any) => {
    sessaoCalendario.current++;
    calendarioEditado.current = false;
    setCalendarioInicializado(false);
    setCalendarioOcupado(false);
    setLinhasCalendario([]);
    setExclusoesCalendario([]);
    setConvenioAlvoCalendario(conv);
    setDiaBasePreenchimento(conv.diaFechamento1 ? String(conv.diaFechamento1) : "20");
    setCalendarioDialogOpen(true);
  };

  const preencherMesesVaziosCalendario = () => {
    if (!calendarioInicializado || calendarioOcupado) return;
    calendarioEditado.current = true;
    const diaNum = Math.min(31, Math.max(1, parseInt(diaBasePreenchimento) || 20));
    const isQuinz = convenioAlvoCalendario?.periodicidadeFechamento === "quinzenal";
    const diaNum2 = convenioAlvoCalendario?.diaFechamento2
      ? Math.min(31, Math.max(1, Number(convenioAlvoCalendario.diaFechamento2)))
      : 28;
    setLinhasCalendario((prev) =>
      prev.map((linha, idx) => {
        const mes = idx + 1;
        const ult = ultimoDiaDoMesCivil(anoCalendario, mes);
        const d1 = String(Math.min(diaNum, ult)).padStart(2, "0");
        const d2 = String(Math.min(Math.max(diaNum + 1, diaNum2), ult)).padStart(2, "0");
        return {
          ...linha,
          janela1Data: linha.janela1Data || `${linha.competencia}-${d1}`,
          janela2Data: isQuinz
            ? linha.janela2Data || `${linha.competencia}-${d2}`
            : linha.janela2Data,
        };
      })
    );
  };

  const handleSalvarCalendario = async () => {
    if (!convenioAlvoCalendario || !calendarioInicializado || calendarioErro || calendarioOcupado) return;
    const sessao = sessaoCalendario.current;
    const alvoId = convenioAlvoCalendario.id;
    const isQuinz = convenioAlvoCalendario.periodicidadeFechamento === "quinzenal";
    const itensPayload: Array<{
      competencia: string;
      janela: number;
      dataFechamento: string;
      observacao?: string | null;
    }> = [];

    for (const l of linhasCalendario) {
      if (l.janela1Data) {
        itensPayload.push({
          competencia: l.competencia,
          janela: 1,
          dataFechamento: l.janela1Data,
          observacao: l.observacao.trim() || null,
        });
      }
      if (isQuinz && l.janela2Data) {
        itensPayload.push({
          competencia: l.competencia,
          janela: 2,
          dataFechamento: l.janela2Data,
          observacao: l.observacao.trim() || null,
        });
      }
    }

    if (itensPayload.length === 0 && exclusoesCalendario.length === 0) {
      toast.error("Preencha ao menos uma data de fechamento para salvar o calendário.");
      return;
    }

    try { validarItensCalendarioFechamento(itensPayload, isQuinz ? "quinzenal" : "mensal"); }
    catch (error) { toast.error((error as Error).message); return; }
    setCalendarioOcupado(true);
    let removidas = 0;
    try {
      // Limpar mês é edição local até Salvar. Falha parcial nunca é chamada de restauração.
      for (const id of exclusoesCalendario) {
        await excluirItemCalendarioMutation.mutateAsync({ id, convenioId: alvoId });
        removidas++;
        if (!montado.current || sessao !== sessaoCalendario.current) return;
        setExclusoesCalendario(prev => prev.filter(item => item !== id));
      }
      if (!montado.current || sessao !== sessaoCalendario.current) return;
      if (itensPayload.length) await salvarCalendarioMutation.mutateAsync({ convenioId: alvoId, itens: itensPayload });
      if (!montado.current || sessao !== sessaoCalendario.current) return;
      toast.success("Calendário mensal de fechamento salvo com sucesso!");
      encerrarCalendario();
    } catch (error) {
      if (montado.current && sessao === sessaoCalendario.current) {
        toast.error(`${removidas ? `${removidas} remoção(ões) já concluída(s). ` : ""}Falha ao salvar: ${(error as Error).message}. Fechar não restaura alterações já concluídas.`);
      }
    } finally {
      if (montado.current && sessao === sessaoCalendario.current) setCalendarioOcupado(false);
    }
  };

  const abrirVincularPrestador = (convenioId: number) => {
    setPrestadorConvenioId(convenioId);
    setPrestadorEstabelecimentoId(null);
    setPrestadorCodigo("");
    setPrestadorNome("");
    setPrestadorDialogOpen(true);
  };

  const salvar = () => {
    if (!nome.trim()) {
      toast.error("Nome do convênio é obrigatório");
      return;
    }
    const estabNum = Number(estabelecimentoIdForm);
    if (!editando && (
      !Number.isSafeInteger(estabNum) ||
      estabNum <= 0 ||
      estabNum === SAFATLE_ESTABELECIMENTO_ID
    )) {
      toast.error(
        "Selecione o hospital de origem do convênio (convênios são exclusivos por hospital)."
      );
      return;
    }

    const d1 =
      modoFechamento === "mes_civil"
        ? null
        : Math.min(31, Math.max(1, parseInt(diaFechamento1) || 20));
    const d2 =
      modoFechamento !== "mes_civil" && periodicidadeFechamento === "quinzenal"
        ? Math.min(31, Math.max(1, parseInt(diaFechamento2) || 30))
        : null;

    const payloadComum = {
      nome: nome.trim(),
      codigo: codigo.trim() || undefined,
      registroAns: registroAns.trim() || undefined,
      prazoRecursoGlosa: prazoRecurso,
      modoFechamento,
      periodicidadeFechamento,
      diaFechamento1: d1,
      diaFechamento2: d2,
      slaMinimoHospitalHoras: Math.max(0, slaMinimoHospitalHoras || 0),
      prazoVencimentoGuiaDias: Math.max(1, prazoVencimentoGuiaDias || 25),
      tipoTabelaMatMed,
      categoriaHospitalPadrao:
        categoriaHospitalPadrao === "nenhuma" ? null : categoriaHospitalPadrao,
      estabelecimentoId: editando ? editando.estabelecimentoId : estabNum,
    };

    const sessao = sessaoCadastro.current;
    const callbacks = {
      onSuccess: () => { if (montado.current && sessao === sessaoCadastro.current) { toast.success("Convênio salvo com sucesso!"); fecharDialog(); } },
      onError: (error: any) => { if (montado.current && sessao === sessaoCadastro.current) toast.error(error.message); },
    };
    if (editando) {
      updateMutation.mutate({
        id: editando.id,
        ...payloadComum,
      }, callbacks);
    } else {
      createMutation.mutate(payloadComum, callbacks);
    }
  };

  const salvarPrestador = () => {
    if (
      !prestadorConvenioId ||
      !prestadorEstabelecimentoId ||
      !prestadorCodigo.trim()
    ) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }
    upsertPrestadorMutation.mutate({
      convenioId: prestadorConvenioId,
      estabelecimentoId: prestadorEstabelecimentoId,
      codigoPrestador: prestadorCodigo.trim(),
      nomePrestador: prestadorNome.trim() || undefined,
    });
  };

  const toggleAtivo = (conv: any) => {
    updateMutation.mutate({
      id: conv.id,
      ativo: conv.ativo === "sim" ? "nao" : "sim",
    });
  };

  const toggleExpand = (id: number) => {
    setExpandedConvenio(expandedConvenio === id ? null : id);
  };

  const conveniosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (convenios || []).filter((c: any) => {
      if (isVisaoCentral && filtroHospital !== "todos") {
        if (filtroHospital === "legado") {
          if (c.estabelecimentoId != null) return false;
        } else if (Number(c.estabelecimentoId) !== Number(filtroHospital)) {
          return false;
        }
      }
      if (filtroContrato !== "todos") {
        const st = statusContratoPorConvenio.get(Number(c.id));
        if (filtroContrato === "sem_contrato" && st) return false;
        if (filtroContrato === "vencido" && st?.situacao !== "vencido") return false;
        if (filtroContrato === "vencendo" && st?.situacao !== "vencendo") return false;
      }
      if (!termo) return true;
      return (
        c.nome?.toLowerCase().includes(termo) ||
        c.codigo?.toLowerCase().includes(termo) ||
        c.registroAns?.toLowerCase().includes(termo)
      );
    });
  }, [convenios, busca, isVisaoCentral, filtroHospital]);

  const totalAtivos = convenios?.filter((c: any) => c.ativo === "sim").length || 0;
  const totalComCicloConfigurado =
    convenios?.filter((c: any) => c.modoFechamento && c.modoFechamento !== "mes_civil")
      .length || 0;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight">
              Convênios & Ciclos de Fechamento
            </h1>
            <p className="text-muted-foreground">
              Cadastre os convênios exclusivos de cada hospital, janelas de fechamento (fixas ou variáveis mês a mês) e códigos de prestador
            </p>
          </div>
          <Button onClick={abrirNovo}>
            <Plus className="h-4 w-4 mr-2" />
            Novo Convênio
          </Button>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Total de Convênios</p>
                  <p className="text-2xl font-bold">{convenios?.length || 0}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-green-500/10 flex items-center justify-center">
                  <ToggleRight className="h-5 w-5 text-green-500" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Ativos</p>
                  <p className="text-2xl font-bold text-green-600">{totalAtivos}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-indigo-500/10 flex items-center justify-center">
                  <CalendarDays className="h-5 w-5 text-indigo-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">
                    Com Corte Específico Configurado
                  </p>
                  <p className="text-2xl font-bold text-indigo-600">
                    {totalComCicloConfigurado}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Tabela de Convênios */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              Lista de Convênios
            </CardTitle>
            <CardDescription>
              Configure a regra fixa de corte ou clique em &quot;Calendário Mensal&quot; para convênios que mudam a data de fechamento todo mês
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isVisaoCentral && (
              <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/70 dark:bg-indigo-950/30 dark:border-indigo-900 px-3.5 py-2.5 text-xs text-indigo-900 dark:text-indigo-200">
                <strong>Modo Central SAFATLE / Multi-hospital:</strong> os convênios e suas datas de fechamento são exclusivos de cada unidade hospitalar e alimentam automaticamente a priorização e os relatórios da Esteira de Faturamento.
              </div>
            )}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 mb-6">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Buscar por nome, código ou Registro ANS..."
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  className="pl-10"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={filtroContrato === "todos" ? "default" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => setFiltroContrato("todos")}
                >
                  Todos
                </Button>
                <Button
                  size="sm"
                  variant={filtroContrato === "vencido" ? "destructive" : "outline"}
                  className={`h-8 text-xs ${filtroContrato !== "vencido" && resumoContratos.vencidos > 0 ? "border-red-300 text-red-700" : ""}`}
                  onClick={() => setFiltroContrato("vencido")}
                >
                  Vencidos ({resumoContratos.vencidos})
                </Button>
                <Button
                  size="sm"
                  variant={filtroContrato === "vencendo" ? "default" : "outline"}
                  className={`h-8 text-xs ${filtroContrato !== "vencendo" && resumoContratos.vencendo > 0 ? "border-amber-300 text-amber-700" : ""}`}
                  onClick={() => setFiltroContrato("vencendo")}
                >
                  Vencendo ({resumoContratos.vencendo})
                </Button>
                <Button
                  size="sm"
                  variant={filtroContrato === "sem_contrato" ? "secondary" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => setFiltroContrato("sem_contrato")}
                >
                  Sem contrato ({resumoContratos.semContrato})
                </Button>
              </div>
              {isVisaoCentral && (
                <div className="w-full sm:w-64">
                  <Select value={filtroHospital} onValueChange={setFiltroHospital}>
                    <SelectTrigger>
                      <SelectValue placeholder="Filtrar por hospital..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos os Hospitais</SelectItem>
                      {hospitaisReais.map((h: any) => (
                        <SelectItem key={h.id} value={String(h.id)}>
                          {h.nome}
                        </SelectItem>
                      ))}
                      <SelectItem value="legado">Legados sem vínculo</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {isLoading ? (
              <div className="text-center py-8 text-muted-foreground">
                Carregando convênios...
              </div>
            ) : conveniosFiltrados.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                {busca
                  ? "Nenhum convênio encontrado para a busca"
                  : "Nenhum convênio cadastrado"}
              </div>
            ) : (
              <div className="space-y-2">
                {conveniosFiltrados.map((conv: any) => (
                  <ConvenioRow
                    key={conv.id}
                    convenio={conv}
                    isExpanded={expandedConvenio === conv.id}
                    onToggleExpand={() => toggleExpand(conv.id)}
                    onEditar={() => abrirEditar(conv)}
                    onAbrirHub={() => setHubConvenio(conv)}
                    onAbrirCalendario={() => abrirCalendario(conv)}
                    onToggleAtivo={() => toggleAtivo(conv)}
                    onVincularPrestador={() => abrirVincularPrestador(conv.id)}
                    onExcluirPrestador={(prestadorId: number) =>
                      excluirPrestadorMutation.mutate({ id: prestadorId })
                    }
                    estabelecimentos={estabelecimentos || []}
                    estabelecimentoAtualId={estabelecimentoAtual?.id}
                    isVisaoCentral={isVisaoCentral}
                    statusContrato={statusContratoPorConvenio.get(Number(conv.id)) ?? null}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Hub Unificado do Convênio (Modelo Tasy: Estabelecimento, Planos, Contratos, Preços e Regras) */}
        {hubConvenio && (
          <ConvenioHubModal
            open={Boolean(hubConvenio)}
            onOpenChange={(open) => {
              if (!open) setHubConvenio(null);
            }}
            estabelecimentoId={
              estabelecimentoAtual?.id && estabelecimentoAtual.id !== SAFATLE_ESTABELECIMENTO_ID
                ? estabelecimentoAtual.id
                : Number(hubConvenio.estabelecimentoId || hospitaisReais[0]?.id || 1)
            }
            estabelecimentoNome={
              estabelecimentoAtual?.id && estabelecimentoAtual.id !== SAFATLE_ESTABELECIMENTO_ID
                ? estabelecimentoAtual.nome
                : hospitaisReais.find(
                    (h: any) => h.id === Number(hubConvenio.estabelecimentoId || hospitaisReais[0]?.id)
                  )?.nome
            }
            convenioId={hubConvenio.id}
            convenioNome={hubConvenio.nome}
            registroAns={hubConvenio.registroAns}
          />
        )}

        {/* Dialog de Criar/Editar Convênio */}
        <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) fecharDialog(); }}>
          <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {editando ? "Editar Convênio" : "Novo Convênio"}
              </DialogTitle>
              <DialogDescription>
                Configure os dados cadastrais e a regra de fechamento para a Esteira de Faturamento
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label>Hospital de Origem (Exclusivo) *</Label>
                <Select
                  value={estabelecimentoIdForm}
                  onValueChange={setEstabelecimentoIdForm}
                  disabled={Boolean(editando) || (!isVisaoCentral && Boolean(hospitalContextoId))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione o hospital dono deste convênio..." />
                  </SelectTrigger>
                  <SelectContent>
                    {hospitaisReais.map((h: any) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <Label htmlFor="nome">Nome *</Label>
                  <Input
                    id="nome"
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex: UNIMED GOIANIA"
                  />
                </div>
                <div>
                  <Label htmlFor="codigo">Código</Label>
                  <Input
                    id="codigo"
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    placeholder="Ex: 001"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="registroAns">Registro ANS</Label>
                  <Input
                    id="registroAns"
                    value={registroAns}
                    onChange={(e) => setRegistroAns(e.target.value)}
                    placeholder="Ex: 382876"
                    maxLength={6}
                  />
                </div>
                <div>
                  <Label htmlFor="prazo">Prazo p/ Recurso de Glosa (dias)</Label>
                  <Input
                    id="prazo"
                    type="number"
                    value={prazoRecurso}
                    onChange={(e) =>
                      setPrazoRecurso(parseInt(e.target.value) || 30)
                    }
                    min={1}
                    max={365}
                  />
                </div>
              </div>

              {/* Bloco de Tipo de Tabela de Preços e Categoria do Hospital */}
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/25 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-emerald-600" />
                  <span className="font-semibold text-sm text-emerald-950 dark:text-emerald-200">
                    Tabela de Preços &amp; Regra de Mat/Med
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Diárias, Taxas e Procedimentos são importados nas abas próprias do convênio. Escolha abaixo se o Mat/Med usa Tabela Própria ou a Base Global Safatle (Brasíndice por UF/ICMS + Simpro + % do contrato).
                </p>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Tipo de Tabela Mat/Med</Label>
                    <Select
                      value={tipoTabelaMatMed}
                      onValueChange={(v) =>
                        setTipoTabelaMatMed(v as TipoTabelaMatMedConvenio)
                      }
                    >
                      <SelectTrigger className="bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="hibrida">
                          Híbrida (Própria + Brasíndice/Simpro)
                        </SelectItem>
                        <SelectItem value="brasindice_simpro">
                          Brasíndice + Simpro (Base Global)
                        </SelectItem>
                        <SelectItem value="tabela_propria">
                          Somente Tabela Própria do Convênio
                        </SelectItem>
                        <SelectItem value="somente_brasindice">
                          Somente Brasíndice (Base Global)
                        </SelectItem>
                        <SelectItem value="somente_simpro">
                          Somente Simpro (Base Global)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      Categoria do Hospital (Ex: IPASGO)
                    </Label>
                    <Select
                      value={categoriaHospitalPadrao}
                      onValueChange={setCategoriaHospitalPadrao}
                    >
                      <SelectTrigger className="bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="nenhuma">
                          Padrão / Sem categoria específica
                        </SelectItem>
                        <SelectItem value="A">Categoria A</SelectItem>
                        <SelectItem value="B">Categoria B</SelectItem>
                        <SelectItem value="C">Categoria C</SelectItem>
                        <SelectItem value="D">Categoria D</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Bloco de Ciclo de Fechamento na Esteira */}
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/25 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-indigo-600" />
                  <span className="font-semibold text-sm text-indigo-950 dark:text-indigo-200">
                    Regra de Fechamento na Esteira de Faturamento
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Aplica-se a todos os tipos de atendimento deste convênio (Internação, PS, Hospital Dia e Ambulatório/SADT).
                </p>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Modo de Fechamento</Label>
                    <Select
                      value={modoFechamento}
                      onValueChange={(v) =>
                        setModoFechamento(v as ModoFechamentoConvenio)
                      }
                    >
                      <SelectTrigger className="bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mes_civil">
                          Mês Civil Fechado (01 ao último dia)
                        </SelectItem>
                        <SelectItem value="regra_fixa">
                          Dia(s) Fixo(s) todo Mês
                        </SelectItem>
                        <SelectItem value="calendario_mensal">
                          Calendário Variável Mês a Mês
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Periodicidade de Remessa</Label>
                    <Select
                      value={periodicidadeFechamento}
                      onValueChange={(v) =>
                        setPeriodicidadeFechamento(
                          v as PeriodicidadeFechamentoConvenio
                        )
                      }
                    >
                      <SelectTrigger className="bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mensal">Mensal (1 corte/mês)</SelectItem>
                        <SelectItem value="quinzenal">
                          Quinzenal (2 cortes/mês)
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {modoFechamento !== "mes_civil" && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">
                        {periodicidadeFechamento === "quinzenal"
                          ? "Dia de Corte — 1ª Quinzena"
                          : modoFechamento === "calendario_mensal"
                            ? "Dia Base Padrão (se mês não lançado)"
                            : "Dia Fixo de Fechamento no Mês"}
                      </Label>
                      <Input
                        type="number"
                        min={1}
                        max={31}
                        value={diaFechamento1}
                        onChange={(e) => setDiaFechamento1(e.target.value)}
                        className="bg-background"
                        placeholder="Ex: 20"
                      />
                    </div>
                    {periodicidadeFechamento === "quinzenal" && (
                      <div className="space-y-1">
                        <Label className="text-xs">
                          Dia de Corte — 2ª Quinzena
                        </Label>
                        <Input
                          type="number"
                          min={1}
                          max={31}
                          value={diaFechamento2}
                          onChange={(e) => setDiaFechamento2(e.target.value)}
                          className="bg-background"
                          placeholder="Ex: 30"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <Label className="text-xs flex items-center gap-1">
                      <Clock className="h-3 w-3 text-indigo-600" />
                      Antecedência Mín. do Hospital (horas)
                    </Label>
                    <Input
                      type="number"
                      min={0}
                      max={720}
                      value={slaMinimoHospitalHoras}
                      onChange={(e) =>
                        setSlaMinimoHospitalHoras(parseInt(e.target.value) || 0)
                      }
                      className="bg-background"
                    />
                    <span className="text-[11px] text-muted-foreground block">
                      Padrão 60h: separa atraso de entrega do hospital vs. atraso interno Safatle.
                    </span>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      Prazo Máx. da Guia pós-Alta (dias)
                    </Label>
                    <Input
                      type="number"
                      min={1}
                      max={365}
                      value={prazoVencimentoGuiaDias}
                      onChange={(e) =>
                        setPrazoVencimentoGuiaDias(parseInt(e.target.value) || 25)
                      }
                      className="bg-background"
                    />
                    <span className="text-[11px] text-muted-foreground block">
                      Padrão 25 dias da alta médica para alerta na esteira.
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={fecharDialog}>
                Cancelar
              </Button>
              <Button
                onClick={salvar}
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {createMutation.isPending || updateMutation.isPending
                  ? "Salvando..."
                  : "Salvar"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog de Calendário Mensal Variável (Mês a Mês) */}
        <Dialog open={calendarioDialogOpen} onOpenChange={(open) => { if (!open) encerrarCalendario(); }}>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CalendarDays className="h-5 w-5 text-indigo-600" />
                Calendário Mensal de Fechamento — {convenioAlvoCalendario?.nome}
              </DialogTitle>
              <DialogDescription>
                Defina as datas exatas de corte de cada mês (para convênios que mudam de data todo mês ou antecipações de feriado/dezembro). Datas preenchidas aqui têm prioridade automática sobre o dia fixo.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border bg-muted/40 p-3">
              <div className="flex items-center gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Ano do Calendário</Label>
                  <Select
                    value={String(anoCalendario)}
                    disabled={calendarioOcupado}
                    onValueChange={(v) => {
                      sessaoCalendario.current++;
                      calendarioEditado.current = false;
                      setCalendarioInicializado(false);
                      setLinhasCalendario([]);
                      setExclusoesCalendario([]);
                      setAnoCalendario(Number(v));
                    }}
                  >
                    <SelectTrigger className="w-32 h-8 bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[2025, 2026, 2027, 2028].map((a) => (
                        <SelectItem key={a} value={String(a)}>
                          {a}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Dia Base p/ Preencher</Label>
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    value={diaBasePreenchimento}
                    onChange={(e) => setDiaBasePreenchimento(e.target.value)}
                    className="w-24 h-8 bg-background"
                  />
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!calendarioInicializado || calendarioErro || calendarioOcupado}
                onClick={preencherMesesVaziosCalendario}
                className="gap-1.5 border-indigo-300 text-indigo-700"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Preencher Meses Vazios
              </Button>
            </div>

            {!calendarioInicializado && <p role="status">{calendarioErro ? "Falha ao carregar calendário. Feche e tente novamente; edição bloqueada." : "Carregando calendário..."}</p>}
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-40">Competência</TableHead>
                    <TableHead>
                      {convenioAlvoCalendario?.periodicidadeFechamento === "quinzenal"
                        ? "Data Corte (1ª Quinzena)"
                        : "Data de Fechamento"}
                    </TableHead>
                    {convenioAlvoCalendario?.periodicidadeFechamento ===
                      "quinzenal" && (
                      <TableHead>Data Corte (2ª Quinzena)</TableHead>
                    )}
                    <TableHead>Observação (Opcional)</TableHead>
                    <TableHead className="w-12"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {linhasCalendario.map((linha, idx) => (
                    <TableRow key={linha.competencia}>
                      <TableCell className="font-medium text-xs">
                        {linha.mesLabel}/{anoCalendario}
                      </TableCell>
                      <TableCell>
                        <Input
                          type="date"
                          disabled={calendarioOcupado}
                          aria-label={`Corte janela 1 ${linha.competencia}`}
                          value={linha.janela1Data}
                          onChange={(e) =>
                            (calendarioEditado.current = true, setLinhasCalendario((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, janela1Data: e.target.value }
                                  : item
                              )
                            ))
                          }
                          className="h-8 text-xs"
                        />
                      </TableCell>
                      {convenioAlvoCalendario?.periodicidadeFechamento ===
                        "quinzenal" && (
                        <TableCell>
                          <Input
                            type="date"
                            disabled={calendarioOcupado}
                            aria-label={`Corte janela 2 ${linha.competencia}`}
                            value={linha.janela2Data}
                            onChange={(e) =>
                              (calendarioEditado.current = true, setLinhasCalendario((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? { ...item, janela2Data: e.target.value }
                                    : item
                                )
                              ))
                            }
                            className="h-8 text-xs"
                          />
                        </TableCell>
                      )}
                      <TableCell>
                        <Input
                          disabled={calendarioOcupado}
                          value={linha.observacao}
                          onChange={(e) =>
                            (calendarioEditado.current = true, setLinhasCalendario((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, observacao: e.target.value }
                                  : item
                              )
                            ))
                          }
                          placeholder="Ex: Antecipado feriado / recesso"
                          className="h-8 text-xs"
                        />
                      </TableCell>
                      <TableCell>
                        {(linha.janela1Data || linha.janela2Data) && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-red-600"
                            title="Limpar mês"
                            disabled={calendarioOcupado}
                            onClick={() => {
                              calendarioEditado.current = true;
                              setExclusoesCalendario(prev => [...new Set([...prev, ...[linha.janela1Id, linha.janela2Id].filter((id): id is number => !!id)])]);
                              setLinhasCalendario(prev => prev.map((item, i) => i === idx
                                ? { ...item, janela1Data: "", janela2Data: "", observacao: "" } : item));
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={encerrarCalendario}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSalvarCalendario}
                disabled={!calendarioInicializado || calendarioErro || calendarioOcupado}
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                {calendarioOcupado
                  ? "Salvando calendário..."
                  : `Salvar Calendário ${anoCalendario}`}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog de Vincular Prestador */}
        <Dialog open={prestadorDialogOpen} onOpenChange={setPrestadorDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Vincular Prestador</DialogTitle>
              <DialogDescription>
                Associe um código de prestador a um estabelecimento para este
                convênio
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label>Estabelecimento *</Label>
                <select
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  value={prestadorEstabelecimentoId || ""}
                  onChange={(e) =>
                    setPrestadorEstabelecimentoId(
                      e.target.value ? Number(e.target.value) : null
                    )
                  }
                >
                  <option value="">Selecione um estabelecimento</option>
                  {estabelecimentos?.map((est: any) => (
                    <option key={est.id} value={est.id}>
                      {est.nome}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="prestadorCodigo">Código do Prestador *</Label>
                <Input
                  id="prestadorCodigo"
                  value={prestadorCodigo}
                  onChange={(e) => setPrestadorCodigo(e.target.value)}
                  placeholder="Ex: 123456"
                />
              </div>
              <div>
                <Label htmlFor="prestadorNome">Nome do Prestador</Label>
                <Input
                  id="prestadorNome"
                  value={prestadorNome}
                  onChange={(e) => setPrestadorNome(e.target.value)}
                  placeholder="Ex: Hospital São Lucas"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={fecharPrestadorDialog}>
                Cancelar
              </Button>
              <Button
                onClick={salvarPrestador}
                disabled={upsertPrestadorMutation.isPending}
              >
                {upsertPrestadorMutation.isPending ? "Salvando..." : "Vincular"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}

// Componente de linha expandível para cada convênio
function ConvenioRow({
  convenio,
  isExpanded,
  onToggleExpand,
  onEditar,
  onAbrirHub,
  onAbrirCalendario,
  onToggleAtivo,
  onVincularPrestador,
  onExcluirPrestador,
  estabelecimentos,
  estabelecimentoAtualId,
  isVisaoCentral,
  statusContrato,
}: {
  convenio: any;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onEditar: () => void;
  onAbrirHub: () => void;
  onAbrirCalendario: () => void;
  onToggleAtivo: () => void;
  onVincularPrestador: () => void;
  onExcluirPrestador: (id: number) => void;
  estabelecimentos: any[];
  estabelecimentoAtualId?: number;
  isVisaoCentral: boolean;
  statusContrato: { situacao: "vencido" | "vencendo" | "vigente"; label: string } | null;
}) {
  const { data: prestadoresBrutos } = trpc.convenios.listarPrestadores.useQuery(
    { convenioId: convenio.id },
    { enabled: isExpanded }
  );

  // Isolamento multiestabelecimento: fora da visão Central SAFATLE, mostra apenas prestadores do hospital atual
  const prestadores = useMemo(() => {
    const lista = prestadoresBrutos ?? [];
    if (isVisaoCentral || !estabelecimentoAtualId) return lista;
    return lista.filter((p: any) => Number(p.estabelecimentoId) === Number(estabelecimentoAtualId));
  }, [prestadoresBrutos, isVisaoCentral, estabelecimentoAtualId]);

  const getEstabelecimentoNome = (id: number) => {
    const est = estabelecimentos.find((e: any) => e.id === id);
    return est?.nome || `ID ${id}`;
  };

  const resumoFechamento = descreverRegraFechamentoConvenio(convenio);
  const temCorteCustom =
    convenio.modoFechamento && convenio.modoFechamento !== "mes_civil";

  return (
    <div className="border rounded-lg overflow-hidden">
      {/* Linha principal */}
      <div
        className={`flex items-center gap-4 p-4 cursor-pointer hover:bg-muted/50 transition-colors ${
          isExpanded ? "bg-muted/30 border-b" : ""
        }`}
        onClick={onToggleExpand}
      >
        <div className="flex-shrink-0">
          {isExpanded ? (
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold truncate">{convenio.nome}</span>
            {convenio.codigo && (
              <Badge variant="outline" className="text-xs shrink-0">
                {convenio.codigo}
              </Badge>
            )}
            {convenio.estabelecimentoId ? (
              <Badge variant="secondary" className="text-[11px] shrink-0">
                {getEstabelecimentoNome(Number(convenio.estabelecimentoId))}
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="text-[11px] shrink-0 border-amber-400 text-amber-700"
              >
                Legado (vincular hospital)
              </Badge>
            )}
            <Badge
              variant="outline"
              className={`text-[11px] shrink-0 ${
                temCorteCustom
                  ? "bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950/40 dark:text-indigo-200"
                  : "text-muted-foreground"
              }`}
            >
              <CalendarDays className="h-3 w-3 mr-1" />
              {resumoFechamento}
            </Badge>
            <Badge
              variant="outline"
              className="text-[11px] shrink-0 border-emerald-300 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
            >
              <Database className="h-3 w-3 mr-1" />
              {LABELS_TIPO_TABELA_MAT_MED[
                (convenio.tipoTabelaMatMed as TipoTabelaMatMedConvenio) || "hibrida"
              ]}
            </Badge>
            {convenio.categoriaHospitalPadrao && (
              <Badge variant="secondary" className="text-[11px] shrink-0">
                Cat. {convenio.categoriaHospitalPadrao}
              </Badge>
            )}
            {statusContrato ? (
              <Badge
                variant={statusContrato.situacao === "vencido" ? "destructive" : "outline"}
                className={`text-[11px] shrink-0 ${
                  statusContrato.situacao === "vencendo"
                    ? "border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
                    : statusContrato.situacao === "vigente"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200"
                      : ""
                }`}
              >
                <FileText className="h-3 w-3 mr-1" />
                {statusContrato.label}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[11px] shrink-0 text-muted-foreground">
                Sem contrato
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            Guia: {convenio.prazoVencimentoGuiaDias || 25}d pós-alta · SLA hospital:{" "}
            {convenio.slaMinimoHospitalHoras ?? 60}h antes do corte · Recurso:{" "}
            {convenio.prazoRecursoGlosa || 30}d
            {convenio.registroAns ? ` · ANS: ${convenio.registroAns}` : ""}
          </p>
        </div>
        <Badge
          variant={convenio.ativo === "sim" ? "default" : "secondary"}
          className="shrink-0"
        >
          {convenio.ativo === "sim" ? "Ativo" : "Inativo"}
        </Badge>
        <div
          className="flex items-center gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={onAbrirHub}
            className="h-8 text-xs gap-1 border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300"
            title="Configurar Convênio (Estabelecimento, Planos, Contratos, Preços e Regras)"
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Configurar (Hub)</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onAbrirCalendario}
            className="h-8 text-xs gap-1 border-indigo-200 text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300"
            title="Configurar datas variáveis de fechamento mês a mês"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Calendário Mensal</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onToggleAtivo}
            title={convenio.ativo === "sim" ? "Desativar" : "Ativar"}
          >
            {convenio.ativo === "sim" ? (
              <ToggleRight className="h-4 w-4 text-green-500" />
            ) : (
              <ToggleLeft className="h-4 w-4 text-red-500" />
            )}
          </Button>
        </div>
      </div>

      {/* Área expandida - Prestadores */}
      {isExpanded && (
        <div className="p-4 bg-muted/10">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-semibold flex items-center gap-2">
              <Link2 className="h-4 w-4" />
              Prestadores por Estabelecimento
            </h4>
            <Button size="sm" variant="outline" onClick={onVincularPrestador}>
              <Plus className="h-3 w-3 mr-1" />
              Vincular Prestador
            </Button>
          </div>

          {!prestadores || prestadores.length === 0 ? (
            <p className="text-sm text-muted-foreground py-3 text-center">
              Nenhum prestador vinculado a este convênio.
              <br />
              Clique em &quot;Vincular Prestador&quot; para associar um código de prestador a um estabelecimento.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Estabelecimento</TableHead>
                  <TableHead>Código Prestador</TableHead>
                  <TableHead>Nome Prestador</TableHead>
                  <TableHead className="w-[80px]">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {prestadores.map((p: any) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">
                      {getEstabelecimentoNome(p.estabelecimentoId)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{p.codigoPrestador}</Badge>
                    </TableCell>
                    <TableCell>{p.nomePrestador || "-"}</TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-500 hover:text-red-700"
                        onClick={() => onExcluirPrestador(p.id)}
                      >
                        Remover
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
    </div>
  );
}

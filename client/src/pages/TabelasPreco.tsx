import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { trpc } from "@/lib/trpc";
import DashboardLayout from "@/components/DashboardLayout";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { CatalogoBrasindiceSimproSection } from "@/components/CatalogoBrasindiceSimproSection";
import { CadastroBasesMatMedSection } from "@/components/CadastroBasesMatMedSection";
import { EdicoesTabelaPrecoSection } from "@/components/EdicoesTabelaPrecoSection";
import { formatDateBR, formatDateTimeBR } from "@/lib/dateUtils";
import {
  LISTA_MODELOS_IMPORTADOR,
  gerarLinhasPlanilhaModeloPadrao,
  obterDefinicaoModeloImportador,
  sugerirModeloImportadorPorConvenio,
  type ModeloImportadorTabela,
  type ModoAtualizacaoImportacao,
  type ModoVigenciaImportacao,
} from "@shared/modelosImportacaoTabela";
import {
  Plus,
  Upload,
  Search,
  Pencil,
  Trash2,
  FileSpreadsheet,
  Bed,
  Pill,
  Receipt,
  Stethoscope,
  Download,
  RefreshCw,
  History,
  Database,
  Sparkles,
  ExternalLink,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Layers,
} from "lucide-react";

type TipoTabela = "diarias" | "mat_med" | "taxas" | "procedimentos";
type ProcedimentoFonte = "porte_anestesico" | "preco_portes" | "dados_completo" | "site";
type TipoTabelaMatMedConvenio =
  | "tabela_propria"
  | "brasindice_simpro"
  | "hibrida"
  | "somente_brasindice"
  | "somente_simpro";

const LABELS_TIPO_MAT_MED: Record<TipoTabelaMatMedConvenio, string> = {
  hibrida: "Híbrida (Tabela Própria + Brasíndice/Simpro)",
  tabela_propria: "Somente Tabela Própria do Convênio",
  brasindice_simpro: "Base Global Safatle (Brasíndice + Simpro)",
  somente_brasindice: "Somente Brasíndice (Base Global)",
  somente_simpro: "Somente Simpro (Base Global)",
};

const procedimentoFontes: Array<{
  value: ProcedimentoFonte;
  label: string;
  description: string;
}> = [
  {
    value: "preco_portes",
    label: "Preço de Portes",
    description: "Código e valor de referência do porte",
  },
  {
    value: "porte_anestesico",
    label: "Porte Anestésico",
    description: "Código, valor e beneficiário",
  },
  {
    value: "dados_completo",
    label: "Dados Completos",
    description: "Código, descrição, porte e auxiliares",
  },
  {
    value: "site",
    label: "Tabela Padrão / Site",
    description: "Código, descrição e valor acordado",
  },
];

const ordemImportacaoUnimed: Array<{
  etapa: number;
  fonte: ProcedimentoFonte;
  arquivo: string;
  descricao: string;
}> = [
  {
    etapa: 1,
    fonte: "preco_portes",
    arquivo: "atualizacao_Preco_Porte.xlsx",
    descricao: "Referência dos valores 1A, 1B, 2A...",
  },
  {
    etapa: 2,
    fonte: "porte_anestesico",
    arquivo: "atualizacao_Porte_Anestesico.xlsx",
    descricao: "Referência dos valores AN0 até AN8",
  },
  {
    etapa: 3,
    fonte: "dados_completo",
    arquivo: "atualizacao_Dados_Completo.xlsx",
    descricao: "Procedimentos, portes e auxiliares",
  },
  {
    etapa: 4,
    fonte: "site",
    arquivo: "atualizacao_Tabela_Unimed_Site.xlsx",
    descricao: "Tabela complementar publicada no site",
  },
];

function detectarFontePorNome(nomeArquivo: string): ProcedimentoFonte | undefined {
  const nome = nomeArquivo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (nome.includes("anestes")) return "porte_anestesico";
  if (nome.includes("preco") && nome.includes("porte")) return "preco_portes";
  if (nome.includes("dados") && nome.includes("completo")) return "dados_completo";
  if (nome.includes("unimed") && nome.includes("site")) return "site";
  return undefined;
}

const tiposTabela = [
  {
    value: "diarias",
    label: "Diárias",
    icon: Bed,
    description: "Diárias de apartamento, enfermaria, UTI, berçário...",
  },
  {
    value: "taxas",
    label: "Taxas",
    icon: Receipt,
    description: "Taxas de sala, gases, equipamentos e serviços hospitalares",
  },
  {
    value: "procedimentos",
    label: "Procedimentos",
    icon: Stethoscope,
    description: "Procedimentos médicos, honorários, SADT e pacotes",
  },
  {
    value: "mat_med",
    label: "Mat/Med Próprio",
    icon: Pill,
    description: "Tabela própria de materiais e medicamentos do convênio",
  },
];

function lerArquivoBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const result = String(event.target?.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function detectarFormatoArquivo(file: File): "excel" | "csv" | "dbf" {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext === "csv") return "csv";
  if (ext === "dbf") return "dbf";
  return "excel";
}

type PedidoPreview = {
  convenioId?: number;
  estabelecimentoId?: number;
  tipo: TipoTabela;
  modeloImportador: ModeloImportadorTabela;
  nomeArquivo: string;
  formatoArquivo: "excel" | "csv" | "dbf";
  conteudo: string;
  categoriaHospitalIpasgo?: "A" | "B" | "C" | "D";
  modalidadeProcedimentoIpasgo?: "internacao" | "ambulatorial";
  separarDiariasETaxas: boolean;
  vigenciaInicioPadrao?: string;
  forcarVigenciaPadrao: boolean;
  modoAtualizacao: ModoAtualizacaoImportacao;
};

type SnapshotPreview = {
  fingerprint: string;
  sequence: number;
  pending: boolean;
  data: any | null;
  error: string | null;
  pedido: PedidoPreview | null;
};

export default function TabelasPreco() {
  const [modoVisao, setModoVisaoState] = useState<"convenio" | "catalogo" | "bases" | "edicoes">("convenio");
  const [convenioId, setConvenioIdState] = useState<number | undefined>();
  const [tipoSelecionado, setTipoSelecionadoState] = useState<TipoTabela>("diarias");
  const [procedimentoFonte, setProcedimentoFonteState] = useState<ProcedimentoFonte>("site");
  const [modoImportProcedimento, setModoImportProcedimentoState] = useState<"padrao" | "unimed_lote">(
    "padrao",
  );
  const [searchTerm, setSearchTerm] = useState("");
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpenState] = useState(false);
  const [exportDbfDialogOpen, setExportDbfDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
  const [selectedItemForHistory, setSelectedItemForHistory] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Form states
  const [formCodigo, setFormCodigo] = useState("");
  const [formCodigoAlternativo, setFormCodigoAlternativo] = useState("");
  const [formNome, setFormNome] = useState("");
  const [formValor, setFormValor] = useState("");
  const [formVigenciaInicio, setFormVigenciaInicio] = useState("");
  const [formUnidade, setFormUnidade] = useState("");
  const [formObservacao, setFormObservacao] = useState("");
  const [formEstabelecimentoId, setFormEstabelecimentoId] = useState<number | undefined>();

  // Contexto de estabelecimento
  const utils = trpc.useUtils();
  const { estabelecimentoAtual, estabelecimentos } = useEstabelecimento();

  // Import states
  const [importFiles, setImportFilesState] = useState<File[]>([]);
  const [importProgress, setImportProgress] = useState<{
    current: number;
    total: number;
    name: string;
  } | null>(null);
  const [importModelo, setImportModeloState] = useState<ModeloImportadorTabela>("padrao_safatle");
  const [importModoAtualizacao, setImportModoAtualizacaoState] =
    useState<ModoAtualizacaoImportacao>("incremental");
  const [importModoVigencia, setImportModoVigenciaState] = useState<ModoVigenciaImportacao>("unica");
  const [importConfirmarMultiplasVigencias, setImportConfirmarMultiplasVigencias] = useState(false);
  const [importSubstituir, setImportSubstituirState] = useState(false);
  const [importSepararDiariasTaxas, setImportSepararDiariasTaxasState] = useState(true);
  const [importCategoriaIpasgo, setImportCategoriaIpasgoState] = useState<"" | "A" | "B" | "C" | "D">("");
  const [importModalidadeIpasgo, setImportModalidadeIpasgoState] = useState<
    "" | "internacao" | "ambulatorial"
  >("");
  const [importVigenciaPadrao, setImportVigenciaPadraoState] = useState<string>("");
  const [previewSnapshot, setPreviewSnapshot] = useState<SnapshotPreview | null>(null);
  const [previewSelectionRevision, setPreviewSelectionRevision] = useState(0);
  // A sequência nunca volta atrás, mesmo se seleção/fingerprint fizer A → B → A.
  const previewIdentityRef = useRef({ fingerprint: "", sequence: 0, mounted: false });
  const previewConsentRef = useRef<Pick<SnapshotPreview, "fingerprint" | "sequence"> | null>(null);
  const fileRevisionRef = useRef(0);
  const fileIdentitiesRef = useRef(new WeakMap<File, number>());
  const nextFileIdentityRef = useRef(0);

  const invalidarPreview = () => {
    previewIdentityRef.current.sequence += 1;
    previewIdentityRef.current.fingerprint = "";
    previewConsentRef.current = null;
    setPreviewSelectionRevision((revision) => revision + 1);
    setPreviewSnapshot(null);
    setImportConfirmarMultiplasVigencias(false);
  };

  // Invalidação síncrona no handler, antes de React processar a nova seleção.
  const alterarSelecao = <T,>(
    atual: T,
    valor: SetStateAction<T>,
    setter: Dispatch<SetStateAction<T>>,
  ) => {
    if (typeof valor === "function" || !Object.is(atual, valor)) invalidarPreview();
    setter(valor);
  };
  const setModoVisao: typeof setModoVisaoState = (valor) =>
    alterarSelecao(modoVisao, valor, setModoVisaoState);
  const setConvenioId: typeof setConvenioIdState = (valor) =>
    alterarSelecao(convenioId, valor, setConvenioIdState);
  const setTipoSelecionado: typeof setTipoSelecionadoState = (valor) =>
    alterarSelecao(tipoSelecionado, valor, setTipoSelecionadoState);
  const setProcedimentoFonte: typeof setProcedimentoFonteState = (valor) =>
    alterarSelecao(procedimentoFonte, valor, setProcedimentoFonteState);
  const setModoImportProcedimento: typeof setModoImportProcedimentoState = (valor) =>
    alterarSelecao(modoImportProcedimento, valor, setModoImportProcedimentoState);
  const setImportDialogOpen: typeof setImportDialogOpenState = (valor) =>
    alterarSelecao(importDialogOpen, valor, setImportDialogOpenState);
  const setImportModelo: typeof setImportModeloState = (valor) =>
    alterarSelecao(importModelo, valor, setImportModeloState);
  const setImportModoAtualizacao: typeof setImportModoAtualizacaoState = (valor) =>
    alterarSelecao(importModoAtualizacao, valor, setImportModoAtualizacaoState);
  const setImportModoVigencia: typeof setImportModoVigenciaState = (valor) =>
    alterarSelecao(importModoVigencia, valor, setImportModoVigenciaState);
  const setImportSubstituir: typeof setImportSubstituirState = (valor) =>
    alterarSelecao(importSubstituir, valor, setImportSubstituirState);
  const setImportSepararDiariasTaxas: typeof setImportSepararDiariasTaxasState = (valor) =>
    alterarSelecao(importSepararDiariasTaxas, valor, setImportSepararDiariasTaxasState);
  const setImportCategoriaIpasgo: typeof setImportCategoriaIpasgoState = (valor) =>
    alterarSelecao(importCategoriaIpasgo, valor, setImportCategoriaIpasgoState);
  const setImportModalidadeIpasgo: typeof setImportModalidadeIpasgoState = (valor) =>
    alterarSelecao(importModalidadeIpasgo, valor, setImportModalidadeIpasgoState);
  const setImportVigenciaPadrao: typeof setImportVigenciaPadraoState = (valor) =>
    alterarSelecao(importVigenciaPadrao, valor, setImportVigenciaPadraoState);
  const setImportFiles: typeof setImportFilesState = (valor) => {
    fileRevisionRef.current += 1;
    invalidarPreview();
    setImportFilesState(valor);
  };

  const [exportDbfVigencia, setExportDbfVigencia] = useState("");
  const [exportDbfTipoBeneficiario, setExportDbfTipoBeneficiario] = useState("");

  // Queries
  const { data: convenios } = trpc.convenios.list.useQuery({
    estabelecimentoId:
      estabelecimentoAtual?.id && estabelecimentoAtual.id > 0
        ? estabelecimentoAtual.id
        : undefined,
  });

  const convenioSelecionado = useMemo(
    () => convenios?.find((c: any) => c.id === convenioId) ?? null,
    [convenios, convenioId],
  );

  const ehConvenioUnimed = useMemo(() => {
    if (!convenioSelecionado) return false;
    return (
      /unimed/i.test(convenioSelecionado.nome || "") ||
      convenioSelecionado.registroAns === "382876"
    );
  }, [convenioSelecionado]);

  const definicaoModeloAtual = useMemo(
    () => obterDefinicaoModeloImportador(importModelo),
    [importModelo],
  );

  const aplicarConfiguracaoModelo = (modelo: ModeloImportadorTabela) => {
    const def = obterDefinicaoModeloImportador(modelo);
    setImportModelo(modelo);
    setModoImportProcedimento(def.usaLoteUnimedProcedimentos ? "unimed_lote" : "padrao");
    setImportSepararDiariasTaxas(def.separarDiariasETaxasPadrao);
    setImportModoAtualizacao(def.modoAtualizacaoPadrao);
    setImportModoVigencia("unica");
    setImportConfirmarMultiplasVigencias(false);
  };

  useEffect(() => {
    const modeloSugerido = sugerirModeloImportadorPorConvenio(convenioSelecionado);
    aplicarConfiguracaoModelo(modeloSugerido);
    setImportCategoriaIpasgo("");
    setImportModalidadeIpasgo("");
    setImportVigenciaPadrao("");
  }, [convenioSelecionado]);

  const usarModoUnimedLote =
    tipoSelecionado === "procedimentos" &&
    importModelo === "unimed" &&
    modoImportProcedimento === "unimed_lote";

  const previewFingerprint = JSON.stringify({
    dialog: importDialogOpen,
    escopo: modoVisao,
    estabelecimentoId: estabelecimentoAtual?.id,
    convenioId,
    tipo: tipoSelecionado,
    procedimentoFonte,
    modelo: importModelo,
    modoProcedimento: modoImportProcedimento,
    modoAtualizacao: importModoAtualizacao,
    modoVigencia: importModoVigencia,
    categoria: importCategoriaIpasgo,
    modalidade: importModalidadeIpasgo,
    separar: importSepararDiariasTaxas,
    vigenciaPadrao: importVigenciaPadrao,
    substituir: importSubstituir,
    revisaoSelecao: previewSelectionRevision,
    revisaoArquivo: fileRevisionRef.current,
    arquivos: importFiles.map((file) => {
      let identity = fileIdentitiesRef.current.get(file);
      if (identity === undefined) {
        identity = ++nextFileIdentityRef.current;
        fileIdentitiesRef.current.set(file, identity);
      }
      return [identity, file.name, file.size, file.type, file.lastModified];
    }),
  });

  // Contexto externo (hospital) também invalida antes de pintar o DOM novo.
  useLayoutEffect(() => {
    const identity = previewIdentityRef.current;
    identity.mounted = true;
    identity.sequence += 1;
    identity.fingerprint = previewFingerprint;
    previewConsentRef.current = null;
    setPreviewSnapshot(null);
    setImportConfirmarMultiplasVigencias(false);
    return () => {
      identity.sequence += 1;
      identity.fingerprint = "";
      identity.mounted = false;
      previewConsentRef.current = null;
    };
  }, [previewFingerprint]);

  const previewAtual = (snapshot: Pick<SnapshotPreview, "fingerprint" | "sequence">) => {
    const identity = previewIdentityRef.current;
    return identity.mounted && identity.fingerprint === snapshot.fingerprint &&
      identity.sequence === snapshot.sequence;
  };
  const snapshotAtual = previewSnapshot && previewSnapshot.fingerprint === previewFingerprint &&
    previewAtual(previewSnapshot) ? previewSnapshot : null;
  const previewData = snapshotAtual?.data ?? null;
  const previewError = snapshotAtual?.error ?? null;
  const previewPending = snapshotAtual?.pending ?? false;

  const {
    data: tabelasData,
    isLoading,
    refetch,
  } = trpc.tabelasPreco.list.useQuery(
    {
      convenioId,
      estabelecimentoId: estabelecimentoAtual?.id,
      tipo: tipoSelecionado,
      procedimentoFonte:
        tipoSelecionado === "procedimentos" && ehConvenioUnimed ? procedimentoFonte : undefined,
      codigo: searchTerm || undefined,
      nome: searchTerm || undefined,
      apenasVigentes: false,
      page,
      limit: 50,
    },
    { enabled: !!convenioId && !!estabelecimentoAtual?.id },
  );

  const { data: contagem, refetch: refetchContagem } = trpc.tabelasPreco.contarPorTipo.useQuery(
    { convenioId: convenioId!, estabelecimentoId: estabelecimentoAtual?.id },
    { enabled: !!convenioId && !!estabelecimentoAtual?.id },
  );

  const { data: historicoItem, isLoading: isLoadingHistorico } =
    trpc.tabelasPreco.getHistorico.useQuery(
      { tabelaPrecoId: selectedItemForHistory! },
      { enabled: !!selectedItemForHistory && historyDialogOpen },
    );

  const { data: exportDbfOpcoes, isLoading: isLoadingExportDbfOpcoes } =
    trpc.tabelasPreco.exportarUnimedOpcoes.useQuery(
      { convenioId: convenioId!, estabelecimentoId: estabelecimentoAtual?.id! },
      {
        enabled:
          !!convenioId &&
          !!estabelecimentoAtual?.id &&
          tipoSelecionado === "procedimentos" &&
          ehConvenioUnimed,
      },
    );

  // Mutations
  const atualizarConvenioMutation = trpc.convenios.update.useMutation({
    onSuccess: () => {
      toast.success("Configuração de tabela do convênio atualizada!");
      utils.convenios.list.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  // Respostas são tratadas pelo pedido capturado no effect, nunca por callbacks globais.
  const previsualizarMutation = trpc.tabelasPreco.previsualizarArquivo.useMutation();

  const createMutation = trpc.tabelasPreco.create.useMutation({
    onSuccess: () => {
      toast.success("Item criado com sucesso!");
      refetch();
      refetchContagem();
      setDialogOpen(false);
      resetForm();
    },
    onError: (error) => {
      toast.error(`Erro ao criar item: ${error.message}`);
    },
  });

  const updateMutation = trpc.tabelasPreco.update.useMutation({
    onSuccess: () => {
      toast.success("Item atualizado com sucesso!");
      refetch();
      setDialogOpen(false);
      resetForm();
    },
    onError: (error) => {
      toast.error(`Erro ao atualizar item: ${error.message}`);
    },
  });

  const deleteMutation = trpc.tabelasPreco.delete.useMutation({
    onSuccess: () => {
      toast.success("Item excluído com sucesso!");
      refetch();
      refetchContagem();
    },
    onError: (error) => {
      toast.error(`Erro ao excluir item: ${error.message}`);
    },
  });

  const importMutation = trpc.tabelasPreco.importar.useMutation({
    onSuccess: () => {
      refetch();
      refetchContagem();
    },
    onError: () => undefined,
  });

  const importLoteMutation = trpc.tabelasPreco.importarLoteProcedimentos.useMutation({
    onSuccess: () => {
      refetch();
      refetchContagem();
    },
    onError: () => undefined,
  });

  const exportarUnimedDbfMutation = trpc.tabelasPreco.exportarUnimedDbf.useMutation({
    onSuccess: (resultado) => {
      const bytes = Uint8Array.from(atob(resultado.conteudo), (char) => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = resultado.nomeArquivo;
      link.click();
      window.URL.revokeObjectURL(url);
      setExportDbfDialogOpen(false);
      toast.success(
        `${resultado.totalItens} procedimentos exportados para ${resultado.nomeArquivo}.`,
      );
    },
    onError: (error) => {
      toast.error(`Erro ao exportar DBF: ${error.message}`);
    },
  });

  useEffect(() => {
    if (tipoSelecionado !== "procedimentos" || !ehConvenioUnimed) return;
    setExportDbfVigencia((current) =>
      current && exportDbfOpcoes?.vigencias.includes(current)
        ? current
        : exportDbfOpcoes?.vigencias[0] || "",
    );
    setExportDbfTipoBeneficiario((current) =>
      current && exportDbfOpcoes?.tiposBeneficiarios.includes(current)
        ? current
        : exportDbfOpcoes?.tiposBeneficiarios[0] || "",
    );
  }, [exportDbfOpcoes, tipoSelecionado, ehConvenioUnimed]);

  // Inclui a leitura do arquivo na identidade; pending antigo não controla os gates atuais.
  useEffect(() => {
    const identity = previewIdentityRef.current;
    if (!identity.mounted || identity.fingerprint !== previewFingerprint) return;
    const token = { fingerprint: previewFingerprint, sequence: ++identity.sequence };
    const instalar = (estado: Partial<SnapshotPreview>) => {
      if (!previewAtual(token)) return;
      setPreviewSnapshot({ ...token, pending: false, data: null, error: null, pedido: null, ...estado });
    };
    const limparPedido = () => {
      if (previewAtual(token)) identity.sequence += 1;
    };
    if (!importDialogOpen || modoVisao !== "convenio" || usarModoUnimedLote || importFiles.length !== 1) {
      return limparPedido;
    }
    if (!convenioId || !estabelecimentoAtual?.id || estabelecimentoAtual.id <= 0) {
      instalar({ error: "Selecione um hospital e um convênio para validar a planilha." });
      return limparPedido;
    }
    const file = importFiles[0];
    if (file.size > 20 * 1024 * 1024) {
      instalar({ error: "A pré-visualização aceita arquivos de até 20 MiB. Divida a planilha antes de importar." });
      return limparPedido;
    }
    if (importModoVigencia === "unificar_padrao" && !importVigenciaPadrao) {
      instalar({ error: "Informe a Vigência Padrão para unificar todas as linhas da planilha." });
      return limparPedido;
    }
    instalar({ pending: true });
    (async () => {
      try {
        const conteudo = await lerArquivoBase64(file);
        if (!previewAtual(token)) return;
        const pedido: PedidoPreview = {
          convenioId,
          estabelecimentoId: estabelecimentoAtual.id,
          tipo: tipoSelecionado,
          modeloImportador: importModelo,
          nomeArquivo: file.name,
          formatoArquivo: detectarFormatoArquivo(file),
          conteudo,
          categoriaHospitalIpasgo: importCategoriaIpasgo || undefined,
          modalidadeProcedimentoIpasgo: importModalidadeIpasgo || undefined,
          separarDiariasETaxas: importSepararDiariasTaxas,
          vigenciaInicioPadrao: importVigenciaPadrao || undefined,
          forcarVigenciaPadrao: importModoVigencia === "unificar_padrao",
          modoAtualizacao: importModoAtualizacao,
        };
        const data = await previsualizarMutation.mutateAsync(pedido);
        // O modo efetivo é derivado do preview; não muda o fingerprint ao instalar a resposta.
        instalar({ data, pedido });
      } catch (error) {
        instalar({ error: error instanceof Error ? error.message : "Não foi possível validar a planilha." });
      }
    })();
    return limparPedido;
  }, [previewFingerprint]);

  const handleBaixarModeloPadrao = () => {
    const linhas = gerarLinhasPlanilhaModeloPadrao(tipoSelecionado);
    if (!linhas.length) return;
    const headers = Object.keys(linhas[0]);
    const escapeCsv = (val: string | number) => {
      const s = String(val ?? "");
      return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [
      headers.join(";"),
      ...linhas.map((linha) => headers.map((h) => escapeCsv(linha[h])).join(";")),
    ].join("\r\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `modelo_tabela_${tipoSelecionado}_safatle.csv`;
    link.click();
    window.URL.revokeObjectURL(url);
  };

  const handleImportFileChange = (files: File[]) => {
    if (!usarModoUnimedLote) {
      setImportFiles(files.slice(0, 1));
      return;
    }
    setImportFiles((previousFiles) => {
      const mergedFiles = [...previousFiles];
      for (const file of files) {
        const fonte = detectarFontePorNome(file.name);
        const existingIndex = mergedFiles.findIndex((previousFile) => {
          const previousFonte = detectarFontePorNome(previousFile.name);
          return fonte ? previousFonte === fonte : previousFile.name === file.name;
        });
        if (existingIndex >= 0) mergedFiles[existingIndex] = file;
        else mergedFiles.push(file);
      }
      return mergedFiles;
    });
    if (files.length && tipoSelecionado === "procedimentos") {
      const primeiraFonte = ordemImportacaoUnimed.find((etapa) =>
        files.some((file) => detectarFontePorNome(file.name) === etapa.fonte),
      );
      if (primeiraFonte) {
        setProcedimentoFonte(primeiraFonte.fonte);
        setPage(1);
      }
    }
  };

  const etapaImportacaoAtual = ordemImportacaoUnimed.find(
    (etapa) => etapa.fonte === procedimentoFonte,
  );
  const fontesSelecionadas = importFiles
    .map((file) => detectarFontePorNome(file.name))
    .filter((fonte): fonte is ProcedimentoFonte => !!fonte);
  const etapasUnimedCompletas =
    !usarModoUnimedLote ||
    ordemImportacaoUnimed.every((etapa) => fontesSelecionadas.includes(etapa.fonte));
  const etapasUnimedFaltantes = ordemImportacaoUnimed.filter(
    (etapa) => !fontesSelecionadas.includes(etapa.fonte),
  );

  const resetForm = () => {
    setFormCodigo("");
    setFormCodigoAlternativo("");
    setFormNome("");
    setFormValor("");
    setFormVigenciaInicio("");
    setFormUnidade("");
    setFormObservacao("");
    setFormEstabelecimentoId(estabelecimentoAtual?.id);
    setEditingItem(null);
  };

  const handleEdit = (item: any) => {
    setEditingItem(item);
    setFormCodigo(item.codigo);
    setFormCodigoAlternativo(item.codigoAlternativo || "");
    setFormNome(item.nome);
    setFormValor(item.valor);
    setFormVigenciaInicio(item.vigenciaInicio ? formatDateBR(item.vigenciaInicio) : "");
    setFormUnidade(item.unidade || "");
    setFormObservacao(item.observacao || "");
    setFormEstabelecimentoId(item.estabelecimentoId || undefined);
    if (item.procedimentoFonte) setProcedimentoFonte(item.procedimentoFonte as ProcedimentoFonte);
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!convenioId) {
      toast.error("Selecione um convênio");
      return;
    }

    if (!formCodigo || !formNome || !formValor || !formVigenciaInicio) {
      toast.error("Preencha todos os campos obrigatórios");
      return;
    }

    if (!isValidDate(formVigenciaInicio)) {
      toast.error("Data de início inválida. Use o formato DD/MM/AAAA");
      return;
    }

    const vigenciaInicioISO = parseDateToISO(formVigenciaInicio);

    if (editingItem) {
      updateMutation.mutate({
        id: editingItem.id,
        codigo: formCodigo,
        codigoAlternativo: formCodigoAlternativo.trim() || null,
        nome: formNome,
        valor: formValor,
        vigenciaInicio: vigenciaInicioISO,
        procedimentoFonte: tipoSelecionado === "procedimentos" ? procedimentoFonte : undefined,
        unidade: formUnidade || undefined,
        observacao: formObservacao || undefined,
      });
    } else {
      createMutation.mutate({
        convenioId,
        estabelecimentoId: formEstabelecimentoId,
        tipo: tipoSelecionado,
        procedimentoFonte: tipoSelecionado === "procedimentos" ? procedimentoFonte : undefined,
        codigo: formCodigo,
        codigoAlternativo: formCodigoAlternativo.trim() || null,
        nome: formNome,
        valor: formValor,
        vigenciaInicio: vigenciaInicioISO,
        unidade: formUnidade || undefined,
        observacao: formObservacao || undefined,
      });
    }
  };

  const bloqueioPreview =
    !usarModoUnimedLote &&
    (!previewData || Boolean(previewError) ||
      (previewData?.duplicadosNaMesmaVigencia?.length ?? 0) > 0 ||
      (previewData?.colisoesAliasNoStaging?.length ?? 0) > 0 ||
      (previewData?.erros?.length ?? 0) > 0 ||
      (previewData?.resumoDelta?.conflitosRetroativos ?? 0) > 0 ||
      (previewData?.resumoDelta?.colisoesAliasBanco ?? 0) > 0 ||
      Boolean(previewData?.resumoDelta?.misturaFontesBloqueada));
  const faltaConfirmarMultiplas =
    !usarModoUnimedLote &&
    Boolean(previewData?.possuiMultiplasVigencias) &&
    importModoVigencia !== "unificar_padrao" &&
    !importConfirmarMultiplasVigencias;
  const semAlteracoesPendentes =
    !usarModoUnimedLote &&
    importModoAtualizacao === "incremental" &&
    Boolean(previewData?.resumoDelta) &&
    previewData.resumoDelta.novos === 0 &&
    previewData.resumoDelta.reajustes === 0 &&
    (!importSubstituir ||
      previewData.resumoDelta.divergentesMesmaVigencia === 0) &&
    previewData.resumoDelta.inalterados > 0;

  const handleImport = async () => {
    if (!convenioId || !importFiles.length) {
      toast.error("Selecione um convênio e pelo menos um arquivo");
      return;
    }

    if (usarModoUnimedLote) {
      if (!etapasUnimedCompletas) {
        toast.error(
          `Selecione as quatro etapas antes de importar. Faltam: ${etapasUnimedFaltantes
            .map((etapa) => etapa.arquivo)
            .join(", ")}.`,
        );
        return;
      }

      const arquivosComFonte = importFiles.map((file) => ({
        file,
        fonte: detectarFontePorNome(file.name),
      }));
      const arquivosNaoReconhecidos = arquivosComFonte.filter((item) => !item.fonte);
      if (arquivosNaoReconhecidos.length) {
        toast.error(
          `Não reconheci o formato de: ${arquivosNaoReconhecidos
            .map((item) => item.file.name)
            .join(", ")}. Use os nomes padrão da Unimed ou altere para "Planilha Padrão (1 arquivo)".`,
        );
        return;
      }

      const arquivosParaImportar = ordemImportacaoUnimed
        .map((etapa) => arquivosComFonte.find((item) => item.fonte === etapa.fonte)?.file)
        .filter((file): file is File => !!file);

      try {
        setImportProgress({
          current: 1,
          total: 4,
          name: "Validando e consolidando os quatro arquivos Unimed",
        });
        const arquivos = await Promise.all(
          arquivosParaImportar.map(async (file) => ({
            nomeArquivo: file.name,
            formatoArquivo: detectarFormatoArquivo(file),
            conteudo: await lerArquivoBase64(file),
          })),
        );
        const resultado = await importLoteMutation.mutateAsync({
          convenioId,
          estabelecimentoId:
            estabelecimentoAtual?.id && estabelecimentoAtual.id > 0
              ? estabelecimentoAtual.id
              : undefined,
          arquivos,
          substituirExistentes: importSubstituir,
        });
        setImportProgress(null);
        setImportFiles([]);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setImportDialogOpen(false);
        toast.success(
          `Lote consolidado: ${resultado.itensImportados} procedimentos gravados. ${resultado.itensDuplicadosSite} duplicado(s) do Site desconsiderado(s).`,
        );
      } catch (error) {
        setImportProgress(null);
        toast.error(
          `Erro na importação: ${error instanceof Error ? error.message : "erro desconhecido"}`,
        );
      }
      return;
    }

    // Fluxo unificado de 1 arquivo (IPASGO, Vivacom, Unimed 1 arquivo e Padrão Safatle)
    const snapshot = snapshotAtual;
    if (!snapshot || !previewAtual(snapshot) || !snapshot.pedido || !previewData ||
        previewPending || bloqueioPreview || semAlteracoesPendentes) {
      toast.error("Aguarde uma pré-visualização válida do arquivo e das opções atuais antes de importar.");
      return;
    }
    const convenioValidado = snapshot.pedido.convenioId;
    if (typeof convenioValidado !== "number" || !Number.isSafeInteger(convenioValidado) ||
        convenioValidado <= 0 || convenioValidado !== convenioId) {
      toast.error("O convênio da pré-visualização não corresponde à seleção atual. Analise o arquivo novamente.");
      return;
    }
    const possuiMultiplasVigencias = Boolean(previewData?.possuiMultiplasVigencias);
    const modoVigenciaEfetivo: ModoVigenciaImportacao =
      importModoVigencia === "unificar_padrao"
        ? "unificar_padrao"
        : possuiMultiplasVigencias
          ? "multiplas_planilha"
          : "unica";

    if (modoVigenciaEfetivo === "unificar_padrao" && !importVigenciaPadrao) {
      toast.error("Informe a Vigência Padrão para unificar todas as linhas da planilha.");
      return;
    }
    if (modoVigenciaEfetivo === "multiplas_planilha" &&
        (!importConfirmarMultiplasVigencias || !previewConsentRef.current ||
          !previewAtual(previewConsentRef.current))) {
      toast.error(
        "Confirme explicitamente a publicação das múltiplas datas de vigência exibidas na pré-visualização.",
      );
      return;
    }

    const vigenciasConfirmadas =
      modoVigenciaEfetivo === "multiplas_planilha"
        ? (previewData?.vigenciasDetectadas ?? []).map((v: { data: string }) => v.data)
        : undefined;

    try {
      setImportProgress({ current: 1, total: 1, name: snapshot.pedido.nomeArquivo });
      // Reutiliza exatamente os bytes/opções analisados; não relê um upload diferente.
      const { forcarVigenciaPadrao: _forcar, ...uploadValidado } = snapshot.pedido;
      const resultado: any = await importMutation.mutateAsync({
        ...uploadValidado,
        convenioId: convenioValidado,
        substituirExistentes: importSubstituir,
        modoVigencia: modoVigenciaEfetivo,
        vigenciasConfirmadas,
      });
      setImportProgress(null);
      setImportFiles([]);
      setImportConfirmarMultiplasVigencias(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setImportDialogOpen(false);

      const detalheSplit =
        resultado?.contagemPorTipo &&
        resultado.contagemPorTipo.diarias > 0 &&
        resultado.contagemPorTipo.taxas > 0
          ? ` (${resultado.contagemPorTipo.diarias} Diárias + ${resultado.contagemPorTipo.taxas} Taxas)`
          : "";

      if (resultado.itensImportados === 0 && (resultado.ignoradosInalterados ?? 0) > 0) {
        toast.success(
          `Nenhuma alteração necessária: todos os ${Number(resultado.ignoradosInalterados).toLocaleString("pt-BR")} itens já estavam atualizados.`,
        );
      } else {
        const partesDelta: string[] = [];
        if (resultado.novos > 0) partesDelta.push(`${resultado.novos} novo(s)`);
        if (resultado.reajustes > 0) partesDelta.push(`${resultado.reajustes} reajuste(s)`);
        if (resultado.atualizadosMesmaVigencia > 0) {
          partesDelta.push(`${resultado.atualizadosMesmaVigencia} atualizado(s) na mesma vigência`);
        }
        if (resultado.ignoradosInalterados > 0) {
          partesDelta.push(
            `${Number(resultado.ignoradosInalterados).toLocaleString("pt-BR")} inalterado(s) ignorados`,
          );
        }
        const detalheDelta = partesDelta.length ? ` — ${partesDelta.join(", ")}` : "";
        const detalheDatas =
          Array.isArray(resultado.datasPublicadas) && resultado.datasPublicadas.length > 1
            ? ` em ${resultado.datasPublicadas.length} vigências`
            : "";

        toast.success(
          `Importação concluída: ${resultado.itensImportados.toLocaleString("pt-BR")} itens gravados${detalheDatas}${detalheSplit}${detalheDelta}${
            resultado.itensErro ? ` (${resultado.itensErro} aviso(s))` : ""
          }.`,
        );
      }
    } catch (error) {
      setImportProgress(null);
      toast.error(
        `Erro na importação: ${error instanceof Error ? error.message : "erro desconhecido"}`,
      );
    }
  };

  const formatCurrency = (value: string | number) => {
    const num = typeof value === "string" ? parseFloat(value) : value;
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(num || 0);
  };

  const formatDateInput = (value: string): string => {
    const numbers = value.replace(/\D/g, "");
    if (numbers.length <= 2) return numbers;
    if (numbers.length <= 4) return `${numbers.slice(0, 2)}/${numbers.slice(2)}`;
    return `${numbers.slice(0, 2)}/${numbers.slice(2, 4)}/${numbers.slice(4, 8)}`;
  };

  const parseDateToISO = (dateStr: string): string => {
    if (!dateStr) return "";
    const parts = dateStr.split("/");
    if (
      parts.length === 3 &&
      parts[0].length === 2 &&
      parts[1].length === 2 &&
      parts[2].length === 4
    ) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return dateStr;
  };

  const isValidDate = (dateStr: string): boolean => {
    if (!dateStr) return false;
    const parts = dateStr.split("/");
    if (
      parts.length !== 3 ||
      parts[0].length !== 2 ||
      parts[1].length !== 2 ||
      parts[2].length !== 4
    ) {
      return false;
    }
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const year = parseInt(parts[2], 10);
    if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1900 || year > 2100) {
      return false;
    }
    const date = new Date(year, month - 1, day);
    return (
      date.getDate() === day && date.getMonth() === month - 1 && date.getFullYear() === year
    );
  };

  const tipoAtual = tiposTabela.find((t) => t.value === tipoSelecionado);
  const IconeTipo = tipoAtual?.icon || FileSpreadsheet;
  const tipoMatMedConvenio: TipoTabelaMatMedConvenio =
    ((convenioSelecionado as any)?.tipoTabelaMatMed as TipoTabelaMatMedConvenio) || "hibrida";

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-3xl font-bold">Tabelas de Preços</h1>
            <p className="text-muted-foreground">
              Gerencie tabelas próprias dos convênios (Diárias, Taxas, Procedimentos, Mat/Med) e a
              Base Global Safatle (Brasíndice por UF/ICMS &amp; Simpro)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-lg border bg-muted p-1 gap-1">
              <Button
                type="button"
                variant={modoVisao === "convenio" ? "default" : "ghost"}
                size="sm"
                onClick={() => setModoVisao("convenio")}
              >
                Tabelas por Convênio
              </Button>
              <Button
                type="button"
                variant={modoVisao === "catalogo" ? "default" : "ghost"}
                size="sm"
                onClick={() => setModoVisao("catalogo")}
              >
                Base Global (Brasíndice / Simpro)
              </Button>
              <Button
                type="button"
                variant={modoVisao === "bases" ? "default" : "ghost"}
                size="sm"
                onClick={() => setModoVisao("bases")}
              >
                Cadastro Base MAT/MED
              </Button>
              <Button
                type="button"
                variant={modoVisao === "edicoes" ? "default" : "ghost"}
                size="sm"
                onClick={() => setModoVisao("edicoes")}
              >
                Edições Reutilizáveis
              </Button>
            </div>
            {modoVisao === "convenio" && (
              <>
                <Button
                  variant="outline"
                  onClick={() => setHistoryDialogOpen(true)}
                  disabled={!convenioId}
                >
                  <History className="h-4 w-4 mr-2" />
                  Histórico
                </Button>
                <Button variant="outline" onClick={() => refetch()} disabled={!convenioId}>
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Atualizar
                </Button>
              </>
            )}
          </div>
        </div>

        {modoVisao === "catalogo" ? (
          <CatalogoBrasindiceSimproSection />
        ) : modoVisao === "bases" ? (
          <CadastroBasesMatMedSection />
        ) : modoVisao === "edicoes" ? (
          <EdicoesTabelaPrecoSection estabelecimentoId={estabelecimentoAtual?.id} />
        ) : (
          <>
            {/* Seletor de Convênio + Parametrização de Tipo de Tabela */}
            <Card>
              <CardHeader>
                <CardTitle>Selecione o Convênio</CardTitle>
                <CardDescription>
                  Escolha o convênio e defina se ele utiliza Tabela Própria ou a Base Global
                  Brasíndice/Simpro para Materiais e Medicamentos
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                  <div className="lg:col-span-5 space-y-1.5">
                    <Label>Convênio</Label>
                    <Select
                      value={convenioId?.toString() || ""}
                      onValueChange={(v) => {
                        setConvenioId(v ? parseInt(v) : undefined);
                        setPage(1);
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Selecione um convênio..." />
                      </SelectTrigger>
                      <SelectContent>
                        {convenios?.map((conv: any) => (
                          <SelectItem key={conv.id} value={conv.id.toString()}>
                            {conv.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {convenioSelecionado && (
                    <>
                      <div className="lg:col-span-4 space-y-1.5">
                        <Label className="flex items-center gap-1.5">
                          <Database className="h-3.5 w-3.5 text-primary" />
                          Tipo de Tabela Mat/Med do Convênio
                        </Label>
                        <Select
                          value={tipoMatMedConvenio}
                          onValueChange={(novoTipo) => {
                            atualizarConvenioMutation.mutate({
                              id: convenioSelecionado.id,
                              tipoTabelaMatMed: novoTipo as TipoTabelaMatMedConvenio,
                            });
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="hibrida">
                              Híbrida (Tabela Própria + Brasíndice/Simpro)
                            </SelectItem>
                            <SelectItem value="brasindice_simpro">
                              Brasíndice + Simpro (Base Global + % Contrato)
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

                      <div className="lg:col-span-3 space-y-1.5">
                        <Label>Categoria Hospital (Ex: IPASGO)</Label>
                        <Select
                          value={
                            (convenioSelecionado as any)?.categoriaHospitalPadrao || "nenhuma"
                          }
                          onValueChange={(cat) => {
                            atualizarConvenioMutation.mutate({
                              id: convenioSelecionado.id,
                              categoriaHospitalPadrao: cat === "nenhuma" ? null : cat,
                            });
                          }}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="nenhuma">Padrão / Sem categoria</SelectItem>
                            <SelectItem value="A">Categoria A</SelectItem>
                            <SelectItem value="B">Categoria B</SelectItem>
                            <SelectItem value="C">Categoria C</SelectItem>
                            <SelectItem value="D">Categoria D</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  )}
                </div>

                {convenioSelecionado && tipoMatMedConvenio !== "tabela_propria" && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/20 px-4 py-3 text-xs">
                    <div>
                      <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                        Regra ativa ({LABELS_TIPO_MAT_MED[tipoMatMedConvenio]}):
                      </span>{" "}
                      <span className="text-muted-foreground">
                        Diárias, Taxas e Procedimentos são lidos das abas próprias abaixo. Os
                        itens de Mat/Med utilizam a Base Global Safatle da UF{" "}
                        <strong>{((estabelecimentoAtual as any)?.uf || "GO").toUpperCase()}</strong>{" "}
                        combinada com os percentuais (<code>%</code>) do Contrato deste hospital.
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="shrink-0 gap-1.5"
                      onClick={() => setModoVisao("catalogo")}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Ver Base Global
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {convenioId && (
              <>
                {/* Cards de Contagem por Tipo */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {tiposTabela.map((tipo) => {
                    const Icon = tipo.icon;
                    const count = contagem?.[tipo.value as keyof typeof contagem] || 0;
                    const isSelected = tipoSelecionado === tipo.value;
                    return (
                      <Card
                        key={tipo.value}
                        className={`cursor-pointer transition-all hover:shadow-md ${
                          isSelected ? "ring-2 ring-primary" : ""
                        }`}
                        onClick={() => {
                          setTipoSelecionado(tipo.value as TipoTabela);
                          setPage(1);
                        }}
                      >
                        <CardContent className="pt-6">
                          <div className="flex items-center gap-3">
                            <div
                              className={`p-2 rounded-lg ${
                                isSelected ? "bg-primary text-primary-foreground" : "bg-muted"
                              }`}
                            >
                              <Icon className="h-5 w-5" />
                            </div>
                            <div>
                              <p className="text-sm text-muted-foreground">{tipo.label}</p>
                              <p className="text-2xl font-bold">
                                {Number(count).toLocaleString("pt-BR")}
                              </p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>

                {/* Painel Unimed só quando o convênio é Unimed */}
                {tipoSelecionado === "procedimentos" && ehConvenioUnimed && (
                  <Card>
                    <CardHeader>
                      <CardTitle>Fonte da tabela de procedimentos Unimed</CardTitle>
                      <CardDescription>
                        Selecione a fonte para filtrar ou importe o lote consolidado de 4 planilhas
                        da Unimed.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div className="mb-5 rounded-lg border border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/20">
                        <div className="mb-3 flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-sm">
                              Ordem recomendada para importar a Unimed
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Clique em uma etapa para visualizar ou importe os 4 arquivos juntos.
                            </p>
                          </div>
                          <Badge variant="secondary" className="shrink-0">
                            Etapa {etapaImportacaoAtual?.etapa || 1} de 4
                          </Badge>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                          {ordemImportacaoUnimed.map((etapa) => {
                            const selecionada = etapa.fonte === procedimentoFonte;
                            return (
                              <button
                                key={etapa.fonte}
                                type="button"
                                onClick={() => {
                                  setProcedimentoFonte(etapa.fonte);
                                  setPage(1);
                                }}
                                className={`rounded-md border p-3 text-left transition-colors ${
                                  selecionada
                                    ? "border-primary bg-background shadow-sm"
                                    : "border-transparent bg-background/60 hover:border-primary/40"
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                                      selecionada
                                        ? "bg-primary text-primary-foreground"
                                        : "bg-muted text-muted-foreground"
                                    }`}
                                  >
                                    {etapa.etapa}
                                  </span>
                                  <span className="text-xs font-semibold leading-tight">
                                    {
                                      procedimentoFontes.find((f) => f.value === etapa.fonte)
                                        ?.label
                                    }
                                  </span>
                                </div>
                                <p
                                  className="mt-2 truncate text-[11px] text-muted-foreground"
                                  title={etapa.arquivo}
                                >
                                  {etapa.arquivo}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Tabela de Itens */}
                <Card>
                  <CardHeader>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <IconeTipo className="h-6 w-6 text-primary" />
                        <div>
                          <CardTitle>{tipoAtual?.label}</CardTitle>
                          <CardDescription>{tipoAtual?.description}</CardDescription>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {tipoSelecionado === "procedimentos" && ehConvenioUnimed && (
                          <Button
                            variant="outline"
                            onClick={() => setExportDbfDialogOpen(true)}
                            disabled={
                              !convenioId ||
                              !estabelecimentoAtual?.id ||
                              isLoadingExportDbfOpcoes ||
                              exportarUnimedDbfMutation.isPending
                            }
                          >
                            <Download className="h-4 w-4 mr-2" />
                            Exportar DBF
                          </Button>
                        )}
                        <Button variant="outline" onClick={() => setImportDialogOpen(true)}>
                          <Upload className="h-4 w-4 mr-2" />
                          Importar Planilha
                        </Button>
                        <Button
                          onClick={() => {
                            resetForm();
                            setDialogOpen(true);
                          }}
                        >
                          <Plus className="h-4 w-4 mr-2" />
                          Novo Item
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {/* Busca */}
                    <div className="flex gap-4 mb-4">
                      <div className="relative flex-1 max-w-md">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Buscar por código TUSS, código próprio ou descrição..."
                          value={searchTerm}
                          onChange={(e) => {
                            setSearchTerm(e.target.value);
                            setPage(1);
                          }}
                          className="pl-10"
                        />
                      </div>
                    </div>

                    {/* Tabela */}
                    {isLoading ? (
                      <div className="text-center py-8 text-muted-foreground">Carregando...</div>
                    ) : !tabelasData?.items.length ? (
                      <div className="text-center py-8 text-muted-foreground">
                        Nenhum item cadastrado nesta aba. Clique em &quot;Importar Planilha&quot;
                        (suporta IPASGO, Vivacom, Excel, CSV ou DBF) ou &quot;Novo Item&quot;.
                      </div>
                    ) : (
                      <>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Código</TableHead>
                              <TableHead>Descrição</TableHead>
                              {tipoSelecionado === "procedimentos" && (
                                <TableHead>Porte / Detalhes</TableHead>
                              )}
                              <TableHead className="text-right">Valor</TableHead>
                              <TableHead>Unidade</TableHead>
                              <TableHead>Vigência Início</TableHead>
                              <TableHead className="text-right">Ações</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {tabelasData.items.map((item: any) => (
                              <TableRow key={item.id}>
                                <TableCell className="font-mono">
                                  <div className="font-semibold">{item.codigo}</div>
                                  {item.codigoAlternativo && (
                                    <div className="text-[11px] text-muted-foreground">
                                      Próprio: {item.codigoAlternativo}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <div>{item.nome}</div>
                                  {item.observacao && (
                                    <div className="text-xs text-muted-foreground">
                                      {item.observacao}
                                    </div>
                                  )}
                                </TableCell>
                                {tipoSelecionado === "procedimentos" && (
                                  <TableCell>
                                    <Badge variant="outline">
                                      {procedimentoFontes.find(
                                        (fonte) => fonte.value === item.procedimentoFonte,
                                      )?.label || "Tabela Convênio"}
                                    </Badge>
                                    {(item.porte ||
                                      item.numeroAuxiliares ||
                                      item.valorPorteAnestesico) && (
                                      <div className="mt-1 text-xs text-muted-foreground">
                                        {item.porte ? `Porte: ${item.porte}` : ""}
                                        {item.porte && item.numeroAuxiliares ? " · " : ""}
                                        {item.numeroAuxiliares
                                          ? `Aux: ${item.numeroAuxiliares}`
                                          : ""}
                                        {item.valorPorteAnestesico
                                          ? ` · Anest.: ${formatCurrency(item.valorPorteAnestesico)}`
                                          : ""}
                                      </div>
                                    )}
                                  </TableCell>
                                )}
                                <TableCell className="text-right font-medium">
                                  {formatCurrency(item.valor)}
                                </TableCell>
                                <TableCell>{item.unidade || "-"}</TableCell>
                                <TableCell>{formatDateBR(item.vigenciaInicio)}</TableCell>
                                <TableCell className="text-right">
                                  <div className="flex justify-end gap-2">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleEdit(item)}
                                      title="Editar"
                                    >
                                      <Pencil className="h-4 w-4" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setSelectedItemForHistory(item.id);
                                        setHistoryDialogOpen(true);
                                      }}
                                      title="Histórico de alterações"
                                    >
                                      <History className="h-4 w-4 text-blue-500" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        if (confirm("Deseja excluir este item?")) {
                                          deleteMutation.mutate({ id: item.id });
                                        }
                                      }}
                                      title="Excluir"
                                    >
                                      <Trash2 className="h-4 w-4 text-destructive" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>

                        {/* Paginação */}
                        <div className="flex flex-col sm:flex-row items-center justify-between mt-4 gap-2">
                          <p className="text-sm text-muted-foreground">
                            Mostrando {tabelasData.items.length} de{" "}
                            {tabelasData.total.toLocaleString("pt-BR")} itens
                          </p>
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={page === 1}
                              onClick={() => setPage((p) => p - 1)}
                            >
                              Anterior
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={tabelasData.items.length < 50}
                              onClick={() => setPage((p) => p + 1)}
                            >
                              Próximo
                            </Button>
                          </div>
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              </>
            )}

            {/* Dialog de Criar/Editar Item */}
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{editingItem ? "Editar Item" : "Novo Item"}</DialogTitle>
                  <DialogDescription>
                    {editingItem
                      ? "Atualize os dados do item na tabela do convênio"
                      : "Preencha os dados do novo item"}
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="codigo">Código Principal / TUSS *</Label>
                      <Input
                        id="codigo"
                        value={formCodigo}
                        onChange={(e) => setFormCodigo(e.target.value)}
                        placeholder="Ex: 60000635"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="codigoAlt">Código Próprio (opcional)</Label>
                      <Input
                        id="codigoAlt"
                        value={formCodigoAlternativo}
                        onChange={(e) => setFormCodigoAlternativo(e.target.value)}
                        placeholder="Ex: 101001 (IPASGO)"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="nome">Descrição *</Label>
                    <Input
                      id="nome"
                      value={formNome}
                      onChange={(e) => setFormNome(e.target.value)}
                      placeholder="Ex: Diária de Apartamento Standard"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="valor">Valor (R$) *</Label>
                      <Input
                        id="valor"
                        value={formValor}
                        onChange={(e) => setFormValor(e.target.value)}
                        placeholder="Ex: 350.00"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="vigenciaInicio">Vigência Início * (DD/MM/AAAA)</Label>
                      <Input
                        id="vigenciaInicio"
                        type="text"
                        value={formVigenciaInicio}
                        onChange={(e) => setFormVigenciaInicio(formatDateInput(e.target.value))}
                        placeholder="Ex: 01/09/2026"
                        maxLength={10}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="unidade">Unidade</Label>
                      <Input
                        id="unidade"
                        value={formUnidade}
                        onChange={(e) => setFormUnidade(e.target.value)}
                        placeholder="Ex: DIA, UN, AMP"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="observacao">Observação</Label>
                      <Input
                        id="observacao"
                        value={formObservacao}
                        onChange={(e) => setFormObservacao(e.target.value)}
                        placeholder="Ex: IPASGO Cat. A"
                      />
                    </div>
                  </div>
                  {!editingItem && (
                    <div className="space-y-2">
                      <Label htmlFor="estabelecimento">Estabelecimento</Label>
                      <Select
                        value={formEstabelecimentoId?.toString() || "global"}
                        onValueChange={(value) =>
                          setFormEstabelecimentoId(
                            value === "global" ? undefined : parseInt(value),
                          )
                        }
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione um estabelecimento" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="global">Global (todos os estabelecimentos)</SelectItem>
                          {estabelecimentos?.map((est) => (
                            <SelectItem key={est.id} value={est.id.toString()}>
                              {est.nome}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDialogOpen(false)}>
                    Cancelar
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={createMutation.isPending || updateMutation.isPending}
                  >
                    {editingItem ? "Atualizar" : "Criar"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Dialog de Importação por Modelo de Convênio */}
            <Dialog
              open={importDialogOpen}
              onOpenChange={(open) => {
                if (!open && importProgress) return;
                setImportDialogOpen(open);
                if (!open) {
                  setImportFiles([]);
                  setImportConfirmarMultiplasVigencias(false);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                } else {
                  aplicarConfiguracaoModelo(
                    sugerirModeloImportadorPorConvenio(convenioSelecionado),
                  );
                }
              }}
            >
              <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>
                    Importar Tabela de {tipoAtual?.label} — {convenioSelecionado?.nome}
                  </DialogTitle>
                  <DialogDescription>
                    Escolha o <strong>Modelo de Importador</strong> correspondente ao convênio para
                    aplicar as regras corretas de layout, vigências e atualização incremental.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-2">
                  {/* Seletor de Modelo de Importador por Convênio */}
                  <div className="rounded-lg border bg-muted/25 p-3 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <Label className="text-xs font-semibold flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-primary" />
                          Modelo de Importador do Convênio
                        </Label>
                        <p className="text-[11px] text-muted-foreground">
                          Sugerido automaticamente pelo convênio selecionado; cada modelo valida o
                          layout esperado.
                        </p>
                      </div>
                      <Select
                        value={importModelo}
                        onValueChange={(v) =>
                          aplicarConfiguracaoModelo(v as ModeloImportadorTabela)
                        }
                      >
                        <SelectTrigger className="h-8 w-full sm:w-[230px] text-xs bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LISTA_MODELOS_IMPORTADOR.map((mod) => (
                            <SelectItem key={mod.id} value={mod.id}>
                              {mod.nome}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background/80 border px-2.5 py-2 text-[11px] text-muted-foreground">
                      <span>{definicaoModeloAtual.instrucoesPorTipo[tipoSelecionado]}</span>
                      {importModelo === "padrao_safatle" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px] shrink-0"
                          onClick={handleBaixarModeloPadrao}
                        >
                          <Download className="h-3 w-3 mr-1" />
                          Baixar modelo (.csv)
                        </Button>
                      )}
                    </div>
                  </div>

                  {tipoSelecionado === "procedimentos" && importModelo === "unimed" && (
                    <div className="flex items-center justify-between rounded-lg border bg-muted/40 p-2.5 text-xs">
                      <span className="font-medium">Modo de importação Unimed:</span>
                      <div className="inline-flex rounded-md border bg-background p-0.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={modoImportProcedimento === "unimed_lote" ? "default" : "ghost"}
                          className="h-7 text-xs"
                          onClick={() => {
                            setModoImportProcedimento("unimed_lote");
                            setImportFiles([]);
                          }}
                        >
                          Lote Unimed (4 arquivos)
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={modoImportProcedimento === "padrao" ? "default" : "ghost"}
                          className="h-7 text-xs"
                          onClick={() => {
                            setModoImportProcedimento("padrao");
                            setImportFiles([]);
                          }}
                        >
                          Planilha Única (1 arquivo)
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label>
                      {usarModoUnimedLote
                        ? "Arquivos da Unimed (selecione os 4 arquivos)"
                        : `Arquivo da Tabela (${definicaoModeloAtual.formatosAceitos})`}
                    </Label>
                    <Input
                      type="file"
                      accept=".xlsx,.xls,.csv,.dbf"
                      multiple={usarModoUnimedLote}
                      ref={fileInputRef}
                      onChange={(e) => {
                        handleImportFileChange(Array.from(e.target.files || []));
                        e.currentTarget.value = "";
                      }}
                    />

                    {usarModoUnimedLote ? (
                      <div className="space-y-1.5 rounded-md border bg-muted/30 p-3">
                        <p className="mb-2 text-xs font-semibold">
                          {fontesSelecionadas.length} de 4 etapas selecionadas
                        </p>
                        {ordemImportacaoUnimed.map((etapa) => {
                          const arquivo = importFiles.find(
                            (file) => detectarFontePorNome(file.name) === etapa.fonte,
                          );
                          return (
                            <div key={etapa.fonte} className="flex items-center gap-2 text-xs">
                              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted font-semibold">
                                {etapa.etapa}
                              </span>
                              <span
                                className={arquivo ? "text-foreground" : "text-muted-foreground"}
                              >
                                {arquivo ? arquivo.name : `${etapa.arquivo} — não selecionado`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : importFiles[0] ? (
                      <p className="text-xs text-muted-foreground">
                        Arquivo selecionado: <strong>{importFiles[0].name}</strong>
                      </p>
                    ) : null}
                  </div>

                  {/* Opções específicas do modelo selecionado (planilhas de 1 arquivo) */}
                  {!usarModoUnimedLote && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border bg-muted/20 p-3">
                      <div className="space-y-1">
                        <Label className="text-xs">
                          {importModoVigencia === "unificar_padrao"
                            ? "Vigência Única Aplicada a Todos os Itens *"
                            : "Vigência Padrão (fallback se linha vier vazia)"}
                        </Label>
                        <Input
                          type="date"
                          value={importVigenciaPadrao}
                          onChange={(e) => setImportVigenciaPadrao(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <Label className="text-xs">Modo de Atualização</Label>
                        <Select
                          value={importModoAtualizacao}
                          onValueChange={(v) =>
                            setImportModoAtualizacao(v as ModoAtualizacaoImportacao)
                          }
                        >
                          <SelectTrigger className="h-8 text-xs bg-background">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="incremental">
                              Incremental / Mensal (ignora inalterados, preserva histórico)
                            </SelectItem>
                            <SelectItem value="padrao">
                              Carga Padrão (publica lote completo da vigência)
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {(importModelo === "ipasgo" || previewData?.requerCategoriaIpasgo) &&
                        (tipoSelecionado === "diarias" || tipoSelecionado === "taxas") && (
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-primary">
                              Categoria do Hospital (IPASGO) *
                            </Label>
                            <Select
                              value={importCategoriaIpasgo}
                              onValueChange={(v) =>
                                setImportCategoriaIpasgo(v as "A" | "B" | "C" | "D")
                              }
                            >
                              <SelectTrigger className="h-8 text-xs bg-background">
                                <SelectValue placeholder="Confirme a categoria" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="A">Categoria A</SelectItem>
                                <SelectItem value="B">Categoria B</SelectItem>
                                <SelectItem value="C">Categoria C</SelectItem>
                                <SelectItem value="D">Categoria D</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                      {(importModelo === "ipasgo" || previewData?.possuiModalidadeIpasgo) &&
                        tipoSelecionado === "procedimentos" && (
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-primary">
                              Modalidade TGE (IPASGO) *
                            </Label>
                            <Select
                              value={importModalidadeIpasgo}
                              onValueChange={(v) =>
                                setImportModalidadeIpasgo(
                                  v as "internacao" | "ambulatorial",
                                )
                              }
                            >
                              <SelectTrigger className="h-8 text-xs bg-background">
                                <SelectValue placeholder="Confirme a modalidade" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="internacao">Somente Valor Internação</SelectItem>
                                <SelectItem value="ambulatorial">
                                  Somente Valor Ambulatorial
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        )}

                      {(tipoSelecionado === "diarias" || tipoSelecionado === "taxas") && (
                        <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                          <input
                            type="checkbox"
                            id="separarDiariasTaxas"
                            checked={importSepararDiariasTaxas}
                            onChange={(e) => setImportSepararDiariasTaxas(e.target.checked)}
                            className="rounded"
                          />
                          <Label htmlFor="separarDiariasTaxas" className="text-xs cursor-pointer">
                            Separar automaticamente <strong>Diárias</strong> e{" "}
                            <strong>Taxas</strong> quando vierem na mesma planilha
                          </Label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Card de Pré-visualização Automática */}
                  {!usarModoUnimedLote && previewPending && (
                    <div className="rounded-lg border p-3 text-xs text-muted-foreground flex items-center gap-2">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      Analisando estrutura da planilha e comparando com preços ativos...
                    </div>
                  )}

                  {!usarModoUnimedLote && previewError && !previewPending && (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold">Não foi possível validar a planilha</p>
                          <p className="mt-0.5">{previewError}</p>
                        </div>
                      </div>
                      {importModoVigencia === "unificar_padrao" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px] shrink-0 bg-background text-foreground"
                          onClick={() => setImportModoVigencia("multiplas_planilha")}
                        >
                          Usar datas da planilha
                        </Button>
                      )}
                    </div>
                  )}

                  {!usarModoUnimedLote && previewData && (
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <Sparkles className="h-4 w-4 text-primary" />
                          <span>{previewData.layoutDescricao}</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant="secondary" className="text-[11px]">
                            Aba: {previewData.abaUtilizada} (linha {previewData.linhaCabecalho})
                          </Badge>
                          <Badge variant="default" className="text-[11px]">
                            {previewData.totalValidos.toLocaleString("pt-BR")} itens válidos
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 text-xs">
                        {previewData.contagemPorTipo.diarias > 0 && (
                          <Badge variant="outline">
                            Diárias: {previewData.contagemPorTipo.diarias.toLocaleString("pt-BR")}
                          </Badge>
                        )}
                        {previewData.contagemPorTipo.taxas > 0 && (
                          <Badge variant="outline">
                            Taxas: {previewData.contagemPorTipo.taxas.toLocaleString("pt-BR")}
                          </Badge>
                        )}
                        {previewData.contagemPorTipo.procedimentos > 0 && (
                          <Badge variant="outline">
                            Procedimentos:{" "}
                            {previewData.contagemPorTipo.procedimentos.toLocaleString("pt-BR")}
                          </Badge>
                        )}
                        {previewData.contagemPorTipo.mat_med > 0 && (
                          <Badge variant="outline">
                            Mat/Med: {previewData.contagemPorTipo.mat_med.toLocaleString("pt-BR")}
                          </Badge>
                        )}
                      </div>

                      {/* Resumo das vigências detectadas */}
                      {Array.isArray(previewData.vigenciasDetectadas) &&
                        previewData.vigenciasDetectadas.length > 0 && (
                          <div className="rounded-md border bg-background p-2.5 space-y-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold flex items-center gap-1.5">
                                <CalendarDays className="h-3.5 w-3.5 text-primary" />
                                {previewData.vigenciasDetectadas.length === 1
                                  ? "Vigência detectada na planilha:"
                                  : `${previewData.vigenciasDetectadas.length} vigências detectadas na planilha:`}
                              </span>
                              {importModoVigencia === "unificar_padrao" && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 px-2 text-[11px]"
                                  onClick={() => setImportModoVigencia("multiplas_planilha")}
                                >
                                  Voltar para datas da planilha
                                </Button>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {previewData.vigenciasDetectadas.slice(0, 12).map((vig: any) => (
                                <Badge key={vig.data} variant="secondary" className="text-[11px] font-mono">
                                  {formatDateBR(vig.data)} ({vig.quantidade.toLocaleString("pt-BR")})
                                </Badge>
                              ))}
                              {previewData.vigenciasDetectadas.length > 12 && (
                                <Badge variant="outline" className="text-[11px]">
                                  +{previewData.vigenciasDetectadas.length - 12} data(s)
                                </Badge>
                              )}
                            </div>

                            {/* Controle explícito quando há múltiplas vigências */}
                            {previewData.possuiMultiplasVigencias && (
                              <div className="rounded-md border border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 space-y-2">
                                <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                                  Esta planilha possui itens com datas de vigência diferentes. Como
                                  deseja publicar?
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={
                                      importModoVigencia !== "unificar_padrao"
                                        ? "default"
                                        : "outline"
                                    }
                                    className="h-7 text-[11px]"
                                    onClick={() => setImportModoVigencia("multiplas_planilha")}
                                  >
                                    Manter as {previewData.vigenciasDetectadas.length} datas da
                                    planilha
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={
                                      importModoVigencia === "unificar_padrao"
                                        ? "default"
                                        : "outline"
                                    }
                                    className="h-7 text-[11px]"
                                    onClick={() => setImportModoVigencia("unificar_padrao")}
                                  >
                                    Unificar tudo na Vigência Padrão
                                  </Button>
                                </div>

                                {importModoVigencia !== "unificar_padrao" && (
                                  <label className="flex items-start gap-2 pt-1 cursor-pointer text-[11px] text-amber-950 dark:text-amber-100">
                                    <input
                                      type="checkbox"
                                      checked={importConfirmarMultiplasVigencias}
                                      onChange={(e) => {
                                        if (snapshotAtual && previewAtual(snapshotAtual)) {
                                          previewConsentRef.current = e.target.checked
                                            ? { fingerprint: snapshotAtual.fingerprint, sequence: snapshotAtual.sequence }
                                            : null;
                                          setImportConfirmarMultiplasVigencias(e.target.checked);
                                        }
                                      }}
                                      className="rounded mt-0.5"
                                    />
                                    <span>
                                      <strong>Confirmo explicitamente</strong> a publicação das{" "}
                                      <strong>{previewData.vigenciasDetectadas.length} datas</strong>{" "}
                                      de vigência listadas acima (o histórico de cada item será
                                      preservado).
                                    </span>
                                  </label>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                      {/* Resumo Delta (comparação com tabela ativa do hospital) */}
                      {previewData.resumoDelta && (
                        <div className="rounded-md border bg-background p-2.5 space-y-2 text-xs">
                          <div className="font-semibold flex items-center gap-1.5">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            Comparação com a tabela atual ({estabelecimentoAtual?.nome || "Hospital"}):
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="outline" className="border-emerald-400 text-emerald-700 dark:text-emerald-300 text-[11px]">
                              Novos: {previewData.resumoDelta.novos.toLocaleString("pt-BR")}
                            </Badge>
                            <Badge variant="outline" className="border-blue-400 text-blue-700 dark:text-blue-300 text-[11px]">
                              Reajustes (nova vigência):{" "}
                              {previewData.resumoDelta.reajustes.toLocaleString("pt-BR")}
                            </Badge>
                            {previewData.resumoDelta.inalterados > 0 && (
                              <Badge variant="secondary" className="text-[11px]">
                                Sem alteração (mantidos):{" "}
                                {previewData.resumoDelta.inalterados.toLocaleString("pt-BR")}
                              </Badge>
                            )}
                            {previewData.resumoDelta.divergentesMesmaVigencia > 0 && (
                              <Badge variant="outline" className="border-amber-400 text-amber-700 dark:text-amber-300 text-[11px]">
                                Divergentes na mesma data:{" "}
                                {previewData.resumoDelta.divergentesMesmaVigencia.toLocaleString(
                                  "pt-BR",
                                )}
                              </Badge>
                            )}
                            {previewData.resumoDelta.conflitosRetroativos > 0 && (
                              <Badge variant="destructive" className="text-[11px]">
                                Conflitos retroativos:{" "}
                                {previewData.resumoDelta.conflitosRetroativos.toLocaleString("pt-BR")}
                              </Badge>
                            )}
                          </div>

                          {previewData.resumoDelta.novos === 0 &&
                            previewData.resumoDelta.reajustes === 0 &&
                            previewData.resumoDelta.divergentesMesmaVigencia === 0 &&
                            previewData.resumoDelta.conflitosRetroativos === 0 &&
                            previewData.resumoDelta.inalterados > 0 && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                                Todos os itens desta planilha já estão ativos com a mesma vigência
                                e valor — nenhuma gravação necessária.
                              </p>
                            )}

                          {previewData.resumoDelta.amostraDivergentes?.length > 0 && (
                            <div className="rounded border border-amber-300/60 bg-amber-50/50 dark:bg-amber-950/20 p-2 space-y-1">
                              <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200">
                                Itens com valor/tipo divergente na mesma vigência (marque a opção
                                abaixo para atualizar):
                              </p>
                              <ul className="text-[11px] font-mono space-y-0.5 text-muted-foreground">
                                {previewData.resumoDelta.amostraDivergentes
                                  .slice(0, 4)
                                  .map((d: any, i: number) => (
                                    <li key={i}>
                                      {d.codigo} ({formatDateBR(d.vigencia)}):{" "}
                                      {formatCurrency(d.valorAtual)} → {formatCurrency(d.valorNovo)}
                                    </li>
                                  ))}
                              </ul>
                            </div>
                          )}

                          {previewData.resumoDelta.amostraRetroativos?.length > 0 && (
                            <div className="rounded border border-destructive/40 bg-destructive/10 p-2 space-y-1 text-destructive">
                              <p className="text-[11px] font-semibold">
                                Bloqueio retroativo: já existe vigência mais recente ativa para
                                estes códigos:
                              </p>
                              <ul className="text-[11px] font-mono space-y-0.5">
                                {previewData.resumoDelta.amostraRetroativos
                                  .slice(0, 4)
                                  .map((c: any, i: number) => (
                                    <li key={i}>
                                      {c.codigo}: planilha {formatDateBR(c.vigenciaPlanilha)} &lt;
                                      banco {formatDateBR(c.vigenciaMaisRecenteBanco)}
                                    </li>
                                  ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Alertas de duplicidade ou colisão no arquivo */}
                      {(previewData.duplicadosNaMesmaVigencia?.length > 0 ||
                        previewData.colisoesAliasNoStaging?.length > 0 ||
                        previewData.erros?.length > 0) && (
                        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] text-destructive space-y-1">
                          <p className="font-semibold flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Ajustes necessários na planilha antes de publicar:
                          </p>
                          {previewData.duplicadosNaMesmaVigencia?.slice(0, 4).map((d: any, i: number) => (
                            <p key={`dup-${i}`} className="font-mono">
                              Código duplicado na mesma vigência: {d.codigo} em{" "}
                              {formatDateBR(d.vigencia)} ({d.ocorrencias}x)
                            </p>
                          ))}
                          {previewData.colisoesAliasNoStaging?.slice(0, 3).map((c: any, i: number) => (
                            <p key={`col-${i}`} className="font-mono">
                              Colisão de alias {c.alias} entre códigos: {c.codigos.join(", ")}
                            </p>
                          ))}
                          {previewData.erros?.slice(0, 3).map((err: string, i: number) => (
                            <p key={`err-${i}`}>{err}</p>
                          ))}
                        </div>
                      )}

                      {previewData.amostra?.length > 0 && (
                        <div className="rounded border bg-background overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="h-7 text-[11px]">Tipo</TableHead>
                                <TableHead className="h-7 text-[11px]">Código</TableHead>
                                <TableHead className="h-7 text-[11px]">Descrição</TableHead>
                                <TableHead className="h-7 text-[11px]">Vigência</TableHead>
                                <TableHead className="h-7 text-[11px] text-right">Valor</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {previewData.amostra.slice(0, 5).map((am: any, idx: number) => (
                                <TableRow key={idx}>
                                  <TableCell className="py-1 text-[11px]">{am.tipo}</TableCell>
                                  <TableCell className="py-1 font-mono text-[11px]">
                                    {am.codigo}
                                    {am.codigoAlternativo ? ` (${am.codigoAlternativo})` : ""}
                                  </TableCell>
                                  <TableCell className="py-1 text-[11px] max-w-[200px] truncate">
                                    {am.nome}
                                  </TableCell>
                                  <TableCell className="py-1 font-mono text-[11px]">
                                    {am.vigenciaInicio ? formatDateBR(am.vigenciaInicio) : "—"}
                                  </TableCell>
                                  <TableCell className="py-1 text-[11px] text-right font-mono">
                                    {formatCurrency(am.valor)}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  )}

                  {importProgress && (
                    <p className="text-sm font-medium text-primary">
                      Importando {importProgress.current}/{importProgress.total}:{" "}
                      {importProgress.name}
                    </p>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="substituir"
                      checked={importSubstituir}
                      onChange={(e) => setImportSubstituir(e.target.checked)}
                      className="rounded"
                    />
                    <Label htmlFor="substituir" className="text-xs sm:text-sm cursor-pointer">
                      {!usarModoUnimedLote && importModoAtualizacao === "incremental"
                        ? "Atualizar itens com valor/tipo divergente na mesma data de vigência (mantém vigências anteriores no histórico)"
                        : "Substituir itens anteriores desta mesma vigência para este hospital e convênio (preserva vigências anteriores)"}
                    </Label>
                  </div>
                </div>

                {(() => {
                  return (
                    <DialogFooter>
                      <Button variant="outline" disabled={!!importProgress} onClick={() => setImportDialogOpen(false)}>
                        Cancelar
                      </Button>
                      <Button
                        onClick={handleImport}
                        disabled={
                          !convenioId || !estabelecimentoAtual?.id ||
                          !importFiles.length ||
                          (usarModoUnimedLote && !etapasUnimedCompletas) ||
                          previewPending ||
                          bloqueioPreview ||
                          faltaConfirmarMultiplas ||
                          semAlteracoesPendentes ||
                          importMutation.isPending ||
                          importLoteMutation.isPending ||
                          !!importProgress
                        }
                      >
                        {importProgress
                          ? "Importando..."
                          : usarModoUnimedLote
                            ? etapasUnimedCompletas
                              ? "Importar Lote Unimed"
                              : "Selecione os 4 arquivos"
                            : semAlteracoesPendentes
                              ? "Sem Alterações Pendentes"
                              : "Confirmar Importação"}
                      </Button>
                    </DialogFooter>
                  );
                })()}
              </DialogContent>
            </Dialog>

            {/* Dialog de Exportação DBF Unimed */}
            <Dialog open={exportDbfDialogOpen} onOpenChange={setExportDbfDialogOpen}>
              <DialogContent className="max-w-lg">
                <DialogHeader>
                  <DialogTitle>Exportar DBF Unimed</DialogTitle>
                  <DialogDescription>
                    Selecione a vigência e o tipo de beneficiário para gerar o arquivo no layout
                    UnimedRedePadrao.DBF.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-2">
                    <Label>Vigência</Label>
                    <Select value={exportDbfVigencia} onValueChange={setExportDbfVigencia}>
                      <SelectTrigger>
                        <SelectValue
                          placeholder={
                            isLoadingExportDbfOpcoes
                              ? "Carregando vigências..."
                              : "Selecione a vigência"
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {exportDbfOpcoes?.vigencias.map((vigencia) => (
                          <SelectItem key={vigencia} value={vigencia}>
                            {vigencia}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Tipo de Beneficiário</Label>
                    <Select
                      value={exportDbfTipoBeneficiario}
                      onValueChange={setExportDbfTipoBeneficiario}
                    >
                      <SelectTrigger>
                        <SelectValue
                          placeholder={
                            isLoadingExportDbfOpcoes
                              ? "Carregando beneficiários..."
                              : "Selecione o beneficiário"
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {exportDbfOpcoes?.tiposBeneficiarios.map((tipoBeneficiario) => (
                          <SelectItem key={tipoBeneficiario} value={tipoBeneficiario}>
                            {tipoBeneficiario}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setExportDbfDialogOpen(false)}
                    disabled={exportarUnimedDbfMutation.isPending}
                  >
                    Cancelar
                  </Button>
                  <Button
                    onClick={() => {
                      if (
                        !convenioId ||
                        !estabelecimentoAtual?.id ||
                        !exportDbfVigencia ||
                        !exportDbfTipoBeneficiario
                      ) {
                        toast.error("Selecione estabelecimento, vigência e tipo de beneficiário.");
                        return;
                      }
                      exportarUnimedDbfMutation.mutate({
                        convenioId,
                        estabelecimentoId: estabelecimentoAtual.id,
                        vigencia: exportDbfVigencia,
                        tipoBeneficiario: exportDbfTipoBeneficiario,
                      });
                    }}
                    disabled={
                      !estabelecimentoAtual?.id ||
                      !exportDbfVigencia ||
                      !exportDbfTipoBeneficiario ||
                      isLoadingExportDbfOpcoes ||
                      exportarUnimedDbfMutation.isPending
                    }
                  >
                    {exportarUnimedDbfMutation.isPending ? "Gerando DBF..." : "Exportar DBF"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Dialog de Histórico de Alterações do Item */}
            <Dialog
              open={historyDialogOpen}
              onOpenChange={(open) => {
                setHistoryDialogOpen(open);
                if (!open) setSelectedItemForHistory(null);
              }}
            >
              <DialogContent className="max-w-3xl max-h-[80vh] overflow-hidden flex flex-col">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <History className="h-5 w-5" />
                    Histórico de Alterações
                  </DialogTitle>
                  <DialogDescription>
                    Visualize todas as modificações realizadas neste item
                  </DialogDescription>
                </DialogHeader>
                <div className="flex-1 overflow-auto">
                  {isLoadingHistorico ? (
                    <div className="text-center py-8 text-muted-foreground">
                      Carregando histórico...
                    </div>
                  ) : !historicoItem?.length ? (
                    <div className="text-center py-8 text-muted-foreground">
                      Nenhuma alteração registrada para este item.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {historicoItem.map((registro: any) => (
                        <Card key={registro.id} className="border-l-4 border-l-primary">
                          <CardContent className="pt-4">
                            <div className="flex items-start justify-between mb-3">
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant={
                                    registro.tipoAlteracao === "criacao"
                                      ? "default"
                                      : registro.tipoAlteracao === "edicao"
                                        ? "secondary"
                                        : registro.tipoAlteracao === "exclusao"
                                          ? "destructive"
                                          : "outline"
                                  }
                                >
                                  {registro.tipoAlteracao === "criacao"
                                    ? "Criação"
                                    : registro.tipoAlteracao === "edicao"
                                      ? "Edição"
                                      : registro.tipoAlteracao === "exclusao"
                                        ? "Exclusão"
                                        : "Importação"}
                                </Badge>
                                <span className="text-sm text-muted-foreground">
                                  por{" "}
                                  <strong>
                                    {registro.userName ||
                                      registro.userEmail ||
                                      "Usuário desconhecido"}
                                  </strong>
                                </span>
                              </div>
                              <span className="text-sm text-muted-foreground">
                                {registro.createdAt ? formatDateTimeBR(registro.createdAt) : "-"}
                              </span>
                            </div>

                            {registro.tipoAlteracao === "criacao" && (
                              <div className="grid grid-cols-2 gap-4 text-sm">
                                <div>
                                  <span className="text-muted-foreground">Código:</span>
                                  <span className="ml-2 font-medium">{registro.codigoNovo}</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Nome:</span>
                                  <span className="ml-2 font-medium">{registro.nomeNovo}</span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Valor:</span>
                                  <span className="ml-2 font-medium text-green-600">
                                    {formatCurrency(registro.valorNovo)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-muted-foreground">Vigência:</span>
                                  <span className="ml-2 font-medium">
                                    {formatDateBR(registro.vigenciaInicioNovo)}
                                  </span>
                                </div>
                              </div>
                            )}

                            {registro.tipoAlteracao === "edicao" && (
                              <div className="space-y-2 text-sm">
                                {registro.valorAnterior !== registro.valorNovo && (
                                  <div className="flex items-center gap-2">
                                    <span className="text-muted-foreground">Valor:</span>
                                    <span className="line-through text-red-500">
                                      {formatCurrency(registro.valorAnterior)}
                                    </span>
                                    <span>→</span>
                                    <span className="text-green-600 font-medium">
                                      {formatCurrency(registro.valorNovo)}
                                    </span>
                                  </div>
                                )}
                                {registro.nomeAnterior !== registro.nomeNovo && (
                                  <div className="flex items-center gap-2">
                                    <span className="text-muted-foreground">Nome:</span>
                                    <span className="line-through text-red-500">
                                      {registro.nomeAnterior}
                                    </span>
                                    <span>→</span>
                                    <span className="text-green-600 font-medium">
                                      {registro.nomeNovo}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setHistoryDialogOpen(false)}>
                    Fechar
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}

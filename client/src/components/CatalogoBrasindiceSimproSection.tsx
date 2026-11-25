import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { formatDateBR } from "@/lib/dateUtils";
import {
  enviarArquivoCatalogoMatMed,
  type CatalogoUploadProgresso,
} from "@/lib/catalogoMatMedUpload";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertTriangle,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Database,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from "lucide-react";

type FonteCatalogo = "brasindice" | "simpro" | "tnumm";
type TipoItemCatalogo = "medicamento" | "material" | "dieta" | "gas" | "outros";
type BasePrecoMatMed = "pf" | "pmc" | "pmvg" | "auto";

const FONTES_LABEL: Record<FonteCatalogo, string> = {
  brasindice: "Brasíndice",
  simpro: "Simpro",
  tnumm: "TNUMM / TUSS",
};

const UFS_ORDENADAS = [
  "GO",
  "DF",
  "SP",
  "MG",
  "MT",
  "MS",
  "TO",
  "RJ",
  "BA",
  "PR",
  "SC",
  "RS",
  "ES",
  "PA",
  "PE",
  "CE",
  "MA",
  "PI",
  "RN",
  "PB",
  "AL",
  "SE",
  "AM",
  "RO",
  "AC",
  "AP",
  "RR",
];

function formatarMoeda(valor: string | number | null | undefined, casas = 4): string {
  if (valor === null || valor === undefined || valor === "") return "—";
  const num = typeof valor === "string" ? Number(valor) : valor;
  if (!Number.isFinite(num)) return "—";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: Math.min(casas, 2),
    maximumFractionDigits: casas,
  }).format(num);
}

export function CatalogoBrasindiceSimproSection() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { estabelecimentoAtual } = useEstabelecimento();
  const ufHospitalAtual = ((estabelecimentoAtual as any)?.uf || "GO").toUpperCase();

  const [escopoFiltro, setEscopoFiltro] = useState<"todos" | "global" | "hospital">("todos");
  const [fonteFiltro, setFonteFiltro] = useState<string>("todas");
  const [ufFiltro, setUfFiltro] = useState<string>("todas");
  const [edicaoFiltro, setEdicaoFiltro] = useState<string>("");
  const [busca, setBusca] = useState<string>("");
  const [dataReferenciaFiltro, setDataReferenciaFiltro] = useState<string>("");
  const [page, setPage] = useState(1);

  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [simuladorOpen, setSimuladorOpen] = useState(false);

  // Estado do formulário de importação
  const [impFonte, setImpFonte] = useState<FonteCatalogo>("brasindice");
  const [impUf, setImpUf] = useState<string>(ufHospitalAtual);
  const [impAliquotaIcms, setImpAliquotaIcms] = useState<string>("19");
  const [impTipoItem, setImpTipoItem] = useState<TipoItemCatalogo>("medicamento");
  const [impEscopoGlobal, setImpEscopoGlobal] = useState<boolean>(true);
  const [impEdicao, setImpEdicao] = useState<string>("");
  const [impVigenciaInicio, setImpVigenciaInicio] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [impVigenciaFim, setImpVigenciaFim] = useState<string>("");
  const [impArquivo, setImpArquivo] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadProgresso, setUploadProgresso] = useState<CatalogoUploadProgresso | null>(null);
  const [ultimoErroImport, setUltimoErroImport] = useState<string | null>(null);
  const [ultimoResultadoImport, setUltimoResultadoImport] = useState<{
    inseridos: number;
    atualizados: number;
    ignorados: number;
    totalLidas: number;
    totalErros: number;
    errosAmostra: Array<{ linha: number; motivo: string }>;
  } | null>(null);

  // Estado do simulador de cálculo temporal
  const [simCodigo, setSimCodigo] = useState("");
  const [simDataExecucao, setSimDataExecucao] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [simUfHospital, setSimUfHospital] = useState<string>(ufHospitalAtual);
  const [simCodigoTabela, setSimCodigoTabela] = useState("auto");
  const [simBasePreco, setSimBasePreco] = useState<BasePrecoMatMed>("pf");
  const [simFatorConversao, setSimFatorConversao] = useState("100");
  const [simMargemDeflator, setSimMargemDeflator] = useState("0");
  const [simQuantidade, setSimQuantidade] = useState("1");
  const [simParamsAtivos, setSimParamsAtivos] = useState<{
    codigoItem: string;
    dataExecucao: string;
    ufHospital?: string | null;
    codigoTabela?: string | null;
    basePreco: BasePrecoMatMed;
    fatorConversaoPercentual: number;
    margemOuDeflatorPercentual: number;
    quantidade: number;
  } | null>(null);

  const { data: aliquotasPadraoUf } = trpc.catalogoMatMed.aliquotasPadraoUf.useQuery();

  useEffect(() => {
    setImpUf(ufHospitalAtual);
    setSimUfHospital(ufHospitalAtual);
  }, [ufHospitalAtual]);

  useEffect(() => {
    if (impFonte === "brasindice") {
      const padrao = aliquotasPadraoUf?.[impUf];
      if (padrao !== undefined) {
        setImpAliquotaIcms(String(padrao));
      }
    }
  }, [impUf, impFonte, aliquotasPadraoUf]);

  const estabelecimentoIdQuery = useMemo(() => {
    if (escopoFiltro === "global") return null;
    return estabelecimentoAtual?.id ?? null;
  }, [escopoFiltro, estabelecimentoAtual?.id]);

  const {
    data: resumoData,
    refetch: refetchResumo,
  } = trpc.catalogoMatMed.resumo.useQuery({
    estabelecimentoId: estabelecimentoAtual?.id ?? null,
  });

  const {
    data: listaData,
    isLoading: isLoadingLista,
    refetch: refetchLista,
  } = trpc.catalogoMatMed.listar.useQuery({
    estabelecimentoId: estabelecimentoIdQuery,
    incluirGlobais: escopoFiltro === "todos",
    fonte: fonteFiltro === "todas" ? undefined : (fonteFiltro as FonteCatalogo),
    uf: ufFiltro === "todas" ? undefined : ufFiltro,
    edicao: edicaoFiltro || undefined,
    busca: busca.trim() || undefined,
    dataReferencia: dataReferenciaFiltro || undefined,
    somenteAtivos: true,
    page,
    pageSize: 50,
  });

  const { data: simResultado, isFetching: isSimulando } =
    trpc.catalogoMatMed.simularCalculo.useQuery(
      {
        estabelecimentoId: estabelecimentoAtual?.id ?? null,
        ufHospital: simParamsAtivos?.ufHospital ?? null,
        codigoItem: simParamsAtivos?.codigoItem || "",
        dataExecucao: simParamsAtivos?.dataExecucao || simDataExecucao,
        codigoTabela: simParamsAtivos?.codigoTabela,
        basePreco: simParamsAtivos?.basePreco || "pf",
        fatorConversaoPercentual: simParamsAtivos?.fatorConversaoPercentual ?? 100,
        margemOuDeflatorPercentual: simParamsAtivos?.margemOuDeflatorPercentual ?? 0,
        quantidade: simParamsAtivos?.quantidade ?? 1,
      },
      {
        enabled: !!simParamsAtivos?.codigoItem && !!simParamsAtivos?.dataExecucao,
      },
    );

  const desativarMutation = trpc.catalogoMatMed.desativarItem.useMutation({
    onSuccess: () => {
      toast.success("Status do item atualizado.");
      refetchLista();
      refetchResumo();
    },
    onError: (err) => toast.error(err.message),
  });

  const excluirEdicaoMutation = trpc.catalogoMatMed.excluirEdicao.useMutation({
    onSuccess: () => {
      toast.success("Edição removida do catálogo.");
      setEdicaoFiltro("");
      refetchLista();
      refetchResumo();
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSelecionarArquivoImport = (file: File | null) => {
    setImpArquivo(file);
    setUltimoErroImport(null);
    if (!file) return;
    const lower = file.name.toLowerCase();

    if (lower.includes("brasindice") || lower.includes("brasíndice") || lower.endsWith(".txt")) {
      setImpFonte("brasindice");
      if (lower.includes("mat")) setImpTipoItem("material");
      else if (lower.includes("sol")) setImpTipoItem("dieta");
      else setImpTipoItem("medicamento");
      const mEd = file.name.match(/edi[cç][aã]o\s*(\d{3,5})/i) || file.name.match(/\b(\d{4})\b/);
      if (mEd && !impEdicao) {
        setImpEdicao(mEd[1]);
      }
    } else if (lower.includes("simpro") || lower.includes("msg_banco") || lower.endsWith(".dbf") || lower.endsWith(".zip")) {
      setImpFonte("simpro");
      setImpTipoItem("material");
      const mData = file.name.match(/(\d{2})(\d{2})(\d{2,4})/);
      if (mData && !impEdicao) {
        const dd = mData[1];
        const mm = mData[2];
        const yyyy = mData[3].length === 2 ? `20${mData[3]}` : mData[3];
        setImpEdicao(`${yyyy}-${mm}-${dd}`);
        setImpVigenciaInicio(`${yyyy}-${mm}-${dd}`);
      }
    }
  };

  const handleImportSubmit = async () => {
    if (!impEdicao.trim()) {
      toast.error("Informe o número ou competência da edição (ex: 1102 ou 2026-10-30).");
      return;
    }
    if (!impVigenciaInicio) {
      toast.error("Informe a data de início da vigência.");
      return;
    }
    if (!impArquivo) {
      toast.error("Selecione o arquivo oficial (.txt Brasíndice, .dbf/.zip Simpro, .csv ou .xlsx).");
      return;
    }

    const escopoFinal = isAdmin && impEscopoGlobal ? null : estabelecimentoAtual?.id ?? null;
    if (!isAdmin && escopoFinal === null) {
      toast.error("Selecione um estabelecimento para importar o catálogo.");
      return;
    }

    setIsUploading(true);
    setUploadProgresso(null);
    setUltimoErroImport(null);
    setUltimoResultadoImport(null);
    try {
      const json = await enviarArquivoCatalogoMatMed({
        file: impArquivo,
        fonte: impFonte,
        edicao: impEdicao.trim(),
        vigenciaInicio: impVigenciaInicio,
        vigenciaFim: impVigenciaFim || undefined,
        tipoItemPadrao: impTipoItem,
        estabelecimentoId: escopoFinal,
        uf: impFonte === "brasindice" ? impUf : "BR",
        aliquotaIcms: impFonte === "brasindice" ? impAliquotaIcms : undefined,
        onProgress: (progresso) => setUploadProgresso(progresso),
      });

      setUltimoResultadoImport(json);
      toast.success(
        `Importação concluída: ${Number(json.inseridos || 0).toLocaleString("pt-BR")} inserido(s), ${Number(
          json.atualizados || 0,
        ).toLocaleString("pt-BR")} atualizado(s)${
          json.totalErros > 0 ? `, ${json.totalErros} linha(s) ignorada(s)` : ""
        }.`,
      );
      refetchLista();
      refetchResumo();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao processar arquivo";
      setUltimoErroImport(msg);
      toast.error(msg);
    } finally {
      setIsUploading(false);
      setUploadProgresso(null);
    }
  };

  const handleSimular = () => {
    if (!simCodigo.trim()) {
      toast.error("Informe o código Brasíndice, Simpro, TUSS ou EAN.");
      return;
    }
    if (!simDataExecucao) {
      toast.error("Informe a data de execução do item.");
      return;
    }
    setSimParamsAtivos({
      codigoItem: simCodigo.trim(),
      dataExecucao: simDataExecucao,
      ufHospital: simUfHospital || null,
      codigoTabela: simCodigoTabela === "auto" ? null : simCodigoTabela,
      basePreco: simBasePreco,
      fatorConversaoPercentual: Number(simFatorConversao) || 100,
      margemOuDeflatorPercentual: Number(simMargemDeflator) || 0,
      quantidade: Number(simQuantidade) > 0 ? Number(simQuantidade) : 1,
    });
  };

  const totalItens = listaData?.total ?? 0;
  const totalPaginas = Math.max(1, Math.ceil(totalItens / 50));
  const migrationPendente = Boolean(listaData?.migrationPendente || resumoData?.migrationPendente);

  return (
    <div className="space-y-6">
      {migrationPendente && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Migration 0148/0152 pendente no banco de dados</AlertTitle>
          <AlertDescription>
            A tabela <code>catalogo_brasindice_simpro</code> ainda não foi aplicada neste ambiente.
            Execute <code>drizzle/0148_catalogo_brasindice_simpro_tiss.sql</code> e{" "}
            <code>drizzle/0152_tabelas_preco_multiconvenio_uf.sql</code>.
          </AlertDescription>
        </Alert>
      )}

      {/* Barra de ações do Catálogo */}
      <Card>
        <CardHeader className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-primary" />
              Base Global Safatle — Brasíndice (por UF/ICMS) &amp; Simpro
            </CardTitle>
            <CardDescription>
              Importação quinzenal oficial (<code>.txt</code> Brasíndice separado por Estado/ICMS e{" "}
              <code>.dbf</code> / <code>.zip</code> Simpro). Todos os hospitais do mesmo estado
              compartilham a base global, aplicando o <code>%</code> de margem/deflator de cada contrato.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setSimuladorOpen(true)}>
              <Calculator className="h-4 w-4 mr-2" />
              Simulador de Vigência
            </Button>
            <Button
              onClick={() => {
                setUltimoResultadoImport(null);
                setImpEscopoGlobal(isAdmin);
                setImpUf(ufHospitalAtual);
                setImportDialogOpen(true);
              }}
            >
              <Upload className="h-4 w-4 mr-2" />
              Importar Edição (.TXT / .DBF / .ZIP)
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {/* Resumo de edições carregadas */}
          {resumoData && resumoData.edicoes.length > 0 ? (
            <div className="flex flex-wrap gap-3">
              {resumoData.edicoes.map((ed: any) => {
                const selecionado =
                  edicaoFiltro === ed.edicao &&
                  (fonteFiltro === "todas" || fonteFiltro === ed.fonte) &&
                  (ufFiltro === "todas" || ufFiltro === ed.uf);
                const podeExcluir = ed.estabelecimentoId !== null || isAdmin;
                return (
                  <div
                    key={`${ed.fonte}-${ed.uf || "BR"}-${ed.edicao}-${ed.estabelecimentoId ?? "global"}`}
                    className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors ${
                      selecionado ? "border-primary bg-primary/5" : "bg-muted/30"
                    }`}
                  >
                    <button
                      type="button"
                      className="text-left"
                      onClick={() => {
                        if (selecionado) {
                          setEdicaoFiltro("");
                          setUfFiltro("todas");
                        } else {
                          setFonteFiltro(ed.fonte);
                          setUfFiltro(ed.uf || "todas");
                          setEdicaoFiltro(ed.edicao);
                          setPage(1);
                        }
                      }}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 font-medium">
                        <span>{FONTES_LABEL[ed.fonte as FonteCatalogo] || ed.fonte}</span>
                        <Badge variant="secondary">Ed. {ed.edicao}</Badge>
                        {ed.uf && ed.uf !== "BR" ? (
                          <Badge variant="outline" className="border-emerald-400 text-emerald-700 dark:text-emerald-300">
                            UF {ed.uf}
                            {ed.aliquotaIcms ? ` · ICMS ${Number(ed.aliquotaIcms)}%` : ""}
                          </Badge>
                        ) : (
                          <Badge variant="outline">Nacional</Badge>
                        )}
                        <Badge variant={ed.estabelecimentoId ? "default" : "outline"}>
                          {ed.estabelecimentoId ? "Hospital" : "Base Global"}
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {ed.totalItens.toLocaleString("pt-BR")} itens · Vigência{" "}
                        {ed.vigenciaInicio ? formatDateBR(ed.vigenciaInicio) : "—"}
                        {ed.vigenciaFim ? ` até ${formatDateBR(ed.vigenciaFim)}` : " em diante"}
                      </div>
                    </button>
                    {podeExcluir && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        title={`Excluir edição ${ed.edicao}`}
                        disabled={excluirEdicaoMutation.isPending}
                        onClick={() => {
                          excluirEdicaoMutation.mutate({
                            estabelecimentoId: ed.estabelecimentoId ?? null,
                            fonte: ed.fonte,
                            uf: ed.uf ?? null,
                            edicao: ed.edicao,
                          });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nenhuma edição Brasíndice, Simpro ou TNUMM importada ainda. Clique em{" "}
              <strong>Importar Edição (.TXT / .DBF / .ZIP)</strong> para carregar a Base Global Safatle.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Filtros + Tabela */}
      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-3 space-y-1">
              <Label>Buscar código, TUSS, EAN, ANVISA ou nome</Label>
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-2.5 top-2.5" />
                <Input
                  className="pl-8"
                  placeholder="Ex: 90001, 789..., Dipirona"
                  value={busca}
                  onChange={(e) => {
                    setBusca(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            <div className="md:col-span-2 space-y-1">
              <Label>Fonte</Label>
              <Select
                value={fonteFiltro}
                onValueChange={(v) => {
                  setFonteFiltro(v);
                  setPage(1);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todas as fontes</SelectItem>
                  <SelectItem value="brasindice">Brasíndice</SelectItem>
                  <SelectItem value="simpro">Simpro</SelectItem>
                  <SelectItem value="tnumm">TNUMM / TUSS</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <Label>Estado / UF (ICMS)</Label>
              <Select
                value={ufFiltro}
                onValueChange={(v) => {
                  setUfFiltro(v);
                  setPage(1);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todas as UFs</SelectItem>
                  <SelectItem value="BR">Nacional (Simpro)</SelectItem>
                  {UFS_ORDENADAS.map((uf) => (
                    <SelectItem key={uf} value={uf}>
                      {uf} {aliquotasPadraoUf?.[uf] ? `(${aliquotasPadraoUf[uf]}%)` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <Label>Escopo</Label>
              <Select
                value={escopoFiltro}
                onValueChange={(v) => {
                  setEscopoFiltro(v as "todos" | "global" | "hospital");
                  setPage(1);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Global + Hospital</SelectItem>
                  <SelectItem value="global">Somente Global</SelectItem>
                  <SelectItem value="hospital">Somente Hospital</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-1 space-y-1">
              <Label>Edição</Label>
              <Input
                placeholder="1102"
                value={edicaoFiltro}
                onChange={(e) => {
                  setEdicaoFiltro(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="md:col-span-2 space-y-1">
              <Label>Vigente em</Label>
              <div className="flex gap-1">
                <Input
                  type="date"
                  value={dataReferenciaFiltro}
                  onChange={(e) => {
                    setDataReferenciaFiltro(e.target.value);
                    setPage(1);
                  }}
                />
                <Button variant="outline" size="icon" onClick={() => refetchLista()} title="Atualizar">
                  <RefreshCw className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fonte / Edição / UF</TableHead>
                  <TableHead>Códigos (Item / TUSS / EAN)</TableHead>
                  <TableHead>Descrição / Apresentação</TableHead>
                  <TableHead>Unid. / Fator</TableHead>
                  <TableHead className="text-right">PF Unitário</TableHead>
                  <TableHead className="text-right">PMC Unitário</TableHead>
                  <TableHead className="text-right">PMVG Unitário</TableHead>
                  <TableHead>Vigência</TableHead>
                  <TableHead className="w-[70px]">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingLista ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                      Carregando itens do catálogo...
                    </TableCell>
                  </TableRow>
                ) : !listaData || listaData.itens.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                      Nenhum item encontrado para os filtros aplicados.
                    </TableCell>
                  </TableRow>
                ) : (
                  listaData.itens.map((item: any) => {
                    const podeEditar = item.estabelecimentoId !== null || isAdmin;
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant="outline">
                                {FONTES_LABEL[item.fonte as FonteCatalogo] || item.fonte}
                              </Badge>
                              <Badge variant="secondary">Ed. {item.edicao}</Badge>
                              {item.uf && item.uf !== "BR" && (
                                <Badge variant="outline" className="font-mono text-[10px]">
                                  {item.uf}
                                  {item.aliquotaIcms ? ` ${Number(item.aliquotaIcms)}%` : ""}
                                </Badge>
                              )}
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {item.estabelecimentoId ? "Override Hospital" : "Base Global"} · {item.tipoItem}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          <div className="font-semibold text-sm">{item.codigo}</div>
                          {item.codigoTuss && (
                            <div className="text-muted-foreground">TUSS: {item.codigoTuss}</div>
                          )}
                          {item.codigoEan && (
                            <div className="text-muted-foreground">EAN: {item.codigoEan}</div>
                          )}
                          {item.registroAnvisa && (
                            <div className="text-muted-foreground">ANVISA: {item.registroAnvisa}</div>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[320px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium truncate" title={item.descricao}>
                              {item.descricao}
                            </span>
                            {item.restritoHospitalar === "sim" && (
                              <Badge
                                variant="outline"
                                className="shrink-0 text-[10px] border-amber-400 text-amber-700 dark:text-amber-300"
                                title="Restrito Hospitalar (CMED: somente PF permitido)"
                              >
                                <ShieldAlert className="h-3 w-3 mr-0.5" />
                                Restr. Hosp.
                              </Badge>
                            )}
                          </div>
                          {(item.apresentacao || item.laboratorio) && (
                            <div className="text-xs text-muted-foreground truncate">
                              {[item.laboratorio, item.apresentacao].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div>{item.unidade || "UN"}</div>
                          <div className="text-muted-foreground">
                            Fator: {Number(item.fatorFracionamento || 1).toString()}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <div>{formatarMoeda(item.valorUnitarioPf)}</div>
                          {item.valorPf && (
                            <div className="text-muted-foreground">
                              Emb: {formatarMoeda(item.valorPf, 2)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <div>{formatarMoeda(item.valorUnitarioPmc)}</div>
                          {item.valorPmc && (
                            <div className="text-muted-foreground">
                              Emb: {formatarMoeda(item.valorPmc, 2)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <div>{formatarMoeda(item.valorUnitarioPmvg)}</div>
                          {item.valorPmvg && (
                            <div className="text-muted-foreground">
                              Emb: {formatarMoeda(item.valorPmvg, 2)}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          <div>{item.vigenciaInicio ? formatDateBR(item.vigenciaInicio) : "—"}</div>
                          <div className="text-muted-foreground">
                            {item.vigenciaFim ? `até ${formatDateBR(item.vigenciaFim)}` : "sem fim"}
                          </div>
                        </TableCell>
                        <TableCell>
                          {podeEditar && (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Desativar item"
                              disabled={desativarMutation.isPending}
                              onClick={() =>
                                desativarMutation.mutate({
                                  id: item.id,
                                  ativo: item.ativo === "sim" ? "nao" : "sim",
                                })
                              }
                            >
                              <Power className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {totalItens.toLocaleString("pt-BR")} registro(s) encontrado(s) · Página {page} de{" "}
              {totalPaginas}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4 mr-1" />
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPaginas}
                onClick={() => setPage((p) => p + 1)}
              >
                Próxima
                <ChevronRight className="h-4 w-4 ml-1" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Dialog de Importação de Catálogo */}
      <Dialog open={importDialogOpen} onOpenChange={(open) => !isUploading && setImportDialogOpen(open)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Importar Edição — Base Global Safatle</DialogTitle>
            <DialogDescription>
              Aceita o <code>.txt</code> oficial quinzenal do <strong>Brasíndice</strong> (separado
              por Estado/ICMS), o <code>.dbf</code> ou <code>.zip</code> oficial da{" "}
              <strong>Simpro</strong> (ex: <code>MSG_BANCO_COMPLETO_301026.zip</code>), além de{" "}
              <code>.csv</code>, <code>.xlsx</code> e <code>.xml</code>.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2 space-y-1.5">
              <Label>Arquivo Oficial (.txt, .dbf, .zip, .csv, .xlsx)</Label>
              <Input
                type="file"
                accept=".txt,.dbf,.zip,.csv,.xlsx,.xls,.xml"
                onChange={(e) => handleSelecionarArquivoImport(e.target.files?.[0] ?? null)}
              />
              {impArquivo && (
                <p className="text-xs text-muted-foreground">
                  Selecionado: <strong>{impArquivo.name}</strong> (
                  {(impArquivo.size / (1024 * 1024)).toFixed(2)} MB)
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Fonte da Tabela</Label>
              <Select
                value={impFonte}
                onValueChange={(v) => {
                  const fonte = v as FonteCatalogo;
                  setImpFonte(fonte);
                  setImpTipoItem(fonte === "simpro" ? "material" : "medicamento");
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="brasindice">Brasíndice (.TXT / TISS 20)</SelectItem>
                  <SelectItem value="simpro">Simpro (.DBF / .ZIP / TISS 18-19)</SelectItem>
                  <SelectItem value="tnumm">TNUMM / TUSS</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Tipo Padrão</Label>
              <Select
                value={impTipoItem}
                onValueChange={(v) => setImpTipoItem(v as TipoItemCatalogo)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="medicamento">Medicamento</SelectItem>
                  <SelectItem value="material">Material / OPME</SelectItem>
                  <SelectItem value="dieta">Solução / Dieta</SelectItem>
                  <SelectItem value="gas">Gás Medicinal</SelectItem>
                  <SelectItem value="outros">Outros</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {impFonte === "brasindice" && (
              <>
                <div className="space-y-1.5">
                  <Label>Estado / UF da Edição (ICMS)</Label>
                  <Select value={impUf} onValueChange={setImpUf}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {UFS_ORDENADAS.map((uf) => (
                        <SelectItem key={uf} value={uf}>
                          {uf} — ICMS padrão {aliquotasPadraoUf?.[uf] ?? 18}%
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Alíquota ICMS (%)</Label>
                  <Input
                    type="number"
                    step="0.5"
                    value={impAliquotaIcms}
                    onChange={(e) => setImpAliquotaIcms(e.target.value)}
                    placeholder="Ex: 19"
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label>Edição / Competência *</Label>
              <Input
                placeholder="Ex: 1102 ou 2026-10-30"
                value={impEdicao}
                onChange={(e) => setImpEdicao(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Escopo de Aplicação</Label>
              {isAdmin ? (
                <Select
                  value={impEscopoGlobal ? "global" : "hospital"}
                  onValueChange={(v) => setImpEscopoGlobal(v === "global")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="global">Base Global Safatle (Recomendado)</SelectItem>
                    {estabelecimentoAtual?.id && (
                      <SelectItem value="hospital">
                        Exclusivo: {estabelecimentoAtual.nome}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  readOnly
                  value={
                    estabelecimentoAtual?.nome
                      ? `Hospital: ${estabelecimentoAtual.nome}`
                      : "Selecione um hospital"
                  }
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Vigência Início *</Label>
              <Input
                type="date"
                value={impVigenciaInicio}
                onChange={(e) => setImpVigenciaInicio(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Vigência Fim (opcional)</Label>
              <Input
                type="date"
                value={impVigenciaFim}
                onChange={(e) => setImpVigenciaFim(e.target.value)}
              />
            </div>
          </div>

          {isUploading && (
            <Alert>
              <RefreshCw className="h-4 w-4 animate-spin" />
              <AlertTitle>
                {uploadProgresso?.fase === "enviando"
                  ? `Enviando arquivo em blocos (${uploadProgresso.blocoAtual}/${uploadProgresso.totalBlocos} — ${uploadProgresso.percentual}%)...`
                  : "Processando e gravando catálogo oficial..."}
              </AlertTitle>
              <AlertDescription className="text-xs space-y-2 mt-1">
                {uploadProgresso && (
                  <Progress value={uploadProgresso.percentual} className="h-2" />
                )}
                <p>
                  {uploadProgresso?.fase === "enviando"
                    ? `Transferindo ${(uploadProgresso.bytesEnviados / (1024 * 1024)).toFixed(1)} MB de ${(uploadProgresso.totalBytes / (1024 * 1024)).toFixed(1)} MB em blocos de 4 MB.`
                    : "Arquivos grandes como o MSG_BANCO_COMPLETO.dbf/.zip (~262 mil itens) podem levar de 30 a 90 segundos. Aguarde até a conclusão."}
                </p>
              </AlertDescription>
            </Alert>
          )}

          {ultimoErroImport && !isUploading && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Falha na importação do catálogo</AlertTitle>
              <AlertDescription className="text-xs mt-1">{ultimoErroImport}</AlertDescription>
            </Alert>
          )}

          {ultimoResultadoImport && (
            <Alert>
              <AlertTitle>Resumo da Importação</AlertTitle>
              <AlertDescription className="text-xs space-y-1 mt-1">
                <div>
                  Linhas lidas:{" "}
                  <strong>{ultimoResultadoImport.totalLidas.toLocaleString("pt-BR")}</strong> ·
                  Inseridos:{" "}
                  <strong>{ultimoResultadoImport.inseridos.toLocaleString("pt-BR")}</strong> ·
                  Atualizados:{" "}
                  <strong>{ultimoResultadoImport.atualizados.toLocaleString("pt-BR")}</strong> ·
                  Ignorados/Erros:{" "}
                  <strong>{ultimoResultadoImport.totalErros.toLocaleString("pt-BR")}</strong>
                </div>
                {ultimoResultadoImport.errosAmostra?.slice(0, 3).map((e, i) => (
                  <div key={i} className="text-destructive">
                    Linha {e.linha}: {e.motivo}
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setImportDialogOpen(false)}
              disabled={isUploading}
            >
              Fechar
            </Button>
            <Button onClick={handleImportSubmit} disabled={isUploading}>
              {isUploading ? "Importando catálogo..." : "Importar Edição"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Simulador de Vigência e Precificação Mat/Med */}
      <Dialog open={simuladorOpen} onOpenChange={setSimuladorOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Simulador de Preço Vigente (Brasíndice / Simpro)</DialogTitle>
            <DialogDescription>
              Testa qual edição estadual (UF/ICMS) e valor unitário o motor aplicará na auditoria
              para uma data de execução e margem/deflator do contrato.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Código (Item / TUSS / EAN)</Label>
              <Input
                placeholder="Ex: 90001234"
                value={simCodigo}
                onChange={(e) => setSimCodigo(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Data de Execução (XML)</Label>
              <Input
                type="date"
                value={simDataExecucao}
                onChange={(e) => setSimDataExecucao(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>UF do Hospital (ICMS)</Label>
              <Select value={simUfHospital} onValueChange={setSimUfHospital}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {UFS_ORDENADAS.map((uf) => (
                    <SelectItem key={uf} value={uf}>
                      {uf} ({aliquotasPadraoUf?.[uf] ?? 18}%)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Tabela TISS</Label>
              <Select value={simCodigoTabela} onValueChange={setSimCodigoTabela}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Automática</SelectItem>
                  <SelectItem value="20">20 - Brasíndice</SelectItem>
                  <SelectItem value="19">19 - Med Simpro</SelectItem>
                  <SelectItem value="18">18 - Mat Simpro</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Base Contratual</Label>
              <Select
                value={simBasePreco}
                onValueChange={(v) => setSimBasePreco(v as BasePrecoMatMed)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pf">PF (Preço Fábrica)</SelectItem>
                  <SelectItem value="pmc">PMC (Máx. Consumidor)</SelectItem>
                  <SelectItem value="pmvg">PMVG</SelectItem>
                  <SelectItem value="auto">Auto (PF &gt; PMC &gt; PMVG)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Margem (+) ou Deflator (-)%</Label>
              <Input
                type="number"
                step="0.01"
                placeholder="Ex: 38 ou -10"
                value={simMargemDeflator}
                onChange={(e) => setSimMargemDeflator(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Fator Conversão (%)</Label>
              <Input
                type="number"
                step="0.01"
                value={simFatorConversao}
                onChange={(e) => setSimFatorConversao(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Quantidade Executada</Label>
              <Input
                type="number"
                step="0.01"
                value={simQuantidade}
                onChange={(e) => setSimQuantidade(e.target.value)}
              />
            </div>
          </div>

          {simResultado && (
            <div className="rounded-lg border p-3 text-sm bg-muted/30 space-y-1.5">
              {!simResultado.encontrado ? (
                <p className="text-muted-foreground">
                  Nenhum item vigente encontrado para este código em{" "}
                  <strong>{formatDateBR(simParamsAtivos?.dataExecucao || simDataExecucao)}</strong>.
                </p>
              ) : (
                <>
                  <div className="font-semibold">{simResultado.item.descricao}</div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <Badge>{FONTES_LABEL[simResultado.item.fonte as FonteCatalogo]}</Badge>
                    <Badge variant="secondary">Ed. {simResultado.item.edicao}</Badge>
                    {(simResultado.item as any).uf && (
                      <Badge variant="outline">UF {(simResultado.item as any).uf}</Badge>
                    )}
                    <Badge variant="outline">
                      {simResultado.item.estabelecimentoId ? "Override Hospital" : "Base Global"}
                    </Badge>
                    <Badge variant="outline">Match: {simResultado.matchTipo}</Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                    <div>
                      Base aplicada: <strong>{simResultado.baseUtilizada.toUpperCase()}</strong>
                    </div>
                    <div>
                      Fracionamento: <strong>{simResultado.fatorFracionamento}</strong>
                    </div>
                    <div>
                      Unitário Base: <strong>{formatarMoeda(simResultado.valorUnitarioBase)}</strong>
                    </div>
                    <div>
                      Unitário Contrato:{" "}
                      <strong>{formatarMoeda(simResultado.valorUnitarioCalculado)}</strong>
                    </div>
                  </div>
                  <div className="pt-1 border-t font-semibold text-base">
                    Total Previsto ({simParamsAtivos?.quantidade} un):{" "}
                    {formatarMoeda(simResultado.valorTotalCalculado, 2)}
                  </div>
                </>
              )}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setSimuladorOpen(false)}>
              Fechar
            </Button>
            <Button onClick={handleSimular} disabled={isSimulando}>
              {isSimulando ? "Calculando..." : "Simular Cálculo Vigente"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

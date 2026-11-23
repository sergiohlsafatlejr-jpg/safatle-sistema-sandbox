import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useEstabelecimento } from "@/contexts/EstabelecimentoContext";
import { formatDateBR } from "@/lib/dateUtils";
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

function lerArquivoComoBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Falha ao ler o arquivo selecionado"));
    reader.readAsDataURL(file);
  });
}

export function CatalogoBrasindiceSimproSection() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { estabelecimentoAtual } = useEstabelecimento();

  const [escopoFiltro, setEscopoFiltro] = useState<"todos" | "global" | "hospital">("todos");
  const [fonteFiltro, setFonteFiltro] = useState<string>("todas");
  const [edicaoFiltro, setEdicaoFiltro] = useState<string>("");
  const [busca, setBusca] = useState<string>("");
  const [dataReferenciaFiltro, setDataReferenciaFiltro] = useState<string>("");
  const [page, setPage] = useState(1);

  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [simuladorOpen, setSimuladorOpen] = useState(false);

  // Estado do formulário de importação
  const [impFonte, setImpFonte] = useState<FonteCatalogo>("brasindice");
  const [impTipoItem, setImpTipoItem] = useState<TipoItemCatalogo>("medicamento");
  const [impEscopoGlobal, setImpEscopoGlobal] = useState<boolean>(false);
  const [impEdicao, setImpEdicao] = useState<string>("");
  const [impVigenciaInicio, setImpVigenciaInicio] = useState<string>(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [impVigenciaFim, setImpVigenciaFim] = useState<string>("");
  const [impArquivo, setImpArquivo] = useState<File | null>(null);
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
  const [simCodigoTabela, setSimCodigoTabela] = useState("auto");
  const [simBasePreco, setSimBasePreco] = useState<BasePrecoMatMed>("pf");
  const [simFatorConversao, setSimFatorConversao] = useState("100");
  const [simMargemDeflator, setSimMargemDeflator] = useState("0");
  const [simQuantidade, setSimQuantidade] = useState("1");
  const [simParamsAtivos, setSimParamsAtivos] = useState<{
    codigoItem: string;
    dataExecucao: string;
    codigoTabela?: string | null;
    basePreco: BasePrecoMatMed;
    fatorConversaoPercentual: number;
    margemOuDeflatorPercentual: number;
    quantidade: number;
  } | null>(null);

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

  const importarMutation = trpc.catalogoMatMed.importar.useMutation({
    onSuccess: (res) => {
      setUltimoResultadoImport(res);
      toast.success(
        `Importação concluída: ${res.inseridos} inserido(s), ${res.atualizados} atualizado(s)${
          res.totalErros > 0 ? `, ${res.totalErros} linha(s) com erro` : ""
        }.`,
      );
      refetchLista();
      refetchResumo();
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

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

  const handleImportSubmit = async () => {
    if (!impEdicao.trim()) {
      toast.error("Informe o número ou competência da edição (ex: 1042 ou 2026-04).");
      return;
    }
    if (!impVigenciaInicio) {
      toast.error("Informe a data de início da vigência.");
      return;
    }
    if (!impArquivo) {
      toast.error("Selecione um arquivo CSV, TXT ou Excel (.xlsx).");
      return;
    }

    const escopoFinal = impEscopoGlobal ? null : estabelecimentoAtual?.id ?? null;
    if (!isAdmin && escopoFinal === null) {
      toast.error("Selecione um estabelecimento para importar o catálogo.");
      return;
    }

    try {
      const conteudoBase64 = await lerArquivoComoBase64(impArquivo);
      await importarMutation.mutateAsync({
        estabelecimentoId: escopoFinal,
        fonte: impFonte,
        edicao: impEdicao.trim(),
        vigenciaInicio: impVigenciaInicio,
        vigenciaFim: impVigenciaFim || null,
        tipoItemPadrao: impTipoItem,
        nomeArquivo: impArquivo.name,
        conteudoBase64,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao processar arquivo");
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
          <AlertTitle>Migration 0148 pendente no banco de dados</AlertTitle>
          <AlertDescription>
            A tabela <code>catalogo_brasindice_simpro</code> ainda não foi aplicada neste ambiente.
            Execute <code>drizzle/0148_catalogo_brasindice_simpro_tiss.sql</code> para habilitar a
            importação e consulta de edições Brasíndice, Simpro e TNUMM.
          </AlertDescription>
        </Alert>
      )}

      {/* Barra de ações do Catálogo */}
      <Card>
        <CardHeader className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-primary" />
              Catálogo Versionado Brasíndice / Simpro / TNUMM
            </CardTitle>
            <CardDescription>
              Base referencial com histórico por edição e vigência temporal (PF, PMC, PMVG e
              fracionamento) para auditoria contratual de Mat/Med pela data de execução do item no
              XML.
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
                setImpEscopoGlobal(isAdmin && !estabelecimentoAtual?.id);
                setImportDialogOpen(true);
              }}
            >
              <Upload className="h-4 w-4 mr-2" />
              Importar Edição (CSV/Excel)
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
                  (fonteFiltro === "todas" || fonteFiltro === ed.fonte);
                const podeExcluir = ed.estabelecimentoId !== null || isAdmin;
                return (
                  <div
                    key={`${ed.fonte}-${ed.edicao}-${ed.estabelecimentoId ?? "global"}`}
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
                        } else {
                          setFonteFiltro(ed.fonte);
                          setEdicaoFiltro(ed.edicao);
                          setPage(1);
                        }
                      }}
                    >
                      <div className="flex items-center gap-1.5 font-medium">
                        <span>{FONTES_LABEL[ed.fonte as FonteCatalogo] || ed.fonte}</span>
                        <Badge variant="secondary">Ed. {ed.edicao}</Badge>
                        <Badge variant={ed.estabelecimentoId ? "default" : "outline"}>
                          {ed.estabelecimentoId ? "Hospital" : "Global"}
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
              Nenhuma edição Brasíndice, Simpro ou TNUMM importada ainda para este escopo. Clique em{" "}
              <strong>Importar Edição (CSV/Excel)</strong> para carregar a primeira tabela.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Filtros + Tabela */}
      <Card>
        <CardContent className="pt-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4 space-y-1">
              <Label>Buscar por código, TUSS, EAN ou descrição</Label>
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-2.5 top-2.5" />
                <Input
                  className="pl-8"
                  placeholder="Ex: 12345, 789..., Dipirona"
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
                  <SelectItem value="todos">Hospital + Global</SelectItem>
                  <SelectItem value="hospital">Somente Hospital</SelectItem>
                  <SelectItem value="global">Somente Global</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <Label>Edição</Label>
              <Input
                placeholder="Ex: 1042"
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
                  <TableHead>Fonte / Edição</TableHead>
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
                  listaData.itens.map((item) => {
                    const podeEditar = item.estabelecimentoId !== null || isAdmin;
                    return (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1">
                              <Badge variant="outline">
                                {FONTES_LABEL[item.fonte as FonteCatalogo] || item.fonte}
                              </Badge>
                              <Badge variant="secondary">Ed. {item.edicao}</Badge>
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {item.estabelecimentoId ? "Override Hospital" : "Global"} · {item.tipoItem}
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
                        </TableCell>
                        <TableCell className="max-w-[320px]">
                          <div className="font-medium truncate" title={item.descricao}>
                            {item.descricao}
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
      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Importar Edição Brasíndice / Simpro / TNUMM</DialogTitle>
            <DialogDescription>
              Aceita arquivos <code>.csv</code>, <code>.txt</code> (separados por <code>;</code>, tab
              ou vírgula) e <code>.xlsx</code> com colunas como <code>codigo</code>,{" "}
              <code>codigo_tuss</code>, <code>ean</code>, <code>descricao</code>,{" "}
              <code>fator_fracionamento</code>, <code>pf</code>, <code>pmc</code>, <code>pmvg</code>{" "}
              ou <code>pf_unitario</code>.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4">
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
                  <SelectItem value="brasindice">Brasíndice (TISS 20)</SelectItem>
                  <SelectItem value="simpro">Simpro (TISS 18/19)</SelectItem>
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
                  <SelectItem value="dieta">Dieta</SelectItem>
                  <SelectItem value="gas">Gás Medicinal</SelectItem>
                  <SelectItem value="outros">Outros</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Edição / Competência</Label>
              <Input
                placeholder="Ex: 1042 ou 2026-04"
                value={impEdicao}
                onChange={(e) => setImpEdicao(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Escopo</Label>
              {isAdmin ? (
                <Select
                  value={impEscopoGlobal ? "global" : "hospital"}
                  onValueChange={(v) => setImpEscopoGlobal(v === "global")}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {estabelecimentoAtual?.id && (
                      <SelectItem value="hospital">
                        Hospital: {estabelecimentoAtual.nome}
                      </SelectItem>
                    )}
                    <SelectItem value="global">Global (todos os hospitais)</SelectItem>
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
              <Label>Vigência Início</Label>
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

            <div className="col-span-2 space-y-1.5">
              <Label>Arquivo da Tabela (.csv, .txt, .xlsx)</Label>
              <Input
                type="file"
                accept=".csv,.txt,.xlsx,.xls"
                onChange={(e) => setImpArquivo(e.target.files?.[0] ?? null)}
              />
            </div>
          </div>

          {ultimoResultadoImport && (
            <Alert>
              <AlertTitle>Resumo da Importação</AlertTitle>
              <AlertDescription className="text-xs space-y-1 mt-1">
                <div>
                  Linhas lidas: <strong>{ultimoResultadoImport.totalLidas}</strong> · Inseridos:{" "}
                  <strong>{ultimoResultadoImport.inseridos}</strong> · Atualizados:{" "}
                  <strong>{ultimoResultadoImport.atualizados}</strong> · Erros:{" "}
                  <strong>{ultimoResultadoImport.totalErros}</strong>
                </div>
                {ultimoResultadoImport.errosAmostra.slice(0, 3).map((e, i) => (
                  <div key={i} className="text-destructive">
                    Linha {e.linha}: {e.motivo}
                  </div>
                ))}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImportDialogOpen(false)}>
              Fechar
            </Button>
            <Button onClick={handleImportSubmit} disabled={importarMutation.isPending}>
              {importarMutation.isPending ? "Importando..." : "Importar Edição"}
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
              Testa qual edição e valor unitário o motor aplicará na auditoria para uma data de
              execução e regra contratual (PF/PMC/PMVG + margem ou deflator).
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Código (Item / TUSS / EAN)</Label>
              <Input
                placeholder="Ex: 00012345"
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
              <Label>Fator Conversão (%)</Label>
              <Input
                type="number"
                step="0.01"
                value={simFatorConversao}
                onChange={(e) => setSimFatorConversao(e.target.value)}
              />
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
            <div className="col-span-2 space-y-1">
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
                    <Badge variant="outline">
                      {simResultado.item.estabelecimentoId ? "Override Hospital" : "Global"}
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

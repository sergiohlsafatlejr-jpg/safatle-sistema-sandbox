import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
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
  Layers,
  Loader2,
  Pencil,
  Plus,
  Power,
  Sparkles,
} from "lucide-react";
import {
  BASES_MAT_MED_PADRAO,
  LABEL_BASE_MAT_MED_FONTE,
  LABEL_BASE_MAT_MED_TIPO_PRECO,
  formatarFormulaBaseMatMed,
  formatarPercentualRegra,
  type BaseMatMedFonte,
  type BaseMatMedTipoPreco,
} from "../../../shared/basesMatMed";

interface CadastroBasesMatMedSectionProps {
  compact?: boolean;
  onChanged?: () => void;
}

const FONTE_BADGE_CLASS: Record<BaseMatMedFonte, string> = {
  brasindice: "border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200",
  simpro: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
  tnumm: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200",
  tabela_propria: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
};

export function CadastroBasesMatMedSection({
  compact = false,
  onChanged,
}: CadastroBasesMatMedSectionProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const utils = trpc.useUtils();

  const [fonteFiltro, setFonteFiltro] = useState<string>("todas");
  const [mostrarInativas, setMostrarInativas] = useState(false);

  const [dialogAberto, setDialogAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [nome, setNome] = useState("");
  const [fonte, setFonte] = useState<BaseMatMedFonte>("brasindice");
  const [basePreco, setBasePreco] = useState<BaseMatMedTipoPreco>("pf");
  const [percentualPadrao, setPercentualPadrao] = useState("0");
  const [descricao, setDescricao] = useState("");

  const { data, isLoading, refetch } = trpc.catalogoMatMed.listarBases.useQuery({
    somenteAtivas: !mostrarInativas,
  });

  const invalidar = async () => {
    await utils.catalogoMatMed.listarBases.invalidate();
    await refetch();
    onChanged?.();
  };

  const criarMutation = trpc.catalogoMatMed.criarBase.useMutation({
    onSuccess: async () => {
      toast.success("Base MAT/MED cadastrada com sucesso.");
      setDialogAberto(false);
      await invalidar();
    },
    onError: (err) => toast.error(err.message),
  });

  const atualizarMutation = trpc.catalogoMatMed.atualizarBase.useMutation({
    onSuccess: async () => {
      toast.success("Base MAT/MED atualizada com sucesso.");
      setDialogAberto(false);
      await invalidar();
    },
    onError: (err) => toast.error(err.message),
  });

  const alternarAtivoMutation = trpc.catalogoMatMed.alternarAtivoBase.useMutation({
    onSuccess: async (item) => {
      toast.success(
        item.ativo === "sim"
          ? `Base "${item.nome}" reativada.`
          : `Base "${item.nome}" desativada.`,
      );
      await invalidar();
    },
    onError: (err) => toast.error(err.message),
  });

  const restaurarPadraoMutation = trpc.catalogoMatMed.restaurarBasesPadrao.useMutation({
    onSuccess: async (res) => {
      if (res.inseridas > 0) {
        toast.success(`${res.inseridas} base(s) padrão MAT/MED carregada(s) com sucesso.`);
      } else {
        toast.info("Todas as bases padrão MAT/MED já estão cadastradas.");
      }
      await invalidar();
    },
    onError: (err) => toast.error(err.message),
  });

  const basesFiltradas = useMemo(() => {
    const lista = data?.bases ?? [];
    if (fonteFiltro === "todas") return lista;
    return lista.filter((b) => b.fonte === fonteFiltro);
  }, [data?.bases, fonteFiltro]);

  const abrirNova = () => {
    setEditandoId(null);
    setNome("");
    setFonte("brasindice");
    setBasePreco("pf");
    setPercentualPadrao("30");
    setDescricao("");
    setDialogAberto(true);
  };

  const abrirEdicao = (item: NonNullable<typeof data>["bases"][number]) => {
    setEditandoId(item.id);
    setNome(item.nome);
    setFonte(item.fonte);
    setBasePreco(item.basePreco);
    setPercentualPadrao(item.fonte === "tabela_propria" ? "0" : String(item.percentualPadrao));
    setDescricao(item.descricao ?? "");
    setDialogAberto(true);
  };

  const handleFonteChange = (novaFonte: BaseMatMedFonte) => {
    setFonte(novaFonte);
    if (novaFonte === "tabela_propria") {
      setBasePreco("nao_aplica");
      setPercentualPadrao("0");
    } else if (basePreco === "nao_aplica") {
      setBasePreco("pf");
    }
  };

  const handleSalvar = () => {
    const nomeLimpo = nome.trim();
    if (nomeLimpo.length < 2) {
      toast.error("Informe o nome da Base MAT/MED (ex.: Brasíndice — PF + 30%).");
      return;
    }
    const pct = fonte === "tabela_propria" ? 0 : Number(percentualPadrao.replace(",", "."));
    if (!Number.isFinite(pct) || pct < -100 || pct > 1000) {
      toast.error("Informe um percentual válido entre -100% e 1000%.");
      return;
    }

    const baseFinal: BaseMatMedTipoPreco =
      fonte === "tabela_propria" ? "nao_aplica" : basePreco === "nao_aplica" ? "pf" : basePreco;

    if (editandoId) {
      atualizarMutation.mutate({
        id: editandoId,
        nome: nomeLimpo,
        fonte,
        basePreco: baseFinal,
        percentualPadrao: pct,
        descricao: descricao.trim() || null,
      });
    } else {
      criarMutation.mutate({
        nome: nomeLimpo,
        fonte,
        basePreco: baseFinal,
        percentualPadrao: pct,
        descricao: descricao.trim() || null,
      });
    }
  };

  const migrationPendente = Boolean(data?.migrationPendente);
  const salvando = criarMutation.isPending || atualizarMutation.isPending;

  const pctPreview = fonte === "tabela_propria" ? 0 : Number(percentualPadrao.replace(",", "."));
  const previewFormula = formatarFormulaBaseMatMed({
    fonte,
    basePreco: fonte === "tabela_propria" ? "nao_aplica" : basePreco,
    percentualPadrao: Number.isFinite(pctPreview) ? pctPreview : 0,
  });

  return (
    <div className="space-y-4">
      {migrationPendente && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Migração 0151 pendente no banco de dados</AlertTitle>
          <AlertDescription>
            A tabela <code>bases_mat_med</code> ainda não foi aplicada neste ambiente. Execute a
            migração controlada <code>drizzle/0151_cadastro_bases_mat_med.sql</code>.
          </AlertDescription>
        </Alert>
      )}

      <Card className={compact ? "border-0 shadow-none" : undefined}>
        <CardHeader className={compact ? "px-0 pt-0" : undefined}>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Layers className="h-5 w-5 text-primary" />
                Cadastro Global de Bases MAT/MED
              </CardTitle>
              <CardDescription className="mt-1">
                Cadastre as regras comerciais reutilizáveis nos contratos dos convênios (ex.:{" "}
                <strong>Brasíndice PF + 30%</strong>, <strong>Brasíndice PMC</strong>,{" "}
                <strong>Simpro PF</strong>, <strong>Tabela Própria Acordada</strong>). No Brasíndice,
                a alíquota de ICMS varia apenas por estado e é aplicada automaticamente pela UF do
                hospital.
              </CardDescription>
            </div>
            {isAdmin && !migrationPendente && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={restaurarPadraoMutation.isPending}
                  onClick={() => restaurarPadraoMutation.mutate()}
                >
                  {restaurarPadraoMutation.isPending ? (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 mr-1.5" />
                  )}
                  Carregar Bases Padrão
                </Button>
                <Button type="button" size="sm" onClick={abrirNova}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Nova Base MAT/MED
                </Button>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className={compact ? "px-0 pb-0 space-y-4" : "space-y-4"}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { value: "todas", label: "Todas" },
                { value: "brasindice", label: "Brasíndice" },
                { value: "simpro", label: "Simpro" },
                { value: "tabela_propria", label: "Tabela Própria" },
                { value: "tnumm", label: "TNUMM" },
              ].map((tab) => (
                <Button
                  key={tab.value}
                  type="button"
                  size="sm"
                  variant={fonteFiltro === tab.value ? "default" : "outline"}
                  onClick={() => setFonteFiltro(tab.value)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={mostrarInativas}
                onChange={(e) => setMostrarInativas(e.target.checked)}
              />
              Mostrar inativas
            </label>
          </div>

          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome da Base</TableHead>
                  <TableHead>Tabela / Fonte</TableHead>
                  <TableHead>Regra de Cálculo</TableHead>
                  <TableHead>Descrição</TableHead>
                  <TableHead>Status</TableHead>
                  {isAdmin && <TableHead className="text-right w-[100px]">Ações</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={isAdmin ? 6 : 5} className="text-center py-8 text-muted-foreground">
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Carregando bases MAT/MED...
                      </span>
                    </TableCell>
                  </TableRow>
                ) : basesFiltradas.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={isAdmin ? 6 : 5} className="text-center py-8 text-muted-foreground space-y-2">
                      <div>Nenhuma Base MAT/MED encontrada para este filtro.</div>
                      {isAdmin && !migrationPendente && (data?.bases?.length ?? 0) === 0 && (
                        <div className="pt-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={restaurarPadraoMutation.isPending}
                            onClick={() => restaurarPadraoMutation.mutate()}
                          >
                            <Sparkles className="h-4 w-4 mr-1.5" />
                            Carregar as {BASES_MAT_MED_PADRAO.length} bases padrão (Brasíndice PF +30%, PMC, Simpro PF, Tabela Própria)
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ) : (
                  basesFiltradas.map((item) => (
                    <TableRow key={item.id} className={item.ativo === "nao" ? "opacity-60" : undefined}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          <span>{item.nome}</span>
                          {item.padraoSistema === "sim" && (
                            <Badge variant="secondary" className="text-[10px]">
                              Padrão
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={FONTE_BADGE_CLASS[item.fonte]}>
                          {LABEL_BASE_MAT_MED_FONTE[item.fonte]}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {formatarFormulaBaseMatMed(item)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-[320px]">
                        {item.descricao || "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={item.ativo === "sim" ? "default" : "secondary"}>
                          {item.ativo === "sim" ? "Ativa" : "Inativa"}
                        </Badge>
                      </TableCell>
                      {isAdmin && (
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Editar Base"
                              onClick={() => abrirEdicao(item)}
                            >
                              <Pencil className="h-3.5 w-3.5 text-blue-600" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title={item.ativo === "sim" ? "Desativar Base" : "Reativar Base"}
                              disabled={alternarAtivoMutation.isPending}
                              onClick={() =>
                                alternarAtivoMutation.mutate({
                                  id: item.id,
                                  ativo: item.ativo === "sim" ? "nao" : "sim",
                                })
                              }
                            >
                              <Power className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {!isAdmin && (
            <p className="text-xs text-muted-foreground">
              Visualização global de Bases MAT/MED. Somente administradores podem criar ou editar
              bases globais; nos contratos do seu hospital você pode selecionar qualquer base ativa e
              ajustar o percentual se houver exceção na vigência.
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogAberto} onOpenChange={(open) => !salvando && setDialogAberto(open)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editandoId ? "Editar Base MAT/MED" : "Nova Base MAT/MED"}
            </DialogTitle>
            <DialogDescription>
              Defina a regra comercial global que ficará disponível para seleção nos contratos dos
              convênios.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="base-matmed-nome">Nome da Base *</Label>
              <Input
                id="base-matmed-nome"
                placeholder="Ex: Brasíndice — PF + 30%, Brasíndice — PMC, Simpro — PF"
                value={nome}
                maxLength={120}
                onChange={(e) => setNome(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tabela / Fonte *</Label>
                <Select value={fonte} onValueChange={(v) => handleFonteChange(v as BaseMatMedFonte)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="brasindice">Brasíndice (Medicamentos / Soluções)</SelectItem>
                    <SelectItem value="simpro">Simpro (Materiais / OPME)</SelectItem>
                    <SelectItem value="tabela_propria">Tabela Própria Acordada</SelectItem>
                    <SelectItem value="tnumm">TNUMM / TUSS</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Tipo de Preço Base *</Label>
                {fonte === "tabela_propria" ? (
                  <Input readOnly value="Tabela Própria do Convênio" className="bg-muted/40" />
                ) : (
                  <Select
                    value={basePreco === "nao_aplica" ? "pf" : basePreco}
                    onValueChange={(v) => setBasePreco(v as BaseMatMedTipoPreco)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pf">{LABEL_BASE_MAT_MED_TIPO_PRECO.pf}</SelectItem>
                      <SelectItem value="pmc">{LABEL_BASE_MAT_MED_TIPO_PRECO.pmc}</SelectItem>
                      <SelectItem value="pmvg">{LABEL_BASE_MAT_MED_TIPO_PRECO.pmvg}</SelectItem>
                      <SelectItem value="auto">{LABEL_BASE_MAT_MED_TIPO_PRECO.auto}</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div className="space-y-1.5">
                <Label htmlFor="base-matmed-pct">Margem / Deflator padrão (%)</Label>
                <Input
                  id="base-matmed-pct"
                  type="number"
                  step="0.01"
                  min={-100}
                  max={1000}
                  disabled={fonte === "tabela_propria"}
                  value={fonte === "tabela_propria" ? "0" : percentualPadrao}
                  onChange={(e) => setPercentualPadrao(e.target.value)}
                />
                <p className="text-[11px] text-muted-foreground">
                  {fonte === "tabela_propria" ? (
                    <>Tabela Própria utiliza preço final fixo acordado (0%, sem margem ou deflator).</>
                  ) : (
                    <>
                      Positivo = acréscimo (ex.: <code>30</code> = +30%). Negativo = deflator (ex.:{" "}
                      <code>-10</code> = -10%).
                    </>
                  )}
                </p>
              </div>

              <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
                <div className="text-muted-foreground">Prévia da regra:</div>
                <div className="font-semibold flex items-center gap-2">
                  <Badge variant="outline" className={FONTE_BADGE_CLASS[fonte]}>
                    {LABEL_BASE_MAT_MED_FONTE[fonte]}
                  </Badge>
                  <span className="font-mono">{previewFormula}</span>
                </div>
                {fonte !== "tabela_propria" && Number.isFinite(pctPreview) && pctPreview !== 0 && (
                  <div className="text-[11px] text-muted-foreground">
                    Ajuste padrão: {formatarPercentualRegra(pctPreview)}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="base-matmed-desc">Descrição / Observação</Label>
              <Textarea
                id="base-matmed-desc"
                rows={2}
                maxLength={500}
                placeholder="Ex: Aplicada nos contratos com acréscimo de 30% sobre o Preço de Fábrica..."
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={salvando}
              onClick={() => setDialogAberto(false)}
            >
              Cancelar
            </Button>
            <Button type="button" disabled={salvando} onClick={handleSalvar}>
              {salvando && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {editandoId ? "Salvar Alterações" : "Cadastrar Base"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

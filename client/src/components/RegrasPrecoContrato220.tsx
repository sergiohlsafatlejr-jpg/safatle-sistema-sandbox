import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  regrasContrato220Schema,
  type RegrasContrato220Input,
} from "../../../shared/contratoRegras220";
import {
  formatarFormulaBaseMatMed,
  formatarPercentualRegra,
  formatarRotuloPadraoCmedRestrito,
} from "../../../shared/basesMatMed";
import {
  aplicarSelecaoBaseBrasindice220,
  aplicarSelecaoBaseRestrito220,
  aplicarSelecaoBaseSimpro220,
  aplicarSelecaoBaseTnumm220,
  derivarBaseLegada220,
  filtrarBasesParaFonte220,
  hidratarFormRegras220,
  margemBloqueadaParaBase220,
  margemRestritoBloqueada220,
  normalizarPayloadRegras220,
  type BaseFonteValor220,
  type BaseRestritoValor220,
  type OrigemRegras220Ui,
} from "@/lib/regrasPrecoContrato220Ui";
import { CadastroBasesMatMedSection } from "@/components/CadastroBasesMatMedSection";
import { Layers, Pill, Package, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

type ContratoAnteriorOpcao = { id: number; numeroContrato?: string | null };
type Props = {
  contratoId: number;
  estabelecimentoId: number;
  estabelecimentoUf?: string | null;
  convenioId?: number;
  convenioNome?: string | null;
  contratosMesmoConvenio?: ContratoAnteriorOpcao[];
  open: boolean;
  onClose: () => void;
};

type BaseFonteValor = BaseFonteValor220;
type BaseRestritoValor = BaseRestritoValor220;

/** Não executa IA, não envia XML e não altera modo do convênio; clonagem entre vigências exige confirmação explícita no mesmo hospital/convênio. */
export function RegrasPrecoContrato220({
  contratoId,
  estabelecimentoId,
  estabelecimentoUf,
  convenioId,
  convenioNome,
  contratosMesmoConvenio = [],
  open,
  onClose,
}: Props) {
  const utils = trpc.useUtils();
  const consulta = trpc.contratosConvenios.obterRegrasPreco.useQuery(
    { contratoId, estabelecimentoId },
    { enabled: open && contratoId > 0 && estabelecimentoId > 0, retry: false },
  );
  const basesQuery = trpc.catalogoMatMed.listarBases.useQuery(
    { somenteAtivas: true },
    { enabled: open },
  );
  const aliquotasUfQuery = trpc.catalogoMatMed.aliquotasPadraoUf.useQuery(undefined, {
    enabled: open,
  });

  const [estadoForm, setEstadoForm] = useState<{
    form: RegrasContrato220Input;
    origem: OrigemRegras220Ui | null;
    convenioId: number | undefined;
    resposta: typeof consulta.data;
  } | null>(() => {
    if (!consulta.data || !open || consulta.error || consulta.isFetching) return null;
    const hidratado = hidratarFormRegras220(consulta.data, contratoId, estabelecimentoId);
    return hidratado.ok
      ? { form: hidratado.data, origem: hidratado.origem, convenioId, resposta: consulta.data }
      : null;
  });
  // Form e origem têm a mesma resposta/vida útil; não reutilizar em outro escopo.
  const form = estadoForm?.convenioId === convenioId && estadoForm?.resposta === consulta.data
    ? estadoForm?.form ?? null : null;
  const estadoFormAtual = useRef({ estadoForm, resposta: consulta.data,
    erro: consulta.error, buscando: consulta.isFetching });
  estadoFormAtual.current = { estadoForm, resposta: consulta.data,
    erro: consulta.error, buscando: consulta.isFetching };
  const [confirmado, setConfirmado] = useState(false);
  const [contratoOrigemId, setContratoOrigemId] = useState<number>(0);
  const [gerenciarBasesAberto, setGerenciarBasesAberto] = useState(false);
  const [erro, setErro] = useState("");
  const escopoAtual = useRef({ contratoId, estabelecimentoId, convenioId, open });
  escopoAtual.current = { contratoId, estabelecimentoId, convenioId, open };
  const mesmoEscopo = (input: { contratoId: number; estabelecimentoId: number }) =>
    escopoAtual.current.open &&
    input.contratoId === escopoAtual.current.contratoId &&
    input.estabelecimentoId === escopoAtual.current.estabelecimentoId;

  const salvar = trpc.contratosConvenios.salvarRegrasPreco.useMutation({
    onSuccess: (data, input) => {
      if (!mesmoEscopo(input)) return;
      if (
        !data ||
        data.contratoId !== input.contratoId ||
        data.estabelecimentoId !== input.estabelecimentoId ||
        !data.salvaNoBanco ||
        data.origemConfiguracao !== "manual"
      ) {
        setErro("Persistência do escopo não confirmada");
        return;
      }
      toast.success("Regra contratual persistida e confirmada");
      utils.contratosConvenios.obterRegrasPreco.invalidate({
        contratoId: input.contratoId,
        estabelecimentoId: input.estabelecimentoId,
      });
      onClose();
    },
    onError: (e, input) => {
      if (mesmoEscopo(input)) setErro(e.message);
    },
  });

  const clonar = trpc.contratosConvenios.clonarRegrasPreco.useMutation({
    onSuccess: (res, input) => {
      if (
        !escopoAtual.current.open ||
        input.contratoDestinoId !== escopoAtual.current.contratoId ||
        input.estabelecimentoId !== escopoAtual.current.estabelecimentoId
      ) {
        return;
      }
      if (!res.copiadas || !res.regra) {
        setErro("Contrato de origem não possui regra manual confirmada para clonar.");
        return;
      }
      toast.success("Regras da vigência anterior clonadas com auditoria");
      utils.contratosConvenios.obterRegrasPreco.invalidate({
        contratoId: input.contratoDestinoId,
        estabelecimentoId: input.estabelecimentoId,
      });
    },
    onError: (e) => setErro(e.message),
  });

  useEffect(() => {
    setEstadoForm(null);
    setConfirmado(false);
    setContratoOrigemId(0);
    setErro("");
  }, [contratoId, estabelecimentoId, convenioId, open]);

  useEffect(() => {
    if (!consulta.data || !open || consulta.error || consulta.isFetching) {
      setEstadoForm(null);
      return;
    }
    const hidratado = hidratarFormRegras220(consulta.data, contratoId, estabelecimentoId);
    if (hidratado.ok) {
      setEstadoForm({ form: hidratado.data, origem: hidratado.origem, convenioId, resposta: consulta.data });
      setConfirmado(false);
    } else {
      setEstadoForm(null);
      setConfirmado(false);
      setErro(hidratado.erro);
    }
  }, [consulta.data, consulta.error, consulta.isFetching, contratoId, estabelecimentoId, convenioId, open]);

  useEffect(() => {
    if (consulta.error || consulta.isFetching) setConfirmado(false);
  }, [consulta.error, consulta.isFetching]);

  const basesAtivas = basesQuery.data?.bases ?? [];
  const basesPorId = useMemo(
    () => new Map(basesAtivas.map((b) => [b.id, b])),
    [basesAtivas],
  );
  const basesBrasindice = useMemo(
    () => filtrarBasesParaFonte220(basesAtivas, "brasindice"),
    [basesAtivas],
  );
  const basesBrasindiceRestrito = useMemo(
    () => filtrarBasesParaFonte220(basesAtivas, "brasindice_restrito"),
    [basesAtivas],
  );
  const basesSimpro = useMemo(
    () => filtrarBasesParaFonte220(basesAtivas, "simpro"),
    [basesAtivas],
  );
  const basesTnumm = useMemo(
    () => filtrarBasesParaFonte220(basesAtivas, "tnumm"),
    [basesAtivas],
  );

  const alterar = (key: keyof RegrasContrato220Input, value: unknown) => {
    setEstadoForm((estado) => estado
      ? { ...estado, form: { ...estado.form, [key]: value } }
      : estado);
    setConfirmado(false);
    setErro("");
  };

  const aplicarMultiplos = (patch: Partial<RegrasContrato220Input>) => {
    setEstadoForm((estado) => estado
      ? { ...estado, form: { ...estado.form, ...patch } }
      : estado);
    setConfirmado(false);
    setErro("");
  };

  const selecionarBaseBrasindice = (idRaw: string) => {
    if (!form) return;
    if (!idRaw) {
      aplicarMultiplos(aplicarSelecaoBaseBrasindice220(form, null));
      return;
    }
    const base = basesPorId.get(Number(idRaw));
    if (!base) return;
    aplicarMultiplos(aplicarSelecaoBaseBrasindice220(form, base));
  };

  const selecionarBaseRestrito = (idRaw: string) => {
    if (!form) return;
    if (!idRaw) {
      aplicarMultiplos(aplicarSelecaoBaseRestrito220(form, null));
      return;
    }
    const base = basesPorId.get(Number(idRaw));
    if (!base) return;
    aplicarMultiplos(aplicarSelecaoBaseRestrito220(form, base));
  };

  const selecionarBaseSimpro = (idRaw: string) => {
    if (!form) return;
    if (!idRaw) {
      aplicarMultiplos(aplicarSelecaoBaseSimpro220(form, null));
      return;
    }
    const base = basesPorId.get(Number(idRaw));
    if (!base) return;
    aplicarMultiplos(aplicarSelecaoBaseSimpro220(form, base));
  };

  const selecionarBaseTnumm = (idRaw: string) => {
    if (!form) return;
    if (!idRaw) {
      aplicarMultiplos(aplicarSelecaoBaseTnumm220(form, null));
      return;
    }
    const base = basesPorId.get(Number(idRaw));
    if (!base) return;
    aplicarMultiplos(aplicarSelecaoBaseTnumm220(form, base));
  };

  const convenioEfetivo = convenioId ?? consulta.data?.convenioId;
  const ufLimpa = String(estabelecimentoUf || "").trim().toUpperCase();
  const icmsUf = ufLimpa ? aliquotasUfQuery.data?.[ufLimpa] : undefined;

  const baseBrasSelecionada = form?.brasindiceBaseMatMedId
    ? basesPorId.get(form.brasindiceBaseMatMedId)
    : undefined;
  const baseRestritoSelecionada = form?.brasindiceRestritoBaseMatMedId
    ? basesPorId.get(form.brasindiceRestritoBaseMatMedId)
    : undefined;
  const baseSimproSelecionada = form?.simproBaseMatMedId
    ? basesPorId.get(form.simproBaseMatMedId)
    : undefined;

  const brasBaseAtual = form?.brasindiceBasePreco ?? form?.matMedBasePreco ?? "pf";
  const simproBaseAtual = form?.simproBasePreco ?? form?.matMedBasePreco ?? "pf";
  const tnummBaseAtual = form?.tnummBasePreco ?? form?.matMedBasePreco ?? "pf";

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v && !salvar.isPending && !clonar.isPending) onClose();
        }}
      >
        <DialogContent className="w-[95vw] max-w-4xl sm:max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <DialogTitle>Parâmetros de preço do contrato</DialogTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setGerenciarBasesAberto(true)}
              >
                <Layers className="h-3.5 w-3.5" />
                Cadastro Base MAT/MED
              </Button>
            </div>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              Hospital {estabelecimentoId}
              {convenioNome ? ` · ${convenioNome}` : ""} · Contrato {contratoId}. Esta regra vale
              somente para esta vigência contratual.
            </span>
            {ufLimpa && (
              <Badge variant="outline" className="border-indigo-300 text-indigo-800 dark:text-indigo-200">
                Brasíndice UF {ufLimpa}
                {icmsUf !== undefined ? ` · ICMS ${icmsUf}%` : ""}
              </Badge>
            )}
          </div>

          {consulta.isLoading && <p>Carregando parâmetros…</p>}
          {consulta.error && <p role="alert">{consulta.error.message}</p>}
          {consulta.data &&
            (!consulta.data.salvaNoBanco || consulta.data.origemConfiguracao !== "manual") && (
              <p role="alert" className="text-amber-800 text-sm">
                Valores inferidos ou padrão não são parâmetros confirmados. Revise todos os campos e
                confirme explicitamente antes de salvar.
              </p>
            )}
          {erro && (
            <p role="alert" className="text-red-700 text-sm">
              {erro}
            </p>
          )}

          {convenioEfetivo && contratosMesmoConvenio.length > 0 && (
            <div className="border rounded p-3 bg-slate-50 dark:bg-muted/30 space-y-2">
              <Label htmlFor="cloneOrigem220">
                Clonar regra manual confirmada de vigência anterior (mesmo hospital e convênio)
              </Label>
              <div className="flex gap-2">
                <select
                  id="cloneOrigem220"
                  value={contratoOrigemId}
                  onChange={(e) => {
                    setContratoOrigemId(Number(e.target.value));
                    setErro("");
                  }}
                  className="border rounded p-2 flex-1 bg-background text-sm"
                >
                  <option value={0}>Selecione o contrato de origem…</option>
                  {contratosMesmoConvenio.map((c) => (
                    <option key={c.id} value={c.id}>
                      Contrato #{c.id}
                      {c.numeroContrato ? ` (${c.numeroContrato})` : ""}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!contratoOrigemId || clonar.isPending || salvar.isPending}
                  onClick={() => {
                    if (!contratoOrigemId || !convenioEfetivo) return;
                    clonar.mutate({
                      contratoOrigemId,
                      contratoDestinoId: contratoId,
                      estabelecimentoId,
                      convenioId: convenioEfetivo,
                    });
                  }}
                >
                  Clonar vigência
                </Button>
              </div>
            </div>
          )}

          {form &&
            form.contratoId === contratoId &&
            form.estabelecimentoId === estabelecimentoId &&
            !consulta.error &&
            !consulta.isFetching && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!mesmoEscopo(form) || estadoForm !== estadoFormAtual.current.estadoForm ||
                      estadoForm?.resposta !== estadoFormAtual.current.resposta ||
                      estadoFormAtual.current.erro || estadoFormAtual.current.buscando ||
                      salvar.isPending || consulta.error || consulta.isFetching)
                    return;
                  const payloadNormalizado = normalizarPayloadRegras220(form, estadoForm?.origem);
                  const parsed = regrasContrato220Schema.safeParse(payloadNormalizado);
                  if (!parsed.success) {
                    setErro(
                      parsed.error.issues
                        .map((i) => `${i.path.join(".")}: ${i.message}`)
                        .join("; "),
                    );
                    return;
                  }
                  if (!confirmado) {
                    setErro("Confirme os parâmetros e o escopo do contrato");
                    return;
                  }
                  salvar.mutate(parsed.data);
                }}
                className="space-y-4"
              >
                {/* Bloco MAT/MED: Brasíndice + Simpro + Tabela Própria na mesma tela */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Card Brasíndice */}
                  <div className="rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/30 dark:bg-indigo-950/20 p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-indigo-800 dark:text-indigo-300">
                        <Pill className="h-3.5 w-3.5" />
                        Brasíndice (Medicamentos / Soluções)
                      </div>
                      {ufLimpa && (
                        <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                          ICMS {ufLimpa}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="baseBrasCadastro220" className="text-xs">
                        Base cadastrada (Brasíndice / Tabela Própria)
                      </Label>
                      <select
                        id="baseBrasCadastro220"
                        value={form.brasindiceBaseMatMedId ? String(form.brasindiceBaseMatMedId) : ""}
                        onChange={(e) => selecionarBaseBrasindice(e.target.value)}
                        className="border rounded p-2 w-full bg-background text-sm"
                      >
                        <option value="">Personalizado (definir abaixo)</option>
                        {form.brasindiceBaseMatMedId && !basesPorId.has(form.brasindiceBaseMatMedId) && (
                          <option value={String(form.brasindiceBaseMatMedId)}>
                            Base #{form.brasindiceBaseMatMedId} (inativa — vínculo histórico preservado)
                          </option>
                        )}
                        {basesBrasindice.map((b) => (
                          <option key={b.id} value={String(b.id)}>
                            {b.nome} ({formatarFormulaBaseMatMed(b)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="brasBasePreco220" className="text-xs">
                          Tipo de Preço
                        </Label>
                        <select
                          id="brasBasePreco220"
                          value={brasBaseAtual}
                          onChange={(e) => {
                            const novo = e.target.value as BaseFonteValor;
                            aplicarMultiplos({
                              brasindiceBaseMatMedId: null,
                              brasindiceBasePreco: novo,
                              ...(novo === "tabela_propria" ? { brasindiceMargemDeflator: 0 } : {}),
                              matMedBasePreco: derivarBaseLegada220(
                                novo,
                                form.simproBasePreco,
                                form.matMedBasePreco,
                              ),
                              ...(novo !== "pmc"
                                ? {
                                    brasindiceRestritoBaseMatMedId: null,
                                    brasindiceRestritoBasePreco: null,
                                    brasindiceRestritoMargemDeflator: null,
                                  }
                                : {}),
                            });
                          }}
                          className="border rounded p-2 w-full bg-background text-sm"
                        >
                          <option value="pf">PF (Fábrica)</option>
                          <option value="pmc">PMC (Consumidor)</option>
                          <option value="pmvg">PMVG (Governo)</option>
                          <option value="auto">Automática</option>
                          <option value="tabela_propria">Tabela Própria</option>
                          <option value="nao_aplica">Não utiliza</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="brasindiceMargemDeflator" className="text-xs">
                          Brasíndice %
                        </Label>
                        <Input
                          id="brasindiceMargemDeflator"
                          type="number"
                          min={-100}
                          max={1000}
                          step="0.01"
                          required
                          disabled={margemBloqueadaParaBase220(brasBaseAtual)}
                          value={brasBaseAtual === "tabela_propria" ? 0 : form.brasindiceMargemDeflator}
                          onChange={(e) =>
                            alterar(
                              "brasindiceMargemDeflator",
                              e.target.value === "" ? Number.NaN : Number(e.target.value),
                            )
                          }
                        />
                      </div>
                    </div>

                    {brasBaseAtual === "tabela_propria" && (
                      <p className="text-[11px] text-muted-foreground">
                        Tabela Própria aplica preço final fixo acordado (0%, sem ajuste %).
                      </p>
                    )}

                    {baseBrasSelecionada &&
                      brasBaseAtual !== "tabela_propria" &&
                      Number(form.brasindiceMargemDeflator) !==
                        Number(baseBrasSelecionada.percentualPadrao) && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300">
                          Ajuste nesta vigência:{" "}
                          <strong>{formatarPercentualRegra(form.brasindiceMargemDeflator)}</strong>{" "}
                          (padrão da base:{" "}
                          {formatarPercentualRegra(baseBrasSelecionada.percentualPadrao)}).
                        </p>
                      )}

                    {brasBaseAtual !== "pmc" && brasBaseAtual !== "tabela_propria" && brasBaseAtual !== "nao_aplica" && (
                      <p className="text-[11px] text-indigo-800/80 dark:text-indigo-300/80">
                        Para configurar <strong>PMC + PF com %</strong> juntos (itens com PMC vs. itens somente PF / Restrito Hospitalar), selecione <strong>PMC (Consumidor)</strong> em Tipo de Preço.
                      </p>
                    )}

                    {/* Regra alternativa para Restrito Hospitalar quando Brasíndice = PMC */}
                    {brasBaseAtual === "pmc" && (
                      <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          Brasíndice — Itens somente PF / Restrito Hospitalar (sem PMC)
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="baseRestritoCadastro220" className="text-[11px]">
                            Base alternativa para Restrito Hospitalar
                          </Label>
                          <select
                            id="baseRestritoCadastro220"
                            value={
                              form.brasindiceRestritoBaseMatMedId
                                ? String(form.brasindiceRestritoBaseMatMedId)
                                : ""
                            }
                            onChange={(e) => selecionarBaseRestrito(e.target.value)}
                            className="border rounded p-1.5 w-full bg-background text-xs"
                          >
                            <option value="">
                              {form.brasindiceRestritoBasePreco
                                ? "Personalizado (definido abaixo)"
                                : formatarRotuloPadraoCmedRestrito(form.brasindiceMargemDeflator)}
                            </option>
                            {form.brasindiceRestritoBaseMatMedId &&
                              !basesPorId.has(form.brasindiceRestritoBaseMatMedId) && (
                                <option value={String(form.brasindiceRestritoBaseMatMedId)}>
                                  Base #{form.brasindiceRestritoBaseMatMedId} (inativa — vínculo histórico preservado)
                                </option>
                              )}
                            {basesBrasindiceRestrito.map((b) => (
                              <option key={b.id} value={String(b.id)}>
                                {b.nome} ({formatarFormulaBaseMatMed(b)})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label htmlFor="restritoBasePreco220" className="text-[11px]">
                              Preço Restrito
                            </Label>
                            <select
                              id="restritoBasePreco220"
                              value={form.brasindiceRestritoBasePreco ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!val) {
                                  aplicarMultiplos({
                                    brasindiceRestritoBaseMatMedId: null,
                                    brasindiceRestritoBasePreco: null,
                                    brasindiceRestritoMargemDeflator: null,
                                  });
                                } else if (val === "tabela_propria") {
                                  aplicarMultiplos({
                                    brasindiceRestritoBaseMatMedId: null,
                                    brasindiceRestritoBasePreco: "tabela_propria",
                                    brasindiceRestritoMargemDeflator: 0,
                                  });
                                } else {
                                  aplicarMultiplos({
                                    brasindiceRestritoBaseMatMedId: null,
                                    brasindiceRestritoBasePreco: val as BaseRestritoValor,
                                    brasindiceRestritoMargemDeflator:
                                      form.brasindiceRestritoBasePreco === "tabela_propria"
                                        ? 30
                                        : (form.brasindiceRestritoMargemDeflator ?? 30),
                                  });
                                }
                              }}
                              className="border rounded p-1.5 w-full bg-background text-xs"
                            >
                              <option value="">
                                {formatarRotuloPadraoCmedRestrito(form.brasindiceMargemDeflator)}
                              </option>
                              <option value="pf">PF (Fábrica)</option>
                              <option value="pmvg">PMVG</option>
                              <option value="tabela_propria">Tabela Própria</option>
                            </select>
                          </div>

                          <div className="space-y-1">
                            <Label htmlFor="restritoMargem220" className="text-[11px]">
                              Restrito %
                            </Label>
                            <Input
                              id="restritoMargem220"
                              type="number"
                              min={-100}
                              max={1000}
                              step="0.01"
                              className="h-8 text-xs"
                              disabled={margemRestritoBloqueada220(form.brasindiceRestritoBasePreco)}
                              value={
                                form.brasindiceRestritoBasePreco === "tabela_propria"
                                  ? 0
                                  : (form.brasindiceRestritoMargemDeflator ?? "")
                              }
                              placeholder={
                                !form.brasindiceRestritoBasePreco ? "Herda geral" : "Ex: 30"
                              }
                              onChange={(e) =>
                                alterar(
                                  "brasindiceRestritoMargemDeflator",
                                  e.target.value === "" ? null : Number(e.target.value),
                                )
                              }
                            />
                          </div>
                        </div>

                        {!form.brasindiceRestritoBasePreco && (
                          <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
                            Sem base alternativa, itens de <strong>Restrito Hospitalar</strong> usam{" "}
                            <strong>
                              PF {formatarPercentualRegra(form.brasindiceMargemDeflator)}
                            </strong>{" "}
                            (herdando a margem geral do Brasíndice). Para aplicar outro percentual ou
                            Tabela Própria, selecione uma alternativa acima.
                          </p>
                        )}

                        {form.brasindiceRestritoBasePreco === "tabela_propria" && (
                          <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
                            Restrito Hospitalar marcado no catálogo consulta a{" "}
                            <strong>Tabela Própria (preço final fixo, 0%)</strong>. Itens comuns
                            sem referência no catálogo não fazem fallback automático.
                          </p>
                        )}

                        {baseRestritoSelecionada &&
                          form.brasindiceRestritoBasePreco !== "tabela_propria" &&
                          form.brasindiceRestritoMargemDeflator !== null &&
                          form.brasindiceRestritoMargemDeflator !== undefined &&
                          Number(form.brasindiceRestritoMargemDeflator) !==
                            Number(baseRestritoSelecionada.percentualPadrao) && (
                            <p className="text-[11px] text-amber-800 dark:text-amber-300">
                              Ajuste nesta vigência:{" "}
                              <strong>
                                {formatarPercentualRegra(form.brasindiceRestritoMargemDeflator)}
                              </strong>{" "}
                              (padrão: {formatarPercentualRegra(baseRestritoSelecionada.percentualPadrao)}).
                            </p>
                          )}
                      </div>
                    )}
                  </div>

                  {/* Card Simpro */}
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/30 dark:bg-emerald-950/20 p-3.5 space-y-3">
                    <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-emerald-800 dark:text-emerald-300">
                      <Package className="h-3.5 w-3.5" />
                      Simpro (Materiais / OPME)
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="baseSimproCadastro220" className="text-xs">
                        Base cadastrada (Simpro / Tabela Própria)
                      </Label>
                      <select
                        id="baseSimproCadastro220"
                        value={form.simproBaseMatMedId ? String(form.simproBaseMatMedId) : ""}
                        onChange={(e) => selecionarBaseSimpro(e.target.value)}
                        className="border rounded p-2 w-full bg-background text-sm"
                      >
                        <option value="">Personalizado (definir abaixo)</option>
                        {form.simproBaseMatMedId && !basesPorId.has(form.simproBaseMatMedId) && (
                          <option value={String(form.simproBaseMatMedId)}>
                            Base #{form.simproBaseMatMedId} (inativa — vínculo histórico preservado)
                          </option>
                        )}
                        {basesSimpro.map((b) => (
                          <option key={b.id} value={String(b.id)}>
                            {b.nome} ({formatarFormulaBaseMatMed(b)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="simproBasePreco220" className="text-xs">
                          Tipo de Preço
                        </Label>
                        <select
                          id="simproBasePreco220"
                          value={simproBaseAtual}
                          onChange={(e) => {
                            const novo = e.target.value as BaseFonteValor;
                            aplicarMultiplos({
                              simproBaseMatMedId: null,
                              simproBasePreco: novo,
                              ...(novo === "tabela_propria" ? { simproMargemDeflator: 0 } : {}),
                              matMedBasePreco: derivarBaseLegada220(
                                form.brasindiceBasePreco,
                                novo,
                                form.matMedBasePreco,
                              ),
                            });
                          }}
                          className="border rounded p-2 w-full bg-background text-sm"
                        >
                          <option value="pf">PF (Fábrica)</option>
                          <option value="pmc">PMC (Usuário / Venda)</option>
                          <option value="pmvg">PMVG</option>
                          <option value="auto">Automática</option>
                          <option value="tabela_propria">Tabela Própria</option>
                          <option value="nao_aplica">Não utiliza</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="simproMargemDeflator" className="text-xs">
                          Simpro %
                        </Label>
                        <Input
                          id="simproMargemDeflator"
                          type="number"
                          min={-100}
                          max={1000}
                          step="0.01"
                          required
                          disabled={margemBloqueadaParaBase220(simproBaseAtual)}
                          value={simproBaseAtual === "tabela_propria" ? 0 : form.simproMargemDeflator}
                          onChange={(e) =>
                            alterar(
                              "simproMargemDeflator",
                              e.target.value === "" ? Number.NaN : Number(e.target.value),
                            )
                          }
                        />
                      </div>
                    </div>

                    {simproBaseAtual === "tabela_propria" && (
                      <p className="text-[11px] text-muted-foreground">
                        Tabela Própria aplica preço final fixo acordado (0%, sem ajuste %).
                      </p>
                    )}

                    {baseSimproSelecionada &&
                      simproBaseAtual !== "tabela_propria" &&
                      Number(form.simproMargemDeflator) !==
                        Number(baseSimproSelecionada.percentualPadrao) && (
                        <p className="text-[11px] text-amber-800 dark:text-amber-300">
                          Ajuste nesta vigência:{" "}
                          <strong>{formatarPercentualRegra(form.simproMargemDeflator)}</strong>{" "}
                          (padrão da base:{" "}
                          {formatarPercentualRegra(baseSimproSelecionada.percentualPadrao)}).
                        </p>
                      )}

                    <p className="text-[11px] text-muted-foreground">
                      Positivo = margem/acréscimo (ex.: <code>30</code> = +30%). Negativo = deflator
                      (ex.: <code>-10</code> = -10%). Se o convênio usar tabela própria para
                      materiais, selecione <strong>Tabela Própria</strong> (preço final fixo, 0%).
                    </p>
                  </div>
                </div>

                {/* TNUMM & Prioridade de Tabela Própria */}
                <div className="rounded-lg border p-3 bg-muted/20 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="baseTnummCadastro220" className="text-xs">
                        Base TNUMM (opcional)
                      </Label>
                      <select
                        id="baseTnummCadastro220"
                        value={form.tnummBaseMatMedId ? String(form.tnummBaseMatMedId) : ""}
                        onChange={(e) => selecionarBaseTnumm(e.target.value)}
                        className="border rounded p-2 w-full bg-background text-sm"
                      >
                        <option value="">Personalizado</option>
                        {form.tnummBaseMatMedId && !basesPorId.has(form.tnummBaseMatMedId) && (
                          <option value={String(form.tnummBaseMatMedId)}>
                            Base #{form.tnummBaseMatMedId} (inativa — vínculo histórico preservado)
                          </option>
                        )}
                        {basesTnumm.map((b) => (
                          <option key={b.id} value={String(b.id)}>
                            {b.nome}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="tnummBasePreco220" className="text-xs">
                        Tipo de Preço TNUMM
                      </Label>
                      <select
                        id="tnummBasePreco220"
                        value={tnummBaseAtual}
                        onChange={(e) => {
                          const novo = e.target.value as BaseFonteValor;
                          aplicarMultiplos({
                            tnummBaseMatMedId: null,
                            tnummBasePreco: novo,
                            ...(novo === "tabela_propria" ? { tnummMargemDeflator: 0 } : {}),
                          });
                        }}
                        className="border rounded p-2 w-full bg-background text-sm"
                      >
                        <option value="pf">PF</option>
                        <option value="pmc">PMC</option>
                        <option value="pmvg">PMVG</option>
                        <option value="auto">Automática</option>
                        <option value="tabela_propria">Tabela Própria</option>
                        <option value="nao_aplica">Não utiliza</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="tnummMargemDeflator" className="text-xs">
                        TNUMM %
                      </Label>
                      <Input
                        id="tnummMargemDeflator"
                        type="number"
                        min={-100}
                        max={1000}
                        step="0.01"
                        required
                        disabled={margemBloqueadaParaBase220(tnummBaseAtual)}
                        value={tnummBaseAtual === "tabela_propria" ? 0 : form.tnummMargemDeflator}
                        onChange={(e) =>
                          alterar(
                            "tnummMargemDeflator",
                            e.target.value === "" ? Number.NaN : Number(e.target.value),
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="prioridade220">
                      Priorizar Tabela Própria acordada no modo híbrido
                    </Label>
                    <select
                      id="prioridade220"
                      value={form.priorizarTabelaFixaSobreCatalogo}
                      onChange={(e) => alterar("priorizarTabelaFixaSobreCatalogo", e.target.value)}
                      className="border rounded p-2 w-full bg-background text-sm"
                    >
                      <option value="sim">
                        Sim — itens negociados na Tabela Própria prevalecem sobre Brasíndice/Simpro
                      </option>
                      <option value="nao">
                        Não — priorizar catálogo Brasíndice/Simpro sobre Tabela Própria
                      </option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="prazo220">Prazo de envio (dias; vazio = não definido)</Label>
                    <Input
                      id="prazo220"
                      type="number"
                      min={1}
                      max={3650}
                      value={form.prazoEnvioDias ?? ""}
                      onChange={(e) =>
                        alterar(
                          "prazoEnvioDias",
                          e.target.value === "" ? null : Number(e.target.value),
                        )
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="alerta220">Alerta preventivo %</Label>
                    <Input
                      id="alerta220"
                      type="number"
                      min={10}
                      max={99}
                      required
                      value={form.alertaPreventivoPercentual}
                      onChange={(e) =>
                        alterar(
                          "alertaPreventivoPercentual",
                          e.target.value === "" ? Number.NaN : Number(e.target.value),
                        )
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="urgencia220">Permitir acréscimo de urgência</Label>
                    <select
                      id="urgencia220"
                      value={form.permiteAcrescimoUrgencia}
                      onChange={(e) => alterar("permiteAcrescimoUrgencia", e.target.value)}
                      className="border rounded p-2 w-full bg-background text-sm"
                    >
                      <option value="nao">Não</option>
                      <option value="sim">Sim</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="percentualUrgencia220">Acréscimo de urgência %</Label>
                    <Input
                      id="percentualUrgencia220"
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={form.percentualAcrescimoUrgencia}
                      required
                      onChange={(e) =>
                        alterar(
                          "percentualAcrescimoUrgencia",
                          e.target.value === "" ? Number.NaN : Number(e.target.value),
                        )
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="inicio220">Início noturno</Label>
                    <Input
                      id="inicio220"
                      type="time"
                      value={form.horaInicioNoturno}
                      onChange={(e) => alterar("horaInicioNoturno", e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="fim220">Fim noturno</Label>
                    <Input
                      id="fim220"
                      type="time"
                      value={form.horaFimNoturno}
                      onChange={(e) => alterar("horaFimNoturno", e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="fds220">Horário especial no fim de semana</Label>
                    <select
                      id="fds220"
                      value={form.horarioEspecialFds}
                      onChange={(e) => alterar("horarioEspecialFds", e.target.value)}
                      className="border rounded p-2 w-full bg-background text-sm"
                    >
                      <option value="nao">Não</option>
                      <option value="sim">Sim</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="scope220">Tipos com acréscimo</Label>
                    <select
                      id="scope220"
                      value={form.aplicaAcrescimoEm}
                      onChange={(e) => alterar("aplicaAcrescimoEm", e.target.value)}
                      className="border rounded p-2 w-full bg-background text-sm"
                    >
                      <option value="todos_procedimentos">Todos os procedimentos</option>
                      <option value="honorarios_e_sadt">Honorários e SADT</option>
                      <option value="consultas_ps">Consultas PS</option>
                    </select>
                  </div>
                </div>

                <div>
                  <Label htmlFor="obs220">Observações da regra</Label>
                  <Input
                    id="obs220"
                    maxLength={1000}
                    value={form.observacoesRegra ?? ""}
                    onChange={(e) => alterar("observacoesRegra", e.target.value)}
                  />
                </div>

                <label className="flex gap-2 text-sm items-start cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={confirmado}
                    onChange={(e) => setConfirmado(e.target.checked)}
                  />
                  <span>
                    Confirmo as bases (Brasíndice, Simpro, Tabela Própria), percentuais, tipos e
                    prazos deste hospital e desta vigência.
                  </span>
                </label>

                <Button type="submit" disabled={!confirmado || salvar.isPending}>
                  Salvar parâmetros confirmados
                </Button>
              </form>
            )}
        </DialogContent>
      </Dialog>

      <Dialog open={gerenciarBasesAberto} onOpenChange={setGerenciarBasesAberto}>
        <DialogContent className="max-w-4xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Cadastro Global de Bases MAT/MED</DialogTitle>
          </DialogHeader>
          <CadastroBasesMatMedSection
            compact
            onChanged={() => {
              void utils.catalogoMatMed.listarBases.invalidate();
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

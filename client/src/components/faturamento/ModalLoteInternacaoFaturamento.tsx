import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Layers,
  RefreshCw,
} from "lucide-react";

interface ModalLoteInternacaoFaturamentoProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hospitais: Array<{ id: number; nome: string }>;
  convenios: Array<{
    id: number;
    nome: string;
    codigo?: string | null;
    registroAns?: string | null;
    estabelecimentoId?: number | null;
  }>;
  hospitalFiltro: string;
  convenioFiltro: string;
  contaIdsSelecionadas?: number[];
  onRecarregarEsteira: () => void;
}

const ERRO_COMMIT_INCERTO_INTERNACAO =
  "Não foi possível confirmar a operação do lote de internação. O resultado pode ser incerto; aguarde a releitura da esteira antes de tentar novamente. Não houve repetição automática.";

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
  if (val === 0 || val === "0" || val === "0.00") return "R$ 0,00";
  if (!n || isNaN(n)) return "R$ 0,00";
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

export default function ModalLoteInternacaoFaturamento({
  open,
  onOpenChange,
  hospitais,
  convenios,
  hospitalFiltro,
  convenioFiltro,
  contaIdsSelecionadas = [],
  onRecarregarEsteira,
}: ModalLoteInternacaoFaturamentoProps) {
  const { user } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );

  const scopeSignature = useMemo(
    () =>
      JSON.stringify([
        user?.id ?? null,
        hospitalFiltro,
        convenioFiltro,
        [...contaIdsSelecionadas].sort((a, b) => a - b),
      ]),
    [user?.id, hospitalFiltro, convenioFiltro, contaIdsSelecionadas]
  );

  // Geração monotônica de escopo/sessão/modal (anti-A-B-A e cancelamento lógico)
  const scopeEpochRef = useRef(0);
  const prevScopeRef = useRef(scopeSignature);
  if (prevScopeRef.current !== scopeSignature) {
    prevScopeRef.current = scopeSignature;
    scopeEpochRef.current += 1;
  }
  const modalEpochRef = useRef(0);
  const submitLockRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const [upHospitalId, setUpHospitalId] = useState<string>(() =>
    hospitalFiltro !== "todos"
      ? hospitalFiltro
      : hospitaisValidos[0]
        ? String(hospitaisValidos[0].id)
        : ""
  );
  const [upConvenioId, setUpConvenioId] = useState<string>(() =>
    convenioFiltro !== "todos" ? convenioFiltro : "auto"
  );
  const [upNumeroLoteManual, setUpNumeroLoteManual] = useState<string>("");
  const [avancarSetorAutomatico, setAvancarSetorAutomatico] = useState<boolean>(true);
  const [arquivoXmlLote, setArquivoXmlLote] = useState<File | null>(null);
  const [resultadoImportacao, setResultadoImportacao] = useState<any | null>(null);

  // Ao trocar usuário, hospital ou escopo da página: invalida e fecha o modal aberto
  useEffect(() => {
    modalEpochRef.current += 1;
    setResultadoImportacao(null);
    setArquivoXmlLote(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setUpHospitalId(
      hospitalFiltro !== "todos"
        ? hospitalFiltro
        : hospitaisValidos[0]
          ? String(hospitaisValidos[0].id)
          : ""
    );
    setUpConvenioId(convenioFiltro !== "todos" ? convenioFiltro : "auto");
    if (open) {
      onOpenChange(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeSignature]);

  useEffect(() => {
    if (open) {
      modalEpochRef.current += 1;
    }
  }, [open]);

  const conveniosDoHospital = useMemo(() => {
    if (!upHospitalId) return convenios;
    return convenios.filter(
      (c) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(upHospitalId)
    );
  }, [convenios, upHospitalId]);

  const originCtxRef = useRef<{ scopeEpoch: number; modalEpoch: number } | null>(null);

  const importarLoteFatMutation =
    trpc.fabricaFaturamento.importarLoteInternacaoFaturamentoXml.useMutation({
      retry: false,
      onSuccess: (res) => {
        const origin = originCtxRef.current;
        onRecarregarEsteira();
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalEpochRef.current
        ) {
          return;
        }
        setResultadoImportacao(res);
        setArquivoXmlLote(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        toast.success(res.mensagem);
      },
      onError: (err) => {
        const origin = originCtxRef.current;
        onRecarregarEsteira();
        if (
          !mountedRef.current ||
          !origin ||
          origin.scopeEpoch !== scopeEpochRef.current ||
          origin.modalEpoch !== modalEpochRef.current
        ) {
          return;
        }
        const code = (err as any)?.data?.code;
        if (code === "BAD_REQUEST" || code === "FORBIDDEN" || code === "CONFLICT" || code === "PRECONDITION_FAILED") {
          toast.error(err.message);
        } else {
          toast.error(ERRO_COMMIT_INCERTO_INTERNACAO);
        }
      },
      onSettled: () => {
        submitLockRef.current = false;
        if (mountedRef.current) setSubmitting(false);
      },
    });

  const handleExecutarImportacao = async () => {
    // Serialização síncrona ANTES de qualquer await (impede double-submit durante fileToBase64)
    if (submitLockRef.current || importarLoteFatMutation.isPending || !user?.id || !open) {
      return;
    }
    if (!upHospitalId) {
      toast.error("Selecione o Hospital do lote de Internação.");
      return;
    }
    if (!arquivoXmlLote) {
      toast.error("Selecione o arquivo XML do lote de Internação gerado pelo hospital.");
      return;
    }

    const originScopeEpoch = scopeEpochRef.current;
    const originModalEpoch = modalEpochRef.current;
    submitLockRef.current = true;
    setSubmitting(true);
    originCtxRef.current = { scopeEpoch: originScopeEpoch, modalEpoch: originModalEpoch };

    try {
      const base64 = await fileToBase64(arquivoXmlLote);
      // Cancelamento lógico se usuário/escopo/modal mudou durante leitura do arquivo
      if (
        !mountedRef.current ||
        originScopeEpoch !== scopeEpochRef.current ||
        originModalEpoch !== modalEpochRef.current
      ) {
        submitLockRef.current = false;
        if (mountedRef.current) setSubmitting(false);
        return;
      }

      const convObj =
        upConvenioId && upConvenioId !== "auto"
          ? convenios.find((c) => String(c.id) === upConvenioId)
          : null;

      importarLoteFatMutation.mutate({
        hospitalEstabelecimentoId: Number(upHospitalId),
        convenioId: convObj ? Number(convObj.id) : null,
        convenioNome: convObj ? convObj.nome : null,
        nomeArquivo: arquivoXmlLote.name,
        conteudoBase64: base64,
        numeroLoteManual: upNumeroLoteManual.trim() || null,
        avancarSetorAutomatico,
        contaIdsFiltro:
          contaIdsSelecionadas.length > 0 ? contaIdsSelecionadas : undefined,
      });
    } catch {
      submitLockRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
        toast.error("Não foi possível ler o arquivo XML selecionado.");
      }
    }
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      modalEpochRef.current += 1;
      setResultadoImportacao(null);
      setArquivoXmlLote(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    onOpenChange(nextOpen);
  };

  const acaoDesabilitada =
    !user?.id || !arquivoXmlLote || !upHospitalId || submitting || importarLoteFatMutation.isPending;

  return (
    <Dialog open={open && !!user?.id} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-blue-600" />
            {resultadoImportacao
              ? `Distribuição Concluída — Lote Internação #${resultadoImportacao.numeroLote}`
              : "Importar XML de Lote no Faturamento (Internação — Múltiplas Contas)"}
          </DialogTitle>
          <DialogDescription>
            {resultadoImportacao
              ? "Confira abaixo as contas de Internação que receberam os itens do XML de lote e o resultado do Motor de Regras."
              : "Suba um XML de guiaResumoInternacao contendo contas de internação do mesmo hospital e convênio para distribuir e auditar cada conta na fila do Faturamento."}
          </DialogDescription>
        </DialogHeader>

        {!resultadoImportacao ? (
          <div className="space-y-4 py-2">
            {contaIdsSelecionadas.length > 0 && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 dark:bg-blue-950/30 p-3 text-xs text-blue-950 dark:text-blue-200">
                Filtrando a vinculação para as{" "}
                <strong>{contaIdsSelecionadas.length} conta(s)</strong> selecionadas na tabela do
                Setor 2 (Faturamento).
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Hospital (Estabelecimento) *</Label>
                <Select value={upHospitalId} onValueChange={setUpHospitalId} disabled={submitting}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Selecione..." />
                  </SelectTrigger>
                  <SelectContent>
                    {hospitaisValidos.map((h) => (
                      <SelectItem key={h.id} value={String(h.id)}>
                        {h.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Convênio</Label>
                <Select value={upConvenioId} onValueChange={setUpConvenioId} disabled={submitting}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Auto pelo Registro ANS..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Detectar pelo XML (Registro ANS)</SelectItem>
                    {conveniosDoHospital.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Nº do Lote (Opcional)</Label>
                <Input
                  value={upNumeroLoteManual}
                  onChange={(e) => setUpNumeroLoteManual(e.target.value)}
                  maxLength={64}
                  disabled={submitting}
                  placeholder="Extraído do XML..."
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            <div className="border-2 border-dashed border-blue-300 dark:border-blue-800 rounded-xl p-5 text-center space-y-2.5 bg-blue-50/30 dark:bg-blue-950/20">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xml,text/xml,application/xml"
                className="hidden"
                onChange={(e) => setArquivoXmlLote(e.target.files?.[0] || null)}
              />
              <FileText className="h-9 w-9 text-blue-600 mx-auto" />
              {arquivoXmlLote ? (
                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-emerald-700">
                  <span>
                    {arquivoXmlLote.name} ({Math.round(arquivoXmlLote.size / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    className="text-red-600 hover:underline"
                    disabled={submitting}
                    onClick={() => setArquivoXmlLote(null)}
                  >
                    Remover
                  </button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Selecione o arquivo XML de Lote de Internação exportado pelo hospital
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting}
                onClick={() => fileInputRef.current?.click()}
              >
                Escolher XML de Lote (Internação)
              </Button>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={avancarSetorAutomatico}
                disabled={submitting}
                onChange={(e) => setAvancarSetorAutomatico(e.target.checked)}
              />
              Avançar automaticamente as contas vinculadas para o Setor 3 (Auditoria Interna) após
              rodar o Motor de Regras
            </label>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleClose(false)} disabled={submitting}>
                Cancelar
              </Button>
              <Button
                onClick={handleExecutarImportacao}
                disabled={acaoDesabilitada}
                className="gap-2 bg-blue-600 hover:bg-blue-700 text-white"
              >
                {submitting || importarLoteFatMutation.isPending ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Distribuindo Contas do Lote...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Importar e Distribuir Contas do Lote
                  </>
                )}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 dark:bg-emerald-950/30 p-4 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="font-bold text-sm text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  Lote #{resultadoImportacao.numeroLote} ({resultadoImportacao.convenioNome})
                </div>
                <div className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                  {resultadoImportacao.qtdContasVinculadas} conta(s) vinculada(s) •{" "}
                  {formatCurrency(resultadoImportacao.valorTotalVinculado)}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-xs">
                <Badge variant="outline" className="bg-white dark:bg-slate-900">
                  Guias no XML: {resultadoImportacao.totalGuiasXml}
                </Badge>
                <Badge variant="outline" className="bg-white dark:bg-slate-900">
                  Contas Vinculadas: {resultadoImportacao.qtdContasVinculadas}
                </Badge>
                <Badge
                  variant="outline"
                  className="bg-emerald-100 text-emerald-900 border-emerald-300"
                >
                  Conformes: {resultadoImportacao.qtdConformes}
                </Badge>
                {resultadoImportacao.qtdDivergentes > 0 && (
                  <Badge
                    variant="outline"
                    className="bg-red-100 text-red-900 border-red-300"
                  >
                    <AlertTriangle className="h-3 w-3 mr-1" />
                    Com divergência nas regras: {resultadoImportacao.qtdDivergentes}
                  </Badge>
                )}
              </div>
            </div>

            <DialogFooter>
              <Button onClick={() => handleClose(false)}>Concluir e Fechar</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

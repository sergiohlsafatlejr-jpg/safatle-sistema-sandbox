import { useMemo, useRef, useState } from "react";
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

function formatCurrency(val: number | string | null | undefined) {
  const n = typeof val === "string" ? parseFloat(val) : val;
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hospitaisValidos = useMemo(
    () => hospitais.filter((h) => h.id !== 2160001),
    [hospitais]
  );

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

  const conveniosDoHospital = useMemo(() => {
    if (!upHospitalId) return convenios;
    return convenios.filter(
      (c) =>
        !c.estabelecimentoId || Number(c.estabelecimentoId) === Number(upHospitalId)
    );
  }, [convenios, upHospitalId]);

  const importarLoteFatMutation =
    trpc.fabricaFaturamento.importarLoteInternacaoFaturamentoXml.useMutation({
      onSuccess: (res) => {
        setResultadoImportacao(res);
        setArquivoXmlLote(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (
          Array.isArray(res.guiasForaDaFilaFaturamento) &&
          res.guiasForaDaFilaFaturamento.length > 0
        ) {
          toast.warning(res.mensagem);
        } else {
          toast.success(res.mensagem);
        }
        onRecarregarEsteira();
      },
      onError: (err) => toast.error(err.message),
    });

  const handleExecutarImportacao = async () => {
    if (!upHospitalId) {
      toast.error("Selecione o Hospital do lote de Internação.");
      return;
    }
    if (!arquivoXmlLote) {
      toast.error("Selecione o arquivo XML do lote de Internação gerado pelo hospital.");
      return;
    }

    const base64 = await fileToBase64(arquivoXmlLote);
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
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setResultadoImportacao(null);
      setArquivoXmlLote(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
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
              : "Quando o sistema do hospital exporta 1 único XML contendo várias contas de internação (ex: IPASGO e outros convênios, sem limite fixo de contas), suba o arquivo aqui para distribuir automaticamente cada guia para a respectiva conta na fila do Faturamento."}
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
                <Select value={upHospitalId} onValueChange={setUpHospitalId}>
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
                <Select value={upConvenioId} onValueChange={setUpConvenioId}>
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
                onClick={() => fileInputRef.current?.click()}
              >
                Escolher XML de Lote (Internação)
              </Button>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={avancarSetorAutomatico}
                onChange={(e) => setAvancarSetorAutomatico(e.target.checked)}
              />
              Avançar automaticamente as contas vinculadas para o Setor 3 (Auditoria Interna) após
              rodar o Motor de Regras
            </label>

            <DialogFooter>
              <Button variant="outline" onClick={() => handleClose(false)}>
                Cancelar
              </Button>
              <Button
                onClick={handleExecutarImportacao}
                disabled={!arquivoXmlLote || importarLoteFatMutation.isPending}
                className="gap-2 bg-blue-600 hover:bg-blue-700 text-white"
              >
                {importarLoteFatMutation.isPending ? (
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
                    Com divergência nas regras: {resultadoImportacao.qtdDivergentes}
                  </Badge>
                )}
              </div>
            </div>

            {Array.isArray(resultadoImportacao.guiasForaDaFilaFaturamento) &&
              resultadoImportacao.guiasForaDaFilaFaturamento.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/90 dark:bg-amber-950/30 p-4 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 text-xs">
                      <div className="font-bold text-sm text-amber-950 dark:text-amber-100">
                        Atenção: {resultadoImportacao.guiasForaDaFilaFaturamento.length} guia(s) do
                        XML não estavam na fila de Recepção/Faturamento
                      </div>
                      <p className="text-amber-900/90 dark:text-amber-200/90">
                        Essas guias não foram alteradas no Faturamento. Confira o motivo de cada
                        uma abaixo:
                      </p>
                    </div>
                  </div>

                  <div className="max-h-44 overflow-y-auto rounded-lg border border-amber-200 bg-white dark:bg-slate-900 divide-y">
                    {resultadoImportacao.guiasForaDaFilaFaturamento.map(
                      (g: any, idx: number) => (
                        <div
                          key={`${g.numeroGuia}-${idx}`}
                          className="px-3 py-2 text-xs space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                                Guia #{g.numeroGuia}
                              </span>
                              <span className="font-medium truncate">{g.nomePaciente}</span>
                            </div>
                            <span className="font-semibold shrink-0">
                              {formatCurrency(g.valorTotal)}
                            </span>
                          </div>
                          <div className="text-[11px] text-muted-foreground">{g.motivo}</div>
                        </div>
                      )
                    )}
                  </div>
                </div>
              )}

            <DialogFooter>
              <Button onClick={() => handleClose(false)}>Concluir e Fechar</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import {
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  ThumbsDown,
  ThumbsUp,
  Upload,
  XCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { ConfirmacaoDecisoesAnalise } from "@/lib/decisaoAnaliseBridge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  extrairDecisoesDeLinhas,
  localizarCabecalhoDecisoes,
  type ResultadoExtracaoDecisoes,
} from "../../../../shared/planilhaDecisoesGlosa";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  estabelecimentoId: number | undefined;
  convenios: Array<{ id: number; nome: string }> | undefined;
  convenioInicial?: string;
  onImportado?: (confirmacao: ConfirmacaoDecisoesAnalise) => void;
};

/** Escolhe a aba que contém a coluna "VAMOS RECURSAR?" (prioriza abas "8." / "Oportunidades"). */
async function lerPlanilha(file: File) {
  const buffer = await file.arrayBuffer();
  const nomes = XLSX.read(buffer, {
    type: "array",
    bookSheets: true,
  }).SheetNames;
  const ordem = [
    ...nomes.filter(n => /^8\.\s|oportunidade/i.test(n)),
    ...nomes.filter(n => !/^8\.\s|oportunidade/i.test(n)),
  ];
  for (const nome of ordem) {
    const wb = XLSX.read(buffer, { type: "array", sheets: [nome] });
    const ws = wb.Sheets[nome];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: null,
      raw: false,
    });
    if (localizarCabecalhoDecisoes(rows) >= 0)
      return { aba: nome, extracao: extrairDecisoesDeLinhas(rows) };
  }
  throw new Error(
    'Nenhuma aba com a coluna "VAMOS RECURSAR? (Sim / Não / Avaliar)" foi encontrada.'
  );
}

export function ImportarDecisoesGlosaDialog({
  open,
  onOpenChange,
  estabelecimentoId,
  convenios,
  convenioInicial,
  onImportado,
}: Props) {
  const mutation = trpc.recursos.importarDecisoesPlanilha.useMutation();
  // Os campos opcionais permitem falhar fechado também contra uma resposta legada/incompleta.
  type Resultado = Awaited<ReturnType<typeof mutation.mutateAsync>> & {
    planoPrevio?: string;
    planoExpiraEm?: number;
    jaAplicados?: number;
  };
  type Payload = {
    estabelecimentoId: number;
    convenioId: number | undefined;
    aplicar: boolean;
    linhas: ResultadoExtracaoDecisoes["linhas"];
  };
  type Plano = {
    resultado: Resultado;
    payload: Payload;
    token: string;
    expiraEm: number;
  };
  const inicial = convenioInicial ?? "todos";
  const [convenio, setConvenio] = useState(inicial);
  const [arquivoNome, setArquivoNome] = useState("");
  const [aba, setAba] = useState("");
  const [extracao, setExtracao] = useState<ResultadoExtracaoDecisoes | null>(
    null
  );
  const [plano, setPlano] = useState<Plano | null>(null);
  const [operacao, setOperacao] = useState<
    "" | "leitura" | "previa" | "aplicacao"
  >("");
  const [aviso, setAviso] = useState("");
  const [inputKey, setInputKey] = useState(0);
  const ciclo = useRef({
    geracao: 0,
    montado: false,
    open,
    estabelecimentoId,
    inicial,
    convenio: inicial,
    ocupado: false,
    plano: null as Plano | null,
    extracao: null as ResultadoExtracaoDecisoes | null,
  });
  const atual = ciclo.current;
  // Invalidar já no render: nem um handler retido antes do layout effect pode usar o plano antigo.
  const mudouEscopo =
    atual.open !== open ||
    atual.estabelecimentoId !== estabelecimentoId ||
    atual.inicial !== inicial;
  if (mudouEscopo) {
    atual.geracao++;
    Object.assign(atual, {
      open,
      estabelecimentoId,
      inicial,
      convenio: inicial,
      ocupado: false,
      plano: null,
      extracao: null,
    });
  }
  const geracaoRender = atual.geracao;
  const vigente = (geracao: number) =>
    ciclo.current.montado &&
    ciclo.current.open &&
    ciclo.current.geracao === geracao;
  const invalidar = (manterExtracao = false) => {
    atual.geracao++;
    atual.plano = null;
    atual.ocupado = false;
    if (!manterExtracao) atual.extracao = null;
    setPlano(null);
    setOperacao("");
    setAviso("");
    if (!manterExtracao) {
      setArquivoNome("");
      setAba("");
      setExtracao(null);
      setInputKey(k => k + 1);
    }
    mutation.reset();
    return atual.geracao;
  };
  useLayoutEffect(() => {
    atual.montado = true;
    return () => {
      atual.montado = false;
      atual.geracao++;
      atual.plano = null;
      atual.extracao = null;
    };
  }, []);
  useLayoutEffect(() => {
    setConvenio(inicial);
    setPlano(null);
    setExtracao(null);
    setArquivoNome("");
    setAba("");
    setOperacao("");
    setAviso("");
    setInputKey(k => k + 1);
    mutation.reset();
  }, [open, estabelecimentoId, inicial]);

  const expirar = (geracao: number) => {
    if (!vigente(geracao)) return;
    // Plano + ocupado só coexistem na aplicação: o envio já ocorreu com TTL vigente.
    // O relógio local não pode invalidar esse envio nem inferir rollback do servidor.
    if (atual.ocupado && atual.plano) {
      setAviso(
        "O prazo local da prévia terminou, mas a aplicação já foi enviada. Aguardando o resultado do servidor; não inicie uma nova prévia."
      );
      return;
    }
    invalidar(true);
    setAviso("A prévia expirou. Reanalise a planilha antes de aplicar.");
  };
  useEffect(() => {
    if (!plano) return;
    const geracao = atual.geracao;
    // TTL local é apenas guarda de UI; validade e atomicidade pertencem ao servidor.
    const timer = setTimeout(
      () => expirar(geracao),
      Math.min(Math.max(0, plano.expiraEm - Date.now()), 2_147_483_647)
    );
    return () => clearTimeout(timer);
  }, [plano]);

  const fechar = () => {
    if (!vigente(geracaoRender)) return;
    invalidar();
    onOpenChange(false);
  };
  const trocarConvenio = (valor: string) => {
    if (!vigente(geracaoRender)) return;
    invalidar(true);
    atual.convenio = valor;
    setConvenio(valor);
    setAviso(
      "Convênio alterado. Reanalise a planilha para confirmar o novo escopo."
    );
  };
  const payloadAtual = (dados: ResultadoExtracaoDecisoes): Payload | null => {
    const id = atual.estabelecimentoId;
    const convenioId =
      atual.convenio === "todos" ? undefined : Number(atual.convenio);
    if (
      !id ||
      (convenioId !== undefined &&
        (!Number.isSafeInteger(convenioId) || convenioId <= 0))
    )
      return null;
    return {
      estabelecimentoId: id,
      convenioId,
      aplicar: false,
      linhas: dados.linhas,
    };
  };
  const analisar = async (
    dados: ResultadoExtracaoDecisoes,
    geracao: number,
    payload: Payload
  ) => {
    if (!vigente(geracao)) return;
    setOperacao("previa");
    const resultado: Resultado = await mutation.mutateAsync(payload);
    if (!vigente(geracao)) return;
    if (
      typeof resultado.planoPrevio !== "string" ||
      !resultado.planoPrevio.trim() ||
      typeof resultado.planoExpiraEm !== "number" ||
      !Number.isFinite(resultado.planoExpiraEm) ||
      resultado.planoExpiraEm <= Date.now() ||
      resultado.aplicados !== 0
    ) {
      setAviso(
        "A prévia não retornou um plano válido e vigente. Reanalise antes de aplicar."
      );
      return;
    }
    const novo = {
      resultado,
      payload,
      token: resultado.planoPrevio,
      expiraEm: resultado.planoExpiraEm,
    };
    atual.plano = novo;
    setPlano(novo);
  };
  const handleArquivo = async (file: File | undefined) => {
    if (!vigente(geracaoRender) || !file || !atual.estabelecimentoId) return;
    const geracao = invalidar();
    atual.ocupado = true;
    setOperacao("leitura");
    setArquivoNome(file.name);
    try {
      const lido = await lerPlanilha(file);
      if (!vigente(geracao)) return;
      setAba(lido.aba);
      setExtracao(lido.extracao);
      atual.extracao = lido.extracao;
      if (lido.extracao.linhas.length === 0) {
        toast.warning(
          'Nenhuma linha com "Sim" ou "Não" na coluna VAMOS RECURSAR?'
        );
        return;
      }
      const payload = payloadAtual(lido.extracao);
      if (!payload) {
        setAviso(
          "Selecione um estabelecimento e um convênio válido, ou Todos explicitamente."
        );
        return;
      }
      await analisar(lido.extracao, geracao, payload);
    } catch (e: unknown) {
      if (!vigente(geracao)) return;
      atual.plano = null;
      setPlano(null);
      setAviso("Não há prévia confirmável. Reanalise a planilha.");
      toast.error(
        e instanceof Error ? e.message : "Erro ao ler/analisar a planilha"
      );
    } finally {
      if (vigente(geracao)) {
        atual.ocupado = false;
        setOperacao("");
      }
    }
  };
  const reanalisar = async () => {
    if (
      !vigente(geracaoRender) ||
      atual.ocupado ||
      !atual.extracao?.linhas.length
    )
      return;
    const dados = atual.extracao;
    const payload = payloadAtual(dados);
    if (!payload) {
      setAviso(
        "Selecione um estabelecimento e um convênio válido, ou Todos explicitamente."
      );
      return;
    }
    const geracao = invalidar(true);
    atual.ocupado = true;
    try {
      await analisar(dados, geracao, payload);
    } catch (e: unknown) {
      if (vigente(geracao)) {
        setAviso("A análise falhou. Reanalise antes de aplicar.");
        toast.error(
          e instanceof Error ? e.message : "Erro ao analisar a planilha"
        );
      }
    } finally {
      if (vigente(geracao)) {
        atual.ocupado = false;
        setOperacao("");
      }
    }
  };
  const aplicar = async () => {
    if (!vigente(geracaoRender) || atual.ocupado) return;
    const confirmado = atual.plano;
    if (!confirmado || confirmado.resultado.casados <= 0) return;
    if (confirmado.expiraEm <= Date.now()) {
      expirar(geracaoRender);
      return;
    }
    // Nunca montar a aplicação com o novo escopo: envia exatamente payload + token da prévia.
    const geracao = atual.geracao;
    atual.ocupado = true;
    setOperacao("aplicacao");
    try {
      const payload = {
        ...confirmado.payload,
        aplicar: true,
        planoPrevio: confirmado.token,
      };
      const r: Resultado = await mutation.mutateAsync(payload);
      if (!vigente(geracao)) return;
      atual.plano = null;
      setPlano(null);
      const jaAplicados = r.jaAplicados;
      if (
        !Number.isSafeInteger(r.aplicados) ||
        r.aplicados < 0 ||
        !Number.isSafeInteger(jaAplicados) ||
        jaAplicados! < 0 ||
        r.casados !== confirmado.resultado.casados ||
        r.aplicados + jaAplicados! !== confirmado.resultado.casados
      ) {
        setAviso(
          `Resposta divergente da prévia: ${r.aplicados} aplicado(s), ${jaAplicados ?? "não informado"} já aplicado(s); esperado ${confirmado.resultado.casados}. Confira o resultado e reanalise. Nenhuma confirmação de sucesso foi emitida.`
        );
        toast.warning(
          "Resultado divergente da prévia. Confira e reanalise antes de continuar."
        );
        return;
      }
      if (r.aplicados === 0) {
        setAviso(
          jaAplicados! > 0
            ? `${jaAplicados} decisão(ões) já aplicada(s) anteriormente. Nenhuma nova decisão foi importada. Reanalise para continuar.`
            : "Nenhuma decisão foi aplicada. Reanalise antes de continuar."
        );
        toast.info(
          "Nenhuma nova decisão importada; o plano já havia sido aplicado."
        );
        return;
      }
      toast.success(
        `${r.aplicados} decisão(ões) importada(s); ${jaAplicados} já aplicada(s) anteriormente.`
      );
      onImportado?.({
        estabelecimentoId: confirmado.payload.estabelecimentoId,
        convenioId: confirmado.payload.convenioId,
        aplicados: r.aplicados,
        jaAplicados: jaAplicados!,
      });
      // O callback pode desmontar ou trocar o escopo de forma síncrona.
      if (!vigente(geracao)) return;
      invalidar();
      onOpenChange(false);
    } catch (e: unknown) {
      if (!vigente(geracao)) return;
      atual.plano = null;
      setPlano(null);
      setAviso(
        "Não foi possível confirmar a aplicação. Confira o resultado e reanalise antes de tentar novamente."
      );
      toast.error(
        e instanceof Error ? e.message : "Erro ao aplicar as decisões"
      );
    } finally {
      if (vigente(geracao)) {
        atual.ocupado = false;
        setOperacao("");
      }
    }
  };

  const previa = !mudouEscopo ? plano?.resultado : null;
  const dadosVisiveis = !mudouEscopo ? extracao : null;
  const naoEncontrados =
    previa?.resultados.filter(r => r.status !== "casado") ?? [];
  const jaClassificados =
    previa?.resultados.filter(
      r =>
        r.status === "casado" &&
        r.classificacaoAtual &&
        r.classificacaoAtual !== "pendente"
    ).length ?? 0;
  const ocupado = !mudouEscopo && operacao !== "";
  return (
    <Dialog
      open={open}
      onOpenChange={o => {
        if (!o) fechar();
      }}
    >
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-green-600" />
            Importar decisões de recurso (Excel)
          </DialogTitle>
          <DialogDescription>
            Coluna <b>VAMOS RECURSAR?</b>: <b>Sim</b> = Recursar · <b>Não</b> =
            Glosa Aceita (classificação) · Avaliar/vazio = ignorado. A orientação de Sim usa{" "}
            <b>Justificativa / Orientação para Recurso</b>; Glosa Aceita usa{" "}
            <b>Sugestão da consultoria</b>, com fallback para Justificativa ou
            motivo padrão. Sugestão e orientação podem compor o motivo da
            classificação. Somente hospital e convênio abaixo delimitam esta
            importação; os demais filtros da página não são herdados. Isso não preenche
            a defesa, não muda o aceite operacional e não cria, envia ou finaliza recurso.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Convênio (opcional)</Label>
            <Select
              value={mudouEscopo ? inicial : convenio}
              onValueChange={trocarConvenio}
              disabled={ocupado}
            >
              <SelectTrigger>
                <SelectValue
                  placeholder={
                    convenio !== "todos" ? `Convênio ${convenio}` : "Todos"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos os convênios</SelectItem>
                {convenios?.map(c => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="importar-decisoes-arquivo">Planilha (.xlsx)</Label>
            <Input
              key={inputKey}
              id="importar-decisoes-arquivo"
              type="file"
              accept=".xlsx,.xls"
              disabled={ocupado || !estabelecimentoId}
              onChange={e => handleArquivo(e.target.files?.[0])}
            />
          </div>
        </div>
        {ocupado && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {operacao === "leitura"
              ? "Lendo planilha..."
              : operacao === "aplicacao"
                ? "Aplicando decisões confirmadas..."
                : "Preparando prévia de vínculos..."}
          </div>
        )}
        {!mudouEscopo && operacao === "aplicacao" && (
          <p role="status" className="text-sm text-amber-700">
            Fechar por Cancelar, Escape ou X não interrompe nem desfaz a
            aplicação já enviada. Ela pode concluir no servidor; confira o
            resultado antes de iniciar uma nova prévia.
          </p>
        )}
        {aviso && !mudouEscopo && (
          <p role="status" className="text-sm text-amber-700">
            {aviso}
          </p>
        )}
        {dadosVisiveis && (
          <div className="rounded-lg border p-3 text-sm space-y-1">
            <div className="font-medium">
              {arquivoNome}{" "}
              {aba && (
                <span className="text-muted-foreground">— aba "{aba}"</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">
                Sim: {dadosVisiveis.contagem.sim}
              </Badge>
              <Badge className="bg-green-100 text-green-800 hover:bg-green-100">
                Não: {dadosVisiveis.contagem.nao}
              </Badge>
              <Badge variant="outline">
                Avaliar: {dadosVisiveis.contagem.avaliar}
              </Badge>
              <Badge variant="outline">
                Sem decisão: {dadosVisiveis.contagem.vazio}
              </Badge>
              {dadosVisiveis.contagem.outros > 0 && (
                <Badge variant="destructive">
                  Valor inválido: {dadosVisiveis.contagem.outros}
                </Badge>
              )}
            </div>
          </div>
        )}
        {previa && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="rounded-lg border p-2">
                <div className="text-xs text-muted-foreground">Vinculados</div>
                <div className="text-lg font-bold flex items-center justify-center gap-1">
                  <CheckCircle2 className="h-4 w-4 text-green-600" />
                  {previa.casados}
                </div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-xs text-muted-foreground">Recursar</div>
                <div className="text-lg font-bold flex items-center justify-center gap-1">
                  <ThumbsDown className="h-4 w-4 text-orange-600" />
                  {previa.aRecursar}
                </div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-xs text-muted-foreground">
                  Glosa aceita
                </div>
                <div className="text-lg font-bold flex items-center justify-center gap-1">
                  <ThumbsUp className="h-4 w-4 text-green-600" />
                  {previa.aAceitar}
                </div>
              </div>
              <div className="rounded-lg border p-2">
                <div className="text-xs text-muted-foreground">
                  Não encontrados
                </div>
                <div className="text-lg font-bold flex items-center justify-center gap-1">
                  <XCircle className="h-4 w-4 text-red-600" />
                  {naoEncontrados.length}
                </div>
              </div>
            </div>
            {jaClassificados > 0 && (
              <p className="text-xs text-amber-700">
                {jaClassificados} item(ns) já possuem classificação no portal e
                serão sobrescritos pela decisão da planilha.
              </p>
            )}
            {naoEncontrados.length > 0 && (
              <div className="rounded-lg border">
                <div className="px-3 py-2 text-sm font-medium border-b">
                  Linhas não vinculadas ({naoEncontrados.length}) — confira
                  estabelecimento/convênio
                </div>
                <div className="max-h-56 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">Linha</TableHead>
                        <TableHead>Guia</TableHead>
                        <TableHead>Código</TableHead>
                        <TableHead>Motivo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {naoEncontrados.slice(0, 300).map(r => (
                        <TableRow key={r.linha}>
                          <TableCell>{r.linha}</TableCell>
                          <TableCell className="font-mono text-xs">
                            {r.guia}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-mono">{r.codigoItem}</div>
                            <div className="text-muted-foreground truncate max-w-[220px]">
                              {r.descricaoItem}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">{r.detalhe}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={fechar}>
            Cancelar
          </Button>
          {dadosVisiveis && dadosVisiveis.linhas.length > 0 && (
            <Button variant="outline" onClick={reanalisar} disabled={ocupado}>
              <Upload className="h-4 w-4 mr-2" />
              Reanalisar
            </Button>
          )}
          <Button
            onClick={aplicar}
            disabled={
              ocupado ||
              !previa ||
              previa.casados <= 0 ||
              !plano ||
              plano.expiraEm <= Date.now()
            }
            className="bg-green-600 hover:bg-green-700"
          >
            {ocupado ? (
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
            ) : (
              <CheckCircle2 className="h-4 w-4 mr-2" />
            )}
            Aplicar {previa?.casados ?? 0} decisão(ões)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export default ImportarDecisoesGlosaDialog;

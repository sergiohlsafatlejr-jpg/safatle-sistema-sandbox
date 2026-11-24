import { useEffect, useMemo, useRef, useState } from "react";
import type { QueryKey } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import type {
  IdentidadeLoteAmbulatorialLimpeza,
  RevisaoLoteAmbulatorialLimpezaOutput,
} from "@shared/fabricaLimpezaAmbulatorial";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Layers, RefreshCw, Sparkles, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import {
  chaveIdentidadeLimpeza,
  codigoErroLimpeza,
  erroSeguroLimpeza,
  filtrosLimpezaAmbulatorial,
  hashRevisaoLimpezaValido,
  identidadeDentroFiltros,
  identidadeLimpezaAmbulatorial,
  moedaLoteLimpeza,
  protocoloManualLimpezaValido,
} from "@/lib/limpezaAmbulatorialLotes";

export interface PainelLotesAmbulatoriaisLimpezaProps {
  hospitais: Array<{ id: number; nome: string }>;
  convenios: Array<{ id: number; nome: string }>;
  hospitalFiltro: string;
  convenioFiltro: string;
  competenciaFiltro: string;
  tipoAtendimentoFiltro: string;
  /** Inclui geração do pai, sessão/perfil e demais filtros da esteira. */
  contexto?: string;
  habilitado?: boolean;
  /** Origem local do cache; não integra input/contrato RPC. */
  queryScope: string;
  validarResumo: (key: QueryKey) => boolean;
  /** Guarda síncrona do pai para mudanças de filtros antes do próximo render. */
  validarContexto?: () => boolean;
}
type Origem = {
  geracao: number;
  contexto: string;
  identidade: IdentidadeLoteAmbulatorialLimpeza;
  revisaoDuranteMutacao: boolean;
};
type RevisaoApresentada = {
  origem: Origem;
  dados: RevisaoLoteAmbulatorialLimpezaOutput;
};
const STATUS = {
  aguardando_limpeza: "Aguardando limpeza",
  limpeza_concluida: "Limpeza concluída",
  enviado_convenio: "Enviado ao convênio",
  bloqueado: "Bloqueado — requer revisão",
};

export default function PainelLotesAmbulatoriaisLimpeza({
  hospitais,
  convenios,
  hospitalFiltro,
  convenioFiltro,
  competenciaFiltro,
  tipoAtendimentoFiltro,
  contexto = "",
  habilitado = true,
  queryScope,
  validarResumo,
  validarContexto,
}: PainelLotesAmbulatoriaisLimpezaProps) {
  const utils = trpc.useUtils();
  const filtros = useMemo(
    () =>
      filtrosLimpezaAmbulatorial({
        hospitalFiltro,
        convenioFiltro,
        competenciaFiltro,
        tipoAtendimentoFiltro,
      }),
    [hospitalFiltro, convenioFiltro, competenciaFiltro, tipoAtendimentoFiltro]
  );
  const contextoAtual = JSON.stringify([
    hospitalFiltro,
    convenioFiltro,
    competenciaFiltro,
    tipoAtendimentoFiltro,
    contexto,
    habilitado,
  ]);
  const atual = useRef({
    contexto: contextoAtual,
    habilitado,
    validarContexto,
  });
  atual.current = { contexto: contextoAtual, habilitado, validarContexto };
  const montado = useRef(true);
  const geracao = useRef(0);
  const origemRef = useRef<Origem | null>(null);
  // Cancelar/fechar invalida a UI, nunca libera uma mutação já iniciada para duplo clique.
  const busyRef = useRef<Origem | null>(null);
  const [busy, setBusy] = useState(false);
  const [origem, setOrigem] = useState<Origem | null>(null);
  const [revisao, setRevisao] = useState<RevisaoApresentada | null>(null);
  const [carregandoRevisao, setCarregandoRevisao] = useState(false);
  const [erroRevisao, setErroRevisao] = useState("");
  const [aviso, setAviso] = useState("");
  const [exigirAtualizacao, setExigirAtualizacao] = useState(false);
  const [acao, setAcao] = useState<"concluir" | "envio" | null>(null);
  const [protocolo, setProtocolo] = useState("");
  const [declarado, setDeclarado] = useState(false);
  const camposRef = useRef({ acao, protocolo, declarado });
  const mudarProtocolo = (value: string) => {
    camposRef.current.protocolo = value;
    setProtocolo(value);
  };
  const mudarDeclaracao = (value: boolean) => {
    camposRef.current.declarado = value;
    setDeclarado(value);
  };
  const resumo =
    trpc.fabricaFaturamento.resumoLotesAmbulatoriaisLimpeza.useQuery(
      filtros ?? {},
      {
        enabled: habilitado && filtros !== null,
        retry: false,
        refetchOnWindowFocus: false,
      }
    );
  const resumoKey = getQueryKey(trpc.fabricaFaturamento.resumoLotesAmbulatoriaisLimpeza, filtros ?? {}, "query");
  const resumoFresco = () => habilitado && (atual.current.validarContexto?.() ?? true)
    && validarResumo(resumoKey);
  const scopeAnterior = useRef(queryScope);
  useEffect(() => {
    if (scopeAnterior.current === queryScope) return;
    scopeAnterior.current = queryScope;
    // O tracker do pai já cancelou/removeu sincronamente a origem anterior.
    // Refetch também cobre perfil trocado com observer ainda habilitado.
    if (habilitado && filtros !== null) void resumo.refetch();
  }, [queryScope, habilitado, filtros]);
  const concluir =
    trpc.fabricaFaturamento.concluirLimpezaLoteAmbulatorial.useMutation({
      retry: false,
    });
  const registrar =
    trpc.fabricaFaturamento.registrarEnvioLoteAmbulatorialLimpeza.useMutation({
      retry: false,
    });

  const ativa = (o: Origem | null): o is Origem =>
    !!o &&
    montado.current &&
    origemRef.current === o &&
    o.geracao === geracao.current &&
    o.contexto === atual.current.contexto &&
    atual.current.habilitado &&
    (atual.current.validarContexto?.() ?? true);
  const fechar = () => {
    ++geracao.current;
    origemRef.current = null;
    setOrigem(null);
    setRevisao(null);
    setCarregandoRevisao(false);
    setErroRevisao("");
    camposRef.current = { acao: null, protocolo: "", declarado: false };
    setAcao(null);
    setProtocolo("");
    setDeclarado(false);
  };
  useEffect(() => {
    fechar();
    setAviso("");
    setExigirAtualizacao(false);
  }, [contextoAtual]);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      ++geracao.current;
      origemRef.current = null;
    };
  }, []);

  const invalidar = async () => {
    // Não usar callbacks globais da mutação para manipular modal de outra origem.
    await Promise.allSettled([
      utils.fabricaFaturamento.resumoLotesAmbulatoriaisLimpeza.invalidate(),
      utils.fabricaFaturamento.revisaoLoteAmbulatorialLimpeza.invalidate(),
      utils.fabricaFaturamento.resumoSetores.invalidate(),
      utils.fabricaFaturamento.listarContas.invalidate(),
    ]);
  };
  const abrir = async (lote: IdentidadeLoteAmbulatorialLimpeza) => {
    if (
      !filtros ||
      !habilitado ||
      !(atual.current.validarContexto?.() ?? true) ||
      !resumoFresco() ||
      exigirAtualizacao ||
      resumo.isFetching ||
      resumo.isError ||
      resumo.isPlaceholderData ||
      !identidadeDentroFiltros(lote, filtros)
    )
      return;
    fechar();
    setAviso("");
    const o: Origem = {
      geracao: ++geracao.current,
      contexto: contextoAtual,
      identidade: identidadeLimpezaAmbulatorial(lote),
      revisaoDuranteMutacao: !!busyRef.current,
    };
    origemRef.current = o;
    setOrigem(o);
    setCarregandoRevisao(true);
    try {
      // Uma reabertura da mesma identidade não pode aderir à Promise da abertura
      // anterior (deduplicação TanStack). Cancela somente a leitura, nunca mutação.
      await utils.fabricaFaturamento.revisaoLoteAmbulatorialLimpeza.cancel(
        o.identidade
      );
      if (!ativa(o)) return;
      // fetch explicitamente fresco a cada abertura. Não ler cache nem buscar hash ao confirmar.
      const dados =
        await utils.fabricaFaturamento.revisaoLoteAmbulatorialLimpeza.fetch(
          o.identidade,
          { staleTime: 0, retry: false }
        );
      if (!ativa(o)) return;
      if (
        !hashRevisaoLimpezaValido(dados.revisaoEsperada) ||
        chaveIdentidadeLimpeza(dados.identidade) !==
          chaveIdentidadeLimpeza(o.identidade)
      ) {
        setErroRevisao(
          "A revisão retornada não corresponde ao lote ou está inválida. Atualize e revise novamente."
        );
        return;
      }
      setRevisao({ origem: o, dados });
    } catch (error) {
      if (ativa(o)) setErroRevisao(erroSeguroLimpeza(error, "revisao"));
    } finally {
      if (ativa(o)) setCarregandoRevisao(false);
    }
  };
  const revisaoAtual =
    revisao && revisao.origem === origem && ativa(origem)
      ? revisao.dados
      : null;
  const revisaoOperavel = !!revisaoAtual && !origem?.revisaoDuranteMutacao;
  const podeConcluir =
    revisaoOperavel &&
    revisaoAtual?.podeConcluir === true &&
    revisaoAtual.bloqueiosLimpeza.length === 0;
  const podeEnviar =
    revisaoOperavel &&
    revisaoAtual?.podeRegistrarEnvio === true &&
    revisaoAtual.bloqueiosEnvio.length === 0;
  const selecionarAcao = (nova: "concluir" | "envio") => {
    if (
      busyRef.current ||
      !ativa(origem) ||
      (nova === "concluir" ? !podeConcluir : !podeEnviar)
    )
      return;
    camposRef.current = { acao: nova, protocolo: "", declarado: false };
    setAcao(nova);
    setProtocolo("");
    setDeclarado(false);
  };
  const confirmar = async () => {
    const apresentada = revisao;
    const o = origemRef.current;
    if (
      busyRef.current ||
      !ativa(o) ||
      !apresentada ||
      apresentada.origem !== o ||
      o.revisaoDuranteMutacao ||
      !acao
    )
      return;
    const dados = apresentada.dados;
    if (!hashRevisaoLimpezaValido(dados.revisaoEsperada)) return;
    // Uma edição/retirada da declaração no mesmo tick não usa o handler do render anterior.
    if (
      camposRef.current.acao !== acao ||
      camposRef.current.protocolo !== protocolo ||
      camposRef.current.declarado !== declarado
    )
      return;
    if (
      acao === "concluir" &&
      (!dados.podeConcluir || dados.bloqueiosLimpeza.length)
    )
      return;
    if (
      acao === "envio" &&
      (!dados.podeRegistrarEnvio ||
        dados.bloqueiosEnvio.length ||
        !declarado ||
        !protocoloManualLimpezaValido(protocolo))
    )
      return;
    const operacao = acao;
    const input = { ...o.identidade, revisaoEsperada: dados.revisaoEsperada };
    const protocoloCapturado = protocolo.trim();
    busyRef.current = o;
    setBusy(true);
    setErroRevisao("");
    try {
      if (operacao === "concluir") await concluir.mutateAsync(input);
      else
        await registrar.mutateAsync({
          ...input,
          metodoEnvioConvenio: "manual",
          confirmacaoEnvioExterno: true,
          protocoloEnvio: protocoloCapturado,
        });
      if (ativa(o)) {
        fechar();
        setAviso(
          operacao === "concluir"
            ? "Limpeza do lote concluída. Para registrar um envio externo, abra uma nova revisão do lote."
            : "Envio externo manual registrado para todo o lote com o protocolo informado."
        );
        toast.success(
          operacao === "concluir"
            ? "Limpeza do lote concluída."
            : "Registro manual do lote concluído."
        );
      }
      // Invalida mesmo se o humano fechou/mudou filtros: a operação já pode ter sido persistida.
      await invalidar();
    } catch (error) {
      if (ativa(o)) {
        const mensagem = erroSeguroLimpeza(error, "mutacao");
        fechar();
        setAviso(mensagem);
        toast.error(mensagem);
        if (codigoErroLimpeza(error) === "CONFLICT") setExigirAtualizacao(true);
      }
      // CONFLICT/erro de resultado exige nova revisão; nunca retry de mutação.
      if (codigoErroLimpeza(error) === "CONFLICT") await invalidar();
    } finally {
      if (busyRef.current === o) {
        busyRef.current = null;
        if (montado.current) setBusy(false);
      }
    }
  };
  const atualizarLotes = async () => {
    fechar();
    const contextoDaAtualizacao = atual.current.contexto;
    const geracaoDaAtualizacao = geracao.current;
    const resultado = await resumo.refetch();
    if (
      montado.current &&
      atual.current.contexto === contextoDaAtualizacao &&
      geracao.current === geracaoDaAtualizacao &&
      !resultado.isError &&
      (atual.current.validarContexto?.() ?? true)
    ) {
      setExigirAtualizacao(false);
      setAviso("");
    }
  };
  const hospitalNome = (id: number) =>
    hospitais.find(h => h.id === id)?.nome || `Hospital #${id}`;
  const convenioNome = (id: number) =>
    convenios.find(c => c.id === id)?.nome || `Convênio #${id}`;
  const tipoNome = (tipo: string) =>
    tipo === "pronto_socorro" ? "Pronto Socorro (PS)" : "Ambulatório / SADT";
  const mostrarResumo =
    habilitado &&
    filtros !== null &&
    resumoFresco() &&
    !resumo.isError &&
    !resumo.isFetching &&
    !resumo.isPlaceholderData &&
    resumo.data;
  const modalVisivel = !!origem && ativa(origem);

  return (
    <section
      aria-label="Limpeza ambulatorial por lote"
      className="space-y-4 rounded-xl border border-cyan-200 bg-cyan-50/40 p-4 dark:border-cyan-900 dark:bg-cyan-950/20"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Layers className="h-5 w-5 text-cyan-700" />
            Limpeza ambulatorial por lote
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Conclua a limpeza de todas as guias do lote de uma vez, sem iniciar
            ou concluir guia por guia. Depois, registre separadamente um envio
            externo manual já realizado.
          </p>
          <p className="text-xs font-medium text-cyan-900 dark:text-cyan-100">
            Este painel não transmite XML, não executa RPA/TISS e não gera
            protocolo. Cards são informativos; a revisão valida o lote integral.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!habilitado || !filtros || resumo.isFetching}
          onClick={() => void atualizarLotes()}
        >
          <RefreshCw className="mr-2 h-4 w-4" />
          Atualizar lotes
        </Button>
      </div>
      {aviso && (
        <p
          role="status"
          className="rounded-lg border bg-background p-3 text-sm"
        >
          {aviso}
        </p>
      )}
      {busy && (
        <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
          Uma operação foi iniciada. Fechar ou cancelar apenas encerra esta
          revisão; não interrompe nem desfaz a operação no servidor.
        </p>
      )}
      {!habilitado ? (
        <p role="status">Aguarde a validação do acesso ao setor de limpeza.</p>
      ) : !filtros ? (
        <p role="alert">
          Filtros inválidos. Informe hospital, convênio, competência e tipo
          válidos.
        </p>
      ) : resumo.isError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-background p-3 text-sm"
        >
          {erroSeguroLimpeza(resumo.error, "listagem")}
        </p>
      ) : resumo.isLoading ||
        resumo.isFetching ||
        resumo.isPlaceholderData ||
        !resumoFresco() ||
        !resumo.data ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Carregando lotes e totais do recorte atual…
        </p>
      ) : (
        mostrarResumo && (
          <>
            <div className="flex flex-wrap gap-2" aria-label="Totais de lotes">
              <Badge variant="secondary">
                {resumo.data.totalLotes} lote(s)
              </Badge>
              <Badge variant="outline">{resumo.data.totalGuias} guias</Badge>
              <Badge variant="outline">{resumo.data.totalItens} itens</Badge>
              <Badge variant="outline">
                {moedaLoteLimpeza(resumo.data.valorTotal)}
              </Badge>
            </div>
            {resumo.data.lotes.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                Nenhum lote encontrado com os filtros atuais. O fluxo individual
                permanece disponível abaixo.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {resumo.data.lotes.map(lote => (
                  <Card
                    key={chaveIdentidadeLimpeza(lote)}
                    className="bg-card text-card-foreground shadow-xs"
                  >
                    <CardContent className="space-y-3 p-4">
                      <div className="space-y-1">
                        <h3 className="font-semibold">
                          {hospitalNome(lote.hospitalEstabelecimentoId)}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {convenioNome(lote.convenioId)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Badge variant="secondary">
                          Lote #{lote.numeroLote}
                        </Badge>
                        <Badge variant="outline">
                          {tipoNome(lote.tipoAtendimento)}
                        </Badge>
                        <Badge variant="outline">
                          Competência {lote.competencia}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 border-y py-2">
                        <span className="text-sm">
                          {lote.totalGuias} guias · {lote.totalItens} itens
                        </span>
                        <strong className="text-sm">
                          {moedaLoteLimpeza(lote.valorTotal)}
                        </strong>
                      </div>
                      <p className="text-sm font-medium">
                        {STATUS[lote.statusLote]}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Aguardando: {lote.guiasAguardando} · Em andamento:{" "}
                        {lote.guiasEmAndamento} · Concluídas:{" "}
                        {lote.guiasConcluidas} · Enviadas: {lote.guiasEnviadas}
                      </p>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={exigirAtualizacao}
                        onClick={() => void abrir(lote)}
                      >
                        <ClipboardCheck className="mr-2 h-4 w-4" />
                        Revisar lote #{lote.numeroLote}
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </>
        )
      )}
      <Dialog
        open={modalVisivel}
        onOpenChange={open => {
          if (!open) fechar();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Revisão integral do lote</DialogTitle>
            <DialogDescription>
              Confira a identidade, os totais e os bloqueios antes de escolher
              uma ação. Nenhuma guia será tratada parcialmente.
            </DialogDescription>
          </DialogHeader>
          {origem && (
            <div className="space-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="font-semibold">
                {hospitalNome(origem.identidade.hospitalEstabelecimentoId)} ·{" "}
                {convenioNome(origem.identidade.convenioId)}
              </p>
              <p>
                Lote #{origem.identidade.numeroLote} ·{" "}
                {tipoNome(origem.identidade.tipoAtendimento)} · Competência{" "}
                {origem.identidade.competencia}
              </p>
              <p className="text-xs text-muted-foreground">
                Hospital #{origem.identidade.hospitalEstabelecimentoId} ·
                Convênio #{origem.identidade.convenioId} · XML #
                {origem.identidade.arquivoXmlFinalId}
              </p>
            </div>
          )}
          {carregandoRevisao && (
            <p role="status">Obtendo revisão fresca do lote integral…</p>
          )}
          {erroRevisao && (
            <p role="alert" className="text-sm text-red-700">
              {erroRevisao}
            </p>
          )}
          {revisaoAtual && (
            <>
              <p className="font-semibold">
                {revisaoAtual.totalGuias} guias · {revisaoAtual.totalItens}{" "}
                itens · {moedaLoteLimpeza(revisaoAtual.valorTotal)}
              </p>
              <div className="rounded-lg border p-3">
                <p className="mb-1 text-xs font-medium">
                  Hash da revisão apresentada (SHA-256)
                </p>
                <code
                  className="break-all text-xs"
                  data-testid="hash-revisao-limpeza"
                >
                  {revisaoAtual.revisaoEsperada}
                </code>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-semibold">
                    Limpeza:{" "}
                    {revisaoAtual.podeConcluir &&
                    !revisaoAtual.bloqueiosLimpeza.length
                      ? "liberada pela revisão"
                      : "bloqueada"}
                  </p>
                  {revisaoAtual.bloqueiosLimpeza.length ? (
                    <ul className="list-inside list-disc space-y-1 text-xs">
                      {revisaoAtual.bloqueiosLimpeza.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Sem bloqueios de limpeza informados.
                    </p>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!podeConcluir || busy}
                    onClick={() => selecionarAcao("concluir")}
                  >
                    <Sparkles className="mr-1 h-4 w-4" />
                    Concluir limpeza de todo o lote
                  </Button>
                </div>
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-semibold">
                    Registro de envio:{" "}
                    {revisaoAtual.podeRegistrarEnvio &&
                    !revisaoAtual.bloqueiosEnvio.length
                      ? "liberado pela revisão"
                      : "bloqueado"}
                  </p>
                  {revisaoAtual.bloqueiosEnvio.length ? (
                    <ul className="list-inside list-disc space-y-1 text-xs">
                      {revisaoAtual.bloqueiosEnvio.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Sem bloqueios de envio informados.
                    </p>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!podeEnviar || busy}
                    onClick={() => selecionarAcao("envio")}
                  >
                    Registrar envio externo manual
                  </Button>
                </div>
              </div>
              {origem?.revisaoDuranteMutacao && (
                <p role="alert" className="text-sm text-amber-800">
                  Esta revisão foi aberta enquanto havia uma operação pendente.
                  Aguarde, atualize os lotes e abra uma nova revisão; esta
                  confirmação não será habilitada.
                </p>
              )}
              {acao === "concluir" && (
                <p className="rounded-lg bg-muted p-3 text-sm">
                  Confirmar concluirá a limpeza de{" "}
                  <strong>todas as {revisaoAtual.totalGuias} guias</strong>{" "}
                  desta revisão, sem registrar envio ao convênio.
                </p>
              )}
              {acao === "envio" && (
                <div className="space-y-3 rounded-lg border p-3">
                  <p className="text-sm">
                    Somente registro do envio externo já realizado. O mesmo
                    protocolo será registrado em todas as{" "}
                    {revisaoAtual.totalGuias} guias deste lote.
                  </p>
                  <Label htmlFor="protocolo-lote-limpeza">
                    Protocolo externo real (obrigatório, 3–120 caracteres)
                  </Label>
                  <Input
                    id="protocolo-lote-limpeza"
                    aria-label="Protocolo externo real do lote"
                    value={protocolo}
                    disabled={busy}
                    maxLength={120}
                    autoComplete="off"
                    placeholder="Informe o protocolo recebido do convênio"
                    onChange={e => mudarProtocolo(e.target.value)}
                  />
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="declaracao-lote-limpeza"
                      aria-label="Declaro envio externo manual já realizado"
                      checked={declarado}
                      disabled={busy}
                      onCheckedChange={value => mudarDeclaracao(value === true)}
                    />
                    <Label
                      htmlFor="declaracao-lote-limpeza"
                      className="text-sm leading-relaxed"
                    >
                      Declaro que o envio externo manual de todo este lote já
                      foi realizado e que o protocolo informado é real.
                    </Label>
                  </div>
                </div>
              )}
            </>
          )}
          {busy && (
            <p className="text-xs text-muted-foreground">
              Cancelar fecha a revisão, mas não aborta a operação já iniciada.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={fechar}>
              Cancelar
            </Button>
            {acao && (
              <Button
                disabled={
                  busy ||
                  !revisaoOperavel ||
                  (acao === "concluir"
                    ? !podeConcluir
                    : !podeEnviar ||
                      !declarado ||
                      !protocoloManualLimpezaValido(protocolo))
                }
                onClick={() => void confirmar()}
              >
                {busy
                  ? "Registrando operação…"
                  : acao === "concluir"
                    ? "Confirmar conclusão da limpeza"
                    : "Confirmar registro manual do envio"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

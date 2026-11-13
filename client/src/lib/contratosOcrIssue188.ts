import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hashKey, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { assinarProcessamentoDossie, cacheDossiePronto, contratoDossieProcessando,
  iniciarProcessamentoDossie } from "@/lib/contratoDossieIssue182";

// Prazo de acompanhamento, NÃO cancelamento HTTP/LLM. Jamais solta um lock
// enquanto a promessa originária está pendente (inclusive após unmount).
export const OCR_ACOMPANHAMENTO_MS = 185_000;
type Base = { key: QueryKey; data: unknown };
export type OrigemOcr = {
  contratoId: number; estabelecimentoId: number; documentoId?: number;
  documentoIds: number[]; ocr: boolean; bases: Base[];
};
type Resultado = Record<string, any>;
export function identidadeResultadoOcr(res: Resultado | null | undefined,
  origem: OrigemOcr, operacaoId: string) {
  return Boolean(res && res.contratoId === origem.contratoId &&
    res.estabelecimentoId === origem.estabelecimentoId && res.operacaoId === operacaoId &&
    (origem.documentoId === undefined || res.id === origem.documentoId));
}
export function resultadoOcrIncerto(res: Resultado | null | undefined): boolean {
  return Boolean(res && (res.persistenciaIncerta === true || res.status === "incerto" || res.motivo === "persistencia_incerta" ||
    res.incertos > 0 || res.efeitos?.documentosPersistidosIncerto > 0 || res.efeitos?.alteracoesPossiveis === true ||
    (Array.isArray(res.documentos) && res.documentos.some((d: Resultado) => resultadoOcrIncerto(d)))));
}
export function documentoOcrConfirmado(res: Resultado | null | undefined) {
  return Boolean(res && res.success === true && res.status === "concluido" &&
    res.ocrExecutado === true && res.integral === true && res.persistido === true && !resultadoOcrIncerto(res));
}
export function mensagemOcr(res: Resultado | null | undefined, origem: OrigemOcr, operacaoId: string) {
  const aviso = { sucesso: false, texto: "Conclusão integral e salvamento não foram confirmados nesta resposta. Consulte os documentos antes de tentar novamente." };
  if (!identidadeResultadoOcr(res, origem, operacaoId)) return aviso;
  if (resultadoOcrIncerto(res)) {
    const confirmados = res!.efeitos?.documentosPersistidosConfirmados;
    const incertos = res!.efeitos?.documentosPersistidosIncerto;
    const contagem = Number.isSafeInteger(confirmados) && confirmados > 0 ? ` ${confirmados} documento(s) com salvamento confirmado.` : "";
    const possiveis = Number.isSafeInteger(incertos) && incertos > 0 ? ` ${incertos} documento(s) com alterações possíveis, não confirmadas.` : " Pode haver alterações persistidas não confirmadas.";
    return { sucesso: false, texto: `Persistência OCR incerta: não foi possível confirmar o resultado da gravação.${contagem}${possiveis} A quantidade de pendências não está confirmada. Consulte os documentos por releitura somente leitura, reconcilie o estado e renove a prévia antes de nova operação. Não repita OCR automaticamente.` };
  }
  if (origem.documentoId !== undefined) {
    if (origem.ocr && documentoOcrConfirmado(res))
      return { sucesso: true, texto: "OCR integral concluído e salvamento confirmado neste documento." };
    if (!origem.ocr && res!.success === true && res!.modo === "analise_clausulas")
      return { sucesso: false, texto: "Reanálise de cláusulas retornada. Não é uma nova leitura OCR nem comprova leitura integral; consulte os pontos atualizados do documento." };
  } else {
    const docs = res!.documentos;
    const total = res!.totalPendentesOcr;
    const validos = Array.isArray(docs) && Number.isSafeInteger(total) && total > 0 && docs.length === total &&
      new Set(docs.map((d: Resultado) => d.id)).size === docs.length && docs.every((d: Resultado) =>
        origem.documentoIds.includes(d.id) && identidadeResultadoOcr(d, { ...origem, documentoId: d.id }, operacaoId) && documentoOcrConfirmado(d));
    if (validos && res!.success === true && res!.integral === true && res!.persistido === true &&
      res!.status === "concluido" && res!.concluidos === total && res!.permanecemOcr === 0 && res!.falhas === 0 && res!.cancelados === 0)
      return { sucesso: true, texto: `OCR integral concluído e salvamento confirmado em ${total} PDF(s) digitalizado(s).` };
    if (total === 0 && Array.isArray(docs) && docs.length === 0)
      return { sucesso: false, texto: "Nenhum PDF pendente de OCR foi selecionado pelo backend. Nenhuma nova leitura OCR foi confirmada." };
  }
  const efeitos = res!.efeitos?.documentosPersistidosConfirmados ?? res!.efeitos?.documentosPersistidos;
  const parcial = Number.isSafeInteger(efeitos) && efeitos > 0
    ? ` ${efeitos} documento(s) com persistência OCR reportada; há efeitos parciais, confira a leitura.` : "";
  const limites: Record<string, string> = {
    limite_bytes: "Este OCR admite PDF de até 2 MiB; o limite de upload permanece inalterado.",
    limite_paginas: "Este OCR admite PDF de até 2 páginas. Documentos maiores permanecem pendentes, sem leitura parcial gravada.",
    limite_lote: "Este OCR admite até 5 PDFs, 10 MiB e 10 páginas por lote; confira os documentos antes de executar novamente.",
    limite_operacoes: "O limite local de operações OCR está ocupado; resultados incertos exigem reconciliação somente leitura, sem repetição automática.",
  };
  if (res!.motivo && limites[res!.motivo])
    return { sucesso: false, texto: `${limites[res!.motivo]} ${aviso.texto}${parcial}` };
  const estado = res!.status === "cancelado" ? "Tentativa cancelada pelo backend."
    : res!.status === "conflito" ? "Outra operação alterou a base; revalide os documentos."
      : "Tentativa não concluída; fallback, erro ou leitura incompleta não são sucesso.";
  return { sucesso: false, texto: `${estado} ${aviso.texto}${parcial}` };
}

const chave = (procedure: any, input: any) => getQueryKey(procedure, input, "query");
export const chaveOcr = (nome: "listar" | "listarDocumentos" | "obterDocumento", input: any) =>
  chave(trpc.contratosConvenios[nome], input);

export function useContratosOcrIssue188(escopo: string, contratoId: number | null) {
  const qc = useQueryClient();
  const utils = trpc.useUtils();
  const atual = useRef({ escopo, ciclo: 0, cache: 0, montado: true });
  if (atual.current.escopo !== escopo) {
    atual.current.escopo = escopo; atual.current.ciclo++; atual.current.cache++;
  }
  const [, render] = useState(0);
  const [aviso, setAviso] = useState<{ ciclo: number; texto: string } | null>(null);
  const processando = useSyncExternalStore(assinarProcessamentoDossie,
    () => contratoDossieProcessando(contratoId), () => false);
  const protegidas = useRef(new Set<string>());
  useEffect(() => {
    atual.current.montado = true;
    const unsubscribe = qc.getQueryCache().subscribe(event => {
      if (!protegidas.current.has(hashKey(event.query.queryKey)) ||
        (event.type !== "updated" && event.type !== "removed")) return;
      // Mudanças reais da base revogam handlers; options/observer não.
      atual.current.cache++;
    });
    return () => { atual.current.montado = false; atual.current.ciclo++; atual.current.cache++; unsubscribe(); };
  }, [qc]);
  const revogar = () => { atual.current.ciclo++; atual.current.cache++; };
  const ciclo = atual.current.ciclo;
  const cache = atual.current.cache;
  const registrar = (origem: OrigemOcr | null) => {
    for (const base of origem?.bases ?? []) protegidas.current.add(hashKey(base.key));
    return origem;
  };
  const pronta = (origem: OrigemOcr | null) => Boolean(origem && atual.current.montado &&
    atual.current.ciclo === ciclo && atual.current.cache === cache &&
    !contratoDossieProcessando(origem.contratoId) && origem.bases.every(base =>
      cacheDossiePronto(qc.getQueryState(base.key), base.data)));
  const invalidarOrigem = (origem: OrigemOcr) => {
    // Invalidação conservadora em toda resposta/erro: o backend pode ter gravado
    // antes de perder o ack. Nunca usar IDs do render atual nem invalidate global.
    const tarefas = [
      utils.contratosConvenios.listarDocumentos.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.obterDossie.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.auditarCobrancaXml.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.auditarGlosasContrato.invalidate({ contratoId: origem.contratoId }),
      ...origem.documentoIds.map(id => utils.contratosConvenios.obterDocumento.invalidate({ id })),
    ];
    void Promise.allSettled(tarefas);
  };
  const executar = async (origem: OrigemOcr | null, enviar: (input: any) => Promise<unknown>) => {
    // Guarda na origem do handler, inclusive quando invocado antes do próximo render.
    if (!pronta(origem) || !origem) return;
    const finalizar = iniciarProcessamentoDossie(origem.contratoId);
    if (!finalizar) return;
    const operacao = { ...origem, documentoIds: [...origem.documentoIds], operacaoId: crypto.randomUUID(), ciclo };
    const aindaAtual = () => atual.current.montado && atual.current.ciclo === operacao.ciclo;
    let expirou = false;
    setAviso(null);
    const timer = setTimeout(() => {
      expirou = true;
      if (aindaAtual()) setAviso({ ciclo: operacao.ciclo, texto: "Prazo de acompanhamento encerrado. O backend ainda pode estar processando; nova execução permanece bloqueada até a resposta. Fechar ou interromper acompanhamento não cancela a IA." });
    }, OCR_ACOMPANHAMENTO_MS);
    try {
      const resultado = await enviar(operacao.documentoId === undefined
        ? { contratoId: operacao.contratoId, operacaoId: operacao.operacaoId }
        : { id: operacao.documentoId, operacaoId: operacao.operacaoId });
      if (aindaAtual() && !expirou && identidadeResultadoOcr(resultado as Resultado, operacao, operacao.operacaoId)) {
        const mensagem = mensagemOcr(resultado as Resultado, operacao, operacao.operacaoId);
        if (mensagem.sucesso) toast.success(mensagem.texto); else toast.warning(mensagem.texto);
      }
    } catch {
      if (aindaAtual() && !expirou) toast.error("Não foi possível confirmar esta operação de leitura/OCR. Pode haver efeitos já persistidos; consulte os documentos e revalide antes de tentar novamente.");
    } finally {
      clearTimeout(timer);
      invalidarOrigem(operacao);
      finalizar();
      if (atual.current.montado) render(n => n + 1);
    }
  };
  const interromper = () => {
    revogar();
    setAviso({ ciclo: atual.current.ciclo, texto: "Acompanhamento interrompido nesta tela. Isso não cancela a operação no backend; nova execução permanece bloqueada enquanto a resposta está pendente." });
  };
  return { registrar, pronta, executar, revogar, interromper, processando,
    aviso: aviso?.ciclo === atual.current.ciclo ? aviso.texto : null };
}

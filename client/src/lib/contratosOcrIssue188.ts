import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hashKey, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { assinarProcessamentoDossie, cacheDossiePronto, contratoDossieProcessando,
  iniciarProcessamentoDossie } from "@/lib/contratoDossieIssue182";
import { contagemOcr, leituraLocalIntegral, mensagemCandidatosOcrLocal, registroOcr,
  OCR_LOCAL_LIMITES, type MetodoOcr } from "@/lib/contratosOcrLocal";

// Prazo de acompanhamento, NÃO cancelamento HTTP/LLM/motor local. Jamais solta
// um lock enquanto a promessa originária está pendente (inclusive após unmount).
export const OCR_ACOMPANHAMENTO_MS = 185_000;
type Base = { key: QueryKey; data: unknown };
export type OrigemOcr = {
  contratoId: number; estabelecimentoId: number; documentoId?: number;
  documentoIds: number[]; ocr: boolean; bases: Base[]; metodo?: MetodoOcr;
};
export function identidadeResultadoOcr(valor: unknown,
  origem: OrigemOcr, operacaoId: string) {
  const res = registroOcr(valor);
  return Boolean(res && res.contratoId === origem.contratoId &&
    res.estabelecimentoId === origem.estabelecimentoId && res.operacaoId === operacaoId &&
    (origem.documentoId === undefined || res.id === origem.documentoId) &&
    (origem.metodo === "local" ? res.metodo === "local" : res.metodo === undefined || res.metodo === "ia"));
}
export function resultadoOcrIncerto(valor: unknown): boolean {
  const res = registroOcr(valor);
  const efeitos = registroOcr(res?.efeitos);
  return Boolean(res && (res.persistenciaIncerta === true || res.status === "incerto" || res.motivo === "persistencia_incerta" ||
    (contagemOcr(res.incertos) && res.incertos > 0) ||
    (contagemOcr(efeitos?.documentosPersistidosIncerto) && efeitos.documentosPersistidosIncerto > 0) || efeitos?.alteracoesPossiveis === true ||
    (Array.isArray(res.documentos) && res.documentos.some(resultadoOcrIncerto))));
}
export function documentoOcrConfirmado(valor: unknown) {
  const res = registroOcr(valor);
  return Boolean(res && res.success === true && res.status === "concluido" &&
    res.ocrExecutado === true && res.integral === true && res.persistido === true && !resultadoOcrIncerto(res));
}
export function mensagemOcr(valor: unknown, origem: OrigemOcr, operacaoId: string) {
  const res = registroOcr(valor);
  const local = origem.metodo === "local";
  const aviso = { sucesso: false, texto: "Conclusão integral e salvamento não foram confirmados nesta resposta. Consulte os documentos antes de tentar novamente." };
  if (!res || !identidadeResultadoOcr(res, origem, operacaoId)) return aviso;
  const efeitos = registroOcr(res.efeitos);
  if (resultadoOcrIncerto(res)) {
    const confirmados = efeitos?.documentosPersistidosConfirmados;
    const incertos = efeitos?.documentosPersistidosIncerto;
    const contagem = contagemOcr(confirmados) && confirmados > 0 ? ` ${confirmados} documento(s) com salvamento confirmado.` : "";
    const possiveis = contagemOcr(incertos) && incertos > 0 ? ` ${incertos} documento(s) com alterações possíveis, não confirmadas.` : " Pode haver alterações persistidas não confirmadas.";
    return { sucesso: false, texto: `Persistência OCR incerta: não foi possível confirmar o resultado da gravação.${contagem}${possiveis} A quantidade de pendências não está confirmada. Consulte os documentos por releitura somente leitura, reconcilie o estado e renove a prévia antes de nova operação. Não repita OCR automaticamente.` };
  }
  if (origem.documentoId !== undefined) {
    if (origem.ocr && documentoOcrConfirmado(res) && (!local || leituraLocalIntegral(res))) {
      const texto = local ? "OCR local integral concluído e salvamento confirmado neste documento." : "OCR integral concluído e salvamento confirmado neste documento.";
      return local ? mensagemCandidatosOcrLocal(res, texto) : { sucesso: true, texto };
    }
    if (!origem.ocr && !local && res.success === true && res.modo === "analise_clausulas")
      return { sucesso: false, texto: "Reanálise de cláusulas retornada. Não é uma nova leitura OCR nem comprova leitura integral; consulte os pontos atualizados do documento." };
  } else {
    const docs = res.documentos;
    const total = res.totalPendentesOcr;
    const validos = Array.isArray(docs) && contagemOcr(total) && total > 0 && docs.length === total &&
      new Set(docs.map(d => registroOcr(d)?.id)).size === docs.length && docs.every(valorDocumento => {
        const d = registroOcr(valorDocumento);
        return d && typeof d.id === "number" && origem.documentoIds.includes(d.id) &&
          identidadeResultadoOcr(d, { ...origem, documentoId: d.id }, operacaoId) && documentoOcrConfirmado(d) &&
          (!local || leituraLocalIntegral(d));
      });
    const loteLocalValido = !local || (Array.isArray(docs) && docs.length <= OCR_LOCAL_LIMITES.documentosLote &&
      docs.reduce((soma: number, d: unknown) => soma + Number(registroOcr(d)?.paginasLidas), 0) <= OCR_LOCAL_LIMITES.paginasLote &&
      docs.every(d => contagemOcr(registroOcr(d)?.itensIdentificados)) &&
      docs.reduce((soma: number, d: unknown) => soma + Number(registroOcr(d)?.itensIdentificados), 0) === res.itensIdentificados);
    if (validos && loteLocalValido && res.success === true && res.integral === true && res.persistido === true &&
      res.status === "concluido" && res.concluidos === total && res.permanecemOcr === 0 && res.falhas === 0 && res.cancelados === 0) {
      const texto = `${local ? "OCR local" : "OCR"} integral concluído e salvamento confirmado em ${total} PDF(s) digitalizado(s).`;
      return local ? mensagemCandidatosOcrLocal(res, texto) : { sucesso: true, texto };
    }
    if (total === 0 && Array.isArray(docs) && docs.length === 0)
      return { sucesso: false, texto: "Nenhum PDF pendente de OCR foi selecionado pelo backend. Nenhuma nova leitura OCR foi confirmada." };
  }
  const persistidos = efeitos?.documentosPersistidosConfirmados ?? efeitos?.documentosPersistidos;
  const parcial = contagemOcr(persistidos) && persistidos > 0
    ? ` ${persistidos} documento(s) com persistência OCR reportada; há efeitos parciais, confira a leitura.` : "";
  const limites: Record<string, string> = local ? {
    limite_bytes: "O OCR local admite PDF de até 32 MiB; o limite de upload permanece inalterado.",
    limite_paginas: "O OCR local admite PDF de até 25 páginas. Documentos maiores permanecem pendentes, sem leitura parcial gravada.",
    limite_lote: "O OCR local admite até 3 PDFs, 32 MiB e 25 páginas no total por lote.",
    limite_operacoes: "O limite de operações OCR está ocupado; reconcilie resultados incertos somente por leitura.",
  } : {
    limite_bytes: "Este OCR admite PDF de até 2 MiB; o limite de upload permanece inalterado.",
    limite_paginas: "Este OCR admite PDF de até 2 páginas. Documentos maiores permanecem pendentes, sem leitura parcial gravada.",
    limite_lote: "Este OCR admite até 5 PDFs, 10 MiB e 10 páginas por lote; confira os documentos antes de executar novamente.",
    limite_operacoes: "O limite local de operações OCR está ocupado; resultados incertos exigem reconciliação somente leitura, sem repetição automática.",
  };
  if (typeof res.motivo === "string" && limites[res.motivo])
    return { sucesso: false, texto: `${limites[res.motivo]} ${aviso.texto}${parcial}` };
  const estado = res.status === "cancelado" ? "Tentativa cancelada pelo backend."
    : res.status === "conflito" ? "Outra operação alterou a base; revalide os documentos."
      : "Tentativa não concluída; fallback, erro ou leitura incompleta não são sucesso.";
  return { sucesso: false, texto: `${estado} ${aviso.texto}${parcial}${local ? " Sem fallback automático para IA. Confira códigos e valores no PDF original antes de usar a tabela." : ""}` };
}

export function chaveOcr(nome: "listar" | "listarDocumentos" | "obterDocumento",
  input: { estabelecimentoId?: number; contratoId?: number; id?: number }) {
  if (nome === "listar") return getQueryKey(trpc.contratosConvenios.listar, { estabelecimentoId: input.estabelecimentoId }, "query");
  if (nome === "listarDocumentos") return getQueryKey(trpc.contratosConvenios.listarDocumentos, { contratoId: input.contratoId ?? 0 }, "query");
  return getQueryKey(trpc.contratosConvenios.obterDocumento, { id: input.id ?? 0 }, "query");
}
type TransporteOcr = {
  metodo: MetodoOcr;
  documento?: (input: { id: number; operacaoId: string }) => Promise<unknown>;
  lote?: (input: { contratoId: number; operacaoId: string }) => Promise<unknown>;
};
export function useContratosOcrIssue188(escopo: string, contratoId: number | null) {
  const qc = useQueryClient();
  const utils = trpc.useUtils();
  const atual = useRef({ escopo, ciclo: 0, cache: 0, montado: true });
  if (atual.current.escopo !== escopo) {
    atual.current.escopo = escopo; atual.current.ciclo++; atual.current.cache++;
  }
  const [, render] = useState(0);
  const [aviso, setAviso] = useState<{ ciclo: number; texto: string } | null>(null);
  const [metodoEmCurso, setMetodoEmCurso] = useState<MetodoOcr | null>(null);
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
    // IDs congelados, nunca os do render atual. Invalidar em qualquer ack/erro.
    const tarefas = [
      utils.contratosConvenios.listarDocumentos.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.obterDossie.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.auditarCobrancaXml.invalidate({ contratoId: origem.contratoId }),
      utils.contratosConvenios.auditarGlosasContrato.invalidate({ contratoId: origem.contratoId }),
      ...origem.documentoIds.map(id => utils.contratosConvenios.obterDocumento.invalidate({ id })),
    ];
    void Promise.allSettled(tarefas);
  };
  const executar = async (origem: OrigemOcr | null, enviar: TransporteOcr) => {
    if (!pronta(origem) || !origem || (origem.metodo ?? "ia") !== enviar.metodo ||
      (enviar.metodo === "local" && !origem.ocr) ||
      (origem.documentoId === undefined ? !enviar.lote : !enviar.documento)) return;
    const finalizar = iniciarProcessamentoDossie(origem.contratoId);
    if (!finalizar) return;
    const operacao = Object.freeze({ ...origem, metodo: enviar.metodo,
      documentoIds: Object.freeze([...origem.documentoIds]),
      bases: Object.freeze(origem.bases.map(base => Object.freeze({ ...base }))),
      operacaoId: crypto.randomUUID(), ciclo });
    const origemCongelada: OrigemOcr = { ...operacao, documentoIds: [...operacao.documentoIds], bases: [...operacao.bases] };
    const aindaAtual = () => atual.current.montado && atual.current.ciclo === operacao.ciclo &&
      (operacao.metodo !== "local" || (atual.current.cache === cache && operacao.bases.every(base =>
        cacheDossiePronto(qc.getQueryState(base.key), base.data))));
    let expirou = false;
    setAviso(null); setMetodoEmCurso(operacao.metodo);
    const timer = setTimeout(() => {
      expirou = true;
      if (aindaAtual()) setAviso({ ciclo: operacao.ciclo, texto: `Prazo de acompanhamento encerrado. O backend ainda pode estar processando; nova execução permanece bloqueada até a resposta. Fechar ou interromper acompanhamento não cancela ${operacao.metodo === "local" ? "o OCR local" : "a IA"}. Não repita automaticamente.` });
    }, OCR_ACOMPANHAMENTO_MS);
    try {
      const resultado = operacao.documentoId === undefined
        ? await enviar.lote!({ contratoId: operacao.contratoId, operacaoId: operacao.operacaoId })
        : await enviar.documento!({ id: operacao.documentoId, operacaoId: operacao.operacaoId });
      if (aindaAtual() && !expirou && identidadeResultadoOcr(resultado, origemCongelada, operacao.operacaoId)) {
        const mensagem = mensagemOcr(resultado, origemCongelada, operacao.operacaoId);
        if (mensagem.sucesso) toast.success(mensagem.texto); else toast.warning(mensagem.texto);
      }
    } catch {
      if (aindaAtual() && !expirou) toast.error("Não foi possível confirmar esta operação de leitura/OCR. Pode haver efeitos já persistidos; consulte os documentos e revalide antes de tentar novamente. Não há repetição nem fallback automático.");
    } finally {
      clearTimeout(timer);
      invalidarOrigem(origemCongelada);
      finalizar();
      if (atual.current.montado) { setMetodoEmCurso(null); render(n => n + 1); }
    }
  };
  const interromper = () => {
    revogar();
    setAviso({ ciclo: atual.current.ciclo, texto: "Acompanhamento interrompido nesta tela. Isso não cancela a operação no backend; nova execução permanece bloqueada enquanto a resposta está pendente." });
  };
  return { registrar, pronta, executar, revogar, interromper, processando, metodoEmCurso,
    aviso: aviso?.ciclo === atual.current.ciclo ? aviso.texto : null };
}

// OCR local de PDFs já importados. Nenhum upload, IA ou publicação de preços.
export const OCR_LOCAL_LIMITES = Object.freeze({
  bytesPdf: 32 * 1024 * 1024, paginasPdf: 25, documentosLote: 3,
  bytesLote: 32 * 1024 * 1024, paginasLote: 25,
  prazoPdfMs: 75_000, prazoLoteMs: 150_000,
});
export const OCR_LOCAL_AVISO = "OCR local, sem IA e sem reimportar o PDF. Limites: 32 MiB e 25 páginas por PDF (75 s); lote de até 3 PDFs, 32 MiB e 25 páginas no total (150 s). Itens identificados são candidatos do indexador, não preços confirmados. Sempre confira códigos e valores no PDF original antes de usar a tabela. A leitura pode não identificar todos os itens. A IA continua disponível como alternativa separada, nunca automática.";
export type MetodoOcr = "ia" | "local";
export type RegistroOcr = Record<string, unknown>;
export function registroOcr(valor: unknown): RegistroOcr | null {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor)
    ? valor as RegistroOcr : null;
}
export function contagemOcr(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;
}
export function documentoPendenteOcrLocal(documento: {
  status: string; textoExtraido?: string | null; ocrPendente?: boolean;
} | null | undefined): boolean {
  // Metadado canônico permite reconhecer texto curto sem expô-lo na listagem.
  // Ausência de texto/metadado não equivale a texto vazio nem autoriza outro estado.
  return Boolean(documento && (documento.status === "ocr_necessario" || documento.status === "concluido") &&
    (documento.status === "ocr_necessario" ||
      documento.ocrPendente === true ||
      (typeof documento.textoExtraido === "string" && documento.textoExtraido.trim().length < 80)));
}
export function leituraLocalIntegral(res: RegistroOcr): boolean {
  return res.metodo === "local" && contagemOcr(res.paginasTotal) &&
    res.paginasTotal > 0 && res.paginasTotal <= OCR_LOCAL_LIMITES.paginasPdf &&
    res.paginasLidas === res.paginasTotal;
}
export function mensagemCandidatosOcrLocal(res: RegistroOcr, textoSalvamento: string) {
  if (!contagemOcr(res.itensIdentificados)) return { sucesso: false,
    texto: `${textoSalvamento} A quantidade de itens candidatos não foi confirmada; não há confirmação de preços publicados. Confira códigos e valores no PDF original antes de usar a tabela.` };
  if (res.itensIdentificados === 0) return { sucesso: false,
    texto: `${textoSalvamento} Nenhum item candidato foi identificado pelo indexador. Isso não significa que o PDF não tenha itens nem que a tabela esteja pronta. Nenhum preço é confirmado por esta resposta; confira códigos e valores no PDF original antes de usar a tabela.` };
  return { sucesso: true,
    texto: `${textoSalvamento} ${res.itensIdentificados} item(ns) candidato(s) identificado(s) pelo indexador — não são preços confirmados ou publicados. A leitura pode não identificar todos os itens. Confira códigos e valores no PDF original antes de usar a tabela.` };
}

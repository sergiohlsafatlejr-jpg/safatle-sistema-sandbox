export const GLOSA_ACATADA_COBERTURA = "Somente recebimentos comprovados com vínculo direto e único ao recurso, no mesmo hospital, convênio, guia e código. Sem comprovação, vínculos ambíguos e registros inválidos ficam fora do total; não há rateio de recursos compartilhados. Decisão, deferimento, textos e datas de aceite não comprovam pagamento.";

type Registro = Record<string, unknown>;
const registro = (valor: unknown): Registro => valor && typeof valor === "object" ? valor as Registro : {};

/** Contrato monetário canônico: string não negativa, duas casas, sem coerção. */
export function centavosGlosaAcatada(valor: unknown): bigint | undefined {
  if (typeof valor !== "string" || valor.length > 128 || !/^(0|[1-9]\d*)\.\d{2}$/.test(valor)) return undefined;
  return BigInt(valor.replace(".", ""));
}

export function formatarGlosaAcatada(valor: unknown): string {
  const centavos = centavosGlosaAcatada(valor);
  if (centavos === undefined) return "Indisponível";
  const inteiro = (centavos / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$ ${inteiro},${(centavos % 100n).toString().padStart(2, "0")}`;
}

const contagem = (valor: unknown): number | undefined =>
  typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0 ? valor : undefined;

/** Não soma aprovação/recurso/aceite; usa apenas o contrato explícito do resumo. */
export function resumoGlosaAcatadaExibicao(valor: unknown) {
  const r = registro(valor);
  const centavos = centavosGlosaAcatada(r.totalValorGlosaAcatada);
  const pagos = contagem(r.totalItensGlosaAcatada);
  const semComprovacao = contagem(r.totalItensAcatamentoSemComprovacao);
  const ambiguos = contagem(r.totalItensAcatamentoAmbiguo);
  const invalidos = contagem(r.totalItensAcatamentoInvalido);
  const disponivel = centavos !== undefined && pagos !== undefined && semComprovacao !== undefined &&
    ambiguos !== undefined && invalidos !== undefined && (centavos > 0n ? pagos > 0 : pagos === 0);
  return { disponivel, valor: disponivel ? formatarGlosaAcatada(r.totalValorGlosaAcatada) : "Indisponível", pagos, semComprovacao, ambiguos, invalidos };
}

export function grupoGlosaAcatadaExibicao(valor: unknown) {
  const r = registro(valor);
  const centavos = centavosGlosaAcatada(r.glosaAcatadaValor);
  const quantidade = contagem(r.qtdGlosasAcatadas);
  const disponivel = centavos !== undefined && quantidade !== undefined && (centavos > 0n ? quantidade > 0 : quantidade === 0);
  return { disponivel, valor: disponivel ? formatarGlosaAcatada(r.glosaAcatadaValor) : "Indisponível", quantidade };
}

function centavosGlosaOriginal(valor: unknown): bigint | undefined {
  const texto = typeof valor === "number" && Number.isFinite(valor) && valor >= 0 ? valor.toFixed(2) : valor;
  if (typeof texto !== "string" || !/^\d+(\.\d{1,2})?$/.test(texto) || texto.length > 128) return undefined;
  const [inteiro, fracao = ""] = texto.split(".");
  return BigInt(inteiro) * 100n + BigInt(fracao.padEnd(2, "0"));
}

/** A situação paga vem da prova no servidor, nunca de flags, textos ou datas de aceite. */
export function detalheGlosaAcatadaExibicao(valor: unknown) {
  const r = registro(valor);
  const centavos = centavosGlosaAcatada(r.glosaAcatadaValor);
  const situacao = r.glosaAcatadaSituacao;
  const paga = situacao === "paga" && centavos !== undefined && centavos > 0n;
  const glosa = centavosGlosaOriginal(r.valorGlosa);
  const parcial = paga && glosa !== undefined && centavos < glosa;
  const ausente = centavos === undefined || !["paga", "sem_comprovacao", "vinculo_ambiguo", "registro_invalido"].includes(String(situacao)) ||
    (situacao === "paga" && !paga) || (!paga && centavos !== 0n);
  const observacao = ausente ? "Pagamento indisponível" : paga ? (parcial ? "Pagamento parcial da glosa" : "Pagamento comprovado") :
    situacao === "vinculo_ambiguo" ? "Vínculo ambíguo — fora do total" : situacao === "registro_invalido" ? "Registro inválido — fora do total" : "Sem comprovação de pagamento";
  return { paga, parcial, disponivel: !ausente, valor: ausente ? "Indisponível" : formatarGlosaAcatada(r.glosaAcatadaValor), observacao };
}

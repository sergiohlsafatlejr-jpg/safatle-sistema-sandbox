export const GLOSA_ACATADA_COBERTURA = "Inclui recebimentos registrados com vínculo direto e único ao recurso, no mesmo hospital, convênio, guia e código, e recuperações informadas na orientação somente nos padrões legados reconhecidos pelo servidor: P1 Recurso ACATADO TOTAL ... R$ <valor> recuperado, P2 Recurso acatado – R$ <valor> recuperado, P3 Amil com referência ao portal, pagamento informado e saldo restante separado e P4 Amil com pagamento total informado, sem saldo, igual à glosa do próprio item. No P3, somente o valor recuperado é somado; o saldo e o julgamento Acatado Total (100%) não são convertidos em pagamento. O P3 também admite a orientação fechada de Acatado Parcial, sem somar seu saldo. No P4, data de pagamento válida e valor integral são obrigatórios; o julgamento isolado não comprova pagamento. A repetição reconhecida da mesma recuperação conta uma única vez. A orientação é origem textual confirmada de pagamento ao hospital, não conciliação bancária nem extrato. Sem confirmação, vínculos ambíguos, registros inválidos e fontes conflitantes ficam fora do total; não há rateio de recursos compartilhados. A parcela manual diagnóstica não é somada ao valor combinado. Decisão, deferimento, textos fora desses padrões e datas de aceite não comprovam pagamento.";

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

/** Não soma aprovação/recurso/aceite/manual diagnóstico; usa o resumo explícito. */
export function resumoGlosaAcatadaExibicao(valor: unknown) {
  const r = registro(valor);
  const centavos = centavosGlosaAcatada(r.totalValorGlosaAcatada);
  const pagos = contagem(r.totalItensGlosaAcatada);
  const semComprovacao = contagem(r.totalItensAcatamentoSemComprovacao);
  const ambiguos = contagem(r.totalItensAcatamentoAmbiguo);
  const invalidos = contagem(r.totalItensAcatamentoInvalido);
  const conflitoPresente = r.totalItensAcatamentoConflito !== undefined;
  const conflitos = contagem(r.totalItensAcatamentoConflito);
  const disponivel = centavos !== undefined && pagos !== undefined && semComprovacao !== undefined &&
    ambiguos !== undefined && invalidos !== undefined && (!conflitoPresente || conflitos !== undefined) &&
    (centavos > 0n ? pagos > 0 : pagos === 0);
  return { disponivel, valor: disponivel ? formatarGlosaAcatada(r.totalValorGlosaAcatada) : "Indisponível", pagos, semComprovacao, ambiguos, invalidos,
    ...(conflitoPresente ? { conflitos } : {}) };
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

/** Data civil textual P1, sem fuso e sem recorrer às datas da análise/manual. */
function dataTextualExibicao(valor: unknown): string | undefined {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return undefined;
  const [ano, mes, dia] = valor.split("-").map(Number);
  if (ano < 1000 || mes < 1 || mes > 12 || dia < 1) return undefined;
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  const dias = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (dia > dias[mes - 1]) return undefined;
  return `${valor.slice(8, 10)}/${valor.slice(5, 7)}/${valor.slice(0, 4)}`;
}

/** Situação e valor vêm do servidor. Não interpreta orientação, flags ou datas de aceite. */
export function detalheGlosaAcatadaExibicao(valor: unknown) {
  const r = registro(valor);
  const centavos = centavosGlosaAcatada(r.glosaAcatadaValor);
  const situacao = r.glosaAcatadaSituacao;
  const pagoValido = situacao === "paga" && centavos !== undefined && centavos > 0n;
  // Parcela diagnóstica opcional: validar se presente, nunca somar nem substituir.
  const manualInvalido = r.glosaAcatadaManualValor !== undefined && centavosGlosaAcatada(r.glosaAcatadaManualValor) === undefined;
  const ausente = centavos === undefined || !["paga", "sem_comprovacao", "vinculo_ambiguo", "registro_invalido", "conflito"].includes(String(situacao)) ||
    (situacao === "paga" && !pagoValido) || (!pagoValido && centavos !== 0n) || manualInvalido;
  const paga = !ausente && pagoValido;
  const glosa = centavosGlosaOriginal(r.valorGlosa);
  const parcial = paga && glosa !== undefined && centavos < glosa;
  // Origem omitida/nula/desconhecida mantém compatibilidade sem inventar nota ou recebimento.
  const origem = paga ? r.glosaAcatadaFonte === "orientacao_legada" ? "Recuperação informada na orientação" :
    r.glosaAcatadaFonte === "recebimento_manual" ? "Recebimento manual registrado" : undefined : undefined;
  const dataTextual = paga && r.glosaAcatadaFonte === "orientacao_legada" ? dataTextualExibicao(r.glosaAcatadaDataTextual) : undefined;
  const observacao = ausente ? "Pagamento indisponível" : paga ? (parcial ? "Pagamento parcial da glosa" : "Pagamento informado pelo servidor") :
    situacao === "conflito" ? "Fontes conflitantes — fora do total" : situacao === "vinculo_ambiguo" ? "Vínculo ambíguo — fora do total" : situacao === "registro_invalido" ? "Registro inválido — fora do total" : "Sem comprovação de pagamento";
  return { paga, parcial, disponivel: !ausente, valor: ausente ? "Indisponível" : formatarGlosaAcatada(r.glosaAcatadaValor), observacao, origem, dataTextual };
}

import { and, eq } from "drizzle-orm";
import { contasConvenioItens, fabricaContas } from "../drizzle/schema";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { enriquecerCobrancaContratualPorItem, type CamposCobrancaContratual } from "./faturamentoDossieIssue182";
import { lerXmlCanonicoParaContrato } from "./cobrancaContratualXmlCanonico";

export type ItemContaParaContrato = {
  convenioId?: unknown;
  dataExecucao?: unknown;
  codigoItem?: unknown;
  codigoItemTuss?: unknown;
  quantidade?: unknown;
  valorTotal?: unknown;
};

/** Somente aviso: usa o total XML autoritativo sem mudar valores, status ou decisões. */
export async function enriquecerItensContaComContrato<T extends ItemContaParaContrato>(
  db: BancoContratosPreco,
  estabelecimentoId: number,
  itens: readonly T[],
): Promise<Array<T & CamposCobrancaContratual>> {
  const enriquecidos = await enriquecerCobrancaContratualPorItem(db, estabelecimentoId, itens.map(item => ({
    convenioId: item.convenioId,
    dataExecucao: item.dataExecucao,
    codigoItem: item.codigoItem,
    codigoItemTuss: item.codigoItemTuss,
    quantidade: item.quantidade,
    valorFaturado: item.valorTotal,
  })));
  // Alinhamento por índice mantém itens/códigos repetidos; nenhum campo temporário é publicado.
  return itens.map((item, indice) => {
    const e = enriquecidos[indice];
    return {
      ...item,
      valorContratadoTabela: e.valorContratadoTabela,
      valorContratadoTotal: e.valorContratadoTotal,
      diferencaContratoXml: e.diferencaContratoXml,
      statusAuditoriaContrato: e.statusAuditoriaContrato,
      statusCobrancaContrato: e.statusCobrancaContrato,
    };
  });
}

type ItemXml = typeof contasConvenioItens.$inferSelect;
function semComparacao(itens: readonly ItemXml[], status: "indeterminado" | "indisponivel"): Array<ItemXml & CamposCobrancaContratual> {
  return itens.map(item => ({ ...item, valorContratadoTabela: null, valorContratadoTotal: null, diferencaContratoXml: null,
    statusAuditoriaContrato: status, statusCobrancaContrato: status === "indisponivel" ? "auditoria_indisponivel" : "indeterminado" }));
}
function mesmoValor(a: unknown, b: unknown): boolean {
  return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
}

/** O recorte legado permanece visível; somente itens comprovados do XML atual recebem o aviso. */
export async function enriquecerItensXmlAtuaisComContrato(
  db: BancoContratosPreco, estabelecimentoId: number, itens: readonly ItemXml[],
): Promise<Array<ItemXml & CamposCobrancaContratual>> {
  if (!itens.length) return [];
  const indeterminado = () => semComparacao(itens, "indeterminado");
  try {
    const primeiro = itens[0];
    const convenioId = primeiro.convenioId, numeroLote = primeiro.numeroLote;
    if (!Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0 || estabelecimentoId === 2160001
      || convenioId === null || !Number.isSafeInteger(convenioId) || convenioId <= 0
      || !primeiro.numeroConta || !numeroLote) return indeterminado();
    // Sem filtro por arquivo: o arquivo escolhido pela leitura legada não prova a conta vigente.
    const contas = await db.select().from(fabricaContas).where(and(
      eq(fabricaContas.hospitalEstabelecimentoId, estabelecimentoId), eq(fabricaContas.convenioId, convenioId),
      eq(fabricaContas.numeroGuia, primeiro.numeroConta), eq(fabricaContas.numeroLote, numeroLote),
    ));
    if (contas.length !== 1) return indeterminado();
    const conta = contas[0];
    if (itens.some(item => item.origem !== "XML" || item.estabelecimentoId !== estabelecimentoId
      || item.convenioId !== convenioId || item.numeroConta !== conta.numeroGuia || item.numeroLote !== conta.numeroLote
      || item.arquivoId !== Number(conta.arquivoXmlFinalId))) return indeterminado();
    const canonico = await lerXmlCanonicoParaContrato(db, conta);
    if (!canonico) return indeterminado();
    // O filtro por tipo pode ser um subconjunto, mas todos os campos usados na comparação devem ser canônicos.
    const campos = ["id", "origem", "estabelecimentoId", "convenioId", "numeroConta", "numeroLote", "arquivoId", "competencia",
      "dataExecucao", "codigoItem", "codigoItemTuss", "quantidade", "valorTotal"] as const;
    const atuais = new Map(canonico.itens.map(item => [item.id, item]));
    if (new Set(itens.map(item => item.id)).size !== itens.length || itens.some(item => {
      const atual = atuais.get(item.id);
      return !atual || campos.some(campo => !mesmoValor(item[campo], atual[campo]));
    })) return indeterminado();
    const enriquecidos = await enriquecerItensContaComContrato(db, estabelecimentoId, itens);
    // Preços podem demorar: versão/ponteiros são conferidos novamente antes de publicar qualquer valor.
    if (!await canonico.versaoVigente()) return indeterminado();
    return enriquecidos;
  } catch {
    return semComparacao(itens, "indisponivel");
  }
}

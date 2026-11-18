import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { enriquecerCobrancaContratualPorItem, type CamposCobrancaContratual } from "./faturamentoDossieIssue182";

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

import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { exigirAcessoEstabelecimento } from "./recursoGlosaPermissions";
import { enriquecerGlosasConciliacaoComTabelasETipo } from "./glosaContratualDemonstrativo";
import {
  confirmarAfetados, linhasConfirmadas, preflightJustificativasConciliacao,
  lerJustificativaBloqueada, gravarJustificativaCompativel,
} from "./justificativasConciliacaoCompat";
function id(valor: number): void {
  if (!Number.isSafeInteger(valor) || valor <= 0) throw new Error("Identidade inválida");
}
function moeda(valor: unknown): Decimal {
  if ((typeof valor !== "number" && typeof valor !== "string") || !/^\d+(?:\.\d{1,2})?$/.test(String(valor))) {
    throw new Error("Valor financeiro inválido");
  }
  const n = new Decimal(valor);
  if (!n.isFinite() || n.isNegative() || n.gt("9999999999.99")) throw new Error("Valor financeiro inválido");
  return n;
}
function estadoElegivel(item: Record<string, any>, estabelecimentoId: number): void {
  if (Number(item.estabelecimentoId) !== estabelecimentoId || !Number.isSafeInteger(Number(item.id)) ||
      !["glosa_parcial", "glosa_total"].includes(item.statusConciliacao) ||
      ![null, 0, "0"].includes(item.glosaAceita) || ![null, 0, "0"].includes(item.xmlRecursoGerado) ||
      item.xmlRecursoLoteId !== null || ![null, "", "iniciado"].includes(item.statusRecursoItem) ||
      !String(item.numeroGuia ?? "").trim() || String(item.numeroGuia).length > 50 ||
      (item.codigoItem !== null && (typeof item.codigoItem !== "string" || item.codigoItem.length > 50)) ||
      !moeda(item.valorGlosa).gt(0)) throw new Error("Item fora do escopo, aceito, reservado ou estado desconhecido");
}
async function lerItem(tx: any, estabelecimentoId: number, itemId: number) {
  const [rows] = await tx.execute(sql`SELECT ca.* FROM conciliados_automatico ca
    WHERE ca.estabelecimentoId = ${estabelecimentoId} AND ca.id = ${itemId} FOR UPDATE`);
  const itens = linhasConfirmadas(rows);
  if (itens.length !== 1 || Number(itens[0].id) !== itemId) throw new Error("Pertencimento do item não confirmado");
  const item = itens[0];
  estadoElegivel(item, estabelecimentoId);
  const [vinculos] = await tx.execute(sql`SELECT conciliadoId FROM recursos_glosa_itens
    WHERE conciliadoId = ${itemId} FOR UPDATE`);
  if (linhasConfirmadas(vinculos).length) throw new Error("Item já vinculado a recurso");
  return item;
}
async function atualizarItem(tx: any, item: Record<string, any>, texto: string, valor: string | null, financeiro: boolean) {
  const status = texto ? "iniciado" : null;
  if (item.statusRecursoItem !== status || (financeiro && !moeda(item.valorRecurso ?? 0).eq(valor!))) {
    confirmarAfetados(await tx.execute(sql`UPDATE conciliados_automatico
      SET statusRecursoItem = ${status} ${financeiro ? sql`, valorRecurso = ${valor}` : sql``}
      WHERE estabelecimentoId = ${item.estabelecimentoId} AND id = ${item.id}
        AND statusConciliacao IN ('glosa_parcial', 'glosa_total')
        AND (glosaAceita IS NULL OR glosaAceita = 0)
        AND (xmlRecursoGerado IS NULL OR xmlRecursoGerado = 0) AND xmlRecursoLoteId IS NULL
        AND statusRecursoItem <=> ${item.statusRecursoItem} AND valorRecurso <=> ${item.valorRecurso}
        AND valorGlosa = ${item.valorGlosa} AND valorPago <=> ${item.valorPago}
        AND convenioId <=> ${item.convenioId} AND dataExecucao <=> ${item.dataExecucao}
        AND quantidade <=> ${item.quantidade} AND codigoItem <=> ${item.codigoItem}
        AND NOT EXISTS (SELECT 1 FROM recursos_glosa_itens rgi WHERE rgi.conciliadoId = conciliados_automatico.id)`), 1);
  }
  const depois = await lerItem(tx, Number(item.estabelecimentoId), Number(item.id));
  const alterados = new Set(["statusRecursoItem", ...(financeiro ? ["valorRecurso"] : []), "updatedAt", "atualizadoEm"]);
  const igual = (a: unknown, b: unknown) => a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
  if (depois.statusRecursoItem !== status || (financeiro && !moeda(depois.valorRecurso).eq(valor!)) ||
      Object.keys(item).some(k => !alterados.has(k) && !igual(item[k], depois[k]))) {
    throw new Error("Estado após escrita não confirmado");
  }
  return depois;
}
async function auditar(tx: any, item: Record<string, any>, userId: number, antes: object, depois: object) {
  confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
    (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
    VALUES ('conciliados_automatico', ${item.id}, 'update', ${userId}, ${item.estabelecimentoId},
      ${JSON.stringify(antes)}, ${JSON.stringify(depois)})`), 1);
}
export async function salvarJustificativaConciliacaoSegura(db: any, params: {
  estabelecimentoId: number; conciliadoId: number; justificativa: string; userId: number;
}) {
  id(params.estabelecimentoId); id(params.conciliadoId); id(params.userId);
  if (typeof params.justificativa !== "string" || params.justificativa.length > 1000) throw new Error("Justificativa inválida");
  if (typeof db.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  return db.transaction(async (tx: any) => {
    await exigirAcessoEstabelecimento(params.userId, params.estabelecimentoId, "editar", tx);
    const item = await lerItem(tx, params.estabelecimentoId, params.conciliadoId);
    const compat = await preflightJustificativasConciliacao(tx, params.estabelecimentoId, true);
    const antes = await lerJustificativaBloqueada(tx, compat, item);
    const texto = params.justificativa.trim();
    const valor = item.valorRecurso == null ? null : moeda(item.valorRecurso).toFixed(2);
    const depois = await atualizarItem(tx, item, texto, valor, false);
    await gravarJustificativaCompativel(tx, compat, item, antes, texto, params.userId, "manual", valor);
    await auditar(tx, item, params.userId,
      { justificativa: antes.texto, statusRecursoItem: item.statusRecursoItem, valorRecurso: valor },
      { justificativa: texto, statusRecursoItem: depois.statusRecursoItem, valorRecurso: valor });
    return { success: true, statusRecursoItem: depois.statusRecursoItem };
  });
}
export async function aplicarSugestaoConciliacaoSegura(db: any, params: {
  estabelecimentoId: number; conciliadoIds: number[]; sobrescreverJustificativa?: boolean; userId: number;
}) {
  id(params.estabelecimentoId); id(params.userId);
  if (!Array.isArray(params.conciliadoIds) || !params.conciliadoIds.length || params.conciliadoIds.length > 500) throw new Error("Seleção inválida");
  params.conciliadoIds.forEach(id);
  const ids = [...new Set(params.conciliadoIds)].sort((a, b) => a - b);
  if (params.sobrescreverJustificativa && ids.length !== 1) throw new Error("Substituição explícita somente por item");
  if (typeof db.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  return db.transaction(async (tx: any) => {
    await exigirAcessoEstabelecimento(params.userId, params.estabelecimentoId, "editar", tx);
    const itens = [];
    for (const itemId of ids) itens.push(await lerItem(tx, params.estabelecimentoId, itemId));
    const compat = await preflightJustificativasConciliacao(tx, params.estabelecimentoId, true);
    const enriquecidas = await enriquecerGlosasConciliacaoComTabelasETipo(tx, params.estabelecimentoId,
      itens.map(r => ({ ...r, id: Number(r.id), codigoItem: r.codigoItem, dataExecucao: r.dataExecucao, quantidade: r.quantidade })), true);
    let total = new Decimal(0);
    const itensAtualizados: Array<{ id: number; valorRecurso: number; justificativa: string }> = [];
    for (let i = 0; i < itens.length; i++) {
      const item = itens[i]; const sugestao = enriquecidas[i];
      // Catálogo/regra MatMed ainda não oferece snapshot de publicação bloqueado.
      // Não aplicar uma sugestão mutável sem prova de origem sob lock.
      if (sugestao.origemPrecoContratual === "catalogo_global" || /mat_med|material|medicamento/i.test(String(item.tipoItem ?? "")) ||
          /MAT_MED/i.test(String(sugestao.tabelaContratual ?? ""))) {
        throw new Error("Aplicação MatMed bloqueada: snapshot contratual/catalogal sob lock ainda não homologado");
      }
      if (sugestao.classificacaoContrato !== "glosa_indevida" || !sugestao.justificativaContratualSugerida) continue;
      const valor = moeda(sugestao.valorRecursoSugeridoContrato);
      if (!valor.gt(0) || valor.gt(moeda(item.valorGlosa))) throw new Error("Sugestão financeira inválida");
      const antes = await lerJustificativaBloqueada(tx, compat, item);
      if (antes.texto.trim() && !params.sobrescreverJustificativa) continue;
      const texto = sugestao.justificativaContratualSugerida;
      const depois = await atualizarItem(tx, item, texto, valor.toFixed(2), true);
      await gravarJustificativaCompativel(tx, compat, item, antes, texto, params.userId, "contrato", valor.toFixed(2));
      await auditar(tx, item, params.userId,
        { justificativa: antes.texto, valorRecurso: item.valorRecurso, statusRecursoItem: item.statusRecursoItem },
        { justificativa: texto, valorRecurso: depois.valorRecurso, statusRecursoItem: depois.statusRecursoItem });
      total = total.plus(valor);
      itensAtualizados.push({ id: Number(item.id), valorRecurso: valor.toNumber(), justificativa: texto });
    }
    return { aplicados: itensAtualizados.length, valorTotalSugerido: total.toNumber(), itensAtualizados };
  });
}

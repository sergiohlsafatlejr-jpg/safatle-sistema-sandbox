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
  origem?: "manual" | "contrato" | "ia" | "replicacao" | "lote";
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
    await gravarJustificativaCompativel(tx, compat, item, antes, texto, params.userId, params.origem ?? "manual", valor);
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


export async function preflightSelecaoConciliacaoIA(db: any, params: {
  estabelecimentoId: number;
  userId: number;
  itemIds: number[];
}): Promise<Array<Record<string, any>>> {
  id(params.estabelecimentoId);
  id(params.userId);
  if (!Array.isArray(params.itemIds) || !params.itemIds.length || params.itemIds.length > 500) {
    throw new Error("Seleção inválida para geração de justificativas IA");
  }
  params.itemIds.forEach(id);
  const idsOrdenados = [...new Set(params.itemIds)].sort((a, b) => a - b);
  if (idsOrdenados.length !== params.itemIds.length) {
    throw new Error("Seleção duplicada de itens para geração de justificativas IA");
  }
  if (typeof db?.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para geração de justificativas IA");
  }
  return db.transaction(async (tx: any) => {
    await exigirAcessoEstabelecimento(params.userId, params.estabelecimentoId, "editar", tx);
    await preflightJustificativasConciliacao(tx, params.estabelecimentoId, true);
    const persistidos: Array<Record<string, any>> = [];
    for (const itemId of idsOrdenados) {
      persistidos.push(await lerItem(tx, params.estabelecimentoId, itemId));
    }
    return persistidos;
  });
}

export async function salvarLoteJustificativasConciliacaoSegura(db: any, params: {
  estabelecimentoId: number;
  userId: number;
  origem: "manual" | "contrato" | "ia" | "replicacao" | "lote";
  itens: Array<{ conciliadoId: number; justificativa: string }>;
}) {
  id(params.estabelecimentoId);
  id(params.userId);
  if (!Array.isArray(params.itens) || !params.itens.length || params.itens.length > 500) {
    throw new Error("Lote de justificativas inválido");
  }
  const vistos = new Set<number>();
  for (const entry of params.itens) {
    id(entry.conciliadoId);
    if (vistos.has(entry.conciliadoId)) throw new Error("Item duplicado no lote de justificativas");
    vistos.add(entry.conciliadoId);
    if (typeof entry.justificativa !== "string" || !entry.justificativa.trim() || entry.justificativa.length > 1000) {
      throw new Error("Justificativa inválida no lote");
    }
  }
  if (typeof db?.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível");
  }
  const ordenados = [...params.itens].sort((a, b) => a.conciliadoId - b.conciliadoId);
  return db.transaction(async (tx: any) => {
    await exigirAcessoEstabelecimento(params.userId, params.estabelecimentoId, "editar", tx);
    const compat = await preflightJustificativasConciliacao(tx, params.estabelecimentoId, true);
    const itensBloqueados: Array<Record<string, any>> = [];
    for (const entry of ordenados) {
      itensBloqueados.push(await lerItem(tx, params.estabelecimentoId, entry.conciliadoId));
    }
    for (let i = 0; i < ordenados.length; i++) {
      const item = itensBloqueados[i];
      const texto = ordenados[i].justificativa.trim();
      const antes = await lerJustificativaBloqueada(tx, compat, item);
      const valor = item.valorRecurso == null ? null : moeda(item.valorRecurso).toFixed(2);
      const depois = await atualizarItem(tx, item, texto, valor, false);
      await gravarJustificativaCompativel(tx, compat, item, antes, texto, params.userId, params.origem, valor);
      await auditar(
        tx,
        item,
        params.userId,
        { justificativa: antes.texto, statusRecursoItem: item.statusRecursoItem, valorRecurso: valor },
        { justificativa: texto, statusRecursoItem: depois.statusRecursoItem, valorRecurso: valor },
      );
    }
    return { totalAtualizados: ordenados.length };
  });
}

export async function replicarJustificativasConciliacaoAtomica(db: any, params: {
  estabelecimentoId: number;
  userId: number;
  guiaOrigem: string;
  justificativasPorMotivo: Record<string, string>;
  justificativasPorItem: Record<string, string>;
  competencia?: string;
  convenioId?: number;
}) {
  id(params.estabelecimentoId);
  id(params.userId);
  if (typeof params.guiaOrigem !== "string" || !params.guiaOrigem.trim() || params.guiaOrigem.trim().length > 50) {
    throw new Error("Guia de origem inválida para replicação");
  }
  if (params.convenioId !== undefined) id(params.convenioId);
  const todasEntradas = [
    ...Object.values(params.justificativasPorMotivo ?? {}),
    ...Object.values(params.justificativasPorItem ?? {}),
  ].filter((t) => typeof t === "string" && t.trim().length > 0);
  if (todasEntradas.some((t) => t.length > 1000)) {
    throw new Error("Justificativa inválida para replicação");
  }
  if (typeof db?.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para replicação de justificativas");
  }
  if (todasEntradas.length === 0) {
    return { totalReplicados: 0, totalGuias: 0 };
  }

  return db.transaction(async (tx: any) => {
    await exigirAcessoEstabelecimento(params.userId, params.estabelecimentoId, "editar", tx);
    const compat = await preflightJustificativasConciliacao(tx, params.estabelecimentoId, true);

    const filtroComp = params.competencia
      ? sql` AND ca.competencia LIKE ${`${params.competencia}%`}`
      : sql``;
    const filtroConv = params.convenioId !== undefined
      ? sql` AND ca.convenioId = ${params.convenioId}`
      : sql``;

    const [candidatosRows] = await tx.execute(sql`
      SELECT ca.id, ca.codigoItem, ca.codigoGlosa, ca.numeroGuia
      FROM conciliados_automatico ca
      WHERE ca.estabelecimentoId = ${params.estabelecimentoId}
        AND ca.statusConciliacao IN ('glosa_total', 'glosa_parcial')
        AND ca.numeroGuia != ${params.guiaOrigem.trim()}
        AND (ca.glosaAceita IS NULL OR ca.glosaAceita = 0)
        AND (ca.xmlRecursoGerado IS NULL OR ca.xmlRecursoGerado = 0)
        AND ca.xmlRecursoLoteId IS NULL
        AND (ca.statusRecursoItem IS NULL OR ca.statusRecursoItem IN ('', 'iniciado'))${filtroComp}${filtroConv}
      ORDER BY ca.id ASC
      FOR UPDATE
    `);

    const candidatos = linhasConfirmadas(candidatosRows);
    const alvos: Array<{ id: number; justificativa: string; numeroGuia: string }> = [];
    const guiasAfetadas = new Set<string>();

    for (const c of candidatos) {
      const keyMotivo = `${c.codigoGlosa || ''}-${c.codigoItem || ''}`;
      const porMotivo = params.justificativasPorMotivo?.[keyMotivo]?.trim();
      const porItem = c.codigoItem ? params.justificativasPorItem?.[c.codigoItem]?.trim() : undefined;
      const escolhida = porMotivo || porItem;
      if (escolhida) {
        alvos.push({ id: Number(c.id), justificativa: escolhida, numeroGuia: String(c.numeroGuia) });
        guiasAfetadas.add(String(c.numeroGuia));
      }
    }

    if (alvos.length === 0) {
      return { totalReplicados: 0, totalGuias: 0 };
    }

    alvos.sort((a, b) => a.id - b.id);
    const itensBloqueados: Array<Record<string, any>> = [];
    for (const alvo of alvos) {
      itensBloqueados.push(await lerItem(tx, params.estabelecimentoId, alvo.id));
    }

    for (let i = 0; i < alvos.length; i++) {
      const item = itensBloqueados[i];
      const texto = alvos[i].justificativa;
      const antes = await lerJustificativaBloqueada(tx, compat, item);
      const valor = item.valorRecurso == null ? null : moeda(item.valorRecurso).toFixed(2);
      const depois = await atualizarItem(tx, item, texto, valor, false);
      await gravarJustificativaCompativel(tx, compat, item, antes, texto, params.userId, "replicacao", valor);
      await auditar(
        tx,
        item,
        params.userId,
        { justificativa: antes.texto, statusRecursoItem: item.statusRecursoItem, valorRecurso: valor },
        { justificativa: texto, statusRecursoItem: depois.statusRecursoItem, valorRecurso: valor },
      );
    }

    return {
      totalReplicados: alvos.length,
      totalGuias: guiasAfetadas.size,
    };
  });
}

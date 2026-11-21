import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { tabelasPreco, type InsertTabelaPreco } from "../drizzle/schema";
import { exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { confirmarAfetados, linhasConfirmadas } from "./justificativasConciliacaoCompat";
import { normalizarDataExecucao } from "./contratosPrecoAplicavel";

/** Staging em memória validado, staging físico inativo e publicação na mesma tx.
 * Versões históricas anteriores não são desativadas. Sem vigenciaFim, uma
 * substituição retroativa de versão com sucessor é bloqueada (decisão produto).
 * Todos os escritores devem respeitar o lock do convênio antes da liberação.
 */
export async function publicarTabelaPreco220(db: any, params: {
  convenioId: number; estabelecimentoId: number; userId: number; substituir: boolean;
  itens: InsertTabelaPreco[];
}) {
  if (!Number.isSafeInteger(params.convenioId) || params.convenioId <= 0 ||
      !Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0 ||
      !Number.isSafeInteger(params.userId) || params.userId <= 0 || !params.itens.length) throw new Error("Escopo/seleção inválidos");
  const vistos = new Set<string>();
  const datas = new Set<string>();
  for (const item of params.itens) {
    const data = normalizarDataExecucao(item.vigenciaInicio);
    if (item.convenioId !== params.convenioId || item.estabelecimentoId !== params.estabelecimentoId ||
        !["diarias", "taxas", "procedimentos", "mat_med"].includes(item.tipo) || !data ||
        !item.codigo.trim() || item.codigo.length > 50 || !item.nome.trim() ||
        !/^\d+(?:\.\d{1,2})?$/.test(String(item.valor)) || !new Decimal(item.valor).gt(0) ||
        new Decimal(item.valor).gt("9999999999.99") ||
        (item.codigoAlternativo && item.codigoAlternativo.length > 50)) throw new Error("Staging de preço inválido");
    for (const cod of new Set([item.codigo.trim(), item.codigoAlternativo?.trim()].filter(Boolean))) {
      const chave = String(cod);
      if (vistos.has(chave)) throw new Error("Código/alias duplicado no staging");
      vistos.add(chave);
    }
    datas.add(data);
  }
  if (datas.size !== 1) throw new Error("Publicação exige vigência única explicitamente confirmada");
  if (typeof db.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  const data = [...datas][0];
  const tipos = [...new Set(params.itens.map(i => i.tipo))];
  return db.transaction(async (tx: any) => {
    await exigirConvenioDoEstabelecimento(params.userId, params.convenioId, params.estabelecimentoId, "editar", tx);
    const [conv] = await tx.execute(sql`SELECT id FROM convenios WHERE id = ${params.convenioId}
      AND (estabelecimentoId = ${params.estabelecimentoId} OR estabelecimentoId IS NULL) FOR UPDATE`);
    if (linhasConfirmadas(conv).length !== 1) throw new Error("Convênio não confirmado");
    const [anteriores] = await tx.execute(sql`SELECT id, tipo, procedimentoFonte, codigo, codigoAlternativo,
      vigenciaInicio FROM tabelasPreco WHERE convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'sim'
      AND tipo IN (${sql.join(tipos.map(t => sql`${t}`), sql`, `)}) FOR UPDATE`);
    const antigos = linhasConfirmadas(anteriores);
    if (antigos.some(r => !normalizarDataExecucao(r.vigenciaInicio) || normalizarDataExecucao(r.vigenciaInicio)! > data ||
        (r.tipo === "procedimentos" && r.procedimentoFonte !== "site"))) {
      throw new Error("Publicação retroativa ou mistura de fontes exige decisão produto; nada substituído");
    }
    const mesmos = antigos.filter(r => normalizarDataExecucao(r.vigenciaInicio) === data);
    if (!params.substituir && mesmos.some(r => [r.codigo, r.codigoAlternativo].some(c => vistos.has(String(c ?? "").trim())))) {
      throw new Error("Preço/alias já existe nessa vigência");
    }
    const ids: number[] = [];
    for (const item of params.itens) {
      const result = await tx.insert(tabelasPreco).values({ ...item, ativo: "nao" });
      confirmarAfetados(result, 1);
      const itemId = Number(result?.[0]?.insertId);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || ids.includes(itemId)) throw new Error("Staging físico não confirmado");
      ids.push(itemId);
    }
    const [staging] = await tx.execute(sql`SELECT * FROM tabelasPreco WHERE id IN
      (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) AND convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'nao' FOR UPDATE`);
    const staged = linhasConfirmadas(staging);
    if (staged.length !== ids.length || staged.some(r => !ids.includes(Number(r.id))) || new Set(staged.map(r => Number(r.id))).size !== ids.length)
      throw new Error("Conjunto de staging não confirmado");
    for (let i = 0; i < ids.length; i++) {
      const row = staged.find(r => Number(r.id) === ids[i])!; const item = params.itens[i];
      if (row.codigo !== item.codigo || row.codigoAlternativo !== (item.codigoAlternativo ?? null) || row.tipo !== item.tipo ||
          row.nome !== item.nome || !new Decimal(row.valor).eq(item.valor) || normalizarDataExecucao(row.vigenciaInicio) !== data)
        throw new Error("Dados do staging divergentes");
    }
    if (params.substituir && mesmos.length) confirmarAfetados(await tx.execute(sql`UPDATE tabelasPreco SET ativo = 'nao'
      WHERE id IN (${sql.join(mesmos.map(r => sql`${r.id}`), sql`, `)}) AND convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'sim'`), mesmos.length);
    confirmarAfetados(await tx.execute(sql`UPDATE tabelasPreco SET ativo = 'sim' WHERE id IN
      (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) AND convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'nao'`), ids.length);
    const [publicados] = await tx.execute(sql`SELECT id FROM tabelasPreco WHERE id IN
      (${sql.join(ids.map(i => sql`${i}`), sql`, `)}) AND convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'sim' FOR UPDATE`);
    if (linhasConfirmadas(publicados).length !== ids.length) throw new Error("Publicação não confirmada");
    confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
      (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
      VALUES ('tabelasPreco', ${params.convenioId}, 'publish', ${params.userId}, ${params.estabelecimentoId},
        ${JSON.stringify({ idsSubstituidos: params.substituir ? mesmos.map(r => r.id) : [] })},
        ${JSON.stringify({ ids, data, tipos })})`), 1);
    return { inseridos: ids.length, erros: 0 };
  });
}

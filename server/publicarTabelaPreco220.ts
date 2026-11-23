import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { tabelasPreco, type InsertTabelaPreco } from "../drizzle/schema";
import { exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { confirmarAfetados, linhasConfirmadas } from "./justificativasConciliacaoCompat";
import { normalizarDataExecucao } from "./contratosPrecoAplicavel";

function validarMoedaPositivaPreco(valor: unknown): string {
  const s = String(valor ?? "").trim();
  if (!/^\d+(?:\.\d{1,4})?$/.test(s)) throw new Error("Staging de preço inválido");
  const d = new Decimal(s);
  if (!d.isFinite() || !d.gt(0) || d.gt("9999999999.99")) {
    throw new Error("Staging de preço inválido");
  }
  return s;
}

async function adquirirLockConvenioPreco(
  tx: any,
  userId: number,
  convenioId: number,
  estabelecimentoId: number,
) {
  await exigirConvenioDoEstabelecimento(userId, convenioId, estabelecimentoId, "editar", tx);
  const [conv] = await tx.execute(sql`SELECT id FROM convenios WHERE id = ${convenioId}
    AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL) FOR UPDATE`);
  if (linhasConfirmadas(conv).length !== 1) throw new Error("Convênio não confirmado");
}

/** Staging em memória validado, staging físico inativo e publicação na mesma tx.
 * Versões históricas anteriores não são desativadas. Sem vigenciaFim, uma
 * substituição retroativa de versão com sucessor é bloqueada (decisão produto).
 * Todos os escritores devem respeitar o lock do convênio antes da liberação.
 */
export async function publicarTabelaPreco220(db: any, params: {
  convenioId: number;
  estabelecimentoId: number;
  userId: number;
  substituir: boolean;
  itens: InsertTabelaPreco[];
  permitirFontesProcedimentos?: boolean;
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
    const sufixoBenef = params.permitirFontesProcedimentos ? `::${item.tipoBeneficiario ?? ""}` : "";
    for (const cod of new Set([item.codigo.trim(), item.codigoAlternativo?.trim()].filter(Boolean))) {
      const chave = `${String(cod)}${sufixoBenef}`;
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
    await adquirirLockConvenioPreco(tx, params.userId, params.convenioId, params.estabelecimentoId);
    const [anteriores] = await tx.execute(sql`SELECT id, tipo, procedimentoFonte, codigo, codigoAlternativo,
      vigenciaInicio FROM tabelasPreco WHERE convenioId = ${params.convenioId}
      AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'sim'
      AND tipo IN (${sql.join(tipos.map(t => sql`${t}`), sql`, `)}) FOR UPDATE`);
    const antigos = linhasConfirmadas(anteriores);
    if (antigos.some(r => !normalizarDataExecucao(r.vigenciaInicio) || normalizarDataExecucao(r.vigenciaInicio)! > data ||
        (!params.permitirFontesProcedimentos && r.tipo === "procedimentos" && r.procedimentoFonte !== "site"))) {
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

export async function criarItemTabelaPreco220(db: any, params: {
  userId: number;
  estabelecimentoId: number;
  item: InsertTabelaPreco;
}) {
  if (!Number.isSafeInteger(params.userId) || params.userId <= 0 ||
      !Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0 ||
      !Number.isSafeInteger(params.item.convenioId) || params.item.convenioId <= 0) {
    throw new Error("Escopo inválido para criação de tabela de preço");
  }
  const data = normalizarDataExecucao(params.item.vigenciaInicio);
  if (!data || !params.item.codigo?.trim() || params.item.codigo.length > 50 || !params.item.nome?.trim()) {
    throw new Error("Dados de preço inválidos");
  }
  validarMoedaPositivaPreco(params.item.valor);
  if (typeof db?.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  return db.transaction(async (tx: any) => {
    await adquirirLockConvenioPreco(tx, params.userId, params.item.convenioId, params.estabelecimentoId);
    const codigoLimpo = params.item.codigo.trim();
    const aliasLimpo = params.item.codigoAlternativo?.trim() || null;
    const [dups] = await tx.execute(sql`SELECT id FROM tabelasPreco
      WHERE convenioId = ${params.item.convenioId}
        AND estabelecimentoId = ${params.estabelecimentoId}
        AND ativo = 'sim'
        AND DATE(vigenciaInicio) = ${data}
        AND (codigo = ${codigoLimpo} OR (${aliasLimpo} IS NOT NULL AND (codigo = ${aliasLimpo} OR codigoAlternativo = ${aliasLimpo})) OR codigoAlternativo = ${codigoLimpo})
      FOR UPDATE`);
    if (linhasConfirmadas(dups).length > 0) {
      throw new Error("Preço/alias já existe ativo nesta vigência para este hospital e convênio");
    }
    const res = await tx.insert(tabelasPreco).values({
      ...params.item,
      estabelecimentoId: params.estabelecimentoId,
      codigo: codigoLimpo,
      codigoAlternativo: aliasLimpo,
      ativo: "sim",
    });
    confirmarAfetados(res, 1);
    const id = Number(res?.[0]?.insertId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Criação de item de preço não confirmada");
    const [lidoRows] = await tx.execute(sql`SELECT id, codigo, valor FROM tabelasPreco
      WHERE id = ${id} AND convenioId = ${params.item.convenioId} AND estabelecimentoId = ${params.estabelecimentoId} AND ativo = 'sim' FOR UPDATE`);
    const lidos = linhasConfirmadas(lidoRows);
    if (lidos.length !== 1 || lidos[0].codigo !== codigoLimpo || !new Decimal(lidos[0].valor).eq(params.item.valor)) {
      throw new Error("Readback de criação de preço divergente");
    }
    confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
      (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
      VALUES ('tabelasPreco', ${id}, 'create', ${params.userId}, ${params.estabelecimentoId}, NULL,
        ${JSON.stringify({ convenioId: params.item.convenioId, codigo: codigoLimpo, valor: params.item.valor, vigenciaInicio: data })})`), 1);
    return id;
  });
}

/** Somente o readback do writer de atualização: undefined é omitido pelo ORM,
 * null é limpeza explícita e textos/códigos/aliases não são coerções numéricas.
 */
function campoAtualizacaoPrecoConfirmado(campo: string, solicitado: unknown, lido: unknown): boolean {
  if (solicitado === null || lido === null || lido === undefined) return solicitado === null && lido === null;
  if (campo === "valor" || campo === "valorPorteAnestesico") {
    const decimalValido = (valor: unknown) =>
      (typeof valor === "string" && valor.trim() !== "") || typeof valor === "number" || Decimal.isDecimal(valor);
    if (!decimalValido(solicitado) || !decimalValido(lido)) return false;
    try {
      const esperado = new Decimal(solicitado as Decimal.Value);
      const confirmado = new Decimal(lido as Decimal.Value);
      return esperado.isFinite() && confirmado.isFinite() && confirmado.eq(esperado);
    } catch { return false; }
  }
  if (["id", "convenioId", "estabelecimentoId", "numeroAuxiliares"].includes(campo)) {
    const inteiroValido = (valor: unknown) =>
      (typeof valor === "number" || (typeof valor === "string" && /^-?\d+$/.test(valor.trim()))) &&
      Number.isSafeInteger(Number(valor));
    return inteiroValido(solicitado) && inteiroValido(lido) && Number(lido) === Number(solicitado);
  }
  if (campo === "vigenciaInicio") {
    const esperado = normalizarDataExecucao(solicitado);
    return esperado !== undefined && normalizarDataExecucao(lido) === esperado;
  }
  if (campo === "createdAt" || campo === "updatedAt") {
    // TIMESTAMP do schema tem precisão de segundos; strings SQL sem zona são UTC
    // nesta comparação, como as representações ISO/Date usadas pelo writer.
    const segundo = (valor: unknown) => {
      if (!normalizarDataExecucao(valor)) return undefined;
      const iso = String(valor).replace(" ", "T");
      const comZona = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}${iso.length === 10 ? "T00:00:00" : ""}Z`;
      const data = valor instanceof Date ? valor : new Date(comZona);
      return Number.isFinite(data.getTime()) ? Math.floor(data.getTime() / 1000) : undefined;
    };
    const esperado = segundo(solicitado);
    return esperado !== undefined && segundo(lido) === esperado;
  }
  return lido === solicitado;
}

export async function atualizarItemTabelaPreco220(db: any, params: {
  id: number;
  userId: number;
  updateData: Partial<InsertTabelaPreco>;
}) {
  if (!Number.isSafeInteger(params.id) || params.id <= 0 ||
      !Number.isSafeInteger(params.userId) || params.userId <= 0) {
    throw new Error("Identidade inválida para atualização de preço");
  }
  if (params.updateData.valor !== undefined) validarMoedaPositivaPreco(params.updateData.valor);
  if (params.updateData.vigenciaInicio !== undefined && !normalizarDataExecucao(params.updateData.vigenciaInicio)) {
    throw new Error("Data de vigência inválida");
  }
  if (typeof db?.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  return db.transaction(async (tx: any) => {
    const [antRows] = await tx.execute(sql`SELECT * FROM tabelasPreco WHERE id = ${params.id} FOR UPDATE`);
    const anteriores = linhasConfirmadas(antRows);
    if (anteriores.length !== 1) throw new Error("Item de preço não encontrado");
    const itemAnterior = anteriores[0];
    const estabId = Number(itemAnterior.estabelecimentoId);
    const convId = Number(itemAnterior.convenioId);
    if (!Number.isSafeInteger(estabId) || estabId <= 0 || !Number.isSafeInteger(convId) || convId <= 0) {
      throw new Error("Item global ou sem escopo hospitalar exige governança dedicada");
    }
    await adquirirLockConvenioPreco(tx, params.userId, convId, estabId);
    const updateData = { ...params.updateData };
    const updRes = await tx.update(tabelasPreco).set(updateData).where(sql`id = ${params.id} AND convenioId = ${convId} AND estabelecimentoId = ${estabId}`);
    confirmarAfetados(updRes, 1);
    const [depRows] = await tx.execute(sql`SELECT * FROM tabelasPreco WHERE id = ${params.id} AND convenioId = ${convId} AND estabelecimentoId = ${estabId} FOR UPDATE`);
    const depois = linhasConfirmadas(depRows);
    if (depois.length !== 1) throw new Error("Readback de atualização de preço não confirmado");
    const confirmado = depois[0];
    if (!campoAtualizacaoPrecoConfirmado("id", params.id, confirmado.id) ||
        !campoAtualizacaoPrecoConfirmado("convenioId", convId, confirmado.convenioId) ||
        !campoAtualizacaoPrecoConfirmado("estabelecimentoId", estabId, confirmado.estabelecimentoId) ||
        Object.entries(updateData).some(([campo, solicitado]) => solicitado !== undefined &&
          (!Object.prototype.hasOwnProperty.call(confirmado, campo) ||
            !campoAtualizacaoPrecoConfirmado(campo, solicitado, confirmado[campo])))) {
      throw new Error("Readback de atualização de preço divergente");
    }
    confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
      (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
      VALUES ('tabelasPreco', ${params.id}, 'update', ${params.userId}, ${estabId},
        ${JSON.stringify({ codigo: itemAnterior.codigo, valor: itemAnterior.valor, vigenciaInicio: itemAnterior.vigenciaInicio })},
        ${JSON.stringify({ codigo: depois[0].codigo, valor: depois[0].valor, vigenciaInicio: depois[0].vigenciaInicio })})`), 1);
    return { success: true, itemAnterior };
  });
}

export async function desativarItemTabelaPreco220(db: any, params: {
  id: number;
  userId: number;
}) {
  if (!Number.isSafeInteger(params.id) || params.id <= 0 ||
      !Number.isSafeInteger(params.userId) || params.userId <= 0) {
    throw new Error("Identidade inválida para exclusão de preço");
  }
  if (typeof db?.transaction !== "function") throw new Error("Transação obrigatória indisponível");
  return db.transaction(async (tx: any) => {
    const [antRows] = await tx.execute(sql`SELECT * FROM tabelasPreco WHERE id = ${params.id} FOR UPDATE`);
    const anteriores = linhasConfirmadas(antRows);
    if (anteriores.length !== 1) throw new Error("Item de preço não encontrado");
    const itemAnterior = anteriores[0];
    const estabId = Number(itemAnterior.estabelecimentoId);
    const convId = Number(itemAnterior.convenioId);
    if (!Number.isSafeInteger(estabId) || estabId <= 0 || !Number.isSafeInteger(convId) || convId <= 0) {
      throw new Error("Item global ou sem escopo hospitalar exige governança dedicada");
    }
    await adquirirLockConvenioPreco(tx, params.userId, convId, estabId);
    if (itemAnterior.ativo !== "nao") {
      const delRes = await tx.execute(sql`UPDATE tabelasPreco SET ativo = 'nao' WHERE id = ${params.id} AND convenioId = ${convId} AND estabelecimentoId = ${estabId} AND ativo = 'sim'`);
      confirmarAfetados(delRes, 1);
    }
    const [depRows] = await tx.execute(sql`SELECT ativo FROM tabelasPreco WHERE id = ${params.id} AND convenioId = ${convId} AND estabelecimentoId = ${estabId} FOR UPDATE`);
    const depois = linhasConfirmadas(depRows);
    if (depois.length !== 1 || depois[0].ativo !== "nao") {
      throw new Error("Readback de desativação de preço não confirmado");
    }
    confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
      (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
      VALUES ('tabelasPreco', ${params.id}, 'delete', ${params.userId}, ${estabId},
        ${JSON.stringify({ codigo: itemAnterior.codigo, valor: itemAnterior.valor, ativo: itemAnterior.ativo })},
        ${JSON.stringify({ ativo: 'nao' })})`), 1);
    return { success: true, itemAnterior };
  });
}

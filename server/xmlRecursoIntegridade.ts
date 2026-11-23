import { sql } from 'drizzle-orm';
import { linhasConfirmadas } from './justificativasConciliacaoCompat';

export interface PinXmlRecurso {
  estabelecimentoId: number;
  convenioId: number;
  userId: number;
  loteId: number;
  numeroLote: string;
  itens: { id: number; numeroGuia: string }[];
  glosados: number[];
  guias: string[];
}
const erro = () => new Error('Estado material XML não confirmado; não repetir a operação');
const vazia = (v: unknown) => v === null || v === undefined;
const dataMaterial = (v: unknown) => (v instanceof Date || typeof v === 'string') &&
  !vazia(v) && Number.isFinite(new Date(v as string | Date).getTime());
const jsonXml = (v: unknown): unknown => {
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { throw erro(); } }
  return v;
};
function ordenarJson(v: any): any {
  if (Array.isArray(v)) return v.map(ordenarJson);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, ordenarJson(v[k])]));
  return v;
}
const igualJson = (a: unknown, b: unknown) =>
  JSON.stringify(ordenarJson(jsonXml(a))) === JSON.stringify(ordenarJson(jsonXml(b)));

/** Lote primeiro, seleção e reserva inteira depois. Nunca filtrar owner divergente
 * para fora do readback: qualquer identidade/linha adicional bloqueia a escrita. */
export async function lerEstadoXml(db: any, pin: PinXmlRecurso, lock: boolean) {
  const bloqueio = lock ? sql` FOR UPDATE` : sql``;
  const [lotes] = await db.execute(sql`SELECT id, estabelecimentoId, convenioId, userId, numeroLote,
    status, quantidadeItens, valorTotalGlosado, valorTotalRecursado, xmlUrl, xmlKey, xmlGeradoEm, dataEnvio
    FROM lotesRecurso WHERE id = ${pin.loteId}${bloqueio}`);
  const loteRows = linhasConfirmadas(lotes);
  if (loteRows.length !== 1) throw erro();
  const lote = loteRows[0];
  if (Number(lote.id) !== pin.loteId || Number(lote.estabelecimentoId) !== pin.estabelecimentoId ||
      Number(lote.convenioId) !== pin.convenioId || Number(lote.userId) !== pin.userId ||
      lote.numeroLote !== pin.numeroLote) throw erro();
  const ids = sql.join(pin.itens.map(i => sql`${i.id}`), sql`, `);
  const guias = sql.join(pin.guias.map(g => sql`${g}`), sql`, `);
  const [itens] = await db.execute(sql`SELECT id, estabelecimentoId, convenioId, numeroGuia,
    vinculadoAoId, glosaAceita, statusConciliacao, statusRecursoItem, xmlRecursoLoteId, xmlRecursoGerado, xmlRecursoData
    FROM conciliados_automatico
    WHERE id IN (${ids}) OR xmlRecursoLoteId = ${pin.loteId}
      OR (estabelecimentoId = ${pin.estabelecimentoId} AND convenioId = ${pin.convenioId}
        AND numeroGuia IN (${guias}) AND vinculadoAoId IS NULL AND statusConciliacao <> 'terceiro')
    ORDER BY id${bloqueio}`);
  const rows = linhasConfirmadas(itens);
  if (rows.length !== pin.itens.length || new Set(rows.map(r => Number(r.id))).size !== rows.length) throw erro();
  for (const row of rows) {
    const esperado = pin.itens.find(i => i.id === Number(row.id));
    if (!esperado || Number(row.estabelecimentoId) !== pin.estabelecimentoId || Number(row.convenioId) !== pin.convenioId ||
        row.numeroGuia !== esperado.numeroGuia || !vazia(row.vinculadoAoId) || Number(row.glosaAceita ?? 0) !== 0 ||
        row.statusConciliacao === 'terceiro') throw erro();
  }
  // Reserva oficial foi exclusivamente conciliacaoIds: referências de outras
  // fontes invalidam a liberação/finalização, inclusive vínculos fora do escopo.
  const [demo] = await db.execute(sql`SELECT id FROM demonstrativo WHERE recurso_id = ${pin.loteId}${bloqueio}`);
  const [recursos] = await db.execute(sql`SELECT id FROM recursosGlosa WHERE loteId = ${pin.loteId}${bloqueio}`);
  if (linhasConfirmadas(demo).length || linhasConfirmadas(recursos).length) throw erro();
  const [reservasOficiais] = await db.execute(sql`SELECT conciliadoId FROM recursos_glosa_itens
    WHERE conciliadoId IN (${ids})${bloqueio}`);
  if (linhasConfirmadas(reservasOficiais).length) throw erro();
  return { lote, itens: rows };
}

export function confirmarReservaXml(estado: Awaited<ReturnType<typeof lerEstadoXml>>, pin: PinXmlRecurso,
  modo: 'pendente' | 'gerado' | 'liberado', storage?: { url: string; key: string }) {
  const { lote, itens } = estado;
  if (lote.status !== (modo === 'liberado' ? 'rascunho' : 'pendente_envio') || !vazia(lote.dataEnvio) ||
      Number(lote.quantidadeItens) !== (modo === 'liberado' ? 0 : pin.glosados.length)) throw erro();
  if (modo === 'gerado') {
    if (!storage || lote.xmlUrl !== storage.url || lote.xmlKey !== storage.key || !dataMaterial(lote.xmlGeradoEm)) throw erro();
  } else if (!vazia(lote.xmlUrl) || !vazia(lote.xmlKey) || !vazia(lote.xmlGeradoEm)) throw erro();
  if (modo === 'liberado' && (Number(lote.valorTotalGlosado) !== 0 || Number(lote.valorTotalRecursado) !== 0)) throw erro();
  for (const row of itens) {
    const glosado = pin.glosados.includes(Number(row.id));
    if (glosado && row.statusRecursoItem !== 'iniciado') throw erro();
    const reservaEsperada = glosado && modo !== 'liberado';
    if (reservaEsperada ? Number(row.xmlRecursoLoteId) !== pin.loteId : !vazia(row.xmlRecursoLoteId)) throw erro();
    if (modo === 'gerado' && (Number(row.xmlRecursoGerado) !== 1 || !dataMaterial(row.xmlRecursoData))) throw erro();
  }
}

export async function confirmarAuditXml(db: any, pin: PinXmlRecurso, tabela: string, registroId: number,
  tipoAcao: string, valoresNovos: unknown, lock: boolean) {
  const [result] = await db.execute(sql`SELECT tabela, registroId, tipoAcao, usuarioId, estabelecimentoId,
    valoresAnteriores, valoresNovos FROM auditLog WHERE tabela = ${tabela} AND registroId = ${registroId}
      AND tipoAcao = ${tipoAcao} AND usuarioId = ${pin.userId} AND estabelecimentoId = ${pin.estabelecimentoId}
    ${lock ? sql`FOR UPDATE` : sql``}`);
  const rows = linhasConfirmadas(result);
  if (rows.length !== 1) throw erro();
  const row = rows[0];
  if (row.tabela !== tabela || Number(row.registroId) !== registroId || row.tipoAcao !== tipoAcao ||
      Number(row.usuarioId) !== pin.userId || Number(row.estabelecimentoId) !== pin.estabelecimentoId ||
      !vazia(row.valoresAnteriores) || !igualJson(row.valoresNovos, valoresNovos)) throw erro();
}

export async function confirmarRegistroXml(db: any, registroId: number, payload: Record<string, any>, lock: boolean) {
  const [result] = await db.execute(sql`SELECT id, estabelecimentoId, convenioId, convenioNome, guiasIncluidas,
    totalGuias, totalItens, valorTotalGlosado, xmlUrl, xmlKey, nomeArquivo, tipo, userId
    FROM xml_recursos_gerados WHERE id = ${registroId}${lock ? sql` FOR UPDATE` : sql``}`);
  const rows = linhasConfirmadas(result);
  if (rows.length !== 1 || Number(rows[0].id) !== registroId) throw erro();
  const row = rows[0];
  for (const [key, value] of Object.entries(payload)) {
    const numerico = typeof value === 'number' || key === 'valorTotalGlosado';
    const diverge = key === 'guiasIncluidas' ? !igualJson(row[key], value) :
      numerico ? Number(row[key]) !== Number(value) : row[key] !== value;
    if (diverge) throw erro();
  }
}

/** Erros pós-reserva sanitizados: sem SQL, URLs, conteúdo hospitalar ou segredos. */
export function erroControladoXml(code: string, compensacao: string, armazenamento: string): Error {
  const mensagem = code === 'XML_COMMIT_INCERTO'
    ? 'COMMIT XML incerto; nenhuma compensação executada. Requer conferência controlada; não repetir.'
    : code === 'XML_POS_COMMIT_NAO_CONFIRMADO'
      ? 'Confirmação material XML pós-COMMIT indisponível; nenhuma compensação executada. Não repetir.'
      : `Geração XML não confirmada; compensação da reserva ${compensacao === 'confirmada' ? 'confirmada' : 'não confirmada'}. Não repetir.`;
  const limite = armazenamento === 'possivel_objeto_orfao'
    ? ' O armazenamento pode conter objeto órfão; exclusão física indisponível e reversão integral não garantida.'
    : armazenamento === 'persistencia_a_conferir' ? ' Persistência e referência de armazenamento devem ser conferidas, sem divulgar URLs.' : '';
  return Object.assign(new Error(mensagem + limite), { code, compensacao, armazenamento });
}

import { sql } from 'drizzle-orm';
import { linhasConfirmadas } from './justificativasConciliacaoCompat';
import Decimal from 'decimal.js';

const DecimalXml = Decimal.clone({ precision: 40 });
const camposMoeda = ['valorFaturado', 'valorPago', 'valorGlosa', 'quantidade', 'valorRecurso'];
const camposTexto = ['codigoItem', 'descricaoItem', 'tipoItem', 'statusConciliacao', 'codigoGlosa', 'motivoGlosa', 'pacienteNome'];

export interface PinXmlRecurso {
  estabelecimentoId: number;
  convenioId: number;
  userId: number;
  loteId: number;
  numeroLote: string;
  itens: { id: number; numeroGuia: string; material: Record<string, unknown>; tabelaFonte: string }[];
  glosados: number[];
  guias: string[];
}
const erro = () => new Error('Estado material XML não confirmado; não repetir a operação');
const vazia = (v: unknown) => v === null || v === undefined;
function decimalExato(v: unknown): Decimal {
  if ((typeof v !== 'string' && typeof v !== 'number') || !/^[+-]?\d+(?:\.\d+)?$/.test(String(v))) throw erro();
  const d = new DecimalXml(String(v));
  if (!d.isFinite()) throw erro();
  return d;
}
const igualDecimal = (a: unknown, b: unknown) => decimalExato(a).eq(decimalExato(b));
function instanteXml(v: unknown): number {
  if (!(v instanceof Date)) {
    // A finalização envia NOW() sem FSP. Driver pode devolver .000000,
    // mas nenhuma fração diferente de zero pode ser truncada por Date.
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.0{1,6})?(?:Z|[+-]\d{2}:\d{2})?$/.test(v)) throw erro();
  }
  const instante = new Date(v as string | Date).getTime();
  if (!Number.isFinite(instante) || instante % 1000 !== 0) throw erro();
  return instante;
}
/** NOW() sem FSP fornece segundos do banco; o mesmo valor/driver é enviado
 * explicitamente a todas as escritas. Não consultar o relógio do host. */
export async function capturarFinalizacaoXml(db: any): Promise<string | Date> {
  const [result] = await db.execute(sql`SELECT NOW() AS finalizadoEm`);
  const rows = linhasConfirmadas(result);
  if (rows.length !== 1 || instanteXml(rows[0].finalizadoEm) % 1000 !== 0) throw erro();
  return rows[0].finalizadoEm;
}
/** Fontes dos itens efetivamente renderizados, antes de coerções da geração.
 * Normalização Decimal/data aceita representações equivalentes do driver. */
export function materialItemXml(row: Record<string, any>): Record<string, unknown> {
  const material: Record<string, unknown> = {};
  for (const key of camposMoeda) material[key] = vazia(row[key]) ? null :
    (key === 'valorRecurso' ? decimalReserva(row[key]) : decimalExato(row[key])).toString();
  for (const key of camposTexto) material[key] = vazia(row[key]) ? null : String(row[key]);
  material.dataExecucao = vazia(row.dataExecucao) ? null : new Date(row.dataExecucao).toISOString();
  return material;
}
function glosadoXml(material: Record<string, any>): boolean {
  return ['glosado', 'glosa_total', 'glosa_parcial'].includes(material.statusConciliacao) ||
    (!vazia(material.valorGlosa) && decimalExato(material.valorGlosa).gt(0));
}
/** Mesmo contrato local de db.ts: DecimalRecurso(precision40), null/missing/
 * vazio/inválido -> zero, valorRecurso ?? valorGlosa e HALF_UP após a soma. */
function decimalReserva(v: unknown): Decimal {
  const texto = String(v ?? '').trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(texto)) return new DecimalXml(0);
  const decimal = new DecimalXml(texto);
  return decimal.isFinite() ? decimal : new DecimalXml(0);
}
function totaisReserva(pin: PinXmlRecurso) {
  let glosa = new DecimalXml(0), recurso = new DecimalXml(0);
  for (const item of pin.itens.filter(i => pin.glosados.includes(i.id))) {
    glosa = glosa.plus(decimalReserva(item.material.valorGlosa));
    recurso = recurso.plus(decimalReserva(item.material.valorRecurso ?? item.material.valorGlosa));
  }
  return { glosa: glosa.toDecimalPlaces(2, DecimalXml.ROUND_HALF_UP).toFixed(2),
    recurso: recurso.toDecimalPlaces(2, DecimalXml.ROUND_HALF_UP).toFixed(2) };
}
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
    codigoItem, descricaoItem, tipoItem, dataExecucao, valorFaturado, valorPago, valorGlosa, quantidade,
    valorRecurso, codigoGlosa, motivoGlosa, pacienteNome,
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
    const material = materialItemXml(row);
    if (!igualJson(material, esperado.material) || glosadoXml(material) !== pin.glosados.includes(Number(row.id))) throw erro();
  }
  const [tiss] = await db.execute(sql`SELECT numero_guia_prestador as numeroGuia,
    codigo_item as codigoItem, codigo_tabela as codigoTabela FROM faturamento_tiss
    WHERE (estabelecimentoId = ${pin.estabelecimentoId} OR estabelecimento_id = ${pin.estabelecimentoId})
      AND numero_guia_prestador IN (${guias}) AND convenioId = ${pin.convenioId}${bloqueio}`);
  const tabelas = new Map<string, string>();
  for (const row of linhasConfirmadas(tiss)) tabelas.set(`${row.numeroGuia}|${row.codigoItem}`, String(row.codigoTabela || ''));
  for (const item of pin.itens) {
    if ((tabelas.get(`${item.numeroGuia}|${item.material.codigoItem}`) || '') !== item.tabelaFonte) throw erro();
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
  modo: 'pendente' | 'gerado' | 'liberado', storage?: { url: string; key: string; finalizadoEm: string | Date }) {
  const { lote, itens } = estado;
  if (lote.status !== (modo === 'liberado' ? 'rascunho' : 'pendente_envio') || !vazia(lote.dataEnvio) ||
      Number(lote.quantidadeItens) !== (modo === 'liberado' ? 0 : pin.glosados.length)) throw erro();
  if (modo === 'gerado') {
    if (!storage || lote.xmlUrl !== storage.url || lote.xmlKey !== storage.key ||
        instanteXml(lote.xmlGeradoEm) !== instanteXml(storage.finalizadoEm)) throw erro();
  } else if (!vazia(lote.xmlUrl) || !vazia(lote.xmlKey) || !vazia(lote.xmlGeradoEm)) throw erro();
  const totais = modo === 'liberado' ? { glosa: '0.00', recurso: '0.00' } : totaisReserva(pin);
  if (!igualDecimal(lote.valorTotalGlosado, totais.glosa) || !igualDecimal(lote.valorTotalRecursado, totais.recurso)) throw erro();
  for (const row of itens) {
    const glosado = pin.glosados.includes(Number(row.id));
    if (glosado && row.statusRecursoItem !== 'iniciado') throw erro();
    const reservaEsperada = glosado && modo !== 'liberado';
    if (reservaEsperada ? Number(row.xmlRecursoLoteId) !== pin.loteId : !vazia(row.xmlRecursoLoteId)) throw erro();
    if (modo === 'gerado' && (Number(row.xmlRecursoGerado) !== 1 ||
        instanteXml(row.xmlRecursoData) !== instanteXml(storage!.finalizadoEm))) throw erro();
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
    if (!Object.prototype.hasOwnProperty.call(row, key) || vazia(row[key])) throw erro();
    const numerico = typeof value === 'number';
    const diverge = key === 'guiasIncluidas' ? !igualJson(row[key], value) :
      key === 'valorTotalGlosado' ? !igualDecimal(row[key], value) :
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

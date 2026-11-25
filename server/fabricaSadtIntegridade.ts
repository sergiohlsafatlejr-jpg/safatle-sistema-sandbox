import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { arquivos, fabricaContas, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador } from "../drizzle/schema";
import { parseXML, type ParseResult, type ParsedProcedimento } from "./parsers";
import { lerXmlFabricaProtegido } from "./fabricaXmlSeguro";
import { registrosAnsEquivalentes } from "./convenioAnsCatalogo";
import type { TipoAmbulatorialPS } from "../shared/fabricaEscopoAtendimento";
import { LIMITES_LIMPEZA_AMBULATORIAL } from "../shared/fabricaLimpezaAmbulatorial";
import Decimal from "decimal.js";

export function conflitoSadt(message = "A composição/revisão SADT mudou. Atualize a tela e reconcilie novamente."): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function canon(value: any): any {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, canon(value[k])]));
  return value;
}
export function hashSadt(value: unknown): string { return createHash("sha256").update(JSON.stringify(canon(value))).digest("hex"); }
export function hashXmlSadt(xml: Buffer): string { return createHash("sha256").update(xml).digest("hex"); }
export function mesmoConjuntoSadt(a: readonly (number | string)[], b: readonly (number | string)[]): boolean {
  return a.length === new Set(a).size && b.length === new Set(b).size && a.length === b.length && a.every(id => b.includes(id));
}
export function affectedSadt(result: any, expected = 1): void {
  const header = Array.isArray(result) ? result[0] : result;
  if (Number(header?.affectedRows) !== expected) conflitoSadt("Persistência SADT não confirmada; nenhuma publicação parcial é permitida.");
}
/** Extrai o campo já tipado em dadosExtras, sem alterar parser/dependências globais. */
export function codigoTabelaSadt(p: ParsedProcedimento): string {
  if (typeof p.codigoTabela === "string" && p.codigoTabela.trim()) return p.codigoTabela.trim();
  const extras = p.dadosExtras;
  const node = extras?.procedimento;
  const nested = node && typeof node === "object" ? (node as Record<string, unknown>).codigoTabela : undefined;
  const value = nested ?? extras?.codigoTabela;
  const text = typeof value === "object" && value && "_" in value ? (value as { _: unknown })._ : value;
  return typeof text === "string" && text.trim() ? text.trim() : p.codigoDespesa || "22";
}
/** Contexto cadastral proprietário confirma código de prestador do XML; XML sozinho não autoriza roteamento. */
export async function validarPrestadorContextoSadt(db: any, result: ParseResult, hospitalId: number, convenioId: number): Promise<string> {
  const rows = await db.select().from(convenioEstabelecimentoPrestador).where(and(eq(convenioEstabelecimentoPrestador.estabelecimentoId, hospitalId), eq(convenioEstabelecimentoPrestador.convenioId, convenioId), eq(convenioEstabelecimentoPrestador.tipoPrestador, "proprio"), eq(convenioEstabelecimentoPrestador.ativo, "sim"))).for("update");
  const codigos = [...new Set(rows.map((r: any) => String(r.codigoPrestador || "").trim()).filter(Boolean))] as string[];
  const declarados = [...new Set(result.procedimentos.map(p => p.codigoPrestadorOperadora || p.codigoPrestadorExecutante).filter(Boolean))];
  if (codigos.length !== 1 || !declarados.length || declarados.some(c => !codigos.includes(String(c).trim()))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Código prestador do XML não confirma contexto autorizado do hospital/convênio. Cadastre/confira o vínculo próprio antes de conciliar SADT." });
  return codigos[0];
}
export type ManifestoXmlSadt = { numeroLote: string; registroAns: string | null; guias: { numeroGuia: string; competencia: string; qtdItens: number }[] };
/** Não aceita fallback de guia/lote, guias vazias, retorno/internação ou identidades mistas ocultas no rawData. */
export function manifestoXmlSadt(result: ParseResult, loteManual?: string | null): ManifestoXmlSadt {
  const fail = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
  if (!result.success || !result.procedimentos.length) fail("XML SADT incompleto ou com identidades conflitantes.");
  const lotes: string[] = [], ans: string[] = [...(result.registrosANS || [])];
  let guiasSadt = 0;
  function walk(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== "object") return;
    for (const [rawKey, child] of Object.entries(value)) {
      const key = rawKey.replace(/^.*:/, "");
      const text = typeof child === "string" ? child.trim() : typeof child === "object" && child && "_" in child ? String(child._).trim() : "";
      if (key === "numeroLote" && text) lotes.push(text);
      if ((key === "registroANS" || key === "registroAns") && text) ans.push(text);
      if (/^guia/i.test(key) && /Internacao|Honorario|Consulta|Odonto|Portal|Demonstrativo/i.test(key)) fail("Este endpoint aceita exclusivamente guias SP-SADT; outros tipos devem usar seu fluxo autorizado.");
      if (key === "guiaSP-SADT") guiasSadt += Array.isArray(child) ? child.length : 1;
      walk(child);
    }
  }
  walk(result.rawData);
  if (!guiasSadt) fail("Documento sem identificação SP-SADT explícita; não converter outros tipos de atendimento.");
  result.procedimentos.forEach(p => { if (p.numeroLote?.trim()) lotes.push(p.numeroLote.trim()); if (p.registroANS?.trim()) ans.push(p.registroANS.trim()); });
  (result.guias || []).forEach(g => { if (g.registroANS?.trim()) ans.push(g.registroANS.trim()); if (g.itensSemCodigo) fail("XML contém guia/item incompleto."); });
  if (new Set(lotes).size !== 1) fail("XML deve conter exatamente um número de lote em todas as guias/cabeçalhos, inclusive com seleção manual.");
  const numeroLote = lotes[0];
  if (loteManual?.trim() && loteManual.trim() !== numeroLote) fail("Lote manual difere do XML original. Corrija o documento antes de conciliar.");
  if (!ans.length || ans.some(a => !registrosAnsEquivalentes(a, ans[0]))) fail("Todas as identidades ANS do XML devem confirmar uma única operadora, inclusive com convênio manual.");
  const mapa = new Map<string, { numeroGuia: string; competencia: string; qtdItens: number }>();
  for (const p of result.procedimentos) {
    const numeroGuia = p.guiaNumero?.trim();
    if (!numeroGuia || !p.codigo?.trim() || !p.dataExecucao || !Number.isFinite(new Date(p.dataExecucao).getTime())) fail("Guia SADT sem identidade/data/item explícito no XML.");
    const competencia = new Date(p.dataExecucao!).toISOString().slice(0, 7).replace("-", "/");
    const prev = mapa.get(numeroGuia!);
    if (prev && prev.competencia !== competencia) fail("Uma guia não pode combinar competências distintas.");
    mapa.set(numeroGuia!, { numeroGuia: numeroGuia!, competencia, qtdItens: (prev?.qtdItens || 0) + 1 });
  }
  if (mapa.size !== guiasSadt || (result.guias && (!mesmoConjuntoSadt(result.guias.map(g => g.guiaNumero || ""), [...mapa.keys()])))) fail("Manifesto XML contém guias duplicadas, vazias ou omitidas pelo parser.");
  if (new Set([...mapa.values()].map(g => g.competencia)).size !== 1) fail("Separe lotes SADT de competências diferentes antes de conciliar.");
  return { numeroLote, registroAns: ans[0], guias: [...mapa.values()].sort((a, b) => a.numeroGuia.localeCompare(b.numeroGuia)) };
}
export type EvidenciaSadt = { versao: 1; xmlHash: string; manifesto: ManifestoXmlSadt; membros: { id: number; snapshotId: number; numeroGuia: string; competencia: string }[] };
function jsonObject(value: any): any { try { return typeof value === "string" ? JSON.parse(value) : value; } catch { return null; } }
export function evidenciaSnapshotSadt(snapshot: any): EvidenciaSadt | undefined { return jsonObject(snapshot?.detalhesRisco)?.sadt; }
export function revisaoContaSadt(conta: any, snapshot: any): string { return hashSadt({ conta, snapshot }); }
type IdentidadeArquivoSadt = { hospitalEstabelecimentoId: number; convenioId: number; numeroLote: string; arquivoXmlFinalId: number };
export async function carregarIntegridadeSadt(db: any, input: IdentidadeArquivoSadt, options: { exigirElegivel?: boolean; exigirEvidencia?: boolean } = {}) {
  return carregarIntegridadeXmlAmbulatorial(db, input, options, "ambulatorio_sadt");
}
/** PS permanece PS. Apenas a nova entrada aceita PS com original SP-SADT integral.
 * Evidência SADT existente nunca é ignorada. No import ambulatorial sem evidência,
 * prova integral do original será guardada no histórico, não no snapshot aprovado
 * externamente: alterar snapshot invalidaria revisaoDocumentalExterna.
 */
export async function carregarIntegridadeAmbulatorialLimpeza(db: any, input: IdentidadeArquivoSadt & { tipoAtendimento: TipoAmbulatorialPS }) {
  return carregarIntegridadeXmlAmbulatorial(db, input, { exigirEvidencia: false }, input.tipoAtendimento, true);
}
/** Prova exclusiva da limpeza: não usa parseFloat, coerção vazia nem defaults do parser legado. */
function decimalExplicitoLimpeza(value: unknown, positivo: boolean): Decimal {
  if (value && typeof value === "object" && Object.keys(value).some(key => key !== "_" && key !== "$")) conflitoSadt("Item XML com quantidade/valor composto ou duplicado para limpeza.");
  const scalar = value && typeof value === "object" && !Array.isArray(value) && "_" in value
    ? (value as { _: unknown })._ : value;
  if ((typeof scalar !== "string" && typeof scalar !== "number") || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(scalar).trim())) conflitoSadt("Item XML sem quantidade/valor explícito decimal homologável para limpeza.");
  const decimal = new Decimal(String(scalar).trim());
  if (!decimal.isFinite() || (positivo ? decimal.lte(0) : decimal.lt(0))) conflitoSadt("Item XML sem quantidade positiva/valor não negativo homologável para limpeza.");
  return decimal;
}
function valoresOriginaisLimpeza(p: ParsedProcedimento) {
  const extras = p.dadosExtras;
  if (!extras || typeof extras !== "object" || Array.isArray(extras)) conflitoSadt("Item XML sem valores originais explícitos para limpeza.");
  // Alias só é aceito quando o campo principal não existe. Zero/abc/vazio jamais caem no alias ou em 1.
  const executada = Object.prototype.hasOwnProperty.call(extras, "quantidadeExecutada");
  const alias = Object.prototype.hasOwnProperty.call(extras, "quantidade");
  const qtd = decimalExplicitoLimpeza(executada ? extras.quantidadeExecutada : extras.quantidade, true);
  if (executada && alias && !qtd.eq(decimalExplicitoLimpeza(extras.quantidade, true))) conflitoSadt("Quantidades originais conflitantes no item XML para limpeza.");
  return { qtd: qtd.toFixed(), vu: decimalExplicitoLimpeza(extras.valorUnitario, false).toFixed(),
    vt: decimalExplicitoLimpeza(extras.valorTotal, false).toFixed() };
}
async function carregarIntegridadeXmlAmbulatorial(db: any, input: IdentidadeArquivoSadt, options: { exigirElegivel?: boolean; exigirEvidencia?: boolean }, tipo: TipoAmbulatorialPS, limitado = false) {
  const arquivoRows = await db.select().from(arquivos).where(eq(arquivos.id, input.arquivoXmlFinalId)).for("update");
  const arquivo = arquivoRows[0];
  if (arquivoRows.length !== 1 || Number(arquivo.estabelecimentoId) !== input.hospitalEstabelecimentoId || Number(arquivo.convenioId) !== input.convenioId || arquivo.tipoArquivo !== "xml" || arquivo.direcao !== "enviado" || arquivo.status !== "processado" || !arquivo.s3Key || !String(arquivo.s3Url).startsWith("cofre-xml-fabrica://")) conflitoSadt("Arquivo XML SADT não é original protegido, processado e proprietário do hospital/convênio.");
  // Seleção por arquivo SEM filtrar tipo/setor/lote: nenhuma guia discrepante pode desaparecer da composição.
  const contaQuery = db.select().from(fabricaContas).where(eq(fabricaContas.arquivoXmlFinalId, input.arquivoXmlFinalId));
  const contas = await (limitado ? contaQuery.limit(LIMITES_LIMPEZA_AMBULATORIAL.guias + 1) : contaQuery).for("update");
  if (limitado && contas.length > LIMITES_LIMPEZA_AMBULATORIAL.guias) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Lote excede o limite de 500 guias. Nenhum lote parcial é permitido." });
  if (!contas.length) conflitoSadt("Arquivo sem composição vigente de guias.");
  const ids = contas.map((c: any) => Number(c.contaConvenioResumoId));
  if (ids.some((id: number) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) conflitoSadt("Snapshots ativos ausentes ou ambíguos.");
  const snapQuery = db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.arquivoHospitalId, input.arquivoXmlFinalId));
  const snapshots = await (limitado ? snapQuery.limit(LIMITES_LIMPEZA_AMBULATORIAL.guias + 1) : snapQuery).for("update");
  const itemQuery = db.select().from(contasConvenioItens).where(eq(contasConvenioItens.arquivoId, input.arquivoXmlFinalId));
  const itens = await (limitado ? itemQuery.limit(LIMITES_LIMPEZA_AMBULATORIAL.itens + 1) : itemQuery).for("update");
  if (limitado && (snapshots.length > LIMITES_LIMPEZA_AMBULATORIAL.guias || itens.length > LIMITES_LIMPEZA_AMBULATORIAL.itens)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Lote excede o limite de snapshots/20.000 itens. Nenhum lote parcial é permitido." });
  const xml = await lerXmlFabricaProtegido(arquivo);
  if (arquivo.tamanho !== xml.length) conflitoSadt("Tamanho do original XML não corresponde ao arquivo.");
  const parsedXml = await parseXML(xml);
  const manifesto = manifestoXmlSadt(parsedXml);
  await validarPrestadorContextoSadt(db, parsedXml, input.hospitalEstabelecimentoId, input.convenioId);
  const xmlHash = hashXmlSadt(xml);
  if (manifesto.numeroLote !== input.numeroLote || !mesmoConjuntoSadt(contas.map((c: any) => c.numeroGuia), manifesto.guias.map(g => g.numeroGuia)) || !mesmoConjuntoSadt(ids, snapshots.map((s: any) => Number(s.id)))) conflitoSadt("Composição completa do arquivo/snapshot não corresponde ao manifesto XML.");
  const membros = contas.map((c: any) => ({ id: Number(c.id), snapshotId: Number(c.contaConvenioResumoId), numeroGuia: c.numeroGuia, competencia: manifesto.guias.find(g => g.numeroGuia === c.numeroGuia)!.competencia })).sort((a: any, b: any) => a.id - b.id);
  const evidencia: EvidenciaSadt = { versao: 1, xmlHash, manifesto, membros };
  for (const c of contas) {
    const s = snapshots.find((s: any) => Number(s.id) === Number(c.contaConvenioResumoId));
    const g = manifesto.guias.find(g => g.numeroGuia === c.numeroGuia)!;
    if (c.tipoAtendimento !== tipo || Number(c.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId || Number(c.convenioId) !== input.convenioId || c.numeroLote !== input.numeroLote || !s || s.origem !== "XML" || Number(s.estabelecimentoId) !== input.hospitalEstabelecimentoId || Number(s.convenioId) !== input.convenioId || s.numeroConta !== c.numeroGuia || s.numeroLote !== c.numeroLote || s.competencia !== g.competencia || Number(s.totalItens) !== g.qtdItens || Number(c.totalItensXml) !== g.qtdItens) conflitoSadt("Identidade/tipo/competência/snapshot SADT divergente do XML.");
    const items = itens.filter((i: any) => i.numeroConta === c.numeroGuia);
    if (items.length !== g.qtdItens || items.some((i: any) => i.origem !== "XML" || Number(i.estabelecimentoId) !== input.hospitalEstabelecimentoId || Number(i.convenioId) !== input.convenioId || i.numeroGuia !== c.numeroGuia || i.numeroLote !== c.numeroLote || i.competencia !== s.competencia)) conflitoSadt("Itens não correspondem ao snapshot completo da guia.");
    const normalizeItem = (i: { codigo: string; tabela: string; qtd: unknown; vu: unknown; vt: unknown; data: unknown }) => {
      const data = new Date(i.data as string | Date);
      if (limitado) {
        const qtd = decimalExplicitoLimpeza(i.qtd, true), vu = decimalExplicitoLimpeza(i.vu, false), vt = decimalExplicitoLimpeza(i.vt, false);
        if (!Number.isFinite(data.getTime())) conflitoSadt("Item XML sem data homologável.");
        return JSON.stringify({ codigo: i.codigo, tabela: i.tabela, qtd: qtd.toFixed(4), vu: vu.toFixed(4), vt: vt.toFixed(2), dia: data.toISOString().slice(0, 10) });
      }
      const qtd = Number(i.qtd), vu = Number(i.vu), vt = Number(i.vt);
      if (![qtd, vu, vt].every(Number.isFinite) || qtd <= 0 || vu < 0 || vt < 0 || !Number.isFinite(data.getTime())) conflitoSadt("Item XML sem quantidade/valor/data homologáveis.");
      return JSON.stringify({ codigo: i.codigo, tabela: i.tabela, qtd: qtd.toFixed(4), vu: vu.toFixed(4), vt: vt.toFixed(2), dia: data.toISOString().slice(0, 10) });
    };
    const xmlItems = parsedXml.procedimentos.filter(p => p.guiaNumero === c.numeroGuia).map(p => {
      if (limitado) return normalizeItem({ codigo: p.codigo, tabela: codigoTabelaSadt(p), ...valoresOriginaisLimpeza(p), data: p.dataExecucao });
      const qtd = Number(p.quantidade) || 1, vu = Number(p.valorUnitario) || 0;
      return normalizeItem({ codigo: p.codigo, tabela: codigoTabelaSadt(p), qtd, vu, vt: Number(p.valorTotal) || qtd * vu, data: p.dataExecucao });
    }).sort();
    const dbItems = items.map((i: any) => normalizeItem({ codigo: i.codigoItem, tabela: i.codigoTabela, qtd: i.quantidade, vu: i.valorUnitario, vt: i.valorTotal, data: i.dataExecucao })).sort();
    const total = limitado ? items.reduce((n: Decimal, i: any) => n.plus(String(i.valorTotal)), new Decimal(0)).toFixed(2)
      : items.reduce((n: number, i: any) => n + Number(i.valorTotal), 0).toFixed(2);
    const valorConta = limitado ? c.valorFaturadoFinal ?? c.valorFaturadoInicial : c.valorFaturadoFinal || c.valorFaturadoInicial;
    if (hashSadt(xmlItems) !== hashSadt(dbItems) || (limitado ? new Decimal(String(s.valorTotal)).toFixed(2) : Number(s.valorTotal).toFixed(2)) !== total
      || (limitado ? new Decimal(String(valorConta)).toFixed(2) : Number(valorConta).toFixed(2)) !== total) conflitoSadt("Conteúdo/valores dos itens e snapshot não correspondem ao XML original.");
    if ((options.exigirEvidencia !== false || (limitado && detalhesSnapshotSadt(s).sadt != null)) && hashSadt(evidenciaSnapshotSadt(s) || null) !== hashSadt(evidencia)) conflitoSadt("Evidência de conciliação/revisão não corresponde ao arquivo e IDs reais. Reconcilie o XML.");
    if (options.exigirElegivel && (c.setorAtual !== "limpeza_prontuario" || c.statusSetor !== "concluido" || !["conforme", "revisado"].includes(c.statusAuditoriaRegras) || Number(c.totalDivergenciasRegras) !== 0 || s.statusAnalise !== c.statusAuditoriaRegras || Number(s.totalDivergencias) !== 0 || items.some((i: any) => !["conforme", "revisado"].includes(i.statusAnalise) || (i.divergencias != null && (!Array.isArray(i.divergencias) || i.divergencias.length > 0))))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Revise contas, snapshots e itens SADT coerentemente antes de confirmar envio. Justificativa no envio não homologa divergências." });
  }
  if (itens.length !== manifesto.guias.reduce((n, g) => n + g.qtdItens, 0) || Number(arquivo.totalItens) !== itens.length || Number(arquivo.itensProcessados) !== itens.length) conflitoSadt("Contagem integral de itens do arquivo XML diverge.");
  const revisao = hashSadt({ arquivo, contas: [...contas].sort((a, b) => a.id - b.id), snapshots: [...snapshots].sort((a, b) => a.id - b.id), itens: [...itens].sort((a, b) => a.id - b.id), xmlHash });
  return { arquivo, contas, snapshots, itens, manifesto, evidencia, revisao };
}
export async function atualizarContaSadtCas(db: any, conta: any, values: any): Promise<void> {
  affectedSadt(await db.update(fabricaContas).set(values).where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId), eq(fabricaContas.tipoAtendimento, "ambulatorio_sadt"), sql`${fabricaContas.convenioId} <=> ${conta.convenioId}`, sql`${fabricaContas.numeroLote} <=> ${conta.numeroLote}`, sql`${fabricaContas.arquivoXmlFinalId} <=> ${conta.arquivoXmlFinalId}`, eq(fabricaContas.contaConvenioResumoId, conta.contaConvenioResumoId), eq(fabricaContas.setorAtual, conta.setorAtual), eq(fabricaContas.statusSetor, conta.statusSetor), sql`${fabricaContas.statusAuditoriaRegras} <=> ${conta.statusAuditoriaRegras}`, sql`${fabricaContas.totalDivergenciasRegras} <=> ${conta.totalDivergenciasRegras}`, eq(fabricaContas.updatedAt, conta.updatedAt))));
}
export async function gravarEvidenciaSadt(db: any, lote: Awaited<ReturnType<typeof carregarIntegridadeSadt>>): Promise<void> {
  for (const s of lote.snapshots) {
    affectedSadt(await db.update(contasConvenioResumo).set({ detalhesRisco: { ...(jsonObject(s.detalhesRisco) || {}), sadt: lote.evidencia } }).where(and(eq(contasConvenioResumo.id, s.id), eq(contasConvenioResumo.arquivoHospitalId, lote.arquivo.id), eq(contasConvenioResumo.atualizadoEm, s.atualizadoEm))));
  }
}
export async function exigirRetiradaSadt(db: any, conta: any, arquivoConciliadoId: number, revisaoOrigemEsperada: string, revisaoContaEsperada: string): Promise<void> {
  const snaps = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, conta.contaConvenioResumoId)).for("update");
  const s = snaps[0];
  const prova = jsonObject(s?.detalhesRisco)?.sadtRetirada;
  if (snaps.length !== 1 || !s || revisaoContaSadt(conta, s) !== revisaoContaEsperada || !prova || prova.tratamento || prova.arquivoConciliadoId !== arquivoConciliadoId || prova.revisaoOrigem !== revisaoOrigemEsperada || prova.contaId !== conta.id || prova.arquivoOrigemId !== conta.arquivoXmlFinalId || prova.snapshotOrigemId !== conta.contaConvenioResumoId) conflitoSadt("Retirada sem prova de conciliação atual ou revisão de origem obsoleta.");
  await validarProvaRetiradaSadt(db, conta, s, prova);
  const lote = await carregarIntegridadeSadt(db, { hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId, convenioId: conta.convenioId, numeroLote: prova.numeroLoteConciliado, arquivoXmlFinalId: arquivoConciliadoId });
  if (lote.evidencia.xmlHash !== prova.xmlHash || lote.manifesto.guias.some(g => g.numeroGuia === conta.numeroGuia)) conflitoSadt("A guia está incluída no XML atual; retirada recusada.");
  const historicoMaisNovo = await db.select().from(contasConvenioResumo).where(and(eq(contasConvenioResumo.estabelecimentoId, conta.hospitalEstabelecimentoId), eq(contasConvenioResumo.convenioId, conta.convenioId), eq(contasConvenioResumo.numeroConta, conta.numeroGuia))).for("update");
  if (historicoMaisNovo.some((outro: any) => outro.id !== s.id && new Date(outro.criadoEm).getTime() > new Date(s.criadoEm).getTime())) conflitoSadt("Guia possui conciliação posterior; a retirada anterior não pode ser reutilizada.");
  const atuais = await db.select().from(fabricaContas).where(eq(fabricaContas.id, conta.id)).for("update");
  const snapsAtuais = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, conta.contaConvenioResumoId)).for("update");
  if (atuais.length !== 1 || snapsAtuais.length !== 1 || revisaoContaSadt(atuais[0], snapsAtuais[0]) !== revisaoContaEsperada) conflitoSadt("Revisão de retirada SADT mudou após leitura.");
}

/** JSON existente: nunca substitui chaves de outros motores nem aceita JSON inválido. */
export function detalhesSnapshotSadt(snapshot: any): Record<string, any> {
  const meta = jsonObject(snapshot?.detalhesRisco);
  if (snapshot?.detalhesRisco != null && (!meta || typeof meta !== "object" || Array.isArray(meta))) conflitoSadt("Metadados do snapshot SADT inválidos.");
  return meta || {};
}
function conteudoSnapshotSadt(s: any) {
  const { detalhesRisco: _meta, atualizadoEm: _updated, ...conteudo } = s;
  return conteudo;
}
function estadoRetiradaSadt(c: any) {
  return { id: c.id, hospitalEstabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId,
    numeroGuia: c.numeroGuia, tipoAtendimento: c.tipoAtendimento, numeroLote: c.numeroLote,
    arquivoXmlFinalId: c.arquivoXmlFinalId, contaConvenioResumoId: c.contaConvenioResumoId,
    setorAtual: c.setorAtual, statusSetor: c.statusSetor };
}
async function historicoGuiaRetiradaSadt(db: any, c: any) {
  return db.select().from(contasConvenioResumo).where(and(eq(contasConvenioResumo.estabelecimentoId, c.hospitalEstabelecimentoId), eq(contasConvenioResumo.convenioId, c.convenioId), eq(contasConvenioResumo.numeroConta, c.numeroGuia))).for("update");
}
export async function criarProvaRetiradaSadt(db: any, c: any, s: any, origem: Awaited<ReturnType<typeof carregarIntegridadeSadt>>, novo: Awaited<ReturnType<typeof carregarIntegridadeSadt>>) {
  const historico = await historicoGuiaRetiradaSadt(db, c);
  return { versao: 1, contaId: c.id, hospitalEstabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId,
    numeroGuia: c.numeroGuia, numeroLoteOrigem: c.numeroLote, arquivoOrigemId: c.arquivoXmlFinalId,
    snapshotOrigemId: s.id, arquivoConciliadoId: novo.arquivo.id, numeroLoteConciliado: novo.manifesto.numeroLote,
    revisaoOrigem: origem.revisao, xmlHash: novo.evidencia.xmlHash, evidenciaOrigem: origem.evidencia,
    evidenciaConciliado: novo.evidencia, snapshotOrigemHash: hashSadt(conteudoSnapshotSadt(s)),
    itensOrigemHash: hashSadt([...origem.itens].sort((a, b) => a.id - b.id)), historicoGuiaIds: historico.map((h: any) => h.id).sort((a: number, b: number) => a - b) };
}
/** Guarda histórica exclusiva de retirada: NÃO é elegibilidade de envio e não recria contas/snapshots. */
async function carregarArquivoHistoricoRetiradaSadt(db: any, c: any, arquivoId: number, evidencia: EvidenciaSadt) {
  if (!Number.isSafeInteger(arquivoId) || arquivoId <= 0 || evidencia?.versao !== 1 || !Array.isArray(evidencia.membros)) conflitoSadt("Histórico de retirada SADT incompleto.");
  const arquivosRows = await db.select().from(arquivos).where(eq(arquivos.id, arquivoId)).for("update");
  const a = arquivosRows[0];
  if (arquivosRows.length !== 1 || a.estabelecimentoId !== c.hospitalEstabelecimentoId || a.convenioId !== c.convenioId || a.tipoArquivo !== "xml" || a.direcao !== "enviado" || a.status !== "processado" || !a.s3Key || !String(a.s3Url).startsWith("cofre-xml-fabrica://")) conflitoSadt("Original histórico SADT não é protegido e proprietário.");
  const snapshots = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.arquivoHospitalId, arquivoId)).for("update");
  const itens = await db.select().from(contasConvenioItens).where(eq(contasConvenioItens.arquivoId, arquivoId)).for("update");
  const xml = await lerXmlFabricaProtegido(a);
  const parsed = await parseXML(xml);
  const manifesto = manifestoXmlSadt(parsed);
  await validarPrestadorContextoSadt(db, parsed, c.hospitalEstabelecimentoId, c.convenioId);
  if (a.tamanho !== xml.length || hashXmlSadt(xml) !== evidencia.xmlHash || hashSadt(manifesto) !== hashSadt(evidencia.manifesto)
    || !mesmoConjuntoSadt(snapshots.map((s: any) => s.id), evidencia.membros.map(m => m.snapshotId))
    || !mesmoConjuntoSadt(snapshots.map((s: any) => s.numeroConta), manifesto.guias.map(g => g.numeroGuia))
    || !mesmoConjuntoSadt(evidencia.membros.map(m => m.numeroGuia), manifesto.guias.map(g => g.numeroGuia))
    || new Set(evidencia.membros.map(m => m.id)).size !== evidencia.membros.length) conflitoSadt("Manifesto/IDs históricos SADT divergem do original.");
  const normalizarItem = (codigo: string, tabela: string, qtd: any, vu: any, vt: any, dia: any) => {
    const valores = [Number(qtd), Number(vu), Number(vt)], data = new Date(dia);
    if (!codigo || !tabela || !valores.every(Number.isFinite) || valores[0] <= 0 || valores[1] < 0 || valores[2] < 0 || !Number.isFinite(data.getTime())) conflitoSadt("Item histórico SADT inválido.");
    return { codigo, tabela, qtd: valores[0].toFixed(4), vu: valores[1].toFixed(4), vt: valores[2].toFixed(2), dia: data.toISOString().slice(0, 10) };
  };
  for (const s of snapshots) {
    const g = manifesto.guias.find(g => g.numeroGuia === s.numeroConta)!;
    const membro = evidencia.membros.find(m => m.snapshotId === s.id);
    if (!membro) conflitoSadt("Snapshot/itens históricos SADT divergentes.");
    const items = itens.filter((i: any) => i.numeroConta === s.numeroConta);
    if (s.origem !== "XML" || s.estabelecimentoId !== c.hospitalEstabelecimentoId || s.convenioId !== c.convenioId || s.numeroLote !== manifesto.numeroLote || s.competencia !== g.competencia || Number(s.totalItens) !== g.qtdItens || membro?.numeroGuia !== s.numeroConta || membro.competencia !== s.competencia
      || items.length !== g.qtdItens || items.some((i: any) => i.origem !== "XML" || i.estabelecimentoId !== c.hospitalEstabelecimentoId || i.convenioId !== c.convenioId || i.numeroGuia !== s.numeroConta || i.numeroLote !== s.numeroLote || i.competencia !== s.competencia)) conflitoSadt("Snapshot/itens históricos SADT divergentes.");
    const original = parsed.procedimentos.filter(p => p.guiaNumero === s.numeroConta).map(p => normalizarItem(p.codigo, codigoTabelaSadt(p), p.quantidade, p.valorUnitario, p.valorTotal, p.dataExecucao)).map(hashSadt).sort();
    const persistido = items.map((i: any) => normalizarItem(i.codigoItem, i.codigoTabela, i.quantidade, i.valorUnitario, i.valorTotal, i.dataExecucao)).map(hashSadt).sort();
    if (hashSadt(original) !== hashSadt(persistido) || Number(s.valorTotal).toFixed(2) !== items.reduce((n: number, i: any) => n + Number(i.valorTotal), 0).toFixed(2)) conflitoSadt("Conteúdo histórico SADT não corresponde ao XML protegido.");
  }
  if (itens.length !== manifesto.guias.reduce((n, g) => n + g.qtdItens, 0) || Number(a.totalItens) !== itens.length || Number(a.itensProcessados) !== itens.length) conflitoSadt("Contagem histórica integral SADT divergente.");
  return { arquivo: a, snapshots, itens, manifesto, xmlHash: hashXmlSadt(xml) };
}
async function validarProvaRetiradaSadt(db: any, c: any, s: any, p: any) {
  if (p?.versao !== 1 || p.contaId !== c.id || p.hospitalEstabelecimentoId !== c.hospitalEstabelecimentoId || p.convenioId !== c.convenioId || p.numeroGuia !== c.numeroGuia || p.snapshotOrigemId !== c.contaConvenioResumoId || s.id !== p.snapshotOrigemId || s.arquivoHospitalId !== p.arquivoOrigemId || s.numeroLote !== p.numeroLoteOrigem
    || hashSadt(conteudoSnapshotSadt(s)) !== p.snapshotOrigemHash || Number(c.totalItensXml) !== Number(s.totalItens) || Number(c.valorFaturadoFinal || c.valorFaturadoInicial).toFixed(2) !== Number(s.valorTotal).toFixed(2) || !Array.isArray(p.historicoGuiaIds) || p.arquivoOrigemId === p.arquivoConciliadoId) conflitoSadt("Identidade/prova histórica de retirada SADT inválida.");
  const origem = await carregarArquivoHistoricoRetiradaSadt(db, c, p.arquivoOrigemId, p.evidenciaOrigem);
  const conciliado = await carregarArquivoHistoricoRetiradaSadt(db, c, p.arquivoConciliadoId, p.evidenciaConciliado);
  if (hashSadt([...origem.itens].sort((a, b) => a.id - b.id)) !== p.itensOrigemHash
    || !p.evidenciaOrigem.membros.some((m: any) => m.id === c.id && m.snapshotId === s.id && m.numeroGuia === c.numeroGuia)
    || conciliado.xmlHash !== p.xmlHash || conciliado.manifesto.numeroLote !== p.numeroLoteConciliado || conciliado.manifesto.guias.some(g => g.numeroGuia === c.numeroGuia)
    || conciliado.snapshots.some((snap: any) => hashSadt(evidenciaSnapshotSadt(snap)) !== hashSadt(p.evidenciaConciliado))) conflitoSadt("Ausência/conciliação histórica de retirada SADT não comprovada.");
  const historico = await historicoGuiaRetiradaSadt(db, c);
  if (!mesmoConjuntoSadt(p.historicoGuiaIds, historico.map((h: any) => h.id))) conflitoSadt("Guia possui nova versão; prova de retirada anterior não pode ser reutilizada.");
  return { origem, conciliado, historico };
}
export async function atualizarMetadadosRetiradaSadtCas(db: any, s: any, detalhesRisco: any) {
  affectedSadt(await db.update(contasConvenioResumo).set({ detalhesRisco }).where(and(eq(contasConvenioResumo.id, s.id), eq(contasConvenioResumo.estabelecimentoId, s.estabelecimentoId), eq(contasConvenioResumo.convenioId, s.convenioId), eq(contasConvenioResumo.arquivoHospitalId, s.arquivoHospitalId), eq(contasConvenioResumo.atualizadoEm, s.atualizadoEm), sql`${contasConvenioResumo.detalhesRisco} <=> ${sql.param(s.detalhesRisco == null ? null : detalhesSnapshotSadt(s), contasConvenioResumo.detalhesRisco)}`)));
  const rows = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, s.id)).for("update");
  if (rows.length !== 1 || hashSadt(detalhesSnapshotSadt(rows[0])) !== hashSadt(detalhesRisco) || hashSadt(conteudoSnapshotSadt(rows[0])) !== hashSadt(conteudoSnapshotSadt(s))) conflitoSadt("Readback dos metadados de retirada SADT não confirmado.");
}
/** Marca CHECKED nasce somente junto à conta e ao histórico confirmados, na mesma transação. */
export async function gravarTratamentoRetiradaSadt(db: any, anterior: any, acao: "manter_limpeza_sem_lote" | "devolver_faturamento", usuarioId: number, em: Date, historicoId: number) {
  const [s] = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, anterior.contaConvenioResumoId)).for("update");
  const [c] = await db.select().from(fabricaContas).where(eq(fabricaContas.id, anterior.id)).for("update");
  const meta = detalhesSnapshotSadt(s), prova = meta.sadtRetirada;
  const resultado = { ...estadoRetiradaSadt(anterior), numeroLote: null, arquivoXmlFinalId: null,
    setorAtual: acao === "manter_limpeza_sem_lote" ? "limpeza_prontuario" : "faturamento", statusSetor: acao === "manter_limpeza_sem_lote" ? "fila" : "devolvido_erro" };
  if (!c || !prova || prova.tratamento || hashSadt(estadoRetiradaSadt(c)) !== hashSadt(resultado)) conflitoSadt("Readback da conta retirada SADT não confirmado.");
  const rows = await db.select().from(fabricaHistoricoFluxo).where(eq(fabricaHistoricoFluxo.id, historicoId)).for("update");
  const h = rows[0];
  if (rows.length !== 1 || h.fabricaContaId !== c.id || h.hospitalEstabelecimentoId !== c.hospitalEstabelecimentoId || h.usuarioId !== usuarioId || h.setorOrigem !== "limpeza_prontuario" || h.setorDestino !== resultado.setorAtual || h.acao !== (acao === "manter_limpeza_sem_lote" ? "assumido" : "devolvido_erro")) conflitoSadt("Histórico de tratamento SADT não confirmado.");
  const tratamento = { status: "CHECKED", acao, usuarioId, em: em.toISOString(), resultado, historicoId, historicoHash: hashSadt(h), provaHash: hashSadt(prova) };
  await atualizarMetadadosRetiradaSadtCas(db, s, { ...meta, sadtRetirada: { ...prova, tratamento } });
}
/** Exceção apenas SADT import/revisão; vinculadas continuam passando pela guarda estrita original. */
export async function snapshotsAdicionaisSadtBloqueados(db: any, contas: any[], estrito: (db: any, contas: any[]) => Promise<Map<number, any>>, novo?: { manifesto: ManifestoXmlSadt; xmlHash: string }) {
  const vinculadas = contas.filter(c => c.numeroLote !== null || c.arquivoXmlFinalId !== null);
  const snapshots = await estrito(db, vinculadas);
  const revisoes = new Map<number, string>(vinculadas.map(c => [c.id, revisaoContaSadt(c, snapshots.get(c.contaConvenioResumoId))]));
  const desvinculadas = contas.filter(c => c.numeroLote === null && c.arquivoXmlFinalId === null);
  const ids = desvinculadas.map(c => c.contaConvenioResumoId);
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(contas.map(c => c.contaConvenioResumoId)).size !== contas.length) conflitoSadt("Snapshots adicionais SADT ausentes ou duplicados.");
  const rows = ids.length ? await db.select().from(contasConvenioResumo).where(inArray(contasConvenioResumo.id, ids)).for("update") : [];
  if (!mesmoConjuntoSadt(ids, rows.map((s: any) => s.id))) conflitoSadt("Snapshot de retirada SADT ausente ou ambíguo.");
  for (const c of desvinculadas) {
    const s = rows.find((s: any) => s.id === c.contaConvenioResumoId), p = detalhesSnapshotSadt(s).sadtRetirada, t = p?.tratamento;
    const { tratamento: _tratamento, ...provaOriginal } = p || {};
    if (c.tipoAtendimento !== "ambulatorio_sadt" || t?.status !== "CHECKED" || !["manter_limpeza_sem_lote", "devolver_faturamento"].includes(t.acao) || !Number.isSafeInteger(t.usuarioId) || t.usuarioId <= 0 || !Number.isFinite(new Date(t.em).getTime())
      || t.provaHash !== hashSadt(provaOriginal) || hashSadt(t.resultado) !== hashSadt(estadoRetiradaSadt(c)) || c.setorAtual !== (t.acao === "manter_limpeza_sem_lote" ? "limpeza_prontuario" : "faturamento") || c.statusSetor !== (t.acao === "manter_limpeza_sem_lote" ? "fila" : "devolvido_erro")) conflitoSadt("Guia desvinculada sem tratamento SADT legítimo e estado exato.");
    const evidencia = await validarProvaRetiradaSadt(db, c, s, p);
    const hs = await db.select().from(fabricaHistoricoFluxo).where(eq(fabricaHistoricoFluxo.id, t.historicoId)).for("update");
    if (hs.length !== 1 || hashSadt(hs[0]) !== t.historicoHash || hs[0].fabricaContaId !== c.id || hs[0].hospitalEstabelecimentoId !== c.hospitalEstabelecimentoId || hs[0].usuarioId !== t.usuarioId || hs[0].setorOrigem !== "limpeza_prontuario" || hs[0].setorDestino !== c.setorAtual || hs[0].acao !== (t.acao === "manter_limpeza_sem_lote" ? "assumido" : "devolvido_erro")) conflitoSadt("Tratamento histórico SADT adulterado ou ausente.");
    const dataHistorico = hs[0].dataEntradaSetor instanceof Date ? hs[0].dataEntradaSetor.toISOString().slice(0, 19).replace("T", " ") : String(hs[0].dataEntradaSetor).slice(0, 19).replace("T", " ");
    if (new Date(t.em).toISOString().slice(0, 19).replace("T", " ") !== dataHistorico) conflitoSadt("Data do tratamento SADT não corresponde ao histórico.");
    const homonimas = await db.select().from(fabricaContas).where(and(eq(fabricaContas.hospitalEstabelecimentoId, c.hospitalEstabelecimentoId), eq(fabricaContas.convenioId, c.convenioId), eq(fabricaContas.numeroGuia, c.numeroGuia))).for("update");
    if (!mesmoConjuntoSadt([c.id], homonimas.map((h: any) => h.id))) conflitoSadt("Guia retirada SADT homônima ou reincluída.");
    if (novo && (novo.manifesto.numeroLote === p.numeroLoteOrigem || novo.manifesto.numeroLote === p.numeroLoteConciliado || novo.xmlHash === p.evidenciaOrigem.xmlHash || novo.xmlHash === p.xmlHash || !novo.manifesto.guias.some(g => g.numeroGuia === c.numeroGuia))) conflitoSadt("Próxima remessa SADT exige novo XML e nova identidade de lote.");
    snapshots.set(s.id, s);
    revisoes.set(c.id, hashSadt({ conta: c, snapshot: s, evidencia, historicoTratamento: hs[0] }));
  }
  // Não confiar em objeto lido antes de validar arquivos/prova: revisão stale falha antes de criar o novo XML.
  for (const c of contas) {
    const atuais = await db.select().from(fabricaContas).where(eq(fabricaContas.id, c.id)).for("update");
    const snapsAtuais = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, c.contaConvenioResumoId)).for("update");
    if (atuais.length !== 1 || snapsAtuais.length !== 1 || hashSadt(atuais[0]) !== hashSadt(c) || hashSadt(snapsAtuais[0]) !== hashSadt(snapshots.get(c.contaConvenioResumoId))) conflitoSadt("Revisão adicional SADT mudou após leitura; atualize antes de importar.");
  }
  return { snapshots, revisoes };
}

import Decimal from "decimal.js";
import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { contasConvenioItens, contasConvenioResumo, credenciaisPortais, fabricaContas, fabricaHistoricoFluxo } from "../drizzle/schema";
import { ehTipoAmbulatorialPS } from "../shared/fabricaEscopoAtendimento";
import { exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { versaoContaBanco } from "./fabricaBancoSnapshot";

export const ANS_IPASGO_AUDITORIA = "417548";
export const ACAO_APROVACAO_EXTERNA = "auditoria_externa_aprovada_v1";
export function decimalAmbulatorial(valor: unknown): Decimal {
  try {
    if ((typeof valor !== "string" && typeof valor !== "number") || String(valor).trim() === "") throw new Error();
    const decimal = new Decimal(String(valor));
    if (!decimal.isFinite() || decimal.abs().gt("999999999999.99")) throw new Error();
    return decimal;
  } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Valor financeiro inválido na guia ambulatorial." }); }
}
const columns = Object.entries(getTableColumns(fabricaContas));
/** Normaliza SELECT cru sem trocar zero por ausência. */
export function contaAmbulatorialCamel(row: any): any {
  return Object.fromEntries(columns.map(([key, col]) => [key, Object.prototype.hasOwnProperty.call(row, key) ? row[key] : row[col.name] ?? null]));
}
export function valorRegraAuditoria(conta: any): string | null {
  const valor = conta.valorFaturadoFinal ?? conta.valorFaturadoInicial;
  return valor == null ? null : decimalAmbulatorial(valor).toFixed(2);
}
export function exigeAuditoriaExterna(conta: any, ans: string | null): boolean {
  const valor = valorRegraAuditoria(conta);
  return ehTipoAmbulatorialPS(conta.tipoAtendimento) && ans === ANS_IPASGO_AUDITORIA && valor !== null && new Decimal(valor).gt("800");
}
function ansCanonico(valor: unknown): string | null {
  const ans = String(valor ?? "").trim();
  if (!ans) return null;
  if (!/^\d+$/.test(ans)) throw new TRPCError({ code: "BAD_REQUEST", message: "Registro ANS cadastral inválido. Confirme o código canônico antes de liberar." });
  return ans.replace(/^0+/, "") || "0";
}
/** Cadastro autorizado + credenciais efetivas; divergência nunca faz fallback por nome. */
export async function ansConvenioAutorizado(db: any, usuarioId: number, conta: any, permissao: "editar" | "visualizar" = "editar"): Promise<string | null> {
  if (!conta.convenioId) throw new TRPCError({ code: "BAD_REQUEST", message: "Selecione o convênio canônico da guia." });
  const conv = await exigirConvenioDoEstabelecimento(usuarioId, Number(conta.convenioId), Number(conta.hospitalEstabelecimentoId), permissao, db, { permitirSomenteEsteira: true });
  const rows = await db.select({ convenioId: credenciaisPortais.convenioId, estabelecimentoId: credenciaisPortais.estabelecimentoId, ativo: credenciaisPortais.ativo, registroAns: credenciaisPortais.registroAns }).from(credenciaisPortais).where(eq(credenciaisPortais.convenioId, Number(conv.id)));
  const ativas = rows.filter((c: any) => c.ativo !== "nao" && (c.estabelecimentoId == null || Number(c.estabelecimentoId) === Number(conta.hospitalEstabelecimentoId)));
  const locais = ativas.filter((c: any) => Number(c.estabelecimentoId) === Number(conta.hospitalEstabelecimentoId));
  const ans = [conv.registroAns, ...(locais.length ? locais : ativas).map((c: any) => c.registroAns)].map(ansCanonico).filter((v): v is string => v !== null);
  if (ans.some(v => v !== ans[0])) throw new TRPCError({ code: "BAD_REQUEST", message: "Registro ANS do cadastro e credencial é incoerente. Confirme a identidade antes de liberar a guia." });
  if (!ans.length) return null;
  return ans[0];
}
/**
 * SQL usa a mesma precedência local/global e rejeita identidades conflitantes.
 * Desempenho: a identidade é resolvida uma única vez por par distinto convênio/hospital
 * por joins e agregação não correlacionados. Credencial local ativa, mesmo com ANS
 * vazio/nulo, suprime as globais; nenhum conflito efetivo pode virar IPASGO.
 */
export function ipasgoAcima800Sql(alias: string) {
  const c = (name: string) => sql.raw(`${alias}.${name}`);
  return sql`(${c("tipo_atendimento")} IN ('ambulatorio_sadt', 'pronto_socorro')
    AND COALESCE(${c("valor_faturado_final")}, ${c("valor_faturado_inicial")}) > 800
    AND ${c("convenio_id")} IS NOT NULL
    AND (${c("convenio_id")}, ${c("hospital_estabelecimento_id")}) IN (
      SELECT ipx.convenio_id, ipx.hospital_estabelecimento_id FROM (
        SELECT DISTINCT ipc.convenio_id, ipc.hospital_estabelecimento_id FROM fabrica_contas ipc
        WHERE ipc.tipo_atendimento IN ('ambulatorio_sadt', 'pronto_socorro')
          AND COALESCE(ipc.valor_faturado_final, ipc.valor_faturado_inicial) > 800
          AND ipc.convenio_id IS NOT NULL
      ) ipx
      INNER JOIN convenios ai ON ai.id = ipx.convenio_id
        AND (ai.estabelecimentoId IS NULL OR ai.estabelecimentoId = ipx.hospital_estabelecimento_id)
      LEFT JOIN (
        SELECT convenioId, estabelecimentoId, COUNT(*) AS quantidade FROM credenciais_portais
        WHERE ativo <> 'nao' AND estabelecimentoId IS NOT NULL GROUP BY convenioId, estabelecimentoId
      ) loc ON loc.convenioId = ai.id AND loc.estabelecimentoId = ipx.hospital_estabelecimento_id
      LEFT JOIN credenciais_portais cr ON cr.convenioId = ai.id AND cr.ativo <> 'nao'
        AND (cr.estabelecimentoId = ipx.hospital_estabelecimento_id
          OR (cr.estabelecimentoId IS NULL AND loc.quantidade IS NULL))
      WHERE (ai.registro_ans IS NULL OR TRIM(ai.registro_ans) = '' OR TRIM(LEADING '0' FROM TRIM(ai.registro_ans)) = '417548')
      GROUP BY ipx.convenio_id, ipx.hospital_estabelecimento_id
      HAVING MAX(CASE WHEN TRIM(LEADING '0' FROM TRIM(ai.registro_ans)) = '417548'
          OR TRIM(LEADING '0' FROM TRIM(cr.registroAns)) = '417548' THEN 1 ELSE 0 END) = 1
        AND MAX(CASE WHEN TRIM(COALESCE(cr.registroAns, '')) <> ''
          AND TRIM(LEADING '0' FROM TRIM(cr.registroAns)) <> '417548' THEN 1 ELSE 0 END) = 0))`;
}
function stable(value: any): any {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value ?? null;
}
const hash = (value: any) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
export type RevisaoExterna = { hash: string; integra: boolean };
/** Bloqueio de resumo e coleção protege também mutações in-place do snapshot. */
export async function revisaoDocumentalExterna(db: any, conta: any, lock = true): Promise<RevisaoExterna> {
  if (!ehTipoAmbulatorialPS(conta.tipoAtendimento)) return { hash: "hospitalar", integra: false };
  let query = db.select().from(contasConvenioResumo).where(and(eq(contasConvenioResumo.id, Number(conta.contaConvenioResumoId) || 0), eq(contasConvenioResumo.estabelecimentoId, Number(conta.hospitalEstabelecimentoId)), eq(contasConvenioResumo.convenioId, Number(conta.convenioId) || 0)));
  if (lock) query = query.for("update");
  const snapshots = await query;
  const snap = snapshots.length === 1 ? snapshots[0] : null;
  const integraXml = !!snap && snap.origem === "XML" && Number(snap.estabelecimentoId) === Number(conta.hospitalEstabelecimentoId)
    && Number(snap.convenioId) === Number(conta.convenioId) && !!conta.convenioId && !!conta.numeroGuia && snap.numeroConta === conta.numeroGuia
    && !!conta.numeroLote && snap.numeroLote === conta.numeroLote && !!conta.arquivoXmlFinalId && Number(snap.arquivoHospitalId) === Number(conta.arquivoXmlFinalId)
    && /^\d{4}\/(0[1-9]|1[0-2])$/.test(snap.competencia);
  const integraBanco = !!snap && snap.origem === "BANCO_CLIENTE" && Number(snap.estabelecimentoId) === Number(conta.hospitalEstabelecimentoId)
    && Number(snap.convenioId) === Number(conta.convenioId) && !!conta.convenioId
    && !!conta.numeroLote && snap.numeroLote === conta.numeroLote && !conta.arquivoXmlFinalId
    && (snap.numeroConta === conta.numeroContaHospital || snap.numeroConta === conta.numeroGuia)
    && /^\d{4}\/(0[1-9]|1[0-2])$/.test(snap.competencia);
  const integra = integraXml || integraBanco;
  let itens: any[] = [];
  if (integraXml) {
    let iq = db.select().from(contasConvenioItens).where(and(eq(contasConvenioItens.origem, "XML"),
      eq(contasConvenioItens.estabelecimentoId, Number(conta.hospitalEstabelecimentoId)), eq(contasConvenioItens.convenioId, Number(conta.convenioId)),
      eq(contasConvenioItens.numeroConta, conta.numeroGuia), eq(contasConvenioItens.numeroLote, conta.numeroLote),
      eq(contasConvenioItens.arquivoId, Number(conta.arquivoXmlFinalId)), eq(contasConvenioItens.competencia, snap.competencia)));
    if (lock) iq = iq.for("update");
    itens = await iq;
  } else if (integraBanco) {
    let iq = db.select().from(contasConvenioItens).where(and(eq(contasConvenioItens.origem, "BANCO_CLIENTE"),
      eq(contasConvenioItens.estabelecimentoId, Number(conta.hospitalEstabelecimentoId)), eq(contasConvenioItens.convenioId, Number(conta.convenioId)),
      eq(contasConvenioItens.numeroConta, snap.numeroConta), eq(contasConvenioItens.numeroLote, conta.numeroLote)));
    if (lock) iq = iq.for("update");
    itens = await iq;
  }
  const campos = ["id", "hospitalEstabelecimentoId", "convenioId", "tipoAtendimento", "numeroGuia", "numeroLote", "numeroAtendimento", "numeroContaHospital",
    "nomePaciente", "senhaAutorizacao", "arquivoXmlFaturamentoId", "arquivoXmlFinalId", "contaConvenioResumoId", "statusAuditoriaRegras", "totalDivergenciasRegras", "scoreRiscoAuditoria", "totalItensXml", "qtdRetrabalhos"];
  return { integra, hash: hash([campos.map(k => [k, conta[k] ?? null]), valorRegraAuditoria(conta), snap, itens.map(stable).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]) };
}
export function versaoContaExterna(conta: any, revisao: RevisaoExterna): string {
  return ehTipoAmbulatorialPS(conta.tipoAtendimento) ? hash([versaoContaBanco(conta), revisao.hash]) : versaoContaBanco(conta);
}
export function nomeAuditorIndividual(nome: unknown): boolean {
  const n = String(nome ?? "").trim();
  return n.length >= 3 && !/[\u0000-\u001f]/.test(n) && !/^(?:auditor(?:a)?\b|ipasgo\b|usu[aá]rio\b|não informado\b|nao informado\b|n\/a$|teste\b|pendente\b)/i.test(n);
}
export function evidenciaAprovacaoExterna(conta: any, revisao: RevisaoExterna, operadorId: number, operadorNome: string, auditor: string) {
  return JSON.stringify({ tipo: ACAO_APROVACAO_EXTERNA, decisao: "aprovada", concluida: true, revisao: revisao.hash, operadorId, operadorNome, auditor: auditor.trim() });
}
export async function aprovacaoExternaVigente(db: any, conta: any, revisao: RevisaoExterna, lock = true): Promise<boolean> {
  if (!revisao.integra || !nomeAuditorIndividual(conta.auditorExternoNome)
    || (conta.setorAtual === "auditoria_externa" && conta.statusSetor !== "concluido")) return false;
  let query = db.select().from(fabricaHistoricoFluxo).where(and(eq(fabricaHistoricoFluxo.fabricaContaId, Number(conta.id)),
    eq(fabricaHistoricoFluxo.hospitalEstabelecimentoId, Number(conta.hospitalEstabelecimentoId)), eq(fabricaHistoricoFluxo.acao, ACAO_APROVACAO_EXTERNA)));
  if (lock) query = query.for("update");
  const rows = await query;
  return rows.some((h: any) => {
    try {
      const e = JSON.parse(h.observacao || "null");
      return h.setorOrigem === "auditoria_externa" && h.setorDestino === "auditoria_externa" && h.dataSaidaSetor
        && e?.tipo === ACAO_APROVACAO_EXTERNA && e.decisao === "aprovada" && e.concluida === true && e.revisao === revisao.hash
        && Number.isSafeInteger(e.operadorId) && e.operadorId > 0 && e.operadorId === Number(h.usuarioId)
        && e.operadorNome === h.usuarioNome && nomeAuditorIndividual(e.auditor) && e.auditor === String(conta.auditorExternoNome).trim();
    } catch { return false; }
  });
}
export async function exigirAprovacaoExternaParaSaida(db: any, usuarioId: number, conta: any, revisao?: RevisaoExterna) {
  if (!ehTipoAmbulatorialPS(conta.tipoAtendimento)) return;
  const ans = await ansConvenioAutorizado(db, usuarioId, conta);
  const valor = valorRegraAuditoria(conta);
  if (valor === null || (!ans && new Decimal(valor).gt("800"))) throw new TRPCError({ code: "BAD_REQUEST", message: "Valor e identidade ANS canônica devem estar confirmados antes da liberação." });
  if (!exigeAuditoriaExterna(conta, ans)) return;
  const doc = revisao ?? await revisaoDocumentalExterna(db, conta);
  if (!await aprovacaoExternaVigente(db, conta, doc)) throw new TRPCError({ code: "BAD_REQUEST", message: "Auditoria Externa IPASGO obrigatória: registre aprovação concluída, atribuída e vinculada à revisão XML vigente antes de limpeza ou envio." });
}
export function protocoloExternoReal(valor: unknown): string {
  const p = String(valor ?? "").trim();
  if (p.length < 3 || p.length > 120 || /[\u0000-\u001f]/.test(p) || /^(?:PROT-(?:SAF|AMB|SADT|ENV)(?:-|$)|0+$|n\/?a$|sem\b|teste\b|test\b|pendente\b|protocolo$|manual$|auditor\b|fict[ií]cio\b|placeholder\b)/i.test(p)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o protocolo externo real; protocolos fictícios ou gerados pelo sistema não comprovam envio." });
  }
  return p;
}
export function exigirConfirmacaoEnvioManual(confirmacao: boolean | undefined, metodo: string | undefined, protocolo: unknown): string {
  if (confirmacao !== true || metodo !== "manual") throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme o envio externo já realizado, com método manual e protocolo real. Este endpoint não transmite XML." });
  return protocoloExternoReal(protocolo);
}

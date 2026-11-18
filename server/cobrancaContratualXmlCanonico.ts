import Decimal from "decimal.js";
import { and, eq, sql } from "drizzle-orm";
import { contasConvenioItens, contasConvenioResumo, fabricaContas } from "../drizzle/schema";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";

export type ContaXmlCanonico = {
  id: number;
  hospitalEstabelecimentoId: number;
  convenioId: number | null;
  numeroGuia: string | null;
  numeroLote: string | null;
  tipoAtendimento: string | null;
  arquivoXmlFinalId: unknown;
  contaConvenioResumoId: unknown;
  updatedAt: string | Date | null;
};
function positivo(valor: unknown): boolean {
  return Number.isSafeInteger(Number(valor)) && Number(valor) > 0;
}
function decimal(valor: unknown): Decimal | undefined {
  if ((typeof valor !== "string" && typeof valor !== "number") || String(valor).trim() === "") return;
  try { const d = new Decimal(valor); return d.isFinite() && !d.isNegative() ? d : undefined; } catch { return; }
}
function instante(valor: unknown): string | undefined {
  if (!(valor instanceof Date) && typeof valor !== "string") return;
  const d = new Date(valor);
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
}
function atendimentoValido(valor: unknown): valor is typeof fabricaContas.$inferSelect.tipoAtendimento {
  return valor === "ambulatorio_sadt" || valor === "internacao" || valor === "pronto_socorro"
    || valor === "hospital_dia" || valor === "cirurgico";
}

/** Guarda compartilhada do aviso: SELECTs apenas; nunca escolhe um XML histórico por maior ID. */
export async function lerXmlCanonicoParaContrato(db: BancoContratosPreco, conta: ContaXmlCanonico) {
  const convenioId = conta.convenioId;
  const numeroGuia = conta.numeroGuia, numeroLote = conta.numeroLote;
  const tipoAtendimento = conta.tipoAtendimento;
  if (!positivo(conta.id) || !positivo(conta.hospitalEstabelecimentoId) || conta.hospitalEstabelecimentoId === 2160001
    || convenioId === null || !positivo(convenioId) || !positivo(conta.arquivoXmlFinalId) || !positivo(conta.contaConvenioResumoId)
    || !numeroGuia || !numeroLote || !atendimentoValido(tipoAtendimento) || !instante(conta.updatedAt)) return;
  // Não selecionar apenas pelo ID: duplicidade da identidade física também é ambígua.
  const snapshots = await db.select().from(contasConvenioResumo).where(and(
    eq(contasConvenioResumo.origem, "XML"),
    eq(contasConvenioResumo.estabelecimentoId, conta.hospitalEstabelecimentoId),
    eq(contasConvenioResumo.convenioId, convenioId),
    eq(contasConvenioResumo.numeroConta, numeroGuia), eq(contasConvenioResumo.numeroLote, numeroLote),
    eq(contasConvenioResumo.arquivoHospitalId, Number(conta.arquivoXmlFinalId)),
  ));
  if (snapshots.length !== 1) return;
  const snapshot = snapshots[0];
  const competencia = snapshot.competencia;
  if (Number(snapshot.id) !== Number(conta.contaConvenioResumoId)
    || !competencia || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(competencia)) return;
  const condicaoAtual = and(
    eq(fabricaContas.tipoAtendimento, tipoAtendimento),
    eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId),
    eq(fabricaContas.convenioId, convenioId),
    eq(fabricaContas.numeroGuia, numeroGuia), eq(fabricaContas.numeroLote, numeroLote),
    sql`EXISTS (SELECT 1 FROM ${contasConvenioResumo} vigente
      WHERE vigente.id = ${fabricaContas.contaConvenioResumoId} AND vigente.origem = 'XML'
        AND vigente.estabelecimentoId = ${fabricaContas.hospitalEstabelecimentoId}
        AND vigente.convenioId = ${fabricaContas.convenioId}
        AND vigente.numeroConta = ${fabricaContas.numeroGuia} AND vigente.numeroLote = ${fabricaContas.numeroLote}
        AND vigente.arquivoHospitalId = ${fabricaContas.arquivoXmlFinalId}
        AND vigente.competencia = ${competencia})`,
  );
  const versaoVigente = async () => {
    const atuais = await db.select({ id: fabricaContas.id, arquivoXmlFinalId: fabricaContas.arquivoXmlFinalId,
      contaConvenioResumoId: fabricaContas.contaConvenioResumoId, updatedAt: fabricaContas.updatedAt })
      .from(fabricaContas).where(condicaoAtual);
    return atuais.length === 1 && Number(atuais[0].id) === conta.id
      && Number(atuais[0].arquivoXmlFinalId) === Number(conta.arquivoXmlFinalId)
      && Number(atuais[0].contaConvenioResumoId) === Number(conta.contaConvenioResumoId)
      && instante(atuais[0].updatedAt) === instante(conta.updatedAt);
  };
  if (!await versaoVigente()) return;
  const itens = await db.select().from(contasConvenioItens).where(and(
    eq(contasConvenioItens.origem, "XML"), eq(contasConvenioItens.estabelecimentoId, conta.hospitalEstabelecimentoId),
    eq(contasConvenioItens.convenioId, convenioId), eq(contasConvenioItens.numeroConta, numeroGuia),
    eq(contasConvenioItens.numeroLote, numeroLote), eq(contasConvenioItens.arquivoId, Number(conta.arquivoXmlFinalId)),
    eq(contasConvenioItens.competencia, competencia),
  ));
  // Validação explícita preserva zero e recusa ausência/valor inválido sem assertions de tipo.
  const totalXml = decimal(snapshot.valorTotal);
  if (!Number.isSafeInteger(snapshot.totalItens) || snapshot.totalItens !== itens.length || !totalXml
    || new Set(itens.map(item => item.id)).size !== itens.length) return;
  const totais: Decimal[] = [];
  for (const item of itens) {
    const total = decimal(item.valorTotal);
    if (!total) return;
    totais.push(total);
  }
  const soma = totais.reduce<Decimal>((acumulado, total) => acumulado.plus(total), new Decimal(0));
  if (!soma.eq(totalXml)) return;
  return { itens, versaoVigente };
}

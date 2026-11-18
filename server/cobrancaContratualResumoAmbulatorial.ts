import Decimal from "decimal.js";
import { and, eq, sql } from "drizzle-orm";
import { contasConvenioItens, contasConvenioResumo, fabricaContas } from "../drizzle/schema";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { enriquecerItensContaComContrato } from "./cobrancaContratualItensConta";

export type ContaAvisoAmbulatorial = {
  id: number;
  hospitalEstabelecimentoId: number;
  convenioId: number | null;
  numeroGuia: string | null;
  numeroLote: string | null;
  tipoAtendimento: string | null;
  arquivoXmlFinalId: unknown;
  contaConvenioResumoId: unknown;
  updatedAt: string | null;
};
export type ResumoAvisoAmbulatorial = {
  status: "disponivel" | "parcial" | "indeterminado" | "indisponivel";
  totalItens: number | null;
  acima: number | null;
  abaixo: number | null;
  conformes: number | null;
  semBase: number | null;
  indisponiveis: number | null;
  diferencaAcima: string | null;
  diferencaAbaixo: string | null;
};
function vazio(status: ResumoAvisoAmbulatorial["status"]): ResumoAvisoAmbulatorial {
  return { status, totalItens: null, acima: null, abaixo: null, conformes: null, semBase: null,
    indisponiveis: null, diferencaAcima: null, diferencaAbaixo: null };
}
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

/** Aviso efêmero: nenhuma escrita, retenção, justificativa ou decisão de auditoria. */
export async function resumirContratoAmbulatorial(
  db: BancoContratosPreco,
  conta: ContaAvisoAmbulatorial,
): Promise<ResumoAvisoAmbulatorial> {
  if (conta.tipoAtendimento !== "ambulatorio_sadt" || !positivo(conta.id)
    || !positivo(conta.hospitalEstabelecimentoId) || conta.hospitalEstabelecimentoId === 2160001
    || !positivo(conta.convenioId) || !positivo(conta.arquivoXmlFinalId) || !positivo(conta.contaConvenioResumoId)
    || !conta.numeroGuia || !conta.numeroLote || !instante(conta.updatedAt)) return vazio("indeterminado");
  try {
    // Não selecionar apenas pelo ID: duplicidade da identidade física também é ambígua.
    const snapshots = await db.select().from(contasConvenioResumo).where(and(
      eq(contasConvenioResumo.origem, "XML"),
      eq(contasConvenioResumo.estabelecimentoId, conta.hospitalEstabelecimentoId),
      eq(contasConvenioResumo.convenioId, conta.convenioId!),
      eq(contasConvenioResumo.numeroConta, conta.numeroGuia),
      eq(contasConvenioResumo.numeroLote, conta.numeroLote),
      eq(contasConvenioResumo.arquivoHospitalId, Number(conta.arquivoXmlFinalId)),
    ));
    if (snapshots.length !== 1) return vazio("indeterminado");
    const snapshot = snapshots[0];
    if (Number(snapshot.id) !== Number(conta.contaConvenioResumoId)
      || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(snapshot.competencia ?? "")) return vazio("indeterminado");
    const competencia = snapshot.competencia!;
    const condicaoAtual = and(
      eq(fabricaContas.tipoAtendimento, "ambulatorio_sadt"),
      eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId),
      eq(fabricaContas.convenioId, conta.convenioId!),
      eq(fabricaContas.numeroGuia, conta.numeroGuia), eq(fabricaContas.numeroLote, conta.numeroLote),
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
    if (!await versaoVigente()) return vazio("indeterminado");
    const itens = await db.select().from(contasConvenioItens).where(and(
      eq(contasConvenioItens.origem, "XML"), eq(contasConvenioItens.estabelecimentoId, conta.hospitalEstabelecimentoId),
      eq(contasConvenioItens.convenioId, conta.convenioId!), eq(contasConvenioItens.numeroConta, conta.numeroGuia),
      eq(contasConvenioItens.numeroLote, conta.numeroLote), eq(contasConvenioItens.arquivoId, Number(conta.arquivoXmlFinalId)),
      eq(contasConvenioItens.competencia, competencia),
    ));
    // Vazio não vira zero conforme se o cabeçalho informa itens perdidos/incompletos.
    const totalXml = decimal(snapshot.valorTotal);
    const totais = itens.map(item => decimal(item.valorTotal));
    if (!Number.isSafeInteger(snapshot.totalItens) || snapshot.totalItens !== itens.length || !totalXml
      || totais.some(total => !total) || new Set(itens.map(item => item.id)).size !== itens.length
      || !totais.reduce((soma, total) => soma.plus(total!), new Decimal(0)).eq(totalXml)) return vazio("indeterminado");
    const enriquecidos = await enriquecerItensContaComContrato(db, conta.hospitalEstabelecimentoId, itens);
    // Não publicar um agregado de uma versão que mudou durante a leitura dos preços.
    if (!await versaoVigente()) return vazio("indeterminado");
    const r: ResumoAvisoAmbulatorial = { status: "disponivel", totalItens: itens.length, acima: 0, abaixo: 0,
      conformes: 0, semBase: 0, indisponiveis: 0, diferencaAcima: "0.00", diferencaAbaixo: "0.00" };
    let acima = new Decimal(0), abaixo = new Decimal(0);
    for (const item of enriquecidos) {
      switch (item.statusCobrancaContrato) {
        case "cobranca_maior_contrato": r.acima!++; acima = acima.plus(new Decimal(item.diferencaContratoXml!).abs()); break;
        case "cobranca_menor_contrato": r.abaixo!++; abaixo = abaixo.plus(item.diferencaContratoXml!); break;
        case "conforme_contrato": r.conformes!++; break;
        case "auditoria_indisponivel": r.indisponiveis!++; break;
        default: r.semBase!++;
      }
    }
    if (r.indisponiveis === itens.length && itens.length > 0) {
      return { ...vazio("indisponivel"), totalItens: itens.length, indisponiveis: itens.length };
    }
    r.status = r.semBase! + r.indisponiveis! > 0 ? "parcial" : "disponivel";
    r.diferencaAcima = r.indisponiveis ? null : acima.toFixed(2);
    r.diferencaAbaixo = r.indisponiveis ? null : abaixo.toFixed(2);
    return r;
  } catch {
    // Falha não impede a listagem, não ressuscita erros antigos e não vira agregado zero.
    return vazio("indisponivel");
  }
}

/** Só recebe contas da página já autorizada pelo router; ausente/false não chama este helper. */
export async function enriquecerResumoAmbulatorial<T extends ContaAvisoAmbulatorial>(
  db: BancoContratosPreco, contas: readonly T[],
): Promise<Array<T & { avisoContratual?: ResumoAvisoAmbulatorial }>> {
  const resultado: Array<T & { avisoContratual?: ResumoAvisoAmbulatorial }> = [];
  for (const conta of contas) resultado.push(conta.tipoAtendimento === "ambulatorio_sadt"
    ? { ...conta, avisoContratual: await resumirContratoAmbulatorial(db, conta) } : conta);
  return resultado;
}

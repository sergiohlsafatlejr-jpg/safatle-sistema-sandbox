import Decimal from "decimal.js";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { enriquecerItensContaComContrato } from "./cobrancaContratualItensConta";
import { lerXmlCanonicoParaContrato, type ContaXmlCanonico } from "./cobrancaContratualXmlCanonico";

export type ContaAvisoAmbulatorial = ContaXmlCanonico;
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

/** Aviso efêmero: nenhuma escrita, retenção, justificativa ou decisão de auditoria. */
export async function resumirContratoAmbulatorial(
  db: BancoContratosPreco,
  conta: ContaAvisoAmbulatorial,
): Promise<ResumoAvisoAmbulatorial> {
  if (conta.tipoAtendimento !== "ambulatorio_sadt") return vazio("indeterminado");
  try {
    const canonico = await lerXmlCanonicoParaContrato(db, conta);
    if (!canonico) return vazio("indeterminado");
    const { itens, versaoVigente } = canonico;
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

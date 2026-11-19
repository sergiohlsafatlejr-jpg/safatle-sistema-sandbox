import { dataCivilReuniaoValida, obterDataReferenciaSaoPaulo } from "../../../shared/fabricaReuniaoMatinal";
import { parseDataPrazoEstrita } from "../../../shared/fabricaPrazoDatas";
import type { ContaFabricaPrazoInput } from "../../../shared/fabricaPrazosAlertas";

type DataRaw = string | Date | null | undefined;

/** SQL sem zona e datas civis da reunião são horário de negócio -03, nunca TZ do processo.
 * ISO com zona continua instante estrito. Não modifica os parsers legados do client.
 */
export function parseDataReuniaoSaoPaulo(raw: DataRaw, horaCivil = 12): Date | null {
  if (raw instanceof Date) return Number.isFinite(raw.getTime()) ? new Date(raw.getTime()) : null;
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (dataCivilReuniaoValida(value)) {
    return parseDataPrazoEstrita(`${value}T${String(horaCivil).padStart(2, "0")}:00:00-03:00`);
  }
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (br) return parseDataReuniaoSaoPaulo(`${br[3]}-${br[2]}-${br[1]}`, horaCivil);
  const semZona = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value);
  return parseDataPrazoEstrita(semZona ? `${value}-03:00` : value);
}

function ordinalCivil(civil: string): number {
  const [ano, mes, dia] = civil.split("-").map(Number);
  const d = new Date(0);
  d.setUTCFullYear(ano, mes - 1, dia);
  d.setUTCHours(12, 0, 0, 0);
  return Math.floor(d.getTime() / 86400000);
}

function altaCivil(raw: DataRaw): string | null {
  if (typeof raw === "string" && dataCivilReuniaoValida(raw.trim())) return raw.trim();
  const data = parseDataReuniaoSaoPaulo(raw);
  if (!data) return null;
  // Alta legada serializada à meia-noite UTC representa a data civil, não chegada.
  if ((raw instanceof Date || (typeof raw === "string" && /[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+]00:?00|[-]00:?00)$/i.test(raw.trim()))) &&
      data.getUTCHours() === 0 && data.getUTCMinutes() === 0 && data.getUTCSeconds() === 0 && data.getUTCMilliseconds() === 0) {
    return data.toISOString().slice(0, 10);
  }
  return obterDataReferenciaSaoPaulo(data);
}

/** Somente os indicadores consumidos na reunião. Dias são civis, horas são inteiras.
 * Limites contratuais preservados: >25 dias e >60 horas (60h59m ainda não estourou).
 */
export function calcularAlertasPrazoReuniaoSaoPaulo(conta: ContaFabricaPrazoInput, agora: Date) {
  const chegada = parseDataReuniaoSaoPaulo(conta.dataRecebimentoSafatle, 8);
  const entrada = parseDataReuniaoSaoPaulo(conta.entradaSetorAtualEm);
  const horasNoSetor = entrada ? Math.max(0, Math.floor((agora.getTime() - entrada.getTime()) / 3600000)) : 0;
  const horasDesdeChegadaSafatle = chegada ? Math.max(0, Math.floor((agora.getTime() - chegada.getTime()) / 3600000)) : null;
  const alta = altaCivil(conta.dataAlta);
  const diasDesdeAlta = alta ? Math.max(0, ordinalCivil(obterDataReferenciaSaoPaulo(agora)) - ordinalCivil(alta)) : null;
  const entregue = ["enviado_convenio", "recursos", "finalizado"].includes(conta.setorAtual || "");
  const pendente = ["recepcao", "faturamento"].includes(conta.setorAtual || "faturamento") && conta.statusSetor !== "concluido";
  const guiaVencida25Dias = !entregue && diasDesdeAlta !== null && diasDesdeAlta > 25;
  const prazoFaturamento60hEstourado = pendente && horasDesdeChegadaSafatle !== null && horasDesdeChegadaSafatle > 60;
  const diasParadosNoSetor = Math.floor(horasNoSetor / 24);
  return {
    horasNoSetor,
    diasParadosNoSetor,
    tempoParadoSetorFormatado: diasParadosNoSetor > 0 ? `${diasParadosNoSetor}d ${horasNoSetor % 24}h (${horasNoSetor}h)` : `${horasNoSetor}h`,
    horasDesdeChegadaSafatle,
    diasDesdeAlta,
    diasRestantesGuia: diasDesdeAlta === null ? null : 25 - diasDesdeAlta,
    guiaVencida25Dias,
    guiaEmAlertaPreventivo: !entregue && !guiaVencida25Dias && diasDesdeAlta !== null && diasDesdeAlta >= 20,
    prazoFaturamento60hEstourado,
    prazoFaturamento60hEmAlerta: pendente && !prazoFaturamento60hEstourado && horasDesdeChegadaSafatle !== null && horasDesdeChegadaSafatle >= 48,
  };
}

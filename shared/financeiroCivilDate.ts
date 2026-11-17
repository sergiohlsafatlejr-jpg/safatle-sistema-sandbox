import { z } from "zod";
import { parseDataCivil } from "./contasPagarImport";

/** Campos SQL DATE representam um dia civil, não um instante para converter de fuso. */
export function valorDataCivil(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  const text = value instanceof Date ? (Number.isNaN(value.getTime()) ? "" : value.toISOString()) : String(value).trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ]\d{2}:\d{2})/.exec(text)?.[1];
  if (iso) return parseDataCivil(iso);
  return parseDataCivil(text);
}

export function formatarDataCivilBR(value: Date | string | null | undefined): string {
  const iso = valorDataCivil(value);
  if (!iso) return "-";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

export function paraInputDataCivil(value: Date | string | null | undefined): string {
  return valorDataCivil(value) ?? "";
}

/** Aceita ISO de input HTML ou data brasileira completa; rejeita 25/10 sem ano e datas impossíveis. */
export const dataCivilFinanceiraSchema = z.string().trim().refine(
  value => /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})$/.test(value) && Boolean(parseDataCivil(value)),
  { message: "Data inválida. Use DD/MM/AAAA ou selecione no calendário." },
).transform(value => parseDataCivil(value)!);

/** Meio-dia UTC permanece no mesmo dia ao escrever DATE em UTC ou America/Sao_Paulo. */
export function dataCivilParaBanco(iso: string): Date {
  return new Date(`${iso}T12:00:00.000Z`);
}

const ANO_CIVIL_MIN = 1900;
const ANO_CIVIL_MAX = 9999;

function validarLimiteCivil(resultado: string, ano: number): string {
  if (ano < ANO_CIVIL_MIN || ano > ANO_CIVIL_MAX || !/^\d{4}-\d{2}-\d{2}$/.test(resultado) || parseDataCivil(resultado) !== resultado) {
    throw new Error(`Data civil fora do limite permitido (${ANO_CIVIL_MIN}-${ANO_CIVIL_MAX}): ${resultado}`);
  }
  return resultado;
}

export function somarDiasCivis(iso: string, dias: number): string {
  const normalizada = valorDataCivil(iso);
  if (!normalizada) throw new Error(`Data civil inválida: ${iso}`);
  if (!Number.isInteger(dias)) throw new Error(`Quantidade de dias inválida: ${dias}`);
  const date = dataCivilParaBanco(normalizada);
  date.setUTCDate(date.getUTCDate() + dias);
  const ano = date.getUTCFullYear();
  return validarLimiteCivil(date.toISOString().slice(0, 10), ano);
}

/** Soma meses civis preservando o dia; ajusta para o último dia do mês destino quando não existir (ex.: 31/01 -> 28/02). */
export function somarMesesCivis(iso: string, meses: number): string {
  const normalizada = valorDataCivil(iso);
  if (!normalizada) throw new Error(`Data civil inválida: ${iso}`);
  if (!Number.isInteger(meses)) throw new Error(`Quantidade de meses inválida: ${meses}`);
  const [ano, mes, dia] = normalizada.split("-").map(Number);
  if (ano < ANO_CIVIL_MIN || ano > ANO_CIVIL_MAX) {
    throw new Error(`Data civil fora do limite permitido (${ANO_CIVIL_MIN}-${ANO_CIVIL_MAX}): ${normalizada}`);
  }
  const totalMeses = ano * 12 + (mes - 1) + meses;
  const novoAno = Math.floor(totalMeses / 12);
  const novoMes = ((totalMeses % 12) + 12) % 12 + 1;
  const ultimoDia = new Date(Date.UTC(novoAno, novoMes, 0)).getUTCDate();
  const novoDia = Math.min(dia, ultimoDia);
  const resultado = `${String(novoAno).padStart(4, "0")}-${String(novoMes).padStart(2, "0")}-${String(novoDia).padStart(2, "0")}`;
  return validarLimiteCivil(resultado, novoAno);
}

export function hojeCivilBrasil(now = new Date()): string {
  const partes = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const valores = Object.fromEntries(partes.map(parte => [parte.type, parte.value]));
  return `${valores.year}-${valores.month}-${valores.day}`;
}

import { detalheGlosaAcatadaExibicao } from "@/lib/glosaAcatadaExibicao";
import { isItemAceitoDemonstrativo, type RecursarItemDemonstrativo, type RecursarItensMarcadosDemonstrativoInput } from "./recursoGlosaDemonstrativo";

export const MAX_REPLICAR_JUSTIFICATIVA_MARCADOS = 500;
export const MAX_JUSTIFICATIVA_REPLICAR = 10_000;

export interface ReplicarJustificativaRow extends RecursarItemDemonstrativo {
  convenioId?: unknown;
  estabelecimentoId?: unknown;
  justificativa?: unknown;
  valorGlosa?: unknown;
}
export interface ReplicarJustificativaItensMarcadosInput extends RecursarItensMarcadosDemonstrativoInput {
  fonteRecebimentoId: number;
  justificativaEsperada: string;
  sobrescreverExistentes: boolean;
  decisao?: "todos" | "recursar" | "aceita" | "pendente";
}
export interface ReplicarJustificativaItensMarcadosOutput {
  success: true;
  aplicados: number;
  ignorados: Record<string, number>;
}

/** Não interpreta classificaçãoMotivo/orientação nem considera rascunho como texto salvo. */
export function justificativaSalvaReplicavel(row: ReplicarJustificativaRow): string | null {
  return typeof row.justificativa === "string" && row.justificativa.trim().length > 0 &&
    row.justificativa.length <= MAX_JUSTIFICATIVA_REPLICAR ? row.justificativa : null;
}

/** Os detalhes persistidos atuais retornam fonte="demo" e omitem somenteLeitura.
 * Ausência é compatível somente nessa origem exata; true/null/tipos inválidos
 * e o fallback envio-informativo continuam bloqueados. O servidor revalida tudo.
 */
function isDetalheDemonstrativoEditavel(row: ReplicarJustificativaRow): boolean {
  return row.fonte === "demo" && (row.somenteLeitura === undefined || row.somenteLeitura === false);
}

/** Somente provas explícitas. A UI não substitui a revalidação transacional do servidor. */
export function isItemSeguroReplicarJustificativa(row: ReplicarJustificativaRow, estabelecimentoId: number): boolean {
  const pagamento = detalheGlosaAcatadaExibicao(row);
  const classificacaoConhecida = [null, "pendente", "recursar", "auto_recursar"].includes(row.classificacaoGlosa as any);
  const aceiteNao = [null, false, 0, "0"].includes(row.glosaAceita as any);
  const valorGlosa = typeof row.valorGlosa === "number" ? row.valorGlosa :
    typeof row.valorGlosa === "string" && /^\d+(\.\d{1,2})?$/.test(row.valorGlosa) ? Number(row.valorGlosa) : NaN;
  return Number.isSafeInteger(estabelecimentoId) && estabelecimentoId > 0 &&
    Number.isSafeInteger(row.id) && row.id > 0 && isDetalheDemonstrativoEditavel(row) &&
    (row.estabelecimentoId === undefined || row.estabelecimentoId === estabelecimentoId) &&
    typeof row.convenioId === "number" && Number.isSafeInteger(row.convenioId) && row.convenioId > 0 &&
    classificacaoConhecida && aceiteNao && !isItemAceitoDemonstrativo(row) && row.recursoId === null &&
    (row.recursoStatus === null || row.recursoStatus === "sem_recurso" || row.recursoStatus === "recurso_criado") &&
    pagamento.disponivel && !pagamento.paga && row.glosaAcatadaSituacao === "sem_comprovacao" &&
    (row.glosaAcatadaManualValor === undefined || row.glosaAcatadaManualValor === "0.00") &&
    Number.isFinite(valorGlosa) && valorGlosa > 0 && valorGlosa <= 9999999999.99 &&
    (row.justificativa === null || typeof row.justificativa === "string");
}

/** Qualquer duplicata de PK divergente bloqueia a fonte e o destino, sem ampliar seleção. */
function rowsSemConflito(rows: ReplicarJustificativaRow[]): ReplicarJustificativaRow[] {
  const unicos = new Map<number, ReplicarJustificativaRow>();
  const bloqueados = new Set<number>();
  for (const row of rows) {
    const anterior = unicos.get(row.id);
    if (anterior && JSON.stringify(anterior) !== JSON.stringify(row)) bloqueados.add(row.id);
    else if (!anterior) unicos.set(row.id, row);
  }
  return [...unicos.values()].filter(row => !bloqueados.has(row.id));
}

/** A fonte só é lida e preservada: aceite/pagamento/vínculo não autorizam destino. */
export function isFonteJustificativaSalvaDemonstrativo(row: ReplicarJustificativaRow, estabelecimentoId: number): boolean {
  return Number.isSafeInteger(estabelecimentoId) && estabelecimentoId > 0 && Number.isSafeInteger(row.id) && row.id > 0 &&
    isDetalheDemonstrativoEditavel(row) &&
    (row.estabelecimentoId === undefined || row.estabelecimentoId === estabelecimentoId) &&
    typeof row.convenioId === "number" && Number.isSafeInteger(row.convenioId) && row.convenioId > 0 &&
    justificativaSalvaReplicavel(row) !== null;
}

export function fontesJustificativaSalvaDemonstrativo(rows: ReplicarJustificativaRow[], estabelecimentoId: number, editingId?: number): ReplicarJustificativaRow[] {
  return rowsSemConflito(rows).filter(row => row.id !== editingId &&
    isFonteJustificativaSalvaDemonstrativo(row, estabelecimentoId));
}

export interface PreviaReplicarJustificativaDemonstrativo {
  fonte: ReplicarJustificativaRow | null;
  justificativaEsperada: string | null;
  destinosIds: number[];
  mantidosExistentes: number;
  excluidos: number;
}

export function previaReplicarJustificativaDemonstrativo(
  rowsVisiveis: ReplicarJustificativaRow[], selecionados: number[], fonteId: number | null,
  estabelecimentoId: number, sobrescreverExistentes = false,
): PreviaReplicarJustificativaDemonstrativo {
  const rows = rowsSemConflito(rowsVisiveis);
  const fonte = fontesJustificativaSalvaDemonstrativo(rowsVisiveis, estabelecimentoId).find(row => row.id === fonteId) ?? null;
  const ids = [...new Set(selecionados)];
  const destinosIds: number[] = [];
  let mantidosExistentes = 0;
  let excluidos = 0;
  for (const id of ids) {
    const row = rows.find(row => row.id === id);
    if (!fonte || !row || row.id === fonte.id || row.convenioId !== fonte.convenioId || !isItemSeguroReplicarJustificativa(row, estabelecimentoId)) {
      excluidos++;
    } else if (row.justificativa === fonte.justificativa) {
      // Texto idêntico é noop também quando a sobrescrita foi autorizada.
      excluidos++;
    } else if (!sobrescreverExistentes && typeof row.justificativa === "string" && row.justificativa.trim()) {
      mantidosExistentes++;
    } else {
      destinosIds.push(row.id);
    }
  }
  return { fonte, justificativaEsperada: fonte ? justificativaSalvaReplicavel(fonte) : null, destinosIds, mantidosExistentes, excluidos };
}

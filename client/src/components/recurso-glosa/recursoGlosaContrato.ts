/**
 * Helpers de UI do comparativo contratual por item no Recurso Glosa Demonstrativo.
 * Os campos são calculados no servidor (server/glosaContratualDemonstrativo.ts).
 */

import { isItemAceitoDemonstrativo } from "./recursoGlosaDemonstrativo";

export type ClassificacaoGlosaContrato =
  | "glosa_indevida"
  | "glosa_contratual_legitima"
  | "conforme_contrato"
  | "sem_preco_tabela"
  | "indeterminado"
  | "auditoria_indisponivel";

export interface LinhaComparativoContratual {
  id: number;
  glosaAceita?: unknown;
  classificacaoGlosa?: unknown;
  recursoId?: unknown;
  recursoStatus?: unknown;
  fonte?: unknown;
  justificativa?: string | null;
  classificacaoContrato?: ClassificacaoGlosaContrato | null;
  valorRecursoSugeridoContrato?: number | null;
}

export const CLASSIFICACAO_CONTRATO_UI: Record<
  ClassificacaoGlosaContrato,
  { label: string; descricao: string; className: string }
> = {
  glosa_indevida: {
    label: "Contestável",
    descricao: "Pago abaixo do valor contratado: a diferença é sugestão para revisão antes do envio.",
    className: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300",
  },
  glosa_contratual_legitima: {
    label: "Glosa procede",
    descricao: "Cobrado acima do contrato e pago exatamente o valor contratado.",
    className: "border-slate-300 bg-slate-50 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300",
  },
  conforme_contrato: {
    label: "Preço OK",
    descricao: "Pago igual ou acima do contratado: a glosa não é explicada por preço — analise o motivo.",
    className: "border-sky-300 bg-sky-50 text-sky-800 dark:bg-sky-950/30 dark:text-sky-300",
  },
  sem_preco_tabela: {
    label: "Sem preço",
    descricao: "Há contrato vigente, mas o código não consta na tabela de preços contratual.",
    className: "border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300",
  },
  indeterminado: {
    label: "Sem base",
    descricao: "Faltam convênio, data de execução, código, quantidade ou contrato vigente para comparar com segurança.",
    className: "border-muted bg-muted/40 text-muted-foreground",
  },
  auditoria_indisponivel: {
    label: "Indisponível",
    descricao: "Não foi possível consultar a base contratual agora.",
    className: "border-red-300 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300",
  },
};

/** Item elegível para fundamentação contratual automática. */
export function contestavelPorContrato(row: LinhaComparativoContratual): boolean {
  return row.classificacaoContrato === "glosa_indevida" &&
    !isItemAceitoDemonstrativo(row) &&
    row.recursoId == null &&
    [undefined, null, "sem_recurso", "recurso_criado"].includes(row.recursoStatus as any) &&
    (row.fonte == null || row.fonte === "demo") &&
    Number.isSafeInteger(row.id) && row.id > 0 &&
    Number.isFinite(row.valorRecursoSugeridoContrato) &&
    Number(row.valorRecursoSugeridoContrato ?? 0) > 0;
}

export function idsContestaveisContrato(rows: LinhaComparativoContratual[]): number[] {
  return [...new Set(rows.filter(contestavelPorContrato).map(row => row.id))];
}

export interface ResumoComparativoContratual {
  total: number;
  contestaveis: number;
  contestaveisComJustificativa: number;
  valorRecuperavel: number;
  legitimas: number;
  conformes: number;
  semPreco: number;
  semBase: number;
  indisponiveis: number;
}

export function resumirComparativoContratual(rows: LinhaComparativoContratual[]): ResumoComparativoContratual {
  const resumo: ResumoComparativoContratual = {
    total: rows.length,
    contestaveis: 0,
    contestaveisComJustificativa: 0,
    valorRecuperavel: 0,
    legitimas: 0,
    conformes: 0,
    semPreco: 0,
    semBase: 0,
    indisponiveis: 0,
  };
  let centavos = 0;
  for (const row of rows) {
    switch (row.classificacaoContrato) {
      case "glosa_indevida":
        if (contestavelPorContrato(row)) {
          resumo.contestaveis++;
          if (String(row.justificativa ?? "").trim()) resumo.contestaveisComJustificativa++;
          centavos += Math.round(Number(row.valorRecursoSugeridoContrato ?? 0) * 100);
        }
        break;
      case "glosa_contratual_legitima":
        resumo.legitimas++;
        break;
      case "conforme_contrato":
        resumo.conformes++;
        break;
      case "sem_preco_tabela":
        resumo.semPreco++;
        break;
      case "auditoria_indisponivel":
        resumo.indisponiveis++;
        break;
      default:
        resumo.semBase++;
    }
  }
  resumo.valorRecuperavel = centavos / 100;
  return resumo;
}

import { z } from "zod";

export const baseMatMedFonteValues = [
  "brasindice",
  "simpro",
  "tnumm",
  "tabela_propria",
] as const;
export type BaseMatMedFonte = (typeof baseMatMedFonteValues)[number];

export const baseMatMedTipoPrecoValues = [
  "pf",
  "pmc",
  "pmvg",
  "auto",
  "nao_aplica",
] as const;
export type BaseMatMedTipoPreco = (typeof baseMatMedTipoPrecoValues)[number];

export interface BaseMatMedPadraoSeed {
  nome: string;
  fonte: BaseMatMedFonte;
  basePreco: BaseMatMedTipoPreco;
  percentualPadrao: number;
  descricao: string;
}

export const BASES_MAT_MED_PADRAO: readonly BaseMatMedPadraoSeed[] = [
  {
    nome: "Brasíndice — PF + 30%",
    fonte: "brasindice",
    basePreco: "pf",
    percentualPadrao: 30,
    descricao:
      "Preço de Fábrica (PF) Brasíndice com acréscimo de 30% (alíquota ICMS aplicada automaticamente pela UF do hospital).",
  },
  {
    nome: "Brasíndice — PMC",
    fonte: "brasindice",
    basePreco: "pmc",
    percentualPadrao: 0,
    descricao:
      "Preço Máximo ao Consumidor (PMC) Brasíndice (alíquota ICMS aplicada automaticamente pela UF do hospital).",
  },
  {
    nome: "Simpro — PF",
    fonte: "simpro",
    basePreco: "pf",
    percentualPadrao: 0,
    descricao: "Preço de Fábrica (PF) da tabela Simpro.",
  },
  {
    nome: "Tabela Própria Acordada",
    fonte: "tabela_propria",
    basePreco: "nao_aplica",
    percentualPadrao: 0,
    descricao: "Tabela própria de MAT/MED negociada diretamente com o convênio.",
  },
] as const;

export const LABEL_BASE_MAT_MED_FONTE: Record<BaseMatMedFonte, string> = {
  brasindice: "Brasíndice",
  simpro: "Simpro",
  tnumm: "TNUMM / TUSS",
  tabela_propria: "Tabela Própria",
};

export const LABEL_BASE_MAT_MED_TIPO_PRECO: Record<BaseMatMedTipoPreco, string> = {
  pf: "PF (Preço de Fábrica)",
  pmc: "PMC (Consumidor / Usuário)",
  pmvg: "PMVG (Venda ao Governo)",
  auto: "Automática (PF → PMC → PMVG)",
  nao_aplica: "Tabela Própria",
};

const percentualSchema = z.number().finite().min(-100).max(1000);

const baseMatMedCamposBase = z.object({
  nome: z.string().trim().min(2, "Informe o nome da Base MAT/MED").max(120),
  fonte: z.enum(baseMatMedFonteValues),
  basePreco: z.enum(baseMatMedTipoPrecoValues),
  percentualPadrao: percentualSchema,
  descricao: z.string().trim().max(500).nullable().optional(),
});

function validarConsistenciaFonteBase(
  data: { fonte: BaseMatMedFonte; basePreco: BaseMatMedTipoPreco; percentualPadrao: number },
  ctx: z.RefinementCtx,
) {
  if (data.fonte === "tabela_propria" && data.basePreco !== "nao_aplica") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["basePreco"],
      message: "Tabela Própria deve usar basePreco = 'nao_aplica'.",
    });
  }
  if (data.fonte === "tabela_propria" && data.percentualPadrao !== 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["percentualPadrao"],
      message: "Tabela Própria utiliza preço final fixo (percentual deve ser 0%).",
    });
  }
  if (data.fonte !== "tabela_propria" && data.basePreco === "nao_aplica") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["basePreco"],
      message: "Selecione PF, PMC, PMVG ou Automática para tabelas de catálogo.",
    });
  }
}

export const criarBaseMatMedSchema = baseMatMedCamposBase
  .strict()
  .superRefine(validarConsistenciaFonteBase);

export const atualizarBaseMatMedSchema = baseMatMedCamposBase
  .extend({
    id: z.number().int().positive().safe(),
  })
  .strict()
  .superRefine(validarConsistenciaFonteBase);

export const alternarAtivoBaseMatMedSchema = z
  .object({
    id: z.number().int().positive().safe(),
    ativo: z.enum(["sim", "nao"]),
  })
  .strict();

export type CriarBaseMatMedInput = z.infer<typeof criarBaseMatMedSchema>;
export type AtualizarBaseMatMedInput = z.infer<typeof atualizarBaseMatMedSchema>;

export function formatarPercentualRegra(percentual: number): string {
  const num = Number(percentual) || 0;
  const formatado = Number.isInteger(num) ? String(num) : num.toFixed(2).replace(".", ",");
  if (num > 0) return `+${formatado}%`;
  if (num < 0) return `${formatado}%`;
  return "0%";
}

export function formatarFormulaBaseMatMed(item: {
  fonte: BaseMatMedFonte;
  basePreco: BaseMatMedTipoPreco;
  percentualPadrao: number;
}): string {
  if (item.fonte === "tabela_propria") {
    return "Tabela Própria (preço final)";
  }
  const baseLabel =
    item.basePreco === "auto"
      ? "Auto"
      : item.basePreco === "nao_aplica"
        ? "—"
        : item.basePreco.toUpperCase();
  if (item.percentualPadrao === 0) return baseLabel;
  return `${baseLabel} ${formatarPercentualRegra(item.percentualPadrao)}`;
}

export function formatarRotuloPadraoCmedRestrito(brasindiceMargemDeflator: number): string {
  const margem = Number.isFinite(brasindiceMargemDeflator) ? brasindiceMargemDeflator : 0;
  if (margem === 0) {
    return "Padrão CMED (PF herdando margem do Brasíndice: 0%)";
  }
  return `Padrão CMED (PF herdando margem do Brasíndice: ${formatarPercentualRegra(margem)})`;
}

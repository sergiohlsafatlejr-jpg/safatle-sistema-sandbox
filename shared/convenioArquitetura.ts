import { z } from "zod";

const dataIso = z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}$/, "Use formato YYYY-MM-DD");
const percentual = z.number().finite().min(-100).max(1000);
const idPositivo = z.number().int().positive().safe();
const idOpcional = idPositivo.nullable().optional();

export const tipoItemTabelaValues = [
  "procedimentos",
  "diarias",
  "taxas",
  "mat_med",
] as const;

export const fonteEdicaoTabelaValues = [
  "cbhpm",
  "amb",
  "tuss",
  "tabela_propria",
] as const;

export const acomodacaoPlanoValues = [
  "enfermaria",
  "apartamento",
  "uti",
  "ambulatorial",
  "outros",
] as const;

export const escopoExcecaoValues = [
  "item",
  "grupo_especialidade",
  "tipo_atendimento",
] as const;

export const tipoAtendimentoExcecaoValues = [
  "internacao",
  "ps",
  "ambulatorial",
  "sadt",
] as const;

export const modoCalculoExcecaoValues = [
  "valor_fixo",
  "percentual_ajuste",
  "nao_coberto",
] as const;

export const salvarConvenioEstabelecimentoConfigSchema = z.object({
  estabelecimentoId: idPositivo,
  convenioId: idPositivo,
  ativo: z.enum(["sim", "nao"]).default("sim"),
  codigoInterno: z.string().trim().max(50).nullable().optional(),
  modoFechamento: z.enum(["mes_civil", "regra_fixa", "calendario_mensal"]).default("mes_civil"),
  periodicidadeFechamento: z.enum(["mensal", "quinzenal"]).default("mensal"),
  diaFechamento1: z.number().int().min(1).max(31).nullable().optional(),
  diaFechamento2: z.number().int().min(1).max(31).nullable().optional(),
  slaMinimoHospitalHoras: z.number().int().min(1).max(720).default(60),
  prazoVencimentoGuiaDias: z.number().int().min(1).max(365).default(25),
  prazoRecursoGlosa: z.number().int().min(1).max(365).default(30),
  tipoTabelaMatMed: z
    .enum([
      "tabela_propria",
      "brasindice_simpro",
      "hibrida",
      "somente_brasindice",
      "somente_simpro",
    ])
    .default("hibrida"),
  categoriaHospitalPadrao: z.string().trim().max(20).nullable().optional(),
  observacoes: z.string().trim().max(2000).nullable().optional(),
});

export const salvarConvenioPlanoSchema = z.object({
  id: idOpcional,
  estabelecimentoId: idPositivo,
  convenioId: idPositivo,
  codigo: z.string().trim().max(50).nullable().optional(),
  subplano: z.string().trim().max(120).nullable().optional(),
  categoria: z.string().trim().max(80).nullable().optional(),
  nome: z.string().trim().min(1, "Nome do plano é obrigatório").max(120),
  acomodacaoPadrao: z.enum(acomodacaoPlanoValues).default("enfermaria"),
  fatorHonorarios: z.number().finite().min(0.1).max(10).default(1),
  ativo: z.enum(["sim", "nao"]).default("sim"),
});

export const salvarEdicaoTabelaPrecoSchema = z.object({
  id: idOpcional,
  estabelecimentoId: idOpcional,
  nome: z.string().trim().min(2, "Nome da edição é obrigatório").max(160),
  tipo: z.enum(tipoItemTabelaValues),
  fonte: z.enum(fonteEdicaoTabelaValues).default("tabela_propria"),
  versao: z.string().trim().max(40).nullable().optional(),
  vigenciaInicio: dataIso,
  descricao: z.string().trim().max(500).nullable().optional(),
  ativo: z.enum(["sim", "nao"]).default("sim"),
});

export const itemEdicaoTabelaInputSchema = z.object({
  codigo: z.string().trim().min(1).max(50),
  codigoAlternativo: z.string().trim().max(50).nullable().optional(),
  nome: z.string().trim().min(1).max(500),
  grupoEspecialidade: z.string().trim().max(120).nullable().optional(),
  porte: z.string().trim().max(40).nullable().optional(),
  numeroAuxiliares: z.number().int().min(0).max(20).nullable().optional(),
  uco: z.number().finite().min(0).nullable().optional(),
  filmeM2: z.number().finite().min(0).nullable().optional(),
  valorPorteAnestesico: z.number().finite().min(0).nullable().optional(),
  valorBase: z.number().finite().min(0),
  unidade: z.string().trim().max(40).nullable().optional(),
});

export const salvarVinculoTabelaSchema = z.object({
  id: idOpcional,
  estabelecimentoId: idPositivo,
  convenioId: idPositivo,
  planoId: idOpcional,
  contratoId: idOpcional,
  edicaoTabelaId: idPositivo,
  tipoItem: z.enum(tipoItemTabelaValues),
  fatorCh: z.number().finite().min(0).max(10000).nullable().optional(),
  fatorUco: z.number().finite().min(0).max(10000).nullable().optional(),
  valorFilme: z.number().finite().min(0).max(10000).nullable().optional(),
  percentualAjuste: percentual.default(0),
  vigenciaInicio: dataIso,
  prioridade: z.number().int().min(1).max(999).default(10),
  ativo: z.enum(["sim", "nao"]).default("sim"),
  observacoes: z.string().trim().max(500).nullable().optional(),
});

export const salvarExcecaoPrecoSchema = z
  .object({
    id: idOpcional,
    estabelecimentoId: idPositivo,
    convenioId: idPositivo,
    planoId: idOpcional,
    escopo: z.enum(escopoExcecaoValues).default("item"),
    tipoItem: z.enum(tipoItemTabelaValues),
    codigoItem: z.string().trim().max(50).nullable().optional(),
    grupoEspecialidade: z.string().trim().max(120).nullable().optional(),
    tipoAtendimento: z.enum(tipoAtendimentoExcecaoValues).nullable().optional(),
    modoCalculo: z.enum(modoCalculoExcecaoValues).default("valor_fixo"),
    valorFixo: z.number().finite().min(0).nullable().optional(),
    percentualAjuste: percentual.nullable().optional(),
    vigenciaInicio: dataIso,
    motivo: z.string().trim().max(500).nullable().optional(),
    ativo: z.enum(["sim", "nao"]).default("sim"),
  })
  .superRefine((data, ctx) => {
    if (data.escopo === "item" && !data.codigoItem) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["codigoItem"],
        message: "Informe o código do item para exceção pontual.",
      });
    }
    if (data.escopo === "grupo_especialidade" && !data.grupoEspecialidade) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["grupoEspecialidade"],
        message: "Informe o grupo ou especialidade para ajuste em bloco.",
      });
    }
    if (data.escopo === "tipo_atendimento" && !data.tipoAtendimento) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tipoAtendimento"],
        message: "Informe o tipo de atendimento.",
      });
    }
    if (data.modoCalculo === "valor_fixo" && (data.valorFixo === null || data.valorFixo === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["valorFixo"],
        message: "Informe o valor fixo da exceção.",
      });
    }
    if (
      data.modoCalculo === "percentual_ajuste" &&
      (data.percentualAjuste === null || data.percentualAjuste === undefined)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["percentualAjuste"],
        message: "Informe o percentual de ajuste.",
      });
    }
  });

export const salvarVinculoRegraSchema = z.object({
  estabelecimentoId: idPositivo,
  convenioId: idPositivo,
  planoId: idOpcional,
  regraNegocioId: idPositivo,
  ativoNoConvenio: z.enum(["sim", "nao"]).default("sim"),
  overrideAcao: z
    .enum(["alerta", "bloquear", "sugerir_adicao", "sugerir_remocao"])
    .nullable()
    .optional(),
  overridePrioridade: z.number().int().min(1).max(99).nullable().optional(),
  overrideObservacao: z.string().trim().max(500).nullable().optional(),
  vigenciaInicio: dataIso.nullable().optional(),
});

export type SalvarConvenioEstabelecimentoConfigInput = z.infer<
  typeof salvarConvenioEstabelecimentoConfigSchema
>;
export type SalvarConvenioPlanoInput = z.infer<typeof salvarConvenioPlanoSchema>;
export type SalvarEdicaoTabelaPrecoInput = z.infer<typeof salvarEdicaoTabelaPrecoSchema>;
export type ItemEdicaoTabelaInput = z.infer<typeof itemEdicaoTabelaInputSchema>;
export type SalvarVinculoTabelaInput = z.infer<typeof salvarVinculoTabelaSchema>;
export type SalvarExcecaoPrecoInput = z.infer<typeof salvarExcecaoPrecoSchema>;
export type SalvarVinculoRegraInput = z.infer<typeof salvarVinculoRegraSchema>;

import { z } from "zod";

const percentual = z.number().finite().min(-100).max(1000);
const hora = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const idOpcional = z.number().int().positive().safe().nullable().optional();

export const contratoFonteBasePrecoValues = [
  "pf",
  "pmc",
  "pmvg",
  "auto",
  "tabela_propria",
  "nao_aplica",
] as const;

export const contratoRestritoBasePrecoValues = [
  "pf",
  "pmvg",
  "tabela_propria",
] as const;

export const regrasContrato220Schema = z
  .object({
    contratoId: z.number().int().positive().safe(),
    estabelecimentoId: z.number().int().positive().safe(),
    matMedBasePreco: z.enum(["auto", "pf", "pmc", "pmvg"]),
    brasindiceBaseMatMedId: idOpcional,
    brasindiceBasePreco: z.enum(contratoFonteBasePrecoValues).nullable().optional(),
    brasindiceMargemDeflator: percentual,
    brasindiceRestritoBaseMatMedId: idOpcional,
    brasindiceRestritoBasePreco: z.enum(contratoRestritoBasePrecoValues).nullable().optional(),
    brasindiceRestritoMargemDeflator: percentual.nullable().optional(),
    simproBaseMatMedId: idOpcional,
    simproBasePreco: z.enum(contratoFonteBasePrecoValues).nullable().optional(),
    simproMargemDeflator: percentual,
    tnummBaseMatMedId: idOpcional,
    tnummBasePreco: z.enum(contratoFonteBasePrecoValues).nullable().optional(),
    tnummMargemDeflator: percentual,
    priorizarTabelaFixaSobreCatalogo: z.enum(["sim", "nao"]),
    prazoEnvioDias: z.number().int().min(1).max(3650).nullable(),
    alertaPreventivoPercentual: z.number().int().min(10).max(99),
    permiteAcrescimoUrgencia: z.enum(["sim", "nao"]),
    percentualAcrescimoUrgencia: z.number().finite().min(0).max(100),
    horaInicioNoturno: hora,
    horaFimNoturno: hora,
    horarioEspecialFds: z.enum(["sim", "nao"]),
    aplicaAcrescimoEm: z.enum(["todos_procedimentos", "honorarios_e_sadt", "consultas_ps"]),
    observacoesRegra: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export type RegrasContrato220Input = z.infer<typeof regrasContrato220Schema>;

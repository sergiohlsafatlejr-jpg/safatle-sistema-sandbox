import { z } from "zod";
import { TIPOS_AMBULATORIAL_PS } from "./fabricaEscopoAtendimento";

export const LIMITES_LIMPEZA_AMBULATORIAL = { lotes: 100, guias: 500, itens: 20_000 } as const;
export const identidadeLoteAmbulatorialLimpezaSchema = z.object({
  hospitalEstabelecimentoId: z.number().int().positive(),
  convenioId: z.number().int().positive(),
  numeroLote: z.string().trim().min(1).max(20).regex(/^[^\u0000-\u001f]+$/),
  competencia: z.string().regex(/^\d{4}\/(0[1-9]|1[0-2])$/),
  tipoAtendimento: z.enum(TIPOS_AMBULATORIAL_PS),
  arquivoXmlFinalId: z.number().int().positive(),
}).strict();
export const filtrosLotesAmbulatoriaisLimpezaSchema = z.object({
  hospitalEstabelecimentoId: z.number().int().positive().optional(),
  convenioId: z.number().int().positive().optional(),
  competencia: z.string().regex(/^\d{4}\/(0[1-9]|1[0-2])$/).optional(),
  tipoAtendimento: z.enum(["todos", ...TIPOS_AMBULATORIAL_PS]).optional(),
}).strict();
export const concluirLimpezaLoteAmbulatorialSchema = identidadeLoteAmbulatorialLimpezaSchema.extend({
  revisaoEsperada: z.string().regex(/^[a-f0-9]{64}$/),
});
export const registrarEnvioLoteAmbulatorialLimpezaSchema = concluirLimpezaLoteAmbulatorialSchema.extend({
  confirmacaoEnvioExterno: z.literal(true),
  metodoEnvioConvenio: z.literal("manual"),
  protocoloEnvio: z.string().trim().min(3).max(120),
});
export type IdentidadeLoteAmbulatorialLimpeza = z.infer<typeof identidadeLoteAmbulatorialLimpezaSchema>;
export type FiltrosLotesAmbulatoriaisLimpeza = z.infer<typeof filtrosLotesAmbulatoriaisLimpezaSchema>;
export type ConcluirLimpezaLoteAmbulatorialInput = z.infer<typeof concluirLimpezaLoteAmbulatorialSchema>;
export type RegistrarEnvioLoteAmbulatorialLimpezaInput = z.infer<typeof registrarEnvioLoteAmbulatorialLimpezaSchema>;
export type ResumoLoteAmbulatorialLimpeza = IdentidadeLoteAmbulatorialLimpeza & {
  chaveGrupo: string;
  totalGuias: number;
  totalItens: number;
  valorTotal: string;
  guiasAguardando: number;
  guiasEmAndamento: number;
  guiasConcluidas: number;
  guiasEnviadas: number;
  statusLote: "aguardando_limpeza" | "limpeza_concluida" | "enviado_convenio" | "bloqueado";
};
export type ResumoLotesAmbulatoriaisLimpezaOutput = {
  lotes: ResumoLoteAmbulatorialLimpeza[];
  totalLotes: number;
  totalGuias: number;
  totalItens: number;
  valorTotal: string;
};
export type RevisaoLoteAmbulatorialLimpezaOutput = {
  identidade: IdentidadeLoteAmbulatorialLimpeza;
  revisaoEsperada: string;
  totalGuias: number;
  totalItens: number;
  valorTotal: string;
  bloqueiosLimpeza: string[];
  bloqueiosEnvio: string[];
  podeConcluir: boolean;
  podeRegistrarEnvio: boolean;
};
export type MutacaoLoteAmbulatorialLimpezaOutput = {
  sucesso: true;
  totalGuias: number;
  totalAlteradas: number;
  totalItens: number;
  valorTotal: string;
  revisaoEsperada: string;
  mensagem: string;
};

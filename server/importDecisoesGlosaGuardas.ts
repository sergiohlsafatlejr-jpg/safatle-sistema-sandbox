import { TRPCError } from "@trpc/server";
import { z } from "zod";

/** Contrato de transporte; não altera elegibilidade/casamento das decisões. */
export const importarDecisoesPlanilhaSchema = z.object({
  estabelecimentoId: z.number().int().positive(),
  convenioId: z.number().int().positive().optional(),
  aplicar: z.boolean().default(false),
  planoPrevio: z.string().min(1).max(128).optional(),
  linhas: z.array(z.object({
    linha: z.number().int().positive(),
    decisao: z.string().max(50),
    protocolo: z.string().max(100).nullish(),
    guiaPrestador: z.string().max(100).nullish(),
    guiaOperadora: z.string().max(100).nullish(),
    sequencialItem: z.union([z.string().max(50), z.number()]).nullish(),
    codigoItem: z.string().max(100).nullish(),
    descricaoItem: z.string().max(1000).nullish(),
    valorGlosa: z.union([z.string().max(50), z.number()]).nullish(),
    justificativa: z.string().max(10000).nullish(),
    observacao: z.string().max(10000).nullish(),
  })).min(1).max(20000),
}).superRefine((input, ctx) => {
  if (input.aplicar && !input.planoPrevio) {
    ctx.addIssue({ code: "custom", path: ["planoPrevio"], message: "Faça uma nova prévia antes de aplicar." });
  }
  const vistas = new Set<number>();
  input.linhas.forEach((linha, index) => {
    if (vistas.has(linha.linha)) ctx.addIssue({ code: "custom", path: ["linhas", index, "linha"], message: "Número de linha duplicado." });
    vistas.add(linha.linha);
  });
});

const mensagens = {
  BAD_REQUEST: "Dados da importação inválidos. Confira as linhas e faça uma nova prévia.",
  UNAUTHORIZED: "Sessão não autorizada para importar decisões.",
  FORBIDDEN: "Sem permissão para importar decisões neste escopo.",
  NOT_FOUND: "Escopo da importação não encontrado.",
  CONFLICT: "Prévia expirada, alterada ou aplicação não confirmada. Faça uma nova prévia antes de tentar novamente.",
  PRECONDITION_FAILED: "Persistência não confirmada. Nenhum sucesso será informado; confira com uma nova prévia.",
  INTERNAL_SERVER_ERROR: "Não foi possível confirmar a importação de decisões. Faça uma nova prévia antes de tentar novamente.",
} as const;

export function erroImportacao(code: keyof typeof mensagens): TRPCError {
  return new TRPCError({ code, message: mensagens[code] });
}

/** Nunca reutiliza mensagem/cause do driver ou de outro serviço e nunca registra payload/SQL. */
export function sanitizarErroImportacao(error: unknown): TRPCError {
  const code = error instanceof TRPCError && Object.hasOwn(mensagens, error.code)
    ? error.code as keyof typeof mensagens : "INTERNAL_SERVER_ERROR";
  return erroImportacao(code);
}

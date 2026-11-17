import { TRPCError } from "@trpc/server";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import {
  consultarIndicadoresPainelTvPublico,
  consultarPainelTvSchema,
  emitirLinkPainelTvPublico,
  emitirLinkPainelTvSchema,
  erroLinkTvInvalido,
} from "../fabricaPainelTvPublico";

const publicoTv = publicProcedure.use(async ({ ctx, next }) => {
  ctx.res.setHeader("Cache-Control", "no-store");
  ctx.res.setHeader("Referrer-Policy", "no-referrer");
  ctx.res.setHeader("X-Robots-Tag", "noindex,nofollow");
  try {
    const result = await next();
    // O parser tRPC devolve BAD_REQUEST em result.error; substituí-lo também,
    // sem expor estrutura, conteúdo do token, SQL ou identidade do emissor.
    if (!result.ok) {
      if (result.error.code === "TOO_MANY_REQUESTS") {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Limite de consultas da TV excedido. Tente novamente em instantes." });
      }
      throw erroLinkTvInvalido();
    }
    return result;
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Limite de consultas da TV excedido. Tente novamente em instantes." });
    }
    throw erroLinkTvInvalido();
  }
});

const emitirTv = adminProcedure.use(async ({ ctx, next }) => {
  ctx.res.setHeader("Cache-Control", "no-store");
  ctx.res.setHeader("Referrer-Policy", "no-referrer");
  ctx.res.setHeader("X-Robots-Tag", "noindex,nofollow");
  try {
    const result = await next();
    if (!result.ok) throw new Error("emissao-negada");
    return result;
  } catch {
    throw new TRPCError({ code: "FORBIDDEN", message: "Não foi possível emitir o link da TV para o hospital informado." });
  }
});

export const fabricaPainelTvPublicoRouter = router({
  // Contrato estrito: hospital único legado OU { escopo: "todos", competencia }.
  // Emissão permanece admin; nenhum ID/lista de permissões vem do cliente em TODOS.
  emitirLink: emitirTv.input(emitirLinkPainelTvSchema).mutation(({ ctx, input }) =>
    emitirLinkPainelTvPublico(ctx.user, input)),
  // Mutation é intencional mesmo sendo somente SELECT: token somente no corpo POST.
  // Nunca aplicar trackedProcedure/auditoria que poderia persistir o token/DTO.
  consultarIndicadores: publicoTv.input(consultarPainelTvSchema).mutation(({ input }) =>
    consultarIndicadoresPainelTvPublico(input)),
});

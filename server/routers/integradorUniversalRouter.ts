import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { sessionTokenFromCookie } from "../easyLocalAgendamentoService";
import {
  TEMPLATES_SQL_ERP,
  universalConexaoInputSchema,
  universalFrequencias,
  universalQueryInputSchema,
} from "../../shared/integradorUniversal";
import {
  listarCatalogoUniversal,
  testarConexaoUniversal,
} from "../integradorUniversalConnector";
import {
  excluirConexaoUniversal,
  excluirQueryUniversal,
  exigirPermissaoGerenciarUniversal,
  exigirPermissaoUsarUniversal,
  listarConexoesUniversal,
  listarQueriesUniversal,
  prepararRascunhoConexaoUniversal,
  registrarStatusTesteConexao,
  resolverConfigConexaoUniversal,
  salvarConexaoUniversal,
  salvarQueryUniversal,
  verificarPermissaoGerenciarUniversal,
  verificarPermissaoUsarUniversal,
} from "../integradorUniversalStore";
import {
  buscarContaDiretoUniversal,
  configurarAgendamentoUniversal,
  consultarDatasetBiUniversal,
  executarQueryUniversalAgora,
  listarDatasetsBiUniversal,
  listarHistoricoExecucoesUniversal,
  testarQueryPreviewUniversal,
} from "../integradorUniversalExecucaoService";
import { deleteHeartbeatJob } from "../_core/heartbeat";

const estabelecimentoInput = z
  .object({
    estabelecimentoId: z.number().int().positive(),
  })
  .strict();

export const integradorUniversalRouter = router({
  permissoes: protectedProcedure
    .input(estabelecimentoInput)
    .query(async ({ input, ctx }) => {
      const [podeGerenciar, podeUsar] = await Promise.all([
        verificarPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId),
        verificarPermissaoUsarUniversal(ctx.user, input.estabelecimentoId),
      ]);
      return {
        isAdminGlobal: ctx.user.role === "admin",
        podeGerenciar,
        podeUsar,
      };
    }),

  obterTemplatesErp: protectedProcedure.query(() => TEMPLATES_SQL_ERP),

  // ==================== FASE 1: CONEXÕES MULTI-BANCO ====================
  listarConexoes: protectedProcedure
    .input(estabelecimentoInput)
    .query(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return listarConexoesUniversal(input.estabelecimentoId);
    }),

  testarConexaoRascunho: protectedProcedure
    .input(universalConexaoInputSchema)
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      const config = await prepararRascunhoConexaoUniversal(input);
      return testarConexaoUniversal(config);
    }),

  testarConexaoSalva: protectedProcedure
    .input(
      estabelecimentoInput
        .extend({ conexaoId: z.number().int().positive() })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      const resolved = await resolverConfigConexaoUniversal(
        input.conexaoId,
        input.estabelecimentoId
      );
      const result = await testarConexaoUniversal(resolved.config);
      await registrarStatusTesteConexao(
        input.conexaoId,
        result.status === "conectado",
        result.status === "conectado" ? null : result.mensagem
      );
      return result;
    }),

  salvarConexao: protectedProcedure
    .input(universalConexaoInputSchema)
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return salvarConexaoUniversal(input, ctx.user);
    }),

  excluirConexao: protectedProcedure
    .input(
      estabelecimentoInput
        .extend({ conexaoId: z.number().int().positive() })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      await excluirConexaoUniversal(
        input.conexaoId,
        input.estabelecimentoId,
        ctx.user
      );
      return { sucesso: true as const };
    }),

  listarCatalogoConexao: protectedProcedure
    .input(
      estabelecimentoInput
        .extend({ conexaoId: z.number().int().positive() })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      const resolved = await resolverConfigConexaoUniversal(
        input.conexaoId,
        input.estabelecimentoId
      );
      return listarCatalogoUniversal(resolved.config);
    }),

  // ==================== FASE 2: QUERIES & BUSCA DE CONTA ====================
  listarQueries: protectedProcedure
    .input(estabelecimentoInput)
    .query(async ({ input, ctx }) => {
      await exigirPermissaoUsarUniversal(ctx.user, input.estabelecimentoId);
      return listarQueriesUniversal(input.estabelecimentoId);
    }),

  testarQueryPreview: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive(),
          conexaoId: z.number().int().positive(),
          querySql: z.string().trim().min(10).max(20000),
          parametrosTeste: z.record(z.string(), z.string()).optional(),
        })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return testarQueryPreviewUniversal(input);
    }),

  salvarQuery: protectedProcedure
    .input(universalQueryInputSchema)
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return salvarQueryUniversal(input, ctx.user.id);
    }),

  excluirQuery: protectedProcedure
    .input(
      estabelecimentoInput
        .extend({ queryId: z.number().int().positive() })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      const { taskUid } = await excluirQueryUniversal(
        input.queryId,
        input.estabelecimentoId
      );
      if (taskUid) {
        const token = sessionTokenFromCookie(ctx.req.headers.cookie);
        await deleteHeartbeatJob(taskUid, token).catch(() => undefined);
      }
      return { sucesso: true as const };
    }),

  buscarContaDireto: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive(),
          queryId: z.number().int().positive().optional(),
          termo: z.string().trim().min(1).max(120),
          forcarAtualizacao: z.boolean().optional().default(false),
        })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoUsarUniversal(ctx.user, input.estabelecimentoId);
      return buscarContaDiretoUniversal(input);
    }),

  // ==================== FASES 3 & 4: EXECUÇÃO BATCH, AGENDAMENTO E BI ====================
  executarQueryAgora: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive(),
          queryId: z.number().int().positive(),
          apenasPrevia: z.boolean().optional().default(false),
          aprovarReducao: z.boolean().optional().default(false),
        })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return executarQueryUniversalAgora(input);
    }),

  configurarAgendamento: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive(),
          queryId: z.number().int().positive(),
          acao: z.enum(["ativar", "pausar", "remover"]),
          frequencia: z.enum(universalFrequencias).optional(),
          horarioBrasilia: z
            .string()
            .regex(/^\d{2}:\d{2}$/)
            .optional(),
        })
        .strict()
    )
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return configurarAgendamentoUniversal({
        ...input,
        actorId: ctx.user.id,
        userSessionToken: sessionTokenFromCookie(ctx.req.headers.cookie),
      });
    }),

  listarHistoricoExecucoes: protectedProcedure
    .input(
      estabelecimentoInput
        .extend({ limite: z.number().int().min(1).max(100).optional() })
        .strict()
    )
    .query(async ({ input, ctx }) => {
      await exigirPermissaoGerenciarUniversal(ctx.user, input.estabelecimentoId);
      return listarHistoricoExecucoesUniversal(
        input.estabelecimentoId,
        input.limite ?? 30
      );
    }),

  listarDatasetsBi: protectedProcedure
    .input(estabelecimentoInput)
    .query(async ({ input, ctx }) => {
      await exigirPermissaoUsarUniversal(ctx.user, input.estabelecimentoId);
      return listarDatasetsBiUniversal(input.estabelecimentoId);
    }),

  consultarDatasetBi: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive(),
          queryId: z.number().int().positive(),
          pagina: z.number().int().min(1).optional().default(1),
          tamanhoPagina: z.number().int().min(10).max(200).optional().default(50),
        })
        .strict()
    )
    .query(async ({ input, ctx }) => {
      await exigirPermissaoUsarUniversal(ctx.user, input.estabelecimentoId);
      return consultarDatasetBiUniversal(input);
    }),
});

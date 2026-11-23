import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { permissoesEstabelecimento, users } from "../../drizzle/schema";
import {
  canalEntregaRelatorioSchema,
  frequenciaAssinaturaRelatorioSchema,
  parametrosGeracaoRelatorioSchema,
  tipoRelatorioInteligenteSchema,
} from "../../shared/relatoriosInteligentes";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb, verificarPermissaoEstabelecimento } from "../db";
import {
  dispararAssinaturaImediata,
  enviarRelatorioInteligentePorEmail,
  excluirAssinaturaAutomatica,
  listarAssinaturasEstabelecimento,
  listarLogsEntregaEstabelecimento,
  salvarAssinaturaAutomatica,
} from "../services/relatoriosInteligentes/assinaturasSchedulerService";
import {
  listarRelatoriosPermitidosUsuario,
  listarModulosPermitidosNoEstabelecimento,
  type IdentidadeUsuarioRelatorio,
} from "../services/relatoriosInteligentes/rbacRelatoriosService";
import { renderizarPdfRelatorioInteligente } from "../services/relatoriosInteligentes/relatorioExecutivoPdfService";
import {
  gerarRelatorioInteligente,
  listarHistoricoRelatoriosInteligentes,
  obterRelatorioHistoricoPorId,
  validarAutorizacaoSnapshotAtual,
} from "../services/relatoriosInteligentes/relatoriosInteligentesEngine";

function extrairIdentidadeCtx(user: {
  id: number;
  role: string;
  name?: string | null;
  email?: string | null;
}): IdentidadeUsuarioRelatorio {
  return {
    id: user.id,
    role: user.role,
    name: user.name ?? null,
    email: user.email ?? null,
  };
}

async function exigirAcessoEstabelecimento(
  user: IdentidadeUsuarioRelatorio,
  estabelecimentoId: number,
) {
  if (user.role === "admin") return;
  const podeVer = await verificarPermissaoEstabelecimento(
    user.id,
    estabelecimentoId,
    "visualizar",
  );
  if (!podeVer) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Sem permissão de visualização para este estabelecimento.",
    });
  }
}

export const relatoriosInteligentesRouter = router({
  catalogoPermitido: protectedProcedure
    .input(z.object({ estabelecimentoId: z.number().int().positive(), usuarioId: z.number().int().positive().optional() }))
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      if (input.usuarioId !== undefined && input.usuarioId !== user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Contexto de usuário alterado; revalide a sessão." });
      const relatorios = await listarRelatoriosPermitidosUsuario(user, input.estabelecimentoId);
      const modulos = await listarModulosPermitidosNoEstabelecimento(user, input.estabelecimentoId);
      return {
        relatorios,
        contextoAutorizacao: { usuarioId: user.id, estabelecimentoId: input.estabelecimentoId, modulos: [...modulos].sort() },
      };
    }),

  gerar: protectedProcedure
    .input(parametrosGeracaoRelatorioSchema)
    .mutation(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      return gerarRelatorioInteligente(input, {
        user,
        canalOrigem: "portal",
      });
    }),

  exportarPdf: protectedProcedure
    .input(parametrosGeracaoRelatorioSchema)
    .mutation(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      const relatorio = await gerarRelatorioInteligente(input, {
        user,
        canalOrigem: "portal",
      });
      await validarAutorizacaoSnapshotAtual(relatorio.snapshot, user);
      const pdf = await renderizarPdfRelatorioInteligente(relatorio);
      await validarAutorizacaoSnapshotAtual(relatorio.snapshot, user);
      return {
        fileName: pdf.fileName,
        mimeType: pdf.mimeType,
        base64: pdf.buffer.toString("base64"),
      };
    }),

  enviarMeuEmail: protectedProcedure
    .input(parametrosGeracaoRelatorioSchema)
    .mutation(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      const res = await enviarRelatorioInteligentePorEmail({
        userDestinatario: user,
        parametrosRelatorio: input,
      });
      if (!res.ok) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: res.error || "Não foi possível enviar o relatório por e-mail.",
        });
      }
      return res;
    }),

  historico: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        tipoRelatorio: tipoRelatorioInteligenteSchema.optional(),
        limite: z.number().int().min(1).max(50).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      return listarHistoricoRelatoriosInteligentes({
        user,
        estabelecimentoId: input.estabelecimentoId,
        tipoRelatorio: input.tipoRelatorio,
        limite: input.limite,
      });
    }),

  obterDoHistorico: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        historicoId: z.number().int().positive(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      return obterRelatorioHistoricoPorId({
        user,
        estabelecimentoId: input.estabelecimentoId,
        historicoId: input.historicoId,
      });
    }),

  // ==========================================================================
  // Gestão de Assinaturas Automáticas (E-mail)
  // ==========================================================================

  listarUsuariosHospital: protectedProcedure
    .input(z.object({ estabelecimentoId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(user, input.estabelecimentoId);

      if (user.role !== "admin") {
        return [
          {
            id: user.id,
            name: user.name || `Usuário #${user.id}`,
            email: user.email || null,
          },
        ];
      }

      const db = await getDb();
      if (!db) return [];

      const vinculados = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
        })
        .from(permissoesEstabelecimento)
        .innerJoin(users, eq(users.id, permissoesEstabelecimento.userId))
        .where(
          and(
            eq(permissoesEstabelecimento.estabelecimentoId, input.estabelecimentoId),
            eq(permissoesEstabelecimento.podeVisualizar, "sim"),
          ),
        );

      const admins = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
        })
        .from(users)
        .where(eq(users.role, "admin"));

      const mapa = new Map<number, { id: number; name: string; email: string | null }>();
      for (const u of [...admins, ...vinculados]) {
        mapa.set(u.id, {
          id: u.id,
          name: u.name || u.email || `Usuário #${u.id}`,
          email: u.email || null,
        });
      }
      return [...mapa.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    }),

  listarAssinaturas: protectedProcedure
    .input(z.object({ estabelecimentoId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(user, input.estabelecimentoId);
      const todas = await listarAssinaturasEstabelecimento(input.estabelecimentoId);
      if (user.role === "admin") return todas;
      return todas.filter((a) => a.userId === user.id);
    }),

  salvarAssinatura: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive().optional(),
        estabelecimentoId: z.number().int().positive(),
        targetUserId: z.number().int().positive().optional(),
        nomeDestinatario: z.string().trim().max(255).optional().nullable(),
        tiposRelatorios: z.array(tipoRelatorioInteligenteSchema).min(1).max(12),
        canalEntrega: canalEntregaRelatorioSchema.default("email"),
        frequencia: frequenciaAssinaturaRelatorioSchema.default("mensal"),
        diaExecucao: z.number().int().min(0).max(28).default(5),
        horaExecucao: z.number().int().min(0).max(23).default(8),
        ativo: z.enum(["sim", "nao"]).default("sim"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const actor = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(actor, input.estabelecimentoId);
      return salvarAssinaturaAutomatica({
        actor,
        id: input.id,
        estabelecimentoId: input.estabelecimentoId,
        targetUserId: input.targetUserId || actor.id,
        nomeDestinatario: input.nomeDestinatario,
        tiposRelatorios: input.tiposRelatorios,
        canalEntrega: input.canalEntrega,
        frequencia: input.frequencia,
        diaExecucao: input.diaExecucao,
        horaExecucao: input.horaExecucao,
        ativo: input.ativo,
      });
    }),

  excluirAssinatura: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        estabelecimentoId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const actor = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(actor, input.estabelecimentoId);
      return excluirAssinaturaAutomatica({
        actor,
        id: input.id,
        estabelecimentoId: input.estabelecimentoId,
      });
    }),

  dispararTesteAssinatura: protectedProcedure
    .input(
      z.object({
        assinaturaId: z.number().int().positive(),
        estabelecimentoId: z.number().int().positive(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const actor = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(actor, input.estabelecimentoId);
      return dispararAssinaturaImediata({
        actor,
        assinaturaId: input.assinaturaId,
        estabelecimentoId: input.estabelecimentoId,
      });
    }),

  listarLogsEntrega: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        limite: z.number().int().min(1).max(100).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const user = extrairIdentidadeCtx(ctx.user);
      await exigirAcessoEstabelecimento(user, input.estabelecimentoId);
      const logs = await listarLogsEntregaEstabelecimento(
        input.estabelecimentoId,
        input.limite || 30,
      );
      if (user.role === "admin") return logs;
      return logs.filter((l) => l.userId === user.id);
    }),
});

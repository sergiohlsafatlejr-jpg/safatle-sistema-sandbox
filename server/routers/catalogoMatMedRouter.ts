import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { catalogoBrasindiceSimpro } from "../../drizzle/schema";
import {
  alternarAtivoBaseMatMedSchema,
  atualizarBaseMatMedSchema,
  baseMatMedFonteValues,
  criarBaseMatMedSchema,
} from "../../shared/basesMatMed";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import {
  alternarAtivoBaseMatMed,
  atualizarBaseMatMed,
  criarBaseMatMed,
  listarBasesMatMed,
  restaurarBasesPadraoMatMed,
} from "../basesMatMedService";
import {
  ALIQUOTAS_ICMS_UF_PADRAO,
  buscarReferenciasMatMedPorItens,
  desativarItemCatalogoBrasindiceSimpro,
  excluirEdicaoCatalogoBrasindiceSimpro,
  importarCatalogoBrasindiceSimpro,
  inferirFontePorCodigoTabelaTiss,
  isMissingCatalogoTissTableError,
  listarCatalogoBrasindiceSimpro,
  lerXmlItensAuditoriaTissPorArquivo,
  resumoCatalogoBrasindiceSimpro,
} from "../catalogoBrasindiceSimproService";
import { validarDataReferenciaIso } from "../contratosPrecoAplicavel";
import { getDb, verificarPermissaoEstabelecimento } from "../db";

const fonteSchema = z.enum(["brasindice", "simpro", "tnumm"]);
const tipoItemSchema = z.enum(["medicamento", "material", "dieta", "gas", "outros"]);

async function exigirAcessoCatalogoEstabelecimento(
  user: { id: number; role: string },
  estabelecimentoId: number | null | undefined,
  nivel: "visualizar" | "editar" | "gerenciar",
  exigirAdminSeGlobal = false,
) {
  if (!estabelecimentoId) {
    if (exigirAdminSeGlobal && user.role !== "admin") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Apenas administradores podem alterar o catálogo global Brasíndice/Simpro/TNUMM.",
      });
    }
    return;
  }

  if (user.role === "admin") return;
  const permitido = await verificarPermissaoEstabelecimento(user.id, estabelecimentoId, nivel);
  if (!permitido) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Sem permissão neste estabelecimento para esta operação no catálogo.",
    });
  }
}

function formatarVigenciaCampo(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

export const catalogoMatMedRouter = router({
  metadadosTissPorArquivo: protectedProcedure
    .input(z.object({ arquivoId: z.number().int().positive(), estabelecimentoId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      await exigirAcessoCatalogoEstabelecimento(ctx.user, input.estabelecimentoId, "visualizar");
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Banco indisponível." });
      return lerXmlItensAuditoriaTissPorArquivo(db, input);
    }),

  aliquotasPadraoUf: protectedProcedure.query(() => {
    return ALIQUOTAS_ICMS_UF_PADRAO;
  }),

  listarBases: protectedProcedure
    .input(
      z
        .object({
          fonte: z.enum(baseMatMedFonteValues).optional(),
          somenteAtivas: z.boolean().optional(),
        })
        .strict()
        .optional(),
    )
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Banco de dados indisponível",
        });
      }
      return listarBasesMatMed(db, input);
    }),

  criarBase: adminProcedure
    .input(criarBaseMatMedSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Banco de dados indisponível",
        });
      }
      try {
        return await criarBaseMatMed(db, {
          ...input,
          atualizadoPorId: ctx.user.id,
          atualizadoPorNome: ctx.user.name ?? ctx.user.email ?? null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Erro ao cadastrar Base MAT/MED";
        throw new TRPCError({
          code: /ainda não migrada/i.test(message) ? "PRECONDITION_FAILED" : "BAD_REQUEST",
          message,
        });
      }
    }),

  atualizarBase: adminProcedure
    .input(atualizarBaseMatMedSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Banco de dados indisponível",
        });
      }
      try {
        return await atualizarBaseMatMed(db, {
          ...input,
          atualizadoPorId: ctx.user.id,
          atualizadoPorNome: ctx.user.name ?? ctx.user.email ?? null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Erro ao atualizar Base MAT/MED";
        throw new TRPCError({
          code: /não encontrada/i.test(message)
            ? "NOT_FOUND"
            : /ainda não migrada/i.test(message)
              ? "PRECONDITION_FAILED"
              : "BAD_REQUEST",
          message,
        });
      }
    }),

  alternarAtivoBase: adminProcedure
    .input(alternarAtivoBaseMatMedSchema)
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Banco de dados indisponível",
        });
      }
      try {
        return await alternarAtivoBaseMatMed(db, {
          ...input,
          atualizadoPorId: ctx.user.id,
          atualizadoPorNome: ctx.user.name ?? ctx.user.email ?? null,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Erro ao alterar status da Base MAT/MED";
        throw new TRPCError({
          code: /não encontrada/i.test(message)
            ? "NOT_FOUND"
            : /ainda não migrada/i.test(message)
              ? "PRECONDITION_FAILED"
              : "BAD_REQUEST",
          message,
        });
      }
    }),

  restaurarBasesPadrao: adminProcedure.mutation(async ({ ctx }) => {
    const db = await getDb();
    if (!db) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Banco de dados indisponível",
      });
    }
    try {
      return await restaurarBasesPadraoMatMed(db, {
        atualizadoPorId: ctx.user.id,
        atualizadoPorNome: ctx.user.name ?? ctx.user.email ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Erro ao carregar bases padrão";
      throw new TRPCError({
        code: /ainda não migrada/i.test(message) ? "PRECONDITION_FAILED" : "BAD_REQUEST",
        message,
      });
    }
  }),

  listar: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive().nullable().optional(),
        incluirGlobais: z.boolean().optional(),
        fonte: fonteSchema.optional(),
        uf: z.string().max(4).optional(),
        tipoItem: tipoItemSchema.optional(),
        edicao: z.string().max(40).optional(),
        busca: z.string().max(120).optional(),
        somenteAtivos: z.boolean().optional(),
        dataReferencia: z.string().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await exigirAcessoCatalogoEstabelecimento(
        ctx.user,
        input.estabelecimentoId,
        "visualizar",
        false,
      );
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }

      if (input.dataReferencia) {
        try {
          validarDataReferenciaIso(input.dataReferencia);
        } catch (err) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: err instanceof Error ? err.message : "Data inválida",
          });
        }
      }

      const resultado = await listarCatalogoBrasindiceSimpro(db, input);
      return {
        ...resultado,
        itens: resultado.itens.map((item) => ({
          ...item,
          vigenciaInicio: formatarVigenciaCampo(item.vigenciaInicio),
          vigenciaFim: formatarVigenciaCampo(item.vigenciaFim),
        })),
      };
    }),

  resumo: protectedProcedure
    .input(
      z
        .object({
          estabelecimentoId: z.number().int().positive().nullable().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      await exigirAcessoCatalogoEstabelecimento(
        ctx.user,
        input?.estabelecimentoId,
        "visualizar",
        false,
      );
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }
      const res = await resumoCatalogoBrasindiceSimpro(db, input?.estabelecimentoId);
      return {
        ...res,
        edicoes: res.edicoes.map((e: any) => ({
          ...e,
          totalItens: Number(e.totalItens ?? 0),
          vigenciaInicio: formatarVigenciaCampo(e.vigenciaInicio),
          vigenciaFim: formatarVigenciaCampo(e.vigenciaFim),
        })),
      };
    }),

  importar: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive().nullable().optional(),
        fonte: fonteSchema,
        uf: z.string().max(4).nullable().optional(),
        aliquotaIcms: z.number().min(0).max(40).nullable().optional(),
        edicao: z.string().trim().min(1).max(40),
        vigenciaInicio: z.string(),
        vigenciaFim: z.string().nullable().optional(),
        tipoItemPadrao: tipoItemSchema.optional(),
        nomeArquivo: z.string().max(255).optional(),
        conteudoBase64: z.string().optional(),
        itensManuais: z.array(z.record(z.string(), z.unknown())).max(5000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const escopoEstab = input.estabelecimentoId ?? null;
      await exigirAcessoCatalogoEstabelecimento(ctx.user, escopoEstab, "editar", true);

      try {
        validarDataReferenciaIso(input.vigenciaInicio);
        if (input.vigenciaFim) validarDataReferenciaIso(input.vigenciaFim);
      } catch (err) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Data de vigência inválida",
        });
      }

      if (!input.conteudoBase64 && (!input.itensManuais || !input.itensManuais.length)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Envie um arquivo TXT/DBF/CSV/Excel ou uma lista de itens para importação.",
        });
      }

      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }

      try {
        return await importarCatalogoBrasindiceSimpro(db, {
          estabelecimentoId: escopoEstab,
          fonte: input.fonte,
          uf: input.uf,
          aliquotaIcms: input.aliquotaIcms ?? null,
          edicao: input.edicao,
          vigenciaInicio: input.vigenciaInicio,
          vigenciaFim: input.vigenciaFim ?? null,
          tipoItemPadrao: input.tipoItemPadrao,
          nomeArquivo: input.nomeArquivo,
          conteudoBase64: input.conteudoBase64,
          itensManuais: input.itensManuais,
          importadoPorId: ctx.user.id,
          importadoPorNome: ctx.user.name ?? ctx.user.email ?? undefined,
          autorizarGlobalAdmin: escopoEstab === null && ctx.user.role === "admin",
        });
      } catch (err) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "Falha ao importar catálogo",
        });
      }
    }),

  simularCalculo: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive().nullable().optional(),
        ufHospital: z.string().max(4).nullable().optional(),
        codigoItem: z.string().trim().min(1).max(64),
        dataExecucao: z.string(),
        codigoTabela: z.string().max(8).nullable().optional(),
        tipoDespesa: z.string().max(32).nullable().optional(),
        fontePreferencial: fonteSchema.optional(),
        basePreco: z.enum(["pf", "pmc", "pmvg", "auto"]).default("pf"),
        fatorConversaoPercentual: z.number().min(0).max(500).default(100),
        margemOuDeflatorPercentual: z.number().min(-99).max(500).default(0),
        quantidade: z.number().positive().default(1),
      }),
    )
    .query(async ({ ctx, input }) => {
      await exigirAcessoCatalogoEstabelecimento(
        ctx.user,
        input.estabelecimentoId,
        "visualizar",
        false,
      );
      try {
        validarDataReferenciaIso(input.dataExecucao);
      } catch (err) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: err instanceof Error ? err.message : "dataExecucao inválida (YYYY-MM-DD)",
        });
      }

      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }

      const fontePreferencial =
        input.fontePreferencial ??
        inferirFontePorCodigoTabelaTiss(input.codigoTabela, input.tipoDespesa);
      const mapa = await buscarReferenciasMatMedPorItens(db, {
        estabelecimentoId: input.estabelecimentoId ?? null,
        ufHospital: input.ufHospital ?? null,
        itens: [
          {
            codigoItem: input.codigoItem,
            dataExecucao: input.dataExecucao,
            codigoTabela: input.codigoTabela,
            tipoDespesa: input.tipoDespesa,
            fontePreferencial,
          },
        ],
        basePreco: input.basePreco,
        fatorConversaoPercentual: input.fatorConversaoPercentual,
        margemOuDeflatorPercentual: input.margemOuDeflatorPercentual,
      });

      const key = `${input.codigoItem.trim()}::${input.dataExecucao}::${fontePreferencial ?? ""}`;
      const match = mapa.get(key);
      if (!match) {
        return { encontrado: false as const };
      }

      const valorTotalCalculado = Number(
        new Decimal(match.valorUnitarioCalculado).mul(input.quantidade).toDecimalPlaces(2).toString(),
      );

      return {
        encontrado: true as const,
        matchTipo: match.matchTipo,
        baseUtilizada: match.baseUtilizada,
        valorUnitarioBase: match.valorUnitarioBase,
        valorUnitarioCalculado: match.valorUnitarioCalculado,
        valorTotalCalculado,
        fatorFracionamento: match.fatorFracionamento,
        item: {
          ...match.item,
          vigenciaInicio: formatarVigenciaCampo(match.item.vigenciaInicio),
          vigenciaFim: formatarVigenciaCampo(match.item.vigenciaFim),
        },
      };
    }),

  desativarItem: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        ativo: z.enum(["sim", "nao"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }

      let rows: Array<{ id: number; estabelecimentoId: number | null }> = [];
      try {
        rows = await db
          .select({
            id: catalogoBrasindiceSimpro.id,
            estabelecimentoId: catalogoBrasindiceSimpro.estabelecimentoId,
          })
          .from(catalogoBrasindiceSimpro)
          .where(eq(catalogoBrasindiceSimpro.id, input.id))
          .limit(1);
      } catch (err) {
        if (isMissingCatalogoTissTableError(err)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Tabela catalogo_brasindice_simpro ainda não migrada (0148).",
          });
        }
        throw err;
      }

      const item = rows[0];
      if (!item) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Item de catálogo não encontrado",
        });
      }

      await exigirAcessoCatalogoEstabelecimento(ctx.user, item.estabelecimentoId, "editar", true);
      return desativarItemCatalogoBrasindiceSimpro(db, {
        ...input,
        estabelecimentoId: item.estabelecimentoId,
        autorizarGlobalAdmin: item.estabelecimentoId === null && ctx.user.role === "admin",
        usuarioId: ctx.user.id,
        usuarioNome: ctx.user.name ?? ctx.user.email ?? null,
      });
    }),

  excluirEdicao: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive().nullable(),
        fonte: fonteSchema,
        uf: z.string().max(4).nullable().optional(),
        edicao: z.string().trim().min(1).max(40),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await exigirAcessoCatalogoEstabelecimento(
        ctx.user,
        input.estabelecimentoId,
        "gerenciar",
        true,
      );
      const db = await getDb();
      if (!db) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Banco de dados indisponível",
        });
      }
      try {
        return await excluirEdicaoCatalogoBrasindiceSimpro(db, {
          ...input,
          autorizarGlobalAdmin: input.estabelecimentoId === null && ctx.user.role === "admin",
          usuarioId: ctx.user.id,
          usuarioNome: ctx.user.name ?? ctx.user.email ?? null,
        });
      } catch (err) {
        if (isMissingCatalogoTissTableError(err)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Tabela catalogo_brasindice_simpro ainda não migrada (0148).",
          });
        }
        throw err;
      }
    }),
});

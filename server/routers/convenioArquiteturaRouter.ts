import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb, verificarPermissaoEstabelecimento } from "../db";
import {
  convenioEstabelecimentoConfig,
  convenioExcecoesPreco,
  convenioPlanos,
  convenioRegrasVinculo,
  convenios,
  convenioTabelasVinculo,
  edicoesTabelaPreco,
  edicoesTabelaPrecoItens,
  tabelasPreco,
} from "../../drizzle/schema";
import {
  itemEdicaoTabelaInputSchema,
  salvarConvenioEstabelecimentoConfigSchema,
  salvarConvenioPlanoSchema,
  salvarEdicaoTabelaPrecoSchema,
  salvarExcecaoPrecoSchema,
  salvarVinculoRegraSchema,
  salvarVinculoTabelaSchema,
} from "../../shared/convenioArquitetura";
import {
  listarPlanosConvenioDb,
  listarRegrasEfetivasConvenioDb,
  obterConfiguracaoEfetivaConvenioDb,
  resolverConfiguracaoEfetiva,
  simularContaExistenteDb,
  simularPrecoCascataDb,
} from "../convenioArquiteturaService";

function dbObrigatorio(db: Awaited<ReturnType<typeof getDb>>) {
  if (!db) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Banco de dados indisponível.",
    });
  }
  return db;
}

async function exigirPermissao(
  user: { id: number; role: string },
  estabelecimentoId: number,
  tipo: "visualizar" | "gerenciar" = "visualizar"
) {
  if (user.role === "admin") return;
  const ok = await verificarPermissaoEstabelecimento(user.id, estabelecimentoId, tipo);
  if (!ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Sem permissão para este estabelecimento.",
    });
  }
}

export const convenioArquiteturaRouter = router({
  // ========================
  // 1. CAMADA 2: CONVÊNIO × ESTABELECIMENTO
  // ========================
  obterConfigEstabelecimento: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return obterConfiguracaoEfetivaConvenioDb(db, input.estabelecimentoId, input.convenioId);
    }),

  listarConfigsEstabelecimento: protectedProcedure
    .input(z.object({ estabelecimentoId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());

      const [todosConvenios, configsLocais] = await Promise.all([
        db.select().from(convenios).orderBy(convenios.nome),
        db
          .select()
          .from(convenioEstabelecimentoConfig)
          .where(eq(convenioEstabelecimentoConfig.estabelecimentoId, input.estabelecimentoId)),
      ]);

      const mapaLocal = new Map(configsLocais.map(c => [c.convenioId, c]));
      return todosConvenios.map(conv => ({
        convenio: conv,
        configEfetiva: resolverConfiguracaoEfetiva(
          conv,
          input.estabelecimentoId,
          mapaLocal.get(conv.id) ?? null
        ),
        possuiConfigLocal: mapaLocal.has(conv.id),
      }));
    }),

  salvarConfigEstabelecimento: protectedProcedure
    .input(salvarConvenioEstabelecimentoConfigSchema)
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      const [existente] = await db
        .select({ id: convenioEstabelecimentoConfig.id })
        .from(convenioEstabelecimentoConfig)
        .where(
          and(
            eq(convenioEstabelecimentoConfig.estabelecimentoId, input.estabelecimentoId),
            eq(convenioEstabelecimentoConfig.convenioId, input.convenioId)
          )
        )
        .limit(1);

      const payload = {
        ativo: input.ativo,
        codigoInterno: input.codigoInterno ?? null,
        modoFechamento: input.modoFechamento,
        periodicidadeFechamento: input.periodicidadeFechamento,
        diaFechamento1: input.diaFechamento1 ?? null,
        diaFechamento2: input.diaFechamento2 ?? null,
        slaMinimoHospitalHoras: input.slaMinimoHospitalHoras,
        prazoVencimentoGuiaDias: input.prazoVencimentoGuiaDias,
        prazoRecursoGlosa: input.prazoRecursoGlosa,
        tipoTabelaMatMed: input.tipoTabelaMatMed,
        categoriaHospitalPadrao: input.categoriaHospitalPadrao ?? null,
        observacoes: input.observacoes ?? null,
        atualizadoPorId: ctx.user.id,
      };

      if (existente) {
        await db
          .update(convenioEstabelecimentoConfig)
          .set(payload)
          .where(eq(convenioEstabelecimentoConfig.id, existente.id));
      } else {
        await db.insert(convenioEstabelecimentoConfig).values({
          estabelecimentoId: input.estabelecimentoId,
          convenioId: input.convenioId,
          ...payload,
        });
      }

      return obterConfiguracaoEfetivaConvenioDb(db, input.estabelecimentoId, input.convenioId);
    }),

  // ========================
  // 2. PLANOS / CATEGORIAS
  // ========================
  listarPlanos: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return listarPlanosConvenioDb(db, input.estabelecimentoId, input.convenioId);
    }),

  salvarPlano: protectedProcedure
    .input(salvarConvenioPlanoSchema)
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      if (input.id) {
        await db
          .update(convenioPlanos)
          .set({
            codigo: input.codigo ?? null,
            subplano: input.subplano ?? null,
            categoria: input.categoria ?? null,
            nome: input.nome,
            acomodacaoPadrao: input.acomodacaoPadrao,
            fatorHonorarios: input.fatorHonorarios.toFixed(4),
            ativo: input.ativo,
            atualizadoPorId: ctx.user.id,
          })
          .where(
            and(
              eq(convenioPlanos.id, input.id),
              eq(convenioPlanos.estabelecimentoId, input.estabelecimentoId),
              eq(convenioPlanos.convenioId, input.convenioId)
            )
          );
        return { id: input.id };
      }

      const [res] = await db.insert(convenioPlanos).values({
        estabelecimentoId: input.estabelecimentoId,
        convenioId: input.convenioId,
        codigo: input.codigo ?? null,
        subplano: input.subplano ?? null,
        categoria: input.categoria ?? null,
        nome: input.nome,
        acomodacaoPadrao: input.acomodacaoPadrao,
        fatorHonorarios: input.fatorHonorarios.toFixed(4),
        ativo: input.ativo,
        atualizadoPorId: ctx.user.id,
      });
      return { id: Number((res as { insertId?: number }).insertId ?? 0) };
    }),

  // ========================
  // 3. MÓDULO TABELAS DE PREÇO (EDIÇÕES REUTILIZÁVEIS)
  // ========================
  listarEdicoesTabela: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive().optional(),
        tipo: z.enum(["procedimentos", "diarias", "taxas", "mat_med"]).optional(),
        apenasAtivas: z.boolean().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      if (input.estabelecimentoId) {
        await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      }
      const db = dbObrigatorio(await getDb());

      const conds = [];
      if (input.estabelecimentoId) {
        conds.push(
          or(
            isNull(edicoesTabelaPreco.estabelecimentoId),
            eq(edicoesTabelaPreco.estabelecimentoId, input.estabelecimentoId)
          )
        );
      }
      if (input.tipo) conds.push(eq(edicoesTabelaPreco.tipo, input.tipo));
      if (input.apenasAtivas) conds.push(eq(edicoesTabelaPreco.ativo, "sim"));

      const edicoes = await db
        .select()
        .from(edicoesTabelaPreco)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(edicoesTabelaPreco.vigenciaInicio), desc(edicoesTabelaPreco.id));

      // Contagem de itens e vínculos por edição (MySQL 8.0 ONLY_FULL_GROUP_BY explícito)
      const [contItens, contVinculos] = await Promise.all([
        db
          .select({
            edicaoTabelaId: edicoesTabelaPrecoItens.edicaoTabelaId,
            total: sql<number>`COUNT(*)`,
          })
          .from(edicoesTabelaPrecoItens)
          .where(eq(edicoesTabelaPrecoItens.ativo, "sim"))
          .groupBy(edicoesTabelaPrecoItens.edicaoTabelaId),
        db
          .select({
            edicaoTabelaId: convenioTabelasVinculo.edicaoTabelaId,
            total: sql<number>`COUNT(*)`,
          })
          .from(convenioTabelasVinculo)
          .where(eq(convenioTabelasVinculo.ativo, "sim"))
          .groupBy(convenioTabelasVinculo.edicaoTabelaId),
      ]);

      const mapaItens = new Map(contItens.map(r => [r.edicaoTabelaId, Number(r.total)]));
      const mapaVinculos = new Map(contVinculos.map(r => [r.edicaoTabelaId, Number(r.total)]));

      return edicoes.map(ed => ({
        ...ed,
        totalItens: mapaItens.get(ed.id) ?? 0,
        totalVinculosConvenios: mapaVinculos.get(ed.id) ?? 0,
      }));
    }),

  salvarEdicaoTabela: protectedProcedure
    .input(salvarEdicaoTabelaPrecoSchema)
    .mutation(async ({ ctx, input }) => {
      if (input.estabelecimentoId) {
        await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      } else if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem gerenciar edições globais.",
        });
      }
      const db = dbObrigatorio(await getDb());

      const payload = {
        estabelecimentoId: input.estabelecimentoId ?? null,
        nome: input.nome,
        tipo: input.tipo,
        fonte: input.fonte,
        versao: input.versao ?? null,
        vigenciaInicio: input.vigenciaInicio,
        descricao: input.descricao ?? null,
        ativo: input.ativo,
        atualizadoPorId: ctx.user.id,
      };

      if (input.id) {
        await db
          .update(edicoesTabelaPreco)
          .set(payload)
          .where(eq(edicoesTabelaPreco.id, input.id));
        return { id: input.id };
      }

      const [res] = await db.insert(edicoesTabelaPreco).values(payload);
      return { id: Number((res as { insertId?: number }).insertId ?? 0) };
    }),

  listarItensEdicao: protectedProcedure
    .input(
      z.object({
        edicaoTabelaId: z.number().int().positive(),
        busca: z.string().trim().max(100).optional(),
        limite: z.number().int().min(1).max(500).default(100),
      })
    )
    .query(async ({ ctx, input }) => {
      const db = dbObrigatorio(await getDb());
      const [edicao] = await db
        .select()
        .from(edicoesTabelaPreco)
        .where(eq(edicoesTabelaPreco.id, input.edicaoTabelaId))
        .limit(1);
      if (!edicao) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Edição não encontrada." });
      }
      if (edicao.estabelecimentoId) {
        await exigirPermissao(ctx.user, edicao.estabelecimentoId, "visualizar");
      }

      const itens = await db
        .select()
        .from(edicoesTabelaPrecoItens)
        .where(
          and(
            eq(edicoesTabelaPrecoItens.edicaoTabelaId, input.edicaoTabelaId),
            eq(edicoesTabelaPrecoItens.ativo, "sim")
          )
        )
        .orderBy(edicoesTabelaPrecoItens.codigo)
        .limit(input.limite);

      if (!input.busca) return itens;
      const termo = input.busca.toLowerCase();
      return itens.filter(
        i =>
          i.codigo.toLowerCase().includes(termo) ||
          (i.codigoAlternativo ?? "").toLowerCase().includes(termo) ||
          i.nome.toLowerCase().includes(termo) ||
          (i.grupoEspecialidade ?? "").toLowerCase().includes(termo)
      );
    }),

  adicionarItensEdicao: protectedProcedure
    .input(
      z.object({
        edicaoTabelaId: z.number().int().positive(),
        itens: z.array(itemEdicaoTabelaInputSchema).min(1).max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = dbObrigatorio(await getDb());
      const [edicao] = await db
        .select()
        .from(edicoesTabelaPreco)
        .where(eq(edicoesTabelaPreco.id, input.edicaoTabelaId))
        .limit(1);
      if (!edicao) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Edição não encontrada." });
      }
      if (edicao.estabelecimentoId) {
        await exigirPermissao(ctx.user, edicao.estabelecimentoId, "gerenciar");
      } else if (ctx.user.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores podem editar edições globais.",
        });
      }

      await db.insert(edicoesTabelaPrecoItens).values(
        input.itens.map(item => ({
          edicaoTabelaId: input.edicaoTabelaId,
          codigo: item.codigo,
          codigoAlternativo: item.codigoAlternativo ?? null,
          nome: item.nome,
          grupoEspecialidade: item.grupoEspecialidade ?? null,
          porte: item.porte ?? null,
          numeroAuxiliares: item.numeroAuxiliares ?? null,
          uco: item.uco != null ? item.uco.toFixed(4) : null,
          filmeM2: item.filmeM2 != null ? item.filmeM2.toFixed(4) : null,
          valorPorteAnestesico:
            item.valorPorteAnestesico != null ? item.valorPorteAnestesico.toFixed(2) : null,
          valorBase: item.valorBase.toFixed(2),
          unidade: item.unidade ?? null,
          ativo: "sim" as const,
        }))
      );

      return { inseridos: input.itens.length };
    }),

  desativarItemEdicao: protectedProcedure
    .input(z.object({ itemId: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      const db = dbObrigatorio(await getDb());
      const [item] = await db
        .select()
        .from(edicoesTabelaPrecoItens)
        .where(eq(edicoesTabelaPrecoItens.id, input.itemId))
        .limit(1);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item não encontrado." });

      const [edicao] = await db
        .select()
        .from(edicoesTabelaPreco)
        .where(eq(edicoesTabelaPreco.id, item.edicaoTabelaId))
        .limit(1);
      if (edicao?.estabelecimentoId) {
        await exigirPermissao(ctx.user, edicao.estabelecimentoId, "gerenciar");
      } else if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Sem permissão." });
      }

      await db
        .update(edicoesTabelaPrecoItens)
        .set({ ativo: "nao" })
        .where(eq(edicoesTabelaPrecoItens.id, input.itemId));
      return { ok: true };
    }),

  // ========================
  // 4. VÍNCULOS DE TABELA E EXCEÇÕES NO CONVÊNIO
  // ========================
  resumoTabelaLegada: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());

      const rows = await db
        .select({
          tipo: tabelasPreco.tipo,
          total: sql<number>`COUNT(*)`,
        })
        .from(tabelasPreco)
        .where(
          and(
            eq(tabelasPreco.convenioId, input.convenioId),
            eq(tabelasPreco.ativo, "sim"),
            or(
              eq(tabelasPreco.estabelecimentoId, input.estabelecimentoId),
              isNull(tabelasPreco.estabelecimentoId)
            )
          )
        )
        .groupBy(tabelasPreco.tipo);

      const resumo = { procedimentos: 0, diarias: 0, taxas: 0, mat_med: 0, total: 0 };
      for (const r of rows) {
        const qtd = Number(r.total) || 0;
        if (r.tipo in resumo) {
          (resumo as Record<string, number>)[r.tipo] = qtd;
        }
        resumo.total += qtd;
      }
      return resumo;
    }),

  listarVinculosTabela: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());

      const vinculos = await db
        .select()
        .from(convenioTabelasVinculo)
        .where(
          and(
            eq(convenioTabelasVinculo.estabelecimentoId, input.estabelecimentoId),
            eq(convenioTabelasVinculo.convenioId, input.convenioId)
          )
        )
        .orderBy(convenioTabelasVinculo.prioridade, desc(convenioTabelasVinculo.vigenciaInicio));

      const edicoes = await db.select().from(edicoesTabelaPreco);
      const mapaEd = new Map(edicoes.map(e => [e.id, e]));

      return vinculos.map(v => ({
        ...v,
        edicaoNome: mapaEd.get(v.edicaoTabelaId)?.nome ?? `Edição #${v.edicaoTabelaId}`,
        edicaoFonte: mapaEd.get(v.edicaoTabelaId)?.fonte ?? "tabela_propria",
      }));
    }),

  salvarVinculoTabela: protectedProcedure
    .input(salvarVinculoTabelaSchema)
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      const payload = {
        estabelecimentoId: input.estabelecimentoId,
        convenioId: input.convenioId,
        planoId: input.planoId ?? null,
        contratoId: input.contratoId ?? null,
        edicaoTabelaId: input.edicaoTabelaId,
        tipoItem: input.tipoItem,
        fatorCh: input.fatorCh != null ? input.fatorCh.toFixed(4) : null,
        fatorUco: input.fatorUco != null ? input.fatorUco.toFixed(4) : null,
        valorFilme: input.valorFilme != null ? input.valorFilme.toFixed(4) : null,
        percentualAjuste: input.percentualAjuste.toFixed(2),
        vigenciaInicio: input.vigenciaInicio,
        prioridade: input.prioridade,
        ativo: input.ativo,
        observacoes: input.observacoes ?? null,
        atualizadoPorId: ctx.user.id,
      };

      if (input.id) {
        await db
          .update(convenioTabelasVinculo)
          .set(payload)
          .where(
            and(
              eq(convenioTabelasVinculo.id, input.id),
              eq(convenioTabelasVinculo.estabelecimentoId, input.estabelecimentoId)
            )
          );
        return { id: input.id };
      }

      const [res] = await db.insert(convenioTabelasVinculo).values(payload);
      return { id: Number((res as { insertId?: number }).insertId ?? 0) };
    }),

  listarExcecoesPreco: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return db
        .select()
        .from(convenioExcecoesPreco)
        .where(
          and(
            eq(convenioExcecoesPreco.estabelecimentoId, input.estabelecimentoId),
            eq(convenioExcecoesPreco.convenioId, input.convenioId)
          )
        )
        .orderBy(desc(convenioExcecoesPreco.vigenciaInicio), desc(convenioExcecoesPreco.id));
    }),

  salvarExcecaoPreco: protectedProcedure
    .input(salvarExcecaoPrecoSchema)
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      const payload = {
        estabelecimentoId: input.estabelecimentoId,
        convenioId: input.convenioId,
        planoId: input.planoId ?? null,
        escopo: input.escopo,
        tipoItem: input.tipoItem,
        codigoItem: input.codigoItem ?? null,
        grupoEspecialidade: input.grupoEspecialidade ?? null,
        tipoAtendimento: input.tipoAtendimento ?? null,
        modoCalculo: input.modoCalculo,
        valorFixo: input.valorFixo != null ? input.valorFixo.toFixed(2) : null,
        percentualAjuste:
          input.percentualAjuste != null ? input.percentualAjuste.toFixed(2) : null,
        vigenciaInicio: input.vigenciaInicio,
        motivo: input.motivo ?? null,
        ativo: input.ativo,
        atualizadoPorId: ctx.user.id,
      };

      if (input.id) {
        await db
          .update(convenioExcecoesPreco)
          .set(payload)
          .where(
            and(
              eq(convenioExcecoesPreco.id, input.id),
              eq(convenioExcecoesPreco.estabelecimentoId, input.estabelecimentoId)
            )
          );
        return { id: input.id };
      }

      const [res] = await db.insert(convenioExcecoesPreco).values(payload);
      return { id: Number((res as { insertId?: number }).insertId ?? 0) };
    }),

  // ========================
  // 5. BIBLIOTECA DE REGRAS × CONVÊNIO
  // ========================
  listarRegrasEfetivas: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return listarRegrasEfetivasConvenioDb(db, input.estabelecimentoId, input.convenioId);
    }),

  salvarVinculoRegra: protectedProcedure
    .input(salvarVinculoRegraSchema)
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      const [existente] = await db
        .select({ id: convenioRegrasVinculo.id })
        .from(convenioRegrasVinculo)
        .where(
          and(
            eq(convenioRegrasVinculo.estabelecimentoId, input.estabelecimentoId),
            eq(convenioRegrasVinculo.convenioId, input.convenioId),
            eq(convenioRegrasVinculo.regraNegocioId, input.regraNegocioId)
          )
        )
        .limit(1);

      const payload = {
        planoId: input.planoId ?? null,
        ativoNoConvenio: input.ativoNoConvenio,
        overrideAcao: input.overrideAcao ?? null,
        overridePrioridade: input.overridePrioridade ?? null,
        overrideObservacao: input.overrideObservacao ?? null,
        vigenciaInicio: input.vigenciaInicio ?? null,
        atualizadoPorId: ctx.user.id,
      };

      if (existente) {
        await db
          .update(convenioRegrasVinculo)
          .set(payload)
          .where(eq(convenioRegrasVinculo.id, existente.id));
        return { id: existente.id };
      }

      const [res] = await db.insert(convenioRegrasVinculo).values({
        estabelecimentoId: input.estabelecimentoId,
        convenioId: input.convenioId,
        regraNegocioId: input.regraNegocioId,
        ...payload,
      });
      return { id: Number((res as { insertId?: number }).insertId ?? 0) };
    }),

  vincularRegraMultiplosConvenios: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        regraNegocioId: z.number().int().positive(),
        convenioIds: z.array(z.number().int().positive()).min(1).max(100),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "gerenciar");
      const db = dbObrigatorio(await getDb());

      let vinculados = 0;
      for (const convenioId of input.convenioIds) {
        const [existente] = await db
          .select({ id: convenioRegrasVinculo.id })
          .from(convenioRegrasVinculo)
          .where(
            and(
              eq(convenioRegrasVinculo.estabelecimentoId, input.estabelecimentoId),
              eq(convenioRegrasVinculo.convenioId, convenioId),
              eq(convenioRegrasVinculo.regraNegocioId, input.regraNegocioId)
            )
          )
          .limit(1);

        if (existente) {
          await db
            .update(convenioRegrasVinculo)
            .set({ ativoNoConvenio: "sim", atualizadoPorId: ctx.user.id })
            .where(eq(convenioRegrasVinculo.id, existente.id));
        } else {
          await db.insert(convenioRegrasVinculo).values({
            estabelecimentoId: input.estabelecimentoId,
            convenioId,
            regraNegocioId: input.regraNegocioId,
            ativoNoConvenio: "sim",
            atualizadoPorId: ctx.user.id,
          });
        }
        vinculados++;
      }

      return { vinculados };
    }),

  // ========================
  // 6. SIMULADOR DE PREÇO EM CASCATA (DIAGNÓSTICO)
  // ========================
  simularPreco: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
        planoId: z.number().int().positive().nullable().optional(),
        tipoAtendimento: z.enum(["internacao", "ps", "ambulatorial", "sadt"]).nullable().optional(),
        codigo: z.string().trim().min(1).max(50),
        dataReferencia: z.string().regex(/^[1-9]\d{3}-\d{2}-\d{2}$/),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return simularPrecoCascataDb(db, input);
    }),

  simularContaExistente: protectedProcedure
    .input(
      z.object({
        estabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
        numeroConta: z.string().trim().min(1).max(100),
        planoId: z.number().int().positive().nullable().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      await exigirPermissao(ctx.user, input.estabelecimentoId, "visualizar");
      const db = dbObrigatorio(await getDb());
      return simularContaExistenteDb(db, input);
    }),
});

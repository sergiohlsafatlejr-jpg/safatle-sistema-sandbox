import { router, protectedProcedure } from "../_core/trpc";
import { z } from "zod";
import { getDb } from "../db";
import { glosasAceiteAutomatico } from "../../drizzle/schema";
import { eq, and, or, isNull, sql } from "drizzle-orm";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "../recursoGlosaPermissions";

export const aceiteAutomaticoRouter = router({
  // Listar todos os padrões de aceite automático
  listar: protectedProcedure
    .input(z.object({
      convenioId: z.number().optional(),
      estabelecimentoId: z.number().optional(),
    }).optional())
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];
      
      const conditions: any[] = [eq(glosasAceiteAutomatico.ativo, "sim")];
      
      if (input?.convenioId) {
        conditions.push(eq(glosasAceiteAutomatico.convenioId, input.convenioId));
      }
      if (input?.estabelecimentoId) {
        conditions.push(eq(glosasAceiteAutomatico.estabelecimentoId, input.estabelecimentoId));
      }
      
      const result = await db
        .select()
        .from(glosasAceiteAutomatico)
        .where(and(...conditions))
        .orderBy(glosasAceiteAutomatico.codigoGlosa);
      
      return result;
    }),

  // Criar novo padrão de aceite automático
  criar: protectedProcedure
    .input(z.object({
      codigoGlosa: z.string().min(1),
      descricaoGlosa: z.string().optional(),
      convenioId: z.number().nullable().optional(),
      estabelecimentoId: z.number().nullable().optional(),
      motivoAceite: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      
      const [result] = await db
        .insert(glosasAceiteAutomatico)
        .values({
          codigoGlosa: input.codigoGlosa,
          descricaoGlosa: input.descricaoGlosa || null,
          convenioId: input.convenioId || null,
          estabelecimentoId: input.estabelecimentoId || null,
          motivoAceite: input.motivoAceite || null,
          criadoPor: ctx.user.id,
          criadoPorNome: ctx.user.name || 'Usuário',
        });
      
      return { id: result.insertId, success: true };
    }),

  // Criar múltiplos padrões de uma vez
  criarEmLote: protectedProcedure
    .input(z.object({
      itens: z.array(z.object({
        codigoGlosa: z.string().min(1),
        descricaoGlosa: z.string().optional(),
        convenioId: z.number().nullable().optional(),
        estabelecimentoId: z.number().nullable().optional(),
        motivoAceite: z.string().optional(),
      })),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      
      const values = input.itens.map(item => ({
        codigoGlosa: item.codigoGlosa,
        descricaoGlosa: item.descricaoGlosa || null,
        convenioId: item.convenioId || null,
        estabelecimentoId: item.estabelecimentoId || null,
        motivoAceite: item.motivoAceite || null,
        criadoPor: ctx.user.id,
        criadoPorNome: ctx.user.name || 'Usuário',
      }));
      
      if (values.length > 0) {
        await db.insert(glosasAceiteAutomatico).values(values);
      }
      
      return { success: true, count: values.length };
    }),

  // Editar padrão existente
  editar: protectedProcedure
    .input(z.object({
      id: z.number(),
      codigoGlosa: z.string().min(1).optional(),
      descricaoGlosa: z.string().optional(),
      convenioId: z.number().nullable().optional(),
      estabelecimentoId: z.number().nullable().optional(),
      motivoAceite: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      
      const { id, ...updates } = input;
      const updateData: any = {};
      
      if (updates.codigoGlosa !== undefined) updateData.codigoGlosa = updates.codigoGlosa;
      if (updates.descricaoGlosa !== undefined) updateData.descricaoGlosa = updates.descricaoGlosa;
      if (updates.convenioId !== undefined) updateData.convenioId = updates.convenioId;
      if (updates.estabelecimentoId !== undefined) updateData.estabelecimentoId = updates.estabelecimentoId;
      if (updates.motivoAceite !== undefined) updateData.motivoAceite = updates.motivoAceite;
      
      await db
        .update(glosasAceiteAutomatico)
        .set(updateData)
        .where(eq(glosasAceiteAutomatico.id, id));
      
      return { success: true };
    }),

  // Excluir (desativar) padrão
  excluir: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      
      await db
        .update(glosasAceiteAutomatico)
        .set({ ativo: "nao" })
        .where(eq(glosasAceiteAutomatico.id, input.id));
      
      return { success: true };
    }),

  // Aplicar padrões nos dados existentes (demonstrativo + recebimentos_excel)
  aplicarNosExistentes: protectedProcedure
    .input(z.object({
      convenioId: z.number().int().positive().optional(),
      // Preserva o tipo do consumidor que pode estar sem hospital selecionado,
      // mas nunca permite executar essa entrada: a validação é obrigatória.
      estabelecimentoId: z.number().int().positive().optional(),
    }).refine(input => input.estabelecimentoId !== undefined, {
      message: "Selecione um estabelecimento para aplicar aceite automático",
      path: ["estabelecimentoId"],
    }))
    .mutation(async ({ input, ctx }) => {
      // O único proprietário efetivo é o hospital confirmado. Regras globais
      // não autorizam aplicar a outros hospitais; visualizar nunca basta.
      const estabelecimentoId = z.number().int().positive().parse(input.estabelecimentoId);
      await exigirAcessoEstabelecimento(ctx.user.id, estabelecimentoId, "editar");
      if (input.convenioId !== undefined) {
        await exigirConvenioDoEstabelecimento(ctx.user.id, input.convenioId, estabelecimentoId, "editar");
      }
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      
      const regras = await db
        .select()
        .from(glosasAceiteAutomatico)
        .where(and(
          eq(glosasAceiteAutomatico.ativo, "sim"),
          or(eq(glosasAceiteAutomatico.estabelecimentoId, estabelecimentoId), isNull(glosasAceiteAutomatico.estabelecimentoId)),
        ));

      const padroes = regras.filter(padrao => padrao.estabelecimentoId === null || padrao.estabelecimentoId === estabelecimentoId);
      // Preflight completo: um vínculo inválido/negado não pode ser descoberto
      // somente depois de aplicar uma regra anterior.
      for (const padrao of padroes) {
        if (padrao.convenioId !== null) {
          if (!Number.isSafeInteger(padrao.convenioId) || padrao.convenioId <= 0) {
            throw new Error("Convênio do padrão de aceite inválido");
          }
          await exigirConvenioDoEstabelecimento(ctx.user.id, padrao.convenioId, estabelecimentoId, "editar");
        }
      }
      
      if (padroes.length === 0) {
        return { success: true, totalAfetados: 0, message: "Nenhum padrão de aceite automático cadastrado." };
      }
      
      const usuario = ctx.user.name || 'Sistema (Aceite Automático)';
      // O adapter MySQL2 devolve [ResultSetHeader, fields]. Nunca aceitar
      // coerção de string, ausência de header ou uma contagem insegura como zero.
      const affectedRows = (header: unknown): number => {
        const count = (header as { affectedRows?: unknown } | null)?.affectedRows;
        if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
          throw new Error("Contagem de aceite não confirmada; aplicação revertida");
        }
        return count;
      };
      const totalAfetados = await db.transaction(async tx => {
        let total = 0;
        const somar = (header: unknown) => {
          const proximo = total + affectedRows(header);
          if (!Number.isSafeInteger(proximo)) throw new Error("Contagem de aceite insegura; aplicação revertida");
          total = proximo;
        };
        for (const padrao of padroes) {
          // Valores sempre são binds do Drizzle, inclusive código, nome e motivo.
          // Uma regra global nunca remove hospital nem catálogo canônico.
          const condicoesDemonstrativo = [sql`codigo_glosa = ${padrao.codigoGlosa} AND estabelecimentoId = ${estabelecimentoId}
            AND EXISTS (SELECT 1 FROM convenios c WHERE c.id = demonstrativo.convenio_id AND (c.estabelecimentoId IS NULL OR c.estabelecimentoId = ${estabelecimentoId}))`];
          const condicoesExcel = [sql`codigo_glosa = ${padrao.codigoGlosa} AND estabelecimentoId = ${estabelecimentoId}
            AND EXISTS (SELECT 1 FROM convenios c WHERE c.id = recebimentos_excel.convenioId AND (c.estabelecimentoId IS NULL OR c.estabelecimentoId = ${estabelecimentoId}))`];
          if (padrao.convenioId !== null) {
            condicoesDemonstrativo.push(sql`convenio_id = ${padrao.convenioId}`);
            condicoesExcel.push(sql`convenioId = ${padrao.convenioId}`);
          }
          if (input.convenioId !== undefined) {
            condicoesDemonstrativo.push(sql`convenio_id = ${input.convenioId}`);
            condicoesExcel.push(sql`convenioId = ${input.convenioId}`);
          }
          const [demoResult] = await tx.execute(sql`
            UPDATE demonstrativo
            SET glosa_aceita = 1,
                glosa_aceita_por = ${`${usuario} (Aceite Auto: ${padrao.codigoGlosa})`},
                glosa_aceita_em = NOW(),
                classificacao_glosa = 'aceitar',
                motivo_aceite = COALESCE(NULLIF(TRIM(motivo_aceite), ''), ${padrao.motivoAceite || `${usuario} (Aceite Auto: ${padrao.codigoGlosa})`}),
                data_aceite = COALESCE(data_aceite, NOW()),
                valor_recurso = 0,
                recurso_status = CASE WHEN recurso_id IS NOT NULL THEN recurso_status ELSE 'sem_recurso' END
            WHERE ${sql.join(condicoesDemonstrativo, sql` AND `)}
              AND (glosa_aceita IS NULL OR glosa_aceita = 0)
              AND valor_glosa > 0
          `);
          somar(demoResult);
          const [excelResult] = await tx.execute(sql`
            UPDATE recebimentos_excel
            SET glosa_aceita = 1,
                glosa_aceita_por = ${`${usuario} (Auto: ${padrao.codigoGlosa})`},
                glosa_aceita_em = NOW(),
                valor_recurso = 0,
                status_recurso_item = 'aceita'
            WHERE ${sql.join(condicoesExcel, sql` AND `)}
              AND (glosa_aceita IS NULL OR glosa_aceita = 0)
              AND (valor_glosa > 0 OR erro_tiss IS NOT NULL)
          `);
          somar(excelResult);
        }
        // Auditoria agregada, sem dados clínicos. Não usar o logger best-effort:
        // falha/ACK inválido deve abortar a mesma transação antes da resposta.
        const [auditResult] = await tx.execute(sql`
          INSERT INTO auditLog (tabela, tipo_acao, usuario_id, usuario_nome, valores_novos, estabelecimento_id)
          VALUES ('aceiteAutomatico.aplicarNosExistentes', 'UPDATE', ${ctx.user.id}, ${usuario},
            ${JSON.stringify({ totalAfetados: total, quantidadePadroes: padroes.length, convenioId: input.convenioId ?? null })}, ${estabelecimentoId})
        `);
        if (affectedRows(auditResult) !== 1) throw new Error("Auditoria de aceite não confirmada; aplicação revertida");
        return total;
      });

      return { 
        success: true, 
        totalAfetados, 
        message: `${totalAfetados} itens marcados como aceite automático.` 
      };
    }),

  // Buscar códigos de glosa disponíveis (para autocomplete)
  codigosDisponiveis: protectedProcedure
    .input(z.object({
      busca: z.string().optional(),
    }).optional())
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];
      
      let query = `
        SELECT codigo, descricaoSimplificada as descricao, grupo
        FROM motivosGlosa 
        WHERE ativo = 'sim'
      `;
      
      if (input?.busca) {
        const busca = input.busca.replace(/'/g, "''");
        query += ` AND (codigo LIKE '%${busca}%' OR descricaoSimplificada LIKE '%${busca}%')`;
      }
      
      query += ` ORDER BY codigo LIMIT 50`;
      
      const [[rows]] = await db.execute(sql.raw(query));
      return rows as Array<{ codigo: string; descricao: string; grupo: string }>;
    }),

  // Estatísticas: quantos itens seriam afetados se aplicar agora
  simularAplicacao: protectedProcedure
    .input(z.object({
      codigoGlosa: z.string(),
      convenioId: z.number().nullable().optional(),
      estabelecimentoId: z.number().nullable().optional(),
    }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return { totalItens: 0, valorTotal: 0, demonstrativo: 0, recebimentosExcel: 0 };
      
      let condicoesDemonstrativo = `codigo_glosa = '${input.codigoGlosa.replace(/'/g, "''")}'`;
      let condicoesExcel = `codigo_glosa = '${input.codigoGlosa.replace(/'/g, "''")}'`;
      
      if (input.convenioId) {
        condicoesDemonstrativo += ` AND convenio_id = ${input.convenioId}`;
        condicoesExcel += ` AND convenioId = ${input.convenioId}`;
      }
      if (input.estabelecimentoId) {
        condicoesDemonstrativo += ` AND estabelecimentoId = ${input.estabelecimentoId}`;
        condicoesExcel += ` AND estabelecimentoId = ${input.estabelecimentoId}`;
      }
      
      const sqlDemo = `
        SELECT COUNT(*) as total, COALESCE(SUM(valor_glosa), 0) as valorTotal
        FROM demonstrativo 
        WHERE ${condicoesDemonstrativo}
          AND (glosa_aceita IS NULL OR glosa_aceita = 0)
          AND valor_glosa > 0
      `;
      
      const sqlExcel = `
        SELECT COUNT(*) as total, COALESCE(SUM(valor_glosa), 0) as valorTotal
        FROM recebimentos_excel 
        WHERE ${condicoesExcel}
          AND (glosa_aceita IS NULL OR glosa_aceita = 0)
          AND (valor_glosa > 0 OR erro_tiss IS NOT NULL)
      `;
      
      const [[demoRows]] = await db.execute(sql.raw(sqlDemo));
      const [[excelRows]] = await db.execute(sql.raw(sqlExcel));
      
      const demoData = (demoRows as any[])[0] || { total: 0, valorTotal: 0 };
      const excelData = (excelRows as any[])[0] || { total: 0, valorTotal: 0 };
      
      return {
        totalItens: Number(demoData.total) + Number(excelData.total),
        valorTotal: Number(demoData.valorTotal) + Number(excelData.valorTotal),
        demonstrativo: Number(demoData.total),
        recebimentosExcel: Number(excelData.total),
      };
    }),
});

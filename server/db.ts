import { TRPCError } from "@trpc/server";
import { validarItensCalendarioFechamento, resolverJanelasDaCompetencia } from "../shared/fabricaCicloFechamento";
import { persistirXmlItensAuditoriaTissEmTransacao } from "./catalogoBrasindiceSimproService";
import { assertConsumidorXmlAtivo, type ControleConsumidorXml } from "./xmlImportacaoLoteControle";
import { eq, ne, and, desc, like, sql, gte, lte, lt, gt, or, inArray, count, isNull, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createPool, Pool } from "mysql2/promise";
import Decimal from "decimal.js";
import { projetarJustificativaConciliacaoIssue182, exigirJustificativasConciliacaoIssue182 } from "./contratosDossieIssue182Consumo";
import { describeAuthFailure } from "./authDiagnostics";
import type { ProcedimentoFonte } from "./procedimentosTabela";
import { isRhPermissionAuditOnly, markRhPermissionAuditOnly } from "./rhPermissionAuditOrigin";
export { getItemsPorCategoria, getGlosasPorMotivo, getPerformanceMedico } from './db-queries-reais';
import {
  InsertUser,
  users,
  convenios,
  convenioCalendarioFechamento,
  arquivos,
  comparacoes,
  divergencias,
  codigosProcedimentos,
  camposComparacao,
  itensManuals,
  InsertConvenio,
  InsertArquivo,
  InsertComparacao,
  InsertDivergencia,
  InsertCodigoProcedimento,
  InsertCampoComparacao,
  InsertItemManual,
  historicoContestacoes,
  argumentosConvenio,
  estabelecimentos,
  convenioEstabelecimentoPrestador,
  InsertConvenioEstabelecimentoPrestador,
  regrasConciliacao,
  InsertRegraConciliacao,
  decisoesGlosa,
  InsertDecisaoGlosa,
  tabelasPreco,
  InsertTabelaPreco,
  importacoesTabela,
  InsertImportacaoTabela,
  regrasNegocio,
  InsertRegraNegocio,
  itensRegraNegocio,
  InsertItemRegraNegocio,
  alertasDivergencia,
  InsertAlertaDivergencia,
  padroesContas,
  InsertPadraoConta,
  historicoValidacoes,
  InsertHistoricoValidacao,
  permissoesEstabelecimento,
  InsertPermissaoEstabelecimento,
  motivosGlosa,
  InsertMotivoGlosa,
  historicoPrecos,
  InsertHistoricoPreco,
  padroesCobranca,
  InsertPadraoCobranca,
  insightsIA,
  InsertInsightIA,
  regrasIA,
  InsertRegraIA,
  faturadoTasy,
  InsertFaturadoTasy,
  // Tabelas antigas do Tasy (mantidas para compatibilidade)
  dadosTasy,
  InsertDadoTasy,
  importacoesTasy,
  InsertImportacaoTasy,
  apiKeys,
  InsertApiKey,
  dashboardsSalvos,
  InsertDashboardSalvo,
  alertasVariacao,
  InsertAlertaVariacao,
  historicoAlertasVariacao,
  InsertHistoricoAlertaVariacao,
  compartilhamentosDashboard,
  InsertCompartilhamentoDashboard,
  contasPagasTasy,
  InsertContaPagaTasy,
  itensPagosTasy,
  InsertItemPagoTasy,
  procedimentosTasy,
  InsertProcedimentoTasy,
  matMedTasy,
  InsertMatMedTasy,
  contasTasy,
  InsertContaTasy,
  itensContaTasy,
  InsertItemContaTasy,
  resultadosConciliacaoTasy,
  InsertResultadoConciliacaoTasy,
  itensConciliacaoTasy,
  InsertItemConciliacaoTasy,
  detalhesItensConciliacaoTasy,
  InsertDetalheItemConciliacaoTasy,
  recebimentoTiss,
  InsertRecebimentoTiss,
  faturamentoTiss,
  InsertFaturamentoTiss,
  recebimentosExcel,
  InsertRecebimentoExcel,
  avisosInternos,
  InsertAvisoInterno,
  notificacoesAtendimento,
  InsertNotificacaoAtendimento,
  notificacoesAtendimentoItem,
  InsertNotificacaoAtendimentoItem,
  historicoNotificacoesAtendimento,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { storageGet } from "./storage";
import { extrairChaveXmlDaUrl, extrairRecursosDoXml } from "./recursoExcelFallback";

import { GLOSAS_TISS, resolverGlosaDicionario } from '../shared/glossaryGlosas';
import { getModulePermissionsForGroup, sanitizeCustomModulePermissions, type StandardServiceGroup } from "../shared/permissions";

let _db: ReturnType<typeof drizzle> | null = null;
let _rawPool: Pool | null = null;


// Enriquece codigo de glosa com descricao do dicionario
export function enriquecerCodigoGlosa(codigoGlosaStr: string): string {
  if (!codigoGlosaStr) return 'Nao informado';

  const codigoMatch = codigoGlosaStr.match(/^(\d+)/);
  const codigoNum = codigoMatch ? codigoMatch[1] : codigoGlosaStr;

  const glosaInfo = GLOSAS_TISS[codigoNum];
  if (glosaInfo) {
    return glosaInfo.descricaoSimplificada || glosaInfo.descricao;
  }

  return codigoGlosaStr;
}

export function getApplicationDatabaseUrl() {
  return process.env.APP_DATABASE_URL || process.env.DATABASE_URL;
}

export async function getDb() {
  const databaseUrl = getApplicationDatabaseUrl();
  if (!_db && databaseUrl) {
    try {
      _db = drizzle(databaseUrl);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

/**
 * Retorna uma pool mysql2 direta para operações de INSERT em massa.
 * O Drizzle db.execute() tem limitações com queries muito grandes.
 */
export async function getRawPool(): Promise<Pool | null> {
  const databaseUrl = getApplicationDatabaseUrl();
  if (!_rawPool && databaseUrl) {
    try {
      _rawPool = await createPool(databaseUrl);
    } catch (error) {
      console.warn("[Database] Failed to create raw pool:", error);
      _rawPool = null;
    }
  }
  return _rawPool;
}

// ============ USER FUNCTIONS ============

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    let canonical: string | null = null;
    if (user.email !== undefined) {
      canonical = typeof user.email === "string" && user.email.trim()
        ? user.email.trim().toLowerCase()
        : null;
      if (canonical) {
        const matches = await db
          .select({ openId: users.openId })
          .from(users)
          .where(sql`LOWER(TRIM(${users.email})) = ${canonical}`);
        const hasConflict = matches.some((match) => match.openId !== user.openId);
        if (hasConflict) {
          await db
            .update(users)
            .set({ emailCanonical: null })
            .where(sql`LOWER(TRIM(${users.email})) = ${canonical}`);
        }
        values.emailCanonical = hasConflict ? null : canonical;
        updateSet.emailCanonical = hasConflict ? null : canonical;
      } else {
        values.emailCanonical = null;
        updateSet.emailCanonical = null;
      }
    }

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    const [existingByOpenId] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.openId, user.openId))
      .limit(1);
    if (existingByOpenId) {
      await db.update(users).set(updateSet).where(eq(users.openId, user.openId));
      return;
    }

    try {
      await db.insert(users).values(values);
    } catch (insertError) {
      const [createdConcurrently] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.openId, user.openId))
        .limit(1);
      if (createdConcurrently) {
        await db.update(users).set(updateSet).where(eq(users.openId, user.openId));
        return;
      }
      if (!canonical) throw insertError;

      // Uma identidade diferente ganhou a corrida pelo mesmo e-mail.
      // Falha fechado: nenhuma delas poderá usar senha até reconciliação administrativa.
      await db
        .update(users)
        .set({ emailCanonical: null })
        .where(sql`LOWER(TRIM(${users.email})) = ${canonical}`);
      values.emailCanonical = null;
      updateSet.emailCanonical = null;
      try {
        await db.insert(users).values(values);
      } catch (retryError) {
        const [sameIdentity] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.openId, user.openId))
          .limit(1);
        if (!sameIdentity) throw retryError;
        await db.update(users).set(updateSet).where(eq(users.openId, user.openId));
      }
    }
  } catch (error) {
    console.error("[Database] Failed to upsert user:", describeAuthFailure(error));
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

// ============ CONVENIO FUNCTIONS ============

export async function createConvenio(data: InsertConvenio) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(convenios).values(data);
  return { id: Number(result[0].insertId) };
}

export async function getConvenios(ativo?: "sim" | "nao", estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (ativo) {
    conditions.push(eq(convenios.ativo, ativo));
  }

  // Filtrar por estabelecimento: mostrar convênios do estabelecimento ou convênios globais (estabelecimentoId = null)
  if (estabelecimentoId) {
    conditions.push(
      or(
        eq(convenios.estabelecimentoId, estabelecimentoId),
        isNull(convenios.estabelecimentoId)
      )
    );
  }

  if (conditions.length > 0) {
    return db.select().from(convenios).where(and(...conditions)).orderBy(desc(convenios.createdAt));
  }
  return db.select().from(convenios).orderBy(desc(convenios.createdAt));
}

export async function getConvenioById(
  id: number,
  connection?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">,
) {
  const db = connection ?? await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(convenios)
    .where(eq(convenios.id, id))
    .limit(1);
  return result[0] || null;
}

function predicadoDonoConvenio(id: number, estabelecimentoId: number | null) {
  return and(eq(convenios.id, id), sql`${convenios.estabelecimentoId} <=> ${estabelecimentoId}`);
}

async function bloquearDonoConvenio(tx: any, id: number, estabelecimentoId: number | null) {
  const [atual] = await tx.select().from(convenios).where(predicadoDonoConvenio(id, estabelecimentoId)).limit(1).for("update");
  if (!atual || atual.estabelecimentoId !== estabelecimentoId) {
    throw new TRPCError({ code: "CONFLICT", message: "O proprietário do convênio mudou. Atualize a tela." });
  }
  return atual;
}

function predicadoCalendarioDono(convenioId: number, estabelecimentoId: number | null) {
  return and(
    eq(convenioCalendarioFechamento.convenioId, convenioId),
    sql`${convenioCalendarioFechamento.estabelecimentoId} <=> ${estabelecimentoId}`,
    sql`EXISTS (SELECT 1 FROM ${convenios} WHERE ${convenios.id} = ${convenioCalendarioFechamento.convenioId}
      AND ${convenios.estabelecimentoId} <=> ${estabelecimentoId})`
  );
}

export async function updateConvenio(id: number, data: Partial<InsertConvenio>, estabelecimentoIdEsperado: number | null) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (data.estabelecimentoId !== undefined && data.estabelecimentoId !== estabelecimentoIdEsperado) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Transferência não permitida neste endpoint." });
  }
  return db.transaction(async tx => {
    await bloquearDonoConvenio(tx, id, estabelecimentoIdEsperado);
    await tx.update(convenios).set(data).where(predicadoDonoConvenio(id, estabelecimentoIdEsperado));
  });
}

export async function listarCalendarioFechamentoConvenio(convenioId: number, ano: number | undefined, estabelecimentoIdEsperado: number | null) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const conds = [predicadoCalendarioDono(convenioId, estabelecimentoIdEsperado)];
  if (ano) conds.push(like(convenioCalendarioFechamento.competencia, `${ano}-%`));
  return db.select().from(convenioCalendarioFechamento).where(and(...conds))
    .orderBy(convenioCalendarioFechamento.competencia, convenioCalendarioFechamento.janela);
}

export async function salvarCalendarioFechamentoConvenio(params: {
  convenioId: number; estabelecimentoId: number | null; usuarioId: number;
  itens: Array<{ competencia: string; janela?: number; dataInicioPeriodo?: string | null; dataFechamento: string; observacao?: string | null }>;
}) {
  validarItensCalendarioFechamento(params.itens);
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  // Transação e lock do dono são requisitos de produto, nunca opcionais para mocks.
  return db.transaction(async tx => {
    const atual = await bloquearDonoConvenio(tx, params.convenioId, params.estabelecimentoId);
    const existentes = await tx.select().from(convenioCalendarioFechamento)
      .where(eq(convenioCalendarioFechamento.convenioId, params.convenioId)).for("update");
    if (existentes.some(r => r.estabelecimentoId !== params.estabelecimentoId)) {
      throw new TRPCError({ code: "CONFLICT", message: "Calendário e proprietário inconsistentes; requer revisão privilegiada." });
    }
    const chaves = new Set(params.itens.map(i => `${i.competencia}:${i.janela ?? 1}`));
    const calendarioEfetivo = [...existentes.filter(i => !chaves.has(`${i.competencia}:${i.janela}`)), ...params.itens];
    validarItensCalendarioFechamento(calendarioEfetivo, atual.periodicidadeFechamento || "mensal");
    for (const competencia of new Set(calendarioEfetivo.map(i => i.competencia))) {
      const [ano, mes] = competencia.split("-").map(Number);
      resolverJanelasDaCompetencia(ano, mes, atual, calendarioEfetivo);
    }
    for (const item of params.itens) {
      const janela = item.janela ?? 1;
      const existente = existentes.find(r => r.competencia === item.competencia && r.janela === janela);
      const valores = { dataInicioPeriodo: item.dataInicioPeriodo ?? null, dataFechamento: item.dataFechamento,
        observacao: item.observacao?.trim() || null, atualizadoPorId: params.usuarioId };
      if (existente) {
        await tx.update(convenioCalendarioFechamento).set(valores).where(and(
          predicadoCalendarioDono(params.convenioId, params.estabelecimentoId),
          eq(convenioCalendarioFechamento.id, existente.id),
          eq(convenioCalendarioFechamento.competencia, item.competencia),
          eq(convenioCalendarioFechamento.janela, janela)
        ));
      } else {
        await tx.insert(convenioCalendarioFechamento).values({ ...valores, convenioId: params.convenioId,
          estabelecimentoId: params.estabelecimentoId, competencia: item.competencia, janela });
      }
    }
    return { success: true };
  });
}

export async function excluirItemCalendarioFechamento(id: number, convenioId: number, estabelecimentoIdEsperado: number | null) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return db.transaction(async tx => {
    await bloquearDonoConvenio(tx, convenioId, estabelecimentoIdEsperado);
    await tx.delete(convenioCalendarioFechamento).where(and(
      eq(convenioCalendarioFechamento.id, id), predicadoCalendarioDono(convenioId, estabelecimentoIdEsperado)
    ));
    return { success: true };
  });
}

// ============ ARQUIVO FUNCTIONS ============

export async function createArquivo(data: InsertArquivo) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(arquivos).values(data);
  return { id: Number(result[0].insertId) };
}

/**
 * Busca arquivo existente por nome, convênio e estabelecimento
 * Usado para detectar reimportação de arquivos
 */
export async function findArquivoExistente(params: {
  nome: string;
  convenioId: number;
  estabelecimentoId: number;
  userId: number;
  direcao: "enviado" | "retornado";
}) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(arquivos)
    .where(
      and(
        eq(arquivos.nome, params.nome),
        eq(arquivos.convenioId, params.convenioId),
        eq(arquivos.estabelecimentoId, params.estabelecimentoId),
        eq(arquivos.userId, params.userId),
        eq(arquivos.direcao, params.direcao)
      )
    )
    .limit(1);

  return result[0] || null;
}

/**
 * Atualiza um arquivo existente (para reimportação)
 */
export async function updateArquivo(id: number, data: Partial<InsertArquivo>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(arquivos).set(data).where(eq(arquivos.id, id));
  return { success: true };
}

export async function getArquivos(filters?: {
  convenioId?: number;
  direcao?: "enviado" | "retornado";
  tipoArquivo?: "xml" | "excel" | "pdf" | "csv" | "txt";
  status?: "pendente" | "processado" | "erro";
  userId?: number;
  estabelecimentoId?: number;
  dataInicio?: Date;
  dataFim?: Date;
  busca?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.convenioId) {
    conditions.push(eq(arquivos.convenioId, filters.convenioId));
  }
  if (filters?.direcao) {
    conditions.push(eq(arquivos.direcao, filters.direcao));
  }
  if (filters?.tipoArquivo) {
    conditions.push(eq(arquivos.tipoArquivo, filters.tipoArquivo));
  }
  if (filters?.status) {
    conditions.push(eq(arquivos.status, filters.status));
  }
  if (filters?.userId) {
    conditions.push(eq(arquivos.userId, filters.userId));
  }
  if (filters?.estabelecimentoId && filters.estabelecimentoId > 0) {
    conditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters?.dataInicio) {
    conditions.push(gte(arquivos.createdAt, filters.dataInicio));
  }
  if (filters?.dataFim) {
    conditions.push(lte(arquivos.createdAt, filters.dataFim));
  }
  if (filters?.busca) {
    conditions.push(like(arquivos.nome, `%${filters.busca}%`));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(arquivos)
      .where(and(...conditions))
      .orderBy(desc(arquivos.createdAt));
  }

  return db.select().from(arquivos).orderBy(desc(arquivos.createdAt));
}

export async function getArquivoById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(arquivos)
    .where(eq(arquivos.id, id))
    .limit(1);
  return result[0] || null;
}

export async function updateArquivoStatus(
  id: number,
  status: "pendente" | "processado" | "erro" | "processando"
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(arquivos).set({ status }).where(eq(arquivos.id, id));
}

export async function updateArquivoProgresso(
  id: number,
  progresso: number,
  itensProcessados: number,
  totalItens?: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const updateData: any = { progresso, itensProcessados };
  if (totalItens !== undefined) {
    updateData.totalItens = totalItens;
  }

  await db.update(arquivos).set(updateData).where(eq(arquivos.id, id));
}

export async function getArquivosStats(userId?: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return null;

  const conditions: SQL[] = [];
  if (userId && !(estabelecimentoId && estabelecimentoId > 0)) conditions.push(eq(arquivos.userId, userId));
  if (estabelecimentoId && estabelecimentoId > 0) conditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  const baseCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const [total, enviados, retornados, pendentes, processados, erros] =
    await Promise.all([
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(baseCondition),
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(
          baseCondition
            ? and(baseCondition, eq(arquivos.direcao, "enviado"))
            : eq(arquivos.direcao, "enviado")
        ),
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(
          baseCondition
            ? and(baseCondition, eq(arquivos.direcao, "retornado"))
            : eq(arquivos.direcao, "retornado")
        ),
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(
          baseCondition
            ? and(baseCondition, eq(arquivos.status, "pendente"))
            : eq(arquivos.status, "pendente")
        ),
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(
          baseCondition
            ? and(baseCondition, eq(arquivos.status, "processado"))
            : eq(arquivos.status, "processado")
        ),
      db
        .select({ count: sql<number>`count(*)` })
        .from(arquivos)
        .where(
          baseCondition
            ? and(baseCondition, eq(arquivos.status, "erro"))
            : eq(arquivos.status, "erro")
        ),
    ]);

  return {
    total: total[0]?.count || 0,
    enviados: enviados[0]?.count || 0,
    retornados: retornados[0]?.count || 0,
    pendentes: pendentes[0]?.count || 0,
    processados: processados[0]?.count || 0,
    erros: erros[0]?.count || 0,
  };
}

export async function deleteArquivo(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Defesa direta: esta linha é memória idempotente, não documento descartável.
  const [arquivo] = await db
    .select({ nome: arquivos.nome })
    .from(arquivos)
    .where(eq(arquivos.id, id))
    .limit(1);
  if (arquivo?.nome?.startsWith("manual-glosa:v1:")) {
    throw new Error("Registro manual não possui arquivo original.");
  }

  await db.delete(arquivos).where(eq(arquivos.id, id));
  return { success: true };
}

// ============ FATURAMENTO TISS FUNCTIONS ============
// (Função createProcedimentos removida - substituída por insertFaturamentoTissBatch)

export async function getProcedimentosByArquivoId(arquivoId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, arquivoId));
}

export async function deleteProcedimentosByArquivoId(arquivoId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(faturamentoTiss).where(eq(faturamentoTiss.arquivoId, arquivoId));
  return { success: true };
}

/**
 * Verifica se já existem procedimentos com a mesma chave composta (numeroLote + sequencialTransacao)
 * Retorna os IDs dos arquivos que contêm esses procedimentos duplicados
 */
export async function verificarDuplicatasPorChaveComposta(
  numeroLote: string,
  sequencialTransacao: string,
  estabelecimentoId?: number
): Promise<{ arquivoId: number | null; count: number }[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];

  try {
    // Buscar itens faturados com a mesma chave composta
    const conditions = [
      eq(faturamentoTiss.numeroLote, numeroLote),
      eq(faturamentoTiss.sequencialTransacao, sequencialTransacao),
    ];

    const result = await dbConn
      .select({
        arquivoId: faturamentoTiss.arquivoId,
        count: sql<number>`count(*)`
      })
      .from(faturamentoTiss)
      .innerJoin(arquivos, eq(faturamentoTiss.arquivoId, arquivos.id))
      .where(
        estabelecimentoId
          ? and(...conditions, eq(arquivos.estabelecimentoId, estabelecimentoId))
          : and(...conditions)
      )
      .groupBy(faturamentoTiss.arquivoId);

    return result;
  } catch (error) {
    console.error('[DB] Erro ao verificar duplicatas:', error);
    return [];
  }
}

/**
 * Busca procedimentos existentes por chave composta para atualização
 */
export async function getProcedimentosPorChaveComposta(
  numeroLote: string,
  sequencialTransacao: string,
  guiaNumero?: string
): Promise<{ id: number; arquivoId: number | null; guiaNumero: string | null }[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];

  try {
    const conditions = [
      eq(faturamentoTiss.numeroLote, numeroLote),
      eq(faturamentoTiss.sequencialTransacao, sequencialTransacao),
    ];

    if (guiaNumero) {
      conditions.push(eq(faturamentoTiss.numeroGuiaPrestador, guiaNumero));
    }

    const result = await dbConn
      .select({
        id: faturamentoTiss.id,
        arquivoId: faturamentoTiss.arquivoId,
        guiaNumero: faturamentoTiss.numeroGuiaPrestador,
      })
      .from(faturamentoTiss)
      .where(and(...conditions));

    return result;
  } catch (error) {
    console.error('[DB] Erro ao buscar procedimentos por chave composta:', error);
    return [];
  }
}

export async function getProcedimentoById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(faturamentoTiss)
    .where(eq(faturamentoTiss.id, id))
    .limit(1);
  return result[0] || null;
}

export async function getProcedimentosPaginated(filters?: {
  arquivoId?: number;
  convenioId?: number;
  search?: string;
  nomeMedico?: string;
  crmMedico?: string;
  codigoPrestadorExecutante?: string;
  statusGlosa?: string;
  page?: number;
  pageSize?: number;
  userId?: number;
  estabelecimentoId?: number;
  apenasRetornados?: boolean;
  direcaoArquivo?: "enviado" | "retornado";
  mesReferencia?: number; // 1-12
  anoReferencia?: number; // ex: 2025
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0, resumo: null };

  const page = filters?.page || 1;
  const pageSize = filters?.pageSize || 20;
  const offset = (page - 1) * pageSize;

  // Determinar se busca de retornados (demonstrativo) ou enviados (faturamentoTiss)
  const isRetornado = filters?.apenasRetornados || filters?.direcaoArquivo === "retornado";

  // Build conditions for arquivo filters (shared)
  const arquivoConditions = [];
  if (filters?.convenioId) {
    arquivoConditions.push(eq(arquivos.convenioId, filters.convenioId));
  }
  if (filters?.estabelecimentoId && filters.estabelecimentoId > 0) {
    arquivoConditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters?.apenasRetornados) {
    arquivoConditions.push(eq(arquivos.direcao, "retornado"));
  }
  if (filters?.direcaoArquivo) {
    arquivoConditions.push(eq(arquivos.direcao, filters.direcaoArquivo));
  }
  if (filters?.mesReferencia && filters?.anoReferencia) {
    arquivoConditions.push(
      sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia} AND YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`
    );
  } else if (filters?.anoReferencia) {
    arquivoConditions.push(sql`YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`);
  } else if (filters?.mesReferencia) {
    arquivoConditions.push(sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia}`);
  }

  if (isRetornado) {
    // === RETORNADOS: buscar de demonstrativo ===
    const conditions = [...arquivoConditions];
    if (filters?.arquivoId) {
      conditions.push(eq(demonstrativo.arquivoId, filters.arquivoId));
    }
    if (filters?.search) {
      const searchOr = or(
        like(demonstrativo.codigoItem, `%${filters.search}%`),
        like(demonstrativo.descricaoItem, `%${filters.search}%`),
        like(demonstrativo.numeroGuia, `%${filters.search}%`),
        like(demonstrativo.nomeBeneficiario, `%${filters.search}%`)
      );
      if (searchOr) conditions.push(searchOr);
    }
    if (filters?.statusGlosa && filters.statusGlosa !== "todos") {
      if (filters.statusGlosa === "pago") {
        const pagoOr = or(
          isNull(demonstrativo.valorGlosa),
          eq(demonstrativo.valorGlosa, "0"),
          eq(demonstrativo.valorGlosa, ""),
          sql`CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) = 0`
        );
        if (pagoOr) conditions.push(pagoOr);
      } else if (filters.statusGlosa === "glosado") {
        conditions.push(sql`CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) > 0`);
      } else if (filters.statusGlosa === "parcial") {
        conditions.push(
          sql`CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) > 0 AND CAST(${demonstrativo.valorPago} AS DECIMAL(12,2)) > 0`
        );
      }
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const items = await db
      .select({
        id: demonstrativo.id,
        arquivoId: demonstrativo.arquivoId,
        codigo: demonstrativo.codigoItem,
        descricao: demonstrativo.descricaoItem,
        quantidade: sql<string>`'1'`,
        valorUnitario: demonstrativo.valorPago,
        valorTotal: demonstrativo.valorPago,
        dataExecucao: demonstrativo.dataExecucao,
        pacienteNome: demonstrativo.nomeBeneficiario,
        pacienteCarteirinha: demonstrativo.carteiraBeneficiario,
        guiaNumero: demonstrativo.numeroGuia,
        nomeMedico: sql<string>`''`,
        crmMedico: sql<string>`''`,
        valorGlosado: demonstrativo.valorGlosa,
        motivoGlosa: demonstrativo.codigoGlosa,
        codigoDespesa: sql<string>`''`,
        tipoDespesa: sql<string>`''`,
        dadosExtras: sql<string>`NULL`,
        createdAt: demonstrativo.dataImportacaoSistema,
        arquivoNome: arquivos.nome,
        arquivoConvenioId: arquivos.convenioId,
        convenioNome: convenios.nome,
      })
      .from(demonstrativo)
      .leftJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
      .leftJoin(convenios, eq(arquivos.convenioId, convenios.id))
      .where(whereClause)
      .orderBy(desc(demonstrativo.dataImportacaoSistema))
      .limit(pageSize)
      .offset(offset);

    const countResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(demonstrativo)
      .leftJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    const resumoResult = await db
      .select({
        totalValorPago: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorPago} AS DECIMAL(12,2))), 0)`,
        totalGlosado: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2))), 0)`,
        quantidadeGlosados: sql<number>`SUM(CASE WHEN CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) > 0 THEN 1 ELSE 0 END)`,
        quantidadeParciais: sql<number>`SUM(CASE WHEN CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) > 0 AND CAST(${demonstrativo.valorPago} AS DECIMAL(12,2)) > 0 THEN 1 ELSE 0 END)`,
        quantidadePagos: sql<number>`SUM(CASE WHEN ${demonstrativo.valorGlosa} IS NULL OR CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2)) = 0 THEN 1 ELSE 0 END)`,
        totalRegistros: sql<number>`count(*)`
      })
      .from(demonstrativo)
      .leftJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
      .where(whereClause);

    const resumoData = resumoResult[0] || {};
    const resumo = {
      totalPago: parseFloat(String(resumoData.totalValorPago || 0)),
      totalGlosado: parseFloat(String(resumoData.totalGlosado || 0)),
      quantidadePagos: parseInt(String(resumoData.quantidadePagos || 0)),
      quantidadeGlosados: parseInt(String(resumoData.quantidadeGlosados || 0)),
      quantidadeParciais: parseInt(String(resumoData.quantidadeParciais || 0)),
      total,
    };
    return { items, total, resumo };
  } else {
    // === ENVIADOS: buscar de faturamentoTiss ===
    const conditions = [...arquivoConditions];
    if (filters?.arquivoId) {
      conditions.push(eq(faturamentoTiss.arquivoId, filters.arquivoId));
    }
    if (filters?.search) {
      const searchOr = or(
        like(faturamentoTiss.codigoItem, `%${filters.search}%`),
        like(faturamentoTiss.descricaoItem, `%${filters.search}%`),
        like(faturamentoTiss.numeroGuiaPrestador, `%${filters.search}%`),
        like(faturamentoTiss.carteiraBeneficiario, `%${filters.search}%`)
      );
      if (searchOr) conditions.push(searchOr);
    }
    if (filters?.nomeMedico) {
      conditions.push(like(faturamentoTiss.nomeProf, `%${filters.nomeMedico}%`));
    }
    // statusGlosa filters don't apply to faturamentoTiss (no glosa data in sent files)
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const items = await db
      .select({
        id: faturamentoTiss.id,
        arquivoId: faturamentoTiss.arquivoId,
        codigo: faturamentoTiss.codigoItem,
        descricao: faturamentoTiss.descricaoItem,
        quantidade: faturamentoTiss.quantidade,
        valorUnitario: faturamentoTiss.valorUnitario,
        valorTotal: faturamentoTiss.valorFaturado,
        dataExecucao: faturamentoTiss.dataExecucao,
        pacienteNome: faturamentoTiss.carteiraBeneficiario,
        pacienteCarteirinha: faturamentoTiss.carteiraBeneficiario,
        guiaNumero: faturamentoTiss.numeroGuiaPrestador,
        nomeMedico: faturamentoTiss.nomeProf,
        crmMedico: faturamentoTiss.conselhoProf,
        valorGlosado: sql<string>`NULL`,
        motivoGlosa: sql<string>`NULL`,
        codigoDespesa: sql<string>`''`,
        tipoDespesa: sql<string>`''`,
        dadosExtras: sql<string>`NULL`,
        createdAt: faturamentoTiss.dataImportacao,
        arquivoNome: arquivos.nome,
        arquivoConvenioId: arquivos.convenioId,
        convenioNome: convenios.nome,
      })
      .from(faturamentoTiss)
      .leftJoin(arquivos, eq(faturamentoTiss.arquivoId, arquivos.id))
      .leftJoin(convenios, eq(arquivos.convenioId, convenios.id))
      .where(whereClause)
      .orderBy(desc(faturamentoTiss.dataImportacao))
      .limit(pageSize)
      .offset(offset);

    const countResult = await db
      .select({ count: sql<number>`count(*)` })
      .from(faturamentoTiss)
      .leftJoin(arquivos, eq(faturamentoTiss.arquivoId, arquivos.id))
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    const resumo = {
      totalPago: 0,
      totalGlosado: 0,
      quantidadePagos: 0,
      quantidadeGlosados: 0,
      quantidadeParciais: 0,
      total,
    };
    return { items, total, resumo };
  }
}

// ============ COMPARACAO FUNCTIONS ============

export async function createComparacao(data: InsertComparacao) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(comparacoes).values(data);
  return { id: Number(result[0].insertId) };
}

export async function getComparacoes(filters?: {
  convenioId?: number;
  userId?: number;
  estabelecimentoId?: number;
  status?: "pendente" | "concluida" | "erro";
  dataInicio?: Date;
  dataFim?: Date;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.convenioId) {
    conditions.push(eq(comparacoes.convenioId, filters.convenioId));
  }
  if (filters?.userId) {
    conditions.push(eq(comparacoes.userId, filters.userId));
  }
  if (filters?.estabelecimentoId && filters.estabelecimentoId > 0) {
    conditions.push(eq(comparacoes.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters?.status) {
    conditions.push(eq(comparacoes.status, filters.status));
  }
  if (filters?.dataInicio) {
    conditions.push(gte(comparacoes.createdAt, filters.dataInicio));
  }
  if (filters?.dataFim) {
    conditions.push(lte(comparacoes.createdAt, filters.dataFim));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(comparacoes)
      .where(and(...conditions))
      .orderBy(desc(comparacoes.createdAt));
  }

  return db.select().from(comparacoes).orderBy(desc(comparacoes.createdAt));
}

export async function getComparacaoById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(comparacoes)
    .where(eq(comparacoes.id, id))
    .limit(1);
  return result[0] || null;
}

export async function updateComparacao(
  id: number,
  data: Partial<InsertComparacao>
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(comparacoes).set(data).where(eq(comparacoes.id, id));
}

export async function getComparacoesStats(userId?: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return null;

  const conditions: SQL[] = [];
  if (userId) conditions.push(eq(comparacoes.userId, userId));
  if (estabelecimentoId && estabelecimentoId > 0) conditions.push(eq(comparacoes.estabelecimentoId, estabelecimentoId));
  const baseCondition = conditions.length > 0 ? and(...conditions) : undefined;

  const [total, concluidas, pendentes, comDivergencias] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(comparacoes)
      .where(baseCondition),
    db
      .select({ count: sql<number>`count(*)` })
      .from(comparacoes)
      .where(
        baseCondition
          ? and(baseCondition, eq(comparacoes.status, "concluida"))
          : eq(comparacoes.status, "concluida")
      ),
    db
      .select({ count: sql<number>`count(*)` })
      .from(comparacoes)
      .where(
        baseCondition
          ? and(baseCondition, eq(comparacoes.status, "pendente"))
          : eq(comparacoes.status, "pendente")
      ),
    db
      .select({ count: sql<number>`count(*)` })
      .from(comparacoes)
      .where(
        baseCondition
          ? and(
              baseCondition,
              eq(comparacoes.status, "concluida"),
              sql`${comparacoes.totalDivergencias} > 0`
            )
          : and(
              eq(comparacoes.status, "concluida"),
              sql`${comparacoes.totalDivergencias} > 0`
            )
      ),
  ]);

  return {
    total: total[0]?.count || 0,
    concluidas: concluidas[0]?.count || 0,
    pendentes: pendentes[0]?.count || 0,
    comDivergencias: comDivergencias[0]?.count || 0,
  };
}

// ============ DIVERGENCIA FUNCTIONS ============

export async function createDivergencias(data: InsertDivergencia[]) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (data.length === 0) return { count: 0 };

  await db.insert(divergencias).values(data);
  return { count: data.length };
}

export async function getDivergenciasByComparacaoId(comparacaoId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(divergencias)
    .where(eq(divergencias.comparacaoId, comparacaoId));
}

export async function updateDivergenciaResolvido(
  id: number,
  resolvido: "sim" | "nao"
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(divergencias).set({ resolvido }).where(eq(divergencias.id, id));
}

// ============ CODIGO PROCEDIMENTO FUNCTIONS ============

export async function createCodigoProcedimento(data: InsertCodigoProcedimento) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(codigosProcedimentos).values(data);
  return { id: Number(result[0].insertId) };
}

export async function getCodigosProcedimentos(ativo?: "sim" | "nao") {
  const db = await getDb();
  if (!db) return [];

  if (ativo) {
    return db
      .select()
      .from(codigosProcedimentos)
      .where(eq(codigosProcedimentos.ativo, ativo));
  }
  return db.select().from(codigosProcedimentos);
}

export async function updateCodigoProcedimento(
  id: number,
  data: Partial<InsertCodigoProcedimento>
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(codigosProcedimentos)
    .set(data)
    .where(eq(codigosProcedimentos.id, id));
}

export async function deleteCodigoProcedimento(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(codigosProcedimentos)
    .set({ ativo: "nao" })
    .where(eq(codigosProcedimentos.id, id));
}

// ============ CAMPO COMPARACAO FUNCTIONS ============

export async function createCampoComparacao(data: InsertCampoComparacao) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(camposComparacao).values(data);
  return { id: Number(result[0].insertId) };
}

export async function getCamposComparacao(ativo?: "sim" | "nao") {
  const db = await getDb();
  if (!db) return [];

  if (ativo) {
    return db
      .select()
      .from(camposComparacao)
      .where(eq(camposComparacao.ativo, ativo));
  }
  return db.select().from(camposComparacao);
}

export async function updateCampoComparacao(
  id: number,
  data: Partial<InsertCampoComparacao>
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(camposComparacao)
    .set(data)
    .where(eq(camposComparacao.id, id));
}

// ============ ITEM MANUAL FUNCTIONS ============

export async function createItemManual(data: InsertItemManual) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(itensManuals).values(data);
  return { id: Number(result[0].insertId) };
}

export async function getItensManuals(filters?: {
  arquivoId?: number;
  comparacaoId?: number;
  userId?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters?.arquivoId) {
    conditions.push(eq(itensManuals.arquivoId, filters.arquivoId));
  }
  if (filters?.comparacaoId) {
    conditions.push(eq(itensManuals.comparacaoId, filters.comparacaoId));
  }
  if (filters?.userId) {
    conditions.push(eq(itensManuals.userId, filters.userId));
  }

  if (conditions.length > 0) {
    return db
      .select()
      .from(itensManuals)
      .where(and(...conditions))
      .orderBy(desc(itensManuals.createdAt));
  }

  return db.select().from(itensManuals).orderBy(desc(itensManuals.createdAt));
}

export async function deleteItemManual(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(itensManuals).where(eq(itensManuals.id, id));
}

// ============ FATURAMENTO E GLOSA FUNCTIONS ============

export interface FaturamentoConvenio {
  convenioId: number;
  convenioNome: string;
  totalEnviado: number;
  totalRetornado: number;
  totalGlosado: number;
  percentualGlosa: number;
  quantidadeArquivos: number;
  quantidadeProcedimentos: number;
}

export interface FaturamentoPorMes {
  mes: string;
  ano: number;
  totalEnviado: number;
  totalRetornado: number;
  totalGlosado: number;
}

export async function getFaturamentoPorConvenio(
  userId?: number,
  estabelecimentoId?: number,
  mesReferencia?: number,
  anoReferencia?: number,
  codigoPrestadorExecutante?: string
): Promise<FaturamentoConvenio[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar todos os convênios (filtrados por estabelecimento se especificado)
  const convConditions = [eq(convenios.ativo, "sim")];
  if (estabelecimentoId && estabelecimentoId > 0) {
    convConditions.push(eq(convenios.estabelecimentoId, estabelecimentoId));
  }
  const convList = await db.select().from(convenios).where(and(...convConditions));

  const resultado: FaturamentoConvenio[] = [];

  for (const conv of convList) {
    // Buscar arquivos ENVIADOS do convênio (XMLs enviados para o convênio)
    const conditionsEnviados: any[] = [
      eq(arquivos.convenioId, conv.id),
      eq(arquivos.direcao, "enviado"),
      eq(arquivos.status, "processado"),
    ];

    if (userId) {
      conditionsEnviados.push(eq(arquivos.userId, userId));
    }
    if (estabelecimentoId && estabelecimentoId > 0) {
      conditionsEnviados.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
    }
    // Filtrar por mês/ano usando dataReferencia
    if (mesReferencia && anoReferencia) {
      const dataInicio = new Date(anoReferencia, mesReferencia - 1, 1);
      const dataFim = new Date(anoReferencia, mesReferencia, 0, 23, 59, 59);
      conditionsEnviados.push(gte(arquivos.dataReferencia, dataInicio));
      conditionsEnviados.push(lte(arquivos.dataReferencia, dataFim));
    } else if (anoReferencia) {
      const dataInicio = new Date(anoReferencia, 0, 1);
      const dataFim = new Date(anoReferencia, 11, 31, 23, 59, 59);
      conditionsEnviados.push(gte(arquivos.dataReferencia, dataInicio));
      conditionsEnviados.push(lte(arquivos.dataReferencia, dataFim));
    }

    const arquivosEnviados = await db
      .select()
      .from(arquivos)
      .where(and(...conditionsEnviados));

    // Buscar arquivos RETORNADOS do convênio (demonstrativos recebidos)
    const conditionsRetornados: any[] = [
      eq(arquivos.convenioId, conv.id),
      eq(arquivos.direcao, "retornado"),
      eq(arquivos.status, "processado"),
    ];

    if (userId) {
      conditionsRetornados.push(eq(arquivos.userId, userId));
    }
    if (estabelecimentoId && estabelecimentoId > 0) {
      conditionsRetornados.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
    }
    // Filtrar por mês/ano usando dataReferencia
    if (mesReferencia && anoReferencia) {
      const dataInicio = new Date(anoReferencia, mesReferencia - 1, 1);
      const dataFim = new Date(anoReferencia, mesReferencia, 0, 23, 59, 59);
      conditionsRetornados.push(gte(arquivos.dataReferencia, dataInicio));
      conditionsRetornados.push(lte(arquivos.dataReferencia, dataFim));
    } else if (anoReferencia) {
      const dataInicio = new Date(anoReferencia, 0, 1);
      const dataFim = new Date(anoReferencia, 11, 31, 23, 59, 59);
      conditionsRetornados.push(gte(arquivos.dataReferencia, dataInicio));
      conditionsRetornados.push(lte(arquivos.dataReferencia, dataFim));
    }

    const arquivosRetornados = await db
      .select()
      .from(arquivos)
      .where(and(...conditionsRetornados));

    // Calcular totais dos arquivos ENVIADOS
    let totalEnviado = 0;
    let quantidadeProcedimentosEnviados = 0;

    for (const arq of arquivosEnviados) {
      const procConditions: any[] = [eq(faturamentoTiss.arquivoId, arq.id)];
      if (codigoPrestadorExecutante) {
        procConditions.push(eq(faturamentoTiss.nomeProf, codigoPrestadorExecutante));
      }
      const procs = await db
        .select({
          valorTotal: sql<number>`COALESCE(SUM(CAST(${faturamentoTiss.valorFaturado} AS DECIMAL(12,2))), 0)`,
          count: sql<number>`count(*)`
        })
        .from(faturamentoTiss)
        .where(and(...procConditions));

      totalEnviado += parseFloat(String(procs[0]?.valorTotal || 0));
      quantidadeProcedimentosEnviados += parseInt(String(procs[0]?.count || 0));
    }

    // Calcular totais dos arquivos RETORNADOS (incluindo glosas)
    let totalRetornado = 0;
    let totalGlosado = 0;
    let quantidadeProcedimentosRetornados = 0;

    for (const arq of arquivosRetornados) {
      const procConditionsRet: any[] = [eq(demonstrativo.arquivoId, arq.id)];
      const procs = await db
        .select({
          valorTotal: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorPago} AS DECIMAL(12,2))), 0)`,
          valorGlosado: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2))), 0)`,
          count: sql<number>`count(*)`
        })
        .from(demonstrativo)
        .where(and(...procConditionsRet));

      totalRetornado += parseFloat(String(procs[0]?.valorTotal || 0));
      totalGlosado += parseFloat(String(procs[0]?.valorGlosado || 0));
      quantidadeProcedimentosRetornados += parseInt(String(procs[0]?.count || 0));
    }

    // Se não houver arquivos retornados, usar valores enviados
    if (arquivosRetornados.length === 0) {
      totalRetornado = totalEnviado;
    }

    // O valor pago é o total retornado menos o glosado
    const totalPago = totalRetornado - totalGlosado;
    const percentualGlosa = totalRetornado > 0 ? (totalGlosado / totalRetornado) * 100 : 0;

    resultado.push({
      convenioId: conv.id,
      convenioNome: conv.nome,
      totalEnviado,
      totalRetornado: totalPago, // Valor efetivamente pago
      totalGlosado,
      percentualGlosa,
      quantidadeArquivos: arquivosEnviados.length + arquivosRetornados.length,
      quantidadeProcedimentos: quantidadeProcedimentosEnviados + quantidadeProcedimentosRetornados,
    });
  }

  return resultado.filter(r => r.quantidadeArquivos > 0);
}

export async function getFaturamentoPorMes(
  userId?: number,
  convenioId?: number,
  meses: number = 12,
  estabelecimentoId?: number,
  anoReferencia?: number,
  codigoPrestadorExecutante?: string
): Promise<FaturamentoPorMes[]> {
  const db = await getDb();
  if (!db) return [];

  const resultado: FaturamentoPorMes[] = [];
  const hoje = new Date();
  const anoBase = anoReferencia || hoje.getFullYear();

  for (let i = 0; i < meses; i++) {
    const data = new Date(anoBase, hoje.getMonth() - i, 1);
    const mes = data.toLocaleString("pt-BR", { month: "short" });
    const ano = data.getFullYear();
    const inicioMes = new Date(data.getFullYear(), data.getMonth(), 1);
    const fimMes = new Date(data.getFullYear(), data.getMonth() + 1, 0, 23, 59, 59);

    // Buscar arquivos do mês
    const conditions: any[] = [
      eq(arquivos.direcao, "enviado"),
      eq(arquivos.status, "processado"),
      gte(arquivos.createdAt, inicioMes),
      lte(arquivos.createdAt, fimMes),
    ];

    if (userId) {
      conditions.push(eq(arquivos.userId, userId));
    }
    if (convenioId) {
      conditions.push(eq(arquivos.convenioId, convenioId));
    }
    if (estabelecimentoId && estabelecimentoId > 0) {
      conditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
    }

    const arquivosMes = await db
      .select()
      .from(arquivos)
      .where(and(...conditions));

    let totalEnviado = 0;
    for (const arq of arquivosMes) {
      const procConditions: any[] = [eq(faturamentoTiss.arquivoId, arq.id)];
      if (codigoPrestadorExecutante) {
        procConditions.push(eq(faturamentoTiss.nomeProf, codigoPrestadorExecutante));
      }
      const procs = await db
        .select()
        .from(faturamentoTiss)
        .where(and(...procConditions));

      for (const proc of procs) {
        totalEnviado += parseFloat(proc.valorFaturado || "0");
      }
    }

    // Buscar comparações do mês
    const compConditions: any[] = [
      gte(comparacoes.createdAt, inicioMes),
      lte(comparacoes.createdAt, fimMes),
    ];

    if (userId) {
      compConditions.push(eq(comparacoes.userId, userId));
    }
    if (convenioId) {
      compConditions.push(eq(comparacoes.convenioId, convenioId));
    }
    if (estabelecimentoId && estabelecimentoId > 0) {
      compConditions.push(eq(comparacoes.estabelecimentoId, estabelecimentoId));
    }

    const compsMes = await db
      .select()
      .from(comparacoes)
      .where(and(...compConditions));

    let totalRetornado = 0;
    for (const comp of compsMes) {
      totalRetornado += parseFloat(comp.valorTotalRetornado || "0");
    }

    // Se não houver comparações, usar o valor enviado
    if (compsMes.length === 0) {
      totalRetornado = totalEnviado;
    }

    resultado.push({
      mes: mes.charAt(0).toUpperCase() + mes.slice(1),
      ano,
      totalEnviado,
      totalRetornado,
      totalGlosado: totalEnviado - totalRetornado,
    });
  }

  return resultado.reverse();
}

export async function getResumoGeral(
  userId?: number,
  estabelecimentoId?: number,
  mesReferencia?: number,
  anoReferencia?: number,
  codigoPrestadorExecutante?: string
) {
  const db = await getDb();
  if (!db) return null;

  // Função auxiliar para adicionar filtros de período
  const addPeriodoConditions = (conditions: any[]) => {
    if (mesReferencia && anoReferencia) {
      const dataInicio = new Date(anoReferencia, mesReferencia - 1, 1);
      const dataFim = new Date(anoReferencia, mesReferencia, 0, 23, 59, 59);
      conditions.push(gte(arquivos.dataReferencia, dataInicio));
      conditions.push(lte(arquivos.dataReferencia, dataFim));
    } else if (anoReferencia) {
      const dataInicio = new Date(anoReferencia, 0, 1);
      const dataFim = new Date(anoReferencia, 11, 31, 23, 59, 59);
      conditions.push(gte(arquivos.dataReferencia, dataInicio));
      conditions.push(lte(arquivos.dataReferencia, dataFim));
    }
  };

  // Total de arquivos
  const arquivosConditions: any[] = [];
  if (userId) {
    arquivosConditions.push(eq(arquivos.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    arquivosConditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }
  addPeriodoConditions(arquivosConditions);

  const totalArquivos = await db
    .select({ count: sql<number>`count(*)` })
    .from(arquivos)
    .where(arquivosConditions.length > 0 ? and(...arquivosConditions) : undefined);

  // Total de procedimentos ENVIADOS (XMLs)
  const arquivosEnviadosConditions: any[] = [eq(arquivos.direcao, "enviado"), eq(arquivos.status, "processado")];
  if (userId) {
    arquivosEnviadosConditions.push(eq(arquivos.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    arquivosEnviadosConditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }
  addPeriodoConditions(arquivosEnviadosConditions);

  const arquivosEnviados = await db
    .select({ id: arquivos.id })
    .from(arquivos)
    .where(and(...arquivosEnviadosConditions));

  let valorTotalEnviado = 0;
  let totalProcedimentosEnviados = 0;

  if (arquivosEnviados.length > 0) {
    const enviadosIds = arquivosEnviados.map(a => a.id);
    const fatConditions: any[] = [inArray(faturamentoTiss.arquivoId, enviadosIds)];
    const fatStats = await db
      .select({
        count: sql<number>`count(*)`,
        valorTotal: sql<number>`COALESCE(SUM(CAST(${faturamentoTiss.valorFaturado} AS DECIMAL(15,2))), 0)`
      })
      .from(faturamentoTiss)
      .where(and(...fatConditions));

    valorTotalEnviado = Number(fatStats[0]?.valorTotal) || 0;
    totalProcedimentosEnviados = Number(fatStats[0]?.count) || 0;
  }

  // Total de procedimentos RETORNADOS (Excel)
  const arquivosRetornadosConditions: any[] = [eq(arquivos.direcao, "retornado"), eq(arquivos.status, "processado")];
  if (userId) {
    arquivosRetornadosConditions.push(eq(arquivos.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    arquivosRetornadosConditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }
  addPeriodoConditions(arquivosRetornadosConditions);

  const arquivosRetornados = await db
    .select({ id: arquivos.id })
    .from(arquivos)
    .where(and(...arquivosRetornadosConditions));

  let valorTotalRetornado = 0;
  let totalProcedimentosRetornados = 0;

  if (arquivosRetornados.length > 0) {
    const retornadosIds = arquivosRetornados.map(a => a.id);
    const demoConditions: any[] = [inArray(demonstrativo.arquivoId, retornadosIds)];
    const demoStats = await db
      .select({
        count: sql<number>`count(*)`,
        valorPago: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorPago} AS DECIMAL(15,2))), 0)`,
        valorGlosa: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(15,2))), 0)`
      })
      .from(demonstrativo)
      .where(and(...demoConditions));

    valorTotalRetornado = Number(demoStats[0]?.valorPago) || 0;
    totalProcedimentosRetornados = Number(demoStats[0]?.count) || 0;
  }

  // Total de comparações e divergências
  const compConditions: any[] = [];
  if (userId) {
    compConditions.push(eq(comparacoes.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    compConditions.push(eq(comparacoes.estabelecimentoId, estabelecimentoId));
  }

  const compStats = await db
    .select({
      total: sql<number>`count(*)`,
      totalDivergencias: sql<number>`COALESCE(SUM(${comparacoes.totalDivergencias}), 0)`,
    })
    .from(comparacoes)
    .where(compConditions.length > 0 ? and(...compConditions) : undefined);

  // Calcular glosa baseado nos valores reais
  const valorGlosado = valorTotalEnviado > valorTotalRetornado
    ? valorTotalEnviado - valorTotalRetornado
    : 0;

  return {
    totalArquivos: Number(totalArquivos[0]?.count) || 0,
    totalProcedimentos: totalProcedimentosEnviados,
    totalProcedimentosRetornados,
    totalComparacoes: Number(compStats[0]?.total) || 0,
    totalDivergencias: Number(compStats[0]?.totalDivergencias) || 0,
    valorTotalEnviado,
    valorTotalRetornado,
    valorGlosado,
    percentualGlosa: valorTotalEnviado > 0 ? (valorGlosado / valorTotalEnviado) * 100 : 0,
  };
}

// ============ ANÁLISE DE GLOSA FUNCTIONS ============

export interface GlosaPorMotivo {
  categoriaGlosa: string;
  quantidade: number;
  valorTotal: number;
  percentual: number;
}

export interface GlosaPorConvenio {
  convenioId: number;
  convenioNome: string;
  totalDivergencias: number;
  valorGlosado: number;
  motivosPrincipais: GlosaPorMotivo[];
}

export interface GlosaPorProcedimento {
  codigo: string;
  descricao: string;
  quantidadeGlosas: number;
  valorGlosado: number;
  motivoPrincipal: string;
}

export interface TendenciaGlosa {
  mes: string;
  ano: number;
  totalGlosas: number;
  valorGlosado: number;
  categorias: { [key: string]: number };
}

const CATEGORIAS_GLOSA_LABELS: { [key: string]: string } = {
  valor_divergente: "Valor Divergente",
  procedimento_nao_autorizado: "Procedimento Não Autorizado",
  documentacao_incompleta: "Documentação Incompleta",
  prazo_excedido: "Prazo Excedido",
  duplicidade: "Duplicidade",
  codigo_invalido: "Código Inválido",
  quantidade_excedente: "Quantidade Excedente",
  paciente_nao_elegivel: "Paciente Não Elegível",
  outros: "Outros",
};

export async function getGlosaPorConvenio(userId?: number, estabelecimentoId?: number, convenioId?: number): Promise<GlosaPorConvenio[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar itens glosados da tabela demonstrativo agrupados por convênio (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL
  ];
  if (estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, estabelecimentoId));
  }
  if (convenioId) {
    conditions.push(eq(demonstrativo.convenioId, convenioId));
  }

  const rows = await db
    .select({
      convenioId: demonstrativo.convenioId,
      codigoGlosa: demonstrativo.codigoGlosa,
      valorGlosa: demonstrativo.valorGlosa,
    })
    .from(demonstrativo)
    .where(and(...conditions));

  // Agrupar por convênio
  const porConvenio: { [key: number]: { total: number; valor: number; motivos: { [key: string]: { quantidade: number; valor: number } } } } = {};
  for (const row of rows) {
    const cId = row.convenioId || 0;
    if (!porConvenio[cId]) {
      porConvenio[cId] = { total: 0, valor: 0, motivos: {} };
    }
    porConvenio[cId].total++;
    const vg = parseFloat(String(row.valorGlosa || '0'));
    porConvenio[cId].valor += vg;
    const motivo = (row.codigoGlosa || 'Não informado').substring(0, 80);
    if (!porConvenio[cId].motivos[motivo]) {
      porConvenio[cId].motivos[motivo] = { quantidade: 0, valor: 0 };
    }
    porConvenio[cId].motivos[motivo].quantidade++;
    porConvenio[cId].motivos[motivo].valor += vg;
  }

  // Buscar nomes dos convênios
  const convenioIds = Object.keys(porConvenio).map(Number).filter(id => id > 0);
  if (convenioIds.length === 0) return [];
  const convList = await db.select().from(convenios).where(inArray(convenios.id, convenioIds));
  const convMap = new Map(convList.map(c => [c.id, c.nome]));

  const resultado: GlosaPorConvenio[] = [];
  for (const [cIdStr, data] of Object.entries(porConvenio)) {
    const cId = Number(cIdStr);
    const motivosPrincipais: GlosaPorMotivo[] = Object.entries(data.motivos)
      .map(([motivo, mData]) => ({
        categoriaGlosa: motivo,
        quantidade: mData.quantidade,
        valorTotal: mData.valor,
        percentual: data.total > 0 ? (mData.quantidade / data.total) * 100 : 0,
      }))
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 5);

    resultado.push({
      convenioId: cId,
      convenioNome: convMap.get(cId) || 'Desconhecido',
      totalDivergencias: data.total,
      valorGlosado: data.valor,
      motivosPrincipais,
    });
  }

  return resultado.sort((a, b) => b.valorGlosado - a.valorGlosado);
}

export async function getGlosaPorProcedimento(
  userId?: number,
  convenioId?: number,
  limit: number = 20,
  estabelecimentoId?: number
): Promise<GlosaPorProcedimento[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar itens glosados da tabela demonstrativo (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL
  ];
  if (estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, estabelecimentoId));
  }
  if (convenioId) {
    conditions.push(eq(demonstrativo.convenioId, convenioId));
  }

  const rows = await db
    .select({
      codigoItem: demonstrativo.codigoItem,
      descricaoItem: demonstrativo.descricaoItem,
      valorGlosa: demonstrativo.valorGlosa,
      codigoGlosa: demonstrativo.codigoGlosa,
    })
    .from(demonstrativo)
    .where(and(...conditions));

  // Agrupar por código de procedimento
  const procGlosados: {
    [key: string]: {
      codigo: string;
      descricao: string;
      quantidade: number;
      valor: number;
      motivos: { [key: string]: number };
    };
  } = {};

  for (const row of rows) {
    const key = row.codigoItem || 'SEM_CODIGO';
    const vg = parseFloat(String(row.valorGlosa || '0'));
    if (!procGlosados[key]) {
      procGlosados[key] = {
        codigo: row.codigoItem || '',
        descricao: row.descricaoItem || '',
        quantidade: 0,
        valor: 0,
        motivos: {},
      };
    }
    procGlosados[key].quantidade++;
    procGlosados[key].valor += vg;
    const motivo = (row.codigoGlosa || 'Não informado').substring(0, 80);
    procGlosados[key].motivos[motivo] = (procGlosados[key].motivos[motivo] || 0) + 1;
  }

  return Object.values(procGlosados)
    .map((p) => {
      const motivoPrincipal = Object.entries(p.motivos).sort((a, b) => b[1] - a[1])[0];
      return {
        codigo: p.codigo,
        descricao: p.descricao,
        quantidadeGlosas: p.quantidade,
        valorGlosado: p.valor,
        motivoPrincipal: motivoPrincipal?.[0] || 'Outros',
      };
    })
    .sort((a, b) => b.valorGlosado - a.valorGlosado)
    .slice(0, limit);
}

export async function getTendenciaGlosa(
  userId?: number,
  convenioId?: number,
  meses: number = 12,
  estabelecimentoId?: number
): Promise<TendenciaGlosa[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar itens glosados da tabela demonstrativo com data de referência (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL
  ];
  if (estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, estabelecimentoId));
  }
  if (convenioId) {
    conditions.push(eq(demonstrativo.convenioId, convenioId));
  }

  const rows = await db
    .select({
      dataReferencia: demonstrativo.dataReferencia,
      valorGlosa: demonstrativo.valorGlosa,
      tipoLancamento: demonstrativo.tipoLancamento,
    })
    .from(demonstrativo)
    .where(and(...conditions));

  // Agrupar por mês/ano da data de referência
  const porMes: { [key: string]: { totalGlosas: number; valorGlosado: number; categorias: { [key: string]: number } } } = {};
  for (const row of rows) {
    if (!row.dataReferencia) continue;
    const d = new Date(row.dataReferencia);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    if (!porMes[key]) {
      porMes[key] = { totalGlosas: 0, valorGlosado: 0, categorias: {} };
    }
    porMes[key].totalGlosas++;
    porMes[key].valorGlosado += parseFloat(String(row.valorGlosa || '0'));
    const tipo = row.tipoLancamento || 'Outros';
    porMes[key].categorias[tipo] = (porMes[key].categorias[tipo] || 0) + 1;
  }

  // Gerar resultado ordenado por data
  const mesesNomes = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const resultado: TendenciaGlosa[] = Object.entries(porMes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, data]) => {
      const [anoStr, mesStr] = key.split('-');
      return {
        mes: mesesNomes[parseInt(mesStr) - 1],
        ano: parseInt(anoStr),
        totalGlosas: data.totalGlosas,
        valorGlosado: data.valorGlosado,
        categorias: data.categorias,
      };
    });

  return resultado;
}

export async function getResumoGlosa(userId?: number, estabelecimentoId?: number, convenioId?: number) {
  const db = await getDb();
  if (!db) return null;

  // Buscar itens glosados da tabela demonstrativo (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL
  ];
  if (estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, estabelecimentoId));
  }
  if (convenioId) {
    conditions.push(eq(demonstrativo.convenioId, convenioId));
  }

  const rows = await db
    .select({
      valorGlosa: demonstrativo.valorGlosa,
      codigoGlosa: demonstrativo.codigoGlosa,
      tipoLancamento: demonstrativo.tipoLancamento,
    })
    .from(demonstrativo)
    .where(and(...conditions));

  let totalDivergencias = 0;
  let valorTotalGlosado = 0;
  const categorias: { [key: string]: { quantidade: number; valor: number } } = {};

  for (const row of rows) {
    totalDivergencias++;
    const vg = parseFloat(String(row.valorGlosa || '0'));
    valorTotalGlosado += vg;

    // Usar código de glosa como categoria
    const codigoMatch = (row.codigoGlosa || '').match(/^(\d+)/);
    const categoria = codigoMatch ? codigoMatch[1] + '-' + (row.codigoGlosa || '').substring(codigoMatch[0].length + 1, codigoMatch[0].length + 51) : (row.codigoGlosa || 'Não informado').substring(0, 50);

    if (!categorias[categoria]) {
      categorias[categoria] = { quantidade: 0, valor: 0 };
    }
    categorias[categoria].quantidade++;
    categorias[categoria].valor += vg;
  }

  // Encontrar categoria principal
  const categoriaPrincipal = Object.entries(categorias).sort(
    (a, b) => b[1].quantidade - a[1].quantidade
  )[0];

  return {
    totalDivergencias,
    valorTotalGlosado,
    categoriaPrincipal: categoriaPrincipal
      ? {
          nome: categoriaPrincipal[0],
          quantidade: categoriaPrincipal[1].quantidade,
          valor: categoriaPrincipal[1].valor,
          percentual: totalDivergencias > 0 ? (categoriaPrincipal[1].quantidade / totalDivergencias) * 100 : 0,
        }
      : null,
    categorias: Object.entries(categorias)
      .map(([cat, data]) => ({
        categoria: cat,
        quantidade: data.quantidade,
        valor: data.valor,
        percentual: totalDivergencias > 0 ? (data.quantidade / totalDivergencias) * 100 : 0,
      }))
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 10),
  };
}

// ============ RECURSOS DE GLOSA FUNCTIONS ============

import { recursosGlosa, historicoRecursos, InsertRecursoGlosa, InsertHistoricoRecurso, lotesRecurso } from "../drizzle/schema";

export async function createRecursoGlosa(recurso: InsertRecursoGlosa) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(recursosGlosa).values(recurso);
  const insertId = result[0].insertId;

  // Criar histórico de criação
  await db.insert(historicoRecursos).values({
    recursoId: insertId,
    userId: recurso.userId,
    tipo: "criacao",
    statusNovo: recurso.status || "rascunho",
    descricao: "Recurso criado",
  });

  return insertId;
}

// Verificar se já existe recurso criado para um procedimento
export async function verificarRecursoExistente(procedimentoId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [procedimento] = await db
    .select({ recursoStatus: demonstrativo.recursoStatus })
    .from(demonstrativo)
    .where(eq(demonstrativo.id, procedimentoId))
    .limit(1);

  return procedimento?.recursoStatus !== "sem_recurso" && procedimento?.recursoStatus !== null;
}

// Marcar procedimentos como "recurso criado" em lote
export async function marcarProcedimentosComRecurso(procedimentoIds: number[], recursoId?: number): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (procedimentoIds.length === 0) return;

  await db
    .update(demonstrativo)
    .set({
      recursoStatus: "recurso_criado",
      recursoId: recursoId || null
    })
    .where(inArray(demonstrativo.id, procedimentoIds));
}

// Atualizar status de recurso nos procedimentos quando o recurso mudar de status
export async function atualizarStatusRecursoProcedimentos(
  recursoId: number,
  novoStatus: "recurso_enviado" | "recurso_deferido" | "recurso_indeferido"
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(demonstrativo)
    .set({ recursoStatus: novoStatus })
    .where(eq(demonstrativo.recursoId, recursoId));
}

export async function updateRecursoGlosa(
  id: number,
  userId: number,
  data: Partial<InsertRecursoGlosa>,
  descricaoAlteracao: string | undefined,
  escopoAutorizado: { estabelecimentoId: number | null; convenioId: number },
  connection?: NonNullable<Awaited<ReturnType<typeof getDb>>>,
) {
  const db = connection ?? await getDb();
  if (!db) throw new Error("Database not available");
  if (!escopoAutorizado || !Number.isSafeInteger(escopoAutorizado.estabelecimentoId) ||
      Number(escopoAutorizado.estabelecimentoId) <= 0 || !Number.isSafeInteger(escopoAutorizado.convenioId) || escopoAutorizado.convenioId <= 0) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Escopo autorizado do recurso não confirmado" });
  }
  // O writer genérico não reatribui identidade, hospital, convênio, criador ou lote.
  const editaveis = new Set([
    "codigoProcedimento", "descricaoProcedimento", "guiaNumero", "pacienteNome",
    "valorCobrado", "valorGlosado", "valorRecuperado", "motivoGlosaConvenio",
    "justificativaRecurso", "prioridade", "status", "dataGlosa", "dataEnvioRecurso",
    "dataPrazoResposta", "dataResposta", "protocoloRecurso", "respostaConvenio",
    "valorRecebido", "dataPagamento", "observacoesPagamento",
  ]);
  const patch = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as Partial<InsertRecursoGlosa>;
  if (Object.keys(patch).some(key => !editaveis.has(key))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Identidade e vínculo de lote não podem ser alterados por edição genérica" });
  }
  for (const key of ["valorCobrado", "valorGlosado", "valorRecuperado", "valorRecebido"] as const) {
    const value = patch[key];
    if (value == null) continue;
    if (typeof value !== "string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim())) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Valor monetário inválido no recurso" });
    }
    patch[key] = new Decimal(value.trim()).toFixed(2);
  }
  // Timestamp MySQL é persistido em segundos; não exigir milissegundos que o schema não armazena.
  const igual = (a: unknown, b: unknown) => a instanceof Date && b instanceof Date
    ? Math.floor(a.getTime() / 1000) === Math.floor(b.getTime() / 1000) : a === b;
  return db.transaction(async tx => {
    const [atual] = await tx.select().from(recursosGlosa).where(eq(recursosGlosa.id, id)).limit(1).for("update");
    if (!atual) throw new TRPCError({ code: "NOT_FOUND", message: "Recurso não encontrado" });
    if (atual.estabelecimentoId !== escopoAutorizado.estabelecimentoId || atual.convenioId !== escopoAutorizado.convenioId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Escopo do recurso mudou; revise a autorização" });
    }
    if (atual.status === "cancelado") {
      throw new TRPCError({ code: "CONFLICT", message: "Recurso cancelado é terminal; não pode ser retomado ou editado" });
    }
    const transicoes: Record<string, readonly string[]> = {
      rascunho: ["pendente_envio", "enviado", "cancelado"],
      pendente_envio: ["rascunho", "enviado", "cancelado"],
      enviado: ["em_analise", "deferido", "deferido_parcial", "indeferido"],
      em_analise: ["deferido", "deferido_parcial", "indeferido"],
      deferido: [], deferido_parcial: [], indeferido: [],
    };
    const novoStatus = patch.status ?? atual.status;
    if (!(atual.status in transicoes) || (novoStatus !== atual.status && !transicoes[atual.status].includes(novoStatus))) {
      throw new TRPCError({ code: "CONFLICT", message: "Transição de recurso não permitida a partir do estado atual" });
    }
    const inicial = atual.status === "rascunho" || atual.status === "pendente_envio";
    // A reserva pertence ao fluxo do lote; a resposta individual pós-envio não.
    if (inicial && atual.loteId !== null && novoStatus !== atual.status) {
      throw new TRPCError({ code: "CONFLICT", message: "Recurso em lote deve usar o fluxo de confirmação do lote" });
    }
    // Mesmo-status não é autorização para uma segunda declaração de envio.
    // Edição genérica pode conservar a evidência, nunca substituí-la/apagá-la.
    if (!inicial && (("dataEnvioRecurso" in patch && !igual(patch.dataEnvioRecurso, atual.dataEnvioRecurso)) ||
        ("protocoloRecurso" in patch && !igual(patch.protocoloRecurso, atual.protocoloRecurso)))) {
      throw new TRPCError({ code: "CONFLICT", message: "Evidência de envio já registrado não pode ser reescrita por declaração ou edição genérica" });
    }
    if (inicial && (atual.dataEnvioRecurso !== null || atual.valorRecebido !== null || atual.valorRecuperado !== null || atual.dataResposta !== null || atual.dataPagamento !== null || (atual.protocoloRecurso ?? "").trim() !== "")) {
      throw new TRPCError({ code: "CONFLICT", message: "Recurso inicial contém evidência de envio/resposta/pagamento; revise antes de operar" });
    }
    if (inicial && ["pendente_envio", "enviado"].includes(novoStatus) && !(patch.justificativaRecurso ?? atual.justificativaRecurso).trim()) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Preparação/envio exige defesa explícita salva" });
    }
    if (inicial && novoStatus === "enviado" && !(patch.dataEnvioRecurso instanceof Date && Number.isFinite(patch.dataEnvioRecurso.getTime()))) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Envio exige data explícita válida" });
    }
    if (inicial && (patch.valorRecebido != null || patch.valorRecuperado != null || patch.dataPagamento != null || patch.dataResposta != null || patch.respostaConvenio != null || (novoStatus !== "enviado" && (patch.dataEnvioRecurso != null || patch.protocoloRecurso != null)))) {
      throw new TRPCError({ code: "CONFLICT", message: "Envio/resposta/pagamento incompatível com recurso inicial" });
    }
    const testemunhar = async () => {
      // Não filtrar hospital: uma referência irmã em outro tenant também é conflito.
      // LIMIT limita somente o retorno, não promete custo físico constante.
      const [rows] = await tx.execute(sql`
        SELECT id, estabelecimentoId, convenio_id, numero_guia, codigo_item, recurso_status
        FROM demonstrativo WHERE recurso_id = ${id} LIMIT 2 FOR UPDATE
      `);
      if (!Array.isArray(rows) || rows.length > 1) throw new TRPCError({ code: "CONFLICT", message: "Vínculo de recurso não é exclusivo" });
      const refs = rows as Array<Record<string, unknown>>;
      if (refs.some(ref => Number(ref.estabelecimentoId) !== atual.estabelecimentoId || Number(ref.convenio_id) !== atual.convenioId || ref.numero_guia !== atual.guiaNumero || ref.codigo_item !== atual.codigoProcedimento)) {
        throw new TRPCError({ code: "CONFLICT", message: "Vínculo de demonstrativo fora do escopo ou identidade" });
      }
      if (refs.length && ((patch.guiaNumero !== undefined && patch.guiaNumero !== atual.guiaNumero) || (patch.codigoProcedimento !== undefined && patch.codigoProcedimento !== atual.codigoProcedimento))) {
        throw new TRPCError({ code: "CONFLICT", message: "Identidade vinculada não pode ser reescrita" });
      }
      if (inicial && refs.some(ref => ref.recurso_status !== "sem_recurso" && ref.recurso_status !== "recurso_criado" && ref.recurso_status !== null && !(novoStatus === "enviado" && ref.recurso_status === "recurso_enviado"))) {
        throw new TRPCError({ code: "CONFLICT", message: "Demonstrativo vinculado não está em estado inicial compatível" });
      }
      return refs;
    };
    const refsAntes = await testemunhar();
    if (inicial && refsAntes.some(ref => ref.recurso_status === "recurso_enviado")) throw new TRPCError({ code: "CONFLICT", message: "Demonstrativo já enviado; revisão do vínculo necessária" });
    const alterado = Object.entries(patch).some(([key, value]) => !igual(value, atual[key as keyof typeof atual]));
    if (alterado) {
      const resultado = await tx.update(recursosGlosa).set(patch).where(and(
        eq(recursosGlosa.id, id), eq(recursosGlosa.estabelecimentoId, escopoAutorizado.estabelecimentoId!),
        eq(recursosGlosa.convenioId, escopoAutorizado.convenioId), eq(recursosGlosa.status, atual.status),
        sql`${recursosGlosa.loteId} <=> ${atual.loteId}`,
        sql`${recursosGlosa.dataEnvioRecurso} <=> ${atual.dataEnvioRecurso}`,
        sql`${recursosGlosa.protocoloRecurso} <=> ${atual.protocoloRecurso}`,
        sql`${recursosGlosa.valorRecebido} <=> ${atual.valorRecebido}`,
        sql`${recursosGlosa.valorRecuperado} <=> ${atual.valorRecuperado}`,
      ));
      if (!Array.isArray(resultado) || resultado[0]?.affectedRows !== 1) throw new Error("Escrita do recurso não confirmada por CAS");
      const [confirmado] = await tx.select().from(recursosGlosa).where(eq(recursosGlosa.id, id)).limit(1).for("update");
      if (!confirmado || Object.entries(atual).some(([key, value]) => key !== "updatedAt" && !igual(confirmado[key as keyof typeof confirmado], key in patch ? patch[key as keyof typeof patch] : value))) {
        throw new Error("Readback do recurso não confirma a escrita e suas precondições");
      }
    }
    const refsDepois = await testemunhar();
    if (JSON.stringify(refsAntes) !== JSON.stringify(refsDepois)) throw new Error("Vínculo concorrente do recurso mudou durante a atualização");
    // A propagação do estado acontece sob o mesmo lock/TX, nunca em writer id-only posterior.
    const statusProcedimento = novoStatus === "enviado" ? "recurso_enviado" :
      novoStatus === "deferido" || novoStatus === "deferido_parcial" ? "recurso_deferido" :
      novoStatus === "indeferido" ? "recurso_indeferido" : undefined;
    if (novoStatus !== atual.status && statusProcedimento && refsDepois.length === 1) {
      const [header] = await tx.execute(sql`
        UPDATE demonstrativo SET recurso_status = ${statusProcedimento}
        WHERE id = ${refsDepois[0].id} AND recurso_id = ${id}
          AND estabelecimentoId = ${atual.estabelecimentoId} AND convenio_id = ${atual.convenioId}
          AND recurso_status <=> ${refsDepois[0].recurso_status}
      `);
      if (!header || Array.isArray(header) || (header as { affectedRows?: unknown }).affectedRows !== 1) throw new Error("Propagação do recurso não confirmada");
      const confirmado = await testemunhar();
      if (confirmado.length !== 1 || confirmado[0].id !== refsDepois[0].id || confirmado[0].recurso_status !== statusProcedimento) throw new Error("Readback da propagação falhou");
    }
    if (novoStatus !== atual.status || descricaoAlteracao) {
      await tx.insert(historicoRecursos).values({ recursoId: id, userId,
        tipo: novoStatus !== atual.status ? "status_alterado" : "edicao",
        ...(novoStatus !== atual.status ? { statusAnterior: atual.status, statusNovo: novoStatus } : {}),
        descricao: descricaoAlteracao || `Status alterado de ${atual.status} para ${novoStatus}`,
      });
    }
  });
}

export async function getRecursosGlosa(
  _userId: number,
  filters?: {
    convenioId?: number;
    estabelecimentoId?: number;
    status?: string;
    prioridade?: string;
    dataInicio?: Date;
    dataFim?: Date;
    busca?: string;
  },
  page: number = 1,
  limit: number = 20
) {
  const db = await getDb();
  if (!db) return { recursos: [], total: 0 };

  // A rota valida o acesso ao estabelecimento. O criador permanece como
  // auditoria e não pode ocultar recursos dos demais usuários autorizados.
  const conditions: any[] = [];

  if (filters?.estabelecimentoId) {
    conditions.push(eq(recursosGlosa.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters?.convenioId) {
    conditions.push(eq(recursosGlosa.convenioId, filters.convenioId));
  }
  if (filters?.status) {
    conditions.push(eq(recursosGlosa.status, filters.status as any));
  }
  if (filters?.prioridade) {
    conditions.push(eq(recursosGlosa.prioridade, filters.prioridade as any));
  }
  if (filters?.dataInicio) {
    conditions.push(gte(recursosGlosa.createdAt, filters.dataInicio));
  }
  if (filters?.dataFim) {
    conditions.push(lte(recursosGlosa.createdAt, filters.dataFim));
  }
  if (filters?.busca) {
    conditions.push(
      or(
        like(recursosGlosa.codigoProcedimento, `%${filters.busca}%`),
        like(recursosGlosa.descricaoProcedimento, `%${filters.busca}%`),
        like(recursosGlosa.guiaNumero, `%${filters.busca}%`),
        like(recursosGlosa.pacienteNome, `%${filters.busca}%`),
        like(recursosGlosa.protocoloRecurso, `%${filters.busca}%`)
      )
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Contar total
  const allRecursos = await db
    .select()
    .from(recursosGlosa)
    .where(whereClause);

  const total = allRecursos.length;

  // Buscar com paginação
  const recursos = await db
    .select()
    .from(recursosGlosa)
    .where(whereClause)
    .orderBy(desc(recursosGlosa.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);

  // Enriquecer com nome do convênio
  const recursosEnriquecidos = await Promise.all(
    recursos.map(async (r) => {
      const [conv] = await db
        .select()
        .from(convenios)
        .where(eq(convenios.id, r.convenioId))
        .limit(1);
      return {
        ...r,
        convenioNome: conv?.nome || "Desconhecido",
      };
    })
  );

  return { recursos: recursosEnriquecidos, total };
}

export async function getRecursoById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const [recurso] = await db
    .select()
    .from(recursosGlosa)
    .where(eq(recursosGlosa.id, id))
    .limit(1);

  if (!recurso) return null;

  // Buscar convênio
  const [conv] = await db
    .select()
    .from(convenios)
    .where(eq(convenios.id, recurso.convenioId))
    .limit(1);

  // Buscar histórico
  const historico = await db
    .select()
    .from(historicoRecursos)
    .where(eq(historicoRecursos.recursoId, id))
    .orderBy(desc(historicoRecursos.createdAt));

  return {
    ...recurso,
    convenioNome: conv?.nome || "Desconhecido",
    historico,
  };
}

/**
 * Buscar recursos para exportação (sem paginação)
 */
export async function getRecursosParaExportacao(
  _userId: number,
  filters?: {
    convenioId?: number;
    estabelecimentoId?: number;
    status?: string;
    dataInicio?: Date;
    dataFim?: Date;
    ids?: number[];
  }
) {
  const db = await getDb();
  if (!db) return [];

  const conditions: any[] = [];

  if (filters?.convenioId) {
    conditions.push(eq(recursosGlosa.convenioId, filters.convenioId));
  }
  if (filters?.estabelecimentoId) {
    conditions.push(eq(recursosGlosa.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters?.status) {
    conditions.push(eq(recursosGlosa.status, filters.status as any));
  }
  if (filters?.dataInicio) {
    conditions.push(gte(recursosGlosa.createdAt, filters.dataInicio));
  }
  if (filters?.dataFim) {
    conditions.push(lte(recursosGlosa.createdAt, filters.dataFim));
  }
  if (filters?.ids && filters.ids.length > 0) {
    conditions.push(inArray(recursosGlosa.id, filters.ids));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const recursos = await db
    .select()
    .from(recursosGlosa)
    .where(whereClause)
    .orderBy(desc(recursosGlosa.createdAt));

  // Enriquecer com nome do convênio e estabelecimento
  const convenioIds = Array.from(new Set(recursos.map(r => r.convenioId)));
  const estabelecimentoIds = Array.from(new Set(recursos.filter(r => r.estabelecimentoId).map(r => r.estabelecimentoId!)));

  const conveniosList = convenioIds.length > 0
    ? await db.select().from(convenios).where(inArray(convenios.id, convenioIds))
    : [];
  const convenioMap = new Map(conveniosList.map(c => [c.id, c.nome]));

  const estabelecimentosList = estabelecimentoIds.length > 0
    ? await db.select().from(estabelecimentos).where(inArray(estabelecimentos.id, estabelecimentoIds))
    : [];
  const estabelecimentoMap = new Map(estabelecimentosList.map(e => [e.id, e.nome]));

  return recursos.map(r => ({
    ...r,
    convenioNome: convenioMap.get(r.convenioId) || "Desconhecido",
    estabelecimentoNome: r.estabelecimentoId ? estabelecimentoMap.get(r.estabelecimentoId) || "N/A" : "N/A",
  }));
}

export async function deleteRecursoGlosa(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Deletar histórico primeiro
  await db.delete(historicoRecursos).where(eq(historicoRecursos.recursoId, id));
  // Deletar recurso
  await db.delete(recursosGlosa).where(eq(recursosGlosa.id, id));
}

export async function addHistoricoRecurso(historico: InsertHistoricoRecurso) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.insert(historicoRecursos).values(historico);
}

export async function getEstatisticasRecursos(_userId: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return null;

  const conditions: any[] = [];
  if (estabelecimentoId) {
    conditions.push(eq(recursosGlosa.estabelecimentoId, estabelecimentoId));
  }

  const recursos = await db
    .select()
    .from(recursosGlosa)
    .where(conditions.length > 0 ? and(...conditions) : undefined);

  const stats = {
    total: recursos.length,
    porStatus: {} as { [key: string]: number },
    valorTotalGlosado: 0,
    valorRecuperado: 0,
    taxaRecuperacao: 0,
    pendentes: 0,
    emAnalise: 0,
    deferidos: 0,
    indeferidos: 0,
  };

  for (const r of recursos) {
    stats.porStatus[r.status] = (stats.porStatus[r.status] || 0) + 1;
    stats.valorTotalGlosado += parseFloat(r.valorGlosado || "0");
    stats.valorRecuperado += parseFloat(r.valorRecuperado || "0");

    if (r.status === "pendente_envio" || r.status === "rascunho") {
      stats.pendentes++;
    } else if (r.status === "enviado" || r.status === "em_analise") {
      stats.emAnalise++;
    } else if (r.status === "deferido" || r.status === "deferido_parcial") {
      stats.deferidos++;
    } else if (r.status === "indeferido") {
      stats.indeferidos++;
    }
  }

  if (stats.valorTotalGlosado > 0) {
    stats.taxaRecuperacao = (stats.valorRecuperado / stats.valorTotalGlosado) * 100;
  }

  return stats;
}


// ============ CONCILIAÇÃO AUTOMÁTICA FUNCTIONS ============

export interface ItemConciliacao {
  guiaNumero: string;
  numeroLote: string;
  sequencialTransacao: string; // Para identificar Alta Administrativa
  protocoloTISS: string; // Para arquivos Excel da Unimed
  dataExecucao: string;
  codigo: string;
  descricao: string;
  pacienteNome: string;
  valorFaturado: number;
  valorPago: number;
  valorGlosado: number;
  motivoGlosa: string;
  status: "ok" | "divergente" | "glosado" | "nao_encontrado" | "nao_recebido";
  arquivoId?: number | null; // Para fallback de agrupamento
}

export interface ResumoConciliacao {
  convenioId: number;
  convenioNome: string;
  totalEnviados: number;
  totalRetornados: number;
  totalConciliados: number;
  totalDivergentes: number;
  totalGlosados: number;
  totalNaoRecebidos: number;
  valorTotalFaturado: number;
  valorTotalPago: number;
  valorTotalGlosado: number;
  valorTotalNaoRecebido: number;
  percentualGlosa: number;
}

export async function getConciliacaoPorConvenio(filters: {
  convenioId: number;
  userId: number;
  estabelecimentoId?: number;
  dataInicio?: Date;
  dataFim?: Date;
  mesReferencia?: number; // 1-12
  anoReferencia?: number; // ex: 2025
  pagina?: number;
  itensPorPagina?: number;
}): Promise<{ itens: ItemConciliacao[]; resumo: ResumoConciliacao | null; total: number }> {
  const db = await getDb();
  if (!db) return { itens: [], resumo: null, total: 0 };

  // Buscar convênio
  const [convenio] = await db
    .select()
    .from(convenios)
    .where(eq(convenios.id, filters.convenioId))
    .limit(1);

  if (!convenio) return { itens: [], resumo: null, total: 0 };

  // Buscar regras de conciliação configuradas para este convênio
  const regra = await getRegraConciliacaoPorConvenio(filters.convenioId);

  // Buscar arquivos enviados (XMLs)
  const arquivosEnviadosConditions: any[] = [
    eq(arquivos.convenioId, filters.convenioId),
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
  ];

  // Filtrar por estabelecimento se informado
  if (filters.estabelecimentoId) {
    arquivosEnviadosConditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  if (filters.dataInicio) {
    arquivosEnviadosConditions.push(gte(arquivos.createdAt, filters.dataInicio));
  }
  if (filters.dataFim) {
    arquivosEnviadosConditions.push(lte(arquivos.createdAt, filters.dataFim));
  }
  // Filtrar por mês/ano de referência do arquivo (informado no upload)
  if (filters.mesReferencia && filters.anoReferencia) {
    arquivosEnviadosConditions.push(
      sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia} AND YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`
    );
  } else if (filters.anoReferencia) {
    arquivosEnviadosConditions.push(
      sql`YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`
    );
  } else if (filters.mesReferencia) {
    arquivosEnviadosConditions.push(
      sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia}`
    );
  }

  const arquivosEnviados = await db
    .select()
    .from(arquivos)
    .where(and(...arquivosEnviadosConditions));

  // Buscar arquivos retornados (Excel)
  const arquivosRetornadosConditions: any[] = [
    eq(arquivos.convenioId, filters.convenioId),
    eq(arquivos.direcao, "retornado"),
    eq(arquivos.status, "processado"),
  ];

  // Filtrar por estabelecimento se informado
  if (filters.estabelecimentoId) {
    arquivosRetornadosConditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  if (filters.dataInicio) {
    arquivosRetornadosConditions.push(gte(arquivos.createdAt, filters.dataInicio));
  }
  if (filters.dataFim) {
    arquivosRetornadosConditions.push(lte(arquivos.createdAt, filters.dataFim));
  }
  // Filtrar por mês/ano de referência do arquivo (informado no upload)
  if (filters.mesReferencia && filters.anoReferencia) {
    arquivosRetornadosConditions.push(
      sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia} AND YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`
    );
  } else if (filters.anoReferencia) {
    arquivosRetornadosConditions.push(
      sql`YEAR(${arquivos.dataReferencia}) = ${filters.anoReferencia}`
    );
  } else if (filters.mesReferencia) {
    arquivosRetornadosConditions.push(
      sql`MONTH(${arquivos.dataReferencia}) = ${filters.mesReferencia}`
    );
  }

  const arquivosRetornados = await db
    .select()
    .from(arquivos)
    .where(and(...arquivosRetornadosConditions));

  // Buscar itens faturados (enviados) - OTIMIZADO: query única com IN
  const arquivosEnviadosIds = arquivosEnviados.map(a => a.id);
  const procedimentosEnviados = arquivosEnviadosIds.length > 0
    ? await db
        .select()
        .from(faturamentoTiss)
        .where(inArray(faturamentoTiss.arquivoId, arquivosEnviadosIds))
    : [];

  // Buscar itens demonstrativo (retornados) - OTIMIZADO: query única com IN
  const arquivosRetornadosIds = arquivosRetornados.map(a => a.id);
  const procedimentosRetornados = arquivosRetornadosIds.length > 0
    ? await db
        .select()
        .from(demonstrativo)
        .where(inArray(demonstrativo.arquivoId, arquivosRetornadosIds))
    : [];

  // Criar mapa de procedimentos retornados por chave composta
  // Chave: GUIA + LOTE + CÓDIGO + QUANTIDADE + DATA
  const retornadosMap = new Map<string, any[]>();

  // Função para gerar chave composta (suporta campos de faturamentoTiss e demonstrativo)
  const gerarChaveComposta = (proc: any): string => {
    const guia = (proc.numeroGuiaPrestador || proc.numeroGuia || proc.guiaNumero || "").toString().toLowerCase().trim();
    const lote = (proc.numeroLote || proc.lotePrestador || "").toString().toLowerCase().trim();
    const codigo = (proc.codigoItem || proc.codigo || "").toString().toLowerCase().trim();
    const quantidade = (proc.quantidade || 1).toString();
    // Normalizar data para formato YYYY-MM-DD
    let dataStr = "";
    if (proc.dataExecucao) {
      const data = new Date(proc.dataExecucao);
      if (!isNaN(data.getTime())) {
        dataStr = data.toISOString().split('T')[0];
      }
    }
    return `${guia}|${lote}|${codigo}|${quantidade}|${dataStr}`;
  };

  // Função para gerar chave simplificada (fallback sem lote e data)
  const gerarChaveSimplificada = (proc: any): string => {
    const guia = (proc.numeroGuiaPrestador || proc.numeroGuia || proc.guiaNumero || "").toString().toLowerCase().trim();
    const codigo = (proc.codigoItem || proc.codigo || "").toString().toLowerCase().trim();
    const quantidade = (proc.quantidade || 1).toString();
    return `${guia}|${codigo}|${quantidade}`;
  };

  // Mapa adicional para busca simplificada (fallback) - OTIMIZAÇÃO: evita iteração O(n²)
  const retornadosMapSimplificado = new Map<string, any[]>();

  for (const proc of procedimentosRetornados) {
    const chave = gerarChaveComposta(proc);
    const chaveSimples = gerarChaveSimplificada(proc);

    if (!retornadosMap.has(chave)) {
      retornadosMap.set(chave, []);
    }
    retornadosMap.get(chave)!.push(proc);

    // Também indexar pela chave simplificada
    if (!retornadosMapSimplificado.has(chaveSimples)) {
      retornadosMapSimplificado.set(chaveSimples, []);
    }
    retornadosMapSimplificado.get(chaveSimples)!.push(proc);
  }

  // Protocolo TISS agora vem diretamente do campo demonstrativo.protocolo

  // Processar conciliação
  const itensConciliados: ItemConciliacao[] = [];
  const chavesProcessadas = new Set<string>();

  let totalEnviados = 0;
  let totalConciliados = 0;
  let totalDivergentes = 0;
  let totalGlosados = 0;
  let totalNaoRecebidos = 0;
  let valorTotalFaturado = 0;
  let valorTotalPago = 0;
  let valorTotalGlosado = 0;
  let valorTotalNaoRecebido = 0;

  for (const env of procedimentosEnviados) {
    // Usar chave composta para buscar correspondência exata
    const chaveComposta = gerarChaveComposta(env);
    const chaveSimplificada = gerarChaveSimplificada(env);

    // Primeiro tenta buscar pela chave composta (mais precisa)
    let retornados = retornadosMap.get(chaveComposta) || [];
    let chaveUsada = chaveComposta;

    // Se não encontrou, tenta pela chave simplificada (fallback) - OTIMIZADO: lookup O(1)
    if (retornados.length === 0) {
      const procsSimplificados = retornadosMapSimplificado.get(chaveSimplificada) || [];
      if (procsSimplificados.length > 0) {
        // Encontrou correspondência - verificar se os valores batem
        const valorEnv = parseFloat(env.valorFaturado || "0");
        for (const proc of procsSimplificados) {
          const valorRet = parseFloat(proc.valorPago || "0");
          if (Math.abs(valorEnv - valorRet) < 0.01) {
            retornados = [proc];
            chaveUsada = gerarChaveComposta(proc);
            break;
          }
        }
        // Se não encontrou por valor, pega o primeiro
        if (retornados.length === 0 && procsSimplificados.length > 0) {
          retornados = [procsSimplificados[0]];
          chaveUsada = gerarChaveComposta(procsSimplificados[0]);
        }
      }
    }

    chavesProcessadas.add(chaveUsada);
    totalEnviados++;

    const valorEnviado = parseFloat(env.valorFaturado || "0");
    valorTotalFaturado += valorEnviado;

    if (retornados.length === 0) {
      // Não encontrado no retorno - usar regra configurada ou fallback para Bradesco
      const comportamento = regra?.itensNaoEncontrados ||
        (convenio.nome.toLowerCase().includes("bradesco") ? "pago" : "glosado");

      if (comportamento === "pago") {
        // Itens não encontrados são considerados pagos
        itensConciliados.push({
          guiaNumero: env.numeroGuiaPrestador || "",
          numeroLote: env.numeroLote || "",
          sequencialTransacao: env.sequencialTransacao || "",
          protocoloTISS: "",
          dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: env.codigoItem || "",
          descricao: env.descricaoItem || "",
          pacienteNome: env.carteiraBeneficiario || "",
          valorFaturado: valorEnviado,
          valorPago: valorEnviado,
          valorGlosado: 0,
          motivoGlosa: "",
          status: "ok",
          arquivoId: env.arquivoId,
        });
        totalConciliados++;
        valorTotalPago += valorEnviado;
      } else if (comportamento === "divergente") {
        // Marcar para análise manual
        itensConciliados.push({
          guiaNumero: env.numeroGuiaPrestador || "",
          numeroLote: env.numeroLote || "",
          sequencialTransacao: env.sequencialTransacao || "",
          protocoloTISS: "",
          dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: env.codigoItem || "",
          descricao: env.descricaoItem || "",
          pacienteNome: env.carteiraBeneficiario || "",
          valorFaturado: valorEnviado,
          valorPago: 0,
          valorGlosado: 0,
          motivoGlosa: "Procedimento não encontrado - requer análise",
          status: "divergente",
          arquivoId: env.arquivoId,
        });
        totalDivergentes++;
      } else {
        // Não recebido (padrão) - NÃO é glosa, apenas não foi processado ainda
        itensConciliados.push({
          guiaNumero: env.numeroGuiaPrestador || "",
          numeroLote: env.numeroLote || "",
          sequencialTransacao: env.sequencialTransacao || "",
          protocoloTISS: "",
          dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: env.codigoItem || "",
          descricao: env.descricaoItem || "",
          pacienteNome: env.carteiraBeneficiario || "",
          valorFaturado: valorEnviado,
          valorPago: 0,
          valorGlosado: 0,
          motivoGlosa: "Aguardando retorno do convênio",
          status: "nao_recebido",
          arquivoId: env.arquivoId,
        });
        totalNaoRecebidos++;
        valorTotalNaoRecebido += valorEnviado;
      }
    } else {
      // Encontrado - comparar valores
      const ret = retornados[0];
      const valorRetornado = parseFloat(ret.valorPago || "0");

      // Extrair motivo de glosa e valor glosado do demonstrativo
      let motivoGlosa = ret.codigoGlosa || "";
      let valorGlosadoExplicito = parseFloat(ret.valorGlosa || "0") || 0;

      // Verificar se o convênio é Bradesco ou similar (retorno só lista glosas)
      const isBradescoStyle = convenio.nome.toLowerCase().includes("bradesco") ||
                              regra?.formatoRetorno === "excel_glosas";

      // Para Bradesco: se item aparece no XML com valorGlosado > 0 = glosado, senão = pago
      // Para outros: comparar valores normalmente
      if (isBradescoStyle && valorGlosadoExplicito > 0) {
        // Item com glosa explícita no retorno
        const valorPago = valorEnviado - valorGlosadoExplicito;
        valorTotalPago += valorPago;
        valorTotalGlosado += valorGlosadoExplicito;

        itensConciliados.push({
          guiaNumero: env.numeroGuiaPrestador || "",
          numeroLote: env.numeroLote || "",
          sequencialTransacao: env.sequencialTransacao || "",
          protocoloTISS: ret.protocolo || "",
          dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: env.codigoItem || "",
          descricao: env.descricaoItem || "",
          pacienteNome: ret.nomeBeneficiario || env.carteiraBeneficiario || "",
          valorFaturado: valorEnviado,
          valorPago: valorPago,
          valorGlosado: valorGlosadoExplicito,
          motivoGlosa: motivoGlosa || "Glosa identificada no retorno",
          status: "glosado",
          arquivoId: env.arquivoId,
        });
        totalGlosados++;
      } else if (isBradescoStyle && valorGlosadoExplicito === 0) {
        // Item aparece no retorno sem glosa = pago integralmente
        valorTotalPago += valorEnviado;

        itensConciliados.push({
          guiaNumero: env.numeroGuiaPrestador || "",
          numeroLote: env.numeroLote || "",
          sequencialTransacao: env.sequencialTransacao || "",
          protocoloTISS: ret.protocolo || "",
          dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: env.codigoItem || "",
          descricao: env.descricaoItem || "",
          pacienteNome: ret.nomeBeneficiario || env.carteiraBeneficiario || "",
          valorFaturado: valorEnviado,
          valorPago: valorEnviado,
          valorGlosado: 0,
          motivoGlosa: "",
          status: "ok",
          arquivoId: env.arquivoId,
        });
        totalConciliados++;
      } else {
        // Lógica padrão: comparar valores
        const diferenca = valorEnviado - valorRetornado;
        valorTotalPago += valorRetornado;

        if (Math.abs(diferenca) < 0.01) {
          // Valores iguais - OK
          itensConciliados.push({
            guiaNumero: env.numeroGuiaPrestador || "",
            numeroLote: env.numeroLote || "",
            sequencialTransacao: env.sequencialTransacao || "",
            protocoloTISS: ret.protocolo || "",
            dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
            codigo: env.codigoItem || "",
            descricao: env.descricaoItem || "",
            pacienteNome: ret.nomeBeneficiario || env.carteiraBeneficiario || "",
            valorFaturado: valorEnviado,
            valorPago: valorRetornado,
            valorGlosado: 0,
            motivoGlosa: "",
            status: "ok",
            arquivoId: env.arquivoId,
          });
          totalConciliados++;
        } else if (diferenca > 0) {
          // Glosa parcial
          itensConciliados.push({
            guiaNumero: env.numeroGuiaPrestador || "",
            numeroLote: env.numeroLote || "",
            sequencialTransacao: env.sequencialTransacao || "",
            protocoloTISS: ret.protocolo || "",
            dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
            codigo: env.codigoItem || "",
            descricao: env.descricaoItem || "",
            pacienteNome: ret.nomeBeneficiario || env.carteiraBeneficiario || "",
            valorFaturado: valorEnviado,
            valorPago: valorRetornado,
            valorGlosado: diferenca,
            motivoGlosa: motivoGlosa || "Valor divergente",
            status: "glosado",
            arquivoId: env.arquivoId,
          });
          totalGlosados++;
          valorTotalGlosado += diferenca;
        } else {
          // Valor retornado maior que enviado (divergência)
          itensConciliados.push({
            guiaNumero: env.numeroGuiaPrestador || "",
            numeroLote: env.numeroLote || "",
            sequencialTransacao: env.sequencialTransacao || "",
            protocoloTISS: ret.protocolo || "",
            dataExecucao: env.dataExecucao ? new Date(env.dataExecucao).toLocaleDateString("pt-BR") : "",
            codigo: env.codigoItem || "",
            descricao: env.descricaoItem || "",
            pacienteNome: ret.nomeBeneficiario || env.carteiraBeneficiario || "",
            valorFaturado: valorEnviado,
            valorPago: valorRetornado,
            valorGlosado: 0,
            motivoGlosa: motivoGlosa || "",
            status: "divergente",
            arquivoId: env.arquivoId,
          });
          totalDivergentes++;
        }
      }
    }
  }

  // Adicionar itens extras do retorno (não enviados)
  for (const [chave, itens] of Array.from(retornadosMap.entries())) {
    if (!chavesProcessadas.has(chave)) {
      for (const ret of itens) {
        const valorRetornado = parseFloat(ret.valorPago || "0");
        valorTotalPago += valorRetornado;

        itensConciliados.push({
          guiaNumero: ret.numeroGuia || "",
          numeroLote: ret.lotePrestador || "",
          sequencialTransacao: "",
          protocoloTISS: ret.protocolo || "",
          dataExecucao: ret.dataExecucao ? new Date(ret.dataExecucao).toLocaleDateString("pt-BR") : "",
          codigo: ret.codigoItem || "",
          descricao: ret.descricaoItem || "",
          pacienteNome: ret.nomeBeneficiario || "",
          valorFaturado: 0,
          valorPago: valorRetornado,
          valorGlosado: 0,
          motivoGlosa: "Procedimento extra no retorno",
          status: "divergente",
          arquivoId: ret.arquivoId,
        });
        totalDivergentes++;
      }
    }
  }

  // Ordenar por guia e data
  itensConciliados.sort((a, b) => {
    if (a.guiaNumero !== b.guiaNumero) {
      return a.guiaNumero.localeCompare(b.guiaNumero);
    }
    return a.dataExecucao.localeCompare(b.dataExecucao);
  });

  const resumo: ResumoConciliacao = {
    convenioId: convenio.id,
    convenioNome: convenio.nome,
    totalEnviados,
    totalRetornados: procedimentosRetornados.length,
    totalConciliados,
    totalDivergentes,
    totalGlosados,
    totalNaoRecebidos,
    valorTotalFaturado,
    valorTotalPago,
    valorTotalGlosado,
    valorTotalNaoRecebido,
    percentualGlosa: valorTotalFaturado > 0 ? (valorTotalGlosado / valorTotalFaturado) * 100 : 0,
  };

  // Aplicar paginação
  const total = itensConciliados.length;
  const pagina = filters.pagina || 1;
  const itensPorPagina = filters.itensPorPagina || 100;
  const inicio = (pagina - 1) * itensPorPagina;
  const fim = inicio + itensPorPagina;
  const itensPaginados = itensConciliados.slice(inicio, fim);

  return { itens: itensPaginados, resumo, total };
}

// Interface para conta agrupada na conciliação
export interface ContaConciliacao {
  chave: string; // Chave composta para identificação única
  guiaNumero: string;
  numeroLote: string;
  sequencialTransacao: string; // Para identificar Alta Administrativa
  protocoloTISS: string; // Para arquivos Excel da Unimed
  pacienteNome: string;
  dataExecucao: string;
  valorTotalFaturado: number;
  valorTotalRecebido: number;
  valorTotalGlosado: number;
  status: "ok" | "glosado" | "nao_encontrado" | "parcial";
  totalItens: number;
  isAltaAdministrativa: boolean; // Indica se a guia tem múltiplas transações
  itens: ItemConciliacao[];
}

// Função auxiliar para gerar chave composta de agrupamento
// Lógica:
// 1. XML: agrupa por guiaNumero + numeroLote (para separar Altas Administrativas)
// 2. Demonstrativo (sem lote): agrupa por guiaNumero + protocoloTISS
// Cada lote do XML e cada Protocolo TISS do Demonstrativo gera uma conta separada
function gerarChaveAgrupamento(item: ItemConciliacao): string {
  // Validação dos campos
  const loteValido = item.numeroLote &&
    item.numeroLote !== 'null' &&
    item.numeroLote !== 'undefined' &&
    item.numeroLote !== '-' &&
    String(item.numeroLote).trim() !== '';

  const protocoloValido = item.protocoloTISS &&
    String(item.protocoloTISS).trim() !== '' &&
    item.protocoloTISS !== 'null' &&
    item.protocoloTISS !== '-';

  const guia = item.guiaNumero || 'sem_guia';
  // Normalizar nome do paciente para evitar duplicações por diferenças de case/espaços
  const paciente = (item.pacienteNome || '').trim().toLowerCase().replace(/\s+/g, '_');

  // Lógica de agrupamento para tela principal:
  // 1. Se tiver lote válido (XML): agrupa por guia + lote
  // 2. Se tiver protocolo válido (Demonstrativo): agrupa por guia + protocolo
  // Isso garante que cada Alta Administrativa (lote) e cada Demonstrativo (protocolo) seja uma conta separada

  // Se tiver lote válido (XML)
  if (loteValido) {
    return `${guia}_lote_${item.numeroLote}`;
  }
  // Se tiver protocolo válido (Demonstrativo)
  else if (protocoloValido) {
    return `${guia}_protocolo_${item.protocoloTISS}`;
  }
  // Fallback: agrupa por guia + paciente + arquivoId
  else if (item.arquivoId) {
    return `${guia}_${paciente}_arquivo_${item.arquivoId}`;
  }
  // Último fallback: apenas guia + paciente
  else {
    return `${guia}_${paciente}`;
  }
}

// Função para agrupar conciliação por conta usando chave composta
// Separa corretamente casos de Alta Administrativa (mesma guia, múltiplas transações)
export async function getConciliacaoAgrupadaPorConta(filters: {
  convenioId: number;
  userId: number;
  estabelecimentoId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  pagina?: number;
  itensPorPagina?: number;
}): Promise<{ contas: ContaConciliacao[]; resumo: ResumoConciliacao | null; total: number }> {
  // Buscar todos os itens da conciliação
  const resultado = await getConciliacaoPorConvenio({
    ...filters,
    pagina: 1,
    itensPorPagina: 50000, // Buscar todos para agrupar
  });

  // Se não houver resumo, retornar vazio
  if (!resultado.resumo) {
    return { contas: [], resumo: null, total: 0 };
  }

  // Agrupar por chave composta (guiaNumero + numeroLote + sequencialTransacao ou protocoloTISS)
  const contasMap = new Map<string, ContaConciliacao>();
  // Mapa auxiliar para contar quantas transações cada guia tem (para identificar Alta Administrativa)
  const guiaTransacoes = new Map<string, Set<string>>();

  for (const item of resultado.itens) {
    const chave = gerarChaveAgrupamento(item);
    const guia = item.guiaNumero || 'SEM_GUIA';

    // Rastrear transações por guia para identificar Alta Administrativa
    if (!guiaTransacoes.has(guia)) {
      guiaTransacoes.set(guia, new Set());
    }
    guiaTransacoes.get(guia)!.add(chave);

    if (!contasMap.has(chave)) {
      contasMap.set(chave, {
        chave,
        guiaNumero: item.guiaNumero,
        numeroLote: item.numeroLote,
        sequencialTransacao: item.sequencialTransacao || '-',
        protocoloTISS: item.protocoloTISS || '-',
        pacienteNome: item.pacienteNome,
        dataExecucao: item.dataExecucao,
        valorTotalFaturado: 0,
        valorTotalRecebido: 0,
        valorTotalGlosado: 0,
        status: "ok",
        totalItens: 0,
        isAltaAdministrativa: false, // Será atualizado depois
        itens: [],
      });
    }

    const conta = contasMap.get(chave)!;
    conta.valorTotalFaturado += item.valorFaturado;
    conta.valorTotalRecebido += item.valorPago;
    conta.valorTotalGlosado += item.valorGlosado;
    conta.totalItens++;
    conta.itens.push(item);

    // Atualizar status da conta
    if (item.status === "nao_recebido") {
      if (conta.status === "ok") {
        conta.status = "nao_encontrado";
      }
    } else if (item.status === "glosado") {
      if (conta.status === "ok" || conta.status === "nao_encontrado") {
        conta.status = "glosado";
      }
    } else if (item.status === "divergente") {
      if (conta.status === "ok") {
        conta.status = "parcial";
      }
    }
  }

  // Marcar contas como Alta Administrativa se a guia tiver múltiplas transações
  for (const conta of Array.from(contasMap.values())) {
    const guia = conta.guiaNumero || 'SEM_GUIA';
    const transacoes = guiaTransacoes.get(guia);
    if (transacoes && transacoes.size > 1) {
      conta.isAltaAdministrativa = true;
    }
  }

  // Converter para array e ordenar
  const contasArray = Array.from(contasMap.values());
  contasArray.sort((a, b) => {
    // Ordenar por status (glosado primeiro, depois não encontrado, depois ok)
    const statusOrder = { glosado: 0, nao_encontrado: 1, parcial: 2, ok: 3 };
    if (statusOrder[a.status] !== statusOrder[b.status]) {
      return statusOrder[a.status] - statusOrder[b.status];
    }
    return a.guiaNumero.localeCompare(b.guiaNumero);
  });

  // Aplicar paginação
  const total = contasArray.length;
  const pagina = filters.pagina || 1;
  const itensPorPagina = filters.itensPorPagina || 50;
  const inicio = (pagina - 1) * itensPorPagina;
  const fim = inicio + itensPorPagina;
  const contasPaginadas = contasArray.slice(inicio, fim);

  return { contas: contasPaginadas, resumo: resultado.resumo, total };
}

// Função para buscar itens não recebidos (pendentes de pagamento)
export async function getItensNaoRecebidos(filters: {
  convenioId?: number;
  userId: number;
  estabelecimentoId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  pagina?: number;
  itensPorPagina?: number;
}): Promise<{ itens: ItemConciliacao[]; resumo: { totalItens: number; valorTotal: number; porConvenio: { convenioId: number; convenioNome: string; totalItens: number; valorTotal: number }[] }; total: number }> {
  const db = await getDb();
  if (!db) return { itens: [], resumo: { totalItens: 0, valorTotal: 0, porConvenio: [] }, total: 0 };

  // Buscar todos os convênios do usuário
  const conveniosConditions: any[] = [];
  if (filters.convenioId) {
    conveniosConditions.push(eq(convenios.id, filters.convenioId));
  }

  const listaConvenios = await db.select().from(convenios).where(conveniosConditions.length > 0 ? and(...conveniosConditions) : undefined);

  const todosItensNaoRecebidos: ItemConciliacao[] = [];
  const porConvenio: { convenioId: number; convenioNome: string; totalItens: number; valorTotal: number }[] = [];

  for (const convenio of listaConvenios) {
    // Buscar conciliação para cada convênio
    const resultado = await getConciliacaoPorConvenio({
      convenioId: convenio.id,
      userId: filters.userId,
      estabelecimentoId: filters.estabelecimentoId,
      mesReferencia: filters.mesReferencia,
      anoReferencia: filters.anoReferencia,
      pagina: 1,
      itensPorPagina: 10000, // Buscar todos para filtrar
    });

    // Filtrar apenas itens não recebidos
    const itensNaoRecebidos = resultado.itens.filter(item => item.status === "nao_recebido");

    if (itensNaoRecebidos.length > 0) {
      const valorTotalConvenio = itensNaoRecebidos.reduce((acc, item) => acc + item.valorFaturado, 0);
      porConvenio.push({
        convenioId: convenio.id,
        convenioNome: convenio.nome,
        totalItens: itensNaoRecebidos.length,
        valorTotal: valorTotalConvenio,
      });
      todosItensNaoRecebidos.push(...itensNaoRecebidos);
    }
  }

  // Ordenar por valor faturado (maior primeiro)
  todosItensNaoRecebidos.sort((a, b) => b.valorFaturado - a.valorFaturado);

  // Calcular totais
  const totalItens = todosItensNaoRecebidos.length;
  const valorTotal = todosItensNaoRecebidos.reduce((acc, item) => acc + item.valorFaturado, 0);

  // Aplicar paginação
  const pagina = filters.pagina || 1;
  const itensPorPagina = filters.itensPorPagina || 50;
  const inicio = (pagina - 1) * itensPorPagina;
  const fim = inicio + itensPorPagina;
  const itensPaginados = todosItensNaoRecebidos.slice(inicio, fim);

  return {
    itens: itensPaginados,
    resumo: {
      totalItens,
      valorTotal,
      porConvenio,
    },
    total: totalItens,
  };
}

export async function getResumoConciliacao(filters: {
  convenioId?: number;
  userId: number;
  estabelecimentoId?: number;
}): Promise<ResumoConciliacao[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar convênios
  let convList;
  if (filters.convenioId) {
    convList = await db
      .select()
      .from(convenios)
      .where(eq(convenios.id, filters.convenioId));
  } else {
    convList = await db
      .select()
      .from(convenios)
      .where(eq(convenios.ativo, "sim"));
  }

  const resultado: ResumoConciliacao[] = [];

  for (const conv of convList) {
    const { resumo } = await getConciliacaoPorConvenio({
      convenioId: conv.id,
      userId: filters.userId,
      estabelecimentoId: filters.estabelecimentoId,
    });

    if (resumo && (resumo.totalEnviados > 0 || resumo.totalRetornados > 0)) {
      resultado.push(resumo);
    }
  }

  return resultado.sort((a, b) => b.valorTotalFaturado - a.valorTotalFaturado);
}


// ============ TENDÊNCIAS DE GLOSA FUNCTIONS ============

export interface TendenciaMensal {
  mes: string;
  ano: number;
  mesAno: string;
  valorFaturado: number;
  valorPago: number;
  valorGlosado: number;
  percentualGlosa: number;
  quantidadeEnviados: number;
  quantidadeGlosados: number;
}

export interface TendenciaConvenio {
  convenioId: number;
  convenioNome: string;
  tendencias: TendenciaMensal[];
  totalFaturado: number;
  totalGlosado: number;
  mediaPercentualGlosa: number;
  tendenciaGlosa: "aumentando" | "diminuindo" | "estavel";
}

const MESES_PT = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

export async function getTendenciasGlosa(filters: {
  userId: number;
  convenioId?: number;
  estabelecimentoId?: number;
  meses?: number;
}): Promise<TendenciaConvenio[]> {
  const db = await getDb();
  if (!db) return [];

  const numMeses = filters.meses || 6;
  const dataLimite = new Date();
  dataLimite.setMonth(dataLimite.getMonth() - numMeses);

  // Buscar convênios
  let convList;
  if (filters.convenioId) {
    convList = await db
      .select()
      .from(convenios)
      .where(eq(convenios.id, filters.convenioId));
  } else {
    convList = await db
      .select()
      .from(convenios)
      .where(eq(convenios.ativo, "sim"));
  }

  const resultado: TendenciaConvenio[] = [];

  for (const conv of convList) {
    // Condições base para arquivos enviados
    const condEnviados: any[] = [
      eq(arquivos.convenioId, conv.id),
      eq(arquivos.direcao, "enviado"),
      eq(arquivos.status, "processado"),
      gte(arquivos.createdAt, dataLimite)
    ];
    if (filters.estabelecimentoId) {
      condEnviados.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
    }

    // Buscar arquivos enviados do convênio nos últimos X meses
    const arquivosEnviados = await db
      .select()
      .from(arquivos)
      .where(and(...condEnviados));

    // Condições base para arquivos retornados
    const condRetornados: any[] = [
      eq(arquivos.convenioId, conv.id),
      eq(arquivos.direcao, "retornado"),
      eq(arquivos.status, "processado"),
      gte(arquivos.createdAt, dataLimite)
    ];
    if (filters.estabelecimentoId) {
      condRetornados.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
    }

    // Buscar arquivos retornados do convênio nos últimos X meses
    const arquivosRetornados = await db
      .select()
      .from(arquivos)
      .where(and(...condRetornados));

    // Agrupar procedimentos por mês
    const dadosPorMes: { [key: string]: TendenciaMensal } = {};

    // Inicializar os últimos X meses
    for (let i = 0; i < numMeses; i++) {
      const data = new Date();
      data.setMonth(data.getMonth() - i);
      const mes = data.getMonth();
      const ano = data.getFullYear();
      const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

      dadosPorMes[chave] = {
        mes: MESES_PT[mes],
        ano,
        mesAno: `${MESES_PT[mes].substring(0, 3)}/${ano}`,
        valorFaturado: 0,
        valorPago: 0,
        valorGlosado: 0,
        percentualGlosa: 0,
        quantidadeEnviados: 0,
        quantidadeGlosados: 0,
      };
    }

    // Processar procedimentos enviados
    for (const arq of arquivosEnviados) {
      const procs = await db
        .select()
        .from(demonstrativo)
        .where(eq(demonstrativo.arquivoId, arq.id));

      for (const proc of procs) {
        const dataProc = proc.dataExecucao || arq.createdAt;
        if (!dataProc) continue;

        const data = new Date(dataProc);
        const mes = data.getMonth();
        const ano = data.getFullYear();
        const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

        if (dadosPorMes[chave]) {
          dadosPorMes[chave].valorFaturado += parseFloat(proc.valorPago || "0");
          dadosPorMes[chave].quantidadeEnviados++;
        }
      }
    }

    // Processar procedimentos retornados
    for (const arq of arquivosRetornados) {
      const procs = await db
        .select()
        .from(demonstrativo)
        .where(eq(demonstrativo.arquivoId, arq.id));

      for (const proc of procs) {
        const dataProc = proc.dataExecucao || arq.createdAt;
        if (!dataProc) continue;

        const data = new Date(dataProc);
        const mes = data.getMonth();
        const ano = data.getFullYear();
        const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

        if (dadosPorMes[chave]) {
          dadosPorMes[chave].valorPago += parseFloat(proc.valorPago || "0");
        }
      }
    }

    // Calcular glosas e percentuais
    let totalFaturado = 0;
    let totalGlosado = 0;
    const tendencias: TendenciaMensal[] = [];

    for (const chave of Object.keys(dadosPorMes).sort()) {
      const dados = dadosPorMes[chave];

      // Calcular glosa como diferença entre faturado e pago
      dados.valorGlosado = Math.max(0, dados.valorFaturado - dados.valorPago);
      dados.percentualGlosa = dados.valorFaturado > 0
        ? (dados.valorGlosado / dados.valorFaturado) * 100
        : 0;
      dados.quantidadeGlosados = dados.valorGlosado > 0 ? 1 : 0;

      totalFaturado += dados.valorFaturado;
      totalGlosado += dados.valorGlosado;

      tendencias.push(dados);
    }

    // Determinar tendência (comparando últimos 3 meses com 3 meses anteriores)
    let tendenciaGlosa: "aumentando" | "diminuindo" | "estavel" = "estavel";
    if (tendencias.length >= 4) {
      const metade = Math.floor(tendencias.length / 2);
      const primeiraParte = tendencias.slice(0, metade);
      const segundaParte = tendencias.slice(metade);

      const mediaPrimeira = primeiraParte.reduce((acc, t) => acc + t.percentualGlosa, 0) / primeiraParte.length;
      const mediaSegunda = segundaParte.reduce((acc, t) => acc + t.percentualGlosa, 0) / segundaParte.length;

      if (mediaSegunda > mediaPrimeira * 1.1) {
        tendenciaGlosa = "aumentando";
      } else if (mediaSegunda < mediaPrimeira * 0.9) {
        tendenciaGlosa = "diminuindo";
      }
    }

    // Só adicionar se tiver dados
    if (totalFaturado > 0 || totalGlosado > 0) {
      resultado.push({
        convenioId: conv.id,
        convenioNome: conv.nome,
        tendencias,
        totalFaturado,
        totalGlosado,
        mediaPercentualGlosa: totalFaturado > 0 ? (totalGlosado / totalFaturado) * 100 : 0,
        tendenciaGlosa,
      });
    }
  }

  return resultado.sort((a, b) => b.totalGlosado - a.totalGlosado);
}

export async function getTendenciaGeral(filters: {
  userId: number;
  estabelecimentoId?: number;
  meses?: number;
}): Promise<TendenciaMensal[]> {
  const db = await getDb();
  if (!db) return [];

  const numMeses = filters.meses || 6;
  const dataLimite = new Date();
  dataLimite.setMonth(dataLimite.getMonth() - numMeses);

  // Inicializar os últimos X meses
  const dadosPorMes: { [key: string]: TendenciaMensal } = {};
  for (let i = 0; i < numMeses; i++) {
    const data = new Date();
    data.setMonth(data.getMonth() - i);
    const mes = data.getMonth();
    const ano = data.getFullYear();
    const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

    dadosPorMes[chave] = {
      mes: MESES_PT[mes],
      ano,
      mesAno: `${MESES_PT[mes].substring(0, 3)}/${ano}`,
      valorFaturado: 0,
      valorPago: 0,
      valorGlosado: 0,
      percentualGlosa: 0,
      quantidadeEnviados: 0,
      quantidadeGlosados: 0,
    };
  }

  // Condições base para arquivos enviados
  const condEnviados: any[] = [
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
    gte(arquivos.createdAt, dataLimite)
  ];
  if (filters.estabelecimentoId) {
    condEnviados.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  // Buscar todos os arquivos enviados nos últimos X meses
  const arquivosEnviados = await db
    .select()
    .from(arquivos)
    .where(and(...condEnviados));

  // Condições base para arquivos retornados
  const condRetornados: any[] = [
    eq(arquivos.direcao, "retornado"),
    eq(arquivos.status, "processado"),
    gte(arquivos.createdAt, dataLimite)
  ];
  if (filters.estabelecimentoId) {
    condRetornados.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  // Buscar todos os arquivos retornados nos últimos X meses
  const arquivosRetornados = await db
    .select()
    .from(arquivos)
    .where(and(...condRetornados));

  // Processar procedimentos enviados
  for (const arq of arquivosEnviados) {
    const procs = await db
      .select()
      .from(demonstrativo)
      .where(eq(demonstrativo.arquivoId, arq.id));

    for (const proc of procs) {
      const dataProc = proc.dataExecucao || arq.createdAt;
      if (!dataProc) continue;

      const data = new Date(dataProc);
      const mes = data.getMonth();
      const ano = data.getFullYear();
      const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

      if (dadosPorMes[chave]) {
        dadosPorMes[chave].valorFaturado += parseFloat(proc.valorPago || "0");
        dadosPorMes[chave].quantidadeEnviados++;
      }
    }
  }

  // Processar procedimentos retornados
  for (const arq of arquivosRetornados) {
    const procs = await db
      .select()
      .from(demonstrativo)
      .where(eq(demonstrativo.arquivoId, arq.id));

    for (const proc of procs) {
      const dataProc = proc.dataExecucao || arq.createdAt;
      if (!dataProc) continue;

      const data = new Date(dataProc);
      const mes = data.getMonth();
      const ano = data.getFullYear();
      const chave = `${ano}-${String(mes + 1).padStart(2, "0")}`;

      if (dadosPorMes[chave]) {
        dadosPorMes[chave].valorPago += parseFloat(proc.valorPago || "0");
      }
    }
  }

  // Calcular glosas e percentuais
  const tendencias: TendenciaMensal[] = [];
  for (const chave of Object.keys(dadosPorMes).sort()) {
    const dados = dadosPorMes[chave];
    dados.valorGlosado = Math.max(0, dados.valorFaturado - dados.valorPago);
    dados.percentualGlosa = dados.valorFaturado > 0
      ? (dados.valorGlosado / dados.valorFaturado) * 100
      : 0;
    tendencias.push(dados);
  }

  return tendencias;
}

// ============ REPASSE MÉDICO ============
export interface RepasseItem {
  id: number;
  guiaNumero: string;
  dataExecucao: Date | null;
  codigo: string;
  descricao: string;
  pacienteNome: string;
  nomeMedico: string;
  crmMedico: string;
  convenioNome: string;
  valorFaturado: string;
  valorPago: string;
  valorGlosado: string;
}

export async function getRepasseData(filters: {
  userId: number;
  convenioId?: number;
  estabelecimentoId?: number;
  dataInicio?: Date;
  dataFim?: Date;
  search?: string;
  page: number;
  pageSize: number;
}): Promise<{ items: RepasseItem[]; total: number; resumo: any }> {
  const db = await getDb();
  if (!db) return { items: [], total: 0, resumo: null };

  // Buscar arquivos enviados do usuário
  const arquivosConditions: any[] = [
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
  ];

  if (filters.estabelecimentoId) {
    arquivosConditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  if (filters.convenioId) {
    arquivosConditions.push(eq(arquivos.convenioId, filters.convenioId));
  }

  const arquivosEnviados = await db
    .select()
    .from(arquivos)
    .where(and(...arquivosConditions));

  if (arquivosEnviados.length === 0) {
    return { items: [], total: 0, resumo: null };
  }

  const arquivoIds = arquivosEnviados.map(a => a.id);

  // Buscar itens faturados (enviados)
  const procConditions: any[] = [
    inArray(faturamentoTiss.arquivoId, arquivoIds),
  ];

  if (filters.dataInicio) {
    procConditions.push(gte(faturamentoTiss.dataExecucao, filters.dataInicio));
  }
  if (filters.dataFim) {
    procConditions.push(lte(faturamentoTiss.dataExecucao, filters.dataFim));
  }

  // Adicionar filtro de busca
  if (filters.search) {
    const searchOr = or(
      like(faturamentoTiss.codigoItem, `%${filters.search}%`),
      like(faturamentoTiss.descricaoItem, `%${filters.search}%`),
      like(faturamentoTiss.numeroGuiaPrestador, `%${filters.search}%`),
      like(faturamentoTiss.carteiraBeneficiario, `%${filters.search}%`),
      like(faturamentoTiss.nomeProf, `%${filters.search}%`)
    );
    if (searchOr) procConditions.push(searchOr);
  }

  // Buscar TODOS os itens faturados para calcular resumo
  const allProcsEnviados = await db
    .select()
    .from(faturamentoTiss)
    .where(and(...procConditions))
    .orderBy(desc(faturamentoTiss.dataExecucao));

  // Buscar arquivos retornados para comparar
  const arquivosRetornadosConditions = [
    eq(arquivos.userId, filters.userId),
    eq(arquivos.direcao, "retornado"),
    eq(arquivos.status, "processado"),
  ];

  if (filters.convenioId) {
    arquivosRetornadosConditions.push(eq(arquivos.convenioId, filters.convenioId));
  }

  const arquivosRetornados = await db
    .select()
    .from(arquivos)
    .where(and(...arquivosRetornadosConditions));

  // Criar mapa de procedimentos retornados
  const retornadosMap = new Map<string, any>();

  for (const arq of arquivosRetornados) {
    const procs = await db
      .select()
      .from(demonstrativo)
      .where(eq(demonstrativo.arquivoId, arq.id));

    for (const proc of procs) {
      const chave = `${proc.codigoItem}|${proc.numeroGuia || ""}`.toLowerCase();
      if (!retornadosMap.has(chave)) {
        retornadosMap.set(chave, proc);
      }
    }
  }

  // Buscar convênios para nomes
  const convList = await db.select().from(convenios);
  const convMap = new Map(convList.map(c => [c.id, c.nome]));

  // Mapear arquivo para convênio
  const arquivoConvenioMap = new Map(arquivosEnviados.map(a => [a.id, a.convenioId]));

  // Processar itens de repasse
  const items: RepasseItem[] = allProcsEnviados.map((proc: any) => {
    const chave = `${proc.codigoItem}|${proc.numeroGuiaPrestador || ""}`.toLowerCase();
    const retornado = retornadosMap.get(chave);

    const valorFaturado = parseFloat(proc.valorFaturado || "0");
    let valorPago = 0;
    let valorGlosado = 0;

    if (retornado) {
      valorPago = parseFloat(retornado.valorPago || "0");
      valorGlosado = parseFloat(retornado.valorGlosa || "0");
      if (valorGlosado > 0 && valorPago === 0) {
        valorPago = valorFaturado - valorGlosado;
      }
    } else {
      // Não encontrado no retorno - considerar pendente
      valorGlosado = valorFaturado;
    }

    const convenioId = arquivoConvenioMap.get(proc.arquivoId);

    return {
      id: proc.id,
      guiaNumero: proc.numeroGuiaPrestador || "",
      dataExecucao: proc.dataExecucao,
      codigo: proc.codigoItem,
      descricao: proc.descricaoItem || "",
      pacienteNome: proc.carteiraBeneficiario || "",
      nomeMedico: proc.nomeProf || "",
      crmMedico: proc.conselhoProf || "",
      convenioNome: convenioId ? convMap.get(convenioId) || "" : "",
      valorFaturado: valorFaturado.toFixed(2),
      valorPago: valorPago.toFixed(2),
      valorGlosado: valorGlosado.toFixed(2),
    };
  });

  // Calcular resumo de todos os itens
  let totalFaturado = 0;
  let totalPago = 0;
  let totalGlosado = 0;
  const medicos = new Set<string>();

  for (const item of items) {
    totalFaturado += parseFloat(item.valorFaturado);
    totalPago += parseFloat(item.valorPago);
    totalGlosado += parseFloat(item.valorGlosado);
    if (item.nomeMedico) medicos.add(item.nomeMedico);
  }

  const resumo = {
    totalFaturado,
    totalPago,
    totalGlosado,
    totalItens: items.length,
    totalMedicos: medicos.size,
  };

  // Aplicar paginação
  const offset = (filters.page - 1) * filters.pageSize;
  const paginatedItems = items.slice(offset, offset + filters.pageSize);

  return { items: paginatedItems, total: items.length, resumo };
}


// ============ HISTÓRICO DE CONTESTAÇÕES E IA ============

import { invokeLLM } from "./_core/llm";
import {
  obterInfoGlosa,
  obterArgumentoContestacao,
  obterAcoesRecomendadas,
  obterDocumentosSugeridos,
  traduzirCodigoGlosa
} from "../shared/glossaryGlosas";
import type { SQL } from "drizzle-orm";

export async function registrarHistoricoContestacao(data: {
  recursoId?: number;
  convenioId: number;
  userId: number;
  codigoGlosa: string;
  descricaoGlosa?: string;
  codigoProcedimento?: string;
  descricaoProcedimento?: string;
  valorGlosado?: string;
  valorRecuperado?: string;
  argumentoUtilizado: string;
  argumentoOrigem: "dicionario" | "ia_sugestao" | "manual" | "historico";
  resultado: "pendente" | "deferido" | "deferido_parcial" | "indeferido";
  argumentoEfetivo?: "sim" | "nao" | "parcial";
  documentosAnexados?: any;
}) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.insert(historicoContestacoes).values({
    recursoId: data.recursoId,
    convenioId: data.convenioId,
    userId: data.userId,
    codigoGlosa: data.codigoGlosa,
    descricaoGlosa: data.descricaoGlosa,
    codigoProcedimento: data.codigoProcedimento,
    descricaoProcedimento: data.descricaoProcedimento,
    valorGlosado: data.valorGlosado,
    valorRecuperado: data.valorRecuperado,
    argumentoUtilizado: data.argumentoUtilizado,
    argumentoOrigem: data.argumentoOrigem,
    resultado: data.resultado,
    argumentoEfetivo: data.argumentoEfetivo,
    documentosAnexados: data.documentosAnexados,
    dataResultado: data.resultado !== "pendente" ? new Date() : null,
  });
  return (result as any).insertId || (result as any)[0]?.insertId;
}

export async function getHistoricoContestacoes(params: {
  userId: number;
  estabelecimentoId: number;
  convenioId?: number;
  codigoGlosa?: string;
  resultado?: string;
  page: number;
  limit: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0, page: 1, totalPages: 0 };

  const conditions: SQL[] = [
    eq(recursosGlosa.estabelecimentoId, params.estabelecimentoId),
  ];

  if (params.convenioId) {
    conditions.push(eq(historicoContestacoes.convenioId, params.convenioId));
  }
  if (params.codigoGlosa) {
    conditions.push(eq(historicoContestacoes.codigoGlosa, params.codigoGlosa));
  }
  if (params.resultado) {
    conditions.push(eq(historicoContestacoes.resultado, params.resultado as any));
  }

  const offset = (params.page - 1) * params.limit;

  const [items, countResult] = await Promise.all([
    db
      .select({
        id: historicoContestacoes.id,
        codigoGlosa: historicoContestacoes.codigoGlosa,
        descricaoGlosa: historicoContestacoes.descricaoGlosa,
        codigoProcedimento: historicoContestacoes.codigoProcedimento,
        descricaoProcedimento: historicoContestacoes.descricaoProcedimento,
        valorGlosado: historicoContestacoes.valorGlosado,
        valorRecuperado: historicoContestacoes.valorRecuperado,
        argumentoUtilizado: historicoContestacoes.argumentoUtilizado,
        argumentoOrigem: historicoContestacoes.argumentoOrigem,
        resultado: historicoContestacoes.resultado,
        argumentoEfetivo: historicoContestacoes.argumentoEfetivo,
        dataContestacao: historicoContestacoes.dataContestacao,
        dataResultado: historicoContestacoes.dataResultado,
        convenioNome: convenios.nome,
      })
      .from(historicoContestacoes)
      .innerJoin(recursosGlosa, eq(historicoContestacoes.recursoId, recursosGlosa.id))
      .leftJoin(convenios, eq(historicoContestacoes.convenioId, convenios.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(historicoContestacoes.createdAt))
      .limit(params.limit)
      .offset(offset),
    db
      .select({ count: sql<number>`count(*)` })
      .from(historicoContestacoes)
      .innerJoin(recursosGlosa, eq(historicoContestacoes.recursoId, recursosGlosa.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined),
  ]);

  return {
    items,
    total: countResult[0]?.count || 0,
    page: params.page,
    totalPages: Math.ceil((countResult[0]?.count || 0) / params.limit),
  };
}

export async function getEstatisticasContestacaoPorCodigo(params: {
  codigoGlosa: string;
  convenioId?: number;
  userId: number;
  estabelecimentoId: number;
}) {
  const db = await getDb();
  if (!db) return { codigoGlosa: params.codigoGlosa, descricao: '', total: 0, deferidos: 0, deferidosParcial: 0, indeferidos: 0, pendentes: 0, taxaSucesso: 0, valorTotalGlosado: 0, valorTotalRecuperado: 0 };

  const conditions: SQL[] = [
    eq(historicoContestacoes.codigoGlosa, params.codigoGlosa),
    eq(recursosGlosa.estabelecimentoId, params.estabelecimentoId),
  ];

  if (params.convenioId) {
    conditions.push(eq(historicoContestacoes.convenioId, params.convenioId));
  }

  const stats = await db
    .select({
      total: sql<number>`count(*)`,
      deferidos: sql<number>`sum(case when resultado = 'deferido' then 1 else 0 end)`,
      deferidosParcial: sql<number>`sum(case when resultado = 'deferido_parcial' then 1 else 0 end)`,
      indeferidos: sql<number>`sum(case when resultado = 'indeferido' then 1 else 0 end)`,
      pendentes: sql<number>`sum(case when resultado = 'pendente' then 1 else 0 end)`,
      valorTotalGlosado: sql<number>`sum(CAST(${historicoContestacoes.valorGlosado} AS DECIMAL(10,2)))`,
      valorTotalRecuperado: sql<number>`sum(CAST(${historicoContestacoes.valorRecuperado} AS DECIMAL(10,2)))`,
    })
    .from(historicoContestacoes)
    .innerJoin(recursosGlosa, eq(historicoContestacoes.recursoId, recursosGlosa.id))
    .where(and(...conditions));

  const total = stats[0]?.total || 0;
  const deferidos = stats[0]?.deferidos || 0;
  const deferidosParcial = stats[0]?.deferidosParcial || 0;

  return {
    codigoGlosa: params.codigoGlosa,
    descricao: traduzirCodigoGlosa(params.codigoGlosa),
    total,
    deferidos,
    deferidosParcial,
    indeferidos: stats[0]?.indeferidos || 0,
    pendentes: stats[0]?.pendentes || 0,
    taxaSucesso: total > 0 ? Math.round(((deferidos + deferidosParcial) / total) * 100) : 0,
    valorTotalGlosado: stats[0]?.valorTotalGlosado || 0,
    valorTotalRecuperado: stats[0]?.valorTotalRecuperado || 0,
  };
}

export async function getMelhoresArgumentos(params: {
  codigoGlosa: string;
  convenioId?: number;
  userId: number;
  estabelecimentoId: number;
  limit: number;
}) {
  const conditions: SQL[] = [
    eq(historicoContestacoes.codigoGlosa, params.codigoGlosa),
    eq(recursosGlosa.estabelecimentoId, params.estabelecimentoId),
    or(
      eq(historicoContestacoes.resultado, "deferido"),
      eq(historicoContestacoes.resultado, "deferido_parcial")
    )!,
  ];

  if (params.convenioId) {
    conditions.push(eq(historicoContestacoes.convenioId, params.convenioId));
  }

  const db = await getDb();
  if (!db) return [];

  const argumentos = await db
    .select({
      argumentoUtilizado: historicoContestacoes.argumentoUtilizado,
      resultado: historicoContestacoes.resultado,
      valorRecuperado: historicoContestacoes.valorRecuperado,
      convenioNome: convenios.nome,
      dataContestacao: historicoContestacoes.dataContestacao,
    })
    .from(historicoContestacoes)
    .innerJoin(recursosGlosa, eq(historicoContestacoes.recursoId, recursosGlosa.id))
    .leftJoin(convenios, eq(historicoContestacoes.convenioId, convenios.id))
    .where(and(...conditions))
    .orderBy(desc(historicoContestacoes.dataContestacao))
    .limit(params.limit);

  return argumentos;
}

export async function sugerirArgumentoComIA(params: {
  codigoGlosa: string;
  convenioId: number;
  estabelecimentoId: number;
  codigoProcedimento?: string;
  valorGlosado?: string;
  userId: number;
  dataReferencia?: string;
}) {
  // Buscar informações do dicionário
  const infoGlosa = obterInfoGlosa(params.codigoGlosa);
  const argumentoPadrao = obterArgumentoContestacao(params.codigoGlosa);
  const acoesRecomendadas = obterAcoesRecomendadas(params.codigoGlosa);
  const documentosSugeridos = obterDocumentosSugeridos(params.codigoGlosa);

  // Buscar histórico de argumentos bem-sucedidos
  const argumentosSucesso = await getMelhoresArgumentos({
    codigoGlosa: params.codigoGlosa,
    convenioId: params.convenioId,
    userId: params.userId,
    estabelecimentoId: params.estabelecimentoId,
    limit: 3,
  });

  // Buscar estatísticas
  const estatisticas = await getEstatisticasContestacaoPorCodigo({
    codigoGlosa: params.codigoGlosa,
    convenioId: params.convenioId,
    userId: params.userId,
    estabelecimentoId: params.estabelecimentoId,
  });

  // Buscar nome do convênio
  const convenio = await getConvenioById(params.convenioId);

  // Buscar contexto contratual do convênio (contratos ativos, PDFs importados, tabelas de preço e regras)
  const { obterContextoContratualParaGlosa } = await import("./contratosConveniosPdfService");
  const contextoContratual = await obterContextoContratualParaGlosa({
    estabelecimentoId: params.estabelecimentoId,
    convenioId: params.convenioId,
    convenioNome: convenio?.nome,
    codigosProcedimento: params.codigoProcedimento ? [params.codigoProcedimento] : [],
    dataReferencia: params.dataReferencia,
  });

  const complementoContratoFallback = contextoContratual.contratos.length > 0
    ? ` Ref. Contratual: ${contextoContratual.contratos[0].convenioNome}${contextoContratual.contratos[0].numeroContrato ? ` (Contrato nº ${contextoContratual.contratos[0].numeroContrato})` : ""}.`
    : "";

  // Se não há histórico suficiente E não há contrato vinculado, retornar argumento do dicionário
  if (argumentosSucesso.length === 0 && !contextoContratual.possuiContratoAtivo) {
    return {
      argumento: argumentoPadrao,
      origem: "dicionario" as const,
      acoesRecomendadas,
      documentosSugeridos,
      estatisticas,
      contextoContratual,
      confianca: infoGlosa?.probabilidadeSucesso || 50,
    };
  }

  // Usar IA para gerar argumento personalizado (incorporando contratos + histórico)
  try {
    const prompt = `Você é um especialista em recursos de glosa hospitalar. Gere um argumento de contestação para a seguinte situação:

CÓDIGO DE GLOSA: ${params.codigoGlosa}
DESCRIÇÃO DA GLOSA: ${infoGlosa?.descricao || traduzirCodigoGlosa(params.codigoGlosa)}
CONVÊNIO: ${convenio?.nome || "Não especificado"}
${params.codigoProcedimento ? `CÓDIGO DO PROCEDIMENTO: ${params.codigoProcedimento}` : ""}
${params.valorGlosado ? `VALOR GLOSADO: R$ ${params.valorGlosado}` : ""}

ARGUMENTO PADRÃO DO DICIONÁRIO:
${argumentoPadrao}

${contextoContratual.resumoPrompt ? `BASE CONTRATUAL VINCULADA AO CONVÊNIO (CITE O CONTRATO, CLÁUSULAS EXTRAÍDAS DO PDF E/OU TABELA ACORDADA):\n${contextoContratual.resumoPrompt}\n` : ""}
${argumentosSucesso.length > 0 ? `ARGUMENTOS QUE FUNCIONARAM ANTERIORMENTE PARA ESTE CÓDIGO:\n${argumentosSucesso.map((a: { argumentoUtilizado: string | null; resultado: string }, i: number) => `${i + 1}. ${a.argumentoUtilizado} (Resultado: ${a.resultado})`).join("\n")}\n` : ""}
ESTATÍSTICAS:
- Total de contestações: ${estatisticas.total}
- Taxa de sucesso: ${estatisticas.taxaSucesso}%
- Valor recuperado: R$ ${estatisticas.valorTotalRecuperado}

Gere um argumento de contestação personalizado, técnico e persuasivo, fundamentado nas cláusulas do contrato/PDFs do convênio, nos valores contratados em tabela e nos elementos que funcionaram anteriormente. O argumento deve ser formal, citar legislação (ANS/TISS) e o contrato vigente quando aplicável, específico para o convênio ${convenio?.nome || "informado"}.

Responda APENAS com o texto do argumento, sem explicações adicionais.`;

    const response = await invokeLLM({
      messages: [
        { role: "system", content: "Você é um especialista em faturamento hospitalar, auditoria de contas médicas e recursos de glosa fundamentados em contratos de operadoras." },
        { role: "user", content: prompt },
      ],
    });

    const argumentoIA = response.choices[0]?.message?.content || `${argumentoPadrao}${complementoContratoFallback}`;

    return {
      argumento: argumentoIA,
      origem: "ia_sugestao" as const,
      acoesRecomendadas,
      documentosSugeridos,
      estatisticas,
      argumentosHistorico: argumentosSucesso,
      contextoContratual,
      confianca: Math.min((estatisticas.taxaSucesso || infoGlosa?.probabilidadeSucesso || 60) + (contextoContratual.possuiContratoAtivo ? 15 : 10), 95),
    };
  } catch (error) {
    // Em caso de erro na IA, retornar argumento do dicionário enriquecido com referência do contrato
    return {
      argumento: `${argumentoPadrao}${complementoContratoFallback}`,
      origem: "dicionario" as const,
      acoesRecomendadas,
      documentosSugeridos,
      estatisticas,
      contextoContratual,
      confianca: infoGlosa?.probabilidadeSucesso || 50,
      erro: "Não foi possível gerar sugestão com IA, usando argumento padrão com referência contratual.",
    };
  }
}


// ============ ESTABELECIMENTOS ============

export async function getEstabelecimentos(ativo?: "sim" | "nao") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (ativo) {
    return db.select().from(estabelecimentos).where(eq(estabelecimentos.ativo, ativo));
  }
  return db.select().from(estabelecimentos);
}

export async function getEstabelecimentoById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.select().from(estabelecimentos).where(eq(estabelecimentos.id, id));
  return result[0] || null;
}

export async function createEstabelecimento(data: { nome: string; cnpj?: string | null; cnes?: string | null; endereco?: string | null; uf?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const uf = data.uf ? data.uf.trim().toUpperCase().slice(0, 2) : "GO";
  const result = await db.insert(estabelecimentos).values({
    nome: data.nome,
    cnpj: data.cnpj,
    cnes: data.cnes ?? null,
    uf,
    endereco: data.endereco,
  });
  return { id: Number(result[0].insertId), ...data, uf };
}

export async function updateEstabelecimento(id: number, data: Partial<{ nome: string; cnpj: string; cnes: string; endereco: string; uf: string; ativo: "sim" | "nao" }>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const normalized = { ...data };
  if (normalized.uf !== undefined) {
    normalized.uf = normalized.uf.trim().toUpperCase().slice(0, 2) || "GO";
  }
  await db.update(estabelecimentos).set(normalized).where(eq(estabelecimentos.id, id));
}

export async function deleteEstabelecimento(id: number): Promise<{ success: boolean; message: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se existem arquivos vinculados
  const [arquivosCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(arquivos)
    .where(eq(arquivos.estabelecimentoId, id));

  if (arquivosCount.count > 0) {
    return {
      success: false,
      message: `Não é possível excluir: existem ${arquivosCount.count} arquivo(s) vinculado(s) a este estabelecimento. Remova os arquivos primeiro ou desative o estabelecimento.`,
    };
  }

  // Verificar se existem convênios vinculados
  const [conveniosCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(convenios)
    .where(eq(convenios.estabelecimentoId, id));

  if (conveniosCount.count > 0) {
    return {
      success: false,
      message: `Não é possível excluir: existem ${conveniosCount.count} convênio(s) vinculado(s) a este estabelecimento. Remova os convênios primeiro ou desative o estabelecimento.`,
    };
  }

  // Verificar se existem usuários com permissão para este estabelecimento
  const [permissoesCount] = await db
    .select({ count: sql<number>`count(*)` })
    .from(permissoesEstabelecimento)
    .where(eq(permissoesEstabelecimento.estabelecimentoId, id));

  // Remover permissões de usuários (isso é seguro pois não afeta os usuários em si)
  if (permissoesCount.count > 0) {
    await db.delete(permissoesEstabelecimento).where(eq(permissoesEstabelecimento.estabelecimentoId, id));
  }

  // Excluir o estabelecimento
  await db.delete(estabelecimentos).where(eq(estabelecimentos.id, id));

  return {
    success: true,
    message: "Estabelecimento excluído com sucesso",
  };
}

// ============ REGRAS DE CONCILIAÇÃO FUNCTIONS ============

export async function getRegrasConciliacao() {
  const db = await getDb();
  if (!db) return [];

  const regras = await db
    .select({
      id: regrasConciliacao.id,
      convenioId: regrasConciliacao.convenioId,
      itensNaoEncontrados: regrasConciliacao.itensNaoEncontrados,
      toleranciaValor: regrasConciliacao.toleranciaValor,
      toleranciaPercentual: regrasConciliacao.toleranciaPercentual,
      usarCodigo: regrasConciliacao.usarCodigo,
      usarGuia: regrasConciliacao.usarGuia,
      usarData: regrasConciliacao.usarData,
      usarPaciente: regrasConciliacao.usarPaciente,
      formatoRetorno: regrasConciliacao.formatoRetorno,
      prazoRecursoDias: regrasConciliacao.prazoRecursoDias,
      observacoes: regrasConciliacao.observacoes,
      ativo: regrasConciliacao.ativo,
      convenioNome: convenios.nome,
      convenioCodigo: convenios.codigo,
    })
    .from(regrasConciliacao)
    .leftJoin(convenios, eq(regrasConciliacao.convenioId, convenios.id))
    .orderBy(convenios.nome);

  return regras;
}

export async function getRegraConciliacaoPorConvenio(convenioId: number) {
  const db = await getDb();
  if (!db) return null;

  const [regra] = await db
    .select()
    .from(regrasConciliacao)
    .where(eq(regrasConciliacao.convenioId, convenioId))
    .limit(1);

  return regra || null;
}

export async function createRegraConciliacao(regra: InsertRegraConciliacao) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(regrasConciliacao).values(regra);
  return { id: Number(result[0].insertId) };
}

export async function updateRegraConciliacao(id: number, regra: Partial<InsertRegraConciliacao>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(regrasConciliacao)
    .set(regra)
    .where(eq(regrasConciliacao.id, id));

  return { success: true };
}

export async function deleteRegraConciliacao(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(regrasConciliacao).where(eq(regrasConciliacao.id, id));
  return { success: true };
}

export async function upsertRegraConciliacao(regra: InsertRegraConciliacao) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se já existe regra para este convênio
  const existente = await getRegraConciliacaoPorConvenio(regra.convenioId);

  if (existente) {
    await updateRegraConciliacao(existente.id, regra);
    return { id: existente.id, updated: true };
  } else {
    const result = await createRegraConciliacao(regra);
    return { id: result.id, updated: false };
  }
}


// ============ ITENS GLOSADOS COM FILTROS ============

export interface ItemGlosado {
  id: number;
  codigo: string;
  descricao: string;
  tipo: "exame" | "mat_med" | "procedimento" | "taxa" | "diaria" | "outros";
  pacienteNome: string;
  pacienteCarteirinha: string;
  guiaNumero: string;
  dataExecucao: Date | null;
  valorCobrado: number;
  valorPago: number;
  valorGlosado: number;
  motivoGlosa: string;
  codigoGlosa: string;
  convenioId: number;
  convenioNome: string;
  arquivoId: number;
  arquivoNome: string;
  dataReferencia: Date | null;
  nomeMedico: string;
  crmMedico: string;
  recursoStatus: "sem_recurso" | "recurso_criado" | "recurso_enviado" | "recurso_deferido" | "recurso_indeferido" | null;
  recursoId: number | null;
  // Campos de classificação
  classificacaoGlosa: "pendente" | "aceitar" | "recursar" | "auto_aceitar" | "auto_recursar" | null;
  classificacaoConfianca: number | null;
  classificacaoMotivo: string | null;
}

export interface ResumoItensGlosados {
  totalItens: number;
  totalValorGlosado: number;
  totalValorCobrado: number;
  percentualGlosa: number;
  porTipo: {
    tipo: string;
    quantidade: number;
    valorGlosado: number;
  }[];
  porMotivo: {
    motivo: string;
    quantidade: number;
    valorGlosado: number;
  }[];
  porMotivoTexto?: {
    motivo: string;
    quantidade: number;
    valorGlosado: number;
  }[];
}

/**
 * Determina o tipo do procedimento baseado no código TUSS
 */
function determinarTipoProcedimento(codigo: string, descricao?: string): "exame" | "mat_med" | "procedimento" | "taxa" | "diaria" | "outros" {
  // Códigos TUSS:
  // 1xxxxx - Procedimentos gerais
  // 2xxxxx - Procedimentos diagnósticos (exames)
  // 3xxxxx - Procedimentos clínicos
  // 4xxxxx - Procedimentos cirúrgicos
  // 5xxxxx - Outros procedimentos
  // 6xxxxx - Medicamentos
  // 7xxxxx - Materiais
  // 8xxxxx - Taxas e diárias
  // 9xxxxx - Pacotes

  const codigoNum = codigo.replace(/\D/g, '');
  const primeiroDigito = codigoNum.charAt(0);
  const doisPrimeiros = codigoNum.substring(0, 2);

  // Verificar descrição para mat-med
  const descLower = (descricao || '').toLowerCase();
  if (descLower.includes('medicamento') || descLower.includes('droga') ||
      descLower.includes('ampola') || descLower.includes('frasco') ||
      descLower.includes('comprimido') || descLower.includes('injetavel') ||
      descLower.includes('solucao') || descLower.includes('soro')) {
    return 'mat_med';
  }

  if (descLower.includes('material') || descLower.includes('cateter') ||
      descLower.includes('seringa') || descLower.includes('agulha') ||
      descLower.includes('equipo') || descLower.includes('luva') ||
      descLower.includes('opme') || descLower.includes('protese') ||
      descLower.includes('implante')) {
    return 'mat_med';
  }

  // Verificar por código
  if (primeiroDigito === '6' || primeiroDigito === '7') {
    return 'mat_med';
  }

  if (primeiroDigito === '2' || doisPrimeiros === '40') {
    // Exames laboratoriais e de imagem
    if (descLower.includes('exame') || descLower.includes('dosagem') ||
        descLower.includes('hemograma') || descLower.includes('raio') ||
        descLower.includes('tomografia') || descLower.includes('ressonancia') ||
        descLower.includes('ultrassom') || descLower.includes('ecografia') ||
        descLower.includes('eletro') || descLower.includes('endoscopia')) {
      return 'exame';
    }
    return 'exame';
  }

  if (primeiroDigito === '8') {
    if (descLower.includes('diaria') || descLower.includes('internacao') ||
        descLower.includes('acomodacao') || descLower.includes('leito')) {
      return 'diaria';
    }
    return 'taxa';
  }

  if (primeiroDigito === '3' || primeiroDigito === '4' || primeiroDigito === '5') {
    return 'procedimento';
  }

  return 'outros';
}

export async function getItensGlosados(filters: {
  userId?: number;
  convenioId?: number;
  estabelecimentoId?: number;
  dataReferenciaInicio?: Date;
  dataReferenciaFim?: Date;
  dataPagamento?: string;
  tipo?: string;
  codigoGlosa?: string;
  motivoGlosa?: string;
  classificacao?: "todos" | "pendente" | "aceitar" | "recursar";
  search?: string;
  page: number;
  pageSize: number;
}): Promise<{ items: ItemGlosado[]; total: number; resumo: ResumoItensGlosados; alertasPrazo: Array<{ convenio: string; convenioId: number; quantidade: number; valor: number; diasRestantes: number; dataLimite: Date }> }> {
  const db = await getDb();
  const emptyResult = {
    items: [],
    total: 0,
    resumo: { totalItens: 0, totalValorGlosado: 0, totalValorCobrado: 0, percentualGlosa: 0, porTipo: [], porMotivo: [] },
    alertasPrazo: []
  };
  if (!db) return emptyResult;

  // Buscar itens glosados da tabela demonstrativo (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL
  ];
  if (filters.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, filters.convenioId));
  }
  if (filters.dataReferenciaInicio) {
    conditions.push(gte(demonstrativo.dataReferencia, filters.dataReferenciaInicio));
  }
  if (filters.dataReferenciaFim) {
    conditions.push(lte(demonstrativo.dataReferencia, filters.dataReferenciaFim));
  }
  if (filters.dataPagamento) {
    // Filtro por mês/ano (formato "YYYY-MM" do input type="month")
    if (filters.dataPagamento.length === 7) {
      // Formato YYYY-MM - buscar todo o mês
      const [ano, mes] = filters.dataPagamento.split('-');
      const primeiroDia = `${ano}-${mes}-01`;
      const ultimoDia = `${ano}-${mes}-${new Date(parseInt(ano), parseInt(mes), 0).getDate()}`;
      conditions.push(gte(demonstrativo.dataPagamento, primeiroDia));
      conditions.push(lte(demonstrativo.dataPagamento, ultimoDia));
    } else {
      // Formato completo YYYY-MM-DD - buscar data exata (fallback)
      conditions.push(eq(demonstrativo.dataPagamento, filters.dataPagamento));
    }
  }
  if (filters.search) {
    conditions.push(
      or(
        like(demonstrativo.codigoItem, `%${filters.search}%`),
        like(demonstrativo.descricaoItem, `%${filters.search}%`),
        like(demonstrativo.numeroGuia, `%${filters.search}%`),
        like(demonstrativo.nomeBeneficiario, `%${filters.search}%`),
        like(demonstrativo.codigoGlosa, `%${filters.search}%`)
      ) as SQL
    );
  }
  if (filters.classificacao && filters.classificacao !== "todos") {
    if (filters.classificacao === "pendente") {
      conditions.push(or(eq(demonstrativo.classificacaoGlosa, 'pendente'), isNull(demonstrativo.classificacaoGlosa)) as SQL);
    } else if (filters.classificacao === "aceitar") {
      conditions.push(or(eq(demonstrativo.classificacaoGlosa, 'aceitar'), eq(demonstrativo.classificacaoGlosa, 'auto_aceitar')) as SQL);
    } else if (filters.classificacao === "recursar") {
      conditions.push(or(eq(demonstrativo.classificacaoGlosa, 'recursar'), eq(demonstrativo.classificacaoGlosa, 'auto_recursar')) as SQL);
    }
  } else {
    // Por padrão, excluir itens já aceitos
    conditions.push(
      or(
        isNull(demonstrativo.classificacaoGlosa),
        eq(demonstrativo.classificacaoGlosa, 'pendente'),
        eq(demonstrativo.classificacaoGlosa, 'recursar'),
        eq(demonstrativo.classificacaoGlosa, 'auto_recursar')
      ) as SQL
    );
  }

  const allRows = await db
    .select()
    .from(demonstrativo)
    .where(and(...conditions))
    .orderBy(desc(demonstrativo.dataExecucao));

  // Mapear tipo_lancamento do Excel para tipo interno
  const TIPO_MAP: { [key: string]: "exame" | "mat_med" | "procedimento" | "taxa" | "diaria" | "outros" } = {
    'EXA': 'exame', 'MAT': 'mat_med', 'MED': 'mat_med', 'CON': 'procedimento', 'HOS': 'diaria',
    'PRO': 'procedimento', 'TAX': 'taxa', 'DIA': 'diaria',
  };

  // Buscar nomes dos convênios
  const convenioIdsSet = new Set(allRows.map(r => r.convenioId).filter(Boolean) as number[]);
  const convenioIds = Array.from(convenioIdsSet);
  let convenioMap = new Map<number, string>();
  if (convenioIds.length > 0) {
    const convList = await db.select().from(convenios).where(inArray(convenios.id, convenioIds));
    convenioMap = new Map(convList.map(c => [c.id, c.nome]));
  }

  // Buscar nomes dos arquivos
  const arquivoIdsSet = new Set(allRows.map(r => r.arquivoId));
  const arquivoIdsList = Array.from(arquivoIdsSet);
  let arquivoMap = new Map<number, { nome: string; dataPagamento: Date | null }>();
  if (arquivoIdsList.length > 0) {
    const arqList = await db.select({ id: arquivos.id, nome: arquivos.nome, dataPagamento: arquivos.dataPagamento }).from(arquivos).where(inArray(arquivos.id, arquivoIdsList));
    arquivoMap = new Map(arqList.map(a => [a.id, { nome: a.nome, dataPagamento: a.dataPagamento }]));
  }

  const itensGlosados: ItemGlosado[] = [];
  const resumoPorTipo: { [key: string]: { quantidade: number; valorGlosado: number } } = {};
  const resumoPorMotivo: { [key: string]: { quantidade: number; valorGlosado: number } } = {};
  let totalValorGlosado = 0;
  let totalValorCobrado = 0;
  const resumoPorMotivoTexto: { [key: string]: { quantidade: number; valorGlosado: number } } = {};

  for (const row of allRows) {
    const tipo = TIPO_MAP[(row.tipoLancamento || '').toUpperCase()] || determinarTipoProcedimento(row.codigoItem || '', row.descricaoItem || undefined);
    if (filters.tipo && filters.tipo !== "todos" && tipo !== filters.tipo) continue;

    // Para Unimed: quando codigoGlosa é NULL, usar erroTiss como fonte do motivo
    const erroTissStr = (row as any).erroTiss || '';
    const codigoGlosaStr = row.codigoGlosa || '';
    // Se codigoGlosa estiver vazio mas erroTiss tiver valor, extrair código do erroTiss
    const codigoGlosaEfetivo = codigoGlosaStr || erroTissStr;
    const codigoGlosaNum = codigoGlosaEfetivo.match(/^(\d+)/)?.[1] || '';
    if (filters.codigoGlosa && filters.codigoGlosa !== "todos" && codigoGlosaNum !== filters.codigoGlosa) continue;

    // Filtro por motivo textual (ex: "GUIA VENCIDA", "DOCUMENTAÇÃO INCOMPL")
    if (filters.motivoGlosa && filters.motivoGlosa !== "todos") {
      const motivoTexto = (row.codigoGlosa || (row as any).erroTiss || '').toUpperCase();
      if (!motivoTexto.startsWith(filters.motivoGlosa.toUpperCase())) continue;
    }

    const valorGlosa = parseFloat(String(row.valorGlosa || '0'));
    const valorPago = parseFloat(String(row.valorPago || '0'));
    const valorCobrado = valorGlosa + valorPago;
    const arq = arquivoMap.get(row.arquivoId);

    // Determinar motivoGlosa: priorizar codigoGlosa, fallback para erroTiss
    let motivoGlosaFinal: string;
    if (codigoGlosaStr) {
      motivoGlosaFinal = enriquecerCodigoGlosa(codigoGlosaStr);
    } else if (erroTissStr) {
      // erroTiss da Unimed vem no formato "CODIGO-DESCRICAO" ex: "2012-COBRANÇA DE MATERIAL INCOMPATÍVEL..."
      motivoGlosaFinal = erroTissStr;
    } else {
      motivoGlosaFinal = 'Não informado';
    }

    itensGlosados.push({
      id: row.id,
      codigo: row.codigoItem || '',
      descricao: row.descricaoItem || '',
      tipo,
      pacienteNome: row.nomeBeneficiario || '',
      pacienteCarteirinha: row.carteiraBeneficiario || '',
      guiaNumero: row.numeroGuia || '',
      dataExecucao: row.dataExecucao ? new Date(row.dataExecucao) : null,
      valorCobrado,
      valorPago,
      valorGlosado: valorGlosa,
      motivoGlosa: motivoGlosaFinal,
      codigoGlosa: codigoGlosaNum,
      convenioId: row.convenioId || 0,
      convenioNome: convenioMap.get(row.convenioId || 0) || 'Desconhecido',
      arquivoId: row.arquivoId,
      arquivoNome: arq?.nome || '',
      dataReferencia: row.dataReferencia ? new Date(row.dataReferencia) : null,
      nomeMedico: '',
      crmMedico: '',
      recursoStatus: (row as any).recursoStatus || 'sem_recurso',
      recursoId: (row as any).recursoId || null,
      classificacaoGlosa: (row as any).classificacaoGlosa || 'pendente',
      classificacaoConfianca: (row as any).classificacaoConfianca || null,
      classificacaoMotivo: (row as any).classificacaoMotivo || null,
    });

    totalValorGlosado += valorGlosa;
    totalValorCobrado += valorCobrado;

    if (!resumoPorTipo[tipo]) resumoPorTipo[tipo] = { quantidade: 0, valorGlosado: 0 };
    resumoPorTipo[tipo].quantidade++;
    resumoPorTipo[tipo].valorGlosado += valorGlosa;

    const motivoKey = codigoGlosaNum || codigoGlosaStr.substring(0, 50);
    if (!resumoPorMotivo[motivoKey]) resumoPorMotivo[motivoKey] = { quantidade: 0, valorGlosado: 0 };
    resumoPorMotivo[motivoKey].quantidade++;
    resumoPorMotivo[motivoKey].valorGlosado += valorGlosa;

    // Resumo por motivo textual (para filtro por motivo)
    const motivoTextoKey = (codigoGlosaStr || (row as any).erroTiss || 'Não informado').toUpperCase().trim();
    if (!resumoPorMotivoTexto[motivoTextoKey]) resumoPorMotivoTexto[motivoTextoKey] = { quantidade: 0, valorGlosado: 0 };
    resumoPorMotivoTexto[motivoTextoKey].quantidade++;
    resumoPorMotivoTexto[motivoTextoKey].valorGlosado += valorGlosa;
  }

  const total = itensGlosados.length;
  const offset = (filters.page - 1) * filters.pageSize;
  const paginatedItems = itensGlosados.slice(offset, offset + filters.pageSize);

  const tipoLabels: { [key: string]: string } = {
    exame: "Exames", mat_med: "Mat/Med", procedimento: "Procedimentos",
    taxa: "Taxas", diaria: "Diárias", outros: "Outros",
  };

  const resumo: ResumoItensGlosados = {
    totalItens: total,
    totalValorGlosado,
    totalValorCobrado,
    percentualGlosa: totalValorCobrado > 0 ? (totalValorGlosado / totalValorCobrado) * 100 : 0,
    porTipo: Object.entries(resumoPorTipo)
      .map(([tipo, data]) => ({ tipo: tipoLabels[tipo] || tipo, quantidade: data.quantidade, valorGlosado: data.valorGlosado }))
      .sort((a, b) => b.valorGlosado - a.valorGlosado),
    porMotivo: Object.entries(resumoPorMotivo)
      .map(([motivo, data]) => ({ motivo, quantidade: data.quantidade, valorGlosado: data.valorGlosado }))
      .sort((a, b) => b.valorGlosado - a.valorGlosado)
      .slice(0, 10),
    porMotivoTexto: Object.entries(resumoPorMotivoTexto)
      .map(([motivo, data]) => ({ motivo, quantidade: data.quantidade, valorGlosado: data.valorGlosado }))
      .sort((a, b) => b.quantidade - a.quantidade)
      .slice(0, 30),
  };

  // Calcular alertas de prazo de recurso
  const alertasPrazo: Array<{ convenio: string; convenioId: number; quantidade: number; valor: number; diasRestantes: number; dataLimite: Date }> = [];
  const itensPendentes = itensGlosados.filter(item => item.classificacaoGlosa === "pendente" || !item.classificacaoGlosa);

  let conveniosPrazoMap = new Map<number, number>();
  if (convenioIds.length > 0) {
    const conveniosComPrazo = await db.select().from(convenios).where(inArray(convenios.id, convenioIds));
    conveniosPrazoMap = new Map(conveniosComPrazo.map(c => [c.id, c.prazoRecursoGlosa || 30]));
  }

  const alertasPorConvenio = new Map<number, { convenio: string; quantidade: number; valor: number; dataMaisAntiga: Date | null }>();
  for (const item of itensPendentes) {
    const cId = item.convenioId;
    if (!cId) continue;
    const existente = alertasPorConvenio.get(cId);
    const arq = arquivoMap.get(item.arquivoId);
    const dataRef = arq?.dataPagamento || item.dataReferencia;

    if (existente) {
      existente.quantidade++;
      existente.valor += item.valorGlosado || 0;
      if (dataRef && (!existente.dataMaisAntiga || dataRef < existente.dataMaisAntiga)) {
        existente.dataMaisAntiga = dataRef;
      }
    } else {
      alertasPorConvenio.set(cId, {
        convenio: convenioMap.get(cId) || "Desconhecido",
        quantidade: 1,
        valor: item.valorGlosado || 0,
        dataMaisAntiga: dataRef || null,
      });
    }
  }

  // Calcular dias restantes e filtrar alertas relevantes
  const hoje = new Date();
  for (const [convenioId, dados] of Array.from(alertasPorConvenio.entries())) {
    if (!dados.dataMaisAntiga) continue;

    const prazo = conveniosPrazoMap.get(convenioId) || 30;
    const dataLimite = new Date(dados.dataMaisAntiga);
    dataLimite.setDate(dataLimite.getDate() + prazo);

    const diasRestantes = Math.ceil((dataLimite.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));

    // Mostrar alerta se faltam 15 dias ou menos
    if (diasRestantes <= 15 && diasRestantes >= 0) {
      alertasPrazo.push({
        convenio: dados.convenio,
        convenioId,
        quantidade: dados.quantidade,
        valor: dados.valor,
        diasRestantes,
        dataLimite,
      });
    }
  }

  // Ordenar por dias restantes (mais urgentes primeiro)
  alertasPrazo.sort((a, b) => a.diasRestantes - b.diasRestantes);

  return { items: paginatedItems, total, resumo, alertasPrazo };
}


// ============ CLASSIFICAÇÃO E APRENDIZADO DE GLOSAS ============

/**
 * Registra uma decisão de glosa (aceitar ou recursar) para aprendizado
 */
export async function registrarDecisaoGlosa(decisao: InsertDecisaoGlosa): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(decisoesGlosa).values(decisao);
    return Number(result[0].insertId);
  } catch (error) {
    console.error("[Database] Erro ao registrar decisão de glosa:", error);
    return null;
  }
}

/**
 * Atualiza a classificação de um procedimento
 */
export async function atualizarClassificacaoProcedimento(
  procedimentoId: number,
  classificacao: "pendente" | "aceitar" | "recursar" | "auto_aceitar" | "auto_recursar",
  confianca?: number,
  motivo?: string,
  motivoAceite?: string
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    const updateData: any = {
      classificacaoGlosa: classificacao,
      classificacaoConfianca: confianca || null,
      classificacaoMotivo: motivo || null,
    };

    // Se for aceitar, registrar o motivo do aceite e a data
    if (classificacao === "aceitar" || classificacao === "auto_aceitar") {
      updateData.motivoAceite = motivoAceite || null;
      updateData.dataAceite = new Date();
    } else {
      // Se mudar de aceitar para outro status, limpar os campos
      updateData.motivoAceite = null;
      updateData.dataAceite = null;
    }

    await db.update(demonstrativo)
      .set(updateData)
      .where(eq(demonstrativo.id, procedimentoId));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar classificação:", error);
    return false;
  }
}

/**
 * Atualiza classificação de glosa na tabela demonstrativo
 */
export async function atualizarClassificacaoDemonstrativo(
  demonstrativoId: number,
  classificacao: "pendente" | "aceitar" | "recursar" | "auto_aceitar" | "auto_recursar",
  confianca?: number,
  motivo?: string,
  motivoAceite?: string
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    const updateData: any = {
      classificacaoGlosa: classificacao,
      classificacaoConfianca: confianca || null,
      classificacaoMotivo: motivo || null,
    };

    if (classificacao === "aceitar" || classificacao === "auto_aceitar") {
      updateData.motivoAceite = motivoAceite || null;
      updateData.dataAceite = new Date();
    } else {
      updateData.motivoAceite = null;
      updateData.dataAceite = null;
    }

    await db.update(demonstrativo)
      .set(updateData)
      .where(eq(demonstrativo.id, demonstrativoId));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar classificação demonstrativo:", error);
    return false;
  }
}

/**
 * Busca um item do demonstrativo por ID
 */
export async function getDemonstrativoById(id: number) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(demonstrativo).where(eq(demonstrativo.id, id)).limit(1);
  return rows[0] || null;
}

/**
 * Busca histórico de decisões para um código de glosa específico
 */
export async function buscarHistoricoDecisoes(
  codigoGlosa: string,
  convenioId: number | undefined,
  estabelecimentoId: number,
): Promise<{
  totalDecisoes: number;
  totalAceitas: number;
  totalRecursadas: number;
  totalDeferidas: number;
  totalIndeferidas: number;
  taxaSucessoRecurso: number;
  decisaoRecomendada: "aceitar" | "recursar" | "pendente";
  confianca: number;
  motivosComuns: string[];
}> {
  const db = await getDb();
  if (!db) {
    return {
      totalDecisoes: 0,
      totalAceitas: 0,
      totalRecursadas: 0,
      totalDeferidas: 0,
      totalIndeferidas: 0,
      taxaSucessoRecurso: 0,
      decisaoRecomendada: "pendente",
      confianca: 0,
      motivosComuns: [],
    };
  }

  try {
    const conditions = [
      eq(decisoesGlosa.codigoGlosa, codigoGlosa),
      or(
        eq(demonstrativo.estabelecimentoId, estabelecimentoId),
        eq(recursosGlosa.estabelecimentoId, estabelecimentoId),
      )!,
    ];
    if (convenioId) {
      conditions.push(eq(decisoesGlosa.convenioId, convenioId));
    }

    const decisoes = await db.select({
        decisao: decisoesGlosa.decisao,
        resultadoRecurso: decisoesGlosa.resultadoRecurso,
        motivoDecisao: decisoesGlosa.motivoDecisao,
      })
      .from(decisoesGlosa)
      .leftJoin(demonstrativo, eq(decisoesGlosa.procedimentoId, demonstrativo.id))
      .leftJoin(recursosGlosa, eq(decisoesGlosa.recursoId, recursosGlosa.id))
      .where(and(...conditions));

    const totalDecisoes = decisoes.length;
    const totalAceitas = decisoes.filter(d => d.decisao === "aceitar").length;
    const totalRecursadas = decisoes.filter(d => d.decisao === "recursar").length;
    const totalDeferidas = decisoes.filter(d => d.resultadoRecurso === "deferido" || d.resultadoRecurso === "deferido_parcial").length;
    const totalIndeferidas = decisoes.filter(d => d.resultadoRecurso === "indeferido").length;

    // Calcular taxa de sucesso de recursos
    const recursosFinalizados = totalDeferidas + totalIndeferidas;
    const taxaSucessoRecurso = recursosFinalizados > 0 ? (totalDeferidas / recursosFinalizados) * 100 : 0;

    // Determinar decisão recomendada com base no histórico
    let decisaoRecomendada: "aceitar" | "recursar" | "pendente" = "pendente";
    let confianca = 0;

    if (totalDecisoes >= 3) {
      // Se temos pelo menos 3 decisões, podemos fazer uma recomendação
      if (taxaSucessoRecurso >= 70) {
        // Alta taxa de sucesso em recursos - recomendar recursar
        decisaoRecomendada = "recursar";
        confianca = Math.min(95, 50 + taxaSucessoRecurso * 0.5);
      } else if (taxaSucessoRecurso <= 30 && recursosFinalizados >= 2) {
        // Baixa taxa de sucesso - recomendar aceitar
        decisaoRecomendada = "aceitar";
        confianca = Math.min(95, 50 + (100 - taxaSucessoRecurso) * 0.5);
      } else if (totalAceitas > totalRecursadas * 2) {
        // Maioria das decisões foi aceitar
        decisaoRecomendada = "aceitar";
        confianca = Math.min(80, (totalAceitas / totalDecisoes) * 100);
      } else if (totalRecursadas > totalAceitas * 2) {
        // Maioria das decisões foi recursar
        decisaoRecomendada = "recursar";
        confianca = Math.min(80, (totalRecursadas / totalDecisoes) * 100);
      }
    }

    // Coletar motivos comuns
    const motivosComuns = decisoes
      .filter(d => d.motivoDecisao)
      .map(d => d.motivoDecisao!)
      .slice(0, 5);

    return {
      totalDecisoes,
      totalAceitas,
      totalRecursadas,
      totalDeferidas,
      totalIndeferidas,
      taxaSucessoRecurso,
      decisaoRecomendada,
      confianca,
      motivosComuns,
    };
  } catch (error) {
    console.error("[Database] Erro ao buscar histórico de decisões:", error);
    return {
      totalDecisoes: 0,
      totalAceitas: 0,
      totalRecursadas: 0,
      totalDeferidas: 0,
      totalIndeferidas: 0,
      taxaSucessoRecurso: 0,
      decisaoRecomendada: "pendente",
      confianca: 0,
      motivosComuns: [],
    };
  }
}

/**
 * Classifica automaticamente glosas com base no histórico
 */
export async function classificarGlosasAutomaticamente(
  estabelecimentoId: number,
  convenioId?: number,
  limiteConfianca: number = 70
): Promise<{ classificados: number; erros: number }> {
  const db = await getDb();
  if (!db) return { classificados: 0, erros: 0 };

  let classificados = 0;
  let erros = 0;

  try {
    // Buscar procedimentos glosados pendentes de classificação
    const conditions = [
      eq(demonstrativo.classificacaoGlosa, "pendente"),
      eq(demonstrativo.estabelecimentoId, estabelecimentoId),
    ];

    const procs = await db.select()
      .from(demonstrativo)
      .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
      .where(and(...conditions))
      .limit(500);

    for (const { demonstrativo: proc, arquivos: arq } of procs) {
      if (convenioId && arq.convenioId !== convenioId) continue;

      const extras = ((proc as any).dadosExtras || {}) as Record<string, unknown>;
      const motivoGlosa = (extras.motivoGlosa || extras['Erro TISS'] || extras.cod_glosa || extras['COD. GLOSA'] || "") as string;
      const codigoGlosa = motivoGlosa.match(/^(\d+)/)?.[1] || "";

      if (!codigoGlosa) continue;

      // Buscar histórico para este código de glosa
      const historico = await buscarHistoricoDecisoes(codigoGlosa, arq.convenioId, estabelecimentoId);

      if (historico.confianca >= limiteConfianca && historico.decisaoRecomendada !== "pendente") {
        const classificacao = historico.decisaoRecomendada === "aceitar" ? "auto_aceitar" : "auto_recursar";
        const sucesso = await atualizarClassificacaoProcedimento(
          proc.id,
          classificacao,
          Math.round(historico.confianca),
          `Classificado automaticamente com base em ${historico.totalDecisoes} decisões anteriores. Taxa de sucesso: ${historico.taxaSucessoRecurso.toFixed(1)}%`
        );

        if (sucesso) {
          classificados++;
        } else {
          erros++;
        }
      }
    }

    return { classificados, erros };
  } catch (error) {
    console.error("[Database] Erro ao classificar glosas automaticamente:", error);
    return { classificados, erros };
  }
}

/**
 * Busca sugestão de classificação para um item específico
 */
export async function sugerirClassificacaoGlosa(
  codigoGlosa: string,
  convenioId: number,
  estabelecimentoId: number,
  codigoProcedimento?: string
): Promise<{
  sugestao: "aceitar" | "recursar" | "pendente";
  confianca: number;
  baseadoEm: number;
  taxaSucessoRecurso: number;
  motivo: string;
}> {
  const historico = await buscarHistoricoDecisoes(codigoGlosa, convenioId, estabelecimentoId);

  let motivo = "";
  if (historico.decisaoRecomendada === "aceitar") {
    motivo = `Recomendado aceitar: ${historico.totalAceitas} de ${historico.totalDecisoes} decisões anteriores foram aceitas.`;
    if (historico.taxaSucessoRecurso < 30 && historico.totalIndeferidas > 0) {
      motivo += ` Taxa de sucesso em recursos: apenas ${historico.taxaSucessoRecurso.toFixed(0)}%.`;
    }
  } else if (historico.decisaoRecomendada === "recursar") {
    motivo = `Recomendado recursar: ${historico.totalRecursadas} de ${historico.totalDecisoes} decisões anteriores foram recursadas.`;
    if (historico.taxaSucessoRecurso >= 70) {
      motivo += ` Taxa de sucesso em recursos: ${historico.taxaSucessoRecurso.toFixed(0)}%.`;
    }
  } else {
    motivo = `Sem dados suficientes para recomendação (${historico.totalDecisoes} decisões registradas).`;
  }

  return {
    sugestao: historico.decisaoRecomendada,
    confianca: historico.confianca,
    baseadoEm: historico.totalDecisoes,
    taxaSucessoRecurso: historico.taxaSucessoRecurso,
    motivo,
  };
}

/**
 * Atualiza resultado de recurso e registra para aprendizado
 */
export async function atualizarResultadoRecurso(
  recursoId: number,
  resultado: "deferido" | "deferido_parcial" | "indeferido",
  valorRecuperado?: number
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    // Atualizar decisões de glosa relacionadas
    await db.update(decisoesGlosa)
      .set({
        resultadoRecurso: resultado,
        valorRecuperado: valorRecuperado?.toString() || null,
      })
      .where(eq(decisoesGlosa.recursoId, recursoId));

    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar resultado de recurso:", error);
    return false;
  }
}


/**
 * Atualiza o status dos procedimentos vinculados a um recurso
 */
export async function atualizarStatusProcedimentosPorRecurso(
  recursoId: number,
  novoStatus: "recurso_criado" | "recurso_enviado" | "recurso_deferido" | "recurso_indeferido"
): Promise<boolean> {
  const dbConn = await getDb();
  if (!dbConn) return false;

  try {
    // Buscar todos os procedimentos vinculados a este recurso
    await dbConn.update(demonstrativo)
      .set({
        recursoStatus: novoStatus,
      })
      .where(eq(demonstrativo.recursoId, recursoId));

    console.log(`[Database] Status dos procedimentos do recurso ${recursoId} atualizado para ${novoStatus}`);
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar status dos procedimentos por recurso:", error);
    return false;
  }
}


// ============ TABELAS DE PREÇOS FUNCTIONS ============

/**
 * Lista tabelas de preços por convênio e tipo
 */
export async function getTabelasPreco(filtros: {
    convenioId?: number;
    estabelecimentoId?: number;
    tipo?: "diarias" | "mat_med" | "taxas" | "procedimentos";
    procedimentoFonte?: ProcedimentoFonte;
    codigo?: string;
  nome?: string;
  apenasVigentes?: boolean;
  page?: number;
  limit?: number;
}) {
  const dbConn = await getDb();
  if (!dbConn) return { items: [], total: 0 };

  try {
    const conditions = [];

    if (filtros.convenioId) {
      conditions.push(eq(tabelasPreco.convenioId, filtros.convenioId));
    }
    // Filtrar por estabelecimento: mostrar tabelas do estabelecimento ou tabelas globais (estabelecimentoId = null)
    if (filtros.estabelecimentoId) {
      conditions.push(
        or(
          eq(tabelasPreco.estabelecimentoId, filtros.estabelecimentoId),
          isNull(tabelasPreco.estabelecimentoId)
        )
      );
    }
    if (filtros.tipo) {
      conditions.push(eq(tabelasPreco.tipo, filtros.tipo));
    }
    if (filtros.procedimentoFonte) {
      conditions.push(
        filtros.procedimentoFonte === "site"
          ? or(eq(tabelasPreco.procedimentoFonte, "site"), isNull(tabelasPreco.procedimentoFonte))
          : eq(tabelasPreco.procedimentoFonte, filtros.procedimentoFonte),
      );
    }
    if (filtros.codigo) {
      conditions.push(
        or(
          like(tabelasPreco.codigo, `%${filtros.codigo}%`),
          like(tabelasPreco.codigoAlternativo, `%${filtros.codigo}%`),
        )!,
      );
    }
    if (filtros.nome) {
      conditions.push(like(tabelasPreco.nome, `%${filtros.nome}%`));
    }
    if (filtros.apenasVigentes) {
      const hoje = new Date();
      conditions.push(lte(tabelasPreco.vigenciaInicio, hoje));
      // Campo vigenciaFim removido - agora só verifica se a vigência já iniciou
    }
    conditions.push(eq(tabelasPreco.ativo, "sim"));

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Contar total
    const countResult = await dbConn.select({ count: sql<number>`count(*)` })
      .from(tabelasPreco)
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    // Buscar itens com paginação
    const page = filtros.page || 1;
    const limit = filtros.limit || 50;
    const offset = (page - 1) * limit;

    const items = await dbConn.select()
      .from(tabelasPreco)
      .where(whereClause)
      .orderBy(desc(tabelasPreco.createdAt))
      .limit(limit)
      .offset(offset);

    return { items, total };
  } catch (error) {
    console.error("[Database] Erro ao buscar tabelas de preços:", error);
    return { items: [], total: 0 };
  }
}

/**
 * Busca um item da tabela de preços por ID
 */
export async function getTabelaPrecoById(id: number) {
  const dbConn = await getDb();
  if (!dbConn) return null;

  try {
    const result = await dbConn.select()
      .from(tabelasPreco)
      .where(eq(tabelasPreco.id, id))
      .limit(1);
    return result[0] || null;
  } catch (error) {
    console.error("[Database] Erro ao buscar tabela de preço por ID:", error);
    return null;
  }
}

/**
 * Cria um novo item na tabela de preços
 */
export async function createTabelaPreco(data: InsertTabelaPreco): Promise<number | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;

  try {
    const result = await dbConn.insert(tabelasPreco).values(data);
    return result[0].insertId;
  } catch (error) {
    console.error("[Database] Erro ao criar tabela de preço:", error);
    return null;
  }
}

/**
 * Cria múltiplos itens na tabela de preços (importação em lote)
 */
export async function createTabelasPrecoEmLote(items: InsertTabelaPreco[]): Promise<{ inseridos: number; erros: number }> {
  const dbConn = await getDb();
  if (!dbConn) return { inseridos: 0, erros: 0 };

  let inseridos = 0;
  let erros = 0;

  try {
    // Inserir em lotes de 500
    const batchSize = 500;
    for (let i = 0; i < items.length; i += batchSize) {
      const batch = items.slice(i, i + batchSize);
      try {
        await dbConn.insert(tabelasPreco).values(batch);
        inseridos += batch.length;
      } catch (error) {
        console.error(`[Database] Erro ao inserir lote ${i / batchSize + 1}:`, error);
        // Uma linha inválida não deve impedir a gravação das demais linhas
        // válidas do arquivo (por exemplo, uma descrição acima do limite antigo).
        for (const item of batch) {
          try {
            await dbConn.insert(tabelasPreco).values(item);
            inseridos += 1;
          } catch (itemError) {
            console.error(`[Database] Erro ao inserir item ${item.codigo}:`, itemError);
            erros += 1;
          }
        }
      }
    }
    return { inseridos, erros };
  } catch (error) {
    console.error("[Database] Erro ao criar tabelas de preço em lote:", error);
    return { inseridos, erros: items.length };
  }
}

/**
 * Atualiza um item da tabela de preços
 */
export async function updateTabelaPreco(id: number, data: Partial<InsertTabelaPreco>): Promise<boolean> {
  const dbConn = await getDb();
  if (!dbConn) return false;

  try {
    await dbConn.update(tabelasPreco)
      .set(data)
      .where(eq(tabelasPreco.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar tabela de preço:", error);
    return false;
  }
}

/**
 * Desativa um item da tabela de preços (soft delete)
 */
export async function deleteTabelaPreco(id: number): Promise<boolean> {
  const dbConn = await getDb();
  if (!dbConn) return false;

  try {
    await dbConn.update(tabelasPreco)
      .set({ ativo: "nao" })
      .where(eq(tabelasPreco.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao desativar tabela de preço:", error);
    return false;
  }
}

/**
 * Desativa todos os itens de uma tabela de preços por convênio e tipo
 */
export async function desativarTabelasPreco(
  convenioId: number,
  tipo: string,
  procedimentoFonte?: ProcedimentoFonte,
  estabelecimentoId?: number | null,
): Promise<boolean> {
  const dbConn = await getDb();
  if (!dbConn) return false;

  try {
    const conditions = [
      eq(tabelasPreco.convenioId, convenioId),
      eq(tabelasPreco.tipo, tipo as any),
    ];
    if (procedimentoFonte) {
      conditions.push(
        procedimentoFonte === "site"
          ? or(eq(tabelasPreco.procedimentoFonte, "site"), isNull(tabelasPreco.procedimentoFonte))!
          : eq(tabelasPreco.procedimentoFonte, procedimentoFonte),
      );
    }
    if (estabelecimentoId !== undefined) {
      if (typeof estabelecimentoId === "number" && estabelecimentoId > 0) {
        conditions.push(eq(tabelasPreco.estabelecimentoId, estabelecimentoId));
      } else if (estabelecimentoId === null) {
        conditions.push(isNull(tabelasPreco.estabelecimentoId));
      }
    }
    await dbConn.update(tabelasPreco)
      .set({ ativo: "nao" })
      .where(and(...conditions));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao desativar tabelas de preço:", error);
    return false;
  }
}

/**
 * Registra uma alteração no histórico de preços
 */
export async function registrarHistoricoPreco(data: {
  tabelaPrecoId: number;
  userId: number;
  tipoAlteracao: "criacao" | "edicao" | "exclusao" | "importacao";
  valorAnterior?: string | null;
  vigenciaInicioAnterior?: Date | null;
  nomeAnterior?: string | null;
  codigoAnterior?: string | null;
  valorNovo?: string | null;
  vigenciaInicioNovo?: Date | null;
  nomeNovo?: string | null;
  codigoNovo?: string | null;
  observacao?: string | null;
}): Promise<number | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;

  try {
    const result = await dbConn.insert(historicoPrecos).values({
      tabelaPrecoId: data.tabelaPrecoId,
      userId: data.userId,
      tipoAlteracao: data.tipoAlteracao,
      valorAnterior: data.valorAnterior || null,
      vigenciaInicioAnterior: data.vigenciaInicioAnterior || null,
      nomeAnterior: data.nomeAnterior || null,
      codigoAnterior: data.codigoAnterior || null,
      valorNovo: data.valorNovo || null,
      vigenciaInicioNovo: data.vigenciaInicioNovo || null,
      nomeNovo: data.nomeNovo || null,
      codigoNovo: data.codigoNovo || null,
      observacao: data.observacao || null,
    });
    return result[0].insertId;
  } catch (error) {
    console.error("[Database] Erro ao registrar histórico de preço:", error);
    return null;
  }
}

/**
 * Busca histórico de alterações de um item de tabela de preço
 */
export async function getHistoricoPreco(tabelaPrecoId: number): Promise<any[]> {
  const dbConn = await getDb();
  if (!dbConn) return [];

  try {
    const result = await dbConn.select({
      id: historicoPrecos.id,
      tabelaPrecoId: historicoPrecos.tabelaPrecoId,
      userId: historicoPrecos.userId,
      userName: users.name,
      userEmail: users.email,
      tipoAlteracao: historicoPrecos.tipoAlteracao,
      valorAnterior: historicoPrecos.valorAnterior,
      vigenciaInicioAnterior: historicoPrecos.vigenciaInicioAnterior,
      nomeAnterior: historicoPrecos.nomeAnterior,
      codigoAnterior: historicoPrecos.codigoAnterior,
      valorNovo: historicoPrecos.valorNovo,
      vigenciaInicioNovo: historicoPrecos.vigenciaInicioNovo,
      nomeNovo: historicoPrecos.nomeNovo,
      codigoNovo: historicoPrecos.codigoNovo,
      observacao: historicoPrecos.observacao,
      createdAt: historicoPrecos.createdAt,
    })
      .from(historicoPrecos)
      .leftJoin(users, eq(historicoPrecos.userId, users.id))
      .where(eq(historicoPrecos.tabelaPrecoId, tabelaPrecoId))
      .orderBy(desc(historicoPrecos.createdAt));

    return result;
  } catch (error) {
    console.error("[Database] Erro ao buscar histórico de preço:", error);
    return [];
  }
}

/**
 * Busca histórico de alterações de preços por convênio (para relatórios)
 */
export async function getHistoricoPrecosPorConvenio(
  convenioId: number,
  filtros?: {
    tipo?: string;
    dataInicio?: Date;
    dataFim?: Date;
    userId?: number;
    tipoAlteracao?: string;
    page?: number;
    limit?: number;
  }
): Promise<{ items: any[]; total: number }> {
  const dbConn = await getDb();
  if (!dbConn) return { items: [], total: 0 };

  try {
    // Primeiro, buscar os IDs das tabelas de preço deste convênio
    const tabelasIds = await dbConn.select({ id: tabelasPreco.id })
      .from(tabelasPreco)
      .where(eq(tabelasPreco.convenioId, convenioId));

    if (tabelasIds.length === 0) {
      return { items: [], total: 0 };
    }

    const ids = tabelasIds.map(t => t.id);

    // Construir condições de filtro
    const conditions: any[] = [inArray(historicoPrecos.tabelaPrecoId, ids)];

    if (filtros?.dataInicio) {
      conditions.push(gte(historicoPrecos.createdAt, filtros.dataInicio));
    }
    if (filtros?.dataFim) {
      conditions.push(lte(historicoPrecos.createdAt, filtros.dataFim));
    }
    if (filtros?.userId) {
      conditions.push(eq(historicoPrecos.userId, filtros.userId));
    }
    if (filtros?.tipoAlteracao) {
      conditions.push(eq(historicoPrecos.tipoAlteracao, filtros.tipoAlteracao as any));
    }

    const whereClause = and(...conditions);

    // Contar total
    const countResult = await dbConn.select({ count: sql<number>`count(*)` })
      .from(historicoPrecos)
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    // Buscar itens com paginação
    const page = filtros?.page || 1;
    const limit = filtros?.limit || 50;
    const offset = (page - 1) * limit;

    const items = await dbConn.select({
      id: historicoPrecos.id,
      tabelaPrecoId: historicoPrecos.tabelaPrecoId,
      userId: historicoPrecos.userId,
      userName: users.name,
      userEmail: users.email,
      tipoAlteracao: historicoPrecos.tipoAlteracao,
      valorAnterior: historicoPrecos.valorAnterior,
      vigenciaInicioAnterior: historicoPrecos.vigenciaInicioAnterior,
      nomeAnterior: historicoPrecos.nomeAnterior,
      codigoAnterior: historicoPrecos.codigoAnterior,
      valorNovo: historicoPrecos.valorNovo,
      vigenciaInicioNovo: historicoPrecos.vigenciaInicioNovo,
      nomeNovo: historicoPrecos.nomeNovo,
      codigoNovo: historicoPrecos.codigoNovo,
      observacao: historicoPrecos.observacao,
      createdAt: historicoPrecos.createdAt,
      // Dados do item da tabela de preço
      itemCodigo: tabelasPreco.codigo,
      itemNome: tabelasPreco.nome,
      itemTipo: tabelasPreco.tipo,
    })
      .from(historicoPrecos)
      .leftJoin(users, eq(historicoPrecos.userId, users.id))
      .leftJoin(tabelasPreco, eq(historicoPrecos.tabelaPrecoId, tabelasPreco.id))
      .where(whereClause)
      .orderBy(desc(historicoPrecos.createdAt))
      .limit(limit)
      .offset(offset);

    return { items, total };
  } catch (error) {
    console.error("[Database] Erro ao buscar histórico de preços por convênio:", error);
    return { items: [], total: 0 };
  }
}

/**
 * Busca preço de um item por código e convênio (para uso na conciliação)
 */
export async function getPrecoItem(convenioId: number, codigo: string, tipo?: string): Promise<number | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;

  try {
    const hoje = new Date();
    const conditions = [
      eq(tabelasPreco.convenioId, convenioId),
      eq(tabelasPreco.codigo, codigo),
      eq(tabelasPreco.ativo, "sim"),
      lte(tabelasPreco.vigenciaInicio, hoje),
    ];

    if (tipo) {
      conditions.push(eq(tabelasPreco.tipo, tipo as any));
    }

    const result = await dbConn.select({ valor: tabelasPreco.valor })
      .from(tabelasPreco)
      .where(and(...conditions))
      .limit(1);

    return result[0]?.valor ? parseFloat(result[0].valor) : null;
  } catch (error) {
    console.error("[Database] Erro ao buscar preço de item:", error);
    return null;
  }
}

/**
 * Registra uma importação de tabela de preços
 */
export async function createImportacaoTabela(data: InsertImportacaoTabela): Promise<number | null> {
  const dbConn = await getDb();
  if (!dbConn) return null;

  try {
    const result = await dbConn.insert(importacoesTabela).values(data);
    return result[0].insertId;
  } catch (error) {
    console.error("[Database] Erro ao criar importação de tabela:", error);
    return null;
  }
}

/**
 * Atualiza o status de uma importação de tabela
 */
export async function updateImportacaoTabela(id: number, data: Partial<InsertImportacaoTabela>): Promise<boolean> {
  const dbConn = await getDb();
  if (!dbConn) return false;

  try {
    await dbConn.update(importacoesTabela)
      .set(data)
      .where(eq(importacoesTabela.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar importação de tabela:", error);
    return false;
  }
}

/**
 * Lista histórico de importações de tabelas
 */
export async function getImportacoesTabela(convenioId?: number) {
  const dbConn = await getDb();
  if (!dbConn) return [];

  try {
    const conditions = convenioId ? [eq(importacoesTabela.convenioId, convenioId)] : [];

    const result = await dbConn.select()
      .from(importacoesTabela)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(importacoesTabela.createdAt))
      .limit(100);

    return result;
  } catch (error) {
    console.error("[Database] Erro ao buscar importações de tabela:", error);
    return [];
  }
}

/**
 * Conta itens por tipo de tabela e convênio
 */
export async function contarItensTabelaPreco(convenioId: number, estabelecimentoId?: number) {
  const dbConn = await getDb();
  if (!dbConn) return { diarias: 0, mat_med: 0, taxas: 0, procedimentos: 0 };

  try {
    const conditions = [
      eq(tabelasPreco.convenioId, convenioId),
      eq(tabelasPreco.ativo, "sim")
    ];

    // Filtrar por estabelecimento se especificado
    if (estabelecimentoId) {
      conditions.push(eq(tabelasPreco.estabelecimentoId, estabelecimentoId));
    }

    const result = await dbConn.select({
      tipo: tabelasPreco.tipo,
      count: sql<number>`count(*)`
    })
      .from(tabelasPreco)
      .where(and(...conditions))
      .groupBy(tabelasPreco.tipo);

    const counts = { diarias: 0, mat_med: 0, taxas: 0, procedimentos: 0 };
    result.forEach(r => {
      if (r.tipo in counts) {
        counts[r.tipo as keyof typeof counts] = r.count;
      }
    });

    return counts;
  } catch (error) {
    console.error("[Database] Erro ao contar itens da tabela de preço:", error);
    return { diarias: 0, mat_med: 0, taxas: 0, procedimentos: 0 };
  }
}


// ============ ITENS GLOSADOS ACEITOS ============

interface ItemGlosadoAceito {
  id: number;
  codigo: string;
  descricao: string;
  tipo: string;
  pacienteNome: string;
  pacienteCarteirinha: string;
  guiaNumero: string;
  dataExecucao: Date | null;
  valorCobrado: number;
  valorGlosado: number;
  motivoGlosa: string;
  codigoGlosa: string;
  convenioId: number;
  convenioNome: string;
  arquivoId: number;
  arquivoNome: string;
  dataReferencia: Date | null;
  motivoAceite: string | null;
  dataAceite: Date | null;
}

/**
 * Busca itens glosados que foram aceitos (classificacaoGlosa = 'aceitar') da tabela demonstrativo
 */
export async function getItensGlosadosAceitos(filters: {
  userId?: number;
  convenioId?: number;
  estabelecimentoId?: number;
  dataReferenciaInicio?: Date;
  dataReferenciaFim?: Date;
  dataPagamento?: string;
  search?: string;
  page: number;
  pageSize: number;
}): Promise<{ items: ItemGlosadoAceito[]; total: number; totalValorGlosado: number }> {
  const db = await getDb();
  if (!db) return { items: [], total: 0, totalValorGlosado: 0 };

  // Buscar itens glosados aceitos da tabela demonstrativo (inclui GLOSADO e PARCIAL com glosa)
  const conditions: SQL[] = [
    or(
      eq(demonstrativo.situacaoItem, 'GLOSADO'),
      and(eq(demonstrativo.situacaoItem, 'PARCIAL'), sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`)
    ) as SQL,
    or(eq(demonstrativo.classificacaoGlosa, 'aceitar'), eq(demonstrativo.classificacaoGlosa, 'auto_aceitar')) as SQL,
  ];
  if (filters.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, filters.estabelecimentoId));
  }
  if (filters.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, filters.convenioId));
  }
  if (filters.dataReferenciaInicio) {
    conditions.push(gte(demonstrativo.dataReferencia, filters.dataReferenciaInicio));
  }
  if (filters.dataReferenciaFim) {
    conditions.push(lte(demonstrativo.dataReferencia, filters.dataReferenciaFim));
  }
  if (filters.dataPagamento) {
    // Filtro por mês/ano (formato "YYYY-MM" do input type="month")
    if (filters.dataPagamento.length === 7) {
      // Formato YYYY-MM - buscar todo o mês
      const [ano, mes] = filters.dataPagamento.split('-');
      const primeiroDia = `${ano}-${mes}-01`;
      const ultimoDia = `${ano}-${mes}-${new Date(parseInt(ano), parseInt(mes), 0).getDate()}`;
      conditions.push(gte(demonstrativo.dataPagamento, primeiroDia));
      conditions.push(lte(demonstrativo.dataPagamento, ultimoDia));
    } else {
      // Formato completo YYYY-MM-DD - buscar data exata (fallback)
      conditions.push(eq(demonstrativo.dataPagamento, filters.dataPagamento));
    }
  }
  if (filters.search) {
    conditions.push(
      or(
        like(demonstrativo.codigoItem, `%${filters.search}%`),
        like(demonstrativo.descricaoItem, `%${filters.search}%`),
        like(demonstrativo.numeroGuia, `%${filters.search}%`),
        like(demonstrativo.nomeBeneficiario, `%${filters.search}%`)
      ) as SQL
    );
  }

  const allRows = await db
    .select()
    .from(demonstrativo)
    .where(and(...conditions))
    .orderBy(desc(demonstrativo.dataAceite), desc(demonstrativo.dataExecucao));

  // Buscar nomes dos convênios
  const convenioIdsSet = new Set(allRows.map(r => r.convenioId).filter(Boolean) as number[]);
  const cIds = Array.from(convenioIdsSet);
  let convenioMap = new Map<number, string>();
  if (cIds.length > 0) {
    const convList = await db.select().from(convenios).where(inArray(convenios.id, cIds));
    convenioMap = new Map(convList.map(c => [c.id, c.nome]));
  }

  // Buscar nomes dos arquivos
  const arqIdsSet = new Set(allRows.map(r => r.arquivoId));
  let arqMap = new Map<number, string>();
  if (arqIdsSet.size > 0) {
    const arqList = await db.select({ id: arquivos.id, nome: arquivos.nome }).from(arquivos).where(inArray(arquivos.id, Array.from(arqIdsSet)));
    arqMap = new Map(arqList.map(a => [a.id, a.nome]));
  }

  const TIPO_MAP: { [key: string]: string } = {
    'EXA': 'exame', 'MAT': 'mat_med', 'MED': 'mat_med', 'CON': 'procedimento', 'HOS': 'diaria',
  };

  const itensAceitos: ItemGlosadoAceito[] = [];
  let totalValorGlosado = 0;

  for (const row of allRows) {
    const valorGlosa = parseFloat(String(row.valorGlosa || '0'));
    const valorPago = parseFloat(String(row.valorPago || '0'));
    const tipo = TIPO_MAP[(row.tipoLancamento || '').toUpperCase()] || determinarTipoProcedimento(row.codigoItem || '', row.descricaoItem || undefined);

    // Para Unimed: quando codigoGlosa é NULL, usar erroTiss como fonte do motivo
    const erroTissStrAceito = (row as any).erroTiss || '';
    const codigoGlosaStr = row.codigoGlosa || '';
    const codigoGlosaEfetivoAceito = codigoGlosaStr || erroTissStrAceito;
    const codigoGlosaNum = codigoGlosaEfetivoAceito.match(/^(\d+)/)?.[1] || '';

    let motivoGlosaAceito: string;
    if (codigoGlosaStr) {
      motivoGlosaAceito = enriquecerCodigoGlosa(codigoGlosaStr);
    } else if (erroTissStrAceito) {
      motivoGlosaAceito = erroTissStrAceito;
    } else {
      motivoGlosaAceito = 'Não informado';
    }

    itensAceitos.push({
      id: row.id,
      codigo: row.codigoItem || '',
      descricao: row.descricaoItem || '',
      tipo,
      pacienteNome: row.nomeBeneficiario || '',
      pacienteCarteirinha: row.carteiraBeneficiario || '',
      guiaNumero: row.numeroGuia || '',
      dataExecucao: row.dataExecucao ? new Date(row.dataExecucao) : null,
      valorCobrado: valorGlosa + valorPago,
      valorGlosado: valorGlosa,
      motivoGlosa: motivoGlosaAceito,
      codigoGlosa: codigoGlosaNum,
      convenioId: row.convenioId || 0,
      convenioNome: convenioMap.get(row.convenioId || 0) || 'Desconhecido',
      arquivoId: row.arquivoId,
      arquivoNome: arqMap.get(row.arquivoId) || '',
      dataReferencia: row.dataReferencia ? new Date(row.dataReferencia) : null,
      motivoAceite: row.motivoAceite || null,
      dataAceite: row.dataAceite || null,
    });

    totalValorGlosado += valorGlosa;
  }

  const total = itensAceitos.length;
  const offset = (filters.page - 1) * filters.pageSize;
  const paginatedItems = itensAceitos.slice(offset, offset + filters.pageSize);

  return { items: paginatedItems, total, totalValorGlosado };
}


// ==================== REGRAS DE NEGÓCIO ====================

// Criar regra de negócio
export async function createRegraNegocio(data: InsertRegraNegocio) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.insert(regrasNegocio).values(data);
  return result[0].insertId;
}

// Listar regras de negócio
export async function getRegrasNegocio(filters: {
  convenioId?: number;
  estabelecimentoId?: number;
  ativo?: "sim" | "nao";
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  if (filters.convenioId) {
    conditions.push(or(
      eq(regrasNegocio.convenioId, filters.convenioId),
      isNull(regrasNegocio.convenioId)
    ));
  }

  if (filters.estabelecimentoId) {
    conditions.push(or(
      eq(regrasNegocio.estabelecimentoId, filters.estabelecimentoId),
      isNull(regrasNegocio.estabelecimentoId)
    ));
  }

  if (filters.ativo) {
    conditions.push(eq(regrasNegocio.ativo, filters.ativo));
  }

  const query = conditions.length > 0
    ? db.select().from(regrasNegocio).where(and(...conditions)).orderBy(regrasNegocio.prioridade)
    : db.select().from(regrasNegocio).orderBy(regrasNegocio.prioridade);

  return await query;
}

// Obter regra por ID com itens
export async function getRegraNegocioById(id: number) {
  const db = await getDb();
  if (!db) return null;

  const regra = await db.select().from(regrasNegocio).where(eq(regrasNegocio.id, id)).limit(1);
  if (regra.length === 0) return null;

  const itens = await db.select().from(itensRegraNegocio).where(eq(itensRegraNegocio.regraId, id));

  return { ...regra[0], itens };
}

// Atualizar regra de negócio
export async function updateRegraNegocio(id: number, data: Partial<InsertRegraNegocio>) {
  const db = await getDb();
  if (!db) return false;

  await db.update(regrasNegocio).set(data).where(eq(regrasNegocio.id, id));
  return true;
}

// Excluir regra de negócio
export async function deleteRegraNegocio(id: number) {
  const db = await getDb();
  if (!db) return false;

  // Excluir itens primeiro
  await db.delete(itensRegraNegocio).where(eq(itensRegraNegocio.regraId, id));
  // Excluir regra
  await db.delete(regrasNegocio).where(eq(regrasNegocio.id, id));
  return true;
}

// Adicionar item à regra
export async function addItemRegraNegocio(data: InsertItemRegraNegocio) {
  const db = await getDb();
  if (!db) return null;

  // Garantir que toleranciaValor seja uma string válida ou undefined
  const cleanData = {
    ...data,
    toleranciaValor: data.toleranciaValor ? String(data.toleranciaValor) : undefined,
    valorEsperado: data.valorEsperado ? String(data.valorEsperado) : undefined,
  };

  const result = await db.insert(itensRegraNegocio).values(cleanData);
  return result[0].insertId;
}

// Remover item da regra
export async function removeItemRegraNegocio(id: number) {
  const db = await getDb();
  if (!db) return false;

  await db.delete(itensRegraNegocio).where(eq(itensRegraNegocio.id, id));
  return true;
}

// ==================== ALERTAS DE DIVERGÊNCIA ====================

// Criar alerta de divergência
export async function createAlertaDivergencia(data: InsertAlertaDivergencia) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.insert(alertasDivergencia).values(data);
  return result[0].insertId;
}

// Criar múltiplos alertas
export async function createAlertasDivergenciaBatch(alertas: InsertAlertaDivergencia[]) {
  const db = await getDb();
  if (!db || alertas.length === 0) return 0;

  const result = await db.insert(alertasDivergencia).values(alertas);
  return alertas.length;
}

// Listar alertas por arquivo
export async function getAlertasByArquivo(arquivoId: number) {
  const db = await getDb();
  if (!db) return [];

  return await db.select()
    .from(alertasDivergencia)
    .where(eq(alertasDivergencia.arquivoId, arquivoId))
    .orderBy(desc(alertasDivergencia.severidade), alertasDivergencia.createdAt);
}

// Listar alertas pendentes
export async function getAlertasPendentes(filters: {
  convenioId?: number;
  tipoAlerta?: string;
  severidade?: string;
  page?: number;
  pageSize?: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0 };

  const page = filters.page || 1;
  const pageSize = filters.pageSize || 50;

  const conditions = [eq(alertasDivergencia.status, "pendente")];

  if (filters.tipoAlerta) {
    conditions.push(eq(alertasDivergencia.tipoAlerta, filters.tipoAlerta as any));
  }

  if (filters.severidade) {
    conditions.push(eq(alertasDivergencia.severidade, filters.severidade as any));
  }

  // Se filtrar por convênio, fazer join com arquivos
  let query;
  if (filters.convenioId) {
    query = db.select({
      alerta: alertasDivergencia,
      arquivo: arquivos
    })
    .from(alertasDivergencia)
    .innerJoin(arquivos, eq(alertasDivergencia.arquivoId, arquivos.id))
    .where(and(...conditions, eq(arquivos.convenioId, filters.convenioId)))
    .orderBy(desc(alertasDivergencia.severidade), desc(alertasDivergencia.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  } else {
    query = db.select()
      .from(alertasDivergencia)
      .where(and(...conditions))
      .orderBy(desc(alertasDivergencia.severidade), desc(alertasDivergencia.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
  }

  const items = await query;

  // Contar total
  const countResult = await db.select({ count: sql<number>`count(*)` })
    .from(alertasDivergencia)
    .where(and(...conditions));

  return { items, total: countResult[0]?.count || 0 };
}

// Atualizar status do alerta
export async function updateAlertaStatus(
  id: number,
  status: "pendente" | "analisando" | "corrigido" | "ignorado" | "aceito",
  userId?: number,
  observacao?: string
) {
  const db = await getDb();
  if (!db) return false;

  const updateData: any = { status };

  if (status === "corrigido" || status === "ignorado" || status === "aceito") {
    updateData.resolvidoPor = userId;
    updateData.dataResolucao = new Date();
    updateData.observacaoResolucao = observacao;
  }

  await db.update(alertasDivergencia).set(updateData).where(eq(alertasDivergencia.id, id));
  return true;
}

// ==================== COMPARAÇÃO AUTOMÁTICA ====================

// Comparar procedimentos com tabela de preços
export async function compararComTabelaPrecos(arquivoId: number) {
  const db = await getDb();
  if (!db) return { alertas: [], resumo: { total: 0, divergencias: 0, valorDiferenca: 0 } };

  // Buscar arquivo e convênio
  const arquivo = await db.select().from(arquivos).where(eq(arquivos.id, arquivoId)).limit(1);
  if (arquivo.length === 0) return { alertas: [], resumo: { total: 0, divergencias: 0, valorDiferenca: 0 } };

  const convenioId = arquivo[0].convenioId;

  // LIMPAR alertas antigos de comparação de preços para este arquivo antes de criar novos
  await db.delete(alertasDivergencia).where(
    and(
      eq(alertasDivergencia.arquivoId, arquivoId),
      or(
        eq(alertasDivergencia.tipoAlerta, "valor_divergente"),
        eq(alertasDivergencia.tipoAlerta, "codigo_invalido")
      )
    )
  );

  // Buscar procedimentos do arquivo
  const procs = await db.select().from(faturamentoTiss).where(eq(faturamentoTiss.arquivoId, arquivoId));

  // Buscar tabela de preços do convênio (sem filtro de vigência para incluir todas as tabelas ativas)
  // O filtro de vigência pode ser aplicado posteriormente se necessário
  const tabela = await db.select()
    .from(tabelasPreco)
    .where(and(
      eq(tabelasPreco.convenioId, convenioId),
      eq(tabelasPreco.ativo, "sim")
    ));

  // Criar mapa de preços por código
  const precoMap = new Map<string, { valor: number; nome: string; tipo: string }>();
  for (const item of tabela) {
    precoMap.set(item.codigo, {
      valor: parseFloat(item.valor),
      nome: item.nome,
      tipo: item.tipo
    });
  }

  const alertasParaCriar: InsertAlertaDivergencia[] = [];
  let totalDivergencias = 0;
  let valorTotalDiferenca = 0;

  for (const proc of procs) {
    const precoTabela = precoMap.get(proc.codigoItem || "");
    const valorCobrado = parseFloat(proc.valorUnitario || proc.valorFaturado || "0");

    if (!precoTabela) {
      // Código não encontrado na tabela
      alertasParaCriar.push({
        arquivoId,
        procedimentoId: proc.id,
        tipoAlerta: "codigo_invalido",
        severidade: "media",
        titulo: `Código não encontrado na tabela: ${proc.codigoItem}`,
        descricao: `O código ${proc.codigoItem} (${proc.descricaoItem || "Sem descrição"}) não foi encontrado na tabela de preços do convênio.`,
        codigoItem: proc.codigoItem,
        descricaoItem: proc.descricaoItem || undefined,
        guiaNumero: proc.numeroGuiaPrestador || undefined,
        valorCobrado: valorCobrado.toString(),
        sugestaoCorrecao: "Verificar se o código está correto ou adicionar à tabela de preços.",
        status: "pendente"
      });
      totalDivergencias++;
    } else if (Math.abs(valorCobrado - precoTabela.valor) > 0.01) {
      // Valor divergente
      const diferenca = valorCobrado - precoTabela.valor;
      valorTotalDiferenca += Math.abs(diferenca);

      alertasParaCriar.push({
        arquivoId,
        procedimentoId: proc.id,
        tipoAlerta: "valor_divergente",
        severidade: diferenca > 0 ? "alta" : "media",
        titulo: `Valor divergente: ${proc.codigoItem}`,
        descricao: `O valor cobrado (R$ ${valorCobrado.toFixed(2)}) difere do valor da tabela (R$ ${precoTabela.valor.toFixed(2)}). Diferença: R$ ${diferenca.toFixed(2)}`,
        codigoItem: proc.codigoItem,
        descricaoItem: proc.descricaoItem || undefined,
        guiaNumero: proc.numeroGuiaPrestador || undefined,
        valorCobrado: valorCobrado.toString(),
        valorEsperado: precoTabela.valor.toString(),
        diferenca: diferenca.toString(),
        sugestaoCorrecao: diferenca > 0
          ? `Reduzir o valor para R$ ${precoTabela.valor.toFixed(2)} conforme tabela.`
          : `Valor cobrado abaixo da tabela. Verificar se está correto.`,
        status: "pendente"
      });
      totalDivergencias++;
    }
  }

  // Criar alertas em batch
  if (alertasParaCriar.length > 0) {
    await createAlertasDivergenciaBatch(alertasParaCriar);
  }

  return {
    alertas: alertasParaCriar,
    resumo: {
      total: procs.length,
      divergencias: totalDivergencias,
      valorDiferenca: valorTotalDiferenca
    }
  };
}

// Verificar regras de negócio para um arquivo
export async function verificarRegrasNegocio(arquivoId: number) {
  const db = await getDb();
  if (!db) return { alertas: [], resumo: { total: 0, violacoes: 0 } };

  // Buscar arquivo e convênio
  const arquivo = await db.select().from(arquivos).where(eq(arquivos.id, arquivoId)).limit(1);
  if (arquivo.length === 0) return { alertas: [], resumo: { total: 0, violacoes: 0 } };

  const convenioId = arquivo[0].convenioId;
  const estabelecimentoId = arquivo[0].estabelecimentoId;

  // Buscar procedimentos do arquivo
  const procs = await db.select().from(faturamentoTiss).where(eq(faturamentoTiss.arquivoId, arquivoId));

  // Criar mapa de códigos presentes na conta
  const codigosPresentes = new Map<string, { quantidade: number; valor: number; descricao: string }>();
  for (const proc of procs) {
    const existing = codigosPresentes.get(proc.codigoItem || "");
    const valor = parseFloat(proc.valorFaturado || "0");
    if (existing) {
      existing.quantidade += parseFloat(String(proc.quantidade)) || 1;
      existing.valor += valor;
    } else {
      codigosPresentes.set(proc.codigoItem || "", {
        quantidade: parseFloat(String(proc.quantidade)) || 1,
        valor,
        descricao: proc.descricaoItem || ""
      });
    }
  }

  // Buscar regras aplicáveis
  const regras = await db.select()
    .from(regrasNegocio)
    .where(and(
      eq(regrasNegocio.ativo, "sim"),
      or(
        eq(regrasNegocio.convenioId, convenioId),
        isNull(regrasNegocio.convenioId)
      ),
      or(
        eq(regrasNegocio.estabelecimentoId, estabelecimentoId || 0),
        isNull(regrasNegocio.estabelecimentoId)
      )
    ))
    .orderBy(regrasNegocio.prioridade);

  const alertasParaCriar: InsertAlertaDivergencia[] = [];
  let totalViolacoes = 0;

  for (const regra of regras) {
    // Verificar se o procedimento principal está na conta
    const procPrincipal = codigosPresentes.get(regra.codigoProcedimentoPrincipal);

    if (!procPrincipal) continue; // Regra não se aplica a esta conta

    // Buscar itens da regra
    const itensRegra = await db.select()
      .from(itensRegraNegocio)
      .where(eq(itensRegraNegocio.regraId, regra.id));

    for (const itemRegra of itensRegra) {
      const itemPresente = codigosPresentes.get(itemRegra.codigoItem);

      if (regra.tipoVerificacao === "deve_conter" && itemRegra.obrigatorio === "sim") {
        if (!itemPresente) {
          // Item obrigatório não encontrado
          alertasParaCriar.push({
            arquivoId,
            regraId: regra.id,
            tipoAlerta: "item_faltante",
            severidade: "alta",
            titulo: `Item obrigatório faltando: ${itemRegra.codigoItem}`,
            descricao: `A regra "${regra.nome}" exige que o procedimento ${regra.codigoProcedimentoPrincipal} tenha o item ${itemRegra.codigoItem} (${itemRegra.descricaoItem || ""}), mas ele não foi encontrado na conta.`,
            codigoItem: itemRegra.codigoItem,
            descricaoItem: itemRegra.descricaoItem || undefined,
            valorEsperado: itemRegra.valorEsperado?.toString(),
            sugestaoCorrecao: `Adicionar o item ${itemRegra.codigoItem} à conta.`,
            status: "pendente"
          });
          totalViolacoes++;
        } else if (itemRegra.quantidadeMinima && itemPresente.quantidade < itemRegra.quantidadeMinima) {
          // Quantidade insuficiente
          alertasParaCriar.push({
            arquivoId,
            regraId: regra.id,
            tipoAlerta: "quantidade_incorreta",
            severidade: "media",
            titulo: `Quantidade insuficiente: ${itemRegra.codigoItem}`,
            descricao: `A regra "${regra.nome}" exige no mínimo ${itemRegra.quantidadeMinima} unidades de ${itemRegra.codigoItem}, mas foram encontradas apenas ${itemPresente.quantidade}.`,
            codigoItem: itemRegra.codigoItem,
            descricaoItem: itemRegra.descricaoItem || undefined,
            sugestaoCorrecao: `Aumentar a quantidade de ${itemRegra.codigoItem} para ${itemRegra.quantidadeMinima}.`,
            status: "pendente"
          });
          totalViolacoes++;
        }
      } else if (regra.tipoVerificacao === "nao_deve_conter" && itemPresente) {
        // Item proibido encontrado
        alertasParaCriar.push({
          arquivoId,
          regraId: regra.id,
          tipoAlerta: "item_nao_permitido",
          severidade: "alta",
          titulo: `Item não permitido: ${itemRegra.codigoItem}`,
          descricao: `A regra "${regra.nome}" indica que o procedimento ${regra.codigoProcedimentoPrincipal} NÃO deve ter o item ${itemRegra.codigoItem}, mas ele foi encontrado na conta.`,
          codigoItem: itemRegra.codigoItem,
          descricaoItem: itemRegra.descricaoItem || undefined,
          valorCobrado: itemPresente.valor.toString(),
          sugestaoCorrecao: `Remover o item ${itemRegra.codigoItem} da conta.`,
          status: "pendente"
        });
        totalViolacoes++;
      } else if (regra.tipoVerificacao === "quantidade_maxima" && itemPresente) {
        if (itemRegra.quantidadeMaxima && itemPresente.quantidade > itemRegra.quantidadeMaxima) {
          // Quantidade excedida
          alertasParaCriar.push({
            arquivoId,
            regraId: regra.id,
            tipoAlerta: "quantidade_incorreta",
            severidade: "media",
            titulo: `Quantidade excedida: ${itemRegra.codigoItem}`,
            descricao: `A regra "${regra.nome}" permite no máximo ${itemRegra.quantidadeMaxima} unidades de ${itemRegra.codigoItem}, mas foram encontradas ${itemPresente.quantidade}.`,
            codigoItem: itemRegra.codigoItem,
            descricaoItem: itemRegra.descricaoItem || undefined,
            sugestaoCorrecao: `Reduzir a quantidade de ${itemRegra.codigoItem} para ${itemRegra.quantidadeMaxima}.`,
            status: "pendente"
          });
          totalViolacoes++;
        }
      }
    }
  }

  // Criar alertas em batch
  if (alertasParaCriar.length > 0) {
    await createAlertasDivergenciaBatch(alertasParaCriar);
  }

  return {
    alertas: alertasParaCriar,
    resumo: {
      total: regras.length,
      violacoes: totalViolacoes
    }
  };
}

// ==================== PADRÕES DE CONTA (IA) ====================

// Atualizar padrões de conta baseado em contas processadas
export async function atualizarPadroesContas(convenioId: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return;

  // Buscar arquivos do convênio
  const arquivosConvenio = await db.select()
    .from(arquivos)
    .where(and(
      eq(arquivos.convenioId, convenioId),
      eq(arquivos.direcao, "enviado"),
      eq(arquivos.status, "processado")
    ))
    .limit(100); // Últimos 100 arquivos

  if (arquivosConvenio.length === 0) return;

  // Buscar todos os procedimentos desses arquivos
  const arquivoIds = arquivosConvenio.map(a => a.id);
  const todosProcs = await db.select()
    .from(faturamentoTiss)
    .where(inArray(faturamentoTiss.arquivoId, arquivoIds));

  // Agrupar por guia para identificar contas
  const contasPorGuia = new Map<string, typeof todosProcs>();
  for (const proc of todosProcs) {
    const guia = proc.numeroGuiaPrestador || `arquivo_${proc.arquivoId}`;
    const existing = contasPorGuia.get(guia) || [];
    existing.push(proc);
    contasPorGuia.set(guia, existing);
  }

  // Analisar padrões
  const padroes = new Map<string, {
    codigoPrincipal: string;
    descricao: string;
    itensAssociados: Map<string, { codigo: string; descricao: string; ocorrencias: number; valorTotal: number }>;
    totalOcorrencias: number;
    valorTotalContas: number;
  }>();

  for (const [guia, procsGuia] of Array.from(contasPorGuia)) {
    // Identificar procedimento principal (maior valor ou primeiro)
    const procPrincipal = procsGuia.reduce((a: any, b: any) =>
      parseFloat(a.valorTotal || "0") > parseFloat(b.valorTotal || "0") ? a : b
    );

    const key = procPrincipal.codigoItem || "";
    const padrao = padroes.get(key) || {
      codigoPrincipal: procPrincipal.codigoItem || "",
      descricao: procPrincipal.descricaoItem || "",
      itensAssociados: new Map<string, { codigo: string; descricao: string; ocorrencias: number; valorTotal: number }>(),
      totalOcorrencias: 0,
      valorTotalContas: 0
    };

    padrao.totalOcorrencias++;
    padrao.valorTotalContas += procsGuia.reduce((sum: number, p: any) => sum + parseFloat(p.valorTotal || "0"), 0);

    // Registrar itens associados
    for (const proc of procsGuia) {
      if (proc.codigoItem === procPrincipal.codigoItem) continue;

      const item = padrao.itensAssociados.get(proc.codigoItem || "") || {
        codigo: proc.codigoItem || "",
        descricao: proc.descricaoItem || "",
        ocorrencias: 0,
        valorTotal: 0
      };
      item.ocorrencias++;
      item.valorTotal += parseFloat(proc.valorFaturado || "0");
      padrao.itensAssociados.set(proc.codigoItem || "", item);
    }

    padroes.set(key || "", padrao);
  }

  // Salvar padrões no banco
  for (const [codigo, padrao] of Array.from(padroes)) {
    if (padrao.totalOcorrencias < 3) continue; // Ignorar padrões com poucas ocorrências

    type ItemAssociado = { codigo: string; descricao: string; ocorrencias: number; valorTotal: number };
    const itensArray = (Array.from(padrao.itensAssociados.values()) as ItemAssociado[])
      .filter(item => item.ocorrencias >= 2) // Itens que aparecem em pelo menos 2 contas
      .map(item => ({
        codigo: item.codigo,
        descricao: item.descricao,
        frequencia: Math.round((item.ocorrencias / padrao.totalOcorrencias) * 100),
        valorMedio: item.valorTotal / item.ocorrencias
      }))
      .sort((a, b) => b.frequencia - a.frequencia);

    // Verificar se já existe padrão
    const existente = await db.select()
      .from(padroesContas)
      .where(and(
        eq(padroesContas.convenioId, convenioId),
        eq(padroesContas.codigoProcedimentoPrincipal, codigo)
      ))
      .limit(1);

    if (existente.length > 0) {
      // Atualizar
      await db.update(padroesContas)
        .set({
          itensAssociados: itensArray,
          totalOcorrencias: padrao.totalOcorrencias,
          valorMedioConta: (padrao.valorTotalContas / padrao.totalOcorrencias).toFixed(2),
          ultimaAtualizacao: new Date()
        })
        .where(eq(padroesContas.id, existente[0].id));
    } else {
      // Criar
      await db.insert(padroesContas).values({
        convenioId,
        estabelecimentoId,
        codigoProcedimentoPrincipal: codigo,
        descricaoProcedimentoPrincipal: padrao.descricao,
        itensAssociados: itensArray,
        totalOcorrencias: padrao.totalOcorrencias,
        valorMedioConta: (padrao.valorTotalContas / padrao.totalOcorrencias).toFixed(2)
      });
    }
  }
}

// Sugerir itens faltantes baseado em padrões
export async function sugerirItensFaltantes(arquivoId: number) {
  const db = await getDb();
  if (!db) return [];

  // Buscar arquivo e convênio
  const arquivo = await db.select().from(arquivos).where(eq(arquivos.id, arquivoId)).limit(1);
  if (arquivo.length === 0) return [];

  const convenioId = arquivo[0].convenioId;

  // Buscar procedimentos do arquivo
  const procs = await db.select().from(faturamentoTiss).where(eq(faturamentoTiss.arquivoId, arquivoId));

  // Criar set de códigos presentes
  const codigosPresentes = new Set(procs.map(p => p.codigoItem));

  // Buscar padrões para os procedimentos principais
  const sugestoes: Array<{
    codigoPrincipal: string;
    itemSugerido: string;
    descricaoItem: string;
    frequencia: number;
    valorMedio: number;
    motivo: string;
  }> = [];

  for (const proc of procs) {
    const padrao = await db.select()
      .from(padroesContas)
      .where(and(
        eq(padroesContas.convenioId, convenioId),
        eq(padroesContas.codigoProcedimentoPrincipal, proc.codigoItem || "")
      ))
      .limit(1);

    if (padrao.length === 0) continue;

    const itensAssociados = padrao[0].itensAssociados as Array<{
      codigo: string;
      descricao: string;
      frequencia: number;
      valorMedio: number;
    }> || [];

    for (const item of itensAssociados) {
      if (item.frequencia >= 70 && !codigosPresentes.has(item.codigo)) {
        sugestoes.push({
          codigoPrincipal: proc.codigoItem || "",
          itemSugerido: item.codigo,
          descricaoItem: item.descricao,
          frequencia: item.frequencia,
          valorMedio: item.valorMedio,
          motivo: `Este item aparece em ${item.frequencia}% das contas com o procedimento ${proc.codigoItem}`
        });
      }
    }
  }

  return sugestoes;
}

// Resumo de alertas por arquivo
export async function getResumoAlertasArquivo(arquivoId: number) {
  const db = await getDb();
  if (!db) return null;

  const alertas = await db.select()
    .from(alertasDivergencia)
    .where(eq(alertasDivergencia.arquivoId, arquivoId));

  const resumo = {
    total: alertas.length,
    pendentes: 0,
    corrigidos: 0,
    ignorados: 0,
    porTipo: {} as Record<string, number>,
    porSeveridade: {} as Record<string, number>,
    valorTotalDivergencia: 0
  };

  for (const alerta of alertas) {
    if (alerta.status === "pendente") resumo.pendentes++;
    else if (alerta.status === "corrigido") resumo.corrigidos++;
    else if (alerta.status === "ignorado") resumo.ignorados++;

    resumo.porTipo[alerta.tipoAlerta] = (resumo.porTipo[alerta.tipoAlerta] || 0) + 1;
    resumo.porSeveridade[alerta.severidade] = (resumo.porSeveridade[alerta.severidade] || 0) + 1;

    if (alerta.diferenca) {
      resumo.valorTotalDivergencia += Math.abs(parseFloat(alerta.diferenca));
    }
  }

  return resumo;
}


// ============================================
// Histórico de Validações
// ============================================

// ============ HISTÓRICO DE VALIDAÇÕES XML (SQL RAW) ============
// Usando SQL raw queries para evitar conflitos de tipagem com Drizzle ORM

// Nota: As funções de histórico XML serão implementadas com raw SQL queries
// usando a conexão MySQL diretamente para evitar conflitos de tipagem Drizzle
// Por enquanto, mantemos as funções antigas para compatibilidade

// Manter compatibilidade com as funções antigas (Drizzle ORM)
export async function salvarHistoricoValidacao(dados: {
  arquivoId: number;
  convenioId: number;
  userId: number;
  totalItens: number;
  divergenciasPreco: number;
  violacoesRegras: number;
  sugestoesIA: number;
  valorDiferenca: number;
  detalhes: any;
}) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.insert(historicoValidacoes).values({
    arquivoId: dados.arquivoId,
    convenioId: dados.convenioId,
    userId: dados.userId,
    totalItens: dados.totalItens,
    divergenciasPreco: dados.divergenciasPreco,
    violacoesRegras: dados.violacoesRegras,
    sugestoesIA: dados.sugestoesIA,
    valorDiferenca: dados.valorDiferenca.toString(),
    detalhes: dados.detalhes,
    status: "concluida"
  });

  return result;
}

export async function listarHistoricoValidacoes(filtros?: {
  convenioId?: number;
  arquivoId?: number;
  limit?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  let query = db.select().from(historicoValidacoes);

  const conditions = [];
  if (filtros?.convenioId) {
    conditions.push(eq(historicoValidacoes.convenioId, filtros.convenioId));
  }
  if (filtros?.arquivoId) {
    conditions.push(eq(historicoValidacoes.arquivoId, filtros.arquivoId));
  }

  if (conditions.length > 0) {
    query = query.where(and(...conditions)) as any;
  }

  const result = await query
    .orderBy(desc(historicoValidacoes.createdAt))
    .limit(filtros?.limit || 50);

  return result;
}

export async function getHistoricoValidacao(id: number) {
  const db = await getDb();
  if (!db) return null;

  const result = await db.select()
    .from(historicoValidacoes)
    .where(eq(historicoValidacoes.id, id))
    .limit(1);

  return result[0] || null;
}

// ============ HISTÓRICO DE VALIDAÇÕES XML (Raw SQL) ============
// Implementação com raw SQL queries para evitar conflitos de tipagem Drizzle

export async function salvarHistoricoValidacaoXml(dados: {
  estabelecimentoId: number;
  nomeArquivo: string;
  dataProcessamento: Date;
  totalContas: number;
  contasValidas: number;
  contasInvalidas: number;
  scoreConformidadeMedio: number;
  resultadoCompleto: any;
  usuarioId: number;
}) {
  const db = await getDb();
  if (!db) return null;

  try {
    // Usar raw SQL via Drizzle
    const result = await db.execute(
      sql`
        INSERT INTO historicoValidacaoXml (
          estabelecimentoId,
          nomeArquivo,
          dataProcessamento,
          totalContas,
          contasValidas,
          contasInvalidas,
          scoreConformidadeMedio,
          resultadoCompleto,
          usuarioId,
          createdAt
        ) VALUES (
          ${dados.estabelecimentoId},
          ${dados.nomeArquivo},
          ${dados.dataProcessamento},
          ${dados.totalContas},
          ${dados.contasValidas},
          ${dados.contasInvalidas},
          ${dados.scoreConformidadeMedio},
          ${JSON.stringify(dados.resultadoCompleto)},
          ${dados.usuarioId},
          NOW()
        )
      `
    );

    return { success: true };
  } catch (error) {
    console.error('[DB] Erro ao salvar histórico de validação XML:', error);
    return null;
  }
}

export async function listarHistoricoValidacoesXml(filtros?: {
  estabelecimentoId?: number;
  usuarioId?: number;
  dataInicio?: Date;
  dataFim?: Date;
  limit?: number;
  offset?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  try {
    const conditions: any[] = [];

    if (filtros?.estabelecimentoId) {
      conditions.push(sql`estabelecimentoId = ${filtros.estabelecimentoId}`);
    }

    if (filtros?.usuarioId) {
      conditions.push(sql`usuarioId = ${filtros.usuarioId}`);
    }

    if (filtros?.dataInicio) {
      conditions.push(sql`dataProcessamento >= ${filtros.dataInicio}`);
    }

    if (filtros?.dataFim) {
      conditions.push(sql`dataProcessamento <= ${filtros.dataFim}`);
    }

    let query = sql`SELECT * FROM historicoValidacaoXml`;

    if (conditions.length > 0) {
      query = sql`SELECT * FROM historicoValidacaoXml WHERE ${conditions[0]}`;
      for (let i = 1; i < conditions.length; i++) {
        query = sql`${query} AND ${conditions[i]}`;
      }
    }

    query = sql`${query} ORDER BY dataProcessamento DESC`;

    if (filtros?.limit) {
      query = sql`${query} LIMIT ${filtros.limit}`;

      if (filtros?.offset) {
        query = sql`${query} OFFSET ${filtros.offset}`;
      }
    }

    const result = await db.execute(query);
    return (result as any)?.[0] || [];
  } catch (error) {
    console.error('[DB] Erro ao listar histórico de validações XML:', error);
    return [];
  }
}

export async function obterDetalhesValidacaoXml(id: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.execute(
      sql`SELECT * FROM historicoValidacaoXml WHERE id = ${id} LIMIT 1`
    );

    const rows = (result as any)?.[0];
    if (rows && rows.length > 0) {
      const row = rows[0];
      return {
        ...row,
        resultadoCompleto: typeof row.resultadoCompleto === 'string'
          ? JSON.parse(row.resultadoCompleto)
          : row.resultadoCompleto
      };
    }

    return null;
  } catch (error) {
    console.error('[DB] Erro ao obter detalhes de validação XML:', error);
    return null;
  }
}

export async function obterEstatisticasValidacaoXml(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.execute(
      sql`
        SELECT
          COUNT(*) as totalValidacoes,
          SUM(totalContas) as totalContasProcessadas,
          SUM(contasValidas) as totalContasValidas,
          SUM(contasInvalidas) as totalContasInvalidas,
          AVG(scoreConformidadeMedio) as scoreConformidadeMedia,
          MAX(dataProcessamento) as ultimaValidacao
        FROM historicoValidacaoXml
        WHERE estabelecimentoId = ${estabelecimentoId}
      `
    );

    const rows = (result as any)?.[0];
    if (rows && rows.length > 0) {
      return rows[0];
    }

    return null;
  } catch (error) {
    console.error('[DB] Erro ao obter estatísticas de validação XML:', error);
    return null;
  }
}


// ============ PERMISSÕES DE ESTABELECIMENTO ============

function chavePermissaoRh(userId: number, estabelecimentoId: number): string {
  return `${userId}:${estabelecimentoId}`;
}

function extrairAcessoRhDeJson(valor: unknown): "sim" | "nao" | undefined {
  if (!valor) return undefined;
  let obj: unknown = valor;
  if (typeof valor === "string") {
    try {
      obj = JSON.parse(valor);
    } catch {
      return undefined;
    }
  }
  if (!obj || typeof obj !== "object") return undefined;
  const candidate = (obj as Record<string, unknown>).acessoRecursosHumanos;
  if (candidate === "sim" || candidate === "nao") return candidate;
  return undefined;
}

async function executarEmTransacaoPermissao<T>(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  operacao: (tx: NonNullable<Awaited<ReturnType<typeof getDb>>>) => Promise<T>
): Promise<T> {
  const transacionavel = db as unknown as {
    transaction?: (
      fn: (tx: NonNullable<Awaited<ReturnType<typeof getDb>>>) => Promise<T>
    ) => Promise<T>;
  };
  if (typeof transacionavel.transaction === "function") {
    return transacionavel.transaction(operacao);
  }
  return operacao(db);
}

async function anexarAcessoRecursosHumanos<
  T extends {
    userId: number;
    estabelecimentoId: number;
    grupoServico?: string | null;
    grupoId?: number | null;
    acessoRecursosHumanos?: "sim" | "nao";
  }
>(
  permissoes: T[],
  connection?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">
): Promise<Array<T & { acessoRecursosHumanos: "sim" | "nao" }>> {
  if (permissoes.length === 0) return [];

  const resolvidos = new Map<string, "sim" | "nao">();
  for (const p of permissoes) {
    const k = chavePermissaoRh(p.userId, p.estabelecimentoId);
    if (p.acessoRecursosHumanos === "sim" || p.acessoRecursosHumanos === "nao") {
      resolvidos.set(k, p.acessoRecursosHumanos);
    }
  }

  const db = connection ?? (await getDb());
  let falhaLeituraDuravel = !db;
  if (db) {
    const pendentes = permissoes.filter(
      (p) => !resolvidos.has(chavePermissaoRh(p.userId, p.estabelecimentoId))
    );
    if (pendentes.length > 0) {
      try {
        const userIds = [...new Set(pendentes.map((p) => p.userId))];
        const estabelecimentoIds = [...new Set(pendentes.map((p) => p.estabelecimentoId))];
        const logs = await db
          .select({
            id: logAuditoriaPermissoes.id,
            usuarioAfetadoId: logAuditoriaPermissoes.usuarioAfetadoId,
            estabelecimentoId: logAuditoriaPermissoes.estabelecimentoId,
            tipoAcao: logAuditoriaPermissoes.tipoAcao,
            valoresNovos: logAuditoriaPermissoes.valoresNovos,
            createdAt: logAuditoriaPermissoes.createdAt,
          })
          .from(logAuditoriaPermissoes)
          .where(
            and(
              inArray(logAuditoriaPermissoes.usuarioAfetadoId, userIds),
              inArray(logAuditoriaPermissoes.estabelecimentoId, estabelecimentoIds),
              inArray(logAuditoriaPermissoes.tipoAcao, [
                "criar_permissao",
                "alterar_permissao",
                "remover_permissao",
              ])
            )
          )
          .orderBy(desc(logAuditoriaPermissoes.createdAt), desc(logAuditoriaPermissoes.id));

        const bloqueadosPorRemocao = new Set<string>();
        for (const log of logs) {
          if (isRhPermissionAuditOnly(log.valoresNovos)) continue;
          if (!log.estabelecimentoId) continue;
          const k = chavePermissaoRh(log.usuarioAfetadoId, log.estabelecimentoId);
          if (resolvidos.has(k) || bloqueadosPorRemocao.has(k)) continue;
          if (log.tipoAcao === "remover_permissao") {
            bloqueadosPorRemocao.add(k);
            resolvidos.set(k, "nao");
            continue;
          }
          const extraido = extrairAcessoRhDeJson(log.valoresNovos);
          if (extraido) {
            resolvidos.set(k, extraido);
          }
        }
      } catch {
        falhaLeituraDuravel = true;
      }
    }

    const pendentesComGrupo = permissoes.filter(
      (p) =>
        !resolvidos.has(chavePermissaoRh(p.userId, p.estabelecimentoId)) &&
        typeof p.grupoId === "number" &&
        p.grupoId > 0
    );
    if (!falhaLeituraDuravel && pendentesComGrupo.length > 0) {
      try {
        const grupoIds = [...new Set(pendentesComGrupo.map((p) => p.grupoId!))];
        const grupos = await db
          .select({
            id: gruposServico.id,
            permissoesPadrao: gruposServico.permissoesPadrao,
          })
          .from(gruposServico)
          .where(inArray(gruposServico.id, grupoIds));
        const mapaGrupos = new Map<number, "sim" | "nao">();
        for (const g of grupos) {
          const extraido = extrairAcessoRhDeJson(g.permissoesPadrao);
          if (extraido) mapaGrupos.set(g.id, extraido);
        }
        for (const p of pendentesComGrupo) {
          const valorGrupo = p.grupoId ? mapaGrupos.get(p.grupoId) : undefined;
          if (valorGrupo) {
            const k = chavePermissaoRh(p.userId, p.estabelecimentoId);
            resolvidos.set(k, valorGrupo);
          }
        }
      } catch {
        falhaLeituraDuravel = true;
      }
    }
  }

  return permissoes.map((p) => {
    const k = chavePermissaoRh(p.userId, p.estabelecimentoId);
    const acessoRecursosHumanos =
      resolvidos.get(k) ??
      (!falhaLeituraDuravel && p.grupoServico === "administrador" ? "sim" : "nao");
    return {
      ...p,
      acessoRecursosHumanos,
    };
  });
}

/**
 * Busca as permissões de um usuário para todos os estabelecimentos
 */
export async function getPermissoesUsuario(userId: number) {
  const db = await getDb();
  if (!db) return [];

  const permissoes = await db
    .select({
      id: permissoesEstabelecimento.id,
      userId: permissoesEstabelecimento.userId,
      estabelecimentoId: permissoesEstabelecimento.estabelecimentoId,
      grupoServico: permissoesEstabelecimento.grupoServico,
      grupoId: permissoesEstabelecimento.grupoId,
      podeVisualizar: permissoesEstabelecimento.podeVisualizar,
      podeEditar: permissoesEstabelecimento.podeEditar,
      podeExcluir: permissoesEstabelecimento.podeExcluir,
      podeGerenciar: permissoesEstabelecimento.podeGerenciar,
      somenteEsteira: permissoesEstabelecimento.somenteEsteira,
      acessoDashboard: permissoesEstabelecimento.acessoDashboard,
      acessoArquivos: permissoesEstabelecimento.acessoArquivos,
      acessoComparacoes: permissoesEstabelecimento.acessoComparacoes,
      acessoFaturamento: permissoesEstabelecimento.acessoFaturamento,
      acessoTabelasPreco: permissoesEstabelecimento.acessoTabelasPreco,
      acessoAnaliseGlosa: permissoesEstabelecimento.acessoAnaliseGlosa,
      acessoDicionarioGlosas: permissoesEstabelecimento.acessoDicionarioGlosas,
      acessoRecursosGlosa: permissoesEstabelecimento.acessoRecursosGlosa,
      acessoConvenios: permissoesEstabelecimento.acessoConvenios,
      acessoRegrasNegocio: permissoesEstabelecimento.acessoRegrasNegocio,
      acessoProdutividade: permissoesEstabelecimento.acessoProdutividade,
      acessoEstabelecimentos: permissoesEstabelecimento.acessoEstabelecimentos,
      acessoPermissoes: permissoesEstabelecimento.acessoPermissoes,
      acessoImportacaoTasy: permissoesEstabelecimento.acessoImportacaoTasy,
      acessoContasFaturadas: permissoesEstabelecimento.acessoContasFaturadas,
      acessoRelatoriosTasy: permissoesEstabelecimento.acessoRelatoriosTasy,
      acessoRelatoriosBi: permissoesEstabelecimento.acessoRelatoriosBi,
      acessoConciliacaoContasPagas: permissoesEstabelecimento.acessoConciliacaoContasPagas,
      acessoRecebimentosXml: permissoesEstabelecimento.acessoRecebimentosXml,
      acessoRecebimentosExcel: permissoesEstabelecimento.acessoRecebimentosExcel,
      acessoDemonstrativo: permissoesEstabelecimento.acessoDemonstrativo,
      acessoContaConvenio: permissoesEstabelecimento.acessoContaConvenio,
      acessoRecursos: permissoesEstabelecimento.acessoRecursos,
      acessoAtendimentos: permissoesEstabelecimento.acessoAtendimentos,
      acessoAtendimentosFaturar: permissoesEstabelecimento.acessoAtendimentosFaturar,
      // Permissões granulares por relatório
      acessoRelFaturadoRecebido: permissoesEstabelecimento.acessoRelFaturadoRecebido,
      acessoRelPrevisaoPagamentosImec: permissoesEstabelecimento.acessoRelPrevisaoPagamentosImec,
      acessoRelLaboratorio: permissoesEstabelecimento.acessoRelLaboratorio,
      acessoRelUltrassom: permissoesEstabelecimento.acessoRelUltrassom,
      acessoRelVisitaHospitalar: permissoesEstabelecimento.acessoRelVisitaHospitalar,
      acessoRelVisitasFaturadasXml: permissoesEstabelecimento.acessoRelVisitasFaturadasXml,
      acessoRelOxUti: permissoesEstabelecimento.acessoRelOxUti,
      acessoRelOxUtiFaturado: permissoesEstabelecimento.acessoRelOxUtiFaturado,
      acessoRelResumoPacienteOxUti: permissoesEstabelecimento.acessoRelResumoPacienteOxUti,
      acessoRelFisioterapia: permissoesEstabelecimento.acessoRelFisioterapia,
      acessoRelComparativoMesAMes: permissoesEstabelecimento.acessoRelComparativoMesAMes,
      acessoRelRecebimentoGeral: permissoesEstabelecimento.acessoRelRecebimentoGeral,
      acessoRelFaturamento: permissoesEstabelecimento.acessoRelFaturamento,
      acessoRelAtendimentos: permissoesEstabelecimento.acessoRelAtendimentos,
      acessoRelCustos: permissoesEstabelecimento.acessoRelCustos,
      acessoRelNaoRecebidos: permissoesEstabelecimento.acessoRelNaoRecebidos,
      acessoRelPrevisaoGlosa: permissoesEstabelecimento.acessoRelPrevisaoGlosa,
      acessoRelatoriosGlosasBi: permissoesEstabelecimento.acessoRelatoriosGlosasBi,
      acessoFaturamentoExterno: permissoesEstabelecimento.acessoFaturamentoExterno,
      // Módulos Safatle
      acessoPainelExecutivo: permissoesEstabelecimento.acessoPainelExecutivo,
      acessoVisaoGeral: permissoesEstabelecimento.acessoVisaoGeral,
      acessoFinanceiro: permissoesEstabelecimento.acessoFinanceiro,
      acessoContratos: permissoesEstabelecimento.acessoContratos,
      acessoPropostas: permissoesEstabelecimento.acessoPropostas,
      acessoAtendimentosConsolidados: permissoesEstabelecimento.acessoAtendimentosConsolidados,
      acessoNfseConsolidado: permissoesEstabelecimento.acessoNfseConsolidado,
      estabelecimentoNome: estabelecimentos.nome,
    })
    .from(permissoesEstabelecimento)
    .leftJoin(estabelecimentos, eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentos.id))
    .where(eq(permissoesEstabelecimento.userId, userId))
    .then(anexarAcessoRecursosHumanos);

  return permissoes;
}

/**
 * Busca os IDs dos estabelecimentos que um usuário pode acessar
 */
export async function getEstabelecimentosPermitidos(userId: number): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];

  const permissoes = await db
    .select({ estabelecimentoId: permissoesEstabelecimento.estabelecimentoId })
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.podeVisualizar, "sim"),
      ne(permissoesEstabelecimento.somenteEsteira, "sim"),
    ));

  return permissoes.map(p => p.estabelecimentoId);
}

/**
 * Busca os IDs de todos os estabelecimentos em que o usuário pode operar dados
 * (incluindo hospitais vinculados exclusivamente para operação via Esteira SAFATLE).
 */
export async function getEstabelecimentosOperacionaisPermitidos(userId: number): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];

  const permissoes = await db
    .select({ estabelecimentoId: permissoesEstabelecimento.estabelecimentoId })
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.podeVisualizar, "sim")
    ));

  return permissoes.map(p => p.estabelecimentoId);
}

export async function getEstabelecimentosGerenciaveis(userId: number) {
  const db = await getDb();
  if (!db) return [];

  const [user] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (user?.role === "admin") {
    return db.select().from(estabelecimentos).where(eq(estabelecimentos.ativo, "sim")).orderBy(estabelecimentos.nome);
  }

  return db
    .select({
      id: estabelecimentos.id,
      nome: estabelecimentos.nome,
      cnpj: estabelecimentos.cnpj,
      endereco: estabelecimentos.endereco,
      ativo: estabelecimentos.ativo,
      createdAt: estabelecimentos.createdAt,
      updatedAt: estabelecimentos.updatedAt,
    })
    .from(permissoesEstabelecimento)
    .innerJoin(estabelecimentos, eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentos.id))
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.podeGerenciar, "sim"),
      ne(permissoesEstabelecimento.somenteEsteira, "sim"),
      eq(estabelecimentos.ativo, "sim"),
    ))
    .orderBy(estabelecimentos.nome);
}

/**
 * Verifica se um usuário é gestor (tem acesso a todos os estabelecimentos ou permissão de gerenciar)
 */
export async function verificarSeGestor(userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  // Verificar se o usuário é admin
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (user?.role === "admin") return true;

  // A gestão é uma permissão operacional explícita e permanece restrita à unidade.
  const permissoes = await db
    .select()
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.podeGerenciar, "sim"),
      ne(permissoesEstabelecimento.somenteEsteira, "sim")
    ))
    .limit(1);

  return permissoes.length > 0;
}

export async function getPermissaoUsuarioEstabelecimento(userId: number, estabelecimentoId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [permissao] = await db
    .select()
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId),
    ))
    .limit(1);
  if (!permissao) return undefined;
  const [completa] = await anexarAcessoRecursosHumanos([permissao]);
  return completa;
}

/**
 * Verifica se um usuário pode acessar um estabelecimento específico
 */
export type OpcoesPermissaoEstabelecimento = {
  /**
   * Somente guardas explícitas da Esteira (Central SAFATLE) passam true.
   * No canal padrão de portal direto, vínculos `somenteEsteira = 'sim'` são
   * negados (fail-closed) para bloquear acesso direto a rotas/APIs hospitalares.
   */
  permitirSomenteEsteira?: boolean;
};

export async function verificarPermissaoEstabelecimento(
  userId: number,
  estabelecimentoId: number,
  tipoPermissao: "visualizar" | "editar" | "excluir" | "gerenciar" = "visualizar",
  connection?: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">,
  options?: OpcoesPermissaoEstabelecimento,
): Promise<boolean> {
  const db = connection ?? await getDb();
  if (!db) return false;

  // Admins têm acesso total
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (user?.role === "admin") return true;

  const [permissao] = await db
    .select()
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId)
    ))
    .limit(1);

  if (!permissao) return false;

  if (permissao.somenteEsteira === "sim") {
    if (!options?.permitirSomenteEsteira) {
      return false;
    }
    // Vínculo somente-Esteira jamais autoriza exclusão ou gestão administrativa no hospital.
    if (tipoPermissao === "excluir" || tipoPermissao === "gerenciar") {
      return false;
    }
  }

  switch (tipoPermissao) {
    case "visualizar":
      return permissao.podeVisualizar === "sim";
    case "editar":
      return permissao.podeEditar === "sim";
    case "excluir":
      return permissao.podeExcluir === "sim";
    case "gerenciar":
      return permissao.podeGerenciar === "sim";
    default:
      return false;
  }
}

/**
 * Cria ou atualiza permissão de um usuário para um estabelecimento
 */
export async function upsertPermissaoEstabelecimento(
  data: InsertPermissaoEstabelecimento & { acessoRecursosHumanos?: "sim" | "nao" }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return executarEmTransacaoPermissao(db, async (tx) => {
    const [existente] = await tx
      .select()
      .from(permissoesEstabelecimento)
      .where(and(
        eq(permissoesEstabelecimento.userId, data.userId),
        eq(permissoesEstabelecimento.estabelecimentoId, data.estabelecimentoId)
      ))
      .limit(1);

    let acessoRhEfetivo: "sim" | "nao" =
      data.acessoRecursosHumanos === "sim" || data.acessoRecursosHumanos === "nao"
        ? data.acessoRecursosHumanos
        : data.grupoServico === "administrador"
          ? "sim"
          : "nao";

    if (
      data.acessoRecursosHumanos !== "sim" &&
      data.acessoRecursosHumanos !== "nao" &&
      existente
    ) {
      const [anteriorCompleta] = await anexarAcessoRecursosHumanos([existente], tx);
      if (anteriorCompleta?.acessoRecursosHumanos) {
        acessoRhEfetivo = anteriorCompleta.acessoRecursosHumanos;
      }
    }

    let resultado: { id: number; updated: boolean };
    if (existente) {
      await tx
        .update(permissoesEstabelecimento)
        .set({
          grupoServico: data.grupoServico,
          grupoId: data.grupoId,
          podeVisualizar: data.podeVisualizar,
          podeEditar: data.podeEditar,
          podeExcluir: data.podeExcluir,
          podeGerenciar: data.podeGerenciar,
          ...(data.somenteEsteira !== undefined ? { somenteEsteira: data.somenteEsteira } : {}),
          acessoDashboard: data.acessoDashboard,
          acessoArquivos: data.acessoArquivos,
          acessoComparacoes: data.acessoComparacoes,
          acessoFaturamento: data.acessoFaturamento,
          acessoTabelasPreco: data.acessoTabelasPreco,
          acessoAnaliseGlosa: data.acessoAnaliseGlosa,
          acessoDicionarioGlosas: data.acessoDicionarioGlosas,
          acessoRecursosGlosa: data.acessoRecursosGlosa,
          acessoConvenios: data.acessoConvenios,
          acessoRegrasNegocio: data.acessoRegrasNegocio,
          acessoProdutividade: data.acessoProdutividade,
          acessoEstabelecimentos: data.acessoEstabelecimentos,
          acessoPermissoes: data.acessoPermissoes,
          acessoImportacaoTasy: data.acessoImportacaoTasy,
          acessoContasFaturadas: data.acessoContasFaturadas,
          acessoRelatoriosTasy: data.acessoRelatoriosTasy,
          acessoRelatoriosBi: data.acessoRelatoriosBi,
          acessoConciliacaoContasPagas: data.acessoConciliacaoContasPagas,
          acessoRecebimentosXml: data.acessoRecebimentosXml,
          acessoRecebimentosExcel: data.acessoRecebimentosExcel,
          acessoDemonstrativo: data.acessoDemonstrativo,
          acessoContaConvenio: data.acessoContaConvenio,
          acessoRecursos: data.acessoRecursos,
          acessoAtendimentos: data.acessoAtendimentos,
          acessoAtendimentosFaturar: data.acessoAtendimentosFaturar,
          // Permissões granulares por relatório
          acessoRelFaturadoRecebido: data.acessoRelFaturadoRecebido,
          acessoRelPrevisaoPagamentosImec: data.acessoRelPrevisaoPagamentosImec,
          acessoRelLaboratorio: data.acessoRelLaboratorio,
          acessoRelUltrassom: data.acessoRelUltrassom,
          acessoRelVisitaHospitalar: data.acessoRelVisitaHospitalar,
          acessoRelVisitasFaturadasXml: data.acessoRelVisitasFaturadasXml,
          acessoRelOxUti: data.acessoRelOxUti,
          acessoRelOxUtiFaturado: data.acessoRelOxUtiFaturado,
          acessoRelResumoPacienteOxUti: data.acessoRelResumoPacienteOxUti,
          acessoRelFisioterapia: data.acessoRelFisioterapia,
          acessoRelComparativoMesAMes: data.acessoRelComparativoMesAMes,
          acessoRelRecebimentoGeral: data.acessoRelRecebimentoGeral,
          acessoRelFaturamento: data.acessoRelFaturamento,
          acessoRelAtendimentos: data.acessoRelAtendimentos,
          acessoRelCustos: data.acessoRelCustos,
          acessoRelNaoRecebidos: data.acessoRelNaoRecebidos,
          acessoRelPrevisaoGlosa: data.acessoRelPrevisaoGlosa,
          acessoRelatoriosGlosasBi: data.acessoRelatoriosGlosasBi,
          acessoFaturamentoExterno: data.acessoFaturamentoExterno,
          // Módulos Safatle
          acessoPainelExecutivo: data.acessoPainelExecutivo,
          acessoVisaoGeral: data.acessoVisaoGeral,
          acessoFinanceiro: data.acessoFinanceiro,
          acessoContratos: data.acessoContratos,
          acessoPropostas: data.acessoPropostas,
          acessoAtendimentosConsolidados: data.acessoAtendimentosConsolidados,
          acessoNfseConsolidado: data.acessoNfseConsolidado,
        })
        .where(eq(permissoesEstabelecimento.id, existente.id));
      resultado = { id: existente.id, updated: true };
    } else {
      const { acessoRecursosHumanos: _acessoRecursosHumanos, ...insertValues } = data;
      const result = await tx.insert(permissoesEstabelecimento).values(insertValues);
      resultado = { id: Number(result[0].insertId), updated: false };
    }

    await tx.insert(logAuditoriaPermissoes).values({
      usuarioId: data.userId,
      usuarioAfetadoId: data.userId,
      estabelecimentoId: data.estabelecimentoId,
      tipoAcao: existente ? "alterar_permissao" : "criar_permissao",
      descricao: existente
        ? "Persistência atômica de permissão de estabelecimento"
        : "Criação atômica de permissão de estabelecimento",
      valoresAnteriores: existente || undefined,
      valoresNovos: {
        ...data,
        acessoRecursosHumanos: acessoRhEfetivo,
      },
    });

    return resultado;
  });
}

/**
 * Cria permissão de um usuário para um estabelecimento
 */
export async function criarPermissaoEstabelecimento(data: {
  usuarioId: number;
  estabelecimentoId: number;
  grupoId?: number;
  grupoServico?: StandardServiceGroup;
  podeVisualizar?: boolean;
  podeEditar?: boolean;
  podeExcluir?: boolean;
  podeGerenciar?: boolean;
  somenteEsteira?: "sim" | "nao";
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return executarEmTransacaoPermissao(db, async (tx) => {
    let grupoServico: StandardServiceGroup = data.grupoServico || "visualizador";
    let permissoesModulo = getModulePermissionsForGroup(grupoServico);

    if (data.grupoId) {
      const [grupo] = await tx
        .select()
        .from(gruposServico)
        .where(and(
          eq(gruposServico.id, data.grupoId),
          eq(gruposServico.ativo, "sim"),
          or(
            isNull(gruposServico.estabelecimentoId),
            eq(gruposServico.estabelecimentoId, data.estabelecimentoId),
          ),
        ))
        .limit(1);
      if (!grupo) {
        throw new Error("Grupo personalizado inexistente, inativo ou indisponível para este estabelecimento");
      }
      const nomeNormalizado = grupo.nome.toLowerCase().replace(/\s+/g, "_");
      const grupoMap: Record<string, StandardServiceGroup> = {
        "administrador": "administrador",
        "faturista": "faturista",
        "recurso_glosa": "recurso_glosa",
        "recurso_de_glosa": "recurso_glosa",
        "gestor": "gestor",
        "visualizador": "visualizador",
        "usuario_tasy": "usuario_tasy",
      };
      grupoServico = grupoMap[nomeNormalizado] || "visualizador";
      permissoesModulo = grupo.permissoesPadrao
        ? sanitizeCustomModulePermissions(grupo.permissoesPadrao)
        : getModulePermissionsForGroup(grupoServico);
    }

    const { acessoRecursosHumanos, ...permissoesTabela } = permissoesModulo;
    const result = await tx.insert(permissoesEstabelecimento).values({
      userId: data.usuarioId,
      estabelecimentoId: data.estabelecimentoId,
      grupoServico,
      grupoId: data.grupoId,
      podeVisualizar: data.podeVisualizar ? "sim" : "nao",
      podeEditar: data.podeEditar ? "sim" : "nao",
      podeExcluir: data.podeExcluir ? "sim" : "nao",
      podeGerenciar: data.podeGerenciar ? "sim" : "nao",
      somenteEsteira: data.somenteEsteira ?? "nao",
      ...permissoesTabela,
    });

    await tx.insert(logAuditoriaPermissoes).values({
      usuarioId: data.usuarioId,
      usuarioAfetadoId: data.usuarioId,
      estabelecimentoId: data.estabelecimentoId,
      tipoAcao: "criar_permissao",
      descricao: "Criação atômica de permissão de estabelecimento",
      valoresNovos: {
        userId: data.usuarioId,
        estabelecimentoId: data.estabelecimentoId,
        grupoServico,
        grupoId: data.grupoId,
        ...permissoesModulo,
        acessoRecursosHumanos: acessoRecursosHumanos ?? (grupoServico === "administrador" ? "sim" : "nao"),
      },
    });

    return { id: Number(result[0].insertId) };
  });
}

/**
 * Remove permissão de um usuário para um estabelecimento
 */
export async function deletePermissaoEstabelecimento(userId: number, estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await executarEmTransacaoPermissao(db, async (tx) => {
    await tx
      .delete(permissoesEstabelecimento)
      .where(and(
        eq(permissoesEstabelecimento.userId, userId),
        eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId)
      ));

    await tx.insert(logAuditoriaPermissoes).values({
      usuarioId: userId,
      usuarioAfetadoId: userId,
      estabelecimentoId,
      tipoAcao: "remover_permissao",
      descricao: "Revogação atômica de permissão de estabelecimento",
      valoresNovos: {
        acessoRecursosHumanos: "nao",
      },
    });
  });
}

/**
 * Lista todos os usuários com suas permissões para um estabelecimento
 */
export async function getUsuariosEstabelecimento(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) return [];

  const permissoes = await db
    .select({
      id: permissoesEstabelecimento.id,
      userId: permissoesEstabelecimento.userId,
      estabelecimentoId: permissoesEstabelecimento.estabelecimentoId,
      grupoServico: permissoesEstabelecimento.grupoServico,
      grupoId: permissoesEstabelecimento.grupoId,
      podeVisualizar: permissoesEstabelecimento.podeVisualizar,
      podeEditar: permissoesEstabelecimento.podeEditar,
      podeExcluir: permissoesEstabelecimento.podeExcluir,
      podeGerenciar: permissoesEstabelecimento.podeGerenciar,
      somenteEsteira: permissoesEstabelecimento.somenteEsteira,
      acessoDashboard: permissoesEstabelecimento.acessoDashboard,
      acessoArquivos: permissoesEstabelecimento.acessoArquivos,
      acessoComparacoes: permissoesEstabelecimento.acessoComparacoes,
      acessoFaturamento: permissoesEstabelecimento.acessoFaturamento,
      acessoTabelasPreco: permissoesEstabelecimento.acessoTabelasPreco,
      acessoAnaliseGlosa: permissoesEstabelecimento.acessoAnaliseGlosa,
      acessoDicionarioGlosas: permissoesEstabelecimento.acessoDicionarioGlosas,
      acessoRecursosGlosa: permissoesEstabelecimento.acessoRecursosGlosa,
      acessoConvenios: permissoesEstabelecimento.acessoConvenios,
      acessoRegrasNegocio: permissoesEstabelecimento.acessoRegrasNegocio,
      acessoProdutividade: permissoesEstabelecimento.acessoProdutividade,
      acessoEstabelecimentos: permissoesEstabelecimento.acessoEstabelecimentos,
      acessoPermissoes: permissoesEstabelecimento.acessoPermissoes,
      acessoImportacaoTasy: permissoesEstabelecimento.acessoImportacaoTasy,
      acessoContasFaturadas: permissoesEstabelecimento.acessoContasFaturadas,
      acessoRelatoriosTasy: permissoesEstabelecimento.acessoRelatoriosTasy,
      acessoRelatoriosBi: permissoesEstabelecimento.acessoRelatoriosBi,
      acessoConciliacaoContasPagas: permissoesEstabelecimento.acessoConciliacaoContasPagas,
      acessoRecebimentosXml: permissoesEstabelecimento.acessoRecebimentosXml,
      acessoRecebimentosExcel: permissoesEstabelecimento.acessoRecebimentosExcel,
      acessoDemonstrativo: permissoesEstabelecimento.acessoDemonstrativo,
      acessoContaConvenio: permissoesEstabelecimento.acessoContaConvenio,
      acessoRecursos: permissoesEstabelecimento.acessoRecursos,
      acessoAtendimentos: permissoesEstabelecimento.acessoAtendimentos,
      acessoAtendimentosFaturar: permissoesEstabelecimento.acessoAtendimentosFaturar,
      // Permissões granulares por relatório
      acessoRelFaturadoRecebido: permissoesEstabelecimento.acessoRelFaturadoRecebido,
      acessoRelPrevisaoPagamentosImec: permissoesEstabelecimento.acessoRelPrevisaoPagamentosImec,
      acessoRelLaboratorio: permissoesEstabelecimento.acessoRelLaboratorio,
      acessoRelUltrassom: permissoesEstabelecimento.acessoRelUltrassom,
      acessoRelVisitaHospitalar: permissoesEstabelecimento.acessoRelVisitaHospitalar,
      acessoRelVisitasFaturadasXml: permissoesEstabelecimento.acessoRelVisitasFaturadasXml,
      acessoRelOxUti: permissoesEstabelecimento.acessoRelOxUti,
      acessoRelOxUtiFaturado: permissoesEstabelecimento.acessoRelOxUtiFaturado,
      acessoRelResumoPacienteOxUti: permissoesEstabelecimento.acessoRelResumoPacienteOxUti,
      acessoRelFisioterapia: permissoesEstabelecimento.acessoRelFisioterapia,
      acessoRelComparativoMesAMes: permissoesEstabelecimento.acessoRelComparativoMesAMes,
      acessoRelRecebimentoGeral: permissoesEstabelecimento.acessoRelRecebimentoGeral,
      acessoRelFaturamento: permissoesEstabelecimento.acessoRelFaturamento,
      acessoRelAtendimentos: permissoesEstabelecimento.acessoRelAtendimentos,
      acessoRelCustos: permissoesEstabelecimento.acessoRelCustos,
      acessoRelNaoRecebidos: permissoesEstabelecimento.acessoRelNaoRecebidos,
      acessoRelPrevisaoGlosa: permissoesEstabelecimento.acessoRelPrevisaoGlosa,
      acessoRelatoriosGlosasBi: permissoesEstabelecimento.acessoRelatoriosGlosasBi,
      acessoFaturamentoExterno: permissoesEstabelecimento.acessoFaturamentoExterno,
      // Módulos Safatle
      acessoPainelExecutivo: permissoesEstabelecimento.acessoPainelExecutivo,
      acessoVisaoGeral: permissoesEstabelecimento.acessoVisaoGeral,
      acessoFinanceiro: permissoesEstabelecimento.acessoFinanceiro,
      acessoContratos: permissoesEstabelecimento.acessoContratos,
      acessoPropostas: permissoesEstabelecimento.acessoPropostas,
      acessoAtendimentosConsolidados: permissoesEstabelecimento.acessoAtendimentosConsolidados,
      acessoNfseConsolidado: permissoesEstabelecimento.acessoNfseConsolidado,
      userName: users.name,
      userEmail: users.email,
      userRole: users.role,
    })
    .from(permissoesEstabelecimento)
    .leftJoin(users, eq(permissoesEstabelecimento.userId, users.id))
    .where(eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId))
    .then(anexarAcessoRecursosHumanos);

  return permissoes;
}

/**
 * Concede acesso a todos os estabelecimentos para um usuário (para gestores)
 */
export async function concederAcessoTodosEstabelecimentos(
  userId: number,
  permissoes: { podeVisualizar?: "sim" | "nao"; podeEditar?: "sim" | "nao"; podeExcluir?: "sim" | "nao"; podeGerenciar?: "sim" | "nao" } = {}
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const todosEstabelecimentos = await db.select({ id: estabelecimentos.id }).from(estabelecimentos);

  for (const est of todosEstabelecimentos) {
    await upsertPermissaoEstabelecimento({
      userId,
      estabelecimentoId: est.id,
      podeVisualizar: permissoes.podeVisualizar || "sim",
      podeEditar: permissoes.podeEditar || "nao",
      podeExcluir: permissoes.podeExcluir || "nao",
      podeGerenciar: permissoes.podeGerenciar || "nao",
    });
  }
}

/**
 * Busca dados consolidados de todos os estabelecimentos (para dashboard de gestores)
 */
export async function getDadosConsolidados(userId: number) {
  const db = await getDb();
  if (!db) return null;

  // Verificar se é gestor
  const isGestor = await verificarSeGestor(userId);
  if (!isGestor) return null;

  // Buscar todos os estabelecimentos ativos
  const todosEstabelecimentos = await db
    .select()
    .from(estabelecimentos)
    .where(eq(estabelecimentos.ativo, "sim"));

  const dadosConsolidados = {
    estabelecimentos: [] as any[],
    totais: {
      totalArquivos: 0,
      totalProcedimentos: 0,
      valorTotalFaturado: 0,
      valorTotalGlosado: 0,
      valorTotalPago: 0,
      percentualGlosa: 0,
    },
  };

  for (const est of todosEstabelecimentos) {
    // Contar arquivos
    const [arquivosCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(arquivos)
      .where(eq(arquivos.estabelecimentoId, est.id));

    // Buscar procedimentos e valores
    const arquivosEst = await db
      .select({ id: arquivos.id })
      .from(arquivos)
      .where(eq(arquivos.estabelecimentoId, est.id));

    let totalProcedimentos = 0;
    let valorFaturado = 0;
    let valorGlosado = 0;
    let valorPago = 0;

    if (arquivosEst.length > 0) {
      const arquivoIds = arquivosEst.map(a => a.id);

      const procs = await db
        .select({
          count: sql<number>`count(*)`,
          valorPago: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorPago} AS DECIMAL(12,2))), 0)`,
          valorGlosa: sql<number>`COALESCE(SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(12,2))), 0)`,
        })
        .from(demonstrativo)
        .where(inArray(demonstrativo.arquivoId, arquivoIds));

      totalProcedimentos = Number(procs[0]?.count || 0);
      valorPago = Number(procs[0]?.valorPago || 0);
      valorGlosado = Number(procs[0]?.valorGlosa || 0);
      valorFaturado = valorPago + valorGlosado;
    }

    // Contar convênios
    const [conveniosCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(convenios)
      .where(eq(convenios.estabelecimentoId, est.id));

    dadosConsolidados.estabelecimentos.push({
      id: est.id,
      nome: est.nome,
      cnpj: est.cnpj,
      totalArquivos: Number(arquivosCount?.count || 0),
      totalConvenios: Number(conveniosCount?.count || 0),
      totalProcedimentos,
      valorFaturado,
      valorGlosado,
      valorPago,
      percentualGlosa: valorFaturado > 0 ? (valorGlosado / valorFaturado) * 100 : 0,
    });

    // Acumular totais
    dadosConsolidados.totais.totalArquivos += Number(arquivosCount?.count || 0);
    dadosConsolidados.totais.totalProcedimentos += totalProcedimentos;
    dadosConsolidados.totais.valorTotalFaturado += valorFaturado;
    dadosConsolidados.totais.valorTotalGlosado += valorGlosado;
    dadosConsolidados.totais.valorTotalPago += valorPago;
  }

  // Calcular percentual de glosa total
  if (dadosConsolidados.totais.valorTotalFaturado > 0) {
    dadosConsolidados.totais.percentualGlosa =
      (dadosConsolidados.totais.valorTotalGlosado / dadosConsolidados.totais.valorTotalFaturado) * 100;
  }

  return dadosConsolidados;
}

/**
 * Busca comparativo de glosas entre estabelecimentos
 */
export async function getComparativoGlosasEstabelecimentos(userId: number, periodo?: { inicio: Date; fim: Date }) {
  const db = await getDb();
  if (!db) return null;

  // Verificar se é gestor
  const isGestor = await verificarSeGestor(userId);
  if (!isGestor) return null;

  const todosEstabelecimentos = await db
    .select()
    .from(estabelecimentos)
    .where(eq(estabelecimentos.ativo, "sim"));

  const comparativo = [];

  for (const est of todosEstabelecimentos) {
    const conditions: any[] = [eq(arquivos.estabelecimentoId, est.id)];

    if (periodo) {
      conditions.push(gte(arquivos.dataReferencia, periodo.inicio));
      conditions.push(lte(arquivos.dataReferencia, periodo.fim));
    }

    const arquivosEst = await db
      .select({ id: arquivos.id })
      .from(arquivos)
      .where(and(...conditions));

    if (arquivosEst.length === 0) {
      comparativo.push({
        estabelecimentoId: est.id,
        estabelecimentoNome: est.nome,
        totalProcedimentos: 0,
        valorFaturado: 0,
        valorGlosado: 0,
        percentualGlosa: 0,
        topMotivosGlosa: [],
      });
      continue;
    }

    const arquivoIds = arquivosEst.map(a => a.id);

    // Buscar procedimentos
    const procs = await db
      .select()
      .from(demonstrativo)
      .where(inArray(demonstrativo.arquivoId, arquivoIds));

    let valorFaturado = 0;
    let valorGlosado = 0;
    const motivosGlosa: { [key: string]: { count: number; valor: number } } = {};

    for (const proc of procs) {
      valorFaturado += parseFloat(proc.valorPago || "0");
      const glosa = parseFloat(proc.valorGlosa || "0");
      if (glosa > 0) {
        valorGlosado += glosa;
        const motivo = proc.codigoGlosa || "Não especificado";
        if (!motivosGlosa[motivo]) {
          motivosGlosa[motivo] = { count: 0, valor: 0 };
        }
        motivosGlosa[motivo].count++;
        motivosGlosa[motivo].valor += glosa;
      }
    }

    // Top 5 motivos de glosa
    const topMotivos = Object.entries(motivosGlosa)
      .sort((a, b) => b[1].valor - a[1].valor)
      .slice(0, 5)
      .map(([motivo, dados]) => ({
        motivo,
        quantidade: dados.count,
        valor: dados.valor,
      }));

    comparativo.push({
      estabelecimentoId: est.id,
      estabelecimentoNome: est.nome,
      totalProcedimentos: procs.length,
      valorFaturado,
      valorGlosado,
      percentualGlosa: valorFaturado > 0 ? (valorGlosado / valorFaturado) * 100 : 0,
      topMotivosGlosa: topMotivos,
    });
  }

  return comparativo.sort((a, b) => b.valorGlosado - a.valorGlosado);
}


// ==================== MÉTRICAS DE PRODUTIVIDADE ====================

/**
 * Busca métricas de produtividade de classificação de glosas
 */
export async function getMetricasProdutividade(filters: {
  userId?: number;
  estabelecimentoId?: number;
  dataInicio?: Date;
  dataFim?: Date;
}): Promise<{
  porDia: Array<{
    data: string;
    totalClassificados: number;
    aceitas: number;
    recursadas: number;
    valorAceito: number;
    valorRecursado: number;
  }>;
  porUsuario: Array<{
    userId: number;
    userName: string;
    totalClassificados: number;
    aceitas: number;
    recursadas: number;
    valorAceito: number;
    valorRecursado: number;
    tempoMedioClassificacao: number;
  }>;
  totais: {
    totalClassificados: number;
    totalAceitas: number;
    totalRecursadas: number;
    totalPendentes: number;
    valorTotalAceito: number;
    valorTotalRecursado: number;
    taxaClassificacao: number;
  };
}> {
  const db = await getDb();
  if (!db) return {
    porDia: [],
    porUsuario: [],
    totais: {
      totalClassificados: 0,
      totalAceitas: 0,
      totalRecursadas: 0,
      totalPendentes: 0,
      valorTotalAceito: 0,
      valorTotalRecursado: 0,
      taxaClassificacao: 0,
    },
  };

  // Buscar decisões de glosa
  const conditions: any[] = [];

  if (filters.dataInicio) {
    conditions.push(gte(decisoesGlosa.createdAt, filters.dataInicio));
  }

  if (filters.dataFim) {
    conditions.push(lte(decisoesGlosa.createdAt, filters.dataFim));
  }

  const decisoes = await db
    .select()
    .from(decisoesGlosa)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(decisoesGlosa.createdAt));

  // Buscar usuários para mapear nomes
  const userIds = Array.from(new Set(decisoes.filter(d => d.userId).map(d => d.userId!)));
  const usuarios = userIds.length > 0 ? await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds)) : [];
  const userMap = new Map(usuarios.map(u => [u.id, u.name]));

  // Agrupar por dia
  const porDiaMap: { [key: string]: {
    totalClassificados: number;
    aceitas: number;
    recursadas: number;
    valorAceito: number;
    valorRecursado: number;
  }} = {};

  // Agrupar por usuário
  const porUsuarioMap: { [key: number]: {
    totalClassificados: number;
    aceitas: number;
    recursadas: number;
    valorAceito: number;
    valorRecursado: number;
    timestamps: number[];
  }} = {};

  let totalAceitas = 0;
  let totalRecursadas = 0;
  let valorTotalAceito = 0;
  let valorTotalRecursado = 0;

  for (const decisao of decisoes) {
    const data = decisao.createdAt ? new Date(decisao.createdAt).toISOString().split('T')[0] : 'N/A';
    const valor = parseFloat(String(decisao.valorGlosado || 0));
    const isAceita = decisao.decisao === 'aceitar';
    const isRecursada = decisao.decisao === 'recursar';

    // Por dia
    if (!porDiaMap[data]) {
      porDiaMap[data] = { totalClassificados: 0, aceitas: 0, recursadas: 0, valorAceito: 0, valorRecursado: 0 };
    }
    porDiaMap[data].totalClassificados++;
    if (isAceita) {
      porDiaMap[data].aceitas++;
      porDiaMap[data].valorAceito += valor;
      totalAceitas++;
      valorTotalAceito += valor;
    }
    if (isRecursada) {
      porDiaMap[data].recursadas++;
      porDiaMap[data].valorRecursado += valor;
      totalRecursadas++;
      valorTotalRecursado += valor;
    }

    // Por usuário
    if (decisao.userId) {
      if (!porUsuarioMap[decisao.userId]) {
        porUsuarioMap[decisao.userId] = {
          totalClassificados: 0, aceitas: 0, recursadas: 0,
          valorAceito: 0, valorRecursado: 0, timestamps: []
        };
      }
      porUsuarioMap[decisao.userId].totalClassificados++;
      if (decisao.createdAt) {
        porUsuarioMap[decisao.userId].timestamps.push(new Date(decisao.createdAt).getTime());
      }
      if (isAceita) {
        porUsuarioMap[decisao.userId].aceitas++;
        porUsuarioMap[decisao.userId].valorAceito += valor;
      }
      if (isRecursada) {
        porUsuarioMap[decisao.userId].recursadas++;
        porUsuarioMap[decisao.userId].valorRecursado += valor;
      }
    }
  }

  // Converter para arrays
  const porDia = Object.entries(porDiaMap)
    .map(([data, dados]) => ({ data, ...dados }))
    .sort((a, b) => a.data.localeCompare(b.data))
    .slice(-30); // Últimos 30 dias

  const porUsuario = Object.entries(porUsuarioMap)
    .map(([userId, dados]) => {
      // Calcular tempo médio entre classificações
      let tempoMedioClassificacao = 0;
      if (dados.timestamps.length > 1) {
        const sortedTimestamps = dados.timestamps.sort((a, b) => a - b);
        let totalDiff = 0;
        for (let i = 1; i < sortedTimestamps.length; i++) {
          totalDiff += sortedTimestamps[i] - sortedTimestamps[i - 1];
        }
        tempoMedioClassificacao = totalDiff / (sortedTimestamps.length - 1) / 1000; // Em segundos
      }

      return {
        userId: parseInt(userId),
        userName: userMap.get(parseInt(userId)) || `Usuário ${userId}`,
        totalClassificados: dados.totalClassificados,
        aceitas: dados.aceitas,
        recursadas: dados.recursadas,
        valorAceito: dados.valorAceito,
        valorRecursado: dados.valorRecursado,
        tempoMedioClassificacao,
      };
    })
    .sort((a, b) => b.totalClassificados - a.totalClassificados);

  // Buscar total de itens pendentes
  const arquivosRetornados = await db
    .select({ id: arquivos.id })
    .from(arquivos)
    .where(and(
      eq(arquivos.direcao, "retornado"),
      eq(arquivos.status, "processado")
    ));

  let totalPendentes = 0;
  if (arquivosRetornados.length > 0) {
    const arquivoIds = arquivosRetornados.map(a => a.id);
    const procsPendentes = await db
      .select({ id: demonstrativo.id })
      .from(demonstrativo)
      .where(and(
        inArray(demonstrativo.arquivoId, arquivoIds),
        or(
          isNull(demonstrativo.classificacaoGlosa),
          eq(demonstrativo.classificacaoGlosa, "pendente")
        )
      ));
    totalPendentes = procsPendentes.length;
  }

  const totalClassificados = totalAceitas + totalRecursadas;
  const taxaClassificacao = (totalClassificados + totalPendentes) > 0
    ? (totalClassificados / (totalClassificados + totalPendentes)) * 100
    : 0;

  return {
    porDia,
    porUsuario,
    totais: {
      totalClassificados,
      totalAceitas,
      totalRecursadas,
      totalPendentes,
      valorTotalAceito,
      valorTotalRecursado,
      taxaClassificacao,
    },
  };
}


// ============================================
// MOTIVOS DE GLOSA PERSONALIZADOS
// ============================================

/**
 * Listar motivos de glosa (personalizados + TISS)
 */
export async function getMotivosGlosa(params: {
  estabelecimentoId?: number;
  tipoOrigem?: "tiss" | "personalizado";
  ativo?: "sim" | "nao";
  search?: string;
}) {
  const conditions = [];

  // Filtrar por estabelecimento (null = disponível para todos)
  if (params.estabelecimentoId) {
    conditions.push(
      or(
        eq(motivosGlosa.estabelecimentoId, params.estabelecimentoId),
        isNull(motivosGlosa.estabelecimentoId)
      )
    );
  }

  if (params.tipoOrigem) {
    conditions.push(eq(motivosGlosa.tipoOrigem, params.tipoOrigem));
  }

  if (params.ativo) {
    conditions.push(eq(motivosGlosa.ativo, params.ativo));
  }

  if (params.search) {
    const searchTerm = `%${params.search}%`;
    conditions.push(
      or(
        like(motivosGlosa.codigo, searchTerm),
        like(motivosGlosa.descricao, searchTerm),
        like(motivosGlosa.descricaoSimplificada, searchTerm),
        like(motivosGlosa.grupo, searchTerm)
      )
    );
  }

  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const result = whereClause
    ? await db.select().from(motivosGlosa).where(whereClause).orderBy(motivosGlosa.grupo, motivosGlosa.codigo)
    : await db.select().from(motivosGlosa).orderBy(motivosGlosa.grupo, motivosGlosa.codigo);

  return result;
}

/**
 * Buscar motivo de glosa por código
 */
export async function getMotivoGlosaPorCodigo(codigo: string, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (estabelecimentoId) {
    const result = await db
      .select()
      .from(motivosGlosa)
      .where(and(
        eq(motivosGlosa.codigo, codigo),
        or(
          eq(motivosGlosa.estabelecimentoId, estabelecimentoId),
          isNull(motivosGlosa.estabelecimentoId)
        )
      ))
      .limit(1);
    return result[0] || null;
  } else {
    const result = await db
      .select()
      .from(motivosGlosa)
      .where(eq(motivosGlosa.codigo, codigo))
      .limit(1);
    return result[0] || null;
  }
}

/**
 * Criar novo motivo de glosa
 */
export async function criarMotivoGlosa(data: {
  codigo: string;
  grupo: string;
  descricao: string;
  descricaoSimplificada: string;
  argumentoContestacao?: string;
  acoesRecomendadas?: string[];
  documentosSugeridos?: string[];
  dificuldadeReversao?: number;
  probabilidadeSucesso?: number;
  tipoOrigem?: "tiss" | "personalizado";
  estabelecimentoId?: number;
  criadoPor?: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(motivosGlosa).values({
    codigo: data.codigo,
    grupo: data.grupo,
    descricao: data.descricao,
    descricaoSimplificada: data.descricaoSimplificada,
    argumentoContestacao: data.argumentoContestacao,
    acoesRecomendadas: data.acoesRecomendadas,
    documentosSugeridos: data.documentosSugeridos,
    dificuldadeReversao: data.dificuldadeReversao || 3,
    probabilidadeSucesso: data.probabilidadeSucesso || 50,
    tipoOrigem: data.tipoOrigem || "personalizado",
    estabelecimentoId: data.estabelecimentoId,
    criadoPor: data.criadoPor,
  });

  return result;
}

/**
 * Atualizar motivo de glosa
 */
export async function atualizarMotivoGlosa(id: number, data: {
  codigo?: string;
  grupo?: string;
  descricao?: string;
  descricaoSimplificada?: string;
  argumentoContestacao?: string;
  acoesRecomendadas?: string[];
  documentosSugeridos?: string[];
  dificuldadeReversao?: number;
  probabilidadeSucesso?: number;
  ativo?: "sim" | "nao";
}) {
  const updateData: any = {};

  if (data.codigo !== undefined) updateData.codigo = data.codigo;
  if (data.grupo !== undefined) updateData.grupo = data.grupo;
  if (data.descricao !== undefined) updateData.descricao = data.descricao;
  if (data.descricaoSimplificada !== undefined) updateData.descricaoSimplificada = data.descricaoSimplificada;
  if (data.argumentoContestacao !== undefined) updateData.argumentoContestacao = data.argumentoContestacao;
  if (data.acoesRecomendadas !== undefined) updateData.acoesRecomendadas = data.acoesRecomendadas;
  if (data.documentosSugeridos !== undefined) updateData.documentosSugeridos = data.documentosSugeridos;
  if (data.dificuldadeReversao !== undefined) updateData.dificuldadeReversao = data.dificuldadeReversao;
  if (data.probabilidadeSucesso !== undefined) updateData.probabilidadeSucesso = data.probabilidadeSucesso;
  if (data.ativo !== undefined) updateData.ativo = data.ativo;

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(motivosGlosa)
    .set(updateData)
    .where(eq(motivosGlosa.id, id));
}

/**
 * Excluir motivo de glosa
 */
export async function excluirMotivoGlosa(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(motivosGlosa).where(eq(motivosGlosa.id, id));
}

/**
 * Buscar motivo de glosa combinado (banco + dicionário TISS)
 * Prioriza o banco de dados, depois o dicionário estático
 */
export async function getMotivoGlosaCombinado(codigo: string, estabelecimentoId?: number) {
  // Primeiro tenta buscar no banco
  const motivoBanco = await getMotivoGlosaPorCodigo(codigo, estabelecimentoId);
  if (motivoBanco) {
    return {
      ...motivoBanco,
      fonte: "banco" as const,
    };
  }

  // Se não encontrou, busca no dicionário TISS estático
  const { GLOSAS_TISS } = await import("../shared/glossaryGlosas");
  const motivoTiss = GLOSAS_TISS[codigo];

  if (motivoTiss) {
    return {
      id: null,
      codigo: motivoTiss.codigo,
      grupo: motivoTiss.grupo,
      descricao: motivoTiss.descricao,
      descricaoSimplificada: motivoTiss.descricaoSimplificada,
      argumentoContestacao: motivoTiss.argumentoContestacao,
      acoesRecomendadas: motivoTiss.acoesRecomendadas,
      documentosSugeridos: motivoTiss.documentosSugeridos,
      dificuldadeReversao: motivoTiss.dificuldadeReversao,
      probabilidadeSucesso: motivoTiss.probabilidadeSucesso,
      tipoOrigem: "tiss" as const,
      estabelecimentoId: null,
      ativo: "sim" as const,
      criadoPor: null,
      createdAt: null,
      updatedAt: null,
      fonte: "tiss" as const,
    };
  }

  return null;
}

/**
 * Listar todos os grupos de motivos de glosa disponíveis
 */
export async function getGruposMotivosGlosa(estabelecimentoId?: number) {
  const conditions = [];

  if (estabelecimentoId) {
    conditions.push(
      or(
        eq(motivosGlosa.estabelecimentoId, estabelecimentoId),
        isNull(motivosGlosa.estabelecimentoId)
      )
    );
  }

  conditions.push(eq(motivosGlosa.ativo, "sim"));

  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db
    .selectDistinct({ grupo: motivosGlosa.grupo })
    .from(motivosGlosa)
    .where(and(...conditions))
    .orderBy(motivosGlosa.grupo);

  // Combinar com grupos do dicionário TISS
  const { GLOSAS_TISS } = await import("../shared/glossaryGlosas");
  const gruposTiss: string[] = Object.values(GLOSAS_TISS).map(g => g.grupo);
  const gruposBanco: string[] = result.map((r: { grupo: string }) => r.grupo);

  const todosGruposSet = new Set<string>([...gruposTiss, ...gruposBanco]);
  const todosGrupos = Array.from(todosGruposSet).sort();

  return todosGrupos;
}


// ============ MÉTRICAS DE ENVIO DE XML ============

export interface MetricasEnvioXML {
  resumo: {
    totalArquivos: number;
    totalProcedimentos: number;
    valorTotalFaturado: number;
    arquivosHoje: number;
    valorHoje: number;
  };
  porDia: Array<{
    data: string;
    arquivos: number;
    procedimentos: number;
    valorFaturado: number;
  }>;
  porUsuario: Array<{
    userId: number;
    userName: string;
    totalArquivos: number;
    totalProcedimentos: number;
    valorTotalFaturado: number;
    mediaValorPorArquivo: number;
  }>;
  porConvenio: Array<{
    convenioId: number;
    convenioNome: string;
    totalArquivos: number;
    valorFaturado: number;
  }>;
}

export async function getMetricasEnvioXML(filters: {
  dataInicio?: Date;
  dataFim?: Date;
  estabelecimentoId?: number;
}): Promise<MetricasEnvioXML> {
  const db = await getDb();
  if (!db) return {
    resumo: {
      totalArquivos: 0,
      totalProcedimentos: 0,
      valorTotalFaturado: 0,
      arquivosHoje: 0,
      valorHoje: 0,
    },
    porDia: [],
    porUsuario: [],
    porConvenio: [],
  };

  // Buscar arquivos XML enviados
  const conditions: any[] = [
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
  ];

  if (filters.dataInicio) {
    conditions.push(gte(arquivos.createdAt, filters.dataInicio));
  }
  if (filters.dataFim) {
    conditions.push(lte(arquivos.createdAt, filters.dataFim));
  }
  if (filters.estabelecimentoId) {
    conditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  const arquivosEnviados = await db
    .select()
    .from(arquivos)
    .where(and(...conditions))
    .orderBy(desc(arquivos.createdAt));

  // Buscar usuários
  const userIds = Array.from(new Set(arquivosEnviados.filter(a => a.userId).map(a => a.userId!)));
  const usuariosResult = userIds.length > 0 ? await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds)) : [];
  const userMap = new Map(usuariosResult.map(u => [u.id, u.name]));

  // Buscar convênios
  const convenioIds = Array.from(new Set(arquivosEnviados.filter(a => a.convenioId).map(a => a.convenioId!)));
  const conveniosResult = convenioIds.length > 0 ? await db
    .select({ id: convenios.id, nome: convenios.nome })
    .from(convenios)
    .where(inArray(convenios.id, convenioIds)) : [];
  const convenioMap = new Map(conveniosResult.map(c => [c.id, c.nome]));

  // Calcular métricas
  const hoje = new Date().toISOString().split('T')[0];
  let totalArquivos = 0;
  let totalProcedimentos = 0;
  let valorTotalFaturado = 0;
  let arquivosHoje = 0;
  let valorHoje = 0;

  const porDiaMap: { [key: string]: { arquivos: number; procedimentos: number; valorFaturado: number } } = {};
  const porUsuarioMap: { [key: number]: { totalArquivos: number; totalProcedimentos: number; valorTotalFaturado: number } } = {};
  const porConvenioMap: { [key: number]: { totalArquivos: number; valorFaturado: number } } = {};

  for (const arq of arquivosEnviados) {
    const dataArq = arq.createdAt ? new Date(arq.createdAt).toISOString().split('T')[0] : 'N/A';

    // Buscar procedimentos do arquivo
    const procs = await db
      .select()
      .from(faturamentoTiss)
      .where(eq(faturamentoTiss.arquivoId, arq.id));

    const qtdProcedimentos = procs.length;
    const valorArquivo = procs.reduce((sum, p) => sum + parseFloat(String(p.valorFaturado || 0)), 0);

    totalArquivos++;
    totalProcedimentos += qtdProcedimentos;
    valorTotalFaturado += valorArquivo;

    if (dataArq === hoje) {
      arquivosHoje++;
      valorHoje += valorArquivo;
    }

    // Por dia
    if (!porDiaMap[dataArq]) {
      porDiaMap[dataArq] = { arquivos: 0, procedimentos: 0, valorFaturado: 0 };
    }
    porDiaMap[dataArq].arquivos++;
    porDiaMap[dataArq].procedimentos += qtdProcedimentos;
    porDiaMap[dataArq].valorFaturado += valorArquivo;

    // Por usuário
    if (arq.userId) {
      if (!porUsuarioMap[arq.userId]) {
        porUsuarioMap[arq.userId] = { totalArquivos: 0, totalProcedimentos: 0, valorTotalFaturado: 0 };
      }
      porUsuarioMap[arq.userId].totalArquivos++;
      porUsuarioMap[arq.userId].totalProcedimentos += qtdProcedimentos;
      porUsuarioMap[arq.userId].valorTotalFaturado += valorArquivo;
    }

    // Por convênio
    if (arq.convenioId) {
      if (!porConvenioMap[arq.convenioId]) {
        porConvenioMap[arq.convenioId] = { totalArquivos: 0, valorFaturado: 0 };
      }
      porConvenioMap[arq.convenioId].totalArquivos++;
      porConvenioMap[arq.convenioId].valorFaturado += valorArquivo;
    }
  }

  // Converter mapas para arrays
  const porDia = Object.entries(porDiaMap)
    .map(([data, valores]) => ({ data, ...valores }))
    .sort((a, b) => a.data.localeCompare(b.data))
    .slice(-30); // Últimos 30 dias

  const porUsuario = Object.entries(porUsuarioMap)
    .map(([userId, valores]) => ({
      userId: parseInt(userId),
      userName: userMap.get(parseInt(userId)) || 'Usuário Desconhecido',
      ...valores,
      mediaValorPorArquivo: valores.totalArquivos > 0 ? valores.valorTotalFaturado / valores.totalArquivos : 0,
    }))
    .sort((a, b) => b.valorTotalFaturado - a.valorTotalFaturado);

  const porConvenio = Object.entries(porConvenioMap)
    .map(([convenioId, valores]) => ({
      convenioId: parseInt(convenioId),
      convenioNome: convenioMap.get(parseInt(convenioId)) || 'Convênio Desconhecido',
      ...valores,
    }))
    .sort((a, b) => b.valorFaturado - a.valorFaturado);

  return {
    resumo: {
      totalArquivos,
      totalProcedimentos,
      valorTotalFaturado,
      arquivosHoje,
      valorHoje,
    },
    porDia,
    porUsuario,
    porConvenio,
  };
}


/**
 * Verifica se um usuário tem acesso a um módulo específico em um estabelecimento
 */
export async function verificarAcessoModulo(
  userId: number,
  estabelecimentoId: number,
  modulo: "dashboard" | "arquivos" | "comparacoes" | "faturamento" | "tabelasPreco" | "analiseGlosa" | "dicionarioGlosas" | "recursosGlosa" | "convenios" | "regrasNegocio" | "produtividade" | "estabelecimentos" | "permissoes" | "importacaoTasy" | "contasFaturadas" | "relatoriosTasy" | "relatoriosBi" | "relatoriosGlosasBi" | "relFaturadoRecebido" | "relPrevisaoPagamentosImec" | "relLaboratorio" | "relUltrassom" | "relVisitaHospitalar" | "relVisitasFaturadasXml" | "relOxUti" | "relOxUtiFaturado" | "relResumoPacienteOxUti" | "relFisioterapia" | "relComparativoMesAMes" | "relRecebimentoGeral" | "relFaturamento" | "faturamentoExterno" | "relAtendimentos" | "relCustos" | "relNaoRecebidos" | "relPrevisaoGlosa" | "conciliacaoContasPagas" | "recebimentosXml" | "recebimentosExcel" | "demonstrativo" | "contaConvenio" | "recursos" | "atendimentos" | "atendimentosFaturar" | "painelExecutivo" | "visaoGeral" | "financeiro" | "contratos" | "propostas" | "recursosHumanos" | "atendimentosConsolidados" | "nfseConsolidado"
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  // Admins têm acesso total
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (user?.role === "admin") return true;

  const [permissao] = await db
    .select()
    .from(permissoesEstabelecimento)
    .where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId)
    ))
    .limit(1);

  if (!permissao) return false;

  // Vínculo exclusivo da Esteira (Central SAFATLE) não libera rotas/módulos diretos no portal do hospital.
  if (permissao.somenteEsteira === "sim") return false;

  // Verificar permissão específica do módulo
  const moduloMap: Record<string, keyof typeof permissao | "acessoRecursosHumanos"> = {
    dashboard: "acessoDashboard",
    arquivos: "acessoArquivos",
    comparacoes: "acessoComparacoes",
    faturamento: "acessoFaturamento",
    tabelasPreco: "acessoTabelasPreco",
    analiseGlosa: "acessoAnaliseGlosa",
    dicionarioGlosas: "acessoDicionarioGlosas",
    recursosGlosa: "acessoRecursosGlosa",
    convenios: "acessoConvenios",
    regrasNegocio: "acessoRegrasNegocio",
    produtividade: "acessoProdutividade",
    estabelecimentos: "acessoEstabelecimentos",
    permissoes: "acessoPermissoes",
    importacaoTasy: "acessoImportacaoTasy",
    contasFaturadas: "acessoContasFaturadas",
    relatoriosTasy: "acessoRelatoriosTasy",
    relatoriosBi: "acessoRelatoriosBi",
    relatoriosGlosasBi: "acessoRelatoriosGlosasBi",
    conciliacaoContasPagas: "acessoConciliacaoContasPagas",
    recebimentosXml: "acessoRecebimentosXml",
    recebimentosExcel: "acessoRecebimentosExcel",
    demonstrativo: "acessoDemonstrativo",
    contaConvenio: "acessoContaConvenio",
    recursos: "acessoRecursos",
    atendimentos: "acessoAtendimentos",
    atendimentosFaturar: "acessoAtendimentosFaturar",
    // Permissões granulares por relatório
    relFaturadoRecebido: "acessoRelFaturadoRecebido",
    relPrevisaoPagamentosImec: "acessoRelPrevisaoPagamentosImec",
    relLaboratorio: "acessoRelLaboratorio",
    relUltrassom: "acessoRelUltrassom",
    relVisitaHospitalar: "acessoRelVisitaHospitalar",
    relVisitasFaturadasXml: "acessoRelVisitasFaturadasXml",
    relOxUti: "acessoRelOxUti",
    relOxUtiFaturado: "acessoRelOxUtiFaturado",
    relResumoPacienteOxUti: "acessoRelResumoPacienteOxUti",
    relFisioterapia: "acessoRelFisioterapia",
    relComparativoMesAMes: "acessoRelComparativoMesAMes",
    relRecebimentoGeral: "acessoRelRecebimentoGeral",
    relFaturamento: "acessoRelFaturamento",
    relAtendimentos: "acessoRelAtendimentos",
    relCustos: "acessoRelCustos",
    relNaoRecebidos: "acessoRelNaoRecebidos",
    relPrevisaoGlosa: "acessoRelPrevisaoGlosa",
    faturamentoExterno: "acessoFaturamentoExterno",
    // Módulos Safatle
    painelExecutivo: "acessoPainelExecutivo",
    visaoGeral: "acessoVisaoGeral",
    financeiro: "acessoFinanceiro",
    contratos: "acessoContratos",
    propostas: "acessoPropostas",
    recursosHumanos: "acessoRecursosHumanos",
    atendimentosConsolidados: "acessoAtendimentosConsolidados",
    nfseConsolidado: "acessoNfseConsolidado",
  };

  const campo = moduloMap[modulo];
  if (!campo) return false;

  const [permissaoCompleta] =
    modulo === "recursosHumanos"
      ? await anexarAcessoRecursosHumanos([permissao])
      : [permissao as typeof permissao & { acessoRecursosHumanos?: "sim" | "nao" }];
  const valor = (permissaoCompleta as Record<string, unknown>)[campo];
  if (valor === "sim") return true;
  if (valor === "nao") return false;

  return permissao.grupoServico === "administrador";
}

/**
 * Retorna os módulos permitidos para um grupo de serviço
 */
export function getModulosPermitidosPorGrupo(grupoServico: string): Record<string, "sim" | "nao"> {
  const validGroups: StandardServiceGroup[] = ["administrador", "faturista", "recurso_glosa", "gestor", "visualizador", "usuario_tasy"];
  const group = validGroups.includes(grupoServico as StandardServiceGroup)
    ? grupoServico as StandardServiceGroup
    : "visualizador";
  return getModulePermissionsForGroup(group);
}

/**
 * Retorna os módulos permitidos para o grupo Usuário Tasy
 */
export function getModulosTasyUser(): Record<string, "sim" | "nao"> {
  return getModulePermissionsForGroup("usuario_tasy");
}

/**
 * Lista todos os usuários do sistema (para seleção ao adicionar permissões)
 */
export async function listarTodosUsuarios() {
  const db = await getDb();
  if (!db) return [];

  const usuarios = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .orderBy(users.name);

  // Buscar contagem de estabelecimentos para cada usuário
  const usuariosComContagem = await Promise.all(
    usuarios.map(async (user) => {
      const permissoes = await db
        .select({ estabelecimentoId: permissoesEstabelecimento.estabelecimentoId })
        .from(permissoesEstabelecimento)
        .where(eq(permissoesEstabelecimento.userId, user.id));
      return {
        ...user,
        estabelecimentosCount: permissoes.length,
      };
    })
  );

  return usuariosComContagem;
}

export async function listarUsuariosPorEstabelecimentos(estabelecimentosIds: number[]) {
  const db = await getDb();
  if (!db || estabelecimentosIds.length === 0) return [];

  const usuarios = await db
    .selectDistinct({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .innerJoin(permissoesEstabelecimento, eq(permissoesEstabelecimento.userId, users.id))
    .where(inArray(permissoesEstabelecimento.estabelecimentoId, estabelecimentosIds))
    .orderBy(users.name);

  return Promise.all(usuarios.map(async (user) => {
    const permissoes = await db
      .select({ estabelecimentoId: permissoesEstabelecimento.estabelecimentoId })
      .from(permissoesEstabelecimento)
      .where(and(
        eq(permissoesEstabelecimento.userId, user.id),
        inArray(permissoesEstabelecimento.estabelecimentoId, estabelecimentosIds),
      ));
    return { ...user, estabelecimentosCount: permissoes.length };
  }));
}

/**
 * Exclui um usuário do sistema
 */
export async function deleteUsuario(userId: number, adminId: number): Promise<{ success: boolean; message: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se o usuário existe
  const [usuario] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!usuario) {
    return { success: false, message: "Usuário não encontrado" };
  }

  // Não permitir excluir a si mesmo
  if (userId === adminId) {
    return { success: false, message: "Você não pode excluir seu próprio usuário" };
  }

  // Verificar se é o owner do sistema (não pode ser excluído)
  const ownerOpenId = process.env.OWNER_OPEN_ID;
  if (usuario.openId === ownerOpenId) {
    return { success: false, message: "O proprietário do sistema não pode ser excluído" };
  }

  // Remover permissões de estabelecimento do usuário
  await db.delete(permissoesEstabelecimento).where(eq(permissoesEstabelecimento.userId, userId));

  // Remover logs de auditoria relacionados ao usuário
  await db.delete(logAuditoriaPermissoes).where(
    or(
      eq(logAuditoriaPermissoes.usuarioId, userId),
      eq(logAuditoriaPermissoes.usuarioAfetadoId, userId)
    )
  );

  // Buscar nome do admin para o log
  const [admin] = await db.select().from(users).where(eq(users.id, adminId)).limit(1);

  // Excluir o usuário
  await db.delete(users).where(eq(users.id, userId));

  // Registrar log de auditoria (o usuário já foi excluído, então usamos o admin como afetado também)
  await db.insert(logAuditoriaPermissoes).values({
    usuarioId: adminId,
    usuarioNome: admin?.name || "Admin",
    usuarioAfetadoId: adminId, // O usuário já foi excluído
    usuarioAfetadoNome: usuario.name || "Usuário excluído",
    tipoAcao: "remover_permissao",
    descricao: `Usuário ${usuario.name} (${usuario.email || usuario.openId}) excluído do sistema`,
  });

  return { success: true, message: "Usuário excluído com sucesso" };
}


// ============================================
// Grupos de Serviço Personalizados
// ============================================

import { gruposServico, logAuditoriaPermissoes, InsertGrupoServico, InsertLogAuditoriaPermissoes } from "../drizzle/schema";

/**
 * Lista todos os grupos de serviço (pré-definidos + personalizados)
 */
export async function listarGruposServico(estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(gruposServico.ativo, "sim")];

  // Filtrar por estabelecimento ou grupos globais
  if (estabelecimentoId) {
    conditions.push(
      or(
        isNull(gruposServico.estabelecimentoId),
        eq(gruposServico.estabelecimentoId, estabelecimentoId)
      )!
    );
  }

  const grupos = await db
    .select()
    .from(gruposServico)
    .where(and(...conditions))
    .orderBy(gruposServico.nome);

  return grupos;
}

/**
 * Cria um novo grupo de serviço personalizado
 */
export async function criarGrupoServico(dados: InsertGrupoServico) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(gruposServico).values(dados);
  return result[0].insertId;
}

/**
 * Atualiza um grupo de serviço existente
 */
export async function atualizarGrupoServico(id: number, dados: Partial<InsertGrupoServico>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(gruposServico)
    .set(dados)
    .where(eq(gruposServico.id, id));
}

/**
 * Exclui um grupo de serviço (soft delete)
 */
export async function excluirGrupoServico(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se é grupo do sistema
  const grupo = await db.select().from(gruposServico).where(eq(gruposServico.id, id)).limit(1);
  if (grupo[0]?.sistemaGrupo === "sim") {
    throw new Error("Não é possível excluir grupos do sistema");
  }

  await db.update(gruposServico)
    .set({ ativo: "nao" })
    .where(eq(gruposServico.id, id));
}

/**
 * Busca um grupo de serviço por ID
 */
export async function buscarGrupoServicoPorId(id: number) {
  const db = await getDb();
  if (!db) return null;

  const grupos = await db
    .select()
    .from(gruposServico)
    .where(eq(gruposServico.id, id))
    .limit(1);

  return grupos[0] || null;
}

// ============================================
// Log de Auditoria de Permissões
// ============================================

/**
 * Registra uma ação no log de auditoria
 */
export async function registrarLogAuditoria(dados: InsertLogAuditoriaPermissoes) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.insert(logAuditoriaPermissoes).values({
    ...dados,
    valoresNovos: markRhPermissionAuditOnly(dados.tipoAcao, dados.valoresNovos),
  });
}

/**
 * Lista logs de auditoria com filtros
 */
export async function listarLogsAuditoria(filtros: {
  estabelecimentoId?: number;
  usuarioId?: number;
  usuarioAfetadoId?: number;
  tipoAcao?: string;
  dataInicio?: Date;
  dataFim?: Date;
  limite?: number;
  offset?: number;
}) {
  const db = await getDb();
  if (!db) return { logs: [], total: 0 };

  const conditions: SQL[] = [];

  if (filtros.estabelecimentoId) {
    conditions.push(eq(logAuditoriaPermissoes.estabelecimentoId, filtros.estabelecimentoId));
  }
  if (filtros.usuarioId) {
    conditions.push(eq(logAuditoriaPermissoes.usuarioId, filtros.usuarioId));
  }
  if (filtros.usuarioAfetadoId) {
    conditions.push(eq(logAuditoriaPermissoes.usuarioAfetadoId, filtros.usuarioAfetadoId));
  }
  if (filtros.tipoAcao) {
    conditions.push(eq(logAuditoriaPermissoes.tipoAcao, filtros.tipoAcao as any));
  }
  if (filtros.dataInicio) {
    conditions.push(gte(logAuditoriaPermissoes.createdAt, filtros.dataInicio));
  }
  if (filtros.dataFim) {
    conditions.push(lte(logAuditoriaPermissoes.createdAt, filtros.dataFim));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Contar total
  const countResult = await db
    .select({ count: sql<number>`count(*)` })
    .from(logAuditoriaPermissoes)
    .where(whereClause);
  const total = countResult[0]?.count || 0;

  // Buscar logs
  let query = db
    .select()
    .from(logAuditoriaPermissoes)
    .where(whereClause)
    .orderBy(desc(logAuditoriaPermissoes.createdAt));

  if (filtros.limite) {
    query = query.limit(filtros.limite) as any;
  }
  if (filtros.offset) {
    query = query.offset(filtros.offset) as any;
  }

  const logs = await query;

  return { logs, total };
}

/**
 * Cria um novo usuário no sistema
 */
export async function criarUsuario(dados: {
  name: string;
  email: string;
  role?: "admin" | "user" | "tasy_user";
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const emailCanonical = dados.email.trim().toLowerCase();
  // Verificar identidade canônica para impedir duplicidades por caixa ou espaços.
  const existente = await db
    .select()
    .from(users)
    .where(sql`LOWER(TRIM(${users.email})) = ${emailCanonical}`)
    .limit(1);

  if (existente.length > 0) {
    throw new Error("Email já cadastrado no sistema");
  }

  const result = await db.insert(users).values({
    name: dados.name,
    email: dados.email.trim(),
    emailCanonical,
    role: dados.role || "user",
    openId: `manual_${Date.now()}`, // Placeholder até login OAuth
  });

  return result[0].insertId;
}


// ============ PASSWORD FUNCTIONS ============
import bcrypt from "bcryptjs";

/**
 * Define ou atualiza a senha de um usuário
 */
export async function setUserPassword(userId: number, newPassword: string): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Hash da senha com bcrypt (12 rounds)
  const passwordHash = await bcrypt.hash(newPassword, 12);

  await db
    .update(users)
    .set({
      passwordHash,
      sessionVersion: sql`${users.sessionVersion} + 1`,
    })
    .where(eq(users.id, userId));

  return true;
}

/**
 * Verifica se a senha atual do usuário está correta
 */
export async function verifyUserPassword(userId: number, password: string): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [user] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user || !user.passwordHash) {
    return false;
  }

  return bcrypt.compare(password, user.passwordHash);
}

/**
 * Verifica se o usuário já tem uma senha definida
 */
export async function hasUserPassword(userId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const [user] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return !!user?.passwordHash;
}

/**
 * Altera a senha do usuário (requer senha atual)
 */
export async function changeUserPassword(
  userId: number,
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; message: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se o usuário tem senha definida
  const hasPassword = await hasUserPassword(userId);

  if (hasPassword) {
    // Se tem senha, verificar a senha atual
    const isValid = await verifyUserPassword(userId, currentPassword);
    if (!isValid) {
      return { success: false, message: "Senha atual incorreta" };
    }
  }

  // Validar nova senha
  if (newPassword.length < 6) {
    return { success: false, message: "A nova senha deve ter pelo menos 6 caracteres" };
  }

  // Definir nova senha
  await setUserPassword(userId, newPassword);

  return { success: true, message: "Senha alterada com sucesso" };
}


// ============ ESTABELECIMENTOS DO USUÁRIO ============

/**
 * Busca os estabelecimentos que um usuário tem acesso
 */
export async function getEstabelecimentosUsuario(userId: number) {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: estabelecimentos.id,
      nome: estabelecimentos.nome,
      cnpj: estabelecimentos.cnpj,
      endereco: estabelecimentos.endereco,
      podeVisualizar: permissoesEstabelecimento.podeVisualizar,
      podeEditar: permissoesEstabelecimento.podeEditar,
      podeExcluir: permissoesEstabelecimento.podeExcluir,
      podeGerenciar: permissoesEstabelecimento.podeGerenciar,
      somenteEsteira: permissoesEstabelecimento.somenteEsteira,
    })
    .from(permissoesEstabelecimento)
    .innerJoin(
      estabelecimentos,
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentos.id)
    )
    .where(eq(permissoesEstabelecimento.userId, userId))
    .orderBy(estabelecimentos.nome);

  return result;
}


/**
 * Busca um usuário pelo ID
 */
export async function getUserById(userId: number) {
  const db = await getDb();
  if (!db) return undefined;

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  return user;
}


/**
 * Atualiza os estabelecimentos de um usuário (adiciona e remove conforme necessário)
 */
export async function atualizarEstabelecimentosUsuario(
  userId: number,
  novosEstabelecimentosIds: number[],
  adminId: number
): Promise<{ adicionados: number; removidos: number }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Buscar estabelecimentos atuais do usuário
  const estabelecimentosAtuais = await getEstabelecimentosUsuario(userId);
  const idsAtuais = estabelecimentosAtuais.map(e => e.id);

  // Calcular diferenças
  const idsParaAdicionar = novosEstabelecimentosIds.filter(id => !idsAtuais.includes(id));
  const idsParaRemover = idsAtuais.filter(id => !novosEstabelecimentosIds.includes(id));

  // Remover estabelecimentos
  for (const estabelecimentoId of idsParaRemover) {
    await deletePermissaoEstabelecimento(userId, estabelecimentoId);

    // Registrar no log de auditoria
    await registrarLogAuditoria({
      usuarioId: adminId,
      usuarioAfetadoId: userId,
      estabelecimentoId: estabelecimentoId,
      tipoAcao: "editar_estabelecimentos",
      descricao: `Removido acesso ao estabelecimento`,
    });
  }

  // Adicionar novos estabelecimentos
  for (const estabelecimentoId of idsParaAdicionar) {
    await upsertPermissaoEstabelecimento({
      userId,
      estabelecimentoId,
      grupoServico: "visualizador",
      podeVisualizar: "sim",
      podeEditar: "nao",
      podeExcluir: "nao",
      podeGerenciar: "nao",
      acessoDashboard: "sim",
      acessoArquivos: "nao",
      acessoComparacoes: "nao",
      acessoFaturamento: "nao",
      acessoTabelasPreco: "nao",
      acessoAnaliseGlosa: "nao",
      acessoDicionarioGlosas: "nao",
      acessoRecursosGlosa: "nao",
      acessoConvenios: "nao",
      acessoRegrasNegocio: "nao",
      acessoProdutividade: "nao",
      acessoEstabelecimentos: "nao",
      acessoPermissoes: "nao",
      acessoImportacaoTasy: "nao",
      acessoContasFaturadas: "nao",
      acessoRelatoriosTasy: "nao",
      acessoRelatoriosBi: "nao",
      acessoConciliacaoContasPagas: "nao",
      acessoRecebimentosXml: "nao",
      acessoRecebimentosExcel: "nao",
      acessoDemonstrativo: "nao",
      acessoContaConvenio: "nao",
      acessoRecursos: "nao",
      acessoAtendimentos: "nao",
      acessoAtendimentosFaturar: "nao",
    });

    // Registrar no log de auditoria
    await registrarLogAuditoria({
      usuarioId: adminId,
      usuarioAfetadoId: userId,
      estabelecimentoId: estabelecimentoId,
      tipoAcao: "editar_estabelecimentos",
      descricao: `Adicionado acesso ao estabelecimento`,
    });
  }

  return {
    adicionados: idsParaAdicionar.length,
    removidos: idsParaRemover.length,
  };
}


// ============ LOTES DE RECURSOS ============

/**
 * Lista lotes de recursos com filtros
 */
export async function listarLotesRecurso(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const db = await getDb();
  if (!db) return { lotes: [], total: 0 };

  const page = params.page || 1;
  const limit = params.limit || 20;
  const offset = (page - 1) * limit;

  const conditions: SQL[] = [];

  if (params.estabelecimentoId) {
    conditions.push(eq(lotesRecurso.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(lotesRecurso.convenioId, params.convenioId));
  }

  if (params.status) {
    conditions.push(eq(lotesRecurso.status, params.status as any));
  }

  if (params.search) {
    conditions.push(
      or(
        like(lotesRecurso.numeroLote, `%${params.search}%`),
        like(lotesRecurso.protocoloEnvio, `%${params.search}%`)
      )!
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const lotes = await db
    .select()
    .from(lotesRecurso)
    .where(whereClause)
    .orderBy(desc(lotesRecurso.createdAt))
    .limit(limit)
    .offset(offset);

  const [countResult] = await db
    .select({ count: sql<number>`count(*)` })
    .from(lotesRecurso)
    .where(whereClause);

  // Enriquecer cada lote com contagem de protocolos distintos
  const lotesComProtocolos = await Promise.all(
    lotes.map(async (lote) => {
      // Buscar guias do lote
      const guias = await db
        .select({ guiaNumero: recursosGlosa.guiaNumero })
        .from(recursosGlosa)
        .where(and(eq(recursosGlosa.loteId, lote.id), eq(recursosGlosa.estabelecimentoId, lote.estabelecimentoId!), eq(recursosGlosa.convenioId, lote.convenioId)));
      const guiasUnicas = [...new Set(guias.map(g => g.guiaNumero).filter(Boolean))];

      if (guiasUnicas.length === 0) {
        return { ...lote, totalProtocolos: 0, protocolos: [] as string[] };
      }

      // Buscar protocolos distintos do demonstrativo para essas guias
      const protocolosResult = await db
        .selectDistinct({ protocolo: demonstrativo.protocolo })
        .from(demonstrativo)
        .where(
          and(
            inArray(demonstrativo.numeroGuia, guiasUnicas as string[]),
            eq(demonstrativo.estabelecimentoId, lote.estabelecimentoId!),
            eq(demonstrativo.convenioId, lote.convenioId),
            sql`${demonstrativo.valorGlosa} > 0`,
            sql`${demonstrativo.protocolo} IS NOT NULL AND ${demonstrativo.protocolo} != ''`
          )
        );

      const protocolos = protocolosResult.map(p => p.protocolo).filter(Boolean) as string[];
      return { ...lote, totalProtocolos: protocolos.length || 1, protocolos };
    })
  );

  return {
    lotes: lotesComProtocolos,
    total: countResult?.count || 0,
  };
}

/**
 * Valores de recurso usam Decimal antes da serialização. Pagamento original,
 * recebimento do recurso e acatamento são fatos distintos.
 */
const DecimalRecurso = Decimal.clone({ precision: 40 });

type FonteItemRecurso = "demonstrativo" | "conciliacao" | "recursos_glosa" | "antigo" | "xml_lote";

function decimalRecurso(valor: unknown): Decimal {
  if (valor === null || valor === undefined || valor === "") return new DecimalRecurso(0);
  const texto = String(valor).trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(texto)) return new DecimalRecurso(0);
  const decimal = new DecimalRecurso(texto);
  return decimal.isFinite() ? decimal : new DecimalRecurso(0);
}

function textoMoedaRecurso(valor: unknown): string {
  return decimalRecurso(valor).toDecimalPlaces(2, DecimalRecurso.ROUND_HALF_UP).toFixed(2);
}

function textoMoedaRecursoOuNulo(valor: unknown): string | null {
  return valor === null || valor === undefined || valor === ""
    ? null
    : textoMoedaRecurso(valor);
}

function numeroMoedaRecurso(valor: unknown): number {
  const decimal = decimalRecurso(valor).toDecimalPlaces(2, DecimalRecurso.ROUND_HALF_UP);
  const centavos = decimal.times(100);
  if (!centavos.isInteger() || centavos.abs().greaterThan(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Valor de recurso fora da faixa segura de centavos.");
  }
  const numero = centavos.toNumber() / 100;
  if (!new DecimalRecurso(String(numero)).equals(decimal)) {
    throw new Error("Valor de recurso perderia precisão na serialização.");
  }
  return numero;
}

function somarMoedasRecurso(valores: Iterable<unknown>): Decimal {
  let total = new DecimalRecurso(0);
  for (const valor of valores) total = total.plus(decimalRecurso(valor));
  return total;
}

function statusComAcatamento(status: unknown): boolean {
  return status === "deferido" || status === "deferido_parcial";
}

function itemPertenceAoLote(item: Record<string, any>, lote: Record<string, any>): boolean {
  return Number(item.estabelecimentoId) === Number(lote.estabelecimentoId)
    && Number(item.convenioId) === Number(lote.convenioId);
}

function normalizarItemFinanceiroRecurso(
  item: Record<string, any>,
  fonte: FonteItemRecurso,
) {
  const manual = fonte === "recursos_glosa" || fonte === "antigo";
  const valorRecebidoRecurso = manual ? textoMoedaRecurso(item.valorRecebido) : "0.00";
  const dataRecebimentoRecurso = manual ? item.dataPagamento || null : null;
  const valorAcatado = manual && statusComAcatamento(item.status)
    ? textoMoedaRecurso(item.valorRecuperado)
    : "0.00";

  return {
    ...item,
    fonte,
    // Pagamento do retorno original não comprova recebimento do recurso.
    valorPagoOriginal: manual ? null : textoMoedaRecursoOuNulo(item.valorPagoOriginal),
    dataPagamentoOriginal: manual ? null : item.dataPagamentoOriginal || null,
    // Somente recursosGlosa registra controle manual de recebimento nesta fase.
    valorRecebidoRecurso,
    dataRecebimentoRecurso,
    // Aliases legados sempre significam recebimento do recurso, nunca pagamento original.
    valorRecebido: valorRecebidoRecurso,
    dataPagamento: dataRecebimentoRecurso,
    // Acatamento exige status final e valor manual de recursosGlosa.
    valorAcatado,
    valorRecuperado: valorAcatado,
  };
}

function resumoFinanceiroItensRecurso(itens: Array<Record<string, any>>) {
  const totalValorPagoOriginal = somarMoedasRecurso(itens.map(item => item.valorPagoOriginal));
  const totalValorRecebidoRecurso = somarMoedasRecurso(itens.map(item => item.valorRecebidoRecurso));
  const totalValorAcatado = somarMoedasRecurso(itens.map(item => item.valorAcatado));
  return {
    totalValorPagoOriginal: textoMoedaRecurso(totalValorPagoOriginal),
    totalValorRecebidoRecurso: textoMoedaRecurso(totalValorRecebidoRecurso),
    totalValorAcatado: textoMoedaRecurso(totalValorAcatado),
  };
}

/**
 * Busca resumo dos lotes de recursos.
 * Os totais de recebimento e acatamento vêm dos registros manuais dos itens.
 * Totais do lote são expostos apenas como histórico rastreável, sem DML.
 */
export async function getResumoLotesRecurso(estabelecimentoId?: number, dbOverride?: any) {
  const db = dbOverride ?? await getDb();
  if (!db) return {
    totalLotes: 0,
    lotesEnviados: 0,
    lotesRespondidos: 0,
    lotesPendentes: 0,
    valorTotalGlosado: 0,
    valorTotalRecursado: 0,
    valorTotalRecuperado: 0,
    valorTotalAcatado: 0,
    valorTotalRecebido: 0,
    valorTotalHistoricoRecebido: 0,
    valorTotalHistoricoAcatado: 0,
    divergenciaHistoricoRecebido: 0,
    divergenciaHistoricoAcatado: 0,
    registrosRecebimentoManual: 0,
    registrosAcatados: 0,
    fontesValores: {
      recebimentoRecurso: "recursosGlosa.valorRecebido",
      acatamento: "recursosGlosa.valorRecuperado (deferido/deferido_parcial)",
      historicoLote: "lotesRecurso (somente rastreabilidade)",
    },
    lotesVencendo: 0,
  };

  const conditions: SQL[] = [];
  if (estabelecimentoId) {
    conditions.push(eq(lotesRecurso.estabelecimentoId, estabelecimentoId));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const lotes = await db
    .select()
    .from(lotesRecurso)
    .where(whereClause);

  const lotesPorId = new Map(lotes.map((lote: any) => [lote.id, lote]));
  const recursosDosLotes = lotes.length === 0
    ? []
    : await db
      .select()
      .from(recursosGlosa)
      .where(inArray(recursosGlosa.loteId, lotes.map((lote: any) => lote.id)));

  // Defesa adicional contra um vínculo legado entre unidade/convênio distintos.
  const recursosRastreaveis = recursosDosLotes.filter((recurso: any) => {
    const lote = lotesPorId.get(recurso.loteId);
    return lote && itemPertenceAoLote(recurso, lote);
  });

  const hoje = new Date();
  const em7Dias = new Date(hoje.getTime() + 7 * 24 * 60 * 60 * 1000);
  const totalLotes = lotes.length;
  let lotesEnviados = 0;
  let lotesRespondidos = 0;
  let lotesPendentes = 0;
  let valorTotalGlosado = new DecimalRecurso(0);
  let valorTotalRecursado = new DecimalRecurso(0);
  let valorTotalHistoricoRecebido = new DecimalRecurso(0);
  let valorTotalHistoricoAcatado = new DecimalRecurso(0);
  let lotesVencendo = 0;

  for (const lote of lotes) {
    valorTotalGlosado = valorTotalGlosado.plus(decimalRecurso(lote.valorTotalGlosado));
    valorTotalRecursado = valorTotalRecursado.plus(decimalRecurso(lote.valorTotalRecursado));
    valorTotalHistoricoRecebido = valorTotalHistoricoRecebido.plus(decimalRecurso(lote.valorTotalRecebido));
    valorTotalHistoricoAcatado = valorTotalHistoricoAcatado.plus(decimalRecurso(lote.valorTotalRecuperado));

    if (lote.status === "enviado" || lote.status === "em_analise") {
      lotesEnviados++;
      if (lote.dataPrazoPagamento && new Date(lote.dataPrazoPagamento) <= em7Dias) {
        lotesVencendo++;
      }
    } else if (lote.status === "respondido" || lote.status === "finalizado") {
      lotesRespondidos++;
    } else {
      lotesPendentes++;
    }
  }

  const valorTotalRecebido = somarMoedasRecurso(recursosRastreaveis.map((recurso: any) => recurso.valorRecebido));
  const recursosAcatados = recursosRastreaveis.filter((recurso: any) => statusComAcatamento(recurso.status));
  const valorTotalAcatado = somarMoedasRecurso(recursosAcatados.map((recurso: any) => recurso.valorRecuperado));
  const registrosRecebimentoManual = recursosRastreaveis.filter(
    (recurso: any) => !decimalRecurso(recurso.valorRecebido).isZero(),
  ).length;

  return {
    totalLotes,
    lotesEnviados,
    lotesRespondidos,
    lotesPendentes,
    valorTotalGlosado: numeroMoedaRecurso(valorTotalGlosado),
    valorTotalRecursado: numeroMoedaRecurso(valorTotalRecursado),
    // Alias existente mantido: agora apenas acatamento comprovado.
    valorTotalRecuperado: numeroMoedaRecurso(valorTotalAcatado),
    valorTotalAcatado: numeroMoedaRecurso(valorTotalAcatado),
    valorTotalRecebido: numeroMoedaRecurso(valorTotalRecebido),
    valorTotalHistoricoRecebido: numeroMoedaRecurso(valorTotalHistoricoRecebido),
    valorTotalHistoricoAcatado: numeroMoedaRecurso(valorTotalHistoricoAcatado),
    divergenciaHistoricoRecebido: numeroMoedaRecurso(valorTotalHistoricoRecebido.minus(valorTotalRecebido)),
    divergenciaHistoricoAcatado: numeroMoedaRecurso(valorTotalHistoricoAcatado.minus(valorTotalAcatado)),
    registrosRecebimentoManual,
    registrosAcatados: recursosAcatados.length,
    fontesValores: {
      recebimentoRecurso: "recursosGlosa.valorRecebido",
      acatamento: "recursosGlosa.valorRecuperado (deferido/deferido_parcial)",
      historicoLote: "lotesRecurso (somente rastreabilidade)",
    },
    lotesVencendo,
  };
}

/**
 * Atualiza um lote de recurso
 */
export async function atualizarLoteRecurso(params: {
  loteId: number;
  status?: string;
  protocoloEnvio?: string;
  dataEnvio?: Date;
  dataPrazoPagamento?: Date;
  dataResposta?: Date;
  valorTotalRecuperado?: string;
}) {
  const db = await getDb();
  if (!db) return { success: false };

  const updateData: any = {};

  if (params.status) updateData.status = params.status;
  if (params.protocoloEnvio) updateData.protocoloEnvio = params.protocoloEnvio;
  if (params.dataEnvio) updateData.dataEnvio = params.dataEnvio;
  if (params.dataPrazoPagamento) updateData.dataPrazoPagamento = params.dataPrazoPagamento;
  if (params.dataResposta) updateData.dataResposta = params.dataResposta;
  if (params.valorTotalRecuperado) updateData.valorTotalRecuperado = params.valorTotalRecuperado;

  await db
    .update(lotesRecurso)
    .set(updateData)
    .where(eq(lotesRecurso.id, params.loteId));

  return { success: true };
}

/**
 * Recalcula o valor total recebido de um lote somando os valores recebidos dos itens
 */
export async function recalcularTotalLote(
  loteId: number,
  dbOverride?: any,
): Promise<{ success: boolean; valorTotalRecebido: string }> {
  const db = dbOverride ?? await getDb();
  if (!db) return { success: false, valorTotalRecebido: "0" };

  const [lote] = await db
    .select({
      id: lotesRecurso.id,
      estabelecimentoId: lotesRecurso.estabelecimentoId,
      convenioId: lotesRecurso.convenioId,
    })
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);
  if (!lote) return { success: false, valorTotalRecebido: "0" };

  // Só inclui registros manuais que pertencem ao mesmo lote, unidade e convênio.
  const recursosDoLote = await db
    .select({
      valorRecebido: recursosGlosa.valorRecebido,
    })
    .from(recursosGlosa)
    .where(and(
      eq(recursosGlosa.loteId, lote.id),
      eq(recursosGlosa.estabelecimentoId, lote.estabelecimentoId),
      eq(recursosGlosa.convenioId, lote.convenioId),
    ));

  const valorTotalRecebido = textoMoedaRecurso(
    somarMoedasRecurso(recursosDoLote.map((recurso: any) => recurso.valorRecebido)),
  );

  // Não reescreve acatamento/recuperado: este caminho é somente de recebimento manual legado.
  await db
    .update(lotesRecurso)
    .set({ valorTotalRecebido })
    .where(and(
      eq(lotesRecurso.id, lote.id),
      eq(lotesRecurso.estabelecimentoId, lote.estabelecimentoId),
      eq(lotesRecurso.convenioId, lote.convenioId),
    ));

  return { success: true, valorTotalRecebido };
}

/**
 * Busca detalhes de um lote de recurso com seus recursos
 */
export async function getLoteRecursoById(loteId: number) {
  const db = await getDb();
  if (!db) return null;

  const [lote] = await db
    .select()
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);

  return lote || null;
}

/**
 * Complemento descritivo, nunca fonte financeira. As origens auxiliares são
 * ligadas por PK/ID de origem e escopo, portanto não multiplicam ca.
 * MIN não desempata: HAVING COUNT(*) = 1 só o libera se o candidato for único.
 *
 * TiDB não aceita subquery em condição ON ("ON condition doesn't support
 * subqueries yet"). Por isso o vínculo é resolvido como coluna
 * (demonstrativoVinculadoId) de uma tabela derivada com alias `ca`, e o
 * demonstrativo é ligado somente por PK + escopo. Use como fonte do FROM:
 * `FROM ${...}`; as colunas de conciliados_automatico continuam em `ca.*`.
 */
function fromConciliadosDemonstrativoLote() {
  return sql`
    (
      SELECT
        ca.*,
        CASE
          WHEN ca.recebimentoOrigem = 'demonstrativo' AND ca.recebimentoId IS NOT NULL
            THEN ca.recebimentoId
          WHEN ca.recebimentoId IS NULL
            AND (NULLIF(TRIM(ca.recebimentoOrigem), '') IS NULL OR ca.recebimentoOrigem = 'demonstrativo')
            THEN (
              SELECT MIN(candidato.id)
              FROM demonstrativo candidato
              WHERE candidato.estabelecimentoId = ca.estabelecimentoId
                AND candidato.convenio_id = ca.convenioId
                AND NULLIF(TRIM(ca.numeroGuia), '') IS NOT NULL
                AND NULLIF(TRIM(ca.codigoItem), '') IS NOT NULL
                AND candidato.numero_guia = ca.numeroGuia
                AND candidato.codigo_item = ca.codigoItem
                AND (COALESCE(ca.dataExecucao, fu.dataExecucao, ft.data_execucao) IS NULL
                  OR candidato.data_execucao = DATE(COALESCE(ca.dataExecucao, fu.dataExecucao, ft.data_execucao)))
                AND (ft.sequencial_item IS NULL OR candidato.sequencial_item = ft.sequencial_item)
                AND (NULLIF(TRIM(fu.protocolo), '') IS NULL OR candidato.protocolo = TRIM(fu.protocolo))
              HAVING COUNT(*) = 1
            )
        END AS demonstrativoVinculadoId
      FROM conciliados_automatico ca
      LEFT JOIN faturamento_unificado fu
        ON fu.id = ca.faturamentoUnificadoId
        AND fu.estabelecimentoId = ca.estabelecimentoId
        AND fu.convenioId = ca.convenioId
        AND fu.numeroGuia = ca.numeroGuia
        AND fu.codigoItem = ca.codigoItem
      LEFT JOIN faturamento_tiss ft
        ON fu.origemSistema = 'XML_TISS'
        AND CAST(ft.id AS CHAR) COLLATE utf8mb4_general_ci = fu.origemId
        AND ft.estabelecimentoId = ca.estabelecimentoId
        AND ft.convenioId = ca.convenioId
        AND (ft.numero_guia_prestador = ca.numeroGuia COLLATE utf8mb4_unicode_ci OR ft.numero_guia_operadora = ca.numeroGuia COLLATE utf8mb4_unicode_ci)
        AND ft.codigo_item = ca.codigoItem COLLATE utf8mb4_unicode_ci
    ) ca
    LEFT JOIN demonstrativo d
      ON d.id = ca.demonstrativoVinculadoId
      AND d.estabelecimentoId = ca.estabelecimentoId
      AND d.convenio_id = ca.convenioId
  `;
}

export async function getDetalhesLoteRecurso(loteId: number, dbOverride?: any) {
  const db = dbOverride ?? await getDb();
  if (!db) return null;

  const [lote] = await db
    .select()
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);

  if (!lote) return null;

  // NULL permite o fallback legado; string vazia é remoção explícita da defesa
  // (salvarJustificativaDemonstrativo) e não recupera classificacao_motivo.
  const [demoRows] = await db.execute(sql`
    SELECT
      d.id,
      d.estabelecimentoId AS estabelecimentoId,
      d.convenio_id AS convenioId,
      d.numero_guia AS guiaNumero,
      d.carteira_beneficiario AS pacienteCarteirinha,
      d.codigo_item AS codigoProcedimento,
      d.descricao_item AS descricaoProcedimento,
      d.nome_beneficiario AS pacienteNome,
      d.valor_glosa AS valorGlosado,
      COALESCE(d.valor_recurso, d.valor_glosa) AS valorRecursado,
      d.valor_pago AS valorPagoOriginal,
      d.data_pagamento AS dataPagamentoOriginal,
      d.recurso_status AS status,
      d.protocolo AS protocolo,
      d.erro_tiss AS erroTiss,
      COALESCE(NULLIF(TRIM(d.erro_tiss), ''), d.codigo_glosa) AS motivoGlosa,
      CASE WHEN d.justificativa_recurso IS NULL THEN NULLIF(TRIM(d.classificacao_motivo), '') ELSE TRIM(d.justificativa_recurso) END AS justificativa
    FROM demonstrativo d
    WHERE d.recurso_id = ${loteId}
      AND d.estabelecimentoId = ${lote.estabelecimentoId}
      AND d.convenio_id = ${lote.convenioId}
    ORDER BY d.nome_beneficiario, d.numero_guia, d.id
  `);

  const [concRows] = await db.execute(sql`
    SELECT
      ca.id,
      ca.estabelecimentoId AS estabelecimentoId,
      ca.convenioId AS convenioId,
      ca.numeroGuia AS guiaNumero,
      '' AS pacienteCarteirinha,
      ca.codigoItem AS codigoProcedimento,
      ca.descricaoItem AS descricaoProcedimento,
      ca.pacienteNome,
      ca.valorGlosa AS valorGlosado,
      COALESCE(ca.valorRecurso, ca.valorGlosa) AS valorRecursado,
      ca.valorPago AS valorPagoOriginal,
      NULL AS dataPagamentoOriginal,
      ca.statusRecursoItem AS status,
      d.protocolo AS protocolo,
      d.erro_tiss AS erroTiss,
      COALESCE(NULLIF(TRIM(d.erro_tiss), ''), NULLIF(TRIM(ca.motivoGlosa), ''), ca.codigoGlosa, d.codigo_glosa) AS motivoGlosa,
      '' AS justificativa
    FROM ${fromConciliadosDemonstrativoLote()}
    WHERE ca.xmlRecursoLoteId = ${loteId}
      AND ca.estabelecimentoId = ${lote.estabelecimentoId}
      AND ca.convenioId = ${lote.convenioId}
    ORDER BY ca.pacienteNome, ca.numeroGuia, ca.id
  `);

  const recursosDoLote = await db
    .select()
    .from(recursosGlosa)
    .where(and(
      eq(recursosGlosa.loteId, loteId),
      eq(recursosGlosa.estabelecimentoId, lote.estabelecimentoId),
      eq(recursosGlosa.convenioId, lote.convenioId),
    ))
    .orderBy(recursosGlosa.createdAt);

  const [convenio] = lote.convenioId
    ? await db.select().from(convenios).where(eq(convenios.id, lote.convenioId)).limit(1)
    : [null];
  const [estabelecimento] = lote.estabelecimentoId
    ? await db.select().from(estabelecimentos).where(eq(estabelecimentos.id, lote.estabelecimentoId)).limit(1)
    : [null];

  const itensDemonstrativo = (demoRows as unknown as any[])
    .filter(item => itemPertenceAoLote(item, lote))
    .map(item => normalizarItemFinanceiroRecurso({
      ...item,
      chaveItem: `demonstrativo-${item.id}`,
      editavelPagamento: false,
      valorGlosado: textoMoedaRecurso(item.valorGlosado),
      valorRecursado: textoMoedaRecurso(item.valorRecursado ?? item.valorGlosado),
    }, "demonstrativo"));
  const itensConciliacao = (concRows as unknown as any[])
    .filter(item => itemPertenceAoLote(item, lote))
    .map(item => normalizarItemFinanceiroRecurso({
      ...item,
      chaveItem: `conciliacao-${item.id}`,
      editavelPagamento: false,
      valorGlosado: textoMoedaRecurso(item.valorGlosado),
      valorRecursado: textoMoedaRecurso(item.valorRecursado ?? item.valorGlosado),
    }, "conciliacao"));
  const itensLegados = recursosDoLote
    .filter((item: any) => itemPertenceAoLote(item, lote))
    .map((item: any) => normalizarItemFinanceiroRecurso({
      ...item,
      chaveItem: `recursos_glosa-${item.id}`,
      editavelPagamento: true,
      valorGlosado: textoMoedaRecurso(item.valorGlosado),
      valorRecursado: textoMoedaRecurso(item.valorCobrado),
      motivoGlosa: item.motivoGlosaConvenio,
      justificativa: item.justificativaRecurso,
    }, "recursos_glosa"));

  let itens: any[] = [...itensDemonstrativo, ...itensConciliacao, ...itensLegados];

  // XML enviado é apenas uma reconstrução de itens solicitados: sem prova de
  // recebimento/acatamento, ambos permanecem explicitamente em zero.
  if (itens.length === 0 && lote.xmlUrl) {
    const exportacao = await getRecursosLoteParaExportacao(loteId, db);
    itens = (exportacao?.recursos || []).map((item: any, index: number) => normalizarItemFinanceiroRecurso({
      id: item.id || index + 1,
      chaveItem: item.chaveItem || `xml_lote-${index + 1}`,
      editavelPagamento: false,
      guiaNumero: item.guia,
      pacienteCarteirinha: item.carteirinha,
      codigoProcedimento: item.codigoProcedimento,
      descricaoProcedimento: item.descricaoProcedimento,
      pacienteNome: item.paciente,
      valorGlosado: textoMoedaRecurso(item.valorGlosado),
      valorRecursado: textoMoedaRecurso(item.valorRecursado ?? item.valorGlosado),
      valorPagoOriginal: null,
      dataPagamentoOriginal: null,
      status: item.status,
      motivoGlosa: item.motivoGlosa,
      justificativa: item.descricaoRecurso,
    }, "xml_lote"));
  }

  const resumoValores = resumoFinanceiroItensRecurso(itens);
  const totalHistoricoRecebido = textoMoedaRecurso(lote.valorTotalRecebido);
  const totalHistoricoAcatado = textoMoedaRecurso(lote.valorTotalRecuperado);
  const divergenciaHistoricoRecebido = textoMoedaRecurso(
    decimalRecurso(totalHistoricoRecebido).minus(decimalRecurso(resumoValores.totalValorRecebidoRecurso)),
  );
  const divergenciaHistoricoAcatado = textoMoedaRecurso(
    decimalRecurso(totalHistoricoAcatado).minus(decimalRecurso(resumoValores.totalValorAcatado)),
  );

  return {
    ...lote,
    convenioNome: convenio?.nome || "Não informado",
    estabelecimentoNome: estabelecimento?.nome || "Não informado",
    recursos: itens,
    itens,
    totalRecursos: itens.length,
    itensRegistrados: Number(lote.quantidadeItens || 0),
    itensLocalizados: itens.length,
    historicoIncompleto: itens.length < Number(lote.quantidadeItens || 0),
    // Alias consumido pela tela: recebido comprovado no recurso, não pago original.
    valorTotalRecebido: resumoValores.totalValorRecebidoRecurso,
    valorTotalRecebidoRecurso: resumoValores.totalValorRecebidoRecurso,
    valorTotalRecuperado: resumoValores.totalValorAcatado,
    valorTotalAcatado: resumoValores.totalValorAcatado,
    valorTotalPagoOriginal: resumoValores.totalValorPagoOriginal,
    totalHistoricoRecebido,
    totalHistoricoAcatado,
    divergenciaHistoricoRecebido,
    divergenciaHistoricoAcatado,
    inconsistenciaHistoricoRecebido: !decimalRecurso(divergenciaHistoricoRecebido).isZero(),
    inconsistenciaHistoricoAcatado: !decimalRecurso(divergenciaHistoricoAcatado).isZero(),
    fontesValores: {
      pagamentoOriginal: "demonstrativo.valor_pago | conciliados_automatico.valorPago",
      recebimentoRecurso: "recursosGlosa.valorRecebido",
      acatamento: "recursosGlosa.valorRecuperado (deferido/deferido_parcial)",
      historicoLote: "lotesRecurso (somente rastreabilidade)",
    },
  };
}

// ============ PADRÕES DE COBRANÇA E INSIGHTS DE IA ============

/**
 * Analisa os padrões de cobrança de um estabelecimento/convênio
 * Agrupa procedimentos por tipo e calcula médias, frequências e associações
 */
export async function analisarPadroesCobranca(params: {
  estabelecimentoId: number;
  convenioId?: number;
}): Promise<{
  padroes: Array<{
    codigoProcedimento: string;
    descricao: string;
    tipo: string;
    quantidadeMedia: number;
    valorMedio: number;
    frequencia: number;
    itensAssociados: Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      frequencia: number;
      quantidadeMedia: number;
    }>;
  }>;
  totalContas: number;
}> {
  const db = await getDb();
  if (!db) return { padroes: [], totalContas: 0 };

  // Buscar arquivos do estabelecimento
  const conditions: any[] = [
    eq(arquivos.estabelecimentoId, params.estabelecimentoId),
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
  ];

  if (params.convenioId) {
    conditions.push(eq(arquivos.convenioId, params.convenioId));
  }

  const arquivosEnviados = await db
    .select()
    .from(arquivos)
    .where(and(...conditions));

  if (arquivosEnviados.length === 0) {
    return { padroes: [], totalContas: 0 };
  }

  const arquivoIds = arquivosEnviados.map(a => a.id);

  // Buscar todos os itens faturados (de faturamento_tiss)
  const procs = await db
    .select()
    .from(faturamentoTiss)
    .where(inArray(faturamentoTiss.arquivoId, arquivoIds));

  // Agrupar por guia (conta)
  const contasPorGuia = new Map<string, typeof procs>();
  for (const proc of procs) {
    const guia = proc.numeroGuiaPrestador || `arquivo_${proc.arquivoId}`;
    if (!contasPorGuia.has(guia)) {
      contasPorGuia.set(guia, []);
    }
    contasPorGuia.get(guia)!.push(proc);
  }

  const totalContas = contasPorGuia.size;

  // Analisar padrões por código de procedimento
  const padroesPorCodigo = new Map<string, {
    codigo: string;
    descricao: string;
    tipo: string;
    ocorrencias: number;
    quantidadeTotal: number;
    valorTotal: number;
    contasComItem: Set<string>;
    itensAssociados: Map<string, {
      codigo: string;
      descricao: string;
      tipo: string;
      ocorrencias: number;
      quantidadeTotal: number;
    }>;
  }>();

  for (const [guia, procsGuia] of Array.from(contasPorGuia.entries())) {
    const codigosNaGuia = new Set(procsGuia.map(p => p.codigoItem || ''));

    for (const proc of procsGuia) {
      const codigo = proc.codigoItem || '';
      if (!padroesPorCodigo.has(codigo)) {
        padroesPorCodigo.set(codigo, {
          codigo: codigo,
          descricao: proc.descricaoItem || "",
          tipo: proc.codigoTabela || "procedimento",
          ocorrencias: 0,
          quantidadeTotal: 0,
          valorTotal: 0,
          contasComItem: new Set(),
          itensAssociados: new Map(),
        });
      }

      const padrao = padroesPorCodigo.get(codigo)!;
      padrao.ocorrencias++;
      padrao.quantidadeTotal += parseFloat(String(proc.quantidade || "1"));
      padrao.valorTotal += parseFloat(proc.valorFaturado || "0");
      padrao.contasComItem.add(guia);

      // Registrar itens associados (outros itens na mesma conta)
      for (const outroCodigo of Array.from(codigosNaGuia)) {
        if (outroCodigo === codigo) continue;

        const outroProc = procsGuia.find(p => (p.codigoItem || '') === outroCodigo);
        if (!outroProc) continue;

        if (!padrao.itensAssociados.has(outroCodigo)) {
          padrao.itensAssociados.set(outroCodigo, {
            codigo: outroCodigo,
            descricao: outroProc.descricaoItem || "",
            tipo: outroProc.codigoTabela || "procedimento",
            ocorrencias: 0,
            quantidadeTotal: 0,
          });
        }

        const assoc = padrao.itensAssociados.get(outroCodigo)!;
        assoc.ocorrencias++;
        assoc.quantidadeTotal += parseFloat(String(outroProc.quantidade || "1"));
      }
    }
  }

  // Converter para array e calcular médias
  const padroes = Array.from(padroesPorCodigo.values())
    .filter(p => p.contasComItem.size >= 3) // Mínimo 3 ocorrências
    .map(p => ({
      codigoProcedimento: p.codigo,
      descricao: p.descricao,
      tipo: p.tipo,
      quantidadeMedia: p.quantidadeTotal / p.ocorrencias,
      valorMedio: p.valorTotal / p.ocorrencias,
      frequencia: (p.contasComItem.size / totalContas) * 100,
      itensAssociados: Array.from(p.itensAssociados.values())
        .filter(a => a.ocorrencias >= 2)
        .map(a => ({
          codigo: a.codigo,
          descricao: a.descricao,
          tipo: a.tipo,
          frequencia: (a.ocorrencias / p.contasComItem.size) * 100,
          quantidadeMedia: a.quantidadeTotal / a.ocorrencias,
        }))
        .sort((a, b) => b.frequencia - a.frequencia)
        .slice(0, 10),
    }))
    .sort((a, b) => b.frequencia - a.frequencia);

  return { padroes, totalContas };
}

/**
 * Salva um padrão de cobrança no banco de dados
 */
export async function salvarPadraoCobranca(dados: InsertPadraoCobranca): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;

  try {
    // Verificar se já existe padrão para este código/convênio/estabelecimento
    const conditions: any[] = [
      eq(padroesCobranca.codigoProcedimentoPrincipal, dados.codigoProcedimentoPrincipal)
    ];
    if (dados.estabelecimentoId) {
      conditions.push(eq(padroesCobranca.estabelecimentoId, dados.estabelecimentoId));
    }
    if (dados.convenioId) {
      conditions.push(eq(padroesCobranca.convenioId, dados.convenioId));
    }

    const existente = await db
      .select()
      .from(padroesCobranca)
      .where(and(...conditions))
      .limit(1);

    if (existente.length > 0) {
      // Atualizar existente
      await db.update(padroesCobranca)
        .set({
          ...dados,
          totalOcorrencias: (existente[0].totalOcorrencias || 0) + (dados.totalOcorrencias || 1),
          updatedAt: new Date(),
        })
        .where(eq(padroesCobranca.id, existente[0].id));
      return existente[0].id;
    }

    const result = await db.insert(padroesCobranca).values(dados);
    return Number(result[0].insertId);
  } catch (error) {
    console.error("[Database] Erro ao salvar padrão de cobrança:", error);
    return null;
  }
}

/**
 * Busca padrões de cobrança salvos
 */
export async function getPadroesCobranca(params: {
  estabelecimentoId: number;
  convenioId?: number;
  codigoProcedimento?: string;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions: any[] = [
    eq(padroesCobranca.estabelecimentoId, params.estabelecimentoId),
    eq(padroesCobranca.status, "ativo"),
  ];

  if (params.convenioId) {
    conditions.push(eq(padroesCobranca.convenioId, params.convenioId));
  }

  if (params.codigoProcedimento) {
    conditions.push(eq(padroesCobranca.codigoProcedimentoPrincipal, params.codigoProcedimento));
  }

  const result = await db
    .select()
    .from(padroesCobranca)
    .where(and(...conditions))
    .orderBy(desc(padroesCobranca.totalOcorrencias));

  return result;
}

/**
 * Salva um insight de IA no banco de dados
 */
export async function salvarInsightIA(dados: InsertInsightIA): Promise<number | null> {
  const db = await getDb();
  if (!db) return null;

  try {
    const result = await db.insert(insightsIA).values(dados);
    return Number(result[0].insertId);
  } catch (error) {
    console.error("[Database] Erro ao salvar insight de IA:", error);
    return null;
  }
}

/**
 * Busca insights de IA
 */
export async function getInsightsIA(params: {
  estabelecimentoId?: number;
  arquivoId?: number;
  tipoInsight?: string;
  status?: string;
  limit?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions: any[] = [];

  if (params.estabelecimentoId) {
    conditions.push(eq(insightsIA.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.arquivoId) {
    conditions.push(eq(insightsIA.arquivoId, params.arquivoId));
  }

  if (params.tipoInsight) {
    conditions.push(eq(insightsIA.tipoInsight, params.tipoInsight as any));
  }

  if (params.status) {
    conditions.push(eq(insightsIA.status, params.status as any));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const result = await db
    .select()
    .from(insightsIA)
    .where(whereClause)
    .orderBy(desc(insightsIA.createdAt))
    .limit(params.limit || 50);

  return result;
}

/**
 * Atualiza o status de um insight de IA
 */
export async function atualizarStatusInsightIA(
  id: number,
  status: "pendente" | "aceito" | "ignorado" | "rejeitado",
  feedback?: string
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    await db.update(insightsIA)
      .set({
        status,
        feedbackUsuario: feedback || null,
        dataProcessamento: new Date(),
      })
      .where(eq(insightsIA.id, id));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar status do insight:", error);
    return false;
  }
}

/**
 * Analisa uma conta e gera insights de IA sobre possíveis itens faltantes ou quantidades abaixo do esperado
 */
export async function gerarInsightsContaIA(params: {
  arquivoId: number;
  estabelecimentoId: number;
  convenioId?: number;
  userId: number;
}): Promise<Array<{
  tipo: string;
  titulo: string;
  descricao: string;
  impactoEstimado: number;
  confianca: number;
  detalhes: any;
}>> {
  const db = await getDb();
  if (!db) return [];

  // Buscar itens faturados do arquivo (de faturamento_tiss)
  const procsArquivo = await db
    .select()
    .from(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, params.arquivoId));

  if (procsArquivo.length === 0) return [];

  // Buscar padrões de cobrança do estabelecimento/convênio
  const padroes = await getPadroesCobranca({
    estabelecimentoId: params.estabelecimentoId,
    convenioId: params.convenioId,
  });

  if (padroes.length === 0) {
    // Se não há padrões salvos, analisar em tempo real
    const analise = await analisarPadroesCobranca({
      estabelecimentoId: params.estabelecimentoId,
      convenioId: params.convenioId,
    });

    if (analise.padroes.length === 0) return [];

    // Usar padrões analisados
    for (const padrao of analise.padroes.slice(0, 20)) {
      await salvarPadraoCobranca({
        estabelecimentoId: params.estabelecimentoId,
        convenioId: params.convenioId,
        codigoProcedimentoPrincipal: padrao.codigoProcedimento,
        descricaoProcedimentoPrincipal: padrao.descricao,
        tipoProcedimentoPrincipal: padrao.tipo,
        valorMedioConta: padrao.valorMedio.toString(),
        confianca: Math.round(padrao.frequencia),
        itensAssociados: padrao.itensAssociados,
        totalOcorrencias: Math.round(padrao.frequencia * analise.totalContas / 100),
      });
    }
  }

  // Buscar padrões atualizados
  const padroesAtualizados = await getPadroesCobranca({
    estabelecimentoId: params.estabelecimentoId,
    convenioId: params.convenioId,
  });

  const insights: Array<{
    tipo: string;
    titulo: string;
    descricao: string;
    impactoEstimado: number;
    confianca: number;
    detalhes: any;
  }> = [];

  // Criar mapa de códigos presentes no arquivo
  const codigosPresentes = new Map<string, {
    quantidade: number;
    valor: number;
    descricao: string;
  }>();

  for (const proc of procsArquivo) {
    const codigo = proc.codigoItem || '';
    const qtd = parseFloat(String(proc.quantidade || "1"));
    const valor = parseFloat(proc.valorFaturado || "0");

    if (codigosPresentes.has(codigo)) {
      const atual = codigosPresentes.get(codigo)!;
      atual.quantidade += qtd;
      atual.valor += valor;
    } else {
      codigosPresentes.set(codigo, {
        quantidade: qtd,
        valor,
        descricao: proc.descricaoItem || "",
      });
    }
  }

  // Verificar cada padrão
  for (const padrao of padroesAtualizados) {
    // Suporte a padrões combinados: "CODIGO_A + CODIGO_B" - todos devem estar presentes
    const codigosCombinados = (padrao.codigoProcedimentoPrincipal || "").includes(" + ")
      ? padrao.codigoProcedimentoPrincipal.split(" + ").map((c: string) => c.trim()).filter(Boolean)
      : [padrao.codigoProcedimentoPrincipal];
    const todosPresentes = codigosCombinados.every((c: string) => codigosPresentes.has(c));
    const presente = todosPresentes ? codigosPresentes.get(codigosCombinados[0]) : undefined;
    const itensAssociados = padrao.itensAssociados as Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      frequencia: number;
      quantidadeMedia: number;
    }> || [];

    if (presente) {
      // Item presente - verificar quantidade
      // Extrair quantidade média dos itens associados ou usar 1 como padrão
      const itensAssoc = padrao.itensAssociados as Array<any> || [];
      const qtdMedia = itensAssoc.length > 0 ? itensAssoc.reduce((sum: number, i: any) => sum + (i.quantidadeMedia || 1), 0) / itensAssoc.length : 1;
      const qtdAtual = presente.quantidade;

      if (qtdAtual < qtdMedia * 0.5 && qtdMedia > 1) {
        // Quantidade muito abaixo da média
        const valorMedio = parseFloat(padrao.valorMedioConta || "0");
        const impactoEstimado = (qtdMedia - qtdAtual) * (valorMedio / qtdMedia);

        insights.push({
          tipo: "quantidade_baixa",
          titulo: `Quantidade abaixo do esperado: ${padrao.codigoProcedimentoPrincipal}`,
          descricao: `O item "${padrao.descricaoProcedimentoPrincipal}" tem quantidade ${qtdAtual.toFixed(0)}, mas a média histórica é ${qtdMedia.toFixed(1)}. Possível falta de cobrança.`,
          impactoEstimado,
          confianca: Math.min(padrao.confianca || 50, 95),
          detalhes: {
            codigo: padrao.codigoProcedimentoPrincipal,
            descricao: padrao.descricaoProcedimentoPrincipal,
            quantidadeAtual: qtdAtual,
            quantidadeMedia: qtdMedia,
            valorMedio,
          },
        });
      }

      // Verificar itens associados faltantes
      for (const assoc of itensAssociados) {
        if (assoc.frequencia >= 70 && !codigosPresentes.has(assoc.codigo)) {
          // Item associado frequente está faltando
          const valorEstimado = (assoc.quantidadeMedia || 1) * (parseFloat(padrao.valorMedioConta || "0") / Math.max(qtdMedia, 1));

          insights.push({
            tipo: "item_faltante",
            titulo: `Possível item faltante: ${assoc.codigo}`,
            descricao: `Quando "${padrao.descricaoProcedimentoPrincipal}" está presente, "${assoc.descricao}" aparece em ${(assoc.frequencia || 0).toFixed(0)}% das contas. Este item não foi encontrado.`,
            impactoEstimado: valorEstimado,
            confianca: assoc.frequencia,
            detalhes: {
              codigoFaltante: assoc.codigo,
              descricaoFaltante: assoc.descricao,
              tipoFaltante: assoc.tipo,
              codigoReferencia: padrao.codigoProcedimentoPrincipal,
              descricaoReferencia: padrao.descricaoProcedimentoPrincipal,
              frequenciaAssociacao: assoc.frequencia,
              quantidadeEsperada: assoc.quantidadeMedia,
            },
          });
        }
      }
    }
  }

  // Salvar insights no banco
  for (const insight of insights) {
    await salvarInsightIA({
      estabelecimentoId: params.estabelecimentoId,
      convenioId: params.convenioId,
      arquivoId: params.arquivoId,
      tipoInsight: insight.tipo as any,
      titulo: insight.titulo,
      descricao: insight.descricao,
      codigoProcedimento: insight.detalhes.codigo || insight.detalhes.codigoFaltante,
      descricaoProcedimento: insight.detalhes.descricao || insight.detalhes.descricaoFaltante,
      quantidadeEsperada: insight.detalhes.quantidadeMedia?.toString() || insight.detalhes.quantidadeEsperada?.toString(),
      quantidadeAtual: insight.detalhes.quantidadeAtual?.toString(),
      valorEsperado: insight.detalhes.valorMedio?.toString(),
      valorEstimado: insight.impactoEstimado.toString(),
      confianca: insight.confianca,
    });
  }

  return insights;
}


/**
 * Calcula métricas de acurácia dos insights de IA
 */
export async function getMetricasAcuraciaIA(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  dataInicio?: Date;
  dataFim?: Date;
}): Promise<{
  totalInsights: number;
  aceitos: number;
  rejeitados: number;
  pendentes: number;
  ignorados: number;
  taxaAcerto: number;
  taxaRejeicao: number;
  evolucaoMensal: Array<{
    mes: string;
    aceitos: number;
    rejeitados: number;
    total: number;
    taxaAcerto: number;
  }>;
  porTipoInsight: Array<{
    tipo: string;
    total: number;
    aceitos: number;
    rejeitados: number;
    taxaAcerto: number;
  }>;
  impactoRecuperado: number;
  impactoPotencial: number;
}> {
  const db = await getDb();
  if (!db) {
    return {
      totalInsights: 0,
      aceitos: 0,
      rejeitados: 0,
      pendentes: 0,
      ignorados: 0,
      taxaAcerto: 0,
      taxaRejeicao: 0,
      evolucaoMensal: [],
      porTipoInsight: [],
      impactoRecuperado: 0,
      impactoPotencial: 0,
    };
  }

  const conditions: any[] = [];

  if (params.estabelecimentoId) {
    conditions.push(eq(insightsIA.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(insightsIA.convenioId, params.convenioId));
  }

  if (params.dataInicio) {
    conditions.push(gte(insightsIA.createdAt, params.dataInicio));
  }

  if (params.dataFim) {
    conditions.push(lte(insightsIA.createdAt, params.dataFim));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Buscar todos os insights
  const allInsights = await db
    .select()
    .from(insightsIA)
    .where(whereClause)
    .orderBy(desc(insightsIA.createdAt));

  // Calcular métricas gerais
  const aceitos = allInsights.filter(i => i.status === "aceito").length;
  const rejeitados = allInsights.filter(i => i.status === "rejeitado").length;
  const pendentes = allInsights.filter(i => i.status === "pendente").length;
  const ignorados = allInsights.filter(i => i.status === "ignorado").length;
  const totalAvaliados = aceitos + rejeitados;
  const taxaAcerto = totalAvaliados > 0 ? Math.round((aceitos / totalAvaliados) * 100) : 0;
  const taxaRejeicao = totalAvaliados > 0 ? Math.round((rejeitados / totalAvaliados) * 100) : 0;

  // Calcular impacto
  const impactoRecuperado = allInsights
    .filter(i => i.status === "aceito")
    .reduce((sum, i) => sum + parseFloat(String(i.valorEstimado || 0)), 0);

  const impactoPotencial = allInsights
    .filter(i => i.status === "pendente")
    .reduce((sum, i) => sum + parseFloat(String(i.valorEstimado || 0)), 0);

  // Calcular evolução mensal
  const porMes = new Map<string, { aceitos: number; rejeitados: number; total: number }>();

  for (const insight of allInsights) {
    const data = insight.createdAt ? new Date(insight.createdAt) : new Date();
    const mes = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}`;

    if (!porMes.has(mes)) {
      porMes.set(mes, { aceitos: 0, rejeitados: 0, total: 0 });
    }

    const dados = porMes.get(mes)!;
    dados.total++;
    if (insight.status === "aceito") dados.aceitos++;
    if (insight.status === "rejeitado") dados.rejeitados++;
  }

  const evolucaoMensal = Array.from(porMes.entries())
    .map(([mes, dados]) => ({
      mes,
      aceitos: dados.aceitos,
      rejeitados: dados.rejeitados,
      total: dados.total,
      taxaAcerto: dados.aceitos + dados.rejeitados > 0
        ? Math.round((dados.aceitos / (dados.aceitos + dados.rejeitados)) * 100)
        : 0,
    }))
    .sort((a, b) => a.mes.localeCompare(b.mes));

  // Calcular por tipo de insight
  const porTipo = new Map<string, { total: number; aceitos: number; rejeitados: number }>();

  for (const insight of allInsights) {
    const tipo = insight.tipoInsight || "outro";

    if (!porTipo.has(tipo)) {
      porTipo.set(tipo, { total: 0, aceitos: 0, rejeitados: 0 });
    }

    const dados = porTipo.get(tipo)!;
    dados.total++;
    if (insight.status === "aceito") dados.aceitos++;
    if (insight.status === "rejeitado") dados.rejeitados++;
  }

  const porTipoInsight = Array.from(porTipo.entries())
    .map(([tipo, dados]) => ({
      tipo,
      total: dados.total,
      aceitos: dados.aceitos,
      rejeitados: dados.rejeitados,
      taxaAcerto: dados.aceitos + dados.rejeitados > 0
        ? Math.round((dados.aceitos / (dados.aceitos + dados.rejeitados)) * 100)
        : 0,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    totalInsights: allInsights.length,
    aceitos,
    rejeitados,
    pendentes,
    ignorados,
    taxaAcerto,
    taxaRejeicao,
    evolucaoMensal,
    porTipoInsight,
    impactoRecuperado,
    impactoPotencial,
  };
}

/**
 * Verifica insights críticos e notifica o proprietário
 */
export async function verificarENotificarInsightsCriticos(params: {
  estabelecimentoId: number;
  limiarImpacto?: number; // Valor mínimo para considerar crítico (default: 500)
  limiarConfianca?: number; // Confiança mínima para notificar (default: 70)
}): Promise<{
  notificado: boolean;
  insightsCriticos: number;
  valorTotalImpacto: number;
}> {
  const db = await getDb();
  if (!db) {
    return { notificado: false, insightsCriticos: 0, valorTotalImpacto: 0 };
  }

  const limiarImpacto = params.limiarImpacto || 500;
  const limiarConfianca = params.limiarConfianca || 70;

  // Buscar insights pendentes críticos (alto impacto e alta confiança)
  const insightsCriticos = await db
    .select()
    .from(insightsIA)
    .where(and(
      eq(insightsIA.estabelecimentoId, params.estabelecimentoId),
      eq(insightsIA.status, "pendente"),
      gte(insightsIA.valorEstimado, limiarImpacto.toString()),
      gte(insightsIA.confianca, limiarConfianca)
    ))
    .orderBy(desc(insightsIA.valorEstimado))
    .limit(10);

  if (insightsCriticos.length === 0) {
    return { notificado: false, insightsCriticos: 0, valorTotalImpacto: 0 };
  }

  const valorTotalImpacto = insightsCriticos.reduce(
    (sum, i) => sum + parseFloat(String(i.valorEstimado || 0)),
    0
  );

  // Montar conteúdo da notificação
  const detalhesInsights = insightsCriticos
    .slice(0, 5)
    .map((i, idx) => `${idx + 1}. ${i.titulo} - Impacto: R$ ${parseFloat(String(i.valorEstimado || 0)).toFixed(2)} (${i.confianca}% confiança)`)
    .join("\n");

  const conteudo = `A IA detectou ${insightsCriticos.length} divergência(s) significativa(s) em contas recentes.

Valor total de impacto potencial: R$ ${valorTotalImpacto.toFixed(2)}

Principais divergências:
${detalhesInsights}

Acesse o sistema para revisar e tomar as ações necessárias.`;

  // Enviar notificação ao proprietário
  try {
    const { notifyOwner } = await import("./_core/notification");
    await notifyOwner({
      title: `⚠️ ${insightsCriticos.length} Divergência(s) Crítica(s) Detectada(s) pela IA`,
      content: conteudo,
    });

    return {
      notificado: true,
      insightsCriticos: insightsCriticos.length,
      valorTotalImpacto,
    };
  } catch (error) {
    console.error("[Notificação] Erro ao notificar insights críticos:", error);
    return {
      notificado: false,
      insightsCriticos: insightsCriticos.length,
      valorTotalImpacto,
    };
  }
}

/**
 * Processa insights automaticamente após importação de arquivo
 * e notifica se houver divergências críticas
 */
export async function processarInsightsAutomaticos(params: {
  arquivoId: number;
  estabelecimentoId: number;
  convenioId?: number;
  userId: number;
}): Promise<{
  insightsGerados: number;
  insightsCriticos: number;
  notificacaoEnviada: boolean;
}> {
  // Gerar insights para o arquivo
  const insights = await gerarInsightsContaIA(params);

  if (insights.length === 0) {
    return {
      insightsGerados: 0,
      insightsCriticos: 0,
      notificacaoEnviada: false,
    };
  }

  // Salvar insights no banco
  for (const insight of insights) {
    await salvarInsightIA({
      arquivoId: params.arquivoId,
      estabelecimentoId: params.estabelecimentoId,
      convenioId: params.convenioId,
      tipoInsight: insight.tipo as any,
      titulo: insight.titulo,
      descricao: insight.descricao,
      valorEstimado: insight.impactoEstimado.toString(),
      confianca: insight.confianca,
      status: "pendente",
    });
  }

  // Verificar e notificar insights críticos
  const notificacao = await verificarENotificarInsightsCriticos({
    estabelecimentoId: params.estabelecimentoId,
  });

  return {
    insightsGerados: insights.length,
    insightsCriticos: notificacao.insightsCriticos,
    notificacaoEnviada: notificacao.notificado,
  };
}


// ============ RECURSOS AGRUPADOS POR CONVÊNIO ============

/**
 * Busca recursos agrupados por convênio para envio em lote
 * Usa SOMENTE o sistema novo (tabela demonstrativo com recurso_status = 'recurso_criado')
 */
export async function getRecursosAgrupadosPorConvenio(params: {
  estabelecimentoId?: number;
  status?: string;
  dataPagamento?: string;
}) {
  if (!params.estabelecimentoId) return [];

  const db = await getDb();
  if (!db) return [];

  // Filtro de data de pagamento
  const dataPagamentoFilter = params.dataPagamento
    ? `AND d.data_pagamento = '${params.dataPagamento}'`
    : '';
  const dataPagamentoFilterConc = params.dataPagamento
    ? `AND ca.competenciaPagamento = '${params.dataPagamento}'`
    : '';

  // FONTE 1: Buscar itens do demonstrativo com recurso_status = 'recurso_criado' e sem lote
  const [demoRows] = await db.execute(sql.raw(`
    SELECT
      d.id,
      d.convenio_id as convenioId,
      d.numero_guia as guiaNumero,
      d.nome_beneficiario as pacienteNome,
      d.codigo_item as codigoProcedimento,
      d.descricao_item as descricaoProcedimento,
      d.valor_glosa as valorGlosado,
      COALESCE(d.valor_recurso, d.valor_glosa) as valorCobrado,
      CASE WHEN d.justificativa_recurso IS NULL THEN NULLIF(TRIM(d.classificacao_motivo), '') ELSE TRIM(d.justificativa_recurso) END as justificativa,
      d.recurso_status as status,
      d.classificacao_glosa as classificacaoGlosa,
      'demonstrativo' as fonte,
      d.data_pagamento as dataPagamento
    FROM demonstrativo d
    WHERE d.estabelecimentoId = ${params.estabelecimentoId}
      AND d.recurso_status = 'recurso_criado'
      AND d.recurso_id IS NULL
      AND COALESCE(d.glosa_aceita, 0) = 0
      AND COALESCE(d.classificacao_glosa, 'pendente') NOT IN ('aceitar', 'auto_aceitar')
      AND d.valor_glosa > 0
      ${dataPagamentoFilter}
    ORDER BY d.convenio_id, d.numero_guia
  `));

  // FONTE 2: Buscar itens da conciliação com statusRecursoItem = 'iniciado' e sem lote
  const [concRows] = await db.execute(sql.raw(`
    SELECT
      ca.id,
      ca.convenioId,
      ca.numeroGuia as guiaNumero,
      ca.pacienteNome,
      ca.codigoItem as codigoProcedimento,
      ca.descricaoItem as descricaoProcedimento,
      ca.valorGlosa as valorGlosado,
      COALESCE(ca.valorRecurso, ca.valorGlosa) as valorCobrado,
      ${projetarJustificativaConciliacaoIssue182(params.estabelecimentoId)} as justificativa,
      ca.statusRecursoItem as status,
      ca.codigoGlosa as classificacaoGlosa,
      'conciliacao' as fonte,
      ca.competenciaPagamento as dataPagamento
    FROM conciliados_automatico ca
    WHERE ca.estabelecimentoId = ${params.estabelecimentoId}
      AND ca.statusRecursoItem = 'iniciado'
      AND ca.xmlRecursoLoteId IS NULL
      AND ca.valorGlosa > 0
      ${dataPagamentoFilterConc}
      AND ca.id NOT IN (
        SELECT COALESCE(rgi.conciliadoId, 0) FROM recursos_glosa_itens rgi WHERE rgi.conciliadoId IS NOT NULL
      )
    ORDER BY ca.convenioId, ca.numeroGuia
  `));

  exigirJustificativasConciliacaoIssue182(concRows, "justificativa");
  // Combinar ambas as fontes
  const demonstrativoRecursos = [...(demoRows as any[]), ...(concRows as any[])];

  // Agrupar por convênio
  const convenioMap = new Map<number, {
    convenioId: number;
    convenioNome: string;
    recursos: any[];
    totalRecursos: number;
    valorTotalGlosado: number;
    valorTotalCobrado: number;
  }>();

  // Buscar nomes dos convênios
  const convenioIdsSet = new Set<number>();
  for (const dr of demonstrativoRecursos) {
    if (dr.convenioId) convenioIdsSet.add(dr.convenioId);
  }
  const convenioIds = Array.from(convenioIdsSet);
  const conveniosData = convenioIds.length > 0
    ? await db.select().from(convenios).where(inArray(convenios.id, convenioIds))
    : [];
  const convenioNomeMap = new Map(conveniosData.map(c => [c.id, c.nome]));

  // Agrupar recursos do demonstrativo por convênio
  for (const dr of demonstrativoRecursos) {
    const cId = dr.convenioId;
    if (!cId) continue;
    if (!convenioMap.has(cId)) {
      convenioMap.set(cId, {
        convenioId: cId,
        convenioNome: convenioNomeMap.get(cId) || "Convênio Desconhecido",
        recursos: [],
        totalRecursos: 0,
        valorTotalGlosado: 0,
        valorTotalCobrado: 0,
      });
    }

    const grupo = convenioMap.get(cId)!;
    grupo.recursos.push(dr);
    grupo.totalRecursos++;
    grupo.valorTotalGlosado += parseFloat(dr.valorGlosado || "0");
    grupo.valorTotalCobrado += parseFloat(dr.valorCobrado || "0");
  }

  return Array.from(convenioMap.values()).sort((a, b) => b.totalRecursos - a.totalRecursos);
}

/**
 * Cria um lote de recursos usando DUAS fontes:
 * 1. Tabela demonstrativo (recurso_status = 'recurso_criado')
 * 2. Tabela conciliados_automatico (statusRecursoItem = 'iniciado')
 */
export async function criarLoteRecurso(params: {
  convenioId: number;
  estabelecimentoId: number;
  userId: number;
  recursosIds: number[]; // mantido por compatibilidade
  demonstrativoIds?: number[];
  conciliacaoIds?: number[];
  descricao?: string;
  protocoloEnvio?: string;
  dataInicioConta?: string;
  dataFimConta?: string;
}, dbOverride?: any): Promise<{ loteId: number; numeroLote: string }> {
  const db = dbOverride ?? await getDb();
  if (!db) throw new Error("Database not available");

  // Separar IDs por fonte
  const demoIds = Array.from(new Set(
    (params.demonstrativoIds && params.demonstrativoIds.length > 0)
      ? params.demonstrativoIds
      : params.recursosIds,
  ));
  const concIds = Array.from(new Set(params.conciliacaoIds || []));

  if (demoIds.length === 0 && concIds.length === 0) {
    throw new Error("Nenhum item selecionado para o lote");
  }

  // Gerar número do lote
  const dataAtual = new Date();
  const ano = dataAtual.getFullYear();
  const mes = String(dataAtual.getMonth() + 1).padStart(2, "0");
  const dia = String(dataAtual.getDate()).padStart(2, "0");
  const hora = String(dataAtual.getHours()).padStart(2, "0");
  const minuto = String(dataAtual.getMinutes()).padStart(2, "0");
  const random = Math.floor(Math.random() * 1000).toString().padStart(3, "0");
  const numeroLote = `L${ano}${mes}${dia}${hora}${minuto}${random}`;

  let valorTotalGlosado = new DecimalRecurso(0);
  let valorTotalRecursado = new DecimalRecurso(0);
  let totalItens = 0;

  return db.transaction(async (tx: any) => {
    // As leituras e os vínculos são uma única reserva atômica: nenhum item pode
    // ser escolhido por dois lotes enquanto esta transação está aberta.
    if (demoIds.length > 0) {
      const [demoRows2] = await tx.execute(sql`
        SELECT id, COALESCE(valor_glosa, 0) as valorGlosa, COALESCE(valor_recurso, valor_glosa, 0) as valorRecurso
        FROM demonstrativo
        WHERE id IN (${sql.join(demoIds.map(id => sql`${id}`), sql`, `)})
          AND estabelecimentoId = ${params.estabelecimentoId}
          AND convenio_id = ${params.convenioId}
          AND recurso_status = 'recurso_criado'
          AND recurso_id IS NULL
          AND COALESCE(glosa_aceita, 0) = 0
          AND COALESCE(classificacao_glosa, 'pendente') NOT IN ('aceitar', 'auto_aceitar')
        FOR UPDATE
      `);
      const demoArray = demoRows2 as unknown as any[];
      const demoElegiveis = new Set(demoArray.map(item => Number(item.id)));
      if (demoArray.length !== demoIds.length || demoIds.some(id => !demoElegiveis.has(id))) {
        throw new Error("Um ou mais itens do demonstrativo estão indisponíveis para o lote (escopo, status ou reserva)");
      }
      for (const item of demoArray) {
        valorTotalGlosado = valorTotalGlosado.plus(decimalRecurso(item.valorGlosa));
        valorTotalRecursado = valorTotalRecursado.plus(decimalRecurso(item.valorRecurso ?? item.valorGlosa));
      }
      totalItens += demoArray.length;
    }

    if (concIds.length > 0) {
      const [concRows2] = await tx.execute(sql`
        SELECT id, COALESCE(valorGlosa, 0) as valorGlosa, COALESCE(valorRecurso, valorGlosa, 0) as valorRecurso
        FROM conciliados_automatico
        WHERE id IN (${sql.join(concIds.map(id => sql`${id}`), sql`, `)})
          AND estabelecimentoId = ${params.estabelecimentoId}
          AND convenioId = ${params.convenioId}
          AND statusRecursoItem = 'iniciado'
          AND xmlRecursoLoteId IS NULL
          AND id NOT IN (
            SELECT COALESCE(rgi.conciliadoId, 0) FROM recursos_glosa_itens rgi WHERE rgi.conciliadoId IS NOT NULL
          )
        FOR UPDATE
      `);
      const concArray = concRows2 as unknown as any[];
      const concElegiveis = new Set(concArray.map(item => Number(item.id)));
      if (concArray.length !== concIds.length || concIds.some(id => !concElegiveis.has(id))) {
        throw new Error("Um ou mais itens da conciliação estão indisponíveis para o lote (escopo, status ou reserva)");
      }
      for (const item of concArray) {
        valorTotalGlosado = valorTotalGlosado.plus(decimalRecurso(item.valorGlosa));
        valorTotalRecursado = valorTotalRecursado.plus(decimalRecurso(item.valorRecurso ?? item.valorGlosa));
      }
      totalItens += concArray.length;
    }

    // Preparação/exportação não confirma envio nem prazo contratual de resposta.
    const [result] = await tx.insert(lotesRecurso).values({
      convenioId: params.convenioId,
      estabelecimentoId: params.estabelecimentoId,
      userId: params.userId,
      numeroLote,
      descricao: params.descricao || `Lote de recursos - ${totalItens} itens`,
      valorTotalGlosado: textoMoedaRecurso(valorTotalGlosado),
      valorTotalRecursado: textoMoedaRecurso(valorTotalRecursado),
      valorTotalRecuperado: "0",
      quantidadeItens: totalItens,
      status: "pendente_envio",
      protocoloEnvio: params.protocoloEnvio || null,
      dataPrazoResposta: null,
      createdAt: new Date(),
    });

    const loteId = Number(result?.insertId);
    if (!Number.isInteger(loteId) || loteId <= 0) {
      throw new Error("Não foi possível criar o lote de recursos");
    }

    // Preparar o vínculo sem declarar envio: conserva recurso_criado.
    if (demoIds.length > 0) {
      const [demoUpdate] = await tx.execute(sql`
        UPDATE demonstrativo
        SET recurso_id = ${loteId}
        WHERE id IN (${sql.join(demoIds.map(id => sql`${id}`), sql`, `)})
          AND estabelecimentoId = ${params.estabelecimentoId}
          AND convenio_id = ${params.convenioId}
          AND recurso_status = 'recurso_criado'
          AND recurso_id IS NULL
          AND COALESCE(glosa_aceita, 0) = 0
          AND COALESCE(classificacao_glosa, 'pendente') NOT IN ('aceitar', 'auto_aceitar')
      `);
      if (Number((demoUpdate as any)?.affectedRows) !== demoIds.length) {
        throw new Error("Um ou mais itens do demonstrativo estão indisponíveis para o lote (escopo, status ou reserva)");
      }
    }

    // Preparar o vínculo sem alterar o estado existente iniciado.
    if (concIds.length > 0) {
      const [concUpdate] = await tx.execute(sql`
        UPDATE conciliados_automatico
        SET xmlRecursoLoteId = ${loteId}
        WHERE id IN (${sql.join(concIds.map(id => sql`${id}`), sql`, `)})
          AND estabelecimentoId = ${params.estabelecimentoId}
          AND convenioId = ${params.convenioId}
          AND statusRecursoItem = 'iniciado'
          AND xmlRecursoLoteId IS NULL
          AND id NOT IN (
            SELECT COALESCE(rgi.conciliadoId, 0) FROM recursos_glosa_itens rgi WHERE rgi.conciliadoId IS NOT NULL
          )
      `);
      if (Number((concUpdate as any)?.affectedRows) !== concIds.length) {
        throw new Error("Um ou mais itens da conciliação estão indisponíveis para o lote (escopo, status ou reserva)");
      }
    }

    return { loteId, numeroLote };
  });
}

/**
 * Envia um lote de recursos (atualiza status para enviado)
 */
export async function enviarLoteRecurso(params: {
  loteId: number;
  protocoloEnvio?: string;
  dataPrazoPagamento?: Date;
}): Promise<{ success: boolean }> {
  const db = await getDb();
  if (!db) return { success: false };

  // Atualizar lote
  await db
    .update(lotesRecurso)
    .set({
      status: "enviado",
      protocoloEnvio: params.protocoloEnvio || null,
      dataEnvio: new Date(),
      dataPrazoPagamento: params.dataPrazoPagamento || null,
    })
    .where(eq(lotesRecurso.id, params.loteId));

  // Atualizar recursos do lote
  await db
    .update(recursosGlosa)
    .set({
      status: "enviado",
      dataEnvioRecurso: new Date(),
      protocoloRecurso: params.protocoloEnvio || null,
    })
    .where(eq(recursosGlosa.loteId, params.loteId));

  return { success: true };
}

/**
 * Busca recursos de um convênio específico para exibição detalhada
 * Busca de DUAS fontes:
 * 1. Tabela demonstrativo (recurso_status = 'recurso_criado')
 * 2. Tabela conciliados_automatico (statusRecursoItem = 'iniciado')
 */
export async function getRecursosDoConvenio(params: {
  convenioId: number;
  estabelecimentoId?: number;
  status?: string;
  apenasNaoEnviados?: boolean;
  dataPagamento?: string;
}) {
  if (!params.estabelecimentoId) return [];

  const db = await getDb();
  if (!db) return [];

  // FONTE 1: Demonstrativo
  let whereExtraDemo = ` AND d.estabelecimentoId = ${params.estabelecimentoId}`;
  if (params.dataPagamento) {
    whereExtraDemo += ` AND d.data_pagamento = '${params.dataPagamento}'`;
  }

  const [demoRows] = await db.execute(sql.raw(`
    SELECT
      d.id,
      d.convenio_id as convenioId,
      d.numero_guia as guiaNumero,
      d.nome_beneficiario as pacienteNome,
      d.codigo_item as codigoProcedimento,
      d.descricao_item as descricaoProcedimento,
      d.valor_glosa as valorGlosado,
      COALESCE(d.valor_recurso, d.valor_glosa) as valorCobrado,
      CASE WHEN d.justificativa_recurso IS NULL THEN NULLIF(TRIM(d.classificacao_motivo), '') ELSE TRIM(d.justificativa_recurso) END as justificativa,
      d.recurso_status as status,
      d.classificacao_glosa as classificacaoGlosa,
      COALESCE(d.data_execucao, d.data_referencia, d.data_pagamento) as dataGlosa,
      'demonstrativo' as fonte
    FROM demonstrativo d
    WHERE d.convenio_id = ${params.convenioId}
      AND d.recurso_status = 'recurso_criado'
      AND d.recurso_id IS NULL
      AND COALESCE(d.glosa_aceita, 0) = 0
      AND COALESCE(d.classificacao_glosa, 'pendente') NOT IN ('aceitar', 'auto_aceitar')
      AND d.valor_glosa > 0
      ${whereExtraDemo}
    ORDER BY d.numero_guia, d.codigo_item
  `));

  // FONTE 2: Conciliação
  let whereExtraConc = ` AND ca.estabelecimentoId = ${params.estabelecimentoId}`;
  if (params.dataPagamento) {
    whereExtraConc += ` AND ca.competenciaPagamento = '${params.dataPagamento}'`;
  }

  const [concRows] = await db.execute(sql.raw(`
    SELECT
      ca.id,
      ca.convenioId,
      ca.numeroGuia as guiaNumero,
      ca.pacienteNome,
      ca.codigoItem as codigoProcedimento,
      ca.descricaoItem as descricaoProcedimento,
      ca.valorGlosa as valorGlosado,
      COALESCE(ca.valorRecurso, ca.valorGlosa) as valorCobrado,
      ${projetarJustificativaConciliacaoIssue182(params.estabelecimentoId, params.convenioId)} as justificativa,
      ca.statusRecursoItem as status,
      ca.codigoGlosa as classificacaoGlosa,
      ca.dataExecucao as dataGlosa,
      'conciliacao' as fonte
    FROM conciliados_automatico ca
    WHERE ca.convenioId = ${params.convenioId}
      AND ca.statusRecursoItem = 'iniciado'
      AND ca.xmlRecursoLoteId IS NULL
      AND ca.valorGlosa > 0
      AND ca.id NOT IN (
        SELECT COALESCE(rgi.conciliadoId, 0) FROM recursos_glosa_itens rgi WHERE rgi.conciliadoId IS NOT NULL
      )
      ${whereExtraConc}
    ORDER BY ca.numeroGuia, ca.codigoItem
  `));

  exigirJustificativasConciliacaoIssue182(concRows, "justificativa");
  return [...(demoRows as any[]), ...(concRows as any[])];
}


/**
 * Busca recursos de um lote para exportação com dados detalhados.
 * Pagamento do demonstrativo/conciliação é preservado como fato original e
 * nunca é reinterpretado como recebimento do recurso.
 */
/** Uma fonte canônica aceita não pode desaparecer e reaparecer via XML/legado. */
function exigirLoteDemonstrativoSemAceites194(rows: unknown): void {
  if (!Array.isArray(rows)) throw new Error("Não foi possível validar o lote para exportação");
  if (rows.some(item => item.glosaAceita === true || Number(item.glosaAceita) === 1 ||
      item.classificacaoGlosa === "aceitar" || item.classificacaoGlosa === "auto_aceitar")) {
    throw new Error("Lote contém glosas aceitas; revise os itens antes de exportar ou gerar XML");
  }
}

export async function getRecursosLoteParaExportacao(loteId: number, dbOverride?: any) {
  const db = dbOverride ?? await getDb();
  if (!db) return null;

  const [lote] = await db
    .select()
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);
  if (!lote) return null;

  const [demoItems] = await db.execute(sql`
    SELECT
      d.id,
      d.estabelecimentoId AS estabelecimentoId,
      d.convenio_id AS convenioId,
      d.numero_guia AS guiaNumero,
      d.nome_beneficiario AS pacienteNome,
      d.carteira_beneficiario AS pacienteCarteirinha,
      COALESCE(d.data_execucao, d.data_referencia, d.data_pagamento) AS dataGlosa,
      d.valor_glosa AS valorGlosado,
      COALESCE(d.valor_recurso, d.valor_glosa) AS valorRecursado,
      d.protocolo AS protocoloDemonstrativo,
      d.sequencial_item AS sequencialItem,
      d.erro_tiss AS erroTiss,
      d.codigo_glosa AS motivoGlosaConvenio,
      CASE WHEN d.justificativa_recurso IS NULL THEN NULLIF(TRIM(d.classificacao_motivo), '') ELSE TRIM(d.justificativa_recurso) END AS justificativaRecurso,
      d.codigo_item AS codigoProcedimento,
      d.descricao_item AS descricaoProcedimento,
      d.recurso_status AS status,
      d.glosa_aceita AS glosaAceita,
      d.classificacao_glosa AS classificacaoGlosa,
      d.quantidade AS quantidade,
      d.valor_pago AS valorPagoOriginal,
      d.data_pagamento AS dataPagamentoOriginal,
      'demonstrativo' AS fonte
    FROM demonstrativo d
    WHERE d.recurso_id = ${loteId}
      AND d.estabelecimentoId = ${lote.estabelecimentoId}
      AND d.convenio_id = ${lote.convenioId}
    ORDER BY d.nome_beneficiario, d.numero_guia
  `);

  exigirLoteDemonstrativoSemAceites194(demoItems);
  const [concItems] = await db.execute(sql`
    SELECT
      ca.id,
      ca.estabelecimentoId AS estabelecimentoId,
      ca.convenioId AS convenioId,
      ca.numeroGuia AS guiaNumero,
      ca.pacienteNome,
      '' AS pacienteCarteirinha,
      ca.dataExecucao AS dataGlosa,
      ca.valorGlosa AS valorGlosado,
      COALESCE(ca.valorRecurso, ca.valorGlosa) AS valorRecursado,
      d.protocolo AS protocoloDemonstrativo,
      d.sequencial_item AS sequencialItem,
      COALESCE(NULLIF(TRIM(d.erro_tiss), ''), NULLIF(TRIM(ca.motivoGlosa), '')) AS erroTiss,
      COALESCE(ca.codigoGlosa, d.codigo_glosa) AS motivoGlosaConvenio,
      ${sql.raw(projetarJustificativaConciliacaoIssue182(lote.estabelecimentoId, lote.convenioId))} AS justificativaRecurso,
      ca.codigoItem AS codigoProcedimento,
      ca.descricaoItem AS descricaoProcedimento,
      ca.statusRecursoItem AS status,
      ca.quantidade AS quantidade,
      ca.valorPago AS valorPagoOriginal,
      NULL AS dataPagamentoOriginal,
      'conciliacao' AS fonte
    FROM ${fromConciliadosDemonstrativoLote()}
    WHERE ca.xmlRecursoLoteId = ${loteId}
      AND ca.estabelecimentoId = ${lote.estabelecimentoId}
      AND ca.convenioId = ${lote.convenioId}
    ORDER BY ca.pacienteNome, ca.numeroGuia
  `);

  exigirJustificativasConciliacaoIssue182(concItems, "justificativaRecurso");
  const recursosAntigos = await db
    .select()
    .from(recursosGlosa)
    .where(and(
      eq(recursosGlosa.loteId, loteId),
      eq(recursosGlosa.estabelecimentoId, lote.estabelecimentoId),
      eq(recursosGlosa.convenioId, lote.convenioId),
    ))
    .orderBy(recursosGlosa.pacienteNome, recursosGlosa.guiaNumero);

  let recursosDoLote: any[] = [
    ...(demoItems as unknown as any[])
      .filter(item => itemPertenceAoLote(item, lote))
      .map(item => normalizarItemFinanceiroRecurso({
        ...item,
        valorGlosado: textoMoedaRecurso(item.valorGlosado),
        valorRecursado: textoMoedaRecurso(item.valorRecursado ?? item.valorGlosado),
      }, "demonstrativo")),
    ...(concItems as unknown as any[])
      .filter(item => itemPertenceAoLote(item, lote))
      .map(item => normalizarItemFinanceiroRecurso({
        ...item,
        valorGlosado: textoMoedaRecurso(item.valorGlosado),
        valorRecursado: textoMoedaRecurso(item.valorRecursado ?? item.valorGlosado),
      }, "conciliacao")),
    ...recursosAntigos
      .filter((item: any) => itemPertenceAoLote(item, lote))
      .map((item: any) => normalizarItemFinanceiroRecurso({
        ...item,
        valorGlosado: textoMoedaRecurso(item.valorGlosado),
        valorRecursado: textoMoedaRecurso(item.valorCobrado),
      }, "antigo")),
  ];

  // XML enviado contém o pedido, não resposta/baixa do recurso. Fallback não
  // deve inferir recebimento ou acatamento a partir de valores solicitados.
  if (recursosDoLote.length === 0 && lote.xmlUrl) {
    const urlsXml = lote.xmlUrl.split(',').map((url: string) => url.trim()).filter(Boolean);
    const itensXml: any[] = [];
    for (const urlAntiga of urlsXml) {
      const chave = extrairChaveXmlDaUrl(urlAntiga);
      if (!chave) continue;
      try {
        const { url } = await storageGet(chave);
        const response = await fetch(url);
        if (!response.ok) {
          console.warn(`[Recurso Excel] XML indisponível no storage (${response.status}): ${chave}`);
          continue;
        }
        const xml = await response.text();
        const itens = extrairRecursosDoXml(xml);
        for (const item of itens) {
          const candidatos = await db
            .select({
              pacienteNome: demonstrativo.nomeBeneficiario,
              pacienteCarteirinha: demonstrativo.carteiraBeneficiario,
              quantidade: demonstrativo.quantidade,
              protocolo: demonstrativo.protocolo,
              erroTiss: demonstrativo.erroTiss,
              codigoGlosa: demonstrativo.codigoGlosa,
            })
            .from(demonstrativo)
            .where(and(
              eq(demonstrativo.estabelecimentoId, lote.estabelecimentoId),
              eq(demonstrativo.convenioId, lote.convenioId),
              eq(demonstrativo.numeroGuia, item.guiaNumero),
              eq(demonstrativo.codigoItem, item.codigoProcedimento),
              item.dataAtendimento ? sql`${demonstrativo.dataExecucao} = ${item.dataAtendimento}` : undefined,
              item.protocoloDP?.trim() ? eq(demonstrativo.protocolo, item.protocoloDP.trim()) : undefined,
            ))
            .limit(2);
          const complemento = candidatos.length === 1 ? candidatos[0] : undefined;
          itensXml.push(normalizarItemFinanceiroRecurso({
            id: `xml-${itensXml.length + 1}`,
            guiaNumero: item.guiaNumero,
            pacienteNome: complemento?.pacienteNome || "N/A",
            pacienteCarteirinha: complemento?.pacienteCarteirinha || "",
            dataGlosa: item.dataAtendimento,
            valorGlosado: textoMoedaRecurso(item.valorRecursado),
            valorRecursado: textoMoedaRecurso(item.valorRecursado),
            motivoGlosaConvenio: item.codigoGlosa,
            justificativaRecurso: item.justificativa,
            codigoProcedimento: item.codigoProcedimento,
            descricaoProcedimento: item.descricaoProcedimento,
            // O XML comprova apenas o artefato preparado; não confirma envio.
            status: lote.status,
            fonte: "xml_lote",
            quantidade: complemento?.quantidade || "1",
            protocoloDP: complemento?.protocolo || item.protocoloDP,
            protocoloDemonstrativo: complemento?.protocolo || item.protocoloDP || "",
            erroTiss: complemento?.erroTiss || "",
            valorPagoOriginal: null,
            dataPagamentoOriginal: null,
          }, "xml_lote"));
        }
      } catch (error) {
        console.warn(`[Recurso Excel] Não foi possível recuperar o XML ${chave}:`, error);
      }
    }
    recursosDoLote = itensXml;
  }

  const [convenio] = lote.convenioId
    ? await db.select().from(convenios).where(eq(convenios.id, lote.convenioId)).limit(1)
    : [null];

  const dadosExportacao = recursosDoLote.map((recurso, index) => {
    const valorGlosado = numeroMoedaRecurso(recurso.valorGlosado);
    const valorRecursado = numeroMoedaRecurso(recurso.valorRecursado ?? recurso.valorGlosado);
    const valorPagoOriginal = recurso.valorPagoOriginal === null ? null : numeroMoedaRecurso(recurso.valorPagoOriginal);
    const valorRecebidoRecurso = numeroMoedaRecurso(recurso.valorRecebidoRecurso);
    const valorAcatado = numeroMoedaRecurso(recurso.valorAcatado);
    return {
      id: recurso.id,
      chaveItem: `${recurso.fonte || "recursos_glosa"}-${recurso.id || index + 1}`,
      fonte: recurso.fonte || "recursos_glosa",
      editavelPagamento: recurso.fonte === "antigo" || recurso.fonte === "recursos_glosa",
      numero: index + 1,
      paciente: recurso.pacienteNome || "N/A",
      guia: recurso.guiaNumero || "N/A",
      carteirinha: recurso.pacienteCarteirinha || "N/A",
      dataItem: recurso.dataGlosa ? new Date(recurso.dataGlosa).toLocaleDateString("pt-BR") : "N/A",
      valorGlosado,
      valorRecursado,
      erroTiss: recurso.erroTiss || ((recurso.fonte === "demonstrativo" || recurso.fonte === "conciliacao") ? resolverGlosaDicionario(recurso.motivoGlosaConvenio || recurso.motivoGlosa, recurso.erroTiss)?.textoFormatado : "") || recurso.motivoGlosaConvenio || recurso.motivoGlosa || "",
      motivoGlosa: recurso.erroTiss || ((recurso.fonte === "demonstrativo" || recurso.fonte === "conciliacao") ? resolverGlosaDicionario(recurso.motivoGlosaConvenio || recurso.motivoGlosa, recurso.erroTiss)?.textoFormatado : "") || recurso.motivoGlosaConvenio || recurso.motivoGlosa || "N/A",
      descricaoRecurso: recurso.justificativaRecurso || recurso.justificativa || "N/A",
      codigoProcedimento: recurso.codigoProcedimento || "N/A",
      descricaoProcedimento: recurso.descricaoProcedimento || "N/A",
      status: recurso.status,
      valorPagoOriginal,
      dataPagamentoOriginal: recurso.dataPagamentoOriginal || null,
      valorRecebidoRecurso,
      dataRecebimentoRecurso: recurso.dataRecebimentoRecurso || null,
      // Compatibilidade: aliases representam somente recebimento do recurso.
      valorRecebido: valorRecebidoRecurso,
      dataPagamento: recurso.dataRecebimentoRecurso
        ? new Date(recurso.dataRecebimentoRecurso).toLocaleDateString("pt-BR")
        : "",
      valorAcatado,
      valorRecuperado: valorAcatado,
      sequencial: index + 1,
      protocoloDP: recurso.protocoloDemonstrativo || recurso.protocoloDP || recurso.protocolo || recurso.protocoloRecurso || lote.protocoloEnvio || "",
      protocoloTiss: recurso.protocoloDemonstrativo || recurso.protocoloDP || recurso.protocolo || recurso.protocoloRecurso || lote.protocoloEnvio || "",
      seqDP: recurso.guiaNumero || "",
      codigoBeneficiario: recurso.pacienteCarteirinha || "",
      dataAtendimento: recurso.dataGlosa ? new Date(recurso.dataGlosa).toLocaleDateString("pt-BR") : "",
      periodoAtendimento: recurso.dataGlosa ? new Date(recurso.dataGlosa).toLocaleDateString("pt-BR") : "",
      codigoServico: recurso.codigoProcedimento || "",
      descricao: recurso.descricaoProcedimento || "",
      participacao: "",
      quantidade: recurso.quantidade ? Number(recurso.quantidade) : 1,
      localAtendimento: "",
      justificativaPagamento: recurso.justificativaRecurso || "",
      anexo: "",
      qtdeAcatado: statusComAcatamento(recurso.status) ? 1 : 0,
      pagoPeloCodigo: "",
      observacoes: recurso.observacoesPagamento || "",
    };
  });

  const totaisDecimais = {
    totalValorGlosado: somarMoedasRecurso(dadosExportacao.map(item => item.valorGlosado)),
    totalValorRecursado: somarMoedasRecurso(dadosExportacao.map(item => item.valorRecursado)),
    totalValorPagoOriginal: somarMoedasRecurso(dadosExportacao.map(item => item.valorPagoOriginal)),
    totalValorRecebidoRecurso: somarMoedasRecurso(dadosExportacao.map(item => item.valorRecebidoRecurso)),
    totalValorAcatado: somarMoedasRecurso(dadosExportacao.map(item => item.valorAcatado)),
  };
  const totalHistoricoRecebido = decimalRecurso(lote.valorTotalRecebido);
  const totalHistoricoAcatado = decimalRecurso(lote.valorTotalRecuperado);
  const totais = {
    totalItens: dadosExportacao.length,
    totalValorGlosado: numeroMoedaRecurso(totaisDecimais.totalValorGlosado),
    totalValorRecursado: numeroMoedaRecurso(totaisDecimais.totalValorRecursado),
    totalValorPagoOriginal: numeroMoedaRecurso(totaisDecimais.totalValorPagoOriginal),
    totalValorRecebidoRecurso: numeroMoedaRecurso(totaisDecimais.totalValorRecebidoRecurso),
    totalValorAcatado: numeroMoedaRecurso(totaisDecimais.totalValorAcatado),
    // Aliases existentes: recebimento/acatamento comprovados, não fontes originais.
    totalValorRecebido: numeroMoedaRecurso(totaisDecimais.totalValorRecebidoRecurso),
    totalValorRecuperado: numeroMoedaRecurso(totaisDecimais.totalValorAcatado),
    totalHistoricoRecebido: numeroMoedaRecurso(totalHistoricoRecebido),
    totalHistoricoAcatado: numeroMoedaRecurso(totalHistoricoAcatado),
    divergenciaHistoricoRecebido: numeroMoedaRecurso(totalHistoricoRecebido.minus(totaisDecimais.totalValorRecebidoRecurso)),
    divergenciaHistoricoAcatado: numeroMoedaRecurso(totalHistoricoAcatado.minus(totaisDecimais.totalValorAcatado)),
  };

  return {
    lote: {
      id: lote.id,
      numeroLote: lote.numeroLote,
      convenioNome: convenio?.nome || "N/A",
      status: lote.status,
      dataEnvio: lote.dataEnvio,
      protocoloEnvio: lote.protocoloEnvio,
    },
    recursos: dadosExportacao,
    totais,
  };
}

/**
 * Mapeamento de textos de motivo de glosa para códigos numéricos TISS (Tabela 38 ANS)
 * Usado quando o convênio envia texto em vez de código numérico
 */
const MAPEAMENTO_GLOSA_TEXTO_PARA_CODIGO: Record<string, string> = {
  // Glosas genéricas
  "PROCEDIMENTO NÃO INDICADO": "1813",
  "PROCEDIMENTO NAO INDICADO": "1813",
  "PROCEDIMENTO NÃO AUTORIZADO": "1402",
  "PROCEDIMENTO NAO AUTORIZADO": "1402",
  "PROCEDIMENTO DUPLICADO": "1702",
  "COBRANÇA EM DUPLICIDADE": "1702",
  "COBRANCA EM DUPLICIDADE": "1702",
  "COBRANÇA FORA DO PRAZO": "1701",
  "COBRANCA FORA DO PRAZO": "1701",
  "VALOR APRESENTADO A MAIOR": "1705",
  "VALOR COBRADO SUPERIOR": "1704",
  "FALTA PRESCRIÇÃO MÉDICA": "1709",
  "FALTA PRESCRICAO MEDICA": "1709",
  // Medicamentos
  "ATB NÃO AUTORIZADO": "2115",
  "ATB NAO AUTORIZADO": "2115",
  "MEDICAMENTO NÃO AUTORIZADO": "2115",
  "MEDICAMENTO NAO AUTORIZADO": "2115",
  "MEDICAMENTO NÃO INDICADO": "2115",
  "MEDICAMENTO NAO INDICADO": "2115",
  "MEDICAMENTO INVÁLIDO": "2101",
  "MEDICAMENTO INVALIDO": "2101",
  "MEDICAMENTO NÃO COBERTO": "2106",
  "MEDICAMENTO NAO COBERTO": "2106",
  // Materiais
  "MATERIAL NÃO AUTORIZADO": "2015",
  "MATERIAL NAO AUTORIZADO": "2015",
  "MATERIAL NÃO INDICADO": "2015",
  "MATERIAL NAO INDICADO": "2015",
  "MATERIAL INVÁLIDO": "2001",
  "MATERIAL INVALIDO": "2001",
  // OPME
  "OPME NÃO AUTORIZADO": "2206",
  "OPME NAO AUTORIZADO": "2206",
  // Diárias
  "DIÁRIA INCOMPATÍVEL": "1903",
  "DIARIA INCOMPATIVEL": "1903",
  // Taxas
  "TAXA INVÁLIDA": "2401",
  "TAXA INVALIDA": "2401",
  // Exames
  "EXAME NÃO AUTORIZADO": "2707",
  "EXAME NAO AUTORIZADO": "2707",
  // Recurso
  "GLOSA MANTIDA": "2902",
  "RECURSO SEM JUSTIFICATIVA": "2903",
};

/**
 * Tenta mapear texto de motivo de glosa para código numérico TISS
 */
function mapearCodigoGlosa(textoGlosa: string): string {
  if (!textoGlosa) return "1813"; // default: sem justificativa

  // Se já é numérico, retornar direto
  const matchNumerico = textoGlosa.match(/^(\d{4})/);
  if (matchNumerico) return matchNumerico[1];

  // Normalizar texto para busca
  const textoNormalizado = textoGlosa.trim().toUpperCase();

  // Busca exata
  if (MAPEAMENTO_GLOSA_TEXTO_PARA_CODIGO[textoNormalizado]) {
    return MAPEAMENTO_GLOSA_TEXTO_PARA_CODIGO[textoNormalizado];
  }

  // Busca parcial (contém)
  for (const [texto, codigo] of Object.entries(MAPEAMENTO_GLOSA_TEXTO_PARA_CODIGO)) {
    if (textoNormalizado.includes(texto) || texto.includes(textoNormalizado)) {
      return codigo;
    }
  }

  // Fallback: tentar extrair código numérico de qualquer posição
  const matchQualquer = textoGlosa.match(/(\d{4})/);
  if (matchQualquer) return matchQualquer[1];

  // Default: "Cobrança de procedimento sem justificativa"
  return "1813";
}

/**
 * Remove caracteres não numéricos de uma string (para CNPJ, guias, etc.)
 */
function apenasNumeros(str: string): string {
  return str.replace(/\D/g, '');
}

/**
 * Gera XML(s) no padrão ANS/TISS para recurso de glosa
 * Formato validado conforme padrão TISS 3.02.00 (compatível com IPASGO e demais operadoras)
 * Retorna múltiplos XMLs quando as guias pertencem a protocolos diferentes
 */
export async function gerarXmlRecursoGlosa(loteId: number): Promise<string | null> {
  const xmls = await gerarXmlsRecursoGlosaPorProtocolo(loteId);
  if (!xmls || xmls.length === 0) return null;
  // Retorna o primeiro XML para manter compatibilidade com chamadas existentes
  return xmls[0].xml;
}

/**
 * Resultado de um XML gerado por protocolo
 */
export interface XmlPorProtocolo {
  protocolo: string;
  xml: string;
  guias: string[];
  valorTotalRecursado: number;
}

/**
 * Gera múltiplos XMLs no padrão ANS/TISS, um por protocolo
 * Cada XML contém apenas as guias que pertencem ao respectivo protocolo
 */
export async function gerarXmlsRecursoGlosaPorProtocolo(loteId: number): Promise<XmlPorProtocolo[] | null> {
  const db = await getDb();
  if (!db) return null;

  // Buscar lote
  const [lote] = await db
    .select()
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);

  if (!lote) return null;

  // Buscar recursos do lote - SISTEMA NOVO: demonstrativo + conciliados_automatico
  // Primeiro tentar buscar do demonstrativo (recurso_id = loteId)
  const [demoRows] = await db.execute(sql.raw(`
    SELECT id, glosa_aceita as glosaAceita, classificacao_glosa as classificacaoGlosa, numero_guia as guiaNumero, codigo_item as codigoProcedimento,
           descricao_item as descricaoProcedimento, COALESCE(valor_glosa, 0) as valorGlosado,
           COALESCE(valor_recurso, valor_glosa, 0) as valorRecursado,
           codigo_glosa as motivoGlosaConvenio, CASE WHEN justificativa_recurso IS NULL THEN NULLIF(TRIM(classificacao_motivo), '') ELSE TRIM(justificativa_recurso) END as justificativaRecurso,
           data_execucao as dataGlosa, codigo_glosa as codigoGlosa
    FROM demonstrativo
    WHERE recurso_id = ${loteId}
      AND estabelecimentoId = ${lote.estabelecimentoId}
      AND convenio_id = ${lote.convenioId}
    ORDER BY numero_guia, codigo_item
  `));

  exigirLoteDemonstrativoSemAceites194(demoRows);

  // Também buscar da conciliados_automatico (xmlRecursoLoteId = loteId)
  const [concRows] = await db.execute(sql.raw(`
    SELECT ca.id, ca.numeroGuia as guiaNumero, ca.codigoItem as codigoProcedimento,
           ca.descricaoItem as descricaoProcedimento, COALESCE(ca.valorGlosa, 0) as valorGlosado,
           COALESCE(ca.valorRecurso, ca.valorGlosa, 0) as valorRecursado,
           ca.motivoGlosa as motivoGlosaConvenio,
           ${projetarJustificativaConciliacaoIssue182(lote.estabelecimentoId, lote.convenioId)} as justificativaRecurso,
           ca.dataExecucao as dataGlosa, ca.codigoGlosa as codigoGlosa
    FROM conciliados_automatico ca
    WHERE ca.xmlRecursoLoteId = ${loteId}
      AND ca.estabelecimentoId = ${lote.estabelecimentoId}
      AND ca.convenioId = ${lote.convenioId}
    ORDER BY ca.numeroGuia, ca.codigoItem
  `));

  exigirJustificativasConciliacaoIssue182(concRows, "justificativaRecurso");
  // Fallback: tentar buscar do sistema antigo (recursosGlosa)
  let recursosDoLote: any[] = [];
  const demoArray = (demoRows as any[]) || [];
  const concArray = (concRows as any[]) || [];

  if (demoArray.length > 0 || concArray.length > 0) {
    // Unificar ambas as fontes no mesmo formato
    recursosDoLote = [...demoArray, ...concArray];
  } else {
    // Fallback: sistema antigo
    const recursosAntigos = await db
      .select()
      .from(recursosGlosa)
      .where(and(eq(recursosGlosa.loteId, loteId), eq(recursosGlosa.estabelecimentoId, lote.estabelecimentoId), eq(recursosGlosa.convenioId, lote.convenioId), sql`${recursosGlosa.status} <> 'cancelado'`))
      .orderBy(recursosGlosa.guiaNumero, recursosGlosa.codigoProcedimento);
    recursosDoLote = recursosAntigos;
  }

  if (recursosDoLote.length === 0) return null;

  // Buscar convênio
  const [convenio] = lote.convenioId
    ? await db.select().from(convenios).where(eq(convenios.id, lote.convenioId)).limit(1)
    : [null];

  // Buscar código do prestador na operadora via convenioEstabelecimentoPrestador
  let codigoPrestador = "";
  if (lote.convenioId && lote.estabelecimentoId) {
    const [cep] = await db
      .select({ codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador })
      .from(convenioEstabelecimentoPrestador)
      .where(
        and(
          eq(convenioEstabelecimentoPrestador.convenioId, lote.convenioId),
          eq(convenioEstabelecimentoPrestador.estabelecimentoId, lote.estabelecimentoId)
        )
      )
      .limit(1);
    if (cep) codigoPrestador = cep.codigoPrestador;
  }
  // Buscar nome do estabelecimento (obrigatório no ct_contratadoDados TISS 3.02)
  let nomeContratado = "";
  if (lote.estabelecimentoId) {
    const [estabelecimento] = await db.select().from(estabelecimentos).where(eq(estabelecimentos.id, lote.estabelecimentoId)).limit(1);
    if (estabelecimento) {
      nomeContratado = estabelecimento.nome || "";
      // Fallback: buscar do estabelecimento se codigoPrestador não encontrado
      if (!codigoPrestador) {
        codigoPrestador = estabelecimento.cnpj || "0000";
      }
    }
  }
  if (!codigoPrestador) {
    codigoPrestador = "0000";
  }
  // TISS 3.02: codigoPrestadorNaOperadora deve ser apenas números
  codigoPrestador = apenasNumeros(codigoPrestador);
  // TISS 3.02: nomeContratado max 70 chars (st_texto70)
  nomeContratado = nomeContratado.substring(0, 70);

  // Buscar registroANS do faturamento_tiss (fonte mais confiável)
  let registroANS = "";
  const guiasDoLote = [...new Set(recursosDoLote.map(r => r.guiaNumero).filter(Boolean))];
  if (guiasDoLote.length > 0) {
    const [ftReg] = await db
      .select({ registroAns: faturamentoTiss.registroAns })
      .from(faturamentoTiss)
      .where(eq(faturamentoTiss.numeroGuiaPrestador, guiasDoLote[0]!))
      .limit(1);
    if (ftReg?.registroAns) registroANS = ftReg.registroAns;
  }
  // Fallback: buscar do recebimentoTiss (tem registroAns correto)
  if (!registroANS && guiasDoLote.length > 0) {
    const [recTissReg] = await db
      .select({ registroANS: recebimentoTiss.registroANS })
      .from(recebimentoTiss)
      .where(eq(recebimentoTiss.numeroGuiaPrestador, guiasDoLote[0]!))
      .limit(1);
    if (recTissReg?.registroANS) registroANS = recTissReg.registroANS;
  }
  // Fallback ao código do convênio (padded para 6 dígitos)
  if (!registroANS) {
    registroANS = (convenio?.codigo || "000000").padStart(6, '0');
  }
  // Garantir que registroANS tenha 6 dígitos
  registroANS = registroANS.padStart(6, '0');

  const nomeOperadora = convenio?.nome?.trim() || "OPERADORA";
  const dataAtual = new Date().toISOString().split('T')[0];
  const horaAtual = new Date().toTimeString().split(' ')[0];

  // TISS 3.02: sequencialTransacao deve ser numérico e max 10 dígitos (IPASGO aceita max 6)
  // Gerar sequencial numérico a partir do ID do lote (max 10 dígitos)
  const sequencialTransacao = String(lote.id).padStart(6, '0').slice(-10);

  // TISS 3.02: numeroLote deve ser numérico e max 12 chars
  const numeroLoteNumerico = apenasNumeros(lote.numeroLote || String(lote.id)).slice(0, 12);

  // TISS 3.02: numeroGuiaRecGlosaPrestador deve ser numérico, max 20 chars
  const numeroGuiaRecGlosa = apenasNumeros(lote.numeroLote || String(lote.id)).slice(0, 20);

  // Buscar dados complementares do faturamento_tiss e demonstrativo para cada guia
  // (senha, guia operadora, data execução real, código tabela, código glosa numérico)
  const dadosComplementares: Record<string, {
    senha?: string;
    guiaOperadora?: string;
    protocolo?: string;
    itensFat: Array<{
      codigoItem: string;
      codigoTabela: string | null;
      dataExecucao: string | null;
      sequencialItem: number | null;
    }>;
    itensDemo: Array<{
      codigoItem: string;
      codigoGlosa: string | null;
      dataExecucao: Date | null;
    }>;
  }> = {};

  for (const guiaNumero of guiasDoLote) {
    if (!guiaNumero) continue;

    // Buscar do faturamento_tiss (dados do XML enviado)
    const fatItens = await db
      .select({
        senha: faturamentoTiss.senha,
        guiaOperadora: faturamentoTiss.numeroGuiaOperadora,
        codigoItem: faturamentoTiss.codigoItem,
        codigoTabela: faturamentoTiss.codigoTabela,
        dataExecucao: faturamentoTiss.dataExecucao,
        sequencialItem: faturamentoTiss.sequencialItem,
      })
      .from(faturamentoTiss)
      .where(eq(faturamentoTiss.numeroGuiaPrestador, guiaNumero));

    // Buscar do demonstrativo (dados do retorno com código de glosa)
    const demoItens = await db
      .select({
        codigoItem: demonstrativo.codigoItem,
        codigoGlosa: demonstrativo.codigoGlosa,
        dataExecucao: demonstrativo.dataExecucao,
        protocolo: demonstrativo.protocolo,
      })
      .from(demonstrativo)
      .where(
        and(
          eq(demonstrativo.numeroGuia, guiaNumero),
          sql`${demonstrativo.valorGlosa} > 0`
        )
      );

    // Buscar também do recebimentos_excel (para glosas do IPASGO e outros Excel)
    const excelItens = await db
      .select({
        codigoItem: recebimentosExcel.item,
        codigoGlosa: recebimentosExcel.codigoGlosa,
        dataExecucao: recebimentosExcel.dataExecucao,
      })
      .from(recebimentosExcel)
      .where(
        and(
          eq(recebimentosExcel.numeroGuia, guiaNumero),
          sql`${recebimentosExcel.situacaoItem} = 'GLOSADO'`
        )
      );

    // Mesclar itens do demonstrativo e do Excel (demonstrativo tem prioridade)
    const todosItensGlosa = [
      ...demoItens.map(d => ({
        codigoItem: d.codigoItem || "",
        codigoGlosa: d.codigoGlosa,
        dataExecucao: d.dataExecucao ? new Date(d.dataExecucao) : null,
      })),
      ...excelItens.map(e => ({
        codigoItem: e.codigoItem || "",
        codigoGlosa: e.codigoGlosa,
        dataExecucao: e.dataExecucao ? new Date(e.dataExecucao) : null,
      })),
    ];

    dadosComplementares[guiaNumero] = {
      senha: fatItens[0]?.senha || undefined,
      guiaOperadora: fatItens[0]?.guiaOperadora || undefined,
      protocolo: demoItens[0]?.protocolo || undefined,
      itensFat: fatItens.map(f => ({
        codigoItem: f.codigoItem || "",
        codigoTabela: f.codigoTabela,
        dataExecucao: f.dataExecucao ? new Date(f.dataExecucao).toISOString().split('T')[0] : null,
        sequencialItem: f.sequencialItem,
      })),
      itensDemo: todosItensGlosa,
    };
  }

  // Agrupar guias por protocolo
  // Cada guia vai para o XML do seu protocolo correto (validado pelo Factiss/operadora)
  // Se o lote tem protocoloEnvio numérico E todas as guias pertencem ao mesmo protocolo, gera um único XML
  // Caso contrário, separa por protocolo do demonstrativo
  const guiasPorProtocolo: Record<string, string[]> = {};

  // Verificar se o lote tem um protocolo numérico manual
  const protocoloEnvioLote = lote.protocoloEnvio || "";
  const protocoloManualNumerico = /^\d+$/.test(protocoloEnvioLote) ? protocoloEnvioLote : "";

  if (protocoloManualNumerico) {
    // Protocolo numérico informado manualmente: todas as guias vão para um único XML
    guiasPorProtocolo[protocoloManualNumerico] = guiasDoLote.filter(g => !!g);
  } else {
    // Agrupar pelo protocolo real de cada guia no demonstrativo
    for (const guiaNumero of guiasDoLote) {
      if (!guiaNumero) continue;
      const complementar = dadosComplementares[guiaNumero];
      const protocolo = complementar?.protocolo || "SEM_PROTOCOLO";
      if (!guiasPorProtocolo[protocolo]) guiasPorProtocolo[protocolo] = [];
      guiasPorProtocolo[protocolo].push(guiaNumero);
    }
  }

  // Agrupar recursos por guia
  const recursosPorGuia = recursosDoLote.reduce((acc, recurso) => {
    const guia = recurso.guiaNumero || "SEM_GUIA";
    if (!acc[guia]) acc[guia] = [];
    acc[guia].push(recurso);
    return acc;
  }, {} as Record<string, typeof recursosDoLote>);

  // Gerar um XML por protocolo
  const xmlsPorProtocolo: XmlPorProtocolo[] = [];
  const protocolos = Object.entries(guiasPorProtocolo);

  for (let protIdx = 0; protIdx < protocolos.length; protIdx++) {
    const [protocoloAtual, guiasDoProtocolo] = protocolos[protIdx];
    let valorTotalRecursado = 0;

  // TISS 3.02: sequencialTransacao e numeroGuiaRecGlosa únicos por protocolo
  const seqSuffix = protocolos.length > 1 ? String(protIdx + 1) : "";
  const sequencialTransacaoProto = String(lote.id).padStart(6, '0').slice(-10 + seqSuffix.length) + seqSuffix;
  const numeroGuiaRecGlosaProto = apenasNumeros(lote.numeroLote || String(lote.id)).slice(0, 20 - seqSuffix.length) + seqSuffix;
  const numeroLoteNumericoProto = apenasNumeros(lote.numeroLote || String(lote.id)).slice(0, 12 - seqSuffix.length) + seqSuffix;

  // Gerar itens XML para cada guia deste protocolo
  const guiasXml = guiasDoProtocolo.map((guiaNumero) => {
    const recursos = recursosPorGuia[guiaNumero] || [];
    if (recursos.length === 0) return "";
    const complementar = dadosComplementares[guiaNumero];
    const senha = complementar?.senha || "";
    const guiaOperadora = complementar?.guiaOperadora || guiaNumero;

    const itensXml = recursos.map((recurso: any, index: number) => {
      // Buscar data de execução real do faturamento/demonstrativo
      let dataExecucao = dataAtual;
      if (recurso.dataGlosa) {
        dataExecucao = new Date(recurso.dataGlosa).toISOString().split('T')[0];
      } else if (complementar) {
        // Tentar encontrar a data no demonstrativo pelo código do procedimento
        const demoItem = complementar.itensDemo.find(d => d.codigoItem === recurso.codigoProcedimento);
        if (demoItem?.dataExecucao) {
          dataExecucao = demoItem.dataExecucao.toISOString().split('T')[0];
        } else {
          // Tentar encontrar no faturamento_tiss
          const fatItem = complementar.itensFat.find(f => f.codigoItem === recurso.codigoProcedimento);
          if (fatItem?.dataExecucao) {
            dataExecucao = fatItem.dataExecucao;
          }
        }
      }

      // Buscar código de tabela real do faturamento_tiss
      // TISS dm_tabela: valores válidos são 00, 18, 19, 20, 22, 90, 98
      const TABELAS_VALIDAS_TISS = ["00", "18", "19", "20", "22", "90", "98"];
      let codigoTabela = "22"; // default: procedimentos
      if (complementar) {
        const fatItem = complementar.itensFat.find(f => f.codigoItem === recurso.codigoProcedimento);
        if (fatItem?.codigoTabela) {
          codigoTabela = fatItem.codigoTabela;
        }
      }
      // Validar que codigoTabela é um valor aceito pelo schema TISS
      if (!TABELAS_VALIDAS_TISS.includes(codigoTabela)) {
        // Mapear valores inválidos para tabela mais próxima
        if (codigoTabela === "03" || codigoTabela === "04") {
          codigoTabela = "00"; // Tabela própria da operadora
        } else {
          codigoTabela = "22"; // Default: procedimentos
        }
      }

      // TISS 3.02: codGlosaItem deve ser código numérico (Tabela 38 ANS)
      // Priorizar codigoGlosa direto (sistema novo) sobre motivoGlosaConvenio
      let codGlosaItem = recurso.codigoGlosa || recurso.motivoGlosaConvenio || "";
      // Primeiro tentar extrair código numérico direto
      const matchCodigo = codGlosaItem.match(/^(\d{4})/);
      if (matchCodigo) {
        codGlosaItem = matchCodigo[1];
      } else {
        // Tentar buscar do demonstrativo/recebimentos_excel
        let codigoEncontrado = false;
        if (complementar) {
          const demoItem = complementar.itensDemo.find(d => d.codigoItem === recurso.codigoProcedimento);
          if (demoItem?.codigoGlosa) {
            const matchDemo = demoItem.codigoGlosa.match(/^(\d{4})/);
            if (matchDemo) {
              codGlosaItem = matchDemo[1];
              codigoEncontrado = true;
            }
          }
        }
        // Se não encontrou código numérico, mapear texto para código TISS
        if (!codigoEncontrado) {
          codGlosaItem = mapearCodigoGlosa(codGlosaItem);
        }
      }

      // TISS 3.02: justificativaItem máximo 150 caracteres (st_texto150)
      let justificativa = (recurso.justificativaRecurso || "")
        .replace(/\r\n/g, ' ')
        .replace(/\n/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
      // Truncar em 150 caracteres
      if (justificativa.length > 150) {
        justificativa = justificativa.substring(0, 147) + "...";
      }

      const valorRecursado = parseFloat(recurso.valorRecursado || recurso.valorGlosado || "0");
      valorTotalRecursado += valorRecursado;

      return `
                            <ans:itensGuia>
                                <ans:dataInicio>${dataExecucao}</ans:dataInicio>
                                <ans:procRecurso>
                                    <ans:codigoTabela>${codigoTabela}</ans:codigoTabela>
                                    <ans:codigoProcedimento>${recurso.codigoProcedimento || ""}</ans:codigoProcedimento>
                                    <ans:descricaoProcedimento>${escapeXml(recurso.descricaoProcedimento || "")}</ans:descricaoProcedimento>
                                </ans:procRecurso>
                                <ans:codGlosaItem>${escapeXml(codGlosaItem)}</ans:codGlosaItem>
                                <ans:valorRecursado>${valorRecursado.toFixed(2)}</ans:valorRecursado>
                                <ans:justificativaItem>${escapeXml(justificativa)}</ans:justificativaItem>
                            </ans:itensGuia>`;
    }).join("");

    // Montar tag senha apenas se preenchida
    const senhaTag = senha ? `
                        <ans:senha>${escapeXml(senha)}</ans:senha>` : "";

    return `
                    <ans:recursoGuia>
                        <ans:numeroGuiaOrigem>${guiaNumero}</ans:numeroGuiaOrigem>
                        <ans:numeroGuiaOperadora>${escapeXml(guiaOperadora)}</ans:numeroGuiaOperadora>${senhaTag}
                        <ans:opcaoRecursoGuia>${itensXml}
                        </ans:opcaoRecursoGuia>
                    </ans:recursoGuia>`;
  }).filter(Boolean).join("");

  // Montar tags opcionais com o protocolo DESTE grupo
  const protocoloEnvio = protocoloAtual !== "SEM_PROTOCOLO" ? protocoloAtual : (lote.protocoloEnvio || "");
  const guiaRecGlosaOperadoraTag = protocoloEnvio
    ? `
                <ans:numeroGuiaRecGlosaOperadora>${escapeXml(protocoloEnvio)}</ans:numeroGuiaRecGlosaOperadora>`
    : "";
  // TISS 3.02: numeroProtocolo é st_numerico12 (apenas dígitos)
  const protocoloNumerico = protocoloEnvio ? apenasNumeros(protocoloEnvio).slice(0, 12) : "";
  const protocoloTag = protocoloNumerico
    ? `
                <ans:numeroProtocolo>${protocoloNumerico}</ans:numeroProtocolo>`
    : "";

  // Montar o corpo do XML (sem epílogo ainda, para calcular o hash)
  const xmlBody = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas" xmlns:ns2="http://www.w3.org/2000/09/xmldsig#">
    <ans:cabecalho>
        <ans:identificacaoTransacao>
            <ans:tipoTransacao>RECURSO_GLOSA</ans:tipoTransacao>
            <ans:sequencialTransacao>${sequencialTransacaoProto}</ans:sequencialTransacao>
            <ans:dataRegistroTransacao>${dataAtual}</ans:dataRegistroTransacao>
            <ans:horaRegistroTransacao>${horaAtual}</ans:horaRegistroTransacao>
        </ans:identificacaoTransacao>
        <ans:origem>
            <ans:identificacaoPrestador>
                <ans:codigoPrestadorNaOperadora>${escapeXml(codigoPrestador)}</ans:codigoPrestadorNaOperadora>
            </ans:identificacaoPrestador>
        </ans:origem>
        <ans:destino>
            <ans:registroANS>${registroANS}</ans:registroANS>
        </ans:destino>
        <ans:versaoPadrao>3.02.00</ans:versaoPadrao>
    </ans:cabecalho>
    <ans:prestadorParaOperadora>
        <ans:recursoGlosa>
            <ans:guiaRecursoGlosa>
                <ans:registroANS>${registroANS}</ans:registroANS>
                <ans:numeroGuiaRecGlosaPrestador>${numeroGuiaRecGlosaProto}</ans:numeroGuiaRecGlosaPrestador>
                <ans:nomeOperadora>${escapeXml(nomeOperadora)}</ans:nomeOperadora>
                <ans:objetoRecurso>2</ans:objetoRecurso>${guiaRecGlosaOperadoraTag}
                <ans:dadosContratado>
                    <ans:codigoPrestadorNaOperadora>${escapeXml(codigoPrestador)}</ans:codigoPrestadorNaOperadora>
                    <ans:nomeContratado>${escapeXml(nomeContratado)}</ans:nomeContratado>
                </ans:dadosContratado>
                <ans:numeroLote>${numeroLoteNumericoProto}</ans:numeroLote>${protocoloTag}
                <ans:opcaoRecurso>${guiasXml}
                </ans:opcaoRecurso>
                <ans:valorTotalRecursado>${valorTotalRecursado.toFixed(2)}</ans:valorTotalRecursado>
                <ans:dataRecurso>${dataAtual}</ans:dataRecurso>
            </ans:guiaRecursoGlosa>
        </ans:recursoGlosa>
    </ans:prestadorParaOperadora>`;

  // Calcular hash MD5 do corpo do XML (padrão TISS)
  const { createHash } = await import('crypto');
  const hash = createHash('md5').update(xmlBody, 'utf8').digest('hex');

  const xml = `${xmlBody}
    <ans:epilogo>
        <ans:hash>${hash}</ans:hash>
    </ans:epilogo>
</ans:mensagemTISS>`;

  xmlsPorProtocolo.push({
    protocolo: protocoloAtual,
    xml,
    guias: guiasDoProtocolo,
    valorTotalRecursado,
  });

  } // fim do loop por protocolo

  return xmlsPorProtocolo.length > 0 ? xmlsPorProtocolo : null;
}

// Função auxiliar para escapar caracteres especiais em XML
function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Atualiza o anexo de protocolo de um lote
 */
export async function atualizarAnexoProtocoloLote(
  loteId: number,
  anexoUrl: string,
  anexoKey: string
): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    await db
      .update(lotesRecurso)
      .set({
        anexoPdfUrl: anexoUrl,
        anexoPdfKey: anexoKey,
      })
      .where(eq(lotesRecurso.id, loteId));
    return true;
  } catch (error) {
    console.error("[Database] Erro ao atualizar anexo do lote:", error);
    return false;
  }
}


// ============ DETALHES DA CONTA DE CONCILIAÇÃO ============
interface DetalhesContaParams {
  convenioId: number;
  guiaNumero: string;
  userId?: number;
  estabelecimentoId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
}

export async function getDetalhesConta(params: DetalhesContaParams) {
  const db = await getDb();
  if (!db) return null;

  const { convenioId, guiaNumero, userId, estabelecimentoId, mesReferencia, anoReferencia } = params;

  // Buscar arquivos enviados do convênio
  const conditionsEnviados: any[] = [
    eq(arquivos.convenioId, convenioId),
    eq(arquivos.direcao, "enviado"),
    eq(arquivos.status, "processado"),
  ];

  if (userId) {
    conditionsEnviados.push(eq(arquivos.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    conditionsEnviados.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }
  if (mesReferencia && anoReferencia) {
    const dataInicio = new Date(anoReferencia, mesReferencia - 1, 1);
    const dataFim = new Date(anoReferencia, mesReferencia, 0, 23, 59, 59);
    conditionsEnviados.push(gte(arquivos.dataReferencia, dataInicio));
    conditionsEnviados.push(lte(arquivos.dataReferencia, dataFim));
  }

  const arquivosEnviados = await db
    .select({ id: arquivos.id })
    .from(arquivos)
    .where(and(...conditionsEnviados));

  if (arquivosEnviados.length === 0) {
    return null;
  }

  const arquivosEnviadosIds = arquivosEnviados.map(a => a.id);

  // Buscar itens faturados da guia específica
  const procsEnviados = await db
    .select()
    .from(faturamentoTiss)
    .where(
      and(
        inArray(faturamentoTiss.arquivoId, arquivosEnviadosIds),
        eq(faturamentoTiss.numeroGuiaPrestador, guiaNumero)
      )
    );

  if (procsEnviados.length === 0) {
    return null;
  }

  // Buscar arquivos retornados
  const conditionsRetornados: any[] = [
    eq(arquivos.convenioId, convenioId),
    eq(arquivos.direcao, "retornado"),
    eq(arquivos.status, "processado"),
  ];

  if (userId) {
    conditionsRetornados.push(eq(arquivos.userId, userId));
  }
  if (estabelecimentoId && estabelecimentoId > 0) {
    conditionsRetornados.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }
  if (mesReferencia && anoReferencia) {
    const dataInicio = new Date(anoReferencia, mesReferencia - 1, 1);
    const dataFim = new Date(anoReferencia, mesReferencia, 0, 23, 59, 59);
    conditionsRetornados.push(gte(arquivos.dataReferencia, dataInicio));
    conditionsRetornados.push(lte(arquivos.dataReferencia, dataFim));
  }

  const arquivosRetornados = await db
    .select({ id: arquivos.id })
    .from(arquivos)
    .where(and(...conditionsRetornados));

  const arquivosRetornadosIds = arquivosRetornados.map(a => a.id);

  // Buscar itens de demonstrativo retornados da guia
  const procsRetornados = arquivosRetornadosIds.length > 0
    ? await db
        .select()
        .from(demonstrativo)
        .where(
          and(
            inArray(demonstrativo.arquivoId, arquivosRetornadosIds),
            eq(demonstrativo.numeroGuia, guiaNumero)
          )
        )
    : [];

  // Criar mapa de retornados por código
  const retornadosMap = new Map<string, typeof procsRetornados[0]>();
  for (const proc of procsRetornados) {
    retornadosMap.set(proc.codigoItem || "", proc);
  }

  // Montar itens da conta
  const itens: any[] = [];
  let valorTotalFaturado = 0;
  let valorTotalRecebido = 0;
  let valorTotalGlosado = 0;
  let pacienteNome = "";
  let dataExecucao = "";

  for (const procEnv of procsEnviados) {
    const valorFaturado = parseFloat(String(procEnv.valorFaturado || 0));
    valorTotalFaturado += valorFaturado;

    if (!pacienteNome && procEnv.carteiraBeneficiario) {
      pacienteNome = procEnv.carteiraBeneficiario;
    }
    if (!dataExecucao && procEnv.dataExecucao) {
      dataExecucao = procEnv.dataExecucao instanceof Date
        ? procEnv.dataExecucao.toLocaleDateString("pt-BR")
        : String(procEnv.dataExecucao);
    }

    const procRet = retornadosMap.get(procEnv.codigoItem || "");

    let valorPago = 0;
    let valorGlosado = 0;
    let motivoGlosa = "";
    let status: "ok" | "divergente" | "glosado" | "nao_encontrado" | "nao_recebido" = "nao_recebido";

    if (procRet) {
      valorPago = parseFloat(String(procRet.valorPago || 0));
      valorGlosado = parseFloat(String(procRet.valorGlosa || 0));
      motivoGlosa = procRet.codigoGlosa || "";
      valorTotalRecebido += valorPago;
      valorTotalGlosado += valorGlosado;

      if (valorGlosado > 0) {
        status = "glosado";
      } else if (Math.abs(valorFaturado - valorPago) < 0.01) {
        status = "ok";
      } else {
        status = "divergente";
      }
    }

    itens.push({
      guiaNumero: procEnv.numeroGuiaPrestador || guiaNumero,
      numeroLote: procEnv.numeroLote || "",
      dataExecucao: procEnv.dataExecucao instanceof Date
        ? procEnv.dataExecucao.toLocaleDateString("pt-BR")
        : String(procEnv.dataExecucao || ""),
      codigo: procEnv.codigoItem,
      descricao: procEnv.descricaoItem || "",
      pacienteNome: procEnv.carteiraBeneficiario || "",
      valorFaturado,
      valorPago,
      valorGlosado,
      motivoGlosa,
      status,
    });
  }

  // Determinar status geral da conta
  let statusConta: "ok" | "glosado" | "nao_encontrado" | "parcial" = "ok";
  if (valorTotalGlosado > 0) {
    statusConta = valorTotalRecebido > 0 ? "parcial" : "glosado";
  } else if (valorTotalRecebido === 0 && valorTotalFaturado > 0) {
    statusConta = "nao_encontrado";
  }

  return {
    guiaNumero,
    numeroLote: procsEnviados[0]?.numeroLote || "",
    pacienteNome,
    dataExecucao,
    valorTotalFaturado,
    valorTotalRecebido,
    valorTotalGlosado,
    status: statusConta,
    totalItens: itens.length,
    itens,
  };
}


// ============ ANÁLISE INTELIGENTE DE CONTAS (IA) ============

/**
 * Obtém estatísticas de valores por código de procedimento para comparação
 */
export async function getEstatisticasPorCodigo(estabelecimentoId: number, convenioId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');
  const whereConditions = [
    sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`,
    sql`${arquivos.direcao} = 'retornado'`,
  ];

  if (convenioId) {
    whereConditions.push(sql`${arquivos.convenioId} = ${convenioId}`);
  }

  const stats = await db
    .select({
      codigo: demonstrativo.codigoItem,
      descricao: demonstrativo.descricaoItem,
      convenioId: arquivos.convenioId,
      totalContas: sql<number>`COUNT(*)`,
      valorMedio: sql<number>`AVG(CAST(${demonstrativo.valorPago} AS DECIMAL(10,2)))`,
      valorMinimo: sql<number>`MIN(CAST(${demonstrativo.valorPago} AS DECIMAL(10,2)))`,
      valorMaximo: sql<number>`MAX(CAST(${demonstrativo.valorPago} AS DECIMAL(10,2)))`,
      desvioPadrao: sql<number>`STDDEV(CAST(${demonstrativo.valorPago} AS DECIMAL(10,2)))`,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(and(...whereConditions))
    .groupBy(demonstrativo.codigoItem, demonstrativo.descricaoItem, arquivos.convenioId)
    .having(sql`COUNT(*) >= 3`); // Mínimo de 3 contas para ter estatísticas significativas

  return stats;
}

/**
 * Identifica contas com valores fora da média (outliers)
 */
export async function getContasOutliers(estabelecimentoId: number, convenioId?: number, limiteDesvio: number = 2) {
  // Primeiro, obtém as estatísticas por código
  const estatisticas = await getEstatisticasPorCodigo(estabelecimentoId, convenioId);

  // Cria um mapa para lookup rápido
  const statsMap = new Map<string, typeof estatisticas[0]>();
  for (const stat of estatisticas) {
    const key = `${stat.codigo}-${stat.convenioId}`;
    statsMap.set(key, stat);
  }

  // Busca procedimentos recentes (últimos 90 dias)
  const dataLimite = new Date();
  dataLimite.setDate(dataLimite.getDate() - 90);

  const whereConditions = [
    sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`,
    sql`${arquivos.direcao} = 'enviado'`,
    sql`${arquivos.createdAt} >= ${dataLimite}`,
  ];

  if (convenioId) {
    whereConditions.push(sql`${arquivos.convenioId} = ${convenioId}`);
  }

  const db2 = await getDb();
  if (!db2) throw new Error('Database connection failed');
  const procedimentosRecentes = await db2
    .select({
      id: demonstrativo.id,
      codigo: demonstrativo.codigoItem,
      descricao: demonstrativo.descricaoItem,
      valorTotal: demonstrativo.valorPago,
      guiaNumero: demonstrativo.numeroGuia,
      pacienteNome: demonstrativo.nomeBeneficiario,
      dataExecucao: demonstrativo.dataExecucao,
      convenioId: arquivos.convenioId,
      arquivoId: arquivos.id,
      arquivoNome: arquivos.nome,
      userId: arquivos.userId,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(and(...whereConditions));

  // Identifica outliers
  const outliers: Array<{
    procedimento: typeof procedimentosRecentes[0];
    tipo: 'abaixo_media' | 'acima_media';
    valorMedio: number;
    desvioPadrao: number;
    diferencaPercentual: number;
  }> = [];

  for (const proc of procedimentosRecentes) {
    const key = `${proc.codigo}-${proc.convenioId}`;
    const stat = statsMap.get(key);

    if (stat && stat.desvioPadrao && stat.valorMedio) {
      const valor = Number(proc.valorTotal) || 0;
      const media = Number(stat.valorMedio);
      const desvio = Number(stat.desvioPadrao);

      if (desvio > 0) {
        const zScore = Math.abs((valor - media) / desvio);

        if (zScore >= limiteDesvio) {
          const diferencaPercentual = ((valor - media) / media) * 100;
          outliers.push({
            procedimento: proc,
            tipo: valor < media ? 'abaixo_media' : 'acima_media',
            valorMedio: media,
            desvioPadrao: desvio,
            diferencaPercentual,
          });
        }
      }
    }
  }

  // Ordena por diferença percentual (maior primeiro)
  outliers.sort((a, b) => Math.abs(b.diferencaPercentual) - Math.abs(a.diferencaPercentual));

  return outliers;
}

/**
 * Detecta padrões de erro por funcionário (faturista)
 */
export async function getPadroesErroPorFuncionario(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');
  // Busca glosas agrupadas por usuário que fez o upload
  const dataLimite = new Date();
  dataLimite.setDate(dataLimite.getDate() - 180); // Últimos 6 meses

  const errosPorUsuario = await db
    .select({
      userId: arquivos.userId,
      totalContas: sql<number>`COUNT(DISTINCT ${arquivos.id})`,
      totalProcedimentos: sql<number>`COUNT(${demonstrativo.id})`,
      totalGlosados: sql<number>`SUM(CASE WHEN ${demonstrativo.valorGlosa} > 0 THEN 1 ELSE 0 END)`,
      valorTotalFaturado: sql<number>`SUM(CAST(${demonstrativo.valorPago} AS DECIMAL(10,2)))`,
      valorTotalGlosado: sql<number>`SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(10,2)))`,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(and(
      sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`,
      sql`${arquivos.direcao} = 'enviado'`,
      sql`${arquivos.createdAt} >= ${dataLimite}`,
    ))
    .groupBy(arquivos.userId);

  // Busca nomes dos usuários
  const userIds = errosPorUsuario.map((e: { userId: number }) => e.userId);
  const usuariosInfo = userIds.length > 0 ? await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
    })
    .from(users)
    .where(inArray(users.id, userIds)) : [];

  const userMap = new Map(usuariosInfo.map((u: { id: number; name: string | null; email: string | null }) => [u.id, u]));

  // Calcula métricas e identifica padrões
  const resultado = errosPorUsuario.map((erro: { userId: number; totalContas: number; totalProcedimentos: number; totalGlosados: number; valorTotalFaturado: number; valorTotalGlosado: number }) => {
    const user = userMap.get(erro.userId);
    const taxaGlosa = erro.totalProcedimentos > 0
      ? (erro.totalGlosados / erro.totalProcedimentos) * 100
      : 0;
    const valorGlosaPercentual = erro.valorTotalFaturado > 0
      ? (erro.valorTotalGlosado / erro.valorTotalFaturado) * 100
      : 0;

    return {
      userId: erro.userId,
      userName: user?.name || 'Usuário não identificado',
      userEmail: user?.email || '',
      totalContas: erro.totalContas,
      totalProcedimentos: erro.totalProcedimentos,
      totalGlosados: erro.totalGlosados,
      valorTotalFaturado: erro.valorTotalFaturado,
      valorTotalGlosado: erro.valorTotalGlosado,
      taxaGlosa: Math.round(taxaGlosa * 100) / 100,
      valorGlosaPercentual: Math.round(valorGlosaPercentual * 100) / 100,
    };
  });

  // Ordena por taxa de glosa (maior primeiro)
  resultado.sort((a, b) => b.taxaGlosa - a.taxaGlosa);

  return resultado;
}

/**
 * Busca motivos de glosa mais frequentes por funcionário
 */
export async function getMotivosGlosaPorFuncionario(estabelecimentoId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');
  const dataLimite = new Date();
  dataLimite.setDate(dataLimite.getDate() - 180);

  const motivos = await db
    .select({
      motivoGlosa: demonstrativo.codigoGlosa,
      codigo: demonstrativo.codigoItem,
      descricao: demonstrativo.descricaoItem,
      quantidade: sql<number>`COUNT(*)`,
      valorTotal: sql<number>`SUM(CAST(${demonstrativo.valorGlosa} AS DECIMAL(10,2)))`,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(and(
      sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`,
      sql`${arquivos.userId} = ${userId}`,
      sql`${demonstrativo.valorGlosa} > 0`,
      sql`${arquivos.createdAt} >= ${dataLimite}`,
    ))
    .groupBy(demonstrativo.codigoGlosa, demonstrativo.codigoItem, demonstrativo.descricaoItem)
    .orderBy(sql`COUNT(*) DESC`)
    .limit(20);

  return motivos.map(m => ({
    ...m,
    motivoGlosa: enriquecerCodigoGlosa(m.motivoGlosa || '')
  }));
}

/**
 * Calcula score de risco de glosa para contas
 */
export async function calcularRiscoGlosa(estabelecimentoId: number, arquivoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');
  // Busca histórico de glosas por código de procedimento
  const historicoGlosas = await db
    .select({
      codigo: demonstrativo.codigoItem,
      convenioId: arquivos.convenioId,
      totalContas: sql<number>`COUNT(*)`,
      totalGlosadas: sql<number>`SUM(CASE WHEN ${demonstrativo.valorGlosa} > 0 THEN 1 ELSE 0 END)`,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`)
    .groupBy(demonstrativo.codigoItem, arquivos.convenioId);

  // Cria mapa de taxa de glosa por código/convênio
  const taxaGlosaMap = new Map<string, number>();
  for (const h of historicoGlosas) {
    const key = `${h.codigo}-${h.convenioId}`;
    const taxa = h.totalContas > 0 ? (h.totalGlosadas / h.totalContas) * 100 : 0;
    taxaGlosaMap.set(key, taxa);
  }

  // Busca contas para análise
  const whereConditions = [
    sql`${arquivos.estabelecimentoId} = ${estabelecimentoId}`,
    sql`${arquivos.direcao} = 'enviado'`,
  ];

  if (arquivoId) {
    whereConditions.push(sql`${arquivos.id} = ${arquivoId}`);
  } else {
    // Últimos 30 dias se não especificado arquivo
    const dataLimite = new Date();
    dataLimite.setDate(dataLimite.getDate() - 30);
    whereConditions.push(sql`${arquivos.createdAt} >= ${dataLimite}`);
  }

  const db2 = await getDb();
  if (!db2) throw new Error('Database connection failed');
  const contas = await db2
    .select({
      arquivoId: arquivos.id,
      arquivoNome: arquivos.nome,
      convenioId: arquivos.convenioId,
      guiaNumero: demonstrativo.numeroGuia,
      pacienteNome: demonstrativo.nomeBeneficiario,
      codigo: demonstrativo.codigoItem,
      descricao: demonstrativo.descricaoItem,
      valorTotal: demonstrativo.valorPago,
      dataExecucao: demonstrativo.dataExecucao,
    })
    .from(demonstrativo)
    .innerJoin(arquivos, eq(demonstrativo.arquivoId, arquivos.id))
    .where(and(...whereConditions));

  // Agrupa por guia e calcula risco
  const contasAgrupadas = new Map<string, {
    guiaNumero: string;
    pacienteNome: string;
    arquivoId: number;
    arquivoNome: string;
    convenioId: number;
    dataExecucao: Date | null;
    itens: Array<{
      codigo: string;
      descricao: string | null;
      valorTotal: string | null;
      riscoIndividual: number;
    }>;
    valorTotal: number;
    riscoMedio: number;
    riscoMaximo: number;
  }>();

  for (const conta of contas) {
    const key = `${conta.arquivoId}-${conta.guiaNumero}`;
    const taxaKey = `${conta.codigo}-${conta.convenioId}`;
    const riscoIndividual = taxaGlosaMap.get(taxaKey) || 0;

    if (!contasAgrupadas.has(key)) {
      contasAgrupadas.set(key, {
        guiaNumero: conta.guiaNumero || '',
        pacienteNome: conta.pacienteNome || '',
        arquivoId: conta.arquivoId,
        arquivoNome: conta.arquivoNome,
        convenioId: conta.convenioId,
        dataExecucao: conta.dataExecucao,
        itens: [],
        valorTotal: 0,
        riscoMedio: 0,
        riscoMaximo: 0,
      });
    }

    const grupo = contasAgrupadas.get(key)!;
    grupo.itens.push({
      codigo: conta.codigo || "",
      descricao: conta.descricao,
      valorTotal: conta.valorTotal,
      riscoIndividual,
    });
    grupo.valorTotal += Number(conta.valorTotal) || 0;
    grupo.riscoMaximo = Math.max(grupo.riscoMaximo, riscoIndividual);
  }

  // Calcula risco médio e converte para array
  const resultado = Array.from(contasAgrupadas.values()).map(conta => {
    const somaRiscos = conta.itens.reduce((sum, item) => sum + item.riscoIndividual, 0);
    conta.riscoMedio = conta.itens.length > 0 ? somaRiscos / conta.itens.length : 0;
    return conta;
  });

  // Ordena por risco máximo (maior primeiro)
  resultado.sort((a, b) => b.riscoMaximo - a.riscoMaximo);

  return resultado;
}

/**
 * Gera alertas e recomendações da IA para o dashboard
 * Utiliza as regras configuráveis do banco de dados
 */
export async function gerarAlertasIA(estabelecimentoId: number) {
  const alertas: Array<{
    tipo: 'critico' | 'alerta' | 'info';
    categoria: 'outlier' | 'padrao_erro' | 'risco_glosa' | 'tendencia';
    titulo: string;
    descricao: string;
    dados?: any;
  }> = [];

  // Busca parâmetros das regras configuradas
  const regraOutlierAbaixo = await getParametrosRegra('outlier_abaixo_media', estabelecimentoId);
  const regraOutlierAcima = await getParametrosRegra('outlier_acima_media', estabelecimentoId);
  const regraPadraoErro = await getParametrosRegra('padrao_erro_funcionario', estabelecimentoId);
  const regraRiscoGlosa = await getParametrosRegra('risco_glosa_alto', estabelecimentoId);

  // 1. Verifica outliers (se as regras estiverem ativas)
  if (regraOutlierAbaixo || regraOutlierAcima) {
    const limiteDesvio = Math.max(
      regraOutlierAbaixo?.limiteDesvioAbaixo || 2,
      regraOutlierAcima?.limiteDesvioAcima || 2
    );
    const outliers = await getContasOutliers(estabelecimentoId, undefined, limiteDesvio);

    if (regraOutlierAbaixo) {
      const maxResultados = regraOutlierAbaixo.maxResultados || 5;
      const outliersAbaixo = outliers.filter(o => o.tipo === 'abaixo_media').slice(0, maxResultados);

      if (outliersAbaixo.length > 0) {
        alertas.push({
          tipo: (regraOutlierAbaixo.tipoAlerta as 'critico' | 'alerta' | 'info') || 'alerta',
          categoria: 'outlier',
          titulo: `${outliersAbaixo.length} conta(s) com valor muito abaixo da média`,
          descricao: `Foram identificadas contas com valores significativamente menores que a média histórica. Verifique se há itens faltando ou valores incorretos.`,
          dados: outliersAbaixo,
        });
      }
    }

    if (regraOutlierAcima) {
      const maxResultados = regraOutlierAcima.maxResultados || 5;
      const outliersAcima = outliers.filter(o => o.tipo === 'acima_media').slice(0, maxResultados);

      if (outliersAcima.length > 0) {
        alertas.push({
          tipo: (regraOutlierAcima.tipoAlerta as 'critico' | 'alerta' | 'info') || 'info',
          categoria: 'outlier',
          titulo: `${outliersAcima.length} conta(s) com valor acima da média`,
          descricao: `Foram identificadas contas com valores acima da média histórica. Verifique se os valores estão corretos antes de enviar.`,
          dados: outliersAcima,
        });
      }
    }
  }

  // 2. Verifica padrões de erro por funcionário (se a regra estiver ativa)
  if (regraPadraoErro) {
    const taxaMinima = regraPadraoErro.taxaGlosaMinima || 20;
    const minProcedimentos = regraPadraoErro.minimoProcedimentos || 50;
    const maxResultados = regraPadraoErro.maxResultados || 10;

    const padroes = await getPadroesErroPorFuncionario(estabelecimentoId);
    const funcionariosProblematicos = padroes
      .filter((p: { taxaGlosa: number; totalProcedimentos: number }) =>
        p.taxaGlosa > taxaMinima && p.totalProcedimentos >= minProcedimentos
      )
      .slice(0, maxResultados);

    if (funcionariosProblematicos.length > 0) {
      alertas.push({
        tipo: (regraPadraoErro.tipoAlerta as 'critico' | 'alerta' | 'info') || 'critico',
        categoria: 'padrao_erro',
        titulo: `${funcionariosProblematicos.length} funcionário(s) com taxa de glosa elevada`,
        descricao: `Funcionários com taxa de glosa acima de ${taxaMinima}% foram identificados. Recomenda-se treinamento ou revisão dos processos.`,
        dados: funcionariosProblematicos,
      });
    }
  }

  // 3. Verifica contas com alto risco de glosa (se a regra estiver ativa)
  if (regraRiscoGlosa) {
    const scoreMinimo = regraRiscoGlosa.scoreRiscoMinimo || 30;
    const maxResultados = regraRiscoGlosa.maxResultados || 10;

    const contasRisco = await calcularRiscoGlosa(estabelecimentoId);
    const contasAltoRisco = contasRisco
      .filter(c => c.riscoMaximo > scoreMinimo)
      .slice(0, maxResultados);

    if (contasAltoRisco.length > 0) {
      alertas.push({
        tipo: (regraRiscoGlosa.tipoAlerta as 'critico' | 'alerta' | 'info') || 'alerta',
        categoria: 'risco_glosa',
        titulo: `${contasAltoRisco.length} conta(s) com alto risco de glosa`,
        descricao: `Contas com procedimentos que historicamente têm taxa de glosa acima de ${scoreMinimo}%. Revise antes de enviar ao convênio.`,
        dados: contasAltoRisco,
      });
    }
  }

  return alertas;
}


// ============ REGRAS DE IA ============

// Regras padrão do sistema
const REGRAS_PADRAO: InsertRegraIA[] = [
  {
    codigo: 'outlier_abaixo_media',
    nome: 'Valores Abaixo da Média',
    descricao: 'Detecta contas com valores significativamente menores que a média histórica. Pode indicar itens faltantes ou valores incorretos.',
    categoria: 'outlier',
    tipoAlerta: 'alerta',
    parametros: {
      limiteDesvioAbaixo: 2,
      minimoContasHistorico: 3,
      periodoAnalise: 90,
      maxResultados: 5,
    },
    prioridade: 10,
    ativo: 'sim',
  },
  {
    codigo: 'outlier_acima_media',
    nome: 'Valores Acima da Média',
    descricao: 'Detecta contas com valores significativamente maiores que a média histórica. Recomenda-se verificar antes de enviar.',
    categoria: 'outlier',
    tipoAlerta: 'info',
    parametros: {
      limiteDesvioAcima: 2,
      minimoContasHistorico: 3,
      periodoAnalise: 90,
      maxResultados: 5,
    },
    prioridade: 20,
    ativo: 'sim',
  },
  {
    codigo: 'padrao_erro_funcionario',
    nome: 'Taxa de Glosa por Funcionário',
    descricao: 'Identifica funcionários com taxa de glosa elevada nos últimos meses. Pode indicar necessidade de treinamento.',
    categoria: 'padrao_erro',
    tipoAlerta: 'critico',
    parametros: {
      taxaGlosaMinima: 20,
      minimoProcedimentos: 50,
      periodoMeses: 6,
      maxResultados: 10,
    },
    prioridade: 5,
    ativo: 'sim',
  },
  {
    codigo: 'risco_glosa_alto',
    nome: 'Alto Risco de Glosa',
    descricao: 'Identifica contas com procedimentos que historicamente têm alta taxa de glosa. Priorize a revisão dessas contas.',
    categoria: 'risco_glosa',
    tipoAlerta: 'alerta',
    parametros: {
      scoreRiscoMinimo: 30,
      historicoMinimoContas: 5,
      maxResultados: 10,
    },
    prioridade: 15,
    ativo: 'sim',
  },
];

/**
 * Inicializa as regras padrão do sistema se não existirem
 */
export async function inicializarRegrasPadrao(estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  for (const regra of REGRAS_PADRAO) {
    // Verifica se a regra já existe
    const existente = await db
      .select()
      .from(regrasIA)
      .where(
        and(
          eq(regrasIA.codigo, regra.codigo),
          estabelecimentoId
            ? eq(regrasIA.estabelecimentoId, estabelecimentoId)
            : isNull(regrasIA.estabelecimentoId)
        )
      )
      .limit(1);

    if (existente.length === 0) {
      await db.insert(regrasIA).values({
        ...regra,
        estabelecimentoId: estabelecimentoId || null,
      });
    }
  }
}

/**
 * Lista todas as regras de IA de um estabelecimento
 */
export async function getRegrasIA(estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Inicializa regras padrão se necessário
  await inicializarRegrasPadrao(estabelecimentoId);

  const conditions = [];

  if (estabelecimentoId) {
    // Busca regras do estabelecimento ou regras globais
    conditions.push(
      or(
        eq(regrasIA.estabelecimentoId, estabelecimentoId),
        isNull(regrasIA.estabelecimentoId)
      )
    );
  }

  const result = await db
    .select()
    .from(regrasIA)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(regrasIA.prioridade, regrasIA.nome);

  return result;
}

/**
 * Busca uma regra de IA por ID
 */
export async function getRegraIAById(id: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select()
    .from(regrasIA)
    .where(eq(regrasIA.id, id))
    .limit(1);

  return result[0] || null;
}

/**
 * Busca uma regra de IA por código
 */
export async function getRegraIAPorCodigo(codigo: string, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  let whereCondition;

  if (estabelecimentoId) {
    whereCondition = and(
      eq(regrasIA.codigo, codigo),
      or(
        eq(regrasIA.estabelecimentoId, estabelecimentoId),
        isNull(regrasIA.estabelecimentoId)
      )
    );
  } else {
    whereCondition = eq(regrasIA.codigo, codigo);
  }

  // Prioriza regra do estabelecimento sobre a global
  const result = await db
    .select()
    .from(regrasIA)
    .where(whereCondition)
    .orderBy(desc(regrasIA.estabelecimentoId)) // Estabelecimento específico primeiro
    .limit(1);

  return result[0] || null;
}

/**
 * Cria uma nova regra de IA
 */
export async function createRegraIA(data: InsertRegraIA) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db.insert(regrasIA).values(data);
  return { id: Number(result[0].insertId) };
}

/**
 * Atualiza uma regra de IA existente
 */
export async function updateRegraIA(id: number, data: Partial<InsertRegraIA>) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(regrasIA).set(data).where(eq(regrasIA.id, id));
  return { success: true };
}

/**
 * Exclui uma regra de IA
 */
export async function deleteRegraIA(id: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.delete(regrasIA).where(eq(regrasIA.id, id));
  return { success: true };
}

/**
 * Ativa ou desativa uma regra de IA
 */
export async function toggleRegraIA(id: number, ativo: 'sim' | 'nao') {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(regrasIA).set({ ativo }).where(eq(regrasIA.id, id));
  return { success: true };
}

/**
 * Restaura uma regra para os valores padrão
 */
export async function restaurarRegraPadrao(codigo: string, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const regraPadrao = REGRAS_PADRAO.find(r => r.codigo === codigo);
  if (!regraPadrao) {
    throw new Error(`Regra padrão não encontrada: ${codigo}`);
  }

  // Busca a regra existente
  const conditions = [eq(regrasIA.codigo, codigo)];
  if (estabelecimentoId) {
    conditions.push(eq(regrasIA.estabelecimentoId, estabelecimentoId));
  } else {
    conditions.push(isNull(regrasIA.estabelecimentoId));
  }

  const existente = await db
    .select()
    .from(regrasIA)
    .where(and(...conditions))
    .limit(1);

  if (existente.length > 0) {
    // Atualiza para valores padrão
    await db.update(regrasIA).set({
      nome: regraPadrao.nome,
      descricao: regraPadrao.descricao,
      tipoAlerta: regraPadrao.tipoAlerta,
      parametros: regraPadrao.parametros,
      prioridade: regraPadrao.prioridade,
      ativo: 'sim',
    }).where(eq(regrasIA.id, existente[0].id));
  } else {
    // Cria a regra
    await db.insert(regrasIA).values({
      ...regraPadrao,
      estabelecimentoId: estabelecimentoId || null,
    });
  }

  return { success: true };
}

/**
 * Obtém os parâmetros de uma regra específica para uso nas análises
 */
export async function getParametrosRegra(codigo: string, estabelecimentoId?: number) {
  const regra = await getRegraIAPorCodigo(codigo, estabelecimentoId);

  if (!regra || regra.ativo !== 'sim') {
    return null;
  }

  return {
    ...regra.parametros,
    tipoAlerta: regra.tipoAlerta,
  };
}


// ==========================================
// IMPORTAÇÃO DE DADOS DO TASY
// ==========================================

/**
 * Cria um novo registro de importação do Tasy
 */
export async function createImportacaoTasy(data: InsertImportacaoTasy) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db.insert(importacoesTasy).values(data);
  return { id: Number(result[0].insertId) };
}

/**
 * Atualiza o status e estatísticas de uma importação
 */
export async function updateImportacaoTasy(id: number, data: Partial<InsertImportacaoTasy>) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(importacoesTasy).set(data).where(eq(importacoesTasy.id, id));
  return { success: true };
}

/**
 * Busca uma importação por ID
 */
export async function getImportacaoTasyById(id: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select()
    .from(importacoesTasy)
    .where(eq(importacoesTasy.id, id))
    .limit(1);

  return result[0] || null;
}

/**
 * Lista todas as importações de um estabelecimento
 */
export async function getImportacoesTasy(estabelecimentoId: number, limite: number = 50) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select()
    .from(importacoesTasy)
    .where(eq(importacoesTasy.estabelecimentoId, estabelecimentoId))
    .orderBy(desc(importacoesTasy.createdAt))
    .limit(limite);

  return result;
}

/**
 * Verifica se um registro do Tasy já existe no banco
 * Usa atendimento + sequencia como chave única
 */
export async function verificarRegistroTasyExiste(
  estabelecimentoId: number,
  atendimento: string,
  sequencia: string | null
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions = [
    eq(dadosTasy.estabelecimentoId, estabelecimentoId),
    eq(dadosTasy.atendimento, atendimento),
  ];

  if (sequencia) {
    conditions.push(eq(dadosTasy.sequencia, sequencia));
  }

  const result = await db
    .select({ id: dadosTasy.id })
    .from(dadosTasy)
    .where(and(...conditions))
    .limit(1);

  return result.length > 0;
}

/**
 * Insere um lote de registros do Tasy com ALTA PERFORMANCE
 * Usa bulk insert e verificação de duplicatas em lote
 * Retorna quantidade de registros inseridos e ignorados
 */
export async function insertDadosTasyBatch(
  registros: InsertDadoTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; ignorados: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, ignorados: 0, erros: 0 };
  }

  let inseridos = 0;
  let ignorados = 0;
  let erros = 0;

  // OTIMIZAÇÃO 1: Buscar todos os atendimentos existentes de uma vez
  // Cria chaves únicas para verificar duplicatas
  const chavesParaVerificar = registros.map(r => `${r.atendimento}|${r.sequencia || ''}`);
  const chavesSet = new Set(chavesParaVerificar);
  const chavesUnicas: string[] = [];
  chavesSet.forEach(c => chavesUnicas.push(c));

  // Busca atendimentos existentes em lotes de 1000
  const atendimentosExistentes = new Set<string>();
  const BATCH_VERIFICACAO = 1000;

  for (let i = 0; i < chavesUnicas.length; i += BATCH_VERIFICACAO) {
    const loteChaves = chavesUnicas.slice(i, i + BATCH_VERIFICACAO);
    const atendimentosLote = loteChaves.map(c => c.split('|')[0]);

    try {
      const existentes = await db
        .select({
          atendimento: dadosTasy.atendimento,
          sequencia: dadosTasy.sequencia
        })
        .from(dadosTasy)
        .where(and(
          eq(dadosTasy.estabelecimentoId, estabelecimentoId),
          inArray(dadosTasy.atendimento, atendimentosLote)
        ));

      for (const e of existentes) {
        atendimentosExistentes.add(`${e.atendimento}|${e.sequencia || ''}`);
      }
    } catch (error) {
      console.error('Erro ao verificar duplicatas:', error);
    }
  }

  // OTIMIZAÇÃO 2: Filtrar registros novos (não duplicados)
  const registrosNovos = registros.filter(r => {
    const chave = `${r.atendimento}|${r.sequencia || ''}`;
    if (atendimentosExistentes.has(chave)) {
      ignorados++;
      return false;
    }
    return true;
  });

  // OTIMIZAÇÃO 3: Inserir em lotes grandes (1000 registros por vez)
  const BATCH_INSERT = 1000;

  for (let i = 0; i < registrosNovos.length; i += BATCH_INSERT) {
    const batch = registrosNovos.slice(i, i + BATCH_INSERT);

    try {
      // Bulk insert - insere todos de uma vez
      await db.insert(dadosTasy).values(batch);
      inseridos += batch.length;
    } catch (error: any) {
      // Se falhar o bulk insert, tenta inserir um por um para identificar o problema
      console.error('Erro no bulk insert, tentando individualmente:', error.message);

      for (const registro of batch) {
        try {
          await db.insert(dadosTasy).values(registro);
          inseridos++;
        } catch (err: any) {
          // Ignora erro de duplicata (pode acontecer em caso de race condition)
          if (err.code === 'ER_DUP_ENTRY' || err.message?.includes('Duplicate')) {
            ignorados++;
          } else {
            console.error('Erro ao inserir registro:', err.message);
            erros++;
          }
        }
      }
    }
  }

  return { inseridos, ignorados, erros };
}

/**
 * Busca dados do Tasy por estabelecimento com filtros
 */
export async function getDadosTasy(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    tipo?: 'MATERIAL' | 'HONORARIO';
    atendimento?: string;
    guia?: string;
    limite?: number;
    offset?: number;
  }
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions = [eq(dadosTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(sql`${dadosTasy.dataFaturado} >= ${filtros.dataInicio}`);
  }
  if (filtros?.dataFim) {
    conditions.push(sql`${dadosTasy.dataFaturado} <= ${filtros.dataFim}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${dadosTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.tipo) {
    conditions.push(eq(dadosTasy.tipo, filtros.tipo));
  }
  if (filtros?.atendimento) {
    conditions.push(eq(dadosTasy.atendimento, filtros.atendimento));
  }
  if (filtros?.guia) {
    conditions.push(sql`${dadosTasy.guia} LIKE ${`%${filtros.guia}%`}`);
  }

  const limite = filtros?.limite || 100;
  const offset = filtros?.offset || 0;

  const result = await db
    .select()
    .from(dadosTasy)
    .where(and(...conditions))
    .orderBy(desc(dadosTasy.dataFaturado))
    .limit(limite)
    .offset(offset);

  return result;
}

/**
 * Conta total de registros do Tasy com filtros
 */
export async function countDadosTasy(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    tipo?: 'MATERIAL' | 'HONORARIO';
  }
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions = [eq(dadosTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(sql`${dadosTasy.dataFaturado} >= ${filtros.dataInicio}`);
  }
  if (filtros?.dataFim) {
    conditions.push(sql`${dadosTasy.dataFaturado} <= ${filtros.dataFim}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${dadosTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.tipo) {
    conditions.push(eq(dadosTasy.tipo, filtros.tipo));
  }

  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(dadosTasy)
    .where(and(...conditions));

  return result[0]?.count || 0;
}

/**
 * Busca estatísticas dos dados do Tasy por estabelecimento
 */
export async function getEstatisticasTasy(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const stats = await db
    .select({
      totalRegistros: sql<number>`COUNT(*)`,
      totalMateriais: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'MATERIAL' THEN 1 ELSE 0 END)`,
      totalHonorarios: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'HONORARIO' THEN 1 ELSE 0 END)`,
      valorTotalMateriais: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'MATERIAL' THEN CAST(${dadosTasy.valorTotal} AS DECIMAL(12,2)) ELSE 0 END)`,
      valorTotalHonorarios: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'HONORARIO' THEN CAST(${dadosTasy.valorTotal} AS DECIMAL(12,2)) ELSE 0 END)`,
      dataMinima: sql<Date>`MIN(${dadosTasy.dataFaturado})`,
      dataMaxima: sql<Date>`MAX(${dadosTasy.dataFaturado})`,
      totalConvenios: sql<number>`COUNT(DISTINCT ${dadosTasy.convenio})`,
      totalAtendimentos: sql<number>`COUNT(DISTINCT ${dadosTasy.atendimento})`,
    })
    .from(dadosTasy)
    .where(eq(dadosTasy.estabelecimentoId, estabelecimentoId));

  return stats[0];
}

/**
 * Busca dados do Tasy agrupados por convênio
 */
export async function getDadosTasyPorConvenio(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select({
      convenio: dadosTasy.convenio,
      totalRegistros: sql<number>`COUNT(*)`,
      totalMateriais: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'MATERIAL' THEN 1 ELSE 0 END)`,
      totalHonorarios: sql<number>`SUM(CASE WHEN ${dadosTasy.tipo} = 'HONORARIO' THEN 1 ELSE 0 END)`,
      valorTotal: sql<number>`SUM(CAST(${dadosTasy.valorTotal} AS DECIMAL(12,2)))`,
    })
    .from(dadosTasy)
    .where(eq(dadosTasy.estabelecimentoId, estabelecimentoId))
    .groupBy(dadosTasy.convenio)
    .orderBy(desc(sql`SUM(CAST(${dadosTasy.valorTotal} AS DECIMAL(12,2)))`));

  return result;
}

/**
 * Exclui todos os dados de uma importação específica
 */
export async function deleteDadosTasyPorImportacao(importacaoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.delete(dadosTasy).where(eq(dadosTasy.importacaoId, importacaoId));
  return { success: true };
}

/**
 * Exclui uma importação e seus dados
 */
export async function deleteImportacaoTasy(id: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Primeiro exclui os dados
  await deleteDadosTasyPorImportacao(id);

  // Depois exclui o registro de importação
  await db.delete(importacoesTasy).where(eq(importacoesTasy.id, id));

  return { success: true };
}


// ============ API KEYS ============

import * as crypto from 'crypto';

/**
 * Gera uma nova chave de API
 */
export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const key = `sk_live_${crypto.randomBytes(32).toString('hex')}`;
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const prefix = key.substring(0, 15);
  return { key, hash, prefix };
}

/**
 * Cria uma nova chave de API
 */
export async function createApiKey(data: {
  userId: number;
  nome: string;
  estabelecimentosPermitidos?: number[] | null;
  permissoes?: string[] | null;
  expiraEm?: Date | null;
}): Promise<{ id: number; key: string }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const { key, hash, prefix } = generateApiKey();

  const result = await db.insert(apiKeys).values({
    userId: data.userId,
    nome: data.nome,
    keyHash: hash,
    keyPrefix: prefix,
    estabelecimentosPermitidos: data.estabelecimentosPermitidos || null,
    permissoes: data.permissoes || null,
    expiraEm: data.expiraEm || null,
    ativo: 'sim',
  });

  return { id: Number(result[0].insertId), key };
}

/**
 * Valida uma chave de API e retorna os dados do usuário se válida
 */
export async function validarApiKey(
  key: string,
  estabelecimentoId?: number
): Promise<{ userId: number; apiKeyId: number } | null> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Calcula o hash da chave
  const hash = crypto.createHash('sha256').update(key).digest('hex');

  // Busca a chave
  const result = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.keyHash, hash),
        eq(apiKeys.ativo, 'sim')
      )
    )
    .limit(1);

  if (result.length === 0) {
    return null;
  }

  const apiKey = result[0];

  // Verifica se expirou
  if (apiKey.expiraEm && new Date(apiKey.expiraEm) < new Date()) {
    return null;
  }

  // Verifica se tem permissão para o estabelecimento
  if (estabelecimentoId && apiKey.estabelecimentosPermitidos) {
    const permitidos = apiKey.estabelecimentosPermitidos as number[];
    if (!permitidos.includes(estabelecimentoId)) {
      return null;
    }
  }

  // Atualiza último uso
  await db.update(apiKeys).set({
    ultimoUso: new Date(),
    totalUsos: sql`${apiKeys.totalUsos} + 1`,
  }).where(eq(apiKeys.id, apiKey.id));

  return { userId: apiKey.userId, apiKeyId: apiKey.id };
}

/**
 * Lista as chaves de API de um usuário
 */
export async function getApiKeysByUser(userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select({
      id: apiKeys.id,
      nome: apiKeys.nome,
      keyPrefix: apiKeys.keyPrefix,
      estabelecimentosPermitidos: apiKeys.estabelecimentosPermitidos,
      permissoes: apiKeys.permissoes,
      ultimoUso: apiKeys.ultimoUso,
      totalUsos: apiKeys.totalUsos,
      expiraEm: apiKeys.expiraEm,
      ativo: apiKeys.ativo,
      createdAt: apiKeys.createdAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.userId, userId))
    .orderBy(desc(apiKeys.createdAt));

  return result;
}

/**
 * Revoga (desativa) uma chave de API
 */
export async function revogarApiKey(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(apiKeys).set({
    ativo: 'nao',
  }).where(
    and(
      eq(apiKeys.id, id),
      eq(apiKeys.userId, userId)
    )
  );

  return { success: true };
}

/**
 * Exclui uma chave de API
 */
export async function deleteApiKey(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.delete(apiKeys).where(
    and(
      eq(apiKeys.id, id),
      eq(apiKeys.userId, userId)
    )
  );

  return { success: true };
}


// ============ CONCILIAÇÃO TASY x XML ============

/**
 * Busca dados do Tasy para conciliação com XML
 * Agrupa por guia/atendimento para comparar com procedimentos do XML
 */
export async function getDadosTasyParaConciliacao(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    guia?: string;
    atendimento?: string;
  }
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions: any[] = [eq(dadosTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(sql`${dadosTasy.dataFaturado} >= ${filtros.dataInicio}`);
  }
  if (filtros?.dataFim) {
    conditions.push(sql`${dadosTasy.dataFaturado} <= ${filtros.dataFim}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${dadosTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.guia) {
    conditions.push(eq(dadosTasy.guia, filtros.guia));
  }
  if (filtros?.atendimento) {
    conditions.push(eq(dadosTasy.atendimento, filtros.atendimento));
  }

  const result = await db
    .select()
    .from(dadosTasy)
    .where(and(...conditions))
    .orderBy(dadosTasy.atendimento, dadosTasy.sequencia);

  return result;
}

/**
 * Compara dados do Tasy com procedimentos do XML
 * Retorna divergências encontradas
 */
export async function compararTasyComXML(
  estabelecimentoId: number,
  arquivoId: number
): Promise<{
  totalTasy: number;
  totalXML: number;
  coincidentes: number;
  apenasNoTasy: any[];
  apenasNoXML: any[];
  divergencias: any[];
}> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Busca procedimentos do XML
  const procedimentosXML = await db
    .select()
    .from(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, arquivoId));

  // Busca o arquivo para obter informações do convênio e período
  const arquivo = await db
    .select()
    .from(arquivos)
    .where(eq(arquivos.id, arquivoId))
    .limit(1);

  if (!arquivo[0]) {
    throw new Error('Arquivo não encontrado');
  }

  // Busca dados do Tasy para o mesmo período e convênio
  const dadosTasyResult = await getDadosTasyParaConciliacao(estabelecimentoId, {
    dataInicio: arquivo[0].dataReferencia || undefined,
    dataFim: arquivo[0].dataReferencia || undefined,
  });

  // Agrupa dados do Tasy por código
  const tasyPorCodigo = new Map<string, any[]>();
  for (const item of dadosTasyResult) {
    const codigo = item.codigo || item.codigoConvenio || '';
    if (!tasyPorCodigo.has(codigo)) {
      tasyPorCodigo.set(codigo, []);
    }
    tasyPorCodigo.get(codigo)!.push(item);
  }

  // Agrupa procedimentos do XML por código
  const xmlPorCodigo = new Map<string, any[]>();
  for (const proc of procedimentosXML) {
    const codigo = proc.codigoItem || '';
    if (!xmlPorCodigo.has(codigo)) {
      xmlPorCodigo.set(codigo, []);
    }
    xmlPorCodigo.get(codigo)!.push(proc);
  }

  // Encontra divergências
  const apenasNoTasy: any[] = [];
  const apenasNoXML: any[] = [];
  const divergencias: any[] = [];
  let coincidentes = 0;

  // Verifica itens do Tasy
  for (const [codigo, itensTasy] of Array.from(tasyPorCodigo.entries())) {
    const itensXML = xmlPorCodigo.get(codigo);

    if (!itensXML || itensXML.length === 0) {
      // Item existe no Tasy mas não no XML
      apenasNoTasy.push(...itensTasy.map(item => ({
        ...item,
        motivo: 'Item não encontrado no XML do convênio',
      })));
    } else {
      // Compara quantidades e valores
      const qtdTasy = itensTasy.reduce((sum, i) => sum + (parseFloat(i.quantidade) || 0), 0);
      const qtdXML = itensXML.reduce((sum, i) => sum + (parseFloat(i.quantidade) || 0), 0);
      const valorTasy = itensTasy.reduce((sum, i) => sum + (parseFloat(i.valorTotal) || 0), 0);
      const valorXML = itensXML.reduce((sum, i) => sum + (parseFloat(i.valorCobrado) || 0), 0);

      if (Math.abs(qtdTasy - qtdXML) > 0.01 || Math.abs(valorTasy - valorXML) > 0.01) {
        divergencias.push({
          codigo,
          descricao: itensTasy[0]?.descricao || itensXML[0]?.descricaoProcedimento,
          qtdTasy,
          qtdXML,
          valorTasy,
          valorXML,
          diferencaQtd: qtdTasy - qtdXML,
          diferencaValor: valorTasy - valorXML,
          itensTasy,
          itensXML,
        });
      } else {
        coincidentes++;
      }
    }
  }

  // Verifica itens do XML que não estão no Tasy
  for (const [codigo, itensXML] of Array.from(xmlPorCodigo.entries())) {
    if (!tasyPorCodigo.has(codigo)) {
      apenasNoXML.push(...itensXML.map((item: any) => ({
        ...item,
        motivo: 'Item não encontrado nos dados do Tasy',
      })));
    }
  }

  return {
    totalTasy: dadosTasyResult.length,
    totalXML: procedimentosXML.length,
    coincidentes,
    apenasNoTasy,
    apenasNoXML,
    divergencias,
  };
}

/**
 * Busca resumo de conciliação Tasy por convênio (dados do Tasy + arquivos XML)
 */
export async function getResumoConciliacaoTasyData(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Busca total de dados do Tasy por convênio
  const dadosTasyPorConvenio = await db
    .select({
      convenio: dadosTasy.convenio,
      totalRegistros: sql<number>`COUNT(*)`,
      totalValor: sql<number>`SUM(CAST(${dadosTasy.valorTotal} AS DECIMAL(12,2)))`,
      processados: sql<number>`SUM(CASE WHEN ${dadosTasy.processado} = 'sim' THEN 1 ELSE 0 END)`,
      pendentes: sql<number>`SUM(CASE WHEN ${dadosTasy.processado} = 'nao' THEN 1 ELSE 0 END)`,
    })
    .from(dadosTasy)
    .where(eq(dadosTasy.estabelecimentoId, estabelecimentoId))
    .groupBy(dadosTasy.convenio);

  // Busca total de arquivos XML por convênio
  const arquivosPorConvenio = await db
    .select({
      convenioId: arquivos.convenioId,
      totalArquivos: sql<number>`COUNT(*)`,
      totalItens: sql<number>`SUM(COALESCE(${arquivos.totalItens}, 0))`,
    })
    .from(arquivos)
    .where(eq(arquivos.estabelecimentoId, estabelecimentoId))
    .groupBy(arquivos.convenioId);

  // Busca nomes dos convênios
  const listaConvenios = await db.select().from(convenios);
  const conveniosMap = new Map(listaConvenios.map(c => [c.id, c.nome]));

  return {
    dadosTasy: dadosTasyPorConvenio,
    arquivosXML: arquivosPorConvenio.map(a => ({
      ...a,
      convenioNome: conveniosMap.get(a.convenioId) || 'Desconhecido',
    })),
  };
}

/**
 * Marca dados do Tasy como processados (vinculados a um procedimento)
 */
export async function marcarDadosTasyProcessados(
  ids: number[],
  procedimentoId: number
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(dadosTasy).set({
    processado: 'sim',
    procedimentoId,
  }).where(inArray(dadosTasy.id, ids));

  return { success: true };
}


// ============ REGRAS DE NEGÓCIO PARA DADOS DO TASY ============

/**
 * Valida dados do Tasy contra as regras de negócio configuradas
 * Retorna alertas de inconsistências encontradas
 */
export async function validarDadosTasyComRegras(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    atendimento?: string;
  }
): Promise<{
  totalAnalisados: number;
  totalAlertas: number;
  alertas: any[];
  resumoPorTipo: Record<string, number>;
}> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Busca dados do Tasy
  const dados = await getDadosTasyParaConciliacao(estabelecimentoId, filtros);

  // Busca regras de negócio ativas
  const regras = await db
    .select()
    .from(regrasNegocio)
    .where(
      and(
        eq(regrasNegocio.ativo, 'sim'),
        or(
          isNull(regrasNegocio.estabelecimentoId),
          eq(regrasNegocio.estabelecimentoId, estabelecimentoId)
        )
      )
    );

  // Busca itens das regras
  const regrasIds = regras.map(r => r.id);
  const itensRegras = regrasIds.length > 0
    ? await db
        .select()
        .from(itensRegraNegocio)
        .where(inArray(itensRegraNegocio.regraId, regrasIds))
    : [];

  // Agrupa itens por regra
  const itensPorRegra = new Map<number, any[]>();
  for (const item of itensRegras) {
    if (!itensPorRegra.has(item.regraId)) {
      itensPorRegra.set(item.regraId, []);
    }
    itensPorRegra.get(item.regraId)!.push(item);
  }

  // Agrupa dados por atendimento
  const dadosPorAtendimento = new Map<string, any[]>();
  for (const item of dados) {
    if (!dadosPorAtendimento.has(item.atendimento)) {
      dadosPorAtendimento.set(item.atendimento, []);
    }
    dadosPorAtendimento.get(item.atendimento)!.push(item);
  }

  const alertas: any[] = [];
  const resumoPorTipo: Record<string, number> = {};

  // Valida cada atendimento
  for (const [atendimento, itensAtendimento] of Array.from(dadosPorAtendimento.entries())) {
    const codigosAtendimento = new Set(itensAtendimento.map(i => i.codigo || i.codigoConvenio));

    // Verifica cada regra
    for (const regra of regras) {
      const itensRegra = itensPorRegra.get(regra.id) || [];

      // Verifica se o procedimento principal está no atendimento
      // Suporte a padrões combinados: "CODIGO_A + CODIGO_B"
      const codigosRegraCombo = (regra.codigoProcedimentoPrincipal || "").includes(" + ")
        ? regra.codigoProcedimentoPrincipal.split(" + ").map((c: string) => c.trim()).filter(Boolean)
        : [regra.codigoProcedimentoPrincipal];
      if (!codigosRegraCombo.every((c: string) => codigosAtendimento.has(c))) {
        continue;
      }

      // Aplica a regra
      for (const itemRegra of itensRegra) {
        const itemEncontrado = itensAtendimento.find(
          i => (i.codigo === itemRegra.codigoItem || i.codigoConvenio === itemRegra.codigoItem)
        );

        let alerta: any = null;

        switch (regra.tipoVerificacao) {
          case 'deve_conter':
            if (!itemEncontrado && itemRegra.obrigatorio === 'sim') {
              alerta = {
                tipo: 'item_faltante',
                severidade: 'alta',
                atendimento,
                paciente: itensAtendimento[0]?.paciente,
                convenio: itensAtendimento[0]?.convenio,
                regraId: regra.id,
                regraNome: regra.nome,
                procedimentoPrincipal: regra.codigoProcedimentoPrincipal,
                itemFaltante: itemRegra.codigoItem,
                descricaoItem: itemRegra.descricaoItem,
                mensagem: `Item obrigatório "${itemRegra.descricaoItem || itemRegra.codigoItem}" não encontrado para o procedimento "${regra.descricaoProcedimentoPrincipal || regra.codigoProcedimentoPrincipal}"`,
                acao: regra.acaoInconsistencia,
              };
            }
            break;

          case 'nao_deve_conter':
            if (itemEncontrado) {
              alerta = {
                tipo: 'item_nao_permitido',
                severidade: 'media',
                atendimento,
                paciente: itensAtendimento[0]?.paciente,
                convenio: itensAtendimento[0]?.convenio,
                regraId: regra.id,
                regraNome: regra.nome,
                procedimentoPrincipal: regra.codigoProcedimentoPrincipal,
                itemProibido: itemRegra.codigoItem,
                descricaoItem: itemRegra.descricaoItem,
                mensagem: `Item "${itemRegra.descricaoItem || itemRegra.codigoItem}" não deveria estar presente junto com "${regra.descricaoProcedimentoPrincipal || regra.codigoProcedimentoPrincipal}"`,
                acao: regra.acaoInconsistencia,
              };
            }
            break;

          case 'quantidade_minima':
            if (itemEncontrado) {
              const qtd = parseFloat(itemEncontrado.quantidade) || 0;
              if (qtd < (itemRegra.quantidadeMinima || 1)) {
                alerta = {
                  tipo: 'quantidade_insuficiente',
                  severidade: 'media',
                  atendimento,
                  paciente: itensAtendimento[0]?.paciente,
                  convenio: itensAtendimento[0]?.convenio,
                  regraId: regra.id,
                  regraNome: regra.nome,
                  procedimentoPrincipal: regra.codigoProcedimentoPrincipal,
                  item: itemRegra.codigoItem,
                  descricaoItem: itemRegra.descricaoItem,
                  quantidadeAtual: qtd,
                  quantidadeMinima: itemRegra.quantidadeMinima,
                  mensagem: `Quantidade de "${itemRegra.descricaoItem || itemRegra.codigoItem}" (${qtd}) está abaixo do mínimo esperado (${itemRegra.quantidadeMinima})`,
                  acao: regra.acaoInconsistencia,
                };
              }
            }
            break;

          case 'quantidade_maxima':
            if (itemEncontrado) {
              const qtd = parseFloat(itemEncontrado.quantidade) || 0;
              if (itemRegra.quantidadeMaxima && qtd > itemRegra.quantidadeMaxima) {
                alerta = {
                  tipo: 'quantidade_excessiva',
                  severidade: 'media',
                  atendimento,
                  paciente: itensAtendimento[0]?.paciente,
                  convenio: itensAtendimento[0]?.convenio,
                  regraId: regra.id,
                  regraNome: regra.nome,
                  procedimentoPrincipal: regra.codigoProcedimentoPrincipal,
                  item: itemRegra.codigoItem,
                  descricaoItem: itemRegra.descricaoItem,
                  quantidadeAtual: qtd,
                  quantidadeMaxima: itemRegra.quantidadeMaxima,
                  mensagem: `Quantidade de "${itemRegra.descricaoItem || itemRegra.codigoItem}" (${qtd}) excede o máximo permitido (${itemRegra.quantidadeMaxima})`,
                  acao: regra.acaoInconsistencia,
                };
              }
            }
            break;

          case 'pode_conter':
            // Valida valor se o item existir
            if (itemEncontrado && itemRegra.valorEsperado) {
              const valorAtual = parseFloat(itemEncontrado.valorTotal) || 0;
              const valorEsperado = parseFloat(itemRegra.valorEsperado as string) || 0;
              const tolerancia = parseFloat(itemRegra.toleranciaValor as string) || 0;

              if (Math.abs(valorAtual - valorEsperado) > tolerancia) {
                alerta = {
                  tipo: 'valor_divergente',
                  severidade: 'baixa',
                  atendimento,
                  paciente: itensAtendimento[0]?.paciente,
                  convenio: itensAtendimento[0]?.convenio,
                  regraId: regra.id,
                  regraNome: regra.nome,
                  procedimentoPrincipal: regra.codigoProcedimentoPrincipal,
                  item: itemRegra.codigoItem,
                  descricaoItem: itemRegra.descricaoItem,
                  valorAtual,
                  valorEsperado,
                  diferenca: valorAtual - valorEsperado,
                  mensagem: `Valor de "${itemRegra.descricaoItem || itemRegra.codigoItem}" (R$ ${valorAtual.toFixed(2)}) diverge do esperado (R$ ${valorEsperado.toFixed(2)})`,
                  acao: regra.acaoInconsistencia,
                };
              }
            }
            break;
        }

        if (alerta) {
          alertas.push(alerta);
          resumoPorTipo[alerta.tipo] = (resumoPorTipo[alerta.tipo] || 0) + 1;
        }
      }
    }
  }

  // Adiciona validações básicas (mesmo sem regras configuradas)
  for (const item of dados) {
    // Verifica valores zerados
    const valor = parseFloat(item.valorTotal as string || '0') || 0;
    if (valor === 0) {
      alertas.push({
        tipo: 'valor_zerado',
        severidade: 'alta',
        atendimento: item.atendimento,
        paciente: item.paciente,
        convenio: item.convenio,
        codigo: item.codigo,
        descricao: item.descricao,
        mensagem: `Item "${item.descricao || item.codigo}" com valor zerado`,
        acao: 'alerta',
      });
      resumoPorTipo['valor_zerado'] = (resumoPorTipo['valor_zerado'] || 0) + 1;
    }

    // Verifica quantidades negativas
    const qtd = parseFloat(item.quantidade as string || '0') || 0;
    if (qtd < 0) {
      alertas.push({
        tipo: 'quantidade_negativa',
        severidade: 'alta',
        atendimento: item.atendimento,
        paciente: item.paciente,
        convenio: item.convenio,
        codigo: item.codigo,
        descricao: item.descricao,
        quantidade: qtd,
        mensagem: `Item "${item.descricao || item.codigo}" com quantidade negativa (${qtd})`,
        acao: 'alerta',
      });
      resumoPorTipo['quantidade_negativa'] = (resumoPorTipo['quantidade_negativa'] || 0) + 1;
    }

    // Verifica honorários sem médico
    if (item.tipo === 'HONORARIO' && !item.medico) {
      alertas.push({
        tipo: 'honorario_sem_medico',
        severidade: 'media',
        atendimento: item.atendimento,
        paciente: item.paciente,
        convenio: item.convenio,
        codigo: item.codigo,
        descricao: item.descricao,
        mensagem: `Honorário "${item.descricao || item.codigo}" sem médico responsável`,
        acao: 'alerta',
      });
      resumoPorTipo['honorario_sem_medico'] = (resumoPorTipo['honorario_sem_medico'] || 0) + 1;
    }

    // Verifica itens sem código
    if (!item.codigo && !item.codigoConvenio) {
      alertas.push({
        tipo: 'item_sem_codigo',
        severidade: 'alta',
        atendimento: item.atendimento,
        paciente: item.paciente,
        convenio: item.convenio,
        descricao: item.descricao,
        mensagem: `Item "${item.descricao}" sem código`,
        acao: 'alerta',
      });
      resumoPorTipo['item_sem_codigo'] = (resumoPorTipo['item_sem_codigo'] || 0) + 1;
    }
  }

  return {
    totalAnalisados: dados.length,
    totalAlertas: alertas.length,
    alertas,
    resumoPorTipo,
  };
}

/**
 * Busca resumo de validação por convênio
 */
export async function getResumoValidacaoTasyPorConvenio(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Busca dados agrupados por convênio
  const dadosPorConvenio = await getDadosTasyPorConvenio(estabelecimentoId);

  // Para cada convênio, executa validação
  const resultados = [];
  for (const conv of dadosPorConvenio) {
    if (!conv.convenio) continue;

    const validacao = await validarDadosTasyComRegras(estabelecimentoId, {
      convenio: conv.convenio,
    });

    resultados.push({
      convenio: conv.convenio,
      totalRegistros: conv.totalRegistros,
      valorTotal: conv.valorTotal,
      totalAlertas: validacao.totalAlertas,
      resumoPorTipo: validacao.resumoPorTipo,
    });
  }

  return resultados;
}


// ============ DASHBOARDS SALVOS ============

/**
 * Salva um dashboard personalizado
 */
export async function salvarDashboard(
  userId: number,
  estabelecimentoId: number,
  dados: {
    nome: string;
    descricao?: string;
    configuracao: {
      tipoGrafico: string;
      agrupamento: string;
      colunasSelecionadas: string[];
      filtros: {
        mes?: number;
        ano?: number;
        convenio?: string;
        tipo?: string;
        setor?: string;
      };
    };
    comparativoAtivo?: boolean;
    periodo1Mes?: number;
    periodo1Ano?: number;
    periodo2Mes?: number;
    periodo2Ano?: number;
  }
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db.insert(dashboardsSalvos).values({
    userId,
    estabelecimentoId,
    nome: dados.nome,
    descricao: dados.descricao || null,
    configuracao: JSON.stringify(dados.configuracao),
    comparativoAtivo: dados.comparativoAtivo ? 'sim' : 'nao',
    periodo1Mes: dados.periodo1Mes || null,
    periodo1Ano: dados.periodo1Ano || null,
    periodo2Mes: dados.periodo2Mes || null,
    periodo2Ano: dados.periodo2Ano || null,
  });

  return { id: result[0].insertId };
}

/**
 * Atualiza um dashboard existente
 */
export async function atualizarDashboard(
  dashboardId: number,
  userId: number,
  dados: {
    nome?: string;
    descricao?: string;
    configuracao?: any;
    comparativoAtivo?: boolean;
    periodo1Mes?: number;
    periodo1Ano?: number;
    periodo2Mes?: number;
    periodo2Ano?: number;
    favorito?: boolean;
  }
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const updateData: any = {};

  if (dados.nome !== undefined) updateData.nome = dados.nome;
  if (dados.descricao !== undefined) updateData.descricao = dados.descricao;
  if (dados.configuracao !== undefined) updateData.configuracao = JSON.stringify(dados.configuracao);
  if (dados.comparativoAtivo !== undefined) updateData.comparativoAtivo = dados.comparativoAtivo ? 'sim' : 'nao';
  if (dados.periodo1Mes !== undefined) updateData.periodo1Mes = dados.periodo1Mes;
  if (dados.periodo1Ano !== undefined) updateData.periodo1Ano = dados.periodo1Ano;
  if (dados.periodo2Mes !== undefined) updateData.periodo2Mes = dados.periodo2Mes;
  if (dados.periodo2Ano !== undefined) updateData.periodo2Ano = dados.periodo2Ano;
  if (dados.favorito !== undefined) updateData.favorito = dados.favorito ? 'sim' : 'nao';

  await db
    .update(dashboardsSalvos)
    .set(updateData)
    .where(and(
      eq(dashboardsSalvos.id, dashboardId),
      eq(dashboardsSalvos.userId, userId)
    ));

  return { success: true };
}

/**
 * Lista dashboards salvos do usuário
 */
export async function listarDashboardsSalvos(
  userId: number,
  estabelecimentoId: number
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select()
    .from(dashboardsSalvos)
    .where(and(
      eq(dashboardsSalvos.userId, userId),
      eq(dashboardsSalvos.estabelecimentoId, estabelecimentoId)
    ))
    .orderBy(desc(dashboardsSalvos.favorito), desc(dashboardsSalvos.ultimoAcesso));

  return result.map(d => ({
    ...d,
    configuracao: JSON.parse(d.configuracao || '{}'),
    comparativoAtivo: d.comparativoAtivo === 'sim',
    favorito: d.favorito === 'sim',
  }));
}

/**
 * Busca um dashboard por ID
 */
export async function getDashboardPorId(dashboardId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db
    .select()
    .from(dashboardsSalvos)
    .where(and(
      eq(dashboardsSalvos.id, dashboardId),
      eq(dashboardsSalvos.userId, userId)
    ))
    .limit(1);

  if (!result[0]) return null;

  // Atualiza último acesso
  await db
    .update(dashboardsSalvos)
    .set({ ultimoAcesso: new Date() })
    .where(eq(dashboardsSalvos.id, dashboardId));

  return {
    ...result[0],
    configuracao: JSON.parse(result[0].configuracao || '{}'),
    comparativoAtivo: result[0].comparativoAtivo === 'sim',
    favorito: result[0].favorito === 'sim',
  };
}

/**
 * Exclui um dashboard
 */
export async function excluirDashboard(dashboardId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db
    .delete(dashboardsSalvos)
    .where(and(
      eq(dashboardsSalvos.id, dashboardId),
      eq(dashboardsSalvos.userId, userId)
    ));

  return { success: true };
}

/**
 * Busca dados do Tasy para comparativo entre dois períodos
 */
export async function getDadosTasyComparativo(
  estabelecimentoId: number,
  periodo1: { mes: number; ano: number },
  periodo2: { mes: number; ano: number },
  agrupamento: string = 'convenio'
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Função auxiliar para buscar dados de um período
  const buscarPeriodo = async (mes: number, ano: number) => {
    const dataInicio = new Date(ano, mes - 1, 1);
    const dataFim = new Date(ano, mes, 0); // Último dia do mês

    const dados = await db
      .select()
      .from(dadosTasy)
      .where(and(
        eq(dadosTasy.estabelecimentoId, estabelecimentoId),
        sql`${dadosTasy.dataFaturado} >= ${dataInicio}`,
        sql`${dadosTasy.dataFaturado} <= ${dataFim}`
      ));

    // Agrupa os dados conforme solicitado
    const agrupado = new Map<string, { quantidade: number; valorTotal: number; registros: number }>();

    for (const item of dados) {
      let chave = '';
      switch (agrupamento) {
        case 'convenio':
          chave = item.convenio || 'Sem Convênio';
          break;
        case 'setor':
          chave = item.setor || 'Sem Setor';
          break;
        case 'medico':
          chave = item.medico || 'Sem Médico';
          break;
        case 'tipo':
          chave = item.tipo || 'Sem Tipo';
          break;
        default:
          chave = item.convenio || 'Sem Convênio';
      }

      if (!agrupado.has(chave)) {
        agrupado.set(chave, { quantidade: 0, valorTotal: 0, registros: 0 });
      }

      const atual = agrupado.get(chave)!;
      atual.quantidade += parseFloat(item.quantidade as string || '0') || 0;
      atual.valorTotal += parseFloat(item.valorTotal as string || '0') || 0;
      atual.registros += 1;
    }

    return Array.from(agrupado.entries()).map(([chave, valores]) => ({
      chave,
      ...valores,
    }));
  };

  const dadosPeriodo1 = await buscarPeriodo(periodo1.mes, periodo1.ano);
  const dadosPeriodo2 = await buscarPeriodo(periodo2.mes, periodo2.ano);

  // Combina os dados para comparação
  const todasChaves = new Set([
    ...dadosPeriodo1.map(d => d.chave),
    ...dadosPeriodo2.map(d => d.chave),
  ]);

  const comparativo = Array.from(todasChaves).map(chave => {
    const p1 = dadosPeriodo1.find(d => d.chave === chave) || { quantidade: 0, valorTotal: 0, registros: 0 };
    const p2 = dadosPeriodo2.find(d => d.chave === chave) || { quantidade: 0, valorTotal: 0, registros: 0 };

    const diferencaValor = p2.valorTotal - p1.valorTotal;
    const variacaoPercentual = p1.valorTotal > 0
      ? ((p2.valorTotal - p1.valorTotal) / p1.valorTotal) * 100
      : (p2.valorTotal > 0 ? 100 : 0);

    return {
      chave,
      periodo1: {
        mes: periodo1.mes,
        ano: periodo1.ano,
        quantidade: p1.quantidade,
        valorTotal: p1.valorTotal,
        registros: p1.registros,
      },
      periodo2: {
        mes: periodo2.mes,
        ano: periodo2.ano,
        quantidade: p2.quantidade,
        valorTotal: p2.valorTotal,
        registros: p2.registros,
      },
      diferencaValor,
      variacaoPercentual,
    };
  });

  // Ordena por valor total do período 2 (mais recente)
  comparativo.sort((a, b) => b.periodo2.valorTotal - a.periodo2.valorTotal);

  return {
    periodo1: { mes: periodo1.mes, ano: periodo1.ano },
    periodo2: { mes: periodo2.mes, ano: periodo2.ano },
    agrupamento,
    dados: comparativo,
    totais: {
      periodo1: {
        valorTotal: dadosPeriodo1.reduce((sum, d) => sum + d.valorTotal, 0),
        registros: dadosPeriodo1.reduce((sum, d) => sum + d.registros, 0),
      },
      periodo2: {
        valorTotal: dadosPeriodo2.reduce((sum, d) => sum + d.valorTotal, 0),
        registros: dadosPeriodo2.reduce((sum, d) => sum + d.registros, 0),
      },
    },
  };
}


// ============ ALERTAS DE VARIAÇÃO ============

/**
 * Criar alerta de variação
 */
export async function criarAlertaVariacao(data: InsertAlertaVariacao) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const result = await db.insert(alertasVariacao).values(data);
  return result[0].insertId;
}

/**
 * Listar alertas de variação do usuário
 */
export async function listarAlertasVariacao(userId: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions = [eq(alertasVariacao.userId, userId)];
  if (estabelecimentoId) {
    conditions.push(eq(alertasVariacao.estabelecimentoId, estabelecimentoId));
  }

  return db.select().from(alertasVariacao).where(and(...conditions)).orderBy(desc(alertasVariacao.createdAt));
}

/**
 * Atualizar alerta de variação
 */
export async function atualizarAlertaVariacao(id: number, userId: number, data: Partial<InsertAlertaVariacao>) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(alertasVariacao)
    .set({ ...data, updatedAt: new Date() })
    .where(and(eq(alertasVariacao.id, id), eq(alertasVariacao.userId, userId)));

  return true;
}

/**
 * Excluir alerta de variação
 */
export async function excluirAlertaVariacao(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.delete(alertasVariacao).where(and(eq(alertasVariacao.id, id), eq(alertasVariacao.userId, userId)));
  return true;
}

/**
 * Verificar alertas de variação e gerar histórico
 */
export async function verificarAlertasVariacao(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Buscar alertas ativos do estabelecimento
  const alertas = await db.select().from(alertasVariacao)
    .where(and(
      eq(alertasVariacao.estabelecimentoId, estabelecimentoId),
      eq(alertasVariacao.ativo, 'sim')
    ));

  const alertasDisparados: any[] = [];
  const hoje = new Date();
  const mesAtual = hoje.getMonth() + 1;
  const anoAtual = hoje.getFullYear();
  const mesAnterior = mesAtual === 1 ? 12 : mesAtual - 1;
  const anoAnterior = mesAtual === 1 ? anoAtual - 1 : anoAtual;

  for (const alerta of alertas) {
    // Buscar dados comparativos
    const comparativo = await getDadosTasyComparativo(
      estabelecimentoId,
      { mes: mesAnterior, ano: anoAnterior },
      { mes: mesAtual, ano: anoAtual },
      alerta.agrupamento || 'convenio'
    );

    // Verificar variação total
    const valorAnterior = comparativo.totais.periodo1.valorTotal;
    const valorAtual = comparativo.totais.periodo2.valorTotal;
    const variacao = valorAnterior > 0
      ? ((valorAtual - valorAnterior) / valorAnterior) * 100
      : 0;

    let disparar = false;
    if (alerta.tipoAlerta === 'queda' && variacao < -alerta.percentualLimite) {
      disparar = true;
    } else if (alerta.tipoAlerta === 'aumento' && variacao > alerta.percentualLimite) {
      disparar = true;
    } else if (alerta.tipoAlerta === 'ambos' && Math.abs(variacao) > alerta.percentualLimite) {
      disparar = true;
    }

    if (disparar) {
      // Registrar no histórico
      await db.insert(historicoAlertasVariacao).values({
        alertaId: alerta.id,
        estabelecimentoId,
        periodoAnterior: `${anoAnterior}-${String(mesAnterior).padStart(2, '0')}`,
        periodoAtual: `${anoAtual}-${String(mesAtual).padStart(2, '0')}`,
        valorAnterior: String(valorAnterior),
        valorAtual: String(valorAtual),
        percentualVariacao: String(variacao.toFixed(2)),
        detalhes: JSON.stringify({
          agrupamento: alerta.agrupamento,
          metrica: alerta.metrica,
          dadosDetalhados: comparativo.dados.slice(0, 10), // Top 10
        }),
      });

      alertasDisparados.push({
        alerta,
        variacao,
        valorAnterior,
        valorAtual,
      });
    }

    // Atualizar última verificação
    await db.update(alertasVariacao)
      .set({ ultimaVerificacao: new Date() })
      .where(eq(alertasVariacao.id, alerta.id));
  }

  return alertasDisparados;
}

/**
 * Listar histórico de alertas disparados
 */
export async function listarHistoricoAlertasVariacao(
  estabelecimentoId: number,
  limite: number = 50,
  apenasNaoVisualizados: boolean = false
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const conditions = [eq(historicoAlertasVariacao.estabelecimentoId, estabelecimentoId)];
  if (apenasNaoVisualizados) {
    conditions.push(eq(historicoAlertasVariacao.visualizado, 'nao'));
  }

  return db.select().from(historicoAlertasVariacao)
    .where(and(...conditions))
    .orderBy(desc(historicoAlertasVariacao.createdAt))
    .limit(limite);
}

/**
 * Marcar alerta como visualizado
 */
export async function marcarAlertaVisualizado(id: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  await db.update(historicoAlertasVariacao)
    .set({ visualizado: 'sim' })
    .where(eq(historicoAlertasVariacao.id, id));

  return true;
}

// ============ COMPARTILHAMENTO DE DASHBOARDS ============

/**
 * Compartilhar dashboard com outro usuário
 */
export async function compartilharDashboard(
  dashboardId: number,
  compartilhadoPorId: number,
  compartilhadoComId: number,
  permissao: 'visualizar' | 'editar' = 'visualizar'
) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Verificar se o dashboard pertence ao usuário
  const dashboard = await db.select().from(dashboardsSalvos)
    .where(and(
      eq(dashboardsSalvos.id, dashboardId),
      eq(dashboardsSalvos.userId, compartilhadoPorId)
    ))
    .limit(1);

  if (dashboard.length === 0) {
    throw new Error('Dashboard não encontrado ou você não tem permissão');
  }

  // Verificar se já existe compartilhamento
  const existente = await db.select().from(compartilhamentosDashboard)
    .where(and(
      eq(compartilhamentosDashboard.dashboardId, dashboardId),
      eq(compartilhamentosDashboard.compartilhadoComId, compartilhadoComId)
    ))
    .limit(1);

  if (existente.length > 0) {
    // Atualizar permissão
    await db.update(compartilhamentosDashboard)
      .set({ permissao })
      .where(eq(compartilhamentosDashboard.id, existente[0].id));
    return existente[0].id;
  }

  // Criar novo compartilhamento
  const result = await db.insert(compartilhamentosDashboard).values({
    dashboardId,
    compartilhadoPorId,
    compartilhadoComId,
    permissao,
  });

  return result[0].insertId;
}

/**
 * Listar dashboards compartilhados comigo
 */
export async function listarDashboardsCompartilhadosComigo(userId: number, estabelecimentoId?: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const compartilhamentos = await db.select({
    compartilhamento: compartilhamentosDashboard,
    dashboard: dashboardsSalvos,
  })
    .from(compartilhamentosDashboard)
    .innerJoin(dashboardsSalvos, eq(compartilhamentosDashboard.dashboardId, dashboardsSalvos.id))
    .where(eq(compartilhamentosDashboard.compartilhadoComId, userId));

  // Filtrar por estabelecimento se necessário
  if (estabelecimentoId) {
    return compartilhamentos.filter(c => c.dashboard.estabelecimentoId === estabelecimentoId);
  }

  return compartilhamentos;
}

/**
 * Listar usuários com quem compartilhei um dashboard
 */
export async function listarCompartilhamentosDashboard(dashboardId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Verificar se o dashboard pertence ao usuário
  const dashboard = await db.select().from(dashboardsSalvos)
    .where(and(
      eq(dashboardsSalvos.id, dashboardId),
      eq(dashboardsSalvos.userId, userId)
    ))
    .limit(1);

  if (dashboard.length === 0) {
    throw new Error('Dashboard não encontrado ou você não tem permissão');
  }

  const compartilhamentos = await db.select({
    compartilhamento: compartilhamentosDashboard,
    usuario: users,
  })
    .from(compartilhamentosDashboard)
    .innerJoin(users, eq(compartilhamentosDashboard.compartilhadoComId, users.id))
    .where(eq(compartilhamentosDashboard.dashboardId, dashboardId));

  return compartilhamentos.map(c => ({
    id: c.compartilhamento.id,
    usuarioId: c.usuario.id,
    usuarioNome: c.usuario.name,
    usuarioEmail: c.usuario.email,
    permissao: c.compartilhamento.permissao,
    createdAt: c.compartilhamento.createdAt,
  }));
}

/**
 * Remover compartilhamento de dashboard
 */
export async function removerCompartilhamentoDashboard(compartilhamentoId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Buscar compartilhamento
  const compartilhamento = await db.select().from(compartilhamentosDashboard)
    .where(eq(compartilhamentosDashboard.id, compartilhamentoId))
    .limit(1);

  if (compartilhamento.length === 0) {
    throw new Error('Compartilhamento não encontrado');
  }

  // Verificar se o usuário é o dono do dashboard
  const dashboard = await db.select().from(dashboardsSalvos)
    .where(eq(dashboardsSalvos.id, compartilhamento[0].dashboardId))
    .limit(1);

  if (dashboard.length === 0 || dashboard[0].userId !== userId) {
    throw new Error('Você não tem permissão para remover este compartilhamento');
  }

  await db.delete(compartilhamentosDashboard).where(eq(compartilhamentosDashboard.id, compartilhamentoId));
  return true;
}

/**
 * Listar usuários do mesmo estabelecimento para compartilhamento
 */
export async function listarUsuariosParaCompartilhamento(estabelecimentoId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Buscar usuários com permissão no estabelecimento (exceto o próprio usuário)
  const permissoes = await db.select({
    usuario: users,
  })
    .from(permissoesEstabelecimento)
    .innerJoin(users, eq(permissoesEstabelecimento.userId, users.id))
    .where(and(
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId),
      sql`${users.id} != ${userId}`
    ));

  return permissoes.map(p => ({
    id: p.usuario.id,
    nome: p.usuario.name,
    email: p.usuario.email,
  }));
}


// ============ RELATÓRIOS BI - DADOS DO BANCO PRINCIPAL ============

export interface DadosBIFiltros {
  estabelecimentoId: number;
  mesReferencia?: number;
  anoReferencia?: number;
  convenioId?: number;
  tipo?: string;
  setor?: string;
  paciente?: string;
  procedimento?: string;
  codigoPrestadorExecutante?: string;
  receberHospital?: string; // 'S' = Hospital, 'N' = Terceiros
}

export interface DadosBIResumo {
  totalFaturado: number;
  totalRecebido: number;
  totalGlosado: number;
  totalPendente: number;
  totalItens: number;
  totalMateriais: number;
  totalHonorarios: number;
  totalProcedimentos: number;
  totalPacientes: number;
  totalConvenios: number;
  // Novas métricas
  ticketMedio: number; // Valor médio por guia/atendimento
  taxaGlosa: number; // Percentual de glosa sobre faturado
  taxaRecuperacao: number; // Percentual de valores recuperados via recursos
  valorMedioPorItem: number; // Média de valor por item
  totalGuias: number; // Total de guias/atendimentos únicos
  valorMedioPorConvenio: number; // Média de faturamento por convênio
  totalRecursado: number; // Total de valores recursados
  totalRecuperado: number; // Total de valores recuperados via recursos
}

export interface DadosBIAgrupado {
  chave: string;
  valorFaturado: number;
  valorRecebido: number;
  valorGlosado: number;
  valorPendente: number;
  valorRecursado?: number;
  valorRecuperado?: number;
  quantidade: number;
  registros: number;
}

/**
 * Busca dados consolidados para Relatórios BI
 * Combina dados de procedimentos (XMLs enviados) com retornos (Excel recebidos)
 */
export async function getDadosBI(filtros: DadosBIFiltros): Promise<{
  resumo: DadosBIResumo;
  porConvenio: DadosBIAgrupado[];
  porTipo: DadosBIAgrupado[];
  porMes: DadosBIAgrupado[];
  porSetor: DadosBIAgrupado[];
  porMedico: DadosBIAgrupado[];
  porPaciente: DadosBIAgrupado[];
  porProcedimento: DadosBIAgrupado[];
  porDescricao: DadosBIAgrupado[];
  porGuia: DadosBIAgrupado[];
  porMotivoGlosa: DadosBIAgrupado[];
  porStatusGlosa: DadosBIAgrupado[];
  porRecursoGlosa: DadosBIAgrupado[];
}> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  const { estabelecimentoId, mesReferencia, anoReferencia, convenioId, tipo, setor, paciente, procedimento, codigoPrestadorExecutante } = filtros;

  // ===== NOVA LÓGICA: Filtrar diretamente por competencia (AAAA/MM) da faturamento_tiss =====
  // Construir competência no formato AAAA/MM
  let competenciaFiltro: string | undefined;
  if (mesReferencia && anoReferencia) {
    competenciaFiltro = `${anoReferencia}/${String(mesReferencia).padStart(2, '0')}`;
  }

  console.log('[getDadosBI] Filtros recebidos:', JSON.stringify(filtros));
  console.log('[getDadosBI] Competência filtro:', competenciaFiltro);
  console.log('[getDadosBI] Estabelecimento:', estabelecimentoId);

  // Mapear convênios
  const todosConvenios = await db.select().from(convenios);
  const convenioMap = new Map(todosConvenios.map(c => [c.id, c.nome]));

  // ===== BUSCAR FATURAMENTO via JOIN com contas_convenio_resumo para usar competência da conta =====
  // A competência base é a da conta (importação/sistema do hospital), não a do item individual.
  // Isso garante consistência com a tela Conta Convênio.
  let itensFaturados: any[] = [];

  if (competenciaFiltro || anoReferencia) {
    // Filtrar por competência da CONTA (via contas_convenio_resumo)
    // Usa subquery para encontrar as guias da competência selecionada
    // Depois pega TODOS os itens dessas guias (de qualquer competência no faturamento_tiss)
    // Isso garante que o total bata com o valorTotal da Conta Convênio
    const subqueryParts: string[] = [
      'SELECT DISTINCT ccr.numeroConta FROM contas_convenio_resumo ccr',
      'WHERE ccr.estabelecimentoId = ' + (estabelecimentoId || 0),
    ];
    if (convenioId) subqueryParts.push('AND ccr.convenioId = ' + convenioId);
    if (competenciaFiltro) subqueryParts.push(`AND ccr.competencia = '${competenciaFiltro}'`);
    else if (anoReferencia) subqueryParts.push(`AND ccr.competencia LIKE '${anoReferencia}/%'`);

    const sqlParts: string[] = [
      'SELECT ft.* FROM faturamento_tiss ft',
      'WHERE ft.estabelecimentoId = ' + (estabelecimentoId || 0),
      'AND ft.numero_guia_prestador IN (' + subqueryParts.join(' ') + ')',
    ];
    // NÃO filtrar por convenioId no faturamento_tiss!
    // O convênio é filtrado na subquery (contas_convenio_resumo)
    // Isso garante que TODOS os itens das guias do convênio sejam incluídos,
    // mesmo que alguns itens tenham convenioId diferente no faturamento_tiss
    // (ex: itens de competências anteriores importados via outro arquivo XML)

    const rawResult = await db.execute(sql.raw(sqlParts.join(' ')));
    // sql.raw retorna colunas em snake_case, mas o código espera camelCase
    // Mapear para manter compatibilidade com o restante da função
    const snakeToCamel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    const rawRows = (rawResult as any)[0] || [];
    itensFaturados = rawRows.map((row: any) => {
      const mapped: any = {};
      for (const key of Object.keys(row)) {
        mapped[snakeToCamel(key)] = row[key];
      }
      return mapped;
    });
  } else {
    // Sem filtro de competência - buscar tudo do estabelecimento
    const faturamentoConditions: any[] = [];
    if (estabelecimentoId && estabelecimentoId > 0) {
      faturamentoConditions.push(eq(faturamentoTiss.estabelecimentoId, estabelecimentoId));
    }
    if (convenioId) {
      faturamentoConditions.push(eq(faturamentoTiss.convenioId, convenioId));
    }
    if (faturamentoConditions.length > 0) {
      itensFaturados = await db
        .select()
        .from(faturamentoTiss)
        .where(and(...faturamentoConditions));
    } else {
      itensFaturados = await db
        .select()
        .from(faturamentoTiss)
        .where(estabelecimentoId && estabelecimentoId > 0
          ? eq(faturamentoTiss.estabelecimentoId, estabelecimentoId)
          : sql`1=1`);
    }
  }

  console.log('[getDadosBI] Itens faturados encontrados:', itensFaturados.length);

  // ===== BUSCAR DEMONSTRATIVO (recebidos) - ainda usa arquivos pois demonstrativo não tem competencia =====
  const arquivosConditions: any[] = [
    eq(arquivos.status, "processado"),
    eq(arquivos.direcao, "retornado"),
  ];

  if (estabelecimentoId && estabelecimentoId > 0) {
    arquivosConditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }

  if (convenioId) {
    arquivosConditions.push(eq(arquivos.convenioId, convenioId));
  }

  if (mesReferencia && anoReferencia) {
    const dataInicio = new Date(Date.UTC(anoReferencia, mesReferencia - 1, 1, 0, 0, 0));
    const dataFim = new Date(Date.UTC(anoReferencia, mesReferencia, 0, 23, 59, 59));
    arquivosConditions.push(
      or(
        and(gte(arquivos.dataReferencia, dataInicio), lte(arquivos.dataReferencia, dataFim)),
        and(isNull(arquivos.dataReferencia), gte(arquivos.createdAt, dataInicio), lte(arquivos.createdAt, dataFim))
      )
    );
  } else if (anoReferencia) {
    const dataInicio = new Date(Date.UTC(anoReferencia, 0, 1, 0, 0, 0));
    const dataFim = new Date(Date.UTC(anoReferencia, 11, 31, 23, 59, 59));
    arquivosConditions.push(
      or(
        and(gte(arquivos.dataReferencia, dataInicio), lte(arquivos.dataReferencia, dataFim)),
        and(isNull(arquivos.dataReferencia), gte(arquivos.createdAt, dataInicio), lte(arquivos.createdAt, dataFim))
      )
    );
  }

  const arquivosRetornados = await db
    .select()
    .from(arquivos)
    .where(and(...arquivosConditions));

  console.log('[getDadosBI] Arquivos retornados encontrados:', arquivosRetornados.length);

  const retornadosIds = arquivosRetornados.map(a => a.id);
  let itensRecebidos: any[] = [];
  if (retornadosIds.length > 0) {
    itensRecebidos = await db
      .select()
      .from(demonstrativo)
      .where(inArray(demonstrativo.arquivoId, retornadosIds));
  }

  // Criar mapa de arquivo para convênio (para demonstrativos)
  const arquivoConvenioMap = new Map<number, number>();
  const arquivoDataMap = new Map<number, Date | null>();
  for (const arq of arquivosRetornados) {
    arquivoConvenioMap.set(arq.id, arq.convenioId);
    arquivoDataMap.set(arq.id, arq.dataReferencia);
  }
  // Também mapear convênio dos itens faturados (direto do item)
  for (const item of itensFaturados) {
    if (item.convenioId && !arquivoConvenioMap.has(item.arquivoId)) {
      arquivoConvenioMap.set(item.arquivoId, item.convenioId);
    }
    if (item.dataReferencia && !arquivoDataMap.has(item.arquivoId)) {
      arquivoDataMap.set(item.arquivoId, item.dataReferencia);
    }
  }

  // Aplicar filtros adicionais para itens faturados (faturamento_tiss)
  const filtrarFaturado = (item: any) => {
    if (tipo && tipo !== "todos") {
      const tipoItem = item.tipoItem || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
      if (tipoItem !== tipo) return false;
    }
    if (paciente && paciente !== "todos" && item.carteiraBeneficiario !== paciente) return false;
    if (procedimento && procedimento !== "todos" && item.codigoItem !== procedimento) return false;
    if (codigoPrestadorExecutante && codigoPrestadorExecutante !== "todos" && item.nomeProf !== codigoPrestadorExecutante) return false;
    return true;
  };

  // Aplicar filtros adicionais para itens recebidos (demonstrativo)
  const filtrarRecebido = (item: any) => {
    if (tipo && tipo !== "todos") {
      const tipoItem = item.tipoLancamento || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
      if (tipoItem !== tipo) return false;
    }
    if (paciente && paciente !== "todos" && item.nomeBeneficiario !== paciente && item.carteiraBeneficiario !== paciente) return false;
    if (procedimento && procedimento !== "todos" && item.codigoItem !== procedimento) return false;
    if (codigoPrestadorExecutante && codigoPrestadorExecutante !== "todos" && item.nomePrestador !== codigoPrestadorExecutante) return false;
    return true;
  };

  const itensFaturadosFiltrados = itensFaturados.filter(filtrarFaturado);
  const itensRecebidosFiltrados = itensRecebidos.filter(filtrarRecebido);

  // Calcular resumo
  let totalFaturado = 0;
  let totalRecebido = 0;
  let totalGlosado = 0;
  let totalMateriais = 0;
  let totalHonorarios = 0;
  let totalProcedimentos = 0;
  const pacientesSet = new Set<string>();
  const conveniosSet = new Set<number>();
  const guiasSet = new Set<string>(); // Para contar guias únicas

  for (const item of itensFaturadosFiltrados) {
    totalFaturado += parseFloat(item.valorFaturado || "0");
    const tipoItem = item.tipoItem || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
    if (tipoItem === "material" || tipoItem === "medicamento" || tipoItem === "mat_med") totalMateriais++;
    else if (tipoItem === "procedimento") totalHonorarios++;
    totalProcedimentos++;
    if (item.carteiraBeneficiario) pacientesSet.add(item.carteiraBeneficiario);
    if (item.numeroGuiaPrestador) guiasSet.add(item.numeroGuiaPrestador);
    const convId = item.convenioId || arquivoConvenioMap.get(item.arquivoId);
    if (convId) conveniosSet.add(convId);
  }

  for (const item of itensRecebidosFiltrados) {
    const valorPago = parseFloat(item.valorPago || "0");
    const valorGlosa = parseFloat(item.valorGlosa || "0");
    totalRecebido += valorPago;
    totalGlosado += valorGlosa;
  }

  const totalPendente = totalFaturado - totalRecebido - totalGlosado;

  // Calcular novas métricas
  const totalGuias = guiasSet.size;
  const ticketMedio = totalGuias > 0 ? totalFaturado / totalGuias : 0;
  const taxaGlosa = totalFaturado > 0 ? (totalGlosado / totalFaturado) * 100 : 0;
  const valorMedioPorItem = totalProcedimentos > 0 ? totalFaturado / totalProcedimentos : 0;
  const valorMedioPorConvenio = conveniosSet.size > 0 ? totalFaturado / conveniosSet.size : 0;

  // Agrupar por convênio
  const porConvenioMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    const convId = item.convenioId || arquivoConvenioMap.get(item.arquivoId);
    const chave = convenioMap.get(convId || 0) || "Sem Convênio";
    if (!porConvenioMap.has(chave)) {
      porConvenioMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porConvenioMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const item of itensRecebidosFiltrados) {
    const convId = item.convenioId;
    const chave = convenioMap.get(convId || 0) || "Sem Convênio";
    if (!porConvenioMap.has(chave)) {
      porConvenioMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porConvenioMap.get(chave)!;
    entry.valorRecebido += parseFloat(item.valorPago || "0");
    entry.valorGlosado += parseFloat(item.valorGlosa || "0");
  }
  for (const entry of Array.from(porConvenioMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por tipo
  const porTipoMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    const tipoItem = item.tipoItem || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
    const chave = tipoItem;
    if (!porTipoMap.has(chave)) {
      porTipoMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porTipoMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const item of itensRecebidosFiltrados) {
    const tipoItem = item.tipoLancamento || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
    const chave = tipoItem;
    if (!porTipoMap.has(chave)) {
      porTipoMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porTipoMap.get(chave)!;
    entry.valorRecebido += parseFloat(item.valorPago || "0");
    entry.valorGlosado += parseFloat(item.valorGlosa || "0");
  }
  for (const entry of Array.from(porTipoMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por mês (usando campo competencia do item)
  const porMesMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    // Usar competencia do item (AAAA/MM) convertendo para AAAA-MM para display
    const chave = item.competencia ? item.competencia.replace('/', '-') : 'Sem Data';
    if (!porMesMap.has(chave)) {
      porMesMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porMesMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const item of itensRecebidosFiltrados) {
    // Demonstrativo tem dataReferencia própria (string date)
    const dataRefStr = item.dataReferencia;
    let chave = 'Sem Data';
    if (dataRefStr) {
      const d = new Date(dataRefStr);
      chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    } else {
      const dataRef = arquivoDataMap.get(item.arquivoId);
      chave = dataRef ? `${dataRef.getFullYear()}-${String(dataRef.getMonth() + 1).padStart(2, '0')}` : 'Sem Data';
    }
    if (!porMesMap.has(chave)) {
      porMesMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porMesMap.get(chave)!;
    entry.valorRecebido += parseFloat(item.valorPago || "0");
    entry.valorGlosado += parseFloat(item.valorGlosa || "0");
  }
  for (const entry of Array.from(porMesMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por médico/profissional
  const porMedicoMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    const chave = item.nomeProf || 'Sem Médico';
    if (!porMedicoMap.has(chave)) {
      porMedicoMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porMedicoMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const entry of Array.from(porMedicoMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por paciente/beneficiário
  const porPacienteMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    const chave = item.carteiraBeneficiario || 'Sem Paciente';
    if (!porPacienteMap.has(chave)) {
      porPacienteMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porPacienteMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  // Adicionar dados de recebimento por paciente
  for (const item of itensRecebidosFiltrados) {
    const chave = item.nomeBeneficiario || item.carteiraBeneficiario || 'Sem Paciente';
    if (!porPacienteMap.has(chave)) {
      porPacienteMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porPacienteMap.get(chave)!;
    entry.valorRecebido += parseFloat(item.valorPago || "0");
    entry.valorGlosado += parseFloat(item.valorGlosa || "0");
  }
  for (const entry of Array.from(porPacienteMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por procedimento (código)
  const porProcedimentoMap = new Map<string, DadosBIAgrupado & { descricao?: string }>();
  for (const item of itensFaturadosFiltrados) {
    const chave = item.codigoItem || 'Sem Código';
    if (!porProcedimentoMap.has(chave)) {
      porProcedimentoMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0, descricao: item.descricaoItem });
    }
    const entry = porProcedimentoMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const entry of Array.from(porProcedimentoMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por descrição do item - combina dados de faturamento_tiss E demonstrativo
  // Usa CÓDIGO DO ITEM como chave de agrupamento para garantir match correto
  const porDescricaoMap = new Map<string, DadosBIAgrupado & { codigo?: string }>();
  const codigoDescricaoMap = new Map<string, string>();

  // Primeiro, adicionar dados dos arquivos enviados (faturamento_tiss)
  for (const item of itensFaturadosFiltrados) {
    const codigo = item.codigoItem || 'SEM_CODIGO';
    const descOriginal = item.descricaoItem || 'Sem Descrição';

    if (!porDescricaoMap.has(codigo)) {
      porDescricaoMap.set(codigo, {
        chave: descOriginal,
        codigo: codigo,
        valorFaturado: 0,
        valorRecebido: 0,
        valorGlosado: 0,
        valorPendente: 0,
        quantidade: 0,
        registros: 0
      });
      codigoDescricaoMap.set(codigo, descOriginal);
    }
    const entry = porDescricaoMap.get(codigo)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }

  // Depois, adicionar dados dos demonstrativos - criar novos itens se não existirem
  for (const item of itensRecebidosFiltrados) {
    const codigo = item.codigoItem || 'SEM_CODIGO';
    const descOriginal = item.descricaoItem || 'Sem Descrição';

    if (!porDescricaoMap.has(codigo)) {
      porDescricaoMap.set(codigo, {
        chave: descOriginal,
        codigo: codigo,
        valorFaturado: 0,
        valorRecebido: 0,
        valorGlosado: 0,
        valorPendente: 0,
        quantidade: 0,
        registros: 0
      });
      codigoDescricaoMap.set(codigo, descOriginal);
    }
    const entry = porDescricaoMap.get(codigo)!;
    const valorPago = parseFloat(item.valorPago || "0");
    const valorGlosa = parseFloat(item.valorGlosa || "0");
    // Se não tem valor faturado, usar valorInformado do demonstrativo como referência
    if (entry.valorFaturado === 0) {
      entry.valorFaturado = parseFloat(item.valorInformado || "0");
    }
    entry.valorRecebido += valorPago;
    entry.valorGlosado += valorGlosa;
    if (entry.registros === 0) {
      entry.quantidade += parseFloat(String(item.quantidade || "1"));
      entry.registros++;
    }
  }

  // Atualizar chave para mostrar código + descrição para melhor identificação
  for (const entry of Array.from(porDescricaoMap.values())) {
    if (entry.codigo && entry.codigo !== 'SEM_CODIGO') {
      entry.chave = `${entry.chave} (${entry.codigo})`;
    }
    entry.valorPendente = Math.max(0, entry.valorFaturado - entry.valorRecebido - entry.valorGlosado);
  }

  // Agrupar por guia
  const porGuiaMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensFaturadosFiltrados) {
    const chave = item.numeroGuiaPrestador || 'Sem Guia';
    if (!porGuiaMap.has(chave)) {
      porGuiaMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porGuiaMap.get(chave)!;
    entry.valorFaturado += parseFloat(item.valorFaturado || "0");
    entry.quantidade += parseFloat(String(item.quantidade || "1"));
    entry.registros++;
  }
  for (const item of itensRecebidosFiltrados) {
    const chave = item.numeroGuia || item.numeroGuiaPrestador || 'Sem Guia';
    if (!porGuiaMap.has(chave)) {
      porGuiaMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const entry = porGuiaMap.get(chave)!;
    entry.valorRecebido += parseFloat(item.valorPago || "0");
    entry.valorGlosado += parseFloat(item.valorGlosa || "0");
  }
  for (const entry of Array.from(porGuiaMap.values())) {
    entry.valorPendente = entry.valorFaturado - entry.valorRecebido - entry.valorGlosado;
  }

  // Agrupar por motivo de glosa (do demonstrativo)
  // Usar enriquecerCodigoGlosa para buscar descrição do dicionário GLOSAS_TISS

  const porMotivoGlosaMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensRecebidosFiltrados) {
    const valorGlosa = parseFloat(item.valorGlosa || "0");
    if (valorGlosa > 0) {
      const codigoGlosa = item.codigoGlosa || 'Motivo Não Informado';
      // Buscar descrição do motivo no dicionário GLOSAS_TISS
      const descricaoMotivo = enriquecerCodigoGlosa(codigoGlosa);
      const chave = descricaoMotivo;

      if (!porMotivoGlosaMap.has(chave)) {
        porMotivoGlosaMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
      }
      const entry = porMotivoGlosaMap.get(chave)!;
      entry.valorGlosado += valorGlosa;
      entry.valorFaturado += parseFloat(item.valorInformado || "0");
      entry.quantidade += parseFloat(String(item.quantidade || "1"));
      entry.registros++;
    }
  }
  for (const entry of Array.from(porMotivoGlosaMap.values())) {
    entry.valorPendente = 0;
  }

  // Agrupar por status da glosa (Aceita/Recursada) - baseado na classificação do demonstrativo
  const porStatusGlosaMap = new Map<string, DadosBIAgrupado>();
  for (const item of itensRecebidosFiltrados) {
    const valorGlosa = parseFloat(item.valorGlosa || "0");
    if (valorGlosa > 0) {
      const chave = item.classificacaoGlosa || 'pendente';
      const chaveFormatada = chave === 'aceitar' ? 'Glosa Aceita'
        : chave === 'recursar' ? 'Glosa Recursada'
        : chave === 'auto_aceitar' ? 'Aceita (Auto)'
        : chave === 'auto_recursar' ? 'Recursada (Auto)'
        : 'Pendente';
      if (!porStatusGlosaMap.has(chaveFormatada)) {
        porStatusGlosaMap.set(chaveFormatada, { chave: chaveFormatada, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
      }
      const entry = porStatusGlosaMap.get(chaveFormatada)!;
      entry.valorGlosado += valorGlosa;
      entry.valorFaturado += parseFloat(item.valorInformado || "0");
      entry.registros++;
    }
  }

  // Buscar dados de recursos de glosa
  const recursosGlosaData = await db.select().from(recursosGlosa).where(
    estabelecimentoId && estabelecimentoId > 0
      ? eq(recursosGlosa.estabelecimentoId, estabelecimentoId)
      : sql`1=1`
  );

  // Calcular totais de recursos
  let totalRecursado = 0;
  let totalRecuperado = 0;

  // Agrupar por status do recurso
  const porRecursoGlosaMap = new Map<string, DadosBIAgrupado>();
  for (const recurso of recursosGlosaData) {
    const statusOriginal = recurso.status || 'pendente_envio';
    const chave = statusOriginal === 'deferido_parcial' ? 'Recurso Deferido Parcial'
      : statusOriginal === 'em_analise' ? 'Em Análise'
      : statusOriginal === 'enviado' ? 'Recurso Enviado'
      : statusOriginal === 'rascunho' ? 'Rascunho'
      : statusOriginal === 'cancelado' ? 'Cancelado'
      : 'Pendente Envio';
    if (!porRecursoGlosaMap.has(chave)) {
      porRecursoGlosaMap.set(chave, { chave, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, quantidade: 0, registros: 0 });
    }
    const item = porRecursoGlosaMap.get(chave)!;
    const valorGlosadoRecurso = parseFloat(String(recurso.valorGlosado || "0"));
    const valorRecuperadoRecurso = parseFloat(String(recurso.valorRecuperado || "0"));
    item.valorGlosado += valorGlosadoRecurso;
    item.valorRecebido += valorRecuperadoRecurso;
    item.registros++;

    // Acumular totais de recursos
    totalRecursado += valorGlosadoRecurso;
    totalRecuperado += valorRecuperadoRecurso;
  }

  // Distribuir valorRecursado por convênio
  for (const recurso of recursosGlosaData) {
    const convId = recurso.convenioId;
    const chaveConvenio = convenioMap.get(convId) || "Sem Convênio";
    if (!porConvenioMap.has(chaveConvenio)) {
      porConvenioMap.set(chaveConvenio, { chave: chaveConvenio, valorFaturado: 0, valorRecebido: 0, valorGlosado: 0, valorPendente: 0, valorRecursado: 0, valorRecuperado: 0, quantidade: 0, registros: 0 });
    }
    const entry = porConvenioMap.get(chaveConvenio)!;
    const valorRecursoAdd = parseFloat(String(recurso.valorGlosado || "0"));
    const valorRecuperadoAdd = parseFloat(String(recurso.valorRecuperado || "0"));
    entry.valorRecursado = (entry.valorRecursado || 0) + valorRecursoAdd;
    entry.valorRecuperado = (entry.valorRecuperado || 0) + valorRecuperadoAdd;
  }

  // Calcular taxa de recuperação
  const taxaRecuperacao = totalRecursado > 0 ? (totalRecuperado / totalRecursado) * 100 : 0;

  // Ordenar por valor faturado (decrescente)
  const ordenarPorValor = (a: DadosBIAgrupado, b: DadosBIAgrupado) => b.valorFaturado - a.valorFaturado;
  const ordenarPorGlosa = (a: DadosBIAgrupado, b: DadosBIAgrupado) => b.valorGlosado - a.valorGlosado;

  return {
    resumo: {
      totalFaturado,
      totalRecebido,
      totalGlosado,
      totalPendente: Math.max(0, totalPendente),
      totalItens: itensFaturadosFiltrados.length,
      totalMateriais,
      totalHonorarios,
      totalProcedimentos,
      totalPacientes: pacientesSet.size,
      totalConvenios: conveniosSet.size,
      // Novas métricas
      ticketMedio,
      taxaGlosa,
      taxaRecuperacao,
      valorMedioPorItem,
      totalGuias,
      valorMedioPorConvenio,
      totalRecursado,
      totalRecuperado,
    },
    porConvenio: Array.from(porConvenioMap.values()).sort(ordenarPorValor),
    porTipo: Array.from(porTipoMap.values()).sort(ordenarPorValor),
    porMes: Array.from(porMesMap.values()).sort((a, b) => a.chave.localeCompare(b.chave)),
    porSetor: [], // Setor não está disponível nos procedimentos XML
    porMedico: Array.from(porMedicoMap.values()).sort(ordenarPorValor),
    porPaciente: Array.from(porPacienteMap.values()).sort(ordenarPorValor),
    porProcedimento: Array.from(porProcedimentoMap.values()).sort(ordenarPorValor),
    porDescricao: Array.from(porDescricaoMap.values()).sort(ordenarPorValor),
    porGuia: Array.from(porGuiaMap.values()).sort(ordenarPorValor),
    porMotivoGlosa: Array.from(porMotivoGlosaMap.values()).sort(ordenarPorGlosa),
    porStatusGlosa: Array.from(porStatusGlosaMap.values()).sort(ordenarPorGlosa),
    porRecursoGlosa: Array.from(porRecursoGlosaMap.values()).sort(ordenarPorGlosa),
  };
}

/**
 * Busca lista de valores únicos para filtros do BI
 */
export async function getOpcoesFiltroBi(estabelecimentoId: number): Promise<{
  convenios: Array<{ id: number; nome: string }>;
  tipos: string[];
  pacientes: string[];
  procedimentos: Array<{ codigo: string; descricao: string }>;
  meses: Array<{ mes: number; ano: number; label: string }>;
}> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // Buscar convênios do estabelecimento
  const conveniosResult = await db
    .select({ id: convenios.id, nome: convenios.nome })
    .from(convenios)
    .where(or(
      eq(convenios.estabelecimentoId, estabelecimentoId),
      isNull(convenios.estabelecimentoId)
    ))
    .orderBy(convenios.nome);

  // Buscar arquivos do estabelecimento
  const arquivosEstab = await db
    .select({ id: arquivos.id, dataReferencia: arquivos.dataReferencia })
    .from(arquivos)
    .where(and(
      eq(arquivos.estabelecimentoId, estabelecimentoId),
      eq(arquivos.status, "processado")
    ));

  const arquivoIds = arquivosEstab.map(a => a.id);

  // Buscar itens únicos de faturamento_tiss + demonstrativo
  let procedimentosUnicos: Array<{ codigo: string; descricao: string }> = [];
  let pacientesUnicos: string[] = [];
  let tiposUnicos: string[] = [];

  if (arquivoIds.length > 0) {
    // Buscar de faturamento_tiss (envios)
    const itensFat = await db
      .select({
        codigoItem: faturamentoTiss.codigoItem,
        descricaoItem: faturamentoTiss.descricaoItem,
        carteiraBeneficiario: faturamentoTiss.carteiraBeneficiario,
        tipoItem: faturamentoTiss.tipoItem,
      })
      .from(faturamentoTiss)
      .where(inArray(faturamentoTiss.arquivoId, arquivoIds));

    // Buscar de demonstrativo (retornos)
    const itensDemo = await db
      .select({
        codigoItem: demonstrativo.codigoItem,
        descricaoItem: demonstrativo.descricaoItem,
        nomeBeneficiario: demonstrativo.nomeBeneficiario,
        tipoLancamento: demonstrativo.tipoLancamento,
      })
      .from(demonstrativo)
      .where(inArray(demonstrativo.arquivoId, arquivoIds));

    const codigosSet = new Map<string, string>();
    const pacientesSet = new Set<string>();
    const tiposSet = new Set<string>();

    for (const item of itensFat) {
      if (item.codigoItem && !codigosSet.has(item.codigoItem)) {
        codigosSet.set(item.codigoItem, item.descricaoItem || '');
      }
      if (item.carteiraBeneficiario) pacientesSet.add(item.carteiraBeneficiario);
      const tipo = item.tipoItem || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
      tiposSet.add(tipo);
    }

    for (const item of itensDemo) {
      if (item.codigoItem && !codigosSet.has(item.codigoItem)) {
        codigosSet.set(item.codigoItem, item.descricaoItem || '');
      }
      if (item.nomeBeneficiario) pacientesSet.add(item.nomeBeneficiario);
      const tipo = item.tipoLancamento || determinarTipoProcedimento(item.codigoItem || '', item.descricaoItem || undefined);
      tiposSet.add(tipo);
    }

    procedimentosUnicos = Array.from(codigosSet.entries()).map(([codigo, descricao]) => ({ codigo, descricao }));
    pacientesUnicos = Array.from(pacientesSet).sort();
    tiposUnicos = Array.from(tiposSet).sort();
  }

  // Buscar meses disponíveis a partir do campo competencia da faturamento_tiss
  const mesesSet = new Set<string>();

  // Buscar competências únicas diretamente da faturamento_tiss
  if (arquivoIds.length > 0) {
    const competenciasResult = await db
      .selectDistinct({ competencia: faturamentoTiss.competencia })
      .from(faturamentoTiss)
      .where(and(
        inArray(faturamentoTiss.arquivoId, arquivoIds),
        sql`${faturamentoTiss.competencia} IS NOT NULL`
      ));
    for (const row of competenciasResult) {
      if (row.competencia) {
        // Converter AAAA/MM para AAAA-MM para manter compatível
        mesesSet.add(row.competencia.replace('/', '-'));
      }
    }
  }

  // Fallback: também incluir meses dos arquivos (para demonstrativos)
  for (const arq of arquivosEstab) {
    if (arq.dataReferencia) {
      const mes = arq.dataReferencia.getMonth() + 1;
      const ano = arq.dataReferencia.getFullYear();
      mesesSet.add(`${ano}-${String(mes).padStart(2, '0')}`);
    }
  }

  const meses = Array.from(mesesSet)
    .sort()
    .reverse()
    .map(m => {
      const [ano, mes] = m.split('-').map(Number);
      const mesesNomes = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
      return { mes, ano, label: `${mesesNomes[mes - 1]}/${ano}` };
    });

  return {
    convenios: conveniosResult,
    tipos: tiposUnicos,
    pacientes: pacientesUnicos,
    procedimentos: procedimentosUnicos.slice(0, 500), // Limitar a 500
    meses,
  };
}


// ============ CONTAS PAGAS TASY ============

/**
 * Insere um lote de contas pagas do Tasy
 */
export async function insertContasPagasTasyBatch(
  registros: InsertContaPagaTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, erros: 0 };
  }

  let inseridos = 0;
  let erros = 0;
  const BATCH_SIZE = 500;

  for (let i = 0; i < registros.length; i += BATCH_SIZE) {
    const lote = registros.slice(i, i + BATCH_SIZE);
    try {
      await db.insert(contasPagasTasy).values(lote);
      inseridos += lote.length;
    } catch (error) {
      console.error('[DB] Erro ao inserir contas pagas Tasy:', error);
      erros += lote.length;
    }
  }

  return { inseridos, erros };
}

/**
 * Busca contas pagas do Tasy por estabelecimento
 */
export async function getContasPagasTasy(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    guia?: string;
    nrConta?: string;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions = [eq(contasPagasTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(gte(contasPagasTasy.dataRecebimento, filtros.dataInicio));
  }
  if (filtros?.dataFim) {
    conditions.push(lte(contasPagasTasy.dataRecebimento, filtros.dataFim));
  }
  if (filtros?.convenio) {
    conditions.push(eq(contasPagasTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditions.push(eq(contasPagasTasy.guia, filtros.guia));
  }
  if (filtros?.nrConta) {
    conditions.push(eq(contasPagasTasy.nrConta, filtros.nrConta));
  }

  return db
    .select()
    .from(contasPagasTasy)
    .where(and(...conditions))
    .orderBy(desc(contasPagasTasy.dataRecebimento))
    .limit(filtros?.limite || 1000)
    .offset(filtros?.offset || 0);
}

// ============ ITENS PAGOS TASY ============

/**
 * Insere um lote de itens pagos do Tasy
 */
export async function insertItensPagosTasyBatch(
  registros: InsertItemPagoTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, erros: 0 };
  }

  let inseridos = 0;
  let erros = 0;
  const BATCH_SIZE = 500;

  for (let i = 0; i < registros.length; i += BATCH_SIZE) {
    const lote = registros.slice(i, i + BATCH_SIZE);
    try {
      await db.insert(itensPagosTasy).values(lote);
      inseridos += lote.length;
    } catch (error) {
      console.error('[DB] Erro ao inserir itens pagos Tasy:', error);
      erros += lote.length;
    }
  }

  return { inseridos, erros };
}

/**
 * Busca itens pagos do Tasy por estabelecimento
 */
export async function getItensPagosTasy(
  estabelecimentoId: number,
  filtros?: {
    guia?: string;
    nrSeqConta?: string;
    conta?: string;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions = [eq(itensPagosTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.guia) {
    conditions.push(eq(itensPagosTasy.guia, filtros.guia));
  }
  if (filtros?.nrSeqConta) {
    conditions.push(eq(itensPagosTasy.nrSeqConta, filtros.nrSeqConta));
  }
  if (filtros?.conta) {
    conditions.push(eq(itensPagosTasy.conta, filtros.conta));
  }

  return db
    .select()
    .from(itensPagosTasy)
    .where(and(...conditions))
    .orderBy(desc(itensPagosTasy.dataRecebimento))
    .limit(filtros?.limite || 1000)
    .offset(filtros?.offset || 0);
}

// ============ CONCILIAÇÃO TASY COMPLETA ============

/**
 * Busca dados para conciliação Tasy completa
 * Cruza dadosTasy (faturado) com contasPagasTasy e itensPagosTasy (pago/glosado)
 */
export async function getConciliacaoTasyCompleta(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenio?: string;
    guia?: string;
    atendimento?: string;
    mesAno?: string; // Formato: "2024-01" para filtrar por mês/ano da data faturado
  }
): Promise<{
  contas: Array<{
    nrConta: string;
    guia: string;
    convenio: string;
    paciente: string;
    dataConta: Date | null;
    valorFaturado: number;
    valorPago: number;
    valorGlosado: number;
    status: 'pago' | 'parcial' | 'glosado' | 'pendente';
    itens: Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      quantidade: number;
      valorFaturado: number;
      valorPago: number;
      valorGlosado: number;
      motivoGlosa: string | null;
    }>;
  }>;
  resumo: {
    totalContas: number;
    totalFaturado: number;
    totalPago: number;
    totalGlosado: number;
    totalPendente: number;
    contasPagas: number;
    contasParciais: number;
    contasGlosadas: number;
    contasPendentes: number;
  };
}> {
  const db = await getDb();
  if (!db) return { contas: [], resumo: { totalContas: 0, totalFaturado: 0, totalPago: 0, totalGlosado: 0, totalPendente: 0, contasPagas: 0, contasParciais: 0, contasGlosadas: 0, contasPendentes: 0 } };

  // 1. Buscar dados faturados do Tasy
  const conditionsFaturado = [eq(dadosTasy.estabelecimentoId, estabelecimentoId)];

  // Filtro por mês/ano da data faturado
  if (filtros?.mesAno) {
    const [ano, mes] = filtros.mesAno.split('-').map(Number);
    const inicioMes = new Date(ano, mes - 1, 1);
    const fimMes = new Date(ano, mes, 0, 23, 59, 59);
    conditionsFaturado.push(gte(dadosTasy.dataFaturado, inicioMes));
    conditionsFaturado.push(lte(dadosTasy.dataFaturado, fimMes));
  } else {
    if (filtros?.dataInicio) {
      conditionsFaturado.push(gte(dadosTasy.dataFaturado, filtros.dataInicio));
    }
    if (filtros?.dataFim) {
      conditionsFaturado.push(lte(dadosTasy.dataFaturado, filtros.dataFim));
    }
  }
  if (filtros?.convenio) {
    conditionsFaturado.push(eq(dadosTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditionsFaturado.push(eq(dadosTasy.guia, filtros.guia));
  }
  if (filtros?.atendimento) {
    conditionsFaturado.push(eq(dadosTasy.atendimento, filtros.atendimento));
  }

  const dadosFaturados = await db
    .select()
    .from(dadosTasy)
    .where(and(...conditionsFaturado))
    .limit(50000);

  // 2. Buscar contas pagas
  const conditionsPagas = [eq(contasPagasTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditionsPagas.push(gte(contasPagasTasy.dataRecebimento, filtros.dataInicio));
  }
  if (filtros?.dataFim) {
    conditionsPagas.push(lte(contasPagasTasy.dataRecebimento, filtros.dataFim));
  }
  if (filtros?.convenio) {
    conditionsPagas.push(eq(contasPagasTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditionsPagas.push(eq(contasPagasTasy.guia, filtros.guia));
  }

  const contasPagas = await db
    .select()
    .from(contasPagasTasy)
    .where(and(...conditionsPagas))
    .limit(50000);

  // 3. Buscar itens pagos
  const itensPagos = await db
    .select()
    .from(itensPagosTasy)
    .where(eq(itensPagosTasy.estabelecimentoId, estabelecimentoId))
    .limit(100000);

  // 4. Agrupar dados faturados por conta (nrInternoConta ou guia)
  const contasFaturadas = new Map<string, {
    nrConta: string;
    guia: string;
    convenio: string;
    paciente: string;
    dataConta: Date | null;
    itens: Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      quantidade: number;
      valorFaturado: number;
    }>;
    valorFaturado: number;
  }>();

  for (const item of dadosFaturados) {
    const chave = item.nrInternoConta || item.guia || item.atendimento;
    if (!chave) continue;

    if (!contasFaturadas.has(chave)) {
      contasFaturadas.set(chave, {
        nrConta: item.nrInternoConta || '',
        guia: item.guia || '',
        convenio: item.convenio || '',
        paciente: item.paciente || '',
        dataConta: item.dataConta,
        itens: [],
        valorFaturado: 0,
      });
    }

    const conta = contasFaturadas.get(chave)!;
    const valorItem = parseFloat(item.valorTotal?.toString() || '0');
    conta.valorFaturado += valorItem;
    conta.itens.push({
      codigo: item.codigo || '',
      descricao: item.descricao || '',
      tipo: item.tipo,
      quantidade: parseFloat(item.quantidade?.toString() || '1'),
      valorFaturado: valorItem,
    });
  }

  // 5. Mapear contas pagas por múltiplas chaves (nrConta, guia, nrSeqConta)
  const contasPagasMap = new Map<string, { pagoConta: number; glosaConta: number }>();
  for (const cp of contasPagas) {
    const pagoConta = parseFloat(cp.pagoConta?.toString() || '0');
    const glosaConta = parseFloat(cp.glosaConta?.toString() || '0');

    // Mapear por nrConta
    if (cp.nrConta) {
      contasPagasMap.set(cp.nrConta, { pagoConta, glosaConta });
    }
    // Mapear por guia
    if (cp.guia) {
      contasPagasMap.set(cp.guia, { pagoConta, glosaConta });
    }
    // Mapear por nrSeqConta
    if (cp.nrSeqConta) {
      contasPagasMap.set(cp.nrSeqConta, { pagoConta, glosaConta });
    }
  }

  // 6. Mapear itens pagos por múltiplas chaves (conta, guia, nrSeqConta)
  const itensPagosMap = new Map<string, Array<{
    procedimento: string;
    material: string;
    glosaItem: number;
    motivoGlosa: string | null;
  }>>();

  for (const ip of itensPagos) {
    const itemPago = {
      procedimento: ip.procedimento || '',
      material: ip.material || '',
      glosaItem: parseFloat(ip.glosaItem?.toString() || '0'),
      motivoGlosa: ip.motivoGlosa || null,
    };

    // Mapear por conta
    if (ip.conta) {
      if (!itensPagosMap.has(ip.conta)) {
        itensPagosMap.set(ip.conta, []);
      }
      itensPagosMap.get(ip.conta)!.push(itemPago);
    }
    // Mapear por guia
    if (ip.guia) {
      if (!itensPagosMap.has(ip.guia)) {
        itensPagosMap.set(ip.guia, []);
      }
      itensPagosMap.get(ip.guia)!.push(itemPago);
    }
    // Mapear por nrSeqConta
    if (ip.nrSeqConta) {
      if (!itensPagosMap.has(ip.nrSeqConta)) {
        itensPagosMap.set(ip.nrSeqConta, []);
      }
      itensPagosMap.get(ip.nrSeqConta)!.push(itemPago);
    }
  }

  // 7. Montar resultado final
  const contas: Array<{
    nrConta: string;
    guia: string;
    convenio: string;
    paciente: string;
    dataConta: Date | null;
    valorFaturado: number;
    valorPago: number;
    valorGlosado: number;
    status: 'pago' | 'parcial' | 'glosado' | 'pendente';
    itens: Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      quantidade: number;
      valorFaturado: number;
      valorPago: number;
      valorGlosado: number;
      motivoGlosa: string | null;
    }>;
  }> = [];

  let totalFaturado = 0;
  let totalPago = 0;
  let totalGlosado = 0;
  let contasPagasCount = 0;
  let contasParciaisCount = 0;
  let contasGlosadasCount = 0;
  let contasPendentesCount = 0;

  for (const [chave, contaFat] of Array.from(contasFaturadas.entries())) {
    // Tentar encontrar pagamento por múltiplas chaves
    const pagamento = contasPagasMap.get(chave) ||
                      contasPagasMap.get(contaFat.nrConta) ||
                      contasPagasMap.get(contaFat.guia);

    // Tentar encontrar itens pagos por múltiplas chaves
    const itensPagosConta = itensPagosMap.get(chave) ||
                            itensPagosMap.get(contaFat.nrConta) ||
                            itensPagosMap.get(contaFat.guia) ||
                            [];

    const valorPago = pagamento?.pagoConta || 0;

    // Calcular glosa: primeiro da conta, se não tiver, somar dos itens
    let valorGlosado = pagamento?.glosaConta || 0;

    // Se não tiver glosa na conta, somar glosas dos itens
    if (valorGlosado === 0 && itensPagosConta.length > 0) {
      valorGlosado = itensPagosConta.reduce((sum, ip) => sum + (ip.glosaItem || 0), 0);
    }

    const valorPendente = contaFat.valorFaturado - valorPago - valorGlosado;

    // Determinar status
    let status: 'pago' | 'parcial' | 'glosado' | 'pendente' = 'pendente';
    if (valorPago > 0 && valorGlosado === 0 && valorPendente <= 0.01) {
      status = 'pago';
      contasPagasCount++;
    } else if (valorPago > 0 && valorGlosado > 0) {
      status = 'parcial';
      contasParciaisCount++;
    } else if (valorGlosado > 0 && valorPago === 0) {
      status = 'glosado';
      contasGlosadasCount++;
    } else {
      contasPendentesCount++;
    }

    // Mapear itens com valores pagos/glosados
    const itensComPagamento = contaFat.itens.map((item: { codigo: string; descricao: string; tipo: string; quantidade: number; valorFaturado: number }) => {
      // Tentar encontrar item pago correspondente
      const itemPago = itensPagosConta.find(ip =>
        ip.procedimento === item.codigo || ip.material === item.codigo
      );

      const glosaItem = itemPago?.glosaItem || 0;
      const valorPagoItem = item.valorFaturado - glosaItem;

      return {
        ...item,
        valorPago: valorPagoItem > 0 ? valorPagoItem : 0,
        valorGlosado: glosaItem,
        motivoGlosa: itemPago?.motivoGlosa || null,
      };
    });

    totalFaturado += contaFat.valorFaturado;
    totalPago += valorPago;
    totalGlosado += valorGlosado;

    contas.push({
      nrConta: contaFat.nrConta,
      guia: contaFat.guia,
      convenio: contaFat.convenio,
      paciente: contaFat.paciente,
      dataConta: contaFat.dataConta,
      valorFaturado: contaFat.valorFaturado,
      valorPago,
      valorGlosado,
      status,
      itens: itensComPagamento,
    });
  }

  // Ordenar por valor faturado (maior primeiro)
  contas.sort((a, b) => b.valorFaturado - a.valorFaturado);

  return {
    contas,
    resumo: {
      totalContas: contas.length,
      totalFaturado,
      totalPago,
      totalGlosado,
      totalPendente: totalFaturado - totalPago - totalGlosado,
      contasPagas: contasPagasCount,
      contasParciais: contasParciaisCount,
      contasGlosadas: contasGlosadasCount,
      contasPendentes: contasPendentesCount,
    },
  };
}

/**
 * Busca convênios únicos das contas pagas Tasy
 */
export async function getConveniosContasPagasTasy(estabelecimentoId: number): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .selectDistinct({ convenio: contasPagasTasy.convenio })
    .from(contasPagasTasy)
    .where(eq(contasPagasTasy.estabelecimentoId, estabelecimentoId));

  return result
    .map(r => r.convenio)
    .filter((c): c is string => c !== null)
    .sort();
}


/**
 * Busca meses/anos disponíveis para filtro da tabela dadosTasy
 */
export async function getMesesDisponiveisTasy(estabelecimentoId: number): Promise<Array<{ mesAno: string; label: string }>> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .selectDistinct({ dataFaturado: dadosTasy.dataFaturado })
    .from(dadosTasy)
    .where(and(
      eq(dadosTasy.estabelecimentoId, estabelecimentoId),
      isNotNull(dadosTasy.dataFaturado)
    ))
    .limit(1000);

  // Extrair meses únicos e ordenar
  const mesesSet = new Set<string>();
  for (const r of result) {
    if (r.dataFaturado) {
      const data = new Date(r.dataFaturado);
      const mesAno = `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}`;
      mesesSet.add(mesAno);
    }
  }

  const meses = Array.from(mesesSet)
    .sort((a, b) => b.localeCompare(a)) // Ordenar do mais recente para o mais antigo
    .map(mesAno => {
      const [ano, mes] = mesAno.split('-');
      const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
      return {
        mesAno,
        label: `${meses[parseInt(mes) - 1]}/${ano}`
      };
    });

  return meses;
}


/**
 * Corrige arquivos que estão travados em status "processando" há mais de X minutos
 * Isso pode acontecer se o processamento em background falhar silenciosamente
 */
export async function corrigirArquivosTravados(minutosTimeout: number = 10): Promise<{ corrigidos: number }> {
  const db = await getDb();
  if (!db) return { corrigidos: 0 };

  // Calcular timestamp de timeout
  const timeoutDate = new Date(Date.now() - minutosTimeout * 60 * 1000);

  // Atualizar arquivos que estão processando há mais tempo que o timeout
  const result = await db
    .update(arquivos)
    .set({
      status: "erro",
      progresso: 0,
      itensProcessados: 0,
      totalItens: 0
    })
    .where(
      and(
        eq(arquivos.status, "processando"),
        lt(arquivos.updatedAt, timeoutDate)
      )
    );

  const corrigidos = (result as any)[0]?.affectedRows || 0;

  if (corrigidos > 0) {
    console.log(`[DB] Corrigidos ${corrigidos} arquivos travados em processando`);
  }

  return { corrigidos };
}

/**
 * Busca arquivos que estão em processamento
 */
export async function getArquivosProcessando(estabelecimentoId?: number): Promise<Array<{
  id: number;
  nome: string;
  progresso: number;
  itensProcessados: number;
  totalItens: number | null;
  updatedAt: Date;
}>> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(arquivos.status, "processando")];
  if (estabelecimentoId) {
    conditions.push(eq(arquivos.estabelecimentoId, estabelecimentoId));
  }

  const result = await db
    .select({
      id: arquivos.id,
      nome: arquivos.nome,
      progresso: arquivos.progresso,
      itensProcessados: arquivos.itensProcessados,
      totalItens: arquivos.totalItens,
      updatedAt: arquivos.updatedAt,
    })
    .from(arquivos)
    .where(and(...conditions));

  return result.map(r => ({
    ...r,
    progresso: r.progresso ?? 0,
    itensProcessados: r.itensProcessados ?? 0,
    updatedAt: r.updatedAt ?? new Date(),
  }));
}


// ============ NOVAS TABELAS TASY (PROCEDIMENTOS, MAT_MED, CONTAS) ============

/**
 * Insere um lote de procedimentos do Tasy
 */
export async function insertProcedimentosTasyBatch(
  registros: InsertProcedimentoTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; ignorados: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, ignorados: 0, erros: 0 };
  }

  let inseridos = 0;
  let erros = 0;

  // Inserir em lotes de 1000
  const BATCH_SIZE = 1000;

  for (let i = 0; i < registros.length; i += BATCH_SIZE) {
    const batch = registros.slice(i, i + BATCH_SIZE);

    try {
      await db.insert(procedimentosTasy).values(batch);
      inseridos += batch.length;
    } catch (error: any) {
      console.error('Erro no bulk insert procedimentosTasy:', error.message);
      // Tenta inserir um por um
      for (const registro of batch) {
        try {
          await db.insert(procedimentosTasy).values(registro);
          inseridos++;
        } catch (err: any) {
          console.error('Erro ao inserir procedimento:', err.message);
          erros++;
        }
      }
    }
  }

  return { inseridos, ignorados: 0, erros };
}

/**
 * Insere um lote de materiais/medicamentos do Tasy
 */
export async function insertMatMedTasyBatch(
  registros: InsertMatMedTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; ignorados: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, ignorados: 0, erros: 0 };
  }

  let inseridos = 0;
  let erros = 0;

  // Inserir em lotes de 1000
  const BATCH_SIZE = 1000;

  for (let i = 0; i < registros.length; i += BATCH_SIZE) {
    const batch = registros.slice(i, i + BATCH_SIZE);

    try {
      await db.insert(matMedTasy).values(batch);
      inseridos += batch.length;
    } catch (error: any) {
      console.error('Erro no bulk insert matMedTasy:', error.message);
      // Tenta inserir um por um
      for (const registro of batch) {
        try {
          await db.insert(matMedTasy).values(registro);
          inseridos++;
        } catch (err: any) {
          console.error('Erro ao inserir mat/med:', err.message);
          erros++;
        }
      }
    }
  }

  return { inseridos, ignorados: 0, erros };
}

/**
 * Cria a tabela contas_tasy a partir da junção de procedimentos e mat_med
 * Agrupa por nrInternoConta e Guia
 */
export async function gerarContasTasyUnificadas(
  estabelecimentoId: number,
  importacaoId: number
): Promise<{ contasCriadas: number; itensCriados: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  // 1. Buscar todos os procedimentos da importação
  const procedimentos = await db
    .select()
    .from(procedimentosTasy)
    .where(and(
      eq(procedimentosTasy.estabelecimentoId, estabelecimentoId),
      eq(procedimentosTasy.importacaoId, importacaoId)
    ));

  // 2. Buscar todos os mat/med da importação
  const matMed = await db
    .select()
    .from(matMedTasy)
    .where(and(
      eq(matMedTasy.estabelecimentoId, estabelecimentoId),
      eq(matMedTasy.importacaoId, importacaoId)
    ));

  // 3. Agrupar por nrInternoConta + Guia
  const contasMap = new Map<string, {
    nrInternoConta: string;
    guia: string | null;
    atendimento: string | null;
    dataFaturado: Date | null;
    convenio: string | null;
    paciente: string | null;
    dataConta: Date | null;
    setor: string | null;
    protocolo: string | null;
    statusProtocolo: string | null;
    procedimentos: typeof procedimentos;
    matMed: typeof matMed;
  }>();

  // Processar procedimentos
  for (const proc of procedimentos) {
    const chave = `${proc.nrInternoConta || ''}|${proc.guia || ''}`;

    if (!contasMap.has(chave)) {
      contasMap.set(chave, {
        nrInternoConta: proc.nrInternoConta || '',
        guia: proc.guia,
        atendimento: proc.atendimento,
        dataFaturado: proc.dataFaturado,
        convenio: proc.convenio,
        paciente: proc.paciente,
        dataConta: proc.dataConta,
        setor: proc.setor,
        protocolo: proc.protocolo,
        statusProtocolo: proc.statusProtocolo,
        procedimentos: [],
        matMed: [],
      });
    }

    contasMap.get(chave)!.procedimentos.push(proc);
  }

  // Processar mat/med
  for (const item of matMed) {
    const chave = `${item.nrInternoConta || ''}|${item.guia || ''}`;

    if (!contasMap.has(chave)) {
      contasMap.set(chave, {
        nrInternoConta: item.nrInternoConta || '',
        guia: item.guia,
        atendimento: item.atendimento,
        dataFaturado: item.dataFaturado,
        convenio: item.convenio,
        paciente: item.paciente,
        dataConta: item.dataConta,
        setor: item.setor,
        protocolo: item.protocolo,
        statusProtocolo: item.statusProtocolo,
        procedimentos: [],
        matMed: [],
      });
    }

    contasMap.get(chave)!.matMed.push(item);
  }

  // 4. Criar registros na tabela contas_tasy
  let contasCriadas = 0;
  let itensCriados = 0;

  for (const conta of Array.from(contasMap.values())) {
    // Calcular totais
    const totalProcedimentos = conta.procedimentos.length;
    const valorTotalProcedimentos = conta.procedimentos.reduce(
      (sum: number, p: any) => sum + parseFloat(p.valorTotal?.toString() || '0'), 0
    );
    const totalMatMed = conta.matMed.length;
    const valorTotalMatMed = conta.matMed.reduce(
      (sum: number, m: any) => sum + parseFloat(m.valorTotal?.toString() || '0'), 0
    );
    const valorTotalConta = valorTotalProcedimentos + valorTotalMatMed;

    // Inserir conta
    const resultConta = await db.insert(contasTasy).values({
      estabelecimentoId,
      importacaoId,
      nrInternoConta: conta.nrInternoConta,
      guia: conta.guia,
      atendimento: conta.atendimento,
      dataFaturado: conta.dataFaturado,
      convenio: conta.convenio,
      paciente: conta.paciente,
      dataConta: conta.dataConta,
      setor: conta.setor,
      protocolo: conta.protocolo,
      statusProtocolo: conta.statusProtocolo,
      totalProcedimentos,
      valorTotalProcedimentos: valorTotalProcedimentos.toFixed(4),
      totalMatMed,
      valorTotalMatMed: valorTotalMatMed.toFixed(4),
      valorTotalConta: valorTotalConta.toFixed(4),
      status: 'faturada',
    });

    const contaId = Number((resultConta as any)[0].insertId);
    contasCriadas++;

    // Inserir itens da conta (procedimentos)
    for (const proc of conta.procedimentos) {
      await db.insert(itensContaTasy).values({
        contaTasyId: contaId,
        tipoItem: 'procedimento',
        itemOriginalId: proc.id,
        codigo: proc.codigo,
        descricao: proc.descricao,
        quantidade: proc.quantidade,
        valorUnitario: proc.valorUnitario,
        valorTotal: proc.valorTotal,
        medico: proc.medico,
        crm: proc.crm,
        statusPagamento: 'pendente',
      });
      itensCriados++;
    }

    // Inserir itens da conta (mat/med)
    for (const item of conta.matMed) {
      await db.insert(itensContaTasy).values({
        contaTasyId: contaId,
        tipoItem: item.tipoItem || 'material',
        itemOriginalId: item.id,
        codigo: item.codigo,
        descricao: item.descricao,
        quantidade: item.quantidade,
        valorUnitario: item.valorUnitario,
        valorTotal: item.valorTotal,
        statusPagamento: 'pendente',
      });
      itensCriados++;
    }
  }

  return { contasCriadas, itensCriados };
}

/**
 * Busca contas unificadas do Tasy
 */
export async function getContasTasy(
  estabelecimentoId: number,
  filtros?: {
    convenio?: string;
    guia?: string;
    nrInternoConta?: string;
    status?: string;
    dataInicio?: Date;
    dataFim?: Date;
    mesReferencia?: number; // 1-12
    anoReferencia?: number; // Ex: 2025
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(contasTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.convenio) {
    conditions.push(eq(contasTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditions.push(eq(contasTasy.guia, filtros.guia));
  }
  if (filtros?.nrInternoConta) {
    conditions.push(eq(contasTasy.nrInternoConta, filtros.nrInternoConta));
  }
  if (filtros?.status) {
    conditions.push(eq(contasTasy.status, filtros.status as any));
  }
  if (filtros?.dataInicio) {
    conditions.push(sql`${contasTasy.dataFaturado} >= ${filtros.dataInicio}`);
  }
  if (filtros?.dataFim) {
    conditions.push(sql`${contasTasy.dataFaturado} <= ${filtros.dataFim}`);
  }

  // Filtrar por mês e ano de referência (baseado na data de faturamento)
  if (filtros?.mesReferencia && filtros?.anoReferencia) {
    conditions.push(sql`MONTH(${contasTasy.dataFaturado}) = ${filtros.mesReferencia}`);
    conditions.push(sql`YEAR(${contasTasy.dataFaturado}) = ${filtros.anoReferencia}`);
  } else if (filtros?.mesReferencia) {
    conditions.push(sql`MONTH(${contasTasy.dataFaturado}) = ${filtros.mesReferencia}`);
  } else if (filtros?.anoReferencia) {
    conditions.push(sql`YEAR(${contasTasy.dataFaturado}) = ${filtros.anoReferencia}`);
  }

  return db
    .select()
    .from(contasTasy)
    .where(and(...conditions))
    .orderBy(desc(contasTasy.dataFaturado))
    .limit(filtros?.limite || 100)
    .offset(filtros?.offset || 0);
}

/**
 * Busca itens de uma conta Tasy
 */
export async function getItensContaTasy(contaTasyId: number): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(itensContaTasy)
    .where(eq(itensContaTasy.contaTasyId, contaTasyId))
    .orderBy(itensContaTasy.tipoItem, itensContaTasy.codigo);
}

/**
 * Busca procedimentos do Tasy
 */
export async function getProcedimentosTasy(
  estabelecimentoId: number,
  filtros?: {
    importacaoId?: number;
    convenio?: string;
    guia?: string;
    atendimento?: string;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(procedimentosTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.importacaoId) {
    conditions.push(eq(procedimentosTasy.importacaoId, filtros.importacaoId));
  }
  if (filtros?.convenio) {
    conditions.push(eq(procedimentosTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditions.push(eq(procedimentosTasy.guia, filtros.guia));
  }
  if (filtros?.atendimento) {
    conditions.push(eq(procedimentosTasy.atendimento, filtros.atendimento));
  }

  return db
    .select()
    .from(procedimentosTasy)
    .where(and(...conditions))
    .orderBy(desc(procedimentosTasy.dataFaturado))
    .limit(filtros?.limite || 100)
    .offset(filtros?.offset || 0);
}

/**
 * Busca materiais/medicamentos do Tasy
 */
export async function getMatMedTasy(
  estabelecimentoId: number,
  filtros?: {
    importacaoId?: number;
    convenio?: string;
    guia?: string;
    atendimento?: string;
    tipoItem?: 'material' | 'medicamento';
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(matMedTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.importacaoId) {
    conditions.push(eq(matMedTasy.importacaoId, filtros.importacaoId));
  }
  if (filtros?.convenio) {
    conditions.push(eq(matMedTasy.convenio, filtros.convenio));
  }
  if (filtros?.guia) {
    conditions.push(eq(matMedTasy.guia, filtros.guia));
  }
  if (filtros?.atendimento) {
    conditions.push(eq(matMedTasy.atendimento, filtros.atendimento));
  }
  if (filtros?.tipoItem) {
    conditions.push(eq(matMedTasy.tipoItem, filtros.tipoItem));
  }

  return db
    .select()
    .from(matMedTasy)
    .where(and(...conditions))
    .orderBy(desc(matMedTasy.dataFaturado))
    .limit(filtros?.limite || 100)
    .offset(filtros?.offset || 0);
}

/**
 * Limpa dados de uma importação específica das novas tabelas
 */
export async function limparDadosImportacaoTasy(importacaoId: number): Promise<void> {
  const db = await getDb();
  if (!db) return;

  // Buscar contas da importação para deletar itens
  const contas = await db
    .select({ id: contasTasy.id })
    .from(contasTasy)
    .where(eq(contasTasy.importacaoId, importacaoId));

  // Deletar itens das contas
  if (contas.length > 0) {
    const contaIds = contas.map(c => c.id);
    await db.delete(itensContaTasy).where(inArray(itensContaTasy.contaTasyId, contaIds));
  }

  // Deletar contas
  await db.delete(contasTasy).where(eq(contasTasy.importacaoId, importacaoId));

  // Deletar procedimentos
  await db.delete(procedimentosTasy).where(eq(procedimentosTasy.importacaoId, importacaoId));

  // Deletar mat/med
  await db.delete(matMedTasy).where(eq(matMedTasy.importacaoId, importacaoId));
}


// ============ RESULTADOS CONCILIAÇÃO TASY ============

/**
 * Interface para dados de resultado da conciliação
 */
interface DadosConciliacao {
  estabelecimentoId: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  totalContas: number;
  contasOk: number;
  contasComGlosa: number;
  contasDivergentes: number;
  contasNaoEncontradas: number;
  valorTotalTasy: number;
  valorTotalPago: number;
  valorTotalGlosado: number;
  valorDiferenca: number;
  percentualGlosa: number;
  percentualRecebido: number;
  userId: number;
  observacoes?: string;
}

interface ItemConciliacaoTasy {
  contaTasyId: number;
  nrInternoConta: string;
  guia: string;
  paciente: string;
  dataInternacao?: Date;
  valorTasy: number;
  valorPago: number;
  valorGlosado: number;
  valorDiferenca: number;
  statusConciliacao: 'ok' | 'glosa' | 'divergente' | 'nao_encontrado';
  totalProcedimentos: number;
  totalMatMed: number;
  demonstrativoItemId?: number;
}

interface DetalheItemConciliacao {
  tipoItem: 'procedimento' | 'material' | 'medicamento';
  codigo: string;
  descricao: string;
  quantidadeTasy: number;
  valorUnitarioTasy: number;
  valorTotalTasy: number;
  quantidadePaga?: number;
  valorUnitarioPago?: number;
  valorTotalPago?: number;
  valorGlosado?: number;
  codigoGlosa?: string;
  motivoGlosa?: string;
  statusItem: 'ok' | 'pago' | 'glosado' | 'parcial' | 'nao_encontrado';
}

/**
 * Salva o resultado de uma conciliação Tasy
 */
export async function salvarResultadoConciliacao(
  dados: DadosConciliacao,
  itens: ItemConciliacaoTasy[],
  detalhesItens: Map<number, DetalheItemConciliacao[]>
): Promise<{ id: number; success: boolean }> {
  const db = await getDb();
  if (!db) return { id: 0, success: false };

  try {
    console.log('[salvarResultadoConciliacao] Iniciando salvamento...');
    console.log('[salvarResultadoConciliacao] Dados:', JSON.stringify(dados));
    console.log('[salvarResultadoConciliacao] Total de itens a salvar:', itens.length);

    // Inserir resultado principal
    const [resultado] = await db.insert(resultadosConciliacaoTasy).values({
      estabelecimentoId: dados.estabelecimentoId,
      convenioId: dados.convenioId,
      mesReferencia: dados.mesReferencia,
      anoReferencia: dados.anoReferencia,
      totalContas: dados.totalContas,
      contasOk: dados.contasOk,
      contasComGlosa: dados.contasComGlosa,
      contasDivergentes: dados.contasDivergentes,
      contasNaoEncontradas: dados.contasNaoEncontradas,
      valorTotalTasy: dados.valorTotalTasy.toFixed(2),
      valorTotalPago: dados.valorTotalPago.toFixed(2),
      valorTotalGlosado: dados.valorTotalGlosado.toFixed(2),
      valorDiferenca: dados.valorDiferenca.toFixed(2),
      percentualGlosa: dados.percentualGlosa.toFixed(2),
      percentualRecebido: dados.percentualRecebido.toFixed(2),
      userId: dados.userId,
      observacoes: dados.observacoes,
    });

    const resultadoId = (resultado as any).insertId;

    console.log('[salvarResultadoConciliacao] Itens recebidos:', itens.length);

    // Inserir itens em lotes de 500
    const batchSize = 500;
    for (let i = 0; i < itens.length; i += batchSize) {
      const batch = itens.slice(i, i + batchSize);
      console.log(`[salvarResultadoConciliacao] Inserindo batch ${i / batchSize + 1}, tamanho: ${batch.length}`);
      const insertedItens = await db.insert(itensConciliacaoTasy).values(
        batch.map(item => ({
          resultadoConciliacaoId: resultadoId,
          contaTasyId: item.contaTasyId,
          nrInternoConta: item.nrInternoConta,
          guia: item.guia,
          paciente: item.paciente,
          dataInternacao: item.dataInternacao,
          valorTasy: item.valorTasy.toFixed(2),
          valorPago: item.valorPago.toFixed(2),
          valorGlosado: item.valorGlosado.toFixed(2),
          valorDiferenca: item.valorDiferenca.toFixed(2),
          statusConciliacao: item.statusConciliacao,
          totalProcedimentos: item.totalProcedimentos,
          totalMatMed: item.totalMatMed,
          demonstrativoItemId: item.demonstrativoItemId,
        }))
      );

      // Inserir detalhes dos itens
      const detalhesParaInserir: any[] = [];
      for (let j = 0; j < batch.length; j++) {
        const itemIndex = i + j;
        const detalhes = detalhesItens.get(itemIndex);
        if (detalhes && detalhes.length > 0) {
          // Calcular o ID do item inserido
          const itemConciliacaoId = (insertedItens as any).insertId + j;
          detalhes.forEach(detalhe => {
            detalhesParaInserir.push({
              itemConciliacaoId,
              tipoItem: detalhe.tipoItem,
              codigo: detalhe.codigo,
              descricao: detalhe.descricao,
              quantidadeTasy: detalhe.quantidadeTasy?.toFixed(4),
              valorUnitarioTasy: detalhe.valorUnitarioTasy?.toFixed(4),
              valorTotalTasy: detalhe.valorTotalTasy?.toFixed(4),
              quantidadePaga: detalhe.quantidadePaga?.toFixed(4),
              valorUnitarioPago: detalhe.valorUnitarioPago?.toFixed(4),
              valorTotalPago: detalhe.valorTotalPago?.toFixed(4),
              valorGlosado: detalhe.valorGlosado?.toFixed(4),
              codigoGlosa: detalhe.codigoGlosa,
              motivoGlosa: detalhe.motivoGlosa,
              statusItem: detalhe.statusItem,
            });
          });
        }
      }

      // Inserir detalhes em lotes
      if (detalhesParaInserir.length > 0) {
        for (let k = 0; k < detalhesParaInserir.length; k += batchSize) {
          const detalheBatch = detalhesParaInserir.slice(k, k + batchSize);
          await db.insert(detalhesItensConciliacaoTasy).values(detalheBatch);
        }
      }
    }

    return { id: resultadoId, success: true };
  } catch (error) {
    console.error('[salvarResultadoConciliacao] Erro:', error);
    return { id: 0, success: false };
  }
}

/**
 * Lista histórico de conciliações de um estabelecimento
 */
export async function listarHistoricoConciliacoes(
  estabelecimentoId: number,
  filtros?: {
    convenioId?: number;
    mesReferencia?: number;
    anoReferencia?: number;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(resultadosConciliacaoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.convenioId) {
    conditions.push(eq(resultadosConciliacaoTasy.convenioId, filtros.convenioId));
  }
  if (filtros?.mesReferencia) {
    conditions.push(eq(resultadosConciliacaoTasy.mesReferencia, filtros.mesReferencia));
  }
  if (filtros?.anoReferencia) {
    conditions.push(eq(resultadosConciliacaoTasy.anoReferencia, filtros.anoReferencia));
  }

  const resultados = await db
    .select({
      id: resultadosConciliacaoTasy.id,
      estabelecimentoId: resultadosConciliacaoTasy.estabelecimentoId,
      convenioId: resultadosConciliacaoTasy.convenioId,
      mesReferencia: resultadosConciliacaoTasy.mesReferencia,
      anoReferencia: resultadosConciliacaoTasy.anoReferencia,
      totalContas: resultadosConciliacaoTasy.totalContas,
      contasOk: resultadosConciliacaoTasy.contasOk,
      contasComGlosa: resultadosConciliacaoTasy.contasComGlosa,
      contasDivergentes: resultadosConciliacaoTasy.contasDivergentes,
      contasNaoEncontradas: resultadosConciliacaoTasy.contasNaoEncontradas,
      valorTotalTasy: resultadosConciliacaoTasy.valorTotalTasy,
      valorTotalPago: resultadosConciliacaoTasy.valorTotalPago,
      valorTotalGlosado: resultadosConciliacaoTasy.valorTotalGlosado,
      valorDiferenca: resultadosConciliacaoTasy.valorDiferenca,
      percentualGlosa: resultadosConciliacaoTasy.percentualGlosa,
      percentualRecebido: resultadosConciliacaoTasy.percentualRecebido,
      userId: resultadosConciliacaoTasy.userId,
      observacoes: resultadosConciliacaoTasy.observacoes,
      createdAt: resultadosConciliacaoTasy.createdAt,
    })
    .from(resultadosConciliacaoTasy)
    .where(and(...conditions))
    .orderBy(desc(resultadosConciliacaoTasy.createdAt))
    .limit(filtros?.limite || 50)
    .offset(filtros?.offset || 0);

  // Buscar nome do convênio para cada resultado
  const resultadosComConvenio = await Promise.all(
    resultados.map(async (r) => {
      let convenioNome = 'Todos os convênios';
      if (r.convenioId) {
        const [convenio] = await db
          .select({ nome: convenios.nome })
          .from(convenios)
          .where(eq(convenios.id, r.convenioId))
          .limit(1);
        if (convenio) {
          convenioNome = convenio.nome;
        }
      }
      return { ...r, convenioNome };
    })
  );

  return resultadosComConvenio;
}

/**
 * Busca detalhes de uma conciliação específica
 */
export async function getDetalhesConciliacao(
  resultadoId: number,
  filtros?: {
    statusConciliacao?: string;
    busca?: string;
    limite?: number;
    offset?: number;
  }
): Promise<{ resultado: any; itens: any[]; total: number }> {
  const db = await getDb();
  if (!db) return { resultado: null, itens: [], total: 0 };

  // Buscar resultado principal
  const [resultado] = await db
    .select()
    .from(resultadosConciliacaoTasy)
    .where(eq(resultadosConciliacaoTasy.id, resultadoId))
    .limit(1);

  if (!resultado) {
    return { resultado: null, itens: [], total: 0 };
  }

  // Buscar itens com filtros
  const conditions: SQL[] = [eq(itensConciliacaoTasy.resultadoConciliacaoId, resultadoId)];

  if (filtros?.statusConciliacao) {
    conditions.push(eq(itensConciliacaoTasy.statusConciliacao, filtros.statusConciliacao as any));
  }
  if (filtros?.busca) {
    conditions.push(
      or(
        like(itensConciliacaoTasy.paciente, `%${filtros.busca}%`),
        like(itensConciliacaoTasy.guia, `%${filtros.busca}%`),
        like(itensConciliacaoTasy.nrInternoConta, `%${filtros.busca}%`)
      ) as SQL
    );
  }

  // Contar total
  const [{ total }] = await db
    .select({ total: count() })
    .from(itensConciliacaoTasy)
    .where(and(...conditions));

  // Buscar itens
  const itens = await db
    .select()
    .from(itensConciliacaoTasy)
    .where(and(...conditions))
    .orderBy(desc(itensConciliacaoTasy.valorDiferenca))
    .limit(filtros?.limite || 50)
    .offset(filtros?.offset || 0);

  return { resultado, itens, total };
}

/**
 * Busca detalhes dos itens de uma conta conciliada
 */
export async function getDetalhesItemConciliacao(itemConciliacaoId: number): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(detalhesItensConciliacaoTasy)
    .where(eq(detalhesItensConciliacaoTasy.itemConciliacaoId, itemConciliacaoId))
    .orderBy(detalhesItensConciliacaoTasy.tipoItem, detalhesItensConciliacaoTasy.codigo);
}

/**
 * Exclui uma conciliação e todos os seus dados relacionados
 */
export async function excluirConciliacao(resultadoId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  try {
    // Buscar itens da conciliação
    const itens = await db
      .select({ id: itensConciliacaoTasy.id })
      .from(itensConciliacaoTasy)
      .where(eq(itensConciliacaoTasy.resultadoConciliacaoId, resultadoId));

    // Excluir detalhes dos itens
    if (itens.length > 0) {
      const itemIds = itens.map(i => i.id);
      await db.delete(detalhesItensConciliacaoTasy).where(inArray(detalhesItensConciliacaoTasy.itemConciliacaoId, itemIds));
    }

    // Excluir itens
    await db.delete(itensConciliacaoTasy).where(eq(itensConciliacaoTasy.resultadoConciliacaoId, resultadoId));

    // Excluir resultado
    await db.delete(resultadosConciliacaoTasy).where(eq(resultadosConciliacaoTasy.id, resultadoId));

    return true;
  } catch (error) {
    console.error('[excluirConciliacao] Erro:', error);
    return false;
  }
}

/**
 * Busca estatísticas de evolução das conciliações ao longo do tempo
 */
export async function getEvolucaoConciliacoes(
  estabelecimentoId: number,
  meses: number = 6
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  // Buscar últimas conciliações agrupadas por mês/ano
  const resultados = await db
    .select({
      mesReferencia: resultadosConciliacaoTasy.mesReferencia,
      anoReferencia: resultadosConciliacaoTasy.anoReferencia,
      totalContas: sql<number>`SUM(${resultadosConciliacaoTasy.totalContas})`,
      contasOk: sql<number>`SUM(${resultadosConciliacaoTasy.contasOk})`,
      contasComGlosa: sql<number>`SUM(${resultadosConciliacaoTasy.contasComGlosa})`,
      contasDivergentes: sql<number>`SUM(${resultadosConciliacaoTasy.contasDivergentes})`,
      contasNaoEncontradas: sql<number>`SUM(${resultadosConciliacaoTasy.contasNaoEncontradas})`,
      valorTotalTasy: sql<number>`SUM(${resultadosConciliacaoTasy.valorTotalTasy})`,
      valorTotalPago: sql<number>`SUM(${resultadosConciliacaoTasy.valorTotalPago})`,
      valorTotalGlosado: sql<number>`SUM(${resultadosConciliacaoTasy.valorTotalGlosado})`,
    })
    .from(resultadosConciliacaoTasy)
    .where(eq(resultadosConciliacaoTasy.estabelecimentoId, estabelecimentoId))
    .groupBy(resultadosConciliacaoTasy.mesReferencia, resultadosConciliacaoTasy.anoReferencia)
    .orderBy(desc(resultadosConciliacaoTasy.anoReferencia), desc(resultadosConciliacaoTasy.mesReferencia))
    .limit(meses);

  return resultados;
}


/**
 * Lista prestadores executantes únicos para filtro
 * Inclui informações do estabelecimento vinculado quando disponível
 */
export async function listarPrestadoresExecutantes(filters?: {
  estabelecimentoId?: number;
  convenioId?: number;
}): Promise<{ codigo: string; quantidade: number; estabelecimentoVinculado?: string; estabelecimentoVinculadoId?: number }[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions = [];

  // Filtrar apenas procedimentos com codigoPrestadorExecutante preenchido
  conditions.push(isNotNull(faturamentoTiss.nomeProf));
  conditions.push(sql`${faturamentoTiss.nomeProf} != ''`);

  // Filtrar por estabelecimento se informado
  if (filters?.estabelecimentoId) {
    conditions.push(eq(arquivos.estabelecimentoId, filters.estabelecimentoId));
  }

  // Filtrar por convênio se informado
  if (filters?.convenioId) {
    conditions.push(eq(arquivos.convenioId, filters.convenioId));
  }

  const result = await db
    .select({
      codigo: faturamentoTiss.nomeProf,
      quantidade: sql<number>`COUNT(*)`,
    })
    .from(faturamentoTiss)
    .innerJoin(arquivos, eq(faturamentoTiss.arquivoId, arquivos.id))
    .where(and(...conditions))
    .groupBy(faturamentoTiss.nomeProf)
    .orderBy(desc(sql`COUNT(*)`));

  // Buscar informações de estabelecimento vinculado para cada prestador
  const prestadoresComInfo = await Promise.all(
    result.map(async (r) => {
      const prestadorCadastrado = await getPrestadorPorCodigo(r.codigo || '', filters?.convenioId);
      return {
        codigo: r.codigo || '',
        quantidade: Number(r.quantidade) || 0,
        estabelecimentoVinculado: prestadorCadastrado?.estabelecimentoNome,
        estabelecimentoVinculadoId: prestadorCadastrado?.estabelecimentoId,
      };
    })
  );

  return prestadoresComInfo;
}


// ============ CONVÊNIO-ESTABELECIMENTO-PRESTADOR FUNCTIONS ============

/**
 * Lista todos os prestadores de um convênio
 */
export async function listarPrestadoresPorConvenio(convenioId: number): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: convenioEstabelecimentoPrestador.id,
      convenioId: convenioEstabelecimentoPrestador.convenioId,
      estabelecimentoId: convenioEstabelecimentoPrestador.estabelecimentoId,
      codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador,
      nomePrestador: convenioEstabelecimentoPrestador.nomePrestador,
      ativo: convenioEstabelecimentoPrestador.ativo,
      estabelecimentoNome: estabelecimentos.nome,
    })
    .from(convenioEstabelecimentoPrestador)
    .innerJoin(estabelecimentos, eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentos.id))
    .where(eq(convenioEstabelecimentoPrestador.convenioId, convenioId))
    .orderBy(estabelecimentos.nome);

  return result;
}

/**
 * Lista todos os prestadores de um estabelecimento
 */
export async function listarPrestadoresPorEstabelecimento(estabelecimentoId: number): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: convenioEstabelecimentoPrestador.id,
      convenioId: convenioEstabelecimentoPrestador.convenioId,
      estabelecimentoId: convenioEstabelecimentoPrestador.estabelecimentoId,
      codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador,
      nomePrestador: convenioEstabelecimentoPrestador.nomePrestador,
      ativo: convenioEstabelecimentoPrestador.ativo,
      convenioNome: convenios.nome,
    })
    .from(convenioEstabelecimentoPrestador)
    .innerJoin(convenios, eq(convenioEstabelecimentoPrestador.convenioId, convenios.id))
    .where(eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentoId))
    .orderBy(convenios.nome);

  return result;
}

/**
 * Busca um prestador por convênio e estabelecimento
 */
export async function getPrestadorPorConvenioEstabelecimento(
  convenioId: number,
  estabelecimentoId: number
): Promise<any | null> {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(convenioEstabelecimentoPrestador)
    .where(
      and(
        eq(convenioEstabelecimentoPrestador.convenioId, convenioId),
        eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentoId)
      )
    )
    .limit(1);

  return result[0] || null;
}

/**
 * Busca um prestador pelo código
 */
export async function getPrestadorPorCodigo(
  codigoPrestador: string,
  convenioId?: number
): Promise<any | null> {
  const db = await getDb();
  if (!db) return null;

  const conditions = [eq(convenioEstabelecimentoPrestador.codigoPrestador, codigoPrestador)];

  if (convenioId) {
    conditions.push(eq(convenioEstabelecimentoPrestador.convenioId, convenioId));
  }

  const result = await db
    .select({
      id: convenioEstabelecimentoPrestador.id,
      convenioId: convenioEstabelecimentoPrestador.convenioId,
      estabelecimentoId: convenioEstabelecimentoPrestador.estabelecimentoId,
      codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador,
      nomePrestador: convenioEstabelecimentoPrestador.nomePrestador,
      ativo: convenioEstabelecimentoPrestador.ativo,
      convenioNome: convenios.nome,
      estabelecimentoNome: estabelecimentos.nome,
    })
    .from(convenioEstabelecimentoPrestador)
    .innerJoin(convenios, eq(convenioEstabelecimentoPrestador.convenioId, convenios.id))
    .innerJoin(estabelecimentos, eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentos.id))
    .where(and(...conditions))
    .limit(1);

  return result[0] || null;
}

/**
 * Cria ou atualiza um prestador para convênio/estabelecimento
 * Permite múltiplos prestadores por convênio/estabelecimento (ex: lab + médico)
 * A unicidade é por convenioId + estabelecimentoId + codigoPrestador
 */
export async function upsertPrestadorConvenioEstabelecimento(data: {
  convenioId: number;
  estabelecimentoId: number;
  codigoPrestador: string;
  nomePrestador?: string;
}): Promise<{ id: number; created: boolean }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Verificar se já existe o MESMO código para este convênio/estabelecimento
  const [existente] = await db
    .select()
    .from(convenioEstabelecimentoPrestador)
    .where(
      and(
        eq(convenioEstabelecimentoPrestador.convenioId, data.convenioId),
        eq(convenioEstabelecimentoPrestador.estabelecimentoId, data.estabelecimentoId),
        eq(convenioEstabelecimentoPrestador.codigoPrestador, data.codigoPrestador)
      )
    )
    .limit(1);

  if (existente) {
    // Atualizar nome se já existe o mesmo código
    await db
      .update(convenioEstabelecimentoPrestador)
      .set({
        nomePrestador: data.nomePrestador,
      })
      .where(eq(convenioEstabelecimentoPrestador.id, existente.id));

    return { id: existente.id, created: false };
  } else {
    // Criar novo - permite múltiplos códigos para o mesmo convênio/estabelecimento
    const result = await db
      .insert(convenioEstabelecimentoPrestador)
      .values({
        convenioId: data.convenioId,
        estabelecimentoId: data.estabelecimentoId,
        codigoPrestador: data.codigoPrestador,
        nomePrestador: data.nomePrestador,
      });

    return { id: Number(result[0].insertId), created: true };
  }
}

/**
 * Exclui um prestador
 */
export async function excluirPrestadorConvenioEstabelecimento(id: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;

  await db
    .delete(convenioEstabelecimentoPrestador)
    .where(eq(convenioEstabelecimentoPrestador.id, id));

  return true;
}

/**
 * Lista todos os prestadores (para administração)
 */
export async function listarTodosPrestadores(): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      id: convenioEstabelecimentoPrestador.id,
      convenioId: convenioEstabelecimentoPrestador.convenioId,
      estabelecimentoId: convenioEstabelecimentoPrestador.estabelecimentoId,
      codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador,
      nomePrestador: convenioEstabelecimentoPrestador.nomePrestador,
      ativo: convenioEstabelecimentoPrestador.ativo,
      convenioNome: convenios.nome,
      estabelecimentoNome: estabelecimentos.nome,
    })
    .from(convenioEstabelecimentoPrestador)
    .innerJoin(convenios, eq(convenioEstabelecimentoPrestador.convenioId, convenios.id))
    .innerJoin(estabelecimentos, eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentos.id))
    .orderBy(convenios.nome, estabelecimentos.nome);

  return result;
}


// ============ FATURADO TASY (NOVA TABELA UNIFICADA) ============

/**
 * Insere um lote de registros do Faturado Tasy
 */
export async function insertFaturadoTasyBatch(
  registros: InsertFaturadoTasy[],
  estabelecimentoId: number
): Promise<{ inseridos: number; ignorados: number; erros: number }> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');

  if (registros.length === 0) {
    return { inseridos: 0, ignorados: 0, erros: 0 };
  }

  let inseridos = 0;
  let erros = 0;

  // Inserir em lotes de 1000 registros
  const BATCH_INSERT = 1000;

  for (let i = 0; i < registros.length; i += BATCH_INSERT) {
    const batch = registros.slice(i, i + BATCH_INSERT);

    try {
      await db.insert(faturadoTasy).values(batch);
      inseridos += batch.length;
    } catch (error: any) {
      console.error('Erro no bulk insert faturadoTasy:', error.message);

      // Tenta inserir um por um
      for (const registro of batch) {
        try {
          await db.insert(faturadoTasy).values(registro);
          inseridos++;
        } catch (err: any) {
          console.error('Erro ao inserir registro:', err.message);
          erros++;
        }
      }
    }
  }

  return { inseridos, ignorados: 0, erros };
}

/**
 * Busca dados do Faturado Tasy com filtros
 */
export async function getFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
    tipoItem?: 'PROC/TAXA' | 'MAT/MED';
    protocolo?: string;
    atend?: string;
    conta?: string;
    cdItem?: string;
    descricao?: string;
    comGlosa?: boolean;
    comPagamento?: boolean;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.tipoItem) {
    conditions.push(eq(faturadoTasy.tipoItem, filtros.tipoItem));
  }
  if (filtros?.protocolo) {
    conditions.push(sql`${faturadoTasy.protocolo} LIKE ${`%${filtros.protocolo}%`}`);
  }
  if (filtros?.atend) {
    conditions.push(eq(faturadoTasy.atend, filtros.atend));
  }
  if (filtros?.conta) {
    conditions.push(eq(faturadoTasy.conta, filtros.conta));
  }
  if (filtros?.cdItem) {
    conditions.push(eq(faturadoTasy.cdItem, filtros.cdItem));
  }
  if (filtros?.descricao) {
    conditions.push(sql`${faturadoTasy.descricao} LIKE ${`%${filtros.descricao}%`}`);
  }
  if (filtros?.comGlosa) {
    conditions.push(sql`${faturadoTasy.vlGlosa} > 0`);
  }
  if (filtros?.comPagamento) {
    conditions.push(sql`${faturadoTasy.vlPago} > 0`);
  }

  const result = await db
    .select()
    .from(faturadoTasy)
    .where(and(...conditions))
    .orderBy(desc(faturadoTasy.createdAt))
    .limit(filtros?.limite || 100)
    .offset(filtros?.offset || 0);

  return result;
}

/**
 * Conta registros do Faturado Tasy
 */
export async function contarFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
    tipoItem?: 'PROC/TAXA' | 'MAT/MED';
    comGlosa?: boolean;
    comPagamento?: boolean;
  }
): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.tipoItem) {
    conditions.push(eq(faturadoTasy.tipoItem, filtros.tipoItem));
  }
  if (filtros?.comGlosa) {
    conditions.push(sql`${faturadoTasy.vlGlosa} > 0`);
  }
  if (filtros?.comPagamento) {
    conditions.push(sql`${faturadoTasy.vlPago} > 0`);
  }

  const [result] = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(faturadoTasy)
    .where(and(...conditions));

  return result?.count || 0;
}

/**
 * Busca estatísticas do Faturado Tasy
 */
export async function getEstatisticasFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
  }
): Promise<{
  totalRegistros: number;
  totalProcTaxa: number;
  totalMatMed: number;
  valorFaturado: number;
  valorAReceber: number;
  valorPago: number;
  valorGlosa: number;
  totalConvenios: number;
  totalCompetencias: number;
}> {
  const db = await getDb();
  if (!db) return {
    totalRegistros: 0,
    totalProcTaxa: 0,
    totalMatMed: 0,
    valorFaturado: 0,
    valorAReceber: 0,
    valorPago: 0,
    valorGlosa: 0,
    totalConvenios: 0,
    totalCompetencias: 0,
  };

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }

  const [result] = await db
    .select({
      totalRegistros: sql<number>`COUNT(*)`,
      totalProcTaxa: sql<number>`SUM(CASE WHEN ${faturadoTasy.tipoItem} = 'PROC/TAXA' THEN 1 ELSE 0 END)`,
      totalMatMed: sql<number>`SUM(CASE WHEN ${faturadoTasy.tipoItem} = 'MAT/MED' THEN 1 ELSE 0 END)`,
      valorFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      valorAReceber: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.aReceber} AS DECIMAL(15,2))), 0)`,
      valorPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      valorGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalConvenios: sql<number>`COUNT(DISTINCT ${faturadoTasy.convenio})`,
      totalCompetencias: sql<number>`COUNT(DISTINCT ${faturadoTasy.competencia})`,
    })
    .from(faturadoTasy)
    .where(and(...conditions));

  return {
    totalRegistros: result?.totalRegistros || 0,
    totalProcTaxa: result?.totalProcTaxa || 0,
    totalMatMed: result?.totalMatMed || 0,
    valorFaturado: result?.valorFaturado || 0,
    valorAReceber: result?.valorAReceber || 0,
    valorPago: result?.valorPago || 0,
    valorGlosa: result?.valorGlosa || 0,
    totalConvenios: result?.totalConvenios || 0,
    totalCompetencias: result?.totalCompetencias || 0,
  };
}

/**
 * Lista competências disponíveis no Faturado Tasy (agrupadas por mês/ano)
 */
export async function listarCompetenciasFaturadoTasy(
  estabelecimentoId: number
): Promise<{ competencia: string; totalRegistros: number; valorFaturado: number }[]> {
  const db = await getDb();
  if (!db) return [];

  try {
    // Agrupa por mês/ano (primeiros 7 caracteres: AAAA-MM) usando raw SQL
    const result = await db.execute(
      sql`SELECT
            LEFT(competencia, 7) as competencia,
            COUNT(*) as totalRegistros,
            COALESCE(SUM(CAST(vlFaturado AS DECIMAL(15,2))), 0) as valorFaturado
          FROM faturadoTasy
          WHERE estabelecimentoId = ${estabelecimentoId}
          GROUP BY LEFT(competencia, 7)
          ORDER BY LEFT(competencia, 7) DESC`
    );

    // O resultado é um array de arrays, precisamos processar
    const rows = (result as unknown as any[][])[0] as any[];
    return rows.map(r => ({
      competencia: r.competencia || '',
      totalRegistros: Number(r.totalRegistros) || 0,
      valorFaturado: Number(r.valorFaturado) || 0,
    }));
  } catch (error) {
    console.error('Erro ao listar competências:', error);
    return [];
  }
}

/**
 * Lista convênios disponíveis no Faturado Tasy
 */
export async function listarConveniosFaturadoTasy(
  estabelecimentoId: number
): Promise<{ convenio: string; totalRegistros: number; valorFaturado: number }[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      convenio: faturadoTasy.convenio,
      totalRegistros: sql<number>`COUNT(*)`,
      valorFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
    })
    .from(faturadoTasy)
    .where(eq(faturadoTasy.estabelecimentoId, estabelecimentoId))
    .groupBy(faturadoTasy.convenio)
    .orderBy(desc(sql`SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2)))`));

  return result.map(r => ({
    convenio: r.convenio || '',
    totalRegistros: r.totalRegistros || 0,
    valorFaturado: r.valorFaturado || 0,
  }));
}

/**
 * Exclui registros do Faturado Tasy por importação
 */
export async function excluirFaturadoTasyPorImportacao(importacaoId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;

  const result = await db
    .delete(faturadoTasy)
    .where(eq(faturadoTasy.importacaoId, importacaoId));

  return result[0]?.affectedRows || 0;
}

/**
 * Busca resumo por tipo de item do Faturado Tasy
 */
export async function getResumoPorTipoFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
  }
): Promise<{
  tipoItem: string;
  totalRegistros: number;
  valorFaturado: number;
  valorPago: number;
  valorGlosa: number;
}[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }

  const result = await db
    .select({
      tipoItem: faturadoTasy.tipoItem,
      totalRegistros: sql<number>`COUNT(*)`,
      valorFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      valorPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      valorGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .groupBy(faturadoTasy.tipoItem);

  return result.map(r => ({
    tipoItem: r.tipoItem || '',
    totalRegistros: r.totalRegistros || 0,
    valorFaturado: r.valorFaturado || 0,
    valorPago: r.valorPago || 0,
    valorGlosa: r.valorGlosa || 0,
  }));
}

/**
 * Busca itens glosados do Faturado Tasy
 */
export async function getItensGlosadosFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [
    eq(faturadoTasy.estabelecimentoId, estabelecimentoId),
    sql`${faturadoTasy.vlGlosa} > 0`,
  ];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }

  const result = await db
    .select()
    .from(faturadoTasy)
    .where(and(...conditions))
    .orderBy(desc(faturadoTasy.vlGlosa))
    .limit(filtros?.limite || 100)
    .offset(filtros?.offset || 0);

  return result;
}

/**
 * Busca dados para Relatório BI do Faturado Tasy
 */
export async function getDadosBIFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
    tipoItem?: 'PROC/TAXA' | 'MAT/MED';
  }
): Promise<{
  resumo: {
    totalFaturado: number;
    totalAReceber: number;
    totalPago: number;
    totalGlosa: number;
    totalRegistros: number;
    totalContas: number;
    ticketMedio: number;
    taxaGlosa: number;
    taxaRecebimento: number;
  };
  porConvenio: {
    convenio: string;
    totalFaturado: number;
    totalPago: number;
    totalGlosa: number;
    totalRegistros: number;
  }[];
  porTipoItem: {
    tipoItem: string;
    totalFaturado: number;
    totalPago: number;
    totalGlosa: number;
    totalRegistros: number;
  }[];
  porCompetencia: {
    competencia: string;
    totalFaturado: number;
    totalPago: number;
    totalGlosa: number;
    totalRegistros: number;
  }[];
}> {
  const db = await getDb();
  if (!db) return {
    resumo: {
      totalFaturado: 0,
      totalAReceber: 0,
      totalPago: 0,
      totalGlosa: 0,
      totalRegistros: 0,
      totalContas: 0,
      ticketMedio: 0,
      taxaGlosa: 0,
      taxaRecebimento: 0,
    },
    porConvenio: [],
    porTipoItem: [],
    porCompetencia: [],
  };

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.tipoItem) {
    conditions.push(eq(faturadoTasy.tipoItem, filtros.tipoItem));
  }

  // Resumo geral
  const [resumoResult] = await db
    .select({
      totalFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      totalAReceber: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.aReceber} AS DECIMAL(15,2))), 0)`,
      totalPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      totalGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalRegistros: sql<number>`COUNT(*)`,
      totalContas: sql<number>`COUNT(DISTINCT ${faturadoTasy.conta})`,
    })
    .from(faturadoTasy)
    .where(and(...conditions));

  const totalFaturado = resumoResult?.totalFaturado || 0;
  const totalPago = resumoResult?.totalPago || 0;
  const totalGlosa = resumoResult?.totalGlosa || 0;
  const totalContas = resumoResult?.totalContas || 0;

  const resumo = {
    totalFaturado,
    totalAReceber: resumoResult?.totalAReceber || 0,
    totalPago,
    totalGlosa,
    totalRegistros: resumoResult?.totalRegistros || 0,
    totalContas,
    ticketMedio: totalContas > 0 ? totalFaturado / totalContas : 0,
    taxaGlosa: totalFaturado > 0 ? (totalGlosa / totalFaturado) * 100 : 0,
    taxaRecebimento: totalFaturado > 0 ? (totalPago / totalFaturado) * 100 : 0,
  };

  // Por convênio
  const porConvenio = await db
    .select({
      convenio: faturadoTasy.convenio,
      totalFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      totalPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      totalGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalRegistros: sql<number>`COUNT(*)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .groupBy(faturadoTasy.convenio)
    .orderBy(desc(sql`SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2)))`));

  // Por tipo de item
  const porTipoItem = await db
    .select({
      tipoItem: faturadoTasy.tipoItem,
      totalFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      totalPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      totalGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalRegistros: sql<number>`COUNT(*)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .groupBy(faturadoTasy.tipoItem);

  // Por competência
  const porCompetencia = await db
    .select({
      competencia: faturadoTasy.competencia,
      totalFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      totalPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      totalGlosa: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalRegistros: sql<number>`COUNT(*)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .groupBy(faturadoTasy.competencia)
    .orderBy(desc(faturadoTasy.competencia));

  return {
    resumo,
    porConvenio: porConvenio.map(r => ({
      convenio: r.convenio || '',
      totalFaturado: r.totalFaturado || 0,
      totalPago: r.totalPago || 0,
      totalGlosa: r.totalGlosa || 0,
      totalRegistros: r.totalRegistros || 0,
    })),
    porTipoItem: porTipoItem.map(r => ({
      tipoItem: r.tipoItem || '',
      totalFaturado: r.totalFaturado || 0,
      totalPago: r.totalPago || 0,
      totalGlosa: r.totalGlosa || 0,
      totalRegistros: r.totalRegistros || 0,
    })),
    porCompetencia: porCompetencia.map(r => ({
      competencia: r.competencia || '',
      totalFaturado: r.totalFaturado || 0,
      totalPago: r.totalPago || 0,
      totalGlosa: r.totalGlosa || 0,
      totalRegistros: r.totalRegistros || 0,
    })),
  };
}


/**
 * Busca dados do FaturadoTasy no formato esperado pelo RelatoriosTasy
 * Converte os campos para manter compatibilidade com a estrutura antiga
 */
export async function getFaturadoTasyParaRelatorio(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    mesAno?: string;
    competencia?: string; // Competência específica (ex: "2025-12-01 00:00:00")
    convenio?: string;
    tipo?: 'MATERIAL' | 'HONORARIO';
    limite?: number;
    offset?: number;
  }
): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];
  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }

  if (filtros?.tipo) {
    const tipoFiltro = filtros.tipo === 'MATERIAL' ? 'MAT/MED' : 'PROC/TAXA';
    conditions.push(eq(faturadoTasy.tipoItem, tipoFiltro));
  }

  // Filtro de competência - prioriza competência específica (agrupada por mês/ano)
  if (filtros?.competencia) {
    // Competência no formato AAAA-MM - filtra por LIKE para pegar todos os registros do mês
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  } else if (filtros?.mesAno) {
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.mesAno}%`}`);
  } else if (filtros?.dataInicio) {
    const d = new Date(filtros.dataInicio);
    const comp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${comp}%`}`);
  }
  const registros = await db
    .select()
    .from(faturadoTasy)
    .where(and(...conditions))
    .orderBy(desc(faturadoTasy.competencia))
    .limit(filtros?.limite || 10000);
  // Helper simples para números - DECIMAL já vem formatado corretamente do banco
  const toMoney = (val: any): number => {
    if (val === null || val === undefined) return 0;
    // Se for número, apenas retorna. Se for string, converte direto.
    const n = typeof val === 'number' ? val : parseFloat(String(val));
    return isNaN(n) ? 0 : n;
  };
  return registros.map(r => {
    const vFaturado = toMoney(r.vlFaturado);
    const vPago = toMoney(r.vlPago);
    const vGlosa = toMoney(r.vlGlosa);
    const qtd = toMoney(r.qtd) || 1; // Evita divisão por zero
    return {
      ...r,
      id: r.id,
      atendimento: r.atend || '',
      nrInternoConta: r.conta || '',
      sequencia: r.sequencia || '',
      convenio: r.convenio || '',
      dataFaturado: r.dtItem || new Date(),
      guia: r.protocolo || '',
      paciente: '',
      dataConta: r.dtItem || new Date(),
      codigo: r.cdItem || '',
      codigoConvenio: r.cdItemTuss || '',
      descricao: r.descricao || '',
      quantidade: qtd,
      unidade: '',
      valorUnitario: vFaturado / qtd, // Agora seguro
      valorTotal: vFaturado,
      valorPago: vPago,
      valorGlosado: vGlosa,
      motivoGlosa: r.motivoGlosa || '',
      setor: r.setor || '',
      protocolo: r.protocolo || '',
      statusProtocolo: '',
      tipo: r.tipoItem === 'MAT/MED' ? 'MATERIAL' : 'HONORARIO',
      medico: r.profExec || '',
      funcaoMedico: '',
      crm: '',
      valorMedico: 0,
      competencia: r.competencia || '',
      mesAno: r.competencia || '',
      trimestre: '',
      ano: r.competencia ? r.competencia.split('/')[1] : '',
    };
  });
}


/**
 * Busca contas do FaturadoTasy agrupadas para conciliação
 */
export async function getConciliacaoFaturadoTasy(
  estabelecimentoId: number,
  filtros?: {
    competencia?: string;
    convenio?: string;
    conta?: string;
    status?: 'pago' | 'parcial' | 'glosado' | 'pendente';
    limite?: number;
    offset?: number;
  }
): Promise<{
  resumo: {
    totalContas: number;
    totalFaturado: number;
    totalPago: number;
    totalGlosado: number;
    totalPendente: number;
    contasPagas: number;
    contasParciais: number;
    contasGlosadas: number;
    contasPendentes: number;
  };
  contas: {
    conta: string;
    convenio: string;
    competencia: string;
    atendimento: string;
    protocolo: string;
    setor: string;
    profExec: string;
    totalItens: number;
    valorFaturado: number;
    valorPago: number;
    valorGlosado: number;
    valorPendente: number;
    status: 'pago' | 'parcial' | 'glosado' | 'pendente';
  }[];
}> {
  const db = await getDb();
  if (!db) return {
    resumo: {
      totalContas: 0,
      totalFaturado: 0,
      totalPago: 0,
      totalGlosado: 0,
      totalPendente: 0,
      contasPagas: 0,
      contasParciais: 0,
      contasGlosadas: 0,
      contasPendentes: 0,
    },
    contas: [],
  };

  const conditions: SQL[] = [eq(faturadoTasy.estabelecimentoId, estabelecimentoId)];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }
  if (filtros?.conta) {
    conditions.push(sql`${faturadoTasy.conta} LIKE ${`%${filtros.conta}%`}`);
  }

  // Buscar contas agrupadas
  const contasAgrupadas = await db
    .select({
      conta: faturadoTasy.conta,
      convenio: faturadoTasy.convenio,
      competencia: faturadoTasy.competencia,
      atendimento: faturadoTasy.atend,
      protocolo: faturadoTasy.protocolo,
      setor: faturadoTasy.setor,
      profExec: faturadoTasy.profExec,
      totalItens: sql<number>`COUNT(*)`,
      valorFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      valorPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      valorGlosado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .groupBy(
      faturadoTasy.conta,
      faturadoTasy.convenio,
      faturadoTasy.competencia,
      faturadoTasy.atend,
      faturadoTasy.protocolo,
      faturadoTasy.setor,
      faturadoTasy.profExec
    )
    .orderBy(desc(sql`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`))
    .limit(filtros?.limite || 500)
    .offset(filtros?.offset || 0);

  // Calcular status e pendente para cada conta
  const contasComStatus = contasAgrupadas.map(c => {
    const valorFaturado = c.valorFaturado || 0;
    const valorPago = c.valorPago || 0;
    const valorGlosado = c.valorGlosado || 0;
    const valorPendente = Math.max(0, valorFaturado - valorPago - valorGlosado);

    let status: 'pago' | 'parcial' | 'glosado' | 'pendente' = 'pendente';
    if (valorPago >= valorFaturado * 0.99) {
      status = 'pago';
    } else if (valorGlosado >= valorFaturado * 0.99) {
      status = 'glosado';
    } else if (valorPago > 0 || valorGlosado > 0) {
      status = 'parcial';
    }

    return {
      conta: c.conta || '',
      convenio: c.convenio || '',
      competencia: c.competencia || '',
      atendimento: c.atendimento || '',
      protocolo: c.protocolo || '',
      setor: c.setor || '',
      profExec: c.profExec || '',
      totalItens: c.totalItens || 0,
      valorFaturado,
      valorPago,
      valorGlosado,
      valorPendente,
      status,
    };
  });

  // Filtrar por status se especificado
  const contasFiltradas = filtros?.status
    ? contasComStatus.filter(c => c.status === filtros.status)
    : contasComStatus;

  // Calcular resumo GERAL (todos os registros da competência, sem limite de paginação)
  const resumoGeral = await db
    .select({
      totalFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
      totalPago: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlPago} AS DECIMAL(15,2))), 0)`,
      totalGlosado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlGlosa} AS DECIMAL(15,2))), 0)`,
      totalContas: sql<number>`COUNT(DISTINCT ${faturadoTasy.conta})`,
      totalRegistros: sql<number>`COUNT(*)`,
    })
    .from(faturadoTasy)
    .where(and(...conditions))
    .then(r => r[0]);

  const totalFaturadoGeral = Number(resumoGeral?.totalFaturado) || 0;
  const totalPagoGeral = Number(resumoGeral?.totalPago) || 0;
  const totalGlosadoGeral = Number(resumoGeral?.totalGlosado) || 0;
  const totalPendenteGeral = Math.max(0, totalFaturadoGeral - totalPagoGeral - totalGlosadoGeral);

  const resumo = {
    totalContas: Number(resumoGeral?.totalContas) || 0,
    totalRegistros: Number(resumoGeral?.totalRegistros) || 0,
    totalFaturado: totalFaturadoGeral,
    totalPago: totalPagoGeral,
    totalGlosado: totalGlosadoGeral,
    totalPendente: totalPendenteGeral,
    contasPagas: contasFiltradas.filter(c => c.status === 'pago').length,
    contasParciais: contasFiltradas.filter(c => c.status === 'parcial').length,
    contasGlosadas: contasFiltradas.filter(c => c.status === 'glosado').length,
    contasPendentes: contasFiltradas.filter(c => c.status === 'pendente').length,
  };

  return { resumo, contas: contasFiltradas };
}

/**
 * Busca itens de uma conta específica do FaturadoTasy
 */
export async function getItensFaturadoTasyPorConta(
  estabelecimentoId: number,
  conta: string,
  filtros?: {
    competencia?: string;
    convenio?: string;
  }
): Promise<{
  conta: string;
  convenio: string;
  competencia: string;
  atendimento: string;
  protocolo: string;
  setor: string;
  profExec: string;
  valorFaturadoTotal: number;
  valorPagoTotal: number;
  valorGlosadoTotal: number;
  itens: {
    id: number;
    tipoItem: string;
    cdItem: string;
    cdItemTuss: string;
    descricao: string;
    profExec: string;
    qtd: number;
    vlFaturado: number;
    vlPago: number;
    vlGlosa: number;
    motivoGlosa: string;
    dtItem: Date | null;
  }[];
}> {
  const db = await getDb();
  if (!db) return {
    conta: '',
    convenio: '',
    competencia: '',
    atendimento: '',
    protocolo: '',
    setor: '',
    profExec: '',
    valorFaturadoTotal: 0,
    valorPagoTotal: 0,
    valorGlosadoTotal: 0,
    itens: [],
  };

  const conditions: SQL[] = [
    eq(faturadoTasy.estabelecimentoId, estabelecimentoId),
    eq(faturadoTasy.conta, conta),
  ];

  if (filtros?.competencia) {
    // Formato: AAAA-MM, usar LIKE para comparar com AAAA-MM-DD
    conditions.push(sql`${faturadoTasy.competencia} LIKE ${`${filtros.competencia}%`}`);
  }
  if (filtros?.convenio) {
    conditions.push(sql`${faturadoTasy.convenio} LIKE ${`%${filtros.convenio}%`}`);
  }

  const itens = await db
    .select()
    .from(faturadoTasy)
    .where(and(...conditions))
    .orderBy(faturadoTasy.tipoItem, faturadoTasy.descricao);

  if (itens.length === 0) {
    return {
      conta: '',
      convenio: '',
      competencia: '',
      atendimento: '',
      protocolo: '',
      setor: '',
      profExec: '',
      valorFaturadoTotal: 0,
      valorPagoTotal: 0,
      valorGlosadoTotal: 0,
      itens: [],
    };
  }

  const primeiro = itens[0];
  const valorFaturadoTotal = itens.reduce((acc, i) => {
    const val = i.vlFaturado != null ? parseFloat(String(i.vlFaturado)) : 0;
    return acc + (isNaN(val) ? 0 : val);
  }, 0);
  const valorPagoTotal = itens.reduce((acc, i) => {
    const val = i.vlPago != null ? parseFloat(String(i.vlPago)) : 0;
    return acc + (isNaN(val) ? 0 : val);
  }, 0);
  const valorGlosadoTotal = itens.reduce((acc, i) => {
    const val = i.vlGlosa != null ? parseFloat(String(i.vlGlosa)) : 0;
    return acc + (isNaN(val) ? 0 : val);
  }, 0);

  return {
    conta: primeiro.conta || '',
    convenio: primeiro.convenio || '',
    competencia: primeiro.competencia || '',
    atendimento: primeiro.atend || '',
    protocolo: primeiro.protocolo || '',
    setor: primeiro.setor || '',
    profExec: primeiro.profExec || '',
    valorFaturadoTotal,
    valorPagoTotal,
    valorGlosadoTotal,
    itens: itens.map(i => {
      const parseVal = (v: unknown) => {
        if (v == null) return 0;
        const num = parseFloat(String(v));
        return isNaN(num) ? 0 : num;
      };
      return {
        id: i.id,
        tipoItem: i.tipoItem,
        cdItem: i.cdItem || '',
        cdItemTuss: i.cdItemTuss || '',
        descricao: i.descricao || '',
        profExec: i.profExec || '',
        qtd: parseVal(i.qtd),
        vlFaturado: parseVal(i.vlFaturado),
        vlPago: parseVal(i.vlPago),
        vlGlosa: parseVal(i.vlGlosa),
        motivoGlosa: i.motivoGlosa || '',
        dtItem: i.dtItem,
      };
    }),
  };
}

/**
 * Busca competências disponíveis do FaturadoTasy para filtros
 */
export async function getCompetenciasFaturadoTasy(
  estabelecimentoId: number
): Promise<{ competencia: string; totalRegistros: number; valorFaturado: number }[]> {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      competencia: faturadoTasy.competencia,
      totalRegistros: sql<number>`COUNT(*)`,
      valorFaturado: sql<number>`COALESCE(SUM(CAST(${faturadoTasy.vlFaturado} AS DECIMAL(15,2))), 0)`,
    })
    .from(faturadoTasy)
    .where(eq(faturadoTasy.estabelecimentoId, estabelecimentoId))
    .groupBy(faturadoTasy.competencia)
    .orderBy(desc(faturadoTasy.competencia));

  return result.map(r => ({
    competencia: r.competencia || '',
    totalRegistros: r.totalRegistros || 0,
    valorFaturado: r.valorFaturado || 0,
  }));
}


// ============ RECEBIMENTO TISS ============

/**
 * Insere itens na tabela recebimento_tiss
 */
export async function insertRecebimentoTiss(
  items: Partial<InsertRecebimentoTiss>[],
  onProgress?: (inserted: number, total: number) => void | Promise<void>
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (items.length === 0) return 0;

  // Inserir em lotes de 500 para evitar timeout
  const BATCH_SIZE = 500;
  let totalInserted = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    try {
      await db.insert(recebimentoTiss).values(batch as InsertRecebimentoTiss[]);
      totalInserted += batch.length;
      console.log(`[insertRecebimentoTiss] Inseridos ${totalInserted}/${items.length} itens`);
      if (onProgress) {
        await onProgress(totalInserted, items.length);
      }
    } catch (err) {
      console.error(`[insertRecebimentoTiss] Erro no lote ${i}-${i + batch.length}:`, err);
      // Tentar inserir um a um para não perder todo o lote
      for (const item of batch) {
        try {
          await db.insert(recebimentoTiss).values([item as InsertRecebimentoTiss]);
          totalInserted++;
        } catch (singleErr) {
          console.error(`[insertRecebimentoTiss] Erro ao inserir item individual:`, singleErr);
        }
      }
      if (onProgress) {
        await onProgress(totalInserted, items.length);
      }
    }
  }

  return totalInserted;
}

/**
 * Busca itens de recebimento_tiss com filtros (estrutura unificada)
 */
export async function getRecebimentoTiss(filtros?: {
  arquivoId?: number;
  convenioId?: number;
  numeroProtocolo?: string;
  numeroGuia?: string;
  beneficiario?: string;
  search?: string;
  dataInicio?: string;
  dataFim?: string;
  statusGlosa?: "todos" | "pago" | "glosado" | "parcial";
  mesReferencia?: number;
  anoReferencia?: number;
  page?: number;
  pageSize?: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0, resumo: null };

  const page = filtros?.page || 1;
  const pageSize = filtros?.pageSize || 50;
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];

  if (filtros?.arquivoId) {
    conditions.push(eq(recebimentoTiss.arquivoId, filtros.arquivoId));
  }
  // Filtro por convênio via join com arquivos
  if (filtros?.convenioId) {
    conditions.push(eq(arquivos.convenioId, filtros.convenioId));
  }
  if (filtros?.numeroProtocolo) {
    conditions.push(like(recebimentoTiss.numeroProtocolo, `%${filtros.numeroProtocolo}%`));
  }
  if (filtros?.numeroGuia) {
    conditions.push(like(recebimentoTiss.numeroGuiaPrestador, `%${filtros.numeroGuia}%`));
  }
  if (filtros?.beneficiario) {
    conditions.push(
      or(
        like(recebimentoTiss.numeroCarteira, `%${filtros.beneficiario}%`),
        like(recebimentoTiss.nomeBeneficiario, `%${filtros.beneficiario}%`)
      )!
    );
  }
  // Busca geral (guia, beneficiário, código, descrição)
  if (filtros?.search) {
    conditions.push(
      or(
        like(recebimentoTiss.numeroGuiaPrestador, `%${filtros.search}%`),
        like(recebimentoTiss.numeroCarteira, `%${filtros.search}%`),
        like(recebimentoTiss.nomeBeneficiario, `%${filtros.search}%`),
        like(recebimentoTiss.codigoItem, `%${filtros.search}%`),
        like(recebimentoTiss.descricaoItem, `%${filtros.search}%`)
      )!
    );
  }
  if (filtros?.dataInicio) {
    conditions.push(gte(recebimentoTiss.dataEmissao, new Date(filtros.dataInicio)));
  }
  if (filtros?.dataFim) {
    conditions.push(lte(recebimentoTiss.dataEmissao, new Date(filtros.dataFim)));
  }
  // Filtro por status de glosa
  if (filtros?.statusGlosa && filtros.statusGlosa !== "todos") {
    if (filtros.statusGlosa === "pago") {
      conditions.push(
        and(
          or(
            isNull(recebimentoTiss.codigoGlosa),
            eq(recebimentoTiss.codigoGlosa, "")
          )!,
          sql`CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2)) > 0`
        )!
      );
    } else if (filtros.statusGlosa === "glosado") {
      conditions.push(
        or(
          and(
            isNotNull(recebimentoTiss.codigoGlosa),
            sql`${recebimentoTiss.codigoGlosa} != ''`
          )!,
          sql`CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2)) = 0`
        )!
      );
    } else if (filtros.statusGlosa === "parcial") {
      conditions.push(
        and(
          sql`CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2)) > 0`,
          isNotNull(recebimentoTiss.codigoGlosa),
          sql`${recebimentoTiss.codigoGlosa} != ''`
        )!
      );
    }
  }
  // Filtro por mês/ano de referência (baseado em dataEmissao)
  if (filtros?.mesReferencia && filtros?.anoReferencia) {
    conditions.push(
      sql`MONTH(${recebimentoTiss.dataEmissao}) = ${filtros.mesReferencia} AND YEAR(${recebimentoTiss.dataEmissao}) = ${filtros.anoReferencia}`
    );
  } else if (filtros?.anoReferencia) {
    conditions.push(
      sql`YEAR(${recebimentoTiss.dataEmissao}) = ${filtros.anoReferencia}`
    );
  } else if (filtros?.mesReferencia) {
    conditions.push(
      sql`MONTH(${recebimentoTiss.dataEmissao}) = ${filtros.mesReferencia}`
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Contar total
  const countQuery = filtros?.convenioId
    ? db
        .select({ count: sql<number>`count(*)` })
        .from(recebimentoTiss)
        .leftJoin(arquivos, eq(recebimentoTiss.arquivoId, arquivos.id))
        .where(whereClause)
    : db
        .select({ count: sql<number>`count(*)` })
        .from(recebimentoTiss)
        .where(whereClause);

  const countResult = await countQuery;
  const total = countResult[0]?.count || 0;

  // Buscar itens com join para pegar nome do convênio
  const items = await db
    .select({
      id: recebimentoTiss.id,
      arquivoId: recebimentoTiss.arquivoId,

      // Cabeçalho do Demonstrativo
      registroANS: recebimentoTiss.registroANS,
      numeroDemonstrativo: recebimentoTiss.numeroDemonstrativo,
      nomeOperadora: recebimentoTiss.nomeOperadora,
      cnpjOperadora: recebimentoTiss.cnpjOperadora,
      dataEmissao: recebimentoTiss.dataEmissao,

      // Dados do Prestador
      cnes: recebimentoTiss.cnes,
      codigoPrestadorOperadora: recebimentoTiss.codigoPrestadorOperadora,
      nomeContratado: recebimentoTiss.nomeContratado,

      // Dados do Protocolo/Lote
      numeroLotePrestador: recebimentoTiss.numeroLotePrestador,
      numeroProtocolo: recebimentoTiss.numeroProtocolo,
      dataProtocolo: recebimentoTiss.dataProtocolo,
      valorProtocolo: recebimentoTiss.valorProtocolo,
      valorGlosaProtocolo: recebimentoTiss.valorGlosaProtocolo,
      glosaProtocoloCodigo: recebimentoTiss.glosaProtocoloCodigo,
      glosaProtocoloDescricao: recebimentoTiss.glosaProtocoloDescricao,
      situacaoProtocolo: recebimentoTiss.situacaoProtocolo,
      valorInformadoProtocolo: recebimentoTiss.valorInformadoProtocolo,
      valorProcessadoProtocolo: recebimentoTiss.valorProcessadoProtocolo,
      valorLiberadoProtocolo: recebimentoTiss.valorLiberadoProtocolo,
      valorGlosaProtocoloTotal: recebimentoTiss.valorGlosaProtocoloTotal,

      // Dados da Guia
      numeroGuiaPrestador: recebimentoTiss.numeroGuiaPrestador,
      numeroGuiaOperadora: recebimentoTiss.numeroGuiaOperadora,
      senha: recebimentoTiss.senha,
      numeroCarteira: recebimentoTiss.numeroCarteira,
      nomeBeneficiario: recebimentoTiss.nomeBeneficiario,
      dataInicioFat: recebimentoTiss.dataInicioFat,
      dataFimFat: recebimentoTiss.dataFimFat,
      situacaoGuia: recebimentoTiss.situacaoGuia,
      motivoGlosaGuiaCodigo: recebimentoTiss.motivoGlosaGuiaCodigo,
      motivoGlosaGuiaDescricao: recebimentoTiss.motivoGlosaGuiaDescricao,
      valorInformadoGuia: recebimentoTiss.valorInformadoGuia,
      valorProcessadoGuia: recebimentoTiss.valorProcessadoGuia,
      valorLiberadoGuia: recebimentoTiss.valorLiberadoGuia,
      valorGlosaGuia: recebimentoTiss.valorGlosaGuia,

      // Detalhes do Item
      sequencialItem: recebimentoTiss.sequencialItem,
      dataRealizacao: recebimentoTiss.dataRealizacao,
      codigoTabela: recebimentoTiss.codigoTabela,
      codigoItem: recebimentoTiss.codigoItem,
      descricaoItem: recebimentoTiss.descricaoItem,
      grauParticipacao: recebimentoTiss.grauParticipacao,
      quantidadeExecutada: recebimentoTiss.quantidadeExecutada,
      valorInformado: recebimentoTiss.valorInformado,
      valorProcessado: recebimentoTiss.valorProcessado,
      valorLiberado: recebimentoTiss.valorLiberado,
      valorGlosado: recebimentoTiss.valorGlosado,
      codigoGlosa: recebimentoTiss.codigoGlosa,
      descricaoGlosa: recebimentoTiss.descricaoGlosa,

      // Dados de Pagamento
      dataPagamento: recebimentoTiss.dataPagamento,
      formaPagamento: recebimentoTiss.formaPagamento,
      banco: recebimentoTiss.banco,
      agencia: recebimentoTiss.agencia,

      // Totais Gerais
      valorInformadoGeral: recebimentoTiss.valorInformadoGeral,
      valorProcessadoGeral: recebimentoTiss.valorProcessadoGeral,
      valorLiberadoGeral: recebimentoTiss.valorLiberadoGeral,
      valorGlosaGeral: recebimentoTiss.valorGlosaGeral,
      valorFinalReceber: recebimentoTiss.valorFinalReceber,

      // Metadados
      origemDado: recebimentoTiss.origemDado,
      dataImportacao: recebimentoTiss.dataImportacao,
      dataReferencia: recebimentoTiss.dataReferencia,
      estabelecimentoId: recebimentoTiss.estabelecimentoId,

      // Joins
      convenioNome: convenios.nome,
      arquivoNome: arquivos.nome,
    })
    .from(recebimentoTiss)
    .leftJoin(arquivos, eq(recebimentoTiss.arquivoId, arquivos.id))
    .leftJoin(convenios, eq(arquivos.convenioId, convenios.id))
    .where(whereClause)
    .orderBy(desc(recebimentoTiss.dataEmissao), desc(recebimentoTiss.id))
    .limit(pageSize)
    .offset(offset);

  // Calcular resumo (totais)
  const resumoSelect = {
    totalItens: sql<number>`COUNT(*)`,
    valorInformadoTotal: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorInformado} AS DECIMAL(15,2))), 0)`,
    valorProcessadoTotal: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorProcessado} AS DECIMAL(15,2))), 0)`,
    valorLiberado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2))), 0)`,
    valorGlosadoTotal: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorGlosado} AS DECIMAL(15,2))), 0)`,
    itensPagos: sql<number>`SUM(CASE WHEN (${recebimentoTiss.codigoGlosa} IS NULL OR ${recebimentoTiss.codigoGlosa} = '') AND CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2)) > 0 THEN 1 ELSE 0 END)`,
    itensGlosados: sql<number>`SUM(CASE WHEN ${recebimentoTiss.codigoGlosa} IS NOT NULL AND ${recebimentoTiss.codigoGlosa} != '' THEN 1 ELSE 0 END)`,
  };

  const resumoQuery = filtros?.convenioId
    ? db
        .select(resumoSelect)
        .from(recebimentoTiss)
        .leftJoin(arquivos, eq(recebimentoTiss.arquivoId, arquivos.id))
        .where(whereClause)
    : db
        .select(resumoSelect)
        .from(recebimentoTiss)
        .where(whereClause);

  const resumoResult = await resumoQuery;
  const resumo = resumoResult[0] || null;

  return { items, total, page, pageSize, resumo };
}

/**
 * Estatísticas de recebimento_tiss (estrutura unificada)
 */
export async function getRecebimentoTissStats(filtros?: {
  arquivoId?: number;
  estabelecimentoId?: number;
}) {
  const db = await getDb();
  if (!db) return null;

  const conditions: SQL[] = [];

  if (filtros?.arquivoId) {
    conditions.push(eq(recebimentoTiss.arquivoId, filtros.arquivoId));
  }
  if (filtros?.estabelecimentoId) {
    conditions.push(eq(recebimentoTiss.estabelecimentoId, filtros.estabelecimentoId));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const result = await db
    .select({
      totalItens: sql<number>`COUNT(*)`,
      valorInformado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorInformado} AS DECIMAL(15,2))), 0)`,
      valorProcessado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorProcessado} AS DECIMAL(15,2))), 0)`,
      valorLiberado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2))), 0)`,
      valorGlosado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorGlosado} AS DECIMAL(15,2))), 0)`,
      itensPagos: sql<number>`SUM(CASE WHEN (${recebimentoTiss.codigoGlosa} IS NULL OR ${recebimentoTiss.codigoGlosa} = '') AND CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2)) > 0 THEN 1 ELSE 0 END)`,
      itensGlosados: sql<number>`SUM(CASE WHEN ${recebimentoTiss.codigoGlosa} IS NOT NULL AND ${recebimentoTiss.codigoGlosa} != '' THEN 1 ELSE 0 END)`,
    })
    .from(recebimentoTiss)
    .where(whereClause);

  return result[0] || null;
}

/**
 * Retorna o valor total importado (soma de valorInformado) agrupado por arquivoId
 */
export async function getValorTotalPorArquivos(arquivoIds: number[]): Promise<Record<number, { valorInformado: number; valorLiberado: number; valorGlosado: number }>> {
  const db = await getDb();
  if (!db || arquivoIds.length === 0) return {};

  const result = await db
    .select({
      arquivoId: recebimentoTiss.arquivoId,
      valorInformado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorInformado} AS DECIMAL(15,2))), 0)`,
      valorLiberado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2))), 0)`,
      valorGlosado: sql<number>`COALESCE(SUM(CAST(${recebimentoTiss.valorInformado} AS DECIMAL(15,2)) - CAST(${recebimentoTiss.valorLiberado} AS DECIMAL(15,2))), 0)`,
    })
    .from(recebimentoTiss)
    .where(inArray(recebimentoTiss.arquivoId, arquivoIds))
    .groupBy(recebimentoTiss.arquivoId);

  const map: Record<number, { valorInformado: number; valorLiberado: number; valorGlosado: number }> = {};
  for (const row of result) {
    map[row.arquivoId] = {
      valorInformado: Number(row.valorInformado) || 0,
      valorLiberado: Number(row.valorLiberado) || 0,
      valorGlosado: Number(row.valorGlosado) || 0,
    };
  }
  return map;
}

/**
 * Exclui itens de recebimento_tiss por arquivo
 */
export async function deleteRecebimentoTissByArquivo(arquivoId: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .delete(recebimentoTiss)
    .where(eq(recebimentoTiss.arquivoId, arquivoId));

  return result[0]?.affectedRows || 0;
}


// ==================== FATURAMENTO TISS ====================

/**
 * Busca itens de faturamento_tiss com filtros e paginação
 */
export async function getFaturamentoTiss(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  arquivoId?: number;
  search?: string;
  mesReferencia?: number;
  anoReferencia?: number;
  page?: number;
  pageSize?: number;
}): Promise<{ items: any[]; total: number; resumo: any }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const { estabelecimentoId, convenioId, arquivoId, search, mesReferencia, anoReferencia, page = 1, pageSize = 20 } = params;

  const conditions: SQL[] = [];

  if (estabelecimentoId) {
    conditions.push(eq(faturamentoTiss.estabelecimentoId, estabelecimentoId));
  }

  if (arquivoId) {
    conditions.push(eq(faturamentoTiss.arquivoId, arquivoId));
  }

  // Filtro por convênio direto na tabela faturamento_tiss
  if (convenioId) {
    conditions.push(eq(faturamentoTiss.convenioId, convenioId));
  }

  // Filtro por mês/ano de referência (usando campo competencia AAAA/MM)
  if (mesReferencia && anoReferencia) {
    const competenciaFiltro = `${anoReferencia}/${String(mesReferencia).padStart(2, '0')}`;
    conditions.push(eq(faturamentoTiss.competencia, competenciaFiltro));
  } else if (anoReferencia) {
    conditions.push(sql`${faturamentoTiss.competencia} LIKE ${anoReferencia + '/%'}`);
  }

  // Busca textual
  if (search) {
    const searchPattern = `%${search}%`;
    conditions.push(
      or(
        like(faturamentoTiss.numeroGuiaPrestador, searchPattern),
        like(faturamentoTiss.codigoItem, searchPattern),
        like(faturamentoTiss.descricaoItem, searchPattern),
        like(faturamentoTiss.carteiraBeneficiario, searchPattern),
        like(faturamentoTiss.nomeProf, searchPattern)
      )!
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Buscar contas agrupadas por chave composta (guia + lote)
  // Isso separa as altas administrativas (mesma guia, lotes diferentes)
  const offset = (page - 1) * pageSize;

  console.log('[getFaturamentoTiss] Buscando items agrupados, offset:', offset, 'pageSize:', pageSize);
  console.log('[getFaturamentoTiss] whereClause:', whereClause ? 'definido' : 'undefined', 'conditions:', conditions.length);
  let items: any[] = [];
  try {
    items = await db
    .select({
      numeroGuiaPrestador: faturamentoTiss.numeroGuiaPrestador,
      numeroLote: faturamentoTiss.numeroLote,
      dataExecucao: sql<Date>`MIN(DATE(${faturamentoTiss.dataExecucao}))`,
      dataReferencia: sql<Date>`MAX(${faturamentoTiss.dataReferencia})`,
      carteiraBeneficiario: sql<string>`MAX(${faturamentoTiss.carteiraBeneficiario})`,
      nomeProf: sql<string>`MAX(${faturamentoTiss.nomeProf})`,
      convenioId: sql<number>`MAX(${faturamentoTiss.convenioId})`,
      arquivoId: sql<number>`MAX(${faturamentoTiss.arquivoId})`,
      tipoItem: sql<string>`'MISTO'`,
      totalItens: sql<number>`COUNT(*)`,
      valorFaturado: sql<string>`SUM(CAST(COALESCE(${faturamentoTiss.valorFaturado}, 0) AS DECIMAL(15,2)))`,
    })
    .from(faturamentoTiss)
    .where(whereClause)
    .groupBy(
      faturamentoTiss.numeroGuiaPrestador,
      faturamentoTiss.numeroLote
    )
    .orderBy(desc(sql`MAX(DATE(${faturamentoTiss.dataExecucao}))`))
    .limit(pageSize)
    .offset(offset);
  } catch (error) {
    console.error('[getFaturamentoTiss] Erro na query de items:', error);
    items = [];
  }

  console.log('[getFaturamentoTiss] Items encontrados:', items.length);
  if (items.length > 0) {
    console.log('[getFaturamentoTiss] Primeiro item:', JSON.stringify(items[0]));
  }

  // Contar total de contas agrupadas (usando chave composta)
  const countResult = await db
    .select({
      count: sql<number>`COUNT(DISTINCT CONCAT(
        COALESCE(${faturamentoTiss.numeroGuiaPrestador}, ''), '-',
        COALESCE(${faturamentoTiss.numeroLote}, '')
      ))`
    })
    .from(faturamentoTiss)
    .where(whereClause);

  const total = countResult[0]?.count || 0;

  // Buscar resumo total (sem paginação)
  const resumoResult = await db
    .select({
      totalItens: sql<number>`COUNT(*)`,
      valorTotal: sql<number>`COALESCE(SUM(CAST(${faturamentoTiss.valorFaturado} AS DECIMAL(15,2))), 0)`,
      totalGuias: sql<number>`COUNT(DISTINCT CONCAT(
        COALESCE(${faturamentoTiss.numeroGuiaPrestador}, ''), '-',
        COALESCE(${faturamentoTiss.numeroLote}, '')
      ))`,
    })
    .from(faturamentoTiss)
    .where(whereClause);

  const resumo = resumoResult[0] || { totalItens: 0, valorTotal: 0, totalGuias: 0 };

  return { items, total, resumo };
}

/**
 * Busca itens individuais de uma guia específica no faturamento_tiss (sem agrupamento)
 */
export async function getFaturamentoTissItensGuia(params: {
  estabelecimentoId?: number;
  numeroGuiaPrestador: string;
  numeroLote?: string;
  convenioId?: number;
}): Promise<any[]> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const { estabelecimentoId, numeroGuiaPrestador, numeroLote, convenioId } = params;

  const conditions: SQL[] = [
    eq(faturamentoTiss.numeroGuiaPrestador, numeroGuiaPrestador),
  ];

  if (estabelecimentoId) {
    conditions.push(eq(faturamentoTiss.estabelecimentoId, estabelecimentoId));
  }
  if (numeroLote) {
    conditions.push(eq(faturamentoTiss.numeroLote, numeroLote));
  }
  if (convenioId) {
    conditions.push(eq(faturamentoTiss.convenioId, convenioId));
  }

  const whereClause = and(...conditions);

  const items = await db
    .select()
    .from(faturamentoTiss)
    .where(whereClause)
    .orderBy(faturamentoTiss.sequencialItem);

  return items;
}

/**
 * Busca resumo de faturamento_tiss
 */
export async function getFaturamentoTissResumo(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
}): Promise<any> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const { estabelecimentoId, convenioId, mesReferencia, anoReferencia } = params;

  const conditions: SQL[] = [];

  if (estabelecimentoId) {
    conditions.push(eq(faturamentoTiss.estabelecimentoId, estabelecimentoId));
  }

  // Filtro por convênio direto na tabela faturamento_tiss
  if (convenioId) {
    conditions.push(eq(faturamentoTiss.convenioId, convenioId));
  }

  // Filtro por mês/ano de referência (usando campo competencia AAAA/MM)
  if (mesReferencia && anoReferencia) {
    const competenciaFiltro = `${anoReferencia}/${String(mesReferencia).padStart(2, '0')}`;
    conditions.push(eq(faturamentoTiss.competencia, competenciaFiltro));
  } else if (anoReferencia) {
    conditions.push(sql`${faturamentoTiss.competencia} LIKE ${anoReferencia + '/%'}`);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const result = await db
    .select({
      totalItens: sql<number>`COUNT(*)`,
      valorTotal: sql<number>`COALESCE(SUM(CAST(${faturamentoTiss.valorFaturado} AS DECIMAL(15,2))), 0)`,
      totalGuias: sql<number>`COUNT(DISTINCT ${faturamentoTiss.numeroGuiaPrestador})`,
      totalLotes: sql<number>`COUNT(DISTINCT ${faturamentoTiss.numeroLote})`,
    })
    .from(faturamentoTiss)
    .where(whereClause);

  return result[0] || null;
}

/**
 * Exclui itens de faturamento_tiss por arquivo
 */
export async function deleteFaturamentoTissByArquivo(arquivoId: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .delete(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, arquivoId));

  return result[0]?.affectedRows || 0;
}

/**
 * Busca guias que possuem múltiplos lotes (altas administrativas)
 * Retorna lista de objetos com número da guia e quantidade de lotes
 */
export async function getGuiasMultiplosLotes(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
}): Promise<{ numeroGuia: string; totalLotes: number }[]> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const { estabelecimentoId, convenioId, mesReferencia, anoReferencia } = params;

  const conditions: SQL[] = [];

  if (estabelecimentoId) {
    conditions.push(eq(faturamentoTiss.estabelecimentoId, estabelecimentoId));
  }

  if (convenioId) {
    conditions.push(eq(faturamentoTiss.convenioId, convenioId));
  }

  // Filtro por competência (AAAA/MM)
  if (mesReferencia && anoReferencia) {
    const competenciaFiltro = `${anoReferencia}/${String(mesReferencia).padStart(2, '0')}`;
    conditions.push(eq(faturamentoTiss.competencia, competenciaFiltro));
  } else if (anoReferencia) {
    conditions.push(sql`${faturamentoTiss.competencia} LIKE ${anoReferencia + '/%'}`);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Busca guias que têm mais de um lote distinto
  const result = await db
    .select({
      numeroGuia: faturamentoTiss.numeroGuiaPrestador,
      totalLotes: sql<number>`COUNT(DISTINCT ${faturamentoTiss.numeroLote})`,
    })
    .from(faturamentoTiss)
    .where(whereClause)
    .groupBy(faturamentoTiss.numeroGuiaPrestador)
    .having(sql`COUNT(DISTINCT ${faturamentoTiss.numeroLote}) > 1`);

  return result.map(r => ({ numeroGuia: r.numeroGuia || '', totalLotes: Number(r.totalLotes) || 0 }));
}


/**
 * Insere múltiplos registros de faturamento_tiss em lote
 * Usado para popular diretamente a partir dos dados do XML TISS enviado
 */
export async function insertFaturamentoTissBatch(
  records: InsertFaturamentoTiss[],
  onProgress?: (progresso: number, itensProcessados: number, totalItens: number) => Promise<void>
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error('Database connection failed');
  if (records.length === 0) return 0;

  const BATCH_SIZE = 5000;
  let inserted = 0;
  const totalItens = records.length;
  const startTime = Date.now();

  console.log(`[DB] Inserindo ${totalItens} registros em faturamento_tiss...`);

  const batches: InsertFaturamentoTiss[][] = [];
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    batches.push(records.slice(i, i + BATCH_SIZE));
  }

  const PARALLEL_BATCHES = 3;
  for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
    const batchGroup = batches.slice(i, i + PARALLEL_BATCHES);
    await Promise.all(
      batchGroup.map(batch => db.insert(faturamentoTiss).values(batch))
    );
    inserted += batchGroup.reduce((sum, b) => sum + b.length, 0);
    const progresso = Math.round((inserted / totalItens) * 100);
    if (onProgress) {
      await onProgress(progresso, inserted, totalItens);
    }
    const elapsed = (Date.now() - startTime) / 1000;
    const rate = elapsed > 0 ? inserted / elapsed : 0;
    console.log(`[DB] faturamento_tiss: ${inserted}/${totalItens} (${progresso}%) - ${Math.round(rate)} items/sec`);
  }

  console.log(`[DB] Inserção faturamento_tiss concluída: ${inserted} registros em ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  return inserted;
}

/**
 * Substitui a versão materializada de um único XML hospitalar de forma atômica.
 * Nunca deve ser usado para uma carga sem `arquivoId`: se qualquer INSERT
 * falhar, o conjunto anterior do arquivo é preservado pela transação.
 */
export async function replaceFaturamentoTissByArquivo(
  arquivoId: number,
  records: InsertFaturamentoTiss[],
  lote?: { id: number; claimToken: string },
  controle?: ControleConsumidorXml,
  auditoria?: Parameters<typeof persistirXmlItensAuditoriaTissEmTransacao>[1],
): Promise<number> {
  assertConsumidorXmlAtivo(controle);
  if (!Number.isSafeInteger(arquivoId) || arquivoId <= 0) {
    throw new Error("Arquivo inválido para substituição TISS");
  }
  const db = await getDb();
  assertConsumidorXmlAtivo(controle);
  if (!db) throw new Error("Database connection failed");
  let preparadoParaCommit = false;
  try {
    await db.transaction(async tx => {
    const validar = async () => {
      assertConsumidorXmlAtivo(controle);
      if (!lote) return;
      const lease = await tx.execute(sql`
        SELECT l.id FROM xml_importacao_lotes l
        JOIN xml_importacao_itens i ON i.lote_id = l.id AND i.arquivo_id = ${arquivoId}
        JOIN arquivos a ON a.id = i.arquivo_id
          AND a.estabelecimentoId = l.estabelecimento_id AND a.convenioId = l.convenio_id
        WHERE l.id = ${lote.id} AND l.claim_token = ${lote.claimToken}
          AND l.estado = 'processando' AND l.lease_expires_at > NOW()
        FOR UPDATE
      `);
      assertConsumidorXmlAtivo(controle);
      if (!Array.isArray(lease[0]) || lease[0].length === 0) {
        throw new Error("LOTE_LEASE_PERDIDO");
      }
    };
    await validar();
    // Âncora persistente do arquivo serializa também reprocessamentos sem lote.
    const [arquivoAtual] = await tx.select().from(arquivos).where(eq(arquivos.id, arquivoId)).limit(1).for("update");
    if (!arquivoAtual) throw new Error("ARQUIVO_TISS_NAO_ENCONTRADO");
    await tx.delete(faturamentoTiss).where(eq(faturamentoTiss.arquivoId, arquivoId));
    await validar();
    const batchSize = 1_000;
    for (let start = 0; start < records.length; start += batchSize) {
      assertConsumidorXmlAtivo(controle);
      await tx.insert(faturamentoTiss).values(records.slice(start, start + batchSize));
      await validar();
    }
    if (auditoria) await persistirXmlItensAuditoriaTissEmTransacao(tx, auditoria, validar);
    // Última guarda antes de devolver o callback (o driver envia COMMIT depois).
    await validar();
    assertConsumidorXmlAtivo(controle);
    preparadoParaCommit = true;
    });
  } catch (error) {
    if (preparadoParaCommit) throw new Error("LOTE_PUBLICACAO_ACK_INCERTO");
    throw error;
  }
  // COMMIT pode ter sido confirmado; abort/ACK tardio nunca é sucesso da requisição.
  assertConsumidorXmlAtivo(controle);
  return records.length;
}

/**
 * Busca registros de faturamento_tiss por arquivo
 * Substitui a antiga getProcedimentosByArquivoId
 */
export async function getFaturamentoTissByArquivo(arquivoId: number) {
  const db = await getDb();
  if (!db) return [];

  return db
    .select()
    .from(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, arquivoId))
    .orderBy(faturamentoTiss.sequencialItem);
}

// ==========================================
// RECEBIMENTOS EXCEL
// ==========================================

/**
 * Insere múltiplos registros de recebimentos_excel em lote
 */
export async function insertRecebimentosExcelBatch(
  records: InsertRecebimentoExcel[],
  onProgress?: (inserted: number, total: number) => void | Promise<void>
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (records.length === 0) return 0;

  // Inserir em lotes de 500
  const batchSize = 500;
  let totalInserted = 0;

  for (let i = 0; i < records.length; i += batchSize) {
    const batch = records.slice(i, i + batchSize);
    try {
      await db.insert(recebimentosExcel).values(batch);
      totalInserted += batch.length;
      console.log(`[insertRecebimentosExcelBatch] Inseridos ${totalInserted}/${records.length} itens`);
      if (onProgress) {
        await onProgress(totalInserted, records.length);
      }
    } catch (err) {
      console.error(`[insertRecebimentosExcelBatch] Erro no lote ${i}-${i + batch.length}:`, err);
      // Tentar inserir um a um para não perder todo o lote
      for (const record of batch) {
        try {
          await db.insert(recebimentosExcel).values([record]);
          totalInserted++;
        } catch (singleErr) {
          console.error(`[insertRecebimentosExcelBatch] Erro ao inserir item individual:`, singleErr);
        }
      }
      if (onProgress) {
        await onProgress(totalInserted, records.length);
      }
    }
  }

  return totalInserted;
}

/**
 * Busca recebimentos_excel com filtros e paginação
 */
export async function getRecebimentosExcel(params: {
  arquivoId?: number;
  estabelecimentoId?: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  situacaoItem?: string;
  search?: string;
  page?: number;
  limit?: number;
}): Promise<{ items: any[]; total: number }> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const {
    arquivoId,
    estabelecimentoId,
    convenioId,
    mesReferencia,
    anoReferencia,
    situacaoItem,
    search,
    page = 1,
    limit = 50,
  } = params;

  const conditions: SQL[] = [];

  if (arquivoId) {
    conditions.push(eq(recebimentosExcel.arquivoId, arquivoId));
  }

  if (convenioId) {
    conditions.push(
      inArray(
        recebimentosExcel.arquivoId,
        db.select({ id: arquivos.id }).from(arquivos).where(eq(arquivos.convenioId, convenioId))
      )
    );
  }

  if (estabelecimentoId) {
    conditions.push(
      inArray(
        recebimentosExcel.arquivoId,
        db.select({ id: arquivos.id }).from(arquivos).where(eq(arquivos.estabelecimentoId, estabelecimentoId))
      )
    );
  }

  if (mesReferencia && anoReferencia) {
    conditions.push(sql`MONTH(${recebimentosExcel.dataExecucao}) = ${mesReferencia}`);
    conditions.push(sql`YEAR(${recebimentosExcel.dataExecucao}) = ${anoReferencia}`);
  } else if (mesReferencia) {
    conditions.push(sql`MONTH(${recebimentosExcel.dataExecucao}) = ${mesReferencia}`);
  } else if (anoReferencia) {
    conditions.push(sql`YEAR(${recebimentosExcel.dataExecucao}) = ${anoReferencia}`);
  }

  if (situacaoItem) {
    conditions.push(eq(recebimentosExcel.situacaoItem, situacaoItem));
  }

  if (search) {
    const searchCondition = or(
      like(recebimentosExcel.nomeBeneficiario, `%${search}%`),
      like(recebimentosExcel.beneficiario, `%${search}%`),
      like(recebimentosExcel.numeroGuia, `%${search}%`),
      like(recebimentosExcel.item, `%${search}%`),
      like(recebimentosExcel.itemDesc, `%${search}%`)
    );
    if (searchCondition) {
      conditions.push(searchCondition);
    }
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const offset = (page - 1) * limit;

  // Buscar itens
  const rawItems = await db
    .select()
    .from(recebimentosExcel)
    .where(whereClause)
    .orderBy(desc(recebimentosExcel.dataPagto), desc(recebimentosExcel.id))
    .limit(limit)
    .offset(offset);

  // Mapear campos do schema para nomes esperados pelo frontend
  const items = rawItems.map(r => ({
    ...r,
    // Campos que o frontend espera com nomes diferentes
    codigoProcedimento: r.item || null,
    descricaoProcedimento: r.itemDesc || null,
    valorCobrado: r.valorInformado || '0.00',
    valorPago: r.valorPagamento || '0.00',
    valorGlosado: r.valorGlosa || '0.00',
    codigoGlosa: r.codigoGlosa || r.erroTiss || null,
  }));

  // Contar total
  const countResult = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(recebimentosExcel)
    .where(whereClause);

  return {
    items,
    total: countResult[0]?.count || 0,
  };
}

/**
 * Retorna resumo dos recebimentos_excel
 */
export async function getRecebimentosExcelResumo(params: {
  arquivoId?: number;
  estabelecimentoId?: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
}): Promise<{
  totalItens: number;
  totalPagos: number;
  totalGlosados: number;
  valorTotal: number;
  valorGlosado: number;
} | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const { arquivoId, estabelecimentoId, convenioId, mesReferencia, anoReferencia } = params;

  const conditions: SQL[] = [];

  if (arquivoId) {
    conditions.push(eq(recebimentosExcel.arquivoId, arquivoId));
  }

  if (convenioId) {
    conditions.push(
      inArray(
        recebimentosExcel.arquivoId,
        db.select({ id: arquivos.id }).from(arquivos).where(eq(arquivos.convenioId, convenioId))
      )
    );
  }

  if (estabelecimentoId) {
    conditions.push(
      inArray(
        recebimentosExcel.arquivoId,
        db.select({ id: arquivos.id }).from(arquivos).where(eq(arquivos.estabelecimentoId, estabelecimentoId))
      )
    );
  }

  if (mesReferencia && anoReferencia) {
    conditions.push(sql`MONTH(${recebimentosExcel.dataExecucao}) = ${mesReferencia}`);
    conditions.push(sql`YEAR(${recebimentosExcel.dataExecucao}) = ${anoReferencia}`);
  } else if (mesReferencia) {
    conditions.push(sql`MONTH(${recebimentosExcel.dataExecucao}) = ${mesReferencia}`);
  } else if (anoReferencia) {
    conditions.push(sql`YEAR(${recebimentosExcel.dataExecucao}) = ${anoReferencia}`);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const result = await db
    .select({
      totalItens: sql<number>`COUNT(*)`,
      totalPagos: sql<number>`COALESCE(SUM(CAST(${recebimentosExcel.valorPagamento} AS DECIMAL(15,2))), 0)`,
      totalGlosados: sql<number>`SUM(CASE WHEN UPPER(${recebimentosExcel.situacaoItem}) LIKE '%GLOS%' THEN 1 ELSE 0 END)`,
      valorTotal: sql<number>`COALESCE(SUM(CAST(${recebimentosExcel.valorInformado} AS DECIMAL(15,2))), 0)`,
      valorGlosado: sql<number>`COALESCE(SUM(CAST(${recebimentosExcel.valorGlosa} AS DECIMAL(15,2))), 0)`,
    })
    .from(recebimentosExcel)
    .where(whereClause);

  return result[0] || null;
}

/**
 * Exclui recebimentos_excel por arquivo
 */
export async function deleteRecebimentosExcelByArquivo(arquivoId: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .delete(recebimentosExcel)
    .where(eq(recebimentosExcel.arquivoId, arquivoId));

  return result[0]?.affectedRows || 0;
}


// ============================================
// FUNÇÕES PARA TABELA DEMONSTRATIVO
// ============================================

import { demonstrativo, type InsertDemonstrativo, type Demonstrativo } from '../drizzle/schema';

/**
 * Insere múltiplos registros de demonstrativo em lote
 */
export async function insertDemonstrativoBatch(
  records: InsertDemonstrativo[]
): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (records.length === 0) return 0;

  // Inserir em lotes de 500
  const batchSize = 500;
  let totalInserted = 0;

  for (let i = 0; i < records.length; i += batchSize) {
    const batch = records.slice(i, i + batchSize);
    await db.insert(demonstrativo).values(batch);
    totalInserted += batch.length;
  }

  return totalInserted;
}

/**
 * Exclui demonstrativos por arquivo
 */
export async function deleteDemonstrativoByArquivo(arquivoId: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .delete(demonstrativo)
    .where(eq(demonstrativo.arquivoId, arquivoId));

  return result[0]?.affectedRows || 0;
}

/**
 * Busca demonstrativos por arquivo
 */
export async function getDemonstrativoByArquivo(arquivoId: number): Promise<Demonstrativo[]> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .select()
    .from(demonstrativo)
    .where(eq(demonstrativo.arquivoId, arquivoId));
}

/**
 * Busca demonstrativos por convênio e data de referência
 */
export async function getDemonstrativoByConvenioDataRef(
  convenioId: number,
  dataReferencia?: Date
): Promise<Demonstrativo[]> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const conditions = [eq(demonstrativo.convenioId, convenioId)];

  if (dataReferencia) {
    conditions.push(eq(demonstrativo.dataReferencia, dataReferencia));
  }

  return await db
    .select()
    .from(demonstrativo)
    .where(and(...conditions));
}

/**
 * Conta registros de demonstrativo por arquivo
 */
export async function countDemonstrativoByArquivo(arquivoId: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(demonstrativo)
    .where(eq(demonstrativo.arquivoId, arquivoId));

  return result[0]?.count || 0;
}


// ============ DEMONSTRATIVO - Funções de Consulta ============

/**
 * Lista demonstrativos com filtros e paginação, agrupados por conta (guia)
 */
export async function getDemonstrativoContas(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  arquivoId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  dataPagamento?: string;
  search?: string;
  statusGlosa?: "todos" | "pago" | "glosado" | "parcial";
  page?: number;
  pageSize?: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0, page: 1, totalPages: 0 };

  const conditions: SQL[] = [];

  // Filtro por estabelecimento
  if (params.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  if (params.arquivoId) {
    conditions.push(eq(demonstrativo.arquivoId, params.arquivoId));
  }

  // Filtro por mês/ano de referência
  if (params.mesReferencia && params.anoReferencia) {
    const dataInicio = new Date(params.anoReferencia, params.mesReferencia - 1, 1);
    const dataFim = new Date(params.anoReferencia, params.mesReferencia, 0);
    const dataInicioStr = dataInicio.toISOString().split('T')[0];
    const dataFimStr = dataFim.toISOString().split('T')[0];
    conditions.push(
      sql`${demonstrativo.dataReferencia} >= ${dataInicioStr} AND ${demonstrativo.dataReferencia} <= ${dataFimStr}`
    );
  }

  // Filtro por data de pagamento
  if (params.dataPagamento) {
    conditions.push(
      sql`DATE(${demonstrativo.dataPagamento}) = ${params.dataPagamento}`
    );
  }

  // Filtro de busca
  if (params.search) {
    conditions.push(
      or(
        like(demonstrativo.numeroGuia, `%${params.search}%`),
        like(demonstrativo.nomeBeneficiario, `%${params.search}%`),
        like(demonstrativo.carteiraBeneficiario, `%${params.search}%`),
        like(demonstrativo.protocolo, `%${params.search}%`)
      )!
    );
  }

  const page = params.page || 1;
  const pageSize = params.pageSize || 20;
  const offset = (page - 1) * pageSize;

  // Buscar contas agrupadas por chave composta (guia + lote + protocolo)
  // Isso permite separar altas administrativas (mesma guia, lotes diferentes)
  const contasQuery = db
    .select({
      numeroGuia: demonstrativo.numeroGuia,
      protocolo: demonstrativo.protocolo,
      lotePrestador: demonstrativo.lotePrestador,
      carteiraBeneficiario: demonstrativo.carteiraBeneficiario,
      nomeBeneficiario: demonstrativo.nomeBeneficiario,
      dataPagamento: demonstrativo.dataPagamento,
      dataExecucao: sql<string>`MIN(${demonstrativo.dataExecucao})`,
      dataReferencia: demonstrativo.dataReferencia,
      convenioId: demonstrativo.convenioId,
      arquivoId: sql<number>`MAX(${demonstrativo.arquivoId})`,
      origemTipo: sql<string>`MAX(${demonstrativo.origemTipo})`,
      totalItens: sql<number>`COUNT(*)`,
      valorTotal: sql<string>`SUM(COALESCE(${demonstrativo.valorPago}, 0))`,
      valorGlosado: sql<string>`SUM(COALESCE(${demonstrativo.valorGlosa}, 0))`,
      valorInformado: sql<string>`SUM(COALESCE(${demonstrativo.valorInformado}, 0))`,
      itensGlosados: sql<number>`SUM(CASE WHEN COALESCE(${demonstrativo.valorGlosa}, 0) > 0 THEN 1 ELSE 0 END)`,
    })
    .from(demonstrativo)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(
      demonstrativo.numeroGuia,
      demonstrativo.protocolo,
      demonstrativo.lotePrestador,
      demonstrativo.carteiraBeneficiario,
      demonstrativo.nomeBeneficiario,
      demonstrativo.dataPagamento,
      demonstrativo.dataReferencia,
      demonstrativo.convenioId
    )
    .orderBy(desc(demonstrativo.dataPagamento))
    .limit(pageSize)
    .offset(offset);

  // Contar total de contas (usando chave composta: guia + lote + protocolo)
  const countQuery = db
    .select({
      count: sql<number>`COUNT(DISTINCT CONCAT(
        COALESCE(${demonstrativo.numeroGuia}, ''), '-',
        COALESCE(${demonstrativo.lotePrestador}, ''), '-',
        COALESCE(${demonstrativo.protocolo}, '')
      ))`
    })
    .from(demonstrativo)
    .where(conditions.length > 0 ? and(...conditions) : undefined);

  const [contas, countResult] = await Promise.all([contasQuery, countQuery]);

  // Identificar guias com múltiplos lotes (altas administrativas)
  // Buscar todas as guias que aparecem com mais de um lote diferente
  const guiasMultiplosLotes = await db
    .select({
      numeroGuia: demonstrativo.numeroGuia,
      totalLotes: sql<number>`COUNT(DISTINCT ${demonstrativo.lotePrestador})`,
    })
    .from(demonstrativo)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(demonstrativo.numeroGuia)
    .having(sql`COUNT(DISTINCT ${demonstrativo.lotePrestador}) > 1`);

  // Criar um Set com as guias que têm múltiplos lotes
  const guiasComAltaAdm = new Set(guiasMultiplosLotes.map(g => g.numeroGuia));

  // Adicionar flag de alta administrativa a cada conta
  const contasComFlag = contas.map(conta => ({
    ...conta,
    isAltaAdministrativa: guiasComAltaAdm.has(conta.numeroGuia),
    totalLotesGuia: guiasMultiplosLotes.find(g => g.numeroGuia === conta.numeroGuia)?.totalLotes || 1,
  }));

  // Filtrar por status de glosa se necessário
  let filteredContas = contasComFlag;
  if (params.statusGlosa && params.statusGlosa !== "todos") {
    filteredContas = contasComFlag.filter(conta => {
      const valorGlosa = parseFloat(conta.valorGlosado || "0");
      const valorPago = parseFloat(conta.valorTotal || "0");

      if (params.statusGlosa === "pago") {
        return valorGlosa === 0 && valorPago > 0;
      } else if (params.statusGlosa === "glosado") {
        return valorGlosa > 0 && valorPago === 0;
      } else if (params.statusGlosa === "parcial") {
        return valorGlosa > 0 && valorPago > 0;
      }
      return true;
    });
  }

  const total = countResult[0]?.count || 0;

  return {
    items: filteredContas,
    total,
    page,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * Busca itens de uma conta específica (por guia)
 */
export async function getDemonstrativoItensPorGuia(params: {
  numeroGuia: string;
  protocolo?: string;
  convenioId?: number;
  arquivoId?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [eq(demonstrativo.numeroGuia, params.numeroGuia)];

  if (params.protocolo) {
    conditions.push(eq(demonstrativo.protocolo, params.protocolo));
  }

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  if (params.arquivoId) {
    conditions.push(eq(demonstrativo.arquivoId, params.arquivoId));
  }

  return db
    .select()
    .from(demonstrativo)
    .where(and(...conditions))
    .orderBy(demonstrativo.sequencialItem);
}

/**
 * Busca itens glosados para recurso de glosa
 */
export async function getDemonstrativoItensGlosados(params: {
  convenioId?: number;
  arquivoId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  dataPagamento?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}) {
  const db = await getDb();
  if (!db) return { items: [], total: 0, page: 1, totalPages: 0 };

  const conditions: SQL[] = [
    // Apenas itens com glosa > 0
    gt(sql`COALESCE(${demonstrativo.valorGlosa}, 0)`, 0)
  ];

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  if (params.arquivoId) {
    conditions.push(eq(demonstrativo.arquivoId, params.arquivoId));
  }

  // Filtro por data de pagamento (prioridade sobre mês/ano)
  if (params.dataPagamento) {
    conditions.push(eq(demonstrativo.dataPagamento, params.dataPagamento));
  } else if (params.mesReferencia && params.anoReferencia) {
    // Filtro por mês/ano de referência (fallback)
    const dataInicio = new Date(params.anoReferencia, params.mesReferencia - 1, 1);
    const dataFim = new Date(params.anoReferencia, params.mesReferencia, 0);
    const dataInicioStr = dataInicio.toISOString().split('T')[0];
    const dataFimStr = dataFim.toISOString().split('T')[0];
    conditions.push(
      sql`${demonstrativo.dataReferencia} >= ${dataInicioStr} AND ${demonstrativo.dataReferencia} <= ${dataFimStr}`
    );
  }

  // Filtro de busca
  if (params.search) {
    conditions.push(
      or(
        like(demonstrativo.numeroGuia, `%${params.search}%`),
        like(demonstrativo.nomeBeneficiario, `%${params.search}%`),
        like(demonstrativo.codigoGlosa, `%${params.search}%`),
        like(demonstrativo.codigoItem, `%${params.search}%`)
      )!
    );
  }

  const page = params.page || 1;
  const pageSize = params.pageSize || 50;
  const offset = (page - 1) * pageSize;

  const [items, countResult] = await Promise.all([
    db
      .select({
        id: demonstrativo.id,
        arquivoId: demonstrativo.arquivoId,
        origemTipo: demonstrativo.origemTipo,
        convenioId: demonstrativo.convenioId,
        numeroGuia: demonstrativo.numeroGuia,
        protocolo: demonstrativo.protocolo,
        carteiraBeneficiario: demonstrativo.carteiraBeneficiario,
        nomeBeneficiario: demonstrativo.nomeBeneficiario,
        dataPagamento: demonstrativo.dataPagamento,
        dataReferencia: demonstrativo.dataReferencia,
        sequencialItem: demonstrativo.sequencialItem,
        codigoItem: demonstrativo.codigoItem,
        descricaoItem: demonstrativo.descricaoItem,
        dataExecucao: demonstrativo.dataExecucao,
        quantidade: demonstrativo.quantidade,
        valorInformado: demonstrativo.valorInformado,
        valorPago: demonstrativo.valorPago,
        valorGlosa: demonstrativo.valorGlosa,
        codigoGlosa: demonstrativo.codigoGlosa,
        situacaoItem: demonstrativo.situacaoItem,
        tipoLancamento: demonstrativo.tipoLancamento,
        erroTiss: demonstrativo.erroTiss,
      })
      .from(demonstrativo)
      .where(and(...conditions))
      .orderBy(desc(demonstrativo.dataPagamento), demonstrativo.numeroGuia)
      .limit(pageSize)
      .offset(offset),
    db
      .select({ count: sql<number>`COUNT(*)` })
      .from(demonstrativo)
      .where(and(...conditions)),
  ]);

  const total = countResult[0]?.count || 0;

  return {
    items,
    total,
    page,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * Resumo de demonstrativo por convênio
 */
export async function getDemonstrativoResumo(params: {
  estabelecimentoId?: number;
  convenioId?: number;
  mesReferencia?: number;
  anoReferencia?: number;
  dataPagamento?: string;
}) {
  const db = await getDb();
  if (!db) return { totalContas: 0, totalItens: 0, valorTotal: 0, valorGlosado: 0, valorPago: 0 };

  const conditions: SQL[] = [];

  // Filtro por estabelecimento
  if (params.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  // Filtro por mês/ano de referência
  if (params.mesReferencia && params.anoReferencia) {
    const dataInicio = new Date(params.anoReferencia, params.mesReferencia - 1, 1);
    const dataFim = new Date(params.anoReferencia, params.mesReferencia, 0);
    const dataInicioStr = dataInicio.toISOString().split('T')[0];
    const dataFimStr = dataFim.toISOString().split('T')[0];
    conditions.push(
      sql`${demonstrativo.dataReferencia} >= ${dataInicioStr} AND ${demonstrativo.dataReferencia} <= ${dataFimStr}`
    );
  }

  // Filtro por data de pagamento
  if (params.dataPagamento) {
    conditions.push(
      sql`DATE(${demonstrativo.dataPagamento}) = ${params.dataPagamento}`
    );
  }

  const result = await db
    .select({
      totalContas: sql<number>`COUNT(DISTINCT CONCAT(COALESCE(${demonstrativo.numeroGuia}, ''), '-', COALESCE(${demonstrativo.protocolo}, '')))`,
      totalItens: sql<number>`COUNT(*)`,
      valorTotal: sql<string>`SUM(COALESCE(${demonstrativo.valorInformado}, 0))`,
      valorGlosado: sql<string>`SUM(COALESCE(${demonstrativo.valorGlosa}, 0))`,
      valorPago: sql<string>`SUM(COALESCE(${demonstrativo.valorPago}, 0))`,
    })
    .from(demonstrativo)
    .where(conditions.length > 0 ? and(...conditions) : undefined);

  return {
    totalContas: result[0]?.totalContas || 0,
    totalItens: result[0]?.totalItens || 0,
    valorTotal: parseFloat(result[0]?.valorTotal || "0"),
    valorGlosado: parseFloat(result[0]?.valorGlosado || "0"),
    valorPago: parseFloat(result[0]?.valorPago || "0"),
  };
}

/**
 * Busca competências (mês/ano) disponíveis na tabela demonstrativo
 * Retorna lista de {mes, ano, label, total} ordenada do mais recente ao mais antigo
 */
export async function getDemonstrativoCompetencias(params: {
  estabelecimentoId?: number;
  convenioId?: number;
}) {
  const db = await getDb();
  if (!db) return [];

  const conditions: SQL[] = [
    sql`${demonstrativo.dataReferencia} IS NOT NULL`
  ];

  if (params.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  const result = await db
    .select({
      mes: sql<number>`MONTH(${demonstrativo.dataReferencia})`.as('mes_ref'),
      ano: sql<number>`YEAR(${demonstrativo.dataReferencia})`.as('ano_ref'),
      total: sql<number>`COUNT(*)`.as('total'),
    })
    .from(demonstrativo)
    .where(and(...conditions))
    .groupBy(
      sql`mes_ref`,
      sql`ano_ref`
    )
    .orderBy(
      desc(sql`ano_ref`),
      desc(sql`mes_ref`)
    );

  return result.map(r => ({
    mes: r.mes,
    ano: r.ano,
    label: `${String(r.mes).padStart(2, '0')}/${r.ano}`,
    value: `${r.mes}-${r.ano}`,
    total: r.total,
  }));
}



/**
 * Busca datas de pagamento disponíveis na tabela demonstrativo
 * Retorna lista de datas (YYYY-MM-DD) com quantidade de itens
 */
export async function getDemonstrativoDatasPagamento(params: {
  estabelecimentoId?: number;
  convenioId?: number;
}) {
  const db = await getDb();

  const conditions: SQL[] = [
    sql`${demonstrativo.dataPagamento} IS NOT NULL`
  ];

  if (params.estabelecimentoId) {
    conditions.push(eq(demonstrativo.estabelecimentoId, params.estabelecimentoId));
  }

  if (params.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, params.convenioId));
  }

  const result = await db
    .select({
      dataPagamento: sql<string>`DATE(${demonstrativo.dataPagamento})`.as('data_pag'),
      total: sql<number>`COUNT(*)`.as('total'),
    })
    .from(demonstrativo)
    .where(and(...conditions))
    .groupBy(sql`data_pag`)
    .orderBy(desc(sql`data_pag`));

  return result.map(r => ({
    value: r.dataPagamento,
    label: new Date(r.dataPagamento + 'T12:00:00').toLocaleDateString('pt-BR'),
    total: r.total,
  }));
}

// ============ AVISOS INTERNOS FUNCTIONS ============

export async function listarAvisosInternos() {
  const db = await getDb();
  if (!db) return [];
  const result = await db
    .select()
    .from(avisosInternos)
    .orderBy(desc(avisosInternos.createdAt));
  return result;
}

export async function listarAvisosAtivos() {
  const db = await getDb();
  if (!db) return [];
  const agora = new Date();
  const result = await db
    .select()
    .from(avisosInternos)
    .where(
      and(
        eq(avisosInternos.ativo, "sim"),
        or(
          isNull(avisosInternos.expiraEm),
          sql`${avisosInternos.expiraEm} > ${agora}`
        )
      )
    )
    .orderBy(desc(avisosInternos.createdAt));
  return result;
}

export async function criarAvisoInterno(data: {
  titulo: string;
  conteudo: string;
  tipo: "informacao" | "alerta" | "urgente";
  criadoPorId: number;
  criadoPorNome: string;
  expiraEm?: Date | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const result = await db.insert(avisosInternos).values({
    titulo: data.titulo,
    conteudo: data.conteudo,
    tipo: data.tipo,
    criadoPorId: data.criadoPorId,
    criadoPorNome: data.criadoPorNome,
    expiraEm: data.expiraEm || null,
  });
  return result;
}

export async function editarAvisoInterno(id: number, data: {
  titulo?: string;
  conteudo?: string;
  tipo?: "informacao" | "alerta" | "urgente";
  ativo?: "sim" | "nao";
  expiraEm?: Date | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .update(avisosInternos)
    .set(data)
    .where(eq(avisosInternos.id, id));
}

export async function excluirAvisoInterno(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(avisosInternos).where(eq(avisosInternos.id, id));
}


// ============ NOVOS RELATÓRIOS BI ============


/**
 * Buscar dados de faturamento_tiss para relatório
 */
export async function getRelatorioFaturamento(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenioId?: number;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const conditions = [eq(faturamentoTiss.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(gte(faturamentoTiss.dataExecucao, filtros.dataInicio));
  }

  if (filtros?.dataFim) {
    conditions.push(lte(faturamentoTiss.dataExecucao, filtros.dataFim));
  }

  if (filtros?.convenioId) {
    conditions.push(eq(faturamentoTiss.convenioId, filtros.convenioId));
  }

  return await db
    .select()
    .from(faturamentoTiss)
    .where(and(...conditions));
}

/**
 * Buscar dados de demonstrativo para relatório
 */
export async function getRelatorioDemonstrativo(
  estabelecimentoId: number,
  filtros?: {
    dataInicio?: Date;
    dataFim?: Date;
    convenioId?: number;
  }
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const conditions = [eq(demonstrativo.estabelecimentoId, estabelecimentoId)];

  if (filtros?.dataInicio) {
    conditions.push(gte(demonstrativo.dataExecucao, filtros.dataInicio));
  }

  if (filtros?.dataFim) {
    conditions.push(lte(demonstrativo.dataExecucao, filtros.dataFim));
  }

  if (filtros?.convenioId) {
    conditions.push(eq(demonstrativo.convenioId, filtros.convenioId));
  }

  return await db
    .select()
    .from(demonstrativo)
    .where(and(...conditions));
}


// ========================================
// NOTIFICAÇÕES DE ATENDIMENTOS (MySQL interno)
// ========================================

export async function verificarAtendimentosDoEstabelecimento(
  estabelecimentoId: number,
  numatends: string[],
): Promise<boolean> {
  const db = await getDb();
  if (!db || !Number.isInteger(estabelecimentoId) || estabelecimentoId <= 0) return false;
  const unicos = [...new Set(numatends.map((value) => value.trim()).filter(Boolean))];
  if (unicos.length === 0) return false;
  const { atendimentos: atendimentosUnificados } = await import("../drizzle/schema-integracao");
  const encontrados = await db
    .selectDistinct({ numero: atendimentosUnificados.numero_atendimento })
    .from(atendimentosUnificados)
    .where(and(
      eq(atendimentosUnificados.estabelecimentoId, estabelecimentoId),
      eq(atendimentosUnificados.ativoNaFonte, true),
      inArray(atendimentosUnificados.numero_atendimento, unicos),
    ));
  return encontrados.filter((row) => row.numero).length === unicos.length;
}

export async function salvarNotificacaoAtendimento(dados: {
  numatend: string;
  estabelecimentoId: number;
  observacao: string;
  usuario?: string;
  itens: Array<{
    motivo: string;
    setor?: string;
    medico?: string;
  }>;
}): Promise<number | null> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db.insert(notificacoesAtendimento).values({
    numatend: dados.numatend,
    estabelecimentoId: dados.estabelecimentoId,
    observacao: dados.observacao || "",
    usuario: dados.usuario ?? null,
  });

  const notificacaoId = result[0].insertId;

  if (dados.itens && dados.itens.length > 0) {
    await db.insert(notificacoesAtendimentoItem).values(
      dados.itens.map((item) => ({
        notificacaoId,
        motivo: item.motivo,
        setor: item.setor || "",
        medico: item.medico || "",
      }))
    );
  }

  return notificacaoId;
}

export async function salvarNotificacoesAtendimentoEmLote(dados: Array<{
  numatend: string;
  estabelecimentoId: number;
  observacao: string;
  usuario?: string;
  itens: Array<{
    motivo: string;
    setor?: string;
    medico?: string;
  }>;
}>): Promise<{ salvos: number; erros: number }> {
  let salvos = 0;
  let erros = 0;

  for (const notif of dados) {
    try {
      await salvarNotificacaoAtendimento(notif);
      salvos++;
    } catch (e) {
      console.error(`[NotificacaoMySQL] Erro ao salvar notificação para ${notif.numatend}:`, e);
      erros++;
    }
  }

  return { salvos, erros };
}

export async function buscarNotificacoesAtendimento(numatends: string[], estabelecimentoId: number): Promise<Record<string, {
  motivo: string;
  observacao: string;
  usuario: string | null;
  criadoEm: Date;
}>> {
  const db = await getDb();
  if (!db) return {};

  if (numatends.length === 0) return {};

  // Buscar notificações mais recentes para cada numatend
  const notificacoes = await db
    .select()
    .from(notificacoesAtendimento)
    .where(and(
      eq(notificacoesAtendimento.estabelecimentoId, estabelecimentoId),
      inArray(notificacoesAtendimento.numatend, numatends),
    ))
    .orderBy(desc(notificacoesAtendimento.criadoEm));

  if (notificacoes.length === 0) return {};

  // Agrupar por numatend (pegar a mais recente de cada)
  const maisRecentePorAtend: Record<string, typeof notificacoes[0]> = {};
  for (const n of notificacoes) {
    if (!maisRecentePorAtend[n.numatend]) {
      maisRecentePorAtend[n.numatend] = n;
    }
  }

  // Buscar itens das notificações mais recentes
  const notifIds = Object.values(maisRecentePorAtend).map((n) => n.id);
  const itens = await db
    .select()
    .from(notificacoesAtendimentoItem)
    .where(inArray(notificacoesAtendimentoItem.notificacaoId, notifIds));

  // Montar resultado
  const resultado: Record<string, {
    motivo: string;
    observacao: string;
    usuario: string | null;
    criadoEm: Date;
  }> = {};

  for (const [numatend, notif] of Object.entries(maisRecentePorAtend)) {
    const itensNotif = itens.filter((i) => i.notificacaoId === notif.id);
    const motivos = itensNotif.map((i) => i.motivo);
    resultado[numatend] = {
      motivo: motivos.length > 0 ? motivos[0] : "notificado",
      observacao: notif.observacao,
      usuario: notif.usuario,
      criadoEm: notif.criadoEm,
    };
  }

  return resultado;
}

export async function getHistoricoNotificacoesAtendimento(numatend: string, estabelecimentoId: number): Promise<Array<{
  id: number;
  observacao: string;
  usuario: string | null;
  criadoEm: Date;
  itens: Array<{
    motivo: string;
    setor: string;
    medico: string;
  }>;
}>> {
  const db = await getDb();
  if (!db) return [];

  const notificacoes = await db
    .select()
    .from(notificacoesAtendimento)
    .where(and(
      eq(notificacoesAtendimento.estabelecimentoId, estabelecimentoId),
      eq(notificacoesAtendimento.numatend, numatend),
    ))
    .orderBy(desc(notificacoesAtendimento.criadoEm));

  if (notificacoes.length === 0) return [];

  const notifIds = notificacoes.map((n) => n.id);
  const itens = await db
    .select()
    .from(notificacoesAtendimentoItem)
    .where(inArray(notificacoesAtendimentoItem.notificacaoId, notifIds));

  return notificacoes.map((n) => ({
    id: n.id,
    observacao: n.observacao,
    usuario: n.usuario,
    criadoEm: n.criadoEm,
    itens: itens
      .filter((i) => i.notificacaoId === n.id)
      .map((i) => ({
        motivo: i.motivo,
        setor: i.setor,
        medico: i.medico,
      })),
  }));
}

export async function salvarHistoricoNotificacoesAtendimento(dados: {
  estabelecimentoId: number;
  qtdAtendimentos: number;
  observacao: string;
  usuario?: string | null;
  atendimentos: unknown[];
  notificacoes: unknown[];
}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível");
  const result = await db.insert(historicoNotificacoesAtendimento).values({
    estabelecimentoId: dados.estabelecimentoId,
    qtdAtendimentos: dados.qtdAtendimentos,
    observacao: dados.observacao,
    usuario: dados.usuario || null,
    atendimentosJson: dados.atendimentos,
    notificacoesJson: dados.notificacoes,
  });
  return Number(result[0].insertId);
}

export async function listarHistoricoNotificacoesAtendimento(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(historicoNotificacoesAtendimento)
    .where(eq(historicoNotificacoesAtendimento.estabelecimentoId, estabelecimentoId))
    .orderBy(desc(historicoNotificacoesAtendimento.criadoEm))
    .limit(100);
  return rows.map((row) => ({
    id: row.id,
    dataGeracao: row.criadoEm,
    qtdAtendimentos: row.qtdAtendimentos,
    observacao: row.observacao,
    usuario: row.usuario,
    atendimentos: Array.isArray(row.atendimentosJson) ? row.atendimentosJson : [],
    notificacoes: Array.isArray(row.notificacoesJson) ? row.notificacoesJson : [],
  }));
}

// ============ HISTÓRICO XML RECURSO DE GLOSA ============

export async function atualizarXmlLote(loteId: number, xmlUrl: string, xmlKey: string) {
  const db = await getDb();
  if (!db) return;
  await db
    .update(lotesRecurso)
    .set({
      xmlUrl,
      xmlKey,
      xmlGeradoEm: new Date(),
    })
    .where(eq(lotesRecurso.id, loteId));
}

export async function getHistoricoXmlLote(loteId: number) {
  const db = await getDb();
  if (!db) return null;
  const lote = await db
    .select({
      id: lotesRecurso.id,
      numeroLote: lotesRecurso.numeroLote,
      xmlUrl: lotesRecurso.xmlUrl,
      xmlKey: lotesRecurso.xmlKey,
      xmlGeradoEm: lotesRecurso.xmlGeradoEm,
      status: lotesRecurso.status,
      createdAt: lotesRecurso.createdAt,
    })
    .from(lotesRecurso)
    .where(eq(lotesRecurso.id, loteId))
    .limit(1);

  if (lote.length === 0) return null;

  return {
    lote: lote[0],
    temXml: !!lote[0].xmlUrl,
  };
}


import { contasConvenioResumo } from "../drizzle/schema";

// ============================================================
// MÉTRICAS DE IMPORTAÇÃO VIA BANCO (INTEGRADOR DE DADOS)
// ============================================================

export interface MetricasImportacaoBanco {
  resumo: {
    totalContas: number;
    totalItens: number;
    valorTotal: number;
    contasHoje: number;
    valorHoje: number;
    mediaItensPorConta: number;
    mediaValorPorConta: number;
  };
  porDia: Array<{
    data: string;
    contas: number;
    itens: number;
    valor: number;
  }>;
  porUsuario: Array<{
    userId: number;
    userName: string;
    totalContas: number;
    totalItens: number;
    valorTotal: number;
    mediaValorPorConta: number;
    ultimaImportacao: string | null;
  }>;
  porConvenio: Array<{
    convenio: string;
    totalContas: number;
    totalItens: number;
    valorTotal: number;
  }>;
  ultimasImportacoes: Array<{
    numeroConta: string;
    convenio: string | null;
    paciente: string | null;
    totalItens: number;
    valorTotal: number;
    importadoPor: string;
    dataImportacao: string;
  }>;
}

export async function getMetricasImportacaoBanco(filters: {
  dataInicio?: Date;
  dataFim?: Date;
  estabelecimentoId?: number;
}): Promise<MetricasImportacaoBanco> {
  const db = await getDb();
  if (!db) return {
    resumo: {
      totalContas: 0,
      totalItens: 0,
      valorTotal: 0,
      contasHoje: 0,
      valorHoje: 0,
      mediaItensPorConta: 0,
      mediaValorPorConta: 0,
    },
    porDia: [],
    porUsuario: [],
    porConvenio: [],
    ultimasImportacoes: [],
  };

  // Buscar contas importadas via banco
  const conditions: any[] = [
    eq(contasConvenioResumo.origem, "BANCO_CLIENTE"),
  ];

  if (filters.dataInicio) {
    conditions.push(gte(contasConvenioResumo.criadoEm, filters.dataInicio));
  }
  if (filters.dataFim) {
    conditions.push(lte(contasConvenioResumo.criadoEm, filters.dataFim));
  }
  if (filters.estabelecimentoId) {
    conditions.push(eq(contasConvenioResumo.estabelecimentoId, filters.estabelecimentoId));
  }

  const contasImportadas = await db
    .select()
    .from(contasConvenioResumo)
    .where(and(...conditions))
    .orderBy(desc(contasConvenioResumo.criadoEm));

  // Buscar usuários
  const userIds = Array.from(new Set(contasImportadas.filter(c => c.buscadoPor).map(c => c.buscadoPor!)));
  const usuariosResult = userIds.length > 0 ? await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds)) : [];
  const userMap = new Map(usuariosResult.map(u => [u.id, u.name]));

  // Calcular métricas
  const hoje = new Date().toISOString().split('T')[0];
  let totalContas = 0;
  let totalItens = 0;
  let valorTotal = 0;
  let contasHoje = 0;
  let valorHoje = 0;

  const porDiaMap: { [key: string]: { contas: number; itens: number; valor: number } } = {};
  const porUsuarioMap: { [key: number]: { totalContas: number; totalItens: number; valorTotal: number; ultimaImportacao: string | null } } = {};
  const porConvenioMap: { [key: string]: { totalContas: number; totalItens: number; valorTotal: number } } = {};

  for (const conta of contasImportadas) {
    const dataConta = conta.criadoEm ? new Date(conta.criadoEm).toISOString().split('T')[0] : 'N/A';
    const qtdItens = conta.totalItens || 0;
    const valorConta = parseFloat(String(conta.valorTotal || 0));

    totalContas++;
    totalItens += qtdItens;
    valorTotal += valorConta;

    if (dataConta === hoje) {
      contasHoje++;
      valorHoje += valorConta;
    }

    // Por dia
    if (!porDiaMap[dataConta]) {
      porDiaMap[dataConta] = { contas: 0, itens: 0, valor: 0 };
    }
    porDiaMap[dataConta].contas++;
    porDiaMap[dataConta].itens += qtdItens;
    porDiaMap[dataConta].valor += valorConta;

    // Por usuário
    if (conta.buscadoPor) {
      if (!porUsuarioMap[conta.buscadoPor]) {
        porUsuarioMap[conta.buscadoPor] = { totalContas: 0, totalItens: 0, valorTotal: 0, ultimaImportacao: null };
      }
      porUsuarioMap[conta.buscadoPor].totalContas++;
      porUsuarioMap[conta.buscadoPor].totalItens += qtdItens;
      porUsuarioMap[conta.buscadoPor].valorTotal += valorConta;
      if (!porUsuarioMap[conta.buscadoPor].ultimaImportacao || dataConta > porUsuarioMap[conta.buscadoPor].ultimaImportacao!) {
        porUsuarioMap[conta.buscadoPor].ultimaImportacao = dataConta;
      }
    }

    // Por convênio
    const nomeConvenio = conta.convenio || "Sem convênio";
    if (!porConvenioMap[nomeConvenio]) {
      porConvenioMap[nomeConvenio] = { totalContas: 0, totalItens: 0, valorTotal: 0 };
    }
    porConvenioMap[nomeConvenio].totalContas++;
    porConvenioMap[nomeConvenio].totalItens += qtdItens;
    porConvenioMap[nomeConvenio].valorTotal += valorConta;
  }

  // Converter mapas para arrays
  const porDia = Object.entries(porDiaMap)
    .map(([data, valores]) => ({ data, ...valores }))
    .sort((a, b) => a.data.localeCompare(b.data))
    .slice(-30);

  const porUsuario = Object.entries(porUsuarioMap)
    .map(([userId, valores]) => ({
      userId: parseInt(userId),
      userName: userMap.get(parseInt(userId)) || 'Usuário Desconhecido',
      ...valores,
      mediaValorPorConta: valores.totalContas > 0 ? valores.valorTotal / valores.totalContas : 0,
    }))
    .sort((a, b) => b.totalContas - a.totalContas);

  const porConvenio = Object.entries(porConvenioMap)
    .map(([convenio, valores]) => ({
      convenio,
      ...valores,
    }))
    .sort((a, b) => b.valorTotal - a.valorTotal);

  // Últimas 20 importações
  const ultimasImportacoes = contasImportadas.slice(0, 20).map(c => ({
    numeroConta: c.numeroConta,
    convenio: c.convenio,
    paciente: c.pacienteNome,
    totalItens: c.totalItens || 0,
    valorTotal: parseFloat(String(c.valorTotal || 0)),
    importadoPor: c.buscadoPor ? (userMap.get(c.buscadoPor) || 'Desconhecido') : 'Sistema',
    dataImportacao: c.criadoEm ? new Date(c.criadoEm).toISOString() : '',
  }));

  return {
    resumo: {
      totalContas,
      totalItens,
      valorTotal,
      contasHoje,
      valorHoje,
      mediaItensPorConta: totalContas > 0 ? Math.round(totalItens / totalContas) : 0,
      mediaValorPorConta: totalContas > 0 ? valorTotal / totalContas : 0,
    },
    porDia,
    porUsuario,
    porConvenio,
    ultimasImportacoes,
  };
}


/**
 * Analisa padrões de cobrança a partir dos dados do Tasy (contas_convenio_itens)
 * Gera padrões por composição, preços, quantidade e médico
 */
export async function analisarPadroesCobrancaTasy(params: {
  estabelecimentoId: number;
  convenioId?: number;
  competencia?: string;
}): Promise<{
  padroesComposicao: Array<{
    codigoProcedimento: string;
    descricao: string;
    tipo: string;
    totalOcorrencias: number;
    contasComItem: number;
    frequenciaPercentual: number;
    quantidadeMedia: number;
    quantidadeMin: number;
    quantidadeMax: number;
    valorUnitarioMedio: number;
    valorUnitarioMin: number;
    valorUnitarioMax: number;
    valorTotalMedio: number;
    itensAssociados: Array<{
      codigo: string;
      descricao: string;
      tipo: string;
      frequencia: number;
      quantidadeMedia: number;
      valorUnitarioMedio: number;
    }>;
  }>;
  padroesPorMedico: Array<{
    profissional: string;
    totalContas: number;
    totalItens: number;
    codigosUnicos: number;
    valorTotal: number;
    valorMedioPorConta: number;
    itensFrequentes: Array<{
      codigo: string;
      descricao: string;
      ocorrencias: number;
      quantidadeMedia: number;
      valorMedio: number;
    }>;
  }>;
  resumoPrecos: Array<{
    codigoItem: string;
    descricao: string;
    tipo: string;
    precoMedio: number;
    precoMin: number;
    precoMax: number;
    desvioPadrao: number;
    totalOcorrencias: number;
  }>;
  totalContas: number;
  totalItens: number;
}> {
  const db = await getDb();
  if (!db) return { padroesComposicao: [], padroesPorMedico: [], resumoPrecos: [], totalContas: 0, totalItens: 0 };

  // Filtros
  let whereClause = `WHERE cci.estabelecimentoId = ${params.estabelecimentoId}`;
  if (params.convenioId) {
    whereClause += ` AND cci.convenioId = ${params.convenioId}`;
  }
  if (params.competencia) {
    whereClause += ` AND cci.competencia = '${params.competencia.replace(/'/g, "''")}'`;
  }

  // -------------------------------------------------------
  // 1. Buscar todos os itens das contas
  // -------------------------------------------------------
  const [itensRows] = await db.execute(sql.raw(`
    SELECT cci.numeroConta, cci.codigoItem, cci.descricaoItem, cci.tipoItem,
           cci.quantidade, cci.valorUnitario, cci.valorTotal, cci.profissionalExecutante,
           cci.setor
    FROM contas_convenio_itens cci
    ${whereClause}
    ORDER BY cci.numeroConta, cci.codigoItem
  `));
  const itens = itensRows as unknown as any[];

  if (itens.length === 0) {
    return { padroesComposicao: [], padroesPorMedico: [], resumoPrecos: [], totalContas: 0, totalItens: 0 };
  }

  // -------------------------------------------------------
  // 2. Agrupar por conta
  // -------------------------------------------------------
  const contasMap = new Map<string, any[]>();
  for (const item of itens) {
    const conta = String(item.numeroConta || '');
    if (!contasMap.has(conta)) contasMap.set(conta, []);
    contasMap.get(conta)!.push(item);
  }

  const totalContas = contasMap.size;
  const totalItens = itens.length;

  // -------------------------------------------------------
  // 3. Padrões de Composição (quais itens aparecem juntos)
  // -------------------------------------------------------
  const padroesPorCodigo = new Map<string, {
    codigo: string;
    descricao: string;
    tipo: string;
    ocorrencias: number;
    quantidades: number[];
    valoresUnitarios: number[];
    valorTotal: number;
    contasComItem: Set<string>;
    itensAssociados: Map<string, {
      codigo: string;
      descricao: string;
      tipo: string;
      ocorrencias: number;
      quantidades: number[];
      valoresUnitarios: number[];
    }>;
  }>();

  for (const [conta, itensConta] of contasMap) {
    const codigosNaConta = new Set(itensConta.map((i: any) => String(i.codigoItem || '')));

    for (const item of itensConta) {
      const codigo = String(item.codigoItem || '');
      if (!codigo) continue;

      if (!padroesPorCodigo.has(codigo)) {
        padroesPorCodigo.set(codigo, {
          codigo,
          descricao: String(item.descricaoItem || ''),
          tipo: String(item.tipoItem || ''),
          ocorrencias: 0,
          quantidades: [],
          valoresUnitarios: [],
          valorTotal: 0,
          contasComItem: new Set(),
          itensAssociados: new Map(),
        });
      }

      const padrao = padroesPorCodigo.get(codigo)!;
      padrao.ocorrencias++;
      padrao.quantidades.push(Number(item.quantidade) || 0);
      padrao.valoresUnitarios.push(Number(item.valorUnitario) || 0);
      padrao.valorTotal += Number(item.valorTotal) || 0;
      padrao.contasComItem.add(conta);

      // Registrar itens associados (outros itens na mesma conta)
      for (const outroCodigo of codigosNaConta) {
        if (outroCodigo === codigo) continue;
        const outroItem = itensConta.find((i: any) => String(i.codigoItem) === outroCodigo);
        if (!outroItem) continue;

        if (!padrao.itensAssociados.has(outroCodigo)) {
          padrao.itensAssociados.set(outroCodigo, {
            codigo: outroCodigo,
            descricao: String(outroItem.descricaoItem || ''),
            tipo: String(outroItem.tipoItem || ''),
            ocorrencias: 0,
            quantidades: [],
            valoresUnitarios: [],
          });
        }
        const assoc = padrao.itensAssociados.get(outroCodigo)!;
        assoc.ocorrencias++;
        assoc.quantidades.push(Number(outroItem.quantidade) || 0);
        assoc.valoresUnitarios.push(Number(outroItem.valorUnitario) || 0);
      }
    }
  }

  const padroesComposicao = Array.from(padroesPorCodigo.values())
    .filter(p => p.contasComItem.size >= 3)
    .map(p => {
      const qtds = p.quantidades;
      const vals = p.valoresUnitarios;
      return {
        codigoProcedimento: p.codigo,
        descricao: p.descricao,
        tipo: p.tipo,
        totalOcorrencias: p.ocorrencias,
        contasComItem: p.contasComItem.size,
        frequenciaPercentual: Math.round((p.contasComItem.size / totalContas) * 10000) / 100,
        quantidadeMedia: Math.round((qtds.reduce((a, b) => a + b, 0) / qtds.length) * 100) / 100,
        quantidadeMin: Math.min(...qtds),
        quantidadeMax: Math.max(...qtds),
        valorUnitarioMedio: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10000) / 10000,
        valorUnitarioMin: Math.min(...vals),
        valorUnitarioMax: Math.max(...vals),
        valorTotalMedio: Math.round((p.valorTotal / p.ocorrencias) * 100) / 100,
        itensAssociados: Array.from(p.itensAssociados.values())
          .filter(a => a.ocorrencias >= 2)
          .map(a => ({
            codigo: a.codigo,
            descricao: a.descricao,
            tipo: a.tipo,
            frequencia: Math.round((a.ocorrencias / p.contasComItem.size) * 10000) / 100,
            quantidadeMedia: Math.round((a.quantidades.reduce((x, y) => x + y, 0) / a.quantidades.length) * 100) / 100,
            valorUnitarioMedio: Math.round((a.valoresUnitarios.reduce((x, y) => x + y, 0) / a.valoresUnitarios.length) * 10000) / 10000,
          }))
          .sort((a, b) => b.frequencia - a.frequencia)
          .slice(0, 15),
      };
    })
    .sort((a, b) => b.frequenciaPercentual - a.frequenciaPercentual);

  // -------------------------------------------------------
  // 4. Padrões por Médico
  // -------------------------------------------------------
  const medicoMap = new Map<string, {
    profissional: string;
    contas: Set<string>;
    totalItens: number;
    codigos: Set<string>;
    valorTotal: number;
    itensPorCodigo: Map<string, { codigo: string; descricao: string; ocorrencias: number; quantidades: number[]; valores: number[] }>;
  }>();

  for (const item of itens) {
    const prof = String(item.profissionalExecutante || '').trim();
    if (!prof || prof === 'NULL' || prof === '') continue;

    if (!medicoMap.has(prof)) {
      medicoMap.set(prof, {
        profissional: prof,
        contas: new Set(),
        totalItens: 0,
        codigos: new Set(),
        valorTotal: 0,
        itensPorCodigo: new Map(),
      });
    }
    const med = medicoMap.get(prof)!;
    med.contas.add(String(item.numeroConta || ''));
    med.totalItens++;
    med.codigos.add(String(item.codigoItem || ''));
    med.valorTotal += Number(item.valorTotal) || 0;

    const cod = String(item.codigoItem || '');
    if (!med.itensPorCodigo.has(cod)) {
      med.itensPorCodigo.set(cod, {
        codigo: cod,
        descricao: String(item.descricaoItem || ''),
        ocorrencias: 0,
        quantidades: [],
        valores: [],
      });
    }
    const ic = med.itensPorCodigo.get(cod)!;
    ic.ocorrencias++;
    ic.quantidades.push(Number(item.quantidade) || 0);
    ic.valores.push(Number(item.valorTotal) || 0);
  }

  const padroesPorMedico = Array.from(medicoMap.values())
    .filter(m => m.contas.size >= 2)
    .map(m => ({
      profissional: m.profissional,
      totalContas: m.contas.size,
      totalItens: m.totalItens,
      codigosUnicos: m.codigos.size,
      valorTotal: Math.round(m.valorTotal * 100) / 100,
      valorMedioPorConta: Math.round((m.valorTotal / m.contas.size) * 100) / 100,
      itensFrequentes: Array.from(m.itensPorCodigo.values())
        .sort((a, b) => b.ocorrencias - a.ocorrencias)
        .slice(0, 10)
        .map(ic => ({
          codigo: ic.codigo,
          descricao: ic.descricao,
          ocorrencias: ic.ocorrencias,
          quantidadeMedia: Math.round((ic.quantidades.reduce((a, b) => a + b, 0) / ic.quantidades.length) * 100) / 100,
          valorMedio: Math.round((ic.valores.reduce((a, b) => a + b, 0) / ic.valores.length) * 100) / 100,
        })),
    }))
    .sort((a, b) => b.totalContas - a.totalContas);

  // -------------------------------------------------------
  // 5. Resumo de Preços (estatísticas por código)
  // -------------------------------------------------------
  const precoMap = new Map<string, {
    codigo: string;
    descricao: string;
    tipo: string;
    precos: number[];
  }>();

  for (const item of itens) {
    const codigo = String(item.codigoItem || '');
    const preco = Number(item.valorUnitario) || 0;
    if (!codigo) continue;

    if (!precoMap.has(codigo)) {
      precoMap.set(codigo, {
        codigo,
        descricao: String(item.descricaoItem || ''),
        tipo: String(item.tipoItem || ''),
        precos: [],
      });
    }
    precoMap.get(codigo)!.precos.push(preco);
  }

  const resumoPrecos = Array.from(precoMap.values())
    .filter(p => p.precos.length >= 3)
    .map(p => {
      const media = p.precos.reduce((a, b) => a + b, 0) / p.precos.length;
      const variancia = p.precos.reduce((sum, val) => sum + Math.pow(val - media, 2), 0) / p.precos.length;
      const desvio = Math.sqrt(variancia);
      return {
        codigoItem: p.codigo,
        descricao: p.descricao,
        tipo: p.tipo,
        precoMedio: Math.round(media * 10000) / 10000,
        precoMin: Math.min(...p.precos),
        precoMax: Math.max(...p.precos),
        desvioPadrao: Math.round(desvio * 10000) / 10000,
        totalOcorrencias: p.precos.length,
      };
    })
    .sort((a, b) => b.totalOcorrencias - a.totalOcorrencias);

  return {
    padroesComposicao,
    padroesPorMedico,
    resumoPrecos,
    totalContas,
    totalItens,
  };
}

/**
 * Salva padrões de cobrança do Tasy na tabela padroesCobranca
 * Atualiza os existentes e cria novos
 */
export async function salvarPadroesCobrancaTasy(params: {
  estabelecimentoId: number;
  convenioId?: number;
  competencia?: string;
}): Promise<{ salvos: number; atualizados: number; novos: number }> {
  const analise = await analisarPadroesCobrancaTasy(params);
  const db = await getDb();
  if (!db) return { salvos: 0, atualizados: 0, novos: 0 };

  let atualizados = 0;
  let novos = 0;

  for (const padrao of analise.padroesComposicao) {
    const itensAssociadosJson = JSON.stringify(padrao.itensAssociados.map(a => ({
      codigo: a.codigo,
      descricao: a.descricao,
      tipo: a.tipo,
      frequencia: a.frequencia,
      quantidadeMedia: a.quantidadeMedia,
      valorUnitarioMedio: a.valorUnitarioMedio,
    })));

    // Calcular confiança baseada na frequência e total de ocorrências
    const confianca = Math.min(99, Math.round(
      (padrao.frequenciaPercentual * 0.5) +
      (Math.min(padrao.totalOcorrencias, 100) * 0.5)
    ));

    // Verificar se já existe
    const [existente] = await db.execute(sql.raw(`
      SELECT id, totalOcorrencias FROM padroesCobranca
      WHERE estabelecimentoId = ${params.estabelecimentoId}
        AND codigoProcedimentoPrincipal = '${padrao.codigoProcedimento.replace(/'/g, "''")}'
        ${params.convenioId ? `AND convenioId = ${params.convenioId}` : ''}
      LIMIT 1
    `));

    const rows = existente as unknown as any[];
    if (rows.length > 0) {
      // Atualizar existente
      const esc = (v: string) => v.replace(/'/g, "''");
      await db.execute(sql.raw(`
        UPDATE padroesCobranca SET
          descricaoProcedimentoPrincipal = '${esc(padrao.descricao)}',
          tipoProcedimentoPrincipal = '${esc(padrao.tipo === 'PROC/TAXA' ? 'procedimento' : 'material')}',
          itensAssociados = '${esc(itensAssociadosJson)}',
          totalOcorrencias = ${padrao.totalOcorrencias},
          valorMedioConta = ${padrao.valorTotalMedio},
          valorMinConta = ${padrao.valorUnitarioMin},
          valorMaxConta = ${padrao.valorUnitarioMax},
          confianca = ${confianca},
          profissionalExecutante = NULL,
          setor = NULL
        WHERE id = ${rows[0].id}
      `));
      atualizados++;
    } else {
      // Inserir novo
      const esc = (v: string) => v.replace(/'/g, "''");
      await db.execute(sql.raw(`
        INSERT INTO padroesCobranca (
          convenioId, estabelecimentoId, codigoProcedimentoPrincipal,
          descricaoProcedimentoPrincipal, tipoProcedimentoPrincipal,
          itensAssociados, totalOcorrencias, valorMedioConta, valorMinConta, valorMaxConta,
          confianca, status, createdAt
        ) VALUES (
          ${params.convenioId || 'NULL'}, ${params.estabelecimentoId},
          '${esc(padrao.codigoProcedimento)}', '${esc(padrao.descricao)}',
          '${esc(padrao.tipo === 'PROC/TAXA' ? 'procedimento' : 'material')}',
          '${esc(itensAssociadosJson)}', ${padrao.totalOcorrencias},
          ${padrao.valorTotalMedio}, ${padrao.valorUnitarioMin}, ${padrao.valorUnitarioMax},
          ${confianca}, 'aprendendo', NOW()
        )
      `));
      novos++;
    }
  }

  return { salvos: atualizados + novos, atualizados, novos };
}


/**
 * Publica o resultado consolidado das quatro planilhas de procedimentos em
 * uma única transação. As fontes de lookup nunca são inseridas em tabelasPreco.
 */
export async function publicarProcedimentosConsolidados(
  items: InsertTabelaPreco[],
  convenioId: number,
  estabelecimentoId: number | undefined,
  substituirExistentes: boolean,
  userId?: number,
): Promise<{ inseridos: number; desativados: number; auxiliaresRemovidos: number }> {
  if (!estabelecimentoId || !Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0) {
    throw new Error("Estabelecimento explícito obrigatório para publicação consolidada.");
  }
  const dbConn = await getDb();
  if (!dbConn) throw new Error("Banco de dados indisponível.");
  const { exigirConvenioDoEstabelecimento } = await import("./recursoGlosaPermissions");
  const { confirmarAfetados, linhasConfirmadas } = await import("./justificativasConciliacaoCompat");

  const escopoConvenio = [
    eq(tabelasPreco.convenioId, convenioId),
    eq(tabelasPreco.estabelecimentoId, estabelecimentoId),
    eq(tabelasPreco.tipo, "procedimentos"),
  ];

  return dbConn.transaction(async (tx) => {
    if (userId && userId > 0) {
      await exigirConvenioDoEstabelecimento(userId, convenioId, estabelecimentoId, "editar", tx);
    }
    const [convLock] = await tx.execute(sql`SELECT id FROM convenios
      WHERE id = ${convenioId} AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL) FOR UPDATE`);
    if (linhasConfirmadas(convLock).length !== 1) {
      throw new Error("Convênio não confirmado para publicação consolidada.");
    }

    const filtroAuxiliares = and(
      ...escopoConvenio,
      eq(tabelasPreco.ativo, "sim"),
      or(
        eq(tabelasPreco.procedimentoFonte, "preco_portes"),
        eq(tabelasPreco.procedimentoFonte, "porte_anestesico"),
      ),
    );
    const auxiliares = await tx.select({ id: tabelasPreco.id })
      .from(tabelasPreco)
      .where(filtroAuxiliares)
      .for("update");

    if (auxiliares.length > 0) {
      confirmarAfetados(
        await tx.update(tabelasPreco).set({ ativo: "nao" }).where(filtroAuxiliares),
        auxiliares.length,
      );
    }

    let desativados = 0;
    if (substituirExistentes) {
      const filtroAtivos = and(...escopoConvenio, eq(tabelasPreco.ativo, "sim"));
      const ativos = await tx.select({ id: tabelasPreco.id })
        .from(tabelasPreco)
        .where(filtroAtivos)
        .for("update");
      if (ativos.length > 0) {
        confirmarAfetados(
          await tx.update(tabelasPreco).set({ ativo: "nao" }).where(filtroAtivos),
          ativos.length,
        );
        desativados = ativos.length;
      }
    }

    const batchSize = 500;
    for (let index = 0; index < items.length; index += batchSize) {
      const slice = items.slice(index, index + batchSize);
      confirmarAfetados(await tx.insert(tabelasPreco).values(slice), slice.length);
    }

    confirmarAfetados(
      await tx.execute(sql`INSERT INTO auditLog
        (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
        VALUES ('tabelasPreco', ${convenioId}, 'publish_unimed', ${userId ?? 0}, ${estabelecimentoId},
          ${JSON.stringify({ desativados, auxiliaresDesativados: auxiliares.length })},
          ${JSON.stringify({ inseridos: items.length })})`),
      1,
    );

    return {
      inseridos: items.length,
      desativados,
      auxiliaresRemovidos: auxiliares.length,
    };
  });
}


export type UnimedExportFilters = {
  convenioId: number;
  estabelecimentoId: number;
  vigencia: string;
  tipoBeneficiario: string;
};

/** Escopo da tela: tabela específica da unidade ou tabela global (NULL). */
export function escopoExportacaoUnimed(convenioId: number, estabelecimentoId: number) {
  return and(
    eq(tabelasPreco.convenioId, convenioId),
    eq(tabelasPreco.tipo, "procedimentos" as const),
    eq(tabelasPreco.ativo, "sim"),
    or(eq(tabelasPreco.estabelecimentoId, estabelecimentoId), isNull(tabelasPreco.estabelecimentoId)),
  );
}

/** Um código por DBF: preço da unidade prevalece ao global; colisão no mesmo escopo exige revisão. */
export function selecionarLinhasUnimedPorUnidade<T extends { codigo: string; estabelecimentoId: number | null }>(
  rows: T[], estabelecimentoId: number,
): T[] {
  const porCodigo = new Map<string, T>();
  for (const row of rows) {
    if (row.estabelecimentoId !== null && row.estabelecimentoId !== estabelecimentoId) {
      throw new Error("Há procedimentos de outra unidade na exportação; operação cancelada.");
    }
    const anterior = porCodigo.get(row.codigo);
    if (!anterior) {
      porCodigo.set(row.codigo, row);
    } else if (anterior.estabelecimentoId === null && row.estabelecimentoId === estabelecimentoId) {
      porCodigo.set(row.codigo, row);
    } else if (anterior.estabelecimentoId === row.estabelecimentoId) {
      throw new Error("Há procedimentos repetidos na mesma tabela de preços; revise o cadastro antes de exportar o DBF.");
    }
  }
  return [...porCodigo.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/** Retorna as opções existentes no escopo do convênio e da unidade selecionados. */
export async function getOpcoesExportacaoUnimed(convenioId: number, estabelecimentoId: number) {
  const dbConn = await getDb();
  if (!dbConn) return { vigencias: [], tiposBeneficiarios: [] };

  const vigencias = await dbConn.selectDistinct({
    vigencia: sql<string>`DATE_FORMAT(${tabelasPreco.vigenciaInicio}, '%Y-%m-%d %H:%i:%s')`,
  })
    .from(tabelasPreco)
    .where(escopoExportacaoUnimed(convenioId, estabelecimentoId))
    .orderBy(sql`DATE_FORMAT(${tabelasPreco.vigenciaInicio}, '%Y-%m-%d %H:%i:%s') DESC`);

  const tiposBeneficiarios = await dbConn.selectDistinct({
    tipoBeneficiario: tabelasPreco.tipoBeneficiario,
  })
    .from(tabelasPreco)
    .where(and(
      escopoExportacaoUnimed(convenioId, estabelecimentoId),
      isNotNull(tabelasPreco.tipoBeneficiario),
      sql`${tabelasPreco.tipoBeneficiario} <> ''`,
    ))
    .orderBy(sql`${tabelasPreco.tipoBeneficiario} DESC`);

  return {
    vigencias: vigencias.map((item) => item.vigencia),
    tiposBeneficiarios: tiposBeneficiarios
      .map((item) => item.tipoBeneficiario)
      .filter((item): item is string => !!item),
  };
}

/** Busca as colunas necessárias para montar o DBF no mesmo escopo da tela. */
export async function getLinhasExportacaoUnimed(filtros: UnimedExportFilters) {
  const dbConn = await getDb();
  if (!dbConn) return [];

  const rows = await dbConn.select({
    estabelecimentoId: tabelasPreco.estabelecimentoId,
    codigo: tabelasPreco.codigo,
    nome: tabelasPreco.nome,
    valor: tabelasPreco.valor,
    valorPorteAnestesico: tabelasPreco.valorPorteAnestesico,
    porte: tabelasPreco.porte,
    numeroAuxiliares: tabelasPreco.numeroAuxiliares,
  })
    .from(tabelasPreco)
    .where(and(
      escopoExportacaoUnimed(filtros.convenioId, filtros.estabelecimentoId),
      sql`DATE_FORMAT(${tabelasPreco.vigenciaInicio}, '%Y-%m-%d %H:%i:%s') = ${filtros.vigencia}`,
      eq(tabelasPreco.tipoBeneficiario, filtros.tipoBeneficiario),
    ))
    .orderBy(tabelasPreco.codigo);

  return selecionarLinhasUnimedPorUnidade(rows, filtros.estabelecimentoId);
}

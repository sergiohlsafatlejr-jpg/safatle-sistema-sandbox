/**
 * Router tRPC para Faturamento Unificado e Conciliação Cruzada
 * Expõe procedures para popular, consultar e conciliar dados de faturamento
 */

import { protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import * as faturamentoService from "../faturamentoUnificadoService";
import * as xmlRecursoService from "../xmlRecursoService";
import { iniciarJobConciliacao, consultarJob, jobEmAndamento } from "../conciliacaoJobManager";
import { convenioEstabelecimentoPrestador } from "../../drizzle/schema";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { exportarConciliacaoExcel } from "../exportacaoConciliacaoService";
import * as marcarGlosadoService from "../marcarGlosadoService";
import { exigirPermissaoGlosaManual } from "../glosaManualPermissions";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "../recursoGlosaPermissions";
import { glosaManualReconciliationSchema, glosaManualSubmissionSchema } from "../../shared/glosaManualSubmission";
import { consultarStatusGlosaManual } from "../glosaManualReconciliation";
import {
  dataPagamentoDemonstrativoSchema,
  decisaoDemonstrativoSchema,
  type DecisaoDemonstrativo,
  idPositivoDemonstrativoSchema,
  MAX_RECEBIMENTO_IDS_DEMONSTRATIVO,
  pageDemonstrativoSchema,
  pageSizeDemonstrativoSchema,
  recebimentoIdsDemonstrativoSchema,
  recursoGlosaDemonstrativoRecorteSchema,
} from "../../shared/recursoGlosaDemonstrativoFiltros";
import { decisaoAnaliseDemonstrativoSchema } from "../../shared/recursoGlosaDemonstrativoDecisao";
import { aplicarContratoDemonstrativoSchema, aplicarSugestaoContratualDemonstrativo } from "../glosaContratualDemonstrativo";
import { lerDemonstrativoComDecisao } from "../recursoGlosaDemonstrativoDecisaoLeitura";
import { recursarItensMarcadosDemonstrativoSchema, recursarItensMarcadosDemonstrativo } from "../recursarItensMarcadosDemonstrativo";
import { replicarJustificativaItensMarcadosDemonstrativoSchema, replicarJustificativaItensMarcadosDemonstrativo } from "../replicarJustificativaItensMarcadosDemonstrativo";
import { enviarDemonstrativoParaLotesSchema, enviarDemonstrativoParaLotes } from "../enviarDemonstrativoParaLotes";

const filtrosDemonstrativoSchema = recursoGlosaDemonstrativoRecorteSchema.pick({
  estabelecimentoId: true,
  convenioId: true,
  competencia: true,
  competencias: true,
  dataPagto: true,
  datasPagto: true,
  protocolo: true,
});

const ERRO_RECURSAR_MARCADOS = "Não foi possível confirmar a reversão dos itens marcados. Atualize os dados antes de tentar novamente";
// Envolve também a permissão automática do protectedProcedure: driver nunca vaza.
const recursarMarcadosProcedure = publicProcedure.use(async opts => {
  const result = await opts.next();
  if (!result.ok) {
    const code = result.error.code;
    throw new TRPCError({ code, message: code === "INTERNAL_SERVER_ERROR" ? ERRO_RECURSAR_MARCADOS
      : code === "BAD_REQUEST" ? "Recorte ou seleção inválidos para reversão"
      : "Sem acesso à reversão no escopo informado" });
  }
  return result;
}).concat(protectedProcedure);

// Mantém sessão/anti-cron/hospital do protectedProcedure. O envoltório externo
// sanitiza também falhas de driver na permissão automática de não-admin.
const leituraDecisaoDemonstrativoProcedure = publicProcedure.use(async (opts) => {
  const raw = await opts.getRawInput();
  const decisao = raw && typeof raw === "object" ? (raw as Record<string, unknown>).decisaoAnalise : undefined;
  const apresentacao = raw && typeof raw === "object" ? (raw as Record<string, unknown>).decisao : undefined;
  const filtroAtivo = decisaoAnaliseDemonstrativoSchema.safeParse(decisao).success || apresentacao !== undefined;
  const result = await opts.next();
  if (filtroAtivo && !result.ok && result.error.code === "INTERNAL_SERVER_ERROR") {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível consultar as decisões registradas" });
  }
  return result;
}).concat(protectedProcedure);

/** Nova apresentação/exportação: escopo autorizado antes de dados, falha sanitizada. */
async function lerApresentacaoDecisao194<T>(userId: number, input: { estabelecimentoId: number; convenioId?: number; decisao?: DecisaoDemonstrativo }, leitura: () => Promise<T>): Promise<T> {
  if (input.decisao === undefined) return leitura();
  try {
    if (input.convenioId !== undefined) await exigirConvenioDoEstabelecimento(userId, input.convenioId, input.estabelecimentoId, "visualizar");
    else await exigirAcessoEstabelecimento(userId, input.estabelecimentoId, "visualizar");
    return await leitura();
  } catch (error) {
    if (error instanceof TRPCError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")) {
      throw new TRPCError({ code: error.code, message: "Sem acesso ao escopo de decisão informado" });
    }
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível consultar as decisões registradas" });
  }
}

export const faturamentoUnificadoRouter = router({
  /**
   * Popular faturamento unificado a partir do integ_faturado (Warleine)
   */
  popularDeIntegFaturado: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.popularDeIntegFaturado(input.estabelecimentoId, input.competencia);
    }),

  /**
   * @deprecated Use popularDeIntegFaturado em vez desta procedure.
   * Popular faturamento unificado a partir do Tasy (legado)
   */
  popularDeTasy: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.popularDeTasy(input.estabelecimentoId, input.competencia);
    }),

  /**
   * Popular faturamento unificado a partir do XML TISS
   */
  popularDeXmlTiss: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      dataReferencia: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.popularDeXmlTiss(input.estabelecimentoId, input.dataReferencia);
    }),

  /**
   * Popular faturamento unificado de ambas as fontes
   */
  popularTudo: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.popularFaturamentoUnificado(input.estabelecimentoId, input.competencia);
    }),

  /**
   * Listar faturamento unificado com filtros
   */
  listar: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenio: z.string().optional(),
      convenioId: z.number().optional(),
      statusConciliacao: z.string().optional(),
      codigoItem: z.string().optional(),
      pacienteNome: z.string().optional(),
      limite: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.listarFaturamentoUnificado(input);
    }),

  /**
   * Resumo por convenio
   */
  resumoPorConvenio: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.resumoFaturamentoPorConvenio(input);
    }),

  /**
   * Resumo por guia/conta (agrupado) - principal para a tela de conciliacao
   */
  resumoPorGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenio: z.string().optional(),
      convenioId: z.number().optional(),
      statusConciliacao: z.string().optional(),
      busca: z.string().optional(),
      loteXml: z.string().optional(),
      loteRetorno: z.string().optional(),
      limite: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.resumoFaturamentoPorGuia(input);
    }),

  /**
   * Itens detalhados de uma guia/conta
   */
  itensPorGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      contaNumero: z.string().optional(),
      numeroGuia: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensPorGuia(input);
    }),

  /**
   * Competencias disponiveis
   */
  competencias: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.competenciasDisponiveis(input.estabelecimentoId);
    }),

  /**
   * Convenios disponiveis
   */
  convenios: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.conveniosDisponiveis(input);
    }),

  /**
   * Atualizar status de conciliacao de um item
   */
  atualizarStatus: protectedProcedure
    .input(z.object({
      id: z.number(),
      statusConciliacao: z.string(),
      recebimentoVinculadoId: z.number().optional(),
      recebimentoOrigem: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      await faturamentoService.atualizarStatusConciliacao(input);
      return { success: true };
    }),

  /**
   * Vincular manualmente guias do faturamento com recebimentos
   */
  vincularGuia: protectedProcedure
    .input(z.object({
      faturamentoIds: z.array(z.number()),
      recebimentoId: z.number(),
      recebimentoOrigem: z.enum(['excel', 'xml', 'demonstrativo']),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.vincularGuiaManual(input);
    }),

  /**
   * Buscar recebimentos candidatos para vinculacao manual
   * (busca por nome do paciente, carteira ou competencia)
   */
  buscarRecebimentosCandidatos: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      pacienteNome: z.string().optional(),
      carteiraBeneficiario: z.string().optional(),
      competencia: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.buscarRecebimentosCandidatos(input);
    }),

  /**
   * Executar conciliacao automatica (assíncrono)
   * Dispara job em background e retorna jobId para polling
   */
  conciliarAutomaticamente: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
      toleranciaPercentual: z.number().optional(),
      toleranciaReais: z.number().min(0).max(0.05).optional(),
    }))
    .mutation(async ({ input }) => {
      // Verificar se já há um job em andamento
      const existente = jobEmAndamento(input.estabelecimentoId);
      if (existente) {
        return { jobId: existente.id, mensagem: 'Conciliação já em andamento' };
      }
      const jobId = iniciarJobConciliacao(input);
      return { jobId, mensagem: 'Conciliação iniciada em background' };
    }),

  /**
   * Consultar status do job de conciliação
   */
  statusConciliacao: protectedProcedure
    .input(z.object({
      jobId: z.string(),
    }))
    .query(async ({ input }) => {
      const job = consultarJob(input.jobId);
      if (!job) {
        return { status: 'nao_encontrado' as const, progresso: null, resultado: null, erro: 'Job não encontrado' };
      }
      return {
        status: job.status,
        progresso: job.progresso,
        resultado: job.resultado,
        erro: job.erro,
        iniciadoEm: job.iniciadoEm,
        finalizadoEm: job.finalizadoEm,
      };
    }),

  /**
   * Resetar conciliacao (deletar registros da conciliados_automatico)
   */
  resetarConciliacao: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.resetarConciliacao(input);
    }),

  /**
   * Listar resultados da conciliação automática (tabela conciliados_automatico)
   */
  listarConciliados: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
      statusConciliacao: z.string().optional(),
      busca: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.listarConciliadosAutomatico(input);
    }),

  /**
   * Resumo dos resultados da conciliação automática por status
   */
  resumoConciliados: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
      dataPagto: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.resumoConciliadosAutomatico(input);
    }),

  /**
   * Competências disponíveis na conciliados_automatico
   */
  competenciasConciliados: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.competenciasConciliados(input.estabelecimentoId);
    }),

  /**
   * Convênios disponíveis na conciliados_automatico
   */
  conveniosConciliados: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.conveniosConciliados(input.estabelecimentoId, input.competencia);
    }),

  /**
   * Resumo agrupado por GUIA dos conciliados automáticos
   */
  resumoConciliadosPorGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
      statusConciliacao: z.string().optional(),
      busca: z.string().optional(),
      loteXml: z.string().optional(),
      loteRetorno: z.string().optional(),
      dataPagto: z.string().optional(),
      filtroPrestador: z.enum(['todos', 'proprio', 'terceiro']).optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.resumoConciliadosPorGuia(input);
    }),

  /**
   * Itens detalhados de uma guia na conciliados_automatico
   */
  itensConciliadosPorGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      numeroGuia: z.string().optional(),
      contaNumero: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensConciliadosPorGuia(input);
    }),

  /**
   * Glosar itens individuais (mudar de nao_recebido para glosado)
   */
  glosarItens: protectedProcedure
    .input(z.object({
      ids: z.array(z.number()),
      estabelecimentoId: z.number(),
      motivoGlosa: z.string().optional(),
      codigoGlosa: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.glosarItens(input);
    }),

  /**
   * Glosar TODOS os itens não recebidos de uma guia
   */
  glosarTodosNaoRecebidosPorGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      numeroGuia: z.string().optional(),
      contaNumero: z.string().optional(),
      motivoGlosa: z.string().optional(),
      codigoGlosa: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.glosarTodosNaoRecebidosPorGuia(input);
    }),

  /**
   * Reverter glosa de itens (voltar para nao_recebido)
   */
  reverterGlosa: protectedProcedure
    .input(z.object({
      ids: z.array(z.number()),
      estabelecimentoId: z.number(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.reverterGlosa(input);
    }),

  /**
   * Vincular manualmente um item de acréscimo a um item de glosa_total
   * (conciliação manual - códigos diferentes mas mesmo item)
   */
  vincularItensManual: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      itemAcrescimoIds: z.array(z.number()).min(1),
      itemGlosaId: z.number(),
    }))
    .mutation(async ({ input, ctx }) => {
      return await faturamentoService.vincularItensManual({ ...input, executadoPor: ctx.user?.name || 'Usuário' });
    }),

  /**
   * Desvincular itens que foram vinculados manualmente
   */
  desvincularItensManual: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      itemId: z.number(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.desvincularItensManual(input);
    }),

  // ============================================================
  // XML DE RECURSO DE GLOSA
  // ============================================================

  /**
   * Gerar XML de recurso para guias glosadas (individual ou lote)
   */
  gerarXmlRecurso: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      guias: z.array(z.string()).min(1),
      convenioId: z.number().optional(),
      registroANS: z.string().optional(),
      cnpjOperadora: z.string().optional(),
      numeroDemonstrativo: z.string().optional(),
      numeroProtocolo: z.string().optional(),
      lotePrestador: z.string().optional(),
      dataProtocolo: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await xmlRecursoService.gerarXmlRecurso({
        ...input,
        userId: ctx.user.id,
      });
    }),

  /**
   * Listar XMLs de recurso gerados
   */
  listarXmlsGerados: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "visualizar");
      return await xmlRecursoService.listarXmlsGerados(input);
    }),

  /**
   * Buscar guias glosadas disponíveis para geração de XML
   */
  guiasGlosadasDisponiveis: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      apenasNaoGeradas: z.boolean().optional(),
      loteXml: z.string().optional(),
      loteRetorno: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "visualizar");
      return await xmlRecursoService.guiasGlosadasDisponiveis(input);
    }),

  /**
   * Download de XML de recurso gerado
   */
  downloadXmlRecurso: protectedProcedure
    .input(z.object({
      id: z.number(),
      estabelecimentoId: z.number().int().positive().optional(),
    }))
    .query(async ({ input, ctx }) => {
      if (input.estabelecimentoId !== undefined) {
        await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "visualizar");
      }
      const res = await xmlRecursoService.downloadXmlRecurso(input.id, input.estabelecimentoId);
      if (res.estabelecimentoId !== undefined) {
        await exigirAcessoEstabelecimento(ctx.user.id, res.estabelecimentoId, "visualizar");
      }
      return { url: res.url, nomeArquivo: res.nomeArquivo };
    }),

  /**
   * Lotes do retorno/demonstrativo (lote_prestador + protocolo)
   */
  lotesRetorno: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.lotesRetornoDisponiveis(input);
    }),

  /**
   * Lotes do XML TISS enviado (numero_lote)
   */
  lotesXmlTiss: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.lotesXmlTissDisponiveis(input);
    }),

  /**
   * Buscar códigos de prestador cadastrados para o estabelecimento
   * Usado para separar itens próprios vs terceiros na conciliação
   */
  codigosPrestadorEstabelecimento: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
    }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database não disponível");
      const result = await db
        .select({
          codigoPrestador: convenioEstabelecimentoPrestador.codigoPrestador,
          convenioId: convenioEstabelecimentoPrestador.convenioId,
          tipoPrestador: convenioEstabelecimentoPrestador.tipoPrestador,
        })
        .from(convenioEstabelecimentoPrestador)
        .where(eq(convenioEstabelecimentoPrestador.estabelecimentoId, input.estabelecimentoId));
      // Retornar lista única de códigos próprios (não terceiros)
      const codigosProprios = [...new Set(result.filter((r: any) => r.tipoPrestador === 'proprio').map((r: any) => r.codigoPrestador))];
      const codigosTerceiros = [...new Set(result.filter((r: any) => r.tipoPrestador === 'terceiro').map((r: any) => r.codigoPrestador))];
      // 'codigos' mantém compatibilidade retroativa (todos os códigos cadastrados)
      const codigos = [...new Set(result.map((r: any) => r.codigoPrestador))];
      return { codigos, codigosProprios, codigosTerceiros, detalhes: result };
    }),

  /**
   * Exportar conciliação para Excel com múltiplas abas
   */
  exportarExcel: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      status: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      const result = await exportarConciliacaoExcel({
        estabelecimentoId: input.estabelecimentoId,
        convenioId: input.convenioId,
        competencia: input.competencia,
        statusFiltro: input.status,
      });
      return result;
    }),

  /**
   * Datas de pagamento disponíveis (do recebimentos_excel vinculado via conciliados_automatico)
   */
  datasPagamento: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.datasPagamentoConciliados(input);
    }),

  // ============================================================
  // RECURSO DE GLOSA VIA CONCILIAÇÃO
  // ============================================================

  /**
   * Listar itens glosados da conciliação disponíveis para recurso
   * Agrupa por guia, data ou lote conforme parâmetro
   */
  itensGlosadosParaRecurso: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      dataPagto: z.string().optional(),
      loteXml: z.string().optional(),
      loteRetorno: z.string().optional(),
      agrupamento: z.enum(['guia', 'data', 'lote', 'item', 'motivo']).default('guia'),
      busca: z.string().optional(),
      apenasNaoRecursados: z.boolean().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensGlosadosParaRecurso(input);
    }),

  /**
   * Detalhar itens glosados de uma guia específica para recurso
   */
  itensGlosadosDetalheGuia: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      numeroGuia: z.string(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      dataPagto: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensGlosadosDetalheGuia(input);
    }),

  /**
   * Gerar Excel de recurso de glosa a partir dos itens selecionados
   */
  gerarExcelRecursoConciliacao: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      guias: z.array(z.string()).optional(),
      itensIds: z.array(z.number()).optional(),
      justificativa: z.string().optional(),
      competencia: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return await faturamentoService.gerarExcelRecursoConciliacao({
        ...input,
        userId: ctx.user?.id,
      });
    }),

  /**
   * Gerar XML TISS de recurso de glosa a partir dos itens selecionados
   * Reutiliza o xmlRecursoService existente
   */
  gerarXmlRecursoConciliacao: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      guias: z.array(z.string()).min(1),
      convenioId: z.number().optional(),
      registroANS: z.string().optional(),
      cnpjOperadora: z.string().optional(),
      numeroDemonstrativo: z.string().optional(),
      numeroProtocolo: z.string().optional(),
      lotePrestador: z.string().optional(),
      dataProtocolo: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await xmlRecursoService.gerarXmlRecurso({
        ...input,
        userId: ctx.user.id,
      });
    }),

  /**
   * Gerar justificativas de recurso com IA para itens glosados da conciliação
   */
  gerarJustificativasIA: protectedProcedure
    .input(z.object({
      itens: z.array(z.object({
        id: z.number(),
        codigoItem: z.string(),
        descricaoItem: z.string(),
        codigoGlosa: z.string().optional(),
        motivoGlosa: z.string().optional(),
        valorFaturado: z.string().optional(),
        valorPago: z.string().optional(),
        valorGlosa: z.string().optional(),
        tipoLancamento: z.string().optional(),
        dataExecucao: z.union([z.string(), z.date()]).optional(),
        convenioId: z.number().int().positive().optional(),
      })),
      estabelecimentoId: z.number(),
      convenioNome: z.string().optional(),
      convenioId: z.number().int().positive().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.gerarJustificativasIA({ ...input, userId: ctx.user.id });
    }),

  // ===== VINCULAÇÕES PADRÃO =====

  listarVinculacoesPadrao: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.listarVinculacoesPadrao(input);
    }),

  salvarVinculacaoPadrao: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      codigoFaturado: z.string(),
      codigoRecebido: z.string(),
      descricaoFaturado: z.string().optional(),
      descricaoRecebido: z.string().optional(),
      tipoItem: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return await faturamentoService.salvarVinculacaoPadrao({
        ...input,
        criadoPor: ctx.user?.name || ctx.user?.openId || 'sistema',
      });
    }),

  excluirVinculacaoPadrao: protectedProcedure
    .input(z.object({
      id: z.number(),
      estabelecimentoId: z.number(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.excluirVinculacaoPadrao(input.id, input.estabelecimentoId);
    }),

  /**
   * Replicar justificativas para mesmo motivo/item em outras guias
   */
  replicarJustificativas: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      justificativasPorMotivo: z.record(z.string(), z.string()),
      justificativasPorItem: z.record(z.string(), z.string()),
      guiaOrigem: z.string(),
      competencia: z.string().optional(),
      convenioId: z.number().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.replicarJustificativas({ ...input, userId: ctx.user.id });
    }),

  /**
   * Criar lote de recurso de glosa
   */
  criarLoteRecurso: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      convenioNome: z.string().optional(),
      competencia: z.string().optional(),
      guias: z.array(z.string()).min(1),
      statusRecurso: z.enum(['parcial', 'total']),
      xmlUrl: z.string().optional(),
      justificativasItens: z.record(z.string(), z.string()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const justificativasItensNumeric = input.justificativasItens
        ? Object.fromEntries(Object.entries(input.justificativasItens).map(([k, v]) => [Number(k), v]))
        : undefined;
      return await faturamentoService.criarLoteRecurso({
        ...input,
        criadoPor: ctx.user?.name || 'Sistema',
        justificativasItens: justificativasItensNumeric,
      });
    }),

  /**
   * Listar lotes de recurso de glosa
   */
  listarLotesRecurso: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      convenioId: z.number().optional(),
      statusRecurso: z.string().optional(),
      limit: z.number().optional(),
      offset: z.number().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.listarLotesRecurso(input);
    }),

  /**
   * Detalhe de itens glosados por código de item (para aba "Por Item")
   */
  itensGlosadosDetalhePorItem: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      codigoItem: z.string(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      dataPagto: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensGlosadosDetalhePorItem(input);
    }),

  /**
   * Detalhe de itens glosados por motivo de glosa (para aba "Por Motivo")
   */
  itensGlosadosDetalhePorMotivo: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number(),
      codigoGlosa: z.string(),
      convenioId: z.number().optional(),
      competencia: z.string().optional(),
      dataPagto: z.string().optional(),
    }))
    .query(async ({ input }) => {
      return await faturamentoService.itensGlosadosDetalhePorMotivo(input);
    }),

  /**
   * Detalhe de um lote de recurso
   */
  detalheLoteRecurso: protectedProcedure
    .input(z.object({ loteId: z.number() }))
    .query(async ({ input }) => {
      return await faturamentoService.detalheLoteRecurso(input.loteId);
    }),

  /**
   * Atualizar status de um lote de recurso
   */
  atualizarStatusLote: protectedProcedure
    .input(z.object({
      loteId: z.number(),
      statusRecurso: z.string(),
      observacao: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.atualizarStatusLote(input.loteId, input.statusRecurso, input.observacao);
    }),

  /**
   * Marcar item como glosa aceita
   */
  marcarGlosaAceita: protectedProcedure
    .input(z.object({
      conciliadoId: z.number(),
      aceita: z.boolean(),
    }))
    .mutation(async ({ input, ctx }) => {
      return await faturamentoService.marcarGlosaAceita(input.conciliadoId, input.aceita, ctx.user?.name || ctx.user?.openId || 'desconhecido');
    }),

  /**
   * Salvar valor do recurso para um item
   */
  salvarValorRecurso: protectedProcedure
    .input(z.object({
      conciliadoId: z.number(),
      valorRecurso: z.number(),
    }))
    .mutation(async ({ input }) => {
      return await faturamentoService.salvarValorRecurso(input.conciliadoId, input.valorRecurso);
    }),

  /**
   * Marcar glosa aceita em lote (todos os itens de uma vez)
   */
  marcarGlosaAceitaEmLote: protectedProcedure
    .input(z.object({
      conciliadoIds: z.array(z.number()),
      aceita: z.boolean(),
    }))
    .mutation(async ({ input, ctx }) => {
      return await faturamentoService.marcarGlosaAceitaEmLote(input.conciliadoIds, input.aceita, ctx.user?.name || ctx.user?.openId || 'desconhecido');
    }),

  // ===== RECURSO GLOSA DEMONSTRATIVO =====
  competenciasDemonstrativo: protectedProcedure
    .input(z.object({ estabelecimentoId: z.number() }))
    .query(async ({ input }) => {
      return await faturamentoService.competenciasDemonstrativo(input.estabelecimentoId);
    }),

  conveniosDemonstrativo: protectedProcedure
    .input(filtrosDemonstrativoSchema)
    .query(async ({ input }) => {
      return await faturamentoService.conveniosDemonstrativo(
        input.estabelecimentoId,
        input.competencia,
        input.competencias,
        input.dataPagto,
        input.datasPagto,
        input.convenioId,
      );
    }),

  datasPagamentoDemonstrativo: protectedProcedure
    .input(filtrosDemonstrativoSchema)
    .query(async ({ input }) => {
      return await faturamentoService.datasPagamentoDemonstrativo(input);
    }),

  itensGlosadosDemonstrativo: leituraDecisaoDemonstrativoProcedure
    .input(filtrosDemonstrativoSchema.extend({
      agrupamento: z.enum(['guia', 'item', 'motivo']),
      decisaoAnalise: decisaoAnaliseDemonstrativoSchema.optional(),
      decisao: decisaoDemonstrativoSchema.optional(),
      busca: z.string().optional(),
      page: pageDemonstrativoSchema.optional(),
      pageSize: pageSizeDemonstrativoSchema.optional(),
    }))
    .query(async ({ input, ctx }) => {
      return lerApresentacaoDecisao194(ctx.user.id, input, () => lerDemonstrativoComDecisao(ctx.user.id, input, () => faturamentoService.itensGlosadosDemonstrativo(input)));
    }),

  itensGlosadosDetalheGuiaDemonstrativo: leituraDecisaoDemonstrativoProcedure
    .input(filtrosDemonstrativoSchema.extend({
      guia: z.string(),
      decisaoAnalise: decisaoAnaliseDemonstrativoSchema.optional(),
      decisao: decisaoDemonstrativoSchema.optional(),
    }))
    .query(async ({ input, ctx }) => {
      return lerApresentacaoDecisao194(ctx.user.id, input, () => lerDemonstrativoComDecisao(ctx.user.id, input, () => faturamentoService.itensGlosadosDetalheGuiaDemonstrativo(input)));
    }),

  itensGlosadosDetalhePorItemDemonstrativo: leituraDecisaoDemonstrativoProcedure
    .input(filtrosDemonstrativoSchema.extend({
      item: z.string(),
      decisaoAnalise: decisaoAnaliseDemonstrativoSchema.optional(),
      decisao: decisaoDemonstrativoSchema.optional(),
    }))
    .query(async ({ input, ctx }) => {
      return lerApresentacaoDecisao194(ctx.user.id, input, () => lerDemonstrativoComDecisao(ctx.user.id, input, () => faturamentoService.itensGlosadosDetalhePorItemDemonstrativo(input)));
    }),

  itensGlosadosDetalhePorMotivoDemonstrativo: leituraDecisaoDemonstrativoProcedure
    .input(filtrosDemonstrativoSchema.extend({
      codigoGlosa: z.string(),
      decisaoAnalise: decisaoAnaliseDemonstrativoSchema.optional(),
      decisao: decisaoDemonstrativoSchema.optional(),
    }))
    .query(async ({ input, ctx }) => {
      return lerApresentacaoDecisao194(ctx.user.id, input, () => lerDemonstrativoComDecisao(ctx.user.id, input, () => faturamentoService.itensGlosadosDetalhePorMotivoDemonstrativo(input)));
    }),

  salvarJustificativaDemonstrativo: protectedProcedure
    .input(z.object({ recebimentoId: idPositivoDemonstrativoSchema, justificativa: z.string(), fonte: z.string().optional(), estabelecimentoId: idPositivoDemonstrativoSchema, guia: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      const result = await faturamentoService.salvarJustificativaDemonstrativo(
        input.recebimentoId,
        input.justificativa,
        input.fonte,
        input.estabelecimentoId,
      );
      if (input.guia) {
        await faturamentoService.verificarGuiaFinalizadaECriarRecursos({
          estabelecimentoId: input.estabelecimentoId,
          guia: input.guia,
          userId: ctx.user.id,
          recebimentoIds: [input.recebimentoId],
        });
      }
      return result;
    }),

  salvarValorRecursoDemonstrativo: protectedProcedure
    .input(z.object({ recebimentoId: idPositivoDemonstrativoSchema, valor: z.number().finite().min(0), fonte: z.string().optional(), estabelecimentoId: idPositivoDemonstrativoSchema }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.salvarValorRecursoDemonstrativo(input.recebimentoId, input.valor, input.fonte, input.estabelecimentoId);
    }),

  marcarGlosaAceitaDemonstrativo: protectedProcedure
    .input(z.object({ recebimentoId: idPositivoDemonstrativoSchema, aceita: z.boolean(), fonte: z.string().optional(), estabelecimentoId: idPositivoDemonstrativoSchema, guia: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      const result = await faturamentoService.marcarGlosaAceitaDemonstrativo(
        input.recebimentoId,
        input.aceita,
        ctx.user?.name || ctx.user?.openId || 'desconhecido',
        input.fonte,
        input.estabelecimentoId,
      );
      if (input.guia) {
        await faturamentoService.verificarGuiaFinalizadaECriarRecursos({
          estabelecimentoId: input.estabelecimentoId,
          guia: input.guia,
          userId: ctx.user.id,
          recebimentoIds: [input.recebimentoId],
        });
      }
      return result;
    }),

  marcarGlosaAceitaEmLoteDemonstrativo: protectedProcedure
    .input(z.object({
      items: z.array(z.object({ id: idPositivoDemonstrativoSchema, fonte: z.string() }))
        .max(MAX_RECEBIMENTO_IDS_DEMONSTRATIVO, `Informe no máximo ${MAX_RECEBIMENTO_IDS_DEMONSTRATIVO} itens`),
      aceita: z.boolean(),
      estabelecimentoId: idPositivoDemonstrativoSchema,
      guia: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      const result = await faturamentoService.marcarGlosaAceitaEmLoteDemonstrativo(
        input.items,
        input.aceita,
        ctx.user?.name || ctx.user?.openId || 'desconhecido',
        input.estabelecimentoId,
      );
      if (input.guia) {
        await faturamentoService.verificarGuiaFinalizadaECriarRecursos({
          estabelecimentoId: input.estabelecimentoId,
          guia: input.guia,
          userId: ctx.user.id,
          recebimentoIds: input.items.map(item => item.id),
        });
      }
      return result;
    }),

  colocarEmAceiteAutomaticoDemonstrativo: protectedProcedure
    .input(z.object({
      estabelecimentoId: idPositivoDemonstrativoSchema,
      recebimentoIds: recebimentoIdsDemonstrativoSchema.refine(ids => ids.length > 0, "Selecione ao menos um item"),
      escopoConvenio: z.enum(["por_convenio", "todos_convenios"]).default("por_convenio"),
      motivoAceite: z.string().max(500).optional(),
      aplicarNosDemaisPendentes: z.boolean().default(false),
      guia: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      const result = await faturamentoService.colocarEmAceiteAutomaticoDemonstrativo({
        estabelecimentoId: input.estabelecimentoId,
        recebimentoIds: input.recebimentoIds,
        usuario: ctx.user?.name || ctx.user?.openId || 'desconhecido',
        userId: ctx.user.id,
        escopoConvenio: input.escopoConvenio,
        motivoAceite: input.motivoAceite,
        aplicarNosDemaisPendentes: input.aplicarNosDemaisPendentes,
      });
      if (input.guia) {
        await faturamentoService.verificarGuiaFinalizadaECriarRecursos({
          estabelecimentoId: input.estabelecimentoId,
          guia: input.guia,
          userId: ctx.user.id,
          recebimentoIds: input.recebimentoIds,
        });
      }
      return result;
    }),

  replicarJustificativasDemonstrativo: protectedProcedure
    .input(filtrosDemonstrativoSchema.extend({
      recebimentoIds: recebimentoIdsDemonstrativoSchema.optional(),
      item: z.string().optional(),
      codigoGlosa: z.string().optional(),
      justificativa: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.replicarJustificativasDemonstrativo(input);
    }),

  replicarJustificativaItensMarcadosDemonstrativo: publicProcedure.use(async opts => {
    // Envolve a permissão automática do protectedProcedure, inclusive driver.
    const result = await opts.next();
    if (!result.ok) {
      const code = result.error.code;
      throw new TRPCError({ code, message: code === "INTERNAL_SERVER_ERROR"
        ? "Não foi possível confirmar a replicação. Atualize os dados antes de tentar novamente"
        : code === "BAD_REQUEST" ? "Recorte, fonte ou seleção inválidos para replicação"
        : "Sem acesso à replicação no escopo informado" });
    }
    return result;
  }).concat(protectedProcedure)
    .input(replicarJustificativaItensMarcadosDemonstrativoSchema)
    .mutation(async ({ input, ctx }) => {
      if (input.convenioId !== undefined) {
        await exigirConvenioDoEstabelecimento(ctx.user.id, input.convenioId, input.estabelecimentoId, "editar");
      } else await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      const db = await getDb();
      if (!db) throw new Error("Banco indisponível");
      return await replicarJustificativaItensMarcadosDemonstrativo(db, { ...input, userId: ctx.user.id });
    }),

  recursarItensMarcadosDemonstrativo: recursarMarcadosProcedure
    .input(recursarItensMarcadosDemonstrativoSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        if (input.convenioId !== undefined) {
          await exigirConvenioDoEstabelecimento(ctx.user.id, input.convenioId, input.estabelecimentoId, "editar");
        } else await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
        const db = await getDb();
        if (!db) throw new Error("Banco indisponível");
        return await recursarItensMarcadosDemonstrativo(db, { ...input, userId: ctx.user.id });
      } catch (err) {
        if (err instanceof TRPCError && ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "BAD_REQUEST"].includes(err.code)) {
          throw new TRPCError({ code: err.code, message: "Sem acesso à reversão no escopo informado" });
        }
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: ERRO_RECURSAR_MARCADOS });
      }
    }),

  enviarDemonstrativoParaLotes: protectedProcedure
    .input(enviarDemonstrativoParaLotesSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        if (input.convenioId !== undefined) {
          await exigirConvenioDoEstabelecimento(ctx.user.id, input.convenioId, input.estabelecimentoId, "editar");
        } else {
          await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
        }
        const db = await getDb();
        if (!db) throw new Error("Banco indisponível");
        return await enviarDemonstrativoParaLotes(db, { ...input, userId: ctx.user.id });
      } catch (err) {
        if (err instanceof TRPCError && ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "BAD_REQUEST"].includes(err.code)) {
          throw err;
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Não foi possível confirmar o preparo para Lotes XML / Excel. O resultado pode ser incerto; aguarde a releitura independente dos itens antes de tentar novamente. Não houve repetição automática.",
        });
      }
    }),

  aplicarSugestaoContratualDemonstrativo: protectedProcedure
    .input(aplicarContratoDemonstrativoSchema)
    .mutation(async ({ input, ctx }) => {
      try {
        await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
        const db = await getDb();
        if (!db) throw new Error("Banco indisponível");
        return await aplicarSugestaoContratualDemonstrativo(db, { ...input, userId: ctx.user.id });
      } catch (err) {
        if (err instanceof TRPCError && ["FORBIDDEN", "UNAUTHORIZED", "BAD_REQUEST"].includes(err.code)) throw err;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível aplicar a fundamentação contratual; nenhuma alteração foi confirmada" });
      }
    }),
  gerarJustificativasIADemonstrativo: protectedProcedure
    .input(z.object({
      estabelecimentoId: idPositivoDemonstrativoSchema,
      recebimentoIds: recebimentoIdsDemonstrativoSchema,
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.gerarJustificativasIADemonstrativo(input);
    }),

  aplicarSugestaoContratualConciliacao: protectedProcedure
    .input(z.object({
      estabelecimentoId: idPositivoDemonstrativoSchema,
      conciliadoIds: z.array(idPositivoDemonstrativoSchema).min(1).max(500),
      sobrescreverJustificativa: z.boolean().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.aplicarSugestaoContratualConciliacao({ ...input, userId: ctx.user.id });
    }),

  salvarJustificativaConciliacao: protectedProcedure
    .input(z.object({
      estabelecimentoId: idPositivoDemonstrativoSchema,
      conciliadoId: idPositivoDemonstrativoSchema,
      justificativa: z.string().max(1000),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.salvarJustificativaConciliacao({ ...input, userId: ctx.user.id });
    }),

  enviarParaLoteRecursoUnificado: protectedProcedure
    .input(z.object({
      estabelecimentoId: idPositivoDemonstrativoSchema,
      guias: z.array(z.string()).optional(),
      conciliadoIds: z.array(idPositivoDemonstrativoSchema).optional(),
      convenioId: z.number().int().positive().optional(),
      competencia: z.string().optional(),
      justificativaPadrao: z.string().max(1000).optional(),
      protocoloEnvio: z.string().max(100).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      return await faturamentoService.enviarGuiasConciliacaoParaLoteUnificado({
        ...input,
        userId: ctx.user.id,
      });
    }),

  /**
   * Marcar item desassociado (código 9999) como glosado
   */
  marcarItemComoGlosado: protectedProcedure
    .input(z.object({
      itemId: z.number(),
      estabelecimentoId: z.number(),
      motivo: z.string().optional(),
    }))
    .mutation(async ({ input }) => {
      return await marcarGlosadoService.marcarItemComoGlosado(input);
    }),

  /**
   * Desfazer marcação de glosado
   */
  desfazerMarcarGlosado: protectedProcedure
    .input(z.object({
      itemId: z.number(),
      estabelecimentoId: z.number(),
    }))
    .mutation(async ({ input }) => {
      return await marcarGlosadoService.desfazerMarcarGlosado(input.itemId, input.estabelecimentoId);
    }),

  buscarGuiaFaturamentoParaGlosaManual: protectedProcedure
    .input(z.object({
      estabelecimentoId: z.number().int().positive().max(2_147_483_647),
      termo: z.string().trim().min(1).max(255),
      convenioId: z.number().int().positive().max(2_147_483_647).optional(),
    }))
    .query(async ({ input, ctx }) => {
      if (input.convenioId !== undefined) {
        await exigirPermissaoGlosaManual(ctx.user.id, input.estabelecimentoId, input.convenioId);
      } else {
        await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "editar");
      }
      return await faturamentoService.buscarGuiaFaturamentoParaGlosaManual(input);
    }),

  consultarStatusGlosaManual: protectedProcedure
    .input(glosaManualReconciliationSchema)
    .query(async ({ input, ctx }) => {
      // Autorização e leituras correntes ocorrem na mesma transação/lock do hospital.
      return await consultarStatusGlosaManual({ ...input, userId: ctx.user.id });
    }),

  lancarGlosaManualDemonstrativo: protectedProcedure
    .input(glosaManualSubmissionSchema)
    .mutation(async ({ input, ctx }) => {
      await exigirPermissaoGlosaManual(ctx.user.id, input.estabelecimentoId, input.convenioId);
      return await faturamentoService.lancarGlosaManualDemonstrativo({
        ...input,
        userId: ctx.user.id,
      });
    }),

  exportarPlanilhaRecursoDemonstrativo: leituraDecisaoDemonstrativoProcedure
    .input(filtrosDemonstrativoSchema.extend({
      busca: z.string().optional(),
      apenasRecursados: z.boolean().optional(),
      decisao: decisaoDemonstrativoSchema.optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      if (input.decisao === undefined) await exigirAcessoEstabelecimento(ctx.user.id, input.estabelecimentoId, "visualizar");
      return lerApresentacaoDecisao194(ctx.user.id, input, () => faturamentoService.exportarPlanilhaRecursoDemonstrativo(input));
    }),
});

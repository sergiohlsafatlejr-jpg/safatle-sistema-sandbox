import { fronteiraRpa, verificarCancelamentoRpa, propagarCancelamentoRpa, type ContextoCancelamentoRpa } from "./rpa/rpaCancelamento";
/**
 * Módulo de sincronização automática da tabela demonstrativo
 * 
 * Este módulo é responsável por popular a tabela demonstrativo com a união
 * dos dados de recebimentos_excel e recebimento_tiss após cada importação.
 */

import { getDb } from './db';
import { demonstrativo, recebimentosExcel, recebimentoTiss, arquivos } from '../drizzle/schema';
import { eq, sql } from 'drizzle-orm';
import type { InsertDemonstrativo } from '../drizzle/schema';

/**
 * Seleciona a guia usada no demonstrativo de retorno. A guia da operadora é a
 * referência principal da conciliação; a guia do prestador é mantida como
 * fallback para XMLs que não enviam o identificador da operadora.
 */
export function selecionarNumeroGuiaRetorno(item: {
  numeroGuiaOperadora?: unknown;
  numeroGuiaPrestador?: unknown;
}): string | null {
  const guiaOperadora = String(item.numeroGuiaOperadora || '').trim();
  const guiaPrestador = String(item.numeroGuiaPrestador || '').trim();
  return guiaOperadora || guiaPrestador || null;
}

/**
 * Normaliza uma data para evitar problemas de fuso horário.
 * Quando o Drizzle converte Date para o banco, usa o fuso local do servidor,
 * o que pode transformar 2025-12-01T05:00:00Z em 2025-11-30.
 * Esta função extrai a data UTC e cria uma string YYYY-MM-DD.
 */
function normalizeDateForDB(dateValue: any): Date | null {
  if (!dateValue) return null;
  let d: Date;
  if (typeof dateValue === 'string') {
    // Se já é uma string no formato YYYY-MM-DD, criar Date UTC
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      const [y, m, day] = dateValue.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, day, 12, 0, 0)); // Meio-dia UTC para evitar problemas de fuso
    }
    d = new Date(dateValue);
  } else if (dateValue instanceof Date) {
    d = dateValue;
  } else {
    return null;
  }
  if (isNaN(d.getTime())) return null;
  // Criar nova Date com meio-dia UTC para evitar que o fuso horário mude o dia
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0));
}

/**
 * Sincroniza os dados de um arquivo específico para a tabela demonstrativo
 * Chamado automaticamente após cada importação de arquivo de retorno
 */
export async function syncDemonstrativoByArquivo(
  arquivoId: number,
  origemTipo: 'excel' | 'xml',
  opcoes?: { database: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select" | "delete" | "insert">; contexto?: ContextoCancelamentoRpa }
): Promise<{ success: boolean; total: number; error?: string }> {
  const contexto = opcoes?.contexto;
  verificarCancelamentoRpa(contexto);
  const db = opcoes?.database ?? (await fronteiraRpa(contexto, () => getDb()));
  if (!db) {
    return { success: false, total: 0, error: 'Database not available' };
  }

  try {
    if (!opcoes) console.log(`[SyncDemonstrativo] Iniciando sincronização para arquivo ${arquivoId} (${origemTipo})`);

    // Primeiro, excluir registros existentes deste arquivo na tabela demonstrativo
    await fronteiraRpa(contexto, () => db.delete(demonstrativo).where(eq(demonstrativo.arquivoId, arquivoId)));
    if (!opcoes) console.log(`[SyncDemonstrativo] Registros antigos excluídos para arquivo ${arquivoId}`);

    let records: InsertDemonstrativo[] = [];

    if (origemTipo === 'excel') {
      // Buscar dados de recebimentos_excel
      const excelData = await fronteiraRpa(contexto, () => db
        .select()
        .from(recebimentosExcel)
        .where(eq(recebimentosExcel.arquivoId, arquivoId)));

      if (!opcoes) console.log(`[SyncDemonstrativo] Encontrados ${excelData.length} registros em recebimentos_excel`);

      // Mapear para formato demonstrativo
      records = excelData.map((item: any) => {
        const situacao = (item.situacaoItem || '').toString().toUpperCase();
        
        // Converter valores para números decimais
        const valorOriginalNum = parseFloat(String(item.valorPagamento || 0));
        const valorGlosaInformadaNum = parseFloat(String(item.valorGlosa || 0));

        // Compatibilidade com importações antigas: a Vivacom era gravada como
        // GLOSADO mesmo quando a mesma linha tinha pagamento e glosa. Nesse caso
        // preservar o pagamento e tratar como parcial durante a sincronização.
        const isParcial = situacao.includes('PARCIAL') ||
          (valorOriginalNum > 0 && valorGlosaInformadaNum > 0);
        const isGlosado = !isParcial &&
          (situacao === 'GLOSADO' || situacao.includes('GLOS'));
        
        // Lógica de valores:
        // - Quando GLOSADO (qualquer formato): valorPagamento é o valor da GLOSA, valor_pago = 0
        // - Quando PAGO: valorPagamento é o valor efetivamente pago
        let valorPago: string;
        let valorGlosa: string | null = item.valorGlosa ? String(item.valorGlosa) : null;
        
        if (isGlosado) {
          // Item GLOSADO: o valor_pagamento do Excel representa o valor da glosa
          // valor_pago deve ser 0, valor_glosa recebe o valor_pagamento
          valorPago = '0.00';
          if (!valorGlosa) {
            // Se valorPagamento > 0, usar como valor da glosa
            // Se valorPagamento = 0 e valorInformado > 0, usar valorInformado como valor da glosa
            // (Bradesco: linha de glosa pode vir com valor 0 - usar valorInformado como fallback)
            const valorInfNum = parseFloat(String(item.valorInformado || 0));
            if (valorOriginalNum > 0) {
              valorGlosa = String(valorOriginalNum.toFixed(2));
            } else if (valorInfNum > 0) {
              valorGlosa = String(valorInfNum.toFixed(2));
            } else {
              valorGlosa = '0.00';
            }
          }
        } else {
          // Item PAGO normalmente
          valorPago = String(valorOriginalNum.toFixed(2));
        }
        
        // Normalizar codigo_item para evitar notação científica
        let codigoItemNorm = item.item;
        if (codigoItemNorm && /[eE]/.test(String(codigoItemNorm))) {
          const num = Number(codigoItemNorm);
          if (!isNaN(num)) codigoItemNorm = num.toFixed(0);
        }

        return {
          arquivoId: item.arquivoId,
          origemTipo: 'excel' as const,
          convenioId: item.convenioId,
          estabelecimentoId: item.estabelecimentoId,
          
          // Identificação
          numeroGuia: item.numeroGuia,
          protocolo: item.protocoloTiss,
          lotePrestador: item.lotePrestador,
          dataPagamento: item.dataPagto || item.dataPagamentoUpload || item.dataPagamento,
          
          // Beneficiário
          carteiraBeneficiario: item.beneficiario,
          nomeBeneficiario: item.nomeBeneficiario,
          
          // Detalhes do Item
          sequencialItem: item.seq,
          codigoItem: codigoItemNorm,
          descricaoItem: item.itemDesc || null,
          dataExecucao: item.dataExecucao,
          quantidade: item.quantidade ? String(item.quantidade) : null,
          valorInformado: item.valorInformado ? String(item.valorInformado) : '0.00',
          
          // Valores - CORRIGIDO: separar pago vs glosado
          valorPago,
          valorGlosa,
          
          // Status
          tipoLancamento: item.tipoLancamento,
          erroTiss: item.erroTiss,
          situacaoItem: item.situacaoItem,
          codigoGlosa: item.codigoGlosa || null,
          
          // Campos extras do Excel (novos)
          tipoItem: item.tipoItem || null,
          horaExecucao: item.horaExecucao || null,
          processado: item.processado ? String(item.processado) : null,
          codigoPrestadorPagamento: item.codigoPrestadorPagamento || null,
          nomePrestadorPagamento: item.nomePrestadorPagamento || null,
          codigoPrestador: item.codigoPrestador || null,
          nomePrestador: item.nomePrestador || null,
          prestadorExecutante: item.prestadorExecutante || null,
          nomePrestadorExecutante: item.nomePrestadorExecutante || null,
          codigoSolicitante: item.codigoSolicitante || null,
          nomeSolicitante: item.nomeSolicitante || null,
          acomodacaoInternacao: item.acomodacaoInternacao || null,
          dataInicioFaturamentoInternacao: item.dataInicioFaturamentoInternacao || null,
          dataFimFaturamentoInternacao: item.dataFimFaturamentoInternacao || null,
          
          // Data de referência - normalizar para evitar problemas de fuso horário
          dataReferencia: normalizeDateForDB(item.dataReferencia),
        };
      });

    } else if (origemTipo === 'xml') {
      // Buscar dados de recebimento_tiss
      const xmlData = await fronteiraRpa(contexto, () => db
        .select()
        .from(recebimentoTiss)
        .where(eq(recebimentoTiss.arquivoId, arquivoId)));

      if (!opcoes) console.log(`[SyncDemonstrativo] Encontrados ${xmlData.length} registros em recebimento_tiss`);

      // Buscar dataPagamento do arquivo como fallback (quando o XML não tem dataPagamento nos itens)
      const [arquivoInfo] = await fronteiraRpa(contexto, () => db
        .select({ dataPagamento: arquivos.dataPagamento })
        .from(arquivos)
        .where(eq(arquivos.id, arquivoId)));
      const dataPagamentoFallback = arquivoInfo?.dataPagamento || null;
      if (!opcoes) console.log(`[SyncDemonstrativo] dataPagamento fallback do arquivo: ${dataPagamentoFallback}`);

      // Mapear para formato demonstrativo
      records = xmlData.map((item: any) => {
        // Valores do item
        const valorInf = parseFloat(item.valorInformado || '0');
        const valorLib = parseFloat(item.valorLiberado || '0');
        
        // valor_glosado é VIRTUAL GENERATED no banco (= valor_informado - valor_liberado)
        // Calcular localmente para determinar se há glosa
        const valorGlosadoNum = Math.max(0, valorInf - valorLib);
        const hasGlosa = valorGlosadoNum > 0.01 || (item.codigoGlosa && item.codigoGlosa !== '');
        
        // Traduzir situação TISS
        // Se tem glosa total (valorLiberado = 0), marcar como GLOSADO
        // Se tem glosa parcial (valorLiberado > 0 mas tem glosa), marcar como PARCIAL
        // Senão, PAGO
        let situacao = item.situacaoGuia;
        if (hasGlosa && valorLib === 0) {
          situacao = 'GLOSADO';
        } else if (hasGlosa && valorLib > 0) {
          situacao = 'PARCIAL';
        } else {
          situacao = 'PAGO';
        }

        // Usar dataPagamento do item, ou fallback para dataPagamento do arquivo
        const itemDataPagamento = item.dataPagamento || dataPagamentoFallback;
        
        return {
          arquivoId: item.arquivoId,
          origemTipo: 'xml' as const,
          convenioId: item.convenioId,
          estabelecimentoId: item.estabelecimentoId,
          
          // Identificação
          // A conciliação do faturamento prioriza a guia da operadora. Alguns
          // convênios (especialmente a CASSI) devolvem números diferentes para
          // a guia do prestador e a guia da operadora; descartar esta última
          // impede o match exato. Manter fallback para XMLs que só informam a
          // guia do prestador.
          numeroGuia: selecionarNumeroGuiaRetorno(item),
          protocolo: item.numeroProtocolo,
          lotePrestador: item.numeroLotePrestador,
          dataPagamento: normalizeDateForDB(itemDataPagamento),
          
          // Beneficiário
          carteiraBeneficiario: item.numeroCarteira,
          nomeBeneficiario: item.nomeBeneficiario,
          
          // Detalhes do Item
          sequencialItem: item.sequencialItem ? parseInt(String(item.sequencialItem)) : null,
          codigoItem: item.codigoItem,
          descricaoItem: item.descricaoItem,
          dataExecucao: item.dataRealizacao,
          quantidade: item.quantidadeExecutada,
          
          // Valores - CORREÇÃO: 
          // valorInformado = o que o hospital cobrou
          // valorPago = valorLiberado do XML (o que o convênio efetivamente pagou)
          // valorGlosa = valorGlosado calculado pelo parser (só quando há glosa explícita)
          valorInformado: item.valorInformado,
          valorPago: item.valorLiberado || '0',
          valorGlosa: hasGlosa ? String(valorGlosadoNum.toFixed(2)) : null,
          
          // Status
          codigoGlosa: item.codigoGlosa || null,
          situacaoItem: situacao,
          erroTiss: item.codigoGlosa ? `${item.codigoGlosa}${item.descricaoGlosa ? ' - ' + item.descricaoGlosa : ''}` : null,
          
          // Data de referência - normalizar para evitar problemas de fuso horário
          dataReferencia: normalizeDateForDB(item.dataReferencia),
        };
      });
    }

    // Inserir registros na tabela demonstrativo em lotes
    if (records.length > 0) {
      const batchSize = 500;
      let totalInserted = 0;

      for (let i = 0; i < records.length; i += batchSize) {
        const batch = records.slice(i, i + batchSize);
        await fronteiraRpa(contexto, () => db.insert(demonstrativo).values(batch));
        totalInserted += batch.length;
      }

      if (!opcoes) console.log(`[SyncDemonstrativo] Inseridos ${totalInserted} registros na tabela demonstrativo`);
      return { success: true, total: totalInserted };
    }

    if (!opcoes) console.log('[SyncDemonstrativo] Nenhum registro para sincronizar');
    return { success: true, total: 0 };

  } catch (error) {
    propagarCancelamentoRpa(error, contexto);
    if (!opcoes) console.error('[SyncDemonstrativo] Erro na sincronização:', error);
    return { 
      success: false, 
      total: 0, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

/**
 * Sincroniza todos os dados de recebimentos para a tabela demonstrativo
 * Útil para reprocessamento em lote
 */
export async function syncAllDemonstrativo(): Promise<{ success: boolean; totalExcel: number; totalXml: number; error?: string }> {
  const db = await getDb();
  if (!db) {
    return { success: false, totalExcel: 0, totalXml: 0, error: 'Database not available' };
  }

  try {
    console.log('[SyncDemonstrativo] Iniciando sincronização completa...');

    // Limpar tabela demonstrativo
    await db.delete(demonstrativo);
    console.log('[SyncDemonstrativo] Tabela demonstrativo limpa');

    // Buscar todos os arquivos únicos de recebimentos_excel
    const excelArquivos = await db
      .selectDistinct({ arquivoId: recebimentosExcel.arquivoId })
      .from(recebimentosExcel);

    let totalExcel = 0;
    for (const { arquivoId } of excelArquivos) {
      if (arquivoId) {
        const result = await syncDemonstrativoByArquivo(arquivoId, 'excel');
        if (result.success) {
          totalExcel += result.total;
        }
      }
    }

    // Buscar todos os arquivos únicos de recebimento_tiss
    const xmlArquivos = await db
      .selectDistinct({ arquivoId: recebimentoTiss.arquivoId })
      .from(recebimentoTiss);

    let totalXml = 0;
    for (const { arquivoId } of xmlArquivos) {
      if (arquivoId) {
        const result = await syncDemonstrativoByArquivo(arquivoId, 'xml');
        if (result.success) {
          totalXml += result.total;
        }
      }
    }

    console.log(`[SyncDemonstrativo] Sincronização completa: ${totalExcel} Excel + ${totalXml} XML`);
    return { success: true, totalExcel, totalXml };

  } catch (error) {
    console.error('[SyncDemonstrativo] Erro na sincronização completa:', error);
    return { 
      success: false, 
      totalExcel: 0, 
      totalXml: 0, 
      error: error instanceof Error ? error.message : 'Unknown error' 
    };
  }
}

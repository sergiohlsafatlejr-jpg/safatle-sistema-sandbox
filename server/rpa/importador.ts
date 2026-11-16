import fs from "fs";
import path from "node:path";
import os from "node:os";
import * as db from "../db";
import { storagePut } from "../storage";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { parseExcelRecebimentosExcelChunked } from "../recebimentosExcelParser";
import { parseXmlRecebimentoTiss } from "../recebimentoTissParser";
import { syncDemonstrativoByArquivo } from "../syncDemonstrativo";
import { logger } from "../_core/logger";
import {
  arquivos,
  convenioEstabelecimentoPrestador,
  convenios,
  recebimentosExcel,
  recebimentoTiss,
  users,
} from "../../drizzle/schema";
import type { InsertArquivo } from "../../drizzle/schema";
import {
  validarArquivoSnapshotRpa,
  validarCodigoPrestadorRpa,
  validarConvenioRpa,
  validarRegistrosRpa,
  validarRegistrosXmlRpa,
  validarScopeRpa,
} from "./rpaImportadorScope";
import type { RpaArquivoSnapshot, RpaImportadorScope } from "./rpaImportadorScope";

const MENSAGENS_RPA_SEGURAS = new Set<string>([
  "Armazenamento durável do original RPA não confirmado",
  "Arquivo fora do namespace privado da execução RPA",
  "Arquivo XML TISS inválido ou sem cabeçalho compatível na importação RPA",
  "Arquivos RPA duplicados no mesmo escopo; importação ambígua",
  "Convênio incompatível com o hospital autorizado para a importação RPA",
  "DB indisponível",
  "Identificação do prestador fora do hospital/convênio autorizado ou ambígua",
  "Importação RPA exige hospital e convênio explícitos e válidos",
  "Recebimentos persistidos fora do hospital/convênio autorizado",
  "Registro ANS conflitante no escopo da importação RPA",
  "Registro de recebimento não pertence ao arquivo/hospital/convênio autorizado",
  "Snapshot do arquivo divergente durante atualização RPA",
  "Snapshot do arquivo ou hospital proprietário divergente na importação RPA",
  "Tipo de arquivo RPA não suportado",
]);

function resolverTipoArquivoRpa(fileName: string): {
  tipoArquivo: "excel" | "xml";
  contentType: string;
} {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".xml") {
    return { tipoArquivo: "xml", contentType: "application/xml" };
  }
  if (ext === ".xlsx" || ext === ".xls" || ext === ".xlsm") {
    return {
      tipoArquivo: "excel",
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    };
  }
  throw new Error("Tipo de arquivo RPA não suportado");
}

function extrairCompetenciaData(competenciaStr?: string): Date | undefined {
  if (!competenciaStr) return undefined;
  const parts = competenciaStr.split("/");
  if (parts.length !== 2) return undefined;
  const mes = parseInt(parts[0], 10);
  const ano = parseInt(parts[1], 10);
  if (!Number.isFinite(mes) || !Number.isFinite(ano) || mes < 1 || mes > 12) {
    return undefined;
  }
  return new Date(ano, mes - 1, 1);
}

export async function processarArquivoRpa(
  filePath: string,
  fileName: string,
  scopeInput: RpaImportadorScope,
  competenciaStr?: string // ex: "04/2026"
) {
  logger.info({ message: "[ImportadorRPA] Iniciando importação no escopo autorizado." });
  try {
    validarScopeRpa(scopeInput);
    const scope = Object.freeze({ ...scopeInput });
    const { convenioId, estabelecimentoId } = scope;
    const { tipoArquivo, contentType } = resolverTipoArquivoRpa(fileName);

    const caminhoPrivado = path.resolve(filePath);
    const diretorio = path.dirname(caminhoPrivado);
    const prefixo = `rpa_estab_${estabelecimentoId}_conv_${convenioId}_`;
    const execucaoId = path.basename(diretorio).slice(prefixo.length);
    if (
      path.dirname(diretorio) !== path.resolve(os.tmpdir()) ||
      !path.basename(diretorio).startsWith(prefixo) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(execucaoId) ||
      path.basename(fileName) !== fileName ||
      path.basename(caminhoPrivado) !== fileName ||
      fs.realpathSync(diretorio) !== diretorio ||
      fs.realpathSync(caminhoPrivado) !== caminhoPrivado ||
      !fs.lstatSync(caminhoPrivado).isFile()
    ) {
      throw new Error("Arquivo fora do namespace privado da execução RPA");
    }

    const storageKey = `rpa/estab_${estabelecimentoId}/conv_${convenioId}/${execucaoId}/${encodeURIComponent(fileName)}`;
    const buffer = fs.readFileSync(filePath);
    const drizzleDb = await db.getDb();
    if (!drizzleDb) throw new Error("DB indisponível");

    const validarCadastro = async () => {
      const [convenio] = await drizzleDb
        .select({
          id: convenios.id,
          estabelecimentoId: convenios.estabelecimentoId,
          registroAns: convenios.registroAns,
          ativo: convenios.ativo,
        })
        .from(convenios)
        .where(
          and(
            eq(convenios.id, convenioId),
            or(
              eq(convenios.estabelecimentoId, estabelecimentoId),
              isNull(convenios.estabelecimentoId)
            )
          )
        )
        .limit(1);
      validarConvenioRpa(scope, convenio);
      // Nunca consultar identificação de prestador globalmente, nem escolher o primeiro vínculo.
      const vinculos = await drizzleDb
        .select()
        .from(convenioEstabelecimentoPrestador)
        .where(
          and(
            eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentoId),
            eq(convenioEstabelecimentoPrestador.convenioId, convenioId),
            eq(convenioEstabelecimentoPrestador.ativo, "sim")
          )
        );
      validarCodigoPrestadorRpa(
        scope,
        scope.codigoPrestadorOperadora,
        vinculos,
        tipoArquivo === "xml"
      );
      return { convenio: convenio!, vinculos };
    };
    const { convenio: convenioPreflight, vinculos: vinculosPreflight } =
      await validarCadastro();

    const snapshotCondition = (snapshot: RpaArquivoSnapshot) =>
      and(
        eq(arquivos.id, snapshot.id),
        eq(arquivos.estabelecimentoId, estabelecimentoId),
        eq(arquivos.convenioId, convenioId),
        eq(arquivos.nome, snapshot.nome),
        eq(arquivos.tipoArquivo, tipoArquivo),
        eq(arquivos.direcao, "retornado"),
        eq(arquivos.userId, snapshot.userId),
        eq(arquivos.s3Key, snapshot.s3Key),
        eq(arquivos.s3Url, snapshot.s3Url)
      );
    const validarArquivo = async (snapshot: RpaArquivoSnapshot) => {
      const [arquivo] = await drizzleDb
        .select()
        .from(arquivos)
        .where(snapshotCondition(snapshot))
        .limit(1);
      validarArquivoSnapshotRpa(scope, snapshot, arquivo, tipoArquivo);
    };

    let dataReferencia = extrairCompetenciaData(competenciaStr);

    // Verifica se o arquivo já foi importado no mesmo escopo (evita duplicidade do RPA)
    const existing = await drizzleDb
      .select()
      .from(arquivos)
      .where(
        and(
          eq(arquivos.nome, fileName),
          eq(arquivos.tipoArquivo, tipoArquivo),
          eq(arquivos.direcao, "retornado"),
          eq(arquivos.estabelecimentoId, estabelecimentoId),
          eq(arquivos.convenioId, convenioId)
        )
      )
      .limit(2);
    if (existing.length > 1) {
      throw new Error("Arquivos RPA duplicados no mesmo escopo; importação ambígua");
    }
    if (existing.length > 0) {
      await validarArquivo(existing[0]);
      logger.info({ message: "[ImportadorRPA] Importação duplicada no mesmo escopo recusada." });
      return {
        success: true,
        arquivoId: existing[0].id,
        registros: existing[0].totalItens,
        skipped: true,
      };
    }

    const CHUNK_SIZE = 2000;
    if (tipoArquivo === "excel") {
      // Validar TODOS os chunks sem escrita antes de criar o arquivo.
      await parseExcelRecebimentosExcelChunked(
        buffer,
        0,
        convenioId,
        dataReferencia,
        undefined,
        estabelecimentoId,
        CHUNK_SIZE,
        async (records) => {
          validarRegistrosRpa(scope, 0, records, vinculosPreflight);
        }
      );
    } else {
      const preflightXml = await parseXmlRecebimentoTiss(
        buffer,
        0,
        estabelecimentoId,
        convenioId,
        dataReferencia
      );
      if (!preflightXml.success) {
        throw new Error(
          "Arquivo XML TISS inválido ou sem cabeçalho compatível na importação RPA"
        );
      }
      validarRegistrosXmlRpa(
        scope,
        0,
        preflightXml.items,
        vinculosPreflight,
        convenioPreflight
      );
    }
    await validarCadastro();

    // A cópia temporária não é a fonte durável do documento registrado.
    let storageUrl: string;
    try {
      const stored = await storagePut(storageKey, buffer, contentType);
      if (stored.key !== storageKey || !stored.url) throw new Error("not confirmed");
      storageUrl = stored.url;
    } catch {
      throw new Error("Armazenamento durável do original RPA não confirmado");
    }
    await validarCadastro();

    let userId = 1;
    const adminUsers = await drizzleDb.select().from(users).limit(1);
    if (adminUsers.length > 0) {
      userId = adminUsers[0].id;
    }

    const arquivoRecord = await db.createArquivo({
      nome: fileName,
      tipoArquivo,
      convenioId,
      estabelecimentoId,
      userId,
      direcao: "retornado",
      status: "processando",
      dataReferencia,
      s3Key: storageKey,
      s3Url: storageUrl,
      totalItens: 0,
      itensProcessados: 0,
      progresso: 0,
    });

    const arquivoId = arquivoRecord.id;
    logger.info({ message: "[ImportadorRPA] Original durável registrado." });
    const snapshot: RpaArquivoSnapshot = {
      id: arquivoId,
      nome: fileName,
      tipoArquivo,
      direcao: "retornado",
      convenioId,
      estabelecimentoId,
      userId,
      s3Key: storageKey,
      s3Url: storageUrl,
    };
    const atualizarArquivo = async (payload: Partial<InsertArquivo>) => {
      await validarArquivo(snapshot);
      const [updated] = await drizzleDb
        .update(arquivos)
        .set(payload)
        .where(snapshotCondition(snapshot));
      if (updated.affectedRows !== 1) {
        throw new Error("Snapshot do arquivo divergente durante atualização RPA");
      }
    };
    const atualizarProgresso = async (
      progresso: number,
      itensProcessados: number,
      totalItens: number
    ) => {
      await atualizarArquivo({ progresso, itensProcessados, totalItens });
    };
    await validarArquivo(snapshot);

    let totalRecords = 0;
    let totalRows = 0;

    if (tipoArquivo === "excel") {
      let totalInserted = 0;
      const result = await parseExcelRecebimentosExcelChunked(
        buffer,
        arquivoId,
        convenioId,
        dataReferencia,
        undefined,
        estabelecimentoId,
        CHUNK_SIZE,
        async (records, chunkIdx, rowsCount) => {
          await validarArquivo(snapshot);
          const { vinculos } = await validarCadastro();
          validarRegistrosRpa(scope, arquivoId, records, vinculos);
          await validarArquivo(snapshot);
          const inserted = await db.insertRecebimentosExcelBatch(records);
          totalInserted += inserted;
          const progresso = Math.round(10 + (totalInserted / rowsCount) * 75);
          await atualizarProgresso(Math.min(progresso, 85), totalInserted, rowsCount);
          logger.info({
            message: `[ImportadorRPA] Chunk ${chunkIdx}: +${inserted} registros inseridos na tabela recebimentos_excel.`,
          });
        }
      );

      await validarArquivo(snapshot);
      const divergentes = await drizzleDb
        .select({ id: recebimentosExcel.id })
        .from(recebimentosExcel)
        .where(
          and(
            eq(recebimentosExcel.arquivoId, arquivoId),
            or(
              ne(recebimentosExcel.estabelecimentoId, estabelecimentoId),
              isNull(recebimentosExcel.estabelecimentoId),
              ne(recebimentosExcel.convenioId, convenioId),
              isNull(recebimentosExcel.convenioId)
            )
          )
        )
        .limit(1);
      if (divergentes.length > 0) {
        throw new Error("Recebimentos persistidos fora do hospital/convênio autorizado");
      }

      if (!dataReferencia) {
        await validarArquivo(snapshot);
        const [firstRecord] = await drizzleDb
          .select({
            dataPagto: recebimentosExcel.dataPagto,
            dataExecucao: recebimentosExcel.dataExecucao,
          })
          .from(recebimentosExcel)
          .where(
            and(
              eq(recebimentosExcel.arquivoId, arquivoId),
              eq(recebimentosExcel.estabelecimentoId, estabelecimentoId),
              eq(recebimentosExcel.convenioId, convenioId)
            )
          )
          .limit(1);
        const dt = firstRecord?.dataPagto || firstRecord?.dataExecucao;
        if (dt) {
          await atualizarArquivo({
            dataReferencia: new Date(dt.getFullYear(), dt.getMonth(), 1),
          });
        }
      }

      totalRecords = result.totalRecords;
      totalRows = result.totalRows;
    } else {
      await validarArquivo(snapshot);
      const { convenio, vinculos } = await validarCadastro();
      const xmlResult = await parseXmlRecebimentoTiss(
        buffer,
        arquivoId,
        estabelecimentoId,
        convenioId,
        dataReferencia
      );
      if (!xmlResult.success) {
        throw new Error(
          "Arquivo XML TISS inválido ou sem cabeçalho compatível na importação RPA"
        );
      }
      validarRegistrosXmlRpa(scope, arquivoId, xmlResult.items, vinculos, convenio);
      await validarArquivo(snapshot);

      const totalInserted =
        xmlResult.items.length > 0
          ? await db.insertRecebimentoTiss(
              xmlResult.items,
              async (inserted: number, total: number) => {
                const progresso = Math.round(10 + (inserted / total) * 75);
                await atualizarProgresso(Math.min(progresso, 85), inserted, total);
              }
            )
          : 0;

      await validarArquivo(snapshot);
      const divergentes = await drizzleDb
        .select({ id: recebimentoTiss.id })
        .from(recebimentoTiss)
        .where(
          and(
            eq(recebimentoTiss.arquivoId, arquivoId),
            or(
              ne(recebimentoTiss.estabelecimentoId, estabelecimentoId),
              isNull(recebimentoTiss.estabelecimentoId),
              ne(recebimentoTiss.convenioId, convenioId),
              isNull(recebimentoTiss.convenioId)
            )
          )
        )
        .limit(1);
      if (divergentes.length > 0) {
        throw new Error("Recebimentos persistidos fora do hospital/convênio autorizado");
      }

      if (!dataReferencia) {
        await validarArquivo(snapshot);
        const [firstRecord] = await drizzleDb
          .select({
            dataPagamento: recebimentoTiss.dataPagamento,
            dataEmissao: recebimentoTiss.dataEmissao,
            dataProtocolo: recebimentoTiss.dataProtocolo,
            dataRealizacao: recebimentoTiss.dataRealizacao,
          })
          .from(recebimentoTiss)
          .where(
            and(
              eq(recebimentoTiss.arquivoId, arquivoId),
              eq(recebimentoTiss.estabelecimentoId, estabelecimentoId),
              eq(recebimentoTiss.convenioId, convenioId)
            )
          )
          .limit(1);
        const dt =
          firstRecord?.dataPagamento ||
          firstRecord?.dataEmissao ||
          firstRecord?.dataProtocolo ||
          firstRecord?.dataRealizacao;
        if (dt) {
          const dtObj = dt instanceof Date ? dt : new Date(dt);
          if (!Number.isNaN(dtObj.getTime())) {
            await atualizarArquivo({
              dataReferencia: new Date(dtObj.getFullYear(), dtObj.getMonth(), 1),
            });
          }
        }
      }

      totalRecords = totalInserted;
      totalRows = xmlResult.totalRows;
    }

    // Sincronizar demonstrativo unificado
    if (totalRecords > 0) {
      await validarCadastro();
      await validarArquivo(snapshot);
      const syncResult = await syncDemonstrativoByArquivo(arquivoId, tipoArquivo);
      if (syncResult.success) {
        logger.info({
          message: `[ImportadorRPA] Demonstrativo sincronizado (${tipoArquivo}): ${syncResult.total} itens mapeados.`,
        });
      } else {
        logger.error({
          message: "[ImportadorRPA] Sincronização de demonstrativo não confirmada.",
        });
      }
      await atualizarProgresso(90, totalRecords, totalRows);
    } else {
      logger.info({ message: "[ImportadorRPA] Nenhum registro extraído." });
    }

    await atualizarProgresso(100, totalRecords, totalRows);
    await atualizarArquivo({ status: "processado" });

    logger.info({ message: "[ImportadorRPA] Processamento finalizado no escopo autorizado." });
    return { success: true, arquivoId, registros: totalRecords };
  } catch (error: unknown) {
    const message =
      error instanceof Error && MENSAGENS_RPA_SEGURAS.has(error.message)
        ? error.message
        : "Falha na importação RPA; resultado não confirmado.";
    logger.error({
      message: "[ImportadorRPA] Importação não confirmada; conferir o estado antes de repetir.",
    });
    return { success: false, error: message };
  }
}

import { fronteiraRpa, verificarCancelamentoRpa, propagarCancelamentoRpa, type ContextoCancelamentoRpa } from "./rpaCancelamento";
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
import type { InsertArquivo, InsertRecebimentoTiss } from "../../drizzle/schema";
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
  competenciaStr?: string, // ex: "04/2026"
  contexto?: ContextoCancelamentoRpa
) {
  verificarCancelamentoRpa(contexto);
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
    const drizzleDb = await fronteiraRpa(contexto, () => db.getDb());
    if (!drizzleDb) throw new Error("DB indisponível");
    let writerDb: Pick<typeof drizzleDb, "select" | "insert" | "update" | "delete"> = drizzleDb;

    const validarCadastro = async () => {
      const [convenio] = await fronteiraRpa(contexto, () => writerDb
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
        .limit(1));
      validarConvenioRpa(scope, convenio);
      // Nunca consultar identificação de prestador globalmente, nem escolher o primeiro vínculo.
      const vinculos = await fronteiraRpa(contexto, () => writerDb
        .select()
        .from(convenioEstabelecimentoPrestador)
        .where(
          and(
            eq(convenioEstabelecimentoPrestador.estabelecimentoId, estabelecimentoId),
            eq(convenioEstabelecimentoPrestador.convenioId, convenioId),
            eq(convenioEstabelecimentoPrestador.ativo, "sim")
          )
        ));
      validarCodigoPrestadorRpa(
        scope,
        scope.codigoPrestadorOperadora,
        vinculos,
        tipoArquivo === "xml"
      );
      return { convenio: convenio!, vinculos };
    };
    const { convenio: convenioPreflight, vinculos: vinculosPreflight } =
      await fronteiraRpa(contexto, () => validarCadastro());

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
      const [arquivo] = await fronteiraRpa(contexto, () => writerDb
        .select()
        .from(arquivos)
        .where(snapshotCondition(snapshot))
        .limit(1));
      validarArquivoSnapshotRpa(scope, snapshot, arquivo, tipoArquivo);
    };

    let dataReferencia = extrairCompetenciaData(competenciaStr);

    // Verifica se o arquivo já foi importado no mesmo escopo (evita duplicidade do RPA)
    const existing = await fronteiraRpa(contexto, () => writerDb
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
      .limit(2));
    if (existing.length > 1) {
      throw new Error("Arquivos RPA duplicados no mesmo escopo; importação ambígua");
    }
    if (existing.length > 0) {
      await fronteiraRpa(contexto, () => validarArquivo(existing[0]));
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
      await fronteiraRpa(contexto, () => parseExcelRecebimentosExcelChunked(
        buffer,
        0,
        convenioId,
        dataReferencia,
        undefined,
        estabelecimentoId,
        CHUNK_SIZE,
        async (records) => {
          verificarCancelamentoRpa(contexto);
          validarRegistrosRpa(scope, 0, records, vinculosPreflight);
        }
      ));
    } else {
      const preflightXml = await fronteiraRpa(contexto, () => parseXmlRecebimentoTiss(
        buffer,
        0,
        estabelecimentoId,
        convenioId,
        dataReferencia
      ));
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
    await fronteiraRpa(contexto, () => validarCadastro());

    // A cópia temporária não é a fonte durável do documento registrado.
    let storageUrl: string;
    try {
      const stored = await fronteiraRpa(contexto, () => storagePut(storageKey, buffer, contentType));
      if (stored.key !== storageKey || !stored.url) throw new Error("not confirmed");
      storageUrl = stored.url;
    } catch (error) {
      propagarCancelamentoRpa(error, contexto);
      throw new Error("Armazenamento durável do original RPA não confirmado");
    }
    await fronteiraRpa(contexto, () => validarCadastro());

    let userId = 1;
    const adminUsers = await fronteiraRpa(contexto, () => writerDb.select().from(users).limit(1));
    if (adminUsers.length > 0) {
      userId = adminUsers[0].id;
    }

    // Transação deste arquivo, não do job/lote. Storage já iniciado não é revertido.
    return await fronteiraRpa(contexto, () => drizzleDb.transaction(async (tx) => {
      writerDb = tx;
      verificarCancelamentoRpa(contexto);
      const [arquivoInserted] = await fronteiraRpa(contexto, () => writerDb.insert(arquivos).values({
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
    }));

    const arquivoId = Number(arquivoInserted.insertId);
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
      await fronteiraRpa(contexto, () => validarArquivo(snapshot));
      const [updated] = await fronteiraRpa(contexto, () => writerDb
        .update(arquivos)
        .set(payload)
        .where(snapshotCondition(snapshot)));
      if (updated.affectedRows !== 1) {
        throw new Error("Snapshot do arquivo divergente durante atualização RPA");
      }
    };
    const atualizarProgresso = async (
      progresso: number,
      itensProcessados: number,
      totalItens: number
    ) => {
      await fronteiraRpa(contexto, () => atualizarArquivo({ progresso, itensProcessados, totalItens }));
    };
    await fronteiraRpa(contexto, () => validarArquivo(snapshot));

    let totalRecords = 0;
    let totalRows = 0;

    if (tipoArquivo === "excel") {
      let totalInserted = 0;
      const result = await fronteiraRpa(contexto, () => parseExcelRecebimentosExcelChunked(
        buffer,
        arquivoId,
        convenioId,
        dataReferencia,
        undefined,
        estabelecimentoId,
        CHUNK_SIZE,
        async (records, chunkIdx, rowsCount) => {
          await fronteiraRpa(contexto, () => validarArquivo(snapshot));
          const { vinculos } = await fronteiraRpa(contexto, () => validarCadastro());
          validarRegistrosRpa(scope, arquivoId, records, vinculos);
          await fronteiraRpa(contexto, () => validarArquivo(snapshot));
          let inserted = 0;
          for (let offset = 0; offset < records.length; offset += 500) {
            verificarCancelamentoRpa(contexto);
            const batch = records.slice(offset, offset + 500);
            await fronteiraRpa(contexto, () => writerDb.insert(recebimentosExcel).values(batch));
            inserted += batch.length;
          }
          totalInserted += inserted;
          const progresso = Math.round(10 + (totalInserted / rowsCount) * 75);
          await fronteiraRpa(contexto, () => atualizarProgresso(Math.min(progresso, 85), totalInserted, rowsCount));
          logger.info({
            message: `[ImportadorRPA] Chunk ${chunkIdx}: +${inserted} registros inseridos na tabela recebimentos_excel.`,
          });
        }
      ));

      await fronteiraRpa(contexto, () => validarArquivo(snapshot));
      const divergentes = await fronteiraRpa(contexto, () => writerDb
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
        .limit(1));
      if (divergentes.length > 0) {
        throw new Error("Recebimentos persistidos fora do hospital/convênio autorizado");
      }

      if (!dataReferencia) {
        await fronteiraRpa(contexto, () => validarArquivo(snapshot));
        const [firstRecord] = await fronteiraRpa(contexto, () => writerDb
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
          .limit(1));
        const dt = firstRecord?.dataPagto || firstRecord?.dataExecucao;
        if (dt) {
          await fronteiraRpa(contexto, () => atualizarArquivo({
            dataReferencia: new Date(dt.getFullYear(), dt.getMonth(), 1),
          }));
        }
      }

      totalRecords = result.totalRecords;
      totalRows = result.totalRows;
    } else {
      await fronteiraRpa(contexto, () => validarArquivo(snapshot));
      const { convenio, vinculos } = await fronteiraRpa(contexto, () => validarCadastro());
      const xmlResult = await fronteiraRpa(contexto, () => parseXmlRecebimentoTiss(
        buffer,
        arquivoId,
        estabelecimentoId,
        convenioId,
        dataReferencia
      ));
      if (!xmlResult.success) {
        throw new Error(
          "Arquivo XML TISS inválido ou sem cabeçalho compatível na importação RPA"
        );
      }
      validarRegistrosXmlRpa(scope, arquivoId, xmlResult.items, vinculos, convenio);
      await fronteiraRpa(contexto, () => validarArquivo(snapshot));

      let totalInserted = 0;
        for (let offset = 0; offset < xmlResult.items.length; offset += 500) {
          verificarCancelamentoRpa(contexto);
          const batch = xmlResult.items.slice(offset, offset + 500);
          await fronteiraRpa(contexto, () => writerDb.insert(recebimentoTiss).values(batch as InsertRecebimentoTiss[]));
          totalInserted += batch.length;
          const progresso = Math.round(10 + (totalInserted / xmlResult.items.length) * 75);
          await fronteiraRpa(contexto, () => atualizarProgresso(Math.min(progresso, 85), totalInserted, xmlResult.items.length));
      }

      await fronteiraRpa(contexto, () => validarArquivo(snapshot));
      const divergentes = await fronteiraRpa(contexto, () => writerDb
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
        .limit(1));
      if (divergentes.length > 0) {
        throw new Error("Recebimentos persistidos fora do hospital/convênio autorizado");
      }

      if (!dataReferencia) {
        await fronteiraRpa(contexto, () => validarArquivo(snapshot));
        const [firstRecord] = await fronteiraRpa(contexto, () => writerDb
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
          .limit(1));
        const dt =
          firstRecord?.dataPagamento ||
          firstRecord?.dataEmissao ||
          firstRecord?.dataProtocolo ||
          firstRecord?.dataRealizacao;
        if (dt) {
          const dtObj = dt instanceof Date ? dt : new Date(dt);
          if (!Number.isNaN(dtObj.getTime())) {
            await fronteiraRpa(contexto, () => atualizarArquivo({
              dataReferencia: new Date(dtObj.getFullYear(), dtObj.getMonth(), 1),
            }));
          }
        }
      }

      totalRecords = totalInserted;
      totalRows = xmlResult.totalRows;
    }

    // Sincronizar demonstrativo unificado
    if (totalRecords > 0) {
      await fronteiraRpa(contexto, () => validarCadastro());
      await fronteiraRpa(contexto, () => validarArquivo(snapshot));
      const syncResult = await fronteiraRpa(contexto, () => syncDemonstrativoByArquivo(arquivoId, tipoArquivo, { database: writerDb, contexto }));
      if (syncResult.success) {
        logger.info({
          message: `[ImportadorRPA] Demonstrativo sincronizado (${tipoArquivo}): ${syncResult.total} itens mapeados.`,
        });
      } else {
        throw new Error("Sincronização de demonstrativo não confirmada.");
      }
      await fronteiraRpa(contexto, () => atualizarProgresso(90, totalRecords, totalRows));
    } else {
      logger.info({ message: "[ImportadorRPA] Nenhum registro extraído." });
    }

    await fronteiraRpa(contexto, () => atualizarProgresso(100, totalRecords, totalRows));
    await fronteiraRpa(contexto, () => atualizarArquivo({ status: "processado" }));

    logger.info({ message: "[ImportadorRPA] Processamento finalizado no escopo autorizado." });
    verificarCancelamentoRpa(contexto); // Última guarda antes de devolver o callback para COMMIT.
    return { success: true, arquivoId, registros: totalRecords };
    }));
  } catch (error: unknown) {
    propagarCancelamentoRpa(error, contexto);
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

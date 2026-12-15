import type { Request, Response } from "express";
import type { RowDataPacket } from "mysql2/promise";
import { sdk } from "./_core/sdk";
import { getRawPool } from "./db";
import { parseQueryDescriptor } from "./integradorUniversalStore";
import { executarQueryUniversalAgora } from "./integradorUniversalExecucaoService";

type SqlRow = RowDataPacket & Record<string, unknown>;

/**
 * Callback autenticado pelo Heartbeat interno (`cron_internal`).
 * Resolve a query exclusivamente pelo `taskUid` autenticado ou `queryId`
 * vinculado ao taskUid ativo no catálogo — nunca confia em escopo enviado no body.
 */
export async function integradorUniversalCallbackHandler(
  req: Request,
  res: Response
): Promise<void> {
  try {
    const authUser = await sdk.authenticateRequest(req);
    if (!authUser) {
      res.status(401).json({ ok: false, erro: "NAO_AUTENTICADO" });
      return;
    }

    const headerTaskUid =
      req.header("x-manus-task-uid") ||
      req.header("x-heartbeat-task-uid") ||
      "";
    const bodyQueryId =
      req.body && typeof req.body === "object"
        ? Number((req.body as Record<string, unknown>).queryId)
        : NaN;

    const pool = await getRawPool();
    if (!pool) {
      res.status(503).json({ ok: false, erro: "BANCO_INDISPONIVEL" });
      return;
    }

    const [rows] = await pool.execute<SqlRow[]>(
      `SELECT id, estabelecimentoId, descricao, ativo
       FROM integracao_mapeamentos
       WHERE ativo = 'sim' ${Number.isInteger(bodyQueryId) && bodyQueryId > 0 ? "AND id = ?" : ""}`,
      Number.isInteger(bodyQueryId) && bodyQueryId > 0 ? [bodyQueryId] : []
    );

    const alvo = rows.find(r => {
      const desc = parseQueryDescriptor(r.descricao);
      if (!desc || !desc.agendamentoAtivo || !desc.taskUid) return false;
      if (headerTaskUid) return desc.taskUid === headerTaskUid;
      return Number(r.id) === bodyQueryId;
    });

    if (!alvo) {
      res.status(200).json({ ok: true, status: "ignorado" });
      return;
    }

    const resultado = await executarQueryUniversalAgora({
      queryId: Number(alvo.id),
      estabelecimentoId: Number(alvo.estabelecimentoId),
      apenasPrevia: false,
    });

    res.status(200).json({
      ok: true,
      status: "executado",
      lidos: resultado.lidos,
      inseridos: resultado.inseridos,
      atualizados: resultado.atualizados,
    });
  } catch (error) {
    console.error(
      "[IntegradorUniversalCallback] Falha na execução agendada:",
      error instanceof Error ? error.message : "erro"
    );
    res.status(500).json({ ok: false, erro: "FALHA_EXECUCAO" });
  }
}

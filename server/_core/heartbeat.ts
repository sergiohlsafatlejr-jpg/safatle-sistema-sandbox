import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import cron from "node-cron";
import type { RowDataPacket } from "mysql2/promise";
import { COOKIE_NAME } from "@shared/const";
import { getRawPool } from "../db";
import { ENV } from "./env";
import { sdk } from "./sdk";

export type HeartbeatJob = {
  name: string;
  /**
   * 6-field cron with seconds (`sec min hour dom mon dow`), UTC, min interval 60s.
   * Use `0` for the seconds field — e.g. `"0 0 9 * * *"` is daily 09:00 UTC.
   */
  cron: string;
  /** Callback path. MUST start with `/api/scheduled/`. */
  path: string;
  method?: "POST" | "PUT";
  payload?: unknown;
  description?: string;
};

export type HeartbeatJobUpdate = Partial<Omit<HeartbeatJob, "name">> & {
  enable?: boolean;
};

export type HeartbeatJobInfo = {
  taskUid: string;
  name: string;
  userId: string;
  description: string;
  cronExpression: string;
  callbackPath: string;
  callbackMethod: string;
  callbackPayload: string;
  isEnable: boolean;
  createdAt?: string | null;
  lastExecutedAt?: string | null;
  nextExecutionAt?: string | null;
};

const SERVICE = "webdevtoken.v1.WebDevService";
const INTERNAL_TABLE = "internal_heartbeat_jobs";
const CRON_SESSION_TTL_MS = 2 * 60 * 1000;

type InternalJobRow = RowDataPacket & {
  task_uid: string;
  name: string;
  user_id: string;
  description: string;
  cron_expression: string;
  callback_path: string;
  callback_method: string;
  callback_payload: string;
  is_enable: number;
  created_at: Date | string | null;
  last_executed_at: Date | string | null;
  next_execution_at: Date | string | null;
};

const activeInternalTasks = new Map<string, ReturnType<typeof cron.schedule>>();
const runningInternalTasks = new Set<string>();
let internalTableReady = false;

function useForgeHeartbeat(): boolean {
  return Boolean(ENV.forgeApiUrl.trim() && ENV.forgeApiKey.trim());
}

const buildEndpoint = (rpc: string): string => {
  const baseUrl = ENV.forgeApiUrl;
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(`${SERVICE}/${rpc}`, normalizedBase).toString();
};

const callForge = async <T>(
  rpc: string,
  body: Record<string, unknown>,
  userSession: string
): Promise<T> => {
  const endpoint = buildEndpoint(rpc);
  const headers: Record<string, string> = {
    accept: "application/json",
    authorization: `Bearer ${ENV.forgeApiKey}`,
    "content-type": "application/json",
    "connect-protocol-version": "1",
  };
  if (userSession) {
    headers["x-manus-user-session"] = userSession;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: `Heartbeat ${rpc} network error: ${String(error)}`,
    });
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw mapForgeError(response, detail, rpc);
  }
  return (await response.json()) as T;
};

const mapForgeError = (
  response: Response,
  detail: string,
  rpc: string
): TRPCError => {
  const status = response.status;
  let code: TRPCError["code"] = "INTERNAL_SERVER_ERROR";
  if (status === 401) code = "UNAUTHORIZED";
  else if (status === 403) code = "FORBIDDEN";
  else if (status === 404) code = "NOT_FOUND";
  else if (status === 400 || status === 422) code = "BAD_REQUEST";
  else if (status === 409) code = "CONFLICT";
  else if (status === 429) code = "TOO_MANY_REQUESTS";
  return new TRPCError({
    code,
    message: `Heartbeat ${rpc} failed (${status})${detail ? `: ${detail}` : ""}`,
  });
};

const stringifyPayload = (payload: unknown): string => {
  if (payload === undefined || payload === null) return "{}";
  if (typeof payload === "string") return payload;
  return JSON.stringify(payload);
};

const validateCallbackPath = (path: string): void => {
  if (!path || !path.startsWith("/api/scheduled/")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "callback path must start with /api/scheduled/",
    });
  }
};

const validateCronExpression = (expr: string): void => {
  if (!expr || !cron.validate(expr)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Invalid cron expression: ${expr}`,
    });
  }
};

async function ensureInternalTable() {
  const pool = await getRawPool();
  if (!pool) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Database pool unavailable for internal scheduler.",
    });
  }
  if (!internalTableReady) {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS ${INTERNAL_TABLE} (
        task_uid VARCHAR(65) NOT NULL PRIMARY KEY,
        name VARCHAR(191) NOT NULL,
        user_id VARCHAR(191) NOT NULL DEFAULT 'owner',
        description TEXT NOT NULL,
        cron_expression VARCHAR(100) NOT NULL,
        callback_path VARCHAR(255) NOT NULL,
        callback_method VARCHAR(10) NOT NULL DEFAULT 'POST',
        callback_payload MEDIUMTEXT NOT NULL,
        is_enable TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        last_executed_at DATETIME NULL,
        next_execution_at DATETIME NULL,
        UNIQUE KEY uq_internal_heartbeat_user_name (user_id, name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
    `);
    internalTableReady = true;
  }
  return pool;
}

async function resolveActorOpenId(userSession: string): Promise<string> {
  if (!userSession) return ENV.ownerOpenId || "owner";
  const verified = await sdk.verifySession(userSession);
  return verified?.openId || ENV.ownerOpenId || "owner";
}

function unscheduleInternalTask(taskUid: string): void {
  const existing = activeInternalTasks.get(taskUid);
  if (existing) {
    existing.stop();
    activeInternalTasks.delete(taskUid);
  }
}

async function triggerInternalCallback(row: {
  taskUid: string;
  callbackPath: string;
  callbackMethod: string;
  callbackPayload: string;
}): Promise<void> {
  if (runningInternalTasks.has(row.taskUid)) return;
  runningInternalTasks.add(row.taskUid);
  try {
    const port = Number(process.env.PORT || "3000") || 3000;
    const token = await sdk.signSession(
      {
        openId: "cron_internal",
        appId: ENV.appId,
        name: "Internal Heartbeat Scheduler",
        taskUid: row.taskUid,
      },
      { expiresInMs: CRON_SESSION_TTL_MS }
    );
    const response = await fetch(`http://127.0.0.1:${port}${row.callbackPath}`, {
      method: row.callbackMethod === "PUT" ? "PUT" : "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${COOKIE_NAME}=${token}`,
      },
      body: row.callbackPayload || "{}",
      signal: AbortSignal.timeout(CRON_SESSION_TTL_MS),
    });
    if (!response.ok) {
      console.warn(`[InternalHeartbeat] Callback ${row.callbackPath} returned ${response.status}`);
    }
    const pool = await getRawPool();
    if (pool) {
      await pool
        .execute(`UPDATE ${INTERNAL_TABLE} SET last_executed_at = NOW() WHERE task_uid = ?`, [row.taskUid])
        .catch(() => undefined);
    }
  } catch (error) {
    console.error(`[InternalHeartbeat] Execution error for task ${row.taskUid}:`, String(error));
  } finally {
    runningInternalTasks.delete(row.taskUid);
  }
}

function registerInternalCronTask(row: {
  taskUid: string;
  cronExpression: string;
  callbackPath: string;
  callbackMethod: string;
  callbackPayload: string;
  isEnable: boolean;
}): void {
  unscheduleInternalTask(row.taskUid);
  if (!row.isEnable || !cron.validate(row.cronExpression)) return;
  const scheduled = cron.schedule(
    row.cronExpression,
    () => {
      void triggerInternalCallback(row);
    },
    { timezone: "UTC" }
  );
  activeInternalTasks.set(row.taskUid, scheduled);
}

export async function initializeInternalHeartbeatScheduler(): Promise<void> {
  if (useForgeHeartbeat()) return;
  try {
    const pool = await ensureInternalTable();
    const [rows] = await pool.query<InternalJobRow[]>(
      `SELECT * FROM ${INTERNAL_TABLE} WHERE is_enable = 1`
    );
    for (const row of rows) {
      registerInternalCronTask({
        taskUid: row.task_uid,
        cronExpression: row.cron_expression,
        callbackPath: row.callback_path,
        callbackMethod: row.callback_method,
        callbackPayload: row.callback_payload,
        isEnable: Boolean(row.is_enable),
      });
    }
    console.log(`[InternalHeartbeat] ${rows.length} job(s) ativos carregados.`);
  } catch (error) {
    console.error("[InternalHeartbeat] Falha ao inicializar agendador interno:", String(error));
  }
}

export function shutdownInternalHeartbeatScheduler(): void {
  for (const [uid, task] of activeInternalTasks.entries()) {
    task.stop();
    activeInternalTasks.delete(uid);
  }
}

export async function createHeartbeatJob(
  job: HeartbeatJob,
  userSession: string
): Promise<{ taskUid: string; nextExecutionAt?: string | null }> {
  validateCallbackPath(job.path);
  if (useForgeHeartbeat()) {
    return callForge<{ taskUid: string; nextExecutionAt?: string | null }>(
      "CreateHeartbeatJob",
      {
        name: job.name,
        cronExpression: job.cron,
        callbackPath: job.path,
        callbackMethod: job.method ?? "POST",
        callbackPayload: stringifyPayload(job.payload),
        description: job.description ?? "",
      },
      userSession
    );
  }

  validateCronExpression(job.cron);
  const pool = await ensureInternalTable();
  const actorUserId = await resolveActorOpenId(userSession);
  const taskUid = `hb_${randomUUID().replace(/-/g, "")}`;
  const method = job.method ?? "POST";
  const payload = stringifyPayload(job.payload);
  const description = job.description ?? "";

  try {
    await pool.execute(
      `INSERT INTO ${INTERNAL_TABLE}
        (task_uid, name, user_id, description, cron_expression, callback_path, callback_method, callback_payload, is_enable)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [taskUid, job.name, actorUserId, description, job.cron, job.path, method, payload]
    );
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw new TRPCError({ code: "CONFLICT", message: "Agendamento com este nome já existe." });
    }
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao registrar agendamento interno." });
  }

  registerInternalCronTask({
    taskUid,
    cronExpression: job.cron,
    callbackPath: job.path,
    callbackMethod: method,
    callbackPayload: payload,
    isEnable: true,
  });

  return { taskUid, nextExecutionAt: null };
}

export async function updateHeartbeatJob(
  taskUid: string,
  patch: HeartbeatJobUpdate,
  userSession: string
): Promise<{ nextExecutionAt?: string | null }> {
  if (patch.path !== undefined) validateCallbackPath(patch.path);
  if (useForgeHeartbeat()) {
    const body: Record<string, unknown> = { taskUid };
    if (patch.cron !== undefined) body.cronExpression = patch.cron;
    if (patch.path !== undefined) body.callbackPath = patch.path;
    if (patch.method !== undefined) body.callbackMethod = patch.method;
    if (patch.payload !== undefined) {
      body.callbackPayload = stringifyPayload(patch.payload);
    }
    if (patch.description !== undefined) body.description = patch.description;
    if (patch.enable !== undefined) body.enable = patch.enable;
    return callForge<{ nextExecutionAt?: string | null }>(
      "UpdateHeartbeatJob",
      body,
      userSession
    );
  }

  if (patch.cron !== undefined) validateCronExpression(patch.cron);
  const pool = await ensureInternalTable();
  const [existingRows] = await pool.query<InternalJobRow[]>(
    `SELECT * FROM ${INTERNAL_TABLE} WHERE task_uid = ? LIMIT 1`,
    [taskUid]
  );
  const current = existingRows[0];
  if (!current) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Heartbeat job not found." });
  }

  const nextCron = patch.cron ?? current.cron_expression;
  const nextPath = patch.path ?? current.callback_path;
  const nextMethod = patch.method ?? current.callback_method;
  const nextPayload = patch.payload !== undefined ? stringifyPayload(patch.payload) : current.callback_payload;
  const nextDescription = patch.description ?? current.description;
  const nextEnable = patch.enable !== undefined ? (patch.enable ? 1 : 0) : current.is_enable;

  await pool.execute(
    `UPDATE ${INTERNAL_TABLE}
     SET cron_expression = ?, callback_path = ?, callback_method = ?, callback_payload = ?, description = ?, is_enable = ?
     WHERE task_uid = ?`,
    [nextCron, nextPath, nextMethod, nextPayload, nextDescription, nextEnable, taskUid]
  );

  registerInternalCronTask({
    taskUid,
    cronExpression: nextCron,
    callbackPath: nextPath,
    callbackMethod: nextMethod,
    callbackPayload: nextPayload,
    isEnable: Boolean(nextEnable),
  });

  return { nextExecutionAt: null };
}

export async function deleteHeartbeatJob(
  taskUid: string,
  userSession: string
): Promise<void> {
  if (useForgeHeartbeat()) {
    await callForge("DeleteHeartbeatJob", { taskUid }, userSession);
    return;
  }
  const pool = await ensureInternalTable();
  unscheduleInternalTask(taskUid);
  await pool.execute(`DELETE FROM ${INTERNAL_TABLE} WHERE task_uid = ?`, [taskUid]);
}

export async function listHeartbeatJobs(
  userSession: string,
  pagination?: { page?: number; pageSize?: number }
): Promise<{ total: number; actorUserId: string; jobs: HeartbeatJobInfo[] }> {
  if (useForgeHeartbeat()) {
    const body: Record<string, unknown> = {};
    if (pagination?.page !== undefined) body.page = pagination.page;
    if (pagination?.pageSize !== undefined) body.pageSize = pagination.pageSize;
    return callForge<{
      total: number;
      actorUserId: string;
      jobs: HeartbeatJobInfo[];
    }>("ListHeartbeatJobs", body, userSession);
  }

  const pool = await ensureInternalTable();
  const actorUserId = await resolveActorOpenId(userSession);
  const pageSize = Math.max(1, Math.min(200, pagination?.pageSize ?? 50));
  const page = Math.max(1, pagination?.page ?? 1);
  const offset = (page - 1) * pageSize;

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM ${INTERNAL_TABLE} WHERE user_id = ?`,
    [actorUserId]
  );
  const total = Number(countRows[0]?.cnt ?? 0);
  const [rows] = await pool.query<InternalJobRow[]>(
    `SELECT * FROM ${INTERNAL_TABLE} WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [actorUserId, pageSize, offset]
  );

  return {
    total,
    actorUserId,
    jobs: rows.map((r) => ({
      taskUid: r.task_uid,
      name: r.name,
      userId: r.user_id,
      description: r.description,
      cronExpression: r.cron_expression,
      callbackPath: r.callback_path,
      callbackMethod: r.callback_method,
      callbackPayload: r.callback_payload,
      isEnable: Boolean(r.is_enable),
      createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
      lastExecutedAt: r.last_executed_at ? new Date(r.last_executed_at).toISOString() : null,
      nextExecutionAt: r.next_execution_at ? new Date(r.next_execution_at).toISOString() : null,
    })),
  };
}

import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import type {
  CatalogoFinalizacaoClaim,
  CatalogoFinalizacaoDecisao,
  CatalogoFinalizacaoResposta,
  CatalogoFinalizacaoStore,
} from "./catalogoMatMedUploadFinalizacao";

const ID_RE = /^[a-f0-9]{48}$/;
const HASH_RE = /^[a-f0-9]{64}$/;
const MAX_JSON_BYTES = 60_000;
const MAX_INT = 2_147_483_647;
const CODIGO_PRE_IMPORT = "CATALOGO_FINALIZACAO_FALHOU_ANTES_IMPORTACAO";

type ClaimDuravel = CatalogoFinalizacaoClaim & { metadataJson: string; partsJson: string };
type Executor = { execute(query: SQL): Promise<unknown> };
type Registro = {
  session_id: string;
  user_id: number;
  estabelecimento_id: number | null;
  manifest_hash: string;
  execution_id: string;
  metadata_json: string;
  parts_json: string;
  estado: "processando" | "terminal" | "incerto";
  expires_at: number;
  started_at: number;
  finished_at: number | null;
  response_status: number | null;
  response_json: string | null;
  response_hash: string | null;
  updated_at: number;
};

export interface CatalogoFinalizacaoDbStore extends CatalogoFinalizacaoStore {
  /** Somente metadados do ator; a rota DEVE revalidar ownership e permissões atuais. */
  obterMetadadosPersistidos(sessionId: string, userId: number): Promise<string | null>;
  /** Recebe exatamente o tx do writer. Não abre transação/COMMIT nem obtém outro DB. */
  concluirEmTransacao(tx: any, claim: CatalogoFinalizacaoClaim, resposta: CatalogoFinalizacaoResposta): Promise<void>;
}

function falha(codigo: string, status = 409): Error {
  // Não anexar cause, SQL, parâmetros, nomes de arquivo, tokens ou erros do driver.
  return Object.assign(new Error("Finalização persistente não confirmada. Não repita a importação; solicite reconciliação administrativa."), {
    status, code: codigo, retryable: false, reconciliationRequired: true,
  });
}

async function sanitizado<T>(operacao: () => Promise<T>): Promise<T> {
  try { return await operacao(); }
  catch (error) {
    if (error instanceof Error && String((error as { code?: unknown }).code).startsWith("CATALOGO_FINALIZACAO_")) {
      // Recriar também os erros internos, nunca repassar objetos de uma dependência.
      const code = (error as Error & { code: string }).code;
      const permitidos = new Set([
        "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA", "CATALOGO_FINALIZACAO_CAS_REJEITADO",
        "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA", "CATALOGO_FINALIZACAO_SUCESSO_EXIGE_TRANSACAO",
        "CATALOGO_FINALIZACAO_ERRO_EXIGE_PRE_IMPORTACAO", "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL",
      ]);
      if (permitidos.has(code)) return Promise.reject(falha(code, code.endsWith("ENTRADA_INVALIDA") ? 400 : code.endsWith("INDISPONIVEL") ? 503 : 409));
    }
    throw falha("CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL", 503);
  }
}

function exigir(condicao: unknown, codigo = "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA"): asserts condicao {
  if (!condicao) throw falha(codigo, codigo.endsWith("ENTRADA_INVALIDA") ? 400 : 409);
}

function id(value: unknown): value is string {
  return typeof value === "string" && value.length === 48 && ID_RE.test(value);
}
function inteiroPositivo(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= MAX_INT;
}
function timestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function hash(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 && HASH_RE.test(value);
}
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function objeto(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function lerJson(value: unknown, codigo = "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA"): any {
  exigir(typeof value === "string" && Buffer.byteLength(value, "utf8") <= MAX_JSON_BYTES, codigo);
  try { return JSON.parse(value); } catch { throw falha(codigo); }
}

/** Mantém o manifesto canônico da rota: sem normalizar bytes de meta/partes. */
function validarConteudo(claim: ClaimDuravel, codigo = "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA"): void {
  const m = lerJson(claim.metadataJson, codigo);
  const parts = lerJson(claim.partsJson, codigo);
  exigir(objeto(m) && m.version === 1 && m.sessionId === claim.sessionId &&
    m.userId === claim.userId && m.estabelecimentoId === claim.estabelecimentoId &&
    m.expiresAt === claim.expiresAt, codigo);
  exigir(Number.isSafeInteger(m.totalChunks) && m.totalChunks > 0 && Array.isArray(parts) &&
    parts.length === m.totalChunks, codigo);
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    exigir(objeto(part) && part.index === index && hash(part.sha256) &&
      Object.keys(part).length === 2, codigo);
  }
  const manifesto = JSON.stringify([
    m.version, m.sessionId, m.userId, m.userName,
    m.estabelecimentoId, m.fonte, m.uf, m.aliquotaIcms,
    m.edicao, m.vigenciaInicio, m.vigenciaFim,
    m.tipoItemPadrao ?? null, m.nomeArquivo, m.tamanhoBytes,
    m.chunkSize, m.totalChunks, m.expiresAt, parts,
  ]);
  exigir(sha256(manifesto) === claim.manifestHash, codigo);
}

function validarClaim(claim: CatalogoFinalizacaoClaim): ClaimDuravel {
  exigir(objeto(claim) && id(claim.sessionId) && id(claim.executionId) && inteiroPositivo(claim.userId) &&
    (claim.estabelecimentoId === null || inteiroPositivo(claim.estabelecimentoId)) &&
    hash(claim.manifestHash) && timestamp(claim.now) && timestamp(claim.expiresAt));
  // Optional no contrato para compatibilidade com fakes antigos, obrigatório neste adapter.
  const completo = claim as ClaimDuravel;
  validarConteudo(completo);
  return { ...completo };
}

function numeroDb(value: unknown, nullable = false): number | null {
  if (nullable && value === null) return null;
  if (typeof value === "string") {
    exigir(/^(0|[1-9][0-9]*)$/.test(value) && String(Number(value)) === value,
      "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
    value = Number(value);
  }
  exigir(timestamp(value), "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
  return value;
}

function validarRegistro(raw: unknown): Registro {
  const codigo = "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA";
  exigir(objeto(raw), codigo);
  const r: Registro = {
    ...raw,
    user_id: numeroDb(raw.user_id)!,
    estabelecimento_id: numeroDb(raw.estabelecimento_id, true),
    expires_at: numeroDb(raw.expires_at)!, started_at: numeroDb(raw.started_at)!,
    finished_at: numeroDb(raw.finished_at, true), updated_at: numeroDb(raw.updated_at)!,
    response_status: numeroDb(raw.response_status, true),
  } as Registro;
  exigir(id(r.session_id) && id(r.execution_id) && inteiroPositivo(r.user_id) &&
    (r.estabelecimento_id === null || inteiroPositivo(r.estabelecimento_id)) && hash(r.manifest_hash) &&
    ["processando", "terminal", "incerto"].includes(r.estado) &&
    r.started_at < r.expires_at && r.updated_at >= r.started_at, codigo);
  validarConteudo({
    sessionId: r.session_id, userId: r.user_id, estabelecimentoId: r.estabelecimento_id,
    manifestHash: r.manifest_hash, executionId: r.execution_id,
    metadataJson: r.metadata_json, partsJson: r.parts_json, expiresAt: r.expires_at, now: r.started_at,
  }, codigo);
  if (r.estado === "terminal") {
    exigir(r.finished_at !== null && r.finished_at >= r.started_at && r.updated_at >= r.finished_at, codigo);
    respostaPersistida(r);
  } else {
    exigir(r.finished_at === null && r.response_status === null && r.response_json === null && r.response_hash === null, codigo);
  }
  return r;
}

function mesmaIdentidade(r: Registro, c: ClaimDuravel): boolean {
  return r.session_id === c.sessionId && r.user_id === c.userId &&
    r.estabelecimento_id === c.estabelecimentoId && r.manifest_hash === c.manifestHash &&
    r.metadata_json === c.metadataJson && r.parts_json === c.partsJson && r.expires_at === c.expiresAt;
}

function exigirExecutor(tx: any): asserts tx is Executor {
  exigir(tx && typeof tx.execute === "function", "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL");
}
function linhas(result: unknown): unknown[] {
  exigir(Array.isArray(result) && Array.isArray(result[0]), "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
  return result[0];
}
function confirmarAfetados(result: unknown): void {
  const header = Array.isArray(result) ? result[0] : result;
  exigir(objeto(header) && header.affectedRows === 1, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
}

const colunas = sql`session_id, user_id, estabelecimento_id, manifest_hash, execution_id,
  metadata_json, parts_json, estado, expires_at, started_at, finished_at,
  response_status, response_json, response_hash, updated_at`;

async function selecionar(tx: Executor, sessionId: string): Promise<Registro | null> {
  const rows = linhas(await tx.execute(sql`SELECT ${colunas} FROM catalogo_upload_finalizacoes
    WHERE BINARY session_id = ${sessionId} FOR UPDATE`));
  exigir(rows.length <= 1, "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
  return rows.length ? validarRegistro(rows[0]) : null;
}

function identidadeCas(c: ClaimDuravel): SQL {
  return sql`BINARY session_id = ${c.sessionId} AND user_id = ${c.userId}
    AND estabelecimento_id <=> ${c.estabelecimentoId} AND BINARY manifest_hash = ${c.manifestHash}
    AND BINARY execution_id = ${c.executionId} AND BINARY metadata_json = ${c.metadataJson}
    AND BINARY parts_json = ${c.partsJson} AND expires_at = ${c.expiresAt}`;
}

// JSON estrito: não aceitar a perda silenciosa de undefined, NaN, Date/toJSON etc.
function validarValorJson(value: unknown, ancestors = new Set<object>(), depth = 0): void {
  exigir(depth <= 100);
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") { exigir(Number.isFinite(value)); return; }
  exigir(typeof value === "object" && value !== null && !ancestors.has(value));
  exigir(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  exigir(Object.getOwnPropertySymbols(value).length === 0);
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) validarValorJson(value[index], ancestors, depth + 1);
  } else {
    for (const entry of Object.values(value)) validarValorJson(entry, ancestors, depth + 1);
  }
  ancestors.delete(value);
}

function serializarResposta(resposta: CatalogoFinalizacaoResposta): { json: string; hash: string; status: number } {
  exigir(objeto(resposta) && Number.isInteger(resposta.status) &&
    (resposta.status === 200 || (resposta.status >= 400 && resposta.status <= 599)) && objeto(resposta.body));
  validarValorJson(resposta);
  if (resposta.status !== 200) exigir(typeof (resposta.body as { error?: unknown }).error === "string");
  // Envelope integral: o hash vincula status E body, e não só o corpo HTTP.
  const json = JSON.stringify({ status: resposta.status, body: resposta.body });
  exigir(Buffer.byteLength(json, "utf8") <= MAX_JSON_BYTES);
  return { json, hash: sha256(json), status: resposta.status };
}
function respostaPersistida(r: Registro): CatalogoFinalizacaoResposta {
  const codigo = "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA";
  exigir(typeof r.response_json === "string" && hash(r.response_hash) && sha256(r.response_json) === r.response_hash, codigo);
  const parsed = lerJson(r.response_json, codigo);
  exigir(objeto(parsed) && parsed.status === r.response_status && objeto(parsed.body) &&
    Object.keys(parsed).length === 2 && Number.isInteger(parsed.status) &&
    (parsed.status === 200 || (parsed.status >= 400 && parsed.status <= 599)), codigo);
  if (parsed.status !== 200) exigir(typeof parsed.body.error === "string", codigo);
  return parsed as CatalogoFinalizacaoResposta;
}

async function concluirNoExecutor(
  tx: Executor, c: ClaimDuravel, resposta: CatalogoFinalizacaoResposta, dentroTxCatalogo: boolean,
): Promise<void> {
  const serialized = serializarResposta(resposta);
  const r = await selecionar(tx, c.sessionId);
  exigir(r && mesmaIdentidade(r, c) && r.execution_id === c.executionId, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
  if (r.estado === "terminal") {
    exigir(r.response_status === serialized.status && r.response_json === serialized.json && r.response_hash === serialized.hash,
      "CATALOGO_FINALIZACAO_CAS_REJEITADO");
    return;
  }
  // Incerto só pode ser reconciliado administrativamente, nunca por este adapter.
  exigir(r.estado === "processando" && c.now >= r.started_at, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
  if (!dentroTxCatalogo) {
    exigir(serialized.status !== 200, "CATALOGO_FINALIZACAO_SUCESSO_EXIGE_TRANSACAO");
    exigir((resposta.body as { code?: unknown }).code === CODIGO_PRE_IMPORT,
      "CATALOGO_FINALIZACAO_ERRO_EXIGE_PRE_IMPORTACAO");
  }
  confirmarAfetados(await tx.execute(sql`UPDATE catalogo_upload_finalizacoes
    SET estado = 'terminal', response_status = ${serialized.status}, response_json = ${serialized.json},
      response_hash = ${serialized.hash}, finished_at = ${c.now}, updated_at = ${c.now}
    WHERE ${identidadeCas(c)} AND estado = 'processando'`));
  const confirmado = await selecionar(tx, c.sessionId);
  exigir(confirmado && mesmaIdentidade(confirmado, c) && confirmado.execution_id === c.executionId &&
    confirmado.estado === "terminal" && confirmado.response_status === serialized.status &&
    confirmado.response_json === serialized.json && confirmado.response_hash === serialized.hash &&
    confirmado.finished_at === c.now && confirmado.updated_at === c.now, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
}

/**
 * Factory lazy: criar/importar este módulo não carrega DB/env/app/storage.
 * Sem limpeza, leases, takeover ou retry de SQL/COMMIT. A chave session_id PK e a
 * unicidade execution_id do schema devem estar aplicadas antes da ativação.
 * INSERT simples (não ON DUPLICATE): evita confundir foundRows/ACK de no-op com
 * vitória. Uma corrida que causar duplicate/deadlock falha fechado, sem retry.
 */
export function criarFinalizacaoCatalogoDb(
  getDb: () => Promise<any> = async () => (await import("./db")).getDb(),
): CatalogoFinalizacaoDbStore {
  async function banco(): Promise<any> {
    const db = await getDb();
    exigirExecutor(db);
    exigir(typeof (db as any).transaction === "function", "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL");
    return db;
  }
  async function transacao<T>(fn: (tx: Executor) => Promise<T>): Promise<T> {
    const db = await banco();
    return db.transaction(async (tx: any) => { exigirExecutor(tx); return fn(tx); });
  }
  return {
    async assertAvailable() {
      await sanitizado(async () => {
        const db = await banco();
        // Preflight só de leitura: a presença das colunas é necessária, não prova
        // de constraints, produto TiDB ou homologação física multi-instância.
        const rows = linhas(await db.execute(sql`SELECT ${colunas} FROM catalogo_upload_finalizacoes WHERE 1 = 0`));
        exigir(rows.length === 0, "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
      });
    },
    async adquirir(claim) {
      return sanitizado(async () => {
        const c = validarClaim(claim);
        return transacao<CatalogoFinalizacaoDecisao>(async tx => {
          const existente = await selecionar(tx, c.sessionId);
          if (existente) {
            if (!mesmaIdentidade(existente, c)) return { estado: "conflito" };
            if (existente.estado === "terminal") return { estado: "replay", resposta: respostaPersistida(existente) };
            return { estado: existente.estado === "incerto" ? "incerto" : "ocupado" };
          }
          if (c.now >= c.expiresAt) return { estado: "expirado" };
          confirmarAfetados(await tx.execute(sql`INSERT INTO catalogo_upload_finalizacoes
            (session_id, user_id, estabelecimento_id, manifest_hash, execution_id, metadata_json, parts_json,
              estado, expires_at, started_at, finished_at, response_status, response_json, response_hash, updated_at)
            VALUES (${c.sessionId}, ${c.userId}, ${c.estabelecimentoId}, ${c.manifestHash}, ${c.executionId},
              ${c.metadataJson}, ${c.partsJson}, 'processando', ${c.expiresAt}, ${c.now}, NULL, NULL, NULL, NULL, ${c.now})`));
          const confirmado = await selecionar(tx, c.sessionId);
          exigir(confirmado && mesmaIdentidade(confirmado, c) && confirmado.execution_id === c.executionId &&
            confirmado.estado === "processando" && confirmado.started_at === c.now && confirmado.updated_at === c.now,
            "CATALOGO_FINALIZACAO_CAS_REJEITADO");
          return { estado: "adquirido" };
        });
      });
    },
    async concluir(claim, resposta) {
      await sanitizado(async () => {
        const c = validarClaim(claim);
        await transacao(tx => concluirNoExecutor(tx, c, resposta, false));
      });
    },
    async concluirEmTransacao(tx, claim, resposta) {
      await sanitizado(async () => {
        exigirExecutor(tx);
        await concluirNoExecutor(tx, validarClaim(claim), resposta, true);
      });
    },
    async marcarIncerta(claim) {
      await sanitizado(async () => {
        const c = validarClaim(claim);
        await transacao(async tx => {
          const r = await selecionar(tx, c.sessionId);
          exigir(r && mesmaIdentidade(r, c) && r.execution_id === c.executionId, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
          if (r.estado === "terminal" || r.estado === "incerto") return;
          exigir(c.now >= r.started_at, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
          confirmarAfetados(await tx.execute(sql`UPDATE catalogo_upload_finalizacoes
            SET estado = 'incerto', updated_at = ${c.now}
            WHERE ${identidadeCas(c)} AND estado = 'processando'`));
          const confirmado = await selecionar(tx, c.sessionId);
          exigir(confirmado && mesmaIdentidade(confirmado, c) && confirmado.execution_id === c.executionId &&
            confirmado.estado === "incerto" && confirmado.updated_at === c.now, "CATALOGO_FINALIZACAO_CAS_REJEITADO");
        });
      });
    },
    async obterMetadadosPersistidos(sessionId, userId) {
      return sanitizado(async () => {
        exigir(id(sessionId) && inteiroPositivo(userId));
        const db = await banco();
        const rows = linhas(await db.execute(sql`SELECT ${colunas} FROM catalogo_upload_finalizacoes
          WHERE BINARY session_id = ${sessionId} AND user_id = ${userId}`));
        exigir(rows.length <= 1, "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
        if (!rows.length) return null;
        const r = validarRegistro(rows[0]);
        exigir(r.session_id === sessionId && r.user_id === userId, "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA");
        return r.metadata_json;
      });
    },
  };
}

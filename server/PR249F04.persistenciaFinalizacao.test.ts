import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CatalogoFinalizacaoClaim, CatalogoFinalizacaoResposta } from "./catalogoMatMedUploadFinalizacao";
import { criarFinalizacaoCatalogoDb } from "./catalogoMatMedUploadFinalizacaoDb";

// Import/factory com DI não podem carregar composição real, segredos ou importer.
vi.mock("./db", () => { throw new Error("PR249F04_DB_REAL_PROIBIDO"); });
vi.mock("./_core/env", () => { throw new Error("PR249F04_ENV_REAL_PROIBIDO"); });
vi.mock("./_core/sdk", () => { throw new Error("PR249F04_SDK_REAL_PROIBIDO"); });
vi.mock("./storage", () => { throw new Error("PR249F04_STORAGE_REAL_PROIBIDO"); });
vi.mock("./catalogoBrasindiceSimproService", () => { throw new Error("PR249F04_IMPORTER_REAL_PROIBIDO"); });

afterEach(() => vi.restoreAllMocks());
const dialect = new MySqlDialect();
const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const resultado: CatalogoFinalizacaoResposta = {
  status: 200,
  body: { inseridos: 1, atualizados: 2, ignorados: 3, totalLidas: 6,
    errosAmostra: [{ linha: 9, motivo: "Diagnóstico sintético" }], totalErros: 1, formatoDetectado: "sintetico" },
};
const erroPreImport: CatalogoFinalizacaoResposta = {
  status: 422, body: { error: "Bloco sintético divergente", code: "CATALOGO_FINALIZACAO_FALHOU_ANTES_IMPORTACAO", retryable: false },
};
type Claim = CatalogoFinalizacaoClaim & { metadataJson: string; partsJson: string };
function fixture(changes: Record<string, unknown> = {}, metaChanges: Record<string, unknown> = {}, partChanges?: any[]): Claim {
  const c = { sessionId: "a".repeat(48), userId: 7, estabelecimentoId: null,
    executionId: "b".repeat(48), expiresAt: 10_000, now: 1_000, ...changes };
  const m = {
    version: 1, sessionId: c.sessionId, userId: c.userId, userName: "Ator sintético",
    estabelecimentoId: c.estabelecimentoId, fonte: "simpro", uf: "BR", aliquotaIcms: null,
    edicao: "F04", vigenciaInicio: "2026-11-01", vigenciaFim: null,
    nomeArquivo: "catalogo.txt", tamanhoBytes: 4, chunkSize: 4, totalChunks: 1,
    expiresAt: c.expiresAt, ...metaChanges,
  };
  const parts = partChanges ?? [{ index: 0, sha256: "c".repeat(64) }];
  const manifestHash = hash(JSON.stringify([
    m.version, m.sessionId, m.userId, m.userName,
    m.estabelecimentoId, m.fonte, m.uf, m.aliquotaIcms,
    m.edicao, m.vigenciaInicio, m.vigenciaFim,
    (m as any).tipoItemPadrao ?? null, m.nomeArquivo, m.tamanhoBytes,
    m.chunkSize, m.totalChunks, m.expiresAt, parts,
  ]));
  return { ...c, manifestHash, metadataJson: JSON.stringify(m), partsJson: JSON.stringify(parts) } as Claim;
}

type Query = { sql: string; params: unknown[]; tx: boolean };
type FakeFaults = {
  lostCommitAck?: boolean;
  insertAck?: number;
  updateAck?: number;
  readback?: (row: any) => any;
  executeFailure?: boolean;
  missingRowsEnvelope?: boolean;
};
/** Não prova locking/TiDB. Serialização e rollback são somente um modelo sintético. */
function bancoSintetico() {
  const rows = new Map<string, any>();
  const queries: Query[] = [];
  const faults: FakeFaults = {};
  const metrics = { commits: 0, rollbacks: 0, insertAttempts: 0, updateAttempts: 0, catalogo: 0 };
  let tail = Promise.resolve();
  function casMatches(r: any, p: unknown[]) {
    return r && r.session_id === p[0] && r.user_id === p[1] && r.estabelecimento_id === p[2] &&
      r.manifest_hash === p[3] && r.execution_id === p[4] && r.metadata_json === p[5] &&
      r.parts_json === p[6] && r.expires_at === p[7] && r.estado === "processando";
  }
  const execute = (inTx: boolean) => vi.fn(async (q: any) => {
    // Drizzle e dialeto reais; nunca sql.raw ou string simulada no adapter.
    expect(q).toHaveProperty("queryChunks");
    const compiled = dialect.sqlToQuery(q);
    const s = compiled.sql.replace(/\s+/g, " ").trim();
    const p = compiled.params;
    queries.push({ sql: s, params: [...p], tx: inTx });
    if (faults.executeFailure) throw new Error("DRIVER_CAUSA_SINTETICA_NAO_PUBLICAR");
    if (s.startsWith("SELECT")) {
      if (faults.missingRowsEnvelope) return { rows: [] };
      if (s.endsWith("WHERE 1 = 0")) return [[], []];
      const r = rows.get(String(p[0]));
      const actorQuery = s.includes("AND user_id = ?");
      const found = r && (!actorQuery || r.user_id === p[1]);
      const copy = found ? structuredClone(r) : null;
      return [copy ? [faults.readback ? faults.readback(copy) : copy] : [], []];
    }
    if (s.startsWith("INSERT INTO catalogo_upload_finalizacoes")) {
      expect(inTx).toBe(true); metrics.insertAttempts++;
      // PK/unique não nulas: o mock modela ambas, sem ON DUPLICATE mutável.
      if (rows.has(String(p[0])) || [...rows.values()].some(r => r.execution_id === p[4])) {
        throw new Error("ER_DUP_ENTRY_SINTETICO");
      }
      rows.set(String(p[0]), {
        session_id: p[0], user_id: p[1], estabelecimento_id: p[2], manifest_hash: p[3], execution_id: p[4],
        metadata_json: p[5], parts_json: p[6], estado: "processando", expires_at: p[7], started_at: p[8],
        finished_at: null, response_status: null, response_json: null, response_hash: null, updated_at: p[9],
      });
      return [{ affectedRows: faults.insertAck ?? 1 }, []];
    }
    if (s.startsWith("UPDATE catalogo_upload_finalizacoes")) {
      expect(inTx).toBe(true); metrics.updateAttempts++;
      expect(s).toContain("BINARY session_id = ? AND user_id = ?");
      expect(s).toContain("estabelecimento_id <=> ? AND BINARY manifest_hash = ?");
      expect(s).toContain("BINARY execution_id = ? AND BINARY metadata_json = ?");
      expect(s).toContain("BINARY parts_json = ? AND expires_at = ? AND estado = 'processando'");
      const terminal = s.includes("SET estado = 'terminal'");
      const offset = terminal ? 5 : 1;
      const r = rows.get(String(p[offset]));
      const matched = casMatches(r, p.slice(offset));
      if (matched) {
        if (terminal) Object.assign(r, { estado: "terminal", response_status: p[0], response_json: p[1],
          response_hash: p[2], finished_at: p[3], updated_at: p[4] });
        else Object.assign(r, { estado: "incerto", updated_at: p[0] });
      }
      return [{ affectedRows: faults.updateAck ?? (matched ? 1 : 0) }, []];
    }
    throw new Error("SQL_INESPERADO_SINTETICO");
  });
  const tx = { execute: execute(true) };
  const db = {
    execute: execute(false),
    transaction: vi.fn(async <T>(fn: (executor: any) => Promise<T>): Promise<T> => {
      const before = tail;
      let release!: () => void;
      tail = new Promise<void>(resolve => { release = resolve; });
      await before;
      const snapshot = structuredClone(rows);
      const catalogoAntes = metrics.catalogo;
      try {
        let out: T;
        try { out = await fn(tx); }
        catch (error) {
          rows.clear(); for (const [key, value] of snapshot) rows.set(key, value);
          metrics.catalogo = catalogoAntes; metrics.rollbacks++; throw error;
        }
        metrics.commits++;
        if (faults.lostCommitAck) throw new Error("ACK_COMMIT_SINTETICO_NAO_PUBLICAR");
        return out;
      } finally { release(); }
    }),
  };
  const getDb = vi.fn(async () => db);
  const store = criarFinalizacaoCatalogoDb(getDb);
  return { db, tx, rows, queries, faults, metrics, getDb, store };
}

async function concluirNaTx(f: ReturnType<typeof bancoSintetico>, claim: Claim, resposta = resultado) {
  await f.db.transaction(async tx => {
    f.metrics.catalogo++;
    await f.store.concluirEmTransacao(tx, claim, resposta);
  });
}

function esperarSanitizado(error: any) {
  expect(error).toMatchObject({ retryable: false, reconciliationRequired: true });
  expect(error.message).not.toMatch(/DRIVER_|ACK_|ER_DUP|catalogo\.txt|Ator sintético/);
  expect(error).not.toHaveProperty("cause");
}

describe("PR249 F04 — persistência finalização (SQL real, DB/tx sintéticos; sem prova física)", () => {
  it("import/factory default são lazy e assertAvailable é somente preflight de leitura", async () => {
    expect(() => criarFinalizacaoCatalogoDb()).not.toThrow();
    const f = bancoSintetico();
    expect(f.getDb).not.toHaveBeenCalled();
    await f.store.assertAvailable();
    expect(f.queries).toHaveLength(1);
    expect(f.queries[0].sql).toContain("FROM catalogo_upload_finalizacoes WHERE 1 = 0");
    expect(f.db.transaction).not.toHaveBeenCalled();
    expect(f.metrics.insertAttempts).toBe(0);
  });

  it("um vencedor confirmado; duplicata inclusive mesmo token nunca readquire nem troca identidade", async () => {
    const f = bancoSintetico(); const c = fixture();
    expect(await f.store.adquirir(c)).toEqual({ estado: "adquirido" });
    const original = structuredClone(f.rows.get(c.sessionId));
    expect(await f.store.adquirir(c)).toEqual({ estado: "ocupado" });
    expect(await f.store.adquirir({ ...c, executionId: "d".repeat(48) })).toEqual({ estado: "ocupado" });
    expect(f.rows.get(c.sessionId)).toEqual(original);
    expect(f.metrics.insertAttempts).toBe(1);
    expect(f.queries.filter(q => q.sql.includes("FOR UPDATE")).length).toBeGreaterThanOrEqual(4);
  });

  it("duas factories independentes no mesmo fake DB deixam somente um vencedor/importer", async () => {
    const f = bancoSintetico(); const c = fixture();
    const other = criarFinalizacaoCatalogoDb(async () => f.db);
    const importer = vi.fn(async () => {});
    const decisions = await Promise.all([
      f.store.adquirir(c), other.adquirir({ ...c, executionId: "d".repeat(48) }),
    ]);
    for (const decision of decisions) if (decision.estado === "adquirido") await importer();
    expect(decisions.map(d => d.estado).sort()).toEqual(["adquirido", "ocupado"]);
    expect(importer).toHaveBeenCalledTimes(1); expect(f.rows.size).toBe(1);
  });

  it("expire limita somente aquisição nova; processando/incerto não têm takeover após TTL", async () => {
    const f = bancoSintetico(); const c = fixture();
    expect(await f.store.adquirir({ ...c, now: c.expiresAt })).toEqual({ estado: "expirado" });
    expect(f.rows.size).toBe(0);
    expect(await f.store.adquirir(c)).toEqual({ estado: "adquirido" });
    expect(await f.store.adquirir({ ...c, now: c.expiresAt + 1 })).toEqual({ estado: "ocupado" });
    await f.store.marcarIncerta({ ...c, now: c.expiresAt + 1 });
    expect(await f.store.adquirir({ ...c, executionId: "d".repeat(48), now: c.expiresAt + 2 })).toEqual({ estado: "incerto" });
    expect(f.metrics.insertAttempts).toBe(1);
  });

  it("replay devolve status/body integrais após TTL sem obter metadados do storage/importer", async () => {
    const f = bancoSintetico(); const c = fixture();
    await f.store.adquirir(c); await concluirNaTx(f, c);
    expect(await f.store.adquirir({ ...c, executionId: "d".repeat(48), now: c.expiresAt + 1 })).toEqual({ estado: "replay", resposta: resultado });
    expect(f.metrics.catalogo).toBe(1); expect(f.metrics.insertAttempts).toBe(1);
    const r = f.rows.get(c.sessionId);
    expect(r.response_json).toBe(JSON.stringify(resultado));
    expect(r.response_hash).toBe(hash(r.response_json));
    expect(r.finished_at).toBe(c.now);
  });

  it.each(["ator", "escopo", "manifesto", "metadados", "partes"])("reenvio com %s divergente é conflito e CAS não altera estado", async kind => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    const changed = kind === "ator" ? fixture({ userId: 8 })
      : kind === "escopo" ? fixture({ estabelecimentoId: 9 })
      : kind === "manifesto" ? fixture({}, { edicao: "F04-OUTRA" })
      : kind === "metadados" ? { ...c, metadataJson: `${c.metadataJson} ` }
      : { ...c, partsJson: `${c.partsJson} ` };
    const snapshot = structuredClone(f.rows.get(c.sessionId));
    expect(await f.store.adquirir(changed)).toEqual({ estado: "conflito" });
    await expect(concluirNaTx(f, changed)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    await expect(f.store.marcarIncerta(changed)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.get(c.sessionId)).toEqual(snapshot); expect(f.metrics.catalogo).toBe(0);
  });

  it("token errado/colisão unique de execução nunca vence nem conclui outra sessão", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    const wrong = { ...c, executionId: "d".repeat(48) };
    await expect(f.store.concluir(wrong, erroPreImport)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    await expect(concluirNaTx(f, wrong)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    await expect(f.store.marcarIncerta(wrong)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    await expect(f.store.adquirir(fixture({ sessionId: "e".repeat(48) }))).rejects.toMatchObject({ retryable: false });
    expect(f.rows.size).toBe(1); expect(f.rows.get(c.sessionId).estado).toBe("processando");
  });

  it("200 fora da tx é recusado; erro pré-import terminal é replay-safe; outro erro foraTx é recusado", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    await expect(f.store.concluir(c, resultado)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_SUCESSO_EXIGE_TRANSACAO" });
    await expect(f.store.concluir(c, { status: 500, body: { error: "Falha sintética depois do writer" } })).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_ERRO_EXIGE_PRE_IMPORTACAO" });
    expect(f.rows.get(c.sessionId).estado).toBe("processando");
    await f.store.concluir(c, erroPreImport);
    expect(await f.store.adquirir({ ...c, now: c.expiresAt + 1 })).toEqual({ estado: "replay", resposta: erroPreImport });
    expect(f.metrics.catalogo).toBe(0);
  });

  it("concluirEmTransacao usa somente SAME tx, sem getDb/nova transaction; rollback elimina catálogo e terminal juntos", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    f.getDb.mockClear(); f.db.transaction.mockClear();
    await f.db.transaction(async tx => {
      f.metrics.catalogo++;
      await f.store.concluirEmTransacao(tx, c, resultado);
    });
    expect(f.getDb).not.toHaveBeenCalled(); expect(f.db.transaction).toHaveBeenCalledTimes(1);
    expect(f.rows.get(c.sessionId).estado).toBe("terminal");
    expect(f.queries.filter(q => q.sql.startsWith("UPDATE")).every(q => q.tx)).toBe(true);

    const rollback = bancoSintetico(); await rollback.store.adquirir(c);
    await expect(rollback.db.transaction(async tx => {
      rollback.metrics.catalogo++;
      await rollback.store.concluirEmTransacao(tx, c, resultado);
      throw new Error("ROLLBACK_SINTETICO");
    })).rejects.toThrow("ROLLBACK_SINTETICO");
    expect(rollback.metrics.catalogo).toBe(0);
    expect(rollback.rows.get(c.sessionId).estado).toBe("processando");
  });

  it("terminal permite confirmação exata dentro/foraTx e nunca muda por divergência ou marcarIncerta", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c); await concluirNaTx(f, c);
    const snapshot = structuredClone(f.rows.get(c.sessionId));
    await f.store.concluir({ ...c, now: c.expiresAt + 1 }, resultado);
    await f.db.transaction(tx => f.store.concluirEmTransacao(tx, c, resultado));
    await f.store.marcarIncerta({ ...c, now: c.expiresAt + 2 });
    await expect(f.store.concluir(c, erroPreImport)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    await expect(f.db.transaction(tx => f.store.concluirEmTransacao(tx, c, { ...resultado, body: { ...(resultado.body as any), inseridos: 99 } }))).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.get(c.sessionId)).toEqual(snapshot); expect(f.metrics.updateAttempts).toBe(1);
  });

  it("ACK de claim perdido falha fechado sem retry; outro claim continua ocupado e importer não começa", async () => {
    const f = bancoSintetico(); const c = fixture(); f.faults.lostCommitAck = true;
    const importer = vi.fn();
    try {
      const d = await f.store.adquirir(c);
      if (d.estado === "adquirido") importer();
      throw new Error("ESPERAVA_ACK_INCERTO");
    } catch (error) { esperarSanitizado(error); }
    expect(importer).not.toHaveBeenCalled(); expect(f.metrics.insertAttempts).toBe(1);
    expect(f.rows.get(c.sessionId).estado).toBe("processando");
    f.faults.lostCommitAck = false;
    const restarted = criarFinalizacaoCatalogoDb(async () => f.db);
    expect(await restarted.adquirir({ ...c, executionId: "d".repeat(48) })).toEqual({ estado: "ocupado" });
  });

  it("ACK terminal/COMMIT perdido preserva resultado e marcarIncerta jamais apaga terminal", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    f.faults.lostCommitAck = true;
    await expect(concluirNaTx(f, c)).rejects.toThrow("ACK_COMMIT_SINTETICO_NAO_PUBLICAR");
    f.faults.lostCommitAck = false;
    const snapshot = structuredClone(f.rows.get(c.sessionId));
    await f.store.marcarIncerta(c);
    expect(f.rows.get(c.sessionId)).toEqual(snapshot);
    expect(await f.store.adquirir(c)).toEqual({ estado: "replay", resposta: resultado });
    expect(f.metrics.catalogo).toBe(1);
  });

  it("ACK perdido de concluir pré-import é sanitizado e preserva terminal para replay", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    f.faults.lostCommitAck = true;
    try {
      await f.store.concluir(c, erroPreImport);
      throw new Error("ESPERAVA_ACK_INCERTO");
    } catch (error) { esperarSanitizado(error); }
    expect(f.rows.get(c.sessionId).estado).toBe("terminal");
    f.faults.lostCommitAck = false;
    await f.store.marcarIncerta(c);
    expect(await f.store.adquirir(c)).toEqual({ estado: "replay", resposta: erroPreImport });
    expect(f.metrics.updateAttempts).toBe(1); expect(f.metrics.catalogo).toBe(0);
  });

  it.each([0, 2, -1])("CAS affectedRows=%s não confirma terminal e reverte tx sintética do catálogo", async ack => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c); f.faults.updateAck = ack;
    await expect(concluirNaTx(f, c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.get(c.sessionId).estado).toBe("processando"); expect(f.metrics.catalogo).toBe(0);
    expect(f.metrics.updateAttempts).toBe(1);
  });

  it("readback pós-claim divergente nunca retorna adquirido; affectedRows de insert é obrigatório", async () => {
    const f = bancoSintetico(); const c = fixture();
    f.faults.readback = r => ({ ...r, execution_id: "e".repeat(48) });
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.size).toBe(0);
    delete f.faults.readback; f.faults.insertAck = 0;
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.size).toBe(0);
  });

  it("readback terminal divergente reverte writer; incerto também exige affectedRows e readback", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    f.faults.readback = r => r.estado === "terminal" ? { ...r, execution_id: "d".repeat(48) } : r;
    await expect(concluirNaTx(f, c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.metrics.catalogo).toBe(0); expect(f.rows.get(c.sessionId).estado).toBe("processando");
    delete f.faults.readback; f.faults.updateAck = 0;
    await expect(f.store.marcarIncerta(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    delete f.faults.updateAck;
    f.faults.readback = r => r.estado === "incerto" ? { ...r, estado: "processando" } : r;
    await expect(f.store.marcarIncerta(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    delete f.faults.readback; await f.store.marcarIncerta(c);
    await f.store.marcarIncerta(c);
    await expect(concluirNaTx(f, c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_CAS_REJEITADO" });
    expect(f.rows.get(c.sessionId).estado).toBe("incerto");
  });

  it.each(["json", "hash", "status", "metadados", "parts", "finishedAt"])("corrupção persistida de %s falha fechado e não reexecuta", async field => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c); await concluirNaTx(f, c);
    const r = f.rows.get(c.sessionId);
    if (field === "json") r.response_json = "{";
    if (field === "hash") r.response_hash = "0".repeat(64);
    if (field === "status") r.response_status = 201;
    if (field === "metadados") r.metadata_json = "{}";
    if (field === "parts") r.parts_json = "[]";
    if (field === "finishedAt") r.finished_at = null;
    const snapshot = structuredClone(r);
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
    await expect(f.store.marcarIncerta(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
    expect(f.rows.get(c.sessionId)).toEqual(snapshot); expect(f.metrics.catalogo).toBe(1);
  });

  it("metadados persistidos filtram ator e sessionId, validam JSON/identidade e não aplicam TTL", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    expect(await f.store.obterMetadadosPersistidos(c.sessionId, 7)).toBe(c.metadataJson);
    expect(await f.store.obterMetadadosPersistidos(c.sessionId, 8)).toBeNull();
    expect(await f.store.obterMetadadosPersistidos("e".repeat(48), 7)).toBeNull();
    expect(f.queries.at(-1)?.params).toEqual(["e".repeat(48), 7]);
    f.faults.readback = r => ({ ...r, metadata_json: "{" });
    await expect(f.store.obterMetadadosPersistidos(c.sessionId, 7)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
    f.faults.readback = r => ({ ...r, session_id: "e".repeat(48) });
    await expect(f.store.obterMetadadosPersistidos(c.sessionId, 7)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
  });

  it("bigint ms retornado como string decimal é validado e convertido sem perder precisão", async () => {
    const f = bancoSintetico(); const c = fixture(); await f.store.adquirir(c);
    f.faults.readback = r => ({ ...r, expires_at: String(r.expires_at), started_at: String(r.started_at), updated_at: String(r.updated_at) });
    expect(await f.store.adquirir(c)).toEqual({ estado: "ocupado" });
    f.faults.readback = r => ({ ...r, expires_at: "9007199254740993" });
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
  });

  it.each([
    { sessionId: "x".repeat(48) }, { executionId: "a".repeat(47) }, { userId: 0 }, { userId: 2_147_483_648 },
    { sessionId: `${"a".repeat(48)}\n` }, { executionId: `${"a".repeat(48)}\n` },
    { estabelecimentoId: -1 }, { now: NaN }, { now: -1 }, { now: 1.5 }, { expiresAt: Number.MAX_SAFE_INTEGER + 1 },
    { manifestHash: "A".repeat(64) }, { manifestHash: "f".repeat(64) },
    { manifestHash: `${"a".repeat(64)}\n` },
    { metadataJson: undefined }, { partsJson: undefined }, { metadataJson: "{" },
    { metadataJson: " ".repeat(60_001) }, { partsJson: " ".repeat(60_001) },
  ])("entrada inválida %j não chega ao DB", async change => {
    const f = bancoSintetico(); const c = { ...fixture(), ...change } as Claim;
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA" });
    expect(f.getDb).not.toHaveBeenCalled(); expect(f.rows.size).toBe(0);
  });

  it("limite de JSON é em bytes UTF-8, inclui resposta e não trunca nem transforma o resultado", async () => {
    const f = bancoSintetico(); const c = fixture({}, { observacao: "é".repeat(30_000) });
    expect(c.metadataJson.length).toBeLessThan(60_000);
    await expect(f.store.adquirir(c)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA" });
    const valid = fixture(); await f.store.adquirir(valid);
    const oversized = { status: 422, body: { error: "é".repeat(30_000) } };
    await expect(f.db.transaction(tx => f.store.concluirEmTransacao(tx, valid, oversized))).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA" });
    for (const body of [{ error: "sintético", extra: undefined }, { error: "sintético", n: NaN }, { error: "sintético", date: new Date(0) }]) {
      await expect(f.db.transaction(tx => f.store.concluirEmTransacao(tx, valid, { status: 422, body }))).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_ENTRADA_INVALIDA" });
    }
    expect(f.rows.get(valid.sessionId).estado).toBe("processando");
  });

  it("SQL mantém metadados/resultado sensíveis apenas em bind params, nunca concatena/escapa manualmente", async () => {
    const f = bancoSintetico(); const marker = "SINTETICO_'\\_SQL_--";
    const c = fixture({}, { nomeArquivo: marker });
    await f.store.adquirir(c);
    const response = { status: 422, body: { error: marker, code: "CATALOGO_FINALIZACAO_FALHOU_ANTES_IMPORTACAO" } };
    await f.store.concluir(c, response);
    for (const q of f.queries) {
      expect(q.sql).not.toContain(marker); expect(q.sql).not.toContain(c.sessionId);
      expect(q.sql).not.toContain(c.manifestHash); expect(q.sql).not.toMatch(/DELETE|TRUNCATE|CREATE|ALTER|DROP/);
    }
    expect(f.queries.some(q => q.params.includes(c.metadataJson))).toBe(true);
    expect(f.queries.some(q => q.params.includes(JSON.stringify(response)))).toBe(true);
  });

  it("falha driver/malformed ACK é sanitizada sem cause, sem retry ou fallback", async () => {
    const f = bancoSintetico(); const c = fixture(); f.faults.executeFailure = true;
    try { await f.store.adquirir(c); throw new Error("ESPERAVA_FALHA"); } catch (error) { esperarSanitizado(error); }
    expect(f.queries).toHaveLength(1); expect(f.metrics.insertAttempts).toBe(0);
    f.faults.executeFailure = false; f.faults.missingRowsEnvelope = true;
    await expect(f.store.assertAvailable()).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_INTEGRIDADE_INVALIDA" });
    const unavailable = criarFinalizacaoCatalogoDb(async () => null);
    await expect(unavailable.assertAvailable()).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL" });
    await expect(f.store.concluirEmTransacao(null, c, resultado)).rejects.toMatchObject({ code: "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL" });
  });
});

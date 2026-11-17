import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getRawPool: vi.fn(),
  classificarXmlHonorarios: vi.fn(),
  rotearEnvioXmlParaContextoMedico: vi.fn(),
  processarArquivoHospitalarDeLote: vi.fn(),
  syncContaConvenioFromFaturamentoTiss: vi.fn(),
  lerXmlImportacaoProtegido: vi.fn(),
  consultarContexto: vi.fn(),
  executarComparacaoESalvar: vi.fn(),
  unexpectedSql: [] as string[],
}));

vi.mock("./db", () => ({ getRawPool: mocks.getRawPool }));
vi.mock("./contaHonorariosClassificador", () => ({
  classificarXmlHonorarios: mocks.classificarXmlHonorarios,
}));
vi.mock("./importacaoAutomaticaContextoMedico", () => ({
  rotearEnvioXmlParaContextoMedico: mocks.rotearEnvioXmlParaContextoMedico,
}));
vi.mock("./fileProcessor", () => ({
  processarArquivoHospitalarDeLote: mocks.processarArquivoHospitalarDeLote,
}));
vi.mock("./syncContaConvenio", () => ({
  syncContaConvenioFromFaturamentoTiss:
    mocks.syncContaConvenioFromFaturamentoTiss,
}));
vi.mock("./xmlImportacaoLoteVault", () => ({
  lerXmlImportacaoProtegido: mocks.lerXmlImportacaoProtegido,
}));
vi.mock("./contaContextoMedicoDrizzle", () => ({
  criarServicoContaContextoMedicoParaUsuario: () => ({
    consultar: mocks.consultarContexto,
  }),
}));
vi.mock("./services/comparadorPadroes", () => ({
  executarComparacaoESalvar: mocks.executarComparacaoESalvar,
}));

import {
  dispararProcessamentoLoteXml,
  drenarFilaLotesXmlImportacao,
} from "./xmlImportacaoLoteWorker";

function sha256(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex");
}

type BatchFixture = {
  loteId: number;
  estabelecimentoId: number;
  convenioId: number;
  tentativas: number;
  estado?: string;
  erroCodigo?: string | null;
  itens: Array<{
    id: number;
    arquivoId: number;
    storageKey: string;
    xml: Buffer;
  }>;
};

function makeFakePool(queuedBatches: BatchFixture[], options: {
  barrier?: "zero" | "ack-perdido" | "readback-ausente";
  finalize?: "zero" | "ack-perdido";
  touchZero?: boolean;
  loseLeaseBeforeComparison?: boolean;
} = {}) {
  const executedSqls: Array<{ sql: string; params: unknown[] }> = [];
  const queriedSqls: Array<{ sql: string; params: unknown[] }> = [];
  const events: string[] = [];
  let batches = queuedBatches.map(batch => ({
    ...batch, estado: batch.estado ?? "enfileirado", erroCodigo: batch.erroCodigo ?? null,
    claimToken: null as string | null, fase: "recibir", retryScheduled: false,
    itens: batch.itens.map(item => ({ ...item, estado: "recebido", tipo: "pendente", fase: "receber", erroCodigo: null as string | null, status: "pendente", totalItens: 0 })),
  }));
  type Batch = (typeof batches)[number];
  let snapshot: typeof batches | null = null;
  const barrierReadback = new Set<number>();
  let leaseAlive = true;
  const quarantined = (batch: Batch) => ["LOTE_FASE_INCONCLUSIVA", "LOTE_PUBLICACAO_ACK_INCERTO"].includes(batch.erroCodigo ?? "");
  const eligible = (batch: Batch) => !quarantined(batch) && !batch.retryScheduled &&
    (batch.estado === "enfileirado" || (batch.estado === "processando" && !leaseAlive));
  const alive = (batch: Batch | undefined, token: unknown): batch is Batch => Boolean(
    batch && batch.estado === "processando" && batch.claimToken === token && leaseAlive
  );
  const get = (id: unknown) => batches.find(batch => batch.loteId === id);
  const rows = (value: unknown[]) => [value, []];
  const header = (affectedRows: number) => [{ fieldCount: 0, affectedRows, insertId: 0, info: "", serverStatus: 2, warningStatus: 0, changedRows: affectedRows }, []];
  const unknownSql = (sql: string): never => {
    mocks.unexpectedSql.push(sql);
    throw new Error(`SQL não modelado: ${sql}`);
  };
  const requireQuarantineExclusion = (sql: string) => {
    expect(sql).toContain("NOT IN ('LOTE_FASE_INCONCLUSIVA','LOTE_PUBLICACAO_ACK_INCERTO')");
  };
  const assertPublicationMarked = (id: unknown) => {
    const batch = get(id);
    expect(batch?.erroCodigo).toBe("LOTE_FASE_INCONCLUSIVA");
    expect(barrierReadback.has(Number(id))).toBe(true);
    expect(snapshot).toBeNull(); // Barreira confirmada fora de transação de writer.
  };

  const handleQuery = async (sql: string, params: unknown[] = []) => {
    queriedSqls.push({ sql, params });
    if (sql.includes("LIMIT 1 FOR UPDATE") && sql.includes("FROM xml_importacao_lotes")) {
      expect(snapshot).not.toBeNull();
      requireQuarantineExclusion(sql);
      const next = batches.find(eligible);
      return rows(next ? [{ id: next.loteId, estabelecimento_id: next.estabelecimentoId, convenio_id: next.convenioId, tentativas: next.tentativas }] : []);
    }
    if (sql.includes("ORDER BY ordem FOR UPDATE")) {
      expect(snapshot).not.toBeNull();
      return rows((get(params[0])?.itens ?? []).map(item => ({
        id: item.id, arquivo_id: item.arquivoId, storage_key: item.storageKey,
        sha256: sha256(item.xml), tamanho_bytes: item.xml.length, tipo_classificado: item.tipo, estado: item.estado,
      })));
    }
    if (sql.includes("COUNT(*) total") && sql.includes("FROM xml_importacao_itens WHERE lote_id=?")) {
      const itens = get(params[0])?.itens ?? [];
      return rows([{ total: itens.length, hospitalares: itens.filter(i => i.tipo === "hospitalar").length,
        honorarios: itens.filter(i => i.tipo === "honorarios").length,
        bloqueados: itens.filter(i => i.estado === "bloqueado").length, erros: itens.filter(i => i.estado === "erro").length }]);
    }
    if (sql.includes("SELECT id, erro_codigo FROM xml_importacao_lotes")) {
      return rows(batches.filter(batch => batch.estado === "processando" && quarantined(batch)).map(batch => ({ id: batch.loteId, erro_codigo: batch.erroCodigo })).slice(0, 1));
    }
    if (sql.includes("erro_codigo=? LIMIT 1")) {
      const batch = get(params[0]);
      const found = alive(batch, params[1]) && batch.estabelecimentoId === params[2] && batch.convenioId === params[3] && batch.erroCodigo === params[4];
      if (!found || options.barrier === "readback-ausente") return rows([]);
      barrierReadback.add(batch.loteId);
      events.push(`barrier-readback:${batch.loteId}`);
      return rows([{ id: batch.loteId }]);
    }
    if (sql.includes("FROM contas_convenio_resumo")) {
      if (options.loseLeaseBeforeComparison) {
        leaseAlive = false;
        return rows([{ numeroConta: "QA-1001", arquivoHospitalId: 201, convenioId: 7 }, { numeroConta: "QA-1002", arquivoHospitalId: 201, convenioId: 7 }]);
      }
      return rows([]);
    }
    if (sql.includes("SELECT id FROM xml_importacao_lotes") && sql.includes("claim_token=?") && sql.includes("lease_expires_at > NOW()")) {
      const batch = get(params[0]);
      return rows(alive(batch, params[1]) ? [{ id: batch.loteId }] : []);
    }
    if (sql.includes("SELECT id FROM xml_importacao_lotes") && sql.includes("proxima_tentativa_em")) {
      requireQuarantineExclusion(sql);
      return rows(batches.filter(eligible).map(batch => ({ id: batch.loteId })).slice(0, 1));
    }
    return unknownSql(sql);
  };

  const handleExecute = async (sql: string, params: unknown[] = []) => {
    executedSqls.push({ sql, params });
    if (sql.includes("SET estado='processando', claim_token=?")) {
      expect(snapshot).not.toBeNull();
      requireQuarantineExclusion(sql);
      const batch = get(params[3]);
      if (!batch || !eligible(batch)) return header(0);
      batch.estado = "processando"; batch.claimToken = String(params[0]); batch.tentativas++;
      return header(1);
    }
    if (sql.includes("SET erro_codigo=?, erro_resumo=?")) {
      expect(snapshot).toBeNull();
      requireQuarantineExclusion(sql);
      const batch = get(params[2]);
      if (!alive(batch, params[3]) || batch.estabelecimentoId !== params[4] || batch.convenioId !== params[5] || quarantined(batch) || options.barrier === "zero") return header(0);
      batch.erroCodigo = String(params[0]); events.push(`barrier:${batch.loteId}`);
      if (options.barrier === "ack-perdido") throw new Error("SYNTHETIC_BARRIER_ACK_LOST");
      return header(1);
    }
    if (sql.includes("SET fase=?, heartbeat_em=NOW()")) {
      const batch = get(params[2]);
      if (!alive(batch, params[3])) return header(0);
      batch.fase = String(params[0]);
      return header(options.touchZero ? 0 : 1);
    }
    if (sql.includes("SET estado=?, fase='finalizar', total_hospitalares=?")) {
      const batch = get(params[5]);
      if (!alive(batch, params[6]) || batch.estabelecimentoId !== params[7] || batch.convenioId !== params[8] || batch.erroCodigo !== "LOTE_FASE_INCONCLUSIVA" || options.finalize === "zero") return header(0);
      batch.estado = String(params[0]); batch.erroCodigo = null; batch.claimToken = null;
      events.push(`finalize:${batch.loteId}`);
      if (options.finalize === "ack-perdido") throw new Error("SYNTHETIC_FINALIZE_ACK_LOST");
      return header(1);
    }
    if (sql.includes("UPDATE xml_importacao_itens SET")) {
      const batch = get(params.at(-4));
      const item = batch?.itens.find(i => i.id === params.at(-3));
      if (!item || !alive(batch, params.at(-1))) return header(0);
      const fields = sql.split(" SET ")[1].split("processado_em=")[0];
      let idx = 0;
      for (const match of fields.matchAll(/(estado|fase|tipo_classificado|erro_codigo|erro_resumo|total_itens|total_guias)=\?/g)) {
        const value = params[idx++];
        if (match[1] === "estado") item.estado = String(value);
        if (match[1] === "fase") item.fase = String(value);
        if (match[1] === "tipo_classificado") item.tipo = String(value);
        if (match[1] === "erro_codigo") item.erroCodigo = value === null ? null : String(value);
        if (match[1] === "total_itens") item.totalItens = Number(value);
      }
      return header(1);
    }
    if (sql.includes("SET estado=?, fase=?, erro_codigo=?")) {
      requireQuarantineExclusion(sql);
      const batch = get(params[8]);
      if (!alive(batch, params[9]) || quarantined(batch)) return header(0);
      batch.estado = String(params[0]); batch.erroCodigo = String(params[2]); batch.retryScheduled = !params[4]; batch.claimToken = null;
      return header(1);
    }
    if (sql.includes("SET i.estado='erro', i.fase='finalizar'")) {
      requireQuarantineExclusion(sql);
      const batch = get(params[0]);
      if (!alive(batch, params[1]) || quarantined(batch)) return header(0);
      const pending = batch.itens.filter(i => !["erro", "bloqueado", "concluido"].includes(i.estado));
      pending.forEach(i => { i.estado = "erro"; i.erroCodigo = "LOTE_TENTATIVAS_ESGOTADAS"; });
      return header(pending.length);
    }
    if (sql.includes("UPDATE arquivos a")) {
      const batch = get(params[0]);
      const token = sql.includes("SET a.progresso=?") ? params[2] : params.at(-1);
      if (!alive(batch, token)) return header(0);
      if (sql.includes("SET a.status='pendente'") || sql.includes("SET a.status='erro'")) {
        requireQuarantineExclusion(sql);
        if (quarantined(batch)) return header(0);
        batch.itens.forEach(i => { i.status = sql.includes("SET a.status='erro'") ? "erro" : "pendente"; });
      } else if (sql.includes("SET a.status='processando'")) {
        assertPublicationMarked(batch.loteId);
        batch.itens.filter(i => !["erro", "bloqueado", "concluido"].includes(i.estado)).forEach(i => { i.status = "processando"; });
      } else if (sql.includes("SET a.status=?")) {
        const item = batch.itens.find(i => i.arquivoId === params.at(-2));
        if (!item) return header(0);
        item.status = String(params[1]);
      } else if (!sql.includes("SET a.progresso=?")) return unknownSql(sql);
      return header(1);
    }
    return unknownSql(sql);
  };

  const connection = {
    beginTransaction: vi.fn(async () => {
      if (snapshot) throw new Error("Transação já aberta");
      snapshot = batches.map(batch => ({ ...batch, itens: batch.itens.map(item => ({ ...item })) }));
    }),
    commit: vi.fn(async () => {
      if (!snapshot) throw new Error("Commit sem transação");
      snapshot = null;
    }),
    rollback: vi.fn(async () => {
      if (snapshot) batches = snapshot;
      snapshot = null;
    }),
    release: vi.fn(),
    query: vi.fn(handleQuery),
    execute: vi.fn(handleExecute),
  };

  const pool = {
    getConnection: vi.fn(async () => connection),
    query: vi.fn(handleQuery),
    execute: vi.fn(handleExecute),
    setLeaseAlive(alive: boolean) {
      leaseAlive = alive;
    },
    get batches() { return batches; },
    events,
    assertPublicationMarked,
    executedSqls,
    queriedSqls,
    connection,
  };

  mocks.processarArquivoHospitalarDeLote.mockImplementation(async input => {
    assertPublicationMarked(input.loteClaim.id);
    events.push(`writer:${input.loteClaim.id}`);
    return { totalItens: 12 };
  });
  mocks.syncContaConvenioFromFaturamentoTiss.mockImplementation(async input => {
    assertPublicationMarked(input.loteClaim.id);
    events.push(`materializar:${input.loteClaim.id}`);
    return { success: true, totalItens: 12, totalContas: 1 };
  });
  return pool;
}

describe("xmlImportacaoLoteWorker — drenagem, cache, status e lease SQL", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.unexpectedSql.length = 0;
    mocks.classificarXmlHonorarios.mockReturnValue({ tipo: "nao_honorarios" });
    mocks.processarArquivoHospitalarDeLote.mockResolvedValue({ totalItens: 12 });
    mocks.syncContaConvenioFromFaturamentoTiss.mockResolvedValue({
      success: true,
      totalItens: 12,
      totalContas: 1,
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    expect(mocks.unexpectedSql).toEqual([]);
  });

  it("drena múltiplos lotes em sequência, marca processando, usa DATE_ADD no SQL e lê cada XML apenas 1 vez", async () => {
    const xml1 = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const xml2 = Buffer.from("<mensagemTISS><guia>2</guia></mensagemTISS>");
    const xml3 = Buffer.from("<mensagemTISS><guia>3</guia></mensagemTISS>");

    const pool = makeFakePool([
      {
        loteId: 10,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [
          { id: 101, arquivoId: 201, storageKey: "k1", xml: xml1 },
          { id: 102, arquivoId: 202, storageKey: "k2", xml: xml2 },
        ],
      },
      {
        loteId: 11,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [{ id: 103, arquivoId: 203, storageKey: "k3", xml: xml3 }],
      },
    ]);
    mocks.getRawPool.mockResolvedValue(pool);
    const byKey = new Map([
      ["k1", xml1],
      ["k2", xml2],
      ["k3", xml3],
    ]);
    mocks.lerXmlImportacaoProtegido.mockImplementation(
      async (_scope: unknown, key: string) => byKey.get(key)!
    );

    const res = await drenarFilaLotesXmlImportacao();

    expect(res).toEqual({ processados: 2, pendenteContinuacao: false, estado: "concluido", categoria: null });
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledTimes(3);
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledTimes(2);
    expect(pool.batches.map(batch => [batch.estado, batch.erroCodigo, batch.itens.map(i => [i.estado, i.status])])).toEqual([
      ["concluido", null, [["concluido", "processado"], ["concluido", "processado"]]],
      ["concluido", null, [["concluido", "processado"]]],
    ]);
    for (const id of [10, 11]) {
      expect(pool.events.indexOf(`barrier:${id}`)).toBeLessThan(pool.events.indexOf(`barrier-readback:${id}`));
      expect(pool.events.indexOf(`barrier-readback:${id}`)).toBeLessThan(pool.events.indexOf(`writer:${id}`));
      expect(pool.events.indexOf(`materializar:${id}`)).toBeLessThan(pool.events.indexOf(`finalize:${id}`));
    }
    // Apenas 3 leituras do vault (1 por XML, reaproveitando cache em memória na fase 2)
    expect(mocks.lerXmlImportacaoProtegido).toHaveBeenCalledTimes(3);

    // Lease gravado exclusivamente com DATE_ADD(NOW(), INTERVAL ? SECOND), nunca JS Date
    const claimExecs = pool.executedSqls.filter(c =>
      c.sql.includes("SET estado='processando'")
    );
    expect(claimExecs).toHaveLength(2);
    for (const call of claimExecs) {
      expect(call.sql).toContain("DATE_ADD(NOW(), INTERVAL ? SECOND)");
      expect(call.params.some(p => p instanceof Date)).toBe(false);
    }

    // Marca arquivos como processando logo no início do lote e processado com totalItens no final
    const markProcessing = pool.executedSqls.filter(c =>
      c.sql.includes("SET a.status='processando'")
    );
    expect(markProcessing).toHaveLength(2);

    const markProcessed = pool.executedSqls.filter(c =>
      c.sql.includes("SET a.status=?, a.progresso=100, a.itensProcessados=?, a.totalItens=?")
    );
    expect(markProcessed).toHaveLength(3);
    expect(markProcessed[0].params.slice(0, 4)).toEqual([10, "processado", 12, 12]);
  });

  it("não gera falso LOTE_LEASE_PERDIDO quando UPDATE retorna affectedRows=0 mas lease continua ativo", async () => {
    const xml1 = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const pool = makeFakePool([
      {
        loteId: 20,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml: xml1 }],
      },
    ], { touchZero: true });
    pool.setLeaseAlive(true);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml1);

    const res = await drenarFilaLotesXmlImportacao();
    expect(pool.connection.execute.mock.calls.length).toBeGreaterThan(2);
    expect(res).toEqual({ processados: 1, pendenteContinuacao: false, estado: "concluido", categoria: null });
    expect(pool.queriedSqls.filter(c => c.sql.includes("claim_token=? AND estado='processando'"))).not.toHaveLength(0);
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(pool.batches[0].estado).toBe("concluido");
  });

  it("mantém quarentena após efeito hospitalar quando materialização falha, sem reset pendente nem retry automático", async () => {
    const xml1 = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const pool = makeFakePool([
      {
        loteId: 30,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml: xml1 }],
      },
    ]);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml1);
    mocks.syncContaConvenioFromFaturamentoTiss.mockRejectedValueOnce(
      new Error("DB_TEMP_ERROR")
    );

    const res = await drenarFilaLotesXmlImportacao();
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_FASE_INCONCLUSIVA" });

    const resetPendente = pool.executedSqls.find(c =>
      c.sql.includes("SET a.status='pendente', a.progresso=0")
    );
    expect(resetPendente).toBeUndefined();

    const reschedule = pool.executedSqls.find(c =>
      c.sql.includes("DATE_ADD(NOW(), INTERVAL ? MINUTE)")
    );
    expect(reschedule).toBeUndefined();
    expect(pool.batches[0].estado).toBe("processando");
    expect(pool.batches[0].erroCodigo).toBe("LOTE_FASE_INCONCLUSIVA");
    expect(pool.batches[0].itens[0].estado).toBe("hospitalar_persistido");
    expect(pool.batches[0].itens[0].status).toBe("processando");
    expect(pool.batches[0].claimToken).toEqual(expect.any(String));
    await expect(drenarFilaLotesXmlImportacao()).resolves.toEqual({ processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_FASE_INCONCLUSIVA" });
    expect(mocks.lerXmlImportacaoProtegido).toHaveBeenCalledOnce();
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledOnce();
    expect(mocks.rotearEnvioXmlParaContextoMedico).not.toHaveBeenCalled();
    expect(mocks.executarComparacaoESalvar).not.toHaveBeenCalled();
  });

  it("dispararProcessamentoLoteXml aciona a rota HTTP interna com o segredo configurado", async () => {
    const secret = "f".repeat(64);
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    vi.stubEnv("PORT", "4123");
    vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", "true");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    dispararProcessamentoLoteXml();
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:4123/api/internal/xml-importacoes/processar");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ secret });
  });

  it("interrompe comparador imediatamente ao perder lease (LOTE_LEASE_PERDIDO) sem seguir para demais contas", async () => {
    const xml1 = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const pool = makeFakePool([
      {
        loteId: 40,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml: xml1 }],
      },
    ], { loseLeaseBeforeComparison: true });
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml1);

    const res = await drenarFilaLotesXmlImportacao();
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_LEASE_PERDIDO" });
    expect(pool.queriedSqls.some(c => c.sql.includes("FROM contas_convenio_resumo"))).toBe(true);
    expect(pool.queriedSqls.some(c => c.sql.includes("claim_token=? AND estado='processando'"))).toBe(true);
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledOnce();
    expect(pool.batches[0].erroCodigo).toBe("LOTE_FASE_INCONCLUSIVA");
    expect(mocks.consultarContexto).not.toHaveBeenCalled();
    expect(mocks.executarComparacaoESalvar).not.toHaveBeenCalled();
  });

  it("encerra lote com tentativas >= 3 como erro definitivo sem re-executar importacao", async () => {
    const xml1 = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const pool = makeFakePool([
      {
        loteId: 50,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 3,
        itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml: xml1 }],
      },
    ]);
    mocks.getRawPool.mockResolvedValue(pool);

    const res = await drenarFilaLotesXmlImportacao();
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false, estado: "concluido", categoria: null });
    expect(mocks.lerXmlImportacaoProtegido).not.toHaveBeenCalled();
    expect(mocks.processarArquivoHospitalarDeLote).not.toHaveBeenCalled();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).not.toHaveBeenCalled();
    expect(pool.batches[0].estado).toBe("concluido_com_erros");
    expect(pool.batches[0].itens[0].estado).toBe("erro");
    expect(pool.batches[0].itens[0].status).toBe("erro");
    const erroFinal = pool.executedSqls.find(
      (c) =>
        c.sql.includes("UPDATE xml_importacao_lotes") &&
        c.params[0] === "concluido_com_erros" &&
        c.params[2] === "LOTE_TENTATIVAS_ESGOTADAS"
    );
    expect(erroFinal).toBeDefined();
  });

  it("respeita AbortSignal ja abortado interrompendo o loop de drenagem antes de reivindicar lotes", async () => {
    const ac = new AbortController();
    ac.abort();
    const pool = makeFakePool([
      {
        loteId: 60,
        estabelecimentoId: 3,
        convenioId: 7,
        tentativas: 0,
        itens: [],
      },
    ]);
    mocks.getRawPool.mockResolvedValue(pool);

    const res = await drenarFilaLotesXmlImportacao({ signal: ac.signal });
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false, estado: "interrompido", categoria: "LOTE_PROCESSAMENTO_CANCELADO" });
    expect(mocks.getRawPool).not.toHaveBeenCalled();
    expect(pool.connection.beginTransaction).not.toHaveBeenCalled();
  });

  it.each(["zero", "ack-perdido", "readback-ausente"] as const)("barreira %s impede qualquer writer e nunca é convertida em sucesso", async barrier => {
    const xml = Buffer.from("<synthetic/>");
    const pool = makeFakePool([{ loteId: 70, estabelecimentoId: 3, convenioId: 7, tentativas: 0,
      itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml }] }], { barrier });
    mocks.getRawPool.mockResolvedValue(pool);
    await expect(drenarFilaLotesXmlImportacao()).resolves.toEqual({
      processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_BARREIRA_NAO_CONFIRMADA",
    });
    expect(mocks.lerXmlImportacaoProtegido).not.toHaveBeenCalled();
    expect(mocks.processarArquivoHospitalarDeLote).not.toHaveBeenCalled();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).not.toHaveBeenCalled();
    expect(mocks.rotearEnvioXmlParaContextoMedico).not.toHaveBeenCalled();
    expect(mocks.executarComparacaoESalvar).not.toHaveBeenCalled();
    expect(pool.executedSqls.some(c => c.sql.includes("SET a.status='pendente'") || c.sql.includes("DATE_ADD(NOW(), INTERVAL ? MINUTE)"))).toBe(false);
    expect(pool.batches[0].erroCodigo).toBe(barrier === "zero" ? null : "LOTE_FASE_INCONCLUSIVA");
    expect(pool.batches[0].itens[0].status).toBe("pendente");
  });

  it.each(["zero", "ack-perdido"] as const)("finalize %s não anuncia sucesso nem repete writers após efeitos", async finalize => {
    const xml = Buffer.from("<synthetic/>");
    const pool = makeFakePool([{ loteId: 80, estabelecimentoId: 3, convenioId: 7, tentativas: 0,
      itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml }] }], { finalize });
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);
    await expect(drenarFilaLotesXmlImportacao()).resolves.toEqual({
      processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_PUBLICACAO_ACK_INCERTO",
    });
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledOnce();
    expect(pool.batches[0].itens[0].status).toBe("processado");
    expect(pool.batches[0].estado).toBe(finalize === "zero" ? "processando" : "concluido");
    expect(pool.batches[0].erroCodigo).toBe(finalize === "zero" ? "LOTE_FASE_INCONCLUSIVA" : null);
    const expected = finalize === "zero"
      ? { processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_FASE_INCONCLUSIVA" }
      : { processados: 0, pendenteContinuacao: false, estado: "concluido", categoria: null };
    await expect(drenarFilaLotesXmlImportacao()).resolves.toEqual(expected);
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledOnce();
    expect(pool.executedSqls.some(c => c.sql.includes("SET a.status='pendente'"))).toBe(false);
  });

  it.each(["LOTE_FASE_INCONCLUSIVA", "LOTE_PUBLICACAO_ACK_INCERTO"])("não reivindica lote em quarentena %s mesmo com lease expirado", async erroCodigo => {
    const pool = makeFakePool([{ loteId: 90, estabelecimentoId: 3, convenioId: 7, tentativas: 1,
      estado: "processando", erroCodigo, itens: [] }]);
    pool.setLeaseAlive(false);
    mocks.getRawPool.mockResolvedValue(pool);
    await expect(drenarFilaLotesXmlImportacao()).resolves.toEqual({
      processados: 0, pendenteContinuacao: false, estado: "quarentena", categoria: "LOTE_FASE_INCONCLUSIVA",
    });
    expect(pool.executedSqls).toEqual([]);
    expect(mocks.lerXmlImportacaoProtegido).not.toHaveBeenCalled();
    expect(mocks.processarArquivoHospitalarDeLote).not.toHaveBeenCalled();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).not.toHaveBeenCalled();
    expect(pool.batches[0].tentativas).toBe(1);
    expect(pool.batches[0].erroCodigo).toBe(erroCodigo);
  });

  it("rollback do claim desfaz token/incremento e recuperação bem-sucedida deve devolver estado concluido sem categoria antiga", async () => {
    const xml = Buffer.from("<synthetic/>");
    const pool = makeFakePool([{ loteId: 100, estabelecimentoId: 3, convenioId: 7, tentativas: 0,
      itens: [{ id: 101, arquivoId: 201, storageKey: "k1", xml }] }]);
    const query = pool.connection.query;
    let failed = false;
    pool.connection.query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("ORDER BY ordem FOR UPDATE") && !failed) {
        failed = true;
        throw new Error("SYNTHETIC_READ_ITEMS_FAILED");
      }
      return query(sql, params);
    });
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);
    const result = await drenarFilaLotesXmlImportacao();
    expect(pool.connection.rollback).toHaveBeenCalledOnce();
    expect(pool.executedSqls.filter(c => c.sql.includes("SET estado='processando', claim_token=?"))).toHaveLength(2);
    expect(pool.batches[0].tentativas).toBe(1);
    expect(pool.batches[0].estado).toBe("concluido");
    expect(pool.batches[0].erroCodigo).toBeNull();
    expect(pool.batches[0].itens[0].status).toBe("processado");
    expect(mocks.processarArquivoHospitalarDeLote).toHaveBeenCalledOnce();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).toHaveBeenCalledOnce();
    // Defeito de produto preservado: o catch de aquisição deixa estado/categoria
    // antigos mesmo após o retry concluir todos os efeitos e o ACK final.
    expect(result).toEqual({ processados: 1, pendenteContinuacao: false, estado: "concluido", categoria: null });
  });
});

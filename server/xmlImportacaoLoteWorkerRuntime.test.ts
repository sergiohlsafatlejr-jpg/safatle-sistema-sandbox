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

function makeFakePool(queuedBatches: Array<{
  loteId: number;
  estabelecimentoId: number;
  convenioId: number;
  tentativas: number;
  itens: Array<{
    id: number;
    arquivoId: number;
    storageKey: string;
    xml: Buffer;
  }>;
}>) {
  const executedSqls: Array<{ sql: string; params: unknown[] }> = [];
  const queriedSqls: Array<{ sql: string; params: unknown[] }> = [];
  let currentLote: (typeof queuedBatches)[number] | null = null;
  let leaseAlive = true;

  const handleQuery = async (sql: string, params: unknown[] = []) => {
    queriedSqls.push({ sql, params });
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("FOR UPDATE")) {
      const next = queuedBatches.shift() ?? null;
      currentLote = next;
      if (!next) return [[]];
      return [
        [
          {
            id: next.loteId,
            estabelecimento_id: next.estabelecimentoId,
            convenio_id: next.convenioId,
            tentativas: next.tentativas,
          },
        ],
      ];
    }
    if (sql.includes("FROM xml_importacao_itens WHERE lote_id=?")) {
      return [
        (currentLote?.itens ?? []).map(item => ({
          id: item.id,
          arquivo_id: item.arquivoId,
          storage_key: item.storageKey,
          sha256: sha256(item.xml),
          tamanho_bytes: item.xml.length,
          tipo_classificado: "pendente",
          estado: "recebido",
        })),
      ];
    }
    if (sql.includes("FROM xml_importacao_itens WHERE lote_id=?") === false && sql.includes("COUNT(*) total")) {
      return [
        [
          {
            total: currentLote?.itens.length ?? 0,
            hospitalares: currentLote?.itens.length ?? 0,
            honorarios: 0,
            bloqueados: 0,
            erros: 0,
          },
        ],
      ];
    }
    if (sql.includes("FROM contas_convenio_resumo")) {
      return [[]];
    }
    if (sql.includes("lease_expires_at > NOW()")) {
      return [leaseAlive ? [{ id: 1 }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("LIMIT 1")) {
      return [queuedBatches.length > 0 ? [{ id: queuedBatches[0].loteId }] : []];
    }
    return [[]];
  };

  let affectedRowsOverride: number | null = null;
  const handleExecute = async (sql: string, params: unknown[] = []) => {
    executedSqls.push({ sql, params });
    const affected = affectedRowsOverride ?? 1;
    affectedRowsOverride = null;
    return [{ affectedRows: affected }];
  };

  const connection = {
    beginTransaction: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    rollback: vi.fn(async () => undefined),
    release: vi.fn(),
    query: vi.fn(handleQuery),
    execute: vi.fn(handleExecute),
  };

  const pool = {
    getConnection: vi.fn(async () => connection),
    query: vi.fn(handleQuery),
    execute: vi.fn(handleExecute),
    setNextAffectedRows(n: number) {
      affectedRowsOverride = n;
    },
    setLeaseAlive(alive: boolean) {
      leaseAlive = alive;
    },
    executedSqls,
    queriedSqls,
    connection,
  };

  return pool;
}

describe("xmlImportacaoLoteWorker — drenagem, cache, status e lease SQL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

    expect(res).toEqual({ processados: 2, pendenteContinuacao: false });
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
    ]);
    // Simular affectedRows=0 no próximo UPDATE (ex: claimNext usa execute, então injetar no touch)
    const origExecute = pool.connection.execute;
    let callCount = 0;
    pool.connection.execute = vi.fn(async (sql: string, params?: unknown[]) => {
      callCount++;
      if (sql.includes("SET fase=?, heartbeat_em=NOW()")) {
        return [{ affectedRows: 0 }];
      }
      return origExecute(sql, params);
    });
    pool.setLeaseAlive(true);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml1);

    const res = await drenarFilaLotesXmlImportacao();
    expect(callCount).toBeGreaterThan(2);
    expect(res).toEqual({ processados: 1, pendenteContinuacao: false });
  });

  it("reseta arquivos não falhos para pendente e reagenda com DATE_ADD em erro recuperável", async () => {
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
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false });

    const resetPendente = pool.executedSqls.find(c =>
      c.sql.includes("SET a.status='pendente', a.progresso=0")
    );
    expect(resetPendente).toBeDefined();

    const reschedule = pool.executedSqls.find(c =>
      c.sql.includes("DATE_ADD(NOW(), INTERVAL ? MINUTE)")
    );
    expect(reschedule).toBeDefined();
    expect(reschedule!.params[0]).toBe("enfileirado");
    expect(reschedule!.params.some(p => p instanceof Date)).toBe(false);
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
    ]);
    const origQuery = pool.connection.query;
    let leaseCheckCount = 0;
    pool.connection.query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("FROM contas_convenio_resumo")) {
        return [[{ contaId: 1001 }, { contaId: 1002 }]];
      }
      if (sql.includes("lease_expires_at > NOW()")) {
        leaseCheckCount++;
        return leaseCheckCount >= 2 ? [[]] : [[{ id: 1 }]];
      }
      return origQuery(sql, params);
    });
    pool.connection.execute = vi.fn(async (sql: string, params?: unknown[]) => {
      pool.executedSqls.push({ sql, params: params ?? [] });
      if (sql.includes("SET fase=?, heartbeat_em=NOW()") && params?.[0] === "comparando") {
        return [{ affectedRows: 0 }];
      }
      return [{ affectedRows: 1 }];
    });
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml1);

    const res = await drenarFilaLotesXmlImportacao();
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false });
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
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false });
    expect(mocks.lerXmlImportacaoProtegido).not.toHaveBeenCalled();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).not.toHaveBeenCalled();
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
    expect(res).toEqual({ processados: 0, pendenteContinuacao: false });
    expect(pool.connection.beginTransaction).not.toHaveBeenCalled();
  });
});

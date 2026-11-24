import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import express from "express";
import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GLOSA_MANUAL_NO_ORIGINAL_MESSAGE,
  GLOSA_MANUAL_ORIGIN_LABEL,
  isGlosaManualOriginName,
} from "../shared/glosaManualOrigin";

const mocks = vi.hoisted(() => ({
  getRawPool: vi.fn(),
  lerXmlImportacaoProtegido: vi.fn(),
  processarArquivoHospitalarDeLote: vi.fn(),
  syncContaConvenioFromFaturamentoTiss: vi.fn(),
  rotearEnvioXmlParaContextoMedico: vi.fn(),
  consultarContexto: vi.fn(),
  executarComparacaoESalvar: vi.fn(),
  getArquivoById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  consultarAcoesPublicasLoteXmlPorArquivos: vi.fn(),
  resolverEscopoRetomadaLoteXmlPorArquivo: vi.fn(),
  assertInternalProcessingReady: vi.fn(),
  dispatchInternalFileProcessing: vi.fn(),
}));

vi.mock("./db", () => ({
  getRawPool: mocks.getRawPool,
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
  verificarAcessoModulo: vi.fn(),
}));
vi.mock("./xmlImportacaoLoteVault", () => ({
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
  armazenamentoXmlImportacaoPronto: () => true,
  classificarFalhaArmazenamentoXmlImportacao: () => "STORAGE_WRITE_FAILED",
  salvarXmlImportacaoProtegido: vi.fn(),
  lerXmlImportacaoProtegido: mocks.lerXmlImportacaoProtegido,
}));
vi.mock("./fileProcessor", () => ({
  processarArquivoHospitalarDeLote: mocks.processarArquivoHospitalarDeLote,
}));
vi.mock("./syncContaConvenio", () => ({
  syncContaConvenioFromFaturamentoTiss: mocks.syncContaConvenioFromFaturamentoTiss,
}));
vi.mock("./importacaoAutomaticaContextoMedico", () => ({
  rotearEnvioXmlParaContextoMedico: mocks.rotearEnvioXmlParaContextoMedico,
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
  consultarAcoesPublicasLoteXmlPorArquivos,
  mapearAcaoPublicaLoteXml,
} from "./xmlImportacaoLoteService";
import {
  dispararProcessamentoLoteXml,
  drenarFilaLotesXmlImportacao,
  initializeXmlImportacaoLoteWorker,
  shutdownXmlImportacaoLoteWorker,
  xmlDispatchEnabled,
  type EscopoProcessamentoLoteXml,
} from "./xmlImportacaoLoteWorker";
import { xmlImportacaoLoteUploadRouter } from "./xmlImportacaoLoteUpload";

type FakeBatch = {
  loteId: number;
  estabelecimentoId: number;
  convenioId: number;
  estado: string;
  fase: string;
  erroCodigo: string | null;
  tentativas: number;
  claimToken: string | null;
  claimedBy: string | null;
  leaseAtivo: number;
  itens: Array<{
    id: number;
    arquivoId: number;
    storageKey: string;
    sha256: string;
    tamanhoBytes: number;
    tipo: string;
    estado: string;
    status: string;
  }>;
};

function makeMultiBatchPool(batches: FakeBatch[], totalContasResumoPorLote: Record<number, number> = {}) {
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("FOR UPDATE")) {
      const hasEstab = sql.includes("AND estabelecimento_id=?");
      const hasId = sql.includes("AND id=?");
      const filterEstab = hasEstab ? Number(params[0]) : undefined;
      const filterId = hasId ? Number(params[hasEstab ? 1 : 0]) : undefined;
      const found = batches.find(
        (b) =>
          b.estado === "enfileirado" &&
          !b.erroCodigo &&
          (filterEstab === undefined || b.estabelecimentoId === filterEstab) &&
          (filterId === undefined || b.loteId === filterId)
      );
      return [
        found
          ? [
              {
                id: found.loteId,
                estabelecimento_id: found.estabelecimentoId,
                convenio_id: found.convenioId,
                tentativas: found.tentativas,
              },
            ]
          : [],
      ];
    }
    if (sql.includes("FROM xml_importacao_itens i") && sql.includes("INNER JOIN xml_importacao_lotes l")) {
      const estabId = Number(params[0]);
      const arqIds = params.slice(1).map(Number);
      const rows: any[] = [];
      for (const b of batches) {
        if (b.estabelecimentoId !== estabId) continue;
        for (const it of b.itens) {
          if (arqIds.includes(it.arquivoId)) {
            rows.push({
              arquivo_id: it.arquivoId,
              lote_id: b.loteId,
              estabelecimento_id: b.estabelecimentoId,
              estado: b.estado,
              fase: b.fase,
              erro_codigo: b.erroCodigo,
              claim_token: b.claimToken,
              claimed_by: b.claimedBy,
              lease_ativo: b.leaseAtivo,
            });
          }
        }
      }
      return [rows];
    }
    if (sql.includes("FROM xml_importacao_itens WHERE lote_id=?")) {
      const lid = Number(params[0]);
      const b = batches.find((x) => x.loteId === lid);
      return [
        (b?.itens ?? []).map((it) => ({
          id: it.id,
          arquivo_id: it.arquivoId,
          storage_key: it.storageKey,
          sha256: it.sha256,
          tamanho_bytes: it.tamanhoBytes,
          tipo_classificado: it.tipo,
          estado: it.estado,
        })),
      ];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("erro_codigo=?")) {
      const lid = Number(params[0]);
      const b = batches.find((x) => x.loteId === lid);
      return [b && b.erroCodigo === params[4] ? [{ id: b.loteId }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("claim_token=?")) {
      const lid = Number(params[0]);
      const b = batches.find((x) => x.loteId === lid);
      return [b && b.estado === "processando" ? [{ id: b.loteId }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("erro_codigo IN")) {
      const hasEstab = sql.includes("AND estabelecimento_id=?");
      const hasId = sql.includes("AND id=?");
      const filterEstab = hasEstab ? Number(params[0]) : undefined;
      const filterId = hasId ? Number(params[hasEstab ? 1 : 0]) : undefined;
      const q = batches.find(
        (b) =>
          b.estado === "processando" &&
          ["LOTE_FASE_INCONCLUSIVA", "LOTE_PUBLICACAO_ACK_INCERTO"].includes(String(b.erroCodigo)) &&
          (filterEstab === undefined || b.estabelecimentoId === filterEstab) &&
          (filterId === undefined || b.loteId === filterId)
      );
      return [q ? [{ id: q.loteId, erro_codigo: q.erroCodigo }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("LIMIT 1")) {
      const hasEstab = sql.includes("AND estabelecimento_id=?");
      const hasId = sql.includes("AND id=?");
      const filterEstab = hasEstab ? Number(params[0]) : undefined;
      const filterId = hasId ? Number(params[hasEstab ? 1 : 0]) : undefined;
      const pend = batches.find(
        (b) =>
          b.estado === "enfileirado" &&
          !b.erroCodigo &&
          (filterEstab === undefined || b.estabelecimentoId === filterEstab) &&
          (filterId === undefined || b.loteId === filterId)
      );
      return [pend ? [{ id: pend.loteId }] : []];
    }
    if (sql.includes("COUNT(*) total")) {
      return [
        [
          {
            total: 1,
            hospitalares: 1,
            honorarios: 0,
            bloqueados: 0,
            erros: 0,
          },
        ],
      ];
    }
    if (sql.includes("FROM contas_convenio_resumo")) {
      const estabId = Number(params[0]);
      const b = batches.find((x) => x.estabelecimentoId === estabId);
      const total = (b ? totalContasResumoPorLote[b.loteId] : 0) ?? 0;
      return [
        Array.from({ length: total }, (_, idx) => ({
          numeroConta: `CONTA-${idx + 1}`,
          arquivoHospitalId: b?.itens[0]?.arquivoId ?? 501,
          convenioId: b?.convenioId ?? 7,
          numeroLote: `LOTE-${b?.loteId ?? 401}`,
          competencia: "2026/11",
        })),
      ];
    }
    return [[]];
  });

  const execute = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("SET estado='processando', claim_token=?")) {
      const lid = Number(params[3]);
      const estab = Number(params[4]);
      const b = batches.find((x) => x.loteId === lid && x.estabelecimentoId === estab);
      if (!b) return [{ affectedRows: 0 }];
      b.estado = "processando";
      b.claimToken = String(params[0]);
      b.claimedBy = String(params[1]);
      b.leaseAtivo = 1;
      b.tentativas += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("SET erro_codigo=?, erro_resumo=?")) {
      const lid = Number(params[2]);
      const b = batches.find((x) => x.loteId === lid);
      if (!b) return [{ affectedRows: 0 }];
      b.erroCodigo = String(params[0]);
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("SET fase=?, heartbeat_em=NOW()")) {
      const lid = Number(params[2]);
      const b = batches.find((x) => x.loteId === lid);
      if (b) b.fase = String(params[0]);
      return [{ affectedRows: b ? 1 : 0 }];
    }
    if (sql.includes("SET estado=?, fase='finalizar'")) {
      const lid = Number(params[5]);
      const b = batches.find((x) => x.loteId === lid) ?? batches[0];
      if (b) {
        b.estado = String(params[0]);
        b.fase = "finalizar";
        b.erroCodigo = null;
        b.claimToken = null;
      }
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("UPDATE arquivos a")) {
      return [{ affectedRows: 1 }];
    }
    return [{ affectedRows: 1 }];
  });

  const connection = {
    beginTransaction: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    rollback: vi.fn(async () => undefined),
    release: vi.fn(),
    query,
    execute,
  };

  return {
    batches,
    getConnection: vi.fn(async () => connection),
    query,
    execute,
  };
}

function makeBatch(xml: Buffer, overrides: Partial<FakeBatch> = {}): FakeBatch {
  const sha = createHash("sha256").update(xml).digest("hex");
  return {
    loteId: 401,
    estabelecimentoId: 3,
    convenioId: 7,
    estado: "enfileirado",
    fase: "classificar",
    erroCodigo: null,
    tentativas: 0,
    claimToken: null,
    claimedBy: null,
    leaseAtivo: 0,
    itens: [
      {
        id: 1,
        arquivoId: 501,
        storageKey: "k-501",
        sha256: sha,
        tamanhoBytes: xml.length,
        tipo: "indefinido",
        estado: "recebido",
        status: "pendente",
      },
    ],
    ...overrides,
  };
}

function buildIsolatedArquivosRouter(workerDep: {
  dispararProcessamentoLoteXml: (escopo?: EscopoProcessamentoLoteXml) => void;
  xmlDispatchEnabled: () => boolean;
}) {
  const source = readFileSync(new URL("./routers.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const ast = ts.createSourceFile("routers.ts", source, ts.ScriptTarget.Latest, true);
  function findNode(root: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node {
    let result: ts.Node | undefined;
    function visit(node: ts.Node) {
      if (result) return;
      if (predicate(node)) {
        result = node;
        return;
      }
      ts.forEachChild(node, visit);
    }
    visit(root);
    if (!result) throw new Error("Trecho de produção não encontrado");
    return result;
  }
  const t = initTRPC.context<any>().create();
  const arquivosNode = findNode(
    ast,
    (n) =>
      ts.isPropertyAssignment(n) &&
      n.name.getText(ast) === "arquivos" &&
      n.parent.getText(ast).startsWith("{\n  system:")
  ) as ts.PropertyAssignment;
  const helperCode = [
    "arquivoEhLoteXmlProtegido",
    "exigirArquivoOriginal",
    "obterArquivoAutorizado",
  ]
    .map((name) => findNode(ast, (n) => ts.isFunctionDeclaration(n) && n.name?.text === name).getText(ast))
    .join("\n");

  const js = ts.transpileModule(
    `${helperCode}\nreturn router({ arquivos: ${arquivosNode.initializer.getText(ast)} });`,
    {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }
  ).outputText;

  const deps: Record<string, unknown> = {
    router: t.router,
    protectedProcedure: t.procedure,
    z,
    TRPCError,
    db: {
      getArquivoById: mocks.getArquivoById,
      verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
    },
    getDb: vi.fn(),
    GLOSA_MANUAL_NO_ORIGINAL_MESSAGE,
    GLOSA_MANUAL_ORIGIN_LABEL,
    isGlosaManualOriginName,
    consultarAcoesPublicasLoteXmlPorArquivos: mocks.consultarAcoesPublicasLoteXmlPorArquivos,
    assertInternalProcessingReady: mocks.assertInternalProcessingReady,
    dispatchInternalFileProcessing: mocks.dispatchInternalFileProcessing,
    storagePut: vi.fn(),
    sanitizeFilename: (name: string) => name,
    nanoid: () => "synthetic-id",
    require: (id: string) => {
      if (id === "./xmlImportacaoLoteWorker") return workerDep;
      if (id === "./xmlImportacaoLoteService") {
        return {
          resolverEscopoRetomadaLoteXmlPorArquivo: mocks.resolverEscopoRetomadaLoteXmlPorArquivo,
        };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
  };
  return new Function(...Object.keys(deps), js)(...Object.values(deps));
}

describe("PR #231 — opt-in estrito, isolamento de escopo na retomada e distinção de worker vivo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    initializeXmlImportacaoLoteWorker();
    mocks.processarArquivoHospitalarDeLote.mockResolvedValue({ totalItens: 12 });
    mocks.syncContaConvenioFromFaturamentoTiss.mockResolvedValue({ contasCriadas: 2 });
    mocks.consultarContexto.mockResolvedValue(undefined);
    mocks.executarComparacaoESalvar.mockResolvedValue(undefined);
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    mocks.assertInternalProcessingReady.mockImplementation(() => undefined);
  });

  afterEach(() => {
    shutdownXmlImportacaoLoteWorker();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("F1 (P1): despacho HTTP é estritamente opt-in (=== 'true'); ausência, vazio, FALSE, 0, 1 e TRUE permanecem bloqueados", async () => {
    const secret = "b".repeat(64);
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    vi.stubEnv("PORT", "4321");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    for (const val of [undefined, "", "false", "FALSE", "0", "1", "TRUE", "yes"]) {
      if (val === undefined) {
        delete process.env.XML_IMPORTACAO_HTTP_DISPATCH_ENABLED;
      } else {
        vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", val);
      }
      expect(xmlDispatchEnabled()).toBe(false);
      dispararProcessamentoLoteXml({ estabelecimentoId: 3, loteId: 401 });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();

    vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", "true");
    expect(xmlDispatchEnabled()).toBe(true);
    dispararProcessamentoLoteXml({ estabelecimentoId: 3, loteId: 401 });
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      secret,
      escopo: { estabelecimentoId: 3, loteId: 401 },
    });
  });

  it("F2 (P1): retomada autorizada no estabelecimento A propaga escopo e JAMAIS drena lote pendente do estabelecimento B", async () => {
    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const loteB = makeBatch(xml, {
      loteId: 99,
      estabelecimentoId: 9,
      convenioId: 11,
      itens: [
        {
          id: 991,
          arquivoId: 9901,
          storageKey: "k-9901",
          sha256: createHash("sha256").update(xml).digest("hex"),
          tamanhoBytes: xml.length,
          tipo: "indefinido",
          estado: "recebido",
          status: "pendente",
        },
      ],
    });
    const loteA = makeBatch(xml, { loteId: 401, estabelecimentoId: 3, convenioId: 7 });
    // Lote B vem ANTES na fila; drenagem com escopo A deve ignorar B e processar apenas A
    const pool = makeMultiBatchPool([loteB, loteA]);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    const res = await drenarFilaLotesXmlImportacao({
      maxDurationMs: 5_000,
      escopo: { estabelecimentoId: 3, loteId: 401 },
    });

    expect(res).toEqual({
      processados: 1,
      pendenteContinuacao: false,
      estado: "concluido",
      categoria: null,
    });
    expect(loteA.estado).toBe("concluido");
    // Prova negativa: lote B (estabelecimento 9) permanece intocado
    expect(loteB.estado).toBe("enfileirado");
    expect(loteB.tentativas).toBe(0);
    expect(loteB.claimToken).toBeNull();
  });

  it("F2 (P1): retomarFilaLoteXml repassa estabelecimentoId + loteId exatos e rejeita escopo inválido na rota interna", async () => {
    const disparar = vi.fn();
    let enabled = true;
    const isolated = buildIsolatedArquivosRouter({
      dispararProcessamentoLoteXml: disparar,
      xmlDispatchEnabled: () => enabled,
    });
    const call = () =>
      isolated.createCaller({
        user: { id: 10, role: "user", name: "Operador A" },
      });

    mocks.getArquivoById.mockResolvedValue({
      id: 700,
      nome: "lote_xml_1.xml",
      tipoArquivo: "xml",
      direcao: "enviado",
      estabelecimentoId: 3,
      convenioId: 7,
      s3Key: "xml-importacao-protegido",
      s3Url: "",
      status: "pendente",
    });

    // 1. Lote enfileirado -> dispara worker EXCLUSIVAMENTE com { estabelecimentoId: 3, loteId: 401 }
    mocks.resolverEscopoRetomadaLoteXmlPorArquivo.mockResolvedValue({
      loteId: 401,
      estabelecimentoId: 3,
      acao: "retomar_fila_disponivel",
    });
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).resolves.toMatchObject({
      success: true,
      dispatched: true,
    });
    expect(disparar).toHaveBeenCalledOnce();
    expect(disparar).toHaveBeenCalledWith({ estabelecimentoId: 3, loteId: 401 });

    // 2. Lote em quarentena -> bloqueado com PRECONDITION_FAILED
    disparar.mockClear();
    mocks.resolverEscopoRetomadaLoteXmlPorArquivo.mockResolvedValue({
      loteId: 401,
      estabelecimentoId: 3,
      acao: "reconciliacao_manual_necessaria",
    });
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(disparar).not.toHaveBeenCalled();

    // 3. Lote já em andamento (worker vivo) -> idempotente sem novo disparo
    mocks.resolverEscopoRetomadaLoteXmlPorArquivo.mockResolvedValue({
      loteId: 401,
      estabelecimentoId: 3,
      acao: "processamento_em_andamento",
    });
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).resolves.toMatchObject({
      success: true,
      dispatched: false,
    });
    expect(disparar).not.toHaveBeenCalled();

    // 4. Despacho desativado (opt-in não ativado) -> PRECONDITION_FAILED
    enabled = false;
    mocks.resolverEscopoRetomadaLoteXmlPorArquivo.mockResolvedValue({
      loteId: 401,
      estabelecimentoId: 3,
      acao: "retomar_fila_disponivel",
    });
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(disparar).not.toHaveBeenCalled();
  });

  it("F2 (P1): rota interna propaga escopo validado ao worker e rejeita escopo malformado com 400 (fail-closed)", async () => {
    const secret = "c".repeat(64);
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    const app = express();
    app.use(xmlImportacaoLoteUploadRouter);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const current = app.listen(0, "127.0.0.1", () => resolve(current));
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no port");
    const url = `http://127.0.0.1:${addr.port}`;
    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const loteB = makeBatch(xml, { loteId: 99, estabelecimentoId: 9 });
    const loteA = makeBatch(xml, { loteId: 401, estabelecimentoId: 3 });
    const pool = makeMultiBatchPool([loteB, loteA]);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    try {
      const bad = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, escopo: { estabelecimentoId: -1 } }),
      });
      expect(bad.status).toBe(400);
      expect(loteB.estado).toBe("enfileirado");

      const ok = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret, escopo: { estabelecimentoId: 3, loteId: 401 } }),
      });
      expect(ok.status).toBe(200);
      await expect(ok.json()).resolves.toEqual({
        success: true,
        processados: 1,
        pendenteContinuacao: false,
        estado: "concluido",
        categoria: null,
      });
      expect(loteA.estado).toBe("concluido");
      expect(loteB.estado).toBe("enfileirado");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("F3 (P2): barreira ativa de worker vivo aparece como processamento_em_andamento; após interrupção ou lease expirado vira reconciliacao_manual_necessaria", async () => {
    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const lote = makeBatch(xml, { loteId: 401, estabelecimentoId: 3 });
    const pool = makeMultiBatchPool([lote]);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    let acaoDuranteExecucaoSaudavel: string | undefined;
    mocks.processarArquivoHospitalarDeLote.mockImplementation(async () => {
      // Barreira LOTE_FASE_INCONCLUSIVA já está gravada no banco, mas o worker está vivo e com lease ativo!
      expect(lote.erroCodigo).toBe("LOTE_FASE_INCONCLUSIVA");
      const acoes = await consultarAcoesPublicasLoteXmlPorArquivos({
        arquivoIds: [501],
        estabelecimentoId: 3,
      });
      acaoDuranteExecucaoSaudavel = acoes.get(501);
      return { totalItens: 5 };
    });

    const res = await drenarFilaLotesXmlImportacao({
      maxDurationMs: 5_000,
      escopo: { estabelecimentoId: 3, loteId: 401 },
    });
    expect(res.estado).toBe("concluido");
    expect(acaoDuranteExecucaoSaudavel).toBe("processamento_em_andamento");

    // Agora simula interrupção real (worker saiu sem finalizar, claim não está mais ativo neste processo)
    lote.estado = "processando";
    lote.erroCodigo = "LOTE_FASE_INCONCLUSIVA";
    lote.claimedBy = `portal-${process.pid}`;
    lote.claimToken = "token-interrompido";
    lote.leaseAtivo = 1;
    const acoesAposInterrupcao = await consultarAcoesPublicasLoteXmlPorArquivos({
      arquivoIds: [501],
      estabelecimentoId: 3,
    });
    expect(acoesAposInterrupcao.get(501)).toBe("reconciliacao_manual_necessaria");

    // Lease expirado em outro processo -> reconciliacao_manual_necessaria
    lote.claimedBy = "portal-outro-pid";
    lote.leaseAtivo = 0;
    const acoesLeaseExpirado = await consultarAcoesPublicasLoteXmlPorArquivos({
      arquivoIds: [501],
      estabelecimentoId: 3,
    });
    expect(acoesLeaseExpirado.get(501)).toBe("reconciliacao_manual_necessaria");

    // ACK incerto no finalize -> SEMPRE reconciliacao_manual_necessaria mesmo com lease_ativo=1
    expect(
      mapearAcaoPublicaLoteXml({
        estado: "processando",
        fase: "finalizar",
        erro_codigo: "LOTE_PUBLICACAO_ACK_INCERTO",
        lease_ativo: 1,
        worker_ativo: true,
      })
    ).toBe("reconciliacao_manual_necessaria");

    // Fallback conservador (sem lease_ativo informado) -> reconciliacao_manual_necessaria
    expect(
      mapearAcaoPublicaLoteXml({
        estado: "processando",
        fase: "processar_hospitalares",
        erro_codigo: "LOTE_FASE_INCONCLUSIVA",
      })
    ).toBe("reconciliacao_manual_necessaria");
  });

  it("encerra comparação auxiliar antes da margem de finalize para evitar quarentena em lotes grandes", async () => {
    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const lote = makeBatch(xml, { loteId: 401, estabelecimentoId: 3 });
    const pool = makeMultiBatchPool([lote], { 401: 6 });
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    mocks.executarComparacaoESalvar.mockImplementation(
      async (_num: string, _estab: number, opcoes?: { signal?: AbortSignal }) => {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            clearTimeout(t);
            reject(new Error("LOTE_PROCESSAMENTO_CANCELADO"));
          };
          const t = setTimeout(() => {
            opcoes?.signal?.removeEventListener("abort", onAbort);
            resolve();
          }, 80);
          if (opcoes?.signal?.aborted) {
            onAbort();
            return;
          }
          opcoes?.signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
    );

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await drenarFilaLotesXmlImportacao({ maxDurationMs: 320 });

    expect(res).toEqual({
      processados: 1,
      pendenteContinuacao: false,
      estado: "concluido",
      categoria: null,
    });
    expect(lote.estado).toBe("concluido");
    expect(lote.erroCodigo).toBeNull();
    expect(mocks.executarComparacaoESalvar.mock.calls.length).toBeLessThan(6);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("comparacao pos-lote encerrada"),
      expect.objectContaining({ loteId: 401, totalContas: 6 })
    );
  });

  it("tela Arquivos mantém polling enquanto processamento_em_andamento e exibe estados distintos", () => {
    const ui = readFileSync(new URL("../client/src/pages/Arquivos.tsx", import.meta.url), "utf8");
    expect(ui).toContain('a.loteAcao === "processamento_em_andamento"');
    expect(ui).toContain("Reconciliação necessária");
    expect(ui).toContain("Na fila do lote");
    expect(ui).toContain("Processar fila");
    const protectedActions = ui.slice(
      ui.indexOf("{!isGlosaManualOrigin(arquivo) && <>"),
      ui.indexOf("</>}", ui.indexOf("{!isGlosaManualOrigin(arquivo) && <>"))
    );
    expect(protectedActions).toContain("handleRetomarFilaLote(arquivo.id)");
    expect(ui).not.toContain("arquivo.s3Url");
  });

  it("F2 (P1) concorrência e continuação: drenagem ocupada em A não drena B e reencaminha somente escopo enfileirado", async () => {
    const secret = "d".repeat(64);
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", "true");
    vi.stubEnv("PORT", "4322");

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const loteA = makeBatch(xml, { loteId: 401, estabelecimentoId: 3 });
    const loteB = makeBatch(xml, { loteId: 99, estabelecimentoId: 9 });
    const pool = makeMultiBatchPool([loteA, loteB]);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    let liberarA!: () => void;
    const esperaA = new Promise<void>((resolve) => {
      liberarA = resolve;
    });
    mocks.processarArquivoHospitalarDeLote.mockImplementation(async () => {
      await esperaA;
      return { totalItens: 3 };
    });

    const pDrainA = drenarFilaLotesXmlImportacao({
      maxDurationMs: 5_000,
      escopo: { estabelecimentoId: 3, loteId: 401 },
    });
    // Aguarda drain A entrar em processarArquivoHospitalarDeLote
    await new Promise((r) => setTimeout(r, 25));

    // Chamada concorrente com escopo B retorna ocupado e enfileira SOMENTE escopo B (nunca global)
    const resConcorrente = await drenarFilaLotesXmlImportacao({
      maxDurationMs: 5_000,
      escopo: { estabelecimentoId: 9, loteId: 99 },
    });
    expect(resConcorrente).toEqual({
      processados: 0,
      pendenteContinuacao: false,
      estado: "ocupado",
      categoria: null,
    });

    liberarA();
    const resA = await pDrainA;
    expect(resA.estado).toBe("concluido");
    expect(loteA.estado).toBe("concluido");
    // Drain A jamais tocou em lote B
    expect(loteB.estado).toBe("enfileirado");

    // Após finalizar A, disparou despacho HTTP APENAS com escopo B explícito (sem ampliar para global)
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      secret,
      escopo: { estabelecimentoId: 9, loteId: 99 },
    });
  });

  it("F2 (P1) continuação na rota interna preserva o escopo validado", () => {
    const uploadSrc = readFileSync(new URL("./xmlImportacaoLoteUpload.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(uploadSrc).toContain("dispararProcessamentoLoteXml(escopo)");
    expect(uploadSrc).toContain("dispararProcessamentoLoteXml({\n            estabelecimentoId,\n            loteId: reservation.lote.id,\n          })");
  });

  it.each([
    { origem: "caller", delayMs: 250, claims: 1 },
    { origem: "caller", delayMs: 500, claims: 2 },
    { origem: "shutdown", delayMs: 250, claims: 1 },
    { origem: "deadline", delayMs: 250, claims: 1 },
    { origem: "aviso restrito", delayMs: 250, claims: 1 },
    { origem: "aviso global explícito", delayMs: 250, claims: 1 },
  ])("R1 backoff: $origem no delay $delayMs cancela sem claim/write/fetch/continuação extra", async ({ origem, delayMs, claims }) => {
    const xml = Buffer.from("<mensagemTISS><guia>SINTETICA</guia></mensagemTISS>");
    const lotes = [makeBatch(xml, { loteId: 99, estabelecimentoId: 9 }), makeBatch(xml)];
    const intactos = structuredClone(lotes);
    const pool = makeMultiBatchPool(lotes);
    pool.query.mockImplementation(async (sql: string) => {
      if (!sql.includes("FROM xml_importacao_lotes") || !sql.includes("FOR UPDATE")) {
        throw new Error("Consulta inesperada durante backoff cancelado");
      }
      throw new Error("Falha transitória sintética de aquisição");
    });
    mocks.getRawPool.mockResolvedValue(pool);
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    // Opt-in ligado apenas no ambiente sintético: ausência de fetch não pode ser
    // explicada por flag desligada ou segredo faltante.
    vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", "true");
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", "e".repeat(64));
    const abort = new AbortController();
    let delayInstalado!: () => void;
    const noBackoff = new Promise<void>(resolve => { delayInstalado = resolve; });
    const nativeTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((callback: (...args: any[]) => void, ms?: number, ...args: any[]) => {
      const timer = nativeTimeout(callback, ms, ...args);
      if (ms === delayMs) delayInstalado();
      return timer;
    }) as typeof setTimeout);

    const drain = drenarFilaLotesXmlImportacao({
      maxDurationMs: origem === "deadline" ? 80 : 5_000,
      signal: abort.signal,
      escopo: { estabelecimentoId: 3, loteId: 401 },
    });
    await noBackoff;
    const temAviso = origem.startsWith("aviso");
    const aviso = origem === "aviso restrito" ? { estabelecimentoId: 9, loteId: 99 } : undefined;
    if (temAviso) {
      expect(await drenarFilaLotesXmlImportacao({ escopo: aviso })).toMatchObject({ estado: "ocupado" });
    }
    if (origem === "shutdown") shutdownXmlImportacaoLoteWorker();
    else if (origem !== "deadline") abort.abort();
    const resultado = await drain;
    // Aguarda além dos dois delays reais: nenhum timer órfão pode continuar.
    await new Promise(resolve => nativeTimeout(resolve, 550));
    expect(pool.query).toHaveBeenCalledTimes(claims);
    expect(pool.query.mock.calls.every(([, params]) => JSON.stringify(params) === "[3,401]")).toBe(true);
    expect(pool.getConnection).toHaveBeenCalledTimes(claims);
    expect(pool.execute).not.toHaveBeenCalled();
    expect(mocks.lerXmlImportacaoProtegido).not.toHaveBeenCalled();
    expect(mocks.processarArquivoHospitalarDeLote).not.toHaveBeenCalled();
    expect(mocks.syncContaConvenioFromFaturamentoTiss).not.toHaveBeenCalled();
    expect(mocks.rotearEnvioXmlParaContextoMedico).not.toHaveBeenCalled();
    expect(mocks.executarComparacaoESalvar).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lotes).toEqual(intactos);
    expect(resultado).toEqual({
      processados: 0, pendenteContinuacao: false,
      estado: "interrompido", categoria: "LOTE_PROCESSAMENTO_CANCELADO",
    });

    if (temAviso) {
      // Um aviso independente não é perdido nem ampliado pelo abort do caller.
      // Só uma NOVA drenagem válida pode liberar esse aviso volátil preservado.
      pool.query.mockResolvedValue([[]]);
      expect(await drenarFilaLotesXmlImportacao({ escopo: { estabelecimentoId: 3, loteId: 401 } })).toMatchObject({ estado: "concluido" });
      expect(fetchMock).toHaveBeenCalledOnce();
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body))).toEqual({
        secret: "e".repeat(64), ...(aviso ? { escopo: aviso } : {}),
      });
      expect(pool.execute).not.toHaveBeenCalled();
      expect(lotes).toEqual(intactos);
    }
  });
});

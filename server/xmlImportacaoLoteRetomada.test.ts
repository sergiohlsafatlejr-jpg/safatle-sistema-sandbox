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

import { mapearAcaoPublicaLoteXml } from "./xmlImportacaoLoteService";
import {
  dispararProcessamentoLoteXml,
  drenarFilaLotesXmlImportacao,
  initializeXmlImportacaoLoteWorker,
  shutdownXmlImportacaoLoteWorker,
  xmlDispatchEnabled,
} from "./xmlImportacaoLoteWorker";
import { xmlImportacaoLoteUploadRouter } from "./xmlImportacaoLoteUpload";

function makeBatchPool(xml: Buffer, totalContasResumo: number) {
  const sha = createHash("sha256").update(xml).digest("hex");
  const batch: any = {
    loteId: 401,
    estabelecimentoId: 3,
    convenioId: 7,
    estado: "enfileirado",
    erroCodigo: null,
    tentativas: 0,
    claimToken: null,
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
  };

  const contasResumo = Array.from({ length: totalContasResumo }, (_, idx) => ({
    numeroConta: `CONTA-${idx + 1}`,
    arquivoHospitalId: 501,
    convenioId: 7,
    numeroLote: "LOTE-401",
    competencia: "2026/11",
  }));

  const query = vi.fn(async (sql: string) => {
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("FOR UPDATE")) {
      return [
        batch.estado === "enfileirado" && !batch.erroCodigo
          ? [
              {
                id: batch.loteId,
                estabelecimento_id: batch.estabelecimentoId,
                convenio_id: batch.convenioId,
                tentativas: batch.tentativas,
              },
            ]
          : [],
      ];
    }
    if (sql.includes("FROM xml_importacao_itens WHERE lote_id=?")) {
      return [
        batch.itens.map((it: any) => ({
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
      return [batch.erroCodigo === "LOTE_FASE_INCONCLUSIVA" ? [{ id: batch.loteId }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("claim_token=?")) {
      return [batch.estado === "processando" ? [{ id: batch.loteId }] : []];
    }
    if (sql.includes("FROM xml_importacao_lotes") && sql.includes("erro_codigo IN")) {
      return [
        batch.estado === "processando" &&
        ["LOTE_FASE_INCONCLUSIVA", "LOTE_PUBLICACAO_ACK_INCERTO"].includes(batch.erroCodigo)
          ? [{ id: batch.loteId, erro_codigo: batch.erroCodigo }]
          : [],
      ];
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
      return [contasResumo];
    }
    return [[]];
  });

  const execute = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("SET estado='processando', claim_token=?")) {
      batch.estado = "processando";
      batch.claimToken = params[0];
      batch.tentativas += 1;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("SET erro_codigo=?, erro_resumo=?")) {
      batch.erroCodigo = params[0];
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("SET estado=?, fase='finalizar'")) {
      batch.estado = params[0];
      batch.erroCodigo = null;
      batch.claimToken = null;
      return [{ affectedRows: 1 }];
    }
    if (sql.includes("UPDATE arquivos a")) {
      if (sql.includes("SET a.status=?, a.progresso=100")) {
        batch.itens[0].status = params[1];
      }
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
    batch,
    getConnection: vi.fn(async () => connection),
    query,
    execute,
  };
}

function buildIsolatedArquivosRouter(workerDep: {
  dispararProcessamentoLoteXml: () => void;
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
      throw new Error(`Unexpected require: ${id}`);
    },
  };
  return new Function(...Object.keys(deps), js)(...Object.values(deps));
}

describe("XML importação em lote — despacho padrão, orçamento pós-lote e retomada de fila", () => {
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

  it("habilita despacho HTTP por padrão quando variável não está definida e respeita opt-out explícito", async () => {
    const secret = "b".repeat(64);
    vi.stubEnv("INTERNAL_PROCESSING_SECRET_KEY", secret);
    vi.stubEnv("PORT", "4321");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(xmlDispatchEnabled()).toBe(true);
    dispararProcessamentoLoteXml();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://localhost:4321/api/internal/xml-importacoes/processar");

    fetchMock.mockClear();
    vi.stubEnv("XML_IMPORTACAO_HTTP_DISPATCH_ENABLED", "false");
    expect(xmlDispatchEnabled()).toBe(false);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    dispararProcessamentoLoteXml();
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("despacho HTTP desativado"));
  });

  it("encerra comparação auxiliar antes da margem de finalize para evitar quarentena em lotes grandes", async () => {
    const xml = Buffer.from("<mensagemTISS><guia>1</guia></mensagemTISS>");
    const pool = makeBatchPool(xml, 6);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    // Simula cada comparação respeitando o AbortSignal cooperativo da janela da conta (como comparadorPadroes real)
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
    expect(pool.batch.estado).toBe("concluido");
    expect(pool.batch.erroCodigo).toBeNull();
    expect(mocks.executarComparacaoESalvar.mock.calls.length).toBeLessThan(6);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("comparacao pos-lote encerrada"),
      expect.objectContaining({ loteId: 401, totalContas: 6 })
    );
  });

  it("mapeia ações públicas distintas para enfileirado, quarentena e processamento ativo", () => {
    expect(
      mapearAcaoPublicaLoteXml({
        estado: "enfileirado",
        fase: "classificar",
        erro_codigo: null,
      })
    ).toBe("retomar_fila_disponivel");

    expect(
      mapearAcaoPublicaLoteXml({
        estado: "processando",
        fase: "processar_hospitalares",
        erro_codigo: "LOTE_FASE_INCONCLUSIVA",
      })
    ).toBe("reconciliacao_manual_necessaria");

    expect(
      mapearAcaoPublicaLoteXml({
        estado: "processando",
        fase: "finalizar",
        erro_codigo: "LOTE_PUBLICACAO_ACK_INCERTO",
      })
    ).toBe("reconciliacao_manual_necessaria");

    expect(
      mapearAcaoPublicaLoteXml({
        estado: "processando",
        fase: "classificar",
        erro_codigo: null,
      })
    ).toBe("processamento_em_andamento");
  });

  it("retomarFilaLoteXml aciona worker para lote enfileirado e bloqueia lote em quarentena ou com despacho desativado", async () => {
    const disparar = vi.fn();
    let enabled = true;
    const isolated = buildIsolatedArquivosRouter({
      dispararProcessamentoLoteXml: disparar,
      xmlDispatchEnabled: () => enabled,
    });
    const call = () =>
      isolated.createCaller({
        user: { id: 10, role: "admin", name: "Admin" },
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

    // 1. Lote enfileirado -> dispara worker
    mocks.consultarAcoesPublicasLoteXmlPorArquivos.mockResolvedValue(
      new Map([[700, "retomar_fila_disponivel"]])
    );
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).resolves.toMatchObject({
      success: true,
      dispatched: true,
    });
    expect(disparar).toHaveBeenCalledOnce();

    // 2. Lote em quarentena -> bloqueado com PRECONDITION_FAILED
    disparar.mockClear();
    mocks.consultarAcoesPublicasLoteXmlPorArquivos.mockResolvedValue(
      new Map([[700, "reconciliacao_manual_necessaria"]])
    );
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(disparar).not.toHaveBeenCalled();

    // 3. Lote já em andamento -> idempotente sem novo disparo
    mocks.consultarAcoesPublicasLoteXmlPorArquivos.mockResolvedValue(
      new Map([[700, "processamento_em_andamento"]])
    );
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).resolves.toMatchObject({
      success: true,
      dispatched: false,
    });
    expect(disparar).not.toHaveBeenCalled();

    // 4. Despacho desativado explicitamente -> PRECONDITION_FAILED
    enabled = false;
    mocks.consultarAcoesPublicasLoteXmlPorArquivos.mockResolvedValue(
      new Map([[700, "retomar_fila_disponivel"]])
    );
    await expect(call().arquivos.retomarFilaLoteXml({ id: 700 })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect(disparar).not.toHaveBeenCalled();
  });

  it("tela Arquivos exibe estados distintos de fila/quarentena e botão Processar fila protegido por origem manual", () => {
    const ui = readFileSync(new URL("../client/src/pages/Arquivos.tsx", import.meta.url), "utf8");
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

  it("rota interna dispara continuação apenas quando estado é concluido com pendenteContinuacao", async () => {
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
    const pool = makeBatchPool(xml, 0);
    mocks.getRawPool.mockResolvedValue(pool);
    mocks.lerXmlImportacaoProtegido.mockResolvedValue(xml);

    try {
      const res = await fetch(`${url}/api/internal/xml-importacoes/processar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret }),
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        success: true,
        processados: 1,
        pendenteContinuacao: false,
        estado: "concluido",
        categoria: null,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

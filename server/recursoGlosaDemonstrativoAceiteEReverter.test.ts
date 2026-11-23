import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  getDb: vi.fn(),
  rawPool: vi.fn(),
  selectResult: [] as any[],
  insertValues: vi.fn(),
  llm: vi.fn(),
  permissao: vi.fn(),
  convenio: vi.fn(),
}));

vi.mock("./db", () => ({
  getDb: mocks.getDb,
  getRawPool: mocks.rawPool,
  verificarPermissaoEstabelecimento: mocks.permissao,
  getConvenioById: mocks.convenio,
}));

vi.mock("./_core/llm", () => ({
  invokeLLM: mocks.llm,
}));

vi.mock("./contratosConveniosPdfService", () => ({
  obterContextoContratualParaGlosa: vi.fn(async () => ({
    statusContexto: "indisponivel",
    dataReferencia: null,
    possuiContratoAtivo: false,
    contratos: [],
    documentos: [],
    itensTabelaNegociada: [],
    resumoPrompt: "",
  })),
}));

import * as faturamentoService from "./faturamentoUnificadoService";
import { aceiteAutomaticoRouter } from "./routers/aceiteAutomaticoRouter";

function extrairSql(query: unknown): string {
  if (typeof query === "string") return query;
  if (!query || typeof query !== "object") return String(query);
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks;
  if (!Array.isArray(chunks)) return String(query);
  return chunks.map((chunk) => {
    if (chunk && typeof chunk === "object" && "value" in chunk) {
      const val = (chunk as { value: unknown }).value;
      return Array.isArray(val) ? val.join("") : String(val);
    }
    return extrairSql(chunk);
  }).join("");
}

function makeCaller() {
  const ctx: TrpcContext = {
    user: {
      id: 42,
      openId: "u-42",
      name: "Admin Hospital",
      email: "admin@safatle.test",
      loginMethod: "local",
      role: "admin",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return aceiteAutomaticoRouter.createCaller(ctx);
}

function mockAceiteTransacional(headers: unknown[] = [
  { affectedRows: 2 }, { affectedRows: 1 }, { affectedRows: 1 },
]) {
  const dialect = new MySqlDialect();
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const persisted: string[] = [];
  const transactions = { commits: 0, rollbacks: 0 };
  let active = false;
  const execute = vi.fn(async (query: Parameters<MySqlDialect["sqlToQuery"]>[0]) => {
    if (!active) throw new Error("Escrita fora da transação");
    const compiled = dialect.sqlToQuery(query);
    queries.push(compiled);
    if (!/^\s*(UPDATE (demonstrativo|recebimentos_excel)|INSERT INTO auditLog)/.test(compiled.sql)) {
      throw new Error("SQL não modelado");
    }
    if (headers.length === 0) throw new Error("ACK não previsto");
    const header = headers.shift();
    if (header instanceof Error) throw header;
    persisted.push(compiled.sql);
    return [header, []]; // Envelope MySQL2 real, nunca [[ResultSetHeader]].
  });
  mocks.getDb.mockResolvedValue({
    select: () => ({ from: () => ({ where: async () => mocks.selectResult }) }),
    execute: vi.fn(() => { throw new Error("Escrita fora da transação"); }),
    transaction: async (work: (tx: { execute: typeof execute }) => Promise<unknown>) => {
      if (active) throw new Error("Transação aninhada não modelada");
      const snapshot = [...persisted];
      active = true;
      try {
        const result = await work({ execute });
        transactions.commits++;
        return result;
      } catch (error) {
        persisted.splice(0, persisted.length, ...snapshot);
        transactions.rollbacks++;
        throw error;
      } finally {
        active = false;
      }
    },
  });
  return { queries, persisted, transactions, execute };
}

describe("Recurso Glosa Demonstrativo - Reverter Aceite, Cabeçalho Vlr Aceita e Aceite Automático", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectResult = [];
    mocks.insertValues.mockResolvedValue([{ insertId: 101 }]);
    mocks.permissao.mockResolvedValue(true);
    mocks.convenio.mockImplementation(async id => ({ id, estabelecimentoId: 7 }));
    mocks.execute.mockResolvedValue([{ affectedRows: 1 }]);
    mocks.getDb.mockResolvedValue({
      execute: mocks.execute,
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => mocks.selectResult),
        })),
      })),
      insert: vi.fn(() => ({
        values: mocks.insertValues,
      })),
    });
  });

  describe("Reversão de glosa aceita de volta para recurso e limpeza ao justificar", () => {
    it("marcarGlosaAceitaDemonstrativo(aceita=false) limpa aceite, converte aceitar/auto_aceitar para recursar e restaura valor_recurso", async () => {
      const res = await faturamentoService.marcarGlosaAceitaDemonstrativo(
        501,
        false,
        "Auditor Teste",
        "demo",
        7,
      );

      expect(res).toEqual({ success: true });
      const sql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(sql).toContain("UPDATE demonstrativo");
      expect(sql).toContain("glosa_aceita = 0");
      expect(sql).toContain("glosa_aceita_por = NULL");
      expect(sql).toContain("glosa_aceita_em = NULL");
      expect(sql).toContain("motivo_aceite = NULL");
      expect(sql).toContain("data_aceite = NULL");
      expect(sql).toContain("IN ('aceitar', 'auto_aceitar') THEN 'recursar'");
      expect(sql).toContain("valor_recurso = CASE WHEN valor_glosa > 0 THEN valor_glosa ELSE COALESCE(valor_recurso, 0) END");
      expect(sql).toContain("WHEN justificativa_recurso IS NOT NULL AND TRIM(justificativa_recurso) != '' THEN 'recurso_criado'");
      expect(sql).toContain("WHERE id = 501 AND estabelecimentoId = 7");
    });

    it("marcarGlosaAceitaDemonstrativo(aceita=true) sincroniza classificacao_glosa='aceitar', zera valor_recurso e registra motivo_aceite", async () => {
      await faturamentoService.marcarGlosaAceitaDemonstrativo(501, true, "Auditor'Teste", "demo", 7);

      const sql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(sql).toContain("glosa_aceita = 1");
      expect(sql).toContain("glosa_aceita_por = 'Auditor''Teste'");
      expect(sql).toContain("classificacao_glosa = 'aceitar'");
      expect(sql).toContain("valor_recurso = 0");
      expect(sql).toContain("motivo_aceite = COALESCE(NULLIF(TRIM(motivo_aceite), ''), 'Auditor''Teste')");
      expect(sql).toContain("WHERE id = 501 AND estabelecimentoId = 7");
    });

    it("marcarGlosaAceitaEmLoteDemonstrativo reverte em lote dentro do hospital e retorna affected", async () => {
      mocks.execute.mockResolvedValueOnce([{ affectedRows: 3 }]);

      const res = await faturamentoService.marcarGlosaAceitaEmLoteDemonstrativo(
        [
          { id: 10, fonte: "demo" },
          { id: 11, fonte: "demo" },
          { id: 12, fonte: "demo" },
        ],
        false,
        "Auditor Teste",
        7,
      );

      expect(res).toEqual({ success: true, affected: 3 });
      const sql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(sql).toContain("glosa_aceita = 0");
      expect(sql).toContain("IN ('aceitar', 'auto_aceitar') THEN 'recursar'");
      expect(sql).toContain("WHERE estabelecimentoId = 7 AND id IN (10,11,12)");
    });

    it("marcarGlosaAceitaEmLoteDemonstrativo com lista vazia não grava no banco", async () => {
      const res = await faturamentoService.marcarGlosaAceitaEmLoteDemonstrativo([], false, "Auditor Teste", 7);
      expect(res).toEqual({ success: true, affected: 0 });
      expect(mocks.execute).not.toHaveBeenCalled();
    });

    it("salvarJustificativaDemonstrativo com texto válido retira aceite e restaura valor_recurso para recursar", async () => {
      const res = await faturamentoService.salvarJustificativaDemonstrativo(
        901,
        "Procedimento autorizado previamente.",
        "demo",
        7,
      );

      expect(res).toEqual({ success: true });
      const sql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(sql).toContain("classificacao_glosa = 'recursar'");
      expect(sql).toContain("glosa_aceita = 0");
      expect(sql).toContain("glosa_aceita_por = NULL");
      expect(sql).toContain("motivo_aceite = NULL");
      expect(sql).toContain("data_aceite = NULL");
      expect(sql).toContain("valor_recurso = CASE WHEN valor_recurso IS NULL OR valor_recurso = 0 THEN valor_glosa ELSE valor_recurso END");
      expect(sql).toContain("WHERE id = 901 AND estabelecimentoId = 7");
    });

    it("gerarJustificativasIADemonstrativo também limpa campos de aceite ao gravar justificativa gerada", async () => {
      mocks.execute.mockImplementation(async (query: unknown) => {
        const s = extrairSql(query);
        if (s.includes("SELECT d.id, d.codigo_item as item")) {
          return [[{
            id: 77,
            item: "40301",
            item_desc: "Exame",
            codigo_glosa: "1708",
            motivoGlosa: "Cobrança indevida",
            argumentoPadrao: null,
            valor_glosa: 9300,
            convenioId: 5,
            convenioNome: "Bradesco",
            dataExecucao: "2026-01-10",
          }]];
        }
        return [{ affectedRows: 1 }];
      });
      mocks.llm.mockResolvedValueOnce({
        choices: [{
          message: {
            content: JSON.stringify({
              justificativas: [{ id: 77, justificativa: "Recurso fundamentado em prontuário." }],
            }),
          },
        }],
      });

      const res = await faturamentoService.gerarJustificativasIADemonstrativo({
        estabelecimentoId: 7,
        recebimentoIds: [77],
      });

      expect(res.justificativas).toHaveLength(1);
      const updateCall = mocks.execute.mock.calls
        .map((c) => extrairSql(c[0]))
        .find((s) => s.includes("UPDATE demonstrativo"));
      expect(updateCall).toBeDefined();
      expect(updateCall).toContain("classificacao_glosa = 'recursar'");
      expect(updateCall).toContain("glosa_aceita = 0");
      expect(updateCall).toContain("motivo_aceite = NULL");
      expect(updateCall).toContain("WHERE estabelecimentoId = 7 AND id = 77");
    });
  });

  describe("Cabeçalho e detalhe refletem aceite (glosa_aceita=1 ou aceitar/auto_aceitar)", () => {
    it("itensGlosadosDemonstrativo soma aceitar/auto_aceitar em valorGlosaAceita e totalValorAceite e zera valorRecurso", async () => {
      mocks.execute.mockImplementation(async (query: unknown) => {
        const s = extrairSql(query);
        if (s.includes("SELECT COUNT(DISTINCT")) return [[{ total: 1 }]];
        if (s.includes("SUM(CASE WHEN u.glosaAceita = 1 THEN COALESCE(u.valorGlosa, 0) ELSE 0 END) as totalValorAceite")) {
          return [[{
            totalItens: 2,
            totalGuias: 1,
            totalValorGlosa: 10000,
            totalValorRecursado: 700,
            totalValorAceite: 9300,
            totalValorNaoTrabalhado: 700,
            totalItensAnalisados: 1,
            totalValorGlosaAcatada: "0.00",
            totalItensGlosaAcatada: 0,
            totalItensAcatamentoSemComprovacao: 2,
            totalItensAcatamentoAmbiguo: 0,
            totalItensAcatamentoInvalido: 0,
          }]];
        }
        if (s.includes("GROUP BY u.guia")) {
          return [[{
            guia: "273757970",
            itensGlosados: 2,
            qtdDecisaoRecursar: 0,
            qtdDecisaoAceitar: 1,
            qtdSemDecisao: 1,
            valorGlosa: 10000,
            valorRecursado: 700,
            valorGlosaAceita: 9300,
            statusRecurso: "Iniciado",
            glosaAcatadaValor: "0.00",
            qtdGlosasAcatadas: 0,
          }]];
        }
        return [[]];
      });

      const result = await faturamentoService.itensGlosadosDemonstrativo({
        estabelecimentoId: 7,
        agrupamento: "guia",
      });

      expect(result.resumo.totalValorAceite).toBe(9300);
      expect(result.items[0].valorGlosaAceita).toBe(9300);

      const listSql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(listSql).toContain("COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar', 'auto_aceitar')");
      expect(listSql).toContain("THEN 0 WHEN d.valor_recurso IS NOT NULL");
      expect(listSql).toContain("SUM(CASE WHEN u.glosaAceita = 1 THEN COALESCE(u.valorGlosa, 0) ELSE 0 END) as valorGlosaAceita");
    });

    it("itensGlosadosDetalheGuiaDemonstrativo projeta convenioId/convenioNome e trata aceitar/auto_aceitar como glosaAceita=true e valorRecurso=0", async () => {
      mocks.execute.mockResolvedValueOnce([[
        {
          id: 301,
          fonte: "demo",
          guia: "273757970",
          convenioId: "12",
          convenioNome: "SulAmérica",
          codigo: "40301",
          descricao: "Diária UTI",
          valorFaturado: "10000",
          valorPago: "700",
          valorGlosa: "9300",
          codigoGlosa: "1708",
          motivoGlosa: "Cobrança sem justificativa",
          justificativa: null,
          classificacaoGlosa: "aceitar",
          valorRecurso: "0",
          glosaAceita: 1,
          glosaAceitaPor: null,
          recursoStatus: "sem_recurso",
          dataExecucao: "2026-01-10",
          glosaAcatadaValor: "0.00",
          glosaAcatadaSituacao: "sem_comprovacao",
        },
      ]]);

      const items = await faturamentoService.itensGlosadosDetalheGuiaDemonstrativo({
        estabelecimentoId: 7,
        guia: "273757970",
      });

      const sql = extrairSql(mocks.execute.mock.calls[0][0]);
      expect(sql).toContain("d.convenio_id as convenioId");
      expect(sql).toContain("c.nome as convenioNome");
      expect(sql).toContain("IN ('aceitar', 'auto_aceitar')");
      expect(items[0]).toMatchObject({
        id: 301,
        convenioId: 12,
        convenioNome: "SulAmérica",
        glosaAceita: true,
        valorRecurso: 0,
      });
    });

    it("exportarPlanilhaRecursoDemonstrativo respeita aceite via classificacao_glosa em apenasRecursados", async () => {
      mocks.execute
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[]]);

      await faturamentoService.exportarPlanilhaRecursoDemonstrativo({
        estabelecimentoId: 7,
        apenasRecursados: true,
      });

      const exportSql = extrairSql(mocks.execute.mock.calls[1][0]);
      expect(exportSql).toContain("NOT (COALESCE(d.glosa_aceita, 0) = 1 OR COALESCE(d.classificacao_glosa, 'pendente') IN ('aceitar', 'auto_aceitar'))");
      expect(exportSql).toContain("AS glosaAceita");
    });
  });

  describe("Aceite Automático por itens selecionados", () => {
    it("colocarEmAceiteAutomaticoDemonstrativo cria regras novas no hospital, evita duplicatas e marca itens selecionados", async () => {
      mocks.selectResult = [
        {
          id: 1,
          codigoGlosa: "1708",
          convenioId: 12,
          estabelecimentoId: 7,
          ativo: "sim",
        },
      ];
      mocks.execute
        .mockResolvedValueOnce([[
          { id: 101, convenioId: 12, codigoGlosa: "1708", descricaoGlosa: "Duplicidade" },
          { id: 102, convenioId: 15, codigoGlosa: "2012", descricaoGlosa: "Taxa não coberta" },
          { id: 103, convenioId: 15, codigoGlosa: "", descricaoGlosa: "Sem código" },
        ]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await faturamentoService.colocarEmAceiteAutomaticoDemonstrativo({
        estabelecimentoId: 7,
        recebimentoIds: [101, 102, 103],
        usuario: "Auditor Teste",
        userId: 42,
        escopoConvenio: "por_convenio",
        motivoAceite: "Regra hospitalar",
        aplicarNosDemaisPendentes: false,
      });

      expect(res).toEqual({
        success: true,
        itensMarcados: 3,
        itensAdicionaisMarcados: 0,
        regrasCriadas: 1,
        regrasExistentes: 1,
        itensSemCodigo: 1,
      });

      expect(mocks.insertValues).toHaveBeenCalledTimes(1);
      expect(mocks.insertValues).toHaveBeenCalledWith({
        codigoGlosa: "2012",
        descricaoGlosa: "Taxa não coberta",
        convenioId: 15,
        estabelecimentoId: 7,
        motivoAceite: "Regra hospitalar",
        criadoPor: 42,
        criadoPorNome: "Auditor Teste",
        ativo: "sim",
      });

      const sqls = mocks.execute.mock.calls.map((c) => extrairSql(c[0]));
      expect(sqls[1]).toContain("glosa_aceita_por = 'Auditor Teste (Aceite Auto: 1708)'");
      expect(sqls[1]).toContain("WHERE estabelecimentoId = 7\n        AND id IN (101)");
      expect(sqls[2]).toContain("glosa_aceita_por = 'Auditor Teste (Aceite Auto: 2012)'");
      expect(sqls[2]).toContain("WHERE estabelecimentoId = 7\n        AND id IN (102)");
      expect(sqls[3]).toContain("glosa_aceita_por = 'Auditor Teste'");
      expect(sqls[3]).toContain("AND id IN (103)");
    });

    it("colocarEmAceiteAutomaticoDemonstrativo com escopoConvenio='todos_convenios' e aplicarNosDemaisPendentes cria regra global de convênio e aplica em demais pendentes", async () => {
      mocks.selectResult = [];
      mocks.execute
        .mockResolvedValueOnce([[
          { id: 201, convenioId: 12, codigoGlosa: "1708", descricaoGlosa: "Duplicidade" },
          { id: 202, convenioId: 99, codigoGlosa: "1708", descricaoGlosa: "Duplicidade" },
        ]])
        .mockResolvedValueOnce([{ affectedRows: 2 }])
        .mockResolvedValueOnce([{ affectedRows: 5 }]);

      const res = await faturamentoService.colocarEmAceiteAutomaticoDemonstrativo({
        estabelecimentoId: 7,
        recebimentoIds: [201, 202],
        usuario: "Auditor Teste",
        userId: 42,
        escopoConvenio: "todos_convenios",
        aplicarNosDemaisPendentes: true,
      });

      expect(res).toEqual({
        success: true,
        itensMarcados: 2,
        itensAdicionaisMarcados: 5,
        regrasCriadas: 1,
        regrasExistentes: 0,
        itensSemCodigo: 0,
      });

      expect(mocks.insertValues).toHaveBeenCalledWith(expect.objectContaining({
        codigoGlosa: "1708",
        convenioId: null,
        estabelecimentoId: 7,
      }));

      const extraSql = extrairSql(mocks.execute.mock.calls[2][0]);
      expect(extraSql).toContain("AND id NOT IN (201,202)");
      expect(extraSql).toContain("NOT IN ('aceitar', 'auto_aceitar')");
      expect(extraSql).not.toContain("AND convenio_id =");
    });

    it("aceiteAutomaticoRouter.aplicarNosExistentes grava 'Aceite Auto' e sincroniza classificacao_glosa='aceitar' no demonstrativo", async () => {
      mocks.selectResult = [
        {
          id: 5,
          codigoGlosa: "1708",
          convenioId: 12,
          estabelecimentoId: 7,
          motivoAceite: "Glosa contratual",
          ativo: "sim",
        },
      ];
      const db = mockAceiteTransacional();

      const caller = makeCaller();
      const res = await caller.aplicarNosExistentes({ estabelecimentoId: 7 });

      expect(res).toEqual({ success: true, totalAfetados: 3, message: "3 itens marcados como aceite automático." });
      const demoSql = db.queries[0].sql;
      expect(demoSql).toContain("UPDATE demonstrativo");
      expect(demoSql).toContain("glosa_aceita_por = ?");
      expect(demoSql).toContain("classificacao_glosa = 'aceitar'");
      expect(demoSql).toContain("motivo_aceite = COALESCE(NULLIF(TRIM(motivo_aceite), ''), ?)");
      expect(demoSql).toContain("valor_recurso = 0");
      expect(mocks.permissao).toHaveBeenCalledWith(42, 7, "editar");
      expect(demoSql).toContain("AND estabelecimentoId = ?");
      expect(demoSql).toContain("AND convenio_id = ?");
      expect(db.queries[0].params).toEqual(["Admin Hospital (Aceite Auto: 1708)", "Glosa contratual", "1708", 7, 7, 12]);
      expect(demoSql).toContain("WHEN recurso_id IS NOT NULL THEN recurso_status");
      expect(db.queries[1].sql).toContain("UPDATE recebimentos_excel");
      expect(db.queries[2].sql).toContain("INSERT INTO auditLog");
      expect(db.queries[2].params).toEqual([42, "Admin Hospital", JSON.stringify({ totalAfetados: 3, quantidadePadroes: 1, convenioId: null }), 7]);
      expect(db.persisted).toHaveLength(3);
      expect(db.transactions).toEqual({ commits: 1, rollbacks: 0 });
      expect(mocks.execute).not.toHaveBeenCalled();
    });

    it.each([
      ["envelope antigo aninhado", [{ affectedRows: 2 }]],
      ["contagem textual", { affectedRows: "2" }],
      ["header ausente", undefined],
      ["contagem negativa", { affectedRows: -1 }],
      ["auditoria zero linhas", { affectedRows: 0 }],
      ["falha de auditoria", new Error("AUDIT_SYNTHETIC_FAILURE")],
    ])("aplicarNosExistentes reverte os dois updates sem sucesso quando %s", async (_case, auditHeader) => {
      mocks.selectResult = [{ id: 5, codigoGlosa: "1708", convenioId: 12, estabelecimentoId: 7, motivoAceite: "Glosa contratual", ativo: "sim" }];
      const db = mockAceiteTransacional([{ affectedRows: 2 }, { affectedRows: 1 }, auditHeader]);
      await expect(makeCaller().aplicarNosExistentes({ estabelecimentoId: 7 })).rejects.toThrow();
      expect(db.queries).toHaveLength(3);
      expect(db.persisted).toEqual([]);
      expect(db.transactions).toEqual({ commits: 0, rollbacks: 1 });
    });
  });

  describe("Verificação de sintaxe e controles da página RecursoGlosaDemonstrativo.tsx", () => {
    it("transpila RecursoGlosaDemonstrativo.tsx sem erros de sintaxe e contém controles esperados", () => {
      const pagePath = path.resolve(process.cwd(), "client/src/pages/RecursoGlosaDemonstrativo.tsx");
      const source = fs.readFileSync(pagePath, "utf8");
      const transpiled = ts.transpileModule(source, {
        fileName: pagePath,
        reportDiagnostics: true,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });

      expect(transpiled.diagnostics ?? []).toEqual([]);
      const linhaPath = path.resolve(process.cwd(), "client/src/components/recurso-glosa/DemonstrativoDetalheLinha.tsx");
      const linhaSource = fs.readFileSync(linhaPath, "utf8");
      expect(source).toContain("DemonstrativoDetalheLinha");
      expect(source + linhaSource).toContain("Voltar p/ recurso");
      expect(source).toContain("Aceite Automático");
      expect(source).toContain("Colocar em Glosa Aceita Automática");
      expect(source).toContain("Voltar ao modo operacional");
      expect(source).toContain("Checkbox");
    });
  });
});

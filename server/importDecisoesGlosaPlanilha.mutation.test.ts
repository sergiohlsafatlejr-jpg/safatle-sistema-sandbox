import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import ts from "typescript";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
const deps = vi.hoisted(() => ({ getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(), getConvenioById: vi.fn() }));
vi.mock("./db", () => deps);
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));
import { protectedProcedure, router } from "./_core/trpc";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { importarDecisoesGlosaPlanilha } from "./importDecisoesGlosaPlanilhaService";
import { importarDecisoesPlanilhaSchema, sanitizarErroImportacao } from "./importDecisoesGlosaGuardas";
import { bancoSintetico, candidato, entrada, linha } from "./importDecisoesGlosaPlanilhaTestDb";

// Executa exatamente a expressão da mutation atual; não importa appRouter/integrações.
const source = fs.readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("routers.ts", source, ts.ScriptTarget.Latest, true);
let expression = "";
function visit(node: ts.Node) {
  if (ts.isPropertyAssignment(node) && node.name.getText(ast) === "importarDecisoesPlanilha") expression = node.initializer.getText(ast);
  ts.forEachChild(node, visit);
}
visit(ast);
if (!expression) throw new Error("Mutation não encontrada");
const js = ts.transpileModule("const mutation = " + expression + ";", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const mutation = new Function("protectedProcedure", "z", "TRPCError", "exigirAcessoEstabelecimento", "exigirConvenioDoEstabelecimento", "importarDecisoesGlosaPlanilha", "importarDecisoesPlanilhaSchema", "sanitizarErroImportacao", js + "\nreturn mutation;")(
  protectedProcedure, z, TRPCError, exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento,
  importarDecisoesGlosaPlanilha, importarDecisoesPlanilhaSchema, sanitizarErroImportacao);
const auditRouter = router({ recursos: router({ importarDecisoesPlanilha: mutation }) });
const ctx: any = { user: { id: 7, role: "user", name: "Sintético" }, req: {}, res: {} };
const chamar = (input: any, context = ctx) => auditRouter.createCaller(context).recursos.importarDecisoesPlanilha(input);
let fake: ReturnType<typeof bancoSintetico>;
beforeEach(() => {
  vi.clearAllMocks();
  deps.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  deps.getConvenioById.mockResolvedValue({ id: 30, estabelecimentoId: 3 });
  fake = bancoSintetico([candidato()]); deps.getDb.mockResolvedValue(fake.db);
});
describe("Mutation exata + middleware/permissões/serviço reais com DB sintético", () => {
  it("prévia e aplicação/repetição completas, userId sempre da sessão", async () => {
    const payload = { ...entrada(), userId: 999 };
    const p = await chamar(payload);
    const a = await chamar({ ...payload, aplicar: true, planoPrevio: p.planoPrevio });
    const b = await chamar({ ...payload, aplicar: true, planoPrevio: p.planoPrevio });
    expect(a).toMatchObject({ aplicados: 1, jaAplicados: 0 }); expect(b).toMatchObject({ aplicados: 0, jaAplicados: 1 });
    expect(fake.state.history).toHaveLength(1); expect(fake.state.history[0].userId).toBe(7);
  });
  it("bloqueia sessão ausente e identidade cron antes de serviço", async () => {
    await expect(chamar(entrada(), { ...ctx, user: null })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(chamar(entrada(), { ...ctx, user: { ...ctx.user, isCron: true } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(deps.getDb).not.toHaveBeenCalled();
  });
  it("visualizador consegue somente prévia; aplicação exige editar", async () => {
    deps.verificarPermissaoEstabelecimento.mockImplementation(async (_u, _e, p) => p === "visualizar");
    const p = await chamar(entrada());
    expect(deps.verificarPermissaoEstabelecimento.mock.calls.every(c => c[2] === "visualizar")).toBe(true);
    await expect(chamar({ ...entrada(), aplicar: true, planoPrevio: p.planoPrevio })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fake.state.updates).toBe(0);
  });
  it("bloqueia unidade e convênio de outra unidade, mantém convênio global e omitido", async () => {
    deps.verificarPermissaoEstabelecimento.mockResolvedValue(false);
    await expect(chamar(entrada())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(deps.getDb).not.toHaveBeenCalled();
    deps.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    deps.getConvenioById.mockResolvedValue({ id: 30, estabelecimentoId: 9 });
    await expect(chamar(entrada())).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(deps.getDb).not.toHaveBeenCalled();
    deps.getConvenioById.mockResolvedValue({ id: 30, estabelecimentoId: null });
    expect((await chamar(entrada())).casados).toBe(1);
    expect((await chamar(entrada({ convenioId: undefined }))).casados).toBe(1);
  });
  it.each([-1, 0, 0.5])("rejeita linha %s antes do serviço", async numero => {
    await expect(chamar(entrada({ linhas: [linha({ linha: numero })] }))).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(deps.getDb).not.toHaveBeenCalled();
  });
  it("duplicadas, sem plano e limites de tamanho são guardados sem alterar extrator", async () => {
    for (const input of [entrada({ linhas: [linha(), linha()] }), entrada({ aplicar: true }), entrada({ linhas: [] }), entrada({ linhas: [linha({ observacao: "x".repeat(10001) })] }), entrada({ estabelecimentoId: -1 }), entrada({ convenioId: 0 })]) {
      await expect(chamar(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(deps.getDb).not.toHaveBeenCalled();
  });
  it("mudança input/usuário/escopo/versão e expiração é conflito via tRPC", async () => {
    const p = await chamar(entrada()); const a = { ...entrada(), aplicar: true, planoPrevio: p.planoPrevio };
    for (const input of [{ ...a, linhas: [linha({ justificativa: "Outra" })] }, { ...a, estabelecimentoId: 9, convenioId: undefined }, { ...a, convenioId: undefined }]) await expect(chamar(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(chamar(a, { ...ctx, user: { ...ctx.user, id: 8 } })).rejects.toMatchObject({ code: "CONFLICT" });
    fake.state.rows[0].classificacaoMotivo = "Outra versão";
    await expect(chamar(a)).rejects.toMatchObject({ code: "CONFLICT" }); expect(fake.state.updates).toBe(0);
    const now = vi.spyOn(Date, "now").mockReturnValue(p.planoExpiraEm + 1);
    await expect(chamar(a)).rejects.toMatchObject({ code: "CONFLICT" }); now.mockRestore();
  });
  it("falha INSERT é rollback e erro/formato tRPC sanitizados sem cause", async () => {
    const p = await chamar(entrada()); fake.options.failInsertAt = 1;
    const error: any = await chamar({ ...entrada(), aplicar: true, planoPrevio: p.planoPrevio }).catch(e => e);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(error.message).not.toContain("SYNTHETIC"); expect(error.cause).toBeUndefined();
    const shape = (auditRouter as any)._def._config.errorFormatter({ error, shape: { message: error.message, code: -32603, data: { code: error.code, httpStatus: 500 } } });
    expect(JSON.stringify(shape)).not.toContain("SYNTHETIC"); expect(fake.state.rows[0].classificacaoGlosa).toBe("pendente"); expect(fake.state.history).toHaveLength(0);
  });
  it("falha interna na autorização dentro da mutation também é sanitizada", async () => {
    deps.getConvenioById.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "SYNTHETIC_PRIVATE_SQL", cause: new Error("PRIVATE") }));
    const error: any = await chamar(entrada()).catch(e => e);
    expect(error.code).toBe("FORBIDDEN"); expect(error.message).not.toContain("SYNTHETIC"); expect(error.cause).toBeUndefined(); expect(deps.getDb).not.toHaveBeenCalled();
  });
  it("zero rows não retorna sucesso pelo caller", async () => {
    const p = await chamar(entrada()); fake.options.zeroUpdate = true;
    await expect(chamar({ ...entrada(), aplicar: true, planoPrevio: p.planoPrevio })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(fake.state.history).toHaveLength(0);
  });
});

import { beforeEach, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), convenio: vi.fn(), read: vi.fn(), service: {} as Record<string, any> }));
vi.mock("./faturamentoUnificadoService", () => ({
  itensGlosadosDemonstrativo: mocks.read, itensGlosadosDetalheGuiaDemonstrativo: mocks.read,
  itensGlosadosDetalhePorItemDemonstrativo: mocks.read, itensGlosadosDetalhePorMotivoDemonstrativo: mocks.read,
  exportarPlanilhaRecursoDemonstrativo: mocks.read,
}));
vi.mock("./db", () => ({ getDb: vi.fn(), getRawPool: vi.fn(), verificarPermissaoEstabelecimento: mocks.permission,
  getConvenioById: mocks.convenio, getLoteRecursoById: vi.fn(), getRecursoById: vi.fn(), verificarAcessoModulo: vi.fn() }));
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";
const caller = (mode = "admin") => faturamentoUnificadoRouter.createCaller({ user: mode === "none" ? null : {
  id: mode === "cron" ? -1 : 1, role: mode === "user" ? "user" : "admin", isCron: mode === "cron", openId: "offline", name: "Sintético",
}, req: {}, res: {} } as TrpcContext);
const routes = [
  ["itensGlosadosDemonstrativo", { agrupamento: "guia" }],
  ["itensGlosadosDetalheGuiaDemonstrativo", { guia: "SYNTH" }],
  ["itensGlosadosDetalhePorItemDemonstrativo", { item: "SYNTH" }],
  ["itensGlosadosDetalhePorMotivoDemonstrativo", { codigoGlosa: "100" }],
  ["exportarPlanilhaRecursoDemonstrativo", {}],
] as const;
const scope = { estabelecimentoId: 7, convenioId: 8, competencias: ["2026-02"], datasPagto: ["2026-02-03"] };
beforeEach(() => { vi.resetAllMocks(); mocks.permission.mockResolvedValue(true); mocks.convenio.mockResolvedValue({ id: 8, estabelecimentoId: 7 }); mocks.read.mockResolvedValue([]); });
for (const [route, extra] of routes) {
  it.each(["todos", "recursar", "aceita", "pendente"])(`${route} encaminha %s só após autorização`, async decisao => {
    const input = { ...scope, ...extra, decisao };
    await (caller() as any)[route](input);
    expect(mocks.permission).toHaveBeenCalledWith(1, 7, "visualizar"); expect(mocks.convenio).toHaveBeenCalledWith(8);
    expect(mocks.read).toHaveBeenCalledWith(input);
    expect(mocks.convenio.mock.invocationCallOrder[0]).toBeLessThan(mocks.read.mock.invocationCallOrder[0]);
  });
  it(`${route} rejeita enum e recorte inválidos antes do serviço`, async () => {
    for (const input of [{ decisao: "aceitar" }, { decisao: "recurso_criado" }, { decisao: "recursar' OR 1=1" }, { estabelecimentoId: 0 }, { competencias: ["2026-13"] }]) {
      await expect((caller() as any)[route]({ ...scope, ...extra, decisao: "recursar", ...input })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mocks.read).not.toHaveBeenCalled(); expect(mocks.convenio).not.toHaveBeenCalled();
  });
  it(`${route} hospital/convênio negados e sessão cron sem consulta`, async () => {
    for (const mode of ["none", "cron"]) await expect((caller(mode) as any)[route]({ ...scope, ...extra, decisao: "todos" })).rejects.toMatchObject({ code: mode === "none" ? "UNAUTHORIZED" : "FORBIDDEN" });
    mocks.permission.mockResolvedValue(false);
    await expect((caller() as any)[route]({ ...scope, ...extra, decisao: "recursar" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    mocks.permission.mockResolvedValue(true); mocks.convenio.mockResolvedValue({ id: 8, estabelecimentoId: 9 });
    await expect((caller() as any)[route]({ ...scope, ...extra, decisao: "recursar" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.read).not.toHaveBeenCalled();
  });
  it.each(["permission", "convenio", "read"])(`${route} sanitiza falha %s`, async dependency => {
    mocks[dependency as "permission" | "convenio" | "read"].mockRejectedValue(new Error("PRIVATE_SYNTHETIC_SQL_SECRET"));
    const error = await (caller() as any)[route]({ ...scope, ...extra, decisao: "pendente" }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" }); expect(error.message).not.toContain("PRIVATE"); expect(error.cause).toBeUndefined();
  });
}

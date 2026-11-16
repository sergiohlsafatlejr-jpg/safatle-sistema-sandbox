import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  permission: vi.fn(), convenio: vi.fn(), getDb: vi.fn(),
  service: {
    itensGlosadosDemonstrativo: vi.fn(), itensGlosadosDetalheGuiaDemonstrativo: vi.fn(),
    itensGlosadosDetalhePorItemDemonstrativo: vi.fn(), itensGlosadosDetalhePorMotivoDemonstrativo: vi.fn(),
    salvarJustificativaDemonstrativo: vi.fn(), salvarValorRecursoDemonstrativo: vi.fn(), marcarGlosaAceitaDemonstrativo: vi.fn(),
    verificarGuiaFinalizadaECriarRecursos: vi.fn(), gerarJustificativasIADemonstrativo: vi.fn(), exportarPlanilhaRecursoDemonstrativo: vi.fn(),
  },
}));
vi.mock("./faturamentoUnificadoService", () => mocks.service);
vi.mock("./db", () => ({ getDb: mocks.getDb, getRawPool: vi.fn(), verificarPermissaoEstabelecimento: mocks.permission,
  getConvenioById: mocks.convenio, getLoteRecursoById: vi.fn(), getRecursoById: vi.fn(), verificarAcessoModulo: vi.fn() }));
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";
import { lerDemonstrativoComDecisao } from "./recursoGlosaDemonstrativoDecisaoLeitura";

function caller(mode: "admin" | "user" | "none" | "cron" = "admin") {
  return faturamentoUnificadoRouter.createCaller({
    user: mode === "none" ? null : { id: mode === "cron" ? -1 : 1, role: mode === "user" ? "user" : "admin", isCron: mode === "cron",
      openId: "synthetic-reader", name: "Synthetic Reader", email: "reader@example.test" },
    req: {}, res: {},
  } as unknown as TrpcContext);
}
const recorte = { estabelecimentoId: 7, convenioId: 8, competencia: "2026-01", competencias: ["2026-02", "2026-03"],
  dataPagto: "2026-01-01", datasPagto: ["2026-02-03", "2026-03-04"] };
const routes = [
  { name: "itensGlosadosDemonstrativo", key: { agrupamento: "guia" as const }, run: (api: ReturnType<typeof caller>, input: any) => api.itensGlosadosDemonstrativo(input) },
  { name: "itensGlosadosDetalheGuiaDemonstrativo", key: { guia: "G-1" }, run: (api: ReturnType<typeof caller>, input: any) => api.itensGlosadosDetalheGuiaDemonstrativo(input) },
  { name: "itensGlosadosDetalhePorItemDemonstrativo", key: { item: "4030" }, run: (api: ReturnType<typeof caller>, input: any) => api.itensGlosadosDetalhePorItemDemonstrativo(input) },
  { name: "itensGlosadosDetalhePorMotivoDemonstrativo", key: { codigoGlosa: "100" }, run: (api: ReturnType<typeof caller>, input: any) => api.itensGlosadosDetalhePorMotivoDemonstrativo(input) },
] as const;
const writes = ["salvarJustificativaDemonstrativo", "salvarValorRecursoDemonstrativo", "marcarGlosaAceitaDemonstrativo", "verificarGuiaFinalizadaECriarRecursos", "gerarJustificativasIADemonstrativo", "exportarPlanilhaRecursoDemonstrativo"] as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(true);
  mocks.convenio.mockResolvedValue({ id: 8, estabelecimentoId: 7 });
  for (const mock of Object.values(mocks.service)) mock.mockResolvedValue([]);
});

for (const route of routes) {
  describe(route.name, () => {
    it.each(["recursar", "aceitar"])("encaminha %s e recorte intactos só depois de autorização visualizar hospital/convênio", async decisaoAnalise => {
      const input = { ...recorte, ...route.key, decisaoAnalise };
      await route.run(caller(), input);
      expect(mocks.permission).toHaveBeenCalledWith(1, 7, "visualizar");
      expect(mocks.convenio).toHaveBeenCalledWith(8);
      expect(mocks.service[route.name]).toHaveBeenCalledWith(input);
      expect(mocks.permission.mock.invocationCallOrder[0]).toBeLessThan(mocks.service[route.name].mock.invocationCallOrder[0]);
      expect(mocks.convenio.mock.invocationCallOrder[0]).toBeLessThan(mocks.service[route.name].mock.invocationCallOrder[0]);
      for (const name of writes) expect(mocks.service[name]).not.toHaveBeenCalled();
      expect(mocks.getDb).not.toHaveBeenCalled();
    });
    it("sem parâmetro mantém contrato e caminho legados sem novas consultas de convênio", async () => {
      const input = { ...recorte, ...route.key };
      await route.run(caller(), input);
      expect(mocks.service[route.name]).toHaveBeenCalledWith(input);
      expect(mocks.permission).not.toHaveBeenCalled();
      expect(mocks.convenio).not.toHaveBeenCalled();
    });
    it.each([null, "", "Sim", "Não", "auto_recursar", "auto_aceitar", "recursar' OR 1=1 --"])("enum rejeita %s sem ler serviço ou convênio", async decisaoAnalise => {
      await expect(route.run(caller(), { ...recorte, ...route.key, decisaoAnalise })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
      expect(mocks.permission).not.toHaveBeenCalled();
      expect(mocks.convenio).not.toHaveBeenCalled();
    });
    it.each(["none", "cron"] as const)("%s não pode acessar a query", async mode => {
      await expect(route.run(caller(mode), { ...recorte, ...route.key, decisaoAnalise: "recursar" }))
        .rejects.toMatchObject({ code: mode === "none" ? "UNAUTHORIZED" : "FORBIDDEN" });
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
      expect(mocks.convenio).not.toHaveBeenCalled();
    });
    it.each(["admin", "user"] as const)("%s sem visualizar hospital é bloqueado antes de dados", async mode => {
      mocks.permission.mockResolvedValue(false);
      await expect(route.run(caller(mode), { ...recorte, ...route.key, decisaoAnalise: "aceitar" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
      expect(mocks.convenio).not.toHaveBeenCalled();
      for (const [, , permission] of mocks.permission.mock.calls) expect(permission).toBe("visualizar");
    });
    it("não-admin autorizado continua restrito à leitura", async () => {
      await route.run(caller("user"), { ...recorte, ...route.key, decisaoAnalise: "recursar" });
      expect(mocks.service[route.name]).toHaveBeenCalledTimes(1);
      for (const [, , permission] of mocks.permission.mock.calls) expect(permission).toBe("visualizar");
    });
    it("convênio de outro hospital é bloqueado inclusive para admin", async () => {
      mocks.convenio.mockResolvedValue({ id: 8, estabelecimentoId: 99 });
      await expect(route.run(caller(), { ...recorte, ...route.key, decisaoAnalise: "aceitar" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
    });
    it("convênio ausente não é substituído por todos", async () => {
      mocks.convenio.mockResolvedValue(null);
      await expect(route.run(caller(), { ...recorte, ...route.key, decisaoAnalise: "recursar" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
    });
    it("convênio global continua permitido pelo contrato existente", async () => {
      mocks.convenio.mockResolvedValue({ id: 8, estabelecimentoId: null });
      await route.run(caller(), { ...recorte, ...route.key, decisaoAnalise: "recursar" });
      expect(mocks.service[route.name]).toHaveBeenCalledTimes(1);
    });
    it("convênio omitido valida hospital sem inventar convênio ou perder filtro", async () => {
      await route.run(caller(), { estabelecimentoId: 7, ...route.key, decisaoAnalise: "aceitar" });
      expect(mocks.permission).toHaveBeenCalledWith(1, 7, "visualizar");
      expect(mocks.convenio).not.toHaveBeenCalled();
      expect(mocks.service[route.name]).toHaveBeenCalledWith({ estabelecimentoId: 7, ...route.key, decisaoAnalise: "aceitar" });
    });
    it.each(["leitura", "convênio", "permissão"])("sanitiza falha sintética de %s sem cause ou dados do driver", async stage => {
      const syntheticError = new Error("SYNTHETIC_PRIVATE_DRIVER_DETAIL sql SELECT patient-token mysql://synthetic-secret");
      if (stage === "leitura") mocks.service[route.name].mockRejectedValue(syntheticError);
      if (stage === "convênio") mocks.convenio.mockRejectedValue(syntheticError);
      if (stage === "permissão") mocks.permission.mockRejectedValue(syntheticError);
      const error = await route.run(caller(), { ...recorte, ...route.key, decisaoAnalise: "recursar" }).catch(e => e);
      expect(error.code).toBe("INTERNAL_SERVER_ERROR");
      expect(error.message).toBe("Não foi possível consultar as decisões registradas");
      expect(error.cause).toBeUndefined();
      expect(error.message).not.toMatch(/SYNTHETIC_PRIVATE|mysql:|patient-token|SELECT/);
      for (const name of writes) expect(mocks.service[name]).not.toHaveBeenCalled();
    });
    it("sanitiza falha do driver na permissão automática de não-admin sem contornar protectedProcedure", async () => {
      mocks.permission.mockRejectedValue(new Error("SYNTHETIC_PRIVATE_DRIVER_DETAIL mysql://synthetic-secret"));
      const error = await route.run(caller("user"), { ...recorte, ...route.key, decisaoAnalise: "aceitar" }).catch(e => e);
      expect(error.code).toBe("INTERNAL_SERVER_ERROR");
      expect(error.message).toBe("Não foi possível consultar as decisões registradas");
      expect(error.cause).toBeUndefined();
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
      expect(mocks.convenio).not.toHaveBeenCalled();
    });
    it("calendário/IDs inválidos são rejeitados antes das novas leituras", async () => {
      for (const extra of [{ estabelecimentoId: 0 }, { convenioId: -1 }, { competencias: ["2026-13"] }, { datasPagto: ["2026-02-29"] }]) {
        await expect(route.run(caller(), { ...recorte, ...route.key, ...extra, decisaoAnalise: "recursar" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      }
      expect(mocks.service[route.name]).not.toHaveBeenCalled();
      expect(mocks.permission).not.toHaveBeenCalled();
    });
  });
}

describe("helper falha fechado fora do router", () => {
  it("decisão inválida não vira legado ou recorte amplo", async () => {
    const read = vi.fn();
    await expect(lerDemonstrativoComDecisao(1, { estabelecimentoId: 7, decisaoAnalise: "auto_recursar" as any }, read)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(read).not.toHaveBeenCalled();
  });
  it("sem parâmetro preserva também o erro legado", async () => {
    const error = new Error("synthetic-legacy-error");
    await expect(lerDemonstrativoComDecisao(1, { estabelecimentoId: 7 }, async () => { throw error; })).rejects.toBe(error);
  });
});

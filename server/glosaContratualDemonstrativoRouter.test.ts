import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import type { TrpcContext } from "./_core/context";
import { MAX_RECEBIMENTO_IDS_DEMONSTRATIVO } from "../shared/recursoGlosaDemonstrativoFiltros";
const m = vi.hoisted(() => ({ access: vi.fn(), db: vi.fn(), permission: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.db, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: m.access }));
vi.mock("./faturamentoUnificadoService", () => ({}));
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";
const user = { id: 1, openId: "synthetic", name: "Fictício", role: "admin" };
const caller = (u: any = user) => faturamentoUnificadoRouter.createCaller({ user: u, req: {}, res: {} } as TrpcContext);
const input = { estabelecimentoId: 7, recebimentoIds: [11], convenioId: 8, competencias: ["2025-06"], datasPagto: ["2025-06-01"], guia: "SINTETICA" };
beforeEach(() => { vi.clearAllMocks(); m.access.mockResolvedValue(undefined); m.permission.mockResolvedValue(true); m.db.mockResolvedValue({ transaction: async (fn: any) => fn({ execute: async () => [[]] }) }); });
describe("PR184 router", () => {
  it("exige sessão e bloqueia identidade cron", async () => {
    await expect(caller(null).aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller({ ...user, isCron: true }).aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(m.db).not.toHaveBeenCalled();
  });
  it("nega edição antes de obter banco", async () => {
    m.access.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Sem permissão" }));
    await expect(caller().aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.db).not.toHaveBeenCalled();
  });
  it("verifica permissão do hospital para não-admin", async () => {
    m.permission.mockResolvedValue(false);
    await expect(caller({ ...user, role: "user" }).aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.db).not.toHaveBeenCalled();
  });
  it.each([{ estabelecimentoId: 0 }, { recebimentoIds: [] }, { recebimentoIds: [NaN] }, { competencias: ["2025-13"] }, { datasPagto: ["2025-02-30"] }, { convenioId: 0 }, { valor: 100 }, { classificacaoContrato: "glosa_indevida" }, { sobrescreverJustificativa: true, recebimentoIds: [11, 12] }])("recusa entrada insegura %j", async over => {
    await expect(caller().aplicarSugestaoContratualDemonstrativo({ ...input, ...over } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.db).not.toHaveBeenCalled();
  });
  it("mantém limite compartilhado sem truncar silenciosamente", async () => {
    await expect(caller().aplicarSugestaoContratualDemonstrativo({ ...input, recebimentoIds: Array.from({ length: MAX_RECEBIMENTO_IDS_DEMONSTRATIVO + 1 }, (_, i) => i + 1) })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.db).not.toHaveBeenCalled();
  });
  it("propaga o recorte e exige edição novamente na conexão transacional", async () => {
    const execute = vi.fn(async () => [[]]); const tx = { execute }; m.db.mockResolvedValue({ transaction: async (fn: any) => fn(tx) });
    const result = await caller().aplicarSugestaoContratualDemonstrativo(input);
    expect(result).toMatchObject({ aplicados: 0, ignorados: { nao_encontrado: 1 } });
    expect(m.access).toHaveBeenNthCalledWith(1, 1, 7, "editar"); expect(m.access).toHaveBeenNthCalledWith(2, 1, 7, "editar", tx);
  });
  it("não vaza erro de banco ausente ou driver", async () => {
    m.db.mockResolvedValue(null); await expect(caller().aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível aplicar a fundamentação contratual; nenhuma alteração foi confirmada" });
    m.db.mockRejectedValue(new Error("mysql://secret/private SQL")); await expect(caller().aplicarSugestaoContratualDemonstrativo(input)).rejects.toMatchObject({ message: "Não foi possível aplicar a fundamentação contratual; nenhuma alteração foi confirmada" });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import type { TrpcContext } from "./_core/context";
const m = vi.hoisted(() => ({ hospital: vi.fn(), convenio: vi.fn(), permission: vi.fn(), db: vi.fn(), recursar: vi.fn(), lista: vi.fn(), guia: vi.fn(), item: vi.fn(), motivo: vi.fn(), exportar: vi.fn(), replicar: vi.fn(), finalizar: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.db, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: m.hospital, exigirConvenioDoEstabelecimento: m.convenio }));
vi.mock("./recursarItensMarcadosDemonstrativo", async original => ({ ...await original<any>(), recursarItensMarcadosDemonstrativo: m.recursar }));
vi.mock("./faturamentoUnificadoService", () => ({ itensGlosadosDemonstrativo: m.lista, itensGlosadosDetalheGuiaDemonstrativo: m.guia, itensGlosadosDetalhePorItemDemonstrativo: m.item, itensGlosadosDetalhePorMotivoDemonstrativo: m.motivo, exportarPlanilhaRecursoDemonstrativo: m.exportar, replicarJustificativasDemonstrativo: m.replicar, verificarGuiaFinalizadaECriarRecursos: m.finalizar }));
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";
const user = { id: 1, openId: "synthetic", name: "Fictício", role: "admin" };
const caller = (u: any = user) => faturamentoUnificadoRouter.createCaller({ user: u, req: {}, res: {} } as TrpcContext);
const input = { estabelecimentoId: 7, convenioId: 8, recebimentoIds: [11], competencias: ["2025-06"], datasPagto: ["2025-06-01"], protocolo: "00012", guia: "G", item: "X", codigoGlosa: "100" };
const result = { success: true, aplicados: 0, ignorados: { foraDoRecorte: 1, naoAceitos: 0, pagosOuConflito: 0, vinculados: 0 } };
beforeEach(() => { vi.clearAllMocks(); m.hospital.mockResolvedValue(undefined); m.convenio.mockResolvedValue(undefined); m.permission.mockResolvedValue(true); m.db.mockResolvedValue({ transaction: vi.fn() }); m.recursar.mockResolvedValue(result); });
describe("contrato recursarItensMarcadosDemonstrativo", () => {
  it.each([null, { ...user, isCron: true }])("não permite sessão ausente/cron", async u => {
    await expect(caller(u).recursarItensMarcadosDemonstrativo(input)).rejects.toThrow(); expect(m.db).not.toHaveBeenCalled(); expect(m.recursar).not.toHaveBeenCalled();
  });
  it("nega edição/convênio antes de obter banco e não vaza detalhes privados", async () => {
    m.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "DADO_PRIVADO" }));
    await expect(caller().recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: "Sem acesso à reversão no escopo informado" }); expect(m.db).not.toHaveBeenCalled();
    m.hospital.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" })); await expect(caller().recursarItensMarcadosDemonstrativo({ ...input, convenioId: undefined })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.db).not.toHaveBeenCalled();
  });
  it("não-admin precisa visualizar e editar", async () => {
    m.permission.mockResolvedValue(false); await expect(caller({ ...user, role: "user" }).recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.recursar).not.toHaveBeenCalled();
  });
  it("usuário somente leitura não chega ao banco mesmo com visualização permitida", async () => {
    m.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" }));
    await expect(caller({ ...user, role: "user" }).recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(m.convenio).toHaveBeenCalledWith(1, 8, 7, "editar"); expect(m.db).not.toHaveBeenCalled(); expect(m.recursar).not.toHaveBeenCalled();
  });
  it("sanitiza falha da permissão automática anterior ao handler", async () => {
    m.permission.mockRejectedValue(new Error("PRIVATE_SQL_SECRET")); await expect(caller({ ...user, role: "user" }).recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.not.stringContaining("PRIVATE_SQL_SECRET") });
  });
  it("encaminha contrato/trim e zero aplicado sem converter em contagem falsa", async () => {
    expect(await caller().recursarItensMarcadosDemonstrativo({ ...input, protocolo: " 00012 " })).toEqual(result);
    expect(m.recursar).toHaveBeenCalledWith(expect.anything(), { ...input, userId: 1 }); expect(m.convenio).toHaveBeenCalledWith(1, 8, 7, "editar"); expect(m.finalizar).not.toHaveBeenCalled();
  });
  it("preserva contagens reais de aceitos/pendentes e no-op legado sem acionar replicação", async () => {
    const mixed = { success: true, aplicados: 2, ignorados: { foraDoRecorte: 0, naoAceitos: 1, pagosOuConflito: 0, vinculados: 0 } };
    m.recursar.mockResolvedValue(mixed);
    expect(await caller().recursarItensMarcadosDemonstrativo({ ...input, recebimentoIds: [11, 12, 13] })).toEqual(mixed);
    expect(m.finalizar).not.toHaveBeenCalled(); expect(m.replicar).not.toHaveBeenCalled(); expect(m.recursar).toHaveBeenCalledTimes(1);
  });
  it.each([{ recebimentoIds: [] }, { recebimentoIds: [0] }, { recebimentoIds: Array.from({ length: 501 }, (_, i) => i + 1) }, { protocolo: " " }, { protocolo: "a".repeat(51) }, { competencia: "2025-06" }, { fonte: "xml" }, { valor: 100 }, { classificacao_glosa: "pendente" }, { glosa_aceita: 0 }, { justificativa: "Texto" }, { datasPagto: ["2025-02-30"] }])("rejeita entrada inválida %j antes de acesso a dados", async over => {
    await expect(caller().recursarItensMarcadosDemonstrativo({ ...input, ...over } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(m.db).not.toHaveBeenCalled();
  });
  it("banco ausente/erro/commit incerto não retornam success ou repetem ação", async () => {
    m.db.mockResolvedValue(null); await expect(caller().recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.not.stringContaining("nenhuma alteração") });
    m.db.mockResolvedValue({}); m.recursar.mockRejectedValue(new Error("PRIVATE_COMMIT_UNCERTAIN"));
    await expect(caller().recursarItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.not.stringContaining("PRIVATE") }); expect(m.recursar).toHaveBeenCalledTimes(1);
  });
  it("pick preserva protocolo em lista/detalhes/exportação e recorte imperativo de replicação", async () => {
    const p = { estabelecimentoId: 7, protocolo: " 00012 " }; const api = caller();
    await api.itensGlosadosDemonstrativo({ ...p, agrupamento: "guia" }); await api.itensGlosadosDetalheGuiaDemonstrativo({ ...p, guia: "G" }); await api.itensGlosadosDetalhePorItemDemonstrativo({ ...p, item: "X" }); await api.itensGlosadosDetalhePorMotivoDemonstrativo({ ...p, codigoGlosa: "100" }); await api.exportarPlanilhaRecursoDemonstrativo(p); await api.replicarJustificativasDemonstrativo({ ...p, justificativa: "J", recebimentoIds: [11] });
    for (const fn of [m.lista, m.guia, m.item, m.motivo, m.exportar, m.replicar]) expect(fn).toHaveBeenCalledWith(expect.objectContaining({ estabelecimentoId: 7, protocolo: "00012" }));
  });
});

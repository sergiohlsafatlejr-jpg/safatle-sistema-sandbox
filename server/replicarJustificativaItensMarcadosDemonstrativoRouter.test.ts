import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import type { TrpcContext } from "./_core/context";
const m = vi.hoisted(() => ({ hospital: vi.fn(), convenio: vi.fn(), permission: vi.fn(), db: vi.fn(), copiar: vi.fn(), legado: vi.fn(), finalizar: vi.fn(), recursar: vi.fn(), ia: vi.fn() }));
vi.mock("./db", () => ({ getDb: m.db, verificarPermissaoEstabelecimento: m.permission }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: m.hospital, exigirConvenioDoEstabelecimento: m.convenio }));
vi.mock("./replicarJustificativaItensMarcadosDemonstrativo", async original => ({ ...await original<any>(), replicarJustificativaItensMarcadosDemonstrativo: m.copiar }));
vi.mock("./faturamentoUnificadoService", () => ({ replicarJustificativasDemonstrativo: m.legado, verificarGuiaFinalizadaECriarRecursos: m.finalizar, gerarJustificativasIADemonstrativo: m.ia }));
vi.mock("./recursarItensMarcadosDemonstrativo", async original => ({ ...await original<any>(), recursarItensMarcadosDemonstrativo: m.recursar }));
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";
const user = { id: 1, openId: "synthetic", name: "Fictício", role: "admin" };
const caller = (u: any = user) => faturamentoUnificadoRouter.createCaller({ user: u, req: {}, res: {} } as TrpcContext);
const input = { estabelecimentoId: 7, convenioId: 8, recebimentoIds: [11], fonteRecebimentoId: 10,
  justificativaEsperada: "  Texto salvo\n  ", competencias: ["2025-06"], datasPagto: ["2025-06-01"], protocolo: "00012", guia: "G", item: "X", codigoGlosa: "100" };
const result = { success: true, aplicados: 0, ignorados: { foraDoRecorte: 1, fonte: 0, aceitos: 0, pagosOuConflito: 0, vinculados: 0, somenteLeitura: 0, estadoDesconhecido: 0, mesmaJustificativa: 0, justificativaExistente: 0 } };
beforeEach(() => { vi.clearAllMocks(); m.hospital.mockResolvedValue(undefined); m.convenio.mockResolvedValue(undefined); m.permission.mockResolvedValue(true); m.db.mockResolvedValue({ transaction: vi.fn() }); m.copiar.mockResolvedValue(result); });
describe("nova rota replicarJustificativaItensMarcadosDemonstrativo", () => {
  it.each([null, { ...user, isCron: true }, { ...user, id: 0 }])("não permite sessão ausente/cron/inválida", async u => {
    await expect(caller(u).replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toThrow(); expect(m.db).not.toHaveBeenCalled(); expect(m.copiar).not.toHaveBeenCalled();
  });
  it("preserva texto exato e envia schema estrito/default sem acionar legado ou outras ações", async () => {
    expect(await caller().replicarJustificativaItensMarcadosDemonstrativo({ ...input, protocolo: " 00012 " })).toEqual(result);
    expect(m.copiar).toHaveBeenCalledWith(expect.anything(), { ...input, userId: 1, sobrescreverExistentes: false });
    expect(m.convenio).toHaveBeenCalledWith(1, 8, 7, "editar");
    for (const f of [m.legado, m.finalizar, m.recursar, m.ia]) expect(f).not.toHaveBeenCalled();
  });
  it("sobrescrever exige boolean true explícito", async () => {
    await caller().replicarJustificativaItensMarcadosDemonstrativo({ ...input, sobrescreverExistentes: true });
    expect(m.copiar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sobrescreverExistentes: true }));
  });
  it("nega acesso antes de obter banco, sanitizando inclusive permissão custom", async () => {
    m.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "PRIVATE_RECORD" }));
    await expect(caller().replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: "Sem acesso à replicação no escopo informado" }); expect(m.db).not.toHaveBeenCalled();
    m.hospital.mockRejectedValue(new Error("PRIVATE_SQL"));
    await expect(caller().replicarJustificativaItensMarcadosDemonstrativo({ ...input, convenioId: undefined })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.not.stringContaining("PRIVATE") }); expect(m.db).not.toHaveBeenCalled();
  });
  it("não-admin precisa permissão visualizar e editar", async () => {
    m.permission.mockResolvedValue(false);
    await expect(caller({ ...user, role: "user" }).replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.copiar).not.toHaveBeenCalled();
    m.permission.mockResolvedValue(true); m.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" }));
    await expect(caller({ ...user, role: "user" }).replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(m.copiar).not.toHaveBeenCalled();
  });
  it("envoltório sanitiza erro de driver na permissão automática anterior ao handler", async () => {
    m.permission.mockRejectedValue(new Error("PRIVATE_SQL_SECRET"));
    await expect(caller({ ...user, role: "user" }).replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível confirmar a replicação. Atualize os dados antes de tentar novamente" });
    expect(m.db).not.toHaveBeenCalled();
  });
  it.each([{ recebimentoIds: [] }, { recebimentoIds: [0] }, { recebimentoIds: Array.from({ length: 501 }, (_, i) => i + 1) },
    { fonteRecebimentoId: undefined }, { fonteRecebimentoId: 0 }, { justificativaEsperada: " " }, { justificativaEsperada: "😀".repeat(16384) },
    { sobrescreverExistentes: "true" }, { competencia: "2025-06" }, { fonte: "xml" }, { valor: 100 }, { justificativa: "arbitrária" },
    { protocolo: " " }, { datasPagto: ["2025-02-30"] }, { decisao: "invalida" },
  ])("rejeita input inválido sem divulgar conteúdo %j", async over => {
    await expect(caller().replicarJustificativaItensMarcadosDemonstrativo({ ...input, ...over } as any)).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Recorte, fonte ou seleção inválidos para replicação" }); expect(m.db).not.toHaveBeenCalled();
  });
  it.each([new Error("PRIVATE_WRITE_ERROR"), new Error("PRIVATE_COMMIT_UNCERTAIN"), new TRPCError({ code: "FORBIDDEN", message: "PRIVATE_ACCESS" })])("erros transacionais são sanitizados sem retry", async error => {
    m.copiar.mockRejectedValue(error);
    await expect(caller().replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ message: expect.not.stringContaining("PRIVATE") }); expect(m.copiar).toHaveBeenCalledTimes(1);
  });
  it("banco indisponível não retorna sucesso ou afirma rollback", async () => {
    m.db.mockResolvedValue(null);
    await expect(caller().replicarJustificativaItensMarcadosDemonstrativo(input)).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR", message: expect.not.stringContaining("nenhuma alteração") }); expect(m.copiar).not.toHaveBeenCalled();
  });
});

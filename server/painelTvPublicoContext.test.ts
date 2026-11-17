import { beforeEach, describe, expect, it, vi } from "vitest";
const { autenticar } = vi.hoisted(() => ({ autenticar: vi.fn() }));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: autenticar } }));
import { createContext } from "./_core/context";
import { contemConsultaPublicaTv } from "./painelTvPublicoContext";
function request(path: string) {
  return { req: { path, method: "POST", headers: { cookie: "synthetic-session-only" }, body: { token: "synthetic-invalid-token" } }, res: { setHeader: vi.fn() } } as unknown as Parameters<typeof createContext>[0];
}
beforeEach(() => { autenticar.mockReset(); });
describe("contexto público TV sem efeitos de sessão", () => {
  for (const path of ["/fabricaPainelTvPublico.consultarIndicadores", "/api/trpc/fabricaPainelTvPublico.consultarIndicadores", "/fabricaPainelTvPublico.consultarIndicadores?batch=1", "/fabricaPainelTvPublico%2EconsultarIndicadores", "/segmento/fabricaPainelTvPublico.consultarIndicadores", "/segmento/fabricaPainelTvPublico.consultarIndicadores,fabricaFaturamento.listarContas"]) {
    it(`não autentica cookie nem escreve lastSignedIn: ${path}`, async () => {
      autenticar.mockImplementation(() => { throw new Error("Não pode autenticar/escrever nesta rota"); });
      const opts = request(path);
      expect((await createContext(opts)).user).toBeNull();
      expect(autenticar).not.toHaveBeenCalled();
      expect(opts.res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
      expect(opts.res.setHeader).toHaveBeenCalledWith("Referrer-Policy", "no-referrer");
      expect(opts.res.setHeader).toHaveBeenCalledWith("X-Robots-Tag", "noindex,nofollow");
    });
  }
  it("batch misto não herda identidade e não aciona escrita incidental", async () => {
    const ctx = await createContext(request("/fabricaPainelTvPublico.consultarIndicadores,fabricaFaturamento.listarContas"));
    expect(ctx.user).toBeNull();
    expect(autenticar).not.toHaveBeenCalled();
  });
  for (const path of ["/fabricaPainelTvPublico.emitirLink", "/fabricaFaturamento.resumoSetores", "/fabricaPainelTvPublico.consultarIndicadoresExtra", "/auth.me,fabricaFaturamento.resumoSetores"]) {
    it(`preserva autenticação do portal privado: ${path}`, async () => {
      const user = { id: 123, role: "admin", estabelecimentoId: 456 };
      autenticar.mockResolvedValue(user);
      const ctx = await createContext(request(path));
      expect(ctx.user).toBe(user);
      expect(ctx.estabelecimentoId).toBe(456);
      expect(autenticar).toHaveBeenCalledTimes(1);
    });
  }
  it("caminhos inválidos e sufixos não ampliam a exceção", () => {
    for (const path of [null, undefined, "/%ZZ", "/fabricaPainelTvPublico.consultarIndicadores/extra"]) expect(contemConsultaPublicaTv(path)).toBe(false);
  });
});

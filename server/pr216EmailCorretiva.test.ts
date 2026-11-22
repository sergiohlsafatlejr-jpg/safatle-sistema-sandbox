import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ logs: [] as any[], sends: 0, failClaim: false, failUpdate: false, crash: false, smtpOk: false, enabled: false }));
vi.mock("./_core/env", () => ({ ENV: { get relatoriosInteligentesCronEnabled() { return state.enabled; } } }));
vi.mock("./db", () => ({ getDb: async () => db }));
const db: any = {
  transaction: async (fn: any) => { if (state.failClaim) throw new Error("CLAIM_LOG_FAILURE"); return fn(db); },
  select: () => { const b: any = { from: () => b, where: () => b, limit: () => b, then: (ok: any) => Promise.resolve(state.logs).then(ok) }; return b; },
  insert: () => ({ values: async (row: any) => {
    if (state.logs.some(l => l.chaveIdempotencia === row.chaveIdempotencia)) throw Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" });
    state.logs.push(row);
  } }),
  update: () => ({ set: (payload: any) => ({ where: async () => { if (state.failUpdate) throw new Error("ACK_LOG_FAILURE"); Object.assign(state.logs[0], payload); return [{ affectedRows: 1 }]; } }) }),
};
vi.mock("./emailService", () => ({ enviarEmail: async () => { ++state.sends; if (state.crash) throw new Error("CRASH_POS_SMTP"); return { ok: state.smtpOk, error: "SMTP_SINTETICO", messageId: "SINTETICO" }; } }));
vi.mock("./painelBiPersonalizadoService", () => ({ obterConfiguracaoBiCliente: async () => ({}) }));
vi.mock("./services/relatoriosInteligentes/rbacRelatoriosService", () => ({ carregarIdentidadeUsuarioAtivo: async () => null, verificarPermissaoRelatorioInteligente: async () => true }));
vi.mock("./services/relatoriosInteligentes/relatorioExecutivoPdfService", () => ({ construirHtmlExecutivoRelatorio: () => "SINTETICO", renderizarPdfRelatorioInteligente: async () => ({ fileName: "s.pdf", buffer: Buffer.from("MOCK") }) }));
vi.mock("./services/relatoriosInteligentes/relatoriosInteligentesEngine", () => ({ validarAutorizacaoSnapshotAtual: async () => {}, isMissingRelatoriosInteligentesTableError: () => false, gerarRelatorioInteligente: async () => ({ snapshot: { estabelecimentoId: 10, titulo: "S", estabelecimentoNome: "S", competenciaReferencia: "2026/10" }, feedback: { resumoExecutivo: "S" } }) }));
import { enviarRelatorioInteligentePorEmail, processarAssinaturasRelatoriosAgendadas, verificarEntregaJaProcessada } from "./services/relatoriosInteligentes/assinaturasSchedulerService";
const params = { userDestinatario: { id: 42, role: "user", email: "synthetic@example.invalid" }, parametrosRelatorio: { estabelecimentoId: 10, tipoRelatorio: "glosas_bi" as const, modoFonte: "AUTO" as const, criterioPeriodo: "AUTO" as const, forcarRegeracao: false }, chaveIdempotencia: "auto_mail:77:glosas_bi:2026-11" };
beforeEach(() => { Object.assign(state, { logs: [], sends: 0, failClaim: false, failUpdate: false, crash: false, smtpOk: false, enabled: false }); });
describe("F05 claim persistente; SMTP mockado", () => {
  it("processor desligado mesmo chamado diretamente", async () => { await processarAssinaturasRelatoriosAgendadas(); expect(state.logs).toEqual([]); expect(state.sends).toBe(0); });
  it("falha de claim impede SMTP", async () => { state.failClaim = true; await expect(enviarRelatorioInteligentePorEmail(params)).rejects.toThrow("CLAIM_LOG_FAILURE"); expect(state.sends).toBe(0); });
  it("erro inicial consome chave; ciclos posteriores não reenviam", async () => {
    expect((await enviarRelatorioInteligentePorEmail(params)).ok).toBe(false);
    state.smtpOk = true;
    expect((await enviarRelatorioInteligentePorEmail(params)).ok).toBe(false);
    expect((await enviarRelatorioInteligentePorEmail(params)).ok).toBe(false);
    expect(state.sends).toBe(1); expect(state.logs).toHaveLength(1); expect(state.logs[0].status).toBe("erro"); expect(await verificarEntregaJaProcessada(params.chaveIdempotencia)).toBe(true);
  });
  it("claim concorrente permite somente uma tentativa", async () => {
    state.smtpOk = true; const result = await Promise.all([enviarRelatorioInteligentePorEmail(params), enviarRelatorioInteligentePorEmail(params)]);
    expect(state.sends).toBe(1); expect(result.filter(r => r.ok)).toHaveLength(1); expect(state.logs[0].status).toBe("enviado");
  });
  it("crash após SMTP conserva claim sem retry", async () => {
    state.crash = true; await expect(enviarRelatorioInteligentePorEmail(params)).rejects.toThrow("CRASH_POS_SMTP"); state.crash = false;
    expect((await enviarRelatorioInteligentePorEmail(params)).ok).toBe(false); expect(state.sends).toBe(1); expect(state.logs[0].detalheErro).toMatch(/^CLAIM_AMBIGUO:/);
  });
  it("falha de confirmação após sucesso não permite duplicar", async () => {
    state.smtpOk = true; state.failUpdate = true; await expect(enviarRelatorioInteligentePorEmail(params)).rejects.toThrow("ACK_LOG_FAILURE"); state.failUpdate = false;
    expect((await enviarRelatorioInteligentePorEmail(params)).ok).toBe(false); expect(state.sends).toBe(1); expect(state.logs[0].status).toBe("erro");
  });
});

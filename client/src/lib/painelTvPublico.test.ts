import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createTRPCUntypedClient, httpBatchLink } from "@trpc/client";
import { criarLinkPainelTv, erroPermanentePainelTv, escopoEmissaoPainelTv, iniciarPollingPainelTv, isPainelTvPublicoPath, PAINEL_TV_REQUEST_MAX_MS, PainelTvOperacaoAtual, parsePainelTvHash, type PainelTvPublicoIndicadores } from "./painelTvPublico";

const fixture = (): PainelTvPublicoIndicadores => ({ hospitalNome: "Hospital Fictício", competencia: "2026-11", updatedAt: Date.now(), expiresAt: Date.now() + 86_400_000, totalContas: 1200, valorTotal: 900000, totalFaturadas: 800, totalEnviadas: 700, metaContas: 1000, metaValor: 1200000, vencidas25d: 12, sla60h: 20, devolvidasErro: 5, setores: [] });
const deferred = <T>() => { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const clock = () => { vi.useFakeTimers(); vi.setSystemTime(1_800_000_000_000); };
const flush = () => vi.advanceTimersByTimeAsync(0);
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("TV pública segura", () => {
  it("aceita somente a rota exata, não prefixos nem subrotas", () => {
    expect(isPainelTvPublicoPath("/painel-tv")).toBe(true);
    for (const path of ["/painel-tv/", "/painel-tv-privado", "/painel-tv/contas", "/fabrica-faturamento"]) expect(isPainelTvPublicoPath(path)).toBe(false);
  });
  it("lê chave apenas do fragmento e rejeita entradas incompletas/malformadas", () => {
    expect(parsePainelTvHash("#chave=ficticio_0123456789")).toEqual({ token: "ficticio_0123456789", estado: "valido" });
    expect(parsePainelTvHash("").estado).toBe("ausente");
    for (const hash of ["#chave=", "#chave=%", "#chave=curta", "#chave=ficticio_0123456789&outro=1", "#outra=ficticio_0123456789", "#chave=%20ficticio_0123456789", "#chave=ficticio.0123456789", "#chave=" + "x".repeat(1201)]) expect(parsePainelTvHash(hash).estado).toBe("invalido");
  });
  it("monta link no fragmento e nunca nos parâmetros de consulta", () => {
    const url = new URL(criarLinkPainelTv("https://hospital.exemplo", "chave-ficticia_0123456789"));
    expect(url.pathname).toBe("/painel-tv"); expect(url.search).toBe(""); expect(url.hash).toBe("#chave=chave-ficticia_0123456789");
  });
  it("aba Todos emite escopo explícito, sem ID hospitalar omitido no legado", () => {
    expect(escopoEmissaoPainelTv(undefined, "2026-11")).toEqual({ escopo: "todos", competencia: "2026-11" });
  });
  it("preserva hospital positivo específico e rejeita null, IDs inválidos e central", () => {
    expect(escopoEmissaoPainelTv(123, "2026-11")).toEqual({ hospitalEstabelecimentoId: 123, competencia: "2026-11" });
    for (const id of [0, -1, 1.2, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, 2160001]) expect(escopoEmissaoPainelTv(id, "2026-11")).toBeNull();
    for (const id of [null, "123", "todos", false, {}, []]) expect(escopoEmissaoPainelTv(id as unknown as number, "2026-11")).toBeNull();
  });
  it("valida competência antes de aceitar hospital único ou Todos", () => {
    for (const id of [undefined, 123]) {
      for (const mes of ["", "0000-01", "2026-00", "2026-13", "2026-1", "2026-11-01", " 2026-11", "2026-11 "]) expect(escopoEmissaoPainelTv(id, mes)).toBeNull();
      for (const mes of ["2026-01", "2026-12"]) expect(escopoEmissaoPainelTv(id, mes)).not.toBeNull();
    }
  });
  it("invalida emissões e clipboard tardios ao fechar/trocar escopo", () => {
    const atual = new PainelTvOperacaoAtual(); const emissao = atual.iniciar(); expect(atual.vigente(emissao)).toBe(true);
    atual.invalidar(); expect(atual.vigente(emissao)).toBe(false);
    const copia = atual.iniciar(); atual.invalidar(); expect(atual.vigente(copia)).toBe(false);
  });
  it("entrada standalone não monta provider privado; página usa client mutate com signal e sem auth/query", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    expect(main).toContain('isPainelTvPublicoPath(window.location.pathname)');
    expect(main).toContain('{paginaTvPublica ? <PainelTvPublico /> : (');
    expect(main).toContain('credentials: paginaTvPublica ? "omit" : "include"');
    const page = readFileSync(new URL("../pages/PainelTvPublico.tsx", import.meta.url), "utf8");
    const codigo = page.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    expect(codigo).toContain('trpc.useUtils()');
    expect(codigo).toContain('client.current.fabricaPainelTvPublico.consultarIndicadores.mutate({ token }, { signal })');
    expect(codigo).not.toContain('mutateAsync'); expect(codigo).not.toContain('.useQuery('); expect(codigo).not.toContain('useAuth(');
    expect(codigo).not.toMatch(/(?:localStorage|sessionStorage|console\.|startLogin|DashboardLayout)/);
    expect(codigo).toContain('(data, estado) => setResultado({ data, estado })');
  });
});

describe("polling público: deadline, validade e cancelamento", () => {
  it("publica carregando e inicia imediatamente com AbortSignal real", () => {
    clock(); const consultar = vi.fn(() => new Promise<PainelTvPublicoIndicadores>(() => {})); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar);
    expect(publicar).toHaveBeenCalledWith(null, "carregando");
    expect(consultar).toHaveBeenCalledTimes(1); expect(consultar.mock.calls[0][0]).toBeInstanceOf(AbortSignal);
    expect(consultar.mock.calls[0][0].aborted).toBe(false); stop();
  });
  it("consulta a cada 30s após sucesso; cleanup cancela", async () => {
    clock(); const consultar = vi.fn().mockResolvedValue(fixture()); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar);
    await flush(); expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto");
    await vi.advanceTimersByTimeAsync(29999); expect(consultar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect(consultar).toHaveBeenCalledTimes(2);
    stop(); await vi.advanceTimersByTimeAsync(60000); expect(consultar).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0);
  });
  it("não inicia consulta concorrente antes dos 15s", async () => {
    clock(); const consultar = vi.fn(() => new Promise<PainelTvPublicoIndicadores>(() => {})); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar);
    await vi.advanceTimersByTimeAsync(PAINEL_TV_REQUEST_MAX_MS - 1);
    expect(consultar).toHaveBeenCalledTimes(1); expect(consultar.mock.calls[0][0].aborted).toBe(false);
    expect(publicar).toHaveBeenCalledTimes(1); stop();
  });
  it("aos 15s aborta, apaga dados e só repete 30s após deadline", async () => {
    clock(); const consultar = vi.fn(() => new Promise<PainelTvPublicoIndicadores>(() => {})); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar);
    await vi.advanceTimersByTimeAsync(15000); expect(consultar.mock.calls[0][0].aborted).toBe(true);
    expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel");
    await vi.advanceTimersByTimeAsync(29999); expect(consultar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect(consultar).toHaveBeenCalledTimes(2); stop();
  });
  it("deadline da segunda consulta remove o DTO anterior", async () => {
    clock(); const consultar = vi.fn().mockResolvedValueOnce(fixture()).mockImplementation(() => new Promise(() => {})); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(44999);
    expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto");
    await vi.advanceTimersByTimeAsync(1); expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel");
    expect(consultar.mock.calls[1][0].aborted).toBe(true); stop();
  });
  it("requests repetidamente pendentes abortam antes do retry, sem acumular sockets", async () => {
    clock(); let ativos = 0; let maximos = 0; let aborts = 0;
    const consultar = vi.fn((signal: AbortSignal) => { ativos++; maximos = Math.max(maximos, ativos); signal.addEventListener("abort", () => { ativos--; aborts++; }, { once: true }); return new Promise<PainelTvPublicoIndicadores>(() => {}); });
    const stop = iniciarPollingPainelTv(consultar, vi.fn()); await vi.advanceTimersByTimeAsync(180000);
    expect(consultar).toHaveBeenCalledTimes(5); expect(aborts).toBe(4); expect(maximos).toBe(1);
    stop(); expect(ativos).toBe(0); expect(aborts).toBe(5); expect(vi.getTimerCount()).toBe(0);
  });
  it("rejeição provocada pelo abort não agenda retry duplo", async () => {
    clock(); const consultar = vi.fn((signal: AbortSignal) => new Promise<PainelTvPublicoIndicadores>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))))); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(15000);
    expect(publicar).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30000); expect(consultar).toHaveBeenCalledTimes(2); stop();
  });
  it("descarta sucesso tardio do request abortado enquanto o retry está pendente", async () => {
    clock(); const velho = deferred<PainelTvPublicoIndicadores>(); const novo = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn();
    const consultar = vi.fn().mockReturnValueOnce(velho.promise).mockReturnValueOnce(novo.promise);
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(45000);
    velho.resolve(fixture()); await flush(); expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel");
    novo.resolve({ ...fixture(), hospitalNome: "Hospital Novo" }); await flush();
    expect(publicar).toHaveBeenLastCalledWith(expect.objectContaining({ hospitalNome: "Hospital Novo" }), "pronto"); stop();
  });
  it("rejeição permanente tardia não encerra o retry vigente", async () => {
    clock(); const velho = deferred<PainelTvPublicoIndicadores>(); const consultar = vi.fn().mockReturnValueOnce(velho.promise).mockResolvedValue(fixture()); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(45000);
    velho.reject({ data: { code: "NOT_FOUND" } }); await flush();
    expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto");
    await vi.advanceTimersByTimeAsync(30000); expect(consultar).toHaveBeenCalledTimes(3); stop();
  });
  it("resultado aos 14999ms é aceito e cancela deadline", async () => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const consultar = vi.fn(() => pending.promise); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(14999); pending.resolve(fixture()); await flush();
    await vi.advanceTimersByTimeAsync(1); expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto");
    expect(consultar.mock.calls[0][0].aborted).toBe(false); expect(vi.getTimerCount()).toBe(2); stop();
  });
  it("sucesso no limite de 15s é descartado mesmo se timer foi atrasado", async () => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const consultar = vi.fn(() => pending.promise); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); vi.setSystemTime(Date.now() + 15000); pending.resolve(fixture()); await flush();
    expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel"); expect(consultar.mock.calls[0][0].aborted).toBe(true); stop();
  });
  it("expiração independente remove DTO exatamente em expiresAt", async () => {
    clock(); const dto = { ...fixture(), expiresAt: Date.now() + 40000 }; const consultar = vi.fn().mockResolvedValue(dto); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(39999);
    expect(publicar).toHaveBeenLastCalledWith(dto, "pronto"); await vi.advanceTimersByTimeAsync(1);
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(90000); expect(consultar).toHaveBeenCalledTimes(2); stop();
  });
  it("R1: expiresAt=40s vence mesmo com segunda consulta pendente", async () => {
    clock(); const dto = { ...fixture(), expiresAt: Date.now() + 40000 }; const pending = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn();
    const consultar = vi.fn().mockResolvedValueOnce(dto).mockReturnValue(pending.promise);
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(30000);
    expect(consultar).toHaveBeenCalledTimes(2); await vi.advanceTimersByTimeAsync(9999);
    expect(publicar).toHaveBeenLastCalledWith(dto, "pronto"); await vi.advanceTimersByTimeAsync(1);
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(consultar.mock.calls[1][0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(290000); expect(consultar).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it("resposta depois da expiração não restaura DTO nem estende validade", async () => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn(); const dto = { ...fixture(), expiresAt: Date.now() + 40000 };
    const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValueOnce(dto).mockReturnValue(pending.promise), publicar);
    await vi.advanceTimersByTimeAsync(40000); pending.resolve(fixture()); await flush();
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(publicar).toHaveBeenCalledTimes(3); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it("resposta em expiresAt é inválida mesmo se callback de expiração atrasou", async () => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn(); const exp = Date.now() + 40000;
    const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValueOnce({ ...fixture(), expiresAt: exp }).mockReturnValue(pending.promise), publicar);
    await vi.advanceTimersByTimeAsync(30000); vi.setSystemTime(exp); pending.resolve(fixture()); await flush();
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it("expiração permanece ativa após erro transitório e durante retry", async () => {
    clock(); const dto = { ...fixture(), expiresAt: Date.now() + 40000 }; const consultar = vi.fn().mockResolvedValueOnce(dto).mockRejectedValueOnce(new Error("offline")); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(30000);
    expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel"); await vi.advanceTimersByTimeAsync(10000);
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); await vi.advanceTimersByTimeAsync(90000); expect(consultar).toHaveBeenCalledTimes(2); stop();
  });
  it("expiração tem precedência quando coincide com deadline", async () => {
    clock(); const exp = Date.now() + 45000; const consultar = vi.fn().mockResolvedValueOnce({ ...fixture(), expiresAt: exp }).mockImplementation(() => new Promise(() => {})); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(45000);
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(publicar.mock.calls.filter(([, estado]) => estado === "indisponivel")).toHaveLength(0); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it("expiração de link com 30 dias não estoura timeout de 32 bits", async () => {
    clock(); const exp = Date.now() + 30 * 86400000; const publicar = vi.fn(); const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValue({ ...fixture(), expiresAt: exp }), publicar);
    await flush(); expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto"); await vi.advanceTimersByTimeAsync(1);
    expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto"); stop();
  });
  it("timer longo rearma e invalida exatamente no final dos 30 dias", async () => {
    clock(); const exp = Date.now() + 30 * 86400000; const publicar = vi.fn(); const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValue({ ...fixture(), expiresAt: exp }), publicar);
    await flush(); vi.setSystemTime(exp - 2147483647 - 1); await vi.advanceTimersByTimeAsync(2147483647);
    expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto"); await vi.advanceTimersByTimeAsync(1);
    expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); stop();
  });
  it("respostas novas não prolongam a expiração conhecida do mesmo token", async () => {
    clock(); const exp = Date.now() + 40000; const publicar = vi.fn(); const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValueOnce({ ...fixture(), expiresAt: exp }).mockImplementation(async () => fixture()), publicar);
    await vi.advanceTimersByTimeAsync(40000); expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); stop();
  });
  it.each([0, -1, NaN, Infinity])("expiresAt inválido (%s) apaga DTO e encerra", async offset => {
    clock(); const consultar = vi.fn().mockResolvedValue({ ...fixture(), expiresAt: Number.isFinite(offset) ? Date.now() + offset : offset }); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(90000);
    expect(consultar).toHaveBeenCalledTimes(1); expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it.each(["NOT_FOUND", "BAD_REQUEST", "UNAUTHORIZED", "FORBIDDEN"])("%s apaga dados e encerra polling", async code => {
    clock(); const consultar = vi.fn().mockResolvedValueOnce(fixture()).mockRejectedValueOnce({ data: { code } }); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(120000);
    expect(consultar).toHaveBeenCalledTimes(2); expect(publicar).toHaveBeenLastCalledWith(null, "invalido"); expect(vi.getTimerCount()).toBe(0); stop();
  });
  it.each(["TOO_MANY_REQUESTS", "INTERNAL_SERVER_ERROR", undefined])("erro transitório %s remove DTO e recupera após 30s", async code => {
    clock(); const consultar = vi.fn().mockResolvedValueOnce(fixture()).mockRejectedValueOnce(code ? { data: { code } } : new Error("offline")).mockResolvedValue(fixture()); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); await vi.advanceTimersByTimeAsync(30000); expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel");
    await vi.advanceTimersByTimeAsync(29999); expect(consultar).toHaveBeenCalledTimes(2); await vi.advanceTimersByTimeAsync(1);
    expect(consultar).toHaveBeenCalledTimes(3); expect(publicar).toHaveBeenLastCalledWith(expect.any(Object), "pronto"); expect(erroPermanentePainelTv({ data: { code } })).toBe(false); stop();
  });
  it("erro síncrono também libera request e agenda retry", async () => {
    clock(); const consultar = vi.fn(() => { throw new Error("offline"); }); const publicar = vi.fn();
    const stop = iniciarPollingPainelTv(consultar, publicar); expect(publicar).toHaveBeenLastCalledWith(null, "indisponivel");
    await vi.advanceTimersByTimeAsync(30000); expect(consultar).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(1); stop();
  });
  it("cleanup aborta request e cancela deadline; é idempotente", async () => {
    clock(); const consultar = vi.fn(() => new Promise<PainelTvPublicoIndicadores>(() => {})); const publicar = vi.fn(); const stop = iniciarPollingPainelTv(consultar, publicar);
    const abort = vi.fn(); consultar.mock.calls[0][0].addEventListener("abort", abort); stop(); stop();
    expect(abort).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(90000); expect(publicar).toHaveBeenCalledTimes(1);
  });
  it("cleanup após sucesso cancela refresh e expiração", async () => {
    clock(); const publicar = vi.fn(); const stop = iniciarPollingPainelTv(vi.fn().mockResolvedValue(fixture()), publicar); await flush();
    expect(vi.getTimerCount()).toBe(2); stop(); expect(vi.getTimerCount()).toBe(0); await vi.advanceTimersByTimeAsync(86400000); expect(publicar).toHaveBeenCalledTimes(2);
  });
  it("cleanup após timeout cancela retry e ignora resposta tardia", async () => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const consultar = vi.fn(() => pending.promise); const publicar = vi.fn(); const stop = iniciarPollingPainelTv(consultar, publicar);
    await vi.advanceTimersByTimeAsync(15000); stop(); pending.resolve(fixture()); await vi.advanceTimersByTimeAsync(90000);
    expect(publicar).toHaveBeenCalledTimes(2); expect(consultar).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["resolve", "reject"])("cleanup descarta %s tardio sem nenhuma nova publicação", async modo => {
    clock(); const pending = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn(); const stop = iniciarPollingPainelTv(() => pending.promise, publicar); stop();
    if (modo === "resolve") pending.resolve(fixture()); else pending.reject(new Error("offline")); await flush();
    expect(publicar).toHaveBeenCalledTimes(1); expect(publicar).toHaveBeenCalledWith(null, "carregando"); expect(vi.getTimerCount()).toBe(0);
  });
  it("troca de token aborta antigo e só aceita DTO da nova instância", async () => {
    clock(); const antigo = deferred<PainelTvPublicoIndicadores>(); const novo = deferred<PainelTvPublicoIndicadores>(); const publicar = vi.fn();
    const consultarAntigo = vi.fn(() => antigo.promise); const stopAntigo = iniciarPollingPainelTv(consultarAntigo, publicar); stopAntigo();
    const stopNovo = iniciarPollingPainelTv(() => novo.promise, publicar); expect(consultarAntigo.mock.calls[0][0].aborted).toBe(true);
    antigo.resolve({ ...fixture(), hospitalNome: "Hospital Antigo" }); await flush(); expect(publicar).toHaveBeenLastCalledWith(null, "carregando");
    novo.resolve({ ...fixture(), hospitalNome: "Hospital Novo" }); await flush(); expect(publicar).toHaveBeenLastCalledWith(expect.objectContaining({ hospitalNome: "Hospital Novo" }), "pronto"); stopNovo();
  });
  it("cliente tRPC real propaga signal ao fetch mock e aborta transporte aos 15s", async () => {
    clock(); const sinais: AbortSignal[] = []; let ativos = 0; let maximos = 0;
    const client = createTRPCUntypedClient({ links: [httpBatchLink({ url: "https://offline.invalid/api/trpc", fetch: async (_url, options) => {
      expect(options?.method).toBe("POST"); expect(String(options?.body)).toContain("ficticio_0123456789");
      const signal = options?.signal as AbortSignal; expect(signal).toBeInstanceOf(AbortSignal); sinais.push(signal); ativos++; maximos = Math.max(maximos, ativos);
      return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => { ativos--; reject(new Error("aborted")); }, { once: true }));
    } })] });
    const stop = iniciarPollingPainelTv(signal => client.mutation("fabricaPainelTvPublico.consultarIndicadores", { token: "ficticio_0123456789" }, { signal }), vi.fn());
    await vi.advanceTimersByTimeAsync(1); expect(ativos).toBe(1); await vi.advanceTimersByTimeAsync(14999); expect(sinais[0].aborted).toBe(true); expect(ativos).toBe(0);
    await vi.advanceTimersByTimeAsync(30001); expect(sinais).toHaveLength(2); expect(maximos).toBe(1); stop(); await flush(); expect(ativos).toBe(0);
  });
});

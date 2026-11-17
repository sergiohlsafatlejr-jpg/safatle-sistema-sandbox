import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Socket } from "node:net";
import { contratosConveniosRouter } from "../../../server/routers/contratosConveniosRouter";
import { getDb, verificarPermissaoEstabelecimento } from "../../../server/db";
import { storageGet } from "../../../server/storage";
import { invokeLLM as globalLLM } from "../../../server/_core/llm";
import { invokeContratoOcr188 as invokeLLM } from "../../../server/contratosOcrIssue188Model";
import { gerarDossieContratualComIA } from "../../../server/contratosConveniosDossieService";
import { contrato188, database188, documento188, pdf188, resposta188, TEXTO188, transporte188 } from "../../../server/contratosOcrIssue188Fixture";
import { dossieLegadoFixture } from "./contratosOcrIssue188Integration.fixture";

vi.mock("../../../server/db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }),
  verificarPermissaoEstabelecimento: vi.fn(), verificarAcessoModulo: vi.fn(() => false) }));
vi.mock("../../../server/storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }),
  storagePut: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }) }));
vi.mock("../../../server/_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("REAL_LLM_FORBIDDEN"); }),
  listLLMModels: vi.fn(() => { throw Error("REAL_LIVE_CATALOG_FORBIDDEN"); }) }));
vi.mock("../../../server/contratosOcrIssue188Model", () => ({ invokeContratoOcr188: vi.fn(() => { throw Error("REAL_OCR_LLM_FORBIDDEN"); }) }));
vi.mock("../../../server/_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../../../server/_core/audit", () => ({ logAudit: vi.fn() }));
vi.mock("../../../server/contratosConveniosDossieService", () => ({ gerarDossieContratualComIA: vi.fn(),
  obterDossieContratual: vi.fn(), sincronizarTabelaValoresDossie: vi.fn(), auditarCobrancaXmlPorContrato: vi.fn(),
  auditarGlosasPorContrato: vi.fn(), aplicarFundamentacaoContratualGlosas: vi.fn() }));

const root = resolve(import.meta.dirname, "../../..");
const capture: any = { realRouter: true, realOcrService: true, realDrizzle: true, syntheticWire: true,
  syntheticDossieService: true, realNetwork: false, realDatabase: false, realLLM: false, realStorage: false,
  results: {}, errors: {}, proofs: {}, sources: Object.fromEntries([
    "server/routers/contratosConveniosRouter.ts", "server/contratosConveniosDossieService.ts",
    "server/contratosConveniosPdfService.ts", "server/contratosOcrIssue188.ts",
  ].map(file => [file, createHash("sha256").update(readFileSync(resolve(root, file))).digest("hex")])) };
const caller = () => contratosConveniosRouter.createCaller({ user: { id: 8, role: "user" } } as any);
const prepared = (docs: any[] = [documento188()], options: any = {}) => {
  const wire = database188(docs, [contrato188()], options); vi.mocked(getDb).mockResolvedValue(wire.db); return wire;
};
const serialized = (result: any) => JSON.parse(JSON.stringify(result));
const safeError = (error: any) => ({ code: error.code, message: error.message });
const zeroOcr = (wire: ReturnType<typeof database188>) => {
  expect(storageGet).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  expect(wire.updates).toBe(0); expect(wire.commits).toBe(0); expect(wire.rollbacks).toBe(0);
};
afterEach(() => { expect(globalLLM).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.clearAllMocks();
  expect(process.versions.node).toMatch(/^22\./); expect(process.env.DATABASE_URL).toBe("");
  const socket = new Socket();
  try { expect(() => socket.connect({ host: "198.51.100.1", port: 443 })).toThrow(/NETWORK|FORBIDDEN|bloquead/i); }
  finally { socket.destroy(); }
  vi.mocked(verificarPermissaoEstabelecimento).mockImplementation(async (_user, hospital, kind) => hospital === 10 && kind === "gerenciar");
  vi.mocked(storageGet).mockImplementation(async key => ({ key, url: "https://storage.example.invalid/sintetico.pdf" }));
  vi.mocked(invokeLLM).mockResolvedValue(resposta188());
  vi.stubGlobal("fetch", vi.fn(transporte188(pdf188())));
});
afterAll(() => {
  if (process.env.OCR_DOM_ROUTER_CAPTURE_OUT) {
    const out = resolve(process.env.OCR_DOM_ROUTER_CAPTURE_OUT);
    expect(out.startsWith(root + "/")).toBe(false); writeFileSync(out, JSON.stringify(capture, null, 2) + "\n");
  }
});

describe("Issue188 contrato executado: Router real, service dossiê sintético, zero sistemas reais", () => {
  for (const caso of ["sucesso", "sem_texto", "ia_indisponivel"] as const) it(`rootshape ${caso} preserva retorno legado serializado sem OCR implícito`, async () => {
    const wire = prepared([documento188({ status: "concluido", textoExtraido: TEXTO188 })]);
    const fixture = dossieLegadoFixture({ contratoId: 7, marcador: "DOSSIE_SINTETICO_OFFLINE" }, caso);
    vi.mocked(gerarDossieContratualComIA).mockResolvedValue(fixture as any);
    const result = serialized(await caller().gerarDossieIA({ contratoId: 7 }));
    expect(result.geradoComIA).toBe(fixture.geradoComIA); expect(result.salvo).toBe(fixture.salvo);
    expect(result.motivo).toBe(fixture.motivo); expect(result.dossie).toEqual(fixture.dossie);
    expect(result).not.toHaveProperty("ocr"); expect(result).not.toHaveProperty("efeitos");
    const count = wire.calls.find(c => /count\(\*\)/i.test(c.sql)); expect(count).toBeDefined();
    expect(count!.sql).toMatch(/`contratoId` = \?/); expect(count!.sql).toMatch(/`estabelecimentoId` = \?/);
    expect(count!.params).toEqual(expect.arrayContaining([7, 10]));
    expect(gerarDossieContratualComIA).toHaveBeenCalledTimes(1); zeroOcr(wire);
    capture.results[caso] = result; capture.proofs[caso] = { count, updates: wire.updates, commits: wire.commits,
      ocrLLMCalls: vi.mocked(invokeLLM).mock.calls.length, storageCalls: vi.mocked(storageGet).mock.calls.length };
  });
  it("pendente PRECONDITION_FAILED honesto manual antes de IA/storage/write, não desfaz ações anteriores", async () => {
    const wire = prepared(); const before = structuredClone(wire.state);
    const error: any = await caller().gerarDossieIA({ contratoId: 7 }).then(() => { throw Error("EXPECTED_PRECONDITION_FAILED"); }, e => e);
    expect(error.code).toBe("PRECONDITION_FAILED"); expect(error.message).toMatch(/pendentes.*OCR/i);
    expect(error.message).toMatch(/botões.*OCR Agora.*Executar OCR/i);
    expect(error.message).not.toMatch(/nenhuma alteraç|parciais.*desfeit|PRIVATE_DETAIL/i);
    expect(wire.state).toEqual(before); expect(gerarDossieContratualComIA).not.toHaveBeenCalled(); zeroOcr(wire);
    capture.errors.pendente = safeError(error); capture.proofs.pendente = { calls: wire.calls, updates: wire.updates, commits: wire.commits };
  });
  it("OCR explícito parcial persiste um; geração posterior conta pendente sem novo efeito ou IA", async () => {
    const wire = prepared([documento188(), documento188({ id: 44 })], { failUpdateAt: 2 });
    const partial = await caller().executarOcrContrato({ contratoId: 7, operacaoId: "SYN_PARTIAL" });
    expect(partial).toMatchObject({ success: false, concluidos: 1, falhas: 1, permanecemOcr: 1,
      efeitos: { documentosPersistidos: 1, alteracoesParciais: true } });
    expect(wire.commits).toBe(1); expect(wire.rollbacks).toBe(1);
    const before = structuredClone(wire.state), effects = [wire.updates, wire.commits, wire.rollbacks,
      vi.mocked(invokeLLM).mock.calls.length, vi.mocked(storageGet).mock.calls.length];
    await expect(caller().gerarDossieIA({ contratoId: 7 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(wire.state).toEqual(before); expect([wire.updates, wire.commits, wire.rollbacks,
      vi.mocked(invokeLLM).mock.calls.length, vi.mocked(storageGet).mock.calls.length]).toEqual(effects);
    expect(gerarDossieContratualComIA).not.toHaveBeenCalled();
    capture.proofs.parcial = { result: serialized(partial), unchangedAfterDossie: true, effects };
  });
  it("falha dossiê não vaza raw e não afirma desfazer OCR previamente confirmado", async () => {
    const wire = prepared([documento188({ status: "concluido", textoExtraido: TEXTO188 })]);
    vi.mocked(gerarDossieContratualComIA).mockRejectedValue(new Error("SYNTHETIC_DOSSIE_PRIVATE_DETAIL"));
    const error: any = await caller().gerarDossieIA({ contratoId: 7 }).then(() => { throw Error("EXPECTED_FAILURE"); }, e => e);
    expect(error.code).toBe("INTERNAL_SERVER_ERROR"); expect(error.message).not.toContain("PRIVATE_DETAIL");
    expect(error.message).not.toMatch(/nenhuma alteração parcial/i); expect(error.message).toContain("não são desfeitas");
    zeroOcr(wire); capture.errors.falha = safeError(error);
  });
});

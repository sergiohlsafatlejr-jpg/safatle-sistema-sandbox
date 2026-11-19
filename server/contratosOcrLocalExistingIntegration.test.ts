import { promises as fs } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { contrato188, database188, documento188, transporte188, auth188 } from "./contratosOcrIssue188Fixture";

vi.mock("./db", () => ({ getDb: vi.fn(() => { throw Error("REAL_DB_FORBIDDEN"); }) }));
vi.mock("./storage", () => ({ storageGet: vi.fn(() => { throw Error("REAL_STORAGE_FORBIDDEN"); }),
  storagePut: vi.fn(() => { throw Error("REAL_UPLOAD_FORBIDDEN"); }) }));
vi.mock("./_core/llm", () => ({ invokeLLM: vi.fn(() => { throw Error("REAL_LLM_FORBIDDEN"); }),
  listLLMModels: vi.fn(() => { throw Error("REAL_CATALOG_FORBIDDEN"); }) }));
vi.mock("./contratosOcrIssue188Model", () => ({ invokeContratoOcr188: vi.fn(() => { throw Error("REAL_OCR_IA_FORBIDDEN"); }) }));
vi.mock("./_core/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./_core/audit", () => ({ logAudit: vi.fn() }));

const root = path.resolve("server/fixtures/contratosOcrLocalExisting");
let seq = 50000;
beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); });
async function preparado(name: string) {
  expect(process.env.DATABASE_URL).toBe(""); expect(process.env.APP_DATABASE_URL).toBe("");
  expect(process.env.NODE_OPTIONS).toContain("network-guard.cjs");
  const bytes = await fs.readFile(path.join(root, name));
  const doc = documento188({ id: ++seq, paginas: 3, nomeArquivo: "synthetic-integration.pdf" }, bytes);
  const wire = database188([doc], [contrato188()]);
  const deps = { database: wire.db, autorizacao: auth188,
    obterUrl: vi.fn(async (key: string) => ({ key, url: "https://storage.example.invalid/synthetic.pdf" })),
    transporte: vi.fn(transporte188(bytes)) as any, chamarLLM: vi.fn(() => { throw Error("IA_NOT_AUTHORIZED"); }) as any };
  return { doc, wire, deps };
}
async function conferirIntegracoes(p: Awaited<ReturnType<typeof preparado>>) {
  const { storageGet, storagePut } = await import("./storage");
  const { invokeLLM } = await import("./_core/llm");
  const { invokeContratoOcr188 } = await import("./contratosOcrIssue188Model");
  const { getDb } = await import("./db");
  expect(p.deps.chamarLLM).not.toHaveBeenCalled(); expect(invokeLLM).not.toHaveBeenCalled();
  expect(invokeContratoOcr188).not.toHaveBeenCalled(); expect(storageGet).not.toHaveBeenCalled();
  expect(storagePut).not.toHaveBeenCalled(); expect(getDb).not.toHaveBeenCalled();
}

describe("PR152 — integração motor LOCAL real / serviço / Drizzle sintético", () => {
  it("PDF raster existente de três páginas: motor real, transcrição completa e COMMIT simulado confirmado", async () => {
    const p = await preparado("tabela-3-paginas.pdf");
    const { executarOcrLocalDocumentoContrato } = await import("./contratosConveniosPdfService");
    const r = await executarOcrLocalDocumentoContrato(p.doc, p.deps);
    expect(r).toMatchObject({ success: true, metodo: "local", status: "concluido", paginasTotal: 3,
      paginasLidas: 3, integral: true, persistido: true, concluidosConfirmados: 1, incertos: 0 });
    for (const n of [1, 2, 3]) {
      expect(r.textoExtraido).toContain(`CONTRATO SINTÉTICO - PÁGINA ${n}`);
      expect(r.textoExtraido).toContain(`FIM DA PÁGINA ${n} - DOCUMENTO DE TESTE`);
    }
    expect(r.textoExtraido).toContain("00001234 Consulta médica inicial 123,45");
    expect(r.textoExtraido).toContain("00000007 Procedimento ambulatorial 0,00");
    expect(r.pontosImportantes).toEqual(expect.arrayContaining([expect.objectContaining({ categoria: "pagamento" })]));
    const { extrairLinhasTabelaValoresPdf } = await import("./contratosConveniosDossieService");
    expect(r.itensIdentificados).toBe(extrairLinhasTabelaValoresPdf(r.textoExtraido!, r.nomeArquivo).length);
    // Parser histórico restringe padrões e deduplica: não é o total de linhas,
    // nem confirmação/publicação de preço ou alteração de contas.
    expect(r.avisoSeguro).toContain("candidatos"); expect(p.wire.commits).toBe(1); expect(p.wire.updates).toBe(1);
    await conferirIntegracoes(p);
  }, 80000);
  it("página final sem texto recusa integralmente e nunca publica páginas boas anteriores", async () => {
    const p = await preparado("pagina-ilegivel.pdf"); const before = structuredClone(p.wire.state);
    const { executarOcrLocalDocumentoContrato } = await import("./contratosConveniosPdfService");
    const r = await executarOcrLocalDocumentoContrato(p.doc, p.deps);
    expect(r).toMatchObject({ success: false, motivo: "texto_insuficiente", paginasTotal: 3,
      paginasLidas: 2, integral: false, persistido: false, itensIdentificados: 0 });
    expect(r).not.toHaveProperty("textoExtraido"); expect(r).not.toHaveProperty("pontosImportantes");
    expect(p.wire.state).toEqual(before); expect(p.wire.updates).toBe(0); await conferirIntegracoes(p);
  }, 80000);
  it("PDF protegido sintético nunca escreve nem expõe diagnóstico do subprocesso", async () => {
    const p = await preparado("protegido.pdf");
    const { executarOcrLocalDocumentoContrato } = await import("./contratosConveniosPdfService");
    const r = await executarOcrLocalDocumentoContrato(p.doc, p.deps);
    expect(r.success).toBe(false); expect(r.persistido).toBe(false); expect(r).not.toHaveProperty("textoExtraido");
    expect(JSON.stringify(r)).not.toMatch(/password|\/tmp|stderr/i); expect(p.wire.updates).toBe(0); await conferirIntegracoes(p);
  }, 10000);
});

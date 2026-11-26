import express from "express";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOGO_UPLOAD_BASE_PATH as BASE } from "../shared/catalogoMatMedUploadProtocol";
import {
  criarCatalogoMatMedUploadRouter,
  criarTemporarioCatalogo,
  type CatalogoBlocosStorage,
  type CatalogoTemporario,
  type CatalogoUploadDeps,
  type CatalogoUploadSessaoMeta,
} from "./catalogoMatMedUpload";
import type { CatalogoFinalizacaoClaim } from "./catalogoMatMedUploadFinalizacao";
import { criarFinalizacaoFakePR249F04 } from "./testing/PR249F04FinalizacaoFake";
import { comRouter, fetchDireto, type RouterDiretoContexto } from "./testing/PR249RouterDireto";

// A coleta e a factory injetada NÃO podem carregar composição real.
vi.mock("./_core/sdk", () => { throw new Error("PR249F04_IMPORT_REAL_SDK_PROIBIDO"); });
vi.mock("./_core/env", () => { throw new Error("PR249F04_IMPORT_REAL_ENV_PROIBIDO"); });
vi.mock("./_core/localDevStorage", () => { throw new Error("PR249F04_IMPORT_REAL_STORAGE_PROIBIDO"); });
vi.mock("./storage", () => { throw new Error("PR249F04_IMPORT_REAL_STORAGE_PROIBIDO"); });
vi.mock("./db", () => { throw new Error("PR249F04_IMPORT_REAL_DB_PROIBIDO"); });
vi.mock("./catalogoBrasindiceSimproService", () => { throw new Error("PR249F04_IMPORT_REAL_IMPORTER_PROIBIDO"); });

afterEach(() => vi.restoreAllMocks());

const resultado = {
  inseridos: 1, atualizados: 2, ignorados: 3, totalLidas: 6,
  errosAmostra: [{ linha: 9, motivo: "Diagnóstico sintético" }],
  totalErros: 1, formatoDetectado: "sintetico",
};
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(overrides: Partial<CatalogoUploadDeps> = {}) {
  const payload = Buffer.from("DADO-SINTETICO");
  const sessionId = "a".repeat(48);
  let clock = Date.UTC(2026, 10, 25);
  let user: { id: number; role: string } | null = { id: 7, role: "admin" };
  let authorized = true;
  const meta: CatalogoUploadSessaoMeta = {
    version: 1, sessionId, userId: 7, userName: "Sintético",
    estabelecimentoId: null, fonte: "simpro", uf: "BR", aliquotaIcms: null,
    edicao: "ED-F04", vigenciaInicio: "2026-11-01", vigenciaFim: null,
    nomeArquivo: "catalogo.txt", tamanhoBytes: payload.length,
    chunkSize: payload.length, totalChunks: 1, expiresAt: clock + 60_000,
  };
  const map = new Map<string, Buffer>();
  const salvarMeta = () => map.set(`catalogo-matmed-uploads/v1/${sessionId}/meta.json`, Buffer.from(JSON.stringify(meta)));
  salvarMeta();
  map.set(`catalogo-matmed-uploads/v1/${sessionId}/part-0.bin`, payload);
  const storage: CatalogoBlocosStorage = {
    async put(key, data) { map.set(key, Buffer.from(data)); },
    async get(key, max) {
      const buf = map.get(key);
      if (!buf) throw Object.assign(new Error("Parte ausente sintética"), { status: 404 });
      if (buf.length > max) throw Object.assign(new Error("Limite sintético"), { status: 409 });
      return Buffer.from(buf);
    },
  };
  const fake = criarFinalizacaoFakePR249F04();
  const getDb = vi.fn(async () => ({ sintetico: true }));
  const importarArquivo = vi.fn(async (_db: any, params: any) => {
    expect(await fsp.readFile(params.filePath)).toEqual(payload);
    return resultado;
  });
  const deps: CatalogoUploadDeps = {
    authenticate: async () => user,
    authorizeHospital: async () => authorized,
    getDb, storage, importarArquivo, finalizacao: fake.store,
    criarTemporario: criarTemporarioCatalogo, now: () => clock,
    ...overrides,
  };
  const app = () => {
    const instance = express();
    instance.use(express.json());
    instance.use(criarCatalogoMatMedUploadRouter(deps));
    return instance;
  };
  const parts = [{ index: 0, sha256: hash(payload) }];
  const finalizar = (contexto: RouterDiretoContexto, list = parts) => fetchDireto(contexto, `${contexto.baseUrl}${BASE}/${sessionId}/finalizar`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ parts: list }),
  });
  const iniciar = (contexto: RouterDiretoContexto) => fetchDireto(contexto, `${contexto.baseUrl}${BASE}/iniciar`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
      fonte: meta.fonte, edicao: meta.edicao, vigenciaInicio: meta.vigenciaInicio,
      estabelecimentoId: meta.estabelecimentoId, nomeArquivo: meta.nomeArquivo, tamanhoBytes: payload.length,
    }),
  });
  return {
    app, deps, fake, meta, map, payload, parts, sessionId, salvarMeta, getDb, importarArquivo,
    finalizar, iniciar,
    setUser: (value: typeof user) => { user = value; },
    setAuthorized: (value: boolean) => { authorized = value; },
    expire: () => { clock = meta.expiresAt + 1; },
  };
}

describe("PR249F04 — contrato de coordenação (fake explícito, não prova distribuída)", () => {
  it("factory default é lazy; iniciar e finalizar falham fechado se o DB injetado não oferece persistência", async () => {
    expect(() => criarCatalogoMatMedUploadRouter()).not.toThrow();
    const f = fixture();
    delete (f.deps as Partial<CatalogoUploadDeps>).finalizacao;
    expect(f.getDb).not.toHaveBeenCalled();
    await comRouter(f.app(), async contexto => {
      for (const response of [await f.iniciar(contexto), await f.finalizar(contexto)]) {
        expect(response.status).toBe(503);
        expect(await response.json()).toMatchObject({
          code: "CATALOGO_FINALIZACAO_PERSISTENTE_INDISPONIVEL", retryable: false,
        });
      }
      expect(f.getDb).toHaveBeenCalledTimes(2);
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });

  it("mantém multipart direto funcional com DI, sem SDK/env e sem claim falso", async () => {
    const f = fixture();
    delete (f.deps as Partial<CatalogoUploadDeps>).finalizacao;
    await comRouter(f.app(), async contexto => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(f.payload)]), "catalogo.txt");
      form.append("fonte", "simpro"); form.append("edicao", "ED-F04");
      form.append("vigenciaInicio", "2026-11-01");
      const response = await fetchDireto(contexto, `${contexto.baseUrl}${BASE}`, { method: "POST", body: form });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(resultado);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
      await expect(fsp.access(f.importarArquivo.mock.calls[0][1].filePath)).rejects.toThrow();
    });
  });

  it("replay sequencial devolve resultado integral mesmo após TTL sem remontar ou reimportar", async () => {
    const f = fixture();
    await comRouter(f.app(), async contexto => {
      const first = await f.finalizar(contexto);
      expect(first.status).toBe(200); expect(await first.json()).toEqual(resultado);
      await expect(fsp.access(f.importarArquivo.mock.calls[0][1].filePath)).rejects.toThrow();
      f.expire();
      f.map.delete(`catalogo-matmed-uploads/v1/${f.sessionId}/part-0.bin`);
      const replay = await f.finalizar(contexto);
      expect(replay.status).toBe(200); expect(await replay.json()).toEqual(resultado);
      expect(f.getDb).toHaveBeenCalledTimes(1);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("duas factories sobre estado compartilhado não reexecutam a mesma sessão concorrente", async () => {
    const entered = deferred(); const release = deferred();
    const f = fixture();
    f.deps.importarArquivo = vi.fn(async (_db, params) => {
      entered.resolve(); await release.promise;
      expect(await fsp.readFile(params.filePath)).toEqual(f.payload);
      return resultado;
    });
    await comRouter(f.app(), contextoA => comRouter(f.app(), async contextoB => {
      expect(contextoA).not.toBe(contextoB);
      expect(contextoA.invocar).not.toBe(contextoB.invocar);
      const pending = f.finalizar(contextoA);
      try {
        await entered.promise;
        const concurrent = await f.finalizar(contextoB);
        expect(concurrent.status).toBe(409);
        expect(await concurrent.json()).toMatchObject({ code: "CATALOGO_FINALIZACAO_EM_ANDAMENTO", retryable: false });
      } finally { release.resolve(); }
      expect((await pending).status).toBe(200);
      expect((await f.finalizar(contextoB)).status).toBe(200);
      expect(f.deps.importarArquivo).toHaveBeenCalledTimes(1);
    }));
  });

  it("manifesto diferente em replay é conflito e nunca reutiliza resposta", async () => {
    const f = fixture();
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(200);
      const conflict = await f.finalizar(contexto, [{ index: 0, sha256: "b".repeat(64) }]);
      expect(conflict.status).toBe(409);
      expect(await conflict.json()).toMatchObject({ code: "CATALOGO_FINALIZACAO_CONFLITO" });
      f.meta.estabelecimentoId = 9; f.salvarMeta();
      expect((await f.finalizar(contexto)).status).toBe(409);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("novo claim expirado é 410, sem chamar importer", async () => {
    const f = fixture(); f.expire();
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(410);
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });

  it("erro do importador possivelmente após commit vira incerto, sem retry nem vazamento da causa", async () => {
    const f = fixture();
    const importer = vi.fn(async () => { throw new Error("ACK_PERDIDO_COMMIT_SINTETICO"); });
    f.deps.importarArquivo = importer;
    await comRouter(f.app(), async contexto => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await f.finalizar(contexto);
        expect(response.status).toBe(409);
        const body = await response.json();
        expect(body).toMatchObject({ code: "CATALOGO_FINALIZACAO_INCERTA", retryable: false, reconciliationRequired: true });
        expect(body.error).not.toContain("ACK_PERDIDO");
      }
      expect(importer).toHaveBeenCalledTimes(1);
      expect(f.fake.registros.get(f.sessionId)?.estado).toBe("incerto");
    });
  });

  it("perda de ACK do claim não publica; sessão permanece incerta/não adquirível", async () => {
    const f = fixture(); f.fake.fault.claimAckPerdido = true;
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(409);
      f.fake.fault.claimAckPerdido = false;
      expect((await f.finalizar(contexto)).status).toBe(409);
      expect(f.importarArquivo).not.toHaveBeenCalled();
      expect(f.fake.registros.get(f.sessionId)?.estado).toBe("incerto");
    });
  });

  it("falha persistindo resultado mantém incerto; reconciliação simulada devolve terminal sem importer", async () => {
    const f = fixture(); f.fake.fault.concluirAntesPersistir = true;
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(409);
      expect((await f.finalizar(contexto)).status).toBe(409);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
      const r = f.fake.registros.get(f.sessionId)!;
      const original: CatalogoFinalizacaoClaim = {
        sessionId: f.sessionId, ...r.identidade, executionId: r.executionId,
        expiresAt: f.meta.expiresAt, now: f.meta.expiresAt - 1,
      };
      // Simula conclusão administrativa DEPOIS de prova externa do commit.
      // Não existe reconciliador real neste patch nem inferência por timer/TTL.
      f.fake.fault.concluirAntesPersistir = false;
      await f.fake.store.concluir(original, { status: 200, body: resultado });
      const replay = await f.finalizar(contexto);
      expect(replay.status).toBe(200); expect(await replay.json()).toEqual(resultado);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("resultado persistido com ACK perdido não é apagado por marcarIncerta", async () => {
    const f = fixture(); f.fake.fault.concluirAckPerdido = true;
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(409);
      const replay = await f.finalizar(contexto);
      expect(replay.status).toBe(200); expect(await replay.json()).toEqual(resultado);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("store indisponível ao marcar incerto mantém claim ocupado sem repetir writer", async () => {
    const f = fixture(); f.fake.fault.marcarIncertaFalha = true;
    f.deps.importarArquivo = vi.fn(async () => { throw new Error("ACK_PERDIDO_SINTETICO"); });
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(409);
      const second = await f.finalizar(contexto);
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({ code: "CATALOGO_FINALIZACAO_EM_ANDAMENTO" });
      expect(f.deps.importarArquivo).toHaveBeenCalledTimes(1);
      expect(f.fake.registros.get(f.sessionId)?.estado).toBe("ocupado");
    });
  });

  it("bloco corrompido falha terminal 422 replay-safe sem writer", async () => {
    const f = fixture();
    f.map.set(`catalogo-matmed-uploads/v1/${f.sessionId}/part-0.bin`, Buffer.alloc(f.payload.length, 0));
    await comRouter(f.app(), async contexto => {
      const first = await f.finalizar(contexto);
      expect(first.status).toBe(422); const body = await first.json();
      const replay = await f.finalizar(contexto);
      expect(replay.status).toBe(422); expect(await replay.json()).toEqual(body);
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });

  it("falha de criação não limpa temporário alheio e persiste falha antes do importer", async () => {
    const cleanup = vi.fn(async () => {});
    const f = fixture({ criarTemporario: async () => {
      // Factory não retorna posse quando open(wx) falha.
      void cleanup;
      throw Object.assign(new Error("EEXIST sintético"), { code: "EEXIST" });
    } });
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(400);
      expect((await f.finalizar(contexto)).status).toBe(400);
      expect(cleanup).not.toHaveBeenCalled();
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });

  it("valida lista incompleta/duplicada/SHA antes do claim e mantém ordenação canônica", async () => {
    const f = fixture();
    f.meta.chunkSize = 7; f.meta.totalChunks = 2; f.salvarMeta();
    f.map.set(`catalogo-matmed-uploads/v1/${f.sessionId}/part-0.bin`, f.payload.subarray(0, 7));
    f.map.set(`catalogo-matmed-uploads/v1/${f.sessionId}/part-1.bin`, f.payload.subarray(7));
    const p0 = { index: 0, sha256: hash(f.payload.subarray(0, 7)) };
    const p1 = { index: 1, sha256: hash(f.payload.subarray(7)) };
    await comRouter(f.app(), async contexto => {
      for (const list of [[p0], [p0, p0], [p0, { index: 1, sha256: "invalido" }]]) {
        expect((await f.finalizar(contexto, list)).status).toBe(400);
        expect(f.fake.registros.size).toBe(0);
      }
      expect((await f.finalizar(contexto, [p1, p0])).status).toBe(200);
      expect((await f.finalizar(contexto, [p0, p1])).status).toBe(200);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("recheca autenticação, proprietário, admin global e permissão hospital antes de replay", async () => {
    const f = fixture();
    await comRouter(f.app(), async contexto => {
      expect((await f.finalizar(contexto)).status).toBe(200);
      f.setUser(null); expect((await f.finalizar(contexto)).status).toBe(401);
      f.setUser({ id: 8, role: "admin" }); expect((await f.finalizar(contexto)).status).toBe(403);
      f.setUser({ id: 7, role: "user" }); expect((await f.finalizar(contexto)).status).toBe(403);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
    const hospital = fixture(); hospital.meta.estabelecimentoId = 7; hospital.salvarMeta();
    hospital.setUser({ id: 7, role: "user" });
    await comRouter(hospital.app(), async contexto => {
      expect((await hospital.finalizar(contexto)).status).toBe(200);
      hospital.setAuthorized(false);
      expect((await hospital.finalizar(contexto)).status).toBe(403);
      const block = await fetchDireto(contexto, `${contexto.baseUrl}${BASE}/${hospital.sessionId}/blocos/0`, {
        method: "PUT", headers: { "x-chunk-sha256": hash(hospital.payload) }, body: new Uint8Array(hospital.payload),
      });
      expect(block.status).toBe(403);
      expect(hospital.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("claim e CAS são vinculados a sessão/ator/escopo/manifesto/executionId", async () => {
    const fake = criarFinalizacaoFakePR249F04();
    const c: CatalogoFinalizacaoClaim = {
      sessionId: "a".repeat(48), userId: 7, estabelecimentoId: null,
      manifestHash: "b".repeat(64), executionId: "c".repeat(48), expiresAt: 100, now: 1,
    };
    expect(await fake.store.adquirir(c)).toEqual({ estado: "adquirido" });
    for (const change of [{ userId: 8 }, { estabelecimentoId: 9 }, { manifestHash: "d".repeat(64) }]) {
      expect(await fake.store.adquirir({ ...c, ...change })).toEqual({ estado: "conflito" });
      await expect(fake.store.concluir({ ...c, ...change }, { status: 200, body: resultado })).rejects.toThrow("CAS_REJEITADO");
    }
    await expect(fake.store.concluir({ ...c, executionId: "outro" }, { status: 200, body: resultado })).rejects.toThrow("CAS_REJEITADO");
    expect(await fake.store.adquirir({ ...c, sessionId: "e".repeat(48) })).toEqual({ estado: "adquirido" });
    await fake.store.concluir(c, { status: 200, body: resultado });
    await fake.store.marcarIncerta(c);
    expect(await fake.store.adquirir({ ...c, executionId: "nova" })).toMatchObject({ estado: "replay", resposta: { body: resultado } });
  });
});

describe("PR249F04 — posse de temporário real (filesystem isolado pelo runner)", () => {
  it("relógio congelado + mesmo nome produz arquivos exclusivos; cleanup A não remove B", async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "PR249F04-temp-"));
    const temps: CatalogoTemporario[] = [];
    vi.spyOn(Date, "now").mockReturnValue(1234);
    try {
      temps.push(...await Promise.all([
        criarTemporarioCatalogo("catalogo.txt", root), criarTemporarioCatalogo("catalogo.txt", root),
      ]));
      expect(temps[0].filePath).not.toBe(temps[1].filePath);
      await temps[0].write(Buffer.from("A")); await temps[1].write(Buffer.from("B"));
      await temps[0].close(); await temps[1].sync();
      await temps[0].cleanup();
      expect(await fsp.readFile(temps[1].filePath, "utf8")).toBe("B");
      expect((await fsp.stat(temps[1].filePath)).mode & 0o777).toBe(0o600);
    } finally {
      for (const temp of temps) await temp.cleanup().catch(() => undefined);
      await fsp.rm(root, { recursive: true, force: true });
    }
  });

  it("open(wx) que encontra arquivo alheio não o remove no caminho de falha", async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), "PR249F04-EEXIST-"));
    let foreignPath = "";
    const originalOpen = fsp.open.bind(fsp);
    const spy = vi.spyOn(fsp, "open").mockImplementation(async (...args: Parameters<typeof fsp.open>) => {
      foreignPath = String(args[0]);
      const foreign = await originalOpen(foreignPath, "wx", 0o600);
      await foreign.writeFile("ARQUIVO_ALHEIO"); await foreign.close();
      throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
    });
    try {
      await expect(criarTemporarioCatalogo("catalogo.txt", root)).rejects.toThrow("EEXIST");
      expect(await fsp.readFile(foreignPath, "utf8")).toBe("ARQUIVO_ALHEIO");
    } finally {
      spy.mockRestore(); await fsp.rm(root, { recursive: true, force: true });
    }
  });
});

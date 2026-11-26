import express from "express";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DBFFile } from "dbffile";
import { describe, expect, it, vi } from "vitest";
import {
  CATALOGO_UPLOAD_BASE_PATH,
  CATALOGO_UPLOAD_MAX_FILE_BYTES,
} from "../shared/catalogoMatMedUploadProtocol";
import {
  criarCatalogoMatMedUploadRouter,
  type CatalogoBlocosStorage,
} from "./catalogoMatMedUpload";
import { criarFinalizacaoFakePR249F04 } from "./testing/PR249F04FinalizacaoFake";
import { comRouter, fetchDireto } from "./testing/PR249RouterDireto";

// A coleta e as factories injetadas não podem carregar dependências reais.
vi.mock("./_core/sdk", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_SDK_PROIBIDO"); });
vi.mock("./_core/env", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_ENV_PROIBIDO"); });
vi.mock("./_core/localDevStorage", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_STORAGE_PROIBIDO"); });
vi.mock("./storage", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_STORAGE_PROIBIDO"); });
vi.mock("./db", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_DB_PROIBIDO"); });
vi.mock("./catalogoBrasindiceSimproService", () => { throw new Error("PR249_CHUNKS_IMPORT_REAL_IMPORTER_PROIBIDO"); });

function criarStorageMemoria(): CatalogoBlocosStorage & { map: Map<string, Buffer> } {
  const map = new Map<string, Buffer>();
  return {
    map,
    async put(key, data) {
      map.set(key, Buffer.from(data));
    },
    async get(key, maxBytes) {
      const buf = map.get(key);
      if (!buf) {
        throw Object.assign(new Error("Não encontrado"), { status: 404 });
      }
      if (buf.length > maxBytes) {
        throw Object.assign(new Error("Excede limite"), { status: 409 });
      }
      return Buffer.from(buf);
    },
  };
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

describe("Upload em blocos do Catálogo Simpro / Brasíndice (evita HTTP 413 no Cloud Run)", () => {
  it("envia um arquivo DBF Simpro em múltiplos blocos, valida SHA-256, remonta fielmente e importa", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "simpro-chunks-test-"));
    const dbfPath = path.join(tmpDir, "MSG_BANCO_COMPLETO_251126.dbf");
    try {
      const dbf = await DBFFile.create(dbfPath, [
        { name: "CD_SIMPRO", type: "C", size: 12 },
        { name: "DESCRICAO", type: "C", size: 60 },
        { name: "PC_EM_FAB", type: "N", size: 12, decs: 2 },
        { name: "QTDE_EMBAL", type: "N", size: 8, decs: 2 },
      ]);
      await dbf.appendRecords(
        Array.from({ length: 20 }, (_, i) => ({
          CD_SIMPRO: `SIMP${String(i + 1).padStart(5, "0")}`,
          DESCRICAO: `MATERIAL HOSPITALAR TESTE ${i + 1}`,
          PC_EM_FAB: 120.5 + i,
          QTDE_EMBAL: 10,
        })),
      );
      const originalBuf = await fsp.readFile(dbfPath);
      const chunkSize = 512; // Força múltiplos blocos no teste
      expect(originalBuf.length).toBeGreaterThan(chunkSize * 2);

      const storage = criarStorageMemoria();
      let bytesRecebidosNoImportador: Buffer | null = null;
      let paramsRecebidos: any = null;

      const app = express();
      app.use(express.json());
      app.use(
        criarCatalogoMatMedUploadRouter({
          authenticate: async () => ({ id: 7, role: "admin", name: "Admin Teste" }),
          authorizeHospital: async () => true,
          getDb: async () => ({ ok: true }),
          storage,
          chunkSize,
          finalizacao: criarFinalizacaoFakePR249F04().store,
          importarArquivo: async (_db, params) => {
            bytesRecebidosNoImportador = await fsp.readFile(params.filePath);
            paramsRecebidos = params;
            return {
              inseridos: 20,
              atualizados: 0,
              ignorados: 0,
              totalLidas: 20,
              errosAmostra: [],
              totalErros: 0,
              formatoDetectado: "simpro_dbf",
            };
          },
        }),
      );

      await comRouter(app, async (contexto) => {
        // 1. Iniciar sessão
        const resInit = await fetchDireto(contexto, `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            fonte: "simpro",
            edicao: "2026-11-25",
            vigenciaInicio: "2026-11-25",
            estabelecimentoId: null,
            uf: "BR",
            tipoItemPadrao: "material",
            nomeArquivo: "MSG_BANCO_COMPLETO_251126.dbf",
            tamanhoBytes: originalBuf.length,
          }),
        });
        expect(resInit.status).toBe(200);
        const sessao = (await resInit.json()) as {
          sessionId: string;
          chunkSize: number;
          totalChunks: number;
        };
        expect(sessao.totalChunks).toBe(Math.ceil(originalBuf.length / chunkSize));

        // 2. Enviar blocos com SHA-256
        const parts: Array<{ index: number; sha256: string }> = [];
        for (let i = 0; i < sessao.totalChunks; i++) {
          const slice = originalBuf.subarray(i * chunkSize, (i + 1) * chunkSize);
          const hash = sha256(slice);
          const resPut = await fetchDireto(
            contexto,
            `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/${sessao.sessionId}/blocos/${i}`,
            {
              method: "PUT",
              headers: {
                "content-type": "application/octet-stream",
                "x-chunk-sha256": hash,
              },
              body: new Uint8Array(slice),
            },
          );
          expect(resPut.status).toBe(200);
          parts.push({ index: i, sha256: hash });
        }

        // 3. Finalizar e importar
        const resFin = await fetchDireto(
          contexto,
          `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/${sessao.sessionId}/finalizar`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ parts }),
          },
        );
        expect(resFin.status).toBe(200);
        const resultado = (await resFin.json()) as any;
        expect(resultado.inseridos).toBe(20);
        expect(bytesRecebidosNoImportador).not.toBeNull();
        expect(Buffer.compare(bytesRecebidosNoImportador!, originalBuf)).toBe(0);
        expect(paramsRecebidos.autorizarGlobalAdmin).toBe(true);
        expect(paramsRecebidos.fonte).toBe("simpro");
        expect(paramsRecebidos.uf).toBe("BR");

        // Arquivo temporário deve ter sido limpo no finally
        await expect(fsp.access(paramsRecebidos.filePath)).rejects.toThrow();
      });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it("bloqueia arquivo > 250 MB (413), não-admin em base global (403), SHA-256 inválido (422) e outro usuário na sessão (403)", async () => {
    const storage = criarStorageMemoria();
    let activeUser = { id: 10, role: "user", name: "Operador" };

    const app = express();
    app.use(express.json());
    app.use(
      criarCatalogoMatMedUploadRouter({
        authenticate: async () => activeUser,
        authorizeHospital: async () => true,
        getDb: async () => ({ ok: true }),
        storage,
        chunkSize: 16,
        finalizacao: criarFinalizacaoFakePR249F04().store,
        importarArquivo: async () => ({
          inseridos: 0,
          atualizados: 0,
          ignorados: 0,
          totalLidas: 0,
          errosAmostra: [],
          totalErros: 0,
        }),
      }),
    );

    await comRouter(app, async (contexto) => {
      // Não-admin tentando Base Global -> 403
      const resNaoAdmin = await fetchDireto(contexto, `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fonte: "simpro",
          edicao: "2026-11",
          vigenciaInicio: "2026-11-01",
          estabelecimentoId: null,
          uf: "BR",
          nomeArquivo: "simpro.dbf",
          tamanhoBytes: 32,
        }),
      });
      expect(resNaoAdmin.status).toBe(403);

      // Admin tentando arquivo > 250 MB -> 413
      activeUser = { id: 1, role: "admin", name: "Admin" };
      const resGrande = await fetchDireto(contexto, `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fonte: "simpro",
          edicao: "2026-11",
          vigenciaInicio: "2026-11-01",
          estabelecimentoId: null,
          uf: "BR",
          nomeArquivo: "simpro.dbf",
          tamanhoBytes: CATALOGO_UPLOAD_MAX_FILE_BYTES + 1,
        }),
      });
      expect(resGrande.status).toBe(413);

      // Sessão válida de 20 bytes (blocos de 16 + 4)
      const resOk = await fetchDireto(contexto, `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/iniciar`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fonte: "brasindice",
          edicao: "1105",
          vigenciaInicio: "2026-11-01",
          estabelecimentoId: null,
          uf: "GO",
          nomeArquivo: "brasindice.txt",
          tamanhoBytes: 20,
        }),
      });
      expect(resOk.status).toBe(200);
      const { sessionId } = (await resOk.json()) as { sessionId: string };

      // SHA-256 incorreto no bloco 0 -> 422
      const resBadSha = await fetchDireto(
        contexto,
        `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/${sessionId}/blocos/0`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/octet-stream",
            "x-chunk-sha256": "0".repeat(64),
          },
          body: new Uint8Array(Buffer.alloc(16, 65)),
        },
      );
      expect(resBadSha.status).toBe(422);

      // Outro usuário tentando enviar bloco na mesma sessão -> 403
      activeUser = { id: 999, role: "admin", name: "Outro Admin" };
      const payload = Buffer.alloc(16, 65);
      const resOutroUser = await fetchDireto(
        contexto,
        `${contexto.baseUrl}${CATALOGO_UPLOAD_BASE_PATH}/${sessionId}/blocos/0`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/octet-stream",
            "x-chunk-sha256": sha256(payload),
          },
          body: new Uint8Array(payload),
        },
      );
      expect(resOutroUser.status).toBe(403);
    });
  });
});

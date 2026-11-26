import express from "express";
import { createHash } from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DBFFile } from "dbffile";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import { auditLog, catalogoBrasindiceSimpro, estabelecimentos } from "../drizzle/schema";
import { CATALOGO_UPLOAD_BASE_PATH as BASE } from "../shared/catalogoMatMedUploadProtocol";
import {
  importarCatalogoBrasindiceSimpro,
  importarCatalogoBrasindiceSimproDeArquivo,
  type BancoCatalogoTiss,
  type FinalizacaoTransacionalCatalogo,
  type ResultadoImportacaoCatalogo,
} from "./catalogoBrasindiceSimproService";
import {
  criarCatalogoMatMedUploadRouter,
  criarTemporarioCatalogo,
  type CatalogoUploadDeps,
  type CatalogoUploadSessaoMeta,
} from "./catalogoMatMedUpload";
import type {
  CatalogoFinalizacaoClaim,
  CatalogoFinalizacaoResposta,
  CatalogoFinalizacaoStore,
} from "./catalogoMatMedUploadFinalizacao";
import { comRouter, fetchDireto, type RouterDiretoContexto } from "./testing/PR249RouterDireto";

// PREPARADO para o guard offline do parent; não executado nesta sessão.
// Parser/writer/file/DBF/ZIP reais; persistência e store abaixo são SIMULAÇÕES.
// A fixture SQL-aware segue PR249F03/catalogoPayloadReadback. Não prova TiDB,
// driver real, CAS distribuído, disponibilidade da 0152 nem durabilidade física.
// Nenhum listener, SDK, credencial, fetch global ou dado real é usado.
vi.mock("./_core/sdk", () => { throw new Error("PR249F04_TX_SDK_REAL_PROIBIDO"); });
vi.mock("./_core/env", () => { throw new Error("PR249F04_TX_ENV_REAL_PROIBIDO"); });
vi.mock("./_core/localDevStorage", () => { throw new Error("PR249F04_TX_STORAGE_REAL_PROIBIDO"); });
vi.mock("./storage", () => { throw new Error("PR249F04_TX_STORAGE_REAL_PROIBIDO"); });
vi.mock("./db", () => { throw new Error("PR249F04_TX_DB_REAL_PROIBIDO"); });

// Apenas para comprovar composição lazy/DI; não executa o adapter real.
const composicao = vi.hoisted(() => ({ factoryCalls: 0, getter: null as (() => Promise<any>) | null }));
vi.mock("./catalogoMatMedUploadFinalizacaoDb", () => ({
  criarFinalizacaoCatalogoDb: (getDb: () => Promise<any>) => {
    ++composicao.factoryCalls; composicao.getter = getDb;
    return {
      async assertAvailable() { await getDb(); },
      async obterMetadadosPersistidos() { return null; },
      async concluirEmTransacao() { throw new Error("PR249F04_TX_ADAPTER_REAL_NAO_SIMULADO"); },
      async adquirir() { throw new Error("PR249F04_TX_ADAPTER_REAL_NAO_SIMULADO"); },
      async concluir() { throw new Error("PR249F04_TX_ADAPTER_REAL_NAO_SIMULADO"); },
      async marcarIncerta() { throw new Error("PR249F04_TX_ADAPTER_REAL_NAO_SIMULADO"); },
    };
  },
}));

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const dialect = new MySqlDialect();
type Row = Record<string, any>;
type Terminal = { resposta: CatalogoFinalizacaoResposta; json: string; hash: string };
type Faults = { audit0?: boolean; corruptReadback?: boolean; commitAckPerdido?: boolean };

function bancoTransacional(faults: Faults = {}) {
  const state = {
    rows: [] as Row[], audits: [] as Row[], terminal: null as Terminal | null,
    commits: 0, rollbacks: 0, transactions: 0, writes: 0, readbacks: 0,
    events: [] as string[], tx: null as BancoCatalogoTiss | null,
  };
  const foraTx = () => { throw new Error("PR249F04_TX_ESCRITA_FORA_TRANSACAO"); };
  const db: BancoCatalogoTiss = {
    select: foraTx, insert: foraTx, update: foraTx, delete: foraTx,
    transaction: async callback => {
      ++state.transactions;
      const before = structuredClone({ rows: state.rows, audits: state.audits, terminal: state.terminal });
      let held = false;
      const tx: BancoCatalogoTiss = {
        select: (projection?: Row) => ({ from: (table: any) => {
          let condition: any;
          const result = () => {
            expect(held).toBe(true);
            if (table === estabelecimentos) return [{ id: 7 }];
            expect(table).toBe(catalogoBrasindiceSimpro);
            const q = dialect.sqlToQuery(condition);
            expect(q.sql).toMatch(/uf.* in \(/);
            expect(q.sql).toMatch(/edicao.* in \(/);
            expect(q.sql).toMatch(/codigo.* in \(/);
            expect(q.sql).toMatch(/fonte.*= \?/);
            const scope = /estabelecimento_id.*is null/i.test(q.sql) ? null : q.params[0];
            const rows = state.rows.filter(row => row.estabelecimentoId === scope &&
              row.fonte === q.params[q.params.length - 1] && q.params.includes(row.uf) &&
              q.params.includes(row.edicao) && q.params.includes(row.codigo));
            if (!projection) { ++state.readbacks; state.events.push("readback"); }
            return structuredClone(projection ? rows.map(row => Object.fromEntries(
              Object.keys(projection).map(key => [key, row[key]]),
            )) : rows.map(row => faults.corruptReadback ? { ...row, valorPf: "999.0000" } : row));
          };
          const b: any = {
            where: (c: any) => { condition = c; return b; }, orderBy: () => b, limit: () => b,
            for: async (mode: string) => {
              expect(mode).toBe("update");
              if (table === estabelecimentos) { held = true; state.events.push("anchor"); }
              return result();
            },
            then: (ok: any, fail: any) => Promise.resolve().then(result).then(ok, fail),
          };
          return b;
        } }),
        insert: (table: any) => ({ values: async (values: Row | Row[]) => {
          expect(held).toBe(true);
          if (table === auditLog) {
            state.events.push("audit");
            if (!faults.audit0) state.audits.push(structuredClone(values as Row));
            return [{ affectedRows: faults.audit0 ? 0 : 1 }];
          }
          expect(table).toBe(catalogoBrasindiceSimpro);
          ++state.writes; state.events.push("insert");
          const rows = values as Row[];
          rows.forEach(row => state.rows.push(structuredClone({ ...row, id: state.rows.length + 1 })));
          return [{ affectedRows: rows.length }];
        } }),
        update: (table: any) => ({ set: (payload: Row) => ({ where: async (condition: any) => {
          expect(table).toBe(catalogoBrasindiceSimpro); expect(held).toBe(true);
          const q = dialect.sqlToQuery(condition);
          const row = state.rows.find(row => row.id === q.params[q.params.length - 1]);
          if (!row) return [{ affectedRows: 0 }];
          Object.assign(row, structuredClone(payload)); state.events.push("update");
          return [{ affectedRows: 1 }];
        } }) }),
        delete: foraTx,
      };
      state.tx = tx;
      let resultado: Awaited<ReturnType<typeof callback>>;
      try {
        resultado = await callback(tx);
      } catch (err) {
        Object.assign(state, before); ++state.rollbacks; state.events.push("rollback");
        throw err;
      } finally { state.tx = null; }
      ++state.commits; state.events.push("commit");
      // Simula COMMIT realizado seguido de ACK perdido: não restaurar snapshot.
      if (faults.commitAckPerdido) throw new Error("PR249F04_TX_COMMIT_ACK_PERDIDO");
      return resultado;
    },
  };
  const finalizar: FinalizacaoTransacionalCatalogo = async (tx, resultado) => {
    expect(tx).toBe(state.tx); expect(tx).not.toBe(db);
    expect(state.events.at(-1)).toBe("audit");
    expect(state.audits).toHaveLength(1); expect(state.readbacks).toBe(state.writes);
    expect(state.commits).toBe(0);
    const resposta: CatalogoFinalizacaoResposta = { status: 200, body: resultado };
    const json = JSON.stringify(resposta);
    state.terminal = { resposta: JSON.parse(json), json, hash: hash(json) };
    state.events.push("resultado-terminal");
  };
  return { db, state, finalizar };
}

const input = {
  estabelecimentoId: 7, fonte: "brasindice" as const, uf: "GO", aliquotaIcms: 19,
  edicao: "1102", vigenciaInicio: "2026-11-01", importadoPorId: 42,
  importadoPorNome: "AUTOR SINTETICO",
};
const manual = { codigo: "SINT1", descricao: "ITEM SINTETICO", pf: "10", divisor: "4" };
const txt = Buffer.from([
  '"001","LAB SINTETICO","04111","ITEM SINTETICO","ALHB","CX 50","117.96","50","PFB","2.36","1102","0.00","S"',
  '"001","LAB SINTETICO","04111","ITEM SINTETICO","ALHB","CX 50","200.00","50","PMC","4.00","1102","0.00","S"',
].join("\r\n"));

// ZIP sintético mínimo (STORE), sem pacote/CLI/instalação nem fontes externas.
function zipSintetico(nome: string, bytes: Buffer): Buffer {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  const name = Buffer.from(nome, "ascii");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(bytes.length, 18);
  local.writeUInt32LE(bytes.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(bytes.length, 20);
  central.writeUInt32LE(bytes.length, 24); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + bytes.length, 16);
  return Buffer.concat([local, name, bytes, central, name, end]);
}

const caminhos = [
  "manual-lotes", "base64-txt", "file-txt", "file-dbf", "base64-dbf",
  "file-zip-txt", "base64-zip-txt", "file-zip-dbf", "base64-zip-dbf",
] as const;
type Caminho = typeof caminhos[number];
async function importarFixture(caminho: Caminho, db: BancoCatalogoTiss, finalizacaoTransacional?: FinalizacaoTransacionalCatalogo) {
  if (caminho === "manual-lotes") {
    return importarCatalogoBrasindiceSimpro(db, { ...input, finalizacaoTransacional,
      itensManuais: Array.from({ length: 201 }, (_, i) => ({ ...manual, codigo: `SINT${i}` })),
    });
  }
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "PR249F04-tx-"));
  try {
    const ehDbf = caminho.includes("dbf"), ehZip = caminho.includes("zip");
    let bytes = txt;
    if (ehDbf) {
      const dbfPath = path.join(root, "simpro-sintetico.dbf");
      const dbf = await DBFFile.create(dbfPath, [
        { name: "CD_SIMPRO", type: "C", size: 12 }, { name: "DESCRICAO", type: "C", size: 40 },
        { name: "PC_EM_FAB", type: "N", size: 12, decs: 4 }, { name: "QTDE_EMBAL", type: "N", size: 10, decs: 2 },
      ]);
      await dbf.appendRecords(Array.from({ length: 501 }, (_, i) => ({
        CD_SIMPRO: `DBF${i}`, DESCRICAO: "MATERIAL SINTETICO", PC_EM_FAB: 10, QTDE_EMBAL: 4,
      })));
      bytes = await fsp.readFile(dbfPath);
    }
    const interno = ehDbf ? "simpro-sintetico.dbf" : "brasindice-sintetico.txt";
    const nome = ehZip ? "catalogo-sintetico.zip" : interno;
    if (ehZip) bytes = zipSintetico(interno, bytes);
    const params = { ...input, finalizacaoTransacional,
      ...(ehDbf ? { fonte: "simpro" as const, uf: "BR", aliquotaIcms: null } : {}),
    };
    if (caminho.startsWith("base64")) {
      return await importarCatalogoBrasindiceSimpro(db, {
        ...params, nomeArquivo: nome, conteudoBase64: bytes.toString("base64"),
      });
    }
    const filePath = path.join(root, nome);
    // DBF já existe no diretório exclusivo; escrever os mesmos bytes é intencional.
    await fsp.writeFile(filePath, bytes);
    return await importarCatalogoBrasindiceSimproDeArquivo(db, {
      ...params, filePath, nomeArquivoOriginal: nome,
    });
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
}

function assertTerminal(banco: ReturnType<typeof bancoTransacional>, resultado: ResultadoImportacaoCatalogo) {
  expect(banco.state.terminal?.resposta).toEqual({ status: 200, body: resultado });
  expect(banco.state.terminal?.json).toBe(JSON.stringify({ status: 200, body: resultado }));
  expect(banco.state.terminal?.hash).toBe(hash(banco.state.terminal!.json));
  expect(banco.state.commits).toBe(1); expect(banco.state.rollbacks).toBe(0);
  expect(banco.state.transactions).toBe(1);
  expect(banco.state.events.slice(-3)).toEqual(["audit", "resultado-terminal", "commit"]);
}

describe("PR249F04 — callback no writer real, banco sintético (não prova física)", () => {
  it.each(caminhos)("%s entrega resultado integral na tx depois de TODOS os lotes/readback/audit antes de commit", async caminho => {
    const banco = bancoTransacional();
    const callback = vi.fn(banco.finalizar);
    const out = await importarFixture(caminho, banco.db, callback);
    expect(callback).toHaveBeenCalledTimes(1); expect(callback.mock.calls[0][1]).toBe(out);
    if (caminho === "manual-lotes") {
      expect(out).toEqual({ inseridos: 201, atualizados: 0, ignorados: 0,
        totalLidas: 201, errosAmostra: [], totalErros: 0, formatoDetectado: "manual" });
      expect(banco.state.writes).toBe(2);
    } else if (caminho.includes("dbf")) {
      expect(out).toEqual({ inseridos: 501, atualizados: 0, ignorados: 0,
        totalLidas: 501, errosAmostra: [], totalErros: 0,
        formatoDetectado: caminho.includes("zip") ? "simpro_zip_dbf" : "simpro_dbf" });
      expect(banco.state.writes).toBe(2);
    } else {
      expect(out).toEqual({ inseridos: 1, atualizados: 0, ignorados: 1,
        totalLidas: 2, errosAmostra: [], totalErros: 0, formatoDetectado: "brasindice_txt_oficial" });
    }
    assertTerminal(banco, out);
  });

  it.each(caminhos)("%s falha na finalização da tx desfaz preços, audit e terminal juntos", async caminho => {
    const banco = bancoTransacional();
    await expect(importarFixture(caminho, banco.db, async (tx, out) => {
      await banco.finalizar(tx, out);
      throw new Error("PR249F04_TX_RESULTADO_ACK_PERDIDO_ANTES_COMMIT");
    })).rejects.toThrow("PR249F04_TX_RESULTADO_ACK_PERDIDO_ANTES_COMMIT");
    expect(banco.state.rows).toEqual([]); expect(banco.state.audits).toEqual([]);
    expect(banco.state.terminal).toBeNull(); expect(banco.state.commits).toBe(0);
    expect(banco.state.rollbacks).toBe(1); expect(banco.state.transactions).toBe(1);
  });

  it("aguarda a callback antes de COMMIT/retorno do importer", async () => {
    const banco = bancoTransacional();
    let entered!: () => void, liberar!: () => void;
    const entrada = new Promise<void>(resolve => { entered = resolve; });
    const trava = new Promise<void>(resolve => { liberar = resolve; });
    let returned = false;
    const pending = importarFixture("base64-txt", banco.db, async (tx, out) => {
      entered(); await trava; await banco.finalizar(tx, out);
    }).then(out => { returned = true; return out; });
    try {
      await entrada;
      expect(banco.state.commits).toBe(0); expect(returned).toBe(false);
      expect(banco.state.audits).toHaveLength(1); expect(banco.state.terminal).toBeNull();
    } finally { liberar(); }
    assertTerminal(banco, await pending);
  });

  it.each(["audit", "readback"])("falha %s não chama callback e impede commit", async fault => {
    const banco = bancoTransacional({ audit0: fault === "audit", corruptReadback: fault === "readback" });
    const callback = vi.fn(banco.finalizar);
    await expect(importarFixture("manual-lotes", banco.db, callback)).rejects.toThrow(
      fault === "audit" ? "AUDITORIA_CATALOGO_NAO_CONFIRMADA" : "READBACK_CATALOGO",
    );
    expect(callback).not.toHaveBeenCalled(); expect(banco.state.rows).toEqual([]);
    expect(banco.state.audits).toEqual([]); expect(banco.state.terminal).toBeNull();
    expect(banco.state.commits).toBe(0); expect(banco.state.rollbacks).toBe(1);
  });

  it.each(["base64-txt", "file-dbf"] as const)("%s sem callback preserva callers legados/multipart", async caminho => {
    const banco = bancoTransacional();
    expect(await importarFixture(caminho, banco.db)).toMatchObject({ totalErros: 0 });
    expect(banco.state.commits).toBe(1); expect(banco.state.terminal).toBeNull();
    expect(banco.state.events.at(-2)).toBe("audit");
  });

  it("ACK perdido APÓS COMMIT preserva resultado integral junto com preços/audit", async () => {
    const banco = bancoTransacional({ commitAckPerdido: true });
    await expect(importarFixture("base64-txt", banco.db, banco.finalizar)).rejects.toThrow("COMMIT_ACK_PERDIDO");
    expect(banco.state.commits).toBe(1); expect(banco.state.rollbacks).toBe(0);
    expect(banco.state.rows).toHaveLength(1); expect(banco.state.audits).toHaveLength(1);
    expect(banco.state.terminal?.resposta.status).toBe(200);
    expect(banco.state.terminal?.hash).toBe(hash(banco.state.terminal!.json));
  });
});

// Store EXPLICITAMENTE sintético: testa só consumo da API pela rota e ligação
// com o writer real. Não importa nem substitui a prova do adapter Db dedicado.
function fixtureRouter(faults: Faults & { concluirAckPerdido?: boolean; callbackIgnorada?: boolean } = {}) {
  const banco = bancoTransacional(faults);
  const sessionId = "a".repeat(48);
  let clock = Date.UTC(2026, 10, 25), user: { id: number; role: string } | null = { id: 42, role: "user" };
  let autorizado = true, ocupado: CatalogoFinalizacaoClaim | null = null, incerto = false;
  let erroTerminal: CatalogoFinalizacaoResposta | null = null;
  const meta: CatalogoUploadSessaoMeta = {
    version: 1, sessionId, userId: 42, userName: "AUTOR SINTETICO", estabelecimentoId: 7,
    fonte: "brasindice", uf: "GO", aliquotaIcms: 19, edicao: "1102",
    vigenciaInicio: "2026-11-01", vigenciaFim: null, nomeArquivo: "catalogo-sintetico.txt",
    tamanhoBytes: txt.length, chunkSize: txt.length, totalChunks: 1, expiresAt: clock + 60_000,
  };
  const map = new Map<string, Buffer>([
    [`catalogo-matmed-uploads/v1/${sessionId}/meta.json`, Buffer.from(JSON.stringify(meta))],
    [`catalogo-matmed-uploads/v1/${sessionId}/part-0.bin`, txt],
  ]);
  const parts = [{ index: 0, sha256: hash(txt) }];
  const identidade = (c: CatalogoFinalizacaoClaim) => JSON.stringify([
    c.sessionId, c.userId, c.estabelecimentoId, c.manifestHash, c.metadataJson, c.partsJson,
  ]);
  const cas = (c: CatalogoFinalizacaoClaim) => {
    if (!ocupado || identidade(c) !== identidade(ocupado) || c.executionId !== ocupado.executionId) {
      throw new Error("PR249F04_TX_CAS_REJEITADO");
    }
  };
  const store: CatalogoFinalizacaoStore = {
    async assertAvailable() {},
    obterMetadadosPersistidos: vi.fn(async (id, owner) => {
      if (ocupado && id === ocupado.sessionId) {
        if (owner !== ocupado.userId) throw Object.assign(new Error("Proprietário inválido sintético"), { status: 403 });
        return ocupado.metadataJson ?? null;
      }
      return null;
    }),
    adquirir: vi.fn(async c => {
      if (ocupado) {
        if (identidade(c) !== identidade(ocupado)) return { estado: "conflito" };
        const resposta = banco.state.terminal?.resposta ?? erroTerminal;
        if (resposta) return { estado: "replay", resposta };
        return { estado: incerto ? "incerto" : "ocupado" };
      }
      if (c.now >= c.expiresAt) return { estado: "expirado" };
      ocupado = { ...c };
      return { estado: "adquirido" };
    }),
    concluirEmTransacao: vi.fn(async (tx, c, resposta) => {
      cas(c); expect(resposta.status).toBe(200);
      await banco.finalizar(tx, resposta.body as ResultadoImportacaoCatalogo);
    }),
    concluir: vi.fn(async (c, resposta) => {
      cas(c);
      if (resposta.status === 200) {
        // Mesmo contrato requerido ao store real: fora da tx só confirma ACK.
        if (!banco.state.terminal || banco.state.terminal.json !== JSON.stringify(resposta)) {
          throw new Error("PR249F04_TX_200_SEM_TERMINAL_TRANSACIONAL");
        }
        expect(banco.state.commits).toBe(1); expect(banco.state.tx).toBeNull();
      } else erroTerminal = structuredClone(resposta);
      if (faults.concluirAckPerdido) throw new Error("PR249F04_TX_ACK_TERMINAL_PERDIDO");
    }),
    marcarIncerta: vi.fn(async c => {
      cas(c);
      if (!banco.state.terminal && !erroTerminal) incerto = true;
    }),
  };
  const getDb = vi.fn(async () => banco.db);
  const storageGet = vi.fn(async (key: string, max: number) => {
    const value = map.get(key);
    if (!value) throw Object.assign(new Error("Storage ausente sintético"), { status: 404 });
    if (value.length > max) throw Object.assign(new Error("Storage limite sintético"), { status: 409 });
    return Buffer.from(value);
  });
  const importarArquivo = vi.fn(async (db: BancoCatalogoTiss, params: Parameters<CatalogoUploadDeps["importarArquivo"]>[1]) => {
    expect(params.finalizacaoTransacional).toEqual(expect.any(Function));
    return importarCatalogoBrasindiceSimproDeArquivo(db, faults.callbackIgnorada
      ? { ...params, finalizacaoTransacional: undefined } : params);
  });
  const deps: CatalogoUploadDeps = {
    authenticate: async () => user, authorizeHospital: async () => autorizado,
    getDb, storage: { async put(key, bytes) { map.set(key, bytes); }, get: storageGet },
    importarArquivo, finalizacao: store, criarTemporario: criarTemporarioCatalogo, now: () => clock,
  };
  const app = express(); app.use(express.json()); app.use(criarCatalogoMatMedUploadRouter(deps));
  const finalizar = (ctx: RouterDiretoContexto, extra: Row = {}) => fetchDireto(ctx, `${ctx.baseUrl}${BASE}/${sessionId}/finalizar`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ parts, ...extra }),
  });
  return {
    app, banco, store, deps, meta, parts, sessionId, map, finalizar, getDb, storageGet, importarArquivo,
    expire: () => { clock = meta.expiresAt + 1; }, setUser: (u: typeof user) => { user = u; },
    revoke: () => { autorizado = false; },
  };
}

describe("PR249F04 — rota + writer real, store sintético, transporte direto sem rede", () => {
  it("default é lazy e factory recebe getter override exato, sem conexão/import db na composição", async () => {
    const before = composicao.factoryCalls;
    const getDb = vi.fn(async () => ({ sintetico: true }));
    const put = vi.fn(async (_key: string, _bytes: Buffer) => {});
    const importer = vi.fn(async () => { throw new Error("IMPORTER_NAO_DEVE_SER_CHAMADO"); });
    const router = criarCatalogoMatMedUploadRouter({
      authenticate: async () => ({ id: 42, role: "user" }), authorizeHospital: async () => true,
      getDb, storage: { put, async get() { throw new Error("STORAGE_NAO_DEVE_SER_LIDO"); } },
      importarArquivo: importer,
    });
    expect(composicao.factoryCalls).toBe(before); expect(getDb).not.toHaveBeenCalled();
    const app = express(); app.use(express.json()); app.use(router);
    await comRouter(app, async ctx => {
      const response = await fetchDireto(ctx, `${ctx.baseUrl}${BASE}/iniciar`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, nomeArquivo: "catalogo-sintetico.txt", tamanhoBytes: txt.length }),
      });
      expect(response.status).toBe(200); expect(composicao.factoryCalls).toBe(before + 1);
      expect(composicao.getter).toBe(getDb); expect(getDb).toHaveBeenCalledTimes(1);
      expect(put).toHaveBeenCalledTimes(1); expect(importer).not.toHaveBeenCalled();
    });
  });

  it("claim carrega JSON server-generated e callback usa exatamente claim/tx/200/resultado; concluir só ACK", async () => {
    const f = fixtureRouter();
    await comRouter(f.app, async ctx => {
      const response = await f.finalizar(ctx, {
        metadataJson: "CLIENTE_NAO_ESCOLHE", partsJson: "CLIENTE_NAO_ESCOLHE",
        finalizacaoTransacional: "CLIENTE_NAO_ESCOLHE", executionId: "CLIENTE_NAO_ESCOLHE",
      });
      expect(response.status).toBe(200);
      const body = await response.json() as ResultadoImportacaoCatalogo;
      assertTerminal(f.banco, body);
      const adquirir = vi.mocked(f.store.adquirir), dentro = vi.mocked(f.store.concluirEmTransacao!), ack = vi.mocked(f.store.concluir);
      const c = adquirir.mock.calls[0][0];
      expect(c.metadataJson).toBe(JSON.stringify(f.meta)); expect(c.partsJson).toBe(JSON.stringify(f.parts));
      expect(c.executionId).toMatch(/^[a-f0-9]{48}$/); expect(c.executionId).not.toBe("CLIENTE_NAO_ESCOLHE");
      expect(dentro).toHaveBeenCalledTimes(1); expect(dentro.mock.calls[0][1]).toBe(c);
      expect(dentro.mock.calls[0][0]).not.toBe(f.banco.db);
      expect(dentro.mock.calls[0][2]).toEqual({ status: 200, body });
      expect(ack).toHaveBeenCalledTimes(1); expect(ack.mock.calls[0]).toEqual([c, { status: 200, body }]);
      expect(f.banco.state.events.slice(-3)).toEqual(["audit", "resultado-terminal", "commit"]);
    });
  });

  it("replay após TTL e perda completa do storage usa meta durável, sem getDb/remontagem/importer; revalida auth atual", async () => {
    const f = fixtureRouter();
    await comRouter(f.app, async ctx => {
      const original = await f.finalizar(ctx); const body = await original.json();
      expect(original.status).toBe(200); f.expire(); f.map.clear();
      f.getDb.mockClear(); f.storageGet.mockClear(); f.importarArquivo.mockClear();
      const replay = await f.finalizar(ctx);
      expect(replay.status).toBe(200); expect(await replay.json()).toEqual(body);
      expect(f.getDb).not.toHaveBeenCalled(); expect(f.storageGet).not.toHaveBeenCalled();
      expect(f.importarArquivo).not.toHaveBeenCalled();
      f.setUser(null); expect((await f.finalizar(ctx)).status).toBe(401);
      f.setUser({ id: 43, role: "admin" }); expect((await f.finalizar(ctx)).status).toBe(403);
      f.setUser({ id: 42, role: "user" }); f.revoke(); expect((await f.finalizar(ctx)).status).toBe(403);
      expect(f.getDb).not.toHaveBeenCalled(); expect(f.storageGet).not.toHaveBeenCalled();
    });
  });

  it.each(["commit", "concluir"])("perda de ACK %s preserva terminal; resposta incerta seguida de replay sem reimportar", async ack => {
    const f = fixtureRouter({ commitAckPerdido: ack === "commit", concluirAckPerdido: ack === "concluir" });
    await comRouter(f.app, async ctx => {
      const lost = await f.finalizar(ctx);
      expect(lost.status).toBe(409); expect(await lost.json()).toMatchObject({ code: "CATALOGO_FINALIZACAO_INCERTA" });
      expect(f.banco.state.terminal?.resposta.status).toBe(200); expect(f.banco.state.commits).toBe(1);
      const replay = await f.finalizar(ctx);
      expect(replay.status).toBe(200); expect(await replay.json()).toEqual(f.banco.state.terminal?.resposta.body);
      expect(f.importarArquivo).toHaveBeenCalledTimes(1);
      expect(f.store.marcarIncerta).toHaveBeenCalledTimes(1); expect(f.banco.state.rollbacks).toBe(0);
    });
  });

  it("falha callback faz rollback conjunto e permanece incerto, sem segunda importação/nova sessão automática", async () => {
    const f = fixtureRouter();
    const original = f.store.concluirEmTransacao!;
    f.store.concluirEmTransacao = vi.fn(async (...args) => {
      await original(...args); throw new Error("ACK_RESULTADO_ANTES_COMMIT");
    });
    await comRouter(f.app, async ctx => {
      expect((await f.finalizar(ctx)).status).toBe(409);
      expect((await f.finalizar(ctx)).status).toBe(409);
      expect(f.banco.state.rows).toEqual([]); expect(f.banco.state.audits).toEqual([]);
      expect(f.banco.state.terminal).toBeNull(); expect(f.banco.state.rollbacks).toBe(1);
      expect(f.banco.state.commits).toBe(0); expect(f.importarArquivo).toHaveBeenCalledTimes(1);
      expect(f.store.concluir).not.toHaveBeenCalled();
    });
  });

  it("importer que ignora callback não consegue criar HTTP 200 via concluir fora da tx", async () => {
    const f = fixtureRouter({ callbackIgnorada: true });
    await comRouter(f.app, async ctx => {
      const response = await f.finalizar(ctx);
      expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: "CATALOGO_FINALIZACAO_INCERTA" });
      expect(f.banco.state.commits).toBe(1); expect(f.banco.state.terminal).toBeNull();
      expect(f.store.concluirEmTransacao).not.toHaveBeenCalled();
      expect((await f.finalizar(ctx)).status).toBe(409); expect(f.importarArquivo).toHaveBeenCalledTimes(1);
    });
  });

  it("lookup durável com falha não cai no storage nem assume sessão nova", async () => {
    const f = fixtureRouter();
    f.store.obterMetadadosPersistidos = vi.fn(async () => {
      throw Object.assign(new Error("Lookup indisponível sintético"), { status: 503 });
    });
    await comRouter(f.app, async ctx => {
      expect((await f.finalizar(ctx)).status).toBe(503);
      expect(f.storageGet).not.toHaveBeenCalled(); expect(f.store.adquirir).not.toHaveBeenCalled();
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });

  it.each(["json", "session", "scope", "ttl", "size", "iso", "tipo"])("meta durável inválida (%s) não usa storage nem claim", async fault => {
    const f = fixtureRouter();
    const raw = { ...f.meta };
    if (fault === "session") raw.sessionId = "b".repeat(48);
    if (fault === "scope") (raw as Row).estabelecimentoId = "7";
    if (fault === "ttl") raw.expiresAt = NaN;
    if (fault === "size") raw.totalChunks = 2;
    if (fault === "iso") raw.vigenciaInicio = "2026-02-30";
    if (fault === "tipo") (raw as Row).tipoItemPadrao = "tipo-invalido";
    f.store.obterMetadadosPersistidos = vi.fn(async () => fault === "json" ? "{invalido" : JSON.stringify(raw));
    await comRouter(f.app, async ctx => {
      expect((await f.finalizar(ctx)).status).toBe(409);
      expect(f.storageGet).not.toHaveBeenCalled(); expect(f.store.adquirir).not.toHaveBeenCalled();
      expect(f.importarArquivo).not.toHaveBeenCalled();
    });
  });
});

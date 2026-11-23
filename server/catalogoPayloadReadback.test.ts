import Decimal from "decimal.js";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DBFFile } from "dbffile";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { auditLog, catalogoBrasindiceSimpro, estabelecimentos } from "../drizzle/schema";
import { importarCatalogoBrasindiceSimpro, importarCatalogoBrasindiceSimproDeArquivo } from "./catalogoBrasindiceSimproService";

// Somente o banco é simulado: normalização, merge, chunks, guards e auditoria são código real.
type Row = Record<string, any>;
type Faults = {
  persist?: (row: Row, write: number) => void;
  readback?: (rows: Row[], read: number) => Row[];
  insert0?: boolean;
  update0?: boolean;
  audit0?: boolean;
  secondChunkFail?: boolean;
};
const dialect = new MySqlDialect();
function adapter(faults: Faults = {}, initial: Row[] = []) {
  const state = { rows: structuredClone(initial), audits: [] as Row[], commits: 0, rollbacks: 0,
    writes: 0, updates: 0, auditAttempts: 0, readbacks: 0, locks: 0, events: [] as string[], conditions: [] as any[] };
  const db: any = {
    transaction: async (callback: any) => {
      const before = structuredClone({ rows: state.rows, audits: state.audits });
      const rrSnapshot = structuredClone(state.rows);
      let held = false, catalogReads = 0;
      const tx: any = {
        select: (projection?: Row) => ({ from: (table: any) => {
          const anchor = table === estabelecimentos;
          const readback = !anchor && ++catalogReads % 2 === 0;
          let condition: any;
          const result = (current: boolean) => {
            if (anchor) return [{ id: 10 }];
            expect(held).toBe(true);
            state.events.push(readback ? "readback" : "existing-current");
            const q = dialect.sqlToQuery(condition);
            state.conditions.push(q);
            expect(q.sql).toContain("fonte");
            expect(q.sql).toContain("estabelecimento_id");
            const scope = /estabelecimento_id.*is null/i.test(q.sql) ? null : q.params[0];
            let rows = structuredClone(current ? state.rows : rrSnapshot)
              .filter(row => row.estabelecimentoId === scope && row.fonte === q.params[q.params.length - 1]);
            if (readback) { ++state.readbacks; rows = faults.readback?.(rows, state.readbacks) ?? rows; }
            // Aplica a projeção real: readback parcial nunca vê os preços corrompidos.
            return projection ? rows.map(row => Object.fromEntries(Object.keys(projection).map(key => [key, row[key]]))) : rows;
          };
          const b: any = {
            where: (c: any) => { condition = c; return b; }, orderBy: () => b, limit: () => b,
            for: async (mode: string) => {
              expect(mode).toBe("update");
              if (anchor) { held = true; ++state.locks; state.events.push("anchor"); }
              return result(true);
            },
            then: (ok: any, fail: any) => Promise.resolve(result(false)).then(ok, fail),
          };
          return b;
        } }),
        insert: (table: any) => ({ values: async (values: Row | Row[]) => {
          expect(held).toBe(true);
          if (table === auditLog) {
            ++state.auditAttempts; state.events.push("audit");
            if (!faults.audit0) state.audits.push(structuredClone(values as Row));
            return [{ affectedRows: faults.audit0 ? 0 : 1 }];
          }
          expect(table).toBe(catalogoBrasindiceSimpro);
          ++state.writes; state.events.push("insert");
          if (faults.secondChunkFail && state.writes === 2) throw new Error("SEGUNDO_CHUNK");
          const rows = values as Row[];
          if (!faults.insert0) rows.forEach(value => {
            const row = structuredClone({ ...value, id: state.rows.length + 1 });
            faults.persist?.(row, state.writes); state.rows.push(row);
          });
          return [{ affectedRows: faults.insert0 ? 0 : rows.length }];
        } }),
        update: (table: any) => ({ set: (payload: Row) => ({ where: async (condition: any) => {
          expect(table).toBe(catalogoBrasindiceSimpro); expect(held).toBe(true);
          ++state.updates; state.events.push("update");
          const q = dialect.sqlToQuery(condition);
          const row = state.rows.find(row => row.id === q.params[q.params.length - 1]);
          if (!faults.update0 && row) { Object.assign(row, structuredClone(payload)); faults.persist?.(row, state.updates); }
          return [{ affectedRows: faults.update0 ? 0 : 1 }];
        } }) }),
      };
      try { const result = await callback(tx); ++state.commits; return result; }
      catch (error) { state.rows = before.rows; state.audits = before.audits; ++state.rollbacks; throw error; }
    },
  };
  return { db, state };
}
const manual = {
  codigo: " á-item ", descricao: "ITEM SINTETICO", tuss: "00123456", ean: "7890000000001",
  codigo_tabela: "20", laboratorio: "LAB", apresentacao: "CX 4", unidade: "UN", divisor: "4",
  pf: "10", pmc: "20", pmvg: "8", hospitalar: "S", generico: "S", anvisa: "0000123456", lista: "P",
};
const input = (extra: Row = {}) => ({ estabelecimentoId: 10, fonte: "brasindice" as const,
  uf: "GO", aliquotaIcms: 19, edicao: " edição-23 ", vigenciaInicio: "2026-11-01", vigenciaFim: "2026-11-30",
  nomeArquivo: "catalogo-sintetico.csv", importadoPorId: 42, importadoPorNome: "AUTOR SINTETICO", itensManuais: [manual], ...extra });
function rolledBack(state: ReturnType<typeof adapter>["state"], initial: Row[] = []) {
  expect(state.rows).toEqual(initial); expect(state.audits).toEqual([]);
  expect(state.commits).toBe(0); expect(state.rollbacks).toBe(1);
}

describe("CATALOGO_PAYLOAD_READBACK: confirmação material fail-closed", () => {
  it("CAT-PAYLOAD-READBACK PF10 materializado PF/unitário999 rejeita antes audit/commit", async () => {
    const { db, state } = adapter({ persist: row => { row.valorPf = "999.0000"; row.valorUnitarioPf = "999.0000"; } });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO");
    expect(state.writes).toBe(1); expect(state.readbacks).toBe(1); expect(state.auditAttempts).toBe(0); rolledBack(state);
  });

  const divergences: Array<[string, any]> = [
    ["estabelecimentoId", 99], ["fonte", "simpro"], ["uf", "SP"], ["edicao", "OUTRA"], ["codigo", "OUTRO"],
    ["aliquotaIcms", "18.00"], ["tipoItem", "material"], ["codigoTuss", "999"], ["codigoEan", "999"],
    ["codigoTissTabela", "18"], ["descricao", "DIVERGENTE"], ["laboratorio", null], ["apresentacao", null], ["unidade", null],
    ["fatorFracionamento", "4.000001"], ["valorPf", "10.0001"], ["valorPmc", "20.0001"], ["valorPmvg", "8.0001"],
    ["valorUnitarioPf", "2.5001"], ["valorUnitarioPmc", "5.0001"], ["valorUnitarioPmvg", "2.0001"],
    ["restritoHospitalar", "nao"], ["generico", "nao"], ["registroAnvisa", null], ["listaPisCofins", null],
    ["vigenciaInicio", "2026-11-02"], ["vigenciaFim", null], ["ativo", "nao"], ["origemArquivo", null],
    ["importadoPorId", 43], ["importadoPorNome", null],
  ];
  it.each(divergences)("divergência em %s faz rollback antes auditoria", async (field, value) => {
    const { db, state } = adapter({ readback: rows => rows.map(row => ({ ...row, [field]: value })) });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO");
    expect(state.readbacks).toBe(1); expect(state.auditAttempts).toBe(0); rolledBack(state);
  });

  it.each(["valorPf", "aliquotaIcms", "vigenciaInicio", "vigenciaFim", "ativo", "importadoPorId", "estabelecimentoId"])("campo %s ausente não assume default/null", async field => {
    const { db, state } = adapter({ readback: rows => rows.map(row => { delete row[field]; return row; }) });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO");
    expect(state.auditAttempts).toBe(0); rolledBack(state);
  });
  it.each(["NaN", "Infinity", "10,0000", 10, "10.0000000000000000001"])("decimal inválido/impreciso %s falha sem float/tolerância", async value => {
    const { db, state } = adapter({ readback: rows => rows.map(row => ({ ...row, valorPf: value })) });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO");
    expect(state.auditAttempts).toBe(0); rolledBack(state);
  });
  it.each(["2026-02-30", "2026-11-01 99:00:00", new Date(NaN)])("vigência inválida %s falha fechado", async value => {
    const { db, state } = adapter({ readback: rows => rows.map(row => ({ ...row, vigenciaInicio: value })) });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO"); rolledBack(state);
  });
  it("readback ausente faz rollback", async () => {
    const { db, state } = adapter({ readback: () => [] });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO_NAO_CONFIRMADO");
    expect(state.auditAttempts).toBe(0); rolledBack(state);
  });
  it.each([false, true])("readback duplicado identidade normalizada, divergente=%s, faz rollback", async divergent => {
    const { db, state } = adapter({ readback: rows => [...rows, { ...rows[0], id: 999, codigo: " á-item ", edicao: " edição-23 ", ...(divergent ? { valorPf: "999.0000" } : {}) }] });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("READBACK_CATALOGO");
    expect(state.auditAttempts).toBe(0); rolledBack(state);
  });
  it("affectedRows0 na inserção faz rollback", async () => {
    const { db, state } = adapter({ insert0: true });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("INSERCAO_CATALOGO_NAO_CONFIRMADA");
    expect(state.readbacks).toBe(0); expect(state.auditAttempts).toBe(0); rolledBack(state);
  });
  it("audit0 depois de readback integral desfaz importação", async () => {
    const { db, state } = adapter({ audit0: true });
    await expect(importarCatalogoBrasindiceSimpro(db, input())).rejects.toThrow("AUDITORIA_CATALOGO_NAO_CONFIRMADA");
    expect(state.readbacks).toBe(1); expect(state.auditAttempts).toBe(1); rolledBack(state);
  });
  it.each(["throw", "payload"])("falha %s segundo chunk desfaz o primeiro confirmado", async kind => {
    const { db, state } = adapter({ secondChunkFail: kind === "throw", persist: (row, write) => { if (kind === "payload" && write === 2) row.valorPf = "999"; } });
    const itensManuais = Array.from({ length: 201 }, (_, i) => ({ ...manual, codigo: `C${i}` }));
    await expect(importarCatalogoBrasindiceSimpro(db, input({ itensManuais }))).rejects.toThrow(kind === "throw" ? "SEGUNDO_CHUNK" : "READBACK_CATALOGO");
    expect(state.writes).toBe(2); expect(state.readbacks).toBe(kind === "throw" ? 1 : 2);
    expect(state.auditAttempts).toBe(0); rolledBack(state);
  });

  it.each([10, null])("positivo escopo %s decimal equivalente e Date/ISO/DATETIME válido", async estabelecimentoId => {
    const { db, state } = adapter({ readback: rows => rows.map(row => ({ ...row,
      valorPf: "10.0", valorPmc: "20", valorPmvg: "8.000000", fatorFracionamento: "4", aliquotaIcms: "19",
      vigenciaInicio: "2026-11-01 00:00:00", vigenciaFim: "2026-11-30T12:00:00.000Z",
    })) });
    const out = await importarCatalogoBrasindiceSimpro(db, input({ estabelecimentoId, autorizarGlobalAdmin: estabelecimentoId === null }));
    expect(out).toMatchObject({ inseridos: 1, atualizados: 0, totalErros: 0 });
    expect(state.rows[0]).toMatchObject({ estabelecimentoId, codigo: "A-ITEM", edicao: "EDICAO-23", valorPf: "10.0000", valorUnitarioPf: "2.5000" });
    expect(state.commits).toBe(1); expect(state.rollbacks).toBe(0); expect(state.locks).toBe(1);
    expect(state.events).toEqual(["anchor", "existing-current", "insert", "readback", "audit"]);
    expect(state.audits).toHaveLength(1); expect(state.audits[0].valoresNovos.inseridos).toBe(1);
  });
  it("GLOBAL sem admin explícito não entra na transação", async () => {
    const { db, state } = adapter();
    await expect(importarCatalogoBrasindiceSimpro(db, input({ estabelecimentoId: null }))).rejects.toThrow("global bloqueada");
    expect(state.events).toEqual([]); expect(state.commits).toBe(0); expect(state.rollbacks).toBe(0);
  });
  it("repetição normalizada atualiza 1:1 e merge preserva PMC/PMVG, aliases e hospitalar", async () => {
    const { db, state } = adapter();
    await importarCatalogoBrasindiceSimpro(db, input());
    const out = await importarCatalogoBrasindiceSimpro(db, input({ edicao: "EDICAO-23", itensManuais: [{ codigo: "A-ITEM", descricao: "REIMPORTADO", pf: "12", divisor: "4" }] }));
    expect(out).toMatchObject({ inseridos: 0, atualizados: 1 }); expect(state.rows).toHaveLength(1);
    expect(state.rows[0]).toMatchObject({ valorPf: "12.0000", valorUnitarioPf: "3.0000", valorPmc: "20.0000", valorUnitarioPmc: "5.0000", valorPmvg: "8.0000", codigoTuss: "00123456", codigoEan: "7890000000001", restritoHospitalar: "sim", registroAnvisa: "0000123456" });
    expect(state.commits).toBe(2); expect(state.rollbacks).toBe(0); expect(state.audits).toHaveLength(2);
  });
  it.each(["payload", "affectedRows"])("UPDATE %s divergente preserva edição anterior integral", async kind => {
    const seed = adapter(); await importarCatalogoBrasindiceSimpro(seed.db, input());
    const initial = structuredClone(seed.state.rows);
    const { db, state } = adapter({ update0: kind === "affectedRows", persist: row => { if (kind === "payload") row.valorUnitarioPmc = "999"; } }, initial);
    await expect(importarCatalogoBrasindiceSimpro(db, input({ itensManuais: [{ codigo: "A-ITEM", descricao: "REIMPORTADO", pf: "12" }] }))).rejects.toThrow(kind === "payload" ? "READBACK_CATALOGO" : "ATUALIZACAO_CATALOGO_NAO_CONFIRMADA");
    expect(state.updates).toBe(1); expect(state.auditAttempts).toBe(0); rolledBack(state, initial);
  });
  it("decimais perto do limite preservam 4/6 casas e nulidade legítima", async () => {
    const { db, state } = adapter();
    await importarCatalogoBrasindiceSimpro(db, input({ vigenciaFim: null, itensManuais: [{ codigo: "MAX", descricao: "MAX", pf: "9999999999.9999", valor_unitario_pf: "9999999999.9999", divisor: "99999999.999999" }] }));
    expect(state.rows[0]).toMatchObject({ valorPf: "9999999999.9999", fatorFracionamento: "99999999.999999", valorPmc: null, valorPmvg: null, vigenciaFim: null });
    expect(new Decimal(state.rows[0].valorPf).eq("9999999999.9999")).toBe(true); expect(state.commits).toBe(1);
  });

  it.each([false, true])("arquivo DBF Simpro usa mesmo readback integral; corrupção=%s", async corrupted => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "cat-readback-dbf-"));
    try {
      const filePath = path.join(tmp, "simpro-sintetico.dbf");
      const dbf = await DBFFile.create(filePath, [
        { name: "CD_SIMPRO", type: "C", size: 12 }, { name: "DESCRICAO", type: "C", size: 40 },
        { name: "PC_EM_FAB", type: "N", size: 12, decs: 4 }, { name: "QTDE_EMBAL", type: "N", size: 10, decs: 2 },
      ]);
      await dbf.appendRecords([{ CD_SIMPRO: "DBF1", DESCRICAO: "MATERIAL SINTETICO", PC_EM_FAB: 10, QTDE_EMBAL: 4 }]);
      const { db, state } = adapter({ persist: row => { if (corrupted) row.valorUnitarioPf = "999"; } });
      const pending = importarCatalogoBrasindiceSimproDeArquivo(db, { filePath, nomeArquivoOriginal: "simpro-sintetico.dbf", estabelecimentoId: null, autorizarGlobalAdmin: true, fonte: "simpro", uf: "BR", edicao: "2026-11", vigenciaInicio: "2026-11-01" });
      if (corrupted) { await expect(pending).rejects.toThrow("READBACK_CATALOGO"); expect(state.auditAttempts).toBe(0); rolledBack(state); }
      else { expect(await pending).toMatchObject({ inseridos: 1, atualizados: 0 }); expect(state.commits).toBe(1); expect(state.rows[0]).toMatchObject({ fonte: "simpro", estabelecimentoId: null, valorPf: "10.0000", valorUnitarioPf: "2.5000", aliquotaIcms: null }); }
      expect(state.readbacks).toBe(1); expect(state.locks).toBe(1);
    } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { arquivos, auditLog, catalogoBrasindiceSimpro, estabelecimentos, faturamentoTiss, xmlItensAuditoriaTiss } from "../drizzle/schema";
const state = vi.hoisted(() => ({ db: null as any, mods: ["relatoriosGlosasBi"], perms: [] as any[] }));
vi.mock("./db", () => ({
  getDb: async () => state.db, getRawPool: async () => null,
  verificarPermissaoEstabelecimento: async (...args: any[]) => { state.perms.push(args); return args[1] === 10; },
  verificarAcessoModulo: async (_u: number, _e: number, mod: string) => state.mods.includes(mod),
}));
import { catalogoMatMedRouter } from "./routers/catalogoMatMedRouter";
import { gerarRelatorioInteligente } from "./services/relatoriosInteligentes/relatoriosInteligentesEngine";
import { relatoriosInteligentesRouter } from "./routers/relatoriosInteligentesRouter";
import { sequencialItemTissPorArquivo, importarCatalogoBrasindiceSimpro, desativarItemCatalogoBrasindiceSimpro, excluirEdicaoCatalogoBrasindiceSimpro, substituirXmlItensAuditoriaTissPorArquivo, persistirXmlItensAuditoriaTissEmTransacao, lerXmlItensAuditoriaTissPorArquivo } from "./catalogoBrasindiceSimproService";
const user = { id: 42, role: "user", name: "SINTETICO", email: "synthetic@example.invalid" };
const ctx = { user, req: {}, res: {} } as any;
const dialect = new MySqlDialect();
const query = (c: any) => dialect.sqlToQuery(c);
function builder(rows: any[], captured: any[] = []) {
  const b: any = { from: () => b, where: (c: any) => { captured.push(query(c)); return b; }, for: () => b,
    groupBy: () => b, orderBy: () => b, limit: () => b, offset: () => b,
    then: (ok: any, fail: any) => Promise.resolve(rows).then(ok, fail) };
  return b;
}
const feedback = { resumoExecutivo: "SINTETICO", analiseVariacoesMes: "", destaquesPositivos: [], pontosAtencao: [], driversExplicados: [], planoAcao: [], geradoPorIA: false };
beforeEach(() => { state.db = null; state.perms = []; state.mods = ["relatoriosGlosasBi"]; });
describe("PR216 produto: controles de segurança", () => {
  for (const scope of [undefined, null]) {
    it(`F01 listar global ${scope}: IS NULL em count e itens`, async () => {
      const captured: any[] = [];
      state.db = { select: (projection?: any) => builder(projection ? [{ total: 1 }] : [{ id: 1, estabelecimentoId: null }], captured) };
      const out = await catalogoMatMedRouter.createCaller(ctx).listar({ estabelecimentoId: scope });
      expect(captured).toHaveLength(2); expect(captured.every(c => /estabelecimento_id.*is null/i.test(c.sql))).toBe(true);
      expect(out.itens[0].estabelecimentoId).toBeNull(); expect(state.perms).toEqual([]);
    });
  }
  for (const input of [undefined, {}, { estabelecimentoId: null }]) {
    it(`F01 resumo global ${JSON.stringify(input)}: IS NULL`, async () => {
      const captured: any[] = []; state.db = { select: () => builder([], captured) };
      await catalogoMatMedRouter.createCaller(ctx).resumo(input);
      expect(captured[0].sql).toMatch(/estabelecimento_id.*is null/i);
    });
  }
  for (const endpoint of ["listar", "resumo"] as const) {
    it(`F01 ${endpoint} nega hospital não autorizado antes de ler`, async () => {
      const select = vi.fn(); state.db = { select };
      await expect(catalogoMatMedRouter.createCaller(ctx)[endpoint]({ estabelecimentoId: 99 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(select).not.toHaveBeenCalled();
    });
    it(`F01 ${endpoint} hospital autorizado restringe hospital + global`, async () => {
      const captured: any[] = []; state.db = { select: (p?: any) => builder(p?.total ? [{ total: 0 }] : [], captured) };
      await catalogoMatMedRouter.createCaller(ctx)[endpoint]({ estabelecimentoId: 10 });
      expect(captured.every(c => c.sql.includes("estabelecimento_id") && c.params.includes(10))).toBe(true);
      expect(state.perms.length).toBeGreaterThan(0);
    });
  }
  it("F02 Book legado e admin incompatível são negados sem síntese", async () => {
    const snapshot = { tipo: "book_fechamento_mensal", estabelecimentoId: 10, capitulosConsolidados: [{ tipo: "custos_bi", sinteseDeterministica: "RESTRITO" }] };
    state.db = { select: () => builder([{ id: 700, tipoRelatorio: snapshot.tipo, snapshotJson: snapshot, feedbackJson: feedback }]) };
    const caller = relatoriosInteligentesRouter.createCaller(ctx);
    expect(await caller.historico({ estabelecimentoId: 10 })).toEqual([]);
    expect(await caller.obterDoHistorico({ estabelecimentoId: 10, historicoId: 700 })).toBeNull();
  });
  it("F02 Book exato permitido; revogação parcial impede leitura/listagem", async () => {
    state.mods = ["relatoriosGlosasBi", "relCustos"];
    const snapshot = { tipo: "book_fechamento_mensal", estabelecimentoId: 10, autorizacaoBook: { versao: 1, estabelecimentoId: 10, modulos: [...state.mods].sort() }, capitulosConsolidados: [] };
    state.db = { select: () => builder([{ id: 700, tipoRelatorio: snapshot.tipo, snapshotJson: snapshot, feedbackJson: feedback }]) };
    const caller = relatoriosInteligentesRouter.createCaller(ctx);
    expect((await caller.obterDoHistorico({ estabelecimentoId: 10, historicoId: 700 }))?.idHistorico).toBe(700);
    expect(await caller.historico({ estabelecimentoId: 10 })).toHaveLength(1);
    state.mods = ["relatoriosGlosasBi"];
    expect(await caller.obterDoHistorico({ estabelecimentoId: 10, historicoId: 700 })).toBeNull();
    expect(await caller.historico({ estabelecimentoId: 10 })).toEqual([]);
  });
  it("F03 não permite apropriar assinatura alheia", async () => {
    let n = 0; const update = vi.fn(); state.db = { select: () => builder(++n === 1 ? [user] : [{ userId: 77 }]), update };
    await expect(relatoriosInteligentesRouter.createCaller(ctx).salvarAssinatura({ id: 777, estabelecimentoId: 10, targetUserId: 42, tiposRelatorios: ["glosas_bi"] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(update).not.toHaveBeenCalled();
  });
  for (const affectedRows of [1, 0]) {
    it(`F03 UPDATE CAS owner e affectedRows=${affectedRows}`, async () => {
      let n = 0; const captured: any[] = [];
      state.db = { select: () => builder(++n === 1 ? [user] : [{ userId: 42 }]), update: () => ({ set: () => ({ where: async (c: any) => { captured.push(query(c)); return [{ affectedRows }]; } }) }) };
      const pending = relatoriosInteligentesRouter.createCaller(ctx).salvarAssinatura({ id: 777, estabelecimentoId: 10, targetUserId: 42, tiposRelatorios: ["glosas_bi"] });
      if (affectedRows) expect(await pending).toEqual({ ok: true, id: 777 });
      else await expect(pending).rejects.toMatchObject({ code: "CONFLICT" });
      expect(captured[0].params).toEqual([777, 10, 42]);
    });
  }
  it("F03 id inexistente falha sem UPDATE", async () => {
    let n = 0; const update = vi.fn(); state.db = { select: () => builder(++n === 1 ? [user] : []), update };
    await expect(relatoriosInteligentesRouter.createCaller(ctx).salvarAssinatura({ id: 777, estabelecimentoId: 10, targetUserId: 42, tiposRelatorios: ["glosas_bi"] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(update).not.toHaveBeenCalled();
  });
  for (const affectedRows of [1, 0]) {
    it(`F03 DELETE assinatura usa CAS por owner e affectedRows=${affectedRows}`, async () => {
      const captured: any[] = [];
      state.db = {
        select: () => builder([{ id: 777, estabelecimentoId: 10, userId: 42 }]),
        delete: () => ({ where: async (c: any) => { captured.push(query(c)); return [{ affectedRows }]; } }),
      };
      const pending = relatoriosInteligentesRouter.createCaller(ctx).excluirAssinatura({ id: 777, estabelecimentoId: 10 });
      if (affectedRows === 1) expect(await pending).toEqual({ ok: true });
      else await expect(pending).rejects.toMatchObject({ code: "CONFLICT" });
      expect(captured[0].params).toEqual([777, 10, 42]);
    });
  }
  it("F07 GLOBAL sob Repeatable Read usa SELECT ... FOR UPDATE (current read) e não duplica identidade", async () => {
    const committed: any[] = [];
    let locked = false;
    const queue: Array<() => void> = [];
    const acquire = async () => { if (locked) await new Promise<void>(r => queue.push(r)); locked = true; };
    const release = () => { const next = queue.shift(); if (next) next(); else locked = false; };
    const db: any = {
      transaction: async (fn: any) => {
        // Snapshot inicial vazio capturado ANTES da âncora (semântica Repeatable Read)
        const rrSnapshot = committed.slice();
        let held = false;
        const tx: any = {
          select: () => ({
            from: (table: any) => {
              if (table === estabelecimentos) {
                const b: any = { orderBy: () => b, where: () => b, limit: () => b, for: async () => { await acquire(); held = true; return [{ id: 1 }]; } };
                return b;
              }
              // Sem .for("update") leria rrSnapshot (vazio!); COM .for("update") lê committed (current read!)
              const b: any = {
                where: () => b,
                for: async (mode: string) => { expect(mode).toBe("update"); expect(held).toBe(true); return committed.slice(); },
                then: (ok: any) => Promise.resolve(rrSnapshot).then(ok),
              };
              return b;
            },
          }),
          insert: (table: any) => ({ values: async (rows: any) => { expect(held).toBe(true); if (table === auditLog) return [{ affectedRows: 1 }]; committed.push(...rows.map((r: any, i: number) => ({ ...r, id: committed.length + i + 1 }))); return [{ affectedRows: rows.length }]; } }),
          update: () => ({ set: (payload: any) => ({ where: async () => { Object.assign(committed[0], payload); return [{ affectedRows: 1 }]; } }) }),
        };
        try { return await fn(tx); } finally { if (held) release(); }
      },
    };
    const base = { estabelecimentoId: null, autorizarGlobalAdmin: true, fonte: "brasindice" as const, edicao: "2050", vigenciaInicio: "2026-01-01", itensManuais: [{ codigo: " glb-rr ", descricao: "Dipirona", pf: "10" }] };
    const res = await Promise.all([importarCatalogoBrasindiceSimpro(db, base), importarCatalogoBrasindiceSimpro(db, { ...base, itensManuais: [{ codigo: "GLB-RR", descricao: "Dipirona 2", pf: "12" }] })]);
    expect(committed).toHaveLength(1);
    expect(res.map(r => r.inseridos).sort()).toEqual([0, 1]);
    expect(res.map(r => r.atualizados).sort()).toEqual([0, 1]);
  });
  it("F07 desativarItem e excluirEdicao exigem transação e tomam âncora FOR UPDATE", async () => {
    await expect(desativarItemCatalogoBrasindiceSimpro({} as any, { id: 1, ativo: "nao" })).rejects.toThrow("TRANSACAO");
    await expect(excluirEdicaoCatalogoBrasindiceSimpro({} as any, { estabelecimentoId: null, fonte: "brasindice", edicao: "2050" })).rejects.toThrow("TRANSACAO");
    let anchorLocks = 0;
    const rows = [{ id: 5, estabelecimentoId: 10, edicao: "2050", fonte: "brasindice", ativo: "sim" }];
    const db: any = {
      transaction: async (fn: any) => fn({
        select: () => ({
          from: (table: any) => {
            if (table === estabelecimentos) {
              const b: any = { where: () => b, orderBy: () => b, limit: () => b, for: async () => { ++anchorLocks; return [{ id: 10 }]; } };
              return b;
            }
            const b: any = { where: () => b, limit: () => b, for: async () => rows.slice() };
            return b;
          },
        }),
        insert: () => ({ values: async () => [{ affectedRows: 1 }] }),
        update: () => ({ set: () => ({ where: async () => [{ affectedRows: 1 }] }) }),
        delete: () => ({ where: async () => [{ affectedRows: 1 }] }),
      }),
    };
    await desativarItemCatalogoBrasindiceSimpro(db, { id: 5, ativo: "nao", estabelecimentoId: 10 });
    await excluirEdicaoCatalogoBrasindiceSimpro(db, { estabelecimentoId: 10, fonte: "brasindice", edicao: " 2050 " });
    expect(anchorLocks).toBe(2);
  });
  it("F07 global bloqueado sem DML nem âncora inventada", async () => {
    const transaction = vi.fn();
    await expect(importarCatalogoBrasindiceSimpro({ transaction } as any, { estabelecimentoId: null, fonte: "brasindice", edicao: "S", vigenciaInicio: "2026-01-01", itensManuais: [{ codigo: "S1", descricao: "SINTETICO", pf: "10" }] })).rejects.toThrow("global bloqueada");
    expect(transaction).not.toHaveBeenCalled();
  });
  it("F07 global autorizado para admin serializa em âncora determinística com FOR UPDATE", async () => {
    let locks = 0;
    const persisted: any[] = [];
    state.db = {
      transaction: async (fn: any) => fn({
        select: () => ({
          from: (table: any) => {
            if (table === estabelecimentos) {
              const b: any = { orderBy: () => b, limit: () => b, for: async () => { ++locks; return [{ id: 1 }]; } };
              return b;
            }
            return builder(persisted);
          },
        }),
        insert: (table: any) => ({ values: async (rows: any) => { if (table === auditLog) return [{ affectedRows: 1 }]; persisted.push(...rows); return [{ affectedRows: rows.length }]; } }),
      }),
    };
    const adminCtx = { user: { ...user, role: "admin" }, req: {}, res: {} } as any;
    const out = await catalogoMatMedRouter.createCaller(adminCtx).importar({
      estabelecimentoId: null,
      fonte: "brasindice",
      edicao: "2050",
      vigenciaInicio: "2026-01-01",
      itensManuais: [{ codigo: "GLB-1", descricao: "Dipirona", pf: "12.50" }],
    });
    expect(locks).toBe(1);
    expect(out.inseridos).toBe(1);
    expect(persisted[0].estabelecimentoId).toBeNull();
  });
  it("F07 rollback do segundo chunk preserva edição e usa âncora persistente", async () => {
    let saved: any[] = [], count = 0, locks = 0;
    const tx: any = { select: () => { const b = builder([{ id: 10 }]); b.from = (table: any) => { const x = builder(table === estabelecimentos ? [{ id: 10 }] : saved); x.for = () => { if (table === estabelecimentos) ++locks; return x; }; return x; }; return b; }, insert: (table: any) => ({ values: async (rows: any) => { if (table === auditLog) return [{ affectedRows: 1 }]; if (++count === 2) throw new Error("SEGUNDO_CHUNK"); saved.push(...rows); return [{ affectedRows: rows.length }]; } }) };
    const db: any = { transaction: async (fn: any) => { const before = saved.slice(); try { return await fn(tx); } catch (err) { saved = before; throw err; } } };
    await expect(importarCatalogoBrasindiceSimpro(db, { estabelecimentoId: 10, fonte: "brasindice", edicao: "S", vigenciaInicio: "2026-01-01", itensManuais: Array.from({ length: 201 }, (_, i) => ({ codigo: `S${i}`, descricao: "S", pf: "10" })) })).rejects.toThrow("SEGUNDO_CHUNK");
    expect(saved).toEqual([]); expect(count).toBe(2); expect(locks).toBe(1);
  });
  it("F06 sem transação falha fechado antes de apagar", async () => {
    const del = vi.fn(); await expect(substituirXmlItensAuditoriaTissPorArquivo({ delete: del }, { arquivoId: 22, estabelecimentoId: 10, itens: [] })).rejects.toThrow("TRANSACAO"); expect(del).not.toHaveBeenCalled();
  });
  it("F06 rollback no segundo chunk satélite e estado erro explícito", async () => {
    let rows: any[] = [{ sequencialItem: 1, estabelecimentoId: 10 }], inserts = 0;
    const procs = Array.from({ length: 251 }, (_, i) => ({ sequencialItem: i + 1, proc: { codigo: `S${i}` } as any }));
    const financeiros = procs.map(p => ({ ...p, codigoItem: p.proc.codigo, estabelecimentoId: 10, convenioId: 3 }));
    const statuses: any[] = [];
    const tx: any = { select: () => ({ from: (table: any) => builder(table === arquivos ? [{ id: 22, estabelecimentoId: 10, convenioId: 3 }] : table === faturamentoTiss ? financeiros : rows) }), delete: () => ({ where: async () => { rows = []; } }), insert: () => ({ values: async (values: any[]) => { if (++inserts === 2) throw new Error("SEGUNDO_CHUNK"); rows.push(...values); } }) };
    const db: any = { transaction: async (fn: any) => { const old = rows.slice(); try { return await fn(tx); } catch (e) { rows = old; throw e; } }, update: () => ({ set: (status: any) => ({ where: async () => statuses.push(status) }) }) };
    await expect(substituirXmlItensAuditoriaTissPorArquivo(db, { arquivoId: 22, estabelecimentoId: 10, itens: procs })).rejects.toThrow("SEGUNDO_CHUNK");
    expect(rows).toHaveLength(1); expect(rows[0].sequencialItem).toBe(1); expect(statuses).toEqual([{ status: "erro" }]);
  });
  it("F06/F08 escopo e correlação divergentes bloqueiam antes do DELETE", async () => {
    const del = vi.fn(); const tx: any = { select: () => ({ from: (table: any) => builder(table === arquivos ? [{ estabelecimentoId: 99 }] : []) }), delete: del };
    await expect(persistirXmlItensAuditoriaTissEmTransacao(tx, { arquivoId: 22, estabelecimentoId: 10, itens: [{ sequencialItem: 1, proc: { codigo: "S" } as any }] })).rejects.toThrow();
    expect(del).not.toHaveBeenCalled();
  });
  it("F08 leitor integrado nega arquivo indisponível sem ler metadados", async () => {
    let selects = 0; const db: any = { select: () => { ++selects; return builder([]); } };
    await expect(lerXmlItensAuditoriaTissPorArquivo(db, { arquivoId: 22, estabelecimentoId: 10 })).rejects.toThrow("NAO_DISPONIVEL"); expect(selects).toBe(1);
  });
  it("F07 importações concorrentes compartilham âncora persistente e repetição normalizada atualiza 1:1", async () => {
    const persisted: any[] = []; let releaseLock: (() => void) | undefined, locked = false;
    const waiters: Array<() => void> = [];
    const acquire = async () => { if (locked) await new Promise<void>(resolve => waiters.push(resolve)); locked = true; };
    const release = () => { const next = waiters.shift(); if (next) next(); else locked = false; };
    const db: any = { transaction: async (fn: any) => {
      let anchorHeld = false;
      const tx: any = {
        select: () => ({ from: (table: any) => {
          if (table === estabelecimentos) {
            const b: any = { where: () => b, limit: () => b, for: async () => { await acquire(); anchorHeld = true; return [{ id: 10 }]; } }; return b;
          }
          const b: any = { where: () => b, for: () => b, then: async (ok: any) => { expect(anchorHeld).toBe(true); return ok(persisted.slice()); } }; return b;
        } }),
        insert: (table: any) => ({ values: async (rows: any) => { expect(anchorHeld).toBe(true); if (table === auditLog) return [{ affectedRows: 1 }]; await new Promise(r => setTimeout(r, 5)); persisted.push(...rows.map((row: any, i: number) => ({ ...row, id: persisted.length + i + 1 }))); return [{ affectedRows: rows.length }]; } }),
        update: () => ({ set: (payload: any) => ({ where: async () => { Object.assign(persisted[0], payload); return [{ affectedRows: 1 }]; } }) }),
      };
      try { return await fn(tx); } finally { if (anchorHeld) release(); }
    } };
    const common = { estabelecimentoId: 10, fonte: "brasindice" as const, edicao: "e1", vigenciaInicio: "2026-01-01", itensManuais: [{ codigo: " item-a ", descricao: "S", pf: "10" }] };
    const results = await Promise.all([importarCatalogoBrasindiceSimpro(db, common), importarCatalogoBrasindiceSimpro(db, { ...common, edicao: "E1", itensManuais: [{ codigo: "ITEM-A", descricao: "S", pf: "10" }] })]);
    expect(persisted).toHaveLength(1); expect(persisted[0].codigo).toBe("ITEM-A"); expect(persisted[0].edicao).toBe("E1");
    expect(results.map(r => r.inseridos).sort()).toEqual([0, 1]); expect(results.map(r => r.atualizados).sort()).toEqual([0, 1]);
  });
  it("F08 duas guias intercaladas e códigos repetidos preservam correlação global entre writers e leitor", async () => {
    const financial = ["G1", "G2", "G1", "G2"].map((guia, index) => ({ arquivoId: 22, sequencialItem: sequencialItemTissPorArquivo(index), numeroGuiaPrestador: guia, codigoItem: "COD-IGUAL", estabelecimentoId: 10, convenioId: 3 }));
    let satellite: any[] = [];
    const tx: any = { select: () => ({ from: (table: any) => builder(table === arquivos ? [{ id: 22, estabelecimentoId: 10, convenioId: 3, status: "processado" }] : table === faturamentoTiss ? financial : satellite) }), delete: () => ({ where: async () => { satellite = []; } }), insert: () => ({ values: async (rows: any[]) => satellite.push(...rows) }) };
    expect(await persistirXmlItensAuditoriaTissEmTransacao(tx, { arquivoId: 22, estabelecimentoId: 10, itens: financial.map(f => ({ sequencialItem: f.sequencialItem, proc: { codigo: f.codigoItem, guiaNumero: f.numeroGuiaPrestador, tipoDespesa: "material" } as any })) })).toBe(4);
    expect(satellite.map(row => [row.sequencialItem, row.numeroGuiaPrestador])).toEqual([[1, "G1"], [2, "G2"], [3, "G1"], [4, "G2"]]);
    expect(await lerXmlItensAuditoriaTissPorArquivo(tx, { arquivoId: 22, estabelecimentoId: 10 })).toHaveLength(4);
    financial[1].codigoItem = "DIVERGENTE";
    await expect(lerXmlItensAuditoriaTissPorArquivo(tx, { arquivoId: 22, estabelecimentoId: 10 })).rejects.toThrow("DIVERGENTE");
  });
  it("F06 cancelamento após primeiro chunk propaga e impede o segundo", async () => {
    const items = Array.from({ length: 251 }, (_, i) => ({ sequencialItem: i + 1, proc: { codigo: `S${i}` } as any }));
    let insertions = 0;
    const tx: any = { select: () => ({ from: (table: any) => builder(table === arquivos ? [{ id: 22, estabelecimentoId: 10, convenioId: 3 }] : table === faturamentoTiss ? items.map(i => ({ sequencialItem: i.sequencialItem, codigoItem: i.proc.codigo, estabelecimentoId: 10, convenioId: 3 })) : []) }), delete: () => ({ where: async () => {} }), insert: () => ({ values: async () => { ++insertions; } }) };
    await expect(persistirXmlItensAuditoriaTissEmTransacao(tx, { arquivoId: 22, estabelecimentoId: 10, itens: items }, async () => { if (insertions) throw new Error("LOTE_LEASE_PERDIDO"); })).rejects.toThrow("LOTE_LEASE_PERDIDO");
    expect(insertions).toBe(1);
  });
  it("F11/F02 snapshot-current entrega histórico exato e recusa filtro diferente", async () => {
    const snapshot = { tipo: "glosas_bi", estabelecimentoId: 10, competenciaReferencia: "2026/07", competenciaComparacao: null, parametrosOrigem: { modoFonte: "AUTO", criterioPeriodo: "AUTO", convenioFiltro: "A" } };
    state.db = { select: () => builder([{ id: 700, tipoRelatorio: "glosas_bi", snapshotJson: snapshot, feedbackJson: feedback }]) };
    const params = { idHistorico: 700, estabelecimentoId: 10, tipoRelatorio: "glosas_bi" as const, competenciaReferencia: "2026/07", convenioFiltro: "A", modoFonte: "AUTO" as const, criterioPeriodo: "AUTO" as const, forcarRegeracao: false };
    expect((await gerarRelatorioInteligente(params, { user })).idHistorico).toBe(700);
    await expect(gerarRelatorioInteligente({ ...params, convenioFiltro: "B" }, { user })).rejects.toThrow("contexto atual");
  });

});

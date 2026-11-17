import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import type { TrpcContext } from './_core/context';

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), execute: vi.fn(), permission: vi.fn(), convention: vi.fn(),
  patterns: [] as any[], rows: [] as any[], resources: [] as any[],
  queries: [] as Array<{ sql: string; params: unknown[] }>,
  sqls: [] as string[], commits: 0, rollbacks: 0, failLink: false, failInsert: false,
}));
vi.mock('./db', () => ({
  getDb: mocks.getDb, getRawPool: vi.fn(),
  verificarPermissaoEstabelecimento: mocks.permission, getConvenioById: mocks.convention,
}));
import { aceiteAutomaticoRouter } from './routers/aceiteAutomaticoRouter';
import { faturamentoUnificadoRouter } from './routers/faturamentoUnificadoRouter';
import * as service from './faturamentoUnificadoService';

const ctx = { user: { id: 1, role: 'user', name: 'Sintético' }, req: {}, res: {} } as TrpcContext;
const auto = () => aceiteAutomaticoRouter.createCaller(ctx);
const caller = () => faturamentoUnificadoRouter.createCaller(ctx);
const source = (id = 1, convenioId = 11, extra = {}) => ({
  id, fonte: 'demo', guia: 'SINTETICA', codigoItem: 'A', convenioId,
  convenioCanonicoId: convenioId, convenioEstabelecimentoId: 7,
  valorGlosa: 10, valorRecurso: 10, justificativa: 'Justificativa sintética',
  glosaAceita: 0, recursoId: null, ...extra,
});
const finalization = (extra = {}) => service.verificarGuiaFinalizadaECriarRecursos({
  estabelecimentoId: 7, guia: 'SINTETICA', userId: 1, recebimentoIds: [1], ...extra,
});
const writes = () => mocks.sqls.filter(s => /^\s*(UPDATE|INSERT)/.test(s));
const inserts = () => mocks.sqls.filter(s => s.includes('INSERT INTO recursosGlosa'));
const destinations = () => mocks.queries.filter(q => q.sql.includes('INSERT INTO recursosGlosa')).map(q => q.params[0]);
const pattern = (extra = {}) => ({ codigoGlosa: '100', estabelecimentoId: 7, convenioId: 11, motivoAceite: 'Motivo sintético', ...extra });
const dialect = new MySqlDialect();

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks, { patterns: [], rows: [], resources: [], queries: [], sqls: [], commits: 0, rollbacks: 0, failLink: false, failInsert: false });
  mocks.permission.mockResolvedValue(true);
  mocks.convention.mockImplementation(async id => ({ id, estabelecimentoId: id === 33 ? 8 : 7 }));
  mocks.execute.mockImplementation(async q => {
    const compiled = dialect.sqlToQuery(q);
    const s = compiled.sql; mocks.sqls.push(s); mocks.queries.push(compiled);
    if (s.includes("SELECT d.id, 'demo'")) return [mocks.rows];
    if (s.includes('SELECT id, convenioId, codigoProcedimento')) return [mocks.resources.map(r => {
      const owners = mocks.rows.filter(item => item.recursoId != null && Number(item.recursoId) === Number(r.id));
      return { quantidadeOrigens: owners.length, origemId: owners.length ? Number(owners[0].id) : null, ...r };
    })];
    if (s.includes('INSERT INTO recursosGlosa')) return [{ insertId: mocks.failInsert ? 0 : 500 + inserts().length, affectedRows: 1 }];
    if (s.includes('recurso_id IS NULL')) return [{ affectedRows: mocks.failLink ? 0 : 1 }];
    // MySQL2/Drizzle execute returns [ResultSetHeader, fields], not [[header]].
    if (s.includes('UPDATE recebimentos_excel') || s.includes('UPDATE demonstrativo') || s.includes('INSERT INTO auditLog')) return [{ affectedRows: 1 }, []];
    if (s.includes('SELECT COUNT(DISTINCT')) return [[{ total: 0 }]];
    if (s.includes('as totalItens,')) return [[{}]];
    return [{ affectedRows: 1 }];
  });
  const db = {
    execute: mocks.execute,
    select: () => ({ from: () => ({ where: async () => mocks.patterns }) }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      try { const r = await fn(db); mocks.commits++; return r; }
      catch (e) { mocks.rollbacks++; throw e; }
    },
  };
  mocks.getDb.mockResolvedValue(db);
});

describe('DEM-01: endpoint real fechado por proprietário antes do efeito', () => {
  it('entrada omitida e hospitais inválidos não acessam DB', async () => {
    for (const input of [undefined, {}, { estabelecimentoId: 0 }, { estabelecimentoId: -1 }, { estabelecimentoId: 1.5 }]) {
      await expect(auto().aplicarNosExistentes(input as any)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(writes()).toEqual([]);
  });
  it('visualizar sem editar não lê nem escreve', async () => {
    mocks.permission.mockImplementation(async (_u, _h, p) => p === 'visualizar');
    await expect(auto().aplicarNosExistentes({ estabelecimentoId: 7 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.permission).toHaveBeenCalledWith(1, 7, 'editar');
    expect(mocks.getDb).not.toHaveBeenCalled(); expect(writes()).toEqual([]);
  });
  it('convênio de uma regra posterior negado impede todas as escritas', async () => {
    mocks.patterns = [pattern(), pattern({ convenioId: 33 })];
    await expect(auto().aplicarNosExistentes({ estabelecimentoId: 7 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(writes()).toEqual([]);
  });
  it('convênio do input negado impede acesso à seleção', async () => {
    await expect(auto().aplicarNosExistentes({ estabelecimentoId: 7, convenioId: 33 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it('regra global só aplica ao hospital confirmado com convênio canônico', async () => {
    mocks.patterns = [pattern({ estabelecimentoId: null, convenioId: null })];
    const r = await auto().aplicarNosExistentes({ estabelecimentoId: 7 });
    const updates = writes().filter(s => /^\s*UPDATE/.test(s));
    expect(r.totalAfetados).toBe(2); expect(updates).toHaveLength(2);
    for (const s of updates) {
      expect(s).toContain('AND estabelecimentoId = ?'); expect(s).toContain('EXISTS (SELECT 1 FROM convenios');
    }
    for (const q of mocks.queries.filter(q => /^\s*UPDATE/.test(q.sql))) expect(q.params).toEqual(expect.arrayContaining(['100', 7]));
    expect(updates[0]).toContain('valor_recurso = 0');
    expect(updates[0]).toContain("classificacao_glosa = 'aceitar'");
    expect(updates[0]).toContain('WHEN recurso_id IS NOT NULL THEN recurso_status');
    expect(updates[0]).toContain('COALESCE(NULLIF(TRIM(motivo_aceite)');
    expect(writes().filter(s => s.includes('INSERT INTO auditLog'))).toHaveLength(1);
    expect(mocks.commits).toBe(1); expect(mocks.rollbacks).toBe(0);
  });
  it('regra de hospital diferente jamais amplia o proprietário efetivo', async () => {
    mocks.patterns = [pattern({ estabelecimentoId: 8 })];
    await auto().aplicarNosExistentes({ estabelecimentoId: 7 }); expect(writes()).toEqual([]);
  });
});

describe('DEM-02: consumidor real preserva origem, convênio e multiplicidade', () => {
  it('mesma guia e mesmo código em convênios distintos criam destinos distintos', async () => {
    mocks.rows = [source(1), source(2, 22)];
    const r = await finalization();
    expect(r).toEqual({ finalizada: true, recursosCriados: 2 }); expect(destinations()).toEqual([11, 22]);
    const links = writes().filter(s => s.includes('recurso_id IS NULL'));
    expect(links).toHaveLength(2); expect(links[0]).toContain('convenio_id = ?'); expect(links[1]).toContain('convenio_id = ?');
    expect(mocks.queries.filter(q => q.sql.includes('recurso_id IS NULL')).map(q => q.params.at(-1))).toEqual([11, 22]);
    expect(mocks.commits).toBe(1); expect(mocks.rollbacks).toBe(0);
  });
  it('duas origens legítimas no mesmo convênio/código não são suprimidas', async () => {
    mocks.rows = [source(1), source(2)];
    expect((await finalization()).recursosCriados).toBe(2); expect(inserts()).toHaveLength(2);
  });
  it('recurso de outro convênio não deduplica a origem', async () => {
    mocks.rows = [source()]; mocks.resources = [{ id: 90, convenioId: 22, codigoProcedimento: 'A', status: 'enviado' }];
    expect((await finalization()).recursosCriados).toBe(1); expect(destinations()).toEqual([11]);
    const selection = mocks.sqls.find(s => s.includes('SELECT id, convenioId'))!;
    expect(selection).toContain('convenioId IN (?)'); expect(selection).toContain("status <> 'cancelado'");
    expect(mocks.queries.find(q => q.sql === selection)?.params).toEqual(['SINTETICA', 7, 11]);
  });
  it('replay com vínculo explícito não duplica nem altera andamento', async () => {
    mocks.rows = [source(1, 11, { recursoId: 90 })];
    mocks.resources = [{ id: 90, convenioId: 11, codigoProcedimento: 'A', status: 'enviado' }];
    expect(await finalization()).toEqual({ finalizada: true, recursosCriados: 0 }); expect(writes()).toEqual([]);
  });
  it('legado 1:1 recebe vínculo sem recriar e com proteção de andamento', async () => {
    mocks.rows = [source()]; mocks.resources = [{ id: 90, convenioId: 11, codigoProcedimento: 'A', status: 'enviado' }];
    expect((await finalization()).recursosCriados).toBe(0); expect(inserts()).toEqual([]);
    expect(writes()[0]).toContain('recurso_id = ?');
    expect(mocks.queries.find(q => q.sql.includes('recurso_id IS NULL'))?.params).toEqual([90, 1, 7, 'SINTETICA', 11]);
    expect(writes()[0]).toContain("WHEN recurso_status IN ('recurso_enviado', 'recurso_deferido', 'recurso_indeferido') THEN recurso_status");
  });
  it.each([
    ['convênio ausente', [source(1, null as any)], []],
    ['convênio não canônico', [source(1, 11, { convenioCanonicoId: null })], []],
    ['hospital incompatível', [source(1, 11, { convenioEstabelecimentoId: 8 })], []],
    ['legado com origens múltiplas', [source(1), source(2)], [{ id: 90, convenioId: 11, codigoProcedimento: 'A' }]],
    ['legado com recursos múltiplos', [source(1)], [{ id: 90, convenioId: 11, codigoProcedimento: 'A' }, { id: 91, convenioId: 11, codigoProcedimento: 'A' }]],
    ['vínculo de outro convênio', [source(1, 11, { recursoId: 90 })], [{ id: 90, convenioId: 22, codigoProcedimento: 'A' }]],
    ['legado vinculado fora do conjunto', [source(1)], [{ id: 90, convenioId: 11, codigoProcedimento: 'A', quantidadeOrigens: 1, origemId: 99 }]],
    ['vínculo compartilhado', [source(1, 11, { recursoId: 90 }), source(2, 11, { recursoId: 90 })], [{ id: 90, convenioId: 11, codigoProcedimento: 'A' }]],
  ])('%s: preflight fail-closed sem escrita', async (_name, rows, resources) => {
    mocks.rows = rows; mocks.resources = resources;
    expect((await finalization()).finalizada).toBe(false); expect(writes()).toEqual([]);
  });
  it('origem omitida ou vazia não inicia transação', async () => {
    expect((await finalization({ recebimentoIds: undefined })).finalizada).toBe(false);
    expect((await finalization({ recebimentoIds: [] })).finalizada).toBe(false);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it('guia cliente incompatível não dispara finalização pelo handler real', async () => {
    mocks.rows = [source(2)];
    await caller().marcarGlosaAceitaDemonstrativo({ recebimentoId: 1, aceita: false, estabelecimentoId: 7, guia: 'SINTETICA' });
    expect(inserts()).toEqual([]); expect(writes()).toHaveLength(1);
    expect(writes()[0]).toContain('WHERE id = 1 AND estabelecimentoId = 7');
  });
  it('handler real encaminha IDs e finaliza ambos os convênios', async () => {
    mocks.rows = [source(1), source(2, 22)];
    await caller().salvarJustificativaDemonstrativo({ recebimentoId: 1, justificativa: 'Justificativa sintética', estabelecimentoId: 7, guia: 'SINTETICA' });
    expect(destinations()).toEqual([11, 22]);
  });
  it('string zero não é aceite; string um é aceite sem recurso', async () => {
    mocks.rows = [source(1, 11, { glosaAceita: '0' }), source(2, 22, { glosaAceita: '1', justificativa: null })];
    expect((await finalization()).recursosCriados).toBe(1); expect(destinations()).toEqual([11]);
  });
  it('pendente ou aceite-zero não inventa recurso', async () => {
    mocks.rows = [source(1, 11, { justificativa: '' })];
    expect((await finalization()).finalizada).toBe(false); expect(writes()).toEqual([]);
    mocks.rows = [source(1, 11, { glosaAceita: 1, justificativa: null, valorRecurso: 0 })];
    expect((await finalization()).finalizada).toBe(true); expect(writes()).toEqual([]);
  });
  it.each(['failInsert', 'failLink'] as const)('%s: confirmação negativa propaga rollback, não sucesso', async failure => {
    mocks.rows = [source()]; mocks[failure] = true;
    await expect(finalization()).rejects.toThrow(/não confirmad/);
    expect(mocks.commits).toBe(0); expect(mocks.rollbacks).toBe(1);
  });
});

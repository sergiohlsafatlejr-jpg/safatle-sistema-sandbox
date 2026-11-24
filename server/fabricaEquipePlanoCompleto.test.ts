import { it, expect, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { getTableName } from 'drizzle-orm';
vi.mock('./db.ts', async o => ({ ...await o<any>(), getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(async () => true) }));
vi.mock('./hospitalScope.ts', () => ({ ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001, exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(async () => [20]), autorizarLoteHospitalar: vi.fn() }));
import { getDb } from './db';
import { fabricaFaturamentoRouter } from './routers/fabricaFaturamentoRouter';
it('R2 plano de 501 contas únicas devolve TODAS antes de confirmar perfil removido', async () => {
  const dialect = new MySqlDialect();
  const accounts = Array.from({ length: 501 }, (_, i) => ({ id: i + 1, hospitalEstabelecimentoId: 20, setorAtual: 'faturamento', statusSetor: 'em_andamento', responsavelAtualId: 88 as number | null }));
  let obs = ''; const queries: any[] = []; let commits = 0;
  const tx = {
    insert: (t: any) => ({ values: async (v: any) => { if (getTableName(t) === 'fabrica_metas') obs = v.observacao; return [{ insertId: 11 }]; } }),
    execute: async (q: any) => {
      const c = dialect.sqlToQuery(q); const s = c.sql.replace(/\s+/g, ' ').trim(); queries.push({ sql: s, params: c.params });
      if (s.includes('FROM fabrica_metas') && s.includes('observacao')) return [[{ id: 11, observacao: obs }], []];
      if (s.includes('FROM fabrica_metas')) return [[{ id: 10 }], []];
      if (s.includes('FROM permissoesEstabelecimento')) return [[], []];
      if (s.includes('FROM fabrica_contas') && s.includes('FOR UPDATE')) {
        const limit = Number(/LIMIT (\d+)/.exec(s)?.[1] || accounts.length);
        return [accounts.filter(a => a.responsavelAtualId === 88).slice(0, limit).map(a => ({ ...a })), []];
      }
      if (s.startsWith('UPDATE fabrica_contas')) {
        const a = accounts.find(a => a.id === Number(c.params[1]));
        if (!a || a.responsavelAtualId !== 88 || a.statusSetor !== c.params[5]) return [{ affectedRows: 0 }, []];
        a.responsavelAtualId = null; a.statusSetor = String(c.params[0]); return [{ affectedRows: 1 }, []];
      }
      if (s.includes('FROM fabrica_contas')) return [[accounts.find(a => a.id === Number(c.params[0]))], []];
      return [{ affectedRows: 1 }, []];
    },
  };
  const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: 88, name: 'Alvo Sintético', role: 'user' }] }) }) }), transaction: vi.fn(async (fn: any) => { const r = await fn(tx); commits++; return r; }) };
  vi.mocked(getDb).mockResolvedValue(db as any);
  const caller = fabricaFaturamentoRouter.createCaller({ user: { id: 71, role: 'user', name: 'Gestor Sintético' }, req: {}, res: {} } as any);
  const r = await caller.removerColaboradorEsteira({ colaboradorId: 88, limparPermissoesEsteira: false });
  expect(r).toMatchObject({ sucesso: true, contasDevolvidasFila: 501 });
  expect(accounts.filter(a => a.responsavelAtualId === 88)).toHaveLength(0);
  expect(JSON.parse(obs).ativo).toBe(false); expect(commits).toBe(1);
  expect(queries.filter(q => q.sql.startsWith('UPDATE fabrica_contas'))).toHaveLength(501);
});

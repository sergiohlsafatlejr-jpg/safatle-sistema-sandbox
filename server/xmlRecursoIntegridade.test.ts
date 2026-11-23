import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { readFileSync } from 'node:fs';

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), reserve: vi.fn(), storage: vi.fn() }));
vi.mock('./db', () => ({ getDb: mocks.getDb, criarLoteRecurso: mocks.reserve }));
vi.mock('./storage', () => ({ storagePut: mocks.storage }));
import { gerarXmlRecurso } from './xmlRecursoService';

// Harness novo, offline: SQL real compilada pelo dialect; persistência sintética,
// snapshot de TX, rollback e falhas de COMMIT. Não reutiliza o harness68 perdido.
const dialect = new MySqlDialect();
const clone = <T>(v: T): T => structuredClone(v);
const params = { estabelecimentoId: 6, convenioId: 8, userId: 42, guias: ["SYN'QUOTE"], lotePrestador: 'SYN' };
const enumLote = ['rascunho', 'pendente_envio', 'enviado', 'em_analise', 'respondido', 'finalizado'];
function item(id: number, glosado: boolean) {
  return { id, estabelecimentoId: 6, convenioId: 8, numeroGuia: "SYN'QUOTE", codigoItem: `SYN${id}`,
    descricaoItem: 'SINTETICO', tipoItem: 'Procedimento', dataExecucao: '2026-11-01',
    valorFaturado: '50.0000', valorPago: glosado ? '0.0000' : '50.0000', valorGlosa: glosado ? '50.0000' : '0.0000',
    quantidade: 1, statusConciliacao: glosado ? 'glosado' : 'conciliado', codigoGlosa: glosado ? '1015' : null,
    motivoGlosa: null, pacienteNome: null, glosaAceita: 0, vinculadoAoId: null,
    statusRecursoItem: glosado ? 'iniciado' : 'nao_iniciado', xmlRecursoLoteId: null as number | null,
    xmlRecursoGerado: 0, xmlRecursoData: null as string | null };
}
function createHarness() {
  let state: any = { items: [item(1, false), item(2, true)], lote: null, records: [], audits: [], demos: [], recursos: [], oficiais: [] };
  const stats = { commits: 0, rollbacks: 0, tx: 0, writes: 0, readbacks: 0, outsideWrites: 0, queries: [] as any[] };
  const fault: any = { insert: false, ack: null, payload: null, compAck: null, commit: null, post: false,
    lotePayload: null, auditPayload: null, flagPayload: null, affected: null, jsonOrder: false, sentOnCommit: false,
    rollbackIncomplete: false, compCommit: false, postMutation: null, compMutation: null };
  let inTx = false;
  let finalCommitted = false;
  const execute = vi.fn(async (query: any): Promise<any> => {
    const compiled = dialect.sqlToQuery(query);
    const text = compiled.sql.replace(/\s+/g, ' ').trim();
    const values = compiled.params;
    stats.queries.push({ text, values: clone(values), inTx });
    const upper = text.toUpperCase();
    const write = /^(INSERT|UPDATE|DELETE)/.test(upper);
    if (write) { stats.writes++; if (!inTx) stats.outsideWrites++; }
    if (fault.post && finalCommitted && !inTx && upper.startsWith('SELECT')) throw new Error('POST_READ_FAILED');
    if (fault.postMutation && finalCommitted && !inTx && /FROM xml_recursos_gerados/i.test(text)) {
      if (fault.postMutation === 'registro') state.records[0].xmlKey = 'DIVERGENTE';
      if (fault.postMutation === 'flags') state.items[1].xmlRecursoGerado = 0;
      if (fault.postMutation === 'lote') state.lote.xmlKey = 'DIVERGENTE';
      if (fault.postMutation === 'audit') state.audits[0].valoresNovos = '{}';
    }
    if (upper.startsWith('SELECT')) {
      if (/FROM xml_recursos_gerados/i.test(text)) {
        stats.readbacks++;
        if (/COUNT\(/i.test(text)) return [[{ total: state.records.length }]];
        return [clone(state.records)];
      }
      if (/FROM auditLog/i.test(text)) { stats.readbacks++; return [clone(state.audits)]; }
      if (/FROM lotesRecurso/i.test(text)) { stats.readbacks++; return [[...(state.lote ? [clone(state.lote)] : [])]]; }
      if (/FROM recursos_glosa_itens/i.test(text)) return [clone(state.oficiais)];
      if (/FROM demonstrativo/i.test(text)) return [clone(state.demos)];
      if (/FROM recursosGlosa/i.test(text)) return [clone(state.recursos)];
      if (/FROM conciliados_automatico/i.test(text)) {
        if (inTx || /xmlRecursoGerado,|xmlRecursoData,/i.test(text)) { stats.readbacks++; return [clone(state.items)]; }
        return [clone(state.items.filter((r: any) => r.estabelecimentoId === params.estabelecimentoId &&
          r.convenioId === params.convenioId && params.guias.includes(r.numeroGuia) && r.vinculadoAoId === null))];
      }
      if (/FROM faturamento_unificado/i.test(text) || /FROM faturamento_tiss/i.test(text)) return [[]];
      if (/FROM estabelecimentos/i.test(text)) return [[{ nome: 'SINTETICO', cnpj: '00000000000000' }]];
      if (/FROM convenios/i.test(text)) return [[{ nome: 'SINTETICO', codigo: 'SYN' }]];
      if (/FROM convenioEstabelecimentoPrestador/i.test(text)) return [[{ codigoPrestador: 'SYN' }]];
      throw new Error('HARNESS_SELECT_NAO_SUPORTADO');
    }
    if (/^INSERT INTO xml_recursos_gerados/i.test(text)) {
      if (fault.insert) throw new Error('INSERT_FAILED');
      if (fault.ack !== 'registro' && fault.ack !== 'todos') {
        const keys = ['estabelecimentoId', 'convenioId', 'convenioNome', 'guiasIncluidas', 'totalGuias', 'totalItens',
          'valorTotalGlosado', 'xmlUrl', 'xmlKey', 'nomeArquivo', 'tipo', 'userId'];
        const record: any = { id: 11, createdAt: '2026-11-23' };
        keys.forEach((key, i) => { record[key] = values[i]; });
        if (fault.payload) record[fault.payload] = record[fault.payload] === 6 ? 7 : 'DIVERGENTE';
        state.records.push(record);
      }
      return [{ affectedRows: fault.affected === 'registro' ? 0 : 1, insertId: 11 }];
    }
    if (/^UPDATE conciliados_automatico/i.test(text)) {
      const compensating = /SET xmlRecursoLoteId = NULL/i.test(text);
      if (compensating) {
        if (fault.compAck !== 'itens') {
          state.items.filter((r: any) => r.xmlRecursoLoteId === 77).forEach((r: any) => {
            r.xmlRecursoLoteId = null;
            // Reproduz fielmente o reset destrutivo do BASE se ele estiver na SQL.
            if (/xmlRecursoGerado = 0/i.test(text)) { r.xmlRecursoGerado = 0; r.xmlRecursoData = null; }
          });
        }
        return [{ affectedRows: fault.compAck === 'zero' ? 0 : 1 }];
      }
      const ids = values.filter((v: any) => [1, 2].includes(v));
      if (fault.ack !== 'flags' && fault.ack !== 'todos') state.items.filter((r: any) => ids.includes(r.id)).forEach((r: any) => {
        r.xmlRecursoGerado = 1; r.xmlRecursoData = '2026-11-23T12:00:00Z';
        if (fault.flagPayload) r[fault.flagPayload] = null;
      });
      return [{ affectedRows: fault.affected === 'flags' ? 0 : ids.length }];
    }
    if (/^UPDATE lotesRecurso/i.test(text)) {
      if (/status = 'cancelado'/i.test(text)) throw new Error('ENUM_INVALIDO');
      const compensating = /status = 'rascunho'/i.test(text);
      const matches = state.lote?.status === 'pendente_envio';
      if (!matches) return [{ affectedRows: 0 }];
      if (compensating) {
        if (fault.compAck !== 'lote') Object.assign(state.lote, { status: 'rascunho', quantidadeItens: 0,
          valorTotalGlosado: '0', valorTotalRecursado: '0', xmlUrl: null, xmlKey: null, xmlGeradoEm: null });
      } else if (fault.ack !== 'lote' && fault.ack !== 'todos') Object.assign(state.lote, { xmlUrl: values[0], xmlKey: values[1], xmlGeradoEm: '2026-11-23' });
      if (!compensating && fault.lotePayload) state.lote[fault.lotePayload] = 'DIVERGENTE';
      return [{ affectedRows: !compensating && fault.affected === 'lote' ? 0 : 1 }];
    }
    if (/^INSERT INTO auditLog/i.test(text)) {
      if (fault.ack !== 'audit' && fault.ack !== 'todos' && fault.compAck !== 'audit') {
        const isFinal = /'xml_recursos_gerados'/i.test(text);
        state.audits.push({ id: state.audits.length + 21, tabela: isFinal ? 'xml_recursos_gerados' : 'lotesRecurso',
          registroId: values[0], tipoAcao: isFinal ? 'create' : 'update', usuarioId: values[1], estabelecimentoId: values[2],
          valoresAnteriores: null, valoresNovos: values[3] });
        if (fault.jsonOrder) state.audits.at(-1).valoresNovos = Object.fromEntries(Object.entries(JSON.parse(values[3] as string)).reverse());
        if (fault.auditPayload && isFinal) state.audits.at(-1)[fault.auditPayload] = 'DIVERGENTE';
      }
      return [{ affectedRows: fault.affected === 'audit' ? 0 : 1, insertId: state.audits.length + 20 }];
    }
    throw new Error('HARNESS_WRITE_NAO_SUPORTADO');
  });
  const db: any = { execute, transaction: async (callback: any) => {
    stats.tx++;
    if (stats.tx === 2 && fault.compMutation) fault.compMutation(state);
    const snapshot = clone(state);
    inTx = true;
    let result;
    try { result = await callback({ execute }); }
    catch (error) {
      if (!fault.rollbackIncomplete || stats.tx > 1) state = snapshot;
      stats.rollbacks++; inTx = false; throw error;
    }
    inTx = false;
    const isFinal = state.records.length > snapshot.records.length;
    if (fault.commit && isFinal) {
      if (fault.commit === 'persistido') {
        stats.commits++; finalCommitted = true;
        if (fault.sentOnCommit) state.lote.status = 'enviado';
      }
      else { state = snapshot; stats.rollbacks++; }
      throw new Error('COMMIT_INDETERMINADO');
    }
    if (fault.compCommit && state.lote.status === 'rascunho') {
      stats.commits++; throw new Error('COMP_COMMIT_INDETERMINADO');
    }
    stats.commits++; if (isFinal) finalCommitted = true;
    return result;
  } };
  mocks.getDb.mockResolvedValue(db);
  mocks.reserve.mockImplementation(async (p: any) => {
    expect(p).toMatchObject({ userId: 42, convenioId: 8, estabelecimentoId: 6, recursosIds: [], conciliacaoIds: [2] });
    state.lote = { id: 77, numeroLote: 'SYN77', userId: 42, convenioId: 8, estabelecimentoId: 6,
      status: 'pendente_envio', quantidadeItens: 1, valorTotalGlosado: '50', valorTotalRecursado: '50',
      xmlUrl: null, xmlKey: null, xmlGeradoEm: null, dataEnvio: null };
    state.items[1].xmlRecursoLoteId = 77;
    return { loteId: 77, numeroLote: 'SYN77' };
  });
  mocks.storage.mockImplementation(async () => ({ url: '/manus-storage/synthetic.xml', key: 'synthetic.xml' }));
  return { get state() { return state; }, stats, fault, db, execute };
}
let h: ReturnType<typeof createHarness>;
beforeEach(() => { vi.resetAllMocks(); h = createHarness(); });
const run = () => gerarXmlRecurso(clone(params));
async function failsControlled() {
  const result = await run().then(() => null, e => e);
  expect(result).toBeInstanceOf(Error);
  expect(result.message).not.toContain('/manus-storage/');
  expect(result.message).not.toContain('synthetic.xml');
  return result;
}
function afterStorage(fn: () => void) {
  mocks.storage.mockImplementationOnce(async () => { fn(); return { url: '/manus-storage/synthetic.xml', key: 'synthetic.xml' }; });
}

describe('XML corretiva finalização/compensação/readback material', () => {
  it('XML-POS autor, reserva antes storage, TX, conteúdo integral e SQL parametrizada', async () => {
    const result = await run();
    expect(result).toMatchObject({ totalItens: 2, totalItensGlosados: 1, registroId: 11, loteRecursoId: 77 });
    expect(mocks.reserve.mock.invocationCallOrder[0]).toBeLessThan(mocks.storage.mock.invocationCallOrder[0]);
    expect(h.state.records).toHaveLength(1); expect(h.state.audits).toHaveLength(1);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([1, 1]);
    expect(h.stats.commits).toBe(1); expect(h.stats.rollbacks).toBe(0);
    expect(h.stats.outsideWrites).toBe(0);
    expect(h.stats.queries.some(q => q.inTx && /FOR UPDATE/.test(q.text) && /lotesRecurso/.test(q.text))).toBe(true);
    expect(h.stats.queries.some(q => !q.inTx && /FROM xml_recursos_gerados/.test(q.text))).toBe(true);
    const insert = h.stats.queries.find(q => /^INSERT INTO xml_recursos_gerados/.test(q.text));
    expect(insert.text).not.toContain("SYN'QUOTE"); expect(insert.values).toContain(JSON.stringify(params.guias));
    const finalLote = h.stats.queries.find(q => /^UPDATE lotesRecurso/.test(q.text));
    expect(finalLote.text).toMatch(/convenioId = \? AND userId = \? AND numeroLote = \?/);
    expect(finalLote.values).toEqual(['/manus-storage/synthetic.xml', 'synthetic.xml', 77, 6, 8, 42, 'SYN77']);
    expect(finalLote.text).toContain("status = 'pendente_envio'");
    const flags = h.stats.queries.find(q => /^UPDATE conciliados_automatico/.test(q.text));
    expect(flags.text).toContain('AND convenioId = ? AND id IN (?, ?)');
    expect(result.nomeArquivo).toContain('SYN_QUOTE');
    const xml = mocks.storage.mock.calls[0][1];
    expect(xml).toContain('SYN1'); expect(xml).toContain('SYN2'); expect(xml).toContain('SYN&apos;QUOTE');
  });
  it.each(['userId', 'convenioId', 'estabelecimentoId', 'numeroLote', 'quantidadeItens'])('XML-FINAL-OWNER pin lote %s', async field => {
    afterStorage(() => { h.state.lote[field] = typeof h.state.lote[field] === 'number' ? h.state.lote[field] + 1 : 'OUTRO'; });
    await failsControlled();
    expect(h.state.records).toHaveLength(0); expect(h.state.audits).toHaveLength(0);
    expect(h.state.items[1].xmlRecursoLoteId).toBe(77); expect(h.stats.writes).toBe(0);
  });
  it.each(['estabelecimentoId', 'convenioId', 'numeroGuia', 'xmlRecursoLoteId', 'glosaAceita', 'statusRecursoItem', 'vinculadoAoId'])('XML-FINAL-OWNER revalida item %s', async field => {
    afterStorage(() => { h.state.items[1][field] = ['numeroGuia', 'statusRecursoItem'].includes(field) ? 'OUTRO' : 99; });
    await failsControlled(); expect(h.state.records).toHaveLength(0); expect(h.stats.writes).toBe(0);
  });
  it.each(['extra', 'ausente', 'demonstrativo', 'recurso', 'oficial'])('XML-FINAL-OWNER reserva inteira %s', async change => {
    afterStorage(() => {
      if (change === 'extra') h.state.items.push({ ...item(3, true), xmlRecursoLoteId: 77 });
      if (change === 'ausente') h.state.items.pop();
      if (change === 'demonstrativo') h.state.demos.push({ id: 9 });
      if (change === 'recurso') h.state.recursos.push({ id: 9 });
      if (change === 'oficial') h.state.oficiais.push({ conciliadoId: 2 });
    });
    await failsControlled(); expect(h.stats.writes).toBe(0);
  });
  it('XML-COMP-SENT não desvincula lote enviado durante storage', async () => {
    afterStorage(() => { h.state.lote.status = 'enviado'; h.state.lote.dataEnvio = '2026-11-23'; });
    await failsControlled(); expect(h.state.lote.status).toBe('enviado');
    expect(h.state.items[1].xmlRecursoLoteId).toBe(77); expect(h.stats.writes).toBe(0);
  });
  it('XML-COMP-ENUM falha INSERT libera somente reserva própria em TX e usa rascunho válido', async () => {
    h.fault.insert = true;
    const error = await failsControlled();
    expect(error.compensacao).toBe('confirmada'); expect(error.armazenamento).toBe('possivel_objeto_orfao');
    expect(enumLote).toContain(h.state.lote.status); expect(h.state.lote.status).toBe('rascunho');
    expect(h.state.lote.quantidadeItens).toBe(0); expect(h.state.items[1].xmlRecursoLoteId).toBeNull();
    expect(h.state.records).toHaveLength(0); expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([0, 0]);
    expect(h.stats.rollbacks).toBe(1); expect(h.stats.commits).toBe(1); expect(h.stats.outsideWrites).toBe(0);
    expect(h.stats.queries.every(q => !/cancelado/.test(q.text))).toBe(true);
  });
  it('compensação não reseta flags previamente geradas nem itens pagos', async () => {
    h.state.items.forEach((r: any) => { r.xmlRecursoGerado = 1; r.xmlRecursoData = '2026-11-20'; });
    h.fault.insert = true; await failsControlled();
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([1, 1]);
    expect(h.state.items.map((r: any) => r.xmlRecursoData)).toEqual(['2026-11-20', '2026-11-20']);
  });
  it.each(['itens', 'lote', 'audit', 'zero'])('compensação ACK sem estado/affectedRows %s faz rollback integral', async compAck => {
    h.fault.insert = true; h.fault.compAck = compAck;
    const error = await failsControlled(); expect(error.compensacao).toBe('nao_confirmada');
    expect(h.state.lote.status).toBe('pendente_envio'); expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
    expect(h.stats.commits).toBe(0); expect(h.stats.rollbacks).toBe(2);
  });
  it.each(['registro', 'flags', 'lote', 'audit', 'todos'])('XML-ACK-READBACK rejeita ACK sem materializar %s', async ack => {
    h.fault.ack = ack;
    await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([0, 0]);
    expect(h.stats.rollbacks).toBeGreaterThanOrEqual(1);
  });
  it.each(['estabelecimentoId', 'convenioId', 'userId', 'guiasIncluidas', 'totalGuias', 'totalItens', 'valorTotalGlosado',
    'xmlUrl', 'xmlKey', 'nomeArquivo', 'tipo', 'convenioNome'])('XML-ACK-READBACK rejeita payload registro %s divergente', async payload => {
    h.fault.payload = payload; await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.stats.rollbacks).toBeGreaterThanOrEqual(1);
  });
  it.each(['persistido', 'nao_persistido'])('COMMIT incerto %s não compensa sucesso desconhecido', async commit => {
    h.fault.commit = commit; const error = await failsControlled();
    expect(error.code).toBe('XML_COMMIT_INCERTO'); expect(error.compensacao).toBe('nao_executada');
    expect(h.state.items[1].xmlRecursoLoteId).toBe(77); expect(h.state.lote.status).toBe('pendente_envio');
    expect(h.stats.tx).toBe(1);
    expect(h.state.records.length).toBe(commit === 'persistido' ? 1 : 0);
  });
  it('readback póscommit indisponível não retorna sucesso nem desfaz commit confirmado', async () => {
    h.fault.post = true; const error = await failsControlled(); expect(error.code).toBe('XML_POS_COMMIT_NAO_CONFIRMADO');
    expect(h.state.records).toHaveLength(1); expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
    expect(h.stats.commits).toBe(1); expect(h.stats.tx).toBe(1);
  });
  it('COMMIT incerto com lote enviado preserva registro, flags, reserva e referências', async () => {
    h.fault.commit = 'persistido'; h.fault.sentOnCommit = true;
    const error = await failsControlled(); expect(error.code).toBe('XML_COMMIT_INCERTO');
    expect(h.state.lote.status).toBe('enviado'); expect(h.state.lote.xmlKey).toBe('synthetic.xml');
    expect(h.state.records).toHaveLength(1); expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([1, 1]); expect(h.stats.tx).toBe(1);
  });
  it.each(['xmlUrl', 'xmlKey', 'xmlGeradoEm', 'userId', 'convenioId', 'quantidadeItens'])('readback lote payload %s divergente aborta TX', async field => {
    h.fault.lotePayload = field; await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.stats.rollbacks).toBeGreaterThanOrEqual(1);
  });
  it.each(['tabela', 'registroId', 'tipoAcao', 'usuarioId', 'estabelecimentoId', 'valoresNovos', 'valoresAnteriores'])('readback audit payload %s divergente aborta TX', async field => {
    h.fault.auditPayload = field; await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.stats.rollbacks).toBeGreaterThanOrEqual(1);
  });
  it.each(['xmlRecursoGerado', 'xmlRecursoData'])('readback flags %s ausente aborta TX', async field => {
    h.fault.flagPayload = field; await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([0, 0]);
  });
  it.each(['registro', 'flags', 'lote', 'audit'])('affectedRows zero em %s rejeitado com rollback', async field => {
    h.fault.affected = field; await failsControlled(); expect(h.state.records).toHaveLength(0);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([0, 0]);
  });
  it('positivo JSON audit normalizado pelo adapter não depende da ordem das chaves', async () => {
    h.fault.jsonOrder = true; await expect(run()).resolves.toMatchObject({ registroId: 11 });
    expect(h.stats.commits).toBe(1);
  });
  it.each(['erro', 'ack'])('falha storage %s sanitizada sem API delete ou reversão fictícia', async mode => {
    if (mode === 'erro') mocks.storage.mockRejectedValueOnce(new Error('SEGREDO_SINTETICO /manus-storage/synthetic.xml'));
    else mocks.storage.mockResolvedValueOnce({ key: 'synthetic.xml' });
    const error = await failsControlled(); expect(error.message).not.toContain('SEGREDO_SINTETICO');
    expect(error.armazenamento).toBe('possivel_objeto_orfao'); expect(error.compensacao).toBe('confirmada');
    expect(h.state.lote.status).toBe('rascunho'); expect(h.state.items[1].xmlRecursoLoteId).toBeNull();
    expect(h.stats.outsideWrites).toBe(0);
  });
  it('pin autor/escopo não muda se o objeto do chamador for mutado no upload', async () => {
    const p = clone(params);
    afterStorage(() => { p.userId = 99; p.convenioId = 99; p.estabelecimentoId = 99; p.guias[0] = 'OUTRA'; });
    await expect(gerarXmlRecurso(p)).resolves.toMatchObject({ registroId: 11 });
    expect(h.state.records[0]).toMatchObject({ userId: 42, convenioId: 8, estabelecimentoId: 6 });
  });
  it('rollback incompleto não autoriza limpar referências/flags da finalização parcial', async () => {
    h.fault.ack = 'audit'; h.fault.rollbackIncomplete = true;
    const error = await failsControlled(); expect(error.compensacao).toBe('nao_confirmada');
    expect(h.state.records).toHaveLength(1); expect(h.state.lote.status).toBe('pendente_envio');
    expect(h.state.lote.xmlKey).toBe('synthetic.xml'); expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
    expect(h.state.items.map((r: any) => r.xmlRecursoGerado)).toEqual([1, 1]);
  });
  it('COMMIT compensação incerto não anuncia liberação ou reversão integral', async () => {
    h.fault.insert = true; h.fault.compCommit = true;
    const error = await failsControlled(); expect(error.compensacao).toBe('nao_confirmada');
    expect(error.message).toContain('reversão integral não garantida');
    expect(h.state.lote.status).toBe('rascunho'); expect(h.stats.tx).toBe(2);
  });
  it.each(['registro', 'flags', 'lote', 'audit'])('póscommit payload %s divergente não retorna sucesso nem compensa', async field => {
    h.fault.postMutation = field; const error = await failsControlled();
    expect(error.code).toBe('XML_POS_COMMIT_NAO_CONFIRMADO'); expect(error.compensacao).toBe('nao_executada');
    expect(h.stats.tx).toBe(1); expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
  });
  it.each(['enviado', 'owner', 'scope', 'extra', 'flags'])('compensação revalida corrida %s antes de qualquer write de liberação', async mode => {
    h.fault.insert = true;
    h.fault.compMutation = (state: any) => {
      if (mode === 'enviado') state.lote.status = 'enviado';
      if (mode === 'owner') state.lote.userId = 43;
      if (mode === 'scope') state.items[1].convenioId = 9;
      if (mode === 'extra') state.items.push({ ...item(3, true), xmlRecursoLoteId: 77 });
      if (mode === 'flags') state.items[1].xmlRecursoGerado = 1;
    };
    const error = await failsControlled(); expect(error.compensacao).toBe('nao_confirmada');
    expect(h.state.items[1].xmlRecursoLoteId).toBe(77);
    expect(h.stats.queries.filter(q => /^UPDATE/.test(q.text))).toHaveLength(0);
  });
  it('compensação e finalização SQL possuem guard de autor/escopo/status e reserva', async () => {
    h.fault.insert = true; await failsControlled();
    const lote = h.stats.queries.find(q => /^UPDATE lotesRecurso/.test(q.text));
    expect(lote.text).toMatch(/convenioId = \? AND userId = \? AND numeroLote = \?/);
    expect(lote.text).toContain("status = 'pendente_envio' AND dataEnvio IS NULL");
    const itens = h.stats.queries.find(q => /^UPDATE conciliados_automatico/.test(q.text));
    expect(itens.text).toContain('AND id IN (?) AND xmlRecursoLoteId = ?');
    expect(itens.text).toContain("statusRecursoItem = 'iniciado'");
    expect(itens.text).not.toContain('xmlRecursoGerado = 0');
    expect(h.stats.queries.filter(q => /^UPDATE/.test(q.text)).every(q => q.inTx)).toBe(true);
  });
  it('estado escolhido para compensação consta no enum versionado sem DDL', () => {
    const schema = readFileSync(new URL('../drizzle/schema.ts', import.meta.url), 'utf8');
    const lote = schema.split('export const lotesRecurso =')[1].split('export type LoteRecurso')[0];
    const estados = lote.match(/status: mysqlEnum\("status", \[([\s\S]*?)\]/)![1].match(/"([^"]+)"/g)!.map(v => JSON.parse(v));
    expect(estados).toEqual(enumLote); expect(estados).toContain('rascunho'); expect(estados).not.toContain('cancelado');
  });
  it('reserva rejeitada propaga falha antes storage sem writes XML', async () => {
    mocks.reserve.mockRejectedValueOnce(new Error('RESERVA_SINTETICA_NEGADA'));
    await expect(run()).rejects.toThrow('RESERVA_SINTETICA_NEGADA');
    expect(mocks.storage).not.toHaveBeenCalled(); expect(h.stats.writes).toBe(0);
  });
  it('seleção inexistente conserva flags/reserva sem reset', async () => {
    h.state.items = []; await expect(run()).rejects.toThrow('Nenhum item encontrado');
    expect(h.stats.writes).toBe(0); expect(mocks.reserve).not.toHaveBeenCalled(); expect(mocks.storage).not.toHaveBeenCalled();
  });
  it.each(['autor', 'tx', 'aceita', 'reserva', 'crossscope'])('guards prévios %s sem storage/writes', async guard => {
    const p: any = clone(params);
    if (guard === 'autor') delete p.userId;
    if (guard === 'tx') h.db.transaction = undefined;
    if (guard === 'aceita') h.state.items[1].glosaAceita = 1;
    if (guard === 'reserva') h.state.items[1].xmlRecursoLoteId = 99;
    if (guard === 'crossscope') p.guias.push('INEXISTENTE');
    await expect(gerarXmlRecurso(p)).rejects.toThrow();
    expect(h.stats.writes).toBe(0); expect(mocks.storage).not.toHaveBeenCalled();
  });
});

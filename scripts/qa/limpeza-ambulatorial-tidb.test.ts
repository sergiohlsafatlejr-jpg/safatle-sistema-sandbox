import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import mysql from 'mysql2/promise';
import Decimal from 'decimal.js';
import { drizzle } from 'drizzle-orm/mysql2';
import { getTableConfig, MySqlDialect } from 'drizzle-orm/mysql-core';
import { eq, inArray, getTableName, sql, SQL } from 'drizzle-orm';

const external = vi.hoisted(() => ({ getDb: vi.fn(), conv: vi.fn(), permission: vi.fn(), hospital: vi.fn(), sector: vi.fn(), xml: vi.fn(), parse: vi.fn() }));
vi.mock('dotenv/config', () => ({}));
// Somente getters/autorizações externos. Nunca substitui Drizzle, mysql2, SQL ou transaction.
vi.mock('../../server/db', () => ({ getDb: external.getDb, getConvenioById: external.conv, verificarPermissaoEstabelecimento: external.permission }));
vi.mock('../../server/hospitalScope', () => ({ exigirHospitalProprietario: external.hospital, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock('../../server/fabricaPerfilColaborador', () => ({ exigirSetorColaborador: external.sector }));
vi.mock('../../server/fabricaXmlSeguro', () => ({ lerXmlFabricaProtegido: external.xml }));
vi.mock('../../server/parsers', () => ({ parseXML: external.parse }));

import { arquivos, fabricaContas, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, credenciaisPortais } from '../../drizzle/schema';
import { carregarRevisaoLimpezaAmbulatorial, mutarLoteLimpezaAmbulatorial, listarLotesLimpezaAmbulatorial } from '../../server/fabricaLimpezaAmbulatorial';
import { hashSadt } from '../../server/fabricaSadtIntegridade';

const reportDir = '/home/ubuntu/reports/limpeza-ambulatorial-20261124/tidb-physical';
const stamp = new Date().toISOString().replace(/\D/g, '') + '_' + process.pid;
const database = `qa_limpeza_${stamp}`;
const fixed = { host: '127.0.0.1', port: 14000, user: 'root', password: '', timezone: 'Z', multipleStatements: false };
const tables = [arquivos, fabricaContas, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, credenciaisPortais];
const dialect = new MySqlDialect();
const quote = (s: string) => '`' + s.replace(/`/g, '``') + '`';
const now = new Date('2026-11-24T12:00:00Z');
let pool: mysql.Pool, independent: mysql.Pool, db: any, observer: any;
let current: string | null = null;
const records: any[] = [];
const metrics: Record<string, any> = {};
const meta: any = { syntheticOnly: true, target: '127.0.0.1:14000', database, startedAt: new Date().toISOString(), productChanged: false, schema: [], mocks: ['external db getters/permission', 'hospital/sector authorization', 'protected synthetic XML bytes/parser'] };
const originals = new Map<number, { bytes: Buffer; parsed: any; conv: any }>();
function dmlMetric() { return { updates: 0, inserts: 0, casFullRows: 0, lockingSelects: 0 }; }
function logger(query: string) {
  if (!current) return;
  const m = metrics[current] ||= dmlMetric();
  if (/^update `fabrica_contas`/i.test(query)) { m.updates++; if ((query.match(/<=>/g) || []).length === getTableConfig(fabricaContas).columns.length) m.casFullRows++; }
  if (/^insert into `fabrica_historico_fluxo`/i.test(query)) m.inserts++;
  if (/for update$/i.test(query)) m.lockingSelects++;
}
function ddl(table: any): string {
  const config = getTableConfig(table);
  const cols = config.columns.map((c: any) => {
    let result = `${quote(c.name)} ${c.getSQLType()}` + (c.notNull ? ' NOT NULL' : ' NULL');
    if (c.autoIncrement) result += ' AUTO_INCREMENT';
    if (c.default !== undefined) {
      const value = c.default instanceof SQL ? dialect.sqlToQuery(c.default).sql : typeof c.default === 'number' ? String(c.default) : mysql.escape(c.default);
      result += ' DEFAULT ' + value;
    }
    if (c.hasOnUpdateNow) result += ' ON UPDATE CURRENT_TIMESTAMP';
    if (c.primary) result += ' PRIMARY KEY';
    if (c.isUnique) result += ' UNIQUE';
    return result;
  });
  const indexes = config.indexes.map((i: any) => `${i.config.unique ? 'UNIQUE ' : ''}KEY ${quote(i.config.name)} (${i.config.columns.map((c: any) => quote(c.name)).join(', ')})`);
  // Exclusiva da fixture: primeira linha histórica entra; segunda viola UNIQUE fisicamente.
  // NULL nos demais hospitais mantém o schema produto sem interferência nesses cenários.
  if (table === fabricaHistoricoFluxo) {
    cols.push("`qa_fault_second_history` varchar(64) GENERATED ALWAYS AS (CASE WHEN `hospital_estabelecimento_id` IN (104,105) THEN `acao` ELSE NULL END) VIRTUAL");
    indexes.push('UNIQUE KEY `uq_qa_fault_second_history` (`hospital_estabelecimento_id`, `qa_fault_second_history`)');
  }
  meta.schema.push({ table: config.name, columns: config.columns.length, indexes: indexes.length, hasSyntheticConstraint: table === fabricaHistoricoFluxo });
  return `CREATE TABLE ${quote(config.name)} (\n  ${[...cols, ...indexes].join(',\n  ')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`;
}
function errorInfo(error: any): any {
  const chain: any[] = []; let e = error;
  for (let i = 0; e && i < 5; i++, e = e.cause) chain.push({ name: e.name, code: e.code, errno: e.errno, sqlState: e.sqlState, ...(e.name === 'TRPCError' ? { message: e.message } : {}) });
  return chain;
}
async function record(name: string, fn: (r: any) => Promise<void>) {
  current = name; metrics[name] = dmlMetric();
  const start = performance.now(), r: any = { name, status: 'running' }; records.push(r);
  try { await fn(r); r.status = 'passed'; } catch (e) { r.status = 'failed'; r.error = errorInfo(e); throw e; }
  finally { r.durationMs = Math.round((performance.now() - start) * 100) / 100; r.sql = metrics[name]; current = null; save(); }
}
function save() { mkdirSync(reportDir, { recursive: true }); writeFileSync(`${reportDir}/evidencias.json`, JSON.stringify({ ...meta, records }, null, 2) + '\n'); }
async function seed(n: number, type = 'ambulatorio_sadt', finalValue = '10.00', initialValue = finalValue, concluded = false) {
  const hospital = n, convenio = n + 1000, file = n + 2000, lote = `QA-L${n}`;
  const identity: any = { hospitalEstabelecimentoId: hospital, convenioId: convenio, numeroLote: lote, competencia: '2026/11', tipoAtendimento: type, arquivoXmlFinalId: file };
  const accounts = [1, 2].map((g, idx) => ({ id: n * 100 + g, hospitalEstabelecimentoId: hospital, convenioId: convenio,
    numeroGuia: `QA-G${n}-${g}`, numeroContaHospital: `QA-G${n}-${g}`, numeroAtendimento: `QA-G${n}-${g}`, numeroLote: lote,
    tipoAtendimento: type, setorAtual: 'limpeza_prontuario', statusSetor: concluded ? 'concluido' : idx ? 'em_andamento' : 'fila',
    statusAuditoriaRegras: 'conforme', totalDivergenciasRegras: 0, arquivoXmlFinalId: file, arquivoXmlFaturamentoId: file,
    contaConvenioResumoId: n * 100 + g + 100000, totalItensXml: 1, valorFaturadoFinal: finalValue, valorFaturadoInicial: initialValue,
    nomePaciente: 'PESSOA EXCLUSIVAMENTE SINTÉTICA', senhaAutorizacao: 'QA-SEM-CREDENCIAL', dataEntrada: '2026-11-12',
    dataRecebimentoSafatle: '2026-11-24 12:00:00', entradaSetorAtualEm: now, createdAt: now, updatedAt: now, qtdRetrabalhos: 0 }));
  for (const c of accounts) Object.assign(c, { dataAlta: '2026-11-13', competenciaOrigem: '2026-11', dataCorteOrigem: '2026-11-30', observacoes: 'QA preservar acentos ç e aspas " sintéticos' });
  const bytes = Buffer.from(`SYNTHETIC-ORIGINAL-XML-${n}`);
  const conv = { id: convenio, estabelecimentoId: hospital, registroAns: '417548', nome: 'Convênio exclusivamente sintético' };
  const parsed = { success: true, registrosANS: ['417548'], procedimentos: accounts.map(c => ({ codigo: '00000001', codigoTabela: '22', guiaNumero: c.numeroGuia, numeroLote: lote, quantidade: 1, valorUnitario: Number(finalValue), valorTotal: Number(finalValue), dadosExtras: { quantidadeExecutada: '1', valorUnitario: String(finalValue), valorTotal: String(finalValue) }, dataExecucao: new Date('2026-11-12T12:00:00Z'), codigoPrestadorExecutante: 'QA-PRESTADOR', registroANS: '417548' })), rawData: { mensagemTISS: { prestadorParaOperadora: { loteGuias: { numeroLote: lote, guiasTISS: { 'guiaSP-SADT': accounts.map(c => ({ cabecalhoGuia: { numeroGuiaPrestador: c.numeroGuia } })) } } } } } };
  originals.set(file, { bytes, parsed, conv });
  await db.insert(arquivos).values({ id: file, nome: `QA-${n}.xml`, estabelecimentoId: hospital, convenioId: convenio, userId: 88, tipoArquivo: 'xml', direcao: 'enviado', status: 'processado', s3Key: 'synthetic-key-only', s3Url: `cofre-xml-fabrica://${hospital}/${file}`, tamanho: bytes.length, totalItens: 2, itensProcessados: 2, createdAt: now, updatedAt: now });
  await db.insert(fabricaContas).values(accounts);
  await db.insert(contasConvenioResumo).values(accounts.map(c => ({ id: c.contaConvenioResumoId, estabelecimentoId: hospital, convenioId: convenio, numeroConta: c.numeroGuia, numeroLote: lote, arquivoHospitalId: file, origem: 'XML', competencia: '2026/11', totalItens: 1, valorTotal: finalValue, totalDivergencias: 0, statusAnalise: 'conforme', atualizadoEm: now, criadoEm: now, dataBusca: now, detalhesRisco: { legado: 'preservar', synthetic: true } })));
  await db.insert(contasConvenioItens).values(accounts.map(c => ({ id: c.id + 200000, origem: 'XML', estabelecimentoId: hospital, convenioId: convenio, numeroConta: c.numeroGuia, numeroGuia: c.numeroGuia, numeroLote: lote, arquivoId: file, competencia: '2026/11', statusAnalise: 'conforme', codigoItem: '00000001', codigoTabela: '22', dataExecucao: new Date('2026-11-12T12:00:00Z'), quantidade: '1.0000', valorUnitario: finalValue, valorTotal: finalValue, divergencias: null, criadoEm: now, atualizadoEm: now })));
  await db.insert(convenioEstabelecimentoPrestador).values({ id: n, estabelecimentoId: hospital, convenioId: convenio, codigoPrestador: 'QA-PRESTADOR', tipoPrestador: 'proprio', ativo: 'sim' });
  return { identity, ids: accounts.map(c => c.id), context: { usuario: { id: 88, role: 'user', name: 'Operador exclusivamente sintético' }, usuarioNome: 'Operador exclusivamente sintético' } as any };
}
async function state(b: any) {
  const fc = await observer.select().from(fabricaContas).where(inArray(fabricaContas.id, b.ids)).orderBy(fabricaContas.id);
  const history = await observer.select().from(fabricaHistoricoFluxo).where(inArray(fabricaHistoricoFluxo.fabricaContaId, b.ids)).orderBy(fabricaHistoricoFluxo.id);
  const snapshots = await observer.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.arquivoHospitalId, b.identity.arquivoXmlFinalId)).orderBy(contasConvenioResumo.id);
  const items = await observer.select().from(contasConvenioItens).where(eq(contasConvenioItens.arquivoId, b.identity.arquivoXmlFinalId)).orderBy(contasConvenioItens.id);
  const files = await observer.select().from(arquivos).where(eq(arquivos.id, b.identity.arquivoXmlFinalId));
  return { fc, history, snapshots, items, files };
}
async function revision(b: any) { return db.transaction(async (tx: any) => (await carregarRevisaoLimpezaAmbulatorial(tx, b.context.usuario, b.identity)).revisao); }
async function mutation(b: any, rev: any, envio: boolean, context = b.context) {
  return mutarLoteLimpezaAmbulatorial(db, { ...b.identity, revisaoEsperada: rev.revisaoEsperada, ...(envio ? { confirmacaoEnvioExterno: true, metodoEnvioConvenio: 'manual', protocoloEnvio: `EX-QA-${b.identity.hospitalEstabelecimentoId}-20261124` } : {}) }, context, envio);
}
function hashes(s: any) { return { accounts: hashSadt(s.fc), history: hashSadt(s.history), snapshots: hashSadt(s.snapshots), items: hashSadt(s.items), files: hashSadt(s.files), full: hashSadt(s) }; }
async function failure(b: any, rev: any, envio: boolean, r: any, context = b.context) {
  const before = await state(b); let caught: any;
  try { await mutation(b, rev, envio, context); } catch (e) { caught = e; }
  expect(caught).toBeDefined();
  const after = await state(b);
  r.blocked = errorInfo(caught); r.before = hashes(before); r.after = hashes(after);
  r.accountsChanged = before.fc.filter((c: any, i: number) => hashSadt(c) !== hashSadt(after.fc[i])).length;
  r.newHistory = after.history.length - before.history.length;
  expect(r.accountsChanged).toBe(0); expect(r.newHistory).toBe(0); expect(r.after.full).toBe(r.before.full);
  return caught;
}

beforeAll(async () => {
  if (process.env.QA_LOCAL_SYNTHETIC !== '1' || fixed.host !== '127.0.0.1' || fixed.port !== 14000 || !/^qa_limpeza_\d+_\d+$/.test(database)) throw new Error('Local synthetic guard failed');
  mkdirSync(reportDir, { recursive: true });
  meta.sourceHashes = Object.fromEntries(['server/fabricaLimpezaAmbulatorial.ts', 'server/fabricaSadtIntegridade.ts', 'server/fabricaAuditoriaExternaAmbulatorial.ts', 'drizzle/schema.ts', 'drizzle/schema-fabrica-faturamento.ts'].map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')]));
  const admin = await mysql.createConnection(fixed);
  try {
    const [version]: any = await admin.query('SELECT VERSION() AS version, TIDB_VERSION() AS tidbVersion, @@hostname AS hostname');
    meta.engine = version[0];
    expect(meta.engine.version).toContain('TiDB-v8.5.3');
    const [cluster]: any = await admin.query('SELECT TYPE, VERSION FROM INFORMATION_SCHEMA.CLUSTER_INFO'); meta.cluster = cluster;
    expect(cluster.some((x: any) => x.TYPE === 'tikv')).toBe(true); expect(cluster.some((x: any) => x.TYPE === 'pd')).toBe(true);
    await admin.query(`CREATE DATABASE ${quote(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
  } finally { await admin.end(); }
  pool = mysql.createPool({ ...fixed, database, connectionLimit: 6 });
  independent = mysql.createPool({ ...fixed, database, connectionLimit: 2 });
  db = drizzle(pool, { logger: { logQuery: logger } }); observer = drizzle(independent);
  const statements = tables.map(ddl); writeFileSync(`${reportDir}/schema-restrito.sql`, statements.join(';\n\n') + ';\n');
  for (const statement of statements) await pool.query(statement);
  const [columns]: any = await independent.query('SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, ORDINAL_POSITION', [database]);
  meta.physicalColumns = columns; meta.schemaVerified = tables.every(t => getTableConfig(t).columns.every((c: any) => columns.some((p: any) => p.TABLE_NAME === getTableName(t) && p.COLUMN_NAME === c.name)));
  expect(meta.schemaVerified).toBe(true);
  const typeDifferences: any[] = [];
  for (const table of tables) for (const c of getTableConfig(table).columns as any[]) {
    const physical = columns.find((p: any) => p.TABLE_NAME === getTableName(table) && p.COLUMN_NAME === c.name);
    if (physical.COLUMN_TYPE.toLowerCase() !== c.getSQLType().toLowerCase() || physical.IS_NULLABLE !== (c.notNull ? 'NO' : 'YES') || (!!c.hasOnUpdateNow !== /on update/i.test(physical.EXTRA))) typeDifferences.push({ table: getTableName(table), column: c.name });
  }
  meta.typeDifferences = typeDifferences; expect(typeDifferences).toEqual([]);
  const [indexes]: any = await independent.query('SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX', [database]); meta.physicalIndexes = indexes;
  for (const table of tables) for (const i of getTableConfig(table).indexes as any[]) {
    const found = indexes.filter((p: any) => p.TABLE_NAME === getTableName(table) && p.INDEX_NAME === i.config.name);
    expect(found.map((p: any) => p.COLUMN_NAME)).toEqual(i.config.columns.map((c: any) => c.name)); expect(Number(found[0].NON_UNIQUE)).toBe(i.config.unique ? 0 : 1);
  }
  external.getDb.mockImplementation(async () => db);
  external.conv.mockImplementation(async (id: number, tx: any) => { expect(tx).toBeDefined(); return [...originals.values()].find(x => x.conv.id === id)?.conv; });
  external.permission.mockResolvedValue(true); external.hospital.mockResolvedValue(undefined); external.sector.mockResolvedValue(undefined);
  external.xml.mockImplementation(async (file: any) => originals.get(Number(file.id))!.bytes);
  external.parse.mockImplementation(async (bytes: Buffer) => [...originals.values()].find(x => x.bytes.equals(bytes))!.parsed);
  save();
});
afterAll(async () => {
  meta.finishedAt = new Date().toISOString();
  meta.sourceUnchanged = Object.entries(meta.sourceHashes || {}).every(([path, hash]) => createHash('sha256').update(readFileSync(path)).digest('hex') === hash);
  save(); if (pool) await pool.end(); if (independent) await independent.end();
});

describe('TiDB Community 8.5.3 físico restrito — serviço real', () => {
  it.each([[101, 'ambulatorio_sadt', '10.00', '10.00'], [102, 'pronto_socorro', '10.00', '10.00'], [103, 'ambulatorio_sadt', '0.00', '900.00']])('conclusão + revisão fresca + envio manual integral caso %s', async (n, type, finalValue, initialValue) => {
    const b = await seed(Number(n), String(type), String(finalValue), String(initialValue));
    await record(`success_${n}_${type}`, async r => {
      const before = await state(b); r.before = hashes(before);
      const rev = await revision(b); expect(rev.podeConcluir).toBe(true); expect(rev.podeRegistrarEnvio).toBe(false);
      const started = performance.now(); r.conclusion = await mutation(b, rev, false); r.conclusionMs = performance.now() - started;
      expect(r.conclusion.totalAlteradas).toBe(2); expect(r.conclusion.totalGuias).toBe(2); expect(r.conclusion.valorTotal).toBe(Number(finalValue) === 0 ? '0.00' : '20.00');
      const middle = await state(b); expect(middle.fc.every((c: any) => c.statusSetor === 'concluido' && c.setorAtual === 'limpeza_prontuario')).toBe(true); expect(middle.history).toHaveLength(2);
      const fresh = await revision(b); expect(fresh.revisaoEsperada).not.toBe(rev.revisaoEsperada); expect(fresh.podeRegistrarEnvio).toBe(true);
      r.freshRevisionChanged = true;
      const envioStarted = performance.now(); r.send = await mutation(b, fresh, true); r.sendMs = performance.now() - envioStarted;
      const after = await state(b); r.after = hashes(after); expect(r.send.totalAlteradas).toBe(2); expect(after.history).toHaveLength(4);
      expect(after.fc.every((c: any) => c.tipoAtendimento === type && c.setorAtual === 'enviado_convenio' && c.statusSetor === 'concluido' && c.metodoEnvioConvenio === 'manual' && c.protocoloEnvioConvenio === `EX-QA-${n}-20261124` && c.dataEnvioConvenio != null)).toBe(true);
      for (const key of ['snapshots', 'items', 'files']) expect(r.before[key]).toBe(r.after[key]);
      r.typesPreserved = after.fc.map((c: any) => c.tipoAtendimento); r.historyCount = after.history.length;
      r.sumsByAction = Object.fromEntries(['limpeza_lote_concluida_v1', 'enviado_convenio'].map(action => [action, after.history.filter((h: any) => h.acao === action).reduce((s: Decimal, h: any) => s.plus(h.valorMovimentado), new Decimal(0)).toFixed(2)]));
      for (const amount of Object.values(r.sumsByAction)) expect(amount).toBe(r.send.valorTotal);
      for (const h of after.history) { const evidence = JSON.parse(h.observacao!); expect(evidence.evidencia.membros).toHaveLength(2); expect(evidence.snapshotsHash).toBe(r.before.snapshots); expect(evidence.itensHash).toBe(r.before.items); expect(evidence.transmitiuXml).toBe(false); }
      for (const c of after.fc) {
        expect(c.updatedAt).toBeInstanceOf(Date); expect(c.entradaSetorAtualEm).toBeInstanceOf(Date); expect(typeof c.dataEnvioConvenio).toBe('string'); expect(c.dataEnvioConvenio).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
        expect(c.dataEntrada).toBe('2026-11-12'); expect(c.dataAlta).toBe('2026-11-13'); expect(c.dataRecebimentoSafatle).toBe('2026-11-24 12:00:00'); expect(typeof c.valorFaturadoFinal).toBe('string');
      }
      expect(after.snapshots.every((s: any) => typeof s.detalhesRisco === 'object' && s.detalhesRisco.legado === 'preservar' && s.detalhesRisco.synthetic === true)).toBe(true);
      const changed = new Set(['statusSetor', 'setorAtual', 'limpezaPorId', 'limpezaPorNome', 'entradaSetorAtualEm', 'protocoloEnvioConvenio', 'metodoEnvioConvenio', 'dataEnvioConvenio', 'updatedAt']);
      const stable = (c: any) => Object.fromEntries(Object.entries(c).filter(([key]) => !changed.has(key)));
      expect(hashSadt(before.fc.map(stable))).toBe(hashSadt(after.fc.map(stable)));
      r.runtimeTypes = { decimal: typeof after.fc[0].valorFaturadoFinal, datetime: typeof after.fc[0].dataEnvioConvenio, date: typeof after.fc[0].dataEntrada, timestamp: after.fc[0].updatedAt.constructor.name, json: typeof after.snapshots[0].detalhesRisco }; r.nonWorkflowAccountFieldsPreserved = true;
      const listed = await listarLotesLimpezaAmbulatorial(db, b.context.usuario, [Number(n)], { competencia: '2026/11', tipoAtendimento: type as any }); expect(listed.totalGuias).toBe(2); expect(listed.lotes[0].statusLote).toBe('enviado_convenio'); r.list = { count: listed.totalGuias, total: listed.valorTotal, status: listed.lotes[0].statusLote };
      expect(metrics[current!].casFullRows).toBe(4);
    });
  });
  it.each([[104, false], [105, true]])('segundo histórico falha fisicamente e rollback integral caso %s', async (n, envio) => {
    const b = await seed(Number(n), 'ambulatorio_sadt', '10.00', '10.00', Boolean(envio));
    const rev = await revision(b);
    await record(`rollback_second_history_${envio ? 'send' : 'conclusion'}`, async r => {
      const caught = await failure(b, rev, Boolean(envio), r);
      expect(errorInfo(caught).some((e: any) => e.code === 'ER_DUP_ENTRY')).toBe(true);
      expect(metrics[current!].updates).toBe(2); expect(metrics[current!].inserts).toBe(2); r.fault = 'unique generated column restricted to synthetic hospitals 104/105';
    });
  });
  it('CAS zero real após alteração física via callback de ciclo, rollback integral', async () => {
    const b = await seed(106, 'ambulatorio_sadt', '10.00', '10.00', true), rev = await revision(b);
    await record('rollback_real_cas_zero', async r => {
      const context = { ...b.context, camposCicloEnvio: async (tx: any) => {
        const result = await tx.update(fabricaContas).set({ observacoes: 'QA-CAS-DESALINHADO' }).where(eq(fabricaContas.id, b.ids[1])); expect(result[0].affectedRows).toBe(1); return new Map();
      } };
      const caught = await failure(b, rev, true, r, context);
      expect(caught).toMatchObject({ code: 'CONFLICT', message: 'Persistência SADT não confirmada; nenhuma publicação parcial é permitida.' });
      expect(metrics[current!].inserts).toBe(1); expect(metrics[current!].casFullRows).toBe(2); r.fault = 'physical transaction update of second account after review using existing cycle callback';
    });
  });
  it('readback real recusa decimal coercionado e rollback integral', async () => {
    const b = await seed(107, 'ambulatorio_sadt', '10.00', '10.00', true), rev = await revision(b);
    await record('rollback_real_readback_coercion', async r => {
      const context = { ...b.context, camposCicloEnvio: async () => new Map([[b.ids[1], { valorFaturadoFinal: '10.000' }]]) };
      const caught = await failure(b, rev, true, r, context);
      expect(caught).toMatchObject({ code: 'CONFLICT', message: 'Readback da conta não confirmou persistência integral; operação desfeita.' });
      expect(metrics[current!].inserts).toBe(1); expect(metrics[current!].casFullRows).toBe(2); r.fault = 'existing cycle callback provides decimal 10.000; physical decimal(14,2) reads back 10.00';
    });
  });
  it('revisão stale de item persistido bloqueia antes de DML', async () => {
    const b = await seed(108), rev = await revision(b);
    await observer.update(contasConvenioItens).set({ descricaoItem: 'QA-REVISAO-NOVA-PERSISTIDA' }).where(eq(contasConvenioItens.id, b.ids[0] + 200000));
    await record('stale_physical_item_revision', async r => {
      const caught = await failure(b, rev, false, r); expect(caught).toMatchObject({ code: 'CONFLICT' }); expect(metrics[current!].updates).toBe(0); expect(metrics[current!].inserts).toBe(0);
    });
  });
  it('guia adicional física após revisão não desaparece na composição integral', async () => {
    const b = await seed(109), rev = await revision(b); const [original] = await observer.select().from(fabricaContas).where(eq(fabricaContas.id, b.ids[0]));
    await observer.insert(fabricaContas).values({ ...original, id: 10903, numeroGuia: 'QA-G109-ADICIONAL', contaConvenioResumoId: 110903 }); b.ids.push(10903);
    await record('additional_guide_after_review', async r => { const caught = await failure(b, rev, false, r); expect(caught).toMatchObject({ code: 'CONFLICT' }); expect(metrics[current!].updates).toBe(0); expect(metrics[current!].inserts).toBe(0); r.additionalGuide = 'committed on independent connection after review, deliberately no snapshot/XML member'; });
  });
  it('duas conclusões concorrentes com mesma revisão: uma integral, outra bloqueada', async () => {
    const b = await seed(110), rev = await revision(b);
    await record('concurrent_same_revision', async r => {
      const before = await state(b);
      const results = await Promise.allSettled([mutation(b, rev, false), mutation(b, rev, false)]);
      r.fulfilled = results.filter(x => x.status === 'fulfilled').length; r.rejected = results.filter(x => x.status === 'rejected').map((x: any) => errorInfo(x.reason));
      expect(r.fulfilled).toBe(1); expect(r.rejected).toHaveLength(1);
      const after = await state(b); expect(after.history).toHaveLength(2); expect(after.fc.every((c: any) => c.statusSetor === 'concluido')).toBe(true);
      r.historyCount = after.history.length; r.before = hashes(before); r.after = hashes(after); for (const key of ['snapshots', 'items', 'files']) expect(r.before[key]).toBe(r.after[key]);
    });
  });
  it.each([[111, 'auditoria_conta'], [112, 'ipasgo_900_sem_aprovacao']])('auditoria física inelegível bloqueia sem bypass caso %s', async (n, mode) => {
    const b = await seed(Number(n), 'ambulatorio_sadt', mode === 'auditoria_conta' ? '10.00' : '900.00');
    if (mode === 'auditoria_conta') await observer.update(fabricaContas).set({ statusAuditoriaRegras: 'pendente' }).where(eq(fabricaContas.id, b.ids[1]));
    const rev = await revision(b); expect(rev.podeConcluir).toBe(false); expect(rev.podeRegistrarEnvio).toBe(false);
    await record(`blocked_${mode}`, async r => {
      r.revisionBlocks = rev.bloqueiosLimpeza; const caught = await failure(b, rev, false, r); expect(caught).toMatchObject({ code: 'PRECONDITION_FAILED' }); expect(metrics[current!].updates).toBe(0); expect(metrics[current!].inserts).toBe(0);
    });
  });
});

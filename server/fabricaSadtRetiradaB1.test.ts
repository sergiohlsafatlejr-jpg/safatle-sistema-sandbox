import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import { readFileSync } from "node:fs";
const mocks = vi.hoisted(() => ({ db: vi.fn(), convenio: vi.fn(), parse: vi.fn(), readXml: vi.fn(), createXml: vi.fn(), confirmXml: vi.fn(), validar: vi.fn(), adapter: vi.fn(), log: vi.fn(), scope: { exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(), autorizarLoteHospitalar: vi.fn() } }));
vi.mock("./db", async original => ({ ...(await original<any>()), getDb: mocks.db, getConvenioById: mocks.convenio, verificarPermissaoEstabelecimento: vi.fn(async () => true) }));
vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./parsers", () => ({ parseXML: mocks.parse }));
vi.mock("./fabricaXmlSeguro", () => ({ decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"), lerXmlFabricaProtegido: mocks.readXml, criarArquivoXmlFabricaProtegido: mocks.createXml, confirmarArquivoXmlFabrica: mocks.confirmXml }));
vi.mock("./services/esteiraAmbulatorialService", () => ({ carregarContextoRegrasConvenioAmbulatorial: vi.fn(async () => ({})), validarGuiaAmbulatorial: mocks.validar }));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1 })) }));
vi.mock("./_core/logger", () => ({ logger: { warn: mocks.log, error: mocks.log, info: mocks.log } }));
vi.mock("node:fs", async original => ({ ...(await original<any>()), readFileSync: vi.fn() }));
vi.mock("./rpa/cofreCredenciais", () => ({ obterSenhaParaRobo: () => "SYNTHETIC-NOT-SECRET", validarUrlPortalConvenio: () => "https://synthetic.invalid", validarCaminhoContidoXmlRpa: (_: string, p: string) => p }));
vi.mock("./rpa/RoboBase", () => ({ RoboBase: class {} }));
vi.mock("./rpa/robos/RoboUnimed", () => ({ RoboUnimed: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboIpasgo", () => ({ RoboIpasgo: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboCassi", () => ({ RoboCassi: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboSaudeCaixa", () => ({ RoboSaudeCaixa: class { enviarLotesXml = mocks.adapter; } }));
import { users, arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, faturamentoTiss, xmlItensAuditoriaTiss, filaEnvioXmlPortal, credenciaisPortais, convenioEstabelecimentoPrestador, convenios, convenioCalendarioFechamento } from "../drizzle/schema";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { executarCicloEnvioXmlRpa } from "./rpa/rpaEnvioService";
import { carregarIntegridadeSadt, gravarEvidenciaSadt, codigoTabelaSadt, hashXmlSadt, hashSadt, manifestoXmlSadt, revisaoContaSadt } from "./fabricaSadtIntegridade";
const now = new Date("2026-11-18T08:00:00.000Z");
const user = { id: 88, role: "user", name: "Operador sintético", email: "synthetic@safatle.test" };
const caller = () => fabricaFaturamentoRouter.createCaller({ user, req: {}, res: {} } as any);
const dialect = new MySqlDialect();
const fieldMap: Record<string, string> = {};
for (const table of [arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, faturamentoTiss, xmlItensAuditoriaTiss, filaEnvioXmlPortal, credenciaisPortais, convenioEstabelecimentoPrestador, convenios, convenioCalendarioFechamento]) for (const [key, col] of Object.entries(table)) if (col && typeof col === "object" && "name" in col) fieldMap[String(col.name)] = key;
function normalized(v: any) {
  if (v == null) return null;
  if (typeof v === "string" && /^[\[{]/.test(v)) { try { return hashSadt(JSON.parse(v)); } catch {} }
  if (typeof v === "object" && !(v instanceof Date)) return hashSadt(v);
 return v instanceof Date ? v.toISOString().slice(0,19).replace("T", " ") : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0,19).replace("T", " ") : v; }
function matches(row: any, condition: any) {
  if (!condition) return true;
  const q = dialect.sqlToQuery(condition); let offset = 0;
  const results = [...q.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi)].map(m => { const n = (m[3].match(/\?/g) || []).length; const values = q.params.slice(offset, offset + n); offset += n; return values.some(v => normalized(v) === normalized(row[fieldMap[m[1]] || m[1]])); });
  if (offset !== q.params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${q.sql}`);
  return results.every(Boolean);
}
function proc(guiaNumero: string, extra: any = {}) { return { codigo: "00000001", quantidade: 1, valorUnitario: 10, valorTotal: 10, guiaNumero, numeroLote: "SYN-L1", registroANS: "123456", codigoPrestadorExecutante: "SYN-AUTHORIZED", dataExecucao: new Date("2026-11-12T12:00:00Z"), dadosExtras: { procedimento: { codigoTabela: "22" } }, ...extra }; }
function parsed(guias: string[], extra: any = {}) { return { success: true, procedimentos: guias.map(g => proc(g)), registrosANS: ["123456"], rawData: { mensagemTISS: { prestadorParaOperadora: { loteGuias: { numeroLote: "SYN-L1", guiasTISS: { "guiaSP-SADT": guias.map(g => ({ cabecalhoGuia: { numeroGuiaPrestador: g } })) } } } } }, ...extra }; }
function conta(id: number, extra: any = {}) { return { id, hospitalEstabelecimentoId: 3, convenioId: 55, convenioNome: "IPASGO sintético", numeroGuia: `SYN-G${id}`, numeroContaHospital: `SYN-G${id}`, numeroAtendimento: `SYN-G${id}`, numeroLote: "SYN-L1", tipoAtendimento: "ambulatorio_sadt", setorAtual: "limpeza_prontuario", statusSetor: "concluido", statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0, arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777, contaConvenioResumoId: 1000 + id, totalItensXml: 1, valorFaturadoFinal: "10.00", valorFaturadoInicial: "10.00", entradaSetorAtualEm: now, updatedAt: now, qtdRetrabalhos: 0, ...extra }; }
const identity = (arquivo = 777) => ({ hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "SYN-L1", arquivoXmlFinalId: arquivo });
type State = Record<string, any[]>;
function banco(contas = [conta(1), conta(2)], options: any = {}) {
  const xmlById = new Map<number, Buffer>(); const parsedByContent = new Map<string, any>();
  let state: State = {}; let seq = 5000; const dml: any[] = []; const commits = vi.fn(), rollback = vi.fn();
  const rows = (st: State, table: any) => st[getTableName(table)] ||= [];
  function addFile(id: number, ids: number[]) {
    const xml = Buffer.from(`<synthetic-id-${id}/>`); xmlById.set(id, xml);
    const cs = ids.map(i => contas.find(c => c.id === i)!);
    parsedByContent.set(xml.toString(), parsed(cs.map(c => c.numeroGuia)));
    rows(state, arquivos).push({ id, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado", status: "processado", s3Key: `synthetic-${id}`, s3Url: `cofre-xml-fabrica://3/${id}`, tamanho: xml.length, totalItens: ids.length, itensProcessados: ids.length, updatedAt: now });
    for (const c of cs) {
      rows(state, contasConvenioResumo).push({ id: c.contaConvenioResumoId, estabelecimentoId: 3, convenioId: 55, numeroConta: c.numeroGuia, numeroLote: c.numeroLote, arquivoHospitalId: id, origem: "XML", competencia: "2026/11", totalItens: 1, valorTotal: "10.00", totalDivergencias: c.totalDivergenciasRegras, statusAnalise: c.statusAuditoriaRegras, atualizadoEm: now, criadoEm: now });
      rows(state, contasConvenioItens).push({ id: ++seq, origem: "XML", estabelecimentoId: 3, convenioId: 55, numeroConta: c.numeroGuia, numeroGuia: c.numeroGuia, numeroLote: c.numeroLote, arquivoId: id, competencia: "2026/11", statusAnalise: c.statusAuditoriaRegras, codigoItem: "00000001", codigoTabela: "22", dataExecucao: new Date("2026-11-12T12:00:00Z"), quantidade: "1", valorUnitario: "10.00", valorTotal: "10.00", atualizadoEm: now });
    }
  }
  // A confirmação PR209 exige a regra canônica no mesmo estado transacional.
  rows(state, convenios).push({ id: 55, estabelecimentoId: 3, modoFechamento: "mes_civil", periodicidadeFechamento: "mensal" });
  rows(state, users).push({ id: 88, role: "user", name: "Operador sintético" });
  rows(state, fabricaContas).push(...structuredClone(contas));
  for (const id of new Set(contas.map(c => c.arquivoXmlFinalId).filter(Boolean))) addFile(id, contas.filter(c => c.arquivoXmlFinalId === id).map(c => c.id));
  rows(state, convenioEstabelecimentoPrestador).push({ id: 70, estabelecimentoId: 3, convenioId: 55, codigoPrestador: "SYN-AUTHORIZED", tipoPrestador: "proprio", ativo: "sim" });
  rows(state, credenciaisPortais).push({ id: 90, estabelecimentoId: 3, convenioId: 55, ativo: "sim", statusCredencial: "ATIVA", urlLogin: "https://synthetic.invalid", login: "SYNTHETIC", senha: "SYNTHETIC-CIPHER" });
  rows(state, filaEnvioXmlPortal).push({ id: 100, estabelecimentoId: 3, convenioId: 55, fabricaContaId: 1, arquivoId: 777, nomeArquivo: "synthetic.xml", numeroLote: "SYN-L1", registroAns: "123456", qtdGuias: contas.filter(c => c.arquivoXmlFinalId === 777).length, valorTotal: "20.00", hashXml: hashXmlSadt(xmlById.get(777) || Buffer.from("none")), resumoGuiasJson: contas.filter(c => c.arquivoXmlFinalId === 777).map(c => ({ numeroGuia: c.numeroGuia })), caminhoArquivoXml: "synthetic.xml", statusEsteira: "LIBERADO_ENVIO", tentativas: 0, convenioNome: "IPASGO sintético", estabelecimentoNome: "Hospital sintético" });
  function selecionar(st: State, table: any, cond: any) {
    if (table === convenios || table === convenioCalendarioFechamento) {
      const q = dialect.sqlToQuery(cond);
      expect(q.sql).toContain(" in (");
      if (table === convenios) {
        expect(q.sql).toContain(" or "); expect(q.sql).toContain("is null"); expect(q.params).toEqual([3]);
        return rows(st, table).filter(r => r.estabelecimentoId == null || q.params.includes(r.estabelecimentoId));
      }
      expect(q.params).toEqual([55]);
      if (q.sql.includes("EXISTS")) expect(q.sql).toContain("<=>");
    }
    return rows(st, table).filter(r => matches(r, cond));
  }
  function connection(st: State): any {
    return {
      execute: vi.fn(async (query: any) => dialect.sqlToQuery(query).sql.includes("competencia = 'PERFIL'") ? [[{ observacao: JSON.stringify(options.perfil || { cargoSetor: "Limpeza sintética", setoresPermitidos: ["limpeza_prontuario"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false }) }], []] : [[], []]),
      select: () => ({ from: (table: any) => { let cond: any; let max = Infinity; const q: any = { where: (c: any) => { cond = c; return q; }, leftJoin: () => q, limit: (n: number) => { max = n; return q; }, for: (_: string) => q, then: (resolve: any, reject: any) => Promise.resolve((() => { const result = structuredClone(selecionar(st, table, cond).slice(0, max)); options.afterSelect?.(table, st, result); return result; })()).then(resolve, reject) }; return q; } }),
      // O helper de produto usa o mesmo pending da transação externa; apagar
      // somente o recorte compilado, nunca um stub/no-op ou toda a tabela.
      delete: (table: any) => ({ where: async (condition: any) => {
        const found = rows(st, table).filter(r => matches(r, condition));
        dml.push({ name: getTableName(table), kind: "delete", ids: found.map(r => r.id), sql: dialect.sqlToQuery(condition) });
        st[getTableName(table)] = rows(st, table).filter(r => !found.includes(r));
        return [{ affectedRows: found.length }];
      } }),
      update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
        const found = rows(st, table).filter(r => matches(r, condition)); const name = getTableName(table); dml.push({ name, kind: "update", ids: found.map(r => r.id), values });
        if (table === contasConvenioResumo && values.detalhesRisco && (options.zeroMetadata || (values.detalhesRisco.sadtRetirada?.tratamento && options.zeroTratamento))) return [{ affectedRows: 0 }];
        if (table === filaEnvioXmlPortal && values.statusEsteira === "AGUARDANDO_PORTAL" && options.zeroRecovery) return [{ affectedRows: 0 }];
        if (table === fabricaContas && found.some(r => r.id === options.falharGuia)) throw new Error("SYNTHETIC_FAILURE");
        if (table === fabricaContas && found.some(r => r.id === options.zeroGuia)) return [{ affectedRows: 0 }];
        if (table === fabricaContas && found.some(r => r.id === options.semHeader)) return [{}];
        if (table === filaEnvioXmlPortal && values.statusEsteira === "PROTOCOLADO" && options.zeroQueue) return [{ affectedRows: 0 }];
        if (table === contasConvenioResumo && values.detalhesRisco?.sadtRetirada?.tratamento && options.metadataSemReadback) return [{ affectedRows: 1 }];
        found.forEach(r => Object.assign(r, values));
        if (table === fabricaContas && values.numeroLote === null && options.contaSemReadback) found.forEach(r => r.arquivoXmlFinalId = 777);
        return [{ affectedRows: found.length }];
      } }) }),
      insert: (table: any) => ({ values: async (values: any) => { const list = Array.isArray(values) ? values : [values]; dml.push({ name: getTableName(table), kind: "insert", count: list.length });
        if (table === fabricaHistoricoFluxo && options.zeroHistory) return [{ insertId: 0, affectedRows: 0 }];
        if (table === fabricaHistoricoFluxo && list.some(v => v.fabricaContaId === options.falharHistorico)) throw new Error("SYNTHETIC_HISTORY_FAILURE");
        if (table === xmlItensAuditoriaTiss && options.falharSatelite) throw new Error("SYNTHETIC_SATELLITE_FAILURE");
        if (table === contasConvenioItens && options.falharDepoisSatelite) throw new Error("SYNTHETIC_AFTER_SATELLITE_FAILURE");
        let id = 0; for (const item of list) { id = ++seq; rows(st, table).push({ id, atualizadoEm: now, criadoEm: now, updatedAt: now, ...item }); } return [{ insertId: id, affectedRows: list.length }];
      } }),
    };
  }
  const db: any = { ...connection(state), transaction: vi.fn(async (fn: any) => { const pending = structuredClone(state); try { const res = await fn(connection(pending)); state = pending; Object.assign(db, connection(state)); commits(); return res; } catch (err) { rollback(); throw err; } }) };
  mocks.db.mockResolvedValue(db);
  mocks.readXml.mockImplementation(async (arquivo: any) => xmlById.get(arquivo.id));
  mocks.parse.mockImplementation(async (buffer: Buffer) => parsedByContent.get(buffer.toString()));
  vi.mocked(readFileSync).mockImplementation(() => xmlById.get(777) as any);
  mocks.createXml.mockImplementation(async (tx: any, input: any) => { const id = options.nextFileId || (xmlById.has(888) ? 889 : 888); xmlById.set(id, input.xml); await tx.insert(arquivos).values({ id, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado", status: "processado", s3Key: "synthetic-new", s3Url: `cofre-xml-fabrica://3/${id}`, tamanho: input.xml.length, totalItens: 1, itensProcessados: 1 }); return id; });
  mocks.confirmXml.mockImplementation(async (tx: any, id: number, _: number, __: number, total: number) => { await tx.update(arquivos).set({ totalItens: total, itensProcessados: total }).where((await import("drizzle-orm")).eq(arquivos.id, id)); });
  const prepare = async (id = 777) => { const lote = await db.transaction((tx: any) => carregarIntegridadeSadt(tx, identity(id), { exigirEvidencia: false })); await db.transaction((tx: any) => gravarEvidenciaSadt(tx, lote)); return db.transaction((tx: any) => carregarIntegridadeSadt(tx, identity(id))); };
  const mutate = (table: any, fn: (rows: any[]) => void) => { fn(rows(state, table)); Object.assign(db, connection(state)); };
  const inputXml = (result: any = parsed(["SYN-G1"])) => { const xml = Buffer.from(`<synthetic-new-${hashSadt(result)}/>`); parsedByContent.set(xml.toString(), result); return { hospitalEstabelecimentoId: 3, convenioId: 55, nomeArquivo: "synthetic.xml", conteudoBase64: xml.toString("base64"), contaIdsEsperadasLimpeza: [] as number[] }; };
  return { db, prepare, mutate, options, state: () => state, rows: (table: any) => rows(state, table), inputXml, dml, rollback, commits };
}
const manualInput = (lote: any, extra: any = {}) => ({ ...identity(), contaIds: lote.contas.map((c: any) => c.id), revisaoEsperada: lote.revisao, metodoEnvioConvenio: "manual" as const, protocoloEnvio: "SYN-EXTERNAL-ACK", confirmarEnvioManual: true, ...extra });
const runRpa = (modo: "producao" | "simulacao" = "producao") => executarCicloEnvioXmlRpa({ modoExecucao: modo, estabelecimentosAutorizadosIds: [3], usuarioIdExecutor: 88, usuarioNomeExecutor: "Operador sintético" });
beforeEach(() => { vi.clearAllMocks(); mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]); mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined); mocks.convenio.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome: "IPASGO sintético", ativo: "sim", registroAns: "123456" })); mocks.validar.mockResolvedValue({ statusAuditoriaRegras: "conforme", totalDivergencias: 0, scoreRisco: 0, erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null }); mocks.adapter.mockResolvedValue({ estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK", mensagem: "sintético" }] }); });

const perfilCompleto = { cargoSetor: "Limpeza e faturamento sintéticos", setoresPermitidos: ["limpeza_prontuario", "faturamento"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };
const revisionInput = { hospitalEstabelecimentoId: 3, convenioId: 55, contaIds: [2] };
function proximaRemessa() {
  const result = parsed(["SYN-G2"]);
  result.procedimentos[0].numeroLote = "SYN-L2";
  result.procedimentos[0].dataExecucao = new Date("2026-12-12T12:00:00Z");
  result.rawData.mensagemTISS.prestadorParaOperadora.loteGuias.numeroLote = "SYN-L2";
  return result;
}
async function retirar(acao: "manter_limpeza_sem_lote" | "devolver_faturamento" = "manter_limpeza_sem_lote", options: any = {}, tratar = true) {
  const b = banco(undefined, { perfil: perfilCompleto, ...options });
  const origem = await b.prepare();
  const conciliado = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao });
  const input = { contaIds: [2], arquivoConciliadoId: 888, revisaoOrigemEsperada: origem.revisao, revisoesEsperadas: [{ id: 2, revisao: conciliado.guiasForaDoXml[0].revisaoEsperada }], acao };
  if (tratar) await caller().tratarGuiasRetiradasLoteSadt(input);
  return { b, origem, conciliado, input };
}
function snapshotRetirada(b: ReturnType<typeof banco>) { return b.rows(contasConvenioResumo).find(s => s.id === 1002); }
function contaRetirada(b: ReturnType<typeof banco>) { return b.rows(fabricaContas).find(c => c.id === 2); }

describe("PR216 — fake B1 mantém o satélite real na transação externa", () => {
  it("publica financeiro e satélite correlacionados por arquivo, hospital, convênio e sequência global", async () => {
    const b = banco(undefined, { perfil: perfilCompleto });
    const result = parsed(["SYN-N1", "SYN-N2"]);
    result.procedimentos.push(proc("SYN-N1"), proc("SYN-N2"));
    const res = await caller().importarXmlLimpoLoteSadt(b.inputXml(result));
    const financial = b.rows(faturamentoTiss);
    const satellite = b.rows(xmlItensAuditoriaTiss);
    const identityOf = (r: any) => [r.arquivoId, r.estabelecimentoId, r.convenioId, r.sequencialItem, r.codigoItem, r.numeroGuiaPrestador];
    expect(financial).toHaveLength(4);
    expect(satellite.map(identityOf)).toEqual(financial.map(identityOf));
    expect(satellite.map(r => [r.sequencialItem, r.numeroGuiaPrestador])).toEqual([[1, "SYN-N1"], [2, "SYN-N1"], [3, "SYN-N2"], [4, "SYN-N2"]]);
    expect(satellite.every(r => r.arquivoId === res.arquivoId && r.estabelecimentoId === 3 && r.convenioId === 55)).toBe(true);
    expect(b.db.transaction).toHaveBeenCalledOnce();
    expect(b.commits).toHaveBeenCalledOnce();
    expect(b.rollback).not.toHaveBeenCalled();
  });

  it.each(["falharSatelite", "falharDepoisSatelite"])("%s desfaz arquivo, financeiro, satélite, snapshots e contas inteiros", async kind => {
    const b = banco(undefined, { perfil: perfilCompleto, [kind]: true });
    b.mutate(xmlItensAuditoriaTiss, rows => rows.push({ id: 700, arquivoId: 777, estabelecimentoId: 3, convenioId: 55, sequencialItem: 1, codigoItem: "OLD" }));
    const before = structuredClone(b.state());
    await expect(caller().importarXmlLimpoLoteSadt(b.inputXml(parsed(["SYN-NEW"])))).rejects.toThrow(kind === "falharSatelite" ? "SYNTHETIC_SATELLITE_FAILURE" : "SYNTHETIC_AFTER_SATELLITE_FAILURE");
    expect(b.state()).toEqual(before);
    expect(b.dml.some(r => r.name === getTableName(faturamentoTiss) && r.kind === "insert")).toBe(true);
    expect(b.dml.some(r => r.name === getTableName(xmlItensAuditoriaTiss) && r.kind === "insert")).toBe(true);
    expect(b.db.transaction).toHaveBeenCalledOnce();
    expect(b.rollback).toHaveBeenCalledOnce();
    expect(b.commits).not.toHaveBeenCalled();
  });

  it("DELETE do fake materializa somente arquivo e hospital selecionados, e rollback restaura o removido", async () => {
    const { and, eq, inArray } = await import("drizzle-orm");
    const b = banco();
    const old = [{ id: 701, arquivoId: 888, estabelecimentoId: 3 }, { id: 702, arquivoId: 777, estabelecimentoId: 3 }, { id: 703, arquivoId: 888, estabelecimentoId: 9 }];
    b.mutate(xmlItensAuditoriaTiss, rows => rows.push(...old));
    const condition = and(eq(xmlItensAuditoriaTiss.arquivoId, 888), inArray(xmlItensAuditoriaTiss.estabelecimentoId, [3]));
    await expect(b.db.transaction(async (tx: any) => {
      await tx.delete(xmlItensAuditoriaTiss).where(condition);
      expect(await tx.select().from(xmlItensAuditoriaTiss)).toEqual([old[1], old[2]]);
      throw new Error("SYNTHETIC_ROLLBACK");
    })).rejects.toThrow("SYNTHETIC_ROLLBACK");
    expect(b.rows(xmlItensAuditoriaTiss)).toEqual(old);
    await b.db.transaction((tx: any) => tx.delete(xmlItensAuditoriaTiss).where(condition));
    expect(b.rows(xmlItensAuditoriaTiss)).toEqual([old[1], old[2]]);
  });
});

describe("B1 — retirada legítima, revisão autoritativa e próxima remessa completa", () => {
  it.each(["manter_limpeza_sem_lote", "devolver_faturamento"] as const)("%s: novo XML/lote/competência conserva ID e histórico, completa integridade e envio manual", async acao => {
    const { b, input } = await retirar(acao);
    const oldSnapshot = structuredClone(snapshotRetirada(b));
    const oldItems = structuredClone(b.rows(contasConvenioItens).filter(i => i.arquivoId === 777));
    const oldArquivo = structuredClone(b.rows(arquivos).find(a => a.id === 777));
    const oldConta1 = structuredClone(b.rows(fabricaContas).find(c => c.id === 1));
    expect(contaRetirada(b)).toMatchObject({ numeroLote: null, arquivoXmlFinalId: null, contaConvenioResumoId: 1002 });
    expect(oldSnapshot).toMatchObject({ numeroLote: "SYN-L1", arquivoHospitalId: 777 });
    b.dml.length = 0;
    // Conta sem XML novo não passa pelo manifesto integral nem pode ser protocolada no arquivo anterior.
    await expect(caller().enviarLoteSadtConvenio({ ...identity(888), contaIds: [1, 2], revisaoEsperada: "a".repeat(64), metodoEnvioConvenio: "manual", protocoloEnvio: "SYN-ACK", confirmarEnvioManual: true })).rejects.toBeDefined();
    expect(b.dml).toEqual([]);
    const expected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    expect(expected).toHaveLength(1);
    expect(expected[0].revisao).toMatch(/^[a-f0-9]{64}$/);
    expect(oldSnapshot.detalhesRisco).toMatchObject({ sadtRetirada: { versao: 1, tratamento: { status: "CHECKED", acao } } });
    expect(expected[0].revisao).not.toBe(revisaoContaSadt(contaRetirada(b), oldSnapshot));
    const nextInput = b.inputXml(proximaRemessa());
    await expect(caller().importarXmlLimpoLoteSadt(nextInput)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().importarXmlLimpoLoteSadt({ ...nextInput, contasAdicionaisEsperadas: [{ id: 2, revisao: revisaoContaSadt(contaRetirada(b), oldSnapshot) }] })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
    const res = await caller().importarXmlLimpoLoteSadt({ ...nextInput, contasAdicionaisEsperadas: expected });
    expect(res).toMatchObject({ sucesso: true, arquivoId: 889, numeroLote: "SYN-L2", totalGuiasXml: 1, qtdNovasCriadas: 0, contaIdsDoLoteLimpo: [2], totalItensLote: 1 });
    expect(b.rows(fabricaContas)).toHaveLength(2);
    const current = contaRetirada(b);
    expect(current).toMatchObject({ id: 2, numeroLote: "SYN-L2", arquivoXmlFinalId: 889, setorAtual: "limpeza_prontuario", statusSetor: "concluido" });
    expect(current.contaConvenioResumoId).not.toBe(1002);
    const active = b.rows(contasConvenioResumo).find(s => s.id === current.contaConvenioResumoId);
    expect(active).toMatchObject({ arquivoHospitalId: 889, numeroLote: "SYN-L2", competencia: "2026/12", detalhesRisco: { sadt: { membros: [{ id: 2, snapshotId: current.contaConvenioResumoId, numeroGuia: "SYN-G2", competencia: "2026/12" }] } } });
    expect(active.detalhesRisco.sadtRetirada).toBeUndefined();
    expect(snapshotRetirada(b)).toEqual(oldSnapshot);
    expect(b.rows(contasConvenioItens).filter(i => i.arquivoId === 777)).toEqual(oldItems);
    expect(b.rows(arquivos).find(a => a.id === 777)).toEqual(oldArquivo);
    expect(b.rows(fabricaContas).find(c => c.id === 1)).toEqual(oldConta1);
    const lote = await b.db.transaction((tx: any) => carregarIntegridadeSadt(tx, { ...identity(889), numeroLote: "SYN-L2" }, { exigirElegivel: true }));
    expect(lote.contas.map((c: any) => c.id)).toEqual([2]);
    expect(lote.snapshots[0].id).toBe(current.contaConvenioResumoId);
    expect(lote.manifesto.guias).toEqual([{ numeroGuia: "SYN-G2", competencia: "2026/12", qtdItens: 1 }]);
    b.dml.length = 0;
    await expect(caller().tratarGuiasRetiradasLoteSadt(input)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().importarXmlLimpoLoteSadt({ ...nextInput, contasAdicionaisEsperadas: expected })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
    const envio = await caller().enviarLoteSadtConvenio({ ...identity(889), numeroLote: "SYN-L2", contaIds: [2], revisaoEsperada: lote.revisao, metodoEnvioConvenio: "manual", protocoloEnvio: "SYN-NEW-EXTERNAL-ACK", confirmarEnvioManual: true });
    expect(envio.totalGuiasEnviadas).toBe(1);
    expect(contaRetirada(b).setorAtual).toBe("enviado_convenio");
    expect(b.rows(fabricaContas).find(c => c.id === 1)).toEqual(oldConta1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it.each(["provaAusente", "semTratamento", "provaAdulterada", "tratamentoAdulterado", "snapshotId", "snapshotHospital", "snapshotConvenio", "snapshotLote", "snapshotTotal", "itemCodigo", "itemValor", "arquivoOrigemOwner", "arquivoOrigemHash", "arquivoConciliadoOwner", "manifestoAusencia", "historicoAusente", "historicoAdulterado", "novaVersao", "homonima", "hospital", "convenio", "setor", "status", "tipo", "parcialLote", "parcialArquivo", "nullIndefinido"])("%s: revisão e import rejeitam antes de qualquer DML, mesmo com token atual direto", async kind => {
    const { b } = await retirar();
    if (kind === "provaAusente") b.mutate(contasConvenioResumo, ss => delete ss.find(s => s.id === 1002).detalhesRisco.sadtRetirada);
    if (kind === "semTratamento") b.mutate(contasConvenioResumo, ss => delete ss.find(s => s.id === 1002).detalhesRisco.sadtRetirada.tratamento);
    if (kind === "provaAdulterada") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).detalhesRisco.sadtRetirada.revisaoOrigem = "f".repeat(64));
    if (kind === "tratamentoAdulterado") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).detalhesRisco.sadtRetirada.tratamento.acao = "devolver_faturamento");
    if (kind === "snapshotId") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).contaConvenioResumoId = 1001);
    if (kind === "snapshotHospital") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).estabelecimentoId = 9);
    if (kind === "snapshotConvenio") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).convenioId = 99);
    if (kind === "snapshotLote") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).numeroLote = "SYN-OTHER");
    if (kind === "snapshotTotal") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).valorTotal = "11.00");
    if (kind === "itemCodigo") b.mutate(contasConvenioItens, ii => ii.find(i => i.numeroConta === "SYN-G2").codigoItem = "99999999");
    if (kind === "itemValor") b.mutate(contasConvenioItens, ii => ii.find(i => i.numeroConta === "SYN-G2").valorTotal = "11.00");
    if (kind === "arquivoOrigemOwner") b.mutate(arquivos, aa => aa.find(a => a.id === 777).estabelecimentoId = 9);
    if (kind === "arquivoOrigemHash") { const originalRead = mocks.readXml.getMockImplementation()!; mocks.readXml.mockImplementation(async (a: any) => a.id === 777 ? Buffer.from("SYN-ALTERED") : originalRead(a)); }
    if (kind === "arquivoConciliadoOwner") b.mutate(arquivos, aa => aa.find(a => a.id === 888).convenioId = 99);
    if (kind === "manifestoAusencia") { const originalParse = mocks.parse.getMockImplementation()!; const antigo = `<synthetic-new-${hashSadt(parsed(["SYN-G1"]))}/>`; mocks.parse.mockImplementation(async (xml: Buffer) => xml.toString() === antigo ? parsed(["SYN-G1", "SYN-G2"]) : originalParse(xml)); }
    if (kind === "historicoAusente") b.mutate(fabricaHistoricoFluxo, hh => hh.splice(0));
    if (kind === "historicoAdulterado") b.mutate(fabricaHistoricoFluxo, hh => hh.find(h => h.fabricaContaId === 2).setorDestino = "enviado_convenio");
    if (kind === "novaVersao") b.mutate(contasConvenioResumo, ss => ss.push({ ...structuredClone(ss.find(s => s.id === 1002)), id: 9999, arquivoHospitalId: 999, criadoEm: new Date("2026-11-18T10:00:00Z") }));
    if (kind === "homonima") b.mutate(fabricaContas, cs => cs.push({ ...structuredClone(cs.find(c => c.id === 2)), id: 9, setorAtual: "enviado_convenio" }));
    if (kind === "hospital") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).hospitalEstabelecimentoId = 9);
    if (kind === "convenio") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).convenioId = 99);
    if (kind === "setor") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).setorAtual = "faturamento");
    if (kind === "status") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).statusSetor = "em_andamento");
    if (kind === "tipo") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).tipoAtendimento = "internacao");
    if (kind === "parcialLote") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).numeroLote = "SYN-L1");
    if (kind === "parcialArquivo") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).arquivoXmlFinalId = 777);
    if (kind === "nullIndefinido") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).numeroLote = undefined);
    const nextInput = b.inputXml(proximaRemessa());
    b.dml.length = 0;
    await expect(caller().revisoesGuiasAdicionaisSadt(revisionInput)).rejects.toBeDefined();
    await expect(caller().importarXmlLimpoLoteSadt({ ...nextInput, contasAdicionaisEsperadas: [{ id: 2, revisao: revisaoContaSadt(contaRetirada(b), snapshotRetirada(b)) }] })).rejects.toBeDefined();
    expect(b.dml).toEqual([]);
  });

  it.each(["semID", "idDuplicado", "idExtra", "revisaoDuplicada", "queryIDsDuplicados", "revisaoAntiga", "loteAntigo", "xmlAntigo", "perfilSetor", "ownerNegado"])("%s: IDs/revisão/novo lote/autorização não têm bypass", async kind => {
    const { b } = await retirar("devolver_faturamento");
    const expected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    let input: any = { ...b.inputXml(proximaRemessa()), contasAdicionaisEsperadas: expected };
    if (kind === "semID") input.contasAdicionaisEsperadas = [];
    if (kind === "idDuplicado" || kind === "revisaoDuplicada") input.contasAdicionaisEsperadas = [expected[0], expected[0]];
    if (kind === "idExtra") input.contasAdicionaisEsperadas.push({ id: 9999, revisao: "a".repeat(64) });
    if (kind === "revisaoAntiga") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).updatedAt = new Date("2026-11-18T11:00:00Z"));
    if (kind === "loteAntigo") input = { ...b.inputXml(parsed(["SYN-G2"])), contasAdicionaisEsperadas: expected };
    if (kind === "xmlAntigo") { const bytes = Buffer.from("<synthetic-id-777/>"); input.conteudoBase64 = bytes.toString("base64"); }
    if (kind === "perfilSetor") b.options.perfil = { ...perfilCompleto, setoresPermitidos: ["limpeza_prontuario"] };
    if (kind === "ownerNegado") mocks.scope.exigirHospitalProprietario.mockRejectedValue(new Error("SYN_OWNER_DENIED"));
    b.dml.length = 0;
    if (kind === "queryIDsDuplicados") await expect(caller().revisoesGuiasAdicionaisSadt({ ...revisionInput, contaIds: [2, 2] })).rejects.toMatchObject({ code: "CONFLICT" });
    else if (kind === "perfilSetor") await expect(caller().revisoesGuiasAdicionaisSadt(revisionInput)).rejects.toMatchObject({ code: "FORBIDDEN" });
    else await expect(caller().importarXmlLimpoLoteSadt(input)).rejects.toBeDefined();
    expect(b.dml).toEqual([]);
  });

  it.each(["zeroTratamento", "metadataSemReadback", "contaSemReadback", "zeroGuia", "zeroHistory"])("%s: falha de tratamento desfaz conta/erros/histórico/marca inteira", async kind => {
    const options: any = { [kind]: kind === "zeroGuia" ? 2 : true };
    const { b, input } = await retirar("devolver_faturamento", options, false);
    const before = hashSadt(b.state());
    await expect(caller().tratarGuiasRetiradasLoteSadt(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(hashSadt(b.state())).toBe(before);
    expect(snapshotRetirada(b).detalhesRisco.sadtRetirada.tratamento).toBeUndefined();
    expect(contaRetirada(b).arquivoXmlFinalId).toBe(777);
    expect(b.rollback).toHaveBeenCalled();
  });

  it("prova de ausência sem tratamento não é convertida automaticamente em retirada válida", async () => {
    const { b } = await retirar("manter_limpeza_sem_lote", {}, false);
    b.mutate(fabricaContas, cs => Object.assign(cs.find(c => c.id === 2), { numeroLote: null, arquivoXmlFinalId: null, statusSetor: "fila" }));
    b.dml.length = 0;
    await expect(caller().revisoesGuiasAdicionaisSadt(revisionInput)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
    expect(snapshotRetirada(b).detalhesRisco.sadtRetirada.tratamento).toBeUndefined();
  });

  it("JSON string e metadados externos são preservados antes/depois do tratamento", async () => {
    const b = banco(undefined, { perfil: perfilCompleto });
    b.mutate(contasConvenioResumo, ss => ss.forEach(s => s.detalhesRisco = JSON.stringify({ motorExterno: { chave: "preservar" }, alerta: 7 })));
    const origem = await b.prepare();
    const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao });
    b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).detalhesRisco = JSON.stringify(ss.find(s => s.id === 1002).detalhesRisco));
    const current = snapshotRetirada(b);
    await caller().tratarGuiasRetiradasLoteSadt({ contaIds: [2], arquivoConciliadoId: 888, revisaoOrigemEsperada: origem.revisao, revisoesEsperadas: [{ id: 2, revisao: revisaoContaSadt(contaRetirada(b), current) }], acao: "manter_limpeza_sem_lote" });
    expect(snapshotRetirada(b).detalhesRisco).toMatchObject({ motorExterno: { chave: "preservar" }, alerta: 7, sadt: { versao: 1 }, sadtRetirada: { tratamento: { status: "CHECKED" } } });
    const expected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    expect(expected[0].id).toBe(2);
    expect(res.guiasForaDoXml[0].id).toBe(2);
  });
});

describe("B1 — interleavings determinísticos, CAS e versão canônica", () => {
  it.each(["conta", "snapshot", "prova", "arquivo", "itens"])("%s alterado após leitura da revisão: import recusa antes de qualquer DML", async kind => {
    const { b } = await retirar();
    const expected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    if (kind === "conta") b.mutate(fabricaContas, cs => cs.find(c => c.id === 2).updatedAt = new Date("2026-11-18T11:00:00Z"));
    if (kind === "snapshot") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).atualizadoEm = new Date("2026-11-18T11:00:00Z"));
    if (kind === "prova") b.mutate(contasConvenioResumo, ss => ss.find(s => s.id === 1002).detalhesRisco.sadtRetirada.tratamento.em = "2026-11-18T11:00:00Z");
    if (kind === "arquivo") b.mutate(arquivos, aa => aa.find(a => a.id === 777).updatedAt = new Date("2026-11-18T11:00:00Z"));
    if (kind === "itens") b.mutate(contasConvenioItens, ii => ii[0].atualizadoEm = new Date("2026-11-18T11:00:00Z"));
    b.dml.length = 0;
    await expect(caller().importarXmlLimpoLoteSadt({ ...b.inputXml(proximaRemessa()), contasAdicionaisEsperadas: expected })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
  });

  it.each(["conta", "snapshot"])("%s muda dentro do preflight após objeto materializado: readback recusa sem DML", async kind => {
    const { b } = await retirar();
    const expected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    let changed = false;
    b.options.afterSelect = (table: any, state: State, result: any[]) => {
      if (changed) return;
      if (kind === "conta" && table === fabricaContas && result.some(c => c.id === 2)) {
        changed = true; state[getTableName(fabricaContas)].find(c => c.id === 2).updatedAt = new Date("2026-11-18T11:00:00Z");
      }
      if (kind === "snapshot" && table === contasConvenioResumo && result.some(s => s.id === 1002)) {
        changed = true; state[getTableName(contasConvenioResumo)].find(s => s.id === 1002).atualizadoEm = new Date("2026-11-18T11:00:00Z");
      }
    };
    b.dml.length = 0;
    await expect(caller().importarXmlLimpoLoteSadt({ ...b.inputXml(proximaRemessa()), contasAdicionaisEsperadas: expected })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(changed).toBe(true);
    expect(b.dml).toEqual([]);
  });

  it.each(["zeroTratamento", "metadataSemReadback"])("%s na segunda guia desfaz o tratamento de todas, inclusive a primeira", async kind => {
    const b = banco([conta(1), conta(2), conta(3)], { perfil: perfilCompleto });
    const origem = await b.prepare();
    const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2, 3], revisaoOrigemEsperada: origem.revisao });
    const baseline = hashSadt(b.state());
    let processedReads = 0;
    b.options.afterSelect = (table: any, _: State, result: any[]) => {
      if (table === fabricaHistoricoFluxo && result.some(h => h.fabricaContaId === 3)) { processedReads++; b.options[kind] = true; }
    };
    await expect(caller().tratarGuiasRetiradasLoteSadt({ contaIds: [2, 3], arquivoConciliadoId: 888, revisaoOrigemEsperada: origem.revisao, revisoesEsperadas: res.guiasForaDoXml.map((g: any) => ({ id: g.id, revisao: g.revisaoEsperada })), acao: "devolver_faturamento" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(processedReads).toBeGreaterThan(0);
    expect(hashSadt(b.state())).toBe(baseline);
    expect(b.rows(fabricaContas).every(c => c.arquivoXmlFinalId !== null)).toBe(true);
    expect(b.rows(contasConvenioResumo).every(s => !s.detalhesRisco?.sadtRetirada?.tratamento)).toBe(true);
  });

  it("versão canônica nova só pode ser novamente vinculada com ID e token explícitos atuais", async () => {
    const { b } = await retirar();
    const oldExpected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    const xml = b.inputXml(proximaRemessa());
    await caller().importarXmlLimpoLoteSadt({ ...xml, contasAdicionaisEsperadas: oldExpected });
    b.dml.length = 0;
    await expect(caller().importarXmlLimpoLoteSadt({ ...xml, contasAdicionaisEsperadas: oldExpected })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(caller().importarXmlLimpoLoteSadt(xml)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
    const currentExpected = await caller().revisoesGuiasAdicionaisSadt(revisionInput);
    expect(currentExpected[0].revisao).not.toBe(oldExpected[0].revisao);
    const snapshotIdBefore = contaRetirada(b).contaConvenioResumoId;
    b.options.nextFileId = 890;
    const res = await caller().importarXmlLimpoLoteSadt({ ...xml, contasAdicionaisEsperadas: currentExpected });
    expect(res.contaIdsDoLoteLimpo).toEqual([2]);
    expect(res.qtdNovasCriadas).toBe(0);
    expect(contaRetirada(b).contaConvenioResumoId).not.toBe(snapshotIdBefore);
    expect(b.rows(contasConvenioResumo).some(s => s.id === snapshotIdBefore)).toBe(true);
    expect(b.rows(contasConvenioResumo).some(s => s.id === 1002)).toBe(true);
    expect(b.rows(fabricaContas)).toHaveLength(2);
  });
});

describe("B1 — contrato de SQL compilado, não homologação física", () => {
  it("helper real compila JSON CAS com encoder da coluna, Date e FOR UPDATE sem dupla serialização", async () => {
    const { drizzle } = await import("drizzle-orm/mysql2");
    const { atualizarMetadadosRetiradaSadtCas } = await import("./fabricaSadtIntegridade");
    const client = { query: () => { throw new Error("PROHIBITED_QUERY"); }, execute: () => { throw new Error("PROHIBITED_EXECUTE"); } };
    const real = drizzle(client as any);
    const oldMeta = { externo: { manter: true }, sadtRetirada: { versao: 1 } };
    const next = { ...oldMeta, sadtRetirada: { versao: 1, tratamento: { status: "CHECKED" } } };
    const snapshot: any = { id: 1002, estabelecimentoId: 3, convenioId: 55, arquivoHospitalId: 777, atualizadoEm: now, detalhesRisco: JSON.stringify(oldMeta) };
    const compiled: any[] = [];
    const db = {
      update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => { compiled.push(real.update(table).set(values).where(condition).toSQL()); return [{ affectedRows: 1 }]; } }) }),
      select: () => ({ from: (table: any) => ({ where: (condition: any) => ({ for: async (lock: any) => { compiled.push(real.select().from(table).where(condition).for(lock).toSQL()); return [{ ...snapshot, detalhesRisco: next }]; } }) }) }),
    };
    await atualizarMetadadosRetiradaSadtCas(db, snapshot, next);
    expect(compiled[0].sql).toContain("`contas_convenio_resumo`.`detalhesRisco` <=> ?");
    expect(compiled[0].params[0]).toBe(JSON.stringify(next));
    expect(compiled[0].params.at(-1)).toBe(JSON.stringify(oldMeta));
    expect(compiled[0].params).toContain("2026-11-18 08:00:00.000");
    expect(compiled[1].sql).toMatch(/for update$/);
    console.log("B1_SQL_CONTRACT", JSON.stringify(compiled));
  });
});

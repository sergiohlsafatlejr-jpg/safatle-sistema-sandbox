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
import { users, arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, faturamentoTiss, filaEnvioXmlPortal, credenciaisPortais, convenioEstabelecimentoPrestador, convenios, convenioCalendarioFechamento } from "../drizzle/schema";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { executarCicloEnvioXmlRpa } from "./rpa/rpaEnvioService";
import { carregarIntegridadeSadt, gravarEvidenciaSadt, codigoTabelaSadt, hashXmlSadt, hashSadt, manifestoXmlSadt, revisaoContaSadt } from "./fabricaSadtIntegridade";
const now = new Date("2026-11-18T08:00:00.000Z");
const user = { id: 88, role: "user", name: "Operador sintético", email: "synthetic@safatle.test" };
const caller = () => fabricaFaturamentoRouter.createCaller({ user, req: {}, res: {} } as any);
const dialect = new MySqlDialect();
const fieldMap: Record<string, string> = {};
for (const table of [arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, filaEnvioXmlPortal, credenciaisPortais, convenioEstabelecimentoPrestador, convenios, convenioCalendarioFechamento]) for (const [key, col] of Object.entries(table)) if (col && typeof col === "object" && "name" in col) fieldMap[String(col.name)] = key;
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
  // PR209 exige regra real no contexto transacional; getConvenioById não a substitui.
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
        expect(q.sql).toContain(" or ");
        expect(q.sql).toContain("is null");
        expect(q.params).toEqual([3]);
        if (options.failContext) throw new Error("SYNTHETIC_CONTEXT_FAILURE");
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
      select: () => ({ from: (table: any) => { let cond: any; let max = Infinity; const q: any = { where: (c: any) => { cond = c; return q; }, leftJoin: () => q, limit: (n: number) => { max = n; return q; }, for: (_: string) => q, then: (resolve: any, reject: any) => Promise.resolve().then(() => structuredClone(selecionar(st, table, cond).slice(0, max))).then(resolve, reject) }; return q; } }),
      delete: (table: any) => ({ where: async (condition: any) => {
        const found = rows(st, table).filter(r => matches(r, condition));
        dml.push({ name: getTableName(table), kind: "delete", ids: found.map(r => r.id) });
        st[getTableName(table)] = rows(st, table).filter(r => !found.includes(r));
        return [{ affectedRows: found.length }];
      } }),
      update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
        const found = rows(st, table).filter(r => matches(r, condition)); const name = getTableName(table); dml.push({ name, kind: "update", ids: found.map(r => r.id), values });
        if (table === contasConvenioResumo && values.detalhesRisco && options.zeroMetadata) return [{ affectedRows: 0 }];
        if (table === filaEnvioXmlPortal && values.statusEsteira === "AGUARDANDO_PORTAL" && options.zeroRecovery) return [{ affectedRows: 0 }];
        if (table === fabricaContas && found.some(r => r.id === options.falharGuia)) throw new Error("SYNTHETIC_FAILURE");
        if (table === fabricaContas && found.some(r => r.id === options.zeroGuia)) return [{ affectedRows: 0 }];
        if (table === fabricaContas && found.some(r => r.id === options.semHeader)) return [{}];
        if (table === filaEnvioXmlPortal && values.statusEsteira === "PROTOCOLADO" && options.zeroQueue) return [{ affectedRows: 0 }];
        found.forEach(r => Object.assign(r, values)); return [{ affectedRows: found.length }];
      } }) }),
      insert: (table: any) => ({ values: async (values: any) => { const list = Array.isArray(values) ? values : [values]; dml.push({ name: getTableName(table), kind: "insert", count: list.length });
        if (getTableName(table) === "xml_itens_auditoria_tiss" && options.falharSatelite) throw new Error("SATELLITE_INSERT_FAIL");
        if (table === fabricaHistoricoFluxo && options.zeroHistory) return [{ insertId: 0, affectedRows: 0 }];
        if (table === fabricaHistoricoFluxo && list.some(v => v.fabricaContaId === options.falharHistorico)) throw new Error("SYNTHETIC_HISTORY_FAILURE");
        let id = 0; for (const item of list) { id = ++seq; rows(st, table).push({ id, atualizadoEm: now, criadoEm: now, updatedAt: now, ...item }); } return [{ insertId: id, affectedRows: list.length }];
      } }),
    };
  }
  const db: any = { ...connection(state), transaction: vi.fn(async (fn: any) => { const pending = structuredClone(state); try { const res = await fn(connection(pending)); state = pending; Object.assign(db, connection(state)); commits(); return res; } catch (err) { rollback(); throw err; } }) };
  mocks.db.mockResolvedValue(db);
  mocks.readXml.mockImplementation(async (arquivo: any) => xmlById.get(arquivo.id));
  mocks.parse.mockImplementation(async (buffer: Buffer) => parsedByContent.get(buffer.toString()));
  vi.mocked(readFileSync).mockImplementation(() => xmlById.get(777) as any);
  mocks.createXml.mockImplementation(async (tx: any, input: any) => { const id = 888; xmlById.set(id, input.xml); await tx.insert(arquivos).values({ id, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado", status: "processado", s3Key: "synthetic-new", s3Url: "cofre-xml-fabrica://3/888", tamanho: input.xml.length, totalItens: 1, itensProcessados: 1 }); return id; });
  mocks.confirmXml.mockImplementation(async (tx: any, id: number, _: number, __: number, total: number) => { await tx.update(arquivos).set({ totalItens: total, itensProcessados: total }).where((await import("drizzle-orm")).eq(arquivos.id, id)); });
  const prepare = async (id = 777) => { const lote = await db.transaction((tx: any) => carregarIntegridadeSadt(tx, identity(id), { exigirEvidencia: false })); await db.transaction((tx: any) => gravarEvidenciaSadt(tx, lote)); return db.transaction((tx: any) => carregarIntegridadeSadt(tx, identity(id))); };
  const mutate = (table: any, fn: (rows: any[]) => void) => { fn(rows(state, table)); Object.assign(db, connection(state)); };
  const inputXml = (result: any = parsed(["SYN-G1"])) => { const xml = Buffer.from("<synthetic-new/>"); parsedByContent.set(xml.toString(), result); return { hospitalEstabelecimentoId: 3, convenioId: 55, nomeArquivo: "synthetic.xml", conteudoBase64: xml.toString("base64"), contaIdsEsperadasLimpeza: [] as number[] }; };
  return { db, prepare, mutate, state: () => state, rows: (table: any) => rows(state, table), inputXml, dml, rollback, commits };
}
const manualInput = (lote: any, extra: any = {}) => ({ ...identity(), contaIds: lote.contas.map((c: any) => c.id), revisaoEsperada: lote.revisao, metodoEnvioConvenio: "manual" as const, protocoloEnvio: "SYN-EXTERNAL-ACK", confirmarEnvioManual: true, ...extra });
const runRpa = (modo: "producao" | "simulacao" = "producao") => executarCicloEnvioXmlRpa({ modoExecucao: modo, estabelecimentosAutorizadosIds: [3], usuarioIdExecutor: 88, usuarioNomeExecutor: "Operador sintético" });
beforeEach(() => { vi.clearAllMocks(); mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]); mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined); mocks.convenio.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome: "IPASGO sintético", ativo: "sim", registroAns: "123456" })); mocks.validar.mockResolvedValue({ statusAuditoriaRegras: "conforme", totalDivergencias: 0, scoreRisco: 0, erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null }); mocks.adapter.mockResolvedValue({ estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK", mensagem: "sintético" }] }); });

describe("SADT corretivas D — produto real / SQLflow mock adversarial", () => {
  it.each(["rpa_portal", "webservice_tiss"])("D1 recusa método %s antes de DML/adapters", async metodo => { const b = banco(); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote, { metodoEnvioConvenio: metodo }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]); expect(mocks.adapter).not.toHaveBeenCalled(); });
  it.each([{ protocoloEnvio: "" }, { confirmarEnvioManual: false }, { protocoloEnvio: "PROT-SADT-3-SYN-L1" }])("D1 exige protocolo externo e declaração explícita %j", async extra => { const b = banco(); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote, extra))).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(b.dml).toEqual([]); });
  it("D1/D2 positivo confirma manual composição completa sem transmissão", async () => { const b = banco(); const lote = await b.prepare(); const res = await caller().enviarLoteSadtConvenio(manualInput(lote)); expect(res.totalGuiasEnviadas).toBe(2); expect(b.rows(fabricaContas).every(c => c.setorAtual === "enviado_convenio")).toBe(true); expect(mocks.adapter).not.toHaveBeenCalled(); });
  it.each(["status", "owner", "cofre", "missing", "size"])("D2 arquivo %s inválido não publica", async kind => { const b = banco(); const lote = await b.prepare(); b.mutate(arquivos, a => { if (kind === "missing") a.splice(0, 1); else if (kind === "status") a[0].status = "pendente"; else if (kind === "owner") a[0].estabelecimentoId = 9; else if (kind === "cofre") a[0].s3Url = "https://synthetic.invalid"; else a[0].tamanho++; }); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]); });
  it.each(["snapshot", "competencia", "type", "setor", "status", "itens", "manifest", "revision"])("D2 composição/revisão %s inválida não publica", async kind => { const b = banco(); const lote = await b.prepare(); if (kind === "snapshot") b.mutate(fabricaContas, a => a[0].contaConvenioResumoId = null); if (kind === "competencia") b.mutate(contasConvenioResumo, a => a[0].competencia = "2026/10"); if (kind === "type") b.mutate(fabricaContas, a => a[0].tipoAtendimento = "internacao"); if (kind === "setor") b.mutate(fabricaContas, a => a[1].setorAtual = "faturamento"); if (kind === "status") b.mutate(fabricaContas, a => { a[0].statusSetor = "fila"; a[0].statusAuditoriaRegras = "pendente"; }); if (kind === "itens") b.mutate(contasConvenioItens, a => a.pop()); if (kind === "manifest") b.mutate(contasConvenioResumo, a => a[0].detalhesRisco.sadt.membros[0].id = 9999); if (kind === "revision") b.mutate(fabricaContas, a => a[0].updatedAt = new Date("2026-11-18T09:00:00Z")); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toBeDefined(); expect(b.dml).toEqual([]); expect(b.rows(fabricaContas).every(c => c.setorAtual !== "enviado_convenio")).toBe(true); });
  it("D8 justificativa não zera conta-only nem snapshots/itens divergentes", async () => { const b = banco([conta(1, { statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1, statusSetor: "em_andamento" })]); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote, { permitirComDivergenciaRegra: true, justificativaDivergencia: "Sintético" }))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]); expect(b.rows(contasConvenioResumo)[0].totalDivergencias).toBe(1); expect(b.rows(fabricaContas)[0].totalDivergenciasRegras).toBe(1); });
  it.each(["internacao", "setor_sem_owner", "homonimo"])("D3/D4 upload não sequestra %s", async kind => { const cs = kind === "homonimo" ? [conta(1), conta(2, { numeroGuia: "SYN-G1", arquivoXmlFinalId: 999 })] : [conta(1, kind === "internacao" ? { tipoAtendimento: "internacao", setorAtual: "faturamento" } : { setorAtual: "auditoria_externa" })]; const b = banco(cs); const input = b.inputXml(); await expect(caller().importarXmlLimpoLoteSadt(input)).rejects.toMatchObject({ code: "CONFLICT" }); expect(mocks.createXml).not.toHaveBeenCalled(); expect(b.rows(fabricaContas)[0].arquivoXmlFinalId).toBe(777); });
  it("PR216 falha satélite da limpeza SADT desfaz versão financeira e mantém origem", async () => {
    const b = banco([], { falharSatelite: true }), before = hashSadt(b.state());
    await expect(caller().importarXmlLimpoLoteSadt(b.inputXml())).rejects.toThrow("SATELLITE_INSERT_FAIL");
    expect(b.dml.some(d => d.name === "faturamento_tiss" && d.kind === "insert")).toBe(true);
    expect(hashSadt(b.state())).toBe(before); expect(b.rollback).toHaveBeenCalledOnce(); expect(b.commits).not.toHaveBeenCalled();
    expect(mocks.confirmXml).not.toHaveBeenCalled();
  });
  it("D4 arquivo origem e IDs completos vencem homônimo sem maior-ID", async () => { const b = banco([conta(1), conta(9, { numeroGuia: "SYN-G1", arquivoXmlFinalId: 999 })]); const origem = await b.prepare(); const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1], revisaoOrigemEsperada: origem.revisao }); expect(res.contaIdsDoLoteLimpo).toEqual([1]); expect(b.rows(fabricaContas).find(c => c.id === 9).arquivoXmlFinalId).toBe(999); });
  it.each([{ ids: [1, 9999] }, { ids: [1] }, { ids: [] }])("D5 expected IDs incompletos/obsoletos %j impedem DML", async ({ ids }) => { const b = banco(); const origem = await b.prepare(); const input = b.inputXml(); b.dml.length = 0; await expect(caller().importarXmlLimpoLoteSadt({ ...input, numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: ids, revisaoOrigemEsperada: origem.revisao })).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]); });
  it.each(["mixed-lot", "raw-hidden-lot", "mixed-ANS", "raw-hidden-ANS", "manual-lot", "not-SADT", "empty-guide", "missing-identity"])("D6/D7 preflight %s rejeita todos antes de persistir", async kind => { const b = banco([]); const r: any = parsed(["SYN-G1", "SYN-G2"]); if (kind === "mixed-lot") r.procedimentos[1].numeroLote = "SYN-L2"; if (kind === "raw-hidden-lot") r.rawData.hidden = { numeroLote: "SYN-L2" }; if (kind === "mixed-ANS") r.procedimentos[1].registroANS = "654321"; if (kind === "raw-hidden-ANS") r.rawData.hidden = { registroANS: "654321" }; if (kind === "not-SADT") r.rawData = { guiaResumoInternacao: {} }; if (kind === "empty-guide") r.guias = [{ guiaNumero: "SYN-G1", itensSemCodigo: 1 }]; if (kind === "missing-identity") delete r.procedimentos[1].guiaNumero; await expect(caller().importarXmlLimpoLoteSadt({ ...b.inputXml(r), ...(kind === "manual-lot" ? { numeroLoteManual: "SYN-L2" } : {}) })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(mocks.createXml).not.toHaveBeenCalled(); expect(b.dml).toEqual([]); });
  it("codigoTabela extrai campo existente tipado sem p.codigoTabela", async () => { expect(codigoTabelaSadt(proc("SYN-G1", { dadosExtras: { procedimento: { codigoTabela: { _: "20" } } } }))).toBe("20"); expect(codigoTabelaSadt(proc("SYN-G1", { dadosExtras: { codigoTabela: "19" } }))).toBe("19"); });
  it("C1 expected envio incompleto rejeita mesmo com XML válido", async () => { const b = banco(); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote, { contaIds: [1] }))).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]); });
  it.each(["zero", "header", "historico"])("C2 rollback publicação manual %s", async kind => { const b = banco(undefined, kind === "zero" ? { zeroGuia: 2 } : kind === "header" ? { semHeader: 2 } : { falharHistorico: 2 }); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toBeDefined(); expect(b.dml.filter(d => d.name === "fabrica_contas").map(d => d.ids)).toEqual([[1], [2]]); expect(b.dml.filter(d => d.name === "fabrica_historico_fluxo")).toHaveLength(kind === "historico" ? 2 : 1); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(0); expect(b.rollback).toHaveBeenCalled(); });
  it("C4/C5 ownership negado não confirma", async () => { const b = banco(); const lote = await b.prepare(); mocks.scope.exigirHospitalProprietario.mockRejectedValue(new Error("SYN_OWNER_DENIED")); await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toThrow("SYN_OWNER_DENIED"); expect(b.rows(fabricaContas)[0].setorAtual).toBe("limpeza_prontuario"); });
  it("D9 retirada arbitrária sem conciliação persistida é recusada", async () => { const b = banco(); await b.prepare(); await expect(caller().tratarGuiasRetiradasLoteSadt({ contaIds: [2], arquivoConciliadoId: 777, revisaoOrigemEsperada: "a".repeat(64), revisoesEsperadas: [{ id: 2, revisao: "b".repeat(64) }], acao: "manter_limpeza_sem_lote" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.rows(fabricaContas)[1].arquivoXmlFinalId).toBe(777); });
  it("D5/D9 duas DML metadata + retirada atual válida e replay obsoleto rejeitado", async () => { const b = banco(); const origem = await b.prepare(); b.dml.length = 0; const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao }); expect(res.guiasForaDoXml.map(g => g.id)).toEqual([2]); expect(b.dml.filter(d => d.name === "contas_convenio_resumo" && d.kind === "update" && d.values.detalhesRisco)).toHaveLength(2); const input = { contaIds: [2], arquivoConciliadoId: 888, revisaoOrigemEsperada: origem.revisao, revisoesEsperadas: [{ id: 2, revisao: res.guiasForaDoXml[0].revisaoEsperada }], acao: "manter_limpeza_sem_lote" as const }; await caller().tratarGuiasRetiradasLoteSadt(input); expect(b.rows(fabricaContas)[1].arquivoXmlFinalId).toBeNull(); await expect(caller().tratarGuiasRetiradasLoteSadt(input)).rejects.toMatchObject({ code: "CONFLICT" }); });
  it("D9 resultado antigo não desvincula guia novamente incluída", async () => { const b = banco(); const origem = await b.prepare(); const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao }); b.mutate(fabricaContas, cs => { cs[1].arquivoXmlFinalId = 888; cs[1].updatedAt = new Date("2026-11-18T10:00:00Z"); }); await expect(caller().tratarGuiasRetiradasLoteSadt({ contaIds: [2], arquivoConciliadoId: 888, revisaoOrigemEsperada: origem.revisao, revisoesEsperadas: [{ id: 2, revisao: res.guiasForaDoXml[0].revisaoEsperada }], acao: "manter_limpeza_sem_lote" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.rows(fabricaContas)[1].arquivoXmlFinalId).toBe(888); });
  it("metadata rollback após falha na última DML mantém arquivo/revisão origem", async () => { const b = banco(); const origem = await b.prepare(); const baseline = hashSadt(b.state()); mocks.validar.mockResolvedValueOnce({ statusAuditoriaRegras: "conforme", totalDivergencias: 1, erros: [], divergenciasPadrao: [] }); await expect(caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao })).rejects.toBeDefined(); expect(hashSadt(b.state())).toBe(baseline); expect(b.rollback).toHaveBeenCalled(); });
});

describe("SADT — limites adversariais adicionais", () => {
  it.each(["codigo", "valor", "snapshotTotal", "divJSON"])("D2 rejeita conteúdo adulterado %s sem DML", async kind => {
    const b = banco(); const lote = await b.prepare();
    if (kind === "codigo") b.mutate(contasConvenioItens, a => a[0].codigoItem = "99999999");
    if (kind === "valor") b.mutate(contasConvenioItens, a => a[0].valorTotal = "11.00");
    if (kind === "snapshotTotal") b.mutate(contasConvenioResumo, a => a[0].valorTotal = "11.00");
    if (kind === "divJSON") b.mutate(contasConvenioItens, a => a[0].divergencias = { alerta: "sintético" });
    b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toBeDefined(); expect(b.dml).toEqual([]);
  });
  it.each(["missing", "conflict"])("D6 prestador contextual %s sem hospital hardcoded", async kind => {
    const b = banco([]); b.mutate(convenioEstabelecimentoPrestador, a => { if (kind === "missing") a.splice(0); else a[0].codigoPrestador = "SYN-OTHER"; });
    await expect(caller().importarXmlLimpoLoteSadt(b.inputXml())).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(mocks.createXml).not.toHaveBeenCalled();
  });
  it("D5 revision origem obsoleta bloqueia arquivo antes de criar", async () => {
    const b = banco(); const origem = await b.prepare(); b.mutate(contasConvenioResumo, a => a[0].atualizadoEm = new Date("2026-11-18T10:00:00Z")); b.dml.length = 0;
    await expect(caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), numeroLoteOrigem: "SYN-L1", arquivoXmlFinalIdOrigem: 777, contaIdsEsperadasLimpeza: [1, 2], revisaoOrigemEsperada: origem.revisao })).rejects.toMatchObject({ code: "CONFLICT" }); expect(mocks.createXml).not.toHaveBeenCalled(); expect(b.dml).toEqual([]);
  });
  it("D3 positivo puxa SADT de setor anterior com IDs/revisão e perfil autorizados", async () => {
    const b = banco([conta(1, { setorAtual: "auditoria_externa" })], { perfil: { cargoSetor: "Limpeza/auditoria", setoresPermitidos: ["limpeza_prontuario", "auditoria_externa"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false } });
    const expected = await caller().revisoesGuiasAdicionaisSadt({ hospitalEstabelecimentoId: 3, convenioId: 55, contaIds: [1] });
    const res = await caller().importarXmlLimpoLoteSadt({ ...b.inputXml(), contasAdicionaisEsperadas: expected }); expect(res.qtdPuxadasSetorAnterior).toBe(1); expect(b.rows(fabricaContas)[0].setorAtual).toBe("limpeza_prontuario");
  });
  it("D3 IDs explícitos não ampliam perfil do setor de origem", async () => {
    const b = banco([conta(1, { setorAtual: "auditoria_externa" })]);
    await expect(caller().revisoesGuiasAdicionaisSadt({ hospitalEstabelecimentoId: 3, convenioId: 55, contaIds: [1] })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(mocks.createXml).not.toHaveBeenCalled();
  });
  it("histórico manual affectedRows zero desfaz todas as guias", async () => { const b = banco(undefined, { zeroHistory: true }); const lote = await b.prepare(); b.dml.length = 0; await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml.map(d => d.name)).toEqual(["fabrica_contas", "fabrica_historico_fluxo"]); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); expect(b.rows(fabricaHistoricoFluxo)).toEqual([]); expect(b.rollback).toHaveBeenCalled(); });
  it.each(["falha", "ausente", "outro_hospital", "calendario_owner"])("PR209 contexto %s impede confirmação antes de CAS/histórico", async kind => {
    const b = banco(undefined, { failContext: kind === "falha" }); const lote = await b.prepare();
    if (kind === "ausente") b.mutate(convenios, r => r.splice(0));
    if (kind === "outro_hospital") b.mutate(convenios, r => r[0].estabelecimentoId = 9);
    if (kind === "calendario_owner") b.mutate(convenioCalendarioFechamento, r => r.push({ convenioId: 55, estabelecimentoId: 9, competencia: "2026-11", dataFechamento: "2026-11-20" }));
    const baseline = hashSadt(b.state()); b.dml.length = 0;
    await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toThrow(kind === "falha" ? "SYNTHETIC_CONTEXT_FAILURE" : kind === "calendario_owner" ? "Calendário inconsistente" : "Regra do convênio indisponível");
    expect(b.dml).toEqual([]); expect(hashSadt(b.state())).toBe(baseline); expect(b.rollback).toHaveBeenCalled(); expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it("R4 histórico ACK affectedRows zero não declara sucesso", async () => { const b = banco(undefined, { zeroHistory: true }); await b.prepare(); const res = await runRpa(); expect(res.protocolados).toBe(0); expect(res.erros).toBe(1); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); expect(b.rows(filaEnvioXmlPortal)[0].statusEsteira).toBe("AGUARDANDO_PORTAL"); });
  it("R4 identidade da fila mudou no ACK, recuperação local sem sucesso falso", async () => {
    const b = banco(); await b.prepare(); mocks.adapter.mockImplementationOnce(async () => { b.mutate(filaEnvioXmlPortal, a => a[0].hashXml = "d".repeat(64)); return { estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK" }] }; });
    const res = await runRpa(); expect(res.protocolados).toBe(0); expect(res.erros).toBe(1); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true);
  });
  it("metadata affectedRows zero faz rollback de arquivo, snapshots e contas", async () => {
    const b = banco([], { zeroMetadata: true }); const baseline = hashSadt(b.state());
    await expect(caller().importarXmlLimpoLoteSadt(b.inputXml())).rejects.toMatchObject({ code: "CONFLICT" }); expect(hashSadt(b.state())).toBe(baseline); expect(b.rollback).toHaveBeenCalled();
  });
  it("ACK local e recuperação não persistida retorna incerteza explícita sem reenvio", async () => {
    const b = banco(undefined, { zeroGuia: 2, zeroRecovery: true }); await b.prepare(); const res = await runRpa();
    expect(res.protocolados).toBe(0); expect(res.erros).toBe(1); expect(res.detalhesGrupos[0].resultados[0].recuperacaoLocalPersistida).toBe(false); expect(b.rows(filaEnvioXmlPortal)[0].statusEsteira).toBe("PROCESSANDO_ROBO"); await runRpa(); expect(mocks.adapter).toHaveBeenCalledTimes(1);
  });
  it("parser real mantém codigoTabela em dadosExtras (zero delta global)", async () => {
    const { parseXML } = await vi.importActual<typeof import("./parsers")>("./parsers");
    const parsed = await parseXML(`<mensagemTISS><prestadorParaOperadora><loteGuias><numeroLote>SYN-L1</numeroLote><guiasTISS><guiaSP-SADT><cabecalhoGuia><numeroGuiaPrestador>SYN-G1</numeroGuiaPrestador></cabecalhoGuia><procedimentosExecutados><procedimentoExecutado><dataExecucao>2026-11-12</dataExecucao><procedimento><codigoTabela>20</codigoTabela><codigoProcedimento>00000001</codigoProcedimento></procedimento><quantidadeExecutada>1</quantidadeExecutada><valorUnitario>10</valorUnitario><valorTotal>10</valorTotal></procedimentoExecutado></procedimentosExecutados></guiaSP-SADT></guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
    expect(parsed.success).toBe(true); expect(parsed.procedimentos).toHaveLength(1); expect(codigoTabelaSadt(parsed.procedimentos[0])).toBe("20");
  });
});

describe("SADT corretivas R — ACK simulado nunca é produção real", () => {
  it("R1 somente mesmo arquivo/manifesto avança; retirada e outro arquivo ficam", async () => { const b = banco([conta(1), conta(2), conta(3, { arquivoXmlFinalId: 100 })]); await b.prepare(); const res = await runRpa(); expect(res.protocolados).toBe(1); expect(b.rows(fabricaContas).filter(c => c.setorAtual === "enviado_convenio").map(c => c.id)).toEqual([1, 2]); expect(b.rows(filaEnvioXmlPortal)[0].statusEsteira).toBe("PROTOCOLADO"); expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(2); });
  it("R1 fila legada sem arquivoId aceita só hash/manifesto exato do arquivo real da mãe", async () => { const b = banco(); await b.prepare(); b.mutate(filaEnvioXmlPortal, a => a[0].arquivoId = null); const res = await runRpa(); expect(res.protocolados).toBe(1); expect(b.rows(fabricaContas).every(c => c.setorAtual === "enviado_convenio")).toBe(true); });
  it("R2 mãe internação nunca replica irmã SADT", async () => { const b = banco([conta(1, { tipoAtendimento: "internacao" }), conta(2)]); const res = await runRpa(); expect(res.protocolados).toBe(1); expect(b.rows(fabricaContas)[1].setorAtual).toBe("limpeza_prontuario"); });
  it.each(["hospital", "convenio", "missing"])("R3 mãe %s inválida não chega ao adapter", async kind => { const b = banco(); if (kind === "missing") b.mutate(fabricaContas, a => a.shift()); else b.mutate(fabricaContas, a => a[0][kind === "hospital" ? "hospitalEstabelecimentoId" : "convenioId"] = 99); const res = await runRpa(); expect(res.protocolados).toBe(0); expect(mocks.adapter).not.toHaveBeenCalled(); expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(0); });
  it.each(["arquivo", "manifest", "hash", "snapshot"])("R1 pré-envio %s inválido bloqueia antes de adapter", async kind => { const b = banco(); await b.prepare(); if (kind === "arquivo") b.mutate(filaEnvioXmlPortal, a => a[0].arquivoId = 999); if (kind === "manifest") b.mutate(filaEnvioXmlPortal, a => a[0].resumoGuiasJson.pop()); if (kind === "hash") b.mutate(filaEnvioXmlPortal, a => a[0].hashXml = "c".repeat(64)); if (kind === "snapshot") b.mutate(contasConvenioResumo, a => a[0].statusAnalise = "pendente"); const res = await runRpa(); expect(res.protocolados).toBe(0); expect(mocks.adapter).not.toHaveBeenCalled(); });
  it.each(["guia", "zero", "historico", "queue"])("R4 ACK + falha %s faz rollback integral e recuperação SEM retransmissão", async kind => { const b = banco(undefined, kind === "guia" ? { falharGuia: 2 } : kind === "zero" ? { zeroGuia: 2 } : kind === "historico" ? { falharHistorico: 2 } : { zeroQueue: true }); await b.prepare(); const res = await runRpa(); expect(res.protocolados).toBe(0); expect(res.erros).toBe(1); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(0); expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({ statusEsteira: "AGUARDANDO_PORTAL", protocoloRetorno: "SYN-EXTERNAL-ACK" }); expect(res.detalhesGrupos[0].resultados[0].mensagem).toContain("NÃO reenviar"); await runRpa(); expect(mocks.adapter).toHaveBeenCalledTimes(1); });
  it("R4 revisão mudou durante ACK: recuperação local, nenhuma irmã avança", async () => { const b = banco(); await b.prepare(); mocks.adapter.mockImplementationOnce(async () => { b.mutate(fabricaContas, a => a[0].updatedAt = new Date("2026-11-18T10:00:00Z")); return { estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK" }] }; }); const res = await runRpa(); expect(res.protocolados).toBe(0); expect(b.rows(filaEnvioXmlPortal)[0].statusEsteira).toBe("AGUARDANDO_PORTAL"); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); });
  it("R5 simulação não avança mesmo com protocolo retornado pelo mock", async () => { const b = banco(); await b.prepare(); const res = await runRpa("simulacao"); expect(res.protocolados).toBe(0); expect(b.rows(fabricaContas).every(c => c.setorAtual === "limpeza_prontuario")).toBe(true); expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(0); expect(b.rows(filaEnvioXmlPortal)[0].protocoloRetorno).toBeNull(); });
});

describe("PR228 — invariante externa canônica também nas rotas irmãs SADT", () => {
  it.each(["800.00", "800.01"])("XML limpo %s cria revisão sem herdar envio; >800 retém externa", async valor => {
    const b = banco([]);
    mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, nome: "FUNDO SEM MARCA", ativo: "sim", registroAns: "417548" });
    const r = parsed(["SYN-G1"], { registrosANS: ["417548"], procedimentos: [proc("SYN-G1", { registroANS: "417548", valorTotal: Number(valor), valorUnitario: Number(valor) })] });
    const res = await caller().importarXmlLimpoLoteSadt(b.inputXml(r));
    expect(b.rows(fabricaContas)[0]).toMatchObject({ setorAtual: valor === "800.01" ? "auditoria_externa" : "limpeza_prontuario", statusSetor: valor === "800.01" ? "fila" : "concluido", valorFaturadoFinal: valor, auditorExternoNome: null, protocoloEnvioConvenio: null, dataEnvioConvenio: null, metodoEnvioConvenio: null });
    expect(res.valorTotalLote).toBe(Number(valor));
    expect(b.rows(fabricaHistoricoFluxo).some(h => h.acao === "enviado_convenio")).toBe(false);
  });
  it("envio manual SADT >800 não usa entrada histórica como aprovação, falha antes de DML", async () => {
    const b = banco([conta(1)]);
    mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, nome: "FUNDO SEM MARCA", ativo: "sim", registroAns: "417548" });
    b.mutate(fabricaContas, rows => { rows[0].valorFaturadoFinal = "900.00"; rows[0].valorFaturadoInicial = "900.00"; });
    b.mutate(contasConvenioResumo, rows => rows[0].valorTotal = "900.00");
    b.mutate(contasConvenioItens, rows => { rows[0].valorTotal = "900.00"; rows[0].valorUnitario = "900.00"; });
    mocks.parse.mockResolvedValue(parsed(["SYN-G1"], { registrosANS: ["417548"], procedimentos: [proc("SYN-G1", { registroANS: "417548", valorTotal: 900, valorUnitario: 900 })] }));
    const lote = await b.prepare();
    b.mutate(fabricaHistoricoFluxo, rows => rows.push({ id: 9, fabricaContaId: 1, hospitalEstabelecimentoId: 3, setorDestino: "auditoria_externa", acao: "xml_importado" }));
    b.dml.length = 0;
    await expect(caller().enviarLoteSadtConvenio(manualInput(lote))).rejects.toThrow(/Auditoria Externa/);
    expect(b.dml).toEqual([]); expect(b.rows(fabricaContas)[0].setorAtual).toBe("limpeza_prontuario"); expect(mocks.adapter).not.toHaveBeenCalled();
  });
});

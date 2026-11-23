import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { ACAO_APROVACAO_EXTERNA, evidenciaAprovacaoExterna, revisaoDocumentalExterna } from "../fabricaAuditoriaExternaAmbulatorial";
const mocks = vi.hoisted(() => ({ db: vi.fn(), convenio: vi.fn(), parse: vi.fn(), readXml: vi.fn(), createXml: vi.fn(), confirmXml: vi.fn(), validar: vi.fn(), adapter: vi.fn(), log: vi.fn(), permission: vi.fn(), scope: { exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(), resolverHospitaisAutorizados: vi.fn(), autorizarLoteHospitalar: vi.fn() } }));
vi.mock("../db", async original => ({ ...(await original<any>()), getDb: mocks.db, getConvenioById: mocks.convenio, verificarPermissaoEstabelecimento: mocks.permission }));
vi.mock("../hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("../parsers", () => ({ parseXML: mocks.parse }));
vi.mock("../fabricaXmlSeguro", () => ({ decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"), lerXmlFabricaProtegido: mocks.readXml, criarArquivoXmlFabricaProtegido: mocks.createXml, confirmarArquivoXmlFabrica: mocks.confirmXml }));
vi.mock("../services/esteiraAmbulatorialService", () => ({ carregarContextoRegrasConvenioAmbulatorial: vi.fn(async () => ({})), validarGuiaAmbulatorial: mocks.validar }));
vi.mock("../faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1 })) }));
vi.mock("../_core/logger", () => ({ logger: { warn: mocks.log, error: mocks.log, info: mocks.log } }));
vi.mock("node:fs", async original => ({ ...(await original<any>()), readFileSync: vi.fn() }));
vi.mock("./cofreCredenciais", () => ({ obterSenhaParaRobo: () => "SYNTHETIC-NOT-SECRET", validarUrlPortalConvenio: () => "https://synthetic.invalid", validarCaminhoContidoXmlRpa: (_: string, p: string) => p }));
vi.mock("./RoboBase", () => ({ RoboBase: class {} }));
vi.mock("./robos/RoboUnimed", () => ({ RoboUnimed: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./robos/RoboIpasgo", () => ({ RoboIpasgo: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./robos/RoboCassi", () => ({ RoboCassi: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./robos/RoboSaudeCaixa", () => ({ RoboSaudeCaixa: class { enviarLotesXml = mocks.adapter; } }));
import { users, arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, faturamentoTiss, filaEnvioXmlPortal, credenciaisPortais, convenioEstabelecimentoPrestador, convenios, convenioCalendarioFechamento } from "../../drizzle/schema";
import { fabricaFaturamentoRouter } from "../routers/fabricaFaturamentoRouter";
import { executarCicloEnvioXmlRpa } from "./rpaEnvioService";
import { carregarIntegridadeSadt, gravarEvidenciaSadt, codigoTabelaSadt, hashXmlSadt, hashSadt, manifestoXmlSadt, revisaoContaSadt } from "../fabricaSadtIntegridade";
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
  return { db, prepare, mutate, options, state: () => state, rows: (table: any) => rows(state, table), inputXml, dml, rollback, commits };
}
const manualInput = (lote: any, extra: any = {}) => ({ ...identity(), contaIds: lote.contas.map((c: any) => c.id), revisaoEsperada: lote.revisao, metodoEnvioConvenio: "manual" as const, protocoloEnvio: "SYN-EXTERNAL-ACK", confirmarEnvioManual: true, ...extra });
const runRpa = (modo: "producao" | "simulacao" = "producao") => executarCicloEnvioXmlRpa({ modoExecucao: modo, estabelecimentosAutorizadosIds: [3], usuarioIdExecutor: 88, usuarioNomeExecutor: "Operador sintético" });
beforeEach(() => { vi.clearAllMocks(); mocks.permission.mockResolvedValue(true); mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]); mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined); mocks.convenio.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome: "IPASGO sintético", ativo: "sim", registroAns: "123456" })); mocks.validar.mockResolvedValue({ statusAuditoriaRegras: "conforme", totalDivergencias: 0, scoreRisco: 0, erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null }); mocks.adapter.mockResolvedValue({ estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK", mensagem: "sintético" }] }); });

async function prepararIpasgo(aprovada = false) {
  const b = banco([conta(1, { valorFaturadoFinal: "900.00", valorFaturadoInicial: "900.00", auditorExternoNome: "Maria Auditora Individual" })]);
  mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, registroAns: "417548", nome: "FUNDO SEM MARCA" });
  b.mutate(contasConvenioResumo, rows => rows[0].valorTotal = "900.00");
  b.mutate(contasConvenioItens, rows => { rows[0].valorTotal = "900.00"; rows[0].valorUnitario = "900.00"; });
  mocks.parse.mockResolvedValue(parsed(["SYN-G1"], { registrosANS: ["417548"], procedimentos: [proc("SYN-G1", { registroANS: "417548", valorTotal: 900, valorUnitario: 900 })] }));
  await b.prepare();
  if (aprovada) {
    const c = b.rows(fabricaContas)[0];
    const doc = await b.db.transaction((tx: any) => revisaoDocumentalExterna(tx, c));
    b.mutate(fabricaHistoricoFluxo, rows => rows.push({ id: 999, fabricaContaId: c.id, hospitalEstabelecimentoId: 3, setorOrigem: "auditoria_externa", setorDestino: "auditoria_externa", acao: ACAO_APROVACAO_EXTERNA, usuarioId: 88, usuarioNome: user.name, dataSaidaSetor: "2026-11-18 08:00:00", observacao: evidenciaAprovacaoExterna(c, doc, 88, user.name, c.auditorExternoNome) }));
  }
  b.dml.length = 0;
  return b;
}
const ack = () => ({ estabelecimentoId: 3, convenioId: 55, loginSucesso: true, resultadosLotes: [{ filaId: 100, numeroLote: "SYN-L1", sucesso: true, status: "PROTOCOLADO", protocolo: "SYN-EXTERNAL-ACK", evidenciaPath: "synthetic-evidence", screenshotBase64: "c3ludGhldGlj" }] });
describe("PR228 integração RPA — guarda real, ACK e principal", () => {
  it("IPASGO >800 sem aprovação não chama adapter nem cria data/envio", async () => {
    const b = await prepararIpasgo(); const result = await runRpa();
    expect(mocks.adapter).not.toHaveBeenCalled(); expect(result.protocolados).toBe(0);
    expect(b.rows(fabricaContas)[0]).toMatchObject({ setorAtual: "limpeza_prontuario" });
    expect(b.rows(fabricaContas)[0].dataEnvioConvenio).toBeUndefined();
    expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({ statusEsteira: "ERRO_ROBO", tentativas: 0 });
    expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(0);
  });
  it("aprovação vigente publica ACK correlacionado como RPA sem digitar protocolo manual", async () => {
    const b = await prepararIpasgo(true); mocks.adapter.mockResolvedValue(ack());
    const result = await runRpa(); expect(result.protocolados).toBe(1); expect(mocks.adapter).toHaveBeenCalledOnce();
    expect(b.rows(fabricaContas)[0]).toMatchObject({ setorAtual: "enviado_convenio", metodoEnvioConvenio: "rpa_portal", protocoloEnvioConvenio: "SYN-EXTERNAL-ACK" });
    expect(b.rows(filaEnvioXmlPortal)[0].enviadoEm).toBeInstanceOf(Date);
    const h = b.rows(fabricaHistoricoFluxo).find(h => h.acao === "enviado_convenio");
    expect(h).toMatchObject({ usuarioId: 88, usuarioNome: user.name });
  });
  it.each([false, true])("PS >800 aprovação %s aplica mesmo gate sem converter atendimento/método", async aprovada => {
    const b = await prepararIpasgo(false);
    b.mutate(fabricaContas, rows => rows[0].tipoAtendimento = "pronto_socorro");
    if (aprovada) {
      const c = b.rows(fabricaContas)[0], doc = await b.db.transaction((tx: any) => revisaoDocumentalExterna(tx, c));
      b.mutate(fabricaHistoricoFluxo, rows => rows.push({ fabricaContaId: 1, hospitalEstabelecimentoId: 3, setorOrigem: "auditoria_externa", setorDestino: "auditoria_externa", acao: ACAO_APROVACAO_EXTERNA, usuarioId: 88, usuarioNome: user.name, dataSaidaSetor: "2026-11-18 08:00:00", observacao: evidenciaAprovacaoExterna(c, doc, 88, user.name, c.auditorExternoNome) }));
    }
    const result = await runRpa(); expect(result.protocolados).toBe(aprovada ? 1 : 0);
    expect(b.rows(fabricaContas)[0].tipoAtendimento).toBe("pronto_socorro");
    if (aprovada) expect(b.rows(fabricaContas)[0].metodoEnvioConvenio).toBe("rpa_portal");
    else expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it("PS convertido em hospitalar durante ACK não evita comparação da revisão pré-envio", async () => {
    const b = await prepararIpasgo(false); b.mutate(fabricaContas, rows => rows[0].tipoAtendimento = "pronto_socorro");
    const c = b.rows(fabricaContas)[0], doc = await b.db.transaction((tx: any) => revisaoDocumentalExterna(tx, c));
    b.mutate(fabricaHistoricoFluxo, rows => rows.push({ fabricaContaId: 1, hospitalEstabelecimentoId: 3, setorOrigem: "auditoria_externa", setorDestino: "auditoria_externa", acao: ACAO_APROVACAO_EXTERNA, usuarioId: 88, usuarioNome: user.name, dataSaidaSetor: "2026-11-18 08:00:00", observacao: evidenciaAprovacaoExterna(c, doc, 88, user.name, c.auditorExternoNome) }));
    mocks.adapter.mockImplementationOnce(async () => { b.mutate(fabricaContas, rows => rows[0].tipoAtendimento = "internacao"); return ack(); });
    const result = await runRpa(); expect(result.protocolados).toBe(0);
    expect(b.rows(fabricaContas)[0].setorAtual).toBe("limpeza_prontuario");
    expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({ statusEsteira: "AGUARDANDO_PORTAL", protocoloRetorno: "SYN-EXTERNAL-ACK" });
    await runRpa(); expect(mocks.adapter).toHaveBeenCalledOnce();
  });
  it.each(["snapshot", "item", "aprovacao", "perfil", "principal", "hospital"])("mudança %s durante ACK não publica, preserva evidência e impede retry", async kind => {
    const b = await prepararIpasgo(true);
    mocks.adapter.mockImplementationOnce(async () => {
      if (kind === "snapshot") b.mutate(contasConvenioResumo, rows => rows[0].observacao = "revisão concorrente");
      if (kind === "item") b.mutate(contasConvenioItens, rows => rows[0].observacao = "revisão concorrente");
      if (kind === "aprovacao") b.mutate(fabricaHistoricoFluxo, rows => rows.splice(0));
      if (kind === "perfil") b.options.perfil = { cargoSetor: "Outro setor", setoresPermitidos: ["recepcao"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };
      if (kind === "principal") b.mutate(users, rows => rows.splice(0));
      if (kind === "hospital") mocks.permission.mockResolvedValue(false);
      return ack();
    });
    const result = await runRpa(); expect(result.protocolados).toBe(0); expect(result.erros).toBe(1);
    expect(b.rows(fabricaContas)[0].setorAtual).toBe("limpeza_prontuario"); expect(b.rows(fabricaContas)[0].dataEnvioConvenio).toBeUndefined();
    expect(b.rows(fabricaHistoricoFluxo).some(h => h.acao === "enviado_convenio")).toBe(false);
    expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({ statusEsteira: "AGUARDANDO_PORTAL", protocoloRetorno: "SYN-EXTERNAL-ACK", comprovanteUrl: "synthetic-evidence", screenshotBase64: "c3ludGhldGlj", enviadoEm: null });
    expect(result.detalhesGrupos[0].resultados[0]).toMatchObject({ sucesso: false, status: "AGUARDANDO_PORTAL", protocolo: "SYN-EXTERNAL-ACK" });
    mocks.permission.mockResolvedValue(true); if (kind === "principal") b.mutate(users, rows => rows.push(user));
    await runRpa(); expect(mocks.adapter).toHaveBeenCalledOnce();
  });
  it.each([undefined, 0, -1, 1.5, 999])("executor inválido/ausente %s recusa antes do adapter", async id => {
    banco(); await expect(executarCicloEnvioXmlRpa({ modoExecucao: "producao", estabelecimentosAutorizadosIds: [3], usuarioIdExecutor: id })).rejects.toThrow(/Executor|Principal/); expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it.each(["hospital", "convenio", "setor"])("autorização %s negada bloqueia adapter", async kind => {
    const b = await prepararIpasgo(true);
    if (kind === "hospital") mocks.permission.mockResolvedValue(false);
    if (kind === "convenio") mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 9, registroAns: "417548" });
    if (kind === "setor") b.options.perfil = { cargoSetor: "Recepção", setoresPermitidos: ["recepcao"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };
    if (kind === "setor") { const result = await runRpa(); expect(result.protocolados).toBe(0); }
    else await expect(runRpa()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it.each([null, "PROT-ENV-3-INVENTADO"])("sem ACK válido %s não fabrica envio e não repete", async protocolo => {
    const b = await prepararIpasgo(true); const retorno = ack(); retorno.resultadosLotes[0].protocolo = protocolo as any; mocks.adapter.mockResolvedValue(retorno);
    const result = await runRpa(); expect(result.protocolados).toBe(0); expect(result.detalhesGrupos[0].resultados[0].sucesso).toBe(false);
    expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({ statusEsteira: "AGUARDANDO_PORTAL", enviadoEm: null, protocoloRetorno: null });
    expect(b.rows(fabricaContas)[0].dataEnvioConvenio).toBeUndefined(); await runRpa(); expect(mocks.adapter).toHaveBeenCalledOnce();
  });
  it("hospitalar continua sem exigir snapshot, ANS ou auditor externo e não replica SADT", async () => {
    const b = banco([conta(1, { tipoAtendimento: "internacao", contaConvenioResumoId: null, valorFaturadoFinal: "1200.00" }), conta(2)]);
    mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, registroAns: "417548" });
    const result = await runRpa(); expect(result.protocolados).toBe(1);
    expect(b.rows(fabricaContas)[0]).toMatchObject({ setorAtual: "enviado_convenio", metodoEnvioConvenio: "rpa_portal" });
    expect(b.rows(fabricaContas)[1].setorAtual).toBe("limpeza_prontuario");
  });
});

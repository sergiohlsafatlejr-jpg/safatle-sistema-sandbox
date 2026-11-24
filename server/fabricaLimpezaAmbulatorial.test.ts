import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), convenio: vi.fn(), hospital: vi.fn(), escopo: vi.fn(), acesso: vi.fn(), parse: vi.fn(), xml: vi.fn(), storage: vi.fn(), adapter: vi.fn(), permissoes: vi.fn() }));
vi.mock("dotenv/config", () => ({}));
vi.mock("./db", () => ({ getDb: mocks.getDb, getConvenioById: mocks.convenio, verificarPermissaoEstabelecimento: mocks.permissoes }));
vi.mock("./hospitalScope", () => ({ exigirAcessoFabrica: mocks.acesso, exigirHospitalProprietario: mocks.hospital, resolverHospitaisAutorizados: mocks.escopo, autorizarLoteHospitalar: vi.fn(), ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./parsers", () => ({ parseXML: mocks.parse }));
vi.mock("./fabricaXmlSeguro", () => ({ lerXmlFabricaProtegido: mocks.xml, criarArquivoXmlFabricaProtegido: mocks.storage, confirmarArquivoXmlFabrica: mocks.storage, decodificarXmlFabricaBase64: mocks.storage }));
// Nenhum adapter/arquivo real/ERP/RPA é importado pelo novo serviço.
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: mocks.adapter }));
vi.mock("./services/esteiraAmbulatorialService", () => ({ carregarContextoRegrasConvenioAmbulatorial: mocks.adapter, validarGuiaAmbulatorial: mocks.adapter }));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { carregarIntegridadeAmbulatorialLimpeza, gravarEvidenciaSadt, hashSadt } from "./fabricaSadtIntegridade";
import { evidenciaAprovacaoExterna, revisaoDocumentalExterna, ACAO_APROVACAO_EXTERNA } from "./fabricaAuditoriaExternaAmbulatorial";
import { arquivos, fabricaContas, fabricaHistoricoFluxo, fabricaErrosConta, contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, credenciaisPortais, convenios, convenioCalendarioFechamento } from "../drizzle/schema";

const now = new Date("2026-11-24T12:00:00Z");
const usuario = { id: 88, role: "user", name: "Operador sintético" };
const caller = () => fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);
const identidade = { hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "SYN-L1", competencia: "2026/11", tipoAtendimento: "ambulatorio_sadt" as const, arquivoXmlFinalId: 777 };
const perfil = { cargoSetor: "Limpeza sintética", setoresPermitidos: ["limpeza_prontuario"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };
function conta(id: number, extra: any = {}) {
  return { id, hospitalEstabelecimentoId: 3, convenioId: 55, numeroGuia: `SYN-G${id}`, numeroContaHospital: `SYN-G${id}`, numeroAtendimento: `SYN-G${id}`, numeroLote: "SYN-L1", tipoAtendimento: "ambulatorio_sadt", setorAtual: "limpeza_prontuario", statusSetor: "fila", statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0, arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777, contaConvenioResumoId: 1000 + id, totalItensXml: 1, valorFaturadoFinal: "10.00", valorFaturadoInicial: "10.00", nomePaciente: "Beneficiário SINTÉTICO não retornar", senhaAutorizacao: "SYN-SENHA", entradaSetorAtualEm: now, updatedAt: now, qtdRetrabalhos: 0, ...extra };
}
const dialect = new MySqlDialect();
const campos: Record<string, string> = {};
for (const t of [arquivos, fabricaContas, fabricaHistoricoFluxo, fabricaErrosConta, contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, credenciaisPortais, convenios, convenioCalendarioFechamento]) for (const [key, col] of Object.entries(t)) if (col && typeof col === "object" && "name" in col) campos[String(col.name)] = key;
function normalizado(v: any): any {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)) return v.slice(0, 19).replace("T", " ");
  if (typeof v === "object") return hashSadt(v);
  if (typeof v === "string" && /^[\[{]/.test(v)) { try { return hashSadt(JSON.parse(v)); } catch {} }
  return v;
}
function corresponde(row: any, cond: any) {
  if (!cond) return true;
  const q = dialect.sqlToQuery(cond); let index = 0;
  const checks = [...q.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi)].map(m => {
    const n = (m[3].match(/\?/g) || []).length; const vs = q.params.slice(index, index + n); index += n;
    return vs.some(v => normalizado(v) === normalizado(row[campos[m[1]] || m[1]]));
  });
  if (index !== q.params.length) throw new Error(`UNKNOWN_SYNTHETIC_SQL ${q.sql}`);
  return checks.every(Boolean);
}
type State = Record<string, any[]>;
function banco(contas = [conta(1), conta(2, { statusSetor: "em_andamento" })], options: any = {}) {
  let state: State = {}; let next = 5000;
  const dml: any[] = [], locks: string[] = [], commits = vi.fn(), rollback = vi.fn();
  const rows = (st: State, t: any): any[] => st[getTableName(t)] ||= [];
  rows(state, fabricaContas).push(...structuredClone(contas));
  const bytes = Buffer.from("SYNTHETIC-ORIGINAL-XML");
  const parsed = { success: true, registrosANS: [options.ans || "123456"], procedimentos: contas.map(c => ({ codigo: "00000001", codigoTabela: "22", guiaNumero: c.numeroGuia, numeroLote: c.numeroLote, quantidade: 1, valorUnitario: Number(c.valorFaturadoFinal), valorTotal: Number(c.valorFaturadoFinal), dadosExtras: { quantidadeExecutada: "1", valorUnitario: String(c.valorFaturadoFinal), valorTotal: String(c.valorFaturadoFinal) }, dataExecucao: new Date("2026-11-12T12:00:00Z"), codigoPrestadorExecutante: "SYN-AUTHORIZED", registroANS: options.ans || "123456" })), rawData: { mensagemTISS: { prestadorParaOperadora: { loteGuias: { numeroLote: "SYN-L1", guiasTISS: { "guiaSP-SADT": contas.map(c => ({ cabecalhoGuia: { numeroGuiaPrestador: c.numeroGuia } })) } } } } } };
  rows(state, arquivos).push({ id: 777, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado", status: "processado", s3Key: "synthetic-key", s3Url: "cofre-xml-fabrica://3/777", tamanho: bytes.length, totalItens: contas.length, itensProcessados: contas.length });
  for (const c of contas) {
    rows(state, contasConvenioResumo).push({ id: c.contaConvenioResumoId, estabelecimentoId: 3, convenioId: 55, numeroConta: c.numeroGuia, numeroLote: "SYN-L1", arquivoHospitalId: 777, origem: "XML", competencia: "2026/11", totalItens: 1, valorTotal: c.valorFaturadoFinal, totalDivergencias: c.totalDivergenciasRegras, statusAnalise: c.statusAuditoriaRegras, atualizadoEm: now, detalhesRisco: { legado: "preservar" } });
    rows(state, contasConvenioItens).push({ id: ++next, origem: "XML", estabelecimentoId: 3, convenioId: 55, numeroConta: c.numeroGuia, numeroGuia: c.numeroGuia, numeroLote: "SYN-L1", arquivoId: 777, competencia: "2026/11", statusAnalise: c.statusAuditoriaRegras, codigoItem: "00000001", codigoTabela: "22", dataExecucao: new Date("2026-11-12T12:00:00Z"), quantidade: "1", valorUnitario: c.valorFaturadoFinal, valorTotal: c.valorFaturadoFinal, divergencias: null });
  }
  rows(state, convenioEstabelecimentoPrestador).push({ id: 70, estabelecimentoId: 3, convenioId: 55, codigoPrestador: "SYN-AUTHORIZED", tipoPrestador: "proprio", ativo: "sim" });
  rows(state, convenios).push({ id: 55, estabelecimentoId: 3, modoFechamento: "mes_civil", periodicidadeFechamento: "mensal" });
  function selectRows(st: State, table: any, cond: any) {
    if (table === convenios && dialect.sqlToQuery(cond).sql.includes(" or ")) return rows(st, table);
    return rows(st, table).filter(r => corresponde(r, cond));
  }
  function con(st: State): any {
    return {
      execute: vi.fn(async (q: any) => {
        const query = dialect.sqlToQuery(q);
        if (query.sql.includes("competencia = 'PERFIL'")) return [[{ observacao: JSON.stringify(options.perfil || perfil) }], []];
        expect(query.sql).toContain("guiasArquivoIntegral");
        expect(query.sql).not.toContain("nome_paciente"); expect(query.sql).not.toContain("protocolo_envio");
        return [options.lista || [{ ...identidade, totalGuias: contas.length, totalItens: contas.length, valorTotal: contas.reduce((n, c) => n + Number(c.valorFaturadoFinal), 0).toFixed(2), guiasAguardando: contas.filter(c => c.statusSetor === "fila").length, guiasEmAndamento: contas.filter(c => c.statusSetor === "em_andamento").length, guiasConcluidas: contas.filter(c => c.statusSetor === "concluido").length, guiasEnviadas: 0, guiasArquivoIntegral: contas.length, nomePaciente: "NÃO RETORNAR", protocoloEnvio: "NÃO RETORNAR" }], []];
      }),
      select: () => ({ from: (table: any) => {
        let cond: any, max = Infinity;
        const q: any = { where: (c: any) => { cond = c; return q; }, limit: (n: number) => { max = n; return q; }, for: (mode: string) => { expect(mode).toBe("update"); locks.push(getTableName(table)); return q; }, then: (resolve: any, reject: any) => Promise.resolve().then(() => {
          const values = structuredClone(selectRows(st, table, cond).slice(0, max));
          if (table === fabricaHistoricoFluxo && options.readbackHistorico && values.some(v => v.acao === "limpeza_lote_concluida_v1" || v.acao === "enviado_convenio")) values.forEach(v => v.observacao = "SYN-TAMPER");
          if (table === contasConvenioItens && options.docReadback && dml.some(d => d.table === getTableName(fabricaHistoricoFluxo))) values.forEach(v => v.descricaoItem = "SYN-READBACK-DOCUMENTO-ALTERADO");
          return values;
        }).then(resolve, reject) };
        return q;
      } }),
      update: (table: any) => ({ set: (values: any) => ({ where: async (cond: any) => {
        const found = rows(st, table).filter(r => corresponde(r, cond)); dml.push({ table: getTableName(table), kind: "update", ids: found.map(r => r.id), values, sql: dialect.sqlToQuery(cond).sql });
        if (table === fabricaContas && found.some(c => c.id === options.casZero)) return [{ affectedRows: 0 }];
        if (table === fabricaContas && found.some(c => c.id === options.throwConta)) throw new Error("SYNTHETIC_WRITE_FAILURE");
        if (table === fabricaContas && found.some(c => c.id === options.noReadback)) return [{ affectedRows: found.length }];
        found.forEach(r => Object.assign(r, values)); return [{ affectedRows: found.length }];
      } }) }),
      insert: (table: any) => ({ values: async (values: any) => {
        dml.push({ table: getTableName(table), kind: "insert", values });
        if (table === fabricaHistoricoFluxo && options.zeroHistory) return [{ affectedRows: 0, insertId: 0 }];
        if (table === fabricaHistoricoFluxo && values.fabricaContaId === options.throwHistory) throw new Error("SYNTHETIC_HISTORY_FAILURE");
        const id = ++next; rows(st, table).push({ id, ...values }); return [{ affectedRows: 1, insertId: id }];
      } }),
    };
  }
  const db: any = { ...con(state), transaction: vi.fn(async (fn: any) => { const pending = structuredClone(state); try { const result = await fn(con(pending)); state = pending; Object.assign(db, con(state)); commits(); return result; } catch (err) { rollback(); throw err; } }) };
  mocks.getDb.mockResolvedValue(db); mocks.xml.mockResolvedValue(bytes); mocks.parse.mockResolvedValue(parsed);
  mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, nome: "Convênio sintético", registroAns: options.ans || "123456" });
  const alterar = (t: any, fn: (r: any[]) => void) => { fn(rows(state, t)); Object.assign(db, con(state)); };
  const evidenciar = async () => db.transaction(async (tx: any) => gravarEvidenciaSadt(tx, await carregarIntegridadeAmbulatorialLimpeza(tx, { ...identidade, tipoAtendimento: contas[0].tipoAtendimento })));
  const aprovar = async () => db.transaction(async (tx: any) => {
    for (const c of rows(state, fabricaContas)) {
      await tx.update(fabricaContas).set({ auditorExternoNome: "Ana Sintética Completa" }).where((await import("drizzle-orm")).eq(fabricaContas.id, c.id));
      const atual = { ...c, auditorExternoNome: "Ana Sintética Completa" }; const doc = await revisaoDocumentalExterna(tx, atual);
      await tx.insert(fabricaHistoricoFluxo).values({ fabricaContaId: c.id, hospitalEstabelecimentoId: 3, setorOrigem: "auditoria_externa", setorDestino: "auditoria_externa", acao: ACAO_APROVACAO_EXTERNA, usuarioId: 88, usuarioNome: usuario.name, dataSaidaSetor: "2026-11-24 12:00:00", observacao: evidenciaAprovacaoExterna(atual, doc, 88, usuario.name, "Ana Sintética Completa") });
    }
  });
  return { db, dml, rollback, commits, locks, state: () => state, rows: (t: any) => rows(state, t), alterar, parsed, evidenciar, aprovar };
}
const concluir = (revisao: any, extra: any = {}) => caller().concluirLimpezaLoteAmbulatorial({ ...identidade, revisaoEsperada: revisao.revisaoEsperada, ...extra });
const enviar = (revisao: any, extra: any = {}) => caller().registrarEnvioLoteAmbulatorialLimpeza({ ...identidade, revisaoEsperada: revisao.revisaoEsperada, confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "SYN-EXTERNAL-ACK-20261124", ...extra });
beforeEach(() => { vi.clearAllMocks(); mocks.hospital.mockResolvedValue(undefined); mocks.acesso.mockResolvedValue(undefined); mocks.escopo.mockResolvedValue([3]); mocks.permissoes.mockResolvedValue(true); });

describe("Limpeza Ambulatorial em lote — caller com transação SQLflow sintética", () => {
  it("publica revisão sanitizada, conclui integralmente aguardando/em andamento sem auditar nem transmitir", async () => {
    const b = banco(); const documentos = hashSadt([b.rows(arquivos), b.rows(contasConvenioResumo), b.rows(contasConvenioItens)]);
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    expect(r).toMatchObject({ totalGuias: 2, totalItens: 2, valorTotal: "20.00", podeConcluir: true, podeRegistrarEnvio: false, bloqueiosLimpeza: [] });
    expect(JSON.stringify(r)).not.toContain("SYN-G"); expect(JSON.stringify(r)).not.toContain("Beneficiário");
    const res = await concluir(r); expect(res).toMatchObject({ sucesso: true, totalGuias: 2, totalAlteradas: 2, valorTotal: "20.00" });
    expect(b.rows(fabricaContas).every(c => c.statusSetor === "concluido" && c.setorAtual === "limpeza_prontuario")).toBe(true);
    expect(hashSadt([b.rows(arquivos), b.rows(contasConvenioResumo), b.rows(contasConvenioItens)])).toBe(documentos);
    expect(b.dml.every(d => [getTableName(fabricaContas), getTableName(fabricaHistoricoFluxo)].includes(d.table))).toBe(true);
    expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(2);
    for (const h of b.rows(fabricaHistoricoFluxo)) { const e = JSON.parse(h.observacao); expect(e.evidencia.membros).toHaveLength(2); expect(e.evidencia.manifesto.guias).toHaveLength(2); expect(h.observacao).not.toContain("Beneficiário"); }
    expect(mocks.storage).not.toHaveBeenCalled(); expect(mocks.adapter).not.toHaveBeenCalled();
    expect(b.dml[0].sql).toContain("nome_paciente"); expect(b.dml[0].sql).toContain(" <=> ");
    const novo = await caller().revisaoLoteAmbulatorialLimpeza(identidade); b.dml.length = 0;
    expect(novo.podeRegistrarEnvio).toBe(true); expect((await concluir(novo)).totalAlteradas).toBe(0); expect(b.dml).toEqual([]);
  });
  it.each(["ambulatorio_sadt", "pronto_socorro"])("envio separado registra protocolo único sem converter %s", async tipo => {
    const b = banco([conta(1, { tipoAtendimento: tipo, statusSetor: "concluido" }), conta(2, { tipoAtendimento: tipo, statusSetor: "concluido" })]);
    const id = { ...identidade, tipoAtendimento: tipo as any };
    const r = await caller().revisaoLoteAmbulatorialLimpeza(id); const doc = hashSadt([b.rows(contasConvenioResumo), b.rows(contasConvenioItens)]);
    const res = await enviar(r, { tipoAtendimento: tipo }); expect(res.totalAlteradas).toBe(2); expect(res.mensagem).toContain("não transmitiu XML");
    expect(b.rows(fabricaContas).every(c => c.tipoAtendimento === tipo && c.setorAtual === "enviado_convenio" && c.metodoEnvioConvenio === "manual" && c.protocoloEnvioConvenio === "SYN-EXTERNAL-ACK-20261124")).toBe(true);
    expect(hashSadt([b.rows(contasConvenioResumo), b.rows(contasConvenioItens)])).toBe(doc);
    const fresh = await caller().revisaoLoteAmbulatorialLimpeza(id); const before = hashSadt(b.state()); b.dml.length = 0;
    await expect(enviar(fresh, { tipoAtendimento: tipo })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(b.dml).toEqual([]); expect(hashSadt(b.state())).toBe(before); expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it.each(["casZero", "noReadback", "throwConta", "throwHistory", "zeroHistory", "readbackHistorico"])("rollback integral de conclusão após falha %s", async modo => {
    const b = banco(undefined, { [modo]: modo === "zeroHistory" || modo === "readbackHistorico" ? true : 2 });
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade), before = hashSadt(b.state());
    await expect(concluir(r)).rejects.toBeDefined(); expect(hashSadt(b.state())).toBe(before); expect(b.rows(fabricaHistoricoFluxo)).toEqual([]); expect(b.rollback).toHaveBeenCalled();
  });
  it.each(["casZero", "noReadback", "throwHistory", "readbackHistorico"])("rollback integral de envio após falha %s", async modo => {
    const b = banco([conta(1, { statusSetor: "concluido" }), conta(2, { statusSetor: "concluido" })], { [modo]: modo === "readbackHistorico" ? true : 2 });
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade), before = hashSadt(b.state());
    await expect(enviar(r)).rejects.toBeDefined(); expect(hashSadt(b.state())).toBe(before); expect(b.rows(fabricaHistoricoFluxo)).toEqual([]); expect(b.rollback).toHaveBeenCalled();
  });
  it.each(["conta", "snapshot", "item", "arquivo", "historico"])("hash stale de %s recusa antes do primeiro DML", async modo => {
    const b = banco(); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    if (modo === "conta") b.alterar(fabricaContas, a => a[0].observacoes = "SYN-ALTERADO");
    if (modo === "snapshot") b.alterar(contasConvenioResumo, a => a[0].detalhesRisco.legado = "SYN-ALTERADO");
    if (modo === "item") b.alterar(contasConvenioItens, a => a[0].descricaoItem = "SYN-ALTERADO");
    if (modo === "arquivo") b.alterar(arquivos, a => a[0].nomeOriginal = "SYN-ALTERADO.xml");
    if (modo === "historico") b.alterar(fabricaHistoricoFluxo, a => a.push({ id: 9000, fabricaContaId: 1, hospitalEstabelecimentoId: 3, acao: "assumido" }));
    await expect(concluir(r)).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]);
  });
  it("guia adicionada após revisão bloqueia composição integral sem aceitar IDs parciais", async () => {
    const b = banco(); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    b.alterar(fabricaContas, a => a.push(conta(3)));
    await expect(concluir(r)).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]);
    await expect(concluir(r, { contaIds: [1] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("conjunto integral válido adicionado após revisão não reutiliza hash velho", async () => {
    const b = banco(); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    b.alterar(fabricaContas, a => a.push(conta(3)));
    b.alterar(contasConvenioResumo, a => a.push({ ...a[0], id: 1003, numeroConta: "SYN-G3" }));
    b.alterar(contasConvenioItens, a => a.push({ ...a[0], id: 9999, numeroConta: "SYN-G3", numeroGuia: "SYN-G3" }));
    b.parsed.procedimentos.push({ ...b.parsed.procedimentos[0], guiaNumero: "SYN-G3" });
    b.parsed.rawData.mensagemTISS.prestadorParaOperadora.loteGuias.guiasTISS["guiaSP-SADT"].push({ cabecalhoGuia: { numeroGuiaPrestador: "SYN-G3" } });
    b.alterar(arquivos, a => Object.assign(a[0], { totalItens: 3, itensProcessados: 3 }));
    const fresh = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(fresh.totalGuias).toBe(3); expect(fresh.podeConcluir).toBe(true);
    await expect(concluir(r)).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]);
  });
  it("documento alterado no readback final desfaz todas as guias/históricos", async () => {
    const b = banco(undefined, { docReadback: true }); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade), before = hashSadt(b.state());
    await expect(concluir(r)).rejects.toMatchObject({ code: "CONFLICT" }); expect(hashSadt(b.state())).toBe(before); expect(b.rows(fabricaHistoricoFluxo)).toEqual([]);
  });
  it.each(["setor", "tipo", "hospital", "convenio", "competencia", "lote"])("não desaparece guia de outro %s da seleção integral do arquivo", async modo => {
    const b = banco(); if (modo === "competencia") b.alterar(contasConvenioResumo, a => a[1].competencia = "2026/10");
    else b.alterar(fabricaContas, a => { const k = { setor: "setorAtual", tipo: "tipoAtendimento", hospital: "hospitalEstabelecimentoId", convenio: "convenioId", lote: "numeroLote" }[modo]!; a[1][k] = { setor: "auditoria_externa", tipo: "pronto_socorro", hospital: 9, convenio: 66, lote: "SYN-L2" }[modo]; });
    if (modo === "setor") { const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeConcluir).toBe(false); await expect(concluir(r)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); }
    else await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(b.dml).toEqual([]);
  });
  it.each(["conta", "snapshot", "itens", "divJSON", "status"])("auditoria/documentos %s inelegíveis não são homologados pela limpeza", async modo => {
    const b = banco();
    if (modo === "conta") b.alterar(fabricaContas, a => a[0].statusAuditoriaRegras = "pendente");
    if (modo === "snapshot") b.alterar(contasConvenioResumo, a => a[0].totalDivergencias = 1);
    if (modo === "itens") b.alterar(contasConvenioItens, a => a[0].statusAnalise = "divergente");
    if (modo === "divJSON") b.alterar(contasConvenioItens, a => a[0].divergencias = { alerta: "SYN" });
    if (modo === "status") b.alterar(fabricaContas, a => a[0].statusSetor = "devolvido_erro");
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeConcluir).toBe(false); await expect(concluir(r)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]);
  });
  it("IPASGO >800 exige aprovação vigente por guia e preserva hash externo após conclusão/envio", async () => {
    const b = banco([conta(1, { valorFaturadoFinal: "900.00" }), conta(2, { valorFaturadoFinal: "900.00" })], { ans: "417548" });
    let r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeConcluir).toBe(false);
    await expect(concluir(r)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]);
    await b.aprovar(); r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeConcluir).toBe(true);
    const docsBefore = await b.db.transaction(async (tx: any) => Promise.all(b.rows(fabricaContas).map(c => revisaoDocumentalExterna(tx, c))));
    await concluir(r); const envio = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(envio.podeRegistrarEnvio).toBe(true);
    await enviar(envio);
    const docsAfter = await b.db.transaction(async (tx: any) => Promise.all(b.rows(fabricaContas).map(c => revisaoDocumentalExterna(tx, c)))); expect(docsAfter).toEqual(docsBefore);
  });
  it("aprovação IPASGO obsoleta e faltante em irmã bloqueiam integralmente", async () => {
    const b = banco([conta(1, { valorFaturadoFinal: "900.00" }), conta(2, { valorFaturadoFinal: "900.00" })], { ans: "417548" }); await b.aprovar();
    b.alterar(fabricaHistoricoFluxo, a => a.pop()); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeConcluir).toBe(false);
    await b.aprovar(); b.alterar(contasConvenioItens, a => a[0].descricaoItem = "SYN-NOVA-REVISÃO");
    const stale = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(stale.podeConcluir).toBe(false);
    b.dml.length = 0; await expect(concluir(stale)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]);
  });
  it("IPASGO exatamente800 não exige aprovação; final zero nunca cai no inicial900", async () => {
    banco([conta(1, { valorFaturadoFinal: "800.00" })], { ans: "417548" }); expect((await caller().revisaoLoteAmbulatorialLimpeza(identidade)).podeConcluir).toBe(true);
    const b = banco([conta(1, { valorFaturadoFinal: 0, valorFaturadoInicial: "900.00" })], { ans: "417548" });
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r).toMatchObject({ valorTotal: "0.00", podeConcluir: true }); await concluir(r);
    expect(b.rows(fabricaHistoricoFluxo)[0].valorMovimentado).toBe("0.00");
  });
  it.each(["perfil", "hospital", "convenio", "central"])("escopo %s não autorizado falha sem DML", async modo => {
    const b = banco(undefined, modo === "perfil" ? { perfil: { ...perfil, setoresPermitidos: ["recepcao"] } } : {});
    if (modo === "hospital") mocks.hospital.mockRejectedValue(new Error("SYN-DENIED"));
    if (modo === "convenio") mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 9 });
    if (modo === "central") mocks.acesso.mockRejectedValue(new Error("SYN-DENIED"));
    await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toBeDefined(); expect(b.dml).toEqual([]);
  });
  it.each(["parcial", "inteiro", "historico"])("evidência de envio %s bloqueia limpeza e duplicação", async modo => {
    const b = banco(); b.alterar(fabricaContas, a => { a.forEach((c, i) => { c.statusSetor = "concluido"; if (modo === "inteiro" || (modo === "parcial" && i === 0)) Object.assign(c, { setorAtual: "enviado_convenio", protocoloEnvioConvenio: "SYN-PREVIOUS-ACK", metodoEnvioConvenio: "manual" }); }); });
    if (modo === "historico") b.alterar(fabricaHistoricoFluxo, a => a.push({ id: 9900, fabricaContaId: 1, hospitalEstabelecimentoId: 3, acao: "enviado_convenio" }));
    const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade); expect(r.podeRegistrarEnvio).toBe(false); expect(r.podeConcluir).toBe(false);
    await expect(enviar(r)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]);
  });
  it.each(["", "0", "00000", "PROT-AMB-123", "teste", "pendente", "manual", "x\u0000y", "x".repeat(121)])("protocolo inválido %j falha sem DML", async protocoloEnvio => {
    const b = banco([conta(1, { statusSetor: "concluido" })]); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    await expect(enviar(r, { protocoloEnvio })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(b.dml).toEqual([]);
  });
  it.each([{ confirmacaoEnvioExterno: false }, { metodoEnvioConvenio: "rpa_portal" }, { metodoEnvioConvenio: "webservice_tiss" }])("confirmação/método inválido %j não cria fila/transmissão", async extra => {
    const b = banco([conta(1, { statusSetor: "concluido" })]); const r = await caller().revisaoLoteAmbulatorialLimpeza(identidade);
    await expect(enviar(r, extra)).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(b.dml).toEqual([]); expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it("sem XML SP-SADT explícito PS não é convertido ou aceito por fallback", async () => {
    const b = banco([conta(1, { tipoAtendimento: "pronto_socorro" })]); b.parsed.rawData = { guiaResumoInternacao: {} } as any;
    await expect(caller().revisaoLoteAmbulatorialLimpeza({ ...identidade, tipoAtendimento: "pronto_socorro" })).rejects.toMatchObject({ code: "BAD_REQUEST" }); expect(b.dml).toEqual([]);
  });
  it("evidência SADT existente adulterada jamais é dispensada pela nova entrada", async () => {
    const b = banco(); await b.evidenciar(); b.alterar(contasConvenioResumo, a => a[0].detalhesRisco.sadt.xmlHash = "a".repeat(64)); b.dml.length = 0;
    await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]);
  });
  it("lista agregados sanitizados e filtros de competência/tipo sem retornar nomes/protocolos", async () => {
    const b = banco(); const out = await caller().resumoLotesAmbulatoriaisLimpeza({ hospitalEstabelecimentoId: 3, convenioId: 55, competencia: "2026/11", tipoAtendimento: "ambulatorio_sadt" });
    expect(out).toMatchObject({ totalLotes: 1, totalGuias: 2, totalItens: 2, valorTotal: "20.00" }); expect(out.lotes[0].statusLote).toBe("aguardando_limpeza");
    expect(JSON.stringify(out)).not.toContain("NÃO RETORNAR"); expect(JSON.stringify(out)).not.toContain("nomePaciente"); expect(JSON.stringify(out)).not.toContain("protocoloEnvio"); expect(b.dml).toEqual([]);
    const query = dialect.sqlToQuery(b.db.execute.mock.calls.find((c: any) => dialect.sqlToQuery(c[0]).sql.includes("guiasArquivoIntegral"))[0]); expect(query.params).toContain("2026/11"); expect(query.params).toContain("ambulatorio_sadt"); expect(query.sql).not.toMatch(/WHERE.*setor_atual =/);
  });
  it("mais de100 grupos ou500 guias bloqueia integralmente, não trunca", async () => {
    banco(undefined, { lista: Array.from({ length: 101 }, () => ({})) }); await expect(caller().resumoLotesAmbulatoriaisLimpeza()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const b = banco(Array.from({ length: 501 }, (_, i) => conta(i + 1))); await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(b.dml).toEqual([]);
  });
  it("mais de20.000 itens bloqueia antes de XML sem truncar revisão", async () => {
    const b = banco(); b.alterar(contasConvenioItens, a => { const base = a[0]; a.splice(0, a.length, ...Array.from({ length: 20_001 }, (_, i) => ({ ...base, id: i + 9000 }))); });
    await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); expect(mocks.xml).not.toHaveBeenCalled(); expect(b.dml).toEqual([]);
  });
  it("ANS do original diferente do cadastro autorizado bloqueia sem fallback", async () => {
    const b = banco(); mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, registroAns: "417548" });
    await expect(caller().revisaoLoteAmbulatorialLimpeza(identidade)).rejects.toMatchObject({ code: "CONFLICT" }); expect(b.dml).toEqual([]);
  });
  it("lote parcial exibido devido a filtro de tipo/competência fica bloqueado na lista", async () => {
    banco(undefined, { lista: [{ ...identidade, totalGuias: 1, totalItens: 1, valorTotal: "10.00", guiasAguardando: 1, guiasEmAndamento: 0, guiasConcluidas: 0, guiasEnviadas: 0, guiasArquivoIntegral: 2 }] });
    const r = await caller().resumoLotesAmbulatoriaisLimpeza({ tipoAtendimento: "ambulatorio_sadt" }); expect(r.lotes[0].statusLote).toBe("bloqueado");
  });
});

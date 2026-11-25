import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { eq, getTableName } from "drizzle-orm";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(), getConvenioById: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(), validarGuia: vi.fn(), contexto: vi.fn(), criarXml: vi.fn(),
  confirmarXml: vi.fn(), lerXml: vi.fn(), popular: vi.fn(), adapter: vi.fn(),
  scope: {
    exigirAcessoFabrica: vi.fn(), exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(), autorizarLoteHospitalar: vi.fn(),
  },
}));
vi.mock("./db", async original => ({
  ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb, getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/esteiraAmbulatorialService", () => ({
  carregarContextoRegrasConvenioAmbulatorial: mocks.contexto,
  validarGuiaAmbulatorial: mocks.validarGuia,
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml,
  confirmarArquivoXmlFabrica: mocks.confirmarXml,
  lerXmlFabricaProtegido: mocks.lerXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: mocks.popular }));
// Cofre, bytes locais e adapters nunca acessam armazenamento/ERP/RPA reais.
vi.mock("node:fs", async original => ({ ...(await original<any>()), readFileSync: vi.fn() }));
vi.mock("./rpa/cofreCredenciais", () => ({
  obterSenhaParaRobo: () => "SYNTHETIC-NOT-SECRET",
  validarUrlPortalConvenio: () => "https://synthetic.invalid",
  validarCaminhoContidoXmlRpa: (_: string, p: string) => p,
}));
vi.mock("./rpa/RoboBase", () => ({ RoboBase: class {} }));
vi.mock("./rpa/robos/RoboUnimed", () => ({ RoboUnimed: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboIpasgo", () => ({ RoboIpasgo: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboCassi", () => ({ RoboCassi: class { enviarLotesXml = mocks.adapter; } }));
vi.mock("./rpa/robos/RoboSaudeCaixa", () => ({ RoboSaudeCaixa: class { enviarLotesXml = mocks.adapter; } }));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import {
  arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo,
  contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, filaEnvioXmlPortal,
  convenios, convenioCalendarioFechamento,
} from "../drizzle/schema";
import { carregarIntegridadeSadt, gravarEvidenciaSadt, hashSadt, hashXmlSadt, revisaoContaSadt } from "./fabricaSadtIntegridade";

const agora = new Date("2026-11-18T08:00:00Z");
const usuario = { id: 88, role: "user", name: "Operador sintético Limpeza SADT", email: "synthetic@safatle.test" };
const caller = () => fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);
const perfilLimpeza = {
  cargoSetor: "Limpeza e Envio", setoresPermitidos: ["limpeza_prontuario"],
  hospitaisPermitidos: [3], verRelatoriosGerenciais: false,
};
const identidade = (arquivoXmlFinalId = 100) => ({
  hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "18029", arquivoXmlFinalId,
});
function criarContaSadt(id: number, extras: any = {}) {
  return {
    id, hospitalEstabelecimentoId: 3, convenioId: 55, convenioNome: "IPASGO sintético",
    numeroAtendimento: `SYN-G${id}`, numeroContaHospital: `SYN-G${id}`, numeroGuia: `SYN-G${id}`,
    numeroLote: "18029", tipoAtendimento: "ambulatorio_sadt",
    dataEntrada: "2026-11-12", dataAlta: "2026-11-12", dataRecebimentoSafatle: "2026-11-18 08:00:00",
    setorAtual: "limpeza_prontuario", statusSetor: "concluido", statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0, arquivoXmlFaturamentoId: 100, arquivoXmlFinalId: 100,
    contaConvenioResumoId: 1000 + id, nomePaciente: "Beneficiário sintético",
    valorFaturadoInicial: "10.00", valorFaturadoFinal: "10.00", totalItensXml: 1,
    qtdRetrabalhos: 0, faturistaId: 42, faturistaNome: "Faturista sintético",
    entradaSetorAtualEm: agora, updatedAt: agora, ...extras,
  };
}
function procedimento(numeroGuia: string, valor = 10) {
  return {
    codigo: "00000001", quantidade: 1, valorUnitario: valor, valorTotal: valor,
    guiaNumero: numeroGuia, numeroLote: "18029", registroANS: "123456",
    codigoPrestadorExecutante: "SYN-AUTHORIZED", pacienteNome: "Beneficiário sintético",
    dataExecucao: new Date("2026-11-12T12:00:00Z"),
    dadosExtras: { procedimento: { codigoTabela: "22" } },
  };
}
function xmlParseado(guias: { numeroGuia: string; valor?: number }[]) {
  return {
    success: true, procedimentos: guias.map(g => procedimento(g.numeroGuia, g.valor)),
    registrosANS: ["123456"],
    rawData: { mensagemTISS: { prestadorParaOperadora: { loteGuias: {
      numeroLote: "18029", guiasTISS: { "guiaSP-SADT": guias.map(g => ({
        cabecalhoGuia: { numeroGuiaPrestador: g.numeroGuia },
      })) },
    } } } },
  };
}

// Harness SQLflow inspirado nas provas novas: filtros Drizzle, locks, CAS,
// affectedRows, readback, snapshots/itens/JSON reais em estado transacional mock.
const dialect = new MySqlDialect();
const campos: Record<string, string> = {};
for (const table of [arquivos, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo,
  contasConvenioResumo, contasConvenioItens, convenioEstabelecimentoPrestador, filaEnvioXmlPortal, convenios, convenioCalendarioFechamento]) {
  for (const [key, col] of Object.entries(table)) {
    if (col && typeof col === "object" && "name" in col) campos[String(col.name)] = key;
  }
}
function normalizar(v: any) {
  if (v == null) return null;
  if (typeof v === "string" && /^[\[{]/.test(v)) { try { return hashSadt(JSON.parse(v)); } catch {} }
  if (typeof v === "object" && !(v instanceof Date)) return hashSadt(v);

  return v instanceof Date ? v.toISOString().slice(0, 19).replace("T", " ")
    : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)
      ? v.slice(0, 19).replace("T", " ") : v;
}
function corresponde(row: any, condition: any) {
  if (!condition) return true;
  const { sql, params } = dialect.sqlToQuery(condition);
  let index = 0;
  const checks = [...sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi)].map(match => {
    const quantidade = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + quantidade);
    index += quantidade;
    return valores.some(v => normalizar(v) === normalizar(row[campos[match[1]] || match[1]]));
  });
  if (index !== params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${sql}`);
  return checks.every(Boolean);
}
type Estado = Record<string, any[]>;
function criarBancoMock(contasIniciais: any[], opcoes: { perfil?: any; resumoSqlRows?: any[] } = {}) {
  let estado: Estado = {};
  let nextId = 5000;
  const xmlPorId = new Map<number, Buffer>();
  const parsePorConteudo = new Map<string, any>();
  const commits = vi.fn(), rollbacks = vi.fn();
  const dml: { tabela: string; tipo: string; ids?: number[]; values: any }[] = [];
  const rows = (st: Estado, table: any) => st[getTableName(table)] ||= [];
  // Contexto canônico obrigatório na confirmação manual PR209, não fallback vazio.
  rows(estado, convenios).push({ id: 55, estabelecimentoId: 3, modoFechamento: "mes_civil", periodicidadeFechamento: "mensal" });
  rows(estado, fabricaContas).push(...structuredClone(contasIniciais));
  for (const id of new Set(contasIniciais.map(c => c.arquivoXmlFinalId).filter(Boolean))) {
    const contas = contasIniciais.filter(c => c.arquivoXmlFinalId === id);
    const bytes = Buffer.from(`SYNTHETIC-ORIGINAL-${id}`);
    xmlPorId.set(id, bytes);
    parsePorConteudo.set(bytes.toString(), xmlParseado(contas.map(c => ({ numeroGuia: c.numeroGuia, valor: Number(c.valorFaturadoFinal) }))));
    rows(estado, arquivos).push({
      id, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado",
      status: "processado", s3Key: `synthetic-${id}`, s3Url: `cofre-xml-fabrica://3/${id}`,
      tamanho: bytes.length, totalItens: contas.length, itensProcessados: contas.length, updatedAt: agora,
    });
    for (const c of contas) {
      rows(estado, contasConvenioResumo).push({
        id: c.contaConvenioResumoId, estabelecimentoId: 3, convenioId: 55,
        numeroConta: c.numeroGuia, numeroLote: c.numeroLote, arquivoHospitalId: id,
        origem: "XML", competencia: "2026/11", totalItens: 1, valorTotal: c.valorFaturadoFinal,
        totalDivergencias: c.totalDivergenciasRegras, statusAnalise: c.statusAuditoriaRegras,
        atualizadoEm: agora, criadoEm: agora, detalhesRisco: { legadoSintetico: "preservar" },
      });
      rows(estado, contasConvenioItens).push({
        id: ++nextId, origem: "XML", estabelecimentoId: 3, convenioId: 55,
        numeroConta: c.numeroGuia, numeroGuia: c.numeroGuia, numeroLote: c.numeroLote,
        arquivoId: id, competencia: "2026/11", statusAnalise: c.statusAuditoriaRegras,
        codigoItem: "00000001", codigoTabela: "22", dataExecucao: new Date("2026-11-12T12:00:00Z"),
        quantidade: "1", valorUnitario: c.valorFaturadoFinal, valorTotal: c.valorFaturadoFinal, atualizadoEm: agora,
      });
    }
  }
  rows(estado, convenioEstabelecimentoPrestador).push({
    id: 70, estabelecimentoId: 3, convenioId: 55, codigoPrestador: "SYN-AUTHORIZED",
    tipoPrestador: "proprio", ativo: "sim",
  });
  function selecionar(st: Estado, table: any, cond: any) {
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
    return rows(st, table).filter(r => corresponde(r, cond));
  }
  function connection(st: Estado): any {
    return {
      execute: vi.fn(async (query: any) => {
        const texto = dialect.sqlToQuery(query).sql;
        if (texto.includes("competencia = 'PERFIL'")) return [[{ observacao: JSON.stringify(dialect.sqlToQuery(query).params[0] === 42 ? { ...perfilLimpeza, setoresPermitidos: ["faturamento"] } : opcoes.perfil || perfilLimpeza) }], []];
        if (texto.includes("FROM fabrica_contas fc") && opcoes.resumoSqlRows) return [opcoes.resumoSqlRows, []];
        return [[], []];
      }),
      select: () => ({ from: (table: any) => {
        let cond: any, max = Infinity;
        const q: any = {
          where: (c: any) => { cond = c; return q; }, leftJoin: () => q,
          limit: (n: number) => { max = n; return q; }, for: (_: string) => q,
          then: (resolve: any, reject: any) => Promise.resolve(structuredClone(
            selecionar(st, table, cond).slice(0, max))).then(resolve, reject),
        };
        return q;
      } }),
      delete: (table: any) => ({ where: async (condition: any) => {
        const found = rows(st, table).filter(r => corresponde(r, condition));
        dml.push({ tabela: getTableName(table), tipo: "delete", ids: found.map(r => r.id), values: null });
        st[getTableName(table)] = rows(st, table).filter(r => !found.includes(r));
        return [{ affectedRows: found.length }];
      } }),
      update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
        const encontrados = rows(st, table).filter(r => corresponde(r, condition));
        dml.push({ tabela: getTableName(table), tipo: "update", ids: encontrados.map(r => r.id), values });
        encontrados.forEach(r => Object.assign(r, values));
        return [{ affectedRows: encontrados.length }];
      } }) }),
      insert: (table: any) => ({ values: async (values: any) => {
        const lista = Array.isArray(values) ? values : [values];
        dml.push({ tabela: getTableName(table), tipo: "insert", values });
        let insertId = 0;
        for (const item of lista) {
          insertId = ++nextId;
          rows(st, table).push({ id: insertId, atualizadoEm: agora, criadoEm: agora, updatedAt: agora, ...item });
        }
        return [{ insertId, affectedRows: lista.length }];
      } }),
    };
  }
  const outer: any = {
    ...connection(estado),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
      const pendente = structuredClone(estado);
      try {
        const res = await fn(connection(pendente));
        estado = pendente;
        Object.assign(outer, connection(estado));
        commits();
        return res;
      } catch (err) { rollbacks(); throw err; }
    }),
  };
  mocks.getDb.mockResolvedValue(outer);
  mocks.lerXml.mockImplementation(async (arquivo: any) => xmlPorId.get(arquivo.id));
  mocks.parseXML.mockImplementation(async (buffer: Buffer) => parsePorConteudo.get(buffer.toString()));
  vi.mocked(readFileSync).mockImplementation(() => Buffer.from("SYNTHETIC-NO-FS") as any);
  mocks.criarXml.mockImplementation(async (tx: any, input: any) => {
    const id = 777;
    xmlPorId.set(id, input.xml);
    await tx.insert(arquivos).values({
      id, estabelecimentoId: 3, convenioId: 55, tipoArquivo: "xml", direcao: "enviado",
      status: "processado", s3Key: "synthetic-new", s3Url: "cofre-xml-fabrica://3/777",
      tamanho: input.xml.length, totalItens: 0, itensProcessados: 0,
    });
    return id;
  });
  mocks.confirmarXml.mockImplementation(async (tx: any, id: number, _: number, __: number, total: number) => {
    await tx.update(arquivos).set({ totalItens: total, itensProcessados: total }).where(eq(arquivos.id, id));
  });
  const prepararEvidencia = async (id = 100) => {
    const lote = await outer.transaction((tx: any) => carregarIntegridadeSadt(tx, identidade(id), { exigirEvidencia: false }));
    await outer.transaction((tx: any) => gravarEvidenciaSadt(tx, lote));
    return caller().revisaoLoteSadt(identidade(id));
  };
  const inputXml = (parseado: any = xmlParseado([{ numeroGuia: "SYN-G1" }])) => {
    const bytes = Buffer.from("SYNTHETIC-NEW-XML");
    parsePorConteudo.set(bytes.toString(), parseado);
    return { hospitalEstabelecimentoId: 3, convenioId: 55, nomeArquivo: "synthetic.xml",
      conteudoBase64: bytes.toString("base64"), contaIdsEsperadasLimpeza: [] as number[] };
  };
  const alterar = (table: any, fn: (rows: any[]) => void) => { fn(rows(estado, table)); Object.assign(outer, connection(estado)); };
  return { outer, commits, rollbacks, dml, prepararEvidencia, inputXml, alterar,
    estado: () => estado, rows: (table: any) => rows(estado, table), xmlPorId };
}
function inputManual(revisao: { revisaoEsperada: string; contaIds: number[] }, arquivo = 777) {
  return { ...identidade(arquivo), ...revisao, metodoEnvioConvenio: "manual" as const,
    protocoloEnvio: "SYN-EXTERNAL-PROT-18029", confirmarEnvioManual: true };
}
function inputRetirada(res: any, ids: number[], acao: "manter_limpeza_sem_lote" | "devolver_faturamento") {
  return {
    contaIds: ids, arquivoConciliadoId: res.arquivoId, revisaoOrigemEsperada: res.revisaoOrigemEsperada,
    revisoesEsperadas: ids.map(id => ({ id, revisao: res.guiasForaDoXml.find((g: any) => g.id === id).revisaoEsperada })), acao,
  };
}
const validacaoConforme = {
  statusAuditoriaRegras: "conforme" as const, totalDivergencias: 0, scoreRisco: 0,
  erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  mocks.getConvenioById.mockImplementation(async (id: number) => ({
    id, estabelecimentoId: 3, nome: "IPASGO sintético", ativo: "sim", registroAns: "123456",
  }));
  mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
  mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined);
  mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
  mocks.contexto.mockResolvedValue({});
  mocks.validarGuia.mockResolvedValue(validacaoConforme);
  mocks.popular.mockResolvedValue({ inseridos: 1 });
});

describe("Setor 5 (Limpeza / Envio) — regressões legadas com contrato SADT seguro", () => {
  it("agrupa guias SADT na Limpeza por hospital, convênio, lote e arquivo XML", async () => {
    const db = criarBancoMock([], { resumoSqlRows: [
      { id: 1, hospitalEstabelecimentoId: 3, hospitalNome: "Hospital sintético", convenioId: 55,
        convenioNome: "Ipasgo sintético", numeroLote: "18029", arquivoXmlFaturamentoId: 100,
        arquivoXmlFinalId: 100, limpezaPorId: null, statusAuditoriaRegras: "pendente",
        totalDivergenciasRegras: 0, totalItensXml: 6, valorFaturadoInicial: "248.90",
        valorFaturadoFinal: "248.90", updatedAt: "2026-11-18T10:00:00.000Z" },
      { id: 2, hospitalEstabelecimentoId: 3, hospitalNome: "Hospital sintético", convenioId: 55,
        convenioNome: "Ipasgo sintético", numeroLote: "18029", arquivoXmlFaturamentoId: 100,
        arquivoXmlFinalId: 100, limpezaPorId: null, statusAuditoriaRegras: "conforme",
        totalDivergenciasRegras: 0, totalItensXml: 5, valorFaturadoInicial: "383.71",
        valorFaturadoFinal: "383.71", updatedAt: "2026-11-18T10:05:00.000Z" },
    ] });
    const res = await caller().resumoLotesSadtLimpeza({ hospitalEstabelecimentoId: 3 });
    expect(res.totalLotes).toBe(1);
    expect(res.totalGuiasSadtLimpeza).toBe(2);
    expect(res.valorTotalSadtLimpeza).toBeCloseTo(632.61, 2);
    expect(res.lotes[0]).toMatchObject({
      hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "18029", arquivoXmlFinalId: 100,
      possuiXmlDisponivelEnvio: true, xmlLimpoReconciliado: false, totalGuias: 2,
      guiasConformes: 1, guiasPendentesRegras: 1, totalItens: 11, contaIds: [1, 2],
    });
    expect(db.dml).toEqual([]);
  });

  it("importa 1 XML SP-SADT, concilia Limpeza + setor anterior autorizado + guia nova e prova a retirada", async () => {
    const db = criarBancoMock([
      criarContaSadt(1, { valorFaturadoInicial: "300.00", valorFaturadoFinal: "300.00" }),
      criarContaSadt(2),
      criarContaSadt(3, { setorAtual: "auditoria_externa", arquivoXmlFaturamentoId: 200,
        arquivoXmlFinalId: 200, valorFaturadoInicial: "410.00", valorFaturadoFinal: "410.00" }),
    ], { perfil: { ...perfilLimpeza, setoresPermitidos: ["limpeza_prontuario", "auditoria_externa"] } });
    const origem = await caller().revisaoLoteSadt(identidade(100));
    const adicionais = await caller().revisoesGuiasAdicionaisSadt({ hospitalEstabelecimentoId: 3, convenioId: 55, contaIds: [3] });
    const res = await caller().importarXmlLimpoLoteSadt({
      ...db.inputXml(xmlParseado([{ numeroGuia: "SYN-G1", valor: 300 },
        { numeroGuia: "SYN-G3", valor: 410 }, { numeroGuia: "SYN-NEW", valor: 190 }])),
      numeroLoteOrigem: "18029", arquivoXmlFinalIdOrigem: 100,
      contaIdsEsperadasLimpeza: origem.contaIds, revisaoOrigemEsperada: origem.revisaoEsperada,
      contasAdicionaisEsperadas: adicionais,
    });
    expect(mocks.criarXml).toHaveBeenCalledTimes(1);
    expect(mocks.confirmarXml).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ sucesso: true, arquivoId: 777, numeroLote: "18029", totalGuiasXml: 3,
      qtdConciliadasLimpeza: 1, qtdPuxadasSetorAnterior: 1, qtdNovasCriadas: 1, valorTotalLote: 900 });
    expect(res.guiasForaDoXml).toHaveLength(1);
    expect(res.guiasForaDoXml[0]).toMatchObject({ id: 2, numeroGuia: "SYN-G2" });
    expect(res.guiasForaDoXml[0].revisaoEsperada).toMatch(/^[a-f0-9]{64}$/);
    expect(db.rows(fabricaContas).find(c => c.id === 2).arquivoXmlFinalId).toBe(100);
    const novasContas = db.rows(fabricaContas).filter(c => c.arquivoXmlFinalId === 777);
    expect(novasContas).toHaveLength(3);
    expect(novasContas.every(c => c.setorAtual === "limpeza_prontuario" && c.tipoAtendimento === "ambulatorio_sadt")).toBe(true);
    expect(novasContas.map(c => c.id).sort()).toEqual([...res.contaIdsDoLoteLimpo].sort());
    const snapshotsNovos = db.rows(contasConvenioResumo).filter(s => s.arquivoHospitalId === 777);
    expect(snapshotsNovos).toHaveLength(3);
    for (const s of snapshotsNovos) {
      expect(s.detalhesRisco.sadt.xmlHash).toBe(hashXmlSadt(db.xmlPorId.get(777)!));
      expect(s.detalhesRisco.sadt.membros.map((m: any) => m.id).sort()).toEqual([...res.contaIdsDoLoteLimpo].sort());
      expect(s.detalhesRisco.sadt.manifesto.guias.map((g: any) => g.numeroGuia)).toEqual(["SYN-G1", "SYN-G3", "SYN-NEW"]);
    }
    expect(db.rows(contasConvenioResumo).find(s => s.id === 1002).detalhesRisco).toMatchObject({
      legadoSintetico: "preservar", sadtRetirada: { contaId: 2, arquivoOrigemId: 100,
        snapshotOrigemId: 1002, arquivoConciliadoId: 777, revisaoOrigem: origem.revisaoEsperada },
    });
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("permite retiradas comprovadas em subsets: manter na Limpeza ou devolver ao Faturamento sem tocar restantes", async () => {
    const db = criarBancoMock([criarContaSadt(1), criarContaSadt(10), criarContaSadt(11), criarContaSadt(12)]);
    const origem = await caller().revisaoLoteSadt(identidade(100));
    const res = await caller().importarXmlLimpoLoteSadt({ ...db.inputXml(), numeroLoteOrigem: "18029",
      arquivoXmlFinalIdOrigem: 100, contaIdsEsperadasLimpeza: origem.contaIds, revisaoOrigemEsperada: origem.revisaoEsperada });
    expect(res.guiasForaDoXml.map(g => g.id)).toEqual([10, 11, 12]);
    const restantesAntes = structuredClone(db.rows(fabricaContas).filter(c => [11, 12].includes(c.id)));
    db.dml.length = 0;
    const manter = inputRetirada(res, [10], "manter_limpeza_sem_lote");
    const mantida = await caller().tratarGuiasRetiradasLoteSadt({ ...manter, motivo: "Pendência sintética para próxima remessa" });
    expect(mantida).toMatchObject({ sucesso: true, totalProcessadas: 1, contaIdsProcessadas: [10] });
    expect(db.rows(fabricaContas).find(c => c.id === 10)).toMatchObject({
      setorAtual: "limpeza_prontuario", numeroLote: null, arquivoXmlFinalId: null, statusSetor: "fila",
    });
    expect(db.rows(fabricaContas).filter(c => [11, 12].includes(c.id))).toEqual(restantesAntes);
    expect(db.dml.filter(d => d.tabela === getTableName(fabricaContas)).map(d => d.ids)).toEqual([[10]]);
    const devolvida = await caller().tratarGuiasRetiradasLoteSadt({
      ...inputRetirada(res, [11], "devolver_faturamento"), motivo: "Falta de autorização sintética",
    });
    expect(devolvida.contaIdsProcessadas).toEqual([11]);
    expect(db.rows(fabricaContas).find(c => c.id === 11)).toMatchObject({
      setorAtual: "faturamento", statusSetor: "devolvido_erro", qtdRetrabalhos: 1,
      numeroLote: null, arquivoXmlFinalId: null,
    });
    expect(db.rows(fabricaErrosConta)).toHaveLength(1);
    expect(db.rows(fabricaErrosConta)[0].fabricaContaId).toBe(11);
    expect(db.rows(fabricaContas).find(c => c.id === 12)).toEqual(restantesAntes.find(c => c.id === 12));
    const antesReplay = hashSadt(db.estado());
    db.dml.length = 0;
    await expect(caller().tratarGuiasRetiradasLoteSadt(manter)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.dml).toEqual([]);
    expect(hashSadt(db.estado())).toBe(antesReplay);
  });

  it("registra 1 protocolo externo para todas as guias revisadas sem transmitir nem enviar guia de arquivo antigo", async () => {
    const db = criarBancoMock([
      criarContaSadt(1, { arquivoXmlFaturamentoId: 777, arquivoXmlFinalId: 777, valorFaturadoInicial: "300.00", valorFaturadoFinal: "300.00" }),
      criarContaSadt(2, { arquivoXmlFaturamentoId: 777, arquivoXmlFinalId: 777, valorFaturadoInicial: "410.00", valorFaturadoFinal: "410.00" }),
      criarContaSadt(3),
    ]);
    await db.prepararEvidencia(777);
    const revisao = await caller().revisaoLoteSadt(identidade(777));
    const retiradaAntes = structuredClone(db.rows(fabricaContas).find(c => c.id === 3));
    db.dml.length = 0;
    const res = await caller().enviarLoteSadtConvenio(inputManual(revisao));
    expect(res).toMatchObject({ sucesso: true, numeroLote: "18029", protocoloEnvio: "SYN-EXTERNAL-PROT-18029",
      totalGuiasEnviadas: 2, valorTotalEnviado: 710 });
    expect(res.mensagem).toContain("Não houve transmissão");
    for (const id of [1, 2]) expect(db.rows(fabricaContas).find(c => c.id === id)).toMatchObject({
      setorAtual: "enviado_convenio", statusSetor: "concluido", protocoloEnvioConvenio: "SYN-EXTERNAL-PROT-18029",
      metodoEnvioConvenio: "manual",
    });
    expect(db.rows(fabricaContas).find(c => c.id === 3)).toEqual(retiradaAntes);
    expect(db.rows(fabricaHistoricoFluxo)).toHaveLength(2);
    expect(db.rows(fabricaHistoricoFluxo).map(h => h.fabricaContaId)).toEqual([1, 2]);
    expect(db.rows(fabricaHistoricoFluxo).every(h => h.observacao.includes("Este endpoint não transmitiu XML"))).toBe(true);
    expect(db.rows(filaEnvioXmlPortal)).toEqual([]);
    expect(db.dml.some(d => d.tabela === getTableName(filaEnvioXmlPortal))).toBe(false);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(mocks.criarXml).not.toHaveBeenCalled();
    expect(mocks.popular).not.toHaveBeenCalled();
  });

  it("justificativa e confirmação não homologam revisão divergente nem permitem success ou DML", async () => {
    const db = criarBancoMock([criarContaSadt(1, { arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777,
      statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1, statusSetor: "em_andamento" })]);
    const revisao = await db.prepararEvidencia(777);
    const antes = hashSadt(db.estado());
    db.dml.length = 0;
    for (const extras of [{}, { permitirComDivergenciaRegra: true,
      justificativaDivergencia: "Justificativa sintética não é homologação de snapshot/itens" }]) {
      await expect(caller().enviarLoteSadtConvenio({ ...inputManual(revisao), ...extras }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(db.dml).toEqual([]);
      expect(hashSadt(db.estado())).toBe(antes);
    }
    expect(db.rows(fabricaContas)[0]).toMatchObject({ setorAtual: "limpeza_prontuario",
      statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1 });
    expect(db.rows(contasConvenioResumo)[0]).toMatchObject({ statusAnalise: "divergente", totalDivergencias: 1 });
    expect(db.rows(contasConvenioItens)[0].statusAnalise).toBe("divergente");
    expect(db.rows(fabricaHistoricoFluxo)).toEqual([]);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("bloqueia perfil sem permissão de Limpeza/Recursos de importar ou confirmar lote SADT válido", async () => {
    const db = criarBancoMock([criarContaSadt(1, { arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777 })], {
      perfil: { cargoSetor: "Recepcionista", setoresPermitidos: ["recepcao"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false },
    });
    // Preparação administrativa da fixture, sem bypass de autorização no endpoint sob teste.
    const lote = await db.outer.transaction((tx: any) => carregarIntegridadeSadt(tx, identidade(777), { exigirEvidencia: false }));
    await db.outer.transaction((tx: any) => gravarEvidenciaSadt(tx, lote));
    const vigente = await db.outer.transaction((tx: any) => carregarIntegridadeSadt(tx, identidade(777)));
    const antes = hashSadt(db.estado());
    db.dml.length = 0;
    await expect(caller().enviarLoteSadtConvenio(inputManual({ revisaoEsperada: vigente.revisao, contaIds: [1] })))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().importarXmlLimpoLoteSadt(db.inputXml(xmlParseado([{ numeroGuia: "SYN-NEW" }]))))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.dml).toEqual([]);
    expect(hashSadt(db.estado())).toBe(antes);
    expect(mocks.criarXml).not.toHaveBeenCalled();
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
});

describe("Legado SADT — guardas de migração de contrato", () => {
  it.each([
    { dimensao: "hospital", diferente: { hospitalEstabelecimentoId: 9 } },
    { dimensao: "convênio", diferente: { convenioId: 66 } },
    { dimensao: "lote", diferente: { numeroLote: "18030" } },
    { dimensao: "arquivo", diferente: { arquivoXmlFinalId: 200 } },
  ])("não agrega grupos de $dimensao diferente mesmo com demais identidades iguais", async ({ diferente }) => {
    mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3, 9]);
    const base = {
      hospitalEstabelecimentoId: 3, hospitalNome: "Hospital sintético", convenioId: 55,
      convenioNome: "IPASGO sintético", numeroLote: "18029", arquivoXmlFaturamentoId: 100,
      arquivoXmlFinalId: 100, limpezaPorId: null, statusAuditoriaRegras: "conforme",
      totalDivergenciasRegras: 0, totalItensXml: 1, valorFaturadoInicial: "10.00",
      valorFaturadoFinal: "10.00", updatedAt: agora,
    };
    // Linhas sintéticas já autorizadas pelo escopo SQL; este caso prova a chave do agrupador.
    const db = criarBancoMock([], {
      perfil: { ...perfilLimpeza, hospitaisPermitidos: [3, 9] },
      resumoSqlRows: [{ id: 1, ...base }, { id: 2, ...base, ...diferente }],
    });
    const res = await caller().resumoLotesSadtLimpeza();
    expect(res.totalLotes).toBe(2);
    expect(res.totalGuiasSadtLimpeza).toBe(2);
    expect(res.valorTotalSadtLimpeza).toBe(20);
    expect(res.lotes.map(l => l.contaIds)).toEqual([[1], [2]]);
    expect(new Set(res.lotes.map(l => l.chaveGrupo)).size).toBe(2);
    expect(res.lotes.every(l => l.totalGuias === 1 && l.valorTotal === 10)).toBe(true);
    expect(db.dml).toEqual([]);
  });
  it.each([
    { confirmarEnvioManual: false }, { protocoloEnvio: "" }, { protocoloEnvio: "PROT-SADT-3-18029" },
  ])("recusa declaração/protocolo permissivo antigo %j sem DML", async extra => {
    const db = criarBancoMock([criarContaSadt(1, { arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777 })]);
    const revisao = await db.prepararEvidencia(777);
    const antes = hashSadt(db.estado());
    db.dml.length = 0;
    await expect(caller().enviarLoteSadtConvenio({ ...inputManual(revisao), ...extra })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.dml).toEqual([]);
    expect(hashSadt(db.estado())).toBe(antes);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it.each(["arquivo", "snapshot", "hash", "manifesto", "revisao"]) (
    "confirmação manual recusa %s divergente sem DML", async tipo => {
      const db = criarBancoMock([criarContaSadt(1, { arquivoXmlFinalId: 777, arquivoXmlFaturamentoId: 777 })]);
      const revisao = await db.prepararEvidencia(777);
      if (tipo === "arquivo") db.alterar(arquivos, a => a[0].status = "pendente");
      if (tipo === "snapshot") db.alterar(contasConvenioResumo, a => a[0].competencia = "2026/10");
      if (tipo === "hash") db.alterar(contasConvenioResumo, a => a[0].detalhesRisco.sadt.xmlHash = "a".repeat(64));
      if (tipo === "manifesto") db.alterar(contasConvenioResumo, a => a[0].detalhesRisco.sadt.membros[0].id = 9999);
      if (tipo === "revisao") db.alterar(fabricaContas, a => a[0].updatedAt = new Date("2026-11-18T09:00:00Z"));
      const antes = hashSadt(db.estado());
      db.dml.length = 0;
      await expect(caller().enviarLoteSadtConvenio(inputManual(revisao))).rejects.toMatchObject({ code: "CONFLICT" });
      expect(db.dml).toEqual([]);
      expect(hashSadt(db.estado())).toBe(antes);
      expect(mocks.adapter).not.toHaveBeenCalled();
    }
  );
  it("guia retirada sem prova JSON persistida é recusada mesmo com revisões sintaticamente válidas", async () => {
    const db = criarBancoMock([criarContaSadt(1), criarContaSadt(2)]);
    const origem = await caller().revisaoLoteSadt(identidade(100));
    const res = await caller().importarXmlLimpoLoteSadt({ ...db.inputXml(), numeroLoteOrigem: "18029",
      arquivoXmlFinalIdOrigem: 100, contaIdsEsperadasLimpeza: origem.contaIds, revisaoOrigemEsperada: origem.revisaoEsperada });
    const input = inputRetirada(res, [2], "manter_limpeza_sem_lote");
    db.alterar(contasConvenioResumo, a => { delete a.find(s => s.id === 1002).detalhesRisco.sadtRetirada; });
    // Revisão atual correta: a recusa deve decorrer da prova ausente, não de hash antigo.
    input.revisoesEsperadas[0].revisao = revisaoContaSadt(
      db.rows(fabricaContas).find(c => c.id === 2), db.rows(contasConvenioResumo).find(s => s.id === 1002)
    );
    const antes = hashSadt(db.estado());
    db.dml.length = 0;
    await expect(caller().tratarGuiasRetiradasLoteSadt(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.dml).toEqual([]);
    expect(hashSadt(db.estado())).toBe(antes);
    expect(db.rows(fabricaContas).find(c => c.id === 2).arquivoXmlFinalId).toBe(100);
  });
  it("perfil apenas Limpeza não reivindica SADT de auditoria por ID explícito", async () => {
    const db = criarBancoMock([criarContaSadt(3, { setorAtual: "auditoria_externa" })]);
    const antes = hashSadt(db.estado());
    await expect(caller().revisoesGuiasAdicionaisSadt({ hospitalEstabelecimentoId: 3, convenioId: 55, contaIds: [3] }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.dml).toEqual([]);
    expect(hashSadt(db.estado())).toBe(antes);
    expect(mocks.criarXml).not.toHaveBeenCalled();
  });
  it.each(["sem-SP-SADT", "prestador-sem-contexto"]) (
    "upload de guia nova rejeita %s antes de criar arquivo/conta", async tipo => {
      const db = criarBancoMock([]);
      const parseado: any = xmlParseado([{ numeroGuia: "SYN-NEW" }]);
      if (tipo === "sem-SP-SADT") parseado.rawData = { guiaResumoInternacao: {} };
      else db.alterar(convenioEstabelecimentoPrestador, a => a.splice(0));
      const antes = hashSadt(db.estado());
      await expect(caller().importarXmlLimpoLoteSadt(db.inputXml(parseado)))
        .rejects.toMatchObject({ code: tipo === "sem-SP-SADT" ? "BAD_REQUEST" : "PRECONDITION_FAILED" });
      expect(db.dml).toEqual([]);
      expect(hashSadt(db.estado())).toBe(antes);
      expect(mocks.criarXml).not.toHaveBeenCalled();
      expect(mocks.adapter).not.toHaveBeenCalled();
    }
  );
});

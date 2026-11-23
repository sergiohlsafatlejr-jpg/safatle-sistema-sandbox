import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  validarGuia: vi.fn(),
  contexto: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  popular: vi.fn(),
  scope: {
    exigirAcessoFabrica: vi.fn(),
    exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(),
    autorizarLoteHospitalar: vi.fn(),
  },
}));
vi.mock("./db", async (original) => ({ ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb, getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/esteiraAmbulatorialService", () => ({
  carregarContextoRegrasConvenioAmbulatorial: mocks.contexto, validarGuiaAmbulatorial: mocks.validarGuia,
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml, confirmarArquivoXmlFabrica: mocks.confirmarXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: mocks.popular }));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { arquivos, faturamentoTiss, xmlItensAuditoriaTiss, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenios, convenioCalendarioFechamento, credenciaisPortais, estabelecimentos, convenioEstabelecimentoPrestador } from "../drizzle/schema";

import { fabricaTipoAtendimentoEnum } from "../drizzle/schema";
import { tiposNoEscopoAtendimento, mesmoTipoReimportacaoAmbulatorialPS } from "../shared/fabricaEscopoAtendimento";

const usuario = { id: 71, role: "user", name: "Faturista sintético", email: "factory161@example.test" };
const caller = (role = "user") => fabricaFaturamentoRouter.createCaller({ user: { ...usuario, role }, req: {}, res: {} } as any);
const identidade = { confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual" as const, protocoloEnvio: "EXT-SYN-778899", hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "MESMO|LOTE", competencia: "2026/10", arquivoXmlFinalId: 100 };
const perfil = { cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };

function conta(id: number, extras: any = {}) {
  return {
    id, hospitalEstabelecimentoId: 3, convenioId: 55, convenioNome: "CONVÊNIO A", numeroGuia: `GUIA-${id}`,
    numeroLote: identidade.numeroLote, tipoAtendimento: "ambulatorio_sadt", dataEntrada: "2026-10-15",
    setorAtual: "faturamento", statusSetor: "concluido", statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 90, arquivoXmlFinalId: 100, contaConvenioResumoId: 1000 + id,
    nomePaciente: "PACIENTE SINTÉTICO", valorFaturadoInicial: "25.00", valorFaturadoFinal: "25.00",
    entradaSetorAtualEm: new Date("2026-10-15T12:00:00Z"), updatedAt: new Date("2026-10-15T12:00:00Z"),
    ...extras,
  };
}
function resumo(c: any, extras: any = {}) {
  return { id: c.contaConvenioResumoId, estabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId,
    numeroConta: c.numeroGuia, numeroLote: c.numeroLote, competencia: "2026/10", origem: "XML", arquivoHospitalId: c.arquivoXmlFinalId, ...extras };
}
function divergente(id: number, extras: any = {}) {
  return conta(id, { statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1, statusSetor: "devolvido_erro", ...extras });
}
function expectedSnapshots(contas: any[]) {
  return contas.map(c => ({ contaId: c.id, arquivoXmlFinalId: c.arquivoXmlFinalId,
    contaConvenioResumoId: c.contaConvenioResumoId, updatedAt: c.updatedAt.toISOString() }));
}
const campos: Record<string, string> = {
  arquivo_id: "arquivoId", estabelecimento_id: "estabelecimentoId",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId", convenio_id: "convenioId", numero_guia: "numeroGuia",
  numero_lote: "numeroLote", arquivo_xml_final_id: "arquivoXmlFinalId", conta_convenio_resumo_id: "contaConvenioResumoId",
  tipo_atendimento: "tipoAtendimento", setor_atual: "setorAtual", status_setor: "statusSetor", status_auditoria_regras: "statusAuditoriaRegras",
  total_divergencias_regras: "totalDivergenciasRegras", updated_at: "updatedAt", fabrica_conta_id: "fabricaContaId",
};
const dialect = new MySqlDialect();
function corresponde(row: any, condition: any) {
  const { sql, params } = dialect.sqlToQuery(condition);
  const regex = /`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi;
  let index = 0;
  for (const match of sql.matchAll(regex)) {
    const quantidade = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + quantidade);
    index += quantidade;
    const value = row[campos[match[1]] || match[1]];
    const normalizar = (v: any) => v instanceof Date ? v.toISOString().slice(0, 19).replace("T", " ")
      : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0, 19).replace("T", " ") : v;
    if (!valores.some(v => normalizar(v) === normalizar(value))) {
      if (!sql.includes(" or ") || !["numero_guia", "numero_conta_hospital", "numero_atendimento"].includes(match[1])) return false;
    }
  }
  if (index !== params.length) throw new Error(`Condição não reconhecida no mock: ${sql}`);
  return true;
}

/** Conexão externa recusa queries de recursos; estado só é publicado no commit. */
function banco(contas: any[], options: { snapshots?: any[]; erroHistorico?: boolean; failCommit?: boolean; stale?: boolean; perfil?: any; falharSatelite?: boolean } = {}) {
  let estado = { contas: structuredClone(contas), snapshots: structuredClone(options.snapshots || contas.map(c => resumo(c))),
    arquivos: [] as any[], financeiros: [] as any[], satelite: [] as any[],
    erros: contas.map(c => ({ fabricaContaId: c.id, hospitalEstabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId, corrigido: "nao" })), historico: [] as any[] };
  const consultas: { tabela: string; sql: string; params: any[]; lock: string }[] = [];
  const escritas: { tabela: string; valores: any }[] = [];
  const commits = vi.fn();
  const rollbacks = vi.fn();
  let nextId = 2000;
  const execute = vi.fn(async () => [[{ observacao: JSON.stringify(options.perfil || perfil) }], []]);
  const outer = {
    execute,
    select: vi.fn(() => { throw new Error("Select de recurso fora da transação"); }),
    update: vi.fn(() => { throw new Error("Update fora da transação"); }),
    insert: vi.fn(() => { throw new Error("Histórico fora da transação"); }),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
      const pendente = structuredClone(estado);
      function rows(table: any) {
        return table === arquivos ? pendente.arquivos : table === faturamentoTiss ? pendente.financeiros : table === xmlItensAuditoriaTiss ? pendente.satelite : table === fabricaContas ? pendente.contas : table === contasConvenioResumo ? pendente.snapshots : table === fabricaErrosConta ? pendente.erros : table === convenioEstabelecimentoPrestador ? [{ estabelecimentoId: 3, convenioId: 55, tipoPrestador: "proprio", ativo: "sim", codigoPrestador: "SINTETICO" }] : table === credenciaisPortais ? [] : [];
      }
      const tx = {
        execute,
        select: () => ({ from: (table: any) => {
          let condition: any, max = Infinity;
          const q: any = { where: (c: any) => { condition = c; return q; }, limit: (n: number) => { max = n; return q; },
            for: (lock: string) => { consultas.push({ tabela: getTableName(table), ...dialect.sqlToQuery(condition), lock }); return q; },
            then: (ok: any, fail: any) => Promise.resolve(structuredClone(rows(table).filter(r => corresponde(r, condition)).slice(0, max))).then(ok, fail) };
          return q;
        } }),
        delete: (table: any) => ({ where: async (condition: any) => {
          const target = rows(table), kept = target.filter(r => !corresponde(r, condition));
          target.splice(0, target.length, ...kept);
        } }),
        update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
          escritas.push({ tabela: getTableName(table), valores: structuredClone(values) });
          if (table === fabricaContas && options.stale) return [{ affectedRows: 0 }];
          const encontrados = rows(table).filter(r => corresponde(r, condition));
          encontrados.forEach(row => Object.assign(row, values));
          return [{ affectedRows: encontrados.length }];
        } }) }),
        insert: (table: any) => ({ values: async (values: any) => {
          escritas.push({ tabela: getTableName(table), valores: structuredClone(values) });
          if (table === xmlItensAuditoriaTiss && options.falharSatelite) throw new Error("SATELLITE_INSERT_FAIL");
          if (table === fabricaHistoricoFluxo && options.erroHistorico) throw new Error("Falha sintética de histórico");
          const id = ++nextId;
          const lista = Array.isArray(values) ? values : [values];
          if (table === arquivos) pendente.arquivos.push(...lista);
          if (table === faturamentoTiss) pendente.financeiros.push(...lista);
          if (table === xmlItensAuditoriaTiss) pendente.satelite.push(...lista);
          if (table === fabricaContas) pendente.contas.push(...lista.map(v => ({ id, updatedAt: new Date(), ...v })));
          if (table === contasConvenioResumo) pendente.snapshots.push(...lista.map(v => ({ id, ...v })));
          if (table === fabricaHistoricoFluxo) pendente.historico.push(...lista);
          if (table === fabricaErrosConta) pendente.erros.push(...lista);
          return [{ insertId: id }];
        } }),
      };
      try {
        const result = await fn(tx);
        if (options.failCommit) throw new Error("COMMIT_INDETERMINADO");
        estado = pendente;
        commits();
        return result;
      } catch (e) { rollbacks(); throw e; }
    }),
  };
  let arquivoIdFixture = 199;
  mocks.criarXml.mockImplementation(async (tx: any) => {
    const id = ++arquivoIdFixture;
    await tx.insert(arquivos).values({ id, estabelecimentoId: 3, convenioId: 55 });
    return id;
  });
  mocks.getDb.mockResolvedValue(outer);
  return { outer, consultas, escritas, commits, rollbacks, estado: () => estado };
}
const importInput = { hospitalEstabelecimentoId: 3, convenioId: 55, nomeArquivo: "synthetic.xml", numeroLoteManual: identidade.numeroLote,
  conteudoBase64: Buffer.from("<synthetic/>").toString("base64"), enviarDiretoSeConforme: false };
const validacaoConforme = { statusAuditoriaRegras: "conforme", totalDivergencias: 0, scoreRisco: 0, erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  mocks.getConvenioById.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome: `CONVÊNIO ${id}`, registroAns: "123456", ativo: "sim" }));
  mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
  mocks.scope.exigirHospitalProprietario.mockImplementation(async (_u, hospital) => {
    if (hospital !== 3) throw new TRPCError({ code: "FORBIDDEN", message: "Hospital sintético não autorizado" });
  });
  mocks.scope.resolverHospitaisAutorizados.mockImplementation(async (_u, hospital) => {
    if (hospital != null && hospital !== 3 && hospital !== 2160001) throw new TRPCError({ code: "FORBIDDEN", message: "Hospital sintético não autorizado" });
    return [3];
  });
  mocks.scope.autorizarLoteHospitalar.mockImplementation(async (_u, contas) => {
    if (contas.some((c: any) => c.hospitalEstabelecimentoId !== 3)) throw new TRPCError({ code: "FORBIDDEN" });
  });
  mocks.parseXML.mockResolvedValue({ success: true, procedimentos: [{ codigo: "40304361", quantidade: 1, valorUnitario: 25, valorTotal: 25,
    guiaNumero: "GUIA-1", pacienteNome: "PACIENTE SINTÉTICO", pacienteCarteirinha: "SINTETICA", dataExecucao: new Date("2026-10-15T12:00:00Z"), codigoPrestadorExecutante: "SINTETICO" }] });
  mocks.contexto.mockResolvedValue({});
  mocks.validarGuia.mockResolvedValue(validacaoConforme);
  mocks.criarXml.mockResolvedValue(200);
  mocks.confirmarXml.mockResolvedValue(undefined);
  mocks.popular.mockResolvedValue({ inseridos: 1 });
});


afterEach(() => vi.useRealTimers());
function linha(id: number, tipo = "internacao", extras: any = {}) {
  return { id, hospital_estabelecimento_id: 3, convenio_id: 55, tipo_atendimento: tipo,
    data_entrada: "2026-11-05", data_alta: "2026-11-10", data_recebimento_safatle: "2026-11-12 08:00:00",
    competencia_faturamento: id % 2 ? "2026-11" : null, setor_atual: "faturamento", status_setor: "fila",
    responsavel_atual_id: 71, valor_faturado_inicial: "10.00", nome_paciente: "SYN", numero_guia: `SYN-${id}`,
    created_at: "2026-11-12 08:00:00", updated_at: "2026-11-12 08:00:00", ...extras };
}
/** Tiny offline SQL adapter: evaluates parametrized AND filters instead of returning fixed expected results.
 * No DB engine/network. It rejects unknown SQL in resource selects and DML in read-only fixtures.
 */
function leitura(options: any = {}) {
  const rows = options.rows ?? [linha(1), linha(2, "pronto_socorro"), linha(3, "ambulatorio_sadt"),
    linha(4, "hospital_dia"), linha(5, "cirurgico"), linha(6, "internacao", { hospital_estabelecimento_id: 4 }),
    linha(7, "internacao", { setor_atual: "auditoria_interna" }), linha(8, "internacao", { convenio_id: null })];
  const queries: any[] = [], contexts: any[] = [];
  function selected(q: any) {
    if (/\bFALSE\b/.test(q.sql)) return [];
    const checks: ((r: any) => boolean)[] = [];
    // Match bind groups, including non-filter parameters, to preserve the exact parameter index.
    let index = 0;
    for (const m of q.sql.matchAll(/([\w.`]+)\s*(IN|=|!=|>=|<=|LIKE)\s*(\([^)]*\)|\?)/gi)) {
      const n = (m[3].match(/\?/g) || []).length;
      const values = q.params.slice(index, index + n); index += n;
      const name = m[1].replace(/`/g, "").split(".").at(-1)!;
      if (!n || !["hospital_estabelecimento_id", "setor_atual", "tipo_atendimento", "convenio_id", "status_setor", "responsavel_atual_id", "id"].includes(name)) continue;
      checks.push(r => m[2].toUpperCase() === "!=" ? !values.includes(r[name]) : values.includes(r[name]));
    }
    return rows.filter((r: any) => checks.every(check => check(r)));
  }
  const db: any = {
    select: vi.fn(() => ({ from: (table: any) => {
      let pred: any;
      const q: any = { where: (p: any) => { pred = dialect.sqlToQuery(p); return q; }, limit: () => q,
        then: (ok: any, no: any) => {
          const name = getTableName(table); contexts.push({ name, pred });
          if (![convenios, convenioCalendarioFechamento, contasConvenioResumo, contasConvenioItens, credenciaisPortais, fabricaHistoricoFluxo].includes(table)) throw new Error("UNEXPECTED_READ_SELECT");
          const data = table === convenios ? [{ id: 55, registroAns: "123456", estabelecimentoId: 3, modoFechamento: "regra_fixa", periodicidadeFechamento: "mensal", diaFechamento1: 20 }]
            : table === convenioCalendarioFechamento && options.mismatch ? [{ convenioId: 55, estabelecimentoId: 4, competencia: "2026-11", janela: 1, dataFechamento: "2026-11-15" }] : [];
          return (options.failContext ? Promise.reject(new Error("SYN_CONTEXT_FAIL")) : Promise.resolve(data)).then(ok, no);
        } }; return q;
    } })),
    execute: vi.fn(async (query: any) => {
      const q = dialect.sqlToQuery(query); queries.push(q);
      if (/^\s*(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP)/i.test(q.sql)) throw new Error("DML_FORBIDDEN_READ_FIXTURE");
      if (q.sql.includes("competencia = 'PERFIL'")) return [[{ observacao: JSON.stringify(options.perfil ?? perfil) }], []];
      if (q.sql.includes("FROM fabrica_metas")) return [[], []];
      const data = selected(q);
      if (q.sql.includes("fc.*")) return [data, []];
      if (q.sql.includes("GROUP BY setor_atual")) return [[{ setor: "faturamento", totalContas: data.length, valorTotal: data.length * 10 }], []];
      if (q.sql.includes("as competencia") && q.sql.includes("totalGuias")) return [[], []];
      if (q.sql.includes("COUNT(*) as totalRecebidas")) return [[{ totalRecebidas: data.length, valorTotalFaturado: data.length * 10 }], []];
      if (q.sql.includes("COUNT(*) as minhasEmAndamento")) return [[{ minhasEmAndamento: data.length }], []];
      if (q.sql.includes("fc.id,") && q.sql.includes("as valorConta")) return [data.map((r: any) => ({ id: r.id, hospitalId: r.hospital_estabelecimento_id,
        convenioId: r.convenio_id, hospitalNome: "SYN", convenioNome: "SYN", dataEntrada: r.data_entrada, dataAlta: r.data_alta,
        dataRecebimentoSafatle: r.data_recebimento_safatle, setorAtual: r.setor_atual, valorConta: 10 })), []];
      return [[], []];
    }),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, rows, queries, contexts };
}

describe("PR226 escopo por AND no caller real, preservando ciclo0147 e autorização", () => {
  it("helper mantém todos, interseção e seleção vazia fail-closed", () => {
    expect(tiposNoEscopoAtendimento(fabricaTipoAtendimentoEnum)).toEqual([...fabricaTipoAtendimentoEnum]);
    expect(tiposNoEscopoAtendimento(fabricaTipoAtendimentoEnum, "hospitalar")).toEqual(["internacao", "hospital_dia", "cirurgico"]);
    expect(tiposNoEscopoAtendimento(fabricaTipoAtendimentoEnum, "hospitalar", ["pronto_socorro"])).toEqual([]);
    expect(tiposNoEscopoAtendimento(fabricaTipoAtendimentoEnum, "todos", [])).toEqual([]);
    expect(mesmoTipoReimportacaoAmbulatorialPS("pronto_socorro", "ambulatorio_sadt")).toBe(false);
  });
  it.each(["listarContas", "resumoSetores", "relatoriosGerenciais", "meuDesempenhoSetor"] as const)("%s rejeita tipo/escopo inventado no schema antes de ler DB", async endpoint => {
    leitura();
    for (const invalid of [{ escopoAtendimento: "inventado" }, { tiposAtendimento: ["internacao", "injetado"] }]) {
      await expect((caller()[endpoint] as any)({ ...invalid })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("lista combina tipo, setor, hospital e convênio antes do total/paginação; todos é compatível", async () => {
    leitura();
    const todos = await caller().listarContas({ hospitalEstabelecimentoId: 3 }); expect(todos.total).toBe(6);
    const hosp = await caller().listarContas({ hospitalEstabelecimentoId: 3, escopoAtendimento: "hospitalar", convenioId: 55, pageSize: 1, page: 2 });
    expect(hosp.total).toBe(3); expect(hosp.totalPages).toBe(3); expect(hosp.contas.map(c => c.id)).toEqual([4]);
    const ps = await caller().listarContas({ escopoAtendimento: "ambulatorial_ps", tiposAtendimento: ["pronto_socorro"] });
    expect(ps.contas.map(c => c.id)).toEqual([2]);
    const none = await caller().listarContas({ escopoAtendimento: "hospitalar", tiposAtendimento: ["pronto_socorro"] }); expect(none.total).toBe(0);
    const empty = await caller().listarContas({ tiposAtendimento: [] }); expect(empty.total).toBe(0);
    const singular = await caller().listarContas({ escopoAtendimento: "hospitalar", tipoAtendimento: "pronto_socorro" }); expect(singular.total).toBe(0);
  });
  it.each(["listarContas", "resumoSetores", "relatoriosGerenciais", "meuDesempenhoSetor"] as const)("%s preserva todos sem seleção e sem restringir estados legados por tipo", async endpoint => {
    const rows = [linha(1), linha(9, "legado_desconhecido"), linha(11, "internacao", { tipo_atendimento: null }),
      linha(13, "internacao", { hospital_estabelecimento_id: 4 })];
    const f = leitura({ rows });
    for (const escopoAtendimento of [undefined, "todos"]) {
      const out = await (caller("admin")[endpoint] as any)({ escopoAtendimento, competencia: "2026-11", hospitalEstabelecimentoId: 3 });
      if (endpoint === "listarContas") expect(out.contas.map((c: any) => c.id)).toEqual([1, 9, 11]);
    }
    expect(f.queries.some(q => /FROM fabrica_contas/.test(q.sql))).toBe(true);
    // A condição de tipo no CASE do KPI não pode restringir a população no WHERE.
    expect(f.queries.every(q => !/tipo_atendimento\s+IN\s*\(/i.test(q.sql.slice(q.sql.lastIndexOf("WHERE "))))).toBe(true);
    const filtered = await caller("admin").listarContas({ escopoAtendimento: "todos", tiposAtendimento: ["internacao"] });
    expect(filtered.contas.map(c => c.id)).toEqual([1]);
    expect((await caller("admin").listarContas({ tiposAtendimento: [] })).total).toBe(0);
  });
  it("admin ainda recebe hospital finito e escopo atendimento, mas seu legado mantém todos os setores", async () => {
    leitura();
    const out = await caller("admin").listarContas({ hospitalEstabelecimentoId: 3, escopoAtendimento: "hospitalar" });
    expect(out.contas.map(c => c.id)).toEqual([1, 4, 5, 7, 8]); expect(out.contas.every(c => c.hospitalEstabelecimentoId === 3)).toBe(true);
  });
  it("hospital/setor negados e perfil vazio nunca são ampliados pelo tipo", async () => {
    leitura(); await expect(caller().listarContas({ hospitalEstabelecimentoId: 4, escopoAtendimento: "todos" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().listarContas({ setorAtual: "auditoria_interna", escopoAtendimento: "hospitalar" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    leitura({ perfil: { ...perfil, setoresPermitidos: [] } }); expect((await caller().listarContas({ escopoAtendimento: "todos" })).total).toBe(0);
    leitura({ perfil: { ...perfil, hospitaisPermitidos: [4] } }); expect((await caller().listarContas({ escopoAtendimento: "todos" })).total).toBe(0);
  });
  it("competência ativa é avaliada antes de paginar e agregar, persistida e NULL rolam para dezembro", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-23T10:00:00Z"));
    const f = leitura({ rows: [linha(1), linha(2, "internacao"), linha(3, "pronto_socorro")] });
    expect((await caller().listarContas({ escopoAtendimento: "hospitalar", competenciaFaturamento: "2026-11" })).total).toBe(0);
    const dec = await caller().listarContas({ escopoAtendimento: "hospitalar", competenciaFaturamento: "2026-12", pageSize: 1, page: 2 });
    expect(dec.total).toBe(2); expect(dec.contas.map(c => c.id)).toEqual([2]); expect(dec.contas[0].competenciaFaturamento).toBe("2026-12");
    const summary = await caller().resumoSetores({ escopoAtendimento: "hospitalar", competenciaFaturamento: "2026-12" }); expect(summary.totalGeralContas).toBe(2);
    const aggregate = f.queries.find(q => q.sql.includes("GROUP BY setor_atual")); expect(aggregate.params).toEqual(expect.arrayContaining([1, 2])); expect(aggregate.params.slice(-2)).toEqual([1, 2]);
    expect(f.contexts.every(c => c.pred)).toBe(true); expect(f.contexts.find(c => c.name === getTableName(convenios)).pred.params).toContain(3);
    expect(f.queries.filter(q => q.sql.includes("fc.*")).every(q => !q.sql.includes("LIMIT") && !q.sql.includes("competencia_faturamento ="))).toBe(true);
  });
  it.each(["failContext", "mismatch"])("contexto %s falha fechado sem default fictício", async flag => {
    leitura({ [flag]: true }); await expect(caller().listarContas({ escopoAtendimento: "hospitalar" })).rejects.toThrow(flag === "mismatch" ? "Calendário inconsistente" : "SYN_CONTEXT_FAIL");
  });
  it("relatórios e desempenho pessoal filtram contas, histórico/erros por proprietário e tipo sem poluir com PS", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-23T10:00:00Z"));
    const f = leitura();
    const r = await caller("admin").relatoriosGerenciais({ hospitalEstabelecimentoId: 3, escopoAtendimento: "hospitalar", competencia: "2026-12" });
    expect(r.resumoFechamentoCiclo.competenciaAtivaQtd).toBe(4);
    const personal = await caller().meuDesempenhoSetor({ hospitalEstabelecimentoId: 3, escopoAtendimento: "hospitalar" }); expect(personal.minhasEmAndamento).toBe(4);
    const related = f.queries.filter(q => /FROM fabrica_(historico_fluxo|erros_conta)/.test(q.sql)); expect(related.length).toBeGreaterThan(3);
    for (const q of related) { expect(q.sql.includes("EXISTS") || q.sql.includes("INNER JOIN fabrica_contas")).toBe(true); expect(q.sql).toContain(".hospital_estabelecimento_id"); expect(q.params).not.toContain("pronto_socorro"); expect(q.params).not.toContain("ambulatorio_sadt"); }
  });
  it.each(["todos", "pronto_socorro", "ambulatorio_sadt"] as const)("resumo lotes %s mantém hospital/setor e agrupa por tipo", async tipoAtendimento => {
    const f = leitura(); await caller().resumoLotesAmbulatoriais({ tipoAtendimento, hospitalEstabelecimentoId: 3, convenioId: 55 });
    const q = f.queries.find(q => q.sql.includes("GROUP BY") && q.sql.includes("snap.competencia"));
    expect(q.params).toContain(3); expect(q.params).toContain("faturamento"); expect(q.params).toContain(55); expect(q.sql).toContain("fc.tipo_atendimento as tipoAtendimento");
    expect(q.params.filter((p: any) => ["pronto_socorro", "ambulatorio_sadt"].includes(p))).toEqual(tipoAtendimento === "todos" ? ["pronto_socorro", "ambulatorio_sadt"] : [tipoAtendimento]);
  });
});

describe("PR226 PS — transação, arquivo global 1:1 TISS, identidade/revisão e SADT manual restaurado", () => {
  it.each(["pronto_socorro", "ambulatorio_sadt"] as const)("duas guias %s importam financeiro e satélite com sequência única por arquivo", async tipoAtendimento => {
    const db = banco([]);
    mocks.parseXML.mockResolvedValue({ success: true, procedimentos: [1, 2].map(id => ({ codigo: "40304361", guiaNumero: `GUIA-${id}`, pacienteNome: "SYN", quantidade: 1, valorUnitario: 25, valorTotal: 25, dataExecucao: new Date("2026-10-15T12:00:00Z"), codigoPrestadorExecutante: "SYN" })) });
    const out = await caller().importarLoteAmbulatorialXml({ ...importInput, tipoAtendimento, entradaPuraSemComparativos: true });
    expect(out.totalCriadas).toBe(2); expect(db.estado().contas.map(c => c.tipoAtendimento)).toEqual([tipoAtendimento, tipoAtendimento]);
    expect(db.estado().financeiros.map(i => i.sequencialItem)).toEqual([1, 2]); expect(db.estado().satelite.map(i => i.sequencialItem)).toEqual([1, 2]);
    expect(db.estado().historico.every(h => h.usuarioId === 71)).toBe(true); expect(db.commits).toHaveBeenCalledOnce();
    expect(db.estado().contas.every(c => c.statusAuditoriaRegras === "pendente" && c.setorAtual === "faturamento")).toBe(true);
  });
  it.each(["pronto_socorro", "ambulatorio_sadt"] as const)("reimportação %s preserva tipo, XML original e só altera snapshot vigente", async tipoAtendimento => {
    const a = divergente(1, { tipoAtendimento }); const db = banco([a]);
    expect(await caller().importarLoteAmbulatorialXml({ ...importInput, tipoAtendimento })).toMatchObject({ totalAtualizadas: 1 });
    expect(db.estado().contas[0]).toMatchObject({ tipoAtendimento, arquivoXmlFaturamentoId: 90, arquivoXmlFinalId: 200 });
  });
  it.each([["pronto_socorro", "ambulatorio_sadt"], ["ambulatorio_sadt", "pronto_socorro"]] as const)("reimportação %s→%s recusa antes de cofre e DML", async (old, next) => {
    const a = divergente(1, { tipoAtendimento: old }); const db = banco([a]);
    await expect(caller().importarLoteAmbulatorialXml({ ...importInput, tipoAtendimento: next })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.estado().contas[0]).toEqual(a); expect(mocks.criarXml).not.toHaveBeenCalled(); expect(db.escritas).toEqual([]);
  });
  it("ANS manual divergente e múltiplos ANS não contornam identidade", async () => {
    const db = banco([]); const p = { codigo: "SYN", guiaNumero: "GUIA-1", quantidade: 1, valorTotal: 1, registroANS: "222222" };
    mocks.parseXML.mockResolvedValue({ success: true, procedimentos: [p], registrosANS: ["222222"] });
    await expect(caller().importarLoteAmbulatorialXml({ ...importInput, tipoAtendimento: "pronto_socorro" })).rejects.toThrow("ANS");
    mocks.parseXML.mockResolvedValue({ success: true, procedimentos: [p], registrosANS: ["222222", "123456"] });
    await expect(caller().importarLoteAmbulatorialXml(importInput)).rejects.toThrow("distintos"); expect(db.escritas).toEqual([]); expect(mocks.criarXml).not.toHaveBeenCalled();
  });
  it("PS revisa com snapshot esperado e autor real, sem converter nem liberar SADT irmã", async () => {
    const ps = divergente(1, { tipoAtendimento: "pronto_socorro" }); const sadt = conta(2);
    const db = banco([ps, sadt]);
    const out = await caller().justificarELiberarGuiasAmbulatoriais({ contaIds: [1], expectedSnapshots: expectedSnapshots([ps]), confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "EXT-SYN-778899", justificativa: "Justificativa sintética", enviarAoConvenioAgora: false });
    expect(out.totalRevisadas).toBe(1); expect(db.estado().contas[0]).toMatchObject({ tipoAtendimento: "pronto_socorro", statusAuditoriaRegras: "revisado", auditorInternoId: 71 }); expect(db.estado().contas[1]).toEqual(sadt);
  });
  it("PS liberação escopada não mistura SADT e recusa pendente/stale/setor sem escrita", async () => {
    const ps = conta(1, { tipoAtendimento: "pronto_socorro" }); const sadt = conta(2);
    const db = banco([ps, sadt]);
    expect(await caller().liberarLoteAmbulatorialEnvio({ ...identidade, tipoAtendimento: "pronto_socorro" })).toMatchObject({ totalLiberadas: 1 });
    expect(db.estado().contas[0].tipoAtendimento).toBe("pronto_socorro"); expect(db.estado().contas[1]).toEqual(sadt);
    for (const extra of [{ statusAuditoriaRegras: "pendente" }, { setorAtual: "auditoria_interna" }]) {
      const denied = banco([conta(1, { tipoAtendimento: "pronto_socorro", ...extra })]);
      await expect(caller().liberarLoteAmbulatorialEnvio({ ...identidade, tipoAtendimento: "pronto_socorro" })).rejects.toThrow(); expect(denied.escritas).toEqual([]);
    }
    const stale = banco([ps], { stale: true }); await expect(caller().liberarLoteAmbulatorialEnvio({ ...identidade, tipoAtendimento: "pronto_socorro" })).rejects.toMatchObject({ code: "CONFLICT" }); expect(stale.commits).not.toHaveBeenCalled();
  });
  it("snapshot esperado PS alterado aborta e falha de histórico/commit desfaz estado", async () => {
    const ps = divergente(1, { tipoAtendimento: "pronto_socorro" });
    const db = banco([ps]);
    await expect(caller().justificarELiberarGuiasAmbulatoriais({ contaIds: [1], expectedSnapshots: [{ ...expectedSnapshots([ps])[0], arquivoXmlFinalId: 999 }], confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "EXT-SYN-778899", justificativa: "SYN", enviarAoConvenioAgora: false })).rejects.toMatchObject({ code: "CONFLICT" }); expect(db.escritas).toEqual([]);
    for (const option of ["erroHistorico", "failCommit"] as const) {
      const f = banco([ps], { [option]: true }); const before = structuredClone(f.estado());
      await expect(caller().justificarELiberarGuiasAmbulatoriais({ contaIds: [1], expectedSnapshots: expectedSnapshots([ps]), confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual", protocoloEnvio: "EXT-SYN-778899", justificativa: "SYN", enviarAoConvenioAgora: false })).rejects.toThrow(); expect(f.estado()).toEqual(before); expect(f.outer.transaction).toHaveBeenCalledOnce();
    }
  });
  it.each(["limpeza_prontuario", "enviado_convenio"])("XML limpo legado recusa PS homônima em %s explicitamente e sem conversão", async setorAtual => {
    const ps = conta(1, { tipoAtendimento: "pronto_socorro", setorAtual });
    const db = banco([ps], { perfil: { ...perfil, setoresPermitidos: ["limpeza_prontuario"] } });
    mocks.parseXML.mockResolvedValue({ success: true, registrosANS: ["123456"], procedimentos: [{ codigo: "SYN", guiaNumero: "GUIA-1", numeroLote: identidade.numeroLote, registroANS: "123456", dataExecucao: new Date("2026-10-15T12:00:00Z"), codigoPrestadorExecutante: "SINTETICO" }],
      rawData: { mensagemTISS: { prestadorParaOperadora: { loteGuias: { numeroLote: identidade.numeroLote, guiasTISS: { "guiaSP-SADT": { cabecalhoGuia: { numeroGuiaPrestador: "GUIA-1" } } } } } } } });
    await expect(caller().importarXmlLimpoLoteSadt(importInput)).rejects.toThrow("exclusivo de SADT");
    expect(db.escritas).toEqual([]); expect(mocks.criarXml).not.toHaveBeenCalled(); expect(db.estado().contas[0]).toEqual(ps);
  });
  it("RPCs de revisão SADT existem e envio não transmite nem gera protocolo artificial", async () => {
    const input = { ...identidade, protocoloEnvio: undefined, contaIds: [1], revisaoEsperada: "a".repeat(64) };
    expect(typeof caller().revisaoLoteSadt).toBe("function"); expect(typeof caller().revisoesGuiasAdicionaisSadt).toBe("function");
    for (const method of ["rpa_portal", "webservice_tiss"] as const) await expect(caller().enviarLoteSadtConvenio({ ...input, metodoEnvioConvenio: method })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    for (const extra of [{ confirmarEnvioManual: false, protocoloEnvio: "SYN-EXT" }, { confirmarEnvioManual: true, protocoloEnvio: "PROT-SADT-FAKE" }, { confirmarEnvioManual: true }]) await expect(caller().enviarLoteSadtConvenio({ ...input, ...extra })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});

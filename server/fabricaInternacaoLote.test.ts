import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  compararContaComPadroes: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  lerXml: vi.fn(),
  popular: vi.fn(),
  persistirCatalogo: vi.fn(),
  sequencialItem: vi.fn((idx: number) => idx + 1),
  scope: {
    exigirAcessoFabrica: vi.fn(),
    exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(),
    autorizarLoteHospitalar: vi.fn(),
  },
}));

vi.mock("./db", async (original) => ({
  ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb,
  getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({
  ...mocks.scope,
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
}));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/comparadorPadroes", () => ({
  compararContaComPadroes: mocks.compararContaComPadroes,
  executarComparacaoESalvar: vi.fn(),
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml,
  confirmarArquivoXmlFabrica: mocks.confirmarXml,
  lerXmlFabricaProtegido: mocks.lerXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: mocks.popular,
}));
vi.mock("./catalogoBrasindiceSimproService", () => ({
  persistirXmlItensAuditoriaTissEmTransacao: mocks.persistirCatalogo,
  sequencialItemTissPorArquivo: mocks.sequencialItem,
}));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { hashXmlSadt } from "./fabricaSadtIntegridade";
import {
  calcularValoresItemInternacao,
  manifestoXmlInternacao,
  revisaoLoteInternacao,
  valorEfetivoContaInternacao,
} from "./fabricaInternacaoLoteIntegridade";
import {
  arquivos,
  contasConvenioItens,
  contasConvenioResumo,
  convenios,
  credenciaisPortais,
  fabricaContas,
  fabricaErrosConta,
  fabricaHistoricoFluxo,
  faturamentoTiss,
} from "../drizzle/schema";

const usuario = {
  id: 91,
  role: "admin",
  name: "Operador Internação IPASGO",
  email: "internacao@safatle.test",
};

const caller = () =>
  fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);

const perfilCompleto = {
  cargoSetor: "Faturamento e Limpeza",
  setoresPermitidos: [
    "recepcao",
    "faturamento",
    "auditoria_interna",
    "auditoria_externa",
    "limpeza_prontuario",
    "recursos",
  ],
  hospitaisPermitidos: [3],
  verRelatoriosGerenciais: true,
};

const now = new Date("2026-11-18T08:00:00Z");

function criarContaInternacao(id: number, extras: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroAtendimento: `ATEND-${id}`,
    numeroContaHospital: `30050${id}`,
    numeroGuia: `30050${id}`,
    numeroLote: "88450",
    senhaAutorizacao: `SENHA-${id}`,
    tipoAtendimento: "internacao",
    dataEntrada: "2026-11-01",
    dataAlta: "2026-11-10",
    dataRecebimentoSafatle: "2026-11-12 08:00:00",
    setorAtual: "limpeza_prontuario",
    statusSetor: "concluido",
    statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 100 + id,
    arquivoXmlFinalId: 901,
    contaConvenioResumoId: 2000 + id,
    nomePaciente: `Paciente Internação ${id}`,
    valorFaturadoInicial: "4500.00",
    valorFaturadoFinal: "4500.00",
    totalItensXml: 1,
    qtdRetrabalhos: 0,
    faturistaId: 42,
    faturistaNome: "Faturista Hospital",
    protocoloEnvioConvenio: null,
    metodoEnvioConvenio: null,
    dataEnvioConvenio: null,
    entradaSetorAtualEm: now,
    updatedAt: now,
    ...extras,
  };
}

function criarXmlParseInternacao(
  guias: Array<{
    guiaNumero: string;
    pacienteNome?: string;
    codigo?: string;
    quantidade?: number | string;
    valorUnitario?: number | string;
    valorTotal?: number | string | null;
  }>,
  numeroLote = "88450",
  registroANS = "417548",
) {
  const procedimentos = guias.map((g) => ({
    guiaNumero: g.guiaNumero,
    numeroLote,
    registroANS,
    pacienteNome: g.pacienteNome ?? "PACIENTE SINTETICO",
    codigo: g.codigo ?? "10101012",
    descricao: "DIARIA INTERNADO",
    quantidade: g.quantidade ?? 1,
    valorUnitario: g.valorUnitario ?? 4500,
    ...(g.valorTotal !== undefined ? { valorTotal: g.valorTotal } : { valorTotal: 4500 }),
    dataExecucao: "2026-11-02",
    codigoTabela: "22",
    dadosExtras: {
      quantidadeExecutada: g.quantidade ?? 1,
      valorUnitario: g.valorUnitario ?? 4500,
      ...(g.valorTotal !== undefined ? { valorTotal: g.valorTotal } : { valorTotal: 4500 }),
    },
  }));
  return {
    success: true,
    registrosANS: [registroANS],
    guias: guias.map((g) => ({ guiaNumero: g.guiaNumero, registroANS })),
    procedimentos,
    rawData: {
      mensagemTISS: {
        cabecalho: { destino: { registroANS } },
        prestadorParaOperadora: {
          loteGuias: {
            numeroLote,
            guiasTISS: {
              guiaResumoInternacao: guias.map((g) => ({
                cabecalhoGuia: { numeroGuiaPrestador: g.guiaNumero },
              })),
            },
          },
        },
      },
    },
  };
}

const campos: Record<string, string> = {
  id: "id",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId",
  convenio_id: "convenioId",
  convenioId: "convenioId",
  estabelecimentoId: "estabelecimentoId",
  estabelecimento_id: "estabelecimentoId",
  numero_guia: "numeroGuia",
  numero_lote: "numeroLote",
  arquivo_xml_faturamento_id: "arquivoXmlFaturamentoId",
  arquivo_xml_final_id: "arquivoXmlFinalId",
  arquivoHospitalId: "arquivoHospitalId",
  arquivo_hospital_id: "arquivoHospitalId",
  arquivoId: "arquivoId",
  arquivo_id: "arquivoId",
  conta_convenio_resumo_id: "contaConvenioResumoId",
  tipo_atendimento: "tipoAtendimento",
  setor_atual: "setorAtual",
  status_setor: "statusSetor",
  status_auditoria_regras: "statusAuditoriaRegras",
  total_divergencias_regras: "totalDivergenciasRegras",
  updated_at: "updatedAt",
  fabrica_conta_id: "fabricaContaId",
  corrigido: "corrigido",
};

const dialect = new MySqlDialect();
function normalizarVal(v: any) {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)) {
    return v.slice(0, 19).replace("T", " ");
  }
  return v;
}

function corresponde(row: any, condition: any): boolean {
  if (!condition) return true;
  const { sql, params } = dialect.sqlToQuery(condition);
  const regex = /`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi;
  let index = 0;
  for (const match of sql.matchAll(regex)) {
    const qtd = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + qtd);
    index += qtd;
    const prop = campos[match[1]] || match[1];
    const value = row[prop];
    if (!valores.some((v) => normalizarVal(v) === normalizarVal(value))) return false;
  }
  return true;
}

function criarDbSintetico(opts: {
  contas: any[];
  arquivosRows?: any[];
  resumosRows?: any[];
  itensRows?: any[];
  conveniosRows?: any[];
  failCasUpdate?: boolean;
  resumoSqlRows?: any[];
}) {
  let state: Record<string, any[]> = {
    [getTableName(fabricaContas)]: structuredClone(opts.contas),
    [getTableName(arquivos)]: structuredClone(opts.arquivosRows ?? []),
    [getTableName(contasConvenioResumo)]: structuredClone(opts.resumosRows ?? []),
    [getTableName(contasConvenioItens)]: structuredClone(opts.itensRows ?? []),
    [getTableName(faturamentoTiss)]: [],
    [getTableName(fabricaHistoricoFluxo)]: [],
    [getTableName(fabricaErrosConta)]: [],
    [getTableName(convenios)]: structuredClone(
      opts.conveniosRows ?? [{ id: 55, nome: "IPASGO", registroAns: "417548", estabelecimentoId: 3, ativo: "sim" }],
    ),
    [getTableName(credenciaisPortais)]: [],
  };

  let nextId = 8000;
  let commits = 0;
  let rollbacks = 0;

  const getRows = (st: Record<string, any[]>, table: any) => (st[getTableName(table)] ||= []);

  const makeConn = (st: Record<string, any[]>) => {
    const conn: any = {
      execute: vi.fn(async (q: any) => {
        const compiled = dialect.sqlToQuery(q);
        const s = compiled.sql;
        if (s.includes("competencia = 'PERFIL'")) {
          return [[{ observacao: JSON.stringify(perfilCompleto) }], []];
        }
        const source = opts.resumoSqlRows ?? getRows(st, fabricaContas);
        const normalizedLote=(r:any)=> /^LOTE-FAB-\d+$/i.test(String(r.numeroLote||'')) ? null : String(r.numeroLote||'').trim() || null;
        const groups = new Map<string,any>();
        for(const r of source){const key=JSON.stringify([r.hospitalEstabelecimentoId,r.convenioId??null,normalizedLote(r)]);const g=groups.get(key)||{hospitalEstabelecimentoId:r.hospitalEstabelecimentoId,convenioId:r.convenioId??null,numeroLote:normalizedLote(r),totalGuias:0};g.totalGuias++;groups.set(key,g);}
        const sorted=[...groups.values()].sort((a,b)=>a.hospitalEstabelecimentoId-b.hospitalEstabelecimentoId||(a.convenioId??0)-(b.convenioId??0)||String(a.numeroLote).localeCompare(String(b.numeroLote)));
        if(s.includes('GROUP BY') && s.includes('numeroLote')) {const n=Number(compiled.params.at(-2)),offset=Number(compiled.params.at(-1));return [sorted.slice(offset,offset+n),[]];}
        if(s.includes('resumoInternacaoTotais')) return [[{totalContas:source.length,totalArquivos:new Set(source.map((r:any)=>r.arquivoXmlFinalId).filter(Boolean)).size,totalProtocolos:new Set(source.map((r:any)=>r.protocoloEnvioConvenio).filter(Boolean)).size,valorTotal:source.reduce((n:any,r:any)=>n.plus(valorEfetivoContaInternacao(r)),new Decimal(0)).toFixed(2)}],[]];
        if (s.includes("guiasArquivoIntegral")) {
          const rows = opts.resumoSqlRows ?? getRows(st, fabricaContas).map((c: any) => ({
            ...c,
            hospitalNome: "Hospital Alfa",
            guiasArquivoIntegral: c.arquivoXmlFinalId
              ? getRows(st, fabricaContas).filter((x: any) => x.arquivoXmlFinalId === c.arquivoXmlFinalId).length
              : 0,
          }));
          return [rows, []];
        }
        return [[], []];
      }),
      select: () => ({
        from: (table: any) => {
          let cond: any;
          let max = Infinity;
          const q: any = {
            where: (c: any) => {
              cond = c;
              return q;
            },
            limit: (n: number) => {
              max = n;
              return q;
            },
            for: () => q,
            orderBy: () => q,
            then: (res: any, rej: any) =>
              Promise.resolve(
                getRows(st, table)
                  .filter((r) => corresponde(r, cond))
                  .slice(0, max)
                  .map((r) => ({ ...r })),
              ).then(res, rej),
          };
          return q;
        },
      }),
      insert: (table: any) => ({
        values: vi.fn(async (val: any) => {
          const list = Array.isArray(val) ? val : [val];
          let firstId = 0;
          for (const item of list) {
            const id = item.id ?? ++nextId;
            if (!firstId) firstId = id;
            getRows(st, table).push({ ...item, id });
          }
          return [{ insertId: firstId, affectedRows: list.length }];
        }),
      }),
      update: (table: any) => ({
        set: (vals: any) => ({
          where: vi.fn(async (cond: any) => {
            if (opts.failCasUpdate && table === fabricaContas) {
              return [{ affectedRows: 0 }];
            }
            const targets = getRows(st, table).filter((r) => corresponde(r, cond));
            for (const row of targets) {
              Object.assign(row, vals);
            }
            return [{ affectedRows: targets.length }];
          }),
        }),
      }),
      transaction: async (fn: any) => {
        const snap = structuredClone(st);
        try {
          const out = await fn(makeConn(snap));
          state = snap;
          commits++;
          return out;
        } catch (err) {
          rollbacks++;
          throw err;
        }
      },
    };
    return conn;
  };

  return {
    db: makeConn(state),
    getState: () => state,
    stats: () => ({ commits, rollbacks }),
  };
}

describe("PR #232 — Lotes de Internação: provas negativas F1–F9", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
    mocks.scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    mocks.getConvenioById.mockResolvedValue({
      id: 55,
      nome: "IPASGO",
      registroAns: "417548",
      estabelecimentoId: 3,
      ativo: "sim",
    });
    mocks.criarXml.mockResolvedValue(901);
    mocks.confirmarXml.mockResolvedValue(undefined);
    mocks.popular.mockResolvedValue({ inseridos: 1, total: 1 });
    mocks.persistirCatalogo.mockResolvedValue(undefined);
    mocks.compararContaComPadroes.mockResolvedValue({
      statusGeral: "conforme",
      totalDivergencias: 0,
      totalAlertas: 0,
      scoreRisco: { score: 0 },
      divergencias: [],
    });
  });

  it("F5 + F6: rejeita guiaConsulta, cabeçalhos duplicados, quantidade negativa (-1) e preserva zero monetário explícito (0.00)", () => {
    // 1) guiaConsulta rejeitada como internação
    expect(() =>
      manifestoXmlInternacao({
        success: true,
        registrosANS: ["417548"],
        procedimentos: [
          {
            guiaNumero: "G1",
            numeroLote: "88450",
            registroANS: "417548",
            codigo: "10101012",
            quantidade: 1,
            valorUnitario: 100,
            valorTotal: 100,
          } as any,
        ],
        rawData: {
          mensagemTISS: {
            prestadorParaOperadora: {
              loteGuias: { numeroLote: "88450", guiasTISS: { guiaConsulta: [{ cabecalhoGuia: { numeroGuiaPrestador: "G1" } }] } },
            },
          },
        },
      }),
    ).toThrow(/Modalidade XML incompatível|guiaResumoInternacao/i);

    // 2) Dois cabeçalhos guiaResumoInternacao com o mesmo numeroGuiaPrestador -> rejeitado
    expect(() =>
      manifestoXmlInternacao({
        success: true,
        registrosANS: ["417548"],
        procedimentos: [
          { guiaNumero: "G1", numeroLote: "88450", registroANS: "417548", codigo: "10101012", quantidade: 1, valorUnitario: 100, valorTotal: 100 } as any,
          { guiaNumero: "G1", numeroLote: "88450", registroANS: "417548", codigo: "10101013", quantidade: 1, valorUnitario: 100, valorTotal: 100 } as any,
        ],
        rawData: {
          mensagemTISS: {
            prestadorParaOperadora: {
              loteGuias: {
                numeroLote: "88450",
                guiasTISS: {
                  guiaResumoInternacao: [
                    { cabecalhoGuia: { numeroGuiaPrestador: "G1" } },
                    { cabecalhoGuia: { numeroGuiaPrestador: "G1" } },
                  ],
                },
              },
            },
          },
        },
      }),
    ).toThrow(/cabeçalhos de guiaResumoInternacao duplicados/i);

    // 3) Quantidade negativa (-1) rejeitada fail-closed (nunca persiste -10)
    expect(() =>
      calcularValoresItemInternacao({
        guiaNumero: "G1",
        codigo: "10101012",
        quantidade: -1,
        valorUnitario: 10,
        valorTotal: 10,
        dadosExtras: { quantidadeExecutada: "-1", valorUnitario: "10.00", valorTotal: "10.00" },
      } as any),
    ).toThrow(/Quantidade inválida/i);

    // 4) valorTotal explícito "0.00" com valorUnitario "10.00" preserva 0.00 (NUNCA vira 10.00)
    const valsZero = calcularValoresItemInternacao({
      guiaNumero: "G1",
      codigo: "10101012",
      quantidade: 1,
      valorUnitario: 10,
      valorTotal: 0,
      dadosExtras: { quantidadeExecutada: "1", valorUnitario: "10.00", valorTotal: "0.00" },
    } as any);
    expect(valsZero.valorTotal.toFixed(2)).toBe("0.00");

    // 5) valorEfetivoContaInternacao preserva valorFaturadoFinal="0.00" sem substituir pelo inicial 4500.00
    expect(
      valorEfetivoContaInternacao({ valorFaturadoInicial: "4500.00", valorFaturadoFinal: "0.00" }).toFixed(2),
    ).toBe("0.00");
  });

  it("F1: enviarLoteInternacaoConvenio bloqueia rpa_portal/webservice_tiss, confirmacao=false e protocolo sintético PROT-INT sem DML", async () => {
    const conta = criarContaInternacao(1);
    const fake = criarDbSintetico({ contas: [conta] });
    mocks.getDb.mockResolvedValue(fake.db);
    const rev = revisaoLoteInternacao([conta]);

    // rpa_portal rejeitado antes de qualquer DML
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: rev,
        confirmacaoEnvioExterno: true,
        metodoEnvioConvenio: "rpa_portal",
        protocoloEnvio: "IPASGO-REAL-999",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Protocolo sintético PROT-INT rejeitado
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: rev,
        confirmacaoEnvioExterno: true,
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "PROT-INT-3-88450-1234",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // confirmacaoEnvioExterno = false rejeitado
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: rev,
        confirmacaoEnvioExterno: false,
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "IPASGO-REAL-999",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(fake.stats().commits).toBe(0);
    expect(fake.getState()[getTableName(fabricaContas)][0].setorAtual).toBe("limpeza_prontuario");
  });

  it("F1 + F2 + F3: enviarLoteInternacaoConvenio exige arquivo/hash/manifesto/irmãs/auditoria exatos, CAS e readback; aprova registro manual íntegro", async () => {
    const xmlBuf = Buffer.from("<xml>internacao-88450</xml>", "utf8");
    const xmlHash = hashXmlSadt(xmlBuf);
    const parsed = criarXmlParseInternacao([{ guiaNumero: "300501", valorTotal: "4500.00" }], "88450", "417548");
    const { manifesto } = manifestoXmlInternacao(parsed as any, "88450");
    mocks.lerXml.mockResolvedValue(xmlBuf);
    mocks.parseXML.mockResolvedValue(parsed);

    const conta1 = criarContaInternacao(1, { numeroGuia: "300501", arquivoXmlFinalId: 901, contaConvenioResumoId: 2001 });
    const evidencia = {
      versao: 1,
      xmlHash,
      arquivoId: 901,
      manifesto,
      membros: [{ id: 1, snapshotId: 2001, numeroGuia: "300501" }],
    };

    const baseDbOpts = {
      contas: [conta1],
      arquivosRows: [
        {
          id: 901,
          estabelecimentoId: 3,
          convenioId: 55,
          tipoArquivo: "xml",
          direcao: "enviado",
          status: "processado",
          s3Key: "cofre/901.enc",
          s3Url: "cofre-xml-fabrica://901",
          tamanho: xmlBuf.length,
          totalItens: 1,
          itensProcessados: 1,
        },
      ],
      resumosRows: [
        {
          id: 2001,
          estabelecimentoId: 3,
          convenioId: 55,
          origem: "XML",
          arquivoHospitalId: 901,
          numeroConta: "300501",
          numeroLote: "88450",
          totalItens: 1,
          valorTotal: "4500.00",
          statusAnalise: "conforme",
          totalDivergencias: 0,
          detalhesRisco: { internacao: evidencia },
        },
      ],
      itensRows: [
        {
          id: 3001,
          origem: "XML",
          estabelecimentoId: 3,
          convenioId: 55,
          arquivoId: 901,
          numeroConta: "300501",
          numeroGuia: "300501",
          numeroLote: "88450",
          codigoItem: "10101012", codigoTabela: "22", quantidade: "1", valorUnitario: "4500.00",
          valorTotal: "4500.00",
          statusAnalise: "conforme",
          divergencias: null,
        },
      ],
    };

    // Caso A (F2): irmã do mesmo lote deixada de fora bloqueia o envio
    const contaIrmaFora = criarContaInternacao(2, { numeroGuia: "300502", arquivoXmlFinalId: 902, contaConvenioResumoId: 2002 });
    const fakeIrma = criarDbSintetico({ ...baseDbOpts, contas: [conta1, contaIrmaFora] });
    mocks.getDb.mockResolvedValue(fakeIrma.db);
    const rev1 = revisaoLoteInternacao([conta1], xmlHash);
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: rev1,
        confirmacaoEnvioExterno: true,
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "IPASGO-2026-994812",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Caso B (F3): revisão obsoleta bloqueia com CONFLICT
    const fakeRev = criarDbSintetico(baseDbOpts);
    mocks.getDb.mockResolvedValue(fakeRev.db);
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: "0".repeat(64),
        confirmacaoEnvioExterno: true,
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "IPASGO-2026-994812",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Caso C (F3): falha de CAS (affectedRows=0) faz rollback sem gravar histórico
    const fakeCas = criarDbSintetico({ ...baseDbOpts, failCasUpdate: true });
    mocks.getDb.mockResolvedValue(fakeCas.db);
    await expect(
      caller().enviarLoteInternacaoConvenio({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        numeroLote: "88450",
        arquivoXmlFinalId: 901,
        contaIds: [1],
        revisaoEsperada: rev1,
        confirmacaoEnvioExterno: true,
        metodoEnvioConvenio: "manual",
        protocoloEnvio: "IPASGO-2026-994812",
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fakeCas.stats()).toEqual({ commits: 0, rollbacks: 1 });

    // Caso D (controle positivo): envio manual íntegro confirma CAS + readback + transmitiuXml:false
    const fakeOk = criarDbSintetico(baseDbOpts);
    mocks.getDb.mockResolvedValue(fakeOk.db);
    const ok = await caller().enviarLoteInternacaoConvenio({
      hospitalEstabelecimentoId: 3,
      convenioId: 55,
      numeroLote: "88450",
      arquivoXmlFinalId: 901,
      contaIds: [1],
      revisaoEsperada: rev1,
      confirmacaoEnvioExterno: true,
      metodoEnvioConvenio: "manual",
      protocoloEnvio: "IPASGO-2026-994812",
    });
    expect(ok).toMatchObject({
      sucesso: true,
      numeroLote: "88450",
      protocoloEnvio: "IPASGO-2026-994812",
      totalGuiasEnviadas: 1,
      valorTotalEnviado: 4500,
    });
    expect(fakeOk.getState()[getTableName(fabricaContas)][0]).toMatchObject({
      setorAtual: "enviado_convenio",
      metodoEnvioConvenio: "manual",
      protocoloEnvioConvenio: "IPASGO-2026-994812",
    });
    const hist = fakeOk.getState()[getTableName(fabricaHistoricoFluxo)][0];
    expect(JSON.parse(hist.observacao)).toMatchObject({ transmitiuXml: false, metodo: "manual" });
  });

  it("F4 + F5 + F3: nunca reatribui convênio 99 para IPASGO 55, rejeita ambiguidade, rejeita XML com guia fora da fila e bloqueia retry duplicado após COMMIT", async () => {
    const xmlB64 = Buffer.from("<xml>ipasgo</xml>", "utf8").toString("base64");
    mocks.parseXML.mockResolvedValue(criarXmlParseInternacao([{ guiaNumero: "300501", valorTotal: "4500.00" }], "88450", "417548"));

    // 1) Conta pertence ao convênio 99 -> NÃO casa nem reatribui para convênio 55
    const contaConv99 = criarContaInternacao(1, { convenioId: 99, convenioNome: "OUTRO", numeroGuia: "300501", setorAtual: "limpeza_prontuario" });
    const fakeConv = criarDbSintetico({ contas: [contaConv99] });
    mocks.getDb.mockResolvedValue(fakeConv.db);
    await expect(
      caller().importarXmlLimpoLoteInternacao({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        nomeArquivo: "lote.xml",
        conteudoBase64: xmlB64,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fakeConv.getState()[getTableName(fabricaContas)][0].convenioId).toBe(99);
    expect(mocks.criarXml).not.toHaveBeenCalled();

    // 2) Ambiguidade: duas contas no mesmo hospital+convênio com a mesma guia -> CONFLICT
    const dupA = criarContaInternacao(10, { convenioId: 55, numeroGuia: "300501", setorAtual: "limpeza_prontuario" });
    const dupB = criarContaInternacao(11, { convenioId: 55, numeroGuia: "300501", setorAtual: "limpeza_prontuario" });
    const fakeAmb = criarDbSintetico({ contas: [dupA, dupB] });
    mocks.getDb.mockResolvedValue(fakeAmb.db);
    await expect(
      caller().importarXmlLimpoLoteInternacao({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        nomeArquivo: "lote.xml",
        conteudoBase64: xmlB64,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // 3) F3: Retry do mesmo XML (mesmo hash + lote) após COMMIT já gravado -> CONFLICT (zero snapshot duplicado)
    const contaJaConciliada = criarContaInternacao(20, { convenioId: 55, numeroGuia: "300501", contaConvenioResumoId: 2020, setorAtual: "limpeza_prontuario" });
    const fakeRetry = criarDbSintetico({
      contas: [contaJaConciliada],
      resumosRows: [
        {
          id: 2020,
          estabelecimentoId: 3,
          convenioId: 55,
          detalhesRisco: {
            internacao: {
              versao: 1,
              xmlHash: hashXmlSadt(Buffer.from("<xml>ipasgo</xml>", "utf8")),
              arquivoId: 901,
              manifesto: { numeroLote: "88450", registroAns: "417548", guias: [], totalItens: 1, valorTotalLote: "4500.00" },
              membros: [],
            },
          },
        },
      ],
    });
    mocks.getDb.mockResolvedValue(fakeRetry.db);
    await expect(
      caller().importarXmlLimpoLoteInternacao({
        hospitalEstabelecimentoId: 3,
        convenioId: 55,
        nomeArquivo: "lote.xml",
        conteudoBase64: xmlB64,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.criarXml).not.toHaveBeenCalled();
  });

  it("F8 + F9: resumo exige coerência de TODAS as contas para conciliado, preserva zero, retorna contagens distintas e gera ZIP deduplicado autorizado", async () => {
    // Grupo misto: conta 1 tem XML 901 concluída, conta 2 sem arquivoXmlFinalId (pendente) -> xmlLimpoReconciliado DEVE ser false!
    const c1 = criarContaInternacao(1, { numeroLote: "88450", arquivoXmlFinalId: 901, statusSetor: "concluido", valorFaturadoInicial: "4500.00", valorFaturadoFinal: "0.00" });
    const c2 = criarContaInternacao(2, { numeroLote: "88450", arquivoXmlFinalId: null, statusSetor: "fila", valorFaturadoInicial: "1000.00", valorFaturadoFinal: null });
    const fakeResumo = criarDbSintetico({ contas: [c1, c2] });
    mocks.getDb.mockResolvedValue(fakeResumo.db);

    const res = await caller().resumoLotesInternacaoLimpeza({ hospitalEstabelecimentoId: 3 });
    expect(res.lotes).toHaveLength(1);
    expect(res.lotes[0].xmlLimpoReconciliado).toBe(false);
    // F6: 0.00 + 1000.00 = 1000.00 (não infla c1 para 4500.00!)
    expect(res.lotes[0].valorTotal).toBe(1000);
    expect(res.lotes[0].totalArquivosXmlDistintos).toBe(1);
    expect(res.lotes[0].totalProtocolosDistintos).toBe(0);
    expect(res.lotes[0].revisaoLote).toMatch(/^[a-f0-9]{64}$/);

    // F8: array acima de 200 contaIds rejeitado por Zod
    const muitosIds = Array.from({ length: 201 }, (_, i) => i + 1);
    await expect(
      caller().agruparContasLoteInternacaoLimpeza({ contaIds: muitosIds, numeroLote: "88450" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // F9: baixarZipLotesInternacaoLimpeza gera ZIP deduplicado autorizado
    const xmlBuf = Buffer.from("<xml>zip-internacao</xml>", "utf8");
    const parsed = criarXmlParseInternacao([{ guiaNumero: "300501", valorTotal: "4500.00" }], "88450", "417548");
    mocks.lerXml.mockResolvedValue(xmlBuf);
    mocks.parseXML.mockResolvedValue(parsed);
    const contaZip = criarContaInternacao(1, { numeroGuia: "300501", arquivoXmlFinalId: 901, contaConvenioResumoId: 2001 });
    const fakeZip = criarDbSintetico({
      contas: [contaZip],
      arquivosRows: [
        {
          id: 901,
          estabelecimentoId: 3,
          convenioId: 55,
          tipoArquivo: "xml",
          direcao: "enviado",
          status: "processado",
          s3Key: "cofre/901.enc",
          s3Url: "cofre-xml-fabrica://901",
          tamanho: xmlBuf.length,
          totalItens: 1,
          itensProcessados: 1,
        },
      ],
      resumosRows: [
        {
          id: 2001,
          estabelecimentoId: 3,
          convenioId: 55,
          origem: "XML",
          arquivoHospitalId: 901,
          numeroConta: "300501",
          numeroLote: "88450",
          totalItens: 1,
          valorTotal: "4500.00",
          detalhesRisco: { internacao: { versao: 1, xmlHash: hashXmlSadt(xmlBuf), arquivoId: 901, manifesto: manifestoXmlInternacao(parsed as any).manifesto, membros: [{ id: 1, snapshotId: 2001, numeroGuia: "300501" }] } },
          statusAnalise: "conforme",
          totalDivergencias: 0,
        },
      ],
      itensRows: [
        {
          id: 3001,
          origem: "XML",
          estabelecimentoId: 3,
          convenioId: 55,
          arquivoId: 901,
          numeroConta: "300501",
          numeroGuia: "300501",
          numeroLote: "88450",
          codigoItem: "10101012", codigoTabela: "22", quantidade: "1", valorUnitario: "4500.00",
          valorTotal: "4500.00",
          statusAnalise: "conforme",
          divergencias: null,
        },
      ],
    });
    mocks.getDb.mockResolvedValue(fakeZip.db);

    const zipRes = await caller().baixarZipLotesInternacaoLimpeza({
      hospitalEstabelecimentoId: 3,
      arquivoXmlFinalIds: [901, 901], // duplicado -> deduplicado para 1 arquivo!
    });
    expect(zipRes.sucesso).toBe(true);
    expect(zipRes.totalArquivosXmlDistintos).toBe(1);
    expect(zipRes.totalGuias).toBe(1);
    expect(Buffer.from(zipRes.conteudoBase64, "base64").subarray(0, 2).toString("utf8")).toBe("PK");
  });

  it("F7 + F9: valida contratos de frescor de UI, epochs anti-callback tardio, trava pré-await, retry:false e filtro completo", () => {
    const painelSrc = readFileSync(
      fileURLToPath(new URL("../client/src/components/faturamento/PainelLotesInternacaoLimpeza.tsx", import.meta.url)),
      "utf8",
    );
    const modalSrc = readFileSync(
      fileURLToPath(new URL("../client/src/components/faturamento/ModalLoteInternacaoFaturamento.tsx", import.meta.url)),
      "utf8",
    );
    const pageSrc = readFileSync(
      fileURLToPath(new URL("../client/src/pages/FabricaFaturamento.tsx", import.meta.url)),
      "utf8",
    );

    expect(painelSrc).toContain("scopeEpochRef");
    expect(painelSrc).toContain("modalEnvioEpochRef");
    expect(painelSrc).toContain("modalAgruparEpochRef");
    expect(painelSrc).toContain("submitUploadLockRef");
    expect(painelSrc).toContain("retry: false");
    expect(painelSrc).toContain("confirmacaoEnvioExterno");
    expect(painelSrc).toContain("baixarZipLotesInternacaoLimpeza");
    expect(painelSrc).toContain("totalArquivosXmlDistintos");
    expect(painelSrc).toContain("totalProtocolosDistintos");
    expect(painelSrc).not.toContain('setMetodoEnvioLote("rpa_portal")');

    expect(modalSrc).toContain("scopeEpochRef");
    expect(modalSrc).toContain("modalEpochRef");
    expect(modalSrc).toContain("submitLockRef");
    expect(modalSrc).toContain("retry: false");

    expect(pageSrc).toContain('escopoAtendimento: "hospitalar"');
    expect(pageSrc).toContain("arquivoXmlFinalId: filtroLoteInternacaoLimpeza.arquivoXmlFinalId");
  });
});

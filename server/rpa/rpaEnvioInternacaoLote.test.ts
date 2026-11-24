import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashXmlSadt } from "../fabricaSadtIntegridade";
import {
  credenciaisPortais,
  fabricaContas,
  fabricaHistoricoFluxo,
  filaEnvioXmlPortal,
  users,
} from "../../drizzle/schema";

const xmlBytes = Buffer.from("<xml>lote-internacao-88450</xml>", "utf8");
const xmlHashReal = hashXmlSadt(xmlBytes);

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  convenio: vi.fn(),
  permission: vi.fn(),
  adapter: vi.fn(),
  readFileSync: vi.fn(),
}));

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return {
    ...actual,
    readFileSync: (...args: any[]) => mocks.readFileSync(...args),
  };
});
vi.mock("../db", async (original) => ({
  ...(await original<typeof import("../db")>()),
  getDb: mocks.getDb,
  getConvenioById: mocks.convenio,
  verificarPermissaoEstabelecimento: mocks.permission,
}));
vi.mock("./robos/RoboIpasgo", () => ({
  RoboIpasgo: class {
    enviarLotesXml = mocks.adapter;
  },
}));
vi.mock("./cofreCredenciais", async (original) => ({
  ...(await original<typeof import("./cofreCredenciais")>()),
  validarUrlPortalConvenio: (u: string) => u,
  validarCaminhoContidoXmlRpa: (_cwd: string, p: string) => p,
  obterSenhaParaRobo: () => "SYNTHETIC-PASS",
}));

import { executarCicloEnvioXmlRpa } from "./rpaEnvioService";

const dialect = new MySqlDialect();
const now = new Date("2026-11-24T09:00:00Z");
const fieldMap: Record<string, string> = {
  id: "id",
  estabelecimento_id: "estabelecimentoId",
  convenio_id: "convenioId",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId",
  numero_lote: "numeroLote",
  tipo_atendimento: "tipoAtendimento",
  setor_atual: "setorAtual",
  arquivo_xml_final_id: "arquivoXmlFinalId",
  status_esteira: "statusEsteira",
  updated_at: "updatedAt",
};

function normalized(v: any) {
  return v instanceof Date
    ? v.toISOString().slice(0, 19).replace("T", " ")
    : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)
      ? v.slice(0, 19).replace("T", " ")
      : v;
}

function matches(row: any, condition: any) {
  if (!condition) return true;
  const q = dialect.sqlToQuery(condition);
  let offset = 0;
  const results = [
    ...q.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi),
  ].map((m) => {
    const n = (m[3].match(/\?/g) || []).length;
    const values = q.params.slice(offset, offset + n);
    offset += n;
    return values.some((v) => normalized(v) === normalized(row[fieldMap[m[1]] || m[1]]));
  });
  if (offset !== q.params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${q.sql}`);
  return results.every(Boolean);
}

function criarConta(id: number, extra: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroGuia: `INT-G${id}`,
    numeroContaHospital: `INT-G${id}`,
    numeroAtendimento: `ATD-${id}`,
    numeroLote: "88450",
    tipoAtendimento: "internacao",
    setorAtual: "limpeza_prontuario",
    statusSetor: "concluido",
    statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0,
    arquivoXmlFinalId: 777,
    arquivoXmlFaturamentoId: 777,
    valorFaturadoFinal: "4200.00",
    valorFaturadoInicial: "4200.00",
    entradaSetorAtualEm: now,
    updatedAt: now,
    ...extra,
  };
}

function criarBanco(contasIniciais: any[], filaExtra: any = {}) {
  let state: Record<string, any[]> = {
    [getTableName(users)]: [{ id: 88, role: "user", name: "Operador Internação" }],
    [getTableName(fabricaContas)]: structuredClone(contasIniciais),
    [getTableName(fabricaHistoricoFluxo)]: [],
    [getTableName(credenciaisPortais)]: [
      {
        id: 90,
        estabelecimentoId: 3,
        convenioId: 55,
        ativo: "sim",
        statusCredencial: "ATIVA",
        urlLogin: "https://synthetic.invalid",
        login: "SYNTHETIC",
        senha: "SYNTHETIC-CIPHER",
      },
    ],
    [getTableName(filaEnvioXmlPortal)]: [
      {
        id: 100,
        estabelecimentoId: 3,
        convenioId: 55,
        fabricaContaId: contasIniciais[0].id,
        arquivoId: 777,
        nomeArquivo: "lote_ipasgo_88450.xml",
        numeroLote: "88450",
        registroAns: "417548",
        qtdGuias: contasIniciais.length,
        valorTotal: "8400.00",
        hashXml: xmlHashReal,
        resumoGuiasJson: contasIniciais.map((c) => ({ numeroGuia: c.numeroGuia })),
        caminhoArquivoXml: "lote_ipasgo_88450.xml",
        statusEsteira: "LIBERADO_ENVIO",
        tentativas: 0,
        convenioNome: "IPASGO",
        estabelecimentoNome: "Hospital Samaritano",
        ...filaExtra,
      },
    ],
  };

  let seq = 5000;
  const rows = (st: Record<string, any[]>, table: any) => (st[getTableName(table)] ||= []);

  function connection(st: Record<string, any[]>): any {
    return {
      execute: vi.fn(async (query: any) =>
        dialect.sqlToQuery(query).sql.includes("competencia = 'PERFIL'")
          ? [
              [
                {
                  observacao: JSON.stringify({
                    cargoSetor: "Limpeza",
                    setoresPermitidos: ["limpeza_prontuario"],
                    hospitaisPermitidos: [3],
                    verRelatoriosGerenciais: false,
                  }),
                },
              ],
              [],
            ]
          : [[], []],
      ),
      select: () => ({
        from: (table: any) => {
          let cond: any;
          let max = Infinity;
          const q: any = {
            where: (c: any) => {
              cond = c;
              return q;
            },
            leftJoin: () => q,
            limit: (n: number) => {
              max = n;
              return q;
            },
            for: () => q,
            then: (res: any, rej: any) =>
              Promise.resolve(
                rows(st, table)
                  .filter((r) => matches(r, cond))
                  .slice(0, max)
                  .map((r) => ({ ...r })),
              ).then(res, rej),
          };
          return q;
        },
      }),
      update: (table: any) => ({
        set: (vals: any) => ({
          where: vi.fn(async (cond: any) => {
            const list = rows(st, table).filter((r) => matches(r, cond));
            for (const item of list) Object.assign(item, vals);
            return [{ affectedRows: list.length }];
          }),
        }),
      }),
      insert: (table: any) => ({
        values: vi.fn(async (val: any) => {
          const id = ++seq;
          rows(st, table).push({ ...val, id });
          return [{ insertId: id, affectedRows: 1 }];
        }),
      }),
      transaction: async (fn: any) => {
        const snap = structuredClone(st);
        const out = await fn(connection(snap));
        state = snap;
        return out;
      },
    };
  }

  return {
    db: connection(state),
    getState: () => state,
  };
}

describe("RPA Envio — Lotes de Internação (F2 manifesto/arquivo/hash/auditoria)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue(true);
    mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, nome: "IPASGO", ativo: "sim", registroAns: "417548" });
    mocks.readFileSync.mockReturnValue(xmlBytes);
    mocks.adapter.mockResolvedValue({
      estabelecimentoId: 3,
      convenioId: 55,
      loginSucesso: true,
      resultadosLotes: [
        {
          filaId: 100,
          numeroLote: "88450",
          sucesso: true,
          status: "PROTOCOLADO",
          protocolo: "IPASGO-RPA-88450-OK",
          mensagem: "Protocolado no portal",
        },
      ],
    });
  });

  it("publica atomicamente todas as contas irmãs coerentes de Internação quando arquivo, hash, manifesto e auditoria batem", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const fake = criarBanco([c1, c2]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(1);
    expect(res.erros).toBe(0);
    const contas = fake.getState()[getTableName(fabricaContas)];
    expect(contas.every((c: any) => c.setorAtual === "enviado_convenio" && c.protocoloEnvioConvenio === "IPASGO-RPA-88450-OK")).toBe(true);
  });

  it("F2: falha fechado antes de acionar adapter quando arquivoId da fila é nulo (não inclui irmã de XML 999)", async () => {
    const c1 = criarConta(1, { arquivoXmlFinalId: 777 });
    const c2OutroXml = criarConta(2, { arquivoXmlFinalId: 999 });
    const fake = criarBanco([c1, c2OutroXml], { arquivoId: null });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(fake.getState()[getTableName(fabricaContas)].every((c: any) => c.setorAtual === "limpeza_prontuario")).toBe(true);
  });

  it("F2: falha fechado antes de acionar adapter quando há irmã divergente ou ainda em fila", async () => {
    const c1 = criarConta(1, { statusSetor: "concluido", statusAuditoriaRegras: "conforme" });
    const c2Divergente = criarConta(2, { statusSetor: "fila", statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 2 });
    const fake = criarBanco([c1, c2Divergente]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando hashXml dos bytes em disco diverge do hash da fila", async () => {
    const c1 = criarConta(1);
    const fake = criarBanco([c1], { hashXml: "f".repeat(64) });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando há irmã de Internação do mesmo lote retida em outro setor ou vinculada a outro XML", async () => {
    const c1 = criarConta(1, { arquivoXmlFinalId: 777 });
    const c2RetidaOutroSetor = criarConta(2, {
      setorAtual: "auditoria_interna",
      arquivoXmlFinalId: 999,
    });
    const fake = criarBanco([c1, c2RetidaOutroSetor], {
      qtdGuias: 1,
      resumoGuiasJson: [{ numeroGuia: c1.numeroGuia }],
    });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(fake.getState()[getTableName(fabricaContas)][0].setorAtual).toBe("limpeza_prontuario");
  });

  it("F2: falha fechado quando o manifesto da fila omite irmã ou contém guia fantasma ausente", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const fake = criarBanco([c1, c2], {
      qtdGuias: 2,
      resumoGuiasJson: [{ numeroGuia: c1.numeroGuia }, { numeroGuia: "GUIA-FANTASMA" }],
    });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando lote multi-guia de Internação mistura conta SADT no mesmo arquivo XML", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const c3Sadt = criarConta(3, { tipoAtendimento: "ambulatorio_sadt", numeroGuia: "SADT-G3" });
    const fake = criarBanco([c1, c2, c3Sadt]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
});

import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  credenciaisPortais,
  fabricaContas,
  fabricaHistoricoFluxo,
  filaEnvioXmlPortal,
  users,
} from "../../drizzle/schema";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  convenio: vi.fn(),
  permission: vi.fn(),
  adapter: vi.fn(),
}));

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
        valorTotal: "12600.00",
        hashXml: "a".repeat(64),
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
          : [[], []]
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
            then: (resolve: any, reject: any) =>
              Promise.resolve()
                .then(() =>
                  structuredClone(rows(st, table).filter((r) => matches(r, cond)).slice(0, max))
                )
                .then(resolve, reject),
          };
          return q;
        },
      }),
      update: (table: any) => ({
        set: (values: any) => ({
          where: async (cond: any) => {
            const found = rows(st, table).filter((r) => matches(r, cond));
            found.forEach((r) => Object.assign(r, structuredClone(values)));
            return [{ affectedRows: found.length }];
          },
        }),
      }),
      insert: (table: any) => ({
        values: async (values: any) => {
          const list = Array.isArray(values) ? values : [values];
          let last = 0;
          for (const item of list) {
            last = ++seq;
            rows(st, table).push({ id: last, ...structuredClone(item) });
          }
          return [{ insertId: last, affectedRows: list.length }];
        },
      }),
      transaction: async (fn: (tx: any) => Promise<any>) => {
        const snapshot = structuredClone(st);
        try {
          const result = await fn(connection(snapshot));
          state = snapshot;
          return result;
        } catch (err) {
          throw err;
        }
      },
    };
  }

  const dbProxy: any = new Proxy(
    {},
    {
      get: (_t, prop) => connection(state)[prop],
    }
  );
  mocks.getDb.mockResolvedValue(dbProxy);
  return {
    rows: (table: any) => rows(state, table),
    mutate: (table: any, fn: (items: any[]) => void) => fn(rows(state, table)),
  };
}

const ackOk = () => ({
  estabelecimentoId: 3,
  convenioId: 55,
  loginSucesso: true,
  credencialInvalida: false,
  mensagemLogin: "ok",
  resultadosLotes: [
    {
      filaId: 100,
      numeroLote: "88450",
      sucesso: true,
      status: "PROTOCOLADO",
      protocolo: "IPASGO-PROT-88450",
      mensagem: "Protocolado no portal",
    },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.permission.mockResolvedValue(true);
  mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, registroAns: "417548" });
  mocks.adapter.mockResolvedValue(ackOk());
});

describe("RPA Envio — Replicação atômica de protocolo em Lotes de Internação", () => {
  it("replica protocolo único para todas as contas de internação/cirúrgico do lote sem tocar guias SADT", async () => {
    const b = criarBanco([
      criarConta(1, { tipoAtendimento: "internacao" }),
      criarConta(2, { tipoAtendimento: "internacao" }),
      criarConta(3, { tipoAtendimento: "cirurgico" }),
      criarConta(4, { tipoAtendimento: "ambulatorio_sadt" }),
      criarConta(5, { tipoAtendimento: "internacao", numeroLote: "OUTRO-LOTE" }),
    ]);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
      usuarioNomeExecutor: "Operador Internação",
    });

    expect(res.protocolados).toBe(1);
    expect(res.erros).toBe(0);
    const contas = b.rows(fabricaContas);
    for (const id of [1, 2, 3]) {
      expect(contas.find((c) => c.id === id)).toMatchObject({
        setorAtual: "enviado_convenio",
        statusSetor: "concluido",
        protocoloEnvioConvenio: "IPASGO-PROT-88450",
        metodoEnvioConvenio: "rpa_portal",
      });
    }
    // Guia SADT e conta de outro lote permanecem intocadas na Limpeza
    expect(contas.find((c) => c.id === 4)?.setorAtual).toBe("limpeza_prontuario");
    expect(contas.find((c) => c.id === 5)?.setorAtual).toBe("limpeza_prontuario");
    expect(b.rows(fabricaHistoricoFluxo)).toHaveLength(3);
  });

  it("não replica quando lote é placeholder individual LOTE-FAB-X", async () => {
    const b = criarBanco(
      [
        criarConta(1, { numeroLote: "LOTE-FAB-1" }),
        criarConta(2, { numeroLote: "LOTE-FAB-1" }),
      ],
      { numeroLote: "LOTE-FAB-1" }
    );
    mocks.adapter.mockResolvedValue({
      ...ackOk(),
      resultadosLotes: [{ ...ackOk().resultadosLotes[0], numeroLote: "LOTE-FAB-1" }],
    });

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(1);
    expect(b.rows(fabricaContas).find((c) => c.id === 1)?.setorAtual).toBe("enviado_convenio");
    expect(b.rows(fabricaContas).find((c) => c.id === 2)?.setorAtual).toBe("limpeza_prontuario");
  });

  it("aborta atomicamente para AGUARDANDO_PORTAL se conta irmã de internação mudar durante o ACK", async () => {
    const b = criarBanco([
      criarConta(1, { tipoAtendimento: "internacao" }),
      criarConta(2, { tipoAtendimento: "internacao" }),
    ]);

    mocks.adapter.mockImplementationOnce(async () => {
      b.mutate(fabricaContas, (rows) => {
        rows[1].updatedAt = new Date("2026-11-24T10:00:00Z");
      });
      return ackOk();
    });

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(b.rows(fabricaContas).every((c) => c.setorAtual === "limpeza_prontuario")).toBe(true);
    expect(b.rows(filaEnvioXmlPortal)[0]).toMatchObject({
      statusEsteira: "AGUARDANDO_PORTAL",
      protocoloRetorno: "IPASGO-PROT-88450",
    });
  });
});

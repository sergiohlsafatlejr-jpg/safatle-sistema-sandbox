import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
/** PR216: modela a nova releitura/lock TISS sem mockar o serviço ou reduzir asserts. */
function instalarFixtureTiss(db: any) {
  const state: Record<string, any[]> = {};
  const select = db.select, insert = db.insert, del = db.delete;
  db.select = vi.fn((...args: any[]) => ({ from: (table: any) => {
    const name = getTableName(table);
    if (!["arquivos", "faturamento_tiss", "xml_itens_auditoria_tiss"].includes(name)) return select(...args).from(table);
    const q: any = { where: () => q, limit: () => q, for: () => q, then: (ok: any, fail: any) => Promise.resolve(state[name] || []).then(ok, fail) };
    return q;
  } }));
  db.insert = vi.fn((table: any) => ({ values: async (values: any) => {
    const result = await insert(table).values(values);
    const name = getTableName(table), id = result?.[0]?.insertId;
    (state[name] ||= []).push(...(Array.isArray(values) ? values : [values]).map(row => ({ id, ...row })));
    return result;
  } }));
  db.delete = vi.fn((table: any) => ({ where: async (condition: any) => {
    const result = await del(table).where(condition);
    state[getTableName(table)] = [];
    return result;
  } }));
}

import { TRPCError } from "@trpc/server";

const scope = vi.hoisted(() => ({
  exigirAcessoFabrica: vi.fn(),
  exigirHospitalProprietario: vi.fn(),
  resolverHospitaisAutorizados: vi.fn(),
  autorizarLoteHospitalar: vi.fn(),
}));

vi.mock("./hospitalScope", () => ({
  ...scope,
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
}));

vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
}));

vi.mock("./xmlImportacaoLoteVault", () => ({
  armazenamentoXmlImportacaoPronto: () => true,
  criarChaveStorageXmlImportacao: () => "cofre-ambulatorial-ans.enc",
  salvarXmlImportacaoProtegido: vi.fn(async () => undefined),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));

vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1, total: 1 })),
}));

vi.mock("./services/comparadorPadroes", async (original) => ({
  ...(await original<typeof import("./services/comparadorPadroes")>()),
  compararItensComPadroes: vi.fn(async () => ({
    statusGeral: "conforme",
    divergencias: [],
    scoreRisco: { score: 0 },
  })),
}));

import { getDb, getConvenioById, verificarPermissaoEstabelecimento } from "./db";
import { salvarXmlImportacaoProtegido } from "./xmlImportacaoLoteVault";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import {
  convenios,
  credenciaisPortais,
  fabricaContas,
  contasConvenioItens,
  contasConvenioResumo,
  faturamentoTiss,
  itensRegraNegocio,
  regrasNegocio,
  tabelasPreco,
  contratosConvenios,
  contratoRegrasAuditoria,
  estabelecimentos,
} from "../drizzle/schema";

const user = {
  id: 71,
  role: "admin",
  name: "Faturista Ambulatorial",
  email: "ambulatorial@safatle.test",
};

function caller() {
  return fabricaFaturamentoRouter.createCaller({
    user,
    req: {},
    res: {},
  } as any);
}

function criarXmlSadt(registroAns = "382876", extraGuiaAns?: string) {
  return `<?xml version="1.0" encoding="ISO-8859-1"?>
<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
  <ans:cabecalho>
    <ans:destino>
      <ans:registroANS>${registroAns}</ans:registroANS>
    </ans:destino>
    <ans:identificacaoTransacao>
      <ans:tipoTransacao>ENVIO_LOTE_GUIAS</ans:tipoTransacao>
      <ans:sequencialTransacao>106838</ans:sequencialTransacao>
      <ans:dataRegistroTransacao>2026-11-16</ans:dataRegistroTransacao>
    </ans:identificacaoTransacao>
  </ans:cabecalho>
  <ans:prestadorParaOperadora>
    <ans:loteGuias>
      <ans:numeroLote>62914</ans:numeroLote>
      <ans:guiasTISS>
        <ans:guiaSP-SADT>
          <ans:cabecalhoGuia>
            <ans:registroANS>${registroAns}</ans:registroANS>
            <ans:numeroGuiaPrestador>77074062</ans:numeroGuiaPrestador>
          </ans:cabecalhoGuia>
          <ans:dadosAutorizacao>
            <ans:numeroGuiaOperadora>77074062</ans:numeroGuiaOperadora>
            <ans:senha>963142719</ans:senha>
          </ans:dadosAutorizacao>
          <ans:dadosBeneficiario>
            <ans:numeroCarteira>00649999060209009</ans:numeroCarteira>
          </ans:dadosBeneficiario>
          <ans:procedimentosExecutados>
            <ans:procedimentoExecutado>
              <ans:dataExecucao>2026-11-05</ans:dataExecucao>
              <ans:procedimento>
                <ans:codigoTabela>22</ans:codigoTabela>
                <ans:codigoProcedimento>41001095</ans:codigoProcedimento>
                <ans:descricaoProcedimento>TOMOGRAFIA COMPUTADORIZADA</ans:descricaoProcedimento>
              </ans:procedimento>
              <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
              <ans:valorUnitario>505.38</ans:valorUnitario>
              <ans:valorTotal>505.38</ans:valorTotal>
              <ans:equipeSadt>
                <ans:nomeProf>DR EXECUTANTE</ans:nomeProf>
                <ans:numeroConselhoProfissional>21412</ans:numeroConselhoProfissional>
              </ans:equipeSadt>
            </ans:procedimentoExecutado>
          </ans:procedimentosExecutados>
        </ans:guiaSP-SADT>
        ${
          extraGuiaAns
            ? `<ans:guiaSP-SADT>
          <ans:cabecalhoGuia>
            <ans:registroANS>${extraGuiaAns}</ans:registroANS>
            <ans:numeroGuiaPrestador>77074063</ans:numeroGuiaPrestador>
          </ans:cabecalhoGuia>
          <ans:dadosBeneficiario>
            <ans:numeroCarteira>00649999060209010</ans:numeroCarteira>
          </ans:dadosBeneficiario>
          <ans:procedimentosExecutados>
            <ans:procedimentoExecutado>
              <ans:dataExecucao>2026-11-05</ans:dataExecucao>
              <ans:procedimento>
                <ans:codigoTabela>22</ans:codigoTabela>
                <ans:codigoProcedimento>10101012</ans:codigoProcedimento>
              </ans:procedimento>
              <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
              <ans:valorUnitario>100.00</ans:valorUnitario>
              <ans:valorTotal>100.00</ans:valorTotal>
            </ans:procedimentoExecutado>
          </ans:procedimentosExecutados>
        </ans:guiaSP-SADT>`
            : ""
        }
      </ans:guiasTISS>
    </ans:loteGuias>
  </ans:prestadorParaOperadora>
</ans:mensagemTISS>`;
}

function criarMockDb(
  listaConvenios: any[],
  listaCredenciais: any[] = [],
  precos: any[] = [],
  contextoContrato?: { estabelecimentoId: number; convenioId: number }
) {
  let insertCount = 0;
  const selectMock = vi.fn((fields?: { tipoTabelaMatMed?: unknown }) => ({
    from: (table: any) => {
      const rows =
        table === convenios
          ? fields?.tipoTabelaMatMed && contextoContrato
            ? listaConvenios.filter(c => c.id === contextoContrato.convenioId)
            : listaConvenios
          : table === credenciaisPortais
            ? listaCredenciais
            : table === tabelasPreco
              ? precos
              : table === contratosConvenios && contextoContrato
                ? [{ id: 99, ...contextoContrato, status: "ativo", dataInicio: "2026-01-01", dataFim: "2026-12-31" }]
              : table === contratoRegrasAuditoria && contextoContrato
                ? [{ contratoId: 99, ...contextoContrato, origemConfiguracao: "manual" }]
              : table === estabelecimentos && contextoContrato
                ? [{ id: contextoContrato.estabelecimentoId, uf: "GO" }]
              : table === regrasNegocio || table === itensRegraNegocio || table === fabricaContas
                ? []
                : [];
      const query = Object.assign(Promise.resolve(rows), {
        where: () =>
          Object.assign(Promise.resolve(rows), {
            limit: async () => rows,
            for: async () => rows,
          }),
        limit: async () => rows,
      });
      return query;
    },
  }));

  const db = {
    select: selectMock,
    insert: vi.fn(() => ({
      values: vi.fn(() => Promise.resolve([{ insertId: ++insertCount * 10 }])),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined),
      })),
    })),
    delete: vi.fn(() => ({ where: vi.fn() })),
    execute: vi.fn().mockResolvedValue([[{ codigoPrestador: "1101362" }]]),
    transaction: vi.fn(async (cb: (tx: any) => Promise<unknown>) => cb(db)),
  };

  instalarFixtureTiss(db);
  vi.mocked(getDb).mockResolvedValue(db as any);
  vi.mocked(getConvenioById).mockImplementation(async (id: number) => {
    return (listaConvenios.find((c) => Number(c.id) === Number(id)) as any) || null;
  });
  return db;
}

describe("Esteira Ambulatorial — Detecção automática de convênio por Registro ANS", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([4]);
    scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
  });

  const guiaDocumental = (numero: string, conteudo = "", ans = "777777") => `<guiaConsulta>
    <cabecalhoConsulta><registroANS>${ans}</registroANS><numeroGuiaPrestador>${numero}</numeroGuiaPrestador></cabecalhoConsulta>
    ${conteudo}</guiaConsulta>`;
  const itemDocumental = "<dadosAtendimento><procedimento><codigoProcedimento>10101012</codigoProcedimento><valorProcedimento>1</valorProcedimento></procedimento></dadosAtendimento>";
  const loteDocumental = (guias: string) => `<mensagemTISS><prestadorParaOperadora><loteGuias><numeroLote>SYN</numeroLote><guiasTISS>${guias}</guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`;
  const importarDocumental = (xml: string) => caller().importarLoteAmbulatorialXml({
    hospitalEstabelecimentoId: 4, convenioId: 77, nomeArquivo: "sintetico.xml",
    conteudoBase64: Buffer.from(xml).toString("base64"), enviarDiretoSeConforme: true,
  });

  it("vincula ANS de guia sem itens antes de qualquer escrita mesmo com convênio autorizado divergente", async () => {
    const db = criarMockDb([{ id: 77, nome: "OPERADORA SINTETICA", registroAns: "888888", estabelecimentoId: 4, ativo: "sim" }]);
    const xml = loteDocumental(guiaDocumental("SYN1", itemDocumental, "") + guiaDocumental("SYN2"));
    await expect(importarDocumental(xml)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(salvarXmlImportacaoProtegido).not.toHaveBeenCalled();
  });

  it.each(["vazia", "sem-codigo", "com-item"])("rejeita globalmente header inválido em guia %s antes de escrita ou cofre", async tipo => {
    const db = criarMockDb([{ id: 77, nome: "OPERADORA SINTETICA", registroAns: "777777", estabelecimentoId: 4, ativo: "sim" }]);
    const conteudo = tipo === "vazia" ? "" : tipo === "sem-codigo"
      ? "<dadosAtendimento><procedimento><valorProcedimento>1</valorProcedimento></procedimento></dadosAtendimento>" : itemDocumental;
    const xml = loteDocumental(guiaDocumental("SYN1", itemDocumental) + guiaDocumental("X".repeat(21), conteudo));
    await expect(importarDocumental(xml)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(salvarXmlImportacaoProtegido).not.toHaveBeenCalled();
  });

  it("não descarta item sem código em guia de header válido", async () => {
    const db = criarMockDb([{ id: 77, nome: "OPERADORA SINTETICA", registroAns: "777777", estabelecimentoId: 4, ativo: "sim" }]);
    const xml = loteDocumental(guiaDocumental("SYN1", itemDocumental) + guiaDocumental("SYN2", "<dadosAtendimento><procedimento/></dadosAtendimento>"));
    await expect(importarDocumental(xml)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(salvarXmlImportacaoProtegido).not.toHaveBeenCalled();
  });

  it("recusa alias genérico sem ANS cadastral ou credencial confirmatória", async () => {
    const db = criarMockDb([
      { id: 1, nome: "Unimed", codigo: "001", registroAns: null, estabelecimentoId: null, ativo: "sim" },
      { id: 30001, nome: "Ipasgo ", codigo: "002", registroAns: null, estabelecimentoId: null, ativo: "sim" },
      { id: 60003, nome: "Bradesco", codigo: "005", registroAns: null, estabelecimentoId: null, ativo: "sim" },
      { id: 60007, nome: "Saude Caixa", codigo: "009", registroAns: null, estabelecimentoId: null, ativo: "sim" },
    ]);

    await expect(caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 4,
      convenioId: null,
      convenioNome: null,
      nomeArquivo: "lote-alias-sintetico.xml",
      conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      enviarDiretoSeConforme: true,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("recusa expressão composta de marca sem identidade confirmatória", async () => {
    const db = criarMockDb([
      {
        id: 21,
        nome: "Unimed Goiânia Cooperativa",
        codigo: "001",
        registroAns: null,
        estabelecimentoId: 4,
        ativo: "sim",
      },
      {
        id: 22,
        nome: "Unimed Catalão",
        codigo: "002",
        registroAns: null,
        estabelecimentoId: 4,
        ativo: "sim",
      },
    ]);

    await expect(caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 4,
      convenioId: null,
      convenioNome: null,
      nomeArquivo: "lote-expressao-sintetico.xml",
      conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      enviarDiretoSeConforme: false,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("identifica operadora pelo registroAns cadastrado em credenciais_portais quando convenios.registroAns é nulo", async () => {
    criarMockDb(
      [
        { id: 60001, nome: "Affego", codigo: "003", registroAns: null, estabelecimentoId: null, tipoTabelaMatMed: "tabela_propria", ativo: "sim" },
        { id: 60002, nome: "Assefaz", codigo: "004", registroAns: null, estabelecimentoId: null, ativo: "sim" },
      ],
      [
        {
          id: 99,
          convenioId: 60001,
          estabelecimentoId: 4,
          registroAns: "323081",
          ativo: "sim",
        },
      ],
      [],
      { estabelecimentoId: 4, convenioId: 60001 }
    );

    const res = await caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 4,
      convenioId: null,
      convenioNome: null,
      nomeArquivo: "lote-affego.xml",
      conteudoBase64: Buffer.from(criarXmlSadt("323081"), "utf8").toString("base64"),
      enviarDiretoSeConforme: false,
    });

    expect(res.sucesso).toBe(true);
    expect(res.convenioId).toBe(60001);
    expect(res.convenioNome).toBe("Affego");
  });

  it("bloqueia quando há dois convênios elegíveis equivalentes sem desempate (falha fechada)", async () => {
    criarMockDb([
      { id: 10, nome: "OPERADORA SINTETICA A", codigo: "010", registroAns: "382876", estabelecimentoId: 4, ativo: "sim" },
      { id: 11, nome: "OPERADORA SINTETICA B", codigo: "011", registroAns: "382876", estabelecimentoId: 4, ativo: "sim" },
    ]);

    await expect(
      caller().importarLoteAmbulatorialXml({
        hospitalEstabelecimentoId: 4,
        convenioId: null,
        convenioNome: null,
        nomeArquivo: "lote-ambiguo.xml",
        conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      })
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("Há mais de um convênio elegível"),
    });
  });

  it("nunca associa convênio que tenha registroAns divergente ou pertença a outro hospital", async () => {
    criarMockDb([
      { id: 10, nome: "UNIMED", codigo: "001", registroAns: "359017", estabelecimentoId: 4, ativo: "sim" },
      { id: 11, nome: "UNIMED", codigo: "002", registroAns: null, estabelecimentoId: 99, ativo: "sim" },
      { id: 12, nome: "UNIMED", codigo: "003", registroAns: null, estabelecimentoId: 4, ativo: "nao" },
    ]);

    await expect(
      caller().importarLoteAmbulatorialXml({
        hospitalEstabelecimentoId: 4,
        convenioId: null,
        convenioNome: null,
        nomeArquivo: "lote-sem-match.xml",
        conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      })
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("Não foi possível identificar um convênio autorizado"),
    });
  });

  it("rejeita lote em detecção automática quando o XML mistura guias com registros ANS diferentes", async () => {
    criarMockDb([
      { id: 1, nome: "Unimed", codigo: "001", registroAns: null, estabelecimentoId: null, ativo: "sim" },
    ]);

    await expect(
      caller().importarLoteAmbulatorialXml({
        hospitalEstabelecimentoId: 4,
        convenioId: null,
        convenioNome: null,
        nomeArquivo: "lote-misto.xml",
        conteudoBase64: Buffer.from(criarXmlSadt("382876", "417548"), "utf8").toString("base64"),
      })
    ).rejects.toThrow(TRPCError);
  });

  it("falha fechado para procedimentos quando a fonte de preço não está disponível", async () => {
    const db = criarMockDb(
      [{ id: 1, nome: "Unimed", codigo: "001", registroAns: "382876", estabelecimentoId: null, ativo: "sim" }],
      [],
      [
        {
          id: 99,
          convenioId: 1,
          estabelecimentoId: 4,
          tipo: "procedimentos",
          codigo: "41001095",
          nome: "TOMOGRAFIA COMPUTADORIZADA",
          valor: "505.38",
          vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
          ativo: "sim",
        },
      ]
    );

    const originalSelect = db.select;
    db.select = vi.fn((fields?: Record<string, unknown>) => {
      const baseChain = originalSelect();
      return {
        from: (table: any) => {
          const tableChain = baseChain.from(table);
          if (table === tabelasPreco && fields && "procedimentoFonte" in fields) {
            return {
              ...tableChain,
              where: async () => {
                const sqlErr = Object.assign(
                  new Error("Unknown column 'procedimentoFonte' in 'field list'"),
                  { code: "ER_BAD_FIELD_ERROR", errno: 1054 }
                );
                throw Object.assign(new Error("Failed query"), { cause: sqlErr });
              },
            };
          }
          return tableChain;
        },
      };
    }) as any;

    await expect(caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 4,
      convenioId: 1,
      convenioNome: "Unimed",
      nomeArquivo: "lote-sem-fonte-sintetico.xml",
      conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      enviarDiretoSeConforme: true,
    })).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível concluir a validação ambulatorial. Nenhuma guia foi liberada.",
    });
    // Cofre/arquivo é fronteira simulada; nenhuma conta, item TISS ou liberação deve ser escrita.
    for (const tabela of [fabricaContas, contasConvenioItens, contasConvenioResumo, faturamentoTiss]) {
      expect(db.insert).not.toHaveBeenCalledWith(tabela);
      expect(db.update).not.toHaveBeenCalledWith(tabela);
    }
  });

  it("falha fechado quando tabelasPreco apresenta erro de coluna obrigatória ou de conexão", async () => {
    const db = criarMockDb([
      { id: 1, nome: "Unimed", codigo: "001", registroAns: "382876", estabelecimentoId: null, ativo: "sim" },
    ]);

    const originalSelect = db.select;
    db.select = vi.fn(() => {
      const baseChain = originalSelect();
      return {
        from: (table: any) => {
          const tableChain = baseChain.from(table);
          if (table === tabelasPreco) {
            return {
              ...tableChain,
              where: async () => {
                const sqlErr = Object.assign(
                  new Error("Unknown column 'valor' in 'field list'"),
                  { code: "ER_BAD_FIELD_ERROR", errno: 1054 }
                );
                throw Object.assign(new Error("Failed query"), { cause: sqlErr });
              },
            };
          }
          return tableChain;
        },
      };
    }) as any;

    await expect(
      caller().importarLoteAmbulatorialXml({
        hospitalEstabelecimentoId: 4,
        convenioId: 1,
        convenioNome: "Unimed",
        nomeArquivo: "lote-erro-real.xml",
        conteudoBase64: Buffer.from(criarXmlSadt("382876"), "utf8").toString("base64"),
      })
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Não foi possível concluir a validação ambulatorial. Nenhuma guia foi liberada.",
    });
  });
});

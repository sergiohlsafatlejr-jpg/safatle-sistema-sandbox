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
  criarChaveStorageXmlImportacao: () => "cofre-ambulatorial.enc",
  salvarXmlImportacaoProtegido: vi.fn(async () => undefined),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));

vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1, total: 1 })),
}));

vi.mock("./services/comparadorPadroes", async (original) => ({
  ...(await original<typeof import("./services/comparadorPadroes")>()),
  // O comparador externo é isolado; preço/TISS/regras continuam reais nesta suíte.
  compararItensComPadroes: vi.fn(async () => ({ statusGeral: "conforme", divergencias: [], scoreRisco: { score: 0 } })),
}));

import { getDb, getConvenioById, verificarPermissaoEstabelecimento } from "./db";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import {
  tabelasPreco,
  regrasNegocio,
  itensRegraNegocio,
  fabricaContas,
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

describe("Esteira Ambulatorial (Lotes XML com Múltiplas Guias e Validador Triplo)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
    scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
  });

  it("desmembra múltiplas guias ambulatoriais do XML e avança direto para Enviado ao Convênio quando 100% conforme", async () => {
    const insertedValues: any[] = [];
    const insertMock = vi.fn(() => ({
      values: vi.fn((vals: any) => {
        insertedValues.push(vals);
        return Promise.resolve([{ insertId: insertedValues.length * 10 }]);
      }),
    }));
    const updateMock = vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined),
      })),
    }));

    const convenioUnimed = {
      id: 55,
      nome: "UNIMED GOIANIA",
      codigo: "382876",
      registroAns: "382876",
      estabelecimentoId: 3,
      tipoTabelaMatMed: "tabela_propria",
      ativo: "sim",
    };

    const tabelaPrecosRows = [
      {
        id: 1,
        convenioId: 55,
        estabelecimentoId: 3,
        codigo: "10101012",
        nome: "CONSULTA EM CONSULTORIO",
        valor: "120.00",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        ativo: "sim",
      },
      {
        id: 2,
        convenioId: 55,
        estabelecimentoId: 3,
        codigo: "40304361",
        nome: "HEMOGRAMA COMPLETO",
        valor: "25.00",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        ativo: "sim",
      },
    ];

    const selectMock = vi.fn(() => ({
      from: (table: any) => {
        const rows =
          table === tabelasPreco
            ? tabelaPrecosRows
            : table === contratosConvenios
              ? [{ id: 99, estabelecimentoId: 3, convenioId: 55, status: "ativo", dataInicio: "2026-01-01", dataFim: "2026-12-31" }]
            : table === contratoRegrasAuditoria
              ? [{ contratoId: 99, estabelecimentoId: 3, convenioId: 55, origemConfiguracao: "manual" }]
            : table === estabelecimentos
              ? [{ id: 3, uf: "GO" }]
            : table === regrasNegocio || table === itensRegraNegocio || table === fabricaContas
              ? []
              : [convenioUnimed];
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
      insert: insertMock,
      update: updateMock,
      delete: vi.fn(() => ({ where: vi.fn() })),
      execute: vi.fn().mockResolvedValue([[{ codigoPrestador: "05562645000131" }]]),
      transaction: vi.fn(async (cb: (tx: any) => Promise<unknown>) => cb(db)),
    };

    instalarFixtureTiss(db);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(getConvenioById).mockResolvedValue(convenioUnimed as any);

    const xmlLoteConforme = `<?xml version="1.0" encoding="UTF-8"?>
      <ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
        <ans:cabecalho>
          <ans:identificacaoTransacao>
            <ans:sequencialTransacao>5001</ans:sequencialTransacao>
          </ans:identificacaoTransacao>
        </ans:cabecalho>
        <ans:prestadorParaOperadora>
          <ans:loteGuias>
            <ans:numeroLote>LOTE-AMB-9001</ans:numeroLote>
            <ans:guiasTISS>
              <ans:guiaSP-SADT>
                <ans:cabecalhoGuia>
                  <ans:registroANS>382876</ans:registroANS>
                  <ans:numeroGuiaPrestador>GUIA-AMB-001</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosAutorizacao>
                  <ans:numeroGuiaOperadora>GUIA-AMB-001</ans:numeroGuiaOperadora>
                  <ans:senha>SENHA-001</ans:senha>
                </ans:dadosAutorizacao>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>0099887766</ans:numeroCarteira>
                  <ans:nomeBeneficiario>MARIA AMBULATORIAL UM</ans:nomeBeneficiario>
                </ans:dadosBeneficiario>
                <ans:procedimentosExecutados>
                  <ans:procedimentoExecutado>
                    <ans:dataExecucao>2026-10-15</ans:dataExecucao>
                    <ans:procedimento>
                      <ans:codigoTabela>22</ans:codigoTabela>
                      <ans:codigoProcedimento>40304361</ans:codigoProcedimento>
                      <ans:descricaoProcedimento>HEMOGRAMA COMPLETO</ans:descricaoProcedimento>
                    </ans:procedimento>
                    <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
                    <ans:valorUnitario>25.00</ans:valorUnitario>
                    <ans:valorTotal>25.00</ans:valorTotal>
                    <ans:equipeSadt>
                      <ans:nomeProf>DR JOAO</ans:nomeProf>
                      <ans:numeroConselhoProfissional>12345</ans:numeroConselhoProfissional>
                    </ans:equipeSadt>
                  </ans:procedimentoExecutado>
                </ans:procedimentosExecutados>
              </ans:guiaSP-SADT>
              <ans:guiaConsulta>
                <ans:cabecalhoGuia>
                  <ans:registroANS>382876</ans:registroANS>
                  <ans:numeroGuiaPrestador>GUIA-AMB-002</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>0011223344</ans:numeroCarteira>
                  <ans:nomeBeneficiario>JOSE CONSULTA DOIS</ans:nomeBeneficiario>
                </ans:dadosBeneficiario>
                <ans:profissionalExecutante>
                  <ans:nomeProfissional>DRA ANA</ans:nomeProfissional>
                  <ans:numeroConselhoProfissional>54321</ans:numeroConselhoProfissional>
                </ans:profissionalExecutante>
                <ans:dadosAtendimento>
                  <ans:dataAtendimento>2026-10-16</ans:dataAtendimento>
                  <ans:procedimento>
                    <ans:codigoTabela>22</ans:codigoTabela>
                    <ans:codigoProcedimento>10101012</ans:codigoProcedimento>
                    <ans:valorProcedimento>120.00</ans:valorProcedimento>
                  </ans:procedimento>
                </ans:dadosAtendimento>
              </ans:guiaConsulta>
            </ans:guiasTISS>
          </ans:loteGuias>
        </ans:prestadorParaOperadora>
      </ans:mensagemTISS>`;

    const res = await caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 3,
      nomeArquivo: "lote-ambulatorial-ok.xml",
      conteudoBase64: Buffer.from(xmlLoteConforme, "utf8").toString("base64"),
      enviarDiretoSeConforme: true,
      metodoEnvioConvenio: "manual", confirmacaoEnvioExterno: true, protocoloEnvio: "EXT-SYN-778899",
    });

    expect(res.sucesso).toBe(true);
    expect(res.numeroLote).toBe("LOTE-AMB-9001");
    expect(res.totalGuias).toBe(2);
    expect(res.guiasConformes).toBe(2);
    expect(res.guiasDivergentes).toBe(0);
    expect(res.valorTotalLote).toBe(145);
    expect(res.enviadoDiretoConvenio).toBe(true);
    expect(res.protocoloEnvio).toBe("EXT-SYN-778899");

    // Verificar que ambas as guias foram criadas em fabrica_contas já em enviado_convenio
    const contasCriadas = insertedValues.filter(
      (v) => !Array.isArray(v) && v.tipoAtendimento === "ambulatorio_sadt"
    );
    expect(contasCriadas).toHaveLength(2);
    expect(contasCriadas[0]).toMatchObject({
      numeroGuia: "GUIA-AMB-001",
      numeroLote: "LOTE-AMB-9001",
      nomePaciente: "MARIA AMBULATORIAL UM",
      setorAtual: "enviado_convenio",
      statusSetor: "concluido",
      statusAuditoriaRegras: "conforme",
    });
    expect(contasCriadas[1]).toMatchObject({
      numeroGuia: "GUIA-AMB-002",
      numeroLote: "LOTE-AMB-9001",
      nomePaciente: "JOSE CONSULTA DOIS",
      setorAtual: "enviado_convenio",
      statusSetor: "concluido",
      statusAuditoriaRegras: "conforme",
    });
  });

  it("trava o lote no Faturamento e destaca apenas as guias com erro quando há divergência de Tabela de Preços ou Regra", async () => {
    const insertedValues: any[] = [];
    const insertMock = vi.fn(() => ({
      values: vi.fn((vals: any) => {
        insertedValues.push(vals);
        return Promise.resolve([{ insertId: insertedValues.length * 10 }]);
      }),
    }));
    const updateMock = vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined),
      })),
    }));

    const convenioUnimed = {
      id: 55,
      nome: "UNIMED GOIANIA",
      codigo: "382876",
      registroAns: "382876",
      estabelecimentoId: 3,
      tipoTabelaMatMed: "tabela_propria",
      ativo: "sim",
    };

    const tabelaPrecosRows = [
      {
        id: 2,
        convenioId: 55,
        estabelecimentoId: 3,
        codigo: "40304361",
        nome: "HEMOGRAMA COMPLETO",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        valor: "25.00", // Na tabela é R$ 25,00, mas na Guia 2 foi cobrado R$ 40,00!
        ativo: "sim",
      },
    ];

    const selectMock = vi.fn(() => ({
      from: (table: any) => {
        const rows =
          table === tabelasPreco
            ? tabelaPrecosRows
            : table === contratosConvenios
              ? [{ id: 99, estabelecimentoId: 3, convenioId: 55, status: "ativo", dataInicio: "2026-01-01", dataFim: "2026-12-31" }]
            : table === contratoRegrasAuditoria
              ? [{ contratoId: 99, estabelecimentoId: 3, convenioId: 55, origemConfiguracao: "manual" }]
            : table === estabelecimentos
              ? [{ id: 3, uf: "GO" }]
            : table === regrasNegocio || table === itensRegraNegocio || table === fabricaContas
              ? []
              : [convenioUnimed];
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
      insert: insertMock,
      update: updateMock,
      delete: vi.fn(() => ({ where: vi.fn() })),
      execute: vi.fn().mockResolvedValue([[{ codigoPrestador: "05562645000131" }]]),
      transaction: vi.fn(async (cb: (tx: any) => Promise<unknown>) => cb(db)),
    };

    instalarFixtureTiss(db);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(getConvenioById).mockResolvedValue(convenioUnimed as any);

    const xmlComDivergencia = `<?xml version="1.0" encoding="UTF-8"?>
      <ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
        <ans:prestadorParaOperadora>
          <ans:loteGuias>
            <ans:numeroLote>LOTE-AMB-9002</ans:numeroLote>
            <ans:guiasTISS>
              <ans:guiaSP-SADT>
                <ans:cabecalhoGuia>
                  <ans:registroANS>382876</ans:registroANS>
                  <ans:numeroGuiaPrestador>GUIA-OK-10</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>0099887766</ans:numeroCarteira>
                  <ans:nomeBeneficiario>PACIENTE CONFORME</ans:nomeBeneficiario>
                </ans:dadosBeneficiario>
                <ans:procedimentosExecutados>
                  <ans:procedimentoExecutado>
                    <ans:dataExecucao>2026-10-15</ans:dataExecucao>
                    <ans:procedimento>
                      <ans:codigoTabela>22</ans:codigoTabela>
                      <ans:codigoProcedimento>40304361</ans:codigoProcedimento>
                      <ans:descricaoProcedimento>HEMOGRAMA COMPLETO</ans:descricaoProcedimento>
                    </ans:procedimento>
                    <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
                    <ans:valorUnitario>25.00</ans:valorUnitario>
                    <ans:valorTotal>25.00</ans:valorTotal>
                    <ans:equipeSadt>
                      <ans:nomeProf>DR JOAO</ans:nomeProf>
                      <ans:numeroConselhoProfissional>12345</ans:numeroConselhoProfissional>
                    </ans:equipeSadt>
                  </ans:procedimentoExecutado>
                </ans:procedimentosExecutados>
              </ans:guiaSP-SADT>
              <ans:guiaSP-SADT>
                <ans:cabecalhoGuia>
                  <ans:registroANS>382876</ans:registroANS>
                  <ans:numeroGuiaPrestador>GUIA-ERRO-20</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>0055443322</ans:numeroCarteira>
                  <ans:nomeBeneficiario>PACIENTE COM PRECO DIVERGENTE</ans:nomeBeneficiario>
                </ans:dadosBeneficiario>
                <ans:procedimentosExecutados>
                  <ans:procedimentoExecutado>
                    <ans:dataExecucao>2026-10-15</ans:dataExecucao>
                    <ans:procedimento>
                      <ans:codigoTabela>22</ans:codigoTabela>
                      <ans:codigoProcedimento>40304361</ans:codigoProcedimento>
                      <ans:descricaoProcedimento>HEMOGRAMA COMPLETO</ans:descricaoProcedimento>
                    </ans:procedimento>
                    <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
                    <ans:valorUnitario>40.00</ans:valorUnitario>
                    <ans:valorTotal>40.00</ans:valorTotal>
                    <ans:equipeSadt>
                      <ans:nomeProf>DR JOAO</ans:nomeProf>
                      <ans:numeroConselhoProfissional>12345</ans:numeroConselhoProfissional>
                    </ans:equipeSadt>
                  </ans:procedimentoExecutado>
                </ans:procedimentosExecutados>
              </ans:guiaSP-SADT>
            </ans:guiasTISS>
          </ans:loteGuias>
        </ans:prestadorParaOperadora>
      </ans:mensagemTISS>`;

    const res = await caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 3,
      nomeArquivo: "lote-ambulatorial-divergente.xml",
      conteudoBase64: Buffer.from(xmlComDivergencia, "utf8").toString("base64"),
      enviarDiretoSeConforme: true,
    });

    expect(res.sucesso).toBe(true);
    expect(res.totalGuias).toBe(2);
    expect(res.guiasConformes).toBe(1);
    expect(res.guiasDivergentes).toBe(1);
    expect(res.enviadoDiretoConvenio).toBe(false);
    expect(res.guiasComErroResumo).toHaveLength(1);
    expect(res.guiasComErroResumo[0].numeroGuia).toBe("GUIA-ERRO-20");

    const contasCriadas = insertedValues.filter(
      (v) => !Array.isArray(v) && v.tipoAtendimento === "ambulatorio_sadt"
    );
    expect(contasCriadas).toHaveLength(2);
    // Ambas ficam retidas no faturamento até que a guia divergente seja corrigida ou justificada
    expect(contasCriadas[0]).toMatchObject({
      numeroGuia: "GUIA-OK-10",
      setorAtual: "faturamento",
      statusSetor: "concluido",
      statusAuditoriaRegras: "conforme",
    });
    expect(contasCriadas[1]).toMatchObject({
      numeroGuia: "GUIA-ERRO-20",
      setorAtual: "faturamento",
      statusSetor: "devolvido_erro",
      statusAuditoriaRegras: "divergente",
    });
  });

  it("entrada XML puro sem comparativos importa lote SADT mesmo com tabelasPreco/regrasNegocio indisponíveis", async () => {
    const insertedValues: any[] = [];
    const insertMock = vi.fn(() => ({
      values: vi.fn((vals: any) => {
        insertedValues.push(vals);
        return Promise.resolve([{ insertId: insertedValues.length * 10 }]);
      }),
    }));
    const convenioUnimed = {
      id: 55,
      nome: "OPERADORA SINTETICA PR200",
      codigo: "999999",
      registroAns: "999999",
      estabelecimentoId: 3,
      ativo: "sim",
    };
    const selectMock = vi.fn(() => ({
      from: (table: any) => {
        if (table === tabelasPreco || table === regrasNegocio || table === itensRegraNegocio) {
          throw Object.assign(new Error("Unknown column 'porte' in 'field list'"), { code: "ER_BAD_FIELD_ERROR", errno: 1054 });
        }
        const rows = table === fabricaContas ? [] : [convenioUnimed];
        return Object.assign(Promise.resolve(rows), {
          where: () => Object.assign(Promise.resolve(rows), { limit: async () => rows, for: async () => rows }),
          limit: async () => rows,
        });
      },
    }));
    const db = {
      select: selectMock,
      insert: insertMock,
      update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })) })),
      delete: vi.fn(() => ({ where: vi.fn() })),
      execute: vi.fn().mockResolvedValue([[{ codigoPrestador: "PRESTADOR-FICTICIO" }]]),
      transaction: vi.fn(async (cb: (tx: any) => Promise<unknown>) => cb(db)),
    };
    instalarFixtureTiss(db);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(getConvenioById).mockResolvedValue(convenioUnimed as any);

    const xmlSadtPuro = `<?xml version="1.0" encoding="ISO-8859-1"?>
      <ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
        <ans:prestadorParaOperadora>
          <ans:loteGuias>
            <ans:numeroLote>LOTE-PR200</ans:numeroLote>
            <ans:guiasTISS>
              <ans:guiaSP-SADT>
                <ans:cabecalhoGuia>
                  <ans:registroANS>999999</ans:registroANS>
                  <ans:numeroGuiaPrestador>GUIA-PR200-FICTICIA</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>CARTEIRA-FICTICIA</ans:numeroCarteira>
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
                    <ans:valorUnitario>25.00</ans:valorUnitario>
                    <ans:valorTotal>25.00</ans:valorTotal>
                  </ans:procedimentoExecutado>
                </ans:procedimentosExecutados>
              </ans:guiaSP-SADT>
            </ans:guiasTISS>
          </ans:loteGuias>
        </ans:prestadorParaOperadora>
      </ans:mensagemTISS>`;

    const res = await caller().importarLoteAmbulatorialXml({
      hospitalEstabelecimentoId: 3,
      nomeArquivo: "lote-puro-sadt.xml",
      conteudoBase64: Buffer.from(xmlSadtPuro, "utf8").toString("base64"),
      entradaPuraSemComparativos: true,
      enviarDiretoSeConforme: true,
    });

    expect(res).toMatchObject({
      sucesso: true,
      numeroLote: "LOTE-PR200",
      entradaPuraSemComparativos: true,
      totalGuias: 1,
      guiasConformes: 0,
      guiasDivergentes: 0,
      guiasPendentes: 1,
      enviadoDiretoConvenio: false,
    });
    const contasCriadas = insertedValues.filter((v) => !Array.isArray(v) && v.tipoAtendimento === "ambulatorio_sadt");
    expect(contasCriadas).toHaveLength(1);
    expect(contasCriadas[0]).toMatchObject({
      numeroGuia: "GUIA-PR200-FICTICIA",
      setorAtual: "faturamento",
      statusSetor: "fila",
      statusAuditoriaRegras: "pendente",
    });
  });
});

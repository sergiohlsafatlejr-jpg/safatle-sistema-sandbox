import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getTableColumns, getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import { arquivos, convenios, credenciaisPortais, fabricaContas, fabricaMetas, users, faturamentoTiss, xmlItensAuditoriaTiss, contasConvenioItens, contasConvenioResumo } from "../drizzle/schema";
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
  criarChaveStorageXmlImportacao: () => "cofre-sintetico.enc",
  salvarXmlImportacaoProtegido: vi.fn(async () => undefined),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1, total: 1 })) }));

import { getDb, getConvenioById, verificarPermissaoEstabelecimento } from "./db";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";

const user = {
  id: 71,
  role: "user",
  name: "Operador",
  email: "operador@example.test",
};

function caller(role = user.role) {
  return fabricaFaturamentoRouter.createCaller({ user: { ...user, role }, req: {}, res: {} } as any);
}

function selectRows(rows: unknown[], expectedTable: MySqlTable) {
  return () => ({ from: (table: MySqlTable) => {
    if (table !== expectedTable) throw new Error(`SYNTHETIC_UNEXPECTED_TABLE ${getTableName(table)}`);
    let max = Infinity, condition: SQL | undefined;
    const fields = Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, col]) => [col.name, key]));
    const matching = (row: any) => {
      if (!condition) return true;
      const query = new MySqlDialect().sqlToQuery(condition);
      if (query.sql === "(`fabrica_contas`.`id` = ? and `fabrica_contas`.`hospital_estabelecimento_id` = ?)") {
        return row.id === query.params[0] && row.hospitalEstabelecimentoId === query.params[1];
      }
      const match = /^`([^`]+)`\.`([^`]+)` (?:=|in) (\?|\([?, ]+\))$/i.exec(query.sql);
      if (!match || match[1] !== getTableName(table) || !fields[match[2]] || (match[3].match(/\?/g) || []).length !== query.params.length) {
        throw new Error(`SYNTHETIC_UNKNOWN_SQL ${query.sql}`);
      }
      return query.params.includes(row[fields[match[2]]]);
    };
    const query: any = {
      where: (value: SQL) => { condition = value; return query; },
      limit: (n: number) => { max = n; return query; },
      for: (mode: string) => { expect(mode).toBe("update"); return query; },
      then: (resolve: any, reject: any) => Promise.resolve(rows.filter(matching).slice(0, max)).then(resolve, reject),
    };
    return query;
  } });
}

function dbForAccounts(accounts: unknown[], expectedTable: MySqlTable = fabricaContas) {
  const update = vi.fn(() => ({ set: (values: any) => ({ where: vi.fn(async () => { (accounts as any[]).forEach(row => Object.assign(row, values)); return [{ affectedRows: accounts.length }]; }) }) }));
  const insert = vi.fn(() => ({ values: vi.fn() }));
  const db = {
    select: selectRows(accounts, expectedTable),
    update,
    insert,
    delete: vi.fn(() => ({ where: vi.fn() })),
    execute: vi.fn().mockResolvedValue([[], []]),
    transaction: vi.fn(async (callback: (tx: any) => Promise<unknown>): Promise<unknown> => callback(db)),
  };
  return db;
}

describe("Fábrica de Faturamento: escopo hospitalar e falha fechada", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([20]);
    scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
  });

  it("nega acesso sem central antes de consultar a Fábrica", async () => {
    scope.exigirAcessoFabrica.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Sem acesso à central SAFATLE." }));

    await expect(caller().listarContas()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("não permite editar conta de hospital cruzado antes de atualizar", async () => {
    const db = dbForAccounts([{ id: 9, hospitalEstabelecimentoId: 31 }]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    scope.exigirHospitalProprietario.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Sem permissão." }));

    await expect(caller().editarConta({ id: 9, nomePaciente: "Paciente seguro" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(scope.exigirHospitalProprietario).toHaveBeenCalledWith(expect.objectContaining({ id: 71 }), 31, "editar");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("não transfere proprietário por edição mesmo com acesso aos dois hospitais", async () => {
    const db = dbForAccounts([{ id: 9, hospitalEstabelecimentoId: 20 }]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    await expect(caller().editarConta({ id: 9, hospitalEstabelecimentoId: 31 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.update).not.toHaveBeenCalled();
  });

  it("bloqueia lote misto antes da primeira escrita", async () => {
    const db = dbForAccounts([
      { id: 3, hospitalEstabelecimentoId: 20, setorAtual: "faturamento" },
      { id: 4, hospitalEstabelecimentoId: 31, setorAtual: "faturamento" },
    ]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    scope.exigirHospitalProprietario.mockImplementation(async (_u, id) => { if (id === 31) throw new TRPCError({ code: "FORBIDDEN", message: "Lote não autorizado." }); });

    await expect(caller().assumirConta({ contaIds: [3, 4] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(scope.exigirHospitalProprietario).toHaveBeenCalledWith(expect.objectContaining({ id: 71 }), 20, "editar", db);
    expect(scope.exigirHospitalProprietario).toHaveBeenCalledWith(expect.objectContaining({ id: 71 }), 31, "editar", db);
    expect(db.update).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("não deixa visualizador cadastrar conta nem consultar dados auxiliares", async () => {
    scope.resolverHospitaisAutorizados.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Sem edição." }));

    await expect(caller().cadastrarContaRecepcao({
      hospitalEstabelecimentoId: 20,
      nomePaciente: "Paciente teste",
      tipoAtendimento: "internacao",
      dataEntrada: "2026-10-01",
      dataRecebimentoSafatle: "2026-10-02",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("meta global exige gerenciamento central real antes de inserir", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().salvarMeta({ competencia: "2026-10", metaQuantidadeContas: 10 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, 2160001, "gerenciar");
    expect(getDb).not.toHaveBeenCalled();
  });

  it("gerenciamento da meta hospitalar não dispensa permissão de exclusão", async () => {
    const db = dbForAccounts([{ id: 9, hospitalEstabelecimentoId: 20 }], fabricaMetas);
    vi.mocked(getDb).mockResolvedValue(db as any);
    scope.exigirHospitalProprietario.mockImplementation(async (_u, _h, acao) => {
      if (acao === "excluir") throw new TRPCError({ code: "FORBIDDEN", message: "Sem exclusão." });
    });
    await expect(caller().excluirMeta({ id: 9 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(scope.exigirHospitalProprietario).toHaveBeenCalledWith(expect.objectContaining({ id: 71 }), 20, "excluir");
    expect(db.delete).not.toHaveBeenCalled();
  });

  it("converte tabela Fábrica ausente em erro de configuração e jamais em DDL", async () => {
    const db = {
      execute: vi.fn()
        .mockResolvedValueOnce([[], []]) // Leitura efetiva: nenhuma linha de perfil salva.
        .mockRejectedValue(Object.assign(new Error("Table 'fabrica_contas' doesn't exist"), { code: "ER_NO_SUCH_TABLE" })),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    await expect(caller().listarContas()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: "Configuração da Fábrica de Faturamento ausente ou incompatível.",
    });
    // PR209 totaliza a população avaliada; não dispara mais COUNT paralelo.
    // Perfil lido + primeira leitura de contas falha: nenhuma consulta posterior.
    expect(db.execute).toHaveBeenCalledTimes(2);

    const routerSource = readFileSync(
      fileURLToPath(new URL("./routers/fabricaFaturamentoRouter.ts", import.meta.url)),
      "utf8",
    );
    expect(routerSource).not.toMatch(/\b(?:CREATE|ALTER)\s+(?:TABLE|INDEX)\b/i);
    expect(routerSource).not.toContain("ensureFabricaTables");
    expect(routerSource).not.toContain(".delete(contasConvenioItens)");
    expect(routerSource).not.toContain(".delete(contasConvenioResumo)");
    expect(routerSource).toContain("arquivoHospitalId: arquivoId,");
    expect(routerSource).toContain("{ escopoContextoMedico: {");
  });

  it("exige permissão central de gerenciamento para configurar perfil de colaborador por setor", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(
      caller().salvarPerfilColaborador({
        colaboradorId: 88,
        cargoSetor: "Faturista",
        setoresPermitidos: ["faturamento"],
        hospitaisPermitidos: [20],
        verRelatoriosGerenciais: false,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, 2160001, "gerenciar");
  });

  it("exige pelo menos um XML (Conta Hospitalar ou Honorários Médicos) ao importar na conta", async () => {
    const db = dbForAccounts([{ id: 10, hospitalEstabelecimentoId: 20, setorAtual: "faturamento" }]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    await expect(
      caller().importarXmlNaConta({
        fabricaContaId: 10,
        etapaXml: "faturamento",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("perfil salvo de Recepção bloqueia upload de Faturamento antes de qualquer escrita", async () => {
    const db = dbForAccounts([{ id: 10, hospitalEstabelecimentoId: 20, setorAtual: "faturamento" }]);
    db.execute.mockResolvedValue([[{ observacao: JSON.stringify({ cargoSetor: "Recepção", setoresPermitidos: ["recepcao"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false }) }], []]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().importarXmlNaConta({ fabricaContaId: 10, conteudoBase64: Buffer.from("<xml>sintetico</xml>").toString("base64") }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("setor") });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("um setor autorizado não libera as demais contas de um lote misto", async () => {
    const db = dbForAccounts([{ id: 3, hospitalEstabelecimentoId: 20, setorAtual: "faturamento" }, { id: 4, hospitalEstabelecimentoId: 20, setorAtual: "auditoria_interna" }]);
    db.execute.mockResolvedValue([[{ observacao: JSON.stringify({ cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], verRelatoriosGerenciais: true }) }], []]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    await expect(caller().assumirConta({ contaIds: [3, 4] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.execute).toHaveBeenCalledTimes(2); // lock comum + perfil do operador
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("alteração de perfil preserva histórico e registra autor/data sem apagar configuração anterior", async () => {
    const db = dbForAccounts([{ id: 88, name: "Colaborador Sintético" }], users);
    vi.mocked(getDb).mockResolvedValue(db as any);
    await caller().salvarPerfilColaborador({ colaboradorId: 88, cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false });
    expect(db.delete).not.toHaveBeenCalled();
    const values = db.insert.mock.results[0].value.values.mock.calls[0][0];
    expect(values.competencia).toBe("PERFIL");
    expect(JSON.parse(values.observacao).auditoria).toMatchObject({ alteradoPor: 71, alteradoEm: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
  });

  it("perfil de Recursos permanece autorizado no setor Enviado/Recursos", async () => {
    const db = dbForAccounts([{ id: 3, hospitalEstabelecimentoId: 20, setorAtual: "enviado_convenio" }]);
    db.execute.mockResolvedValue([[{ observacao: JSON.stringify({ cargoSetor: "Recursos", setoresPermitidos: ["recursos"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false }) }], []]);
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(verificarPermissaoEstabelecimento).mockImplementation(async (_u, hospitalId) => hospitalId !== 2160001);
    await expect(caller().assumirConta({ contaIds: [3] })).resolves.toMatchObject({ sucesso: true });
    expect(db.update).toHaveBeenCalledOnce();
  });

  it("materializa a conta do paciente e itens padronizados no estabelecimento do hospital ao importar XML na Fábrica", async () => {
    const contaFabrica = {
      id: 10,
      hospitalEstabelecimentoId: 3,
      convenioId: null,
      convenioNome: "UNIMED",
      numeroGuia: "CONTA-REGRESSAO-SINTETICA",
      numeroContaHospital: "CONTA-REGRESSAO-SINTETICA",
      numeroAtendimento: "ATD-10",
      nomePaciente: "PACIENTE SINTETICA",
      tipoAtendimento: "uti",
      dataEntrada: "2026-10-01",
      dataAlta: "2026-10-05",
      setorAtual: "faturamento",
      statusSetor: "em_andamento",
    };

    const convenioHospital = {
      id: 55,
      nome: "UNIMED GOIANIA",
      codigo: "382876",
      registroAns: "382876",
      estabelecimentoId: 3,
      ativo: "sim",
    };

    // A publicação satélite lê o arquivo e os financeiros reais do pending:
    // o contrato antigo que devolvia a conta para toda tabela não é válido.
    const dialect = new MySqlDialect();
    const fields: Record<string, string> = {};
    for (const table of [arquivos, convenios, credenciaisPortais, fabricaContas, faturamentoTiss, xmlItensAuditoriaTiss, contasConvenioItens, contasConvenioResumo]) {
      for (const [key, col] of Object.entries(table)) if (col && typeof col === "object" && "name" in col) fields[String(col.name)] = key;
    }
    function matches(row: any, condition: any) {
      if (!condition) return true;
      const query = dialect.sqlToQuery(condition); let offset = 0;
      const checks = [...query.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|in)\s*(\?|\([^)]*\))/gi)].map(m => {
        const size = (m[3].match(/\?/g) || []).length;
        const values = query.params.slice(offset, offset + size); offset += size;
        return values.includes(row[fields[m[1]] || m[1]]);
      });
      if (offset !== query.params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${query.sql}`);
      return checks.every(Boolean);
    }
    let state: Record<string, any[]> = {
      [getTableName(fabricaContas)]: [structuredClone(contaFabrica)],
      [getTableName(convenios)]: [convenioHospital],
      [getTableName(credenciaisPortais)]: [{ convenioId: 55, estabelecimentoId: 3, ativo: "sim", registroAns: "382876" }],
    };
    let nextId = 100, failAt = "";
    const writes: Array<{ table: string; values: any }> = [];
    const locks: string[] = [];
    const rollback = vi.fn(), commits = vi.fn();
    const rows = (st: typeof state, table: any) => st[getTableName(table)] || [];
    function connection(st: typeof state): any {
      return {
        select: vi.fn(() => ({ from: (table: any) => {
          let condition: any, max = Infinity;
          const query: any = { where: (value: any) => { condition = value; return query; }, limit: (n: number) => { max = n; return query; },
            for: (mode: string) => { expect(mode).toBe("update"); locks.push(getTableName(table)); return query; },
            then: (resolve: any, reject: any) => Promise.resolve(structuredClone(rows(st, table).filter(r => matches(r, condition)).slice(0, max))).then(resolve, reject) };
          return query;
        } })),
        insert: vi.fn((table: any) => ({ values: async (values: any) => {
          const name = getTableName(table); writes.push({ table: name, values });
          if (name === failAt) throw new Error("SYNTHETIC_PUBLISH_FAILURE");
          let insertId = 0;
          for (const item of Array.isArray(values) ? values : [values]) (st[name] ||= []).push({ id: insertId = ++nextId, ...item });
          return [{ insertId }];
        } })),
        update: vi.fn((table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
          const found = rows(st, table).filter(r => matches(r, condition)); found.forEach(r => Object.assign(r, values));
          return [{ affectedRows: found.length }];
        } }) })),
        delete: vi.fn((table: any) => ({ where: async (condition: any) => {
          const found = rows(st, table).filter(r => matches(r, condition));
          st[getTableName(table)] = rows(st, table).filter(r => !found.includes(r));
          return [{ affectedRows: found.length }];
        } })),
        execute: vi.fn().mockResolvedValue([[{ codigoPrestador: "05562645000131" }]]),
      };
    }
    const db: any = { ...connection(state), transaction: vi.fn(async (callback: (tx: any) => Promise<unknown>) => {
      const pending = structuredClone(state);
      try { const result = await callback(connection(pending)); state = pending; Object.assign(db, connection(state)); commits(); return result; }
      catch (error) { rollback(); throw error; }
    }) };
    vi.mocked(getDb).mockResolvedValue(db as any);
    vi.mocked(getConvenioById).mockResolvedValue(convenioHospital as any);

    const xmlTiss = `<?xml version="1.0" encoding="UTF-8"?>
      <ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas">
        <ans:cabecalho>
          <ans:identificacaoTransacao>
            <ans:sequencialTransacao>1001</ans:sequencialTransacao>
          </ans:identificacaoTransacao>
        </ans:cabecalho>
        <ans:prestadorParaOperadora>
          <ans:loteGuias>
            <ans:numeroLote>202610</ans:numeroLote>
            <ans:guiasTISS>
              <ans:guiaResumoInternacao>
                <ans:cabecalhoGuia>
                  <ans:registroANS>382876</ans:registroANS>
                  <ans:numeroGuiaPrestador>CONTA-REGRESSAO-SINTETICA</ans:numeroGuiaPrestador>
                </ans:cabecalhoGuia>
                <ans:dadosBeneficiario>
                  <ans:numeroCarteira>00123456789</ans:numeroCarteira>
                  <ans:nomeBeneficiario>PACIENTE SINTETICA</ans:nomeBeneficiario>
                </ans:dadosBeneficiario>
                <ans:procedimentosExecutados>
                  <ans:procedimentoExecutado>
                    <ans:dataExecucao>2026-10-02</ans:dataExecucao>
                    <ans:procedimento>
                      <ans:codigoTabela>22</ans:codigoTabela>
                      <ans:codigoProcedimento>10102019</ans:codigoProcedimento>
                      <ans:descricaoProcedimento>VISITA HOSPITALAR</ans:descricaoProcedimento>
                    </ans:procedimento>
                    <ans:quantidadeExecutada>1</ans:quantidadeExecutada>
                    <ans:valorUnitario>150.00</ans:valorUnitario>
                    <ans:valorTotal>150.00</ans:valorTotal>
                  </ans:procedimentoExecutado>
                </ans:procedimentosExecutados>
              </ans:guiaResumoInternacao>
            </ans:guiasTISS>
          </ans:loteGuias>
        </ans:prestadorParaOperadora>
      </ans:mensagemTISS>`;

    const res = await caller("admin").importarXmlNaConta({
      fabricaContaId: 10,
      nomeArquivo: "guia-CONTA-REGRESSAO-SINTETICA.xml",
      conteudoBase64: Buffer.from(xmlTiss, "utf8").toString("base64"),
      etapaXml: "faturamento",
      avancarSetorAutomatico: true,
    });

    expect(res.sucesso).toBe(true);
    expect(res.numeroGuia).toBe("CONTA-REGRESSAO-SINTETICA");

    // Verificar que inseriu em faturamento_tiss e contas_convenio_itens com tipoItem maiúsculo padronizado, setor UTI e prestador executante
    const arraysInseridos = writes.map(w => w.values).filter(Array.isArray);
    expect(arraysInseridos.length).toBeGreaterThanOrEqual(2);
    const tissInserido = writes.find(w => w.table === getTableName(faturamentoTiss))!.values[0];
    const ccItemInserido = writes.find(w => w.table === getTableName(contasConvenioItens))!.values[0];

    expect(tissInserido).toMatchObject({
      estabelecimentoId: 3,
      numeroGuiaPrestador: "CONTA-REGRESSAO-SINTETICA",
      tipoItem: "PROCEDIMENTO",
      codigoItem: "10102019",
      codigoPrestadorExecutante: "05562645000131",
    });

    const { formatDateBR, toInputDateValue } = await import("../client/src/lib/dateUtils");
    expect(formatDateBR(ccItemInserido.dataExecucao)).toBe("02/10/2026");
    expect(toInputDateValue(ccItemInserido.dataExecucao)).toBe("2026-10-02");
    expect(formatDateBR(new Date("2026-10-27T00:00:00.000Z"))).toBe("27/10/2026");
    expect(formatDateBR("2026-10-27T00:00:00.000Z")).toBe("27/10/2026");
    expect(toInputDateValue(new Date("2026-10-27T00:00:00.000Z"))).toBe("2026-10-27");

    expect(ccItemInserido).toMatchObject({
      estabelecimentoId: 3,
      numeroConta: "CONTA-REGRESSAO-SINTETICA",
      pacienteNome: "PACIENTE SINTETICA",
      tipoItem: "PROCEDIMENTO",
      codigoItem: "10102019",
      codigoItemTuss: "10102019",
      setor: "UTI",
      codigoPrestadorExecutante: "05562645000131",
    });
    const satellite = rows(state, xmlItensAuditoriaTiss);
    expect(satellite).toHaveLength(1);
    expect(satellite[0]).toMatchObject({ arquivoId: tissInserido.arquivoId, estabelecimentoId: 3, convenioId: 55, sequencialItem: tissInserido.sequencialItem, codigoItem: tissInserido.codigoItem, numeroGuiaPrestador: tissInserido.numeroGuiaPrestador });
    expect(locks).toContain(getTableName(arquivos));
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(commits).toHaveBeenCalledOnce();
    expect(rollback).not.toHaveBeenCalled();

    // Falha no satélite e depois de sua inserção devem desfazer a mesma
    // transação inteira e preservar a publicação anterior, não só o log.
    for (const table of [xmlItensAuditoriaTiss, contasConvenioItens]) {
      failAt = getTableName(table);
      const before = structuredClone(state), start = writes.length;
      await expect(caller("admin").importarXmlNaConta({ fabricaContaId: 10, nomeArquivo: "synthetic-retry.xml", conteudoBase64: Buffer.from(xmlTiss).toString("base64"), etapaXml: "faturamento", avancarSetorAutomatico: true })).rejects.toThrow("SYNTHETIC_PUBLISH_FAILURE");
      expect(state).toEqual(before);
      expect(writes.slice(start).some(w => w.table === getTableName(faturamentoTiss))).toBe(true);
      expect(writes.slice(start).some(w => w.table === getTableName(xmlItensAuditoriaTiss))).toBe(true);
      expect(commits).toHaveBeenCalledOnce();
    }
    expect(rollback).toHaveBeenCalledTimes(2);
    expect(db.transaction).toHaveBeenCalledTimes(3);
  });
});

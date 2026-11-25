import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { TODOS_SETORES_OPERACIONAIS, setoresConsultaDoPerfil } from "../shared/fabricaSetores";

const scope = vi.hoisted(() => ({
  exigirAcessoFabrica: vi.fn(),
  exigirHospitalProprietario: vi.fn(),
  resolverHospitaisAutorizados: vi.fn(),
  autorizarLoteHospitalar: vi.fn(),
}));
vi.mock("./hospitalScope", () => ({ ...scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  getDb: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
}));
vi.mock("./xmlImportacaoLoteVault", () => ({
  armazenamentoXmlImportacaoPronto: () => true,
  criarChaveStorageXmlImportacao: () => "cofre-sintetico.enc",
  salvarXmlImportacaoProtegido: vi.fn(),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: vi.fn() }));

import { getDb, verificarPermissaoEstabelecimento } from "./db";
import { obterPerfilPersonalizadoColaborador } from "./fabricaPerfilColaborador";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { convenios, convenioCalendarioFechamento } from "../drizzle/schema";

const dialect = new MySqlDialect();
const user = { id: 71, role: "user", name: "Operador sintético", email: "operador@example.test" };
const cadastro = {
  hospitalEstabelecimentoId: 20,
  nomePaciente: "Paciente sintético",
  tipoAtendimento: "internacao" as const,
  dataEntrada: "2026-10-01",
  dataRecebimentoSafatle: "2026-10-02",
};
const contasSinteticas = [
  { id: 1, hospital_estabelecimento_id: 20, setor_atual: "faturamento" },
  { id: 2, hospital_estabelecimento_id: 31, setor_atual: "faturamento" },
  { id: 3, hospital_estabelecimento_id: 99, setor_atual: "faturamento" },
  { id: 4, hospital_estabelecimento_id: 20, setor_atual: "recepcao" },
  { id: 5, hospital_estabelecimento_id: 20, setor_atual: "auditoria_interna" },
  { id: 6, hospital_estabelecimento_id: 20, setor_atual: "limpeza_prontuario" },
  { id: 7, hospital_estabelecimento_id: 20, setor_atual: "enviado_convenio" },
  { id: 8, hospital_estabelecimento_id: 20, setor_atual: "recursos" },
  { id: 9, hospital_estabelecimento_id: 20, setor_atual: "finalizado" },
];

type Query = { sql: string; params: unknown[] };
function caller(role = "user") {
  return fabricaFaturamentoRouter.createCaller({ user: { ...user, role }, req: {}, res: {} } as any);
}
function perfil(setoresPermitidos: string[] = ["faturamento"], hospitaisPermitidos: number[] = [20]) {
  return JSON.stringify({ cargoSetor: "Perfil sintético", setoresPermitidos, hospitaisPermitidos, verRelatoriosGerenciais: true });
}
/** Tokens externos: aspas e parênteses de EXISTS não pertencem ao escopo da população. */
function tokensExternos(sql: string): Array<{ word: string; start: number; end: number }> {
  const tokens: Array<{ word: string; start: number; end: number }> = [];
  let depth = 0, quote = "";
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    if (quote) {
      if (char === "\\") { i++; continue; }
      if (char === quote) {
        if (sql[i + 1] === quote) { i++; continue; }
        quote = "";
      }
      continue;
    }
    if (["'", '"', "`"].includes(char)) { quote = char; continue; }
    if (char === "(") { depth++; continue; }
    if (char === ")") { if (--depth < 0) throw new Error("SYNTHETIC_UNBALANCED_SQL"); continue; }
    if (depth === 0 && /[a-z_]/i.test(char)) {
      const start = i;
      while (i + 1 < sql.length && /[a-z0-9_]/i.test(sql[i + 1])) i++;
      tokens.push({ word: sql.slice(start, i + 1).toUpperCase(), start, end: i + 1 });
    }
  }
  if (depth || quote) throw new Error("SYNTHETIC_UNBALANCED_SQL");
  return tokens;
}
function clausulaExterna(query: Query, word: string): Query {
  const tokens = tokensExternos(query.sql);
  const start = tokens.find(token => token.word === word);
  if (!start) throw new Error(`Cláusula externa ausente: ${word}`);
  const end = tokens.find(token => token.start > start.start && ["FROM", "WHERE", "ORDER", "GROUP", "LIMIT", "OFFSET"].includes(token.word))?.start ?? query.sql.length;
  const offset = (query.sql.slice(0, start.end).match(/\?/g) || []).length;
  const sql = query.sql.slice(start.end, end).trim();
  const count = (sql.match(/\?/g) || []).length;
  return { sql, params: query.params.slice(offset, offset + count) };
}
function valoresIn(query: Query, coluna: string): unknown[] {
  query = clausulaExterna(query, "WHERE");
  const match = new RegExp(`\\b${coluna.replaceAll(".", "\\.")} IN \\(([^)]*)\\)`).exec(query.sql);
  if (!match) throw new Error(`Predicado IN ausente: ${coluna}`);
  const offset = (query.sql.slice(0, match.index).match(/\?/g) || []).length;
  const count = (match[1].match(/\?/g) || []).length;
  return query.params.slice(offset, offset + count);
}
function predicado(query: Query): string {
  return clausulaExterna(query, "WHERE").sql;
}
function mockDb(observacao: string | null, otherProfiles: any[] = []) {
  const queries: Query[] = [];
  const contextQueries: Query[] = [];
  const row = observacao === null ? [] : [{ id: 10, usuario_id: user.id, usuario_nome: "Nome salvo", observacao }];
  const execute = vi.fn(async (statement: SQL) => {
    const query = dialect.sqlToQuery(statement);
    const q: Query = { sql: query.sql.replace(/\s+/g, " ").trim(), params: query.params };
    queries.push(q);
    const from = clausulaExterna(q, "FROM").sql;
    const table = from.split(" ")[0];
    if (table === "fabrica_metas") return [q.sql.includes("LIMIT 1") ? row : [...row, ...otherProfiles], []];
    if (table === "estabelecimentos") return [[{ id: 20, nome: "Hospital 20" }, { id: 31, nome: "Hospital 31" }], []];
    if (table === "convenios") return [[], []];
    if (table === "users") return [[user], []];
    if (q.sql.includes("responsavel_atual_id as usuarioId")) return [[], []];
    if (table !== "fabrica_contas") throw new Error(`SQL inesperado no mock: ${q.sql}`);
    // Interpretação estritamente in-memory dos dois predicados esperados, sem executar SQL.
    const hospitalCol = /^fabrica_contas fc\b/.test(from) ? "fc.hospital_estabelecimento_id" : "hospital_estabelecimento_id";
    const setorCol = hospitalCol.startsWith("fc.") ? "fc.setor_atual" : "setor_atual";
    const rows = predicado(q) === "FALSE" ? [] : contasSinteticas.filter((conta) =>
      valoresIn(q, hospitalCol).includes(conta.hospital_estabelecimento_id) && valoresIn(q, setorCol).includes(conta.setor_atual),
    );
    if (q.sql.includes("GROUP BY setor_atual")) {
      return [[...new Set(rows.map((r) => r.setor_atual))].map((setor) => ({
        setor, totalContas: rows.filter((r) => r.setor_atual === setor).length,
        devolvidasErro: 0, emAndamento: 0, emFila: 0, ipasgoAcima800: 0, valorTotal: 0, mediaHorasNoSetor: 0,
      })), []];
    }
    // PR209 totaliza/pagina a mesma população avaliada, sem COUNT/LIMIT paralelo.
    expect(q.sql).not.toMatch(/\b(?:COUNT|LIMIT|OFFSET)\b/);
    return [rows, []];
  });
  const db = {
    transaction: vi.fn(async (fn: any): Promise<any> => fn(db)),
    execute,
    select: vi.fn(() => ({ from: (table: any) => ({ where: async (condition: SQL) => {
      const q = dialect.sqlToQuery(condition);
      contextQueries.push(q);
      if (table === convenios) {
        expect(q.sql).toContain("`convenios`.`estabelecimentoId` in (");
        expect(q.sql).toContain(" or "); expect(q.sql).toContain("is null");
        const autorizados = await scope.resolverHospitaisAutorizados.mock.results.at(-1)!.value;
        expect(q.params.length).toBeGreaterThan(0);
        expect(q.params.every(id => autorizados.includes(id))).toBe(true);
        // Estas contas sintéticas não têm convênio; ausência comprovada não é falha.
        return [];
      }
      if (table === convenioCalendarioFechamento) throw new Error("Calendário sem IDs canônicos não deve ser consultado.");
      throw new Error("Tabela inesperada no contexto sintético.");
    } }) })),
    insert: vi.fn(() => ({ values: vi.fn().mockResolvedValue([{ insertId: 100 }]) })),
    update: vi.fn(),
    delete: vi.fn(),
  };
  vi.mocked(getDb).mockResolvedValue(db as any);
  return { ...db, queries, contextQueries, accountQueries: () => queries.filter((q) => q.sql.includes("FROM fabrica_contas") && !q.sql.includes("responsavel_atual_id as usuarioId")) };
}
function esperarEscopo(query: Query, hospitais: number[], setores: string[], alias = "fc.") {
  expect(valoresIn(query, `${alias}hospital_estabelecimento_id`)).toEqual(hospitais);
  expect(new Set(valoresIn(query, `${alias}setor_atual`))).toEqual(new Set(setores));
  expect(query.sql).not.toContain("IN ()");
}

describe("Issue155: perfil salvo isolado no DTO e leituras da Fábrica", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([20, 31]);
    scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
    // Todos os casos partem de um gerente real da Central; salvo não pode ganhar bypass.
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
  });

  it("fixture distingue subconsultas ANS e preserva WHERE externo e offset dos parâmetros", () => {
    const query: Query = {
      sql: "SELECT COUNT(*), SUM(CASE WHEN EXISTS (SELECT 1 FROM convenios ai WHERE ai.id = ? AND ai.nome = 'WHERE FROM (COUNT)') THEN 1 ELSE 0 END) FROM fabrica_contas WHERE hospital_estabelecimento_id IN (?) AND setor_atual IN (?) GROUP BY setor_atual",
      params: [55, 20, "faturamento"],
    };
    expect(clausulaExterna(query, "FROM").sql).toBe("fabrica_contas");
    expect(predicado(query)).toBe("hospital_estabelecimento_id IN (?) AND setor_atual IN (?)");
    expect(valoresIn(query, "hospital_estabelecimento_id")).toEqual([20]);
    expect(valoresIn(query, "setor_atual")).toEqual(["faturamento"]);
    expect(() => valoresIn({ ...query, sql: query.sql.replace("hospital_estabelecimento_id IN (?)", "TRUE") }, "hospital_estabelecimento_id")).toThrow("Predicado IN ausente");
  });

  it("gerente Central com perfil só Faturamento recebe DTO efetivo e cadastro Recepção é FORBIDDEN antes do insert", async () => {
    const db = mockDb(perfil());
    const efetivo = await obterPerfilPersonalizadoColaborador(db, user);
    const dto = await caller().dadosAuxiliares();
    expect(dto.meuPerfil).toEqual(efetivo);
    expect(dto.meuPerfil).toMatchObject({ setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], isGestorFabrica: false });
    expect(dto.podeGerenciarEquipe).toBe(true);
    expect(dto.hospitais.map((h: any) => h.id)).toEqual([20]);
    expect(dto.todosHospitaisEscopo.map((h: any) => h.id)).toEqual([20, 31]);
    expect(dto.colaboradores[0]).toMatchObject({ setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], isGestorFabrica: false });
    expect(verificarPermissaoEstabelecimento).toHaveBeenCalledWith(71, 2160001, "gerenciar");
    await expect(caller().cadastrarContaRecepcao(cadastro)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("perfil salvo completo também permanece efetivo sem inventar override de gestor", async () => {
    const db = mockDb(perfil([...TODOS_SETORES_OPERACIONAIS], []));
    const efetivo = await obterPerfilPersonalizadoColaborador(db, user);
    const dto = await caller().dadosAuxiliares();
    expect(dto.meuPerfil).toEqual(efetivo);
    expect(dto.meuPerfil).toMatchObject({ cargoSetor: "Perfil sintético", hospitaisPermitidos: [], verRelatoriosGerenciais: true, isGestorFabrica: false });
    expect(dto.podeGerenciarEquipe).toBe(true);
  });

  it("pedido explícito de Recepção fora do perfil é bloqueado antes da SQL das contas e count", async () => {
    const db = mockDb(perfil());
    await expect(caller().listarContas({ setorAtual: "recepcao" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.execute).toHaveBeenCalledOnce();
    expect(db.accountQueries()).toEqual([]);
  });

  it("todos é somente a união permitida; total deriva da listagem com IN de setor e interseção hospitalar", async () => {
    const db = mockDb(perfil(["faturamento"], [20, 99]));
    const result = await caller().listarContas();
    expect(result.contas.map((c) => c.id)).toEqual([1]);
    expect(result).toMatchObject({ total: 1, totalPages: 1 });
    const [list] = db.accountQueries();
    expect(db.accountQueries()).toHaveLength(1);
    esperarEscopo(list, [20], ["faturamento"]);
    expect(db.contextQueries.map(q => q.params)).toEqual([[20, 31]]);
    expect(list.params).toEqual([20, "faturamento"]);
    expect(list.sql).not.toMatch(/\b(?:COUNT|LIMIT|OFFSET)\b/);
  });

  it("setor explícito autorizado continua limitado e população antes da paginação mantém todos os filtros", async () => {
    const db = mockDb(perfil(["faturamento", "auditoria_interna"], [20, 99]));
    const result = await caller().listarContas({
      setorAtual: "faturamento", statusSetor: "fila", convenioId: 55,
      faturistaId: 71, responsavelAtualId: 72, search: "sintético",
      dataInicio: "2026-10-01", dataFim: "2026-10-31", page: 2, pageSize: 10,
    });
    const [list] = db.accountQueries();
    expect(db.accountQueries()).toHaveLength(1);
    esperarEscopo(list, [20], ["faturamento"]);
    expect(list.params).toEqual([20, "faturamento", "fila", 55, 71, 72, "2026-10-01", "2026-10-31", ...Array(5).fill("%sintético%")]);
    expect(predicado(list)).toContain("fc.status_setor = ?");
    expect(predicado(list)).toContain("fc.convenio_id = ?");
    expect(predicado(list)).toContain("fc.faturista_id = ?");
    expect(predicado(list)).toContain("fc.responsavel_atual_id = ?");
    expect(predicado(list)).toContain("DATE(fc.data_recebimento_safatle) >= ?");
    expect(predicado(list)).toContain("DATE(fc.data_recebimento_safatle) <= ?");
    for (const field of ["nome_paciente", "numero_atendimento", "numero_conta_hospital", "numero_guia", "convenio_nome"]) expect(predicado(list)).toContain(`fc.${field} LIKE ?`);
    expect(list.sql).not.toMatch(/\b(?:COUNT|LIMIT|OFFSET)\b/);
    // O mock acima interpreta apenas hospital/setor; estes asserts provam paginação,
    // não a execução física dos filtros adicionais que são conferidos no SQL.
    expect(result).toMatchObject({ contas: [], total: 1, page: 2, pageSize: 10, totalPages: 1 });
  });

  it("resumo e seus COUNT agregados respeitam o mesmo escopo da população totalizada na listagem", async () => {
    const db = mockDb(perfil(["faturamento"], [20, 99]));
    const listResult = await caller().listarContas();
    const result = await caller().resumoSetores();
    expect(result.totalGeralContas).toBe(1);
    expect(result.totalGeralContas).toBe(listResult.total);
    expect(result.porSetor.faturamento.totalContas).toBe(1);
    expect(result.porSetor.recepcao.totalContas).toBe(0);
    const [list, summary] = db.accountQueries();
    expect(db.accountQueries()).toHaveLength(2);
    esperarEscopo(summary, [20], ["faturamento"], "");
    expect(summary.sql).toContain("COUNT(*) as totalContas");
    expect(predicado(summary)).toBe(predicado(list).replaceAll("fc.", ""));
    expect(summary.params).toEqual(list.params);
  });

  it("selecionar hospital autorizado mas fora do perfil resulta zero, nunca amplia", async () => {
    scope.resolverHospitaisAutorizados.mockResolvedValue([31]);
    const db = mockDb(perfil());
    await expect(caller().listarContas({ hospitalEstabelecimentoId: 31 })).resolves.toMatchObject({ contas: [], total: 0 });
    await expect(caller().resumoSetores({ hospitalEstabelecimentoId: 31 })).resolves.toMatchObject({ totalGeralContas: 0 });
    expect(db.accountQueries()).toHaveLength(2);
    for (const q of db.accountQueries()) expect(predicado(q)).toBe("FALSE");
  });

  it("perfil salvo vazio produz SQL falsa em listagem/count/resumo mesmo com gerenciar Central", async () => {
    const db = mockDb(perfil([], []));
    const dto = await caller().dadosAuxiliares();
    expect(dto.meuPerfil.setoresPermitidos).toEqual([]);
    expect(dto.meuPerfil.isGestorFabrica).toBe(false);
    expect(dto.podeGerenciarEquipe).toBe(true);
    await expect(caller().listarContas()).resolves.toMatchObject({ contas: [], total: 0, totalPages: 0 });
    await expect(caller().resumoSetores()).resolves.toMatchObject({ totalGeralContas: 0, totalGeralValor: 0 });
    expect(db.accountQueries()).toHaveLength(2);
    for (const q of db.accountQueries()) {
      expect(predicado(q)).toBe("FALSE");
      expect(q.sql).not.toContain("IN ()");
    }
    await expect(caller().listarContas({ setorAtual: "faturamento" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("hospitais vazios no perfil não removem autorização hospitalar legada, mas preservam setores", async () => {
    const db = mockDb(perfil(["faturamento"], []));
    const result = await caller().listarContas();
    expect(result.contas.map((c) => c.id)).toEqual([1, 2]);
    for (const q of db.accountQueries()) esperarEscopo(q, [20, 31], ["faturamento"]);
  });

  it("PR209 total e páginas usam somente a população permitida, nunca hospital ou setor excluído", async () => {
    const db = mockDb(perfil(["faturamento"], []));
    const page1 = await caller().listarContas({ page: 1, pageSize: 1 });
    const page2 = await caller().listarContas({ page: 2, pageSize: 1 });
    const page3 = await caller().listarContas({ page: 3, pageSize: 1 });
    expect(page1).toMatchObject({ total: 2, totalPages: 2, page: 1, pageSize: 1 });
    expect(page2).toMatchObject({ total: 2, totalPages: 2, page: 2, pageSize: 1 });
    expect(page3).toMatchObject({ contas: [], total: 2, totalPages: 2 });
    expect(page1.contas.map(c => c.id)).toEqual([1]);
    expect(page2.contas.map(c => c.id)).toEqual([2]);
    expect(db.accountQueries()).toHaveLength(3);
    for (const q of db.accountQueries()) {
      esperarEscopo(q, [20, 31], ["faturamento"]);
      expect(q.params).toEqual([20, 31, "faturamento"]);
      expect(q.sql).not.toMatch(/\b(?:COUNT|LIMIT|OFFSET)\b/);
    }
    expect(db.contextQueries.map(q => q.params)).toEqual([[20, 31], [20, 31], [20, 31]]);
  });

  it.each(["dadosAuxiliares", "listarContas"] as const)("PR209 erro de contexto nega %s sem fallback ou escrita", async endpoint => {
    const db = mockDb(perfil());
    db.select.mockImplementation(() => { throw new Error("SYNTHETIC_CONTEXT_FAILURE"); });
    await expect(caller()[endpoint]()).rejects.toThrow("SYNTHETIC_CONTEXT_FAILURE");
    // Auxiliares tenta dois mapeamentos hospitalares (falha capturada) antes do
    // contexto canônico; listagem lê somente o contexto. Nenhuma falha libera DTO.
    expect(db.select).toHaveBeenCalledTimes(endpoint === "dadosAuxiliares" ? 3 : 1);
    expect(db.insert).not.toHaveBeenCalled(); expect(db.update).not.toHaveBeenCalled(); expect(db.delete).not.toHaveBeenCalled();
    if (endpoint === "listarContas") {
      expect(db.accountQueries()).toHaveLength(1);
      esperarEscopo(db.accountQueries()[0], [20], ["faturamento"]);
    }
  });

  it.each(["{corrompido", perfil(["setor_invalido"]), perfil(["faturamento"], [0])])("perfil corrupto nega DTO, listagem e resumo sem fallback: %s", async (saved) => {
    const db = mockDb(saved);
    await expect(caller().dadosAuxiliares()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().listarContas()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().resumoSetores()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().cadastrarContaRecepcao(cadastro)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.accountQueries()).toEqual([]);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("perfil de outro colaborador corrupto não derruba o perfil efetivo atual", async () => {
    const db = mockDb(perfil(), [{ id: 11, usuario_id: 88, usuario_nome: "Outro sintético", observacao: "{corrompido" }]);
    await expect(caller().dadosAuxiliares()).resolves.toMatchObject({ meuPerfil: { setoresPermitidos: ["faturamento"], isGestorFabrica: false } });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("podeGerenciarEquipe permanece independente do perfil operacional e de ver relatórios", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);
    mockDb(perfil());
    await expect(caller().dadosAuxiliares()).resolves.toMatchObject({
      podeGerenciarEquipe: false,
      meuPerfil: { verRelatoriosGerenciais: true, isGestorFabrica: false, setoresPermitidos: ["faturamento"] },
    });
  });

  it.each([true, false])("ausência comprovada de perfil mantém legado (gerenciar Central=%s)", async (gerenciar) => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(gerenciar);
    const db = mockDb(null);
    const dto = await caller().dadosAuxiliares();
    expect(dto.meuPerfil.setoresPermitidos).toEqual([...TODOS_SETORES_OPERACIONAIS]);
    expect(dto.meuPerfil.isGestorFabrica).toBe(gerenciar);
    expect(dto.podeGerenciarEquipe).toBe(gerenciar);
    const result = await caller().listarContas();
    expect(result.total).toBe(8);
    await expect(caller().resumoSetores()).resolves.toMatchObject({ totalGeralContas: 8 });
    for (const q of db.accountQueries()) esperarEscopo(q, [20, 31], setoresConsultaDoPerfil(TODOS_SETORES_OPERACIONAIS), q.sql.includes("FROM fabrica_contas fc") ? "fc." : "");
    await expect(caller().cadastrarContaRecepcao(cadastro)).resolves.toMatchObject({ sucesso: true });
    expect(db.insert).toHaveBeenCalledTimes(2);
  });

  it.each([perfil([], [99]), "{corrompido"])("admin mantém bypass de perfil salvo vazio/corrupto sem ampliar hospitais", async (saved) => {
    const db = mockDb(saved);
    const dto = await caller("admin").dadosAuxiliares();
    expect(dto.meuPerfil).toMatchObject({ setoresPermitidos: [...TODOS_SETORES_OPERACIONAIS], hospitaisPermitidos: [], isGestorFabrica: true });
    const result = await caller("admin").listarContas();
    expect(result.total).toBe(8);
    await expect(caller("admin").resumoSetores()).resolves.toMatchObject({ totalGeralContas: 8 });
    for (const q of db.accountQueries()) esperarEscopo(q, [20, 31], setoresConsultaDoPerfil(TODOS_SETORES_OPERACIONAIS), q.sql.includes("FROM fabrica_contas fc") ? "fc." : "");
    expect(db.queries.some((q) => q.sql.includes("FROM fabrica_metas") && q.sql.includes("LIMIT 1"))).toBe(false);
    await expect(caller("admin").cadastrarContaRecepcao(cadastro)).resolves.toMatchObject({ sucesso: true });
  });

  it.each(["limpeza_prontuario", "recursos"])("perfil %s preserva acesso compartilhado mas isola Limpeza de Enviado/Recursos na listagem", async (setor) => {
    const db = mockDb(perfil([setor]));
    const all = await caller().listarContas();
    expect(all.contas.map((c) => c.id)).toEqual([6, 7, 8, 9]);
    for (const q of db.accountQueries()) esperarEscopo(q, [20], ["limpeza_prontuario", "enviado_convenio", "recursos", "finalizado"]);

    // Etapa 5 (Limpeza) deve listar apenas contas em limpeza_prontuario (não duplica contas já enviadas)
    const limpeza = await caller().listarContas({ setorAtual: "limpeza_prontuario" });
    expect(limpeza.contas.map((c) => c.id)).toEqual([6]);
    esperarEscopo(db.accountQueries().at(-1)!, [20], ["limpeza_prontuario"]);

    // Etapa 6 (Enviado / Recursos) deve listar apenas enviado_convenio + recursos + finalizado (não inclui limpeza)
    for (const selected of ["enviado_convenio", "recursos"] as const) {
      const result = await caller().listarContas({ setorAtual: selected });
      expect(result.contas.map((c) => c.id)).toEqual([7, 8, 9]);
      esperarEscopo(db.accountQueries().at(-1)!, [20], ["enviado_convenio", "recursos", "finalizado"]);
    }

    await expect(caller().listarContas({ setorAtual: "finalizado" })).resolves.toMatchObject({ total: 1 });
    esperarEscopo(db.accountQueries().at(-1)!, [20], ["finalizado"]);

    const resumo = await caller().resumoSetores();
    expect(resumo.totalGeralContas).toBe(4);
    expect(resumo.porSetor.limpeza_prontuario.totalContas).toBe(1);
    expect(resumo.porSetor.enviado_convenio.totalContas).toBe(3);
    esperarEscopo(db.accountQueries().at(-1)!, [20], ["limpeza_prontuario", "enviado_convenio", "recursos", "finalizado"], "");
    await expect(caller().listarContas({ setorAtual: "faturamento" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("resumoSetores soma enviado_convenio + recursos + finalizado independentemente da ordem do GROUP BY", async () => {
    const db = mockDb(null);
    db.execute.mockImplementationOnce(async () => [[
      { setor: "finalizado", totalContas: 2, devolvidasErro: 0, emAndamento: 0, emFila: 0, ipasgoAcima800: 1, valorTotal: 200, mediaHorasNoSetor: 10 },
      { setor: "recursos", totalContas: 3, devolvidasErro: 1, emAndamento: 1, emFila: 2, ipasgoAcima800: 0, valorTotal: 300, mediaHorasNoSetor: 25 },
      { setor: "enviado_convenio", totalContas: 4, devolvidasErro: 0, emAndamento: 0, emFila: 0, ipasgoAcima800: 2, valorTotal: 400, mediaHorasNoSetor: 15 },
      { setor: "limpeza_prontuario", totalContas: 5, devolvidasErro: 0, emAndamento: 2, emFila: 3, ipasgoAcima800: 0, valorTotal: 500, mediaHorasNoSetor: 5 },
    ], []]);

    const resumo = await caller("admin").resumoSetores();
    expect(resumo.porSetor.limpeza_prontuario.totalContas).toBe(5);
    expect(resumo.porSetor.enviado_convenio.totalContas).toBe(9);
    expect(resumo.porSetor.enviado_convenio.ipasgoAcima800).toBe(3);
    expect(resumo.porSetor.enviado_convenio.valorTotal).toBe(900);
    expect(resumo.porSetor.enviado_convenio.mediaHorasNoSetor).toBe(25);
    expect(resumo.totalGeralContas).toBe(14);
  });
});

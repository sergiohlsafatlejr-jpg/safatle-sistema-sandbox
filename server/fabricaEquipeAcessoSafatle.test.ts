import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";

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
  verificarPermissaoEstabelecimento: vi.fn(),
}));

vi.mock("./xmlImportacaoLoteVault", () => ({
  armazenamentoXmlImportacaoPronto: () => true,
  criarChaveStorageXmlImportacao: () => "cofre-sintetico.enc",
  salvarXmlImportacaoProtegido: vi.fn(async () => undefined),
  lerXmlImportacaoProtegido: vi.fn(),
  XML_IMPORTACAO_MAX_FILE_BYTES: 16 * 1024 * 1024,
}));

vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: vi.fn(async () => ({ inseridos: 1, total: 1 })),
}));

import { getDb, verificarPermissaoEstabelecimento } from "./db";
import {
  parsePerfilObservacao,
  perfilEstaAtivoNaEsteira,
} from "./fabricaPerfilColaborador";
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";

const dialect = new MySqlDialect();

function makeCaller(role = "user", id = 71) {
  return fabricaFaturamentoRouter.createCaller({
    user: { id, role, name: "Gestor Teste", email: "gestor@safatle.test" },
    req: {},
    res: {},
  } as any);
}

describe("Perfis da Esteira: ativo, removido e modo somenteViaSafatle", () => {
  it("reconhece perfil ativo com somenteViaSafatle e bloqueia perfil removido (ativo=false)", () => {
    const ativo = parsePerfilObservacao(
      JSON.stringify({
        cargoSetor: "Faturista",
        setoresPermitidos: ["faturamento", "auditoria_interna"],
        hospitaisPermitidos: [20],
        verRelatoriosGerenciais: false,
        ativo: true,
        somenteViaSafatle: true,
      }),
      10,
      "Ana",
    );
    expect(perfilEstaAtivoNaEsteira(ativo)).toBe(true);
    expect(ativo.somenteViaSafatle).toBe(true);
    expect(ativo.ativo).toBe(true);

    const removido = parsePerfilObservacao(
      JSON.stringify({
        cargoSetor: "Removido da Esteira",
        setoresPermitidos: ["faturamento"],
        hospitaisPermitidos: [20],
        verRelatoriosGerenciais: true,
        ativo: false,
        somenteViaSafatle: true,
      }),
      11,
      "Bruno",
    );
    expect(removido.ativo).toBe(false);
    expect(removido.setoresPermitidos).toEqual([]);
    expect(removido.hospitaisPermitidos).toEqual([]);
    expect(removido.verRelatoriosGerenciais).toBe(false);
    expect(perfilEstaAtivoNaEsteira(removido)).toBe(false);
  });

  it("falha fechado para tipos inválidos em ativo ou somenteViaSafatle", () => {
    expect(() =>
      parsePerfilObservacao(
        JSON.stringify({
          cargoSetor: "Faturista",
          setoresPermitidos: ["faturamento"],
          hospitaisPermitidos: [],
          verRelatoriosGerenciais: false,
          ativo: "sim",
        }),
        10,
        "Ana",
      ),
    ).toThrow(/Não foi possível validar seu perfil/);

    expect(() =>
      parsePerfilObservacao(
        JSON.stringify({
          cargoSetor: "Faturista",
          setoresPermitidos: ["faturamento"],
          hospitaisPermitidos: [],
          verRelatoriosGerenciais: false,
          somenteViaSafatle: "sim",
        }),
        10,
        "Ana",
      ),
    ).toThrow(/Não foi possível validar seu perfil/);
  });
});

describe("fabricaFaturamentoRouter: equipe ativa, modo somente SAFATLE e remoção da Esteira", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    scope.resolverHospitaisAutorizados.mockResolvedValue([20, 31]);
    scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(true);
  });

  it("dadosAuxiliares lista em colaboradores apenas membros ativos na Esteira e separa usuários disponíveis", async () => {
    const perfisSalvos = [
      {
        id: 20,
        usuario_id: 71,
        usuario_nome: "Ana Faturista",
        observacao: JSON.stringify({
          cargoSetor: "Faturista",
          setoresPermitidos: ["faturamento"],
          hospitaisPermitidos: [20],
          verRelatoriosGerenciais: false,
          ativo: true,
          somenteViaSafatle: true,
        }),
      },
      {
        id: 19,
        usuario_id: 72,
        usuario_nome: "Bruno Financeiro",
        observacao: JSON.stringify({
          cargoSetor: "Removido da Esteira",
          setoresPermitidos: [],
          hospitaisPermitidos: [],
          verRelatoriosGerenciais: false,
          ativo: false,
          somenteViaSafatle: true,
        }),
      },
    ];
    const usuariosBanco = [
      { id: 71, name: "Ana Faturista", email: "ana@safatle.test", role: "user" },
      { id: 72, name: "Bruno Financeiro", email: "bruno@safatle.test", role: "user" },
      { id: 73, name: "Carla Cliente Hospital", email: "carla@hosp.test", role: "user" },
    ];

    const selectChain = () => ({
      from: () => ({
        where: () => Object.assign(Promise.resolve([]), { limit: async () => [] }),
      }),
    });

    const db = {
      select: vi.fn(selectChain),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        if (s.includes("FROM fabrica_metas") && s.includes("LIMIT 1")) {
          return [[perfisSalvos[0]], []];
        }
        if (s.includes("FROM fabrica_metas")) {
          return [perfisSalvos, []];
        }
        if (s.includes("FROM estabelecimentos")) {
          return [[{ id: 20, nome: "Hospital Alfa" }, { id: 31, nome: "Hospital Beta" }], []];
        }
        if (s.includes("FROM convenios")) return [[], []];
        if (s.includes("FROM users")) return [usuariosBanco, []];
        if (s.includes("responsavel_atual_id as usuarioId")) return [[{ usuarioId: 71, setorAtual: "faturamento", totalAtivas: 3 }], []];
        return [[], []];
      }),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    const dto = await makeCaller("admin", 1).dadosAuxiliares();

    expect(dto.colaboradores.map((c: any) => c.id)).toEqual([71]);
    expect(dto.colaboradores[0]).toMatchObject({
      id: 71,
      nome: "Ana Faturista",
      somenteViaSafatle: true,
      ativo: true,
      contasEmAndamento: 3,
    });
    expect(dto.usuariosDisponiveisParaEsteira).toEqual([
      expect.objectContaining({ id: 72, statusEsteira: "removido" }),
      expect.objectContaining({ id: 73, statusEsteira: "nao_incluido" }),
    ]);
  });

  it("salvarPerfilColaborador grava somenteEsteira='nao' na SAFATLE e 'sim' nos hospitais quando somenteViaSafatle=true", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const insertedValues: any[] = [];

    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Operadora Clara", role: "user" }],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(async (v: any) => {
          insertedValues.push(v);
          return [{ insertId: 1 }];
        }),
      })),
      delete: vi.fn(),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        sqlExecutados.push({ sql: q.sql.replace(/\s+/g, " ").trim(), params: q.params });
        return [[], []];
      }),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await makeCaller("user", 71).salvarPerfilColaborador({
      colaboradorId: 88,
      cargoSetor: "Faturista",
      setoresPermitidos: ["faturamento", "limpeza_prontuario"],
      hospitaisPermitidos: [20],
      verRelatoriosGerenciais: false,
      somenteViaSafatle: true,
    });

    expect(res.sucesso).toBe(true);
    expect(db.delete).not.toHaveBeenCalled();

    const perfilSalvo = JSON.parse(insertedValues[0].observacao);
    expect(perfilSalvo).toMatchObject({
      cargoSetor: "Faturista",
      setoresPermitidos: ["faturamento", "limpeza_prontuario"],
      hospitaisPermitidos: [20],
      ativo: true,
      somenteViaSafatle: true,
    });

    // Central SAFATLE inserida com somenteEsteira = 'nao'
    const insertCentral = sqlExecutados.find(
      (q) => q.sql.includes("INSERT INTO permissoesEstabelecimento") && q.params.includes(2160001),
    );
    expect(insertCentral).toBeDefined();
    expect(insertCentral!.sql).toContain("'nao'");

    // Hospital 20 inserido com somenteEsteira = 'sim'
    const insertHospital = sqlExecutados.find(
      (q) => q.sql.includes("INSERT INTO permissoesEstabelecimento") && q.params.includes(20),
    );
    expect(insertHospital).toBeDefined();
    expect(insertHospital!.params).toContain("sim");

    // Limpeza de hospitais somenteEsteira fora do escopo [20]
    const deleteForaEscopo = sqlExecutados.find(
      (q) => q.sql.includes("DELETE FROM permissoesEstabelecimento") && q.sql.includes("somenteEsteira = 'sim'"),
    );
    expect(deleteForaEscopo).toBeDefined();
    expect(deleteForaEscopo!.params).toEqual([88, 2160001, 20]);
  });

  it("removerColaboradorEsteira grava ativo=false, devolve contas à fila e limpa apenas vínculos somenteEsteira", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const insertedValues: any[] = [];
    const updatedSets: any[] = [];

    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Usuário Removido", role: "user" }],
          }),
        }),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(async (v: any) => {
          insertedValues.push(v);
          return [{ insertId: insertedValues.length }];
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn((vals: any) => {
          updatedSets.push(vals);
          return { where: vi.fn(async () => undefined) };
        }),
      })),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });
        if (s.includes("FROM fabrica_contas") && s.includes("responsavel_atual_id")) {
          return [[
            { id: 501, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "em_andamento" },
            { id: 502, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "devolvido_erro" },
          ], []];
        }
        if (s.includes("SELECT COUNT(*) as total FROM permissoesEstabelecimento") && s.includes("somenteEsteira = 'sim'")) {
          return [[{ total: 4 }], []];
        }
        if (s.includes("SELECT COUNT(*) as total FROM permissoesEstabelecimento") && s.includes("somenteEsteira != 'sim'")) {
          return [[{ total: 1 }], []];
        }
        return [[], []];
      }),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await makeCaller("user", 71).removerColaboradorEsteira({
      colaboradorId: 88,
      devolverContasParaFila: true,
      limparPermissoesEsteira: true,
      motivo: "Usuário mudou para o Financeiro",
    });

    expect(res).toMatchObject({
      sucesso: true,
      contasDevolvidasFila: 2,
      permissoesEsteiraLimpas: 4,
      hospitaisPortalMantidos: 1,
    });

    const perfilRemocao = JSON.parse(insertedValues[0].observacao);
    expect(perfilRemocao).toMatchObject({
      ativo: false,
      setoresPermitidos: [],
      hospitaisPermitidos: [],
      verRelatoriosGerenciais: false,
      auditoria: expect.objectContaining({
        alteradoPor: 71,
        acao: "removido_da_esteira",
        motivo: "Usuário mudou para o Financeiro",
      }),
    });

    // Conta em_andamento volta para 'fila'; conta devolvido_erro mantém 'devolvido_erro' mas sem responsável
    expect(updatedSets).toEqual([
      { responsavelAtualId: null, responsavelAtualNome: null, statusSetor: "fila" },
      { responsavelAtualId: null, responsavelAtualNome: null, statusSetor: "devolvido_erro" },
    ]);

    // Garante que o DELETE de permissoesEstabelecimento só toca em somenteEsteira = 'sim' e nunca na SAFATLE
    const deleteEsteira = sqlExecutados.find((q) => q.sql.includes("DELETE FROM permissoesEstabelecimento"));
    expect(deleteEsteira).toBeDefined();
    expect(deleteEsteira!.sql).toContain("somenteEsteira = 'sim'");
    expect(deleteEsteira!.sql).toContain("estabelecimentoId !=");
  });

  it("removerColaboradorEsteira exige permissão de gestão da Central SAFATLE", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);

    await expect(
      makeCaller("user", 71).removerColaboradorEsteira({ colaboradorId: 88 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("liberarAcessoEquipeRecepcao sincroniza apenas membros ativos da Esteira, ignorando usuários fora ou removidos", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });
        if (s.includes("FROM users")) {
          return [[
            { id: 10, name: "Ativo", email: "ativo@safatle.test", role: "user" },
            { id: 11, name: "Removido", email: "rem@safatle.test", role: "user" },
            { id: 12, name: "NuncaAdicionado", email: "fora@hosp.test", role: "user" },
          ], []];
        }
        if (s.includes("FROM fabrica_metas")) {
          return [[
            {
              id: 2,
              usuario_id: 10,
              usuario_nome: "Ativo",
              observacao: JSON.stringify({
                cargoSetor: "Faturista",
                setoresPermitidos: ["faturamento"],
                hospitaisPermitidos: [20],
                verRelatoriosGerenciais: false,
                ativo: true,
                somenteViaSafatle: true,
              }),
            },
            {
              id: 1,
              usuario_id: 11,
              usuario_nome: "Removido",
              observacao: JSON.stringify({
                cargoSetor: "Removido",
                setoresPermitidos: [],
                hospitaisPermitidos: [],
                verRelatoriosGerenciais: false,
                ativo: false,
              }),
            },
          ], []];
        }
        if (s.includes("FROM estabelecimentos")) {
          return [[{ id: 20 }, { id: 31 }], []];
        }
        return [[], []];
      }),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await makeCaller("admin", 1).liberarAcessoEquipeRecepcao();
    expect(res.totalUsuariosLiberados).toBe(1);

    const escritaPermissoes = sqlExecutados.filter(
      (q) => q.sql.includes("INSERT INTO permissoesEstabelecimento") || q.sql.includes("UPDATE permissoesEstabelecimento"),
    );
    // Nenhuma permissão criada/alterada para os usuários 11 (removido) ou 12 (nunca adicionado)
    expect(escritaPermissoes.every((q) => q.params[0] === 10)).toBe(true);
  });

  it("verifica contratos de UI de auto-entrada na SAFATLE, ocultação no menu lateral e gestão de equipe", () => {
    const contextSrc = readFileSync(
      fileURLToPath(new URL("../client/src/contexts/EstabelecimentoContext.tsx", import.meta.url)),
      "utf8",
    );
    const selectPageSrc = readFileSync(
      fileURLToPath(new URL("../client/src/pages/SelecionarEstabelecimento.tsx", import.meta.url)),
      "utf8",
    );
    const layoutSrc = readFileSync(
      fileURLToPath(new URL("../client/src/components/DashboardLayout.tsx", import.meta.url)),
      "utf8",
    );
    const fabricaPageSrc = readFileSync(
      fileURLToPath(new URL("../client/src/pages/FabricaFaturamento.tsx", import.meta.url)),
      "utf8",
    );

    expect(contextSrc).toContain("estabelecimentosOperacionais");
    expect(contextSrc).toContain("podeVerTodosEstabelecimentos");
    expect(contextSrc).toContain("if (estabelecimentos.length === 1)");
    expect(selectPageSrc).toContain("estabelecimentos.length === 1");
    expect(layoutSrc).toContain("estabelecimentos.length <= 1");
    expect(layoutSrc).toContain("podeVerTodosEstabelecimentos &&");
    expect(layoutSrc).toContain('requerEsteira: "qualquer"');
    expect(layoutSrc).toContain('requerEsteira: "setores"');
    expect(fabricaPageSrc).toContain("removerColaboradorEsteira");
    expect(fabricaPageSrc).toContain("Adicionar Colaborador à Esteira");
    expect(fabricaPageSrc).toContain("perfilSomenteViaSafatle");
  });
});

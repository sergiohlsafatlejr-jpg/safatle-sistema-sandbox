import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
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
  indexarUltimosPerfisColaborador,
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

describe("Perfis da Esteira: ativo, removido, modo somenteViaSafatle e latest-before-parse", () => {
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

  it("P1·2: revisão mais recente corrompida grava sentinela inativa e NUNCA ressuscita perfil ativo antigo", () => {
    const mapa = indexarUltimosPerfisColaborador([
      {
        id: 3,
        usuario_id: 10,
        usuario_nome: "Ana",
        observacao: "{json-corrompido",
      },
      {
        id: 2,
        usuario_id: 10,
        usuario_nome: "Ana",
        observacao: JSON.stringify({
          cargoSetor: "Faturista",
          setoresPermitidos: ["faturamento"],
          hospitaisPermitidos: [20],
          verRelatoriosGerenciais: false,
          ativo: true,
          somenteViaSafatle: true,
        }),
      },
    ]);

    const perfil = mapa.get(10);
    expect(perfil).toBeDefined();
    expect(perfil?.ativo).toBe(false);
    expect(perfil?.setoresPermitidos).toEqual([]);
    expect(perfilEstaAtivoNaEsteira(perfil)).toBe(false);
  });
});

describe("fabricaFaturamentoRouter: equipe ativa, modo somente SAFATLE, preservação de portal e remoção atômica", () => {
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

  it("salvarPerfilColaborador grava somenteEsteira='nao' na SAFATLE e 'sim' nos hospitais sem conceder faturamentoExterno (em transação)", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const insertedValues: any[] = [];

    const tx = {
      insert: vi.fn(() => ({
        values: vi.fn(async (v: any) => {
          insertedValues.push(v);
          return [{ insertId: 1 }];
        }),
      })),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        sqlExecutados.push({ sql: q.sql.replace(/\s+/g, " ").trim(), params: q.params });
        if (q.sql.includes("SELECT id, estabelecimentoId, somenteEsteira")) return [[{ id: 600, estabelecimentoId: 31, somenteEsteira: "sim" }], []];
        if (q.sql.includes("DELETE FROM permissoesEstabelecimento")) return [{ affectedRows: 1 }, []];
        return [[], []];
      }),
    };

    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Operadora Clara", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(async (fn: any) => fn(tx)),
      delete: vi.fn(),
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
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.delete).not.toHaveBeenCalled();

    const perfilSalvo = JSON.parse(insertedValues[0].observacao);
    expect(perfilSalvo).toMatchObject({
      cargoSetor: "Faturista",
      setoresPermitidos: ["faturamento", "limpeza_prontuario"],
      hospitaisPermitidos: [20],
      ativo: true,
      somenteViaSafatle: true,
    });

    // Central SAFATLE inserida com somenteEsteira = 'nao' e acessoFaturamentoExterno = 'nao'
    const insertCentral = sqlExecutados.find(
      (q) => q.sql.includes("INSERT INTO permissoesEstabelecimento") && q.params.includes(2160001),
    );
    expect(insertCentral).toBeDefined();
    expect(insertCentral!.sql).toContain("'nao', 'sim', 'sim', 'nao'");

    // Hospital 20 inserido com somenteEsteira = 'sim' e acessoFaturamentoExterno = 'nao'
    const insertHospital = sqlExecutados.find(
      (q) => q.sql.includes("INSERT INTO permissoesEstabelecimento") && q.params.includes(20),
    );
    expect(insertHospital).toBeDefined();
    expect(insertHospital!.params).toContain("sim");
    expect(insertHospital!.sql).not.toMatch(/acessoFaturamentoExterno\s*=\s*'sim'/);

    // Limpeza de hospitais somenteEsteira fora do escopo [20]
    const deleteForaEscopo = sqlExecutados.find(
      (q) => q.sql.includes("DELETE FROM permissoesEstabelecimento") && q.sql.includes("somenteEsteira = 'sim'"),
    );
    expect(deleteForaEscopo).toBeDefined();
    expect(deleteForaEscopo!.params).toEqual([600, 88, 31]);
  });

  it("P1·5: vínculo direto preexistente de portal (somenteEsteira='nao') NUNCA é reclassificado para 'sim' nem apagado", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];

    const tx = {
      insert: vi.fn(() => ({
        values: vi.fn(async () => [{ insertId: 1 }]),
      })),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });
        if (s.includes("SELECT id, somenteEsteira FROM permissoesEstabelecimento") && q.params.includes(20)) {
          return [[{ id: 500, somenteEsteira: "nao" }], []];
        }
        return [[], []];
      }),
    };

    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Gestora Portal H20", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(async (fn: any) => fn(tx)),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    await makeCaller("user", 71).salvarPerfilColaborador({
      colaboradorId: 88,
      cargoSetor: "Faturista",
      setoresPermitidos: ["faturamento"],
      hospitaisPermitidos: [20],
      verRelatoriosGerenciais: false,
      somenteViaSafatle: true,
    });

    const updateHospital20 = sqlExecutados.find(
      (q) => q.sql.includes("UPDATE permissoesEstabelecimento") && q.params.includes(20),
    );
    // Preservação integral é mais estrita que apenas não reclassificar: NENHUMA write.
    expect(updateHospital20).toBeUndefined();
  });

  it("P1·4: removerColaboradorEsteira roda em transação real com FOR UPDATE, CAS, affectedRows, readback e preserva vínculos de portal", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const insertedValues: any[] = [];
    const contasBanco: Array<Record<string, any>> = [
      { id: 501, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "em_andamento", responsavelAtualId: 88 },
      { id: 502, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "devolvido_erro", responsavelAtualId: 88 },
    ];
    let ultimoPerfilObs = "";
    let txCommits = 0;

    const tx = {
      insert: vi.fn(() => ({
        values: vi.fn(async (v: any) => {
          insertedValues.push(v);
          if (v?.competencia === "PERFIL") {
            ultimoPerfilObs = String(v.observacao);
          }
          return [{ insertId: insertedValues.length }];
        }),
      })),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });

        if (s.includes("FROM fabrica_metas") && s.includes("FOR UPDATE")) {
          return [[{ id: 10 }], []];
        }
        if (s.includes("FROM fabrica_metas") && s.includes("observacao")) {
          return [[{ id: 11, usuario_id: 88, usuario_nome: "Usuário Removido", observacao: ultimoPerfilObs }], []];
        }
        if (s.includes("FROM fabrica_contas") && s.includes("FOR UPDATE")) {
          return [contasBanco.map((c) => ({ ...c })), []];
        }
        if (s.startsWith("UPDATE fabrica_contas")) {
          const [novoStatus, contaId, hospitalId, respId, setorAtual, statusAtual] = q.params;
          const conta = contasBanco.find(
            (c) =>
              c.id === Number(contaId) &&
              c.hospitalEstabelecimentoId === Number(hospitalId) &&
              c.responsavelAtualId === Number(respId) &&
              c.setorAtual === String(setorAtual) &&
              c.statusSetor === String(statusAtual),
          );
          if (!conta) return [{ affectedRows: 0 }, []];
          conta.responsavelAtualId = null;
          conta.statusSetor = String(novoStatus);
          return [{ affectedRows: 1 }, []];
        }
        if (s.includes("FROM fabrica_contas") && s.includes("LIMIT 1")) {
          const [contaId] = q.params;
          const conta = contasBanco.find((c) => c.id === Number(contaId));
          return [conta ? [{ ...conta }] : [], []];
        }
        if (s.includes("FROM permissoesEstabelecimento") && s.includes("FOR UPDATE")) {
          return [[
            { id: 1, estabelecimentoId: 2160001, somenteEsteira: "nao", podeGerenciar: "nao" },
            { id: 2, estabelecimentoId: 20, somenteEsteira: "sim", podeGerenciar: "nao" },
            { id: 3, estabelecimentoId: 21, somenteEsteira: "sim", podeGerenciar: "nao" },
            { id: 4, estabelecimentoId: 31, somenteEsteira: "nao", podeGerenciar: "nao" },
          ], []];
        }
        if (s.startsWith("DELETE FROM permissoesEstabelecimento")) {
          return [{ affectedRows: 1 }, []];
        }
        return [{ affectedRows: 1 }, []];
      }),
    };

    const db = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Usuário Removido", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(async (fn: any) => {
        const res = await fn(tx);
        txCommits++;
        return res;
      }),
    };
    vi.mocked(getDb).mockResolvedValue(db as any);

    const res = await makeCaller("user", 71).removerColaboradorEsteira({
      colaboradorId: 88,
      devolverContasParaFila: true,
      limparPermissoesEsteira: true,
      motivo: "Usuário mudou para o Financeiro",
    });

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(txCommits).toBe(1);
    expect(res).toMatchObject({
      sucesso: true,
      contasDevolvidasFila: 2,
      permissoesEsteiraLimpas: 2,
      hospitaisPortalMantidos: 1,
    });
    expect(contasBanco[0]).toMatchObject({ responsavelAtualId: null, statusSetor: "fila" });
    expect(contasBanco[1]).toMatchObject({ responsavelAtualId: null, statusSetor: "devolvido_erro" });

    const deleteEsteira = sqlExecutados.find((q) => q.sql.includes("DELETE FROM permissoesEstabelecimento"));
    expect(deleteEsteira).toBeDefined();
    expect(deleteEsteira!.sql).toContain("somenteEsteira = 'sim'");
    expect(deleteEsteira!.params).toEqual([2, 88, 20]);
  });

  it("P1·4: removerColaboradorEsteira aborta pré-escrita se escopo hospitalar falhar e faz rollback se conta mudar concorrentemente", async () => {
    // Caso A: resolverEscopoFabrica falha -> NÃO abre transação nem grava ativo=false
    scope.resolverHospitaisAutorizados.mockRejectedValueOnce(new TRPCError({ code: "FORBIDDEN", message: "Sem permissão editar" }));
    const dbPreAuth = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Usuário Alvo", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(),
    };
    vi.mocked(getDb).mockResolvedValue(dbPreAuth as any);

    await expect(
      makeCaller("user", 71).removerColaboradorEsteira({ colaboradorId: 88, devolverContasParaFila: true }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(dbPreAuth.transaction).not.toHaveBeenCalled();

    // Caso B: conta assumida concorrentemente por usuário 99 -> CAS affectedRows=0 -> CONFLICT e rollback
    let rollbacks = 0;
    let commits = 0;
    let ultimoObs = "";
    const txConcorrente = {
      insert: vi.fn(() => ({
        values: vi.fn(async (v: any) => {
          if (v?.competencia === "PERFIL") ultimoObs = String(v.observacao);
          return [{ insertId: 1 }];
        }),
      })),
      execute: vi.fn(async (statement: SQL) => {
        const s = dialect.sqlToQuery(statement).sql.replace(/\s+/g, " ").trim();
        if (s.includes("FROM fabrica_metas") && s.includes("observacao")) {
          return [[{ id: 11, usuario_id: 88, usuario_nome: "Alvo", observacao: ultimoObs }], []];
        }
        if (s.includes("FROM fabrica_contas") && s.includes("FOR UPDATE")) {
          return [[{ id: 501, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", statusSetor: "em_andamento", responsavelAtualId: 88 }], []];
        }
        if (s.startsWith("UPDATE fabrica_contas")) {
          // Simula que outro operador (99) assumiu a conta antes do UPDATE CAS
          return [{ affectedRows: 0 }, []];
        }
        return [[], []];
      }),
    };
    const dbConcorrente = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 88, name: "Alvo", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(async (fn: any) => {
        try {
          const r = await fn(txConcorrente);
          commits++;
          return r;
        } catch (err) {
          rollbacks++;
          throw err;
        }
      }),
    };
    vi.mocked(getDb).mockResolvedValue(dbConcorrente as any);

    await expect(
      makeCaller("user", 71).removerColaboradorEsteira({ colaboradorId: 88, devolverContasParaFila: true }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(commits).toBe(0);
    expect(rollbacks).toBe(1);
  });

  it("P2: bloqueia remoção de admin global e autorremoção do próprio gestor antes de abrir transação", async () => {
    const dbAdminTarget = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 1, name: "Admin", role: "admin" }],
          }),
        }),
      })),
      transaction: vi.fn(),
    };
    vi.mocked(getDb).mockResolvedValue(dbAdminTarget as any);

    await expect(
      makeCaller("admin", 2).removerColaboradorEsteira({ colaboradorId: 1 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(dbAdminTarget.transaction).not.toHaveBeenCalled();

    const dbSelf = {
      select: vi.fn(() => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 71, name: "Gestor 71", role: "user" }],
          }),
        }),
      })),
      transaction: vi.fn(),
    };
    vi.mocked(getDb).mockResolvedValue(dbSelf as any);

    await expect(
      makeCaller("user", 71).removerColaboradorEsteira({ colaboradorId: 71 }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(dbSelf.transaction).not.toHaveBeenCalled();
  });

  it("removerColaboradorEsteira exige permissão de gestão da Central SAFATLE", async () => {
    vi.mocked(verificarPermissaoEstabelecimento).mockResolvedValue(false);

    await expect(
      makeCaller("user", 71).removerColaboradorEsteira({ colaboradorId: 88 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("P1·3: exigirColaboradorNoEscopo falha fechado em erro de banco/JSON corrompido sem executar UPDATE", async () => {
    let callCount = 0;
    const dbErroLeitura = {
      transaction: vi.fn(async (fn: any): Promise<any> => fn(dbErroLeitura)),
      select: vi.fn(() => ({
        from: () => ({
          where: () => Object.assign(Promise.resolve([
            { id: 10, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", tipoAtendimento: "internacao", statusSetor: "fila" },
          ]), { for: async () => [{ id: 10, hospitalEstabelecimentoId: 20, setorAtual: "faturamento", tipoAtendimento: "internacao", statusSetor: "fila" }] }),
        }),
      })),
      update: vi.fn(),
      insert: vi.fn(),
      execute: vi.fn(async (statement: SQL) => {
        if (dialect.sqlToQuery(statement).sql.includes("FROM users")) return [[{ id: 88 }], []];
        callCount++;
        // 1ª chamada: perfil do chamador (vazio/legado); 2ª chamada: perfil do destinatário 88 falha no banco!
        if (callCount === 1) return [[], []];
        throw new Error("Simulated DB read error on recipient profile");
      }),
    };
    vi.mocked(getDb).mockResolvedValue(dbErroLeitura as any);

    await expect(
      makeCaller("user", 71).assumirConta({ contaIds: [10], responsavelId: 88 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(dbErroLeitura.update).not.toHaveBeenCalled();
    expect(dbErroLeitura.insert).not.toHaveBeenCalled();

    // JSON corrompido no perfil do destinatário também falha fechado
    let callCount2 = 0;
    const dbCorrupto = {
      ...dbErroLeitura,
      transaction: vi.fn(async (fn: any): Promise<any> => fn(dbCorrupto)),
      update: vi.fn(),
      insert: vi.fn(),
      execute: vi.fn(async (statement: SQL) => {
        if (dialect.sqlToQuery(statement).sql.includes("FROM users")) return [[{ id: 88 }], []];
        callCount2++;
        if (callCount2 === 1) return [[], []];
        return [[{ id: 9, usuario_id: 88, usuario_nome: "Alvo", observacao: "{corrupt" }], []];
      }),
    };
    vi.mocked(getDb).mockResolvedValue(dbCorrupto as any);

    await expect(
      makeCaller("user", 71).assumirConta({ contaIds: [10], responsavelId: 88 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(dbCorrupto.update).not.toHaveBeenCalled();
  });

  it("P1·2: liberarAcessoEquipeRecepcao ignora usuários removidos/fora e NUNCA ressuscita perfil ativo antigo quando latest está corrompida", async () => {
    const sqlExecutados: Array<{ sql: string; params: unknown[] }> = [];
    const tx = {
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });
        if (s.includes("FROM fabrica_metas") && s.includes("FOR UPDATE") && q.params[0] === 11) return [[{ id: 1, usuario_id: 11, observacao: JSON.stringify({cargoSetor:"Removido",setoresPermitidos:[],hospitaisPermitidos:[],verRelatoriosGerenciais:false,ativo:false}) }], []];
        if (s.includes("FROM fabrica_metas") && s.includes("FOR UPDATE") && q.params[0] === 12) return [[], []];
        if (s.includes("FROM fabrica_metas") && s.includes("FOR UPDATE") && q.params[0] === 13) return [[{ id: 5, usuario_id: 13, observacao: "{corrupt-json" }], []];
        if (s.includes("FROM fabrica_metas") && s.includes("FOR UPDATE")) return [[{
          id: 2, usuario_id: 10, observacao: JSON.stringify({ cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [20], verRelatoriosGerenciais: false, ativo: true, somenteViaSafatle: true }),
        }], []];
        return [[], []];
      }),
    };
    const db = {
      transaction: vi.fn(async (fn: any) => fn(tx)),
      execute: vi.fn(async (statement: SQL) => {
        const q = dialect.sqlToQuery(statement);
        const s = q.sql.replace(/\s+/g, " ").trim();
        sqlExecutados.push({ sql: s, params: q.params });
        if (s.includes("FROM users")) {
          return [[
            { id: 10, name: "Ativo", email: "ativo@safatle.test", role: "user" },
            { id: 11, name: "Removido", email: "rem@safatle.test", role: "user" },
            { id: 12, name: "NuncaAdicionado", email: "fora@hosp.test", role: "user" },
            { id: 13, name: "LatestCorrupto", email: "corrupt@safatle.test", role: "user" },
          ], []];
        }
        if (s.includes("FROM fabrica_metas")) {
          return [[
            // Usuário 13: latest id=5 corrompido, histórico id=4 ativo -> NÃO pode ressuscitar!
            { id: 5, usuario_id: 13, usuario_nome: "LatestCorrupto", observacao: "{corrupt-json" },
            {
              id: 4,
              usuario_id: 13,
              usuario_nome: "LatestCorrupto",
              observacao: JSON.stringify({
                cargoSetor: "Faturista Antigo",
                setoresPermitidos: ["faturamento"],
                hospitaisPermitidos: [20],
                verRelatoriosGerenciais: false,
                ativo: true,
                somenteViaSafatle: true,
              }),
            },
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
    // Somente usuário 10 recebeu sincronização; 11 (removido), 12 (fora) e 13 (latest corrupto) jamais são sincronizados
    expect(escritaPermissoes.length).toBeGreaterThan(0);
    expect(escritaPermissoes.every((q) => q.params[0] === 10)).toBe(true);
    // Consultas bounded com LIMIT
    expect(sqlExecutados.some((q) => q.sql.includes("FROM users") && q.sql.includes("LIMIT 5000"))).toBe(true);
    expect(sqlExecutados.some((q) => q.sql.includes("FROM fabrica_metas") && q.sql.includes("LIMIT 5000"))).toBe(true);
  });

  it("verifica contratos de UI de auto-entrada na SAFATLE, ocultação no menu lateral, gestão de equipe e reset/invalidação de sessão", () => {
    const contextSrc = readFileSync(
      fileURLToPath(new URL("../client/src/contexts/EstabelecimentoContext.tsx", import.meta.url)),
      "utf8",
    );
    const useAuthSrc = readFileSync(
      fileURLToPath(new URL("../client/src/_core/hooks/useAuth.ts", import.meta.url)),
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
    expect(contextSrc).toContain("lastUserIdRef");
    expect(useAuthSrc).toContain("limparCachesIdentidade");
    expect(useAuthSrc).toContain("utils.permissoes?.invalidate");
    expect(useAuthSrc).toContain("utils.fabricaFaturamento?.invalidate");
    expect(selectPageSrc).toContain("estabelecimentos.length === 1");
    expect(layoutSrc).toContain("estabelecimentos.length <= 1");
    expect(layoutSrc).toContain("podeVerTodosEstabelecimentos &&");
    expect(layoutSrc).toContain('requerEsteira: "qualquer"');
    expect(layoutSrc).toContain('requerEsteira: "setores"');
    expect(fabricaPageSrc).toContain("removerColaboradorEsteira");
    expect(fabricaPageSrc).toContain("Adicionar Colaborador à Esteira");
    expect(fabricaPageSrc).toContain("perfilSomenteViaSafatle");
    expect(fabricaPageSrc).toContain("invalidarCachesPermissoesEquipe");
    expect(fabricaPageSrc).toContain("Não houve repetição automática");
  });
});

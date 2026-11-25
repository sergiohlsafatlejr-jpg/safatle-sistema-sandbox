import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const state = vi.hoisted(() => ({
  usersRows: [] as Array<{ id: number; role: string }>,
  permsRows: [] as Array<Record<string, any>>,
  fakeDb: null as any,
}));

state.fakeDb = {
  select: vi.fn(() => ({
    from: (table: any) => {
      const tableName = String(table?.[Symbol.for("drizzle:Name")] ?? table?.name ?? "");
      const isUsers = tableName === "users" || Boolean(table?.openId);
      return {
        where: () => ({
          limit: async () => (isUsers ? state.usersRows.slice(0, 1) : state.permsRows.slice(0, 1)),
        }),
      };
    },
  })),
};

vi.mock("mysql2/promise", () => ({
  createPool: vi.fn(() => ({ on: vi.fn(), end: vi.fn() })),
}));

vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: vi.fn(() => state.fakeDb),
}));

vi.mock("./faturamentoExterno", () => ({
  listarFaturamentoExterno: vi.fn(async () => [{ id: 1 }]),
  listarConveniosExternos: vi.fn(async () => []),
  importarFaturamentoExterno: vi.fn(async () => ({ importados: 1 })),
  salvarFaturamentoExternoManual: vi.fn(async () => ({ id: 1 })),
  excluirFaturamentoExterno: vi.fn(async () => ({ ok: true })),
  buscarTotaisFaturamentoExterno: vi.fn(async () => []),
  buscarTotaisPorConvenioExterno: vi.fn(async () => []),
}));

import {
  verificarAcessoModulo,
  verificarPermissaoEstabelecimento,
} from "./db";
import { faturamentoExternoRouter } from "./routers/faturamentoExternoRouter";

describe("P1·1: guarda backend obrigatória de somenteEsteira (canal portal vs canal Esteira)", () => {
  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", "mysql://synthetic:synthetic@127.0.0.1:3306/synthetic");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("nega acesso direto de portal e de módulos (faturamentoExterno) para vínculo somenteEsteira='sim', preservando canal Esteira visualizar/editar", async () => {
    state.usersRows = [{ id: 88, role: "user" }];
    state.permsRows = [
      {
        id: 10,
        userId: 88,
        estabelecimentoId: 20,
        grupoServico: "visualizador",
        podeVisualizar: "sim",
        podeEditar: "sim",
        podeExcluir: "sim",
        podeGerenciar: "sim",
        acessoFaturamento: "sim",
        acessoFaturamentoExterno: "sim",
        acessoDashboard: "sim",
        somenteEsteira: "sim",
      },
    ];

    // Canal padrão (portal direto): NEGA TUDO quando somenteEsteira = 'sim'
    await expect(verificarPermissaoEstabelecimento(88, 20, "visualizar", state.fakeDb)).resolves.toBe(false);
    await expect(verificarPermissaoEstabelecimento(88, 20, "editar", state.fakeDb)).resolves.toBe(false);
    await expect(verificarPermissaoEstabelecimento(88, 20, "excluir", state.fakeDb)).resolves.toBe(false);
    await expect(verificarPermissaoEstabelecimento(88, 20, "gerenciar", state.fakeDb)).resolves.toBe(false);

    // Canal explícito da Esteira (hospitalScope): autoriza apenas visualizar/editar, NUNCA excluir/gerenciar
    await expect(
      verificarPermissaoEstabelecimento(88, 20, "visualizar", state.fakeDb, { permitirSomenteEsteira: true }),
    ).resolves.toBe(true);
    await expect(
      verificarPermissaoEstabelecimento(88, 20, "editar", state.fakeDb, { permitirSomenteEsteira: true }),
    ).resolves.toBe(true);
    await expect(
      verificarPermissaoEstabelecimento(88, 20, "excluir", state.fakeDb, { permitirSomenteEsteira: true }),
    ).resolves.toBe(false);
    await expect(
      verificarPermissaoEstabelecimento(88, 20, "gerenciar", state.fakeDb, { permitirSomenteEsteira: true }),
    ).resolves.toBe(false);

    // verificarAcessoModulo real via getDb() também NEGA qualquer módulo direto
    await expect(verificarAcessoModulo(88, 20, "faturamentoExterno")).resolves.toBe(false);
    await expect(verificarAcessoModulo(88, 20, "dashboard")).resolves.toBe(false);
    await expect(verificarAcessoModulo(88, 20, "faturamento")).resolves.toBe(false);

    // Chamada direta ao router real faturamentoExternoRouter (protectedProcedure + reportProcedure + validarAcesso) -> FORBIDDEN
    const caller = faturamentoExternoRouter.createCaller({
      user: { id: 88, role: "user", name: "Operadora Somente SAFATLE" },
      req: {},
      res: {},
    } as TrpcContext);

    await expect(caller.listar({ estabelecimentoId: 20 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.salvarManual({
        estabelecimentoId: 20,
        convenio: "IPASGO",
        mesAno: "2026/10",
        valorFaturado: 100,
        valorRecebido: 0,
        valorGlosado: 0,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("preserva acesso direto de portal quando o usuário possui vínculo portal legítimo (somenteEsteira='nao')", async () => {
    state.usersRows = [{ id: 89, role: "user" }];
    state.permsRows = [
      {
        id: 11,
        userId: 89,
        estabelecimentoId: 20,
        grupoServico: "gestor",
        podeVisualizar: "sim",
        podeEditar: "sim",
        podeExcluir: "nao",
        podeGerenciar: "sim",
        acessoFaturamento: "sim",
        acessoFaturamentoExterno: "sim",
        somenteEsteira: "nao",
      },
    ];

    await expect(verificarPermissaoEstabelecimento(89, 20, "visualizar", state.fakeDb)).resolves.toBe(true);
    await expect(verificarPermissaoEstabelecimento(89, 20, "gerenciar", state.fakeDb)).resolves.toBe(true);
    await expect(verificarAcessoModulo(89, 20, "faturamentoExterno")).resolves.toBe(true);

    const caller = faturamentoExternoRouter.createCaller({
      user: { id: 89, role: "user", name: "Gestor Portal Hospital 20" },
      req: {},
      res: {},
    } as TrpcContext);

    await expect(caller.listar({ estabelecimentoId: 20 })).resolves.toEqual([{ id: 1 }]);
  });
});

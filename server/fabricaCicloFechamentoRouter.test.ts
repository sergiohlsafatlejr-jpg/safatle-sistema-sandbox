import { describe, expect, it, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  getDb: vi.fn(),
  permission: vi.fn(),
}));

vi.mock("./db", async (original) => ({
  ...(await original<any>()),
  getDb: m.getDb,
  verificarPermissaoEstabelecimento: m.permission,
}));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { convenios, convenioCalendarioFechamento } from "../drizzle/schema";

const gestor = {
  id: 1,
  role: "admin",
  name: "Gestor Safatle",
  email: "gestor@safatle.test",
};

const caller = () =>
  fabricaFaturamentoRouter.createCaller({ user: gestor, req: {}, res: {} } as any);

describe("fabricaFaturamentoRouter — Ciclo de Fechamento por Convênio e Apuração Hospital x Safatle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.permission.mockResolvedValue(true);
  });

  it("relatoriosGerenciais consolida fechamento por convênio separando entregues na janela, atraso do hospital e atraso Safatle", async () => {
    const convRows = [
      {
        id: 10,
        nome: "UNIMED GOIANIA",
        estabelecimentoId: 20,
        modoFechamento: "calendario_mensal",
        periodicidadeFechamento: "mensal",
        diaFechamento1: 20,
        slaMinimoHospitalHoras: 60,
        prazoVencimentoGuiaDias: 30,
        ativo: "sim",
      },
    ];
    const calRows = [
      {
        id: 1,
        convenioId: 10,
        estabelecimentoId: 20,
        competencia: "2026-10",
        janela: 1,
        dataFechamento: "2026-10-18",
        observacao: "Calendário Outubro",
      },
    ];

    const contasBanco = [
      // 1) Entregue dentro do corte de 18/10
      {
        id: 101,
        hospitalId: 20,
        hospitalNome: "Hospital Vital",
        convenioId: 10,
        convenioNome: "UNIMED GOIANIA",
        dataEntrada: "2026-10-02",
        dataAlta: "2026-10-05",
        dataRecebimentoSafatle: "2026-10-08 08:00:00",
        dataEnvioConvenio: "2026-10-15 14:00:00",
        setorAtual: "enviado_convenio",
        valorConta: "10000.00",
      },
      // 2) Hospital entregou pós-corte (22/10 > 18/10) -> Atraso Hospital
      {
        id: 102,
        hospitalId: 20,
        hospitalNome: "Hospital Vital",
        convenioId: 10,
        convenioNome: "UNIMED GOIANIA",
        dataEntrada: "2026-10-04",
        dataAlta: "2026-10-10",
        dataRecebimentoSafatle: "2026-10-22 08:00:00",
        dataEnvioConvenio: null,
        setorAtual: "faturamento",
        valorConta: "25000.00",
      },
      // 3) Hospital entregou a tempo (09/10, >60h antes de 18/10), mas não foi enviada -> Atraso Safatle
      {
        id: 103,
        hospitalId: 20,
        hospitalNome: "Hospital Vital",
        convenioId: 10,
        convenioNome: "UNIMED GOIANIA",
        dataEntrada: "2026-10-01",
        dataAlta: "2026-10-06",
        dataRecebimentoSafatle: "2026-10-09 08:00:00",
        dataEnvioConvenio: null,
        setorAtual: "auditoria_externa",
        valorConta: "15000.00",
      },
    ];

    const db: any = {
      select: vi.fn(() => ({
        from: (table: any) => {
          const rows =
            table === convenios
              ? convRows
              : table === convenioCalendarioFechamento
                ? calRows
                : [{ id: 20, ativo: "sim" }];
          const q: any = {
            where: () => q,
            limit: () => q,
            orderBy: () => q,
            then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
          };
          return q;
        },
      })),
      execute: vi.fn(async (query: any) => {
        const sqlText = JSON.stringify(query);
        if (sqlText.includes("valorConta")) {
          return [contasBanco, []];
        }
        return [[], []];
      }),
    };
    m.getDb.mockResolvedValue(db);

    const rel = await caller().relatoriosGerenciais({
      competencia: "2026-10",
      hospitalEstabelecimentoId: 20,
    });

    expect(rel.resumoFechamentoCiclo.totalJanelaQtd).toBe(3);
    expect(rel.resumoFechamentoCiclo.totalJanelaValor).toBe(50000);
    expect(rel.resumoFechamentoCiclo.entreguesNaJanelaQtd).toBe(1);
    expect(rel.resumoFechamentoCiclo.entreguesNaJanelaValor).toBe(10000);
    expect(rel.resumoFechamentoCiclo.perdaHospitalTotalQtd).toBe(1);
    expect(rel.resumoFechamentoCiclo.perdaHospitalValor).toBe(25000);
    expect(rel.resumoFechamentoCiclo.perdaSafatleQtd).toBe(1);
    expect(rel.resumoFechamentoCiclo.perdaSafatleValor).toBe(15000);

    expect(rel.fechamentoPorConvenio).toHaveLength(1);
    expect(rel.fechamentoPorConvenio[0]).toMatchObject({
      convenioNome: "UNIMED GOIANIA",
      datasCorteFormatadas: "18/10/2026",
      entreguesNaJanelaQtd: 1,
      perdaHospitalPosCorteQtd: 1,
      perdaSafatleQtd: 1,
      percentualEntregaJanela: 33,
    });
  });
});

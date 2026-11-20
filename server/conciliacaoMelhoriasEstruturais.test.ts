import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const mockExecute = vi.fn();
const mockPoolQuery = vi.fn();
const mockCriarLoteRecurso = vi.fn();

vi.mock("./db", () => ({
  getDb: vi.fn(() =>
    Promise.resolve({
      execute: mockExecute,
    }),
  ),
  getRawPool: vi.fn(() => ({
    query: mockPoolQuery,
  })),
  criarLoteRecurso: (...args: any[]) => mockCriarLoteRecurso(...args),
}));

import {
  TOLERANCIA_CONCILIACAO_REAIS_PADRAO,
  dentroToleranciaConciliacao,
  enviarGuiasConciliacaoParaLoteUnificado,
  executarConciliacaoAutomatica,
  mesclarRecebimentosExcelEDemonstrativo,
  montarSqlDeletePreservandoTrabalhados,
  popularDeIntegFaturado,
  salvarJustificativaConciliacao,
} from "./faturamentoUnificadoService";

const dialect = new MySqlDialect();
function extrairSql(callArg: any): string {
  if (typeof callArg === "string") return callArg;
  try {
    return dialect.sqlToQuery(callArg).sql;
  } catch {
    return String(callArg ?? "");
  }
}

describe("Melhorias Estruturais da Conciliação Cruzada (Tolerância R$ 0,05, Preservação, Desduplicação, Vínculo e Lote)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExecute.mockResolvedValue([[]]);
    mockPoolQuery.mockResolvedValue([{ affectedRows: 1 }]);
    mockCriarLoteRecurso.mockResolvedValue({ loteId: 901, numeroLote: "L20261120001" });
  });

  describe("1. Tolerância financeira com teto de R$ 0,05", () => {
    it("usa R$ 0,05 como padrão e bloqueia falsos conciliados em contas de alto valor", () => {
      expect(TOLERANCIA_CONCILIACAO_REAIS_PADRAO).toBe(0.05);

      // Arredondamento TISS de R$ 0,04 -> conciliado
      expect(
        dentroToleranciaConciliacao({
          valorFaturado: 100,
          valorPago: 99.96,
          valorGlosaExplicita: 0,
        }),
      ).toBe(true);

      // Diferença de R$ 0,06 -> excede R$ 0,05 (glosa parcial)
      expect(
        dentroToleranciaConciliacao({
          valorFaturado: 100,
          valorPago: 99.94,
          valorGlosaExplicita: 0,
        }),
      ).toBe(false);

      // Conta de R$ 50.000 com corte de 0,9% (R$ 450,00) -> NUNCA pode passar como conciliado!
      expect(
        dentroToleranciaConciliacao({
          valorFaturado: 50000,
          valorPago: 49550,
          valorGlosaExplicita: 0,
          toleranciaPercentual: 5,
        }),
      ).toBe(false);
    });

    it("classifica corte de R$ 450,00 em conta de R$ 50.000,00 como glosa_parcial em executarConciliacaoAutomatica", async () => {
      mockExecute
        .mockResolvedValueOnce([{ affectedRows: 0 }]) // DELETE
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              codigoItem: "31001017",
              codigoItemTuss: null,
              numeroGuia: "G-50000",
              contaNumero: "C-50000",
              pacienteNome: "MARIA",
              carteiraBeneficiario: "999",
              convenioId: 10,
              competencia: "2026-03",
              valorFaturado: 50000,
              quantidade: 1,
            },
          ],
        ]) // faturamento_unificado
        .mockResolvedValueOnce([[]]) // prestadores próprios
        .mockResolvedValueOnce([
          [
            {
              id: 100,
              numeroGuia: "G-50000",
              codigoItem: "31001017",
              nomeBeneficiario: "MARIA",
              carteira: "999",
              valorPago: 49550,
              valorGlosa: 0,
              situacao: "PAGO",
              quantidade: 1,
            },
          ],
        ]); // recebimentos_excel

      const res = await executarConciliacaoAutomatica({
        estabelecimentoId: 1,
        competencia: "2026-03",
      });

      expect(res.totalConciliados).toBe(0);
      expect(res.totalGlosaParcial).toBe(1);
      expect(res.divergencias[0]?.diferenca).toBe(450);
    });
  });

  describe("2. Preservação de itens já trabalhados/recursados ao reprocessar", () => {
    it("gera cláusula DELETE protegendo aceite, lote, justificativas e vínculos manuais", () => {
      const sqlDel = montarSqlDeletePreservandoTrabalhados("WHERE estabelecimentoId = 7", true);
      expect(sqlDel).toContain("AND NOT (");
      expect(sqlDel).toContain("COALESCE(glosaAceita, 0) = 1");
      expect(sqlDel).toContain("xmlRecursoLoteId IS NOT NULL");
      expect(sqlDel).toContain("statusRecursoItem IS NOT NULL");
      expect(sqlDel).toContain("metodoConciliacao = 'manual'");
      expect(sqlDel).toContain("recursos_glosa_justificativas");
    });

    it("não duplica item faturado preservado nem reutiliza seu recebimento já vinculado", async () => {
      mockExecute
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // 1. DELETE não trabalhados
        .mockResolvedValueOnce([
          [
            {
              id: 10, // Já trabalhado na conciliação anterior!
              codigoItem: "10101012",
              codigoItemTuss: null,
              numeroGuia: "G-PRESERV",
              contaNumero: "C-1",
              pacienteNome: "JOSE",
              carteiraBeneficiario: "123",
              convenioId: 20,
              competencia: "2026-03",
              valorFaturado: 150,
              quantidade: 1,
            },
            {
              id: 11, // Novo item do mesmo código na guia, ainda não pago
              codigoItem: "10101012",
              codigoItemTuss: null,
              numeroGuia: "G-PRESERV",
              contaNumero: "C-1",
              pacienteNome: "JOSE",
              carteiraBeneficiario: "123",
              convenioId: 20,
              competencia: "2026-03",
              valorFaturado: 150,
              quantidade: 1,
            },
          ],
        ]) // 2. faturamento_unificado
        .mockResolvedValueOnce([[]]) // 3. prestadores próprios
        .mockResolvedValueOnce([[]]) // 4. recebimentos_excel (vazio)
        .mockResolvedValueOnce([
          [
            {
              id: 777, // Único pagamento no demonstrativo — pertence ao fat.id=10!
              numeroGuia: "G-PRESERV",
              codigoItem: "10101012",
              nomeBeneficiario: "JOSE",
              carteira: "123",
              valorPago: 150,
              valorGlosa: 0,
              situacao: "PAGO",
              quantidade: 1,
            },
          ],
        ]) // 5. demonstrativo
        .mockResolvedValueOnce([[]]) // 6. vinculacao_codigos
        .mockResolvedValueOnce([[]]) // 7. vinculacoes_padrao
        .mockResolvedValueOnce([[]]) // 8. tabelas_preco (codigoAlternativo)
        .mockResolvedValueOnce([[]]) // 9. motivosGlosa
        .mockResolvedValueOnce([
          [
            {
              faturamentoUnificadoId: 10,
              recebimentoId: 777,
              recebimentoOrigem: "demonstrativo",
              numeroGuia: "G-PRESERV",
              statusConciliacao: "conciliado",
            },
          ],
        ]); // 10. linhas preservadas sobreviventes em conciliados_automatico

      const res = await executarConciliacaoAutomatica({
        estabelecimentoId: 1,
        competencia: "2026-03",
      });

      // fat.id=10 pulado como já conciliado; fat.id=11 não rouba demonstrativo:777 e vira glosa_total (pois a guia teve retorno!)
      expect(res.totalJaConciliados).toBe(1);
      expect(res.totalConciliados).toBe(0);
      expect(res.totalGlosaTotal).toBe(1);
      expect(mockPoolQuery).toHaveBeenCalledTimes(1);
      const sqlInsert = String(mockPoolQuery.mock.calls[0][0]);
      expect(sqlInsert).toContain("(11,");
      expect(sqlInsert).not.toContain("(10,");
    });
  });

  describe("3. Desduplicação demonstrativo × excel por dataExecucao e ocorrência ordinal (sem DEM_ID_OFFSET)", () => {
    it("preserva diárias de mesmo valor em datas distintas e 2ª ocorrência no mesmo dia, mantendo IDs reais", () => {
      const excel = [
        {
          id: 50,
          numeroGuia: "G-100",
          codigoItem: "60000635",
          dataExecucao: "2026-03-01",
          valorPago: 420,
          valorGlosa: 0,
        },
      ];
      const dem = [
        // 1ª diária de 01/03 (já existe no Excel -> deve ser desduplicada)
        {
          id: 50,
          numeroGuia: "G-100",
          codigoItem: "60000635",
          dataExecucao: "2026-03-01",
          valorPago: 420,
          valorGlosa: 0,
        },
        // Diária de 02/03 com mesmo ID numérico 50 em outra tabela -> deve ser PRESERVADA com id=50!
        {
          id: 50,
          numeroGuia: "G-100",
          codigoItem: "60000635",
          dataExecucao: "2026-03-02",
          valorPago: 420,
          valorGlosa: 0,
        },
        // 2ª ocorrência legítima em 01/03 -> deve ser PRESERVADA!
        {
          id: 51,
          numeroGuia: "G-100",
          codigoItem: "60000635",
          dataExecucao: "2026-03-01",
          valorPago: 420,
          valorGlosa: 0,
        },
      ];

      const { itens, demExtrasCount } = mesclarRecebimentosExcelEDemonstrativo(excel, dem);
      expect(demExtrasCount).toBe(2);
      expect(itens).toHaveLength(3);
      expect(itens.map((i) => ({ id: i.id, uid: i._uid, data: i.dataExecucao }))).toEqual([
        { id: 50, uid: "excel:50", data: "2026-03-01" },
        { id: 50, uid: "demonstrativo:50", data: "2026-03-02" },
        { id: 51, uid: "demonstrativo:51", data: "2026-03-01" },
      ]);
    });
  });

  describe("4. Escopo de estabelecimentoId e convenio_mapeamento em popularDeIntegFaturado", () => {
    it("prioriza convenio_mapeamento do hospital e trava convenios no mesmo estabelecimentoId ou NULL", async () => {
      mockExecute
        .mockResolvedValueOnce([{ affectedRows: 0 }]) // DELETE pendentes
        .mockResolvedValueOnce([{ affectedRows: 5 }]) // INSERT com JOINs seguros
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE via convenio_mapeamento
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE via convenios escopado
        .mockResolvedValueOnce([{ affectedRows: 0 }]) // UPDATE receber
        .mockResolvedValueOnce([[{ total: 5 }]]); // COUNT

      const res = await popularDeIntegFaturado(77, "2026-03");
      expect(res.total).toBe(5);

      const sqlInsert = extrairSql(mockExecute.mock.calls[1][0]);
      expect(sqlInsert).toContain("LEFT JOIN convenio_mapeamento cm");
      expect(sqlInsert).toContain("cm.estabelecimentoId = ig.estabelecimento_id");
      expect(sqlInsert).toContain("c.estabelecimentoId = ig.estabelecimento_id OR c.estabelecimentoId IS NULL");
    });
  });

  describe("5. Unificação de justificativas e fechamento em lotesRecurso (Etapa 3/4)", () => {
    it("persiste justificativa individual na Conciliação e marca statusRecursoItem = 'iniciado'", async () => {
      const r = await salvarJustificativaConciliacao({
        estabelecimentoId: 10,
        conciliadoId: 555,
        justificativa: "Cobrança conforme tabela acordada IPASGO Cat. A.",
      });
      expect(r).toEqual({ success: true, statusRecursoItem: "iniciado" });

      const sqls = mockExecute.mock.calls.map((c) => extrairSql(c[0])).join("\n");
      expect(sqls).toContain("INSERT INTO recursos_glosa_justificativas");
      expect(sqls).toContain("statusRecursoItem = COALESCE");
    });

    it("cria lote oficial em lotesRecurso a partir das guias selecionadas na Conciliação", async () => {
      mockExecute.mockImplementation(async (q: any) => {
        const s = extrairSql(q);
        if (s.includes("FROM conciliados_automatico ca")) {
          return [
            [
              {
                id: 801,
                convenioId: 20,
                convenio: "IPASGO",
                numeroGuia: "G-900",
                codigoItem: "60000635",
                descricaoItem: "DIÁRIA",
                justificativaAtual: "Conforme tabela contratual IPASGO.",
              },
              {
                id: 802,
                convenioId: 20,
                convenio: "IPASGO",
                numeroGuia: "G-900",
                codigoItem: "90123456",
                descricaoItem: "DIPIRONA",
                justificativaAtual: "",
              },
            ],
          ];
        }
        return [{ affectedRows: 1 }];
      });

      const res = await enviarGuiasConciliacaoParaLoteUnificado({
        estabelecimentoId: 10,
        userId: 3,
        guias: ["G-900"],
        justificativaPadrao: "Serviço prestado e comprovado conforme contrato vigente.",
        protocoloEnvio: "PROT-2026-99",
      });

      expect(mockCriarLoteRecurso).toHaveBeenCalledWith(
        expect.objectContaining({
          convenioId: 20,
          estabelecimentoId: 10,
          userId: 3,
          conciliacaoIds: [801, 802],
          protocoloEnvio: "PROT-2026-99",
        }),
      );
      expect(res.lotesCriados).toHaveLength(1);
      expect(res.lotesCriados[0].numeroLote).toBe("L20261120001");
    });
  });
});

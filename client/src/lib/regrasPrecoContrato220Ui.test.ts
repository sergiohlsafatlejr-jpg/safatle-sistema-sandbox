import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
(globalThis as any).React = React;
import {
  aplicarSelecaoBaseBrasindice220,
  aplicarSelecaoBaseRestrito220,
  aplicarSelecaoBaseSimpro220,
  aplicarSelecaoBaseTnumm220,
  filtrarBasesParaFonte220,
  margemBloqueadaParaBase220,
  margemRestritoBloqueada220,
  normalizarPayloadRegras220,
  type BaseMatMedResumoUi,
} from "./regrasPrecoContrato220Ui";
import {
  formatarRotuloPadraoCmedRestrito,
  type BaseMatMedFonte,
  type BaseMatMedTipoPreco,
} from "../../../shared/basesMatMed";
import {
  regrasContrato220Schema,
  type RegrasContrato220Input,
} from "../../../shared/contratoRegras220";
import {
  construirRegraPadrao,
  decidirFonteMatMedItem,
  resolverReferenciasMatMedParaItens,
  buscarReferenciaMatMedNoMapa,
} from "../../../server/contratoRegrasAuditoriaService";
import { catalogoBrasindiceSimpro, estabelecimentos } from "../../../drizzle/schema";

const mockUiState = vi.hoisted(() => ({
  regraAtual: null as any,
  basesAtivas: [] as Array<{
    id: number;
    nome: string;
    fonte: BaseMatMedFonte;
    basePreco: BaseMatMedTipoPreco;
    percentualPadrao: number;
    descricao: string | null;
    padraoSistema: "sim" | "nao";
    ativo: "sim" | "nao";
  }>,
  userRole: "admin" as "admin" | "user",
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      contratosConvenios: { obterRegrasPreco: { invalidate: vi.fn() } },
      catalogoMatMed: { listarBases: { invalidate: vi.fn() } },
    }),
    contratosConvenios: {
      obterRegrasPreco: {
        useQuery: () => ({
          data: mockUiState.regraAtual,
          isLoading: false,
          isFetching: false,
          error: null,
        }),
      },
      salvarRegrasPreco: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
      clonarRegrasPreco: {
        useMutation: () => ({ mutate: vi.fn(), isPending: false }),
      },
    },
    catalogoMatMed: {
      listarBases: {
        useQuery: () => ({
          data: { bases: mockUiState.basesAtivas, migrationPendente: false },
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
      aliquotasPadraoUf: {
        useQuery: () => ({ data: { GO: 19, SP: 18 } }),
      },
      criarBase: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      atualizarBase: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      alternarAtivoBase: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      restaurarBasesPadrao: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
  },
}));

vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: 1, role: mockUiState.userRole, name: "Sergio" } }),
}));

vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => ({
    isComposing: () => false,
    setComposing: () => {},
    justEndedComposing: () => false,
    markCompositionEnd: () => {},
  }),
  Dialog: ({ open, children }: { open?: boolean; children?: React.ReactNode }) =>
    open ? React.createElement("div", { "data-testid": "dialog-open" }, children) : null,
  DialogContent: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "dialog-content" }, children),
  DialogHeader: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("header", null, children),
  DialogTitle: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("h2", null, children),
  DialogDescription: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("p", null, children),
  DialogFooter: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("footer", null, children),
}));

import { RegrasPrecoContrato220 } from "../components/RegrasPrecoContrato220";
import { CadastroBasesMatMedSection } from "../components/CadastroBasesMatMedSection";

const BASES_FIXTURE: BaseMatMedResumoUi[] = [
  { id: 1, nome: "Brasíndice — PF + 30%", fonte: "brasindice", basePreco: "pf", percentualPadrao: 30 },
  { id: 2, nome: "Brasíndice — PMC", fonte: "brasindice", basePreco: "pmc", percentualPadrao: 0 },
  { id: 3, nome: "Brasíndice — Automática", fonte: "brasindice", basePreco: "auto", percentualPadrao: 0 },
  { id: 4, nome: "Simpro — PF", fonte: "simpro", basePreco: "pf", percentualPadrao: 0 },
  { id: 5, nome: "Tabela Própria Acordada", fonte: "tabela_propria", basePreco: "nao_aplica", percentualPadrao: 0 },
];

function formBase(over: Partial<RegrasContrato220Input> = {}): RegrasContrato220Input {
  return {
    contratoId: 10,
    estabelecimentoId: 1,
    matMedBasePreco: "pmc",
    brasindiceBaseMatMedId: 2,
    brasindiceBasePreco: "pmc",
    brasindiceMargemDeflator: 15,
    brasindiceRestritoBaseMatMedId: null,
    brasindiceRestritoBasePreco: null,
    brasindiceRestritoMargemDeflator: null,
    simproBaseMatMedId: 5,
    simproBasePreco: "tabela_propria",
    simproMargemDeflator: 0,
    tnummBaseMatMedId: null,
    tnummBasePreco: "pf",
    tnummMargemDeflator: 0,
    priorizarTabelaFixaSobreCatalogo: "sim",
    prazoEnvioDias: 60,
    alertaPreventivoPercentual: 80,
    permiteAcrescimoUrgencia: "nao",
    percentualAcrescimoUrgencia: 30,
    horaInicioNoturno: "22:00",
    horaFimNoturno: "07:00",
    horarioEspecialFds: "sim",
    aplicaAcrescimoEm: "honorarios_e_sadt",
    observacoesRegra: null,
    ...over,
  };
}

beforeEach(() => {
  mockUiState.userRole = "admin";
  mockUiState.basesAtivas = BASES_FIXTURE.map((b) => ({
    ...b,
    descricao: null,
    padraoSistema: "sim",
    ativo: "sim",
  }));
  mockUiState.regraAtual = null;
});

describe("UI / DOM — RegrasPrecoContrato220 e CadastroBasesMatMedSection", () => {
  it("Obs 2: filtro de Restrito Hospitalar exclui PMC e Automática, mantendo PF, PMVG e Tabela Própria", () => {
    const opcoesRestrito = filtrarBasesParaFonte220(BASES_FIXTURE, "brasindice_restrito");
    expect(opcoesRestrito.map((b) => b.id)).toEqual([1, 5]);
    expect(opcoesRestrito.some((b) => b.basePreco === "pmc")).toBe(false);
    expect(opcoesRestrito.some((b) => b.basePreco === "auto")).toBe(false);
  });

  it("PROD-248-02: seleção de Tabela Própria zera e bloqueia percentual em todas as fontes e normaliza payload", () => {
    expect(margemBloqueadaParaBase220("tabela_propria")).toBe(true);
    expect(margemBloqueadaParaBase220("nao_aplica")).toBe(true);
    expect(margemBloqueadaParaBase220("pf")).toBe(false);
    expect(margemRestritoBloqueada220(null)).toBe(true);
    expect(margemRestritoBloqueada220("tabela_propria")).toBe(true);
    expect(margemRestritoBloqueada220("pf")).toBe(false);

    const basePropria = BASES_FIXTURE[4];
    let f = formBase({
      brasindiceMargemDeflator: 25,
      simproMargemDeflator: 18,
      tnummMargemDeflator: 12,
      brasindiceRestritoBasePreco: "pf",
      brasindiceRestritoMargemDeflator: 30,
    });
    f = aplicarSelecaoBaseSimpro220(f, basePropria);
    expect(f.simproBasePreco).toBe("tabela_propria");
    expect(f.simproMargemDeflator).toBe(0);

    f = aplicarSelecaoBaseRestrito220(f, basePropria);
    expect(f.brasindiceRestritoBasePreco).toBe("tabela_propria");
    expect(f.brasindiceRestritoMargemDeflator).toBe(0);

    f = aplicarSelecaoBaseTnumm220(f, basePropria);
    expect(f.tnummBasePreco).toBe("tabela_propria");
    expect(f.tnummMargemDeflator).toBe(0);

    const fBras = aplicarSelecaoBaseBrasindice220(f, basePropria);
    expect(fBras.brasindiceBasePreco).toBe("tabela_propria");
    expect(fBras.brasindiceMargemDeflator).toBe(0);
    expect(fBras.brasindiceRestritoBasePreco).toBeNull();

    const normalizado = normalizarPayloadRegras220({
      ...f,
      simproMargemDeflator: 99,
      tnummMargemDeflator: 77,
      brasindiceRestritoMargemDeflator: 55,
    });
    expect(normalizado.simproMargemDeflator).toBe(0);
    expect(normalizado.tnummMargemDeflator).toBe(0);
    expect(normalizado.brasindiceRestritoMargemDeflator).toBe(0);
    expect(regrasContrato220Schema.safeParse(normalizado).success).toBe(true);
  });

  it("PROD-248-03 + DOM real: renderiza herança real de margem geral (+15%) no Restrito, bloqueia % em Tabela Própria, exclui Automática do Restrito e preserva base histórica inativa", () => {
    mockUiState.regraAtual = {
      ...formBase({
        brasindiceBasePreco: "pmc",
        brasindiceMargemDeflator: 15,
        brasindiceRestritoBasePreco: null,
        brasindiceRestritoMargemDeflator: null,
        simproBaseMatMedId: 999, // base histórica inativa (ausente de basesAtivas)
        simproBasePreco: "tabela_propria",
        simproMargemDeflator: 0,
      }),
      convenioId: 2,
      salvaNoBanco: true,
      origemConfiguracao: "manual",
    };

    const html = renderToStaticMarkup(
      React.createElement(RegrasPrecoContrato220, {
        contratoId: 10,
        estabelecimentoId: 1,
        estabelecimentoUf: "GO",
        convenioId: 2,
        convenioNome: "Unimed Teste",
        open: true,
        onClose: () => {},
      }),
    );

    // PROD-248-03: jamais exibe rótulo falso "Padrão CMED (PF + 0%)" quando a margem geral é +15%
    expect(html).not.toContain("Padrão CMED (PF + 0%)");
    expect(html).toContain(formatarRotuloPadraoCmedRestrito(15));
    expect(html).toContain("herdando a margem geral do Brasíndice");

    // Obs 2: select de base Restrito NÃO contém "Brasíndice — Automática" nem "Brasíndice — PMC"
    const matchRestritoSelect = html.match(
      /<select[^>]*id="baseRestritoCadastro220"[^>]*>([\s\S]*?)<\/select>/,
    );
    expect(matchRestritoSelect).not.toBeNull();
    expect(matchRestritoSelect![1]).toContain("Brasíndice — PF + 30%");
    expect(matchRestritoSelect![1]).toContain("Tabela Própria Acordada");
    expect(matchRestritoSelect![1]).not.toContain("Brasíndice — Automática");
    expect(matchRestritoSelect![1]).not.toContain("Brasíndice — PMC");

    // PROD-248-02: input Simpro % está disabled com value="0" quando Simpro = Tabela Própria
    const matchSimproInput = html.match(/<input[^>]*id="simproMargemDeflator"[^>]*>/);
    expect(matchSimproInput).not.toBeNull();
    expect(matchSimproInput![0]).toContain("disabled");
    expect(matchSimproInput![0]).toContain('value="0"');
    expect(html).toContain("Tabela Própria aplica preço final fixo acordado (0%, sem ajuste %).");

    // Obs 1: base histórica inativa (#999) preservada no dropdown Simpro
    const matchSimproSelect = html.match(
      /<select[^>]*id="baseSimproCadastro220"[^>]*>([\s\S]*?)<\/select>/,
    );
    expect(matchSimproSelect).not.toBeNull();
    expect(matchSimproSelect![1]).toContain("Base #999 (inativa — vínculo histórico preservado)");
  });

  it("DOM real CadastroBasesMatMedSection: exibe fórmula 'Tabela Própria (preço final)' na tabela global", () => {
    const html = renderToStaticMarkup(React.createElement(CadastroBasesMatMedSection, {}));
    expect(html).toContain("Cadastro Global de Bases MAT/MED");
    expect(html).toContain("Tabela Própria Acordada");
    expect(html).toContain("Tabela Própria (preço final)");
    expect(html).toContain("PF +30%");
  });

  it("Gate UI -> payload -> schema -> motor: margem geral +15% com Restrito nulo aplica PF +15% e Simpro Tabela Própria roteia para Tabela Portal", async () => {
    const form = formBase({
      brasindiceBasePreco: "pmc",
      brasindiceMargemDeflator: 15,
      brasindiceRestritoBasePreco: null,
      brasindiceRestritoMargemDeflator: null,
      simproBasePreco: "tabela_propria",
      simproMargemDeflator: 0,
    });
    const payload = normalizarPayloadRegras220(form);
    const parsed = regrasContrato220Schema.parse(payload);

    const regra = {
      ...construirRegraPadrao({
        contratoId: parsed.contratoId,
        estabelecimentoId: parsed.estabelecimentoId,
        convenioId: 2,
        tipoTabelaMatMed: "brasindice_simpro",
      }),
      ...parsed,
      salvaNoBanco: true,
      origemConfiguracao: "manual" as const,
    };

    // Mock mínimo de DB para o motor real
    const makeChain = (rows: any[]) => ({
      where: () => makeChain(rows),
      orderBy: () => makeChain(rows),
      limit: () => Promise.resolve(rows),
      then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
    });
    const dbMock: any = {
      select: () => ({
        from: (table: any) => {
          if (table === estabelecimentos) return makeChain([{ id: 1, uf: "GO" }]);
          if (table === catalogoBrasindiceSimpro) {
            return makeChain([
              {
                id: 701,
                estabelecimentoId: null,
                fonte: "brasindice",
                uf: "GO",
                aliquotaIcms: "19.00",
                tipoItem: "medicamento",
                edicao: "1102",
                codigo: "MED_RH_GATE",
                codigoTuss: "MED_RH_GATE",
                codigoTissTabela: "20",
                descricao: "Restrito Gate",
                fatorFracionamento: "1.000000",
                valorPf: "100.0000",
                valorUnitarioPf: "100.0000",
                valorPmc: null,
                valorUnitarioPmc: null,
                restritoHospitalar: "sim",
                vigenciaInicio: new Date("2026-01-01"),
                vigenciaFim: null,
                ativo: "sim",
              },
            ]);
          }
          return makeChain([]);
        },
      }),
    };

    const mapa = await resolverReferenciasMatMedParaItens(dbMock, {
      estabelecimentoId: 1,
      regra,
      itens: [
        { codigoItem: "MED_RH_GATE", dataExecucao: "2026-05-10", codigoTabela: "20", tipoItem: "medicamento" },
      ],
    });
    const refRh = buscarReferenciaMatMedNoMapa(mapa, {
      codigoItem: "MED_RH_GATE",
      dataExecucao: "2026-05-10",
      codigoTabela: "20",
      tipoItem: "medicamento",
    });
    // Confirma que a mesma margem geral (+15%) exibida no rótulo UI é exatamente a executada no motor
    expect(refRh?.baseUtilizada).toBe("pf");
    expect(refRh?.valorUnitarioBase).toBe(115);

    const decisaoSimpro = decidirFonteMatMedItem({
      tabelaPortal: {
        origem: "tabela_portal",
        valorUnitarioBase: 40,
        descricao: "Material Acordado",
        fonteTexto: "Tabela Própria",
      },
      regra,
      codigoTabela: "18",
      tipoItem: "material",
      ehMatMedExplicito: true,
    });
    expect(decisaoSimpro.origemEscolhida).toBe("tabela_portal");
    expect(decisaoSimpro.referencia?.valorUnitarioBase).toBe(40);
  });
});

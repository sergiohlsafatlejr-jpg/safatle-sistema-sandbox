import { describe, expect, it } from "vitest";
import {
  resolverConfiguracaoEfetiva,
  resolverRegrasEfetivas,
  selecionarPrecoCascataTasy,
  type ItemTabelaLegadaResumo,
  type VinculoComItemEdicao,
} from "./convenioArquiteturaService";
import type {
  ConvenioEstabelecimentoConfig,
  ConvenioExcecaoPreco,
  ConvenioRegraVinculo,
  RegraNegocio,
} from "../drizzle/schema";

const now = new Date("2026-01-01T00:00:00.000Z");

function makeEdicaoCandidato(overrides?: Partial<{
  estabelecimentoId: number;
  convenioId: number;
  planoId: number | null;
  prioridade: number;
  percentualAjuste: string;
  fatorUco: string | null;
  valorFilme: string | null;
  vigenciaInicio: string;
  codigo: string;
  valorBase: string;
  uco: string | null;
  filmeM2: string | null;
  grupoEspecialidade: string | null;
  edicaoNome: string;
}>): VinculoComItemEdicao {
  return {
    edicaoNome: overrides?.edicaoNome ?? "CBHPM 2022 Plena",
    vinculo: {
      id: 10,
      estabelecimentoId: overrides?.estabelecimentoId ?? 1,
      convenioId: overrides?.convenioId ?? 50,
      planoId: overrides?.planoId ?? null,
      contratoId: null,
      edicaoTabelaId: 100,
      tipoItem: "procedimentos",
      fatorCh: null,
      fatorUco: overrides?.fatorUco ?? null,
      valorFilme: overrides?.valorFilme ?? null,
      percentualAjuste: overrides?.percentualAjuste ?? "0.00",
      vigenciaInicio: overrides?.vigenciaInicio ?? "2026-01-01",
      prioridade: overrides?.prioridade ?? 10,
      ativo: "sim",
      observacoes: null,
      atualizadoPorId: 1,
      createdAt: now,
      updatedAt: now,
    },
    item: {
      id: 200,
      edicaoTabelaId: 100,
      codigo: overrides?.codigo ?? "30101018",
      codigoAlternativo: null,
      nome: "Consulta / Procedimento Teste",
      grupoEspecialidade: overrides?.grupoEspecialidade ?? "Cardiologia",
      porte: "3A",
      numeroAuxiliares: 0,
      uco: overrides?.uco ?? null,
      filmeM2: overrides?.filmeM2 ?? null,
      valorPorteAnestesico: null,
      valorBase: overrides?.valorBase ?? "100.00",
      unidade: "UN",
      ativo: "sim",
      createdAt: now,
      updatedAt: now,
    },
  };
}

function makeExcecao(overrides: Partial<ConvenioExcecaoPreco>): ConvenioExcecaoPreco {
  return {
    id: 1,
    estabelecimentoId: 1,
    convenioId: 50,
    planoId: null,
    escopo: "item",
    tipoItem: "procedimentos",
    codigoItem: "30101018",
    grupoEspecialidade: null,
    tipoAtendimento: null,
    modoCalculo: "valor_fixo",
    valorFixo: "250.00",
    percentualAjuste: null,
    vigenciaInicio: "2026-01-01",
    motivo: "Aditivo contratual",
    ativo: "sim",
    atualizadoPorId: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Arquitetura Convênios, Preços e Regras (Modelo Tasy)", () => {
  describe("Camada 2 — Configuração Efetiva por Estabelecimento", () => {
    const convenioBase = {
      id: 50,
      nome: "Bradesco Saúde",
      codigo: "BRAD",
      registroAns: "005711",
      ativo: "sim" as const,
      modoFechamento: "mes_civil" as const,
      periodicidadeFechamento: "mensal" as const,
      diaFechamento1: null,
      diaFechamento2: null,
      slaMinimoHospitalHoras: 60,
      prazoVencimentoGuiaDias: 25,
      prazoRecursoGlosa: 30,
      tipoTabelaMatMed: "hibrida" as const,
      categoriaHospitalPadrao: null,
    };

    it("faz fallback para dados legados quando não existe config local do estabelecimento", () => {
      const res = resolverConfiguracaoEfetiva(convenioBase, 1, null);
      expect(res.origem).toBe("legado_convenio");
      expect(res.slaMinimoHospitalHoras).toBe(60);
      expect(res.prazoRecursoGlosa).toBe(30);
    });

    it("prioriza configuração isolada do estabelecimento quando existe", () => {
      const localCfg: ConvenioEstabelecimentoConfig = {
        id: 7,
        convenioId: 50,
        estabelecimentoId: 2,
        ativo: "sim",
        codigoInterno: "TASY-402",
        modoFechamento: "regra_fixa",
        periodicidadeFechamento: "quinzenal",
        diaFechamento1: 15,
        diaFechamento2: 30,
        slaMinimoHospitalHoras: 48,
        prazoVencimentoGuiaDias: 15,
        prazoRecursoGlosa: 45,
        tipoTabelaMatMed: "somente_brasindice",
        categoriaHospitalPadrao: "A",
        observacoes: "Hospital B",
        atualizadoPorId: 1,
        createdAt: now,
        updatedAt: now,
      };
      const res = resolverConfiguracaoEfetiva(convenioBase, 2, localCfg);
      expect(res.origem).toBe("estabelecimento");
      expect(res.codigoInterno).toBe("TASY-402");
      expect(res.diaFechamento1).toBe(15);
      expect(res.prazoRecursoGlosa).toBe(45);
      expect(res.tipoTabelaMatMed).toBe("somente_brasindice");
    });
  });

  describe("Cascata de Precificação Tasy", () => {
    it("1º nível: exceção pontual valor fixo vence tabela legada e edição vinculada", () => {
      const legado: ItemTabelaLegadaResumo = {
        id: 9,
        estabelecimentoId: 1,
        convenioId: 50,
        tipo: "procedimentos",
        codigo: "30101018",
        nome: "Proc Legado",
        valor: "180.00",
        vigenciaInicio: "2026-01-01",
        ativo: "sim",
      };
      const res = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [makeExcecao({ valorFixo: "250.00" })],
        itensLegados: [legado],
        candidatosEdicao: [makeEdicaoCandidato({ valorBase: "100.00" })],
      });
      expect(res.encontrado).toBe(true);
      expect(res.camadaVencedora).toBe("excecao_item_valor_fixo");
      expect(res.valorFinal).toBe(250);
    });

    it("1º nível: exceção nao_coberto retorna coberto=false e valor 0", () => {
      const res = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [makeExcecao({ modoCalculo: "nao_coberto", valorFixo: null })],
        itensLegados: [],
        candidatosEdicao: [makeEdicaoCandidato({ valorBase: "100.00" })],
      });
      expect(res.encontrado).toBe(true);
      expect(res.coberto).toBe(false);
      expect(res.camadaVencedora).toBe("excecao_item_nao_coberto");
      expect(res.valorFinal).toBe(0);
    });

    it("2º nível: tabela fixa legada vence edição vinculada quando não há exceção pontual", () => {
      const legado: ItemTabelaLegadaResumo = {
        id: 9,
        estabelecimentoId: 1,
        convenioId: 50,
        tipo: "procedimentos",
        codigo: "30101018",
        nome: "Proc Legado",
        valor: "180.00",
        vigenciaInicio: "2026-01-01",
        ativo: "sim",
      };
      const res = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [],
        itensLegados: [legado],
        candidatosEdicao: [makeEdicaoCandidato({ valorBase: "100.00" })],
      });
      expect(res.camadaVencedora).toBe("tabela_fixa_legada");
      expect(res.valorFinal).toBe(180);
    });

    it("3º nível: edição vinculada aplica percentual de ajuste + UCO + exceção em bloco por grupo", () => {
      const excGrupo = makeExcecao({
        id: 2,
        escopo: "grupo_especialidade",
        codigoItem: null,
        grupoEspecialidade: "Cardiologia",
        modoCalculo: "percentual_ajuste",
        valorFixo: null,
        percentualAjuste: "5.00",
      });
      const res = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [excGrupo],
        itensLegados: [],
        candidatosEdicao: [
          makeEdicaoCandidato({
            valorBase: "100.00",
            uco: "10.0000",
            fatorUco: "2.0000", // +20 -> base 120
            percentualAjuste: "10.00", // +10% + 5% grupo = +15% -> 138
          }),
        ],
      });
      expect(res.camadaVencedora).toBe("edicao_tabela_vinculada");
      expect(res.valorBase).toBe(120);
      expect(res.percentualAjusteAplicado).toBe(15);
      expect(res.valorFinal).toBe(138);
    });

    it("aplica fator de honorários 2x em Apartamento somente para procedimentos (não dobra diárias)", () => {
      const proc = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        planoId: 7,
        fatorHonorariosPlano: 2,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [],
        itensLegados: [],
        candidatosEdicao: [makeEdicaoCandidato({ valorBase: "100.00" })],
      });
      expect(proc.valorFinal).toBe(200);
      expect(proc.fatorHonorariosAplicado).toBe(2);

      const candDiaria = makeEdicaoCandidato({ valorBase: "350.00" });
      candDiaria.vinculo.tipoItem = "diarias";
      const diaria = selecionarPrecoCascataTasy({
        estabelecimentoId: 1,
        convenioId: 50,
        planoId: 7,
        fatorHonorariosPlano: 2,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [],
        itensLegados: [],
        candidatosEdicao: [candDiaria],
      });
      expect(diaria.valorFinal).toBe(350);
      expect(diaria.fatorHonorariosAplicado).toBe(1);
    });

    it("garante isolamento estrito multiestabelecimento (Hospital B não enxerga preço do Hospital A)", () => {
      const res = selecionarPrecoCascataTasy({
        estabelecimentoId: 2,
        convenioId: 50,
        codigo: "30101018",
        dataReferencia: "2026-06-01",
        excecoes: [makeExcecao({ estabelecimentoId: 1, valorFixo: "250.00" })],
        itensLegados: [],
        candidatosEdicao: [makeEdicaoCandidato({ estabelecimentoId: 1, valorBase: "100.00" })],
      });
      expect(res.encontrado).toBe(false);
      expect(res.camadaVencedora).toBe("nao_encontrado");
    });
  });

  describe("Biblioteca de Regras + Vínculos e Overrides", () => {
    const regraGlobal = {
      id: 10,
      convenioId: null,
      estabelecimentoId: null,
      nome: "Exige Taxa de Sala",
      descricao: "Padrão cirúrgico",
      codigoProcedimentoPrincipal: "30101018",
      descricaoProcedimentoPrincipal: null,
      tipoVerificacao: "deve_conter",
      acaoInconsistencia: "alerta",
      prioridade: 5,
      tipoRegra: "validacao_geral",
      codigoProcedimento: null,
      nomeProcedimento: null,
      tolerancia_percentual: null,
      tolerancia_absoluta: null,
      diaria_obrigatoria: 0,
      diaria_esperada_por_dia: null,
      score_minimo_aceitavel: 70,
      ativo: "sim",
      createdAt: now,
      updatedAt: now,
    } as RegraNegocio;

    it("permite sobrescrever ação/prioridade ou desativar regra global somente naquele convênio", () => {
      const vinculo: ConvenioRegraVinculo = {
        id: 1,
        estabelecimentoId: 1,
        convenioId: 50,
        planoId: null,
        regraNegocioId: 10,
        ativoNoConvenio: "nao",
        overrideAcao: "bloquear",
        overridePrioridade: 1,
        overrideObservacao: "Convênio não exige taxa de sala separada",
        vigenciaInicio: "2026-01-01",
        atualizadoPorId: 1,
        createdAt: now,
        updatedAt: now,
      };

      const resConv50 = resolverRegrasEfetivas([regraGlobal], [vinculo], 1, 50);
      expect(resConv50).toHaveLength(1);
      expect(resConv50[0].ativoNoConvenio).toBe("nao");
      expect(resConv50[0].acaoEfetiva).toBe("bloquear");
      expect(resConv50[0].prioridadeEfetiva).toBe(1);

      const resConv99 = resolverRegrasEfetivas([regraGlobal], [vinculo], 1, 99);
      expect(resConv99).toHaveLength(1);
      expect(resConv99[0].ativoNoConvenio).toBe("sim");
      expect(resConv99[0].acaoEfetiva).toBe("alerta");
    });
  });
});

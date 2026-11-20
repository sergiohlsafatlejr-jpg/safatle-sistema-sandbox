import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  verificarPermissaoEstabelecimento: vi.fn(),
  verificarAcessoModulo: vi.fn(),
  getDb: vi.fn(async () => null),
  getRawPool: vi.fn(async () => null),
}));

vi.mock("./db", () => ({
  verificarPermissaoEstabelecimento: dbMocks.verificarPermissaoEstabelecimento,
  verificarAcessoModulo: dbMocks.verificarAcessoModulo,
  getDb: dbMocks.getDb,
  getRawPool: dbMocks.getRawPool,
}));

import { DEFAULT_BI_CLIENT_CONFIG } from "../shared/biPersonalizadoConfig";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  calcularDriversVariacao,
  construirKpiComparativo,
  feedbackExecutivoIASchema,
  formatarDeltaKpiPtBr,
  normalizarCompetenciaRelatorio,
  obterCompetenciaAnterior,
  type SnapshotVariacaoRelatorio,
} from "../shared/relatoriosInteligentes";
import { mascararDestinoEntrega } from "./services/relatoriosInteligentes/assinaturasSchedulerService";
import {
  exigirPermissaoRelatorioInteligente,
  listarRelatoriosPermitidosUsuario,
  verificarPermissaoRelatorioInteligente,
} from "./services/relatoriosInteligentes/rbacRelatoriosService";
import {
  construirHtmlExecutivoRelatorio,
  renderizarPdfRelatorioInteligente,
} from "./services/relatoriosInteligentes/relatorioExecutivoPdfService";
import {
  gerarFeedbackDeterministico,
  gerarRelatorioInteligente,
} from "./services/relatoriosInteligentes/relatoriosInteligentesEngine";

describe("Central de Relatórios Inteligentes — Matemática Determinística & Normalização", () => {
  it("normaliza competências e calcula competência anterior cruzando virada de ano", () => {
    expect(normalizarCompetenciaRelatorio("10/2026")).toBe("2026/10");
    expect(normalizarCompetenciaRelatorio("2026-3")).toBe("2026/03");
    expect(normalizarCompetenciaRelatorio("todas")).toBeNull();
    expect(obterCompetenciaAnterior("2026/01")).toBe("2025/12");
    expect(obterCompetenciaAnterior("2026/10")).toBe("2026/09");
  });

  it("classifica variação de receita (maior_melhor) vs taxa de glosa em p.p. (menor_melhor)", () => {
    const kpiRecebido = construirKpiComparativo({
      chave: "recebido",
      label: "Valor Recebido",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: 1_200_000,
      valorAnterior: 1_000_000,
      valoresTrimestreAnterior: [950_000, 1_000_000, 1_050_000],
    });
    expect(kpiRecebido.deltaAbsoluto).toBe(200_000);
    expect(kpiRecebido.deltaRelativo).toBe(20);
    expect(kpiRecebido.unidadeDelta).toBe("PERCENT");
    expect(kpiRecebido.media3Meses).toBe(1_000_000);
    expect(kpiRecebido.avaliacao).toBe("positivo");

    const kpiTaxaGlosaAlta = construirKpiComparativo({
      chave: "taxa_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: 7.5,
      valorAnterior: 5.0,
    });
    expect(kpiTaxaGlosaAlta.unidadeDelta).toBe("PP");
    expect(kpiTaxaGlosaAlta.deltaRelativo).toBe(2.5);
    expect(kpiTaxaGlosaAlta.avaliacao).toBe("atencao");
    expect(formatarDeltaKpiPtBr(kpiTaxaGlosaAlta)).toBe("+2,50 p.p.");

    const kpiTaxaGlosaQueda = construirKpiComparativo({
      chave: "taxa_glosa",
      label: "Taxa de Glosa (%)",
      unidade: "PERCENT",
      sentidoPositivo: "menor_melhor",
      valorAtual: 3.8,
      valorAnterior: 6.3,
    });
    expect(kpiTaxaGlosaQueda.deltaRelativo).toBe(-2.5);
    expect(kpiTaxaGlosaQueda.avaliacao).toBe("positivo");
  });

  it("protege contra divisão por zero quando mês anterior é 0 ou nulo", () => {
    const semAnterior = construirKpiComparativo({
      chave: "faturado",
      label: "Faturado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: 500_000,
      valorAnterior: null,
    });
    expect(semAnterior.deltaRelativo).toBeNull();
    expect(semAnterior.avaliacao).toBe("neutro");

    const anteriorZero = construirKpiComparativo({
      chave: "faturado",
      label: "Faturado",
      unidade: "BRL",
      sentidoPositivo: "maior_melhor",
      valorAtual: 250_000,
      valorAnterior: 0,
    });
    expect(Number.isFinite(anteriorZero.deltaRelativo)).toBe(true);
    expect(anteriorZero.deltaRelativo).toBe(100);
  });

  it("calcula drivers de variação ordenando maiores altas, quedas e mascaramento de e-mail", () => {
    const drv = calcularDriversVariacao({
      dimensao: "Convênio",
      atual: [
        { chave: "UNIMED", nome: "Unimed", valor: 60_000 },
        { chave: "IPASGO", nome: "Ipasgo", valor: 40_000 },
      ],
      anterior: [
        { chave: "UNIMED", nome: "Unimed", valor: 35_000 },
        { chave: "IPASGO", nome: "Ipasgo", valor: 55_000 },
      ],
    });
    expect(drv.rankingAtual[0].chave).toBe("UNIMED");
    expect(drv.rankingAtual[0].participacaoAtualPct).toBe(60);
    expect(drv.maioresAltas[0].chave).toBe("UNIMED");
    expect(drv.maioresAltas[0].deltaAbsoluto).toBe(25_000);
    expect(drv.maioresQuedas[0].chave).toBe("IPASGO");
    expect(drv.maioresQuedas[0].deltaAbsoluto).toBe(-15_000);
    expect(mascararDestinoEntrega("gestor@safatle.com.br")).toBe("ge***@safatle.com.br");
  });
});

describe("Central de Relatórios Inteligentes — RBAC Multi-Hospital (Fail-Closed)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("bloqueia acesso a hospital não vinculado e exige permissão individual do módulo", async () => {
    const userComum = { id: 42, role: "user", name: "Gestor Hospital A" };

    dbMocks.verificarPermissaoEstabelecimento.mockResolvedValueOnce(false);
    expect(
      await verificarPermissaoRelatorioInteligente(userComum, 999, "glosas_bi"),
    ).toBe(false);

    dbMocks.verificarPermissaoEstabelecimento.mockResolvedValueOnce(true);
    dbMocks.verificarAcessoModulo.mockResolvedValueOnce(false);
    await expect(
      exigirPermissaoRelatorioInteligente(userComum, 100, "glosas_bi"),
    ).rejects.toThrow(/permissão/i);

    dbMocks.verificarPermissaoEstabelecimento.mockResolvedValueOnce(true);
    dbMocks.verificarAcessoModulo.mockImplementation(async (_u, _e, mod) => {
      return mod === "relatoriosGlosasBi";
    });
    const permitidos = await listarRelatoriosPermitidosUsuario(userComum, 100);
    const ids = permitidos.map((p) => p.id);
    expect(ids).toContain("glosas_bi");
    expect(ids).toContain("book_fechamento_mensal");
    expect(ids).not.toContain("faturado_recebido");
    expect(ids).not.toContain("custos_bi");
  });
});

describe("Central de Relatórios Inteligentes — Fallback Determinístico, PDF Seguro & Book Consolidado", () => {
  const snapshotExemplo: SnapshotVariacaoRelatorio = {
    tipo: "glosas_bi",
    titulo: CATALOGO_RELATORIOS_INTELIGENTES.glosas_bi.titulo,
    subtitulo: CATALOGO_RELATORIOS_INTELIGENTES.glosas_bi.subtitulo,
    estabelecimentoId: 10,
    estabelecimentoNome: "Hospital Exemplo <script>alert(1)</script>",
    fonteDadosLabel: "Demonstrativos Oficiais",
    competenciaReferencia: "2026/10",
    competenciaComparacao: "2026/09",
    competenciasDisponiveis: ["2026/10", "2026/09"],
    geradoEmIso: "2026-11-05T11:00:00.000Z",
    kpis: [
      construirKpiComparativo({
        chave: "valor_glosado",
        label: "Valor Glosado",
        unidade: "BRL",
        sentidoPositivo: "menor_melhor",
        valorAtual: 85_000,
        valorAnterior: 65_000,
      }),
      construirKpiComparativo({
        chave: "taxa_glosa",
        label: "Taxa de Glosa",
        unidade: "PERCENT",
        sentidoPositivo: "menor_melhor",
        valorAtual: 8.5,
        valorAnterior: 6.5,
      }),
    ],
    maioresAltas: [
      {
        dimensao: "Convênio",
        chave: "UNIMED",
        nome: "Unimed Central",
        valorAtual: 50_000,
        valorAnterior: 30_000,
        deltaAbsoluto: 20_000,
        deltaPercentual: 66.67,
        participacaoAtualPct: 58.82,
      },
    ],
    maioresQuedas: [],
    rankingPrincipal: [
      {
        dimensao: "Convênio",
        chave: "UNIMED",
        nome: "Unimed Central",
        valorAtual: 50_000,
        valorAnterior: 30_000,
        deltaAbsoluto: 20_000,
        deltaPercentual: 66.67,
        participacaoAtualPct: 58.82,
      },
    ],
    rankingSecundario: [],
    serieHistorica: [],
    notasMetodologicas: [],
  };

  it("gera feedback determinístico válido pelo schema e renderiza PDF executivo sem browser real", async () => {
    const feedback = gerarFeedbackDeterministico(snapshotExemplo);
    expect(feedback.geradoPorIA).toBe(false);
    expect(feedbackExecutivoIASchema.safeParse(feedback).success).toBe(true);
    expect(feedback.planoAcao.length).toBeGreaterThan(0);

    const html = construirHtmlExecutivoRelatorio(
      { snapshot: snapshotExemplo, feedback },
      { ...DEFAULT_BI_CLIENT_CONFIG, logoUrl: "file:///etc/passwd" },
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("file:///etc/passwd");

    const pdf = await renderizarPdfRelatorioInteligente({
      snapshot: snapshotExemplo,
      feedback,
    });
    expect(pdf.mimeType).toBe("application/pdf");
    expect(pdf.buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.fileName).toMatch(/\.pdf$/);
  });

  it("orquestra book_fechamento_mensal respeitando apenas os módulos autorizados do usuário", async () => {
    dbMocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    dbMocks.verificarAcessoModulo.mockImplementation(async (_u, _e, mod) => {
      return mod === "relatoriosGlosasBi";
    });

    const resultado = await gerarRelatorioInteligente(
      {
        estabelecimentoId: 10,
        tipoRelatorio: "book_fechamento_mensal",
        competenciaReferencia: "2026/10",
        modoFonte: "AUTO",
        criterioPeriodo: "AUTO",
        forcarRegeracao: true,
      },
      {
        user: { id: 77, role: "user", name: "Auditora Glosas" },
        canalOrigem: "portal",
      },
    );

    expect(resultado.snapshot.tipo).toBe("book_fechamento_mensal");
    const tiposCapitulos = (resultado.snapshot.capitulosConsolidados || []).map((c) => c.tipo);
    expect(tiposCapitulos).toContain("glosas_bi");
    expect(tiposCapitulos).not.toContain("faturado_recebido");
    expect(tiposCapitulos).not.toContain("custos_bi");
    expect(feedbackExecutivoIASchema.safeParse(resultado.feedback).success).toBe(true);
  });
});

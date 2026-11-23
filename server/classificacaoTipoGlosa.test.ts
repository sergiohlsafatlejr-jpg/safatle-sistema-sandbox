import { describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  classificarTipoOperacionalGlosa,
  resumirPorNaturezaGlosa,
} from "../shared/classificacaoTipoGlosa";
import {
  enriquecerGlosaContratualDemonstrativo,
  enriquecerGlosasConciliacaoComTabelasETipo,
} from "./glosaContratualDemonstrativo";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";

describe("classificarTipoOperacionalGlosa (Separação por Tipo de Glosa)", () => {
  it("direciona divergências de tabela, preço e prazo para Via Expressa sem exigir prontuário", () => {
    const porCodigoPreco = classificarTipoOperacionalGlosa({
      codigoGlosa: "1705",
      motivoGlosa: "Valor cobrado superior ao acordado em tabela",
      classificacaoContrato: "glosa_indevida",
      valorRecursoSugeridoContrato: 85,
    });
    expect(porCodigoPreco.naturezaGlosa).toBe("via_expressa_tabela");
    expect(porCodigoPreco.exigeProntuario).toBe(false);

    const porPrazo = classificarTipoOperacionalGlosa({
      codigoGlosa: "3009",
      motivoGlosa: "Faturamento fora do prazo estipulado",
    });
    expect(porPrazo.naturezaGlosa).toBe("via_expressa_tabela");
    expect(porPrazo.exigeProntuario).toBe(false);
  });

  it("direciona glosas clínicas/auditoria para Fila Técnica e sugere documentos do prontuário", () => {
    const checagem = classificarTipoOperacionalGlosa({
      codigoGlosa: "2201",
      motivoGlosa: "Medicamento não checado na prescrição médica",
    });
    expect(checagem.naturezaGlosa).toBe("auditoria_prontuario");
    expect(checagem.exigeProntuario).toBe(true);
    expect(checagem.documentosSugeridos.join(" ")).toMatch(/prescrição|checagem/i);

    const opme = classificarTipoOperacionalGlosa({
      codigoGlosa: "1910",
      motivoGlosa: "Ausência de selo de rastreabilidade OPME / nota fiscal",
    });
    expect(opme.naturezaGlosa).toBe("auditoria_prontuario");
    expect(opme.exigeProntuario).toBe(true);
    expect(opme.documentosSugeridos.join(" ")).toMatch(/OPME|ANVISA/i);
  });

  it("mantém na Fila Técnica quando o motivo exige prontuário mesmo havendo preço em tabela", () => {
    const r = classificarTipoOperacionalGlosa({
      codigoGlosa: "2201",
      motivoGlosa: "Material sem checagem de enfermagem no prontuário",
      classificacaoContrato: "glosa_indevida",
      valorRecursoSugeridoContrato: 120,
    });
    expect(r.naturezaGlosa).toBe("auditoria_prontuario");
    expect(r.exigeProntuario).toBe(true);
  });

  it("separa glosas de senha, guia e elegibilidade na fila administrativa", () => {
    const senha = classificarTipoOperacionalGlosa({
      codigoGlosa: "1401",
      motivoGlosa: "Procedimento realizado sem senha de autorização prévia",
    });
    expect(senha.naturezaGlosa).toBe("elegibilidade_cadastro");
    expect(senha.exigeProntuario).toBe(false);
  });

  it("marca glosa contratual legítima como Ajuste Contratual (Sugestão de Aceite)", () => {
    const leg = classificarTipoOperacionalGlosa({
      codigoGlosa: "1705",
      motivoGlosa: "Valor apresentado a maior",
      classificacaoContrato: "glosa_contratual_legitima",
      valorRecursoSugeridoContrato: 0,
    });
    expect(leg.naturezaGlosa).toBe("ajuste_contratual_aceite");
    expect(leg.exigeProntuario).toBe(false);
  });

  it("resume quantidades e valores por fila operacional descontando glosas já aceitas", () => {
    const resumo = resumirPorNaturezaGlosa([
      { naturezaGlosa: "via_expressa_tabela", valorGlosa: 150.25, glosaAceita: false },
      { naturezaGlosa: "via_expressa_tabela", valorGlosa: 49.75, glosaAceita: true },
      { naturezaGlosa: "auditoria_prontuario", valorGlosa: 300, glosaAceita: false },
      { naturezaGlosa: "ajuste_contratual_aceite", valorGlosa: 40, glosaAceita: false },
    ]);
    expect(resumo.via_expressa_tabela).toEqual({ quantidade: 2, valorGlosa: 150.25 });
    expect(resumo.auditoria_prontuario).toEqual({ quantidade: 1, valorGlosa: 300 });
    expect(resumo.ajuste_contratual_aceite).toEqual({ quantidade: 1, valorGlosa: 40 });
    expect(resumo.elegibilidade_cadastro).toEqual({ quantidade: 0, valorGlosa: 0 });
  });
});

describe("Integração de Tabelas (Própria + Brasíndice/Simpro UF) no Recurso de Glosa", () => {
  function criarBancoMockTabelasECatalogo() {
    const tabelasPorNome: Record<string, any[]> = {
      estabelecimentos: [{ id: 10, uf: "GO" }],
      convenios: [{ id: 20, tipoTabelaMatMed: "brasindice_simpro" }],
      contratos_convenios: [
        {
          id: 99,
          estabelecimentoId: 10,
          convenioId: 20,
          convenioNome: "IPASGO",
          numeroContrato: "CTR-2026",
          status: "ativo",
          dataInicio: new Date("2025-01-01T00:00:00Z"),
          dataFim: new Date("2026-12-31T00:00:00Z"),
        },
      ],
      contrato_regras_auditoria: [
        {
          id: 500,
          contratoId: 99,
          estabelecimentoId: 10,
          convenioId: 20,
          matMedBasePreco: "pf",
          brasindiceMargemDeflator: "-10.00", // Deflator de 10% sobre PF GO 19%
          simproMargemDeflator: "0.00",
          tnummMargemDeflator: "0.00",
          priorizarTabelaFixaSobreCatalogo: "sim",
        },
      ],
      tabelasPreco: [
        {
          id: 1,
          estabelecimentoId: 10,
          convenioId: 20,
          codigo: "60000635",
          codigoAlternativo: "101001",
          nome: "DIÁRIA DE ENFERMARIA IPASGO",
          valor: "420.00",
          tipo: "pacotes",
          porte: null,
          ativo: "sim",
          vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        },
      ],
      catalogo_brasindice_simpro: [
        {
          id: 700,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "GO",
          aliquotaIcms: "19.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "0012345",
          codigoTuss: "90123456",
          codigoEan: null,
          codigoTissTabela: "20",
          descricao: "DIPIRONA INJETAVEL AMPOLA",
          apresentacao: "AMP 2ML",
          fatorFracionamento: "1.000000",
          valorPf: "100.0000", // Com -10% contrato => R$ 90,00/un
          valorPmc: null,
          valorPmvg: null,
          valorUnitarioPf: "100.0000",
          valorUnitarioPmc: null,
          valorUnitarioPmvg: null,
          restritoHospitalar: "sim",
          vigenciaInicio: new Date("2026-02-01T00:00:00Z"),
          vigenciaFim: null,
          ativo: "sim",
        },
        {
          id: 701,
          estabelecimentoId: null,
          fonte: "brasindice",
          uf: "DF",
          aliquotaIcms: "17.00",
          tipoItem: "medicamento",
          edicao: "1102",
          codigo: "0012345",
          codigoTuss: "90123456",
          codigoEan: null,
          codigoTissTabela: "20",
          descricao: "DIPIRONA INJETAVEL AMPOLA",
          apresentacao: "AMP 2ML",
          fatorFracionamento: "1.000000",
          valorPf: "80.0000", // Outra UF — não deve ser escolhida para hospital GO!
          valorPmc: null,
          valorPmvg: null,
          valorUnitarioPf: "80.0000",
          valorUnitarioPmc: null,
          valorUnitarioPmvg: null,
          restritoHospitalar: "sim",
          vigenciaInicio: new Date("2026-02-01T00:00:00Z"),
          vigenciaFim: null,
          ativo: "sim",
        },
      ],
    };

    const select = vi.fn(() => {
      let table = "";
      const chain: any = {
        from(t: any) {
          table = getTableName(t);
          return chain;
        },
        innerJoin() {
          return chain;
        },
        where() {
          return chain;
        },
        orderBy() {
          return chain;
        },
        limit() {
          return chain;
        },
        then(resolve: (rows: any[]) => unknown, reject: (e: Error) => unknown) {
          return Promise.resolve(tabelasPorNome[table] ?? []).then(resolve, reject);
        },
      };
      return chain;
    });

    const dialect = new MySqlDialect();
    const execute = vi.fn(async (query) => {
      const { sql, params } = dialect.sqlToQuery(query);
      const contratos = sql.includes("FROM contratos_convenios");
      if (contratos || sql.includes("FROM tabelasPreco")) {
        let offset = 0;
        const rows = sql.split(/\) UNION ALL \(/).flatMap(ramo => {
          const etiquetado = ramo.includes("AS contextoLeituraContratual");
          const etiqueta = etiquetado ? params[offset++] : undefined;
          const args = params.slice(offset, offset + 5); offset += 5;
          const selecionados = contratos
            ? tabelasPorNome.contratos_convenios.filter(row =>
              row.estabelecimentoId === args[0] && row.convenioId === args[1] &&
              tabelasPorNome.convenios.some(cv => cv.id === row.convenioId &&
                (cv.estabelecimentoId == null || cv.estabelecimentoId === args[2])) &&
              ["ativo", "vencendo", "renovado", "vencido"].includes(row.status) &&
              row.dataInicio != null && row.dataInicio <= new Date(String(args[3])) &&
              (row.dataFim >= new Date(String(args[4])) ||
                (row.dataFim == null && ["ativo", "vencendo"].includes(row.status))))
            : tabelasPorNome.tabelasPreco.filter(row =>
              row.convenioId === args[0] &&
              (row.estabelecimentoId == null || row.estabelecimentoId === args[1]) &&
              (row.codigo === args[2] || row.codigoAlternativo === args[3]) &&
              row.vigenciaInicio.toISOString().slice(0, 10) <= String(args[4]));
          return selecionados.map(row => etiquetado ? { ...row, contextoLeituraContratual: etiqueta } : row);
        });
        if (offset !== params.length) throw new Error("Binds SQL sintéticos não consumidos integralmente");
        return [rows, []];
      }
      throw new Error("SQL sintético não previsto na fixture de preços");
    });
    return { execute, select } as unknown as BancoContratosPreco;
  }

  it("cruza glosa de Mat/Med no Demonstrativo com Brasíndice da UF do hospital + % do contrato", async () => {
    const db = criarBancoMockTabelasECatalogo();
    const [med] = await enriquecerGlosaContratualDemonstrativo(db, 10, [
      {
        id: 1,
        convenioId: 20,
        codigo: "90123456",
        descricao: "DIPIRONA INJETAVEL",
        tipo: "MED",
        codigoTabela: "20",
        dataExecucao: "2026-03-10",
        qtde: 2, // 2 un x R$ 90,00 (PF GO 100 - 10%) = R$ 180,00 contratado
        valorPago: 120,
        valorGlosa: 80, // Cobrou 200, recebeu 120 -> recupera R$ 60,00 pelo contrato!
        codigoGlosa: "1705",
        motivoGlosa: "Valor do medicamento superior à tabela",
      },
    ]);

    expect(med.origemPrecoContratual).toBe("catalogo_global");
    expect(med.valorContratadoUnitario).toBe(90);
    expect(med.valorContratadoTotal).toBe(180);
    expect(med.classificacaoContrato).toBe("glosa_indevida");
    expect(med.valorRecursoSugeridoContrato).toBe(60);
    expect(med.tabelaContratual).toMatch(/Brasíndice/i);
    expect(med.naturezaGlosa).toBe("via_expressa_tabela");
  });

  it("cruza glosa na Conciliação Cruzada pelo codigoAlternativo IPASGO e classifica o tipo da glosa", async () => {
    const db = criarBancoMockTabelasECatalogo();
    const [diaria, prontuario] = await enriquecerGlosasConciliacaoComTabelasETipo(db, 10, [
      {
        id: 11,
        convenioId: 20,
        codigoItem: "101001", // Código próprio IPASGO (bate em codigoAlternativo da diária 60000635!)
        descricaoItem: "DIÁRIA DE ENFERMARIA",
        tipoItem: "DIA",
        dataExecucao: "2026-03-10",
        quantidade: 1,
        valorFaturado: 420,
        valorPago: 300,
        valorGlosa: 120,
        codigoGlosa: "1706",
        motivoGlosa: "Valor da diária divergente",
      },
      {
        id: 12,
        convenioId: 20,
        codigoItem: "99999999",
        descricaoItem: "TAXA DE OXIGENIOTERAPIA",
        tipoItem: "TAX",
        dataExecucao: "2026-03-10",
        quantidade: 1,
        valorFaturado: 150,
        valorPago: 0,
        valorGlosa: 150,
        codigoGlosa: "2201",
        motivoGlosa: "Ausência de evolução/checagem no prontuário",
      },
    ]);

    expect(diaria.valorContratadoTabela).toBe(420);
    expect(diaria.classificacaoContrato).toBe("glosa_indevida");
    expect(diaria.valorRecursoSugeridoContrato).toBe(120);
    expect(diaria.naturezaGlosa).toBe("via_expressa_tabela");

    expect(prontuario.naturezaGlosa).toBe("auditoria_prontuario");
    expect(prontuario.exigeProntuario).toBe(true);
    expect(prontuario.documentosSugeridos.length).toBeGreaterThan(0);
  });
});

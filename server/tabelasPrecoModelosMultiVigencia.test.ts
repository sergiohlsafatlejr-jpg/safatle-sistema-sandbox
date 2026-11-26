import * as XLSX from "xlsx";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it, vi } from "vitest";
import {
  gerarLinhasPlanilhaModeloPadrao,
  sugerirModeloImportadorPorConvenio,
  validarCompatibilidadeModeloLayout,
} from "../shared/modelosImportacaoTabela";
import { selecionarPrecosAplicaveis } from "./contratosPrecoAplicavel";
import { parsePlanilhaTabelaPrecoConvenio } from "./tabelasPrecoImportService";
import { analisarDeltaTabelaPreco } from "./tabelasPrecoDelta";

vi.mock("./recursoGlosaPermissions", () => ({
  exigirConvenioDoEstabelecimento: vi.fn(async () => undefined),
}));

import { publicarTabelaPreco220 } from "./publicarTabelaPreco220";

const dialect = new MySqlDialect();
const compile = (q: any) =>
  typeof q === "string" ? { sql: q, params: [] as any[] } : dialect.sqlToQuery(q);

function criarBufferWorkbook(
  abas: Array<{ nome: string; linhas: unknown[][] }>,
  bookType: "xlsx" | "xls" = "xlsx",
): Buffer {
  const wb = XLSX.utils.book_new();
  for (const aba of abas) {
    const ws = XLSX.utils.aoa_to_sheet(aba.linhas);
    XLSX.utils.book_append_sheet(wb, ws, aba.nome);
  }
  return XLSX.write(wb, { type: "buffer", bookType }) as Buffer;
}

function criarDbPublicacao(inicial: any[] = [], opts: { failAudit?: boolean } = {}) {
  let nextId = 1001;
  const db: any = {
    rows: structuredClone(inicial),
    audit: [] as any[],
    commits: 0,
    rollbacks: 0,
    writes: 0,
  };
  db.execute = async (q: any) => {
    const c = compile(q);
    const s = c.sql;
    const p = c.params;
    if (s.includes("SELECT id FROM convenios")) return [[{ id: 12 }]];
    if (s.includes("SELECT id, tipo")) {
      return [structuredClone(db.rows.filter((r: any) => r.ativo === "sim"))];
    }
    if (s.includes("SELECT * FROM tabelasPreco")) {
      const ids = p.slice(0, -2).map(Number);
      return [
        structuredClone(
          db.rows.filter((r: any) => ids.includes(Number(r.id)) && r.ativo === "nao"),
        ),
      ];
    }
    if (s.includes("SELECT id FROM tabelasPreco")) {
      const ids = p.slice(0, -2).map(Number);
      return [
        db.rows
          .filter((r: any) => ids.includes(Number(r.id)) && r.ativo === "sim")
          .map((r: any) => ({ id: r.id })),
      ];
    }
    if (s.includes("UPDATE tabelasPreco")) {
      db.writes += 1;
      const ids = p.slice(0, -2).map(Number);
      const ativar = s.includes("SET ativo = 'sim'");
      const matched = db.rows.filter(
        (r: any) => ids.includes(Number(r.id)) && r.ativo === (ativar ? "nao" : "sim"),
      );
      for (const r of matched) r.ativo = ativar ? "sim" : "nao";
      return [{ affectedRows: matched.length }];
    }
    if (s.includes("INSERT INTO auditLog")) {
      db.writes += 1;
      if (opts.failAudit) return [{ affectedRows: 0 }];
      db.audit.push(c);
      return [{ affectedRows: 1 }];
    }
    throw new Error(`SQL inesperado no mock: ${s}`);
  };
  db.insert = () => ({
    values: async (data: any) => {
      db.writes += 1;
      const id = nextId++;
      db.rows.push({
        ...data,
        id,
        procedimentoFonte: data.procedimentoFonte ?? null,
        codigoAlternativo: data.codigoAlternativo ?? null,
        tipoBeneficiario: data.tipoBeneficiario ?? null,
        porte: data.porte ?? null,
        numeroAuxiliares: data.numeroAuxiliares ?? null,
        valorPorteAnestesico: data.valorPorteAnestesico ?? null,
        unidade: data.unidade ?? null,
        observacao: data.observacao ?? null,
      });
      return [{ affectedRows: 1, insertId: id }];
    },
  });
  db.transaction = async (fn: any) => {
    const snap = structuredClone({ rows: db.rows, audit: db.audit });
    try {
      const out = await fn(db);
      db.commits += 1;
      return out;
    } catch (err) {
      db.rows = snap.rows;
      db.audit = snap.audit;
      db.rollbacks += 1;
      throw err;
    }
  };
  return db;
}

describe("Modelos de importadores por convênio + multi-vigência + atualização incremental mensal", () => {
  it("sugere corretamente o modelo pelo convênio e bloqueia mistura entre modelos", () => {
    expect(sugerirModeloImportadorPorConvenio({ nome: "Unimed Goiânia" })).toBe("unimed");
    expect(sugerirModeloImportadorPorConvenio({ nome: "Plano X", registroAns: "382876" })).toBe("unimed");
    expect(sugerirModeloImportadorPorConvenio({ nome: "IPASGO Saúde" })).toBe("ipasgo");
    expect(sugerirModeloImportadorPorConvenio({ nome: "Vivacom" })).toBe("vivacom");
    expect(sugerirModeloImportadorPorConvenio({ nome: "CASSI" })).toBe("padrao_safatle");

    expect(validarCompatibilidadeModeloLayout("vivacom", "vivacom_diarias_taxas").ok).toBe(true);
    expect(validarCompatibilidadeModeloLayout("ipasgo", "ipasgo_mat_med").ok).toBe(true);

    const erroVivacomNoIpasgo = validarCompatibilidadeModeloLayout("ipasgo", "vivacom_diarias_taxas");
    expect(erroVivacomNoIpasgo.ok).toBe(false);
    if (!erroVivacomNoIpasgo.ok) {
      expect(erroVivacomNoIpasgo.modeloSugerido).toBe("vivacom");
      expect(erroVivacomNoIpasgo.motivo).toContain("Modelo Vivacom");
    }

    const erroIpasgoNoPadrao = validarCompatibilidadeModeloLayout("padrao_safatle", "ipasgo_procedimentos_tge");
    expect(erroIpasgoNoPadrao.ok).toBe(false);

    expect(gerarLinhasPlanilhaModeloPadrao("diarias")[0]).toHaveProperty("vigencia_inicio");
  });

  it("rejeita arquivo Vivacom quando usuário seleciona Modelo IPASGO no parser", async () => {
    const bufVivacom = criarBufferWorkbook(
      [
        {
          nome: "Sheet0",
          linhas: [
            ["CODIGO_SERVICO", "DESCRICAO_DO_SERVICO", "DATA_VIGENCIA", "VALOR_UNITARIO"],
            ["60000376", "TAXA COMPACTA DE SALA DE CURATIVOS", "01/03/2024", "56,12"],
            ["60000554", "DIÁRIA DE APARTAMENTO SIMPLES", "01/01/2026", "443,72"],
          ],
        },
      ],
      "xls",
    );

    await expect(
      parsePlanilhaTabelaPrecoConvenio({
        buffer: bufVivacom,
        formatoArquivo: "excel",
        tipoSelecionado: "diarias",
        modeloImportador: "ipasgo",
        separarDiariasETaxas: true,
      }),
    ).rejects.toThrow("Modelo Vivacom");
  });

  it("Vivacom com múltiplas datas: detecta vigências, permite unificar ou publicar multi-vigência com confirmação explícita", async () => {
    const bufVivacom = criarBufferWorkbook(
      [
        {
          nome: "Sheet0",
          linhas: [
            ["CODIGO_SERVICO", "DESCRICAO_DO_SERVICO", "DATA_VIGENCIA", "VALOR_UNITARIO"],
            ["60000376", "TAXA COMPACTA DE SALA DE CURATIVOS", "01/03/2024", "56,12"],
            ["60000450", "TAXA COMPACTA DE SALA SESSAO DE INALACAO", "01/07/2025", "18,51"],
            ["60000554", "DIARIA DE APARTAMENTO SIMPLES", "01/01/2026", "443,72"],
          ],
        },
      ],
      "xls",
    );

    const parsed = await parsePlanilhaTabelaPrecoConvenio({
      buffer: bufVivacom,
      formatoArquivo: "excel",
      tipoSelecionado: "diarias",
      modeloImportador: "vivacom",
      separarDiariasETaxas: true,
      vigenciaPadrao: "2026-01-01",
    });

    expect(parsed.layoutDetectado).toBe("vivacom_diarias_taxas");
    expect(parsed.possuiMultiplasVigencias).toBe(true);
    expect(parsed.vigenciasDetectadas).toEqual([
      { data: "2024-03-01", quantidade: 1 },
      { data: "2025-07-01", quantidade: 1 },
      { data: "2026-01-01", quantidade: 1 },
    ]);
    expect(parsed.contagemPorTipo.diarias).toBe(1);
    expect(parsed.contagemPorTipo.taxas).toBe(2);

    const itensTabela = parsed.itens.map((item) => ({
      ...item,
      convenioId: 12,
      estabelecimentoId: 7,
    }));

    // 1. Sem opt-in multi-vigência continua bloqueando (PR220 intacto)
    const dbBloqueio = criarDbPublicacao();
    await expect(
      publicarTabelaPreco220(dbBloqueio, {
        convenioId: 12,
        estabelecimentoId: 7,
        userId: 99,
        substituir: false,
        itens: itensTabela,
      }),
    ).rejects.toThrow("Publicação exige vigência única explicitamente confirmada");
    expect(dbBloqueio.writes).toBe(0);

    // 2. Com lista confirmada incompleta/divergente bloqueia antes de gravar
    await expect(
      publicarTabelaPreco220(dbBloqueio, {
        convenioId: 12,
        estabelecimentoId: 7,
        userId: 99,
        substituir: false,
        itens: itensTabela,
        permitirMultiplasVigencias: true,
        vigenciasConfirmadas: ["2024-03-01", "2026-01-01"],
      }),
    ).rejects.toThrow("Vigências confirmadas divergem");
    expect(dbBloqueio.writes).toBe(0);

    // 3. Com confirmação exata das 3 datas publica atomicamente em 1 transação
    const dbOk = criarDbPublicacao();
    const pub = await publicarTabelaPreco220(dbOk, {
      convenioId: 12,
      estabelecimentoId: 7,
      userId: 99,
      substituir: false,
      itens: itensTabela,
      permitirMultiplasVigencias: true,
      vigenciasConfirmadas: ["2024-03-01", "2025-07-01", "2026-01-01"],
      modoIncremental: true,
    });
    expect(pub).toEqual({
      inseridos: 3,
      erros: 0,
      novos: 3,
      reajustes: 0,
      atualizadosMesmaVigencia: 0,
      ignoradosInalterados: 0,
      datasPublicadas: ["2024-03-01", "2025-07-01", "2026-01-01"],
    });
    expect(dbOk.commits).toBe(1);
    expect(dbOk.rows.every((r: any) => r.ativo === "sim")).toBe(true);

    // 4. Modo unificar sob Vigência Padrão sobrescreve todas as datas para 2026-01-01
    const unificado = await parsePlanilhaTabelaPrecoConvenio({
      buffer: bufVivacom,
      formatoArquivo: "excel",
      tipoSelecionado: "diarias",
      modeloImportador: "vivacom",
      separarDiariasETaxas: true,
      vigenciaPadrao: "2026-01-01",
      forcarVigenciaPadrao: true,
    });
    expect(unificado.possuiMultiplasVigencias).toBe(false);
    expect(unificado.vigenciasDetectadas).toEqual([{ data: "2026-01-01", quantidade: 3 }]);
  });

  it("IPASGO mensal incremental: ignora inalterados, publica novos/reajustes preservando histórico e protege contra retroatividade", async () => {
    const mes1 = criarBufferWorkbook([
      {
        nome: "MATMED",
        linhas: [
          [
            "CODIGO_TUSS",
            "CODIGO_PROPRIO",
            "DESCRICAO_TUSS",
            "UNIDADE_PGTO",
            "COBERTURA_PLANOS",
            "INICIO_VIGENCIA",
            "VALOR",
          ],
          ["900001", "1001", "ITEM A ESTAVEL", "AMP", "SIM", "01/01/2025", "100,00"],
          ["900002", "1002", "ITEM B REAJUSTAVEL", "UN", "SIM", "01/05/2026", "200,00"],
          ["900003", "1003", "ITEM C AUSENTE NO MES 2", "FR", "SIM", "01/10/2026", "300,00"],
        ],
      },
    ]);

    const parsedMes1 = await parsePlanilhaTabelaPrecoConvenio({
      buffer: mes1,
      formatoArquivo: "excel",
      tipoSelecionado: "mat_med",
      modeloImportador: "ipasgo",
    });

    const db = criarDbPublicacao();
    const res1 = await publicarTabelaPreco220(db, {
      convenioId: 12,
      estabelecimentoId: 7,
      userId: 42,
      substituir: false,
      itens: parsedMes1.itens.map((i) => ({ ...i, convenioId: 12, estabelecimentoId: 7 })),
      permitirMultiplasVigencias: true,
      vigenciasConfirmadas: parsedMes1.vigenciasDetectadas.map((v) => v.data),
      modoIncremental: true,
    });
    expect(res1.inseridos).toBe(3);
    expect(db.rows).toHaveLength(3);

    // Mês 2 (Novembro/2026): ITEM A inalterado, ITEM B reajustado para 225,00 em 01/11/2026,
    // ITEM D novo em 01/11/2026, e ITEM C ausente (NÃO deve ser desativado!)
    const mes2 = criarBufferWorkbook([
      {
        nome: "MATMED",
        linhas: [
          [
            "CODIGO_TUSS",
            "CODIGO_PROPRIO",
            "DESCRICAO_TUSS",
            "UNIDADE_PGTO",
            "COBERTURA_PLANOS",
            "INICIO_VIGENCIA",
            "VALOR",
          ],
          ["900001", "1001", "ITEM A ESTAVEL", "AMP", "SIM", "01/01/2025", "100,00"],
          ["900002", "1002", "ITEM B REAJUSTAVEL", "UN", "SIM", "01/11/2026", "225,00"],
          ["900004", "1004", "ITEM D NOVO", "UN", "SIM", "01/11/2026", "50,00"],
        ],
      },
    ]);

    const parsedMes2 = await parsePlanilhaTabelaPrecoConvenio({
      buffer: mes2,
      formatoArquivo: "excel",
      tipoSelecionado: "mat_med",
      modeloImportador: "ipasgo",
    });
    const itensMes2 = parsedMes2.itens.map((i) => ({ ...i, convenioId: 12, estabelecimentoId: 7 }));

    const res2 = await publicarTabelaPreco220(db, {
      convenioId: 12,
      estabelecimentoId: 7,
      userId: 42,
      substituir: false,
      itens: itensMes2,
      permitirMultiplasVigencias: true,
      vigenciasConfirmadas: parsedMes2.vigenciasDetectadas.map((v) => v.data),
      modoIncremental: true,
    });

    expect(res2).toEqual({
      inseridos: 2,
      erros: 0,
      novos: 1,
      reajustes: 1,
      atualizadosMesmaVigencia: 0,
      ignoradosInalterados: 1,
      datasPublicadas: ["2026-11-01"],
    });
    // Todos os 5 registros ativos (3 antigos preservados + 2 novos)
    expect(db.rows).toHaveLength(5);
    expect(db.rows.every((r: any) => r.ativo === "sim")).toBe(true);

    // Auditoria temporal: outubro usa R$ 200,00; novembro usa R$ 225,00; item C ausente segue ativo!
    const precoOutubro = selecionarPrecosAplicaveis(db.rows, {
      estabelecimentoId: 7,
      convenioId: 12,
      codigos: ["900002", "900003"],
      dataReferencia: "2026-10-15",
    });
    expect(precoOutubro.find((p) => p.codigo === "900002")?.valor).toBe("200.00");
    expect(precoOutubro.find((p) => p.codigo === "900003")?.valor).toBe("300.00");

    const precoNovembro = selecionarPrecosAplicaveis(db.rows, {
      estabelecimentoId: 7,
      convenioId: 12,
      codigos: ["900002", "900004"],
      dataReferencia: "2026-11-15",
    });
    expect(precoNovembro.find((p) => p.codigo === "900002")?.valor).toBe("225.00");
    expect(precoNovembro.find((p) => p.codigo === "900004")?.valor).toBe("50.00");

    // Reenvio idêntico do Mês 2 => 0 writes, 3 inalterados ignorados
    const writesAntes = db.writes;
    const resReenvio = await publicarTabelaPreco220(db, {
      convenioId: 12,
      estabelecimentoId: 7,
      userId: 42,
      substituir: false,
      itens: itensMes2,
      permitirMultiplasVigencias: true,
      vigenciasConfirmadas: parsedMes2.vigenciasDetectadas.map((v) => v.data),
      modoIncremental: true,
    });
    expect(resReenvio.inseridos).toBe(0);
    expect(resReenvio.ignoradosInalterados).toBe(3);
    expect(db.writes).toBe(writesAntes);

    // Tentativa retroativa: tentar inserir ITEM B com vigência 2026-08-01 (< 2026-11-01 ativo) => BLOQUEIA!
    const retroativo = [
      {
        ...itensMes2[1],
        vigenciaInicio: new Date("2026-08-01T00:00:00Z"),
        valor: "210.00",
      },
    ];
    await expect(
      publicarTabelaPreco220(db, {
        convenioId: 12,
        estabelecimentoId: 7,
        userId: 42,
        substituir: true,
        itens: retroativo,
        modoIncremental: true,
      }),
    ).rejects.toThrow("Publicação retroativa bloqueada");
    expect(db.writes).toBe(writesAntes);
  });

  it("correção de valor na mesma vigência exige substituir=true e desativa apenas o item divergente", async () => {
    const inicial = [
      {
        id: 1,
        convenioId: 12,
        estabelecimentoId: 7,
        tipo: "diarias",
        procedimentoFonte: null,
        codigo: "60000554",
        codigoAlternativo: null,
        nome: "DIARIA APT",
        valor: "443.72",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        ativo: "sim",
      },
      {
        id: 2,
        convenioId: 12,
        estabelecimentoId: 7,
        tipo: "diarias",
        procedimentoFonte: null,
        codigo: "60000999",
        codigoAlternativo: null,
        nome: "OUTRA DIARIA MESMA DATA",
        valor: "800.00",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        ativo: "sim",
      },
    ];

    const novoItem: any = {
      convenioId: 12,
      estabelecimentoId: 7,
      tipo: "diarias",
      procedimentoFonte: null,
      codigo: "60000554",
      codigoAlternativo: null,
      nome: "DIARIA APT",
      valor: "460.00",
      vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
      porte: null,
      numeroAuxiliares: null,
      tipoBeneficiario: null,
      valorPorteAnestesico: null,
      unidade: "DIA",
      observacao: null,
    };

    const delta = analisarDeltaTabelaPreco([novoItem], inicial, {
      modoIncremental: true,
      atualizarDivergentesMesmaVigencia: false,
    });
    expect(delta.divergentesMesmaVigencia).toHaveLength(1);
    expect(delta.divergentesMesmaVigencia[0].detalhe.valorAtual).toBe("443.72");
    expect(delta.divergentesMesmaVigencia[0].detalhe.valorNovo).toBe("460.00");

    const db = criarDbPublicacao(inicial);
    await expect(
      publicarTabelaPreco220(db, {
        convenioId: 12,
        estabelecimentoId: 7,
        userId: 42,
        substituir: false,
        itens: [novoItem],
        modoIncremental: true,
      }),
    ).rejects.toThrow("Preço/alias já existe nessa vigência");
    expect(db.writes).toBe(0);

    const ok = await publicarTabelaPreco220(db, {
      convenioId: 12,
      estabelecimentoId: 7,
      userId: 42,
      substituir: true,
      itens: [novoItem],
      modoIncremental: true,
    });
    expect(ok.atualizadosMesmaVigencia).toBe(1);
    // Item 1 desativado, item 2 (outro código na mesma data!) preservado ativo, item novo ativo!
    expect(db.rows.find((r: any) => r.id === 1).ativo).toBe("nao");
    expect(db.rows.find((r: any) => r.id === 2).ativo).toBe("sim");
    expect(db.rows.find((r: any) => r.id >= 1001).ativo).toBe("sim");
  });

  it("falha na auditoria faz rollback integral sem corromper registros ativos", async () => {
    const inicial = [
      {
        id: 1,
        convenioId: 12,
        estabelecimentoId: 7,
        tipo: "diarias",
        procedimentoFonte: null,
        codigo: "60000554",
        codigoAlternativo: null,
        nome: "DIARIA APT",
        valor: "443.72",
        vigenciaInicio: new Date("2026-01-01T00:00:00Z"),
        ativo: "sim",
      },
    ];
    const db = criarDbPublicacao(inicial, { failAudit: true });
    await expect(
      publicarTabelaPreco220(db, {
        convenioId: 12,
        estabelecimentoId: 7,
        userId: 42,
        substituir: true,
        itens: [
          {
            ...inicial[0],
            id: undefined,
            valor: "499.00",
          } as any,
        ],
        modoIncremental: true,
      }),
    ).rejects.toThrow();
    expect(db.commits).toBe(0);
    expect(db.rollbacks).toBe(1);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].ativo).toBe("sim");
    expect(db.rows[0].valor).toBe("443.72");
  });
});

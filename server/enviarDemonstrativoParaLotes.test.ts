import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { TrpcContext } from "./_core/context";

const permMocks = vi.hoisted(() => ({
  exigirAcessoEstabelecimento: vi.fn(),
  exigirConvenioDoEstabelecimento: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  getDb: vi.fn(),
}));

vi.mock("./recursoGlosaPermissions", () => ({
  exigirAcessoEstabelecimento: permMocks.exigirAcessoEstabelecimento,
  exigirConvenioDoEstabelecimento: permMocks.exigirConvenioDoEstabelecimento,
}));

vi.mock("./db", async (orig) => {
  const actual = await orig<typeof import("./db")>();
  return {
    ...actual,
    getDb: permMocks.getDb,
    verificarPermissaoEstabelecimento: permMocks.verificarPermissaoEstabelecimento,
  };
});

import {
  enviarDemonstrativoParaLotes,
  MAX_ENVIAR_LOTES_ITENS,
} from "./enviarDemonstrativoParaLotes";
import { recursarItensMarcadosDemonstrativo } from "./recursarItensMarcadosDemonstrativo";
import { replicarJustificativaItensMarcadosDemonstrativo } from "./replicarJustificativaItensMarcadosDemonstrativo";
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";

const dialect = new MySqlDialect();

type DemoRow = Record<string, any>;
type RgRow = Record<string, any>;
type LoteRow = { id: number; estabelecimentoId: number; convenioId: number };

function baseDemo(id: number, extra: DemoRow = {}): DemoRow {
  return {
    id,
    estabelecimentoId: 7,
    convenio_id: 8,
    numero_guia: "24871831",
    codigo_item: "10101012",
    nome_beneficiario: "PACIENTE TESTE",
    data_pagamento: "2026-10-30",
    valor_glosa: "100.00",
    valor_recurso: null,
    glosa_aceita: 0,
    classificacao_glosa: "recursar",
    classificacao_motivo: null,
    justificativa_recurso: "Justificativa técnica salva",
    recurso_status: "sem_recurso",
    recurso_id: null,
    glosaAcatadaSituacao: "sem_comprovacao",
    glosaAcatadaValor: "0.00",
    glosaAcatadaFonte: null,
    glosaAcatadaDataTextual: null,
    glosaAcatadaManualValor: "0.00",
    ...extra,
  };
}

function criarBancoFake(opts: {
  demos: DemoRow[];
  recursosGlosa?: RgRow[];
  lotes?: LoteRow[];
  failDemoUpdate?: boolean;
  failRgCancel?: boolean;
  fakeRgCancelAffectedWithoutPersist?: boolean;
  injectSiblingAfterRgCancel?: { recursoId: number; siblingDemo: DemoRow };
  commitAckLost?: boolean;
}) {
  const demos = opts.demos.map(r => ({ ...r }));
  const rgs = (opts.recursosGlosa ?? []).map(r => ({ ...r }));
  const lotes = (opts.lotes ?? []).map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let commits = 0;
  let rollbacks = 0;
  let siblingInjected = false;

  const tx = {
    execute: vi.fn(async (q: any) => {
      const compiled = dialect.sqlToQuery(q);
      queries.push(compiled);
      const s = compiled.sql;

      if (s.includes("FROM demonstrativo d INNER JOIN convenios c")) {
        const estabMatch = s.match(/d\.estabelecimentoId\s*=\s*(\d+)/);
        const estabFiltro = estabMatch ? Number(estabMatch[1]) : null;
        const rows = estabFiltro === null
          ? demos
          : demos.filter(r => Number(r.estabelecimentoId) === estabFiltro);
        return [rows.map(r => ({ ...r }))];
      }

      if (s.includes("SELECT d.*,") && s.includes("FROM demonstrativo d")) {
        const id = Number(compiled.params[compiled.params.length - 2]);
        const row = demos.find(r => Number(r.id) === id);
        return [row ? [{ ...row }] : []];
      }

      if (s.includes("SELECT id FROM lotesRecurso")) {
        const [recId, estabId, convId] = compiled.params.map(Number);
        const found = lotes.filter(
          l => l.id === recId && l.estabelecimentoId === estabId && l.convenioId === convId,
        );
        return [found];
      }

      if (s.includes("SELECT id FROM demonstrativo") && s.includes("WHERE recurso_id =")) {
        const [recId, selfId] = compiled.params.map(Number);
        const found = demos
          .filter(r => r.recurso_id !== null && Number(r.recurso_id) === recId && Number(r.id) !== selfId)
          .slice(0, 1)
          .map(r => ({ id: r.id }));
        return [found];
      }

      if (s.includes("FROM recursosGlosa") && s.includes("SELECT id, estabelecimentoId")) {
        const [recId, estabId, convId, guia, codigo] = compiled.params;
        const found = rgs.filter(
          rg =>
            Number(rg.id) === Number(recId) &&
            Number(rg.estabelecimentoId) === Number(estabId) &&
            Number(rg.convenioId) === Number(convId) &&
            rg.guiaNumero === guia &&
            rg.codigoProcedimento === codigo,
        );
        return [found.map(r => ({ ...r }))];
      }

      if (s.trim().startsWith("UPDATE recursosGlosa")) {
        if (opts.failRgCancel) return [{ affectedRows: 0 }];
        const [rgId] = compiled.params.map(Number);
        const rg = rgs.find(r => Number(r.id) === rgId);
        if (!rg) return [{ affectedRows: 0 }];
        if (!opts.fakeRgCancelAffectedWithoutPersist) {
          rg.status = "cancelado";
        }
        if (
          opts.injectSiblingAfterRgCancel &&
          !siblingInjected &&
          Number(rg.id) === opts.injectSiblingAfterRgCancel.recursoId
        ) {
          siblingInjected = true;
          demos.push({ ...opts.injectSiblingAfterRgCancel.siblingDemo });
        }
        return [{ affectedRows: 1 }];
      }

      if (s.trim().startsWith("UPDATE demonstrativo d")) {
        if (opts.failDemoUpdate) return [{ affectedRows: 0 }];
        const isLiberacaoLegado = s.includes("SET d.recurso_id = NULL");
        const valorFinal = String(compiled.params[0]);
        const target = demos.find(r =>
          compiled.params.some(p => Number(p) === Number(r.id)) &&
          (isLiberacaoLegado ? r.recurso_id !== null : r.recurso_id === null),
        );
        if (!target) return [{ affectedRows: 0 }];
        if (isLiberacaoLegado) target.recurso_id = null;
        target.recurso_status = "recurso_criado";
        target.valor_recurso = valorFinal;
        return [{ affectedRows: 1 }];
      }

      throw new Error(`Query inesperada no fake: ${s}`);
    }),
  };

  const db = {
    transaction: async (fn: (t: any) => Promise<any>) => {
      const snapDemos = demos.map(r => ({ ...r }));
      const snapRgs = rgs.map(r => ({ ...r }));
      try {
        const res = await fn(tx);
        commits++;
        if (opts.commitAckLost) {
          throw new Error("ECONNRESET after COMMIT");
        }
        return res;
      } catch (err) {
        if (!opts.commitAckLost) {
          demos.splice(0, demos.length, ...snapDemos);
          rgs.splice(0, rgs.length, ...snapRgs);
          rollbacks++;
        }
        throw err;
      }
    },
  };

  return {
    db: db as any,
    demos,
    rgs,
    queries,
    stats: () => ({ commits, rollbacks }),
  };
}

describe("enviarDemonstrativoParaLotes", () => {
  it("promove itens com decisão explícita recursar/auto_recursar, libera stub legado e contabiliza já prontos", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        // 1) Item triado com decisão explícita recursar e valor_recurso NULL (usa valor_glosa)
        baseDemo(101, { valor_glosa: "307.00", valor_recurso: null, classificacao_glosa: "recursar" }),
        // 2) Item vindo de Importar decisões (Excel): auto_recursar, justificativa_recurso NULL, classificacao_motivo preenchido
        baseDemo(102, {
          valor_glosa: "65.00",
          valor_recurso: "65.00",
          justificativa_recurso: null,
          classificacao_motivo: "Cobrança conforme contrato vigente",
          classificacao_glosa: "auto_recursar",
        }),
        // 3) Item preso por stub legado recursosGlosa nunca enviado
        baseDemo(103, {
          valor_glosa: "1000.50",
          valor_recurso: "1000.50",
          recurso_status: "recurso_criado",
          recurso_id: 9001,
        }),
        // 4) Item já pronto em 3. Lotes XML / Excel (recurso_criado + recurso_id NULL)
        baseDemo(104, {
          valor_glosa: "198.65",
          valor_recurso: "198.65",
          recurso_status: "recurso_criado",
          recurso_id: null,
        }),
      ],
      recursosGlosa: [
        {
          id: 9001,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
      ],
    });

    const res = await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      datasPagto: ["2026-10-30"],
      recebimentoIds: [101, 102, 103, 104],
      userId: 1,
    });

    expect(res).toEqual({
      success: true,
      promovidos: 2,
      liberadosLegado: 1,
      jaProntos: 1,
      totalElegiveisLote: 4,
      valorTotalLote: 1571.15,
      convenioIds: [8],
      datasPagamento: ["2026-10-30"],
      ignorados: {
        foraDoRecorte: 0,
        aceitos: 0,
        semDecisaoRecursar: 0,
        semJustificativa: 0,
        jaEmLoteOuEnviado: 0,
        pagosOuConflito: 0,
      },
    });
    expect(fake.stats()).toEqual({ commits: 1, rollbacks: 0 });
    expect(fake.demos[0]).toMatchObject({
      recurso_status: "recurso_criado",
      recurso_id: null,
      classificacao_glosa: "recursar",
      valor_recurso: "307.00",
    });
    // PR #194 R1: justificativa_recurso NULL preservada e auto_recursar mantida intacta
    expect(fake.demos[1]).toMatchObject({
      recurso_status: "recurso_criado",
      recurso_id: null,
      classificacao_glosa: "auto_recursar",
      justificativa_recurso: null,
      classificacao_motivo: "Cobrança conforme contrato vigente",
    });
    expect(fake.demos[2]).toMatchObject({
      recurso_status: "recurso_criado",
      recurso_id: null,
    });
    expect(fake.rgs[0].status).toBe("cancelado");
    // P2·4: nunca executa COUNT(*) global em demonstrativo; usa LIMIT 1 FOR UPDATE
    expect(fake.queries.some(q => q.sql.includes("SELECT COUNT(*)"))).toBe(false);
    expect(
      fake.queries.some(q => q.sql.includes("SELECT id FROM demonstrativo") && q.sql.includes("LIMIT 1 FOR UPDATE")),
    ).toBe(true);
  });

  it("P1·1: NUNCA promove classificação pendente ou NULL por motivo textual de triagem e restringe SQL de recorte", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        baseDemo(1101, {
          classificacao_glosa: "pendente",
          justificativa_recurso: null,
          classificacao_motivo: "Pendente de auditoria humana",
          recurso_status: "sem_recurso",
        }),
        baseDemo(1102, {
          classificacao_glosa: null,
          justificativa_recurso: "Texto qualquer sem decisão",
          recurso_status: "sem_recurso",
        }),
      ],
    });

    const res = await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [1101, 1102],
      userId: 1,
    });

    expect(res.promovidos).toBe(0);
    expect(res.totalElegiveisLote).toBe(0);
    expect(res.valorTotalLote).toBe(0);
    expect(res.ignorados.semDecisaoRecursar).toBe(2);
    expect(fake.demos[0].classificacao_glosa).toBe("pendente");
    expect(fake.demos[0].recurso_status).toBe("sem_recurso");
    expect(fake.demos[1].classificacao_glosa).toBeNull();
    expect(fake.demos[1].recurso_status).toBe("sem_recurso");
    expect(fake.queries.some(q => q.sql.trim().startsWith("UPDATE demonstrativo"))).toBe(false);

    // Recorte sem recebimentoIds já restringe SQL a IN ('recursar', 'auto_recursar')
    const fakeRecorte = criarBancoFake({ demos: [] });
    await enviarDemonstrativoParaLotes(fakeRecorte.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      userId: 1,
    });
    const selectInicial = fakeRecorte.queries[0]?.sql ?? "";
    expect(selectInicial).toContain("d.classificacao_glosa IN ('recursar', 'auto_recursar')");
  });

  it("P1·2: preserva zero explícito 0.00 alinhado ao COALESCE consumidor e rejeita valor_recurso inválido (-1/abc/100.123)", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        // 1) jaProntos com glosa 100 e valor_recurso = 0.00 explícito -> consumidor COALESCE(0.00, 100.00) lê 0.00!
        baseDemo(1201, {
          valor_glosa: "100.00",
          valor_recurso: "0.00",
          recurso_status: "recurso_criado",
          recurso_id: null,
        }),
        // 2) jaProntos com glosa 100 e valor_recurso = NULL -> consumidor COALESCE(NULL, 100.00) lê 100.00
        baseDemo(1202, {
          valor_glosa: "100.00",
          valor_recurso: null,
          recurso_status: "recurso_criado",
          recurso_id: null,
        }),
        // 3) sem_recurso com valor_recurso = -1 (inválido) -> falha fechado, NUNCA vira 100.00
        baseDemo(1203, {
          valor_glosa: "100.00",
          valor_recurso: "-1",
          recurso_status: "sem_recurso",
        }),
        // 4) sem_recurso com valor_recurso = "abc" (inválido) -> falha fechado
        baseDemo(1204, {
          valor_glosa: "100.00",
          valor_recurso: "abc",
          recurso_status: "sem_recurso",
        }),
        // 5) sem_recurso com valor_recurso = "100.123" (escala > 2, inválido) -> falha fechado
        baseDemo(1205, {
          valor_glosa: "100.00",
          valor_recurso: "100.123",
          recurso_status: "sem_recurso",
        }),
        // 6) sem_recurso com valor_recurso = "0.00" explícito -> persiste 0.00 e soma 0.00 (sem inflar para 100)
        baseDemo(1206, {
          valor_glosa: "100.00",
          valor_recurso: "0.00",
          recurso_status: "sem_recurso",
        }),
      ],
    });

    const res = await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [1201, 1202, 1203, 1204, 1205, 1206],
      userId: 1,
    });

    expect(res.jaProntos).toBe(2);
    expect(res.promovidos).toBe(1);
    expect(res.totalElegiveisLote).toBe(3);
    // 1201 (0.00) + 1202 (100.00) + 1206 (0.00) === 100.00 exato!
    expect(res.valorTotalLote).toBe(100);
    expect(res.ignorados.pagosOuConflito).toBe(3);

    // Itens inválidos intocados
    expect(fake.demos[2].recurso_status).toBe("sem_recurso");
    expect(fake.demos[2].valor_recurso).toBe("-1");
    expect(fake.demos[3].recurso_status).toBe("sem_recurso");
    expect(fake.demos[4].recurso_status).toBe("sem_recurso");
    // Zero explícito preservado na persistência
    expect(fake.demos[5].recurso_status).toBe("recurso_criado");
    expect(fake.demos[5].valor_recurso).toBe("0.00");
  });

  it("P2·5: falha fechado com rollback se UPDATE recursosGlosa fingir affectedRows=1 sem persistir cancelado", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [baseDemo(1301, { recurso_status: "recurso_criado", recurso_id: 9020 })],
      recursosGlosa: [
        {
          id: 9020,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
      ],
      fakeRgCancelAffectedWithoutPersist: true,
    });

    await expect(
      enviarDemonstrativoParaLotes(fake.db, {
        estabelecimentoId: 7,
        convenioId: 8,
        recebimentoIds: [1301],
        userId: 1,
      }),
    ).rejects.toThrow(/cancelamento do registro legado falhou/i);

    expect(fake.stats()).toEqual({ commits: 0, rollbacks: 1 });
    expect(fake.demos[0].recurso_id).toBe(9020);
  });

  it("P2·5: detecta interleaving concorrente que cria segunda referência após cancelamento do stub e executa rollback", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [baseDemo(1401, { recurso_status: "recurso_criado", recurso_id: 9030 })],
      recursosGlosa: [
        {
          id: 9030,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
      ],
      injectSiblingAfterRgCancel: {
        recursoId: 9030,
        siblingDemo: baseDemo(1402, { estabelecimentoId: 99, recurso_id: 9030 }),
      },
    });

    await expect(
      enviarDemonstrativoParaLotes(fake.db, {
        estabelecimentoId: 7,
        convenioId: 8,
        recebimentoIds: [1401],
        userId: 1,
      }),
    ).rejects.toThrow(/Conflito concorrente no vínculo do registro legado/i);

    expect(fake.stats()).toEqual({ commits: 0, rollbacks: 1 });
    expect(fake.rgs[0].status).toBe("pendente_envio");
    expect(fake.demos[0].recurso_id).toBe(9030);
  });

  it("P2·4: testemunha cross-tenant em demonstrativo bloqueia destravamento do stub legado", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        baseDemo(1501, { recurso_status: "recurso_criado", recurso_id: 9040 }),
        // Outro registro em outro hospital apontando para o mesmo recurso_id
        baseDemo(1502, { estabelecimentoId: 99, recurso_status: "recurso_criado", recurso_id: 9040 }),
      ],
      recursosGlosa: [
        {
          id: 9040,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
      ],
    });

    const res = await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [1501],
      userId: 1,
    });

    expect(res.liberadosLegado).toBe(0);
    expect(res.ignorados.jaEmLoteOuEnviado).toBe(1);
    expect(fake.rgs[0].status).toBe("pendente_envio");
    expect(fake.demos[0].recurso_id).toBe(9040);
  });

  it("nunca toca itens em lotesRecurso real, aceitos, pagos, sem defesa ou com defesa apagada manualmente ('')", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        baseDemo(201, { recurso_status: "recurso_criado", recurso_id: 55 }),
        baseDemo(202, { glosa_aceita: 1, classificacao_glosa: "aceitar" }),
        baseDemo(203, { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "100.00" }),
        // Defesa apagada manualmente ('') com classificacao_motivo preenchido (PR #194 R1)
        baseDemo(204, { justificativa_recurso: "", classificacao_motivo: "Orientação antiga" }),
        baseDemo(205, { recurso_status: "recurso_criado", recurso_id: 9002 }),
        baseDemo(206, { recurso_status: "recurso_enviado", recurso_id: null }),
      ],
      lotes: [{ id: 55, estabelecimentoId: 7, convenioId: 8 }],
      recursosGlosa: [
        {
          id: 55,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
        {
          id: 9002,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "enviado",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: new Date(),
          protocoloRecurso: "PROT-1",
        },
      ],
    });

    const res = await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [201, 202, 203, 204, 205, 206, 999],
      userId: 1,
    });

    expect(res.totalElegiveisLote).toBe(0);
    expect(res.ignorados).toEqual({
      foraDoRecorte: 1,
      aceitos: 1,
      semDecisaoRecursar: 0,
      semJustificativa: 1,
      jaEmLoteOuEnviado: 3,
      pagosOuConflito: 1,
    });
    expect(fake.demos[0].recurso_id).toBe(55);
    expect(fake.rgs[0].status).toBe("pendente_envio");
    expect(fake.rgs[1].status).toBe("enviado");
  });

  it("falha fechado com rollback se a confirmação de escrita ou cancelamento do stub falhar", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [baseDemo(301, { recurso_status: "recurso_criado", recurso_id: 9010 })],
      recursosGlosa: [
        {
          id: 9010,
          estabelecimentoId: 7,
          convenioId: 8,
          guiaNumero: "24871831",
          codigoProcedimento: "10101012",
          loteId: null,
          status: "pendente_envio",
          valorRecebido: null,
          valorRecuperado: null,
          dataEnvioRecurso: null,
          protocoloRecurso: null,
        },
      ],
      failDemoUpdate: true,
    });

    await expect(
      enviarDemonstrativoParaLotes(fake.db, {
        estabelecimentoId: 7,
        convenioId: 8,
        recebimentoIds: [301],
        userId: 1,
      }),
    ).rejects.toThrow(/não confirmada/i);

    expect(fake.stats()).toEqual({ commits: 0, rollbacks: 1 });
    expect(fake.rgs[0].status).toBe("pendente_envio");
    expect(fake.demos[0].recurso_id).toBe(9010);
  });

  it("bloqueia recorte acima do limite operacional de 500 itens sem truncamento silencioso", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const muitos = Array.from({ length: MAX_ENVIAR_LOTES_ITENS + 1 }, (_, i) => baseDemo(1000 + i));
    const fake = criarBancoFake({ demos: muitos });

    await expect(
      enviarDemonstrativoParaLotes(fake.db, {
        estabelecimentoId: 7,
        convenioId: 8,
        userId: 1,
      }),
    ).rejects.toThrow(/mais de 500 itens/i);
    expect(fake.stats()).toEqual({ commits: 0, rollbacks: 1 });
  });

  it("P2·6: router informa explicitamente resultado incerto quando ACK falha após COMMIT aplicado", async () => {
    vi.clearAllMocks();
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);
    permMocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [baseDemo(1601, { valor_glosa: "100.00", valor_recurso: null })],
      commitAckLost: true,
    });
    permMocks.getDb.mockResolvedValue(fake.db);

    const ctx = { user: { id: 1, role: "user", name: "Teste" }, req: {}, res: {} } as TrpcContext;
    const caller = faturamentoUnificadoRouter.createCaller(ctx);

    await expect(
      caller.enviarDemonstrativoParaLotes({
        estabelecimentoId: 7,
        convenioId: 8,
        recebimentoIds: [1601],
      }),
    ).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
      message: expect.stringMatching(/resultado pode ser incerto.*releitura independente.*Não houve repetição automática/i),
    });
    expect(fake.stats()).toEqual({ commits: 1, rollbacks: 0 });
    expect(fake.demos[0].recurso_status).toBe("recurso_criado");
  });

  it("router valida permissão de edição e rejeita entrada inválida antes de acessar o banco", async () => {
    vi.clearAllMocks();
    permMocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    const ctx = { user: { id: 1, role: "user", name: "Teste" }, req: {}, res: {} } as TrpcContext;
    const caller = faturamentoUnificadoRouter.createCaller(ctx);

    await expect(
      caller.enviarDemonstrativoParaLotes({ estabelecimentoId: 0 } as any),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(permMocks.getDb).not.toHaveBeenCalled();

    permMocks.exigirConvenioDoEstabelecimento.mockRejectedValueOnce(
      Object.assign(new Error("forbidden"), { code: "FORBIDDEN" }),
    );
    await expect(
      caller.enviarDemonstrativoParaLotes({ estabelecimentoId: 7, convenioId: 99 }),
    ).rejects.toThrow();
    expect(permMocks.exigirConvenioDoEstabelecimento).toHaveBeenCalledWith(1, 99, 7, "editar");
    expect(permMocks.getDb).not.toHaveBeenCalled();
  });

  it("escopa a subquery go_ac por hospital e PK (dn.id IN) evitando full-table scan em demonstrativo", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({ demos: [baseDemo(777)] });
    await enviarDemonstrativoParaLotes(fake.db, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [777],
      userId: 1,
    });

    const consultasProva = fake.queries.filter(q => q.sql.includes("go_ac"));
    expect(consultasProva.length).toBeGreaterThanOrEqual(2);
    for (const q of consultasProva) {
      expect(q.sql).toContain("dn.estabelecimentoId = 7 AND dn.id IN (777)");
    }
  });

  it("recursar e replicar também escopam go_ac por hospital e PK (sem full-table scan)", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const queriesRec: Array<{ sql: string; params: unknown[] }> = [];
    const rowRec = baseDemo(801, { classificacao_glosa: "pendente", valor_recurso: "0.00" });
    const dbRec = {
      transaction: async (fn: any) =>
        fn({
          execute: async (q: any) => {
            const c = dialect.sqlToQuery(q);
            queriesRec.push(c);
            if (c.sql.includes("INNER JOIN convenios")) return [[{ ...rowRec }]];
            if (c.sql.includes("UPDATE demonstrativo")) {
              rowRec.classificacao_glosa = "recursar";
              rowRec.valor_recurso = "100.00";
              return [{ affectedRows: 1 }];
            }
            return [[{ ...rowRec }]];
          },
        }),
    };
    const resRec = await recursarItensMarcadosDemonstrativo(dbRec as any, {
      estabelecimentoId: 7,
      convenioId: 8,
      recebimentoIds: [801],
      userId: 1,
    });
    expect(resRec.aplicados).toBe(1);
    const provasRec = queriesRec.filter(q => q.sql.includes("go_ac"));
    expect(provasRec.length).toBeGreaterThanOrEqual(2);
    for (const q of provasRec) {
      expect(q.sql).toContain("dn.estabelecimentoId = 7 AND dn.id IN (801)");
    }

    const queriesRep: Array<{ sql: string; params: unknown[] }> = [];
    const fonte = baseDemo(802, {
      origem_tipo: "xml",
      justificativa_recurso: "Justificativa fonte salva",
    });
    const dest = baseDemo(803, {
      origem_tipo: "xml",
      justificativa_recurso: null,
      classificacao_glosa: "pendente",
    });
    const rowsRep = [fonte, dest];
    const dbRep = {
      transaction: async (fn: any) =>
        fn({
          execute: async (q: any) => {
            const c = dialect.sqlToQuery(q);
            queriesRep.push(c);
            if (c.sql.includes("INNER JOIN convenios")) return [rowsRep.map(r => ({ ...r }))];
            if (c.sql.includes("UPDATE demonstrativo")) {
              dest.justificativa_recurso = String(c.params[0]);
              return [{ affectedRows: 1 }];
            }
            const idMatch = Number(c.params[c.params.length - 2]);
            const found = rowsRep.find(r => r.id === idMatch);
            return [found ? [{ ...found }] : []];
          },
        }),
    };
    const resRep = await replicarJustificativaItensMarcadosDemonstrativo(dbRep as any, {
      estabelecimentoId: 7,
      convenioId: 8,
      fonteRecebimentoId: 802,
      justificativaEsperada: "Justificativa fonte salva",
      recebimentoIds: [803],
      sobrescreverExistentes: false,
      userId: 1,
    });
    expect(resRep.aplicados).toBe(1);
    const provasRep = queriesRep.filter(q => q.sql.includes("go_ac"));
    expect(provasRep.length).toBeGreaterThanOrEqual(2);
    for (const q of provasRep) {
      expect(q.sql).toContain("dn.estabelecimentoId = 7 AND dn.id IN (803)");
    }
  });
});

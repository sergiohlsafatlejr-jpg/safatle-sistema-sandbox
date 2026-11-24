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
    valor_recurso: "0.00",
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
}) {
  const demos = opts.demos.map(r => ({ ...r }));
  const rgs = (opts.recursosGlosa ?? []).map(r => ({ ...r }));
  const lotes = (opts.lotes ?? []).map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let commits = 0;
  let rollbacks = 0;

  const tx = {
    execute: vi.fn(async (q: any) => {
      const compiled = dialect.sqlToQuery(q);
      queries.push(compiled);
      const s = compiled.sql;

      if (s.includes("FROM demonstrativo d INNER JOIN convenios c")) {
        return [demos.map(r => ({ ...r }))];
      }

      if (s.includes("SELECT d.*,") && s.includes("FROM demonstrativo d")) {
        // Releitura por ID (últimos 2 parâmetros antes do FOR UPDATE são d.id e d.convenio_id)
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

      if (s.includes("SELECT COUNT(*) AS cnt FROM demonstrativo")) {
        const [recId, selfId] = compiled.params.map(Number);
        const cnt = demos.filter(r => Number(r.recurso_id) === recId && Number(r.id) !== selfId).length;
        return [[{ cnt }]];
      }

      if (s.includes("FROM recursosGlosa") && s.includes("SELECT id, loteId")) {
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
        rg.status = "cancelado";
        return [{ affectedRows: 1 }];
      }

      if (s.trim().startsWith("UPDATE demonstrativo d")) {
        if (opts.failDemoUpdate) return [{ affectedRows: 0 }];
        const isLiberacaoLegado = s.includes("SET d.recurso_id = NULL");
        const proximaClassif = String(compiled.params[0]);
        const valorFinal = String(compiled.params[1]);
        // localizar id pelo match do parâmetro (sempre está na lista e é o único id do registro)
        const target = demos.find(r =>
          compiled.params.some(p => Number(p) === Number(r.id)) &&
          (isLiberacaoLegado ? r.recurso_id !== null : r.recurso_id === null),
        );
        if (!target) return [{ affectedRows: 0 }];
        if (isLiberacaoLegado) target.recurso_id = null;
        target.recurso_status = "recurso_criado";
        target.classificacao_glosa = proximaClassif;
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
        return res;
      } catch (err) {
        demos.splice(0, demos.length, ...snapDemos);
        rgs.splice(0, rgs.length, ...snapRgs);
        rollbacks++;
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
  it("promove sem_recurso (Replicar/Importar), libera stub legado recursosGlosa e contabiliza já prontos", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        // 1) Item triado com justificativa via Replicar (sem_recurso)
        baseDemo(101, { valor_glosa: "307.00", valor_recurso: "0.00", classificacao_glosa: "pendente" }),
        // 2) Item vindo de Importar decisões (Excel): justificativa_recurso NULL, classificacao_motivo preenchido
        baseDemo(102, {
          valor_glosa: "65.00",
          valor_recurso: "65.00",
          justificativa_recurso: null,
          classificacao_motivo: "Cobrança conforme contrato vigente",
          classificacao_glosa: "recursar",
        }),
        // 3) Item preso por stub legado recursosGlosa criado por verificarGuiaFinalizadaECriarRecursos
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
    // PR #194 R1: justificativa_recurso NULL preservada (não copiada à força)
    expect(fake.demos[1]).toMatchObject({
      recurso_status: "recurso_criado",
      recurso_id: null,
      justificativa_recurso: null,
      classificacao_motivo: "Cobrança conforme contrato vigente",
    });
    // Stub legado cancelado e demonstrativo destravado para Lotes
    expect(fake.demos[2]).toMatchObject({
      recurso_status: "recurso_criado",
      recurso_id: null,
    });
    expect(fake.rgs[0].status).toBe("cancelado");
  });

  it("nunca toca itens em lotesRecurso real, aceitos, pagos, sem defesa ou com defesa apagada manualmente ('')", async () => {
    permMocks.exigirAcessoEstabelecimento.mockResolvedValue(true);
    permMocks.exigirConvenioDoEstabelecimento.mockResolvedValue(true);

    const fake = criarBancoFake({
      demos: [
        // Colisão de ID com lote real: JAMAIS desvincular
        baseDemo(201, { recurso_status: "recurso_criado", recurso_id: 55 }),
        // Aceito operacional
        baseDemo(202, { glosa_aceita: 1, classificacao_glosa: "aceitar" }),
        // Glosa acatada paga
        baseDemo(203, { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "100.00" }),
        // Defesa apagada manualmente ('') com classificacao_motivo preenchido (PR #194 R1)
        baseDemo(204, { justificativa_recurso: "", classificacao_motivo: "Orientação antiga" }),
        // Stub legado já enviado
        baseDemo(205, { recurso_status: "recurso_criado", recurso_id: 9002 }),
        // Já enviado no demonstrativo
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

    // 1) Recursar marcados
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

    // 2) Replicar justificativa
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

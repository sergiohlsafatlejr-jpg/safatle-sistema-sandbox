import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import { format } from "mysql2";
const permissions = vi.hoisted(() => ({ hospital: vi.fn(), convenio: vi.fn() }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: permissions.hospital, exigirConvenioDoEstabelecimento: permissions.convenio }));
import { recursarItensMarcadosDemonstrativo as recursar, recursarItensMarcadosDemonstrativoSchema } from "./recursarItensMarcadosDemonstrativo";
const dialect = new MySqlDialect();
const row = (id: number, over: Record<string, unknown> = {}) => ({
  id, estabelecimentoId: 7, convenio_id: 8, protocolo: "00012", numero_guia: "G", codigo_item: "X",
  codigo_glosa: "100", data_pagamento: "2025-06-01", glosa_aceita: 1, glosa_aceita_por: "Equipe",
  glosa_aceita_em: new Date("2025-06-02"), classificacao_glosa: "aceitar", motivo_aceite: "operacional",
  data_aceite: new Date("2025-06-02"), valor_glosa: "10.20", valor_recurso: "0.00", recurso_id: null,
  recurso_status: "sem_recurso", valor_pago: "20.00", justificativa_recurso: "Justificativa anterior",
  classificacao_motivo: "Orientação preservada", historico: "Anterior", orientacao: "Texto",
  glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaFonte: null,
  glosaAcatadaManualValor: "0.00", glosaAcatadaDataTextual: null, ...over,
});
const input = { userId: 1, estabelecimentoId: 7, convenioId: 8, recebimentoIds: [11], protocolo: "00012", competencias: ["2025-06"], datasPagto: ["2025-06-01"], guia: "G", item: "X", codigoGlosa: "100" };
type Opts = { header?: unknown; readback?: Record<string, unknown>; beforeProof?: Record<string, unknown>; failWrite?: number; uncertainCommit?: boolean; initial?: ReturnType<typeof row>[] };
function banco(rows = [row(11)], opts: Opts = {}) {
  const state = rows.map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const stats = { commits: 0, rollbacks: 0, writes: 0 };
  let active = false;
  const execute = vi.fn(async (q: Parameters<MySqlDialect["sqlToQuery"]>[0]) => {
    if (!active) throw new Error("Acesso fora da transação");
    const compiled = dialect.sqlToQuery(q); queries.push(compiled);
    if (/SELECT d\.\* FROM demonstrativo/.test(compiled.sql)) return [opts.initial ?? state.filter(r => input.recebimentoIds.includes(r.id) || rows.length > 1).map(r => ({ ...r })), []];
    if (/SELECT d\.\*,/.test(compiled.sql)) {
      const id = compiled.params.at(-2); const r = state.find(r => r.id === id);
      if (!r) return [[], []];
      if (stats.writes === 0 && opts.beforeProof) Object.assign(r, opts.beforeProof);
      return [[{ ...r, ...(stats.writes && opts.readback ? opts.readback : {}) }], []];
    }
    if (/UPDATE demonstrativo/.test(compiled.sql)) {
      stats.writes++;
      if (opts.failWrite === stats.writes) throw new Error("PRIVATE_DRIVER_FAILURE");
      const id = compiled.params.at(-5); const r = state.find(r => r.id === id);
      if (!r) throw new Error("ID synthetic não modelado");
      Object.assign(r, { glosa_aceita: 0, glosa_aceita_por: null, glosa_aceita_em: null, classificacao_glosa: "recursar", motivo_aceite: null, data_aceite: null, valor_recurso: compiled.params[0] });
      return [opts.header === undefined ? { affectedRows: 1 } : opts.header, []];
    }
    throw new Error("SQL synthetic não modelado");
  });
  const tx = { execute };
  const db = {
    execute: vi.fn(() => { throw new Error("Não permitido"); }),
    transaction: vi.fn(async (work: (tx: any) => Promise<unknown>) => {
      const snapshot = state.map(r => ({ ...r })); active = true;
      try {
        const result = await work(tx);
        if (opts.uncertainCommit) throw new Error("PRIVATE_COMMIT_UNCERTAIN");
        stats.commits++; return result;
      } catch (err) { state.splice(0, state.length, ...snapshot); stats.rollbacks++; throw err; }
      finally { active = false; }
    }),
  };
  return { db: db as any, state, queries, stats, execute, tx };
}
beforeEach(() => { vi.clearAllMocks(); permissions.hospital.mockResolvedValue(undefined); permissions.convenio.mockResolvedValue(undefined); });
describe("recursar marcados: fonte demonstrativo e confirmação transacional", () => {
  it("reverte só operação e confirma preservação dos demais campos", async () => {
    const b = banco(); const original = { ...b.state[0] };
    expect(await recursar(b.db, input)).toEqual({ success: true, aplicados: 1, ignorados: { foraDoRecorte: 0, naoAceitos: 0, pagosOuConflito: 0, vinculados: 0 } });
    expect(b.stats).toEqual({ commits: 1, rollbacks: 0, writes: 1 });
    expect(b.db.execute).not.toHaveBeenCalled(); expect(permissions.convenio).toHaveBeenCalledWith(1, 8, 7, "editar", b.tx);
    expect(b.state[0]).toMatchObject({ glosa_aceita: 0, classificacao_glosa: "recursar", valor_recurso: "10.20", glosa_aceita_por: null, motivo_aceite: null });
    for (const k of ["valor_pago", "data_pagamento", "protocolo", "justificativa_recurso", "classificacao_motivo", "historico", "orientacao", "recurso_status"]) expect(b.state[0][k as keyof typeof original]).toEqual(original[k as keyof typeof original]);
    expect(b.queries.every(q => !/faturamento_tiss|recebimentos_excel|INSERT|DELETE|auditLog/.test(q.sql))).toBe(true);
    expect(b.queries.filter(q => /SELECT/.test(q.sql)).every(q => /FOR UPDATE/.test(q.sql))).toBe(true);
  });
  it("mysql2.query substitui apenas os placeholders reais, sem corromper literais REGEXP", async () => {
    const b = banco();
    await recursar(b.db, input);
    const provas = b.queries.filter(q => q.sql.includes("go_ac"));
    expect(provas.length).toBeGreaterThanOrEqual(2);
    for (const q of b.queries) {
      expect(q.sql.match(/\?/g) ?? []).toHaveLength(q.params.length);
      const wire = format(q.sql, q.params);
      expect(wire).not.toContain("?");
      if (q.sql.includes("go_ac")) {
        expect(wire).toContain("'^[0-9]{1,8}([.][0-9]{1,2}){0,1}$'");
        expect(wire).toContain("[0-9]{0,1}[.][0-9]{3}[.][0-9]{3}");
        expect(wire).toContain("'00012'");
      }
    }
  });
  it("seleção mista deduplica IDs e contabiliza ignorados com precedência paga/vinculada", async () => {
    const b = banco([row(11), row(12, { glosa_aceita: 0, classificacao_glosa: "auto_aceitar" }), row(13, { glosa_aceita: 0, classificacao_glosa: "pendente" }), row(14, { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "1.00", glosaAcatadaFonte: "orientacao_legada" }), row(15, { recurso_id: 123 })]);
    const result = await recursar(b.db, { ...input, recebimentoIds: [11, 11, 12, 13, 14, 15, 16] });
    expect(result).toEqual({ success: true, aplicados: 2, ignorados: { foraDoRecorte: 1, naoAceitos: 1, pagosOuConflito: 1, vinculados: 1 } });
    expect(b.stats.writes).toBe(2);
  });
  it.each([
    { glosaAcatadaSituacao: "conflito" }, { glosaAcatadaSituacao: "vinculo_ambiguo" },
    { glosaAcatadaSituacao: "registro_invalido" }, { glosaAcatadaSituacao: "desconhecida" },
    { glosaAcatadaValor: "INVALID" }, { glosaAcatadaFonte: undefined }, { glosaAcatadaDataTextual: undefined }, { glosaAcatadaManualValor: undefined }, { glosaAcatadaManualValor: "1.00" }, { valor_glosa: "0.00" },
    { valor_glosa: "-1.00" }, { valor_glosa: "10.201" }, { glosa_aceita: 2 },
    { recurso_status: "desconhecido" }, { classificacao_glosa: "desconhecido" },
  ])("falha fechado em prova/estado inválido %j", async over => {
    const b = banco([row(11, over)]); const result = await recursar(b.db, input);
    expect(result).toMatchObject({ success: true, aplicados: 0, ignorados: { pagosOuConflito: 1 } }); expect(b.stats.writes).toBe(0);
  });
  it.each(["recurso_enviado", "recurso_deferido", "recurso_indeferido"])("não toca recurso %s", async recurso_status => {
    const b = banco([row(11, { recurso_status })]); expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { vinculados: 1 } }); expect(b.stats.writes).toBe(0);
  });
  it("recursado anteriormente é noop inclusive numa segunda tentativa", async () => {
    const b = banco(); await recursar(b.db, input); const result = await recursar(b.db, input);
    expect(result).toMatchObject({ success: true, aplicados: 0, ignorados: { naoAceitos: 1 } }); expect(b.stats.writes).toBe(1);
  });
  it("recorte sem linhas retorna zero, não faz fallback nem escrita", async () => {
    const b = banco([], { initial: [] }); expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { foraDoRecorte: 1 } }); expect(b.queries).toHaveLength(1);
  });
  it("revalida estado depois da seleção e antes da escrita", async () => {
    const b = banco([row(11)], { beforeProof: { recurso_id: 321, recurso_status: "recurso_enviado" } });
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { vinculados: 1 } }); expect(b.stats.writes).toBe(0);
  });
  it.each([0, 2, "1", -1, [{ affectedRows: 1 }], null])("ACK inválido %j provoca rollback", async header => {
    const b = banco([row(11)], { header: typeof header === "number" || typeof header === "string" ? { affectedRows: header } : header });
    await expect(recursar(b.db, input)).rejects.toThrow("não confirmada"); expect(b.stats.rollbacks).toBe(1); expect(b.state[0].glosa_aceita).toBe(1);
  });
  it.each([{ valor_recurso: "99.00" }, { protocolo: "123" }, { valor_pago: "99.00" }, { justificativa_recurso: "alterada" }, { data_pagamento: "2025-07-01" }, { glosaAcatadaSituacao: "conflito" }, { glosa_aceita: 1 }])("readback alterado %j provoca rollback", async readback => {
    const b = banco([row(11)], { readback }); await expect(recursar(b.db, input)).rejects.toThrow(); expect(b.stats.rollbacks).toBe(1); expect(b.state[0].glosa_aceita).toBe(1);
  });
  it("falha na segunda escrita reverte a primeira e não afirma sucesso parcial", async () => {
    const b = banco([row(11), row(12)], { failWrite: 2 }); await expect(recursar(b.db, { ...input, recebimentoIds: [11, 12] })).rejects.toThrow();
    expect(b.state.every(r => r.glosa_aceita === 1)).toBe(true); expect(b.stats.commits).toBe(0);
  });
  it("commit incerto rejeita sem retry cego", async () => {
    const b = banco([row(11)], { uncertainCommit: true }); await expect(recursar(b.db, input)).rejects.toThrow(); expect(b.db.transaction).toHaveBeenCalledTimes(1); expect(b.stats.commits).toBe(0);
  });
  it("nega permissão antes de ler os itens, inclusive hospital sem convênio", async () => {
    permissions.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" })); const b = banco();
    await expect(recursar(b.db, input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(b.execute).not.toHaveBeenCalled();
    permissions.hospital.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" }));
    await expect(recursar(b.db, { ...input, convenioId: undefined })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(b.execute).not.toHaveBeenCalled();
  });
  it.each([{ id: 99 }, { estabelecimentoId: 9 }, { convenio_id: 9 }])("identidade fora da seleção/escopo %j aborta antes de escrever", async over => {
    const b = banco([row(11)], { initial: [row(11, over)] }); await expect(recursar(b.db, input)).rejects.toThrow("Identidade"); expect(b.stats.writes).toBe(0);
  });
  it("identidade duplicada retornada pelo driver aborta", async () => {
    const b = banco([row(11)], { initial: [row(11), row(11)] }); await expect(recursar(b.db, input)).rejects.toThrow("Identidade"); expect(b.stats.writes).toBe(0);
  });
  it("todas as leituras/escritas preservam recorte e protocolo bind exato", async () => {
    const protocolo = "00012\\' OR 1=1 --";
    const b = banco(); await recursar(b.db, { ...input, protocolo });
    for (const q of b.queries) {
      expect(q.sql).toContain("d.protocolo = ?"); expect(q.params).toContain(protocolo); expect(q.sql).not.toContain(protocolo);
      expect(q.sql).toContain("d.id IN (11)"); expect(q.sql).toContain("d.estabelecimentoId = 7"); expect(q.sql).toContain("d.convenio_id = 8");
      expect(q.sql).toContain("'%Y-%m'"); expect(q.sql).toContain("'%Y-%m-%d'");
      expect(q.sql).toContain("d.numero_guia = ?"); expect(q.sql).toContain("d.codigo_item = ?"); expect(q.params).toContain("100");
    }
  });
  it.each([{ id: 99 }, { estabelecimentoId: 9 }, { convenio_id: 9 }])("identidade mudada na releitura %j aborta antes da escrita", async beforeProof => {
    const b = banco([row(11)], { beforeProof }); await expect(recursar(b.db, input)).rejects.toThrow("Identidade"); expect(b.stats.writes).toBe(0);
  });
  it("SEM_CODIGO usa expressão canônica e IS NULL", async () => {
    const b = banco(); await recursar(b.db, { ...input, codigoGlosa: "SEM_CODIGO" }); expect(b.queries[0].sql).toContain("IS NULL"); expect(b.queries[0].params).not.toContain("SEM_CODIGO");
  });
  it.each([{ recebimentoIds: [] }, { recebimentoIds: [0] }, { recebimentoIds: Array.from({ length: 501 }, (_, i) => i + 1) }, { protocolo: " " }, { protocolo: "a".repeat(51) }, { competencia: "2025-06" }, { fonte: "xml" }, { valor: 100 }, { datasPagto: ["2025-02-30"] }])("schema rejeita entrada inválida sem truncar/ampliar %j", over => {
    const { userId: _, ...valid } = input; expect(recursarItensMarcadosDemonstrativoSchema.safeParse({ ...valid, ...over }).success).toBe(false);
  });
});

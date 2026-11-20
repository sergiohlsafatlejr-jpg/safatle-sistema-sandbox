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
const pendente = (id: number, over: Record<string, unknown> = {}) => row(id, { glosa_aceita: 0, classificacao_glosa: "pendente", ...over });
const input = { userId: 1, estabelecimentoId: 7, convenioId: 8, recebimentoIds: [11], protocolo: "00012", competencias: ["2025-06"], datasPagto: ["2025-06-01"], guia: "G", item: "X", codigoGlosa: "100" };
type Opts = { header?: unknown; readback?: Record<string, unknown>; beforeProof?: Record<string, unknown>; failWrite?: number; failRead?: number; uncertainCommit?: boolean; initial?: ReturnType<typeof row>[] };
function banco(rows = [row(11)], opts: Opts = {}) {
  const state = rows.map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const stats = { commits: 0, rollbacks: 0, writes: 0 };
  let reads = 0;
  let active = false;
  const execute = vi.fn(async (q: Parameters<MySqlDialect["sqlToQuery"]>[0]) => {
    if (!active) throw new Error("Acesso fora da transação");
    const compiled = dialect.sqlToQuery(q); queries.push(compiled);
    if (/SELECT d\.\* FROM demonstrativo/.test(compiled.sql)) {
      const ids = compiled.sql.match(/d\.id IN \(([\d, ]+)\)/)![1].split(",").map(Number);
      return [opts.initial ?? state.filter(r => ids.includes(r.id)).map(r => ({ ...r })), []];
    }
    if (/SELECT d\.\*,/.test(compiled.sql)) {
      if (++reads === opts.failRead) throw new Error("PRIVATE_READ_FAILURE");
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
      if (/SET glosa_aceita = 0/.test(compiled.sql)) {
        Object.assign(r, { glosa_aceita: 0, glosa_aceita_por: null, glosa_aceita_em: null, motivo_aceite: null, data_aceite: null });
      }
      Object.assign(r, { classificacao_glosa: "recursar", valor_recurso: compiled.params[0] });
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
        stats.commits++; return result;
      } catch (err) { state.splice(0, state.length, ...snapshot); stats.rollbacks++; throw err; }
      finally {
        active = false;
        // ACK perdido após COMMIT pode deixar escrita aplicada; não provar desfazimento.
        if (stats.commits && opts.uncertainCommit) throw new Error("PRIVATE_COMMIT_UNCERTAIN");
      }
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
  const matrizConhecida = [null, 0, "0", 1, "1"].flatMap(glosa_aceita =>
    [null, "pendente", "aceitar", "auto_aceitar", "recursar", "auto_recursar"].flatMap(classificacao_glosa =>
      [null, "sem_recurso", "recurso_criado"].map(recurso_status => ({ glosa_aceita, classificacao_glosa, recurso_status }))));
  it.each(matrizConhecida)("matriz conhecida flag/classificação/status %j", async over => {
    const b = banco([row(11, over)]); const original = { ...b.state[0] };
    const aceita = Number(over.glosa_aceita) === 1 || ["aceitar", "auto_aceitar"].includes(String(over.classificacao_glosa));
    const jaRecursar = !aceita && ["recursar", "auto_recursar"].includes(String(over.classificacao_glosa));
    expect(await recursar(b.db, input)).toEqual({ success: true, aplicados: jaRecursar ? 0 : 1,
      ignorados: { foraDoRecorte: 0, naoAceitos: jaRecursar ? 1 : 0, pagosOuConflito: 0, vinculados: 0 } });
    expect(b.stats.writes).toBe(jaRecursar ? 0 : 1);
    if (jaRecursar) expect(b.state[0]).toEqual(original);
    else if (!aceita) {
      for (const k of Object.keys(original).filter(k => !["classificacao_glosa", "valor_recurso"].includes(k)))
        expect(b.state[0][k as keyof typeof original]).toEqual(original[k as keyof typeof original]);
    } else expect(b.state[0]).toMatchObject({ glosa_aceita: 0, glosa_aceita_por: null, glosa_aceita_em: null, motivo_aceite: null, data_aceite: null });
  });
  it("pendente altera somente duas colunas, mantém metadados legados e usa a glosa de cada PK", async () => {
    const b = banco([pendente(11, { valor_glosa: "10.20", valor_recurso: "3.01", importacao_id: 901,
      valor_apresentado: "30.20", valor_processado: "30.20", qtd_executada: "2", metadado_legado: "sintético" }),
      pendente(12, { valor_glosa: "2.05", glosa_aceita: null, classificacao_glosa: null, recurso_status: null })]);
    const original = b.state.map(r => ({ ...r }));
    expect(await recursar(b.db, { ...input, recebimentoIds: [12, 11, 11] })).toMatchObject({ aplicados: 2 });
    for (const [i, r] of b.state.entries()) {
      expect(r.classificacao_glosa).toBe("recursar"); expect(r.valor_recurso).toBe(original[i].valor_glosa);
      for (const k of Object.keys(original[i]).filter(k => !["classificacao_glosa", "valor_recurso"].includes(k)))
        expect(r[k as keyof typeof r]).toEqual(original[i][k as keyof typeof r]);
    }
    for (const q of b.queries.filter(q => /UPDATE demonstrativo/.test(q.sql))) {
      expect(q.sql.match(/SET([\s\S]*?)WHERE/)![1].trim()).toBe("classificacao_glosa = 'recursar', valor_recurso = ?");
      expect(q.sql).toContain("d.id = ? AND d.convenio_id = ?");
      expect(q.sql).toContain("d.glosa_aceita IS NULL OR d.glosa_aceita = 0");
      expect(q.sql).toContain("d.classificacao_glosa IS NULL OR d.classificacao_glosa = 'pendente'");
      expect(q.sql).toContain("d.glosa_aceita <=> ? AND d.classificacao_glosa <=> ?");
    }
    expect(b.queries[0].sql).toContain("ORDER BY d.id FOR UPDATE");
    expect(b.queries[0].sql).toContain("d.id IN (11, 12)");
  });
  it("pendente já com valor correto ainda aplica classificação, mas segunda chamada é no-op", async () => {
    const b = banco([pendente(11, { valor_recurso: "10.20" })]);
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 1 });
    const snapshot = { ...b.state[0] };
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { naoAceitos: 1 } });
    expect(b.state[0]).toEqual(snapshot); expect(b.stats.writes).toBe(1);
  });
  it.each([
    { glosa_aceita: undefined }, { glosa_aceita: false }, { glosa_aceita: "" }, { glosa_aceita: "2" },
    { classificacao_glosa: undefined }, { classificacao_glosa: "" }, { classificacao_glosa: "desconhecido" },
    { recurso_status: undefined }, { recurso_status: "" }, { recurso_status: "desconhecido" },
    { recurso_id: undefined }, { valor_glosa: null }, { valor_glosa: "NaN" },
    { valor_glosa: "0.00" }, { valor_glosa: "-1.00" }, { valor_glosa: "10.201" }, { valor_glosa: "10000000000.00" },
    { glosaAcatadaSituacao: undefined }, { glosaAcatadaValor: undefined }, { glosaAcatadaManualValor: null },
  ])("pendente com estado/valor/prova malformada é bloqueado %j", async over => {
    const b = banco([pendente(11, over)]); const snapshot = { ...b.state[0] };
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { pagosOuConflito: 1 } });
    expect(b.stats.writes).toBe(0); expect(b.state[0]).toEqual(snapshot);
  });
  it.each([
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "10.20", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaManualValor: "10.20" },
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "0.01", glosaAcatadaFonte: "recebimento_manual", glosaAcatadaManualValor: "0.01" },
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "0.01", glosaAcatadaFonte: "orientacao_legada", glosaAcatadaDataTextual: "2025-06-03" },
    { glosaAcatadaSituacao: "conflito" }, { glosaAcatadaSituacao: "vinculo_ambiguo" },
    { glosaAcatadaSituacao: "registro_invalido" }, { glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaManualValor: "0.01" },
    { glosaAcatadaFonte: undefined }, { glosaAcatadaDataTextual: undefined }, { glosaAcatadaManualValor: undefined },
  ])("paga integral/parcial, ambígua, conflito ou prova ausente bloqueia aceitos e pendentes %j", async over => {
    const b = banco([row(11, over), pendente(12, over)]); const snapshot = b.state.map(r => ({ ...r }));
    expect(await recursar(b.db, { ...input, recebimentoIds: [11, 12] })).toMatchObject({ aplicados: 0, ignorados: { pagosOuConflito: 2 } });
    expect(b.stats.writes).toBe(0); expect(b.state).toEqual(snapshot);
  });
  it.each([{ recurso_id: 321 }, { recurso_status: "recurso_enviado" }, { recurso_status: "recurso_deferido" }, { recurso_status: "recurso_indeferido" }])("pendente vinculado não é alterado %j", async over => {
    const b = banco([pendente(11, over)]);
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { vinculados: 1 } }); expect(b.stats.writes).toBe(0);
  });
  it.each([
    { classificacao_glosa: "recursar" }, { classificacao_glosa: "auto_recursar" },
    { classificacao_glosa: "desconhecida" }, { recurso_id: 321 },
    { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "0.01", glosaAcatadaFonte: "orientacao_legada" },
  ])("releitura de pendente antes da escrita respeita novo bloqueio %j", async beforeProof => {
    const b = banco([pendente(11)], { beforeProof });
    const esperado = beforeProof.recurso_id ? "vinculados" : ["recursar", "auto_recursar"].includes(String(beforeProof.classificacao_glosa)) ? "naoAceitos" : "pagosOuConflito";
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { [esperado]: 1 } }); expect(b.stats.writes).toBe(0);
  });
  it("releitura de pendente agora aceito executa a reversão legada, não o SET de pendente", async () => {
    const b = banco([pendente(11)], { beforeProof: { glosa_aceita: 1 } });
    expect(await recursar(b.db, input)).toMatchObject({ aplicados: 1 });
    expect(b.state[0]).toMatchObject({ glosa_aceita: 0, glosa_aceita_por: null, motivo_aceite: null });
    expect(b.queries.find(q => /UPDATE demonstrativo/.test(q.sql))!.sql).toContain("SET glosa_aceita = 0");
  });
  it.each([
    { motivo_aceite: null }, { data_aceite: null }, { glosa_aceita_por: null }, { glosa_aceita_em: null }, { glosa_aceita: null },
    { justificativa_recurso: "alterada" }, { classificacao_motivo: "alterada" }, { historico: "alterado" }, { orientacao: "alterada" },
    { valor_pago: "0.00" }, { recurso_status: "recurso_criado" }, { valor_glosa: "9.00" }, { valor_recurso: "9.00" },
  ])("readback de pendente com campo indevidamente alterado provoca rollback %j", async readback => {
    const b = banco([pendente(11)], { readback }); const snapshot = { ...b.state[0] };
    await expect(recursar(b.db, input)).rejects.toThrow(); expect(b.state[0]).toEqual(snapshot); expect(b.stats.rollbacks).toBe(1);
  });
  it.each([0, 2, "1", null])("ACK inválido de pendente %j aborta a transação", async affectedRows => {
    const b = banco([pendente(11)], { header: { affectedRows } }); const snapshot = { ...b.state[0] };
    await expect(recursar(b.db, input)).rejects.toThrow("não confirmada"); expect(b.state[0]).toEqual(snapshot); expect(b.stats.rollbacks).toBe(1);
  });
  it.each(["write", "read"])("lote misto aceito/pendente: falha de %s desfaz tudo, sem retry", async failure => {
    const b = banco([row(11), pendente(12)], failure === "write" ? { failWrite: 2 } : { failRead: 4 });
    const snapshot = b.state.map(r => ({ ...r }));
    await expect(recursar(b.db, { ...input, recebimentoIds: [11, 12] })).rejects.toThrow();
    expect(b.state).toEqual(snapshot); expect(b.stats.commits).toBe(0); expect(b.stats.rollbacks).toBe(1); expect(b.db.transaction).toHaveBeenCalledTimes(1);
  });
  it("pendente: COMMIT com ACK perdido rejeita sem anunciar rollback ou repetir", async () => {
    const b = banco([pendente(11)], { uncertainCommit: true });
    await expect(recursar(b.db, input)).rejects.toThrow("PRIVATE_COMMIT_UNCERTAIN");
    expect(b.state[0].classificacao_glosa).toBe("recursar"); expect(b.stats).toEqual({ commits: 1, rollbacks: 0, writes: 1 }); expect(b.db.transaction).toHaveBeenCalledTimes(1);
  });
  it("lote com aceito, pendente, já recursados e fora do recorte conta somente as escritas reais", async () => {
    const b = banco([row(11), pendente(12), pendente(13, { classificacao_glosa: "recursar", valor_recurso: "99.00" }), pendente(14, { classificacao_glosa: "auto_recursar" })]);
    const original = b.state.slice(2).map(r => ({ ...r }));
    expect(await recursar(b.db, { ...input, recebimentoIds: [11, 12, 13, 14, 15] })).toEqual({ success: true, aplicados: 2,
      ignorados: { foraDoRecorte: 1, naoAceitos: 2, pagosOuConflito: 0, vinculados: 0 } });
    expect(b.stats.writes).toBe(2); expect(b.state.slice(2)).toEqual(original);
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
    expect(result).toEqual({ success: true, aplicados: 3, ignorados: { foraDoRecorte: 1, naoAceitos: 0, pagosOuConflito: 1, vinculados: 1 } });
    expect(b.stats.writes).toBe(3);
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
    const b = banco([row(11)], { uncertainCommit: true }); await expect(recursar(b.db, input)).rejects.toThrow(); expect(b.db.transaction).toHaveBeenCalledTimes(1);
    expect(b.stats).toEqual({ commits: 1, rollbacks: 0, writes: 1 }); expect(b.state[0].classificacao_glosa).toBe("recursar");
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
  it.each(["aceito", "pendente"])("todas as leituras/escritas de %s preservam recorte e protocolo bind exato", async estado => {
    const protocolo = "00012\\' OR 1=1 --";
    const b = banco([estado === "pendente" ? pendente(11) : row(11)]); await recursar(b.db, { ...input, protocolo });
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

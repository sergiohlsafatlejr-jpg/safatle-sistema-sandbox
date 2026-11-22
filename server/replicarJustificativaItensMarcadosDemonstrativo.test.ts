import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { format } from "mysql2";
import { demonstrativo } from "../drizzle/schema";
const permissions = vi.hoisted(() => ({ hospital: vi.fn(), convenio: vi.fn() }));
vi.mock("./recursoGlosaPermissions", () => ({ exigirAcessoEstabelecimento: permissions.hospital, exigirConvenioDoEstabelecimento: permissions.convenio }));
import { replicarJustificativaItensMarcadosDemonstrativo as replicar, replicarJustificativaItensMarcadosDemonstrativoSchema as schema } from "./replicarJustificativaItensMarcadosDemonstrativo";
const dialect = new MySqlDialect();
const provas = new Set(["glosaAcatadaSituacao", "glosaAcatadaValor", "glosaAcatadaFonte", "glosaAcatadaDataTextual", "glosaAcatadaManualValor"]);
// Inclui todas as colunas físicas do schema, não apenas aliases da UI, e os
// campos operacionais legados efetivamente consumidos pelo SELECT d.* atual.
const row = (id: number, over: Record<string, unknown> = {}): Record<string, any> => ({
  ...Object.fromEntries(Object.values(getTableColumns(demonstrativo)).map(c => [c.name, null])),
  id, arquivo_id: 77, origem_tipo: "xml", estabelecimentoId: 7, convenio_id: 8,
  protocolo: "00012", numero_guia: "G", codigo_item: "X", codigo_glosa: "100", erro_tiss: null,
  data_pagamento: new Date("2025-06-01"), data_execucao: new Date("2025-05-01"),
  data_importacao_sistema: new Date("2025-06-02"), data_referencia: new Date("2025-06-01"),
  glosa_aceita: 0, glosa_aceita_por: "Equipe", glosa_aceita_em: new Date("2025-06-02"),
  classificacao_glosa: "pendente", motivo_aceite: "Anterior", data_aceite: new Date("2025-06-02"),
  valor_glosa: "10.20", valor_recurso: "4.10", recurso_id: null, recurso_status: "sem_recurso",
  valor_informado: "30.20", valor_pago: "20.00", justificativa_recurso: null,
  classificacao_motivo: "Orientação preservada", classificacao_confianca: 82,
  historico: "Anterior", orientacao: "Texto", quantidade: "2.000", processado: "5.00",
  glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao", glosaAcatadaFonte: null,
  glosaAcatadaManualValor: "0.00", glosaAcatadaDataTextual: null, ...over,
});
const texto = "  Justificativa exata\nà recurso  ";
const source = (over: Record<string, unknown> = {}) => row(10, { justificativa_recurso: texto, ...over });
const input = { userId: 1, estabelecimentoId: 7, convenioId: 8, fonteRecebimentoId: 10, justificativaEsperada: texto,
  recebimentoIds: [11], protocolo: "00012", competencias: ["2025-06"], datasPagto: ["2025-06-01"], guia: "G", item: "X", codigoGlosa: "100" };
const ignored = { foraDoRecorte: 0, fonte: 0, aceitos: 0, pagosOuConflito: 0, vinculados: 0, somenteLeitura: 0, estadoDesconhecido: 0, mesmaJustificativa: 0, justificativaExistente: 0 };
type Opts = { header?: unknown; readback?: Record<string, unknown>; failWrite?: number; uncertainCommit?: boolean;
  initial?: Record<string, any>[]; beforeProof?: Record<string, unknown>; sourceChange?: string; beforeWrite?: Record<string, unknown>; afterWrite?: { id: number; over: Record<string, unknown> }; lostRead?: boolean; readbackOmit?: string[]; enforceInitialDecision?: boolean };
function banco(rows = [source(), row(11)], opts: Opts = {}) {
  const state = rows.map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const stats = { commits: 0, rollbacks: 0, writes: 0, uncertain: 0 };
  let active = false;
  const physical = (r: Record<string, any>) => Object.fromEntries(Object.entries(r).filter(([k]) => !provas.has(k)));
  const at = (q: { sql: string; params: unknown[] }, index: number) => q.params[(q.sql.slice(0, index).match(/\?/g) ?? []).length];
  const execute = vi.fn(async (q: Parameters<MySqlDialect["sqlToQuery"]>[0]) => {
    if (!active) throw new Error("Acesso fora da transação");
    const compiled = dialect.sqlToQuery(q); queries.push(compiled);
    if (compiled.sql.includes("INNER JOIN convenios")) {
      let selected = opts.initial ?? state;
      // Prova focada do filtro que o SELECT inicial realmente precisa aplicar.
      // Os demais mocks conferem binds, não interpretam uma engine SQL.
      if (opts.enforceInitialDecision && compiled.sql.includes("AND (CASE WHEN")) {
        const expected = compiled.params.at(-1);
        selected = selected.filter(r => {
          const aceita = Number(r.glosa_aceita) === 1 || ["aceitar", "auto_aceitar"].includes(r.classificacao_glosa);
          const recursar = ["recursar", "auto_recursar"].includes(r.classificacao_glosa) ||
            (typeof r.justificativa_recurso === "string" && r.justificativa_recurso.trim() !== "") ||
            ["recurso_criado", "recurso_enviado", "recurso_deferido", "recurso_indeferido"].includes(r.recurso_status);
          return (aceita ? "aceita" : recursar ? "recursar" : "pendente") === expected;
        });
      }
      return [selected.map(physical), []];
    }
    const match = /d\.id = \?/.exec(compiled.sql);
    if (!match) throw new Error("SQL synthetic sem PK");
    const id = at(compiled, match.index + match[0].indexOf("?"));
    const r = state.find(r => r.id === id);
    if (/UPDATE demonstrativo/.test(compiled.sql)) {
      stats.writes++;
      if (opts.failWrite === stats.writes) throw new Error("PRIVATE_DRIVER_FAILURE");
      if (!r) throw new Error("PK inexistente");
      if (opts.beforeWrite) Object.assign(r, opts.beforeWrite);
      for (const g of compiled.sql.matchAll(/d\.`([^`]+)` <=> \?/g)) {
        const expected = at(compiled, g.index! + g[0].indexOf("?"));
        const current = r[g[1]];
        if (current instanceof Date && expected instanceof Date ? current.getTime() !== expected.getTime() : current !== expected) return [{ affectedRows: 0 }, []];
      }
      r.justificativa_recurso = compiled.params[0];
      if (opts.afterWrite) Object.assign(state.find(x => x.id === opts.afterWrite!.id)!, opts.afterWrite.over);
      return [opts.header === undefined ? { affectedRows: 1 } : opts.header, []];
    }
    if (!r || opts.lostRead) return [[], []];
    if (id === 10 && opts.sourceChange && stats.writes === 0) r.justificativa_recurso = opts.sourceChange;
    if (id !== 10 && stats.writes === 0 && opts.beforeProof) Object.assign(r, opts.beforeProof);
    const result = compiled.sql.includes("glosaAcatadaSituacao") ? { ...r } : physical(r);
    if (id !== 10 && stats.writes && opts.readback) Object.assign(result, opts.readback);
    if (id !== 10 && stats.writes && opts.readbackOmit) for (const k of opts.readbackOmit) delete result[k];
    return [[result], []];
  });
  const tx = { execute };
  const db = { execute: vi.fn(() => { throw new Error("Não permitido"); }), transaction: vi.fn(async (work: (t: any) => Promise<unknown>) => {
    const snapshot = state.map(r => ({ ...r })); active = true;
    try {
      const result = await work(tx);
      if (opts.uncertainCommit) { stats.uncertain++; throw new Error("PRIVATE_COMMIT_UNCERTAIN"); }
      stats.commits++; return result;
    } catch (err) {
      // COMMIT incerto não é simulado como rollback confirmado: estado fica incerto.
      if (!stats.uncertain) { state.splice(0, state.length, ...snapshot); stats.rollbacks++; }
      throw err;
    } finally { active = false; }
  }) };
  return { db: db as any, state, queries, stats, execute, tx };
}
beforeEach(() => { vi.clearAllMocks(); permissions.hospital.mockResolvedValue(undefined); permissions.convenio.mockResolvedValue(undefined); });
describe("replicação exclusiva da justificativa persistida", () => {
  it("copia bytes exatos e preserva TODAS as colunas físicas da fonte e destino", async () => {
    const b = banco(); const original = b.state.map(r => ({ ...r }));
    expect(await replicar(b.db, input)).toEqual({ success: true, aplicados: 1, ignorados: ignored });
    expect(b.stats).toEqual({ commits: 1, rollbacks: 0, writes: 1, uncertain: 0 });
    expect(b.state[0]).toEqual(original[0]);
    expect(b.state[1]).toEqual({ ...original[1], justificativa_recurso: texto });
    expect(Object.values(getTableColumns(demonstrativo)).every(c => Object.hasOwn(original[1], c.name))).toBe(true);
    expect(b.db.execute).not.toHaveBeenCalled();
    expect(permissions.hospital).toHaveBeenCalledWith(1, 7, "editar", b.tx);
    expect(permissions.convenio).toHaveBeenCalledWith(1, 8, 7, "editar", b.tx);
    expect(b.queries.filter(q => /UPDATE demonstrativo/.test(q.sql))[0].sql.split("WHERE")[0].trim()).toBe("UPDATE demonstrativo d SET justificativa_recurso = ?");
    expect(b.queries.some(q => /INSERT|DELETE|auditLog|faturamento_tiss|recebimentos_excel/.test(q.sql))).toBe(false);
    expect(b.queries.filter(q => /SELECT/.test(q.sql)).every(q => q.sql.includes("FOR UPDATE"))).toBe(true);
  });
  it("fonte pode estar paga/aceita/vinculada: leitura autorizada, nenhuma escrita", async () => {
    const b = banco([source({ glosa_aceita: 1, classificacao_glosa: "aceitar", recurso_id: 99, recurso_status: "recurso_enviado" }), row(11)]);
    expect(await replicar(b.db, input)).toMatchObject({ aplicados: 1 }); expect(b.state[0].recurso_id).toBe(99);
  });
  it("deduplica seleção e preserva a fonte mesmo escolhida como destino", async () => {
    const b = banco();
    expect(await replicar(b.db, { ...input, recebimentoIds: [11, 10, 11, 99] })).toEqual({ success: true, aplicados: 1, ignorados: { ...ignored, fonte: 1, foraDoRecorte: 1 } });
    expect(b.queries[0].sql).toContain("ORDER BY d.id FOR UPDATE"); expect(b.queries[0].params.slice(1, 4)).toEqual([10, 11, 99]);
  });
  it.each(["alterada", texto.trim(), "", " ", null])("fonte divergente/não salva %j aborta antes de escrever", async justificativa_recurso => {
    const b = banco([source({ justificativa_recurso }), row(11)]);
    await expect(replicar(b.db, input)).rejects.toThrow("Fonte"); expect(b.stats.writes).toBe(0);
  });
  it("não usa classificação/orientação como fallback de fonte", async () => {
    const b = banco([source({ justificativa_recurso: null, classificacao_motivo: texto, orientacao: texto }), row(11)]);
    await expect(replicar(b.db, input)).rejects.toThrow("Fonte"); expect(b.stats.writes).toBe(0);
  });
  it("fonte fora do recorte/protocolo/decisão aborta, não expande busca", async () => {
    const b = banco([source(), row(11)], { initial: [row(11)] });
    await expect(replicar(b.db, { ...input, decisao: "pendente" })).rejects.toThrow("Fonte"); expect(b.queries).toHaveLength(1);
    expect(b.queries[0].sql).toContain("justificativa_recurso"); expect(b.queries[0].params).toContain("pendente");
  });
  it("fonte que saiu de recursar para aceita é excluída pelo recorte vigente antes de qualquer escrita", async () => {
    const b = banco([source({ classificacao_glosa: "aceitar" }), row(11, { classificacao_glosa: "recursar" })], { enforceInitialDecision: true });
    await expect(replicar(b.db, { ...input, decisao: "recursar" })).rejects.toThrow("Fonte");
    expect(b.queries[0].sql).toContain("AND (CASE WHEN"); expect(b.stats).toMatchObject({ writes: 0, commits: 0, rollbacks: 1 });
  });
  it("fonte aceita continua apenas leitura quando o recorte explícito é todos", async () => {
    const b = banco([source({ classificacao_glosa: "aceitar", glosa_aceita: 1 }), row(11)], { enforceInitialDecision: true });
    const before = { ...b.state[0] };
    expect(await replicar(b.db, { ...input, decisao: "todos" })).toMatchObject({ aplicados: 1 });
    expect(b.state[0]).toEqual(before); expect(b.queries[0].sql).not.toContain("AND (CASE WHEN");
  });
  it("destino que saiu de recursar fica fora do recorte, sem ampliar a seleção", async () => {
    const b = banco([source(), row(11, { classificacao_glosa: "aceitar" })], { enforceInitialDecision: true });
    expect(await replicar(b.db, { ...input, decisao: "recursar" })).toMatchObject({ aplicados: 0, ignorados: { foraDoRecorte: 1 } });
    expect(b.stats.writes).toBe(0); expect(b.state[1].justificativa_recurso).toBeNull();
  });
  it("fonte alterada na releitura sob lock causa rollback", async () => {
    const b = banco(undefined, { sourceChange: "concorrente" }); await expect(replicar(b.db, input)).rejects.toThrow("Fonte"); expect(b.stats.writes).toBe(0);
  });
  it("alvos de outro convênio ficam fora mesmo sem filtro de operadora", async () => {
    const b = banco([source(), row(11), row(12, { convenio_id: 9 })]);
    expect(await replicar(b.db, { ...input, convenioId: undefined, recebimentoIds: [11, 12] })).toEqual({ success: true, aplicados: 1, ignorados: { ...ignored, foraDoRecorte: 1 } });
    expect(b.state[2].justificativa_recurso).toBeNull(); expect(permissions.convenio).toHaveBeenCalledWith(1, 8, 7, "editar", b.tx);
  });
  it.each(["Original", "   Original  "])('preserva texto existente por padrão "%s"', async justificativa_recurso => {
    const b = banco([source(), row(11, { justificativa_recurso })]);
    expect(await replicar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { justificativaExistente: 1 } }); expect(b.stats.writes).toBe(0);
    expect(await replicar(b.db, { ...input, sobrescreverExistentes: true })).toMatchObject({ aplicados: 1 }); expect(b.state[1].justificativa_recurso).toBe(texto);
  });
  it("texto idêntico é noop mesmo com sobrescrever true e nova tentativa", async () => {
    const b = banco(); await replicar(b.db, input);
    expect(await replicar(b.db, { ...input, sobrescreverExistentes: true })).toMatchObject({ aplicados: 0, ignorados: { mesmaJustificativa: 1 } }); expect(b.stats.writes).toBe(1);
  });
  it.each([null, "", " \n\t "])("alvo sem texto %j pode receber cópia", async justificativa_recurso => {
    expect(await replicar(banco([source(), row(11, { justificativa_recurso })]).db, input)).toMatchObject({ aplicados: 1 });
  });
  it.each([
    ["aceitos", { glosa_aceita: 1 }], ["aceitos", { classificacao_glosa: "auto_aceitar" }],
    ["pagosOuConflito", { glosaAcatadaSituacao: "paga", glosaAcatadaValor: "1.00", glosaAcatadaFonte: "orientacao_legada" }],
    ["pagosOuConflito", { glosaAcatadaSituacao: "conflito" }], ["pagosOuConflito", { glosaAcatadaSituacao: "vinculo_ambiguo" }],
    ["pagosOuConflito", { glosaAcatadaSituacao: "registro_invalido" }], ["pagosOuConflito", { glosaAcatadaSituacao: undefined }],
    ["pagosOuConflito", { glosaAcatadaValor: "INVALID" }], ["pagosOuConflito", { glosaAcatadaFonte: undefined }],
    ["pagosOuConflito", { glosaAcatadaManualValor: undefined }], ["pagosOuConflito", { glosaAcatadaDataTextual: undefined }],
    ["pagosOuConflito", { glosaAcatadaManualValor: "1.00" }], ["pagosOuConflito", { valor_glosa: "0.00" }],
    ["vinculados", { recurso_id: 99 }], ["vinculados", { recurso_status: "recurso_enviado" }], ["vinculados", { recurso_status: "recurso_deferido" }], ["vinculados", { recurso_status: "recurso_indeferido" }],
    ["somenteLeitura", { somenteLeitura: true }], ["somenteLeitura", { readOnly: true }], ["somenteLeitura", { origem_tipo: "envio-informativo" }],
    ["estadoDesconhecido", { glosa_aceita: 2 }], ["estadoDesconhecido", { classificacao_glosa: "desconhecida" }],
    ["estadoDesconhecido", { recurso_status: "desconhecido" }], ["estadoDesconhecido", { valor_glosa: "10.201" }],
    ["estadoDesconhecido", { justificativa_recurso: undefined }],
  ])("failclosed %s %j preserva alvo", async (motivo, over) => {
    const b = banco([source(), row(11, over as Record<string, unknown>)]); const before = { ...b.state[1] };
    expect(await replicar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { [String(motivo)]: 1 } }); expect(b.state[1]).toEqual(before); expect(b.stats.writes).toBe(0);
  });
  it.each(["omitido", "undefined"])("recurso_id %s não é prova de ausência de vínculo", async variante => {
    const destino = row(11, { recurso_id: undefined });
    if (variante === "omitido") delete destino.recurso_id;
    const b = banco([source(), destino]); const before = { ...b.state[1] };
    expect(await replicar(b.db, input)).toMatchObject({ aplicados: 0, ignorados: { estadoDesconhecido: 1 } });
    expect(b.stats.writes).toBe(0); expect(b.queries.some(q => q.sql.startsWith("\n        UPDATE"))).toBe(false);
    expect(b.state[1]).toEqual(before);
  });
  it.each(["omitido", "undefined"])("readback com recurso_id %s rejeita preservação e reverte", async variante => {
    const b = banco(undefined, variante === "omitido" ? { readbackOmit: ["recurso_id"] } : { readback: { recurso_id: undefined } });
    await expect(replicar(b.db, input)).rejects.toThrow("Preservação");
    expect(b.stats.rollbacks).toBe(1); expect(b.state[1].justificativa_recurso).toBeNull();
  });
  it.each([0, 2, "1", -1, [{ affectedRows: 1 }], null])("affectedRows inválido %j reverte tudo", async h => {
    const header = typeof h === "number" || typeof h === "string" ? { affectedRows: h } : h;
    const b = banco(undefined, { header }); await expect(replicar(b.db, input)).rejects.toThrow("Escrita"); expect(b.stats.rollbacks).toBe(1); expect(b.state[1].justificativa_recurso).toBeNull();
  });
  it.each(Object.keys(row(11)).filter(k => k !== "justificativa_recurso"))("readback exige preservação de %s", async k => {
    const b = banco(undefined, { readback: { [k]: "ALTERACAO_INDEVIDA" } });
    await expect(replicar(b.db, input)).rejects.toThrow(); expect(b.stats.rollbacks).toBe(1); expect(b.state[1].justificativa_recurso).toBeNull();
  });
  it("readback com justificativa divergente também aborta", async () => {
    await expect(replicar(banco(undefined, { readback: { justificativa_recurso: "alterada" } }).db, input)).rejects.toThrow("Preservação");
  });
  it("guarda concorrente de todos os campos físicos rejeita alteração antes do UPDATE", async () => {
    const b = banco(undefined, { beforeWrite: { classificacao_motivo: "concorrente" } });
    await expect(replicar(b.db, input)).rejects.toThrow("Escrita"); expect(b.stats.rollbacks).toBe(1);
    const update = b.queries.find(q => /UPDATE demonstrativo/.test(q.sql))!;
    for (const k of Object.keys(row(11)).filter(k => !provas.has(k))) expect(update.sql).toContain(`d.\`${k}\` <=> ?`);
  });
  it("guarda de texto usa comparação binária, independente de collation", async () => {
    const b = banco([source(), row(11, { justificativa_recurso: "Já salva  " })]);
    await replicar(b.db, { ...input, sobrescreverExistentes: true });
    const update = b.queries.find(q => /UPDATE demonstrativo/.test(q.sql))!;
    expect(update.sql).toContain("CAST(d.`justificativa_recurso` AS BINARY) <=> CAST(? AS BINARY)");
    expect(update.params.filter(p => p === "Já salva  ").length).toBeGreaterThanOrEqual(2);
  });
  it("fonte alterada após UPDATE faz rollback sem fallback para texto de navegador", async () => {
    const b = banco(undefined, { afterWrite: { id: 10, over: { justificativa_recurso: "alteração concorrente" } } });
    await expect(replicar(b.db, input)).rejects.toThrow("Fonte"); expect(b.stats.rollbacks).toBe(1); expect(b.state[0].justificativa_recurso).toBe(texto);
  });
  it("efeito colateral em alvo ignorado é detectado na prova final", async () => {
    const b = banco([source(), row(11), row(12, { justificativa_recurso: "Preservar" })], { afterWrite: { id: 12, over: { valor_pago: "99.00" } } });
    await expect(replicar(b.db, { ...input, recebimentoIds: [11, 12] })).rejects.toThrow("Preservação final");
    expect(b.stats.rollbacks).toBe(1); expect(b.state[1].justificativa_recurso).toBeNull(); expect(b.state[2].valor_pago).toBe("20.00");
  });
  it("releitura sem identidade única aborta sem escrita", async () => {
    const b = banco(undefined, { lostRead: true }); await expect(replicar(b.db, input)).rejects.toThrow("Leitura"); expect(b.stats.writes).toBe(0);
  });
  it("mudança de estado na prova não libera snapshot antigo", async () => {
    const b = banco(undefined, { beforeProof: { recurso_id: 99 } }); await expect(replicar(b.db, input)).rejects.toThrow("concorrente"); expect(b.stats.writes).toBe(0);
  });
  it("falha na segunda escrita reverte a primeira sem sucesso parcial", async () => {
    const b = banco([source(), row(11), row(12)], { failWrite: 2 }); await expect(replicar(b.db, { ...input, recebimentoIds: [11, 12] })).rejects.toThrow("PRIVATE_DRIVER_FAILURE");
    expect(b.state.slice(1).every(r => r.justificativa_recurso === null)).toBe(true); expect(b.stats.commits).toBe(0); expect(b.stats.rollbacks).toBe(1);
  });
  it("COMMIT incerto rejeita sem retry ou alegar rollback confirmado", async () => {
    const b = banco(undefined, { uncertainCommit: true }); await expect(replicar(b.db, input)).rejects.toThrow("PRIVATE_COMMIT_UNCERTAIN");
    expect(b.db.transaction).toHaveBeenCalledTimes(1); expect(b.stats).toMatchObject({ commits: 0, rollbacks: 0, uncertain: 1 });
  });
  it("nega edição antes de dados e revalida operadora inferida dentro da transação", async () => {
    const b = banco(); permissions.hospital.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" }));
    await expect(replicar(b.db, input)).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(b.execute).not.toHaveBeenCalled();
    permissions.hospital.mockResolvedValue(undefined); permissions.convenio.mockRejectedValue(new TRPCError({ code: "FORBIDDEN" }));
    await expect(replicar(b.db, { ...input, convenioId: undefined })).rejects.toMatchObject({ code: "FORBIDDEN" }); expect(b.stats.writes).toBe(0);
  });
  it.each([{ id: 99 }, { estabelecimentoId: 9 }, { convenio_id: 9 }])("identidade fora da seleção/escopo %j aborta", async over => {
    const b = banco(undefined, { initial: [source(), row(11, over)] }); await expect(replicar(b.db, input)).rejects.toThrow("Identidade"); expect(b.stats.writes).toBe(0);
  });
  it.each([{ initial: [source(), row(11), row(11)] }, { initial: [row(11), source()] }])("identidades duplicadas/desordenadas abortam", async opts => {
    await expect(replicar(banco(undefined, opts).db, input)).rejects.toThrow("Identidade");
  });
  it("todas as consultas usam bind, hospital/convênio/PK/recorte exatos", async () => {
    const protocolo = "00012\\' OR 1=1 --"; const guia = "G' OR 1=1 --"; const item = "X\\'"; const codigoGlosa = "100'";
    const b = banco(); await replicar(b.db, { ...input, protocolo, guia, item, codigoGlosa, decisao: "todos" });
    for (const q of b.queries) {
      expect(q.sql).toContain("d.estabelecimentoId = ?"); expect(q.sql).toContain("d.convenio_id = ?"); expect(q.sql).toContain("d.id IN (?, ?)");
      expect(q.sql).toContain("d.protocolo = ?"); expect(q.sql).toContain("d.numero_guia = ?"); expect(q.sql).toContain("d.codigo_item = ?");
      for (const v of [protocolo, guia, item, codigoGlosa, "2025-06", "2025-06-01"]) { expect(q.params).toContain(v); expect(q.sql).not.toContain(v); }
      expect(q.sql.match(/\?/g) ?? []).toHaveLength(q.params.length); const wire = format(q.sql, q.params); expect(wire).not.toContain("?");
      if (q.sql.includes("go_ac")) expect(wire).toContain("'^[0-9]{1,8}([.][0-9]{1,2}){0,1}$'");
    }
    const firstWrite = b.queries.findIndex(q => /UPDATE demonstrativo/.test(q.sql));
    expect(b.queries.slice(0, firstWrite).filter(q => q.sql.includes("glosaAcatadaSituacao"))).toHaveLength(1);
  });
  it("SEM_CODIGO usa expressão canônica e IS NULL em leituras e escrita", async () => {
    const b = banco(); await replicar(b.db, { ...input, codigoGlosa: "SEM_CODIGO" });
    expect(b.queries.every(q => q.sql.includes("REGEXP_SUBSTR(d.erro_tiss") && q.sql.includes("ELSE NULL END) IS NULL") && !q.params.includes("SEM_CODIGO"))).toBe(true);
  });
  it.each(["recursar", "aceita", "pendente"])("decisão %s é bind em todo recorte, readback usa texto anterior", async decisao => {
    const b = banco(); await replicar(b.db, { ...input, decisao: decisao as any });
    expect(b.queries.every(q => q.params.includes(decisao))).toBe(true);
    const readback = b.queries.find(q => q.sql.includes("TRIM(?)")); expect(readback).toBeDefined(); expect(readback!.params).toContain(null);
  });
  it.each([{ recebimentoIds: [] }, { recebimentoIds: [0] }, { recebimentoIds: Array.from({ length: 501 }, (_, i) => i + 1) },
    { fonteRecebimentoId: undefined }, { fonteRecebimentoId: 0 }, { justificativaEsperada: " \n " }, { justificativaEsperada: "a".repeat(65_536) },
    { justificativaEsperada: "😀".repeat(16_384) }, { sobrescreverExistentes: "true" }, { protocolo: " " }, { protocolo: "a".repeat(51) },
    { competencia: "2025-06" }, { fonte: "xml" }, { valor: 100 }, { justificativa: "fake" }, { datasPagto: ["2025-02-30"] }, { decisao: "outra" },
  ])("schema estrito rejeita entrada inválida %j", over => {
    const { userId: _, ...valid } = input; expect(schema.safeParse({ ...valid, ...over }).success).toBe(false);
  });
  it("limite TEXT é bytes UTF-8 e não transforma whitespace", () => {
    const { userId: _, ...valid } = input;
    expect(schema.parse(valid)).toMatchObject({ justificativaEsperada: texto, sobrescreverExistentes: false });
    expect(schema.safeParse({ ...valid, justificativaEsperada: "a".repeat(65_535) }).success).toBe(true);
    expect(schema.safeParse({ ...valid, justificativaEsperada: "😀".repeat(16_383) }).success).toBe(true);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const permissions = vi.hoisted(() => ({ allowed: true, calls: [] as any[] }));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirConvenioDoEstabelecimento: async (...args: any[]) => {
    permissions.calls.push(args);
    if (!permissions.allowed) throw new Error("SYN_PERMISSION_DENIED");
  },
}));
import {
  atualizarItemTabelaPreco220, criarItemTabelaPreco220,
  desativarItemTabelaPreco220, publicarTabelaPreco220,
} from "./publicarTabelaPreco220";

// Produto, schema, SQL, Decimal, normalização temporal e guards de ACK são reais.
// Apenas persistência/transação e permissão externas são sintéticas; nenhum DB real.
const dialect = new MySqlDialect();
const compile = (q: any) => dialect.sqlToQuery(q);
const row = (extra: any = {}) => ({
  id: 99, convenioId: 8, estabelecimentoId: 7, tipo: "taxas",
  procedimentoFonte: null, porte: null, numeroAuxiliares: null,
  tipoBeneficiario: null, valorPorteAnestesico: null,
  codigo: "SYN-OLD", codigoAlternativo: null, nome: "Sintético anterior",
  valor: "20.00", vigenciaInicio: new Date("2026-01-01T00:00:00.000Z"),
  unidade: null, observacao: null, ativo: "sim",
  createdAt: new Date("2025-12-01T10:00:00.000Z"),
  updatedAt: new Date("2026-01-01T10:00:00.000Z"), ...extra,
});
const payload = () => ({
  id: 99, convenioId: 8, estabelecimentoId: 7, tipo: "procedimentos",
  procedimentoFonte: "site", porte: "3A", numeroAuxiliares: 2,
  tipoBeneficiario: "SYN categoria", valorPorteAnestesico: "12.50",
  codigo: "00025", codigoAlternativo: "ALIAS-25", nome: "Sintético novo",
  valor: "25.00", vigenciaInicio: new Date("2026-02-01T00:00:00.000Z"),
  unidade: "UN", observacao: "SYN observação nova", ativo: "nao",
  createdAt: new Date("2025-12-02T10:00:00.000Z"),
  updatedAt: new Date("2026-02-01T11:00:00.000Z"),
});
type Options = {
  initial?: any; updateAck?: number; auditAck?: number;
  lockRows?: any[]; failAudit?: boolean;
  materialize?: (data: any, old: any) => any;
  readback?: (current: any) => any[];
};
function banco(opts: Options = {}) {
  const a: any = {
    rows: [row(opts.initial)], audit: [] as any[], queries: [] as any[],
    events: [] as string[], commits: 0, rollbacks: 0,
    updates: 0, readbacks: 0, auditAttempts: 0, inserts: 0,
  };
  a.execute = vi.fn(async (q: any) => {
    const c = compile(q); a.queries.push(c);
    const s = c.sql;
    if (s.includes("SELECT id FROM convenios")) {
      a.events.push("lockConvenio");
      return [opts.lockRows ?? [{ id: 8 }]];
    }
    if (s.includes("SELECT * FROM tabelasPreco") && !s.includes("AND convenioId")) {
      a.events.push("lockItem"); return [structuredClone(a.rows)];
    }
    if (s.includes("SELECT * FROM tabelasPreco")) {
      a.events.push("readback"); a.readbacks++;
      return [opts.readback ? opts.readback(structuredClone(a.rows[0])) : structuredClone(a.rows)];
    }
    if (s.includes("INSERT INTO auditLog")) {
      a.events.push("audit"); a.auditAttempts++;
      if (opts.failAudit) throw new Error("SYN_AUDIT_FAILURE");
      a.audit.push(c); return [{ affectedRows: opts.auditAck ?? 1 }];
    }
    throw new Error(`UNEXPECTED_PRICE_SQL: ${s}`);
  });
  a.update = vi.fn(() => ({ set: (data: any) => ({ where: async (where: any) => {
    const c = compile(where); a.queries.push(c); a.events.push("update"); a.updates++;
    // Drizzle omite undefined. A injeção altera o estado físico simulado, não a função.
    const defined = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    a.rows[0] = opts.materialize ? opts.materialize(structuredClone(defined), a.rows[0]) : { ...a.rows[0], ...structuredClone(defined) };
    return [{ affectedRows: opts.updateAck ?? 1 }];
  } }) }));
  a.transaction = vi.fn(async (fn: any) => {
    const snapshot = structuredClone({ rows: a.rows, audit: a.audit });
    try { const result = await fn(a); a.commits++; a.events.push("commit"); return result; }
    catch (error) { Object.assign(a, snapshot); a.rollbacks++; a.events.push("rollback"); throw error; }
  });
  return a;
}
const update = (a: any, data: any = { valor: "25.00" }, userId = 42) =>
  atualizarItemTabelaPreco220(a, { id: 99, userId, updateData: data });
function conserved(a: any, initial: any, auditsAttempted = 0) {
  expect(a.rows).toEqual(initial); expect(a.audit).toEqual([]);
  expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1);
  expect(a.auditAttempts).toBe(auditsAttempted);
}
async function rejectedReadback(a: any, data: any) {
  const initial = structuredClone(a.rows);
  await expect(update(a, data)).rejects.toThrow(/Readback de atualização de preço/);
  expect(a.updates).toBe(1); expect(a.readbacks).toBe(1);
  conserved(a, initial);
  expect(a.events).toEqual(["lockItem", "lockConvenio", "update", "readback", "rollback"]);
}
beforeEach(() => { permissions.allowed = true; permissions.calls = []; });

describe("PRECO_UPDATE_PAYLOAD_READBACK — negativos materiais pós-ACK1", () => {
  it("NEG original: solicita25, ACK1 conserva20; rollback antes de audit/commit", async () => {
    const a = banco({ materialize: (_data, old) => old });
    await rejectedReadback(a, { valor: "25.00" });
    expect(a.rows[0].valor).toBe("20.00");
  });
  const divergences: [string, any][] = [
    ["id", 100], ["convenioId", 9], ["estabelecimentoId", 6],
    ["tipo", "taxas"], ["procedimentoFonte", "preco_portes"], ["porte", "4A"],
    ["numeroAuxiliares", 3], ["tipoBeneficiario", "SYN outra categoria"],
    ["valorPorteAnestesico", "12.51"], ["codigo", "25"],
    ["codigoAlternativo", "ALIAS-26"], ["nome", "SYN nome errado"],
    ["valor", "20.00"], ["vigenciaInicio", "2026-02-02"],
    ["unidade", "ML"], ["observacao", "SYN observação errada"], ["ativo", "sim"],
    ["createdAt", new Date("2025-12-02T10:00:01Z")],
    ["updatedAt", new Date("2026-02-01T11:00:01Z")],
  ];
  it.each(divergences)("NEG todos campos: %s divergente com demais campos certos", async (field, value) => {
    const a = banco({ materialize: (data, old) => ({ ...old, ...data, [field]: value }) });
    await rejectedReadback(a, payload());
  });
  it.each(["procedimentoFonte", "porte", "numeroAuxiliares", "valorPorteAnestesico", "codigoAlternativo", "unidade", "observacao"])(
    "NEG null solicitado em %s não aceita valor anterior", async field => {
      const a = banco({ initial: { [field]: field === "numeroAuxiliares" ? 1 : "SYN old" }, materialize: (_data, old) => old });
      await rejectedReadback(a, { [field]: null });
    });
  it.each(["ausente", "duplicado"])("NEG readback %s conserva estado inteiro", async mode => {
    const a = banco({ readback: current => mode === "ausente" ? [] : [current, current] });
    await rejectedReadback(a, { valor: "25.00" });
  });
  it.each(["id", "convenioId", "estabelecimentoId"])("NEG identidade %s divergente mesmo fora do payload", async field => {
    const a = banco({ readback: current => [{ ...current, [field]: 777 }] });
    await rejectedReadback(a, { valor: "25.00" });
  });
  it.each(["valor", "codigoAlternativo", "observacao"])("NEG coluna %s ausente não vira confirmação (inclusive null)", async field => {
    const a = banco({ readback: current => { delete current[field]; return [current]; } });
    await rejectedReadback(a, { [field]: field === "valor" ? "25.00" : null });
  });
  it.each(["NaN", "Infinity", "", false])("NEG readback monetário inválido %j", async invalid => {
    const a = banco({ readback: current => [{ ...current, valor: invalid }] });
    await rejectedReadback(a, { valor: "25.00" });
  });
  it("NEG Decimal não aproxima divergência de subcentavo", async () => {
    const a = banco({ readback: current => [{ ...current, valor: "25.0001" }] });
    await rejectedReadback(a, { valor: "25.0000" });
  });
  it("NEG data inválida no readback não normaliza calendário impossível", async () => {
    const a = banco({ readback: current => [{ ...current, vigenciaInicio: "2026-02-30" }] });
    await rejectedReadback(a, { vigenciaInicio: new Date("2026-02-01") });
  });
  it("NEG alias null não aceita vazio nem o inverso", async () => {
    const a = banco({ readback: current => [{ ...current, codigoAlternativo: "" }] });
    await rejectedReadback(a, { codigoAlternativo: null });
  });
  it("NEG campo solicitado desconhecido/ignorado não materializado não confirma", async () => {
    const a = banco({ materialize: (_data, old) => old });
    await rejectedReadback(a, { campoNaoPersistido: "SYN" });
  });
});

describe("PRECO_UPDATE_PAYLOAD_READBACK — positivos locais legítimos", () => {
  it("POS payload completo: todos campos solicitados materializados antes de audit/commit", async () => {
    const a = banco(); const initial = structuredClone(a.rows[0]); const data = payload();
    expect(await update(a, data)).toEqual({ success: true, itemAnterior: initial });
    expect(a.rows[0]).toEqual({ ...initial, ...data });
    expect(a.events).toEqual(["lockItem", "lockConvenio", "update", "readback", "audit", "commit"]);
    expect(a.audit).toHaveLength(1); expect(a.rollbacks).toBe(0); expect(a.commits).toBe(1);
    expect(permissions.calls[0].slice(0, 4)).toEqual([42, 8, 7, "editar"]);
    expect(permissions.calls[0][4]).toBe(a);
    expect(a.queries.filter((q: any) => q.sql.includes("SELECT")).every((q: any) => q.sql.includes("FOR UPDATE"))).toBe(true);
    const where = a.queries.find((q: any) => q.sql.startsWith("id ="));
    expect(where.params).toEqual([99, 8, 7]);
    expect(where.sql).toContain("convenioId = ? AND estabelecimentoId = ?");
    expect(JSON.parse(a.audit[0].params.at(-1)).valor).toBe("25.00");
  });
  it.each([
    ["25.0", "25.00"], ["25.0000", 25], [25, "25.00"],
    ["9999999999.99", "9999999999.9900"],
  ])("POS Decimal %j e readback %j são equivalentes sem arredondar", async (value, read) => {
    const a = banco({ readback: current => [{ ...current, valor: read }] });
    expect((await update(a, { valor: value })).success).toBe(true);
    expect(new Decimal(a.rows[0].valor).eq(value)).toBe(true); expect(a.commits).toBe(1);
  });
  it("POS Decimal secundário e inteiros string/number normalizados por tipo da coluna", async () => {
    const a = banco({ readback: current => [{ ...current, id: "99", convenioId: "8", estabelecimentoId: "7", numeroAuxiliares: "2", valorPorteAnestesico: 12.5 }] });
    expect((await update(a, { id: 99, convenioId: 8, estabelecimentoId: 7, numeroAuxiliares: 2, valorPorteAnestesico: "12.50" })).success).toBe(true);
    expect(a.commits).toBe(1);
  });
  it.each(["2026-02-01", "2026-02-01 00:00:00", "2026-02-01T00:00:00.000Z"])(
    "POS vigência Date/string %s mantém normalização de dia existente", async read => {
      const a = banco({ readback: current => [{ ...current, vigenciaInicio: read }] });
      expect((await update(a, { vigenciaInicio: new Date("2026-02-01") })).success).toBe(true);
    });
  it("POS timestamps explícitos Date/string representam mesmo segundo materializado", async () => {
    const a = banco({ readback: current => [{ ...current, createdAt: "2025-12-02 10:00:00", updatedAt: "2026-02-01T11:00:00Z" }] });
    expect((await update(a, { createdAt: new Date("2025-12-02T10:00:00Z"), updatedAt: new Date("2026-02-01T11:00:00Z") })).success).toBe(true);
  });
  it("POS null é limpeza explícita e não ausência", async () => {
    const a = banco({ initial: { codigoAlternativo: "OLD", observacao: "OLD", numeroAuxiliares: 3, valorPorteAnestesico: "10" } });
    expect((await update(a, { codigoAlternativo: null, observacao: null, numeroAuxiliares: null, valorPorteAnestesico: null })).success).toBe(true);
    expect(a.rows[0].codigoAlternativo).toBeNull(); expect(a.rows[0].valorPorteAnestesico).toBeNull();
  });
  it("POS vazio textual permanece vazio; alias e código com zeros são literais", async () => {
    const a = banco();
    expect((await update(a, { codigo: "00025", codigoAlternativo: "ALIAS-25", observacao: "", unidade: "" })).success).toBe(true);
    expect(a.rows[0].codigo).toBe("00025"); expect(a.rows[0].observacao).toBe("");
  });
  it("POS undefined é omissão do Drizzle, não solicitação de null", async () => {
    const a = banco();
    expect((await update(a, { valor: "25.00", codigoAlternativo: undefined, updatedAt: undefined })).success).toBe(true);
    expect(a.rows[0].codigoAlternativo).toBeNull(); expect(a.rows[0].valor).toBe("25.00");
  });
});

describe("Regressão restrita de atualização — autorização e rollback existentes", () => {
  it.each([0, 2])("NEG UPDATE ACK%s continua rejeitado antes de readback/audit", async ack => {
    const a = banco({ updateAck: ack }); const initial = structuredClone(a.rows);
    await expect(update(a)).rejects.toThrow("Escrita não confirmada");
    expect(a.readbacks).toBe(0); conserved(a, initial);
  });
  it.each(["ACK0", "falha"])("NEG audit %s desfaz payload validamente materializado", async mode => {
    const a = banco({ auditAck: mode === "ACK0" ? 0 : 1, failAudit: mode === "falha" }); const initial = structuredClone(a.rows);
    await expect(update(a)).rejects.toThrow(mode === "ACK0" ? "Escrita não confirmada" : "SYN_AUDIT_FAILURE");
    expect(a.readbacks).toBe(1); conserved(a, initial, 1);
  });
  it.each(["comum", "admin permitido"])("NEG GLOBAL %s não autoriza edição manual", async _role => {
    const a = banco({ initial: { estabelecimentoId: null } }); const initial = structuredClone(a.rows);
    await expect(update(a)).rejects.toThrow("governança dedicada");
    expect(permissions.calls).toHaveLength(0); expect(a.updates).toBe(0); conserved(a, initial);
  });
  it("NEG permissão owner hospital/convênio negada antes de escrita", async () => {
    permissions.allowed = false; const a = banco(); const initial = structuredClone(a.rows);
    await expect(update(a)).rejects.toThrow("SYN_PERMISSION_DENIED");
    expect(permissions.calls[0].slice(0, 4)).toEqual([42, 8, 7, "editar"]);
    expect(a.updates).toBe(0); conserved(a, initial);
  });
  it.each([{ lockRows: [] }, { lockRows: [{ id: 8 }, { id: 8 }] }])("NEG lock convênio não único %j", async ({ lockRows }) => {
    const a = banco({ lockRows }); const initial = structuredClone(a.rows);
    await expect(update(a)).rejects.toThrow("Convênio não confirmado");
    expect(a.updates).toBe(0); conserved(a, initial);
  });
  it("NEG sem autor ou sem transação não chega à escrita", async () => {
    const a = banco(); await expect(update(a, { valor: "25" }, 0)).rejects.toThrow("Identidade inválida");
    expect(a.transaction).not.toHaveBeenCalled();
    await expect(update({ execute: vi.fn() })).rejects.toThrow("Transação obrigatória");
  });
});

// Escopo de publicação/create/delete inalterado: regressões só dos helpers reais.
function publicationDb(previous: any[] = []) {
  const a: any = { rows: structuredClone(previous), audit: [], commits: 0, rollbacks: 0, writes: 0, queries: [] };
  a.execute = async (q: any) => {
    const c = compile(q); a.queries.push(c); const s = c.sql, p = c.params;
    if (s.includes("SELECT id FROM convenios")) return [[{ id: 8 }]];
    if (s.includes("SELECT id, tipo")) return [structuredClone(a.rows.filter((r: any) => r.ativo === "sim"))];
    if (s.includes("AND DATE(vigenciaInicio)")) return [[]];
    if (s.includes("SELECT * FROM tabelasPreco WHERE id =")) return [structuredClone(a.rows)];
    if (s.includes("SELECT * FROM tabelasPreco")) return [structuredClone(a.rows.filter((r: any) => r.id >= 101 && r.ativo === "nao"))];
    if (s.includes("SELECT id, codigo, valor")) return [structuredClone(a.rows.filter((r: any) => r.id >= 101))];
    if (s.includes("SELECT id FROM tabelasPreco")) return [a.rows.filter((r: any) => r.id >= 101 && r.ativo === "sim").map((r: any) => ({ id: r.id }))];
    if (s.includes("SELECT ativo FROM tabelasPreco")) return [[{ ativo: a.rows[0].ativo }]];
    if (s.includes("UPDATE tabelasPreco")) {
      a.writes++; const ids = s.includes("WHERE id IN") ? p.slice(0, -2) : [p[0]];
      const matched = a.rows.filter((r: any) => ids.includes(r.id));
      for (const r of matched) r.ativo = s.includes("SET ativo = 'sim'") ? "sim" : "nao";
      return [{ affectedRows: matched.length }];
    }
    if (s.includes("INSERT INTO auditLog")) { a.writes++; a.audit.push(c); return [{ affectedRows: 1 }]; }
    throw new Error(`UNEXPECTED_GOVERNANCE_SQL: ${s}`);
  };
  a.insert = () => ({ values: async (data: any) => {
    a.writes++; const id = 101 + a.rows.filter((r: any) => r.id >= 101).length;
    a.rows.push({ ...data, id, codigoAlternativo: data.codigoAlternativo ?? null });
    return [{ affectedRows: 1, insertId: id }];
  } });
  a.transaction = async (fn: any) => {
    const snapshot = structuredClone({ rows: a.rows, audit: a.audit });
    try { const result = await fn(a); a.commits++; return result; }
    catch (error) { Object.assign(a, snapshot); a.rollbacks++; throw error; }
  };
  return a;
}
const publicationParams = (extra: any = {}) => ({ convenioId: 8, estabelecimentoId: 7, userId: 42, substituir: true,
  itens: [row({ id: undefined, codigo: "NEW", tipo: "procedimentos", procedimentoFonte: "site", vigenciaInicio: new Date("2026-02-01") })], ...extra });
describe("Regressão pertinente — publicação, criar e desativar intactos", () => {
  it("POS publicação local legítima conserva histórico anterior", async () => {
    const a = publicationDb([row()]);
    expect(await publicarTabelaPreco220(a, publicationParams())).toEqual({ inseridos: 1, erros: 0 });
    expect(a.rows[0].ativo).toBe("sim"); expect(a.rows[1].ativo).toBe("sim");
    expect(a.commits).toBe(1); expect(a.audit).toHaveLength(1);
  });
  it.each(["retroativa com sucessor", "fontes mistas não autorizadas"])("NEG publicação %s preserva bloqueio antes de writes", async mode => {
    const previous = row(mode === "retroativa com sucessor" ? { vigenciaInicio: new Date("2026-03-01") } : { tipo: "procedimentos", procedimentoFonte: "preco_portes" });
    const a = publicationDb([previous]);
    await expect(publicarTabelaPreco220(a, publicationParams())).rejects.toThrow("retroativa ou mistura de fontes");
    expect(a.rows).toEqual([previous]); expect(a.writes).toBe(0); expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1);
  });
  it("POS fontes especiais somente quando explicitamente permitidas na publicação existente", async () => {
    const a = publicationDb([row({ tipo: "procedimentos", procedimentoFonte: "preco_portes" })]);
    expect(await publicarTabelaPreco220(a, publicationParams({ permitirFontesProcedimentos: true }))).toEqual({ inseridos: 1, erros: 0 });
    expect(a.commits).toBe(1);
  });
  it("POS criar local e desativar local continuam confirmados, auditados e sob lock", async () => {
    const a = publicationDb();
    expect(await criarItemTabelaPreco220(a, { userId: 42, estabelecimentoId: 7, item: row({ id: undefined }) })).toBe(101);
    expect((await desativarItemTabelaPreco220(a, { id: 101, userId: 42 })).success).toBe(true);
    expect(a.rows[0].ativo).toBe("nao"); expect(a.audit).toHaveLength(2); expect(a.commits).toBe(2);
    expect(a.queries.filter((q: any) => q.sql.includes("SELECT id FROM convenios") && q.sql.includes("FOR UPDATE"))).toHaveLength(2);
  });
  it("NEG desativar GLOBAL permanece bloqueado mesmo com permissão mock de admin", async () => {
    const a = publicationDb([row({ estabelecimentoId: null })]);
    // Leitura de desativação por id, sem modificar o helper de produto.
    const execute = a.execute;
    a.execute = async (q: any) => compile(q).sql.includes("SELECT * FROM tabelasPreco WHERE id =") ? [structuredClone(a.rows)] : execute(q);
    await expect(desativarItemTabelaPreco220(a, { id: 99, userId: 42 })).rejects.toThrow("governança dedicada");
    expect(a.writes).toBe(0); expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1);
  });
});

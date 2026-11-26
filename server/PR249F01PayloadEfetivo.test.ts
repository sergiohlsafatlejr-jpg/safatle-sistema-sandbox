import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import * as XLSX from "xlsx";
import { and, eq, inArray } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { tabelasPreco, type InsertTabelaPreco } from "../drizzle/schema";
import {
  analisarDeltaTabelaPreco, CAMPOS_PAYLOAD_TABELA_PRECO,
  payloadTabelaPrecoIgual, resumirDeltaParaPreview,
} from "./tabelasPrecoDelta";
import { parsePlanilhaTabelaPrecoConvenio } from "./tabelasPrecoImportService";

const permissions = vi.hoisted(() => ({ allowed: true, calls: [] as any[] }));
vi.mock("./recursoGlosaPermissions", () => ({
  exigirConvenioDoEstabelecimento: async (...args: any[]) => {
    permissions.calls.push(args);
    if (!permissions.allowed) throw new Error("PR249F01_PERMISSION_DENIED");
  },
}));
import { publicarTabelaPreco220 } from "./publicarTabelaPreco220";

// Não importa routers/app/SDK reais. Produto, schema, Decimal e SQL são reais;
// persistência e autorização são sintéticas. Executar somente no runner isolado.
const dialect = new MySqlDialect();
const compile = (q: any) => dialect.sqlToQuery(q);
const item = (extra: Partial<InsertTabelaPreco> = {}): InsertTabelaPreco => ({
  convenioId: 12, estabelecimentoId: 7, tipo: "procedimentos", procedimentoFonte: "site",
  codigo: "30101018", codigoAlternativo: "00025", nome: "Procedimento sintético IPASGO",
  valor: "100.00", vigenciaInicio: new Date("2026-11-01T00:00:00Z"),
  porte: "5B", numeroAuxiliares: 1, tipoBeneficiario: "Internação",
  valorPorteAnestesico: "40.00", unidade: "UN", observacao: "Cód. Antigo IPASGO: 00025",
  ...extra,
});
const active = (extra: any = {}) => ({
  ...item(), id: 1, ativo: "sim",
  createdAt: new Date("2026-10-31T10:00:00Z"), updatedAt: new Date("2026-11-01T10:00:00Z"),
  ...extra,
});
const options = { modoIncremental: true, atualizarDivergentesMesmaVigencia: false };
const params = (itens: InsertTabelaPreco[] = [item()], extra: any = {}) => ({
  convenioId: 12, estabelecimentoId: 7, userId: 42, substituir: false,
  itens, modoIncremental: true, ...extra,
});

type DbOptions = {
  corrupt?: (row: any) => any;
  failAudit?: boolean;
  insertAck?: number;
  publishAck?: number;
};
function banco(inicial: any[] = [], opts: DbOptions = {}) {
  let nextId = 1001;
  const a: any = {
    rows: structuredClone(inicial), audit: [] as any[], queries: [] as any[], events: [] as string[],
    commits: 0, rollbacks: 0, writes: 0, activationAttempts: 0, auditAttempts: 0,
  };
  a.execute = async (q: any) => {
    const c = compile(q); a.queries.push(c); const s = c.sql, p = c.params;
    if (s.includes("SELECT id FROM convenios")) {
      a.events.push("lock");
      expect(s).toContain("FOR UPDATE"); expect(p).toEqual([12, 7]);
      return [[{ id: 12 }]];
    }
    if (s.includes("SELECT id, tipo")) {
      a.events.push("ativos");
      expect(a.events[0]).toBe("lock");
      const columns = s.slice("SELECT ".length, s.indexOf(" FROM tabelasPreco")).split(",").map(x => x.trim());
      const selected = a.rows.filter((r: any) => r.convenioId === p[0] &&
        r.estabelecimentoId === p[1] && r.ativo === "sim" && p.slice(2).includes(r.tipo));
      // Projeção real: campos esquecidos no SELECT não vazam do estado físico.
      return [selected.map((r: any) => Object.fromEntries(columns.map(k => [k, structuredClone(r[k])])) )];
    }
    if (s.includes("SELECT * FROM tabelasPreco") || s.includes("SELECT id FROM tabelasPreco")) {
      const ids = p.slice(0, -2).map(Number), convenio = p.at(-2), hospital = p.at(-1);
      const staged = s.includes("ativo = 'nao'");
      const selected = a.rows.filter((r: any) => ids.includes(Number(r.id)) && r.convenioId === convenio &&
        r.estabelecimentoId === hospital && r.ativo === (staged ? "nao" : "sim"));
      if (staged) {
        a.events.push("readback");
        return [selected.map((r: any) => opts.corrupt ? opts.corrupt(structuredClone(r)) : structuredClone(r))];
      }
      return [selected.map((r: any) => ({ id: r.id }))];
    }
    if (s.includes("UPDATE tabelasPreco")) {
      a.writes++;
      const activate = s.includes("SET ativo = 'sim'");
      if (activate) a.activationAttempts++;
      a.events.push(activate ? "ativar" : "desativar");
      const ids = p.slice(0, -2).map(Number);
      const matched = a.rows.filter((r: any) => ids.includes(Number(r.id)) && r.convenioId === p.at(-2) &&
        r.estabelecimentoId === p.at(-1) && r.ativo === (activate ? "nao" : "sim"));
      for (const r of matched) r.ativo = activate ? "sim" : "nao";
      return [{ affectedRows: activate ? opts.publishAck ?? matched.length : matched.length }];
    }
    if (s.includes("INSERT INTO auditLog")) {
      a.writes++; a.auditAttempts++; a.events.push("audit");
      if (opts.failAudit) throw new Error("PR249F01_AUDIT_FAILURE");
      a.audit.push(c); return [{ affectedRows: 1 }];
    }
    throw new Error(`PR249F01_UNEXPECTED_SQL: ${s}`);
  };
  a.insert = () => ({ values: async (data: any) => {
    a.writes++; a.events.push("insert"); const id = data.id ?? nextId++;
    const defaults = Object.fromEntries([
      "procedimentoFonte", "codigoAlternativo", "porte", "numeroAuxiliares", "tipoBeneficiario",
      "valorPorteAnestesico", "unidade", "observacao",
    ].map(k => [k, null]));
    const defined = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    a.rows.push({ ...defaults, createdAt: new Date("2026-11-25T00:00:00Z"),
      updatedAt: new Date("2026-11-25T00:00:00Z"), ...defined, id });
    return [{ affectedRows: opts.insertAck ?? 1, insertId: id }];
  } });
  a.transaction = vi.fn(async (fn: any) => {
    const snapshot = structuredClone({ rows: a.rows, audit: a.audit });
    try { const out = await fn(a); a.commits++; return out; }
    catch (e) { Object.assign(a, snapshot); a.rollbacks++; throw e; }
  });
  return a;
}
beforeEach(() => { permissions.allowed = true; permissions.calls = []; });

const alterations: [string, Partial<InsertTabelaPreco>][] = [
  ["anestesia", { valorPorteAnestesico: "60.00" }], ["auxiliares", { numeroAuxiliares: 2 }],
  ["porte", { porte: "6B" }], ["nome", { nome: "Descrição corrigida sintética" }],
  ["unidade", { unidade: "ML" }], ["observação", { observacao: "Cobertura corrigida sintética" }],
  ["fonte", { procedimentoFonte: "dados_completo" }], ["beneficiário", { tipoBeneficiario: "Ambulatorial" }],
  ["alias", { codigoAlternativo: "00026" }], ["alias vazio literal", { codigoAlternativo: "" }],
  ["espaço persistido", { codigo: "30101018 " }], ["limpeza null", { valorPorteAnestesico: null }],
  ["auxiliar zero", { numeroAuxiliares: 0 }], ["observação vazia", { observacao: "" }],
  ["vigência mesmo dia, hora distinta", { vigenciaInicio: new Date("2026-11-01T12:00:00Z") }],
];

describe("PR249F01 — delta de todo payload efetivo", () => {
  it.each(alterations)("%s alterado nunca é inalterado; requer substituição na mesma data", (_name, change) => {
    const delta = analisarDeltaTabelaPreco([item(change)], [active()], options);
    expect(delta.inalterados).toHaveLength(0); expect(delta.divergentesMesmaVigencia).toHaveLength(1);
    expect(delta.itensParaPublicar).toEqual([]); expect(delta.idsParaDesativar).toEqual([]);
    expect(resumirDeltaParaPreview(delta)).toMatchObject({ inalterados: 0, divergentesMesmaVigencia: 1 });
    const confirmed = analisarDeltaTabelaPreco([item(change)], [active()], { ...options, atualizarDivergentesMesmaVigencia: true });
    expect(confirmed.itensParaPublicar).toEqual([item(change)]); expect(confirmed.idsParaDesativar).toEqual([1]);
  });
  it.each(["100.01", "100.05"])("valor principal %s mantém diferença exata de 0.01/0.05", valor => {
    expect(analisarDeltaTabelaPreco([item({ valor })], [active()], options).divergentesMesmaVigencia).toHaveLength(1);
  });
  it.each(["40.01", "40.05", "40.0001"])("anestesia %s nunca aproxima por tolerância ou arredondamento", value => {
    expect(payloadTabelaPrecoIgual(item(), active({ valorPorteAnestesico: value }))).toBe(false);
  });
  it("equivalência Decimal e inteiro string/number preserva no-op sem tolerância", () => {
    const delta = analisarDeltaTabelaPreco([item()], [active({ valor: "100.0000", valorPorteAnestesico: 40,
      numeroAuxiliares: "1", convenioId: "12", estabelecimentoId: "7", vigenciaInicio: "2026-11-01 00:00:00" })], options);
    expect(delta.inalterados).toHaveLength(1); expect(delta.itensParaPublicar).toEqual([]);
  });
  it("undefined nullable materializa NULL, mas leitura incompleta não confirma igualdade", () => {
    const nullable = item({ observacao: undefined, numeroAuxiliares: undefined });
    expect(payloadTabelaPrecoIgual(nullable, active({ observacao: null, numeroAuxiliares: null }))).toBe(true);
    const incomplete = active(); delete incomplete.observacao;
    expect(payloadTabelaPrecoIgual(item({ observacao: null }), incomplete)).toBe(false);
    expect(payloadTabelaPrecoIgual(item({ observacao: null }), active({ observacao: "" }))).toBe(false);
  });
  it.each([false, "", "NaN", "Infinity"])("financeiro lido inválido %j é fail-closed", valor => {
    expect(payloadTabelaPrecoIgual(item(), active({ valorPorteAnestesico: valor }))).toBe(false);
  });
  it("defaults gerados não mudam payload, metadados explícitos mudados não viram no-op", () => {
    expect(payloadTabelaPrecoIgual(item(), active({ createdAt: new Date("2026-01-01"), updatedAt: new Date("2026-02-01") }))).toBe(true);
    expect(payloadTabelaPrecoIgual(item({ createdAt: new Date("2026-01-01") }), active())).toBe(false);
    expect(payloadTabelaPrecoIgual(item({ updatedAt: new Date("2026-01-01") }), active())).toBe(false);
  });
});

describe("PR249F01 — writer com projeção SQL-aware e atomicidade", () => {
  it.each(["100.01", "100.05"])("writer preserva alteração exata de valor principal para %s", async valor => {
    const a = banco([active()]);
    await expect(publicarTabelaPreco220(a, params([item({ valor })]))).rejects.toThrow("já existe nessa vigência");
    expect(a.writes).toBe(0);
    expect((await publicarTabelaPreco220(a, params([item({ valor })], { substituir: true }))).atualizadosMesmaVigencia).toBe(1);
    expect(a.rows.find((r: any) => r.id === 1001).valor).toBe(valor);
  });
  it.each(alterations)("writer detecta %s mesmo com principal estável antes de qualquer escrita", async (_name, change) => {
    const a = banco([active()]); const snapshot = structuredClone(a.rows);
    await expect(publicarTabelaPreco220(a, params([item(change)]))).rejects.toThrow("Preço/alias já existe nessa vigência");
    expect(a.writes).toBe(0); expect(a.rows).toEqual(snapshot); expect(a.commits).toBe(0);
  });
  it("correção auxiliar confirmada persiste integralmente e preserva outros códigos, hospitais e histórico", async () => {
    const initial = [active(), active({ id: 2, codigo: "OUTRO", codigoAlternativo: null }),
      active({ id: 3, estabelecimentoId: 8 }), active({ id: 4, convenioId: 13 }),
      active({ id: 5, vigenciaInicio: new Date("2026-10-01") })];
    const corrected = item({ valorPorteAnestesico: "60.00", numeroAuxiliares: 2, porte: "6B", nome: "Descrição corrigida sintética" });
    const a = banco(initial);
    const result = await publicarTabelaPreco220(a, params([corrected], { substituir: true }));
    expect(result).toMatchObject({ inseridos: 1, atualizadosMesmaVigencia: 1, ignoradosInalterados: 0 });
    expect(a.rows.find((r: any) => r.id === 1).ativo).toBe("nao");
    expect(a.rows.filter((r: any) => r.id >= 2 && r.id <= 5).every((r: any) => r.ativo === "sim")).toBe(true);
    expect(a.rows.find((r: any) => r.id === 1001)).toMatchObject({ ...corrected, ativo: "sim" });
    expect(a.events.indexOf("readback")).toBeLessThan(a.events.indexOf("desativar"));
    expect(permissions.calls[0].slice(0, 4)).toEqual([42, 12, 7, "editar"]);
    const before = a.writes;
    expect(await publicarTabelaPreco220(a, params([corrected]))).toMatchObject({ inseridos: 0, ignoradosInalterados: 1 });
    expect(a.writes).toBe(before);
    const select = a.queries.find((q: any) => q.sql.includes("SELECT id, tipo"));
    for (const field of CAMPOS_PAYLOAD_TABELA_PRECO) expect(select.sql.slice(0, select.sql.indexOf("FROM"))).toContain(field);
  });
  it("planilha IPASGO real: mudança financeira auxiliar passa do parser ao delta e writer", async () => {
    const workbook = (anestesia: string, aux: number, porte: string) => {
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
        ["CODIGO_NOVO_VALIDO", "CODIGO_ANTIGO_VALIDO", "DESCRICAO_TUSS_E_PROPRIA", "VALOR_TOTAL_PROCEDIMENTO_AMBULATORIAL",
          "VALOR_TOTAL_PROCEDIMENTO_INTERNACAO", "QTD_AUXILIARES", "PORTE_ANESTESICO", "VALOR_P_ANEST_AMBULATORIAL",
          "VALOR_P_ANEST_INTERNACAO", "INICIO_VIGENCIA"],
        ["30101018", "00025", "Procedimento sintético IPASGO", "100,00", "100,00", aux, porte, anestesia, anestesia, "01/11/2026"],
      ]), "TGE"); return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    };
    const parse = (buffer: Buffer) => parsePlanilhaTabelaPrecoConvenio({ buffer, formatoArquivo: "excel", tipoSelecionado: "procedimentos",
      modeloImportador: "ipasgo", modalidadeProcedimentoIpasgo: "internacao" });
    const original = await parse(workbook("40,00", 1, "5B")); const corrected = await parse(workbook("40,05", 2, "6B"));
    expect(original.erros).toEqual([]); expect(corrected.erros).toEqual([]); expect(corrected.itens).toHaveLength(1);
    const previous = active(original.itens[0]); const incoming = { ...corrected.itens[0], convenioId: 12, estabelecimentoId: 7 };
    const a = banco([previous]);
    await expect(publicarTabelaPreco220(a, params([incoming]))).rejects.toThrow("já existe nessa vigência");
    expect((await publicarTabelaPreco220(a, params([incoming], { substituir: true }))).atualizadosMesmaVigencia).toBe(1);
    expect(a.rows.find((r: any) => r.id === 1001)).toMatchObject({ valor: "100.00", valorPorteAnestesico: "40.05", numeroAuxiliares: 2, porte: "6B" });
  });
  it.each(["retroatividade", "fontes", "alias", "permissão", "audit", "ACK"])("preserva gate positivo: %s", async gate => {
    const initial = gate === "retroatividade" ? [active({ vigenciaInicio: new Date("2026-12-01") })]
      : gate === "fontes" ? [active({ procedimentoFonte: "preco_portes" })]
      : gate === "alias" ? [active({ codigo: "OUTRO", codigoAlternativo: "30101018" })] : [active()];
    const a = banco(initial, { failAudit: gate === "audit", publishAck: gate === "ACK" ? 0 : undefined });
    permissions.allowed = gate !== "permissão";
    await expect(publicarTabelaPreco220(a, params([item({ valorPorteAnestesico: "40.01" })], { substituir: true }))).rejects.toThrow();
    expect(a.rows).toEqual(initial); expect(a.audit).toEqual([]); expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1);
  });
});

const corruptions: [string, any][] = [
  ["convenioId", 13], ["estabelecimentoId", 8], ["tipo", "taxas"], ["procedimentoFonte", "dados_completo"],
  ["codigo", "30101019"], ["codigoAlternativo", "25"], ["nome", "Nome truncado"], ["valor", "100.01"],
  ["vigenciaInicio", new Date("2026-11-01T00:00:01Z")], ["porte", "6B"], ["numeroAuxiliares", 2],
  ["tipoBeneficiario", "Ambulatorial"], ["valorPorteAnestesico", "40.01"], ["unidade", "ML"],
  ["observacao", "Observação perdida"], ["ativo", "sim"],
];
describe.each([false, true])("PR249F01/O02 — readback integral, incremental=%s", modoIncremental => {
  it.each(corruptions)("corrupção pós-ACK em %s aborta antes de ativar/auditar", async (field, value) => {
    const a = banco([], { corrupt: row => ({ ...row, [field]: value }) });
    await expect(publicarTabelaPreco220(a, params([item()], { modoIncremental }))).rejects.toThrow("Dados do staging divergentes");
    expect(a.rows).toEqual([]); expect(a.audit).toEqual([]); expect(a.commits).toBe(0); expect(a.rollbacks).toBe(1);
    expect(a.activationAttempts).toBe(0); expect(a.auditAttempts).toBe(0);
  });
  it.each(CAMPOS_PAYLOAD_TABELA_PRECO)("campo %s omitido no readback nunca confirma", async field => {
    const a = banco([], { corrupt: row => { delete row[field]; return row; } });
    await expect(publicarTabelaPreco220(a, params([item()], { modoIncremental }))).rejects.toThrow("Dados do staging divergentes");
    expect(a.commits).toBe(0); expect(a.activationAttempts).toBe(0);
  });
  it.each(["createdAt", "updatedAt"] as const)("metadado explícito %s corrompido aborta staging", async field => {
    const a = banco([], { corrupt: row => ({ ...row, [field]: new Date("2026-11-25T00:00:01Z") }) });
    await expect(publicarTabelaPreco220(a, params([item({ [field]: new Date("2026-11-25T00:00:00Z") })],
      { modoIncremental }))).rejects.toThrow("Dados do staging divergentes");
    expect(a.commits).toBe(0); expect(a.activationAttempts).toBe(0);
  });
  it("NULL solicitado não aceita vazio; zero auxiliar legítimo é preservado", async () => {
    const a = banco([], { corrupt: row => ({ ...row, observacao: "" }) });
    await expect(publicarTabelaPreco220(a, params([item({ observacao: null })], { modoIncremental }))).rejects.toThrow("Dados do staging divergentes");
    const b = banco();
    expect((await publicarTabelaPreco220(b, params([item({ observacao: undefined, numeroAuxiliares: 0 })], { modoIncremental }))).inseridos).toBe(1);
    expect(b.rows[0].numeroAuxiliares).toBe(0); expect(b.rows[0].observacao).toBeNull();
  });
});

describe("PR249F01/O01 — confirmação literal de múltiplos dias", () => {
  const multi = () => [item(), item({ codigo: "30101019", codigoAlternativo: null, vigenciaInicio: new Date("2026-11-02") })];
  it.each([
    ["2026-11-01", "2026-11-02", "NAO_E_DATA"], ["2026-11-01", "2026-11-02", "2026-11-01"],
    ["2026-11-01T00:00:00Z", "2026-11-02"], ["2026-11-01", "2026-11-02", "2026-02-30"],
    ["2026-11-01"], ["2026-11-01", "2026-11-03"], ["2026-11-01 ", "2026-11-02"],
  ])("rejeita sem descartar/normalizar entradas: %j", async (...datas) => {
    const a = banco();
    await expect(publicarTabelaPreco220(a, params(multi(), { permitirMultiplasVigencias: true, vigenciasConfirmadas: datas }))).rejects.toThrow("Vigências confirmadas divergem");
    expect(a.transaction).not.toHaveBeenCalled(); expect(a.writes).toBe(0);
  });
  it("lista fornecida com data única também rejeita inválidos/duplicados sem writes", async () => {
    for (const datas of [["2026-11-01", "NAO_E_DATA"], ["2026-11-01", "2026-11-01"]]) {
      const a = banco();
      await expect(publicarTabelaPreco220(a, params([item()], { vigenciasConfirmadas: datas }))).rejects.toThrow("Vigências confirmadas divergem");
      expect(a.transaction).not.toHaveBeenCalled(); expect(a.writes).toBe(0);
    }
  });
  it("lista exata sem duplicata permite ordem diversa, mantendo atomicidade e datas finais", async () => {
    const a = banco();
    expect(await publicarTabelaPreco220(a, params(multi(), { permitirMultiplasVigencias: true,
      vigenciasConfirmadas: ["2026-11-02", "2026-11-01"] }))).toMatchObject({ inseridos: 2, datasPublicadas: ["2026-11-01", "2026-11-02"] });
    expect(a.commits).toBe(1);
  });
});

// Extrai só o callback real do preview via AST: não importa os efeitos colaterais
// de routers.ts nem copia sua implementação. Stub de parse/persistência explícito.
function callbackPreviewReal(dependencies: Record<string, any>) {
  const source = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
  const file = ts.createSourceFile("routers.ts", source, ts.ScriptTarget.Latest, true);
  let callback: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === "previsualizarArquivo" &&
      ts.isCallExpression(node.initializer)) callback = node.initializer.arguments[0];
    ts.forEachChild(node, visit);
  };
  visit(file); if (!callback) throw new Error("PR249F01_PREVIEW_CALLBACK_NOT_FOUND");
  const output = ts.transpileModule(`const handler = ${callback.getText(file)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return new Function(...Object.keys(dependencies), `${output}\nreturn handler;`)(...Object.values(dependencies));
}
describe("PR249F01 — projeção do callback real do router preview", () => {
  it("preview de alteração auxiliar usa todos os campos ativos, escopo e resumo real", async () => {
    let projected: any;
    const parsed: any = { itens: [item({ valorPorteAnestesico: "40.05", numeroAuxiliares: 2, porte: "6B" })],
      erros: [], duplicadosNaMesmaVigencia: [], colisoesAliasNoStaging: [] };
    const callback = callbackPreviewReal({
      parsePlanilhaTabelaPrecoConvenio: async () => parsed,
      exigirConvenioDoEstabelecimento: async (...args: any[]) => { expect(args).toEqual([42, 12, 7, "visualizar"]); },
      db: { getDb: async () => ({ select: (fields: any) => {
        projected = fields;
        return { from: () => ({ where: (condition: any) => {
          expect(compile(condition).params).toEqual([12, 7, "sim", "procedimentos"]);
          return [Object.fromEntries(Object.keys(fields).map(k => [k, active()[k]]))];
        } }) };
      } }) }, tabelasPreco, and, eq, inArray, analisarDeltaTabelaPreco, resumirDeltaParaPreview,
    });
    const result = await callback({ input: { convenioId: 12, estabelecimentoId: 7, tipo: "procedimentos",
      conteudo: "", formatoArquivo: "excel", modoAtualizacao: "incremental" }, ctx: { user: { id: 42 } } });
    expect(Object.keys(projected)).toEqual(expect.arrayContaining([...CAMPOS_PAYLOAD_TABELA_PRECO]));
    expect(result.resumoDelta).toMatchObject({ inalterados: 0, divergentesMesmaVigencia: 1 });
  });
});

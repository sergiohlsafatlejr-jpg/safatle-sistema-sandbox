import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as orm from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { convenios, lotesRecurso, recursosGlosa } from "../drizzle/schema";
import * as consumo182 from "./contratosDossieIssue182Consumo";

const h = vi.hoisted(() => ({ db: null as any }));
vi.mock("./db", async importOriginal => ({ ...await importOriginal<any>(), getDb: async () => h.db }));
vi.mock("mysql2/promise", () => ({ createPool: () => { throw new Error("Banco real proibido"); } }));
vi.mock("./storage", () => ({ storageGet: () => { throw new Error("Storage proibido"); } }));
import { salvarJustificativaDemonstrativo } from "./faturamentoUnificadoService";
import { getDetalhesLoteRecurso, getRecursosLoteParaExportacao } from "./db";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const dialect = new MySqlDialect();
const lote = { id: 88, estabelecimentoId: 7, convenioId: 8, status: "enviado", xmlUrl: null };
function chain(result: unknown[]) {
  const q: any = { from: () => q, where: () => q, orderBy: () => q, limit: async () => result,
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject) };
  return q;
}

// Mesma engine sintética em memória do repro independente; nunca banco físico.
function memory() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE demonstrativo (
    id INTEGER PRIMARY KEY, estabelecimentoId INTEGER, convenio_id INTEGER,
    numero_guia TEXT, nome_beneficiario TEXT, carteira_beneficiario TEXT,
    data_execucao TEXT, data_referencia TEXT, data_pagamento TEXT,
    valor_glosa TEXT, valor_pago TEXT, valor_recurso TEXT, protocolo TEXT,
    sequencial_item INTEGER, erro_tiss TEXT, codigo_glosa TEXT,
    justificativa_recurso TEXT, classificacao_motivo TEXT,
    codigo_item TEXT, descricao_item TEXT, recurso_status TEXT,
    glosa_aceita INTEGER, classificacao_glosa TEXT, quantidade TEXT,
    recurso_id INTEGER, glosa_aceita_por TEXT, glosa_aceita_em TEXT,
    motivo_aceite TEXT, data_aceite TEXT
  )`);
  db.exec(`INSERT INTO demonstrativo (id, estabelecimentoId, convenio_id, numero_guia,
    codigo_item, data_execucao, valor_glosa, valor_pago, valor_recurso,
    justificativa_recurso, classificacao_motivo, recurso_id, recurso_status,
    glosa_aceita, classificacao_glosa, quantidade) VALUES
    (11,7,8,'GUIA-SINTETICA','ITEM-SINTETICO','2026-01-01','10.00','0.00','10.00',
     'Defesa anterior','Orientacao anterior',88,'recurso_enviado',0,'recursar','1')`);
  return db;
}
function adapter(db: InstanceType<typeof DatabaseSync>, selects: unknown[][]) {
  return {
    select: vi.fn(() => chain(selects.shift() ?? [])),
    execute: vi.fn(async (query: any) => {
      const built = dialect.sqlToQuery(query);
      if (built.sql.trim().startsWith("UPDATE demonstrativo"))
        return [{ affectedRows: Number(db.prepare(built.sql).run(...built.params).changes) }];
      if (/FROM demonstrativo(?: d)?\b/.test(built.sql) && !built.sql.includes("conciliados_automatico"))
        return [db.prepare(built.sql).all(...built.params)];
      if (built.sql.includes("conciliados_automatico")) return [[]];
      throw new Error("SQL fora do recorte R1");
    }),
  };
}
afterEach(() => { h.db = null; vi.clearAllMocks(); });

describe("PR194 R1 — funções reais de salvar/exportar", () => {
  it.each(["recurso_enviado", "recurso_deferido", "recurso_indeferido"])("defesa apagada não revive; preserva FK/estado %s e orientação", async status => {
    const db = memory();
    try {
      db.prepare("UPDATE demonstrativo SET recurso_status=? WHERE id=11").run(status);
      const fake = adapter(db, [[lote], [], [{ id: 8, nome: "Convenio sintetico" }]]);
      h.db = fake;
      await salvarJustificativaDemonstrativo(11, "Defesa manual nova que sera apagada", "demo", 7);
      await salvarJustificativaDemonstrativo(11, "", "demo", 7);
      const row = db.prepare("SELECT * FROM demonstrativo WHERE id=11").get()!;
      expect(row).toMatchObject({ justificativa_recurso: "", classificacao_motivo: "Defesa manual nova que sera apagada",
        classificacao_glosa: "recursar", glosa_aceita: 0, recurso_id: 88, recurso_status: status, valor_recurso: "10.00" });
      const result = await getRecursosLoteParaExportacao(88, fake);
      expect(result?.recursos).toHaveLength(1);
      expect(result!.recursos[0]).toMatchObject({ fonte: "demonstrativo", justificativaPagamento: "", status });
      expect(result!.recursos[0].descricaoRecurso).not.toContain("Defesa manual nova");
    } finally { db.close(); }
  });
  it("limpeza em aceita não apaga decisão/flags/motivo e lote continua bloqueado", async () => {
    const db = memory();
    try {
      db.exec("UPDATE demonstrativo SET glosa_aceita=1, classificacao_glosa='aceitar', motivo_aceite='Aceite sintetico', valor_recurso='0.00'");
      const fake = adapter(db, [[lote]]); h.db = fake;
      await salvarJustificativaDemonstrativo(11, "", "demo", 7);
      expect(db.prepare("SELECT * FROM demonstrativo").get()).toMatchObject({ justificativa_recurso: "", glosa_aceita: 1,
        classificacao_glosa: "aceitar", classificacao_motivo: "Orientacao anterior", motivo_aceite: "Aceite sintetico",
        valor_recurso: "0.00", recurso_id: 88, recurso_status: "recurso_enviado" });
      await expect(getRecursosLoteParaExportacao(88, fake)).rejects.toThrow("Lote contém glosas aceitas");
      expect(fake.execute).toHaveBeenCalledTimes(2); // UPDATE explícito e preflight; nenhum fallback.
    } finally { db.close(); }
  });
  it("limpeza fora do hospital não modifica a defesa nem FK/status", async () => {
    const db = memory();
    try {
      h.db = adapter(db, []);
      await salvarJustificativaDemonstrativo(11, "", "demo", 99);
      expect(db.prepare("SELECT * FROM demonstrativo").get()).toMatchObject({ justificativa_recurso: "Defesa anterior",
        classificacao_motivo: "Orientacao anterior", recurso_id: 88, recurso_status: "recurso_enviado" });
    } finally { db.close(); }
  });
  it("NULL não é remoção aceita pelo salvamento string: rejeita antes de escrita", async () => {
    const db = memory();
    try {
      const fake = adapter(db, []); h.db = fake;
      await expect(salvarJustificativaDemonstrativo(11, null as any, "demo", 7)).rejects.toThrow();
      expect(fake.execute).not.toHaveBeenCalled();
      expect(db.prepare("SELECT justificativa_recurso FROM demonstrativo").get()!.justificativa_recurso).toBe("Defesa anterior");
    } finally { db.close(); }
  });
});

// Filas sem dbOverride e XML usam fonte AST real em VM, sem importar conexão.
// XML executa só prefixo protegido ATÉ os itens, antes de metadados/artefato/envio.
const dbFile = new URL("./db.ts", import.meta.url);
const source = readFileSync(dbFile, "utf8");
const ast = ts.createSourceFile(dbFile.pathname, source, ts.ScriptTarget.Latest, true);
function functionNode(name: string): ts.FunctionDeclaration {
  const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (!node || !ts.isFunctionDeclaration(node)) throw new Error("Função real ausente: " + name);
  return node;
}
function isolated(text: string, globals: Record<string, unknown>) {
  const module = { exports: {} as any };
  const js = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, { module, exports: module.exports, ...globals }, { timeout: 5000 });
  return module.exports;
}
const xmlNode = functionNode("gerarXmlsRecursoGlosaPorProtocolo");
const statements = [...xmlNode.body!.statements];
const end = statements.findIndex(n => ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(ast) === "[convenio]"));
if (end < 1) throw new Error("Limite protegido XML ausente");
const xmlPrefix = xmlNode.getText(ast).slice(0, xmlNode.body!.getStart(ast) - xmlNode.getStart(ast)) +
  "{\n" + statements.slice(0, end).map(n => n.getText(ast)).join("\n") + "\nreturn recursosDoLote;\n}";
let justifyDecl: ts.VariableStatement | undefined, justifyLimit: ts.IfStatement | undefined, tagExpression: ts.Expression | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === "justificativa" && d.initializer?.getText(ast).includes("recurso.justificativaRecurso"))) justifyDecl = node;
  if (ts.isIfStatement(node) && node.expression.getText(ast) === "justificativa.length > 150") justifyLimit = node;
  if (ts.isTemplateExpression(node)) {
    let preceding = node.head.text;
    for (const span of node.templateSpans) {
      if (preceding.endsWith("<ans:justificativaItem>") && span.literal.text.startsWith("</ans:justificativaItem>")) tagExpression = span.expression;
      preceding = span.literal.text;
    }
  }
  ts.forEachChild(node, visit);
}
visit(xmlNode);
if (!justifyDecl || !justifyLimit || !tagExpression) throw new Error("Campo XML real ausente");
const escapeXml = isolated("export " + functionNode("escapeXml").getText(ast), {}).escapeXml;
const xmlField = isolated("export function campo(recurso: any) {\n" + justifyDecl.getText(ast) + "\n" + justifyLimit.getText(ast) + "\nreturn " + tagExpression.getText(ast) + ";\n}", { escapeXml }).campo;
function consumers(fake: any) {
  const globals = { ...orm, ...consumo182, convenios, lotesRecurso, recursosGlosa, getDb: async () => fake };
  const guard = isolated("export " + functionNode("exigirLoteDemonstrativoSemAceites194").getText(ast), globals).exigirLoteDemonstrativoSemAceites194;
  return {
    getRecursosAgrupadosPorConvenio: isolated(functionNode("getRecursosAgrupadosPorConvenio").getText(ast), globals).getRecursosAgrupadosPorConvenio,
    getRecursosDoConvenio: isolated(functionNode("getRecursosDoConvenio").getText(ast), globals).getRecursosDoConvenio,
    xml: isolated(xmlPrefix, { ...globals, exigirLoteDemonstrativoSemAceites194: guard }).gerarXmlsRecursoGlosaPorProtocolo,
  };
}

describe("PR194 R1 — cinco projeções SQL reais, NULL distinto de vazio", () => {
  it.each([
    { defesa: null, motivo: " Orientacao existente ", esperado: "Orientacao existente" },
    { defesa: "", motivo: "Defesa apagada copiada", esperado: "" },
    { defesa: "   ", motivo: "Defesa apagada copiada", esperado: "" },
    { defesa: " Defesa manual atual ", motivo: "Orientacao diferente", esperado: "Defesa manual atual" },
    { defesa: null, motivo: null, esperado: null },
    { defesa: null, motivo: "   ", esperado: null },
  ])("defesa=$defesa motivo=$motivo", async ({ defesa, motivo, esperado }) => {
    const db = memory();
    try {
      db.prepare("UPDATE demonstrativo SET justificativa_recurso=?, classificacao_motivo=?").run(defesa, motivo);
      const detailsFake = adapter(db, [[lote], [], [{ id: 8, nome: "Sintetico" }], [{ id: 7, nome: "Sintetico" }]]);
      expect((await getDetalhesLoteRecurso(88, detailsFake))!.itens[0].justificativa).toBe(esperado);
      const exportFake = adapter(db, [[lote], [], [{ id: 8, nome: "Sintetico" }]]);
      expect((await getRecursosLoteParaExportacao(88, exportFake))!.recursos[0].justificativaPagamento).toBe(esperado ?? "");
      const xmlFake = adapter(db, [[lote]]);
      const xmlItems = await consumers(xmlFake).xml(88);
      expect(xmlItems).toHaveLength(1);
      expect(xmlItems[0].justificativaRecurso).toBe(esperado);
      expect(xmlField(xmlItems[0])).toBe(esperado ?? "");
      expect(xmlFake.select).toHaveBeenCalledTimes(1); // Sem convênio/artefato: só prefixo.
      // Filas operacionais exigem recurso_criado sem FK; preservam esses filtros reais.
      db.exec("UPDATE demonstrativo SET recurso_id=NULL, recurso_status='recurso_criado'");
      const groupedFake = adapter(db, [[{ id: 8, nome: "Sintetico" }]]);
      expect((await consumers(groupedFake).getRecursosAgrupadosPorConvenio({ estabelecimentoId: 7 }))[0].recursos[0].justificativa).toBe(esperado);
      const queueFake = adapter(db, []);
      expect((await consumers(queueFake).getRecursosDoConvenio({ estabelecimentoId: 7, convenioId: 8 }))[0].justificativa).toBe(esperado);
      expect(db.prepare("SELECT justificativa_recurso, classificacao_motivo FROM demonstrativo").get()).toMatchObject({ justificativa_recurso: defesa, classificacao_motivo: motivo });
      for (const fake of [detailsFake, exportFake, xmlFake, groupedFake, queueFake]) {
        for (const [input] of fake.execute.mock.calls) expect(dialect.sqlToQuery(input).sql.trim()).toMatch(/^SELECT\b/);
      }
    } finally { db.close(); }
  });
  it.each([{ glosa: 1, decisao: "recursar" }, { glosa: 0, decisao: "aceitar" }, { glosa: 0, decisao: "auto_aceitar" }])("XML aceita $glosa/$decisao bloqueia antes de fallback", async ({ glosa, decisao }) => {
    const db = memory();
    try {
      db.prepare("UPDATE demonstrativo SET justificativa_recurso='', glosa_aceita=?, classificacao_glosa=?").run(glosa, decisao);
      const fake = adapter(db, [[lote]]);
      await expect(consumers(fake).xml(88)).rejects.toThrow("Lote contém glosas aceitas");
      expect(fake.execute).toHaveBeenCalledTimes(1);
      expect(fake.select).toHaveBeenCalledTimes(1);
    } finally { db.close(); }
  });
});

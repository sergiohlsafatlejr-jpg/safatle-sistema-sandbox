/** QA física, exclusivamente loopback/sintética. Não usa DATABASE_URL, não remove estruturas. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { sql } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { ipasgoAcima800Sql } from "../../server/fabricaAuditoriaExternaAmbulatorial";

if (!process.argv.includes("--local-synthetic")) throw new Error("Requer --local-synthetic; destino fixo 127.0.0.1:14000.");
const base = "6f40c9c4cb3a965498ab9f3f99c545a41e504864";
const original = execFileSync("git", ["show", `${base}:server/fabricaAuditoriaExternaAmbulatorial.ts`], { encoding: "utf8" });
const originalFunction = original.match(/export function ipasgoAcima800Sql\(alias: string\) \{[\s\S]*?\n\}/)?.[0];
assert(originalFunction, "Função original não encontrada");
// Executa somente função SQL histórica versionada; nenhuma conexão/dado do produto.
const oldSql = new Function("sql", `return (${originalFunction.replace("export ", "").replace(/: string/g, "")});`)(sql);
const dialect = new MySqlDialect();
const old = dialect.sqlToQuery(oldSql("fc")).sql;
const next = dialect.sqlToQuery(ipasgoAcima800Sql("fc")).sql;
type Credential = { hospital: number | null; ans: string | null; ativo?: string };
type Case = { nome: string; ans: string | null; hospital?: number | null; credentials: Credential[] };
const cases: Case[] = [
  { nome: "cadastro_ipasgo", ans: "417548", credentials: [] },
  { nome: "cadastro_zeros_espacos", ans: " 00417548 ", credentials: [] },
  { nome: "cadastro_outro", ans: "12345", credentials: [] },
  { nome: "cadastro_nulo", ans: null, credentials: [] },
  { nome: "global_ipasgo", ans: null, credentials: [{ hospital: null, ans: "417548" }] },
  { nome: "global_outro", ans: null, credentials: [{ hospital: null, ans: "12345" }] },
  { nome: "global_conflito", ans: null, credentials: [{ hospital: null, ans: "417548" }, { hospital: null, ans: "12345" }] },
  { nome: "cadastro_global_conflito", ans: "417548", credentials: [{ hospital: null, ans: "12345" }] },
  { nome: "cadastro_outro_global_ipasgo", ans: "12345", credentials: [{ hospital: null, ans: "417548" }] },
  { nome: "local_ipasgo_global_outro", ans: null, credentials: [{ hospital: 1001, ans: "417548" }, { hospital: null, ans: "12345" }] },
  { nome: "local_outro_global_ipasgo", ans: null, credentials: [{ hospital: 1001, ans: "12345" }, { hospital: null, ans: "417548" }] },
  { nome: "local_vazio_global_ipasgo", ans: null, credentials: [{ hospital: 1001, ans: "" }, { hospital: null, ans: "417548" }] },
  { nome: "local_vazio_cadastro_ipasgo", ans: "417548", credentials: [{ hospital: 1001, ans: "" }, { hospital: null, ans: "12345" }] },
  { nome: "local_conflito", ans: null, credentials: [{ hospital: 1001, ans: "417548" }, { hospital: 1001, ans: "12345" }] },
  { nome: "local_inativo_global_ipasgo", ans: null, credentials: [{ hospital: 1001, ans: "12345", ativo: "nao" }, { hospital: null, ans: "417548" }] },
  { nome: "global_inativo", ans: null, credentials: [{ hospital: null, ans: "417548", ativo: "nao" }] },
  { nome: "outro_hospital_ipasgo", ans: null, credentials: [{ hospital: 1002, ans: "417548" }] },
  { nome: "convenio_hospital_1001", ans: "417548", hospital: 1001, credentials: [] },
  { nome: "convenio_hospital_1002", ans: "417548", hospital: 1002, credentials: [] },
  { nome: "global_zeros_espacos", ans: "", credentials: [{ hospital: null, ans: " 00417548 " }] },
  { nome: "global_nulo_cadastro_ipasgo", ans: "417548", credentials: [{ hospital: null, ans: null }] },
  { nome: "local_nulo_global_ipasgo", ans: null, credentials: [{ hospital: 1001, ans: null }, { hospital: null, ans: "417548" }] },
  { nome: "cadastro_invalido", ans: "IPASGO", credentials: [{ hospital: null, ans: "417548" }] },
  { nome: "duas_globais_iguais", ans: "417548", credentials: [{ hospital: null, ans: "417548" }, { hospital: null, ans: "00417548" }] },
];
const values: Array<[string | null, string | null]> = [
  ["900.00", null], ["800.00", null], ["800.01", null], ["900.00", "0.00"],
  ["900.00", "799.99"], ["0.00", "900.00"], [null, "900.00"], [null, null],
];
const canonical = (v: string | null) => String(v ?? "").trim().replace(/^0+/, "");
function identity(c: Case, hospital: number) {
  if (c.hospital != null && c.hospital !== hospital) return false;
  const active = c.credentials.filter(r => r.ativo !== "nao" && (r.hospital == null || r.hospital === hospital));
  const local = active.filter(r => r.hospital === hospital);
  const effective = local.length ? local : active;
  const ans = [c.ans, ...effective.map(r => r.ans)].map(canonical).filter(Boolean);
  return ans.includes("417548") && ans.every(v => v === "417548");
}
const db = await mysql.createConnection({ host: "127.0.0.1", port: 14000, user: "root", password: "", multipleStatements: false });
const name = `qa_ipasgo_${Date.now()}`;
try {
  const [version]: any = await db.query("SELECT VERSION() AS version");
  assert.match(version[0].version, /TiDB-v8\.5\.3/);
  await db.query(`CREATE DATABASE \`${name}\``);
  await db.query(`USE \`${name}\``);
  await db.query("CREATE TABLE convenios (id INT PRIMARY KEY, estabelecimentoId INT NULL, registro_ans VARCHAR(40) NULL)");
  await db.query("CREATE TABLE credenciais_portais (id INT PRIMARY KEY, convenioId INT, estabelecimentoId INT NULL, registroAns VARCHAR(40) NULL, ativo VARCHAR(5), INDEX ix_convenio (convenioId))");
  await db.query("CREATE TABLE fabrica_contas (id INT PRIMARY KEY, convenio_id INT NULL, hospital_estabelecimento_id INT NOT NULL, tipo_atendimento VARCHAR(40) NOT NULL, valor_faturado_inicial DECIMAL(15,2) NULL, valor_faturado_final DECIMAL(15,2) NULL, setor_atual VARCHAR(40))");
  let credentialId = 0;
  const rows: any[] = [];
  const expected = new Map<number, number>();
  for (const [index, fixture] of cases.entries()) {
    const convenio = index + 1;
    await db.execute("INSERT INTO convenios VALUES (?, ?, ?)", [convenio, fixture.hospital ?? null, fixture.ans]);
    for (const cred of fixture.credentials) await db.execute("INSERT INTO credenciais_portais VALUES (?, ?, ?, ?, ?)", [++credentialId, convenio, cred.hospital, cred.ans, cred.ativo ?? "sim"]);
    for (const hospital of [1001, 1002]) for (const tipo of ["ambulatorio_sadt", "pronto_socorro", "internacao"]) for (const [initial, final] of values) {
      const id = rows.length + 1;
      const value = final ?? initial;
      expected.set(id, Number(tipo !== "internacao" && value != null && Number(value) > 800 && identity(fixture, hospital)));
      rows.push([id, convenio, hospital, tipo, initial, final, ["faturamento", "auditoria_externa", "limpeza_prontuario"][id % 3]]);
    }
  }
  // Par inexistente/nulo também deve falhar fechado.
  for (const convenio of [null, 9999]) {
    const id = rows.length + 1;
    rows.push([id, convenio, 1001, "pronto_socorro", "900.00", null, "limpeza_prontuario"]);
    expected.set(id, 0);
  }
  await db.query("INSERT INTO fabrica_contas VALUES ?", [rows]);
  const timing: Record<string, number> = {};
  const run = async (label: string, query: string) => {
    const start = performance.now();
    const [result]: any = await db.query(query);
    timing[label] = Number((performance.now() - start).toFixed(2));
    return result;
  };
  const oldRows = await run("antigo_classificacao_ms", `SELECT fc.id, IF(${old},1,0) AS ipasgo FROM fabrica_contas fc ORDER BY fc.id`);
  const newRows = await run("novo_classificacao_ms", `SELECT fc.id, IF(${next},1,0) AS ipasgo FROM fabrica_contas fc ORDER BY fc.id`);
  assert.deepEqual(newRows, oldRows);
  for (const row of newRows) assert.equal(row.ipasgo, expected.get(row.id), `Classificação inesperada no caso sintético ${row.id}`);
  const counts: Record<string, number> = {};
  for (const [scope, predicate] of Object.entries({
    hospitalar: (q: string) => `(fc.tipo_atendimento = 'internacao' OR ${q})`,
    ambulatorial_ps: (q: string) => `(fc.tipo_atendimento IN ('ambulatorio_sadt','pronto_socorro') AND NOT ${q})`,
    apenas_ipasgo: (q: string) => q,
  })) {
    const query = (q: string) => `SELECT fc.setor_atual, COUNT(*) AS total, CAST(SUM(COALESCE(fc.valor_faturado_final,fc.valor_faturado_inicial)) AS CHAR) AS valor FROM fabrica_contas fc WHERE ${predicate(q)} GROUP BY fc.setor_atual ORDER BY fc.setor_atual`;
    const before = await run(`antigo_${scope}_ms`, query(old));
    const after = await run(`novo_${scope}_ms`, query(next));
    assert.deepEqual(after, before);
    counts[scope] = after.reduce((n: number, r: any) => n + Number(r.total), 0);
  }
  const output = { versao: version[0].version, destino: "TiDB Community local loopback; dados 100% sintéticos", casosIdentidade: cases.length, contas: rows.length, positivos: newRows.filter((r: any) => r.ipasgo === 1).length, divergencias: 0, agregadosIdenticos: counts, temposUmaExecucaoMsNaoBenchmark: timing, producaoAcessada: false, databaseSinteticoPreservado: name };
  const path = process.argv.find(a => a.startsWith("--output="))?.slice(9);
  if (path) writeFileSync(path, JSON.stringify(output, null, 2) + "\n");
  console.log(JSON.stringify(output, null, 2));
} finally { await db.end(); }

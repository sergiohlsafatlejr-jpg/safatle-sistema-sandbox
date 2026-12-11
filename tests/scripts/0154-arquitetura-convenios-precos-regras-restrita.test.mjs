import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  MIGRATION_TAG,
  SQL_PATH,
  EXPECTED_SQL_SHA256,
  EXPECTED_STATEMENTS,
  NEW_TABLES,
  attestFiles,
  buildPlan,
  classify,
  evaluatePreflight,
  evaluatePoscheck,
  projectRoot,
} from "../../scripts/migrations/0154-arquitetura-convenios-precos-regras-restrita.mjs";

test("Executor restrito 0154 — valida SHA-256 dos artefatos pinados e journal", () => {
  const attested = attestFiles(projectRoot);
  assert.equal(attested[SQL_PATH], EXPECTED_SQL_SHA256);
  assert.equal(MIGRATION_TAG, "0154_arquitetura_convenios_precos_regras");
});

test("Executor restrito 0154 — classifica 19 statements aditivos (7 tabelas + 12 índices)", () => {
  const sqlText = fs.readFileSync(path.join(projectRoot, SQL_PATH), "utf8");
  const plan = buildPlan(sqlText);
  assert.equal(plan.length, EXPECTED_STATEMENTS);
  const tables = plan.filter(s => s.kind === "create_table").map(s => s.table);
  assert.deepEqual(tables, [...NEW_TABLES]);
  const indexes = plan.filter(s => s.kind === "create_index");
  assert.equal(indexes.length, 12);
});

test("Executor restrito 0154 — rejeita statements fora do escopo", () => {
  assert.throws(() => classify("DROP TABLE `convenios`;"), /statement_fora_do_escopo/);
  assert.throws(
    () => classify("CREATE TABLE `outra_tabela` (`id` int PRIMARY KEY);"),
    /tabela_fora_do_escopo:outra_tabela/
  );
});

test("Executor restrito 0154 — avalia preflight e poscheck corretamente", () => {
  assert.deepEqual(
    evaluatePreflight({ existingTables: ["convenios"], alreadyInLedger: false }),
    {
      ok: true,
      blockers: [],
      targetTables: [...NEW_TABLES],
    }
  );

  const conflito = evaluatePreflight({
    existingTables: ["convenio_planos"],
    alreadyInLedger: false,
  });
  assert.equal(conflito.ok, false);
  assert.ok(conflito.blockers.includes("tabelas_ja_existem:convenio_planos"));

  assert.deepEqual(
    evaluatePoscheck({ existingTables: [...NEW_TABLES], alreadyInLedger: true }),
    {
      ok: true,
      blockers: [],
      verifiedTables: 7,
    }
  );
});

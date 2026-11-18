import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

// This test deliberately uses REAL App.tsx, Wouter and EsteiraAmbulatorialPanel.
// Auth/estabelecimento/query fixtures and lazy destination probes are local stubs.
// It proves click/routing/parameters only, NOT destination business hooks/backend.
const cases = [
  "rotas-existentes-e-notfound-real",
  "clique-canonico-caracteres-e-zeros",
  "mesma-guia-segundo-hospital-xml",
  "clique-apos-atualizar-linha",
  "metadata-opcional-ausente",
  "fallback-xml-somente-final-ausente",
  "identidade-invalida-fail-closed",
  "ids-operacionais-ignorados-e-gate-real-aviso",
  "xml-puro-aviso-independentes",
  "flags-nao-contaminam-url",
  "browser-back-real",
  "atualizacao-validade-sem-handler-stale",
  "zero-mutacao-backend-rede-erros",
] as const;
let report: any;
const root = path.resolve(import.meta.dirname, "../../..");
const runner = path.join(root, "tests/ambulatorial-itens-offline");
const output = process.env.AMBULATORIAL_ITENS_DOM_DIR;

function run(command: string, args: string[]) {
  // Do not forward credentials, proxy settings, backend URLs or NODE_OPTIONS.
  const env: Record<string, string> = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME: "/home/ubuntu",
    LANG: "C.UTF-8", NODE_ENV: "test", DATABASE_URL: "",
    AMBULATORIAL_ITENS_DOM_DIR: output!, PYTHONDONTWRITEBYTECODE: "1",
  };
  return spawnSync(command, args, { cwd: root, env, encoding: "utf8", timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
}

describe("Itens Ambulatoriais — DOM Chromium offline (App/Panel/Wouter reais)", () => {
  beforeAll(() => {
    if (!output || !path.isAbsolute(output) || !path.resolve(output).startsWith("/home/ubuntu/private/ambulatorial-itens-404/") || path.basename(output) !== "dom") {
      throw new Error("Defina AMBULATORIAL_ITENS_DOM_DIR=/home/ubuntu/private/ambulatorial-itens-404/<run>/dom");
    }
    const sourceRoot = process.env.AMBULATORIAL_ITENS_DOM_ROOT || root;
    const compiled = run(process.execPath, [path.join(runner, "build.mjs"), "--root", sourceRoot]);
    expect(compiled.error?.message ?? compiled.status, compiled.stdout + compiled.stderr).toBe(0);
    const browserArgs = [path.join(runner, "dom.py"), "--dir", output];
    if (process.env.AMBULATORIAL_ITENS_DOM_PREVIEW) browserArgs.push("--preview", process.env.AMBULATORIAL_ITENS_DOM_PREVIEW);
    const browser = run("python3", browserArgs);
    const resultPath = path.join(output, "dom-results.json");
    expect(existsSync(resultPath), browser.stdout + browser.stderr).toBe(true);
    report = JSON.parse(readFileSync(resultPath, "utf8"));
    expect(report.cases.map((entry: any) => entry.name)).toEqual(cases);
    expect(report.harnessFailure, browser.stdout + browser.stderr).toBeFalsy();
  }, 240_000);

  for (const name of cases) {
    it(name, () => {
      const result = report.cases.find((entry: any) => entry.name === name);
      expect(result?.passed, JSON.stringify(result, null, 2)).toBe(true);
    });
  }
});

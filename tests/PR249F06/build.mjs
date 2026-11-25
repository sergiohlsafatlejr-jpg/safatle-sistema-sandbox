import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// Apenas preparação: o parent executa dentro de env-i + guard + namespace sem rede.
const root = path.resolve(import.meta.dirname, "../..");
const out = process.argv[2] && path.resolve(process.argv[2]);
const deps = process.env.PR249F06_DEPS_ROOT && path.resolve(process.env.PR249F06_DEPS_ROOT);
if (!out || !deps || process.env.PR249F06_ISOLATED !== "1") throw Error("PR249F06_EXPLICIT_ISOLATED_OUTPUT_AND_DEPS_REQUIRED");
if (out === root || out.startsWith(root + path.sep)) throw Error("PR249F06_OUTPUT_MUST_NOT_BE_SOURCE");
if (process.env.DATABASE_URL || process.env.APP_DATABASE_URL) throw Error("PR249F06_DB_ENV_FORBIDDEN");
const require = createRequire(path.join(deps, "package.json"));
const { build } = require("esbuild");
const boundary = path.join(root, "tests/PR249F06/boundaries.tsx");
const mocked = new Set([
  "@/lib/trpc", "@/components/DashboardLayout", "@/contexts/EstabelecimentoContext",
  "@/components/CatalogoBrasindiceSimproSection", "@/components/CadastroBasesMatMedSection", "sonner",
  ...["button", "input", "card", "table", "select", "dialog", "label", "badge"].map(name => "@/components/ui/" + name),
]);
fs.mkdirSync(out, { recursive: true });
const fullPath = base => [base, base + ".ts", base + ".tsx", base + "/index.ts", base + "/index.tsx"].find(file => fs.existsSync(file));
const built = await build({
  entryPoints: [path.join(root, "tests/PR249F06/entry.tsx")],
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
  nodePaths: [deps], define: { "process.env.NODE_ENV": '"development"' }, metafile: true,
  plugins: [{ name: "PR249F06-memory-only-boundaries", setup(b) {
    b.onResolve({ filter: /^(?:@\/|@shared\/|sonner$)/ }, args => {
      if (mocked.has(args.path)) return { path: boundary };
      if (args.path.startsWith("@/")) return { path: fullPath(path.join(root, "client/src", args.path.slice(2))) };
      if (args.path.startsWith("@shared/")) return { path: fullPath(path.join(root, "shared", args.path.slice(8))) };
      throw Error("PR249F06_UNEXPECTED_ALIAS: " + args.path);
    });
    b.onResolve({ filter: /(?:server\/|_core\/hooks\/useAuth|@aws-sdk|mysql2|drizzle-orm|^dotenv$|^oracledb$|^mssql$|^pg$)/ }, args => {
      throw Error("PR249F06_REAL_BACKEND_OR_SDK_FORBIDDEN: " + args.path);
    });
  } }],
});
const inputs = Object.keys(built.metafile.inputs);
if (inputs.some(file => /(^|\/)server\/|client\/src\/lib\/trpc\.|DashboardLayout\.tsx|EstabelecimentoContext\.tsx|(^|\/)dotenv\//.test(file))) throw Error("PR249F06_BOUNDARY_LEAK");
fs.writeFileSync(path.join(out, "bundle.js"), built.outputFiles[0].text);
fs.writeFileSync(path.join(out, "bundle-meta.json"), JSON.stringify(built.metafile, null, 2) + "\n");
// Script inline local: nenhum URL HTTP/file remoto, appserver ou carregamento de módulos pela rede.
fs.writeFileSync(path.join(out, "harness.html"), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'"><title>PR249F06 DOM offline</title></head><body><div id="root"></div><pre id="evidence"></pre><script>${built.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")}</script></body></html>\n`);
console.log("PR249F06 harness offline preparado em " + out);

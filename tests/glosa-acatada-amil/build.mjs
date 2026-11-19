import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../..');
const output = process.argv[2];
if (!output || !path.isAbsolute(output)) throw new Error('Informe diretório privado absoluto');
if (process.env.DATABASE_URL !== '') throw new Error('DATABASE_URL deve estar explicitamente vazio');
await mkdir(output, { recursive: true });
const mocks = {
  '@/lib/trpc': ['trpc'], '@/contexts/EstabelecimentoContext': ['useEstabelecimento'],
  '@/_core/hooks/useAuth': ['useAuth'], 'wouter': ['useSearch', 'useLocation'],
  'sonner': ['toast'], '@/components/LancamentoGlosaManualDialog': ['LancamentoGlosaManualDialog'],
  '@/components/ContratoDossieModal': ['ContratoDossieModal'],
  '@/components/glosas/ImportarDecisoesGlosaDialog': ['ImportarDecisoesGlosaDialog'],
};
const harness = path.join(root, 'tests/glosa-acatada-amil/harness.tsx');
const bundle = await build({ absWorkingDir: root, entryPoints: [harness], bundle: true, write: false, metafile: true,
  platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2020',
  alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') },
  define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'offline-boundaries', setup(b) {
    b.onResolve({ filter: /.*/ }, args => args.path in mocks ? { path: args.path, namespace: 'offline' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'offline' }, args => ({ contents: `export { ${mocks[args.path].join(',')} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: root }));
  } }],
});
const inputs = Object.keys(bundle.metafile.inputs);
if (inputs.some(p => p.startsWith('server/') || p.startsWith('drizzle/'))) throw new Error('Backend alcançado pelo bundle offline');
const code = bundle.outputFiles[0].text;
if (/mysql2|DATABASE_URL|s3-request-presigner/.test(code)) throw new Error('Backend alcançado pelo bundle offline');
await writeFile(path.join(output, 'fixture.js'), code);
const require = createRequire(import.meta.url);
const tailwindRequire = createRequire(require.resolve('@tailwindcss/vite'));
const { compile } = tailwindRequire('@tailwindcss/node');
const cssSource = path.join(root, 'client/src/index.css');
const cssDependencies = [];
const compiler = await compile(await readFile(cssSource, 'utf8'), { base: path.dirname(cssSource), onDependency(p) { cssDependencies.push(p); } });
const sources = await Promise.all(inputs.filter(p => p.startsWith('client/') || p.startsWith('tests/')).map(p => readFile(path.join(root,p),'utf8')));
await writeFile(path.join(output,'fixture.css'), compiler.build(sources.join('\n').match(/[A-Za-z0-9_:./\[\]#%-]+/g) || []) + '\nbody{padding:18px}');
await writeFile(path.join(output,'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Amil — dados fictícios offline — payload simulado</title><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script></html>\n');
const sha = data => createHash('sha256').update(data).digest('hex');
const hashes = {};
for (const p of [...inputs.filter(p => !p.startsWith('offline:')), 'client/src/index.css', 'package.json', 'pnpm-lock.yaml', 'tests/glosa-acatada-amil/run-dom.cjs', 'tests/glosa-acatada-amil/build.mjs', 'tests/glosa-acatada-amil/dom.mjs', 'client/src/lib/glosaAcatadaAmilDom.test.ts']) hashes[p] = sha(await readFile(path.resolve(root,p)));
for (const p of [...new Set(cssDependencies)]) hashes[p] = sha(await readFile(p));
const pins = {};
for (const name of ['puppeteer','esbuild','react','react-dom','vitest','@tailwindcss/vite','@tanstack/react-query']) {
  let dir = path.dirname(require.resolve(name));
  while (dir !== path.dirname(dir)) {
    try { const bytes = await readFile(path.join(dir,'package.json')); const json = JSON.parse(bytes); if(json.name === name) { pins[name] = { version: json.version, packageJsonSha256: sha(bytes), entry: require.resolve(name) }; break; } } catch {}
    dir = path.dirname(dir);
  }
  if (!pins[name]) throw new Error(`Pin não localizado ${name}`);
}
const artifacts = {};
for (const p of ['fixture.js','fixture.css','index.html']) artifacts[p] = sha(await readFile(path.join(output,p)));
await writeFile(path.join(output,'manifest.json'), JSON.stringify({ mode:'UI PAYLOAD: parser e SQL NÃO executados', node:process.version, pins, sha256:hashes, bundleSha256:artifacts, mockedModules:Object.keys(mocks), productSourceInstrumented:false }, null, 2)+'\n');
console.log('Bundle da página real e CSS do projeto locais; hooks e payload exclusivamente sintéticos.');

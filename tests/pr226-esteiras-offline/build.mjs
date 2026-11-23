import { build } from 'esbuild';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.env.PR226_FRONTEND_DOM_DIR;
if (!output || !path.resolve(output).startsWith('/home/ubuntu/private/pr226-corretiva-20261123/frontend/') || path.basename(output) !== 'dom') throw new Error('Diretório privado frontend/dom obrigatório');
await mkdir(output, { recursive: true });
const harness = path.join(root, 'tests/pr226-esteiras-offline/harness.tsx');
const app = path.join(root, 'client/src/App.tsx');
const hooks = { '@/lib/trpc': ['trpc'], '@/_core/hooks/useAuth': ['useAuth'],
  '@/contexts/EstabelecimentoContext': ['useEstabelecimento', 'TODOS_ESTABELECIMENTOS'],
  './contexts/EstabelecimentoContext': ['useEstabelecimento', 'TODOS_ESTABELECIMENTOS'] };
const realPages = new Set(['FabricaFaturamento', 'EsteiraAmbulatorial', 'NotFound']);
const omitted = new Set(['MotorRegrasNotificationBell', 'SettingsMenu', 'FabricaReuniaoMatinalPanel', 'PainelLotesSadtLimpeza']);
const stubs = [];
const result = await build({ absWorkingDir: root, entryPoints: [harness], bundle: true,
  outfile: path.join(output, 'fixture.js'), platform: 'browser', format: 'iife', jsx: 'automatic', metafile: true,
  alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') },
  define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env.VITE_OAUTH_PORTAL_URL': '"https://offline.invalid"', 'import.meta.env.VITE_APP_ID': '"fixture"' }, plugins: [{ name: 'offline-only', setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      let normalized = args.path.startsWith(root + '/client/src/') ? '@/' + path.relative(root + '/client/src', args.path) : args.path;
      if (hooks[normalized]) return { path: normalized, namespace: 'offline-hook' };
      const basename = path.basename(args.path).replace(/\.tsx$/, '');
      if (omitted.has(basename)) { stubs.push(args.path); return { path: basename, namespace: 'offline-omitted' }; }
      if (args.importer === app && args.path.startsWith('./pages/') && !realPages.has(basename)) {
        stubs.push(args.path); return { path: basename, namespace: 'offline-page' };
      }
    });
    b.onLoad({ filter: /.*/, namespace: 'offline-hook' }, args => ({ contents: `export { ${hooks[args.path].join(', ')} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: root }));
    b.onLoad({ filter: /.*/, namespace: 'offline-omitted' }, args => ({ contents: `import {OmittedComponent} from ${JSON.stringify(harness)}; export default OmittedComponent; export const ${args.path} = OmittedComponent;`, loader: 'js', resolveDir: root }));
    b.onLoad({ filter: /.*/, namespace: 'offline-page' }, args => {
      const selected = ['ContaConvenio', 'ContaConvenioDetalhes'].includes(args.path) ? 'DestinationProbe' : 'IrrelevantPage';
      return { contents: `import React from 'react'; import {${selected}} from ${JSON.stringify(harness)};
        const Page = () => React.createElement(${selected}, {kind:${JSON.stringify(args.path)}});
        export default Page; export {Page as HistoricoValidacaoXml, Page as PopularHistoricoXml, Page as IntegradorDados, Page as IntegradorEasyLocal, Page as ConferenciaCorrecaoDetalhes};`, loader: 'js', resolveDir: root };
    });
  } }] });
const inputs = Object.keys(result.metafile.inputs);
if (inputs.some(input => /(^|\/)server\//.test(input) || input.endsWith('client/src/lib/trpc.ts'))) throw new Error('Backend/cliente trpc no bundle');
const required = ['App.tsx', 'components/DashboardLayout.tsx', 'components/EsteiraAmbulatorialPanel.tsx', 'pages/FabricaFaturamento.tsx', 'pages/EsteiraAmbulatorial.tsx', 'components/faturamento/FabricaPainelTvModal.tsx', 'components/faturamento/PainelTvLinkDialog.tsx', 'lib/fabricaVinculoBancoState.ts', 'lib/fabricaRecepcaoManual.ts'];
for (const file of required) if (!inputs.some(input => input.endsWith('client/src/' + file))) throw new Error('Fonte real ausente: ' + file);
await writeFile(path.join(output, 'bundle-inputs.json'), JSON.stringify(inputs, null, 2) + '\n');
const require = createRequire(import.meta.url);
const { compile } = createRequire(require.resolve('@tailwindcss/vite'))('@tailwindcss/node');
const compiler = await compile(await readFile(path.join(root, 'client/src/index.css'), 'utf8'), { base: path.join(root, 'client/src'), onDependency() {} });
const sources = [];
for (const input of inputs) { const file = path.resolve(root, input); if (file.startsWith(root + '/client/src/') && /\.(ts|tsx)$/.test(file)) sources.push(await readFile(file, 'utf8')); }
sources.push(await readFile(harness, 'utf8'));
await writeFile(path.join(output, 'fixture.css'), compiler.build(sources.join('\n').match(/[^"'`\s<>]+/g) || []) + '\n');
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PR226 Runner Offline Fictício</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>\n');
const hashes = {};
for (const file of required.map(f => 'client/src/' + f)) hashes[file] = createHash('sha256').update(await readFile(path.join(root,file))).digest('hex');
await writeFile(path.join(output, 'manifest.json'), JSON.stringify({ root, realComponents: required, stubs, hashes,
  limitation: 'tRPC/auth/contexto sintéticos; páginas e componentes listados reais. Destino Itens é probe lazy. Sem backend/banco/transmissão/homologação.' }, null, 2) + '\n');
console.log('Bundle e CSS reais compilados offline; somente hooks externos e componentes fora do recorte substituídos.');

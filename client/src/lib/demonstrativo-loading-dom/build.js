import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../../..');
const output = process.argv[2];
if (!output || !path.isAbsolute(output) || process.env.DATABASE_URL !== '') throw new Error('Diretório privado absoluto e DATABASE_URL vazio são obrigatórios');
await mkdir(output, { recursive: true });
const harness = path.join(import.meta.dirname, 'harness.tsx');
const mocks = { sonner: ['toast'], '@/components/LancamentoGlosaManualDialog': ['LancamentoGlosaManualDialog'], '@/components/ContratoDossieModal': ['ContratoDossieModal'], '@/components/glosas/ImportarDecisoesGlosaDialog': ['ImportarDecisoesGlosaDialog'] };
const result = await build({ absWorkingDir: root, entryPoints: [harness], bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2020', alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') }, define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'neutralize-unused-dialogs', setup(b) {
  b.onResolve({ filter: /.*/ }, args => args.path in mocks ? { path: args.path, namespace: 'offline-dialog' } : undefined);
  b.onLoad({ filter: /.*/, namespace: 'offline-dialog' }, args => ({ contents: `export { ${mocks[args.path].join(',')} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: root }));
} }] });
const code = result.outputFiles[0].text;
if (/mysql2|DATABASE_URL|s3-request-presigner/.test(code)) throw new Error('Backend no bundle offline');
await writeFile(path.join(output,'fixture.js'), code);
await writeFile(path.join(output,'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Demonstrativo fictício offline</title><style>body{font-family:Arial;padding:16px}table{border-collapse:collapse}th,td{border:1px solid #ddd;padding:5px}aside{background:#def;padding:10px}</style><div id="root"></div><script src="fixture.js"></script></html>\n');
console.log('BUILD real page + auth + estabelecimento + tRPC + TanStack, dialogs neutralized');

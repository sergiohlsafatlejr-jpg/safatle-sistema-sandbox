import { build } from 'esbuild';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash } from 'node:crypto';
const root = path.resolve(import.meta.dirname, '../..');
const output = process.argv[2];
if (!output || !path.isAbsolute(output)) throw new Error('Informe diretório privado absoluto');
if (process.env.DATABASE_URL !== '' || process.env.APP_DATABASE_URL !== '') throw new Error('DATABASE_URL e APP_DATABASE_URL devem estar explicitamente vazios');
await mkdir(output, { recursive: true });
const harness = path.join(import.meta.dirname, 'harness.tsx');
const mocks = { '@/lib/trpc': ['trpc'], '@/contexts/EstabelecimentoContext': ['useEstabelecimento'], '@/_core/hooks/useAuth': ['useAuth'], wouter: ['useSearch', 'useLocation'], sonner: ['toast'], '@/components/LancamentoGlosaManualDialog': ['LancamentoGlosaManualDialog'], '@/components/ContratoDossieModal': ['ContratoDossieModal'], '@/components/glosas/ImportarDecisoesGlosaDialog': ['ImportarDecisoesGlosaDialog'] };
const bundle = await build({ absWorkingDir: root, entryPoints: [harness], bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2020', alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') }, define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'recursar-replicar-offline-only', setup(b) {
  b.onResolve({ filter: /.*/ }, args => args.path in mocks ? { path: args.path, namespace: 'offline' } : undefined);
  b.onLoad({ filter: /.*/, namespace: 'offline' }, args => ({ contents: `export { ${mocks[args.path].join(',')} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: root }));
  b.onLoad({ filter: /RecursoGlosaDemonstrativo\.tsx$/ }, async args => {
    const source = await readFile(args.path, 'utf8');
    const marker = '  return (\n    <div className="space-y-4">';
    if (source.split(marker).length !== 2) throw new Error('Marcador único dos handlers não encontrado');
    // Apenas o bundle sintético recebe probe; arquivo de produto permanece intocado.
    const probe = `  (globalThis as any).domProbe = {
      abrirConfirmacaoRecursar, confirmarRecursar, abrirConfirmacaoReplicar, confirmarReplicarJustificativa,
      escolherFonteReplicar, toggleSelecionarItem, toggleSelecionarTodosDetalhe, handleSalvarJustificativa,
      testOnlySelection: (ids: number[]) => setSelectedDetalheIds(new Set(ids)),
      trocarConvenio, trocarCompetencias, trocarDatasPagto, trocarDecisaoApresentacao, trocarMotivosInternos,
      state: { selected: [...selectedDetalheIds], selectedVisible: selectedVisibleRows.length, selectedIds: selectedUniqueIds,
        recursaveis: selectedRecursaveisIds, recursarHabilitado, replicarHabilitado,
        recursarConfirmacao, replicarConfirmacao, previaReplicacao, fontes: fontesReplicacao.map(row => row.id),
        tokenRecursar, tokenReplicar, tokenReplicarBase, scopeKey, page, editingJustificativa,
        detailScope, agrupamento }
    };\n`;
    return { contents: source.replace(marker, probe + marker), loader: 'tsx', resolveDir: path.dirname(args.path) };
  });
} }] });
const code = bundle.outputFiles[0].text;
if (/mysql2|DATABASE_URL|s3-request-presigner/.test(code)) throw new Error('Backend alcançado pelo bundle offline');
await writeFile(path.join(output, 'fixture.js'), code);
const require = createRequire(import.meta.url);
let css;
let cssSource;
const assets = path.join(root, 'dist/public/assets');
const existingCss = (await readdir(assets).catch(() => [])).filter(n => /^index.*\.css$/.test(n)).sort();
if (existingCss.length) {
  cssSource = path.join(assets, existingCss[0]);
  css = await readFile(cssSource, 'utf8');
} else {
  const twRequire = createRequire(require.resolve('@tailwindcss/vite'));
  const { compile } = twRequire('@tailwindcss/node');
  const actual = await readFile(path.join(root, 'client/src/index.css'), 'utf8');
  const compiler = await compile(actual, { base: path.join(root, 'client/src'), onDependency() {} });
  const files = ['client/src/pages/RecursoGlosaDemonstrativo.tsx', 'tests/recursar-replicar-demonstrativo/harness.tsx', 'client/src/components/recurso-glosa/RecursoGlosaMultiSelect.tsx', ...['button', 'card', 'badge', 'tabs', 'select', 'input', 'checkbox', 'dialog', 'textarea', 'popover'].map(n => `client/src/components/ui/${n}.tsx`)];
  const sources = await Promise.all(files.map(f => readFile(path.join(root, f), 'utf8')));
  css = compiler.build(sources.join('\n').match(/[A-Za-z0-9_:./\[\]#%-]+/g) || []);
  cssSource = 'client/src/index.css (compilação Tailwind isolada; sem build backend)';
}
// Margens e banner da fixture são os únicos estilos adicionais; controles usam CSS real.
css += '\nbody{font-family:Arial,sans-serif}.fixture-main{padding:18px}.fixture-banner{background:#14365c;color:white;padding:12px;font-weight:bold;font-size:12px}@media(max-width:640px){.fixture-main{padding:8px}}\n';
await writeFile(path.join(output, 'fixture.css'), css);
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DOM Recursar/Replicar — totalmente fictício offline</title><link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script src="fixture.js"></script></body></html>\n');
const hashes = {};
for (const file of ['client/src/pages/RecursoGlosaDemonstrativo.tsx', 'client/src/components/recurso-glosa/recursoGlosaDemonstrativo.ts', 'client/src/components/recurso-glosa/replicarJustificativaDemonstrativo.ts']) hashes[file] = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
const testHashes = {};
for (const name of ['harness.tsx', 'run-dom.cjs', 'build.mjs', 'README.md', 'network-guard.cjs']) {
  const file = `tests/recursar-replicar-demonstrativo/${name}`;
  testHashes[file] = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
}
await writeFile(path.join(output, 'build-metadata.json'), JSON.stringify({ syntheticOnly: true, cssSource, fixtureCssSha256: createHash('sha256').update(css).digest('hex'), productSha256: hashes, testSha256: testHashes }, null, 2) + '\n');
console.log('Bundle DOM offline e CSS real preparados:', cssSource);

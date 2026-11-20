import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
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
const harness = path.join(root, 'tests/glosa-acatada-orientacao/harness.tsx');
const bundle = await build({
  absWorkingDir: root, entryPoints: [harness], bundle: true, write: false,
  platform: 'browser', format: 'iife', jsx: 'automatic', target: 'es2020',
  alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') },
  define: { 'process.env.NODE_ENV': '"test"' },
  plugins: [{ name: 'offline-hooks', setup(b) {
    b.onResolve({ filter: /.*/ }, args => args.path in mocks ? { path: args.path, namespace: 'offline' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'offline' }, args => ({ contents: `export { ${mocks[args.path].join(',')} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: root }));
    b.onLoad({ filter: /RecursoGlosaDemonstrativo\.tsx$/ }, async args => {
      const source = await readFile(args.path, 'utf8');
      const marker = '  return (\n    <div className="space-y-4">';
      if (source.split(marker).length !== 2) throw new Error('Marcador único dos handlers não encontrado');
      // Instrumentação SOMENTE do bundle de teste: chama os handlers originais,
      // inclusive closures retidas, sem reimplementar guard nem executar mutation.
      const probe = `  (globalThis as any).fallbackProbe = {
        handleAplicarContrato, handleAplicarContratoItem, handleSalvarJustificativa, handleSalvarValorRecurso,
        handleGerarIA, handleReplicar: abrirConfirmacaoReplicar, handleAceitarTodas, handleVoltarParaRecursoEmLote,
        toggleSelecionarItem, toggleSelecionarTodosDetalhe, abrirModalAceiteAutomatico, confirmarAceiteAutomatico,
        state: { selected: [...selectedDetalheIds], selectedVisible: selectedVisibleRows.length,
          selectedIds: selectedUniqueIds, editingJustificativa, editingValorRecurso, aceiteAutoModalOpen,
          detalheAtivoInformativo, acoesGuiaBloqueadas, acoesItemBloqueadas, acoesMotivoBloqueadas }
      };\n`;
      return { contents: source.replace(marker, probe + marker), loader: 'tsx', resolveDir: path.dirname(args.path) };
    });
  } }],
});
const code = bundle.outputFiles[0].text;
if (/mysql2|DATABASE_URL|s3-request-presigner/.test(code)) throw new Error('Backend alcançado pelo bundle offline');
await writeFile(path.join(output, 'fixture.js'), code);
const require = createRequire(import.meta.url);
const tailwindRequire = createRequire(require.resolve('@tailwindcss/vite'));
const { compile } = tailwindRequire('@tailwindcss/node');
const compiler = await compile('@import "tailwindcss";\n@theme { --color-background:#fff; --color-foreground:#0f172a; --color-muted:#f1f5f9; --color-muted-foreground:#64748b; --color-border:#e2e8f0; --color-input:#cbd5e1; --color-primary:#0f766e; --color-primary-foreground:#fff; --color-accent:#f1f5f9; --color-accent-foreground:#0f172a; --color-popover:#fff; --color-popover-foreground:#0f172a; --color-destructive:#b91c1c; }', { base: root, onDependency() {} });
const sources = await Promise.all(['client/src/pages/RecursoGlosaDemonstrativo.tsx','client/src/components/ui/button.tsx','client/src/components/ui/card.tsx','client/src/components/ui/badge.tsx','client/src/components/ui/tabs.tsx','client/src/components/ui/select.tsx','client/src/components/ui/input.tsx','client/src/components/ui/checkbox.tsx','client/src/components/recurso-glosa/RecursoGlosaMultiSelect.tsx'].map(p => readFile(path.join(root,p),'utf8')));
await writeFile(path.join(output,'fixture.css'), compiler.build(sources.join('\n').match(/[A-Za-z0-9_:./\[\]#%-]+/g) || []) + '\nbody{font-family:Arial,sans-serif;background:#f8fafc;padding:18px;color:#0f172a} .fixture-banner{background:#0f766e;color:white;padding:12px;margin-bottom:20px;font-weight:bold;border-radius:8px}');
await writeFile(path.join(output,'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Glosa acatada — dados fictícios offline</title><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="fixture.js"></script></html>\n');
console.log('Bundle da página real e CSS locais; hooks exclusivamente sintéticos.');

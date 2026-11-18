import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const runnerRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const index = process.argv.indexOf('--root');
const sourceRoot = path.resolve(index === -1 ? runnerRoot : process.argv[index + 1]);
const output = process.env.AMBULATORIAL_ITENS_DOM_DIR;
if (!output || !path.isAbsolute(output) || !path.resolve(output).startsWith('/home/ubuntu/private/ambulatorial-itens-404/') || path.basename(output) !== 'dom') {
  throw new Error('AMBULATORIAL_ITENS_DOM_DIR deve ser /home/ubuntu/private/ambulatorial-itens-404/<run>/dom');
}
await mkdir(output, { recursive: true });
const harness = path.join(runnerRoot, 'tests/ambulatorial-itens-offline/harness.tsx');
const app = path.join(sourceRoot, 'client/src/App.tsx');
const panel = path.join(sourceRoot, 'client/src/components/EsteiraAmbulatorialPanel.tsx');
// Static, versioned protection of ONLY the real destination notice gate.
// The destination remains a lazy probe; no business hooks/backend are mounted.
const destination = path.join(sourceRoot, 'client/src/pages/ContaConvenioDetalhes.tsx');
const destinationSource = await readFile(destination, 'utf8');
const destinationAst = ts.createSourceFile(destination, destinationSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const unwrap = node => ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
const printer = ts.createPrinter({ removeComments: true });
const canonical = node => printer.printNode(ts.EmitHint.Expression, node, destinationAst);
const canonicalExpected = text => {
  const source = ts.createSourceFile('expected.tsx', `const expected = ${text};`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return printer.printNode(ts.EmitHint.Expression, source.statements[0].declarationList.declarations[0].initializer, source);
};
const noticeNodes = [];
const declarations = new Map();
function visit(node) {
  if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(destinationAst) === 'CobrancaContratualAviso') noticeNodes.push(node);
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declarations.set(node.name.text, node);
  ts.forEachChild(node, visit);
}
visit(destinationAst);
if (noticeNodes.length !== 1) throw new Error('Esperado um único gate real de CobrancaContratualAviso');
let noticeExpression = noticeNodes[0].parent;
while (noticeExpression && !ts.isJsxExpression(noticeExpression)) noticeExpression = noticeExpression.parent;
const gate = noticeExpression?.expression && unwrap(noticeExpression.expression);
if (!gate || !ts.isBinaryExpression(gate) || gate.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) throw new Error('Gate real do aviso não é expressão JSX condicional esperada');
const condition = gate.left.getText(destinationAst);
const expectedCondition = 'params.get("origem") === "XML" && !fabricaContaIdUrl && !resumoIdUrl && !isLoading && !!itensData?.items.length';
if (canonical(gate.left) !== canonicalExpected(expectedCondition)) throw new Error('Gate real do aviso mudou; revisar contrato estático sem simular a tela inteira');
const initializers = {};
for (const [name, parameter] of [['fabricaContaIdUrl', 'fabricaContaId'], ['resumoIdUrl', 'resumoId']]) {
  const initializer = declarations.get(name)?.initializer;
  const expected = `parseInt(params.get("${parameter}") || "0") || undefined`;
  if (!initializer || canonical(initializer) !== canonicalExpected(expected)) throw new Error(`Inicializador real ${name} mudou`);
  initializers[name] = initializer.getText(destinationAst);
}
await writeFile(path.join(output, 'real-notice-condition.json'), JSON.stringify({
  sourceFile: destination, sha256: createHash('sha256').update(destinationSource).digest('hex'),
  line: destinationAst.getLineAndCharacterOfPosition(gate.getStart(destinationAst)).line + 1,
  extractedFromRealDestination: true, staticContractVerified: true, condition, initializers,
  limitation: 'AST do gate real somente; avaliação usa loading/items sintéticos e URL do probe. Não monta aviso/tela destino nem prova dados/backend.',
}, null, 2) + '\n');
const suiteFiles = ['client/src/lib/ambulatorialItensNavegacao.dom.test.ts',
  ...['build.mjs', 'harness.tsx', 'dom.py', 'README.md'].map(name => `tests/ambulatorial-itens-offline/${name}`)];
await writeFile(path.join(output, 'suite-sha256.json'), JSON.stringify(Object.fromEntries(await Promise.all(suiteFiles.map(async file =>
  [file, createHash('sha256').update(await readFile(path.join(runnerRoot, file))).digest('hex')]))), null, 2) + '\n');
const hookExports = {
  '@/lib/trpc': 'trpc',
  '@/contexts/EstabelecimentoContext': 'useEstabelecimento',
  '@/_core/hooks/useAuth': 'useAuth',
};
const replaced = [];
await build({
  absWorkingDir: sourceRoot, entryPoints: [harness], bundle: true,
  outfile: path.join(output, 'fixture.js'), platform: 'browser', format: 'iife', jsx: 'automatic',
  alias: { '@': path.join(sourceRoot, 'client/src'), '@shared': path.join(sourceRoot, 'shared') },
  define: { 'process.env.NODE_ENV': '"test"' }, metafile: true,
  plugins: [{ name: 'offline-recorte', setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      const normalized = args.path.startsWith(sourceRoot + '/client/src/')
        ? '@/' + path.relative(sourceRoot + '/client/src', args.path) : args.path;
      if (normalized in hookExports || normalized === './contexts/EstabelecimentoContext') {
        const exp = hookExports[normalized] || 'useEstabelecimento';
        replaced.push({ import: args.path, export: exp });
        return { path: exp, namespace: 'offline-hook' };
      }
      // Only imports directly owned by the REAL App are stubbed. App, Wouter, Panel,
      // NotFound, UI components, theme/display providers and notice remain real.
      if (args.importer === app && args.path.startsWith('./pages/') && args.path !== './pages/NotFound') {
        replaced.push({ import: args.path, stub: true });
        return { path: args.path.slice('./pages/'.length), namespace: 'offline-page' };
      }
    });
    b.onLoad({ filter: /.*/, namespace: 'offline-hook' }, args => ({
      contents: `export { ${args.path} } from ${JSON.stringify(harness)};`, loader: 'js', resolveDir: runnerRoot,
    }));
    b.onLoad({ filter: /.*/, namespace: 'offline-page' }, args => {
      const name = args.path;
      const selected = name === 'FabricaFaturamento' ? 'FactoryFixture'
        : ['ContaConvenio', 'ContaConvenioDetalhes'].includes(name) ? 'DestinationProbe' : 'IrrelevantPage';
      const contents = `import React from 'react'; import { ${selected} } from ${JSON.stringify(harness)};
        const Page = () => React.createElement(${selected}, ${JSON.stringify({ kind: name })});
        export default Page; export { Page as HistoricoValidacaoXml, Page as PopularHistoricoXml,
        Page as IntegradorDados, Page as IntegradorEasyLocal, Page as ConferenciaCorrecaoDetalhes };`;
      return { contents, loader: 'js', resolveDir: runnerRoot };
    });
  } }],
}).then(async result => {
  const inputs = Object.keys(result.metafile.inputs);
  if (inputs.some(input => /(^|\/)server\//.test(input))) throw new Error('Bundle carregou backend fora do recorte');
  if (!inputs.some(input => input.endsWith('client/src/App.tsx')) || !inputs.some(input => input.endsWith('components/EsteiraAmbulatorialPanel.tsx')) || !inputs.some(input => input.includes('wouter') && input.endsWith('index.js'))) {
    throw new Error('App/Panel/Wouter reais ausentes do bundle');
  }
  await writeFile(path.join(output, 'bundle-inputs.json'), JSON.stringify(inputs, null, 2) + '\n');
});

// Compile the ACTUAL application stylesheet, without decorative layout overrides.
const require = createRequire(import.meta.url);
const tailwindRequire = createRequire(require.resolve('@tailwindcss/vite'));
const { compile } = tailwindRequire('@tailwindcss/node');
const css = await readFile(path.join(sourceRoot, 'client/src/index.css'), 'utf8');
const compiler = await compile(css, { base: path.join(sourceRoot, 'client/src'), onDependency() {} });
const files = ['client/src/App.tsx', 'client/src/pages/NotFound.tsx',
  'client/src/components/EsteiraAmbulatorialPanel.tsx', 'client/src/components/contas/CobrancaContratualResumoAviso.tsx',
  ...['button', 'card', 'badge', 'input', 'label', 'select', 'table', 'dialog', 'textarea'].map(name => `client/src/components/ui/${name}.tsx`)];
const sources = await Promise.all(files.map(file => readFile(path.join(sourceRoot, file), 'utf8')));
sources.push(await readFile(harness, 'utf8'));
const tokens = sources.join('\n').match(/[A-Za-z0-9_:./\[\]#%!-]+/g) || [];
await writeFile(path.join(output, 'fixture.css'), compiler.build(tokens) + '\n');
await writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Itens Ambulatoriais — Fictício Offline</title><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script></html>\n');
const head = execFileSync('git', ['-C', sourceRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
await writeFile(path.join(output, 'manifest.json'), JSON.stringify({ sourceRoot, head, runnerRoot, realApp: app, realPanel: panel, realWouter: true, realNotFound: true, lazyStubs: replaced, destinationLimitation: 'Somente clique, rota e parâmetros; ContaConvenioDetalhes é probe, não backend/tela inteira.' }, null, 2) + '\n');
console.log(`Bundle offline pronto: App/Panel/Wouter reais; origem ${sourceRoot} (${head}).`);

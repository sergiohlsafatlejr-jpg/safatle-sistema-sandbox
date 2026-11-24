import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
if (process.argv.length !== 3 || process.argv[2] !== '--local-synthetic') {
  console.error('Recusado: obrigatório --local-synthetic; destino único 127.0.0.1:14000, banco novo qa_limpeza_<timestamp>.');
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const result = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'scripts/qa/limpeza-ambulatorial-tidb.vitest.config.ts'], {
  cwd: root,
  env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/ubuntu', TZ: 'UTC', QA_LOCAL_SYNTHETIC: '1' },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);

import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
if (process.env.QA_LOCAL_SYNTHETIC !== '1') throw new Error('Use run-limpeza-ambulatorial-tidb.mjs --local-synthetic');
export default defineConfig({
  root: resolve(dirname(fileURLToPath(import.meta.url)), '../..'),
  envDir: false,
  test: { environment: 'node', include: ['scripts/qa/limpeza-ambulatorial-tidb.test.ts'], pool: 'forks', minWorkers: 1, maxWorkers: 1, testTimeout: 120000, hookTimeout: 120000, fileParallelism: false },
});

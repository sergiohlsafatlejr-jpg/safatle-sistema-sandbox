import { defineConfig } from 'vitest/config';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../../../..');
export default defineConfig({
  root,
  resolve: { alias: { '@': path.join(root, 'client/src'), '@shared': path.join(root, 'shared') } },
  server: { host: '127.0.0.1', hmr: false },
  test: {
    environment: 'node', minWorkers: 1, maxWorkers: 1,
    include: ['client/src/lib/decisaoStatusExibicao.test.ts', 'client/src/lib/decisaoStatusExibicaoDom.test.ts', 'client/src/lib/aceiteValorRecursoExibicao.test.ts'],
  },
});

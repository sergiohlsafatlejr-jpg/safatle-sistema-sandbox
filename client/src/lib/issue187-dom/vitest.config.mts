import { defineConfig } from "vitest/config";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../../../..");
export default defineConfig({
  root,
  // Vite usa middlewareMode no Vitest; host numérico elimina a sondagem DNS de localhost.
  // O guard continua proibindo qualquer listen/conexão, inclusive loopback.
  server: { host: "127.0.0.1", hmr: false },
  test: {
    environment: "node",
    include: ["client/src/lib/importarDecisoesGlosaDom.test.ts"],
    minWorkers: 1,
    maxWorkers: 1,
  },
});

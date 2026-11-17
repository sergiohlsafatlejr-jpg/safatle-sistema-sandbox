import { beforeEach, expect, it, vi } from "vitest";
const deps = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb: deps.getDb }));
import { importarDecisoesGlosaPlanilha as importar } from "./importDecisoesGlosaPlanilhaService";
import { bancoSintetico, candidato, entrada, linha } from "./importDecisoesGlosaPlanilhaTestDb";
beforeEach(() => vi.clearAllMocks());
for (const recursoStatus of [null, "sem_recurso", "recurso_criado", "recurso_enviado", "recurso_deferido", "recurso_indeferido"]) {
  for (const recursoId of [null, 88]) {
    it(`Sim/Não preservam status ${recursoStatus}, FK ${recursoId}, zero, flag e defesa; importação não cria recurso`, async () => {
      const fake = bancoSintetico([candidato({ recursoStatus, recursoId, valorRecurso: "0.00", glosaAceita: 1, justificativaRecurso: "DEFESA ANTIGA" })]);
      deps.getDb.mockResolvedValue(fake.db);
      for (const decisao of ["Sim", "Não"]) {
        const payload = entrada({ linhas: [linha({ decisao })] });
        const preview = await importar(payload);
        expect(preview.aplicados).toBe(0);
        const result = await importar({ ...payload, aplicar: true, planoPrevio: preview.planoPrevio });
        expect(result.aplicados).toBe(1);
        expect(fake.state.rows[0]).toMatchObject({ recursoStatus, recursoId, valorRecurso: "0.00", glosaAceita: 1, justificativaRecurso: "DEFESA ANTIGA" });
        const replay = await importar({ ...payload, aplicar: true, planoPrevio: preview.planoPrevio });
        expect(replay.jaAplicados).toBe(1);
      }
      expect(fake.state.history).toHaveLength(2);
      expect(fake.state.commits).toBe(6);
    });
  }
}
it("preview versiona recursoId; troca de reserva antes da aplicação conflita sem escrita", async () => {
  const fake = bancoSintetico([candidato()]); deps.getDb.mockResolvedValue(fake.db);
  const payload = entrada({ linhas: [linha({ decisao: "Sim" })] }); const preview = await importar(payload);
  fake.state.rows[0].recursoId = 88;
  await expect(importar({ ...payload, aplicar: true, planoPrevio: preview.planoPrevio })).rejects.toMatchObject({ code: "CONFLICT" });
  expect(fake.state.updates).toBe(0); expect(fake.state.history).toHaveLength(0);
});

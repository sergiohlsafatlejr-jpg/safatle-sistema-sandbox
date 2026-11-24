import { describe, expect, it } from "vitest";
import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";
import { criarEpochsAmbulatoriais, invalidarOrigemAmbulatorial, pertenceOrigemAmbulatorial } from "./esteiraAmbulatorialCorretiva";

const auth: QueryKey = [["auth", "me"], { type: "query" }];
const profile: QueryKey = [["fabricaFaturamento", "dadosAuxiliares"], { type: "query" }];
const key = (endpoint: string, hospital?: number): QueryKey => [["fabricaFaturamento", endpoint], {
  type: "query", input: hospital === undefined ? {} : { hospitalEstabelecimentoId: hospital },
}];
const summary = key("resumoLotesAmbulatoriaisLimpeza", 1);
const review = key("revisaoLoteAmbulatorialLimpeza", 1);
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });

describe("origem ambulatorial — TanStack real sem transporte externo", () => {
  it("inclui os quatro endpoints novos; invalida resumo/revisão e agregados do hospital, não hospital alheio", async () => {
    const qc = client();
    try {
      for (const endpoint of ["resumoLotesAmbulatoriaisLimpeza", "revisaoLoteAmbulatorialLimpeza", "concluirLimpezaLoteAmbulatorial", "registrarEnvioLoteAmbulatorialLimpeza"])
        expect(pertenceOrigemAmbulatorial(key(endpoint, 1), [1])).toBe(true);
      const aggregate = key("resumoLotesAmbulatoriaisLimpeza");
      const other = key("resumoLotesAmbulatoriaisLimpeza", 2);
      for (const k of [summary, review, aggregate, other]) qc.setQueryData(k, { sintetico: true });
      await invalidarOrigemAmbulatorial(qc, [1]);
      for (const k of [summary, review, aggregate]) expect(qc.getQueryState(k)?.isInvalidated).toBe(true);
      expect(qc.getQueryState(other)?.isInvalidated).toBe(false);
      expect(pertenceOrigemAmbulatorial([["fabricaFaturamento", "listarContas"], { input: { escopoAtendimento: "hospitalar" }, type: "query" }])).toBe(false);
    } finally { qc.clear(); }
  });

  it("A pendente é cancelada/removida e não certificada após perfil B; B realiza fetch novo", async () => {
    const qc = client(); qc.setQueryData(auth, { id: 1 });
    const epochs = criarEpochsAmbulatoriais(qc);
    let finishA!: (value: { origem: string }) => void;
    let finishB!: (value: { origem: string }) => void;
    let reads = 0;
    const options = { queryKey: summary, retry: false, queryFn: () => {
      reads++;
      return new Promise<{ origem: string }>(resolve => { if (reads === 1) finishA = resolve; else finishB = resolve; });
    } };
    const observer = new QueryObserver(qc, { ...options, enabled: true });
    const unsubscribe = observer.subscribe(() => {});
    try {
      observer.setOptions({ ...options, enabled: false });
      qc.setQueryData(auth, { id: 2 });
      await qc.fetchQuery({ queryKey: profile, queryFn: async () => ({ meuPerfil: { usuarioId: 2 } }) });
      observer.setOptions({ ...options, enabled: true });
      expect(reads).toBe(2);
      finishA({ origem: "A" }); await Promise.resolve(); await Promise.resolve();
      expect(observer.getCurrentResult().data).toBeUndefined();
      const hash = qc.getQueryCache().find({ queryKey: summary, exact: true })!.queryHash;
      expect(epochs.frescaNoQueryScope(hash)).toBe(false);
      finishB({ origem: "B" });
      await qc.fetchQuery(options);
      expect(observer.getCurrentResult().data).toEqual({ origem: "B" });
      expect(epochs.frescaNoQueryScope(hash)).toBe(true);
    } finally { unsubscribe(); epochs.dispose(); qc.clear(); }
  });

  it("mudança de perfil do mesmo usuário e ABA removem resumo/revisão, exigindo leitura confirmada", async () => {
    const qc = client(); qc.setQueryData(auth, { id: 1 });
    const epochs = criarEpochsAmbulatoriais(qc);
    try {
      await qc.fetchQuery({ queryKey: summary, queryFn: async () => ({ origem: "A" }) });
      const hash = qc.getQueryCache().find({ queryKey: summary, exact: true })!.queryHash;
      qc.setQueryData(review, { hash: "a".repeat(64) });
      expect(epochs.frescaNoQueryScope(hash)).toBe(true);
      const previous = epochs.queryScope();
      qc.setQueryData(profile, { meuPerfil: { usuarioId: 1, setoresPermitidos: [] } });
      qc.setQueryData(profile, { meuPerfil: { usuarioId: 1, setoresPermitidos: ["limpeza_prontuario"] } });
      expect(epochs.queryScope()).not.toBe(previous);
      expect(qc.getQueryData(summary)).toBeUndefined(); expect(qc.getQueryData(review)).toBeUndefined();
      expect(epochs.frescaNoQueryScope(hash)).toBe(false);
      await qc.fetchQuery({ queryKey: summary, queryFn: async () => ({ origem: "nova" }) });
      expect(epochs.frescaNoQueryScope(hash)).toBe(true);
    } finally { epochs.dispose(); qc.clear(); }
  });

  it("setQueryData não confirma frescura de leitura na origem atual", () => {
    const qc = client(); const epochs = criarEpochsAmbulatoriais(qc);
    try {
      qc.setQueryData(summary, { origem: "cache prévio" });
      const hash = qc.getQueryCache().find({ queryKey: summary, exact: true })!.queryHash;
      expect(epochs.frescaNoQueryScope(hash)).toBe(false);
    } finally { epochs.dispose(); qc.clear(); }
  });
});

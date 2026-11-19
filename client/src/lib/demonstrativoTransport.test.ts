import { describe, expect, it } from "vitest";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { trpc } from "./trpc";
import { criarLinkLeiturasDemonstrativo, isLeituraDemonstrativo } from "./demonstrativoTransport";

const LISTA = "faturamentoUnificado.itensGlosadosDemonstrativo";
const OPCOES = "faturamentoUnificado.competenciasDemonstrativo";
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function until(predicate: () => boolean) {
  for (let n = 0; n < 100; n++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error("Estado sintético esperado não foi observado");
}
function setup(isolated = false) {
  const requests: string[][] = [];
  const operations: Array<{ path: string; input: any; signal: AbortSignal | null | undefined; reply: ReturnType<typeof deferred<any>> }> = [];
  // O fetch recebe o HTTP real do link. O servidor é apenas um contrato sintético
  // de batch não streaming: a resposta só está pronta depois de todas as operações.
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url), "http://offline.invalid");
    if (parsed.origin !== "http://offline.invalid") throw new Error("Rede externa proibida");
    const paths = parsed.pathname.replace("/api/trpc/", "").split(",");
    requests.push(paths);
    const inputs = JSON.parse(parsed.searchParams.get("input") || String(init?.body || "{}"));
    const batched = parsed.searchParams.get("batch") === "1";
    const batch = paths.map((path, index) => {
      const reply = deferred<any>();
      const operation = { path, input: superjson.deserialize(batched ? inputs[index] : inputs), signal: init?.signal, reply };
      operations.push(operation);
      return operation;
    });
    const result = await Promise.all(batch.map(async operation => {
      try { return { result: { data: superjson.serialize(await operation.reply.promise) } }; }
      catch { return { error: superjson.serialize({ message: "Falha sintética", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, path: operation.path } }) }; }
    }));
    return new Response(JSON.stringify(batched ? result : result[0]), { headers: { "Content-Type": "application/json" } });
  };
  const options = { url: "/api/trpc", transformer: superjson, fetch };
  const client = trpc.createClient({ links: [isolated ? criarLinkLeiturasDemonstrativo(options) : httpBatchLink(options)] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const observers: QueryObserver<any>[] = [];
  const observe = (path: string, hospital = 7, enabled = true, retry = false) => {
    const input = { estabelecimentoId: hospital, competencias: [], datasPagto: [], decisao: "todos", agrupamento: "guia", page: 1, pageSize: 50 };
    const options = { queryKey: [path, input], enabled, retry: retry ? 1 : false as const, retryDelay: 1,
      queryFn: ({ signal }: { signal: AbortSignal }) => (path === LISTA
        ? client.faturamentoUnificado.itensGlosadosDemonstrativo.query(input, { signal })
        : client.faturamentoUnificado.competenciasDemonstrativo.query({ estabelecimentoId: hospital }, { signal })) };
    const observer = new QueryObserver(queryClient, options);
    const unsubscribe = observer.subscribe(() => {});
    observers.push(observer);
    return { observer, options, unsubscribe };
  };
  const close = () => { observers.forEach(observer => observer.destroy()); queryClient.clear(); };
  return { observe, operations, requests, queryClient, client, close };
}

describe("Demonstrativo: lifecycle do transporte HTTP batch real (baseline main2a)", () => {
  it("prova head-of-line: lista concluída continua loading enquanto opções do mesmo batch pendem", async () => {
    const s = setup();
    try {
      const list = s.observe(LISTA);
      const options = s.observe(OPCOES);
      await until(() => s.operations.length === 2);
      expect(s.requests).toEqual([[LISTA, OPCOES]]);
      s.operations.find(op => op.path === LISTA)!.reply.resolve({ items: [], total: 0 });
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(list.observer.getCurrentResult()).toMatchObject({ status: "pending", fetchStatus: "fetching", isLoading: true, data: undefined });
      s.operations.find(op => op.path === OPCOES)!.reply.resolve([]);
      await until(() => list.observer.getCurrentResult().isSuccess);
      expect(options.observer.getCurrentResult().isSuccess).toBe(true);
      expect(list.observer.getCurrentResult()).toMatchObject({ isLoading: false, isFetching: false, data: { items: [], total: 0 } });
    } finally { s.close(); }
  });
  it("disabled sem hospital não é isLoading e não envia requisição", async () => {
    const s = setup();
    try {
      const list = s.observe(LISTA, 0, false);
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(list.observer.getCurrentResult()).toMatchObject({ status: "pending", fetchStatus: "idle", isLoading: false, isFetching: false });
      expect(s.requests).toEqual([]);
    } finally { s.close(); }
  });
  it("falha definitiva termina loading; não é vazia bem-sucedida", async () => {
    const s = setup();
    try {
      const list = s.observe(LISTA);
      await until(() => s.operations.length === 1);
      s.operations[0].reply.reject(new Error("Falha sintética"));
      await until(() => list.observer.getCurrentResult().isError);
      expect(list.observer.getCurrentResult()).toMatchObject({ isLoading: false, isFetching: false, data: undefined });
    } finally { s.close(); }
  });
  it("retry real permanece pending até a segunda resposta e recupera", async () => {
    const s = setup();
    try {
      const list = s.observe(LISTA, 7, true, true);
      await until(() => s.operations.length === 1);
      s.operations[0].reply.reject(new Error("Falha transitória sintética"));
      await until(() => s.operations.length === 2);
      expect(list.observer.getCurrentResult()).toMatchObject({ isLoading: true, failureCount: 1 });
      s.operations[1].reply.resolve({ items: [], total: 0 });
      await until(() => list.observer.getCurrentResult().isSuccess);
    } finally { s.close(); }
  });
  it("troca de hospital não usa dados tardios da origem como resposta do destino", async () => {
    const s = setup();
    try {
      const original = s.observe(LISTA, 7);
      await until(() => s.operations.length === 1);
      const destination = s.observe(LISTA, 9);
      original.observer.setOptions({ ...destination.options, placeholderData: undefined });
      await until(() => s.operations.length === 2);
      s.operations[0].reply.resolve({ items: [{ guia: "ORIGEM-FICTICIA" }], total: 1 });
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(original.observer.getCurrentResult()).toMatchObject({ isLoading: true, data: undefined });
      s.operations[1].reply.resolve({ items: [{ guia: "DESTINO-FICTICIO" }], total: 1 });
      await until(() => original.observer.getCurrentResult().isSuccess);
      expect(original.observer.getCurrentResult().data.items[0].guia).toBe("DESTINO-FICTICIO");
    } finally { s.close(); }
  });
});

describe("Demonstrativo: leituras isoladas corrigidas", () => {
  it("lista responde sem esperar opções pendentes e preserva entrada exata do HTTP", async () => {
    const s = setup(true);
    try {
      const list = s.observe(LISTA);
      const options = s.observe(OPCOES);
      await until(() => s.operations.length === 2);
      expect(s.requests).toEqual([[LISTA], [OPCOES]]);
      s.operations.find(op => op.path === LISTA)!.reply.resolve({ items: [{ guia: "FICTICIA" }], total: 1 });
      await until(() => list.observer.getCurrentResult().isSuccess);
      expect(options.observer.getCurrentResult().isLoading).toBe(true);
      expect(list.observer.getCurrentResult().data.items[0].guia).toBe("FICTICIA");
      expect(s.operations[0].input).toMatchObject({ estabelecimentoId: 7, competencias: [], datasPagto: [], decisao: "todos" });
      s.operations.find(op => op.path === OPCOES)!.reply.resolve([]);
    } finally { s.close(); }
  });
  it("cancelar a origem não aborta o destino independente", async () => {
    const s = setup(true);
    try {
      const origin = s.observe(LISTA, 7);
      const destination = s.observe(LISTA, 9);
      await until(() => s.operations.length === 2);
      origin.unsubscribe();
      await until(() => s.operations[0].signal!.aborted);
      expect(s.operations[1].signal!.aborted).toBe(false);
      s.operations[1].reply.resolve({ items: [{ guia: "DESTINO" }], total: 1 });
      await until(() => destination.observer.getCurrentResult().isSuccess);
      s.operations[0].reply.resolve({ items: [{ guia: "ORIGEM" }], total: 1 });
      expect(destination.observer.getCurrentResult().data.items[0].guia).toBe("DESTINO");
    } finally { s.close(); }
  });
  it("protocolo preserva espaços/zeros e demais filtros na serialização do link isolado", async () => {
    const s = setup(true);
    try {
      const input = { estabelecimentoId: 7, protocolo: " 000123 ", competencias: ["2026-10"], datasPagto: ["2026-10-01"], convenioId: 8, decisao: "aceita" as const, agrupamento: "guia" as const, page: 2, pageSize: 50 };
      const response = s.client.faturamentoUnificado.itensGlosadosDemonstrativo.query(input);
      await until(() => s.operations.length === 1);
      expect(s.operations[0].input).toEqual(input);
      s.operations[0].reply.resolve({ items: [], total: 0 });
      await response;
    } finally { s.close(); }
  });
  it("auth e dicionário ainda compartilham o batch original", async () => {
    const s = setup(true);
    try {
      const auth = s.client.auth.me.query();
      const dictionary = s.client.motivosGlosa.list.query();
      await until(() => s.operations.length === 2);
      expect(s.requests).toEqual([["auth.me", "motivosGlosa.list"]]);
      s.operations[0].reply.resolve(null);
      s.operations[1].reply.resolve([]);
      await Promise.all([auth, dictionary]);
    } finally { s.close(); }
  });
  it("escopo explícito nunca muda mutações ou consultas fora da página para HTTP simples", () => {
    expect(isLeituraDemonstrativo({ type: "query", path: LISTA })).toBe(true);
    for (const path of [LISTA, "faturamentoUnificado.recursarItensMarcadosDemonstrativo", "faturamentoUnificado.marcarGlosaAceitaDemonstrativo"]) {
      expect(isLeituraDemonstrativo({ type: "mutation", path })).toBe(false);
    }
    for (const path of ["auth.me", "motivosGlosa.list", "faturamentoUnificado.itensGlosadosConcilicao", "faturamentoUnificado.itensGlosadosDemonstrativoExtra"]) {
      expect(isLeituraDemonstrativo({ type: "query", path })).toBe(false);
    }
  });
});

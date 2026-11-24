import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
export const state: any = {
  reads: [],
  calls: [],
  invalidations: [],
  toasts: [],
  pendingReviews: [],
  pendingMutations: [],
  holdReviews: false,
  holdMutations: false,
  failList: false,
  holdList: false,
  failReview: false,
  empty: false,
  reviewOverride: {},
  listOverride: {},
  mutationError: null,
  concluded: false,
  sent: false,
};
export function identity(h = 1, lot = "FICTICIO-1", type = "ambulatorio_sadt") {
  return {
    hospitalEstabelecimentoId: h,
    convenioId: h + 55,
    numeroLote: lot,
    competencia: "2026/11",
    tipoAtendimento: type,
    arquivoXmlFinalId: h + 10,
  };
}
export function review(input: any) {
  return {
    identidade: { ...input },
    revisaoEsperada: (state.concluded ? "b" : "a").repeat(64),
    totalGuias: 3,
    totalItens: 9,
    valorTotal: "1825.30",
    podeConcluir: !state.sent,
    podeRegistrarEnvio: state.concluded && !state.sent,
    bloqueiosLimpeza: state.sent ? ["Lote já enviado ao convênio."] : [],
    bloqueiosEnvio: state.concluded
      ? []
      : ["Conclua a limpeza de todas as guias antes de registrar envio."],
    ...state.reviewOverride,
  };
}
const key = (endpoint: string, input?: any) => getQueryKey(proxy(endpoint.split(".")), input, "query");
function data(endpoint: string, input: any) {
  if (endpoint.endsWith("resumoLotesAmbulatoriaisLimpeza")) {
    const h = input?.hospitalEstabelecimentoId ?? 1;
    const type =
      input?.tipoAtendimento === "pronto_socorro"
        ? "pronto_socorro"
        : "ambulatorio_sadt";
    const lot = {
      ...identity(h, "FICTICIO-1", type),
      competencia: input?.competencia ?? "2026/11",
      chaveGrupo: "fake1",
      totalGuias: 3,
      totalItens: 9,
      valorTotal: "1825.30",
      guiasAguardando: state.concluded ? 0 : 3,
      guiasEmAndamento: 0,
      guiasConcluidas: state.concluded ? 3 : 0,
      guiasEnviadas: state.sent ? 3 : 0,
      statusLote: state.sent
        ? "enviado_convenio"
        : state.concluded
          ? "limpeza_concluida"
          : "aguardando_limpeza",
      ...state.listOverride,
    };
    return {
      lotes: state.empty
        ? []
        : [
            lot,
            {
              ...lot,
              numeroLote: "FICTICIO-2",
              arquivoXmlFinalId: h + 20,
              chaveGrupo: "fake2",
            },
          ],
      totalLotes: state.empty ? 0 : 2,
      totalGuias: state.empty ? 0 : 6,
      totalItens: state.empty ? 0 : 18,
      valorTotal: state.empty ? "0.00" : "3650.60",
    };
  }
  return {};
}
const internalError = () =>
  Object.assign(
    new Error(
      "SELECT secret /internal/patient DATABASE_URL https://private.example"
    ),
    { data: { code: "INTERNAL_SERVER_ERROR" } }
  );
function proxy(parts: string[] = []): any {
  return new Proxy(
    {},
    {
      get(_target, name) {
        const endpoint = parts.join(".");
        if (name === "_def") return () => ({ path: parts });
        if (name === "useQuery")
          return (input: any, options: any) =>
            useQuery({
              ...options,
              queryKey: key(endpoint, input),
              queryFn: () => {
                state.reads.push({ endpoint, input: structuredClone(input) });
                if (state.failList) return Promise.reject(internalError());
                if (state.holdList) return new Promise(() => {});
                return Promise.resolve(data(endpoint, input));
              },
            });
        if (name === "useMutation")
          return (options: any) =>
            useMutation({
              ...options,
              mutationFn: (input: any) => {
                state.calls.push({ endpoint, input: structuredClone(input) });
                if (state.mutationError)
                  return Promise.reject(
                    Object.assign(internalError(), {
                      data: { code: state.mutationError },
                    })
                  );
                if (state.holdMutations)
                  return new Promise((resolve, reject) =>
                    state.pendingMutations.push({ endpoint, resolve, reject })
                  );
                return Promise.resolve(mutationResult(endpoint));
              },
            });
        if (name === "useUtils")
          return () => {
            const qc = useQueryClient();
            function utilities(path: string[] = []): any {
              return new Proxy(
                {},
                {
                  get(_target, prop) {
                    const endpoint = path.join(".");
                    if (prop === "fetch")
                      return (input: any, options: any) =>
                        qc.fetchQuery({
                          queryKey: key(endpoint, input),
                          ...options,
                          queryFn: () => {
                            state.reads.push({
                              endpoint,
                              input: structuredClone(input),
                              options,
                            });
                            if (state.failReview)
                              return Promise.reject(internalError());
                            if (state.holdReviews)
                              return new Promise((resolve, reject) =>
                                state.pendingReviews.push({
                                  input,
                                  resolve,
                                  reject,
                                })
                              );
                            return Promise.resolve(review(input));
                          },
                        });
                    if (prop === "cancel")
                      return (input: any) =>
                        qc.cancelQueries({
                          queryKey: key(endpoint, input),
                          exact: true,
                        });
                    if (prop === "invalidate")
                      return () => {
                        state.invalidations.push(endpoint);
                        return qc.invalidateQueries({ queryKey: getQueryKey(proxy(path)) });
                      };
                    return utilities([...path, String(prop)]);
                  },
                }
              );
            }
            return utilities();
          };
        return proxy([...parts, String(name)]);
      },
    }
  );
}
function mutationResult(endpoint: string) {
  if (endpoint.endsWith("concluirLimpezaLoteAmbulatorial"))
    state.concluded = true;
  else state.sent = true;
  return {
    sucesso: true,
    totalGuias: 3,
    totalAlteradas: 3,
    totalItens: 9,
    valorTotal: "1825.30",
    revisaoEsperada: "c".repeat(64),
    mensagem: "PRIVATE INTERNAL MESSAGE MUST NOT DISPLAY",
  };
}
export const trpc = proxy();
export const control = {
  state,
  identity,
  review,
  resolveReview: (index = 0, override = {}) => {
    const p = state.pendingReviews.splice(index, 1)[0];
    p?.resolve({ ...review(p.input), ...override });
  },
  rejectReview: (index = 0) =>
    state.pendingReviews.splice(index, 1)[0]?.reject(internalError()),
  resolveMutation: () => {
    const p = state.pendingMutations.shift();
    p?.resolve(mutationResult(p.endpoint));
  },
  rejectMutation: () => state.pendingMutations.shift()?.reject(internalError()),
};

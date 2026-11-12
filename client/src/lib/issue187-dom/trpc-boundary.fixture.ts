import { useMutation } from "@tanstack/react-query";
export const calls: any[] = [];
export const waiting: any[] = [];
export const queryCalls: any[] = [];
export const refetches: string[] = [];
const dataFor = (name: string) =>
  name === "convenios.list"
    ? [
        { id: 11, nome: "Convênio Sintético A" },
        { id: 22, nome: "Convênio Sintético B" },
      ]
    : name === "glosa.itensGlosados"
      ? {
          items: [],
          total: 0,
          resumo: {
            totalItens: 0,
            totalValorGlosado: 0,
            totalValorCobrado: 0,
            percentualGlosa: 0,
            porTipo: [],
            porMotivo: [],
            porMotivoTexto: [],
          },
        }
      : name === "glosa.itensGlosadosAceitos"
        ? { items: [], total: 0, totalValorGlosado: 0 }
        : name === "glosa.resumo"
          ? { categorias: [], valorTotalGlosado: 0 }
          : undefined;
function proxy(parts: string[] = []): any {
  return new Proxy(
    {},
    {
      get(_target, key: string) {
        if (key === "useMutation")
          return () =>
            useMutation({
              mutationFn: (payload: any) => {
                const call = {
                  endpoint: parts.join("."),
                  payload: JSON.parse(JSON.stringify(payload)),
                };
                calls.push(call);
                return new Promise((resolve, reject) =>
                  waiting.push({ resolve, reject, call })
                );
              },
              retry: false,
            });
        if (key === "useQuery")
          return (input: any) => {
            const name = parts.join(".");
            queryCalls.push({ name, input });
            return {
              data: dataFor(name),
              isLoading: false,
              refetch: () => refetches.push(name),
            };
          };
        if (key === "useUtils") return () => ({});
        return proxy([...parts, key]);
      },
    }
  );
}
export const trpc = proxy();

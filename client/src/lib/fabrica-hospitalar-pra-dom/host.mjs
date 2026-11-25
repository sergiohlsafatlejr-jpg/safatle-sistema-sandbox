import React, { createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import Pagina from "../../pages/FabricaFaturamento";

const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: Infinity } } });
const requests = [];
const aux = {
  hospitais: [{ id: 20, nome: "Hospital sintético A" }, { id: 21, nome: "Hospital sintético B" }],
  convenios: [{ id: 40, nome: "Convênio sintético" }], colaboradores: [],
  meuPerfil: { isGestorFabrica: true, verRelatoriosGerenciais: false, setoresPermitidos: [] },
};
let mutations = 0;
export const trpc = { fabricaFaturamento: new Proxy({}, { get: (_, name) => ({
  useMutation: () => ({ isPending: false, mutate: () => { mutations++; throw new Error("Mutação proibida no host sintético"); } }),
  useQuery: (input, options = {}) => useQuery({
    queryKey: ["fabricaFaturamento", name, input],
    queryFn: () => {
      if (name === "dadosAuxiliares") return aux;
      if (name === "listarContas") return { contas: [], total: 0 };
      if (name === "resumoSetores") return new Promise((resolve, reject) => requests.push({ input, resolve, reject, done: false }));
      return null;
    },
    ...options,
  }),
}) }) };

window.PRA = {
  requests: () => requests.map(({ input, done }, index) => ({ input, done, index })),
  resolve: (index, total) => {
    const request = requests[index];
    request.done = true;
    request.resolve({ totalGeralContas: total, totalGeralValor: total * 100, porSetor: Object.fromEntries(
      ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "enviado_convenio"]
        .map(setor => [setor, { totalContas: total, valorTotal: total * 100, emFila: total, emAndamento: 0, devolvidasErro: 0, mediaHorasNoSetor: 0 }]),
    ) });
  },
  reject: index => {
    requests[index].done = true;
    requests[index].reject(new Error("SELECT token_sintetico_NAO_EXIBIR FROM paciente_sintetico"));
  },
  refetch: () => { void client.invalidateQueries({ queryKey: ["fabricaFaturamento", "resumoSetores"] }); },
  mutations: () => mutations,
};
createRoot(document.getElementById("root")).render(createElement(QueryClientProvider, { client }, createElement(Pagina)));

import { useQuery, useMutation } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

const setores = ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "recursos"];
export const state: any = {
  calls: [], reads: [], pending: [], hold: false, holdReads: false, failReads: false,
  user: 9001, setores, hospitais: [], override: {}, extraRows: false, mixed: false,
  placeholder: false, revision: 1,
};
export function row(id: number, h: number, setor: string) {
  return {
    id, hospitalEstabelecimentoId: h, hospitalNome: `Hospital Fictício ${h}`, convenioId: 55,
    convenioNome: "NOME NÃO CANÔNICO", numeroGuia: `GUIA-FICTICIA-${id}`, numeroLote: `LOTE-FICTICIO-${h}`,
    nomePaciente: `Pessoa Sintética ${id}`, tipoAtendimento: "pronto_socorro", setorAtual: setor,
    statusSetor: "concluido", valorFaturadoInicial: 990, valorFaturadoFinal: 0,
    statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0, arquivoXmlFinalId: 10,
    contaConvenioResumoId: 20 + id, updatedAt: "2026-11-23T12:00:00.000Z",
    expectedVersion: String(state.revision === 1 ? "a" : "b").repeat(64),
    exigeAuditoriaExterna: true, valorRegraAuditoria: "800.01",
    podeLiberarAuditoriaExterna: true, podeRegistrarEnvio: true,
    responsavelAtualId: state.user,
    ...state.override,
  };
}
function dataFor(path: string, input: any) {
  if (path === "auth.me") return state.user ? { id: state.user, name: "Operador Sintético", role: "operacional" } : null;
  if (path.endsWith("dadosAuxiliares")) return {
    hospitais: [1, 2].map(id => ({ id, nome: `Hospital Fictício ${id}` })),
    convenios: [{ id: 55, nome: "Convênio Sintético", estabelecimentoId: 1 }],
    meuPerfil: { usuarioId: state.user, isGestorFabrica: false, verRelatoriosGerenciais: false,
      setoresPermitidos: state.setores, hospitaisPermitidos: state.hospitais },
  };
  if (path.endsWith("resumoSetores")) return {
    porSetor: Object.fromEntries(["faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "enviado_convenio"]
      .map(s => [s, { totalContas: 4, valorTotal: 1800, emFila: 1, emAndamento: 1, devolvidasErro: 0, mediaHorasNoSetor: 0, ipasgoAcima800: s === "auditoria_externa" ? 7 : 0 }])),
  };
  const h = input?.hospitalEstabelecimentoId ?? 1;
  const id = h * 100 + (input?.page ?? 1);
  const contas = [row(id, h, input?.setorAtual)];
  if (state.extraRows) contas.push({ ...row(id + 10, h, input?.setorAtual), ...(state.mixed ? { numeroLote: "OUTRO-LOTE" } : {}) });
  // Autoritativo por DTO, sem nome do convênio e sem comparação local de float.
  return { contas: input?.apenasIpasgoAcima800 ? contas.filter(c => c.exigeAuditoriaExterna) : contas, total: 4, totalPages: 2 };
}
function proxy(parts: string[] = []): any {
  return new Proxy({}, { get(_target, key) {
    const endpoint = parts.join(".");
    if (key === "_def") return () => ({ path: parts });
    if (key === "useQuery") return (input: any, options: any) => useQuery({
      queryKey: getQueryKey(proxy(parts), input, "query"), ...options,
      ...(endpoint.endsWith("listarContas") && state.placeholder ? { placeholderData: (previous: unknown) => previous } : {}),
      queryFn: () => {
        state.reads.push({ endpoint, input });
        if (endpoint.endsWith("listarContas")) {
          if (state.failReads) return Promise.reject(new Error("Falha fictícia de leitura"));
          if (state.holdReads) return new Promise(() => {});
        }
        return Promise.resolve(dataFor(endpoint, input));
      },
    });
    if (key === "useMutation") return (options: any) => useMutation({ ...options, mutationFn: (input: any) => {
      state.calls.push({ endpoint, input: structuredClone(input) });
      return state.hold ? new Promise((resolve, reject) => state.pending.push({ resolve, reject })) : Promise.resolve({ mensagem: "Sucesso sintético" });
    } });
    return proxy([...parts, String(key)]);
  } });
}
export const trpc = proxy();
export const control = {
  state, row,
  resolve: () => state.pending.shift()?.resolve({ mensagem: "Sucesso sintético tardio" }),
  reject: () => state.pending.shift()?.reject(new Error("Falha sintética de mutação")),
};

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

const setores = ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario", "recursos"];
export const state: any = {
  calls: [], reads: [], pending: [], hold: false, holdReads: false, failReads: false,
  user: 9001, setores, hospitais: [], override: {}, extraRows: false, mixed: false,
  placeholder: false, revision: 1,
  lotes: false, holdSummary: false, pendingSummaries: [], concluded: false,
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
  if (path.endsWith("resumoLotesAmbulatoriaisLimpeza")) return {
    lotes: !state.lotes ? [] : [{ hospitalEstabelecimentoId: input?.hospitalEstabelecimentoId ?? 1,
      convenioId: 55, numeroLote: `SYN-SESSAO-${state.user}`, competencia: "2026/11",
      tipoAtendimento: "pronto_socorro", arquivoXmlFinalId: 10, chaveGrupo: "sintetico",
      totalGuias: 1, totalItens: 3, valorTotal: "0.00", guiasAguardando: state.concluded ? 0 : 1,
      guiasEmAndamento: 0, guiasConcluidas: state.concluded ? 1 : 0, guiasEnviadas: 0,
      statusLote: state.concluded ? "limpeza_concluida" : "aguardando_limpeza" }],
    totalLotes: state.lotes ? 1 : 0, totalGuias: state.lotes ? 1 : 0, totalItens: state.lotes ? 3 : 0, valorTotal: "0.00",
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
    if (key === "useUtils") return () => {
      const qc = useQueryClient();
      const utilities = (path: string[] = []): any => new Proxy({}, { get(_target, prop) {
        const queryKey = getQueryKey(proxy(path));
        if (prop === "invalidate") return () => qc.invalidateQueries({ queryKey });
        if (prop === "cancel") return (input: any) => qc.cancelQueries({ queryKey: getQueryKey(proxy(path), input, "query"), exact: true });
        if (prop === "fetch") return (input: any, options: any) => qc.fetchQuery({ queryKey: getQueryKey(proxy(path), input, "query"), ...options, queryFn: () => Promise.resolve(dataFor(path.join("."), input)) });
        return utilities([...path, String(prop)]);
      } });
      return utilities();
    };
    if (key === "useQuery") return (input: any, options: any) => useQuery({
      queryKey: getQueryKey(proxy(parts), input, "query"), ...options,
      ...(endpoint.endsWith("listarContas") && state.placeholder ? { placeholderData: (previous: unknown) => previous } : {}),
      queryFn: () => {
        state.reads.push({ endpoint, input, user: state.user });
        if (endpoint.endsWith("resumoLotesAmbulatoriaisLimpeza") && state.holdSummary) {
          const captured = dataFor(endpoint, input);
          return new Promise(resolve => state.pendingSummaries.push({ user: state.user, captured, resolve }));
        }
        if (endpoint.endsWith("listarContas")) {
          if (state.failReads) return Promise.reject(new Error("Falha fictícia de leitura"));
          if (state.holdReads) return new Promise(() => {});
        }
        return Promise.resolve(dataFor(endpoint, input));
      },
    });
    if (key === "useMutation") return (options: any) => useMutation({ ...options, mutationFn: (input: any) => {
      state.calls.push({ endpoint, input: structuredClone(input) });
      if (endpoint.endsWith("transicionarSetor") && input.setorDestino === "limpeza_prontuario" && input.statusDestino === "concluido") state.concluded = true;
      return state.hold ? new Promise((resolve, reject) => state.pending.push({ resolve, reject })) : Promise.resolve({ mensagem: "Sucesso sintético" });
    } });
    return proxy([...parts, String(key)]);
  } });
}
export const trpc = proxy();
export const control = {
  state, row,
  resolveSummary: (user: number) => {
    const index = state.pendingSummaries.findIndex((p: any) => p.user === user);
    if (index < 0) throw new Error("MISSING_PENDING_SUMMARY_" + user);
    const p = state.pendingSummaries.splice(index, 1)[0]; p.resolve(p.captured);
  },
  resolve: () => state.pending.shift()?.resolve({ mensagem: "Sucesso sintético tardio" }),
  reject: () => state.pending.shift()?.reject(new Error("Falha sintética de mutação")),
};

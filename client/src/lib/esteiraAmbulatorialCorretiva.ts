import type { QueryClient, QueryKey } from "@tanstack/react-query";

export const FAMILIAS_AMBULATORIAIS = [
  "listarContas", "resumoSetores", "resumoLotesAmbulatoriais", "resumoLotesSadtLimpeza",
  "resumoLotesAmbulatoriaisLimpeza", "revisaoLoteAmbulatorialLimpeza",
  "concluirLimpezaLoteAmbulatorial", "registrarEnvioLoteAmbulatorialLimpeza",
] as const;

export function caminhoConsulta(key: QueryKey): string {
  return Array.isArray(key[0]) ? key[0].join(".") : String(key[0]);
}

export function pertenceOrigemAmbulatorial(key: QueryKey, hospitais?: readonly number[]): boolean {
  const path = caminhoConsulta(key);
  const familia = FAMILIAS_AMBULATORIAIS.find(f => path === `fabricaFaturamento.${f}`);
  if (!familia) return false;
  const input = (key[1] as { input?: Record<string, unknown> } | undefined)?.input;
  if ((familia === "listarContas" || familia === "resumoSetores") && input?.escopoAtendimento !== "ambulatorial_ps") return false;
  // Incluir variantes agregadas (todos os hospitais), não as de internação/outros hospitais.
  const hospital = input?.hospitalEstabelecimentoId;
  return !hospitais || hospital === undefined || hospitais.includes(Number(hospital));
}

export function invalidarOrigemAmbulatorial(qc: QueryClient, hospitais?: readonly number[]) {
  return qc.invalidateQueries({ predicate: q => pertenceOrigemAmbulatorial(q.queryKey, hospitais) });
}

/** Cancelamento TanStack é síncrono, mesmo se o transporte não consumir AbortSignal.
 * Remover depois impede que uma nova sessão adira à Promise/cache anterior.
 * Não cancela mutações nem acrescenta parâmetros ao contrato RPC.
 */
export function descartarOrigemAmbulatorial(qc: QueryClient, somenteLotesLimpeza = false) {
  const predicate = (q: { queryKey: QueryKey }) => somenteLotesLimpeza
    ? ["fabricaFaturamento.resumoLotesAmbulatoriaisLimpeza", "fabricaFaturamento.revisaoLoteAmbulatorialLimpeza"].includes(caminhoConsulta(q.queryKey))
    : pertenceOrigemAmbulatorial(q.queryKey);
  void qc.cancelQueries({ predicate });
  qc.removeQueries({ predicate });
}

/** Epochs por evento, não timestamps, IDs, hashes de dados ou igualdade de comprimento.
 * O cache pode voltar A→B→A entre renders: cada evento ainda avança o contador bigint.
 */
export function criarEpochsAmbulatoriais(qc: QueryClient) {
  let sequencia = 0n;
  let revisao = "0";
  let sessao = "0";
  let identidade: unknown = qc.getQueryData([["auth", "me"], { type: "query" }]);
  const idUsuario = (data: unknown) => data && typeof data === "object" && "id" in data ? String(data.id) : "sem-sessao";
  let usuario = idUsuario(identidade);
  const leituras = new Map<string, string>();
  const sucessos = new Map<string, bigint>();
  const sessaoInicioLeitura = new Map<string, string>();
  let perfil = "0";
  const queryScope = () => `${sessao}/${perfil}`;
  const scopeInicioLeitura = new Map<string, string>();
  const sucessosNoScope = new Map<string, string>();
  const listeners = new Set<() => void>();
  const unsubscribe = qc.getQueryCache().subscribe(event => {
    if (!["updated", "added", "removed"].includes(event.type)) return;
    const path = caminhoConsulta(event.query.queryKey);
    if (path !== "auth.me" && path !== "fabricaFaturamento.dadosAuxiliares" && !pertenceOrigemAmbulatorial(event.query.queryKey)) return;
    const nova = ++sequencia;
    revisao = nova.toString();
    let mudouOrigem = false;
    if (path === "auth.me") {
      identidade = event.type === "removed" ? undefined : event.query.state.data;
      const id = idUsuario(identidade);
      if (usuario !== id) { usuario = id; sessao = revisao; mudouOrigem = true; }
    }
    // Perfil/refetch/erro/revogação (inclusive A→B→A) cercam a origem da listagem.
    if (path === "fabricaFaturamento.dadosAuxiliares") { perfil = revisao; mudouOrigem = true; }
    // Todos os eventos de leitura invalidam consentimentos anteriores, inclusive erro/refetch/ABA.
    leituras.set(event.query.queryHash, revisao);
    if (event.type === "removed") {
      sucessos.delete(event.query.queryHash); sessaoInicioLeitura.delete(event.query.queryHash);
      sucessosNoScope.delete(event.query.queryHash); scopeInicioLeitura.delete(event.query.queryHash);
    }
    if (event.type === "updated" && event.action.type === "fetch") {
      sessaoInicioLeitura.set(event.query.queryHash, sessao);
      scopeInicioLeitura.set(event.query.queryHash, queryScope());
      sucessosNoScope.delete(event.query.queryHash);
    }
    if (event.type === "updated" && event.action.type === "success" && sessaoInicioLeitura.get(event.query.queryHash) === sessao)
      sucessos.set(event.query.queryHash, nova);
    if (event.type === "updated" && event.action.type === "success" && !event.action.manual
      && scopeInicioLeitura.get(event.query.queryHash) === queryScope())
      sucessosNoScope.set(event.query.queryHash, queryScope());
    // Antes do próximo render/efeito: resposta pendente não pode ganhar origem B.
    if (mudouOrigem) descartarOrigemAmbulatorial(qc, true);
    listeners.forEach(f => f());
  });
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => revisao,
    sessao: () => sessao,
    usuario: () => usuario,
    leitura: (hash: string) => leituras.get(hash) ?? "0",
    frescaNaSessao: (hash: string) => sessao === "0" || (sucessos.get(hash) ?? 0n) > BigInt(sessao),
    queryScope,
    frescaNoQueryScope: (hash: string) => sucessosNoScope.get(hash) === queryScope(),
    dispose: unsubscribe,
  };
}

export interface ContaOperacionalAmbulatorial {
  id: number;
  hospitalEstabelecimentoId: number;
  convenioId: number | null;
  numeroLote: string | null;
  tipoAtendimento: string;
  setorAtual: string;
  statusSetor: string;
  expectedVersion: string;
  updatedAt: string | null;
  arquivoXmlFinalId: number | null;
  contaConvenioResumoId: number | null;
  statusAuditoriaRegras: string;
  totalDivergenciasRegras: number;
  exigeAuditoriaExterna: boolean;
  valorRegraAuditoria: string | null;
  podeLiberarAuditoriaExterna: boolean;
  podeRegistrarEnvio: boolean;
  responsavelAtualId?: number | null;
}

export function versaoValida(conta: ContaOperacionalAmbulatorial) {
  return Number.isSafeInteger(conta.id) && conta.id > 0 && /^[a-f0-9]{64}$/.test(conta.expectedVersion ?? "");
}

export function snapshotIntegro(conta: ContaOperacionalAmbulatorial) {
  return versaoValida(conta) && Number.isSafeInteger(conta.hospitalEstabelecimentoId) && conta.hospitalEstabelecimentoId > 0
    && Number.isSafeInteger(conta.convenioId) && Number(conta.convenioId) > 0
    && typeof conta.numeroLote === "string" && conta.numeroLote.trim().length > 0
    && ["pronto_socorro", "ambulatorio_sadt"].includes(conta.tipoAtendimento)
    && Number.isSafeInteger(conta.arquivoXmlFinalId) && Number(conta.arquivoXmlFinalId) > 0
    && Number.isSafeInteger(conta.contaConvenioResumoId) && Number(conta.contaConvenioResumoId) > 0
    && typeof conta.updatedAt === "string" && Number.isFinite(Date.parse(conta.updatedAt))
    && typeof conta.exigeAuditoriaExterna === "boolean" && typeof conta.podeLiberarAuditoriaExterna === "boolean"
    && typeof conta.podeRegistrarEnvio === "boolean" && typeof conta.valorRegraAuditoria === "string"
    && /^\d+(?:\.\d+)?$/.test(conta.valorRegraAuditoria);
}

export function regrasConformes(conta: ContaOperacionalAmbulatorial) {
  return ["conforme", "revisado"].includes(conta.statusAuditoriaRegras) && conta.totalDivergenciasRegras === 0;
}

export function mesmaRemessa(contas: readonly ContaOperacionalAmbulatorial[]) {
  if (!contas.length) return false;
  const identidade = (c: ContaOperacionalAmbulatorial) => JSON.stringify([c.hospitalEstabelecimentoId, c.convenioId, c.numeroLote, c.tipoAtendimento, c.arquivoXmlFinalId]);
  return contas.every(c => identidade(c) === identidade(contas[0]));
}

export function assinaturaSnapshot(c: ContaOperacionalAmbulatorial) {
  return JSON.stringify([c.id, c.expectedVersion, c.hospitalEstabelecimentoId, c.convenioId, c.numeroLote,
    c.tipoAtendimento, c.setorAtual, c.statusSetor, c.updatedAt, c.arquivoXmlFinalId,
    c.contaConvenioResumoId, c.statusAuditoriaRegras, c.totalDivergenciasRegras,
    c.exigeAuditoriaExterna, c.valorRegraAuditoria, c.podeLiberarAuditoriaExterna, c.podeRegistrarEnvio, c.responsavelAtualId]);
}

/** Somar a projeção decimal do servidor exatamente; zero não cai no valor inicial. */
export function somarValoresAutoritativos(valores: readonly (string | null)[]): string {
  const validos = valores.filter((v): v is string => typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v));
  const escala = Math.max(0, ...validos.map(v => v.split(".")[1]?.length ?? 0));
  const soma = validos.reduce((acc, v) => {
    const [inteiro, fracao = ""] = v.split(".");
    return acc + BigInt(inteiro + fracao.padEnd(escala, "0"));
  }, 0n).toString().padStart(escala + 1, "0");
  return escala ? `${soma.slice(0, -escala)}.${soma.slice(-escala)}` : soma;
}

export function protocoloExternoValido(protocolo: string) {
  const p = protocolo.trim();
  return p.length >= 3 && p.length <= 120 && !/^(?:PROT-(?:ENV|AMB|SAF)|EXEMPLO|PENDENTE|TESTE|N\/A|SEM PROTOCOLO)/i.test(p);
}

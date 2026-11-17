// Contrato agregado: não adicionar pacientes, contas individuais ou equipe.
export interface PainelTvPublicoIndicadores {
  hospitalNome: string;
  competencia: string;
  updatedAt: number;
  expiresAt: number;
  totalContas: number;
  valorTotal: number;
  totalFaturadas: number;
  totalEnviadas: number;
  metaContas: number;
  metaValor: number;
  vencidas25d: number;
  sla60h: number;
  devolvidasErro: number;
  setores: Array<{
    id: string;
    nome: string;
    totalContas: number;
    valorTotal: number;
    emFila: number;
    emAndamento: number;
    devolvidasErro: number;
  }>;
}

export const PAINEL_TV_REFRESH_MS = 30_000;
export const PAINEL_TV_REQUEST_MAX_MS = 15_000;
export const isPainelTvPublicoPath = (pathname: string) => pathname === "/painel-tv";

export function parsePainelTvHash(hash: string): { token: string | null; estado: "valido" | "ausente" | "invalido" } {
  if (!hash || hash === "#") return { token: null, estado: "ausente" };
  if (!hash.startsWith("#chave=") || hash.includes("&")) return { token: null, estado: "invalido" };
  try {
    const token = decodeURIComponent(hash.slice(7));
    if (!/^[A-Za-z0-9_-]{16,1200}$/.test(token)) return { token: null, estado: "invalido" };
    return { token, estado: "valido" };
  } catch {
    return { token: null, estado: "invalido" };
  }
}

export type EscopoEmissaoPainelTv =
  | { escopo: "todos"; competencia: string }
  | { hospitalEstabelecimentoId: number; competencia: string };

export function escopoEmissaoPainelTv(hospitalId: number | undefined, competencia: string): EscopoEmissaoPainelTv | null {
  if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) return null;
  // Somente undefined representa a aba Todos. null e IDs inválidos não ampliam o escopo.
  if (hospitalId === undefined) return { escopo: "todos", competencia };
  return Number.isSafeInteger(hospitalId) && hospitalId > 0 && hospitalId !== 2160001
    ? { hospitalEstabelecimentoId: hospitalId, competencia } : null;
}

export function criarLinkPainelTv(origin: string, token: string) {
  return `${origin}/painel-tv#chave=${encodeURIComponent(token)}`;
}

export function erroPermanentePainelTv(error: unknown) {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return code === "NOT_FOUND" || code === "BAD_REQUEST" || code === "UNAUTHORIZED" || code === "FORBIDDEN";
}

export type EstadoPainelTvPublico = "carregando" | "pronto" | "indisponivel" | "invalido";

/** Uma instância por token: abort real, deadline e expiração não dependem da Promise. */
export function iniciarPollingPainelTv(
  consultar: (signal: AbortSignal) => Promise<PainelTvPublicoIndicadores>,
  publicar: (data: PainelTvPublicoIndicadores | null, estado: EstadoPainelTvPublico) => void,
  schedule: typeof setTimeout = setTimeout,
  cancel: typeof clearTimeout = clearTimeout,
) {
  let ativo = true;
  let encerrado = false;
  let proximaConsulta: ReturnType<typeof setTimeout> | undefined;
  let timerExpiracao: ReturnType<typeof setTimeout> | undefined;
  let expiresAt: number | undefined;
  let pendente: { controller: AbortController; deadline: number; timer: ReturnType<typeof setTimeout> } | undefined;

  const cancelarPendente = (abortar: boolean) => {
    const request = pendente;
    pendente = undefined; // Invalida antes do abort, inclusive rejeições síncronas/tardias.
    if (request) {
      cancel(request.timer);
      if (abortar) request.controller.abort();
    }
  };
  const encerrar = () => {
    encerrado = true;
    cancel(proximaConsulta);
    cancel(timerExpiracao);
    cancelarPendente(true);
    publicar(null, "invalido");
  };
  const venceu = () => expiresAt !== undefined && Date.now() >= expiresAt;
  const armarExpiracao = () => {
    cancel(timerExpiracao);
    if (!ativo || encerrado || expiresAt === undefined) return;
    if (venceu()) { encerrar(); return; }
    // Links de 30 dias excedem o limite de um timeout JS (~24,8 dias).
    timerExpiracao = schedule(armarExpiracao, Math.min(expiresAt - Date.now(), 2_147_483_647));
  };
  const agendarConsulta = () => {
    if (!ativo || encerrado) return;
    proximaConsulta = schedule(() => { void atualizar(); }, PAINEL_TV_REFRESH_MS);
  };
  const atualizar = async () => {
    proximaConsulta = undefined;
    if (!ativo || encerrado || pendente) return;
    if (venceu()) { encerrar(); return; }
    const controller = new AbortController();
    const request = {
      controller,
      deadline: Date.now() + PAINEL_TV_REQUEST_MAX_MS,
      timer: schedule(() => {
        if (!ativo || encerrado || pendente !== request) return;
        if (venceu()) { encerrar(); return; }
        cancelarPendente(true);
        publicar(null, "indisponivel");
        agendarConsulta();
      }, PAINEL_TV_REQUEST_MAX_MS),
    };
    pendente = request;
    try {
      const data = await consultar(controller.signal);
      if (!ativo || encerrado || pendente !== request) return;
      if (venceu() || !Number.isFinite(data.expiresAt) || data.expiresAt <= Date.now()) {
        encerrar();
        return;
      }
      // Também protege callbacks tardios quando o event loop atrasou o timer.
      if (Date.now() >= request.deadline) {
        cancelarPendente(true);
        publicar(null, "indisponivel");
        agendarConsulta();
        return;
      }
      cancelarPendente(false);
      expiresAt = Math.min(expiresAt ?? data.expiresAt, data.expiresAt);
      armarExpiracao();
      publicar(data, "pronto");
      agendarConsulta();
    } catch (error) {
      if (!ativo || encerrado || pendente !== request) return;
      if (venceu() || erroPermanentePainelTv(error)) { encerrar(); return; }
      cancelarPendente(true);
      publicar(null, "indisponivel");
      agendarConsulta();
    }
  };
  publicar(null, "carregando");
  void atualizar();
  return () => {
    ativo = false;
    cancel(proximaConsulta);
    cancel(timerExpiracao);
    cancelarPendente(true);
  };
}

/** Invalida também clipboard e emissões concluídas depois de fechar/trocar escopo. */
export class PainelTvOperacaoAtual {
  private versao = 0;
  invalidar() { this.versao++; }
  iniciar() { return ++this.versao; }
  vigente(ticket: number) { return ticket === this.versao; }
}

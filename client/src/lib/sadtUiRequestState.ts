/** Tickets locais de UI: não são credenciais nem substituem CAS/validação no servidor. */
export interface SadtUiRequestTicket {
  readonly owner: symbol;
  readonly generation: number;
  readonly request: number;
  readonly context: string;
  readonly file: unknown;
}

export function createSadtUiRequestState() {
  const owner = Symbol("sadt-ui-request");
  let generation = 0;
  let request = 0;
  return {
    issue(context: string, file?: unknown): SadtUiRequestTicket {
      return Object.freeze({ owner, generation, request: ++request, context, file });
    },
    invalidate() {
      generation++;
      request++;
    },
    isCurrent(ticket: SadtUiRequestTicket | undefined, context: string, file?: unknown): boolean {
      return Boolean(ticket && ticket.owner === owner && ticket.generation === generation &&
        ticket.request === request && ticket.context === context && ticket.file === file);
    },
  };
}

/** Canonicaliza apenas IDs já fornecidos; não escolhe contas, nem aceita duplicados. */
export function sadtUiIdsContext(ids: readonly number[] | undefined): number[] | null {
  return ids ? [...ids].sort((a, b) => a - b) : null;
}

export function sadtUiRevisaoValida(revisao: unknown): revisao is string {
  return typeof revisao === "string" && /^[a-f0-9]{64}$/.test(revisao);
}

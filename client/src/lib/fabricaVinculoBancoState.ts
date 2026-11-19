export type IdentidadeVinculoBanco = Readonly<{
  contaId: number;
  hospitalId: number;
  atendimento: string;
  revision: string;
}>;
export type FabricaVinculoTicket = Readonly<IdentidadeVinculoBanco & {
  opening: number;
  generation: number;
}>;

export function identidadeVinculoBanco(conta: any): IdentidadeVinculoBanco {
  return Object.freeze({ contaId: Number(conta.id), hospitalId: Number(conta.hospitalEstabelecimentoId),
    atendimento: String(conta.numeroAtendimento || "").trim(), revision: String(conta.expectedVersion || "") });
}
const same = (a: IdentidadeVinculoBanco, b: IdentidadeVinculoBanco) =>
  a.contaId === b.contaId && a.hospitalId === b.hospitalId &&
  a.atendimento === b.atendimento && a.revision === b.revision;

/** Só memória da página. Nenhum dado ou ticket é persistido no navegador. */
export class FabricaVinculoBancoState {
  private opening = 0;
  private generation = 0;
  private identity: IdentidadeVinculoBanco | null = null;
  private active: FabricaVinculoTicket | null = null;

  open(conta: any): void {
    this.close();
    ++this.opening;
    this.identity = identidadeVinculoBanco(conta);
  }
  close(): void {
    this.invalidate();
    this.identity = null;
  }
  invalidate(): void {
    ++this.generation;
    this.active = null;
  }
  matches(conta: any): boolean {
    return this.identity !== null && same(this.identity, identidadeVinculoBanco(conta));
  }
  get isOpen(): boolean { return this.identity !== null; }
  begin(conta: any): FabricaVinculoTicket | null {
    if (!this.matches(conta)) return null;
    const ticket = Object.freeze({ ...this.identity!, opening: this.opening, generation: ++this.generation });
    this.active = ticket;
    return ticket;
  }
  isCurrent(ticket: FabricaVinculoTicket): boolean {
    return this.active === ticket && this.identity !== null && same(this.identity, ticket) &&
      this.opening === ticket.opening && this.generation === ticket.generation;
  }
  consume(ticket: FabricaVinculoTicket): boolean {
    if (!this.isCurrent(ticket)) return false;
    this.active = null;
    return true;
  }
}

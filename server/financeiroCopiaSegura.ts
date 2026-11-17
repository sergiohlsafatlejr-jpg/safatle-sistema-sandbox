import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { finEmpresas, permissoesEstabelecimento, users } from "../drizzle/schema";
import type { getDb } from "./db";

type ConexaoCopia = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">;

/** Ponto de autorização da cópia: leitura corrente bloqueante na MESMA transação
 * do INSERT. Ordem: usuário -> permissão existente -> empresas (PK crescente).
 * UPDATE/DELETE de papel/permissão disputa estes registros até o commit: uma
 * revogação já confirmada é observada; uma posterior aguarda a cópia terminar.
 * Ausência/ambiguidade nega, sem depender de gap lock ou do papel do contexto.
 * Não usar este helper fora da transação nem segurar locks em efeitos externos.
 * Mantém o contrato vigente: admin autoritativo OU podeEditar da unidade.
 */
export async function autorizarCopiaFinanceira(tx: ConexaoCopia, userId: number, estabelecimentoId: number) {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso ao estabelecimento" });
  }
  const [user] = await tx.select({ id: users.id, role: users.role }).from(users)
    .where(eq(users.id, userId)).for("update");
  if (!user) throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso ao estabelecimento" });
  if (user.role === "admin") return;
  const permissoes = await tx.select({ id: permissoesEstabelecimento.id, podeEditar: permissoesEstabelecimento.podeEditar })
    .from(permissoesEstabelecimento).where(and(
      eq(permissoesEstabelecimento.userId, userId),
      eq(permissoesEstabelecimento.estabelecimentoId, estabelecimentoId),
    )).for("update");
  if (permissoes.length !== 1 || permissoes[0].podeEditar !== "sim") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Sem acesso ao estabelecimento" });
  }
}

export async function bloquearEmpresasDaCopia(
  tx: ConexaoCopia, estabelecimentoId: number, registros: ReadonlyArray<{ empresaId: number | null }>,
) {
  const ids = [...new Set(registros.map(r => r.empresaId))];
  if (ids.some(id => id == null || !Number.isSafeInteger(id) || id <= 0)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Empresa financeira fora da unidade" });
  }
  const ordenados = (ids as number[]).sort((a, b) => a - b);
  for (const id of ordenados) {
    const [empresa] = await tx.select({ id: finEmpresas.id }).from(finEmpresas)
      .where(and(eq(finEmpresas.id, id), eq(finEmpresas.estabelecimentoId, estabelecimentoId))).for("update");
    if (!empresa) throw new TRPCError({ code: "FORBIDDEN", message: "Empresa financeira fora da unidade" });
  }
  return new Set(ordenados);
}

/** O esquema atual não possui origem/competência imutáveis nem ledger mensal.
 * Observações/descrição/campos de boleto não são ledger: writers podem editá-los
 * ou excluí-los. Não inferir identidade por conteúdo nem prometer idempotência.
 * Reativação exige contrato durável e migração coordenada, fora deste recorte.
 */
export function bloquearAvancoMensalSemIdentidadeDuravel(avancarMeses?: number): void {
  if (avancarMeses !== undefined) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Avanço mensal indisponível: identidade durável de origem e competência ainda não implementada. Nada foi duplicado; não repita por outro caminho.",
    });
  }
}

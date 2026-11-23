import { useRef } from "react";
import {
  resolverGlosaDicionario,
  type MotivoGlosaPersonalizadoRef,
} from "@shared/glossaryGlosas";

/** Revisão local exata (não é hash). Mudanças A-B-A nunca revivem um token.
 * Dados de React Query são imutáveis: identidade + dataUpdatedAt + estados de
 * fetch/erro/placeholder capturam atualizações do cache, inclusive no mesmo ms.
 * Não serializa payloads nem guarda gerações anteriores. BigInt evita overflow.
 */
export function useRevisaoDemonstrativo(
  dependencias: readonly unknown[]
): string {
  const anterior = useRef<{
    dependencias: readonly unknown[];
    geracao: bigint;
  } | null>(null);
  if (!anterior.current) anterior.current = { dependencias, geracao: 0n };
  else if (
    dependencias.length !== anterior.current.dependencias.length ||
    dependencias.some(
      (valor, indice) =>
        !Object.is(valor, anterior.current!.dependencias[indice])
    )
  ) {
    anterior.current = { dependencias, geracao: anterior.current.geracao + 1n };
  }
  return anterior.current.geracao.toString();
}

/** Preserva o primeiro código cadastrado (semântica de Array.find), inclusive
 * quando sua descrição está vazia. A normalização final continua no resolver.
 * Resolve o código uma vez sem personalizados e consulta Map em O(1).
 */
export function indexarDicionarioDemonstrativo(
  motivos: readonly MotivoGlosaPersonalizadoRef[] = []
) {
  const porCodigo = new Map<string, MotivoGlosaPersonalizadoRef>();
  for (const motivo of motivos) {
    const codigo = String(motivo.codigo).trim();
    if (!porCodigo.has(codigo)) porCodigo.set(codigo, motivo);
  }
  return (codigo?: string | null, motivo?: string | null) => {
    const padrao = resolverGlosaDicionario(codigo, motivo);
    if (!padrao) return null;
    const personalizado = porCodigo.get(padrao.codigo);
    return personalizado
      ? resolverGlosaDicionario(codigo, motivo, [personalizado])
      : padrao;
  };
}

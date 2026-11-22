import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";
import { estabelecimentos, permissoesEstabelecimento, users } from "../../../drizzle/schema";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  TIPO_RELATORIO_INTELIGENTE_VALUES,
  type DefinicaoRelatorioInteligente,
  type ModuloPermissaoRelatorio,
  type TipoRelatorioInteligente,
} from "../../../shared/relatoriosInteligentes";
import { getDb, verificarAcessoModulo, verificarPermissaoEstabelecimento } from "../../db";

export interface IdentidadeUsuarioRelatorio {
  id: number;
  role: string;
  name?: string | null;
  email?: string | null;
}

/**
 * Verifica se o usuário possui acesso de visualização ao estabelecimento
 * e a permissão granular exigida pelo relatório inteligente solicitado.
 * Falha fechado (fail-closed) em qualquer ausência de vínculo ou banco indisponível.
 */
export async function verificarPermissaoRelatorioInteligente(
  user: IdentidadeUsuarioRelatorio | null | undefined,
  estabelecimentoId: number,
  tipoRelatorio: TipoRelatorioInteligente,
): Promise<boolean> {
  if (!user || !Number.isInteger(user.id) || user.id <= 0) return false;
  if (!Number.isInteger(estabelecimentoId) || estabelecimentoId <= 0) return false;

  const definicao = CATALOGO_RELATORIOS_INTELIGENTES[tipoRelatorio];
  if (!definicao) return false;

  if (user.role === "admin") {
    return true;
  }

  const podeVisualizar = await verificarPermissaoEstabelecimento(
    user.id,
    estabelecimentoId,
    "visualizar",
  );
  if (!podeVisualizar) return false;

  const resultados = await Promise.all(
    definicao.permissoesAceitas.map((mod) =>
      verificarAcessoModulo(user.id, estabelecimentoId, mod),
    ),
  );

  if (definicao.modoPermissao === "todas") {
    return resultados.every(Boolean);
  }
  return resultados.some(Boolean);
}

export async function exigirPermissaoRelatorioInteligente(
  user: IdentidadeUsuarioRelatorio | null | undefined,
  estabelecimentoId: number,
  tipoRelatorio: TipoRelatorioInteligente,
): Promise<void> {
  if (!user || !Number.isInteger(user.id) || user.id <= 0) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Autenticação obrigatória." });
  }
  if (!Number.isInteger(estabelecimentoId) || estabelecimentoId <= 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Estabelecimento válido é obrigatório para gerar relatórios.",
    });
  }
  const permitido = await verificarPermissaoRelatorioInteligente(
    user,
    estabelecimentoId,
    tipoRelatorio,
  );
  if (!permitido) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Usuário sem permissão para gerar este relatório neste estabelecimento.",
    });
  }
}

export async function listarModulosPermitidosNoEstabelecimento(
  user: IdentidadeUsuarioRelatorio,
  estabelecimentoId: number,
): Promise<Set<ModuloPermissaoRelatorio>> {
  const todosModulos: ModuloPermissaoRelatorio[] = [
    "relFaturadoRecebido",
    "relatoriosGlosasBi",
    "relComparativoMesAMes",
    "relVisitaHospitalar",
    "relVisitasFaturadasXml",
    "relOxUti",
    "relOxUtiFaturado",
    "relResumoPacienteOxUti",
    "relLaboratorio",
    "relUltrassom",
    "relFisioterapia",
    "relAtendimentos",
    "relCustos",
  ];

  if (user.role === "admin") {
    return new Set(todosModulos);
  }

  const podeVisualizar = await verificarPermissaoEstabelecimento(
    user.id,
    estabelecimentoId,
    "visualizar",
  );
  if (!podeVisualizar) return new Set();

  const checagens = await Promise.all(
    todosModulos.map(async (mod) => ({
      mod,
      ok: await verificarAcessoModulo(user.id, estabelecimentoId, mod),
    })),
  );

  return new Set(checagens.filter((c) => c.ok).map((c) => c.mod));
}

export async function listarRelatoriosPermitidosUsuario(
  user: IdentidadeUsuarioRelatorio,
  estabelecimentoId: number,
): Promise<DefinicaoRelatorioInteligente[]> {
  const modulosPermitidos = await listarModulosPermitidosNoEstabelecimento(user, estabelecimentoId);
  if (modulosPermitidos.size === 0) return [];

  return TIPO_RELATORIO_INTELIGENTE_VALUES.map((tipo) => CATALOGO_RELATORIOS_INTELIGENTES[tipo])
    .filter((def) => {
      if (def.modoPermissao === "todas") {
        return def.permissoesAceitas.every((m) => modulosPermitidos.has(m));
      }
      return def.permissoesAceitas.some((m) => modulosPermitidos.has(m));
    })
    .sort((a, b) => a.ordemExibicao - b.ordemExibicao);
}

export async function listarEstabelecimentosPermitidosUsuario(
  user: IdentidadeUsuarioRelatorio,
): Promise<Array<{ id: number; nome: string }>> {
  const db = await getDb();
  if (!db) return [];

  if (user.role === "admin") {
    const rows = await db
      .select({ id: estabelecimentos.id, nome: estabelecimentos.nome })
      .from(estabelecimentos)
      .where(eq(estabelecimentos.ativo, "sim"));
    return rows.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }

  const rows = await db
    .select({
      id: estabelecimentos.id,
      nome: estabelecimentos.nome,
      podeVisualizar: permissoesEstabelecimento.podeVisualizar,
    })
    .from(permissoesEstabelecimento)
    .innerJoin(
      estabelecimentos,
      and(
        eq(estabelecimentos.id, permissoesEstabelecimento.estabelecimentoId),
        eq(estabelecimentos.ativo, "sim"),
      ),
    )
    .where(
      and(
        eq(permissoesEstabelecimento.userId, user.id),
        eq(permissoesEstabelecimento.podeVisualizar, "sim"),
      ),
    );

  return rows
    .map((r) => ({ id: r.id, nome: r.nome }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

export async function carregarIdentidadeUsuarioAtivo(
  userId: number,
): Promise<IdentidadeUsuarioRelatorio | null> {
  if (!Number.isInteger(userId) || userId <= 0) return null;
  const db = await getDb();
  if (!db) return null;
  const [u] = await db
    .select({
      id: users.id,
      role: users.role,
      name: users.name,
      email: users.email,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u) return null;
  return u;
}

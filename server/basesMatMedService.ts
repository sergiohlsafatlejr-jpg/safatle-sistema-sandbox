import { asc, eq } from "drizzle-orm";
import {
  auditLog,
  basesMatMed,
  type BaseMatMedFonte,
  type BaseMatMedRegistro,
  type BaseMatMedTipoPreco,
} from "../drizzle/schema";
import {
  alternarAtivoBaseMatMedSchema,
  atualizarBaseMatMedSchema,
  BASES_MAT_MED_PADRAO,
  criarBaseMatMedSchema,
  type AtualizarBaseMatMedInput,
  type CriarBaseMatMedInput,
} from "../shared/basesMatMed";
import { isMissingCatalogoTissTableError } from "./catalogoBrasindiceSimproService";
import { confirmarAfetados } from "./justificativasConciliacaoCompat";

export interface BaseMatMedItem {
  id: number;
  nome: string;
  fonte: BaseMatMedFonte;
  basePreco: BaseMatMedTipoPreco;
  percentualPadrao: number;
  descricao: string | null;
  padraoSistema: "sim" | "nao";
  ativo: "sim" | "nao";
  atualizadoPorId: number | null;
  atualizadoPorNome: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function mapBaseMatMedRow(row: BaseMatMedRegistro): BaseMatMedItem {
  return {
    id: Number(row.id),
    nome: String(row.nome),
    fonte: row.fonte,
    basePreco: row.basePreco,
    percentualPadrao: Number(row.percentualPadrao ?? 0) || 0,
    descricao: row.descricao ?? null,
    padraoSistema: row.padraoSistema ?? "nao",
    ativo: row.ativo ?? "sim",
    atualizadoPorId:
      row.atualizadoPorId !== null && row.atualizadoPorId !== undefined
        ? Number(row.atualizadoPorId)
        : null,
    atualizadoPorNome: row.atualizadoPorNome ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  const candidates = [
    error as Record<string, unknown> | null | undefined,
    (error as { cause?: Record<string, unknown> } | null | undefined)?.cause,
  ];
  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;
    if (item.code === "ER_DUP_ENTRY" || item.errno === 1062) return true;
    const msg = String(item.message ?? "");
    if (/Duplicate entry/i.test(msg)) return true;
  }
  return false;
}

export async function listarBasesMatMed(
  db: any,
  params?: {
    fonte?: BaseMatMedFonte;
    somenteAtivas?: boolean;
  },
): Promise<{ bases: BaseMatMedItem[]; migrationPendente: boolean }> {
  if (!db || typeof db.select !== "function") {
    return { bases: [], migrationPendente: false };
  }

  try {
    const rows = (await db
      .select()
      .from(basesMatMed)
      .orderBy(asc(basesMatMed.fonte), asc(basesMatMed.nome))) as BaseMatMedRegistro[];

    const filtradas = rows
      .map(mapBaseMatMedRow)
      .filter((item) => {
        if (params?.fonte && item.fonte !== params.fonte) return false;
        if (params?.somenteAtivas && item.ativo !== "sim") return false;
        return true;
      });

    return { bases: filtradas, migrationPendente: false };
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      return { bases: [], migrationPendente: true };
    }
    throw error;
  }
}

export async function criarBaseMatMed(
  db: any,
  input: CriarBaseMatMedInput & {
    atualizadoPorId: number;
    atualizadoPorNome?: string | null;
  },
): Promise<BaseMatMedItem> {
  if (!Number.isSafeInteger(input.atualizadoPorId) || input.atualizadoPorId <= 0) {
    throw new Error("Autor obrigatório para criar Base MAT/MED.");
  }
  const { atualizadoPorId, atualizadoPorNome, ...dados } = input;
  const parsed = criarBaseMatMedSchema.parse(dados);

  if (!db || typeof db.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para cadastrar Base MAT/MED.");
  }

  const payload = {
    nome: parsed.nome.trim(),
    fonte: parsed.fonte,
    basePreco: parsed.basePreco,
    percentualPadrao: Number(parsed.percentualPadrao || 0).toFixed(2),
    descricao: parsed.descricao?.trim() || null,
    padraoSistema: "nao" as const,
    ativo: "sim" as const,
    atualizadoPorId,
    atualizadoPorNome: atualizadoPorNome ?? null,
  };

  try {
    return await db.transaction(async (tx: any) => {
      const existentes = (await tx
        .select({ id: basesMatMed.id })
        .from(basesMatMed)
        .where(eq(basesMatMed.nome, payload.nome))
        .limit(1)) as Array<{ id: number }>;

      if (existentes.length > 0) {
        throw new Error("Já existe uma Base MAT/MED cadastrada com este nome.");
      }

      confirmarAfetados(await tx.insert(basesMatMed).values(payload), 1);

      const [criada] = (await tx
        .select()
        .from(basesMatMed)
        .where(eq(basesMatMed.nome, payload.nome))
        .limit(1)) as BaseMatMedRegistro[];

      if (
        !criada ||
        criada.nome !== payload.nome ||
        criada.fonte !== payload.fonte ||
        criada.basePreco !== payload.basePreco ||
        Number(criada.percentualPadrao).toFixed(2) !== payload.percentualPadrao
      ) {
        throw new Error("Readback da Base MAT/MED divergente após gravação.");
      }

      const mapped = mapBaseMatMedRow(criada);
      confirmarAfetados(
        await tx.insert(auditLog).values({
          tabela: "bases_mat_med",
          registroId: mapped.id,
          tipoAcao: "create",
          usuarioId: atualizadoPorId,
          usuarioNome: atualizadoPorNome ?? null,
          estabelecimentoId: null,
          valoresAnteriores: null,
          valoresNovos: mapped,
        }),
        1,
      );

      return mapped;
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "Tabela bases_mat_med ainda não migrada (0151). Aguarde aplicação controlada da migração.",
      );
    }
    if (isDuplicateKeyError(error)) {
      throw new Error("Já existe uma Base MAT/MED cadastrada com este nome.");
    }
    throw error;
  }
}

export async function atualizarBaseMatMed(
  db: any,
  input: AtualizarBaseMatMedInput & {
    atualizadoPorId: number;
    atualizadoPorNome?: string | null;
  },
): Promise<BaseMatMedItem> {
  if (!Number.isSafeInteger(input.atualizadoPorId) || input.atualizadoPorId <= 0) {
    throw new Error("Autor obrigatório para atualizar Base MAT/MED.");
  }
  const { atualizadoPorId, atualizadoPorNome, ...dados } = input;
  const parsed = atualizarBaseMatMedSchema.parse(dados);

  if (!db || typeof db.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para atualizar Base MAT/MED.");
  }

  const payload = {
    nome: parsed.nome.trim(),
    fonte: parsed.fonte,
    basePreco: parsed.basePreco,
    percentualPadrao: Number(parsed.percentualPadrao || 0).toFixed(2),
    descricao: parsed.descricao?.trim() || null,
    atualizadoPorId,
    atualizadoPorNome: atualizadoPorNome ?? null,
  };

  try {
    return await db.transaction(async (tx: any) => {
      const qAtual = tx
        .select()
        .from(basesMatMed)
        .where(eq(basesMatMed.id, parsed.id))
        .limit(1);
      const atuais = (await (typeof qAtual.for === "function"
        ? qAtual.for("update")
        : qAtual)) as BaseMatMedRegistro[];
      const anterior = atuais[0];
      if (!anterior) {
        throw new Error("Base MAT/MED não encontrada.");
      }

      const conflitos = (await tx
        .select({ id: basesMatMed.id })
        .from(basesMatMed)
        .where(eq(basesMatMed.nome, payload.nome))
        .limit(1)) as Array<{ id: number }>;
      if (conflitos.length > 0 && Number(conflitos[0].id) !== parsed.id) {
        throw new Error("Já existe outra Base MAT/MED cadastrada com este nome.");
      }

      const res = await tx
        .update(basesMatMed)
        .set(payload)
        .where(eq(basesMatMed.id, parsed.id));
      if (!res?.[0] || Array.isArray(res[0]) || ![0, 1].includes(res[0].affectedRows)) {
        throw new Error("Atualização da Base MAT/MED não confirmada.");
      }

      const [atualizada] = (await tx
        .select()
        .from(basesMatMed)
        .where(eq(basesMatMed.id, parsed.id))
        .limit(1)) as BaseMatMedRegistro[];

      if (
        !atualizada ||
        atualizada.nome !== payload.nome ||
        atualizada.fonte !== payload.fonte ||
        atualizada.basePreco !== payload.basePreco ||
        Number(atualizada.percentualPadrao).toFixed(2) !== payload.percentualPadrao
      ) {
        throw new Error("Readback da Base MAT/MED divergente após atualização.");
      }

      const mappedAntes = mapBaseMatMedRow(anterior);
      const mappedDepois = mapBaseMatMedRow(atualizada);
      confirmarAfetados(
        await tx.insert(auditLog).values({
          tabela: "bases_mat_med",
          registroId: mappedDepois.id,
          tipoAcao: "update",
          usuarioId: atualizadoPorId,
          usuarioNome: atualizadoPorNome ?? null,
          estabelecimentoId: null,
          valoresAnteriores: mappedAntes,
          valoresNovos: mappedDepois,
        }),
        1,
      );

      return mappedDepois;
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "Tabela bases_mat_med ainda não migrada (0151). Aguarde aplicação controlada da migração.",
      );
    }
    if (isDuplicateKeyError(error)) {
      throw new Error("Já existe outra Base MAT/MED cadastrada com este nome.");
    }
    throw error;
  }
}

export async function alternarAtivoBaseMatMed(
  db: any,
  input: {
    id: number;
    ativo: "sim" | "nao";
    atualizadoPorId: number;
    atualizadoPorNome?: string | null;
  },
): Promise<BaseMatMedItem> {
  if (!Number.isSafeInteger(input.atualizadoPorId) || input.atualizadoPorId <= 0) {
    throw new Error("Autor obrigatório para alterar status da Base MAT/MED.");
  }
  const parsed = alternarAtivoBaseMatMedSchema.parse({ id: input.id, ativo: input.ativo });

  if (!db || typeof db.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para alterar Base MAT/MED.");
  }

  try {
    return await db.transaction(async (tx: any) => {
      const qAtual = tx
        .select()
        .from(basesMatMed)
        .where(eq(basesMatMed.id, parsed.id))
        .limit(1);
      const atuais = (await (typeof qAtual.for === "function"
        ? qAtual.for("update")
        : qAtual)) as BaseMatMedRegistro[];
      const anterior = atuais[0];
      if (!anterior) {
        throw new Error("Base MAT/MED não encontrada.");
      }

      const res = await tx
        .update(basesMatMed)
        .set({
          ativo: parsed.ativo,
          atualizadoPorId: input.atualizadoPorId,
          atualizadoPorNome: input.atualizadoPorNome ?? null,
        })
        .where(eq(basesMatMed.id, parsed.id));
      if (!res?.[0] || Array.isArray(res[0]) || ![0, 1].includes(res[0].affectedRows)) {
        throw new Error("Alteração de status da Base MAT/MED não confirmada.");
      }

      const [atualizada] = (await tx
        .select()
        .from(basesMatMed)
        .where(eq(basesMatMed.id, parsed.id))
        .limit(1)) as BaseMatMedRegistro[];
      if (!atualizada || atualizada.ativo !== parsed.ativo) {
        throw new Error("Readback da Base MAT/MED divergente após alteração de status.");
      }

      const mappedAntes = mapBaseMatMedRow(anterior);
      const mappedDepois = mapBaseMatMedRow(atualizada);
      confirmarAfetados(
        await tx.insert(auditLog).values({
          tabela: "bases_mat_med",
          registroId: mappedDepois.id,
          tipoAcao: "update",
          usuarioId: input.atualizadoPorId,
          usuarioNome: input.atualizadoPorNome ?? null,
          estabelecimentoId: null,
          valoresAnteriores: mappedAntes,
          valoresNovos: mappedDepois,
        }),
        1,
      );

      return mappedDepois;
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "Tabela bases_mat_med ainda não migrada (0151). Aguarde aplicação controlada da migração.",
      );
    }
    throw error;
  }
}

export async function restaurarBasesPadraoMatMed(
  db: any,
  params: {
    atualizadoPorId: number;
    atualizadoPorNome?: string | null;
  },
): Promise<{ inseridas: number; totalPadrao: number }> {
  if (!Number.isSafeInteger(params.atualizadoPorId) || params.atualizadoPorId <= 0) {
    throw new Error("Autor obrigatório para restaurar Bases MAT/MED padrão.");
  }
  if (!db || typeof db.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível.");
  }

  try {
    return await db.transaction(async (tx: any) => {
      const existentes = (await tx
        .select({ nome: basesMatMed.nome })
        .from(basesMatMed)) as Array<{ nome: string }>;
      const nomesExistentes = new Set(existentes.map((e) => e.nome.trim().toLowerCase()));

      let inseridas = 0;
      for (const padrao of BASES_MAT_MED_PADRAO) {
        if (nomesExistentes.has(padrao.nome.trim().toLowerCase())) continue;
        const payload = {
          nome: padrao.nome,
          fonte: padrao.fonte,
          basePreco: padrao.basePreco,
          percentualPadrao: padrao.percentualPadrao.toFixed(2),
          descricao: padrao.descricao,
          padraoSistema: "sim" as const,
          ativo: "sim" as const,
          atualizadoPorId: params.atualizadoPorId,
          atualizadoPorNome: params.atualizadoPorNome ?? null,
        };
        confirmarAfetados(await tx.insert(basesMatMed).values(payload), 1);
        inseridas++;
      }

      if (inseridas > 0) {
        confirmarAfetados(
          await tx.insert(auditLog).values({
            tabela: "bases_mat_med",
            registroId: 0,
            tipoAcao: "create",
            usuarioId: params.atualizadoPorId,
            usuarioNome: params.atualizadoPorNome ?? null,
            estabelecimentoId: null,
            valoresAnteriores: null,
            valoresNovos: { acao: "restaurar_bases_padrao", inseridas },
          }),
          1,
        );
      }

      return { inseridas, totalPadrao: BASES_MAT_MED_PADRAO.length };
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "Tabela bases_mat_med ainda não migrada (0151). Aguarde aplicação controlada da migração.",
      );
    }
    throw error;
  }
}

import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { camposGlosaAcatada, linhasGlosaAcatada, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
import {
  recursoGlosaDemonstrativoRecorteSchema, idPositivoDemonstrativoSchema,
  normalizarRecorteRecursoGlosaDemonstrativo, montarRecorteRecursoGlosaDemonstrativoVinculadoSql,
} from "../shared/recursoGlosaDemonstrativoFiltros";

export const recursarItensMarcadosDemonstrativoSchema = recursoGlosaDemonstrativoRecorteSchema.pick({
  estabelecimentoId: true, convenioId: true, competencias: true, datasPagto: true, protocolo: true,
}).extend({
  recebimentoIds: z.array(idPositivoDemonstrativoSchema).min(1).max(500),
  guia: z.string().trim().min(1).max(50).optional(),
  item: z.string().trim().min(1).max(50).optional(),
  codigoGlosa: z.string().trim().min(1).max(500).optional(),
}).strict();
export type RecursarItensMarcadosDemonstrativoInput = z.input<typeof recursarItensMarcadosDemonstrativoSchema>;
export type ResultadoRecursarItensMarcadosDemonstrativo = {
  success: true;
  aplicados: number;
  ignorados: { foraDoRecorte: number; naoAceitos: number; pagosOuConflito: number; vinculados: number };
};
type Linha = Record<string, unknown>;
type Motivo = Exclude<keyof ResultadoRecursarItensMarcadosDemonstrativo["ignorados"], "foraDoRecorte">;
const ALTERADOS = new Set([
  "glosa_aceita", "glosa_aceita_por", "glosa_aceita_em", "classificacao_glosa",
  "motivo_aceite", "data_aceite", "valor_recurso",
]);
const COLUNAS_PROVA = new Set([
  "glosaAcatadaSituacao", "glosaAcatadaValor", "glosaAcatadaFonte", "glosaAcatadaDataTextual", "glosaAcatadaManualValor",
]);

function moeda(valor: unknown): Decimal | undefined {
  if ((typeof valor !== "string" && typeof valor !== "number") || !/^\d+(?:\.\d{1,2})?$/.test(String(valor))) return;
  const n = new Decimal(valor);
  return n.isFinite() && n.gte(0) && n.lte("9999999999.99") ? n : undefined;
}
function igual(a: unknown, b: unknown): boolean {
  return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
}
function motivoIgnorado(r: Linha): Motivo | undefined {
  // Comprovação desconhecida/malformada jamais é tratada como zero/não pago.
  try {
    if ([...COLUNAS_PROVA].some(k => r[k] === undefined)) return "pagosOuConflito";
    const prova = camposGlosaAcatada(r);
    if (prova.glosaAcatadaSituacao !== "sem_comprovacao" || !new Decimal(prova.glosaAcatadaValor).isZero() ||
        (prova.glosaAcatadaManualValor !== undefined && !new Decimal(prova.glosaAcatadaManualValor).isZero())) return "pagosOuConflito";
  } catch { return "pagosOuConflito"; }
  if (r.recurso_id != null || ["recurso_enviado", "recurso_deferido", "recurso_indeferido"].includes(String(r.recurso_status))) return "vinculados";
  if (![null, "sem_recurso", "recurso_criado"].includes(r.recurso_status as string | null) ||
      ![null, 0, 1, "0", "1"].includes(r.glosa_aceita as any) ||
      ![null, "pendente", "aceitar", "auto_aceitar", "recursar", "auto_recursar"].includes(r.classificacao_glosa as string | null)) return "pagosOuConflito";
  const glosa = moeda(r.valor_glosa);
  if (!glosa || !glosa.gt(0)) return "pagosOuConflito";
  if (Number(r.glosa_aceita) !== 1 && !["aceitar", "auto_aceitar"].includes(String(r.classificacao_glosa))) return "naoAceitos";
}

/** Somente aceite operacional: não altera orientação/justificativa/histórico, não
 * cria/envia recurso e não invoca finalização, IA ou writer de recebimento.
 * Locks na fonte precedem a comprovação paga; snapshots/readback confirmam
 * preservação, inclusive de data/protocolo/valores financeiros. Commit rejeitado
 * propaga falha, sem repetir a ação nem afirmar que o banco foi desfeito.
 */
export async function recursarItensMarcadosDemonstrativo(
  db: BancoContratosPreco,
  params: RecursarItensMarcadosDemonstrativoInput & { userId: number },
): Promise<ResultadoRecursarItensMarcadosDemonstrativo> {
  const { userId, ...input } = params;
  const parsed = recursarItensMarcadosDemonstrativoSchema.parse(input);
  idPositivoDemonstrativoSchema.parse(userId);
  const ids = [...new Set(parsed.recebimentoIds)].sort((a, b) => a - b);
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo({ ...parsed, recebimentoIds: ids });
  return db.transaction(async tx => {
    if (parsed.convenioId !== undefined) {
      await exigirConvenioDoEstabelecimento(userId, parsed.convenioId, parsed.estabelecimentoId, "editar", tx);
    } else await exigirAcessoEstabelecimento(userId, parsed.estabelecimentoId, "editar", tx);
    const filtro = montarRecorteRecursoGlosaDemonstrativoVinculadoSql("d", recorte);
    const exprCodigo = sql.raw(CODIGO_GLOSA_DEMONSTRATIVO_SQL("d"));
    const detalhe = sql`
      ${parsed.guia !== undefined ? sql`AND d.numero_guia = ${parsed.guia}` : sql``}
      ${parsed.item !== undefined ? sql`AND d.codigo_item = ${parsed.item}` : sql``}
      ${parsed.codigoGlosa === "SEM_CODIGO" ? sql`AND ${exprCodigo} IS NULL`
        : parsed.codigoGlosa !== undefined ? sql`AND ${exprCodigo} = ${parsed.codigoGlosa}` : sql``}`;
    // Somente a tabela demonstrativo é fonte de identidade; nunca fallback XML.
    // Convênio canônico deve estar vinculado ao hospital (ou ser global).
    const [initial] = await tx.execute(sql`
      SELECT d.* FROM demonstrativo d INNER JOIN convenios c ON c.id = d.convenio_id
      WHERE ${filtro} AND (c.estabelecimentoId = ${parsed.estabelecimentoId} OR c.estabelecimentoId IS NULL)
        ${detalhe} ORDER BY d.id FOR UPDATE
    `);
    const linhas = linhasGlosaAcatada(initial);
    const vistos = new Set<number>();
    for (const r of linhas) {
      const id = Number(r.id);
      if (!Number.isSafeInteger(id) || !ids.includes(id) || vistos.has(id) ||
          Number(r.estabelecimentoId) !== parsed.estabelecimentoId ||
          !Number.isSafeInteger(Number(r.convenio_id)) || Number(r.convenio_id) <= 0 ||
          (parsed.convenioId !== undefined && Number(r.convenio_id) !== parsed.convenioId)) {
        throw new Error("Identidade de reversão não confirmada");
      }
      vistos.add(id);
    }
    const ignorados = { foraDoRecorte: ids.length - vistos.size, naoAceitos: 0, pagosOuConflito: 0, vinculados: 0 };
    const acatamento = sqlGlosaAcatadaDemonstrativo();
    const ler = async (r: Linha) => {
      const [rows] = await tx.execute(sql`
        SELECT d.*, ${sql.raw(acatamento.colunas)} FROM demonstrativo d ${sql.raw(acatamento.join)}
        WHERE ${filtro} ${detalhe} AND d.id = ${r.id} AND d.convenio_id = ${r.convenio_id} FOR UPDATE
      `);
      const rs = linhasGlosaAcatada(rows);
      if (rs.length !== 1) throw new Error("Estado de reversão não confirmado");
      if (Number(rs[0].id) !== Number(r.id) || Number(rs[0].estabelecimentoId) !== parsed.estabelecimentoId ||
          Number(rs[0].convenio_id) !== Number(r.convenio_id)) {
        throw new Error("Identidade de reversão não confirmada");
      }
      return rs[0];
    };
    let aplicados = 0;
    for (const initialRow of linhas) {
      // Releitura sob lock: o navegador não fornece estado/valor/aceite/elegibilidade.
      const r = await ler(initialRow);
      const motivo = motivoIgnorado(r);
      if (motivo) { ignorados[motivo]++; continue; }
      const valor = moeda(r.valor_glosa)!.toFixed(2);
      const [header] = await tx.execute(sql`
        UPDATE demonstrativo d SET glosa_aceita = 0, glosa_aceita_por = NULL, glosa_aceita_em = NULL,
          classificacao_glosa = 'recursar', motivo_aceite = NULL, data_aceite = NULL, valor_recurso = ${valor}
        WHERE ${filtro} ${detalhe} AND d.id = ${r.id} AND d.convenio_id = ${r.convenio_id}
          AND d.recurso_id IS NULL AND COALESCE(d.recurso_status, 'sem_recurso') IN ('sem_recurso', 'recurso_criado')
          AND (d.glosa_aceita = 1 OR d.classificacao_glosa IN ('aceitar', 'auto_aceitar'))
          AND d.glosa_aceita <=> ${r.glosa_aceita} AND d.classificacao_glosa <=> ${r.classificacao_glosa}
          AND d.valor_glosa = ${valor} AND d.valor_glosa > 0
      `);
      if (!header || Array.isArray(header) || (header as { affectedRows?: unknown }).affectedRows !== 1) {
        throw new Error("Escrita de reversão não confirmada");
      }
      const confirmado = await ler(r);
      if (Number(confirmado.id) !== Number(r.id) || Number(confirmado.glosa_aceita) !== 0 ||
          confirmado.classificacao_glosa !== "recursar" || !moeda(confirmado.valor_recurso)?.eq(valor) ||
          ["glosa_aceita_por", "glosa_aceita_em", "motivo_aceite", "data_aceite"].some(k => confirmado[k] !== null) ||
          motivoIgnorado(confirmado) !== "naoAceitos" ||
          Object.keys(r).some(k => !ALTERADOS.has(k) && !COLUNAS_PROVA.has(k) && !igual(r[k], confirmado[k]))) {
        throw new Error("Leitura de reversão não confirmada");
      }
      aplicados++;
    }
    return { success: true, aplicados, ignorados };
  });
}

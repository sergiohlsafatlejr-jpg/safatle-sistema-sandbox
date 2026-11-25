import Decimal from "decimal.js";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { camposGlosaAcatada, linhasGlosaAcatada, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
import {
  recursoGlosaDemonstrativoRecorteSchema, idPositivoDemonstrativoSchema,
  normalizarRecorteRecursoGlosaDemonstrativo, decisaoDemonstrativoSchema,
  decisaoApresentacaoDemonstrativoSql,
} from "../shared/recursoGlosaDemonstrativoFiltros";

// MySQL/TiDB TEXT: limite em bytes UTF-8, não em caracteres. Não normalizar texto.
export const MAX_BYTES_JUSTIFICATIVA_REPLICADA = 65_535;
const justificativaSchema = z.string().max(MAX_BYTES_JUSTIFICATIVA_REPLICADA)
  .refine(s => s.trim().length > 0 && Buffer.byteLength(s, "utf8") <= MAX_BYTES_JUSTIFICATIVA_REPLICADA,
    "Justificativa deve conter texto dentro do limite TEXT");
export const replicarJustificativaItensMarcadosDemonstrativoSchema = recursoGlosaDemonstrativoRecorteSchema.pick({
  estabelecimentoId: true, convenioId: true, competencias: true, datasPagto: true, protocolo: true,
}).extend({
  recebimentoIds: z.array(idPositivoDemonstrativoSchema).min(1).max(500),
  fonteRecebimentoId: idPositivoDemonstrativoSchema,
  justificativaEsperada: justificativaSchema,
  sobrescreverExistentes: z.boolean().default(false),
  guia: z.string().trim().min(1).max(50).optional(),
  item: z.string().trim().min(1).max(50).optional(),
  codigoGlosa: z.string().trim().min(1).max(500).optional(),
  decisao: decisaoDemonstrativoSchema.optional(),
}).strict();
export type ReplicarJustificativaItensMarcadosDemonstrativoInput = z.input<typeof replicarJustificativaItensMarcadosDemonstrativoSchema>;
export type ResultadoReplicarJustificativaItensMarcadosDemonstrativo = {
  success: true;
  aplicados: number;
  ignorados: {
    foraDoRecorte: number; fonte: number; aceitos: number; pagosOuConflito: number;
    vinculados: number; somenteLeitura: number; estadoDesconhecido: number;
    mesmaJustificativa: number; justificativaExistente: number;
  };
};
type Linha = Record<string, unknown>;
type Motivo = keyof ResultadoReplicarJustificativaItensMarcadosDemonstrativo["ignorados"];
const PROVAS = new Set([
  "glosaAcatadaSituacao", "glosaAcatadaValor", "glosaAcatadaFonte",
  "glosaAcatadaDataTextual", "glosaAcatadaManualValor",
]);
function igual(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Buffer.isBuffer(a) && Buffer.isBuffer(b)) return a.equals(b);
  return a === b;
}
function preservado(antes: Linha, depois: Linha, permiteJustificativa = false): boolean {
  const keys = new Set([...Object.keys(antes), ...Object.keys(depois)]);
  return [...keys].every(k => (permiteJustificativa && k === "justificativa_recurso") || igual(antes[k], depois[k]));
}
function motivoDestino(r: Linha): Motivo | undefined {
  // Fonte sintética/envio-informativo jamais participa; estado vindo só do banco.
  if (r.somenteLeitura === true || r.readOnly === true || !["xml", "excel"].includes(String(r.origem_tipo))) return "somenteLeitura";
  try {
    if ([...PROVAS].some(k => r[k] === undefined)) return "pagosOuConflito";
    const p = camposGlosaAcatada(r);
    if (p.glosaAcatadaSituacao !== "sem_comprovacao" || !new Decimal(p.glosaAcatadaValor).isZero() ||
        p.glosaAcatadaManualValor === undefined || !new Decimal(p.glosaAcatadaManualValor).isZero()) return "pagosOuConflito";
  } catch { return "pagosOuConflito"; }
  // Ausência da coluna no SELECT d.* não comprova ausência de vínculo.
  if (r.recurso_id === undefined) return "estadoDesconhecido";
  if (r.recurso_id != null || ["recurso_enviado", "recurso_deferido", "recurso_indeferido"].includes(String(r.recurso_status))) return "vinculados";
  if (![null, "sem_recurso", "recurso_criado"].includes(r.recurso_status as string | null) ||
      ![null, 0, 1, "0", "1"].includes(r.glosa_aceita as any) ||
      ![null, "pendente", "aceitar", "auto_aceitar", "recursar", "auto_recursar"].includes(r.classificacao_glosa as string | null) ||
      !(r.justificativa_recurso === null || typeof r.justificativa_recurso === "string")) return "estadoDesconhecido";
  if (Number(r.glosa_aceita) === 1 || ["aceitar", "auto_aceitar"].includes(String(r.classificacao_glosa))) return "aceitos";
  if ((typeof r.valor_glosa !== "string" && typeof r.valor_glosa !== "number") ||
      !/^\d+(?:\.\d{1,2})?$/.test(String(r.valor_glosa))) return "estadoDesconhecido";
  const valor = new Decimal(r.valor_glosa);
  if (!valor.isFinite() || !valor.gt(0) || valor.gt("9999999999.99")) return "pagosOuConflito";
}

/** Cópia literal da justificativa persistida. Não chama writer legado, IA,
 * finalização, histórico ou recursar. Fonte pode ser aceita/paga/vinculada: é
 * leitura autorizada, nunca destino de escrita. Toda a seleção é bloqueada em
 * ordem PK antes de escrever. Falha ou COMMIT incerto propagam sem retry.
 */
export async function replicarJustificativaItensMarcadosDemonstrativo(
  db: BancoContratosPreco,
  params: ReplicarJustificativaItensMarcadosDemonstrativoInput & { userId: number },
): Promise<ResultadoReplicarJustificativaItensMarcadosDemonstrativo> {
  const { userId, ...input } = params;
  const parsed = replicarJustificativaItensMarcadosDemonstrativoSchema.parse(input);
  idPositivoDemonstrativoSchema.parse(userId);
  const targets = [...new Set(parsed.recebimentoIds)].sort((a, b) => a - b);
  const ids = [...new Set([...targets, parsed.fonteRecebimentoId])].sort((a, b) => a - b);
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo(parsed);
  return db.transaction(async tx => {
    // A permissão estrita é reavaliada na mesma conexão da escrita, mesmo admin.
    await exigirAcessoEstabelecimento(userId, parsed.estabelecimentoId, "editar", tx);
    if (parsed.convenioId !== undefined) {
      await exigirConvenioDoEstabelecimento(userId, parsed.convenioId, parsed.estabelecimentoId, "editar", tx);
    }
    const conditions: SQL[] = [sql`d.estabelecimentoId = ${parsed.estabelecimentoId}`,
      sql`d.id IN (${sql.join(ids.map(id => sql`${id}`), sql`, `)})`];
    if (parsed.convenioId !== undefined) conditions.push(sql`d.convenio_id = ${parsed.convenioId}`);
    if (recorte.competencias?.length) conditions.push(sql`DATE_FORMAT(d.data_pagamento, '%Y-%m') IN (${sql.join(recorte.competencias.map(v => sql`${v}`), sql`, `)})`);
    if (recorte.datasPagto?.length) conditions.push(sql`DATE_FORMAT(d.data_pagamento, '%Y-%m-%d') IN (${sql.join(recorte.datasPagto.map(v => sql`${v}`), sql`, `)})`);
    if (parsed.protocolo !== undefined) conditions.push(sql`d.protocolo = ${parsed.protocolo}`);
    if (parsed.guia !== undefined) conditions.push(sql`d.numero_guia = ${parsed.guia}`);
    if (parsed.item !== undefined) conditions.push(sql`d.codigo_item = ${parsed.item}`);
    const codigo = sql.raw(CODIGO_GLOSA_DEMONSTRATIVO_SQL("d"));
    if (parsed.codigoGlosa === "SEM_CODIGO") conditions.push(sql`${codigo} IS NULL`);
    else if (parsed.codigoGlosa !== undefined) conditions.push(sql`${codigo} = ${parsed.codigoGlosa}`);
    const filtro = sql.join(conditions, sql` AND `);
    const decisao = (original?: Linha) => {
      if (parsed.decisao === undefined || parsed.decisao === "todos") return sql``;
      let expr: SQL = sql.raw(decisaoApresentacaoDemonstrativoSql("d"));
      if (original) {
        // Copiar texto muda apresentação pendente -> recursar, não classificação.
        // Readback mantém o recorte ORIGINAL usando o texto anterior vinculado.
        const [a, b] = decisaoApresentacaoDemonstrativoSql("d").split("d.justificativa_recurso");
        expr = sql`${sql.raw(a)}${original.justificativa_recurso}${sql.raw(b)}`;
      }
      return sql` AND (${expr}) = ${parsed.decisao}`;
    };
    const [locked] = await tx.execute(sql`
      SELECT d.* FROM demonstrativo d INNER JOIN convenios c ON c.id = d.convenio_id
      WHERE ${filtro} AND (c.estabelecimentoId = ${parsed.estabelecimentoId} OR c.estabelecimentoId IS NULL)
        ${decisao()} ORDER BY d.id FOR UPDATE
    `);
    const rows = linhasGlosaAcatada(locked);
    const seen = new Set<number>();
    let previousId = 0;
    for (const r of rows) {
      const id = Number(r.id);
      if (!Number.isSafeInteger(id) || !ids.includes(id) || seen.has(id) || id <= previousId ||
          Number(r.estabelecimentoId) !== parsed.estabelecimentoId ||
          !Number.isSafeInteger(Number(r.convenio_id)) || Number(r.convenio_id) <= 0 ||
          (parsed.convenioId !== undefined && Number(r.convenio_id) !== parsed.convenioId)) throw new Error("Identidade de replicação não confirmada");
      seen.add(id); previousId = id;
    }
    const source = rows.find(r => Number(r.id) === parsed.fonteRecebimentoId);
    if (!source || !["xml", "excel"].includes(String(source.origem_tipo)) ||
        !justificativaSchema.safeParse(source.justificativa_recurso).success ||
        source.justificativa_recurso !== parsed.justificativaEsperada) throw new Error("Fonte de justificativa não confirmada; atualize os dados");
    const sourceConvenio = Number(source.convenio_id);
    // Mesmo sem filtro convênio, nunca copiar entre operadoras.
    await exigirConvenioDoEstabelecimento(userId, sourceConvenio, parsed.estabelecimentoId, "editar", tx);
    const texto = source.justificativa_recurso as string;
    const ignorados = { foraDoRecorte: targets.filter(id => !rows.some(r => Number(r.id) === id && Number(r.convenio_id) === sourceConvenio)).length,
      fonte: 0, aceitos: 0, pagosOuConflito: 0, vinculados: 0, somenteLeitura: 0, estadoDesconhecido: 0,
      mesmaJustificativa: 0, justificativaExistente: 0 };
    const ler = async (r: Linha, comProva: boolean, original?: Linha) => {
      // Escopo PK na fonte derivada go_ac: evita full-table scan de demonstrativo
      // a cada item, preservando 100% das testemunhas o/c_outro e o bind do recorte.
      const prova = comProva
        ? sqlGlosaAcatadaDemonstrativo(
            normalizarRecorteRecursoGlosaDemonstrativo({
              estabelecimentoId: parsed.estabelecimentoId,
              recebimentoIds: [Number(r.id)],
            }),
          )
        : null;
      const [result] = await tx.execute(sql`
        SELECT d.* ${prova ? sql`, ${sql.raw(prova.colunas)}` : sql``}
        FROM demonstrativo d ${prova ? sql.raw(prova.join) : sql``}
        WHERE ${filtro} ${decisao(original)} AND d.id = ${r.id} AND d.convenio_id = ${sourceConvenio} FOR UPDATE
      `);
      const read = linhasGlosaAcatada(result);
      if (read.length !== 1 || Number(read[0].id) !== Number(r.id) ||
          Number(read[0].estabelecimentoId) !== parsed.estabelecimentoId || Number(read[0].convenio_id) !== sourceConvenio) throw new Error("Leitura de replicação não confirmada");
      return read[0];
    };
    const confirmarFonte = async () => {
      const current = await ler(source, false);
      if (current.justificativa_recurso !== texto || !preservado(source, current)) throw new Error("Fonte de justificativa alterada; atualize os dados");
    };
    await confirmarFonte();
    // Todos os snapshots e provas precedem a primeira escrita.
    const elegiveis: Linha[] = [];
    const snapshots: Linha[] = [];
    for (const initial of rows) {
      const id = Number(initial.id);
      if (!targets.includes(id) || Number(initial.convenio_id) !== sourceConvenio) continue;
      if (id === parsed.fonteRecebimentoId) { ignorados.fonte++; continue; }
      const r = await ler(initial, true);
      if (Object.keys(initial).some(k => !PROVAS.has(k) && !igual(initial[k], r[k]))) throw new Error("Estado concorrente de replicação não confirmado");
      snapshots.push(r);
      const motivo = motivoDestino(r);
      if (motivo) { ignorados[motivo]++; continue; }
      if (r.justificativa_recurso === texto) { ignorados.mesmaJustificativa++; continue; }
      if (!parsed.sobrescreverExistentes && typeof r.justificativa_recurso === "string" && r.justificativa_recurso.trim()) { ignorados.justificativaExistente++; continue; }
      elegiveis.push(r);
    }
    await confirmarFonte();
    let aplicados = 0;
    for (const r of elegiveis) {
      // Guarda otimista de TODOS os campos físicos sob lock (não só justificativa).
      // Identificadores vêm de d.*, nunca do navegador, e são escapados pelo driver.
      const guardas = Object.keys(r).filter(k => !PROVAS.has(k)).map(k => sql`d.${sql.identifier(k)} <=> ${r[k]}`);
      // Collation insensível a caixa/acentos/espaços não vale como snapshot exato.
      const binarios = Object.keys(r).filter(k => !PROVAS.has(k) && typeof r[k] === "string")
        .map(k => sql`CAST(d.${sql.identifier(k)} AS BINARY) <=> CAST(${r[k]} AS BINARY)`);
      const [header] = await tx.execute(sql`
        UPDATE demonstrativo d SET justificativa_recurso = ${texto}
        WHERE ${filtro} ${decisao()} AND d.id = ${r.id} AND d.convenio_id = ${sourceConvenio}
          AND d.id <> ${parsed.fonteRecebimentoId} AND ${sql.join(guardas, sql` AND `)}
          ${binarios.length ? sql`AND ${sql.join(binarios, sql` AND `)}` : sql``}
      `);
      if (!header || Array.isArray(header) || (header as { affectedRows?: unknown }).affectedRows !== 1) throw new Error("Escrita de replicação não confirmada");
      const readback = await ler(r, true, r);
      if (readback.justificativa_recurso !== texto || !preservado(r, readback, true) || motivoDestino(readback)) throw new Error("Preservação de replicação não confirmada");
      aplicados++;
    }
    // Uma escrita posterior também não pode alterar uma linha já conferida ou
    // ignorada (por exemplo, efeitos colaterais de trigger). Tudo ou nada.
    for (const r of snapshots) {
      const alterado = elegiveis.includes(r);
      const final = await ler(r, true, r);
      if (!preservado(r, final, alterado) || (alterado && (final.justificativa_recurso !== texto || motivoDestino(final)))) {
        throw new Error("Preservação final de replicação não confirmada");
      }
    }
    await confirmarFonte();
    return { success: true, aplicados, ignorados };
  });
}

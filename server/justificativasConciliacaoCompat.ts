import { sql, type SQL } from "drizzle-orm";

/** Nenhum DDL/runtime e nenhum fallback após erro SQL. Ausência é confirmada pelo catálogo. */
export type CompatJustificativas = { legado: boolean; oficial: boolean; join: SQL };
export function linhasConfirmadas(resultado: unknown): Record<string, any>[] {
  if (!Array.isArray(resultado) || resultado.some(r => !r || typeof r !== "object" || Array.isArray(r))) {
    throw new Error("Resultado de leitura não confirmado");
  }
  return resultado;
}
export function confirmarAfetados(resultado: unknown, esperado: number): void {
  const header = Array.isArray(resultado) ? resultado[0] : undefined;
  if (!header || Array.isArray(header) || header.affectedRows !== esperado) {
    throw new Error("Escrita não confirmada; não repetir a operação");
  }
}
export async function preflightJustificativasConciliacao(
  db: any, estabelecimentoId: number, escrita = false,
): Promise<CompatJustificativas> {
  if (!Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0) throw new Error("Estabelecimento inválido");
  const [catalogo] = await db.execute(sql`
    SELECT TABLE_NAME AS nome FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN
      ('recursos_glosa_justificativas', 'recursos_glosa_conciliacao_justificativas')
  `);
  const nomes = linhasConfirmadas(catalogo).map(r => r.nome);
  if (new Set(nomes).size !== nomes.length || nomes.some(n => ![
    "recursos_glosa_justificativas", "recursos_glosa_conciliacao_justificativas",
  ].includes(n))) throw new Error("Catálogo de justificativas não confirmado");
  const legado = nomes.includes("recursos_glosa_justificativas");
  const oficial = nomes.includes("recursos_glosa_conciliacao_justificativas");
  if (escrita && !oficial) throw new Error("Justificativas0149 indisponíveis: escrita bloqueada até preflight da migração coordenada");
  if (!legado && !oficial) throw new Error("Nenhuma tabela de justificativas disponível");
  // Confirmar colunas pelo servidor sem alterar estruturas, antes de qualquer mutação.
  if (legado) await db.execute(sql`SELECT conciliadoId, justificativa, atualizadoEm FROM recursos_glosa_justificativas LIMIT 0`);
  if (oficial) {
    await db.execute(sql`SELECT estabelecimentoId, conciliacaoId, numeroGuia, codigoProcedimento,
      justificativa, valorRecurso, classificacaoGlosa, origemSugestao, atualizadoPorId
      FROM recursos_glosa_conciliacao_justificativas LIMIT 0`);
    const [inconsistentes] = await db.execute(sql`
      SELECT j.conciliacaoId FROM recursos_glosa_conciliacao_justificativas j
      LEFT JOIN conciliados_automatico ca ON ca.id = j.conciliacaoId
      WHERE j.estabelecimentoId = ${estabelecimentoId} AND
        (ca.id IS NULL OR ca.estabelecimentoId <> j.estabelecimentoId OR
         NOT (j.numeroGuia <=> ca.numeroGuia) OR NOT (j.codigoProcedimento <=> ca.codigoItem)) LIMIT 1
    `);
    if (linhasConfirmadas(inconsistentes).length) throw new Error("Identidade das justificativas0149 divergente");
  }
  if (legado && oficial) {
    const [conflitos] = await db.execute(sql`
      SELECT j.conciliacaoId FROM recursos_glosa_conciliacao_justificativas j
      INNER JOIN recursos_glosa_justificativas l ON l.conciliadoId = j.conciliacaoId
      WHERE j.estabelecimentoId = ${estabelecimentoId} AND NOT (BINARY j.justificativa <=> BINARY l.justificativa) LIMIT 1
    `);
    if (linhasConfirmadas(conflitos).length) throw new Error("Conflito entre justificativas0149 e legado; conciliação manual requerida");
  }
  const origemLegada = sql`SELECT ca.estabelecimentoId, l.conciliadoId, l.justificativa
    FROM recursos_glosa_justificativas l INNER JOIN conciliados_automatico ca ON ca.id = l.conciliadoId`;
  const origemOficial = sql`SELECT estabelecimentoId, conciliacaoId AS conciliadoId, justificativa
    FROM recursos_glosa_conciliacao_justificativas`;
  const origem = oficial && legado ? sql`${origemOficial} UNION ALL ${origemLegada}
    WHERE NOT EXISTS (SELECT 1 FROM recursos_glosa_conciliacao_justificativas j
      WHERE j.estabelecimentoId = ca.estabelecimentoId AND j.conciliacaoId = ca.id)`
    : oficial ? origemOficial : origemLegada;
  return { legado, oficial, join: sql`LEFT JOIN (${origem}) rj
    ON rj.conciliadoId = ca.id AND rj.estabelecimentoId = ca.estabelecimentoId` };
}

export async function lerJustificativaBloqueada(db: any, compat: CompatJustificativas, item: Record<string, any>) {
  const [novas] = await db.execute(sql`SELECT * FROM recursos_glosa_conciliacao_justificativas
    WHERE estabelecimentoId = ${item.estabelecimentoId} AND conciliacaoId = ${item.id} FOR UPDATE`);
  const oficial = linhasConfirmadas(novas);
  const [antigas] = compat.legado ? await db.execute(sql`SELECT * FROM recursos_glosa_justificativas
    WHERE conciliadoId = ${item.id} FOR UPDATE`) : [[]];
  const legado = linhasConfirmadas(antigas);
  if (oficial.length > 1 || legado.length > 1 || (oficial[0] && legado[0] &&
      oficial[0].justificativa !== legado[0].justificativa)) throw new Error("Justificativa ambígua/conflitante");
  const n = oficial[0];
  if (n && (Number(n.estabelecimentoId) !== Number(item.estabelecimentoId) || Number(n.conciliacaoId) !== Number(item.id) ||
      n.numeroGuia !== item.numeroGuia || n.codigoProcedimento !== item.codigoItem)) throw new Error("Identidade de justificativa divergente");
  if (legado[0] && Number(legado[0].conciliadoId) !== Number(item.id)) throw new Error("Identidade legada divergente");
  return { oficial: n, legado: legado[0], texto: String(n?.justificativa ?? legado[0]?.justificativa ?? "") };
}

/** Dual-write somente na transação do item bloqueado: leitores antigos continuam vendo os dados. */
export async function gravarJustificativaCompativel(db: any, compat: CompatJustificativas, item: Record<string, any>,
  antes: Awaited<ReturnType<typeof lerJustificativaBloqueada>>, texto: string, userId: number,
  origem: "manual" | "contrato" | "ia" | "replicacao" | "lote", valorRecurso: string | null) {
  if (!texto) {
    if (antes.oficial) confirmarAfetados(await db.execute(sql`DELETE FROM recursos_glosa_conciliacao_justificativas
      WHERE estabelecimentoId = ${item.estabelecimentoId} AND conciliacaoId = ${item.id}`), 1);
    if (antes.legado) confirmarAfetados(await db.execute(sql`DELETE FROM recursos_glosa_justificativas
      WHERE conciliadoId = ${item.id}`), 1);
  } else {
    if (antes.oficial) {
      // O driver pode retornar zero quando os valores são idênticos. Não depender disso: readback obrigatório abaixo.
      const result = await db.execute(sql`UPDATE recursos_glosa_conciliacao_justificativas
        SET justificativa = ${texto}, valorRecurso = ${valorRecurso}, classificacaoGlosa = 'recursar',
          origemSugestao = ${origem}, atualizadoPorId = ${userId}, updatedAt = CURRENT_TIMESTAMP
        WHERE estabelecimentoId = ${item.estabelecimentoId} AND conciliacaoId = ${item.id}`);
      const header = result?.[0];
      if (!header || Array.isArray(header) || ![0, 1].includes(header.affectedRows)) throw new Error("Escrita oficial não confirmada");
    } else confirmarAfetados(await db.execute(sql`INSERT INTO recursos_glosa_conciliacao_justificativas
      (estabelecimentoId, conciliacaoId, numeroGuia, codigoProcedimento, justificativa, valorRecurso,
       classificacaoGlosa, origemSugestao, atualizadoPorId)
      VALUES (${item.estabelecimentoId}, ${item.id}, ${item.numeroGuia}, ${item.codigoItem}, ${texto}, ${valorRecurso},
        'recursar', ${origem}, ${userId})`), 1);
    if (compat.legado) {
      if (antes.legado) {
        const result = await db.execute(sql`UPDATE recursos_glosa_justificativas SET justificativa = ${texto},
          atualizadoEm = CURRENT_TIMESTAMP WHERE conciliadoId = ${item.id}`);
        if (!result?.[0] || Array.isArray(result[0]) || ![0, 1].includes(result[0].affectedRows)) throw new Error("Escrita legada não confirmada");
      } else confirmarAfetados(await db.execute(sql`INSERT INTO recursos_glosa_justificativas (conciliadoId, justificativa)
        VALUES (${item.id}, ${texto})`), 1);
    }
  }
  const depois = await lerJustificativaBloqueada(db, compat, item);
  if (depois.texto !== texto || (texto && (!depois.oficial || depois.oficial.atualizadoPorId !== userId ||
      depois.oficial.origemSugestao !== origem || depois.oficial.classificacaoGlosa !== "recursar" ||
      String(depois.oficial.valorRecurso ?? "") !== String(valorRecurso ?? ""))) ||
      (!texto && (depois.oficial || depois.legado)) || (texto && compat.legado && depois.legado?.justificativa !== texto)) {
    throw new Error("Leitura da justificativa após escrita não confirmada");
  }
}

import Decimal from "decimal.js";
import {
  montarRecorteRecursoGlosaDemonstrativoSql,
  type RecursoGlosaDemonstrativoRecorteNormalizado,
} from "../shared/recursoGlosaDemonstrativoFiltros";

/** Catálogo fechado, sem trim, normalização de travessão ou busca por substring.
 * Referência P1: forma curta de 1–50 caracteres ASCII alfanuméricos, ponto, barra,
 * hífen, underscore; ou "Orizon " com um espaço ASCII e 1–30 dígitos ASCII.
 * Formatos monetários compartilham o mesmo regex TS/SQL; limite DECIMAL(10,2).
 */
// mysql2.query substitui '?' também dentro de literais REGEXP. {0,1} é
// equivalente e mantém apenas os placeholders reais da transação Drizzle.
const DINHEIRO_BR = "(0|[1-9][0-9]{0,7}|[1-9][0-9]{0,2}[.][0-9]{3}|[1-9][0-9]{0,1}[.][0-9]{3}[.][0-9]{3}),[0-9]{2}";
export const ORIENTACAO_P1_REGEX = `^LIMPEZA – Recurso ACATADO TOTAL pelo [^()\r\n]{1,255} [(]prot[.] (Orizon [0-9]{1,30}|[A-Za-z0-9_./-]{1,50})[)] em [0-9]{2}/[0-9]{2}/[0-9]{4}: R[$] ${DINHEIRO_BR} recuperado[.] Glosa resolvida – baixar do pendente[.]$`;
export const ORIENTACAO_P2_REGEX = `^Recurso acatado – R[$] ${DINHEIRO_BR} recuperado[.]$`;
export const ORIENTACAO_P3_REGEX = `^LIMPEZA – Recurso ACATADO pela Amil [(]portal Amil – recurso [0-9]{1,30} – pago em [0-9]{2}/[0-9]{2}/[0-9]{4}[)]: R[$] ${DINHEIRO_BR} recuperado[.] Saldo R[$] ${DINHEIRO_BR} sem direito contratual [(]recomendado já atingido[)][.] Glosa resolvida – baixar do pendente[.]$`;
export const ORIENTACAO_P4_REGEX = `^LIMPEZA – Recurso ACATADO pela Amil [(]portal Amil – recurso [0-9]{1,30} – pago em [0-9]{2}/[0-9]{2}/[0-9]{4}[)]: R[$] ${DINHEIRO_BR} recuperado[.] Glosa resolvida – baixar do pendente[.]$`;
// Cauda Total exclusiva de P3/P4; Parcial exclusiva de P3 COM Saldo.
// Não amplia P2 nem aceita Julgado isolado como pagamento.
export const ORIENTACAO_P3_CAUDA_REGEX = `^Recurso acatado – R[$] ${DINHEIRO_BR} recuperado[.] Situação no portal: Julgado: Acatado Total [(]100%[)][.]$`;
export const ORIENTACAO_P3_CAUDA_PARCIAL_REGEX = `^Recurso acatado – R[$] ${DINHEIRO_BR} recuperado[.] Situação no portal: Julgado: Acatado Parcial[.]$`;
export const ORIENTACAO_WRAPPER = "\nOrientação: ";
const PREFIXO_P1 = "LIMPEZA – Recurso ACATADO TOTAL pelo ";
const PREFIXO_P2 = "Recurso acatado – R$ ";
const PREFIXO_P3 = "LIMPEZA – Recurso ACATADO pela Amil ";
const Moeda = Decimal.clone({ precision: 64 });
export type OrientacaoLegada = {
  estado: "valida" | "ausente" | "invalida" | "conflito";
  valor: string | null;
  dataTextual: string | null;
};
const resultado = (estado: OrientacaoLegada["estado"]): OrientacaoLegada => ({ estado, valor: null, dataTextual: null });

export function dataCivilOrientacao(data: string): boolean {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data) || Number(data.slice(0, 4)) < 1000) return false;
  const parsed = new Date(`${data}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === data;
}

/** Oráculo puro de interpretação da orientação atual; não lê banco/histórico.
 * convenioNome é a PK do convênio já validada no mesmo escopo pelo chamador.
 */
export function interpretarGlosaAcatadaOrientacao(texto: unknown, convenioNome: string | null, valorGlosa: string): OrientacaoLegada {
  if (typeof texto !== "string" || texto === "") return resultado("ausente");
  function analisar(segmento: string, caudaAmil: "p3" | "p4" | null = null): OrientacaoLegada {
    const p1 = new RegExp(ORIENTACAO_P1_REGEX).exec(segmento);
    const p2 = new RegExp(caudaAmil ? ORIENTACAO_P3_CAUDA_REGEX : ORIENTACAO_P2_REGEX).exec(segmento)
      ?? (caudaAmil === "p3" ? new RegExp(ORIENTACAO_P3_CAUDA_PARCIAL_REGEX).exec(segmento) : null);
    const p3 = caudaAmil ? null : new RegExp(ORIENTACAO_P3_REGEX).exec(segmento);
    const p4 = caudaAmil ? null : new RegExp(ORIENTACAO_P4_REGEX).exec(segmento);
    // O $ de alguns engines aceita LF final: comprimento e controle fecham esse escape.
    if ((!p1 || p1[0] !== segmento) && (!p2 || p2[0] !== segmento) && (!p3 || p3[0] !== segmento) && (!p4 || p4[0] !== segmento) || /[\x00-\x1f\x7f]/.test(segmento)) return resultado("invalida");
    const moeda = (p3 ? segmento.split(" Saldo R$ ")[0] : segmento).split("R$ ").at(-1)!.split(" recuperado.")[0];
    const valor = new Moeda(moeda.replaceAll(".", "").replace(",", "."));
    if (!/^[0-9]+(?:[.][0-9]{1,2})?$/.test(valorGlosa) || !valor.gt(0) || valor.gt("99999999.99") || valor.gt(valorGlosa)) return resultado("invalida");
    let dataTextual: string | null = null;
    if (p1) {
      const convenio = segmento.slice(PREFIXO_P1.length).split(" (prot. ")[0];
      if (convenio !== convenioNome) return resultado("invalida");
      const br = segmento.split(") em ").at(-1)!.split(": R$ ")[0];
      dataTextual = `${br.slice(6)}-${br.slice(3, 5)}-${br.slice(0, 2)}`;
      if (!dataCivilOrientacao(dataTextual)) return resultado("invalida");
    }
    if (p3 || p4) {
      if (convenioNome !== "Amil" || /[\x00-\x1f\x7f]/.test(valorGlosa)) return resultado("invalida");
      if (p3) {
        const saldoBr = segmento.split(" Saldo R$ ")[1].split(" sem direito contratual ")[0];
        const saldo = new Moeda(saldoBr.replaceAll(".", "").replace(",", "."));
        if (saldo.lt(0) || !valor.plus(saldo).eq(valorGlosa)) return resultado("invalida");
      } else if (!valor.eq(valorGlosa)) return resultado("invalida");
      const br = segmento.split(" – pago em ")[1].split("): R$ ")[0];
      dataTextual = `${br.slice(6)}-${br.slice(3, 5)}-${br.slice(0, 2)}`;
      if (!dataCivilOrientacao(dataTextual)) return resultado("invalida");
    }
    return { estado: "valida", valor: valor.toFixed(2), dataTextual };
  }
  const partes = texto.split(ORIENTACAO_WRAPPER);
  if (partes.length === 2 && (partes[0].startsWith(PREFIXO_P1) || partes[0].startsWith(PREFIXO_P3)) && partes[1].startsWith(PREFIXO_P2)) {
    const caudaAmil = partes[0].startsWith(PREFIXO_P3) ? (new RegExp(ORIENTACAO_P3_REGEX).test(partes[0]) ? "p3" : "p4") : null;
    const p1 = analisar(partes[0]); const p2 = analisar(partes[1], caudaAmil);
    if (p1.estado !== "valida" || p2.estado !== "valida") return resultado("invalida");
    return p1.valor === p2.valor ? p1 : resultado("conflito");
  }
  if (partes.length === 1) {
    const single = analisar(texto);
    if (single.estado === "valida") return single;
  }
  // Presença de afirmação só identifica pendência, NUNCA extrai pagamento.
  const mencoes = texto.split(PREFIXO_P1).length - 1 + texto.split(PREFIXO_P2).length - 1 + texto.split(PREFIXO_P3).length - 1;
  return resultado(mencoes > 1 ? "conflito" : mencoes === 1 ? "invalida" : "ausente");
}

function literal(texto: string): string { return `'${texto.replaceAll("'", "''")}'`; }
const exato = (a: string, b: string) => `CAST(${a} AS BINARY) = CAST(${b} AS BINARY)`;
const completo = (coluna: string, padrao: string) => `(${coluna} COLLATE utf8mb4_bin REGEXP ${literal(padrao)} AND ${coluna} NOT REGEXP '[[:cntrl:]]')`;
const dataValida = (iso: string) => `(${iso} REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      AND CAST(SUBSTRING(${iso}, 1, 4) AS UNSIGNED) BETWEEN 1000 AND 9999
      AND CAST(SUBSTRING(${iso}, 6, 2) AS UNSIGNED) BETWEEN 1 AND 12
      AND CAST(SUBSTRING(${iso}, 9, 2) AS UNSIGNED) BETWEEN 1 AND
        CASE CAST(SUBSTRING(${iso}, 6, 2) AS UNSIGNED)
          WHEN 2 THEN CASE WHEN MOD(CAST(SUBSTRING(${iso}, 1, 4) AS UNSIGNED), 400) = 0 OR
            (MOD(CAST(SUBSTRING(${iso}, 1, 4) AS UNSIGNED), 4) = 0 AND MOD(CAST(SUBSTRING(${iso}, 1, 4) AS UNSIGNED), 100) <> 0) THEN 29 ELSE 28 END
          WHEN 4 THEN 30 WHEN 6 THEN 30 WHEN 9 THEN 30 WHEN 11 THEN 30 ELSE 31 END)`;

/** Fonte derivada SELECT-only. Nenhuma subquery em ON (restrição TiDB).
 * Sequencial é identidade do item na guia, não nome/paciente/valor/arquivo.
 * Data/código obrigatórios confirmam a própria linha, mas não permitem fugir de
 * uma segunda referência à mesma guia+sequencial com código/data alterados.
 * Reimportações são excluídas INTEGRALMENTE: sem escolher PK, MAX ou somar notas.
 * O recorte limita apenas candidatos dn, nunca as testemunhas o/c_outro.
 * Sem prefixo reconhecido a ausência do join preserva o fallback manual.
 * LOCATE > 0 mantém menções embedded inválidas/conflitantes; não exige nota válida.
 * Sem recorte mantém compatibilidade global, inclusive hospitais inválidos e glosa <= 0.
 */
export function sqlGlosaAcatadaOrientacaoJoin(recorte?: RecursoGlosaDemonstrativoRecorteNormalizado): string {
  // Revalidação também de recortes tipados: nunca aceitar WHERE livre ou trocar aliases.
  const recorteDn = recorte === undefined ? "" : `${montarRecorteRecursoGlosaDemonstrativoSql("dn", recorte)} AND `;
  const legadosDn = `LOCATE(${literal(PREFIXO_P1)}, dn.classificacao_motivo) > 0 OR LOCATE(${literal(PREFIXO_P2)}, dn.classificacao_motivo) > 0`;
  const amilDn = `LOCATE(${literal(PREFIXO_P3)}, dn.classificacao_motivo) > 0`;
  // P3/P4 compartilham prefixo: uma única menção/testemunha, sem dupla contagem.
  // Mantém o agrupamento global legado; com recorte, a guarda cobre P1/P2/P3/P4.
  const candidatosDn = recorte === undefined ? `(${legadosDn}) OR ${amilDn}` : `${recorteDn}(${legadosDn} OR ${amilDn})`;
  // CHAR(10) torna CONCAT binário no TiDB: CHAR_LENGTH contaria 15 bytes,
  // não os 13 caracteres do delimitador, truncando os dois primeiros da cauda.
  const wrapper = literal(ORIENTACAO_WRAPPER);
  const p1 = completo("n.nota", ORIENTACAO_P1_REGEX);
  const p2 = completo("n.nota", ORIENTACAO_P2_REGEX);
  const p3 = completo("n.nota", ORIENTACAO_P3_REGEX);
  const p4 = completo("n.nota", ORIENTACAO_P4_REGEX);
  const tail = completo("n.cauda", ORIENTACAO_P2_REGEX);
  const tail4 = completo("n.cauda", ORIENTACAO_P3_CAUDA_REGEX);
  const tail3 = `(${tail4} OR ${completo("n.cauda", ORIENTACAO_P3_CAUDA_PARCIAL_REGEX)})`;
  const money = (col: string) => `CAST(REPLACE(REPLACE(SUBSTRING_INDEX(SUBSTRING_INDEX(${col}, 'R$ ', -1), ' recuperado.', 1), '.', ''), ',', '.') AS DECIMAL(10,2))`;
  // P3 contém duas moedas; a primeira é o recuperado, nunca o saldo/percentual.
  const recuperado = `CASE WHEN ${p3} THEN ${money("SUBSTRING_INDEX(n.nota, ' Saldo R$ ', 1)")} ELSE ${money("n.nota")} END`;
  const saldo = `CAST(REPLACE(REPLACE(SUBSTRING_INDEX(SUBSTRING_INDEX(n.nota, ' Saldo R$ ', -1), ' sem direito contratual ', 1), '.', ''), ',', '.') AS DECIMAL(10,2))`;
  const nome = `SUBSTRING_INDEX(SUBSTRING(n.nota, CHAR_LENGTH(${literal(PREFIXO_P1)}) + 1), ' (prot. ', 1)`;
  const br = `SUBSTRING_INDEX(SUBSTRING_INDEX(n.nota, ') em ', -1), ': R$ ', 1)`;
  const iso = `CONCAT(SUBSTRING(${br}, 7, 4), '-', SUBSTRING(${br}, 4, 2), '-', SUBSTRING(${br}, 1, 2))`;
  const br3 = `SUBSTRING_INDEX(SUBSTRING_INDEX(n.nota, ' – pago em ', -1), '): R$ ', 1)`;
  const iso3 = `CONCAT(SUBSTRING(${br3}, 7, 4), '-', SUBSTRING(${br3}, 4, 2), '-', SUBSTRING(${br3}, 1, 2))`;
  const mesmaGuia = `o.estabelecimentoId = x.estabelecimentoId AND o.convenio_id = x.convenio_id
        AND ${exato("o.numero_guia", "x.numero_guia")} AND (o.sequencial_item = x.sequencial_item OR o.sequencial_item IS NULL OR o.sequencial_item <= 0)`;
  const outraNota = `(LOCATE(${literal(PREFIXO_P1)}, o.classificacao_motivo) > 0 OR LOCATE(${literal(PREFIXO_P2)}, o.classificacao_motivo) > 0 OR LOCATE(${literal(PREFIXO_P3)}, o.classificacao_motivo) > 0)`;
  return `LEFT JOIN (
    SELECT x.id, x.valor_nota, x.data_nota,
      CASE WHEN x.estado_nota <> 'valida' THEN x.estado_nota
        WHEN x.estabelecimentoId IS NULL OR x.estabelecimentoId <= 0 OR x.convenio_id IS NULL
          OR x.convenio_id <= 0 OR x.convenio_pk IS NULL OR
          (x.convenio_hospital IS NOT NULL AND x.convenio_hospital <> x.estabelecimentoId) THEN 'invalida'
        WHEN x.data_nota IS NOT NULL AND EXISTS (SELECT 1 FROM convenios c_outro
          WHERE c_outro.id <> x.convenio_id AND ${exato("c_outro.nome", "x.convenio_nome")}
            AND (c_outro.estabelecimentoId IS NULL OR c_outro.estabelecimentoId = x.estabelecimentoId)) THEN 'ambigua'
        WHEN NULLIF(TRIM(x.numero_guia), '') IS NULL OR NULLIF(TRIM(x.codigo_item), '') IS NULL
          OR x.sequencial_item IS NULL OR x.sequencial_item <= 0
          OR NOT COALESCE(${dataValida("DATE_FORMAT(x.data_execucao, '%Y-%m-%d')")}, FALSE) THEN 'ambigua'
        WHEN EXISTS (SELECT 1 FROM demonstrativo o WHERE o.id <> x.id AND ${mesmaGuia}
          AND ${outraNota} AND NOT (${exato("o.classificacao_motivo", "x.classificacao_motivo")})) THEN 'conflito'
        WHEN EXISTS (SELECT 1 FROM demonstrativo o WHERE o.id <> x.id AND ${mesmaGuia}) THEN 'ambigua'
        ELSE 'valida' END as estado_nota
    FROM (
      SELECT n.*,
        CASE WHEN ${p1} OR ${p2} OR ${p3} OR ${p4} THEN ${recuperado} ELSE NULL END as valor_nota,
        CASE WHEN ${p1} THEN ${iso} WHEN ${p3} OR ${p4} THEN ${iso3} ELSE NULL END as data_nota,
        CASE
          WHEN (${p1} OR ${p2} OR ${p3} OR ${p4}) AND (n.cauda IS NULL OR (${p1} AND ${tail}) OR (${p3} AND ${tail3}) OR (${p4} AND ${tail4})) THEN
            CASE WHEN NOT COALESCE((${recuperado}) > 0 AND (${recuperado}) <= n.valor_glosa
                AND (${recuperado}) <= 99999999.99, FALSE) THEN 'invalida'
              WHEN ${p1} AND (NOT COALESCE(${exato(nome, "n.convenio_nome")}, FALSE)
                OR NOT COALESCE(${dataValida(iso)}, FALSE)) THEN 'invalida'
              WHEN (${p3} OR ${p4}) AND (NOT COALESCE(${exato("n.convenio_nome", literal("Amil"))}, FALSE)
                OR NOT COALESCE(${completo("CAST(n.valor_glosa AS CHAR)", "^[0-9]+([.][0-9]{1,2}){0,1}$")}, FALSE)
                OR NOT COALESCE(${dataValida(iso3)}, FALSE)) THEN 'invalida'
              WHEN ${p3} AND NOT COALESCE(${saldo} >= 0 AND
                CAST((${recuperado}) + ${saldo} AS DECIMAL(12,2)) = CAST(n.valor_glosa AS DECIMAL(12,2)), FALSE) THEN 'invalida'
              WHEN ${p4} AND NOT COALESCE(CAST((${recuperado}) AS DECIMAL(12,2)) = CAST(n.valor_glosa AS DECIMAL(12,2)), FALSE) THEN 'invalida'
              WHEN n.cauda IS NOT NULL AND NOT COALESCE(${money("n.cauda")} > 0
                AND ${money("n.cauda")} <= n.valor_glosa AND ${money("n.cauda")} <= 99999999.99, FALSE) THEN 'invalida'
              WHEN n.cauda IS NOT NULL AND (${recuperado}) <> ${money("n.cauda")} THEN 'conflito'
              ELSE 'valida' END
          WHEN n.cauda IS NOT NULL AND (LOCATE(${literal(PREFIXO_P1)}, n.nota) = 1 OR LOCATE(${literal(PREFIXO_P3)}, n.nota) = 1)
            AND LOCATE(${literal(PREFIXO_P2)}, n.cauda) = 1 AND LOCATE(${wrapper}, n.cauda) = 0 THEN 'invalida'
          WHEN (CHAR_LENGTH(COALESCE(n.classificacao_motivo, '')) - CHAR_LENGTH(REPLACE(COALESCE(n.classificacao_motivo, ''), ${literal(PREFIXO_P1)}, ''))) / CHAR_LENGTH(${literal(PREFIXO_P1)})
            + (CHAR_LENGTH(COALESCE(n.classificacao_motivo, '')) - CHAR_LENGTH(REPLACE(COALESCE(n.classificacao_motivo, ''), ${literal(PREFIXO_P2)}, ''))) / CHAR_LENGTH(${literal(PREFIXO_P2)})
            + (CHAR_LENGTH(COALESCE(n.classificacao_motivo, '')) - CHAR_LENGTH(REPLACE(COALESCE(n.classificacao_motivo, ''), ${literal(PREFIXO_P3)}, ''))) / CHAR_LENGTH(${literal(PREFIXO_P3)}) > 1 THEN 'conflito'
          WHEN LOCATE(${literal(PREFIXO_P1)}, n.classificacao_motivo) > 0 OR LOCATE(${literal(PREFIXO_P2)}, n.classificacao_motivo) > 0 OR LOCATE(${literal(PREFIXO_P3)}, n.classificacao_motivo) > 0 THEN 'invalida'
          ELSE 'ausente' END as estado_nota
      FROM (
        SELECT dn.id, dn.estabelecimentoId, dn.convenio_id, dn.numero_guia, dn.codigo_item,
          dn.sequencial_item, dn.data_execucao, dn.valor_glosa, dn.classificacao_motivo,
          cn.id as convenio_pk, cn.nome as convenio_nome, cn.estabelecimentoId as convenio_hospital,
          CASE WHEN LOCATE(${wrapper}, dn.classificacao_motivo) > 0 THEN SUBSTRING_INDEX(dn.classificacao_motivo, ${wrapper}, 1)
            ELSE dn.classificacao_motivo END as nota,
          CASE WHEN LOCATE(${wrapper}, dn.classificacao_motivo) > 0 THEN
            SUBSTRING(dn.classificacao_motivo, LOCATE(${wrapper}, dn.classificacao_motivo) + CHAR_LENGTH(${wrapper})) ELSE NULL END as cauda
        FROM demonstrativo dn LEFT JOIN convenios cn ON cn.id = dn.convenio_id
        WHERE ${candidatosDn}
      ) n
    ) x
  ) go_ac ON go_ac.id = d.id`;
}

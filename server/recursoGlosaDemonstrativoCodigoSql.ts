/** Expressão canônica da main para código explícito, vazio e prefixo do erro TISS.
 * SEM_CODIGO é o agrupamento cujo resultado desta expressão é NULL.
 */
export const CODIGO_GLOSA_DEMONSTRATIVO_SQL = (alias = "d") =>
  `COALESCE(NULLIF(TRIM(${alias}.codigo_glosa), ''), CASE WHEN ${alias}.erro_tiss REGEXP '^[0-9]+' THEN CAST(REGEXP_SUBSTR(${alias}.erro_tiss, '^[0-9]+') AS CHAR) ELSE NULL END)`;

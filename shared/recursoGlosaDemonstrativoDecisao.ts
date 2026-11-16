import { z } from "zod";

/** Decisão registrada atual; não identifica arquivo, lote ou origem da decisão. */
export const decisaoAnaliseDemonstrativoSchema = z.enum(["recursar", "aceitar"]);
export type DecisaoAnaliseDemonstrativo = z.infer<typeof decisaoAnaliseDemonstrativoSchema>;

/** Fragmento apenas de leitura. Automáticas e ausência de decisão não são Sim/Não. */
export function montarFiltroDecisaoAnaliseDemonstrativoSql(decisao: unknown): string {
  const parsed = decisaoAnaliseDemonstrativoSchema.optional().parse(decisao);
  return parsed === undefined ? "" : ` AND d.classificacao_glosa = '${parsed}'`;
}

import { logger } from "../_core/logger";

const ETAPAS = [
  "carregar_contexto_convenio", "carregar_contexto_tabela_precos", "carregar_contexto_regras",
  "item_sem_data_execucao", "comparador_padroes", "comparar_itens_padroes",
] as const;
type Etapa = (typeof ETAPAS)[number];
type Categoria = "schema_indisponivel" | "fonte_indisponivel" | "convenio_invalido"
  | "data_execucao_ausente" | "comparacao_incompleta" | "json_invalido" | "erro_interno";
const MENSAGENS: Readonly<Record<string, Categoria>> = Object.freeze({
  convenio_invalido: "convenio_invalido",
  resultado_indisponivel: "fonte_indisponivel",
  precos_indisponiveis: "fonte_indisponivel",
  fonte_preco_procedimento_indisponivel: "fonte_indisponivel",
  regras_indisponiveis: "fonte_indisponivel",
  itens_regra_indisponiveis: "fonte_indisponivel",
  vinculos_indisponiveis: "fonte_indisponivel",
  comparacao_incompleta: "comparacao_incompleta",
  data_execucao_ausente: "data_execucao_ausente",
});

/** Só retorna categorias fixas. Nenhum campo livre do driver/erro é publicado. */
export function extrairDiagnosticoErroSeguro(err: unknown): { erroClassificado: Categoria } {
  let categoria: Categoria = err instanceof SyntaxError ? "json_invalido" : "erro_interno";
  let atual = err;
  const vistos = new Set<unknown>();
  try {
    for (let i = 0; i < 4 && atual && typeof atual === "object" && !vistos.has(atual); i++) {
      vistos.add(atual);
      const obj = atual as { code?: unknown; message?: unknown; cause?: unknown };
      if (obj.code === "ER_BAD_FIELD_ERROR" || obj.code === "ER_NO_SUCH_TABLE") {
        categoria = "schema_indisponivel";
        break;
      }
      if (typeof obj.message === "string" && Object.hasOwn(MENSAGENS, obj.message)) {
        categoria = MENSAGENS[obj.message];
        break;
      }
      atual = obj.cause;
    }
  } catch { /* Um getter inválido também não pode expor o erro nem substituir a falha original. */ }
  return { erroClassificado: categoria };
}

export function logErroValidacaoAmbulatorialSeguro(
  etapa: Etapa,
  err: unknown,
  contexto?: { hospitalEstabId?: number; convenioId?: number },
): void {
  const idSeguro = (id: unknown): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
  try {
    logger.error({
      tipo: "erro_validacao_ambulatorial",
      etapa: ETAPAS.includes(etapa) ? etapa : "etapa_desconhecida",
      ...(idSeguro(contexto?.hospitalEstabId) ? { hospitalEstabId: contexto.hospitalEstabId } : {}),
      ...(idSeguro(contexto?.convenioId) ? { convenioId: contexto.convenioId } : {}),
      ...extrairDiagnosticoErroSeguro(err),
    });
  } catch { /* Diagnóstico nunca altera a decisão de abortar a validação/transação. */ }
}

import Decimal from "decimal.js";
import { dataCivilOrientacao, sqlGlosaAcatadaOrientacaoJoin } from "./glosaAcatadaOrientacao";
import type { RecursoGlosaDemonstrativoRecorteNormalizado } from "../shared/recursoGlosaDemonstrativoFiltros";

/** Recebimento manual ou orientação legada confirmada; nunca aprovação/aceite. */
export type GlosaAcatadaSituacao = "paga" | "sem_comprovacao" | "vinculo_ambiguo" | "registro_invalido" | "conflito";
export type CamposGlosaAcatada = {
  glosaAcatadaValor: string;
  glosaAcatadaSituacao: GlosaAcatadaSituacao;
  glosaAcatadaFonte?: "recebimento_manual" | "orientacao_legada" | null;
  glosaAcatadaDataTextual?: string | null;
  /** Parcela PR210 elegível antes da exclusão combinada por conflito. Não somar. */
  glosaAcatadaManualValor?: string;
};

const Moeda = Decimal.clone({ precision: 64 });
const SITUACOES: readonly GlosaAcatadaSituacao[] = ["paga", "sem_comprovacao", "vinculo_ambiguo", "registro_invalido", "conflito"];

/** Catálogo legado não tem unique(codigo). Não multiplicar itens/pagamentos
 * por descrições repetidas; código ambíguo fica sem descrição, sem desempate.
 * A subquery fica no SELECT/WHERE da fonte derivada, nunca na condição ON (TiDB).
 */
export const MOTIVOS_GLOSA_ACATADA_1A1_SQL = `(SELECT m_ac.codigo, m_ac.descricao
    FROM motivosGlosa m_ac
    WHERE NOT EXISTS (SELECT 1 FROM motivosGlosa m_ac_outro
      WHERE m_ac_outro.codigo = m_ac.codigo AND m_ac_outro.id <> m_ac.id))`;

/**
 * PK do recurso mantém cardinalidade 1:1. O EXISTS consulta TODOS os outros
 * demonstrativos ligados ao mesmo recurso, inclusive outras importações,
 * competências, convênios/hospitais e linhas sem glosa: sem alocação por item,
 * qualquer segunda referência bloqueia o recebimento inteiro. Não usa MIN/rateio.
 * Não varre recursos sem vínculo; a nota só é da própria linha atual.
 * Alias fixos internos; não recebe texto/identificadores do navegador.
 */
export function sqlGlosaAcatadaDemonstrativo(recorte?: RecursoGlosaDemonstrativoRecorteNormalizado) {
  const join = `LEFT JOIN recursosGlosa rg_ac ON rg_ac.id = d.recurso_id
      AND rg_ac.guiaNumero = d.numero_guia AND rg_ac.codigoProcedimento = d.codigo_item
      AND rg_ac.estabelecimentoId = d.estabelecimentoId AND rg_ac.convenioId = d.convenio_id
    ${sqlGlosaAcatadaOrientacaoJoin(recorte)}`;
  // Contrato manual PR210 intocado, inclusive valor/data e ordem das guardas.
  const manual = `CASE
      WHEN d.recurso_id IS NULL THEN 'sem_comprovacao'
      WHEN rg_ac.id IS NULL
        OR NULLIF(TRIM(d.numero_guia), '') IS NULL
        OR NULLIF(TRIM(d.codigo_item), '') IS NULL THEN 'registro_invalido'
      WHEN rg_ac.status = 'cancelado' THEN 'sem_comprovacao'
      WHEN rg_ac.status IS NULL OR rg_ac.status NOT IN
        ('rascunho', 'pendente_envio', 'enviado', 'em_analise', 'deferido', 'deferido_parcial', 'indeferido') THEN 'registro_invalido'
      WHEN EXISTS (SELECT 1 FROM demonstrativo d_ac_outro
        WHERE d_ac_outro.recurso_id = d.recurso_id AND d_ac_outro.id <> d.id) THEN 'vinculo_ambiguo'
      WHEN rg_ac.valorRecebido IS NOT NULL AND
        CAST(rg_ac.valorRecebido AS CHAR) NOT REGEXP '^[0-9]{1,8}([.][0-9]{1,2}){0,1}$' THEN 'registro_invalido'
      WHEN rg_ac.dataPagamento IS NOT NULL AND
        (DATE(rg_ac.dataPagamento) IS NULL OR YEAR(rg_ac.dataPagamento) < 1000
          OR MONTH(rg_ac.dataPagamento) < 1 OR DAY(rg_ac.dataPagamento) < 1
          OR LAST_DAY(rg_ac.dataPagamento) IS NULL
          OR DAY(rg_ac.dataPagamento) > DAY(LAST_DAY(rg_ac.dataPagamento))) THEN 'registro_invalido'
      WHEN rg_ac.valorRecebido > 0 AND rg_ac.dataPagamento IS NOT NULL THEN 'paga'
      ELSE 'sem_comprovacao'
    END`;
  // A nota não contém identidade de evento compatível com o writer manual.
  // Mesmo valor/data iguais NÃO reconciliam dois eventos: excluir e identificar.
  const situacao = `CASE
      WHEN d.recurso_id IS NOT NULL AND ((${manual}) IN ('registro_invalido', 'vinculo_ambiguo')
        OR rg_ac.status = 'cancelado') THEN (${manual})
      WHEN go_ac.estado_nota = 'conflito' THEN 'conflito'
      WHEN go_ac.estado_nota = 'valida' AND rg_ac.status = 'indeferido' THEN 'conflito'
      WHEN go_ac.estado_nota = 'valida' AND
        (rg_ac.valorRecebido > 0 OR rg_ac.dataPagamento IS NOT NULL) THEN 'conflito'
      WHEN go_ac.estado_nota = 'invalida' THEN 'registro_invalido'
      WHEN go_ac.estado_nota = 'ambigua' THEN 'vinculo_ambiguo'
      WHEN go_ac.estado_nota = 'valida' THEN 'paga'
      ELSE (${manual}) END`;
  const fonte = `CASE WHEN (${situacao}) <> 'paga' THEN NULL
      WHEN go_ac.estado_nota = 'valida' THEN 'orientacao_legada' ELSE 'recebimento_manual' END`;
  return {
    join,
    colunas: `${situacao} as glosaAcatadaSituacao,
      CAST(CASE WHEN (${situacao}) = 'paga' THEN CASE WHEN go_ac.estado_nota = 'valida'
          THEN go_ac.valor_nota ELSE rg_ac.valorRecebido END
        ELSE CAST(0 AS DECIMAL(10,2)) END AS CHAR) as glosaAcatadaValor,
      ${fonte} as glosaAcatadaFonte,
      CASE WHEN (${fonte}) = 'orientacao_legada' THEN go_ac.data_nota ELSE NULL END as glosaAcatadaDataTextual,
      CAST(CASE WHEN (${manual}) = 'paga' THEN rg_ac.valorRecebido
        ELSE CAST(0 AS DECIMAL(10,2)) END AS CHAR) as glosaAcatadaManualValor`,
  };
}

export const SQL_GLOSA_ACATADA_AGRUPADA = `CAST(COALESCE(SUM(CAST(u.glosaAcatadaValor AS DECIMAL(10,2))), 0) AS CHAR) as glosaAcatadaValor,
        COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'paga' THEN 1 ELSE 0 END), 0) as qtdGlosasAcatadas`;

export const SQL_GLOSA_ACATADA_RESUMO = `CAST(COALESCE(SUM(CAST(u.glosaAcatadaValor AS DECIMAL(10,2))), 0) AS CHAR) as totalValorGlosaAcatada,
      COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'paga' THEN 1 ELSE 0 END), 0) as totalItensGlosaAcatada,
      COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'sem_comprovacao' THEN 1 ELSE 0 END), 0) as totalItensAcatamentoSemComprovacao,
      COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'vinculo_ambiguo' THEN 1 ELSE 0 END), 0) as totalItensAcatamentoAmbiguo,
      COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'registro_invalido' THEN 1 ELSE 0 END), 0) as totalItensAcatamentoInvalido,
      COALESCE(SUM(CASE WHEN u.glosaAcatadaSituacao = 'conflito' THEN 1 ELSE 0 END), 0) as totalItensAcatamentoConflito`;

function falhaContrato(): never {
  throw new Error("Comprovação de glosa acatada indisponível: contrato de leitura inválido");
}

/** CAST AS CHAR na SQL impede arredondamento pelo driver para float. */
function moedaCanonica(valor: unknown): string {
  if (typeof valor !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(valor)) return falhaContrato();
  const numero = new Moeda(valor);
  if (!numero.isFinite() || numero.isNegative()) return falhaContrato();
  return numero.toFixed(2);
}

function contagem(valor: unknown): number {
  if ((typeof valor !== "number" && typeof valor !== "string") || !/^\d+$/.test(String(valor))) return falhaContrato();
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero) || numero < 0) return falhaContrato();
  return numero;
}

function registro(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return falhaContrato();
  return valor as Record<string, unknown>;
}

/** Dados ausentes/malformados do driver nunca viram '0.00'/sucesso silencioso. */
export function camposGlosaAcatada(linha: unknown): CamposGlosaAcatada {
  const r = registro(linha);
  if (!SITUACOES.includes(r.glosaAcatadaSituacao as GlosaAcatadaSituacao)) return falhaContrato();
  const valor = moedaCanonica(r.glosaAcatadaValor);
  const numero = new Moeda(valor);
  if (r.glosaAcatadaSituacao === "paga" ? !numero.gt(0) || numero.gt("99999999.99") : !numero.isZero()) return falhaContrato();
  const result: CamposGlosaAcatada = { glosaAcatadaValor: valor, glosaAcatadaSituacao: r.glosaAcatadaSituacao as GlosaAcatadaSituacao };
  // Opcionais para compatibilidade de fixtures/consumidores PR210, nunca fallback financeiro.
  if (r.glosaAcatadaFonte !== undefined) {
    if (![null, "recebimento_manual", "orientacao_legada"].includes(r.glosaAcatadaFonte as any)
      || (r.glosaAcatadaSituacao === "paga") !== (r.glosaAcatadaFonte !== null)) return falhaContrato();
    result.glosaAcatadaFonte = r.glosaAcatadaFonte as CamposGlosaAcatada["glosaAcatadaFonte"];
  }
  if (r.glosaAcatadaDataTextual !== undefined) {
    if (r.glosaAcatadaDataTextual !== null && (typeof r.glosaAcatadaDataTextual !== "string"
      || !dataCivilOrientacao(r.glosaAcatadaDataTextual) || r.glosaAcatadaFonte !== "orientacao_legada")) return falhaContrato();
    result.glosaAcatadaDataTextual = r.glosaAcatadaDataTextual as string | null;
  }
  if (r.glosaAcatadaManualValor !== undefined) {
    result.glosaAcatadaManualValor = moedaCanonica(r.glosaAcatadaManualValor);
    if (new Moeda(result.glosaAcatadaManualValor).gt("99999999.99")) return falhaContrato();
  }
  return result;
}

export function linhasGlosaAcatada(linhas: unknown): Record<string, unknown>[] {
  if (!Array.isArray(linhas)) return falhaContrato();
  return linhas.map(registro);
}

export function camposGlosaAcatadaAgrupada(linha: unknown) {
  const r = registro(linha);
  const glosaAcatadaValor = moedaCanonica(r.glosaAcatadaValor);
  const qtdGlosasAcatadas = contagem(r.qtdGlosasAcatadas);
  if (new Moeda(glosaAcatadaValor).gt(0) !== (qtdGlosasAcatadas > 0)) return falhaContrato();
  if (qtdGlosasAcatadas > contagem(r.itensGlosados)) return falhaContrato();
  return { glosaAcatadaValor, qtdGlosasAcatadas };
}

export function resumoGlosaAcatada(linhas: unknown) {
  const rows = linhasGlosaAcatada(linhas);
  if (rows.length !== 1) return falhaContrato();
  const r = rows[0];
  const result = {
    totalValorGlosaAcatada: moedaCanonica(r.totalValorGlosaAcatada),
    totalItensGlosaAcatada: contagem(r.totalItensGlosaAcatada),
    totalItensAcatamentoSemComprovacao: contagem(r.totalItensAcatamentoSemComprovacao),
    totalItensAcatamentoAmbiguo: contagem(r.totalItensAcatamentoAmbiguo),
    totalItensAcatamentoInvalido: contagem(r.totalItensAcatamentoInvalido),
  };
  const conflito = r.totalItensAcatamentoConflito === undefined ? 0 : contagem(r.totalItensAcatamentoConflito);
  const cobertura = BigInt(result.totalItensGlosaAcatada) + BigInt(result.totalItensAcatamentoSemComprovacao)
    + BigInt(result.totalItensAcatamentoAmbiguo) + BigInt(result.totalItensAcatamentoInvalido) + BigInt(conflito);
  if (cobertura !== BigInt(contagem(r.totalItens))) return falhaContrato();
  if (new Moeda(result.totalValorGlosaAcatada).gt(0) !== (result.totalItensGlosaAcatada > 0)) return falhaContrato();
  return r.totalItensAcatamentoConflito === undefined ? result : { ...result, totalItensAcatamentoConflito: conflito };
}

/** O XML do envio é apresentação sintética, nunca item de recuperação. */
export const GLOSA_ACATADA_SINTETICA: Readonly<CamposGlosaAcatada> = {
  glosaAcatadaValor: "0.00", glosaAcatadaSituacao: "sem_comprovacao",
  glosaAcatadaFonte: null, glosaAcatadaDataTextual: null, glosaAcatadaManualValor: "0.00",
};

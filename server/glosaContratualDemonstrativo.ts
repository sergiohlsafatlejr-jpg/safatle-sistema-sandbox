import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { exigirAcessoEstabelecimento } from "./recursoGlosaPermissions";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
import {
  recursoGlosaDemonstrativoRecorteSchema,
  recebimentoIdsDemonstrativoSchema,
  montarRecorteRecursoGlosaDemonstrativoSql,
  normalizarRecorteRecursoGlosaDemonstrativo,
  decisaoDemonstrativoSchema,
  montarFiltroDecisaoDemonstrativoSql,
} from "../shared/recursoGlosaDemonstrativoFiltros";
import {
  classificarTipoOperacionalGlosa,
  type ClassificacaoOperacionalGlosa,
} from "../shared/classificacaoTipoGlosa";
import { inferirFontePorCodigoTabelaTiss } from "./catalogoBrasindiceSimproService";
import {
  buscarReferenciaMatMedNoMapa,
  obterRegraAuditoriaPorConvenioHospital,
  resolverReferenciasMatMedParaItens,
  type ReferenciaPrecoResolvida,
  type RegraAuditoriaContratoConfig,
} from "./contratoRegrasAuditoriaService";
import {
  buscarPrecosPorItens,
  ehLinhaTabelaPrecoPorte,
  normalizarDataExecucao,
  type BancoContratosPreco,
  type PrecoAplicavel,
} from "./contratosPrecoAplicavel";

/**
 * Comparativo contratual e classificação operacional por item glosado
 * (compartilhado entre Recurso Glosa Demonstrativo e Recurso Glosa Conciliação Cruzada).
 */

export type ClassificacaoGlosaContrato =
  /** Pago abaixo do valor contratado: a diferença é recuperável via recurso. */
  | "glosa_indevida"
  /** Cobrado acima do contrato e pago exatamente o contratado: glosa procede. */
  | "glosa_contratual_legitima"
  /** Pago acima do contratado: a glosa não é explicada por preço (analisar motivo). */
  | "conforme_contrato"
  /** Contrato vigente, mas o código não consta na tabela de preços nem no catálogo aplicável. */
  | "sem_preco_tabela"
  /** Faltam dados (convênio, data, código ou quantidade) para comparar com segurança. */
  | "indeterminado"
  /** Falha ao consultar a base contratual. */
  | "auditoria_indisponivel";

export type CamposGlosaContratual = {
  statusAuditoriaContrato: "disponivel" | "indeterminado" | "indisponivel";
  classificacaoContrato: ClassificacaoGlosaContrato;
  valorContratadoUnitario: number | null;
  valorContratadoTotal: number | null;
  /** Contratado total - pago. Positivo = pago a menor. */
  diferencaContratoPago: number | null;
  valorRecursoSugeridoContrato: number;
  tabelaContratual: string | null;
  vigenciaTabelaContratual: string | null;
  origemPrecoContratual?: "tabela_propria" | "catalogo_global" | null;
};

export type ItemGlosaDemonstrativo = {
  convenioId?: unknown;
  dataExecucao?: unknown;
  codigo?: unknown;
  codigoItemTuss?: unknown;
  tipo?: unknown;
  codigoTabela?: unknown;
  codigoGlosa?: unknown;
  motivoGlosa?: unknown;
  qtde?: unknown;
  valorPago?: unknown;
  valorGlosa?: unknown;
};

export type PrecoReferenciaGlosa = PrecoAplicavel & {
  tabelaContratualCustom?: string | null;
  vigenciaIsoCustom?: string | null;
  origemPrecoContratual?: "tabela_propria" | "catalogo_global";
};

type LinhaGlosaContratual = ItemGlosaDemonstrativo & Record<string, unknown> & { id: number };

const TOLERANCIA = new Decimal(0);
const MAX_MOEDA = new Decimal("9999999999.99");

/** Valida o contêiner e cada linha; valores/identidades seguem o preflight existente. */
function linhasDoDriver<T extends object = Record<string, unknown>>(resultado: unknown): T[] {
  if (!Array.isArray(resultado) || resultado.some(linha =>
    linha === null || typeof linha !== "object" || Array.isArray(linha))) {
    throw new Error("Linhas contratuais não confirmadas");
  }
  return resultado as T[];
}

function decimalNaoNegativo(valor: unknown): Decimal | undefined {
  if ((typeof valor !== "string" && typeof valor !== "number") || String(valor).trim() === "") return;
  try {
    const numero = new Decimal(valor);
    if (!numero.isFinite() || numero.isNegative() || numero.gt(MAX_MOEDA)) return;
    return numero;
  } catch {
    return;
  }
}

function campos(
  status: CamposGlosaContratual["statusAuditoriaContrato"],
  classificacao: ClassificacaoGlosaContrato,
): CamposGlosaContratual {
  return {
    statusAuditoriaContrato: status,
    classificacaoContrato: classificacao,
    valorContratadoUnitario: null,
    valorContratadoTotal: null,
    diferencaContratoPago: null,
    valorRecursoSugeridoContrato: 0,
    tabelaContratual: null,
    vigenciaTabelaContratual: null,
    origemPrecoContratual: null,
  };
}

function contextoValido(item: ItemGlosaDemonstrativo): boolean {
  const convenioId = Number(item.convenioId);
  return Number.isSafeInteger(convenioId) && convenioId > 0 &&
    normalizarDataExecucao(item.dataExecucao) !== undefined &&
    String(item.codigo ?? "").trim() !== "";
}

/** Classificação pura (sem I/O) de uma glosa frente ao preço contratual aplicável. */
export function classificarGlosaContratual(
  item: ItemGlosaDemonstrativo,
  preco: PrecoReferenciaGlosa | undefined,
): CamposGlosaContratual {
  if (!contextoValido(item)) return campos("indeterminado", "indeterminado");
  if (!preco) return campos("disponivel", "sem_preco_tabela");

  const unitario = decimalNaoNegativo(preco.valor);
  if (!unitario) return campos("indeterminado", "indeterminado");
  const maxUnitDecimais = preco.origemPrecoContratual === "catalogo_global" ? 4 : 2;
  const resultado = campos("indeterminado", "indeterminado");
  resultado.valorContratadoUnitario = unitario.toNumber();
  resultado.tabelaContratual =
    preco.tabelaContratualCustom || `Tabela ${String(preco.tipo || "").toUpperCase()}`.trim();
  resultado.vigenciaTabelaContratual =
    preco.vigenciaIsoCustom ?? normalizarDataExecucao(preco.vigenciaInicio) ?? null;
  resultado.origemPrecoContratual = preco.origemPrecoContratual ?? "tabela_propria";

  // Não substituir quantidade ausente/zero por 1: sem quantidade não há total confiável.
  const quantidade = decimalNaoNegativo(item.qtde);
  const pago = decimalNaoNegativo(item.valorPago);
  const glosa = decimalNaoNegativo(item.valorGlosa);
  if (!quantidade || quantidade.isZero() || quantidade.decimalPlaces() > 3 ||
      quantidade.gt("999999999.999") || !pago || !glosa ||
      pago.decimalPlaces() > 2 || glosa.decimalPlaces() > 2 || unitario.decimalPlaces() > maxUnitDecimais) return resultado;

  const total = unitario.mul(quantidade).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (total.gt(MAX_MOEDA)) return resultado;
  const faturado = pago.plus(glosa);
  const diferenca = total.minus(pago).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  resultado.valorContratadoTotal = total.toNumber();
  resultado.diferencaContratoPago = diferenca.toNumber();
  resultado.statusAuditoriaContrato = "disponivel";

  if (diferenca.gt(TOLERANCIA)) {
    resultado.classificacaoContrato = "glosa_indevida";
    resultado.valorRecursoSugeridoContrato = Decimal.min(glosa, diferenca)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();
  } else if (faturado.gt(total.plus(TOLERANCIA)) && diferenca.abs().lte(TOLERANCIA)) {
    resultado.classificacaoContrato = "glosa_contratual_legitima";
  } else {
    resultado.classificacaoContrato = "conforme_contrato";
  }
  return resultado;
}

/** Sem vigenciaFim em tabelasPreco: seleciona a última versão anterior à execução.
 * Não usa maior ID para desempatar. Status atual vencido não invalida um contrato
 * com intervalo histórico explícito. Inativo/renovado sem intervalo não é prova.
 */
export function selecionarPrecoHistoricoSeguro(
  precos: readonly PrecoAplicavel[], estabelecimentoId: number, convenioId: number,
  codigo: string, data: string,
): PrecoAplicavel | undefined {
  const elegiveis = precos.filter(p => Number(p.convenioId) === convenioId &&
    (p.estabelecimentoId === null || Number(p.estabelecimentoId) === estabelecimentoId) &&
    (String(p.codigo).trim() === codigo || String(p.codigoAlternativo ?? "").trim() === codigo) &&
    normalizarDataExecucao(p.vigenciaInicio) !== undefined &&
    normalizarDataExecucao(p.vigenciaInicio)! <= data && !ehLinhaTabelaPrecoPorte(p));
  const especificos = elegiveis.filter(p => Number(p.estabelecimentoId) === estabelecimentoId);
  const base = especificos.length ? especificos : elegiveis;
  const inicio = base.map(p => normalizarDataExecucao(p.vigenciaInicio)!).sort().at(-1);
  const candidatos = base.filter(p => normalizarDataExecucao(p.vigenciaInicio) === inicio);
  // Mesmo preço em duas linhas continua ambíguo; uma linha inativa mais recente
  // também não autoriza regressão silenciosa a preço antigo.
  if (candidatos.length !== 1 || candidatos[0].ativo !== "sim") return undefined;
  return candidatos[0];
}

function converterRefCatalogoParaPrecoAplicavel(
  ref: ReferenciaPrecoResolvida,
  convenioId: number,
  estabelecimentoId: number,
  codigo: string,
  dataIso: string,
): PrecoReferenciaGlosa {
  const vigMatch = ref.fonteTexto.match(/vigência\s+(\d{4}-\d{2}-\d{2})/);
  const vigenciaIso = vigMatch ? vigMatch[1] : dataIso;
  const rotuloSemVig = ref.fonteTexto.replace(/;\s*vigência\s+\d{4}-\d{2}-\d{2}/, "");
  return {
    id: 0,
    convenioId,
    estabelecimentoId,
    codigo,
    nome: ref.descricao,
    valor: Number(ref.valorUnitarioBase).toFixed(4),
    tipo: "mat_med",
    porte: null,
    vigenciaInicio: new Date(`${vigenciaIso}T00:00:00.000Z`),
    ativo: "sim",
    tabelaContratualCustom: rotuloSemVig,
    vigenciaIsoCustom: vigenciaIso,
    origemPrecoContratual: "catalogo_global",
  };
}

async function enriquecerViaSelectComCatalogoGlobal<T extends ItemGlosaDemonstrativo>(
  db: BancoContratosPreco,
  estabelecimentoId: number,
  itens: readonly T[],
  atuais: Array<T & CamposGlosaContratual>,
): Promise<Array<T & CamposGlosaContratual>> {
  if (typeof (db as any).select !== "function") return atuais;
  const candidatosIdx = atuais
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) =>
      contextoValido(it) &&
      (it.classificacaoContrato === "sem_preco_tabela" ||
        (it.classificacaoContrato === "indeterminado" && it.valorContratadoUnitario === null)),
    );
  if (!candidatosIdx.length) return atuais;

  try {
    const subItens = candidatosIdx.map(({ it }) => it);
    const precosTabela = await buscarPrecosPorItens(
      db,
      estabelecimentoId,
      subItens.map(item => ({
        convenioId: item.convenioId,
        dataExecucao: item.dataExecucao,
        codigoItem: item.codigo,
        codigoItemTuss: item.codigoItemTuss,
      })),
    );
    const resultado: Array<PrecoReferenciaGlosa | undefined> = precosTabela.map(p =>
      p ? { ...p, origemPrecoContratual: "tabela_propria" as const } : undefined,
    );

    const porConvenio = new Map<
      number,
      Array<{ subIdx: number; codigo: string; dataIso: string; tipoItem: string | null; codigoTabela: string | null }>
    >();
    subItens.forEach((item, subIdx) => {
      const convId = Number(item.convenioId);
      const dataIso = normalizarDataExecucao(item.dataExecucao)!;
      const codigo = String(item.codigo ?? "").trim();
      const lista = porConvenio.get(convId) ?? [];
      lista.push({
        subIdx,
        codigo,
        dataIso,
        tipoItem: item.tipo ? String(item.tipo) : null,
        codigoTabela: item.codigoTabela ? String(item.codigoTabela) : null,
      });
      porConvenio.set(convId, lista);
    });

    for (const [convenioId, entradas] of Array.from(porConvenio.entries())) {
      const entradasMatMed = entradas.filter(e => {
        const atualTabela = precosTabela[e.subIdx];
        return (
          !atualTabela ||
          atualTabela.tipo === "mat_med" ||
          inferirFontePorCodigoTabelaTiss(e.codigoTabela, e.tipoItem) !== undefined
        );
      });
      if (!entradasMatMed.length) continue;

      const regra: RegraAuditoriaContratoConfig | null = await obterRegraAuditoriaPorConvenioHospital(db, {
        estabelecimentoId,
        convenioId,
        dataReferencia: entradasMatMed[0]?.dataIso ?? null,
      });
      if (!regra) continue;
      const modo = regra.tipoTabelaMatMed ?? "hibrida";
      if (modo === "tabela_propria") continue;

      const mapaCatalogo = await resolverReferenciasMatMedParaItens(db, {
        estabelecimentoId,
        regra,
        itens: entradasMatMed.map(e => ({
          codigoItem: e.codigo,
          dataExecucao: e.dataIso,
          codigoTabela: e.codigoTabela,
          tipoItem: e.tipoItem,
        })),
      });
      if (!mapaCatalogo.size) continue;

      for (const e of entradasMatMed) {
        const refCat = buscarReferenciaMatMedNoMapa(mapaCatalogo, {
          codigoItem: e.codigo,
          dataExecucao: e.dataIso,
          codigoTabela: e.codigoTabela,
          tipoItem: e.tipoItem,
        });
        const atualTabela = resultado[e.subIdx];
        const ehMatMed =
          Boolean(refCat) ||
          atualTabela?.tipo === "mat_med" ||
          inferirFontePorCodigoTabelaTiss(e.codigoTabela, e.tipoItem) !== undefined;
        if (modo === "brasindice_simpro" || modo === "somente_brasindice" || modo === "somente_simpro") {
          if (ehMatMed) {
            resultado[e.subIdx] = refCat
              ? converterRefCatalogoParaPrecoAplicavel(refCat, convenioId, estabelecimentoId, e.codigo, e.dataIso)
              : undefined;
          }
          continue;
        }
        if (refCat && (!atualTabela || regra.priorizarTabelaFixaSobreCatalogo === "nao")) {
          resultado[e.subIdx] = converterRefCatalogoParaPrecoAplicavel(
            refCat,
            convenioId,
            estabelecimentoId,
            e.codigo,
            e.dataIso,
          );
        }
      }
    }

    const saida = [...atuais];
    candidatosIdx.forEach(({ idx }, subIdx) => {
      const precoResolvido = resultado[subIdx];
      if (precoResolvido) {
        saida[idx] = { ...itens[idx], ...classificarGlosaContratual(itens[idx], precoResolvido) };
      }
    });
    return saida;
  } catch {
    return atuais;
  }
}

async function compararItens<T extends ItemGlosaDemonstrativo>(
  db: Pick<BancoContratosPreco, "execute">, estabelecimentoId: number, itens: readonly T[], bloquear = false,
): Promise<Array<T & CamposGlosaContratual>> {
  const cache = new Map<string, CamposGlosaContratual>();
  const result: Array<T & CamposGlosaContratual> = [];
  for (const item of itens) {
    if (!contextoValido(item)) {
      result.push({ ...item, ...campos("indeterminado", "indeterminado") });
      continue;
    }
    const convenioId = Number(item.convenioId);
    const data = normalizarDataExecucao(item.dataExecucao)!;
    const codigo = String(item.codigo).trim();
    const key = JSON.stringify([convenioId, data, codigo]);
    let base = cache.get(key);
    if (!base) {
      const [contratos] = await db.execute(sql`
        SELECT cc.id, cc.dataInicio, cc.dataFim, cc.status
        FROM contratos_convenios cc
        INNER JOIN convenios c ON c.id = cc.convenioId
        WHERE cc.estabelecimentoId = ${estabelecimentoId} AND cc.convenioId = ${convenioId}
          AND (c.estabelecimentoId = ${estabelecimentoId} OR c.estabelecimentoId IS NULL)
          AND cc.status IN ('ativo', 'vencendo', 'renovado', 'vencido')
          AND cc.dataInicio IS NOT NULL AND cc.dataInicio <= ${data}
          AND (cc.dataFim >= ${data} OR (cc.dataFim IS NULL AND cc.status IN ('ativo', 'vencendo')))
        ORDER BY cc.id ${bloquear ? sql`FOR UPDATE` : sql``}
      `);
      const validos = linhasDoDriver(contratos).filter(c => {
        const inicio = normalizarDataExecucao(c.dataInicio);
        const fim = normalizarDataExecucao(c.dataFim);
        return inicio && inicio <= data && (fim ? fim >= data : c.dataFim == null && ["ativo", "vencendo"].some(status => status === c.status));
      });
      base = campos("indeterminado", "indeterminado");
      if (validos.length === 1) {
        let precos: unknown;
        try {
          [precos] = await db.execute(sql`
            SELECT id, convenioId, estabelecimentoId, codigo, codigoAlternativo, nome, valor, tipo,
                   procedimentoFonte, porte, vigenciaInicio, ativo
            FROM tabelasPreco
            WHERE convenioId = ${convenioId}
              AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL)
              AND (codigo = ${codigo} OR codigoAlternativo = ${codigo}) AND DATE(vigenciaInicio) <= ${data}
            ORDER BY id ${bloquear ? sql`FOR UPDATE` : sql``}
          `);
        } catch (err: any) {
          if (/Unknown column ['`](?:[a-zA-Z_]+\.)?codigoAlternativo['`]/i.test(String(err?.sqlMessage || err?.message || ""))) {
            [precos] = await db.execute(sql`
              SELECT id, convenioId, estabelecimentoId, codigo, nome, valor, tipo,
                     procedimentoFonte, porte, vigenciaInicio, ativo
              FROM tabelasPreco
              WHERE convenioId = ${convenioId}
                AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL)
                AND codigo = ${codigo} AND DATE(vigenciaInicio) <= ${data}
              ORDER BY id ${bloquear ? sql`FOR UPDATE` : sql``}
            `);
          } else {
            throw err;
          }
        }
        const linhas = linhasDoDriver<PrecoAplicavel>(precos);
        const preco = selecionarPrecoHistoricoSeguro(linhas, estabelecimentoId, convenioId, codigo, data);
        // Nenhuma linha e empate/inativo são situações diferentes.
        base = preco ? classificarGlosaContratual(item, preco) :
          linhas.length ? campos("indeterminado", "indeterminado") : campos("disponivel", "sem_preco_tabela");
        if (preco) {
          // Guardar só metadados do preço no cache; quantidades/valores não se propagam.
          cache.set(key, { ...base, valorContratadoUnitario: Number(preco.valor) });
        }
        result.push({ ...item, ...(preco ? classificarGlosaContratual(item, preco) : base) });
        continue;
      }
      cache.set(key, base);
    }
    if (base.valorContratadoUnitario !== null) {
      const p = { valor: String(base.valorContratadoUnitario), tipo: base.tabelaContratual?.replace("Tabela ", "").toLowerCase(),
        vigenciaInicio: base.vigenciaTabelaContratual } as unknown as PrecoReferenciaGlosa;
      base = classificarGlosaContratual(item, p);
    }
    result.push({ ...item, ...base });
  }
  if (!bloquear && typeof (db as any).select === "function") {
    return enriquecerViaSelectComCatalogoGlobal(db as BancoContratosPreco, estabelecimentoId, itens, result);
  }
  return result;
}

function anexarTipoOperacionalGlosa<T extends ItemGlosaDemonstrativo & CamposGlosaContratual>(
  itens: readonly T[],
): Array<T & ClassificacaoOperacionalGlosa> {
  return itens.map(item => ({
    ...item,
    ...classificarTipoOperacionalGlosa({
      codigoGlosa: item.codigoGlosa,
      motivoGlosa: item.motivoGlosa,
      tipoItem: item.tipo,
      classificacaoContrato: item.classificacaoContrato,
      valorRecursoSugeridoContrato: item.valorRecursoSugeridoContrato,
    }),
  }));
}

/** Complemento somente leitura: nunca altera decisões, justificativas ou valores originais. */
export async function enriquecerGlosaContratualDemonstrativo<T extends ItemGlosaDemonstrativo>(
  db: BancoContratosPreco, estabelecimentoId: number, itens: readonly T[],
): Promise<Array<T & CamposGlosaContratual & ClassificacaoOperacionalGlosa>> {
  if (!Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0) {
    return anexarTipoOperacionalGlosa(itens.map(item => ({ ...item, ...campos("indeterminado", "indeterminado") })));
  }
  try {
    const comparados = await compararItens(db, estabelecimentoId, itens);
    return anexarTipoOperacionalGlosa(comparados);
  } catch {
    return anexarTipoOperacionalGlosa(itens.map(item => ({ ...item, ...campos("indisponivel", "auditoria_indisponivel") })));
  }
}

const moeda = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatarMoeda = (valor: number) => `R$ ${moeda.format(valor)}`;
const formatarData = (iso: string | null | undefined) =>
  iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : null;

/** Texto de fundamentação contratual para glosa classificada como indevida. */
export function montarJustificativaContratual(
  item: ItemGlosaDemonstrativo & { descricao?: unknown },
  c: CamposGlosaContratual,
): string {
  const codigo = String(item.codigo ?? "").trim();
  const descricao = String(item.descricao ?? "").trim();
  const dataExecucao = formatarData(normalizarDataExecucao(item.dataExecucao));
  const vigencia = formatarData(c.vigenciaTabelaContratual);
  const qtd = decimalNaoNegativo(item.qtde)?.toString() ?? "-";
  const pago = decimalNaoNegativo(item.valorPago)?.toNumber() ?? 0;
  return [
    `Solicitamos a reversão da glosa e o pagamento complementar de ${formatarMoeda(c.valorRecursoSugeridoContrato)}`,
    ` referente ao item ${codigo}${descricao ? ` (${descricao})` : ""}`,
    dataExecucao ? `, executado em ${dataExecucao}` : "",
    `. Conforme a tabela de remuneração contratual vigente na data de execução`,
    c.tabelaContratual ? ` (${c.tabelaContratual}${vigencia ? `, vigência a partir de ${vigencia}` : ""})` : "",
    `, o valor unitário pactuado é de ${formatarMoeda(c.valorContratadoUnitario ?? 0)}`,
    ` (total contratado ${formatarMoeda(c.valorContratadoTotal ?? 0)} para ${qtd} un.),`,
    ` tendo sido pago apenas ${formatarMoeda(pago)}.`,
  ].join("");
}

export type MotivoIgnorado =
  | "nao_encontrado"
  | "nao_contestavel_por_contrato"
  | "glosa_aceita"
  | "recurso_ja_enviado"
  | "ja_possui_justificativa"
  | "alterado_concorrentemente";

export type ResultadoAplicacaoContratual = {
  aplicados: number;
  valorTotalSugerido: number;
  ignorados: Record<MotivoIgnorado, number>;
};

export const aplicarContratoDemonstrativoSchema = recursoGlosaDemonstrativoRecorteSchema.extend({
  recebimentoIds: recebimentoIdsDemonstrativoSchema.min(1),
  sobrescreverJustificativa: z.boolean().default(false),
  decisao: decisaoDemonstrativoSchema.optional(),
  guia: z.string().trim().min(1).max(50).optional(),
  item: z.string().trim().min(1).max(50).optional(),
  codigoGlosa: z.string().trim().min(1).max(500).optional(),
}).strict().superRefine((p, ctx) => {
  if (p.sobrescreverJustificativa && new Set(p.recebimentoIds).size !== 1) {
    ctx.addIssue({ code: "custom", message: "Substituição explícita somente por item" });
  }
});
export type AplicarContratoDemonstrativoInput = z.input<typeof aplicarContratoDemonstrativoSchema>;

/** Recalcula dentro da transação; nenhuma decisão/preço/valor vem do navegador.
 * Falha de affectedRows/readback reverte TODAS as escritas, nunca sucesso parcial.
 * Não finaliza guia nem cria recursos: fluxo #193 permanece exclusivo.
 */
export async function aplicarSugestaoContratualDemonstrativo(
  db: BancoContratosPreco, params: AplicarContratoDemonstrativoInput & { userId: number },
): Promise<ResultadoAplicacaoContratual> {
  const { userId, ...input } = params;
  const parsed = aplicarContratoDemonstrativoSchema.parse(input);
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Usuário inválido");
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo(parsed);
  const ids = [...new Set(parsed.recebimentoIds)].sort((a, b) => a - b);
  if (ids.some(id => !Number.isSafeInteger(id))) throw new Error("ID inválido");
  return db.transaction(async tx => {
    await exigirAcessoEstabelecimento(userId, parsed.estabelecimentoId, "editar", tx);
    const filtro = sql.raw(montarRecorteRecursoGlosaDemonstrativoSql("d", recorte));
    const filtroDecisao = sql.raw(montarFiltroDecisaoDemonstrativoSql(parsed.decisao, "d"));
    const codigoGlosaExpr = sql.raw(CODIGO_GLOSA_DEMONSTRATIVO_SQL("d"));
    const filtroCodigoGlosa = parsed.codigoGlosa === "SEM_CODIGO"
      ? sql`AND ${codigoGlosaExpr} IS NULL`
      : parsed.codigoGlosa ? sql`AND ${codigoGlosaExpr} = ${parsed.codigoGlosa}` : sql``;
    const [rows] = await tx.execute(sql`
      SELECT d.id, d.convenio_id AS convenioId, c.id AS convenioCanonicoId,
        c.estabelecimentoId AS convenioEstabelecimentoId,
        d.codigo_item AS codigo, d.descricao_item AS descricao,
        DATE_FORMAT(d.data_execucao, '%Y-%m-%d') AS dataExecucao, d.quantidade AS qtde,
        d.valor_pago AS valorPago, d.valor_glosa AS valorGlosa,
        COALESCE(d.glosa_aceita, 0) AS glosaAceita, d.classificacao_glosa AS classificacaoGlosa,
        d.recurso_status AS recursoStatus, d.recurso_id AS recursoId, d.justificativa_recurso AS justificativa
      FROM demonstrativo d LEFT JOIN convenios c ON c.id = d.convenio_id
      WHERE ${filtro} AND d.valor_glosa > 0
        ${filtroDecisao}
        ${parsed.guia ? sql`AND d.numero_guia = ${parsed.guia}` : sql``}
        ${parsed.item ? sql`AND d.codigo_item = ${parsed.item}` : sql``}
        ${filtroCodigoGlosa}
      ORDER BY d.id FOR UPDATE
    `);
    const linhas = linhasDoDriver(rows).map<LinhaGlosaContratual>(r => ({ ...r, id: Number(r.id) }));
    const vistos = new Set<number>();
    // Não inferir identidade pelo primeiro item; nenhum write antes do preflight.
    for (const r of linhas) {
      const conv = Number(r.convenioId);
      if (!ids.includes(r.id) || vistos.has(r.id) || !Number.isSafeInteger(conv) || conv <= 0 ||
          Number(r.convenioCanonicoId) !== conv ||
          (r.convenioEstabelecimentoId != null && Number(r.convenioEstabelecimentoId) !== parsed.estabelecimentoId) ||
          (parsed.convenioId !== undefined && conv !== parsed.convenioId)) {
        throw new Error("Identidade contratual não confirmada");
      }
      vistos.add(r.id);
    }
    const ignorados: Record<MotivoIgnorado, number> = {
      nao_encontrado: ids.length - linhas.length, nao_contestavel_por_contrato: 0,
      glosa_aceita: 0, recurso_ja_enviado: 0, ja_possui_justificativa: 0, alterado_concorrentemente: 0,
    };
    const elegiveis = linhas.filter(r => {
      if (Number(r.glosaAceita) !== 0 || ["aceitar", "auto_aceitar"].some(decisao => decisao === r.classificacaoGlosa)) { ignorados.glosa_aceita++; return false; }
      if (r.recursoId != null || ![null, undefined, "sem_recurso", "recurso_criado"].some(status => status === r.recursoStatus)) { ignorados.recurso_ja_enviado++; return false; }
      if (String(r.justificativa ?? "").trim() && !parsed.sobrescreverJustificativa) { ignorados.ja_possui_justificativa++; return false; }
      return true;
    });
    const enriquecidas = await compararItens(tx, parsed.estabelecimentoId, elegiveis, true);
    const plano = enriquecidas.filter(r => {
      const apto = r.classificacaoContrato === "glosa_indevida" && r.valorRecursoSugeridoContrato > 0;
      if (!apto) ignorados.nao_contestavel_por_contrato++;
      return apto;
    });
    let total = new Decimal(0);
    for (const r of plano) {
      const valor = new Decimal(r.valorRecursoSugeridoContrato).toFixed(2);
      const texto = montarJustificativaContratual(r, r);
      const [update] = await tx.execute(sql`
        UPDATE demonstrativo SET justificativa_recurso = ${texto}, valor_recurso = ${valor},
          recurso_status = 'recurso_criado'
        WHERE id = ${r.id} AND estabelecimentoId = ${parsed.estabelecimentoId} AND convenio_id = ${r.convenioId}
          AND COALESCE(glosa_aceita, 0) = 0 AND recurso_id IS NULL
          AND COALESCE(classificacao_glosa, 'pendente') NOT IN ('aceitar', 'auto_aceitar')
          AND COALESCE(recurso_status, 'sem_recurso') IN ('sem_recurso', 'recurso_criado')
          AND valor_glosa >= ${valor}
          AND justificativa_recurso <=> ${r.justificativa ?? null}
      `);
      if ((update as { affectedRows?: unknown }).affectedRows !== 1) throw new Error("Escrita contratual não confirmada");
      const [readback] = await tx.execute(sql`
        SELECT valor_recurso AS valorRecurso, justificativa_recurso AS justificativa,
          recurso_status AS recursoStatus, recurso_id AS recursoId,
          COALESCE(glosa_aceita, 0) AS glosaAceita, classificacao_glosa AS classificacaoGlosa
        FROM demonstrativo WHERE id = ${r.id} AND estabelecimentoId = ${parsed.estabelecimentoId}
          AND convenio_id = ${r.convenioId} FOR UPDATE
      `);
      const confirmados = linhasDoDriver(readback);
      const confirmado = confirmados[0];
      if (confirmados.length !== 1 || !confirmado ||
          !decimalNaoNegativo(confirmado.valorRecurso)?.eq(valor) || confirmado.justificativa !== texto ||
          confirmado.recursoStatus !== "recurso_criado" || confirmado.recursoId != null ||
          Number(confirmado.glosaAceita) !== 0 || confirmado.classificacaoGlosa !== r.classificacaoGlosa) {
        throw new Error("Leitura contratual não confirmada");
      }
      total = total.plus(valor);
    }
    return { aplicados: plano.length, valorTotalSugerido: total.toNumber(), ignorados };
  });
}

/**
 * Enriquece linhas de glosa vindas da Conciliação Cruzada (`conciliados_automatico`)
 * com Tabela Própria + Base Global Brasíndice/Simpro + Classificação por Tipo de Glosa.
 */
export async function enriquecerGlosasConciliacaoComTabelasETipo<
  T extends {
    id: number;
    convenioId?: number | null;
    codigoItem?: string | null;
    codigoItemTuss?: string | null;
    descricaoItem?: string | null;
    tipoItem?: string | null;
    dataExecucao?: string | null;
    quantidade?: number | null;
    valorPago?: number | null;
    valorGlosa?: number | null;
    codigoGlosa?: string | null;
    motivoGlosa?: string | null;
  },
>(db: BancoContratosPreco, estabelecimentoId: number, itens: readonly T[]) {
  if (!itens.length) return [];
  const adaptados = itens.map(it => ({
    convenioId: it.convenioId,
    codigo: it.codigoItem,
    codigoItemTuss: it.codigoItemTuss,
    descricao: it.descricaoItem,
    tipo: it.tipoItem,
    dataExecucao: it.dataExecucao,
    qtde: it.quantidade,
    valorPago: it.valorPago,
    valorGlosa: it.valorGlosa,
    codigoGlosa: it.codigoGlosa,
    motivoGlosa: it.motivoGlosa,
  }));

  const enriquecidos = await enriquecerGlosaContratualDemonstrativo(db, estabelecimentoId, adaptados);

  return itens.map((orig, idx) => {
    const enr = enriquecidos[idx];
    const justificativaContratualSugerida =
      enr.classificacaoContrato === "glosa_indevida" && enr.valorRecursoSugeridoContrato > 0
        ? montarJustificativaContratual(adaptados[idx], enr)
        : null;

    return {
      ...orig,
      statusAuditoriaContrato: enr.statusAuditoriaContrato,
      classificacaoContrato: enr.classificacaoContrato,
      valorContratadoUnitario: enr.valorContratadoUnitario,
      valorContratadoTabela: enr.valorContratadoTotal ?? undefined,
      valorContratadoTotal: enr.valorContratadoTotal,
      nomeTabelaNegociada: enr.tabelaContratual,
      tabelaContratual: enr.tabelaContratual,
      vigenciaTabelaContratual: enr.vigenciaTabelaContratual,
      origemPrecoContratual: enr.origemPrecoContratual ?? null,
      valorRecursoSugeridoContrato: enr.valorRecursoSugeridoContrato,
      justificativaContratualSugerida,
      naturezaGlosa: enr.naturezaGlosa,
      naturezaLabel: enr.naturezaLabel,
      naturezaCurta: enr.naturezaCurta,
      setorResponsavel: enr.setorResponsavel,
      exigeProntuario: enr.exigeProntuario,
      documentosSugeridos: enr.documentosSugeridos,
      orientacaoOperacional: enr.orientacaoOperacional,
    };
  });
}

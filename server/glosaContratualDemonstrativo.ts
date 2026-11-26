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
  decidirFonteMatMedItem,
  itemRestritoRoteadoTabelaPropria,
  mesclarMapasReferenciasMatMed,
  obterRegraAuditoriaPorConvenioHospital,
  podeConsultarTabelaPropriaParaItem,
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
  if (new Set(elegiveis.map(p => String(p.codigo).trim())).size > 1 ||
      new Set(elegiveis.map(p => String(p.tipo))).size > 1) return undefined;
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

/** Limite de contextos por statement; execução serial, sem ampliar uso do pool. */
const TAMANHO_LOTE_LEITURA_CONTRATUAL = 100;

/** Cada ramo mantém os predicados SQL originais (inclusive collation e data/hora).
 * A etiqueta evita reconstruir em JS a atribuição de linhas de um UNION ALL.
 * Nunca é usado nas leituras transacionais com FOR UPDATE.
 */
async function consultarContextosEmLote<T extends object>(
  db: Pick<BancoContratosPreco, "execute">,
  consultas: Map<string, (etiqueta: ReturnType<typeof sql>) => ReturnType<typeof sql>>,
): Promise<Map<string, T[]>> {
  const resultado = new Map<string, T[]>();
  const entradas = [...consultas.entries()];
  for (let inicio = 0; inicio < entradas.length; inicio += TAMANHO_LOTE_LEITURA_CONTRATUAL) {
    const lote = entradas.slice(inicio, inicio + TAMANHO_LOTE_LEITURA_CONTRATUAL);
    // Um único contexto conserva também o shape histórico do driver.
    if (lote.length === 1) {
      const [chave, montar] = lote[0];
      const [rows] = await db.execute(montar(sql``));
      resultado.set(chave, linhasDoDriver<T>(rows));
      continue;
    }
    for (const [chave] of lote) resultado.set(chave, []);
    const query = sql.join(lote.map(([, montar], indice) =>
      sql`(${montar(sql`${indice} AS contextoLeituraContratual,`)})`), sql` UNION ALL `);
    const [rows] = await db.execute(query);
    for (const row of linhasDoDriver<T & { contextoLeituraContratual: unknown }>(rows)) {
      const indice = row.contextoLeituraContratual;
      if (typeof indice !== "number" || !Number.isSafeInteger(indice) || indice < 0 || indice >= lote.length) {
        throw new Error("Contexto de leitura contratual não confirmado");
      }
      resultado.get(lote[indice][0])!.push(row);
    }
  }
  return resultado;
}

/** Caches locais à chamada: não contêm decisões nem resultados financeiros por item.
 * Hospital/convênio/data compõem contratos e regras; preço inclui também código.
 * Referências são isoladas pela regra inteira, data e tabela/tipo de origem. UF,
 * ICMS, edição, escopo e ambiguidades continuam selecionados pelo resolver real.
 */
async function compararItensEmLote<T extends ItemGlosaDemonstrativo>(
  db: Pick<BancoContratosPreco, "execute">, estabelecimentoId: number, itens: readonly T[],
): Promise<Array<T & CamposGlosaContratual>> {
  const contextos = itens.map(item => {
    if (!contextoValido(item)) return null;
    const convenioId = Number(item.convenioId);
    const data = normalizarDataExecucao(item.dataExecucao)!;
    const codigo = String(item.codigo).trim();
    const codigoTabela = String(item.codigoTabela ?? "") || null;
    const tipoItem = String(item.tipo ?? "") || null;
    const reconhecidoMatMed = inferirFontePorCodigoTabelaTiss(codigoTabela ?? "", tipoItem ?? "") !== undefined ||
      /mat_med|medicamento|material|opme/i.test(tipoItem ?? "");
    return { item, convenioId, data, codigo, codigoTabela, tipoItem, reconhecidoMatMed,
      chaveContrato: JSON.stringify([estabelecimentoId, convenioId, data]),
      chavePreco: JSON.stringify([estabelecimentoId, convenioId, codigo, data]) };
  });
  const regras = new Map<string, RegraAuditoriaContratoConfig | null>();
  const obterRegra = async (c: NonNullable<typeof contextos[number]>) => {
    if (!regras.has(c.chaveContrato)) regras.set(c.chaveContrato, await obterRegraAuditoriaPorConvenioHospital(db, {
      estabelecimentoId, convenioId: c.convenioId, dataReferencia: c.data,
    }));
    return regras.get(c.chaveContrato)!;
  };
  const consultasContratos = new Map<string, (etiqueta: ReturnType<typeof sql>) => ReturnType<typeof sql>>();
  for (const c of contextos) {
    if (!c) continue;
    if (c.reconhecidoMatMed) await obterRegra(c);
    consultasContratos.set(c.chaveContrato, etiqueta => sql`
      SELECT ${etiqueta} cc.id, cc.dataInicio, cc.dataFim, cc.status
      FROM contratos_convenios cc INNER JOIN convenios cv ON cv.id = cc.convenioId
      WHERE cc.estabelecimentoId = ${estabelecimentoId} AND cc.convenioId = ${c.convenioId}
        AND (cv.estabelecimentoId = ${estabelecimentoId} OR cv.estabelecimentoId IS NULL)
        AND cc.status IN ('ativo', 'vencendo', 'renovado', 'vencido')
        AND cc.dataInicio IS NOT NULL AND cc.dataInicio <= ${c.data}
        AND (cc.dataFim >= ${c.data} OR (cc.dataFim IS NULL AND cc.status IN ('ativo', 'vencendo')))
      ORDER BY cc.id
    `);
  }
  const contratos = await consultarContextosEmLote<Record<string, unknown>>(db, consultasContratos);
  const validos = new Map<string, Record<string, unknown>[]>();
  const consultasPrecos = new Map<string, (etiqueta: ReturnType<typeof sql>) => ReturnType<typeof sql>>();
  for (const c of contextos) {
    if (!c) continue;
    if (!validos.has(c.chaveContrato)) validos.set(c.chaveContrato, contratos.get(c.chaveContrato)!.filter(contrato => {
      const inicio = normalizarDataExecucao(contrato.dataInicio), fim = normalizarDataExecucao(contrato.dataFim);
      return Number.isSafeInteger(Number(contrato.id)) && Number(contrato.id) > 0 && inicio && inicio <= c.data &&
        (fim ? fim >= c.data : contrato.dataFim == null && ["ativo", "vencendo"].includes(String(contrato.status)));
    }));
    if (validos.get(c.chaveContrato)!.length !== 1) continue;
    consultasPrecos.set(c.chavePreco, etiqueta => sql`
      SELECT ${etiqueta} id, convenioId, estabelecimentoId, codigo, codigoAlternativo, nome, valor, tipo,
        procedimentoFonte, porte, vigenciaInicio, ativo FROM tabelasPreco
      WHERE convenioId = ${c.convenioId} AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL)
        AND (codigo = ${c.codigo} OR codigoAlternativo = ${c.codigo}) AND DATE(vigenciaInicio) <= ${c.data}
      ORDER BY id
    `);
  }
  const precos = await consultarContextosEmLote<PrecoAplicavel>(db, consultasPrecos);
  type PedidoReferencia = { codigoItem: string; dataExecucao: string; codigoTabela: string | null; tipoItem: string | null };
  const gruposReferencias = new Map<string, { regra: RegraAuditoriaContratoConfig; pedidos: Map<string, PedidoReferencia> }>();
  const preparados = new Map<NonNullable<typeof contextos[number]>, {
    linhas: PrecoAplicavel[]; matmed: boolean; regra: RegraAuditoriaContratoConfig | null; chaveReferencia?: string;
  }>();
  for (const c of contextos) {
    if (!c || validos.get(c.chaveContrato)!.length !== 1) continue;
    const linhas = precos.get(c.chavePreco)!;
    const matmed = c.reconhecidoMatMed || linhas.some(p => p.tipo === "mat_med");
    let regra = c.reconhecidoMatMed ? regras.get(c.chaveContrato)! : null;
    if (matmed && !regra && typeof (db as any).select === "function") regra = await obterRegra(c);
    const preparado: { linhas: PrecoAplicavel[]; matmed: boolean; regra: RegraAuditoriaContratoConfig | null; chaveReferencia?: string } = { linhas, matmed, regra };
    preparados.set(c, preparado);
    if (!matmed || !regra || !regra.salvaNoBanco || regra.origemConfiguracao !== "manual" ||
        regra.contratoId !== Number(validos.get(c.chaveContrato)![0].id)) continue;
    if (!regra.tipoTabelaMatMed) throw new Error("Modo MatMed indisponível");
    if (regra.tipoTabelaMatMed === "tabela_propria") continue;
    // Separar tabela/tipo impede fallback sem fonte de um pedido contaminar outro.
    // Isolar também o código conserva o universo SQL da leitura individual:
    // o resolver indexa aliases com trim, mas a igualdade do banco não é trim.
    // Uma linha trazida por outro código nunca pode criar preço/empate aqui.
    // Datas seguem em cada pedido/cache do resolver, não são substituídas por uma
    // data única do lote. Só regras integralmente iguais compartilham a consulta.
    // O resolver legado usa "::" na chave/fallback; códigos com esse delimitador
    // ficam em grupo próprio para não criar aliases novos entre pedidos.
    const chave = JSON.stringify([estabelecimentoId, c.convenioId, regra, c.codigo, c.codigoTabela, c.tipoItem,
      c.codigo.includes("::") ? [c.codigo, c.data] : null]);
    preparado.chaveReferencia = chave;
    if (!gruposReferencias.has(chave)) gruposReferencias.set(chave, { regra, pedidos: new Map() });
    gruposReferencias.get(chave)!.pedidos.set(JSON.stringify([c.codigo, c.data]), { codigoItem: c.codigo, dataExecucao: c.data,
      codigoTabela: c.codigoTabela, tipoItem: c.tipoItem });
  }
  const referencias = new Map<string, Map<string, ReferenciaPrecoResolvida>>();
  for (const [chave, grupo] of gruposReferencias) {
    const pedidos = [...grupo.pedidos.values()];
    const mapa = new Map<string, ReferenciaPrecoResolvida>();
    for (let inicio = 0; inicio < pedidos.length; inicio += TAMANHO_LOTE_LEITURA_CONTRATUAL) {
      const resolvidas = await resolverReferenciasMatMedParaItens(db, { estabelecimentoId, regra: grupo.regra,
        itens: pedidos.slice(inicio, inicio + TAMANHO_LOTE_LEITURA_CONTRATUAL) });
      mesclarMapasReferenciasMatMed(mapa, resolvidas);
    }
    referencias.set(chave, mapa);
  }
  const selecionados = new Map<string, PrecoAplicavel | undefined>();
  const selecionarPreco = (c: NonNullable<typeof contextos[number]>, linhas: PrecoAplicavel[]) => {
    if (!selecionados.has(c.chavePreco)) selecionados.set(c.chavePreco,
      selecionarPrecoHistoricoSeguro(linhas, estabelecimentoId, c.convenioId, c.codigo, c.data));
    return selecionados.get(c.chavePreco);
  };
  return contextos.map((c, indice) => {
    const item = itens[indice];
    if (!c || validos.get(c.chaveContrato)!.length !== 1) return { ...item, ...campos("indeterminado", "indeterminado") };
    const { linhas, matmed, regra, chaveReferencia } = preparados.get(c)!;
    let preco: PrecoReferenciaGlosa | undefined;
    if (matmed) {
      if (!regra || !regra.salvaNoBanco || regra.origemConfiguracao !== "manual" ||
          regra.contratoId !== Number(validos.get(c.chaveContrato)![0].id)) return { ...item, ...campos("indeterminado", "indeterminado") };
      const modo = regra.tipoTabelaMatMed;
      const mapaRefs = modo !== "tabela_propria" ? referencias.get(chaveReferencia!) : undefined;
      const ref = mapaRefs
        ? buscarReferenciaMatMedNoMapa(mapaRefs, { codigoItem: c.codigo,
            dataExecucao: c.data, codigoTabela: c.codigoTabela, tipoItem: c.tipoItem })
        : undefined;
      const restritoPropria = itemRestritoRoteadoTabelaPropria(mapaRefs, {
        codigoItem: c.codigo, dataExecucao: c.data, codigoTabela: c.codigoTabela, tipoItem: c.tipoItem,
      });
      const permitePropria = podeConsultarTabelaPropriaParaItem({
        regra, codigoTabela: c.codigoTabela, tipoItem: c.tipoItem, restritoRoteadoTabelaPropria: restritoPropria,
        ehMatMedExplicito: true,
      });
      const precoPortal = permitePropria ? selecionarPreco(c, linhas) : undefined;
      const decisao = decidirFonteMatMedItem({
        tabelaPortal: precoPortal
          ? { origem: "tabela_portal", valorUnitarioBase: Number(precoPortal.valor), descricao: precoPortal.nome, fonteTexto: "Tabela Própria" }
          : undefined,
        catalogoMatMed: ref,
        restritoRoteadoTabelaPropria: restritoPropria,
        regra,
        codigoTabela: c.codigoTabela,
        tipoItem: c.tipoItem,
        ehMatMedExplicito: true,
      });
      if (decisao.exigeCatalogoSemFallback) return { ...item, ...campos("indisponivel", "auditoria_indisponivel") };
      if (decisao.origemEscolhida === "catalogo_matmed" && decisao.referencia) {
        preco = converterRefCatalogoParaPrecoAplicavel(decisao.referencia, c.convenioId, estabelecimentoId, c.codigo, c.data);
      } else if (decisao.origemEscolhida === "tabela_portal" && precoPortal) {
        preco = precoPortal;
      }
    } else preco = selecionarPreco(c, linhas);
    return { ...item, ...(preco ? classificarGlosaContratual(item, preco) :
      linhas.length ? campos("indeterminado", "indeterminado") : campos("disponivel", "sem_preco_tabela")) };
  });
}

async function compararItens<T extends ItemGlosaDemonstrativo>(
  db: Pick<BancoContratosPreco, "execute">, estabelecimentoId: number, itens: readonly T[], bloquear = false,
): Promise<Array<T & CamposGlosaContratual>> {
  if (!bloquear) return compararItensEmLote(db, estabelecimentoId, itens);
  const result: Array<T & CamposGlosaContratual> = [];
  const regras = new Map<string, RegraAuditoriaContratoConfig | null>();
  const obterRegra = async (convenioId: number, data: string) => {
    const chave = `${convenioId}:${data}`;
    if (!regras.has(chave)) regras.set(chave, await obterRegraAuditoriaPorConvenioHospital(db, {
      estabelecimentoId, convenioId, dataReferencia: data,
    }));
    return regras.get(chave)!;
  };
  for (const item of itens) {
    if (!contextoValido(item)) {
      result.push({ ...item, ...campos("indeterminado", "indeterminado") });
      continue;
    }
    const convenioId = Number(item.convenioId);
    const data = normalizarDataExecucao(item.dataExecucao)!;
    const codigo = String(item.codigo).trim();
    const reconhecidoMatMed = inferirFontePorCodigoTabelaTiss(String(item.codigoTabela ?? ""), String(item.tipo ?? "")) !== undefined ||
      /mat_med|medicamento|material|opme/i.test(String(item.tipo ?? ""));
    // Modo confirmado antes de selecionar qualquer preço MatMed. Cada data tem sua regra.
    let regra = !bloquear && reconhecidoMatMed ? await obterRegra(convenioId, data) : null;
    const [contratos] = await db.execute(sql`
      SELECT cc.id, cc.dataInicio, cc.dataFim, cc.status
      FROM contratos_convenios cc INNER JOIN convenios c ON c.id = cc.convenioId
      WHERE cc.estabelecimentoId = ${estabelecimentoId} AND cc.convenioId = ${convenioId}
        AND (c.estabelecimentoId = ${estabelecimentoId} OR c.estabelecimentoId IS NULL)
        AND cc.status IN ('ativo', 'vencendo', 'renovado', 'vencido')
        AND cc.dataInicio IS NOT NULL AND cc.dataInicio <= ${data}
        AND (cc.dataFim >= ${data} OR (cc.dataFim IS NULL AND cc.status IN ('ativo', 'vencendo')))
      ORDER BY cc.id ${bloquear ? sql`FOR UPDATE` : sql``}
    `);
    const validos = linhasDoDriver(contratos).filter(c => {
      const inicio = normalizarDataExecucao(c.dataInicio), fim = normalizarDataExecucao(c.dataFim);
      return Number.isSafeInteger(Number(c.id)) && Number(c.id) > 0 && inicio && inicio <= data &&
        (fim ? fim >= data : c.dataFim == null && ["ativo", "vencendo"].includes(String(c.status)));
    });
    if (validos.length !== 1) {
      result.push({ ...item, ...campos("indeterminado", "indeterminado") }); continue;
    }
    const [precos] = await db.execute(sql`
      SELECT id, convenioId, estabelecimentoId, codigo, codigoAlternativo, nome, valor, tipo,
        procedimentoFonte, porte, vigenciaInicio, ativo FROM tabelasPreco
      WHERE convenioId = ${convenioId} AND (estabelecimentoId = ${estabelecimentoId} OR estabelecimentoId IS NULL)
        AND (codigo = ${codigo} OR codigoAlternativo = ${codigo}) AND DATE(vigenciaInicio) <= ${data}
      ORDER BY id ${bloquear ? sql`FOR UPDATE` : sql``}
    `);
    const linhas = linhasDoDriver<PrecoAplicavel>(precos);
    const matmed = reconhecidoMatMed || linhas.some(p => p.tipo === "mat_med");
    if (matmed && !regra) {
      if (bloquear) {
        await db.execute(sql`
          SELECT id FROM contrato_regras_auditoria
          WHERE contrato_id = ${Number(validos[0].id)}
            AND estabelecimento_id = ${estabelecimentoId}
            AND convenio_id = ${convenioId}
          FOR UPDATE
        `);
      }
      if (typeof (db as any).select === "function") {
        regra = await obterRegra(convenioId, data);
      }
    }
    let preco: PrecoReferenciaGlosa | undefined;
    if (matmed) {
      if (!regra || !regra.salvaNoBanco || regra.origemConfiguracao !== "manual" || regra.contratoId !== Number(validos[0].id)) {
        result.push({ ...item, ...campos("indeterminado", "indeterminado") }); continue;
      }
      const modo = regra.tipoTabelaMatMed;
      if (!modo) throw new Error("Modo MatMed indisponível");
      const codigoTabelaItem = String(item.codigoTabela ?? "") || null;
      const tipoItem = String(item.tipo ?? "") || null;
      let ref: ReferenciaPrecoResolvida | undefined;
      let restritoPropria = false;
      if (modo !== "tabela_propria") {
        if (bloquear) {
          await db.execute(sql`
            SELECT id FROM catalogo_brasindice_simpro
            WHERE (estabelecimento_id = ${estabelecimentoId} OR estabelecimento_id IS NULL)
              AND (codigo = ${codigo} OR codigo_tuss = ${codigo} OR codigo_ean = ${codigo})
              AND ativo = 'sim'
            ORDER BY id FOR UPDATE
          `);
        }
        const mapa = await resolverReferenciasMatMedParaItens(db, { estabelecimentoId, regra,
          itens: [{ codigoItem: codigo, dataExecucao: data, codigoTabela: codigoTabelaItem,
            tipoItem }] });
        ref = buscarReferenciaMatMedNoMapa(mapa, { codigoItem: codigo, dataExecucao: data,
          codigoTabela: codigoTabelaItem, tipoItem });
        restritoPropria = itemRestritoRoteadoTabelaPropria(mapa, {
          codigoItem: codigo, dataExecucao: data, codigoTabela: codigoTabelaItem, tipoItem,
        });
      }
      const permitePropria = podeConsultarTabelaPropriaParaItem({
        regra, codigoTabela: codigoTabelaItem, tipoItem, restritoRoteadoTabelaPropria: restritoPropria,
        ehMatMedExplicito: true,
      });
      const precoPortal = permitePropria
        ? selecionarPrecoHistoricoSeguro(linhas, estabelecimentoId, convenioId, codigo, data)
        : undefined;
      const decisao = decidirFonteMatMedItem({
        tabelaPortal: precoPortal
          ? { origem: "tabela_portal", valorUnitarioBase: Number(precoPortal.valor), descricao: precoPortal.nome, fonteTexto: "Tabela Própria" }
          : undefined,
        catalogoMatMed: ref,
        restritoRoteadoTabelaPropria: restritoPropria,
        regra,
        codigoTabela: codigoTabelaItem,
        tipoItem,
        ehMatMedExplicito: true,
      });
      if (decisao.exigeCatalogoSemFallback) {
        result.push({ ...item, ...campos("indisponivel", "auditoria_indisponivel") }); continue;
      }
      if (decisao.origemEscolhida === "catalogo_matmed" && decisao.referencia) {
        preco = converterRefCatalogoParaPrecoAplicavel(decisao.referencia, convenioId, estabelecimentoId, codigo, data);
      } else if (decisao.origemEscolhida === "tabela_portal" && precoPortal) {
        preco = precoPortal;
      }
    } else preco = selecionarPrecoHistoricoSeguro(linhas, estabelecimentoId, convenioId, codigo, data);
    result.push({ ...item, ...(preco ? classificarGlosaContratual(item, preco) :
      linhas.length ? campos("indeterminado", "indeterminado") : campos("disponivel", "sem_preco_tabela")) });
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
    dataExecucao?: unknown;
    quantidade?: unknown;
    valorPago?: unknown;
    valorGlosa?: unknown;
    codigoGlosa?: string | null;
    motivoGlosa?: string | null;
  },
>(db: BancoContratosPreco, estabelecimentoId: number, itens: readonly T[], bloquear = false) {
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

  const enriquecidos = bloquear
    ? anexarTipoOperacionalGlosa(await compararItens(db, estabelecimentoId, adaptados, true))
    : await enriquecerGlosaContratualDemonstrativo(db, estabelecimentoId, adaptados);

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

import { and, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import {
  catalogoBrasindiceSimpro,
  contasConvenioItens,
  contratoRegrasAuditoria,
  convenioEstabelecimentoConfig,
  convenioExcecoesPreco,
  convenioPlanos,
  convenioRegrasVinculo,
  convenios,
  convenioTabelasVinculo,
  edicoesTabelaPreco,
  edicoesTabelaPrecoItens,
  regrasNegocio,
  tabelasPreco,
  type Convenio,
  type ConvenioEstabelecimentoConfig,
  type ConvenioExcecaoPreco,
  type ConvenioRegraVinculo,
  type ConvenioTabelaVinculo,
  type EdicaoTabelaPrecoItem,
  type RegraNegocio,
} from "../drizzle/schema";
import type { getDb } from "./db";
import { normalizarDataExecucao, parseValorTabelaPreco } from "./contratosPrecoAplicavel";

export type BancoConvenioArquitetura = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export interface ConfiguracaoEfetivaConvenio {
  convenioId: number;
  estabelecimentoId: number;
  nomeOperadora: string;
  registroAns: string | null;
  habilitadoNoEstabelecimento: boolean;
  origem: "estabelecimento" | "legado_convenio";
  ativo: "sim" | "nao";
  codigoInterno: string | null;
  modoFechamento: "mes_civil" | "regra_fixa" | "calendario_mensal";
  periodicidadeFechamento: "mensal" | "quinzenal";
  diaFechamento1: number | null;
  diaFechamento2: number | null;
  slaMinimoHospitalHoras: number;
  prazoVencimentoGuiaDias: number;
  prazoRecursoGlosa: number;
  tipoTabelaMatMed:
    | "tabela_propria"
    | "brasindice_simpro"
    | "hibrida"
    | "somente_brasindice"
    | "somente_simpro";
  categoriaHospitalPadrao: string | null;
  observacoes: string | null;
}

/**
 * Mescla Camada 2 (`convenio_estabelecimento_config`) com fallback seguro para Camada 1 (`convenios`).
 */
export function resolverConfiguracaoEfetiva(
  convenio: Pick<
    Convenio,
    | "id"
    | "nome"
    | "codigo"
    | "registroAns"
    | "ativo"
    | "modoFechamento"
    | "periodicidadeFechamento"
    | "diaFechamento1"
    | "diaFechamento2"
    | "slaMinimoHospitalHoras"
    | "prazoVencimentoGuiaDias"
    | "prazoRecursoGlosa"
    | "tipoTabelaMatMed"
    | "categoriaHospitalPadrao"
  >,
  estabelecimentoId: number,
  configLocal?: ConvenioEstabelecimentoConfig | null
): ConfiguracaoEfetivaConvenio {
  if (configLocal) {
    return {
      convenioId: convenio.id,
      estabelecimentoId,
      nomeOperadora: convenio.nome,
      registroAns: convenio.registroAns ?? null,
      habilitadoNoEstabelecimento: configLocal.ativo === "sim",
      origem: "estabelecimento",
      ativo: configLocal.ativo,
      codigoInterno: configLocal.codigoInterno ?? convenio.codigo ?? null,
      modoFechamento: configLocal.modoFechamento,
      periodicidadeFechamento: configLocal.periodicidadeFechamento,
      diaFechamento1: configLocal.diaFechamento1 ?? null,
      diaFechamento2: configLocal.diaFechamento2 ?? null,
      slaMinimoHospitalHoras: configLocal.slaMinimoHospitalHoras,
      prazoVencimentoGuiaDias: configLocal.prazoVencimentoGuiaDias,
      prazoRecursoGlosa: configLocal.prazoRecursoGlosa,
      tipoTabelaMatMed: configLocal.tipoTabelaMatMed,
      categoriaHospitalPadrao: configLocal.categoriaHospitalPadrao ?? null,
      observacoes: configLocal.observacoes ?? null,
    };
  }

  return {
    convenioId: convenio.id,
    estabelecimentoId,
    nomeOperadora: convenio.nome,
    registroAns: convenio.registroAns ?? null,
    habilitadoNoEstabelecimento: convenio.ativo === "sim",
    origem: "legado_convenio",
    ativo: convenio.ativo,
    codigoInterno: convenio.codigo ?? null,
    modoFechamento: convenio.modoFechamento,
    periodicidadeFechamento: convenio.periodicidadeFechamento,
    diaFechamento1: convenio.diaFechamento1 ?? null,
    diaFechamento2: convenio.diaFechamento2 ?? null,
    slaMinimoHospitalHoras: convenio.slaMinimoHospitalHoras,
    prazoVencimentoGuiaDias: convenio.prazoVencimentoGuiaDias,
    prazoRecursoGlosa: convenio.prazoRecursoGlosa ?? 30,
    tipoTabelaMatMed: convenio.tipoTabelaMatMed,
    categoriaHospitalPadrao: convenio.categoriaHospitalPadrao ?? null,
    observacoes: null,
  };
}

export type CamadaPrecoVencedora =
  | "excecao_item_valor_fixo"
  | "excecao_item_nao_coberto"
  | "excecao_item_percentual"
  | "tabela_fixa_legada"
  | "edicao_tabela_vinculada"
  | "nao_encontrado";

export interface ItemTabelaLegadaResumo {
  id: number;
  estabelecimentoId: number | null;
  convenioId: number;
  tipo: string;
  codigo: string;
  codigoAlternativo?: string | null;
  nome: string;
  valor: string | number;
  vigenciaInicio: Date | string;
  ativo: "sim" | "nao";
}

export interface VinculoComItemEdicao {
  vinculo: ConvenioTabelaVinculo;
  edicaoNome: string;
  item: EdicaoTabelaPrecoItem;
}

export interface ParametrosCascataPreco {
  estabelecimentoId: number;
  convenioId: number;
  planoId?: number | null;
  fatorHonorariosPlano?: number | null;
  tipoAtendimento?: "internacao" | "ps" | "ambulatorial" | "sadt" | null;
  codigo: string;
  dataReferencia: string;
  excecoes: readonly ConvenioExcecaoPreco[];
  itensLegados: readonly ItemTabelaLegadaResumo[];
  candidatosEdicao: readonly VinculoComItemEdicao[];
}

export interface ResultadoCascataPreco {
  encontrado: boolean;
  coberto: boolean;
  valorFinal: number | null;
  valorBase: number | null;
  percentualAjusteAplicado: number;
  fatorHonorariosAplicado: number;
  camadaVencedora: CamadaPrecoVencedora;
  fonteDescricao: string;
  detalheCalculo: string;
}

function arredondar2(valor: number): number {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

function planoElegivel(registroPlanoId: number | null | undefined, planoConsulta?: number | null): boolean {
  if (registroPlanoId == null) return true;
  return planoConsulta != null && registroPlanoId === planoConsulta;
}

function ordenarPorEspecificidadePlanoEVigencia<
  T extends { planoId?: number | null; vigenciaInicio: string | Date; id: number }
>(lista: T[], planoConsulta?: number | null): T[] {
  return [...lista].sort((a, b) => {
    const aPlano = planoConsulta != null && a.planoId === planoConsulta ? 1 : 0;
    const bPlano = planoConsulta != null && b.planoId === planoConsulta ? 1 : 0;
    if (bPlano !== aPlano) return bPlano - aPlano;
    const da = normalizarDataExecucao(a.vigenciaInicio) ?? "";
    const db = normalizarDataExecucao(b.vigenciaInicio) ?? "";
    if (db !== da) return db.localeCompare(da);
    return b.id - a.id;
  });
}

/**
 * Motor puro de resolução de preço em cascata inspirado no Philips Tasy:
 * 1. Exceção pontual por item (valor fixo / não coberto / % sobre base)
 * 2. Tabela fixa legada (`tabelasPreco`, retrocompatível)
 * 3. Edição de tabela vinculada (`convenio_tabelas_vinculo` + `edicoes_tabela_preco_itens`)
 *    com aplicação de fator/percentual do vínculo + eventuais exceções em bloco (grupo/tipo atendimento).
 */
export function selecionarPrecoCascataTasy(
  params: ParametrosCascataPreco
): ResultadoCascataPreco {
  const codigoNorm = params.codigo.trim();
  const dataRef = params.dataReferencia;

  const excecoesElegiveis = params.excecoes.filter(exc => {
    if (exc.ativo !== "sim") return false;
    if (exc.estabelecimentoId !== params.estabelecimentoId) return false;
    if (exc.convenioId !== params.convenioId) return false;
    if (!planoElegivel(exc.planoId, params.planoId)) return false;
    const vig = normalizarDataExecucao(exc.vigenciaInicio);
    return vig !== undefined && vig <= dataRef;
  });

  // 1) Exceção pontual por item (mais específica)
  const excecoesItem = ordenarPorEspecificidadePlanoEVigencia(
    excecoesElegiveis.filter(
      e => e.escopo === "item" && (e.codigoItem ?? "").trim() === codigoNorm
    ),
    params.planoId
  );
  const excItem = excecoesItem[0];

  if (excItem && excItem.modoCalculo === "nao_coberto") {
    return {
      encontrado: true,
      coberto: false,
      valorFinal: 0,
      valorBase: 0,
      percentualAjusteAplicado: 0,
      fatorHonorariosAplicado: 1,
      camadaVencedora: "excecao_item_nao_coberto",
      fonteDescricao: `Exceção pontual #${excItem.id} (Não coberto)`,
      detalheCalculo: excItem.motivo || "Item marcado como não coberto para este convênio/plano.",
    };
  }

  if (excItem && excItem.modoCalculo === "valor_fixo") {
    const val = parseValorTabelaPreco(excItem.valorFixo);
    if (val !== null) {
      return {
        encontrado: true,
        coberto: true,
        valorFinal: arredondar2(val),
        valorBase: arredondar2(val),
        percentualAjusteAplicado: 0,
        fatorHonorariosAplicado: 1,
        camadaVencedora: "excecao_item_valor_fixo",
        fonteDescricao: `Exceção pontual #${excItem.id} (Valor fixo)`,
        detalheCalculo: excItem.motivo || `Valor fixo negociado: R$ ${arredondar2(val).toFixed(2)}`,
      };
    }
  }

  // Resolver base de preço (Tabela Fixa Legada ou Edição Vinculada)
  const legadosElegiveis = params.itensLegados
    .filter(item => {
      if (item.ativo !== "sim") return false;
      if (item.convenioId !== params.convenioId) return false;
      if (item.estabelecimentoId !== null && item.estabelecimentoId !== params.estabelecimentoId) {
        return false;
      }
      const codMatch =
        item.codigo.trim() === codigoNorm ||
        (item.codigoAlternativo ?? "").trim() === codigoNorm;
      if (!codMatch) return false;
      const vig = normalizarDataExecucao(item.vigenciaInicio);
      return vig !== undefined && vig <= dataRef && parseValorTabelaPreco(item.valor) !== null;
    })
    .sort((a, b) => {
      const aEstab = a.estabelecimentoId === params.estabelecimentoId ? 1 : 0;
      const bEstab = b.estabelecimentoId === params.estabelecimentoId ? 1 : 0;
      if (bEstab !== aEstab) return bEstab - aEstab;
      const da = normalizarDataExecucao(a.vigenciaInicio) ?? "";
      const db = normalizarDataExecucao(b.vigenciaInicio) ?? "";
      if (db !== da) return db.localeCompare(da);
      return b.id - a.id;
    });

  const edicoesElegiveis = params.candidatosEdicao
    .filter(({ vinculo, item }) => {
      if (vinculo.ativo !== "sim" || item.ativo !== "sim") return false;
      if (vinculo.estabelecimentoId !== params.estabelecimentoId) return false;
      if (vinculo.convenioId !== params.convenioId) return false;
      if (!planoElegivel(vinculo.planoId, params.planoId)) return false;
      const vig = normalizarDataExecucao(vinculo.vigenciaInicio);
      if (!vig || vig > dataRef) return false;
      const codMatch =
        item.codigo.trim() === codigoNorm ||
        (item.codigoAlternativo ?? "").trim() === codigoNorm;
      return codMatch && parseValorTabelaPreco(item.valorBase) !== null;
    })
    .sort((a, b) => {
      const aPlano = params.planoId != null && a.vinculo.planoId === params.planoId ? 1 : 0;
      const bPlano = params.planoId != null && b.vinculo.planoId === params.planoId ? 1 : 0;
      if (bPlano !== aPlano) return bPlano - aPlano;
      if (a.vinculo.prioridade !== b.vinculo.prioridade) {
        return a.vinculo.prioridade - b.vinculo.prioridade;
      }
      const da = normalizarDataExecucao(a.vinculo.vigenciaInicio) ?? "";
      const db = normalizarDataExecucao(b.vinculo.vigenciaInicio) ?? "";
      if (db !== da) return db.localeCompare(da);
      return b.vinculo.id - a.vinculo.id;
    });

  const fatorPlano =
    params.fatorHonorariosPlano != null &&
    Number.isFinite(params.fatorHonorariosPlano) &&
    params.fatorHonorariosPlano > 0
      ? params.fatorHonorariosPlano
      : 1;

  // 2) Tabela fixa legada (mantém retrocompatibilidade com tabelas já publicadas)
  if (legadosElegiveis.length > 0) {
    const legado = legadosElegiveis[0];
    const base = parseValorTabelaPreco(legado.valor) ?? 0;
    const fatorHon = legado.tipo === "procedimentos" ? fatorPlano : 1;
    const notaFator = fatorHon !== 1 ? ` × Fator Honorários Acomodação (${fatorHon.toFixed(2)}x)` : "";

    if (excItem && excItem.modoCalculo === "percentual_ajuste") {
      const pct = Number(excItem.percentualAjuste ?? 0);
      const finalVal = arredondar2(base * (1 + pct / 100) * fatorHon);
      return {
        encontrado: true,
        coberto: true,
        valorFinal: finalVal,
        valorBase: arredondar2(base),
        percentualAjusteAplicado: pct,
        fatorHonorariosAplicado: fatorHon,
        camadaVencedora: "excecao_item_percentual",
        fonteDescricao: `Tabela Fixa Legada #${legado.id} + Exceção Item (${pct >= 0 ? "+" : ""}${pct}%)${notaFator}`,
        detalheCalculo: `Base R$ ${base.toFixed(2)} com ajuste pontual de ${pct}%${notaFator}.`,
      };
    }

    return {
      encontrado: true,
      coberto: true,
      valorFinal: arredondar2(base * fatorHon),
      valorBase: arredondar2(base),
      percentualAjusteAplicado: 0,
      fatorHonorariosAplicado: fatorHon,
      camadaVencedora: "tabela_fixa_legada",
      fonteDescricao: `Tabela Fixa do Convênio (legada #${legado.id})${notaFator}`,
      detalheCalculo: `${legado.nome} — vigência ${normalizarDataExecucao(legado.vigenciaInicio) ?? ""}${notaFator}`,
    };
  }

  // 3) Edição de Tabela Vinculada (novo modelo desacoplado estilo Tasy)
  if (edicoesElegiveis.length > 0) {
    const { vinculo, edicaoNome, item } = edicoesElegiveis[0];
    const fatorHon = vinculo.tipoItem === "procedimentos" ? fatorPlano : 1;
    const notaFator = fatorHon !== 1 ? ` × Fator Honorários Acomodação (${fatorHon.toFixed(2)}x)` : "";
    let base = parseValorTabelaPreco(item.valorBase) ?? 0;

    // Se houver UCO ou Filme parametrizados no vínculo e no item, compõe o valor base
    const ucoItem = parseValorTabelaPreco(item.uco);
    const fatorUco = parseValorTabelaPreco(vinculo.fatorUco);
    const filmeItem = parseValorTabelaPreco(item.filmeM2);
    const valorFilme = parseValorTabelaPreco(vinculo.valorFilme);
    const extras: string[] = [];

    if (ucoItem !== null && fatorUco !== null && ucoItem > 0 && fatorUco > 0) {
      base += ucoItem * fatorUco;
      extras.push(`UCO ${ucoItem} × ${fatorUco}`);
    }
    if (filmeItem !== null && valorFilme !== null && filmeItem > 0 && valorFilme > 0) {
      base += filmeItem * valorFilme;
      extras.push(`Filme ${filmeItem}m² × ${valorFilme}`);
    }

    let pctTotal = Number(vinculo.percentualAjuste ?? 0);
    let fonteExtra = "";

    // Exceção pontual percentual sobre a edição
    if (excItem && excItem.modoCalculo === "percentual_ajuste") {
      pctTotal = Number(excItem.percentualAjuste ?? 0);
      fonteExtra = ` + Exceção Item (${pctTotal >= 0 ? "+" : ""}${pctTotal}%)`;
      const finalVal = arredondar2(base * (1 + pctTotal / 100) * fatorHon);
      return {
        encontrado: true,
        coberto: true,
        valorFinal: finalVal,
        valorBase: arredondar2(base),
        percentualAjusteAplicado: pctTotal,
        fatorHonorariosAplicado: fatorHon,
        camadaVencedora: "excecao_item_percentual",
        fonteDescricao: `Edição "${edicaoNome}"${fonteExtra}${notaFator}`,
        detalheCalculo: `Base R$ ${base.toFixed(2)}${extras.length ? ` (${extras.join(" + ")})` : ""} com ajuste pontual de ${pctTotal}%${notaFator}.`,
      };
    }

    // Exceção em bloco por Grupo/Especialidade ou Tipo de Atendimento
    const grupoNorm = (item.grupoEspecialidade ?? "").trim().toLowerCase();
    const excBlocoGrupo = grupoNorm
      ? ordenarPorEspecificidadePlanoEVigencia(
          excecoesElegiveis.filter(
            e =>
              e.escopo === "grupo_especialidade" &&
              (e.grupoEspecialidade ?? "").trim().toLowerCase() === grupoNorm
          ),
          params.planoId
        )[0]
      : undefined;

    const excBlocoAtend = params.tipoAtendimento
      ? ordenarPorEspecificidadePlanoEVigencia(
          excecoesElegiveis.filter(
            e =>
              e.escopo === "tipo_atendimento" && e.tipoAtendimento === params.tipoAtendimento
          ),
          params.planoId
        )[0]
      : undefined;

    const excBloco = excBlocoGrupo ?? excBlocoAtend;
    if (excBloco) {
      if (excBloco.modoCalculo === "nao_coberto") {
        return {
          encontrado: true,
          coberto: false,
          valorFinal: 0,
          valorBase: arredondar2(base),
          percentualAjusteAplicado: 0,
          fatorHonorariosAplicado: 1,
          camadaVencedora: "excecao_item_nao_coberto",
          fonteDescricao: `Exceção em bloco #${excBloco.id} (${excBloco.escopo})`,
          detalheCalculo: excBloco.motivo || "Grupo/atendimento marcado como não coberto.",
        };
      }
      if (excBloco.modoCalculo === "percentual_ajuste") {
        const pctBloco = Number(excBloco.percentualAjuste ?? 0);
        pctTotal += pctBloco;
        fonteExtra = ` + Bloco ${excBloco.grupoEspecialidade || excBloco.tipoAtendimento} (${pctBloco >= 0 ? "+" : ""}${pctBloco}%)`;
      }
    }

    const finalVal = arredondar2(base * (1 + pctTotal / 100) * fatorHon);
    return {
      encontrado: true,
      coberto: true,
      valorFinal: finalVal,
      valorBase: arredondar2(base),
      percentualAjusteAplicado: pctTotal,
      fatorHonorariosAplicado: fatorHon,
      camadaVencedora: "edicao_tabela_vinculada",
      fonteDescricao: `Edição "${edicaoNome}" (Vínculo #${vinculo.id})${fonteExtra}${notaFator}`,
      detalheCalculo: `Base R$ ${base.toFixed(2)}${extras.length ? ` (${extras.join(" + ")})` : ""}, ajuste total ${pctTotal >= 0 ? "+" : ""}${pctTotal}%${notaFator}.`,
    };
  }

  return {
    encontrado: false,
    coberto: false,
    valorFinal: null,
    valorBase: null,
    percentualAjusteAplicado: 0,
    fatorHonorariosAplicado: 1,
    camadaVencedora: "nao_encontrado",
    fonteDescricao: "Nenhuma tabela ou exceção vigente encontrada",
    detalheCalculo: `Código ${codigoNorm} sem preço vigente em ${dataRef} para este convênio/estabelecimento.`,
  };
}

export interface RegraEfetivaConvenio {
  regraId: number;
  nome: string;
  descricao: string | null;
  codigoProcedimentoPrincipal: string;
  tipoVerificacao: RegraNegocio["tipoVerificacao"];
  acaoEfetiva: RegraNegocio["acaoInconsistencia"];
  prioridadeEfetiva: number;
  origem: "exclusiva_convenio" | "biblioteca_global" | "biblioteca_vinculada";
  ativoNoConvenio: "sim" | "nao";
  vinculoId: number | null;
  overrideObservacao: string | null;
}

/**
 * Mescla regras exclusivas do convênio + biblioteca global + vínculos/overrides de `convenio_regras_vinculo`.
 */
export function resolverRegrasEfetivas(
  regras: readonly RegraNegocio[],
  vinculos: readonly ConvenioRegraVinculo[],
  estabelecimentoId: number,
  convenioId: number
): RegraEfetivaConvenio[] {
  const mapaVinculos = new Map<number, ConvenioRegraVinculo>();
  for (const v of vinculos) {
    if (v.estabelecimentoId === estabelecimentoId && v.convenioId === convenioId) {
      mapaVinculos.set(v.regraNegocioId, v);
    }
  }

  const resultado: RegraEfetivaConvenio[] = [];
  for (const regra of regras) {
    if (regra.ativo !== "sim") continue;
    if (regra.estabelecimentoId !== null && regra.estabelecimentoId !== estabelecimentoId) {
      continue;
    }

    const vinculo = mapaVinculos.get(regra.id);
    const ehExclusiva = regra.convenioId === convenioId;
    const ehGlobal = regra.convenioId === null;

    if (!ehExclusiva && !ehGlobal && !vinculo) continue;

    const origem: RegraEfetivaConvenio["origem"] = ehExclusiva
      ? "exclusiva_convenio"
      : vinculo
        ? "biblioteca_vinculada"
        : "biblioteca_global";

    resultado.push({
      regraId: regra.id,
      nome: regra.nome,
      descricao: regra.descricao ?? null,
      codigoProcedimentoPrincipal: regra.codigoProcedimentoPrincipal,
      tipoVerificacao: regra.tipoVerificacao,
      acaoEfetiva: vinculo?.overrideAcao ?? regra.acaoInconsistencia,
      prioridadeEfetiva: vinculo?.overridePrioridade ?? regra.prioridade ?? 5,
      origem,
      ativoNoConvenio: vinculo ? vinculo.ativoNoConvenio : "sim",
      vinculoId: vinculo?.id ?? null,
      overrideObservacao: vinculo?.overrideObservacao ?? null,
    });
  }

  return resultado.sort((a, b) => a.prioridadeEfetiva - b.prioridadeEfetiva || a.regraId - b.regraId);
}

/**
 * Busca no banco a configuração efetiva (Camada 2 com fallback para Camada 1).
 */
export async function obterConfiguracaoEfetivaConvenioDb(
  db: BancoConvenioArquitetura,
  estabelecimentoId: number,
  convenioId: number
): Promise<ConfiguracaoEfetivaConvenio | null> {
  const [conv] = await db
    .select()
    .from(convenios)
    .where(eq(convenios.id, convenioId))
    .limit(1);
  if (!conv) return null;

  const [cfg] = await db
    .select()
    .from(convenioEstabelecimentoConfig)
    .where(
      and(
        eq(convenioEstabelecimentoConfig.estabelecimentoId, estabelecimentoId),
        eq(convenioEstabelecimentoConfig.convenioId, convenioId)
      )
    )
    .limit(1);

  return resolverConfiguracaoEfetiva(conv, estabelecimentoId, cfg ?? null);
}

/**
 * Executa a simulação completa da cascata de preço consultando banco com isolamento por estabelecimento.
 */
export async function simularPrecoCascataDb(
  db: BancoConvenioArquitetura,
  params: {
    estabelecimentoId: number;
    convenioId: number;
    planoId?: number | null;
    tipoAtendimento?: "internacao" | "ps" | "ambulatorial" | "sadt" | null;
    codigo: string;
    dataReferencia: string;
  }
): Promise<ResultadoCascataPreco> {
  const codigoNorm = params.codigo.trim();

  const [excecoes, itensLegados, vinculos] = await Promise.all([
    db
      .select()
      .from(convenioExcecoesPreco)
      .where(
        and(
          eq(convenioExcecoesPreco.estabelecimentoId, params.estabelecimentoId),
          eq(convenioExcecoesPreco.convenioId, params.convenioId),
          eq(convenioExcecoesPreco.ativo, "sim"),
          lte(convenioExcecoesPreco.vigenciaInicio, params.dataReferencia)
        )
      ),
    db
      .select({
        id: tabelasPreco.id,
        estabelecimentoId: tabelasPreco.estabelecimentoId,
        convenioId: tabelasPreco.convenioId,
        tipo: tabelasPreco.tipo,
        codigo: tabelasPreco.codigo,
        codigoAlternativo: tabelasPreco.codigoAlternativo,
        nome: tabelasPreco.nome,
        valor: tabelasPreco.valor,
        vigenciaInicio: tabelasPreco.vigenciaInicio,
        ativo: tabelasPreco.ativo,
      })
      .from(tabelasPreco)
      .where(
        and(
          eq(tabelasPreco.convenioId, params.convenioId),
          eq(tabelasPreco.ativo, "sim"),
          or(
            eq(tabelasPreco.estabelecimentoId, params.estabelecimentoId),
            isNull(tabelasPreco.estabelecimentoId)
          ),
          or(
            eq(tabelasPreco.codigo, codigoNorm),
            eq(tabelasPreco.codigoAlternativo, codigoNorm)
          )
        )
      ),
    db
      .select()
      .from(convenioTabelasVinculo)
      .where(
        and(
          eq(convenioTabelasVinculo.estabelecimentoId, params.estabelecimentoId),
          eq(convenioTabelasVinculo.convenioId, params.convenioId),
          eq(convenioTabelasVinculo.ativo, "sim"),
          lte(convenioTabelasVinculo.vigenciaInicio, params.dataReferencia)
        )
      ),
  ]);

  let candidatosEdicao: VinculoComItemEdicao[] = [];
  if (vinculos.length > 0) {
    const edicaoIds = Array.from(new Set(vinculos.map(v => v.edicaoTabelaId)));
    const [edicoesRows, itensEdicaoRows] = await Promise.all([
      db
        .select()
        .from(edicoesTabelaPreco)
        .where(
          and(
            inArray(edicoesTabelaPreco.id, edicaoIds),
            eq(edicoesTabelaPreco.ativo, "sim")
          )
        ),
      db
        .select()
        .from(edicoesTabelaPrecoItens)
        .where(
          and(
            inArray(edicoesTabelaPrecoItens.edicaoTabelaId, edicaoIds),
            eq(edicoesTabelaPrecoItens.ativo, "sim"),
            or(
              eq(edicoesTabelaPrecoItens.codigo, codigoNorm),
              eq(edicoesTabelaPrecoItens.codigoAlternativo, codigoNorm)
            )
          )
        ),
    ]);

    const mapaEdicoes = new Map(edicoesRows.map(e => [e.id, e]));
    for (const v of vinculos) {
      const ed = mapaEdicoes.get(v.edicaoTabelaId);
      if (!ed) continue;
      for (const item of itensEdicaoRows) {
        if (item.edicaoTabelaId === v.edicaoTabelaId) {
          candidatosEdicao.push({ vinculo: v, edicaoNome: ed.nome, item });
        }
      }
    }
  }

  let fatorHonorariosPlano = 1;
  if (params.planoId) {
    const [plano] = await db
      .select({ fatorHonorarios: convenioPlanos.fatorHonorarios })
      .from(convenioPlanos)
      .where(
        and(
          eq(convenioPlanos.id, params.planoId),
          eq(convenioPlanos.estabelecimentoId, params.estabelecimentoId),
          eq(convenioPlanos.convenioId, params.convenioId)
        )
      )
      .limit(1);
    if (plano?.fatorHonorarios) {
      fatorHonorariosPlano = Number(plano.fatorHonorarios) || 1;
    }
  }

  return selecionarPrecoCascataTasy({
    ...params,
    fatorHonorariosPlano,
    excecoes,
    itensLegados,
    candidatosEdicao,
  });
}

export async function listarRegrasEfetivasConvenioDb(
  db: BancoConvenioArquitetura,
  estabelecimentoId: number,
  convenioId: number
): Promise<RegraEfetivaConvenio[]> {
  const [regras, vinculos] = await Promise.all([
    db
      .select()
      .from(regrasNegocio)
      .where(
        and(
          eq(regrasNegocio.ativo, "sim"),
          or(
            eq(regrasNegocio.estabelecimentoId, estabelecimentoId),
            isNull(regrasNegocio.estabelecimentoId)
          )
        )
      )
      .orderBy(desc(regrasNegocio.id)),
    db
      .select()
      .from(convenioRegrasVinculo)
      .where(
        and(
          eq(convenioRegrasVinculo.estabelecimentoId, estabelecimentoId),
          eq(convenioRegrasVinculo.convenioId, convenioId)
        )
      ),
  ]);

  return resolverRegrasEfetivas(regras, vinculos, estabelecimentoId, convenioId);
}

export async function listarPlanosConvenioDb(
  db: BancoConvenioArquitetura,
  estabelecimentoId: number,
  convenioId: number
) {
  return db
    .select()
    .from(convenioPlanos)
    .where(
      and(
        eq(convenioPlanos.estabelecimentoId, estabelecimentoId),
        eq(convenioPlanos.convenioId, convenioId)
      )
    )
    .orderBy(convenioPlanos.nome);
}

export interface ItemSimulacaoConta {
  id: number;
  codigo: string;
  codigoTuss: string | null;
  codigoTabela: string | null;
  descricao: string;
  tipoItem: string;
  quantidade: number;
  valorUnitarioCobrado: number;
  valorTotalCobrado: number;
  valorUnitarioEsperado: number | null;
  valorTotalEsperado: number | null;
  diferencaTotal: number | null;
  status: "conforme" | "divergente" | "nao_coberto" | "nao_encontrado";
  camadaVencedora: string;
  detalheCalculo: string;
}

export interface ResultadoSimulacaoConta {
  numeroConta: string;
  dataReferencia: string;
  fatorHonorariosPlano: number;
  acomodacaoDetectada: "apartamento" | "enfermaria" | "uti" | "nao_identificada";
  planoAplicadoNome: string | null;
  resumo: {
    totalItens: number;
    itensConformes: number;
    itensDivergentes: number;
    itensNaoCobertos: number;
    itensSemTabela: number;
    itensCodigoInvalido: number;
    totalCobrado: number;
    totalEsperadoAuditado: number;
    diferencaTotalAuditada: number;
  };
  itens: ItemSimulacaoConta[];
}

/**
 * Audita ao vivo uma conta já existente em `contas_convenio_itens` contra:
 * 1) Cascata Tasy (Exceção → Tabela Fixa Própria → Edição Vinculada × Fator Apartamento 2x)
 * 2) Catálogo Brasíndice (PMC / Restrito PF + %) & Simpro (PF + Deflator) usando a regra do contrato.
 */
export async function simularContaExistenteDb(
  db: BancoConvenioArquitetura,
  params: {
    estabelecimentoId: number;
    convenioId: number;
    numeroConta: string;
    planoId?: number | null;
  }
): Promise<ResultadoSimulacaoConta> {
  const numConta = params.numeroConta.trim();
  const itensConta = await db
    .select({
      id: contasConvenioItens.id,
      tipoItem: contasConvenioItens.tipoItem,
      codigoItem: contasConvenioItens.codigoItem,
      codigoItemTuss: contasConvenioItens.codigoItemTuss,
      codigoTabela: contasConvenioItens.codigoTabela,
      descricaoItem: contasConvenioItens.descricaoItem,
      quantidade: contasConvenioItens.quantidade,
      valorUnitario: contasConvenioItens.valorUnitario,
      valorTotal: contasConvenioItens.valorTotal,
      dataExecucao: contasConvenioItens.dataExecucao,
    })
    .from(contasConvenioItens)
    .where(
      and(
        eq(contasConvenioItens.estabelecimentoId, params.estabelecimentoId),
        eq(contasConvenioItens.numeroConta, numConta)
      )
    )
    .limit(200);

  const hoje = new Date().toISOString().slice(0, 10);
  const primeiraData = itensConta.find(i => i.dataExecucao)?.dataExecucao;
  const dataRef = normalizarDataExecucao(primeiraData) ?? hoje;

  let fatorHonorariosPlano = 1;
  let planoAplicadoNome: string | null = null;
  let acomodacaoDetectada: "apartamento" | "enfermaria" | "uti" | "nao_identificada" = "nao_identificada";

  // Detecta acomodação automaticamente olhando as diárias/descrições da conta (ex.: DIARIA DE APARTAMENTO)
  for (const it of itensConta) {
    const desc = (it.descricaoItem ?? "").toUpperCase();
    const tipo = (it.tipoItem ?? "").toUpperCase();
    if (tipo.includes("DIARIA") || tipo.includes("DIÁRIA") || desc.includes("DIARIA") || desc.includes("DIÁRIA")) {
      if (desc.includes("APARTAMENTO") || desc.includes("APT") || desc.includes("PRIVATIV") || desc.includes("SUITE")) {
        acomodacaoDetectada = "apartamento";
        break;
      }
      if (desc.includes("UTI") || desc.includes("CTI")) {
        acomodacaoDetectada = "uti";
      } else if (desc.includes("ENFERMARIA") || desc.includes("COLETIV")) {
        acomodacaoDetectada = "enfermaria";
      }
    }
  }

  if (params.planoId) {
    const [plano] = await db
      .select({ nome: convenioPlanos.nome, fatorHonorarios: convenioPlanos.fatorHonorarios })
      .from(convenioPlanos)
      .where(
        and(
          eq(convenioPlanos.id, params.planoId),
          eq(convenioPlanos.estabelecimentoId, params.estabelecimentoId),
          eq(convenioPlanos.convenioId, params.convenioId)
        )
      )
      .limit(1);
    if (plano) {
      fatorHonorariosPlano = Number(plano.fatorHonorarios) || 1;
      planoAplicadoNome = plano.nome;
    }
  } else if (acomodacaoDetectada !== "nao_identificada") {
    const [planoAuto] = await db
      .select({ nome: convenioPlanos.nome, fatorHonorarios: convenioPlanos.fatorHonorarios })
      .from(convenioPlanos)
      .where(
        and(
          eq(convenioPlanos.estabelecimentoId, params.estabelecimentoId),
          eq(convenioPlanos.convenioId, params.convenioId),
          eq(convenioPlanos.acomodacaoPadrao, acomodacaoDetectada),
          eq(convenioPlanos.ativo, "sim")
        )
      )
      .limit(1);
    if (planoAuto) {
      fatorHonorariosPlano = Number(planoAuto.fatorHonorarios) || 1;
      planoAplicadoNome = `${planoAuto.nome} (auto)`;
    } else if (acomodacaoDetectada === "apartamento") {
      fatorHonorariosPlano = 2;
      planoAplicadoNome = "Apartamento detectado (padrão 2.00x)";
    }
  }

  if (itensConta.length === 0) {
    return {
      numeroConta: numConta,
      dataReferencia: dataRef,
      fatorHonorariosPlano,
      acomodacaoDetectada,
      planoAplicadoNome,
      resumo: {
        totalItens: 0,
        itensConformes: 0,
        itensDivergentes: 0,
        itensNaoCobertos: 0,
        itensSemTabela: 0,
        itensCodigoInvalido: 0,
        totalCobrado: 0,
        totalEsperadoAuditado: 0,
        diferencaTotalAuditada: 0,
      },
      itens: [],
    };
  }

  const codigosSet = new Set<string>();
  for (const it of itensConta) {
    if (it.codigoItem?.trim()) codigosSet.add(it.codigoItem.trim());
    if (it.codigoItemTuss?.trim()) codigosSet.add(it.codigoItemTuss.trim());
  }
  const codigos = Array.from(codigosSet);

  const [excecoes, itensLegados, vinculos, regrasContrato, catalogoRows] = await Promise.all([
    db
      .select()
      .from(convenioExcecoesPreco)
      .where(
        and(
          eq(convenioExcecoesPreco.estabelecimentoId, params.estabelecimentoId),
          eq(convenioExcecoesPreco.convenioId, params.convenioId),
          eq(convenioExcecoesPreco.ativo, "sim")
        )
      ),
    codigos.length
      ? db
          .select({
            id: tabelasPreco.id,
            estabelecimentoId: tabelasPreco.estabelecimentoId,
            convenioId: tabelasPreco.convenioId,
            tipo: tabelasPreco.tipo,
            codigo: tabelasPreco.codigo,
            codigoAlternativo: tabelasPreco.codigoAlternativo,
            nome: tabelasPreco.nome,
            valor: tabelasPreco.valor,
            vigenciaInicio: tabelasPreco.vigenciaInicio,
            ativo: tabelasPreco.ativo,
          })
          .from(tabelasPreco)
          .where(
            and(
              eq(tabelasPreco.convenioId, params.convenioId),
              eq(tabelasPreco.ativo, "sim"),
              or(
                eq(tabelasPreco.estabelecimentoId, params.estabelecimentoId),
                isNull(tabelasPreco.estabelecimentoId)
              ),
              or(
                inArray(tabelasPreco.codigo, codigos),
                inArray(tabelasPreco.codigoAlternativo, codigos)
              )
            )
          )
      : Promise.resolve([]),
    db
      .select()
      .from(convenioTabelasVinculo)
      .where(
        and(
          eq(convenioTabelasVinculo.estabelecimentoId, params.estabelecimentoId),
          eq(convenioTabelasVinculo.convenioId, params.convenioId),
          eq(convenioTabelasVinculo.ativo, "sim")
        )
      ),
    db
      .select()
      .from(contratoRegrasAuditoria)
      .where(
        and(
          eq(contratoRegrasAuditoria.estabelecimentoId, params.estabelecimentoId),
          eq(contratoRegrasAuditoria.convenioId, params.convenioId)
        )
      )
      .orderBy(desc(contratoRegrasAuditoria.updatedAt))
      .limit(1),
    codigos.length
      ? db
          .select()
          .from(catalogoBrasindiceSimpro)
          .where(
            and(
              eq(catalogoBrasindiceSimpro.ativo, "sim"),
              or(
                inArray(catalogoBrasindiceSimpro.codigo, codigos),
                inArray(catalogoBrasindiceSimpro.codigoTuss, codigos),
                inArray(catalogoBrasindiceSimpro.codigoEan, codigos)
              )
            )
          )
          .orderBy(desc(catalogoBrasindiceSimpro.vigenciaInicio), desc(catalogoBrasindiceSimpro.id))
      : Promise.resolve([]),
  ]);

  let candidatosEdicao: VinculoComItemEdicao[] = [];
  if (vinculos.length > 0 && codigos.length > 0) {
    const edicaoIds = Array.from(new Set(vinculos.map(v => v.edicaoTabelaId)));
    const [edicoesRows, itensEdicaoRows] = await Promise.all([
      db
        .select()
        .from(edicoesTabelaPreco)
        .where(and(inArray(edicoesTabelaPreco.id, edicaoIds), eq(edicoesTabelaPreco.ativo, "sim"))),
      db
        .select()
        .from(edicoesTabelaPrecoItens)
        .where(
          and(
            inArray(edicoesTabelaPrecoItens.edicaoTabelaId, edicaoIds),
            eq(edicoesTabelaPrecoItens.ativo, "sim"),
            or(
              inArray(edicoesTabelaPrecoItens.codigo, codigos),
              inArray(edicoesTabelaPrecoItens.codigoAlternativo, codigos)
            )
          )
        ),
    ]);
    const mapaEd = new Map(edicoesRows.map(e => [e.id, e]));
    for (const v of vinculos) {
      const ed = mapaEd.get(v.edicaoTabelaId);
      if (!ed) continue;
      for (const item of itensEdicaoRows) {
        if (item.edicaoTabelaId === v.edicaoTabelaId) {
          candidatosEdicao.push({ vinculo: v, edicaoNome: ed.nome, item });
        }
      }
    }
  }

  const regraMatMed = regrasContrato[0] ?? null;

  const itensResultado: ItemSimulacaoConta[] = [];
  let itensConformes = 0;
  let itensDivergentes = 0;
  let itensNaoCobertos = 0;
  let itensSemTabela = 0;
  let itensCodigoInvalido = 0;
  let totalCobrado = 0;
  let totalEsperadoAuditado = 0;
  let diferencaTotalAuditada = 0;

  for (const it of itensConta) {
    const cod = (it.codigoItemTuss || it.codigoItem || "").trim();
    const codAlt = (it.codigoItem || "").trim();
    const qtd = Number(it.quantidade ?? 1) || 1;
    const valUnitCobrado = Number(it.valorUnitario ?? 0) || 0;
    const valTotCobrado = Number(it.valorTotal ?? valUnitCobrado * qtd) || 0;
    totalCobrado += valTotCobrado;

    const dataItem = normalizarDataExecucao(it.dataExecucao) ?? dataRef;

    // 1) Tenta cascata Tasy (Exceção -> Tabela Fixa -> Edição Vinculada × Fator Apartamento 2x)
    let resCascata = selecionarPrecoCascataTasy({
      estabelecimentoId: params.estabelecimentoId,
      convenioId: params.convenioId,
      planoId: params.planoId,
      fatorHonorariosPlano,
      codigo: cod,
      dataReferencia: dataItem,
      excecoes,
      itensLegados,
      candidatosEdicao,
    });
    if (!resCascata.encontrado && codAlt && codAlt !== cod) {
      resCascata = selecionarPrecoCascataTasy({
        estabelecimentoId: params.estabelecimentoId,
        convenioId: params.convenioId,
        planoId: params.planoId,
        fatorHonorariosPlano,
        codigo: codAlt,
        dataReferencia: dataItem,
        excecoes,
        itensLegados,
        candidatosEdicao,
      });
    }

    let valorUnitEsperado: number | null = resCascata.valorFinal;
    let camadaVencedora: string = resCascata.camadaVencedora;
    let detalheCalculo = resCascata.detalheCalculo;
    let coberto = resCascata.coberto;

    // 2) Se não encontrou na cascata própria/edição, consulta Catálogo Brasíndice / Simpro com regra do contrato
    if (!resCascata.encontrado) {
      const candidatosCat = catalogoRows.filter(
        c =>
          c.codigo === cod ||
          c.codigoTuss === cod ||
          c.codigoEan === cod ||
          (codAlt && (c.codigo === codAlt || c.codigoTuss === codAlt || c.codigoEan === codAlt))
      );

      const tipoNorm = (it.tipoItem ?? "").toUpperCase();
      const tabNorm = (it.codigoTabela ?? "").trim();
      const ehMedicamento = tipoNorm.includes("MED") || tabNorm === "20";
      const ehMaterial = tipoNorm.includes("MAT") || tipoNorm.includes("OPME") || tabNorm === "19";

      // Prioriza Brasíndice para Medicamentos/Tabela 20 e Simpro para Materiais/Tabela 19
      // E respeita a vigência na data de execução do item (quinzena correta do Brasíndice/Simpro)
      const fontePreferida = ehMedicamento ? "brasindice" : ehMaterial ? "simpro" : null;
      const candidatosPorFonte =
        fontePreferida && candidatosCat.some(c => c.fonte === fontePreferida)
          ? candidatosCat.filter(c => c.fonte === fontePreferida)
          : candidatosCat;

      const vigentesNaData = candidatosPorFonte.filter(c => {
        const ini = normalizarDataExecucao(c.vigenciaInicio);
        const fim = c.vigenciaFim ? normalizarDataExecucao(c.vigenciaFim) : null;
        return Boolean(ini && ini <= dataItem && (!fim || fim >= dataItem));
      });

      const cat = vigentesNaData[0] ?? candidatosPorFonte[0];
      const vigenciaDivergente = Boolean(cat && vigentesNaData.length === 0);
      const usouFallbackFonte = Boolean(cat && fontePreferida && cat.fonte !== fontePreferida);

      if (cat) {
        const isBras = cat.fonte === "brasindice";
        const isRestrito = cat.restritoHospitalar === "sim";
        let basePreco: string = "pf";
        let pct = 0;

        if (isBras) {
          const brasBase = regraMatMed?.brasindiceBasePreco ?? regraMatMed?.matMedBasePreco ?? "pf";
          if (brasBase === "pmc" && isRestrito) {
            basePreco = regraMatMed?.brasindiceRestritoBasePreco ?? "pf";
            pct = Number(regraMatMed?.brasindiceRestritoMargemDeflator ?? regraMatMed?.brasindiceMargemDeflator ?? 0);
          } else {
            basePreco = brasBase;
            pct = Number(regraMatMed?.brasindiceMargemDeflator ?? 0);
          }
        } else {
          basePreco = regraMatMed?.simproBasePreco ?? regraMatMed?.matMedBasePreco ?? "pf";
          pct = Number(regraMatMed?.simproMargemDeflator ?? 0);
        }

        const unitPmc = parseValorTabelaPreco(cat.valorUnitarioPmc) ?? parseValorTabelaPreco(cat.valorPmc);
        const unitPf = parseValorTabelaPreco(cat.valorUnitarioPf) ?? parseValorTabelaPreco(cat.valorPf);
        const unitPmvg = parseValorTabelaPreco(cat.valorUnitarioPmvg) ?? parseValorTabelaPreco(cat.valorPmvg);

        let valorBaseCat: number | null = null;
        let baseUsadaLabel = basePreco.toUpperCase();
        if (basePreco === "pmc" && unitPmc !== null && unitPmc > 0) {
          valorBaseCat = unitPmc;
          baseUsadaLabel = "PMC";
        } else if (basePreco === "pmvg" && unitPmvg !== null && unitPmvg > 0) {
          valorBaseCat = unitPmvg;
          baseUsadaLabel = "PMVG";
        } else if (unitPf !== null && unitPf > 0) {
          valorBaseCat = unitPf;
          baseUsadaLabel = "PF";
        } else if (unitPmc !== null && unitPmc > 0) {
          valorBaseCat = unitPmc;
          baseUsadaLabel = "PMC";
        }

        if (valorBaseCat !== null) {
          valorUnitEsperado = arredondar2(valorBaseCat * (1 + pct / 100));
          coberto = true;
          camadaVencedora = isBras
            ? isRestrito
              ? "brasindice_restrito_pf"
              : `brasindice_${baseUsadaLabel.toLowerCase()}`
            : `simpro_${baseUsadaLabel.toLowerCase()}`;
          const vigIniCat = normalizarDataExecucao(cat.vigenciaInicio) ?? "";
          detalheCalculo = `${cat.fonte.toUpperCase()} Ed.${cat.edicao} (${cat.uf}) • ${baseUsadaLabel} R$ ${valorBaseCat.toFixed(2)} ${pct >= 0 ? `+${pct}%` : `${pct}%`}${isRestrito ? " [Restrito Hosp.]" : ""}${vigenciaDivergente ? ` [⚠ Vigência divergente: item ${dataItem} vs. Ed.${cat.edicao} (${vigIniCat})]` : ""}${usouFallbackFonte ? ` [Fallback: ausente no ${fontePreferida?.toUpperCase()}]` : ""}`;
        }
      }
    }

    let status: ItemSimulacaoConta["status"] = "nao_encontrado";
    let valorTotalEsperado: number | null = null;
    let diferencaTotal: number | null = null;

    if (valorUnitEsperado !== null) {
      if (!coberto) {
        status = "nao_coberto";
        valorTotalEsperado = 0;
        diferencaTotal = arredondar2(valTotCobrado);
        itensNaoCobertos++;
        diferencaTotalAuditada += diferencaTotal;
      } else {
        valorTotalEsperado = arredondar2(valorUnitEsperado * qtd);
        diferencaTotal = arredondar2(valTotCobrado - valorTotalEsperado);
        totalEsperadoAuditado += valorTotalEsperado;
        diferencaTotalAuditada += diferencaTotal;
        if (Math.abs(diferencaTotal) <= 0.05) {
          status = "conforme";
          itensConformes++;
        } else {
          status = "divergente";
          itensDivergentes++;
        }
      }
    } else {
      itensSemTabela++;
      const tipoNormMiss = (it.tipoItem ?? "").toUpperCase();
      const tabNormMiss = (it.codigoTabela ?? "").trim();
      if (tipoNormMiss.includes("MAT") || tipoNormMiss.includes("OPME") || tabNormMiss === "19") {
        camadaVencedora = "codigo_ausente_simpro";
        detalheCalculo = `⚠ Código ${cod || codAlt} não localizado na SIMPRO — verifique se está incorreto ou descontinuado (risco de glosa).`;
        itensCodigoInvalido++;
      } else if (tipoNormMiss.includes("MED") || tabNormMiss === "20") {
        camadaVencedora = "codigo_ausente_brasindice";
        detalheCalculo = `⚠ Código ${cod || codAlt} não localizado no BRASÍNDICE — verifique se está incorreto ou descontinuado (risco de glosa).`;
        itensCodigoInvalido++;
      } else {
        camadaVencedora = "sem_tabela_convenio";
        detalheCalculo = `Sem preço vigente na tabela do convênio em ${dataItem}.`;
      }
    }

    itensResultado.push({
      id: it.id,
      codigo: cod || codAlt || "—",
      codigoTuss: it.codigoItemTuss ?? null,
      codigoTabela: it.codigoTabela ?? null,
      descricao: (it.descricaoItem ?? "Sem descrição").slice(0, 140),
      tipoItem: it.tipoItem ?? "OUTROS",
      quantidade: qtd,
      valorUnitarioCobrado: arredondar2(valUnitCobrado),
      valorTotalCobrado: arredondar2(valTotCobrado),
      valorUnitarioEsperado: valorUnitEsperado,
      valorTotalEsperado,
      diferencaTotal,
      status,
      camadaVencedora,
      detalheCalculo,
    });
  }

  return {
    numeroConta: numConta,
    dataReferencia: dataRef,
    fatorHonorariosPlano,
    acomodacaoDetectada,
    planoAplicadoNome,
    resumo: {
      totalItens: itensResultado.length,
      itensConformes,
      itensDivergentes,
      itensNaoCobertos,
      itensSemTabela,
      itensCodigoInvalido,
      totalCobrado: arredondar2(totalCobrado),
      totalEsperadoAuditado: arredondar2(totalEsperadoAuditado),
      diferencaTotalAuditada: arredondar2(diferencaTotalAuditada),
    },
    itens: itensResultado,
  };
}

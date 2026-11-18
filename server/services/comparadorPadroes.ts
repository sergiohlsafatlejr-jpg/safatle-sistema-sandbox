import { assertConsumidorXmlAtivo } from "../xmlImportacaoLoteControle";
import { getDb } from "../db";
import { TRPCError } from "@trpc/server";
import { consultarTabelaPrecosAtivaPorConvenio, ehLinhaTabelaPrecoPorte, normalizarDataExecucao, parseValorTabelaPreco, dataReferenciaUnica, selecionarPrecosAplicaveis } from "../contratosPrecoAplicavel";
import { contasConvenioItens, contasConvenioResumo, padraoPrecoConvenio, padraoGlosaConvenio, padraoQuantidadeItem, padroesCobranca, logAnaliseComparacao, convenios, convenioMapeamento, vinculacaoCodigos } from "../../drizzle/schema";
import { eq, and, sql, or, inArray, isNull } from "drizzle-orm";
import { logger } from "../_core/logger";
import { ESTABELECIMENTO_CENTRAL_SAFATLE } from "../hospitalScope";
import type { ContaContextoMedicoResultado } from "../../shared/contaContextoMedico";
import {
  avaliarContextoMedicoInformativo,
  type ResultadoContextoMedicoNaComparacao,
} from "./comparadorContextoMedicoInformativo";
import { logErroValidacaoAmbulatorialSeguro } from "./esteiraErrorDiagnostico";

export const TOLERANCIA_PRECO_TABELA = 0.02;

export function normalizarCodigoPreco(codigo: string | null | undefined): string {
  if (!codigo) return "";
  const limpo = String(codigo).trim().toUpperCase().replace(/[.\-\s/]/g, "");
  if (!limpo) return "";
  return limpo.replace(/^0+/, "") || "0";
}

function mapearTipoItemParaTabelaPreco(
  tipoItem: string | null | undefined,
): "diarias" | "mat_med" | "taxas" | "procedimentos" | null {
  if (!tipoItem) return null;
  const t = tipoItem.trim().toUpperCase();
  if (t.includes("DIAR") || t === "D") return "diarias";
  if (t.includes("TAX") || t === "T") return "taxas";
  if (t.includes("MAT") || t.includes("MED") || t === "M") return "mat_med";
  if (
    t.includes("PROC") ||
    t === "P" ||
    t === "C" ||
    t === "O" ||
    t === "01" ||
    t === "SADT" ||
    t === "EXAME"
  ) {
    return "procedimentos";
  }
  return null;
}

export interface ItemTabelaPrecoIndexado {
  id: number;
  convenioId: number;
  estabelecimentoId: number | null;
  tipo: "diarias" | "mat_med" | "taxas" | "procedimentos";
  procedimentoFonte: string | null;
  codigo: string;
  nome: string;
  valor: number;
  vigenciaInicio: Date;
  ativo: "sim" | "nao";
  porte: string | null;
}

/** Resolução estrita: ID canônico elegível ou nome exato normalizado unívoco. */
export async function resolverConvenioIdParaConta(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  estabelecimentoId: number,
  nomeConvenio: string | null | undefined,
  codigoConvenio?: string | null,
  convenioIdCanonico?: number | null,
): Promise<number | null> {
  const normalizarNome = (nome: string) => nome.normalize("NFKC").trim().toUpperCase().replace(/\s+/g, " ");
  const nome = normalizarNome(nomeConvenio ?? "");
  // Códigos externos não são IDs canônicos nem autorizam aproximação por nome.
  void codigoConvenio;
  try {
    const listaConvenios = await db.select({
      id: convenios.id, nome: convenios.nome, estabelecimentoId: convenios.estabelecimentoId, ativo: convenios.ativo,
    }).from(convenios).where(and(
      eq(convenios.ativo, "sim"),
      or(eq(convenios.estabelecimentoId, estabelecimentoId), isNull(convenios.estabelecimentoId)),
    ));
    if (!Array.isArray(listaConvenios)) throw new Error("resultado_indisponivel");
    const elegiveis = listaConvenios.filter(conv =>
      conv.ativo === "sim" && Number.isSafeInteger(conv.id) && conv.id > 0 &&
      (conv.estabelecimentoId === estabelecimentoId || conv.estabelecimentoId === null),
    );
    if (convenioIdCanonico != null) {
      if (!Number.isSafeInteger(convenioIdCanonico) || convenioIdCanonico <= 0) return null;
      return elegiveis.some(conv => conv.id === convenioIdCanonico) ? convenioIdCanonico : null;
    }
    if (!nome) return null;
    const mapeamentos = await db.select({
      convenioId: convenioMapeamento.convenioId, nomeOrigem: convenioMapeamento.nomeOrigem,
    }).from(convenioMapeamento).where(and(
      eq(convenioMapeamento.estabelecimentoId, estabelecimentoId), eq(convenioMapeamento.ativo, "sim"),
    ));
    if (!Array.isArray(mapeamentos)) throw new Error("resultado_indisponivel");
    const idsElegiveis = new Set(elegiveis.map(conv => conv.id));
    const candidatos = new Set(elegiveis.filter(conv =>
      typeof conv.nome === "string" && normalizarNome(conv.nome) === nome,
    ).map(conv => conv.id));
    for (const m of mapeamentos) {
      if (typeof m.nomeOrigem === "string" && normalizarNome(m.nomeOrigem) === nome) {
        // Um de-para inválido não pode ocultar uma identidade conflitante.
        if (!idsElegiveis.has(m.convenioId)) return null;
        candidatos.add(m.convenioId);
      }
    }
    return candidatos.size === 1 ? [...candidatos][0] : null;
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível validar o convênio da conta." });
  }
}

async function carregarMapaTabelaPrecos({
  db,
  convenioId,
  estabelecimentoId,
}: {
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  convenioId: number | null;
  estabelecimentoId: number;
}): Promise<{
  buscarItem: (opcoes: {
    codigoItemTuss?: string | null;
    codigoItem?: string | null;
    tipoItem?: string | null;
    dataExecucao?: unknown;
  }) => { itemTabela: ItemTabelaPrecoIndexado; origemCodigo: "TUSS" | "INTERNO" | "VINCULO" } | null;
  totalItensTabela: number;
}> {
  const vazio = {
    buscarItem: () => null,
    totalItensTabela: 0,
  };
  if (!convenioId || convenioId <= 0) return vazio;

  const rows = await consultarTabelaPrecosAtivaPorConvenio(db, {
    convenioId,
    estabelecimentoId,
  });

  const tiposValidos = new Set(["diarias", "mat_med", "taxas", "procedimentos"]);
  const itensValidos: ItemTabelaPrecoIndexado[] = [];

  for (const r of rows) {
    if (!r || typeof r.codigo !== "string" || !tiposValidos.has(r.tipo) || ehLinhaTabelaPrecoPorte(r)) {
      continue;
    }
    const valorNum = parseValorTabelaPreco(r.valor);
    if (valorNum === null) continue;
    const inicioIso = normalizarDataExecucao(r.vigenciaInicio);

    itensValidos.push({
      id: Number(r.id || 0),
      convenioId: Number(r.convenioId),
      estabelecimentoId: r.estabelecimentoId != null ? Number(r.estabelecimentoId) : null,
      tipo: r.tipo,
      procedimentoFonte: r.procedimentoFonte ?? null,
      codigo: r.codigo.trim(),
      nome: typeof r.nome === "string" ? r.nome : "",
      valor: valorNum,
      vigenciaInicio: inicioIso ? new Date(`${inicioIso}T00:00:00.000Z`) : new Date(NaN),
      ativo: r.ativo,
      porte: r.porte ?? null,
    });
  }

  if (itensValidos.length === 0) return vazio;

  const mapaExato = new Map<string, ItemTabelaPrecoIndexado[]>();
  const mapaNormalizado = new Map<string, ItemTabelaPrecoIndexado[]>();

  for (const item of itensValidos) {
    const chaveExata = item.codigo.toUpperCase();
    if (!mapaExato.has(chaveExata)) mapaExato.set(chaveExata, []);
    mapaExato.get(chaveExata)!.push(item);

    const chaveNorm = normalizarCodigoPreco(item.codigo);
    if (chaveNorm) {
      if (!mapaNormalizado.has(chaveNorm)) mapaNormalizado.set(chaveNorm, []);
      mapaNormalizado.get(chaveNorm)!.push(item);
    }
  }

  const mapaVinculoHospitalParaConvenio = new Map<string, string>();
  {
    const vinculos = await db
      .select({
        codigoHospital: vinculacaoCodigos.codigoHospital,
        codigoConvenio: vinculacaoCodigos.codigoConvenio,
        convenioId: vinculacaoCodigos.convenioId,
      })
      .from(vinculacaoCodigos)
      .where(
        and(
          eq(vinculacaoCodigos.estabelecimentoId, estabelecimentoId),
          eq(vinculacaoCodigos.ativo, "sim"),
          or(eq(vinculacaoCodigos.convenioId, convenioId), isNull(vinculacaoCodigos.convenioId)),
        ),
      );
    if (!Array.isArray(vinculos)) throw new Error("vinculos_indisponiveis");
    if (Array.isArray(vinculos)) {
      for (const v of vinculos) {
        if (!v || typeof v.codigoHospital !== "string" || typeof v.codigoConvenio !== "string") continue;
        const chHosp = v.codigoHospital.trim().toUpperCase();
        const chConv = v.codigoConvenio.trim();
        if (chHosp && chConv) {
          if (!mapaVinculoHospitalParaConvenio.has(chHosp) || v.convenioId === convenioId) {
            mapaVinculoHospitalParaConvenio.set(chHosp, chConv);
          }
          const chHospNorm = normalizarCodigoPreco(chHosp);
          if (chHospNorm && (!mapaVinculoHospitalParaConvenio.has(chHospNorm) || v.convenioId === convenioId)) {
            mapaVinculoHospitalParaConvenio.set(chHospNorm, chConv);
          }
        }
      }
    }
  }

  const selecionarCandidatoPorTipo = (
    candidatos: ItemTabelaPrecoIndexado[] | undefined,
    tipoAlvo: "diarias" | "mat_med" | "taxas" | "procedimentos" | null,
    dataExecucao: unknown,
  ): ItemTabelaPrecoIndexado | null => {
    const dataReferencia = normalizarDataExecucao(dataExecucao);
    if (!candidatos?.length || !dataReferencia) return null;
    const doMesmoTipo = tipoAlvo ? candidatos.filter(c => c.tipo === tipoAlvo) : [];
    const precos = doMesmoTipo.length ? doMesmoTipo : candidatos;
    const selecionado = selecionarPrecosAplicaveis(precos.map(preco => ({ ...preco, valor: String(preco.valor) })), {
      estabelecimentoId, convenioId: convenioId!, dataReferencia, codigos: precos.map(c => c.codigo),
    })[0];
    return selecionado ? precos.find(preco => preco.id === selecionado.id) ?? null : null;
  };

  const buscarPorCodigoUnico = (
    cod: string | null | undefined,
    tipoAlvo: "diarias" | "mat_med" | "taxas" | "procedimentos" | null,
    dataExecucao: unknown,
  ): ItemTabelaPrecoIndexado | null => {
    const limpo = cod?.trim();
    if (!limpo) return null;
    const exato = selecionarCandidatoPorTipo(mapaExato.get(limpo.toUpperCase()), tipoAlvo, dataExecucao);
    if (exato) return exato;
    const norm = normalizarCodigoPreco(limpo);
    if (!norm) return null;
    return selecionarCandidatoPorTipo(mapaNormalizado.get(norm), tipoAlvo, dataExecucao);
  };

  return {
    totalItensTabela: itensValidos.length,
    buscarItem: ({ codigoItemTuss, codigoItem, tipoItem, dataExecucao }) => {
      const tipoAlvo = mapearTipoItemParaTabelaPreco(tipoItem);

      // Prioridade 1: Código TUSS
      const matchTuss = buscarPorCodigoUnico(codigoItemTuss, tipoAlvo, dataExecucao);
      if (matchTuss) {
        return { itemTabela: matchTuss, origemCodigo: "TUSS" };
      }

      // Prioridade 2: Código interno do item
      const matchInterno = buscarPorCodigoUnico(codigoItem, tipoAlvo, dataExecucao);
      if (matchInterno) {
        return { itemTabela: matchInterno, origemCodigo: "INTERNO" };
      }

      // Prioridade 3: De-Para (vinculação de códigos hospital -> convênio)
      for (const codOrig of [codigoItem, codigoItemTuss]) {
        if (!codOrig) continue;
        const codVinculado =
          mapaVinculoHospitalParaConvenio.get(codOrig.trim().toUpperCase()) ||
          mapaVinculoHospitalParaConvenio.get(normalizarCodigoPreco(codOrig));
        if (codVinculado) {
          const matchVinculo = buscarPorCodigoUnico(codVinculado, tipoAlvo, dataExecucao);
          if (matchVinculo) {
            return { itemTabela: matchVinculo, origemCodigo: "VINCULO" };
          }
        }
      }

      return null;
    },
  };
}

/**
 * Motor de Comparação de Padrões de Cobrança (com suporte a Gabarito e Setor)
 * 
 * Compara os itens de uma conta contra os padrões ATIVOS e GABARITOS:
 * 1. Preço: valor unitário/total vs média ± 2 desvios
 * 2. Quantidade: qtd vs média ± 2 desvios
 * 3. Glosa: risco de glosa baseado no histórico
 * 4. Composição: itens faltantes ou extras vs kit padrão (gabarito tem prioridade)
 * 
 * NOVO: Padrões agora consideram o setor de atendimento.
 * Hierarquia de match: setor específico > setor NULL (genérico)
 * Um paciente pode ter itens em múltiplos setores na mesma conta.
 */

export interface Divergencia {
  tipo: "PRECO" | "QUANTIDADE" | "GLOSA_RISCO" | "ITEM_FALTANTE" | "ITEM_EXTRA" | "COMPOSICAO";
  severidade: "info" | "aviso" | "alerta" | "critico";
  mensagem: string;
  campo?: string;
  valorEsperado?: string;
  valorEncontrado?: string;
  valorCobrado?: number | string;
  diferenca?: number | string;
  padraoId?: number;
  codigoItem?: string;
  descricaoItem?: string;
  isGabarito?: boolean;
  setor?: string;
  detalhes?: Record<string, any>;
}

export interface DetalhesScoreRisco {
  score: number;
  composicao: number;
  preco: number;
  quantidade: number;
  glosa: number;
  detalhes: string[];
}

export interface PadraoUsadoDetalhe {
  padraoId: number;
  padraoNome: string;
  isGabarito: boolean;
  convenioNome?: string;
  setor?: string;
  scoreMatch: number;
  motivoSelecao: string;
}

export interface ResultadoComparacao {
  numeroConta: string;
  totalItensAnalisados: number;
  totalDivergencias: number;
  totalAlertas: number;
  totalCriticos: number;
  divergencias: Divergencia[];
  resumoPorTipo: Record<string, number>;
  statusGeral: "conforme" | "divergente" | "incompleta";
  /** Estado sanitizado da evidência médica; jamais inclui XML, valores ou profissionais. */
  contextoMedico: ResultadoContextoMedicoNaComparacao;
  gabaritosUsados: number;
  padroesUsados: number;
  setoresAnalisados: string[];
  scoreRisco: DetalhesScoreRisco;
  padroesDetalhados: PadraoUsadoDetalhe[];
}

/**
 * Forma mínima exigida pelo motor. A origem permanece externa: essa interface
 * permite analisar a publicação Warleine sem copiar itens para a fonte XML.
 */
export interface EscopoContextoMedicoParaComparacao {
  estabelecimentoId: number;
  convenioId: number;
  numeroConta: string;
  arquivoHospitalId: number;
  numeroLote?: string;
  competencia?: string;
}

function filtrosItensSnapshot(scope: EscopoContextoMedicoParaComparacao) {
  return [
    eq(contasConvenioItens.origem, "XML"),
    eq(contasConvenioItens.arquivoId, scope.arquivoHospitalId),
    eq(contasConvenioItens.convenioId, scope.convenioId),
    scope.numeroLote == null ? isNull(contasConvenioItens.numeroLote) : eq(contasConvenioItens.numeroLote, scope.numeroLote),
    scope.competencia == null ? isNull(contasConvenioItens.competencia) : eq(contasConvenioItens.competencia, scope.competencia),
  ];
}

function filtrosResumoSnapshot(scope: EscopoContextoMedicoParaComparacao) {
  return [
    eq(contasConvenioResumo.origem, "XML"),
    eq(contasConvenioResumo.arquivoHospitalId, scope.arquivoHospitalId),
    eq(contasConvenioResumo.convenioId, scope.convenioId),
    scope.numeroLote == null ? isNull(contasConvenioResumo.numeroLote) : eq(contasConvenioResumo.numeroLote, scope.numeroLote),
    scope.competencia == null ? isNull(contasConvenioResumo.competencia) : eq(contasConvenioResumo.competencia, scope.competencia),
  ];
}

export interface ItemParaComparacao {
  codigoItem?: string | null;
  descricaoItem?: string | null;
  tipoItem?: string | null;
  quantidade?: string | number | null;
  valorUnitario?: string | number | null;
  valorTotal?: string | number | null;
  setor?: string | null;
  codigoProcedimento?: string | null;
  codigoItemTuss?: string | null;
  convenioId?: number | null;
  dataExecucao?: Date | string | null;
  [campo: string]: unknown;
}

/**
 * Seleciona o melhor padrão de composição considerando setor.
 * Prioridade: gabarito com setor > gabarito sem setor > padrão com setor > padrão sem setor
 */
function selecionarMelhorPadrao(
  padroes: Array<{ id: number; codigoProcedimentoPrincipal: string; setor: string | null; isGabarito: number; [key: string]: any }>,
  codigoProc: string,
  setorItem: string | null
): typeof padroes[0] | null {
  const candidatos = padroes.filter(p => p.codigoProcedimentoPrincipal === codigoProc);
  if (candidatos.length === 0) return null;

  // Ordenar por prioridade: gabarito+setor > gabarito+genérico > padrão+setor > padrão+genérico
  const scored = candidatos.map(p => {
    let score = 0;
    if (p.isGabarito === 1) score += 100;
    if (p.setor && setorItem && p.setor.trim().toUpperCase() === setorItem.trim().toUpperCase()) score += 50;
    else if (!p.setor) score += 10; // genérico é melhor que setor errado
    else score -= 50; // setor diferente = penalidade
    return { padrao: p, score };
  });

  scored.sort((a, b) => b.score - a.score);
  
  // Só retornar se o score é positivo (não retornar padrão de setor errado)
  if (scored[0].score >= 0) return scored[0].padrao;
  return null;
}

/**
 * Compara todos os itens de uma conta contra os padrões de cobrança
 * Prioriza gabaritos (isGabarito=1) sobre padrões aprendidos
 * Filtra apenas padrões com status "ativo"
 * NOVO: Considera o setor de atendimento dos itens
 */
export async function compararContaComPadroes(
  numeroConta: string,
  estabelecimentoId: number,
  opcoes?: {
    escopoContextoMedico?: EscopoContextoMedicoParaComparacao;
    contextoMedico?: ContaContextoMedicoResultado;
    /** Conexão interna da transação; não é parâmetro de API. */
    banco?: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  },
): Promise<ResultadoComparacao> {
  const db = opcoes?.banco ?? await getDb();
  if (!db) throw new Error("Database não disponível");

  if (!Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0 || estabelecimentoId === ESTABELECIMENTO_CENTRAL_SAFATLE) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A comparação exige o hospital de origem concreto da conta." });
  }
  if (opcoes?.escopoContextoMedico && (
    opcoes.escopoContextoMedico.estabelecimentoId !== estabelecimentoId ||
    opcoes.escopoContextoMedico.numeroConta !== numeroConta
  )) {
    throw new Error("O contexto médico deve pertencer ao mesmo hospital e conta.");
  }

  // A conta sempre é lida no hospital de origem. Nunca use o identificador
  // central para procurar uma guia que possa existir em mais de um hospital.
  const conditions = [
    eq(contasConvenioItens.numeroConta, numeroConta),
    eq(contasConvenioItens.estabelecimentoId, estabelecimentoId),
  ];
  if (opcoes?.escopoContextoMedico) {
    // Nunca usa fontes médicas para outra versão do XML hospitalar.
    conditions.push(...filtrosItensSnapshot(opcoes.escopoContextoMedico));
  }
  const itens = await db
    .select()
    .from(contasConvenioItens)
    .where(and(...conditions));

  return compararItensComPadroes({
    numeroConta,
    estabelecimentoId,
    convenio: itens[0]?.convenio ?? null,
    itens: itens as unknown as ItemParaComparacao[],
    contextoMedico: opcoes?.contextoMedico,
    banco: db,
  });
}

/**
 * Executa a mesma regra de preço, quantidade, glosa e composição sobre uma
 * coleção já autorizada de itens. O chamador deve preservar a fonte e a
 * versão do snapshot ao persistir o resultado.
 */
export async function compararItensComPadroes(
  params: Parameters<typeof compararItensComPadroesInterno>[0],
): Promise<ResultadoComparacao> {
  try {
    return await compararItensComPadroesInterno(params);
  } catch (erro) {
    if (erro instanceof TRPCError && erro.code === "PRECONDITION_FAILED") throw erro;
    logErroValidacaoAmbulatorialSeguro("comparar_itens_padroes", erro, { hospitalEstabId: params.estabelecimentoId });
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a comparação da conta." });
  }
}

async function compararItensComPadroesInterno({
  numeroConta,
  estabelecimentoId,
  convenio,
  itens,
  contextoMedico,
  banco,
}: {
  numeroConta: string;
  estabelecimentoId: number;
  convenio: string | null | undefined;
  itens: ItemParaComparacao[];
  contextoMedico?: ContaContextoMedicoResultado;
  banco?: NonNullable<Awaited<ReturnType<typeof getDb>>>;
}): Promise<ResultadoComparacao> {
  const db = banco ?? await getDb();
  if (!db) throw new Error("Database não disponível");
  if (!Number.isSafeInteger(estabelecimentoId) || estabelecimentoId <= 0 || estabelecimentoId === ESTABELECIMENTO_CENTRAL_SAFATLE) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A comparação exige o hospital de origem concreto da conta." });
  }
  const contextoMedicoComparacao = avaliarContextoMedicoInformativo(contextoMedico);

  if (itens.length === 0) {
    return {
      numeroConta,
      totalItensAnalisados: 0,
      totalDivergencias: 0,
      totalAlertas: 0,
      totalCriticos: 0,
      divergencias: [],
      resumoPorTipo: {},
      statusGeral: "incompleta",
      contextoMedico: contextoMedicoComparacao,
      gabaritosUsados: 0,
      padroesUsados: 0,
      setoresAnalisados: [],
      scoreRisco: { score: 0, composicao: 0, preco: 0, quantidade: 0, glosa: 0, detalhes: [] },
      padroesDetalhados: [],
    };
  }

  // 2. Identificar o convênio e setores da conta
  let convenioNormalizado = convenio?.trim() || null;
  const setoresNaConta = [...new Set(itens.map(i => typeof i.setor === "string" ? i.setor : null).filter(Boolean))] as string[];
  
  const idsItens = [...new Set(itens.filter(i => i.convenioId != null).map(i => Number(i.convenioId)))];
  if (idsItens.length > 1 || idsItens.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Convênio da conta não identificado de forma unívoca." });
  }
  if (!convenioNormalizado && idsItens.length === 0) {
    logger.warn({ message: "Conta sem convênio identificado" });
    return {
      numeroConta,
      totalItensAnalisados: itens.length,
      totalDivergencias: 1,
      totalAlertas: 0,
      totalCriticos: 0,
      divergencias: [{
        tipo: "COMPOSICAO",
        severidade: "aviso",
        mensagem: "Convênio não identificado na conta. Não é possível comparar com padrões.",
      }],
      resumoPorTipo: { COMPOSICAO: 1 },
      statusGeral: "incompleta",
      contextoMedico: contextoMedicoComparacao,
      gabaritosUsados: 0,
      padroesUsados: 0,
      setoresAnalisados: setoresNaConta,
      scoreRisco: { score: 0, composicao: 0, preco: 0, quantidade: 0, glosa: 0, detalhes: [] },
      padroesDetalhados: [],
    };
  }

  const convenioIdEfetivo = await resolverConvenioIdParaConta(db, estabelecimentoId, convenioNormalizado, undefined, idsItens[0]);
  if (!convenioIdEfetivo) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Convênio da conta não identificado de forma unívoca." });
  }
  // O nome também pertence à identidade canônica: aliases ou nomes fornecidos
  // com um ID não podem selecionar dados aprendidos de outra operadora.
  const convenioCanonico = await db.select({ nome: convenios.nome }).from(convenios).where(and(
    eq(convenios.id, convenioIdEfetivo), eq(convenios.ativo, "sim"),
    or(eq(convenios.estabelecimentoId, estabelecimentoId), isNull(convenios.estabelecimentoId)),
  ));
  if (!Array.isArray(convenioCanonico) || !convenioCanonico[0]?.nome?.trim()) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Convênio da conta não identificado de forma unívoca." });
  }
  convenioNormalizado = convenioCanonico[0].nome.trim();
  const divergencias: Divergencia[] = [];
  // A central fornece somente templates. Dados aprendidos de outro hospital
  // nunca são elegíveis para a comparação desta conta.
  const estabIdsPadrao = [estabelecimentoId, ESTABELECIMENTO_CENTRAL_SAFATLE];

  // 3. Buscar padrões de preço para este convênio (com suporte a setor e unificação Safatle)
  const padroesPreco = await db
    .select()
    .from(padraoPrecoConvenio)
    .where(and(
      inArray(padraoPrecoConvenio.estabelecimentoId, estabIdsPadrao),
      eq(padraoPrecoConvenio.convenio, convenioNormalizado),
    ));

  // Indexar padrões de preço por código para match com setor
  const mapPrecoPorCodigo = new Map<string, typeof padroesPreco>();
  for (const p of padroesPreco) {
    if (!p.codigoItem) continue;
    if (!mapPrecoPorCodigo.has(p.codigoItem)) mapPrecoPorCodigo.set(p.codigoItem, []);
    mapPrecoPorCodigo.get(p.codigoItem)!.push(p);
  }

  // 4. Buscar padrões de quantidade (agora com setor e unificação Safatle)
  const padroesQtd = await db
    .select()
    .from(padraoQuantidadeItem)
    .where(inArray(padraoQuantidadeItem.estabelecimentoId, estabIdsPadrao));

  const padroesQtdFiltrados = padroesQtd.filter(p => 
    p.convenio === convenioNormalizado || !p.convenio
  );
  
  // Indexar padrões de quantidade por código+setor para match mais preciso
  const mapQtdPorCodigo = new Map<string, typeof padroesQtdFiltrados>();
  for (const p of padroesQtdFiltrados) {
    if (!p.codigoItem) continue;
    if (!mapQtdPorCodigo.has(p.codigoItem)) mapQtdPorCodigo.set(p.codigoItem, []);
    mapQtdPorCodigo.get(p.codigoItem)!.push(p);
  }

  // 5. Buscar padrões de glosa
  const padroesGlosa = await db
    .select()
    .from(padraoGlosaConvenio)
    .where(and(
      inArray(padraoGlosaConvenio.estabelecimentoId, estabIdsPadrao),
      eq(padraoGlosaConvenio.convenio, convenioNormalizado),
    ));

  const mapGlosa = new Map(padroesGlosa.map(p => [p.codigoItem, p]));

  // 6. Buscar padrões de composição - APENAS ATIVOS (inclui gabaritos do hospital + Safatle)
  const padroesComposicao = await db
    .select()
    .from(padroesCobranca)
    .where(and(
      inArray(padroesCobranca.estabelecimentoId, estabIdsPadrao),
      eq(padroesCobranca.status, "ativo"),
    ));

  // Buscar mapa de convênios (id -> nome) para match por nome quando convenioId da conta é null
  const convenioIdsUnicos = [...new Set(padroesComposicao.map(p => p.convenioId).filter(Boolean))] as number[];
  const mapaConvenioNomes = new Map<number, string>();
  if (convenioIdsUnicos.length > 0) {
    try {
      const convRows = await db
        .select({ id: convenios.id, nome: convenios.nome })
        .from(convenios)
        .where(inArray(convenios.id, convenioIdsUnicos));
      for (const c of convRows) {
        mapaConvenioNomes.set(c.id, c.nome.trim().toUpperCase());
      }
    } catch(e) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a comparação da conta." });
    }
  }

  // A identidade já foi validada; gabaritos genéricos permanecem elegíveis,
  // mas um gabarito explícito de outro convênio nunca pode ser escolhido.
  const convenioIdConta = convenioIdEfetivo;
  const padroesCompFiltrados = padroesComposicao.filter(p =>
    !p.convenioId || p.convenioId === convenioIdConta,
  );

  let gabaritosUsados = 0;
  let padroesUsados = 0;
  const padroesDetalhados: PadraoUsadoDetalhe[] = [];

  // Preços contratados são selecionados pela data de cada item.
  const mapaTabelaPrecos = await carregarMapaTabelaPrecos({
    db,
    convenioId: convenioIdEfetivo,
    estabelecimentoId,
  });
  let itensAvaliadosTabelaPreco = 0;

  // 7. Analisar cada item
  for (const item of itens) {
    const codigoInterno = item.codigoItem ? String(item.codigoItem).trim() : "";
    const codigoTuss = (item as any).codigoItemTuss
      ? String((item as any).codigoItemTuss).trim()
      : item.codigoProcedimento
        ? String(item.codigoProcedimento).trim()
        : "";
    const codigo = codigoInterno || codigoTuss;
    if (!codigo) continue;

    const quantidade = parseFloat(String(item.quantidade ?? "0"));
    const qtdEfetiva = quantidade > 0 ? quantidade : 1;
    const valorTotal = parseFloat(String(item.valorTotal ?? "0"));
    const valorUnitarioRaw = parseFloat(String(item.valorUnitario ?? "0"));
    const valorUnitario =
      valorUnitarioRaw > 0
        ? valorUnitarioRaw
        : valorTotal > 0
          ? valorTotal / qtdEfetiva
          : 0;
    const setorItem = (item as any).setor || null;

    // 7a. Comparação de PREÇO:
    // Prioridade 1: Tabela de Preços Contratada (tabelasPreco) — busca por TUSS primeiro, fallback para código interno
    // Prioridade 2: Padrão estatístico aprendido (padraoPrecoConvenio) apenas quando o item não existir na tabela
    const matchTabela = mapaTabelaPrecos.buscarItem({
      codigoItemTuss: codigoTuss || null,
      codigoItem: codigoInterno || null,
      tipoItem: item.tipoItem,
      dataExecucao: item.dataExecucao,
    });

    if (matchTabela) {
      itensAvaliadosTabelaPreco++;
      const { itemTabela, origemCodigo } = matchTabela;
      const valorTabela = Number(itemTabela.valor);

      if (Number.isFinite(valorTabela) && valorTabela >= 0 && valorUnitario > 0) {
        const diffUnitario = Number((valorUnitario - valorTabela).toFixed(4));
        const absDiffUnitario = Math.abs(diffUnitario);

        if (valorTabela === 0 || absDiffUnitario > TOLERANCIA_PRECO_TABELA + 1e-6) {
          const valorTotalCobrado = valorTotal > 0 ? valorTotal : valorUnitario * qtdEfetiva;
          const valorTotalEsperado = valorTabela * qtdEfetiva;
          const diffTotal = Number((valorTotalCobrado - valorTotalEsperado).toFixed(2));
          const origemLabel =
            origemCodigo === "TUSS"
              ? `TUSS ${itemTabela.codigo}`
              : origemCodigo === "VINCULO"
                ? `De-Para ${itemTabela.codigo}`
                : `Cód. ${itemTabela.codigo}`;

          if (diffUnitario > 0 || valorTabela === 0) {
            // Zero vigente é preço válido; cobrança positiva diverge sem divisão por zero.
            const comparacaoAcima = valorTabela === 0
              ? "é uma cobrança positiva diante de preço contratado zero"
              : `está ${((diffUnitario / valorTabela) * 100).toFixed(1)}% acima da Tabela de Preços`;
            const severidade =
              valorTabela === 0 || diffUnitario / valorTabela > 0.2 || Math.abs(diffTotal) >= 100
                ? "critico"
                : "alerta";

            divergencias.push({
              tipo: "PRECO",
              severidade,
              mensagem: `Valor unitário cobrado (R$ ${valorUnitario.toFixed(2)}) ${comparacaoAcima} (R$ ${valorTabela.toFixed(2)} | Dif. unit.: +R$ ${diffUnitario.toFixed(2)} | Dif. total: +R$ ${diffTotal.toFixed(2)}) [${origemLabel}]${setorItem ? ` [Setor: ${setorItem}]` : ""}`,
              campo: "valorUnitario",
              valorCobrado: valorUnitario.toFixed(2),
              valorEsperado: valorTabela.toFixed(2),
              valorEncontrado: `R$ ${valorUnitario.toFixed(2)}`,
              diferenca: diffUnitario.toFixed(2),
              padraoId: itemTabela.id,
              codigoItem: codigo,
              descricaoItem: item.descricaoItem || itemTabela.nome || undefined,
              setor: setorItem || undefined,
              detalhes: {
                fontePreco: "TABELA_PRECO",
                tabelaPrecoId: itemTabela.id,
                codigoTabela: itemTabela.codigo,
                origemCodigo,
                codigoTuss: codigoTuss || null,
                codigoInterno: codigoInterno || null,
                tipoTabela: itemTabela.tipo,
                valorUnitarioTabela: valorTabela,
                valorUnitarioCobrado: valorUnitario,
                diferencaUnitaria: Number(diffUnitario.toFixed(2)),
                quantidade: qtdEfetiva,
                valorTotalEsperado: Number(valorTotalEsperado.toFixed(2)),
                valorTotalCobrado: Number(valorTotalCobrado.toFixed(2)),
                diferencaTotal: diffTotal,
                tolerancia: TOLERANCIA_PRECO_TABELA,
              },
            });
          } else {
            const percentAbaixo = ((absDiffUnitario / valorTabela) * 100).toFixed(1);
            const severidade =
              absDiffUnitario / valorTabela > 0.2 || Math.abs(diffTotal) >= 100
                ? "critico"
                : "alerta";

            divergencias.push({
              tipo: "PRECO",
              severidade,
              mensagem: `Valor unitário cobrado (R$ ${valorUnitario.toFixed(2)}) está ${percentAbaixo}% abaixo da Tabela de Preços (R$ ${valorTabela.toFixed(2)} | Dif. unit.: -R$ ${absDiffUnitario.toFixed(2)} | Dif. total: -R$ ${Math.abs(diffTotal).toFixed(2)}) [${origemLabel}]${setorItem ? ` [Setor: ${setorItem}]` : ""}`,
              campo: "valorUnitario",
              valorCobrado: valorUnitario.toFixed(2),
              valorEsperado: valorTabela.toFixed(2),
              valorEncontrado: `R$ ${valorUnitario.toFixed(2)}`,
              diferenca: diffUnitario.toFixed(2),
              padraoId: itemTabela.id,
              codigoItem: codigo,
              descricaoItem: item.descricaoItem || itemTabela.nome || undefined,
              setor: setorItem || undefined,
              detalhes: {
                fontePreco: "TABELA_PRECO",
                tabelaPrecoId: itemTabela.id,
                codigoTabela: itemTabela.codigo,
                origemCodigo,
                codigoTuss: codigoTuss || null,
                codigoInterno: codigoInterno || null,
                tipoTabela: itemTabela.tipo,
                valorUnitarioTabela: valorTabela,
                valorUnitarioCobrado: valorUnitario,
                diferencaUnitaria: Number(diffUnitario.toFixed(2)),
                quantidade: qtdEfetiva,
                valorTotalEsperado: Number(valorTotalEsperado.toFixed(2)),
                valorTotalCobrado: Number(valorTotalCobrado.toFixed(2)),
                diferencaTotal: diffTotal,
                tolerancia: TOLERANCIA_PRECO_TABELA,
              },
            });
          }
        }
      }
    } else {
      // Fallback: Padrão estatístico histórico (padraoPrecoConvenio) quando item não está na tabela de preços
      const candidatosPreco =
        mapPrecoPorCodigo.get(codigo) ||
        (codigoTuss ? mapPrecoPorCodigo.get(codigoTuss) : undefined) ||
        [];
      // Selecionar o melhor padrão de preço: setor específico > genérico
      let padraoP = candidatosPreco.find(p => p.setor && setorItem && p.setor.trim().toUpperCase() === setorItem.trim().toUpperCase());
      if (!padraoP) padraoP = candidatosPreco.find(p => !p.setor); // fallback genérico
      if (!padraoP && candidatosPreco.length > 0) padraoP = candidatosPreco[0]; // qualquer um como último recurso
      if (padraoP) {
        const mediaUnit = parseFloat(padraoP.mediaUnitario || "0");
        const desvioUnit = parseFloat(padraoP.desvioUnitario || "0");
        const minUnit = parseFloat(padraoP.minUnitario || "0");
        const maxUnit = parseFloat(padraoP.maxUnitario || "0");

        if (mediaUnit > 0 && valorUnitario > 0) {
          const limiteInferior = Math.max(0, mediaUnit - 2 * desvioUnit);
          const limiteSuperior = mediaUnit + 2 * desvioUnit;
          const diffHistorico = valorUnitario - mediaUnit;

          if (valorUnitario > limiteSuperior) {
            const percentAcima = ((valorUnitario - mediaUnit) / mediaUnit * 100).toFixed(1);
            const severidade = valorUnitario > maxUnit ? "critico" : "alerta";
            divergencias.push({
              tipo: "PRECO",
              severidade,
              mensagem: `Valor unitário ${percentAcima}% acima da média (R$ ${mediaUnit.toFixed(2)}). Limite superior: R$ ${limiteSuperior.toFixed(2)}${padraoP.setor ? ` [Setor: ${padraoP.setor}]` : ''}`,
              campo: "valorUnitario",
              valorCobrado: valorUnitario.toFixed(2),
              valorEsperado: mediaUnit.toFixed(2),
              valorEncontrado: `R$ ${valorUnitario.toFixed(2)}`,
              diferenca: diffHistorico.toFixed(2),
              padraoId: padraoP.id,
              codigoItem: codigo,
              descricaoItem: item.descricaoItem || undefined,
              setor: setorItem || undefined,
              detalhes: { fontePreco: "PADRAO_HISTORICO", mediaUnit, desvioUnit, minUnit, maxUnit, limiteInferior, limiteSuperior },
            });
          } else if (valorUnitario < limiteInferior && limiteInferior > 0) {
            const percentAbaixo = ((mediaUnit - valorUnitario) / mediaUnit * 100).toFixed(1);
            divergencias.push({
              tipo: "PRECO",
              severidade: "info",
              mensagem: `Valor unitário ${percentAbaixo}% abaixo da média (R$ ${mediaUnit.toFixed(2)}).${padraoP.setor ? ` [Setor: ${padraoP.setor}]` : ''}`,
              campo: "valorUnitario",
              valorCobrado: valorUnitario.toFixed(2),
              valorEsperado: mediaUnit.toFixed(2),
              valorEncontrado: `R$ ${valorUnitario.toFixed(2)}`,
              diferenca: diffHistorico.toFixed(2),
              padraoId: padraoP.id,
              codigoItem: codigo,
              descricaoItem: item.descricaoItem || undefined,
              setor: setorItem || undefined,
              detalhes: { fontePreco: "PADRAO_HISTORICO", mediaUnit, desvioUnit, minUnit, maxUnit, limiteInferior, limiteSuperior },
            });
          }
        }
      }
    }

    // 7b. Comparação de QUANTIDADE (com suporte a setor)
    const candidatosQtd = mapQtdPorCodigo.get(codigo) || [];
    // Selecionar o melhor padrão de quantidade: setor específico > genérico
    let padraoQ = candidatosQtd.find(p => p.setor && setorItem && p.setor.trim().toUpperCase() === setorItem.trim().toUpperCase());
    if (!padraoQ) padraoQ = candidatosQtd.find(p => !p.setor); // fallback genérico
    
    if (padraoQ && quantidade > 0) {
      const mediaQtd = parseFloat(padraoQ.mediaQuantidade || "0");
      const limiteSup = parseFloat(padraoQ.limiteSuperior || "0");
      const limiteInf = parseFloat(padraoQ.limiteInferior || "0");

      if (mediaQtd > 0) {
        if (limiteSup > 0 && quantidade > limiteSup) {
          const percentAcima = ((quantidade - mediaQtd) / mediaQtd * 100).toFixed(1);
          divergencias.push({
            tipo: "QUANTIDADE",
            severidade: quantidade > limiteSup * 1.5 ? "critico" : "alerta",
            mensagem: `Quantidade ${percentAcima}% acima da média (${mediaQtd.toFixed(2)}). Limite: ${limiteSup.toFixed(2)}${padraoQ.setor ? ` [Setor: ${padraoQ.setor}]` : ''}`,
            campo: "quantidade",
            valorEsperado: `${mediaQtd.toFixed(2)} (limite: ${limiteSup.toFixed(2)})`,
            valorEncontrado: `${quantidade.toFixed(2)}`,
            padraoId: padraoQ.id,
            codigoItem: codigo,
            descricaoItem: item.descricaoItem || undefined,
            setor: setorItem || undefined,
          });
        } else if (limiteInf > 0 && quantidade < limiteInf) {
          divergencias.push({
            tipo: "QUANTIDADE",
            severidade: "info",
            mensagem: `Quantidade abaixo do limite inferior (${limiteInf.toFixed(2)}). Média: ${mediaQtd.toFixed(2)}${padraoQ.setor ? ` [Setor: ${padraoQ.setor}]` : ''}`,
            campo: "quantidade",
            valorEsperado: `${mediaQtd.toFixed(2)} (limite: ${limiteInf.toFixed(2)})`,
            valorEncontrado: `${quantidade.toFixed(2)}`,
            padraoId: padraoQ.id,
            codigoItem: codigo,
            descricaoItem: item.descricaoItem || undefined,
            setor: setorItem || undefined,
          });
        }
      }
    }

    // 7c. Risco de GLOSA
    const padraoG = mapGlosa.get(codigo);
    if (padraoG) {
      const taxaGlosa = parseFloat(padraoG.taxaGlosa || "0");
      const nivelRisco = padraoG.nivelRisco;

      if (taxaGlosa > 10 || nivelRisco === "alto" || nivelRisco === "critico") {
        const severidade = nivelRisco === "critico" ? "critico" : nivelRisco === "alto" ? "alerta" : "aviso";
        divergencias.push({
          tipo: "GLOSA_RISCO",
          severidade,
          mensagem: `Item com risco ${nivelRisco} de glosa (taxa histórica: ${taxaGlosa.toFixed(1)}%). Valor em risco: R$ ${valorTotal.toFixed(2)}`,
          codigoItem: codigo,
          descricaoItem: item.descricaoItem || undefined,
          padraoId: padraoG.id,
          setor: setorItem || undefined,
          detalhes: {
            taxaGlosa,
            nivelRisco,
            valorEmRisco: valorTotal * (taxaGlosa / 100),
            codigosGlosaFrequentes: padraoG.codigosGlosaFrequentes,
          },
        });
      }
    }
  }

  // 8. Verificar composição (itens faltantes no kit) usando gabaritos prioritários
  // NOVO: Agrupar itens por setor para comparar com padrão do setor correto
  const codigosNaConta = new Set(itens.map(i => i.codigoItem).filter(Boolean) as string[]);
  
  // Identificar procedimentos na conta (vários formatos de tipo)
  const tiposProcedimento = new Set(["PROCEDIMENTO", "P", "C", "O", "01", "PROC"]);
  
  // Agrupar itens por setor
  const itensPorSetor = new Map<string, typeof itens>();
  for (const item of itens) {
    const setor = (item as any).setor || 'GERAL';
    if (!itensPorSetor.has(setor)) itensPorSetor.set(setor, []);
    itensPorSetor.get(setor)!.push(item);
  }

  // Para cada setor, verificar composição
  const procedimentosJaAnalisados = new Set<string>();
  // Track quais procedimentos foram cobertos por gabaritos compostos (para não duplicar com padrão individual)
  const procedimentosCobertosGabarito = new Set<string>();
  
  for (const [setor, itensDoSetor] of Array.from(itensPorSetor.entries())) {
    const procedimentosNoSetor = itensDoSetor
      .filter(i => {
        const tipo = (i.tipoItem || "").toUpperCase().trim();
        return tiposProcedimento.has(tipo) || tipo.includes("PROC");
      })
      .map(i => i.codigoItem)
      .filter(Boolean);

    const codigosNoSetor = new Set(itensDoSetor.map(i => i.codigoItem).filter(Boolean) as string[]);

    // FASE 1: Buscar gabaritos compostos PRIMEIRO (prioridade máxima)
    // Gabaritos compostos cobrem múltiplos procedimentos e devem ter prioridade sobre padrões individuais
    const gabaritosCompostos = padroesCompFiltrados.filter(p => 
      p.isGabarito === 1 && p.codigoProcedimentoPrincipal.includes(" + ")
    );
    
    // Agrupar gabaritos compostos por chave (proc+setor) para selecionar o melhor por convênio
    const gabaritosCompostosPorChave = new Map<string, typeof gabaritosCompostos>();
    for (const gabCombo of gabaritosCompostos) {
      const codigosCombinados = gabCombo.codigoProcedimentoPrincipal.split(" + ").map(c => c.trim());
      const todosPresentes = codigosCombinados.every(c => codigosNaConta.has(c));
      const algumNoSetor = codigosCombinados.some(c => codigosNoSetor.has(c));
      if (!todosPresentes || !algumNoSetor) continue;
      
      const setorMatch = !gabCombo.setor || (setor !== 'GERAL' && gabCombo.setor.trim().toUpperCase() === setor.trim().toUpperCase());
      if (!setorMatch) continue;
      
      const chaveCombo = `${gabCombo.codigoProcedimentoPrincipal}|${setor}`;
      if (!gabaritosCompostosPorChave.has(chaveCombo)) gabaritosCompostosPorChave.set(chaveCombo, []);
      gabaritosCompostosPorChave.get(chaveCombo)!.push(gabCombo);
    }
    
    // Para cada chave, selecionar o melhor gabarito baseado no match de convênio
    for (const [chaveCombo, candidatos] of Array.from(gabaritosCompostosPorChave.entries())) {
      if (procedimentosJaAnalisados.has(chaveCombo)) continue;
      procedimentosJaAnalisados.add(chaveCombo);
      
      // Pontuar cada candidato por match de convênio
      const convenioNomeConta = (convenio || '').trim().toUpperCase();
      const pontuados = candidatos.map(g => {
        let score = 0;
        // Match exato de convenioId
        if (convenioIdConta && g.convenioId === convenioIdConta) score += 100;
        // Match por nome de convênio (quando convenioId é null na conta)
        else if (!convenioIdConta && g.convenioId) {
          // Buscar o nome do convênio pelo ID usando o mapa carregado
          const nomeConvGabarito = mapaConvenioNomes.get(g.convenioId as number) || '';
          if (nomeConvGabarito && convenioNomeConta) {
            if (nomeConvGabarito === convenioNomeConta) {
              score += 80; // Match por nome de convênio
            }
          }
        }
        // Gabarito sem convênio (genérico) é melhor que convênio errado
        if (!g.convenioId) score += 10;
        // Mais itens = mais completo = melhor
        try {
          const itensGab = typeof g.itensAssociados === 'string' ? JSON.parse(g.itensAssociados) : g.itensAssociados || [];
          score += Math.min(itensGab.length, 50); // bonus por completude (max 50)
        } catch(e) {}
        return { gabarito: g, score };
      });
      
      pontuados.sort((a, b) => b.score - a.score);
      const melhorGabarito = pontuados[0].gabarito;
      
      const codigosCombinados = melhorGabarito.codigoProcedimentoPrincipal.split(" + ").map(c => c.trim());
      
      // Marcar todos os procedimentos do gabarito como cobertos
      for (const c of codigosCombinados) {
        procedimentosCobertosGabarito.add(`${c}|${setor}`);
      }
      
      processarPadraoComposicao(melhorGabarito, codigosNoSetor, codigosNaConta, itensDoSetor, itens, setor, divergencias, tiposProcedimento, mapaTabelaPrecos);
      gabaritosUsados++;
      
      const scoreCombo = 200; // Gabarito composto = máxima prioridade
      padroesDetalhados.push({
        padraoId: melhorGabarito.id,
        padraoNome: `${melhorGabarito.codigoProcedimentoPrincipal} - ${melhorGabarito.descricaoProcedimentoPrincipal || 'Sem nome'}`,
        isGabarito: true,
        convenioNome: (melhorGabarito as any).convenioNome || undefined,
        setor: (melhorGabarito as any).setor || setor,
        scoreMatch: scoreCombo,
        motivoSelecao: `Gabarito composto selecionado para setor ${setor} (melhor match convênio entre ${candidatos.length} candidatos)`,
      });
      
      logger.info({ 
        message: "Gabarito composto selecionado (melhor match convênio)", 
        padraoId: melhorGabarito.id, 
        totalCandidatos: candidatos.length,
        scoreVencedor: pontuados[0].score,
      });
    }

    // FASE 2: Para procedimentos NÃO cobertos por gabaritos compostos, buscar padrão individual ou combinado
    for (const codigoProc of procedimentosNoSetor) {
      if (!codigoProc) continue;
      
      // Evitar analisar o mesmo procedimento+setor duas vezes
      const chaveAnalise = `${codigoProc}|${setor}`;
      if (procedimentosJaAnalisados.has(chaveAnalise)) continue;
      
      // Se este procedimento já foi coberto por um gabarito composto, pular
      if (procedimentosCobertosGabarito.has(chaveAnalise)) continue;
      procedimentosJaAnalisados.add(chaveAnalise);

      // Selecionar o melhor padrão para este procedimento+setor
      const padrao = selecionarMelhorPadrao(padroesCompFiltrados as any, codigoProc, setor !== 'GERAL' ? setor : null);
      
      // Se não encontrou padrão individual, tentar match com padrões combinados (não-gabarito)
      if (!padrao) {
        for (const p of padroesCompFiltrados) {
          if (!p.codigoProcedimentoPrincipal.includes(" + ")) continue;
          const codigosCombinados = p.codigoProcedimentoPrincipal.split(" + ").map(c => c.trim());
          if (codigosCombinados.includes(codigoProc)) {
            const todosPresentes = codigosCombinados.every(c => codigosNaConta.has(c));
            if (todosPresentes) {
              const chaveCombo = `${p.codigoProcedimentoPrincipal}|${setor}`;
              if (!procedimentosJaAnalisados.has(chaveCombo)) {
                procedimentosJaAnalisados.add(chaveCombo);
                processarPadraoComposicao(p, codigosNoSetor, codigosNaConta, itensDoSetor, itens, setor, divergencias, tiposProcedimento, mapaTabelaPrecos);
                if (p.isGabarito === 1) gabaritosUsados++;
                else padroesUsados++;
                padroesDetalhados.push({
                  padraoId: p.id,
                  padraoNome: `${p.codigoProcedimentoPrincipal} - ${p.descricaoProcedimentoPrincipal || 'Sem nome'}`,
                  isGabarito: p.isGabarito === 1,
                  convenioNome: (p as any).convenioNome || undefined,
                  setor: (p as any).setor || setor,
                  scoreMatch: p.isGabarito === 1 ? 200 : 30,
                  motivoSelecao: `Match combinado ${p.isGabarito === 1 ? '(gabarito)' : '(aprendido)'} no setor ${setor}`,
                });
              }
            }
          }
        }
        continue;
      }

      processarPadraoComposicao(padrao, codigosNoSetor, codigosNaConta, itensDoSetor, itens, setor, divergencias, tiposProcedimento, mapaTabelaPrecos);
      if (padrao.isGabarito === 1) gabaritosUsados++;
      else padroesUsados++;
      padroesDetalhados.push({
        padraoId: padrao.id,
        padraoNome: `${padrao.codigoProcedimentoPrincipal} - ${padrao.descricaoProcedimentoPrincipal || 'Sem nome'}`,
        isGabarito: padrao.isGabarito === 1,
        convenioNome: (padrao as any).convenioNome || undefined,
        setor: (padrao as any).setor || setor,
        scoreMatch: padrao.isGabarito === 1 ? 150 : 50,
        motivoSelecao: padrao.isGabarito === 1 ? `Gabarito manual selecionado para setor ${setor}` : `Padrão aprendido selecionado para setor ${setor}`,
      });
    }
  }

  // 9. Acrescentar os alertas de composição (itens faltantes e quantidade) deduzidos pelo Contexto médico,
  // sem duplicar itens já apontados na análise hospitalar.
  const chavesDivergenciasExistentes = new Set(
    divergencias.map(d => `${d.tipo}|${d.codigoItem || ""}|${d.padraoId || ""}`)
  );
  for (const divMed of contextoMedicoComparacao.divergencias) {
    const chave = `${divMed.tipo}|${divMed.codigoItem || ""}|${divMed.padraoId || ""}`;
    if (!chavesDivergenciasExistentes.has(chave)) {
      chavesDivergenciasExistentes.add(chave);
      divergencias.push(divMed);
    }
  }

  // Registrar o gabarito do contexto médico em padroesDetalhados para rastreabilidade no log de análise
  if (
    contextoMedicoComparacao.estado === "aplicado" &&
    contextoMedicoComparacao.gabaritoSelecionado
  ) {
    const gabMed = contextoMedicoComparacao.gabaritoSelecionado;
    if (!padroesDetalhados.some(p => p.padraoId === gabMed.padraoId)) {
      gabaritosUsados++;
      padroesDetalhados.push({
        padraoId: gabMed.padraoId,
        padraoNome: gabMed.nome,
        isGabarito: true,
        convenioNome: convenioNormalizado,
        setor: "CONTEXTO_MEDICO",
        scoreMatch: 200,
        motivoSelecao: "Gabarito aplicado via procedimentos do XML de honorários médicos",
      });
    }
  }

  if (itensAvaliadosTabelaPreco > 0) {
    padroesUsados++;
    padroesDetalhados.push({
      padraoId: 0,
      padraoNome: `Tabela de Preços Contratada (${convenioNormalizado})`,
      isGabarito: true,
      convenioNome: convenioNormalizado,
      setor: "TODOS",
      scoreMatch: 100,
      motivoSelecao: `Validação contratual de preços (${itensAvaliadosTabelaPreco} item(ns) conferido(s) na Tabela de Preços com tolerância de R$ ${TOLERANCIA_PRECO_TABELA.toFixed(2)})`,
    });
  }

  // 10. Calcular resumo
  const resumoPorTipo: Record<string, number> = {};
  let totalAlertas = 0;
  let totalCriticos = 0;

  for (const div of divergencias) {
    resumoPorTipo[div.tipo] = (resumoPorTipo[div.tipo] || 0) + 1;
    if (div.severidade === "alerta") totalAlertas++;
    if (div.severidade === "critico") totalCriticos++;
  }

  const temDivergenciaRelevante = divergencias.some(
    d => d.severidade === "critico" || d.severidade === "alerta" || d.severidade === "aviso"
  );

  const precoTemporalIncompleto = mapaTabelaPrecos.totalItensTabela > 0 && itens.some(item => !normalizarDataExecucao(item.dataExecucao));
  const statusGeral = precoTemporalIncompleto
    ? "incompleta" as const
    : temDivergenciaRelevante
    ? "divergente" as const
    : contextoMedicoComparacao.estado === "incompleto" && gabaritosUsados === 0 && padroesUsados === 0
      ? "incompleta" as const
      : "conforme" as const;

  // 10. Calcular Score de Risco
  const scoreRisco = calcularScoreRisco(divergencias, resumoPorTipo, itens.length);

  return {
    numeroConta,
    totalItensAnalisados: itens.length,
    totalDivergencias: divergencias.length,
    totalAlertas,
    totalCriticos,
    divergencias,
    resumoPorTipo,
    statusGeral,
    contextoMedico: contextoMedicoComparacao,
    gabaritosUsados,
    padroesUsados,
    setoresAnalisados: setoresNaConta,
    scoreRisco,
    padroesDetalhados,
  };
}

/**
 * Processa um padrão de composição contra os itens de um setor
 */
function processarPadraoComposicao(
  padrao: any,
  codigosNoSetor: Set<string>,
  codigosNaConta: Set<string>,
  itensDoSetor: any[],
  todosItens: any[],
  setor: string,
  divergencias: Divergencia[],
  tiposProcedimento: Set<string>,
  mapaTabelaPrecos?: Awaited<ReturnType<typeof carregarMapaTabelaPrecos>>,
) {
  const isGab = padrao.isGabarito === 1;
  const setorPadrao = padrao.setor || 'GERAL';
  const setorLabel = setor !== 'GERAL' ? ` [Setor: ${setor}]` : '';
  const fonteLabel = isGab ? "gabarito" : "padrão aprendido";
  const fonteSetorLabel = padrao.setor ? ` (setor: ${padrao.setor})` : ' (geral)';

  let itensAssociados: Array<{
    codigo: string;
    descricao: string;
    tipo: string;
    frequencia: number;
    quantidadeMedia: number;
    quantidadeMin?: number;
    quantidadeMax?: number;
    valorMedio?: number;
    categoria?: 'obrigatorio' | 'condicional' | 'opcional';
    grupo?: string;
  }>;

  // Parse itensAssociados - pode vir como string JSON do banco ou como array
  const rawItens = padrao.itensAssociados;
  if (typeof rawItens === 'string') {
    try {
      itensAssociados = JSON.parse(rawItens);
    } catch(e) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a comparação da conta." });
    }
  } else if (Array.isArray(rawItens)) {
    itensAssociados = rawItens;
  } else {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a comparação da conta." });
  }

  if (!Array.isArray(itensAssociados)) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível concluir a comparação da conta." });

  // ========== LÓGICA DE GRUPOS CONDICIONAIS (Opção 3) ==========
  // Montar mapa de grupos e verificar quais estão "ativos" na conta
  // Um grupo está ativo se QUALQUER item do grupo estiver presente na conta
  const gruposMap = new Map<string, typeof itensAssociados>();
  const gruposAtivos = new Set<string>();
  
  for (const item of itensAssociados) {
    if (item.categoria === 'condicional' && item.grupo) {
      if (!gruposMap.has(item.grupo)) gruposMap.set(item.grupo, []);
      gruposMap.get(item.grupo)!.push(item);
      // Se algum item do grupo está na conta, o grupo está ativo
      if (codigosNaConta.has(item.codigo)) {
        gruposAtivos.add(item.grupo);
      }
    }
  }

  for (const itemEsperado of itensAssociados) {
    const categoria = itemEsperado.categoria || 'obrigatorio';
    const limiteFrequencia = isGab ? 50 : 70;
    
    // Verificar se o item está no setor correto (ou na conta inteira)
    const itemNoSetor = codigosNoSetor.has(itemEsperado.codigo);
    const itemNaConta = codigosNaConta.has(itemEsperado.codigo);
    
    // ========== REGRAS DE CATEGORIA (Opção 2) ==========
    // - obrigatorio: sempre gera alerta crítico se faltar
    // - condicional: só gera alerta se o GRUPO estiver ativo (algum item do grupo presente)
    // - opcional: NUNCA gera alerta de ITEM_FALTANTE
    
    if (itemEsperado.frequencia >= limiteFrequencia && !itemNaConta) {
      // Determinar se deve gerar alerta baseado na categoria
      let deveGerarAlerta = false;
      let categoriaLabel = '';
      
      if (categoria === 'obrigatorio') {
        deveGerarAlerta = true;
        categoriaLabel = 'OBRIGATÓRIO';
      } else if (categoria === 'condicional') {
        // Só gera alerta se o grupo está ativo (algum item do grupo está na conta)
        if (itemEsperado.grupo && gruposAtivos.has(itemEsperado.grupo)) {
          deveGerarAlerta = true;
          categoriaLabel = `CONDICIONAL (grupo: ${itemEsperado.grupo})`;
        }
        // Se o grupo não está ativo, não gera alerta
      } else if (categoria === 'opcional') {
        deveGerarAlerta = false; // Nunca gera alerta
      }
      
      if (deveGerarAlerta) {
        const severidade = categoria === 'obrigatorio'
          ? (isGab ? "critico" : "alerta")
          : (isGab ? "alerta" : "aviso"); // condicional tem severidade menor
        
        const matchPrecoFaltante = mapaTabelaPrecos?.buscarItem({
          codigoItemTuss: itemEsperado.codigo,
          codigoItem: itemEsperado.codigo,
          tipoItem: itemEsperado.tipo,
          // Um item ausente só tem data de referência se o setor tiver uma única data válida.
          dataExecucao: dataReferenciaUnica(itensDoSetor.map(i => i.dataExecucao)),
        });
        const valorUnitarioReferencia =
          (matchPrecoFaltante ? Number(matchPrecoFaltante.itemTabela.valor) : undefined) ??
          (itemEsperado.valorMedio && itemEsperado.valorMedio > 0 ? itemEsperado.valorMedio : undefined);
        const qtdRefFaltante = itemEsperado.quantidadeMedia && itemEsperado.quantidadeMedia > 0 ? itemEsperado.quantidadeMedia : 1;
        const valorTotalEsperadoFaltante =
          valorUnitarioReferencia != null ? Number((valorUnitarioReferencia * qtdRefFaltante).toFixed(2)) : undefined;

        divergencias.push({
          tipo: "ITEM_FALTANTE",
          severidade,
          mensagem: `Item "${itemEsperado.descricao || itemEsperado.codigo}" [${categoriaLabel}] esperado no kit de "${padrao.descricaoProcedimentoPrincipal}" (frequência: ${itemEsperado.frequencia.toFixed(0)}%) não encontrado na conta.${setorLabel} [Fonte: ${fonteLabel}${fonteSetorLabel}]`,
          codigoItem: itemEsperado.codigo,
          descricaoItem: itemEsperado.descricao,
          valorCobrado: valorTotalEsperadoFaltante != null ? "0.00" : undefined,
          valorEsperado: valorTotalEsperadoFaltante != null ? valorTotalEsperadoFaltante.toFixed(2) : undefined,
          diferenca: valorTotalEsperadoFaltante != null ? (-valorTotalEsperadoFaltante).toFixed(2) : undefined,
          padraoId: padrao.id,
          isGabarito: isGab,
          setor: setor !== 'GERAL' ? setor : undefined,
          detalhes: {
            procedimentoPrincipal: padrao.codigoProcedimentoPrincipal,
            descricaoProcedimentoPrincipal: padrao.descricaoProcedimentoPrincipal,
            frequenciaEsperada: itemEsperado.frequencia,
            quantidadeMedia: itemEsperado.quantidadeMedia,
            valorMedio: valorUnitarioReferencia ?? itemEsperado.valorMedio,
            valorTabela: (matchPrecoFaltante ? Number(matchPrecoFaltante.itemTabela.valor) : undefined) ?? null,
            fonte: fonteLabel,
            setorPadrao: padrao.setor || null,
            setorConta: setor,
            categoria: categoria,
            grupo: itemEsperado.grupo || null,
          },
        });
      }
    }

    // Verificar quantidade se o item existe na conta
    if (itemNaConta && (itemEsperado.quantidadeMedia > 0 || (itemEsperado.quantidadeMin ?? 0) > 0 || (itemEsperado.quantidadeMax ?? 0) > 0)) {
      // Buscar item no setor específico primeiro, depois na conta inteira
      const itemNaContaObj = itensDoSetor.find(i => i.codigoItem === itemEsperado.codigo) 
        || todosItens.find(i => i.codigoItem === itemEsperado.codigo);
      
      if (itemNaContaObj) {
        const qtdNaConta = parseFloat(itemNaContaObj.quantidade || "0");
        const qtdMin = itemEsperado.quantidadeMin ?? itemEsperado.quantidadeMedia;
        const qtdMax = itemEsperado.quantidadeMax ?? itemEsperado.quantidadeMedia;
        const qtdEsperada = itemEsperado.quantidadeMedia;
        
        if (qtdMin > 0 || qtdMax > 0) {
          if (qtdNaConta < qtdMin) {
            divergencias.push({
              tipo: "COMPOSICAO",
              severidade: isGab ? "alerta" : "aviso",
              mensagem: `Quantidade de "${itemEsperado.descricao || itemEsperado.codigo}" ABAIXO do mínimo permitido pelo ${fonteLabel}: mínimo ${qtdMin}, encontrado ${qtdNaConta.toFixed(1)}${setorLabel}`,
              codigoItem: itemEsperado.codigo,
              descricaoItem: itemEsperado.descricao,
              valorEsperado: `${qtdMin} - ${qtdMax}`,
              valorEncontrado: `${qtdNaConta.toFixed(1)}`,
              padraoId: padrao.id,
              isGabarito: isGab,
              setor: setor !== 'GERAL' ? setor : undefined,
              detalhes: {
                procedimentoPrincipal: padrao.codigoProcedimentoPrincipal,
                fonte: fonteLabel,
                setorPadrao: padrao.setor || null,
                quantidadeMin: qtdMin,
                quantidadeMax: qtdMax,
              },
            });
          } else if (qtdNaConta > qtdMax) {
            divergencias.push({
              tipo: "COMPOSICAO",
              severidade: isGab ? "alerta" : "aviso",
              mensagem: `Quantidade de "${itemEsperado.descricao || itemEsperado.codigo}" ACIMA do máximo permitido pelo ${fonteLabel}: máximo ${qtdMax}, encontrado ${qtdNaConta.toFixed(1)}${setorLabel}`,
              codigoItem: itemEsperado.codigo,
              descricaoItem: itemEsperado.descricao,
              valorEsperado: `${qtdMin} - ${qtdMax}`,
              valorEncontrado: `${qtdNaConta.toFixed(1)}`,
              padraoId: padrao.id,
              isGabarito: isGab,
              setor: setor !== 'GERAL' ? setor : undefined,
              detalhes: {
                procedimentoPrincipal: padrao.codigoProcedimentoPrincipal,
                fonte: fonteLabel,
                setorPadrao: padrao.setor || null,
                quantidadeMin: qtdMin,
                quantidadeMax: qtdMax,
              },
            });
          }
        } else if (qtdNaConta > 0 && qtdEsperada > 0) {
          const diffPercent = Math.abs(qtdNaConta - qtdEsperada) / qtdEsperada * 100;
          if (diffPercent > 50) {
            divergencias.push({
              tipo: "COMPOSICAO",
              severidade: isGab ? "alerta" : "aviso",
              mensagem: `Quantidade de "${itemEsperado.descricao || itemEsperado.codigo}" divergente do ${fonteLabel}: esperado ~${qtdEsperada.toFixed(1)}, encontrado ${qtdNaConta.toFixed(1)} (diferença de ${diffPercent.toFixed(0)}%)${setorLabel}`,
              codigoItem: itemEsperado.codigo,
              descricaoItem: itemEsperado.descricao,
              valorEsperado: `${qtdEsperada.toFixed(1)}`,
              valorEncontrado: `${qtdNaConta.toFixed(1)}`,
              padraoId: padrao.id,
              isGabarito: isGab,
              setor: setor !== 'GERAL' ? setor : undefined,
              detalhes: {
                procedimentoPrincipal: padrao.codigoProcedimentoPrincipal,
                fonte: fonteLabel,
                setorPadrao: padrao.setor || null,
              },
            });
          }
        }
      }
    }
  }

  // Verificar itens extras (na conta mas não no kit) - apenas para gabaritos
  if (isGab) {
    const codigosEsperados = new Set(itensAssociados.map(i => i.codigo));
    const itensNaoProc = itensDoSetor.filter(i => {
      const tipo = (i.tipoItem || "").toUpperCase().trim();
      return !tiposProcedimento.has(tipo) && !tipo.includes("PROC");
    });
    
    for (const itemNaConta of itensNaoProc) {
      if (itemNaConta.codigoItem && !codigosEsperados.has(itemNaConta.codigoItem)) {
        divergencias.push({
          tipo: "ITEM_EXTRA",
          severidade: "info",
          mensagem: `Item "${itemNaConta.descricaoItem || itemNaConta.codigoItem}" presente na conta mas não definido no gabarito de "${padrao.descricaoProcedimentoPrincipal}".${setorLabel}`,
          codigoItem: itemNaConta.codigoItem,
          descricaoItem: itemNaConta.descricaoItem || undefined,
          padraoId: padrao.id,
          isGabarito: true,
          setor: setor !== 'GERAL' ? setor : undefined,
          detalhes: {
            procedimentoPrincipal: padrao.codigoProcedimentoPrincipal,
            fonte: "gabarito",
            setorPadrao: padrao.setor || null,
          },
        });
      }
    }
  }
}

/**
 * Executa a comparação e salva os resultados nos itens e no resumo da conta
 */
export async function executarComparacaoESalvar(
  numeroConta: string,
  estabelecimentoId: number,
  opcoes?: {
    escopoContextoMedico?: EscopoContextoMedicoParaComparacao;
    contextoMedico?: ContaContextoMedicoResultado;
    loteClaim?: { id: number; claimToken: string };
    signal?: AbortSignal;
    deadlineAtMs?: number;
    banco?: NonNullable<Awaited<ReturnType<typeof getDb>>>;
  },
): Promise<ResultadoComparacao> {
  const assertSignal = () => {
    assertConsumidorXmlAtivo(opcoes);
  };
  assertSignal();
  const db = opcoes?.banco ?? await getDb();
  assertSignal();
  if (!db) throw new Error("Database não disponível");
  if (opcoes?.loteClaim && (!opcoes.escopoContextoMedico ||
      !Number.isSafeInteger(opcoes.loteClaim.id) || opcoes.loteClaim.id <= 0 || !opcoes.loteClaim.claimToken)) {
    throw new Error("LOTE_CLAIM_INVALIDO");
  }
  // A comparação é somente leitura. Sua espera pode terminar no deadline;
  // nenhum writer é iniciado até ela resolver com signal válido.
  const leitura = compararContaComPadroes(numeroConta, estabelecimentoId, { ...opcoes, banco: db });
  const resultado = await (opcoes?.signal ? new Promise<ResultadoComparacao>((resolve, reject) => {
    const signal = opcoes.signal!;
    const abort = () => reject(new Error("LOTE_PROCESSAMENTO_CANCELADO"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    leitura.then(value => { if (signal.aborted) abort(); else resolve(value); }, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  }) : leitura);
  assertSignal();
  if (resultado.totalItensAnalisados === 0 || resultado.statusGeral === "incompleta") return resultado;

  const persistir = async (writerDb: typeof db) => {
    const validarOwnership = async () => {
      assertSignal();
      if (opcoes?.loteClaim) {
        const lease = await writerDb.execute(sql`
          SELECT id FROM xml_importacao_lotes
          WHERE id = ${opcoes.loteClaim.id} AND claim_token = ${opcoes.loteClaim.claimToken}
            AND estabelecimento_id = ${estabelecimentoId}
            AND convenio_id = ${opcoes.escopoContextoMedico!.convenioId}
            AND estado = 'processando' AND lease_expires_at > NOW()
          FOR UPDATE
        `);
        assertSignal();
        if (!Array.isArray(lease[0]) || lease[0].length === 0) throw new Error("LOTE_LEASE_PERDIDO");
      }
    };
    await validarOwnership();
    // Condições de escopo para atualizar apenas a versão hospitalar analisada quando aplicável
    const itemScopeConditions = [
      eq(contasConvenioItens.numeroConta, numeroConta),
      eq(contasConvenioItens.estabelecimentoId, estabelecimentoId),
    ];
    const resumoScopeConditions = [
      eq(contasConvenioResumo.numeroConta, numeroConta),
      eq(contasConvenioResumo.estabelecimentoId, estabelecimentoId),
    ];
    if (opcoes?.escopoContextoMedico) {
      itemScopeConditions.push(...filtrosItensSnapshot(opcoes.escopoContextoMedico));
      resumoScopeConditions.push(...filtrosResumoSnapshot(opcoes.escopoContextoMedico));
    }

    // Separar divergências: as que têm item correspondente na conta vs as órfãs (ITEM_FALTANTE)
    const divPorItem = new Map<string, Divergencia[]>();
    const divergenciasGerais: Divergencia[] = []; // Divergências sem item na conta (ITEM_FALTANTE, etc.)

    // Buscar todos os códigos de itens que existem na conta
    const itensExistentes = await writerDb
      .select({ codigoItem: contasConvenioItens.codigoItem })
      .from(contasConvenioItens)
      .where(and(...itemScopeConditions));
    assertSignal();
    const codigosExistentes = new Set(itensExistentes.map(i => i.codigoItem).filter(Boolean));

    for (const div of resultado.divergencias) {
      if (div.tipo === "ITEM_FALTANTE" || (div.codigoItem && !codigosExistentes.has(div.codigoItem))) {
        // Item faltante: não existe na conta, salvar como divergência geral
        divergenciasGerais.push(div);
      } else if (div.codigoItem) {
        if (!divPorItem.has(div.codigoItem)) divPorItem.set(div.codigoItem, []);
        divPorItem.get(div.codigoItem)!.push(div);
      } else {
        // Divergência sem código de item - também salvar como geral
        divergenciasGerais.push(div);
      }
    }

    // Atualizar cada item com suas divergências
    const itens = await writerDb
      .select({ id: contasConvenioItens.id, codigoItem: contasConvenioItens.codigoItem })
      .from(contasConvenioItens)
      .where(and(...itemScopeConditions));

    assertSignal();
    for (const item of itens) {
      const divs = item.codigoItem ? divPorItem.get(item.codigoItem) : undefined;
      // Classificar status: qualquer divergência (incluindo aviso) marca como divergente
      // Apenas "info" puro é considerado conforme
      const status = divs && divs.some(d => d.severidade === "critico" || d.severidade === "alerta" || d.severidade === "aviso")
        ? "divergente" as const
        : divs && divs.length > 0
          ? "conforme" as const
          : "conforme" as const;

      await validarOwnership();
      await writerDb.update(contasConvenioItens)
        .set({
          statusAnalise: status,
          divergencias: divs || null,
        })
        .where(and(eq(contasConvenioItens.id, item.id), ...itemScopeConditions));
      assertSignal();
    }

    const statusResumo =
      resultado.statusGeral === "divergente" ||
      resultado.divergencias.some(d => d.severidade === "critico" || d.severidade === "alerta" || d.severidade === "aviso")
        ? ("divergente" as const)
        : ("conforme" as const);

    // Atualizar resumo da conta (com score de risco e divergências gerais)
    await validarOwnership();
    await writerDb.update(contasConvenioResumo)
      .set({
        statusAnalise: statusResumo,
        totalDivergencias: resultado.totalDivergencias,
        totalAlertas: resultado.totalAlertas + resultado.totalCriticos,
        scoreRisco: resultado.scoreRisco.score,
        detalhesRisco: resultado.scoreRisco,
        divergenciasGerais: divergenciasGerais.length > 0 ? divergenciasGerais : null,
      })
      .where(and(...resumoScopeConditions));
    assertSignal();

    // Salvar log de análise para rastreabilidade
    const divCritico = resultado.divergencias.filter(d => d.severidade === "critico").length;
    const divAlerta = resultado.divergencias.filter(d => d.severidade === "alerta").length;
    const divAviso = resultado.divergencias.filter(d => d.severidade === "aviso").length;
    const divInfo = resultado.divergencias.filter(d => d.severidade === "info").length;

    // Registrar um log para cada padrão/gabarito usado
    if (resultado.padroesDetalhados.length > 0) {
      for (const pd of resultado.padroesDetalhados) {
        try {
          await validarOwnership();
          await writerDb.insert(logAnaliseComparacao).values({
            numeroConta,
            estabelecimentoId,
            padraoId: pd.padraoId,
            padraoNome: pd.padraoNome,
            padraoTipo: pd.isGabarito ? 'gabarito_manual' : 'padrao_aprendido',
            isGabarito: pd.isGabarito ? 1 : 0,
            convenioNome: pd.convenioNome || null,
            setorPadrao: pd.setor || null,
            procedimentosConta: resultado.setoresAnalisados.join(', '),
            totalItensAnalisados: resultado.totalItensAnalisados,
            totalDivergencias: resultado.totalDivergencias,
            divergenciasCritico: divCritico,
            divergenciasAlerta: divAlerta,
            divergenciasAviso: divAviso,
            divergenciasInfo: divInfo,
            scoreMatch: pd.scoreMatch,
            motivoSelecao: pd.motivoSelecao,
            statusGeral: statusResumo,
          });
        } catch (e) {
          assertSignal();
          if (e instanceof Error && e.message === "LOTE_LEASE_PERDIDO") throw e;
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível registrar a comparação da conta." });
        }
      }
    } else {
      // Nenhum padrão usado - registrar mesmo assim para rastreabilidade
      try {
        await validarOwnership();
        await writerDb.insert(logAnaliseComparacao).values({
          numeroConta,
          estabelecimentoId,
          padraoNome: 'Nenhum padrão encontrado',
          padraoTipo: 'nenhum',
          isGabarito: 0,
          totalItensAnalisados: resultado.totalItensAnalisados,
          totalDivergencias: resultado.totalDivergencias,
          divergenciasCritico: divCritico,
          divergenciasAlerta: divAlerta,
          divergenciasAviso: divAviso,
          divergenciasInfo: divInfo,
          statusGeral: statusResumo,
        });
      } catch (e) {
        assertSignal();
        if (e instanceof Error && e.message === "LOTE_LEASE_PERDIDO") throw e;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível registrar a comparação da conta." });
      }
    }

    // Revalidação antes do commit: abort/expiração revoga TODAS as escritas e logs.
    await validarOwnership();
  };
  if (opcoes?.loteClaim) {
    let callbackProntoParaCommit = false;
    try {
      await db.transaction(async tx => {
        await persistir(tx as unknown as typeof db);
        callbackProntoParaCommit = true;
      });
    } catch (error) {
      // Após o callback validado, o driver pode ter enviado COMMIT sem ACK.
      // Não presumir rollback nem permitir que o worker trate como falha auxiliar.
      if (callbackProntoParaCommit) throw new Error("LOTE_PUBLICACAO_ACK_INCERTO");
      throw error;
    }
  } else {
    await persistir(db);
  }
  assertSignal();

  logger.info({
    message: "Comparação com padrões concluída",
    totalDivergencias: resultado.totalDivergencias,
    gabaritosUsados: resultado.gabaritosUsados,
    padroesUsados: resultado.padroesUsados,
    statusGeral: resultado.statusGeral,
  });

  return resultado;
}

/**
 * Calcula o Score de Risco Consolidado (0-100) de uma conta
 * Combina divergências de composição, preço, quantidade e glosa
 * Pesos: Composição 35%, Preço 25%, Quantidade 20%, Glosa 20%
 */
function calcularScoreRisco(
  divergencias: Divergencia[],
  resumoPorTipo: Record<string, number>,
  totalItens: number
): DetalhesScoreRisco {
  if (divergencias.length === 0 || totalItens === 0) {
    return { score: 0, composicao: 0, preco: 0, quantidade: 0, glosa: 0, detalhes: [] };
  }

  const detalhes: string[] = [];
  
  // Score de Composição (0-100): itens faltantes e extras
  let scoreComposicao = 0;
  const divComposicao = divergencias.filter(d => d.tipo === "ITEM_FALTANTE" || d.tipo === "ITEM_EXTRA" || d.tipo === "COMPOSICAO");
  if (divComposicao.length > 0) {
    const criticos = divComposicao.filter(d => d.severidade === "critico" || d.severidade === "alerta").length;
    const avisos = divComposicao.filter(d => d.severidade === "aviso" || d.severidade === "info").length;
    scoreComposicao = Math.min(100, criticos * 25 + avisos * 10);
    detalhes.push(`Composição: ${divComposicao.length} divergência(s) (${criticos} críticas)`);
  }

  // Score de Preço (0-100): valores fora da faixa
  let scorePreco = 0;
  const divPreco = divergencias.filter(d => d.tipo === "PRECO");
  if (divPreco.length > 0) {
    const criticos = divPreco.filter(d => d.severidade === "critico" || d.severidade === "alerta").length;
    const avisos = divPreco.filter(d => d.severidade === "aviso" || d.severidade === "info").length;
    scorePreco = Math.min(100, criticos * 30 + avisos * 8);
    detalhes.push(`Preço: ${divPreco.length} item(ns) fora da faixa (${criticos} críticos)`);
  }

  // Score de Quantidade (0-100): quantidades anormais
  let scoreQuantidade = 0;
  const divQtd = divergencias.filter(d => d.tipo === "QUANTIDADE");
  if (divQtd.length > 0) {
    const criticos = divQtd.filter(d => d.severidade === "critico" || d.severidade === "alerta").length;
    const avisos = divQtd.filter(d => d.severidade === "aviso" || d.severidade === "info").length;
    scoreQuantidade = Math.min(100, criticos * 30 + avisos * 10);
    detalhes.push(`Quantidade: ${divQtd.length} item(ns) com quantidade anormal`);
  }

  // Score de Glosa (0-100): risco de glosa
  let scoreGlosa = 0;
  const divGlosa = divergencias.filter(d => d.tipo === "GLOSA_RISCO");
  if (divGlosa.length > 0) {
    const criticos = divGlosa.filter(d => d.severidade === "critico" || d.severidade === "alerta").length;
    const avisos = divGlosa.filter(d => d.severidade === "aviso" || d.severidade === "info").length;
    scoreGlosa = Math.min(100, criticos * 35 + avisos * 15);
    detalhes.push(`Glosa: ${divGlosa.length} item(ns) com risco de glosa`);
  }

  // Score consolidado com pesos
  const score = Math.min(100, Math.round(
    scoreComposicao * 0.35 +
    scorePreco * 0.25 +
    scoreQuantidade * 0.20 +
    scoreGlosa * 0.20
  ));

  return {
    score,
    composicao: scoreComposicao,
    preco: scorePreco,
    quantidade: scoreQuantidade,
    glosa: scoreGlosa,
    detalhes,
  };
}

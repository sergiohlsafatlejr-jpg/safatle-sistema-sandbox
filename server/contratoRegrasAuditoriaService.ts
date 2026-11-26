import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import Decimal from "decimal.js";
import {
  auditLog,
  basesMatMed,
  contratosConvenios,
  contratosConveniosDocumentos,
  contratoRegrasAuditoria,
  convenios,
  xmlItensAuditoriaTiss,
  type CatalogoFonte,
  type ContratoAplicaAcrescimo,
  type ContratoFonteBasePreco,
  type ContratoMatMedBase,
  type ContratoRegraAuditoria,
  type ContratoRestritoBasePreco,
} from "../drizzle/schema";
import {
  buscarReferenciasMatMedPorItens,
  calcularValorUnitarioReferenciaMatMed,
  inferirFontePorCodigoTabelaTiss,
  isMissingCatalogoTissTableError,
  type ItemCalculoReferencia,
} from "./catalogoBrasindiceSimproService";
import { normalizarDataExecucao } from "./contratosPrecoAplicavel";
import { regrasContrato220Schema } from "../shared/contratoRegras220";
import { confirmarAfetados } from "./justificativasConciliacaoCompat";
import { exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";

export type TipoTabelaMatMedConvenio =
  | "tabela_propria"
  | "brasindice_simpro"
  | "hibrida"
  | "somente_brasindice"
  | "somente_simpro";

const TIPOS_TABELA_MAT_MED_VALIDOS = new Set<string>([
  "tabela_propria",
  "brasindice_simpro",
  "hibrida",
  "somente_brasindice",
  "somente_simpro",
]);

export interface RegraAuditoriaContratoConfig {
  contratoId: number;
  estabelecimentoId: number;
  convenioId: number;
  tipoTabelaMatMed?: TipoTabelaMatMedConvenio;
  matMedBasePreco: ContratoMatMedBase;
  brasindiceBaseMatMedId?: number | null;
  brasindiceBasePreco?: ContratoFonteBasePreco | null;
  brasindiceMargemDeflator: number;
  brasindiceRestritoBaseMatMedId?: number | null;
  brasindiceRestritoBasePreco?: ContratoRestritoBasePreco | null;
  brasindiceRestritoMargemDeflator?: number | null;
  simproBaseMatMedId?: number | null;
  simproBasePreco?: ContratoFonteBasePreco | null;
  simproMargemDeflator: number;
  tnummBaseMatMedId?: number | null;
  tnummBasePreco?: ContratoFonteBasePreco | null;
  tnummMargemDeflator: number;
  priorizarTabelaFixaSobreCatalogo: "sim" | "nao";
  prazoEnvioDias: number | null;
  alertaPreventivoPercentual: number;
  permiteAcrescimoUrgencia: "sim" | "nao";
  percentualAcrescimoUrgencia: number;
  horaInicioNoturno: string;
  horaFimNoturno: string;
  horarioEspecialFds: "sim" | "nao";
  aplicaAcrescimoEm: ContratoAplicaAcrescimo;
  origemConfiguracao: "manual" | "inferido_pdf" | "padrao_sistema";
  observacoesRegra: string | null;
  salvaNoBanco: boolean;
}

export interface MetadadosXmlTissItem {
  arquivoId?: number | null;
  sequencialItem?: number | null;
  numeroGuiaPrestador?: string | null;
  numeroGuiaOperadora?: string | null;
  codigoTabela?: string | null;
  codigoItem?: string | null;
  tipoItem?: string | null;
  reducaoAcrescimo?: number | null;
  horaInicial?: string | null;
  horaFinal?: string | null;
  viaAcesso?: string | null;
  tecnicaUtilizada?: string | null;
  caraterAtendimento?: string | null;
  dataInicioFaturamento?: string | null;
  dataFinalFaturamento?: string | null;
  dataRegistroTransacao?: string | null;
}

export interface ReferenciaPrecoResolvida {
  origem: "tabela_portal" | "catalogo_matmed";
  valorUnitarioBase: number;
  descricao: string;
  fonteTexto: string;
  catalogoFonte?: CatalogoFonte;
  edicaoCatalogo?: string;
  baseUtilizada?: "pf" | "pmc" | "pmvg";
  margemAplicadaPercentual?: number;
}

export interface AvaliacaoPrazoEnvioResultado {
  status: "dentro_prazo" | "alerta_preventivo" | "fora_prazo";
  diasAposAlta: number;
  prazoMaximoDias: number;
  dataBaseReferencia: string;
  dataEnvioComparada: string;
  mensagem: string;
}

export interface AvaliacaoItemXmlResultado {
  valorUnitarioContrato: number | null;
  valorTotalContrato: number | null;
  diferencaTotal: number;
  statusCobranca: "subfaturado" | "acima_contrato" | "conforme" | "sem_tabela";
  fontePreco: string | null;
  origemPreco: "tabela_portal" | "catalogo_matmed" | null;
  alertaRegra: string | null;
  acrescimoUrgenciaElegivel: boolean;
  acrescimoUrgenciaMotivo: string | null;
  acrescimoUrgenciaAplicado: boolean;
  oportunidadeAcrescimoUrgencia: boolean;
  valorOportunidadeAcrescimo: number;
  prazoEnvio: AvaliacaoPrazoEnvioResultado | null;
}

export interface AvaliacaoGlosaContratualResultado {
  valorContratadoTabela: number | null;
  fontePreco: string | null;
  classificacaoContrato:
    | "glosa_indevida_abaixo_contrato"
    | "glosa_total_contestavel"
    | "ajuste_contratual_legitimo"
    | "glosa_tecnica_contestavel";
  valorRecursoSugerido: number;
  justificativaContratualSugerida: string;
  fundamentoRegraTipo:
    | "preco_tabela"
    | "matmed_catalogo"
    | "prazo_envio"
    | "acrescimo_urgencia"
    | "geral";
  prazoEnvio: AvaliacaoPrazoEnvioResultado | null;
  acrescimoUrgenciaMotivo: string | null;
}

function round2(val: Decimal.Value): number {
  return Number(new Decimal(val).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString());
}

function round4(val: Decimal.Value): number {
  return Number(new Decimal(val).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toString());
}

export function normalizarHoraHHMM(valor: string | null | undefined, fallback: string): string {
  const raw = String(valor ?? "").trim();
  const match = raw.match(/(\d{1,2})[:hH]?(\d{2})/);
  if (!match) return fallback;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function parseMinutosDoDia(hora?: string | null): number | null {
  const raw = String(hora ?? "").trim();
  if (!raw) return null;
  const match = raw.match(/(\d{1,2})[:hH](\d{2})/);
  const altMatch = !match ? raw.match(/^(\d{2})(\d{2})(?:\d{2})?$/) : null;
  const picked = match ?? altMatch;
  if (!picked) return null;
  const hh = Number(picked[1]);
  const mm = Number(picked[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function estaNoHorarioNoturno(
  horaInicial: string | null | undefined,
  horaInicioNoturno: string,
  horaFimNoturno: string
): boolean {
  const atual = parseMinutosDoDia(horaInicial);
  const inicio = parseMinutosDoDia(horaInicioNoturno);
  const fim = parseMinutosDoDia(horaFimNoturno);
  if (atual === null || inicio === null || fim === null) return false;
  if (inicio === fim) return false;
  if (inicio > fim) {
    // Janela noturna que atravessa a meia-noite (ex: 22:00 até 07:00)
    return atual >= inicio || atual < fim;
  }
  return atual >= inicio && atual < fim;
}

export function ehFimDeSemanaIso(dataIso?: string | null): boolean {
  const norm = normalizarDataExecucao(dataIso);
  if (!norm) return false;
  const [y, m, d] = norm.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(utc.getTime())) return false;
  const diaSemana = utc.getUTCDay();
  return diaSemana === 0 || diaSemana === 6;
}

export function diferencaDiasIso(dataInicio?: string | null, dataFim?: string | null): number | null {
  const ini = normalizarDataExecucao(dataInicio);
  const fim = normalizarDataExecucao(dataFim);
  if (!ini || !fim) return null;
  const [y1, m1, d1] = ini.split("-").map(Number);
  const [y2, m2, d2] = fim.split("-").map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  if (!Number.isFinite(ms1) || !Number.isFinite(ms2)) return null;
  return Math.round((ms2 - ms1) / 86_400_000);
}

export function construirRegraPadrao(ids: {
  contratoId: number;
  estabelecimentoId: number;
  convenioId: number;
  tipoTabelaMatMed?: TipoTabelaMatMedConvenio;
}): RegraAuditoriaContratoConfig {
  return {
    contratoId: ids.contratoId,
    estabelecimentoId: ids.estabelecimentoId,
    convenioId: ids.convenioId,
    tipoTabelaMatMed: ids.tipoTabelaMatMed ?? "hibrida",
    matMedBasePreco: "pf",
    brasindiceBaseMatMedId: null,
    brasindiceBasePreco: null,
    brasindiceMargemDeflator: 0,
    brasindiceRestritoBaseMatMedId: null,
    brasindiceRestritoBasePreco: null,
    brasindiceRestritoMargemDeflator: null,
    simproBaseMatMedId: null,
    simproBasePreco: null,
    simproMargemDeflator: 0,
    tnummBaseMatMedId: null,
    tnummBasePreco: null,
    tnummMargemDeflator: 0,
    priorizarTabelaFixaSobreCatalogo: "sim",
    prazoEnvioDias: null,
    alertaPreventivoPercentual: 80,
    permiteAcrescimoUrgencia: "nao",
    percentualAcrescimoUrgencia: 30,
    horaInicioNoturno: "22:00",
    horaFimNoturno: "07:00",
    horarioEspecialFds: "sim",
    aplicaAcrescimoEm: "honorarios_e_sadt",
    origemConfiguracao: "padrao_sistema",
    observacoesRegra: null,
    salvaNoBanco: false,
  };
}

function mapRowParaConfig(
  row: ContratoRegraAuditoria,
  tipoTabelaMatMed: TipoTabelaMatMedConvenio = "hibrida"
): RegraAuditoriaContratoConfig {
  const toNullableId = (v: unknown): number | null => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  const toNullableNum = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    contratoId: Number(row.contratoId),
    estabelecimentoId: Number(row.estabelecimentoId),
    convenioId: Number(row.convenioId),
    tipoTabelaMatMed,
    matMedBasePreco: row.matMedBasePreco ?? "pf",
    brasindiceBaseMatMedId: toNullableId((row as any).brasindiceBaseMatMedId),
    brasindiceBasePreco: ((row as any).brasindiceBasePreco ?? null) as ContratoFonteBasePreco | null,
    brasindiceMargemDeflator: Number(row.brasindiceMargemDeflator ?? 0) || 0,
    brasindiceRestritoBaseMatMedId: toNullableId((row as any).brasindiceRestritoBaseMatMedId),
    brasindiceRestritoBasePreco: ((row as any).brasindiceRestritoBasePreco ??
      null) as ContratoRestritoBasePreco | null,
    brasindiceRestritoMargemDeflator: toNullableNum(
      (row as any).brasindiceRestritoMargemDeflator
    ),
    simproBaseMatMedId: toNullableId((row as any).simproBaseMatMedId),
    simproBasePreco: ((row as any).simproBasePreco ?? null) as ContratoFonteBasePreco | null,
    simproMargemDeflator: Number(row.simproMargemDeflator ?? 0) || 0,
    tnummBaseMatMedId: toNullableId((row as any).tnummBaseMatMedId),
    tnummBasePreco: ((row as any).tnummBasePreco ?? null) as ContratoFonteBasePreco | null,
    tnummMargemDeflator: Number(row.tnummMargemDeflator ?? 0) || 0,
    priorizarTabelaFixaSobreCatalogo: row.priorizarTabelaFixaSobreCatalogo ?? "sim",
    prazoEnvioDias: row.prazoEnvioDias !== null && row.prazoEnvioDias !== undefined
      ? Number(row.prazoEnvioDias)
      : null,
    alertaPreventivoPercentual: Number(row.alertaPreventivoPercentual ?? 80) || 80,
    permiteAcrescimoUrgencia: row.permiteAcrescimoUrgencia ?? "nao",
    percentualAcrescimoUrgencia: Number(row.percentualAcrescimoUrgencia ?? 30) || 30,
    horaInicioNoturno: normalizarHoraHHMM(row.horaInicioNoturno, "22:00"),
    horaFimNoturno: normalizarHoraHHMM(row.horaFimNoturno, "07:00"),
    horarioEspecialFds: row.horarioEspecialFds ?? "sim",
    aplicaAcrescimoEm: row.aplicaAcrescimoEm ?? "honorarios_e_sadt",
    origemConfiguracao: row.origemConfiguracao ?? "manual",
    observacoesRegra: row.observacoesRegra ?? null,
    salvaNoBanco: true,
  };
}

function extrairPercentualMargemDeflator(trecho: string, tabelaRegex: RegExp): number | null {
  const m = trecho.match(tabelaRegex);
  if (!m) return null;
  const sinalTexto = String(m[1] || "").toLowerCase();
  const numStr = String(m[2] || "").replace(",", ".");
  const valor = Number(numStr);
  if (!Number.isFinite(valor) || Math.abs(valor) > 200) return null;
  if (/deflator|desconto|-/.test(sinalTexto)) {
    return -Math.abs(valor);
  }
  return valor;
}

/**
 * Infere automaticamente regras estruturadas de Mat/Med, Prazo de Envio e
 * Acréscimo de Urgência a partir do texto extraído dos PDFs e cláusulas do contrato.
 */
export function inferirRegrasAuditoriaDeTextoContrato(params: {
  contratoId: number;
  estabelecimentoId: number;
  convenioId: number;
  textosDocumentos?: Array<string | null | undefined>;
  clausulas?: Array<[string, string]>;
}): RegraAuditoriaContratoConfig {
  const base = construirRegraPadrao(params);
  const partes: string[] = [];
  for (const t of params.textosDocumentos ?? []) {
    if (t && t.trim()) partes.push(t.trim());
  }
  for (const [titulo, desc] of params.clausulas ?? []) {
    partes.push(`${titulo}: ${desc}`);
  }
  const texto = partes.join("\n").slice(0, 120_000);
  if (!texto.trim()) return base;

  let detectouAlgo = false;
  const notasInferencia: string[] = [];

  // 1) Mat/Med: Base (PMVG > PMC > PF) + margens Brasíndice/Simpro/TNUMM
  if (/\bpmvg\b|pre[çc]o\s+m[áa]ximo\s+de\s+venda\s+ao\s+governo/i.test(texto)) {
    base.matMedBasePreco = "pmvg";
    detectouAlgo = true;
    notasInferencia.push("Base Mat/Med inferida: PMVG");
  } else if (/\bpmc\b|pre[çc]o\s+m[áa]ximo\s+(?:ao\s+)?consumidor/i.test(texto)) {
    base.matMedBasePreco = "pmc";
    detectouAlgo = true;
    notasInferencia.push("Base Mat/Med inferida: PMC");
  } else if (/\bpf\b|pre[çc]o\s+(?:de\s+)?f[áa]brica|bras[íi]ndice|simpro/i.test(texto)) {
    base.matMedBasePreco = "pf";
    detectouAlgo = true;
  }

  const margemBras = extrairPercentualMargemDeflator(
    texto,
    /bras[íi]ndice[^.\n;]{0,60}?(deflator(?:\s+de)?|desconto(?:\s+de)?|acr[ée]scimo(?:\s+de)?|margem(?:\s+de)?|[+\-])\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%/i
  );
  if (margemBras !== null) {
    base.brasindiceMargemDeflator = margemBras;
    detectouAlgo = true;
    notasInferencia.push(`Brasíndice ${margemBras >= 0 ? "+" : ""}${margemBras}%`);
  }

  const margemSimpro = extrairPercentualMargemDeflator(
    texto,
    /simpro[^.\n;]{0,60}?(deflator(?:\s+de)?|desconto(?:\s+de)?|acr[ée]scimo(?:\s+de)?|margem(?:\s+de)?|[+\-])\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%/i
  );
  if (margemSimpro !== null) {
    base.simproMargemDeflator = margemSimpro;
    detectouAlgo = true;
    notasInferencia.push(`Simpro ${margemSimpro >= 0 ? "+" : ""}${margemSimpro}%`);
  }

  const margemTnumm = extrairPercentualMargemDeflator(
    texto,
    /tnumm[^.\n;]{0,60}?(deflator(?:\s+de)?|desconto(?:\s+de)?|acr[ée]scimo(?:\s+de)?|margem(?:\s+de)?|[+\-])\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*%/i
  );
  if (margemTnumm !== null) {
    base.tnummMargemDeflator = margemTnumm;
    detectouAlgo = true;
    notasInferencia.push(`TNUMM ${margemTnumm >= 0 ? "+" : ""}${margemTnumm}%`);
  }

  // 2) Prazo de Envio (evita confundir com prazo de pagamento; tolera quebra de linha logo após subtítulo)
  const prazoMatch = texto.match(
    /(?:prazo\s+(?:m[áa]ximo\s+)?(?:de\s+)?(?:envio|apresenta[çc][ãa]o|entrega\s+(?:das\s+)?(?:faturas|contas|guias|xml)|faturamento)(?:[^\n]{0,40}\r?\n)?|(?:realizar|efetuar|fazer)?\s*o?\s*envio\s+(?:das?\s+)?(?:contas|guias|faturas|xml)|enviar\s+(?:as?\s+)?(?:contas|guias|faturas))[^.\n]{0,90}?\b(\d{1,3})\s*(?:\([^)]+\)\s*)?dias/i
  );
  if (prazoMatch) {
    const dias = Number(prazoMatch[1]);
    if (Number.isInteger(dias) && dias >= 1 && dias <= 365) {
      base.prazoEnvioDias = dias;
      detectouAlgo = true;
      notasInferencia.push(`Prazo envio ${dias} dias`);
    }
  }

  // 3) Acréscimo de Urgência / Noturno / FDS
  const vedadoUrgencia =
    /(?:vedad[oa]|proibid[oa]|n[ãa]o\s+(?:haver[áa]|ser[áa]\s+devid[oa]|se\s+aplica|se\s+pagar[áa]|cab[ée]vel)|sem\s+(?:direito\s+a\s+)?)[^.\n]{0,45}(?:acr[ée]scimo|adicional)\s*(?:de\s*)?(?:urg[êe]ncia|emerg[êe]ncia|noturno|hor[áa]rio\s*especial)/i.test(
      texto
    );
  const permiteUrgencia =
    /(?:acr[ée]scimo|adicional|majora[çc][ãa]o)\s*(?:de\s*\d{1,3}\s*%\s*)?(?:para|em|nos\s+casos\s+de|por)?\s*(?:urg[êe]ncia|emerg[êe]ncia|hor[áa]rio\s*(?:noturno|especial)|finais\s*de\s*semana|plant[ãa]o)/i.test(
      texto
    ) ||
    /(?:urg[êe]ncia\s+e\s+emerg[êe]ncia|atendimento\s+noturno)[^.\n]{0,60}?(?:acr[ée]scimo|adicional|\+\s*\d{1,3}\s*%)/i.test(
      texto
    );

  if (vedadoUrgencia) {
    base.permiteAcrescimoUrgencia = "nao";
    detectouAlgo = true;
    notasInferencia.push("Contrato veda acréscimo de urgência");
  } else if (permiteUrgencia) {
    base.permiteAcrescimoUrgencia = "sim";
    detectouAlgo = true;
    const pctMatch = texto.match(
      /(?:acr[ée]scimo|adicional|majora[çc][ãa]o|urg[êe]ncia|emerg[êe]ncia|hor[áa]rio\s*(?:noturno|especial))[^.\n]{0,55}?(\d{1,3}(?:[.,]\d{1,2})?)\s*%/i
    );
    if (pctMatch) {
      const pct = Number(pctMatch[1].replace(",", "."));
      if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
        base.percentualAcrescimoUrgencia = pct;
      }
    }
    const janelaMatch = texto.match(
      /(?:das|de)\s*(\d{1,2}(?::\d{2}|h\d{0,2}))\s*(?:às|as|até|-)\s*(\d{1,2}(?::\d{2}|h\d{0,2}))/i
    );
    if (janelaMatch) {
      base.horaInicioNoturno = normalizarHoraHHMM(janelaMatch[1].replace(/h$/i, ":00"), "22:00");
      base.horaFimNoturno = normalizarHoraHHMM(janelaMatch[2].replace(/h$/i, ":00"), "07:00");
    }
    if (/consulta\s*(?:em\s*)?(?:pronto[- ]socorro|ps)|somente\s+consultas/i.test(texto)) {
      base.aplicaAcrescimoEm = "consultas_ps";
    } else if (/todos\s+os\s+procedimentos/i.test(texto)) {
      base.aplicaAcrescimoEm = "todos_procedimentos";
    } else {
      base.aplicaAcrescimoEm = "honorarios_e_sadt";
    }
    notasInferencia.push(
      `Acréscimo urgência/noturno +${base.percentualAcrescimoUrgencia}% (${base.horaInicioNoturno}-${base.horaFimNoturno})`
    );
  }

  if (detectouAlgo) {
    base.origemConfiguracao = "inferido_pdf";
    base.observacoesRegra = notasInferencia.join(" · ").slice(0, 1000);
  }
  return base;
}

function itemEhMatMed(params: {
  codigoTabela?: string | null;
  tipoItem?: string | null;
}): boolean {
  const tab = String(params.codigoTabela ?? "").trim();
  if (tab === "18" || tab === "19" || tab === "20") return true;
  const tipo = String(params.tipoItem ?? "").toLowerCase();
  return (
    tipo === "medicamento" ||
    tipo === "material" ||
    tipo === "mat_med" ||
    tipo === "opme" ||
    tipo === "dieta" ||
    tipo === "gas" ||
    tipo.includes("medic") ||
    tipo.includes("mater") ||
    tipo.includes("mat_med") ||
    tipo.includes("mat/med") ||
    tipo.includes("opme")
  );
}

function itemPertenceAoUniversoMatMed(params: {
  codigoTabela?: string | null;
  tipoItem?: string | null;
  ehMatMedExplicito?: boolean;
  possuiCatalogoMatMed?: boolean;
}): boolean {
  if (params.ehMatMedExplicito === true) return true;
  if (params.ehMatMedExplicito === false) return false;
  if (params.possuiCatalogoMatMed) return true;
  if (inferirFontePorCodigoTabelaTiss(params.codigoTabela, params.tipoItem) !== undefined) {
    return true;
  }
  return itemEhMatMed({ codigoTabela: params.codigoTabela, tipoItem: params.tipoItem });
}

function itemElegivelPorEscopoAcrescimo(params: {
  codigoItem?: string | null;
  codigoTabela?: string | null;
  tipoItem?: string | null;
  ehMatMedExplicito?: boolean;
  aplicaAcrescimoEm: ContratoAplicaAcrescimo;
}): boolean {
  // Materiais e medicamentos são remunerados via Brasíndice/Simpro, nunca por adicional de 30% de urgência médica
  if (
    params.ehMatMedExplicito === true ||
    itemEhMatMed({ codigoTabela: params.codigoTabela, tipoItem: params.tipoItem })
  ) {
    return false;
  }
  const codigoLimpo = String(params.codigoItem ?? "").replace(/\D/g, "");
  if (params.aplicaAcrescimoEm === "consultas_ps") {
    return codigoLimpo.startsWith("10101");
  }
  if (params.aplicaAcrescimoEm === "honorarios_e_sadt") {
    const tipo = String(params.tipoItem ?? "").toLowerCase();
    return !tipo.includes("diaria") && !tipo.includes("diária") && !tipo.includes("taxa");
  }
  return true;
}

export function verificarElegibilidadeAcrescimoUrgencia(
  params: {
    codigoItem?: string | null;
    codigoTabela?: string | null;
    tipoItem?: string | null;
    ehMatMedExplicito?: boolean;
    dataExecucao?: string | null;
    metadados?: MetadadosXmlTissItem | null;
  },
  regra: RegraAuditoriaContratoConfig
): {
  elegivel: boolean;
  motivo: string | null;
  fatorEsperado: number;
} {
  const pct = Number(regra.percentualAcrescimoUrgencia) || 0;
  const fatorEsperado = Number(new Decimal(1).plus(new Decimal(pct).div(100)).toDecimalPlaces(4).toString());
  if (regra.permiteAcrescimoUrgencia !== "sim" || pct <= 0) {
    return { elegivel: false, motivo: null, fatorEsperado: 1 };
  }

  const escopoOk = itemElegivelPorEscopoAcrescimo({
    codigoItem: params.codigoItem,
    codigoTabela: params.codigoTabela ?? params.metadados?.codigoTabela,
    tipoItem: params.tipoItem ?? params.metadados?.tipoItem,
    ehMatMedExplicito: params.ehMatMedExplicito,
    aplicaAcrescimoEm: regra.aplicaAcrescimoEm,
  });
  if (!escopoOk) {
    return { elegivel: false, motivo: null, fatorEsperado };
  }

  const motivos: string[] = [];
  const carater = String(params.metadados?.caraterAtendimento ?? "").trim();
  if (carater === "2") {
    motivos.push("Caráter Urgência/Emergência (TISS 2)");
  }
  const horaInicial = params.metadados?.horaInicial;
  if (horaInicial && estaNoHorarioNoturno(horaInicial, regra.horaInicioNoturno, regra.horaFimNoturno)) {
    motivos.push(`Horário Noturno (${horaInicial} na janela ${regra.horaInicioNoturno}-${regra.horaFimNoturno})`);
  }
  const dataExec = params.dataExecucao ?? params.metadados?.dataFinalFaturamento;
  if (regra.horarioEspecialFds === "sim" && dataExec && ehFimDeSemanaIso(dataExec)) {
    motivos.push(`Final de semana (${normalizarDataExecucao(dataExec)})`);
  }

  if (motivos.length === 0) {
    return { elegivel: false, motivo: null, fatorEsperado };
  }
  return {
    elegivel: true,
    motivo: motivos.join(" + "),
    fatorEsperado,
  };
}

export function avaliarPrazoEnvioTiss(params: {
  dataReferenciaAltaOuExecucao?: string | null;
  dataEnvioEfetiva?: string | null;
  regra: RegraAuditoriaContratoConfig;
}): AvaliacaoPrazoEnvioResultado | null {
  const { regra } = params;
  if (regra.prazoEnvioDias === null || regra.prazoEnvioDias <= 0) return null;
  const dataBase = normalizarDataExecucao(params.dataReferenciaAltaOuExecucao);
  const dataEnvio = normalizarDataExecucao(params.dataEnvioEfetiva);
  if (!dataBase || !dataEnvio) return null;

  const dias = diferencaDiasIso(dataBase, dataEnvio);
  if (dias === null) return null;
  const diasAposAlta = Math.max(0, dias);
  const prazoMax = regra.prazoEnvioDias;
  const limitePreventivo = Math.max(
    1,
    Math.floor((prazoMax * (regra.alertaPreventivoPercentual || 80)) / 100)
  );

  if (diasAposAlta > prazoMax) {
    return {
      status: "fora_prazo",
      diasAposAlta,
      prazoMaximoDias: prazoMax,
      dataBaseReferencia: dataBase,
      dataEnvioComparada: dataEnvio,
      mensagem: `Envio fora do prazo contratual: ${diasAposAlta} dia(s) após alta/execução (${dataBase} -> ${dataEnvio}; limite do contrato: ${prazoMax} dias).`,
    };
  }
  if (diasAposAlta >= limitePreventivo) {
    return {
      status: "alerta_preventivo",
      diasAposAlta,
      prazoMaximoDias: prazoMax,
      dataBaseReferencia: dataBase,
      dataEnvioComparada: dataEnvio,
      mensagem: `Atenção preventiva de prazo: ${diasAposAlta}/${prazoMax} dia(s) decorridos entre alta/execução (${dataBase}) e envio (${dataEnvio}).`,
    };
  }
  return {
    status: "dentro_prazo",
    diasAposAlta,
    prazoMaximoDias: prazoMax,
    dataBaseReferencia: dataBase,
    dataEnvioComparada: dataEnvio,
    mensagem: `Dentro do prazo contratual (${diasAposAlta}/${prazoMax} dias).`,
  };
}

export function margemContratoPorFonte(
  fonte: CatalogoFonte,
  regra: RegraAuditoriaContratoConfig
): number {
  if (fonte === "simpro") return Number(regra.simproMargemDeflator) || 0;
  if (fonte === "tnumm") return Number(regra.tnummMargemDeflator) || 0;
  return Number(regra.brasindiceMargemDeflator) || 0;
}

export function baseContratoPorFonte(
  fonte: CatalogoFonte,
  regra: RegraAuditoriaContratoConfig
): ContratoFonteBasePreco {
  if (fonte === "simpro") return regra.simproBasePreco ?? regra.matMedBasePreco;
  if (fonte === "tnumm") return regra.tnummBasePreco ?? regra.matMedBasePreco;
  return regra.brasindiceBasePreco ?? regra.matMedBasePreco;
}

const restritoTabelaPropriaPorMapa = new WeakMap<
  Map<string, ReferenciaPrecoResolvida>,
  Set<string>
>();
const modoPorMapaReferencias = new WeakMap<
  Map<string, ReferenciaPrecoResolvida>,
  TipoTabelaMatMedConvenio
>();

function parsearChaveReferenciaMatMed(chave: string): {
  codigo: string;
  dataIso: string;
  fonte: CatalogoFonte | "";
} | null {
  const ultimo = chave.lastIndexOf("::");
  if (ultimo < 0) return null;
  const penultimo = chave.lastIndexOf("::", ultimo - 1);
  if (penultimo < 0) return null;
  const codigo = chave.slice(0, penultimo);
  const dataIso = chave.slice(penultimo + 2, ultimo);
  const fonte = chave.slice(ultimo + 2).trim() as CatalogoFonte | "";
  if (!codigo || !dataIso) return null;
  return { codigo, dataIso, fonte };
}

function resolverFonteAlvoItem(
  modo: TipoTabelaMatMedConvenio | undefined,
  codigoTabela?: string | null,
  tipoItem?: string | null,
  ehMatMedExplicito?: boolean
): CatalogoFonte | undefined {
  const ehMatMed = itemPertenceAoUniversoMatMed({
    codigoTabela,
    tipoItem,
    ehMatMedExplicito,
  });
  if (!ehMatMed) {
    return undefined;
  }
  if (modo === "somente_simpro") return "simpro";
  if (modo === "somente_brasindice") return "brasindice";
  return inferirFontePorCodigoTabelaTiss(codigoTabela, tipoItem);
}

function registrarRestritoTabelaPropriaNoMapa(
  mapa: Map<string, ReferenciaPrecoResolvida>,
  chave: string
): void {
  let set = restritoTabelaPropriaPorMapa.get(mapa);
  if (!set) {
    set = new Set<string>();
    restritoTabelaPropriaPorMapa.set(mapa, set);
  }
  set.add(chave);
  const parsed = parsearChaveReferenciaMatMed(chave);
  if (parsed) {
    set.add(`${parsed.codigo}::${parsed.dataIso}::brasindice`);
    set.add(`${parsed.codigo}::${parsed.dataIso}::`);
  }
}

export function mesclarMapasReferenciasMatMed(
  destino: Map<string, ReferenciaPrecoResolvida>,
  origem: Map<string, ReferenciaPrecoResolvida>
): void {
  for (const [chave, ref] of Array.from(origem.entries())) {
    destino.set(chave, ref);
  }
  const modoOrigem = modoPorMapaReferencias.get(origem);
  if (modoOrigem) {
    modoPorMapaReferencias.set(destino, modoOrigem);
  }
  const restritosOrigem = restritoTabelaPropriaPorMapa.get(origem);
  if (restritosOrigem && restritosOrigem.size > 0) {
    let setDest = restritoTabelaPropriaPorMapa.get(destino);
    if (!setDest) {
      setDest = new Set<string>();
      restritoTabelaPropriaPorMapa.set(destino, setDest);
    }
    for (const chave of Array.from(restritosOrigem.values())) {
      setDest.add(chave);
    }
  }
}

export function itemRestritoRoteadoTabelaPropria(
  mapa: Map<string, ReferenciaPrecoResolvida> | undefined,
  params: {
    codigoItem: string;
    dataExecucao?: string | null;
    codigoTabela?: string | null;
    tipoItem?: string | null;
  }
): boolean {
  if (!mapa) return false;
  const set = restritoTabelaPropriaPorMapa.get(mapa);
  if (!set || set.size === 0) return false;
  const cod = String(params.codigoItem ?? "").trim();
  const dataIso = normalizarDataExecucao(params.dataExecucao);
  if (!cod || !dataIso) return false;
  const modoMapa = modoPorMapaReferencias.get(mapa);
  const fontePref = resolverFonteAlvoItem(modoMapa, params.codigoTabela, params.tipoItem, true);
  if (fontePref && fontePref !== "brasindice") {
    return false;
  }
  return (
    set.has(`${cod}::${dataIso}::brasindice`) ||
    set.has(`${cod}::${dataIso}::`)
  );
}

export interface DecisaoFonteMatMedResultado {
  origemEscolhida: "tabela_portal" | "catalogo_matmed" | "nenhuma";
  referencia?: ReferenciaPrecoResolvida;
  exigeCatalogoSemFallback: boolean;
  direcionadoTabelaPropria: boolean;
}

/**
 * Informa se a regra permite consultar a Tabela Própria do Portal para este item
 * (antes ou depois da consulta ao catálogo Brasíndice/Simpro/TNUMM).
 */
export function podeConsultarTabelaPropriaParaItem(params: {
  regra: RegraAuditoriaContratoConfig;
  codigoTabela?: string | null;
  tipoItem?: string | null;
  restritoRoteadoTabelaPropria?: boolean;
  ehMatMedExplicito?: boolean;
}): boolean {
  const ehMatMed = itemPertenceAoUniversoMatMed({
    codigoTabela: params.codigoTabela,
    tipoItem: params.tipoItem,
    ehMatMedExplicito: params.ehMatMedExplicito,
  });
  if (!ehMatMed) return true;
  const modo = params.regra.tipoTabelaMatMed ?? "hibrida";
  if (modo === "tabela_propria" || modo === "hibrida") return true;
  if (params.restritoRoteadoTabelaPropria) return true;
  const fonteInferida = resolverFonteAlvoItem(modo, params.codigoTabela, params.tipoItem, true);
  if (fonteInferida && baseContratoPorFonte(fonteInferida, params.regra) === "tabela_propria") {
    return true;
  }
  return false;
}

/**
 * Decisão única e canônica de fonte MAT/MED compartilhada por todos os consumidores
 * (Auditoria de Contrato/XML, Esteira Ambulatorial e Demonstrativo/Glosas em lote e individual).
 */
export function decidirFonteMatMedItem(params: {
  tabelaPortal?: ReferenciaPrecoResolvida;
  catalogoMatMed?: ReferenciaPrecoResolvida;
  restritoRoteadoTabelaPropria?: boolean;
  regra: RegraAuditoriaContratoConfig;
  codigoTabela?: string | null;
  tipoItem?: string | null;
  ehMatMedExplicito?: boolean;
}): DecisaoFonteMatMedResultado {
  const ehMatMed = itemPertenceAoUniversoMatMed({
    codigoTabela: params.codigoTabela,
    tipoItem: params.tipoItem,
    ehMatMedExplicito: params.ehMatMedExplicito,
    possuiCatalogoMatMed: Boolean(params.catalogoMatMed),
  });
  if (!ehMatMed) {
    return {
      origemEscolhida: params.tabelaPortal ? "tabela_portal" : "nenhuma",
      referencia: params.tabelaPortal,
      exigeCatalogoSemFallback: false,
      direcionadoTabelaPropria: false,
    };
  }

  const modo = params.regra.tipoTabelaMatMed ?? "hibrida";
  if (modo === "tabela_propria") {
    return {
      origemEscolhida: params.tabelaPortal ? "tabela_portal" : "nenhuma",
      referencia: params.tabelaPortal,
      exigeCatalogoSemFallback: false,
      direcionadoTabelaPropria: true,
    };
  }

  const fonteInferidaExplicitamente = resolverFonteAlvoItem(
    modo,
    params.codigoTabela,
    params.tipoItem,
    true
  );

  if (
    fonteInferidaExplicitamente &&
    baseContratoPorFonte(fonteInferidaExplicitamente, params.regra) === "tabela_propria"
  ) {
    return {
      origemEscolhida: params.tabelaPortal ? "tabela_portal" : "nenhuma",
      referencia: params.tabelaPortal,
      exigeCatalogoSemFallback: false,
      direcionadoTabelaPropria: true,
    };
  }

  if (params.restritoRoteadoTabelaPropria) {
    return {
      origemEscolhida: params.tabelaPortal ? "tabela_portal" : "nenhuma",
      referencia: params.tabelaPortal,
      exigeCatalogoSemFallback: false,
      direcionadoTabelaPropria: true,
    };
  }

  const filtrarCatalogo = (
    ref?: ReferenciaPrecoResolvida
  ): ReferenciaPrecoResolvida | undefined => {
    if (!ref) return undefined;
    if (
      fonteInferidaExplicitamente &&
      ref.catalogoFonte &&
      ref.catalogoFonte !== fonteInferidaExplicitamente
    ) {
      return undefined;
    }
    if (ref.catalogoFonte) {
      const baseCatalogo = baseContratoPorFonte(ref.catalogoFonte, params.regra);
      if (baseCatalogo === "tabela_propria" || baseCatalogo === "nao_aplica") {
        return undefined;
      }
    }
    if (modo === "somente_brasindice" && ref.catalogoFonte && ref.catalogoFonte !== "brasindice") {
      return undefined;
    }
    if (modo === "somente_simpro" && ref.catalogoFonte && ref.catalogoFonte !== "simpro") {
      return undefined;
    }
    if (
      modo === "brasindice_simpro" &&
      ref.catalogoFonte &&
      ref.catalogoFonte !== "brasindice" &&
      ref.catalogoFonte !== "simpro"
    ) {
      return undefined;
    }
    return ref;
  };

  const catalogoPermitido = filtrarCatalogo(params.catalogoMatMed);

  if (modo === "brasindice_simpro" || modo === "somente_brasindice" || modo === "somente_simpro") {
    if (catalogoPermitido) {
      return {
        origemEscolhida: "catalogo_matmed",
        referencia: catalogoPermitido,
        exigeCatalogoSemFallback: false,
        direcionadoTabelaPropria: false,
      };
    }
    return {
      origemEscolhida: "nenhuma",
      referencia: undefined,
      exigeCatalogoSemFallback: true,
      direcionadoTabelaPropria: false,
    };
  }

  // Modo híbrido
  const escolhida =
    params.regra.priorizarTabelaFixaSobreCatalogo === "nao"
      ? (catalogoPermitido ?? params.tabelaPortal)
      : (params.tabelaPortal ?? catalogoPermitido);

  return {
    origemEscolhida: escolhida
      ? escolhida.origem === "catalogo_matmed"
        ? "catalogo_matmed"
        : "tabela_portal"
      : "nenhuma",
    referencia: escolhida,
    exigeCatalogoSemFallback: false,
    direcionadoTabelaPropria: false,
  };
}

/**
 * Resolve referências temporais no catálogo Brasíndice/Simpro/TNUMM aplicando
 * exatamente a base (PF/PMC/PMVG) e a margem/deflator específica de cada fonte no contrato,
 * incluindo a exceção contratual para Restrito Hospitalar no Brasíndice PMC.
 */
export async function resolverReferenciasMatMedParaItens(
  db: any,
  params: {
    estabelecimentoId: number;
    regra: RegraAuditoriaContratoConfig;
    itens: Array<{
      codigoItem: string;
      dataExecucao: string;
      codigoTabela?: string | null;
      tipoItem?: string | null;
    }>;
  }
): Promise<Map<string, ReferenciaPrecoResolvida>> {
  const resultado = new Map<string, ReferenciaPrecoResolvida>();
  if (!db || typeof db.select !== "function" || params.itens.length === 0) {
    return resultado;
  }

  const modoMatMed = params.regra.tipoTabelaMatMed ?? "hibrida";
  modoPorMapaReferencias.set(resultado, modoMatMed);
  if (modoMatMed === "tabela_propria") {
    return resultado;
  }

  const fontesModo: CatalogoFonte[] =
    modoMatMed === "somente_brasindice"
      ? ["brasindice"]
      : modoMatMed === "somente_simpro"
        ? ["simpro"]
        : modoMatMed === "brasindice_simpro"
          ? ["brasindice", "simpro"]
          : ["brasindice", "simpro", "tnumm"];

  const fontesAtivasNoContrato = fontesModo.filter((fonte) => {
    const baseFonte = baseContratoPorFonte(fonte, params.regra);
    return baseFonte !== "tabela_propria" && baseFonte !== "nao_aplica";
  });

  if (fontesAtivasNoContrato.length === 0) {
    return resultado;
  }

  const fontesAtivasSet = new Set<CatalogoFonte>(fontesAtivasNoContrato);
  const fontesPermitidas: CatalogoFonte[] | undefined =
    modoMatMed === "hibrida" && fontesAtivasNoContrato.length === 3
      ? undefined
      : fontesAtivasNoContrato;

  const pedidosCatalogo = params.itens
    .map((it) => {
      const dataIso = normalizarDataExecucao(it.dataExecucao);
      const cod = String(it.codigoItem ?? "").trim();
      if (!cod || !dataIso) return null;
      const fontePref = resolverFonteAlvoItem(modoMatMed, it.codigoTabela, it.tipoItem, true);
      // Nunca consulta catálogo para itens cuja fonte explícita está configurada como Tabela Própria ou Não aplica
      // (evita contaminação cruzada em códigos coincidentes entre Simpro e Brasíndice).
      if (fontePref && !fontesAtivasSet.has(fontePref)) {
        return null;
      }
      return {
        codigoItem: cod,
        dataExecucao: dataIso,
        codigoTabela: it.codigoTabela ?? null,
        tipoDespesa: it.tipoItem ?? null,
        fontePreferencial: fontePref,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (pedidosCatalogo.length === 0) return resultado;

  const refsBrutas = await buscarReferenciasMatMedPorItens(db, {
    estabelecimentoId: params.estabelecimentoId,
    fontesPermitidas,
    itens: pedidosCatalogo,
    basePreco: "auto",
    fatorConversaoPercentual: 100,
    margemOuDeflatorPercentual: 0,
  });

  const aplicarMargemContrato = (
    chave: string,
    ref: ItemCalculoReferencia
  ): ReferenciaPrecoResolvida | null => {
    const parsedChave = parsearChaveReferenciaMatMed(chave);
    const fonteSolicitada = parsedChave?.fonte ?? "";
    if (fonteSolicitada && ref.item.fonte !== fonteSolicitada) {
      return null;
    }

    const baseFonte = baseContratoPorFonte(ref.item.fonte, params.regra);
    if (baseFonte === "tabela_propria" || baseFonte === "nao_aplica") {
      return null;
    }

    let baseEfetiva: ContratoMatMedBase = baseFonte;
    let margem = margemContratoPorFonte(ref.item.fonte, params.regra);
    let aplicouRegraRestrito = false;

    if (
      ref.item.fonte === "brasindice" &&
      ref.item.restritoHospitalar === "sim" &&
      baseFonte === "pmc"
    ) {
      const baseRestrito = params.regra.brasindiceRestritoBasePreco;
      if (baseRestrito === "tabela_propria") {
        registrarRestritoTabelaPropriaNoMapa(resultado, chave);
        return null;
      }
      if (baseRestrito === "pf" || baseRestrito === "pmvg") {
        baseEfetiva = baseRestrito;
        margem = Number(params.regra.brasindiceRestritoMargemDeflator ?? 0) || 0;
        aplicouRegraRestrito = true;
      }
    }

    const calc = calcularValorUnitarioReferenciaMatMed(ref.item, {
      basePreco: baseEfetiva,
      fatorConversaoPercentual: 100,
      margemOuDeflatorPercentual: margem,
    });
    if (!calc) return null;
    const sinal = margem > 0 ? `+${margem}%` : margem < 0 ? `${margem}%` : "0%";
    const labelFonte =
      ref.item.fonte === "brasindice"
        ? "Brasíndice"
        : ref.item.fonte === "simpro"
          ? "Simpro"
          : "TNUMM";
    const sufixoRestrito = aplicouRegraRestrito ? " [Restrito Hosp.]" : "";
    return {
      origem: "catalogo_matmed",
      valorUnitarioBase: round4(calc.valorUnitarioCalculado),
      descricao: ref.item.descricao,
      fonteTexto: `${labelFonte} Ed. ${ref.item.edicao} (${calc.baseUtilizada.toUpperCase()} ${sinal}${sufixoRestrito}; vigência ${normalizarDataExecucao(ref.item.vigenciaInicio)})`,
      catalogoFonte: ref.item.fonte,
      edicaoCatalogo: ref.item.edicao,
      baseUtilizada: calc.baseUtilizada,
      margemAplicadaPercentual: margem,
    };
  };

  for (const [chave, ref] of Array.from(refsBrutas.entries())) {
    const resolvida = aplicarMargemContrato(chave, ref);
    if (resolvida) {
      resultado.set(chave, resolvida);
      const parsedChave = parsearChaveReferenciaMatMed(chave);
      if (parsedChave) {
        const chaveSemFonte = `${parsedChave.codigo}::${parsedChave.dataIso}::`;
        if (!resultado.has(chaveSemFonte)) {
          resultado.set(chaveSemFonte, resolvida);
        }
      }
    }
  }
  return resultado;
}

export function buscarReferenciaMatMedNoMapa(
  mapa: Map<string, ReferenciaPrecoResolvida>,
  params: {
    codigoItem: string;
    dataExecucao?: string | null;
    codigoTabela?: string | null;
    tipoItem?: string | null;
  }
): ReferenciaPrecoResolvida | undefined {
  const cod = String(params.codigoItem ?? "").trim();
  const dataIso = normalizarDataExecucao(params.dataExecucao);
  if (!cod || !dataIso) return undefined;
  const modoMapa = modoPorMapaReferencias.get(mapa);
  const fontePref = resolverFonteAlvoItem(modoMapa, params.codigoTabela, params.tipoItem, true);
  if (fontePref) {
    const exata = mapa.get(`${cod}::${dataIso}::${fontePref}`);
    if (exata) return exata;
    const semFonte = mapa.get(`${cod}::${dataIso}::`);
    return semFonte && (!semFonte.catalogoFonte || semFonte.catalogoFonte === fontePref)
      ? semFonte
      : undefined;
  }
  return mapa.get(`${cod}::${dataIso}::`);
}

function selecionarFonteBaseItem(params: {
  tabelaPortal?: ReferenciaPrecoResolvida;
  catalogoMatMed?: ReferenciaPrecoResolvida;
  restritoRoteadoTabelaPropria?: boolean;
  regra: RegraAuditoriaContratoConfig;
  codigoTabela?: string | null;
  tipoItem?: string | null;
  ehMatMedExplicito?: boolean;
}): ReferenciaPrecoResolvida | undefined {
  return decidirFonteMatMedItem(params).referencia;
}

export function avaliarItemXmlContraRegraContratual(params: {
  codigoItem: string;
  descricaoItem: string;
  quantidade: number;
  valorUnitarioXml: number;
  valorTotalXml: number;
  dataExecucao?: string | null;
  senha?: string | null;
  tipoItem?: string | null;
  tabelaPortal?: ReferenciaPrecoResolvida;
  catalogoMatMed?: ReferenciaPrecoResolvida;
  restritoRoteadoTabelaPropria?: boolean;
  ehMatMedExplicito?: boolean;
  metadadosTiss?: MetadadosXmlTissItem | null;
  regra: RegraAuditoriaContratoConfig;
  dataEnvioFallback?: string | null;
}): AvaliacaoItemXmlResultado {
  const qtd = Number(params.quantidade);
  if (!Number.isFinite(qtd) || qtd <= 0) throw new Error("Quantidade contratual deve ser positiva");
  const totalXmlDec = new Decimal(params.valorTotalXml || 0);
  const baseSelecionada = selecionarFonteBaseItem({
    tabelaPortal: params.tabelaPortal,
    catalogoMatMed: params.catalogoMatMed,
    restritoRoteadoTabelaPropria: params.restritoRoteadoTabelaPropria,
    regra: params.regra,
    codigoTabela: params.metadadosTiss?.codigoTabela,
    tipoItem: params.tipoItem ?? params.metadadosTiss?.tipoItem,
    ehMatMedExplicito: params.ehMatMedExplicito,
  });

  const elegibilidadeUrgencia = verificarElegibilidadeAcrescimoUrgencia(
    {
      codigoItem: params.codigoItem,
      codigoTabela: params.metadadosTiss?.codigoTabela,
      tipoItem: params.tipoItem ?? params.metadadosTiss?.tipoItem,
      ehMatMedExplicito: params.ehMatMedExplicito,
      dataExecucao: params.dataExecucao,
      metadados: params.metadadosTiss,
    },
    params.regra
  );

  const dataBasePrazo =
    params.metadadosTiss?.dataFinalFaturamento ?? params.dataExecucao ?? null;
  const dataEnvioPrazo =
    params.metadadosTiss?.dataRegistroTransacao ?? params.dataEnvioFallback ?? null;
  const prazoEnvio = avaliarPrazoEnvioTiss({
    dataReferenciaAltaOuExecucao: dataBasePrazo,
    dataEnvioEfetiva: dataEnvioPrazo,
    regra: params.regra,
  });

  const reducaoXml =
    params.metadadosTiss?.reducaoAcrescimo !== null &&
    params.metadadosTiss?.reducaoAcrescimo !== undefined
      ? Number(params.metadadosTiss.reducaoAcrescimo)
      : null;

  let valorUnitarioContrato: number | null = null;
  let valorTotalContrato: number | null = null;
  let diferencaTotal = 0;
  let statusCobranca: AvaliacaoItemXmlResultado["statusCobranca"] = "sem_tabela";
  let acrescimoUrgenciaAplicado = false;
  let oportunidadeAcrescimoUrgencia = false;
  let valorOportunidadeAcrescimo = 0;
  const alertas: string[] = [];

  if (baseSelecionada) {
    const unitBaseDec = new Decimal(baseSelecionada.valorUnitarioBase);
    const totalBaseDec = unitBaseDec.mul(qtd);

    if (elegibilidadeUrgencia.elegivel) {
      const fatorDec = new Decimal(elegibilidadeUrgencia.fatorEsperado);
      const unitUrgDec = unitBaseDec.mul(fatorDec);
      const totalUrgDec = unitUrgDec.mul(qtd);
      const totalBaseNum = round2(totalBaseDec);
      const totalUrgNum = round2(totalUrgDec);
      const totalXmlNum = round2(totalXmlDec);

      const fatorXmlCobrado =
        reducaoXml !== null && Number.isFinite(reducaoXml) ? reducaoXml : null;
      const aplicouFatorNoXml =
        fatorXmlCobrado !== null && fatorXmlCobrado >= elegibilidadeUrgencia.fatorEsperado - 0.02;

      if (Math.abs(totalXmlNum - totalUrgNum) <= 0.05 || (aplicouFatorNoXml && totalXmlNum >= totalUrgNum - 0.05)) {
        // Urgência faturada conforme contrato: evita falso positivo de "acima_contrato"
        acrescimoUrgenciaAplicado = true;
        valorUnitarioContrato = round2(unitUrgDec);
        valorTotalContrato = totalUrgNum;
        diferencaTotal = round2(totalXmlDec.minus(valorTotalContrato));
        if (Math.abs(diferencaTotal) <= 0.05) {
          statusCobranca = "conforme";
          diferencaTotal = 0;
          alertas.push(
            `Acréscimo de urgência/horário especial (+${params.regra.percentualAcrescimoUrgencia}% — ${elegibilidadeUrgencia.motivo}) faturado em conformidade com o contrato.`
          );
        } else {
          statusCobranca = "acima_contrato";
          alertas.push(
            `Cobrado R$ ${diferencaTotal.toFixed(2)} acima mesmo após acréscimo de urgência (+${params.regra.percentualAcrescimoUrgencia}%); risco de glosa.`
          );
        }
      } else if (totalXmlNum <= totalBaseNum + 0.05 && (!fatorXmlCobrado || fatorXmlCobrado <= 1.01)) {
        // Omissão do hospital: atendimento elegível faturado no valor base sem o adicional contratual
        oportunidadeAcrescimoUrgencia = true;
        valorUnitarioContrato = round2(unitUrgDec);
        valorTotalContrato = totalUrgNum;
        const ganhoUrgencia = Decimal.max(0, totalUrgDec.minus(Decimal.max(totalXmlDec, totalBaseDec)));
        const adicionalFaltante = totalXmlNum + 0.05 < totalBaseNum
          ? totalUrgDec.minus(totalBaseDec)
          : totalUrgDec.minus(totalXmlDec);
        valorOportunidadeAcrescimo = round2(Decimal.max(ganhoUrgencia, adicionalFaltante));
        diferencaTotal = round2(totalXmlDec.minus(valorTotalContrato));
        statusCobranca = "subfaturado";
        alertas.push(
          `Oportunidade: ${elegibilidadeUrgencia.motivo} elegível a acréscimo contratual (+${params.regra.percentualAcrescimoUrgencia}% = R$ ${valorOportunidadeAcrescimo.toFixed(2)}) NÃO cobrado no XML.`
        );
      } else {
        valorUnitarioContrato = round2(unitUrgDec);
        valorTotalContrato = totalUrgNum;
        diferencaTotal = round2(totalXmlDec.minus(valorTotalContrato));
        if (totalXmlNum + 0.05 < valorTotalContrato) {
          statusCobranca = "subfaturado";
          if (!fatorXmlCobrado || fatorXmlCobrado <= 1.01) {
            oportunidadeAcrescimoUrgencia = true;
            valorOportunidadeAcrescimo = round2(Decimal.max(0, totalUrgDec.minus(totalXmlDec)));
          }
          alertas.push(
            `Cobrado R$ ${Math.abs(diferencaTotal).toFixed(2)} A MENOR considerando acréscimo contratual de urgência (+${params.regra.percentualAcrescimoUrgencia}%).`
          );
        } else if (totalXmlNum > valorTotalContrato + 0.05) {
          statusCobranca = "acima_contrato";
          alertas.push(
            `Cobrado R$ ${diferencaTotal.toFixed(2)} ACIMA do teto contratual (mesmo com adicional de +${params.regra.percentualAcrescimoUrgencia}%).`
          );
        } else {
          statusCobranca = "conforme";
          acrescimoUrgenciaAplicado = true;
        }
      }
    } else {
      valorUnitarioContrato = round2(unitBaseDec);
      valorTotalContrato = round2(totalBaseDec);
      diferencaTotal = round2(totalXmlDec.minus(valorTotalContrato));

      if (totalXmlDec.plus(0.05).lt(valorTotalContrato)) {
        statusCobranca = "subfaturado";
        alertas.push(
          `Cobrado R$ ${Math.abs(diferencaTotal).toFixed(2)} A MENOR no XML do que o valor pactuado (${baseSelecionada.origem === "catalogo_matmed" ? baseSelecionada.fonteTexto : `R$ ${valorUnitarioContrato.toFixed(2)}/un.`}).`
        );
      } else if (totalXmlDec.gt(new Decimal(valorTotalContrato).plus(0.05))) {
        statusCobranca = "acima_contrato";
        const extraUrgenciaNaoPermitida =
          params.regra.permiteAcrescimoUrgencia === "nao" &&
          ((reducaoXml !== null && reducaoXml > 1.01) ||
            params.metadadosTiss?.caraterAtendimento === "2")
            ? " (contrato não autoriza acréscimo de urgência/horário especial)"
            : "";
        alertas.push(
          `Cobrado R$ ${diferencaTotal.toFixed(2)} ACIMA da referência vigente (R$ ${valorUnitarioContrato.toFixed(2)}/un.)${extraUrgenciaNaoPermitida}; risco de glosa.`
        );
      } else {
        statusCobranca = "conforme";
      }
    }
  } else {
    // Mesmo sem preço cadastrado em tabelas_preco/catálogo, detectar omissão de acréscimo pelo fator TISS
    if (
      elegibilidadeUrgencia.elegivel &&
      totalXmlDec.gt(0) &&
      (reducaoXml === null || reducaoXml <= 1.01)
    ) {
      oportunidadeAcrescimoUrgencia = true;
      valorOportunidadeAcrescimo = round2(
        totalXmlDec.mul(params.regra.percentualAcrescimoUrgencia).div(100)
      );
      alertas.push(
        `Oportunidade: ${elegibilidadeUrgencia.motivo} elegível a acréscimo contratual (+${params.regra.percentualAcrescimoUrgencia}% ≈ R$ ${valorOportunidadeAcrescimo.toFixed(2)}) sem indicação de fator no XML (item sem preço base em tabela).`
      );
    }
  }

  if (prazoEnvio && prazoEnvio.status !== "dentro_prazo") {
    alertas.push(prazoEnvio.mensagem);
  }
  if (!params.senha && statusCobranca === "conforme" && alertas.length === 0) {
    alertas.push("Guia sem senha/autorização informada no XML; conferir exigência contratual.");
  }

  return {
    valorUnitarioContrato,
    valorTotalContrato,
    diferencaTotal,
    statusCobranca,
    fontePreco: baseSelecionada?.fonteTexto ?? null,
    origemPreco: baseSelecionada?.origem ?? null,
    alertaRegra: alertas.length > 0 ? alertas.join(" | ") : null,
    acrescimoUrgenciaElegivel: elegibilidadeUrgencia.elegivel,
    acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
    acrescimoUrgenciaAplicado,
    oportunidadeAcrescimoUrgencia,
    valorOportunidadeAcrescimo,
    prazoEnvio,
  };
}

const REGEX_GLOSA_PRAZO =
  /fora\s*(?:do|de)\s*prazo|intempestiv|prazo\s*(?:de\s*)?(?:envio|apresenta[çc][ãa]o|faturamento|entrega)|entrega\s*tardia|ap[óo]s\s*(?:o\s*)?prazo|\b(?:1005|3001|5001)\b/i;

const REGEX_GLOSA_URGENCIA =
  /acr[ée]scimo|urg[êe]ncia|emerg[êe]ncia|hor[áa]rio\s*(?:noturno|especial)|noturno|final\s*de\s*semana|plant[ãa]o|adicional\s*(?:de\s*)?urg/i;

export function avaliarGlosaContraRegraContratual(params: {
  codigoItem: string;
  descricaoItem: string;
  numeroGuia: string;
  quantidade: number;
  valorFaturado: number;
  valorPago: number;
  valorGlosa: number;
  dataExecucao?: string | null;
  codigoGlosa?: string | null;
  motivoGlosa?: string | null;
  refContrato: string;
  docRef: string;
  prazoRecursoGlosa: string;
  tabelaPortal?: ReferenciaPrecoResolvida;
  catalogoMatMed?: ReferenciaPrecoResolvida;
  restritoRoteadoTabelaPropria?: boolean;
  ehMatMedExplicito?: boolean;
  metadadosTiss?: MetadadosXmlTissItem | null;
  regra: RegraAuditoriaContratoConfig;
}): AvaliacaoGlosaContratualResultado {
  const qtd = Number(params.quantidade);
  if (!Number.isFinite(qtd) || qtd <= 0) throw new Error("Quantidade contratual deve ser positiva");
  const vFaturado = Number(params.valorFaturado) || 0;
  const vPago = Number(params.valorPago) || 0;
  const vGlosa = Number(params.valorGlosa) || 0;

  const baseSelecionada = selecionarFonteBaseItem({
    tabelaPortal: params.tabelaPortal,
    catalogoMatMed: params.catalogoMatMed,
    restritoRoteadoTabelaPropria: params.restritoRoteadoTabelaPropria,
    regra: params.regra,
    codigoTabela: params.metadadosTiss?.codigoTabela,
    tipoItem: params.metadadosTiss?.tipoItem,
    ehMatMedExplicito: params.ehMatMedExplicito,
  });

  const elegibilidadeUrgencia = verificarElegibilidadeAcrescimoUrgencia(
    {
      codigoItem: params.codigoItem,
      codigoTabela: params.metadadosTiss?.codigoTabela,
      tipoItem: params.metadadosTiss?.tipoItem,
      ehMatMedExplicito: params.ehMatMedExplicito,
      dataExecucao: params.dataExecucao,
      metadados: params.metadadosTiss,
    },
    params.regra
  );

  const prazoEnvio = avaliarPrazoEnvioTiss({
    dataReferenciaAltaOuExecucao:
      params.metadadosTiss?.dataFinalFaturamento ?? params.dataExecucao,
    dataEnvioEfetiva: params.metadadosTiss?.dataRegistroTransacao,
    regra: params.regra,
  });

  const textoMotivo = `${params.codigoGlosa ?? ""} ${params.motivoGlosa ?? ""}`;
  const motivoEhPrazo = REGEX_GLOSA_PRAZO.test(textoMotivo);
  const motivoEhUrgencia = REGEX_GLOSA_URGENCIA.test(textoMotivo);

  let unitContratadoNum: number | null = null;
  let valorContratadoTotal: number | null = null;
  if (baseSelecionada) {
    const unitDec = new Decimal(baseSelecionada.valorUnitarioBase);
    const efetivoUnit = elegibilidadeUrgencia.elegivel
      ? unitDec.mul(elegibilidadeUrgencia.fatorEsperado)
      : unitDec;
    unitContratadoNum = round2(efetivoUnit);
    valorContratadoTotal = round2(efetivoUnit.mul(qtd));
  }

  // 1) Glosa específica de prazo de envio comprovada pelos registros TISS
  if (motivoEhPrazo && prazoEnvio) {
    if (prazoEnvio.status === "fora_prazo") {
      return {
        valorContratadoTabela: valorContratadoTotal,
        fontePreco: baseSelecionada?.fonteTexto ?? null,
        classificacaoContrato: "ajuste_contratual_legitimo",
        valorRecursoSugerido: 0,
        justificativaContratualSugerida: `Glosa de prazo procedente frente ao ${params.refContrato}: a guia ${params.numeroGuia} foi transmitida em ${prazoEnvio.dataEnvioComparada}, totalizando ${prazoEnvio.diasAposAlta} dia(s) após a data de alta/execução (${prazoEnvio.dataBaseReferencia}), superando o limite pactuado de ${prazoEnvio.prazoMaximoDias} dias.`,
        fundamentoRegraTipo: "prazo_envio",
        prazoEnvio,
        acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
      };
    }
    return {
      valorContratadoTabela: valorContratadoTotal,
      fontePreco: baseSelecionada?.fonteTexto ?? null,
      classificacaoContrato: "glosa_indevida_abaixo_contrato",
      valorRecursoSugerido: round2(vGlosa),
      justificativaContratualSugerida: `Contestamos a glosa de intempestividade (R$ ${vGlosa.toFixed(2)}) na Guia ${params.numeroGuia}. Conforme ${params.refContrato}${params.docRef}, o prazo contratual de envio é de ${prazoEnvio.prazoMaximoDias} dia(s), e os registros TISS comprovam execução/alta em ${prazoEnvio.dataBaseReferencia} com transmissão em ${prazoEnvio.dataEnvioComparada} (${prazoEnvio.diasAposAlta} dia(s)), rigorosamente dentro do prazo pactuado.`,
      fundamentoRegraTipo: "prazo_envio",
      prazoEnvio,
      acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
    };
  }

  // 2) Glosa específica de acréscimo de urgência / horário noturno / FDS
  if (motivoEhUrgencia) {
    if (params.regra.permiteAcrescimoUrgencia === "sim") {
      const limiteBaseOuTeto =
        valorContratadoTotal !== null
          ? round2(Math.max(0, Math.min(vGlosa, valorContratadoTotal - vPago)))
          : round2(vGlosa);
      const valorRec = limiteBaseOuTeto > 0 ? limiteBaseOuTeto : round2(vGlosa);
      const detalheMotivo = elegibilidadeUrgencia.motivo
        ? ` (${elegibilidadeUrgencia.motivo})`
        : "";
      const refTab = baseSelecionada ? ` e referência ${baseSelecionada.fonteTexto}` : "";
      return {
        valorContratadoTabela: valorContratadoTotal,
        fontePreco: baseSelecionada?.fonteTexto ?? null,
        classificacaoContrato: "glosa_indevida_abaixo_contrato",
        valorRecursoSugerido: valorRec,
        justificativaContratualSugerida: `Solicitamos a reversão da glosa de R$ ${valorRec.toFixed(2)} sobre o item ${params.codigoItem || "-"} (${params.descricaoItem || "procedimento"}). O ${params.refContrato}${params.docRef} autoriza expressamente o acréscimo de urgência/horário especial de +${params.regra.percentualAcrescimoUrgencia}% (janela noturna ${params.regra.horaInicioNoturno}-${params.regra.horaFimNoturno}${params.regra.horarioEspecialFds === "sim" ? " e finais de semana" : ""})${detalheMotivo}${refTab}, tornando a cobrança devida.`,
        fundamentoRegraTipo: "acrescimo_urgencia",
        prazoEnvio,
        acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
      };
    }

    if (
      valorContratadoTotal !== null &&
      vFaturado > valorContratadoTotal + 0.05 &&
      Math.abs(vPago - valorContratadoTotal) <= 0.05
    ) {
      return {
        valorContratadoTabela: valorContratadoTotal,
        fontePreco: baseSelecionada?.fonteTexto ?? null,
        classificacaoContrato: "ajuste_contratual_legitimo",
        valorRecursoSugerido: 0,
        justificativaContratualSugerida: `Glosa procedente quanto ao adicional de urgência: o ${params.refContrato} não prevê acréscimo para urgência/horário especial e o valor pago (R$ ${vPago.toFixed(2)}) corresponde integralmente ao valor contratado na base (${baseSelecionada?.fonteTexto}).`,
        fundamentoRegraTipo: "acrescimo_urgencia",
        prazoEnvio,
        acrescimoUrgenciaMotivo: null,
      };
    }
  }

  // 3) Confronto padrão com referência contratual (Tabela Portal OU Catálogo Mat/Med Brasíndice/Simpro)
  if (valorContratadoTotal !== null && baseSelecionada) {
    const tipoFundamento: AvaliacaoGlosaContratualResultado["fundamentoRegraTipo"] =
      baseSelecionada.origem === "catalogo_matmed"
        ? "matmed_catalogo"
        : elegibilidadeUrgencia.elegivel
          ? "acrescimo_urgencia"
          : "preco_tabela";
    const infoUrgencia = elegibilidadeUrgencia.elegivel
      ? `, já contemplando acréscimo contratual de urgência (+${params.regra.percentualAcrescimoUrgencia}% por ${elegibilidadeUrgencia.motivo})`
      : "";

    if (vPago + 0.05 < valorContratadoTotal) {
      const valorRec = round2(Math.max(0, Math.min(vGlosa, valorContratadoTotal - vPago)));
      return {
        valorContratadoTabela: valorContratadoTotal,
        fontePreco: baseSelecionada.fonteTexto,
        classificacaoContrato: "glosa_indevida_abaixo_contrato",
        valorRecursoSugerido: valorRec,
        justificativaContratualSugerida: `Solicitamos a reversão da glosa e o pagamento complementar de R$ ${valorRec.toFixed(2)} referente ao item ${params.codigoItem || "-"} (${params.descricaoItem || baseSelecionada.descricao || "item"}). Conforme ${params.refContrato}${params.docRef} e referência vigente (${baseSelecionada.fonteTexto})${infoUrgencia}, o valor unitário pactuado é de R$ ${unitContratadoNum!.toFixed(2)} (total contratado R$ ${valorContratadoTotal.toFixed(2)} para ${qtd} un.), tendo sido pago apenas R$ ${vPago.toFixed(2)}.`,
        fundamentoRegraTipo: tipoFundamento,
        prazoEnvio,
        acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
      };
    }

    if (vFaturado > valorContratadoTotal + 0.05 && Math.abs(vPago - valorContratadoTotal) <= 0.05) {
      return {
        valorContratadoTabela: valorContratadoTotal,
        fontePreco: baseSelecionada.fonteTexto,
        classificacaoContrato: "ajuste_contratual_legitimo",
        valorRecursoSugerido: 0,
        justificativaContratualSugerida: `Ajuste de tabela contratual: o valor pago (R$ ${vPago.toFixed(2)}) corresponde integralmente ao valor pactuado no ${params.refContrato} (R$ ${valorContratadoTotal.toFixed(2)} via ${baseSelecionada.fonteTexto}). Recomenda-se ajustar a parametrização de faturamento para evitar glosa nominal nos próximos lotes.`,
        fundamentoRegraTipo: tipoFundamento,
        prazoEnvio,
        acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
      };
    }

    return {
      valorContratadoTabela: valorContratadoTotal,
      fontePreco: baseSelecionada.fonteTexto,
      classificacaoContrato: "glosa_tecnica_contestavel",
      valorRecursoSugerido: round2(vGlosa),
      justificativaContratualSugerida: `Contestamos a glosa de R$ ${vGlosa.toFixed(2)} sobre o item ${params.codigoItem || "-"} (${params.descricaoItem || baseSelecionada.descricao}). O item foi devidamente executado e faturado em conformidade com o ${params.refContrato}${params.docRef} (${baseSelecionada.fonteTexto}), dentro do prazo regulamentar de recurso (${params.prazoRecursoGlosa}), requerendo-se o pagamento integral.`,
      fundamentoRegraTipo: tipoFundamento,
      prazoEnvio,
      acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
    };
  }

  if (vPago === 0) {
    return {
      valorContratadoTabela: null,
      fontePreco: null,
      classificacaoContrato: "glosa_total_contestavel",
      valorRecursoSugerido: round2(vGlosa),
      justificativaContratualSugerida: `Contestamos a retenção integral (R$ ${vGlosa.toFixed(2)}) do procedimento/item ${params.codigoItem || ""} (${params.descricaoItem || "atendimento hospitalar"}) na Guia ${params.numeroGuia}. Conforme ${params.refContrato}${params.docRef}, os serviços assistenciais prestados e comprovados em prontuário/guia TISS não podem sofrer glosa total imotivada, solicitando-se o deferimento e repasse no prazo contratual (${params.prazoRecursoGlosa}).`,
      fundamentoRegraTipo: "geral",
      prazoEnvio,
      acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
    };
  }

  return {
    valorContratadoTabela: null,
    fontePreco: null,
    classificacaoContrato: "glosa_tecnica_contestavel",
    valorRecursoSugerido: round2(vGlosa),
    justificativaContratualSugerida: `Solicitamos revisão e pagamento da glosa parcial de R$ ${vGlosa.toFixed(2)} no item ${params.codigoItem || "-"} (${params.descricaoItem || "procedimento"}), executado em estrita observância às regras de atendimento e faturamento TISS previstas no ${params.refContrato}${params.docRef}.`,
    fundamentoRegraTipo: "geral",
    prazoEnvio,
    acrescimoUrgenciaMotivo: elegibilidadeUrgencia.motivo,
  };
}

async function carregarTipoTabelaMatMedConvenio(db: any, convenioId?: number | null): Promise<TipoTabelaMatMedConvenio> {
  if (!db || typeof db.select !== "function" || !Number.isSafeInteger(convenioId) || Number(convenioId) <= 0) throw new Error("Modo MatMed indisponível");
  const rows = await db.select({ id: convenios.id, tipoTabelaMatMed: convenios.tipoTabelaMatMed })
    .from(convenios).where(eq(convenios.id, Number(convenioId)));
  if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].id) !== convenioId ||
      !TIPOS_TABELA_MAT_MED_VALIDOS.has(String(rows[0].tipoTabelaMatMed))) throw new Error("Modo MatMed não confirmado");
  return rows[0].tipoTabelaMatMed as TipoTabelaMatMedConvenio;
}
/**
 * Busca regra salva na tabela `contrato_regras_auditoria` ou infere automaticamente
 * pelos textos dos PDFs e cláusulas do contrato. Protegida contra tabela ainda não migrada.
 */
export async function obterRegrasAuditoriaContrato(
  db: any,
  params: {
    contratoId: number;
    estabelecimentoId?: number;
    convenioId?: number;
    textosDocumentos?: Array<string | null | undefined>;
    clausulas?: Array<[string, string]>;
  }
): Promise<RegraAuditoriaContratoConfig | null> {
  if (!db || typeof db.select !== "function") return null;

  let estabId = params.estabelecimentoId;
  let convId = params.convenioId;
  if (!estabId || !convId) {
    const [contrato] = await db
      .select({
        estabelecimentoId: contratosConvenios.estabelecimentoId,
        convenioId: contratosConvenios.convenioId,
      })
      .from(contratosConvenios)
      .where(eq(contratosConvenios.id, params.contratoId))
      .limit(1);
    if (!contrato) return null;
    estabId = Number(contrato.estabelecimentoId);
    convId = Number(contrato.convenioId);
  }

  const tipoTabelaMatMed = await carregarTipoTabelaMatMedConvenio(db, convId);

  try {
    const [salva] = (await db
      .select()
      .from(contratoRegrasAuditoria)
      .where(eq(contratoRegrasAuditoria.contratoId, params.contratoId))
      .limit(1)) as ContratoRegraAuditoria[];
    if (salva) {
      return mapRowParaConfig(salva, tipoTabelaMatMed);
    }
  } catch (error) {
    if (!isMissingCatalogoTissTableError(error)) {
      throw error;
    }
  }

  let textos = params.textosDocumentos;
  if (!textos) {
    try {
      const docs = await db
        .select({ textoExtraido: contratosConveniosDocumentos.textoExtraido })
        .from(contratosConveniosDocumentos)
        .where(eq(contratosConveniosDocumentos.contratoId, params.contratoId));
      textos = (docs as Array<{ textoExtraido?: string | null }>).map((d) => d.textoExtraido);
    } catch {
      textos = [];
    }
  }

  const inferida = inferirRegrasAuditoriaDeTextoContrato({
    contratoId: params.contratoId,
    estabelecimentoId: estabId,
    convenioId: convId,
    textosDocumentos: textos,
    clausulas: params.clausulas,
  });
  return {
    ...inferida,
    tipoTabelaMatMed,
  };
}

/**
 * Seleciona a regra de auditoria do contrato vigente do convênio/hospital para uma data
 * (usada pela esteira ambulatorial antes da transmissão do XML).
 */
export async function obterRegraAuditoriaPorConvenioHospital(
  db: any,
  params: {
    estabelecimentoId: number;
    convenioId: number;
    dataReferencia?: string | null;
  }
): Promise<RegraAuditoriaContratoConfig | null> {
  if (!db || typeof db.select !== "function") return null;
  try {
    const contratosBrutos = await db
      .select()
      .from(contratosConvenios)
      .where(
        and(
          eq(contratosConvenios.estabelecimentoId, params.estabelecimentoId),
          eq(contratosConvenios.convenioId, params.convenioId)
        )
      );

    if (!Array.isArray(contratosBrutos) || contratosBrutos.length === 0) return null;

    const dataRef = normalizarDataExecucao(params.dataReferencia);
    if (!dataRef) return null;
    const candidatos = contratosBrutos.filter((c: any) => {
      const ini = normalizarDataExecucao(c.dataInicio);
      const fim = normalizarDataExecucao(c.dataFim);
      return Number(c.estabelecimentoId) === params.estabelecimentoId && Number(c.convenioId) === params.convenioId &&
        Number.isSafeInteger(Number(c.id)) && Number(c.id) > 0 && ini && ini <= dataRef &&
        ["ativo", "vencendo", "renovado", "vencido"].includes(String(c.status)) &&
        (fim ? fim >= dataRef : c.dataFim == null && ["ativo", "vencendo"].includes(String(c.status)));
    });
    if (candidatos.length !== 1) return null;
    const escolhido = candidatos[0];
    return obterRegrasAuditoriaContrato(db, {
      contratoId: Number(escolhido.id),
      estabelecimentoId: Number(escolhido.estabelecimentoId),
      convenioId: Number(escolhido.convenioId),
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      return null;
    }
    return null;
  }
}

// Comparação financeira sem arredondamento: diferenças subcentésimas e valores
// inválidos não podem ser transformados em uma autorização histórica.
function decimalMatMedExato(valor: unknown): string {
  if ((typeof valor !== "number" && typeof valor !== "string") ||
      (typeof valor === "string" && !/^[+-]?\d+(?:\.\d+)?$/.test(valor))) {
    throw new Error("Decimal MAT/MED inválido para preservação exata");
  }
  const decimal = new Decimal(valor);
  if (!decimal.isFinite() || !decimal.equals(decimal.toDecimalPlaces(2))) {
    throw new Error("Decimal MAT/MED não finito ou sem paridade exata na persistência");
  }
  return decimal.toFixed(2);
}

function idPersistidoMatMed(valor: unknown): number {
  if ((typeof valor !== "number" && typeof valor !== "string") ||
      (typeof valor === "string" && !/^\d+$/.test(valor)) ||
      !Number.isSafeInteger(Number(valor)) || Number(valor) <= 0) {
    throw new Error("Identidade persistida MAT/MED inválida");
  }
  return Number(valor);
}

function confirmarScopeRegraMatMed(
  row: ContratoRegraAuditoria,
  contratoId: number,
  estabelecimentoId: number,
  convenioId: number,
): void {
  idPersistidoMatMed(row.id);
  if (idPersistidoMatMed(row.contratoId) !== contratoId ||
      idPersistidoMatMed(row.estabelecimentoId) !== estabelecimentoId ||
      idPersistidoMatMed(row.convenioId) !== convenioId) {
    throw new Error("Escopo persistido da regra MAT/MED diverge do contrato");
  }
}

function fingerprintFinanceiroMatMed(row: Record<string, unknown>): string {
  const legado = row.matMedBasePreco;
  if (!["auto", "pf", "pmc", "pmvg"].includes(String(legado))) {
    throw new Error("Base legada MAT/MED inválida");
  }
  const fontes = ["brasindice", "simpro", "tnumm"] as const;
  const tipos = ["pf", "pmc", "pmvg", "auto", "tabela_propria", "nao_aplica"];
  const fingerprint: Record<string, unknown> = { legado };
  for (const fonte of fontes) {
    const id = row[`${fonte}BaseMatMedId`];
    const tipo = row[`${fonte}BasePreco`] ?? null;
    if (tipo !== null && !tipos.includes(String(tipo))) throw new Error("Tipo MAT/MED inválido");
    fingerprint[fonte] = {
      id: id == null ? null : idPersistidoMatMed(id),
      tipo, efetivo: tipo ?? legado,
      margem: decimalMatMedExato(row[`${fonte}MargemDeflator`]),
    };
  }
  const restritoTipo = row.brasindiceRestritoBasePreco ?? null;
  if (restritoTipo !== null && !["pf", "pmvg", "tabela_propria"].includes(String(restritoTipo))) {
    throw new Error("Tipo Restrito Hospitalar inválido");
  }
  const restritoMargem = row.brasindiceRestritoMargemDeflator == null
    ? null : decimalMatMedExato(row.brasindiceRestritoMargemDeflator);
  const habilitado = (row.brasindiceBasePreco ?? legado) === "pmc";
  fingerprint.restrito = {
    id: row.brasindiceRestritoBaseMatMedId == null
      ? null : idPersistidoMatMed(row.brasindiceRestritoBaseMatMedId),
    tipo: restritoTipo, margem: restritoMargem, habilitado,
    herdaMargem: restritoTipo === null,
    efetivo: restritoTipo ?? "pf",
    margemEfetiva: restritoTipo === null
      ? decimalMatMedExato(row.brasindiceMargemDeflator) : (restritoMargem ?? "0.00"),
  };
  if (!["sim", "nao"].includes(String(row.priorizarTabelaFixaSobreCatalogo))) {
    throw new Error("Prioridade MAT/MED inválida");
  }
  fingerprint.prioridade = row.priorizarTabelaFixaSobreCatalogo;
  return JSON.stringify(fingerprint);
}

export async function salvarRegrasAuditoriaContrato(
  db: any,
  input: Parameters<typeof salvarRegrasAuditoriaContratoInterno>[1],
): Promise<RegraAuditoriaContratoConfig> {
  return salvarRegrasAuditoriaContratoInterno(db, input);
}

// Origem somente recebida do caminho transacional de clonagem abaixo; não é
// exportada, não faz parte do input e nunca é derivada de objeto do cliente.
async function salvarRegrasAuditoriaContratoInterno(
  db: any,
  input: {
    contratoId: number;
    matMedBasePreco: ContratoMatMedBase;
    brasindiceBaseMatMedId?: number | null;
    brasindiceBasePreco?: ContratoFonteBasePreco | null;
    brasindiceMargemDeflator: number;
    brasindiceRestritoBaseMatMedId?: number | null;
    brasindiceRestritoBasePreco?: ContratoRestritoBasePreco | null;
    brasindiceRestritoMargemDeflator?: number | null;
    simproBaseMatMedId?: number | null;
    simproBasePreco?: ContratoFonteBasePreco | null;
    simproMargemDeflator: number;
    tnummBaseMatMedId?: number | null;
    tnummBasePreco?: ContratoFonteBasePreco | null;
    tnummMargemDeflator: number;
    priorizarTabelaFixaSobreCatalogo: "sim" | "nao";
    prazoEnvioDias: number | null;
    alertaPreventivoPercentual: number;
    permiteAcrescimoUrgencia: "sim" | "nao";
    percentualAcrescimoUrgencia: number;
    horaInicioNoturno: string;
    horaFimNoturno: string;
    horarioEspecialFds: "sim" | "nao";
    aplicaAcrescimoEm: ContratoAplicaAcrescimo;
    observacoesRegra?: string | null;
    atualizadoPorId?: number | null;
    atualizadoPorNome?: string | null;
  },
  origemPersistidaClone?: ContratoRegraAuditoria,
): Promise<RegraAuditoriaContratoConfig> {
  const contratos = await db
    .select({
      id: contratosConvenios.id,
      estabelecimentoId: contratosConvenios.estabelecimentoId,
      convenioId: contratosConvenios.convenioId,
    })
    .from(contratosConvenios)
    .where(eq(contratosConvenios.id, input.contratoId));

  if (!Array.isArray(contratos) || contratos.length !== 1 ||
      idPersistidoMatMed(contratos[0].id) !== input.contratoId) {
    throw new Error("Contrato não encontrado ou ambíguo para vincular regras de auditoria.");
  }
  const contrato = contratos[0];
  const estabelecimentoId = idPersistidoMatMed(contrato.estabelecimentoId);
  const convenioId = idPersistidoMatMed(contrato.convenioId);

  const { atualizadoPorId, atualizadoPorNome, ...configuracao } = input;
  regrasContrato220Schema.parse({ ...configuracao, estabelecimentoId: Number(contrato.estabelecimentoId) });
  const horaInicio = normalizarHoraHHMM(input.horaInicioNoturno, "22:00");
  const horaFim = normalizarHoraHHMM(input.horaFimNoturno, "07:00");

  const brasindiceBaseEfetiva = input.brasindiceBasePreco ?? input.matMedBasePreco;
  const restritoHabilitado = brasindiceBaseEfetiva === "pmc";

  const fingerprintEntrada = fingerprintFinanceiroMatMed(input);
  const regrasExistentes = (await db.select().from(contratoRegrasAuditoria)
    .where(eq(contratoRegrasAuditoria.contratoId, Number(contrato.id)))) as ContratoRegraAuditoria[];
  if (!Array.isArray(regrasExistentes) || regrasExistentes.length > 1) {
    throw new Error("Regra contratual persistida ambígua");
  }
  const existenteRegra = regrasExistentes[0];
  if (existenteRegra) confirmarScopeRegraMatMed(existenteRegra, input.contratoId, estabelecimentoId, convenioId);
  if (origemPersistidaClone) {
    confirmarScopeRegraMatMed(origemPersistidaClone,
      idPersistidoMatMed(origemPersistidaClone.contratoId), estabelecimentoId, convenioId);
    if (origemPersistidaClone.origemConfiguracao !== "manual" ||
        Number(origemPersistidaClone.contratoId) === input.contratoId ||
        fingerprintFinanceiroMatMed(origemPersistidaClone) !== fingerprintEntrada) {
      throw new Error("Prova interna da origem MAT/MED divergente");
    }
  }
  const origemHistorica = origemPersistidaClone ?? existenteRegra;
  const preservandoHistorico = !!origemHistorica && origemHistorica.origemConfiguracao === "manual" &&
    fingerprintFinanceiroMatMed(origemHistorica) === fingerprintEntrada;
  let usouExcecaoHistorica = false;

  const baseIds = Array.from(
    new Set(
      [
        input.brasindiceBaseMatMedId,
        input.brasindiceRestritoBaseMatMedId,
        input.simproBaseMatMedId,
        input.tnummBaseMatMedId,
      ].filter((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0)
    )
  );

  if (baseIds.length > 0) {
    const encontradas = (await db
      .select({
        id: basesMatMed.id,
        fonte: basesMatMed.fonte,
        basePreco: basesMatMed.basePreco,
        ativo: basesMatMed.ativo,
      })
      .from(basesMatMed)
      .where(inArray(basesMatMed.id, baseIds))) as Array<{
      id: number;
      fonte: string;
      basePreco: string;
      ativo?: string;
    }>;
    if (!Array.isArray(encontradas)) throw new Error("Cadastro MAT/MED não confirmado");
    const porId = new Map<number, (typeof encontradas)[number]>();
    for (const base of encontradas) {
      const id = idPersistidoMatMed(base.id);
      if (!baseIds.includes(id) || porId.has(id)) throw new Error("Base MAT/MED ambígua ou fora do vínculo solicitado");
      porId.set(id, base);
    }

    const exigirBaseCompativel = (
      id: number | null | undefined,
      fontesAceitas: string[],
      rotulo: string,
      tipoEfetivo: string,
      somenteRestrito = false
    ) => {
      if (!id) return;
      const base = porId.get(id);
      if (!base) {
        throw new Error(`Base MAT/MED #${id} (${rotulo}) não encontrada no cadastro.`);
      }
      if (!["sim", "nao"].includes(String(base.ativo)) ||
          !["brasindice", "simpro", "tnumm", "tabela_propria"].includes(base.fonte) ||
          !["pf", "pmc", "pmvg", "auto", "nao_aplica"].includes(base.basePreco) ||
          (base.fonte === "tabela_propria") !== (base.basePreco === "nao_aplica")) {
        throw new Error("Estado, fonte ou tipo cadastral MAT/MED não confirmado");
      }
      const tipoEsperadoDaBase =
        base.fonte === "tabela_propria" ? "tabela_propria" : base.basePreco;
      const compativel = base.ativo === "sim" && fontesAceitas.includes(base.fonte) &&
        tipoEfetivo === tipoEsperadoDaBase &&
        (!somenteRestrito || !["pmc", "auto"].includes(base.basePreco));
      if (preservandoHistorico && !compativel) {
        usouExcecaoHistorica = true;
        return; // Somente estado/fonte/tipo atuais; existência/unicidade já confirmadas.
      }
      if (base.ativo !== "sim") {
        throw new Error(
          `Base MAT/MED #${id} (${rotulo}) está inativa e não pode ser vinculada a um novo contrato.`
        );
      }
      if (!fontesAceitas.includes(base.fonte)) {
        throw new Error(
          `Base MAT/MED #${id} (${rotulo}) possui fonte incompatível (${base.fonte}).`
        );
      }
      if (somenteRestrito) {
        if (base.basePreco === "pmc") {
          throw new Error(
            `Base MAT/MED #${id} (${rotulo}) não pode usar PMC para medicamentos Restritos Hospitalares.`
          );
        }
        if (base.basePreco === "auto") {
          throw new Error(
            `Base MAT/MED #${id} (${rotulo}) não pode usar base 'auto' para Restrito Hospitalar; escolha PF, PMVG ou Tabela Própria.`
          );
        }
      }
      if (tipoEfetivo !== tipoEsperadoDaBase) {
        throw new Error(
          `Tipo de preço '${tipoEfetivo}' diverge da Base MAT/MED #${id} (${rotulo}: '${tipoEsperadoDaBase}').`
        );
      }
    };

    exigirBaseCompativel(
      input.brasindiceBaseMatMedId,
      ["brasindice", "tabela_propria"],
      "Brasíndice",
      brasindiceBaseEfetiva
    );
    if (restritoHabilitado || input.brasindiceRestritoBaseMatMedId != null) {
      exigirBaseCompativel(
        input.brasindiceRestritoBaseMatMedId,
        ["brasindice", "tabela_propria"],
        "Restrito Hospitalar",
        // Sem override, o motor CMED usa PF no Restrito e mantém a margem herdada.
        input.brasindiceRestritoBasePreco ?? "pf",
        true
      );
    }
    exigirBaseCompativel(
      input.simproBaseMatMedId,
      ["simpro", "tabela_propria"],
      "Simpro",
      input.simproBasePreco ?? input.matMedBasePreco
    );
    exigirBaseCompativel(
      input.tnummBaseMatMedId,
      ["tnumm", "tabela_propria"],
      "TNUMM",
      input.tnummBasePreco ?? input.matMedBasePreco
    );
  }

  if (origemPersistidaClone && usouExcecaoHistorica && existenteRegra &&
      (existenteRegra.origemConfiguracao !== "manual" ||
       fingerprintFinanceiroMatMed(existenteRegra) !== fingerprintEntrada)) {
    throw new Error("Destino conflitante: exceção histórica não pode sobrescrever preço existente");
  }

  const restritoBasePrecoFinal: ContratoRestritoBasePreco | null = (restritoHabilitado || preservandoHistorico)
    ? (input.brasindiceRestritoBasePreco ?? null)
    : null;
  const restritoMargemFinal: string | null =
    (preservandoHistorico || (restritoHabilitado && restritoBasePrecoFinal !== null)) &&
    input.brasindiceRestritoMargemDeflator !== null &&
    input.brasindiceRestritoMargemDeflator !== undefined
      ? decimalMatMedExato(input.brasindiceRestritoMargemDeflator)
      : null;

  const payload = {
    contratoId: Number(contrato.id),
    estabelecimentoId: Number(contrato.estabelecimentoId),
    convenioId: Number(contrato.convenioId),
    matMedBasePreco: input.matMedBasePreco,
    brasindiceBaseMatMedId: input.brasindiceBaseMatMedId ?? null,
    brasindiceBasePreco: input.brasindiceBasePreco ?? null,
    brasindiceMargemDeflator: decimalMatMedExato(input.brasindiceMargemDeflator),
    brasindiceRestritoBaseMatMedId: (restritoHabilitado || preservandoHistorico)
      ? (input.brasindiceRestritoBaseMatMedId ?? null)
      : null,
    brasindiceRestritoBasePreco: restritoBasePrecoFinal,
    brasindiceRestritoMargemDeflator: restritoMargemFinal,
    simproBaseMatMedId: input.simproBaseMatMedId ?? null,
    simproBasePreco: input.simproBasePreco ?? null,
    simproMargemDeflator: decimalMatMedExato(input.simproMargemDeflator),
    tnummBaseMatMedId: input.tnummBaseMatMedId ?? null,
    tnummBasePreco: input.tnummBasePreco ?? null,
    tnummMargemDeflator: decimalMatMedExato(input.tnummMargemDeflator),
    priorizarTabelaFixaSobreCatalogo: input.priorizarTabelaFixaSobreCatalogo,
    prazoEnvioDias: input.prazoEnvioDias,
    alertaPreventivoPercentual: Math.min(99, Math.max(10, Math.round(input.alertaPreventivoPercentual || 80))),
    permiteAcrescimoUrgencia: input.permiteAcrescimoUrgencia,
    percentualAcrescimoUrgencia: Number(input.percentualAcrescimoUrgencia ?? 30).toFixed(2),
    horaInicioNoturno: horaInicio,
    horaFimNoturno: horaFim,
    horarioEspecialFds: input.horarioEspecialFds,
    aplicaAcrescimoEm: input.aplicaAcrescimoEm,
    origemConfiguracao: "manual" as const,
    observacoesRegra: input.observacoesRegra ? input.observacoesRegra.trim().slice(0, 1000) : null,
    atualizadoPorId: input.atualizadoPorId ?? null,
    atualizadoPorNome: input.atualizadoPorNome ?? null,
  };

  const fingerprintPayload = fingerprintFinanceiroMatMed(payload);
  if ((preservandoHistorico || origemPersistidaClone) && fingerprintPayload !== fingerprintEntrada) {
    throw new Error("Normalização MAT/MED alteraria a representação financeira persistida");
  }

  try {
    if (existenteRegra) {
      const result = await db.update(contratoRegrasAuditoria).set(payload)
        .where(and(
          eq(contratoRegrasAuditoria.id, existenteRegra.id),
          eq(contratoRegrasAuditoria.contratoId, input.contratoId),
          eq(contratoRegrasAuditoria.estabelecimentoId, estabelecimentoId),
          eq(contratoRegrasAuditoria.convenioId, convenioId),
        ));
      if (!result?.[0] || Array.isArray(result[0]) || ![0, 1].includes(result[0].affectedRows)) throw new Error("Persistência contratual não confirmada");
    } else {
      confirmarAfetados(await db.insert(contratoRegrasAuditoria).values(payload), 1);
    }

    const atualizadas = (await db
      .select()
      .from(contratoRegrasAuditoria)
      .where(eq(contratoRegrasAuditoria.contratoId, Number(contrato.id)))) as ContratoRegraAuditoria[];

    if (!Array.isArray(atualizadas) || atualizadas.length !== 1) throw new Error("Readback contratual ausente ou ambíguo");
    const atualizada = atualizadas[0];
    confirmarScopeRegraMatMed(atualizada, input.contratoId, estabelecimentoId, convenioId);
    if ((existenteRegra && Number(atualizada.id) !== Number(existenteRegra.id)) ||
        fingerprintFinanceiroMatMed(atualizada) !== fingerprintPayload || Object.entries(payload).some(([k, v]) =>
      String((atualizada as any)[k] ?? "") !== String(v ?? ""))) throw new Error("Readback contratual divergente");
    return mapRowParaConfig(atualizada, await carregarTipoTabelaMatMedConvenio(db, Number(contrato.convenioId)));
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "Tabela contrato_regras_auditoria ausente. Aguarde preflight/migração0149 coordenada; nenhuma DDL executada."
      );
    }
    throw error;
  }

  throw new Error("Persistência de regra não confirmada");
}

/**
 * Clona somente regras manuais persistidas e coerentes para o contrato
 * criado em uma nova vigência/renovação anual.
 */
export async function clonarRegrasParaNovaVigencia(
  db: any,
  params: {
    contratoOrigemId: number;
    contratoDestinoId: number;
    estabelecimentoId: number;
    convenioId: number;
    atualizadoPorId?: number | null;
    atualizadoPorNome?: string | null;
  }
): Promise<{ copiadas: boolean; regra: RegraAuditoriaContratoConfig | null }> {
  if (
    !Number.isSafeInteger(params.contratoOrigemId) || params.contratoOrigemId <= 0 ||
    !Number.isSafeInteger(params.contratoDestinoId) || params.contratoDestinoId <= 0 ||
    params.contratoOrigemId === params.contratoDestinoId ||
    !Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0 ||
    !Number.isSafeInteger(params.convenioId) || params.convenioId <= 0
  ) {
    throw new Error("Identidades contratuais inválidas para clonagem de regras");
  }
  if (!params.atualizadoPorId || !Number.isSafeInteger(params.atualizadoPorId) || params.atualizadoPorId <= 0) {
    throw new Error("Autor obrigatório para clonagem de regras contratuais");
  }
  if (!db || typeof db.transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para clonagem de regras contratuais");
  }

  return db.transaction(async (tx: any) => {
    await exigirConvenioDoEstabelecimento(
      params.atualizadoPorId!,
      params.convenioId,
      params.estabelecimentoId,
      "gerenciar",
      tx,
    );

    const contratosMap = new Map<number, { id: number; estabelecimentoId: number; convenioId: number }>();
    for (const cid of [params.contratoOrigemId, params.contratoDestinoId].sort((a, b) => a - b)) {
      const qCtr = tx
        .select({
          id: contratosConvenios.id,
          estabelecimentoId: contratosConvenios.estabelecimentoId,
          convenioId: contratosConvenios.convenioId,
        })
        .from(contratosConvenios)
        .where(eq(contratosConvenios.id, cid));
      if (typeof qCtr.for !== "function") throw new Error("Bloqueio contratual obrigatório indisponível para clonagem");
      const rows = await qCtr.for("update");
      if (!Array.isArray(rows) || rows.length !== 1 || idPersistidoMatMed(rows[0].id) !== cid) {
        throw new Error(`Contrato ${cid} não encontrado ou ambíguo para clonagem de regras`);
      }
      contratosMap.set(cid, {
        id: Number(rows[0].id),
        estabelecimentoId: Number(rows[0].estabelecimentoId),
        convenioId: Number(rows[0].convenioId),
      });
    }

    const origemCtr = contratosMap.get(params.contratoOrigemId)!;
    const destinoCtr = contratosMap.get(params.contratoDestinoId)!;
    if (
      origemCtr.estabelecimentoId !== params.estabelecimentoId ||
      destinoCtr.estabelecimentoId !== params.estabelecimentoId ||
      origemCtr.convenioId !== params.convenioId ||
      destinoCtr.convenioId !== params.convenioId ||
      origemCtr.estabelecimentoId !== destinoCtr.estabelecimentoId ||
      origemCtr.convenioId !== destinoCtr.convenioId
    ) {
      throw new Error("Escopo divergente entre contrato de origem e contrato de destino");
    }

    const qRegraOrigem = tx
      .select()
      .from(contratoRegrasAuditoria)
      .where(eq(contratoRegrasAuditoria.contratoId, params.contratoOrigemId));
    if (typeof qRegraOrigem.for !== "function") throw new Error("Bloqueio de origem obrigatório indisponível para clonagem");
    const origemRows = (await qRegraOrigem.for("update")) as ContratoRegraAuditoria[];
    if (!Array.isArray(origemRows) || origemRows.length > 1) {
      throw new Error("Regra contratual de origem ambígua");
    }
    const origemRow = origemRows[0];
    if (!origemRow || origemRow.origemConfiguracao !== "manual") {
      return { copiadas: false, regra: null };
    }
    confirmarScopeRegraMatMed(origemRow, params.contratoOrigemId, params.estabelecimentoId, params.convenioId);
    const fingerprintOrigem = fingerprintFinanceiroMatMed(origemRow);

    const qRegraDestino = tx
      .select()
      .from(contratoRegrasAuditoria)
      .where(eq(contratoRegrasAuditoria.contratoId, params.contratoDestinoId));
    if (typeof qRegraDestino.for !== "function") throw new Error("Bloqueio de destino obrigatório indisponível para clonagem");
    const destinoAntes = (await qRegraDestino.for("update")) as ContratoRegraAuditoria[];
    if (!Array.isArray(destinoAntes) || destinoAntes.length > 1) {
      throw new Error("Regra contratual de destino ambígua");
    }
    if (destinoAntes[0]) confirmarScopeRegraMatMed(destinoAntes[0],
      params.contratoDestinoId, params.estabelecimentoId, params.convenioId);

    const tipoMatMed = await carregarTipoTabelaMatMedConvenio(tx, params.convenioId);
    const origem = mapRowParaConfig(origemRow, tipoMatMed);

    const regra = await salvarRegrasAuditoriaContratoInterno(tx, {
      contratoId: params.contratoDestinoId,
      matMedBasePreco: origem.matMedBasePreco,
      brasindiceBaseMatMedId: origem.brasindiceBaseMatMedId ?? null,
      brasindiceBasePreco: origem.brasindiceBasePreco ?? null,
      brasindiceMargemDeflator: origem.brasindiceMargemDeflator,
      brasindiceRestritoBaseMatMedId: origem.brasindiceRestritoBaseMatMedId ?? null,
      brasindiceRestritoBasePreco: origem.brasindiceRestritoBasePreco ?? null,
      brasindiceRestritoMargemDeflator: origem.brasindiceRestritoMargemDeflator ?? null,
      simproBaseMatMedId: origem.simproBaseMatMedId ?? null,
      simproBasePreco: origem.simproBasePreco ?? null,
      simproMargemDeflator: origem.simproMargemDeflator,
      tnummBaseMatMedId: origem.tnummBaseMatMedId ?? null,
      tnummBasePreco: origem.tnummBasePreco ?? null,
      tnummMargemDeflator: origem.tnummMargemDeflator,
      priorizarTabelaFixaSobreCatalogo: origem.priorizarTabelaFixaSobreCatalogo,
      prazoEnvioDias: origem.prazoEnvioDias,
      alertaPreventivoPercentual: origem.alertaPreventivoPercentual,
      permiteAcrescimoUrgencia: origem.permiteAcrescimoUrgencia,
      percentualAcrescimoUrgencia: origem.percentualAcrescimoUrgencia,
      horaInicioNoturno: origem.horaInicioNoturno,
      horaFimNoturno: origem.horaFimNoturno,
      horarioEspecialFds: origem.horarioEspecialFds,
      aplicaAcrescimoEm: origem.aplicaAcrescimoEm,
      observacoesRegra: origem.observacoesRegra ?? null,
      atualizadoPorId: params.atualizadoPorId,
      atualizadoPorNome: params.atualizadoPorNome ?? null,
    }, origemRow);

    if (
      regra.contratoId !== params.contratoDestinoId ||
      regra.estabelecimentoId !== params.estabelecimentoId ||
      regra.convenioId !== params.convenioId ||
      !regra.salvaNoBanco ||
      regra.origemConfiguracao !== "manual" ||
      fingerprintFinanceiroMatMed({ ...regra }) !== fingerprintOrigem
    ) {
      throw new Error("Scope ou fingerprint financeiro da regra clonada não confirmado");
    }

    confirmarAfetados(
      await tx.insert(auditLog).values({
        tabela: "contrato_regras_auditoria",
        registroId: params.contratoDestinoId,
        tipoAcao: "clone",
        usuarioId: params.atualizadoPorId!,
        usuarioNome: params.atualizadoPorNome ?? null,
        estabelecimentoId: params.estabelecimentoId,
        valoresAnteriores: destinoAntes[0] ?? null,
        valoresNovos: {
          contratoOrigemId: params.contratoOrigemId,
          contratoDestinoId: params.contratoDestinoId,
          regra,
        },
      }),
      1,
    );

    return { copiadas: true, regra };
  });
}

/**
 * Busca metadados estendidos TISS 3.02.00 na tabela satélite `xml_itens_auditoria_tiss`
 * em lote por guias/itens para enriquecer a auditoria XML x Contrato e Recursos de Glosa.
 */
export async function buscarMetadadosXmlAuditoriaParaDossie(
  db: any,
  params: {
    estabelecimentoId: number;
    convenioId: number;
    numerosGuia: string[];
  }
): Promise<{
  porGuiaItem: Map<string, MetadadosXmlTissItem>;
  porArquivoSeq: Map<string, MetadadosXmlTissItem>;
}> {
  const porGuiaItem = new Map<string, MetadadosXmlTissItem>();
  const porArquivoSeq = new Map<string, MetadadosXmlTissItem>();
  if (!db || typeof db.select !== "function") {
    return { porGuiaItem, porArquivoSeq };
  }

  const guiasLimpas = Array.from(
    new Set(params.numerosGuia.map((g) => String(g ?? "").trim()).filter((g) => g && g !== "-"))
  ).slice(0, 500);
  if (guiasLimpas.length === 0) {
    return { porGuiaItem, porArquivoSeq };
  }

  try {
    const rows = await db
      .select()
      .from(xmlItensAuditoriaTiss)
      .where(
        and(
          eq(xmlItensAuditoriaTiss.estabelecimentoId, params.estabelecimentoId),
          eq(xmlItensAuditoriaTiss.convenioId, params.convenioId),
          or(
            inArray(xmlItensAuditoriaTiss.numeroGuiaPrestador, guiasLimpas),
            inArray(xmlItensAuditoriaTiss.numeroGuiaOperadora, guiasLimpas)
          )
        )
      )
      .orderBy(desc(xmlItensAuditoriaTiss.id));

    for (const row of rows as any[]) {
      const meta: MetadadosXmlTissItem = {
        arquivoId: row.arquivoId ?? null,
        sequencialItem: row.sequencialItem ?? null,
        numeroGuiaPrestador: row.numeroGuiaPrestador ?? null,
        numeroGuiaOperadora: row.numeroGuiaOperadora ?? null,
        codigoTabela: row.codigoTabela ?? null,
        codigoItem: row.codigoItem ?? null,
        reducaoAcrescimo:
          row.reducaoAcrescimo !== null && row.reducaoAcrescimo !== undefined
            ? Number(row.reducaoAcrescimo)
            : null,
        horaInicial: row.horaInicial ?? null,
        horaFinal: row.horaFinal ?? null,
        viaAcesso: row.viaAcesso ?? null,
        tecnicaUtilizada: row.tecnicaUtilizada ?? null,
        caraterAtendimento: row.caraterAtendimento ?? null,
        dataInicioFaturamento: row.dataInicioFaturamento ?? null,
        dataFinalFaturamento: row.dataFinalFaturamento ?? null,
        dataRegistroTransacao: row.dataRegistroTransacao ?? null,
      };
      const cod = String(row.codigoItem ?? "").trim();
      if (row.arquivoId && row.sequencialItem && !porArquivoSeq.has(`${row.arquivoId}:${row.sequencialItem}`)) {
        porArquivoSeq.set(`${row.arquivoId}:${row.sequencialItem}`, meta);
      }
      if (row.numeroGuiaPrestador && cod) {
        const key = `${String(row.numeroGuiaPrestador).trim()}::${cod}`;
        if (!porGuiaItem.has(key)) porGuiaItem.set(key, meta);
      }
      if (row.numeroGuiaOperadora && cod) {
        const keyOp = `${String(row.numeroGuiaOperadora).trim()}::${cod}`;
        if (!porGuiaItem.has(keyOp)) porGuiaItem.set(keyOp, meta);
      }
    }
  } catch (error) {
    if (!isMissingCatalogoTissTableError(error)) {
      console.warn(
        "[contratoRegrasAuditoria] Falha não-bloqueante ao consultar xml_itens_auditoria_tiss:",
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  return { porGuiaItem, porArquivoSeq };
}

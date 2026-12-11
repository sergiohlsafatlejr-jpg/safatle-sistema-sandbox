import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import Decimal from "decimal.js";
import { parse as parseCsv } from "csv-parse/sync";
import { DBFFile } from "dbffile";
import { XMLParser } from "fast-xml-parser";
import * as XLSX from "xlsx";
import yauzl from "yauzl";
import {
  auditLog,
  estabelecimentos,
  arquivos,
  faturamentoTiss,
  catalogoBrasindiceSimpro,
  xmlItensAuditoriaTiss,
  type CatalogoBrasindiceSimpro,
  type CatalogoFonte,
  type CatalogoTipoItem,
  type InsertCatalogoBrasindiceSimpro,
  type InsertXmlItemAuditoriaTiss,
} from "../drizzle/schema";
import { normalizarDataExecucao, validarDataReferenciaIso } from "./contratosPrecoAplicavel";
import type { ParsedProcedimento } from "./parsers";

export type BancoCatalogoTiss = {
  select: (...args: any[]) => any;
  insert: (...args: any[]) => any;
  update: (...args: any[]) => any;
  delete: (...args: any[]) => any;
  transaction?: <T>(callback: (tx: BancoCatalogoTiss) => Promise<T>) => Promise<T>;
  execute?: (...args: any[]) => any;
};

export type BasePrecoMatMed = "pf" | "pmc" | "pmvg" | "auto";

export const ALIQUOTAS_ICMS_UF_PADRAO: Record<string, number> = {
  AC: 19,
  AL: 19,
  AM: 20,
  AP: 18,
  BA: 20.5,
  CE: 20,
  DF: 20,
  ES: 17,
  GO: 19,
  MA: 22,
  MG: 18,
  MS: 17,
  MT: 17,
  PA: 19,
  PB: 20,
  PE: 20.5,
  PI: 21,
  PR: 19.5,
  RJ: 22,
  RN: 18,
  RO: 19.5,
  RR: 20,
  RS: 17,
  SC: 17,
  SE: 19,
  SP: 18,
  TO: 20,
  BR: 0,
};

export function normalizarUfCatalogo(uf?: string | null, fonte?: CatalogoFonte): string {
  const clean = String(uf ?? "")
    .trim()
    .toUpperCase();
  if (clean && ALIQUOTAS_ICMS_UF_PADRAO[clean] !== undefined) {
    return clean;
  }
  throw new Error("UF do catálogo deve ser explicitamente informada e válida");
}

export function obterAliquotaIcmsPadraoUf(uf?: string | null): number | null {
  const norm = String(uf ?? "")
    .trim()
    .toUpperCase();
  if (!norm || norm === "BR") return null;
  return ALIQUOTAS_ICMS_UF_PADRAO[norm] ?? null;
}

export interface CatalogoItemNormalizado {
  fonte: CatalogoFonte;
  uf: string;
  aliquotaIcms: string | null;
  tipoItem: CatalogoTipoItem;
  edicao: string;
  codigo: string;
  codigoTuss: string | null;
  codigoEan: string | null;
  codigoTissTabela: string | null;
  descricao: string;
  laboratorio: string | null;
  apresentacao: string | null;
  unidade: string | null;
  fatorFracionamento: string;
  valorPf: string | null;
  valorPmc: string | null;
  valorPmvg: string | null;
  valorUnitarioPf: string | null;
  valorUnitarioPmc: string | null;
  valorUnitarioPmvg: string | null;
  restritoHospitalar: "sim" | "nao";
  generico: "sim" | "nao";
  registroAnvisa: string | null;
  listaPisCofins: string | null;
  vigenciaInicio: string;
  vigenciaFim: string | null;
}

export interface LinhaErroImportacaoCatalogo {
  linha: number;
  motivo: string;
}

export interface ResultadoImportacaoCatalogo {
  inseridos: number;
  atualizados: number;
  ignorados: number;
  totalLidas: number;
  errosAmostra: LinhaErroImportacaoCatalogo[];
  totalErros: number;
  formatoDetectado?: string;
}

/** Somente composição interna do servidor; não expor no input RPC/HTTP. */
export type FinalizacaoTransacionalCatalogo = (
  tx: BancoCatalogoTiss,
  resultado: ResultadoImportacaoCatalogo,
) => Promise<void>;

export interface ItemCalculoReferencia {
  item: CatalogoBrasindiceSimpro;
  matchTipo: "codigo_exato" | "codigo_tuss" | "codigo_ean";
  baseUtilizada: "pf" | "pmc" | "pmvg";
  valorUnitarioBase: number;
  valorUnitarioCalculado: number;
  fatorFracionamento: number;
}

const ERROS_TABELA_AUSENTE = new Set(["ER_NO_SUCH_TABLE", "ER_BAD_TABLE_ERROR"]);

export function isMissingCatalogoTissTableError(error: unknown): boolean {
  const candidates = [
    error as Record<string, unknown> | null | undefined,
    (error as { cause?: Record<string, unknown> } | null | undefined)?.cause,
  ];
  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;
    const code = typeof item.code === "string" ? item.code : undefined;
    const sqlState = typeof item.sqlState === "string" ? item.sqlState : undefined;
    const errno = typeof item.errno === "number" ? item.errno : undefined;
    if ((code && ERROS_TABELA_AUSENTE.has(code)) || errno === 1146 || sqlState === "42S02") {
      return true;
    }
    const msg = typeof item.message === "string" ? item.message.toLowerCase() : "";
    if (
      (msg.includes("catalogo_brasindice_simpro") ||
        msg.includes("xml_itens_auditoria_tiss") ||
        msg.includes("contrato_regras_auditoria")) &&
      (msg.includes("doesn't exist") || msg.includes("does not exist") || msg.includes("no such table"))
    ) {
      return true;
    }
  }
  return false;
}

function removerAcentos(valor: string): string {
  return valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizarNomeColuna(coluna: string): string {
  return removerAcentos(coluna)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function parseDecimalFlexible(valor: unknown): Decimal | undefined {
  if (typeof valor === "number") {
    return Number.isFinite(valor) ? new Decimal(valor) : undefined;
  }
  if (typeof valor !== "string") return undefined;
  let texto = valor.trim();
  if (!texto) return undefined;
  texto = texto.replace(/R\$/gi, "").replace(/\s+/g, "").replace(/%$/, "");
  if (!texto || !/^[+-]?[\d.,]+$/.test(texto)) return undefined;

  const temVirgula = texto.includes(",");
  const temPonto = texto.includes(".");
  if (temVirgula && temPonto) {
    if (texto.lastIndexOf(",") > texto.lastIndexOf(".")) {
      texto = texto.replace(/\./g, "").replace(",", ".");
    } else {
      texto = texto.replace(/,/g, "");
    }
  } else if (temVirgula) {
    texto = texto.replace(",", ".");
  }

  try {
    const d = new Decimal(texto);
    return d.isFinite() ? d : undefined;
  } catch {
    return undefined;
  }
}

export function normalizarDataCatalogo(valor: unknown, fallback?: string): string {
  if (typeof valor === "number" && Number.isFinite(valor) && valor > 20000 && valor < 100000) {
    const excelEpochMs = Date.UTC(1899, 11, 30) + Math.round(valor) * 86400000;
    const d = new Date(excelEpochMs);
    if (Number.isFinite(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }

  const direto = normalizarDataExecucao(valor);
  if (direto) return direto;

  if (typeof valor === "string") {
    const trimmed = valor.trim();
    const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (brMatch) {
      return validarDataReferenciaIso(`${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`);
    }
    const compactMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (compactMatch) {
      return validarDataReferenciaIso(`${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`);
    }
  }

  if (fallback) {
    return validarDataReferenciaIso(fallback);
  }
  throw new Error(`Data inválida para vigência do catálogo: ${String(valor ?? "")}`);
}

const COLUNAS_ALIASES: Record<string, string[]> = {
  codigo: [
    "codigo",
    "cod",
    "cd_simpro",
    "cod_simpro",
    "codigo_simpro",
    "cod_brasindice",
    "codigo_brasindice",
    "cod_bras",
    "cod_tnumm",
    "codigo_tnumm",
    "cd_usuario",
    "cd_fracao",
    "cd_produto",
    "cd_medicamento",
    "cod_med",
    "cod_medicamento",
    "codigo_medicamento",
    "cod_item",
    "codigo_item",
    "cod_produto",
    "codigo_produto",
  ],
  codigoTuss: ["codigo_tuss", "cod_tuss", "tuss", "cd_tuss", "codigo_tiss", "cod_tiss"],
  codigoEan: ["ean", "codigo_ean", "cod_ean", "gtin", "codigo_barras", "cod_barras", "cd_barra"],
  codigoTissTabela: ["codigo_tabela", "cod_tabela", "tabela_tiss", "codigo_tiss_tabela"],
  descricao: [
    "descricao",
    "desc",
    "nome",
    "medicamento",
    "produto",
    "material",
    "denominacao",
    "item",
    "descricao_produto",
    "descricao_item",
  ],
  laboratorio: ["laboratorio", "lab", "fabricante", "fabrica", "industria", "marca", "fornecedor"],
  apresentacao: ["apresentacao", "apres", "embalagem", "forma_farmaceutica"],
  unidade: ["unidade", "unid", "un", "umd", "unidade_medida", "tipo_unidade", "tp_fracao", "tp_embal"],
  fatorFracionamento: [
    "fator",
    "fator_fracionamento",
    "fracionamento",
    "qtde_embal",
    "qtd_embalagem",
    "qtde_embalagem",
    "qtde_frac",
    "qtde_fracao",
    "divisor",
    "qtd_frac",
  ],
  valorPf: [
    "valor_pf",
    "pf",
    "pfb",
    "pfa",
    "pc_em_fab",
    "preco_pf",
    "preco_pfb",
    "preco_fabrica",
    "preco_fabrica_19",
    "preco_fabrica_18",
    "preco_fabrica_20",
    "pf_22",
    "pf_21",
    "pf_20_5",
    "pf_20",
    "pf_19_5",
    "pf_19",
    "pf_18",
    "pf_17",
    "pf_12",
    "pf0",
    "pfb_19",
    "pfb_18",
    "pfb_17",
    "pfb_20",
    "valor_fabrica",
    "preco",
    "valor",
  ],
  valorPmc: [
    "valor_pmc",
    "pmc",
    "pc_em_usu",
    "pc_em_ven",
    "preco_pmc",
    "preco_maximo_consumidor",
    "pmc_22",
    "pmc_21",
    "pmc_20_5",
    "pmc_20",
    "pmc_19_5",
    "pmc_19",
    "pmc_18",
    "pmc_17",
    "pmc0",
  ],
  valorPmvg: ["valor_pmvg", "pmvg", "preco_pmvg", "pmvg_19", "pmvg_18", "pmvg_17", "pmvg0"],
  valorUnitarioPf: [
    "valor_unitario_pf",
    "pc_fr_fab",
    "pf_unitario",
    "pf_unit",
    "pfb_unitario",
    "pfb_unit",
    "preco_unitario_pf",
    "preco_unit_fabrica",
    "valor_unitario",
    "valor_unit",
    "preco_unitario",
    "vl_unitario",
  ],
  valorUnitarioPmc: [
    "valor_unitario_pmc",
    "pc_fr_usu",
    "pc_fr_ven",
    "pmc_unitario",
    "pmc_unit",
    "preco_unitario_pmc",
  ],
  valorUnitarioPmvg: ["valor_unitario_pmvg", "pmvg_unitario", "pmvg_unit", "preco_unitario_pmvg"],
  edicao: ["edicao", "versao", "competencia"],
  vigenciaInicio: ["vigencia_inicio", "data_vigencia", "inicio_vigencia", "vigencia"],
  vigenciaFim: ["vigencia_fim", "fim_vigencia", "validade"],
  tipoItem: ["tipo_item", "tipo", "categoria", "classe", "cd_mercado"],
  registroAnvisa: ["registro_anvisa", "reg_anvisa", "anvisa", "cd_reg_anv", "cd_anvisa"],
  restritoHospitalar: ["restrito_hospitalar", "hospitalar", "restrito_hosp"],
  generico: ["generico", "flag_generico"],
  listaPisCofins: ["lista_pis_cofins", "pis_cofins", "lista"],
};

function lerCampoPorAlias(
  linhaNormalizada: Record<string, unknown>,
  campo: keyof typeof COLUNAS_ALIASES,
): unknown {
  const aliases = COLUNAS_ALIASES[campo];
  for (const alias of aliases) {
    const val = linhaNormalizada[alias];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return val;
    }
  }
  return undefined;
}

type CampoPrecoFiscal = "valorPf" | "valorPmc" | "valorUnitarioPf" | "valorUnitarioPmc";

type PrecoFiscalSelecionado = { valor: Decimal | undefined; temColunaPercentual: boolean };

/** Não confundir prioridade de alias com a alíquota efetivamente confirmada. */
function selecionarPrecoFiscalCatalogo(
  bruta: Record<string, unknown>,
  norm: Record<string, unknown>,
  campo: CampoPrecoFiscal,
  aliquotaConfirmada: Decimal | undefined,
  fonte: CatalogoFonte,
): PrecoFiscalSelecionado {
  const aliasesGenericos = COLUNAS_ALIASES[campo].filter(
    (alias) => !/_\d+(?:_\d+)?$/.test(alias) && !/^(?:pf|pmc)0$/.test(alias),
  );
  const aliasesOutrasBases = [
    "valorPf", "valorPmc", "valorPmvg", "valorUnitarioPf", "valorUnitarioPmc", "valorUnitarioPmvg",
  ].filter((outro) => outro !== campo).flatMap((outro) => COLUNAS_ALIASES[outro]);
  const candidatos: Array<{ coluna: string; valor: unknown; aliquota?: Decimal }> = [];
  for (const [coluna, valor] of Object.entries(bruta)) {
    const nome = normalizarNomeColuna(coluna);
    if (aliasesGenericos.includes(nome)) {
      if (coluna.includes("%")) {
        throw new Error(`Cabeçalho fiscal ambíguo em ${campo}: ${coluna}`);
      }
      candidatos.push({ coluna, valor });
      continue;
    }
    const alias = aliasesGenericos.find((a) => {
      const sufixo = nome.slice(a.length);
      return nome.startsWith(a) && (
        /^_?\d/.test(sufixo) ||
        (sufixo.startsWith("_") && (coluna.includes("%") || /^_icms(?:_|$)/.test(sufixo)))
      );
    });
    if (!alias) continue;
    if (aliasesOutrasBases.some((outro) => outro.length > alias.length && (
      nome === outro || nome.startsWith(`${outro}_`)
    ))) continue;

    // Ler o cabeçalho original impede que normalização faça 18/22 virar 18,22.
    // Aceita os aliases históricos PF0/PF_18 e decimais 20_5, 20,5 ou 20.5.
    const prefixo = alias.split("_").join("[\\s_-]+");
    const percentual = removerAcentos(coluna).trim().toLowerCase().match(
      new RegExp(`^${prefixo}[\\s_]*(?:(\\d{1,3}(?:[.,_]\\d+)?)\\s*%?|\\(\\s*(\\d{1,3}(?:[.,_]\\d+)?)\\s*%?\\s*\\))$`),
    );
    if (!percentual) throw new Error(`Cabeçalho fiscal ambíguo em ${campo}: ${coluna}`);
    const aliquota = new Decimal((percentual[1] ?? percentual[2]).replace(/[,_]/, "."));
    if (aliquota.lt(0) || aliquota.gt(100)) {
      throw new Error(`Percentual fiscal inválido em ${campo}: ${coluna}`);
    }
    candidatos.push({ coluna, valor, aliquota });
  }

  const fiscais = candidatos.filter((c) => c.aliquota !== undefined);
  if (fiscais.length && !aliquotaConfirmada) {
    throw new Error(`Alíquota ICMS desconhecida para selecionar ${campo}`);
  }
  const compativeis = fiscais.filter((c) => c.aliquota!.eq(aliquotaConfirmada!));
  if (fiscais.length && !compativeis.length) {
    throw new Error(`Nenhuma coluna ${campo} corresponde ao ICMS ${aliquotaConfirmada!.toString()}%`);
  }

  // Sem opções fiscais, preservar a precedência oficial de campos Simpro/TNUMM.
  if (!fiscais.length && fonte !== "brasindice") {
    return { valor: parseDecimalFlexible(lerCampoPorAlias(norm, campo)), temColunaPercentual: false };
  }
  const preenchidos = (cols: typeof candidatos) => cols.filter(
    (c) => c.valor !== undefined && c.valor !== null && String(c.valor).trim() !== "",
  );
  if (fiscais.length && !preenchidos(compativeis).length) {
    throw new Error(`Coluna ${campo} do ICMS confirmado está vazia`);
  }
  const selecionados = preenchidos([
    ...compativeis,
    ...candidatos.filter((c) => c.aliquota === undefined),
  ]);
  let selecionado: Decimal | undefined;
  for (const candidato of selecionados) {
    const valor = parseDecimalFlexible(candidato.valor);
    if (!valor) throw new Error(`Valor inválido na coluna ${campo}: ${candidato.coluna}`);
    if (selecionado !== undefined && !selecionado.eq(valor)) {
      throw new Error(`Colunas conflitantes para ${campo} no ICMS confirmado`);
    }
    selecionado = valor;
  }
  return { valor: selecionado, temColunaPercentual: fiscais.length > 0 };
}

function inferirTipoItemCatalogo(
  valorExplicito: unknown,
  fonte: CatalogoFonte,
  fallback: CatalogoTipoItem,
): CatalogoTipoItem {
  const texto = removerAcentos(String(valorExplicito ?? "")).trim().toLowerCase();
  if (texto) {
    if (texto === "20" || texto.includes("mat") || texto.includes("opme") || texto.includes("ortese")) {
      return "material";
    }
    if (texto === "50" || texto.includes("med") || texto.includes("farm") || texto.includes("solucao")) {
      return "medicamento";
    }
    if (texto.includes("diet") || texto.includes("nutr")) return "dieta";
    if (texto.includes("gas") || texto.includes("oxig")) return "gas";
    if (texto === "30" || texto === "90" || texto.includes("out")) return "outros";
  }
  if (fonte === "simpro") return fallback === "medicamento" ? "material" : fallback;
  return fallback;
}

function inferirTabelaTissPadrao(
  fonte: CatalogoFonte,
  tipoItem: CatalogoTipoItem,
  valorExplicito: unknown,
): string | null {
  const texto = String(valorExplicito ?? "").trim();
  if (texto) return texto.slice(0, 8);
  if (fonte === "brasindice") return "20";
  if (fonte === "simpro") return tipoItem === "medicamento" ? "19" : "18";
  if (fonte === "tnumm") return tipoItem === "medicamento" ? "20" : "19";
  return null;
}

function detectarDelimitadorCsv(amostra: string): string {
  const avaliacoes: {
    delimiter: string;
    estruturaReconhecida: boolean;
    linhasConsistentes: number;
    totalLinhas: number;
  }[] = [];
  for (const delimiter of [";", "\t", "|", ","]) {
    let linhas: string[][];
    try {
      // Limita registros lógicos, não linhas físicas: uma célula entre aspas
      // pode conter delimitadores, aspas escapadas e quebras de linha.
      linhas = (parseCsv(amostra, {
        columns: false,
        delimiter,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
        relax_quotes: true,
        bom: true,
        to: 12,
      }) as string[][]).filter(
        (row) => !row.every((cell) => !cell.replace(/\x1a/g, "").trim()),
      );
    } catch {
      // Uma interpretação que não respeita as aspas não é candidata.
      continue;
    }
    if (!linhas.length) continue;

    const cabecalho = linhas[0].map(normalizarNomeColuna);
    const cabecalhoReconhecido =
      cabecalho.some((coluna) =>
        [...COLUNAS_ALIASES.codigo, ...COLUNAS_ALIASES.codigoTuss].includes(coluna),
      ) && cabecalho.some((coluna) => COLUNAS_ALIASES.descricao.includes(coluna));
    const frequencias = new Map<number, number>();
    for (const row of linhas) {
      if (row.length > 1) {
        frequencias.set(row.length, (frequencias.get(row.length) ?? 0) + 1);
      }
    }
    if (!frequencias.size) continue;

    // O primeiro registro ancora a largura quando é tabular. Um banner
    // de uma célula não impede detectar o TXT oficial sem cabeçalho.
    const linhasConsistentes = linhas[0].length > 1
      ? frequencias.get(linhas[0].length) ?? 0
      : Math.max(...frequencias.values());
    avaliacoes.push({
      delimiter,
      estruturaReconhecida: cabecalhoReconhecido || ehMatrizTxtOficialBrasindice(linhas),
      linhasConsistentes,
      totalLinhas: linhas.length,
    });
  }

  // Preserva o fallback para arquivo vazio/de uma coluna; o leitor/normalizador
  // existente continua responsável pelos erros do conteúdo, inclusive TXT.
  if (!avaliacoes.length) return ";";
  const comparar = (a: (typeof avaliacoes)[number], b: (typeof avaliacoes)[number]) =>
    Number(b.estruturaReconhecida) - Number(a.estruturaReconhecida) ||
    b.linhasConsistentes * a.totalLinhas - a.linhasConsistentes * b.totalLinhas;
  avaliacoes.sort(comparar);
  if (avaliacoes.length > 1 && comparar(avaliacoes[0], avaliacoes[1]) === 0) {
    throw new Error("Delimitador CSV ambíguo: revise o cabeçalho e os separadores do arquivo");
  }
  return avaliacoes[0].delimiter;
}

function decodificarTextoBuffer(buffer: Buffer): string {
  const utf8 = buffer.toString("utf8");
  if (utf8.includes("\ufffd")) {
    return buffer.toString("latin1");
  }
  return utf8;
}

const TIPOS_PRECO_TXT_BRASINDICE = new Set(["PFB", "PMC", "PF", "PMVG", "PFA"]);

function ehCabecalhoTxtBrasindice(cols: string[]): boolean {
  // Cabeçalho posicional do TXT oficial, não aliases fiscais do formato tabular.
  const campos = [
    ["cod_lab", "codigo_laboratorio"],
    ["laboratorio"],
    ["cod_med", "codigo_medicamento"],
    ["descricao", "medicamento"],
    ["cod_apres", "codigo_apresentacao"],
    ["apresentacao"],
    ["preco_emb", "preco_embalagem"],
    ["fator", "fator_fracionamento"],
    ["tipo", "tipo_preco"],
    ["preco_unit", "preco_unitario"],
    ["edicao"],
  ];
  return cols.length >= campos.length && campos.every((nomes, idx) =>
    nomes.includes(normalizarNomeColuna(String(cols[idx] ?? ""))),
  );
}

function ehBannerTxtBrasindice(cols: string[]): boolean {
  const preenchidas = cols.map((c) => String(c ?? "").trim()).filter(Boolean);
  if (preenchidas.length !== 1 || !String(cols[0] ?? "").trim()) return false;
  const texto = removerAcentos(preenchidas[0]).toUpperCase().replace(/\s+/g, " ");
  return /^BRASINDICE(?: ELETRONICO)?(?:\s*[-–—:]\s*EDICAO\s+\d+)?$/.test(texto) ||
    /^ICMS \d+(?:[.,]\d+)?%\s*[-–—:]\s*TABELA DE (?:MEDICAMENTOS|MATERIAIS|SOLUCOES|MATERIAIS E SOLUCOES)$/.test(texto);
}

function parseDecimalTxtBrasindice(valor: string | undefined): Decimal | undefined {
  const texto = String(valor ?? "").trim();
  // Não herdar a remoção permissiva de '%' ou espaços internos do normalizador tabular.
  if (!/^(?:R\$\s*)?[+-]?(?:\d+(?:[.,]\d+)?|\d{1,3}(?:\.\d{3})+,\d+|\d{1,3}(?:,\d{3})+\.\d+)$/i.test(texto)) return undefined;
  return parseDecimalFlexible(texto);
}

function ehLinhaDadosTxtBrasindice(row: unknown[]): boolean {
  if (!row || row.length < 11) return false;
  const col8 = String(row[8] ?? "")
    .trim()
    .toUpperCase();
  const col0 = String(row[0] ?? "").trim();
  return TIPOS_PRECO_TXT_BRASINDICE.has(col8) && /^\d{1,6}$/.test(col0);
}

/**
 * Detecta se uma matriz de células corresponde ao arquivo TXT Delimitado oficial
 * do Brasíndice Eletrônico (11 a 18 colunas, com ou sem cabeçalho, PFB/PMC/PF/PMVG na col 8).
 */
export function ehMatrizTxtOficialBrasindice(linhas: string[][]): boolean {
  let verificadas = 0;
  for (const row of linhas) {
    if (!row || row.every((c) => !String(c ?? "").trim())) continue;
    if (ehLinhaDadosTxtBrasindice(row)) return true;
    verificadas += 1;
    if (verificadas >= 10) break;
  }
  return false;
}

/**
 * Faz o parse e merge (PFB + PMC) de linhas do arquivo TXT Delimitado oficial do Brasíndice
 * Ex: "001","UNIAO QUIMICA","04111","ERGOMETRIN (Restrito Hosp.)","ALHB","0,2 mg/ml...","117.96","50","PFB","2.36","1096","0.00","S","N","90323963","3261"
 */
export function parseLinhasTxtOficialBrasindice(
  linhas: string[][],
  defaults: {
    edicaoPadrao: string;
    uf: string;
    aliquotaIcms: string | null;
    vigenciaInicioPadrao: string;
    vigenciaFimPadrao: string | null;
    tipoItemPadrao: CatalogoTipoItem;
  },
): {
  itens: CatalogoItemNormalizado[];
  errosAmostra: LinhaErroImportacaoCatalogo[];
  totalErros: number;
  totalLidas: number;
  ignorados: number;
} {
  const mapaMerge = new Map<string, CatalogoItemNormalizado>();
  const errosAmostra: LinhaErroImportacaoCatalogo[] = [];
  let totalErros = 0;
  let totalLidas = 0;
  let ignorados = 0;
  let iniciouDados = false;
  let encontrouEof = false;
  const registrarErro = (linha: number, motivo: string) => {
    totalErros += 1;
    if (errosAmostra.length < 25) errosAmostra.push({ linha, motivo });
  };

  linhas.forEach((linhaCols, idx) => {
    let cols = linhaCols;
    const linhaNumero = idx + 1;
    if (!cols || cols.length === 0 || (cols.length === 1 && !String(cols[0] ?? "").trim())) return;
    // Ctrl-Z isolado é o trailer EOF legítimo; não apagar o marcador de campos de dados.
    const preenchidas = cols.map((c) => String(c ?? "").trim()).filter(Boolean);
    if (cols.length === 1 && preenchidas[0] === "\x1a") {
      encontrouEof = true;
      return;
    }
    if (!iniciouDados && !encontrouEof &&
        (ehCabecalhoTxtBrasindice(cols) || ehBannerTxtBrasindice(cols))) return;

    iniciouDados = true;
    totalLidas += 1;
    if (encontrouEof) {
      registrarErro(linhaNumero, "Dado após marcador EOF no TXT Brasíndice");
      return;
    }
    // DOS também permite o EOF anexado ao último campo, sem uma quebra de linha.
    const ultimo = String(cols[cols.length - 1] ?? "");
    if (/\x1a\s*$/.test(ultimo)) {
      cols = [...cols];
      cols[cols.length - 1] = ultimo.replace(/\x1a\s*$/, "");
      encontrouEof = true;
    }
    const col0Raw = String(cols[0] ?? "").trim();
    const col8Raw = String(cols[8] ?? "")
      .trim()
      .toUpperCase();
    if (cols.length < 11) {
      registrarErro(linhaNumero, `Linha TXT Brasíndice com apenas ${cols.length} coluna(s)`);
      return;
    }
    if (!/^\d{1,6}$/.test(col0Raw) || !TIPOS_PRECO_TXT_BRASINDICE.has(col8Raw)) {
      registrarErro(linhaNumero, "Código de laboratório ou tipo de preço inválido no TXT Brasíndice");
      return;
    }
    if ([1, 2, 3, 4, 5, 10].some((c) => !String(cols[c] ?? "").trim()) ||
        cols.some((c) => /[\x00-\x1f\ufffd]/.test(String(c ?? "")))) {
      registrarErro(linhaNumero, "Campo obrigatório ausente ou ilegível no TXT Brasíndice");
      return;
    }

    const codLab = col0Raw;
    const laboratorio = String(cols[1] ?? "").trim();
    const codMed = String(cols[2] ?? "").trim();
    const nomeMed = String(cols[3] ?? "").trim();
    const codApres = String(cols[4] ?? "").trim();
    const apres = String(cols[5] ?? "").trim();
    const precoEmb = parseDecimalTxtBrasindice(cols[6]);
    const fatorParsed = parseDecimalTxtBrasindice(cols[7]);
    const tipoPreco = col8Raw;
    const precoUnit = parseDecimalTxtBrasindice(cols[9]);
    const pisCofins = String(cols[12] ?? "").trim() || null;

    // Ausência, ilegibilidade ou negativo em QUALQUER preço não é zero oficial.
    if (!precoEmb || !precoUnit || precoEmb.lt(0) || precoUnit.lt(0)) {
      registrarErro(linhaNumero, "Preço de embalagem ou unitário ausente, ilegível ou negativo no TXT Brasíndice");
      return;
    }
    if (!fatorParsed || fatorParsed.lte(0)) {
      registrarErro(linhaNumero, "Fator de fracionamento ausente ou inválido no TXT Brasíndice");
      return;
    }
    const fator = fatorParsed;
    // Preço livre/descontinuado ou PMC zerado de restrito: ignorar, nunca desativar.
    // Ambos os campos precisam ser zeros numéricos; os demais dados já foram validados.
    if (precoEmb.isZero() && precoUnit.isZero()) {
      ignorados += 1;
      return;
    }

    let codigoEan: string | null = null;
    let codigoTuss: string | null = null;
    let registroAnvisaTxt: string | null = null;
    let generico: "sim" | "nao" = "nao";

    for (let c = 13; c < cols.length; c++) {
      const val = String(cols[c] ?? "").trim();
      if (!val) continue;
      if (/^[SN]$/i.test(val)) {
        if (val.toUpperCase() === "S") generico = "sim";
      } else if (/^\d{12,14}$/.test(val) && !codigoEan) {
        codigoEan = val;
      } else if (/^\d{8}$/.test(val) && !codigoTuss) {
        codigoTuss = val;
      } else if (/^\d{9,11}$/.test(val) && !registroAnvisaTxt) {
        registroAnvisaTxt = val;
      }
    }
    if (!codigoTuss && registroAnvisaTxt) {
      codigoTuss = registroAnvisaTxt;
    }

    const codigoComposto =
      codLab || codMed || codApres
        ? `${codLab.padStart(3, "0")}${codMed.padStart(5, "0")}${codApres}`
        : codigoTuss ?? "";
    const codigo = codigoComposto.slice(0, 64);
    const descricao = [nomeMed, apres].filter(Boolean).join(" — ").slice(0, 500);

    if (!codigo || !descricao) {
      registrarErro(linhaNumero, "Código ou descrição ausente no TXT Brasíndice");
      return;
    }

    const unitCalc = precoUnit.gt(0) ? precoUnit : precoEmb.div(fator);
    const embCalc = precoEmb.gt(0) ? precoEmb : unitCalc.mul(fator);

    const ehRestrito = /restrito\s*hosp|\(hosp\.?\)/i.test(`${nomeMed} ${apres}`);
    const existente = mapaMerge.get(codigo);

    const isPmc = tipoPreco === "PMC";
    const isPmvg = tipoPreco === "PMVG";

    const novoItem: CatalogoItemNormalizado = existente ?? {
      fonte: "brasindice",
      uf: defaults.uf,
      aliquotaIcms: defaults.aliquotaIcms,
      tipoItem: defaults.tipoItemPadrao,
      edicao: defaults.edicaoPadrao,
      codigo,
      codigoTuss,
      codigoEan,
      codigoTissTabela: "20",
      descricao,
      laboratorio: laboratorio ? laboratorio.slice(0, 200) : null,
      apresentacao: apres ? apres.slice(0, 255) : null,
      unidade: null,
      fatorFracionamento: fator.toFixed(6),
      valorPf: null,
      valorPmc: null,
      valorPmvg: null,
      valorUnitarioPf: null,
      valorUnitarioPmc: null,
      valorUnitarioPmvg: null,
      restritoHospitalar: ehRestrito ? "sim" : "nao",
      generico,
      registroAnvisa: null,
      listaPisCofins: pisCofins ? pisCofins.slice(0, 16) : null,
      vigenciaInicio: defaults.vigenciaInicioPadrao,
      vigenciaFim: defaults.vigenciaFimPadrao,
    };

    if (ehRestrito) novoItem.restritoHospitalar = "sim";
    if (codigoTuss && !novoItem.codigoTuss) novoItem.codigoTuss = codigoTuss;
    if (codigoEan && !novoItem.codigoEan) novoItem.codigoEan = codigoEan;

    if (isPmc) {
      novoItem.valorPmc = embCalc ? embCalc.toFixed(4) : novoItem.valorPmc;
      novoItem.valorUnitarioPmc = unitCalc.toFixed(4);
    } else if (isPmvg) {
      novoItem.valorPmvg = embCalc ? embCalc.toFixed(4) : novoItem.valorPmvg;
      novoItem.valorUnitarioPmvg = unitCalc.toFixed(4);
    } else {
      novoItem.valorPf = embCalc ? embCalc.toFixed(4) : novoItem.valorPf;
      novoItem.valorUnitarioPf = unitCalc.toFixed(4);
    }

    if (existente) ignorados += 1; // A linha PFB/PMC/PMVG mesclada não desaparece da contagem.
    mapaMerge.set(codigo, novoItem);
  });

  return {
    itens: Array.from(mapaMerge.values()),
    errosAmostra,
    totalErros,
    totalLidas,
    ignorados,
  };
}

/**
 * Normaliza um registro bruto do DBF oficial da Simpro (33 colunas, ex: MSG_BANCO_COMPLETO_*.dbf).
 * Retorna `"ignorado"` para itens descontinuados/fora de linha (IDENTIF/TIP_ALT em D/L).
 */
export function normalizarRegistroDbfSimpro(
  raw: Record<string, unknown>,
  defaults: {
    edicaoPadrao: string;
    uf?: string;
    vigenciaInicioPadrao: string;
    vigenciaFimPadrao?: string | null;
    tipoItemPadrao?: CatalogoTipoItem;
  },
): CatalogoItemNormalizado | "ignorado" | { erro: string } {
  const identif = String(raw.IDENTIF ?? "").trim().toUpperCase();
  const tipAlt = String(raw.TIP_ALT ?? "").trim().toUpperCase();
  if (identif === "D" || identif === "L" || tipAlt === "D" || tipAlt === "L") {
    return "ignorado";
  }

  const codigo = String(raw.CD_SIMPRO ?? raw.CD_USUARIO ?? raw.CD_FRACAO ?? "")
    .trim()
    .slice(0, 64);
  const descricao = String(raw.DESCRICAO ?? "")
    .trim()
    .slice(0, 500);
  if (!codigo || !descricao) {
    return { erro: !codigo ? "CD_SIMPRO ausente" : "DESCRICAO ausente" };
  }

  const qtdeEmbal = parseDecimalFlexible(raw.QTDE_EMBAL);
  const qtdeFrac = parseDecimalFlexible(raw.QTDE_FRAC);
  const fator =
    qtdeEmbal && qtdeEmbal.gt(0)
      ? qtdeEmbal
      : qtdeFrac && qtdeFrac.gt(0)
        ? qtdeFrac
        : new Decimal(1);

  const pcEmFab = parseDecimalFlexible(raw.PC_EM_FAB);
  const pcFrFab = parseDecimalFlexible(raw.PC_FR_FAB);
  const pcEmUsu = parseDecimalFlexible(raw.PC_EM_USU);
  const pcEmVen = parseDecimalFlexible(raw.PC_EM_VEN);
  const pcFrUsu = parseDecimalFlexible(raw.PC_FR_USU);
  const pcFrVen = parseDecimalFlexible(raw.PC_FR_VEN);

  const pfPkg = pcEmFab && pcEmFab.gt(0) ? pcEmFab : undefined;
  const pfUnit =
    pcFrFab && pcFrFab.gt(0) ? pcFrFab : pfPkg ? pfPkg.div(fator) : undefined;

  const pmcPkgCand =
    pcEmUsu && pcEmUsu.gt(0) ? pcEmUsu : pcEmVen && pcEmVen.gt(0) ? pcEmVen : undefined;
  const pmcUnitCand =
    pcFrUsu && pcFrUsu.gt(0) ? pcFrUsu : pcFrVen && pcFrVen.gt(0) ? pcFrVen : undefined;
  const pmcUnit = pmcUnitCand ?? (pmcPkgCand ? pmcPkgCand.div(fator) : undefined);
  const pmcPkg = pmcPkgCand ?? (pmcUnit ? pmcUnit.mul(fator) : undefined);

  if (!pfUnit && !pmcUnit) {
    return "ignorado";
  }

  const cdMercado = String(raw.CD_MERCADO ?? "").trim();
  const tipoItem: CatalogoTipoItem =
    cdMercado === "50"
      ? "medicamento"
      : cdMercado === "20"
        ? "material"
        : inferirTipoItemCatalogo(cdMercado, "simpro", defaults.tipoItemPadrao ?? "material");

  const tpEmbal = String(raw.TP_EMBAL ?? "").trim();
  const tpFracao = String(raw.TP_FRACAO ?? "").trim();
  const apresentacao =
    [tpEmbal, fator.gt(1) ? `C/${fator.toString()}` : "", tpFracao].filter(Boolean).join(" ") ||
    null;

  const codigoTussRaw = String(raw.CD_TUSS ?? "").trim();
  const codigoEanRaw = String(raw.CD_BARRA ?? "").trim();
  const anvisaRaw = String(raw.CD_REG_ANV ?? raw.REG_ANVISA ?? "").trim();
  const listaRaw = String(raw.LISTA ?? "").trim();
  const hospitalar = String(raw.HOSPITALAR ?? "").trim().toUpperCase() === "S" ? "sim" : "nao";
  const generico = String(raw.GENERICO ?? "").trim().toUpperCase() === "S" ? "sim" : "nao";
  const fabrica = String(raw.FABRICA ?? raw.FABR ?? "").trim();

  return {
    fonte: "simpro",
    uf: (defaults.uf || "BR").toUpperCase(),
    aliquotaIcms: null,
    tipoItem,
    edicao: defaults.edicaoPadrao,
    codigo,
    codigoTuss: codigoTussRaw ? codigoTussRaw.slice(0, 64) : null,
    codigoEan: codigoEanRaw ? codigoEanRaw.slice(0, 32) : null,
    codigoTissTabela: tipoItem === "medicamento" ? "19" : "18",
    descricao,
    laboratorio: fabrica ? fabrica.slice(0, 200) : null,
    apresentacao: apresentacao ? apresentacao.slice(0, 255) : null,
    unidade: (tpFracao || tpEmbal || "").slice(0, 40) || null,
    fatorFracionamento: fator.toFixed(6),
    valorPf: (pfPkg ?? (pfUnit ? pfUnit.mul(fator) : undefined))?.toFixed(4) ?? null,
    valorPmc: pmcPkg?.toFixed(4) ?? null,
    valorPmvg: null,
    valorUnitarioPf: pfUnit?.toFixed(4) ?? null,
    valorUnitarioPmc: pmcUnit?.toFixed(4) ?? null,
    valorUnitarioPmvg: null,
    restritoHospitalar: hospitalar,
    generico,
    registroAnvisa: anvisaRaw ? anvisaRaw.slice(0, 32) : null,
    listaPisCofins: listaRaw ? listaRaw.slice(0, 16) : null,
    vigenciaInicio: defaults.vigenciaInicioPadrao,
    vigenciaFim: defaults.vigenciaFimPadrao ?? null,
  };
}

function extrairLinhasDeXmlSimpro(textoXml: string): Record<string, unknown>[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    parseTagValue: false,
    trimValues: true,
  });
  const doc = parser.parse(textoXml);
  const coletados: Record<string, unknown>[] = [];
  const visitar = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) visitar(el);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (
      obj.CD_SIMPRO !== undefined ||
      obj.cd_simpro !== undefined ||
      obj.CODIGO !== undefined ||
      obj.codigo !== undefined
    ) {
      coletados.push(obj);
      return;
    }
    for (const val of Object.values(obj)) {
      if (val && typeof val === "object") visitar(val);
    }
  };
  visitar(doc);
  return coletados;
}

/**
 * Detecta e converte o layout oficial Brasíndice TXT F (Posicional / largura fixa, ~441 colunas),
 * que traz PMC e PFB na mesma linha, para a matriz canônica consumida por `parseLinhasTxtOficialBrasindice`.
 */
export function extrairMatrizTxtFixoBrasindice(texto: string): string[][] | null {
  const linhasBrutas = texto.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const linhasUteis = linhasBrutas.filter(l => l.trim().length > 0 && l.trim() !== "\x1a");
  if (linhasUteis.length === 0) return null;

  // Amostra inicial para confirmar layout posicional Brasíndice TXT F (>= 360 chars, tp1 na pos 317..320)
  const amostra = linhasUteis.slice(0, Math.min(10, linhasUteis.length));
  let reconhecidas = 0;
  for (const l of amostra) {
    if (l.length < 358) continue;
    const codLab = l.slice(0, 4).trim();
    const codMed = l.slice(44, 49).trim();
    const tp1 = l.slice(317, 320).trim().toUpperCase();
    if (/^\d{1,4}$/.test(codLab) && /^\d{1,5}$/.test(codMed) && TIPOS_PRECO_TXT_BRASINDICE.has(tp1)) {
      reconhecidas++;
    }
  }
  if (reconhecidas === 0 || reconhecidas < Math.ceil(amostra.length * 0.6)) {
    return null;
  }

  const matriz: string[][] = [];
  for (const rawLine of linhasBrutas) {
    const line = rawLine.replace(/\x1a+$/, "");
    if (!line.trim()) continue;
    if (line.length < 358) {
      matriz.push([line]);
      continue;
    }

    const codLab = line.slice(0, 4).trim();
    const lab = line.slice(4, 44).trim();
    const codMed = line.slice(44, 49).trim();
    const nomeMed = line.slice(49, 129).trim();
    const codApres = line.slice(129, 133).trim();
    const apres = line.slice(133, 283).trim();
    const precoEmb1 = line.slice(283, 298).trim();
    const precoEmb2 = line.slice(298, 313).trim();
    const fatorRaw = line.slice(313, 317).trim();
    const fator = !fatorRaw || Number(fatorRaw) <= 0 ? "1" : fatorRaw;
    const tp1 = line.slice(317, 320).trim().toUpperCase();
    const precoUnit1 = line.slice(320, 335).trim();
    const tp2 = line.slice(335, 338).trim().toUpperCase();
    const precoUnit2 = line.slice(338, 353).trim();
    const edicao = line.slice(353, 358).trim();
    const ipi = line.slice(358, 363).trim();
    const pisCofins = line.slice(363, 364).trim();
    const ean = line.slice(364, 377).trim();
    const tiss = line.slice(377, 387).trim();
    const generico = line.slice(387, 388).trim();
    const tuss = line.slice(388, 396).trim();

    const p1Positivo = (Number(precoEmb1) > 0) || (Number(precoUnit1) > 0);
    const p2Valido = TIPOS_PRECO_TXT_BRASINDICE.has(tp2);
    const p2Positivo = p2Valido && ((Number(precoEmb2) > 0) || (Number(precoUnit2) > 0));

    const montarLinha = (emb: string, tp: string, unit: string): string[] => [
      codLab,
      lab,
      codMed,
      nomeMed,
      codApres,
      apres,
      emb,
      fator,
      tp,
      unit,
      edicao,
      ipi,
      pisCofins,
      ean,
      tiss,
      generico,
      tuss,
    ];

    if (p1Positivo || !p2Positivo) {
      matriz.push(montarLinha(precoEmb1, tp1, precoUnit1));
    }
    if (p2Positivo) {
      matriz.push(montarLinha(precoEmb2, tp2, precoUnit2));
    }
  }

  return matriz;
}

/**
 * Detecta e expande o layout oficial Brasíndice TXT D com preço duplo (PMC + PFB na mesma linha:
 * col[6]=emb1, col[7]=emb2, col[8]=fator, col[9]=tp1, col[10]=unit1, col[11]=tp2, col[12]=unit2)
 * para a matriz canônica consumida por `parseLinhasTxtOficialBrasindice`.
 */
export function expandirMatrizTxtDuploBrasindice(matriz: string[][]): string[][] | null {
  const amostra = matriz.filter(r => r && r.length >= 14).slice(0, 10);
  if (amostra.length === 0) return null;

  let reconhecidas = 0;
  for (const cols of amostra) {
    const col0 = String(cols[0] ?? "").trim();
    const tp1 = String(cols[9] ?? "").trim().toUpperCase();
    const tp2 = String(cols[11] ?? "").trim().toUpperCase();
    if (/^\d{1,6}$/.test(col0) && TIPOS_PRECO_TXT_BRASINDICE.has(tp1) && TIPOS_PRECO_TXT_BRASINDICE.has(tp2)) {
      reconhecidas++;
    }
  }
  if (reconhecidas === 0 || reconhecidas < Math.ceil(amostra.length * 0.6)) {
    return null;
  }

  const saida: string[][] = [];
  for (const cols of matriz) {
    if (!cols || cols.length === 0) continue;
    const col0 = String(cols[0] ?? "").trim();
    if (cols.length < 14 || !/^\d{1,6}$/.test(col0)) {
      saida.push(cols);
      continue;
    }

    const emb1 = String(cols[6] ?? "").trim();
    const emb2 = String(cols[7] ?? "").trim();
    const fatorRaw = String(cols[8] ?? "").trim();
    const fator = !fatorRaw || Number(fatorRaw) <= 0 ? "1" : fatorRaw;
    const tp1 = String(cols[9] ?? "").trim().toUpperCase();
    const unit1 = String(cols[10] ?? "").trim();
    const tp2 = String(cols[11] ?? "").trim().toUpperCase();
    const unit2 = String(cols[12] ?? "").trim();
    const edicao = String(cols[13] ?? "").trim();
    const ipi = String(cols[14] ?? "").trim();
    const pisCofins = String(cols[15] ?? "").trim();
    const extras = cols.slice(16).map(c => String(c ?? "").trim());

    const p1Positivo = Number(emb1) > 0 || Number(unit1) > 0;
    const p2Valido = TIPOS_PRECO_TXT_BRASINDICE.has(tp2);
    const p2Positivo = p2Valido && (Number(emb2) > 0 || Number(unit2) > 0);

    const montar = (emb: string, tp: string, unit: string): string[] => [
      col0,
      String(cols[1] ?? "").trim(),
      String(cols[2] ?? "").trim(),
      String(cols[3] ?? "").trim(),
      String(cols[4] ?? "").trim(),
      String(cols[5] ?? "").trim(),
      emb,
      fator,
      tp,
      unit,
      edicao,
      ipi,
      pisCofins,
      ...extras,
    ];

    if (p1Positivo || !p2Positivo) {
      saida.push(montar(emb1, tp1, unit1));
    }
    if (p2Positivo) {
      saida.push(montar(emb2, tp2, unit2));
    }
  }

  return saida;
}

function lerLinhasBrutasDeArquivo(
  buffer: Buffer,
  nomeArquivo?: string,
): { tipo: "objetos"; rows: Record<string, unknown>[] } | { tipo: "brasindice_txt"; rows: string[][] } {
  const ext = (nomeArquivo ?? "").toLowerCase();
  const isZipExcel = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b && (ext.endsWith(".xlsx") || ext.endsWith(".ods"));
  const isOleExcel =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (ext.endsWith(".xlsx") || ext.endsWith(".xls") || ext.endsWith(".ods") || isZipExcel || isOleExcel) {
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const aliasesReconhecidos = new Set([
      ...COLUNAS_ALIASES.codigo,
      ...COLUNAS_ALIASES.codigoTuss,
      ...COLUNAS_ALIASES.descricao,
      ...COLUNAS_ALIASES.valorPf,
      ...COLUNAS_ALIASES.valorPmc,
      ...COLUNAS_ALIASES.valorPmvg,
      ...COLUNAS_ALIASES.valorUnitarioPf,
    ]);
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const matriz = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: "",
        blankrows: true,
      });
      if (!matriz.length) continue;

      const matrizStr = matriz.map((row) => (row || []).map((c) => String(c ?? "")));
      if (ehMatrizTxtOficialBrasindice(matrizStr)) {
        return { tipo: "brasindice_txt", rows: matrizStr };
      }

      // Localiza a linha real de cabeçalho caso haja linhas de título/banner no topo da planilha
      let headerRowIdx = 0;
      const maxScan = Math.min(20, matrizStr.length);
      for (let r = 0; r < maxScan; r++) {
        const matches = matrizStr[r]
          .map(normalizarNomeColuna)
          .filter((h) => h && aliasesReconhecidos.has(h)).length;
        if (matches >= 2) {
          headerRowIdx = r;
          break;
        }
      }

      const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        range: headerRowIdx,
        raw: false,
        defval: "",
        blankrows: false,
      });
      if (sheetRows.length > 0) {
        return { tipo: "objetos", rows: sheetRows };
      }
    }
    return { tipo: "objetos", rows: [] };
  }

  const texto = decodificarTextoBuffer(buffer);
  const trimmedStart = texto.trimStart();
  if (ext.endsWith(".xml") || trimmedStart.startsWith("<?xml") || trimmedStart.startsWith("<")) {
    return { tipo: "objetos", rows: extrairLinhasDeXmlSimpro(texto) };
  }

  const matrizTxtFixo = extrairMatrizTxtFixoBrasindice(texto);
  if (matrizTxtFixo && matrizTxtFixo.length > 0) {
    return { tipo: "brasindice_txt", rows: matrizTxtFixo };
  }

  const delimiter = detectarDelimitadorCsv(texto);
  const matriz = parseCsv(texto, {
    columns: false,
    delimiter,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
    relax_quotes: true,
    bom: true,
  }) as string[][];

  const matrizDupla = expandirMatrizTxtDuploBrasindice(matriz);
  if (matrizDupla && matrizDupla.length > 0) {
    return { tipo: "brasindice_txt", rows: matrizDupla };
  }

  if (ehMatrizTxtOficialBrasindice(matriz)) {
    return { tipo: "brasindice_txt", rows: matriz };
  }

  const rows = parseCsv(texto, {
    columns: true,
    delimiter,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
    relax_quotes: true,
    bom: true,
  }) as Record<string, unknown>[];
  return { tipo: "objetos", rows };
}

export function normalizarLinhasCatalogo(
  linhasBrutas: Record<string, unknown>[],
  defaults: {
    fonte: CatalogoFonte;
    uf?: string | null;
    aliquotaIcms?: number | null;
    edicaoPadrao: string;
    vigenciaInicioPadrao: string;
    vigenciaFimPadrao?: string | null;
    tipoItemPadrao?: CatalogoTipoItem;
  },
): {
  itens: CatalogoItemNormalizado[];
  errosAmostra: LinhaErroImportacaoCatalogo[];
  totalErros: number;
} {
  const vigenciaPadrao = validarDataReferenciaIso(defaults.vigenciaInicioPadrao);
  const vigenciaFimPadrao = defaults.vigenciaFimPadrao
    ? validarDataReferenciaIso(defaults.vigenciaFimPadrao)
    : null;
  const tipoPadrao = defaults.tipoItemPadrao ?? (defaults.fonte === "simpro" ? "material" : "medicamento");
  const ufResolvida = normalizarUfCatalogo(defaults.uf, defaults.fonte);
  const icmsNum =
    defaults.aliquotaIcms !== undefined && defaults.aliquotaIcms !== null
      ? defaults.aliquotaIcms
      : obterAliquotaIcmsPadraoUf(ufResolvida);
  const aliquotaIcmsStr =
    icmsNum !== null && Number.isFinite(icmsNum) ? new Decimal(icmsNum).toFixed(2) : null;

  // A UF só fornece o default existente; uma coluna de outro percentual nunca o confirma.
  const aliquotaConfirmada = defaults.fonte === "brasindice" && icmsNum !== null &&
    Number.isFinite(icmsNum) && icmsNum >= 0 && icmsNum <= 100 &&
    new Decimal(icmsNum).eq(new Decimal(icmsNum).toFixed(2))
    ? new Decimal(icmsNum)
    : undefined;

  const itens: CatalogoItemNormalizado[] = [];
  const errosAmostra: LinhaErroImportacaoCatalogo[] = [];
  let totalErros = 0;

  linhasBrutas.forEach((bruta, idx) => {
    const linhaNumero = idx + 2;
    const norm: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(bruta)) {
      const chaveNorm = normalizarNomeColuna(k);
      if (chaveNorm && (norm[chaveNorm] === undefined || norm[chaveNorm] === "")) {
        norm[chaveNorm] = v;
      }
    }

    const codigoRaw = lerCampoPorAlias(norm, "codigo");
    const codigoTussRaw = lerCampoPorAlias(norm, "codigoTuss");
    const codigo = String(codigoRaw ?? codigoTussRaw ?? "").trim().slice(0, 64);
    const descricao = String(lerCampoPorAlias(norm, "descricao") ?? "").trim().slice(0, 500);

    if (!codigo || !descricao) {
      totalErros += 1;
      if (errosAmostra.length < 25) {
        errosAmostra.push({
          linha: linhaNumero,
          motivo: !codigo ? "Código ausente" : "Descrição ausente",
        });
      }
      return;
    }

    const fatorParsed = parseDecimalFlexible(lerCampoPorAlias(norm, "fatorFracionamento"));
    const fator = fatorParsed && fatorParsed.gt(0) ? fatorParsed : new Decimal(1);

    let pfPkg: Decimal | undefined;
    let pmcPkg: Decimal | undefined;
    let pfUnitExp: Decimal | undefined;
    let pmcUnitExp: Decimal | undefined;
    try {
      const selecionar = (campo: CampoPrecoFiscal) => selecionarPrecoFiscalCatalogo(
        bruta, norm, campo, aliquotaConfirmada, defaults.fonte,
      );
      const pf = selecionar("valorPf");
      const pmc = selecionar("valorPmc");
      const pfUnit = selecionar("valorUnitarioPf");
      const pmcUnit = selecionar("valorUnitarioPmc");
      for (const [pkg, unit, base] of [[pf, pfUnit, "PF"], [pmc, pmcUnit, "PMC"]] as const) {
        if ((pkg.temColunaPercentual || unit.temColunaPercentual) && pkg.valor && unit.valor &&
            !pkg.valor.eq(unit.valor.mul(fator))) {
          throw new Error(`Colunas de embalagem/unitário conflitantes para ${base} no ICMS confirmado`);
        }
      }
      pfPkg = pf.valor;
      pmcPkg = pmc.valor;
      pfUnitExp = pfUnit.valor;
      pmcUnitExp = pmcUnit.valor;
    } catch (err) {
      totalErros += 1;
      if (errosAmostra.length < 25) {
        errosAmostra.push({
          linha: linhaNumero,
          motivo: err instanceof Error ? err.message : "Seleção fiscal ambígua",
        });
      }
      return;
    }
    const pmvgPkg = parseDecimalFlexible(lerCampoPorAlias(norm, "valorPmvg"));

    const pmvgUnitExp = parseDecimalFlexible(lerCampoPorAlias(norm, "valorUnitarioPmvg"));

    const unitPf = pfUnitExp ?? (pfPkg && pfPkg.gt(0) ? pfPkg.div(fator) : undefined);
    const unitPmc = pmcUnitExp ?? (pmcPkg && pmcPkg.gt(0) ? pmcPkg.div(fator) : undefined);
    const unitPmvg = pmvgUnitExp ?? (pmvgPkg && pmvgPkg.gt(0) ? pmvgPkg.div(fator) : undefined);

    const pkgPfFinal = pfPkg && pfPkg.gt(0) ? pfPkg : unitPf ? unitPf.mul(fator) : undefined;
    const pkgPmcFinal = pmcPkg && pmcPkg.gt(0) ? pmcPkg : unitPmc ? unitPmc.mul(fator) : undefined;
    const pkgPmvgFinal = pmvgPkg && pmvgPkg.gt(0) ? pmvgPkg : unitPmvg ? unitPmvg.mul(fator) : undefined;

    if (!unitPf && !unitPmc && !unitPmvg) {
      totalErros += 1;
      if (errosAmostra.length < 25) {
        errosAmostra.push({
          linha: linhaNumero,
          motivo: `Item ${codigo} sem valor PF, PMC ou PMVG válido`,
        });
      }
      return;
    }

    let vigenciaInicio = vigenciaPadrao;
    let vigenciaFim = vigenciaFimPadrao;
    try {
      const vigIniRaw = lerCampoPorAlias(norm, "vigenciaInicio");
      if (vigIniRaw !== undefined) {
        vigenciaInicio = normalizarDataCatalogo(vigIniRaw, vigenciaPadrao);
      }
      const vigFimRaw = lerCampoPorAlias(norm, "vigenciaFim");
      if (vigFimRaw !== undefined) {
        vigenciaFim = normalizarDataCatalogo(vigFimRaw);
      }
    } catch (err) {
      totalErros += 1;
      if (errosAmostra.length < 25) {
        errosAmostra.push({
          linha: linhaNumero,
          motivo: err instanceof Error ? err.message : "Data de vigência inválida",
        });
      }
      return;
    }

    const tipoItem = inferirTipoItemCatalogo(
      lerCampoPorAlias(norm, "tipoItem"),
      defaults.fonte,
      tipoPadrao,
    );
    const edicao = String(lerCampoPorAlias(norm, "edicao") ?? defaults.edicaoPadrao)
      .trim()
      .slice(0, 40);
    const codigoTuss = codigoTussRaw ? String(codigoTussRaw).trim().slice(0, 64) : null;
    const codigoEanRaw = lerCampoPorAlias(norm, "codigoEan");
    const codigoEan = codigoEanRaw ? String(codigoEanRaw).trim().slice(0, 32) : null;
    const codigoTissTabela = inferirTabelaTissPadrao(
      defaults.fonte,
      tipoItem,
      lerCampoPorAlias(norm, "codigoTissTabela"),
    );

    const labRaw = lerCampoPorAlias(norm, "laboratorio");
    const apresRaw = lerCampoPorAlias(norm, "apresentacao");
    const unidRaw = lerCampoPorAlias(norm, "unidade");
    const anvisaRaw = lerCampoPorAlias(norm, "registroAnvisa");
    const restritoRaw = String(lerCampoPorAlias(norm, "restritoHospitalar") ?? "")
      .trim()
      .toUpperCase();
    const genericoRaw = String(lerCampoPorAlias(norm, "generico") ?? "")
      .trim()
      .toUpperCase();
    const listaRaw = lerCampoPorAlias(norm, "listaPisCofins");
    const ehRestrito =
      restritoRaw === "S" ||
      restritoRaw === "SIM" ||
      restritoRaw === "1" ||
      /restrito\s*hosp|\(hosp\.?\)/i.test(descricao);

    itens.push({
      fonte: defaults.fonte,
      uf: ufResolvida,
      aliquotaIcms: defaults.fonte === "brasindice" ? aliquotaIcmsStr : null,
      tipoItem,
      edicao: edicao || defaults.edicaoPadrao,
      codigo,
      codigoTuss,
      codigoEan,
      codigoTissTabela,
      descricao,
      laboratorio: labRaw ? String(labRaw).trim().slice(0, 200) : null,
      apresentacao: apresRaw ? String(apresRaw).trim().slice(0, 255) : null,
      unidade: unidRaw ? String(unidRaw).trim().slice(0, 40) : null,
      fatorFracionamento: fator.toFixed(6),
      valorPf: pkgPfFinal ? pkgPfFinal.toFixed(4) : null,
      valorPmc: pkgPmcFinal ? pkgPmcFinal.toFixed(4) : null,
      valorPmvg: pkgPmvgFinal ? pkgPmvgFinal.toFixed(4) : null,
      valorUnitarioPf: unitPf ? unitPf.toFixed(4) : null,
      valorUnitarioPmc: unitPmc ? unitPmc.toFixed(4) : null,
      valorUnitarioPmvg: unitPmvg ? unitPmvg.toFixed(4) : null,
      restritoHospitalar: ehRestrito ? "sim" : "nao",
      generico: genericoRaw === "S" || genericoRaw === "SIM" || genericoRaw === "1" ? "sim" : "nao",
      registroAnvisa: anvisaRaw ? String(anvisaRaw).trim().slice(0, 32) : null,
      listaPisCofins: listaRaw ? String(listaRaw).trim().slice(0, 16) : null,
      vigenciaInicio,
      vigenciaFim,
    });
  });

  return { itens, errosAmostra, totalErros };
}

export function parseArquivoCatalogoBrasindiceSimpro(params: {
  conteudoBase64: string;
  nomeArquivo?: string;
  fonte: CatalogoFonte;
  uf?: string | null;
  aliquotaIcms?: number | null;
  edicao: string;
  vigenciaInicio: string;
  vigenciaFim?: string | null;
  tipoItemPadrao?: CatalogoTipoItem;
}) {
  const base64Limpo = params.conteudoBase64.includes(",")
    ? params.conteudoBase64.split(",").pop() ?? ""
    : params.conteudoBase64;
  const buffer = Buffer.from(base64Limpo, "base64");
  if (!buffer.length) {
    throw new Error("Arquivo vazio ou base64 inválido");
  }

  const vigenciaPadrao = validarDataReferenciaIso(params.vigenciaInicio);
  const vigenciaFimPadrao = params.vigenciaFim
    ? validarDataReferenciaIso(params.vigenciaFim)
    : null;
  const ufResolvida = normalizarUfCatalogo(params.uf, params.fonte);
  const icmsNum =
    params.aliquotaIcms !== undefined && params.aliquotaIcms !== null
      ? params.aliquotaIcms
      : obterAliquotaIcmsPadraoUf(ufResolvida);
  const aliquotaIcmsStr =
    params.fonte === "brasindice" && icmsNum !== null && Number.isFinite(icmsNum)
      ? new Decimal(icmsNum).toFixed(2)
      : null;

  const extraido = lerLinhasBrutasDeArquivo(buffer, params.nomeArquivo);
  if (!extraido.rows.length) {
    throw new Error("Nenhuma linha encontrada no arquivo enviado");
  }

  if (extraido.tipo === "brasindice_txt") {
    return {
      formatoDetectado: "brasindice_txt_oficial",
      ...parseLinhasTxtOficialBrasindice(extraido.rows, {
        edicaoPadrao: params.edicao.trim(),
        uf: ufResolvida,
        aliquotaIcms: aliquotaIcmsStr,
        vigenciaInicioPadrao: vigenciaPadrao,
        vigenciaFimPadrao,
        tipoItemPadrao: params.tipoItemPadrao ?? "medicamento",
      }),
    };
  }

  return {
    totalLidas: extraido.rows.length,
    formatoDetectado: "tabular",
    ...normalizarLinhasCatalogo(extraido.rows, {
      fonte: params.fonte,
      uf: ufResolvida,
      aliquotaIcms: icmsNum,
      edicaoPadrao: params.edicao.trim(),
      vigenciaInicioPadrao: vigenciaPadrao,
      vigenciaFimPadrao,
      tipoItemPadrao: params.tipoItemPadrao,
    }),
  };
}

function toDbDate(isoDate: string | null | undefined): Date | null {
  if (!isoDate) return null;
  const valid = validarDataReferenciaIso(isoDate);
  return new Date(`${valid}T12:00:00.000Z`);
}

function normalizarIdentidadeCatalogo(valor: string): string {
  return removerAcentos(valor.normalize("NFKC")).trim().toUpperCase();
}

function mergeCatalogoItemsInMemory(itens: CatalogoItemNormalizado[]): {
  unicos: CatalogoItemNormalizado[];
  mescladosOuDuplicados: number;
} {
  const mapa = new Map<string, CatalogoItemNormalizado>();
  for (const item of itens) {
    item.codigo = normalizarIdentidadeCatalogo(item.codigo);
    item.edicao = normalizarIdentidadeCatalogo(item.edicao);
    item.uf = normalizarIdentidadeCatalogo(item.uf || "BR");
    const chave = `${item.fonte}::${item.uf}::${item.edicao}::${item.codigo}`;
    const prev = mapa.get(chave);
    if (!prev) {
      mapa.set(chave, { ...item });
      continue;
    }
    mapa.set(chave, {
      ...prev,
      ...item,
      codigoTuss: item.codigoTuss ?? prev.codigoTuss,
      codigoEan: item.codigoEan ?? prev.codigoEan,
      valorPf: item.valorPf ?? prev.valorPf,
      valorUnitarioPf: item.valorUnitarioPf ?? prev.valorUnitarioPf,
      valorPmc: item.valorPmc ?? prev.valorPmc,
      valorUnitarioPmc: item.valorUnitarioPmc ?? prev.valorUnitarioPmc,
      valorPmvg: item.valorPmvg ?? prev.valorPmvg,
      valorUnitarioPmvg: item.valorUnitarioPmvg ?? prev.valorUnitarioPmvg,
      restritoHospitalar:
        prev.restritoHospitalar === "sim" || item.restritoHospitalar === "sim" ? "sim" : "nao",
      registroAnvisa: item.registroAnvisa ?? prev.registroAnvisa,
    });
  }
  const unicos = Array.from(mapa.values());
  return {
    unicos,
    mescladosOuDuplicados: Math.max(0, itens.length - unicos.length),
  };
}

function confirmarAfetadosCatalogo(res: unknown, esperado: number, codigoErro: string): void {
  const hdr = Array.isArray(res) ? res[0] : res;
  if (
    !hdr ||
    typeof hdr !== "object" ||
    !("affectedRows" in hdr) ||
    Number((hdr as { affectedRows?: unknown }).affectedRows) !== esperado
  ) {
    throw new Error(codigoErro);
  }
}

async function registrarAuditoriaCatalogoEmTransacao(
  tx: BancoCatalogoTiss,
  params: {
    registroId: number;
    tipoAcao: string;
    usuarioId?: number | null;
    usuarioNome?: string | null;
    estabelecimentoId: number | null;
    valoresAnteriores?: Record<string, unknown> | null;
    valoresNovos: Record<string, unknown>;
  },
): Promise<void> {
  const res = await tx.insert(auditLog).values({
    tabela: "catalogo_brasindice_simpro",
    registroId: params.registroId,
    tipoAcao: params.tipoAcao,
    usuarioId:
      typeof params.usuarioId === "number" &&
      Number.isSafeInteger(params.usuarioId) &&
      params.usuarioId > 0
        ? params.usuarioId
        : 0,
    usuarioNome: params.usuarioNome?.slice(0, 255) ?? null,
    estabelecimentoId: params.estabelecimentoId,
    valoresAnteriores: params.valoresAnteriores ?? null,
    valoresNovos: params.valoresNovos,
  });
  confirmarAfetadosCatalogo(res, 1, "AUDITORIA_CATALOGO_NAO_CONFIRMADA");
}

const CAMPOS_DECIMAIS_READBACK_CATALOGO = new Set([
  "aliquotaIcms", "fatorFracionamento", "valorPf", "valorPmc", "valorPmvg",
  "valorUnitarioPf", "valorUnitarioPmc", "valorUnitarioPmvg",
]);
const CAMPOS_IDENTIDADE_READBACK_CATALOGO = new Set(["uf", "edicao", "codigo"]);

function chaveReadbackCatalogo(row: Record<string, unknown>): string {
  const partes = [row.uf, row.edicao, row.codigo];
  if (partes.some(valor => typeof valor !== "string" || !valor.trim())) {
    throw new Error("READBACK_CATALOGO_NAO_CONFIRMADO");
  }
  return partes.map(valor => normalizarIdentidadeCatalogo(valor as string)).join("::");
}

function campoPayloadCatalogoConfirmado(campo: string, lido: unknown, esperado: unknown): boolean {
  // Ausência não confirma NULL nem defaults. O payload efetivo já inclui o merge.
  if (lido === undefined || esperado === undefined) return false;
  if (lido === null || esperado === null) return lido === esperado;
  if (CAMPOS_DECIMAIS_READBACK_CATALOGO.has(campo)) {
    // DECIMAL do driver deve permanecer string: nunca Number, float ou arredondamento
    // no readback, inclusive divergências menores que a escala persistida.
    if (typeof lido !== "string" || typeof esperado !== "string" ||
        !/^[+-]?\d+(?:\.\d+)?$/.test(lido.trim()) ||
        !/^[+-]?\d+(?:\.\d+)?$/.test(esperado.trim())) return false;
    const atual = new Decimal(lido.trim());
    const alvo = new Decimal(esperado.trim());
    return atual.isFinite() && alvo.isFinite() && atual.eq(alvo);
  }
  if (campo === "vigenciaInicio" || campo === "vigenciaFim") {
    const atual = normalizarDataExecucao(lido);
    const alvo = normalizarDataExecucao(esperado);
    return atual !== undefined && alvo !== undefined && atual === alvo;
  }
  if (CAMPOS_IDENTIDADE_READBACK_CATALOGO.has(campo)) {
    return typeof lido === "string" && typeof esperado === "string" &&
      normalizarIdentidadeCatalogo(lido) === normalizarIdentidadeCatalogo(esperado);
  }
  return lido === esperado;
}

async function persistirLoteCatalogoMerge(
  db: BancoCatalogoTiss,
  lote: CatalogoItemNormalizado[],
  params: {
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    nomeArquivo?: string;
    importadoPorId?: number;
    importadoPorNome?: string;
    autorizarGlobalAdmin?: boolean;
  },
): Promise<{ inseridos: number; atualizados: number }> {
  if (!lote.length) return { inseridos: 0, atualizados: 0 };

  const escopoCondicao =
    params.estabelecimentoId === null
      ? isNull(catalogoBrasindiceSimpro.estabelecimentoId)
      : eq(catalogoBrasindiceSimpro.estabelecimentoId, params.estabelecimentoId);

  const ufsLote = [...new Set(lote.map((item) => normalizarIdentidadeCatalogo(item.uf || "BR")))];
  const edicoesLote = [...new Set(lote.map((item) => normalizarIdentidadeCatalogo(item.edicao)))];
  const codigosLote = [...new Set(lote.map((item) => normalizarIdentidadeCatalogo(item.codigo)))];
  const filtroLote = and(
    escopoCondicao,
    inArray(catalogoBrasindiceSimpro.uf, ufsLote),
    inArray(catalogoBrasindiceSimpro.edicao, edicoesLote),
    inArray(catalogoBrasindiceSimpro.codigo, codigosLote),
    eq(catalogoBrasindiceSimpro.fonte, params.fonte),
  );

  const qExistentes = db
    .select({
      id: catalogoBrasindiceSimpro.id,
      uf: catalogoBrasindiceSimpro.uf,
      edicao: catalogoBrasindiceSimpro.edicao,
      codigo: catalogoBrasindiceSimpro.codigo,
      codigoTuss: catalogoBrasindiceSimpro.codigoTuss,
      codigoEan: catalogoBrasindiceSimpro.codigoEan,
      valorPf: catalogoBrasindiceSimpro.valorPf,
      valorUnitarioPf: catalogoBrasindiceSimpro.valorUnitarioPf,
      valorPmc: catalogoBrasindiceSimpro.valorPmc,
      valorUnitarioPmc: catalogoBrasindiceSimpro.valorUnitarioPmc,
      valorPmvg: catalogoBrasindiceSimpro.valorPmvg,
      valorUnitarioPmvg: catalogoBrasindiceSimpro.valorUnitarioPmvg,
      restritoHospitalar: catalogoBrasindiceSimpro.restritoHospitalar,
      registroAnvisa: catalogoBrasindiceSimpro.registroAnvisa,
    })
    .from(catalogoBrasindiceSimpro)
    .where(filtroLote);
  const existentes = (await (typeof qExistentes.for === "function"
    ? qExistentes.for("update")
    : qExistentes)) as Array<{
    id: number;
    uf?: string | null;
    edicao: string;
    codigo: string;
    codigoTuss?: string | null;
    codigoEan?: string | null;
    valorPf?: string | null;
    valorUnitarioPf?: string | null;
    valorPmc?: string | null;
    valorUnitarioPmc?: string | null;
    valorPmvg?: string | null;
    valorUnitarioPmvg?: string | null;
    restritoHospitalar?: "sim" | "nao";
    registroAnvisa?: string | null;
  }>;

  const mapaExistentes = new Map<string, (typeof existentes)[number]>();
  for (const row of existentes) {
    const key = `${normalizarIdentidadeCatalogo(row.uf || "BR")}::${normalizarIdentidadeCatalogo(row.edicao)}::${normalizarIdentidadeCatalogo(row.codigo)}`;
    if (mapaExistentes.has(key)) throw new Error("IDENTIDADE_CATALOGO_DUPLICADA_REQUER_RECONCILIACAO");
    mapaExistentes.set(key, row);
  }

  let inseridos = 0;
  let atualizados = 0;
  const paraInserir: InsertCatalogoBrasindiceSimpro[] = [];
  const payloadsEsperados = new Map<string, InsertCatalogoBrasindiceSimpro>();

  for (const item of lote) {
    const chaveItem = `${normalizarIdentidadeCatalogo(item.uf || "BR")}::${normalizarIdentidadeCatalogo(item.edicao)}::${normalizarIdentidadeCatalogo(item.codigo)}`;
    const existing = mapaExistentes.get(chaveItem);
    const payloadBase: InsertCatalogoBrasindiceSimpro = {
      estabelecimentoId: params.estabelecimentoId,
      fonte: item.fonte,
      uf: item.uf,
      aliquotaIcms: item.aliquotaIcms,
      tipoItem: item.tipoItem,
      edicao: item.edicao,
      codigo: item.codigo,
      codigoTuss: item.codigoTuss ?? existing?.codigoTuss ?? null,
      codigoEan: item.codigoEan ?? existing?.codigoEan ?? null,
      codigoTissTabela: item.codigoTissTabela,
      descricao: item.descricao,
      laboratorio: item.laboratorio,
      apresentacao: item.apresentacao,
      unidade: item.unidade,
      fatorFracionamento: item.fatorFracionamento,
      valorPf: item.valorPf ?? existing?.valorPf ?? null,
      valorPmc: item.valorPmc ?? existing?.valorPmc ?? null,
      valorPmvg: item.valorPmvg ?? existing?.valorPmvg ?? null,
      valorUnitarioPf: item.valorUnitarioPf ?? existing?.valorUnitarioPf ?? null,
      valorUnitarioPmc: item.valorUnitarioPmc ?? existing?.valorUnitarioPmc ?? null,
      valorUnitarioPmvg: item.valorUnitarioPmvg ?? existing?.valorUnitarioPmvg ?? null,
      restritoHospitalar:
        item.restritoHospitalar === "sim" || existing?.restritoHospitalar === "sim"
          ? "sim"
          : "nao",
      generico: item.generico,
      registroAnvisa: item.registroAnvisa ?? existing?.registroAnvisa ?? null,
      listaPisCofins: item.listaPisCofins,
      vigenciaInicio: toDbDate(item.vigenciaInicio)!,
      vigenciaFim: toDbDate(item.vigenciaFim),
      ativo: "sim",
      origemArquivo: params.nomeArquivo?.slice(0, 255) ?? null,
      importadoPorId: params.importadoPorId ?? null,
      importadoPorNome: params.importadoPorNome?.slice(0, 255) ?? null,
    };
    payloadsEsperados.set(chaveItem, {
      ...payloadBase,
      ...(existing !== undefined ? { id: existing.id } : {}),
    });

    if (existing !== undefined) {
      const updRes = await db
        .update(catalogoBrasindiceSimpro)
        .set({
          aliquotaIcms: payloadBase.aliquotaIcms,
          tipoItem: payloadBase.tipoItem,
          codigoTuss: payloadBase.codigoTuss,
          codigoEan: payloadBase.codigoEan,
          codigoTissTabela: payloadBase.codigoTissTabela,
          descricao: payloadBase.descricao,
          laboratorio: payloadBase.laboratorio,
          apresentacao: payloadBase.apresentacao,
          unidade: payloadBase.unidade,
          fatorFracionamento: payloadBase.fatorFracionamento,
          valorPf: payloadBase.valorPf,
          valorPmc: payloadBase.valorPmc,
          valorPmvg: payloadBase.valorPmvg,
          valorUnitarioPf: payloadBase.valorUnitarioPf,
          valorUnitarioPmc: payloadBase.valorUnitarioPmc,
          valorUnitarioPmvg: payloadBase.valorUnitarioPmvg,
          restritoHospitalar: payloadBase.restritoHospitalar,
          generico: payloadBase.generico,
          registroAnvisa: payloadBase.registroAnvisa,
          listaPisCofins: payloadBase.listaPisCofins,
          vigenciaInicio: payloadBase.vigenciaInicio,
          vigenciaFim: payloadBase.vigenciaFim,
          ativo: "sim",
          origemArquivo: payloadBase.origemArquivo,
          importadoPorId: payloadBase.importadoPorId,
          importadoPorNome: payloadBase.importadoPorNome,
        })
        .where(and(escopoCondicao, eq(catalogoBrasindiceSimpro.id, existing.id)));
      confirmarAfetadosCatalogo(updRes, 1, "ATUALIZACAO_CATALOGO_NAO_CONFIRMADA");
      atualizados += 1;
    } else {
      paraInserir.push(payloadBase);
    }
  }

  if (paraInserir.length > 0) {
    const insRes = await db.insert(catalogoBrasindiceSimpro).values(paraInserir);
    confirmarAfetadosCatalogo(insRes, paraInserir.length, "INSERCAO_CATALOGO_NAO_CONFIRMADA");
    inseridos += paraInserir.length;
  }

  const qReadback = db
    .select()
    .from(catalogoBrasindiceSimpro)
    .where(filtroLote);
  const lidos = (await (typeof qReadback.for === "function"
    ? qReadback.for("update")
    : qReadback)) as CatalogoBrasindiceSimpro[];
  const mapaLidos = new Map<string, CatalogoBrasindiceSimpro>();
  for (const row of lidos) {
    const chave = chaveReadbackCatalogo(row);
    if (mapaLidos.has(chave)) throw new Error("READBACK_CATALOGO_IDENTIDADE_DUPLICADA");
    mapaLidos.set(chave, row);
  }
  // Confirma TODOS os campos enviados (incluindo preservados no merge) antes
  // de devolver contagens ao chamador, que só então pode auditar e comitar.
  for (const [chave, esperado] of payloadsEsperados) {
    const lido = mapaLidos.get(chave);
    if (!lido) {
      throw new Error("READBACK_CATALOGO_NAO_CONFIRMADO");
    }
    for (const campo of Object.keys(esperado) as Array<keyof InsertCatalogoBrasindiceSimpro>) {
      if (!campoPayloadCatalogoConfirmado(campo, lido[campo], esperado[campo])) {
        throw new Error("READBACK_CATALOGO_PAYLOAD_DIVERGENTE");
      }
    }
  }

  return { inseridos, atualizados };
}

async function extrairPrimeiraEntradaUtilDeZip(zipPath: string, destDir: string): Promise<{
  extractedPath: string;
  entryName: string;
}> {
  const MAX_UNCOMPRESSED_BYTES = 350 * 1024 * 1024; // 350 MB limite seguro para DBF Simpro
  const EXTENSOES_ACEITAS = [".dbf", ".txt", ".csv", ".xlsx", ".xls", ".xml"];

  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err ?? new Error("Não foi possível abrir o arquivo ZIP enviado."));
        return;
      }

      let resolvido = false;
      zipfile.readEntry();

      zipfile.on("entry", (entry) => {
        if (resolvido) return;
        const fileName = entry.fileName || "";
        if (/\/$/.test(fileName)) {
          zipfile.readEntry();
          return;
        }
        const ext = path.extname(fileName).toLowerCase();
        if (!EXTENSOES_ACEITAS.includes(ext)) {
          zipfile.readEntry();
          return;
        }
        if (entry.uncompressedSize > MAX_UNCOMPRESSED_BYTES) {
          zipfile.close();
          reject(
            new Error(
              `O arquivo interno ${path.basename(fileName)} excede o limite de segurança de 350 MB.`,
            ),
          );
          return;
        }

        const safeBase = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
        const outPath = path.join(destDir, `extracted-${Date.now()}-${safeBase}`);

        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            zipfile.close();
            reject(streamErr ?? new Error("Falha ao ler entrada do ZIP."));
            return;
          }
          resolvido = true;
          const writeStream = fs.createWriteStream(outPath);
          pipeline(readStream, writeStream)
            .then(() => {
              zipfile.close();
              resolve({ extractedPath: outPath, entryName: path.basename(fileName) });
            })
            .catch((pipeErr) => {
              zipfile.close();
              reject(pipeErr);
            });
        });
      });

      zipfile.on("end", () => {
        if (!resolvido) {
          reject(
            new Error(
              "Nenhum arquivo compatível (.dbf, .txt, .csv, .xlsx, .xml) encontrado dentro do ZIP.",
            ),
          );
        }
      });

      zipfile.on("error", (zipErr) => {
        if (!resolvido) reject(zipErr);
      });
    });
  });
}

/**
 * Importa arquivos de catálogo diretamente a partir de arquivo em disco (suporta Simpro .DBF de 260k+
 * registros, .ZIP contendo .DBF/.TXT, .TXT Brasíndice, .CSV, .XLSX e .XML sem estourar RAM).
 */
export async function importarCatalogoBrasindiceSimproDeArquivo(
  db: BancoCatalogoTiss,
  params: {
    filePath: string;
    nomeArquivoOriginal: string;
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    uf?: string | null;
    aliquotaIcms?: number | null;
    edicao: string;
    vigenciaInicio: string;
    vigenciaFim?: string | null;
    tipoItemPadrao?: CatalogoTipoItem;
    importadoPorId?: number;
    importadoPorNome?: string;
    autorizarGlobalAdmin?: boolean;
    finalizacaoTransacional?: FinalizacaoTransacionalCatalogo;
  },
): Promise<ResultadoImportacaoCatalogo> {

  if (params.estabelecimentoId === null && params.autorizarGlobalAdmin !== true) {
    throw new Error("Importação global bloqueada sem autorização explícita de administrador (F07).");
  }
  const vigenciaInicio = validarDataReferenciaIso(params.vigenciaInicio);
  const vigenciaFim = params.vigenciaFim ? validarDataReferenciaIso(params.vigenciaFim) : null;
  const ufResolvida = normalizarUfCatalogo(params.uf, params.fonte);
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "cat-matmed-work-"));
  let targetPath = params.filePath;
  let targetName = params.nomeArquivoOriginal;

  try {
    const headerBuf = Buffer.alloc(4);
    const fh = await fsp.open(params.filePath, "r");
    try {
      await fh.read(headerBuf, 0, 4, 0);
    } finally {
      await fh.close();
    }

    const extOrig = path.extname(params.nomeArquivoOriginal).toLowerCase();
    const isZipContainer =
      extOrig === ".zip" ||
      (headerBuf[0] === 0x50 &&
        headerBuf[1] === 0x4b &&
        !extOrig.endsWith(".xlsx") &&
        !extOrig.endsWith(".ods"));

    if (isZipContainer) {
      const extracted = await extrairPrimeiraEntradaUtilDeZip(params.filePath, tempDir);
      targetPath = extracted.extractedPath;
      targetName = extracted.entryName;
    }

    const extTarget = path.extname(targetName).toLowerCase();
    if (extTarget === ".dbf") {
      const dbf = await DBFFile.open(targetPath, { encoding: "cp850" });
      const totalRegistros = dbf.recordCount;
      const READ_CHUNK = 4000;
      const DB_BATCH = 500;

      let totalLidas = 0;
      let inseridos = 0;
      let atualizados = 0;
      let ignorados = 0;
      let totalErros = 0;
      const errosAmostra: LinhaErroImportacaoCatalogo[] = [];

      if (!db.transaction) throw new Error("TRANSACAO_IMPORTACAO_CATALOGO_OBRIGATORIA");
      return await db.transaction(async (tx) => {
        const anchorId = await adquirirAncoraCatalogoEmTransacao(
          tx,
          params.estabelecimentoId,
          params.autorizarGlobalAdmin,
        );
        while (totalLidas < totalRegistros) {
          const records = (await dbf.readRecords(READ_CHUNK)) as Record<string, unknown>[];
          if (!records.length) break;

          const normalizadosChunk: CatalogoItemNormalizado[] = [];
          for (let i = 0; i < records.length; i++) {
            const linhaNum = totalLidas + i + 1;
            const res = normalizarRegistroDbfSimpro(records[i], {
              edicaoPadrao: params.edicao.trim(),
              uf: ufResolvida,
              vigenciaInicioPadrao: vigenciaInicio,
              vigenciaFimPadrao: vigenciaFim,
              tipoItemPadrao: params.tipoItemPadrao ?? "material",
            });
            if (res === "ignorado") {
              ignorados += 1;
            } else if ("erro" in res) {
              totalErros += 1;
              if (errosAmostra.length < 25) {
                errosAmostra.push({ linha: linhaNum, motivo: res.erro });
              }
            } else {
              normalizadosChunk.push(res);
            }
          }
          totalLidas += records.length;
          if (totalErros > 0) {
            const primeiroErro = errosAmostra[0]
              ? ` Ex.: Linha ${errosAmostra[0].linha}: ${errosAmostra[0].motivo}.`
              : "";
            throw new Error(`Edição inválida: nenhuma linha será publicada.${primeiroErro}`);
          }

          const { unicos, mescladosOuDuplicados } = mergeCatalogoItemsInMemory(normalizadosChunk);
          ignorados += mescladosOuDuplicados;

          for (let b = 0; b < unicos.length; b += DB_BATCH) {
            const slice = unicos.slice(b, b + DB_BATCH);
            const gravado = await persistirLoteCatalogoMerge(tx, slice, {
              estabelecimentoId: params.estabelecimentoId,
              fonte: "simpro",
              nomeArquivo: params.nomeArquivoOriginal,
              importadoPorId: params.importadoPorId,
              importadoPorNome: params.importadoPorNome,
            });
            inseridos += gravado.inseridos;
            atualizados += gravado.atualizados;
          }
        }
        await registrarAuditoriaCatalogoEmTransacao(tx, {
          registroId: anchorId,
          tipoAcao: "import",
          usuarioId: params.importadoPorId,
          usuarioNome: params.importadoPorNome,
          estabelecimentoId: params.estabelecimentoId,
          valoresNovos: {
            fonte: "simpro",
            uf: ufResolvida,
            edicao: params.edicao.trim(),
            inseridos,
            atualizados,
            ignorados,
          },
        });
        const resultado: ResultadoImportacaoCatalogo = {
          inseridos,
          atualizados,
          ignorados,
          totalLidas,
          errosAmostra,
          totalErros,
          formatoDetectado: isZipContainer ? "simpro_zip_dbf" : "simpro_dbf",
        };
        // Falha no resultado/CAS/hash também aborta lotes e audit. Nada de
        // HTTP 200 separado depois do COMMIT nem outra transação neste ponto.
        await params.finalizacaoTransacional?.(tx, resultado);
        return resultado;
      });
    }

    const fileBuf = await fsp.readFile(targetPath);
    return await importarCatalogoBrasindiceSimpro(db, {
      estabelecimentoId: params.estabelecimentoId,
      fonte: params.fonte,
      uf: ufResolvida,
      aliquotaIcms: params.aliquotaIcms,
      edicao: params.edicao,
      vigenciaInicio,
      vigenciaFim,
      tipoItemPadrao: params.tipoItemPadrao,
      nomeArquivo: targetName,
      conteudoBuffer: fileBuf,
      importadoPorId: params.importadoPorId,
      importadoPorNome: params.importadoPorNome,
      autorizarGlobalAdmin: params.autorizarGlobalAdmin,
      finalizacaoTransacional: params.finalizacaoTransacional,
    });
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function importarCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    uf?: string | null;
    aliquotaIcms?: number | null;
    edicao: string;
    vigenciaInicio: string;
    vigenciaFim?: string | null;
    tipoItemPadrao?: CatalogoTipoItem;
    nomeArquivo?: string;
    conteudoBase64?: string;
    conteudoBuffer?: Buffer;
    itensManuais?: Record<string, unknown>[];
    importadoPorId?: number;
    importadoPorNome?: string;
    autorizarGlobalAdmin?: boolean;
    finalizacaoTransacional?: FinalizacaoTransacionalCatalogo;
  },
): Promise<ResultadoImportacaoCatalogo> {

  if (params.estabelecimentoId === null && params.autorizarGlobalAdmin !== true) {
    throw new Error("Importação global bloqueada sem autorização explícita de administrador (F07).");
  }
  const extNome = path.extname(params.nomeArquivo ?? "").toLowerCase();
  if ((params.conteudoBuffer || params.conteudoBase64) && (extNome === ".dbf" || extNome === ".zip")) {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "cat-b64-dbf-"));
    const tmpFile = path.resolve(tmpDir, `catalogo${extNome}`);
    if (path.dirname(tmpFile) !== path.resolve(tmpDir)) throw new Error("Arquivo fora do diretório temporário");
    try {
      const buf =
        params.conteudoBuffer ??
        Buffer.from(
          params.conteudoBase64!.includes(",")
            ? params.conteudoBase64!.split(",").pop() ?? ""
            : params.conteudoBase64!,
          "base64",
        );
      await fsp.writeFile(tmpFile, buf);
      return await importarCatalogoBrasindiceSimproDeArquivo(db, {
        filePath: tmpFile,
        nomeArquivoOriginal: params.nomeArquivo || `catalogo${extNome}`,
        estabelecimentoId: params.estabelecimentoId,
        fonte: params.fonte,
        uf: params.uf,
        aliquotaIcms: params.aliquotaIcms,
        edicao: params.edicao,
        vigenciaInicio: params.vigenciaInicio,
        vigenciaFim: params.vigenciaFim,
        tipoItemPadrao: params.tipoItemPadrao,
        importadoPorId: params.importadoPorId,
        importadoPorNome: params.importadoPorNome,
        autorizarGlobalAdmin: params.autorizarGlobalAdmin,
        finalizacaoTransacional: params.finalizacaoTransacional,
      });
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  const base64Efetivo =
    params.conteudoBase64 ??
    (params.conteudoBuffer ? params.conteudoBuffer.toString("base64") : undefined);

  const parsed = base64Efetivo
    ? parseArquivoCatalogoBrasindiceSimpro({
        conteudoBase64: base64Efetivo,
        nomeArquivo: params.nomeArquivo,
        fonte: params.fonte,
        uf: params.uf,
        aliquotaIcms: params.aliquotaIcms,
        edicao: params.edicao,
        vigenciaInicio: params.vigenciaInicio,
        vigenciaFim: params.vigenciaFim ?? null,
        tipoItemPadrao: params.tipoItemPadrao,
      })
    : {
        totalLidas: params.itensManuais?.length ?? 0,
        formatoDetectado: "manual",
        ...normalizarLinhasCatalogo(params.itensManuais ?? [], {
          fonte: params.fonte,
          uf: params.uf !== undefined ? params.uf : "BR",
          aliquotaIcms: params.aliquotaIcms,
          edicaoPadrao: params.edicao.trim(),
          vigenciaInicioPadrao: params.vigenciaInicio,
          vigenciaFimPadrao: params.vigenciaFim ?? null,
          tipoItemPadrao: params.tipoItemPadrao,
        }),
      };

  const { unicos: itensUnicos, mescladosOuDuplicados } = mergeCatalogoItemsInMemory(
    parsed.itens,
  );
  const ignoradosParser = "ignorados" in parsed && typeof parsed.ignorados === "number"
    ? parsed.ignorados
    : 0;
  const ignorados = mescladosOuDuplicados + ignoradosParser;

  let inseridos = 0;
  let atualizados = 0;
  const CHUNK_SIZE = 200;

  if (params.estabelecimentoId === null && params.autorizarGlobalAdmin !== true) {
    throw new Error("Importação global bloqueada sem autorização explícita de administrador (F07).");
  }
  if (!db.transaction) throw new Error("TRANSACAO_IMPORTACAO_CATALOGO_OBRIGATORIA");
  if (parsed.totalErros) {
    const primeiroErro = parsed.errosAmostra[0]
      ? ` Ex.: Linha ${parsed.errosAmostra[0].linha}: ${parsed.errosAmostra[0].motivo}.`
      : "";
    throw new Error(`Edição inválida: nenhuma linha será publicada.${primeiroErro}`);
  }
  if (!itensUnicos.length) {
    throw new Error(
      `Nenhum item válido com código, descrição e preço positivo foi encontrado no arquivo (formato: ${parsed.formatoDetectado ?? "desconhecido"}). Verifique se o arquivo é o TXT Delimitado oficial do Brasíndice ou planilha com colunas Código, Descrição e PF/PMC.`,
    );
  }
  try {
    return await db.transaction(async tx => {
      const anchorId = await adquirirAncoraCatalogoEmTransacao(
        tx,
        params.estabelecimentoId,
        params.autorizarGlobalAdmin,
      );
      for (let i = 0; i < itensUnicos.length; i += CHUNK_SIZE) {
        const lote = itensUnicos.slice(i, i + CHUNK_SIZE);
        const gravado = await persistirLoteCatalogoMerge(tx, lote, {
          estabelecimentoId: params.estabelecimentoId,
          fonte: params.fonte,
          nomeArquivo: params.nomeArquivo,
          importadoPorId: params.importadoPorId,
          importadoPorNome: params.importadoPorNome,
          autorizarGlobalAdmin: params.autorizarGlobalAdmin,
        });
        inseridos += gravado.inseridos;
        atualizados += gravado.atualizados;
      }
      await registrarAuditoriaCatalogoEmTransacao(tx, {
        registroId: anchorId,
        tipoAcao: "import",
        usuarioId: params.importadoPorId,
        usuarioNome: params.importadoPorNome,
        estabelecimentoId: params.estabelecimentoId,
        valoresNovos: {
          fonte: params.fonte,
          uf: itensUnicos[0]?.uf ?? params.uf ?? "BR",
          edicao: params.edicao.trim(),
          inseridos,
          atualizados,
          ignorados,
        },
      });
      const resultado: ResultadoImportacaoCatalogo = {
        inseridos,
        atualizados,
        ignorados,
        totalLidas: parsed.totalLidas,
        errosAmostra: parsed.errosAmostra,
        totalErros: parsed.totalErros,
        formatoDetectado: parsed.formatoDetectado,
      };
      await params.finalizacaoTransacional?.(tx, resultado);
      return resultado;
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "A tabela catalogo_brasindice_simpro ainda não existe neste banco. Execute a migration 0148_catalogo_brasindice_simpro_tiss.sql antes de importar.",
      );
    }
    throw error;
  }
}

export async function listarCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  filtros: {
    estabelecimentoId?: number | null;
    incluirGlobais?: boolean;
    fonte?: CatalogoFonte;
    uf?: string | null;
    tipoItem?: CatalogoTipoItem;
    edicao?: string;
    busca?: string;
    somenteAtivos?: boolean;
    dataReferencia?: string;
    page?: number;
    pageSize?: number;
  },
) {

  const page = Math.max(1, filtros.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, filtros.pageSize ?? 50));
  const condicoes: SQL[] = [];

  if (filtros.estabelecimentoId && filtros.estabelecimentoId > 0) {
    if (filtros.incluirGlobais !== false) {
      condicoes.push(
        or(
          eq(catalogoBrasindiceSimpro.estabelecimentoId, filtros.estabelecimentoId),
          isNull(catalogoBrasindiceSimpro.estabelecimentoId),
        )!,
      );
    } else {
      condicoes.push(eq(catalogoBrasindiceSimpro.estabelecimentoId, filtros.estabelecimentoId));
    }
  } else {
    condicoes.push(isNull(catalogoBrasindiceSimpro.estabelecimentoId));
  }

  if (filtros.fonte) condicoes.push(eq(catalogoBrasindiceSimpro.fonte, filtros.fonte));
  if (filtros.uf?.trim()) {
    condicoes.push(eq(catalogoBrasindiceSimpro.uf, filtros.uf.trim().toUpperCase()));
  }
  if (filtros.tipoItem) condicoes.push(eq(catalogoBrasindiceSimpro.tipoItem, filtros.tipoItem));
  if (filtros.edicao?.trim()) condicoes.push(eq(catalogoBrasindiceSimpro.edicao, filtros.edicao.trim()));
  if (filtros.somenteAtivos !== false) condicoes.push(eq(catalogoBrasindiceSimpro.ativo, "sim"));

  if (filtros.dataReferencia) {
    const dataIso = validarDataReferenciaIso(filtros.dataReferencia);
    const dataRef = toDbDate(dataIso)!;
    condicoes.push(lte(catalogoBrasindiceSimpro.vigenciaInicio, dataRef));
    condicoes.push(
      or(
        isNull(catalogoBrasindiceSimpro.vigenciaFim),
        sql`${catalogoBrasindiceSimpro.vigenciaFim} >= ${dataIso}`,
      )!,
    );
  }

  if (filtros.busca?.trim()) {
    const termo = `%${filtros.busca.trim()}%`;
    condicoes.push(
      or(
        sql`${catalogoBrasindiceSimpro.codigo} LIKE ${termo}`,
        sql`${catalogoBrasindiceSimpro.codigoTuss} LIKE ${termo}`,
        sql`${catalogoBrasindiceSimpro.codigoEan} LIKE ${termo}`,
        sql`${catalogoBrasindiceSimpro.descricao} LIKE ${termo}`,
        sql`${catalogoBrasindiceSimpro.laboratorio} LIKE ${termo}`,
        sql`${catalogoBrasindiceSimpro.registroAnvisa} LIKE ${termo}`,
      )!,
    );
  }

  const whereClause = condicoes.length > 0 ? and(...condicoes) : undefined;

  try {
    const [{ total }] = (await db
      .select({ total: sql<number>`COUNT(*)` })
      .from(catalogoBrasindiceSimpro)
      .where(whereClause)) as Array<{ total: number }>;

    const itens = (await db
      .select()
      .from(catalogoBrasindiceSimpro)
      .where(whereClause)
      .orderBy(
        desc(catalogoBrasindiceSimpro.vigenciaInicio),
        desc(catalogoBrasindiceSimpro.id),
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize)) as CatalogoBrasindiceSimpro[];

    return {
      itens,
      total: Number(total ?? 0),
      page,
      pageSize,
      migrationPendente: false,
    };
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      return {
        itens: [] as CatalogoBrasindiceSimpro[],
        total: 0,
        page,
        pageSize,
        migrationPendente: true,
      };
    }
    throw error;
  }
}

export async function resumoCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  estabelecimentoId?: number | null,
) {

  const condicoes: SQL[] = [eq(catalogoBrasindiceSimpro.ativo, "sim")];
  if (estabelecimentoId && estabelecimentoId > 0) {
    condicoes.push(
      or(
        eq(catalogoBrasindiceSimpro.estabelecimentoId, estabelecimentoId),
        isNull(catalogoBrasindiceSimpro.estabelecimentoId),
      )!,
    );
  } else {
    condicoes.push(isNull(catalogoBrasindiceSimpro.estabelecimentoId));
  }

  try {
    const edicoes = await db
      .select({
        fonte: catalogoBrasindiceSimpro.fonte,
        uf: catalogoBrasindiceSimpro.uf,
        aliquotaIcms: catalogoBrasindiceSimpro.aliquotaIcms,
        edicao: catalogoBrasindiceSimpro.edicao,
        estabelecimentoId: catalogoBrasindiceSimpro.estabelecimentoId,
        vigenciaInicio: catalogoBrasindiceSimpro.vigenciaInicio,
        vigenciaFim: catalogoBrasindiceSimpro.vigenciaFim,
        totalItens: sql<number>`COUNT(*)`,
      })
      .from(catalogoBrasindiceSimpro)
      .where(and(...condicoes))
      .groupBy(
        catalogoBrasindiceSimpro.fonte,
        catalogoBrasindiceSimpro.uf,
        catalogoBrasindiceSimpro.aliquotaIcms,
        catalogoBrasindiceSimpro.edicao,
        catalogoBrasindiceSimpro.estabelecimentoId,
        catalogoBrasindiceSimpro.vigenciaInicio,
        catalogoBrasindiceSimpro.vigenciaFim,
      )
      .orderBy(desc(catalogoBrasindiceSimpro.vigenciaInicio));

    const totalItens = (edicoes as Array<{ totalItens: number }>).reduce(
      (acc, e) => acc + Number(e.totalItens ?? 0),
      0,
    );

    return {
      edicoes,
      totalItens,
      migrationPendente: false,
    };
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      return {
        edicoes: [],
        totalItens: 0,
        migrationPendente: true,
      };
    }
    throw error;
  }
}

async function adquirirAncoraCatalogoEmTransacao(
  tx: BancoCatalogoTiss,
  estabelecimentoId: number | null,
  autorizarGlobalAdmin?: boolean,
): Promise<number> {
  if (estabelecimentoId === null && autorizarGlobalAdmin !== true) {
    throw new Error("Operação global de catálogo bloqueada sem autorização explícita de administrador (F07).");
  }
  const baseAnchorQuery = tx.select({ id: estabelecimentos.id }).from(estabelecimentos);
  const scopedAnchorQuery =
    estabelecimentoId === null
      ? (typeof baseAnchorQuery.orderBy === "function"
          ? baseAnchorQuery.orderBy(asc(estabelecimentos.id))
          : baseAnchorQuery)
      : baseAnchorQuery.where(eq(estabelecimentos.id, estabelecimentoId));
  const [anchor] = await scopedAnchorQuery.limit(1).for("update");
  if (!anchor || !Number.isSafeInteger(Number(anchor.id)) || Number(anchor.id) <= 0) {
    throw new Error(
      estabelecimentoId === null
        ? "ANCORA_ESTABELECIMENTO_GLOBAL_NAO_ENCONTRADA"
        : "ESTABELECIMENTO_CATALOGO_NAO_ENCONTRADO",
    );
  }
  return Number(anchor.id);
}

export async function desativarItemCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    id: number;
    ativo: "sim" | "nao";
    estabelecimentoId?: number | null;
    autorizarGlobalAdmin?: boolean;
    usuarioId?: number | null;
    usuarioNome?: string | null;
  },
) {
  if (!db.transaction) throw new Error("TRANSACAO_CATALOGO_OBRIGATORIA");
  return db.transaction(async (tx) => {
    const qItem = tx
      .select({
        id: catalogoBrasindiceSimpro.id,
        estabelecimentoId: catalogoBrasindiceSimpro.estabelecimentoId,
        ativo: catalogoBrasindiceSimpro.ativo,
      })
      .from(catalogoBrasindiceSimpro)
      .where(eq(catalogoBrasindiceSimpro.id, params.id))
      .limit(1);
    const [atual] = await (typeof qItem.for === "function" ? qItem.for("update") : qItem);
    if (!atual) throw new Error("ITEM_CATALOGO_NAO_ENCONTRADO");
    if (params.estabelecimentoId !== undefined && atual.estabelecimentoId !== params.estabelecimentoId) {
      throw new Error("ESCOPO_CATALOGO_DIVERGENTE");
    }
    await adquirirAncoraCatalogoEmTransacao(tx, atual.estabelecimentoId ?? null, params.autorizarGlobalAdmin);
    const escopo =
      atual.estabelecimentoId === null
        ? isNull(catalogoBrasindiceSimpro.estabelecimentoId)
        : eq(catalogoBrasindiceSimpro.estabelecimentoId, atual.estabelecimentoId);
    const res = await tx
      .update(catalogoBrasindiceSimpro)
      .set({ ativo: params.ativo })
      .where(and(eq(catalogoBrasindiceSimpro.id, params.id), escopo));
    confirmarAfetadosCatalogo(res, 1, "ATUALIZACAO_CATALOGO_NAO_CONFIRMADA");
    await registrarAuditoriaCatalogoEmTransacao(tx, {
      registroId: params.id,
      tipoAcao: "status",
      usuarioId: params.usuarioId,
      usuarioNome: params.usuarioNome,
      estabelecimentoId: atual.estabelecimentoId ?? null,
      valoresAnteriores: { ativo: atual.ativo ?? null },
      valoresNovos: { ativo: params.ativo },
    });
    return { sucesso: true };
  });
}

export async function excluirEdicaoCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    edicao: string;
    uf?: string | null;
    autorizarGlobalAdmin?: boolean;
    usuarioId?: number | null;
    usuarioNome?: string | null;
  },
) {
  if (!db.transaction) throw new Error("TRANSACAO_CATALOGO_OBRIGATORIA");
  const edicaoNorm = normalizarIdentidadeCatalogo(params.edicao);
  const ufFiltro = params.uf?.trim() ? normalizarIdentidadeCatalogo(params.uf) : null;
  return db.transaction(async (tx) => {
    const anchorId = await adquirirAncoraCatalogoEmTransacao(
      tx,
      params.estabelecimentoId,
      params.autorizarGlobalAdmin,
    );
    const escopo =
      params.estabelecimentoId === null
        ? isNull(catalogoBrasindiceSimpro.estabelecimentoId)
        : eq(catalogoBrasindiceSimpro.estabelecimentoId, params.estabelecimentoId);
    const conds: SQL[] = [escopo, eq(catalogoBrasindiceSimpro.fonte, params.fonte)];
    if (ufFiltro) conds.push(eq(catalogoBrasindiceSimpro.uf, ufFiltro));
    const qRows = tx
      .select({
        id: catalogoBrasindiceSimpro.id,
        edicao: catalogoBrasindiceSimpro.edicao,
        uf: catalogoBrasindiceSimpro.uf,
      })
      .from(catalogoBrasindiceSimpro)
      .where(and(...conds));
    const rows = (await (typeof qRows.for === "function" ? qRows.for("update") : qRows)) as Array<{
      id: number;
      edicao: string;
      uf?: string | null;
    }>;
    const ids = rows
      .filter(
        (r) =>
          normalizarIdentidadeCatalogo(r.edicao) === edicaoNorm &&
          (!ufFiltro || normalizarIdentidadeCatalogo(r.uf || "BR") === ufFiltro),
      )
      .map((r) => r.id);
    if (ids.length === 0) return { sucesso: true, removidos: 0 };
    const res = await tx
      .delete(catalogoBrasindiceSimpro)
      .where(and(escopo, inArray(catalogoBrasindiceSimpro.id, ids)));
    confirmarAfetadosCatalogo(res, ids.length, "EXCLUSAO_CATALOGO_NAO_CONFIRMADA");
    await registrarAuditoriaCatalogoEmTransacao(tx, {
      registroId: anchorId,
      tipoAcao: "delete_edition",
      usuarioId: params.usuarioId,
      usuarioNome: params.usuarioNome,
      estabelecimentoId: params.estabelecimentoId,
      valoresAnteriores: { ids, edicao: edicaoNorm, uf: ufFiltro, fonte: params.fonte },
      valoresNovos: { removidos: ids.length },
    });
    return { sucesso: true, removidos: ids.length };
  });
}

export function inferirFontePorCodigoTabelaTiss(
  codigoTabela?: string | null,
  tipoDespesa?: string | null,
): CatalogoFonte | undefined {
  const tab = (codigoTabela ?? "").trim();
  if (tab === "20") return "brasindice";
  if (tab === "18" || tab === "19") return "simpro";
  if (tab === "00" || tab === "98") {
    const tipo = (tipoDespesa ?? "").toLowerCase();
    if (tipo === "medicamento") return "brasindice";
    if (tipo === "material") return "simpro";
  }
  return undefined;
}

export function selecionarReferenciaMatMedAplicavel(
  candidatos: readonly CatalogoBrasindiceSimpro[],
  params: {
    estabelecimentoId?: number | null;
    ufPreferencial?: string | null;
    ufHospital?: string | null;
    fontePreferencial?: CatalogoFonte;
    fontesPermitidas?: readonly CatalogoFonte[];
    codigoItem: string;
    dataExecucao: string;
  },
): {
  item: CatalogoBrasindiceSimpro;
  matchTipo: "codigo_exato" | "codigo_tuss" | "codigo_ean";
} | null {
  const codigoAlvo = params.codigoItem.trim();
  if (!codigoAlvo) return null;
  const dataRef = validarDataReferenciaIso(params.dataExecucao);
  const estabAlvo = params.estabelecimentoId ?? null;
  const ufAlvo = (params.ufPreferencial ?? params.ufHospital)?.trim().toUpperCase() || null;
  const permitidasSet = params.fontesPermitidas?.length
    ? new Set(params.fontesPermitidas)
    : null;

  const avaliados = candidatos
    .map((item) => {
      if (item.ativo !== "sim") return null;
      if (permitidasSet && !permitidasSet.has(item.fonte)) return null;
      if (item.estabelecimentoId !== null && item.estabelecimentoId !== estabAlvo) return null;

      // Isolamento estadual de ICMS: se o item pertence a uma UF específica (ex: GO vs SP),
      // não cruzar com hospital de outra UF quando ufAlvo for informada.
      const itemUf = String(item.uf ?? "").trim().toUpperCase();
      if (!ufAlvo || ALIQUOTAS_ICMS_UF_PADRAO[ufAlvo] === undefined || ALIQUOTAS_ICMS_UF_PADRAO[itemUf] === undefined || (itemUf !== "BR" && itemUf !== ufAlvo)) {
        return null;
      }

      // Alíquota cadastrada é requisito, não inferência fiscal hardcoded.
      if (item.fonte === "brasindice" && (item.aliquotaIcms == null || !Number.isFinite(Number(item.aliquotaIcms)) ||
          Number(item.aliquotaIcms) < 0 || Number(item.aliquotaIcms) > 100)) return null;
      const vigIni = normalizarDataExecucao(item.vigenciaInicio);
      if (!vigIni || vigIni > dataRef) return null;
      if (item.vigenciaFim) {
        const vigFim = normalizarDataExecucao(item.vigenciaFim);
        if (!vigFim || vigFim < dataRef) return null;
      }

      let matchRank = 0;
      let matchTipo: "codigo_exato" | "codigo_tuss" | "codigo_ean" | null = null;
      if (item.codigo.trim() === codigoAlvo) {
        matchRank = 3;
        matchTipo = "codigo_exato";
      } else if ((item.codigoTuss ?? "").trim() === codigoAlvo) {
        matchRank = 2;
        matchTipo = "codigo_tuss";
      } else if ((item.codigoEan ?? "").trim() === codigoAlvo) {
        matchRank = 1;
        matchTipo = "codigo_ean";
      }
      if (!matchTipo) return null;

      const fonteMatch = params.fontePreferencial
        ? Number(item.fonte === params.fontePreferencial)
        : 0;
      const estabMatch = Number(estabAlvo !== null && item.estabelecimentoId === estabAlvo);
      const ufMatch = Number(ufAlvo !== null && itemUf === ufAlvo);
      const vigMs = new Date(`${vigIni}T00:00:00.000Z`).getTime();

      return { item, matchTipo, matchRank, fonteMatch, estabMatch, ufMatch, vigMs };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort(
      (a, b) =>
        // Um alias da fonte solicitada não pode perder para código exato de outra fonte.
        // Os filtros de escopo/UF/vigência e a preferência hospitalar permanecem acima/abaixo.
        b.fonteMatch - a.fonteMatch ||
        b.matchRank - a.matchRank ||
        b.estabMatch - a.estabMatch ||
        b.ufMatch - a.ufMatch ||
        b.vigMs - a.vigMs ||
        b.item.id - a.item.id,
    );

  if (!avaliados.length) return null;
  const primeiro = avaliados[0];
  if (avaliados.slice(1).some(a => a.matchRank === primeiro.matchRank && a.fonteMatch === primeiro.fonteMatch &&
      a.estabMatch === primeiro.estabMatch && a.ufMatch === primeiro.ufMatch && a.vigMs === primeiro.vigMs)) {
    throw new Error("Referência catalogal ambígua");
  }
  return {
    item: avaliados[0].item,
    matchTipo: avaliados[0].matchTipo,
  };
}

export function calcularValorUnitarioReferenciaMatMed(
  item: CatalogoBrasindiceSimpro,
  params: {
    basePreco: BasePrecoMatMed;
    fatorConversaoPercentual?: number;
    margemOuDeflatorPercentual?: number;
  },
): {
  baseUtilizada: "pf" | "pmc" | "pmvg";
  valorUnitarioBase: number;
  valorUnitarioCalculado: number;
  fatorFracionamento: number;
} | null {
  const fator = parseDecimalFlexible(item.fatorFracionamento) ?? new Decimal(1);
  const fatorSeguro = fator.gt(0) ? fator : new Decimal(1);

  const resolverBase = (tipo: "pf" | "pmc" | "pmvg"): Decimal | undefined => {
    if (tipo === "pf") {
      const unit = parseDecimalFlexible(item.valorUnitarioPf);
      if (unit && unit.gt(0)) return unit;
      const pkg = parseDecimalFlexible(item.valorPf);
      return pkg && pkg.gt(0) ? pkg.div(fatorSeguro) : undefined;
    }
    if (tipo === "pmc") {
      const unit = parseDecimalFlexible(item.valorUnitarioPmc);
      if (unit && unit.gt(0)) return unit;
      const pkg = parseDecimalFlexible(item.valorPmc);
      return pkg && pkg.gt(0) ? pkg.div(fatorSeguro) : undefined;
    }
    const unit = parseDecimalFlexible(item.valorUnitarioPmvg);
    if (unit && unit.gt(0)) return unit;
    const pkg = parseDecimalFlexible(item.valorPmvg);
    return pkg && pkg.gt(0) ? pkg.div(fatorSeguro) : undefined;
  };

  let baseUtilizada: "pf" | "pmc" | "pmvg" | null = null;
  let valorUnitDecimal: Decimal | undefined;

  // Regra CMED/TISS: Medicamentos Restritos Hospitalares só possuem PF (proibido cobrar PMC).
  const baseEfetiva: BasePrecoMatMed =
    item.restritoHospitalar === "sim" && params.basePreco === "pmc" ? "pf" : params.basePreco;

  if (baseEfetiva === "auto") {
    for (const ordem of ["pf", "pmc", "pmvg"] as const) {
      const tentativa = resolverBase(ordem);
      if (tentativa) {
        baseUtilizada = ordem;
        valorUnitDecimal = tentativa;
        break;
      }
    }
  } else {
    valorUnitDecimal = resolverBase(baseEfetiva);
    if (valorUnitDecimal) {
      baseUtilizada = baseEfetiva;
    } else if (baseEfetiva === "pmc") {
      // Fallback seguro quando o item só possui PF publicado
      const fallbackPf = resolverBase("pf");
      if (fallbackPf) {
        baseUtilizada = "pf";
        valorUnitDecimal = fallbackPf;
      }
    }
  }

  if (!baseUtilizada || !valorUnitDecimal) return null;

  const fatorConversao = new Decimal(params.fatorConversaoPercentual ?? 100).div(100);
  const margem = new Decimal(1).plus(new Decimal(params.margemOuDeflatorPercentual ?? 0).div(100));
  const calculado = valorUnitDecimal.mul(fatorConversao).mul(margem);

  return {
    baseUtilizada,
    valorUnitarioBase: Number(valorUnitDecimal.toDecimalPlaces(4).toString()),
    valorUnitarioCalculado: Number(calculado.toDecimalPlaces(4).toString()),
    fatorFracionamento: Number(fatorSeguro.toDecimalPlaces(6).toString()),
  };
}

async function resolverUfHospitalSilencioso(db: BancoCatalogoTiss, estabelecimentoId?: number | null): Promise<string> {
  if (!Number.isSafeInteger(estabelecimentoId) || Number(estabelecimentoId) <= 0) throw new Error("Hospital obrigatório para confirmar UF");
  const rows = await db.select({ uf: estabelecimentos.uf }).from(estabelecimentos)
    .where(eq(estabelecimentos.id, estabelecimentoId!));
  if (!Array.isArray(rows) || rows.length !== 1) throw new Error("UF do hospital indisponível");
  const uf = String(rows[0].uf ?? "").trim().toUpperCase();
  if (!uf || uf === "BR" || ALIQUOTAS_ICMS_UF_PADRAO[uf] === undefined) throw new Error("UF do hospital inválida");
  return uf;
}
export async function buscarReferenciasMatMedPorItens(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId?: number | null;
    ufHospital?: string | null;
    fontesPermitidas?: readonly CatalogoFonte[];
    itens: Array<{
      codigoItem: string;
      dataExecucao: string;
      codigoTabela?: string | null;
      tipoDespesa?: string | null;
      fontePreferencial?: CatalogoFonte;
    }>;
    basePreco?: BasePrecoMatMed;
    fatorConversaoPercentual?: number;
    margemOuDeflatorPercentual?: number;
  },
): Promise<Map<string, ItemCalculoReferencia>> {
  const resultado = new Map<string, ItemCalculoReferencia>();
  const codigosUnicos = Array.from(
    new Set(params.itens.map((i) => i.codigoItem.trim()).filter(Boolean)),
  );
  if (!codigosUnicos.length) return resultado;

  try {
    const ufBanco = await resolverUfHospitalSilencioso(db, params.estabelecimentoId);
    if (params.ufHospital && params.ufHospital.trim().toUpperCase() !== ufBanco) throw new Error("UF informada diverge do hospital");
    const ufResolvida = ufBanco;

    const escopo =
      params.estabelecimentoId && params.estabelecimentoId > 0
        ? or(
            eq(catalogoBrasindiceSimpro.estabelecimentoId, params.estabelecimentoId),
            isNull(catalogoBrasindiceSimpro.estabelecimentoId),
          )
        : isNull(catalogoBrasindiceSimpro.estabelecimentoId);

    const rows = (await db
      .select()
      .from(catalogoBrasindiceSimpro)
      .where(
        and(
          escopo,
          eq(catalogoBrasindiceSimpro.ativo, "sim"),
          or(
            inArray(catalogoBrasindiceSimpro.codigo, codigosUnicos),
            inArray(catalogoBrasindiceSimpro.codigoTuss, codigosUnicos),
            inArray(catalogoBrasindiceSimpro.codigoEan, codigosUnicos),
          ),
        ),
      )) as CatalogoBrasindiceSimpro[];

    const porChave = new Map<string, CatalogoBrasindiceSimpro[]>();
    const indexar = (chave: string | null | undefined, row: CatalogoBrasindiceSimpro) => {
      const clean = (chave ?? "").trim();
      if (!clean) return;
      const lista = porChave.get(clean) ?? [];
      lista.push(row);
      porChave.set(clean, lista);
    };
    for (const row of rows) {
      indexar(row.codigo, row);
      if (row.codigoTuss && row.codigoTuss !== row.codigo) indexar(row.codigoTuss, row);
      if (row.codigoEan && row.codigoEan !== row.codigo && row.codigoEan !== row.codigoTuss) {
        indexar(row.codigoEan, row);
      }
    }

    for (const pedido of params.itens) {
      const cod = pedido.codigoItem.trim();
      const dataIso = normalizarDataExecucao(pedido.dataExecucao);
      if (!cod || !dataIso) continue;
      const candidatos = porChave.get(cod) ?? [];
      if (!candidatos.length) continue;

      const fontePreferencial =
        pedido.fontePreferencial ??
        inferirFontePorCodigoTabelaTiss(pedido.codigoTabela, pedido.tipoDespesa);
      const selecionado = selecionarReferenciaMatMedAplicavel(candidatos, {
        estabelecimentoId: params.estabelecimentoId,
        ufPreferencial: ufResolvida,
        fontePreferencial,
        fontesPermitidas: params.fontesPermitidas,
        codigoItem: cod,
        dataExecucao: dataIso,
      });
      if (!selecionado) continue;

      const calc = calcularValorUnitarioReferenciaMatMed(selecionado.item, {
        basePreco: params.basePreco ?? "auto",
        fatorConversaoPercentual: params.fatorConversaoPercentual,
        margemOuDeflatorPercentual: params.margemOuDeflatorPercentual,
      });
      if (!calc) continue;

      resultado.set(`${cod}::${dataIso}::${fontePreferencial ?? ""}`, {
        item: selecionado.item,
        matchTipo: selecionado.matchTipo,
        ...calc,
      });
    }
  } catch (error) {
    throw error;
  }
  return resultado;
}

function truncar(val: string | undefined | null, maxLen: number): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

/**
 * Persiste metadados TISS 3.02.00 complementares na tabela satélite `xml_itens_auditoria_tiss`.
 * Sem fallback silencioso: qualquer erro preserva a versão anterior e bloqueia consumo.
 */
export function sequencialItemTissPorArquivo(indiceZeroBased: number): number {
  if (!Number.isSafeInteger(indiceZeroBased) || indiceZeroBased < 0) throw new Error("INDICE_TISS_INVALIDO");
  return indiceZeroBased + 1;
}

export async function persistirXmlItensAuditoriaTissEmTransacao(
  typedDb: BancoCatalogoTiss,
  params: {
    arquivoId: number;
    estabelecimentoId?: number | null;
    convenioId?: number | null;
    itens: Array<{
      sequencialItem: number;
      estabelecimentoId?: number | null;
      convenioId?: number | null;
      codigoTabela?: string | null;
      proc: ParsedProcedimento;
    }>;
  },
  validarConsumo: () => Promise<void> = async () => {},
): Promise<number> {
  if (!Number.isSafeInteger(params.arquivoId) || params.arquivoId <= 0) throw new Error("ARQUIVO_TISS_INVALIDO");
  await validarConsumo();
  const [arquivo] = await typedDb.select().from(arquivos)
    .where(eq(arquivos.id, params.arquivoId)).limit(1).for("update");
  if (!arquivo) throw new Error("ARQUIVO_TISS_NAO_ENCONTRADO");
  const financeiros = await typedDb.select().from(faturamentoTiss)
    .where(eq(faturamentoTiss.arquivoId, params.arquivoId));
  const porSeq = new Map<number, any>();
  for (const row of financeiros) {
    if (porSeq.has(row.sequencialItem)) throw new Error("IDENTIDADE_FINANCEIRA_TISS_AMBIGUA");
    porSeq.set(row.sequencialItem, row);
  }
  if (financeiros.length !== params.itens.length) throw new Error("VERSAO_FINANCEIRA_TISS_DIVERGENTE");
  const escopos = new Set<number>();
  const sequencias = new Set<number>();
  for (const entry of params.itens) {
    const estab = entry.estabelecimentoId ?? params.estabelecimentoId;
    const convenio = entry.convenioId ?? params.convenioId ?? arquivo.convenioId;
    if (!estab || estab <= 0 || !Number.isSafeInteger(entry.sequencialItem) || entry.sequencialItem <= 0 || sequencias.has(entry.sequencialItem)) throw new Error("ESCOPO_IDENTIDADE_TISS_INVALIDO");
    if (arquivo.estabelecimentoId && arquivo.estabelecimentoId !== estab) throw new Error("ARQUIVO_TISS_FORA_ESCOPO");
    const row = porSeq.get(entry.sequencialItem);
    if (!row || row.estabelecimentoId !== estab || row.convenioId !== convenio || String(row.codigoItem).trim() !== String(entry.proc.codigo).trim() || (entry.proc.guiaNumero && String(row.numeroGuiaPrestador || '').trim() !== entry.proc.guiaNumero.trim())) throw new Error("CORRELACAO_FINANCEIRA_TISS_DIVERGENTE");
    escopos.add(estab);
    sequencias.add(entry.sequencialItem);
  }
  if (!escopos.size && arquivo.estabelecimentoId) escopos.add(arquivo.estabelecimentoId);
  if (!escopos.size) throw new Error("ESCOPO_TISS_AUSENTE");
  // Um arquivo multi-unidade só é aceito com correspondência 1:1 de todos os
  // itens financeiros já publicados pelo chamador autorizado.
  const anteriores = await typedDb.select().from(xmlItensAuditoriaTiss)
    .where(eq(xmlItensAuditoriaTiss.arquivoId, params.arquivoId));
  if (anteriores.some((row: any) => !escopos.has(row.estabelecimentoId))) throw new Error("SATELITE_TISS_FORA_ESCOPO");
  await validarConsumo();
  await typedDb.delete(xmlItensAuditoriaTiss).where(and(
    eq(xmlItensAuditoriaTiss.arquivoId, params.arquivoId),
    inArray(xmlItensAuditoriaTiss.estabelecimentoId, [...escopos]),
  ));
    const registros: InsertXmlItemAuditoriaTiss[] = params.itens.map((entry) => {
      const { proc } = entry;
      const reducao =
        typeof proc.reducaoAcrescimo === "number" && Number.isFinite(proc.reducaoAcrescimo)
          ? proc.reducaoAcrescimo.toFixed(4)
          : null;

      return {
        arquivoId: params.arquivoId,
        sequencialItem: entry.sequencialItem,
        estabelecimentoId: entry.estabelecimentoId ?? params.estabelecimentoId ?? null,
        convenioId: entry.convenioId ?? params.convenioId ?? arquivo.convenioId,
        numeroGuiaPrestador: truncar(proc.guiaNumero || porSeq.get(entry.sequencialItem)?.numeroGuiaPrestador, 50),
        numeroGuiaOperadora: truncar(proc.numeroGuiaOperadora, 50),
        codigoTabela: truncar(entry.codigoTabela ?? proc.codigoTabela ?? proc.codigoDespesa, 8),
        codigoItem: truncar(proc.codigo, 50) ?? "",
        unidadeMedida: truncar(proc.unidadeMedida, 20),
        reducaoAcrescimo: reducao,
        horaInicial: truncar(proc.horaInicial, 12),
        horaFinal: truncar(proc.horaFinal, 12),
        viaAcesso: truncar(proc.viaAcesso, 8),
        tecnicaUtilizada: truncar(proc.tecnicaUtilizada, 8),
        caraterAtendimento: truncar(proc.caraterAtendimento, 8),
        dataInicioFaturamento: truncar(proc.dataInicioFaturamento, 16),
        dataFinalFaturamento: truncar(proc.dataFinalFaturamento, 16),
        dataRegistroTransacao: truncar(proc.dataRegistroTransacao, 16),
      };
    });

    const CHUNK_SIZE = 250;
    for (let i = 0; i < registros.length; i += CHUNK_SIZE) {
      await validarConsumo();
      await typedDb.insert(xmlItensAuditoriaTiss).values(registros.slice(i, i + CHUNK_SIZE));
    }

    await validarConsumo();
    return registros.length;
}

export async function substituirXmlItensAuditoriaTissPorArquivo(
  db: unknown,
  params: Parameters<typeof persistirXmlItensAuditoriaTissEmTransacao>[1],
): Promise<number> {
  const conn = db as BancoCatalogoTiss | undefined;
  if (!conn?.transaction) throw new Error("TRANSACAO_SATELITE_TISS_OBRIGATORIA");
  try {
    return await conn.transaction(tx => persistirXmlItensAuditoriaTissEmTransacao(tx, params));
  } catch (error) {
    // Chamadores legados da fábrica já podem ter publicado dados financeiros.
    // Tornar essa versão explicitamente inválida, nunca sucesso não-bloqueante.
    await conn.update(arquivos).set({ status: "erro" }).where(and(
      eq(arquivos.id, params.arquivoId),
      params.estabelecimentoId ? eq(arquivos.estabelecimentoId, params.estabelecimentoId) : isNull(arquivos.estabelecimentoId),
    ));
    throw error;
  }
}

/** Leitor restrito: não retorna auditoria parcial, ambígua ou de arquivo em erro. */
export async function lerXmlItensAuditoriaTissPorArquivo(
  db: BancoCatalogoTiss,
  params: { arquivoId: number; estabelecimentoId: number },
) {
  const [arquivo] = await db.select().from(arquivos).where(and(
    eq(arquivos.id, params.arquivoId), eq(arquivos.estabelecimentoId, params.estabelecimentoId),
    eq(arquivos.status, "processado"),
  )).limit(1);
  if (!arquivo) throw new Error("ARQUIVO_TISS_NAO_DISPONIVEL_NO_ESCOPO");
  const rows = await db.select().from(xmlItensAuditoriaTiss).where(and(
    eq(xmlItensAuditoriaTiss.arquivoId, params.arquivoId), eq(xmlItensAuditoriaTiss.estabelecimentoId, params.estabelecimentoId),
  ));
  const financeiros = await db.select().from(faturamentoTiss).where(and(
    eq(faturamentoTiss.arquivoId, params.arquivoId), eq(faturamentoTiss.estabelecimentoId, params.estabelecimentoId),
  ));
  const seq = new Set<number>();
  if (rows.length !== financeiros.length || rows.some((row: any) => {
    if (seq.has(row.sequencialItem)) return true;
    seq.add(row.sequencialItem);
    const matches = financeiros.filter((f: any) => f.sequencialItem === row.sequencialItem && f.codigoItem === row.codigoItem && f.convenioId === row.convenioId && (f.numeroGuiaPrestador || null) === row.numeroGuiaPrestador);
    return matches.length !== 1;
  })) throw new Error("AUDITORIA_TISS_PENDENTE_OU_DIVERGENTE");
  return rows;
}

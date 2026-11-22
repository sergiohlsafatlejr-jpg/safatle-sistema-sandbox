import { and, asc, desc, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import Decimal from "decimal.js";
import { parse as parseCsv } from "csv-parse/sync";
import * as XLSX from "xlsx";
import {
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
};

export type BasePrecoMatMed = "pf" | "pmc" | "pmvg" | "auto";

export interface CatalogoItemNormalizado {
  fonte: CatalogoFonte;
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
}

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
    "cod_brasindice",
    "codigo_brasindice",
    "cod_simpro",
    "codigo_simpro",
    "cod_tnumm",
    "codigo_tnumm",
    "cd_produto",
    "cd_medicamento",
    "cod_item",
    "codigo_item",
    "cod_produto",
    "codigo_produto",
  ],
  codigoTuss: ["codigo_tuss", "cod_tuss", "tuss", "cd_tuss", "codigo_tiss", "cod_tiss"],
  codigoEan: ["ean", "codigo_ean", "cod_ean", "gtin", "codigo_barras", "cod_barras"],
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
  laboratorio: ["laboratorio", "lab", "fabricante", "industria", "marca", "fornecedor"],
  apresentacao: ["apresentacao", "apres", "embalagem", "forma_farmaceutica"],
  unidade: ["unidade", "unid", "un", "umd", "unidade_medida", "tipo_unidade"],
  fatorFracionamento: [
    "fator",
    "fator_fracionamento",
    "fracionamento",
    "qtd_embalagem",
    "qtde_embalagem",
    "qtde_fracao",
    "divisor",
    "qtd_frac",
  ],
  valorPf: [
    "valor_pf",
    "pf",
    "preco_pf",
    "preco_fabrica",
    "pf_18",
    "pf_17",
    "pf_12",
    "pf0",
    "valor_fabrica",
    "preco",
    "valor",
  ],
  valorPmc: ["valor_pmc", "pmc", "preco_pmc", "preco_maximo_consumidor", "pmc_18", "pmc_17", "pmc0"],
  valorPmvg: ["valor_pmvg", "pmvg", "preco_pmvg", "pmvg_18", "pmvg0"],
  valorUnitarioPf: [
    "valor_unitario_pf",
    "pf_unitario",
    "pf_unit",
    "preco_unitario_pf",
    "valor_unitario",
    "preco_unitario",
    "vl_unitario",
  ],
  valorUnitarioPmc: ["valor_unitario_pmc", "pmc_unitario", "pmc_unit", "preco_unitario_pmc"],
  valorUnitarioPmvg: ["valor_unitario_pmvg", "pmvg_unitario", "pmvg_unit", "preco_unitario_pmvg"],
  edicao: ["edicao", "versao", "competencia"],
  vigenciaInicio: ["vigencia_inicio", "data_vigencia", "inicio_vigencia", "vigencia"],
  vigenciaFim: ["vigencia_fim", "fim_vigencia", "validade"],
  tipoItem: ["tipo_item", "tipo", "categoria", "classe"],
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

function inferirTipoItemCatalogo(
  valorExplicito: unknown,
  fonte: CatalogoFonte,
  fallback: CatalogoTipoItem,
): CatalogoTipoItem {
  const texto = removerAcentos(String(valorExplicito ?? "")).trim().toLowerCase();
  if (texto) {
    if (texto.includes("mat") || texto.includes("opme") || texto.includes("ortese")) return "material";
    if (texto.includes("med") || texto.includes("farm") || texto.includes("solucao")) return "medicamento";
    if (texto.includes("diet") || texto.includes("nutr")) return "dieta";
    if (texto.includes("gas") || texto.includes("oxig")) return "gas";
    if (texto.includes("out")) return "outros";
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
  const primeiraLinha = amostra.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
  const candidatos = [";", "\t", "|", ","];
  let melhor = ";";
  let maiorContagem = -1;
  for (const delim of candidatos) {
    const contagem = primeiraLinha.split(delim).length - 1;
    if (contagem > maiorContagem) {
      maiorContagem = contagem;
      melhor = delim;
    }
  }
  return melhor;
}

function lerLinhasBrutasDeArquivo(buffer: Buffer, nomeArquivo?: string): Record<string, unknown>[] {
  const ext = (nomeArquivo ?? "").toLowerCase();
  const isZipExcel = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOleExcel =
    buffer.length >= 4 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0;

  if (ext.endsWith(".xlsx") || ext.endsWith(".xls") || ext.endsWith(".ods") || isZipExcel || isOleExcel) {
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const rows: Record<string, unknown>[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        raw: false,
        defval: "",
        blankrows: false,
      });
      rows.push(...sheetRows);
      if (rows.length > 0) break;
    }
    return rows;
  }

  let texto = buffer.toString("utf8");
  if (texto.includes("\ufffd")) {
    texto = buffer.toString("latin1");
  }
  const delimiter = detectarDelimitadorCsv(texto);
  return parseCsv(texto, {
    columns: true,
    delimiter,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
    bom: true,
  }) as Record<string, unknown>[];
}

export function normalizarLinhasCatalogo(
  linhasBrutas: Record<string, unknown>[],
  defaults: {
    fonte: CatalogoFonte;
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
  const tipoPadrao = defaults.tipoItemPadrao ?? "medicamento";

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

    const pfPkg = parseDecimalFlexible(lerCampoPorAlias(norm, "valorPf"));
    const pmcPkg = parseDecimalFlexible(lerCampoPorAlias(norm, "valorPmc"));
    const pmvgPkg = parseDecimalFlexible(lerCampoPorAlias(norm, "valorPmvg"));

    const pfUnitExp = parseDecimalFlexible(lerCampoPorAlias(norm, "valorUnitarioPf"));
    const pmcUnitExp = parseDecimalFlexible(lerCampoPorAlias(norm, "valorUnitarioPmc"));
    const pmvgUnitExp = parseDecimalFlexible(lerCampoPorAlias(norm, "valorUnitarioPmvg"));

    const unitPf = pfUnitExp ?? (pfPkg ? pfPkg.div(fator) : undefined);
    const unitPmc = pmcUnitExp ?? (pmcPkg ? pmcPkg.div(fator) : undefined);
    const unitPmvg = pmvgUnitExp ?? (pmvgPkg ? pmvgPkg.div(fator) : undefined);

    const pkgPfFinal = pfPkg ?? (unitPf ? unitPf.mul(fator) : undefined);
    const pkgPmcFinal = pmcPkg ?? (unitPmc ? unitPmc.mul(fator) : undefined);
    const pkgPmvgFinal = pmvgPkg ?? (unitPmvg ? unitPmvg.mul(fator) : undefined);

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

    itens.push({
      fonte: defaults.fonte,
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
  const linhasBrutas = lerLinhasBrutasDeArquivo(buffer, params.nomeArquivo);
  if (!linhasBrutas.length) {
    throw new Error("Nenhuma linha encontrada no arquivo enviado");
  }
  return {
    totalLidas: linhasBrutas.length,
    ...normalizarLinhasCatalogo(linhasBrutas, {
      fonte: params.fonte,
      edicaoPadrao: params.edicao.trim(),
      vigenciaInicioPadrao: params.vigenciaInicio,
      vigenciaFimPadrao: params.vigenciaFim ?? null,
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

export async function importarCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    edicao: string;
    vigenciaInicio: string;
    vigenciaFim?: string | null;
    tipoItemPadrao?: CatalogoTipoItem;
    nomeArquivo?: string;
    conteudoBase64?: string;
    itensManuais?: Record<string, unknown>[];
    importadoPorId?: number;
    importadoPorNome?: string;
    autorizarGlobalAdmin?: boolean;
  },
): Promise<ResultadoImportacaoCatalogo> {
  const parsed = params.conteudoBase64
    ? parseArquivoCatalogoBrasindiceSimpro({
        conteudoBase64: params.conteudoBase64,
        nomeArquivo: params.nomeArquivo,
        fonte: params.fonte,
        edicao: params.edicao,
        vigenciaInicio: params.vigenciaInicio,
        vigenciaFim: params.vigenciaFim ?? null,
        tipoItemPadrao: params.tipoItemPadrao,
      })
    : {
        totalLidas: params.itensManuais?.length ?? 0,
        ...normalizarLinhasCatalogo(params.itensManuais ?? [], {
          fonte: params.fonte,
          edicaoPadrao: params.edicao.trim(),
          vigenciaInicioPadrao: params.vigenciaInicio,
          vigenciaFimPadrao: params.vigenciaFim ?? null,
          tipoItemPadrao: params.tipoItemPadrao,
        }),
      };

  const deduplicados = new Map<string, CatalogoItemNormalizado>();
  for (const item of parsed.itens) {
    item.codigo = normalizarIdentidadeCatalogo(item.codigo);
    item.edicao = normalizarIdentidadeCatalogo(item.edicao);
    deduplicados.set(`${item.fonte}::${item.edicao}::${item.codigo}`, item);
  }
  const itensUnicos = Array.from(deduplicados.values());
  const ignorados = parsed.itens.length - itensUnicos.length;

  let inseridos = 0;
  let atualizados = 0;
  const CHUNK_SIZE = 200;

  if (params.estabelecimentoId === null && params.autorizarGlobalAdmin !== true) {
    throw new Error("Importação global bloqueada sem autorização explícita de administrador (F07).");
  }
  if (!db.transaction) throw new Error("TRANSACAO_IMPORTACAO_CATALOGO_OBRIGATORIA");
  if (parsed.totalErros) throw new Error("Edição inválida: nenhuma linha será publicada.");
  try {
    await db.transaction(async tx => {
      const baseAnchorQuery = tx.select({ id: estabelecimentos.id }).from(estabelecimentos);
      const scopedAnchorQuery =
        params.estabelecimentoId === null
          ? (typeof baseAnchorQuery.orderBy === "function"
              ? baseAnchorQuery.orderBy(asc(estabelecimentos.id))
              : baseAnchorQuery)
          : baseAnchorQuery.where(eq(estabelecimentos.id, params.estabelecimentoId));
      const [anchor] = await scopedAnchorQuery.limit(1).for("update");
      if (!anchor) {
        throw new Error(
          params.estabelecimentoId === null
            ? "ANCORA_ESTABELECIMENTO_GLOBAL_NAO_ENCONTRADA"
            : "ESTABELECIMENTO_CATALOGO_NAO_ENCONTRADO",
        );
      }
    for (let i = 0; i < itensUnicos.length; i += CHUNK_SIZE) {
      const lote = itensUnicos.slice(i, i + CHUNK_SIZE);

      const escopoCondicao =
        params.estabelecimentoId === null
          ? isNull(catalogoBrasindiceSimpro.estabelecimentoId)
          : eq(catalogoBrasindiceSimpro.estabelecimentoId, params.estabelecimentoId);

      // Locking read (FOR UPDATE) força leitura corrente pós-âncora sob Repeatable Read (evita snapshot antigo).
      const existentesQuery = tx
        .select({
          id: catalogoBrasindiceSimpro.id,
          edicao: catalogoBrasindiceSimpro.edicao,
          codigo: catalogoBrasindiceSimpro.codigo,
        })
        .from(catalogoBrasindiceSimpro)
        .where(
          and(
            escopoCondicao,
            eq(catalogoBrasindiceSimpro.fonte, params.fonte),
          ),
        );
      const existentes = await (typeof existentesQuery.for === "function"
        ? existentesQuery.for("update")
        : existentesQuery);

      const mapaExistentes = new Map<string, number>();
      for (const row of existentes as Array<{ id: number; edicao: string; codigo: string }>) {
        const key = `${normalizarIdentidadeCatalogo(row.edicao)}::${normalizarIdentidadeCatalogo(row.codigo)}`;
        if (mapaExistentes.has(key)) throw new Error("IDENTIDADE_CATALOGO_DUPLICADA_REQUER_RECONCILIACAO");
        mapaExistentes.set(key, row.id);
      }

      const paraInserir: InsertCatalogoBrasindiceSimpro[] = [];
      for (const item of lote) {
        const existingId = mapaExistentes.get(`${item.edicao}::${item.codigo}`);
        const payloadBase: InsertCatalogoBrasindiceSimpro = {
          estabelecimentoId: params.estabelecimentoId,
          fonte: item.fonte,
          tipoItem: item.tipoItem,
          edicao: item.edicao,
          codigo: item.codigo,
          codigoTuss: item.codigoTuss,
          codigoEan: item.codigoEan,
          codigoTissTabela: item.codigoTissTabela,
          descricao: item.descricao,
          laboratorio: item.laboratorio,
          apresentacao: item.apresentacao,
          unidade: item.unidade,
          fatorFracionamento: item.fatorFracionamento,
          valorPf: item.valorPf,
          valorPmc: item.valorPmc,
          valorPmvg: item.valorPmvg,
          valorUnitarioPf: item.valorUnitarioPf,
          valorUnitarioPmc: item.valorUnitarioPmc,
          valorUnitarioPmvg: item.valorUnitarioPmvg,
          vigenciaInicio: toDbDate(item.vigenciaInicio)!,
          vigenciaFim: toDbDate(item.vigenciaFim),
          ativo: "sim",
          origemArquivo: params.nomeArquivo?.slice(0, 255) ?? null,
          importadoPorId: params.importadoPorId ?? null,
          importadoPorNome: params.importadoPorNome?.slice(0, 255) ?? null,
        };

        if (existingId !== undefined) {
          await tx
            .update(catalogoBrasindiceSimpro)
            .set({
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
              vigenciaInicio: payloadBase.vigenciaInicio,
              vigenciaFim: payloadBase.vigenciaFim,
              ativo: "sim",
              origemArquivo: payloadBase.origemArquivo,
              importadoPorId: payloadBase.importadoPorId,
              importadoPorNome: payloadBase.importadoPorNome,
            })
            .where(eq(catalogoBrasindiceSimpro.id, existingId));
          atualizados += 1;
        } else {
          paraInserir.push(payloadBase);
        }
      }

      if (paraInserir.length > 0) {
        const insRes = await tx.insert(catalogoBrasindiceSimpro).values(paraInserir);
        const insHdr = Array.isArray(insRes) ? insRes[0] : insRes;
        if (insHdr && typeof insHdr === "object" && "affectedRows" in insHdr && Number(insHdr.affectedRows) !== paraInserir.length) {
          throw new Error("INSERCAO_CATALOGO_NAO_CONFIRMADA");
        }
        inseridos += paraInserir.length;
      }
    }
    });
  } catch (error) {
    if (isMissingCatalogoTissTableError(error)) {
      throw new Error(
        "A tabela catalogo_brasindice_simpro ainda não existe neste banco. Execute a migration 0148_catalogo_brasindice_simpro_tiss.sql antes de importar.",
      );
    }
    throw error;
  }

  return {
    inseridos,
    atualizados,
    ignorados,
    totalLidas: parsed.totalLidas,
    errosAmostra: parsed.errosAmostra,
    totalErros: parsed.totalErros,
  };
}

export async function listarCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  filtros: {
    estabelecimentoId?: number | null;
    incluirGlobais?: boolean;
    fonte?: CatalogoFonte;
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
) {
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
  if (!anchor) {
    throw new Error(
      estabelecimentoId === null
        ? "ANCORA_ESTABELECIMENTO_GLOBAL_NAO_ENCONTRADA"
        : "ESTABELECIMENTO_CATALOGO_NAO_ENCONTRADO",
    );
  }
}

export async function desativarItemCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    id: number;
    ativo: "sim" | "nao";
    estabelecimentoId?: number | null;
    autorizarGlobalAdmin?: boolean;
  },
) {
  if (!db.transaction) throw new Error("TRANSACAO_CATALOGO_OBRIGATORIA");
  return db.transaction(async (tx) => {
    const qItem = tx
      .select({
        id: catalogoBrasindiceSimpro.id,
        estabelecimentoId: catalogoBrasindiceSimpro.estabelecimentoId,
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
    const hdr = Array.isArray(res) ? res[0] : res;
    if (hdr && typeof hdr === "object" && "affectedRows" in hdr && Number(hdr.affectedRows) !== 1) {
      throw new Error("ATUALIZACAO_CATALOGO_NAO_CONFIRMADA");
    }
    return { sucesso: true };
  });
}

export async function excluirEdicaoCatalogoBrasindiceSimpro(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId: number | null;
    fonte: CatalogoFonte;
    edicao: string;
    autorizarGlobalAdmin?: boolean;
  },
) {
  if (!db.transaction) throw new Error("TRANSACAO_CATALOGO_OBRIGATORIA");
  const edicaoNorm = normalizarIdentidadeCatalogo(params.edicao);
  return db.transaction(async (tx) => {
    await adquirirAncoraCatalogoEmTransacao(tx, params.estabelecimentoId, params.autorizarGlobalAdmin);
    const escopo =
      params.estabelecimentoId === null
        ? isNull(catalogoBrasindiceSimpro.estabelecimentoId)
        : eq(catalogoBrasindiceSimpro.estabelecimentoId, params.estabelecimentoId);
    const qRows = tx
      .select({ id: catalogoBrasindiceSimpro.id, edicao: catalogoBrasindiceSimpro.edicao })
      .from(catalogoBrasindiceSimpro)
      .where(and(escopo, eq(catalogoBrasindiceSimpro.fonte, params.fonte)));
    const rows = (await (typeof qRows.for === "function" ? qRows.for("update") : qRows)) as Array<{
      id: number;
      edicao: string;
    }>;
    const ids = rows.filter((r) => normalizarIdentidadeCatalogo(r.edicao) === edicaoNorm).map((r) => r.id);
    if (ids.length === 0) return { sucesso: true, removidos: 0 };
    const res = await tx
      .delete(catalogoBrasindiceSimpro)
      .where(and(escopo, inArray(catalogoBrasindiceSimpro.id, ids)));
    const hdr = Array.isArray(res) ? res[0] : res;
    if (hdr && typeof hdr === "object" && "affectedRows" in hdr && Number(hdr.affectedRows) !== ids.length) {
      throw new Error("EXCLUSAO_CATALOGO_NAO_CONFIRMADA");
    }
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
    fontePreferencial?: CatalogoFonte;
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

  const avaliados = candidatos
    .map((item) => {
      if (item.ativo !== "sim") return null;
      if (item.estabelecimentoId !== null && item.estabelecimentoId !== estabAlvo) return null;

      const vigIni = normalizarDataExecucao(item.vigenciaInicio);
      if (!vigIni || vigIni > dataRef) return null;
      if (item.vigenciaFim) {
        const vigFim = normalizarDataExecucao(item.vigenciaFim);
        if (vigFim && vigFim < dataRef) return null;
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
      const vigMs = new Date(`${vigIni}T00:00:00.000Z`).getTime();

      return { item, matchTipo, matchRank, fonteMatch, estabMatch, vigMs };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort(
      (a, b) =>
        b.matchRank - a.matchRank ||
        b.fonteMatch - a.fonteMatch ||
        b.estabMatch - a.estabMatch ||
        b.vigMs - a.vigMs ||
        b.item.id - a.item.id,
    );

  if (!avaliados.length) return null;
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
      if (unit) return unit;
      const pkg = parseDecimalFlexible(item.valorPf);
      return pkg ? pkg.div(fatorSeguro) : undefined;
    }
    if (tipo === "pmc") {
      const unit = parseDecimalFlexible(item.valorUnitarioPmc);
      if (unit) return unit;
      const pkg = parseDecimalFlexible(item.valorPmc);
      return pkg ? pkg.div(fatorSeguro) : undefined;
    }
    const unit = parseDecimalFlexible(item.valorUnitarioPmvg);
    if (unit) return unit;
    const pkg = parseDecimalFlexible(item.valorPmvg);
    return pkg ? pkg.div(fatorSeguro) : undefined;
  };

  let baseUtilizada: "pf" | "pmc" | "pmvg" | null = null;
  let valorUnitDecimal: Decimal | undefined;

  if (params.basePreco === "auto") {
    for (const ordem of ["pf", "pmc", "pmvg"] as const) {
      const tentativa = resolverBase(ordem);
      if (tentativa) {
        baseUtilizada = ordem;
        valorUnitDecimal = tentativa;
        break;
      }
    }
  } else {
    valorUnitDecimal = resolverBase(params.basePreco);
    if (valorUnitDecimal) {
      baseUtilizada = params.basePreco;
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

export async function buscarReferenciasMatMedPorItens(
  db: BancoCatalogoTiss,
  params: {
    estabelecimentoId?: number | null;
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
        fontePreferencial,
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
    if (isMissingCatalogoTissTableError(error)) {
      return resultado;
    }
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

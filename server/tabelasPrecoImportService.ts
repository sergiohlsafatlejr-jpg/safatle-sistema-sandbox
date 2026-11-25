import { parse as parseCsv } from "csv-parse/sync";
import { DBFFile } from "dbffile";
import Decimal from "decimal.js";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as XLSX from "xlsx";
import {
  validarCompatibilidadeModeloLayout,
  type ModeloImportadorTabela,
} from "../shared/modelosImportacaoTabela";
import {
  analisarStagingTabelaPreco,
  type ColisaoAliasDetectada,
  type DuplicadoMesmaVigencia,
  type VigenciaDetectadaResumo,
} from "./tabelasPrecoDelta";

export type TipoTabelaPreco = "diarias" | "mat_med" | "taxas" | "procedimentos";
export type CategoriaHospitalIpasgo = "A" | "B" | "C" | "D";
export type ModalidadeProcedimentoIpasgo = "auto_hospitalar" | "internacao" | "ambulatorial";

export type LayoutPlanilhaDetectado =
  | "ipasgo_servicos_hospitalares"
  | "ipasgo_procedimentos_tge"
  | "ipasgo_mat_med"
  | "vivacom_diarias_taxas"
  | "vivacom_procedimentos"
  | "vivacom_mat_med"
  | "generico";

export interface ItemTabelaPrecoImportado {
  tipo: TipoTabelaPreco;
  procedimentoFonte: "site" | null;
  codigo: string;
  codigoAlternativo: string | null;
  nome: string;
  valor: string;
  vigenciaInicio: Date;
  porte: string | null;
  numeroAuxiliares: number | null;
  tipoBeneficiario: string | null;
  valorPorteAnestesico: string | null;
  unidade: string | null;
  observacao: string | null;
}

export interface ResultadoParsePlanilhaConvenio {
  layoutDetectado: LayoutPlanilhaDetectado;
  layoutDescricao: string;
  abaUtilizada: string;
  linhaCabecalho: number;
  requerCategoriaIpasgo: boolean;
  possuiModalidadeIpasgo: boolean;
  totalLinhasLidas: number;
  itens: ItemTabelaPrecoImportado[];
  contagemPorTipo: Record<TipoTabelaPreco, number>;
  vigenciasDetectadas: VigenciaDetectadaResumo[];
  possuiMultiplasVigencias: boolean;
  codigosComMultiplasVigencias: number;
  duplicadosNaMesmaVigencia: DuplicadoMesmaVigencia[];
  colisoesAliasNoStaging: ColisaoAliasDetectada[];
  erros: string[];
}

function removerAcentos(str: string): string {
  return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizarHeader(val: unknown): string {
  return removerAcentos(String(val ?? ""))
    .toLowerCase()
    .replace(/\r?\n/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseValorDecimal(val: unknown): Decimal | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "number") {
    return Number.isFinite(val) ? new Decimal(val) : null;
  }
  let txt = String(val).trim();
  if (!txt || txt === "---" || txt === "-" || txt.toLowerCase() === "isento") return null;
  txt = txt.replace(/R\$/gi, "").replace(/\s+/g, "");
  if (!/^[+-]?[\d.,]+$/.test(txt)) return null;

  const hasComma = txt.includes(",");
  const hasDot = txt.includes(".");
  if (hasComma && hasDot) {
    if (txt.lastIndexOf(",") > txt.lastIndexOf(".")) {
      txt = txt.replace(/\./g, "").replace(",", ".");
    } else {
      txt = txt.replace(/,/g, "");
    }
  } else if (hasComma) {
    txt = txt.replace(",", ".");
  }

  try {
    const d = new Decimal(txt);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

export function parseDataVigenciaPlanilha(val: unknown, fallback?: Date): Date {
  if (val instanceof Date) {
    if (!Number.isFinite(val.getTime())) throw new Error("Vigência inválida");
    return new Date(val.getTime());
  }
  const txt = String(val ?? "").trim();
  if (!txt || txt === "---") {
    if (fallback && Number.isFinite(fallback.getTime())) return new Date(fallback.getTime());
    throw new Error("Vigência explícita obrigatória");
  }
  if (/^\d+$/.test(txt)) {
    const serial = Number(txt);
    if (Number.isSafeInteger(serial) && serial > 15000 && serial < 100000)
      return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
  }
  const br = txt.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  const iso = txt.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (!br && !iso) throw new Error("Vigência em formato inválido");
  const ano = Number(br ? br[3] : iso![1]), mes = Number(br ? br[2] : iso![2]), dia = Number(br ? br[1] : iso![3]);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (ano < 1000 || data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) throw new Error("Vigência fora do calendário");
  return data;
}

function extrairVigenciaDeBannerTexto(linhasTopo: unknown[][]): Date | undefined {
  for (let i = 0; i < Math.min(5, linhasTopo.length); i++) {
    const textoLinha = (linhasTopo[i] || [])
      .map((c) => String(c ?? ""))
      .join(" ");
    const dataBr = textoLinha.match(/(\d{2}\/\d{2}\/\d{4})/);
    if (dataBr) {
      return parseDataVigenciaPlanilha(dataBr[1]);
    }
    const refMesAno = textoLinha.match(/REFER[EÊ]NCIA\s*(\d{2})\/(\d{4})/i);
    if (refMesAno) {
      return parseDataVigenciaPlanilha(`01/${refMesAno[1]}/${refMesAno[2]}`);
    }
  }
  return undefined;
}

function limparCodigo(val: unknown): string {
  if (val === null || val === undefined) return "";
  const txt = String(val).trim();
  if (!txt || txt === "---" || txt === "-") return "";
  return txt.slice(0, 50);
}

export function classificarDiariaOuTaxa(
  codigo: string,
  descricao: string,
  tipoPadrao: TipoTabelaPreco,
  separarAutomatico: boolean,
): TipoTabelaPreco {
  if (!separarAutomatico || (tipoPadrao !== "diarias" && tipoPadrao !== "taxas")) {
    return tipoPadrao;
  }
  const descNorm = removerAcentos(descricao).toUpperCase();
  if (
    /\bDIARIA\b|\bDIARIAS\b|\bMEIA DIARIA\b|\bAPARTAMENTO\b|\bENFERMARIA\b|\bBERCARIO\b|\bHOSPITAL DIA\b/.test(
      descNorm,
    ) &&
    !descNorm.startsWith("TAXA")
  ) {
    return "diarias";
  }
  if (
    /\bTAXA\b|\bTAXAS\b|\bALUGUEL\b|\bEQUIPAMENTO\b|\bOXIGENIO\b|\bGAS\b|\bSALA\b|\bUSO DE\b/.test(
      descNorm,
    )
  ) {
    return "taxas";
  }
  return tipoPadrao;
}

const LAYOUT_DESCRICOES: Record<LayoutPlanilhaDetectado, string> = {
  ipasgo_servicos_hospitalares: "IPASGO Saúde — Taxas e Serviços Hospitalares (Categorias A/B/C/D)",
  ipasgo_procedimentos_tge: "IPASGO Saúde — Tabela de Procedimentos Médicos (TGE)",
  ipasgo_mat_med: "IPASGO Saúde — Listagem de Materiais, Medicamentos e OPME",
  vivacom_diarias_taxas: "Vivacom — Diárias e Taxas Hospitalares",
  vivacom_procedimentos: "Vivacom — Honorários e Procedimentos TUSS",
  vivacom_mat_med: "Vivacom — Materiais e Medicamentos",
  generico: "Planilha Padrão (Código, Descrição e Valor)",
};

function identificarLayoutPorCabecalho(headersNorm: string[]): LayoutPlanilhaDetectado | null {
  const set = new Set(headersNorm.filter(Boolean));
  if (set.size < 2) return null;

  // 1. IPASGO Serviços Hospitalares (Diárias e Taxas com Categoria A, B, C, D)
  if (
    set.has("categoria_a") &&
    set.has("categoria_b") &&
    (set.has("codigo_tuss") || set.has("codigo_proprio"))
  ) {
    return "ipasgo_servicos_hospitalares";
  }

  // 2. IPASGO TGE Procedimentos Médicos
  const temCodNovoIpasgo = headersNorm.some(
    (h) => h.startsWith("codigo_novo_valido") || h === "cod_procedimento",
  );
  const temTotalAmbIpasgo = headersNorm.some(
    (h) =>
      h.includes("valor_total_procedimento_ambulatorial") ||
      h === "hm_ambulatorial" ||
      h.includes("valor_ambulator"),
  );
  const temTotalIntIpasgo = headersNorm.some(
    (h) =>
      h.includes("valor_total_procedimento_internacao") ||
      h === "hm_internacao" ||
      h.includes("valor_internacao"),
  );
  if (temCodNovoIpasgo && (temTotalAmbIpasgo || temTotalIntIpasgo)) {
    return "ipasgo_procedimentos_tge";
  }

  // 3. IPASGO Mat/Med/OPME
  if (
    set.has("codigo_tuss") &&
    set.has("codigo_proprio") &&
    set.has("valor") &&
    headersNorm.some((h) => h.includes("cobertura_planos"))
  ) {
    return "ipasgo_mat_med";
  }

  // 4. Vivacom Diárias e Taxas
  if (
    (set.has("codigo_servico") || set.has("codigo_procedimento")) &&
    (set.has("descricao_do_servico") || set.has("descricao_procedimento")) &&
    (set.has("valor_unitario") || set.has("valor_acordado"))
  ) {
    return "vivacom_diarias_taxas";
  }

  // 5. Vivacom Procedimentos / Honorários
  if (
    set.has("codigo_procedimento") &&
    (set.has("descricao") || set.has("descricao_procedimento")) &&
    headersNorm.some((h) => h.includes("valor_unit_procedimento"))
  ) {
    return "vivacom_procedimentos";
  }

  // 6. Vivacom Mat-Med
  if (
    set.has("codigo") &&
    set.has("descricao") &&
    set.has("apresentacao") &&
    set.has("fabricante") &&
    set.has("valor_unitario")
  ) {
    return "vivacom_mat_med";
  }

  // 7. Genérico (qualquer planilha que tenha coluna de código + descrição + valor)
  const temCodigo = headersNorm.some((h) =>
    [
      "codigo",
      "cod",
      "codigo_tuss",
      "cod_tuss",
      "codigo_procedimento",
      "codigo_servico",
      "codigo_item",
      "tuss",
    ].includes(h),
  );
  const temDescricao = headersNorm.some((h) =>
    [
      "descricao",
      "nome",
      "descricao_do_servico",
      "descricao_tuss",
      "descricao_item",
      "procedimento",
      "servico",
      "produto",
    ].includes(h),
  );
  const temValor = headersNorm.some((h) =>
    [
      "valor",
      "preco",
      "valor_unitario",
      "vl_unitario",
      "valor_total",
      "valor_acordado",
      "valor_unit_procedimento",
      "price",
    ].includes(h),
  );
  if (temCodigo && temDescricao && temValor) {
    return "generico";
  }

  return null;
}

async function extrairMatrizesPorAba(
  buffer: Buffer,
  formatoArquivo: "excel" | "csv" | "dbf",
): Promise<Array<{ sheetName: string; rows: unknown[][] }>> {
  if (formatoArquivo === "excel") {
    const workbook = XLSX.read(buffer, { type: "buffer" });
    return workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const rows = sheet
        ? (XLSX.utils.sheet_to_json(sheet, {
            header: 1,
            defval: null,
            raw: true,
          }) as unknown[][])
        : [];
      return { sheetName, rows };
    });
  }

  if (formatoArquivo === "csv") {
    let texto = buffer.toString("utf8");
    if (texto.includes("\ufffd")) texto = buffer.toString("latin1");
    const firstLine = texto.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "";
    const delim = [";", "\t", "|", ","].sort(
      (a, b) => firstLine.split(b).length - firstLine.split(a).length,
    )[0];
    const rows = parseCsv(texto, {
      columns: false,
      delimiter: delim,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      bom: true,
    }) as unknown[][];
    return [{ sheetName: "CSV", rows }];
  }

  // DBF (usando os.tmpdir() compatível com Windows e Linux)
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "tab-preco-dbf-"));
  const tmpFile = path.join(tmpDir, "tabela.dbf");
  try {
    await fsp.writeFile(tmpFile, buffer);
    const dbf = await DBFFile.open(tmpFile, { encoding: "cp850" });
    const records = (await dbf.readRecords()) as Array<Record<string, unknown>>;
    if (!records.length) return [{ sheetName: "DBF", rows: [] }];
    const headers = dbf.fields.map((f) => f.name);
    const rows: unknown[][] = [
      headers,
      ...records.map((r) => headers.map((h) => r[h] ?? null)),
    ];
    return [{ sheetName: "DBF", rows }];
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function parsePlanilhaTabelaPrecoConvenio(params: {
  buffer: Buffer;
  formatoArquivo: "excel" | "csv" | "dbf";
  tipoSelecionado: TipoTabelaPreco;
  modeloImportador?: ModeloImportadorTabela;
  categoriaHospitalIpasgo?: CategoriaHospitalIpasgo;
  modalidadeProcedimentoIpasgo?: ModalidadeProcedimentoIpasgo;
  separarDiariasETaxas?: boolean;
  vigenciaPadrao?: string;
  forcarVigenciaPadrao?: boolean;
}): Promise<ResultadoParsePlanilhaConvenio> {
  const abas = await extrairMatrizesPorAba(params.buffer, params.formatoArquivo);
  const categoriaIpasgo: CategoriaHospitalIpasgo = params.categoriaHospitalIpasgo!;
  const modalidadeIpasgo: ModalidadeProcedimentoIpasgo =
    params.modalidadeProcedimentoIpasgo!;
  const separarDiariasTaxas = params.separarDiariasETaxas ?? true;
  const forcarVigenciaPadrao = Boolean(params.forcarVigenciaPadrao);

  let abaEscolhida: {
    sheetName: string;
    rows: unknown[][];
    headerIdx: number;
    headersNorm: string[];
    layout: LayoutPlanilhaDetectado;
  } | null = null;

  for (const aba of abas) {
    if (!aba.rows || aba.rows.length < 2) continue;
    const maxScan = Math.min(25, aba.rows.length);
    for (let r = 0; r < maxScan; r++) {
      const candidate = (aba.rows[r] || []).map(normalizarHeader);
      const layout = identificarLayoutPorCabecalho(candidate);
      if (layout) {
        abaEscolhida = {
          sheetName: aba.sheetName,
          rows: aba.rows,
          headerIdx: r,
          headersNorm: candidate,
          layout,
        };
        if (layout !== "generico") break;
      }
    }
    if (abaEscolhida && abaEscolhida.layout !== "generico") break;
  }

  if (!abaEscolhida) {
    throw new Error(
      "Não foi possível localizar o cabeçalho de colunas (Código, Descrição e Valor) em nenhuma aba do arquivo.",
    );
  }

  const { sheetName, rows, headerIdx, headersNorm, layout } = abaEscolhida;
  const compatModelo = validarCompatibilidadeModeloLayout(params.modeloImportador, layout);
  if (!compatModelo.ok) {
    throw new Error(compatModelo.motivo);
  }
  if (layout === "ipasgo_servicos_hospitalares" && !["A", "B", "C", "D"].includes(categoriaIpasgo)) throw new Error("Confirme a categoria IPASGO");
  if (layout === "ipasgo_procedimentos_tge" && !["internacao", "ambulatorial"].includes(modalidadeIpasgo)) throw new Error("Confirme a modalidade IPASGO: internação ou ambulatorial");
  if (forcarVigenciaPadrao && !params.vigenciaPadrao?.trim()) {
    throw new Error("Informe a Vigência Padrão para unificar todas as linhas da planilha.");
  }
  const fallbackVigencia = params.vigenciaPadrao
    ? parseDataVigenciaPlanilha(params.vigenciaPadrao)
    : extrairVigenciaDeBannerTexto(rows.slice(0, headerIdx + 1));
  const resolverVigenciaLinha = (valorCelula: unknown): Date =>
    forcarVigenciaPadrao
      ? parseDataVigenciaPlanilha(undefined, fallbackVigencia)
      : parseDataVigenciaPlanilha(valorCelula, fallbackVigencia);

  const colIndex = (predicadoOuNomes: string[] | ((h: string) => boolean)): number => {
    if (typeof predicadoOuNomes === "function") {
      return headersNorm.findIndex(predicadoOuNomes);
    }
    for (const nome of predicadoOuNomes) {
      const idx = headersNorm.indexOf(nome);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const itens: ItemTabelaPrecoImportado[] = [];
  const erros: string[] = [];
  const contagemPorTipo: Record<TipoTabelaPreco, number> = {
    diarias: 0,
    mat_med: 0,
    taxas: 0,
    procedimentos: 0,
  };

  const dataRows = rows.slice(headerIdx + 1);
  let totalLinhasLidas = 0;

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNum = headerIdx + i + 2;
    if (!row || row.every((c) => c === null || c === undefined || String(c).trim() === "")) {
      continue;
    }
    totalLinhasLidas += 1;

    if (layout === "ipasgo_servicos_hospitalares") {
      const idxTipoTab = colIndex(["tipo_tabela"]);
      const idxCodTuss = colIndex(["codigo_tuss"]);
      const idxDescTuss = colIndex(["descricao_tuss", "descricao_do_servico", "descricao", "nome"]);
      const idxCodProp = colIndex(["codigo_proprio"]);
      const idxDescProp = colIndex(["descricao_propria"]);
      const idxUnid = colIndex(["unid", "unidade"]);
      const idxCat = colIndex([`categoria_${categoriaIpasgo.toLowerCase()}`]);
      const idxDtIni = colIndex(["dt_inicio", "inicio_vigencia"]);

      const tipoTab = idxTipoTab >= 0 ? String(row[idxTipoTab] ?? "").trim().toUpperCase() : "";
      const codTuss = idxCodTuss >= 0 ? limparCodigo(row[idxCodTuss]) : "";
      const codProp = idxCodProp >= 0 ? limparCodigo(row[idxCodProp]) : "";
      const codigoPrincipal =
        tipoTab.includes("PROPRIO") || !codTuss ? codProp || codTuss : codTuss;
      const codigoAlt =
        codProp && codTuss && codProp !== codTuss
          ? codigoPrincipal === codTuss
            ? codProp
            : codTuss
          : null;
      const nome = String(
        (idxDescTuss >= 0 ? row[idxDescTuss] : null) ??
          (idxDescProp >= 0 ? row[idxDescProp] : null) ??
          "",
      ).trim();
      const valorDec = idxCat >= 0 ? parseValorDecimal(row[idxCat]) : null;

      if (!codigoPrincipal || !nome) continue;
      if (!valorDec || valorDec.lte(0)) {
        erros.push(`Linha ${rowNum}: item ${codigoPrincipal} sem valor na Categoria ${categoriaIpasgo}.`);
        continue;
      }

      const tipoFinal = classificarDiariaOuTaxa(
        codigoPrincipal,
        nome,
        params.tipoSelecionado === "diarias" || params.tipoSelecionado === "taxas"
          ? params.tipoSelecionado
          : "diarias",
        separarDiariasTaxas,
      );
      contagemPorTipo[tipoFinal] += 1;

      itens.push({
        tipo: tipoFinal,
        procedimentoFonte: null,
        codigo: codigoPrincipal,
        codigoAlternativo: codigoAlt,
        nome,
        valor: valorDec.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxDtIni >= 0 ? row[idxDtIni] : undefined),
        porte: null,
        numeroAuxiliares: null,
        tipoBeneficiario: `Categoria ${categoriaIpasgo}`,
        valorPorteAnestesico: null,
        unidade: idxUnid >= 0 && row[idxUnid] ? String(row[idxUnid]).trim().slice(0, 50) : null,
        observacao: codigoAlt ? `Cód. Próprio IPASGO: ${codigoAlt} | Cat. ${categoriaIpasgo}` : `Cat. ${categoriaIpasgo}`,
      });
      continue;
    }

    if (layout === "ipasgo_procedimentos_tge") {
      const idxCodNovo = colIndex(
        (h) => h.startsWith("codigo_novo_valido") || h === "cod_procedimento" || h === "codigo_tuss",
      );
      const idxCodAntigo = colIndex(
        (h) => h.startsWith("codigo_antigo_valido") || h === "cod_secundario" || h === "codigo_proprio",
      );
      const idxDesc = colIndex([
        "descricao_tuss_e_propria",
        "descricao_propria",
        "desc_procedimento",
        "descricao",
        "nome",
      ]);
      const idxValAmb = colIndex(
        (h) =>
          h.includes("valor_total_procedimento_ambulatorial") || h.includes("valor_ambulator"),
      );
      const idxValInt = colIndex(
        (h) =>
          h.includes("valor_total_procedimento_internacao") || h.includes("valor_internacao"),
      );
      const idxAux = colIndex(["qtd_auxiliares", "numero_auxiliares"]);
      const idxPorteAnest = colIndex(["porte_anestesico"]);
      const idxValAnestAmb = colIndex((h) => h.includes("valor_p_anest_ambulatorial"));
      const idxValAnestInt = colIndex((h) => h.includes("valor_p_anest_internacao"));
      const idxDtIni = colIndex(["inicio_de_vigencia", "inicio_vigencia"]);

      const codNovo = limparCodigo(idxCodNovo >= 0 ? row[idxCodNovo] : null);
      const codAntigo = limparCodigo(idxCodAntigo >= 0 ? row[idxCodAntigo] : null);
      const codigo = codNovo || codAntigo;
      const codigoAlt = codNovo && codAntigo && codNovo !== codAntigo ? codAntigo : null;
      const nome = String(idxDesc >= 0 ? row[idxDesc] ?? "" : "").trim();
      if (!codigo || !nome) continue;

      const valAmb = idxValAmb >= 0 ? parseValorDecimal(row[idxValAmb]) : null;
      const valInt = idxValInt >= 0 ? parseValorDecimal(row[idxValInt]) : null;
      let valorEscolhido: Decimal | null = null;
      if (modalidadeIpasgo === "internacao") {
        valorEscolhido = valInt;
      } else if (modalidadeIpasgo === "ambulatorial") {
        valorEscolhido = valAmb;
      } else {
        valorEscolhido = valInt && valInt.gt(0) ? valInt : valAmb;
      }

      if (!valorEscolhido || valorEscolhido.lte(0)) {
        continue;
      }

      const anestAmb = idxValAnestAmb >= 0 ? parseValorDecimal(row[idxValAnestAmb]) : null;
      const anestInt = idxValAnestInt >= 0 ? parseValorDecimal(row[idxValAnestInt]) : null;
      const anestEscolhido =
        modalidadeIpasgo === "ambulatorial"
          ? anestAmb
          : anestInt && anestInt.gt(0)
            ? anestInt
            : anestAmb;

      const porteRaw = idxPorteAnest >= 0 ? limparCodigo(row[idxPorteAnest]) : "";
      const auxParsed = idxAux >= 0 ? parseValorDecimal(row[idxAux]) : null;

      contagemPorTipo.procedimentos += 1;
      itens.push({
        tipo: "procedimentos",
        procedimentoFonte: "site",
        codigo,
        codigoAlternativo: codigoAlt,
        nome,
        valor: valorEscolhido.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxDtIni >= 0 ? row[idxDtIni] : undefined),
        porte: porteRaw || null,
        numeroAuxiliares: auxParsed ? Math.max(0, Math.round(auxParsed.toNumber())) : null,
        tipoBeneficiario:
          modalidadeIpasgo === "ambulatorial"
            ? "Ambulatorial"
            : modalidadeIpasgo === "internacao"
              ? "Internação"
              : valInt && valInt.gt(0)
                ? "Internação"
                : "Ambulatorial",
        valorPorteAnestesico:
          anestEscolhido && anestEscolhido.gt(0) ? anestEscolhido.toFixed(2) : null,
        unidade: null,
        observacao: codigoAlt ? `Cód. Antigo IPASGO: ${codigoAlt}` : null,
      });
      continue;
    }

    if (layout === "ipasgo_mat_med") {
      const idxCodTuss = colIndex(["codigo_tuss"]);
      const idxCodProp = colIndex(["codigo_proprio"]);
      const idxDesc = colIndex((h) => h.startsWith("descricao_tuss"));
      const idxDescProp = colIndex(["descricao_propria"]);
      const idxUnid = colIndex(["unidade_pgto", "unidade"]);
      const idxAnvisa = colIndex(["reg_anvisa"]);
      const idxVig = colIndex(["inicio_vigencia"]);
      const idxValor = colIndex(["valor"]);

      const codTuss = limparCodigo(idxCodTuss >= 0 ? row[idxCodTuss] : null);
      const codProp = limparCodigo(idxCodProp >= 0 ? row[idxCodProp] : null);
      const codigo = codTuss || codProp;
      const codigoAlt = codTuss && codProp && codTuss !== codProp ? codProp : null;
      const nome = String(
        (idxDesc >= 0 ? row[idxDesc] : null) ?? (idxDescProp >= 0 ? row[idxDescProp] : null) ?? "",
      ).trim();
      const valorDec = idxValor >= 0 ? parseValorDecimal(row[idxValor]) : null;

      if (!codigo || !nome || !valorDec || valorDec.lte(0)) continue;

      const anvisa = idxAnvisa >= 0 ? limparCodigo(row[idxAnvisa]) : "";
      contagemPorTipo.mat_med += 1;
      itens.push({
        tipo: "mat_med",
        procedimentoFonte: null,
        codigo,
        codigoAlternativo: codigoAlt,
        nome,
        valor: valorDec.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxVig >= 0 ? row[idxVig] : undefined),
        porte: null,
        numeroAuxiliares: null,
        tipoBeneficiario: null,
        valorPorteAnestesico: null,
        unidade: idxUnid >= 0 && row[idxUnid] ? String(row[idxUnid]).trim().slice(0, 50) : null,
        observacao: [codigoAlt ? `Cód. Próprio: ${codigoAlt}` : "", anvisa ? `ANVISA: ${anvisa}` : ""]
          .filter(Boolean)
          .join(" | ") || null,
      });
      continue;
    }

    if (layout === "vivacom_diarias_taxas") {
      const idxCod = colIndex(["codigo_servico", "codigo_procedimento", "codigo"]);
      const idxDesc = colIndex(["descricao_do_servico", "descricao_procedimento", "descricao"]);
      const idxUnid = colIndex(["unidade", "unidade_medida", "unid"]);
      const idxVal = colIndex(["valor_unitario", "valor_acordado", "valor"]);
      const idxVig = colIndex(["data_vigencia", "inicio_vigencia", "vigencia_inicio"]);
      const idxObs = colIndex(["observacao"]);

      const codigo = idxCod >= 0 ? limparCodigo(row[idxCod]) : "";
      const nome = idxDesc >= 0 ? String(row[idxDesc] ?? "").trim() : "";
      const valorDec = idxVal >= 0 ? parseValorDecimal(row[idxVal]) : null;
      if (!codigo || !nome || !valorDec || valorDec.lte(0)) continue;

      const tipoFinal = classificarDiariaOuTaxa(
        codigo,
        nome,
        params.tipoSelecionado === "diarias" || params.tipoSelecionado === "taxas"
          ? params.tipoSelecionado
          : "diarias",
        separarDiariasTaxas,
      );
      contagemPorTipo[tipoFinal] += 1;

      itens.push({
        tipo: tipoFinal,
        procedimentoFonte: null,
        codigo,
        codigoAlternativo: null,
        nome,
        valor: valorDec.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxVig >= 0 ? row[idxVig] : undefined),
        porte: null,
        numeroAuxiliares: null,
        tipoBeneficiario: null,
        valorPorteAnestesico: null,
        unidade: idxUnid >= 0 && row[idxUnid] ? String(row[idxUnid]).trim().slice(0, 50) : null,
        observacao: idxObs >= 0 && row[idxObs] ? String(row[idxObs]).trim() || null : null,
      });
      continue;
    }

    if (layout === "vivacom_procedimentos") {
      const idxCod = colIndex(["codigo_procedimento", "codigo"]);
      const idxDesc = colIndex(["descricao", "descricao_procedimento", "nome"]);
      const idxVal = colIndex((h) => h.includes("valor_unit_procedimento") || h === "valor");
      const idxAnest = colIndex((h) => h.includes("valor_unit_anestesia"));
      const idxAux = colIndex(["qtd_auxiliares", "numero_auxiliares"]);
      const idxVig = colIndex(["data_vigencia", "inicio_vigencia", "vigencia_inicio", "dt_inicio", "vigencia"]);

      const codigo = idxCod >= 0 ? limparCodigo(row[idxCod]) : "";
      const nome = idxDesc >= 0 ? String(row[idxDesc] ?? "").trim() : "";
      const valorDec = idxVal >= 0 ? parseValorDecimal(row[idxVal]) : null;
      const anestDec = idxAnest >= 0 ? parseValorDecimal(row[idxAnest]) : null;
      const auxDec = idxAux >= 0 ? parseValorDecimal(row[idxAux]) : null;
      if (!codigo || !nome || !valorDec || valorDec.lte(0)) continue;

      contagemPorTipo.procedimentos += 1;
      itens.push({
        tipo: "procedimentos",
        procedimentoFonte: "site",
        codigo,
        codigoAlternativo: null,
        nome,
        valor: valorDec.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxVig >= 0 ? row[idxVig] : undefined),
        porte: null,
        numeroAuxiliares: auxDec ? Math.max(0, Math.round(auxDec.toNumber())) : null,
        tipoBeneficiario: null,
        valorPorteAnestesico: anestDec && anestDec.gt(0) ? anestDec.toFixed(2) : null,
        unidade: null,
        observacao: null,
      });
      continue;
    }

    if (layout === "vivacom_mat_med") {
      const idxCod = colIndex(["codigo"]);
      const idxDesc = colIndex(["descricao"]);
      const idxUnid = colIndex(["unidade"]);
      const idxTipo = colIndex(["tipo"]);
      const idxApres = colIndex(["apresentacao"]);
      const idxFab = colIndex(["fabricante"]);
      const idxVal = colIndex(["valor_unitario"]);
      const idxVig = colIndex(["data_vigencia", "inicio_vigencia", "vigencia_inicio", "dt_inicio", "vigencia"]);

      const codigo = limparCodigo(row[idxCod]);
      const nome = String(row[idxDesc] ?? "").trim();
      const valorDec = idxVal >= 0 ? parseValorDecimal(row[idxVal]) : null;
      if (!codigo || !nome || !valorDec || valorDec.lte(0)) continue;

      const obsParts = [
        idxTipo >= 0 && row[idxTipo] ? String(row[idxTipo]).trim() : "",
        idxApres >= 0 && row[idxApres] ? String(row[idxApres]).trim() : "",
        idxFab >= 0 && row[idxFab] ? `Fab: ${String(row[idxFab]).trim()}` : "",
      ].filter(Boolean);

      contagemPorTipo.mat_med += 1;
      itens.push({
        tipo: "mat_med",
        procedimentoFonte: null,
        codigo,
        codigoAlternativo: null,
        nome,
        valor: valorDec.toFixed(2),
        vigenciaInicio: resolverVigenciaLinha(idxVig >= 0 ? row[idxVig] : undefined),
        porte: null,
        numeroAuxiliares: null,
        tipoBeneficiario: null,
        valorPorteAnestesico: null,
        unidade: idxUnid >= 0 && row[idxUnid] ? String(row[idxUnid]).trim().slice(0, 50) : null,
        observacao: obsParts.length ? obsParts.join(" | ") : null,
      });
      continue;
    }

    // Genérico (qualquer convênio em planilha padrão)
    const idxCod = colIndex([
      "codigo",
      "cod",
      "codigo_tuss",
      "cod_tuss",
      "codigo_procedimento",
      "codigo_servico",
      "codigo_item",
      "tuss",
    ]);
    const idxCodAlt = colIndex(["codigo_proprio", "cod_proprio", "codigo_alternativo"]);
    const idxDesc = colIndex([
      "descricao",
      "nome",
      "descricao_do_servico",
      "descricao_tuss",
      "descricao_item",
      "procedimento",
      "servico",
      "produto",
    ]);
    const idxVal = colIndex([
      "valor",
      "preco",
      "valor_unitario",
      "vl_unitario",
      "valor_total",
      "valor_acordado",
      "valor_unit_procedimento",
      "price",
    ]);
    const idxUnid = colIndex(["unidade", "unid", "un", "unit"]);
    const idxVig = colIndex([
      "vigencia_inicio",
      "inicio_vigencia",
      "data_vigencia",
      "data_inicio",
      "dt_inicio",
      "vigencia",
    ]);
    const idxPorte = colIndex(["porte"]);
    const idxAux = colIndex(["numero_auxiliares", "qtd_auxiliares", "auxiliares"]);
    const idxPorteAnest = colIndex([
      "valor_porte_anestesico",
      "valor_unit_anestesia",
      "valor_anestesia",
    ]);
    const idxObs = colIndex(["observacao", "obs"]);

    const codigo = idxCod >= 0 ? limparCodigo(row[idxCod]) : "";
    const codigoAlt = idxCodAlt >= 0 ? limparCodigo(row[idxCodAlt]) : "";
    const nome = idxDesc >= 0 ? String(row[idxDesc] ?? "").trim() : "";
    const valorDec = idxVal >= 0 ? parseValorDecimal(row[idxVal]) : null;
    if (!codigo || !nome || !valorDec || valorDec.lte(0)) continue;

    const tipoFinal =
      params.tipoSelecionado === "diarias" || params.tipoSelecionado === "taxas"
        ? classificarDiariaOuTaxa(codigo, nome, params.tipoSelecionado, separarDiariasTaxas)
        : params.tipoSelecionado;
    contagemPorTipo[tipoFinal] += 1;

    const auxVal = idxAux >= 0 ? parseValorDecimal(row[idxAux]) : null;
    const anestVal = idxPorteAnest >= 0 ? parseValorDecimal(row[idxPorteAnest]) : null;

    itens.push({
      tipo: tipoFinal,
      procedimentoFonte: tipoFinal === "procedimentos" ? "site" : null,
      codigo,
      codigoAlternativo: codigoAlt && codigoAlt !== codigo ? codigoAlt : null,
      nome,
      valor: valorDec.toFixed(2),
      vigenciaInicio: resolverVigenciaLinha(idxVig >= 0 ? row[idxVig] : undefined),
      porte: idxPorte >= 0 && row[idxPorte] ? limparCodigo(row[idxPorte]) || null : null,
      numeroAuxiliares: auxVal ? Math.max(0, Math.round(auxVal.toNumber())) : null,
      tipoBeneficiario: null,
      valorPorteAnestesico: anestVal && anestVal.gt(0) ? anestVal.toFixed(2) : null,
      unidade: idxUnid >= 0 && row[idxUnid] ? String(row[idxUnid]).trim().slice(0, 50) : null,
      observacao: idxObs >= 0 && row[idxObs] ? String(row[idxObs]).trim() || null : null,
    });
  }

  if (!itens.length) {
    throw new Error(
      erros[0] ||
        `Nenhum item com código, descrição e valor positivo foi encontrado na aba "${sheetName}".`,
    );
  }

  const analiseStaging = analisarStagingTabelaPreco(itens);

  return {
    layoutDetectado: layout,
    layoutDescricao: LAYOUT_DESCRICOES[layout],
    abaUtilizada: sheetName,
    linhaCabecalho: headerIdx + 1,
    requerCategoriaIpasgo: layout === "ipasgo_servicos_hospitalares",
    possuiModalidadeIpasgo: layout === "ipasgo_procedimentos_tge",
    totalLinhasLidas,
    itens,
    contagemPorTipo,
    vigenciasDetectadas: analiseStaging.vigenciasDetectadas,
    possuiMultiplasVigencias: analiseStaging.possuiMultiplasVigencias,
    codigosComMultiplasVigencias: analiseStaging.codigosComMultiplasVigencias,
    duplicadosNaMesmaVigencia: analiseStaging.duplicadosNaMesmaVigencia,
    colisoesAliasNoStaging: analiseStaging.colisoesAliasNoStaging,
    erros,
  };
}

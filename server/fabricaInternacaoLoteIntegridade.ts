import Decimal from "decimal.js";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import archiver from "archiver";
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  arquivos,
  contasConvenioItens,
  contasConvenioResumo,
  fabricaContas,
  fabricaHistoricoFluxo,
} from "../drizzle/schema";
import { parseXML, type ParseResult, type ParsedProcedimento } from "./parsers";
import { lerXmlFabricaProtegido } from "./fabricaXmlSeguro";
import { registrosAnsEquivalentes } from "./convenioAnsCatalogo";
import {
  affectedSadt,
  codigoTabelaSadt,
  hashSadt,
  hashXmlSadt,
  mesmoConjuntoSadt,
} from "./fabricaSadtIntegridade";
import {
  ansConvenioAutorizado,
  exigirConfirmacaoEnvioManual,
  protocoloExternoReal,
} from "./fabricaAuditoriaExternaAmbulatorial";

export const TIPOS_INTERNACAO_LOTE = ["internacao", "cirurgico", "hospital_dia"] as const;
export const MAX_CONTAS_LOTE_INTERNACAO = 200;
export const MAX_GUIAS_XML_INTERNACAO = 200;
export const MAX_ITENS_XML_INTERNACAO = 20_000;
export const MAX_POOL_LOOKUP_INTERNACAO = 500;
export const MAX_LOTES_RESUMO_INTERNACAO = 100;
export const MAX_ARQUIVOS_ZIP_INTERNACAO = 50;

export function ehTipoInternacaoLote(tipo: unknown): boolean {
  return (TIPOS_INTERNACAO_LOTE as readonly string[]).includes(String(tipo ?? ""));
}

export function conflitoInternacao(
  message = "A composição/revisão do lote de internação mudou. Atualize a tela e confira novamente.",
): never {
  throw new TRPCError({ code: "CONFLICT", message });
}

function extrairTextoXml(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node).trim();
  if (node && typeof node === "object" && "_" in (node as Record<string, unknown>)) {
    return String((node as { _: unknown })._ ?? "").trim();
  }
  return "";
}

function jsonObjectInternacao(value: unknown): Record<string, any> | null {
  if (value == null) return null;
  if (typeof value === "object" && !Array.isArray(value)) return value as Record<string, any>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Valida lexema raw estrito para quantidade de procedimento (estritamente > 0).
 * Rejeita negativos (-1), zero (0), NaN, Infinity e escalas absurdas.
 */
export function parseQuantidadeXmlInternacao(raw: unknown): Decimal {
  if (raw === null || raw === undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Quantidade ausente em item do XML de internação.",
    });
  }
  const texto = extrairTextoXml(raw);
  if (!/^[+]?\d+(?:\.\d{1,4})?$/.test(texto)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Quantidade inválida no XML de internação ("${texto}"). Exige número decimal positivo.`,
    });
  }
  const n = new Decimal(texto);
  if (!n.isFinite() || !n.gt(0) || n.gt("999999.9999")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Quantidade fora do domínio válido no XML de internação ("${texto}").`,
    });
  }
  return n;
}

/**
 * Valida valor monetário estrito distinguindo ausência (null/undefined), zero explícito (0.00)
 * e lexema inválido (negativo, NaN, formato incorreto). Nunca converte inválido em zero ou fallback.
 */
export function parseValorMonetarioInternacao(
  raw: unknown,
  campo: string,
  obrigatorio = false,
): Decimal | null {
  if (raw === null || raw === undefined) {
    if (obrigatorio) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Campo monetário obrigatório ausente (${campo}).`,
      });
    }
    return null;
  }
  const texto = extrairTextoXml(raw);
  if (!/^\d+(?:\.\d{1,4})?$/.test(texto)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Valor monetário inválido em ${campo} ("${texto}"). Valores negativos ou malformados são rejeitados.`,
    });
  }
  const n = new Decimal(texto);
  if (!n.isFinite() || n.lt(0) || n.gt("9999999999.99")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Valor monetário fora do domínio permitido em ${campo}.`,
    });
  }
  return n;
}

/**
 * Calcula (quantidade, valorUnitario, valorTotal) de um item XML preservando:
 * - Quantidade estritamente positiva (> 0)
 * - Zero monetário explícito em valorTotal (0.00 permanece 0.00, nunca substituído por qtd * vu)
 * - Cálculo via Decimal apenas quando valorTotal está efetivamente ausente (null/undefined)
 */
export function calcularValoresItemInternacao(p: ParsedProcedimento): {
  quantidade: Decimal;
  valorUnitario: Decimal;
  valorTotal: Decimal;
} {
  const extras = (p.dadosExtras ?? {}) as Record<string, unknown>;
  const rawQtd =
    extras.quantidadeExecutada !== undefined
      ? extras.quantidadeExecutada
      : p.quantidade;
  const rawVu =
    extras.valorUnitario !== undefined
      ? extras.valorUnitario
      : p.valorUnitario;
  const rawVt =
    extras.valorTotal !== undefined
      ? extras.valorTotal
      : p.valorTotal;

  const quantidade = parseQuantidadeXmlInternacao(rawQtd);
  const vuParsed = parseValorMonetarioInternacao(rawVu, "valorUnitario", false);
  const vtParsed = parseValorMonetarioInternacao(rawVt, "valorTotal", false);

  const valorUnitario = vuParsed ?? new Decimal(0);
  // Se valorTotal veio explicitamente (inclusive 0 ou "0.00"), preserva-o integralmente!
  const valorTotal =
    vtParsed !== null
      ? vtParsed.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : quantidade.mul(valorUnitario).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  if (!valorTotal.isFinite() || valorTotal.lt(0) || valorTotal.gt("9999999999.99")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Valor total calculado fora do domínio monetário permitido.",
    });
  }

  return {
    quantidade,
    valorUnitario: valorUnitario.toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
    valorTotal,
  };
}

/**
 * Retorna o valor efetivo da conta preservando explicitamente `valorFaturadoFinal = "0.00"`.
 * Apenas quando `valorFaturadoFinal` é NULL/undefined usa `valorFaturadoInicial`.
 */
export function valorEfetivoContaInternacao(conta: {
  valorFaturadoFinal?: unknown;
  valorFaturadoInicial?: unknown;
}): Decimal {
  if (conta.valorFaturadoFinal !== null && conta.valorFaturadoFinal !== undefined) {
    const fin = parseValorMonetarioInternacao(conta.valorFaturadoFinal, "valorFaturadoFinal", true)!;
    return fin.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  if (conta.valorFaturadoInicial !== null && conta.valorFaturadoInicial !== undefined) {
    const ini = parseValorMonetarioInternacao(conta.valorFaturadoInicial, "valorFaturadoInicial", true)!;
    return ini.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  return new Decimal(0);
}

export type GuiaManifestoInternacao = {
  numeroGuia: string;
  qtdItens: number;
  valorTotal: string;
};

export type ManifestoXmlInternacao = {
  numeroLote: string;
  registroAns: string;
  guias: GuiaManifestoInternacao[];
  totalItens: number;
  valorTotalLote: string;
};

function buscarTagRecursiva(node: unknown, targetLocalName: string): string[] {
  const encontrados: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
      const local = k.replace(/^.*:/, "");
      if (local === targetLocalName) {
        const txt = extrairTextoXml(child);
        if (txt) encontrados.push(txt);
      }
      walk(child);
    }
  };
  walk(node);
  return encontrados;
}

/**
 * Valida estritamente modalidade de Internação (rejeita guiaConsulta, guiaSP-SADT,
 * guiaOdonto, guiaHonorarios, demonstrativos), cabeçalhos de guia duplicados,
 * guias vazias, unicidade de numeroLote, coerência de todos os registros ANS,
 * limites operacionais e integridade Decimal de todos os itens.
 */
export function manifestoXmlInternacao(
  result: ParseResult,
  loteManual?: string | null,
): {
  manifesto: ManifestoXmlInternacao;
  mapaGuias: Map<string, ParsedProcedimento[]>;
  valoresPorGuia: Map<string, Decimal>;
} {
  const fail = (message: string): never => {
    throw new TRPCError({ code: "BAD_REQUEST", message });
  };

  if (!result.success || !Array.isArray(result.procedimentos) || result.procedimentos.length === 0) {
    fail("XML de lote de internação inválido ou sem procedimentos.");
  }
  if (result.procedimentos.length > MAX_ITENS_XML_INTERNACAO) {
    fail(`XML excede o limite operacional de ${MAX_ITENS_XML_INTERNACAO} itens por lote.`);
  }

  const lotes: string[] = [];
  const ans: string[] = [...(result.registrosANS || []).map((a) => String(a || "").trim()).filter(Boolean)];
  const cabecalhosGuiasRaw: string[] = [];
  let qtdNosInternacao = 0;

  if (result.rawData !== undefined && result.rawData !== null) {
    const walkRaw = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(walkRaw);
        return;
      }
      if (!value || typeof value !== "object") return;
      for (const [rawKey, child] of Object.entries(value as Record<string, unknown>)) {
        const key = rawKey.replace(/^.*:/, "");
        const txt = extrairTextoXml(child);
        if (key === "numeroLote" && txt) lotes.push(txt);
        if ((key === "registroANS" || key === "registroAns") && txt) ans.push(txt);

        // Rejeita qualquer modalidade que NÃO seja internação
        if (
          /^guia(?:Consulta|SP-SADT|Odonto|Honorario)/i.test(key) ||
          /demonstrativo|protocoloRecebimento/i.test(key)
        ) {
          fail(
            `Modalidade XML incompatível (${key}). Este fluxo aceita exclusivamente guias de resumo de internação (guiaResumoInternacao).`,
          );
        }

        if (/^guia(?:Resumo)?Internacao$/i.test(key)) {
          const listaNos = Array.isArray(child) ? child : [child];
          for (const no of listaNos) {
            qtdNosInternacao++;
            const nums = buscarTagRecursiva(no, "numeroGuiaPrestador");
            if (nums.length === 0) {
              fail("XML contém guiaResumoInternacao sem cabeçalho numeroGuiaPrestador.");
            }
            cabecalhosGuiasRaw.push(nums[0]);
          }
        }
        walkRaw(child);
      }
    };
    walkRaw(result.rawData);

    if (qtdNosInternacao === 0) {
      fail("Documento XML sem identificação explícita de guiaResumoInternacao; não é permitido importar outras modalidades como internação.");
    }
    if (cabecalhosGuiasRaw.length !== new Set(cabecalhosGuiasRaw).size) {
      fail("XML contém cabeçalhos de guiaResumoInternacao duplicados para o mesmo número de guia.");
    }
  } else {
    // Quando rawData não é fornecido (ex.: mock sintético), valida tipoGuia/guias estritamente
    const tipo = String((result as any).tipoGuia || "").toLowerCase();
    if (tipo && /(consulta|sadt|odonto|honorario|demonstrativo)/.test(tipo)) {
      fail(`Modalidade XML incompatível (${tipo}). Este fluxo aceita exclusivamente lotes de internação.`);
    }
    if (Array.isArray(result.guias)) {
      const numsGuias = result.guias.map((g) => String(g.guiaNumero || "").trim());
      if (numsGuias.some((n) => !n) || numsGuias.length !== new Set(numsGuias).size) {
        fail("XML contém guias sem número ou cabeçalhos de guia duplicados.");
      }
    }
  }

  for (const p of result.procedimentos) {
    if (p.numeroLote?.trim()) lotes.push(p.numeroLote.trim());
    if (p.registroANS?.trim()) ans.push(p.registroANS.trim());
  }
  for (const g of result.guias || []) {
    if (g.registroANS?.trim()) ans.push(g.registroANS.trim());
    if (g.itensSemCodigo) fail("XML contém guia ou procedimento sem código obrigatório.");
  }

  const lotesUnicos = [...new Set(lotes.filter(Boolean))];
  if (lotesUnicos.length !== 1) {
    fail("XML deve declarar exatamente um número de lote consistente em todos os cabeçalhos/guias.");
  }
  const numeroLote = lotesUnicos[0];
  if (loteManual?.trim() && loteManual.trim() !== numeroLote) {
    fail("O número de lote manual difere do numeroLote declarado no XML original.");
  }

  const ansLimpos = ans.filter(Boolean);
  if (ansLimpos.length === 0 || ansLimpos.some((a) => !registrosAnsEquivalentes(a, ansLimpos[0]))) {
    fail("Todas as ocorrências de Registro ANS no XML devem existir e corresponder a uma única operadora.");
  }

  const mapaGuias = new Map<string, ParsedProcedimento[]>();
  const valoresPorGuia = new Map<string, Decimal>();

  for (const p of result.procedimentos) {
    const numeroGuia = String(p.guiaNumero || "").trim();
    if (!numeroGuia) {
      fail("Procedimento no XML sem número de guia do prestador (fallback sintético não é permitido).");
    }
    if (!String(p.codigo || "").trim()) {
      fail(`Guia #${numeroGuia} possui item sem código de procedimento.`);
    }
    const valores = calcularValoresItemInternacao(p);
    const lista = mapaGuias.get(numeroGuia) || [];
    lista.push(p);
    mapaGuias.set(numeroGuia, lista);
    valoresPorGuia.set(
      numeroGuia,
      (valoresPorGuia.get(numeroGuia) ?? new Decimal(0)).plus(valores.valorTotal),
    );
  }

  if (mapaGuias.size === 0 || mapaGuias.size > MAX_GUIAS_XML_INTERNACAO) {
    fail(`Quantidade de guias no XML fora do limite operacional (1 a ${MAX_GUIAS_XML_INTERNACAO}).`);
  }

  if (cabecalhosGuiasRaw.length > 0 && !mesmoConjuntoSadt(cabecalhosGuiasRaw, [...mapaGuias.keys()])) {
    fail("Manifesto XML contém guias vazias, duplicadas ou divergentes dos procedimentos extraídos.");
  }
  if (Array.isArray(result.guias) && result.guias.length > 0) {
    const guiasLista = result.guias.map((g) => String(g.guiaNumero || "").trim());
    if (!mesmoConjuntoSadt(guiasLista, [...mapaGuias.keys()])) {
      fail("Manifesto de guias diverge dos procedimentos extraídos pelo parser.");
    }
  }

  const guias: GuiaManifestoInternacao[] = [...mapaGuias.entries()]
    .map(([numeroGuia, procs]) => ({
      numeroGuia,
      qtdItens: procs.length,
      valorTotal: (valoresPorGuia.get(numeroGuia) ?? new Decimal(0)).toFixed(2),
    }))
    .sort((a, b) => a.numeroGuia.localeCompare(b.numeroGuia));

  const valorTotalLote = guias
    .reduce((acc, g) => acc.plus(g.valorTotal), new Decimal(0))
    .toFixed(2);

  return {
    manifesto: {
      numeroLote,
      registroAns: ansLimpos[0],
      guias,
      totalItens: result.procedimentos.length,
      valorTotalLote,
    },
    mapaGuias,
    valoresPorGuia,
  };
}

/**
 * Matching estrito de guia de internação por identidade completa
 * (hospital + convênio + número da guia/conta/atendimento).
 * - Nunca casa conta de outro convênio nem reatribui convênio.
 * - Rejeita ambiguidade (múltiplas candidatas) com CONFLICT (fail-closed).
 */
export function casarGuiaInternacaoEstrita(params: {
  numeroGuiaXml: string;
  procsGuia: ParsedProcedimento[];
  poolConvenio: readonly any[];
  hospitalEstabId: number;
  convenioIdFinal: number;
  idsUsados: ReadonlySet<number>;
}): any | null {
  const { numeroGuiaXml, poolConvenio, hospitalEstabId, convenioIdFinal, idsUsados } = params;
  const disponiveis = poolConvenio.filter(
    (c) =>
      !idsUsados.has(Number(c.id)) &&
      Number(c.hospitalEstabelecimentoId) === hospitalEstabId &&
      Number(c.convenioId) === convenioIdFinal,
  );
  if (disponiveis.length === 0) return null;

  // Identidade é o número completo do prestador, preservado (somente trim).
  // Número da operadora/atendimento/conta hospitalar e dígitos comuns não autorizam
  // renomear uma guia nem mover seu snapshot para outra identidade.
  const matchExato = disponiveis.filter(
    (c) => String(c.numeroGuia ?? "").trim() === numeroGuiaXml.trim(),
  );
  if (matchExato.length === 1) return matchExato[0];
  if (matchExato.length > 1) {
    conflitoInternacao("Ambiguidade de identidade completa da guia no mesmo hospital e convênio.");
  }

  return null;
}

/**
 * Exige confirmação manual explícita e protocolo externo real.
 * Bloqueia `rpa_portal`, `webservice_tiss` e protocolos sintéticos (`PROT-INT-*`, etc.)
 * antes de qualquer DML.
 */
export function exigirEnvioManualInternacao(
  confirmacaoEnvioExterno: boolean | undefined,
  metodoEnvioConvenio: string | undefined,
  protocoloEnvio: unknown,
): string {
  const protocolo = exigirConfirmacaoEnvioManual(
    confirmacaoEnvioExterno,
    metodoEnvioConvenio,
    protocoloEnvio,
  );
  if (/^PROT-INT(?:-|$)/i.test(protocolo)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Protocolos sintéticos PROT-INT-* não comprovam envio externo real.",
    });
  }
  return protocoloExternoReal(protocolo);
}

export function versaoContaInternacao(conta: any): string {
  const upd = conta.updatedAt instanceof Date ? conta.updatedAt.toISOString() : String(conta.updatedAt ?? "");
  return hashSadt({
    id: Number(conta.id),
    hospitalEstabelecimentoId: Number(conta.hospitalEstabelecimentoId),
    convenioId: conta.convenioId != null ? Number(conta.convenioId) : null,
    tipoAtendimento: String(conta.tipoAtendimento ?? ""),
    numeroGuia: conta.numeroGuia ?? null,
    numeroLote: conta.numeroLote ?? null,
    arquivoXmlFaturamentoId: conta.arquivoXmlFaturamentoId != null ? Number(conta.arquivoXmlFaturamentoId) : null,
    arquivoXmlFinalId: conta.arquivoXmlFinalId != null ? Number(conta.arquivoXmlFinalId) : null,
    contaConvenioResumoId: conta.contaConvenioResumoId != null ? Number(conta.contaConvenioResumoId) : null,
    setorAtual: String(conta.setorAtual ?? ""),
    statusSetor: String(conta.statusSetor ?? ""),
    statusAuditoriaRegras: conta.statusAuditoriaRegras ?? null,
    totalDivergenciasRegras: conta.totalDivergenciasRegras != null ? Number(conta.totalDivergenciasRegras) : null,
    valorFaturadoInicial: conta.valorFaturadoInicial ?? null,
    valorFaturadoFinal: conta.valorFaturadoFinal ?? null,
    totalItensXml: conta.totalItensXml != null ? Number(conta.totalItensXml) : null,
    updatedAt: upd,
  });
}

export function revisaoLoteInternacao(contas: readonly any[], xmlHash?: string | null): string {
  const ordenadas = [...contas]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map(versaoContaInternacao);
  return createHash("sha256")
    .update(JSON.stringify({ contas: ordenadas, xmlHash: xmlHash ?? null }))
    .digest("hex");
}

/**
 * Executa UPDATE CAS completo em `fabrica_contas` verificando affectedRows === 1
 * e realiza readback obrigatório sob lock na mesma transação.
 */
export async function casContaInternacao(
  db: any,
  anterior: any,
  values: Record<string, unknown>,
): Promise<any> {
  if (values.tipoAtendimento !== undefined && values.tipoAtendimento !== anterior.tipoAtendimento) {
    conflitoInternacao("Tipo de atendimento da conta não pode ser alterado.");
  }
  if (values.convenioId !== undefined && Number(values.convenioId) !== Number(anterior.convenioId)) {
    conflitoInternacao("Convênio da conta não pode ser reatribuído pelo fluxo de lote XML.");
  }

  if (values.numeroGuia !== undefined && values.numeroGuia !== anterior.numeroGuia) {
    conflitoInternacao("Identidade da guia não pode ser reescrita pelo importador de lote.");
  }

  const res = await db
    .update(fabricaContas)
    .set(values)
    .where(
      and(
        eq(fabricaContas.id, Number(anterior.id)),
        eq(fabricaContas.hospitalEstabelecimentoId, Number(anterior.hospitalEstabelecimentoId)),
        eq(fabricaContas.tipoAtendimento, anterior.tipoAtendimento),
        eq(fabricaContas.setorAtual, anterior.setorAtual),
        eq(fabricaContas.statusSetor, anterior.statusSetor),
        sql`${fabricaContas.convenioId} <=> ${anterior.convenioId ?? null}`,
        sql`${fabricaContas.numeroLote} <=> ${anterior.numeroLote ?? null}`,
        sql`${fabricaContas.arquivoXmlFaturamentoId} <=> ${anterior.arquivoXmlFaturamentoId ?? null}`,
        sql`${fabricaContas.arquivoXmlFinalId} <=> ${anterior.arquivoXmlFinalId ?? null}`,
        sql`${fabricaContas.updatedAt} <=> ${anterior.updatedAt ?? null}`,
      ),
    );
  affectedSadt(res, 1);

  const readback = await db
    .select()
    .from(fabricaContas)
    .where(
      and(
        eq(fabricaContas.id, Number(anterior.id)),
        eq(fabricaContas.hospitalEstabelecimentoId, Number(anterior.hospitalEstabelecimentoId)),
      ),
    )
    .for("update");
  if (readback.length !== 1) {
    conflitoInternacao("Readback da conta de internação não confirmou persistência.");
  }
  const atual = readback[0];
  for (const [k, esperado] of Object.entries(values)) {
    if (k === "updatedAt" || k === "entradaSetorAtualEm") continue;
    const obtido = atual[k];
    if (esperado instanceof Date && obtido instanceof Date) {
      if (esperado.getTime() !== obtido.getTime()) {
        conflitoInternacao(`Readback divergiu no campo ${k}.`);
      }
    } else if ((esperado ?? null) !== (obtido ?? null)) {
      conflitoInternacao(`Readback divergiu no campo ${k}.`);
    }
  }
  return atual;
}

export async function historicoInternacaoConfirmado(db: any, values: Record<string, unknown>): Promise<void> {
  const res = await db.insert(fabricaHistoricoFluxo).values(values);
  affectedSadt(res, 1);
}

export type EvidenciaLoteInternacao = {
  versao: 1;
  xmlHash: string;
  arquivoId: number;
  manifesto: ManifestoXmlInternacao;
  membros: Array<{ id: number; snapshotId: number; numeroGuia: string }>;
};

export function evidenciaSnapshotInternacao(snapshot: any): EvidenciaLoteInternacao | null {
  const meta = jsonObjectInternacao(snapshot?.detalhesRisco);
  const ev = meta?.internacao;
  return ev && typeof ev === "object" && ev.versao === 1 ? (ev as EvidenciaLoteInternacao) : null;
}

/**
 * Carrega e valida integralmente a igualdade entre arquivo XML protegido, bytes/hash,
 * manifesto de internação, TODAS as contas vinculadas ao arquivo e ao lote, snapshots
 * e itens auditados (sem divergências). Falha fechado em qualquer divergência.
 */
export async function carregarIntegridadeLoteInternacao(
  db: any,
  usuarioId: number,
  input: {
    hospitalEstabelecimentoId: number;
    convenioId: number;
    numeroLote: string;
    arquivoXmlFinalId: number;
    contaIdsEsperadas?: readonly number[];
  },
  options: { exigirElegivelEnvio?: boolean; exigirEvidenciaSnapshot?: boolean; exigirAuditoriaIntegral?: boolean; leituraProtegida?: { arquivoRevisao: string; xmlBuffer: Buffer } } = {},
) {
  const arquivoRows = await db
    .select()
    .from(arquivos)
    .where(eq(arquivos.id, input.arquivoXmlFinalId))
    .for("update");
  const arquivo = arquivoRows[0];
  if (
    arquivoRows.length !== 1 ||
    Number(arquivo.estabelecimentoId) !== input.hospitalEstabelecimentoId ||
    Number(arquivo.convenioId) !== input.convenioId ||
    arquivo.tipoArquivo !== "xml" ||
    arquivo.direcao !== "enviado" ||
    arquivo.status !== "processado" ||
    !arquivo.s3Key ||
    !String(arquivo.s3Url || "").startsWith("cofre-xml-fabrica://")
  ) {
    conflitoInternacao("Arquivo XML do lote de internação não é original protegido, processado e proprietário do hospital/convênio.");
  }

  // O registro do arquivo está bloqueado. Abra/parseie os bytes antes dos
  // current reads da auditoria: não validar cópias capturadas antes do await do cofre.
  // O chamador de envio/exportação mantém a mesma TX até a fronteira protegida.
  if (options.leituraProtegida && options.leituraProtegida.arquivoRevisao !== hashSadt(arquivo)) {
    conflitoInternacao("Registro do arquivo mudou durante a leitura protegida; exportação bloqueada.");
  }
  const xmlBuffer = options.leituraProtegida?.xmlBuffer ?? await lerXmlFabricaProtegido(arquivo);
  if (Number(arquivo.tamanho) !== xmlBuffer.length) {
    conflitoInternacao("Tamanho dos bytes protegidos diverge do registro do arquivo XML.");
  }
  const xmlHash = hashXmlSadt(xmlBuffer);
  const parsedXml = await parseXML(xmlBuffer);
  const { manifesto, mapaGuias } = manifestoXmlInternacao(parsedXml, input.numeroLote);

  // Busca TODAS as contas ligadas a este arquivo SEM filtrar setor/lote para não esconder irmãs discrepantes
  const contasArquivo = await db
    .select()
    .from(fabricaContas)
    .where(eq(fabricaContas.arquivoXmlFinalId, input.arquivoXmlFinalId))
    .limit(MAX_CONTAS_LOTE_INTERNACAO + 1)
    .for("update");
  if (contasArquivo.length === 0 || contasArquivo.length > MAX_CONTAS_LOTE_INTERNACAO) {
    conflitoInternacao("Arquivo XML sem composição válida de contas de internação.");
  }

  // Busca também TODAS as irmãs em qualquer setor com este (hospital, convênio, numeroLote) para impedir deixar irmã para trás
  const contasMesmoLoteLimpeza = await db
    .select()
    .from(fabricaContas)
    .where(
      and(
        eq(fabricaContas.hospitalEstabelecimentoId, input.hospitalEstabelecimentoId),
        eq(fabricaContas.convenioId, input.convenioId),
        inArray(fabricaContas.tipoAtendimento, [...TIPOS_INTERNACAO_LOTE]),
        eq(fabricaContas.numeroLote, input.numeroLote),
      ),
    )
    .limit(MAX_CONTAS_LOTE_INTERNACAO + 1)
    .for("update");

  const idsArquivo = contasArquivo.map((c: any) => Number(c.id));
  if (options.exigirElegivelEnvio || options.exigirAuditoriaIntegral) {
    const idsLoteLimpeza = contasMesmoLoteLimpeza.map((c: any) => Number(c.id));
    if (!mesmoConjuntoSadt(idsArquivo, idsLoteLimpeza)) {
      conflitoInternacao("Existem contas irmãs divergentes ou não conciliadas neste lote na Limpeza; envio parcial é bloqueado.");
    }
  }
  if (input.contaIdsEsperadas && !mesmoConjuntoSadt(idsArquivo, input.contaIdsEsperadas.map(Number))) {
    conflitoInternacao("As contas selecionadas não correspondem integralmente às contas vinculadas ao arquivo XML do lote.");
  }

  const snapIds = contasArquivo.map((c: any) => Number(c.contaConvenioResumoId));
  if (snapIds.some((id: number) => !Number.isSafeInteger(id) || id <= 0) || new Set(snapIds).size !== snapIds.length) {
    conflitoInternacao("Snapshots ativos das contas do lote estão ausentes ou ambíguos.");
  }

  const snapshots = await db
    .select()
    .from(contasConvenioResumo)
    .where(eq(contasConvenioResumo.arquivoHospitalId, input.arquivoXmlFinalId))
    .limit(MAX_CONTAS_LOTE_INTERNACAO + 1)
    .for("update");
  const itens = await db
    .select()
    .from(contasConvenioItens)
    .where(eq(contasConvenioItens.arquivoId, input.arquivoXmlFinalId))
    .limit(MAX_ITENS_XML_INTERNACAO + 1)
    .for("update");

  const ansAutorizado = await ansConvenioAutorizado(db, usuarioId, contasArquivo[0], "editar");
  if (ansAutorizado !== null && !registrosAnsEquivalentes(ansAutorizado, manifesto.registroAns)) {
    conflitoInternacao("Registro ANS do XML não corresponde ao convênio autorizado do hospital.");
  }

  if (
    manifesto.numeroLote !== input.numeroLote ||
    !mesmoConjuntoSadt(contasArquivo.map((c: any) => String(c.numeroGuia || "")), manifesto.guias.map((g) => g.numeroGuia)) ||
    !mesmoConjuntoSadt(snapIds, snapshots.map((s: any) => Number(s.id)))
  ) {
    conflitoInternacao("Composição de contas/snapshots não corresponde integralmente ao manifesto XML.");
  }

  const membros = contasArquivo
    .map((c: any) => ({
      id: Number(c.id),
      snapshotId: Number(c.contaConvenioResumoId),
      numeroGuia: String(c.numeroGuia),
    }))
    .sort((a: any, b: any) => a.id - b.id);
  const evidenciaEsperada: EvidenciaLoteInternacao = {
    versao: 1,
    xmlHash,
    arquivoId: Number(arquivo.id),
    manifesto,
    membros,
  };

  for (const c of contasArquivo) {
    const s = snapshots.find((snap: any) => Number(snap.id) === Number(c.contaConvenioResumoId));
    const g = manifesto.guias.find((guia) => guia.numeroGuia === String(c.numeroGuia));
    if (
      !g ||
      !s ||
      !ehTipoInternacaoLote(c.tipoAtendimento) ||
      Number(c.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId ||
      Number(c.convenioId) !== input.convenioId ||
      String(c.numeroLote || "") !== input.numeroLote ||
      Number(c.arquivoXmlFinalId) !== input.arquivoXmlFinalId ||
      s.origem !== "XML" ||
      Number(s.estabelecimentoId) !== input.hospitalEstabelecimentoId ||
      Number(s.convenioId) !== input.convenioId ||
      String(s.numeroConta) !== String(c.numeroGuia) ||
      String(s.numeroLote) !== input.numeroLote ||
      Number(s.totalItens) !== g.qtdItens ||
      Number(c.totalItensXml) !== g.qtdItens
    ) {
      conflitoInternacao("Identidade/tipo/snapshot de conta diverge do manifesto XML de internação.");
    }

    const itensGuia = itens.filter((i: any) => String(i.numeroConta) === String(c.numeroGuia));
    if (
      itensGuia.length !== g.qtdItens ||
      itensGuia.some(
        (i: any) =>
          i.origem !== "XML" ||
          Number(i.estabelecimentoId) !== input.hospitalEstabelecimentoId ||
          Number(i.convenioId) !== input.convenioId ||
          String(i.numeroGuia) !== String(c.numeroGuia) ||
          String(i.numeroLote) !== input.numeroLote,
      )
    ) {
      conflitoInternacao("Itens persistidos divergem do snapshot/manifesto da guia.");
    }

    // Multiconjunto de itens reais, não apenas quantidade/soma: trocar código,
    // tabela ou quantidade preservando o total não preserva identidade documental.
    const assinaturasXml = (mapaGuias.get(String(c.numeroGuia)) ?? []).map(p => {
      const v = calcularValoresItemInternacao(p);
      return JSON.stringify([String(p.codigo).trim(), codigoTabelaInternacao(p), v.quantidade.toString(), v.valorUnitario.toFixed(2), v.valorTotal.toFixed(2)]);
    }).sort();
    const assinaturasDb = itensGuia.map((i: any) => JSON.stringify([
      String(i.codigoItem ?? "").trim(), String(i.codigoTabela ?? "").trim(),
      parseQuantidadeXmlInternacao(i.quantidade).toString(),
      parseValorMonetarioInternacao(i.valorUnitario, "item.valorUnitario", true)!.toFixed(2),
      parseValorMonetarioInternacao(i.valorTotal, "item.valorTotal", true)!.toFixed(2),
    ])).sort();
    if (JSON.stringify(assinaturasXml) !== JSON.stringify(assinaturasDb)) {
      conflitoInternacao("Identidade/quantidades/valores dos itens persistidos divergem do XML real.");
    }

    const totalItensDb = itensGuia
      .reduce((acc: Decimal, i: any) => acc.plus(parseValorMonetarioInternacao(i.valorTotal, "valorTotal", true)!), new Decimal(0))
      .toFixed(2);
    const totalSnap = parseValorMonetarioInternacao(s.valorTotal, "snapshot.valorTotal", true)!.toFixed(2);
    const totalConta = valorEfetivoContaInternacao(c).toFixed(2);
    if (totalItensDb !== g.valorTotal || totalSnap !== g.valorTotal || totalConta !== g.valorTotal) {
      conflitoInternacao("Valores financeiros da conta/snapshot/itens divergem do XML original.");
    }

    if (options.exigirEvidenciaSnapshot !== false) {
      const evSnap = evidenciaSnapshotInternacao(s);
      if (!evSnap || hashSadt(evSnap) !== hashSadt(evidenciaEsperada)) {
        conflitoInternacao("Evidência de conciliação do snapshot diverge do arquivo XML atual; reconcilie novamente.");
      }
    }

    if (options.exigirElegivelEnvio || options.exigirAuditoriaIntegral) {
      const elegivel =
        (options.exigirElegivelEnvio
          ? c.setorAtual === "limpeza_prontuario" && c.protocoloEnvioConvenio == null && c.dataEnvioConvenio == null
          : ["limpeza_prontuario", "enviado_convenio"].includes(String(c.setorAtual))) &&
        c.statusSetor === "concluido" &&
        ["conforme", "revisado"].includes(String(c.statusAuditoriaRegras)) &&
        c.totalDivergenciasRegras != null &&
        Number(c.totalDivergenciasRegras) === 0 &&
        s.statusAnalise === c.statusAuditoriaRegras &&
        s.totalDivergencias != null &&
        Number(s.totalDivergencias) === 0 &&
        itensGuia.every(
          (i: any) =>
            ["conforme", "revisado"].includes(String(i.statusAnalise)) &&
            (i.divergencias == null || (Array.isArray(i.divergencias) && i.divergencias.length === 0)),
        );
      if (!elegivel) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Todas as contas, snapshots e itens do lote de internação devem estar concluídos na Limpeza e auditados (conforme/revisado com zero divergências) antes do registro de envio.",
        });
      }
    }
  }

  if (
    itens.length !== manifesto.totalItens ||
    Number(arquivo.totalItens) !== itens.length ||
    Number(arquivo.itensProcessados) !== itens.length
  ) {
    conflitoInternacao("Contagem integral de itens do arquivo XML diverge.");
  }

  const revisao = revisaoLoteInternacao(contasArquivo, xmlHash);
  return {
    arquivo,
    contas: [...contasArquivo].sort((a: any, b: any) => Number(a.id) - Number(b.id)),
    snapshots,
    itens,
    manifesto,
    evidencia: evidenciaEsperada,
    xmlHash,
    xmlBuffer,
    revisao,
  };
}

/**
 * Gera um ZIP em memória deduplicado com arquivos XML distintos autorizados de um único hospital.
 */
export async function gerarZipDeduplicadoXmls(
  entradas: ReadonlyArray<{ nomeNoZip: string; xmlBuffer: Buffer }>,
): Promise<Buffer> {
  return new Promise<Buffer>((resolveZip, rejectZip) => {
    const chunks: Buffer[] = [];
    const output = new PassThrough();
    output.on("data", (chunk: Buffer) => chunks.push(chunk));
    output.on("end", () => resolveZip(Buffer.concat(chunks)));
    output.on("error", rejectZip);

    const archive = archiver("zip", { zlib: { level: 9 } });
    archive.on("error", rejectZip);
    archive.pipe(output);

    for (const item of entradas) {
      archive.append(item.xmlBuffer, { name: item.nomeNoZip });
    }
    void archive.finalize();
  });
}

export function codigoTabelaInternacao(p: ParsedProcedimento): string {
  return codigoTabelaSadt(p);
}

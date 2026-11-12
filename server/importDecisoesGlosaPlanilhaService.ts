/**
 * Importação de decisões de glosa (aceitar / recursar) a partir de planilha Excel
 * de consultoria (ex.: aba "8. Oportunidades Pendentes").
 *
 * Regras de negócio:
 *  - Coluna "VAMOS RECURSAR? (Sim / Não / Avaliar)":
 *      Sim     -> classificação "recursar"
 *      Não     -> classificação "aceitar" (Glosa Aceita)
 *      Avaliar / vazio -> ignorado (permanece como está no portal)
 *  - Coluna "Justificativa / Orientação para Recurso" -> justificativa gravada no item
 *    (classificacaoMotivo). Na Glosa Aceita, o motivoAceite usa a coluna
 *    "Sugestão da consultoria" (motivo real da equipe), com fallback para a justificativa.
 *
 * O vínculo com o item glosado do portal (tabela demonstrativo) é feito por:
 *   Guia (operadora OU prestador) + Código do item (obrigatórios)
 *   Protocolo (quando ambos possuem, precisa ser igual), Seq. do item e Valor glosado
 *   são usados para desempate / pontuação.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "./db";
import { createHash, randomBytes } from "node:crypto";
import { erroImportacao, importarDecisoesPlanilhaSchema, sanitizarErroImportacao } from "./importDecisoesGlosaGuardas";
import { decisoesGlosa, demonstrativo } from "../drizzle/schema";

export type DecisaoPlanilha = "aceitar" | "recursar";

export interface LinhaDecisaoPlanilha {
  /** Linha original na planilha (1-based), apenas para relatório */
  linha: number;
  decisao: string;
  protocolo?: string | null;
  guiaPrestador?: string | null;
  guiaOperadora?: string | null;
  sequencialItem?: string | number | null;
  codigoItem?: string | null;
  descricaoItem?: string | null;
  valorGlosa?: string | number | null;
  justificativa?: string | null;
  /** "Sugestão da consultoria" (coluna C) — motivo real da equipe, usado na Glosa Aceita */
  observacao?: string | null;
}

export interface CandidatoDemonstrativo {
  id: number;
  protocolo: string | null;
  numeroGuia: string | null;
  sequencialItem: number | null;
  codigoItem: string | null;
  valorGlosa: string | number | null;
}

export type StatusCasamento = "casado" | "nao_encontrado" | "decisao_invalida";

export interface ResultadoCasamento {
  linha: number;
  status: StatusCasamento;
  decisao: DecisaoPlanilha | null;
  demonstrativoId: number | null;
  pontuacao: number;
  detalhe: string;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());

/**
 * Monta os textos gravados no item:
 *  - Recursar: motivo = Justificativa / Orientação para Recurso.
 *  - Glosa Aceita: motivoAceite = Sugestão da consultoria (coluna C, motivo real da equipe),
 *    com fallback para a Justificativa; o motivo da classificação guarda as duas juntas.
 */
export function montarMotivosDecisao(
  decisao: DecisaoPlanilha,
  justificativa: unknown,
  observacao: unknown,
): { motivo: string; motivoAceite: string | null } {
  const just = s(justificativa);
  const obs = s(observacao);
  if (decisao === "recursar") {
    return { motivo: just || "Recursar (importado da planilha)", motivoAceite: null };
  }
  const motivoAceite = obs || just || "Glosa aceita (importado da planilha)";
  const motivo = obs && just && obs !== just ? `${obs}\nOrientação: ${just}` : motivoAceite;
  return { motivo, motivoAceite };
}

/** Sim -> recursar, Não -> aceitar; qualquer outro valor -> null (ignorar). */
export function normalizarDecisaoPlanilha(valor: unknown): DecisaoPlanilha | null {
  const v = s(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (v === "sim" || v === "s") return "recursar";
  if (v === "nao" || v === "n") return "aceitar";
  return null;
}

/** Normaliza identificadores numéricos (guia, protocolo, código): só alfanuméricos, sem zeros à esquerda. */
export function normalizarIdentificador(valor: unknown): string {
  return s(valor)
    .replace(/[^0-9a-zA-Z]/g, "")
    .replace(/^0+(?=.)/, "")
    .toUpperCase();
}

function paraNumero(valor: unknown): number | null {
  const t = s(valor);
  if (!t) return null;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Casa as linhas da planilha com os itens glosados do portal.
 * Cada item do portal é usado no máximo uma vez (linhas duplicadas na planilha
 * consomem itens duplicados no portal na ordem de melhor pontuação).
 */
export function casarDecisoesComDemonstrativo(
  linhas: LinhaDecisaoPlanilha[],
  candidatos: CandidatoDemonstrativo[],
): ResultadoCasamento[] {
  // Indexa candidatos por guia normalizada + código normalizado
  const indice = new Map<string, CandidatoDemonstrativo[]>();
  for (const c of candidatos) {
    const chave = `${normalizarIdentificador(c.numeroGuia)}|${normalizarIdentificador(c.codigoItem)}`;
    const lista = indice.get(chave);
    if (lista) lista.push(c);
    else indice.set(chave, [c]);
  }

  const consumidos = new Set<number>();
  return linhas.map((linha): ResultadoCasamento => {
    const decisao = normalizarDecisaoPlanilha(linha.decisao);
    const base = { linha: linha.linha, decisao, demonstrativoId: null, pontuacao: 0 };
    if (!decisao) {
      return { ...base, status: "decisao_invalida", detalhe: `Decisão "${s(linha.decisao)}" ignorada (use Sim ou Não)` };
    }

    const codigo = normalizarIdentificador(linha.codigoItem);
    const guias = Array.from(
      new Set([normalizarIdentificador(linha.guiaOperadora), normalizarIdentificador(linha.guiaPrestador)].filter(Boolean)),
    );
    if (!codigo || guias.length === 0) {
      return { ...base, status: "nao_encontrado", detalhe: "Linha sem guia ou código do item" };
    }

    const protocolo = normalizarIdentificador(linha.protocolo);
    const seq = paraNumero(linha.sequencialItem);
    const valor = paraNumero(linha.valorGlosa);

    let melhor: CandidatoDemonstrativo | null = null;
    let melhorPontuacao = -1;
    for (const guia of guias) {
      for (const c of indice.get(`${guia}|${codigo}`) || []) {
        if (consumidos.has(c.id)) continue;
        const protocoloCand = normalizarIdentificador(c.protocolo);
        if (protocolo && protocoloCand && protocolo !== protocoloCand) continue;
        let pontos = 1;
        if (protocolo && protocoloCand) pontos += 4;
        const valorCand = paraNumero(c.valorGlosa);
        if (valor !== null && valorCand !== null && Math.abs(valor - valorCand) < 0.01) pontos += 3;
        if (seq !== null && c.sequencialItem !== null && Number(c.sequencialItem) === seq) pontos += 2;
        if (pontos > melhorPontuacao || (pontos === melhorPontuacao && melhor && c.id < melhor.id)) {
          melhor = c;
          melhorPontuacao = pontos;
        }
      }
    }

    if (!melhor) {
      return { ...base, status: "nao_encontrado", detalhe: "Item glosado não localizado no portal (guia + código)" };
    }
    consumidos.add(melhor.id);
    return {
      ...base,
      status: "casado",
      demonstrativoId: melhor.id,
      pontuacao: melhorPontuacao,
      detalhe: melhorPontuacao >= 8 ? "Vínculo exato" : melhorPontuacao >= 4 ? "Vínculo provável" : "Vínculo por guia + código",
    };
  });
}

export interface ImportarDecisoesInput {
  estabelecimentoId: number;
  convenioId?: number;
  linhas: LinhaDecisaoPlanilha[];
  aplicar: boolean;
  planoPrevio?: string;
  userId: number;
}
export interface ImportarDecisoesResultado {
  totalLinhas: number;
  casados: number;
  naoEncontrados: number;
  ignorados: number;
  aRecursar: number;
  aAceitar: number;
  aplicados: number;
  jaAplicados: number;
  planoPrevio: string;
  planoExpiraEm: number;
  resultados: Array<ResultadoCasamento & { codigoItem: string; guia: string; descricaoItem: string; classificacaoAtual: string | null }>;
}

type Banco = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Executor = Pick<Banco, "select" | "update" | "insert">;
const colunas = {
  id: demonstrativo.id, estabelecimentoId: demonstrativo.estabelecimentoId,
  convenioId: demonstrativo.convenioId, arquivoId: demonstrativo.arquivoId,
  origemTipo: demonstrativo.origemTipo, protocolo: demonstrativo.protocolo,
  numeroGuia: demonstrativo.numeroGuia, sequencialItem: demonstrativo.sequencialItem,
  codigoItem: demonstrativo.codigoItem, valorGlosa: demonstrativo.valorGlosa,
  codigoGlosa: demonstrativo.codigoGlosa, tipoLancamento: demonstrativo.tipoLancamento,
  classificacaoGlosa: demonstrativo.classificacaoGlosa,
  classificacaoConfianca: demonstrativo.classificacaoConfianca,
  classificacaoMotivo: demonstrativo.classificacaoMotivo,
  motivoAceite: demonstrativo.motivoAceite, dataAceite: demonstrativo.dataAceite,
  recursoStatus: demonstrativo.recursoStatus, recursoId: demonstrativo.recursoId,
  dataImportacaoSistema: demonstrativo.dataImportacaoSistema,
};
type Item = Pick<typeof demonstrativo.$inferSelect, keyof typeof colunas>;
type Historico = typeof decisoesGlosa.$inferSelect;
type Versao = { item: Item; historicos: Historico[] };
type Plano = {
  payload: string;
  expiraEm: number;
  resultado: ImportarDecisoesResultado;
  versoes: Versao[];
  tentado: boolean;
  emCurso: boolean;
  confirmado?: Versao[];
};
const TAMANHO_LOTE = 500;
const TTL_PLANO_MS = 10 * 60 * 1000;
const MAX_PLANOS = 100;
const planos = new Map<string, Plano>();
const fingerprint = (valor: unknown) => createHash("sha256").update(JSON.stringify(valor)).digest("hex");
const conflito = (): never => { throw erroImportacao("CONFLICT"); };
const confirmar = (ok: boolean): void => { if (!ok) throw erroImportacao("PRECONDITION_FAILED"); };
function headerEscrita(result: unknown): { affectedRows: number; insertId?: number } {
  // mysql2/Drizzle devolvem [ResultSetHeader, FieldPacket[]]; também aceita header direto.
  const header = Array.isArray(result) ? result[0] : result;
  confirmar(!!header && typeof header === "object");
  const h = header as { affectedRows: number; insertId?: number };
  confirmar(Number.isSafeInteger(h.affectedRows) && h.affectedRows === 1);
  return h;
}
function escopo(input: ImportarDecisoesInput, item: Item) {
  return and(eq(demonstrativo.id, item.id), eq(demonstrativo.estabelecimentoId, input.estabelecimentoId),
    sql`${demonstrativo.convenioId} <=> ${item.convenioId}`,
    ...(input.convenioId !== undefined ? [eq(demonstrativo.convenioId, input.convenioId)] : []));
}
function estadoEsperado(item: Item) {
  // Comparação binária e NULL-safe; sql.param usa encoder real Drizzle (incluindo timestamps).
  return and(...Object.entries(colunas).map(([key, column]) => {
    const valor = sql.param(item[key as keyof Item], column);
    // Timestamp encoder envia fração .000; comparação temporal não pode ser BINARY textual.
    return key === "dataAceite" || key === "dataImportacaoSistema"
      ? sql`${column} <=> ${valor}` : sql`BINARY ${column} <=> BINARY ${valor}`;
  }));
}
/** Históricos por item em lotes (ordem por id preservada dentro de cada item). */
async function historicosPorItem(tx: Executor, ids: number[], lock: boolean): Promise<Map<number, Historico[]>> {
  const mapa = new Map<number, Historico[]>(ids.map(id => [id, []]));
  for (let i = 0; i < ids.length; i += TAMANHO_LOTE) {
    const q = tx.select().from(decisoesGlosa)
      .where(inArray(decisoesGlosa.procedimentoId, ids.slice(i, i + TAMANHO_LOTE))).orderBy(asc(decisoesGlosa.id));
    for (const h of await (lock ? q.for("update") : q)) mapa.get(h.procedimentoId!)?.push(h);
  }
  return mapa;
}
/**
 * Versões (item + histórico) de vários itens em lotes, com o mesmo escopo de
 * escopo(): hospital, convênio do filtro e convênio original do item (NULL-safe).
 */
async function versoesEmLote(tx: Executor, input: ImportarDecisoesInput, itens: Item[], lock: boolean): Promise<Versao[]> {
  const ids = itens.map(i => i.id);
  const encontrados = new Map<number, Item>();
  for (let i = 0; i < ids.length; i += TAMANHO_LOTE) {
    const q = tx.select(colunas).from(demonstrativo).where(and(
      inArray(demonstrativo.id, ids.slice(i, i + TAMANHO_LOTE)),
      eq(demonstrativo.estabelecimentoId, input.estabelecimentoId),
      ...(input.convenioId !== undefined ? [eq(demonstrativo.convenioId, input.convenioId)] : [])));
    for (const row of await (lock ? q.for("update") : q)) encontrados.set(row.id, row);
  }
  const historicos = await historicosPorItem(tx, ids, lock);
  return itens.map(item => {
    const atual = encontrados.get(item.id);
    if (!atual || (atual.convenioId ?? null) !== (item.convenioId ?? null)) conflito();
    return { item: atual!, historicos: historicos.get(item.id)! };
  });
}
function limparPlanos() {
  for (const [token, plano] of planos) if (!plano.emCurso && plano.expiraEm <= Date.now()) planos.delete(token);
  // Nunca expulsar execução em curso; saturação falha fechado, sem aumentar memória indefinidamente.
  if (planos.size >= MAX_PLANOS) throw erroImportacao("PRECONDITION_FAILED");
}
async function previa(db: Banco, input: ImportarDecisoesInput, payload: string): Promise<ImportarDecisoesResultado> {
  limparPlanos();
  const guias = new Set<string>();
  for (const l of input.linhas) for (const g of [l.guiaOperadora, l.guiaPrestador]) {
    const t = s(g);
    if (t) { guias.add(t); guias.add(normalizarIdentificador(t)); }
  }
  const listaGuias = Array.from(guias).filter(Boolean);
  // Snapshot único para casamento e versões do histórico. Nenhuma escrita/lock na prévia.
  const observado = await db.transaction(async tx => {
    const candidatos: Item[] = [];
    for (let i = 0; i < listaGuias.length; i += TAMANHO_LOTE) {
      const condicoes = [eq(demonstrativo.estabelecimentoId, input.estabelecimentoId),
        inArray(demonstrativo.numeroGuia, listaGuias.slice(i, i + TAMANHO_LOTE)),
        sql`COALESCE(${demonstrativo.valorGlosa}, 0) > 0`];
      if (input.convenioId !== undefined) condicoes.push(eq(demonstrativo.convenioId, input.convenioId));
      candidatos.push(...await tx.select(colunas).from(demonstrativo).where(and(...condicoes)));
    }
    // Guia original/normalizada em lotes diferentes pode devolver a mesma PK duas vezes.
    candidatos.splice(0, candidatos.length, ...new Map(candidatos.map(c => [c.id, c])).values());
    candidatos.sort((a, b) => a.id - b.id);
    const casamentos = casarDecisoesComDemonstrativo(input.linhas, candidatos);
    const ids = new Set(casamentos.flatMap(r => r.demonstrativoId === null ? [] : [r.demonstrativoId]));
    const vinculados = candidatos.filter(c => ids.has(c.id));
    const historicos = await historicosPorItem(tx, vinculados.map(c => c.id), false);
    const versoes: Versao[] = vinculados.map(item => ({ item, historicos: historicos.get(item.id)! }));
    return { candidatos, casamentos, versoes };
    // Sem accessMode "read only": no TiDB, START TRANSACTION ... READ ONLY é "noop function" e falha
    // (erro 1235) sem tidb_enable_noop_functions. A prévia continua sem escritas e sem locks.
  }, { isolationLevel: "repeatable read", withConsistentSnapshot: true });
  const porId = new Map(observado.candidatos.map(c => [c.id, c]));
  const linhaPorNumero = new Map(input.linhas.map(l => [l.linha, l]));
  const casados = observado.casamentos.filter(r => r.status === "casado");
  const token = randomBytes(32).toString("base64url");
  const expiraEm = Date.now() + TTL_PLANO_MS;
  const resultado: ImportarDecisoesResultado = {
    totalLinhas: input.linhas.length, casados: casados.length,
    naoEncontrados: observado.casamentos.filter(r => r.status === "nao_encontrado").length,
    ignorados: observado.casamentos.filter(r => r.status === "decisao_invalida").length,
    aRecursar: casados.filter(r => r.decisao === "recursar").length,
    aAceitar: casados.filter(r => r.decisao === "aceitar").length,
    aplicados: 0, jaAplicados: 0, planoPrevio: token, planoExpiraEm: expiraEm,
    resultados: observado.casamentos.map(r => {
      const l = linhaPorNumero.get(r.linha)!;
      const item = r.demonstrativoId === null ? undefined : porId.get(r.demonstrativoId);
      return { ...r, codigoItem: s(l.codigoItem), guia: s(l.guiaOperadora) || s(l.guiaPrestador),
        descricaoItem: s(l.descricaoItem), classificacaoAtual: item ? item.classificacaoGlosa ?? "pendente" : null };
    }),
  };
  // Revalidar capacidade após a espera da prévia evita corrida entre solicitações.
  limparPlanos();
  planos.set(token, { payload, expiraEm, resultado: structuredClone(resultado), versoes: observado.versoes,
    tentado: false, emCurso: false });
  return resultado;
}
async function aplicar(db: Banco, input: ImportarDecisoesInput, payload: string): Promise<ImportarDecisoesResultado> {
  const plano = planos.get(input.planoPrevio!);
  if (!plano || plano.expiraEm <= Date.now() || plano.payload !== payload || plano.emCurso) return conflito();
  const repeticao = plano.tentado;
  // Marcar antes de qualquer await: falha/commit incerto jamais permite reescrita automática.
  plano.emCurso = true;
  plano.tentado = true;
  try {
    return await db.transaction(async tx => {
      const observadas: Versao[] = [];
      // Locks individuais pela PK em ordem estável; hospital + convênio revalidados em cada leitura/escrita.
      observadas.push(...await versoesEmLote(tx, input, plano.versoes.map(v => v.item), true));
      if (plano.expiraEm <= Date.now()) conflito();
      if (repeticao) {
        if (!plano.confirmado || fingerprint(observadas) !== fingerprint(plano.confirmado)) conflito();
        return { ...structuredClone(plano.resultado), aplicados: 0, jaAplicados: plano.versoes.length };
      }
      if (fingerprint(observadas) !== fingerprint(plano.versoes)) conflito();
      // Aceite reflete esta aplicação, não a prévia; replay lê o postestado e não recalcula/grava.
      const dataAceite = new Date(Math.floor(Date.now() / 1000) * 1000);
      const linhas = new Map(input.linhas.map(l => [l.linha, l]));
      const casamentos = new Map(plano.resultado.resultados.filter(r => r.demonstrativoId !== null).map(r => [r.demonstrativoId!, r]));
      const esperados: Array<{ v: Versao; alteracoes: Record<string, unknown>; historico: Record<string, unknown>; insertId: number }> = [];
      for (const v of observadas) {
        const item = v.item;
        const r = casamentos.get(item.id)!;
        const l = linhas.get(r.linha)!;
        const { motivo, motivoAceite } = montarMotivosDecisao(r.decisao!, l.justificativa, l.observacao);
        const alteracoes = { classificacaoGlosa: r.decisao!, classificacaoConfianca: 100,
          classificacaoMotivo: motivo, motivoAceite, dataAceite: r.decisao === "aceitar" ? dataAceite : null };
        headerEscrita(await tx.update(demonstrativo).set(alteracoes).where(and(escopo(input, item), estadoEsperado(item))));
        const historico = {
          convenioId: item.convenioId ?? 0,
          codigoGlosa: (s(item.codigoGlosa).match(/^(\d+)/)?.[1] || "0000").slice(0, 20),
          codigoProcedimento: s(item.codigoItem).slice(0, 50) || null,
          tipoProcedimento: item.tipoLancamento ? s(item.tipoLancamento).slice(0, 50) : null,
          decisao: r.decisao!, valorGlosado: item.valorGlosa,
          motivoDecisao: motivo, procedimentoId: item.id, userId: input.userId,
        };
        const h = headerEscrita(await tx.insert(decisoesGlosa).values(historico));
        confirmar(Number.isSafeInteger(h.insertId) && h.insertId! > 0);
        esperados.push({ v, alteracoes, historico, insertId: h.insertId! });
      }
      // Relê todos os itens gravados (com lock) e confirma estado + histórico item a item.
      const posts = await versoesEmLote(tx, input, esperados.map(e => e.v.item), true);
      const confirmadas: Versao[] = posts.map((post, idx) => {
        const { v, alteracoes, historico, insertId } = esperados[idx];
        confirmar(fingerprint(post.item) === fingerprint({ ...v.item, ...alteracoes }));
        const novo = post.historicos.find(hh => hh.id === insertId);
        confirmar(post.historicos.length === v.historicos.length + 1 &&
          fingerprint(post.historicos.filter(hh => hh.id !== insertId)) === fingerprint(v.historicos));
        confirmar(!!novo && Object.entries(historico).every(([key, valor]) =>
          fingerprint(novo![key as keyof Historico]) === fingerprint(valor)));
        return post;
      });
      // Guardado antes do COMMIT para permitir apenas verificação após resposta perdida/COMMIT incerto.
      plano.confirmado = confirmadas;
      return { ...structuredClone(plano.resultado), aplicados: confirmadas.length, jaAplicados: 0 };
    });
  } finally {
    plano.emCurso = false;
  }
}

/** Limite sanitizado: sem cause, SQL, payload, token ou logs de falhas internas. */
export async function importarDecisoesGlosaPlanilha(input: ImportarDecisoesInput): Promise<ImportarDecisoesResultado> {
  try {
    const parsed = importarDecisoesPlanilhaSchema.safeParse(input);
    if (!parsed.success || !Number.isSafeInteger(input.userId) || input.userId <= 0) throw erroImportacao("BAD_REQUEST");
    const seguro: ImportarDecisoesInput = { ...parsed.data, userId: input.userId };
    const payload = fingerprint({ estabelecimentoId: seguro.estabelecimentoId, convenioId: seguro.convenioId ?? null,
      userId: seguro.userId, linhas: seguro.linhas });
    const db = await getDb();
    if (!db) throw erroImportacao("INTERNAL_SERVER_ERROR");
    return seguro.aplicar ? await aplicar(db, seguro, payload) : await previa(db, seguro, payload);
  } catch (error) {
    throw sanitizarErroImportacao(error);
  }
}

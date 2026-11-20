import { detalheGlosaAcatadaExibicao } from "@/lib/glosaAcatadaExibicao";

export interface RecursoGlosaDetailRow {
  id: number;
  codigoGlosa?: string | null;
  motivoGlosa?: string | null;
}

export interface MotivoGlosaOption {
  value: string;
  label: string;
  codigoGlosa: string | null;
  motivoGlosa: string | null;
}

export interface DemonstrativoScopeInput {
  estabelecimentoId: number;
  competencias: string[];
  datasPagto: string[];
  convenioId?: number;
  protocolo?: string;
  decisao?: "todos" | "recursar" | "aceita" | "pendente";
}

const normalizarTexto = (valor: string | null | undefined) => {
  const texto = valor?.trim();
  return texto ? texto : null;
};

/** [] é o contrato explícito de "todas" as opções para a API de demonstrativo. */
export function normalizarSelecao(valores: string[]): string[] {
  return [...new Set(valores.map((valor) => valor.trim()).filter(Boolean))];
}

export function criarEscopoDemonstrativo({
  estabelecimentoId,
  competencias,
  datasPagto,
  convenioId,
  protocolo,
  decisao,
}: DemonstrativoScopeInput): string {
  return JSON.stringify({
    estabelecimentoId,
    competencias: normalizarSelecao(competencias).sort(),
    datasPagto: normalizarSelecao(datasPagto).sort(),
    convenioId: convenioId ?? null,
    // Protocolo é texto exato da coluna estruturada; não aparar nem converter.
    ...(protocolo !== undefined && protocolo !== "" ? { protocolo } : {}),
    ...(decisao && decisao !== "todos" ? { decisao } : {}),
  });
}

export function escopoMudou(escopoAtivo: string | null, proximoEscopo: string): boolean {
  return escopoAtivo !== proximoEscopo;
}

export function reconciliarSelecao(valoresSelecionados: string[], valoresDisponiveis: string[]): string[] {
  const disponiveis = new Set(valoresDisponiveis);
  return normalizarSelecao(valoresSelecionados).filter((valor) => disponiveis.has(valor));
}

export function mesmaSelecao(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((valor, indice) => valor === b[indice]);
}

/**
 * A chave inclui código e texto. Assim, um mesmo código com descrições distintas
 * nunca é condensado silenciosamente; ausência de código/texto também é uma opção.
 */
export function chaveMotivoGlosa(row: Pick<RecursoGlosaDetailRow, "codigoGlosa" | "motivoGlosa">): string {
  return JSON.stringify([normalizarTexto(row.codigoGlosa), normalizarTexto(row.motivoGlosa)]);
}

export function derivarOpcoesMotivoGlosa(rows: RecursoGlosaDetailRow[]): MotivoGlosaOption[] {
  const options = new Map<string, MotivoGlosaOption>();

  for (const row of rows) {
    const codigoGlosa = normalizarTexto(row.codigoGlosa);
    const motivoGlosa = normalizarTexto(row.motivoGlosa);
    const value = chaveMotivoGlosa({ codigoGlosa, motivoGlosa });

    if (!options.has(value)) {
      options.set(value, {
        value,
        // O travessão sinaliza ausência do dado, sem atribuir descrição ao motivo.
        label: `${codigoGlosa ?? "—"} · ${motivoGlosa ?? "—"}`,
        codigoGlosa,
        motivoGlosa,
      });
    }
  }

  return [...options.values()];
}

export function filtrarDetalhePorMotivos<T extends RecursoGlosaDetailRow>(
  rows: T[],
  motivosSelecionados: string[],
): T[] {
  if (motivosSelecionados.length === 0) return rows;
  const selecionados = new Set(motivosSelecionados);
  return rows.filter((row) => selecionados.has(chaveMotivoGlosa(row)));
}

/** Mantém inclusive o ID 0 em fixtures e remove apenas IDs ausentes/duplicados. */
export function idsRecebimentosVisiveis(rows: Array<Pick<RecursoGlosaDetailRow, "id">>): number[] {
  const ids = new Set<number>();
  for (const row of rows) {
    if (Number.isFinite(row.id)) ids.add(row.id);
  }
  return [...ids];
}

export interface AceiteAutomaticoCodigoResumo {
  codigoGlosa: string;
  motivoGlosa: string | null;
  convenioId: number | null;
  convenioNome: string | null;
  quantidade: number;
}

export function isItemAceitoDemonstrativo(row: {
  glosaAceita?: unknown;
  classificacaoGlosa?: unknown;
}): boolean {
  const aceiteOperacional = row.glosaAceita === true || row.glosaAceita === 1 || row.glosaAceita === "1";
  const aceiteDecisao = row.classificacaoGlosa === "aceitar" || row.classificacaoGlosa === "auto_aceitar";
  return aceiteOperacional || aceiteDecisao;
}

/** demonstrativo.protocolo legado é VARCHAR(50); string vazia = sem filtro. */
export const MAX_PROTOCOLO_DEMONSTRATIVO = 50;
export const MAX_RECURSAR_MARCADOS_DEMONSTRATIVO = 500;

export interface RecursarItemDemonstrativo {
  id: number;
  fonte?: unknown;
  somenteLeitura?: unknown;
  glosaAceita?: unknown;
  classificacaoGlosa?: unknown;
  recursoId?: unknown;
  recursoStatus?: unknown;
  glosaAcatadaSituacao?: unknown;
  glosaAcatadaValor?: unknown;
  glosaAcatadaManualValor?: unknown;
  valorGlosa?: unknown;
}

/** A ausência do contrato de pagamento não é prova de que o item não foi pago. */
export function isItemRecursavelDemonstrativo(row: RecursarItemDemonstrativo): boolean {
  const pagamento = detalheGlosaAcatadaExibicao(row);
  const classificacaoConhecida = [null, "pendente", "aceitar", "auto_aceitar", "recursar", "auto_recursar"].includes(row.classificacaoGlosa as any);
  const aceiteConhecido = [null, false, true, 0, 1, "0", "1"].includes(row.glosaAceita as any);
  const pendente = (row.classificacaoGlosa === null || row.classificacaoGlosa === "pendente") &&
    [null, false, 0, "0"].includes(row.glosaAceita as any);
  // Já A recursar sem aceite é noop. Se ainda houver aceite operacional,
  // preservar a reversão legada e o mesmo critério revalidado pelo servidor.
  const jaRecursar = (row.classificacaoGlosa === "recursar" || row.classificacaoGlosa === "auto_recursar") && !isItemAceitoDemonstrativo(row);
  const valorGlosa = typeof row.valorGlosa === "number" ? row.valorGlosa :
    typeof row.valorGlosa === "string" && /^\d+(\.\d{1,2})?$/.test(row.valorGlosa) ? Number(row.valorGlosa) : NaN;
  return Number.isSafeInteger(row.id) && row.id > 0 && row.fonte === "demo" &&
    (row.somenteLeitura === undefined || row.somenteLeitura === false) && classificacaoConhecida && aceiteConhecido && !jaRecursar &&
    (isItemAceitoDemonstrativo(row) || pendente) && row.recursoId === null &&
    (row.recursoStatus === null || row.recursoStatus === "sem_recurso" || row.recursoStatus === "recurso_criado") &&
    Number.isFinite(valorGlosa) && valorGlosa > 0 && valorGlosa <= 9999999999.99 &&
    pagamento.disponivel && !pagamento.paga && row.glosaAcatadaSituacao === "sem_comprovacao" &&
    (row.glosaAcatadaManualValor === undefined || row.glosaAcatadaManualValor === "0.00");
}

export function idsRecursaveisDemonstrativo(rows: RecursarItemDemonstrativo[]): number[] {
  // Duplicatas conflitantes nunca podem autorizar a mesma PK por outra linha.
  const bloqueados = new Set(rows.filter(row => !isItemRecursavelDemonstrativo(row)).map(row => row.id));
  return [...new Set(rows.filter(row => isItemRecursavelDemonstrativo(row) && !bloqueados.has(row.id)).map(row => row.id))];
}

export interface RecursarItensMarcadosDemonstrativoInput {
  estabelecimentoId: number;
  convenioId?: number;
  competencias?: string[];
  datasPagto?: string[];
  protocolo?: string;
  recebimentoIds: number[];
  guia?: string;
  item?: string;
  codigoGlosa?: string;
}

export interface RecursarItensMarcadosDemonstrativoOutput {
  success: true;
  aplicados: number;
  ignorados: { foraDoRecorte: number; naoAceitos: number; pagosOuConflito: number; vinculados: number };
}

export function extrairCodigoGlosaNumerico(
  codigoGlosa?: string | null,
  motivoGlosa?: string | null,
): string | null {
  const cod = codigoGlosa?.trim();
  if (cod) return cod;
  const match = motivoGlosa?.trim().match(/^(\d+)/);
  return match ? match[1] : null;
}

/** Agrupa códigos de glosa únicos dos itens selecionados para prévia do aceite automático. */
export function resumirCodigosAceiteAutomatico(
  rows: Array<{
    codigoGlosa?: string | null;
    motivoGlosa?: string | null;
    convenioId?: number | null;
    convenioNome?: string | null;
  }>,
  escopoConvenio: "por_convenio" | "todos_convenios" = "por_convenio",
): { grupos: AceiteAutomaticoCodigoResumo[]; itensSemCodigo: number } {
  const mapa = new Map<string, AceiteAutomaticoCodigoResumo>();
  let itensSemCodigo = 0;

  for (const row of rows) {
    const codigo = extrairCodigoGlosaNumerico(row.codigoGlosa, row.motivoGlosa);
    if (!codigo) {
      itensSemCodigo++;
      continue;
    }
    const convenioId =
      escopoConvenio === "por_convenio" && Number.isFinite(Number(row.convenioId)) && Number(row.convenioId) > 0
        ? Number(row.convenioId)
        : null;
    const chave = `${codigo}::${convenioId ?? "TODOS"}`;
    const existente = mapa.get(chave);
    if (existente) {
      existente.quantidade++;
    } else {
      mapa.set(chave, {
        codigoGlosa: codigo,
        motivoGlosa: normalizarTexto(row.motivoGlosa),
        convenioId,
        convenioNome: escopoConvenio === "por_convenio" ? normalizarTexto(row.convenioNome) : null,
        quantidade: 1,
      });
    }
  }

  return { grupos: [...mapa.values()], itensSemCodigo };
}

/** Filtra um Set de seleção para manter apenas IDs presentes na lista visível. */
export function reconciliarIdsSelecionados(
  selecionados: Set<number>,
  rows: Array<Pick<RecursoGlosaDetailRow, "id">>,
): Set<number> {
  if (selecionados.size === 0) return selecionados;
  const visiveis = new Set(idsRecebimentosVisiveis(rows));
  const proximo = new Set<number>();
  for (const id of selecionados) {
    if (visiveis.has(id)) proximo.add(id);
  }
  return proximo;
}

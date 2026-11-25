import Decimal from "decimal.js";
import type { InsertTabelaPreco } from "../drizzle/schema";
import { normalizarDataExecucao } from "./contratosPrecoAplicavel";

export interface LinhaAtivaTabelaPrecoExistente {
  id: number;
  tipo: string;
  convenioId?: number | string;
  estabelecimentoId?: number | string | null;
  procedimentoFonte?: string | null;
  codigo: string;
  codigoAlternativo?: string | null;
  nome?: string;
  vigenciaInicio: Date | string;
  valor?: string | number | null;
  tipoBeneficiario?: string | null;
  porte?: string | null;
  numeroAuxiliares?: number | string | null;
  valorPorteAnestesico?: string | number | null;
  unidade?: string | null;
  observacao?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface VigenciaDetectadaResumo {
  data: string;
  quantidade: number;
}

export interface DuplicadoMesmaVigencia {
  codigo: string;
  vigencia: string;
  ocorrencias: number;
}

export interface ColisaoAliasDetectada {
  alias: string;
  codigos: string[];
}

export interface ItemDivergenteMesmaVigencia {
  codigo: string;
  codigoAlternativo: string | null;
  nome: string;
  tipo: string;
  vigencia: string;
  valorAtual: string;
  valorNovo: string;
  idAnterior: number;
}

export interface ConflitoRetroativoItem {
  codigo: string;
  nome: string;
  vigenciaPlanilha: string;
  vigenciaMaisRecenteBanco: string;
}

export interface ColisaoAliasBancoItem {
  codigo: string;
  aliasConflitante: string;
  codigoBanco: string;
}

export interface AnaliseStagingTabelaPreco {
  vigenciasDetectadas: VigenciaDetectadaResumo[];
  possuiMultiplasVigencias: boolean;
  codigosComMultiplasVigencias: number;
  duplicadosNaMesmaVigencia: DuplicadoMesmaVigencia[];
  colisoesAliasNoStaging: ColisaoAliasDetectada[];
}

export interface AnaliseDeltaTabelaPreco {
  staging: AnaliseStagingTabelaPreco;
  novos: InsertTabelaPreco[];
  reajustes: InsertTabelaPreco[];
  inalterados: InsertTabelaPreco[];
  divergentesMesmaVigencia: Array<{
    item: InsertTabelaPreco;
    detalhe: ItemDivergenteMesmaVigencia;
  }>;
  conflitosRetroativos: ConflitoRetroativoItem[];
  colisoesAliasBanco: ColisaoAliasBancoItem[];
  misturaFontesBloqueada: boolean;
  itensParaPublicar: InsertTabelaPreco[];
  idsParaDesativar: number[];
}

export interface ResumoDeltaPreview {
  novos: number;
  reajustes: number;
  inalterados: number;
  divergentesMesmaVigencia: number;
  conflitosRetroativos: number;
  colisoesAliasBanco: number;
  misturaFontesBloqueada: boolean;
  amostraDivergentes: ItemDivergenteMesmaVigencia[];
  amostraRetroativos: ConflitoRetroativoItem[];
  amostraColisoesAlias: ColisaoAliasBancoItem[];
}

export function analisarStagingTabelaPreco(
  itens: Array<{
    codigo: string;
    codigoAlternativo?: string | null;
    vigenciaInicio: Date | string;
    tipoBeneficiario?: string | null;
  }>,
  opcoes?: { permitirFontesProcedimentos?: boolean },
): AnaliseStagingTabelaPreco {
  const permitirBenef = Boolean(opcoes?.permitirFontesProcedimentos);
  const contagemVigencias = new Map<string, number>();
  const datasPorCodigo = new Map<string, Set<string>>();
  const contagemChaveData = new Map<string, { codigo: string; vigencia: string; count: number }>();
  const donosDeSimbolo = new Map<string, Set<string>>();

  for (const item of itens) {
    const data = normalizarDataExecucao(item.vigenciaInicio);
    if (!data) continue;
    contagemVigencias.set(data, (contagemVigencias.get(data) ?? 0) + 1);

    const cod = item.codigo.trim();
    const alias = item.codigoAlternativo?.trim() || "";
    const sufixoBenef = permitirBenef ? `::${item.tipoBeneficiario ?? ""}` : "";

    if (cod) {
      const chaveCod = `${cod}${sufixoBenef}`;
      let setDatas = datasPorCodigo.get(chaveCod);
      if (!setDatas) {
        setDatas = new Set<string>();
        datasPorCodigo.set(chaveCod, setDatas);
      }
      setDatas.add(data);
    }

    const simbolos = [...new Set([cod, alias].filter(Boolean))];
    for (const simb of simbolos) {
      const keyData = `${simb}${sufixoBenef}::${data}`;
      const prev = contagemChaveData.get(keyData);
      if (prev) {
        prev.count += 1;
      } else {
        contagemChaveData.set(keyData, { codigo: simb, vigencia: data, count: 1 });
      }

      const keyDono = `${simb}${sufixoBenef}`;
      let donos = donosDeSimbolo.get(keyDono);
      if (!donos) {
        donos = new Set<string>();
        donosDeSimbolo.set(keyDono, donos);
      }
      if (cod) donos.add(cod);
    }
  }

  const vigenciasDetectadas: VigenciaDetectadaResumo[] = [...contagemVigencias.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([data, quantidade]) => ({ data, quantidade }));

  const duplicadosNaMesmaVigencia: DuplicadoMesmaVigencia[] = [...contagemChaveData.values()]
    .filter((entry) => entry.count > 1)
    .map((entry) => ({
      codigo: entry.codigo,
      vigencia: entry.vigencia,
      ocorrencias: entry.count,
    }));

  const colisoesAliasNoStaging: ColisaoAliasDetectada[] = [...donosDeSimbolo.entries()]
    .filter(([, codigos]) => codigos.size > 1)
    .map(([chave, codigos]) => ({
      alias: chave.split("::")[0],
      codigos: [...codigos].sort(),
    }));

  let codigosComMultiplasVigencias = 0;
  for (const setDatas of datasPorCodigo.values()) {
    if (setDatas.size > 1) codigosComMultiplasVigencias += 1;
  }

  return {
    vigenciasDetectadas,
    possuiMultiplasVigencias: vigenciasDetectadas.length > 1,
    codigosComMultiplasVigencias,
    duplicadosNaMesmaVigencia,
    colisoesAliasNoStaging,
  };
}

/** Payload de negócio efetivamente inserido. Defaults gerados (id/timestamps)
 * não entram no no-op, exceto quando fornecidos explicitamente pelo chamador;
 * ativo é controlado pelo writer. Undefined em coluna nullable materializa NULL;
 * ausência de coluna na leitura, por outro lado, nunca confirma igualdade.
 */
export const CAMPOS_PAYLOAD_TABELA_PRECO = [
  "convenioId", "estabelecimentoId", "tipo", "procedimentoFonte", "codigo",
  "codigoAlternativo", "nome", "valor", "vigenciaInicio", "porte",
  "numeroAuxiliares", "tipoBeneficiario", "valorPorteAnestesico", "unidade", "observacao",
] as const;

function timestampPrecoIgual(novo: unknown, anterior: unknown): boolean {
  // TIMESTAMP do schema tem precisão de segundos. Strings SQL sem zona são
  // UTC, como no readback existente de atualização. O delta agrupa por dia,
  // mas não deve ignorar divergência do timestamp efetivamente persistido.
  const segundo = (valor: unknown) => {
    if (!normalizarDataExecucao(valor)) return undefined;
    const iso = String(valor).replace(" ", "T");
    const comZona = /(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}${iso.length === 10 ? "T00:00:00" : ""}Z`;
    const data = valor instanceof Date ? valor : new Date(comZona);
    return Number.isFinite(data.getTime()) ? Math.floor(data.getTime() / 1000) : undefined;
  };
  const esperado = segundo(novo);
  return esperado !== undefined && segundo(anterior) === esperado;
}

export function payloadTabelaPrecoIgual(
  item: InsertTabelaPreco,
  existente: LinhaAtivaTabelaPrecoExistente,
): boolean {
  const negocioIgual = CAMPOS_PAYLOAD_TABELA_PRECO.every(campo => {
    if (!Object.prototype.hasOwnProperty.call(existente, campo)) return false;
    const novo = item[campo] ?? null;
    const anterior = existente[campo];
    if (novo === null || anterior === null || anterior === undefined) {
      return novo === null && anterior === null;
    }
    if (campo === "valor" || campo === "valorPorteAnestesico") {
      const decimalValido = (v: unknown) =>
        (typeof v === "string" && v.trim() !== "") || typeof v === "number" || Decimal.isDecimal(v);
      if (!decimalValido(novo) || !decimalValido(anterior)) return false;
      try {
        const a = new Decimal(anterior as Decimal.Value);
        const b = new Decimal(novo as Decimal.Value);
        return a.isFinite() && b.isFinite() && a.eq(b);
      } catch { return false; }
    }
    if (["convenioId", "estabelecimentoId", "numeroAuxiliares"].includes(campo)) {
      const inteiroValido = (v: unknown) =>
        (typeof v === "number" || (typeof v === "string" && /^-?\d+$/.test(v.trim()))) &&
        Number.isSafeInteger(Number(v));
      return inteiroValido(novo) && inteiroValido(anterior) && Number(novo) === Number(anterior);
    }
    if (campo === "vigenciaInicio") {
      return timestampPrecoIgual(novo, anterior);
    }
    // Texto é literal: vazio não é NULL, nem "00025" é "25". Não ocultar
    // alterações por trim/coerção que o insert não aplica ao payload.
    return novo === anterior;
  });
  return negocioIgual && (["id", "createdAt", "updatedAt"] as const).every(campo => {
    const novo = item[campo];
    if (novo === undefined) return true;
    const anterior = existente[campo];
    if (campo === "id") return Number.isSafeInteger(Number(anterior)) && Number(anterior) === novo;
    return timestampPrecoIgual(novo, anterior);
  });
}

export function analisarDeltaTabelaPreco(
  itens: InsertTabelaPreco[],
  ativosNoBanco: readonly LinhaAtivaTabelaPrecoExistente[],
  opcoes: {
    modoIncremental: boolean;
    atualizarDivergentesMesmaVigencia: boolean;
    permitirFontesProcedimentos?: boolean;
  },
): AnaliseDeltaTabelaPreco {
  const permitirBenef = Boolean(opcoes.permitirFontesProcedimentos);
  const staging = analisarStagingTabelaPreco(itens, {
    permitirFontesProcedimentos: permitirBenef,
  });

  const misturaFontesBloqueada = ativosNoBanco.some(
    (r) =>
      !normalizarDataExecucao(r.vigenciaInicio) ||
      (!permitirBenef && r.tipo === "procedimentos" && r.procedimentoFonte !== "site"),
  );

  // Indexar ativos existentes por código e por alias
  const porSimbolo = new Map<string, LinhaAtivaTabelaPrecoExistente[]>();
  const addIndex = (simbolo: string, row: LinhaAtivaTabelaPrecoExistente) => {
    const key = `${simbolo}${permitirBenef ? `::${row.tipoBeneficiario ?? ""}` : ""}`;
    const lista = porSimbolo.get(key);
    if (lista) lista.push(row);
    else porSimbolo.set(key, [row]);
  };
  for (const row of ativosNoBanco) {
    const cod = String(row.codigo ?? "").trim();
    const alias = row.codigoAlternativo ? String(row.codigoAlternativo).trim() : "";
    if (cod) addIndex(cod, row);
    if (alias && alias !== cod) addIndex(alias, row);
  }

  const novos: InsertTabelaPreco[] = [];
  const reajustes: InsertTabelaPreco[] = [];
  const inalterados: InsertTabelaPreco[] = [];
  const divergentesMesmaVigencia: Array<{
    item: InsertTabelaPreco;
    detalhe: ItemDivergenteMesmaVigencia;
  }> = [];
  const conflitosRetroativos: ConflitoRetroativoItem[] = [];
  const colisoesAliasBanco: ColisaoAliasBancoItem[] = [];
  const idsParaDesativarSet = new Set<number>();

  for (const item of itens) {
    const dataItem = normalizarDataExecucao(item.vigenciaInicio);
    if (!dataItem) continue;
    const cod = item.codigo.trim();
    const alias = item.codigoAlternativo?.trim() || null;
    const sufixoBenef = permitirBenef ? `::${item.tipoBeneficiario ?? ""}` : "";

    const relacionadosMap = new Map<number, LinhaAtivaTabelaPrecoExistente>();
    for (const simb of [cod, alias].filter((s): s is string => Boolean(s))) {
      const lista = porSimbolo.get(`${simb}${sufixoBenef}`) ?? [];
      for (const r of lista) {
        relacionadosMap.set(r.id, r);
      }
    }
    const relacionados = [...relacionadosMap.values()];

    // Verifica colisão de alias contra outro código principal já ativo no banco
    const colisaoOutroCodigo = relacionados.find((r) => String(r.codigo ?? "").trim() !== cod);
    if (colisaoOutroCodigo) {
      colisoesAliasBanco.push({
        codigo: cod,
        aliasConflitante: alias || cod,
        codigoBanco: String(colisaoOutroCodigo.codigo ?? "").trim(),
      });
      continue;
    }

    const mesmosDia = relacionados.filter(
      (r) => normalizarDataExecucao(r.vigenciaInicio) === dataItem,
    );

    // Se já existe registro exatamente igual na mesma vigência e modo incremental está ligado -> inalterado (no-op)
    if (
      opcoes.modoIncremental &&
      mesmosDia.length === 1 &&
      payloadTabelaPrecoIgual(item, mesmosDia[0])
    ) {
      inalterados.push(item);
      continue;
    }

    // Verifica se já existe vigência mais recente ativa para este mesmo código
    let maxVigenciaBanco: string | null = null;
    for (const r of relacionados) {
      const d = normalizarDataExecucao(r.vigenciaInicio);
      if (d && (!maxVigenciaBanco || d > maxVigenciaBanco)) {
        maxVigenciaBanco = d;
      }
    }

    if (maxVigenciaBanco && maxVigenciaBanco > dataItem) {
      conflitosRetroativos.push({
        codigo: cod,
        nome: item.nome,
        vigenciaPlanilha: dataItem,
        vigenciaMaisRecenteBanco: maxVigenciaBanco,
      });
      continue;
    }

    if (mesmosDia.length > 0) {
      const ref = mesmosDia[0];
      divergentesMesmaVigencia.push({
        item,
        detalhe: {
          codigo: cod,
          codigoAlternativo: alias,
          nome: item.nome,
          tipo: item.tipo,
          vigencia: dataItem,
          valorAtual: ref.valor !== null && ref.valor !== undefined ? String(ref.valor) : "—",
          valorNovo: String(item.valor),
          idAnterior: ref.id,
        },
      });
      if (opcoes.atualizarDivergentesMesmaVigencia) {
        for (const r of mesmosDia) {
          idsParaDesativarSet.add(r.id);
        }
      }
      continue;
    }

    if (relacionados.length > 0) {
      reajustes.push(item);
    } else {
      novos.push(item);
    }
  }

  const itensParaPublicar: InsertTabelaPreco[] = [
    ...novos,
    ...reajustes,
    ...(opcoes.atualizarDivergentesMesmaVigencia
      ? divergentesMesmaVigencia.map((d) => d.item)
      : []),
  ];

  return {
    staging,
    novos,
    reajustes,
    inalterados,
    divergentesMesmaVigencia,
    conflitosRetroativos,
    colisoesAliasBanco,
    misturaFontesBloqueada,
    itensParaPublicar,
    idsParaDesativar: [...idsParaDesativarSet],
  };
}

export function resumirDeltaParaPreview(analise: AnaliseDeltaTabelaPreco): ResumoDeltaPreview {
  return {
    novos: analise.novos.length,
    reajustes: analise.reajustes.length,
    inalterados: analise.inalterados.length,
    divergentesMesmaVigencia: analise.divergentesMesmaVigencia.length,
    conflitosRetroativos: analise.conflitosRetroativos.length,
    colisoesAliasBanco: analise.colisoesAliasBanco.length,
    misturaFontesBloqueada: analise.misturaFontesBloqueada,
    amostraDivergentes: analise.divergentesMesmaVigencia.slice(0, 15).map((d) => d.detalhe),
    amostraRetroativos: analise.conflitosRetroativos.slice(0, 15),
    amostraColisoesAlias: analise.colisoesAliasBanco.slice(0, 15),
  };
}

import type {
  FiltrosLotesAmbulatoriaisLimpeza,
  IdentidadeLoteAmbulatorialLimpeza,
} from "@shared/fabricaLimpezaAmbulatorial";

export function filtrosLimpezaAmbulatorial(filtros: {
  hospitalFiltro: string;
  convenioFiltro: string;
  competenciaFiltro: string;
  tipoAtendimentoFiltro: string;
}): FiltrosLotesAmbulatoriaisLimpeza | null {
  const id = (value: string) => (value === "todos" ? undefined : Number(value));
  const hospitalEstabelecimentoId = id(filtros.hospitalFiltro);
  const convenioId = id(filtros.convenioFiltro);
  if (
    [hospitalEstabelecimentoId, convenioId].some(
      value =>
        value !== undefined && (!Number.isSafeInteger(value) || value <= 0)
    )
  )
    return null;
  const competencia = ["", "todas", "todos"].includes(filtros.competenciaFiltro)
    ? undefined
    : filtros.competenciaFiltro.replace("-", "/");
  if (
    competencia !== undefined &&
    !/^\d{4}\/(0[1-9]|1[0-2])$/.test(competencia)
  )
    return null;
  const tipoAtendimento = filtros.tipoAtendimentoFiltro;
  if (
    tipoAtendimento !== "todos" &&
    tipoAtendimento !== "ambulatorio_sadt" &&
    tipoAtendimento !== "pronto_socorro"
  )
    return null;
  return {
    hospitalEstabelecimentoId,
    convenioId,
    competencia,
    tipoAtendimento,
  };
}

// Nunca transportar campos da listagem (ou contaIds) para uma mutação.
export function identidadeLimpezaAmbulatorial(
  lote: IdentidadeLoteAmbulatorialLimpeza
): IdentidadeLoteAmbulatorialLimpeza {
  return {
    hospitalEstabelecimentoId: lote.hospitalEstabelecimentoId,
    convenioId: lote.convenioId,
    numeroLote: lote.numeroLote,
    competencia: lote.competencia,
    tipoAtendimento: lote.tipoAtendimento,
    arquivoXmlFinalId: lote.arquivoXmlFinalId,
  };
}
export function chaveIdentidadeLimpeza(
  lote: IdentidadeLoteAmbulatorialLimpeza
): string {
  return JSON.stringify(identidadeLimpezaAmbulatorial(lote));
}
export function identidadeDentroFiltros(
  lote: IdentidadeLoteAmbulatorialLimpeza,
  filtros: FiltrosLotesAmbulatoriaisLimpeza
): boolean {
  return (
    (filtros.hospitalEstabelecimentoId === undefined ||
      filtros.hospitalEstabelecimentoId === lote.hospitalEstabelecimentoId) &&
    (filtros.convenioId === undefined ||
      filtros.convenioId === lote.convenioId) &&
    (filtros.competencia === undefined ||
      filtros.competencia === lote.competencia) &&
    (filtros.tipoAtendimento === undefined ||
      filtros.tipoAtendimento === "todos" ||
      filtros.tipoAtendimento === lote.tipoAtendimento)
  );
}
export function hashRevisaoLimpezaValido(hash: unknown): hash is string {
  return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash);
}
export function protocoloManualLimpezaValido(protocolo: string): boolean {
  const value = protocolo.trim();
  return (
    value.length >= 3 &&
    value.length <= 120 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}
export function codigoErroLimpeza(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const data = "data" in error ? error.data : undefined;
  if (!data || typeof data !== "object" || !("code" in data)) return undefined;
  return typeof data.code === "string" ? data.code : undefined;
}
// Mensagens de exceção podem conter SQL, URLs, IDs clínicos ou caminhos internos.
// Nunca exibir error.message nem a mensagem da mutação: somente textos locais.
export function erroSeguroLimpeza(
  error: unknown,
  operacao: "listagem" | "revisao" | "mutacao"
): string {
  const code = codigoErroLimpeza(error);
  if (code === "CONFLICT")
    return "O lote foi alterado após a revisão. Atualize os lotes e revise novamente antes de confirmar.";
  if (code === "FORBIDDEN" || code === "UNAUTHORIZED")
    return "Acesso indisponível para este lote. Atualize os dados e confira suas permissões.";
  if (code === "BAD_REQUEST" && operacao === "listagem")
    return "Não foi possível listar este recorte. Refine hospital, convênio, competência ou tipo e atualize os lotes (limite de 100 grupos).";
  return operacao === "listagem"
    ? "Não foi possível carregar os lotes. Os totais estão indisponíveis; tente atualizar."
    : operacao === "revisao"
      ? "Não foi possível obter uma revisão válida deste lote. Atualize os lotes e revise novamente."
      : "Não foi possível confirmar a operação. Atualize os lotes e revise novamente; não repita sem conferir o resultado.";
}

export function moedaLoteLimpeza(valor: string): string {
  // Preserva o decimal autoritativo, sem converter valores monetários em float.
  if (!/^\d+\.\d{2}$/.test(valor)) return "Valor indisponível";
  const [inteiro, centavos] = valor.split(".");
  return `R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${centavos}`;
}

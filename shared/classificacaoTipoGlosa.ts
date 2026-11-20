import { GLOSAS_TISS } from "./glossaryGlosas";

/**
 * Classificação operacional por Tipo/Natureza de Glosa para a Esteira Única de Recurso de Glosa.
 *
 * Separa automaticamente os itens glosados em 4 filas operacionais claras:
 * 1. `via_expressa_tabela`     -> Preço / Tabela Própria / Brasíndice / Simpro / Porte / Prazo TISS (100% faturamento, sem prontuário)
 * 2. `auditoria_prontuario`    -> Auditoria Clínica / Enfermagem / Prontuário / Laudo / Justificativa Médica
 * 3. `elegibilidade_cadastro`  -> Elegibilidade / Senha / Autorização / Guia / Cadastro Administrativo
 * 4. `ajuste_contratual_aceite`-> Cobrado acima da tabela acordada e pago exatamente o valor contratual (sugestão de Aceite)
 */
export type NaturezaOperacionalGlosa =
  | "via_expressa_tabela"
  | "auditoria_prontuario"
  | "elegibilidade_cadastro"
  | "ajuste_contratual_aceite";

export interface ClassificacaoOperacionalGlosa {
  naturezaGlosa: NaturezaOperacionalGlosa;
  naturezaLabel: string;
  naturezaCurta: string;
  setorResponsavel: "faturamento_recurso" | "auditoria_clinica" | "recepcao_autorizacao" | "aceite_ajuste_erp";
  exigeProntuario: boolean;
  documentosSugeridos: string[];
  orientacaoOperacional: string;
}

export const METADADOS_NATUREZA_GLOSA: Record<
  NaturezaOperacionalGlosa,
  {
    label: string;
    curta: string;
    setorResponsavel: ClassificacaoOperacionalGlosa["setorResponsavel"];
    badgeClassName: string;
    descricao: string;
  }
> = {
  via_expressa_tabela: {
    label: "Via Expressa · Tabela / Preço / Prazo",
    curta: "Tabela / Preço",
    setorResponsavel: "faturamento_recurso",
    badgeClassName:
      "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
    descricao:
      "Divergência de valor frente à Tabela Própria, Brasíndice/Simpro, porte ou prazo TISS. Recursável direto em lote sem abrir prontuário.",
  },
  auditoria_prontuario: {
    label: "Fila Técnica · Prontuário / Auditoria",
    curta: "Técnica / Prontuário",
    setorResponsavel: "auditoria_clinica",
    badgeClassName:
      "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
    descricao:
      "Exige evidência assistencial (evolução médica, checagem de enfermagem, folha de sala, laudo ou justificativa clínica).",
  },
  elegibilidade_cadastro: {
    label: "Administrativa · Senha / Guia / Cadastro",
    curta: "Senha / Guia",
    setorResponsavel: "recepcao_autorizacao",
    badgeClassName:
      "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200",
    descricao:
      "Glosa cadastral, carteira, elegibilidade, validade de senha/autorização ou preenchimento de guia TISS.",
  },
  ajuste_contratual_aceite: {
    label: "Ajuste Contratual · Sugestão de Aceite",
    curta: "Ajuste Legítimo",
    setorResponsavel: "aceite_ajuste_erp",
    badgeClassName:
      "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
    descricao:
      "O valor pago corresponde integralmente à tabela/contrato vigente (cobrança a maior na origem). Recomendado aceite e ajuste no ERP.",
  },
};

function normalizarTextoSemAcento(texto: unknown): string {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function extrairCodigoNumerico(codigoGlosa: unknown, motivoGlosa: unknown): string {
  const codDireto = String(codigoGlosa ?? "").replace(/\D/g, "");
  if (codDireto) return codDireto;
  const matchMotivo = String(motivoGlosa ?? "").trim().match(/^(\d{4})\b/);
  return matchMotivo ? matchMotivo[1] : "";
}

const CODIGOS_PRECO_TABELA_PRAZO = new Set([
  // Procedimentos - valor / porte / auxiliar / filme / horário especial
  "1705",
  "1706",
  "1712",
  "1713",
  "1714",
  "1715",
  "1716",
  "1720",
  "1721",
  "1722",
  "1723",
  // Diárias e taxas - valor
  "1805",
  "1806",
  "1814",
  "1815",
  // Materiais - valor / tabela Simpro
  "1905",
  "1906",
  "1914",
  "1915",
  // Medicamentos - valor / Brasíndice / PF / PMC
  "2005",
  "2006",
  "2014",
  "2015",
  // Gases e pacotes - valor
  "2105",
  "2106",
  "2405",
  // Prazo de envio / apresentação
  "3001",
  "3002",
  "5001",
]);

const REGEX_PRECO_OU_PRAZO =
  /\b(?:valor\s+(?:cobrado|informado|divergente|acima|superior|maior|menor|unitario|diferente)|diferenca\s+de\s+(?:valor|preco|tabela|taxa|porte)|tabela\s+(?:acordada|contratada|vigente|propria|tge)|brasindice|simpro|tnumm|cmbhpm|cbhpm|porte\s+anestesico|fator\s+de\s+fracionamento|preco\s+de\s+fabrica|deflator|acrescimo\s+de\s+(?:urgencia|horario)|fora\s+(?:do|de)\s+prazo|intempestiv|prazo\s+de\s+(?:envio|apresentacao|faturamento))\b/;

const REGEX_PRONTUARIO_TECNICO =
  /\b(?:prontuario|checagem|sem\s+evolucao|evolucao\s+(?:medica|de\s+enfermagem)|prescricao|folha\s+de\s+sala|descricao\s+cirurgica|boletim\s+anestesico|laudo|justificativa\s+(?:tecnica|clinica|medica)|auditoria\s+(?:medica|de\s+enfermagem|externa|in\s+loco)|pertinencia|protocolo\s+clinico|opme|antimicrobiano|antibiotico|parecer|comprovacao\s+de\s+uso|selo|rastreabilidade|nota\s+fiscal\s+de\s+entrada)\b/;

const REGEX_ELEGIBILIDADE_CADASTRO =
  /\b(?:carteira|carteirinha|elegibilidade|beneficiario\s+(?:inativo|excluido|cancelado|desligado)|carencia|senha\s+(?:invalida|vencida|ausente|nao\s+informada)|falta\s+de\s+(?:senha|autorizacao|assinatura)|sem\s+(?:senha|autorizacao)|guia\s+(?:rasurada|incompleta|sem\s+assinatura|invalida)|cns|crm|cbo|conselho\s+profissional|cadastro\s+do\s+prestador|cobrado\s+em\s+duplicidade|duplicidade\s+de\s+cobranca)\b/;

export function classificarTipoOperacionalGlosa(params: {
  codigoGlosa?: unknown;
  motivoGlosa?: unknown;
  tipoItem?: unknown;
  classificacaoContrato?: string | null;
}): ClassificacaoOperacionalGlosa {
  const codigo = extrairCodigoNumerico(params.codigoGlosa, params.motivoGlosa);
  const infoDicionario = codigo ? GLOSAS_TISS[codigo] : undefined;
  const textoCombinado = normalizarTextoSemAcento(
    `${params.motivoGlosa ?? ""} ${infoDicionario?.descricao ?? ""} ${infoDicionario?.grupo ?? ""}`,
  );
  const docsBase = infoDicionario?.documentosSugeridos ? [...infoDicionario.documentosSugeridos] : [];

  // 1) Se o contrato comprova que o hospital cobrou acima e o convênio pagou exatamente a tabela -> Ajuste Legítimo
  if (params.classificacaoContrato === "glosa_contratual_legitima") {
    const meta = METADADOS_NATUREZA_GLOSA.ajuste_contratual_aceite;
    return {
      naturezaGlosa: "ajuste_contratual_aceite",
      naturezaLabel: meta.label,
      naturezaCurta: meta.curta,
      setorResponsavel: meta.setorResponsavel,
      exigeProntuario: false,
      documentosSugeridos: [],
      orientacaoOperacional:
        "Valor pago confere 100% com a tabela vigente. Recomendado aceitar a glosa e alinhar o preço no ERP.",
    };
  }

  // 2) Se há menção explícita a falta de documento clínico/prontuário -> Fila Técnica de Prontuário
  // (mesmo que o preço do item esteja cadastrado na tabela, o convênio negou por falta de comprovação assistencial)
  if (REGEX_PRONTUARIO_TECNICO.test(textoCombinado)) {
    const docs = docsBase.length
      ? docsBase
      : inferirDocumentosProntuario(textoCombinado, normalizarTextoSemAcento(params.tipoItem));
    const meta = METADADOS_NATUREZA_GLOSA.auditoria_prontuario;
    return {
      naturezaGlosa: "auditoria_prontuario",
      naturezaLabel: meta.label,
      naturezaCurta: meta.curta,
      setorResponsavel: meta.setorResponsavel,
      exigeProntuario: true,
      documentosSugeridos: docs,
      orientacaoOperacional: `Anexar evidência clínica (${docs.slice(0, 2).join(", ")}) antes de fechar o lote.`,
    };
  }

  // 3) Se há menção explícita ou faixa ANS de Elegibilidade / Autorização / Guia (1000-1699, 2500-2999 exceto preço/prazo)
  const numCod = codigo ? Number(codigo) : NaN;
  const ehFaixaElegibilidadeOuGuia =
    Number.isFinite(numCod) &&
    ((numCod >= 1001 && numCod <= 1699) || (numCod >= 2501 && numCod <= 2999));

  if (REGEX_ELEGIBILIDADE_CADASTRO.test(textoCombinado) || ehFaixaElegibilidadeOuGuia) {
    const docs = docsBase.length
      ? docsBase
      : ["Guia TISS assinada / Protocolo de autorização", "Comprovante de elegibilidade na data"];
    const meta = METADADOS_NATUREZA_GLOSA.elegibilidade_cadastro;
    return {
      naturezaGlosa: "elegibilidade_cadastro",
      naturezaLabel: meta.label,
      naturezaCurta: meta.curta,
      setorResponsavel: meta.setorResponsavel,
      exigeProntuario: false,
      documentosSugeridos: docs,
      orientacaoOperacional:
        "Validar senha/carteirinha/guia e anexar comprovante de autorização ou elegibilidade.",
    };
  }

  // 4) Se o contrato provou glosa indevida de valor OU código/texto é de preço/tabela/Brasíndice/Simpro/prazo -> Via Expressa!
  if (
    params.classificacaoContrato === "glosa_indevida" ||
    CODIGOS_PRECO_TABELA_PRAZO.has(codigo) ||
    REGEX_PRECO_OU_PRAZO.test(textoCombinado)
  ) {
    const meta = METADADOS_NATUREZA_GLOSA.via_expressa_tabela;
    return {
      naturezaGlosa: "via_expressa_tabela",
      naturezaLabel: meta.label,
      naturezaCurta: meta.curta,
      setorResponsavel: meta.setorResponsavel,
      exigeProntuario: false,
      documentosSugeridos: docsBase.length
        ? docsBase
        : ["Memória de cálculo da tabela vigente / Brasíndice / Simpro"],
      orientacaoOperacional:
        "Via expressa: aplicar fundamentação automática de tabela/contrato e incluir direto no lote XML/Excel.",
    };
  }

  // 5) Faixas 1700–2499 restantes (procedimentos, diárias, materiais, medicamentos sem menção a preço) -> Prontuário / Auditoria Técnica
  if (Number.isFinite(numCod) && numCod >= 1700 && numCod <= 2499) {
    const docs = docsBase.length
      ? docsBase
      : inferirDocumentosProntuario(textoCombinado, normalizarTextoSemAcento(params.tipoItem));
    const meta = METADADOS_NATUREZA_GLOSA.auditoria_prontuario;
    return {
      naturezaGlosa: "auditoria_prontuario",
      naturezaLabel: meta.label,
      naturezaCurta: meta.curta,
      setorResponsavel: meta.setorResponsavel,
      exigeProntuario: true,
      documentosSugeridos: docs,
      orientacaoOperacional: `Revisão técnica assistencial (${docs.slice(0, 2).join(", ")}).`,
    };
  }

  // Fallback inteligente: se tiver glosa financeira sem motivo detalhado, encaminha para análise técnica ou via expressa se houver preço
  const meta = METADADOS_NATUREZA_GLOSA.auditoria_prontuario;
  return {
    naturezaGlosa: "auditoria_prontuario",
    naturezaLabel: meta.label,
    naturezaCurta: meta.curta,
    setorResponsavel: meta.setorResponsavel,
    exigeProntuario: true,
    documentosSugeridos: docsBase.length
      ? docsBase
      : inferirDocumentosProntuario(textoCombinado, normalizarTextoSemAcento(params.tipoItem)),
    orientacaoOperacional: "Conferir espelho da conta e motivo detalhado da operadora.",
  };
}

function inferirDocumentosProntuario(textoNorm: string, tipoItemNorm: string): string[] {
  if (textoNorm.includes("opme") || textoNorm.includes("selo") || textoNorm.includes("nota fiscal")) {
    return [
      "Etiqueta de rastreabilidade ANVISA / Folha de consumo de OPME",
      "Descrição cirúrgica e Nota Fiscal",
    ];
  }
  if (
    tipoItemNorm.includes("med") ||
    tipoItemNorm.includes("mat") ||
    textoNorm.includes("checagem") ||
    textoNorm.includes("prescricao")
  ) {
    return [
      "Prescrição médica assinada com checagem de enfermagem",
      "Folha de gasto de sala / evolução de enfermagem",
    ];
  }
  if (textoNorm.includes("laudo") || textoNorm.includes("exame") || textoNorm.includes("sadt")) {
    return ["Pedido médico do exame", "Laudo assinado de realização do exame"];
  }
  if (textoNorm.includes("diaria") || textoNorm.includes("uti")) {
    return ["Evolução médica diária", "Boletim de admissão/alta do setor"];
  }
  return ["Evolução médica / Descrição do procedimento em prontuário", "Espelho da guia TISS"];
}

export function resumirPorNaturezaGlosa<
  T extends {
    naturezaGlosa?: NaturezaOperacionalGlosa;
    valorGlosa?: number | string | null;
    glosaAceita?: boolean | number | null;
  },
>(
  itens: readonly T[],
): Record<NaturezaOperacionalGlosa, { quantidade: number; valorGlosa: number }> {
  const resumo: Record<NaturezaOperacionalGlosa, { quantidade: number; valorGlosa: number }> = {
    via_expressa_tabela: { quantidade: 0, valorGlosa: 0 },
    auditoria_prontuario: { quantidade: 0, valorGlosa: 0 },
    elegibilidade_cadastro: { quantidade: 0, valorGlosa: 0 },
    ajuste_contratual_aceite: { quantidade: 0, valorGlosa: 0 },
  };
  for (const item of itens) {
    const nat = item.naturezaGlosa ?? "auditoria_prontuario";
    const bucket = resumo[nat] ?? resumo.auditoria_prontuario;
    bucket.quantidade += 1;
    const aceita = item.glosaAceita === true || Number(item.glosaAceita) === 1;
    if (!aceita) {
      bucket.valorGlosa = Math.round((bucket.valorGlosa + (Number(item.valorGlosa) || 0)) * 100) / 100;
    }
  }
  return resumo;
}

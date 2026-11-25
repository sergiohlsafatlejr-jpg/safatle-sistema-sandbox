export type ModeloImportadorTabela =
  | "unimed"
  | "ipasgo"
  | "vivacom"
  | "padrao_safatle";

export type TipoTabelaPrecoModelo = "diarias" | "mat_med" | "taxas" | "procedimentos";

export type LayoutPlanilhaTabelaPreco =
  | "ipasgo_servicos_hospitalares"
  | "ipasgo_procedimentos_tge"
  | "ipasgo_mat_med"
  | "vivacom_diarias_taxas"
  | "vivacom_procedimentos"
  | "vivacom_mat_med"
  | "generico";

export type ModoVigenciaImportacao =
  | "unica"
  | "multiplas_planilha"
  | "unificar_padrao";

export type ModoAtualizacaoImportacao = "padrao" | "incremental";

export interface DefinicaoModeloImportadorTabela {
  id: ModeloImportadorTabela;
  nome: string;
  nomeCurto: string;
  descricao: string;
  formatosAceitos: string;
  layoutsPermitidos: LayoutPlanilhaTabelaPreco[];
  usaLoteUnimedProcedimentos: boolean;
  suportaMultiplasVigenciasPorPadrao: boolean;
  modoAtualizacaoPadrao: ModoAtualizacaoImportacao;
  separarDiariasETaxasPadrao: boolean;
  exibeOpcoesIpasgo: boolean;
  instrucoesPorTipo: Record<TipoTabelaPrecoModelo, string>;
}

export const MODELOS_IMPORTADOR_TABELA: Record<
  ModeloImportadorTabela,
  DefinicaoModeloImportadorTabela
> = {
  unimed: {
    id: "unimed",
    nome: "Modelo Unimed",
    nomeCurto: "Unimed",
    descricao:
      "Lote oficial de 4 arquivos para Procedimentos (Portes, Anestésico, Dados Completo e Site) e planilhas padrão para Diárias, Taxas e Mat/Med.",
    formatosAceitos: ".xlsx, .xls, .csv ou .dbf",
    layoutsPermitidos: ["generico"],
    usaLoteUnimedProcedimentos: true,
    suportaMultiplasVigenciasPorPadrao: false,
    modoAtualizacaoPadrao: "padrao",
    separarDiariasETaxasPadrao: false,
    exibeOpcoesIpasgo: false,
    instrucoesPorTipo: {
      diarias: "Envie a planilha de Diárias acordadas com a Unimed (.xlsx, .xls, .csv ou .dbf).",
      taxas: "Envie a planilha de Taxas acordadas com a Unimed (.xlsx, .xls, .csv ou .dbf).",
      procedimentos:
        "Para Procedimentos Unimed, utilize o Lote de 4 arquivos (Preço de Portes, Porte Anestésico, Dados Completo e Site) ou alterne para planilha única.",
      mat_med:
        "Envie a tabela própria de Mat/Med ou configure o convênio para usar a Base Global (Brasíndice/Simpro).",
    },
  },
  ipasgo: {
    id: "ipasgo",
    nome: "Modelo IPASGO Saúde",
    nomeCurto: "IPASGO",
    descricao:
      "Layouts oficiais IPASGO (.xlsx com Categorias A/B/C/D, TGE Internação/Ambulatorial e Mat/Med/OPME) com múltiplas vigências e atualização incremental mensal.",
    formatosAceitos: ".xlsx, .xls ou .csv",
    layoutsPermitidos: [
      "ipasgo_servicos_hospitalares",
      "ipasgo_procedimentos_tge",
      "ipasgo_mat_med",
      "generico",
    ],
    usaLoteUnimedProcedimentos: false,
    suportaMultiplasVigenciasPorPadrao: true,
    modoAtualizacaoPadrao: "incremental",
    separarDiariasETaxasPadrao: true,
    exibeOpcoesIpasgo: true,
    instrucoesPorTipo: {
      diarias:
        "Serviços Hospitalares IPASGO (.xlsx): confirme a Categoria do Hospital (A/B/C/D). Itens inalterados do mês anterior são ignorados automaticamente e reajustes preservam o histórico.",
      taxas:
        "Serviços Hospitalares IPASGO (.xlsx): confirme a Categoria do Hospital (A/B/C/D). Separa Diárias e Taxas automaticamente e aplica apenas o delta mensal.",
      procedimentos:
        "TGE IPASGO (.xlsx): confirme a Modalidade (Internação ou Ambulatorial). Atualiza somente os códigos novos ou reajustados preservando vigências anteriores.",
      mat_med:
        "Mat/Med/OPME IPASGO (.xlsx): atualização mensal incremental — mantém itens idênticos intactos e publica apenas inclusões e reajustes de vigência.",
    },
  },
  vivacom: {
    id: "vivacom",
    nome: "Modelo Vivacom",
    nomeCurto: "Vivacom",
    descricao:
      "Layouts oficiais Vivacom (.xls) com separação automática de Diárias × Taxas, suporte a múltiplas vigências por item e atualização incremental.",
    formatosAceitos: ".xls, .xlsx ou .csv",
    layoutsPermitidos: [
      "vivacom_diarias_taxas",
      "vivacom_procedimentos",
      "vivacom_mat_med",
      "generico",
    ],
    usaLoteUnimedProcedimentos: false,
    suportaMultiplasVigenciasPorPadrao: true,
    modoAtualizacaoPadrao: "incremental",
    separarDiariasETaxasPadrao: true,
    exibeOpcoesIpasgo: false,
    instrucoesPorTipo: {
      diarias:
        "Diárias e Taxas Vivacom (.xls): reconhece datas individuais por item e separa automaticamente Diárias e Taxas na mesma importação.",
      taxas:
        "Diárias e Taxas Vivacom (.xls): reconhece datas individuais por item e separa automaticamente Diárias e Taxas na mesma importação.",
      procedimentos:
        "Honorários e Procedimentos TUSS Vivacom (.xls): lê valor unitário, anestesia, auxiliares e vigência do cabeçalho ou da coluna de data.",
      mat_med:
        "Materiais e Medicamentos Vivacom (.xls): importa código, descrição, apresentação, fabricante e valor unitário.",
    },
  },
  padrao_safatle: {
    id: "padrao_safatle",
    nome: "Modelo Padrão Safatle",
    nomeCurto: "Padrão Safatle",
    descricao:
      "Planilha padronizada (Código, Código Alternativo, Descrição, Valor, Unidade e Vigência) para qualquer outro convênio com tabela própria.",
    formatosAceitos: ".xlsx, .xls, .csv ou .dbf",
    layoutsPermitidos: ["generico"],
    usaLoteUnimedProcedimentos: false,
    suportaMultiplasVigenciasPorPadrao: false,
    modoAtualizacaoPadrao: "incremental",
    separarDiariasETaxasPadrao: false,
    exibeOpcoesIpasgo: false,
    instrucoesPorTipo: {
      diarias:
        "Use a planilha padrão com colunas codigo, descricao, valor e vigencia_inicio (ou baixe o modelo pronto).",
      taxas:
        "Use a planilha padrão com colunas codigo, descricao, valor e vigencia_inicio (ou baixe o modelo pronto).",
      procedimentos:
        "Use a planilha padrão com colunas codigo, descricao, valor, porte, numero_auxiliares e vigencia_inicio.",
      mat_med:
        "Use a planilha padrão com colunas codigo, codigo_alternativo, descricao, unidade, valor e vigencia_inicio.",
    },
  },
};

export const LISTA_MODELOS_IMPORTADOR: DefinicaoModeloImportadorTabela[] = [
  MODELOS_IMPORTADOR_TABELA.unimed,
  MODELOS_IMPORTADOR_TABELA.ipasgo,
  MODELOS_IMPORTADOR_TABELA.vivacom,
  MODELOS_IMPORTADOR_TABELA.padrao_safatle,
];

export function obterDefinicaoModeloImportador(
  modelo: ModeloImportadorTabela | undefined | null,
): DefinicaoModeloImportadorTabela {
  if (modelo && MODELOS_IMPORTADOR_TABELA[modelo]) {
    return MODELOS_IMPORTADOR_TABELA[modelo];
  }
  return MODELOS_IMPORTADOR_TABELA.padrao_safatle;
}

export function sugerirModeloImportadorPorConvenio(
  convenio: { nome?: string | null; registroAns?: string | null } | null | undefined,
): ModeloImportadorTabela {
  if (!convenio) return "padrao_safatle";
  const nome = String(convenio.nome ?? "");
  const ans = String(convenio.registroAns ?? "").trim();
  if (/unimed/i.test(nome) || ans === "382876") return "unimed";
  if (/ipasgo/i.test(nome)) return "ipasgo";
  if (/vivacom/i.test(nome)) return "vivacom";
  return "padrao_safatle";
}

export function sugerirModeloPorLayoutDetectado(
  layout: LayoutPlanilhaTabelaPreco,
): ModeloImportadorTabela {
  if (layout.startsWith("ipasgo_")) return "ipasgo";
  if (layout.startsWith("vivacom_")) return "vivacom";
  return "padrao_safatle";
}

export function validarCompatibilidadeModeloLayout(
  modelo: ModeloImportadorTabela | undefined | null,
  layout: LayoutPlanilhaTabelaPreco,
): { ok: true } | { ok: false; motivo: string; modeloSugerido: ModeloImportadorTabela } {
  if (!modelo) return { ok: true };
  const def = MODELOS_IMPORTADOR_TABELA[modelo];
  if (!def) return { ok: true };
  if (def.layoutsPermitidos.includes(layout)) {
    return { ok: true };
  }
  const sugerido = sugerirModeloPorLayoutDetectado(layout);
  const nomeSugerido = MODELOS_IMPORTADOR_TABELA[sugerido].nome;
  return {
    ok: false,
    modeloSugerido: sugerido,
    motivo: `O arquivo enviado pertence ao ${nomeSugerido}, mas o modelo selecionado é ${def.nome}. Troque o Modelo de Importador para "${nomeSugerido}" ou selecione o arquivo correto deste convênio.`,
  };
}

export function gerarLinhasPlanilhaModeloPadrao(
  tipo: TipoTabelaPrecoModelo,
): Array<Record<string, string | number>> {
  const hoje = new Date().toISOString().slice(0, 10);
  if (tipo === "procedimentos") {
    return [
      {
        codigo: "31001017",
        codigo_alternativo: "",
        descricao: "EXEMPLO PROCEDIMENTO CIRURGICO",
        valor: 1250.0,
        porte: "5B",
        numero_auxiliares: 1,
        valor_porte_anestesico: 420.0,
        vigencia_inicio: hoje,
        observacao: "Substitua esta linha pelos itens reais",
      },
    ];
  }
  if (tipo === "mat_med") {
    return [
      {
        codigo: "90001234",
        codigo_alternativo: "",
        descricao: "EXEMPLO MEDICAMENTO / MATERIAL",
        unidade: "AMP",
        valor: 18.5,
        vigencia_inicio: hoje,
        observacao: "Substitua esta linha pelos itens reais",
      },
    ];
  }
  if (tipo === "taxas") {
    return [
      {
        codigo: "60023104",
        codigo_alternativo: "",
        descricao: "TAXA DE SALA CIRURGICA PORTE 1",
        unidade: "TX",
        valor: 210.0,
        vigencia_inicio: hoje,
        observacao: "Substitua esta linha pelos itens reais",
      },
    ];
  }
  return [
    {
      codigo: "60000554",
      codigo_alternativo: "",
      descricao: "DIARIA DE APARTAMENTO SIMPLES",
      unidade: "DIA",
      valor: 443.72,
      vigencia_inicio: hoje,
      observacao: "Substitua esta linha pelos itens reais",
    },
  ];
}

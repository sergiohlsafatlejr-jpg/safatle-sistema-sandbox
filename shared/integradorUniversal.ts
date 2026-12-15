import { z } from "zod";

export const UNIVERSAL_CONEXAO_MARKER = "universal-conexao-v1";
export const UNIVERSAL_QUERY_MARKER = "universal-query-v1";
export const UNIVERSAL_BI_TABLE_PREFIX = "integ_bi_";

export const universalTiposBanco = [
  "postgresql",
  "oracle",
  "sqlserver",
  "mysql",
] as const;
export type UniversalTipoBanco = (typeof universalTiposBanco)[number];

export const universalEscoposConexao = [
  "estabelecimento",
  "compartilhada",
] as const;
export type UniversalEscopoConexao = (typeof universalEscoposConexao)[number];

export const universalPerfisTls = [
  "sistema",
  "ca_privada",
  "rede_privada",
] as const;
export type UniversalPerfilTls = (typeof universalPerfisTls)[number];

export const universalTiposUsoQuery = [
  "busca_conta_direto",
  "atendimentos_sem_faturar",
  "dataset_bi",
  "faturamento",
] as const;
export type UniversalTipoUsoQuery = (typeof universalTiposUsoQuery)[number];

export const universalFrequencias = [
  "manual",
  "15min",
  "30min",
  "1hora",
  "6horas",
  "12horas",
  "diario",
] as const;
export type UniversalFrequencia = (typeof universalFrequencias)[number];

export const universalModosCarga = ["incremental", "snapshot"] as const;
export type UniversalModoCarga = (typeof universalModosCarga)[number];

export const universalIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(
    /^[a-z][a-z0-9_]*$/,
    "Use apenas letras minúsculas, números e underscore, começando por letra."
  );

const hostRegex =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f:]+)$/i;

export const universalConexaoInputSchema = z
  .object({
    id: z.number().int().positive().optional(),
    estabelecimentoId: z.number().int().positive(),
    escopo: z.enum(universalEscoposConexao).default("estabelecimento"),
    nome: z.string().trim().min(2).max(120),
    descricao: z.string().trim().max(400).optional().default(""),
    tipo: z.enum(universalTiposBanco),
    host: z
      .string()
      .trim()
      .min(1)
      .max(253)
      .regex(hostRegex, "Informe um hostname DNS ou endereço IP válido."),
    porta: z.number().int().min(1).max(65535),
    banco: z.string().trim().min(1).max(128),
    usuario: z.string().trim().min(1).max(128),
    senha: z.string().max(256).optional().default(""),
    perfilTls: z.enum(universalPerfisTls).default("rede_privada"),
    caCertPem: z.string().max(16384).optional().default(""),
    ativo: z.boolean().optional().default(true),
  })
  .strict();

export type UniversalConexaoInput = z.infer<typeof universalConexaoInputSchema>;

export type UniversalConexaoPublica = {
  id: number;
  nome: string;
  descricao: string;
  tipo: UniversalTipoBanco;
  escopo: UniversalEscopoConexao;
  estabelecimentoId: number | null;
  host: string;
  porta: number;
  banco: string;
  usuario: string;
  perfilTls: UniversalPerfilTls;
  possuiSenha: boolean;
  possuiCaCert: boolean;
  ativo: boolean;
  statusConexao: "ok" | "erro" | "nao_testado";
  ultimoTesteConexao: string | null;
  erroConexao: string | null;
  criadoEm: string | null;
  atualizadoEm: string | null;
};

export const universalQueryInputSchema = z
  .object({
    id: z.number().int().positive().optional(),
    estabelecimentoId: z.number().int().positive(),
    conexaoId: z.number().int().positive(),
    nome: z.string().trim().min(2).max(160),
    descricao: z.string().trim().max(500).optional().default(""),
    tipoUso: z.enum(universalTiposUsoQuery),
    querySql: z.string().trim().min(10).max(20000),
    parametros: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
    mapeamentoColunas: z
      .record(z.string().trim().min(1).max(100), z.string().trim().min(1).max(100))
      .default({}),
    campoChave: z.string().trim().max(100).optional().default(""),
    tabelaBiSlug: z.string().trim().max(48).optional().default(""),
    modoCarga: z.enum(universalModosCarga).default("snapshot"),
    origemSistema: z.string().trim().min(1).max(40).optional().default("UNIVERSAL"),
    inativarAusentes: z.boolean().optional().default(true),
    limiteQuedaPercentual: z.number().int().min(10).max(100).optional().default(50),
    frequencia: z.enum(universalFrequencias).default("manual"),
    horarioBrasilia: z
      .string()
      .regex(/^\d{2}:\d{2}$/, "Use o formato HH:MM.")
      .optional()
      .default("07:00"),
    ativo: z.boolean().optional().default(true),
  })
  .strict();

export type UniversalQueryInput = z.infer<typeof universalQueryInputSchema>;

export type UniversalQueryPublica = {
  id: number;
  estabelecimentoId: number;
  conexaoId: number;
  conexaoNome: string;
  conexaoTipo: UniversalTipoBanco | null;
  nome: string;
  descricao: string;
  tipoUso: UniversalTipoUsoQuery;
  querySql: string;
  parametros: string[];
  mapeamentoColunas: Record<string, string>;
  campoChave: string;
  tabelaBiSlug: string;
  tabelaBiFisica: string | null;
  modoCarga: UniversalModoCarga;
  origemSistema: string;
  inativarAusentes: boolean;
  limiteQuedaPercentual: number;
  frequencia: UniversalFrequencia;
  horarioBrasilia: string;
  agendamentoAtivo: boolean;
  taskUid: string | null;
  ativo: boolean;
  ultimaSincronizacao: string | null;
  totalRegistrosImportados: number;
  revisao: number;
};

export const CAMPOS_CANONICOS_ATENDIMENTOS = [
  { campo: "numero_atendimento", rotulo: "Nº Atendimento (Chave)", obrigatorio: true },
  { campo: "paciente", rotulo: "Nome do Paciente", obrigatorio: true },
  { campo: "convenio", rotulo: "Convênio / Plano", obrigatorio: true },
  { campo: "data_entrada", rotulo: "Data de Entrada / Admissão", obrigatorio: true },
  { campo: "data_saida", rotulo: "Data de Alta / Saída", obrigatorio: false },
  { campo: "tipo_atendimento", rotulo: "Tipo de Atendimento (código)", obrigatorio: false },
  { campo: "descricao_atendimento", rotulo: "Descrição do Tipo", obrigatorio: false },
  { campo: "codigo_saida", rotulo: "Código Tipo Saída", obrigatorio: false },
  { campo: "caracter_atendimento", rotulo: "Caráter (Eletivo/Urgência)", obrigatorio: false },
  { campo: "codigo_servico", rotulo: "Serviço / Especialidade", obrigatorio: false },
  { campo: "codigo_procedimento", rotulo: "Procedimento Principal", obrigatorio: false },
  { campo: "destino_conta", rotulo: "Centro de Custo / Destino Conta", obrigatorio: false },
  { campo: "valor_conta", rotulo: "Valor da Conta", obrigatorio: false },
  { campo: "etapa_conta", rotulo: "Etapa Atual da Conta", obrigatorio: false },
  { campo: "setor_etapa", rotulo: "Setor da Etapa", obrigatorio: false },
  { campo: "medico_resp", rotulo: "Médico Responsável", obrigatorio: false },
  { campo: "crm", rotulo: "CRM do Médico", obrigatorio: false },
  { campo: "protocolo", rotulo: "Protocolo", obrigatorio: false },
] as const;

export type TemplateSqlErp = {
  id: string;
  erp: string;
  tipoBanco: UniversalTipoBanco;
  tipoUso: UniversalTipoUsoQuery;
  nome: string;
  descricao: string;
  parametros: string[];
  campoChave: string;
  querySql: string;
  mapeamentoSugerido: Record<string, string>;
};

export const TEMPLATES_SQL_ERP: readonly TemplateSqlErp[] = [
  {
    id: "warleine_busca_conta_pg",
    erp: "Warleine / Hospital Urológico (PostgreSQL)",
    tipoBanco: "postgresql",
    tipoUso: "busca_conta_direto",
    nome: "Busca Conta Direto — Warleine",
    descricao: "Consulta sob demanda de conta/atendimento no PostgreSQL Warleine ou EASYLocal.",
    parametros: ["numero_conta"],
    campoChave: "numconta",
    querySql: `SELECT
  numconta,
  numatend,
  nomepac,
  nomeconv,
  guiacobra,
  mesprod,
  data,
  procdisco,
  descricao,
  quantidade,
  vl_unitario,
  vl_faturado,
  vl_recebido,
  vl_glosas,
  vl_aberto
FROM raw_geral.hup_faturado_recebido
WHERE CAST(numconta AS TEXT) = :numero_conta
ORDER BY data DESC`,
    mapeamentoSugerido: {},
  },
  {
    id: "warleine_busca_lote_ambulatorial_pg",
    erp: "Warleine / Hospital Urológico (PostgreSQL)",
    tipoBanco: "postgresql",
    tipoUso: "busca_conta_direto",
    nome: "Busca Lote Ambulatorial — Warleine",
    descricao: "Busca todas as contas/guias e itens de um lote (numfatura) de uma só vez para a Esteira Ambulatorial.",
    parametros: ["numero_lote"],
    campoChave: "numconta",
    querySql: `SELECT
  COALESCE(NULLIF(TRIM(cdp.nomeplaco), ''), cc.nomeconv) AS nomeconv,
  cc.codconv AS cod_warleine,
  c.mesprod,
  c.numfatura,
  b.protocolo,
  b.numconta,
  b.numatend,
  b.guiacobra,
  b.descricao AS nomepaciente,
  b.matricula,
  a.data,
  b.dataint,
  b.datasai,
  a.procdisco,
  a.codproprio,
  a.codgrufi,
  a.descricao,
  a.funcaotiss,
  a.codcc,
  cdc.nomecc,
  a.prestexe,
  cp.nomeprest,
  b.tipoatend,
  COALESCE(SUM(a.vlunitab), 0) AS vl_unitario,
  COALESCE(SUM(a.quantidade), 0) AS quantidade,
  COALESCE(SUM(a.vltotreais), 0) AS vl_faturado
FROM lancamen a
LEFT JOIN contas b ON b.numconta = a.numconta
LEFT JOIN faturas c ON c.numfatura = b.numfatura
LEFT JOIN cadplaco cdp ON cdp.codplaco = b.codplaco
LEFT JOIN cadconv cc ON cc.codconv = cdp.codconv
LEFT JOIN cadprest cp ON cp.codprest = a.prestexe
LEFT JOIN cadcc cdc ON cdc.codcc = a.codcc
WHERE CAST(c.numfatura AS TEXT) = :numero_lote
GROUP BY 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23`,
    mapeamentoSugerido: {},
  },
  {
    id: "warleine_atendimentos_sem_faturar_pg",
    erp: "Warleine / Hospital Urológico (PostgreSQL)",
    tipoBanco: "postgresql",
    tipoUso: "atendimentos_sem_faturar",
    nome: "Atendimentos sem Faturar — Warleine",
    descricao: "Extração de atendimentos em aberto / parados para atualização da tela Atendimentos.",
    parametros: [],
    campoChave: "numatend",
    querySql: `SELECT
  numatend,
  codtipsai,
  nomeplaco,
  nomepac,
  carater,
  datatend,
  datasai,
  tipoatend,
  codserv,
  procprin,
  codcc_destino,
  tipoatendimentodescricao
FROM raw_geral.hup_atendimentos_parados`,
    mapeamentoSugerido: {
      numatend: "numero_atendimento",
      nomepac: "paciente",
      nomeplaco: "convenio",
      datatend: "data_entrada",
      datasai: "data_saida",
      tipoatend: "tipo_atendimento",
      tipoatendimentodescricao: "descricao_atendimento",
      codtipsai: "codigo_saida",
      carater: "caracter_atendimento",
      codserv: "codigo_servico",
      procprin: "codigo_procedimento",
      codcc_destino: "destino_conta",
    },
  },
  {
    id: "warleine_bi_faturamento_pg",
    erp: "Warleine / Hospital Urológico (PostgreSQL)",
    tipoBanco: "postgresql",
    tipoUso: "dataset_bi",
    nome: "Dataset BI — Resumo Faturamento por Convênio",
    descricao: "Agrupamento mensal de faturado, recebido, glosa e aberto para o Painel BI.",
    parametros: [],
    campoChave: "chave_bi",
    querySql: `SELECT
  CONCAT(COALESCE(mesprod, 'S/C'), '|', COALESCE(codconv, '0')) AS chave_bi,
  mesprod AS competencia,
  codconv AS codigo_convenio,
  nomeconv AS convenio,
  COUNT(*) AS qtd_itens,
  SUM(COALESCE(vl_faturado, 0)) AS vl_faturado,
  SUM(COALESCE(vl_total_recebido, 0)) AS vl_recebido,
  SUM(COALESCE(vl_glosas, 0)) AS vl_glosas,
  SUM(COALESCE(vl_aberto, 0)) AS vl_aberto
FROM raw_geral.hup_faturado_recebido
GROUP BY mesprod, codconv, nomeconv`,
    mapeamentoSugerido: {},
  },
  {
    id: "tasy_busca_conta_oracle",
    erp: "Tasy (Oracle)",
    tipoBanco: "oracle",
    tipoUso: "busca_conta_direto",
    nome: "Busca Conta Direto — Tasy",
    descricao: "Consulta de conta paciente por número interno de conta no Oracle Tasy.",
    parametros: ["numero_conta"],
    campoChave: "nr_interno_conta",
    querySql: `SELECT
  cp.nr_interno_conta,
  cp.nr_atendimento,
  obter_nome_pf(ap.cd_pessoa_fisica) AS paciente,
  obter_nome_convenio(cp.cd_convenio_parametro) AS convenio,
  cp.dt_periodo_inicial,
  cp.dt_periodo_final,
  cp.vl_conta,
  cp.ie_status_acerto
FROM conta_paciente cp
JOIN atendimento_paciente ap ON ap.nr_atendimento = cp.nr_atendimento
WHERE TO_CHAR(cp.nr_interno_conta) = :numero_conta`,
    mapeamentoSugerido: {},
  },
  {
    id: "tasy_atendimentos_sem_faturar_oracle",
    erp: "Tasy (Oracle)",
    tipoBanco: "oracle",
    tipoUso: "atendimentos_sem_faturar",
    nome: "Atendimentos sem Faturar — Tasy",
    descricao: "Atendimentos em aberto sem conta fechada no Oracle Tasy.",
    parametros: [],
    campoChave: "nr_atendimento",
    querySql: `SELECT
  ap.nr_atendimento,
  obter_nome_pf(ap.cd_pessoa_fisica) AS paciente,
  obter_nome_convenio(ap.cd_convenio) AS convenio,
  ap.dt_entrada,
  ap.dt_alta,
  ap.ie_tipo_atendimento
FROM atendimento_paciente ap
WHERE ap.dt_cancelamento IS NULL
  AND ap.dt_entrada >= TRUNC(SYSDATE) - 90`,
    mapeamentoSugerido: {
      nr_atendimento: "numero_atendimento",
      paciente: "paciente",
      convenio: "convenio",
      dt_entrada: "data_entrada",
      dt_alta: "data_saida",
      ie_tipo_atendimento: "tipo_atendimento",
    },
  },
  {
    id: "sqlserver_busca_conta",
    erp: "Omni / Gesthor / MV (SQL Server)",
    tipoBanco: "sqlserver",
    tipoUso: "busca_conta_direto",
    nome: "Busca Conta Direto — SQL Server",
    descricao: "Template parametrizado para consulta de conta em bancos SQL Server.",
    parametros: ["numero_conta"],
    campoChave: "num_conta",
    querySql: `SELECT
  num_conta,
  num_atendimento,
  nome_paciente,
  nome_convenio,
  data_entrada,
  valor_total,
  status_conta
FROM vw_contas_faturamento
WHERE CAST(num_conta AS VARCHAR(50)) = :numero_conta`,
    mapeamentoSugerido: {},
  },
];

/**
 * Converte horário de Brasília (America/Sao_Paulo, UTC-3) e frequência
 * para expressão cron de 6 campos em UTC exigida pelo Heartbeat interno.
 */
export function montarCronUtcUniversal(
  frequencia: Exclude<UniversalFrequencia, "manual">,
  horarioBrasilia = "07:00"
): string {
  switch (frequencia) {
    case "15min":
      return "0 */15 * * * *";
    case "30min":
      return "0 */30 * * * *";
    case "1hora":
      return "0 0 * * * *";
    case "6horas":
      return "0 0 */6 * * *";
    case "12horas":
      return "0 0 */12 * * *";
    case "diario": {
      const match = /^(\d{2}):(\d{2})$/.exec(horarioBrasilia);
      const horaBr = match ? Number(match[1]) : 7;
      const minBr = match ? Number(match[2]) : 0;
      const horaUtc = (horaBr + 3) % 24;
      return `0 ${minBr} ${horaUtc} * * *`;
    }
  }
}

export function nomeTabelaBiFisica(estabelecimentoId: number, slug: string): string {
  const clean = slug
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 36);
  return `${UNIVERSAL_BI_TABLE_PREFIX}${estabelecimentoId}_${clean || "dataset"}`;
}

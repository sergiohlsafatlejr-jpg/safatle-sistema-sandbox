import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";
import { MENSAGENS_EMISSAO_TV, MENSAGEM_EMISSAO_TV_GENERICA, type CodigoEmissaoTv } from "../shared/painelTvEmissaoFeedback";
import {
  ESTABELECIMENTO_CENTRAL_SAFATLE,
  exigirAcessoFabrica,
  exigirHospitalProprietario,
  resolverHospitaisAutorizados,
  type UsuarioHospital,
} from "./hospitalScope";

const DOMINIOS = { 1: "safatle:tv-public:v1", 2: "safatle:tv-public:v2" } as const;
const VALIDADE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TOKEN = 1200;
export const MENSAGEM_LINK_TV_INVALIDO = "Link da TV inválido ou expirado.";
const MENSAGEM_LIMITE = "Limite de consultas da TV excedido. Tente novamente em instantes.";

const idSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const hospitalSchema = idSchema.refine(id => id !== ESTABELECIMENTO_CENTRAL_SAFATLE);
const competenciaSchema = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
const hospitaisSchema = z.array(hospitalSchema).min(1).refine(ids => new Set(ids).size === ids.length);
// Ramos estritos: TODOS nunca aceita IDs/permissões do cliente ou campos do ramo hospital.
export const emitirLinkPainelTvSchema = z.union([z.object({
  hospitalEstabelecimentoId: hospitalSchema,
  competencia: competenciaSchema,
}).strict(), z.object({ escopo: z.literal("todos"), competencia: competenciaSchema }).strict()]);
export const consultarPainelTvSchema = z.object({ token: z.string().min(1).max(MAX_TOKEN) }).strict();

const camposPayload = {
  issuerId: idSchema,
  competencia: competenciaSchema,
  issuedAt: idSchema,
  expiresAt: idSchema,
  nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
};
const payloadSchema = z.discriminatedUnion("v", [
  z.object({ v: z.literal(1), hospitalId: hospitalSchema, ...camposPayload }).strict(),
  // Declara o conjunto dinâmico autorizado do emissor, não uma lista congelada na emissão.
  z.object({ v: z.literal(2), escopo: z.literal("todos"), ...camposPayload }).strict(),
]);
type Payload = z.infer<typeof payloadSchema>;

const contagemSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const setorSchema = z.object({
  id: z.string(), nome: z.string(), totalContas: contagemSchema,
  valorTotal: z.number().finite(), emFila: contagemSchema,
  emAndamento: contagemSchema, devolvidasErro: contagemSchema,
}).strict();
const indicadoresSchema = z.object({
  hospitalNome: z.string().min(1).max(255), competencia: competenciaSchema,
  updatedAt: idSchema, expiresAt: idSchema, totalContas: contagemSchema,
  valorTotal: z.number().finite(), totalFaturadas: contagemSchema, totalEnviadas: contagemSchema,
  metaContas: contagemSchema, metaValor: z.number().finite(), vencidas25d: contagemSchema,
  sla60h: contagemSchema, devolvidasErro: contagemSchema, setores: z.array(setorSchema).length(6),
}).strict();
export type PainelTvPublicoIndicadores = z.infer<typeof indicadoresSchema>;

export function erroLinkTvInvalido(): TRPCError {
  // Não encadear a causa: erros SQL, configuração e token não saem pelo tRPC.
  return new TRPCError({ code: "NOT_FOUND", message: MENSAGEM_LINK_TV_INVALIDO });
}
function erroLimite(): TRPCError {
  return new TRPCError({ code: "TOO_MANY_REQUESTS", message: MENSAGEM_LIMITE });
}
function chaveToken(versao: Payload["v"]): Buffer {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== "string" || secret.trim().length < 32) throw erroLinkTvInvalido();
  // Separação de domínio na derivação SHA-256 e no AAD. Não há chave de fallback.
  return createHash("sha256").update(DOMINIOS[versao]).update("\0").update(secret).digest();
}
function cifrar(payload: Payload, chave: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", chave, iv);
  cipher.setAAD(Buffer.from(DOMINIOS[payload.v], "utf8"));
  const corpo = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([Buffer.from([payload.v]), iv, cipher.getAuthTag(), corpo]).toString("base64url");
}
function verificarToken(token: unknown, agora: number): Payload {
  if (typeof token !== "string" || token.length > MAX_TOKEN || !/^[A-Za-z0-9_-]+$/.test(token)) {
    throw erroLinkTvInvalido();
  }
  const bytes = Buffer.from(token, "base64url");
  const versao = bytes[0];
  if (bytes.length <= 29 || (versao !== 1 && versao !== 2) || bytes.toString("base64url") !== token) throw erroLinkTvInvalido();
  const decipher = createDecipheriv("aes-256-gcm", chaveToken(versao), bytes.subarray(1, 13));
  decipher.setAAD(Buffer.from(DOMINIOS[versao], "utf8"));
  decipher.setAuthTag(bytes.subarray(13, 29));
  const texto = Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString("utf8");
  const payload = payloadSchema.parse(JSON.parse(texto));
  if (payload.v !== versao || !Number.isSafeInteger(agora) || payload.issuedAt > agora || payload.expiresAt <= agora
    || payload.expiresAt - payload.issuedAt !== VALIDADE_MS) throw erroLinkTvInvalido();
  return payload;
}

/** Janela deslizante por hash do token; nunca remove bucket ainda ativo para abrir espaço.
 * Sem timers, persistência ou cache de autorização/resposta. Capacidade cheia falha fechada. */
export function criarLimitadorPainelTvPublico() {
  const buckets = new Map<string, number[]>();
  const janelaMs = 60 * 1000;
  return {
    get tamanho() { return buckets.size; },
    consumir(token: string, agora = Date.now()): void {
      for (const [hash, tempos] of buckets) {
        const ativos = tempos.filter(tempo => tempo > agora - janelaMs);
        if (ativos.length) buckets.set(hash, ativos);
        else buckets.delete(hash);
      }
      const hash = createHash("sha256").update(token).digest("hex");
      const tempos = buckets.get(hash);
      if (tempos) {
        if (tempos.length >= 10) throw erroLimite();
        tempos.push(agora);
      } else {
        if (buckets.size >= 200) throw erroLimite();
        buckets.set(hash, [agora]);
      }
    },
  };
}
const limitador = criarLimitadorPainelTvPublico();

async function autorizarHospital(usuario: UsuarioHospital, hospitalId: number): Promise<void> {
  hospitalSchema.parse(hospitalId);
  await exigirAcessoFabrica(usuario);
  await exigirHospitalProprietario(usuario, hospitalId, "visualizar");
  const ids = hospitaisSchema.parse(await resolverHospitaisAutorizados(usuario, hospitalId, "visualizar"));
  // Mesmo um resolver defeituoso não pode ampliar o token para central/todos/outro hospital.
  if (ids.length !== 1 || ids[0] !== hospitalId) throw erroLinkTvInvalido();
}

async function autorizarTodos(usuario: UsuarioHospital): Promise<number[]> {
  await exigirAcessoFabrica(usuario);
  // IDs ATIVOS/autorizados atuais, derivados no servidor. Validar sem coerção,
  // deduplicação ou remoção silenciosa de central caso o provider viole o contrato.
  return hospitaisSchema.parse(await resolverHospitaisAutorizados(usuario, undefined, "visualizar"));
}

// Tipo privado: mensagens lançadas por banco/providers nunca passam pela whitelist
// apenas porque imitam um texto conhecido. Nenhuma causa interna é encadeada.
class ErroEmissaoTv extends TRPCError {
  constructor(readonly diagnostico: CodigoEmissaoTv) {
    super({ code: "FORBIDDEN", message: MENSAGENS_EMISSAO_TV[diagnostico] });
  }
}
export function sanitizarErroEmissaoTv(error: unknown): TRPCError {
  if (error instanceof ErroEmissaoTv) return new ErroEmissaoTv(error.diagnostico);
  if (error instanceof TRPCError && error.code === "BAD_REQUEST") {
    return new ErroEmissaoTv("TV_ENTRADA_INVALIDA");
  }
  return new TRPCError({ code: "FORBIDDEN", message: MENSAGEM_EMISSAO_TV_GENERICA });
}

export async function emitirLinkPainelTvPublico(
  usuario: UsuarioHospital | null,
  input: z.infer<typeof emitirLinkPainelTvSchema>,
): Promise<{ token: string; expiresAt: number }> {
  if (!usuario || usuario.role !== "admin" || !idSchema.safeParse(usuario.id).success) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Apenas administradores podem emitir links da TV." });
  }
  let etapa: "entrada" | "configuracao" | "autorizacao" | "emissao" = "entrada";
  try {
    const validado = emitirLinkPainelTvSchema.parse(input);
    const todos = "escopo" in validado;
    etapa = "configuracao";
    const chave = chaveToken(todos ? 2 : 1);
    const emissor = { id: usuario.id, role: "admin" };
    etapa = "autorizacao";
    if (todos) await autorizarTodos(emissor);
    else await autorizarHospital(emissor, validado.hospitalEstabelecimentoId);
    etapa = "emissao";
    const issuedAt = Date.now();
    const payload = payloadSchema.parse({
      ...(todos ? { v: 2, escopo: "todos" } : { v: 1, hospitalId: validado.hospitalEstabelecimentoId }),
      issuerId: usuario.id,
      competencia: validado.competencia, issuedAt, expiresAt: issuedAt + VALIDADE_MS,
      nonce: randomBytes(16).toString("base64url"),
    });
    return { token: cifrar(payload, chave), expiresAt: payload.expiresAt };
  } catch (error) {
    const diagnostico: CodigoEmissaoTv = etapa === "entrada" ? "TV_ENTRADA_INVALIDA"
      : etapa === "configuracao" ? "TV_CONFIGURACAO_INVALIDA"
      : etapa === "autorizacao" ? (error instanceof TRPCError && error.code === "FORBIDDEN"
        ? "TV_ACESSO_NEGADO" : "TV_VALIDACAO_INDISPONIVEL")
      : "TV_EMISSAO_INDISPONIVEL";
    throw new ErroEmissaoTv(diagnostico);
  }
}

type Linha = Record<string, unknown>;
function linhas(resultado: unknown): Linha[] {
  let rows: unknown;
  if (Array.isArray(resultado)) rows = Array.isArray(resultado[0]) ? resultado[0] : resultado;
  else if (resultado && typeof resultado === "object" && "rows" in resultado) rows = resultado.rows;
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw erroLinkTvInvalido();
  }
  return rows as Linha[];
}
function unica(resultado: unknown): Linha {
  const rows = linhas(resultado);
  if (rows.length !== 1) throw erroLinkTvInvalido();
  return rows[0];
}
function numero(valor: unknown, contagem = false): number {
  // DECIMAL/COUNT MySQL podem vir como string. Recusar null, boolean, vazio,
  // Infinity, sufixos e valores truncados, sem fabricar zeros por parseFloat/||.
  if (typeof valor !== "number" && !(typeof valor === "string" && /^-?\d+(?:\.\d+)?$/.test(valor))) {
    throw erroLinkTvInvalido();
  }
  const n = Number(valor);
  if (!Number.isFinite(n) || (contagem && (!Number.isSafeInteger(n) || n < 0))) throw erroLinkTvInvalido();
  return n;
}

const SETORES = [
  { id: "recepcao", nome: "Recepção" },
  { id: "faturamento", nome: "Faturamento" },
  { id: "auditoria_interna", nome: "Auditoria Interna" },
  { id: "auditoria_externa", nome: "Auditoria Externa" },
  { id: "limpeza_prontuario", nome: "Limpeza de Prontuário" },
  { id: "enviado_convenio", nome: "Enviado / Recursos" },
] as const;

/** O schema usa DATE/DATETIME, não textos livres: validar também zero dates e
 * calendários impossíveis permitidos por sql_mode legado (ALLOW_INVALID_DATES).
 * LAST_DAY do primeiro dia evita depender da normalização de datas inválidas. */
function dataValida(coluna: SQL): SQL {
  return sql`(${coluna} IS NOT NULL
    AND YEAR(${coluna}) BETWEEN 1 AND 9999
    AND MONTH(${coluna}) BETWEEN 1 AND 12
    AND DAY(${coluna}) BETWEEN 1 AND DAY(LAST_DAY(CONCAT(
      LPAD(YEAR(${coluna}), 4, '0'), '-', LPAD(MONTH(${coluna}), 2, '0'), '-01'))))`;
}
function intervaloCompetencia(competencia: string) {
  const [ano, mes] = competencia.split("-").map(Number);
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  const ultimoDia = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  return { inicio: `${competencia}-01 00:00:00`, fim: `${competencia}-${ultimoDia} 23:59:59` };
}

export async function consultarIndicadoresPainelTvPublico(input: z.infer<typeof consultarPainelTvSchema>): Promise<PainelTvPublicoIndicadores> {
  try {
    const { token } = consultarPainelTvSchema.parse(input);
    // Tudo criptográfico/estrutural/temporal é validado antes de getDb/qualquer SELECT.
    const payload = verificarToken(token, Date.now());
    limitador.consumir(token);
    const db = await getDb();
    if (!db) throw erroLinkTvInvalido();
    // Leitura mínima de identidade: não selecionar nomes/e-mails/passwords do emissor.
    const issuer = unica(await db.execute(sql`SELECT id, role FROM users WHERE id = ${payload.issuerId} LIMIT 1`));
    if (issuer.id !== payload.issuerId || issuer.role !== "admin") throw erroLinkTvInvalido();
    const emissor = { id: payload.issuerId, role: "admin" };
    let hospitalNome: string;
    let filtroHospital: SQL;
    let filtroMeta: SQL;
    if (payload.v === 2) {
      const ids = await autorizarTodos(emissor);
      const parametros = sql.join(ids.map(id => sql`${id}`), sql`, `);
      filtroHospital = sql`fc.hospital_estabelecimento_id IN (${parametros})`;
      // Relatórios autenticados permitem ao admin metas globais NULL. Central é
      // acesso ao workspace, não hospital/meta global; não ampliar para esse ID.
      // A consulta separada inclui cada meta específica/global uma única vez.
      filtroMeta = sql`(m.hospital_estabelecimento_id IN (${parametros}) OR m.hospital_estabelecimento_id IS NULL)`;
      hospitalNome = "Todos os Hospitais";
    } else {
      await autorizarHospital(emissor, payload.hospitalId);
      const hospital = unica(await db.execute(sql`SELECT nome FROM estabelecimentos
        WHERE id = ${payload.hospitalId} AND ativo = 'sim' LIMIT 1`));
      if (typeof hospital.nome !== "string" || !hospital.nome.trim() || hospital.nome.length > 255) throw erroLinkTvInvalido();
      hospitalNome = hospital.nome;
      filtroHospital = sql`fc.hospital_estabelecimento_id = ${payload.hospitalId}`;
      filtroMeta = sql`m.hospital_estabelecimento_id = ${payload.hospitalId}`;
    }

    const periodo = intervaloCompetencia(payload.competencia);
    const recebidoValido = dataValida(sql`fc.data_recebimento_safatle`);
    const altaValida = dataValida(sql`fc.data_alta`);
    const filtro = sql`${filtroHospital}
      AND fc.data_recebimento_safatle >= ${periodo.inicio}
      AND fc.data_recebimento_safatle <= ${periodo.fim}`;
    // Sem join com metas/histórico: cada conta contribui exatamente uma vez.
    // Sem selecionar ou materializar contas; somente COUNT/SUM/GROUP BY no banco.
    const totais = unica(await db.execute(sql`SELECT
      COUNT(*) AS totalContas,
      COALESCE(SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0)), 0) AS valorTotal,
      COALESCE(SUM(CASE WHEN fc.setor_atual NOT IN ('recepcao', 'faturamento') THEN 1 ELSE 0 END), 0) AS totalFaturadas,
      COALESCE(SUM(CASE WHEN fc.setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END), 0) AS totalEnviadas,
      COALESCE(SUM(CASE WHEN ${altaValida}
        AND fc.setor_atual NOT IN ('enviado_convenio', 'recursos', 'finalizado')
        AND DATEDIFF(CURRENT_DATE(), fc.data_alta) > 25 THEN 1 ELSE 0 END), 0) AS vencidas25d,
      COALESCE(SUM(CASE WHEN ${recebidoValido}
        AND fc.setor_atual IN ('recepcao', 'faturamento') AND fc.status_setor <> 'concluido'
        AND TIMESTAMPDIFF(HOUR, fc.data_recebimento_safatle, CURRENT_TIMESTAMP()) > 60 THEN 1 ELSE 0 END), 0) AS sla60h,
      COALESCE(SUM(CASE WHEN fc.status_setor = 'devolvido_erro' THEN 1 ELSE 0 END), 0) AS devolvidasErro
      FROM fabrica_contas fc WHERE ${filtro}`));
    // Coerente com fabricaPrazosAlertas: >25 dias civis, >60 horas inteiras,
    // entregues não vencem; SLA somente recepção/faturamento não concluído.
    const grupos = linhas(await db.execute(sql`SELECT
      CASE WHEN fc.setor_atual IN ('enviado_convenio', 'recursos', 'finalizado')
        THEN 'enviado_convenio' ELSE fc.setor_atual END AS id,
      COUNT(*) AS totalContas,
      COALESCE(SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0)), 0) AS valorTotal,
      COALESCE(SUM(CASE WHEN fc.status_setor = 'fila' THEN 1 ELSE 0 END), 0) AS emFila,
      COALESCE(SUM(CASE WHEN fc.status_setor = 'em_andamento' THEN 1 ELSE 0 END), 0) AS emAndamento,
      COALESCE(SUM(CASE WHEN fc.status_setor = 'devolvido_erro' THEN 1 ELSE 0 END), 0) AS devolvidasErro
      FROM fabrica_contas fc WHERE ${filtro}
      GROUP BY CASE WHEN fc.setor_atual IN ('enviado_convenio', 'recursos', 'finalizado')
        THEN 'enviado_convenio' ELSE fc.setor_atual END`));
    const metas = unica(await db.execute(sql`SELECT
      COALESCE(SUM(m.meta_quantidade_contas), 0) AS metaContas,
      COALESCE(SUM(m.meta_valor_faturado), 0) AS metaValor
      FROM fabrica_metas m
      WHERE ${filtroMeta} AND m.competencia = ${payload.competencia}`));
    const mapa = new Map<string, Linha>();
    for (const grupo of grupos) {
      if (typeof grupo.id !== "string" || !SETORES.some(setor => setor.id === grupo.id) || mapa.has(grupo.id)) throw erroLinkTvInvalido();
      mapa.set(grupo.id, grupo);
    }
    // Whitelist construída explicitamente: nunca espalhar linhas do banco no DTO.
    const setores = SETORES.map(setor => {
      const row = mapa.get(setor.id);
      return {
        id: setor.id, nome: setor.nome,
        totalContas: row ? numero(row.totalContas, true) : 0,
        valorTotal: row ? numero(row.valorTotal) : 0,
        emFila: row ? numero(row.emFila, true) : 0,
        emAndamento: row ? numero(row.emAndamento, true) : 0,
        devolvidasErro: row ? numero(row.devolvidasErro, true) : 0,
      };
    });
    const updatedAt = Date.now();
    if (updatedAt >= payload.expiresAt) throw erroLinkTvInvalido();
    return indicadoresSchema.parse({
      hospitalNome, competencia: payload.competencia, updatedAt, expiresAt: payload.expiresAt,
      totalContas: numero(totais.totalContas, true), valorTotal: numero(totais.valorTotal),
      totalFaturadas: numero(totais.totalFaturadas, true), totalEnviadas: numero(totais.totalEnviadas, true),
      metaContas: numero(metas.metaContas, true), metaValor: numero(metas.metaValor),
      vencidas25d: numero(totais.vencidas25d, true), sla60h: numero(totais.sla60h, true),
      devolvidasErro: numero(totais.devolvidasErro, true), setores,
    });
  } catch (error) {
    if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS" && error.message === MENSAGEM_LIMITE) throw erroLimite();
    throw erroLinkTvInvalido();
  }
}

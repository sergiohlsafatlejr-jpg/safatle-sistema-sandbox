import crypto from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { int, json, mysqlEnum, mysqlTable, timestamp, varchar } from "drizzle-orm/mysql-core";
import { TRPCError } from "@trpc/server";
import {
  fabricaSetorEnum,
} from "../../../drizzle/schema";

const fabricaReunioesMatinais = mysqlTable("fabrica_reunioes_matinais", {
  id: int("id").autoincrement().primaryKey(),
  dataReferencia: varchar("data_referencia", { length: 10 }).notNull(),
  competencia: varchar("competencia", { length: 7 }).notNull(),
  escopoTipo: mysqlEnum("escopo_tipo", ["individual", "consolidado"]).notNull(),
  usuarioId: int("usuario_id").notNull(),
  escopoHash: varchar("escopo_hash", { length: 64 }).notNull(),
  origemGeracao: varchar("origem_geracao", { length: 30 }).default("manual").notNull(),
  geradoPorIa: int("gerado_por_ia").default(1).notNull(),
  payloadJson: json("payload_json").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});
import {
  avaliarRitmoMeta,
  briefingIaReuniaoSchema,
  calcularDiasUteisCompetencia,
  dataCivilReuniaoValida,
  calcularScoreUrgenciaContaReuniao,
  HORAS_CONTA_PARADA_SETOR_ALERTA,
  HORAS_CONTA_PARADA_SETOR_CRITICA,
  obterDataReferenciaSaoPaulo,
  SETORES_LABELS_REUNIAO,
  type BriefingIaReuniao,
  type ContaDemandaReuniaoItem,
  type MetaUsuarioReuniao,
  type ProducaoMesUsuarioReuniao,
  type RelatorioConsolidadoReuniao,
  type RelatorioIndividualReuniao,
  type ResumoColaboradorNaReuniao,
  type ResumoSetorReuniao,
} from "../../../shared/fabricaReuniaoMatinal";
import { calcularAlertasPrazoReuniaoSaoPaulo } from "./fabricaReuniaoPrazoSaoPaulo";
import {
  setoresConsultaDoPerfil,
  TODOS_SETORES_OPERACIONAIS,
  type SetorOperacionalFabrica,
} from "../../../shared/fabricaSetores";
import { ENV } from "../../_core/env";
import { invokeLLM, type InvokeParams, type InvokeResult } from "../../_core/llm";
import { logger } from "../../_core/logger";
import { getDb, verificarPermissaoEstabelecimento } from "../../db";
import {
  obterPerfilPersonalizadoColaborador,
  parsePerfilObservacao,
  resolverEscopoLeituraFabrica,
  type PerfilColaboradorFabrica,
} from "../../fabricaPerfilColaborador";
import {
  ESTABELECIMENTO_CENTRAL_SAFATLE,
  exigirAcessoFabrica,
  resolverHospitaisAutorizados,
  type UsuarioHospital,
} from "../../hospitalScope";

export interface FabricaReuniaoDeps {
  llmCaller?: (params: InvokeParams) => Promise<InvokeResult>;
  agora?: Date;
}

interface ColaboradorCadastro {
  id: number;
  nome: string;
  email: string;
  role: string;
  perfil: PerfilColaboradorFabrica;
}

interface MetaLinhaBruta {
  id: number;
  competencia: string;
  setor: string;
  usuarioId: number | null;
  usuarioNome: string;
  hospitalEstabelecimentoId: number | null;
  hospitalNome: string;
  metaQuantidadeContas: number;
  metaValorFaturado: number;
  metaSlaHoras: number;
}

interface ContextoColetadoEsteira {
  agora: Date;
  dataReferencia: string;
  competencia: string;
  dataIni: string;
  dataFim: string;
  contasAtivas: ContaDemandaReuniaoItem[];
  resumoContasMes: {
    totalRecebidas: number;
    totalFaturadas: number;
    totalEnviadasConvenio: number;
    valorTotalFaturado: number;
  };
  producaoPorUsuario: Map<number, ProducaoMesUsuarioReuniao>;
  producaoPorUsuarioHospital: Map<string, ProducaoMesUsuarioReuniao>;
  producaoPorUsuarioHospitalSetor: Map<string, ProducaoMesUsuarioReuniao>;
  resumoContasPorHospitalSetor: Map<string, ContextoColetadoEsteira["resumoContasMes"]>;
  resumoContasPorHospital: Map<number, ContextoColetadoEsteira["resumoContasMes"]>;
  producaoPorSetorMes: Map<string, { qtd: number; valor: number }>;
  metas: MetaLinhaBruta[];
  colaboradores: ColaboradorCadastro[];
  hospitaisMap: Map<number, string>;
}

const cacheMemoriaReunioes = new Map<
  string,
  { payload: RelatorioIndividualReuniao | RelatorioConsolidadoReuniao; createdAtIso: string }
>();

type EscopoReuniao = { hospitais: number[]; setores: string[] };

function filtroSqlInTextos(coluna: string, valores: readonly string[]) {
  if (!valores.length) return sql`FALSE`;
  return sql`${sql.raw(coluna)} IN (${sql.join(valores.map((v) => sql`${v}`), sql`, `)})`;
}

function exigirEscopoReuniao(hospitais: readonly number[], setores: readonly string[]) {
  if (!hospitais.length || !setores.length) throw new TRPCError({ code: "FORBIDDEN", message: "Nenhum hospital/setor efetivo autorizado para a reunião." });
}

async function resolverEscopoUsuarioReuniao(db: any, usuario: UsuarioHospital, hospitais: readonly number[]): Promise<EscopoReuniao> {
  const permitidos = (await Promise.all(hospitais.map(async (h) =>
    await verificarPermissaoEstabelecimento(usuario.id, h, "visualizar") ? h : null
  ))).filter((h): h is number => h !== null);
  return resolverEscopoLeituraFabrica(db, usuario, permitidos);
}

async function exigirGestaoReuniao(usuario: UsuarioHospital, perfil: PerfilColaboradorFabrica | null, hospitais: readonly number[]) {
  if (usuario.role === "admin" || perfil?.isGestorFabrica === true || perfil?.verRelatoriosGerenciais === true) return;
  // Gerenciar a Central não empresta gestão de hospitais. Todo o escopo pedido deve ser gerenciável.
  const permitido = hospitais.length > 0 && (await Promise.all(hospitais.map((h) =>
    verificarPermissaoEstabelecimento(usuario.id, h, "gerenciar")
  ))).every(Boolean);
  if (!permitido) throw new TRPCError({ code: "FORBIDDEN", message: "A reunião de equipe é restrita à gestão autorizada nos hospitais efetivos." });
}

function validarReferenciaReuniao(data: string | undefined, agora: Date, forcar: boolean): string {
  const hoje = obterDataReferenciaSaoPaulo(agora);
  const referencia = data === undefined ? hoje : data;
  if (!dataCivilReuniaoValida(referencia)) throw new TRPCError({ code: "BAD_REQUEST", message: "Data de referência civil inválida (YYYY-MM-DD)." });
  if (referencia > hoje || (forcar && referencia !== hoje)) throw new TRPCError({ code: "BAD_REQUEST", message: "Geração permitida somente para hoje; datas passadas são leitura de snapshot." });
  return referencia;
}

function exigirGeracaoAtual(data: string, agora: Date) {
  if (data !== obterDataReferenciaSaoPaulo(agora)) throw new TRPCError({ code: "NOT_FOUND", message: "Nenhum snapshot da reunião disponível para esta data e escopo autorizado." });
}

function somarProducoes(producoes: readonly ProducaoMesUsuarioReuniao[]): ProducaoMesUsuarioReuniao {
  const total = producaoVazia();
  for (const p of producoes) {
    total.recepcionadas += p.recepcionadas;
    total.faturadas += p.faturadas;
    total.valorFaturado += p.valorFaturado;
    total.auditadasInterna += p.auditadasInterna;
    total.auditadasExterna += p.auditadasExterna;
    total.enviadasConvenio += p.enviadasConvenio;
    total.totalMovimentadas += p.totalMovimentadas;
  }
  return total;
}

function resumoVazio(): ContextoColetadoEsteira["resumoContasMes"] {
  return { totalRecebidas: 0, totalFaturadas: 0, totalEnviadasConvenio: 0, valorTotalFaturado: 0 };
}

function somarResumos(resumos: readonly ContextoColetadoEsteira["resumoContasMes"][]) {
  const total = resumoVazio();
  for (const r of resumos) {
    total.totalRecebidas += r.totalRecebidas;
    total.totalFaturadas += r.totalFaturadas;
    total.totalEnviadasConvenio += r.totalEnviadasConvenio;
    total.valorTotalFaturado += r.valorTotalFaturado;
  }
  return total;
}

function resumoNoEscopo(contexto: ContextoColetadoEsteira, hospitais: readonly number[], setores: readonly string[]) {
  return somarResumos(hospitais.flatMap((h) => setores.map((s) =>
    contexto.resumoContasPorHospitalSetor.get(`${h}:${s}`) ?? resumoVazio()
  )));
}

function producaoUsuarioNoEscopo(contexto: ContextoColetadoEsteira, id: number, hospitais: readonly number[], setores: readonly string[]) {
  return somarProducoes(hospitais.flatMap((h) => setores.map((s) =>
    contexto.producaoPorUsuarioHospitalSetor.get(`${id}:${h}:${s}`) ?? producaoVazia()
  )));
}

async function restringirColaboradoresAutoritativos(db: any, contexto: ContextoColetadoEsteira, escopo: EscopoReuniao) {
  const colaboradores: ColaboradorCadastro[] = [];
  for (const colab of contexto.colaboradores) {
    try {
      const efetivo = await resolverEscopoUsuarioReuniao(db, { id: colab.id, role: colab.role }, escopo.hospitais);
      const setores = TODOS_SETORES_OPERACIONAIS.filter((s) => efetivo.setores.includes(s) && escopo.setores.includes(s));
      if (!efetivo.hospitais.length || !setores.length) continue;
      colaboradores.push({ ...colab, perfil: { ...colab.perfil, hospitaisPermitidos: efetivo.hospitais, setoresPermitidos: setores } });
    } catch (err) {
      if (!(err instanceof TRPCError && err.code === "FORBIDDEN")) throw err;
      // Perfil inválido/alvo sem interseção nunca recebe produção por fallback auxiliar.
    }
  }
  contexto.colaboradores = colaboradores;
}

function mesmoConjunto(a: unknown, b: readonly (string | number)[]): boolean {
  return Array.isArray(a) && a.length === new Set(a).size && a.length === new Set(b).size && b.every((v) => a.includes(v));
}

function snapshotNoEscopo(payload: any, params: { dataReferencia: string; escopoTipo: string; usuarioId: number; escopoHash: string; hospitalIds: readonly number[]; setores: readonly string[] }): boolean {
  if (!payload || payload.dataReferencia !== params.dataReferencia || payload.competencia !== params.dataReferencia.slice(0, 7) ||
      payload.calendario?.dataReferencia !== params.dataReferencia ||
      !mesmoConjunto(payload.hospitaisEscopoIds, params.hospitalIds)) return false;
  const individual = params.escopoTipo === "individual";
  if (individual && payload.usuarioId !== params.usuarioId) return false;
  const setores = individual
    ? setoresConsultaDoPerfil(Array.isArray(payload.setoresPermitidos) ? payload.setoresPermitidos : [])
    : payload.setoresEscopo;
  if (!mesmoConjunto(setores, params.setores) || calcularHashEscopo(params.escopoTipo as "individual" | "consolidado", params.usuarioId, payload.hospitaisEscopoIds, setores) !== params.escopoHash) return false;
  const contaOk = (c: any) => c && params.hospitalIds.includes(c.hospitalEstabelecimentoId) && params.setores.includes(c.setorAtual);
  const metaOk = (m: any) => m && params.setores.includes(m.setor) && (m.hospitalEstabelecimentoId === null || params.hospitalIds.includes(m.hospitalEstabelecimentoId));
  const listas = individual
    ? [payload.demandas?.atribuidasAoUsuario, payload.demandas?.devolvidasErro, payload.demandas?.contasParadas, payload.demandas?.filaSetorPrioritaria]
    : [payload.contasCriticasSemResponsavel, payload.topContasParadasGeral, ...(payload.colaboradores || []).map((c: any) => c.topContasCriticas)];
  if (!listas.every((lista) => Array.isArray(lista) && lista.every(contaOk))) return false;
  const metas = individual ? payload.metas : payload.metasGerais;
  if (!Array.isArray(metas) || !metas.every(metaOk)) return false;
  if (!individual && (!Array.isArray(payload.porSetor) || !payload.porSetor.every((s: any) => params.setores.includes(s.setor)) ||
      !Array.isArray(payload.colaboradores) || !payload.colaboradores.every((c: any) => Array.isArray(c.setoresPermitidos) &&
        c.setoresPermitidos.every((s: string) => params.setores.includes(s)) &&
        Array.isArray(c.hospitaisEscopoIds) && c.hospitaisEscopoIds.every((h: number) => params.hospitalIds.includes(h)) &&
        (!c.metaPrincipal || metaOk(c.metaPrincipal))))) return false;
  return true;
}

async function snapshotColaboradoresAindaAutorizados(db: any, payload: RelatorioConsolidadoReuniao, escopo: EscopoReuniao): Promise<boolean> {
  for (const colab of payload.colaboradores) {
    try {
      const atual = await resolverEscopoUsuarioReuniao(db, { id: colab.usuarioId, role: "user" }, escopo.hospitais);
      const setores = atual.setores.filter((s) => escopo.setores.includes(s));
      if (!mesmoConjunto(colab.hospitaisEscopoIds, atual.hospitais) || !mesmoConjunto(colab.setoresPermitidos, setores)) return false;
    } catch (err) {
      if (err instanceof TRPCError && err.code === "FORBIDDEN") return false;
      throw err;
    }
  }
  return true;
}

// Somente categorias fechadas e contagens agregadas. Nunca copiar DTO, textos livres,
// IDs, nomes de hospital/convênio/colaborador/paciente ou valores individuais para IA.
function contagem(value: unknown): number { return Math.max(0, Math.trunc(Number(value) || 0)); }
function metasSeguras(metas: readonly MetaUsuarioReuniao[]) {
  return TODOS_SETORES_OPERACIONAIS.map((setor) => {
    const grupo = metas.filter((m) => m.setor === setor);
    return { setor, quantidadeMetas: grupo.length,
      metasBatidas: grupo.filter((m) => m.statusRitmo === "batida").length,
      metasEmAtencao: grupo.filter((m) => m.statusRitmo === "atencao" || m.statusRitmo === "atrasada").length };
  }).filter((s) => s.quantidadeMetas > 0);
}
function agregadosSegurosIndividual(base: Omit<RelatorioIndividualReuniao, "briefingIa" | "geradoPorIa">): Record<string, unknown> {
  const n = base.resumoNumeros;
  return { demandas: contagem(n.totalDemandasAtivas), atribuidas: contagem(n.minhasAtribuidas), fila: contagem(n.filaDoMeuSetor),
    devolvidasErro: contagem(n.devolvidasComErro), errosPendentes: contagem(n.errosPendentesCorrecao),
    paradas24h: contagem(n.contasParadasMais24h), paradas48h: contagem(n.contasParadasMais48h),
    sla60h: contagem(n.sla60hEstouradas), alertaSla: contagem(n.sla60hAlerta), guia25d: contagem(n.guiasVencidas25d), alertaGuia: contagem(n.guiasAlerta20d),
    diasUteisRestantes: contagem(base.calendario.diasUteisRestantes), metas: metasSeguras(base.metas) };
}
function agregadosSegurosConsolidado(base: Omit<RelatorioConsolidadoReuniao, "briefingIa" | "geradoPorIa">): Record<string, unknown> {
  const n = base.resumoGeral;
  return { demandas: contagem(n.totalContasAtivasEsteira), semResponsavel: contagem(n.totalFilaSemResponsavel),
    devolvidasErro: contagem(n.totalDevolvidasErro), paradas24h: contagem(n.totalParadasMais24h), paradas48h: contagem(n.totalParadasMais48h),
    sla60h: contagem(n.totalSla60hEstouradas), guia25d: contagem(n.totalGuiasVencidas25d),
    colaboradoresNoEscopo: base.colaboradores.length, diasUteisRestantes: contagem(base.calendario.diasUteisRestantes),
    setores: TODOS_SETORES_OPERACIONAIS.filter((s) => base.setoresEscopo.includes(s)).map((setor) => {
      const item = base.porSetor.find((s) => s.setor === setor);
      return { setor, demandas: contagem(item?.totalContas), fila: contagem(item?.emFila), devolvidasErro: contagem(item?.devolvidasErro), paradas24h: contagem(item?.paradasMais24h) };
    }), metas: metasSeguras(base.metasGerais) };
}

function extrairLinhasSql(res: unknown): any[] {
  if (!res) return [];
  if (Array.isArray(res)) {
    if (res.length > 0 && Array.isArray(res[0])) return res[0];
    return res.filter((item) => item && typeof item === "object" && !Array.isArray(item));
  }
  if (typeof res === "object" && Array.isArray((res as any).rows)) {
    return (res as any).rows;
  }
  return [];
}

function erroTabelaReuniaoAusente(error: unknown): boolean {
  const candidate = error as { code?: string; errno?: number; sqlState?: string; message?: string; cause?: unknown } | undefined;
  if (!candidate) return false;
  const code = candidate.code || "";
  const msg = String(candidate.message || "");
  if (
    ["ER_NO_SUCH_TABLE", "ER_BAD_TABLE_ERROR"].includes(code) ||
    candidate.errno === 1146 ||
    candidate.sqlState === "42S02" ||
    /fabrica_reunioes_matinais.*(?:doesn't exist|does not exist|not found)/i.test(msg)
  ) {
    return true;
  }
  return candidate.cause && candidate.cause !== error
    ? erroTabelaReuniaoAusente(candidate.cause)
    : false;
}

function intervaloCompetenciaDeData(dataReferencia: string): {
  competencia: string;
  dataIni: string;
  dataFim: string;
} {
  if (!dataCivilReuniaoValida(dataReferencia)) throw new TRPCError({ code: "BAD_REQUEST", message: "Data civil inválida." });
  const comp = dataReferencia.slice(0, 7);
  const [ano, mes] = comp.split("-").map(Number);
  const fim = new Date(0);
  fim.setUTCFullYear(ano, mes, 0);
  const ultimoDia = fim.getUTCDate();
  return {
    competencia: comp,
    dataIni: `${comp}-01`,
    dataFim: `${comp}-${String(ultimoDia).padStart(2, "0")}`,
  };
}

function calcularHashEscopo(
  escopoTipo: "individual" | "consolidado",
  usuarioId: number,
  hospitalIds: readonly number[],
  setores: readonly string[]
): string {
  const canonico = JSON.stringify({
    versaoIntegridade: 2, // Não reutiliza snapshots anteriores às correções de escopo/minimização.
    escopoTipo,
    usuarioId,
    hospitais: [...new Set(hospitalIds)].sort((a, b) => a - b),
    setores: [...new Set(setores)].sort(),
  });
  return crypto.createHash("sha256").update(canonico).digest("hex");
}

function filtroSqlInNumeros(coluna: string, ids: readonly number[]) {
  if (!ids.length) return sql`FALSE`;
  return sql`${sql.raw(coluna)} IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`;
}

function producaoVazia(): ProducaoMesUsuarioReuniao {
  return {
    recepcionadas: 0,
    faturadas: 0,
    valorFaturado: 0,
    auditadasInterna: 0,
    auditadasExterna: 0,
    enviadasConvenio: 0,
    totalMovimentadas: 0,
    tempoMedioMinutos: 0,
  };
}

function formatarMoedaPtBr(valor: number): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function selecionarRealizadoPorSetorUsuario(
  setor: string,
  prod: ProducaoMesUsuarioReuniao
): { qtd: number; valor: number } {
  switch (setor) {
    case "recepcao":
      return { qtd: prod.recepcionadas, valor: prod.valorFaturado };
    case "faturamento":
      return { qtd: prod.faturadas, valor: prod.valorFaturado };
    case "auditoria_interna":
      return { qtd: prod.auditadasInterna, valor: prod.valorFaturado };
    case "auditoria_externa":
      return { qtd: prod.auditadasExterna, valor: prod.valorFaturado };
    case "limpeza_prontuario":
    case "enviado_convenio":
    case "recursos":
      return { qtd: prod.enviadasConvenio || prod.totalMovimentadas, valor: prod.valorFaturado };
    default:
      return { qtd: prod.totalMovimentadas, valor: prod.valorFaturado };
  }
}

function construirBriefingDeterministicoIndividual(
  dados: Omit<RelatorioIndividualReuniao, "briefingIa" | "geradoPorIa">
): BriefingIaReuniao {
  const { resumoNumeros, metas, demandas, usuarioNome } = dados;
  const primeiroNome = usuarioNome.split(" ")[0] || usuarioNome;
  const criticas =
    resumoNumeros.devolvidasComErro +
    resumoNumeros.guiasVencidas25d +
    resumoNumeros.sla60hEstouradas;

  const manchete =
    criticas > 0
      ? `${primeiroNome}: ${criticas} conta(s) crítica(s) exigem ação imediata hoje`
      : resumoNumeros.contasParadasMais24h > 0
        ? `${primeiroNome}: ${resumoNumeros.contasParadasMais24h} conta(s) parada(s) >24h para destravar`
        : `${primeiroNome}: esteira sob controle com ${resumoNumeros.totalDemandasAtivas} demanda(s) disponível(is)`;

  const alertasCriticos: string[] = [];
  if (resumoNumeros.devolvidasComErro > 0) {
    alertasCriticos.push(
      `${resumoNumeros.devolvidasComErro} conta(s) devolvida(s) com erro aguardando correção (${resumoNumeros.errosPendentesCorrecao} apontamento(s) aberto(s)).`
    );
  }
  if (resumoNumeros.guiasVencidas25d > 0 || resumoNumeros.guiasAlerta20d > 0) {
    alertasCriticos.push(
      `${resumoNumeros.guiasVencidas25d} guia(s) vencida(s) >25 dias da alta e ${resumoNumeros.guiasAlerta20d} em alerta preventivo (20-25d).`
    );
  }
  if (resumoNumeros.sla60hEstouradas > 0 || resumoNumeros.sla60hAlerta > 0) {
    alertasCriticos.push(
      `${resumoNumeros.sla60hEstouradas} conta(s) com SLA de 60h estourado na Safatle e ${resumoNumeros.sla60hAlerta} entre 48h e 60h.`
    );
  }
  if (resumoNumeros.contasParadasMais24h > 0) {
    alertasCriticos.push(
      `${resumoNumeros.contasParadasMais24h} conta(s) parada(s) há mais de 24h no setor (${resumoNumeros.contasParadasMais48h} acima de 48h).`
    );
  }

  const planoAcaoDia: BriefingIaReuniao["planoAcaoDia"] = [];
  if (demandas.devolvidasErro.length > 0) {
    const top = demandas.devolvidasErro[0];
    planoAcaoDia.push({
      prioridade: "imediata",
      acao: `Corrigir as ${demandas.devolvidasErro.length} conta(s) devolvida(s) com erro, começando pela conta #${top.id} (${top.hospitalNome})`,
      motivo: top.ultimoMotivoRetorno || "Retrabalho impede o avanço para auditoria/envio.",
    });
  }
  if (demandas.contasParadas.length > 0) {
    const topParada = demandas.contasParadas[0];
    planoAcaoDia.push({
      prioridade:
        topParada.guiaVencida25Dias || topParada.prazoFaturamento60hEstourado
          ? "imediata"
          : "alta",
      acao: `Destravar ${demandas.contasParadas.length} conta(s) parada(s)/em risco de prazo (prioridade #${topParada.id}, parada há ${topParada.tempoParadoSetorFormatado})`,
      motivo: "Reduzir risco de perda de prazo contratual (60h Safatle / 25d da alta).",
    });
  }
  if (demandas.atribuidasAoUsuario.length > 0) {
    planoAcaoDia.push({
      prioridade: "alta",
      acao: `Concluir suas ${demandas.atribuidasAoUsuario.length} demanda(s) atribuída(s) em andamento`,
      motivo: "Manter o giro contínuo dos setores e evitar acúmulo na virada de turno.",
    });
  }
  if (demandas.filaSetorPrioritaria.length > 0) {
    planoAcaoDia.push({
      prioridade: "normal",
      acao: `Assumir novas contas da fila prioritária do setor (${resumoNumeros.filaDoMeuSetor} disponível(is))`,
      motivo: "Alimentar a meta diária com contas já prontas para processamento.",
    });
  }

  const metaPrincipal = metas[0];
  let mensagemMeta = "Nenhuma meta mensal cadastrada para seu perfil nesta competência.";
  if (metaPrincipal) {
    const partes: string[] = [];
    if (metaPrincipal.metaQuantidadeContas > 0) {
      partes.push(
        `${metaPrincipal.realizadoQuantidadeContas}/${metaPrincipal.metaQuantidadeContas} contas (${metaPrincipal.percentualQuantidade}%)`
      );
      if (metaPrincipal.faltaQuantidade > 0) {
        partes.push(
          `faltam ${metaPrincipal.faltaQuantidade} conta(s) — ritmo necessário: ${metaPrincipal.ritmoDiarioQtdNecessario}/dia útil`
        );
      }
    }
    if (metaPrincipal.metaValorFaturado > 0) {
      partes.push(
        `${formatarMoedaPtBr(metaPrincipal.realizadoValorFaturado)}/${formatarMoedaPtBr(metaPrincipal.metaValorFaturado)} (${metaPrincipal.percentualValor}%)`
      );
      if (metaPrincipal.faltaValor > 0) {
        partes.push(
          `ritmo de ${formatarMoedaPtBr(metaPrincipal.ritmoDiarioValorNecessario)}/dia útil`
        );
      }
    }
    mensagemMeta = `Meta (${metaPrincipal.setor.toUpperCase()}): ${partes.join(" • ")}.`;
  }

  return {
    manchete,
    resumoReuniao: `Bom dia, ${primeiroNome}. Você possui ${resumoNumeros.minhasAtribuidas} conta(s) sob sua responsabilidade e ${resumoNumeros.filaDoMeuSetor} conta(s) na fila do(s) seu(s) setor(es), com ${formatarMoedaPtBr(resumoNumeros.valorTotalEmRisco)} em contas com alerta de prazo ou devolução.`,
    focoPrincipalHoje:
      planoAcaoDia[0]?.acao ||
      "Manter a fila do setor zerada e acompanhar as metas diárias da competência.",
    alertasCriticos,
    planoAcaoDia,
    mensagemMeta,
  };
}

function construirBriefingDeterministicoConsolidado(
  dados: Omit<RelatorioConsolidadoReuniao, "briefingIa" | "geradoPorIa">
): BriefingIaReuniao {
  const { resumoGeral, porSetor, metasGerais, contasCriticasSemResponsavel } = dados;
  const gargaloSetor = [...porSetor]
    .filter((s) => s.setor !== "enviado_convenio" && s.setor !== "finalizado")
    .sort((a, b) => b.paradasMais24h + b.devolvidasErro - (a.paradasMais24h + a.devolvidasErro))[0];

  const alertasCriticos: string[] = [];
  if (resumoGeral.totalDevolvidasErro > 0) {
    alertasCriticos.push(
      `${resumoGeral.totalDevolvidasErro} conta(s) devolvida(s) com erro exigindo correção na esteira.`
    );
  }
  if (resumoGeral.totalGuiasVencidas25d > 0) {
    alertasCriticos.push(
      `${resumoGeral.totalGuiasVencidas25d} guia(s) acima de 25 dias da alta médica sem envio ao convênio.`
    );
  }
  if (resumoGeral.totalSla60hEstouradas > 0) {
    alertasCriticos.push(
      `${resumoGeral.totalSla60hEstouradas} conta(s) com prazo interno de 60h estourado desde a chegada na Safatle.`
    );
  }
  if (contasCriticasSemResponsavel.length > 0) {
    alertasCriticos.push(
      `${contasCriticasSemResponsavel.length} conta(s) crítica(s) na fila ainda sem responsável atribuído.`
    );
  }

  const planoAcaoDia: BriefingIaReuniao["planoAcaoDia"] = [];
  if (contasCriticasSemResponsavel.length > 0) {
    planoAcaoDia.push({
      prioridade: "imediata",
      acao: `Distribuir na reunião as ${contasCriticasSemResponsavel.length} conta(s) crítica(s) sem responsável`,
      motivo: "Contas paradas ou próximas do vencimento na fila geral precisam de dono definido hoje.",
    });
  }
  if (resumoGeral.totalDevolvidasErro > 0) {
    planoAcaoDia.push({
      prioridade: "imediata",
      acao: `Zerar as ${resumoGeral.totalDevolvidasErro} devolução(ões) de auditoria/erro`,
      motivo: "Retrabalhos bloqueiam faturamento já iniciado e impactam o fechamento da meta.",
    });
  }
  if (gargaloSetor && gargaloSetor.totalContas > 0) {
    planoAcaoDia.push({
      prioridade: "alta",
      acao: `Reforçar o setor ${gargaloSetor.label} (${gargaloSetor.totalContas} conta(s), ${gargaloSetor.paradasMais24h} parada(s) >24h)`,
      motivo: "Principal ponto de retenção atual da esteira de faturamento.",
    });
  }

  const metaGeral = metasGerais[0];
  const mensagemMeta = metaGeral
    ? `Meta da competência: ${metaGeral.realizadoQuantidadeContas}/${metaGeral.metaQuantidadeContas} contas (${metaGeral.percentualQuantidade}%) e ${formatarMoedaPtBr(metaGeral.realizadoValorFaturado)}/${formatarMoedaPtBr(metaGeral.metaValorFaturado)} (${metaGeral.percentualValor}%). Ritmo necessário: ${metaGeral.ritmoDiarioQtdNecessario} contas/dia útil e ${formatarMoedaPtBr(metaGeral.ritmoDiarioValorNecessario)}/dia útil.`
    : `Produção acumulada no mês: ${resumoGeral.totalFaturadasMes} contas faturadas (${formatarMoedaPtBr(resumoGeral.valorFaturadoMes)}).`;

  return {
    manchete: `Reunião Diária da Esteira: ${resumoGeral.totalContasAtivasEsteira} contas ativas (${resumoGeral.totalParadasMais24h} paradas >24h)`,
    resumoReuniao: `A esteira inicia o dia com ${resumoGeral.totalContasAtivasEsteira} conta(s) em fluxo (${formatarMoedaPtBr(resumoGeral.valorAtivoEsteira)}), sendo ${resumoGeral.totalParadasMais24h} parada(s) há >24h e ${formatarMoedaPtBr(resumoGeral.valorEmRiscoPrazo)} em contas com alerta crítico de prazo.`,
    focoPrincipalHoje:
      planoAcaoDia[0]?.acao ||
      "Distribuir a fila geral e acompanhar o ritmo diário de faturamento da equipe.",
    alertasCriticos,
    planoAcaoDia,
    mensagemMeta,
  };
}

async function chamarOpenAiOuGeminiDireto(
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    if (process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim()) {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.OPENAI_API_KEY.trim()}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as any;
        return json?.choices?.[0]?.message?.content || null;
      }
    }

    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
      const apiKey = process.env.GEMINI_API_KEY.trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
        signal: controller.signal,
      });
      if (res.ok) {
        const json = (await res.json()) as any;
        return json?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }
    }
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function gerarBriefingIaComFallback(
  tipo: "individual" | "consolidado",
  resumoSemIa: Record<string, unknown>,
  fallback: BriefingIaReuniao,
  llmCaller?: (params: InvokeParams) => Promise<InvokeResult>
): Promise<{ briefing: BriefingIaReuniao; geradoPorIa: boolean }> {
  const systemPrompt =
    "Você é o Agente Coordenador da Esteira de Faturamento Hospitalar Safatle. " +
    "Redija a pauta objetiva da reunião matinal diária em português do Brasil (pt-BR), " +
    "focando em: (1) demandas prioritárias, (2) contas paradas e prazos críticos (60h Safatle / 25 dias da alta), " +
    "e (3) situação atual da meta mensal e ritmo diário necessário. " +
    "REGRA ESTRITA: NUNCA invente números, valores ou contas. Cite exclusivamente dados presentes no JSON enviado. " +
    "Responda EXCLUSIVAMENTE em JSON válido com as chaves: " +
    "manchete (string), resumoReuniao (string), focoPrincipalHoje (string), alertasCriticos (string[]), " +
    'planoAcaoDia (array de {prioridade: "imediata"|"alta"|"normal", acao: string, motivo: string}), mensagemMeta (string).';

  const userPrompt = `Tipo de relatório: ${tipo}. Dados auditados da esteira:\n${JSON.stringify(resumoSemIa)}`;

  try {
    let rawText: string | null = null;
    if (llmCaller || ENV.forgeApiKey) {
      const caller = llmCaller ?? invokeLLM;
      const result = await caller({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "briefing_reuniao_matinal_esteira",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: [
                "manchete",
                "resumoReuniao",
                "focoPrincipalHoje",
                "alertasCriticos",
                "planoAcaoDia",
                "mensagemMeta",
              ],
              properties: {
                manchete: { type: "string" },
                resumoReuniao: { type: "string" },
                focoPrincipalHoje: { type: "string" },
                alertasCriticos: { type: "array", items: { type: "string" } },
                planoAcaoDia: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["prioridade", "acao", "motivo"],
                    properties: {
                      prioridade: { type: "string", enum: ["imediata", "alta", "normal"] },
                      acao: { type: "string" },
                      motivo: { type: "string" },
                    },
                  },
                },
                mensagemMeta: { type: "string" },
              },
            },
          },
        },
      });
      const content = result.choices?.[0]?.message?.content;
      rawText =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((c) => (c.type === "text" ? c.text : "")).join("")
            : null;
    } else {
      rawText = await chamarOpenAiOuGeminiDireto(systemPrompt, userPrompt);
    }

    if (!rawText) {
      return { briefing: fallback, geradoPorIa: false };
    }

    const limpo = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = briefingIaReuniaoSchema.safeParse(JSON.parse(limpo));
    if (!parsed.success) {
      return { briefing: fallback, geradoPorIa: false };
    }
    return { briefing: parsed.data, geradoPorIa: true };
  } catch (err) {
    logger.warn({
      message: "[FabricaReuniaoMatinal] Fallback determinístico acionado na síntese IA",
      erro: err instanceof Error ? err.message : String(err),
    });
    return { briefing: fallback, geradoPorIa: false };
  }
}

async function carregarContextoBrutoEsteira(
  db: any,
  hospitalIds: readonly number[],
  dataReferencia: string,
  agora: Date,
  setores: readonly string[]
): Promise<ContextoColetadoEsteira> {
  const { competencia, dataIni, dataFim } = intervaloCompetenciaDeData(dataReferencia);
  const filtroHospFc = filtroSqlInNumeros("fc.hospital_estabelecimento_id", hospitalIds);
  const filtroHosp = filtroSqlInNumeros("hospital_estabelecimento_id", hospitalIds);
  const filtroHospId = filtroSqlInNumeros("e.id", hospitalIds);
  const filtroHospPe = filtroSqlInNumeros("pe.estabelecimentoId", hospitalIds);
  const filtroSetorConta = filtroSqlInTextos("fc.setor_atual", setores);
  // A origem operacional do evento, não o setor atual da conta, governa produção.
  const setorEvento = "CASE WHEN acao = 'recepcionado' THEN 'recepcao' WHEN acao = 'xml_importado' THEN 'faturamento' ELSE COALESCE(setor_origem, setor_destino) END";
  const filtroSetorEvento = filtroSqlInTextos(setorEvento, setores);

  const [
    hospitaisRes,
    contasAtivasRes,
    errosAbertosRes,
    resumoMesRes,
    resumoMesHospRes,
    producaoUserRes,
    producaoUserHospRes,
    producaoSetorRes,
    metasRes,
    colaboradoresRes,
    perfisRes,
  ] = await Promise.all([
    db.execute(
      sql`SELECT e.id, e.nome FROM estabelecimentos e WHERE e.ativo = 'sim' AND ${filtroHospId} ORDER BY e.nome`
    ),
    db.execute(sql`
      SELECT
        fc.id,
        fc.hospital_estabelecimento_id as hospitalId,
        COALESCE(e.nome, CONCAT('Hospital #', fc.hospital_estabelecimento_id)) as hospitalNome,
        COALESCE(fc.convenio_nome, c.nome, 'Não informado') as convenioNome,
        fc.nome_paciente as nomePaciente,
        fc.numero_atendimento as numeroAtendimento,
        fc.numero_conta_hospital as numeroContaHospital,
        fc.numero_guia as numeroGuia,
        fc.setor_atual as setorAtual,
        fc.status_setor as statusSetor,
        DATE_FORMAT(fc.entrada_setor_atual_em, '%Y-%m-%d %H:%i:%s') as entradaSetorAtualEm,
        DATE_FORMAT(fc.data_entrada, '%Y-%m-%d') as dataEntrada,
        DATE_FORMAT(fc.data_alta, '%Y-%m-%d') as dataAlta,
        DATE_FORMAT(fc.data_recebimento_safatle, '%Y-%m-%d %H:%i:%s') as dataRecebimentoSafatle,
        fc.responsavel_atual_id as responsavelAtualId,
        fc.responsavel_atual_nome as responsavelAtualNome,
        fc.faturista_id as faturistaId,
        fc.faturista_nome as faturistaNome,
        fc.valor_faturado_inicial as valorFaturadoInicial,
        fc.valor_faturado_final as valorFaturadoFinal,
        fc.qtd_retrabalhos as qtdRetrabalhos,
        fc.ultimo_motivo_retorno as ultimoMotivoRetorno
      FROM fabrica_contas fc
      LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
      LEFT JOIN convenios c ON c.id = fc.convenio_id
      WHERE fc.setor_atual NOT IN ('enviado_convenio', 'finalizado')
        AND ${filtroHospFc}
        AND ${filtroSetorConta}
      ORDER BY fc.entrada_setor_atual_em ASC, fc.id ASC
    `),
    db.execute(sql`
      SELECT
        fabrica_conta_id as contaId,
        COUNT(*) as qtdErros
      FROM fabrica_erros_conta fec
      INNER JOIN fabrica_contas fc ON fc.id = fec.fabrica_conta_id
      WHERE fec.corrigido = 'nao'
        AND ${filtroHospFc}
        AND ${filtroSetorConta}
      GROUP BY fabrica_conta_id
    `),
    db.execute(sql`
      SELECT
        COUNT(*) as totalRecebidas,
        SUM(CASE WHEN setor_atual NOT IN ('recepcao', 'faturamento') THEN 1 ELSE 0 END) as totalFaturadas,
        SUM(CASE WHEN setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as totalEnviadasConvenio,
        COALESCE(SUM(CASE WHEN valor_faturado_final > 0 THEN valor_faturado_final ELSE valor_faturado_inicial END), 0) as valorTotalFaturado
      FROM fabrica_contas fc
      WHERE DATE(fc.data_recebimento_safatle) >= ${dataIni}
        AND DATE(fc.data_recebimento_safatle) <= ${dataFim}
        AND ${filtroHospFc}
        AND ${filtroSetorConta}
    `),
    db.execute(sql`
      SELECT
        fc.hospital_estabelecimento_id as hospitalId,
        fc.setor_atual as setor,
        COUNT(*) as totalRecebidas,
        SUM(CASE WHEN setor_atual NOT IN ('recepcao', 'faturamento') THEN 1 ELSE 0 END) as totalFaturadas,
        SUM(CASE WHEN setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as totalEnviadasConvenio,
        COALESCE(SUM(CASE WHEN valor_faturado_final > 0 THEN valor_faturado_final ELSE valor_faturado_inicial END), 0) as valorTotalFaturado
      FROM fabrica_contas fc
      WHERE DATE(fc.data_recebimento_safatle) >= ${dataIni}
        AND DATE(fc.data_recebimento_safatle) <= ${dataFim}
        AND ${filtroHospFc}
        AND ${filtroSetorConta}
      GROUP BY fc.hospital_estabelecimento_id, fc.setor_atual
    `),
    db.execute(sql`
      SELECT
        usuario_id as usuarioId,
        SUM(CASE WHEN acao = 'recepcionado' THEN 1 ELSE 0 END) as recepcionadas,
        SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN 1 ELSE 0 END) as faturadas,
        COALESCE(SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN valor_movimentado ELSE 0 END), 0) as valorFaturado,
        SUM(CASE WHEN setor_origem = 'auditoria_interna' AND setor_destino IN ('auditoria_externa', 'faturamento') THEN 1 ELSE 0 END) as auditadasInterna,
        SUM(CASE WHEN setor_origem = 'auditoria_externa' AND setor_destino = 'limpeza_prontuario' THEN 1 ELSE 0 END) as auditadasExterna,
        SUM(CASE WHEN acao = 'enviado_convenio' THEN 1 ELSE 0 END) as enviadasConvenio,
        COUNT(DISTINCT fabrica_conta_id) as totalMovimentadas,
        AVG(CASE WHEN duracao_segundos > 0 THEN duracao_segundos ELSE NULL END) as tempoMedioSegundos
      FROM fabrica_historico_fluxo
      WHERE usuario_id IS NOT NULL
        AND DATE(created_at) >= ${dataIni}
        AND DATE(created_at) <= ${dataFim}
        AND ${filtroHosp}
        AND ${filtroSetorEvento}
      GROUP BY usuario_id
    `),
    db.execute(sql`
      SELECT
        usuario_id as usuarioId,
        hospital_estabelecimento_id as hospitalId,
        ${sql.raw(setorEvento)} as setor,
        SUM(CASE WHEN acao = 'recepcionado' THEN 1 ELSE 0 END) as recepcionadas,
        SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN 1 ELSE 0 END) as faturadas,
        COALESCE(SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN valor_movimentado ELSE 0 END), 0) as valorFaturado,
        SUM(CASE WHEN setor_origem = 'auditoria_interna' AND setor_destino IN ('auditoria_externa', 'faturamento') THEN 1 ELSE 0 END) as auditadasInterna,
        SUM(CASE WHEN setor_origem = 'auditoria_externa' AND setor_destino = 'limpeza_prontuario' THEN 1 ELSE 0 END) as auditadasExterna,
        SUM(CASE WHEN acao = 'enviado_convenio' THEN 1 ELSE 0 END) as enviadasConvenio,
        COUNT(DISTINCT fabrica_conta_id) as totalMovimentadas
      FROM fabrica_historico_fluxo
      WHERE usuario_id IS NOT NULL
        AND DATE(created_at) >= ${dataIni}
        AND DATE(created_at) <= ${dataFim}
        AND ${filtroHosp}
        AND ${filtroSetorEvento}
      GROUP BY usuario_id, hospital_estabelecimento_id, ${sql.raw(setorEvento)}
    `),
    db.execute(sql`
      SELECT
        ${sql.raw(setorEvento)} as setor,
        COUNT(DISTINCT fabrica_conta_id) as qtd,
        COALESCE(SUM(valor_movimentado), 0) as valor
      FROM fabrica_historico_fluxo
      WHERE DATE(created_at) >= ${dataIni}
        AND DATE(created_at) <= ${dataFim}
        AND ${filtroHosp}
        AND ${filtroSetorEvento}
      GROUP BY ${sql.raw(setorEvento)}
    `),
    db.execute(sql`
      SELECT
        m.*,
        e.nome as hospitalNome
      FROM fabrica_metas m
      LEFT JOIN estabelecimentos e ON e.id = m.hospital_estabelecimento_id
      WHERE m.competencia = ${competencia}
        AND (${filtroSqlInNumeros("m.hospital_estabelecimento_id", hospitalIds)} OR m.hospital_estabelecimento_id IS NULL)
        AND ${filtroSqlInTextos("m.setor", setores)}
      ORDER BY m.setor, m.usuario_nome
    `),
    db.execute(sql`
      SELECT DISTINCT u.id, u.name, u.email, u.role
      FROM users u
      INNER JOIN permissoesEstabelecimento pe ON pe.userId = u.id
      WHERE pe.podeVisualizar = 'sim'
        AND (pe.estabelecimentoId = ${ESTABELECIMENTO_CENTRAL_SAFATLE} OR ${filtroHospPe})
      ORDER BY COALESCE(u.name, u.email), u.id
    `),
    db.execute(sql`
      SELECT id, usuario_id, usuario_nome, observacao
      FROM fabrica_metas
      WHERE competencia = 'PERFIL'
      ORDER BY id DESC
    `),
  ]);

  const hospitaisMap = new Map<number, string>();
  for (const h of extrairLinhasSql(hospitaisRes)) {
    hospitaisMap.set(Number(h.id), String(h.nome || `Hospital #${h.id}`));
  }

  const errosPorContaMap = new Map<number, number>();
  for (const e of extrairLinhasSql(errosAbertosRes)) {
    errosPorContaMap.set(Number(e.contaId), Number(e.qtdErros) || 0);
  }

  const contasAtivas: ContaDemandaReuniaoItem[] = extrairLinhasSql(contasAtivasRes).map((r: any) => {
    const id = Number(r.id);
    const alertas = calcularAlertasPrazoReuniaoSaoPaulo(
      {
        dataEntrada: r.dataEntrada,
        dataAlta: r.dataAlta,
        dataRecebimentoSafatle: r.dataRecebimentoSafatle,
        entradaSetorAtualEm: r.entradaSetorAtualEm,
        setorAtual: r.setorAtual,
        statusSetor: r.statusSetor,
      },
      agora
    );

    const valorFinal = Number(r.valorFaturadoFinal) || 0;
    const valorInicial = Number(r.valorFaturadoInicial) || 0;
    const valorFaturado = valorFinal > 0 ? valorFinal : valorInicial;
    const errosPendentesQtd = errosPorContaMap.get(id) || 0;
    const statusSetor = String(r.statusSetor || "fila");
    const paradaNoSetor =
      alertas.horasNoSetor >= HORAS_CONTA_PARADA_SETOR_ALERTA ||
      statusSetor === "aguardando_terceiro";
    const paradaCriticaNoSetor =
      alertas.horasNoSetor >= HORAS_CONTA_PARADA_SETOR_CRITICA;

    const categoriaDemanda =
      statusSetor === "devolvido_erro"
        ? "devolvida_erro"
        : paradaNoSetor ||
            alertas.guiaVencida25Dias ||
            alertas.prazoFaturamento60hEstourado
          ? "parada_critica"
          : r.responsavelAtualId
            ? "atribuida_mim"
            : "fila_setor";

    const scoreUrgencia = calcularScoreUrgenciaContaReuniao({
      statusSetor,
      guiaVencida25Dias: alertas.guiaVencida25Dias,
      guiaEmAlertaPreventivo: alertas.guiaEmAlertaPreventivo,
      prazoFaturamento60hEstourado: alertas.prazoFaturamento60hEstourado,
      prazoFaturamento60hEmAlerta: alertas.prazoFaturamento60hEmAlerta,
      paradaCriticaNoSetor,
      paradaNoSetor,
      horasNoSetor: alertas.horasNoSetor,
      errosPendentesQtd,
      valorFaturado,
    });

    return {
      id,
      hospitalEstabelecimentoId: Number(r.hospitalId),
      hospitalNome: String(r.hospitalNome || `Hospital #${r.hospitalId}`),
      convenioNome: String(r.convenioNome || "Não informado"),
      nomePaciente: String(r.nomePaciente || "Paciente não informado"),
      numeroAtendimento: r.numeroAtendimento ? String(r.numeroAtendimento) : null,
      numeroContaHospital: r.numeroContaHospital ? String(r.numeroContaHospital) : null,
      numeroGuia: r.numeroGuia ? String(r.numeroGuia) : null,
      setorAtual: String(r.setorAtual),
      statusSetor,
      responsavelAtualId: r.responsavelAtualId ? Number(r.responsavelAtualId) : null,
      responsavelAtualNome: r.responsavelAtualNome ? String(r.responsavelAtualNome) : null,
      faturistaId: r.faturistaId ? Number(r.faturistaId) : null,
      faturistaNome: r.faturistaNome ? String(r.faturistaNome) : null,
      valorFaturado,
      qtdRetrabalhos: Number(r.qtdRetrabalhos) || 0,
      ultimoMotivoRetorno: r.ultimoMotivoRetorno ? String(r.ultimoMotivoRetorno) : null,
      horasNoSetor: alertas.horasNoSetor,
      diasParadosNoSetor: alertas.diasParadosNoSetor,
      tempoParadoSetorFormatado: alertas.tempoParadoSetorFormatado,
      horasDesdeChegadaSafatle: alertas.horasDesdeChegadaSafatle,
      diasDesdeAlta: alertas.diasDesdeAlta,
      diasRestantesGuia: alertas.diasRestantesGuia,
      prazoFaturamento60hEstourado: alertas.prazoFaturamento60hEstourado,
      prazoFaturamento60hEmAlerta: alertas.prazoFaturamento60hEmAlerta,
      guiaVencida25Dias: alertas.guiaVencida25Dias,
      guiaEmAlertaPreventivo: alertas.guiaEmAlertaPreventivo,
      paradaNoSetor,
      paradaCriticaNoSetor,
      errosPendentesQtd,
      categoriaDemanda,
      scoreUrgencia,
    };
  });

  contasAtivas.sort((a, b) => b.scoreUrgencia - a.scoreUrgencia || a.id - b.id);

  const resumoRow = extrairLinhasSql(resumoMesRes)[0] || {};
  const resumoContasMes = {
    totalRecebidas: Number(resumoRow.totalRecebidas) || 0,
    totalFaturadas: Number(resumoRow.totalFaturadas) || 0,
    totalEnviadasConvenio: Number(resumoRow.totalEnviadasConvenio) || 0,
    valorTotalFaturado: Number(resumoRow.valorTotalFaturado) || 0,
  };

  const resumoContasPorHospitalSetor = new Map<string, ContextoColetadoEsteira["resumoContasMes"]>();
  const resumoContasPorHospital = new Map<number, ContextoColetadoEsteira["resumoContasMes"]>();
  for (const r of extrairLinhasSql(resumoMesHospRes)) {
    const hid = Number(r.hospitalId);
    if (!hid) continue;
    const resumoHospitalSetor = {
      totalRecebidas: Number(r.totalRecebidas) || 0,
      totalFaturadas: Number(r.totalFaturadas) || 0,
      totalEnviadasConvenio: Number(r.totalEnviadasConvenio) || 0,
      valorTotalFaturado: Number(r.valorTotalFaturado) || 0,
    };
    resumoContasPorHospitalSetor.set(`${hid}:${r.setor}`, resumoHospitalSetor);
    resumoContasPorHospital.set(hid, somarResumos([resumoContasPorHospital.get(hid) ?? resumoVazio(), resumoHospitalSetor]));
  }

  const producaoPorUsuario = new Map<number, ProducaoMesUsuarioReuniao>();
  for (const r of extrairLinhasSql(producaoUserRes)) {
    const uid = Number(r.usuarioId);
    if (!uid) continue;
    producaoPorUsuario.set(uid, {
      recepcionadas: Number(r.recepcionadas) || 0,
      faturadas: Number(r.faturadas) || 0,
      valorFaturado: Number(r.valorFaturado) || 0,
      auditadasInterna: Number(r.auditadasInterna) || 0,
      auditadasExterna: Number(r.auditadasExterna) || 0,
      enviadasConvenio: Number(r.enviadasConvenio) || 0,
      totalMovimentadas: Number(r.totalMovimentadas) || 0,
      tempoMedioMinutos: Math.round((Number(r.tempoMedioSegundos) || 0) / 60),
    });
  }

  const producaoPorUsuarioHospital = new Map<string, ProducaoMesUsuarioReuniao>();
  const producaoPorUsuarioHospitalSetor = new Map<string, ProducaoMesUsuarioReuniao>();
  for (const r of extrairLinhasSql(producaoUserHospRes)) {
    const uid = Number(r.usuarioId);
    const hid = Number(r.hospitalId);
    if (!uid || !hid) continue;
    const prodHospitalSetor: ProducaoMesUsuarioReuniao = {
      recepcionadas: Number(r.recepcionadas) || 0,
      faturadas: Number(r.faturadas) || 0,
      valorFaturado: Number(r.valorFaturado) || 0,
      auditadasInterna: Number(r.auditadasInterna) || 0,
      auditadasExterna: Number(r.auditadasExterna) || 0,
      enviadasConvenio: Number(r.enviadasConvenio) || 0,
      totalMovimentadas: Number(r.totalMovimentadas) || 0,
      tempoMedioMinutos: 0,
    };
    producaoPorUsuarioHospitalSetor.set(`${uid}:${hid}:${r.setor}`, prodHospitalSetor);
    const anterior = producaoPorUsuarioHospital.get(`${uid}:${hid}`) ?? producaoVazia();
    producaoPorUsuarioHospital.set(`${uid}:${hid}`, somarProducoes([anterior, prodHospitalSetor]));
  }

  const producaoPorSetorMes = new Map<string, { qtd: number; valor: number }>();
  for (const r of extrairLinhasSql(producaoSetorRes)) {
    const setor = String(r.setor || "");
    if (!setor) continue;
    producaoPorSetorMes.set(setor, {
      qtd: Number(r.qtd) || 0,
      valor: Number(r.valor) || 0,
    });
  }

  const metas: MetaLinhaBruta[] = extrairLinhasSql(metasRes).map((m: any) => ({
    id: Number(m.id),
    competencia: String(m.competencia),
    setor: String(m.setor || "faturamento"),
    usuarioId: m.usuario_id ? Number(m.usuario_id) : null,
    usuarioNome: String(m.usuario_nome || "Equipe Geral do Setor"),
    hospitalEstabelecimentoId: m.hospital_estabelecimento_id
      ? Number(m.hospital_estabelecimento_id)
      : null,
    hospitalNome: String(m.hospitalNome || "Todos os Hospitais"),
    metaQuantidadeContas: Number(m.meta_quantidade_contas) || 0,
    metaValorFaturado: Number(m.meta_valor_faturado) || 0,
    metaSlaHoras: Number(m.meta_sla_horas) || 48,
  }));

  const mapaPerfis = new Map<number, PerfilColaboradorFabrica>();
  for (const p of extrairLinhasSql(perfisRes)) {
    const uid = Number(p.usuario_id);
    if (!uid || mapaPerfis.has(uid)) continue;
    try {
      mapaPerfis.set(
        uid,
        parsePerfilObservacao(p.observacao, uid, p.usuario_nome || `Usuário #${uid}`)
      );
    } catch {
      mapaPerfis.set(uid, {
        usuarioId: uid,
        usuarioNome: String(p.usuario_nome || `Usuário #${uid}`),
        cargoSetor: "Perfil com revisão pendente",
        setoresPermitidos: [],
        hospitaisPermitidos: [],
        verRelatoriosGerenciais: false,
        isGestorFabrica: false,
      });
    }
  }

  const colaboradores: ColaboradorCadastro[] = extrairLinhasSql(colaboradoresRes).map((u: any) => {
    const id = Number(u.id);
    const nome = String(u.name || u.email || `Usuário #${id}`);
    const role = String(u.role || "user");
    const isAdmin = role === "admin";
    const perfil = mapaPerfis.get(id) ?? {
      usuarioId: id,
      usuarioNome: nome,
      cargoSetor: isAdmin ? "Administrador" : "Equipe Operacional",
      setoresPermitidos: [...TODOS_SETORES_OPERACIONAIS],
      hospitaisPermitidos: [],
      verRelatoriosGerenciais: isAdmin,
      isGestorFabrica: isAdmin,
    };
    return {
      id,
      nome,
      email: String(u.email || ""),
      role,
      perfil,
    };
  });

  return {
    agora,
    dataReferencia,
    competencia,
    dataIni,
    dataFim,
    contasAtivas,
    resumoContasMes,
    resumoContasPorHospital,
    resumoContasPorHospitalSetor,
    producaoPorUsuario,
    producaoPorUsuarioHospital,
    producaoPorUsuarioHospitalSetor,
    producaoPorSetorMes,
    metas,
    colaboradores,
    hospitaisMap,
  };
}

function setoresDaMeta(setor: string, permitidos: readonly string[]): string[] {
  // Grupo compartilhado de Limpeza/Recursos continua limitado aos setores efetivos.
  const grupo = ["limpeza_prontuario", "recursos", "enviado_convenio", "finalizado"].includes(setor)
    ? ["limpeza_prontuario", "recursos", "enviado_convenio", "finalizado"] : [setor];
  return grupo.filter((s) => permitidos.includes(s));
}

function calcularMetasParaUsuario(params: {
  usuarioId: number;
  setoresPermitidos: readonly string[];
  hospitalIdsEscopo: readonly number[];
  metas: readonly MetaLinhaBruta[];
  producaoMes: ProducaoMesUsuarioReuniao;
  producaoPorUsuarioHospital?: Map<string, ProducaoMesUsuarioReuniao>;
  resumoContasMes: ContextoColetadoEsteira["resumoContasMes"];
  resumoContasPorHospital?: Map<number, ContextoColetadoEsteira["resumoContasMes"]>;
  resumoContasPorHospitalSetor: Map<string, ContextoColetadoEsteira["resumoContasMes"]>;
  calendario: ReturnType<typeof calcularDiasUteisCompetencia>;
}): MetaUsuarioReuniao[] {
  const setoresSet = new Set(params.setoresPermitidos);
  const hospSet = new Set(params.hospitalIdsEscopo);

  const elegiveis = params.metas.filter((m) => {
    const hospitalOk =
      m.hospitalEstabelecimentoId === null || hospSet.has(m.hospitalEstabelecimentoId);
    if (!hospitalOk || !setoresSet.has(m.setor)) return false;
    if (m.usuarioId === params.usuarioId) return true;
    return m.usuarioId === null && setoresSet.has(m.setor);
  });

  // Prioriza metas individuais primeiro, depois metas gerais do setor.
  const ordenadas = [...elegiveis].sort((a, b) => {
    const indA = a.usuarioId === params.usuarioId ? 0 : 1;
    const indB = b.usuarioId === params.usuarioId ? 0 : 1;
    return indA - indB || b.id - a.id;
  });

  return ordenadas.map((m) => {
    const individual = m.usuarioId === params.usuarioId;
    const prodUsuarioScoped =
      individual && m.hospitalEstabelecimentoId !== null
        ? (params.producaoPorUsuarioHospital?.get(`${params.usuarioId}:${m.hospitalEstabelecimentoId}`) ?? producaoVazia())
        : params.producaoMes;
    const hospitaisMeta = m.hospitalEstabelecimentoId === null ? params.hospitalIdsEscopo : [m.hospitalEstabelecimentoId];
    const resumoScoped = somarResumos(hospitaisMeta.flatMap((h) => setoresDaMeta(m.setor, params.setoresPermitidos).map((setor) =>
      params.resumoContasPorHospitalSetor.get(`${h}:${setor}`) ?? resumoVazio()
    )));

    const realizado = individual
      ? selecionarRealizadoPorSetorUsuario(m.setor, prodUsuarioScoped)
      : {
          qtd:
            m.setor === "recepcao"
              ? resumoScoped.totalRecebidas
              : m.setor === "enviado_convenio" || m.setor === "limpeza_prontuario"
                ? resumoScoped.totalEnviadasConvenio
                : resumoScoped.totalFaturadas,
          valor: resumoScoped.valorTotalFaturado,
        };

    const avaliacao = avaliarRitmoMeta({
      metaQuantidadeContas: m.metaQuantidadeContas,
      realizadoQuantidadeContas: realizado.qtd,
      metaValorFaturado: m.metaValorFaturado,
      realizadoValorFaturado: realizado.valor,
      calendario: params.calendario,
    });

    return {
      metaId: m.id,
      setor: m.setor,
      hospitalEstabelecimentoId: m.hospitalEstabelecimentoId,
      hospitalNome: m.hospitalEstabelecimentoId === null ? "Escopo hospitalar autorizado" : m.hospitalNome,
      individual,
      usuarioId: m.usuarioId,
      usuarioNome: m.usuarioNome,
      metaQuantidadeContas: m.metaQuantidadeContas,
      realizadoQuantidadeContas: realizado.qtd,
      metaValorFaturado: m.metaValorFaturado,
      realizadoValorFaturado: realizado.valor,
      metaSlaHoras: m.metaSlaHoras,
      ...avaliacao,
    };
  });
}

function construirDadosIndividual(params: {
  contexto: ContextoColetadoEsteira;
  usuarioId: number;
  usuarioNome: string;
  usuarioEmail: string;
  cargoSetor: string;
  setoresPermitidos: readonly SetorOperacionalFabrica[];
  hospitaisEscopoIds: readonly number[];
  origemGeracao: "cron_0730" | "manual" | "tempo_real";
}): Omit<RelatorioIndividualReuniao, "briefingIa" | "geradoPorIa"> {
  const { contexto, usuarioId, setoresPermitidos, hospitaisEscopoIds } = params;
  const setoresConsulta = new Set<string>(setoresConsultaDoPerfil(setoresPermitidos));
  const hospitaisSet = new Set<number>(hospitaisEscopoIds);

  const contasNoEscopo = contexto.contasAtivas.filter(
    (c) => hospitaisSet.has(c.hospitalEstabelecimentoId) && setoresConsulta.has(c.setorAtual)
  );

  const minhasContas = contasNoEscopo.filter(
    (c) =>
      c.responsavelAtualId === usuarioId ||
      (c.responsavelAtualId === null &&
        c.statusSetor === "devolvido_erro" &&
        c.faturistaId === usuarioId &&
        c.setorAtual === "faturamento")
  );

  const minhasContasIds = new Set(minhasContas.map((c) => c.id));
  const filaDoSetor = contasNoEscopo.filter(
    (c) => c.responsavelAtualId === null && !minhasContasIds.has(c.id)
  );

  const contasRelevantesUsuario = [
    ...minhasContas,
    ...filaDoSetor,
  ];

  const devolvidasErro = contasRelevantesUsuario.filter(
    (c) => c.statusSetor === "devolvido_erro" || c.errosPendentesQtd > 0
  );

  const contasParadas = contasRelevantesUsuario.filter(
    (c) =>
      c.paradaNoSetor ||
      c.prazoFaturamento60hEstourado ||
      c.prazoFaturamento60hEmAlerta ||
      c.guiaVencida25Dias ||
      c.guiaEmAlertaPreventivo
  );

  const unicasRelevantes = new Map<number, ContaDemandaReuniaoItem>();
  for (const c of contasRelevantesUsuario) {
    unicasRelevantes.set(c.id, c);
  }
  const listaUnica = [...unicasRelevantes.values()];

  const valorTotalEmRisco = listaUnica
    .filter(
      (c) =>
        c.statusSetor === "devolvido_erro" ||
        c.paradaNoSetor ||
        c.prazoFaturamento60hEstourado ||
        c.guiaVencida25Dias
    )
    .reduce((acc, c) => acc + c.valorFaturado, 0);

  const errosPendentesCorrecao = listaUnica.reduce(
    (acc, c) => acc + (c.errosPendentesQtd || 0),
    0
  );

  const producaoMes = contexto.producaoPorUsuario.get(usuarioId) ?? producaoVazia();
  const calendario = calcularDiasUteisCompetencia(
    contexto.competencia,
    contexto.dataReferencia
  );
  const metas = calcularMetasParaUsuario({
    usuarioId,
    setoresPermitidos,
    hospitalIdsEscopo: hospitaisEscopoIds,
    metas: contexto.metas,
    producaoMes,
    producaoPorUsuarioHospital: contexto.producaoPorUsuarioHospital,
    resumoContasMes: contexto.resumoContasMes,
    resumoContasPorHospital: contexto.resumoContasPorHospital,
    resumoContasPorHospitalSetor: contexto.resumoContasPorHospitalSetor,
    calendario,
  });

  return {
    dataReferencia: contexto.dataReferencia,
    competencia: contexto.competencia,
    geradoEmIso: contexto.agora.toISOString(),
    origemGeracao: params.origemGeracao,
    usuarioId,
    usuarioNome: params.usuarioNome,
    usuarioEmail: params.usuarioEmail,
    cargoSetor: params.cargoSetor,
    setoresPermitidos: [...setoresPermitidos],
    hospitaisEscopoIds: [...hospitaisEscopoIds],
    calendario,
    resumoNumeros: {
      totalDemandasAtivas: listaUnica.length,
      minhasAtribuidas: minhasContas.length,
      filaDoMeuSetor: filaDoSetor.length,
      devolvidasComErro: devolvidasErro.length,
      contasParadasMais24h: contasRelevantesUsuario.filter((c) => c.paradaNoSetor).length,
      contasParadasMais48h: contasRelevantesUsuario.filter((c) => c.paradaCriticaNoSetor).length,
      sla60hEstouradas: contasRelevantesUsuario.filter((c) => c.prazoFaturamento60hEstourado).length,
      sla60hAlerta: contasRelevantesUsuario.filter((c) => c.prazoFaturamento60hEmAlerta).length,
      guiasVencidas25d: contasRelevantesUsuario.filter((c) => c.guiaVencida25Dias).length,
      guiasAlerta20d: contasRelevantesUsuario.filter((c) => c.guiaEmAlertaPreventivo).length,
      valorTotalEmRisco: Number(valorTotalEmRisco.toFixed(2)),
      errosPendentesCorrecao,
    },
    producaoMes,
    metas,
    demandas: {
      atribuidasAoUsuario: minhasContas.slice(0, 60),
      devolvidasErro: devolvidasErro.slice(0, 40),
      contasParadas: contasParadas.slice(0, 60),
      filaSetorPrioritaria: filaDoSetor.slice(0, 40),
    },
  };
}

function construirDadosConsolidado(params: {
  contexto: ContextoColetadoEsteira;
  hospitaisEscopoIds: readonly number[];
  setoresEscopo: readonly string[];
  origemGeracao: "cron_0730" | "manual" | "tempo_real";
}): Omit<RelatorioConsolidadoReuniao, "briefingIa" | "geradoPorIa"> {
  const { contexto, hospitaisEscopoIds, setoresEscopo } = params;
  const hospSet = new Set(hospitaisEscopoIds);
  const setoresSet = new Set(setoresEscopo);

  const contasEscopo = contexto.contasAtivas.filter(
    (c) => hospSet.has(c.hospitalEstabelecimentoId) && setoresSet.has(c.setorAtual)
  );

  const porSetor: ResumoSetorReuniao[] = [];
  for (const setor of fabricaSetorEnum) {
    if (setor === "enviado_convenio" || setor === "finalizado") continue;
    if (!setoresSet.has(setor)) continue;
    const doSetor = contasEscopo.filter((c) => c.setorAtual === setor);
    const totalHoras = doSetor.reduce((acc, c) => acc + c.horasNoSetor, 0);
    porSetor.push({
      setor,
      label: SETORES_LABELS_REUNIAO[setor] || setor,
      totalContas: doSetor.length,
      emFila: doSetor.filter((c) => c.statusSetor === "fila").length,
      emAndamento: doSetor.filter((c) => c.statusSetor === "em_andamento").length,
      devolvidasErro: doSetor.filter((c) => c.statusSetor === "devolvido_erro").length,
      paradasMais24h: doSetor.filter((c) => c.paradaNoSetor).length,
      paradasMais48h: doSetor.filter((c) => c.paradaCriticaNoSetor).length,
      sla60hEstouradas: doSetor.filter((c) => c.prazoFaturamento60hEstourado).length,
      guiasVencidas25d: doSetor.filter((c) => c.guiaVencida25Dias).length,
      valorTotal: Number(doSetor.reduce((acc, c) => acc + c.valorFaturado, 0).toFixed(2)),
      mediaHorasNoSetor: doSetor.length > 0 ? Math.round(totalHoras / doSetor.length) : 0,
    });
  }

  const calendario = calcularDiasUteisCompetencia(
    contexto.competencia,
    contexto.dataReferencia
  );

  const colabsElegiveis = contexto.colaboradores.filter((c) =>
    c.perfil.hospitaisPermitidos.some((h) => hospSet.has(h)) &&
    c.perfil.setoresPermitidos.some((setor) => setoresSet.has(setor))
  );
  const metasGerais: MetaUsuarioReuniao[] = contexto.metas
    .filter(
      (m) =>
        setoresSet.has(m.setor) &&
        (m.hospitalEstabelecimentoId === null || hospSet.has(m.hospitalEstabelecimentoId)) &&
        (m.usuarioId === null || colabsElegiveis.some((c) => c.id === m.usuarioId &&
          setoresConsultaDoPerfil(c.perfil.setoresPermitidos).some((s) => s === m.setor) &&
          (m.hospitalEstabelecimentoId === null || c.perfil.hospitaisPermitidos.includes(m.hospitalEstabelecimentoId))))
    )
    .map((m) => {
      const colabMeta = colabsElegiveis.find((c) => c.id === m.usuarioId);
      const prodUser = colabMeta
        ? producaoUsuarioNoEscopo(contexto, colabMeta.id,
            colabMeta.perfil.hospitaisPermitidos.filter((h) => m.hospitalEstabelecimentoId === null || h === m.hospitalEstabelecimentoId),
            setoresConsultaDoPerfil(colabMeta.perfil.setoresPermitidos).filter((s) => setoresSet.has(s)))
        : null;
      const resumoScoped = resumoNoEscopo(contexto,
        m.hospitalEstabelecimentoId === null ? hospitaisEscopoIds : [m.hospitalEstabelecimentoId],
        setoresDaMeta(m.setor, setoresEscopo));
      const realizado = prodUser
        ? selecionarRealizadoPorSetorUsuario(m.setor, prodUser)
        : {
            qtd:
              m.setor === "recepcao"
                ? resumoScoped.totalRecebidas
                : m.setor === "enviado_convenio" || m.setor === "limpeza_prontuario"
                  ? resumoScoped.totalEnviadasConvenio
                  : resumoScoped.totalFaturadas,
            valor: resumoScoped.valorTotalFaturado,
          };

      const avaliacao = avaliarRitmoMeta({
        metaQuantidadeContas: m.metaQuantidadeContas,
        realizadoQuantidadeContas: realizado.qtd,
        metaValorFaturado: m.metaValorFaturado,
        realizadoValorFaturado: realizado.valor,
        calendario,
      });

      return {
        metaId: m.id,
        setor: m.setor,
        hospitalEstabelecimentoId: m.hospitalEstabelecimentoId,
        hospitalNome: m.hospitalEstabelecimentoId === null ? "Escopo hospitalar autorizado" : m.hospitalNome,
        individual: m.usuarioId !== null,
        usuarioId: m.usuarioId,
        usuarioNome: m.usuarioNome,
        metaQuantidadeContas: m.metaQuantidadeContas,
        realizadoQuantidadeContas: realizado.qtd,
        metaValorFaturado: m.metaValorFaturado,
        realizadoValorFaturado: realizado.valor,
        metaSlaHoras: m.metaSlaHoras,
        ...avaliacao,
      };
    });

  const colaboradoresResumo: ResumoColaboradorNaReuniao[] = [];
  for (const colab of colabsElegiveis) {
    if (colab.perfil.setoresPermitidos.length === 0) continue;
    const setoresColab = new Set<string>(setoresConsultaDoPerfil(colab.perfil.setoresPermitidos).filter((s) => setoresSet.has(s)));
    if (!setoresColab.size) continue;
    const hospColab = new Set(colab.perfil.hospitaisPermitidos.filter((h) => hospSet.has(h)));

    if (hospColab.size === 0) continue;

    const contasDoColab = contasEscopo.filter(
      (c) =>
        hospColab.has(c.hospitalEstabelecimentoId) &&
        setoresColab.has(c.setorAtual) &&
        c.responsavelAtualId === colab.id
    );
    const filaSetorColab = contasEscopo.filter(
      (c) =>
        hospColab.has(c.hospitalEstabelecimentoId) &&
        setoresColab.has(c.setorAtual) &&
        c.responsavelAtualId === null
    );
    const prod = producaoUsuarioNoEscopo(contexto, colab.id, [...hospColab], [...setoresColab]);
    const prodPorHospital = new Map([...hospColab].map((h) => [`${colab.id}:${h}`, producaoUsuarioNoEscopo(contexto, colab.id, [h], [...setoresColab])]));
    const metasColab = calcularMetasParaUsuario({
      usuarioId: colab.id,
      setoresPermitidos: [...setoresColab],
      hospitalIdsEscopo: [...hospColab],
      metas: contexto.metas,
      producaoMes: prod,
      producaoPorUsuarioHospital: prodPorHospital,
      resumoContasMes: resumoNoEscopo(contexto, [...hospColab], [...setoresColab]),
      resumoContasPorHospital: new Map([...hospColab].map((h) => [h, resumoNoEscopo(contexto, [h], [...setoresColab])])),
      resumoContasPorHospitalSetor: contexto.resumoContasPorHospitalSetor,
      calendario,
    });
    const metaPrincipal = metasColab[0] || null;
    const devolvidasErro = contasDoColab.filter((c) => c.statusSetor === "devolvido_erro").length;
    const contasParadas = contasDoColab.filter((c) => c.paradaNoSetor).length;
    const alertasPrazoCriticos = contasDoColab.filter(
      (c) => c.guiaVencida25Dias || c.prazoFaturamento60hEstourado
    ).length;

    const setorPrimario = [...setoresColab][0];
    const prodPrincipal = selecionarRealizadoPorSetorUsuario(setorPrimario, prod);

    const partesPauta: string[] = [
      `${contasDoColab.length} em posse`,
      `${filaSetorColab.length} na fila do setor`,
    ];
    if (devolvidasErro > 0) partesPauta.push(`${devolvidasErro} devolvida(s) c/ erro`);
    if (contasParadas > 0) partesPauta.push(`${contasParadas} parada(s) >24h`);
    if (metaPrincipal) {
      partesPauta.push(
        `Meta ${metaPrincipal.percentualQuantidade}% (${metaPrincipal.realizadoQuantidadeContas}/${metaPrincipal.metaQuantidadeContas})`
      );
    }

    colaboradoresResumo.push({
      usuarioId: colab.id,
      hospitaisEscopoIds: [...hospColab],
      usuarioNome: colab.nome,
      usuarioEmail: colab.email,
      cargoSetor: colab.perfil.cargoSetor,
      setoresPermitidos: [...setoresColab],
      demandasAtribuidas: contasDoColab.length,
      filaDisponivelSetor: filaSetorColab.length,
      devolvidasErro,
      contasParadas,
      alertasPrazoCriticos,
      produzidoContasMes: prodPrincipal.qtd,
      produzidoValorMes: prodPrincipal.valor,
      metaPrincipal,
      topContasCriticas: contasDoColab.slice(0, 5),
      pautaResumo: partesPauta.join(" • "),
    });
  }

  colaboradoresResumo.sort(
    (a, b) =>
      b.devolvidasErro +
      b.alertasPrazoCriticos +
      b.contasParadas -
      (a.devolvidasErro + a.alertasPrazoCriticos + a.contasParadas) ||
      b.demandasAtribuidas - a.demandasAtribuidas ||
      a.usuarioNome.localeCompare(b.usuarioNome)
  );

  const contasCriticasSemResponsavel = contasEscopo
    .filter(
      (c) =>
        c.responsavelAtualId === null &&
        (c.statusSetor === "devolvido_erro" ||
          c.paradaNoSetor ||
          c.guiaVencida25Dias ||
          c.prazoFaturamento60hEstourado)
    )
    .slice(0, 30);

  const topContasParadasGeral = contasEscopo
    .filter(
      (c) =>
        c.paradaNoSetor ||
        c.statusSetor === "devolvido_erro" ||
        c.guiaVencida25Dias ||
        c.prazoFaturamento60hEstourado
    )
    .slice(0, 60);

  const valorEmRiscoPrazo = contasEscopo
    .filter(
      (c) =>
        c.statusSetor === "devolvido_erro" ||
        c.paradaNoSetor ||
        c.guiaVencida25Dias ||
        c.prazoFaturamento60hEstourado
    )
    .reduce((acc, c) => acc + c.valorFaturado, 0);

  return {
    dataReferencia: contexto.dataReferencia,
    competencia: contexto.competencia,
    geradoEmIso: contexto.agora.toISOString(),
    origemGeracao: params.origemGeracao,
    hospitaisEscopoIds: [...hospitaisEscopoIds],
    setoresEscopo: [...setoresEscopo],
    calendario,
    resumoGeral: {
      totalContasAtivasEsteira: contasEscopo.length,
      valorAtivoEsteira: Number(
        contasEscopo.reduce((acc, c) => acc + c.valorFaturado, 0).toFixed(2)
      ),
      totalFilaSemResponsavel: contasEscopo.filter((c) => c.responsavelAtualId === null).length,
      totalDevolvidasErro: contasEscopo.filter((c) => c.statusSetor === "devolvido_erro").length,
      totalParadasMais24h: contasEscopo.filter((c) => c.paradaNoSetor).length,
      totalParadasMais48h: contasEscopo.filter((c) => c.paradaCriticaNoSetor).length,
      totalSla60hEstouradas: contasEscopo.filter((c) => c.prazoFaturamento60hEstourado).length,
      totalGuiasVencidas25d: contasEscopo.filter((c) => c.guiaVencida25Dias).length,
      valorEmRiscoPrazo: Number(valorEmRiscoPrazo.toFixed(2)),
      totalFaturadasMes: contexto.resumoContasMes.totalFaturadas,
      valorFaturadoMes: contexto.resumoContasMes.valorTotalFaturado,
      totalEnviadasMes: contexto.resumoContasMes.totalEnviadasConvenio,
    },
    porSetor,
    metasGerais,
    colaboradores: colaboradoresResumo,
    contasCriticasSemResponsavel,
    topContasParadasGeral,
  };
}

async function buscarSnapshotSalvo<T extends RelatorioIndividualReuniao | RelatorioConsolidadoReuniao>(
  db: any,
  params: {
    dataReferencia: string;
    escopoTipo: "individual" | "consolidado";
    usuarioId: number;
    escopoHash: string;
    hospitalIds: readonly number[];
    setores: readonly string[];
  }
): Promise<{ payload: T; tabelaDisponivel: boolean } | null> {
  const chaveMem = `${params.dataReferencia}:${params.escopoTipo}:${params.usuarioId}:${params.escopoHash}`;
  try {
    const rows = await db
      .select()
      .from(fabricaReunioesMatinais)
      .where(
        and(
          eq(fabricaReunioesMatinais.dataReferencia, params.dataReferencia),
          eq(fabricaReunioesMatinais.escopoTipo, params.escopoTipo),
          eq(fabricaReunioesMatinais.usuarioId, params.usuarioId),
          eq(fabricaReunioesMatinais.escopoHash, params.escopoHash)
        )
      )
      .limit(1);
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.payloadJson) {
      const payload =
        typeof rows[0].payloadJson === "string"
          ? (JSON.parse(rows[0].payloadJson) as T)
          : (rows[0].payloadJson as T);
      const row = rows[0];
      if (row.dataReferencia !== params.dataReferencia || row.escopoTipo !== params.escopoTipo ||
          row.usuarioId !== params.usuarioId || row.escopoHash !== params.escopoHash ||
          !snapshotNoEscopo(payload, params)) return null;
      return { payload, tabelaDisponivel: true };
    }
    return null;
  } catch (err) {
    if (erroTabelaReuniaoAusente(err)) {
      const mem = cacheMemoriaReunioes.get(chaveMem);
      return mem && snapshotNoEscopo(mem.payload, params) ? { payload: mem.payload as T, tabelaDisponivel: false } : null;
    }
    logger.warn({
      message: "[FabricaReuniaoMatinal] Erro ao ler snapshot persistido",
      erro: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

async function salvarSnapshotReuniao(
  db: any,
  params: {
    dataReferencia: string;
    competencia: string;
    escopoTipo: "individual" | "consolidado";
    usuarioId: number;
    escopoHash: string;
    origemGeracao: string;
    geradoPorIa: boolean;
    payload: RelatorioIndividualReuniao | RelatorioConsolidadoReuniao;
  }
): Promise<boolean> {
  const chaveMem = `${params.dataReferencia}:${params.escopoTipo}:${params.usuarioId}:${params.escopoHash}`;
  cacheMemoriaReunioes.set(chaveMem, {
    payload: params.payload,
    createdAtIso: new Date().toISOString(),
  });

  try {
    await db
      .insert(fabricaReunioesMatinais)
      .values({
        dataReferencia: params.dataReferencia,
        competencia: params.competencia,
        escopoTipo: params.escopoTipo,
        usuarioId: params.usuarioId,
        escopoHash: params.escopoHash,
        origemGeracao: params.origemGeracao,
        geradoPorIa: params.geradoPorIa ? 1 : 0,
        payloadJson: params.payload,
      })
      .onDuplicateKeyUpdate({
        set: {
          origemGeracao: params.origemGeracao,
          geradoPorIa: params.geradoPorIa ? 1 : 0,
          payloadJson: params.payload,
        },
      });
    return true;
  } catch (err) {
    if (erroTabelaReuniaoAusente(err)) {
      return false;
    }
    logger.warn({
      message: "[FabricaReuniaoMatinal] Falha ao gravar snapshot em banco",
      erro: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function listarDatasHistoricoReuniao(
  db: any,
  escopoTipo: "individual" | "consolidado",
  usuarioId: number,
  escopoHash: string
): Promise<string[]> {
  try {
    const rows = await db
      .select({ dataReferencia: fabricaReunioesMatinais.dataReferencia })
      .from(fabricaReunioesMatinais)
      .where(
        and(
          eq(fabricaReunioesMatinais.escopoTipo, escopoTipo),
          eq(fabricaReunioesMatinais.usuarioId, usuarioId),
          eq(fabricaReunioesMatinais.escopoHash, escopoHash)
        )
      )
      .orderBy(desc(fabricaReunioesMatinais.dataReferencia))
      .limit(20);
    return [...new Set<string>((rows || []).map((r: any) => String(r.dataReferencia)))];
  } catch {
    return [...cacheMemoriaReunioes.keys()]
      .filter((key) => key.endsWith(`:${escopoTipo}:${usuarioId}:${escopoHash}`))
      .map((key) => key.slice(0, 10)).sort().reverse().slice(0, 20);
  }
}

export async function obterReuniaoMatinalIndividual(params: {
  usuario: UsuarioHospital & { name?: string | null; email?: string | null };
  targetUsuarioId?: number;
  hospitalEstabelecimentoId?: number;
  dataReferencia?: string;
  forcarRegeracao?: boolean;
  origemGeracao?: "cron_0730" | "manual" | "tempo_real";
  deps?: FabricaReuniaoDeps;
}): Promise<{
  relatorio: RelatorioIndividualReuniao;
  datasDisponiveis: string[];
  persistidoEmBanco: boolean;
}> {
  const agora = params.deps?.agora ?? new Date();
  const dataReferencia = validarReferenciaReuniao(params.dataReferencia, agora, Boolean(params.forcarRegeracao));
  const solicitante = params.usuario;
  await exigirAcessoFabrica(solicitante);
  const hospitalIdsSolicitante = await resolverHospitaisAutorizados(
    solicitante,
    params.hospitalEstabelecimentoId,
    "visualizar"
  );

  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Banco de dados indisponível para a Reunião Matinal.",
    });
  }

  const perfilSolicitante = await obterPerfilPersonalizadoColaborador(
    db,
    solicitante,
    solicitante.name || solicitante.email || `Usuário #${solicitante.id}`
  );

  const targetId = params.targetUsuarioId ?? solicitante.id;
  const ehOutroUsuario = targetId !== solicitante.id;

  const escopoSolicitante = await resolverEscopoLeituraFabrica(db, solicitante, hospitalIdsSolicitante);
  const usuarioAlvoObj: UsuarioHospital = { id: targetId, role: ehOutroUsuario ? "user" : solicitante.role };
  const escopoAlvo = ehOutroUsuario
    ? await resolverEscopoUsuarioReuniao(db, usuarioAlvoObj, escopoSolicitante.hospitais)
    : escopoSolicitante;
  const setoresConsultaEfetivos = escopoAlvo.setores.filter((s) => escopoSolicitante.setores.some((permitido) => permitido === s));
  const setoresEfetivos = TODOS_SETORES_OPERACIONAIS.filter((s) => setoresConsultaEfetivos.includes(s));
  const hospitaisEfetivos = escopoAlvo.hospitais.filter((h) => escopoSolicitante.hospitais.includes(h));
  exigirEscopoReuniao(hospitaisEfetivos, setoresConsultaEfetivos);
  if (ehOutroUsuario) await exigirGestaoReuniao(solicitante, perfilSolicitante, hospitaisEfetivos);

  const escopoHash = calcularHashEscopo(
    "individual",
    targetId,
    hospitaisEfetivos,
    setoresConsultaEfetivos
  );

  if (!params.forcarRegeracao) {
    const salvo = await buscarSnapshotSalvo<RelatorioIndividualReuniao>(db, {
      dataReferencia,
      escopoTipo: "individual",
      usuarioId: targetId,
      escopoHash,
      hospitalIds: hospitaisEfetivos,
      setores: setoresConsultaEfetivos,
    });
    if (salvo) {
      const datasDisponiveis = await listarDatasHistoricoReuniao(
        db,
        "individual",
        targetId, escopoHash
      );
      return {
        relatorio: salvo.payload,
        datasDisponiveis: [...new Set([dataReferencia, ...datasDisponiveis])].sort().reverse(),
        persistidoEmBanco: salvo.tabelaDisponivel,
      };
    }
  }

  exigirGeracaoAtual(dataReferencia, agora);
  const contexto = await carregarContextoBrutoEsteira(db, hospitaisEfetivos, dataReferencia, agora, setoresConsultaEfetivos);
  const colabAlvo = contexto.colaboradores.find((c) => c.id === targetId);
  const perfilAlvo = ehOutroUsuario ? await obterPerfilPersonalizadoColaborador(db, usuarioAlvoObj) : perfilSolicitante;
  const base = construirDadosIndividual({
    contexto,
    usuarioId: targetId,
    usuarioNome:
      colabAlvo?.nome ||
      (ehOutroUsuario ? `Usuário #${targetId}` : solicitante.name || solicitante.email || `Usuário #${targetId}`),
    usuarioEmail: colabAlvo?.email || (ehOutroUsuario ? "" : solicitante.email || ""),
    cargoSetor: perfilAlvo?.cargoSetor || "Equipe Operacional",
    setoresPermitidos: setoresEfetivos,
    hospitaisEscopoIds: hospitaisEfetivos,
    origemGeracao: params.origemGeracao ?? "tempo_real",
  });

  const fallback = construirBriefingDeterministicoIndividual(base);
  const { briefing, geradoPorIa } = await gerarBriefingIaComFallback(
    "individual",
    agregadosSegurosIndividual(base),
    fallback,
    params.deps?.llmCaller
  );

  const relatorio: RelatorioIndividualReuniao = {
    ...base,
    briefingIa: briefing,
    geradoPorIa,
  };

  const persistidoEmBanco = await salvarSnapshotReuniao(db, {
    dataReferencia,
    competencia: relatorio.competencia,
    escopoTipo: "individual",
    usuarioId: targetId,
    escopoHash,
    origemGeracao: relatorio.origemGeracao,
    geradoPorIa,
    payload: relatorio,
  });

  const datasDisponiveis = await listarDatasHistoricoReuniao(db, "individual", targetId, escopoHash);

  return {
    relatorio,
    datasDisponiveis: [...new Set([dataReferencia, ...datasDisponiveis])].sort().reverse(),
    persistidoEmBanco,
  };
}

export async function obterReuniaoMatinalConsolidada(params: {
  usuario: UsuarioHospital & { name?: string | null; email?: string | null };
  hospitalEstabelecimentoId?: number;
  dataReferencia?: string;
  forcarRegeracao?: boolean;
  origemGeracao?: "cron_0730" | "manual" | "tempo_real";
  deps?: FabricaReuniaoDeps;
}): Promise<{
  relatorio: RelatorioConsolidadoReuniao;
  datasDisponiveis: string[];
  persistidoEmBanco: boolean;
}> {
  const agora = params.deps?.agora ?? new Date();
  const dataReferencia = validarReferenciaReuniao(params.dataReferencia, agora, Boolean(params.forcarRegeracao));
  const usuario = params.usuario;

  await exigirAcessoFabrica(usuario);
  const hospitalIds = await resolverHospitaisAutorizados(
    usuario,
    params.hospitalEstabelecimentoId,
    "visualizar"
  );

  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Banco de dados indisponível para a Reunião Matinal.",
    });
  }

  const perfilCustom = await obterPerfilPersonalizadoColaborador(db, usuario);
  const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds);
  exigirEscopoReuniao(escopo.hospitais, escopo.setores);
  await exigirGestaoReuniao(usuario, perfilCustom, escopo.hospitais);
  const escopoHash = calcularHashEscopo(
    "consolidado",
    usuario.id,
    escopo.hospitais,
    escopo.setores
  );

  if (!params.forcarRegeracao) {
    const salvo = await buscarSnapshotSalvo<RelatorioConsolidadoReuniao>(db, {
      dataReferencia,
      escopoTipo: "consolidado",
      usuarioId: usuario.id,
      escopoHash,
      hospitalIds: escopo.hospitais,
      setores: escopo.setores,
    });
    if (salvo && await snapshotColaboradoresAindaAutorizados(db, salvo.payload, escopo)) {
      const datasDisponiveis = await listarDatasHistoricoReuniao(
        db,
        "consolidado",
        usuario.id, escopoHash
      );
      return {
        relatorio: salvo.payload,
        datasDisponiveis: [...new Set([dataReferencia, ...datasDisponiveis])].sort().reverse(),
        persistidoEmBanco: salvo.tabelaDisponivel,
      };
    }
  }

  exigirGeracaoAtual(dataReferencia, agora);
  const contexto = await carregarContextoBrutoEsteira(
    db,
    escopo.hospitais,
    dataReferencia,
    agora,
    escopo.setores
  );
  await restringirColaboradoresAutoritativos(db, contexto, escopo);

  const base = construirDadosConsolidado({
    contexto,
    hospitaisEscopoIds: escopo.hospitais,
    setoresEscopo: escopo.setores,
    origemGeracao: params.origemGeracao ?? "tempo_real",
  });

  const fallback = construirBriefingDeterministicoConsolidado(base);
  const { briefing, geradoPorIa } = await gerarBriefingIaComFallback(
    "consolidado",
    agregadosSegurosConsolidado(base),
    fallback,
    params.deps?.llmCaller
  );

  const relatorio: RelatorioConsolidadoReuniao = {
    ...base,
    briefingIa: briefing,
    geradoPorIa,
  };

  const persistidoEmBanco = await salvarSnapshotReuniao(db, {
    dataReferencia,
    competencia: relatorio.competencia,
    escopoTipo: "consolidado",
    usuarioId: usuario.id,
    escopoHash,
    origemGeracao: relatorio.origemGeracao,
    geradoPorIa,
    payload: relatorio,
  });

  const datasDisponiveis = await listarDatasHistoricoReuniao(db, "consolidado", usuario.id, escopoHash);

  return {
    relatorio,
    datasDisponiveis: [...new Set([dataReferencia, ...datasDisponiveis])].sort().reverse(),
    persistidoEmBanco,
  };
}

/**
 * Permite que um gestor atualize imediatamente o consolidado e os relatórios individuais
 * dos colaboradores visíveis dentro do seu escopo hospitalar autorizado.
 */
export async function gerarReuniaoMatinalEquipeEscopo(params: {
  usuario: UsuarioHospital & { name?: string | null; email?: string | null };
  hospitalEstabelecimentoId?: number;
  dataReferencia?: string;
  deps?: FabricaReuniaoDeps;
}): Promise<{
  dataReferencia: string;
  consolidado: RelatorioConsolidadoReuniao;
  totalIndividuaisGerados: number;
  persistidoEmBanco: boolean;
}> {
  const agora = params.deps?.agora ?? new Date();
  const dataReferencia = validarReferenciaReuniao(params.dataReferencia, agora, true);

  const consolidadoRes = await obterReuniaoMatinalConsolidada({
    usuario: params.usuario,
    hospitalEstabelecimentoId: params.hospitalEstabelecimentoId,
    dataReferencia,
    forcarRegeracao: true,
    origemGeracao: "manual",
    deps: params.deps,
  });

  let totalIndividuaisGerados = 0;
  for (const colab of consolidadoRes.relatorio.colaboradores) {
    try {
      await obterReuniaoMatinalIndividual({
        usuario: params.usuario,
        targetUsuarioId: colab.usuarioId,
        hospitalEstabelecimentoId: params.hospitalEstabelecimentoId,
        dataReferencia,
        forcarRegeracao: true,
        origemGeracao: "manual",
        deps: params.deps,
      });
      totalIndividuaisGerados += 1;
    } catch {
      // Colaborador sem interseção de acesso permanece isolado.
    }
  }

  return {
    dataReferencia,
    consolidado: consolidadoRes.relatorio,
    totalIndividuaisGerados,
    persistidoEmBanco: consolidadoRes.persistidoEmBanco,
  };
}

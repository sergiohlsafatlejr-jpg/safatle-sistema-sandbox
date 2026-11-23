import crypto from "node:crypto";
import { ENV } from "../../_core/env";
import { TRPCError } from "@trpc/server";
import { and, desc, eq } from "drizzle-orm";
import {
  relatoriosAssinaturasAutomaticas,
  relatoriosEntregasLog,
  users,
} from "../../../drizzle/schema";
import { DEFAULT_BI_CLIENT_CONFIG } from "../../../shared/biPersonalizadoConfig";
import {
  CATALOGO_RELATORIOS_INTELIGENTES,
  formatarCompetenciaPtBr,
  tipoRelatorioInteligenteSchema,
  type CanalEntregaRelatorio,
  type FrequenciaAssinaturaRelatorio,
  type ParametrosGeracaoRelatorio,
  type TipoRelatorioInteligente,
} from "../../../shared/relatoriosInteligentes";
import { getDb } from "../../db";
import { enviarEmail } from "../../emailService";
import { obterConfiguracaoBiCliente } from "../../painelBiPersonalizadoService";
import {
  carregarIdentidadeUsuarioAtivo,
  verificarPermissaoRelatorioInteligente,
  type IdentidadeUsuarioRelatorio,
} from "./rbacRelatoriosService";
import {
  construirHtmlExecutivoRelatorio,
  renderizarPdfRelatorioInteligente,
} from "./relatorioExecutivoPdfService";
import {
  gerarRelatorioInteligente,
  validarAutorizacaoSnapshotAtual,
  isMissingRelatoriosInteligentesTableError,
} from "./relatoriosInteligentesEngine";

export function mascararDestinoEntrega(destino: string): string {
  const limpo = String(destino || "").trim();
  if (!limpo) return "-";
  if (limpo.includes("@")) {
    const [local, dom] = limpo.split("@");
    if (!dom) return "***";
    const vis = local.slice(0, 2);
    return `${vis}***@${dom}`;
  }
  return "***";
}

function isDuplicateKeyError(err: unknown): boolean {
  const e = err as { code?: string; errno?: number; message?: string } | null;
  if (!e) return false;
  return (
    e.code === "ER_DUP_ENTRY" ||
    e.errno === 1062 ||
    /Duplicate entry/i.test(String(e.message || ""))
  );
}

export async function registrarLogEntregaRelatorio(params: {
  estabelecimentoId: number;
  userId?: number | null;
  assinaturaId?: number | null;
  tipoRelatorio: string;
  competenciaReferencia: string;
  canal: string;
  destinoMascarado?: string | null;
  chaveIdempotencia: string;
  externalMessageId?: string | null;
  status: "enviado" | "erro" | "ignorado";
  detalheErro?: string | null;
}): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("AUDITORIA_ENTREGA_INDISPONIVEL");
  try {
    await db.insert(relatoriosEntregasLog).values({
      estabelecimentoId: params.estabelecimentoId,
      userId: params.userId ?? null,
      assinaturaId: params.assinaturaId ?? null,
      tipoRelatorio: params.tipoRelatorio.slice(0, 60),
      competenciaReferencia: params.competenciaReferencia.slice(0, 30),
      canal: params.canal.slice(0, 20),
      destinoMascarado: params.destinoMascarado?.slice(0, 120) ?? null,
      chaveIdempotencia: params.chaveIdempotencia.slice(0, 128),
      externalMessageId: params.externalMessageId?.slice(0, 128) ?? null,
      status: params.status,
      detalheErro: params.detalheErro ?? null,
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
  }
}

export async function verificarEntregaJaProcessada(chaveIdempotencia: string): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("AUDITORIA_ENTREGA_INDISPONIVEL");
  try {
    const [row] = await db
      .select({ id: relatoriosEntregasLog.id, status: relatoriosEntregasLog.status })
      .from(relatoriosEntregasLog)
      .where(eq(relatoriosEntregasLog.chaveIdempotencia, chaveIdempotencia))
      .limit(1);
    return Boolean(row);
  } catch (err) {
    throw err;
  }
}

// ============================================================================
// Entrega Unitária por E-mail (HTML Executivo + PDF Anexo)
// ============================================================================

export async function enviarRelatorioInteligentePorEmail(params: {
  userDestinatario: IdentidadeUsuarioRelatorio;
  parametrosRelatorio: ParametrosGeracaoRelatorio;
  assinaturaId?: number | null;
  chaveIdempotencia?: string;
}): Promise<{
  ok: boolean;
  destinoMascarado: string;
  competenciaReferencia: string;
  error?: string;
}> {
  const emailDestino = params.userDestinatario.email?.trim();
  if (!emailDestino || !emailDestino.includes("@")) {
    return {
      ok: false,
      destinoMascarado: "-",
      competenciaReferencia: "-",
      error: "Usuário destinatário não possui e-mail válido cadastrado.",
    };
  }

  const destinoMascarado = mascararDestinoEntrega(emailDestino);
  const relatorio = await gerarRelatorioInteligente(params.parametrosRelatorio, {
    user: params.userDestinatario,
    canalOrigem: "email",
  });

  const pdf = await renderizarPdfRelatorioInteligente(relatorio);
  let biConfig = DEFAULT_BI_CLIENT_CONFIG;
  try {
    biConfig = await obterConfiguracaoBiCliente(relatorio.snapshot.estabelecimentoId);
  } catch {
    biConfig = DEFAULT_BI_CLIENT_CONFIG;
  }

  const htmlRelatorio = construirHtmlExecutivoRelatorio(relatorio, biConfig);
  const refLabel = formatarCompetenciaPtBr(relatorio.snapshot.competenciaReferencia);

  const chave = params.chaveIdempotencia || `manual_mail:${params.userDestinatario.id}:${crypto.randomUUID()}`;
  if (chave.length > 128) throw new Error("CHAVE_ENTREGA_INVALIDA");
  const db = await getDb();
  if (!db?.transaction) throw new Error("CLAIM_ENTREGA_TRANSACIONAL_INDISPONIVEL");
  const token = `CLAIM_AMBIGUO:${crypto.randomUUID()}`;
  try {
    await db.transaction(async tx => {
      await tx.insert(relatoriosEntregasLog).values({
        estabelecimentoId: params.parametrosRelatorio.estabelecimentoId,
        userId: params.userDestinatario.id, assinaturaId: params.assinaturaId ?? null,
        tipoRelatorio: params.parametrosRelatorio.tipoRelatorio,
        competenciaReferencia: relatorio.snapshot.competenciaReferencia,
        canal: "email", destinoMascarado, chaveIdempotencia: chave,
        status: "erro", detalheErro: token,
      });
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err; // commit/log incerto: zero SMTP
    return { ok: false, destinoMascarado, competenciaReferencia: relatorio.snapshot.competenciaReferencia, error: "Entrega já reservada/processada; reconciliação manual necessária. Sem retry automático." };
  }
  await validarAutorizacaoSnapshotAtual(relatorio.snapshot, params.userDestinatario);
  // Claim consumido permanentemente inclusive se SMTP ou confirmação falhar.
  // Não existe exactly-once SMTP: erro/ACK perdido é ambíguo, sem retry automático.
  const envio = await enviarEmail({
    destinatario: emailDestino,
    assunto: `[Portal Safatle] ${relatorio.snapshot.titulo} — ${relatorio.snapshot.estabelecimentoNome} (${refLabel})`,
    conteudoHtml: htmlRelatorio,
    conteudoTexto: relatorio.feedback.resumoExecutivo,
    anexos: [
      {
        filename: pdf.fileName,
        content: pdf.buffer,
        contentType: "application/pdf",
      },
    ],
  });

  const result = await db.update(relatoriosEntregasLog).set({
    externalMessageId: envio.messageId?.slice(0, 128) || null,
    status: envio.ok ? "enviado" : "erro",
    detalheErro: envio.ok ? null : "SMTP_ERRO_OU_AMBIGUO_SEM_RETRY_AUTOMATICO",
  }).where(and(
    eq(relatoriosEntregasLog.chaveIdempotencia, chave),
    eq(relatoriosEntregasLog.estabelecimentoId, params.parametrosRelatorio.estabelecimentoId),
    eq(relatoriosEntregasLog.userId, params.userDestinatario.id),
    eq(relatoriosEntregasLog.status, "erro"), eq(relatoriosEntregasLog.detalheErro, token),
  ));
  const header = Array.isArray(result) ? result[0] : result;
  if (header?.affectedRows !== 1) throw new Error("ENTREGA_CONFIRMACAO_INCERTA_SEM_RETRY");

  return {
    ok: envio.ok,
    destinoMascarado,
    competenciaReferencia: relatorio.snapshot.competenciaReferencia,
    error: envio.ok ? undefined : envio.error,
  };
}

// ============================================================================
// Gestão de Assinaturas Automáticas & Agendador (Cron E-mail)
// ============================================================================

function parseTiposRelatoriosAssinatura(raw: unknown): TipoRelatorioInteligente[] {
  const arr =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw);
          } catch {
            return [];
          }
        })()
      : raw;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => tipoRelatorioInteligenteSchema.safeParse(item))
    .filter((r): r is { success: true; data: TipoRelatorioInteligente } => r.success)
    .map((r) => r.data);
}

export async function listarAssinaturasEstabelecimento(estabelecimentoId: number) {
  const db = await getDb();
  if (!db) return [];
  try {
    const rows = await db
      .select({
        assinatura: relatoriosAssinaturasAutomaticas,
        userName: users.name,
        userEmail: users.email,
      })
      .from(relatoriosAssinaturasAutomaticas)
      .leftJoin(users, eq(users.id, relatoriosAssinaturasAutomaticas.userId))
      .where(eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, estabelecimentoId))
      .orderBy(desc(relatoriosAssinaturasAutomaticas.id));

    return rows.map((r) => ({
      id: r.assinatura.id,
      estabelecimentoId: r.assinatura.estabelecimentoId,
      userId: r.assinatura.userId,
      nomeDestinatario: r.assinatura.nomeDestinatario || r.userName || `Usuário #${r.assinatura.userId}`,
      emailDestinatario: r.userEmail || null,
      tiposRelatorios: parseTiposRelatoriosAssinatura(r.assinatura.tiposRelatoriosJson),
      canalEntrega: "email" as CanalEntregaRelatorio,
      frequencia: r.assinatura.frequencia,
      diaExecucao: r.assinatura.diaExecucao,
      horaExecucao: r.assinatura.horaExecucao,
      ativo: r.assinatura.ativo,
      ultimaCompetenciaEnviada: r.assinatura.ultimaCompetenciaEnviada,
      ultimoEnvioEm: r.assinatura.ultimoEnvioEm,
    }));
  } catch (err) {
    if (isMissingRelatoriosInteligentesTableError(err)) return [];
    throw err;
  }
}

export async function salvarAssinaturaAutomatica(params: {
  actor: IdentidadeUsuarioRelatorio;
  id?: number;
  estabelecimentoId: number;
  targetUserId: number;
  nomeDestinatario?: string | null;
  tiposRelatorios: TipoRelatorioInteligente[];
  canalEntrega: CanalEntregaRelatorio;
  frequencia: FrequenciaAssinaturaRelatorio;
  diaExecucao: number;
  horaExecucao: number;
  ativo: "sim" | "nao";
}) {
  if (params.actor.id !== params.targetUserId && params.actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Apenas administradores podem criar assinaturas automáticas para outros usuários.",
    });
  }

  const destUser = await carregarIdentidadeUsuarioAtivo(params.targetUserId);
  if (!destUser) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Usuário destinatário não encontrado.",
    });
  }

  const tiposUnicos = [...new Set(params.tiposRelatorios)];
  if (tiposUnicos.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Selecione ao menos um relatório para envio automático.",
    });
  }

  for (const tipo of tiposUnicos) {
    const permitido = await verificarPermissaoRelatorioInteligente(
      destUser,
      params.estabelecimentoId,
      tipo,
    );
    if (!permitido) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `O usuário destinatário não possui permissão no módulo "${CATALOGO_RELATORIOS_INTELIGENTES[tipo].tituloCurto}" para este hospital.`,
      });
    }
  }

  const diaValido =
    params.frequencia === "mensal"
      ? Math.min(Math.max(params.diaExecucao, 1), 28)
      : Math.min(Math.max(params.diaExecucao, 0), 6);
  const horaValida = Math.min(Math.max(params.horaExecucao, 0), 23);

  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  }

  try {
    if (params.id) {
      const [atual] = await db.select().from(relatoriosAssinaturasAutomaticas).where(and(
        eq(relatoriosAssinaturasAutomaticas.id, params.id),
        eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, params.estabelecimentoId),
      )).limit(1);
      if (!atual) throw new TRPCError({ code: "NOT_FOUND", message: "Assinatura não encontrada." });
      if (params.actor.role !== "admin" && atual.userId !== params.actor.id) throw new TRPCError({ code: "FORBIDDEN", message: "Sem permissão para alterar assinatura de outro usuário." });
      const result = await db
        .update(relatoriosAssinaturasAutomaticas)
        .set({
          userId: params.targetUserId,
          nomeDestinatario: params.nomeDestinatario?.trim() || destUser.name || null,
          tiposRelatoriosJson: tiposUnicos,
          canalEntrega: "email",
          frequencia: params.frequencia,
          diaExecucao: diaValido,
          horaExecucao: horaValida,
          ativo: params.ativo,
        })
        .where(
          and(
            eq(relatoriosAssinaturasAutomaticas.id, params.id),
            eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, params.estabelecimentoId),
            eq(relatoriosAssinaturasAutomaticas.userId, atual.userId),
          ),
        );
      const header = Array.isArray(result) ? result[0] : result;
      if (header?.affectedRows !== 1) throw new TRPCError({ code: "CONFLICT", message: "Assinatura alterada ou removida concorrentemente; recarregue." });
      return { ok: true, id: params.id };
    }

    const [inserted] = await db.insert(relatoriosAssinaturasAutomaticas).values({
      estabelecimentoId: params.estabelecimentoId,
      userId: params.targetUserId,
      nomeDestinatario: params.nomeDestinatario?.trim() || destUser.name || null,
      tiposRelatoriosJson: tiposUnicos,
      canalEntrega: "email",
      frequencia: params.frequencia,
      diaExecucao: diaValido,
      horaExecucao: horaValida,
      ativo: params.ativo,
      criadoPorId: params.actor.id,
    });

    return { ok: true, id: inserted.insertId };
  } catch (err) {
    if (isMissingRelatoriosInteligentesTableError(err)) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "A migração 0148 (Central de Relatórios Inteligentes) ainda precisa ser aplicada.",
      });
    }
    throw err;
  }
}

export async function excluirAssinaturaAutomatica(params: {
  actor: IdentidadeUsuarioRelatorio;
  id: number;
  estabelecimentoId: number;
}): Promise<{ ok: boolean }> {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  }

  const [existente] = await db
    .select()
    .from(relatoriosAssinaturasAutomaticas)
    .where(
      and(
        eq(relatoriosAssinaturasAutomaticas.id, params.id),
        eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, params.estabelecimentoId),
      ),
    )
    .limit(1);

  if (!existente) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Assinatura não encontrada." });
  }
  if (existente.userId !== params.actor.id && params.actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Sem permissão para excluir assinatura de outro usuário.",
    });
  }

  const result = await db
    .delete(relatoriosAssinaturasAutomaticas)
    .where(
      and(
        eq(relatoriosAssinaturasAutomaticas.id, params.id),
        eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, params.estabelecimentoId),
        eq(relatoriosAssinaturasAutomaticas.userId, existente.userId),
      ),
    );
  const header = Array.isArray(result) ? result[0] : result;
  if (header?.affectedRows !== 1) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Assinatura alterada ou removida concorrentemente; recarregue.",
    });
  }
  return { ok: true };
}

export async function dispararAssinaturaImediata(params: {
  actor: IdentidadeUsuarioRelatorio;
  assinaturaId: number;
  estabelecimentoId: number;
}): Promise<{ enviados: number; erros: string[] }> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });

  const [assinatura] = await db
    .select()
    .from(relatoriosAssinaturasAutomaticas)
    .where(
      and(
        eq(relatoriosAssinaturasAutomaticas.id, params.assinaturaId),
        eq(relatoriosAssinaturasAutomaticas.estabelecimentoId, params.estabelecimentoId),
      ),
    )
    .limit(1);

  if (!assinatura) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Assinatura não encontrada." });
  }
  if (assinatura.userId !== params.actor.id && params.actor.role !== "admin") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Sem permissão para disparar assinatura de outro usuário.",
    });
  }

  const destUser = await carregarIdentidadeUsuarioAtivo(assinatura.userId);
  if (!destUser) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Usuário destinatário inativo." });
  }

  const tipos = parseTiposRelatoriosAssinatura(assinatura.tiposRelatoriosJson);
  let enviados = 0;
  const erros: string[] = [];

  for (const tipo of tipos) {
    const reqParams: ParametrosGeracaoRelatorio = {
      estabelecimentoId: assinatura.estabelecimentoId,
      tipoRelatorio: tipo,
      modoFonte: "AUTO",
      criterioPeriodo: "AUTO",
      forcarRegeracao: false,
    };

    const resMail = await enviarRelatorioInteligentePorEmail({
      userDestinatario: destUser,
      parametrosRelatorio: reqParams,
      assinaturaId: assinatura.id,
      chaveIdempotencia: `teste_mail:${assinatura.id}:${tipo}:${Date.now()}`,
    });
    if (resMail.ok) enviados += 1;
    else if (resMail.error) erros.push(`E-mail (${tipo}): ${resMail.error}`);
  }

  return { enviados, erros };
}

export async function listarLogsEntregaEstabelecimento(
  estabelecimentoId: number,
  limite = 30,
) {
  const db = await getDb();
  if (!db) return [];
  try {
    return await db
      .select({
        id: relatoriosEntregasLog.id,
        userId: relatoriosEntregasLog.userId,
        tipoRelatorio: relatoriosEntregasLog.tipoRelatorio,
        competenciaReferencia: relatoriosEntregasLog.competenciaReferencia,
        canal: relatoriosEntregasLog.canal,
        destinoMascarado: relatoriosEntregasLog.destinoMascarado,
        status: relatoriosEntregasLog.status,
        detalheErro: relatoriosEntregasLog.detalheErro,
        createdAt: relatoriosEntregasLog.createdAt,
        userName: users.name,
      })
      .from(relatoriosEntregasLog)
      .leftJoin(users, eq(users.id, relatoriosEntregasLog.userId))
      .where(eq(relatoriosEntregasLog.estabelecimentoId, estabelecimentoId))
      .orderBy(desc(relatoriosEntregasLog.id))
      .limit(Math.min(Math.max(limite, 1), 100));
  } catch (err) {
    if (isMissingRelatoriosInteligentesTableError(err)) return [];
    throw err;
  }
}

function extrairCalendarioSaoPaulo(agora: Date): {
  ano: number;
  mes: number;
  diaMes: number;
  diaSemana: number;
  hora: number;
  chaveMes: string;
  chaveDia: string;
} {
  const spString = agora.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" });
  const spDate = new Date(spString);
  const ano = spDate.getFullYear();
  const mes = spDate.getMonth() + 1;
  const diaMes = spDate.getDate();
  const diaSemana = spDate.getDay();
  const hora = spDate.getHours();
  return {
    ano,
    mes,
    diaMes,
    diaSemana,
    hora,
    chaveMes: `${ano}-${String(mes).padStart(2, "0")}`,
    chaveDia: `${ano}-${String(mes).padStart(2, "0")}-${String(diaMes).padStart(2, "0")}`,
  };
}

let schedulerAssinaturasEmExecucao = false;

/**
 * Executado pelo `JobScheduler` para processar envios automáticos mensais/semanais por e-mail
 * respeitando permissões em tempo real e chave única de idempotência.
 */
export async function processarAssinaturasRelatoriosAgendadas(
  agora: Date = new Date(),
): Promise<void> {
  if (!ENV.relatoriosInteligentesCronEnabled) return;
  if (schedulerAssinaturasEmExecucao) return;
  schedulerAssinaturasEmExecucao = true;

  try {
    const db = await getDb();
    if (!db) return;

    let ativas: Array<typeof relatoriosAssinaturasAutomaticas.$inferSelect> = [];
    try {
      ativas = await db
        .select()
        .from(relatoriosAssinaturasAutomaticas)
        .where(eq(relatoriosAssinaturasAutomaticas.ativo, "sim"));
    } catch (err) {
      if (isMissingRelatoriosInteligentesTableError(err)) return;
      throw err;
    }

    if (ativas.length === 0) return;

    const cal = extrairCalendarioSaoPaulo(agora);

    for (const assinatura of ativas) {
      if (assinatura.canalEntrega !== "email") continue;

      const elegivelMensal =
        assinatura.frequencia === "mensal" &&
        cal.diaMes === assinatura.diaExecucao &&
        cal.hora >= assinatura.horaExecucao;

      const elegivelSemanal =
        assinatura.frequencia === "semanal" &&
        cal.diaSemana === assinatura.diaExecucao &&
        cal.hora >= assinatura.horaExecucao;

      if (!elegivelMensal && !elegivelSemanal) continue;

      const chaveJanela = assinatura.frequencia === "mensal" ? cal.chaveMes : cal.chaveDia;
      const destUser = await carregarIdentidadeUsuarioAtivo(assinatura.userId);
      if (!destUser) continue;

      const tipos = parseTiposRelatoriosAssinatura(assinatura.tiposRelatoriosJson);
      let enviouAlgum = false;
      let ultimaComp = assinatura.ultimaCompetenciaEnviada;

      for (const tipo of tipos) {
        const permitido = await verificarPermissaoRelatorioInteligente(
          destUser,
          assinatura.estabelecimentoId,
          tipo,
        );
        if (!permitido) {
          await registrarLogEntregaRelatorio({
            estabelecimentoId: assinatura.estabelecimentoId,
            userId: destUser.id,
            assinaturaId: assinatura.id,
            tipoRelatorio: tipo,
            competenciaReferencia: chaveJanela,
            canal: "email",
            chaveIdempotencia: `auto_revogado:${assinatura.id}:${tipo}:${chaveJanela}`,
            status: "ignorado",
            detalheErro: "Permissão do usuário revogada para este hospital/relatório.",
          });
          continue;
        }

        const reqParams: ParametrosGeracaoRelatorio = {
          estabelecimentoId: assinatura.estabelecimentoId,
          tipoRelatorio: tipo,
          modoFonte: "AUTO",
          criterioPeriodo: "AUTO",
          forcarRegeracao: false,
        };

        const chaveMail = `auto_mail:${assinatura.id}:${tipo}:${chaveJanela}`;
        if (!(await verificarEntregaJaProcessada(chaveMail))) {
          const res = await enviarRelatorioInteligentePorEmail({
            userDestinatario: destUser,
            parametrosRelatorio: reqParams,
            assinaturaId: assinatura.id,
            chaveIdempotencia: chaveMail,
          });
          if (res.ok) {
            enviouAlgum = true;
            ultimaComp = res.competenciaReferencia;
          }
        }
      }

      if (enviouAlgum) {
        await db
          .update(relatoriosAssinaturasAutomaticas)
          .set({
            ultimaCompetenciaEnviada: ultimaComp,
            ultimoEnvioEm: new Date(),
          })
          .where(eq(relatoriosAssinaturasAutomaticas.id, assinatura.id));
      }
    }
  } catch (err) {
    console.error("[RelatoriosAssinaturasScheduler] Erro no ciclo automático:", err);
  } finally {
    schedulerAssinaturasEmExecucao = false;
  }
}

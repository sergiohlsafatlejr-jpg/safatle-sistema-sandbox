import Decimal from "decimal.js";
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { BancoContratosPreco } from "./contratosPrecoAplicavel";
import { exigirAcessoEstabelecimento, exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { camposGlosaAcatada, linhasGlosaAcatada, sqlGlosaAcatadaDemonstrativo } from "./glosaAcatadaDemonstrativo";
import { CODIGO_GLOSA_DEMONSTRATIVO_SQL } from "./recursoGlosaDemonstrativoCodigoSql";
import {
  decisaoDemonstrativoSchema,
  idPositivoDemonstrativoSchema,
  montarFiltroDecisaoDemonstrativoSql,
  montarRecorteRecursoGlosaDemonstrativoVinculadoSql,
  normalizarRecorteRecursoGlosaDemonstrativo,
  recursoGlosaDemonstrativoRecorteSchema,
} from "../shared/recursoGlosaDemonstrativoFiltros";

export const MAX_ENVIAR_LOTES_ITENS = 500;
export const MAX_ENVIAR_LOTES_GUIAS = 200;

export const enviarDemonstrativoParaLotesSchema = recursoGlosaDemonstrativoRecorteSchema.pick({
  estabelecimentoId: true,
  convenioId: true,
  competencias: true,
  datasPagto: true,
  protocolo: true,
}).extend({
  recebimentoIds: z.array(idPositivoDemonstrativoSchema).min(1).max(MAX_ENVIAR_LOTES_ITENS).optional(),
  guias: z.array(z.string().trim().min(1).max(50)).min(1).max(MAX_ENVIAR_LOTES_GUIAS).optional(),
  busca: z.string().trim().min(1).max(200).optional(),
  decisao: decisaoDemonstrativoSchema.optional(),
  guia: z.string().trim().min(1).max(50).optional(),
  item: z.string().trim().min(1).max(50).optional(),
  codigoGlosa: z.string().trim().min(1).max(500).optional(),
}).strict();

export type EnviarDemonstrativoParaLotesInput = z.input<typeof enviarDemonstrativoParaLotesSchema>;

export type ResultadoEnviarDemonstrativoParaLotes = {
  success: true;
  promovidos: number;
  liberadosLegado: number;
  jaProntos: number;
  totalElegiveisLote: number;
  valorTotalLote: number;
  convenioIds: number[];
  datasPagamento: string[];
  ignorados: {
    foraDoRecorte: number;
    aceitos: number;
    semDecisaoRecursar: number;
    semJustificativa: number;
    jaEmLoteOuEnviado: number;
    pagosOuConflito: number;
  };
};

type Linha = Record<string, unknown>;

const ALTERADOS_PROMOVER = new Set(["recurso_status", "valor_recurso"]);
const ALTERADOS_LIBERAR_LEGADO = new Set(["recurso_id", "recurso_status", "valor_recurso"]);
const COLUNAS_PROVA = new Set([
  "glosaAcatadaSituacao",
  "glosaAcatadaValor",
  "glosaAcatadaFonte",
  "glosaAcatadaDataTextual",
  "glosaAcatadaManualValor",
]);

function moeda(valor: unknown): Decimal | undefined {
  if ((typeof valor !== "string" && typeof valor !== "number") || !/^\d+(?:\.\d{1,2})?$/.test(String(valor))) return;
  const n = new Decimal(valor);
  return n.isFinite() && n.gte(0) && n.lte("9999999999.99") ? n : undefined;
}

type ParseValorRecursoCanonico =
  | { estado: "ausente" }
  | { estado: "valido"; valor: Decimal }
  | { estado: "invalido" };

/**
 * Separa ausência (NULL/undefined) de decimal válido (incluindo zero explícito
 * 0.00) e de valor monetário inválido (negativo, NaN, formato incorreto).
 * Valores inválidos falham fechado e nunca caem em fallback para valor_glosa.
 */
function parseValorRecursoCanonico(valor: unknown): ParseValorRecursoCanonico {
  if (valor === null || valor === undefined) {
    return { estado: "ausente" };
  }
  const parsed = moeda(valor);
  return parsed ? { estado: "valido", valor: parsed } : { estado: "invalido" };
}

function igual(a: unknown, b: unknown): boolean {
  return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
}

function temAceite(r: Linha): boolean {
  return Number(r.glosa_aceita) === 1 || ["aceitar", "auto_aceitar"].includes(String(r.classificacao_glosa));
}

/**
 * Respeita a corretiva PR #194 R1: justificativa apagada manualmente ('') não
 * cai de volta para classificacao_motivo; apenas NULL usa o motivo/orientação.
 */
function defesaEfetiva(r: Linha): string {
  if (r.justificativa_recurso === null || r.justificativa_recurso === undefined) {
    return typeof r.classificacao_motivo === "string" ? r.classificacao_motivo.trim() : "";
  }
  return typeof r.justificativa_recurso === "string" ? r.justificativa_recurso.trim() : "";
}

function normalizarDataCivil(valor: unknown): string | null {
  if (!valor) return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return valor.toISOString().slice(0, 10);
  }
  const texto = String(valor).trim();
  const match = texto.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function temPagamentoOuConflito(r: Linha): boolean {
  try {
    if ([...COLUNAS_PROVA].some(k => r[k] === undefined)) return true;
    const prova = camposGlosaAcatada(r);
    return (
      prova.glosaAcatadaSituacao !== "sem_comprovacao" ||
      !new Decimal(prova.glosaAcatadaValor).isZero() ||
      (prova.glosaAcatadaManualValor !== undefined && !new Decimal(prova.glosaAcatadaManualValor).isZero())
    );
  } catch {
    return true;
  }
}

function textoVazio(valor: unknown): boolean {
  return valor === null || valor === undefined || String(valor).trim() === "";
}

/**
 * Promove itens triados da tela 2A (Recurso Glosa Demonstrativo) para a fila
 * oficial da etapa 3 (Lotes XML / Excel): `recurso_status = 'recurso_criado'`
 * e `recurso_id IS NULL`.
 *
 * Também detecta e libera com prova estrita sob lock (`FOR UPDATE`) itens
 * historicamente retidos por um vínculo legado pendente na tabela `recursosGlosa`
 * (sem lote em `lotesRecurso`, sem envio, sem protocolo e sem pagamento),
 * impedindo colisão de chave estrangeira com `lotesRecurso.id`.
 *
 * Nunca altera itens aceitos, pagos (glosa acatada), sem justificativa/defesa
 * ou já vinculados a um lote real / enviados ao convênio.
 */
export async function enviarDemonstrativoParaLotes(
  db: BancoContratosPreco,
  params: EnviarDemonstrativoParaLotesInput & { userId: number },
): Promise<ResultadoEnviarDemonstrativoParaLotes> {
  const { userId, ...input } = params;
  const parsed = enviarDemonstrativoParaLotesSchema.parse(input);
  idPositivoDemonstrativoSchema.parse(userId);

  const ids = parsed.recebimentoIds ? [...new Set(parsed.recebimentoIds)].sort((a, b) => a - b) : undefined;
  const guiasUnicas = parsed.guias ? [...new Set(parsed.guias)] : undefined;
  const recorte = normalizarRecorteRecursoGlosaDemonstrativo({
    estabelecimentoId: parsed.estabelecimentoId,
    convenioId: parsed.convenioId,
    competencias: parsed.competencias,
    datasPagto: parsed.datasPagto,
    protocolo: parsed.protocolo,
    ...(ids ? { recebimentoIds: ids } : {}),
  });

  return db.transaction(async tx => {
    if (parsed.convenioId !== undefined) {
      await exigirConvenioDoEstabelecimento(userId, parsed.convenioId, parsed.estabelecimentoId, "editar", tx);
    } else {
      await exigirAcessoEstabelecimento(userId, parsed.estabelecimentoId, "editar", tx);
    }

    const filtro = montarRecorteRecursoGlosaDemonstrativoVinculadoSql("d", recorte);
    const exprCodigo = sql.raw(CODIGO_GLOSA_DEMONSTRATIVO_SQL("d"));
    const filtroDecisao = parsed.decisao ? sql.raw(montarFiltroDecisaoDemonstrativoSql(parsed.decisao, "d")) : sql``;
    const termoBusca = parsed.busca ? `%${parsed.busca}%` : undefined;
    const filtroBusca = termoBusca
      ? sql`AND (d.numero_guia LIKE ${termoBusca} OR d.nome_beneficiario LIKE ${termoBusca} OR d.codigo_item LIKE ${termoBusca} OR d.descricao_item LIKE ${termoBusca})`
      : sql``;
    const filtroGuias = guiasUnicas?.length
      ? sql`AND d.numero_guia IN (${sql.join(guiasUnicas.map(g => sql`${g}`), sql`, `)})`
      : sql``;
    const detalhe = sql`
      ${parsed.guia !== undefined ? sql`AND d.numero_guia = ${parsed.guia}` : sql``}
      ${parsed.item !== undefined ? sql`AND d.codigo_item = ${parsed.item}` : sql``}
      ${parsed.codigoGlosa === "SEM_CODIGO" ? sql`AND ${exprCodigo} IS NULL`
        : parsed.codigoGlosa !== undefined ? sql`AND ${exprCodigo} = ${parsed.codigoGlosa}` : sql``}`;

    // Quando o envio é por recorte/guias (sem lista explícita de IDs), restringe
    // antecipadamente aos itens com decisão explícita A recursar (recursar/auto_recursar)
    // para nunca promover pendentes nem consumir o limite operacional de 500 itens.
    const filtroNaoAceitoRecorte = ids
      ? sql``
      : sql`AND d.valor_glosa > 0 AND COALESCE(d.glosa_aceita, 0) = 0 AND d.classificacao_glosa IN ('recursar', 'auto_recursar')`;
    const limiteRecorte = ids ? sql`` : sql`LIMIT ${MAX_ENVIAR_LOTES_ITENS + 1}`;

    const [initial] = await tx.execute(sql`
      SELECT d.* FROM demonstrativo d INNER JOIN convenios c ON c.id = d.convenio_id
      WHERE ${filtro} AND (c.estabelecimentoId = ${parsed.estabelecimentoId} OR c.estabelecimentoId IS NULL)
        ${filtroDecisao} ${filtroBusca} ${filtroGuias} ${detalhe} ${filtroNaoAceitoRecorte}
      ORDER BY d.id ${limiteRecorte} FOR UPDATE
    `);

    const linhas = linhasGlosaAcatada(initial);
    if (!ids && linhas.length > MAX_ENVIAR_LOTES_ITENS) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `O recorte atual possui mais de ${MAX_ENVIAR_LOTES_ITENS} itens a recursar. Selecione guias específicas ou refine os filtros antes de enviar para Lotes XML / Excel.`,
      });
    }

    const vistos = new Set<number>();
    const conveniosEncontrados = new Set<number>();
    for (const r of linhas) {
      const id = Number(r.id);
      const convId = Number(r.convenio_id);
      if (
        !Number.isSafeInteger(id) ||
        (ids && !ids.includes(id)) ||
        vistos.has(id) ||
        Number(r.estabelecimentoId) !== parsed.estabelecimentoId ||
        !Number.isSafeInteger(convId) ||
        convId <= 0 ||
        (parsed.convenioId !== undefined && convId !== parsed.convenioId)
      ) {
        throw new Error("Identidade de envio para lotes não confirmada");
      }
      vistos.add(id);
      conveniosEncontrados.add(convId);
    }

    if (parsed.convenioId === undefined) {
      for (const convId of Array.from(conveniosEncontrados).sort((a, b) => a - b)) {
        await exigirConvenioDoEstabelecimento(userId, convId, parsed.estabelecimentoId, "editar", tx);
      }
    }

    const ignorados = {
      foraDoRecorte: ids ? ids.length - vistos.size : 0,
      aceitos: 0,
      semDecisaoRecursar: 0,
      semJustificativa: 0,
      jaEmLoteOuEnviado: 0,
      pagosOuConflito: 0,
    };

    const ler = async (r: Linha) => {
      const acatamento = sqlGlosaAcatadaDemonstrativo(
        normalizarRecorteRecursoGlosaDemonstrativo({
          estabelecimentoId: parsed.estabelecimentoId,
          recebimentoIds: [Number(r.id)],
        }),
      );
      const [rows] = await tx.execute(sql`
        SELECT d.*, ${sql.raw(acatamento.colunas)} FROM demonstrativo d ${sql.raw(acatamento.join)}
        WHERE ${filtro} ${detalhe} AND d.id = ${r.id} AND d.convenio_id = ${r.convenio_id} FOR UPDATE
      `);
      const rs = linhasGlosaAcatada(rows);
      if (rs.length !== 1) throw new Error("Estado do demonstrativo não confirmado");
      if (
        Number(rs[0].id) !== Number(r.id) ||
        Number(rs[0].estabelecimentoId) !== parsed.estabelecimentoId ||
        Number(rs[0].convenio_id) !== Number(r.convenio_id)
      ) {
        throw new Error("Identidade do demonstrativo não confirmada");
      }
      return rs[0];
    };

    let promovidos = 0;
    let liberadosLegado = 0;
    let jaProntos = 0;
    let valorTotalLote = new Decimal(0);
    const conveniosElegiveis = new Set<number>();
    const datasElegiveis = new Set<string>();

    const registrarElegivel = (r: Linha, valorFinal: Decimal) => {
      valorTotalLote = valorTotalLote.plus(valorFinal);
      conveniosElegiveis.add(Number(r.convenio_id));
      const dataPagto = normalizarDataCivil(r.data_pagamento);
      if (dataPagto) datasElegiveis.add(dataPagto);
    };

    for (const initialRow of linhas) {
      const r = await ler(initialRow);

      if (r.recurso_id === undefined) {
        ignorados.pagosOuConflito++;
        continue;
      }

      if (
        ![null, 0, 1, "0", "1"].includes(r.glosa_aceita as any) ||
        ![null, "pendente", "aceitar", "auto_aceitar", "recursar", "auto_recursar"].includes(
          r.classificacao_glosa as string | null,
        )
      ) {
        ignorados.pagosOuConflito++;
        continue;
      }

      if (temAceite(r)) {
        ignorados.aceitos++;
        continue;
      }

      // Exige decisão explícita A recursar: pendente/NULL nunca é promovido
      // com base apenas em texto de triagem (classificacao_motivo).
      if (r.classificacao_glosa !== "recursar" && r.classificacao_glosa !== "auto_recursar") {
        ignorados.semDecisaoRecursar++;
        continue;
      }

      if (["recurso_enviado", "recurso_deferido", "recurso_indeferido"].includes(String(r.recurso_status))) {
        ignorados.jaEmLoteOuEnviado++;
        continue;
      }

      if (![null, "sem_recurso", "recurso_criado"].includes(r.recurso_status as string | null)) {
        ignorados.pagosOuConflito++;
        continue;
      }

      const glosa = moeda(r.valor_glosa);
      if (!glosa || !glosa.gt(0)) {
        ignorados.pagosOuConflito++;
        continue;
      }

      // Se já houver um lote real em lotesRecurso com este ID no mesmo escopo,
      // o item já está vinculado a lote (nunca desvincula).
      if (r.recurso_id !== null) {
        const [lotesMatch] = await tx.execute(sql`
          SELECT id FROM lotesRecurso
          WHERE id = ${r.recurso_id}
            AND estabelecimentoId = ${parsed.estabelecimentoId}
            AND convenioId = ${r.convenio_id}
          LIMIT 1 FOR UPDATE
        `);
        if (linhasGlosaAcatada(lotesMatch).length > 0) {
          ignorados.jaEmLoteOuEnviado++;
          continue;
        }
      }

      if (temPagamentoOuConflito(r)) {
        ignorados.pagosOuConflito++;
        continue;
      }

      const parsedRecurso = parseValorRecursoCanonico(r.valor_recurso);
      if (parsedRecurso.estado === "invalido") {
        ignorados.pagosOuConflito++;
        continue;
      }

      const defesa = defesaEfetiva(r);
      if (!defesa) {
        ignorados.semJustificativa++;
        continue;
      }

      // Alinhado ao consumidor COALESCE(d.valor_recurso, d.valor_glosa) em server/db.ts:
      // ausência (NULL) assume valor_glosa; zero explícito (0.00) e parciais são preservados
      // exatamente como serão lidos pela Etapa 3, sem divergência entre declarado e persistido.
      const valorFinal = parsedRecurso.estado === "ausente" ? glosa : parsedRecurso.valor;
      const valorFinalSql = valorFinal.toFixed(2);
      const classificacaoAtual = r.classificacao_glosa;

      // Caso 1: recurso_id IS NULL
      if (r.recurso_id === null) {
        if (r.recurso_status === "recurso_criado") {
          jaProntos++;
          registrarElegivel(r, valorFinal);
          continue;
        }

        const [header] = await tx.execute(sql`
          UPDATE demonstrativo d
          SET d.recurso_status = 'recurso_criado',
              d.valor_recurso = ${valorFinalSql}
          WHERE ${filtro} ${detalhe}
            AND d.id = ${r.id}
            AND d.convenio_id = ${r.convenio_id}
            AND d.recurso_id IS NULL
            AND COALESCE(d.recurso_status, 'sem_recurso') = 'sem_recurso'
            AND COALESCE(d.glosa_aceita, 0) = 0
            AND d.classificacao_glosa IN ('recursar', 'auto_recursar')
            AND d.glosa_aceita <=> ${r.glosa_aceita}
            AND d.classificacao_glosa = ${classificacaoAtual}
            AND d.valor_recurso <=> ${r.valor_recurso}
            AND d.valor_glosa = ${glosa.toFixed(2)}
            AND d.valor_glosa > 0
        `);
        if (!header || Array.isArray(header) || (header as { affectedRows?: unknown }).affectedRows !== 1) {
          throw new Error("Escrita de promoção para lotes não confirmada");
        }

        const confirmado = await ler(r);
        if (
          Number(confirmado.id) !== Number(r.id) ||
          confirmado.recurso_status !== "recurso_criado" ||
          confirmado.recurso_id !== null ||
          confirmado.classificacao_glosa !== classificacaoAtual ||
          !moeda(confirmado.valor_recurso)?.eq(valorFinal) ||
          Object.keys(r).some(k => !ALTERADOS_PROMOVER.has(k) && !COLUNAS_PROVA.has(k) && !igual(r[k], confirmado[k]))
        ) {
          throw new Error("Leitura de confirmação após promoção para lotes falhou");
        }

        promovidos++;
        registrarElegivel(confirmado, valorFinal);
        continue;
      }

      // Caso 2: recurso_id !== null e já confirmado que NÃO pertence a lotesRecurso.
      // Serializa primeiro no stub legado recursosGlosa sob lock exclusivo (FOR UPDATE),
      // depois comprova exclusividade 1:1 com busca limitada (LIMIT 1 FOR UPDATE, sem COUNT global),
      // cancela com CAS + readback próprio de recursosGlosa e revalida ausência de segundo vínculo
      // antes de desvincular o demonstrativo.
      const lerStubLegado = async (recursoId: unknown) => {
        const [rgRows] = await tx.execute(sql`
          SELECT id, estabelecimentoId, convenioId, guiaNumero, codigoProcedimento,
                 loteId, status, valorRecebido, valorRecuperado, dataEnvioRecurso, protocoloRecurso
          FROM recursosGlosa
          WHERE id = ${recursoId}
            AND estabelecimentoId = ${parsed.estabelecimentoId}
            AND convenioId = ${r.convenio_id}
            AND guiaNumero = ${r.numero_guia}
            AND codigoProcedimento = ${r.codigo_item}
          LIMIT 1 FOR UPDATE
        `);
        return linhasGlosaAcatada(rgRows);
      };

      const existeOutroVinculoDemonstrativo = async (recursoId: unknown, selfId: unknown) => {
        const [outro] = await tx.execute(sql`
          SELECT id FROM demonstrativo
          WHERE recurso_id = ${recursoId} AND id <> ${selfId}
          LIMIT 1 FOR UPDATE
        `);
        return linhasGlosaAcatada(outro).length > 0;
      };

      const rgList = await lerStubLegado(r.recurso_id);
      if (rgList.length !== 1) {
        ignorados.jaEmLoteOuEnviado++;
        continue;
      }
      const rg = rgList[0];
      const stubElegivel =
        rg.loteId == null &&
        (rg.status === "pendente_envio" || rg.status === "rascunho") &&
        rg.valorRecebido == null &&
        rg.valorRecuperado == null &&
        rg.dataEnvioRecurso == null &&
        textoVazio(rg.protocoloRecurso);

      if (!stubElegivel) {
        ignorados.jaEmLoteOuEnviado++;
        continue;
      }

      if (await existeOutroVinculoDemonstrativo(rg.id, r.id)) {
        ignorados.jaEmLoteOuEnviado++;
        continue;
      }

      const [cancelHeader] = await tx.execute(sql`
        UPDATE recursosGlosa
        SET status = 'cancelado', updatedAt = NOW()
        WHERE id = ${rg.id}
          AND estabelecimentoId = ${parsed.estabelecimentoId}
          AND convenioId = ${r.convenio_id}
          AND guiaNumero = ${r.numero_guia}
          AND codigoProcedimento = ${r.codigo_item}
          AND loteId IS NULL
          AND status = ${rg.status}
          AND status IN ('rascunho', 'pendente_envio')
          AND valorRecebido IS NULL
          AND valorRecuperado IS NULL
          AND dataEnvioRecurso IS NULL
          AND (protocoloRecurso IS NULL OR TRIM(protocoloRecurso) = '')
      `);
      if (!cancelHeader || Array.isArray(cancelHeader) || (cancelHeader as { affectedRows?: unknown }).affectedRows !== 1) {
        throw new Error("Liberação do registro legado não confirmada");
      }

      const rgConfirmadoList = await lerStubLegado(rg.id);
      if (rgConfirmadoList.length !== 1) {
        throw new Error("Leitura de confirmação do registro legado falhou");
      }
      const rgConfirmado = rgConfirmadoList[0];
      if (
        Number(rgConfirmado.id) !== Number(rg.id) ||
        rgConfirmado.status !== "cancelado" ||
        rgConfirmado.loteId != null ||
        rgConfirmado.valorRecebido != null ||
        rgConfirmado.valorRecuperado != null ||
        rgConfirmado.dataEnvioRecurso != null ||
        !textoVazio(rgConfirmado.protocoloRecurso)
      ) {
        throw new Error("Leitura de confirmação do cancelamento do registro legado falhou");
      }

      // Revalida exclusividade 1:1 após o lock e cancelamento do stub para impedir
      // interleaving concorrente que anexe uma segunda referência antes da desvinculação.
      if (await existeOutroVinculoDemonstrativo(rg.id, r.id)) {
        throw new Error("Conflito concorrente no vínculo do registro legado");
      }

      const [demoHeader] = await tx.execute(sql`
        UPDATE demonstrativo d
        SET d.recurso_id = NULL,
            d.recurso_status = 'recurso_criado',
            d.valor_recurso = ${valorFinalSql}
        WHERE ${filtro} ${detalhe}
          AND d.id = ${r.id}
          AND d.convenio_id = ${r.convenio_id}
          AND d.recurso_id = ${rg.id}
          AND COALESCE(d.recurso_status, 'sem_recurso') IN ('sem_recurso', 'recurso_criado')
          AND COALESCE(d.glosa_aceita, 0) = 0
          AND d.classificacao_glosa IN ('recursar', 'auto_recursar')
          AND d.glosa_aceita <=> ${r.glosa_aceita}
          AND d.classificacao_glosa = ${classificacaoAtual}
          AND d.valor_recurso <=> ${r.valor_recurso}
          AND d.valor_glosa = ${glosa.toFixed(2)}
          AND d.valor_glosa > 0
      `);
      if (!demoHeader || Array.isArray(demoHeader) || (demoHeader as { affectedRows?: unknown }).affectedRows !== 1) {
        throw new Error("Desvinculação do stub legado no demonstrativo não confirmada");
      }

      const confirmado = await ler(r);
      if (
        Number(confirmado.id) !== Number(r.id) ||
        confirmado.recurso_id !== null ||
        confirmado.recurso_status !== "recurso_criado" ||
        confirmado.classificacao_glosa !== classificacaoAtual ||
        !moeda(confirmado.valor_recurso)?.eq(valorFinal) ||
        Object.keys(r).some(k => !ALTERADOS_LIBERAR_LEGADO.has(k) && !COLUNAS_PROVA.has(k) && !igual(r[k], confirmado[k]))
      ) {
        throw new Error("Leitura de confirmação após liberação legada falhou");
      }

      liberadosLegado++;
      registrarElegivel(confirmado, valorFinal);
    }

    return {
      success: true,
      promovidos,
      liberadosLegado,
      jaProntos,
      totalElegiveisLote: promovidos + liberadosLegado + jaProntos,
      valorTotalLote: Number(valorTotalLote.toFixed(2)),
      convenioIds: Array.from(conveniosElegiveis).sort((a, b) => a - b),
      datasPagamento: Array.from(datasElegiveis).sort(),
      ignorados,
    };
  });
}

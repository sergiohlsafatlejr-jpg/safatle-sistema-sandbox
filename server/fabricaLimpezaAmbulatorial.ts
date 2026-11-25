import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { and, eq, inArray, getTableColumns, sql } from "drizzle-orm";
import { fabricaContas, fabricaHistoricoFluxo } from "../drizzle/schema";
import type { UsuarioHospital } from "./hospitalScope";
import { exigirHospitalProprietario } from "./hospitalScope";
import { exigirSetorColaborador } from "./fabricaPerfilColaborador";
import { exigirConvenioDoEstabelecimento } from "./recursoGlosaPermissions";
import { registrosAnsEquivalentes } from "./convenioAnsCatalogo";
import { carregarIntegridadeAmbulatorialLimpeza, affectedSadt, hashSadt, mesmoConjuntoSadt, conflitoSadt } from "./fabricaSadtIntegridade";
import { ansConvenioAutorizado, aprovacaoExternaVigente, exigeAuditoriaExterna, exigirConfirmacaoEnvioManual, revisaoDocumentalExterna, valorRegraAuditoria } from "./fabricaAuditoriaExternaAmbulatorial";
import {
  identidadeLoteAmbulatorialLimpezaSchema, LIMITES_LIMPEZA_AMBULATORIAL,
  type IdentidadeLoteAmbulatorialLimpeza, type FiltrosLotesAmbulatoriaisLimpeza,
  type RevisaoLoteAmbulatorialLimpezaOutput, type ResumoLotesAmbulatoriaisLimpezaOutput,
  type ConcluirLimpezaLoteAmbulatorialInput, type RegistrarEnvioLoteAmbulatorialLimpezaInput,
  type MutacaoLoteAmbulatorialLimpezaOutput, type ResumoLoteAmbulatorialLimpeza,
} from "../shared/fabricaLimpezaAmbulatorial";

type Db = any; // Usa a conexão Drizzle transacional recebida; nunca abre banco/adapter.
type Lote = Awaited<ReturnType<typeof carregarIntegridadeAmbulatorialLimpeza>>;
const EM_LIMPEZA = ["fila", "em_andamento", "concluido"];
const ORDEM_ID = (a: any, b: any) => Number(a.id) - Number(b.id);
const mysqlDate = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
const ids = (l: Lote) => l.contas.map((c: any) => Number(c.id));
const totais = (l: Lote) => ({ totalGuias: l.contas.length, totalItens: l.itens.length,
  valorTotal: l.contas.reduce((sum: Decimal, c: any) => sum.plus(valorRegraAuditoria(c)!), new Decimal(0)).toFixed(2) });

async function autorizar(db: Db, usuario: UsuarioHospital, identidade: IdentidadeLoteAmbulatorialLimpeza, permissao: "visualizar" | "editar") {
  await exigirHospitalProprietario(usuario, identidade.hospitalEstabelecimentoId, permissao, db);
  await exigirSetorColaborador(db, usuario, ["limpeza_prontuario"], [identidade.hospitalEstabelecimentoId]);
  await exigirConvenioDoEstabelecimento(usuario.id, identidade.convenioId, identidade.hospitalEstabelecimentoId, permissao, db, { permitirSomenteEsteira: true });
}

function auditoriaIntegra(l: Lote): boolean {
  return l.contas.every((c: any) => {
    const s = l.snapshots.find((s: any) => Number(s.id) === Number(c.contaConvenioResumoId));
    return ["conforme", "revisado"].includes(c.statusAuditoriaRegras)
      && c.totalDivergenciasRegras != null && Number(c.totalDivergenciasRegras) === 0
      && s && s.statusAnalise === c.statusAuditoriaRegras
      && s.totalDivergencias != null && Number(s.totalDivergencias) === 0;
  }) && l.itens.every((i: any) => ["conforme", "revisado"].includes(i.statusAnalise)
    && (i.divergencias == null || (Array.isArray(i.divergencias) && i.divergencias.length === 0)));
}

/** Cada guia usa exatamente a semântica documental já aprovada pelo helper externo.
 * Snapshot aprovado nunca é regravado para guardar prova de limpeza: isso alteraria
 * o hash externo e invalidaria a aprovação IPASGO da revisão efetivamente auditada.
 */
export async function carregarRevisaoLimpezaAmbulatorial(db: Db, usuario: UsuarioHospital, identidade: IdentidadeLoteAmbulatorialLimpeza, permissao: "visualizar" | "editar" = "editar") {
  await autorizar(db, usuario, identidade, permissao);
  const lote = await carregarIntegridadeAmbulatorialLimpeza(db, identidade);
  if (lote.snapshots.some((s: any) => s.competencia !== identidade.competencia)) conflitoSadt("A competência selecionada não corresponde ao lote integral.");
  const historico = await db.select().from(fabricaHistoricoFluxo).where(inArray(fabricaHistoricoFluxo.fabricaContaId, ids(lote))).limit(10_001).for("update");
  if (historico.length > 10_000) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Lote excede o limite de 10.000 eventos históricos. Nenhuma revisão truncada é permitida." });
  if (historico.some((h: any) => Number(h.hospitalEstabelecimentoId) !== identidade.hospitalEstabelecimentoId)) conflitoSadt("Histórico do lote possui propriedade inconsistente.");
  const ans = await ansConvenioAutorizado(db, usuario.id, lote.contas[0], permissao);
  if (ans !== null && !registrosAnsEquivalentes(ans, lote.manifesto.registroAns)) conflitoSadt("A identidade ANS do original XML não confirma o convênio autorizado.");
  const documentos: { id: number; hash: string; integra: boolean; aprovada: boolean }[] = [];
  let externaVigente = true;
  for (const c of [...lote.contas].sort(ORDEM_ID)) {
    const doc = await revisaoDocumentalExterna(db, c);
    const valor = valorRegraAuditoria(c);
    const aprovada = !exigeAuditoriaExterna(c, ans) || await aprovacaoExternaVigente(db, c, doc);
    if (!doc.integra || valor === null || (ans === null && new Decimal(valor).gt(800)) || !aprovada) externaVigente = false;
    documentos.push({ id: Number(c.id), ...doc, aprovada });
  }
  const bloqueios: string[] = [];
  if (!lote.contas.every((c: any) => c.setorAtual === "limpeza_prontuario")) bloqueios.push("Todas as guias do arquivo devem estar na Limpeza; lote misto ou já enviado não pode ser processado parcialmente.");
  if (!lote.contas.every((c: any) => EM_LIMPEZA.includes(c.statusSetor))) bloqueios.push("Há guias com estado incompatível: apenas aguardando, em andamento ou concluído são aceitos na Limpeza.");
  if (lote.contas.some((c: any) => c.protocoloEnvioConvenio != null || c.metodoEnvioConvenio != null || c.dataEnvioConvenio != null)
    || historico.some((h: any) => h.acao === "enviado_convenio")) bloqueios.push("O lote já possui evidência de envio; novo registro ou limpeza é bloqueado.");
  if (!auditoriaIntegra(lote)) bloqueios.push("Auditoria de contas, snapshots e itens deve estar conforme/revisada, coerente e sem divergências. Limpeza não homologa auditoria.");
  if (!externaVigente) bloqueios.push("Valor/ANS e revisão documental devem estar confirmados; IPASGO acima de R$ 800 exige aprovação externa vigente em cada guia.");
  const bloqueiosEnvio = [...bloqueios];
  if (!lote.contas.every((c: any) => c.statusSetor === "concluido")) bloqueiosEnvio.push("Conclua a limpeza do lote inteiro antes de registrar envio externo.");
  const revisaoEsperada = hashSadt({ identidade, integridade: lote.revisao, evidencia: lote.evidencia,
    documentos, ans, historico: [...historico].sort(ORDEM_ID) });
  const revisao: RevisaoLoteAmbulatorialLimpezaOutput = { identidade, revisaoEsperada, ...totais(lote),
    bloqueiosLimpeza: bloqueios, bloqueiosEnvio, podeConcluir: bloqueios.length === 0, podeRegistrarEnvio: bloqueiosEnvio.length === 0 };
  return { lote, revisao, historico };
}

/** CAS compara toda a versão da conta, não apenas IDs/status/updatedAt. */
async function casConta(db: Db, anterior: any, values: any) {
  if (values.tipoAtendimento !== undefined && values.tipoAtendimento !== anterior.tipoAtendimento) conflitoSadt("Tipo da guia não pode ser convertido.");
  const condicoes = Object.entries(getTableColumns(fabricaContas)).map(([key, col]) => sql`${col} <=> ${sql.param(anterior[key] ?? null, col)}`);
  affectedSadt(await db.update(fabricaContas).set(values).where(and(...condicoes)));
  const rows = await db.select().from(fabricaContas).where(eq(fabricaContas.id, anterior.id)).for("update");
  // updatedAt é gerado pelo banco; todos os demais campos devem confirmar readback.
  const semAtualizacao = (c: any) => { const { updatedAt: _updated, ...rest } = c; return rest; };
  if (rows.length !== 1 || hashSadt(semAtualizacao(rows[0])) !== hashSadt(semAtualizacao({ ...anterior, ...values }))) conflitoSadt("Readback da conta não confirmou persistência integral; operação desfeita.");
}

async function historicoConfirmado(db: Db, values: any) {
  const result = await db.insert(fabricaHistoricoFluxo).values(values);
  affectedSadt(result);
  const id = Number((Array.isArray(result) ? result[0] : result)?.insertId);
  if (!Number.isSafeInteger(id) || id <= 0) conflitoSadt("ID do histórico não confirmado.");
  const rows = await db.select().from(fabricaHistoricoFluxo).where(eq(fabricaHistoricoFluxo.id, id)).for("update");
  if (rows.length !== 1 || Object.keys(values).some(k => hashSadt(rows[0][k]) !== hashSadt(values[k]))) conflitoSadt("Readback do histórico não confirmou a operação; lote desfeito.");
}

export type ContextoMutacaoLimpeza = {
  usuario: UsuarioHospital; usuarioNome: string;
  /** Ciclo de competência legado do router, calculado antes de qualquer DML. */
  camposCicloEnvio?: (db: Db, contas: any[], agora: Date) => Promise<Map<number, Record<string, unknown>>>;
};

/** Função transacional do serviço: testes usam o fluxo real com DB sintético. */
export async function mutarLoteLimpezaAmbulatorial(dbOuter: Db, input: ConcluirLimpezaLoteAmbulatorialInput | RegistrarEnvioLoteAmbulatorialLimpezaInput, contexto: ContextoMutacaoLimpeza, envio: boolean): Promise<MutacaoLoteAmbulatorialLimpezaOutput> {
  const identidade = identidadeLoteAmbulatorialLimpezaSchema.parse(Object.fromEntries(Object.keys(identidadeLoteAmbulatorialLimpezaSchema.shape).map(k => [k, (input as any)[k]])));
  const envioInput = input as RegistrarEnvioLoteAmbulatorialLimpezaInput;
  const protocolo = envio ? exigirConfirmacaoEnvioManual(envioInput.confirmacaoEnvioExterno, envioInput.metodoEnvioConvenio, envioInput.protocoloEnvio) : null;
  return dbOuter.transaction(async (db: Db) => {
    const original = await carregarRevisaoLimpezaAmbulatorial(db, contexto.usuario, identidade);
    if (original.revisao.revisaoEsperada !== input.revisaoEsperada) conflitoSadt("A revisão integral do lote mudou; atualize e revise antes de confirmar novamente.");
    const bloqueios = envio ? original.revisao.bloqueiosEnvio : original.revisao.bloqueiosLimpeza;
    if (bloqueios.length) throw new TRPCError({ code: "PRECONDITION_FAILED", message: bloqueios.join(" ") });
    // Segunda leitura bloqueante antes do DML detecta mudanças/adicionados durante a revisão.
    const conferido = await carregarRevisaoLimpezaAmbulatorial(db, contexto.usuario, identidade);
    if (conferido.revisao.revisaoEsperada !== original.revisao.revisaoEsperada) conflitoSadt("Composição/documentos mudaram durante a revisão. Nenhum lote parcial é permitido.");
    const now = new Date(Math.floor(Date.now() / 1000) * 1000); const nowStr = mysqlDate(now);
    const camposCiclo = envio && contexto.camposCicloEnvio ? await contexto.camposCicloEnvio(db, original.lote.contas, now) : new Map();
    const prova = { versao: 1, identidade, revisao: original.revisao.revisaoEsperada,
      evidencia: original.lote.evidencia, snapshotsHash: hashSadt([...original.lote.snapshots].sort(ORDEM_ID)),
      itensHash: hashSadt([...original.lote.itens].sort(ORDEM_ID)) };
    // TEXT histórico tem limite de bytes. Bloqueia em vez de truncar o manifesto.
    if (Buffer.byteLength(JSON.stringify(prova), "utf8") > 50_000) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Manifesto excede o limite de evidência histórica íntegra. Nenhum lote parcial é permitido." });
    let totalAlteradas = 0;
    for (const conta of [...original.lote.contas].sort(ORDEM_ID)) {
      if (!envio && conta.statusSetor === "concluido") continue;
      const values = envio ? { ...camposCiclo.get(Number(conta.id)), setorAtual: "enviado_convenio", statusSetor: "concluido", entradaSetorAtualEm: now,
        protocoloEnvioConvenio: protocolo, metodoEnvioConvenio: "manual", dataEnvioConvenio: nowStr }
        : { statusSetor: "concluido", limpezaPorId: contexto.usuario.id, limpezaPorNome: contexto.usuarioNome };
      await casConta(db, conta, values);
      await historicoConfirmado(db, { fabricaContaId: conta.id, hospitalEstabelecimentoId: identidade.hospitalEstabelecimentoId,
        setorOrigem: "limpeza_prontuario", setorDestino: envio ? "enviado_convenio" : "limpeza_prontuario",
        acao: envio ? "enviado_convenio" : "limpeza_lote_concluida_v1", usuarioId: contexto.usuario.id, usuarioNome: contexto.usuarioNome,
        dataEntradaSetor: nowStr, dataSaidaSetor: nowStr, duracaoSegundos: 0, valorMovimentado: valorRegraAuditoria(conta),
        observacao: JSON.stringify({ tipo: envio ? "envio_manual_lote_ambulatorial_v1" : "limpeza_lote_ambulatorial_v1", ...prova,
          confirmacaoEnvioExterno: envio, metodo: envio ? "manual" : null, protocolo, transmitiuXml: false }) });
      totalAlteradas++;
    }
    const publicado = await carregarRevisaoLimpezaAmbulatorial(db, contexto.usuario, identidade);
    if (!mesmoConjuntoSadt(ids(original.lote), ids(publicado.lote))
      || hashSadt(original.lote.arquivo) !== hashSadt(publicado.lote.arquivo)
      || hashSadt([...original.lote.snapshots].sort(ORDEM_ID)) !== hashSadt([...publicado.lote.snapshots].sort(ORDEM_ID))
      || hashSadt([...original.lote.itens].sort(ORDEM_ID)) !== hashSadt([...publicado.lote.itens].sort(ORDEM_ID))
      || publicado.lote.contas.some((c: any) => c.tipoAtendimento !== identidade.tipoAtendimento || c.statusSetor !== "concluido"
        || c.setorAtual !== (envio ? "enviado_convenio" : "limpeza_prontuario")
        || (envio && (c.protocoloEnvioConvenio !== protocolo || c.metodoEnvioConvenio !== "manual" || c.dataEnvioConvenio !== nowStr)))) conflitoSadt("Readback integral do lote não confirmado; operação desfeita.");
    return { sucesso: true, ...totais(publicado.lote), totalAlteradas, revisaoEsperada: publicado.revisao.revisaoEsperada,
      mensagem: envio ? "Registro manual do envio externo confirmado para o lote inteiro. Este endpoint não transmitiu XML."
        : "Limpeza concluída para o lote inteiro, sem transmissão ou registro de envio." };
  });
}

/** SQL só projeta agregados de composição integral. Não remove setores da composição
 * nem expõe dados clínicos, protocolos, nomes, XML, URLs, IDs de guias ou itens.
 */
export async function listarLotesLimpezaAmbulatorial(db: Db, usuario: UsuarioHospital, hospitais: number[], filtros: FiltrosLotesAmbulatoriaisLimpeza): Promise<ResumoLotesAmbulatoriaisLimpezaOutput> {
  if (!hospitais.length) return { lotes: [], totalLotes: 0, totalGuias: 0, totalItens: 0, valorTotal: "0.00" };
  const where = sql`fc.hospital_estabelecimento_id IN (${sql.join(hospitais.map(h => sql`${h}`), sql`, `)})
    AND fc.tipo_atendimento IN ('ambulatorio_sadt', 'pronto_socorro')
    ${filtros.convenioId ? sql`AND fc.convenio_id = ${filtros.convenioId}` : sql``}
    ${filtros.competencia ? sql`AND snap.competencia = ${filtros.competencia}` : sql``}
    ${filtros.tipoAtendimento && filtros.tipoAtendimento !== "todos" ? sql`AND fc.tipo_atendimento = ${filtros.tipoAtendimento}` : sql``}`;
  const result = await db.execute(sql`SELECT fc.hospital_estabelecimento_id AS hospitalEstabelecimentoId,
    fc.convenio_id AS convenioId, fc.numero_lote AS numeroLote, snap.competencia AS competencia,
    fc.tipo_atendimento AS tipoAtendimento, fc.arquivo_xml_final_id AS arquivoXmlFinalId,
    COUNT(*) AS totalGuias, SUM(COALESCE(fc.total_itens_xml, 0)) AS totalItens,
    SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0)) AS valorTotal,
    SUM(fc.setor_atual = 'limpeza_prontuario' AND fc.status_setor = 'fila') AS guiasAguardando,
    SUM(fc.setor_atual = 'limpeza_prontuario' AND fc.status_setor = 'em_andamento') AS guiasEmAndamento,
    SUM(fc.setor_atual = 'limpeza_prontuario' AND fc.status_setor = 'concluido') AS guiasConcluidas,
    SUM(fc.setor_atual = 'enviado_convenio') AS guiasEnviadas,
    (SELECT COUNT(*) FROM fabrica_contas integral WHERE integral.arquivo_xml_final_id = fc.arquivo_xml_final_id) AS guiasArquivoIntegral
    FROM fabrica_contas fc LEFT JOIN contas_convenio_resumo snap ON snap.id = fc.conta_convenio_resumo_id
    WHERE ${where} GROUP BY fc.hospital_estabelecimento_id, fc.convenio_id, fc.numero_lote,
      snap.competencia, fc.tipo_atendimento, fc.arquivo_xml_final_id
    HAVING SUM(fc.setor_atual IN ('limpeza_prontuario', 'enviado_convenio')) > 0
    ORDER BY MAX(fc.id) DESC LIMIT ${LIMITES_LIMPEZA_AMBULATORIAL.lotes + 1}`);
  if (!Array.isArray(result?.[0])) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível confirmar a listagem integral de lotes." });
  const rows: any[] = result[0];
  if (rows.length > LIMITES_LIMPEZA_AMBULATORIAL.lotes) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Mais de 100 lotes encontrados. Refine os filtros; a listagem não foi truncada." });
  const lotes: ResumoLoteAmbulatorialLimpeza[] = [];
  for (const row of rows) {
    const parsed = identidadeLoteAmbulatorialLimpezaSchema.safeParse({ hospitalEstabelecimentoId: Number(row.hospitalEstabelecimentoId), convenioId: Number(row.convenioId), numeroLote: row.numeroLote,
      competencia: row.competencia, tipoAtendimento: row.tipoAtendimento, arquivoXmlFinalId: Number(row.arquivoXmlFinalId) });
    if (!parsed.success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Há lote sem identidade XML completa. Reconcilie o documento antes de usar a limpeza por lote." });
    const identidade = parsed.data;
    if (!hospitais.includes(identidade.hospitalEstabelecimentoId)) throw new TRPCError({ code: "FORBIDDEN", message: "Hospital do lote não autorizado." });
    await autorizar(db, usuario, identidade, "visualizar");
    const totalGuias = Number(row.totalGuias), totalItens = Number(row.totalItens);
    const guiasAguardando = Number(row.guiasAguardando), guiasEmAndamento = Number(row.guiasEmAndamento), guiasConcluidas = Number(row.guiasConcluidas), guiasEnviadas = Number(row.guiasEnviadas);
    const bloqueado = Number(row.guiasArquivoIntegral) !== totalGuias || totalGuias > LIMITES_LIMPEZA_AMBULATORIAL.guias || totalItens > LIMITES_LIMPEZA_AMBULATORIAL.itens
      || guiasAguardando + guiasEmAndamento + guiasConcluidas + guiasEnviadas !== totalGuias || (guiasEnviadas > 0 && guiasEnviadas !== totalGuias);
    lotes.push({ ...identidade, chaveGrupo: hashSadt(identidade), totalGuias, totalItens, valorTotal: new Decimal(String(row.valorTotal)).toFixed(2),
      guiasAguardando, guiasEmAndamento, guiasConcluidas, guiasEnviadas,
      statusLote: bloqueado ? "bloqueado" : guiasEnviadas === totalGuias ? "enviado_convenio" : guiasConcluidas === totalGuias ? "limpeza_concluida" : "aguardando_limpeza" });
  }
  return { lotes, totalLotes: lotes.length, totalGuias: lotes.reduce((n, l) => n + l.totalGuias, 0), totalItens: lotes.reduce((n, l) => n + l.totalItens, 0),
    valorTotal: lotes.reduce((n, l) => n.plus(l.valorTotal), new Decimal(0)).toFixed(2) };
}

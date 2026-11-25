import { carregarIntegridadeLoteInternacao, parseValorMonetarioInternacao } from "../fabricaInternacaoLoteIntegridade";
import { registrosAnsEquivalentes } from "../convenioAnsCatalogo";
import { hashSadt } from "../fabricaSadtIntegridade";
import { readFileSync } from "node:fs";
import { carregarIntegridadeSadt, hashXmlSadt, mesmoConjuntoSadt, atualizarContaSadtCas, affectedSadt } from "../fabricaSadtIntegridade";
import { exigirAprovacaoExternaParaSaida, revisaoDocumentalExterna, versaoContaExterna, protocoloExternoReal } from "../fabricaAuditoriaExternaAmbulatorial";
import { ehTipoAmbulatorialPS } from "../../shared/fabricaEscopoAtendimento";
import { exigirConvenioDoEstabelecimento } from "../recursoGlosaPermissions";
import { exigirSetorColaborador, exigirSetoresLoteColaborador } from "../fabricaPerfilColaborador";
import { and, eq, inArray } from "drizzle-orm";
import {
  convenios,
  credenciaisPortais,
  estabelecimentos,
  fabricaContas,
  fabricaHistoricoFluxo,
  filaEnvioXmlPortal,
  users,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { logger } from "../_core/logger";
import {
  obterSenhaParaRobo,
  validarCaminhoContidoXmlRpa,
  validarUrlPortalConvenio,
} from "./cofreCredenciais";
import { RoboBase, LoteParaEnvioRpa } from "./RoboBase";
import type { ResultadoCicloGrupoRpa, ResultadoEnvioLoteRpa } from "./RoboBase";
import { RoboUnimed } from "./robos/RoboUnimed";
import { RoboIpasgo } from "./robos/RoboIpasgo";
import { RoboCassi } from "./robos/RoboCassi";
import { RoboSaudeCaixa } from "./robos/RoboSaudeCaixa";

/**
 * A estrutura física da tabela `fila_envio_xml_portal` e das colunas adicionais de `credenciais_portais`
 * é gerida exclusivamente pela migração 0145 e seu executor restrito (sem DDL em runtime).
 */
export async function garantirTabelasRpaEnvio(_dbArg?: any): Promise<void> {
  // Sem CREATE/ALTER TABLE em requisições HTTP.
}

export function obterAdapterEnvioConvenio(
  convenioNome?: string | null,
  registroAns?: string | null
): RoboBase {
  const nomeNorm = String(convenioNome || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  const ansLimpo = String(registroAns || "").replace(/\D/g, "");

  if (nomeNorm.includes("UNIMED") || ansLimpo === "382876") {
    return new RoboUnimed();
  }
  if (nomeNorm.includes("IPASGO") || ansLimpo === "417548") {
    return new RoboIpasgo();
  }
  if (nomeNorm.includes("CASSI") || ansLimpo === "346659") {
    return new RoboCassi();
  }
  if (nomeNorm.includes("CAIXA") || ansLimpo === "312924") {
    return new RoboSaudeCaixa();
  }

  return new RoboUnimed();
}

function toMysqlDateTime(date: Date = new Date()): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function affectedRowsOf(res: any): number {
  const header = Array.isArray(res) ? res[0] : res;
  return Number(header?.affectedRows ?? header?.rowsAffected ?? 0);
}

/**
 * Executa um ciclo do Worker RPA agrupando lotes pendentes por (estabelecimentoId, convenioId).
 * Exige escopo hospitalar explícito, claim atômico por lote (LIBERADO_ENVIO -> PROCESSANDO_ROBO),
 * credencial proprietária do hospital e URL HTTPS aprovada por convênio.
 */
const TIPOS_LOTE_INTERNACAO_RPA = ["internacao", "cirurgico", "hospital_dia"] as const;

function ehTipoLoteInternacaoRpa(tipo: unknown): boolean {
  return (TIPOS_LOTE_INTERNACAO_RPA as readonly string[]).includes(String(tipo || ""));
}

function numeroLoteRealInternacao(numeroLote: unknown): string | null {
  const num = String(numeroLote || "").trim();
  return num && !/^LOTE-FAB-\d+$/i.test(num) ? num : null;
}

export async function executarCicloEnvioXmlRpa(opcoes: {
  loteIds?: number[];
  modoExecucao?: "simulacao" | "producao";
  estabelecimentoIdFiltro?: number | null;
  convenioIdFiltro?: number | null;
  estabelecimentosAutorizadosIds: number[];
  usuarioIdExecutor?: number;
  usuarioNomeExecutor?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Banco de dados indisponível.");

  // O router fornece o ID autenticado; papel/nome nunca são aceitos das opções.
  // Seleção mínima do principal, sem ler senha, sessão ou outros segredos.
  const carregarExecutor = async (connection: any, lock = false) => {
    const id = opcoes.usuarioIdExecutor;
    if (!Number.isSafeInteger(id) || Number(id) <= 0) throw new Error("Executor autenticado obrigatório para o ciclo RPA.");
    let query = connection.select({ id: users.id, role: users.role, name: users.name }).from(users).where(eq(users.id, Number(id)));
    if (lock) query = query.for("update");
    const rows = await query;
    if (rows.length !== 1 || Number(rows[0].id) !== id || !["user", "admin", "tasy_user"].includes(rows[0].role)) throw new Error("Principal executor RPA não validado.");
    return rows[0] as { id: number; role: string; name: string | null };
  };
  await carregarExecutor(db);

  const autorizadosSet = new Set(
    (opcoes.estabelecimentosAutorizadosIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );
  if (autorizadosSet.size === 0) {
    throw new Error("Nenhum estabelecimento autorizado para execução do ciclo RPA.");
  }

  const modoExecucao = opcoes.modoExecucao || "simulacao";

  // 1. Buscar lotes na fila restritos aos hospitais autorizados e ao status LIBERADO_ENVIO
  const todosLotesFila = await db
    .select({
      id: filaEnvioXmlPortal.id,
      estabelecimentoId: filaEnvioXmlPortal.estabelecimentoId,
      convenioId: filaEnvioXmlPortal.convenioId,
      fabricaContaId: filaEnvioXmlPortal.fabricaContaId,
      arquivoId: filaEnvioXmlPortal.arquivoId,
      hashXml: filaEnvioXmlPortal.hashXml,
      resumoGuiasJson: filaEnvioXmlPortal.resumoGuiasJson,
      nomeArquivo: filaEnvioXmlPortal.nomeArquivo,
      numeroLote: filaEnvioXmlPortal.numeroLote,
      registroAns: filaEnvioXmlPortal.registroAns,
      qtdGuias: filaEnvioXmlPortal.qtdGuias,
      valorTotal: filaEnvioXmlPortal.valorTotal,
      caminhoArquivoXml: filaEnvioXmlPortal.caminhoArquivoXml,
      statusEsteira: filaEnvioXmlPortal.statusEsteira,
      tentativas: filaEnvioXmlPortal.tentativas,
      estabelecimentoNome: estabelecimentos.nome,
      convenioNome: convenios.nome,
    })
    .from(filaEnvioXmlPortal)
    .leftJoin(
      estabelecimentos,
      eq(filaEnvioXmlPortal.estabelecimentoId, estabelecimentos.id)
    )
    .leftJoin(convenios, eq(filaEnvioXmlPortal.convenioId, convenios.id))
    .where(
      and(
        eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO"),
        inArray(
          filaEnvioXmlPortal.estabelecimentoId,
          Array.from(autorizadosSet)
        )
      )
    );

  const lotesElegiveis = todosLotesFila
    .filter((lote) => {
      if (!autorizadosSet.has(Number(lote.estabelecimentoId))) {
        return false;
      }
      if (lote.statusEsteira !== "LIBERADO_ENVIO") {
        return false;
      }
      if (opcoes.loteIds && opcoes.loteIds.length > 0) {
        if (!opcoes.loteIds.includes(Number(lote.id))) return false;
      }
      if (
        opcoes.estabelecimentoIdFiltro &&
        Number(lote.estabelecimentoId) !== Number(opcoes.estabelecimentoIdFiltro)
      ) {
        return false;
      }
      if (
        opcoes.convenioIdFiltro &&
        Number(lote.convenioId) !== Number(opcoes.convenioIdFiltro)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.estabelecimentoId !== b.estabelecimentoId) {
        return a.estabelecimentoId - b.estabelecimentoId;
      }
      if (a.convenioId !== b.convenioId) {
        return a.convenioId - b.convenioId;
      }
      return a.id - b.id;
    });

  if (lotesElegiveis.length === 0) {
    return {
      totalGrupos: 0,
      totalLotesProcessados: 0,
      protocolados: 0,
      simuladosOk: 0,
      erros: 0,
      detalhesGrupos: [],
      mensagem: "Nenhum lote autorizado na fila com status LIBERADO_ENVIO para processar.",
    };
  }

  // 2. Agrupar em memória por chave estrita: (estabelecimentoId, convenioId)
  const gruposEnvio = new Map<string, typeof lotesElegiveis>();
  for (const lote of lotesElegiveis) {
    const chave = `${lote.estabelecimentoId}::${lote.convenioId}`;
    const lista = gruposEnvio.get(chave) || [];
    lista.push(lote);
    gruposEnvio.set(chave, lista);
  }

  // Carregar credenciais apenas dos estabelecimentos autorizados (sem fallback entre hospitais ou credencial sem unidade)
  const todasCredenciais = await db
    .select()
    .from(credenciaisPortais)
    .where(
      inArray(
        credenciaisPortais.estabelecimentoId,
        Array.from(autorizadosSet)
      )
    );

  let totalLotesProcessados = 0;
  let protocolados = 0;
  let simuladosOk = 0;
  let erros = 0;
  const detalhesGrupos: any[] = [];

  // 3. Processar cada grupo (Hospital + Convênio) em uma sessão isolada
  for (const [, listaLotesCandidatos] of gruposEnvio.entries()) {
    const primeiro = listaLotesCandidatos[0];
    const estabId = Number(primeiro.estabelecimentoId);
    const convId = Number(primeiro.convenioId);

    const autorizarGrupo = async (connection: any, lock = false) => {
      const executor = await carregarExecutor(connection, lock);
      await exigirConvenioDoEstabelecimento(executor.id, convId, estabId, "editar", connection);
      return executor;
    };
    await autorizarGrupo(db);

    // Exige credencial exclusivamente vinculada ao hospital proprietário e ao convênio (sem fallback nulo)
    const credEspecifica = todasCredenciais.find(
      (c: any) =>
        c.ativo === "sim" &&
        Number(c.convenioId) === convId &&
        Number(c.estabelecimentoId) === estabId
    );

    if (!credEspecifica) {
      const msgSemCred = `Credencial proprietária não cadastrada no Cofre para o hospital "${primeiro.estabelecimentoNome || `#${estabId}`}" no convênio "${primeiro.convenioNome || `#${convId}`}".`;
      for (const lote of listaLotesCandidatos) {
        await db
          .update(filaEnvioXmlPortal)
          .set({
            statusEsteira: "ERRO_CREDENCIAL",
            mensagemPortal: msgSemCred,
          })
          .where(
            and(
              eq(filaEnvioXmlPortal.id, lote.id),
              eq(filaEnvioXmlPortal.estabelecimentoId, estabId),
              eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")
            )
          );
        erros++;
        totalLotesProcessados++;
      }
      detalhesGrupos.push({
        estabelecimentoId: estabId,
        estabelecimentoNome: primeiro.estabelecimentoNome,
        convenioId: convId,
        convenioNome: primeiro.convenioNome,
        sucessoLogin: false,
        mensagem: msgSemCred,
        qtdLotes: listaLotesCandidatos.length,
      });
      continue;
    }

    if (credEspecifica.statusCredencial === "SENHA_INVALIDA") {
      const msgBloq = `Trava Anti-Bloqueio ativa: A credencial de "${primeiro.estabelecimentoNome}" para "${primeiro.convenioNome}" está marcada como SENHA_INVALIDA. Atualize a senha no Cofre antes de reenviar.`;
      for (const lote of listaLotesCandidatos) {
        await db
          .update(filaEnvioXmlPortal)
          .set({
            statusEsteira: "ERRO_CREDENCIAL",
            mensagemPortal: msgBloq,
          })
          .where(
            and(
              eq(filaEnvioXmlPortal.id, lote.id),
              eq(filaEnvioXmlPortal.estabelecimentoId, estabId),
              eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")
            )
          );
        erros++;
        totalLotesProcessados++;
      }
      detalhesGrupos.push({
        estabelecimentoId: estabId,
        estabelecimentoNome: primeiro.estabelecimentoNome,
        convenioId: convId,
        convenioNome: primeiro.convenioNome,
        sucessoLogin: false,
        mensagem: msgBloq,
        qtdLotes: listaLotesCandidatos.length,
      });
      continue;
    }

    // Validar a URL do portal contra a allowlist HTTPS da operadora e decifrar a senha ANTES do claim
    let urlPortalValidada: string;
    let senhaPlana: string;
    try {
      urlPortalValidada = validarUrlPortalConvenio(
        credEspecifica.urlLogin ||
          "https://www.unimedgoiania.coop.br/wps/portal/usuariosunimed",
        primeiro.convenioNome,
        primeiro.registroAns || credEspecifica.registroAns
      );
      senhaPlana = obterSenhaParaRobo(credEspecifica.senha);
    } catch (errSeguranca: any) {
      const msgSeguranca = "Falha na validação de segurança da credencial/URL do portal; confira a configuração autorizada no cofre.";
      for (const lote of listaLotesCandidatos) {
        await db
          .update(filaEnvioXmlPortal)
          .set({
            statusEsteira: "ERRO_CREDENCIAL",
            mensagemPortal: msgSeguranca,
          })
          .where(
            and(
              eq(filaEnvioXmlPortal.id, lote.id),
              eq(filaEnvioXmlPortal.estabelecimentoId, estabId),
              eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")
            )
          );
        erros++;
        totalLotesProcessados++;
      }
      detalhesGrupos.push({
        estabelecimentoId: estabId,
        estabelecimentoNome: primeiro.estabelecimentoNome,
        convenioId: convId,
        convenioNome: primeiro.convenioNome,
        sucessoLogin: false,
        mensagem: msgSeguranca,
        qtdLotes: listaLotesCandidatos.length,
      });
      continue;
    }

    // Pré-validação SADT/Internação ANTES do adapter/claim; nunca mistura mãe de Internação com irmãs SADT.
    const revisoesSadt = new Map<number, string>();
    const revisoesInternacao = new Map<number, string>();
    const revisoesExternas = new Map<number, Map<number, string>>();
    const validarSadtFila = async (tx: any, candidato: any, revalidar = false) => {
      const executor = await autorizarGrupo(tx, true);
      const maes = await tx.select().from(fabricaContas).where(eq(fabricaContas.id, Number(candidato.fabricaContaId))).for("update");
      const mae = maes[0];
      if (maes.length !== 1 || Number(mae.hospitalEstabelecimentoId) !== estabId || Number(mae.convenioId) !== convId) throw new Error("SADT_OWNER_INVALID");
      const validarSaida = async (contas: any[]) => {
        await exigirSetoresLoteColaborador(tx, executor, contas);
        const revisoes = new Map<number, string>();
        for (const conta of contas) {
          if (!ehTipoAmbulatorialPS(conta.tipoAtendimento)) continue;
          const doc = await revisaoDocumentalExterna(tx, conta);
          if (!doc.integra || !["conforme", "revisado"].includes(conta.statusAuditoriaRegras) || Number(conta.totalDivergenciasRegras) !== 0 || conta.statusSetor !== "concluido" || !["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario"].includes(conta.setorAtual) || conta.numeroLote !== candidato.numeroLote || (candidato.arquivoId != null && Number(conta.arquivoXmlFinalId) !== Number(candidato.arquivoId))) throw new Error("AMBULATORIAL_ACK_INELIGIBLE");
          await exigirAprovacaoExternaParaSaida(tx, executor.id, conta, doc);
          const versao = versaoContaExterna(conta, doc);
          if (revalidar && revisoesExternas.get(candidato.id)?.get(Number(conta.id)) !== versao) throw new Error("EXTERNAL_REVISION_CHANGED_AFTER_ACK");
          revisoes.set(Number(conta.id), versao);
        }
        if (revalidar && !mesmoConjuntoSadt([...revisoes.keys()], [...(revisoesExternas.get(candidato.id)?.keys() || [])])) throw new Error("EXTERNAL_ACCOUNT_TYPE_CHANGED_AFTER_ACK");
        if (!revalidar) revisoesExternas.set(candidato.id, revisoes);
      };
      if (mae.tipoAtendimento !== "ambulatorio_sadt") {
        if (ehTipoLoteInternacaoRpa(mae.tipoAtendimento)) {
          // F2: Lote de Internação na fila RPA exige arquivoId não-nulo coerente com a mãe,
          // manifesto exato (resumoGuiasJson + qtdGuias + hashXml dos bytes em disco),
          // igualdade integral de todas as contas vinculadas ao arquivo e ao lote (sem irmã
          // deixada para trás ou de outro arquivo) e auditoria limpa em todas as contas.
          const numLoteInternacao = numeroLoteRealInternacao(candidato.numeroLote);
          const arquivoIdCandidato = candidato.arquivoId != null ? Number(candidato.arquivoId) : null;
          const arquivoIdMae = mae.arquivoXmlFinalId != null ? Number(mae.arquivoXmlFinalId) : null;
          if (
            !numLoteInternacao ||
            !arquivoIdCandidato ||
            !Number.isSafeInteger(arquivoIdCandidato) ||
            arquivoIdCandidato <= 0 ||
            !arquivoIdMae ||
            arquivoIdCandidato !== arquivoIdMae
          ) {
            throw new Error("INTERNACAO_FILE_INVALID");
          }

          // Seleciona TODAS as contas ligadas a este arquivo SEM filtrar setor/lote/convênio
          const contasPorArquivo = await tx
            .select()
            .from(fabricaContas)
            .where(eq(fabricaContas.arquivoXmlFinalId, arquivoIdCandidato))
            .for("update");
          // Seleciona TODAS as contas de Internação do mesmo (hospital, convênio, lote) em qualquer setor
          // para impedir que irmã retida em outro setor ou vinculada a outro XML seja deixada para trás.
          const contasInternacaoPorLote = await tx
            .select()
            .from(fabricaContas)
            .where(
              and(
                eq(fabricaContas.hospitalEstabelecimentoId, estabId),
                eq(fabricaContas.convenioId, convId),
                inArray(fabricaContas.tipoAtendimento, [...TIPOS_LOTE_INTERNACAO_RPA]),
                eq(fabricaContas.numeroLote, numLoteInternacao),
              ),
            )
            .for("update");

          const contasInternacaoPorArquivo = (contasPorArquivo || []).filter((c: any) =>
            ehTipoLoteInternacaoRpa(c.tipoAtendimento),
          );
          const contasNaoInternacaoPorArquivo = (contasPorArquivo || []).filter(
            (c: any) => !ehTipoLoteInternacaoRpa(c.tipoAtendimento),
          );
          const idsInternacaoArquivo = contasInternacaoPorArquivo.map((c: any) => Number(c.id));
          const idsInternacaoLote = (contasInternacaoPorLote || []).map((c: any) => Number(c.id));
          if (
            idsInternacaoArquivo.length === 0 ||
            !idsInternacaoArquivo.includes(Number(mae.id)) ||
            !mesmoConjuntoSadt(idsInternacaoArquivo, idsInternacaoLote)
          ) {
            throw new Error("INTERNACAO_SIBLINGS_INCOHERENT");
          }

          const contasInternacao = [...contasInternacaoPorArquivo].sort(
            (a: any, b: any) => Number(a.id) - Number(b.id),
          );
          for (const conta of contasInternacao) {
            if (
              Number(conta.hospitalEstabelecimentoId) !== estabId ||
              Number(conta.convenioId) !== convId ||
              !ehTipoLoteInternacaoRpa(conta.tipoAtendimento) ||
              conta.setorAtual !== "limpeza_prontuario" ||
              conta.statusSetor !== "concluido" ||
              String(conta.numeroLote || "") !== numLoteInternacao ||
              Number(conta.arquivoXmlFinalId) !== arquivoIdCandidato ||
              !["conforme", "revisado"].includes(String(conta.statusAuditoriaRegras)) ||
              conta.totalDivergenciasRegras == null ||
              Number(conta.totalDivergenciasRegras) !== 0
            ) {
              throw new Error("INTERNACAO_ACK_INELIGIBLE");
            }
          }

          const manifestoFila = candidato.resumoGuiasJson;
          const hashCandidato = String(candidato.hashXml || "").trim();
          const guiasManifesto = Array.isArray(manifestoFila)
            ? manifestoFila.map((g: any) => String(g?.numeroGuia || "").trim())
            : [];
          if (
            !Array.isArray(manifestoFila) ||
            guiasManifesto.length === 0 ||
            guiasManifesto.some((g) => !g) ||
            new Set(guiasManifesto).size !== guiasManifesto.length ||
            Number(candidato.qtdGuias) !== guiasManifesto.length ||
            !/^[a-f0-9]{64}$/i.test(hashCandidato) ||
            hashXmlSadt(readFileSync(validarCaminhoContidoXmlRpa(process.cwd(), candidato.caminhoArquivoXml))) !== hashCandidato
          ) {
            throw new Error("INTERNACAO_MANIFEST_INVALID");
          }

          // Preserva contrato PR #228: mãe hospitalar isolada (sem irmãs de internação) que
          // coexiste no mesmo arquivo sintético com conta SADT nunca expande nem replica SADT.
          if (contasInternacao.length === 1 && contasNaoInternacaoPorArquivo.length > 0) {
            const guiasPorArquivo = (contasPorArquivo || []).map((c: any) => String(c.numeroGuia || "").trim());
            if (!mesmoConjuntoSadt(guiasManifesto, guiasPorArquivo)) {
              throw new Error("INTERNACAO_MANIFEST_INVALID");
            }
            await validarSaida(maes);
            return null;
          }

          if (
            contasNaoInternacaoPorArquivo.length > 0 ||
            guiasManifesto.length !== contasInternacao.length ||
            !mesmoConjuntoSadt(
              guiasManifesto,
              contasInternacao.map((c: any) => String(c.numeroGuia || "").trim()),
            )
          ) {
            throw new Error("INTERNACAO_MANIFEST_INVALID");
          }

          // Caminho de lote real: os bytes protegidos são parseados, e todas as
          // contas, irmãs, snapshots/evidências e itens precisam estar auditados.
          // Repetido na TX de publicação após ACK: a fila não substitui o XML.
          const lote = await carregarIntegridadeLoteInternacao(tx, executor.id, {
            hospitalEstabelecimentoId: estabId,
            convenioId: convId,
            numeroLote: numLoteInternacao,
            arquivoXmlFinalId: arquivoIdCandidato,
            contaIdsEsperadas: idsInternacaoArquivo,
          }, { exigirElegivelEnvio: true, exigirEvidenciaSnapshot: true });
          if (lote.xmlHash !== hashCandidato ||
              !registrosAnsEquivalentes(String(candidato.registroAns ?? ""), lote.manifesto.registroAns) ||
              parseValorMonetarioInternacao(candidato.valorTotal, "fila.valorTotal", true)!.toFixed(2) !== lote.manifesto.valorTotalLote ||
              !mesmoConjuntoSadt(guiasManifesto, lote.manifesto.guias.map(g => g.numeroGuia))) {
            throw new Error("INTERNACAO_REAL_XML_MANIFEST_INVALID");
          }
          await validarSaida(lote.contas);
          return {
            modo: "internacao" as const,
            contas: lote.contas,
            revisao: hashSadt({ revisao: lote.revisao, snapshots: lote.snapshots, itens: lote.itens }),
          };
        }
        await validarSaida(maes);
        return null;
      }
      if (!mae.arquivoXmlFinalId || (candidato.arquivoId != null && Number(candidato.arquivoId) !== Number(mae.arquivoXmlFinalId))) throw new Error("SADT_FILE_INVALID");
      // Fila legada pode não ter arquivoId: hash dos bytes + manifesto protegido da mãe vinculam o arquivo real, nunca um ID inventado.
      const lote = await carregarIntegridadeSadt(tx, { hospitalEstabelecimentoId: estabId, convenioId: convId, numeroLote: candidato.numeroLote, arquivoXmlFinalId: Number(mae.arquivoXmlFinalId) }, { exigirElegivel: true });
      const manifestoFila = candidato.resumoGuiasJson;
      if (!Array.isArray(manifestoFila) || !mesmoConjuntoSadt(manifestoFila.map((g: any) => String(g.numeroGuia)), lote.manifesto.guias.map(g => g.numeroGuia)) || Number(candidato.qtdGuias) !== lote.contas.length || candidato.hashXml !== lote.evidencia.xmlHash || hashXmlSadt(readFileSync(validarCaminhoContidoXmlRpa(process.cwd(), candidato.caminhoArquivoXml))) !== lote.evidencia.xmlHash) throw new Error("SADT_MANIFEST_INVALID");
      await validarSaida(lote.contas);
      return { modo: "sadt" as const, contas: lote.contas, revisao: lote.revisao };
    };
    // Claim atômico lote a lote: somente lotes que ainda estão em LIBERADO_ENVIO entram na sessão
    const listaLotesReivindicados: typeof listaLotesCandidatos = [];
    for (const candidato of listaLotesCandidatos) {
      try {
        validarCaminhoContidoXmlRpa(process.cwd(), candidato.caminhoArquivoXml);
      } catch (errPath: any) {
        await db
          .update(filaEnvioXmlPortal)
          .set({
            statusEsteira: "ERRO_ROBO",
            mensagemPortal: "Caminho de arquivo XML inválido ou fora do diretório privado autorizado.",
          })
          .where(
            and(
              eq(filaEnvioXmlPortal.id, candidato.id),
              eq(filaEnvioXmlPortal.estabelecimentoId, estabId),
              eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")
            )
          );
        erros++;
        totalLotesProcessados++;
        continue;
      }

      if (candidato.fabricaContaId) {
        try {
          const validado = await db.transaction((tx: any) => validarSadtFila(tx, candidato));
          if (validado?.modo === "sadt") revisoesSadt.set(candidato.id, validado.revisao);
          else if (validado?.modo === "internacao") revisoesInternacao.set(candidato.id, validado.revisao);
        } catch {
          await db.update(filaEnvioXmlPortal).set({ statusEsteira: "ERRO_ROBO", mensagemPortal: "Pré-validação de autorização/identidade/arquivo/snapshot/manifesto/aprovação externa falhou. Nenhuma transmissão iniciada; reconcilie o lote autorizado." }).where(and(eq(filaEnvioXmlPortal.id, candidato.id), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId), eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")));
          erros++; totalLotesProcessados++; continue;
        }
      } else {
        const executor = await autorizarGrupo(db);
        await exigirSetorColaborador(db, executor, ["limpeza_prontuario", "recursos"], [estabId]);
      }
      const claimRes = await db
        .update(filaEnvioXmlPortal)
        .set({
          statusEsteira: "PROCESSANDO_ROBO",
          modoExecucao,
        })
        .where(
          and(
            eq(filaEnvioXmlPortal.id, candidato.id),
            eq(filaEnvioXmlPortal.estabelecimentoId, estabId),
            eq(filaEnvioXmlPortal.convenioId, convId),
            eq(filaEnvioXmlPortal.statusEsteira, "LIBERADO_ENVIO")
          )
        );

      if (affectedRowsOf(claimRes) === 1) {
        listaLotesReivindicados.push(candidato);
      }
    }

    if (listaLotesReivindicados.length === 0) {
      continue;
    }

    const lotesParaAdapter: LoteParaEnvioRpa[] = listaLotesReivindicados.map((l) => ({
      filaId: l.id,
      numeroLote: l.numeroLote,
      nomeArquivo: l.nomeArquivo,
      caminhoXml: l.caminhoArquivoXml,
      qtdGuias: l.qtdGuias,
      valorTotal: Number(l.valorTotal || 0),
      fabricaContaId: l.fabricaContaId,
    }));

    const mensagemIncerta = "Resultado de envio incerto. Reconcilie o lote no portal antes de qualquer reenvio.";
    const resultadoIncerto = (lote: LoteParaEnvioRpa): ResultadoEnvioLoteRpa => ({
      filaId: lote.filaId,
      numeroLote: lote.numeroLote,
      sucesso: false,
      status: "AGUARDANDO_PORTAL",
      protocolo: null,
      mensagem: mensagemIncerta,
    });
    let resultadoGrupo: ResultadoCicloGrupoRpa;
    let dispatchIniciado = false;
    try {
      const adapter = obterAdapterEnvioConvenio(
        primeiro.convenioNome,
        primeiro.registroAns || credEspecifica.registroAns
      );
      const chamarAdapter = () => {
        dispatchIniciado = true;
        return Promise.resolve(adapter.enviarLotesXml(
          {
            url: urlPortalValidada,
            login: credEspecifica.login,
            senha: senhaPlana,
            estabelecimentoId: estabId,
            convenioId: convId,
            codigoPrestadorOperadora: credEspecifica.codigoPrestadorOperadora,
            registroAns: credEspecifica.registroAns,
            parametrosExtras: (credEspecifica.parametrosExtras as any) || null,
          },
          lotesParaAdapter,
          { modoExecucao }
        )).then(value => ({ value }), () => ({ value: null }));
      };
      // Refinamento de F2 apenas para lote REAL de internação. Não introduzir TX
      // read-only nova no envio individual legado PR228 ou em grupos só SADT.
      const dispatch = revisoesInternacao.size ? await db.transaction(async (tx: any) => {
        // Current reads com locks na fila/identidade e testemunha integral.
        // Não há COMMIT/await entre a última validação e a entrada no adapter.
        await autorizarGrupo(tx, true);
        for (const lote of listaLotesReivindicados) {
          const fila = await tx.select().from(filaEnvioXmlPortal).where(and(eq(filaEnvioXmlPortal.id, lote.id), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId))).for("update");
          if (fila.length !== 1 || fila[0].statusEsteira !== "PROCESSANDO_ROBO" || ["fabricaContaId", "arquivoId", "numeroLote", "hashXml", "caminhoArquivoXml", "qtdGuias", "registroAns", "valorTotal"].some(key => fila[0][key] !== (lote as any)[key]) || JSON.stringify(fila[0].resumoGuiasJson) !== JSON.stringify(lote.resumoGuiasJson)) throw new Error("QUEUE_CHANGED_BEFORE_DISPATCH");
          if (lote.fabricaContaId) {
            const validado = await validarSadtFila(tx, lote, true);
            if (revisoesInternacao.has(lote.id) && validado?.modo !== "internacao") throw new Error("INTERNACAO_MODE_CHANGED_BEFORE_DISPATCH");
            if (revisoesSadt.has(lote.id) && validado?.modo !== "sadt") throw new Error("SADT_MODE_CHANGED_BEFORE_DISPATCH");
            if (validado?.modo === "internacao" && revisoesInternacao.get(lote.id) !== validado.revisao) throw new Error("INTERNACAO_REVISION_CHANGED_BEFORE_DISPATCH");
            if (validado?.modo === "sadt" && revisoesSadt.get(lote.id) !== validado.revisao) throw new Error("SADT_REVISION_CHANGED_BEFORE_DISPATCH");
          } else {
            const executor = await autorizarGrupo(tx, true);
            await exigirSetorColaborador(tx, executor, ["limpeza_prontuario", "recursos"], [estabId]);
          }
        }
        // Não assimilar a Promise na TX: locks protegem a fronteira de dispatch,
        // não uma sessão remota longa. ACK terá a revalidação/publicação existente.
        return { resultado: chamarAdapter() };
      }) : { resultado: chamarAdapter() };
      const retorno = await dispatch.resultado;
      if (!retorno.value) throw new Error("ADAPTER_RESULT_UNCERTAIN");
      resultadoGrupo = retorno.value;
      if (!resultadoGrupo || !Array.isArray(resultadoGrupo.resultadosLotes)) {
        throw new Error("Retorno de adapter RPA inválido.");
      }
    } catch {
      if (!dispatchIniciado) {
        // Claim obsoleto antes de qualquer adapter: falha fechado, sem publicação.
        // Falha de persistência conserva PROCESSANDO, nunca libera retry implícito.
        for (const lote of listaLotesReivindicados) {
          try {
            await db.update(filaEnvioXmlPortal).set({ statusEsteira: "ERRO_ROBO", mensagemPortal: "Revisão/identidade alterada antes do dispatch. Nenhuma transmissão iniciada; reconcilie o lote." }).where(and(eq(filaEnvioXmlPortal.id, lote.id), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId), eq(filaEnvioXmlPortal.statusEsteira, "PROCESSANDO_ROBO")));
          } catch { /* Claim não elegível permanece para reconciliação local. */ }
          erros++; totalLotesProcessados++;
        }
        continue;
      }
      // O adapter pode ter transmitido antes de lançar (inclusive no finally).
      // Não divulgar a exceção, senha, XML, URL ou conteúdo da página.
      logger.error({
        message: "[RPA Envio] Adapter interrompido após claim; reconciliação obrigatória.",
        estabelecimentoId: estabId,
        convenioId: convId,
        qtdLotes: listaLotesReivindicados.length,
      });
      resultadoGrupo = {
        estabelecimentoId: estabId,
        convenioId: convId,
        loginSucesso: false,
        mensagemLogin: mensagemIncerta,
        resultadosLotes: [],
      };
    }

    // Todo claim recebe exatamente um desfecho, mesmo se o adapter omitir um
    // lote, duplicar resultados ou retornar outro grupo. Não deixar PROCESSANDO.
    const resultadosAdapter = resultadoGrupo.resultadosLotes;
    resultadoGrupo.resultadosLotes = lotesParaAdapter.map((lote) => {
      const correspondentes = resultadosAdapter.filter((r) => r && r.filaId === lote.filaId);
      if (resultadoGrupo.estabelecimentoId !== estabId ||
          resultadoGrupo.convenioId !== convId || correspondentes.length !== 1 ||
          correspondentes[0].numeroLote !== lote.numeroLote) return resultadoIncerto(lote);
      const resultado = correspondentes[0] as ResultadoEnvioLoteRpa & { envioIniciado?: boolean };
      const erro = ["ERRO_ROBO", "ERRO_PORTAL", "ERRO_CREDENCIAL"].includes(resultado.status);
      // Contrato aditivo: somente envioIniciado=false comprovado pelo adapter
      // autoriza um erro pré-envio a continuar elegível. Ausência é incerteza.
      const erroPreEnvio = resultado.envioIniciado === false ||
        (!resultadoGrupo.loginSucesso && resultadoGrupo.credencialInvalida &&
          resultado.status === "ERRO_CREDENCIAL");
      if (resultado.status === "PROTOCOLADO") {
        try { protocoloExternoReal(resultado.protocolo); }
        catch { return { ...resultado, ...resultadoIncerto(lote) }; }
      }
      if (modoExecucao === "producao" &&
          ((erro && !erroPreEnvio) || resultado.status === "SIMULADO_OK")) {
        return { ...resultado, ...resultadoIncerto(lote) };
      }
      return resultado.status === "PROTOCOLADO" ? resultado : { ...resultado, protocolo: null };
    });

    // Atualizar status da credencial no Cofre apenas quando houve tentativa real em produção
    if (modoExecucao === "producao") {
      if (!resultadoGrupo.loginSucesso && resultadoGrupo.credencialInvalida) {
        await db
          .update(credenciaisPortais)
          .set({
            statusCredencial: "SENHA_INVALIDA",
            statusAcesso: "erro",
            mensagemErro:
              resultadoGrupo.mensagemLogin || "Usuário ou senha inválidos no portal",
            ultimoAcesso: new Date(),
          })
          .where(
            and(
              eq(credenciaisPortais.id, credEspecifica.id),
              eq(credenciaisPortais.estabelecimentoId, estabId)
            )
          );
      } else if (resultadoGrupo.loginSucesso) {
        await db
          .update(credenciaisPortais)
          .set({
            statusCredencial: "ATIVA",
            statusAcesso: "sucesso",
            mensagemErro: null,
            ultimoAcesso: new Date(),
          })
          .where(
            and(
              eq(credenciaisPortais.id, credEspecifica.id),
              eq(credenciaisPortais.estabelecimentoId, estabId)
            )
          );
      }
    }

    // Salvar o protocolo/evidência individual de cada lote reivindicado (somente se permanecer em PROCESSANDO_ROBO)
    for (const resLote of resultadoGrupo.resultadosLotes) {
      const loteOrig = listaLotesReivindicados.find((l) => l.id === resLote.filaId);
      if (!loteOrig) continue;

      const novasTentativas = Number(loteOrig.tentativas || 0) + 1;
      const now = new Date();
      const foiProtocoladoCorrelacionado =
        modoExecucao === "producao" &&
        resLote.sucesso &&
        resLote.status === "PROTOCOLADO" &&
        Boolean(resLote.protocolo && String(resLote.protocolo).trim().length >= 4);

      const statusFinal = foiProtocoladoCorrelacionado
        ? "PROTOCOLADO"
        : resLote.status === "PROTOCOLADO"
          ? "AGUARDANDO_PORTAL"
          : resLote.status;

      if (statusFinal === "AGUARDANDO_PORTAL") {
        Object.assign(resLote, { sucesso: false, status: statusFinal });
      }

      // ACK externo não pode virar sucesso local parcial. Fila + mãe + irmãs + histórico no mesmo commit.
      try {
        await db.transaction(async (tx: any) => {
          const executor = await autorizarGrupo(tx, true);
          const filaAtual = await tx.select().from(filaEnvioXmlPortal).where(and(eq(filaEnvioXmlPortal.id, resLote.filaId), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId))).for("update");
          if (filaAtual.length !== 1 || filaAtual[0].statusEsteira !== "PROCESSANDO_ROBO" || ["fabricaContaId", "arquivoId", "numeroLote", "hashXml", "caminhoArquivoXml", "qtdGuias", "registroAns", "valorTotal"].some(key => filaAtual[0][key] !== (loteOrig as any)[key]) || JSON.stringify(filaAtual[0].resumoGuiasJson) !== JSON.stringify(loteOrig.resumoGuiasJson)) throw new Error("QUEUE_IDENTITY_CHANGED_AFTER_ACK");
          let contasPublicar: any[] = [];
          if (foiProtocoladoCorrelacionado && loteOrig.fabricaContaId) {
            const validado = await validarSadtFila(tx, loteOrig, true);
            if (validado) {
              if (validado.modo === "sadt" && revisoesSadt.get(loteOrig.id) !== validado.revisao) throw new Error("SADT_REVISION_CHANGED_AFTER_ACK");
              if (validado.modo === "internacao" && revisoesInternacao.get(loteOrig.id) !== validado.revisao) throw new Error("INTERNACAO_REVISION_CHANGED_AFTER_ACK");
              contasPublicar = validado.contas;
            } else {
              const maes = await tx.select().from(fabricaContas).where(and(eq(fabricaContas.id, Number(loteOrig.fabricaContaId)), eq(fabricaContas.hospitalEstabelecimentoId, estabId), eq(fabricaContas.convenioId, convId))).for("update");
              if (maes.length !== 1) throw new Error("MOTHER_OWNER_INVALID_AFTER_ACK");
              contasPublicar = maes; // Preserva mãe legada, nunca replica irmãs SADT por número de lote.
            }
          }
          if (!loteOrig.fabricaContaId) await exigirSetorColaborador(tx, executor, ["limpeza_prontuario", "recursos"], [estabId]);
          affectedSadt(await tx.update(filaEnvioXmlPortal).set({
            statusEsteira: statusFinal, protocoloRetorno: foiProtocoladoCorrelacionado ? resLote.protocolo : null,
            idRecebimentoPortal: modoExecucao === "producao" ? resLote.idRecebimento || null : null,
            mensagemPortal: foiProtocoladoCorrelacionado ? "ACK externo correlacionado e publicação local atômica confirmada." : "Resultado assistido: confira a evidência no portal antes de confirmar/repetir envio.",
            comprovanteUrl: resLote.evidenciaPath || null, screenshotBase64: resLote.screenshotBase64 || null,
            tentativas: novasTentativas, enviadoEm: foiProtocoladoCorrelacionado ? now : null,
          }).where(and(eq(filaEnvioXmlPortal.id, resLote.filaId), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId), eq(filaEnvioXmlPortal.statusEsteira, "PROCESSANDO_ROBO"))));
          const nowStr = toMysqlDateTime(now);
          for (const conta of contasPublicar) {
            const values = { setorAtual: "enviado_convenio", statusSetor: "concluido", protocoloEnvioConvenio: resLote.protocolo, metodoEnvioConvenio: "rpa_portal", dataEnvioConvenio: nowStr };
            if (conta.tipoAtendimento === "ambulatorio_sadt") await atualizarContaSadtCas(tx, conta, values);
            else affectedSadt(await tx.update(fabricaContas).set(values as any).where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, estabId), eq(fabricaContas.convenioId, convId), eq(fabricaContas.setorAtual, conta.setorAtual), eq(fabricaContas.updatedAt, conta.updatedAt))));
            affectedSadt(await tx.insert(fabricaHistoricoFluxo).values({ fabricaContaId: conta.id, hospitalEstabelecimentoId: estabId, setorOrigem: conta.setorAtual, setorDestino: "enviado_convenio", acao: "enviado_convenio", usuarioId: executor.id, usuarioNome: executor.name || `Usuário #${executor.id}`, dataEntradaSetor: nowStr, dataSaidaSetor: nowStr, duracaoSegundos: 0, valorMovimentado: String(conta.valorFaturadoFinal ?? conta.valorFaturadoInicial ?? "0.00"), observacao: "Protocolo externo correlacionado pelo adapter assistido; publicação local atômica do conjunto XML validado." }));
          }
          if (contasPublicar.length) {
            const publicadas = await tx.select().from(fabricaContas).where(inArray(fabricaContas.id, contasPublicar.map(c => Number(c.id)))).for("update");
            if (!mesmoConjuntoSadt(publicadas.map((c: any) => Number(c.id)), contasPublicar.map(c => Number(c.id))) || publicadas.some((c: any) => Number(c.hospitalEstabelecimentoId) !== estabId || Number(c.convenioId) !== convId || c.setorAtual !== "enviado_convenio" || c.statusSetor !== "concluido" || c.protocoloEnvioConvenio !== resLote.protocolo)) throw new Error("ACCOUNTS_ACK_READBACK_INVALID");
          }
          const readback = await tx.select().from(filaEnvioXmlPortal).where(and(eq(filaEnvioXmlPortal.id, resLote.filaId), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId))).for("update");
          if (readback.length !== 1 || readback[0].statusEsteira !== statusFinal || (foiProtocoladoCorrelacionado && readback[0].protocoloRetorno !== resLote.protocolo)) throw new Error("QUEUE_ACK_READBACK_INVALID");
        });
        totalLotesProcessados++;
        if (statusFinal === "PROTOCOLADO") protocolados++;
        else if (statusFinal === "SIMULADO_OK") simuladosOk++;
        else if (!resLote.sucesso) erros++;
      } catch {
        // Sem reenvio: AGUARDANDO_PORTAL (ou claim PROCESSANDO se nem a recuperação local puder ser confirmada).
        const mensagemRecuperacao = foiProtocoladoCorrelacionado
          ? "ACK externo recebido, publicação local NÃO confirmada. Recuperação local obrigatória com o protocolo preservado; NÃO reenviar XML ao portal."
          : "Resultado local NÃO confirmado após claim. Reconciliação obrigatória; NÃO reenviar às cegas.";
        let recuperacaoLocalPersistida = false;
        try {
          affectedSadt(await db.update(filaEnvioXmlPortal).set({ statusEsteira: "AGUARDANDO_PORTAL", protocoloRetorno: foiProtocoladoCorrelacionado ? resLote.protocolo : null, idRecebimentoPortal: resLote.idRecebimento || null, ...(resLote.evidenciaPath ? { comprovanteUrl: resLote.evidenciaPath } : {}), ...(resLote.screenshotBase64 ? { screenshotBase64: resLote.screenshotBase64 } : {}), enviadoEm: null, mensagemPortal: mensagemRecuperacao, tentativas: novasTentativas }).where(and(eq(filaEnvioXmlPortal.id, resLote.filaId), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId), eq(filaEnvioXmlPortal.statusEsteira, "PROCESSANDO_ROBO"))));
          const rows = await db.select().from(filaEnvioXmlPortal).where(and(eq(filaEnvioXmlPortal.id, resLote.filaId), eq(filaEnvioXmlPortal.estabelecimentoId, estabId), eq(filaEnvioXmlPortal.convenioId, convId)));
          recuperacaoLocalPersistida = rows.length === 1 && rows[0].statusEsteira === "AGUARDANDO_PORTAL" && (!foiProtocoladoCorrelacionado || rows[0].protocoloRetorno === resLote.protocolo);
        } catch { /* Mantém claim não elegível; resultado explícito abaixo exige intervenção local. */ }
        Object.assign(resLote, { sucesso: false, status: "AGUARDANDO_PORTAL", mensagem: mensagemRecuperacao, recuperacaoLocalPersistida });
        totalLotesProcessados++; erros++;
        logger.error({ message: "[RPA Envio] Persistência local incerta; recuperação obrigatória SEM reenvio.", estabelecimentoId: estabId, convenioId: convId, recuperacaoLocalPersistida });
      }
    }

    detalhesGrupos.push({
      estabelecimentoId: estabId,
      estabelecimentoNome: primeiro.estabelecimentoNome,
      convenioId: convId,
      convenioNome: primeiro.convenioNome,
      sucessoLogin: resultadoGrupo.loginSucesso,
      credencialInvalida: resultadoGrupo.credencialInvalida,
      mensagem: resultadoGrupo.mensagemLogin,
      qtdLotes: listaLotesReivindicados.length,
      resultados: resultadoGrupo.resultadosLotes,
    });
  }

  return {
    totalGrupos: gruposEnvio.size,
    totalLotesProcessados,
    protocolados,
    simuladosOk,
    erros,
    detalhesGrupos,
    mensagem:
      modoExecucao === "simulacao"
        ? `Ciclo de Simulação (Dry-Run) finalizado: ${simuladosOk} lote(s) validados localmente sem transmissão externa.`
        : `Ciclo de Envio RPA finalizado: ${protocolados} lote(s) protocolados, ${erros} erro(s) em ${gruposEnvio.size} sessão(ões).`,
  };
}

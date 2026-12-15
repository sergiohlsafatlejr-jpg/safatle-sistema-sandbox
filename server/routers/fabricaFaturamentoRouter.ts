import { router, protectedProcedure } from "../_core/trpc";
import { z } from "zod";
import { ESCOPOS_ATENDIMENTO_FABRICA, TIPOS_AMBULATORIAL_PS, ehTipoAmbulatorialPS, tiposNoEscopoAtendimento, mesmoTipoReimportacaoAmbulatorialPS, type TipoAmbulatorialPS } from "../../shared/fabricaEscopoAtendimento";
import { TRPCError } from "@trpc/server";
import Decimal from "decimal.js";
import { ACAO_APROVACAO_EXTERNA, ansConvenioAutorizado, aprovacaoExternaVigente, contaAmbulatorialCamel, decimalAmbulatorial, evidenciaAprovacaoExterna, exigeAuditoriaExterna, exigirAprovacaoExternaParaSaida, exigirConfirmacaoEnvioManual, ipasgoAcima800Sql, nomeAuditorIndividual, protocoloExternoReal, revisaoDocumentalExterna, valorRegraAuditoria, versaoContaExterna } from "../fabricaAuditoriaExternaAmbulatorial";
import { randomBytes } from "node:crypto";
import { normalizarDataExecucao } from "../contratosPrecoAplicavel";
import { getDb, verificarPermissaoEstabelecimento } from "../db";
import { enriquecerResumoAmbulatorial } from "../cobrancaContratualResumoAmbulatorial";
import { exigirConvenioDoEstabelecimento } from "../recursoGlosaPermissions";
import {
  autorizarLoteHospitalar,
  exigirAcessoFabrica,
  exigirHospitalProprietario,
  resolverHospitaisAutorizados,
  ESTABELECIMENTO_CENTRAL_SAFATLE,
  type HospitalAcao,
  type UsuarioHospital,
} from "../hospitalScope";
import {
  fabricaContas,
  fabricaHistoricoFluxo,
  fabricaErrosConta,
  fabricaMetas,
  fabricaSetorEnum,
  fabricaStatusSetorEnum,
  fabricaTipoAtendimentoEnum,
  estabelecimentos,
  convenios,
  convenioCalendarioFechamento,
  credenciaisPortais,
  users,
  arquivos,
  faturamentoTiss,
  contasConvenioItens,
  contasConvenioResumo,
} from "../../drizzle/schema";
import { eq, and, sql, desc, inArray, like, or, isNull, getTableColumns } from "drizzle-orm";
import { integracaoConexoes, integracaoMapeamentos } from "../../drizzle/schema";
import { queryConfiguracoes } from "../../drizzle/schema-integracao";
import { EasyVisionConnector } from "../connectors/EasyVisionConnector";
import { OracleConnector } from "../connectors/OracleConnector";
import { SqlServerConnector } from "../connectors/SqlServerConnector";
import { MysqlConnector } from "../connectors/MysqlConnector";
import { lerContaFabricaBanco, configuracaoFabricaBanco } from "../fabricaBancoOrigem";
import {
  preverLoteAmbulatorialBancoService,
  importarLoteAmbulatorialBancoService,
} from "../esteiraLoteBancoService";
import { prepararColecaoBanco, prepararPreCadastroRecepcaoBanco, versaoContaBanco, exigirEstadoBanco, hashBanco } from "../fabricaBancoSnapshot";
import { cadastrarRecepcaoBanco, sincronizarEsteiraBanco, tentarReplayEsteiraBanco } from "../fabricaBancoEsteira";
import {
  gerarReuniaoMatinalEquipeEscopo,
  obterReuniaoMatinalConsolidada,
  obterReuniaoMatinalIndividual,
} from "../services/agentes/fabricaReuniaoMatinalService";
import { dataReferenciaReuniaoSchema } from "../../shared/fabricaReuniaoMatinal";
import {
  avaliarCicloFechamentoConta,
  validarItensCalendarioFechamento,
  descreverRegraFechamentoConvenio,
  type ItemCalendarioFechamentoInput,
  type RegraFechamentoConvenioInput,
} from "../../shared/fabricaCicloFechamento";
import { parseDataPrazoEstrita } from "../../shared/fabricaPrazoDatas";
import { parseXML } from "../parsers";
import {
  normalizarTextoConvenio,
  registrosAnsEquivalentes,
} from "../convenioAnsCatalogo";
import { persistirXmlItensAuditoriaTissEmTransacao, sequencialItemTissPorArquivo } from "../catalogoBrasindiceSimproService";
import { parseContaHonorarios } from "../contaHonorariosParser";
import { criarServicoContaContextoMedicoParaUsuario } from "../contaContextoMedicoDrizzle";
import { compararContaComPadroes, executarComparacaoESalvar } from "../services/comparadorPadroes";
import {
  carregarContextoRegrasConvenioAmbulatorial,
  validarGuiaAmbulatorial,
} from "../services/esteiraAmbulatorialService";
import { popularDeXmlTissArquivoRestrito } from "../faturamentoUnificadoService";
import { logger } from "../_core/logger";
import {
  TODOS_SETORES_OPERACIONAIS,
  indexarUltimosPerfisColaborador,
  parsePerfilObservacao,
  perfilEstaAtivoNaEsteira,
  obterPerfilPersonalizadoColaborador,
  resolverEscopoLeituraFabrica,
  exigirSetorColaborador,
  exigirSetoresLoteColaborador,
  type PerfilColaboradorFabrica,
  type SetorOperacionalFabrica,
} from "../fabricaPerfilColaborador";
import { setoresConsultaDoPerfil, type SetorConsultaFabrica } from "../../shared/fabricaSetores";
import {
  criarArquivoXmlFabricaProtegido,
  confirmarArquivoXmlFabrica,
  decodificarXmlFabricaBase64,
  lerXmlFabricaProtegido,
} from "../fabricaXmlSeguro";
import { carregarIntegridadeSadt, manifestoXmlSadt, mesmoConjuntoSadt, gravarEvidenciaSadt, hashSadt, revisaoContaSadt, atualizarContaSadtCas, exigirRetiradaSadt, affectedSadt, codigoTabelaSadt, conflitoSadt, validarPrestadorContextoSadt, snapshotsAdicionaisSadtBloqueados, criarProvaRetiradaSadt, detalhesSnapshotSadt, atualizarMetadadosRetiradaSadtCas, gravarTratamentoRetiradaSadt, hashXmlSadt } from "../fabricaSadtIntegridade";
import { indexarHonorariosFabricaCanonicos } from "../fabricaContextoMedico";
import {
  MAX_ARQUIVOS_ZIP_INTERNACAO,
  MAX_CONTAS_LOTE_INTERNACAO,
  MAX_LOTES_RESUMO_INTERNACAO,
  MAX_POOL_LOOKUP_INTERNACAO,
  TIPOS_INTERNACAO_LOTE,
  calcularValoresItemInternacao,
  carregarIntegridadeLoteInternacao,
  casContaInternacao,
  casarGuiaInternacaoEstrita,
  codigoTabelaInternacao,
  conflitoInternacao,
  ehTipoInternacaoLote,
  evidenciaSnapshotInternacao,
  exigirEnvioManualInternacao,
  gerarZipDeduplicadoXmls,
  historicoInternacaoConfirmado,
  manifestoXmlInternacao,
  revisaoLoteInternacao,
  valorEfetivoContaInternacao,
} from "../fabricaInternacaoLoteIntegridade";
import { carregarRevisaoLimpezaAmbulatorial, listarLotesLimpezaAmbulatorial, mutarLoteLimpezaAmbulatorial } from "../fabricaLimpezaAmbulatorial";
import { identidadeLoteAmbulatorialLimpezaSchema, filtrosLotesAmbulatoriaisLimpezaSchema, concluirLimpezaLoteAmbulatorialSchema, registrarEnvioLoteAmbulatorialLimpezaSchema } from "../../shared/fabricaLimpezaAmbulatorial";

function extrairLinhasSql(res: any): any[] {
  if (!res) return [];
  if (Array.isArray(res)) {
    if (res.length > 0 && Array.isArray(res[0])) return res[0];
    if (res.length === 2 && Array.isArray(res[0])) return res[0];
    return res.filter((item) => item && typeof item === "object" && !Array.isArray(item));
  }
  if (Array.isArray((res as any).rows)) return (res as any).rows;
  return [];
}

function intervaloMesCompetencia(compInput?: string | null): { comp: string; dataIni: string; dataFim: string } {
  const raw = (compInput || new Date().toISOString().slice(0, 7)).replace("/", "-").slice(0, 7);
  const match = /^(\d{4})-(\d{2})$/.exec(raw);
  if (!match) {
    const fallback = new Date().toISOString().slice(0, 7);
    const [y, m] = fallback.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return { comp: fallback, dataIni: `${fallback}-01`, dataFim: `${fallback}-${String(lastDay).padStart(2, "0")}` };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    comp: raw,
    dataIni: `${raw}-01`,
    dataFim: `${raw}-${String(lastDay).padStart(2, "0")}`,
  };
}


function mapTipoDespesaParaTipoItemFabrica(tipoDespesa?: string): string {
  switch (tipoDespesa) {
    case "gas":
      return "GÁS MEDICINAL";
    case "medicamento":
      return "MEDICAMENTO";
    case "material":
      return "MATERIAL";
    case "diaria":
      return "DIÁRIA";
    case "taxa":
      return "TAXA/ALUGUÉIS";
    case "procedimento":
      return "PROCEDIMENTO";
    case "outros":
      return "OUTROS";
    default:
      return "PROCEDIMENTO";
  }
}

function mapTipoAtendimentoParaSetor(tipoAtendimento?: string | null): string {
  switch (tipoAtendimento) {
    case "uti":
      return "UTI";
    case "pronto_socorro":
      return "PRONTO SOCORRO";
    case "centro_cirurgico":
      return "CENTRO CIRÚRGICO";
    case "ambulatorio":
      return "AMBULATÓRIO";
    case "sadt":
      return "SADT";
    case "internacao":
    default:
      return "INTERNAÇÃO";
  }
}

function normalizarTextoMatch(valor?: string | null): string {
  return normalizarTextoConvenio(valor);
}

/** ANS exige evidência cadastral/credencial: código interno, nome e alias não provam identidade. */
async function buscarConvenioCandidatoPorAns(
  db: any,
  hospitalEstabId: number,
  candidatosHospital: any[],
  ansRef: string,
  escolherUnico: (lista: any[]) => any,
): Promise<any | null> {
  const todasCreds = await db.select().from(credenciaisPortais);
  if (!Array.isArray(todasCreds)) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao consultar credenciais do convênio." });
  }
  const credsNoEscopo = todasCreds.filter((cr: any) => cr.ativo !== "nao" && (
    cr.estabelecimentoId == null || Number(cr.estabelecimentoId) === Number(hospitalEstabId)
  ));
  const credsMatchAns = credsNoEscopo.filter((cr: any) => registrosAnsEquivalentes(cr.registroAns, ansRef));
  const credsHospital = credsMatchAns.filter((cr: any) => Number(cr.estabelecimentoId) === Number(hospitalEstabId));
  const credsEscopo = credsHospital.length > 0 ? credsHospital : credsMatchAns;
  const convIdsCred = new Set(
    credsEscopo.map((cr: any) => Number(cr.convenioId)).filter((id: number) => Number.isSafeInteger(id) && id > 0)
  );
  if (convIdsCred.size > 1) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Há mais de uma credencial ativa conflitante para o Registro ANS informado." });
  }
  const porCred = candidatosHospital.filter((c: any) => convIdsCred.has(Number(c.id)));
  if (convIdsCred.size && porCred.length === 0) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Credencial ativa aponta para convênio indisponível ou fora do hospital." });
  }
  const porAns = candidatosHospital.filter((c: any) => registrosAnsEquivalentes(c.registroAns, ansRef));
  const candidatos = [...new Map([...porAns, ...porCred].map((c: any) => [Number(c.id), c])).values()];
  for (const c of candidatos) {
    const ansCadastro = String(c.registroAns || "").trim();
    const credsDoConvenio = credsNoEscopo.filter((cr: any) => Number(cr.convenioId) === Number(c.id));
    const locais = credsDoConvenio.filter((cr: any) => Number(cr.estabelecimentoId) === Number(hospitalEstabId));
    const efetivas = locais.length > 0 ? locais : credsDoConvenio;
    if ((ansCadastro && !registrosAnsEquivalentes(ansCadastro, ansRef)) || efetivas.some((cr: any) =>
      String(cr.registroAns || "").trim() && !registrosAnsEquivalentes(cr.registroAns, ansRef)
    )) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Registro ANS do XML conflita com o cadastro ou credencial do convênio." });
    }
  }
  return candidatos.length ? escolherUnico(candidatos) : null;
}

async function resolverConvenioDoHospital(
  db: any,
  usuarioId: number,
  hospitalEstabId: number,
  convenioIdInput?: number | null,
  convenioNomeInput?: string | null,
  registroAnsXml?: string | null,
  connection?: Parameters<typeof exigirConvenioDoEstabelecimento>[4],
): Promise<{ id: number; nome: string }> {
  if (convenioIdInput) {
    let convDireto: Awaited<ReturnType<typeof exigirConvenioDoEstabelecimento>> | undefined;
    try {
      convDireto = await exigirConvenioDoEstabelecimento(
        usuarioId,
        Number(convenioIdInput),
        hospitalEstabId,
        "editar",
        connection,
        { permitirSomenteEsteira: true },
      );
    } catch {
      // Preserva a busca legada de equivalente hospitalar, sem engolir erros de identidade abaixo.
    }
    if (convDireto) {
      if (registroAnsXml?.trim()) {
        const confirmado = await buscarConvenioCandidatoPorAns(db, hospitalEstabId, [convDireto], registroAnsXml.trim(), lista => lista[0]);
        if (!confirmado) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Registro ANS do XML não confirma a identidade do convênio selecionado." });
        }
      }
      return { id: convDireto.id, nome: convDireto.nome };
    }
  }

  let nomeRef = convenioNomeInput?.trim() || "";
  let ansRef = registroAnsXml?.trim() || "";
  let codigoRef = "";

  let convOrig: any = null;
  if (convenioIdInput) {
    const rowsOrig = await db
      .select()
      .from(convenios)
      .where(eq(convenios.id, Number(convenioIdInput)))
      .limit(1);
    if (!Array.isArray(rowsOrig)) {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao consultar convênio selecionado." });
    }
    convOrig = rowsOrig[0] ?? null;
    if (convOrig) {
      const origAns = String(convOrig.registroAns || "").trim();
      if (ansRef && origAns && !registrosAnsEquivalentes(origAns, ansRef)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Registro ANS do XML conflita com o convênio selecionado.",
        });
      }
      if (!nomeRef && convOrig.nome) nomeRef = String(convOrig.nome).trim();
      if (!ansRef && origAns) ansRef = origAns;
      if (convOrig.codigo) codigoRef = String(convOrig.codigo).trim();
    }
  }

  const todosConvenios = await db.select().from(convenios);
  if (!Array.isArray(todosConvenios)) {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Falha ao consultar cadastro de convênios." });
  }
  const candidatosHospital: any[] = todosConvenios.filter(
    (c: any) =>
      c.ativo !== "nao" &&
      (Number(c.estabelecimentoId) === Number(hospitalEstabId) ||
        c.estabelecimentoId === null ||
        c.estabelecimentoId === undefined)
  );

  const ordenarPreferenciaHospital = (lista: any[]) =>
    [...lista].sort((a, b) => {
      const aProprio = Number(a.estabelecimentoId) === Number(hospitalEstabId) ? 0 : 1;
      const bProprio = Number(b.estabelecimentoId) === Number(hospitalEstabId) ? 0 : 1;
      if (aProprio !== bProprio) return aProprio - bProprio;
      const aAtivo = a.ativo === "sim" ? 0 : 1;
      const bAtivo = b.ativo === "sim" ? 0 : 1;
      return aAtivo - bAtivo;
    });

  const escolherUnico = (lista: any[]) => {
    const ordenados = ordenarPreferenciaHospital(lista);
    if (!ordenados.length) return null;
    const primeiro = ordenados[0];
    const proprios = Number(primeiro.estabelecimentoId) === hospitalEstabId;
    const ativos = primeiro.ativo === "sim";
    const mesmaPrioridade = ordenados.filter(c =>
      (Number(c.estabelecimentoId) === hospitalEstabId) === proprios && (c.ativo === "sim") === ativos);
    if (new Set(mesmaPrioridade.map(c => Number(c.id))).size !== 1) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Há mais de um convênio elegível para esta conta. Selecione o cadastro correto do hospital." });
    }
    return primeiro;
  };
  let escolhido: any = null;

  if (ansRef) {
    escolhido = await buscarConvenioCandidatoPorAns(
      db,
      hospitalEstabId,
      candidatosHospital,
      ansRef,
      escolherUnico,
    );
    if (escolhido && convenioIdInput && Number(escolhido.id) !== Number(convenioIdInput)) {
      const mesmoNomeLocal =
        convOrig &&
        Number(convOrig.estabelecimentoId ?? 0) === 0 &&
        Number(escolhido.estabelecimentoId) === Number(hospitalEstabId) &&
        normalizarTextoMatch(convOrig.nome) === normalizarTextoMatch(escolhido.nome);
      if (!mesmoNomeLocal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Registro ANS do XML identifica outro convênio diferente do selecionado.",
        });
      }
    }
  }

  if (!escolhido && !ansRef && nomeRef) {
    const nomeNorm = normalizarTextoMatch(nomeRef);
    const porNomeExato = ordenarPreferenciaHospital(
      candidatosHospital.filter((c: any) => normalizarTextoMatch(c.nome) === nomeNorm)
    );
    if (porNomeExato.length > 0) {
      escolhido = escolherUnico(porNomeExato);
    }
  }

  if (!escolhido && !ansRef && codigoRef) {
    const porCodigo = ordenarPreferenciaHospital(
      candidatosHospital.filter(
        (c: any) => String(c.codigo || "").trim().toUpperCase() === codigoRef.toUpperCase()
      )
    );
    if (porCodigo.length > 0) escolhido = escolherUnico(porCodigo);
  }

  if (escolhido) {
    try {
      const convValidado = await exigirConvenioDoEstabelecimento(
        usuarioId,
        Number(escolhido.id),
        hospitalEstabId,
        "editar",
        connection,
        { permitirSomenteEsteira: true },
      );
      // A releitura autorizada também deve confirmar a identidade, não só o ID do candidato.
      if (ansRef && !await buscarConvenioCandidatoPorAns(db, hospitalEstabId, [convValidado], ansRef, lista => lista[0])) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Registro ANS não confirma o convênio autorizado." });
      }
      return { id: convValidado.id, nome: convValidado.nome || escolhido.nome };
    } catch (err) {
      if (err instanceof TRPCError && err.code === "BAD_REQUEST") throw err;
      throw new TRPCError({ code: "FORBIDDEN", message: "Convênio não pertence ao hospital da conta." });
    }
  }

  if (convenioIdInput && !ansRef) {
    const convValidado = await exigirConvenioDoEstabelecimento(
      usuarioId,
      Number(convenioIdInput),
      hospitalEstabId,
      "editar",
      connection,
      { permitirSomenteEsteira: true },
    );
    return { id: convValidado.id, nome: convValidado.nome };
  }

  const ansSanitizado = ansRef.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20);
  const detalheAns = ansSanitizado
    ? ` Registro ANS ${ansSanitizado} não localizado no cadastro de convênios deste hospital — selecione o convênio manualmente ou preencha o Registro ANS no cadastro.`
    : "";

  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `Não foi possível identificar um convênio autorizado para esta conta.${detalheAns}`,
  });
}

async function persistirStatusItensAuditoriaFabrica(
  db: any, hospitalEstabId: number, numeroConta: string, arquivoHospitalId: number,
  resultadoComparacao: any, snapshot: { convenioId: number; numeroLote: string; competencia: string }
) {
  if (!resultadoComparacao || resultadoComparacao.statusGeral === "incompleta") return;
  const condicoesItens = [
    eq(contasConvenioItens.numeroConta, numeroConta), eq(contasConvenioItens.estabelecimentoId, hospitalEstabId),
    eq(contasConvenioItens.origem, "XML"), eq(contasConvenioItens.arquivoId, arquivoHospitalId),
    eq(contasConvenioItens.convenioId, snapshot.convenioId), eq(contasConvenioItens.numeroLote, snapshot.numeroLote),
    eq(contasConvenioItens.competencia, snapshot.competencia),
  ];
  await db.update(contasConvenioItens).set({ statusAnalise: "conforme", divergencias: null }).where(and(...condicoesItens));
  const divsPorItem = new Map<number, any[]>();
  for (const d of resultadoComparacao.divergencias || []) {
    if (Number.isSafeInteger(d.itemId) && d.itemId > 0) {
      const arr = divsPorItem.get(d.itemId) || []; arr.push(d); divsPorItem.set(d.itemId, arr);
    }
  }
  for (const [itemId, divs] of divsPorItem) {
    await db.update(contasConvenioItens).set({ statusAnalise: "divergente", divergencias: divs })
      .where(and(eq(contasConvenioItens.id, itemId), ...condicoesItens));
  }
}

function parseDataCivilFabrica(val: Date | string | null | undefined, fallback: Date = new Date()): Date {
  if (!val) return fallback;
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return fallback;
    if (val.getUTCHours() === 0 && val.getUTCMinutes() === 0 && val.getUTCSeconds() === 0) {
      return new Date(val.getUTCFullYear(), val.getUTCMonth(), val.getUTCDate(), 12, 0, 0);
    }
    return val;
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? fallback : d;
}

function toMysqlDateTime(date: Date = new Date()): string {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

/** Ausência/invalidez permanece null; metadados da guia não são data de preço. */
function dataExecucaoItemAmbulatorial(valor: unknown): Date | null {
  const dia = normalizarDataExecucao(valor);
  if (!dia) return null;
  return valor instanceof Date ? valor : new Date(`${dia}T12:00:00.000Z`);
}

function exigirNumeroAmbulatorial(valor: string, campo: string): void {
  if (!valor || valor.length > 20 || /[\u0000-\u001f]/.test(valor)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${campo} deve conter de 1 a 20 caracteres, sem caracteres de controle. Corrija o identificador antes de importar o XML.` });
  }
}

type IdentidadeLoteAmbulatorial = {
  hospitalEstabelecimentoId: number;
  convenioId: number;
  numeroLote: string;
  competencia: string;
  arquivoXmlFinalId: number;
  tipoAtendimento: TipoAmbulatorialPS;
};
const competenciaAmbulatorialSchema = z.string().regex(/^\d{4}\/(0[1-9]|1[0-2])$/);

async function selecionarContasAmbulatoriaisBloqueadas(db: any, condicao: any): Promise<any[]> {
  // Leitura bloqueante obrigatória: nunca degradar para operação fora de tx.
  return db.select().from(fabricaContas).where(condicao).for("update");
}

async function snapshotsAmbulatoriaisBloqueados(db: any, contas: any[]) {
  const ids = [...new Set(contas.map(c => Number(c.contaConvenioResumoId)))];
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Guia sem snapshot XML seguro. Revise a vinculação antes de continuar." });
  }
  const rows = ids.length
    ? await db.select().from(contasConvenioResumo).where(inArray(contasConvenioResumo.id, ids)).for("update")
    : [];
  const mapa = new Map<number, any>();
  for (const row of rows) {
    if (mapa.has(Number(row.id))) throw new TRPCError({ code: "CONFLICT", message: "Snapshot ambulatorial ambíguo." });
    mapa.set(Number(row.id), row);
  }
  for (const conta of contas) {
    const snapshot = mapa.get(Number(conta.contaConvenioResumoId));
    if (!snapshot || snapshot.origem !== "XML"
      || Number(snapshot.estabelecimentoId) !== Number(conta.hospitalEstabelecimentoId)
      || !conta.convenioId || Number(snapshot.convenioId) !== Number(conta.convenioId)
      || !conta.numeroGuia || snapshot.numeroConta !== conta.numeroGuia
      || !conta.numeroLote || snapshot.numeroLote !== conta.numeroLote
      || !conta.arquivoXmlFinalId || Number(snapshot.arquivoHospitalId) !== Number(conta.arquivoXmlFinalId)
      || !competenciaAmbulatorialSchema.safeParse(snapshot.competencia).success) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A identidade da guia não corresponde ao snapshot XML vigente." });
    }
  }
  return mapa;
}

function identidadeLoteAmbulatorial(conta: any, snapshot: any): IdentidadeLoteAmbulatorial {
  return {
    hospitalEstabelecimentoId: Number(conta.hospitalEstabelecimentoId),
    convenioId: Number(conta.convenioId),
    numeroLote: conta.numeroLote,
    competencia: snapshot.competencia,
    arquivoXmlFinalId: Number(conta.arquivoXmlFinalId),
    tipoAtendimento: conta.tipoAtendimento,
  };
}

function exigirIdentidadeAmbulatorial(conta: any, snapshot: any, identidade: IdentidadeLoteAmbulatorial) {
  if (!ehTipoAmbulatorialPS(conta.tipoAtendimento)
    || JSON.stringify(identidadeLoteAmbulatorial(conta, snapshot)) !== JSON.stringify(identidade)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Guia não pertence à identidade ambulatorial selecionada." });
  }
}

function exigirEstadoAmbulatorial(conta: any, operacao: "reimportar" | "revisar" | "liberar") {
  const setoresAntesEnvio = ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario"];
  const antesEnvio = setoresAntesEnvio.includes(conta.setorAtual);
  const divergencias = Number(conta.totalDivergenciasRegras);
  const auditoriaConforme = ["conforme", "revisado"].includes(conta.statusAuditoriaRegras) && divergencias === 0;
  const elegivel = ehTipoAmbulatorialPS(conta.tipoAtendimento) && (
    operacao === "reimportar"
      ? antesEnvio && ["fila", "em_andamento", "devolvido_erro", "concluido"].includes(conta.statusSetor)
      : operacao === "revisar"
        ? antesEnvio && conta.statusAuditoriaRegras === "divergente" && divergencias > 0
          && ["devolvido_erro", "em_andamento"].includes(conta.statusSetor)
        : (antesEnvio || conta.setorAtual === "enviado_convenio") && conta.statusSetor === "concluido" && auditoriaConforme
  );
  if (!elegivel) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Uma ou mais guias possuem tipo, estado ou divergências inelegíveis para esta operação." });
  }
}

async function autorizarContasAmbulatoriais(db: any, usuario: UsuarioHospital, contas: any[]) {
  for (const hospitalId of new Set(contas.map(c => Number(c.hospitalEstabelecimentoId)))) {
    await exigirHospitalProprietario(usuario, hospitalId, "editar", db);
  }
  await exigirSetoresLoteColaborador(db, usuario, contas);
  for (const chave of new Set(contas.map(c => `${c.hospitalEstabelecimentoId}:${c.convenioId}`))) {
    const [hospitalId, convenioId] = chave.split(":").map(Number);
    if (!convenioId) throw new TRPCError({ code: "BAD_REQUEST", message: "Selecione o convênio canônico da guia." });
    await exigirConvenioDoEstabelecimento(usuario.id, convenioId, hospitalId, "editar", db, { permitirSomenteEsteira: true });
  }
}

async function atualizarContaAmbulatorialCondicional(db: any, conta: any, valores: any) {
  if (!ehTipoAmbulatorialPS(conta.tipoAtendimento) || (valores.tipoAtendimento !== undefined && valores.tipoAtendimento !== conta.tipoAtendimento)) {
    throw new TRPCError({ code: "CONFLICT", message: "O tipo da guia não pode ser convertido por esta operação." });
  }
  const resultado = await db.update(fabricaContas).set(valores).where(and(
    eq(fabricaContas.id, conta.id),
    eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId),
    eq(fabricaContas.convenioId, conta.convenioId),
    eq(fabricaContas.tipoAtendimento, conta.tipoAtendimento),
    eq(fabricaContas.numeroGuia, conta.numeroGuia),
    eq(fabricaContas.numeroLote, conta.numeroLote),
    eq(fabricaContas.contaConvenioResumoId, conta.contaConvenioResumoId),
    eq(fabricaContas.arquivoXmlFinalId, conta.arquivoXmlFinalId),
    eq(fabricaContas.setorAtual, conta.setorAtual),
    eq(fabricaContas.statusSetor, conta.statusSetor),
    sql`${fabricaContas.statusAuditoriaRegras} <=> ${conta.statusAuditoriaRegras}`,
    sql`${fabricaContas.totalDivergenciasRegras} <=> ${conta.totalDivergenciasRegras}`,
    eq(fabricaContas.updatedAt, conta.updatedAt),
  ));
  const header = Array.isArray(resultado) ? resultado[0] : resultado;
  if (Number(header?.affectedRows) !== 1) {
    throw new TRPCError({ code: "CONFLICT", message: "A guia foi alterada durante a operação. Atualize a esteira e tente novamente." });
  }
}

async function atualizarTransicaoCondicional(db: any, conta: any, valores: any) {
  const condicoes = Object.entries(getTableColumns(fabricaContas)).map(([key, col]) =>
    conta[key] == null ? isNull(col) : eq(col, conta[key]));
  const resultado = await db.update(fabricaContas).set(valores).where(and(...condicoes));
  const header = Array.isArray(resultado) ? resultado[0] : resultado;
  if (Number(header?.affectedRows) !== 1) throw new TRPCError({ code: "CONFLICT", message: "A conta foi alterada durante a transição. Atualize a esteira." });
  const rows = await db.select().from(fabricaContas).where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId))).for("update");
  if (rows.length !== 1 || versaoContaBanco({ ...rows[0], updatedAt: conta.updatedAt }) !== versaoContaBanco({ ...conta, ...valores, updatedAt: conta.updatedAt })) {
    throw new TRPCError({ code: "CONFLICT", message: "A persistência da transição não foi confirmada. Nenhuma conta foi liberada." });
  }
}

async function capacidadesAuditoriaExterna(db: any, usuarioId: number, row: any) {
  const conta = contaAmbulatorialCamel(row);
  if (!ehTipoAmbulatorialPS(conta.tipoAtendimento)) return { exigeAuditoriaExterna: false, valorRegraAuditoria: null, podeLiberarAuditoriaExterna: false, podeRegistrarEnvio: false, expectedVersion: versaoContaBanco(row) };
  const doc = await revisaoDocumentalExterna(db, conta, false);
  const valor = valorRegraAuditoria(conta);
  const ans = await ansConvenioAutorizado(db, usuarioId, conta, "visualizar");
  const exige = exigeAuditoriaExterna(conta, ans);
  const identidadeConfirmada = valor !== null && (ans !== null || !new Decimal(valor).gt("800"));
  const liberada = identidadeConfirmada && doc.integra && (!exige || await aprovacaoExternaVigente(db, conta, doc, false));
  const conforme = ["conforme", "revisado"].includes(conta.statusAuditoriaRegras) && Number(conta.totalDivergenciasRegras) === 0;
  return { exigeAuditoriaExterna: exige, valorRegraAuditoria: valor, podeLiberarAuditoriaExterna: liberada,
    podeRegistrarEnvio: liberada && conforme && conta.statusSetor === "concluido" && ["recepcao", "faturamento", "auditoria_interna", "auditoria_externa", "limpeza_prontuario"].includes(conta.setorAtual),
    expectedVersion: versaoContaExterna(conta, doc) };
}

async function carregarLoteAmbulatorialBloqueado(db: any, identidade: IdentidadeLoteAmbulatorial) {
  const contas = await selecionarContasAmbulatoriaisBloqueadas(db, and(
    eq(fabricaContas.hospitalEstabelecimentoId, identidade.hospitalEstabelecimentoId),
    eq(fabricaContas.convenioId, identidade.convenioId),
    eq(fabricaContas.numeroLote, identidade.numeroLote),
    eq(fabricaContas.arquivoXmlFinalId, identidade.arquivoXmlFinalId),
  ));
  const snapshots = await snapshotsAmbulatoriaisBloqueados(db, contas);
  const daCompetencia = contas.filter(c => snapshots.get(Number(c.contaConvenioResumoId))?.competencia === identidade.competencia);
  // Tipo hospitalar incoerente no arquivo continua bloqueando o lote.
  // O outro tipo Ambulatorial/PS legítimo não é convertido nem liberado junto.
  const doTipo = daCompetencia.filter(c => !ehTipoAmbulatorialPS(c.tipoAtendimento) || c.tipoAtendimento === identidade.tipoAtendimento);
  for (const conta of doTipo) {
    exigirIdentidadeAmbulatorial(conta, snapshots.get(Number(conta.contaConvenioResumoId)), identidade);
  }
  return doTipo;
}
function usuarioFabrica(ctx: { user: UsuarioHospital | null }): UsuarioHospital {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Usuário autenticado obrigatório." });
  }
  return { id: ctx.user.id, role: ctx.user.role };
}

interface ContextoCicloConvenios {
  regrasPorConvenio: Map<number, RegraFechamentoConvenioInput>;
  calendarioPorConvenio: Map<number, ItemCalendarioFechamentoInput[]>;
}

async function carregarContextoCicloConvenios(
  db: any,
  hospitalIdsAutorizados?: readonly number[]
): Promise<ContextoCicloConvenios> {
  const regrasPorConvenio = new Map<number, RegraFechamentoConvenioInput>();
  const calendarioPorConvenio = new Map<number, ItemCalendarioFechamentoInput[]>();
  if (!hospitalIdsAutorizados) throw new Error("Escopo autorizado do ciclo obrigatório.");
  const setHosp = new Set(hospitalIdsAutorizados.map(Number));
  if (!setHosp.size) return { regrasPorConvenio, calendarioPorConvenio };
  const donos = new Map<number, number | null>();
  {
    // Global legado continua legível no ciclo, exclusivamente com calendário de dono NULL.
    const convRows = await db.select().from(convenios).where(or(
      inArray(convenios.estabelecimentoId, [...setHosp]), isNull(convenios.estabelecimentoId)
    ));
    for (const c of convRows || []) {
      const id = Number(c.id);
      if (!id) continue;
      const estabConv = c.estabelecimentoId ?? c.estabelecimento_id ?? null;
      if (setHosp && estabConv != null && !setHosp.has(Number(estabConv))) continue;
      donos.set(id, estabConv == null ? null : Number(estabConv));
      regrasPorConvenio.set(id, {
        modoFechamento: c.modoFechamento ?? c.modo_fechamento ?? "mes_civil",
        periodicidadeFechamento:
          c.periodicidadeFechamento ?? c.periodicidade_fechamento ?? "mensal",
        diaFechamento1:
          c.diaFechamento1 != null
            ? Number(c.diaFechamento1)
            : c.dia_fechamento_1 != null
              ? Number(c.dia_fechamento_1)
              : null,
        diaFechamento2:
          c.diaFechamento2 != null
            ? Number(c.diaFechamento2)
            : c.dia_fechamento_2 != null
              ? Number(c.dia_fechamento_2)
              : null,
        slaMinimoHospitalHoras:
          c.slaMinimoHospitalHoras != null
            ? Number(c.slaMinimoHospitalHoras)
            : c.sla_minimo_hospital_horas != null
              ? Number(c.sla_minimo_hospital_horas)
              : 60,
        prazoVencimentoGuiaDias:
          c.prazoVencimentoGuiaDias != null
            ? Number(c.prazoVencimentoGuiaDias)
            : c.prazo_vencimento_guia_dias != null
              ? Number(c.prazo_vencimento_guia_dias)
              : 25,
      });
    }
  }
  {
    const ids = [...regrasPorConvenio.keys()];
    // Detectar metadados inconsistentes no recorte de convênios autorizado antes
    // de ler overrides. Um registro inválido não pode desaparecer e virar regra default.
    const donosCalendario = ids.length ? await db.select({ convenioId: convenioCalendarioFechamento.convenioId,
      estabelecimentoId: convenioCalendarioFechamento.estabelecimentoId }).from(convenioCalendarioFechamento)
      .where(inArray(convenioCalendarioFechamento.convenioId, ids)) : [];
    for (const r of donosCalendario) {
      const convId = Number(r.convenioId ?? r.convenio_id);
      const dono = r.estabelecimentoId ?? r.estabelecimento_id ?? null;
      if ((dono == null ? null : Number(dono)) !== donos.get(convId)) throw new Error("Calendário inconsistente com o proprietário do convênio.");
    }
    const calRows = ids.length ? await db.select().from(convenioCalendarioFechamento).where(and(
      inArray(convenioCalendarioFechamento.convenioId, ids),
      sql`EXISTS (SELECT 1 FROM ${convenios} WHERE ${convenios.id} = ${convenioCalendarioFechamento.convenioId}
        AND ${convenios.estabelecimentoId} <=> ${convenioCalendarioFechamento.estabelecimentoId})`
    )) : [];
    for (const r of calRows || []) {
      const convId = Number(r.convenioId ?? r.convenio_id);
      if (!convId) continue;
      if (!regrasPorConvenio.has(convId)) continue;
      const donoCal = r.estabelecimentoId ?? r.estabelecimento_id ?? null;
      if ((donoCal == null ? null : Number(donoCal)) !== donos.get(convId)) {
        throw new Error("Calendário inconsistente com o proprietário do convênio.");
      }
      const lista = calendarioPorConvenio.get(convId) || [];
      lista.push({
        competencia: String(r.competencia || "").slice(0, 7),
        janela: Number(r.janela || 1),
        dataInicioPeriodo: r.dataInicioPeriodo ?? r.data_inicio_periodo ?? null,
        dataFechamento: String(r.dataFechamento ?? r.data_fechamento ?? "").slice(0, 10),
        observacao: r.observacao ?? null,
      });
      calendarioPorConvenio.set(convId, lista);
    }
  }
  for (const [id, itens] of calendarioPorConvenio) {
    validarItensCalendarioFechamento(itens, regrasPorConvenio.get(id)?.periodicidadeFechamento);
  }
  return { regrasPorConvenio, calendarioPorConvenio };
}

function avaliarCicloDaContaComContexto(
  conta: {
    convenioId?: number | null;
    dataEntrada?: string | Date | null;
    dataAlta?: string | Date | null;
    dataRecebimentoSafatle?: string | Date | null;
    dataEnvioConvenio?: string | Date | null;
    setorAtual?: string | null;
  },
  ctxCiclo: ContextoCicloConvenios,
  agora: Date = new Date()
) {
  const convId = conta.convenioId ? Number(conta.convenioId) : null;
  if (convId && !ctxCiclo.regrasPorConvenio.has(convId)) throw new Error("Regra do convênio indisponível no escopo autorizado.");
  const regra = convId ? ctxCiclo.regrasPorConvenio.get(convId)! : null;
  const cal = convId ? ctxCiclo.calendarioPorConvenio.get(convId) || null : null;
  const aval = avaliarCicloFechamentoConta(
    {
      dataEntrada: conta.dataEntrada,
      dataAlta: conta.dataAlta,
      dataRecebimentoSafatle: conta.dataRecebimentoSafatle,
      dataEnvioConvenio: conta.dataEnvioConvenio,
      setorAtual: conta.setorAtual,
      regraConvenio: regra,
      calendarioConvenio: cal,
    },
    agora
  );
  return {
    avaliacao: aval,
    camposPersistencia: {
      competenciaOrigem: aval.competenciaOrigem,
      dataCorteOrigem: aval.dataCorteOrigem,
      competenciaFaturamento: aval.competenciaFaturamento,
      janelaFechamento: aval.janelaFechamento,
      dataCorteConvenio: aval.dataCorteConvenio,
      motivoRepresamentoJanela: aval.motivoRepresamentoJanela,
    },
  };
}

function cicloLinhaSql(r: any, contexto: ContextoCicloConvenios, agora: Date) {
  return avaliarCicloDaContaComContexto({
    convenioId: r.convenioId ?? r.convenio_id,
    dataEntrada: r.dataEntrada ?? r.data_entrada,
    dataAlta: r.dataAlta ?? r.data_alta,
    dataRecebimentoSafatle: r.dataRecebimentoSafatle ?? r.data_recebimento_safatle,
    dataEnvioConvenio: r.dataEnvioConvenio ?? r.data_envio_convenio,
    setorAtual: r.setorAtual ?? r.setor_atual,
  }, contexto, agora).avaliacao;
}

async function idsCompetenciaAtiva(db: any, whereSql: any, hospitalIds: readonly number[], comp?: string) {
  if (!comp) return null;
  const contexto = await carregarContextoCicloConvenios(db, hospitalIds);
  const agora = new Date();
  const [rows] = await db.execute(sql`SELECT fc.* FROM fabrica_contas fc WHERE ${whereSql}`);
  return extrairLinhasSql(rows).filter(r => cicloLinhaSql(r, contexto, agora).competenciaFaturamento === comp).map(r => Number(r.id));
}

async function obterDbFabrica() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Configuração da Fábrica de Faturamento indisponível.",
    });
  }
  return db;
}

function erroDeEstruturaFabrica(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string; cause?: unknown } | undefined;
  const code = candidate?.code || "";
  const message = String(candidate?.message || "");
  return ["ER_NO_SUCH_TABLE", "ER_BAD_TABLE_ERROR", "ER_NO_SUCH_COLUMN", "ER_BAD_FIELD_ERROR"].includes(code)
    || /(?:table|column).*(?:doesn't exist|not found|unknown)/i.test(message)
    || (candidate?.cause ? erroDeEstruturaFabrica(candidate.cause) : false);
}

const fabricaProcedure = protectedProcedure.use(async ({ next }) => {
  try {
    const result = await next();
    if (!result.ok && erroDeEstruturaFabrica(result.error)) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Configuração da Fábrica de Faturamento ausente ou incompatível.",
      });
    }
    return result;
  } catch (error) {
    if (!erroDeEstruturaFabrica(error)) throw error;
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Configuração da Fábrica de Faturamento ausente ou incompatível.",
    });
  }
});

async function resolverEscopoFabrica(
  usuario: UsuarioHospital,
  hospitalId?: number | null,
  acao: HospitalAcao = "visualizar",
): Promise<number[]> {
  await exigirAcessoFabrica(usuario);
  return resolverHospitaisAutorizados(usuario, hospitalId, acao);
}

function filtroHospitaisSql(coluna: string, hospitalIds: readonly number[]) {
  if (!hospitalIds.length) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Nenhum hospital autorizado para esta operação." });
  }
  return sql`${sql.raw(coluna)} IN (${sql.join(hospitalIds.map((id) => sql`${id}`), sql`, `)})`;
}

function filtroEscopoLeituraSql(
  colunaHospital: string,
  colunaSetor: string,
  escopo: { hospitais: readonly number[]; setores: readonly SetorConsultaFabrica[] },
) {
  if (!escopo.hospitais.length || !escopo.setores.length) return sql`FALSE`;
  return sql`${filtroHospitaisSql(colunaHospital, escopo.hospitais)} AND ${sql.raw(colunaSetor)} IN (${sql.join(escopo.setores.map((setor) => sql`${setor}`), sql`, `)})`;
}

function filtroAtendimentoSql(
  colunaTipo: string,
  input?: { escopoAtendimento?: (typeof ESCOPOS_ATENDIMENTO_FABRICA)[number]; tiposAtendimento?: (typeof fabricaTipoAtendimentoEnum)[number][] },
) {
  const tipos = tiposNoEscopoAtendimento(fabricaTipoAtendimentoEnum, input?.escopoAtendimento, input?.tiposAtendimento);
  return tipos.length ? sql`${sql.raw(colunaTipo)} IN (${sql.join(tipos.map(tipo => sql`${tipo}`), sql`, `)})` : sql`FALSE`;
}

function restringirAtendimentoSql(
  autoridade: ReturnType<typeof filtroEscopoLeituraSql>,
  colunaTipo: string,
  input?: Parameters<typeof filtroAtendimentoSql>[1],
) {
  // "todos" sem seleção preserva exatamente a população/SQL legados, inclusive estados antigos.
  if ((input?.escopoAtendimento ?? "todos") === "todos" && input?.tiposAtendimento === undefined) return autoridade;
  return sql`${autoridade} AND ${filtroAtendimentoSql(colunaTipo, input)}`;
}

async function exigirColaboradorNoEscopo(
  colaboradorId: number,
  hospitalIds: readonly number[],
  connection?: Parameters<typeof verificarPermissaoEstabelecimento>[3],
  setoresRequeridos?: readonly string[],
  leituraCorrente = false,
): Promise<void> {
  const hospitaisUnicos = [...new Set(hospitalIds)];
  if (hospitaisUnicos.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Hospital de origem obrigatório para validar o colaborador destinatário.",
    });
  }

  for (const hospitalId of hospitaisUnicos) {
    const autorizado = await verificarPermissaoEstabelecimento(
      colaboradorId,
      hospitalId,
      "visualizar",
      connection,
      { permitirSomenteEsteira: true },
    );
    if (!autorizado) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "O colaborador informado não está autorizado no hospital de origem.",
      });
    }
  }

  let resPerfil: unknown;
  try {
    const executor =
      connection && typeof (connection as any).execute === "function"
        ? (connection as any)
        : await obterDbFabrica();
    resPerfil = await executor.execute(
      sql`SELECT id, usuario_id, usuario_nome, observacao FROM fabrica_metas
          WHERE competencia = 'PERFIL' AND usuario_id = ${colaboradorId}
          ORDER BY id DESC LIMIT 1 ${leituraCorrente ? sql`FOR UPDATE` : sql``}`,
    );
  } catch (err) {
    if (err instanceof TRPCError) throw err;
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Não foi possível validar o perfil do colaborador destinatário na Esteira.",
    });
  }

  if (!Array.isArray(resPerfil) || !Array.isArray(resPerfil[0])) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Não foi possível validar o perfil do colaborador destinatário na Esteira.",
    });
  }

  const rows = resPerfil[0] as any[];
  if (rows.length === 0) {
    // Inclusão legítima é exclusivamente salvarPerfilColaborador, com revisão ativa persistida.
    // Permissão hospitalar legada, isoladamente, não prova inclusão na equipe.
    throw new TRPCError({ code: "FORBIDDEN", message: "Inclua explicitamente o colaborador na Esteira antes de atribuir contas." });
  }

  const latest = rows[0];
  if (!latest || typeof latest.observacao !== "string" || !latest.observacao.trim()) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "O perfil mais recente do colaborador destinatário está inválido ou corrompido.",
    });
  }

  const parsed = parsePerfilObservacao(
    latest.observacao,
    colaboradorId,
    typeof latest.usuario_nome === "string" && latest.usuario_nome.trim()
      ? latest.usuario_nome.trim()
      : `Usuário #${colaboradorId}`,
  );

  if (!perfilEstaAtivoNaEsteira(parsed)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Este usuário não está ativo na Esteira de Faturamento.",
    });
  }

  if (
    parsed.hospitaisPermitidos.length > 0 &&
    hospitaisUnicos.some((hid) => !parsed.hospitaisPermitidos.includes(hid))
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "O perfil do colaborador destinatário não está habilitado para operar contas deste hospital.",
    });
  }

  if (setoresRequeridos && setoresRequeridos.length > 0) {
    const setoresExpandidos = new Set<string>(setoresConsultaDoPerfil(parsed.setoresPermitidos));
    const setoresAlvo = [...new Set(setoresRequeridos.filter(Boolean))];
    for (const setorConta of setoresAlvo) {
      const requeridos =
        setorConta === "enviado_convenio"
          ? ["recursos", "limpeza_prontuario"]
          : [setorConta];
      if (!requeridos.some((s) => setoresExpandidos.has(s))) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "O perfil do colaborador destinatário não possui acesso ao setor da conta.",
        });
      }
    }
  }
}

const LIMITE_PLANO_EQUIPE = 10000;

function extrairPlanoEquipe(res: unknown): any[] {
  if (!Array.isArray(res) || !Array.isArray(res[0]) || res[0].some((row: unknown) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Leitura incompleta do plano da equipe; nenhuma alteração aplicada." });
  }
  return res[0];
}

/** Uma linha estável comum serializa inclusão, remoção e sincronização, inclusive sem PERFIL. */
async function bloquearColaboradorEsteira(tx: any, targetUserId: number) {
  await tx.execute(sql`SELECT id FROM users WHERE id = ${targetUserId} FOR UPDATE`);
}

/** Ausência legada do operador é preservada; revisão removida nunca sobrevive ao snapshot. */
async function exigirOperadorAtribuivel(tx: any, usuario: UsuarioHospital, setores: readonly SetorOperacionalFabrica[], hospitais: number[]) {
  await bloquearColaboradorEsteira(tx, usuario.id);
  await exigirSetorColaborador({ execute: (q: any) => tx.execute(sql`${q} FOR UPDATE`) }, usuario, setores, hospitais);
}

/** Plano completo sob lock. Overflow e toda autorização são resolvidos ANTES da primeira write. */
async function planejarPermissoesColaboradorEsteira(db: any, usuario: UsuarioHospital, targetUserId: number, selecionados: number[]) {
  let hospitais = [...new Set(selecionados)];
  if (!hospitais.length) {
    const res = await db.execute(sql`SELECT id FROM estabelecimentos WHERE ativo = 'sim' AND id != ${ESTABELECIMENTO_CENTRAL_SAFATLE} ORDER BY id LIMIT 10001`);
    hospitais = extrairPlanoEquipe(res).map((r: any) => Number(r.id));
  }
  const res = await db.execute(sql`SELECT id, estabelecimentoId, somenteEsteira FROM permissoesEstabelecimento WHERE userId = ${targetUserId} ORDER BY id LIMIT 10001 FOR UPDATE`);
  const existentes = extrairPlanoEquipe(res);
  if (hospitais.length > LIMITE_PLANO_EQUIPE || existentes.length > LIMITE_PLANO_EQUIPE) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Plano da equipe excede o limite seguro; nenhuma alteração aplicada." });
  }
  const removidos = selecionados.length ? existentes.filter((p: any) => Number(p.estabelecimentoId) !== ESTABELECIMENTO_CENTRAL_SAFATLE && p.somenteEsteira === "sim" && !hospitais.includes(Number(p.estabelecimentoId))) : [];
  for (const id of [...new Set([...hospitais, ...removidos.map((p: any) => Number(p.estabelecimentoId))])]) {
    await exigirHospitalProprietario(usuario, id, "editar", db);
  }
  return { hospitais, removidos };
}

async function sincronizarPermissoesColaboradorEsteira(params: {
  db: any;
  targetUserId: number;
  hospitaisSelecionados: number[];
  somenteViaSafatle: boolean;
  isAdminTarget?: boolean;
  plano: Awaited<ReturnType<typeof planejarPermissoesColaboradorEsteira>>;
}): Promise<number> {
  const { db, targetUserId, hospitaisSelecionados, somenteViaSafatle, isAdminTarget } = params;
  if (isAdminTarget) return 0;

  const hospitaisParaLiberar = params.plano.hospitais;

  // 1. Central SAFATLE: sempre visível no seletor (somenteEsteira = 'nao') com acesso à Esteira,
  // sem escalar acessoFaturamentoExterno automaticamente.
  const [existCentralRes] = await db.execute(
    sql`SELECT id FROM permissoesEstabelecimento WHERE userId = ${targetUserId} AND estabelecimentoId = ${ESTABELECIMENTO_CENTRAL_SAFATLE} LIMIT 1 FOR UPDATE`
  );
  if (extrairLinhasSql(existCentralRes).length > 0) {
    await db.execute(sql`
      UPDATE permissoesEstabelecimento
      SET podeVisualizar = 'sim',
          podeEditar = 'sim',
          acessoFaturamento = 'sim',
          acessoContaConvenio = 'sim',
          somenteEsteira = 'nao'
      WHERE userId = ${targetUserId} AND estabelecimentoId = ${ESTABELECIMENTO_CENTRAL_SAFATLE}
    `);
  } else {
    await db.execute(sql`
      INSERT INTO permissoesEstabelecimento (
        userId, estabelecimentoId, grupoServico, podeVisualizar, podeEditar, somenteEsteira,
        acessoDashboard, acessoFaturamento, acessoContaConvenio, acessoFaturamentoExterno
      ) VALUES (
        ${targetUserId}, ${ESTABELECIMENTO_CENTRAL_SAFATLE}, 'faturista', 'sim', 'sim', 'nao',
        'nao', 'sim', 'sim', 'nao'
      )
    `);
  }

  // 2. Hospitais operados via Esteira:
  //    - Vínculo direto preexistente de portal (somenteEsteira = 'nao') JAMAIS é reclassificado
  //      para 'somenteEsteira = sim', garantindo que redução de escopo ou remoção da Esteira
  //      nunca apague acessos diretos configurados no portal.
  //    - Vínculos novos/originários somente-Esteira ('sim') nunca recebem acessoFaturamentoExterno
  //      nem acessoDashboard, restringindo sua atuação estritamente ao canal da Esteira.
  const flagSomenteEsteira = somenteViaSafatle ? "sim" : "nao";
  const grupoPadraoHospital = somenteViaSafatle ? "visualizador" : "faturista";
  const acessoContaConvenioHospital = somenteViaSafatle ? "nao" : "sim";

  for (const estabId of hospitaisParaLiberar) {
    const [existRes] = await db.execute(
      sql`SELECT id, somenteEsteira FROM permissoesEstabelecimento WHERE userId = ${targetUserId} AND estabelecimentoId = ${estabId} LIMIT 1 FOR UPDATE`
    );
    const existentes = extrairLinhasSql(existRes);
    if (existentes.length > 0) {
      const existente = existentes[0];
      const jaEhPortalDireto = String(existente.somenteEsteira ?? "nao") !== "sim";
      if (jaEhPortalDireto) {
        // Preserva proveniência de portal direto (somenteEsteira = 'nao') e módulos de portal intactos.
        // Não há write no vínculo direto: preserva TODOS os bits, inclusive nao/null.
        // Perfil operacional não constitui consentimento para ampliar o Portal.
      } else {
        // Vínculo já originário da Esteira (somenteEsteira = 'sim'): mantém segregação de portal.
        await db.execute(sql`
          UPDATE permissoesEstabelecimento
          SET podeVisualizar = 'sim',
              podeEditar = 'sim',
              acessoFaturamento = 'sim',
              acessoContaConvenio = ${acessoContaConvenioHospital},
              acessoFaturamentoExterno = 'nao',
              somenteEsteira = ${flagSomenteEsteira}
          WHERE id = ${existente.id}
            AND userId = ${targetUserId}
            AND estabelecimentoId = ${estabId}
            AND somenteEsteira = 'sim'
        `);
      }
    } else {
      await db.execute(sql`
        INSERT INTO permissoesEstabelecimento (
          userId, estabelecimentoId, grupoServico, podeVisualizar, podeEditar, somenteEsteira,
          acessoDashboard, acessoFaturamento, acessoContaConvenio, acessoFaturamentoExterno
        ) VALUES (
          ${targetUserId}, ${estabId}, ${grupoPadraoHospital}, 'sim', 'sim', ${flagSomenteEsteira},
          'nao', 'sim', ${acessoContaConvenioHospital}, 'nao'
        )
      `);
    }
  }

  // DELETE somente das identidades pré-planejadas/autorizadas, com CAS da origem.
  for (const p of params.plano.removidos) {
    const [header] = await db.execute(sql`DELETE FROM permissoesEstabelecimento WHERE id = ${Number(p.id)} AND userId = ${targetUserId} AND estabelecimentoId = ${Number(p.estabelecimentoId)} AND somenteEsteira = 'sim'`);
    if (Number((header as any)?.affectedRows) !== 1) throw new TRPCError({ code: "CONFLICT", message: "Vínculo mudou durante a sincronização; operação revertida." });
  }

  return hospitaisParaLiberar.length;
}

async function podeGerenciarMetaGlobal(usuario: UsuarioHospital): Promise<boolean> {
  if (usuario.role === "admin") return true;
  return verificarPermissaoEstabelecimento(usuario.id, ESTABELECIMENTO_CENTRAL_SAFATLE, "gerenciar");
}

function getFieldFlexivel(row: any, ...names: string[]): any {
  if (!row || typeof row !== "object") return null;
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null && String(row[name]).trim() !== "") return row[name];
    const lower = name.toLowerCase();
    if (row[lower] !== undefined && row[lower] !== null && String(row[lower]).trim() !== "") return row[lower];
    const upper = name.toUpperCase();
    if (row[upper] !== undefined && row[upper] !== null && String(row[upper]).trim() !== "") return row[upper];
  }
  return null;
}

function parseNumeroFlexivel(val: any): number {
  if (val === null || val === undefined) return 0;
  const n = parseFloat(String(val).replace(",", "."));
  return isNaN(n) ? 0 : n;
}

function formatarDataIso(val: any): string | null {
  if (!val) return null;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function mapearTipoAtendimentoFabrica(raw: any): (typeof fabricaTipoAtendimentoEnum)[number] {
  const txt = normalizarTextoMatch(String(raw || ""));
  if (txt.includes("HOSPITAL DIA") || txt.includes("HOSP DIA")) return "hospital_dia";
  if (txt.includes("PRONTO") || txt.includes("URGENCIA") || txt.includes("EMERGENCIA") || txt === "PS") return "pronto_socorro";
  if (txt.includes("CIRURG")) return "cirurgico";
  if (txt.includes("AMB") || txt.includes("SADT") || txt.includes("EXTERNO") || txt.includes("CONSULTA") || txt.includes("EXAME")) {
    return "ambulatorio_sadt";
  }
  return "internacao";
}

function montarRetornoBuscaBancoFabrica<T extends { encontrada: boolean; cabecalho: any; itens: any[]; valorTotal: string; somenteAtendimento?: boolean }>(
  remote: { fonteDados: "BANCO_REMOTO"; configSource: string },
  colecao: T,
) {
  if (!colecao.encontrada) return { encontrada: false as const, mensagem: "Conta não encontrada na origem hospitalar.", ...remote, colecao };
  return {
    encontrada: true as const,
    somenteAtendimento: Boolean(colecao.somenteAtendimento),
    fonteDados: remote.fonteDados,
    configSource: remote.configSource,
    colecao,
    cabecalho: { ...colecao.cabecalho, tipoAtendimento: mapearTipoAtendimentoFabrica(colecao.cabecalho.tipoAtendimento) },
    itensInfo: {
      possuiItensBaixados: colecao.itens.length > 0,
      totalItens: colecao.itens.length,
      valorTotal: Number(colecao.valorTotal),
      contaConvenioResumoId: null as number | null,
      statusAuditoriaRegras: "pendente" as const,
      totalDivergenciasRegras: 0,
      scoreRiscoAuditoria: 0,
      comparativo: null,
      amostraItens: colecao.itens.slice(0, 8).map(item => ({
        codigo: item.codigoItem || item.codigoItemTuss || "-",
        descricao: item.descricaoItem || "Item",
        quantidade: item.quantidade == null ? 0 : Number(item.quantidade),
        valorTotal: Number(item.valorTotal),
      })),
    },
  };
}

async function executarBuscaContaBancoHospitalFabrica(params: {
  db: any; usuario: UsuarioHospital; hospitalEstabelecimentoId: number; numeroContaInput: string;
}) {
  const remote = await lerContaFabricaBanco(params.db, params.hospitalEstabelecimentoId, params.numeroContaInput, params.usuario);
  const colecao = await prepararColecaoBanco(params.db, params.hospitalEstabelecimentoId, params.numeroContaInput.trim(), remote.dados);
  return montarRetornoBuscaBancoFabrica(remote, colecao);
}

async function executarPreCadastroRecepcaoBancoFabrica(params: {
  db: any; usuario: UsuarioHospital; hospitalEstabelecimentoId: number; numeroContaInput: string;
}) {
  const remote = await lerContaFabricaBanco(
    params.db,
    params.hospitalEstabelecimentoId,
    params.numeroContaInput,
    params.usuario,
    { preferirBuscaAtendimento: true },
  );
  const colecao = await prepararPreCadastroRecepcaoBanco(params.db, params.hospitalEstabelecimentoId, params.numeroContaInput.trim(), remote.dados);
  return montarRetornoBuscaBancoFabrica(remote, colecao);
}
export const fabricaFaturamentoRouter = router({
  // ============================================================
  // 1. LISTAR DADOS AUXILIARES (HOSPITAIS, CONVÊNIOS, COLABORADORES E PERFIS POR SETOR)
  // ============================================================
  dadosAuxiliares: fabricaProcedure.query(async ({ ctx }) => {
    const usuario = usuarioFabrica(ctx);
    const hospitalIdsBase = await resolverEscopoFabrica(usuario, null, "visualizar");
    const db = await obterDbFabrica();
    const isGestorGlobal = await podeGerenciarMetaGlobal(usuario);
    const usuarioNomeLogado = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;
    const perfilEfetivo = await obterPerfilPersonalizadoColaborador(db, usuario, usuarioNomeLogado);

    const hospitaisScope = filtroHospitaisSql("e.id", hospitalIdsBase);
    const conveniosScope = filtroHospitaisSql("c.estabelecimentoId", hospitalIdsBase);
    const colaboradoresScope = filtroHospitaisSql("pe.estabelecimentoId", hospitalIdsBase);
    const contasHospScope = filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIdsBase);

    const colaboradoresQuery =
      isGestorGlobal || usuario.role === "admin"
        ? sql`SELECT u.id, u.name, u.email, u.role FROM users u ORDER BY COALESCE(u.name, u.email), u.id`
        : sql`SELECT DISTINCT u.id, u.name, u.email, u.role FROM users u
            INNER JOIN permissoesEstabelecimento pe ON pe.userId = u.id
            WHERE pe.podeVisualizar = 'sim'
              AND (pe.estabelecimentoId = ${ESTABELECIMENTO_CENTRAL_SAFATLE} OR ${colaboradoresScope})
            ORDER BY COALESCE(u.name, u.email), u.id`;

    const [hospitaisResult, conveniosResult, colaboradoresResult, perfisResult, cargaAtivaResult] = await Promise.all([
      db.execute(sql`SELECT e.id, e.nome, e.cnpj, e.cnes FROM estabelecimentos e
        WHERE e.ativo = 'sim' AND ${hospitaisScope} ORDER BY e.nome`),
      db.execute(sql`SELECT c.id, c.nome, c.codigo, c.registro_ans as registroAns,
          c.estabelecimentoId, c.modo_fechamento as modoFechamento, c.periodicidade_fechamento as periodicidadeFechamento, c.dia_fechamento_1 as diaFechamento1, c.dia_fechamento_2 as diaFechamento2, c.sla_minimo_hospital_horas as slaMinimoHospitalHoras, c.prazo_vencimento_guia_dias as prazoVencimentoGuiaDias FROM convenios c
        WHERE c.ativo = 'sim' AND (c.estabelecimentoId IS NULL OR ${conveniosScope}) ORDER BY c.nome`),
      db.execute(colaboradoresQuery),
      db.execute(sql`SELECT id, usuario_id, usuario_nome, observacao FROM fabrica_metas
        WHERE competencia = 'PERFIL' ORDER BY id DESC LIMIT 5000`),
      db.execute(sql`SELECT responsavel_atual_id as usuarioId, setor_atual as setorAtual, COUNT(*) as totalAtivas
        FROM fabrica_contas fc
        WHERE fc.responsavel_atual_id IS NOT NULL
          AND fc.setor_atual NOT IN ('enviado_convenio', 'finalizado')
          AND ${contasHospScope}
        GROUP BY responsavel_atual_id, setor_atual`),
    ]);

    const hospitaisRaw = (hospitaisResult as any)[0] || [];
    const mapaBuscaContaPorHospital = new Map<number, string>();
    for (const hospitalId of hospitalIdsBase) {
      try { const config = await configuracaoFabricaBanco(db, hospitalId); mapaBuscaContaPorHospital.set(hospitalId, config.configSource); }
      catch { /* Configuração inválida não é exibida como integração utilizável. */ }
    }
    const hospitaisTodos = hospitaisRaw.map((h: any) => ({
      ...h,
      possuiBuscaDiretaBanco: mapaBuscaContaPorHospital.has(Number(h.id)),
      nomeMapeamentoBuscaConta: mapaBuscaContaPorHospital.get(Number(h.id)) || null,
    }));
    const conveniosRaw = (conveniosResult as any)[0] || [];
    const ctxCicloAux = await carregarContextoCicloConvenios(db, hospitalIdsBase);
    const conveniosAutorizados = conveniosRaw.map((c: any) => {
      const cid = Number(c.id);
      const regra = ctxCicloAux.regrasPorConvenio.get(cid) || {
        modoFechamento: c.modoFechamento || "mes_civil",
        periodicidadeFechamento: c.periodicidadeFechamento || "mensal",
        diaFechamento1: c.diaFechamento1 != null ? Number(c.diaFechamento1) : null,
        diaFechamento2: c.diaFechamento2 != null ? Number(c.diaFechamento2) : null,
        slaMinimoHospitalHoras:
          c.slaMinimoHospitalHoras != null ? Number(c.slaMinimoHospitalHoras) : 60,
        prazoVencimentoGuiaDias:
          c.prazoVencimentoGuiaDias != null ? Number(c.prazoVencimentoGuiaDias) : 25,
      };
      return {
        ...c,
        ...regra,
        resumoRegraFechamento: descreverRegraFechamentoConvenio(regra),
        calendarioFechamento: ctxCicloAux.calendarioPorConvenio.get(cid) || [],
      };
    });
    const colaboradoresRaw = (colaboradoresResult as any)[0] || [];
    const perfisRows = (perfisResult as any)[0] || [];
    const cargaRows = (cargaAtivaResult as any)[0] || [];

    const mapaPerfisSalvos = indexarUltimosPerfisColaborador(perfisRows);

    const mapaCarga = new Map<number, number>();
    for (const r of cargaRows) {
      const uId = Number(r.usuarioId);
      if (!uId) continue;
      mapaCarga.set(uId, (mapaCarga.get(uId) || 0) + (Number(r.totalAtivas) || 0));
    }

    const meuPerfil: PerfilColaboradorFabrica = perfilEfetivo ?? {
      usuarioId: usuario.id,
      usuarioNome: usuarioNomeLogado,
      cargoSetor: isGestorGlobal ? "Gestor / Administrador Safatle" : "Equipe Operacional",
      setoresPermitidos: [...TODOS_SETORES_OPERACIONAIS],
      hospitaisPermitidos: [],
      verRelatoriosGerenciais: isGestorGlobal,
      isGestorFabrica: isGestorGlobal,
    };

    // Se o colaborador possui hospitais específicos restritos no perfil da Fábrica, filtrar a lista
    const hospitaisFiltrados =
      !meuPerfil.isGestorFabrica && meuPerfil.hospitaisPermitidos.length > 0
        ? hospitaisTodos.filter((h: any) => meuPerfil.hospitaisPermitidos.includes(Number(h.id)))
        : hospitaisTodos;

    const podeGerenciarEquipe = isGestorGlobal || usuario.role === "admin";
    const colaboradoresFormatados: any[] = [];
    const usuariosDisponiveisParaEsteira: any[] = [];

    for (const u of colaboradoresRaw) {
      const uId = Number(u.id);
      const nome = u.name || `Usuário #${uId}`;
      const perfilSalvo = mapaPerfisSalvos.get(uId);
      const perfilColab =
        uId === usuario.id && perfilEfetivo ? meuPerfil : perfilSalvo;

      if (perfilEstaAtivoNaEsteira(perfilColab)) {
        colaboradoresFormatados.push({
          id: uId,
          nome,
          email: u.email || "",
          role: u.role,
          cargoSetor: perfilColab!.cargoSetor,
          setoresPermitidos: perfilColab!.setoresPermitidos,
          hospitaisPermitidos: perfilColab!.hospitaisPermitidos,
          verRelatoriosGerenciais: perfilColab!.verRelatoriosGerenciais,
          isGestorFabrica: perfilColab!.isGestorFabrica,
          somenteViaSafatle: perfilColab!.somenteViaSafatle ?? true,
          ativo: true,
          contasEmAndamento: mapaCarga.get(uId) || 0,
        });
      } else if (podeGerenciarEquipe) {
        usuariosDisponiveisParaEsteira.push({
          id: uId,
          nome,
          email: u.email || "",
          role: u.role,
          statusEsteira:
            perfilSalvo?.ativo === false
              ? "removido"
              : perfilSalvo
                ? "revisao_pendente"
                : "nao_incluido",
          contasEmAndamento: mapaCarga.get(uId) || 0,
        });
      }
    }

    return {
      hospitais: hospitaisFiltrados,
      todosHospitaisEscopo: hospitaisTodos,
      convenios: conveniosAutorizados,
      colaboradores: colaboradoresFormatados,
      usuariosDisponiveisParaEsteira,
      meuPerfil,
      podeGerenciarEquipe,
    };
  }),

  // ============================================================
  // 2. RECEPÇÃO DE CONTAS: CADASTRAR NOVA CONTA
  // ============================================================
  cadastrarContaRecepcao: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().positive("Selecione o hospital"),
        convenioId: z.number().optional().nullable(),
        convenioNome: z.string().optional().nullable(),
        numeroAtendimento: z.string().optional().nullable(),
        numeroContaHospital: z.string().optional().nullable(),
        numeroGuia: z.string().optional().nullable(),
        nomePaciente: z.string().min(2, "Informe o nome do paciente"),
        tipoAtendimento: z.enum(fabricaTipoAtendimentoEnum).default("internacao"),
        dataEntrada: z.string().min(8, "Informe a data de entrada"),
        dataAlta: z.string().optional().nullable(),
        dataRecebimentoSafatle: z.string().min(8, "Informe a data de recebimento na Safatle"),
        observacoes: z.string().optional().nullable(),
        encaminharDiretoFaturamento: z.boolean().default(false),
        faturistaId: z.number().optional().nullable(),
        sincronizarItensDoBanco: z.boolean().optional().default(false),
        idempotencyKey: z.string().min(1).max(128).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const db = await obterDbFabrica();
      await exigirSetorColaborador(db, usuario, ["recepcao"], [input.hospitalEstabelecimentoId]);
      let convIdResolvido: number | null = input.convenioId || null;
      let nomeConv = input.convenioNome || null;
      if (input.convenioId) {
        const convenio = await resolverConvenioDoHospital(
          db,
          usuario.id,
          input.hospitalEstabelecimentoId,
          input.convenioId,
          input.convenioNome,
          null,
          db,
        );
        convIdResolvido = convenio.id;
        nomeConv = convenio.nome || nomeConv;
      }
      let faturistaNome: string | null = null;
      if (input.faturistaId) {
        await exigirColaboradorNoEscopo(input.faturistaId, [input.hospitalEstabelecimentoId], db, [input.encaminharDiretoFaturamento ? "faturamento" : "recepcao"]);
        const [fat] = await db.select({ name: users.name }).from(users).where(eq(users.id, input.faturistaId)).limit(1);
        if (!fat) throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
        faturistaNome = fat.name || `Usuário #${input.faturistaId}`;
      }
      const dataRecebNorm =
        input.dataRecebimentoSafatle.length === 10
          ? `${input.dataRecebimentoSafatle} 08:00:00`
          : input.dataRecebimentoSafatle.replace("T", " ").slice(0, 19);

      const setorInicial = input.encaminharDiretoFaturamento ? "faturamento" : "recepcao";
      const statusInicial =
        input.encaminharDiretoFaturamento && input.faturistaId ? "em_andamento" : "fila";

      const nowStr = toMysqlDateTime();
      const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${ctx.user.id}`;
      const responsavelInicialId = input.faturistaId
        ? input.faturistaId
        : input.encaminharDiretoFaturamento
          ? null
          : ctx.user.id;
      const responsavelInicialNome = input.faturistaId
        ? faturistaNome
        : input.encaminharDiretoFaturamento
          ? null
          : usuarioNome;

      const values = {
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
        convenioId: convIdResolvido,
        convenioNome: nomeConv,
        numeroAtendimento: input.numeroAtendimento?.trim() || null,
        numeroContaHospital: input.numeroContaHospital?.trim() || null,
        numeroGuia: input.numeroGuia?.trim() || null,
        nomePaciente: input.nomePaciente.trim(),
        tipoAtendimento: input.tipoAtendimento,
        dataEntrada: input.dataEntrada.slice(0, 10),
        dataAlta: input.dataAlta ? input.dataAlta.slice(0, 10) : null,
        dataRecebimentoSafatle: dataRecebNorm,
        setorAtual: setorInicial,
        statusSetor: statusInicial,
        recepcionadoPorId: ctx.user.id,
        recepcionadoPorNome: usuarioNome,
        responsavelAtualId: responsavelInicialId,
        responsavelAtualNome: responsavelInicialNome,
        faturistaId: input.faturistaId || null,
        faturistaNome: faturistaNome,
        observacoes: input.observacoes?.trim() || null,
        ...avaliarCicloDaContaComContexto(
          {
            convenioId: convIdResolvido,
            dataEntrada: input.dataEntrada.slice(0, 10),
            dataAlta: input.dataAlta ? input.dataAlta.slice(0, 10) : null,
            dataRecebimentoSafatle: dataRecebNorm,
            setorAtual: setorInicial,
          },
          await carregarContextoCicloConvenios(db, [input.hospitalEstabelecimentoId]),
          parseDataPrazoEstrita(dataRecebNorm, 8) || new Date(0)
        ).camposPersistencia,
      };

      const validarResponsavelCadastro = async (tx: any) => {
        if (responsavelInicialId) {
          await bloquearColaboradorEsteira(tx, responsavelInicialId);
          if (input.faturistaId) await exigirColaboradorNoEscopo(responsavelInicialId, [input.hospitalEstabelecimentoId], tx, [setorInicial], true);
          else await exigirOperadorAtribuivel(tx, usuario, ["recepcao"], [input.hospitalEstabelecimentoId]);
        }
      };
      const numeroConta = values.numeroContaHospital;
      // Informar conta/guia não autoriza busca remota: sincronização é opt-in.
      if (!input.sincronizarItensDoBanco) {
        const cadastrarManual = async (tx: any) => {
          await validarResponsavelCadastro(tx);
          const [inserted] = await tx.insert(fabricaContas).values(values);
          const id = Number((inserted as any).insertId);
          if (!Number.isSafeInteger(id) || id <= 0) throw new Error("INVALID_ACCOUNT_ID");
          await tx.insert(fabricaHistoricoFluxo).values({ fabricaContaId: id, hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
            setorOrigem: null, setorDestino: setorInicial, acao: "recepcionado", usuarioId: usuario.id, usuarioNome,
            dataEntradaSetor: dataRecebNorm, dataSaidaSetor: nowStr, duracaoSegundos: 0, observacao: input.observacoes || "Cadastro manual sem importação bancária." });
          return { sucesso: true, id, itensSincronizados: null, mensagem: "Conta recepcionada manualmente, sem sincronização bancária." };
        };
        return db.transaction(cadastrarManual);
      }
      if (!numeroConta) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o número da conta hospitalar para sincronizar os itens do banco." });
      const busca = await executarBuscaContaBancoHospitalFabrica({
        db, usuario, hospitalEstabelecimentoId: input.hospitalEstabelecimentoId, numeroContaInput: numeroConta,
      });
      return cadastrarRecepcaoBanco({ db, usuario, usuarioNome, values, colecao: busca.colecao,
        idempotencyKey: input.idempotencyKey, encaminhar: input.encaminharDiretoFaturamento, observacao: input.observacoes || "", validarResponsavel: validarResponsavelCadastro });
    }),

  // ============================================================
  // ============================================================
  // 2B. BUSCAR CONTA DIRETO NO BANCO DO HOSPITAL (RECEPÇÃO / PRÉ-CADASTRO)
  // ============================================================
  buscarContaNoBancoHospital: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().positive("Selecione o hospital"),
        numeroConta: z.string().min(1, "Informe o número da conta"),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      await exigirSetorColaborador(
        db,
        usuario,
        ["recepcao", "faturamento", "auditoria_interna"],
        [input.hospitalEstabelecimentoId]
      );

      const numLimpo = input.numeroConta.trim();
      const existentes = await db.select().from(fabricaContas).where(and(
        eq(fabricaContas.hospitalEstabelecimentoId, input.hospitalEstabelecimentoId), eq(fabricaContas.numeroContaHospital, numLimpo),
      ));
      if (existentes.length > 1) throw new TRPCError({ code: "CONFLICT", message: "Há mais de uma conta hospitalar cadastrada. Revise a identidade." });
      let contaExistente = existentes[0] || null;

      const resultado = await executarPreCadastroRecepcaoBancoFabrica({
        db,
        usuario,
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
        numeroContaInput: numLimpo,
      });

      if (resultado.encontrada && !contaExistente) {
        if (resultado.cabecalho?.numeroContaHospital && resultado.cabecalho.numeroContaHospital !== numLimpo) {
          const porContaReal = await db.select().from(fabricaContas).where(and(
            eq(fabricaContas.hospitalEstabelecimentoId, input.hospitalEstabelecimentoId),
            eq(fabricaContas.numeroContaHospital, resultado.cabecalho.numeroContaHospital),
          )).limit(1);
          contaExistente = porContaReal[0] || null;
        }
        if (!contaExistente && resultado.cabecalho?.numeroAtendimento) {
          const porAtendimento = await db.select().from(fabricaContas).where(and(
            eq(fabricaContas.hospitalEstabelecimentoId, input.hospitalEstabelecimentoId),
            eq(fabricaContas.numeroAtendimento, resultado.cabecalho.numeroAtendimento),
          )).limit(1);
          contaExistente = porAtendimento[0] || null;
        }
      }

      if (!resultado.encontrada) {
        return {
          encontrada: false as const,
          mensagem: resultado.mensagem,
          contaExistenteNaEsteira: contaExistente
            ? {
                id: Number(contaExistente.id),
                expectedVersion: versaoContaBanco(contaExistente),
                setorAtual: String(contaExistente.setorAtual),
                statusSetor: String(contaExistente.statusSetor),
                nomePaciente: String(contaExistente.nomePaciente),
              }
            : null,
        };
      }

      return {
        encontrada: true as const,
        somenteAtendimento: resultado.somenteAtendimento,
        fonteDados: resultado.fonteDados,
        configSource: resultado.configSource,
        cabecalho: resultado.cabecalho,
        itensInfo: resultado.itensInfo,
        contaExistenteNaEsteira: contaExistente
          ? {
              id: Number(contaExistente.id),
                expectedVersion: versaoContaBanco(contaExistente),
              setorAtual: String(contaExistente.setorAtual),
              statusSetor: String(contaExistente.statusSetor),
              nomePaciente: String(contaExistente.nomePaciente),
            }
          : null,
      };
    }),

  // ============================================================
  // 2C. SINCRONIZAR / ATUALIZAR CONTA DO BANCO DO HOSPITAL NA ESTEIRA (SETOR 2 E SETOR 3)
  // ============================================================
  sincronizarContaDoBancoNaEsteira: fabricaProcedure
    .input(z.object({ fabricaContaId: z.number().int().positive(), numeroContaOverride: z.string().optional().nullable(),
      expectedVersion: z.string().regex(/^[a-f0-9]{64}$/), idempotencyKey: z.string().min(1).max(128).optional(),
      avancarParaAuditoriaInterna: z.boolean().optional().default(false) }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      const [conta] = await db.select().from(fabricaContas).where(eq(fabricaContas.id, input.fabricaContaId)).limit(1);
      if (!conta) throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada na esteira." });
      await exigirHospitalProprietario(usuario, conta.hospitalEstabelecimentoId, "editar", db);
      const numeroContaOverride = input.numeroContaOverride?.trim() || null;
      if (conta.numeroContaHospital && numeroContaOverride && numeroContaOverride !== conta.numeroContaHospital) throw new TRPCError({ code: "CONFLICT", message: "Sincronização não permite trocar a identidade da conta." });
      const replay = await tentarReplayEsteiraBanco({ db, usuario, hospitalId: conta.hospitalEstabelecimentoId,
        contaId: conta.id, expectedVersion: input.expectedVersion, idempotencyKey: input.idempotencyKey, avancar: input.avancarParaAuditoriaInterna, numeroContaOverride });
      if (replay) return replay;
      await exigirSetoresLoteColaborador(db, usuario, [conta]);
      exigirEstadoBanco(conta);
      const vinculoInicial = !conta.numeroContaHospital && !conta.contaConvenioResumoId && !conta.arquivoXmlFaturamentoId && !conta.arquivoXmlFinalId;
      const numeroBusca = conta.numeroContaHospital || (vinculoInicial ? numeroContaOverride : null);
      if (!numeroBusca) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Informe o número canônico da conta hospitalar." });
      const snapshotsAntesRede = conta.contaConvenioResumoId ? await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, conta.contaConvenioResumoId)) : [];
      if (conta.contaConvenioResumoId && snapshotsAntesRede.length !== 1) throw new TRPCError({ code: "CONFLICT", message: "Snapshot ativo não encontrado." });
      exigirEstadoBanco(conta, snapshotsAntesRede[0]);
      const expectedSnapshotHash = hashBanco(snapshotsAntesRede[0] || null);
      // Rede antes da transação. Estado, origem, identidade, versão e autorização são revalidados sob lock.
      const remote = await executarBuscaContaBancoHospitalFabrica({ db, usuario, hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId, numeroContaInput: numeroBusca });
      if (vinculoInicial && (!remote.encontrada || !remote.colecao.encontrada)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Conta #${numeroBusca} não localizada com registro de conta no banco do hospital. Gere a conta no ERP do hospital antes de vincular.` });
      }
      const result = await sincronizarEsteiraBanco({ db, usuario, usuarioNome: ctx.user.name || `Usuário #${usuario.id}`,
        contaId: conta.id, expectedVersion: input.expectedVersion, expectedSnapshotHash, idempotencyKey: input.idempotencyKey,
        avancar: input.avancarParaAuditoriaInterna, colecao: remote.colecao, numeroContaOverride });
      return { ...result, configSource: remote.configSource };
    }),

  // ============================================================
  // EDITAR / EXCLUIR CONTA DA FÁBRICA
  // ============================================================
  editarConta: fabricaProcedure
    .input(z.object({
      id: z.number().positive(), hospitalEstabelecimentoId: z.number().positive().optional(), convenioId: z.number().optional().nullable(),
      numeroAtendimento: z.string().optional().nullable(), numeroContaHospital: z.string().optional().nullable(), numeroGuia: z.string().optional().nullable(),
      nomePaciente: z.string().optional(), tipoAtendimento: z.enum(fabricaTipoAtendimentoEnum).optional(), dataEntrada: z.string().optional(),
      dataAlta: z.string().optional().nullable(), dataRecebimentoSafatle: z.string().optional(), observacoes: z.string().optional().nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      const [conta] = await db.select({ id: fabricaContas.id, hospitalEstabelecimentoId: fabricaContas.hospitalEstabelecimentoId, setorAtual: fabricaContas.setorAtual })
        .from(fabricaContas).where(eq(fabricaContas.id, input.id)).limit(1);
      if (!conta) throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada." });
      await exigirHospitalProprietario(usuario, conta.hospitalEstabelecimentoId, "editar");
      await exigirSetoresLoteColaborador(db, usuario, [conta]);
      const hospitalDestino = input.hospitalEstabelecimentoId ?? conta.hospitalEstabelecimentoId;
      if (hospitalDestino !== conta.hospitalEstabelecimentoId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O hospital proprietário da conta não pode ser alterado por edição." });
      }
      const updates: Record<string, any> = {};
      if (input.hospitalEstabelecimentoId !== undefined) updates.hospitalEstabelecimentoId = hospitalDestino;
      if (input.convenioId !== undefined) {
        updates.convenioId = input.convenioId;
        if (input.convenioId) {
          const convenio = await exigirConvenioDoEstabelecimento(usuario.id, input.convenioId, hospitalDestino, "editar", undefined, { permitirSomenteEsteira: true });
          updates.convenioNome = convenio.nome || null;
        } else updates.convenioNome = null;
      }
      if (input.numeroAtendimento !== undefined) updates.numeroAtendimento = input.numeroAtendimento?.trim() || null;
      if (input.numeroContaHospital !== undefined) updates.numeroContaHospital = input.numeroContaHospital?.trim() || null;
      if (input.numeroGuia !== undefined) updates.numeroGuia = input.numeroGuia?.trim() || null;
      if (input.nomePaciente !== undefined) updates.nomePaciente = input.nomePaciente.trim();
      if (input.tipoAtendimento !== undefined) updates.tipoAtendimento = input.tipoAtendimento;
      if (input.dataEntrada !== undefined) updates.dataEntrada = input.dataEntrada.slice(0, 10);
      if (input.dataAlta !== undefined) updates.dataAlta = input.dataAlta ? input.dataAlta.slice(0, 10) : null;
      if (input.dataRecebimentoSafatle !== undefined) updates.dataRecebimentoSafatle = input.dataRecebimentoSafatle.length === 10 ? `${input.dataRecebimentoSafatle} 08:00:00` : input.dataRecebimentoSafatle.replace("T", " ").slice(0, 19);
      if (input.observacoes !== undefined) updates.observacoes = input.observacoes?.trim() || null;
      if (!Object.keys(updates).length) return { sucesso: true };
      if (
        input.convenioId !== undefined ||
        input.dataEntrada !== undefined ||
        input.dataAlta !== undefined ||
        input.dataRecebimentoSafatle !== undefined
      ) {
        const [contaCompleta] = await db
          .select()
          .from(fabricaContas)
          .where(eq(fabricaContas.id, conta.id))
          .limit(1);
        if (contaCompleta) {
          const ctxCiclo = await carregarContextoCicloConvenios(db, [hospitalDestino]);
          Object.assign(
            updates,
            avaliarCicloDaContaComContexto(
              {
                convenioId:
                  updates.convenioId !== undefined
                    ? updates.convenioId
                    : contaCompleta.convenioId,
                dataEntrada: updates.dataEntrada ?? contaCompleta.dataEntrada,
                dataAlta:
                  updates.dataAlta !== undefined
                    ? updates.dataAlta
                    : contaCompleta.dataAlta,
                dataRecebimentoSafatle:
                  updates.dataRecebimentoSafatle ??
                  contaCompleta.dataRecebimentoSafatle,
                dataEnvioConvenio: contaCompleta.dataEnvioConvenio,
                setorAtual: contaCompleta.setorAtual,
              },
              ctxCiclo,
              new Date()
            ).camposPersistencia
          );
        }
      }
      await db.update(fabricaContas).set(updates).where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId)));
      return { sucesso: true };
    }),

  excluirConta: fabricaProcedure
    .input(z.object({ id: z.number().positive() }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      const [conta] = await db.select({ id: fabricaContas.id, hospitalEstabelecimentoId: fabricaContas.hospitalEstabelecimentoId, setorAtual: fabricaContas.setorAtual })
        .from(fabricaContas).where(eq(fabricaContas.id, input.id)).limit(1);
      if (!conta) throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada." });
      await exigirHospitalProprietario(usuario, conta.hospitalEstabelecimentoId, "excluir");
      await exigirSetoresLoteColaborador(db, usuario, [conta]);
      await db.delete(fabricaHistoricoFluxo).where(and(eq(fabricaHistoricoFluxo.fabricaContaId, conta.id), eq(fabricaHistoricoFluxo.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId)));
      await db.delete(fabricaErrosConta).where(and(eq(fabricaErrosConta.fabricaContaId, conta.id), eq(fabricaErrosConta.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId)));
      await db.delete(fabricaContas).where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId)));
      return { sucesso: true };
    }),

  // ============================================================
  // 3. RESUMO DOS 6 SETORES DA ESTEIRA (KPIs em Tempo Real)
  // ============================================================
  resumoSetores: fabricaProcedure
    .input(
      z
        .object({
          escopoAtendimento: z.enum(ESCOPOS_ATENDIMENTO_FABRICA).default("todos"),
          tiposAtendimento: z.array(z.enum(fabricaTipoAtendimentoEnum)).optional(),
          hospitalEstabelecimentoId: z.number().optional(),
          convenioId: z.number().optional(),
          dataInicio: z.string().optional(),
          dataFim: z.string().optional(),
          competenciaFaturamento: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input?.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds);
      let whereSql = filtroEscopoLeituraSql("hospital_estabelecimento_id", "setor_atual", escopo);
      whereSql = restringirAtendimentoSql(whereSql, "tipo_atendimento", input);

      if (input?.convenioId) {
        whereSql = sql`${whereSql} AND convenio_id = ${input.convenioId}`;
      }
      if (input?.dataInicio) {
        whereSql = sql`${whereSql} AND DATE(data_recebimento_safatle) >= ${input.dataInicio}`;
      }
      if (input?.dataFim) {
        whereSql = sql`${whereSql} AND DATE(data_recebimento_safatle) <= ${input.dataFim}`;
      }

      const idsCiclo = await idsCompetenciaAtiva(db, whereSql, hospitalIds, input?.competenciaFaturamento);
      if (idsCiclo) whereSql = sql`${whereSql} AND ${idsCiclo.length ? inArray(fabricaContas.id, idsCiclo) : sql`FALSE`}`;
      const [rowsResult] = await db.execute(sql`
        SELECT
          setor_atual as setor,
          COUNT(*) as totalContas,
          SUM(CASE WHEN status_setor = 'devolvido_erro' THEN 1 ELSE 0 END) as devolvidasErro,
          SUM(CASE WHEN status_setor = 'em_andamento' THEN 1 ELSE 0 END) as emAndamento,
          SUM(CASE WHEN status_setor = 'fila' THEN 1 ELSE 0 END) as emFila,
          SUM(CASE WHEN ${ipasgoAcima800Sql("fabrica_contas")} THEN 1 ELSE 0 END) as ipasgoAcima800,
          COALESCE(SUM(COALESCE(valor_faturado_final, valor_faturado_inicial)), 0) as valorTotal,
          AVG(TIMESTAMPDIFF(HOUR, entrada_setor_atual_em, NOW())) as mediaHorasNoSetor
        FROM fabrica_contas
        WHERE ${whereSql}
        GROUP BY setor_atual
      `);

      const rows = extrairLinhasSql(rowsResult);
      const mapa: Record<
        string,
        {
          totalContas: number;
          devolvidasErro: number;
          emAndamento: number;
          emFila: number;
          ipasgoAcima800: number;
          valorTotal: number;
          mediaHorasNoSetor: number;
        }
      > = {};

      for (const s of fabricaSetorEnum) {
        mapa[s] = {
          totalContas: 0,
          devolvidasErro: 0,
          emAndamento: 0,
          emFila: 0,
          ipasgoAcima800: 0,
          valorTotal: 0,
          mediaHorasNoSetor: 0,
        };
      }

      let totalGeralContas = 0;
      let totalGeralValor = 0;
      let totalRetrabalhosAtivos = 0;

      for (const r of rows) {
        const setor = String(r.setor);
        const tc = Number(r.totalContas) || 0;
        const dev = Number(r.devolvidasErro) || 0;
        const emAnd = Number(r.emAndamento) || 0;
        const emFila = Number(r.emFila) || 0;
        const ipasgo800 = Number(r.ipasgoAcima800) || 0;
        const vt = Number(r.valorTotal) || 0;
        const mediaHoras = Math.round(Number(r.mediaHorasNoSetor) || 0);
        if (setor === "enviado_convenio") {
          mapa.enviado_convenio = {
            totalContas: (mapa.enviado_convenio?.totalContas || 0) + tc,
            devolvidasErro: (mapa.enviado_convenio?.devolvidasErro || 0) + dev,
            emAndamento: (mapa.enviado_convenio?.emAndamento || 0) + emAnd,
            emFila: (mapa.enviado_convenio?.emFila || 0) + emFila,
            ipasgoAcima800: (mapa.enviado_convenio?.ipasgoAcima800 || 0) + ipasgo800,
            valorTotal: (mapa.enviado_convenio?.valorTotal || 0) + vt,
            mediaHorasNoSetor: Math.max(mapa.enviado_convenio?.mediaHorasNoSetor || 0, mediaHoras),
          };
        } else {
          mapa[setor] = {
            totalContas: tc,
            devolvidasErro: dev,
            emAndamento: emAnd,
            emFila: emFila,
            ipasgoAcima800: ipasgo800,
            valorTotal: vt,
            mediaHorasNoSetor: mediaHoras,
          };
          if (setor === "recursos" || setor === "finalizado") {
            mapa.enviado_convenio = {
              totalContas: (mapa.enviado_convenio?.totalContas || 0) + tc,
              devolvidasErro: (mapa.enviado_convenio?.devolvidasErro || 0) + dev,
              emAndamento: (mapa.enviado_convenio?.emAndamento || 0) + emAnd,
              emFila: (mapa.enviado_convenio?.emFila || 0) + emFila,
              ipasgoAcima800: (mapa.enviado_convenio?.ipasgoAcima800 || 0) + ipasgo800,
              valorTotal: (mapa.enviado_convenio?.valorTotal || 0) + vt,
              mediaHorasNoSetor: Math.max(mapa.enviado_convenio?.mediaHorasNoSetor || 0, mediaHoras),
            };
          }
        }
        totalGeralContas += tc;
        totalGeralValor += vt;
        totalRetrabalhosAtivos += dev;
      }

      return {
        porSetor: mapa,
        totalGeralContas,
        totalGeralValor,
        totalRetrabalhosAtivos,
      };
    }),

  // ============================================================
  // 4. LISTAR CONTAS NA ESTEIRA (COM FILTROS POR SETOR, HOSPITAL, ETC.)
  // ============================================================
  listarContas: fabricaProcedure
    .input(
      z
        .object({
          setorAtual: z.enum(fabricaSetorEnum).optional(),
          statusSetor: z.enum(fabricaStatusSetorEnum).optional(),
          escopoAtendimento: z.enum(ESCOPOS_ATENDIMENTO_FABRICA).default("todos"),
          tiposAtendimento: z.array(z.enum(fabricaTipoAtendimentoEnum)).optional(),
          hospitalEstabelecimentoId: z.number().optional(),
          convenioId: z.number().optional(),
          faturistaId: z.number().optional(),
          responsavelAtualId: z.number().optional(),
          dataInicio: z.string().optional(),
          dataFim: z.string().optional(),
          competenciaFaturamento: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
          search: z.string().optional(),
          tipoAtendimento: z.enum(fabricaTipoAtendimentoEnum).optional(),
          excluirTipoAtendimento: z.enum(fabricaTipoAtendimentoEnum).optional(),
          numeroLote: z.string().optional(),
          apenasSemLote: z.boolean().optional(),
          apenasSemLoteFechadoInternacao: z.boolean().optional(),
          competenciaAmbulatorial: competenciaAmbulatorialSchema.optional(),
          arquivoXmlFinalId: z.number().int().positive().optional(),
          apenasSemArquivoXmlFinal: z.boolean().optional(),
          statusAuditoriaRegras: z.enum(["pendente", "conforme", "divergente", "revisado"]).optional(),
          apenasComDivergencia: z.boolean().optional(),
          incluirComparativoContratual: z.boolean().optional(),
          apenasIpasgoAcima800: z.boolean().optional(),
          page: z.number().int().positive().default(1),
          pageSize: z.number().int().positive().default(30),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input?.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds, input?.setorAtual);
      const page = input?.page ?? 1;
      const pageSize = Math.min(500, Math.max(1, input?.pageSize ?? 30));
      const offset = (page - 1) * pageSize;
      let whereSql = filtroEscopoLeituraSql("fc.hospital_estabelecimento_id", "fc.setor_atual", escopo);
      whereSql = restringirAtendimentoSql(whereSql, "fc.tipo_atendimento", input);

      if (input?.statusSetor) {
        whereSql = sql`${whereSql} AND fc.status_setor = ${input.statusSetor}`;
      }
      if (input?.convenioId) {
        whereSql = sql`${whereSql} AND fc.convenio_id = ${input.convenioId}`;
      }
      if (input?.faturistaId) {
        whereSql = sql`${whereSql} AND fc.faturista_id = ${input.faturistaId}`;
      }
      if (input?.responsavelAtualId) {
        whereSql = sql`${whereSql} AND fc.responsavel_atual_id = ${input.responsavelAtualId}`;
      }
      if (input?.dataInicio) {
        whereSql = sql`${whereSql} AND DATE(fc.data_recebimento_safatle) >= ${input.dataInicio}`;
      }
      if (input?.dataFim) {
        whereSql = sql`${whereSql} AND DATE(fc.data_recebimento_safatle) <= ${input.dataFim}`;
      }
      if (input?.search && input.search.trim()) {
        const pattern = `%${input.search.trim()}%`;
        whereSql = sql`${whereSql} AND (
          fc.nome_paciente LIKE ${pattern}
          OR fc.numero_atendimento LIKE ${pattern}
          OR fc.numero_conta_hospital LIKE ${pattern}
          OR fc.numero_guia LIKE ${pattern}
          OR fc.convenio_nome LIKE ${pattern}
        )`;
      }

      if (input?.tipoAtendimento) {
        whereSql = sql`${whereSql} AND fc.tipo_atendimento = ${input.tipoAtendimento}`;
      }
      if (input?.excluirTipoAtendimento) {
        whereSql = sql`${whereSql} AND fc.tipo_atendimento != ${input.excluirTipoAtendimento}`;
      }
      if (input?.numeroLote && input.numeroLote.trim()) {
        whereSql = sql`${whereSql} AND fc.numero_lote = ${input.numeroLote.trim()}`;
      }
      if (input?.arquivoXmlFinalId) {
        whereSql = sql`${whereSql} AND fc.arquivo_xml_final_id = ${input.arquivoXmlFinalId}`;
      }
      if (input?.apenasSemLote) {
        whereSql = sql`${whereSql} AND (fc.numero_lote IS NULL OR TRIM(fc.numero_lote) = '')`;
      }
      if (input?.apenasSemLoteFechadoInternacao) {
        whereSql = sql`${whereSql} AND (fc.numero_lote IS NULL OR TRIM(fc.numero_lote) = '' OR fc.numero_lote LIKE 'LOTE-FAB-%')`;
      }
      if (input?.apenasSemArquivoXmlFinal) {
        whereSql = sql`${whereSql} AND fc.arquivo_xml_final_id IS NULL`;
      }
      if (input?.competenciaAmbulatorial) {
        whereSql = sql`${whereSql} AND EXISTS (
          SELECT 1 FROM contas_convenio_resumo snap
          WHERE snap.id = fc.conta_convenio_resumo_id AND snap.origem = 'XML'
            AND snap.estabelecimentoId = fc.hospital_estabelecimento_id
            AND snap.convenioId = fc.convenio_id AND snap.numeroConta = fc.numero_guia
            AND snap.numeroLote = fc.numero_lote AND snap.arquivoHospitalId = fc.arquivo_xml_final_id
            AND snap.competencia = ${input.competenciaAmbulatorial}
        )`;
      }
      if (input?.statusAuditoriaRegras) {
        whereSql = sql`${whereSql} AND fc.status_auditoria_regras = ${input.statusAuditoriaRegras}`;
      }
      if (input?.apenasComDivergencia) {
        whereSql = sql`${whereSql} AND (fc.status_auditoria_regras = 'divergente' OR fc.status_setor = 'devolvido_erro' OR fc.total_divergencias_regras > 0)`;
      }

      if (input?.apenasIpasgoAcima800) whereSql = sql`${whereSql} AND ${ipasgoAcima800Sql("fc")}`;

      const rowsResult = await db.execute(sql`
          SELECT
            fc.*,
            e.nome as hospitalNome,
            COALESCE(fc.convenio_nome, c.nome) as convenioExibicao,
            TIMESTAMPDIFF(HOUR, fc.entrada_setor_atual_em, NOW()) as horasNoSetorAtual,
            DATEDIFF(DATE(fc.data_recebimento_safatle), fc.data_alta) as diasEntreAltaERecebimento,
            DATEDIFF(NOW(), DATE(fc.data_recebimento_safatle)) as diasNaSafatle
          FROM fabrica_contas fc
          LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
          LEFT JOIN convenios c ON c.id = fc.convenio_id
          WHERE ${whereSql}
          ORDER BY
            CASE WHEN fc.status_setor = 'devolvido_erro' THEN 0 ELSE 1 END ASC,
            fc.data_recebimento_safatle DESC,
            fc.id DESC
        `);
      const ctxCicloListagem = await carregarContextoCicloConvenios(db, hospitalIds);
      const agoraListagem = new Date();
      const camposCicloListagem = (r: any) => {
        const ciclo = avaliarCicloDaContaComContexto(
          {
            convenioId: r.convenio_id ? Number(r.convenio_id) : null,
            dataEntrada: r.data_entrada,
            dataAlta: r.data_alta,
            dataRecebimentoSafatle: r.data_recebimento_safatle,
            dataEnvioConvenio: r.data_envio_convenio,
            setorAtual: r.setor_atual,
          },
          ctxCicloListagem,
          agoraListagem
        ).avaliacao;
        return {
          competenciaOrigem: ciclo.competenciaOrigem,
          dataCorteOrigem: ciclo.dataCorteOrigem,
          competenciaFaturamento: ciclo.competenciaFaturamento,
          janelaFechamento: ciclo.janelaFechamento,
          dataCorteConvenio: ciclo.dataCorteConvenio,
          dataCorteConvenioFormatada: ciclo.dataCorteConvenioFormatada,
          motivoRepresamentoJanela: ciclo.motivoRepresamentoJanela,
          responsavelPerdaJanela: ciclo.responsavelPerdaJanela,
          perdeuJanelaOrigem: ciclo.perdeuJanelaOrigem,
          entregaHospitalComSlaCurto: ciclo.entregaHospitalComSlaCurto,
          diasRestantesCorteAtivo: ciclo.diasRestantesCorteAtivo,
          fechamentoProximo3Dias: ciclo.fechamentoProximo3Dias,
          prazoVencimentoGuiaDias: ciclo.prazoVencimentoGuiaDias,
          slaMinimoHospitalHoras: ciclo.slaMinimoHospitalHoras,
          resumoRegraFechamento: ciclo.resumoRegraCurto,
        };
      };
      const rowsListagem: any[] = (rowsResult as any)[0] || [];
      const rowsPorId = new Map(rowsListagem.map(r => [Number(r.id), r]));
      const contasAvaliadas = rowsListagem.map((r: any) => ({
        id: Number(r.id),
        hospitalEstabelecimentoId: Number(r.hospital_estabelecimento_id),
        hospitalNome: r.hospitalNome || `Hospital #${r.hospital_estabelecimento_id}`,
        convenioId: r.convenio_id ? Number(r.convenio_id) : null,
        convenioNome: r.convenioExibicao || "Não informado",
        numeroAtendimento: r.numero_atendimento,
        numeroContaHospital: r.numero_conta_hospital,
        numeroGuia: r.numero_guia,
        numeroLote: r.numero_lote,
        senhaAutorizacao: r.senha_autorizacao,
        nomePaciente: r.nome_paciente,
        tipoAtendimento: r.tipo_atendimento,
        dataEntrada: r.data_entrada,
        dataAlta: r.data_alta,
        dataRecebimentoSafatle: r.data_recebimento_safatle,
        setorAtual: r.setor_atual,
        statusSetor: r.status_setor,
        entradaSetorAtualEm: r.entrada_setor_atual_em,
        recepcionadoPorId: r.recepcionado_por_id,
        recepcionadoPorNome: r.recepcionado_por_nome,
        responsavelAtualId: r.responsavel_atual_id,
        responsavelAtualNome: r.responsavel_atual_nome,
        faturistaId: r.faturista_id,
        faturistaNome: r.faturista_nome,
        auditorInternoId: r.auditor_interno_id,
        auditorInternoNome: r.auditor_interno_nome,
        auditorExternoNome: r.auditor_externo_nome,
        limpezaPorId: r.limpeza_por_id,
        limpezaPorNome: r.limpeza_por_nome,
        valorFaturadoInicial: Number(r.valor_faturado_inicial) || 0,
        valorFaturadoFinal: Number(r.valor_faturado_final) || 0,
        totalItensXml: Number(r.total_itens_xml) || 0,
        arquivoXmlFaturamentoId: r.arquivo_xml_faturamento_id,
        arquivoXmlFinalId: r.arquivo_xml_final_id,
        contaConvenioResumoId: r.conta_convenio_resumo_id,
        statusAuditoriaRegras: r.status_auditoria_regras || "pendente",
        totalDivergenciasRegras: Number(r.total_divergencias_regras) || 0,
        scoreRiscoAuditoria: Number(r.score_risco_auditoria) || 0,
        protocoloEnvioConvenio: r.protocolo_envio_convenio,
        metodoEnvioConvenio: r.metodo_envio_convenio,
        dataEnvioConvenio: r.data_envio_convenio,
        qtdRetrabalhos: Number(r.qtd_retrabalhos) || 0,
        observacoes: r.observacoes,
        ultimoMotivoRetorno: r.ultimo_motivo_retorno,
        horasNoSetorAtual: Number(r.horasNoSetorAtual) || 0,
        diasEntreAltaERecebimento:
          r.diasEntreAltaERecebimento !== null ? Number(r.diasEntreAltaERecebimento) : null,
        diasNaSafatle: Number(r.diasNaSafatle) || 0,
        updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
        createdAt: r.created_at,
        ...camposCicloListagem(r),
      }));

      // Competência ativa é uma projeção, não o snapshot persistido nem mês de recebimento.
      // Filtrar, totalizar e paginar a mesma população avaliada com um único relógio.
      const filtradas = contasAvaliadas.filter((c: any) => !input?.competenciaFaturamento || c.competenciaFaturamento === input.competenciaFaturamento);
      const total = filtradas.length;
      // Documento/ANS/histórico somente na página atual, em série (máximo 500).
      // Sem cache entre usuários/hospitais/requisições e sem omitir versão por guia.
      // Falha em qualquer guarda rejeita a resposta inteira, nunca um DTO parcial.
      const contas: Array<(typeof filtradas)[number] & Awaited<ReturnType<typeof capacidadesAuditoriaExterna>>> = [];
      for (const conta of filtradas.slice(offset, offset + pageSize)) {
        contas.push({ ...conta, ...(await capacidadesAuditoriaExterna(db, usuario.id, rowsPorId.get(conta.id))) });
      }

      return {
        contas: input?.incluirComparativoContratual && input.tipoAtendimento === "ambulatorio_sadt"
          ? await enriquecerResumoAmbulatorial(db, contas) : contas,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      };
    }),

  // ============================================================
  // 5. OBTER CONTA DA FÁBRICA VINCULADA AO CONTA CONVÊNIO (por numeroConta + estabelecimentoId)
  // ============================================================
  obterPorNumeroConta: fabricaProcedure
    .input(z.object({
      numeroConta: z.string().min(1),
      estabelecimentoId: z.number().optional(),
      fabricaContaId: z.number().optional(),
      numeroLote: z.string().optional(),
      arquivoId: z.number().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input.estabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      let whereSql = sql`(fc.numero_guia = ${input.numeroConta} OR fc.numero_conta_hospital = ${input.numeroConta} OR fc.numero_atendimento = ${input.numeroConta})
        AND ${filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIds)}`;
      if (input.fabricaContaId) {
        whereSql = sql`fc.id = ${input.fabricaContaId} AND ${filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIds)}`;
      } else if (input.arquivoId) {
        whereSql = sql`${whereSql} AND (fc.arquivo_xml_final_id = ${input.arquivoId} OR fc.arquivo_xml_faturamento_id = ${input.arquivoId})`;
      } else if (input.numeroLote) {
        whereSql = sql`${whereSql} AND fc.numero_lote = ${input.numeroLote}`;
      }
      const [rowsResult] = await db.execute(sql`SELECT fc.*, e.nome as hospitalNome FROM fabrica_contas fc
        LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id WHERE ${whereSql} ORDER BY fc.id DESC LIMIT 1`);
      let row = extrairLinhasSql(rowsResult)[0];
      if (!row && (input.arquivoId || input.numeroLote)) {
        const fallbackWhere = sql`(fc.numero_guia = ${input.numeroConta} OR fc.numero_conta_hospital = ${input.numeroConta} OR fc.numero_atendimento = ${input.numeroConta})
          AND ${filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIds)}`;
        const [fallbackRes] = await db.execute(sql`SELECT fc.*, e.nome as hospitalNome FROM fabrica_contas fc
          LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id WHERE ${fallbackWhere} ORDER BY fc.id DESC LIMIT 1`);
        row = extrairLinhasSql(fallbackRes)[0];
      }
      if (!row) return null;
      const hospitalId = Number(row.hospital_estabelecimento_id);
      const [historico, erros] = await Promise.all([
        db.select().from(fabricaHistoricoFluxo).where(and(eq(fabricaHistoricoFluxo.fabricaContaId, Number(row.id)), eq(fabricaHistoricoFluxo.hospitalEstabelecimentoId, hospitalId))).orderBy(desc(fabricaHistoricoFluxo.id)),
        db.select().from(fabricaErrosConta).where(and(eq(fabricaErrosConta.fabricaContaId, Number(row.id)), eq(fabricaErrosConta.hospitalEstabelecimentoId, hospitalId))).orderBy(desc(fabricaErrosConta.id)),
      ]);
      return { id: Number(row.id), hospitalEstabelecimentoId: hospitalId, hospitalNome: row.hospitalNome, convenioId: row.convenio_id,
        convenioNome: row.convenio_nome, numeroAtendimento: row.numero_atendimento, numeroContaHospital: row.numero_conta_hospital,
        numeroGuia: row.numero_guia, numeroLote: row.numero_lote, arquivoXmlFaturamentoId: row.arquivo_xml_faturamento_id ? Number(row.arquivo_xml_faturamento_id) : null,
        arquivoXmlFinalId: row.arquivo_xml_final_id ? Number(row.arquivo_xml_final_id) : null,
        valorFaturadoInicial: Number(row.valor_faturado_inicial) || 0, valorFaturadoFinal: Number(row.valor_faturado_final) || 0,
        totalItensXml: Number(row.total_itens_xml) || 0,
        nomePaciente: row.nome_paciente, setorAtual: row.setor_atual, statusSetor: row.status_setor,
        faturistaId: row.faturista_id, faturistaNome: row.faturista_nome, auditorInternoNome: row.auditor_interno_nome,
        qtdRetrabalhos: Number(row.qtd_retrabalhos) || 0, ultimoMotivoRetorno: row.ultimo_motivo_retorno,
        protocoloEnvioConvenio: row.protocolo_envio_convenio, contaConvenioResumoId: row.conta_convenio_resumo_id, ...(await capacidadesAuditoriaExterna(db, usuario.id, row)), historico, erros };
    }),

  // ============================================================
  // 6. ASSUMIR CONTA NO SETOR ATUAL (INICIAR TRABALHO)
  // ============================================================
  assumirConta: fabricaProcedure
    .input(z.object({ contaIds: z.array(z.number().positive()).min(1), responsavelId: z.number().positive().optional() }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const outer = await obterDbFabrica();
      return outer.transaction(async (db: any) => {
      const destinatarioId = input.responsavelId || usuario.id;
      if (destinatarioId) await bloquearColaboradorEsteira(db, destinatarioId);
      const contaIds = [...new Set(input.contaIds)];
      const contas: Array<typeof fabricaContas.$inferSelect> = await db.select().from(fabricaContas).where(inArray(fabricaContas.id, contaIds)).for("update");
      if (contas.length !== contaIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Uma ou mais contas não foram encontradas." });
      for (const hospitalId of new Set<number>(contas.map((c: any) => Number(c.hospitalEstabelecimentoId)))) await exigirHospitalProprietario(usuario, hospitalId, "editar", db);
      await exigirSetoresLoteColaborador(db, usuario, contas);

      const targetUserId = input.responsavelId || usuario.id;
      await exigirColaboradorNoEscopo(targetUserId, contas.map((conta) => conta.hospitalEstabelecimentoId), db, contas.map((conta: any) => String(conta.setorAtual)), true);
      let targetUserName = ctx.user.name || `Usuário #${usuario.id}`;
      if (targetUserId !== usuario.id) {
        const [responsavel] = await db.select({ name: users.name }).from(users).where(eq(users.id, targetUserId)).limit(1);
        if (!responsavel) throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
        targetUserName = responsavel.name || `Usuário #${targetUserId}`;
      }

      // Revalidação corrente após awaits de nome, antes da primeira escrita.
      if (destinatarioId) await exigirColaboradorNoEscopo(destinatarioId, contas.map((c: any) => c.hospitalEstabelecimentoId), db, contas.map((c: any) => String(c.setorAtual)), true);
      const nowStr = toMysqlDateTime();
      for (const conta of contas) {
        const updates: Record<string, any> = { statusSetor: "em_andamento", responsavelAtualId: targetUserId, responsavelAtualNome: targetUserName };
        if (conta.setorAtual === "faturamento") { updates.faturistaId = targetUserId; updates.faturistaNome = targetUserName; }
        else if (conta.setorAtual === "auditoria_interna") { updates.auditorInternoId = targetUserId; updates.auditorInternoNome = targetUserName; }
        else if (conta.setorAtual === "limpeza_prontuario") { updates.limpezaPorId = targetUserId; updates.limpezaPorNome = targetUserName; }
        if (ehTipoAmbulatorialPS(conta.tipoAtendimento) && conta.setorAtual === "auditoria_externa") updates.auditorExternoNome = null;
        await atualizarTransicaoCondicional(db, conta, updates);
        await db.insert(fabricaHistoricoFluxo).values({ fabricaContaId: conta.id, hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
          setorOrigem: conta.setorAtual, setorDestino: conta.setorAtual, acao: "assumido", usuarioId: targetUserId, usuarioNome: targetUserName,
          dataEntradaSetor: nowStr, dataSaidaSetor: nowStr, duracaoSegundos: 0, observacao: `Conta assumida no setor ${conta.setorAtual}.` });
      }
      return { sucesso: true, mensagem: `${contas.length} conta(s) assumida(s).` };
      });
    }),

  // ============================================================
  // 7. TRANSICIONAR CONTA DE SETOR (PASSAGEM DE BASTÃO + REGISTRO DE ERRO/SLA)
  // ============================================================
  transicionarSetor: fabricaProcedure
    .input(z.object({
      contaIds: z.array(z.number().positive()).min(1), setorDestino: z.enum(fabricaSetorEnum), statusDestino: z.enum(fabricaStatusSetorEnum).default("fila"),
      responsavelDestinoId: z.number().positive().optional().nullable(), auditorExternoNome: z.string().max(255).optional().nullable(), observacao: z.string().max(4000).optional().nullable(),
      registrarErro: z.object({ tipoErro: z.enum(["regra_gabarito", "item_faltante", "quantidade_divergente", "preco_divergente", "falha_prontuario", "dados_cadastrais", "autorizacao_senha", "outro"]), codigoItem: z.string().max(64).optional().nullable(), descricaoErro: z.string().min(2).max(4000), impactoFinanceiro: z.number().optional().default(0) }).optional().nullable(),
      contasEsperadas: z.array(z.object({ id: z.number().int().positive(), expectedVersion: z.string().min(1) })).optional(),
      confirmacaoAuditoriaExterna: z.boolean().optional(),
      dadosEnvioConvenio: z.object({ confirmacaoEnvioExterno: z.boolean().optional(), protocoloEnvio: z.string().max(120).optional().nullable(), metodoEnvio: z.enum(["manual", "rpa_portal", "webservice_tiss"]).optional() }).optional().nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db: any) => {
      if (input.responsavelDestinoId) await bloquearColaboradorEsteira(db, input.responsavelDestinoId);
      const contaIds = [...new Set(input.contaIds)];
      const contas: Array<typeof fabricaContas.$inferSelect> = await db.select().from(fabricaContas).where(inArray(fabricaContas.id, contaIds)).for("update");
      if (contas.length !== contaIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Uma ou mais contas não foram encontradas." });
      for (const hospitalId of new Set(contas.map((c: any) => Number(c.hospitalEstabelecimentoId)))) await exigirHospitalProprietario(usuario, hospitalId, "editar", db);
      await exigirSetoresLoteColaborador(db, usuario, contas);
      if (input.responsavelDestinoId) await exigirColaboradorNoEscopo(input.responsavelDestinoId, contas.map((conta) => conta.hospitalEstabelecimentoId), db, [input.setorDestino], true);

      const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;
      let respDestinoNome: string | null = null;
      if (input.responsavelDestinoId) {
        const [responsavel] = await db.select({ name: users.name }).from(users).where(eq(users.id, input.responsavelDestinoId)).limit(1);
        if (!responsavel) throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
        respDestinoNome = responsavel.name || `Usuário #${input.responsavelDestinoId}`;
      }

      const now = new Date(Math.floor(Date.now() / 1000) * 1000); const nowStr = toMysqlDateTime(now);
      const ctxCicloTransicao = await carregarContextoCicloConvenios(
        db,
        contas.map((c) => Number(c.hospitalEstabelecimentoId))
      );
      const documentos = new Map<number, Awaited<ReturnType<typeof revisaoDocumentalExterna>>>();
      const ambulatoriais = contas.filter((c: any) => ehTipoAmbulatorialPS(c.tipoAtendimento));
      const esperadas = new Map((input.contasEsperadas || []).map(c => [c.id, c.expectedVersion]));
      if ((ambulatoriais.length || input.contasEsperadas) && (esperadas.size !== input.contasEsperadas?.length || esperadas.size !== contaIds.length || [...esperadas.keys()].some(id => !contaIds.includes(id)))) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Informe exatamente uma versão esperada por conta selecionada, sem IDs faltantes ou extras." });
      }
      for (const conta of contas) {
        const amb = ehTipoAmbulatorialPS(conta.tipoAtendimento);
        const doc = await revisaoDocumentalExterna(db, conta);
        documentos.set(Number(conta.id), doc);
        if ((amb || input.contasEsperadas) && esperadas.get(Number(conta.id)) !== versaoContaExterna(conta, doc)) throw new TRPCError({ code: "CONFLICT", message: "A conta ou revisão XML mudou desde a seleção. Atualize a esteira." });
        if (!amb) continue; // A regra nova não impõe snapshots ambulatoriais aos hospitais.
        if (["limpeza_prontuario", "enviado_convenio", "recursos", "finalizado"].includes(input.setorDestino)) {
          await exigirAprovacaoExternaParaSaida(db, usuario.id, conta, doc);
          if (input.setorDestino === "enviado_convenio") {
            exigirEstadoAmbulatorial(conta, "liberar");
            if (!doc.integra) throw new TRPCError({ code: "BAD_REQUEST", message: "Snapshot XML íntegro obrigatório antes do envio ambulatorial." });
            exigirConfirmacaoEnvioManual(input.dadosEnvioConvenio?.confirmacaoEnvioExterno, input.dadosEnvioConvenio?.metodoEnvio, input.dadosEnvioConvenio?.protocoloEnvio);
          } else if (["recursos", "finalizado"].includes(input.setorDestino) && !["enviado_convenio", "recursos", "finalizado"].includes(conta.setorAtual)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Registre o envio externo antes de recursos ou finalização." });
          }
        }
        if (input.confirmacaoAuditoriaExterna) {
          await ansConvenioAutorizado(db, usuario.id, conta);
          await exigirSetorColaborador(db, usuario, ["auditoria_externa"], [conta.hospitalEstabelecimentoId]);
          if (input.setorDestino !== "auditoria_externa" || input.statusDestino !== "concluido" || input.responsavelDestinoId || input.registrarErro
            || conta.setorAtual !== "auditoria_externa" || conta.statusSetor !== "em_andamento" || Number(conta.responsavelAtualId) !== usuario.id
            || !nomeAuditorIndividual(input.auditorExternoNome) || !doc.integra
            || !["conforme", "revisado"].includes(conta.statusAuditoriaRegras ?? "") || Number(conta.totalDivergenciasRegras) !== 0) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "A aprovação externa exige auditor individual, decisão explícita e revisão conforme atribuída ao operador autorizado em Auditoria Externa/em andamento." });
          }
        }
      }
      if (input.confirmacaoAuditoriaExterna && ambulatoriais.length !== contas.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Aprovação externa ambulatorial não pode incluir contas hospitalares." });
      const destinos = new Map<number, typeof contas>();
      for (const conta of contas) {
        const devolucao = input.setorDestino === "faturamento" && ["auditoria_interna", "auditoria_externa", "limpeza_prontuario"].includes(conta.setorAtual);
        const id = input.responsavelDestinoId || (devolucao ? conta.faturistaId : null);
        if (id) destinos.set(id, [...(destinos.get(id) || []), conta]);
      }
      for (const [id, lote] of [...destinos].sort(([a], [b]) => a - b)) {
        await bloquearColaboradorEsteira(db, id);
        await exigirColaboradorNoEscopo(id, lote.map(c => c.hospitalEstabelecimentoId), db, [input.setorDestino], true);
      }
      // Todo o lote foi autorizado e validado antes da primeira escrita.
      for (const conta of contas) {
        const entradaAnterior = conta.entradaSetorAtualEm ? new Date(conta.entradaSetorAtualEm) : now;
        const duracaoSegundos = Math.max(0, Math.floor((now.getTime() - entradaAnterior.getTime()) / 1000));
        const isDevolucaoErro = input.setorDestino === "faturamento" && ["auditoria_interna", "auditoria_externa", "limpeza_prontuario"].includes(conta.setorAtual);
        const updates: Record<string, any> = {
          setorAtual: input.setorDestino,
          statusSetor: isDevolucaoErro ? "devolvido_erro" : input.responsavelDestinoId ? "em_andamento" : input.statusDestino,
          entradaSetorAtualEm: now,
          responsavelAtualId: input.responsavelDestinoId || (isDevolucaoErro ? conta.faturistaId : null),
          responsavelAtualNome: respDestinoNome || (isDevolucaoErro ? conta.faturistaNome : null),
        };
        if (input.setorDestino === "faturamento" && input.responsavelDestinoId) { updates.faturistaId = input.responsavelDestinoId; updates.faturistaNome = respDestinoNome; }
        if (input.auditorExternoNome && (!ehTipoAmbulatorialPS(conta.tipoAtendimento) || input.confirmacaoAuditoriaExterna)) updates.auditorExternoNome = input.auditorExternoNome.trim();
        if (ehTipoAmbulatorialPS(conta.tipoAtendimento) && (isDevolucaoErro || input.registrarErro || (input.setorDestino === "auditoria_externa" && !input.confirmacaoAuditoriaExterna))) updates.auditorExternoNome = null;
        if (conta.setorAtual === "auditoria_interna") { updates.auditorInternoId = usuario.id; updates.auditorInternoNome = usuarioNome; }
        if (conta.setorAtual === "limpeza_prontuario") { updates.limpezaPorId = usuario.id; updates.limpezaPorNome = usuarioNome; }
        if (isDevolucaoErro) { updates.qtdRetrabalhos = (conta.qtdRetrabalhos || 0) + 1; updates.ultimoMotivoRetorno = input.registrarErro?.descricaoErro || input.observacao || "Devolvido pela auditoria para correção"; }
        if (input.setorDestino === "enviado_convenio") {
          updates.protocoloEnvioConvenio = ehTipoAmbulatorialPS(conta.tipoAtendimento)
            ? exigirConfirmacaoEnvioManual(input.dadosEnvioConvenio?.confirmacaoEnvioExterno, input.dadosEnvioConvenio?.metodoEnvio, input.dadosEnvioConvenio?.protocoloEnvio)
            : input.dadosEnvioConvenio?.protocoloEnvio?.trim() || `PROT-SAF-${conta.hospitalEstabelecimentoId}-${Date.now().toString().slice(-6)}`;
          updates.metodoEnvioConvenio = input.dadosEnvioConvenio?.metodoEnvio || "manual"; updates.dataEnvioConvenio = nowStr; updates.statusSetor = "concluido";
          Object.assign(
            updates,
            avaliarCicloDaContaComContexto(
              {
                convenioId: conta.convenioId,
                dataEntrada: conta.dataEntrada,
                dataAlta: conta.dataAlta,
                dataRecebimentoSafatle: conta.dataRecebimentoSafatle,
                dataEnvioConvenio: nowStr,
                setorAtual: input.setorDestino,
              },
              ctxCicloTransicao,
              now
            ).camposPersistencia
          );
        }
        if (conta.setorAtual === "faturamento" && input.setorDestino === "auditoria_interna") {
          await db.update(fabricaErrosConta).set({ corrigido: "sim", dataCorrecao: nowStr }).where(and(eq(fabricaErrosConta.fabricaContaId, conta.id), eq(fabricaErrosConta.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId), eq(fabricaErrosConta.corrigido, "nao")));
        }
        await atualizarTransicaoCondicional(db, conta, updates);
        const valorMov = valorRegraAuditoria(conta) ?? "0.00";
        const historicoResultado = await db.insert(fabricaHistoricoFluxo).values({ fabricaContaId: conta.id, hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
          setorOrigem: conta.setorAtual, setorDestino: input.setorDestino, acao: input.confirmacaoAuditoriaExterna ? ACAO_APROVACAO_EXTERNA : isDevolucaoErro ? "devolvido_erro" : input.setorDestino === "enviado_convenio" ? "enviado_convenio" : "encaminhado",
          usuarioId: usuario.id, usuarioNome, dataEntradaSetor: toMysqlDateTime(entradaAnterior), dataSaidaSetor: nowStr, duracaoSegundos, valorMovimentado: valorMov,
          observacao: input.confirmacaoAuditoriaExterna ? evidenciaAprovacaoExterna(conta, documentos.get(Number(conta.id))!, usuario.id, usuarioNome, input.auditorExternoNome!) : input.registrarErro?.descricaoErro || input.observacao || `Movido de ${conta.setorAtual} para ${input.setorDestino}` });
        const historicoHeader = Array.isArray(historicoResultado) ? historicoResultado[0] : historicoResultado;
        if (Number(historicoHeader?.affectedRows) !== 1 || !Number.isSafeInteger(Number(historicoHeader?.insertId)) || Number(historicoHeader?.insertId) <= 0) throw new TRPCError({ code: "CONFLICT", message: "O histórico da transição não foi confirmado; operação desfeita." });
        if (isDevolucaoErro) {
          const setorErro = conta.setorAtual === "auditoria_externa" ? "auditoria_externa" : conta.setorAtual === "limpeza_prontuario" ? "limpeza_prontuario" : "auditoria_interna";
          await db.insert(fabricaErrosConta).values({ fabricaContaId: conta.id, hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId, convenioId: conta.convenioId,
            faturistaId: conta.faturistaId, faturistaNome: conta.faturistaNome || "Não atribuído", auditorId: usuario.id, auditorNome: usuarioNome,
            setorOrigemErro: setorErro, tipoErro: input.registrarErro?.tipoErro || "regra_gabarito", codigoItem: input.registrarErro?.codigoItem || null,
            descricaoErro: input.registrarErro?.descricaoErro || input.observacao || "Divergência apontada na auditoria", impactoFinanceiro: String(input.registrarErro?.impactoFinanceiro || 0), corrigido: "nao" });
        }
      }
      return { sucesso: true, mensagem: `${contas.length} conta(s) movimentada(s) com sucesso.` };
      });
    }),

  // ============================================================
  // 8. IMPORTAR XML DIRETO NA CONTA DA FÁBRICA
  //    - Salva automaticamente no estabelecimentoId do HOSPITAL
  //    - Popula faturamento_tiss + contas_convenio_itens + contas_convenio_resumo
  //    - Executa Motor de Regras (compararContaComPadroes)
  //    - Encaminha para Auditoria Interna (se estiver no Faturamento)
  // ============================================================
  importarXmlNaConta: fabricaProcedure
    .input(
      z.object({
        fabricaContaId: z.number(),
        nomeArquivo: z.string().optional().default(""),
        conteudoBase64: z.string().optional().default(""),
        nomeArquivoHonorarios: z.string().optional().nullable(),
        conteudoHonorariosBase64: z.string().optional().nullable(),
        etapaXml: z.enum(["faturamento", "limpeza_final"]).default("faturamento"),
        avancarSetorAutomatico: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const conexao = await obterDbFabrica();
      return conexao.transaction(async (db: any) => {
      const [conta] = await db
        .select()
        .from(fabricaContas)
        .where(eq(fabricaContas.id, input.fabricaContaId))
        .limit(1).for("update");
      if (!conta) throw new TRPCError({ code: "NOT_FOUND", message: "Conta não encontrada." });
      await exigirHospitalProprietario(usuario, conta.hospitalEstabelecimentoId, "editar");
      await exigirSetorColaborador(db, usuario, ["faturamento", "limpeza_prontuario", "auditoria_interna", "recursos"], [conta.hospitalEstabelecimentoId]);
      const setoresContaRequeridos: SetorOperacionalFabrica[] =
        conta.setorAtual === "enviado_convenio" || conta.setorAtual === "recursos" || conta.setorAtual === "limpeza_prontuario"
          ? ["limpeza_prontuario", "recursos"]
          : conta.setorAtual === "recepcao"
            ? ["recepcao"]
            : [conta.setorAtual as SetorOperacionalFabrica];
      const setorConta = setoresContaRequeridos[0];
      await exigirSetorColaborador(db, usuario, setoresContaRequeridos, [conta.hospitalEstabelecimentoId]);

      const hospitalEstabId = conta.hospitalEstabelecimentoId;
      let nomeArqConta = input.nomeArquivo?.trim() || "";
      let base64Conta = input.conteudoBase64?.trim() || "";
      let nomeArqHon = input.nomeArquivoHonorarios?.trim() || "";
      let base64Hon = input.conteudoHonorariosBase64?.trim() || "";

      if (!base64Conta && !base64Hon) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Selecione o XML da Conta Hospitalar e/ou o XML dos Honorários Médicos.",
        });
      }

      const indexarEObterContextoHonorarios = async (params: {
        xmlHonBuffer: Buffer;
        nomeArquivoHon: string;
        convenioIdEscopo: number;
        arquivoHospitalIdEscopo: number;
        numeroContaEscopo: string;
        numeroLoteEscopo: string;
        competenciaEscopo: string;
        carteiraRef?: string | null;
      }) => {
        const arquivoMedicoId = await criarArquivoXmlFabricaProtegido(db, {
          xml: params.xmlHonBuffer,
          nome: params.nomeArquivoHon || "honorarios.xml",
          fabricaContaId: conta.id,
          estabelecimentoId: hospitalEstabId,
          convenioId: params.convenioIdEscopo,
          usuarioId: usuario.id,
          dataReferencia: parseDataCivilFabrica(conta.dataAlta || conta.dataEntrada),
        });
        const scopeObj = {
          estabelecimentoId: hospitalEstabId,
          convenioId: params.convenioIdEscopo,
          numeroConta: params.numeroContaEscopo,
          arquivoHospitalId: params.arquivoHospitalIdEscopo,
          numeroLote: params.numeroLoteEscopo,
          competencia: params.competenciaEscopo,
        };
        const servicoContexto = criarServicoContaContextoMedicoParaUsuario(usuario.id, { getDb: async () => db });
        const contexto = await indexarHonorariosFabricaCanonicos(servicoContexto, {
          arquivoMedicoId, xml: params.xmlHonBuffer, scope: scopeObj,
        });
        const total = contexto.fontes.filter(fonte => fonte.arquivoId === arquivoMedicoId)
          .reduce((soma, fonte) => soma + fonte.registros, 0);
        await confirmarArquivoXmlFabrica(db, arquivoMedicoId, hospitalEstabId, params.convenioIdEscopo, total);
        return contexto;
      };

      // CASO ESPECIAL: Anexar apenas o XML de Honorários Médicos em uma conta que já tem o XML da Conta Hospitalar importado
      const arquivoHospitalExistenteId = Number(conta.arquivoXmlFinalId || conta.arquivoXmlFaturamentoId || 0);
      if (!base64Conta && base64Hon) {
        if (!arquivoHospitalExistenteId || !conta.numeroGuia || !conta.convenioId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Esta conta ainda não possui o XML da Conta Hospitalar importado. Selecione também o XML da Conta Hospitalar.",
          });
        }
        const xmlHonBuffer = decodificarXmlFabricaBase64(base64Hon);
        const [snapshotAtual] = await db.select({
          numeroConta: contasConvenioResumo.numeroConta,
          numeroLote: contasConvenioResumo.numeroLote,
          competencia: contasConvenioResumo.competencia,
          convenioId: contasConvenioResumo.convenioId,
        }).from(contasConvenioResumo).where(and(
          eq(contasConvenioResumo.id, conta.contaConvenioResumoId || 0),
          eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId),
          eq(contasConvenioResumo.arquivoHospitalId, arquivoHospitalExistenteId),
          eq(contasConvenioResumo.origem, "XML"),
        )).limit(1);
        if (!snapshotAtual || snapshotAtual.numeroConta !== conta.numeroGuia || snapshotAtual.convenioId !== conta.convenioId) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A versão hospitalar selecionada não possui snapshot confirmado para esta conta." });
        }
        const competenciaExistente = snapshotAtual.competencia || "";
        const loteExistente = snapshotAtual.numeroLote || "";

        const contextoMedicoCarregado = await indexarEObterContextoHonorarios({
          xmlHonBuffer,
          nomeArquivoHon: nomeArqHon || "honorarios.xml",
          convenioIdEscopo: Number(conta.convenioId),
          arquivoHospitalIdEscopo: arquivoHospitalExistenteId,
          numeroContaEscopo: conta.numeroGuia,
          numeroLoteEscopo: loteExistente,
          competenciaEscopo: competenciaExistente,
        });

        const resultadoComparacao = await compararContaComPadroes(
          conta.numeroGuia,
          hospitalEstabId,
          {
            escopoContextoMedico: {
              estabelecimentoId: hospitalEstabId,
              numeroConta: conta.numeroGuia,
              arquivoHospitalId: arquivoHospitalExistenteId,
              convenioId: Number(conta.convenioId),
              numeroLote: loteExistente,
              competencia: competenciaExistente,
            },
            contextoMedico: contextoMedicoCarregado,
            banco: db,
          }
        );

        const totalDivergencias = resultadoComparacao.totalDivergencias || 0;
        const scoreRisco = resultadoComparacao.scoreRisco?.score || 0;
        const statusAuditoriaRegras: "pendente" | "conforme" | "divergente" | "revisado" =
          resultadoComparacao.statusGeral === "divergente"
            ? "divergente"
            : resultadoComparacao.statusGeral === "conforme"
              ? "conforme"
              : "pendente";

        // Atualizar divergências em contasConvenioResumo e contasConvenioItens
        if (conta.contaConvenioResumoId) {
          await db
            .update(contasConvenioResumo)
            .set({
              statusAnalise: statusAuditoriaRegras,
              totalDivergencias,
              totalAlertas: resultadoComparacao.totalAlertas || 0,
              scoreRisco,
              detalhesRisco: resultadoComparacao.scoreRisco,
              divergenciasGerais:
                resultadoComparacao.divergencias.length > 0 ? resultadoComparacao.divergencias : null,
            })
            .where(
              and(
                eq(contasConvenioResumo.id, Number(conta.contaConvenioResumoId)),
                eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId)
              )
            );
        }

        await persistirStatusItensAuditoriaFabrica(
          db,
          hospitalEstabId,
          conta.numeroGuia,
          arquivoHospitalExistenteId,
          resultadoComparacao,
          { convenioId: Number(conta.convenioId), numeroLote: loteExistente, competencia: competenciaExistente }
        );

        await db
          .update(fabricaContas)
          .set({
            ...(ehTipoAmbulatorialPS(conta.tipoAtendimento) ? { auditorExternoNome: null } : {}),
            statusAuditoriaRegras,
            totalDivergenciasRegras: totalDivergencias,
            scoreRiscoAuditoria: scoreRisco,
          })
          .where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId)));

        return {
          sucesso: true,
          arquivoId: arquivoHospitalExistenteId,
          numeroGuia: conta.numeroGuia,
          totalItens: Number(conta.totalItensXml) || 0,
          valorTotal: Number(conta.valorFaturadoFinal || conta.valorFaturadoInicial) || 0,
          statusAuditoriaRegras,
          totalDivergencias,
          scoreRisco,
          novoSetor: conta.setorAtual,
          destinoContaConvenio: {
            estabelecimentoId: hospitalEstabId, arquivoId: arquivoHospitalExistenteId,
            numeroConta: conta.numeroGuia, numeroLote: loteExistente,
            competencia: competenciaExistente, fabricaContaId: conta.id,
          },
          mensagem: `XML de Honorários Médicos vinculado com sucesso! Motor de Regras executado com Gabarito: ${totalDivergencias} divergência(s) encontrada(s).`,
        };
      }

      let xmlBuffer = decodificarXmlFabricaBase64(base64Conta);
      let parseResult = await parseXML(xmlBuffer);

      // Se o usuário enviou 2 arquivos e inverteu a ordem (colocou Honorários no campo 1 e Conta Hospitalar no campo 2), invertemos automaticamente
      if (base64Hon) {
        const xmlHonTestBuffer = decodificarXmlFabricaBase64(base64Hon);
        const parsedHonSlot1 = parseContaHonorarios(xmlBuffer);
        const parsedHonSlot2 = parseContaHonorarios(xmlHonTestBuffer);
        const parseResultSlot2 = await parseXML(xmlHonTestBuffer);
        const slot1PareceHonorario =
          parsedHonSlot1.recognized &&
          (!parseResult.success || parseResult.procedimentos.every((p) => p.tipoDespesa === "procedimento"));
        const slot2PareceContaHospitalar =
          parseResultSlot2.success &&
          parseResultSlot2.procedimentos.some((p) => p.tipoDespesa !== "procedimento") &&
          !parsedHonSlot2.recognized;

        if (slot1PareceHonorario && slot2PareceContaHospitalar) {
          const tmpBuf = xmlBuffer;
          xmlBuffer = xmlHonTestBuffer;
          parseResult = parseResultSlot2;
          base64Hon = tmpBuf.toString("base64");
          const tmpNome = nomeArqConta;
          nomeArqConta = nomeArqHon || "conta.xml";
          nomeArqHon = tmpNome || "honorarios.xml";
        }
      }

      if (!parseResult.success || parseResult.procedimentos.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Não foi possível extrair procedimentos deste XML TISS. Verifique se é um XML de guias válido.",
        });
      }

      // Filtrar procedimentos da guia se o XML for um lote com múltiplas guias e a conta já tiver guia/paciente
      let procsConta = parseResult.procedimentos;
      const guiasNoXml = Array.from(
        new Set(procsConta.map((p) => p.guiaNumero).filter(Boolean))
      );

      if (guiasNoXml.length > 1) {
        const refsNumericas = [
          conta.numeroGuia,
          conta.numeroContaHospital,
          conta.numeroAtendimento,
          conta.senhaAutorizacao,
        ]
          .map((v) => String(v || "").trim())
          .filter(Boolean);

        // 1. Tentar correspondência exata por número de guia / conta / atendimento / senha
        let matchGuia = procsConta.filter((p) => {
          const candidatosProc = [p.guiaNumero, p.numeroGuiaOperadora, p.senha]
            .map((v) => String(v || "").trim())
            .filter(Boolean);
          return refsNumericas.some((ref) =>
            candidatosProc.some(
              (cand) =>
                cand === ref ||
                (ref.replace(/\D/g, "").length >= 4 &&
                  cand.replace(/\D/g, "") === ref.replace(/\D/g, ""))
            )
          );
        });

        // 2. Se não encontrou por número, tentar por nome do paciente completo/parcial normalizado
        if (matchGuia.length === 0 && conta.nomePaciente) {
          const nomeContaNorm = normalizarTextoMatch(conta.nomePaciente);
          const partesConta = nomeContaNorm.split(" ").filter((t) => t.length >= 3);
          matchGuia = procsConta.filter((p) => {
            if (!p.pacienteNome) return false;
            const nomeProcNorm = normalizarTextoMatch(p.pacienteNome);
            if (nomeProcNorm === nomeContaNorm) return true;
            if (partesConta.length >= 2) {
              return (
                nomeProcNorm.includes(partesConta[0]) &&
                nomeProcNorm.includes(partesConta[partesConta.length - 1])
              );
            }
            return partesConta.length > 0 && nomeProcNorm.includes(partesConta[0]);
          });
        }

        const guiasCorrespondentes = new Set(matchGuia.map((procedimento) => procedimento.guiaNumero).filter(Boolean));
        if (!matchGuia.length || guiasCorrespondentes.size !== 1) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O XML possui correspondência ambígua para esta conta." });
        }
        procsConta = matchGuia;
      }

      const primeiroProc = procsConta[0];
      const numeroGuiaExtraido =
        primeiroProc.guiaNumero ||
        conta.numeroGuia ||
        conta.numeroContaHospital ||
        conta.numeroAtendimento ||
        `CONTA-${conta.id}`;
      const numeroLoteExtraido = primeiroProc.numeroLote || conta.numeroLote || `LOTE-FAB-${conta.id}`;
      const senhaExtraida = primeiroProc.senha || conta.senhaAutorizacao || null;
      const carteiraExtraida = primeiroProc.pacienteCarteirinha || null;

      // Resolver convênio garantindo que pertença ao estabelecimento do hospital
      const convenioResolvido = await resolverConvenioDoHospital(
        db,
        usuario.id,
        hospitalEstabId,
        conta.convenioId,
        conta.convenioNome,
        primeiroProc.registroANS
      );
      const convenioIdFinal = convenioResolvido.id;
      const convenioNomeFinal = convenioResolvido.nome || conta.convenioNome || "CONVÊNIO";

      // Resolver código do prestador executante para compatibilidade com relatórios de Prestador Próprio / Faturado x Recebido
      let codigoPrestadorPadrao: string | null =
        primeiroProc.codigoPrestadorExecutante ||
        primeiroProc.codigoPrestadorOperadora ||
        null;

      if (!codigoPrestadorPadrao) {
        try {
          const [cepRows]: any = await db.execute(
            sql.raw(`
              SELECT codigoPrestador
              FROM convenioEstabelecimentoPrestador
              WHERE estabelecimentoId = ${Number(hospitalEstabId)}
                AND convenioId = ${Number(convenioIdFinal)}
                AND tipoPrestador = 'proprio'
                AND ativo = 'sim'
              LIMIT 1
            `)
          );
          if (Array.isArray(cepRows) && cepRows.length > 0 && cepRows[0]?.codigoPrestador) {
            codigoPrestadorPadrao = String(cepRows[0].codigoPrestador).trim();
          }
        } catch {
          // Ignora se tabela não estiver disponível em mock de teste
        }
      }
      if (!codigoPrestadorPadrao && Number(hospitalEstabId) === 3) {
        codigoPrestadorPadrao = "05562645000131";
      }

      const dataReferenciaConta = parseDataCivilFabrica(conta.dataAlta || conta.dataEntrada);
      const setorContaPadronizado = mapTipoAtendimentoParaSetor(conta.tipoAtendimento);
      const nomePacienteFinal = conta.nomePaciente || primeiroProc.pacienteNome || "Paciente";

      // Original completo no cofre antes de materializar o recorte selecionado.
      const arquivoId = await criarArquivoXmlFabricaProtegido(db, {
        xml: xmlBuffer,
        nome: nomeArqConta || "conta.xml",
        fabricaContaId: conta.id,
        estabelecimentoId: hospitalEstabId,
        convenioId: convenioIdFinal,
        usuarioId: usuario.id,
        dataReferencia: parseDataCivilFabrica(conta.dataAlta || conta.dataEntrada),
      });

      // 2. Inserir itens em `faturamento_tiss` vinculado ao HOSPITAL
      let valorTotalXml = 0;
      const competenciaStr = (conta.dataAlta || conta.dataEntrada || new Date().toISOString())
        .slice(0, 7)
        .replace("-", "/");

      const tissValues = procsConta.map((p, idx) => {
        const qtd = Number(p.quantidade) || 1;
        const vu = Number(p.valorUnitario) || 0;
        const vt = Number(p.valorTotal) || qtd * vu;
        valorTotalXml += vt;

        const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
        const codPrestador =
          p.codigoPrestadorExecutante ||
          p.codigoPrestadorOperadora ||
          codigoPrestadorPadrao;

        return {
          arquivoId,
          convenioId: convenioIdFinal,
          estabelecimentoId: hospitalEstabId,
          numeroLote: numeroLoteExtraido,
          sequencialTransacao: p.sequencialTransacao ? String(p.sequencialTransacao) : null,
          registroAns: p.registroANS || null,
          numeroGuiaPrestador: numeroGuiaExtraido,
          numeroGuiaOperadora: p.numeroGuiaOperadora || null,
          senha: p.senha || senhaExtraida,
          carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
          sequencialItem: sequencialItemTissPorArquivo(idx),
          dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
          tipoItem: tipoItemPadronizado,
          codigoDespesa: p.codigoDespesa || null,
          codigoTabela: p.codigoDespesa || "22",
          codigoItem: p.codigo || "00000000",
          descricaoItem: p.descricao || "Item XML",
          quantidade: String(qtd),
          valorUnitario: String(vu.toFixed(2)),
          valorFaturado: String(vt.toFixed(2)),
          nomeProf: p.nomeMedico || null,
          conselhoProf: p.crmMedico || null,
          numeroConselhoProf: p.crmMedico || null,
          competencia: competenciaStr,
          dataReferencia: dataReferenciaConta,
          codigoPrestadorExecutante: codPrestador,
        };
      });

      if (tissValues.length > 0) {
        await db.insert(faturamentoTiss).values(tissValues as any);
        await persistirXmlItensAuditoriaTissEmTransacao(db, {
          arquivoId,
          estabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          itens: procsConta.map((p, idx) => ({
            sequencialItem: sequencialItemTissPorArquivo(idx),
            estabelecimentoId: hospitalEstabId,
            convenioId: convenioIdFinal,
            codigoTabela: p.codigoTabela || p.codigoDespesa || "22",
            proc: p,
          })),
        });
      }

      // 3. Popular `contas_convenio_itens` e `contas_convenio_resumo` no estabelecimento do HOSPITAL
      //    para que apareça imediatamente na tela de Conta Convênio e nos Relatórios do Estabelecimento!
      // Cada upload materializa uma versão própria; não apagar versões anteriores.

      const ccItensValues = procsConta.map((p) => {
        const qtd = Number(p.quantidade) || 1;
        const vu = Number(p.valorUnitario) || 0;
        const vt = Number(p.valorTotal) || qtd * vu;
        const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
        const codPrestador =
          p.codigoPrestadorExecutante ||
          p.codigoPrestadorOperadora ||
          codigoPrestadorPadrao;

        return {
          origem: "XML" as const,
          numeroConta: numeroGuiaExtraido,
          numeroGuia: numeroGuiaExtraido,
          numeroGuiaOperadora: p.numeroGuiaOperadora || null,
          numeroLote: numeroLoteExtraido,
          senha: p.senha || senhaExtraida,
          convenio: convenioNomeFinal,
          convenioId: convenioIdFinal || null,
          estabelecimentoId: hospitalEstabId,
          pacienteNome: nomePacienteFinal,
          carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
          dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
          dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
          dataReferencia: dataReferenciaConta,
          competencia: competenciaStr,
          tipoItem: tipoItemPadronizado,
          codigoItem: p.codigo || "00000000",
          codigoItemTuss: p.codigo || "00000000",
          codigoTabela: p.codigoDespesa || "22",
          descricaoItem: p.descricao || "Item XML",
          quantidade: String(qtd),
          valorUnitario: String(vu.toFixed(2)),
          valorTotal: String(vt.toFixed(2)),
          dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
          profissionalExecutante: p.nomeMedico || null,
          codigoPrestadorExecutante: codPrestador,
          setor: setorContaPadronizado,
          arquivoId,
          statusAnalise: "pendente" as const,
        };
      });

      if (ccItensValues.length > 0) {
        await db.insert(contasConvenioItens).values(ccItensValues as any);
      }

      const [resumoInsert] = await db.insert(contasConvenioResumo).values({
        numeroConta: numeroGuiaExtraido,
        numeroLote: numeroLoteExtraido,
        estabelecimentoId: hospitalEstabId,
        origem: "XML",
        arquivoHospitalId: arquivoId,
        convenio: convenioNomeFinal,
        convenioId: convenioIdFinal || null,
        pacienteNome: nomePacienteFinal,
        carteiraBeneficiario: carteiraExtraida,
        dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
        dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
        competencia: competenciaStr,
        totalItens: ccItensValues.length,
        valorTotal: String(valorTotalXml.toFixed(2)),
        statusAnalise: "pendente",
        buscadoPor: ctx.user.id,
      });

      const contaConvenioResumoId = Number((resumoInsert as any).insertId);

      // A projeção de relatórios usa apenas este arquivo e a mesma transação, sem limpeza global.
      try {
        await popularDeXmlTissArquivoRestrito({
          estabelecimentoId: hospitalEstabId, convenioId: convenioIdFinal, arquivoId,
          numeroGuia: numeroGuiaExtraido, numeroLote: numeroLoteExtraido, competencia: competenciaStr,
          pacienteNome: nomePacienteFinal, setor: setorContaPadronizado,
        }, db);
      } catch {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Não foi possível atualizar os relatórios deste XML. Nenhuma importação foi confirmada." });
      }

      // 3.5 Se o XML de Honorários Médicos foi enviado junto, indexar no Contexto Médico da conta!
      let contextoMedicoCarregado: any = undefined;
      let honorariosIndexados = false;
      if (base64Hon) {
        const xmlHonBuffer = decodificarXmlFabricaBase64(base64Hon);
        contextoMedicoCarregado = await indexarEObterContextoHonorarios({
          xmlHonBuffer,
          nomeArquivoHon: nomeArqHon || "honorarios.xml",
          convenioIdEscopo: convenioIdFinal,
          arquivoHospitalIdEscopo: arquivoId,
          numeroContaEscopo: numeroGuiaExtraido,
          numeroLoteEscopo: numeroLoteExtraido,
          competenciaEscopo: competenciaStr,
        });
        honorariosIndexados = true;
      }

      // 4. Executar o Motor de Regras e Padrões (Gabaritos do Hospital + Safatle + Honorários Médicos) automaticamente!
      let statusAuditoriaRegras: "pendente" | "conforme" | "divergente" | "revisado" = "pendente";
      let totalDivergencias = 0;
      let scoreRisco = 0;

      try {
        const resultadoComparacao = await compararContaComPadroes(
          numeroGuiaExtraido,
          hospitalEstabId,
          { escopoContextoMedico: {
            estabelecimentoId: hospitalEstabId, numeroConta: numeroGuiaExtraido,
            arquivoHospitalId: arquivoId, convenioId: convenioIdFinal,
            numeroLote: numeroLoteExtraido, competencia: competenciaStr,
          }, contextoMedico: contextoMedicoCarregado, banco: db },
        );
        totalDivergencias = resultadoComparacao.totalDivergencias || 0;
        scoreRisco = resultadoComparacao.scoreRisco?.score || 0;
        statusAuditoriaRegras =
          resultadoComparacao.statusGeral === "divergente" ? "divergente"
            : resultadoComparacao.statusGeral === "conforme" ? "conforme" : "pendente";

        // Atualizar statusAnalise em contasConvenioResumo e contasConvenioItens
        await db
          .update(contasConvenioResumo)
          .set({
            statusAnalise: statusAuditoriaRegras,
            totalDivergencias,
            totalAlertas: resultadoComparacao.totalAlertas || 0,
            scoreRisco,
            detalhesRisco: resultadoComparacao.scoreRisco,
            divergenciasGerais:
              resultadoComparacao.divergencias.length > 0
                ? resultadoComparacao.divergencias
                : null,
          })
          .where(and(eq(contasConvenioResumo.id, contaConvenioResumoId), eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId)));

        await persistirStatusItensAuditoriaFabrica(
          db,
          hospitalEstabId,
          numeroGuiaExtraido,
          arquivoId,
          resultadoComparacao,
          { convenioId: convenioIdFinal, numeroLote: numeroLoteExtraido, competencia: competenciaStr }
        );
      } catch (err) {
        logger.warn({
          message: "Aviso na comparação automática de padrões ao importar XML na Fábrica",
          error: "comparacao_indisponivel",
        });
      }

      await confirmarArquivoXmlFabrica(db, arquivoId, hospitalEstabId, convenioIdFinal, procsConta.length);

      // 5. Atualizar a conta na Fábrica e avançar para Auditoria Interna (se aplicável)
      const now = new Date();
      const nowStr = toMysqlDateTime(now);
      const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${ctx.user.id}`;
      const entradaAnterior = conta.entradaSetorAtualEm
        ? new Date(conta.entradaSetorAtualEm)
        : new Date();
      const duracaoSegundos = Math.max(
        0,
        Math.floor((now.getTime() - entradaAnterior.getTime()) / 1000)
      );

      const valorRegraNovoXml = ehTipoAmbulatorialPS(conta.tipoAtendimento)
        ? procsConta.reduce((total, p) => total.plus((p.valorTotal == null ? decimalAmbulatorial(Number(p.quantidade) || 1).mul(decimalAmbulatorial(Number(p.valorUnitario) || 0)) : decimalAmbulatorial(p.valorTotal)).toDecimalPlaces(2)), new Decimal(0))
        : null;
      const ansNovoXml = valorRegraNovoXml ? await ansConvenioAutorizado(db, usuario.id, { convenioId: convenioIdFinal, hospitalEstabelecimentoId: hospitalEstabId }) : null;
      if (valorRegraNovoXml && !ansNovoXml && valorRegraNovoXml.gt("800")) throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme o ANS canônico antes de substituir uma guia acima de R$ 800,00." });
      const retidaNovoXml = !!valorRegraNovoXml && ansNovoXml === "417548" && valorRegraNovoXml.gt("800");
      const novoSetor = retidaNovoXml ? "auditoria_externa" :
        input.avancarSetorAutomatico && conta.setorAtual === "faturamento"
          ? "auditoria_interna"
          : conta.setorAtual;

      const updatesConta: Record<string, any> = {
        ...(ehTipoAmbulatorialPS(conta.tipoAtendimento) ? { auditorExternoNome: null, protocoloEnvioConvenio: null, metodoEnvioConvenio: null, dataEnvioConvenio: null } : {}),
        convenioId: convenioIdFinal,
        convenioNome: convenioNomeFinal,
        numeroGuia: numeroGuiaExtraido,
        numeroLote: numeroLoteExtraido,
        senhaAutorizacao: senhaExtraida,
        totalItensXml: procsConta.length,
        contaConvenioResumoId,
        statusAuditoriaRegras,
        totalDivergenciasRegras: totalDivergencias,
        scoreRiscoAuditoria: scoreRisco,
        setorAtual: novoSetor,
        statusSetor: novoSetor !== conta.setorAtual ? "fila" : conta.statusSetor,
        entradaSetorAtualEm: novoSetor !== conta.setorAtual ? now : conta.entradaSetorAtualEm,
      };

      const jaTinhaPrimeiroXml = Boolean(conta.arquivoXmlFaturamentoId);
      const valorInicialAnterior = Number(conta.valorFaturadoInicial) || 0;
      if (input.etapaXml === "limpeza_final" || conta.setorAtual === "limpeza_prontuario" || jaTinhaPrimeiroXml) {
        updatesConta.arquivoXmlFinalId = arquivoId;
        updatesConta.valorFaturadoFinal = String(valorTotalXml.toFixed(2));
        updatesConta.faturistaId = conta.faturistaId || ctx.user.id;
        updatesConta.faturistaNome = conta.faturistaNome || usuarioNome;
        if (conta.setorAtual === "faturamento" && novoSetor === "auditoria_interna") {
          await db
            .update(fabricaErrosConta)
            .set({ corrigido: "sim", dataCorrecao: nowStr })
            .where(
              and(
                eq(fabricaErrosConta.fabricaContaId, conta.id),
                eq(fabricaErrosConta.hospitalEstabelecimentoId, hospitalEstabId),
                eq(fabricaErrosConta.corrigido, "nao")
              )
            );
        }
        if (Number(conta.valorFaturadoInicial) === 0) {
          updatesConta.valorFaturadoInicial = String(valorTotalXml.toFixed(2));
        }
      } else {
        updatesConta.arquivoXmlFaturamentoId = arquivoId;
        updatesConta.valorFaturadoInicial = String(valorTotalXml.toFixed(2));
        updatesConta.valorFaturadoFinal = String(valorTotalXml.toFixed(2));
        updatesConta.faturistaId = conta.faturistaId || ctx.user.id;
        updatesConta.faturistaNome = conta.faturistaNome || usuarioNome;
      }

      if (valorRegraNovoXml) {
        updatesConta.valorFaturadoFinal = valorRegraNovoXml.toFixed(2);
        updatesConta.arquivoXmlFinalId = arquivoId;
        if (!jaTinhaPrimeiroXml) updatesConta.valorFaturadoInicial = valorRegraNovoXml.toFixed(2);
        if (retidaNovoXml) updatesConta.statusSetor = "fila";
      }
      await db
        .update(fabricaContas)
        .set(updatesConta)
        .where(and(eq(fabricaContas.id, conta.id), eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId)));

      await db.insert(fabricaHistoricoFluxo).values({
        fabricaContaId: conta.id,
        hospitalEstabelecimentoId: hospitalEstabId,
        setorOrigem: conta.setorAtual,
        setorDestino: novoSetor,
        acao: "xml_importado",
        usuarioId: ctx.user.id,
        usuarioNome,
        dataEntradaSetor: toMysqlDateTime(entradaAnterior),
        dataSaidaSetor: nowStr,
        duracaoSegundos,
        valorMovimentado: String(valorTotalXml.toFixed(2)),
        observacao: jaTinhaPrimeiroXml
          ? `XML Corrigido/Revisado "${nomeArqConta}"${honorariosIndexados ? ` + Honorários "${nomeArqHon}"` : ""} importado (1º XML #${conta.arquivoXmlFaturamentoId}: R$ ${valorInicialAnterior.toFixed(2)} → Corrigido #${arquivoId}: R$ ${valorTotalXml.toFixed(2)}, ${procsConta.length} itens). Roteado ao hospital #${hospitalEstabId}. Regras: ${statusAuditoriaRegras.toUpperCase()} (${totalDivergencias} divergências).`
          : `1º XML Inicial "${nomeArqConta}"${honorariosIndexados ? ` + Honorários "${nomeArqHon}"` : ""} importado (${procsConta.length} itens, R$ ${valorTotalXml.toFixed(2)}). Roteado ao hospital #${hospitalEstabId}. Regras: ${statusAuditoriaRegras.toUpperCase()} (${totalDivergencias} divergências).`,
      });

      return {
        sucesso: true,
        arquivoId,
        numeroGuia: numeroGuiaExtraido,
        totalItens: procsConta.length,
        valorTotal: valorTotalXml,
        statusAuditoriaRegras,
        totalDivergencias,
        scoreRisco,
        novoSetor,
        honorariosIndexados,
        destinoContaConvenio: {
          estabelecimentoId: hospitalEstabId, arquivoId,
          numeroConta: numeroGuiaExtraido, numeroLote: numeroLoteExtraido,
          competencia: competenciaStr, fabricaContaId: conta.id,
        },
        mensagem: `XML${honorariosIndexados ? " da Conta + Honorários Médicos" : ""} importado e enviado automaticamente ao estabelecimento do hospital! ${procsConta.length} itens (R$ ${valorTotalXml.toFixed(2)}) — Auditoria de Regras: ${totalDivergencias} divergência(s).`,
      };
      });
    }),

  // ============================================================
  // 9. VINCULAR AUTOMATICAMENTE CONTAS EM FILA COM XMLs DE LOTE JÁ IMPORTADOS
  // ============================================================
  vincularAutomaticoComContaConvenio: fabricaProcedure
    .input(z.object({ hospitalEstabelecimentoId: z.number().optional() }).optional())
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input?.hospitalEstabelecimentoId, "editar");
      const db = await obterDbFabrica();
      const whereSql = sql`fc.setor_atual IN ('recepcao', 'faturamento') AND fc.conta_convenio_resumo_id IS NULL
        AND ${filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIds)}`;
      const [contasPendentesRes] = await db.execute(sql`SELECT * FROM fabrica_contas fc WHERE ${whereSql}`);
      const pendentes = extrairLinhasSql(contasPendentesRes);
      if (!pendentes.length) return { sucesso: true, totalVinculadas: 0, mensagem: "Nenhuma correspondência inequívoca encontrada." };
      await autorizarLoteHospitalar(usuario, pendentes.map((conta: any) => ({ hospitalEstabelecimentoId: Number(conta.hospital_estabelecimento_id) })), "editar");
      await exigirSetoresLoteColaborador(db, usuario, pendentes.map((conta: any) => ({
        setorAtual: conta.setor_atual,
        hospitalEstabelecimentoId: Number(conta.hospital_estabelecimento_id),
      })));
      let totalVinculadas = 0;
      const nowStr = toMysqlDateTime(); const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;
      for (const conta of pendentes) {
        const hospId = Number(conta.hospital_estabelecimento_id);
        const guia = conta.numero_guia || conta.numero_conta_hospital || conta.numero_atendimento;
        const paciente = String(conta.nome_paciente || "").trim();
        if (!guia && !paciente) continue;
        let matchQuery = sql`estabelecimentoId = ${hospId}`;
        if (guia && paciente) matchQuery = sql`${matchQuery} AND (numeroConta = ${guia} OR pacienteNome LIKE ${`%${paciente}%`})`;
        else if (guia) matchQuery = sql`${matchQuery} AND numeroConta = ${guia}`;
        else matchQuery = sql`${matchQuery} AND pacienteNome LIKE ${`%${paciente}%`}`;
        const [resumoMatchRes] = await db.execute(sql`SELECT * FROM contas_convenio_resumo WHERE ${matchQuery} ORDER BY criadoEm DESC LIMIT 2`);
        const matches = extrairLinhasSql(resumoMatchRes);
        if (matches.length !== 1) continue;
        const resumo = matches[0];
        if (Number(resumo.estabelecimentoId) !== hospId) continue;
        if (resumo.convenioId) await exigirConvenioDoEstabelecimento(usuario.id, Number(resumo.convenioId), hospId, "editar", undefined, { permitirSomenteEsteira: true });
        await db.update(fabricaContas).set({ ...(ehTipoAmbulatorialPS(conta.tipo_atendimento) ? { auditorExternoNome: null } : {}), contaConvenioResumoId: Number(resumo.id), numeroGuia: resumo.numeroConta || conta.numero_guia,
          numeroLote: resumo.numeroLote || conta.numero_lote,
          arquivoXmlFaturamentoId: resumo.arquivoHospitalId ? Number(resumo.arquivoHospitalId) : conta.arquivo_xml_faturamento_id,
          convenioId: resumo.convenioId || conta.convenio_id, convenioNome: resumo.convenio || conta.convenio_nome,
          valorFaturadoInicial: String(resumo.valorTotal || "0.00"), valorFaturadoFinal: String(resumo.valorTotal || "0.00"),
          totalItensXml: Number(resumo.totalItens) || 0, statusAuditoriaRegras: resumo.statusAnalise || "pendente",
          scoreRiscoAuditoria: Number(resumo.scoreRisco) || 0, setorAtual: "auditoria_interna", statusSetor: "fila", entradaSetorAtualEm: new Date() })
          .where(and(eq(fabricaContas.id, Number(conta.id)), eq(fabricaContas.hospitalEstabelecimentoId, hospId)));
        await db.insert(fabricaHistoricoFluxo).values({ fabricaContaId: Number(conta.id), hospitalEstabelecimentoId: hospId,
          setorOrigem: conta.setor_atual, setorDestino: "auditoria_interna", acao: "xml_importado", usuarioId: usuario.id, usuarioNome,
          dataEntradaSetor: nowStr, dataSaidaSetor: nowStr, duracaoSegundos: 0, valorMovimentado: String(resumo.valorTotal || "0.00"),
          observacao: "Vinculado automaticamente a uma Conta Convênio do mesmo hospital." });
        totalVinculadas++;
      }
      return { sucesso: true, totalVinculadas, mensagem: totalVinculadas ? `${totalVinculadas} conta(s) vinculada(s).` : "Nenhuma correspondência inequívoca encontrada." };
    }),

  // ============================================================
  // 10. RELATÓRIOS GERENCIAIS SAFATLE:
  //     A) PRODUÇÃO POR FUNCIONÁRIO
  //     B) METAS DE FATURAMENTO
  //     C) ERROS DE CONTAS (QUALIDADE / RETRABALHO)
  //     D) TEMPO DE ENTREGA DE CONTAS (SLA / LEAD TIME)
  // ============================================================
  relatoriosGerenciais: fabricaProcedure
    .input(
      z.object({
        competencia: z.string().optional(), // YYYY-MM
        dataInicio: z.string().optional(),
        dataFim: z.string().optional(),
        escopoAtendimento: z.enum(ESCOPOS_ATENDIMENTO_FABRICA).default("todos"),
        tiposAtendimento: z.array(z.enum(fabricaTipoAtendimentoEnum)).optional(),
        hospitalEstabelecimentoId: z.number().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const perfilCustom = await obterPerfilPersonalizadoColaborador(db, usuario);
      if (perfilCustom && !perfilCustom.verRelatoriosGerenciais && !perfilCustom.isGestorFabrica) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Os relatórios gerenciais completos são restritos à coordenação e gestão da Fábrica.",
        });
      }
      const { comp, dataIni: defaultIni, dataFim: defaultFim } = intervaloMesCompetencia(input.competencia);
      const dataIni = input.dataInicio || defaultIni;
      const dataFim = input.dataFim || defaultFim;
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds);
      const filtroHospFc = restringirAtendimentoSql(filtroEscopoLeituraSql("fc.hospital_estabelecimento_id", "fc.setor_atual", escopo), "fc.tipo_atendimento", input);
      // Histórico/erros não possuem tipo: vincular à mesma conta e ao mesmo proprietário.
      const filtroContaRelacionada = (tabela: "fabrica_historico_fluxo" | "fabrica_erros_conta") => sql`EXISTS (
        SELECT 1 FROM fabrica_contas escopo_fc
        WHERE escopo_fc.id = ${sql.raw(tabela + ".fabrica_conta_id")}
          AND escopo_fc.hospital_estabelecimento_id = ${sql.raw(tabela + ".hospital_estabelecimento_id")}
          AND ${restringirAtendimentoSql(filtroEscopoLeituraSql("escopo_fc.hospital_estabelecimento_id", "escopo_fc.setor_atual", escopo), "escopo_fc.tipo_atendimento", input)}
      )`;
      const filtroHistorico = filtroContaRelacionada("fabrica_historico_fluxo");
      const filtroErros = filtroContaRelacionada("fabrica_erros_conta");
      const filtroHospMeta = filtroHospitaisSql("m.hospital_estabelecimento_id", hospitalIds);
      const metasScope = await podeGerenciarMetaGlobal(usuario)
        ? sql`(${filtroHospMeta} OR m.hospital_estabelecimento_id IS NULL)`
        : filtroHospMeta;
      // A) Produção por Funcionário
      const [producaoRows] = await db.execute(sql`
        SELECT
          usuario_id as usuarioId,
          COALESCE(usuario_nome, 'Sistema / Não identificado') as usuarioNome,
          SUM(CASE WHEN acao = 'recepcionado' THEN 1 ELSE 0 END) as contasRecepcionadas,
          SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN 1 ELSE 0 END) as contasFaturadas,
          SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN valor_movimentado ELSE 0 END) as valorFaturado,
          SUM(CASE WHEN setor_origem = 'auditoria_interna' AND setor_destino IN ('auditoria_externa', 'faturamento') THEN 1 ELSE 0 END) as contasAuditadasInterna,
          SUM(CASE WHEN setor_origem = 'auditoria_externa' AND setor_destino = 'limpeza_prontuario' THEN 1 ELSE 0 END) as contasAuditadasExterna,
          SUM(CASE WHEN acao = 'enviado_convenio' THEN 1 ELSE 0 END) as contasLimpasEnviadas,
          COUNT(DISTINCT fabrica_conta_id) as totalContasMovimentadas,
          AVG(CASE WHEN duracao_segundos > 0 THEN duracao_segundos ELSE NULL END) as tempoMedioSegundos
        FROM fabrica_historico_fluxo
        WHERE DATE(created_at) >= ${dataIni}
          AND DATE(created_at) <= ${dataFim}
          AND ${filtroHistorico}
        GROUP BY usuario_id, usuario_nome
        ORDER BY contasFaturadas DESC, totalContasMovimentadas DESC
      `);

      // B) Metas de Faturamento x Realizado
      const [metasRows] = await db.execute(sql`
        SELECT
          m.*,
          e.nome as hospitalNome
        FROM fabrica_metas m
        LEFT JOIN estabelecimentos e ON e.id = m.hospital_estabelecimento_id
        WHERE m.competencia = ${comp} AND ${metasScope}
        ORDER BY m.setor, m.usuario_nome
      `);

      // Totais realizados no período para cruzar com metas
      const [realizadoGeralRows] = await db.execute(sql`
        SELECT
          COUNT(*) as totalRecebidas,
          SUM(CASE WHEN setor_atual NOT IN ('recepcao', 'faturamento') THEN 1 ELSE 0 END) as totalFaturadas,
          SUM(CASE WHEN setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as totalEnviadasConvenio,
          COALESCE(SUM(CASE WHEN valor_faturado_final > 0 THEN valor_faturado_final ELSE valor_faturado_inicial END), 0) as valorTotalFaturado
        FROM fabrica_contas fc
        WHERE DATE(fc.data_recebimento_safatle) >= ${dataIni}
          AND DATE(fc.data_recebimento_safatle) <= ${dataFim}
          AND ${filtroHospFc}
      `);

      // C) Relatório de Erros de Contas (por Faturista e por Tipo de Erro)
      const [errosPorFaturistaRows, errosPorTipoRows, listaErrosRecentesRows] = await Promise.all([
        db.execute(sql`
          SELECT
            COALESCE(faturista_id, 0) as faturistaId,
            COALESCE(faturista_nome, 'Não atribuído') as faturistaNome,
            COUNT(*) as totalErros,
            COUNT(DISTINCT fabrica_conta_id) as contasComErro,
            COALESCE(SUM(impacto_financeiro), 0) as impactoFinanceiroTotal,
            SUM(CASE WHEN corrigido = 'sim' THEN 1 ELSE 0 END) as errosCorrigidos
          FROM fabrica_erros_conta
          WHERE DATE(created_at) >= ${dataIni}
            AND DATE(created_at) <= ${dataFim}
            AND ${filtroErros}
          GROUP BY faturista_id, faturista_nome
          ORDER BY totalErros DESC
        `),
        db.execute(sql`
          SELECT
            tipo_erro as tipoErro,
            setor_origem_erro as setorOrigem,
            COUNT(*) as quantidade,
            COALESCE(SUM(impacto_financeiro), 0) as impactoFinanceiro
          FROM fabrica_erros_conta
          WHERE DATE(created_at) >= ${dataIni}
            AND DATE(created_at) <= ${dataFim}
            AND ${filtroErros}
          GROUP BY tipo_erro, setor_origem_erro
          ORDER BY quantidade DESC
        `),
        db.execute(sql`
          SELECT
            fe.*,
            fc.nome_paciente as nomePaciente,
            fc.numero_guia as numeroGuia,
            fc.numero_atendimento as numeroAtendimento,
            e.nome as hospitalNome
          FROM fabrica_erros_conta fe
          INNER JOIN fabrica_contas fc ON fc.id = fe.fabrica_conta_id AND fc.hospital_estabelecimento_id = fe.hospital_estabelecimento_id
          LEFT JOIN estabelecimentos e ON e.id = fe.hospital_estabelecimento_id
          WHERE DATE(fe.created_at) >= ${dataIni}
            AND DATE(fe.created_at) <= ${dataFim}
            AND ${filtroHospFc}
          ORDER BY fe.created_at DESC
          LIMIT 50
        `),
      ]);

      // D) Tempo de Entrega de Contas (SLA por Hospital e por Setor)
      const [slaPorHospitalRows, slaPorSetorRows] = await Promise.all([
        db.execute(sql`
          SELECT
            fc.hospital_estabelecimento_id as hospitalId,
            COALESCE(e.nome, CONCAT('Hospital #', fc.hospital_estabelecimento_id)) as hospitalNome,
            COUNT(*) as totalContas,
            ROUND(AVG(DATEDIFF(DATE(fc.data_recebimento_safatle), fc.data_alta)), 1) as mediaDiasAltaParaRecebimento,
            ROUND(AVG(CASE WHEN fc.data_envio_convenio IS NOT NULL THEN TIMESTAMPDIFF(HOUR, fc.data_recebimento_safatle, fc.data_envio_convenio) / 24.0 ELSE NULL END), 1) as mediaDiasRecebimentoParaEnvio,
            SUM(CASE WHEN fc.setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as contasEntregues,
            SUM(CASE WHEN fc.setor_atual NOT IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as contasEmAberto
          FROM fabrica_contas fc
          LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
          WHERE DATE(fc.data_recebimento_safatle) >= ${dataIni}
            AND DATE(fc.data_recebimento_safatle) <= ${dataFim}
            AND ${filtroHospFc}
          GROUP BY fc.hospital_estabelecimento_id, e.nome
          ORDER BY totalContas DESC
        `),
        db.execute(sql`
          SELECT
            setor_origem as setor,
            COUNT(*) as transicoes,
            ROUND(AVG(duracao_segundos) / 3600.0, 2) as mediaHoras
          FROM fabrica_historico_fluxo
          WHERE setor_origem IS NOT NULL
            AND duracao_segundos > 0
            AND DATE(created_at) >= ${dataIni}
            AND DATE(created_at) <= ${dataFim}
            AND ${filtroHistorico}
          GROUP BY setor_origem
        `),
      ]);

      const resumoGeral = extrairLinhasSql(realizadoGeralRows)[0] || {};

      // E) Fechamento por Convênio & Apuração de Perda de Janela (Hospital x Safatle)
      const ctxCicloRel = await carregarContextoCicloConvenios(db, hospitalIds);
      const [contasCicloRows] = await db.execute(sql`
        SELECT
          fc.id,
          fc.hospital_estabelecimento_id as hospitalId,
          COALESCE(e.nome, CONCAT('Hospital #', fc.hospital_estabelecimento_id)) as hospitalNome,
          fc.convenio_id as convenioId,
          COALESCE(c.nome, fc.convenio_nome, 'Convênio não informado') as convenioNome,
          fc.data_entrada as dataEntrada,
          fc.data_alta as dataAlta,
          fc.data_recebimento_safatle as dataRecebimentoSafatle,
          fc.data_envio_convenio as dataEnvioConvenio,
          fc.setor_atual as setorAtual,
          COALESCE(CASE WHEN fc.valor_faturado_final > 0 THEN fc.valor_faturado_final ELSE fc.valor_faturado_inicial END, 0) as valorConta
        FROM fabrica_contas fc
        LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
        LEFT JOIN convenios c ON c.id = fc.convenio_id
        WHERE ${filtroHospFc}
      `);

      const agoraRel = new Date();
      const mapaFechamentoConv = new Map<
        string,
        {
          hospitalId: number;
          hospitalNome: string;
          convenioId: number | null;
          convenioNome: string;
          regraDescricao: string;
          datasCorteMes: Set<string>;
          totalJanelaQtd: number;
          totalJanelaValor: number;
          entreguesNaJanelaQtd: number;
          entreguesNaJanelaValor: number;
          emAbertoNoPrazoQtd: number;
          emAbertoNoPrazoValor: number;
          perdaHospitalPosCorteQtd: number;
          perdaHospitalSlaCurtoQtd: number;
          perdaHospitalTotalQtd: number;
          perdaHospitalValor: number;
          perdaSafatleQtd: number;
          perdaSafatleValor: number;
          roladasDeMesAnteriorQtd: number;
          roladasDeMesAnteriorValor: number;
        }
      >();

      const resumoFechamentoCiclo = {
        // Mesmo contrato de competência ativa da listagem/KPIs. A coorte de
        // origem abaixo é apuração de responsabilidade, não filtro da esteira.
        competenciaAtivaQtd: 0,
        competenciaAtivaValor: 0,
        totalJanelaQtd: 0,
        totalJanelaValor: 0,
        entreguesNaJanelaQtd: 0,
        entreguesNaJanelaValor: 0,
        emAbertoNoPrazoQtd: 0,
        emAbertoNoPrazoValor: numberOrZero(0),
        perdaHospitalTotalQtd: 0,
        perdaHospitalValor: 0,
        perdaSafatleQtd: 0,
        perdaSafatleValor: 0,
        roladasDeMesAnteriorQtd: 0,
        roladasDeMesAnteriorValor: 0,
      };
      function numberOrZero(n: number) { return n; }

      for (const r of extrairLinhasSql(contasCicloRows)) {
        const valor = Number(r.valorConta) || 0;
        const aval = avaliarCicloDaContaComContexto(
          {
            convenioId: r.convenioId ? Number(r.convenioId) : null,
            dataEntrada: r.dataEntrada,
            dataAlta: r.dataAlta,
            dataRecebimentoSafatle: r.dataRecebimentoSafatle,
            dataEnvioConvenio: r.dataEnvioConvenio,
            setorAtual: r.setorAtual,
          },
          ctxCicloRel,
          agoraRel
        ).avaliacao;

        if (aval.competenciaFaturamento === comp) {
          resumoFechamentoCiclo.competenciaAtivaQtd++;
          resumoFechamentoCiclo.competenciaAtivaValor += valor;
        }
        const pertenceOrigemComp = aval.competenciaOrigem === comp;
        const rolouParaEstaComp =
          aval.competenciaOrigem !== comp && aval.competenciaFaturamento === comp;

        if (!pertenceOrigemComp && !rolouParaEstaComp) continue;

        const chave = `${Number(r.hospitalId)}:${r.convenioId ? Number(r.convenioId) : r.convenioNome}`;
        let grupo = mapaFechamentoConv.get(chave);
        if (!grupo) {
          grupo = {
            hospitalId: Number(r.hospitalId),
            hospitalNome: r.hospitalNome,
            convenioId: r.convenioId ? Number(r.convenioId) : null,
            convenioNome: r.convenioNome,
            regraDescricao: aval.resumoRegraCurto,
            datasCorteMes: new Set<string>(),
            totalJanelaQtd: 0,
            totalJanelaValor: 0,
            entreguesNaJanelaQtd: 0,
            entreguesNaJanelaValor: 0,
            emAbertoNoPrazoQtd: 0,
            emAbertoNoPrazoValor: 0,
            perdaHospitalPosCorteQtd: 0,
            perdaHospitalSlaCurtoQtd: 0,
            perdaHospitalTotalQtd: 0,
            perdaHospitalValor: 0,
            perdaSafatleQtd: 0,
            perdaSafatleValor: 0,
            roladasDeMesAnteriorQtd: 0,
            roladasDeMesAnteriorValor: 0,
          };
          mapaFechamentoConv.set(chave, grupo);
        }

        if (pertenceOrigemComp) {
          grupo.datasCorteMes.add(aval.dataCorteOrigemFormatada);
          grupo.totalJanelaQtd++;
          grupo.totalJanelaValor += valor;
          resumoFechamentoCiclo.totalJanelaQtd++;
          resumoFechamentoCiclo.totalJanelaValor += valor;

          if (aval.entregueNaJanelaOrigem) {
            grupo.entreguesNaJanelaQtd++;
            grupo.entreguesNaJanelaValor += valor;
            resumoFechamentoCiclo.entreguesNaJanelaQtd++;
            resumoFechamentoCiclo.entreguesNaJanelaValor += valor;
          } else if (!aval.perdeuJanelaOrigem) {
            grupo.emAbertoNoPrazoQtd++;
            grupo.emAbertoNoPrazoValor += valor;
            resumoFechamentoCiclo.emAbertoNoPrazoQtd++;
            resumoFechamentoCiclo.emAbertoNoPrazoValor += valor;
          } else if (aval.responsavelPerdaJanela === "hospital") {
            if (aval.motivoRepresamentoJanela === "atraso_hospital_pos_corte") {
              grupo.perdaHospitalPosCorteQtd++;
            } else {
              grupo.perdaHospitalSlaCurtoQtd++;
            }
            grupo.perdaHospitalTotalQtd++;
            grupo.perdaHospitalValor += valor;
            resumoFechamentoCiclo.perdaHospitalTotalQtd++;
            resumoFechamentoCiclo.perdaHospitalValor += valor;
          } else {
            grupo.perdaSafatleQtd++;
            grupo.perdaSafatleValor += valor;
            resumoFechamentoCiclo.perdaSafatleQtd++;
            resumoFechamentoCiclo.perdaSafatleValor += valor;
          }
        } else if (rolouParaEstaComp) {
          grupo.datasCorteMes.add(aval.dataCorteConvenioFormatada);
          grupo.roladasDeMesAnteriorQtd++;
          grupo.roladasDeMesAnteriorValor += valor;
          resumoFechamentoCiclo.roladasDeMesAnteriorQtd++;
          resumoFechamentoCiclo.roladasDeMesAnteriorValor += valor;
        }
      }

      const fechamentoPorConvenio = Array.from(mapaFechamentoConv.values())
        .map((g) => ({
          ...g,
          datasCorteFormatadas: Array.from(g.datasCorteMes).join(" • ") || "-",
          percentualEntregaJanela:
            g.totalJanelaQtd > 0
              ? Math.round((g.entreguesNaJanelaQtd / g.totalJanelaQtd) * 100)
              : 0,
        }))
        .sort((a, b) => b.totalJanelaValor - a.totalJanelaValor || b.totalJanelaQtd - a.totalJanelaQtd);

      return {
        competencia: comp,
        resumoFechamentoCiclo,
        fechamentoPorConvenio,
        resumoPeriodo: {
          totalRecebidas: Number(resumoGeral.totalRecebidas) || 0,
          totalFaturadas: Number(resumoGeral.totalFaturadas) || 0,
          totalEnviadasConvenio: Number(resumoGeral.totalEnviadasConvenio) || 0,
          valorTotalFaturado: Number(resumoGeral.valorTotalFaturado) || 0,
        },
        producaoPorFuncionario: extrairLinhasSql(producaoRows).map((r: any) => ({
          usuarioId: Number(r.usuarioId) || 0,
          usuarioNome: r.usuarioNome,
          contasRecepcionadas: Number(r.contasRecepcionadas) || 0,
          contasFaturadas: Number(r.contasFaturadas) || 0,
          valorFaturado: Number(r.valorFaturado) || 0,
          contasAuditadasInterna: Number(r.contasAuditadasInterna) || 0,
          contasAuditadasExterna: Number(r.contasAuditadasExterna) || 0,
          contasLimpasEnviadas: Number(r.contasLimpasEnviadas) || 0,
          totalContasMovimentadas: Number(r.totalContasMovimentadas) || 0,
          tempoMedioMinutos: Math.round((Number(r.tempoMedioSegundos) || 0) / 60),
        })),
        metas: extrairLinhasSql(metasRows).map((m: any) => ({
          id: Number(m.id),
          competencia: m.competencia,
          setor: m.setor,
          usuarioId: m.usuario_id ? Number(m.usuario_id) : null,
          usuarioNome: m.usuario_nome || "Equipe Geral do Setor",
          hospitalEstabelecimentoId: m.hospital_estabelecimento_id
            ? Number(m.hospital_estabelecimento_id)
            : null,
          hospitalNome: m.hospitalNome || "Todos os Hospitais",
          metaQuantidadeContas: Number(m.meta_quantidade_contas) || 0,
          metaValorFaturado: Number(m.meta_valor_faturado) || 0,
          metaSlaHoras: Number(m.meta_sla_horas) || 48,
          observacao: m.observacao,
        })),
        errosPorFaturista: extrairLinhasSql(errosPorFaturistaRows).map((e: any) => ({
          faturistaId: Number(e.faturistaId),
          faturistaNome: e.faturistaNome,
          totalErros: Number(e.totalErros) || 0,
          contasComErro: Number(e.contasComErro) || 0,
          impactoFinanceiroTotal: Number(e.impactoFinanceiroTotal) || 0,
          errosCorrigidos: Number(e.errosCorrigidos) || 0,
        })),
        errosPorTipo: extrairLinhasSql(errosPorTipoRows).map((e: any) => ({
          tipoErro: e.tipoErro,
          setorOrigem: e.setorOrigem,
          quantidade: Number(e.quantidade) || 0,
          impactoFinanceiro: Number(e.impactoFinanceiro) || 0,
        })),
        listaErrosRecentes: extrairLinhasSql(listaErrosRecentesRows).map((e: any) => ({
          id: Number(e.id),
          fabricaContaId: Number(e.fabrica_conta_id),
          hospitalNome: e.hospitalNome,
          nomePaciente: e.nomePaciente,
          numeroGuia: e.numeroGuia || e.numeroAtendimento,
          faturistaNome: e.faturista_nome,
          auditorNome: e.auditor_nome,
          setorOrigemErro: e.setor_origem_erro,
          tipoErro: e.tipo_erro,
          codigoItem: e.codigo_item,
          descricaoErro: e.descricao_erro,
          impactoFinanceiro: Number(e.impacto_financeiro) || 0,
          corrigido: e.corrigido,
          createdAt: e.created_at,
        })),
        slaPorHospital: extrairLinhasSql(slaPorHospitalRows).map((s: any) => ({
          hospitalId: Number(s.hospitalId),
          hospitalNome: s.hospitalNome,
          totalContas: Number(s.totalContas) || 0,
          mediaDiasAltaParaRecebimento: Number(s.mediaDiasAltaParaRecebimento) || 0,
          mediaDiasRecebimentoParaEnvio: Number(s.mediaDiasRecebimentoParaEnvio) || 0,
          contasEntregues: Number(s.contasEntregues) || 0,
          contasEmAberto: Number(s.contasEmAberto) || 0,
        })),
        slaPorSetor: extrairLinhasSql(slaPorSetorRows).map((s: any) => ({
          setor: s.setor,
          transicoes: Number(s.transicoes) || 0,
          mediaHoras: Number(s.mediaHoras) || 0,
        })),
      };
    }),

  // ============================================================
  // 11. SALVAR / EXCLUIR META DE FATURAMENTO
  // ============================================================
  salvarMeta: fabricaProcedure
    .input(z.object({ competencia: z.string().regex(/^\d{4}-\d{2}$/), setor: z.enum(fabricaSetorEnum).default("faturamento"), usuarioId: z.number().positive().optional().nullable(),
      hospitalEstabelecimentoId: z.number().positive().optional().nullable(), metaQuantidadeContas: z.number().min(0), metaValorFaturado: z.number().min(0).default(0), metaSlaHoras: z.number().min(1).default(48), observacao: z.string().max(4000).optional().nullable() }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx); await exigirAcessoFabrica(usuario);
      if (!input.hospitalEstabelecimentoId && !(await podeGerenciarMetaGlobal(usuario))) throw new TRPCError({ code: "FORBIDDEN", message: "Meta global exige gestor central autorizado." });
      if (input.hospitalEstabelecimentoId) await exigirHospitalProprietario(usuario, input.hospitalEstabelecimentoId, "gerenciar");
      const db = await obterDbFabrica();
      let usuarioNome: string | null = null;
      if (input.usuarioId) {
        if (input.hospitalEstabelecimentoId) await exigirColaboradorNoEscopo(input.usuarioId, [input.hospitalEstabelecimentoId], db, [input.setor]);
        const [colaborador] = await db.select({ name: users.name }).from(users).where(eq(users.id, input.usuarioId)).limit(1);
        if (!colaborador) throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
        usuarioNome = colaborador.name || `Usuário #${input.usuarioId}`;
      }
      await db.insert(fabricaMetas).values({ competencia: input.competencia, setor: input.setor, usuarioId: input.usuarioId || null, usuarioNome,
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId || null, metaQuantidadeContas: input.metaQuantidadeContas,
        metaValorFaturado: String(input.metaValorFaturado.toFixed(2)), metaSlaHoras: input.metaSlaHoras, observacao: input.observacao || null });
      return { sucesso: true };
    }),

  excluirMeta: fabricaProcedure
    .input(z.object({ id: z.number().positive() }))
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx); await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      const [meta] = await db.select({ id: fabricaMetas.id, hospitalEstabelecimentoId: fabricaMetas.hospitalEstabelecimentoId }).from(fabricaMetas).where(eq(fabricaMetas.id, input.id)).limit(1);
      if (!meta) throw new TRPCError({ code: "NOT_FOUND", message: "Meta não encontrada." });
      if (!meta.hospitalEstabelecimentoId) {
        if (!(await podeGerenciarMetaGlobal(usuario))) throw new TRPCError({ code: "FORBIDDEN", message: "Meta global exige gestor central autorizado." });
      } else {
        await exigirHospitalProprietario(usuario, meta.hospitalEstabelecimentoId, "gerenciar");
        await exigirHospitalProprietario(usuario, meta.hospitalEstabelecimentoId, "excluir");
      }
      await db.delete(fabricaMetas).where(and(eq(fabricaMetas.id, meta.id), meta.hospitalEstabelecimentoId ? eq(fabricaMetas.hospitalEstabelecimentoId, meta.hospitalEstabelecimentoId) : sql`hospital_estabelecimento_id IS NULL`));
      return { sucesso: true };
    }),

  // ============================================================
  // 12. AUTOCOMPLETE DE PACIENTES NA RECEPÇÃO DE CONTAS
  //     Busca pacientes recorrentes em fabrica_contas e contas_convenio_resumo
  //     para puxar automaticamente Hospital, Convênio e Tipo de Atendimento
  // ============================================================
  buscarPacientesSugestao: fabricaProcedure
    .input(
      z.object({
        termo: z.string().min(2),
        hospitalEstabelecimentoId: z.number().optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const pattern = `%${input.termo.trim()}%`;
      const filtroFc = filtroHospitaisSql("fc.hospital_estabelecimento_id", hospitalIds);
      const filtroCcr = filtroHospitaisSql("ccr.estabelecimentoId", hospitalIds);

      const [fabRowsRes, ccrRowsRes] = await Promise.all([
        db.execute(sql`
          SELECT
            fc.nome_paciente as nomePaciente,
            fc.hospital_estabelecimento_id as hospitalEstabelecimentoId,
            e.nome as hospitalNome,
            fc.convenio_id as convenioId,
            COALESCE(fc.convenio_nome, c.nome) as convenioNome,
            fc.tipo_atendimento as tipoAtendimento,
            fc.numero_atendimento as numeroAtendimento,
            fc.numero_conta_hospital as numeroContaHospital,
            fc.numero_guia as numeroGuia,
            fc.data_entrada as dataEntrada,
            fc.data_alta as dataAlta,
            COUNT(*) OVER (PARTITION BY UPPER(TRIM(fc.nome_paciente)), fc.hospital_estabelecimento_id) as totalContas
          FROM fabrica_contas fc
          LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
          LEFT JOIN convenios c ON c.id = fc.convenio_id
          WHERE ${filtroFc}
            AND (
              fc.nome_paciente LIKE ${pattern}
              OR fc.numero_atendimento LIKE ${pattern}
              OR fc.numero_conta_hospital LIKE ${pattern}
              OR fc.numero_guia LIKE ${pattern}
            )
          ORDER BY fc.id DESC
          LIMIT 25
        `),
        db.execute(sql`
          SELECT
            ccr.pacienteNome as nomePaciente,
            ccr.estabelecimentoId as hospitalEstabelecimentoId,
            e.nome as hospitalNome,
            ccr.convenioId as convenioId,
            ccr.convenio as convenioNome,
            ccr.numeroConta as numeroGuia,
            DATE_FORMAT(ccr.dataInternacao, '%Y-%m-%d') as dataEntrada,
            DATE_FORMAT(ccr.dataAlta, '%Y-%m-%d') as dataAlta
          FROM contas_convenio_resumo ccr
          LEFT JOIN estabelecimentos e ON e.id = ccr.estabelecimentoId
          WHERE ${filtroCcr}
            AND ccr.pacienteNome IS NOT NULL
            AND ccr.pacienteNome != ''
            AND (
              ccr.pacienteNome LIKE ${pattern}
              OR ccr.numeroConta LIKE ${pattern}
            )
          ORDER BY ccr.id DESC
          LIMIT 20
        `),
      ]);

      const fabRows = extrairLinhasSql(fabRowsRes);
      const ccrRows = extrairLinhasSql(ccrRowsRes);

      const vistos = new Map<string, {
        nomePaciente: string;
        hospitalEstabelecimentoId: number;
        hospitalNome: string;
        convenioId: number | null;
        convenioNome: string | null;
        tipoAtendimento: "internacao" | "ambulatorial" | "pronto_socorro" | "sadt";
        numeroAtendimento: string | null;
        numeroContaHospital: string | null;
        numeroGuia: string | null;
        ultimaDataEntrada: string | null;
        ultimaDataAlta: string | null;
        totalContasAnteriores: number;
      }>();

      for (const r of fabRows) {
        const nome = String(r.nomePaciente || "").trim();
        if (!nome) continue;
        const hId = Number(r.hospitalEstabelecimentoId);
        const key = `${nome.toUpperCase()}|${hId}`;
        if (!vistos.has(key)) {
          vistos.set(key, {
            nomePaciente: nome,
            hospitalEstabelecimentoId: hId,
            hospitalNome: r.hospitalNome || `Hospital #${hId}`,
            convenioId: r.convenioId ? Number(r.convenioId) : null,
            convenioNome: r.convenioNome || null,
            tipoAtendimento: (r.tipoAtendimento as any) || "internacao",
            numeroAtendimento: r.numeroAtendimento || null,
            numeroContaHospital: r.numeroContaHospital || null,
            numeroGuia: r.numeroGuia || null,
            ultimaDataEntrada: r.dataEntrada ? String(r.dataEntrada).slice(0, 10) : null,
            ultimaDataAlta: r.dataAlta ? String(r.dataAlta).slice(0, 10) : null,
            totalContasAnteriores: Number(r.totalContas) || 1,
          });
        }
      }

      for (const r of ccrRows) {
        const nome = String(r.nomePaciente || "").trim();
        if (!nome) continue;
        const hId = Number(r.hospitalEstabelecimentoId);
        const key = `${nome.toUpperCase()}|${hId}`;
        if (!vistos.has(key)) {
          vistos.set(key, {
            nomePaciente: nome,
            hospitalEstabelecimentoId: hId,
            hospitalNome: r.hospitalNome || `Hospital #${hId}`,
            convenioId: r.convenioId ? Number(r.convenioId) : null,
            convenioNome: r.convenioNome || null,
            tipoAtendimento: "internacao",
            numeroAtendimento: null,
            numeroContaHospital: null,
            numeroGuia: r.numeroGuia || null,
            ultimaDataEntrada: r.dataEntrada ? String(r.dataEntrada).slice(0, 10) : null,
            ultimaDataAlta: r.dataAlta ? String(r.dataAlta).slice(0, 10) : null,
            totalContasAnteriores: 1,
          });
        }
      }

      return Array.from(vistos.values()).slice(0, 10);
    }),

  // ============================================================
  // 13. ATRIBUIR / DIRECIONAR CONTA A COLABORADOR OU DEVOLVER À FILA GERAL
  // ============================================================
  atribuirResponsavelConta: fabricaProcedure
    .input(
      z.object({
        contaIds: z.array(z.number().positive()).min(1),
        responsavelId: z.number().positive().nullable(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const outer = await obterDbFabrica();
      return outer.transaction(async (db: any) => {
      const destinatarioId = input.responsavelId;
      if (destinatarioId) await bloquearColaboradorEsteira(db, destinatarioId);
      const contaIds = [...new Set(input.contaIds)];
      const contas: Array<typeof fabricaContas.$inferSelect> = await db.select().from(fabricaContas).where(inArray(fabricaContas.id, contaIds)).for("update");
      if (contas.length !== contaIds.length) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Uma ou mais contas não foram encontradas." });
      }
      for (const hospitalId of new Set<number>(contas.map((c: any) => Number(c.hospitalEstabelecimentoId)))) await exigirHospitalProprietario(usuario, hospitalId, "editar", db);
      await exigirSetoresLoteColaborador(db, usuario, contas);

      let targetUserName: string | null = null;
      if (input.responsavelId) {
        await exigirColaboradorNoEscopo(
          input.responsavelId,
          contas.map((c) => c.hospitalEstabelecimentoId),
          db,
          contas.map((c: any) => String(c.setorAtual)),
          true,
        );
        const [colab] = await db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, input.responsavelId))
          .limit(1);
        if (!colab) throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
        targetUserName = colab.name || `Usuário #${input.responsavelId}`;
      }

      // Revalidação corrente após awaits de nome, antes da primeira escrita.
      if (destinatarioId) await exigirColaboradorNoEscopo(destinatarioId, contas.map((c: any) => c.hospitalEstabelecimentoId), db, contas.map((c: any) => String(c.setorAtual)), true);
      const nowStr = toMysqlDateTime();
      const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;

      for (const conta of contas) {
        const updates: Record<string, any> = {
          responsavelAtualId: input.responsavelId,
          responsavelAtualNome: targetUserName,
          statusSetor: input.responsavelId
            ? conta.statusSetor === "devolvido_erro"
              ? "devolvido_erro"
              : "em_andamento"
            : "fila",
        };
        if (ehTipoAmbulatorialPS(conta.tipoAtendimento) && conta.setorAtual === "auditoria_externa") updates.auditorExternoNome = null;
        if (input.responsavelId) {
          if (conta.setorAtual === "faturamento") {
            updates.faturistaId = input.responsavelId;
            updates.faturistaNome = targetUserName;
          } else if (conta.setorAtual === "auditoria_interna") {
            updates.auditorInternoId = input.responsavelId;
            updates.auditorInternoNome = targetUserName;
          } else if (conta.setorAtual === "limpeza_prontuario") {
            updates.limpezaPorId = input.responsavelId;
            updates.limpezaPorNome = targetUserName;
          }
        }
        await atualizarTransicaoCondicional(db, conta, updates);
        await db.insert(fabricaHistoricoFluxo).values({
          fabricaContaId: conta.id,
          hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
          setorOrigem: conta.setorAtual,
          setorDestino: conta.setorAtual,
          acao: "assumido",
          usuarioId: usuario.id,
          usuarioNome,
          dataEntradaSetor: nowStr,
          dataSaidaSetor: nowStr,
          duracaoSegundos: 0,
          observacao: input.responsavelId
            ? `Conta direcionada nominalmente para ${targetUserName} no setor ${conta.setorAtual}.`
            : `Conta liberada para a Fila Geral do hospital no setor ${conta.setorAtual}.`,
        });
      }

      return {
        sucesso: true,
        mensagem: input.responsavelId
          ? `${contas.length} conta(s) direcionada(s) para ${targetUserName}.`
          : `${contas.length} conta(s) liberada(s) para a Fila Geral.`,
      };
      });
    }),

  // ============================================================
  // 14. SALVAR PERFIL DE COLABORADOR POR SETOR / HOSPITAL (EQUIPE DA FÁBRICA)
  // ============================================================
  salvarPerfilColaborador: fabricaProcedure
    .input(
      z.object({
        usuarioId: z.number().positive().optional(),
        colaboradorId: z.number().positive().optional(),
        cargoSetor: z.string().min(2).max(120),
        setoresPermitidos: z.array(z.enum(TODOS_SETORES_OPERACIONAIS)).min(1),
        hospitaisPermitidos: z.array(z.number().positive()).default([]),
        verRelatoriosGerenciais: z.boolean().default(false),
        somenteViaSafatle: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      if (!(await podeGerenciarMetaGlobal(usuario))) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas gestores ou administradores da Fábrica podem configurar permissões de equipe por setor.",
        });
      }
      const targetUserId = input.usuarioId || input.colaboradorId;
      if (!targetUserId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o ID do colaborador." });
      }
      const db = await obterDbFabrica();
      const [colab] = await db
        .select({ id: users.id, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, targetUserId))
        .limit(1);
      if (!colab) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
      }
      if (colab.role === "admin" && usuario.role !== "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas administradores globais podem alterar o perfil de outro administrador.",
        });
      }
      const nomeColab = colab.name || `Usuário #${targetUserId}`;
      const hospitaisSelecionados = [...new Set(input.hospitaisPermitidos.filter((id) => Number.isFinite(id) && id > 0 && id !== ESTABELECIMENTO_CENTRAL_SAFATLE))];
      const payloadJson = JSON.stringify({
        cargoSetor: input.cargoSetor.trim(),
        setoresPermitidos: [...new Set(input.setoresPermitidos)],
        hospitaisPermitidos: hospitaisSelecionados,
        verRelatoriosGerenciais: input.verRelatoriosGerenciais,
        ativo: true,
        somenteViaSafatle: input.somenteViaSafatle,
        auditoria: { alteradoPor: usuario.id, alteradoEm: new Date().toISOString() },
      });

      const executarPersistenciaPerfil = async (tx: any) => {
        await bloquearColaboradorEsteira(tx, targetUserId);
        const plano = await planejarPermissoesColaboradorEsteira(tx, usuario, targetUserId, hospitaisSelecionados);
        // Append-only: o leitor seleciona a revisão mais recente; histórico e autor permanecem preservados.
        await tx.insert(fabricaMetas).values({
          competencia: "PERFIL",
          setor: input.setoresPermitidos[0] || "faturamento",
          usuarioId: targetUserId,
          usuarioNome: nomeColab,
          hospitalEstabelecimentoId: null,
          metaQuantidadeContas: 0,
          metaValorFaturado: "0.00",
          metaSlaHoras: 48,
          observacao: payloadJson,
        });

        await sincronizarPermissoesColaboradorEsteira({
          db: tx,
          targetUserId,
          hospitaisSelecionados,
          somenteViaSafatle: input.somenteViaSafatle,
          isAdminTarget: colab.role === "admin",
          plano,
        });
      };

      await db.transaction(executarPersistenciaPerfil);

      return {
        sucesso: true,
        mensagem: input.somenteViaSafatle
          ? `Colaborador ${nomeColab} configurado na Esteira (acesso exclusivo via Central SAFATLE).`
          : `Permissões de setor e hospitais salvas para ${nomeColab}!`,
      };
    }),

  // ============================================================
  // 14A. REMOVER / EXCLUIR COLABORADOR DA ESTEIRA DE FATURAMENTO
  // ============================================================
  removerColaboradorEsteira: fabricaProcedure
    .input(
      z.object({
        colaboradorId: z.number().positive(),
        devolverContasParaFila: z.boolean().default(true),
        limparPermissoesEsteira: z.boolean().default(true),
        motivo: z.string().max(255).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      if (!(await podeGerenciarMetaGlobal(usuario))) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Apenas gestores ou administradores da Fábrica podem remover colaboradores da Esteira.",
        });
      }

      const db = await obterDbFabrica();

      const [colab] = await db
        .select({ id: users.id, name: users.name, role: users.role })
        .from(users)
        .where(eq(users.id, input.colaboradorId))
        .limit(1);
      if (!colab) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Colaborador não encontrado." });
      }
      if (colab.role === "admin") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Administradores globais não podem ser removidos da Esteira por esta operação.",
        });
      }
      if (colab.id === usuario.id) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Não é permitido remover o próprio usuário da Esteira. Solicite a outro gestor ou administrador.",
        });
      }

      // Autorização integral PRÉ-ESCRITA: se o gestor não puder editar hospitais ao devolver contas,
      // aborta antes de abrir a transação e antes de gravar qualquer revisão de perfil.
      if (input.devolverContasParaFila) await resolverEscopoFabrica(usuario, null, "editar");

      const nomeColab = colab.name || `Usuário #${input.colaboradorId}`;
      const payloadJson = JSON.stringify({
        cargoSetor: "Removido da Esteira",
        setoresPermitidos: [],
        hospitaisPermitidos: [],
        verRelatoriosGerenciais: false,
        ativo: false,
        somenteViaSafatle: true,
        auditoria: {
          alteradoPor: usuario.id,
          alteradoEm: new Date().toISOString(),
          acao: "removido_da_esteira",
          motivo: input.motivo?.trim() || null,
        },
      });

      const nowStr = toMysqlDateTime();
      const gestorNome = ctx.user.name || `Usuário #${usuario.id}`;

      const { contasDevolvidasFila, permissoesEsteiraLimpas, hospitaisPortalMantidos } =
        await db.transaction(async (tx: any) => {
          await bloquearColaboradorEsteira(tx, input.colaboradorId);
          await tx.execute(sql`SELECT id FROM fabrica_metas WHERE competencia = 'PERFIL' AND usuario_id = ${input.colaboradorId} ORDER BY id DESC LIMIT 1 FOR UPDATE`);
          const contasRes = await tx.execute(sql`
            SELECT id, hospital_estabelecimento_id as hospitalEstabelecimentoId,
                   setor_atual as setorAtual, status_setor as statusSetor,
                   responsavel_atual_id as responsavelAtualId
            FROM fabrica_contas
            WHERE responsavel_atual_id = ${input.colaboradorId}
              AND setor_atual NOT IN ('enviado_convenio', 'finalizado')
            ORDER BY id LIMIT 10001 FOR UPDATE
          `);
          const contasAtribuidas = extrairPlanoEquipe(contasRes);
          const permsRes = await tx.execute(sql`SELECT id, estabelecimentoId, somenteEsteira, podeGerenciar FROM permissoesEstabelecimento WHERE userId = ${input.colaboradorId} ORDER BY id LIMIT 10001 FOR UPDATE`);
          const perms = extrairPlanoEquipe(permsRes);
          if (contasAtribuidas.length > LIMITE_PLANO_EQUIPE || perms.length > LIMITE_PLANO_EQUIPE) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Plano de remoção excede o limite seguro; nenhuma alteração aplicada." });
          }
          if (!input.devolverContasParaFila && contasAtribuidas.length) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Devolva todas as contas ativas à fila antes de remover o colaborador." });
          }
          const esteiraRows = perms.filter((p: any) => Number(p.estabelecimentoId) !== ESTABELECIMENTO_CENTRAL_SAFATLE && p.somenteEsteira === "sim");
          const portalRows = perms.filter((p: any) => Number(p.estabelecimentoId) !== ESTABELECIMENTO_CENTRAL_SAFATLE && p.somenteEsteira !== "sim");
          for (const hospitalId of [...new Set([
            ...contasAtribuidas.map((c: any) => Number(c.hospitalEstabelecimentoId)),
            ...esteiraRows.map((p: any) => Number(p.estabelecimentoId)),
          ])]) {
            await exigirHospitalProprietario(usuario, hospitalId, "editar", tx);
          }
          // Validar o plano inteiro antes de qualquer write, não só cada linha durante UPDATE.
          if (contasAtribuidas.some((c: any) => !Number.isSafeInteger(Number(c.id)) || Number(c.id) <= 0 || !c.setorAtual || !c.statusSetor || Number(c.responsavelAtualId) !== input.colaboradorId)) {
            throw new TRPCError({ code: "CONFLICT", message: "Plano de contas inconsistente; nenhuma alteração aplicada." });
          }
          if (new Set(contasAtribuidas.map((c: any) => Number(c.id))).size !== contasAtribuidas.length || esteiraRows.some((p: any) => !Number.isSafeInteger(Number(p.id)) || Number(p.id) <= 0)) {
            throw new TRPCError({ code: "CONFLICT", message: "Plano de remoção inconsistente; nenhuma alteração aplicada." });
          }

          await tx.insert(fabricaMetas).values({
            competencia: "PERFIL",
            setor: "faturamento",
            usuarioId: input.colaboradorId,
            usuarioNome: nomeColab,
            hospitalEstabelecimentoId: null,
            metaQuantidadeContas: 0,
            metaValorFaturado: "0.00",
            metaSlaHoras: 48,
            observacao: payloadJson,
          });

          const perfilConfirmadoRes = await tx.execute(sql`
            SELECT id, usuario_id, usuario_nome, observacao FROM fabrica_metas
            WHERE competencia = 'PERFIL' AND usuario_id = ${input.colaboradorId}
            ORDER BY id DESC LIMIT 1
          `);
          const perfilConfirmadoRows = extrairLinhasSql(perfilConfirmadoRes);
          if (perfilConfirmadoRows.length !== 1) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Não foi possível confirmar a gravação da revisão de remoção do colaborador.",
            });
          }
          const perfilConfirmado = parsePerfilObservacao(
            perfilConfirmadoRows[0].observacao,
            input.colaboradorId,
            nomeColab,
          );
          if (perfilEstaAtivoNaEsteira(perfilConfirmado)) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "Conflito concorrente na revisão do perfil durante a remoção; nenhuma alteração foi aplicada.",
            });
          }

          // 2. Devolver contas em andamento atribuídas a este colaborador sob lock + CAS + affectedRows + readback
          let devolvidas = 0;
          if (input.devolverContasParaFila) {
            for (const conta of contasAtribuidas) {
              const contaId = Number(conta.id);
              const hospitalId = Number(conta.hospitalEstabelecimentoId);
              const setorAtual = String(conta.setorAtual || "");
              const statusAtual = String(conta.statusSetor || "");
              if (!contaId || !hospitalId || !setorAtual || !statusAtual) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: "Estado inconsistente em conta atribuída durante a remoção do colaborador.",
                });
              }
              const novoStatus = statusAtual === "devolvido_erro" ? "devolvido_erro" : "fila";

              const [updHeader] = await tx.execute(sql`
                UPDATE fabrica_contas
                SET responsavel_atual_id = NULL,
                    responsavel_atual_nome = NULL,
                    status_setor = ${novoStatus}
                WHERE id = ${contaId}
                  AND hospital_estabelecimento_id = ${hospitalId}
                  AND responsavel_atual_id = ${input.colaboradorId}
                  AND setor_atual = ${setorAtual}
                  AND status_setor = ${statusAtual}
              `);
              const afetadas = Number((updHeader as any)?.affectedRows ?? 0);
              if (afetadas !== 1) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: "Uma conta atribuída mudou de responsável ou setor concorrentemente. Operação revertida; atualize a tela e tente novamente.",
                });
              }

              const readbackRes = await tx.execute(sql`
                SELECT id, responsavel_atual_id as responsavelAtualId,
                       setor_atual as setorAtual, status_setor as statusSetor
                FROM fabrica_contas
                WHERE id = ${contaId} AND hospital_estabelecimento_id = ${hospitalId}
                LIMIT 1
              `);
              const readbackRows = extrairLinhasSql(readbackRes);
              if (
                readbackRows.length !== 1 ||
                readbackRows[0].responsavelAtualId != null ||
                String(readbackRows[0].setorAtual) !== setorAtual ||
                String(readbackRows[0].statusSetor) !== novoStatus
              ) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: "Leitura de confirmação após devolução de conta à fila falhou.",
                });
              }

              await tx.insert(fabricaHistoricoFluxo).values({
                fabricaContaId: contaId,
                hospitalEstabelecimentoId: hospitalId,
                setorOrigem: setorAtual as any,
                setorDestino: setorAtual as any,
                acao: "assumido",
                usuarioId: usuario.id,
                usuarioNome: gestorNome,
                dataEntradaSetor: nowStr,
                dataSaidaSetor: nowStr,
                duracaoSegundos: 0,
                observacao: `Conta devolvida à Fila Geral após remoção de ${nomeColab} da Esteira.`,
              });
              devolvidas++;
            }
          }

          // 3. Limpar APENAS vínculos hospitalares comprovadamente somenteEsteira = 'sim' (preserva portais diretos)
          let limpas = 0;
          let portalMantidos = 0;
          if (input.limparPermissoesEsteira) {
            limpas = esteiraRows.length;
            portalMantidos = portalRows.length;
            for (const p of esteiraRows) {
              const [delHeader] = await tx.execute(sql`
                DELETE FROM permissoesEstabelecimento
                WHERE id = ${Number(p.id)} AND userId = ${input.colaboradorId}
                  AND estabelecimentoId = ${Number(p.estabelecimentoId)}
                  AND somenteEsteira = 'sim'
              `);
              if (Number((delHeader as any)?.affectedRows ?? 0) !== 1) {
                throw new TRPCError({ code: "CONFLICT", message: "Conflito concorrente ao limpar vínculo somente-Esteira; operação revertida." });
              }
            }

            // Na Central SAFATLE, desabilita acessoFaturamento apenas se não houver papel gestor;
            // mantém outros módulos corporativos Safatle (Financeiro, Contratos, RH, Painel Executivo) intactos.
            await tx.execute(sql`
              UPDATE permissoesEstabelecimento
              SET acessoFaturamento = 'nao'
              WHERE userId = ${input.colaboradorId}
                AND estabelecimentoId = ${ESTABELECIMENTO_CENTRAL_SAFATLE}
                AND podeGerenciar != 'sim'
            `);
          }

          return {
            contasDevolvidasFila: devolvidas,
            permissoesEsteiraLimpas: limpas,
            hospitaisPortalMantidos: portalMantidos,
          };
        });

      const detalhes: string[] = [];
      if (contasDevolvidasFila > 0) {
        detalhes.push(`${contasDevolvidasFila} conta(s) devolvida(s) para a Fila Geral`);
      }
      if (permissoesEsteiraLimpas > 0) {
        detalhes.push(`${permissoesEsteiraLimpas} vínculo(s) hospitalar(es) somente-Esteira removido(s)`);
      }

      return {
        sucesso: true,
        contasDevolvidasFila,
        permissoesEsteiraLimpas,
        hospitaisPortalMantidos,
        mensagem:
          detalhes.length > 0
            ? `${nomeColab} removido(a) da Esteira (${detalhes.join("; ")}).`
            : `${nomeColab} removido(a) da Esteira de Faturamento.`,
      };
    }),

  // ============================================================
  // 14B. SINCRONIZAR PERMISSÕES SOMENTE DOS MEMBROS ATIVOS DA ESTEIRA
  // ============================================================
  liberarAcessoEquipeRecepcao: fabricaProcedure.mutation(async ({ ctx }) => {
    const usuario = usuarioFabrica(ctx);
    await exigirAcessoFabrica(usuario);
    if (!(await podeGerenciarMetaGlobal(usuario))) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Apenas gestores ou administradores da Fábrica podem sincronizar permissões da equipe.",
      });
    }
    const db = await obterDbFabrica();

    const [usersRes, perfisRes, hospRes] = await Promise.all([
      db.execute(sql`SELECT id, name, email, role FROM users ORDER BY id LIMIT 5000`),
      db.execute(sql`SELECT id, usuario_id, usuario_nome, observacao FROM fabrica_metas WHERE competencia = 'PERFIL' ORDER BY id DESC LIMIT 5000`),
      db.execute(sql`SELECT id FROM estabelecimentos WHERE ativo = 'sim' AND id != ${ESTABELECIMENTO_CENTRAL_SAFATLE} ORDER BY id LIMIT 1000`),
    ]);

    const listaUsuarios = extrairLinhasSql(usersRes);
    const listaHospitais = extrairLinhasSql(hospRes)
      .map((r: any) => Number(r.id))
      .filter((id) => Number.isFinite(id) && id > 0 && id !== ESTABELECIMENTO_CENTRAL_SAFATLE);

    const totalUsuariosLiberados = await db.transaction(async (tx: any) => {
      const planos: Array<{ uId: number; latest: PerfilColaboradorFabrica; plano: Awaited<ReturnType<typeof planejarPermissoesColaboradorEsteira>> }> = [];
      // Snapshot de listagem não autoriza nem exclui candidato: latest corrente decide sob lock comum.
      for (const u of [...listaUsuarios].sort((a, b) => Number(a.id) - Number(b.id))) {
        const uId = Number(u.id);
        if (!uId || u.role === "admin") continue;
        await bloquearColaboradorEsteira(tx, uId);
        const latestRes = await tx.execute(sql`SELECT id, usuario_id, usuario_nome, observacao FROM fabrica_metas WHERE competencia = 'PERFIL' AND usuario_id = ${uId} ORDER BY id DESC LIMIT 1 FOR UPDATE`);
        const rows = extrairPlanoEquipe(latestRes);
        let latest: PerfilColaboradorFabrica | null = null;
        try {
          if (rows.length === 1) latest = parsePerfilObservacao(rows[0].observacao, uId, String(u.name || `Usuário #${uId}`));
        } catch { /* Revisão corrente corrupta é inativa; nunca fallback ao histórico. */ }
        if (!perfilEstaAtivoNaEsteira(latest)) continue;
        const plano = await planejarPermissoesColaboradorEsteira(tx, usuario, uId, latest!.hospitaisPermitidos);
        planos.push({ uId, latest: latest!, plano });
      }
      // Nenhum grant/Central é escrito antes de autorizar o pedido INTEIRO.
      for (const { uId, latest, plano } of planos) {
        await sincronizarPermissoesColaboradorEsteira({
          db: tx, targetUserId: uId, hospitaisSelecionados: latest.hospitaisPermitidos,
          somenteViaSafatle: latest.somenteViaSafatle ?? true, isAdminTarget: false, plano,
        });
      }
      return planos.length;
    });

    return {
      sucesso: true,
      totalUsuariosLiberados,
      totalHospitais: listaHospitais.length,
      mensagem:
        totalUsuariosLiberados > 0
          ? `Permissões sincronizadas para ${totalUsuariosLiberados} membro(s) ativo(s) da Esteira (respeitando o modo Somente SAFATLE e os hospitais de cada perfil).`
          : "Nenhum colaborador ativo na Esteira para sincronizar. Adicione membros primeiro.",
    };
  }),

  // ============================================================
  // 15. MEU DESEMPENHO INDIVIDUAL & META NO MÊS (VISÃO DO COLABORADOR)
  // ============================================================
  // ============================================================
  // 16. ESTEIRA AMBULATORIAL: IMPORTAR LOTE XML (MÚLTIPLAS GUIAS / SADT / CONSULTAS)
  // ============================================================
  importarLoteAmbulatorialXml: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().positive("Selecione o hospital do lote"),
        convenioId: z.number().positive().optional().nullable(),
        convenioNome: z.string().optional().nullable(),
        nomeArquivo: z.string().min(1, "Informe o nome do arquivo XML"),
        conteudoBase64: z.string().min(1, "Selecione o arquivo XML do lote ambulatorial"),
        numeroLoteManual: z.string().trim().max(20, "Nº do lote deve ter no máximo 20 caracteres.").optional().nullable(),
        tipoAtendimento: z.enum(TIPOS_AMBULATORIAL_PS).default("ambulatorio_sadt"),
        entradaPuraSemComparativos: z.boolean().default(false),
        enviarDiretoSeConforme: z.boolean().default(true),
        exigirSenhaSadt: z.boolean().default(false),
        metodoEnvioConvenio: z
          .enum(["manual", "rpa_portal", "webservice_tiss"])
          .default("rpa_portal"),
        protocoloEnvio: z.string().max(120).optional().nullable(),
        confirmacaoEnvioExterno: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      await exigirSetorColaborador(
        dbOuter,
        usuario,
        ["faturamento", "recepcao", "auditoria_interna", "limpeza_prontuario"],
        [input.hospitalEstabelecimentoId]
      );

      const xmlBuffer = decodificarXmlFabricaBase64(input.conteudoBase64);
      const parseResult = await parseXML(xmlBuffer);
      if (!parseResult.success || parseResult.procedimentos.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Não foi possível extrair guias/procedimentos deste XML TISS. Verifique se o arquivo é um lote TISS válido (SADT / Consulta / Ambulatorial).",
        });
      }

      // O preflight é documental: cabeçalhos sem itens não podem desaparecer no mapa de procedimentos.
      for (const [indice, guia] of (parseResult.guias || []).entries()) {
        const numeroGuia = String(
          guia.guiaNumero || guia.numeroGuiaOperadora || guia.sequencialTransacao || `GUIA-${indice + 1}`
        ).trim();
        exigirNumeroAmbulatorial(numeroGuia, "Nº da guia");
        if (guia.itensSemCodigo > 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "O XML contém item sem código extraível. Corrija os itens antes de importar o lote." });
        }
      }
      if (parseResult.procedimentos.some(p => !String(p.codigo || "").trim())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O XML contém item sem código extraível. Corrija os itens antes de importar o lote." });
      }

      const executarNoBanco = async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["faturamento", "recepcao", "auditoria_interna", "limpeza_prontuario"], [input.hospitalEstabelecimentoId]);
        const hospitalEstabId = input.hospitalEstabelecimentoId;
        const todosProcs = parseResult.procedimentos;
        const primeiroProcGeral = todosProcs[0];

        // Um ID explícito nunca pode ser substituído por outro cadastro equivalente.
        if (input.convenioId) {
          await exigirConvenioDoEstabelecimento(usuario.id, input.convenioId, hospitalEstabId, "editar", db, { permitirSomenteEsteira: true });
        }
        const registrosAnsDistintos: string[] = [];
        // registrosANS inclui a identidade explícita de guias sem procedimentos.
        for (const registro of [...(parseResult.registrosANS || []), ...todosProcs.map(p => p.registroANS)]) {
          const rAns = String(registro || "").trim();
          if (!rAns) continue;
          if (!registrosAnsDistintos.some((existente) => registrosAnsEquivalentes(existente, rAns))) {
            registrosAnsDistintos.push(rAns);
          }
        }
        if (registrosAnsDistintos.length > 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "O arquivo XML contém guias de operadoras/registros ANS distintos no mesmo lote. Separe os lotes ou selecione o convênio manualmente.",
          });
        }
        const registroAnsXml = registrosAnsDistintos[0] || primeiroProcGeral.registroANS || null;

        const convenioResolvido = await resolverConvenioDoHospital(
          db,
          usuario.id,
          hospitalEstabId,
          input.convenioId,
          input.convenioNome,
          registroAnsXml,
          db,
        );
        const convenioIdFinal = convenioResolvido.id;
        const convenioNomeFinal = convenioResolvido.nome || input.convenioNome || "CONVÊNIO";
        const ansRegra = await ansConvenioAutorizado(db, usuario.id, { convenioId: convenioIdFinal, hospitalEstabelecimentoId: hospitalEstabId });

        let codigoPrestadorPadrao: string | null =
          primeiroProcGeral.codigoPrestadorExecutante ||
          primeiroProcGeral.codigoPrestadorOperadora ||
          null;

        if (!codigoPrestadorPadrao) {
          const [cepRows]: any = await db.execute(
              sql.raw(`
                SELECT codigoPrestador
                FROM convenioEstabelecimentoPrestador
                WHERE estabelecimentoId = ${Number(hospitalEstabId)}
                  AND convenioId = ${Number(convenioIdFinal)}
                  AND tipoPrestador = 'proprio'
                  AND ativo = 'sim'
                LIMIT 1
              `)
            );
          if (Array.isArray(cepRows) && cepRows.length > 0 && cepRows[0]?.codigoPrestador) {
            codigoPrestadorPadrao = String(cepRows[0].codigoPrestador).trim();
          }
        }
        if (!codigoPrestadorPadrao && Number(hospitalEstabId) === 3) {
          codigoPrestadorPadrao = "05562645000131";
        }

        const mapaGuias = new Map<string, typeof todosProcs>();
        for (let i = 0; i < todosProcs.length; i++) {
          const p = todosProcs[i];
          const chaveGuia =
            String(
              p.guiaNumero || p.numeroGuiaOperadora || p.sequencialTransacao || `GUIA-${i + 1}`
            ).trim() || `GUIA-${i + 1}`;
          const lista = mapaGuias.get(chaveGuia) || [];
          lista.push(p);
          mapaGuias.set(chaveGuia, lista);
        }

        const numeroLoteFinal =
          input.numeroLoteManual?.trim() ||
          primeiroProcGeral.numeroLote?.trim() ||
          `AMB-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(4).toString("hex").slice(0, 7)}`;
        exigirNumeroAmbulatorial(numeroLoteFinal, "Nº do lote");
        for (const numeroGuia of mapaGuias.keys()) exigirNumeroAmbulatorial(numeroGuia, "Nº da guia");

        // Data administrativa de recepção/cofre, nunca utilizada para precificar itens.
        const dataRecepcao = new Date();
        const dataRefBase = dataExecucaoItemAmbulatorial(primeiroProcGeral.dataExecucao) || dataRecepcao;
        const dataMetadadosGuia = (procs: typeof todosProcs) =>
          procs.map(p => dataExecucaoItemAmbulatorial(p.dataExecucao)).find((data): data is Date => data !== null) || dataRecepcao;

        const existentes = await selecionarContasAmbulatoriaisBloqueadas(db, and(
          eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
          eq(fabricaContas.convenioId, convenioIdFinal),
          eq(fabricaContas.numeroLote, numeroLoteFinal),
          inArray(fabricaContas.numeroGuia, [...mapaGuias.keys()]),
        ));
        const snapshotsExistentes = await snapshotsAmbulatoriaisBloqueados(db, existentes);
        const existentesMap = new Map<string, any>();
        for (const row of existentes) {
          const snapshot = snapshotsExistentes.get(Number(row.contaConvenioResumoId));
          const procs = mapaGuias.get(String(row.numeroGuia));
          if (!procs) throw new TRPCError({ code: "CONFLICT", message: "Identidade da guia ambulatorial alterada." });
          const competencia = dataMetadadosGuia(procs).toISOString().slice(0, 7).replace("-", "/");
          if (snapshot.competencia !== competencia) continue;
          if (Number(row.hospitalEstabelecimentoId) !== hospitalEstabId || Number(row.convenioId) !== convenioIdFinal
            || row.numeroLote !== numeroLoteFinal || existentesMap.has(String(row.numeroGuia))) {
            throw new TRPCError({ code: "CONFLICT", message: "Há mais de uma conta para a identidade ambulatorial selecionada." });
          }
          if (!mesmoTipoReimportacaoAmbulatorialPS(row.tipoAtendimento, input.tipoAtendimento)) {
            throw new TRPCError({ code: "CONFLICT", message: "O tipo selecionado difere da guia existente. Reimporte com o mesmo tipo; PS e SADT não são conversões." });
          }
          exigirEstadoAmbulatorial(row, "reimportar");
          // XML puro não substitui auditoria/decisão anterior por um resultado não avaliado.
          if (input.entradaPuraSemComparativos && (row.setorAtual !== "faturamento" || row.statusAuditoriaRegras !== "pendente"
            || row.statusSetor !== "fila" || Number(row.totalDivergenciasRegras) !== 0
            || row.protocoloEnvioConvenio || row.dataEnvioConvenio)) {
            throw new TRPCError({ code: "CONFLICT", message: "Entrada XML puro não pode substituir uma guia já auditada ou movimentada. Preserve a decisão anterior e utilize a revisão explícita." });
          }
          existentesMap.set(String(row.numeroGuia), row);
        }
        await autorizarContasAmbulatoriais(db, usuario, [...existentesMap.values()]);
        await exigirSetorColaborador(db, usuario,
          ["faturamento", "recepcao", "auditoria_interna", "limpeza_prontuario"], [hospitalEstabId]);

        const arquivoId = await criarArquivoXmlFabricaProtegido(db, {
          xml: xmlBuffer,
          nome: input.nomeArquivo || "lote_ambulatorial.xml",
          fabricaContaId: hospitalEstabId,
          estabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          usuarioId: usuario.id,
          dataReferencia: dataRefBase,
        });

        const modoPuroSemComparativos = input.entradaPuraSemComparativos === true;
        const contextoRegras = modoPuroSemComparativos
          ? null
          : await carregarContextoRegrasConvenioAmbulatorial(db, {
              hospitalEstabId,
              convenioId: convenioIdFinal,
              convenioNome: convenioNomeFinal,
              exigirSenhaSadt: input.exigirSenhaSadt,
            });

        const lotePossuiGuiasComSenha = Array.from(mapaGuias.values()).some((procs) =>
          procs.some((p) => Boolean(p.senha && String(p.senha).trim().length > 0))
        );

        const todosTissValues: any[] = [];
        const todosCcItensValues: any[] = [];

        interface GuiaProcessadaInterna {
          numeroGuia: string;
          nomePaciente: string;
          carteiraBeneficiario: string | null;
          senhaAutorizacao: string | null;
          numeroGuiaOperadora: string | null;
          dataAtendimentoStr: string;
          competenciaStr: string;
          valorTotalGuia: Decimal;
          qtdItensGuia: number;
          contaConvenioResumoId: number;
          validacao:
            | Awaited<ReturnType<typeof validarGuiaAmbulatorial>>
            | {
                statusAuditoriaRegras: "pendente";
                totalDivergencias: 0;
                scoreRisco: 0;
                erros: [];
                divergenciasPadrao: [];
                resumoMotivoRetorno: null;
              };
        }

        const guiasProcessadas: GuiaProcessadaInterna[] = [];
        let valorTotalLote = new Decimal(0);

        for (const [numeroGuia, procsGuia] of mapaGuias.entries()) {
          const p0 = procsGuia[0];
          const nomePaciente =
            (p0.pacienteNome && p0.pacienteNome.trim()) ||
            `Beneficiário Cart. ${p0.pacienteCarteirinha || numeroGuia}`;
          const carteira = p0.pacienteCarteirinha ? String(p0.pacienteCarteirinha).trim() : null;
          const senha = p0.senha ? String(p0.senha).trim() : null;
          const guiaOperadora = p0.numeroGuiaOperadora
            ? String(p0.numeroGuiaOperadora).trim()
            : null;
          const dataExecGuia = dataMetadadosGuia(procsGuia);
          const dataAtendimentoStr = dataExecGuia.toISOString().slice(0, 10);
          const competenciaStr = dataAtendimentoStr.slice(0, 7).replace("-", "/");

          let valorTotalGuia = new Decimal(0);
          const itensPadronizadosGuia: any[] = [];

          procsGuia.forEach((p, idx) => {
            const qtd = Number(p.quantidade) || 1;
            const vu = Number(p.valorUnitario) || 0;
            // Zero é total XML autoritativo em ambos os modos; só ausência permite o produto legado.
            const totalXml = p.valorTotal;
            const totalAusente = totalXml === undefined || totalXml === null;
            const vtDecimal = (totalAusente ? decimalAmbulatorial(qtd).mul(decimalAmbulatorial(vu)) : decimalAmbulatorial(totalXml)).toDecimalPlaces(2);
            const vt = vtDecimal.toNumber();
            if (!Number.isFinite(vt) || (!totalAusente && (
              (typeof totalXml !== "number" && typeof totalXml !== "string") ||
              (typeof totalXml === "string" && !String(totalXml).trim())
            ))) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "O XML contém total de item inválido. Corrija os valores antes de importar o lote." });
            }
            valorTotalGuia = valorTotalGuia.plus(vtDecimal);

            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            todosTissValues.push({
              arquivoId,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              numeroLote: numeroLoteFinal,
              sequencialTransacao: p.sequencialTransacao ? String(p.sequencialTransacao) : null,
              registroAns: p.registroANS || null,
              numeroGuiaPrestador: numeroGuia,
              numeroGuiaOperadora: guiaOperadora,
              senha,
              carteiraBeneficiario: carteira,
              sequencialItem: sequencialItemTissPorArquivo(todosTissValues.length),
              dataExecucao: dataExecucaoItemAmbulatorial(p.dataExecucao),
              tipoItem: tipoItemPadronizado,
              codigoDespesa: p.codigoDespesa || null,
              codigoTabela: p.codigoDespesa || "22",
              codigoItem: p.codigo || "00000000",
              descricaoItem: p.descricao || "Item XML Ambulatorial",
              quantidade: String(qtd),
              valorUnitario: String(vu.toFixed(2)),
              valorFaturado: String(vt.toFixed(2)),
              nomeProf: p.nomeMedico || null,
              conselhoProf: p.crmMedico || null,
              numeroConselhoProf: p.crmMedico || null,
              competencia: competenciaStr,
              dataReferencia: dataExecGuia,
              codigoPrestadorExecutante: codPrestador,
            });

            const itemCc = {
              origem: "XML" as const,
              numeroConta: numeroGuia,
              numeroGuia,
              numeroGuiaOperadora: guiaOperadora,
              numeroLote: numeroLoteFinal,
              senha,
              convenio: convenioNomeFinal,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              pacienteNome: nomePaciente,
              carteiraBeneficiario: carteira,
              dataInternacao: dataExecGuia,
              dataAlta: dataExecGuia,
              dataReferencia: dataExecGuia,
              competencia: competenciaStr,
              tipoItem: tipoItemPadronizado,
              codigoItem: p.codigo || "00000000",
              codigoItemTuss: p.codigo || "00000000",
              codigoTabela: p.codigoDespesa || "22",
              descricaoItem: p.descricao || "Item XML Ambulatorial",
              quantidade: String(qtd),
              valorUnitario: String(vu.toFixed(2)),
              valorTotal: String(vt.toFixed(2)),
              dataExecucao: dataExecucaoItemAmbulatorial(p.dataExecucao),
              profissionalExecutante: p.nomeMedico || null,
              codigoPrestadorExecutante: codPrestador,
              setor: input.tipoAtendimento === "pronto_socorro" ? "PRONTO SOCORRO" : "AMBULATÓRIO",
              arquivoId,
              statusAnalise: "pendente" as const,
            };
            todosCcItensValues.push(itemCc);
            itensPadronizadosGuia.push(itemCc);
          });

          if (!ansRegra && valorTotalGuia.gt("800")) throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme o Registro ANS canônico para guias acima de R$ 800,00 antes da importação." });
          valorTotalLote = valorTotalLote.plus(valorTotalGuia);

          const validacao: GuiaProcessadaInterna["validacao"] = modoPuroSemComparativos
            ? {
                statusAuditoriaRegras: "pendente",
                totalDivergencias: 0,
                scoreRisco: 0,
                erros: [],
                divergenciasPadrao: [],
                resumoMotivoRetorno: null,
              }
            : await validarGuiaAmbulatorial(db, contextoRegras!, {
                numeroGuia,
                nomePaciente,
                carteiraBeneficiario: carteira,
                senhaAutorizacao: senha,
                numeroGuiaOperadora: guiaOperadora,
                procedimentos: procsGuia,
                itensPadronizados: itensPadronizadosGuia,
                lotePossuiGuiasComSenha,
              });

          if (modoPuroSemComparativos) {
            if (
              validacao.statusAuditoriaRegras !== "pendente" ||
              validacao.totalDivergencias !== 0 ||
              validacao.erros.length !== 0
            ) {
              throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Validação ambulatorial incompleta. Nenhuma guia foi liberada." });
            }
          } else if (!Number.isSafeInteger(validacao.totalDivergencias) || validacao.totalDivergencias < 0
            || (validacao.statusAuditoriaRegras === "conforme" && (validacao.totalDivergencias !== 0 || validacao.erros.length !== 0))
            || (validacao.statusAuditoriaRegras === "divergente" && validacao.totalDivergencias === 0)
            || !["conforme", "divergente"].includes(validacao.statusAuditoriaRegras)) {
            throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Validação ambulatorial incompleta. Nenhuma guia foi liberada." });
          }
          for (const item of itensPadronizadosGuia) {
            item.statusAnalise = validacao.statusAuditoriaRegras;
          }

          const [resumoInsert] = await db.insert(contasConvenioResumo).values({
            numeroConta: numeroGuia,
            numeroLote: numeroLoteFinal,
            estabelecimentoId: hospitalEstabId,
            origem: "XML",
            arquivoHospitalId: arquivoId,
            convenio: convenioNomeFinal,
            convenioId: convenioIdFinal,
            pacienteNome: nomePaciente,
            carteiraBeneficiario: carteira,
            dataInternacao: dataExecGuia,
            dataAlta: dataExecGuia,
            competencia: competenciaStr,
            totalItens: procsGuia.length,
            valorTotal: String(valorTotalGuia.toFixed(2)),
            statusAnalise: validacao.statusAuditoriaRegras,
            totalDivergencias: validacao.totalDivergencias,
            totalAlertas: validacao.erros.filter((e) => e.severidade !== "critico").length,
            scoreRisco: validacao.scoreRisco,
            divergenciasGerais:
              validacao.divergenciasPadrao.length > 0 ? validacao.divergenciasPadrao : null,
            buscadoPor: usuario.id,
          });

          guiasProcessadas.push({
            numeroGuia,
            nomePaciente,
            carteiraBeneficiario: carteira,
            senhaAutorizacao: senha,
            numeroGuiaOperadora: guiaOperadora,
            dataAtendimentoStr,
            competenciaStr,
            valorTotalGuia,
            qtdItensGuia: procsGuia.length,
            contaConvenioResumoId: Number((resumoInsert as any).insertId),
            validacao,
          });
        }

        const BATCH_SIZE = 200;
        for (let i = 0; i < todosTissValues.length; i += BATCH_SIZE) {
          await db.insert(faturamentoTiss).values(todosTissValues.slice(i, i + BATCH_SIZE) as any);
        }
        if (todosProcs.length > 0 && arquivoId) {
          await persistirXmlItensAuditoriaTissEmTransacao(db, {
            arquivoId,
            estabelecimentoId: hospitalEstabId,
            convenioId: convenioIdFinal,
            itens: Array.from(mapaGuias.values()).flat().map((p, idx) => ({
              sequencialItem: sequencialItemTissPorArquivo(idx),
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              codigoTabela: p.codigoTabela || p.codigoDespesa || "22",
              proc: p,
            })),
          });
        }
        for (let i = 0; i < todosCcItensValues.length; i += BATCH_SIZE) {
          await db
            .insert(contasConvenioItens)
            .values(todosCcItensValues.slice(i, i + BATCH_SIZE) as any);
        }

        for (const g of guiasProcessadas) {
          await popularDeXmlTissArquivoRestrito(
              {
                estabelecimentoId: hospitalEstabId,
                convenioId: convenioIdFinal,
                arquivoId,
                numeroGuia: g.numeroGuia,
                numeroLote: numeroLoteFinal,
                competencia: g.competenciaStr,
                pacienteNome: g.nomePaciente,
                setor: input.tipoAtendimento === "pronto_socorro" ? "PRONTO SOCORRO" : "AMBULATÓRIO",
              },
              db
            );
        }

        await confirmarArquivoXmlFabrica(
          db,
          arquivoId,
          hospitalEstabId,
          convenioIdFinal,
          todosTissValues.length
        );

        const guiasDivergentes = guiasProcessadas.filter(
          (g) => g.validacao.statusAuditoriaRegras === "divergente"
        );
        const guiasConformes = guiasProcessadas.filter(
          (g) => g.validacao.statusAuditoriaRegras === "conforme"
        );
        const guiasPendentes = guiasProcessadas.filter(
          (g) => g.validacao.statusAuditoriaRegras === "pendente"
        );
        const lote100Conforme =
          !modoPuroSemComparativos &&
          guiasConformes.length === guiasProcessadas.length &&
          guiasProcessadas.length > 0;
        const solicitaEnvioDireto = !modoPuroSemComparativos && lote100Conforme && input.enviarDiretoSeConforme;
        const guiasRetidasAuditoriaExterna = guiasProcessadas.filter(g => ansRegra === "417548" && g.valorTotalGuia.gt("800"));
        const guiasEnviadas = solicitaEnvioDireto ? guiasProcessadas.length - guiasRetidasAuditoriaExterna.length : 0;
        const enviadoDiretoConvenio = guiasEnviadas > 0 && guiasEnviadas === guiasProcessadas.length;
        const now = new Date();
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;
        const protocoloGerado = guiasEnviadas > 0
          ? exigirConfirmacaoEnvioManual(input.confirmacaoEnvioExterno, input.metodoEnvioConvenio, input.protocoloEnvio)
          : null;

        let totalCriadas = 0;
        let totalAtualizadas = 0;

        for (const g of guiasProcessadas) {
          const existente = existentesMap.get(g.numeroGuia);
          const isDivergente = g.validacao.statusAuditoriaRegras === "divergente";
          const isPendente = g.validacao.statusAuditoriaRegras === "pendente";
          const isIpasgoAcima800 = ansRegra === "417548" && g.valorTotalGuia.gt("800");
          const enviarGuia = solicitaEnvioDireto && !isIpasgoAcima800;

          // Regra IPASGO: Ambulatorial/PS acima de R$ 800,00 deve obrigatoriamente passar pelo auditor externo do convênio
          const setorAlvo = isIpasgoAcima800
            ? "auditoria_externa"
            : enviarGuia
              ? "enviado_convenio"
              : "faturamento";
          const statusSetorAlvo = isIpasgoAcima800
            ? "fila"
            : enviarGuia
              ? "concluido"
              : isDivergente
                ? "devolvido_erro"
                : isPendente
                  ? "fila"
                  : "concluido";

          let contaId: number;

          if (existente && existente.id) {
            contaId = Number(existente.id);
            totalAtualizadas++;

            await atualizarContaAmbulatorialCondicional(db, existente, {
              convenioNome: convenioNomeFinal,
              senhaAutorizacao: g.senhaAutorizacao,
              nomePaciente: g.nomePaciente,
              setorAtual: setorAlvo,
              statusSetor: statusSetorAlvo,
              entradaSetorAtualEm: now,
              responsavelAtualId: usuario.id,
              responsavelAtualNome: usuarioNome,
              faturistaId: existente.faturistaId || usuario.id,
              faturistaNome: existente.faturistaNome || usuarioNome,
              valorFaturadoFinal: String(g.valorTotalGuia.toFixed(2)),
              totalItensXml: g.qtdItensGuia,
              arquivoXmlFinalId: arquivoId,
              contaConvenioResumoId: g.contaConvenioResumoId,
              auditorExternoNome: null,
              statusAuditoriaRegras: g.validacao.statusAuditoriaRegras,
              totalDivergenciasRegras: g.validacao.totalDivergencias,
              scoreRiscoAuditoria: g.validacao.scoreRisco,
              protocoloEnvioConvenio: enviarGuia
                ? protocoloGerado
                : null,
              metodoEnvioConvenio: enviarGuia
                ? input.metodoEnvioConvenio
                : null,
              dataEnvioConvenio: enviarGuia ? nowStr : null,
              qtdRetrabalhos: isDivergente
                ? (Number(existente.qtdRetrabalhos) || 0) + 1
                : Number(existente.qtdRetrabalhos) || 0,
              ultimoMotivoRetorno: isIpasgoAcima800
                ? `Auditoria Externa Obrigatória IPASGO: Paciente ambulatorial/PS com valor de R$ ${g.valorTotalGuia.toFixed(2)} (> R$ 800,00) deve passar pelo auditor do convênio.`
                : g.validacao.resumoMotivoRetorno,
            });

            if (!modoPuroSemComparativos) await db
              .update(fabricaErrosConta)
              .set({ corrigido: "sim", dataCorrecao: nowStr })
              .where(
                and(
                  eq(fabricaErrosConta.fabricaContaId, contaId),
                  eq(fabricaErrosConta.hospitalEstabelecimentoId, hospitalEstabId),
                  eq(fabricaErrosConta.convenioId, convenioIdFinal),
                  eq(fabricaErrosConta.corrigido, "nao")
                )
              );
          } else {
            totalCriadas++;
            const [insConta] = await db.insert(fabricaContas).values({
              hospitalEstabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              convenioNome: convenioNomeFinal,
              numeroAtendimento: g.numeroGuia,
              numeroContaHospital: g.numeroGuia,
              numeroGuia: g.numeroGuia,
              numeroLote: numeroLoteFinal,
              senhaAutorizacao: g.senhaAutorizacao,
              nomePaciente: g.nomePaciente,
              tipoAtendimento: input.tipoAtendimento,
              dataEntrada: g.dataAtendimentoStr,
              dataAlta: g.dataAtendimentoStr,
              dataRecebimentoSafatle: nowStr,
              setorAtual: setorAlvo,
              statusSetor: statusSetorAlvo,
              recepcionadoPorId: usuario.id,
              recepcionadoPorNome: usuarioNome,
              responsavelAtualId: usuario.id,
              responsavelAtualNome: usuarioNome,
              faturistaId: usuario.id,
              faturistaNome: usuarioNome,
              valorFaturadoInicial: String(g.valorTotalGuia.toFixed(2)),
              valorFaturadoFinal: String(g.valorTotalGuia.toFixed(2)),
              totalItensXml: g.qtdItensGuia,
              arquivoXmlFaturamentoId: arquivoId,
              arquivoXmlFinalId: arquivoId,
              contaConvenioResumoId: g.contaConvenioResumoId,
              auditorExternoNome: null,
              statusAuditoriaRegras: g.validacao.statusAuditoriaRegras,
              totalDivergenciasRegras: g.validacao.totalDivergencias,
              scoreRiscoAuditoria: g.validacao.scoreRisco,
              protocoloEnvioConvenio: enviarGuia ? protocoloGerado : null,
              metodoEnvioConvenio: enviarGuia ? input.metodoEnvioConvenio : null,
              dataEnvioConvenio: enviarGuia ? nowStr : null,
              qtdRetrabalhos: isDivergente ? 1 : 0,
              observacoes: isPendente
                ? `Lote XML Ambulatorial #${numeroLoteFinal} (${input.nomeArquivo}) — Entrada XML puro (sem comparativos)`
                : `Lote XML Ambulatorial #${numeroLoteFinal} (${input.nomeArquivo})`,
              ultimoMotivoRetorno: isIpasgoAcima800
                ? `Auditoria Externa Obrigatória IPASGO: Paciente ambulatorial/PS com valor de R$ ${g.valorTotalGuia.toFixed(2)} (> R$ 800,00) deve passar pelo auditor do convênio.`
                : g.validacao.resumoMotivoRetorno,
            });
            contaId = Number((insConta as any).insertId);
          }

          if (g.validacao.erros.length > 0) {
            const errosValues = g.validacao.erros.map((erro) => ({
              fabricaContaId: contaId,
              hospitalEstabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              faturistaId: usuario.id,
              faturistaNome: usuarioNome,
              auditorId: usuario.id,
              auditorNome: "Motor de Regras Ambulatorial",
              setorOrigemErro: "auditoria_interna" as const,
              tipoErro: erro.tipoErro,
              codigoItem: erro.codigoItem,
              descricaoErro: erro.descricaoErro,
              impactoFinanceiro: String((erro.impactoFinanceiro || 0).toFixed(2)),
              corrigido: "nao" as const,
            }));
            await db.insert(fabricaErrosConta).values(errosValues);
          }

          await db.insert(fabricaHistoricoFluxo).values({
            fabricaContaId: contaId,
            hospitalEstabelecimentoId: hospitalEstabId,
            setorOrigem: existente?.setorAtual || "faturamento",
            setorDestino: setorAlvo,
            acao: "xml_importado",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: String(g.valorTotalGuia.toFixed(2)),
            observacao: isDivergente
              ? `Lote Ambulatorial #${numeroLoteFinal}: Guia retida com ${g.validacao.totalDivergencias} divergência(s) nas regras do convênio.`
              : isPendente
                ? `Lote Ambulatorial #${numeroLoteFinal}: Entrada XML puro no Faturamento (sem validação comparativa — aguardando tabelas/regras).`
                : `Lote Ambulatorial #${numeroLoteFinal}: Guia validada 100% conforme nas regras do convênio.`,
          });

          if (enviarGuia) {
            await db.insert(fabricaHistoricoFluxo).values({
              fabricaContaId: contaId,
              hospitalEstabelecimentoId: hospitalEstabId,
              setorOrigem: "faturamento",
              setorDestino: "enviado_convenio",
              acao: "enviado_convenio",
              usuarioId: usuario.id,
              usuarioNome,
              dataEntradaSetor: nowStr,
              dataSaidaSetor: nowStr,
              duracaoSegundos: 0,
              valorMovimentado: String(g.valorTotalGuia.toFixed(2)),
              observacao: `Lote Ambulatorial #${numeroLoteFinal} 100% conforme — liberado automaticamente para Envio ao Convênio (${protocoloGerado}).`,
            });
          }
        }

        return {
          sucesso: true,
          arquivoId,
          numeroLote: numeroLoteFinal,
          convenioId: convenioIdFinal,
          convenioNome: convenioNomeFinal,
          entradaPuraSemComparativos: modoPuroSemComparativos,
          totalGuias: guiasProcessadas.length,
          guiasConformes: guiasConformes.length,
          guiasDivergentes: guiasDivergentes.length,
          guiasPendentes: guiasPendentes.length,
          totalItens: todosTissValues.length,
          valorTotalLote: Number(valorTotalLote.toFixed(2)),
          totalCriadas,
          totalAtualizadas,
          enviadoDiretoConvenio,
          guiasEnviadas,
          guiasRetidasAuditoriaExterna: guiasRetidasAuditoriaExterna.length,
          protocoloEnvio: protocoloGerado,
          guiasComErroResumo: guiasDivergentes.slice(0, 50).map((g) => ({
            numeroGuia: g.numeroGuia,
            nomePaciente: g.nomePaciente,
            valorTotal: g.valorTotalGuia.toNumber(),
            totalDivergencias: g.validacao.totalDivergencias,
            resumoErro: g.validacao.resumoMotivoRetorno,
            erros: g.validacao.erros,
          })),
          mensagem: `Lote importado: ${guiasProcessadas.length} guia(s); ${guiasEnviadas} com envio externo manual declarado, ${guiasRetidasAuditoriaExterna.length} retida(s) para auditoria externa, ${guiasDivergentes.length} divergente(s), ${guiasPendentes.length} pendente(s). Este endpoint não transmitiu XML.`,
        };
      };

      return await dbOuter.transaction(executarNoBanco);
    }),

  // ============================================================
  // 17. ESTEIRA AMBULATORIAL: RESUMO DOS LOTES IMPORTADOS
  // ============================================================
  resumoLotesAmbulatoriaisLimpeza: fabricaProcedure
    .input(filtrosLotesAmbulatoriaisLimpezaSchema.optional())
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitais = await resolverEscopoFabrica(usuario, input?.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitais, "limpeza_prontuario");
      return listarLotesLimpezaAmbulatorial(db, usuario, escopo.hospitais, input ?? {});
    }),

  revisaoLoteAmbulatorialLimpeza: fabricaProcedure
    .input(identidadeLoteAmbulatorialLimpezaSchema)
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      return db.transaction(async (tx) => (await carregarRevisaoLimpezaAmbulatorial(tx, usuario, input, "visualizar")).revisao);
    }),

  concluirLimpezaLoteAmbulatorial: fabricaProcedure
    .input(concluirLimpezaLoteAmbulatorialSchema)
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const db = await obterDbFabrica();
      return mutarLoteLimpezaAmbulatorial(db, input, { usuario, usuarioNome: ctx.user.name || `Usuário #${usuario.id}` }, false);
    }),

  registrarEnvioLoteAmbulatorialLimpeza: fabricaProcedure
    .input(registrarEnvioLoteAmbulatorialLimpezaSchema)
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const db = await obterDbFabrica();
      return mutarLoteLimpezaAmbulatorial(db, input, {
        usuario, usuarioNome: ctx.user.name || `Usuário #${usuario.id}`,
        camposCicloEnvio: async (tx, contas, agora) => {
          const contexto = await carregarContextoCicloConvenios(tx, [input.hospitalEstabelecimentoId]);
          return new Map(contas.map(conta => [Number(conta.id), avaliarCicloDaContaComContexto({
            ...conta, dataEnvioConvenio: toMysqlDateTime(agora), setorAtual: "enviado_convenio",
          }, contexto, agora).camposPersistencia]));
        },
      }, true);
    }),

  // ============================================================
  // IMPORTAR LOTE AMBULATORIAL DIRETO DO BANCO DO HOSPITAL (WARLEINE / ERP)
  // ============================================================
  preverLoteAmbulatorialBanco: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive(),
        numeroLote: z.string().trim().min(1).max(50),
        convenioId: z.number().int().positive().optional().nullable(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      await exigirHospitalProprietario(usuario, input.hospitalEstabelecimentoId, "visualizar", db);
      return preverLoteAmbulatorialBancoService({
        db,
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
        numeroLote: input.numeroLote,
        convenioId: input.convenioId,
      });
    }),

  importarLoteAmbulatorialBanco: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive(),
        numeroLote: z.string().trim().min(1).max(50),
        tipoAtendimento: z.enum(["ambulatorio_sadt", "pronto_socorro"]).default("ambulatorio_sadt"),
        convenioId: z.number().int().positive().optional().nullable(),
        competenciaManual: z.string().trim().max(20).optional().nullable(),
        destinoInicial: z
          .enum(["faturamento", "limpeza_prontuario", "enviado_convenio"])
          .optional()
          .default("limpeza_prontuario"),
        protocoloEnvio: z.string().trim().max(120).optional().nullable(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const db = await obterDbFabrica();
      await exigirHospitalProprietario(usuario, input.hospitalEstabelecimentoId, "editar", db);
      return importarLoteAmbulatorialBancoService({
        db,
        usuarioId: usuario.id,
        usuarioNome: ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`,
        hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
        numeroLote: input.numeroLote,
        tipoAtendimento: input.tipoAtendimento,
        convenioId: input.convenioId,
        competenciaManual: input.competenciaManual,
        destinoInicial: input.destinoInicial,
        protocoloEnvio: input.protocoloEnvio,
      });
    }),

  resumoLotesAmbulatoriais: fabricaProcedure
    .input(
      z
        .object({
          hospitalEstabelecimentoId: z.number().optional(),
          convenioId: z.number().optional(),
          tipoAtendimento: z.enum(["todos", ...TIPOS_AMBULATORIAL_PS]).default("todos"),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(
        usuario,
        input?.hospitalEstabelecimentoId,
        "visualizar"
      );
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds);
      let whereSql = sql`${filtroEscopoLeituraSql("fc.hospital_estabelecimento_id", "fc.setor_atual", escopo)}
        AND ${filtroAtendimentoSql("fc.tipo_atendimento", { escopoAtendimento: "ambulatorial_ps", tiposAtendimento: input?.tipoAtendimento && input.tipoAtendimento !== "todos" ? [input.tipoAtendimento] : undefined })}`;
      if (input?.convenioId) {
        whereSql = sql`${whereSql} AND fc.convenio_id = ${input.convenioId}`;
      }

      const [rowsResult] = await db.execute(sql`
        SELECT
          COALESCE(fc.numero_lote, 'SEM-LOTE') as numeroLote,
          fc.hospital_estabelecimento_id as hospitalEstabelecimentoId,
          e.nome as hospitalNome,
          fc.convenio_id as convenioId,
          COALESCE(fc.convenio_nome, c.nome, 'Não informado') as convenioNome,
          snap.competencia as competencia,
          fc.tipo_atendimento as tipoAtendimento,
          fc.arquivo_xml_final_id as arquivoXmlFinalId,
          MAX(fc.faturista_nome) as faturistaNome,
          COUNT(*) as totalGuias,
          SUM(CASE WHEN fc.status_auditoria_regras = 'conforme' THEN 1 ELSE 0 END) as guiasConformes,
          SUM(CASE WHEN fc.status_auditoria_regras = 'divergente' THEN 1 ELSE 0 END) as guiasDivergentes,
          SUM(CASE WHEN fc.status_auditoria_regras = 'revisado' THEN 1 ELSE 0 END) as guiasRevisadas,
          SUM(CASE WHEN fc.setor_atual IN ('enviado_convenio', 'recursos', 'finalizado') THEN 1 ELSE 0 END) as guiasEnviadas,
          SUM(CASE WHEN snap.id IS NOT NULL
            AND fc.status_auditoria_regras IN ('conforme', 'revisado') AND fc.total_divergencias_regras = 0
            AND fc.status_setor = 'concluido'
            AND fc.setor_atual IN ('recepcao', 'faturamento', 'auditoria_interna', 'auditoria_externa', 'limpeza_prontuario', 'enviado_convenio')
            THEN 0 ELSE 1 END) as guiasInelegiveis,
          SUM(COALESCE(fc.total_itens_xml, 0)) as totalItensLote,
          COALESCE(SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial)), 0) as valorTotalLote,
          MAX(fc.protocolo_envio_convenio) as protocoloEnvio,
          MAX(fc.metodo_envio_convenio) as metodoEnvio,
          MAX(fc.updated_at) as ultimaAtualizacao
        FROM fabrica_contas fc
        LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
        LEFT JOIN convenios c ON c.id = fc.convenio_id
        LEFT JOIN contas_convenio_resumo snap ON snap.id = fc.conta_convenio_resumo_id
          AND snap.estabelecimentoId = fc.hospital_estabelecimento_id
          AND (
            (snap.origem = 'XML' AND snap.convenioId = fc.convenio_id AND snap.numeroConta = fc.numero_guia
              AND snap.numeroLote = fc.numero_lote AND snap.arquivoHospitalId = fc.arquivo_xml_final_id)
            OR (snap.origem = 'BANCO_CLIENTE' AND snap.numeroLote = fc.numero_lote)
          )
        WHERE ${whereSql}
        GROUP BY
          COALESCE(fc.numero_lote, 'SEM-LOTE'),
          fc.hospital_estabelecimento_id,
          e.nome,
          fc.convenio_id,
          COALESCE(fc.convenio_nome, c.nome, 'Não informado'),
          snap.competencia,
          fc.tipo_atendimento,
          fc.arquivo_xml_final_id
        ORDER BY MAX(fc.id) DESC
        LIMIT 100
      `);

      const lotes = extrairLinhasSql(rowsResult).map((r: any) => {
        const totalGuias = Number(r.totalGuias) || 0;
        const guiasConformes = Number(r.guiasConformes) || 0;
        const guiasDivergentes = Number(r.guiasDivergentes) || 0;
        const guiasRevisadas = Number(r.guiasRevisadas) || 0;
        const guiasEnviadas = Number(r.guiasEnviadas) || 0;
        const guiasInelegiveis = Number(r.guiasInelegiveis) || 0;
        const statusLote: "enviado_convenio" | "bloqueado_divergencia" | "pronto_envio" =
          guiasEnviadas === totalGuias && totalGuias > 0
            ? "enviado_convenio"
            : guiasDivergentes > 0 || guiasInelegiveis > 0
              ? "bloqueado_divergencia"
              : "pronto_envio";

        return {
          numeroLote: String(r.numeroLote || "SEM-LOTE"),
          hospitalEstabelecimentoId: Number(r.hospitalEstabelecimentoId),
          hospitalNome: r.hospitalNome || `Hospital #${r.hospitalEstabelecimentoId}`,
          convenioId: r.convenioId ? Number(r.convenioId) : null,
          convenioNome: String(r.convenioNome || "Não informado"),
          competencia: r.competencia || null,
          tipoAtendimento: r.tipoAtendimento as TipoAmbulatorialPS,
          arquivoXmlFinalId: r.arquivoXmlFinalId ? Number(r.arquivoXmlFinalId) : null,
          faturistaNome: r.faturistaNome || null,
          totalGuias,
          guiasConformes,
          guiasDivergentes,
          guiasRevisadas,
          guiasEnviadas,
          guiasInelegiveis,
          totalItensLote: Number(r.totalItensLote) || 0,
          valorTotalLote: Number(r.valorTotalLote) || 0,
          statusLote,
          protocoloEnvio: r.protocoloEnvio || null,
          metodoEnvio: r.metodoEnvio || null,
          ultimaAtualizacao: r.ultimaAtualizacao,
        };
      });

      return {
        lotes,
        totalLotes: lotes.length,
        totalGuiasGeral: lotes.reduce((acc, l) => acc + l.totalGuias, 0),
        totalGuiasDivergentesGeral: lotes.reduce((acc, l) => acc + l.guiasDivergentes, 0),
        totalGuiasEnviadasGeral: lotes.reduce((acc, l) => acc + l.guiasEnviadas, 0),
        valorTotalGeral: lotes.reduce((acc, l) => acc + l.valorTotalLote, 0),
      };
    }),

  // ============================================================
  // 18. ESTEIRA AMBULATORIAL: JUSTIFICAR / ACEITAR DIVERGÊNCIAS E LIBERAR LOTE
  // ============================================================
  justificarELiberarGuiasAmbulatoriais: fabricaProcedure
    .input(
      z.object({
        contaIds: z.array(z.number().int().positive()).min(1),
        // Versão efetivamente apresentada ao humano, nunca relida na confirmação.
        expectedSnapshots: z.array(z.object({
          contaId: z.number().int().positive(),
          arquivoXmlFinalId: z.number().int().positive(),
          contaConvenioResumoId: z.number().int().positive(),
          updatedAt: z.string().datetime(),
        })).min(1),
        justificativa: z
          .string()
          .trim()
          .min(3, "Informe a justificativa técnica/contratual para aceitar a divergência"),
        enviarAoConvenioAgora: z.boolean().default(true),
        metodoEnvioConvenio: z
          .enum(["manual", "rpa_portal", "webservice_tiss"])
          .default("rpa_portal"),
        protocoloEnvio: z.string().max(120).optional().nullable(),
        confirmacaoEnvioExterno: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db) => {
        const contaIds = [...new Set(input.contaIds)];
        const contas = await selecionarContasAmbulatoriaisBloqueadas(db, inArray(fabricaContas.id, contaIds));
        if (contas.length !== contaIds.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Uma ou mais guias ambulatoriais não foram encontradas.",
          });
        }
        const expected = new Map(input.expectedSnapshots.map(snapshot => [snapshot.contaId, snapshot]));
        if (expected.size !== input.expectedSnapshots.length || expected.size !== contaIds.length
          || [...expected.keys()].some(id => !contaIds.includes(id))) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Informe exatamente um snapshot esperado por guia selecionada." });
        }
        // Todas as linhas estão FOR UPDATE; validar o lote inteiro antes de qualquer escrita.
        for (const conta of contas) {
          const snapshot = expected.get(Number(conta.id));
          const updatedAt = conta.updatedAt ? new Date(conta.updatedAt).getTime() : NaN;
          if (!snapshot || Number(conta.arquivoXmlFinalId) !== snapshot.arquivoXmlFinalId
            || Number(conta.contaConvenioResumoId) !== snapshot.contaConvenioResumoId
            || !Number.isFinite(updatedAt) || updatedAt !== new Date(snapshot.updatedAt).getTime()) {
            throw new TRPCError({ code: "CONFLICT", message: "Uma ou mais guias foram alteradas desde a abertura da justificativa. Atualize a esteira, confira o novo XML e abra a justificativa novamente." });
          }
        }
        for (const conta of contas) exigirEstadoAmbulatorial(conta, "revisar");
        const snapshots = await snapshotsAmbulatoriaisBloqueados(db, contas);
        await autorizarContasAmbulatoriais(db, usuario, contas);

        const irmasParaLiberar = new Map<number, any>();
        if (input.enviarAoConvenioAgora) {
          const identidades = new Map<string, IdentidadeLoteAmbulatorial>();
          for (const conta of contas) {
            const identidade = identidadeLoteAmbulatorial(conta, snapshots.get(Number(conta.contaConvenioResumoId)));
            identidades.set(JSON.stringify(identidade), identidade);
          }
          for (const identidade of identidades.values()) {
            const irmas = await carregarLoteAmbulatorialBloqueado(db, identidade);
            if (!contas.filter(c => JSON.stringify(identidadeLoteAmbulatorial(c, snapshots.get(Number(c.contaConvenioResumoId)))) === JSON.stringify(identidade))
              .every(c => irmas.some(i => Number(i.id) === Number(c.id)))) {
              throw new TRPCError({ code: "CONFLICT", message: "O lote foi alterado. Atualize a esteira." });
            }
            await autorizarContasAmbulatoriais(db, usuario, irmas);
            for (const irma of irmas) {
              if (contaIds.includes(Number(irma.id))) continue;
              exigirEstadoAmbulatorial(irma, "liberar");
              if (irma.setorAtual !== "enviado_convenio") irmasParaLiberar.set(Number(irma.id), irma);
            }
          }
        }

        if (input.enviarAoConvenioAgora) {
          for (const conta of contas) {
            await exigirAprovacaoExternaParaSaida(db, usuario.id, conta);
            const ans = await ansConvenioAutorizado(db, usuario.id, conta);
            if (exigeAuditoriaExterna(conta, ans)) throw new TRPCError({ code: "BAD_REQUEST", message: "Justifique sem envio; a revisão das divergências exige nova aprovação externa antes de liberar." });
          }
          for (const irma of irmasParaLiberar.values()) await exigirAprovacaoExternaParaSaida(db, usuario.id, irma);
          exigirConfirmacaoEnvioManual(input.confirmacaoEnvioExterno, input.metodoEnvioConvenio, input.protocoloEnvio);
        }
        const now = new Date();
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;

        for (const conta of contas) {
          const protocolo = input.enviarAoConvenioAgora ? exigirConfirmacaoEnvioManual(input.confirmacaoEnvioExterno, input.metodoEnvioConvenio, input.protocoloEnvio) : null;

          const novoSetor = input.enviarAoConvenioAgora ? "enviado_convenio" : conta.setorAtual;

          await db
            .update(fabricaErrosConta)
            .set({ corrigido: "sim", dataCorrecao: nowStr })
            .where(
              and(
                eq(fabricaErrosConta.fabricaContaId, conta.id),
                eq(fabricaErrosConta.hospitalEstabelecimentoId, conta.hospitalEstabelecimentoId),
                eq(fabricaErrosConta.convenioId, conta.convenioId),
                eq(fabricaErrosConta.corrigido, "nao")
              )
            );

          await atualizarContaAmbulatorialCondicional(db, conta, {
            auditorExternoNome: null,
            statusAuditoriaRegras: "revisado",
            totalDivergenciasRegras: 0,
            statusSetor: "concluido",
            setorAtual: novoSetor,
            entradaSetorAtualEm: novoSetor !== conta.setorAtual ? now : conta.entradaSetorAtualEm,
            auditorInternoId: usuario.id,
            auditorInternoNome: usuarioNome,
            ultimoMotivoRetorno: null,
            observacoes: `${conta.observacoes ? `${conta.observacoes} | ` : ""}Divergência revisada/justificada por ${usuarioNome}: ${input.justificativa.trim()}`,
            protocoloEnvioConvenio: input.enviarAoConvenioAgora
              ? protocolo
              : conta.protocoloEnvioConvenio,
            metodoEnvioConvenio: input.enviarAoConvenioAgora
              ? input.metodoEnvioConvenio
              : conta.metodoEnvioConvenio,
            dataEnvioConvenio: input.enviarAoConvenioAgora ? nowStr : conta.dataEnvioConvenio,
          });

          const valorMov =
            valorRegraAuditoria(conta) ?? "0.00";

          await db.insert(fabricaHistoricoFluxo).values({
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
            setorOrigem: conta.setorAtual,
            setorDestino: novoSetor,
            acao: input.enviarAoConvenioAgora ? "enviado_convenio" : "aprovado",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: valorMov,
            observacao: `Divergência ambulatorial revisada/justificada (${input.justificativa.trim()})${input.enviarAoConvenioAgora ? ` e enviada ao convênio (${protocolo})` : ""}.`,
          });
        }

        let guiasConformesLiberadasJunto = 0;
        for (const irma of irmasParaLiberar.values()) {
          const hospId = irma.hospitalEstabelecimentoId;
          const numLote = irma.numeroLote;
          const protocolo = exigirConfirmacaoEnvioManual(input.confirmacaoEnvioExterno, input.metodoEnvioConvenio, input.protocoloEnvio);
          await atualizarContaAmbulatorialCondicional(db, irma, {
            setorAtual: "enviado_convenio",
            statusSetor: "concluido",
            entradaSetorAtualEm: now,
            protocoloEnvioConvenio: protocolo,
            metodoEnvioConvenio: input.metodoEnvioConvenio,
            dataEnvioConvenio: nowStr,
          });
          await db.insert(fabricaHistoricoFluxo).values({
            fabricaContaId: irma.id,
            hospitalEstabelecimentoId: hospId,
            setorOrigem: irma.setorAtual,
            setorDestino: "enviado_convenio",
            acao: "enviado_convenio",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: String(
              irma.valorFaturadoFinal ?? irma.valorFaturadoInicial ?? "0.00"
            ),
            observacao: `Lote Ambulatorial #${numLote} desbloqueado após revisão das divergências e enviado ao convênio (${protocolo}).`,
          });
          guiasConformesLiberadasJunto++;
        }

        return {
          sucesso: true,
          totalRevisadas: contas.length,
          guiasConformesLiberadasJunto,
          mensagem: input.enviarAoConvenioAgora
            ? `${contas.length} guia(s) justificada(s)${guiasConformesLiberadasJunto > 0 ? ` + ${guiasConformesLiberadasJunto} guia(s) conforme(s) do lote` : ""} liberada(s) para Envio ao Convênio!`
            : `${contas.length} guia(s) marcada(s) como Revisadas/Justificadas!`,
        };
      });
    }),

  // ============================================================
  // 19. ESTEIRA AMBULATORIAL: LIBERAR LOTE INTEIRO PARA ENVIO AO CONVÊNIO
  // ============================================================
  liberarLoteAmbulatorialEnvio: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().positive(),
        convenioId: z.number().int().positive(),
        numeroLote: z.string().min(1),
        competencia: competenciaAmbulatorialSchema,
        tipoAtendimento: z.enum(TIPOS_AMBULATORIAL_PS).default("ambulatorio_sadt"),
        arquivoXmlFinalId: z.number().int().positive(),
        metodoEnvioConvenio: z
          .enum(["manual", "rpa_portal", "webservice_tiss"])
          .default("rpa_portal"),
        protocoloEnvio: z.string().max(120).optional().nullable(),
        confirmacaoEnvioExterno: z.boolean().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db) => {
        const contasLote = await carregarLoteAmbulatorialBloqueado(db, {
          hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
          convenioId: input.convenioId,
          numeroLote: input.numeroLote.trim(),
          competencia: input.competencia,
          arquivoXmlFinalId: input.arquivoXmlFinalId,
          tipoAtendimento: input.tipoAtendimento,
        });

        if (!contasLote.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Nenhuma guia encontrada para este lote ambulatorial.",
          });
        }

        await autorizarContasAmbulatoriais(db, usuario, contasLote);
        for (const conta of contasLote) {
          exigirEstadoAmbulatorial(conta, "liberar");
          await exigirAprovacaoExternaParaSaida(db, usuario.id, conta);
        }

        const now = new Date();
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;
        const protocolo = exigirConfirmacaoEnvioManual(input.confirmacaoEnvioExterno, input.metodoEnvioConvenio, input.protocoloEnvio);

        let liberadas = 0;
        for (const conta of contasLote) {
          if (conta.setorAtual === "enviado_convenio") continue;
          await atualizarContaAmbulatorialCondicional(db, conta, {
            setorAtual: "enviado_convenio",
            statusSetor: "concluido",
            entradaSetorAtualEm: now,
            protocoloEnvioConvenio: protocolo,
            metodoEnvioConvenio: input.metodoEnvioConvenio,
            dataEnvioConvenio: nowStr,
          });
          await db.insert(fabricaHistoricoFluxo).values({
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
            setorOrigem: conta.setorAtual,
            setorDestino: "enviado_convenio",
            acao: "enviado_convenio",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: String(
              conta.valorFaturadoFinal ?? conta.valorFaturadoInicial ?? "0.00"
            ),
            observacao: `Lote Ambulatorial #${input.numeroLote} liberado para Envio ao Convênio (${protocolo}).`,
          });
          liberadas++;
        }

        return {
          sucesso: true,
          totalLiberadas: liberadas,
          protocoloEnvio: protocolo,
          mensagem: `Lote Ambulatorial #${input.numeroLote} (${liberadas} guia(s)) enviado ao convênio com sucesso! Protocolo: ${protocolo}`,
        };
      });
    }),

  meuDesempenhoSetor: fabricaProcedure
    .input(z.object({ competencia: z.string().optional(), hospitalEstabelecimentoId: z.number().int().positive().optional(), escopoAtendimento: z.enum(ESCOPOS_ATENDIMENTO_FABRICA).default("todos"), tiposAtendimento: z.array(z.enum(fabricaTipoAtendimentoEnum)).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(usuario, input?.hospitalEstabelecimentoId, "visualizar");
      const db = await obterDbFabrica();
      const { comp, dataIni, dataFim } = intervaloMesCompetencia(input?.competencia);
      // dataIni calculado por intervaloMesCompetencia
      // dataFim calculado por intervaloMesCompetencia
      const escopo = await resolverEscopoLeituraFabrica(db, usuario, hospitalIds);
      const filtroFila = restringirAtendimentoSql(filtroEscopoLeituraSql("hospital_estabelecimento_id", "setor_atual", escopo), "tipo_atendimento", input);
      const filtroRelacionado = (tabela: "fabrica_historico_fluxo" | "fabrica_erros_conta") => sql`EXISTS (
        SELECT 1 FROM fabrica_contas escopo_fc
        WHERE escopo_fc.id = ${sql.raw(tabela + ".fabrica_conta_id")}
          AND escopo_fc.hospital_estabelecimento_id = ${sql.raw(tabela + ".hospital_estabelecimento_id")}
          AND ${restringirAtendimentoSql(filtroEscopoLeituraSql("escopo_fc.hospital_estabelecimento_id", "escopo_fc.setor_atual", escopo), "escopo_fc.tipo_atendimento", input)}
      )`;

      const [prodRes, metasRes, errosRes, filaMinhaRes] = await Promise.all([
        db.execute(sql`
          SELECT
            SUM(CASE WHEN acao = 'recepcionado' THEN 1 ELSE 0 END) as contasRecepcionadas,
            SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN 1 ELSE 0 END) as contasFaturadas,
            COALESCE(SUM(CASE WHEN (setor_origem = 'faturamento' AND setor_destino = 'auditoria_interna') OR acao = 'xml_importado' THEN valor_movimentado ELSE 0 END), 0) as valorFaturado,
            SUM(CASE WHEN setor_origem = 'auditoria_interna' AND setor_destino IN ('auditoria_externa', 'faturamento') THEN 1 ELSE 0 END) as contasAuditadasInterna,
            SUM(CASE WHEN setor_origem = 'auditoria_externa' AND setor_destino = 'limpeza_prontuario' THEN 1 ELSE 0 END) as contasAuditadasExterna,
            SUM(CASE WHEN acao = 'enviado_convenio' THEN 1 ELSE 0 END) as contasLimpasEnviadas,
            COUNT(DISTINCT fabrica_conta_id) as totalContasMovimentadas
          FROM fabrica_historico_fluxo
          WHERE usuario_id = ${usuario.id}
            AND DATE(created_at) >= ${dataIni}
            AND DATE(created_at) <= ${dataFim}
            AND ${filtroRelacionado("fabrica_historico_fluxo")}
        `),
        db.execute(sql`
          SELECT * FROM fabrica_metas
          WHERE competencia = ${comp}
            AND (usuario_id = ${usuario.id} OR usuario_id IS NULL)
            AND (${filtroHospitaisSql("hospital_estabelecimento_id", escopo.hospitais)} OR hospital_estabelecimento_id IS NULL)
          ORDER BY CASE WHEN usuario_id = ${usuario.id} THEN 0 ELSE 1 END ASC, id DESC
          LIMIT 5
        `),
        db.execute(sql`
          SELECT
            COUNT(*) as totalErros,
            SUM(CASE WHEN corrigido = 'nao' THEN 1 ELSE 0 END) as errosPendentes
          FROM fabrica_erros_conta
          WHERE faturista_id = ${usuario.id}
            AND DATE(created_at) >= ${dataIni}
            AND DATE(created_at) <= ${dataFim}
            AND ${filtroRelacionado("fabrica_erros_conta")}
        `),
        db.execute(sql`
          SELECT
            COUNT(*) as minhasEmAndamento,
            SUM(CASE WHEN status_setor = 'devolvido_erro' THEN 1 ELSE 0 END) as minhasDevolvidasErro
          FROM fabrica_contas
          WHERE responsavel_atual_id = ${usuario.id}
            AND setor_atual NOT IN ('enviado_convenio', 'finalizado')
            AND ${filtroFila}
        `),
      ]);

      const prod = extrairLinhasSql(prodRes)[0] || {};
      const metas = extrairLinhasSql(metasRes).map((m: any) => ({
        id: Number(m.id),
        setor: m.setor,
        individual: Number(m.usuario_id) === usuario.id,
        metaQuantidadeContas: Number(m.meta_quantidade_contas) || 0,
        metaValorFaturado: Number(m.meta_valor_faturado) || 0,
        metaSlaHoras: Number(m.meta_sla_horas) || 48,
      }));
      const errRow = extrairLinhasSql(errosRes)[0] || {};
      const filaRow = extrairLinhasSql(filaMinhaRes)[0] || {};

      return {
        competencia: comp,
        contasRecepcionadas: Number(prod.contasRecepcionadas) || 0,
        recepcionadasMes: Number(prod.contasRecepcionadas) || 0,
        contasFaturadas: Number(prod.contasFaturadas) || 0,
        faturadasMes: Number(prod.contasFaturadas) || 0,
        valorFaturado: Number(prod.valorFaturado) || 0,
        valorFaturadoMes: Number(prod.valorFaturado) || 0,
        contasAuditadasInterna: Number(prod.contasAuditadasInterna) || 0,
        auditadasInternaMes: Number(prod.contasAuditadasInterna) || 0,
        contasAuditadasExterna: Number(prod.contasAuditadasExterna) || 0,
        auditadasExternaMes: Number(prod.contasAuditadasExterna) || 0,
        contasLimpasEnviadas: Number(prod.contasLimpasEnviadas) || 0,
        limpasEnviadasMes: Number(prod.contasLimpasEnviadas) || 0,
        totalContasMovimentadas: Number(prod.totalContasMovimentadas) || 0,
        totalErrosNoMes: Number(errRow.totalErros) || 0,
        errosPendentesCorrecao: Number(errRow.errosPendentes) || 0,
        minhasEmAndamento: Number(filaRow.minhasEmAndamento) || 0,
        minhasDevolvidasErro: Number(filaRow.minhasDevolvidasErro) || 0,
        metas,
      };
    }),

  // ============================================================
  // 15. AGENTE DE REUNIÃO MATINAL DA ESTEIRA (MANUAL ASSISTIDA; AUTOMÁTICO INDISPONÍVEL)
  // ============================================================
  obterMinhaReuniaoMatinal: fabricaProcedure
    .input(
      z
        .object({
          dataReferencia: dataReferenciaReuniaoSchema.optional(),
          targetUsuarioId: z.number().int().positive().optional(),
          hospitalEstabelecimentoId: z.number().int().positive().optional(),
          forcarRegeracao: z.boolean().optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      return obterReuniaoMatinalIndividual({
        usuario: {
          ...usuario,
          name: ctx.user?.name ?? null,
          email: ctx.user?.email ?? null,
        },
        targetUsuarioId: input?.targetUsuarioId,
        hospitalEstabelecimentoId: input?.hospitalEstabelecimentoId,
        dataReferencia: input?.dataReferencia,
        forcarRegeracao: input?.forcarRegeracao,
        origemGeracao: input?.forcarRegeracao ? "manual" : "tempo_real",
      });
    }),

  obterReuniaoMatinalConsolidada: fabricaProcedure
    .input(
      z
        .object({
          dataReferencia: dataReferenciaReuniaoSchema.optional(),
          hospitalEstabelecimentoId: z.number().int().positive().optional(),
          forcarRegeracao: z.boolean().optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      return obterReuniaoMatinalConsolidada({
        usuario: {
          ...usuario,
          name: ctx.user?.name ?? null,
          email: ctx.user?.email ?? null,
        },
        hospitalEstabelecimentoId: input?.hospitalEstabelecimentoId,
        dataReferencia: input?.dataReferencia,
        forcarRegeracao: input?.forcarRegeracao,
        origemGeracao: input?.forcarRegeracao ? "manual" : "tempo_real",
      });
    }),

  gerarReuniaoMatinalEquipeAgora: fabricaProcedure
    .input(
      z
        .object({
          dataReferencia: dataReferenciaReuniaoSchema.optional(),
          hospitalEstabelecimentoId: z.number().int().positive().optional(),
        })
        .optional()
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      return gerarReuniaoMatinalEquipeEscopo({
        usuario: {
          ...usuario,
          name: ctx.user?.name ?? null,
          email: ctx.user?.email ?? null,
        },
        hospitalEstabelecimentoId: input?.hospitalEstabelecimentoId,
        dataReferencia: input?.dataReferencia,
      });
    }),

  // ============================================================
  // 20. SETOR 5 (LIMPEZA / ENVIO): LOTES SADT — RESUMO, UPLOAD ÚNICO PÓS-LIMPEZA,
  //     TRATAMENTO DE GUIAS RETIRADAS E ENVIO FINAL UNIFICADO DO LOTE
  // ============================================================
  resumoLotesSadtLimpeza: fabricaProcedure
    .input(
      z
        .object({
          hospitalEstabelecimentoId: z.number().optional(),
          convenioId: z.number().optional(),
          competenciaFaturamento: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(
        usuario,
        input?.hospitalEstabelecimentoId,
        "visualizar"
      );
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(
        db,
        usuario,
        hospitalIds,
        "limpeza_prontuario"
      );

      let whereSql = sql`${filtroEscopoLeituraSql("fc.hospital_estabelecimento_id", "fc.setor_atual", escopo)}
        AND fc.setor_atual = 'limpeza_prontuario'
        AND fc.tipo_atendimento = 'ambulatorio_sadt'`;
      if (input?.convenioId) {
        whereSql = sql`${whereSql} AND fc.convenio_id = ${input.convenioId}`;
      }


      const idsCiclo = await idsCompetenciaAtiva(db, whereSql, hospitalIds, input?.competenciaFaturamento);
      if (idsCiclo) whereSql = sql`${whereSql} AND ${idsCiclo.length ? sql`fc.id IN (${sql.join(idsCiclo.map(id => sql`${id}`), sql`, `)})` : sql`FALSE`}`;
      const [rowsResult] = await db.execute(sql`
        SELECT
          fc.id,
          fc.hospital_estabelecimento_id as hospitalEstabelecimentoId,
          e.nome as hospitalNome,
          fc.convenio_id as convenioId,
          COALESCE(fc.convenio_nome, c.nome, 'Não informado') as convenioNome,
          fc.numero_lote as numeroLote,
          fc.arquivo_xml_faturamento_id as arquivoXmlFaturamentoId,
          fc.arquivo_xml_final_id as arquivoXmlFinalId,
          fc.limpeza_por_id as limpezaPorId,
          fc.status_auditoria_regras as statusAuditoriaRegras,
          fc.total_divergencias_regras as totalDivergenciasRegras,
          fc.total_itens_xml as totalItensXml,
          fc.valor_faturado_inicial as valorFaturadoInicial,
          fc.valor_faturado_final as valorFaturadoFinal,
          fc.updated_at as updatedAt
        FROM fabrica_contas fc
        LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
        LEFT JOIN convenios c ON c.id = fc.convenio_id
        WHERE ${whereSql}
        ORDER BY fc.id DESC
      `);

      interface GrupoSadtAcumulado {
        chaveGrupo: string;
        hospitalEstabelecimentoId: number;
        hospitalNome: string;
        convenioId: number | null;
        convenioNome: string;
        numeroLote: string | null;
        possuiLoteDefinido: boolean;
        arquivoXmlFinalId: number | null;
        possuiXmlDisponivelEnvio: boolean;
        xmlLimpoReconciliado: boolean;
        totalGuias: number;
        guiasConformes: number;
        guiasDivergentes: number;
        guiasRevisadas: number;
        guiasPendentesRegras: number;
        totalItens: number;
        valorTotal: number;
        contaIds: number[];
        ultimaAtualizacao: string | null;
      }

      const mapaGrupos = new Map<string, GrupoSadtAcumulado>();
      for (const r of extrairLinhasSql(rowsResult)) {
        const hospId = Number(r.hospitalEstabelecimentoId);
        const convId = r.convenioId ? Number(r.convenioId) : null;
        const numLoteRaw = String(r.numeroLote || "").trim();
        const numeroLote = numLoteRaw.length > 0 ? numLoteRaw : null;
        const arqFinalId = r.arquivoXmlFinalId ? Number(r.arquivoXmlFinalId) : null;
        const arqFatId = r.arquivoXmlFaturamentoId ? Number(r.arquivoXmlFaturamentoId) : null;
        const chaveGrupo = `${hospId}:${convId ?? 0}:${numeroLote || "__SEM_LOTE__"}:${arqFinalId ?? 0}`;

        let grupo = mapaGrupos.get(chaveGrupo);
        if (!grupo) {
          grupo = {
            chaveGrupo,
            hospitalEstabelecimentoId: hospId,
            hospitalNome: r.hospitalNome || `Hospital #${hospId}`,
            convenioId: convId,
            convenioNome: String(r.convenioNome || "Não informado"),
            numeroLote,
            possuiLoteDefinido: Boolean(numeroLote),
            arquivoXmlFinalId: arqFinalId,
            possuiXmlDisponivelEnvio: Boolean(arqFinalId && numeroLote && convId),
            xmlLimpoReconciliado: false,
            totalGuias: 0,
            guiasConformes: 0,
            guiasDivergentes: 0,
            guiasRevisadas: 0,
            guiasPendentesRegras: 0,
            totalItens: 0,
            valorTotal: 0,
            contaIds: [],
            ultimaAtualizacao: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
          };
          mapaGrupos.set(chaveGrupo, grupo);
        }

        const valorGuia =
          Number(r.valorFaturadoFinal) > 0
            ? Number(r.valorFaturadoFinal)
            : Number(r.valorFaturadoInicial) || 0;
        const statusRegras = String(r.statusAuditoriaRegras || "pendente");
        const foiLimpoNaEtapa = Boolean(
          arqFinalId &&
            (r.limpezaPorId || (arqFatId && arqFinalId !== arqFatId))
        );

        grupo.totalGuias += 1;
        grupo.contaIds.push(Number(r.id));
        grupo.totalItens += Number(r.totalItensXml) || 0;
        grupo.valorTotal += valorGuia;
        if (foiLimpoNaEtapa) grupo.xmlLimpoReconciliado = true;
        if (statusRegras === "conforme") grupo.guiasConformes += 1;
        else if (statusRegras === "divergente") grupo.guiasDivergentes += 1;
        else if (statusRegras === "revisado") grupo.guiasRevisadas += 1;
        else grupo.guiasPendentesRegras += 1;

        const isoUpd = r.updatedAt ? new Date(r.updatedAt).toISOString() : null;
        if (isoUpd && (!grupo.ultimaAtualizacao || isoUpd > grupo.ultimaAtualizacao)) {
          grupo.ultimaAtualizacao = isoUpd;
        }
      }

      const lotes = Array.from(mapaGrupos.values()).map((g) => ({
        ...g,
        valorTotal: Number(g.valorTotal.toFixed(2)),
      }));

      return {
        lotes,
        totalLotes: lotes.length,
        totalGuiasSadtLimpeza: lotes.reduce((acc, l) => acc + l.totalGuias, 0),
        valorTotalSadtLimpeza: Number(
          lotes.reduce((acc, l) => acc + l.valorTotal, 0).toFixed(2)
        ),
      };
    }),

  importarXmlLimpoLoteSadt: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive("Selecione o hospital do lote"),
        convenioId: z.number().int().positive().optional().nullable(),
        convenioNome: z.string().optional().nullable(),
        nomeArquivo: z.string().min(1, "Informe o nome do arquivo XML"),
        conteudoBase64: z.string().min(1, "Selecione o arquivo XML limpo do lote SADT"),
        numeroLoteManual: z
          .string()
          .trim()
          .max(20, "Nº do lote deve ter no máximo 20 caracteres.")
          .optional()
          .nullable(),
        numeroLoteOrigem: z.string().trim().optional().nullable(),
        arquivoXmlFinalIdOrigem: z.number().int().positive().optional().nullable(),
        contaIdsEsperadasLimpeza: z.array(z.number().int().positive()).default([]),
        revisaoOrigemEsperada: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        contasAdicionaisEsperadas: z.array(z.object({ id: z.number().int().positive(), revisao: z.string().regex(/^[a-f0-9]{64}$/) })).default([]),
        exigirSenhaSadt: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      await exigirSetorColaborador(
        dbOuter,
        usuario,
        ["limpeza_prontuario", "recursos"],
        [input.hospitalEstabelecimentoId]
      );

      const xmlBuffer = decodificarXmlFabricaBase64(input.conteudoBase64);
      const parseResult = await parseXML(xmlBuffer);
      if (!parseResult.success || parseResult.procedimentos.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Não foi possível extrair guias/procedimentos deste XML TISS. Verifique se o arquivo é um lote SADT / Ambulatorial válido.",
        });
      }

      const manifestoNovo = manifestoXmlSadt(parseResult, input.numeroLoteManual);
      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], [input.hospitalEstabelecimentoId]);
        const hospitalEstabId = input.hospitalEstabelecimentoId;
        const todosProcs = parseResult.procedimentos;
        const primeiroProcGeral = todosProcs[0];

        if (input.convenioId) {
          await exigirConvenioDoEstabelecimento(
            usuario.id,
            input.convenioId,
            hospitalEstabId,
            "editar",
            db, { permitirSomenteEsteira: true });
        }

        const registrosAnsDistintos: string[] = [];
        for (const p of todosProcs) {
          const rAns = String(p.registroANS || "").trim();
          if (!rAns) continue;
          if (!registrosAnsDistintos.some((existente) => registrosAnsEquivalentes(existente, rAns))) {
            registrosAnsDistintos.push(rAns);
          }
        }
        if (registrosAnsDistintos.length > 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "O arquivo XML contém guias de operadoras/registros ANS distintos no mesmo lote. Separe as operadoras antes de persistir, inclusive com seleção manual.",
          });
        }
        const registroAnsXml = manifestoNovo.registroAns;

        const convenioResolvido = await resolverConvenioDoHospital(
          db,
          usuario.id,
          hospitalEstabId,
          input.convenioId,
          input.convenioNome,
          registroAnsXml,
          db
        );
        const convenioIdFinal = convenioResolvido.id;
        const convenioNomeFinal = convenioResolvido.nome || input.convenioNome || "CONVÊNIO";
        const ansRegraLimpeza = await ansConvenioAutorizado(db, usuario.id, { convenioId: convenioIdFinal, hospitalEstabelecimentoId: hospitalEstabId });

        const codigoPrestadorPadrao = await validarPrestadorContextoSadt(db, parseResult, hospitalEstabId, convenioIdFinal);

        const mapaGuias = new Map<string, typeof todosProcs>();
        for (let i = 0; i < todosProcs.length; i++) {
          const p = todosProcs[i];
          const chaveGuia =
            String(
              p.guiaNumero || p.numeroGuiaOperadora || p.sequencialTransacao || `GUIA-${i + 1}`
            ).trim() || `GUIA-${i + 1}`;
          const lista = mapaGuias.get(chaveGuia) || [];
          lista.push(p);
          mapaGuias.set(chaveGuia, lista);
        }

        const numeroLoteFinal = manifestoNovo.numeroLote;
        exigirNumeroAmbulatorial(numeroLoteFinal, "Nº do lote");
        for (const numeroGuia of mapaGuias.keys()) {
          exigirNumeroAmbulatorial(numeroGuia, "Nº da guia");
        }

        // O fluxo legado de XML limpo é SADT-only. PS homônima em qualquer
        // estado não pode reaparecer como conta SADT nova (nem ser convertida).
        const refsXml = [...new Set([...mapaGuias.keys(), ...todosProcs.map(p => String(p.numeroGuiaOperadora || "").trim()).filter(Boolean)])];
        const psHomonimas = await selecionarContasAmbulatoriaisBloqueadas(db, and(
          eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
          eq(fabricaContas.convenioId, convenioIdFinal),
          eq(fabricaContas.tipoAtendimento, "pronto_socorro"),
          or(inArray(fabricaContas.numeroGuia, refsXml), inArray(fabricaContas.numeroContaHospital, refsXml), inArray(fabricaContas.numeroAtendimento, refsXml))
        ));
        if (psHomonimas.length) conflitoSadt("XML limpo legado é exclusivo de SADT. Guia PS homônima deve permanecer no fluxo PS, sem conversão ou duplicação SADT.");

        // Bloqueia todas as contas pré-envio do hospital para casamento determinístico sem race condition
        const setoresPreEnvio = [
          "recepcao",
          "faturamento",
          "auditoria_interna",
          "auditoria_externa",
          "limpeza_prontuario",
        ] as const;
        const contasHospitalPreEnvio = await selecionarContasAmbulatoriaisBloqueadas(
          db,
          and(
            eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
            inArray(fabricaContas.setorAtual, [...setoresPreEnvio])
          )
        );

        const jaEnviadasMesmoLote = await selecionarContasAmbulatoriaisBloqueadas(
          db,
          and(
            eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
            eq(fabricaContas.convenioId, convenioIdFinal),
            eq(fabricaContas.tipoAtendimento, "ambulatorio_sadt"),
            eq(fabricaContas.numeroLote, numeroLoteFinal),
            inArray(fabricaContas.setorAtual, ["enviado_convenio", "recursos", "finalizado"]),
            inArray(fabricaContas.numeroGuia, [...mapaGuias.keys()])
          )
        );
        if (jaEnviadasMesmoLote.length > 0) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Encontrada(s) ${jaEnviadasMesmoLote.length} guia(s) deste Lote SADT #${numeroLoteFinal} que já constam como Enviadas ao Convênio.`,
          });
        }

        const origem = input.arquivoXmlFinalIdOrigem ? await carregarIntegridadeSadt(db, {
          hospitalEstabelecimentoId: hospitalEstabId, convenioId: convenioIdFinal,
          numeroLote: input.numeroLoteOrigem || "", arquivoXmlFinalId: input.arquivoXmlFinalIdOrigem,
        }, { exigirEvidencia: false }) : null;
        if (origem) {
          if (!input.revisaoOrigemEsperada || input.revisaoOrigemEsperada !== origem.revisao || !mesmoConjuntoSadt(input.contaIdsEsperadasLimpeza, origem.contas.map((c: any) => Number(c.id)))) conflitoSadt();
          if (origem.contas.some((c: any) => c.setorAtual !== "limpeza_prontuario")) conflitoSadt("A composição de origem não está integralmente na Limpeza.");
          await exigirSetoresLoteColaborador(db, usuario, origem.contas);
        } else if (input.contaIdsEsperadasLimpeza.length || input.numeroLoteOrigem || input.revisaoOrigemEsperada) conflitoSadt("IDs esperados exigem arquivo e revisão de origem completos.");
        const adicionais = input.contasAdicionaisEsperadas;
        if (new Set(adicionais.map(c => c.id)).size !== adicionais.length) conflitoSadt("IDs adicionais duplicados.");
        const idsReivindicados = new Set<number>();
        const matchPorGuiaXml = new Map<string, any>();
        const loteOrigemLimpo = input.numeroLoteOrigem?.trim() || null;
        const psReivindicadas = contasHospitalPreEnvio.filter((c: any) => c.tipoAtendimento === "pronto_socorro" && (
          input.contaIdsEsperadasLimpeza.includes(Number(c.id)) || adicionais.some(a => a.id === Number(c.id))
          || (input.arquivoXmlFinalIdOrigem && Number(c.arquivoXmlFinalId) === input.arquivoXmlFinalIdOrigem)
        ));
        if (psReivindicadas.length) conflitoSadt("XML limpo legado é exclusivo de SADT. Guias PS não podem ser conciliadas nem convertidas neste endpoint.");
        const elegiveisConvenio = contasHospitalPreEnvio.filter((c: any) => c.tipoAtendimento === "ambulatorio_sadt" && Number(c.convenioId) === convenioIdFinal);
        const refs = (c: any, num: string, oper: string) => [c.numeroGuia, c.numeroContaHospital, c.numeroAtendimento].filter(Boolean).some(v => String(v).trim() === num || (oper && String(v).trim() === oper));
        for (const [numeroGuia, procsGuia] of mapaGuias.entries()) {
          const oper = String(procsGuia[0].numeroGuiaOperadora || "").trim();
          const todasHom = contasHospitalPreEnvio.filter((c: any) => refs(c, numeroGuia, oper));
          if (todasHom.some((c: any) => c.tipoAtendimento === "pronto_socorro" && Number(c.convenioId) === convenioIdFinal)) {
            conflitoSadt("Guia PS homônima: XML limpo legado é exclusivo de SADT e não converte PS.");
          }
          const candidatas = elegiveisConvenio.filter((c: any) => !idsReivindicados.has(c.id) && refs(c, numeroGuia, oper) && (origem?.contas.some((o: any) => o.id === c.id) || adicionais.some(a => a.id === c.id)));
          if (candidatas.length > 1 || (todasHom.length && candidatas.length !== 1)) conflitoSadt("Guia homônima ou identidade/setor/arquivo sem IDs e revisão autorizados explícitos. Nenhuma conta foi convertida ou escolhida pelo maior ID.");
          if (candidatas.length === 1) {
            const c = candidatas[0];
            await exigirSetoresLoteColaborador(db, usuario, [c]);
            if (!origem?.contas.some((o: any) => o.id === c.id)) {
              await autorizarContasAmbulatoriais(db, usuario, [c]);
              const adicionaisAtuais = await snapshotsAdicionaisSadtBloqueados(db, [c], snapshotsAmbulatoriaisBloqueados, { manifesto: manifestoNovo, xmlHash: hashXmlSadt(xmlBuffer) });
              if (adicionaisAtuais.revisoes.get(c.id) !== adicionais.find(a => a.id === c.id)?.revisao) conflitoSadt();
            }
            exigirEstadoAmbulatorial(c, "reimportar");
            idsReivindicados.add(c.id); matchPorGuiaXml.set(numeroGuia, c);
          }
        }
        if (adicionais.some(a => !idsReivindicados.has(a.id))) conflitoSadt("Composição adicional esperada não foi integralmente encontrada no XML.");
        // Identificar guias do grupo de origem em Limpeza que NÃO vieram neste XML limpo
        const idsEsperadosSet = new Set(input.contaIdsEsperadasLimpeza);
        const guiasForaDoXml = elegiveisConvenio
          .filter((c: any) => {
            if (c.setorAtual !== "limpeza_prontuario") return false;
            if (c.tipoAtendimento !== "ambulatorio_sadt") return false;
            if (idsReivindicados.has(Number(c.id))) return false;
            if (idsEsperadosSet.size > 0) {
              return idsEsperadosSet.has(Number(c.id));
            }
            if (loteOrigemLimpo) {
              const mesmoLote = String(c.numeroLote || "").trim() === loteOrigemLimpo;
              const mesmoArquivo =
                !input.arquivoXmlFinalIdOrigem ||
                Number(c.arquivoXmlFinalId) === Number(input.arquivoXmlFinalIdOrigem);
              return mesmoLote && mesmoArquivo;
            }
            return false;
          })
          .map((c: any) => ({
            id: Number(c.id),
            numeroGuia: c.numeroGuia || c.numeroContaHospital || c.numeroAtendimento || `#${c.id}`,
            numeroAtendimento: c.numeroAtendimento || null,
            nomePaciente: c.nomePaciente || "Beneficiário",
            valor:
              Number(c.valorFaturadoFinal) > 0
                ? Number(c.valorFaturadoFinal)
                : Number(c.valorFaturadoInicial) || 0,
            numeroLoteAnterior: c.numeroLote || null,
          }));

        const dataRecepcao = new Date();
        const dataRefBase =
          dataExecucaoItemAmbulatorial(primeiroProcGeral.dataExecucao) || dataRecepcao;
        const dataMetadadosGuia = (procs: typeof todosProcs) =>
          procs
            .map((p) => dataExecucaoItemAmbulatorial(p.dataExecucao))
            .find((data): data is Date => data !== null) || dataRecepcao;

        // Salva 1 único arquivo XML no cofre para todo o lote SADT limpo
        const arquivoId = await criarArquivoXmlFabricaProtegido(db, {
          xml: xmlBuffer,
          nome: input.nomeArquivo || "lote_sadt_limpo.xml",
          fabricaContaId: hospitalEstabId,
          estabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          usuarioId: usuario.id,
          dataReferencia: dataRefBase,
        });

        const contextoRegras = await carregarContextoRegrasConvenioAmbulatorial(db, {
          hospitalEstabId,
          convenioId: convenioIdFinal,
          convenioNome: convenioNomeFinal,
          exigirSenhaSadt: input.exigirSenhaSadt,
        });

        const lotePossuiGuiasComSenha = Array.from(mapaGuias.values()).some((procs) =>
          procs.some((p) => Boolean(p.senha && String(p.senha).trim().length > 0))
        );

        const todosTissValues: any[] = [];
        const todosCcItensValues: any[] = [];

        interface GuiaLimpaProcessada {
          numeroGuia: string;
          nomePaciente: string;
          carteiraBeneficiario: string | null;
          senhaAutorizacao: string | null;
          numeroGuiaOperadora: string | null;
          dataAtendimentoStr: string;
          competenciaStr: string;
          valorTotalGuia: Decimal;
          qtdItensGuia: number;
          contaConvenioResumoId: number;
          validacao: Awaited<ReturnType<typeof validarGuiaAmbulatorial>>;
        }

        const guiasProcessadas: GuiaLimpaProcessada[] = [];
        let valorTotalLote = new Decimal(0);

        for (const [numeroGuia, procsGuia] of mapaGuias.entries()) {
          const p0 = procsGuia[0];
          const contaExistente = matchPorGuiaXml.get(numeroGuia);
          const nomePaciente =
            (p0.pacienteNome && p0.pacienteNome.trim()) ||
            (contaExistente?.nomePaciente && String(contaExistente.nomePaciente).trim()) ||
            `Beneficiário Cart. ${p0.pacienteCarteirinha || numeroGuia}`;
          const carteira = p0.pacienteCarteirinha ? String(p0.pacienteCarteirinha).trim() : null;
          const senha =
            (p0.senha ? String(p0.senha).trim() : null) ||
            contaExistente?.senhaAutorizacao ||
            null;
          const guiaOperadora = p0.numeroGuiaOperadora
            ? String(p0.numeroGuiaOperadora).trim()
            : null;
          const dataExecGuia = dataMetadadosGuia(procsGuia);
          const dataAtendimentoStr = dataExecGuia.toISOString().slice(0, 10);
          const competenciaStr = dataAtendimentoStr.slice(0, 7).replace("-", "/");

          let valorTotalGuia = new Decimal(0);
          const itensPadronizadosGuia: any[] = [];

          procsGuia.forEach((p, idx) => {
            const qtd = Number(p.quantidade) || 1;
            const vu = Number(p.valorUnitario) || 0;
            const vtDecimal = (p.valorTotal == null ? decimalAmbulatorial(qtd).mul(decimalAmbulatorial(vu)) : decimalAmbulatorial(p.valorTotal)).toDecimalPlaces(2);
            const vt = vtDecimal.toNumber();
            valorTotalGuia = valorTotalGuia.plus(vtDecimal);

            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            todosTissValues.push({
              arquivoId,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              numeroLote: numeroLoteFinal,
              sequencialTransacao: p.sequencialTransacao ? String(p.sequencialTransacao) : null,
              registroAns: p.registroANS || null,
              numeroGuiaPrestador: numeroGuia,
              numeroGuiaOperadora: guiaOperadora,
              senha,
              carteiraBeneficiario: carteira,
              sequencialItem: sequencialItemTissPorArquivo(todosTissValues.length),
              dataExecucao: dataExecucaoItemAmbulatorial(p.dataExecucao),
              tipoItem: tipoItemPadronizado,
              codigoDespesa: p.codigoDespesa || null,
              codigoTabela: codigoTabelaSadt(p),
              codigoItem: p.codigo || "00000000",
              descricaoItem: p.descricao || "Item XML Ambulatorial",
              quantidade: String(qtd),
              valorUnitario: String(vu.toFixed(2)),
              valorFaturado: String(vt.toFixed(2)),
              nomeProf: p.nomeMedico || null,
              conselhoProf: p.crmMedico || null,
              numeroConselhoProf: p.crmMedico || null,
              competencia: competenciaStr,
              dataReferencia: dataExecGuia,
              codigoPrestadorExecutante: codPrestador,
            });

            const itemCc = {
              origem: "XML" as const,
              numeroConta: numeroGuia,
              numeroGuia,
              numeroGuiaOperadora: guiaOperadora,
              numeroLote: numeroLoteFinal,
              senha,
              convenio: convenioNomeFinal,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              pacienteNome: nomePaciente,
              carteiraBeneficiario: carteira,
              dataInternacao: dataExecGuia,
              dataAlta: dataExecGuia,
              dataReferencia: dataExecGuia,
              competencia: competenciaStr,
              tipoItem: tipoItemPadronizado,
              codigoItem: p.codigo || "00000000",
              codigoItemTuss: p.codigo || "00000000",
              codigoTabela: codigoTabelaSadt(p),
              descricaoItem: p.descricao || "Item XML Ambulatorial",
              quantidade: String(qtd),
              valorUnitario: String(vu.toFixed(2)),
              valorTotal: String(vt.toFixed(2)),
              dataExecucao: dataExecucaoItemAmbulatorial(p.dataExecucao),
              profissionalExecutante: p.nomeMedico || null,
              codigoPrestadorExecutante: codPrestador,
              setor: "AMBULATÓRIO",
              arquivoId,
              statusAnalise: "pendente" as const,
            };
            todosCcItensValues.push(itemCc);
            itensPadronizadosGuia.push(itemCc);
          });

          if (!ansRegraLimpeza && valorTotalGuia.gt("800")) throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme o ANS canônico antes de conciliar guias acima de R$ 800,00." });
          valorTotalLote = valorTotalLote.plus(valorTotalGuia);

          const validacao = await validarGuiaAmbulatorial(db, contextoRegras, {
            numeroGuia,
            nomePaciente,
            carteiraBeneficiario: carteira,
            senhaAutorizacao: senha,
            numeroGuiaOperadora: guiaOperadora,
            procedimentos: procsGuia,
            itensPadronizados: itensPadronizadosGuia,
            lotePossuiGuiasComSenha,
          });

          if (
            !Number.isSafeInteger(validacao.totalDivergencias) ||
            validacao.totalDivergencias < 0 ||
            (validacao.statusAuditoriaRegras === "conforme" &&
              (validacao.totalDivergencias !== 0 || validacao.erros.length !== 0)) ||
            (validacao.statusAuditoriaRegras === "divergente" &&
              validacao.totalDivergencias === 0) ||
            !["conforme", "divergente"].includes(validacao.statusAuditoriaRegras)
          ) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Validação ambulatorial incompleta. Nenhuma guia foi atualizada.",
            });
          }

          for (const item of itensPadronizadosGuia) {
            item.statusAnalise = validacao.statusAuditoriaRegras;
          }

          const [resumoInsert] = await db.insert(contasConvenioResumo).values({
            numeroConta: numeroGuia,
            numeroLote: numeroLoteFinal,
            estabelecimentoId: hospitalEstabId,
            origem: "XML",
            arquivoHospitalId: arquivoId,
            convenio: convenioNomeFinal,
            convenioId: convenioIdFinal,
            pacienteNome: nomePaciente,
            carteiraBeneficiario: carteira,
            dataInternacao: dataExecGuia,
            dataAlta: dataExecGuia,
            competencia: competenciaStr,
            totalItens: procsGuia.length,
            valorTotal: String(valorTotalGuia.toFixed(2)),
            statusAnalise: validacao.statusAuditoriaRegras,
            totalDivergencias: validacao.totalDivergencias,
            totalAlertas: validacao.erros.filter((e) => e.severidade !== "critico").length,
            scoreRisco: validacao.scoreRisco,
            divergenciasGerais:
              validacao.divergenciasPadrao.length > 0 ? validacao.divergenciasPadrao : null,
            buscadoPor: usuario.id,
          });

          guiasProcessadas.push({
            numeroGuia,
            nomePaciente,
            carteiraBeneficiario: carteira,
            senhaAutorizacao: senha,
            numeroGuiaOperadora: guiaOperadora,
            dataAtendimentoStr,
            competenciaStr,
            valorTotalGuia,
            qtdItensGuia: procsGuia.length,
            contaConvenioResumoId: Number((resumoInsert as any).insertId),
            validacao,
          });
        }

        const BATCH_SIZE = 200;
        for (let i = 0; i < todosTissValues.length; i += BATCH_SIZE) {
          await db.insert(faturamentoTiss).values(todosTissValues.slice(i, i + BATCH_SIZE) as any);
        }
        if (todosProcs.length > 0 && arquivoId) {
          await persistirXmlItensAuditoriaTissEmTransacao(db, {
            arquivoId,
            estabelecimentoId: hospitalEstabId,
            convenioId: convenioIdFinal,
            itens: Array.from(mapaGuias.values()).flat().map((p, idx) => ({
              sequencialItem: sequencialItemTissPorArquivo(idx),
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              codigoTabela: p.codigoTabela || p.codigoDespesa || "22",
              proc: p,
            })),
          });
        }
        for (let i = 0; i < todosCcItensValues.length; i += BATCH_SIZE) {
          await db
            .insert(contasConvenioItens)
            .values(todosCcItensValues.slice(i, i + BATCH_SIZE) as any);
        }

        for (const g of guiasProcessadas) {
          await popularDeXmlTissArquivoRestrito(
            {
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              arquivoId,
              numeroGuia: g.numeroGuia,
              numeroLote: numeroLoteFinal,
              competencia: g.competenciaStr,
              pacienteNome: g.nomePaciente,
              setor: "AMBULATÓRIO",
            },
            db
          );
        }

        await confirmarArquivoXmlFabrica(
          db,
          arquivoId,
          hospitalEstabId,
          convenioIdFinal,
          todosTissValues.length
        );

        const now = new Date();
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;

        let qtdConciliadasLimpeza = 0;
        let qtdPuxadasSetorAnterior = 0;
        let qtdNovasCriadas = 0;
        const contaIdsDoLoteLimpo: number[] = [];

        for (const g of guiasProcessadas) {
          const existente = matchPorGuiaXml.get(g.numeroGuia);
          const isDivergente = g.validacao.statusAuditoriaRegras === "divergente";
          const retidaExterna = ansRegraLimpeza === "417548" && g.valorTotalGuia.gt("800");
          const setorRevisao = retidaExterna ? "auditoria_externa" : "limpeza_prontuario";
          const statusSetorAlvo = retidaExterna ? "fila" : isDivergente ? "em_andamento" : "concluido";
          let contaId: number;
          let setorAnteriorRegistro = "limpeza_prontuario";

          if (existente && existente.id) {
            contaId = Number(existente.id);
            setorAnteriorRegistro = existente.setorAtual;
            if (existente.setorAtual === "limpeza_prontuario") {
              qtdConciliadasLimpeza += 1;
            } else {
              qtdPuxadasSetorAnterior += 1;
            }

            const updates: Record<string, any> = {
              convenioId: convenioIdFinal,
              convenioNome: convenioNomeFinal,
              tipoAtendimento: "ambulatorio_sadt",
              numeroGuia: g.numeroGuia,
              numeroLote: numeroLoteFinal,
              senhaAutorizacao: g.senhaAutorizacao,
              nomePaciente: g.nomePaciente,
              setorAtual: setorRevisao,
              statusSetor: statusSetorAlvo,
              entradaSetorAtualEm:
                existente.setorAtual !== "limpeza_prontuario"
                  ? now
                  : existente.entradaSetorAtualEm || now,
              responsavelAtualId: usuario.id,
              responsavelAtualNome: usuarioNome,
              limpezaPorId: usuario.id,
              limpezaPorNome: usuarioNome,
              faturistaId: existente.faturistaId || usuario.id,
              faturistaNome: existente.faturistaNome || usuarioNome,
              valorFaturadoInicial:
                Number(existente.valorFaturadoInicial) > 0
                  ? String(existente.valorFaturadoInicial)
                  : String(g.valorTotalGuia.toFixed(2)),
              valorFaturadoFinal: String(g.valorTotalGuia.toFixed(2)),
              totalItensXml: g.qtdItensGuia,
              arquivoXmlFaturamentoId: existente.arquivoXmlFaturamentoId || arquivoId,
              arquivoXmlFinalId: arquivoId,
              contaConvenioResumoId: g.contaConvenioResumoId,
              auditorExternoNome: null,
              protocoloEnvioConvenio: null, metodoEnvioConvenio: null, dataEnvioConvenio: null,
              statusAuditoriaRegras: g.validacao.statusAuditoriaRegras,
              totalDivergenciasRegras: g.validacao.totalDivergencias,
              scoreRiscoAuditoria: g.validacao.scoreRisco,
              ultimoMotivoRetorno: g.validacao.resumoMotivoRetorno,
            };

            await atualizarContaSadtCas(db, existente, updates);

            await db
              .update(fabricaErrosConta)
              .set({ corrigido: "sim", dataCorrecao: nowStr })
              .where(
                and(
                  eq(fabricaErrosConta.fabricaContaId, contaId),
                  eq(fabricaErrosConta.hospitalEstabelecimentoId, hospitalEstabId),
                  eq(fabricaErrosConta.corrigido, "nao")
                )
              );
          } else {
            qtdNovasCriadas += 1;
            const [insConta] = await db.insert(fabricaContas).values({
              hospitalEstabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              convenioNome: convenioNomeFinal,
              numeroAtendimento: g.numeroGuia,
              numeroContaHospital: g.numeroGuia,
              numeroGuia: g.numeroGuia,
              numeroLote: numeroLoteFinal,
              senhaAutorizacao: g.senhaAutorizacao,
              nomePaciente: g.nomePaciente,
              tipoAtendimento: "ambulatorio_sadt",
              dataEntrada: g.dataAtendimentoStr,
              dataAlta: g.dataAtendimentoStr,
              dataRecebimentoSafatle: nowStr,
              setorAtual: setorRevisao,
              statusSetor: statusSetorAlvo,
              recepcionadoPorId: usuario.id,
              recepcionadoPorNome: usuarioNome,
              responsavelAtualId: usuario.id,
              responsavelAtualNome: usuarioNome,
              faturistaId: usuario.id,
              faturistaNome: usuarioNome,
              limpezaPorId: usuario.id,
              limpezaPorNome: usuarioNome,
              valorFaturadoInicial: String(g.valorTotalGuia.toFixed(2)),
              valorFaturadoFinal: String(g.valorTotalGuia.toFixed(2)),
              totalItensXml: g.qtdItensGuia,
              arquivoXmlFaturamentoId: arquivoId,
              arquivoXmlFinalId: arquivoId,
              contaConvenioResumoId: g.contaConvenioResumoId,
              auditorExternoNome: null,
              protocoloEnvioConvenio: null, metodoEnvioConvenio: null, dataEnvioConvenio: null,
              statusAuditoriaRegras: g.validacao.statusAuditoriaRegras,
              totalDivergenciasRegras: g.validacao.totalDivergencias,
              scoreRiscoAuditoria: g.validacao.scoreRisco,
              observacoes: `Incluída pelo XML Limpo do Lote SADT #${numeroLoteFinal} (${input.nomeArquivo})`,
              ultimoMotivoRetorno: g.validacao.resumoMotivoRetorno,
            });
            contaId = Number((insConta as any).insertId);
          }

          contaIdsDoLoteLimpo.push(contaId);

          if (g.validacao.erros.length > 0) {
            const errosValues = g.validacao.erros.map((erro) => ({
              fabricaContaId: contaId,
              hospitalEstabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              faturistaId: existente?.faturistaId || usuario.id,
              faturistaNome: existente?.faturistaNome || usuarioNome,
              auditorId: usuario.id,
              auditorNome: "Motor de Regras Ambulatorial (Limpeza)",
              setorOrigemErro: "limpeza_prontuario" as const,
              tipoErro: erro.tipoErro,
              codigoItem: erro.codigoItem,
              descricaoErro: erro.descricaoErro,
              impactoFinanceiro: String((erro.impactoFinanceiro || 0).toFixed(2)),
              corrigido: "nao" as const,
            }));
            await db.insert(fabricaErrosConta).values(errosValues);
          }

          await db.insert(fabricaHistoricoFluxo).values({
            fabricaContaId: contaId,
            hospitalEstabelecimentoId: hospitalEstabId,
            setorOrigem: setorAnteriorRegistro as any,
            setorDestino: setorRevisao,
            acao: "xml_importado",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: String(g.valorTotalGuia.toFixed(2)),
            observacao: `XML Limpo do Lote SADT #${numeroLoteFinal} conciliado na Limpeza (arquivo #${arquivoId}, ${g.qtdItensGuia} itens, R$ ${g.valorTotalGuia.toFixed(2)}).`,
          });
        }

        const lotePersistido = await carregarIntegridadeSadt(db, { hospitalEstabelecimentoId: hospitalEstabId, convenioId: convenioIdFinal, numeroLote: numeroLoteFinal, arquivoXmlFinalId: arquivoId }, { exigirEvidencia: false });
        await gravarEvidenciaSadt(db, lotePersistido);
        for (const retirada of guiasForaDoXml) {
          const conta = origem!.contas.find((c: any) => c.id === retirada.id);
          const snap = origem!.snapshots.find((s: any) => s.id === conta.contaConvenioResumoId);
          const detalhes = { ...detalhesSnapshotSadt(snap), sadtRetirada: await criarProvaRetiradaSadt(db, conta, snap, origem!, lotePersistido) };
          await atualizarMetadadosRetiradaSadtCas(db, snap, detalhes);
        }
        const vigente = await carregarIntegridadeSadt(db, { hospitalEstabelecimentoId: hospitalEstabId, convenioId: convenioIdFinal, numeroLote: numeroLoteFinal, arquivoXmlFinalId: arquivoId });
        const retiradasComRevisao = [];
        for (const retirada of guiasForaDoXml) {
          const conta = origem!.contas.find((c: any) => c.id === retirada.id);
          const [snap] = await db.select().from(contasConvenioResumo).where(eq(contasConvenioResumo.id, conta.contaConvenioResumoId)).for("update");
          retiradasComRevisao.push({ ...retirada, revisaoEsperada: revisaoContaSadt(conta, snap) });
        }
        const guiasConformes = guiasProcessadas.filter(
          (g) => g.validacao.statusAuditoriaRegras === "conforme"
        );
        const guiasDivergentes = guiasProcessadas.filter(
          (g) => g.validacao.statusAuditoriaRegras === "divergente"
        );

        return {
          sucesso: true,
          arquivoId,
          hospitalEstabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          convenioNome: convenioNomeFinal,
          numeroLote: numeroLoteFinal,
          totalGuiasXml: guiasProcessadas.length,
          qtdConciliadasLimpeza,
          qtdPuxadasSetorAnterior,
          qtdNovasCriadas,
          guiasConformes: guiasConformes.length,
          guiasDivergentes: guiasDivergentes.length,
          guiasRetidasAuditoriaExterna: guiasProcessadas.filter(g => ansRegraLimpeza === "417548" && g.valorTotalGuia.gt("800")).length,
          totalItensLote: todosTissValues.length,
          valorTotalLote: Number(valorTotalLote.toFixed(2)),
          contaIdsDoLoteLimpo,
          guiasForaDoXml: retiradasComRevisao,
          revisaoEsperada: vigente.revisao,
          revisaoOrigemEsperada: origem?.revisao || null,
          guiasComDivergenciaResumo: guiasDivergentes.slice(0, 30).map((g) => ({
            numeroGuia: g.numeroGuia,
            nomePaciente: g.nomePaciente,
            valorTotal: g.valorTotalGuia.toNumber(),
            totalDivergencias: g.validacao.totalDivergencias,
            resumoErro: g.validacao.resumoMotivoRetorno,
          })),
          mensagem:
            guiasProcessadas.some(g => ansRegraLimpeza === "417548" && g.valorTotalGuia.gt("800"))
              ? "XML conciliado; há guias retidas para nova aprovação externa da revisão atual. Não houve envio externo."
              : guiasForaDoXml.length > 0
              ? `XML Limpo do Lote SADT #${numeroLoteFinal} conciliado (${guiasProcessadas.length} guias no arquivo, R$ ${valorTotalLote.toFixed(2)})! Atenção: ${guiasForaDoXml.length} guia(s) que estavam na Limpeza não constam neste XML — escolha abaixo como tratá-las.`
              : `XML Limpo do Lote SADT #${numeroLoteFinal} conciliado com sucesso (${guiasProcessadas.length} guias, R$ ${valorTotalLote.toFixed(2)}) — confirme manualmente somente após envio assistido e revisão elegível!`,
        };
      });
    }),

  tratarGuiasRetiradasLoteSadt: fabricaProcedure
    .input(
      z.object({
        contaIds: z.array(z.number().int().positive()).min(1),
        arquivoConciliadoId: z.number().int().positive(),
        revisaoOrigemEsperada: z.string().regex(/^[a-f0-9]{64}$/),
        revisoesEsperadas: z.array(z.object({ id: z.number().int().positive(), revisao: z.string().regex(/^[a-f0-9]{64}$/) })).min(1),
        acao: z.enum(["manter_limpeza_sem_lote", "devolver_faturamento"]),
        tipoErro: z
          .enum([
            "regra_gabarito",
            "item_faltante",
            "quantidade_divergente",
            "preco_divergente",
            "falha_prontuario",
            "dados_cadastrais",
            "autorizacao_senha",
            "outro",
          ])
          .default("autorizacao_senha"),
        motivo: z.string().trim().max(2000).optional().nullable(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db: any) => {
        const contaIds = [...new Set(input.contaIds)];
        const contas = await selecionarContasAmbulatoriaisBloqueadas(
          db,
          inArray(fabricaContas.id, contaIds)
        );
        if (contaIds.length !== input.contaIds.length) conflitoSadt("IDs de retirada duplicados.");
        if (contas.length !== contaIds.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Uma ou mais guias selecionadas não foram encontradas.",
          });
        }

        const hospIds = [...new Set(contas.map((c: any) => Number(c.hospitalEstabelecimentoId)))];
        for (const hId of hospIds) {
          await exigirHospitalProprietario(usuario, hId, "editar", db);
        }
        await exigirSetorColaborador(db, usuario, ["limpeza_prontuario", "recursos"], hospIds);

        for (const c of contas) {
          if (c.tipoAtendimento !== "ambulatorio_sadt" || c.setorAtual !== "limpeza_prontuario") {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Apenas guias SADT que estão no Setor de Limpeza podem receber este tratamento.",
            });
          }
        }

        await autorizarContasAmbulatoriais(db, usuario, contas);
        if (!mesmoConjuntoSadt(contaIds, input.revisoesEsperadas.map(r => r.id))) conflitoSadt();
        for (const c of contas) await exigirRetiradaSadt(db, c, input.arquivoConciliadoId, input.revisaoOrigemEsperada, input.revisoesEsperadas.find(r => r.id === c.id)!.revisao);
        const now = new Date();
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;
        const motivoFinal =
          input.motivo?.trim() ||
          (input.acao === "devolver_faturamento"
            ? "Guia retirada do arquivo XML final do Lote SADT durante a limpeza — verificar pendência/autorização."
            : "Guia desvinculada do lote enviado e mantida na fila de Limpeza para próxima remessa SADT.");

        if (input.acao === "devolver_faturamento") {
          for (const id of [...new Set<number>(contas.map((c: any) => Number(c.faturistaId)).filter(Boolean))].sort((a, b) => a - b)) {
            await bloquearColaboradorEsteira(db, id);
            await exigirColaboradorNoEscopo(id, contas.filter((c: any) => Number(c.faturistaId) === id).map((c: any) => c.hospitalEstabelecimentoId), db, ["faturamento"], true);
          }
        }

        for (const conta of contas) {
          const loteAntigo = conta.numeroLote ? `#${conta.numeroLote}` : "anterior";
          const valorMov =
            Number(conta.valorFaturadoFinal) > 0
              ? String(conta.valorFaturadoFinal)
              : String(conta.valorFaturadoInicial || "0.00");

          let historicoResult: any;
          if (input.acao === "manter_limpeza_sem_lote") {
            await atualizarContaSadtCas(db, conta, {
                numeroLote: null,
                arquivoXmlFinalId: null,
                statusSetor: "fila",
                limpezaPorId: usuario.id,
                limpezaPorNome: usuarioNome,
                observacoes: `${conta.observacoes ? `${conta.observacoes} | ` : ""}Retirada do Lote SADT ${loteAntigo} na limpeza (${motivoFinal})`,
              });

            historicoResult = await db.insert(fabricaHistoricoFluxo).values({
              fabricaContaId: conta.id,
              hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
              setorOrigem: "limpeza_prontuario",
              setorDestino: "limpeza_prontuario",
              acao: "assumido",
              usuarioId: usuario.id,
              usuarioNome,
              dataEntradaSetor: nowStr,
              dataSaidaSetor: nowStr,
              duracaoSegundos: 0,
              valorMovimentado: valorMov,
              observacao: `Guia SADT retirada do Lote ${loteAntigo} e mantida em Limpeza aguardando próximo lote: ${motivoFinal}`,
            });
          } else {
            await atualizarContaSadtCas(db, conta, {
                numeroLote: null,
                arquivoXmlFinalId: null,
                setorAtual: "faturamento",
                statusSetor: "devolvido_erro",
                entradaSetorAtualEm: now,
                responsavelAtualId: conta.faturistaId || null,
                responsavelAtualNome: conta.faturistaNome || null,
                limpezaPorId: usuario.id,
                limpezaPorNome: usuarioNome,
                qtdRetrabalhos: (Number(conta.qtdRetrabalhos) || 0) + 1,
                ultimoMotivoRetorno: motivoFinal,
              });

            await db.insert(fabricaErrosConta).values({
              fabricaContaId: conta.id,
              hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
              convenioId: conta.convenioId,
              faturistaId: conta.faturistaId,
              faturistaNome: conta.faturistaNome || "Não atribuído",
              auditorId: usuario.id,
              auditorNome: usuarioNome,
              setorOrigemErro: "limpeza_prontuario",
              tipoErro: input.tipoErro,
              codigoItem: null,
              descricaoErro: motivoFinal,
              impactoFinanceiro: "0.00",
              corrigido: "nao",
            });

            historicoResult = await db.insert(fabricaHistoricoFluxo).values({
              fabricaContaId: conta.id,
              hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
              setorOrigem: "limpeza_prontuario",
              setorDestino: "faturamento",
              acao: "devolvido_erro",
              usuarioId: usuario.id,
              usuarioNome,
              dataEntradaSetor: nowStr,
              dataSaidaSetor: nowStr,
              duracaoSegundos: 0,
              valorMovimentado: valorMov,
              observacao: `Guia SADT fora do XML limpo do Lote ${loteAntigo} — devolvida ao Faturamento: ${motivoFinal}`,
            });
          }
          affectedSadt(historicoResult);
          const historicoId = Number((Array.isArray(historicoResult) ? historicoResult[0] : historicoResult)?.insertId);
          if (!Number.isSafeInteger(historicoId) || historicoId <= 0) conflitoSadt("Histórico da retirada SADT não confirmado.");
          await gravarTratamentoRetiradaSadt(db, conta, input.acao, usuario.id, now, historicoId);
        }

        return {
          sucesso: true,
          totalProcessadas: contas.length,
          contaIdsProcessadas: contaIds,
          acao: input.acao,
          mensagem:
            input.acao === "manter_limpeza_sem_lote"
              ? `${contas.length} guia(s) desvinculada(s) do lote e mantida(s) na fila de Limpeza para próxima remessa.`
              : `${contas.length} guia(s) devolvida(s) ao Setor de Faturamento para correção.`,
        };
      });
    }),

  revisoesGuiasAdicionaisSadt: fabricaProcedure.input(z.object({ hospitalEstabelecimentoId: z.number().int().positive(), convenioId: z.number().int().positive(), contaIds: z.array(z.number().int().positive()).min(1) })).query(async ({ input, ctx }) => {
    const usuario = usuarioFabrica(ctx);
    await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
    const dbOuter = await obterDbFabrica();
    return dbOuter.transaction(async (db: any) => {
      const contas = await selecionarContasAmbulatoriaisBloqueadas(db, inArray(fabricaContas.id, input.contaIds));
      if (!mesmoConjuntoSadt(input.contaIds, contas.map((c: any) => Number(c.id))) || contas.some((c: any) => c.tipoAtendimento !== "ambulatorio_sadt" || Number(c.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId || Number(c.convenioId) !== input.convenioId)) conflitoSadt("IDs adicionais não correspondem a SADT autorizado deste hospital/convênio.");
      await autorizarContasAmbulatoriais(db, usuario, contas);
      const adicionaisAtuais = await snapshotsAdicionaisSadtBloqueados(db, contas, snapshotsAmbulatoriaisBloqueados);
      for (const c of contas) exigirEstadoAmbulatorial(c, "reimportar");
      return contas.map((c: any) => ({ id: Number(c.id), revisao: adicionaisAtuais.revisoes.get(c.id)! }));
    });
  }),

  // Revisão lida do produto, nunca de IDs/fingerprints inventados pelo cliente.
  revisaoLoteSadt: fabricaProcedure.input(z.object({ hospitalEstabelecimentoId: z.number().int().positive(), convenioId: z.number().int().positive(), numeroLote: z.string().trim().min(1), arquivoXmlFinalId: z.number().int().positive() })).query(async ({ input, ctx }) => {
    const usuario = usuarioFabrica(ctx);
    await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
    const dbOuter = await obterDbFabrica();
    return dbOuter.transaction(async (db: any) => {
      await exigirConvenioDoEstabelecimento(usuario.id, input.convenioId, input.hospitalEstabelecimentoId, "editar", db, { permitirSomenteEsteira: true });
      const lote = await carregarIntegridadeSadt(db, input, { exigirEvidencia: false });
      await autorizarContasAmbulatoriais(db, usuario, lote.contas);
      return { revisaoEsperada: lote.revisao, contaIds: lote.contas.map((c: any) => Number(c.id)) };
    });
  }),

  enviarLoteSadtConvenio: fabricaProcedure.input(z.object({
    hospitalEstabelecimentoId: z.number().int().positive(), convenioId: z.number().int().positive(),
    numeroLote: z.string().trim().min(1), arquivoXmlFinalId: z.number().int().positive(),
    contaIds: z.array(z.number().int().positive()).min(1), revisaoEsperada: z.string().regex(/^[a-f0-9]{64}$/),
    metodoEnvioConvenio: z.enum(["manual", "rpa_portal", "webservice_tiss"]).default("manual"),
    protocoloEnvio: z.string().max(120).optional().nullable(), confirmarEnvioManual: z.boolean().default(false),
    permitirComDivergenciaRegra: z.boolean().default(false), justificativaDivergencia: z.string().max(2000).optional().nullable(),
  })).mutation(async ({ input, ctx }) => {
    // Este endpoint NÃO transmite. O único adapter existente é assistido (RPA portal).
    if (input.metodoEnvioConvenio !== "manual") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Método não implementado neste endpoint. Use o modo assistido existente no portal e, após envio externo, confirme manualmente com protocolo. Não há autodispatch/SOAP." });
    const protocolo = input.protocoloEnvio?.trim();
    if (!input.confirmarEnvioManual || !protocolo || protocolo.length < 4 || /^PROT-SADT-/i.test(protocolo) || /[\u0000-\u001f]/.test(protocolo)) throw new TRPCError({ code: "BAD_REQUEST", message: "Confirme explicitamente que o arquivo foi enviado externamente e informe o protocolo fornecido pelo convênio; o sistema não gera protocolo." });
    protocoloExternoReal(protocolo);
    const usuario = usuarioFabrica(ctx);
    await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
    const dbOuter = await obterDbFabrica();
    return dbOuter.transaction(async (db: any) => {
      await exigirConvenioDoEstabelecimento(usuario.id, input.convenioId, input.hospitalEstabelecimentoId, "editar", db, { permitirSomenteEsteira: true });
      const lote = await carregarIntegridadeSadt(db, input);
      await autorizarContasAmbulatoriais(db, usuario, lote.contas);
      if (!mesmoConjuntoSadt(input.contaIds, lote.contas.map((c: any) => Number(c.id))) || input.revisaoEsperada !== lote.revisao) conflitoSadt();
      // Justificativa no envio não altera apenas a conta: sem homologação coerente, falha sem DML.
      await carregarIntegridadeSadt(db, input, { exigirElegivel: true });
      for (const conta of lote.contas) await exigirAprovacaoExternaParaSaida(db, usuario.id, conta);
      const now = new Date(); const nowStr = toMysqlDateTime(now);
      const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;
      const ctxCicloEnvio = await carregarContextoCicloConvenios(db, [input.hospitalEstabelecimentoId]);
      let valorTotalEnviado = 0;
      for (const conta of lote.contas) {
        const valor = Number(valorRegraAuditoria(conta) ?? "0.00"); valorTotalEnviado += valor;
        const camposCiclo = avaliarCicloDaContaComContexto(
              {
                convenioId: conta.convenioId,
                dataEntrada: conta.dataEntrada,
                dataAlta: conta.dataAlta,
                dataRecebimentoSafatle: conta.dataRecebimentoSafatle,
                dataEnvioConvenio: nowStr,
                setorAtual: "enviado_convenio",
              },
              ctxCicloEnvio,
              now
            ).camposPersistencia;
        await atualizarContaSadtCas(db, conta, { setorAtual: "enviado_convenio", statusSetor: "concluido", entradaSetorAtualEm: now, limpezaPorId: usuario.id, limpezaPorNome: usuarioNome, protocoloEnvioConvenio: protocolo, metodoEnvioConvenio: "manual", dataEnvioConvenio: nowStr, ...camposCiclo });
        affectedSadt(await db.insert(fabricaHistoricoFluxo).values({ fabricaContaId: conta.id, hospitalEstabelecimentoId: input.hospitalEstabelecimentoId, setorOrigem: "limpeza_prontuario", setorDestino: "enviado_convenio", acao: "enviado_convenio", usuarioId: usuario.id, usuarioNome, dataEntradaSetor: nowStr, dataSaidaSetor: nowStr, duracaoSegundos: 0, valorMovimentado: valor.toFixed(2), observacao: `Confirmação declarada pelo operador após envio manual assistido; arquivo #${lote.arquivo.id}, revisão ${lote.revisao}, protocolo externo informado: ${protocolo}. Este endpoint não transmitiu XML.` }));
      }
      const publicadas = await selecionarContasAmbulatoriaisBloqueadas(db, inArray(fabricaContas.id, input.contaIds));
      if (!mesmoConjuntoSadt(input.contaIds, publicadas.map((c: any) => Number(c.id))) || publicadas.some((c: any) => c.setorAtual !== "enviado_convenio" || c.statusSetor !== "concluido" || c.protocoloEnvioConvenio !== protocolo)) conflitoSadt("Readback das guias SADT não confirmou publicação manual; operação desfeita.");
      return { sucesso: true, numeroLote: input.numeroLote, protocoloEnvio: protocolo, totalGuiasEnviadas: lote.contas.length, valorTotalEnviado: Number(valorTotalEnviado.toFixed(2)), mensagem: `Confirmação manual registrada para ${lote.contas.length} guias. Não houve transmissão por este endpoint.` };
    });
  }),

  // ============================================================
  // 21. LOTES DE INTERNAÇÃO (MÚLTIPLAS CONTAS POR LOTE — QUANTIDADE LIVRE)
  //     - SETOR 2 (FATURAMENTO): DISTRIBUIÇÃO DE 1 XML DE LOTE PARA MÚLTIPLAS CONTAS
  //     - SETOR 5 (LIMPEZA / ENVIO): RESUMO DE LOTES, AGRUPAMENTO MANUAL,
  //       UPLOAD ÚNICO DO XML LIMPO (VINCULANDO APENAS CONTAS NA LIMPEZA + ALERTA DE GUIAS FORA DA FILA),
  //       TRATAMENTO DE CONTAS RETIRADAS E ENVIO ÚNICO COM PROTOCOLO COMPARTILHADO
  // ============================================================

  importarLoteInternacaoFaturamentoXml: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive("Selecione o hospital do lote"),
        convenioId: z.number().int().positive().optional().nullable(),
        convenioNome: z.string().optional().nullable(),
        nomeArquivo: z.string().min(1, "Informe o nome do arquivo XML"),
        conteudoBase64: z.string().min(1, "Selecione o arquivo XML do lote de internação"),
        numeroLoteManual: z.string().trim().max(64).optional().nullable(),
        avancarSetorAutomatico: z.boolean().default(true),
        contaIdsFiltro: z.array(z.number().int().positive()).max(MAX_CONTAS_LOTE_INTERNACAO).optional(),
        idempotencyKey: z.string().trim().min(1).max(128).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      await exigirSetorColaborador(
        dbOuter,
        usuario,
        ["faturamento", "recepcao", "auditoria_interna"],
        [input.hospitalEstabelecimentoId]
      );

      const xmlBuffer = decodificarXmlFabricaBase64(input.conteudoBase64);
      const xmlHash = hashXmlSadt(xmlBuffer);
      const parseResult = await parseXML(xmlBuffer);
      const { manifesto, mapaGuias, valoresPorGuia } = manifestoXmlInternacao(
        parseResult,
        input.numeroLoteManual,
      );

      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["faturamento", "recepcao", "auditoria_interna"], [input.hospitalEstabelecimentoId]);
        const hospitalEstabId = input.hospitalEstabelecimentoId;
        const todosProcs = parseResult.procedimentos;
        const primeiroProcGeral = todosProcs[0];

        if (input.convenioId) {
          await exigirConvenioDoEstabelecimento(
            usuario.id,
            input.convenioId,
            hospitalEstabId,
            "editar",
            db,
            { permitirSomenteEsteira: true }
          );
        }

        const convenioResolvido = await resolverConvenioDoHospital(
          db,
          usuario.id,
          hospitalEstabId,
          input.convenioId,
          input.convenioNome,
          manifesto.registroAns,
          db
        );
        const convenioIdFinal = convenioResolvido.id;
        const convenioNomeFinal = convenioResolvido.nome || input.convenioNome || "CONVÊNIO";
        const numeroLoteFinal = manifesto.numeroLote;

        const filtroIds = input.contaIdsFiltro?.length ? [...new Set(input.contaIdsFiltro.map(Number))] : null;
        const condicoesPool = [
          eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
          eq(fabricaContas.convenioId, convenioIdFinal),
          inArray(fabricaContas.tipoAtendimento, [...TIPOS_INTERNACAO_LOTE]),
          inArray(fabricaContas.setorAtual, ["faturamento", "recepcao"]),
        ];
        if (filtroIds) {
          condicoesPool.push(inArray(fabricaContas.id, filtroIds));
        }

        const contasPoolRaw = await db
          .select()
          .from(fabricaContas)
          .where(and(...condicoesPool))
          .limit(MAX_POOL_LOOKUP_INTERNACAO + 1)
          .for("update");
        if (contasPoolRaw.length > MAX_POOL_LOOKUP_INTERNACAO) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `A fila de Faturamento excede o limite de ${MAX_POOL_LOOKUP_INTERNACAO} contas por importação. Selecione as contas específicas antes de importar.`,
          });
        }

        const contasElegiveisFaturamento = [...contasPoolRaw].sort((a: any, b: any) => {
          const aFat = a.setorAtual === "faturamento" ? 0 : 1;
          const bFat = b.setorAtual === "faturamento" ? 0 : 1;
          if (aFat !== bFat) return aFat - bFat;
          return Number(a.id) - Number(b.id);
        });

        const idsReivindicados = new Set<number>();
        const matchPorGuiaXml = new Map<string, any>();
        const guiasForaDaFilaFaturamento: Array<{
          numeroGuia: string;
          nomePaciente: string;
          valorTotal: number;
          qtdItens: number;
          setorEncontrado: string | null;
          motivo: string;
        }> = [];

        for (const [numeroGuia, procsGuia] of mapaGuias.entries()) {
          const p0 = procsGuia[0];
          const valorTotalGuia = valoresPorGuia.get(numeroGuia) ?? new Decimal(0);
          const contaEncontrada = casarGuiaInternacaoEstrita({
            numeroGuiaXml: numeroGuia,
            procsGuia,
            poolConvenio: contasElegiveisFaturamento,
            hospitalEstabId,
            convenioIdFinal,
            idsUsados: idsReivindicados,
          });
          if (contaEncontrada) {
            idsReivindicados.add(Number(contaEncontrada.id));
            matchPorGuiaXml.set(numeroGuia, contaEncontrada);
          } else {
            guiasForaDaFilaFaturamento.push({
              numeroGuia,
              nomePaciente: p0.pacienteNome?.trim() || "Paciente não informado no XML",
              valorTotal: Number(valorTotalGuia.toFixed(2)),
              qtdItens: procsGuia.length,
              setorEncontrado: null,
              motivo: "Guia não localizada na fila de Recepção/Faturamento deste hospital e convênio.",
            });
          }
        }

        // Bloqueia integralmente XML que contenha guias fora da fila ou de outro convênio
        if (matchPorGuiaXml.size === 0 || guiasForaDaFilaFaturamento.length > 0) {
          const resumoFora = guiasForaDaFilaFaturamento
            .slice(0, 5)
            .map((g) => `#${g.numeroGuia} (${g.motivo})`)
            .join("; ");
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Importação bloqueada: todas as ${mapaGuias.size} guia(s) do XML devem corresponder a contas na fila de Recepção/Faturamento do mesmo hospital e convênio. Divergências: ${resumoFora}`,
          });
        }

        // Proteção contra retry após COMMIT com ACK perdido (evita duplicar snapshot/arquivo)
        const snapIdsExistentes = [...matchPorGuiaXml.values()]
          .map((c: any) => Number(c.contaConvenioResumoId))
          .filter((id) => Number.isSafeInteger(id) && id > 0);
        if (snapIdsExistentes.length > 0) {
          const snapsExistentes = await db
            .select()
            .from(contasConvenioResumo)
            .where(inArray(contasConvenioResumo.id, snapIdsExistentes))
            .for("update");
          const duplicado = snapsExistentes.some((s: any) => {
            const ev = evidenciaSnapshotInternacao(s);
            return ev && ev.xmlHash === xmlHash && ev.manifesto.numeroLote === numeroLoteFinal;
          });
          if (duplicado) {
            conflitoInternacao(
              "Este arquivo XML já foi importado anteriormente para estas contas (mesmo hash e lote). Atualize a tela antes de tentar novamente.",
            );
          }
        }

        let codigoPrestadorPadrao: string | null =
          primeiroProcGeral.codigoPrestadorExecutante ||
          primeiroProcGeral.codigoPrestadorOperadora ||
          null;
        if (!codigoPrestadorPadrao && Number(hospitalEstabId) === 3) {
          codigoPrestadorPadrao = "05562645000131";
        }

        const primeiroMatch = Array.from(matchPorGuiaXml.values())[0];
        const arquivoId = await criarArquivoXmlFabricaProtegido(db, {
          xml: xmlBuffer,
          nome: input.nomeArquivo || "lote_internacao_faturamento.xml",
          fabricaContaId: Number(primeiroMatch.id),
          estabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          usuarioId: usuario.id,
          dataReferencia: parseDataCivilFabrica(primeiroMatch.dataAlta || primeiroMatch.dataEntrada),
        });

        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;

        let totalItensPersistidos = 0;
        let valorTotalVinculado = new Decimal(0);
        let qtdConformes = 0;
        let qtdDivergentes = 0;
        const contaIdsVinculadas: number[] = [];
        const snapshotsCriados: Array<{ id: number; contaId: number; numeroGuia: string; detalhesRisco: any }> = [];

        const paresOrdenados = [...matchPorGuiaXml.entries()].sort((a, b) => Number(a[1].id) - Number(b[1].id));

        for (const [numeroGuiaXml, conta] of paresOrdenados) {
          const procsConta = mapaGuias.get(numeroGuiaXml) || [];
          const p0 = procsConta[0];
          const numeroGuiaExtraido = numeroGuiaXml;
          const senhaExtraida = p0.senha || conta.senhaAutorizacao || null;
          const carteiraExtraida = p0.pacienteCarteirinha || null;
          const dataReferenciaConta = parseDataCivilFabrica(conta.dataAlta || conta.dataEntrada);
          const setorContaPadronizado = mapTipoAtendimentoParaSetor(conta.tipoAtendimento);
          const nomePacienteFinal = conta.nomePaciente || p0.pacienteNome || "Paciente";
          const competenciaStr = (conta.dataAlta || conta.dataEntrada || now.toISOString())
            .slice(0, 7)
            .replace("-", "/");

          let valorTotalGuia = new Decimal(0);
          const itensCalculados = procsConta.map((p) => {
            const vals = calcularValoresItemInternacao(p);
            valorTotalGuia = valorTotalGuia.plus(vals.valorTotal);
            return { p, vals };
          });

          const tissValues = itensCalculados.map(({ p, vals }, idx) => {
            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            return {
              arquivoId,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              numeroLote: numeroLoteFinal,
              sequencialTransacao: p.sequencialTransacao ? String(p.sequencialTransacao) : null,
              registroAns: p.registroANS || manifesto.registroAns,
              numeroGuiaPrestador: numeroGuiaExtraido,
              numeroGuiaOperadora: p.numeroGuiaOperadora || null,
              senha: p.senha || senhaExtraida,
              carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
              sequencialItem: sequencialItemTissPorArquivo(totalItensPersistidos + idx),
              dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
              tipoItem: tipoItemPadronizado,
              codigoDespesa: p.codigoDespesa || null,
              codigoTabela: codigoTabelaInternacao(p),
              codigoItem: p.codigo,
              descricaoItem: p.descricao || "Item XML",
              quantidade: vals.quantidade.toString(),
              valorUnitario: vals.valorUnitario.toFixed(2),
              valorFaturado: vals.valorTotal.toFixed(2),
              nomeProf: p.nomeMedico || null,
              conselhoProf: p.crmMedico || null,
              numeroConselhoProf: p.crmMedico || null,
              competencia: competenciaStr,
              dataReferencia: dataReferenciaConta,
              codigoPrestadorExecutante: codPrestador,
            };
          });

          if (tissValues.length > 0) {
            await db.insert(faturamentoTiss).values(tissValues as any);
            await persistirXmlItensAuditoriaTissEmTransacao(db, {
              arquivoId,
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              itens: procsConta.map((p, idx) => ({
                sequencialItem: sequencialItemTissPorArquivo(totalItensPersistidos + idx),
                estabelecimentoId: hospitalEstabId,
                convenioId: convenioIdFinal,
                codigoTabela: codigoTabelaInternacao(p),
                proc: p,
              })),
            });
          }
          totalItensPersistidos += procsConta.length;
          valorTotalVinculado = valorTotalVinculado.plus(valorTotalGuia);

          const ccItensValues = itensCalculados.map(({ p, vals }) => {
            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            return {
              origem: "XML" as const,
              numeroConta: numeroGuiaExtraido,
              numeroGuia: numeroGuiaExtraido,
              numeroGuiaOperadora: p.numeroGuiaOperadora || null,
              numeroLote: numeroLoteFinal,
              senha: p.senha || senhaExtraida,
              convenio: convenioNomeFinal,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              pacienteNome: nomePacienteFinal,
              carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
              dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
              dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
              dataReferencia: dataReferenciaConta,
              competencia: competenciaStr,
              tipoItem: tipoItemPadronizado,
              codigoItem: p.codigo,
              codigoItemTuss: p.codigo,
              codigoTabela: codigoTabelaInternacao(p),
              descricaoItem: p.descricao || "Item XML",
              quantidade: vals.quantidade.toString(),
              valorUnitario: vals.valorUnitario.toFixed(2),
              valorTotal: vals.valorTotal.toFixed(2),
              dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
              profissionalExecutante: p.nomeMedico || null,
              codigoPrestadorExecutante: codPrestador,
              setor: setorContaPadronizado,
              arquivoId,
              statusAnalise: "pendente" as const,
            };
          });

          if (ccItensValues.length > 0) {
            await db.insert(contasConvenioItens).values(ccItensValues as any);
          }

          const [resumoInsert] = await db.insert(contasConvenioResumo).values({
            numeroConta: numeroGuiaExtraido,
            numeroLote: numeroLoteFinal,
            estabelecimentoId: hospitalEstabId,
            origem: "XML",
            arquivoHospitalId: arquivoId,
            convenio: convenioNomeFinal,
            convenioId: convenioIdFinal,
            pacienteNome: nomePacienteFinal,
            carteiraBeneficiario: carteiraExtraida,
            dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
            dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
            competencia: competenciaStr,
            totalItens: ccItensValues.length,
            valorTotal: valorTotalGuia.toFixed(2),
            statusAnalise: "pendente",
            buscadoPor: usuario.id,
          });
          const contaConvenioResumoId = Number((resumoInsert as any).insertId);

          await popularDeXmlTissArquivoRestrito(
            {
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              arquivoId,
              numeroGuia: numeroGuiaExtraido,
              numeroLote: numeroLoteFinal,
              competencia: competenciaStr,
              pacienteNome: nomePacienteFinal,
              setor: setorContaPadronizado,
            },
            db
          );

          let statusAuditoriaRegras: "pendente" | "conforme" | "divergente" | "revisado" = "pendente";
          let totalDivergencias = 0;
          let scoreRisco = 0;
          let detalhesRiscoBase: Record<string, any> = {};

          try {
            const resultadoComparacao = await compararContaComPadroes(
              numeroGuiaExtraido,
              hospitalEstabId,
              {
                escopoContextoMedico: {
                  estabelecimentoId: hospitalEstabId,
                  numeroConta: numeroGuiaExtraido,
                  arquivoHospitalId: arquivoId,
                  convenioId: convenioIdFinal,
                  numeroLote: numeroLoteFinal,
                  competencia: competenciaStr,
                },
                banco: db,
              }
            );
            totalDivergencias = resultadoComparacao.totalDivergencias || 0;
            scoreRisco = resultadoComparacao.scoreRisco?.score || 0;
            statusAuditoriaRegras =
              resultadoComparacao.statusGeral === "divergente"
                ? "divergente"
                : resultadoComparacao.statusGeral === "conforme"
                  ? "conforme"
                  : "pendente";
            if (resultadoComparacao.scoreRisco && typeof resultadoComparacao.scoreRisco === "object") {
              detalhesRiscoBase = { ...resultadoComparacao.scoreRisco };
            }

            await db
              .update(contasConvenioResumo)
              .set({
                statusAnalise: statusAuditoriaRegras,
                totalDivergencias,
                totalAlertas: resultadoComparacao.totalAlertas || 0,
                scoreRisco,
                detalhesRisco: detalhesRiscoBase,
                divergenciasGerais:
                  resultadoComparacao.divergencias.length > 0
                    ? resultadoComparacao.divergencias
                    : null,
              })
              .where(
                and(
                  eq(contasConvenioResumo.id, contaConvenioResumoId),
                  eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId)
                )
              );

            await persistirStatusItensAuditoriaFabrica(
              db,
              hospitalEstabId,
              numeroGuiaExtraido,
              arquivoId,
              resultadoComparacao,
              {
                convenioId: convenioIdFinal,
                numeroLote: numeroLoteFinal,
                competencia: competenciaStr,
              }
            );
          } catch {
            // Mantém pendente se comparador indisponível
          }

          snapshotsCriados.push({
            id: contaConvenioResumoId,
            contaId: Number(conta.id),
            numeroGuia: numeroGuiaExtraido,
            detalhesRisco: detalhesRiscoBase,
          });

          if (statusAuditoriaRegras === "conforme") qtdConformes += 1;
          else if (statusAuditoriaRegras === "divergente") qtdDivergentes += 1;

          const novoSetor = input.avancarSetorAutomatico ? "auditoria_interna" : "faturamento";
          const jaTinhaPrimeiroXml = Boolean(conta.arquivoXmlFaturamentoId);
          const valorStr = valorTotalGuia.toFixed(2);
          const updatesConta: Record<string, any> = {
            convenioNome: convenioNomeFinal,
            numeroLote: numeroLoteFinal,
            senhaAutorizacao: senhaExtraida,
            totalItensXml: procsConta.length,
            contaConvenioResumoId,
            statusAuditoriaRegras,
            totalDivergenciasRegras: totalDivergencias,
            scoreRiscoAuditoria: scoreRisco,
            setorAtual: novoSetor,
            statusSetor: novoSetor !== conta.setorAtual ? "fila" : conta.statusSetor,
            entradaSetorAtualEm: novoSetor !== conta.setorAtual ? now : conta.entradaSetorAtualEm,
            faturistaId: conta.faturistaId || usuario.id,
            faturistaNome: conta.faturistaNome || usuarioNome,
          };

          if (jaTinhaPrimeiroXml) {
            updatesConta.arquivoXmlFinalId = arquivoId;
            updatesConta.valorFaturadoFinal = valorStr;
            // Preserva zero explícito já persistido; só preenche inicial se estiver ausente (null/undefined)
            if (conta.valorFaturadoInicial == null) {
              updatesConta.valorFaturadoInicial = valorStr;
            }
          } else {
            updatesConta.arquivoXmlFaturamentoId = arquivoId;
            updatesConta.valorFaturadoInicial = valorStr;
            updatesConta.valorFaturadoFinal = valorStr;
          }

          await casContaInternacao(db, conta, updatesConta);

          if (novoSetor === "auditoria_interna") {
            await db
              .update(fabricaErrosConta)
              .set({ corrigido: "sim", dataCorrecao: nowStr })
              .where(
                and(
                  eq(fabricaErrosConta.fabricaContaId, conta.id),
                  eq(fabricaErrosConta.hospitalEstabelecimentoId, hospitalEstabId),
                  eq(fabricaErrosConta.corrigido, "nao")
                )
              );
          }

          await historicoInternacaoConfirmado(db, {
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: hospitalEstabId,
            setorOrigem: conta.setorAtual,
            setorDestino: novoSetor,
            acao: "xml_importado",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: valorStr,
            observacao: `XML de Lote Internação #${numeroLoteFinal} distribuído no Faturamento (arquivo #${arquivoId}, ${procsConta.length} itens, R$ ${valorStr}). Regras: ${statusAuditoriaRegras.toUpperCase()} (${totalDivergencias} divergências).`,
          });

          contaIdsVinculadas.push(Number(conta.id));
        }

        // Grava evidência de manifesto/hash nos snapshots criados para idempotência e integridade
        const evidencia = {
          versao: 1 as const,
          xmlHash,
          arquivoId,
          manifesto,
          membros: snapshotsCriados
            .map((s) => ({ id: s.contaId, snapshotId: s.id, numeroGuia: s.numeroGuia }))
            .sort((a, b) => a.id - b.id),
        };
        for (const s of snapshotsCriados) {
          await db
            .update(contasConvenioResumo)
            .set({ detalhesRisco: { ...s.detalhesRisco, internacao: evidencia } })
            .where(
              and(
                eq(contasConvenioResumo.id, s.id),
                eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId),
              ),
            );
        }

        await confirmarArquivoXmlFabrica(
          db,
          arquivoId,
          hospitalEstabId,
          convenioIdFinal,
          totalItensPersistidos
        );

        return {
          sucesso: true,
          arquivoId,
          hospitalEstabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          convenioNome: convenioNomeFinal,
          numeroLote: numeroLoteFinal,
          totalGuiasXml: mapaGuias.size,
          qtdContasVinculadas: contaIdsVinculadas.length,
          qtdConformes,
          qtdDivergentes,
          totalItensLote: totalItensPersistidos,
          valorTotalVinculado: Number(valorTotalVinculado.toFixed(2)),
          contaIdsVinculadas,
          guiasForaDaFilaFaturamento: [],
          mensagem: `Lote Internação #${numeroLoteFinal} importado com sucesso! Todas as ${contaIdsVinculadas.length} conta(s) (R$ ${valorTotalVinculado.toFixed(2)}) foram distribuídas e auditadas.`,
        };
      });
    }),

  resumoLotesInternacaoLimpeza: fabricaProcedure
    .input(
      z
        .object({
          hospitalEstabelecimentoId: z.number().optional(),
          convenioId: z.number().optional(),
          pagina: z.number().int().min(0).max(10000).default(0),
          tamanhoPagina: z.number().int().min(1).max(MAX_LOTES_RESUMO_INTERNACAO).default(20),
          competenciaFaturamento: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
        })
        .optional()
    )
    .query(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      const hospitalIds = await resolverEscopoFabrica(
        usuario,
        input?.hospitalEstabelecimentoId,
        "visualizar"
      );
      const db = await obterDbFabrica();
      const escopo = await resolverEscopoLeituraFabrica(
        db,
        usuario,
        hospitalIds,
        "limpeza_prontuario"
      );

      let whereSql = sql`${filtroEscopoLeituraSql("fc.hospital_estabelecimento_id", "fc.setor_atual", escopo)}
        AND fc.setor_atual = 'limpeza_prontuario'
        AND fc.tipo_atendimento IN ('internacao', 'cirurgico', 'hospital_dia')`;
      if (input?.convenioId) {
        whereSql = sql`${whereSql} AND fc.convenio_id = ${input.convenioId}`;
      }

      // O cálculo canônico do ciclo inclui regras/calendários dinâmicos. Enquanto
      // não houver projeção SQL equivalente, o resumo usa pool limitado + sentinela,
      // nunca fc.* ilimitado/IN ilimitado nem totais de uma amostra truncada.
      let idsCiclo: number[] | null = null;
      if (input?.competenciaFaturamento) {
        const [poolResult] = await db.execute(sql`
          SELECT fc.id, fc.convenio_id, fc.data_entrada, fc.data_alta,
            fc.data_recebimento_safatle, fc.data_envio_convenio, fc.setor_atual
          FROM fabrica_contas fc WHERE ${whereSql}
          ORDER BY fc.id LIMIT ${MAX_POOL_LOOKUP_INTERNACAO + 1}
        `);
        const pool = extrairLinhasSql(poolResult);
        if (pool.length > MAX_POOL_LOOKUP_INTERNACAO) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: `O filtro de competência requer avaliar no máximo ${MAX_POOL_LOOKUP_INTERNACAO} contas no escopo de internação. Refine hospital/convênio ou consulte a paginação sem competência; nenhum resultado ou total foi truncado.` });
        }
        const contexto = await carregarContextoCicloConvenios(db, hospitalIds);
        const agora = new Date();
        idsCiclo = pool.filter(r => cicloLinhaSql(r, contexto, agora).competenciaFaturamento === input.competenciaFaturamento).map(r => Number(r.id));
      }
      if (idsCiclo) {
        whereSql = sql`${whereSql} AND ${
          idsCiclo.length
            ? sql`fc.id IN (${sql.join(
                idsCiclo.map((id) => sql`${id}`),
                sql`, `
              )})`
            : sql`FALSE`
        }`;
      }

      // Agregação/paginação primeiro: nenhum pool hospitalar é transferido para
      // montar cards. Linhas de revisão só para a página, <=200 por grupo completo.
      const numeroLoteNormalizado = sql`CASE WHEN TRIM(COALESCE(fc.numero_lote, '')) = '' OR TRIM(fc.numero_lote) REGEXP '^LOTE-FAB-[0-9]+$' THEN NULL ELSE TRIM(fc.numero_lote) END`;
      const pagina = input?.pagina ?? 0;
      const tamanhoPagina = input?.tamanhoPagina ?? 20;
      const [gruposResult] = await db.execute(sql`
        SELECT fc.hospital_estabelecimento_id as hospitalEstabelecimentoId,
          fc.convenio_id as convenioId, ${numeroLoteNormalizado} as numeroLote,
          COUNT(*) as totalGuias,
          SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0)) as valorTotal
        FROM fabrica_contas fc WHERE ${whereSql}
        GROUP BY fc.hospital_estabelecimento_id, fc.convenio_id, ${numeroLoteNormalizado}
        ORDER BY fc.hospital_estabelecimento_id, fc.convenio_id, numeroLote
        LIMIT ${tamanhoPagina + 1} OFFSET ${pagina * tamanhoPagina}
      `);
      const gruposRaw = extrairLinhasSql(gruposResult);
      const temProximaPagina = gruposRaw.length > tamanhoPagina;
      const gruposPagina = gruposRaw.slice(0, tamanhoPagina);
      if (gruposPagina.some(g => Number(g.totalGuias) > MAX_CONTAS_LOTE_INTERNACAO)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Um grupo da página excede ${MAX_CONTAS_LOTE_INTERNACAO} contas. Defina lotes menores com IDs explícitos; nenhum grupo foi truncado.` });
      }
      const filtroPagina = gruposPagina.length ? sql`(${sql.join(gruposPagina.map(g => sql`(fc.hospital_estabelecimento_id = ${Number(g.hospitalEstabelecimentoId)} AND fc.convenio_id <=> ${g.convenioId ?? null} AND ${numeroLoteNormalizado} <=> ${g.numeroLote ?? null})`), sql` OR `)})` : sql`FALSE`;
      const maxContasResumo = tamanhoPagina * MAX_CONTAS_LOTE_INTERNACAO;
      const [totaisResult] = await db.execute(sql`
        SELECT /* resumoInternacaoTotais */ COUNT(*) as totalContas,
          COUNT(DISTINCT fc.arquivo_xml_final_id) as totalArquivos,
          COUNT(DISTINCT NULLIF(TRIM(fc.protocolo_envio_convenio), '')) as totalProtocolos,
          COALESCE(SUM(COALESCE(fc.valor_faturado_final, fc.valor_faturado_inicial, 0)), 0) as valorTotal
        FROM fabrica_contas fc WHERE ${whereSql}
      `);
      const totais = extrairLinhasSql(totaisResult)[0] ?? { totalContas: 0, totalArquivos: 0, totalProtocolos: 0, valorTotal: '0.00' };
      const [rowsResult] = await db.execute(sql`
        SELECT
          fc.id,
          fc.hospital_estabelecimento_id as hospitalEstabelecimentoId,
          e.nome as hospitalNome,
          fc.convenio_id as convenioId,
          COALESCE(fc.convenio_nome, c.nome, 'Não informado') as convenioNome,
          fc.tipo_atendimento as tipoAtendimento,
          fc.numero_guia as numeroGuia,
          fc.numero_lote as numeroLote,
          fc.setor_atual as setorAtual,
          fc.status_setor as statusSetor,
          fc.arquivo_xml_faturamento_id as arquivoXmlFaturamentoId,
          fc.arquivo_xml_final_id as arquivoXmlFinalId,
          fc.conta_convenio_resumo_id as contaConvenioResumoId,
          fc.protocolo_envio_convenio as protocoloEnvioConvenio,
          fc.limpeza_por_id as limpezaPorId,
          fc.status_auditoria_regras as statusAuditoriaRegras,
          fc.total_divergencias_regras as totalDivergenciasRegras,
          fc.total_itens_xml as totalItensXml,
          fc.valor_faturado_inicial as valorFaturadoInicial,
          fc.valor_faturado_final as valorFaturadoFinal,
          fc.updated_at as updatedAt,
          CASE WHEN fc.arquivo_xml_final_id IS NOT NULL
            THEN (SELECT COUNT(*) FROM fabrica_contas integral WHERE integral.arquivo_xml_final_id = fc.arquivo_xml_final_id)
            ELSE 0
          END as guiasArquivoIntegral
        FROM fabrica_contas fc
        LEFT JOIN estabelecimentos e ON e.id = fc.hospital_estabelecimento_id
        LEFT JOIN convenios c ON c.id = fc.convenio_id
        WHERE ${whereSql} AND ${filtroPagina}
        ORDER BY fc.id DESC
        LIMIT ${maxContasResumo + 1}
      `);

      const linhasRaw = extrairLinhasSql(rowsResult);
      if (linhasRaw.length !== gruposPagina.reduce((n, g) => n + Number(g.totalGuias), 0)) {
        conflitoInternacao("Composição da página mudou durante a leitura. Atualize para obter grupos completos.");
      }
      if (linhasRaw.length > maxContasResumo) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Mais de ${maxContasResumo} contas de Internação em Limpeza. Refine os filtros por hospital, convênio ou competência; a listagem não foi truncada.`,
        });
      }

      interface GrupoInternacaoAcumulado {
        chaveGrupo: string;
        hospitalEstabelecimentoId: number;
        hospitalNome: string;
        convenioId: number | null;
        convenioNome: string;
        numeroLote: string | null;
        possuiLoteDefinido: boolean;
        arquivoXmlFinalId: number | null;
        arquivosXmlDistintos: Set<number>;
        protocolosDistintos: Set<string>;
        guiasArquivoIntegralEsperado: number | null;
        todasConcluidas: boolean;
        todasAuditadasSemDivergencia: boolean;
        todasComArquivoFinal: boolean;
        contasDoGrupo: any[];
        totalGuias: number;
        guiasConformes: number;
        guiasDivergentes: number;
        guiasRevisadas: number;
        guiasPendentesRegras: number;
        totalItens: number;
        valorTotalDecimal: Decimal;
        contaIds: number[];
        ultimaAtualizacao: string | null;
      }

      const mapaGrupos = new Map<string, GrupoInternacaoAcumulado>();
      for (const r of linhasRaw) {
        const hospId = Number(r.hospitalEstabelecimentoId);
        const convId = r.convenioId ? Number(r.convenioId) : null;
        const numLoteRaw = String(r.numeroLote || "").trim();
        const ehPlaceholderIndividual = /^LOTE-FAB-\d+$/i.test(numLoteRaw);
        const numeroLote = numLoteRaw.length > 0 && !ehPlaceholderIndividual ? numLoteRaw : null;
        const arqFinalId = r.arquivoXmlFinalId ? Number(r.arquivoXmlFinalId) : null;
        const chaveGrupo = `${hospId}:${convId ?? 0}:${numeroLote || "__SEM_LOTE__"}`;

        let grupo = mapaGrupos.get(chaveGrupo);
        if (!grupo) {
          grupo = {
            chaveGrupo,
            hospitalEstabelecimentoId: hospId,
            hospitalNome: r.hospitalNome || `Hospital #${hospId}`,
            convenioId: convId,
            convenioNome: String(r.convenioNome || "Não informado"),
            numeroLote,
            possuiLoteDefinido: Boolean(numeroLote),
            arquivoXmlFinalId: arqFinalId,
            arquivosXmlDistintos: new Set<number>(),
            protocolosDistintos: new Set<string>(),
            guiasArquivoIntegralEsperado: null,
            todasConcluidas: true,
            todasAuditadasSemDivergencia: true,
            todasComArquivoFinal: true,
            contasDoGrupo: [],
            totalGuias: 0,
            guiasConformes: 0,
            guiasDivergentes: 0,
            guiasRevisadas: 0,
            guiasPendentesRegras: 0,
            totalItens: 0,
            valorTotalDecimal: new Decimal(0),
            contaIds: [],
            ultimaAtualizacao: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
          };
          mapaGrupos.set(chaveGrupo, grupo);
        }

        // Preserva explicitamente valorFaturadoFinal = 0.00 (sem substituir por valorFaturadoInicial)
        const valorGuia = valorEfetivoContaInternacao(r);
        const statusRegras = String(r.statusAuditoriaRegras || "pendente");
        const divergencias = r.totalDivergenciasRegras != null ? Number(r.totalDivergenciasRegras) : 0;

        grupo.totalGuias += 1;
        grupo.contaIds.push(Number(r.id));
        grupo.contasDoGrupo.push(r);
        grupo.totalItens += Number(r.totalItensXml) || 0;
        grupo.valorTotalDecimal = grupo.valorTotalDecimal.plus(valorGuia);

        if (arqFinalId) {
          grupo.arquivosXmlDistintos.add(arqFinalId);
          if (!grupo.arquivoXmlFinalId) grupo.arquivoXmlFinalId = arqFinalId;
          const integral = Number(r.guiasArquivoIntegral || 0);
          if (grupo.guiasArquivoIntegralEsperado === null) {
            grupo.guiasArquivoIntegralEsperado = integral;
          }
        } else {
          grupo.todasComArquivoFinal = false;
        }

        if (r.protocoloEnvioConvenio && String(r.protocoloEnvioConvenio).trim()) {
          grupo.protocolosDistintos.add(String(r.protocoloEnvioConvenio).trim());
        }
        if (String(r.statusSetor || "") !== "concluido") {
          grupo.todasConcluidas = false;
        }
        if (!["conforme", "revisado"].includes(statusRegras) || divergencias !== 0) {
          grupo.todasAuditadasSemDivergencia = false;
        }

        if (statusRegras === "conforme") grupo.guiasConformes += 1;
        else if (statusRegras === "divergente") grupo.guiasDivergentes += 1;
        else if (statusRegras === "revisado") grupo.guiasRevisadas += 1;
        else grupo.guiasPendentesRegras += 1;

        const isoUpd = r.updatedAt ? new Date(r.updatedAt).toISOString() : null;
        if (isoUpd && (!grupo.ultimaAtualizacao || isoUpd > grupo.ultimaAtualizacao)) {
          grupo.ultimaAtualizacao = isoUpd;
        }
      }

      if (mapaGrupos.size > MAX_LOTES_RESUMO_INTERNACAO) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Mais de ${MAX_LOTES_RESUMO_INTERNACAO} lotes de Internação encontrados. Refine os filtros.`,
        });
      }

      const arquivosGlobais = new Set<number>();
      const protocolosGlobais = new Set<string>();
      const lotes = Array.from(mapaGrupos.values()).map((g) => {
        for (const aId of g.arquivosXmlDistintos) arquivosGlobais.add(aId);
        for (const prot of g.protocolosDistintos) protocolosGlobais.add(prot);

        // Card só é "XML Limpo Conciliado" quando TODAS as contas do lote compartilham
        // o mesmo arquivo XML final íntegro, sem irmãs de fora, concluídas e auditadas sem divergência.
        const arquivoUnicoIntegro =
          g.todasComArquivoFinal &&
          g.arquivosXmlDistintos.size === 1 &&
          (g.guiasArquivoIntegralEsperado === null ||
            g.guiasArquivoIntegralEsperado === g.totalGuias);
        const xmlLimpoReconciliado =
          g.possuiLoteDefinido &&
          g.convenioId != null &&
          arquivoUnicoIntegro &&
          g.todasConcluidas &&
          g.todasAuditadasSemDivergencia;

        return {
          chaveGrupo: g.chaveGrupo,
          hospitalEstabelecimentoId: g.hospitalEstabelecimentoId,
          hospitalNome: g.hospitalNome,
          convenioId: g.convenioId,
          convenioNome: g.convenioNome,
          numeroLote: g.numeroLote,
          possuiLoteDefinido: g.possuiLoteDefinido,
          arquivoXmlFinalId: g.arquivosXmlDistintos.size === 1 ? g.arquivoXmlFinalId : null,
          arquivosXmlFinalIds: [...g.arquivosXmlDistintos].sort((a, b) => a - b),
          totalArquivosXmlDistintos: g.arquivosXmlDistintos.size,
          totalProtocolosDistintos: g.protocolosDistintos.size,
          possuiXmlDisponivelEnvio: xmlLimpoReconciliado,
          xmlLimpoReconciliado,
          totalGuias: g.totalGuias,
          guiasConformes: g.guiasConformes,
          guiasDivergentes: g.guiasDivergentes,
          guiasRevisadas: g.guiasRevisadas,
          guiasPendentesRegras: g.guiasPendentesRegras,
          totalItens: g.totalItens,
          valorTotal: Number(g.valorTotalDecimal.toFixed(2)),
          contaIds: [...g.contaIds].sort((a, b) => a - b),
          revisaoLote: revisaoLoteInternacao(g.contasDoGrupo),
          ultimaAtualizacao: g.ultimaAtualizacao,
        };
      });

      const valorTotalGeral = lotes.reduce(
        (acc, l) => acc.plus(l.valorTotal),
        new Decimal(0),
      );

      return {
        lotes,
        totalLotes: lotes.length,
        paginacao: { pagina, tamanhoPagina, temProximaPagina, totaisEscopoCompleto: true },
        totalContasInternacaoLimpeza: Number(totais.totalContas),
        totalArquivosXmlDistintos: Number(totais.totalArquivos),
        totalProtocolosDistintos: Number(totais.totalProtocolos),
        valorTotalInternacaoLimpeza: Number(new Decimal(totais.valorTotal).toFixed(2)),
      };
    }),

  baixarZipLotesInternacaoLimpeza: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive(),
        arquivoXmlFinalIds: z.array(z.number().int().positive()).min(1).max(MAX_ARQUIVOS_ZIP_INTERNACAO),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "visualizar");
      const dbOuter = await obterDbFabrica();
      const idsUnicos = [...new Set(input.arquivoXmlFinalIds)].sort((a, b) => a - b);
      const leiturasProtegidas = new Map<number, { arquivoRevisao: string; xmlBuffer: Buffer }>();
      await exigirSetorColaborador(dbOuter, usuario, ["limpeza_prontuario", "recursos"], [input.hospitalEstabelecimentoId]);
      // I/O protegido não fornece uma revisão autorizadora. Após abri-lo, a TX
      // faz current reads completos e compara o registro/hash dos bytes, conservando
      // os locks até a geração do ZIP. Evita validar auditoria anterior ao await.
      for (const id of idsUnicos) {
        const registros = await dbOuter.select().from(arquivos).where(eq(arquivos.id, id));
        const arquivo = registros[0];
        if (registros.length !== 1 || Number(arquivo.estabelecimentoId) !== input.hospitalEstabelecimentoId || !arquivo.convenioId || arquivo.tipoArquivo !== "xml" || arquivo.direcao !== "enviado" || arquivo.status !== "processado" || !String(arquivo.s3Url ?? "").startsWith("cofre-xml-fabrica://")) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Arquivo XML não é protegido e autorizado integralmente no hospital selecionado." });
        }
        await exigirConvenioDoEstabelecimento(usuario.id, Number(arquivo.convenioId), input.hospitalEstabelecimentoId, "visualizar", dbOuter, { permitirSomenteEsteira: true });
        const arquivoRevisao = hashSadt(arquivo);
        leiturasProtegidas.set(id, { arquivoRevisao, xmlBuffer: await lerXmlFabricaProtegido({ ...arquivo, estabelecimentoId: input.hospitalEstabelecimentoId }) });
      }
      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], [input.hospitalEstabelecimentoId]);
        await exigirSetorColaborador(
          db,
          usuario,
          ["limpeza_prontuario", "recursos"],
          [input.hospitalEstabelecimentoId]
        );

        const entradasZip: Array<{ nomeNoZip: string; xmlBuffer: Buffer }> = [];
        const protocolosDistintos = new Set<string>();
        let totalGuias = 0;

        for (const arquivoId of idsUnicos) {
          const contasDoArq = await db
            .select()
            .from(fabricaContas)
            .where(eq(fabricaContas.arquivoXmlFinalId, arquivoId))
            .limit(MAX_CONTAS_LOTE_INTERNACAO + 1)
            .for("update");
          if (contasDoArq.length === 0) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Arquivo XML #${arquivoId} não possui contas de internação vinculadas.`,
            });
          }
          const primeira = contasDoArq[0];
          if (
            Number(primeira.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId ||
            !primeira.convenioId ||
            !primeira.numeroLote
          ) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: `Arquivo XML #${arquivoId} não pertence integralmente ao hospital selecionado.`,
            });
          }
          await exigirConvenioDoEstabelecimento(
            usuario.id,
            Number(primeira.convenioId),
            input.hospitalEstabelecimentoId,
            "visualizar",
            db,
            { permitirSomenteEsteira: true },
          );

          const lote = await carregarIntegridadeLoteInternacao(
            db,
            usuario.id,
            {
              hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
              convenioId: Number(primeira.convenioId),
              numeroLote: String(primeira.numeroLote),
              arquivoXmlFinalId: arquivoId,
            },
            { exigirElegivelEnvio: false, exigirEvidenciaSnapshot: true, exigirAuditoriaIntegral: true, leituraProtegida: leiturasProtegidas.get(arquivoId) },
          );

          // Nenhuma guia inelegível (fora de limpeza/enviado ou divergente) pode ser exportada no ZIP
          if (
            lote.contas.some(
              (c: any) =>
                !["limpeza_prontuario", "enviado_convenio"].includes(String(c.setorAtual)) ||
                !["conforme", "revisado"].includes(String(c.statusAuditoriaRegras)) ||
                Number(c.totalDivergenciasRegras ?? 0) !== 0,
            )
          ) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `Arquivo XML #${arquivoId} contém contas inelegíveis ou com divergência; exportação bloqueada.`,
            });
          }

          totalGuias += lote.contas.length;
          for (const c of lote.contas) {
            if (c.protocoloEnvioConvenio && String(c.protocoloEnvioConvenio).trim()) {
              protocolosDistintos.add(String(c.protocoloEnvioConvenio).trim());
            }
          }
          const loteSafe = String(lote.manifesto.numeroLote).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
          entradasZip.push({
            nomeNoZip: `lote_${loteSafe}_arq_${arquivoId}.xml`,
            xmlBuffer: lote.xmlBuffer,
          });
        }

        const zipBuffer = await gerarZipDeduplicadoXmls(entradasZip);
        return {
          sucesso: true,
          nomeArquivoZip: `lotes_internacao_hosp_${input.hospitalEstabelecimentoId}.zip`,
          conteudoBase64: zipBuffer.toString("base64"),
          totalArquivosXmlDistintos: entradasZip.length,
          totalGuias,
          totalProtocolosDistintos: protocolosDistintos.size,
        };
      });
    }),

  agruparContasLoteInternacaoLimpeza: fabricaProcedure
    .input(
      z.object({
        contaIds: z.array(z.number().int().positive()).min(1).max(MAX_CONTAS_LOTE_INTERNACAO),
        numeroLote: z.string().trim().max(64).nullable(),
        revisaoEsperada: z.string().min(16).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], []);
        const contaIds = [...new Set(input.contaIds)].sort((a, b) => a - b);
        const contas = await db
          .select()
          .from(fabricaContas)
          .where(inArray(fabricaContas.id, contaIds))
          .for("update");

        if (contas.length !== contaIds.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Uma ou mais contas selecionadas não foram encontradas.",
          });
        }

        const contasOrdenadas = [...contas].sort((a: any, b: any) => Number(a.id) - Number(b.id));
        if (input.revisaoEsperada && revisaoLoteInternacao(contasOrdenadas) !== input.revisaoEsperada) {
          conflitoInternacao("A revisão das contas mudou antes do agrupamento; atualize a tela e tente novamente.");
        }

        await autorizarLoteHospitalar(usuario, contasOrdenadas, "editar");
        await exigirSetoresLoteColaborador(db, usuario, contasOrdenadas);

        for (const c of contasOrdenadas) {
          if (c.setorAtual !== "limpeza_prontuario") {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `A conta #${c.numeroContaHospital || c.numeroGuia || c.id} (${c.nomePaciente}) não está no Setor 5 (Limpeza / Envio).`,
            });
          }
          if (!ehTipoInternacaoLote(c.tipoAtendimento) || ehTipoAmbulatorialPS(c.tipoAtendimento)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `A guia #${c.numeroGuia || c.id} (${c.nomePaciente}) não é de Internação/Hospitalar.`,
            });
          }
        }

        const hospIds = new Set(contasOrdenadas.map((c: any) => Number(c.hospitalEstabelecimentoId)));
        const convIds = new Set(contasOrdenadas.map((c: any) => Number(c.convenioId || 0)));
        if (hospIds.size > 1 || convIds.size > 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Todas as contas de um lote de internação devem pertencer ao mesmo Hospital e ao mesmo Convênio.",
          });
        }

        const convIdUnico = Number(contasOrdenadas[0]?.convenioId || 0);
        if (convIdUnico <= 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Todas as contas do lote devem possuir convênio canônico definido.",
          });
        }
        await exigirConvenioDoEstabelecimento(
          usuario.id,
          convIdUnico,
          Number(contasOrdenadas[0].hospitalEstabelecimentoId),
          "editar",
          db,
          { permitirSomenteEsteira: true }
        );

        const numeroLoteLimpo = input.numeroLote?.trim() || null;
        const nowStr = toMysqlDateTime();
        const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;

        for (const conta of contasOrdenadas) {
          await casContaInternacao(db, conta, {
            numeroLote: numeroLoteLimpo,
            limpezaPorId: usuario.id,
            limpezaPorNome: usuarioNome,
          });

          const valorMov = valorEfetivoContaInternacao(conta).toFixed(2);
          await historicoInternacaoConfirmado(db, {
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
            setorOrigem: "limpeza_prontuario",
            setorDestino: "limpeza_prontuario",
            acao: "assumido",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: valorMov,
            observacao: numeroLoteLimpo
              ? `Conta agrupada no Lote de Internação #${numeroLoteLimpo} (${contasOrdenadas.length} conta(s) no lote) para envio ao convênio.`
              : "Conta desvinculada do lote de internação na Limpeza.",
          });
        }

        return {
          sucesso: true,
          numeroLote: numeroLoteLimpo,
          totalContas: contasOrdenadas.length,
          mensagem: numeroLoteLimpo
            ? `${contasOrdenadas.length} conta(s) agrupada(s) com sucesso no Lote de Internação #${numeroLoteLimpo}!`
            : `${contasOrdenadas.length} conta(s) desvinculada(s) do lote com sucesso.`,
        };
      });
    }),

  importarXmlLimpoLoteInternacao: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive("Selecione o hospital do lote"),
        convenioId: z.number().int().positive().optional().nullable(),
        convenioNome: z.string().optional().nullable(),
        nomeArquivo: z.string().min(1, "Informe o nome do arquivo XML"),
        conteudoBase64: z.string().min(1, "Selecione o arquivo XML limpo do lote de internação"),
        numeroLoteManual: z.string().trim().max(64).optional().nullable(),
        numeroLoteOrigem: z.string().trim().optional().nullable(),
        contaIdsEsperadasLimpeza: z.array(z.number().int().positive()).max(MAX_CONTAS_LOTE_INTERNACAO).default([]),
        idempotencyKey: z.string().trim().min(1).max(128).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      await exigirSetorColaborador(
        dbOuter,
        usuario,
        ["limpeza_prontuario", "recursos"],
        [input.hospitalEstabelecimentoId]
      );

      const xmlBuffer = decodificarXmlFabricaBase64(input.conteudoBase64);
      const xmlHash = hashXmlSadt(xmlBuffer);
      const parseResult = await parseXML(xmlBuffer);
      const { manifesto, mapaGuias, valoresPorGuia } = manifestoXmlInternacao(
        parseResult,
        input.numeroLoteManual,
      );

      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], [input.hospitalEstabelecimentoId]);
        const hospitalEstabId = input.hospitalEstabelecimentoId;
        const todosProcs = parseResult.procedimentos;
        const primeiroProcGeral = todosProcs[0];

        if (input.convenioId) {
          await exigirConvenioDoEstabelecimento(
            usuario.id,
            input.convenioId,
            hospitalEstabId,
            "editar",
            db,
            { permitirSomenteEsteira: true }
          );
        }

        const convenioResolvido = await resolverConvenioDoHospital(
          db,
          usuario.id,
          hospitalEstabId,
          input.convenioId,
          input.convenioNome,
          manifesto.registroAns,
          db
        );
        const convenioIdFinal = convenioResolvido.id;
        const convenioNomeFinal = convenioResolvido.nome || input.convenioNome || "CONVÊNIO";
        const numeroLoteFinal = manifesto.numeroLote;

        const idsEsperadosSet = new Set(input.contaIdsEsperadasLimpeza.map(Number));
        const loteLookup = input.numeroLoteOrigem?.trim() || numeroLoteFinal;
        const condicoesLimpeza = [
          eq(fabricaContas.hospitalEstabelecimentoId, hospitalEstabId),
          eq(fabricaContas.convenioId, convenioIdFinal),
          inArray(fabricaContas.tipoAtendimento, [...TIPOS_INTERNACAO_LOTE]),
          eq(fabricaContas.setorAtual, "limpeza_prontuario"),
        ];
        if (input.numeroLoteOrigem?.trim() || idsEsperadosSet.size === 0) condicoesLimpeza.push(eq(fabricaContas.numeroLote, loteLookup));
        if (idsEsperadosSet.size > 0) condicoesLimpeza.push(inArray(fabricaContas.id, [...idsEsperadosSet]));
        const contasEmLimpezaRaw = await db
          .select()
          .from(fabricaContas)
          .where(and(...condicoesLimpeza))
          .limit(MAX_POOL_LOOKUP_INTERNACAO + 1)
          .for("update");

        if (contasEmLimpezaRaw.length > MAX_POOL_LOOKUP_INTERNACAO) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `O lote selecionado excede ${MAX_POOL_LOOKUP_INTERNACAO} contas. Informe IDs explícitos; nenhuma listagem foi truncada.`,
          });
        }

        const contasEmLimpeza = [...contasEmLimpezaRaw].sort((a: any, b: any) => {
          const aEsp = idsEsperadosSet.has(Number(a.id)) ? 0 : 1;
          const bEsp = idsEsperadosSet.has(Number(b.id)) ? 0 : 1;
          if (aEsp !== bEsp) return aEsp - bEsp;
          return Number(a.id) - Number(b.id);
        });

        const idsReivindicadosLimpeza = new Set<number>();
        const matchPorGuiaXml = new Map<string, any>();
        const guiasXmlForaDaFilaLimpeza: Array<{
          numeroGuia: string;
          nomePaciente: string;
          valorTotal: number;
          qtdItens: number;
          setorEncontrado: string | null;
          setorRotulo: string;
          contaIdEncontrada: number | null;
          motivo: string;
        }> = [];

        for (const [numeroGuia, procsGuia] of mapaGuias.entries()) {
          const p0 = procsGuia[0];
          const valorTotalGuia = valoresPorGuia.get(numeroGuia) ?? new Decimal(0);
          const contaNaLimpeza = casarGuiaInternacaoEstrita({
            numeroGuiaXml: numeroGuia,
            procsGuia,
            poolConvenio: contasEmLimpeza,
            hospitalEstabId,
            convenioIdFinal,
            idsUsados: idsReivindicadosLimpeza,
          });
          if (contaNaLimpeza) {
            idsReivindicadosLimpeza.add(Number(contaNaLimpeza.id));
            matchPorGuiaXml.set(numeroGuia, contaNaLimpeza);
          } else {
            guiasXmlForaDaFilaLimpeza.push({
              numeroGuia,
              nomePaciente: p0.pacienteNome?.trim() || "Paciente não informado",
              valorTotal: Number(valorTotalGuia.toFixed(2)),
              qtdItens: procsGuia.length,
              setorEncontrado: null,
              setorRotulo: "Fora da fila de Limpeza ou outro convênio",
              contaIdEncontrada: null,
              motivo: "Guia presente no XML não está elegível na fila do Setor 5 (Limpeza) deste hospital e convênio.",
            });
          }
        }

        // F5: NUNCA salva nem vincula como XML final um arquivo cujos bytes contenham guias fora da fila da Limpeza
        if (matchPorGuiaXml.size === 0 || guiasXmlForaDaFilaLimpeza.length > 0) {
          const resumoFora = guiasXmlForaDaFilaLimpeza
            .slice(0, 5)
            .map((g) => `Guia #${g.numeroGuia} (${g.setorRotulo})`)
            .join("; ");
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Conciliação bloqueada: o XML integral contém ${guiasXmlForaDaFilaLimpeza.length} guia(s) que não estão elegíveis na fila do Setor 5 (Limpeza) para este hospital/convênio. Corrija o XML antes de vincular: ${resumoFora}`,
          });
        }

        // Proteção contra retry após COMMIT com ACK perdido (impede duplicação de snapshot/arquivo)
        const snapIdsExistentes = [...matchPorGuiaXml.values()]
          .map((c: any) => Number(c.contaConvenioResumoId))
          .filter((id) => Number.isSafeInteger(id) && id > 0);
        if (snapIdsExistentes.length > 0) {
          const snapsExistentes = await db
            .select()
            .from(contasConvenioResumo)
            .where(inArray(contasConvenioResumo.id, snapIdsExistentes))
            .for("update");
          const duplicado = snapsExistentes.some((s: any) => {
            const ev = evidenciaSnapshotInternacao(s);
            return ev && ev.xmlHash === xmlHash && ev.manifesto.numeroLote === numeroLoteFinal;
          });
          if (duplicado) {
            conflitoInternacao(
              "Este XML limpo já foi conciliado anteriormente para estas contas (mesmo hash e lote). Atualize a tela antes de tentar novamente.",
            );
          }
        }

        // Identificar contas que estavam previstas no lote na Limpeza mas NÃO vieram neste XML limpo
        const loteOrigemLimpo = input.numeroLoteOrigem?.trim() || null;
        const guiasForaDoXml = contasEmLimpeza
          .filter((c: any) => {
            if (idsReivindicadosLimpeza.has(Number(c.id))) return false;
            if (idsEsperadosSet.size > 0) {
              return idsEsperadosSet.has(Number(c.id));
            }
            if (loteOrigemLimpo) {
              return String(c.numeroLote || "").trim() === loteOrigemLimpo;
            }
            return false;
          })
          .map((c: any) => ({
            id: Number(c.id),
            numeroGuia: c.numeroGuia || c.numeroContaHospital || c.numeroAtendimento || `#${c.id}`,
            numeroAtendimento: c.numeroAtendimento || null,
            nomePaciente: c.nomePaciente || "Paciente",
            valor: Number(valorEfetivoContaInternacao(c).toFixed(2)),
            numeroLoteAnterior: c.numeroLote || null,
          }));

        let codigoPrestadorPadrao: string | null =
          primeiroProcGeral.codigoPrestadorExecutante ||
          primeiroProcGeral.codigoPrestadorOperadora ||
          null;
        if (!codigoPrestadorPadrao && Number(hospitalEstabId) === 3) {
          codigoPrestadorPadrao = "05562645000131";
        }

        const primeiroMatch = Array.from(matchPorGuiaXml.values())[0];
        const arquivoId = await criarArquivoXmlFabricaProtegido(db, {
          xml: xmlBuffer,
          nome: input.nomeArquivo || "lote_internacao_limpo.xml",
          fabricaContaId: Number(primeiroMatch.id),
          estabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          usuarioId: usuario.id,
          dataReferencia: parseDataCivilFabrica(primeiroMatch.dataAlta || primeiroMatch.dataEntrada),
        });

        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;

        let totalItensPersistidos = 0;
        let valorTotalLote = new Decimal(0);
        let guiasConformes = 0;
        let guiasDivergentes = 0;
        const contaIdsDoLoteLimpo: number[] = [];
        const contasAtualizadas: any[] = [];
        const snapshotsCriados: Array<{ id: number; contaId: number; numeroGuia: string; detalhesRisco: any }> = [];

        const paresOrdenados = [...matchPorGuiaXml.entries()].sort((a, b) => Number(a[1].id) - Number(b[1].id));

        for (const [numeroGuiaXml, conta] of paresOrdenados) {
          const procsConta = mapaGuias.get(numeroGuiaXml) || [];
          const p0 = procsConta[0];
          const numeroGuiaExtraido = numeroGuiaXml;
          const senhaExtraida = p0.senha || conta.senhaAutorizacao || null;
          const carteiraExtraida = p0.pacienteCarteirinha || null;
          const dataReferenciaConta = parseDataCivilFabrica(conta.dataAlta || conta.dataEntrada);
          const setorContaPadronizado = mapTipoAtendimentoParaSetor(conta.tipoAtendimento);
          const nomePacienteFinal = conta.nomePaciente || p0.pacienteNome || "Paciente";
          const competenciaStr = (conta.dataAlta || conta.dataEntrada || now.toISOString())
            .slice(0, 7)
            .replace("-", "/");

          let valorTotalGuia = new Decimal(0);
          const itensCalculados = procsConta.map((p) => {
            const vals = calcularValoresItemInternacao(p);
            valorTotalGuia = valorTotalGuia.plus(vals.valorTotal);
            return { p, vals };
          });

          const tissValues = itensCalculados.map(({ p, vals }, idx) => {
            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            return {
              arquivoId,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              numeroLote: numeroLoteFinal,
              sequencialTransacao: p.sequencialTransacao ? String(p.sequencialTransacao) : null,
              registroAns: p.registroANS || manifesto.registroAns,
              numeroGuiaPrestador: numeroGuiaExtraido,
              numeroGuiaOperadora: p.numeroGuiaOperadora || null,
              senha: p.senha || senhaExtraida,
              carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
              sequencialItem: sequencialItemTissPorArquivo(totalItensPersistidos + idx),
              dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
              tipoItem: tipoItemPadronizado,
              codigoDespesa: p.codigoDespesa || null,
              codigoTabela: codigoTabelaInternacao(p),
              codigoItem: p.codigo,
              descricaoItem: p.descricao || "Item XML",
              quantidade: vals.quantidade.toString(),
              valorUnitario: vals.valorUnitario.toFixed(2),
              valorFaturado: vals.valorTotal.toFixed(2),
              nomeProf: p.nomeMedico || null,
              conselhoProf: p.crmMedico || null,
              numeroConselhoProf: p.crmMedico || null,
              competencia: competenciaStr,
              dataReferencia: dataReferenciaConta,
              codigoPrestadorExecutante: codPrestador,
            };
          });

          if (tissValues.length > 0) {
            await db.insert(faturamentoTiss).values(tissValues as any);
            await persistirXmlItensAuditoriaTissEmTransacao(db, {
              arquivoId,
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              itens: procsConta.map((p, idx) => ({
                sequencialItem: sequencialItemTissPorArquivo(totalItensPersistidos + idx),
                estabelecimentoId: hospitalEstabId,
                convenioId: convenioIdFinal,
                codigoTabela: codigoTabelaInternacao(p),
                proc: p,
              })),
            });
          }
          totalItensPersistidos += procsConta.length;
          valorTotalLote = valorTotalLote.plus(valorTotalGuia);

          const ccItensValues = itensCalculados.map(({ p, vals }) => {
            const tipoItemPadronizado = mapTipoDespesaParaTipoItemFabrica(p.tipoDespesa);
            const codPrestador =
              p.codigoPrestadorExecutante ||
              p.codigoPrestadorOperadora ||
              codigoPrestadorPadrao;

            return {
              origem: "XML" as const,
              numeroConta: numeroGuiaExtraido,
              numeroGuia: numeroGuiaExtraido,
              numeroGuiaOperadora: p.numeroGuiaOperadora || null,
              numeroLote: numeroLoteFinal,
              senha: p.senha || senhaExtraida,
              convenio: convenioNomeFinal,
              convenioId: convenioIdFinal,
              estabelecimentoId: hospitalEstabId,
              pacienteNome: nomePacienteFinal,
              carteiraBeneficiario: p.pacienteCarteirinha || carteiraExtraida,
              dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
              dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
              dataReferencia: dataReferenciaConta,
              competencia: competenciaStr,
              tipoItem: tipoItemPadronizado,
              codigoItem: p.codigo,
              codigoItemTuss: p.codigo,
              codigoTabela: codigoTabelaInternacao(p),
              descricaoItem: p.descricao || "Item XML",
              quantidade: vals.quantidade.toString(),
              valorUnitario: vals.valorUnitario.toFixed(2),
              valorTotal: vals.valorTotal.toFixed(2),
              dataExecucao: parseDataCivilFabrica(p.dataExecucao || conta.dataEntrada),
              profissionalExecutante: p.nomeMedico || null,
              codigoPrestadorExecutante: codPrestador,
              setor: setorContaPadronizado,
              arquivoId,
              statusAnalise: "pendente" as const,
            };
          });

          if (ccItensValues.length > 0) {
            await db.insert(contasConvenioItens).values(ccItensValues as any);
          }

          const [resumoInsert] = await db.insert(contasConvenioResumo).values({
            numeroConta: numeroGuiaExtraido,
            numeroLote: numeroLoteFinal,
            estabelecimentoId: hospitalEstabId,
            origem: "XML",
            arquivoHospitalId: arquivoId,
            convenio: convenioNomeFinal,
            convenioId: convenioIdFinal,
            pacienteNome: nomePacienteFinal,
            carteiraBeneficiario: carteiraExtraida,
            dataInternacao: parseDataCivilFabrica(conta.dataEntrada),
            dataAlta: conta.dataAlta ? parseDataCivilFabrica(conta.dataAlta) : null,
            competencia: competenciaStr,
            totalItens: ccItensValues.length,
            valorTotal: valorTotalGuia.toFixed(2),
            statusAnalise: "pendente",
            buscadoPor: usuario.id,
          });
          const contaConvenioResumoId = Number((resumoInsert as any).insertId);

          await popularDeXmlTissArquivoRestrito(
            {
              estabelecimentoId: hospitalEstabId,
              convenioId: convenioIdFinal,
              arquivoId,
              numeroGuia: numeroGuiaExtraido,
              numeroLote: numeroLoteFinal,
              competencia: competenciaStr,
              pacienteNome: nomePacienteFinal,
              setor: setorContaPadronizado,
            },
            db
          );

          let statusAuditoriaRegras: "pendente" | "conforme" | "divergente" | "revisado" = "pendente";
          let totalDivergencias = 0;
          let scoreRisco = 0;
          let detalhesRiscoBase: Record<string, any> = {};

          try {
            const resultadoComparacao = await compararContaComPadroes(
              numeroGuiaExtraido,
              hospitalEstabId,
              {
                escopoContextoMedico: {
                  estabelecimentoId: hospitalEstabId,
                  numeroConta: numeroGuiaExtraido,
                  arquivoHospitalId: arquivoId,
                  convenioId: convenioIdFinal,
                  numeroLote: numeroLoteFinal,
                  competencia: competenciaStr,
                },
                banco: db,
              }
            );
            totalDivergencias = resultadoComparacao.totalDivergencias || 0;
            scoreRisco = resultadoComparacao.scoreRisco?.score || 0;
            statusAuditoriaRegras =
              resultadoComparacao.statusGeral === "divergente"
                ? "divergente"
                : resultadoComparacao.statusGeral === "conforme"
                  ? "conforme"
                  : "pendente";
            if (resultadoComparacao.scoreRisco && typeof resultadoComparacao.scoreRisco === "object") {
              detalhesRiscoBase = { ...resultadoComparacao.scoreRisco };
            }

            await db
              .update(contasConvenioResumo)
              .set({
                statusAnalise: statusAuditoriaRegras,
                totalDivergencias,
                totalAlertas: resultadoComparacao.totalAlertas || 0,
                scoreRisco,
                detalhesRisco: detalhesRiscoBase,
                divergenciasGerais:
                  resultadoComparacao.divergencias.length > 0
                    ? resultadoComparacao.divergencias
                    : null,
              })
              .where(
                and(
                  eq(contasConvenioResumo.id, contaConvenioResumoId),
                  eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId)
                )
              );

            await persistirStatusItensAuditoriaFabrica(
              db,
              hospitalEstabId,
              numeroGuiaExtraido,
              arquivoId,
              resultadoComparacao,
              {
                convenioId: convenioIdFinal,
                numeroLote: numeroLoteFinal,
                competencia: competenciaStr,
              }
            );
          } catch {
            // Mantém pendente se comparador indisponível
          }

          snapshotsCriados.push({
            id: contaConvenioResumoId,
            contaId: Number(conta.id),
            numeroGuia: numeroGuiaExtraido,
            detalhesRisco: detalhesRiscoBase,
          });

          if (statusAuditoriaRegras === "conforme") guiasConformes += 1;
          else if (statusAuditoriaRegras === "divergente") guiasDivergentes += 1;

          const valorStr = valorTotalGuia.toFixed(2);
          const isConcluidoElegivel =
            statusAuditoriaRegras === "conforme" && totalDivergencias === 0;
          const contaAtualizada = await casContaInternacao(db, conta, {
            convenioNome: convenioNomeFinal,
            numeroLote: numeroLoteFinal,
            senhaAutorizacao: senhaExtraida,
            setorAtual: "limpeza_prontuario",
            statusSetor: isConcluidoElegivel ? "concluido" : "em_andamento",
            limpezaPorId: usuario.id,
            limpezaPorNome: usuarioNome,
            faturistaId: conta.faturistaId || usuario.id,
            faturistaNome: conta.faturistaNome || usuarioNome,
            // Preserva zero explícito inicial já salvo; só preenche se null/undefined
            valorFaturadoInicial:
              conta.valorFaturadoInicial != null
                ? String(conta.valorFaturadoInicial)
                : valorStr,
            valorFaturadoFinal: valorStr,
            totalItensXml: procsConta.length,
            arquivoXmlFaturamentoId: conta.arquivoXmlFaturamentoId || arquivoId,
            arquivoXmlFinalId: arquivoId,
            contaConvenioResumoId,
            statusAuditoriaRegras,
            totalDivergenciasRegras: totalDivergencias,
            scoreRiscoAuditoria: scoreRisco,
          });
          contasAtualizadas.push(contaAtualizada);

          await historicoInternacaoConfirmado(db, {
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: hospitalEstabId,
            setorOrigem: "limpeza_prontuario",
            setorDestino: "limpeza_prontuario",
            acao: "xml_importado",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: valorStr,
            observacao: `XML Limpo do Lote de Internação #${numeroLoteFinal} conciliado na Limpeza (arquivo #${arquivoId}, ${procsConta.length} itens, R$ ${valorStr}).`,
          });

          contaIdsDoLoteLimpo.push(Number(conta.id));
        }

        const evidencia = {
          versao: 1 as const,
          xmlHash,
          arquivoId,
          manifesto,
          membros: snapshotsCriados
            .map((s) => ({ id: s.contaId, snapshotId: s.id, numeroGuia: s.numeroGuia }))
            .sort((a, b) => a.id - b.id),
        };
        for (const s of snapshotsCriados) {
          await db
            .update(contasConvenioResumo)
            .set({ detalhesRisco: { ...s.detalhesRisco, internacao: evidencia } })
            .where(
              and(
                eq(contasConvenioResumo.id, s.id),
                eq(contasConvenioResumo.estabelecimentoId, hospitalEstabId),
              ),
            );
        }

        await confirmarArquivoXmlFabrica(
          db,
          arquivoId,
          hospitalEstabId,
          convenioIdFinal,
          totalItensPersistidos
        );

        const revisaoLote = revisaoLoteInternacao(contasAtualizadas, xmlHash);

        return {
          sucesso: true,
          arquivoId,
          hospitalEstabelecimentoId: hospitalEstabId,
          convenioId: convenioIdFinal,
          convenioNome: convenioNomeFinal,
          numeroLote: numeroLoteFinal,
          revisaoLote,
          totalGuiasXml: mapaGuias.size,
          qtdConciliadasLimpeza: contaIdsDoLoteLimpo.length,
          guiasConformes,
          guiasDivergentes,
          totalItensLote: totalItensPersistidos,
          valorTotalLote: Number(valorTotalLote.toFixed(2)),
          contaIdsDoLoteLimpo,
          guiasXmlForaDaFilaLimpeza: [],
          guiasForaDoXml,
          mensagem:
            guiasForaDoXml.length > 0
              ? `XML Limpo do Lote de Internação #${numeroLoteFinal} conciliado (${contaIdsDoLoteLimpo.length} conta(s) vinculada(s) na Limpeza, R$ ${valorTotalLote.toFixed(2)}). Atenção: ${guiasForaDoXml.length} conta(s) previstas na Limpeza não vieram neste XML.`
              : `XML Limpo do Lote de Internação #${numeroLoteFinal} conciliado com sucesso! Todas as ${contaIdsDoLoteLimpo.length} conta(s) (R$ ${valorTotalLote.toFixed(2)}) estão vinculadas com manifesto íntegro.`,
        };
      });
    }),

  tratarContasRetiradasLoteInternacao: fabricaProcedure
    .input(
      z.object({
        contaIds: z.array(z.number().int().positive()).min(1).max(MAX_CONTAS_LOTE_INTERNACAO),
        acao: z.enum(["manter_limpeza_sem_lote", "devolver_faturamento"]),
        tipoErro: z
          .enum([
            "regra_gabarito",
            "item_faltante",
            "quantidade_divergente",
            "preco_divergente",
            "falha_prontuario",
            "dados_cadastrais",
            "autorizacao_senha",
            "outro",
          ])
          .default("falha_prontuario"),
        motivo: z.string().trim().max(2000).optional().nullable(),
        revisaoEsperada: z.string().min(16).optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const usuario = usuarioFabrica(ctx);
      await exigirAcessoFabrica(usuario);
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], []);
        const contaIds = [...new Set(input.contaIds)].sort((a, b) => a - b);
        const contas = await db
          .select()
          .from(fabricaContas)
          .where(inArray(fabricaContas.id, contaIds))
          .for("update");

        if (contas.length !== contaIds.length) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Uma ou mais contas selecionadas não foram encontradas.",
          });
        }

        const contasOrdenadas = [...contas].sort((a: any, b: any) => Number(a.id) - Number(b.id));
        if (input.revisaoEsperada && revisaoLoteInternacao(contasOrdenadas) !== input.revisaoEsperada) {
          conflitoInternacao("A revisão das contas mudou antes do tratamento de retirada; atualize a tela.");
        }

        await autorizarLoteHospitalar(usuario, contasOrdenadas, "editar");
        await exigirSetoresLoteColaborador(db, usuario, contasOrdenadas);

        for (const c of contasOrdenadas) {
          if (c.setorAtual !== "limpeza_prontuario" || !ehTipoInternacaoLote(c.tipoAtendimento) || ehTipoAmbulatorialPS(c.tipoAtendimento)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message:
                "Apenas contas de Internação que estão no Setor 5 (Limpeza) podem receber este tratamento.",
            });
          }
        }

        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || ctx.user.email || `Usuário #${usuario.id}`;
        const motivoFinal =
          input.motivo?.trim() ||
          (input.acao === "devolver_faturamento"
            ? "Conta retirada do arquivo XML final do Lote de Internação durante a limpeza — verificar pendência."
            : "Conta desvinculada do lote enviado e mantida na fila de Limpeza para próximo lote de Internação.");

        if (input.acao === "devolver_faturamento") {
          for (const id of [...new Set<number>(contasOrdenadas.map((c: any) => Number(c.faturistaId)).filter(Boolean))].sort((a, b) => a - b)) {
            await bloquearColaboradorEsteira(db, id);
            await exigirColaboradorNoEscopo(id, contasOrdenadas.filter((c: any) => Number(c.faturistaId) === id).map((c: any) => c.hospitalEstabelecimentoId), db, ["faturamento"], true);
          }
        }
        for (const conta of contasOrdenadas) {
          const loteAntigo = conta.numeroLote ? `#${conta.numeroLote}` : "anterior";
          const valorMov = valorEfetivoContaInternacao(conta).toFixed(2);

          if (input.acao === "manter_limpeza_sem_lote") {
            await casContaInternacao(db, conta, {
              numeroLote: null,
              arquivoXmlFinalId: null,
              statusSetor: "fila",
              limpezaPorId: usuario.id,
              limpezaPorNome: usuarioNome,
              observacoes: `${conta.observacoes ? `${conta.observacoes} | ` : ""}Retirada do Lote Internação ${loteAntigo} na limpeza (${motivoFinal})`,
            });

            await historicoInternacaoConfirmado(db, {
              fabricaContaId: conta.id,
              hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
              setorOrigem: "limpeza_prontuario",
              setorDestino: "limpeza_prontuario",
              acao: "assumido",
              usuarioId: usuario.id,
              usuarioNome,
              dataEntradaSetor: nowStr,
              dataSaidaSetor: nowStr,
              duracaoSegundos: 0,
              valorMovimentado: valorMov,
              observacao: `Conta de Internação retirada do Lote ${loteAntigo} e mantida em Limpeza aguardando próximo lote: ${motivoFinal}`,
            });
          } else {
            await casContaInternacao(db, conta, {
              numeroLote: null,
              arquivoXmlFinalId: null,
              setorAtual: "faturamento",
              statusSetor: "devolvido_erro",
              entradaSetorAtualEm: now,
              responsavelAtualId: conta.faturistaId || null,
              responsavelAtualNome: conta.faturistaNome || null,
              limpezaPorId: usuario.id,
              limpezaPorNome: usuarioNome,
              qtdRetrabalhos: (Number(conta.qtdRetrabalhos) || 0) + 1,
              ultimoMotivoRetorno: motivoFinal,
            });

            affectedSadt(
              await db.insert(fabricaErrosConta).values({
                fabricaContaId: conta.id,
                hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
                convenioId: conta.convenioId,
                faturistaId: conta.faturistaId,
                faturistaNome: conta.faturistaNome || "Não atribuído",
                auditorId: usuario.id,
                auditorNome: usuarioNome,
                setorOrigemErro: "limpeza_prontuario",
                tipoErro: input.tipoErro,
                codigoItem: null,
                descricaoErro: motivoFinal,
                impactoFinanceiro: "0.00",
                corrigido: "nao",
              }),
              1,
            );

            await historicoInternacaoConfirmado(db, {
              fabricaContaId: conta.id,
              hospitalEstabelecimentoId: conta.hospitalEstabelecimentoId,
              setorOrigem: "limpeza_prontuario",
              setorDestino: "faturamento",
              acao: "devolvido_erro",
              usuarioId: usuario.id,
              usuarioNome,
              dataEntradaSetor: nowStr,
              dataSaidaSetor: nowStr,
              duracaoSegundos: 0,
              valorMovimentado: valorMov,
              observacao: `Conta de Internação fora do XML limpo do Lote ${loteAntigo} — devolvida ao Faturamento: ${motivoFinal}`,
            });
          }
        }

        return {
          sucesso: true,
          totalProcessadas: contasOrdenadas.length,
          contaIdsProcessadas: contaIds,
          acao: input.acao,
          mensagem:
            input.acao === "manter_limpeza_sem_lote"
              ? `${contasOrdenadas.length} conta(s) desvinculada(s) do lote e mantida(s) na fila de Limpeza para próximo lote.`
              : `${contasOrdenadas.length} conta(s) devolvida(s) ao Setor de Faturamento para correção.`,
        };
      });
    }),

  enviarLoteInternacaoConvenio: fabricaProcedure
    .input(
      z.object({
        hospitalEstabelecimentoId: z.number().int().positive(),
        convenioId: z.number().int().positive(),
        numeroLote: z.string().trim().min(1, "Informe o número do lote").max(64),
        arquivoXmlFinalId: z.number().int().positive("Arquivo XML final íntegro obrigatório para registrar envio do lote."),
        contaIds: z.array(z.number().int().positive()).min(1).max(MAX_CONTAS_LOTE_INTERNACAO),
        revisaoEsperada: z.string().min(16, "Revisão íntegra do lote obrigatória."),
        confirmacaoEnvioExterno: z.boolean(),
        metodoEnvioConvenio: z
          .enum(["manual", "rpa_portal", "webservice_tiss"])
          .default("manual"),
        protocoloEnvio: z.string().trim().min(3, "Informe o protocolo externo real.").max(120),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // F1: Separação estrita — este endpoint registra exclusivamente envio MANUAL já realizado
      // com protocolo externo real. Mecanismos automáticos não executados falham fechado sem DML.
      const protocolo = exigirEnvioManualInternacao(
        input.confirmacaoEnvioExterno,
        input.metodoEnvioConvenio,
        input.protocoloEnvio,
      );

      const usuario = usuarioFabrica(ctx);
      await resolverEscopoFabrica(usuario, input.hospitalEstabelecimentoId, "editar");
      const dbOuter = await obterDbFabrica();
      return dbOuter.transaction(async (db: any) => {
        await exigirOperadorAtribuivel(db, usuario, ["limpeza_prontuario", "recursos"], [input.hospitalEstabelecimentoId]);
        await exigirConvenioDoEstabelecimento(
          usuario.id,
          input.convenioId,
          input.hospitalEstabelecimentoId,
          "editar",
          db,
          { permitirSomenteEsteira: true }
        );

        const contaIds = [...new Set(input.contaIds)].sort((a, b) => a - b);
        const numeroLoteLimpo = input.numeroLote.trim();

        // F2 + F3: Valida integralmente arquivo protegido, bytes/hash, manifesto XML,
        // TODAS as contas irmãs do arquivo e do lote, snapshots, itens e auditoria limpa
        const lote = await carregarIntegridadeLoteInternacao(
          db,
          usuario.id,
          {
            hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
            convenioId: input.convenioId,
            numeroLote: numeroLoteLimpo,
            arquivoXmlFinalId: input.arquivoXmlFinalId,
            contaIdsEsperadas: contaIds,
          },
          { exigirElegivelEnvio: true, exigirEvidenciaSnapshot: true },
        );

        if (
          input.revisaoEsperada !== lote.revisao &&
          input.revisaoEsperada !== revisaoLoteInternacao(lote.contas)
        ) {
          conflitoInternacao(
            "A revisão integral do lote de internação mudou desde a abertura do modal. Atualize e revise antes de confirmar novamente.",
          );
        }

        await autorizarLoteHospitalar(usuario, lote.contas, "editar");
        await exigirSetoresLoteColaborador(db, usuario, lote.contas);

        const now = new Date(Math.floor(Date.now() / 1000) * 1000);
        const nowStr = toMysqlDateTime(now);
        const usuarioNome = ctx.user.name || `Usuário #${usuario.id}`;
        const ctxCicloEnvio = await carregarContextoCicloConvenios(db, [
          input.hospitalEstabelecimentoId,
        ]);

        let valorTotalEnviado = new Decimal(0);
        for (const conta of lote.contas) {
          const valor = valorEfetivoContaInternacao(conta);
          valorTotalEnviado = valorTotalEnviado.plus(valor);

          const camposCiclo = avaliarCicloDaContaComContexto(
            {
              convenioId: conta.convenioId,
              dataEntrada: conta.dataEntrada,
              dataAlta: conta.dataAlta,
              dataRecebimentoSafatle: conta.dataRecebimentoSafatle,
              dataEnvioConvenio: nowStr,
              setorAtual: "enviado_convenio",
            },
            ctxCicloEnvio,
            now
          ).camposPersistencia;

          await casContaInternacao(db, conta, {
            setorAtual: "enviado_convenio",
            statusSetor: "concluido",
            entradaSetorAtualEm: now,
            limpezaPorId: usuario.id,
            limpezaPorNome: usuarioNome,
            protocoloEnvioConvenio: protocolo,
            metodoEnvioConvenio: "manual",
            dataEnvioConvenio: nowStr,
            ...camposCiclo,
          });

          await historicoInternacaoConfirmado(db, {
            fabricaContaId: conta.id,
            hospitalEstabelecimentoId: input.hospitalEstabelecimentoId,
            setorOrigem: "limpeza_prontuario",
            setorDestino: "enviado_convenio",
            acao: "enviado_convenio",
            usuarioId: usuario.id,
            usuarioNome,
            dataEntradaSetor: nowStr,
            dataSaidaSetor: nowStr,
            duracaoSegundos: 0,
            valorMovimentado: valor.toFixed(2),
            observacao: JSON.stringify({
              tipo: "envio_manual_lote_internacao_v1",
              numeroLote: numeroLoteLimpo,
              arquivoId: lote.arquivo.id,
              xmlHash: lote.xmlHash,
              revisao: lote.revisao,
              protocolo,
              metodo: "manual",
              confirmacaoEnvioExterno: true,
              transmitiuXml: false,
            }),
          });
        }

        // Readback final do lote inteiro publicado
        const publicadas = await db
          .select()
          .from(fabricaContas)
          .where(inArray(fabricaContas.id, contaIds))
          .for("update");
        if (
          !mesmoConjuntoSadt(contaIds, publicadas.map((c: any) => Number(c.id))) ||
          publicadas.some(
            (c: any) =>
              Number(c.hospitalEstabelecimentoId) !== input.hospitalEstabelecimentoId ||
              Number(c.convenioId) !== input.convenioId ||
              String(c.numeroLote) !== numeroLoteLimpo ||
              Number(c.arquivoXmlFinalId) !== input.arquivoXmlFinalId ||
              c.setorAtual !== "enviado_convenio" ||
              c.statusSetor !== "concluido" ||
              c.metodoEnvioConvenio !== "manual" ||
              c.protocoloEnvioConvenio !== protocolo,
          )
        ) {
          conflitoInternacao("Readback integral do registro manual do lote de internação falhou; operação desfeita.");
        }

        return {
          sucesso: true,
          numeroLote: numeroLoteLimpo,
          protocoloEnvio: protocolo,
          totalGuiasEnviadas: lote.contas.length,
          valorTotalEnviado: Number(valorTotalEnviado.toFixed(2)),
          mensagem: `Registro manual confirmado para o Lote de Internação #${numeroLoteLimpo} (${lote.contas.length} conta(s), R$ ${valorTotalEnviado.toFixed(2)}, protocolo ${protocolo}). Este endpoint não transmitiu XML.`,
        };
      });
    }),
});

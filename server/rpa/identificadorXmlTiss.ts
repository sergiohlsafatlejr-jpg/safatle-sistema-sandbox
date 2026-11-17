import { createHash } from "node:crypto";
import { parseXML } from "../parsers";
import {
  convenios,
  convenioEstabelecimentoPrestador,
  credenciaisPortais,
  estabelecimentos,
} from "../../drizzle/schema";
import { ESTABELECIMENTO_CENTRAL_SAFATLE } from "../hospitalScope";
import { sanitizarNumeroLoteTiss } from "./cofreCredenciais";
import {
  buscarAliasesOperadoraPorRegistroAns,
  nomeContemExpressaoExata,
  normalizarTextoConvenio,
  registrosAnsEquivalentes,
} from "../convenioAnsCatalogo";

export interface ResumoGuiaXmlTiss {
  numeroGuia: string;
  pacienteNome: string;
  carteirinha?: string;
  senha?: string;
  qtdItens: number;
  valorTotal: number;
}

export interface ResultadoIdentificacaoXmlTiss {
  hashXml: string;
  registroAns: string | null;
  codigoPrestadorXml: string | null;
  cnpjPrestadorXml: string | null;
  numeroLote: string;
  versaoTiss: string | null;
  tipoTransacao: string | null;
  qtdGuias: number;
  qtdItens: number;
  valorTotal: number;
  resumoGuias: ResumoGuiaXmlTiss[];
  // Roteamento descoberto no banco
  estabelecimentoIdDetectado: number | null;
  estabelecimentoNomeDetectado: string | null;
  convenioIdDetectado: number | null;
  convenioNomeDetectado: string | null;
  possuiCredencialAtiva: boolean;
  statusCredencial: string | null;
  metodoIdentificacao: string;
  conflitoHospital: boolean;
  mensagemConflito: string | null;
}

function somenteDigitos(valor?: string | null): string {
  return String(valor || "").replace(/\D/g, "");
}

function normalizarCodigoPrestador(valor?: string | null): string {
  return String(valor || "")
    .trim()
    .replace(/^0+/, "")
    .toUpperCase();
}

/**
 * Extrai o texto da primeira ocorrência de uma tag XML ignorando prefixo de namespace (ex: ans:registroANS ou registroANS)
 */
function extrairTagXml(xmlTexto: string, nomeTag: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${nomeTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${nomeTag}>`,
    "i"
  );
  const match = regex.exec(xmlTexto);
  if (!match || !match[1]) return null;
  const limpo = match[1].replace(/<[^>]+>/g, "").trim();
  return limpo || null;
}

/**
 * Extrai um bloco XML inteiro (ex: <ans:cabecalho>...</ans:cabecalho>)
 */
function extrairBlocoXml(xmlTexto: string, nomeTag: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${nomeTag}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${nomeTag}>`,
    "i"
  );
  const match = regex.exec(xmlTexto);
  return match ? match[0] : null;
}

/**
 * Extrai a versão TISS do cabeçalho ou do schema
 */
function extrairVersaoTiss(cabecalhoXml: string, xmlCompleto: string): string | null {
  const direto =
    extrairTagXml(cabecalhoXml, "Padrao") ||
    extrairTagXml(cabecalhoXml, "versaoPadrao");
  if (direto) return direto;

  const schemaMatch = /tissV(\d+_\d+_\d+)\.xsd/i.exec(xmlCompleto);
  if (schemaMatch) {
    return schemaMatch[1].replace(/_/g, ".");
  }
  return null;
}

/**
 * Conta guias diretamente no XML caso o parser de itens detalhados encontre 0 procedimentos
 */
function extrairFallbackGuiasValores(xmlTexto: string): {
  qtdGuias: number;
  valorTotal: number;
} {
  const regexGuias =
    /<(?:[a-zA-Z0-9_-]+:)?(?:guiaSP-SADT|guiaResumoInternacao|guiaConsulta|guiaHonorarios|guiaOdonto|guiaTratamentoOdonto)\b/gi;
  const matchesGuias = xmlTexto.match(regexGuias);
  const qtdGuias = matchesGuias ? matchesGuias.length : 0;

  const regexValorGeral =
    /<(?:[a-zA-Z0-9_-]+:)?(?:valorTotalGeral|valorTotalGuia|valorTotalHonorarios|valorProcedimento)\b[^>]*>\s*([\d.,]+)\s*<\//gi;
  let soma = 0;
  let m: RegExpExecArray | null;
  while ((m = regexValorGeral.exec(xmlTexto)) !== null) {
    const val = parseFloat(m[1].replace(",", "."));
    if (!Number.isNaN(val)) soma += val;
  }

  return { qtdGuias: Math.max(qtdGuias, 1), valorTotal: Number(soma.toFixed(2)) };
}

/**
 * Lê o XML bruto que o faturista subiu, extrai os códigos de identificação do <ans:cabecalho>,
 * calcula quantidade de guias e valor total, e descobre no banco de dados de qual Hospital e Convênio é o arquivo.
 */
export async function identificarERotearXmlTiss(
  xmlBuffer: Buffer,
  db: any,
  opcoes?: {
    estabelecimentoIdContexto?: number | null;
    convenioIdForcado?: number | null;
  }
): Promise<ResultadoIdentificacaoXmlTiss> {
  const hashXml = createHash("sha256").update(xmlBuffer).digest("hex");
  const xmlTexto = xmlBuffer.toString("utf-8");

  const cabecalhoXml = extrairBlocoXml(xmlTexto, "cabecalho") || xmlTexto.slice(0, 6000);
  const origemXml = extrairBlocoXml(cabecalhoXml, "origem") || cabecalhoXml;
  const destinoXml = extrairBlocoXml(cabecalhoXml, "destino") || cabecalhoXml;

  const registroAns =
    extrairTagXml(destinoXml, "registroANS") ||
    extrairTagXml(cabecalhoXml, "registroANS");

  const codigoPrestadorXml =
    extrairTagXml(origemXml, "codigoPrestadorNaOperadora") ||
    extrairTagXml(xmlTexto, "codigoPrestadorNaOperadora");

  const cnpjPrestadorXml =
    extrairTagXml(origemXml, "codigoCNPJ") ||
    extrairTagXml(origemXml, "CNPJ") ||
    extrairTagXml(origemXml, "cnpjContratado") ||
    extrairTagXml(xmlTexto, "cnpjContratado");

  const numeroLoteBruto =
    extrairTagXml(xmlTexto, "numeroLote") ||
    extrairTagXml(cabecalhoXml, "sequencialTransacao");
  const numeroLote = sanitizarNumeroLoteTiss(numeroLoteBruto, hashXml);

  const versaoTiss = extrairVersaoTiss(cabecalhoXml, xmlTexto);
  const tipoTransacao = extrairTagXml(cabecalhoXml, "tipoTransacao");

  // Extrair guias, itens e valores usando o parser TISS do Safatle
  const parsed = await parseXML(xmlBuffer);
  const mapGuias = new Map<string, ResumoGuiaXmlTiss>();
  let valorTotalCalculado = 0;
  let qtdItens = 0;

  if (parsed.success && parsed.procedimentos.length > 0) {
    for (const proc of parsed.procedimentos) {
      const guiaKey =
        proc.guiaNumero ||
        proc.numeroGuiaOperadora ||
        proc.senha ||
        proc.pacienteNome ||
        "GUIA-UNICA";
      const qtd = Number(proc.quantidade) || 1;
      const vu = Number(proc.valorUnitario) || 0;
      const vt = Number(proc.valorTotal) || qtd * vu;
      valorTotalCalculado += vt;
      qtdItens += 1;

      const atual = mapGuias.get(guiaKey);
      if (atual) {
        atual.qtdItens += 1;
        atual.valorTotal = Number((atual.valorTotal + vt).toFixed(2));
      } else {
        mapGuias.set(guiaKey, {
          numeroGuia: String(guiaKey),
          pacienteNome: proc.pacienteNome || "Beneficiário no XML",
          carteirinha: proc.pacienteCarteirinha,
          senha: proc.senha,
          qtdItens: 1,
          valorTotal: Number(vt.toFixed(2)),
        });
      }
    }
  } else {
    const fallback = extrairFallbackGuiasValores(xmlTexto);
    valorTotalCalculado = fallback.valorTotal;
    qtdItens = fallback.qtdGuias;
    mapGuias.set(numeroLote, {
      numeroGuia: numeroLote,
      pacienteNome: `${fallback.qtdGuias} guia(s) no lote`,
      qtdItens: fallback.qtdGuias,
      valorTotal: fallback.valorTotal,
    });
  }

  const resumoGuias = Array.from(mapGuias.values());
  const qtdGuias = Math.max(resumoGuias.length, 1);
  const valorTotal = Number(valorTotalCalculado.toFixed(2));

  // =========================================================================
  // 2. DESCOBERTA AUTOMÁTICA NO BANCO (ESTABELECIMENTO + CONVÊNIO + CREDENCIAL)
  // =========================================================================
  const todosEstabelecimentos = await db.select().from(estabelecimentos);
  const todosConvenios = await db.select().from(convenios);
  const todasCredenciais = await db.select().from(credenciaisPortais);
  const todosVinculosPrestador = await db
    .select()
    .from(convenioEstabelecimentoPrestador);

  const estabPorId = new Map<number, any>(
    todosEstabelecimentos.map((e: any) => [Number(e.id), e])
  );
  const convPorId = new Map<number, any>(
    todosConvenios.map((c: any) => [Number(c.id), c])
  );

  let estabelecimentoIdDetectado: number | null = null;
  let convenioIdDetectado: number | null = opcoes?.convenioIdForcado || null;
  let metodoIdentificacao = "nao_identificado";

  const ansDigitos = somenteDigitos(registroAns);
  const codPrestNorm = normalizarCodigoPrestador(codigoPrestadorXml);
  const codPrestDigitos = somenteDigitos(codigoPrestadorXml);
  const cnpjDigitos =
    somenteDigitos(cnpjPrestadorXml) ||
    (codPrestDigitos.length === 14 ? codPrestDigitos : "");
  const contextoEstabValido =
    opcoes?.estabelecimentoIdContexto &&
    Number(opcoes.estabelecimentoIdContexto) !== ESTABELECIMENTO_CENTRAL_SAFATLE
      ? Number(opcoes.estabelecimentoIdContexto)
      : null;
  const credsAtivas = todasCredenciais.filter((c: any) => c.ativo !== "nao");
  const conveniosAtivos = todosConvenios.filter((c: any) => c.ativo !== "nao");
  let conflitoAnsMensagem: string | null = null;

  if (convenioIdDetectado && ansDigitos) {
    const convForcado = convPorId.get(convenioIdDetectado);
    if (
      convForcado?.registroAns &&
      !registrosAnsEquivalentes(convForcado.registroAns, ansDigitos)
    ) {
      conflitoAnsMensagem = `Conflito ANS: O XML declara Registro ANS ${registroAns || ansDigitos}, incompatível com o convênio selecionado ("${convForcado.nome || convenioIdDetectado}").` ;
    }
  }

  // A) Descobrir o Convênio pelo Registro ANS (sem mascarar ambiguidade)
  let ambiguidadeAns = false;
  if (!convenioIdDetectado && ansDigitos) {
    // 1. Tenta nas credenciais ativas cadastradas com registroAns equivalente
    const credsPorAns = credsAtivas.filter((c: any) =>
      registrosAnsEquivalentes(c.registroAns, ansDigitos)
    );
    const credsAnsEscopo = contextoEstabValido
      ? credsPorAns.filter((c: any) => Number(c.estabelecimentoId) === contextoEstabValido)
      : credsPorAns;
    const credsCand = credsAnsEscopo.length > 0 ? credsAnsEscopo : credsPorAns;
    const convIdsCred = new Set<number>(credsCand.map((c: any) => Number(c.convenioId)).filter((id: number) => id > 0));
    if (convIdsCred.size === 1) {
      convenioIdDetectado = Array.from(convIdsCred)[0];
    } else if (convIdsCred.size > 1) {
      ambiguidadeAns = true;
    }

    // 2. Tenta na tabela convenios ativa (registroAns ou codigo), priorizando escopo quando aplicável
    if (!convenioIdDetectado && !ambiguidadeAns) {
      const convMatches = conveniosAtivos.filter((c: any) => {
        if (contextoEstabValido && c.estabelecimentoId != null && Number(c.estabelecimentoId) !== contextoEstabValido) {
          return false;
        }
        return (
          registrosAnsEquivalentes(c.registroAns, ansDigitos) ||
          somenteDigitos(c.codigo) === ansDigitos
        );
      });
      if (convMatches.length === 1) {
        convenioIdDetectado = Number(convMatches[0].id);
      } else if (convMatches.length > 1) {
        ambiguidadeAns = true;
      }
    }

    // 3. Fallback canônico apenas quando não há conflito de registroAns nem ambiguidade de expresão
    if (!convenioIdDetectado && !ambiguidadeAns) {
      const nomesAlvo = buscarAliasesOperadoraPorRegistroAns(registroAns || ansDigitos);
      if (nomesAlvo.length > 0) {
        const elegiveisSemConflito = conveniosAtivos.filter((c: any) => {
          if (contextoEstabValido && c.estabelecimentoId != null && Number(c.estabelecimentoId) !== contextoEstabValido) {
            return false;
          }
          const cAns = String(c.registroAns || "").trim();
          return !cAns || registrosAnsEquivalentes(cAns, ansDigitos);
        });
        for (const alvo of nomesAlvo) {
          const matchesAlias = elegiveisSemConflito.filter((c: any) =>
            nomeContemExpressaoExata(normalizarTextoConvenio(c.nome), alvo)
          );
          if (matchesAlias.length === 1) {
            convenioIdDetectado = Number(matchesAlias[0].id);
            break;
          }
          if (matchesAlias.length > 1) {
            ambiguidadeAns = true;
            break;
          }
        }
      }
    }
  }

  // B) Descobrir o Estabelecimento (Hospital) somente quando unívoco
  const escolherEstabelecimentoUnico = (lista: any[], metodo: string, inferirConvenio = true) => {
    const estabIds = new Set(lista.map((x: any) => Number(x.estabelecimentoId)).filter((id: number) => id > 0));
    if (estabIds.size !== 1) return false;
    estabelecimentoIdDetectado = Array.from(estabIds)[0];
    if (inferirConvenio && !convenioIdDetectado && !ambiguidadeAns) {
      const convIds = new Set(lista.map((x: any) => Number(x.convenioId)).filter((id: number) => id > 0));
      if (convIds.size === 1) convenioIdDetectado = Array.from(convIds)[0];
    }
    metodoIdentificacao = metodo;
    return true;
  };

  // Prioridade 1: Match pelo codigoPrestadorOperadora no Cofre de Credenciais ativas
  if (codPrestNorm) {
    const credsMatch = credsAtivas.filter((c: any) => {
      if (!c.estabelecimentoId || !c.codigoPrestadorOperadora) return false;
      const cNorm = normalizarCodigoPrestador(c.codigoPrestadorOperadora);
      const cDig = somenteDigitos(c.codigoPrestadorOperadora);
      const bateCodigo =
        cNorm === codPrestNorm ||
        (codPrestDigitos.length >= 4 && cDig === codPrestDigitos);
      if (!bateCodigo) return false;
      if (convenioIdDetectado && Number(c.convenioId) !== convenioIdDetectado) {
        return false;
      }
      return true;
    });
    escolherEstabelecimentoUnico(credsMatch, "cofre_codigo_prestador");
  }

  // Prioridade 2: Match na tabela convenioEstabelecimentoPrestador
  if (!estabelecimentoIdDetectado && codPrestNorm) {
    const vincsMatch = todosVinculosPrestador.filter((v: any) => {
      if (v.ativo === "nao") return false;
      const vNorm = normalizarCodigoPrestador(v.codigoPrestador);
      const vDig = somenteDigitos(v.codigoPrestador);
      const bateCodigo =
        vNorm === codPrestNorm ||
        (codPrestDigitos.length >= 4 && vDig === codPrestDigitos);
      if (!bateCodigo) return false;
      if (convenioIdDetectado && Number(v.convenioId) !== convenioIdDetectado) {
        return false;
      }
      return true;
    });
    escolherEstabelecimentoUnico(vincsMatch, "vinculo_prestador_operadora");
  }

  // Prioridade 3: Match pelo CNPJ do hospital na tabela estabelecimentos
  if (!estabelecimentoIdDetectado && cnpjDigitos.length === 14) {
    const estabsMatch = todosEstabelecimentos.filter(
      (e: any) =>
        Number(e.id) !== ESTABELECIMENTO_CENTRAL_SAFATLE &&
        somenteDigitos(e.cnpj) === cnpjDigitos
    );
    if (estabsMatch.length === 1) {
      estabelecimentoIdDetectado = Number(estabsMatch[0].id);
      metodoIdentificacao = "cnpj_estabelecimento";
    }
  }

  // Prioridade 4: Login da credencial ativa compatível com código/CNPJ do prestador
  if (!estabelecimentoIdDetectado && (codPrestNorm || cnpjDigitos)) {
    const credsLoginMatch = credsAtivas.filter((c: any) => {
      if (!c.estabelecimentoId) return false;
      if (convenioIdDetectado && Number(c.convenioId) !== convenioIdDetectado) return false;
      const loginNorm = normalizarCodigoPrestador(c.login);
      const loginDig = somenteDigitos(c.login);
      return (
        (codPrestNorm && loginNorm === codPrestNorm) ||
        (codPrestDigitos.length >= 5 && loginDig === codPrestDigitos) ||
        (cnpjDigitos.length === 14 && loginDig === cnpjDigitos)
      );
    });
    escolherEstabelecimentoUnico(credsLoginMatch, "login_credencial_portal");
  }
  if (ambiguidadeAns && !convenioIdDetectado && metodoIdentificacao === "nao_identificado") {
    metodoIdentificacao = "ans_ambiguo";
  }

  // =========================================================================
  // 3. TRAVA DE SEGURANÇA MULTI-HOSPITAL (ANTI-ERRO HUMANO NO UPLOAD)
  // =========================================================================
  let conflitoHospital = Boolean(conflitoAnsMensagem);
  let mensagemConflito: string | null = conflitoAnsMensagem;
  const contextoId = opcoes?.estabelecimentoIdContexto
    ? Number(opcoes.estabelecimentoIdContexto)
    : null;

  if (
    contextoId &&
    contextoId !== ESTABELECIMENTO_CENTRAL_SAFATLE &&
    estabelecimentoIdDetectado &&
    estabelecimentoIdDetectado !== contextoId
  ) {
    const hospXml =
      estabPorId.get(estabelecimentoIdDetectado)?.nome ||
      `ID #${estabelecimentoIdDetectado}`;
    const hospTela =
      estabPorId.get(contextoId)?.nome || `ID #${contextoId}`;
    conflitoHospital = true;
    mensagemConflito = `Trava Multi-Hospital: O cabeçalho deste XML pertence a "${hospXml}" (Prestador: ${codigoPrestadorXml || cnpjPrestadorXml}), mas você selecionou "${hospTela}".`;
  }

  // Se o XML não tinha vínculo prévio mas o usuário selecionou um hospital específico (não-Central), assume o hospital selecionado
  const estabFinalId =
    estabelecimentoIdDetectado ||
    (contextoId && contextoId !== ESTABELECIMENTO_CENTRAL_SAFATLE
      ? contextoId
      : null);

  // Verificar se existe credencial ativa estritamente vinculada ao par (estabelecimentoId, convenioId)
  const credencialEncontrada = todasCredenciais.find((c: any) => {
    if (c.ativo === "nao") return false;
    const bateConv = convenioIdDetectado && Number(c.convenioId) === convenioIdDetectado;
    const bateEstab =
      Boolean(estabFinalId) &&
      Boolean(c.estabelecimentoId) &&
      Number(c.estabelecimentoId) === Number(estabFinalId);
    return Boolean(bateConv && bateEstab);
  });

  return {
    hashXml,
    registroAns,
    codigoPrestadorXml,
    cnpjPrestadorXml,
    numeroLote,
    versaoTiss,
    tipoTransacao,
    qtdGuias,
    qtdItens,
    valorTotal,
    resumoGuias: resumoGuias.slice(0, 30),
    estabelecimentoIdDetectado: estabFinalId,
    estabelecimentoNomeDetectado: estabFinalId
      ? estabPorId.get(estabFinalId)?.nome || `Hospital #${estabFinalId}`
      : null,
    convenioIdDetectado,
    convenioNomeDetectado: convenioIdDetectado
      ? convPorId.get(convenioIdDetectado)?.nome || `Convênio #${convenioIdDetectado}`
      : null,
    possuiCredencialAtiva: Boolean(credencialEncontrada),
    statusCredencial: credencialEncontrada
      ? credencialEncontrada.statusCredencial || "ATIVA"
      : null,
    metodoIdentificacao,
    conflitoHospital,
    mensagemConflito,
  };
}

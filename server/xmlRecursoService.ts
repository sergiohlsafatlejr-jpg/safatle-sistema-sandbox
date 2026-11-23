/**
 * Service para geração de XML de recurso de glosa
 * Formato: TISS 3.03.01 - DEMONSTRATIVO_ANALISE_CONTA
 * Baseado no modelo de importação do TASY
 *
 * IMPORTANTE: O XML gerado contém TODA a guia (itens pagos e glosados),
 * não apenas os itens glosados. Os itens glosados são identificados
 * pelo código de glosa numérico.
 */

import { getDb } from "./db";
import { sql, type SQL } from "drizzle-orm";
import { storagePut } from "./storage";
import { confirmarAfetados, linhasConfirmadas } from "./justificativasConciliacaoCompat";
import { lerEstadoXml, confirmarReservaXml, confirmarRegistroXml, confirmarAuditXml,
  capturarFinalizacaoXml, materialItemXml, erroControladoXml, type PinXmlRecurso } from "./xmlRecursoIntegridade";
import * as crypto from "crypto";

interface GuiaCompleta {
  numeroGuia: string;
  numeroGuiaOperadora: string | null;
  senha: string | null;
  pacienteNome: string | null;
  carteiraBeneficiario: string | null;
  dataInicioFat: string | null;
  dataFimFat: string | null;
  itens: ItemGuia[];
  valorInformadoGuia: number;
  valorProcessadoGuia: number;
  valorLiberadoGuia: number;
  valorGlosaGuia: number;
  temGlosa: boolean;
}

interface ItemGuia {
  id: number;
  codigoItem: string;
  descricaoItem: string;
  codigoTabela: string;
  dataExecucao: string | null;
  valorFaturado: number;
  valorPago: number;
  valorGlosa: number;
  quantidade: number;
  statusConciliacao: string;
  codigoGlosa: string | null;
  motivoGlosa: string | null;
  material: Record<string, unknown>;
  tabelaFonte: string;
}

interface DadosPrestador {
  cnpj: string;
  nome: string;
  cnes: string;
  codigoPrestador: string;
}

interface DadosConvenio {
  registroANS: string;
  nome: string;
  cnpj: string;
}

function mapearCodigoTabela(tipoItem: string | null, codigoTabelaOriginal: string | null): string {
  if (codigoTabelaOriginal) {
    const mapa: Record<string, string> = {
      '02': '20',
      '03': '19',
      '04': '22',
      '05': '18',
      '07': '18',
      '01': '01',
    };
    return mapa[codigoTabelaOriginal] || codigoTabelaOriginal;
  }

  if (!tipoItem) return '22';
  const tipo = tipoItem.toUpperCase();
  if (tipo.includes('MEDICAMENTO') || tipo.includes('MED')) return '20';
  if (tipo.includes('MATERIAL') || tipo.includes('MAT')) return '19';
  if (tipo.includes('DIARIA') || tipo.includes('DIÁRIA')) return '18';
  if (tipo.includes('TAXA')) return '18';
  if (tipo.includes('GAS') || tipo.includes('GÁS')) return '01';
  return '22';
}

function escapeXml(str: string | null | undefined): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatarData(data: string | Date | null): string {
  if (!data) return new Date().toISOString().split('T')[0];
  const d = new Date(data);
  return d.toISOString().split('T')[0];
}

function formatarValor(valor: number | null | undefined): string {
  if (valor === null || valor === undefined) return '0';
  return Number(valor).toFixed(2);
}

function limparCnpj(cnpj: string | null): string {
  if (!cnpj) return '';
  return cnpj.replace(/[^\d]/g, '');
}

function gerarHashMD5(conteudo: string): string {
  return crypto.createHash('md5').update(conteudo).digest('hex');
}

function extrairCodigoGlosaNumerico(codigoGlosa: string | null): string | null {
  if (!codigoGlosa) return null;
  const numeros = codigoGlosa.replace(/[^\d]/g, '');
  return numeros || null;
}

function sanitizarSlugArquivoGuia(guia: string): string {
  const limpo = guia.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return limpo || 'guia';
}

async function buscarDadosGuiasCompletas(
  db: any,
  estabelecimentoId: number,
  guiasUnicas: string[],
  convenioIdEsperado?: number,
): Promise<{
  guias: GuiaCompleta[];
  convenioIdResolvido: number | null;
}> {
  const guiasSql = sql.join(guiasUnicas.map((g) => sql`${g}`), sql`, `);
  const filtroConvenioCa =
    convenioIdEsperado !== undefined ? sql` AND ca.convenioId = ${convenioIdEsperado}` : sql``;

  const [itensResult] = await db.execute(sql`
    SELECT
      ca.id,
      ca.numeroGuia,
      ca.codigoItem,
      ca.descricaoItem,
      ca.tipoItem,
      ca.dataExecucao,
      ca.valorFaturado,
      ca.valorPago,
      ca.valorGlosa,
      ca.valorRecurso,
      ca.quantidade,
      ca.competencia,
      ca.convenio,
      ca.convenioId,
      ca.statusConciliacao,
      ca.codigoGlosa,
      ca.motivoGlosa,
      ca.pacienteNome,
      ca.codigoPrestadorExecutante,
      ca.glosaAceita,
      ca.xmlRecursoLoteId
    FROM conciliados_automatico ca
    WHERE ca.estabelecimentoId = ${estabelecimentoId}
      AND ca.numeroGuia IN (${guiasSql})
      AND ca.vinculadoAoId IS NULL${filtroConvenioCa}
    ORDER BY ca.numeroGuia, ca.dataExecucao, ca.codigoItem
  `);

  const itens = linhasConfirmadas(itensResult);
  if (itens.length === 0) {
    return { guias: [], convenioIdResolvido: convenioIdEsperado ?? null };
  }

  const conveniosObservados = new Set<number>();
  for (const item of itens) {
    if (item.glosaAceita !== undefined && item.glosaAceita !== null && Number(item.glosaAceita) !== 0) {
      throw new Error("Item com glosa aceita não pode ser incluído na geração de XML de recurso");
    }
    if (item.xmlRecursoLoteId !== undefined && item.xmlRecursoLoteId !== null) {
      throw new Error("Item já reservado em lote de recurso; não é permitido sobrescrever reserva ativa");
    }
    if (item.convenioId !== undefined && item.convenioId !== null) {
      const cid = Number(item.convenioId);
      if (!Number.isSafeInteger(cid) || cid <= 0) {
        throw new Error("Convênio inválido nos itens selecionados");
      }
      conveniosObservados.add(cid);
    }
  }

  if (conveniosObservados.size > 1) {
    throw new Error("Guias selecionadas pertencem a múltiplos convênios; selecione um único convênio");
  }
  const convenioUnicoItens = conveniosObservados.size === 1 ? [...conveniosObservados][0] : null;
  if (
    convenioIdEsperado !== undefined &&
    convenioUnicoItens !== null &&
    convenioUnicoItens !== convenioIdEsperado
  ) {
    throw new Error("Convênio dos itens diverge do convênio informado para geração do XML");
  }
  const convenioIdResolvido = convenioIdEsperado ?? convenioUnicoItens;

  const filtroConvenioFu =
    convenioIdResolvido !== null ? sql` AND fu.convenioId = ${convenioIdResolvido}` : sql``;
  const [fuResult] = await db.execute(sql`
    SELECT DISTINCT
      fu.numeroGuia,
      fu.numeroGuiaOperadora,
      fu.senha,
      fu.pacienteNome,
      fu.carteiraBeneficiario,
      fu.protocolo,
      fu.lotePrestador,
      MIN(fu.dataExecucao) as dataInicioFat,
      MAX(fu.dataExecucao) as dataFimFat
    FROM faturamento_unificado fu
    WHERE fu.estabelecimentoId = ${estabelecimentoId}
      AND fu.numeroGuia IN (${guiasSql})${filtroConvenioFu}
    GROUP BY fu.numeroGuia, fu.numeroGuiaOperadora, fu.senha, fu.pacienteNome, fu.carteiraBeneficiario, fu.protocolo, fu.lotePrestador
  `);

  const fuMap = new Map<string, any>();
  for (const fu of linhasConfirmadas(fuResult)) {
    fuMap.set(String(fu.numeroGuia), fu);
  }

  const filtroConvenioFt =
    convenioIdResolvido !== null ? sql` AND convenioId = ${convenioIdResolvido}` : sql``;
  const [ftResult] = await db.execute(sql`
    SELECT
      numero_guia_prestador as numeroGuia,
      codigo_item as codigoItem,
      codigo_tabela as codigoTabela
    FROM faturamento_tiss
    WHERE (estabelecimentoId = ${estabelecimentoId} OR estabelecimento_id = ${estabelecimentoId})
      AND numero_guia_prestador IN (${guiasSql})${filtroConvenioFt}
  `);

  const ftMap = new Map<string, string>();
  for (const ft of linhasConfirmadas(ftResult)) {
    const key = `${ft.numeroGuia}|${ft.codigoItem}`;
    ftMap.set(key, String(ft.codigoTabela || ''));
  }

  const guiasMap = new Map<string, GuiaCompleta>();

  for (const item of itens) {
    const guia = String(item.numeroGuia);
    const fu = fuMap.get(guia);
    const codigoTabelaOriginal = ftMap.get(`${guia}|${item.codigoItem}`);
    const statusConc = String(item.statusConciliacao || '');

    if (!guiasMap.has(guia)) {
      guiasMap.set(guia, {
        numeroGuia: guia,
        numeroGuiaOperadora: fu?.numeroGuiaOperadora ? String(fu.numeroGuiaOperadora) : `0${guia}`,
        senha: fu?.senha ? String(fu.senha) : null,
        pacienteNome: fu?.pacienteNome ? String(fu.pacienteNome) : (item.pacienteNome ? String(item.pacienteNome) : null),
        carteiraBeneficiario: fu?.carteiraBeneficiario ? String(fu.carteiraBeneficiario) : null,
        dataInicioFat: fu?.dataInicioFat ? formatarData(fu.dataInicioFat) : null,
        dataFimFat: fu?.dataFimFat ? formatarData(fu.dataFimFat) : null,
        itens: [],
        valorInformadoGuia: 0,
        valorProcessadoGuia: 0,
        valorLiberadoGuia: 0,
        valorGlosaGuia: 0,
        temGlosa: false,
      });
    }

    const guiaObj = guiasMap.get(guia)!;
    const valorFaturado = Number(item.valorFaturado) || 0;
    const valorPago = Number(item.valorPago) || 0;
    const valorGlosa = Number(item.valorGlosa) || 0;
    const isGlosado =
      statusConc === 'glosado' ||
      statusConc === 'glosa_total' ||
      statusConc === 'glosa_parcial' ||
      valorGlosa > 0;

    if (statusConc === 'terceiro') {
      continue;
    }

    if (isGlosado) {
      guiaObj.temGlosa = true;
    }

    guiaObj.itens.push({
      id: Number(item.id),
      codigoItem: String(item.codigoItem || ''),
      descricaoItem: String(item.descricaoItem || ''),
      codigoTabela: mapearCodigoTabela(item.tipoItem, codigoTabelaOriginal || null),
      dataExecucao: item.dataExecucao ? formatarData(item.dataExecucao) : null,
      valorFaturado,
      valorPago,
      valorGlosa,
      quantidade: Number(item.quantidade) || 1,
      statusConciliacao: statusConc,
      codigoGlosa: extrairCodigoGlosaNumerico(item.codigoGlosa ? String(item.codigoGlosa) : null),
      motivoGlosa: item.motivoGlosa ? String(item.motivoGlosa) : null,
      material: materialItemXml(item),
      tabelaFonte: codigoTabelaOriginal || '',
    });

    guiaObj.valorInformadoGuia += valorFaturado;
    guiaObj.valorProcessadoGuia += valorPago;
    guiaObj.valorLiberadoGuia += valorPago;
    if (isGlosado) {
      guiaObj.valorGlosaGuia += valorGlosa > 0 ? valorGlosa : (valorFaturado - valorPago);
    }
  }

  return {
    guias: Array.from(guiasMap.values()),
    convenioIdResolvido,
  };
}

async function buscarDadosPrestador(db: any, estabelecimentoId: number): Promise<DadosPrestador> {
  const [result] = await db.execute(sql`
    SELECT nome, cnpj FROM estabelecimentos WHERE id = ${estabelecimentoId}
  `);

  const estab = linhasConfirmadas(result)[0];
  if (!estab) throw new Error(`Estabelecimento ${estabelecimentoId} não encontrado`);

  return {
    cnpj: limparCnpj(estab.cnpj),
    nome: String(estab.nome || ''),
    cnes: '2337819',
    codigoPrestador: '',
  };
}

async function buscarDadosConvenio(
  db: any,
  convenioId: number,
  estabelecimentoId: number,
): Promise<{ convenio: DadosConvenio; codigoPrestador: string }> {
  const [convResult] = await db.execute(sql`
    SELECT c.nome, c.codigo FROM convenios c
    WHERE c.id = ${convenioId}
      AND (c.estabelecimentoId = ${estabelecimentoId} OR c.estabelecimentoId IS NULL)
  `);

  const conv = linhasConfirmadas(convResult)[0];
  if (!conv) throw new Error(`Convênio ${convenioId} não encontrado para este estabelecimento`);

  const [cepResult] = await db.execute(sql`
    SELECT codigoPrestador FROM convenioEstabelecimentoPrestador
    WHERE convenioId = ${convenioId} AND estabelecimentoId = ${estabelecimentoId}
    LIMIT 1
  `);

  const cep = linhasConfirmadas(cepResult)[0];

  return {
    convenio: {
      registroANS: '',
      nome: String(conv.nome || ''),
      cnpj: '',
    },
    codigoPrestador: cep ? String(cep.codigoPrestador) : '',
  };
}

function gerarXmlDemonstrativo(
  guias: GuiaCompleta[],
  prestador: DadosPrestador,
  convenioNome: string,
  codigoPrestador: string,
  registroANS: string,
  cnpjOperadora: string,
  numeroDemonstrativo: string,
  numeroProtocolo: string,
  lotePrestador: string,
  dataProtocolo: string,
): string {
  const agora = new Date();
  const dataRegistro = agora.toISOString().split('T')[0];
  const horaRegistro = `${agora.getHours().toString().padStart(2, '0')}:${agora.getMinutes().toString().padStart(2, '0')}:${agora.getSeconds().toString().padStart(2, '0')}.0000000-03:00`;

  let valorInformadoProtocolo = 0;
  let valorProcessadoProtocolo = 0;
  let valorLiberadoProtocolo = 0;
  let valorGlosaProtocolo = 0;

  for (const guia of guias) {
    valorInformadoProtocolo += guia.valorInformadoGuia;
    valorProcessadoProtocolo += guia.valorProcessadoGuia;
    valorLiberadoProtocolo += guia.valorLiberadoGuia;
    valorGlosaProtocolo += guia.valorGlosaGuia;
  }

  let guiasXml = '';
  for (const guia of guias) {
    let detalhesXml = '';
    for (const item of guia.itens) {
      const isGlosado =
        item.statusConciliacao === 'glosado' ||
        item.statusConciliacao === 'glosa_total' ||
        item.statusConciliacao === 'glosa_parcial' ||
        item.valorGlosa > 0;

      detalhesXml += `
            <ans:detalhesGuia>
              <ans:dataRealizacao>${item.dataExecucao || dataRegistro}</ans:dataRealizacao>
              <ans:procedimento>
                <ans:codigoTabela>${escapeXml(item.codigoTabela)}</ans:codigoTabela>
                <ans:codigoProcedimento>${escapeXml(item.codigoItem)}</ans:codigoProcedimento>
                <ans:descricaoProcedimento>${escapeXml(item.descricaoItem)}</ans:descricaoProcedimento>
              </ans:procedimento>
              <ans:valorInformado>${formatarValor(item.valorFaturado)}</ans:valorInformado>
              <ans:qtdExecutada>${item.quantidade}</ans:qtdExecutada>
              <ans:valorProcessado>${formatarValor(item.valorPago)}</ans:valorProcessado>
              <ans:valorLiberado>${formatarValor(item.valorPago)}</ans:valorLiberado>${isGlosado && item.codigoGlosa ? `
              <ans:relacaoGlosa>
                <ans:valorGlosa>${formatarValor(item.valorGlosa > 0 ? item.valorGlosa : (item.valorFaturado - item.valorPago))}</ans:valorGlosa>
                <ans:tipoGlosa>${escapeXml(item.codigoGlosa)}</ans:tipoGlosa>
              </ans:relacaoGlosa>` : ''}
            </ans:detalhesGuia>`;
    }

    guiasXml += `
          <ans:relacaoGuias>
            <ans:numeroGuiaPrestador>${escapeXml(guia.numeroGuia)}</ans:numeroGuiaPrestador>
            <ans:numeroGuiaOperadora>${escapeXml(guia.numeroGuiaOperadora)}</ans:numeroGuiaOperadora>${guia.senha ? `
            <ans:senha>${escapeXml(guia.senha)}</ans:senha>` : ''}${guia.pacienteNome ? `
            <ans:nomeBeneficiario>${escapeXml(guia.pacienteNome)}</ans:nomeBeneficiario>` : ''}${guia.carteiraBeneficiario ? `
            <ans:numeroCarteira>${escapeXml(guia.carteiraBeneficiario)}</ans:numeroCarteira>` : ''}
            <ans:dataInicioFat>${guia.dataInicioFat || dataRegistro}</ans:dataInicioFat>
            <ans:horaInicioFat>00:00:00.0000000-03:00</ans:horaInicioFat>
            <ans:dataFimFat>${guia.dataFimFat || dataRegistro}</ans:dataFimFat>
            <ans:horaFimFat>00:00:00.0000000-03:00</ans:horaFimFat>
            <ans:situacaoGuia>6</ans:situacaoGuia>${detalhesXml}
            <ans:valorInformadoGuia>${formatarValor(guia.valorInformadoGuia)}</ans:valorInformadoGuia>
            <ans:valorProcessadoGuia>${formatarValor(guia.valorProcessadoGuia)}</ans:valorProcessadoGuia>
            <ans:valorLiberadoGuia>${formatarValor(guia.valorLiberadoGuia)}</ans:valorLiberadoGuia>${guia.valorGlosaGuia > 0 ? `
            <ans:valorGlosaGuia>${formatarValor(guia.valorGlosaGuia)}</ans:valorGlosaGuia>` : ''}
          </ans:relacaoGuias>`;
  }

  const xmlBody = `<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.ans.gov.br/padroes/tiss/schemas http://www.ans.gov.br/padroes/tiss/schemas/tissV3_03_01.xsd">
  <ans:cabecalho>
    <ans:identificacaoTransacao>
      <ans:tipoTransacao>DEMONSTRATIVO_ANALISE_CONTA</ans:tipoTransacao>
      <ans:sequencialTransacao>1</ans:sequencialTransacao>
      <ans:dataRegistroTransacao>${dataRegistro}</ans:dataRegistroTransacao>
      <ans:horaRegistroTransacao>${horaRegistro}</ans:horaRegistroTransacao>
    </ans:identificacaoTransacao>
    <ans:origem>
      <ans:registroANS>${escapeXml(registroANS)}</ans:registroANS>
    </ans:origem>
    <ans:destino>
      <ans:identificacaoPrestador>
        <ans:codigoPrestadorNaOperadora>${escapeXml(codigoPrestador)}</ans:codigoPrestadorNaOperadora>
      </ans:identificacaoPrestador>
    </ans:destino>
    <ans:Padrao>3.03.01</ans:Padrao>
  </ans:cabecalho>
  <ans:operadoraParaPrestador>
    <ans:demonstrativosRetorno>
      <ans:demonstrativoAnaliseConta>
      <ans:cabecalhoDemonstrativo>
        <ans:registroANS>${escapeXml(registroANS)}</ans:registroANS>
        <ans:numeroDemonstrativo>${escapeXml(numeroDemonstrativo)}</ans:numeroDemonstrativo>
        <ans:nomeOperadora>${escapeXml(convenioNome)}</ans:nomeOperadora>
        <ans:numeroCNPJ>${escapeXml(cnpjOperadora)}</ans:numeroCNPJ>
        <ans:dataEmissao>${dataRegistro}</ans:dataEmissao>
      </ans:cabecalhoDemonstrativo>
      <ans:dadosPrestador>
        <ans:dadosContratado>
          <ans:cnpjContratado>${escapeXml(prestador.cnpj)}</ans:cnpjContratado>
          <ans:nomeContratado>${escapeXml(prestador.nome)}</ans:nomeContratado>
        </ans:dadosContratado>
        <ans:CNES>${escapeXml(prestador.cnes)}</ans:CNES>
      </ans:dadosPrestador>
      <ans:dadosConta>
        <ans:dadosProtocolo>
          <ans:numeroLotePrestador>${escapeXml(lotePrestador)}</ans:numeroLotePrestador>
          <ans:numeroProtocolo>${escapeXml(numeroProtocolo)}</ans:numeroProtocolo>
          <ans:dataProtocolo>${dataProtocolo}</ans:dataProtocolo>
          <ans:situacaoProtocolo>6</ans:situacaoProtocolo>${guiasXml}
          <ans:valorInformadoProtocolo>${formatarValor(valorInformadoProtocolo)}</ans:valorInformadoProtocolo>
          <ans:valorProcessadoProtocolo>${formatarValor(valorProcessadoProtocolo)}</ans:valorProcessadoProtocolo>
          <ans:valorLiberadoProtocolo>${formatarValor(valorLiberadoProtocolo)}</ans:valorLiberadoProtocolo>${valorGlosaProtocolo > 0 ? `
          <ans:valorGlosaProtocolo>${formatarValor(valorGlosaProtocolo)}</ans:valorGlosaProtocolo>` : ''}
        </ans:dadosProtocolo>
      </ans:dadosConta>
      <ans:valorInformadoGeral>${formatarValor(valorInformadoProtocolo)}</ans:valorInformadoGeral>
      <ans:valorProcessadoGeral>${formatarValor(valorProcessadoProtocolo)}</ans:valorProcessadoGeral>
      <ans:valorLiberadoGeral>${formatarValor(valorLiberadoProtocolo)}</ans:valorLiberadoGeral>${valorGlosaProtocolo > 0 ? `
      <ans:valorGlosaGeral>${formatarValor(valorGlosaProtocolo)}</ans:valorGlosaGeral>` : ''}
    </ans:demonstrativoAnaliseConta>
    </ans:demonstrativosRetorno>
  </ans:operadoraParaPrestador>
  <ans:epilogo>
    <ans:hash>HASH_PLACEHOLDER</ans:hash>
  </ans:epilogo>
</ans:mensagemTISS>`;

  const hash = gerarHashMD5(xmlBody.replace('HASH_PLACEHOLDER', ''));
  return xmlBody.replace('HASH_PLACEHOLDER', hash);
}

export async function gerarXmlRecurso(params: {
  estabelecimentoId: number;
  guias: string[];
  convenioId?: number;
  registroANS?: string;
  cnpjOperadora?: string;
  numeroDemonstrativo?: string;
  numeroProtocolo?: string;
  lotePrestador?: string;
  dataProtocolo?: string;
  userId?: number;
}): Promise<{
  xmlUrl: string;
  xmlKey: string;
  nomeArquivo: string;
  totalGuias: number;
  totalItens: number;
  totalItensGlosados: number;
  valorTotalFaturado: number;
  valorTotalGlosado: number;
  registroId: number;
  loteRecursoId: number;
  numeroLote: string;
}> {
  if (!Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0) {
    throw new Error("Identidade de estabelecimento inválida para geração de XML");
  }
  if (
    !Array.isArray(params.guias) ||
    params.guias.length === 0 ||
    params.guias.length > 500 ||
    params.guias.some((g) => typeof g !== "string" || !g.trim() || g.trim().length > 50)
  ) {
    throw new Error("Selecione ao menos uma guia válida para geração de XML");
  }
  const guiasUnicas = [...new Set(params.guias.map((g) => g.trim()))];
  if (guiasUnicas.length !== params.guias.length) {
    throw new Error("Lista de guias contém duplicidades; selecione guias únicas");
  }
  if (params.convenioId !== undefined && (!Number.isSafeInteger(params.convenioId) || params.convenioId <= 0)) {
    throw new Error("Identidade de convênio inválida para geração de XML");
  }
  if (params.userId === undefined || !Number.isSafeInteger(params.userId) || params.userId <= 0) {
    throw new Error("Identidade de usuário obrigatória para geração de XML");
  }
  // Não permitir que o chamador mude autor/escopo enquanto aguardamos I/O.
  params = { ...params, guias: [...params.guias] };

  const db = await getDb();
  if (!db) throw new Error("Database não disponível");
  if (typeof (db as any).transaction !== "function") {
    throw new Error("Transação obrigatória indisponível para geração de XML");
  }
  const dbMod: any = await import("./db");
  if (typeof dbMod.criarLoteRecurso !== "function") {
    throw new Error("Serviço de reserva oficial de lote indisponível para geração de XML");
  }

  // 1. Leitura e validação integral ANTES de qualquer escrita ou storage
  const { guias: guiasData, convenioIdResolvido } = await buscarDadosGuiasCompletas(
    db,
    params.estabelecimentoId,
    guiasUnicas,
    params.convenioId,
  );

  if (guiasData.length === 0) {
    throw new Error("Nenhum item encontrado para as guias selecionadas");
  }
  const guiasEncontradasSet = new Set(
    guiasData.filter((g) => g.itens.length > 0).map((g) => g.numeroGuia),
  );
  if (guiasData.length !== guiasUnicas.length || guiasUnicas.some((g) => !guiasEncontradasSet.has(g))) {
    throw new Error("Seleção integral não confirmada: uma ou mais guias não pertencem a este escopo ou não possuem itens próprios");
  }
  if (!convenioIdResolvido || !Number.isSafeInteger(convenioIdResolvido) || convenioIdResolvido <= 0) {
    throw new Error("Convênio das guias selecionadas não identificado para reserva oficial");
  }

  const idsTodosItens: number[] = [];
  const idsItensGlosados: number[] = [];
  let totalItens = 0;
  let totalItensGlosados = 0;
  let valorTotalFaturado = 0;
  let valorTotalGlosado = 0;

  for (const guia of guiasData) {
    totalItens += guia.itens.length;
    valorTotalFaturado += guia.valorInformadoGuia;
    for (const item of guia.itens) {
      idsTodosItens.push(item.id);
      if (
        item.valorGlosa > 0 ||
        item.statusConciliacao === 'glosado' ||
        item.statusConciliacao === 'glosa_total' ||
        item.statusConciliacao === 'glosa_parcial'
      ) {
        idsItensGlosados.push(item.id);
        totalItensGlosados++;
        valorTotalGlosado += item.valorGlosa;
      }
    }
  }

  if (idsItensGlosados.length === 0) {
    throw new Error("Nenhum item glosado elegível encontrado nas guias selecionadas");
  }
  if (idsTodosItens.some(id => !Number.isSafeInteger(id) || id <= 0) ||
      new Set(idsTodosItens).size !== idsTodosItens.length) {
    throw new Error("Identidade integral dos itens XML não confirmada");
  }

  const prestador = await buscarDadosPrestador(db, params.estabelecimentoId);
  const dadosConv = await buscarDadosConvenio(db, convenioIdResolvido, params.estabelecimentoId);
  const convenioNome = dadosConv.convenio.nome;
  const codigoPrestador = dadosConv.codigoPrestador;

  let lotePrestador = params.lotePrestador || '';
  if (!lotePrestador && guiasUnicas.length > 0) {
    const guiasSql = sql.join(guiasUnicas.map((g) => sql`${g}`), sql`, `);
    const [lpResult] = await db.execute(sql`
      SELECT DISTINCT lotePrestador FROM faturamento_unificado
      WHERE estabelecimentoId = ${params.estabelecimentoId}
        AND convenioId = ${convenioIdResolvido}
        AND numeroGuia IN (${guiasSql})
        AND lotePrestador IS NOT NULL
      LIMIT 1
    `);
    const lp = linhasConfirmadas(lpResult)[0];
    if (lp) lotePrestador = String(lp.lotePrestador);
  }

  const numeroDemonstrativo = params.numeroDemonstrativo || `REC-${Date.now()}`;
  const numeroProtocolo = params.numeroProtocolo || lotePrestador || `${Date.now()}`;
  const dataProtocolo = params.dataProtocolo || new Date().toISOString().split('T')[0];

  const xmlContent = gerarXmlDemonstrativo(
    guiasData,
    prestador,
    convenioNome,
    codigoPrestador,
    params.registroANS || '',
    params.cnpjOperadora || '',
    numeroDemonstrativo,
    numeroProtocolo,
    lotePrestador,
    dataProtocolo,
  );

  const timestamp = Date.now();
  const nomeArquivo = guiasUnicas.length === 1
    ? `recurso_guia_${sanitizarSlugArquivoGuia(guiasUnicas[0])}_${timestamp}.xml`
    : `recurso_lote_${guiasData.length}guias_${timestamp}.xml`;
  const fileKey = `xml-recursos/${params.estabelecimentoId}/${nomeArquivo}`;
  const tipo = guiasUnicas.length === 1 ? 'individual' : 'lote';
  const guiasJson = JSON.stringify(guiasUnicas);

  // 2. Reserva oficial em lotesRecurso ANTES de storagePut, registro e flags (nunca engolida!)
  const criado = await dbMod.criarLoteRecurso({
    convenioId: convenioIdResolvido,
    estabelecimentoId: params.estabelecimentoId,
    userId: params.userId,
    recursosIds: [],
    conciliacaoIds: idsItensGlosados,
    descricao: `Lote XML Conciliação - ${convenioNome || "Convênio"} (${guiasData.length} guia(s))`,
    protocoloEnvio: params.numeroProtocolo || undefined,
  });
  const loteRecursoId = Number(criado?.loteId);
  const numeroLoteUnificado = String(criado?.numeroLote ?? "").trim();
  if (!Number.isSafeInteger(loteRecursoId) || loteRecursoId <= 0 || !numeroLoteUnificado) {
    throw new Error("Reserva oficial do lote de recurso não confirmada");
  }

  const pin: PinXmlRecurso = {
    estabelecimentoId: params.estabelecimentoId, convenioId: convenioIdResolvido, userId: params.userId!,
    loteId: loteRecursoId, numeroLote: numeroLoteUnificado, guias: guiasUnicas,
    itens: guiasData.flatMap(g => g.itens.map(i => ({ id: i.id, numeroGuia: g.numeroGuia,
      material: i.material, tabelaFonte: i.tabelaFonte }))),
    glosados: idsItensGlosados,
  };
  let uploadTentado = false;
  let xmlKeyConhecida = fileKey;
  let callbackConcluido = false;
  let commitConfirmado = false;
  let antesFinal: Awaited<ReturnType<typeof lerEstadoXml>> | undefined;
  // 3. Upload seguido de locks/revalidação. ACK não autoriza sucesso sem estado.
  try {
    uploadTentado = true;
    const stored = await storagePut(fileKey, xmlContent, 'application/xml');
    const xmlUrl = String(stored?.url ?? "").trim();
    const xmlKey = String(stored?.key ?? "").trim();
    if (xmlKey) xmlKeyConhecida = xmlKey;
    if (!xmlUrl || !xmlKey) {
      throw new Error("Armazenamento do XML não confirmado");
    }

    const payload = {
      estabelecimentoId: pin.estabelecimentoId, convenioId: pin.convenioId, convenioNome,
      guiasIncluidas: guiasJson, totalGuias: guiasData.length, totalItens,
      valorTotalGlosado: valorTotalGlosado.toFixed(4), xmlUrl, xmlKey, nomeArquivo, tipo, userId: pin.userId,
    };
    const audit = { loteRecursoId, numeroLote: numeroLoteUnificado, guias: guiasUnicas, nomeArquivo };
    let finalizadoEm: string | Date;
    const confirmarFinal = async (fonte: any, regId: number, lock: boolean) => {
      await confirmarRegistroXml(fonte, regId, payload, lock);
      confirmarReservaXml(await lerEstadoXml(fonte, pin, lock), pin, 'gerado', { url: xmlUrl, key: xmlKey, finalizadoEm });
      await confirmarAuditXml(fonte, pin, 'xml_recursos_gerados', regId, 'create', audit, lock);
    };
    const registroId = await (db as any).transaction(async (tx: any) => {
      antesFinal = await lerEstadoXml(tx, pin, true);
      confirmarReservaXml(antesFinal, pin, 'pendente');
      finalizadoEm = await capturarFinalizacaoXml(tx);
      const insertResult = await tx.execute(sql`
        INSERT INTO xml_recursos_gerados
        (estabelecimentoId, convenioId, convenioNome, guiasIncluidas, totalGuias, totalItens,
         valorTotalGlosado, xmlUrl, xmlKey, nomeArquivo, tipo, userId)
        VALUES
        (${pin.estabelecimentoId}, ${pin.convenioId}, ${convenioNome},
         ${guiasJson}, ${guiasData.length}, ${totalItens},
         ${valorTotalGlosado.toFixed(4)}, ${xmlUrl}, ${xmlKey},
         ${nomeArquivo}, ${tipo}, ${pin.userId})
      `);
      confirmarAfetados(insertResult, 1);
      const insertHdr = Array.isArray(insertResult) ? insertResult[0] : insertResult;
      const regId = Number((insertHdr as any)?.insertId);
      if (!Number.isSafeInteger(regId) || regId <= 0) {
        throw new Error("Registro de XML gerado não confirmado");
      }

      for (let i = 0; i < idsTodosItens.length; i += 100) {
        const batch = idsTodosItens.slice(i, i + 100);
        const batchSql = sql.join(batch.map((id) => sql`${id}`), sql`, `);
        const updItens = await tx.execute(sql`
          UPDATE conciliados_automatico
          SET xmlRecursoGerado = 1,
              xmlRecursoData = ${finalizadoEm}
          WHERE estabelecimentoId = ${pin.estabelecimentoId}
            AND convenioId = ${pin.convenioId}
            AND id IN (${batchSql})
            AND vinculadoAoId IS NULL AND COALESCE(glosaAceita, 0) = 0
            AND (xmlRecursoLoteId = ${pin.loteId} OR xmlRecursoLoteId IS NULL)
        `);
        confirmarAfetados(updItens, batch.length);
      }

      const updLote = await tx.execute(sql`
        UPDATE lotesRecurso
        SET xmlUrl = ${xmlUrl}, xmlKey = ${xmlKey}, xmlGeradoEm = ${finalizadoEm}, updatedAt = NOW()
        WHERE id = ${pin.loteId}
          AND estabelecimentoId = ${pin.estabelecimentoId}
          AND convenioId = ${pin.convenioId} AND userId = ${pin.userId} AND numeroLote = ${pin.numeroLote}
          AND status = 'pendente_envio'
          AND dataEnvio IS NULL AND xmlUrl IS NULL AND xmlKey IS NULL AND xmlGeradoEm IS NULL
      `);
      confirmarAfetados(updLote, 1);

      const audRes = await tx.execute(sql`
        INSERT INTO auditLog
        (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
        VALUES ('xml_recursos_gerados', ${regId}, 'create', ${pin.userId}, ${pin.estabelecimentoId}, NULL,
          ${JSON.stringify(audit)})
      `);
      confirmarAfetados(audRes, 1);
      await confirmarFinal(tx, regId, true);
      callbackConcluido = true;
      return regId;
    });
    commitConfirmado = true;
    // O adapter disponibiliza execute após o COMMIT. Não divulgar a URL se a
    // confirmação externa à callback estiver ausente/divergente/indisponível.
    await confirmarFinal(db, registroId, false);

    return {
      xmlUrl,
      xmlKey,
      nomeArquivo,
      totalGuias: guiasData.length,
      totalItens,
      totalItensGlosados,
      valorTotalFaturado,
      valorTotalGlosado,
      registroId,
      loteRecursoId,
      numeroLote: numeroLoteUnificado,
    };
  } catch {
    if (commitConfirmado) {
      throw erroControladoXml('XML_POS_COMMIT_NAO_CONFIRMADO', 'nao_executada', 'persistencia_a_conferir');
    }
    if (callbackConcluido) {
      // Callback confirmou estado mas o adapter falhou ao encerrar a TX:
      // COMMIT pode ter persistido. Jamais compensar/desvincular às cegas.
      throw erroControladoXml('XML_COMMIT_INCERTO', 'nao_executada', 'persistencia_a_conferir');
    }
    let compensacao = 'nao_confirmada';
    try {
      const auditComp = { operacao: 'liberacao_reserva_xml', numeroLote: pin.numeroLote,
        quantidadeItensLiberados: pin.glosados.length, status: 'rascunho' };
      const verificarLiberacao = async (fonte: any, lock: boolean) => {
        const liberado = await lerEstadoXml(fonte, pin, lock);
        confirmarReservaXml(liberado, pin, 'liberado');
        await confirmarAuditXml(fonte, pin, 'lotesRecurso', pin.loteId, 'update', auditComp, lock);
      };
      await (db as any).transaction(async (tx: any) => {
        const antes = await lerEstadoXml(tx, pin, true);
        confirmarReservaXml(antes, pin, 'pendente');
        // Também bloqueia compensação se rollback não confirmou a ausência de
        // registro/flags da finalização. Não remove referência de sucesso parcial.
        const [registros] = await tx.execute(sql`SELECT id FROM xml_recursos_gerados
          WHERE xmlKey = ${xmlKeyConhecida} FOR UPDATE`);
        if (linhasConfirmadas(registros).length) throw new Error('Registro XML existente; compensação bloqueada');
        if (antesFinal && antes.itens.some(row => {
          const original = antesFinal!.itens.find(i => Number(i.id) === Number(row.id));
          return !original || Number(row.xmlRecursoGerado ?? 0) !== Number(original.xmlRecursoGerado ?? 0) ||
            String(row.xmlRecursoData ?? '') !== String(original.xmlRecursoData ?? '');
        })) throw new Error('Flags XML divergentes; compensação bloqueada');
        const idsReserva = sql.join(pin.glosados.map(id => sql`${id}`), sql`, `);
        confirmarAfetados(await tx.execute(sql`UPDATE conciliados_automatico SET xmlRecursoLoteId = NULL
          WHERE estabelecimentoId = ${pin.estabelecimentoId} AND convenioId = ${pin.convenioId}
            AND id IN (${idsReserva}) AND xmlRecursoLoteId = ${pin.loteId}
            AND statusRecursoItem = 'iniciado' AND vinculadoAoId IS NULL AND COALESCE(glosaAceita, 0) = 0
        `), pin.glosados.length);
        // Não existe enum cancelado. Um rascunho vazio não declara envio,
        // cancelamento ou recuperação de storage; os totais não ficam fictícios.
        confirmarAfetados(await tx.execute(sql`UPDATE lotesRecurso
          SET status = 'rascunho', quantidadeItens = 0, valorTotalGlosado = 0, valorTotalRecursado = 0,
            xmlUrl = NULL, xmlKey = NULL, xmlGeradoEm = NULL, updatedAt = NOW()
          WHERE id = ${pin.loteId} AND estabelecimentoId = ${pin.estabelecimentoId}
            AND convenioId = ${pin.convenioId} AND userId = ${pin.userId} AND numeroLote = ${pin.numeroLote}
            AND status = 'pendente_envio' AND dataEnvio IS NULL
            AND xmlUrl IS NULL AND xmlKey IS NULL AND xmlGeradoEm IS NULL
        `), 1);
        confirmarAfetados(await tx.execute(sql`INSERT INTO auditLog
          (tabela, registroId, tipoAcao, usuarioId, estabelecimentoId, valoresAnteriores, valoresNovos)
          VALUES ('lotesRecurso', ${pin.loteId}, 'update', ${pin.userId}, ${pin.estabelecimentoId}, NULL,
            ${JSON.stringify(auditComp)})`), 1);
        await verificarLiberacao(tx, true);
        const depois = await lerEstadoXml(tx, pin, true);
        if (depois.itens.some(row => {
          const original = antes.itens.find(i => Number(i.id) === Number(row.id))!;
          return Number(row.xmlRecursoGerado ?? 0) !== Number(original.xmlRecursoGerado ?? 0) ||
            String(row.xmlRecursoData ?? '') !== String(original.xmlRecursoData ?? '');
        })) throw new Error('Flags alteradas na compensação XML');
      });
      await verificarLiberacao(db, false);
      compensacao = 'confirmada';
    } catch {
      // Nunca alegar liberação sem affectedRows, TX e readback confirmados.
    }
    throw erroControladoXml('XML_GERACAO_NAO_CONFIRMADA', compensacao,
      uploadTentado ? 'possivel_objeto_orfao' : 'nao_iniciado');
  }
}

export async function listarXmlsGerados(params: {
  estabelecimentoId: number;
  convenioId?: number;
  competencia?: string;
  limit?: number;
  offset?: number;
}): Promise<{ registros: any[]; total: number }> {
  if (!Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0) {
    throw new Error("Estabelecimento inválido");
  }
  const db = await getDb();
  if (!db) throw new Error("Database não disponível");

  const conds: SQL[] = [sql`estabelecimentoId = ${params.estabelecimentoId}`];
  if (params.convenioId) {
    conds.push(sql`convenioId = ${params.convenioId}`);
  }
  if (params.competencia) {
    conds.push(sql`competencia = ${params.competencia}`);
  }
  const whereSql = sql.join(conds, sql` AND `);
  const limit = Math.min(500, Math.max(1, Number(params.limit) || 50));
  const offset = Math.max(0, Number(params.offset) || 0);

  const [countResult] = await db.execute(sql`
    SELECT COUNT(*) as total FROM xml_recursos_gerados WHERE ${whereSql}
  `);
  const total = Number(linhasConfirmadas(countResult)[0]?.total || 0);

  const [result] = await db.execute(sql`
    SELECT * FROM xml_recursos_gerados
    WHERE ${whereSql}
    ORDER BY createdAt DESC
    LIMIT ${limit} OFFSET ${offset}
  `);

  return { registros: linhasConfirmadas(result), total };
}

export async function guiasGlosadasDisponiveis(params: {
  estabelecimentoId: number;
  convenioId?: number;
  competencia?: string;
  apenasNaoGeradas?: boolean;
  loteXml?: string;
  loteRetorno?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: any[]; total: number }> {
  if (!Number.isSafeInteger(params.estabelecimentoId) || params.estabelecimentoId <= 0) {
    throw new Error("Estabelecimento inválido");
  }
  const db = await getDb();
  if (!db) throw new Error("Database não disponível");

  const conds: SQL[] = [sql`ca.estabelecimentoId = ${params.estabelecimentoId}`];
  if (params.convenioId) {
    conds.push(sql`ca.convenioId = ${params.convenioId}`);
  }
  if (params.competencia && params.competencia !== 'todos') {
    conds.push(sql`ca.competencia = ${params.competencia}`);
  }
  if (params.loteXml) {
    conds.push(sql`ca.faturamentoUnificadoId IN (SELECT fu2.id FROM faturamento_unificado fu2 WHERE fu2.lotePrestador = ${params.loteXml} AND fu2.estabelecimentoId = ${params.estabelecimentoId})`);
  }
  if (params.loteRetorno) {
    conds.push(sql`ca.numeroGuia IN (SELECT DISTINCT d2.numero_guia FROM demonstrativo d2 WHERE d2.estabelecimentoId = ${params.estabelecimentoId} AND d2.lote_prestador = ${params.loteRetorno})`);
  }
  if (params.apenasNaoGeradas) {
    conds.push(sql`(ca.xmlRecursoGerado IS NULL OR ca.xmlRecursoGerado = 0)`);
  }

  const whereGlosadas = sql.join(conds, sql` AND `);
  const limit = Math.min(500, Math.max(1, Number(params.limit) || 50));
  const offset = Math.max(0, Number(params.offset) || 0);

  const havingGuiaElegivel = sql`
    HAVING COALESCE(SUM(ca.valorPago), 0) > 0
       AND SUM(CASE
         WHEN COALESCE(ca.valorGlosa, 0) > 0
           OR ca.statusConciliacao IN ('glosado', 'glosa_total', 'glosa_parcial')
         THEN 1 ELSE 0 END) > 0
  `;

  const [[countResult], [result]] = await Promise.all([
    db.execute(sql`
      SELECT COUNT(*) as total
      FROM (
        SELECT ca.numeroGuia, ca.convenioId, ca.competencia, ca.estabelecimentoId
        FROM conciliados_automatico ca
        WHERE ${whereGlosadas}
        GROUP BY ca.numeroGuia, ca.convenioId, ca.competencia, ca.estabelecimentoId
        ${havingGuiaElegivel}
      ) elegiveis
    `),
    db.execute(sql`
      SELECT
        ca.numeroGuia,
        ca.convenio,
        ca.convenioId,
        ca.competencia,
        MAX(ca.pacienteNome) as pacienteNome,
        COUNT(*) as totalItens,
        SUM(CASE
          WHEN COALESCE(ca.valorGlosa, 0) > 0
            OR ca.statusConciliacao IN ('glosado', 'glosa_total', 'glosa_parcial')
          THEN 1 ELSE 0 END) as totalItensGlosados,
        SUM(ca.valorFaturado) as valorFaturado,
        SUM(ca.valorPago) as valorPago,
        SUM(CASE
          WHEN COALESCE(ca.valorGlosa, 0) > 0
            OR ca.statusConciliacao IN ('glosado', 'glosa_total', 'glosa_parcial')
          THEN COALESCE(ca.valorGlosa, GREATEST(ca.valorFaturado - ca.valorPago, 0))
          ELSE 0 END) as valorGlosa,
        MAX(ca.xmlRecursoGerado) as xmlGerado,
        MAX(ca.xmlRecursoData) as xmlGeradoEm,
        MAX(ca.xmlRecursoLoteId) as xmlLoteId,
        MAX(fu.lotePrestador) as loteXml,
        MAX(fu.protocolo) as protocoloXml,
        (SELECT d.lote_prestador FROM demonstrativo d WHERE d.numero_guia = ca.numeroGuia AND d.estabelecimentoId = ca.estabelecimentoId LIMIT 1) as loteRetorno,
        (SELECT d.protocolo FROM demonstrativo d WHERE d.numero_guia = ca.numeroGuia AND d.estabelecimentoId = ca.estabelecimentoId LIMIT 1) as protocoloRetorno,
        MAX(ca.codigoPrestadorExecutante) as codigoPrestadorExecutante
      FROM conciliados_automatico ca
      LEFT JOIN faturamento_unificado fu ON ca.faturamentoUnificadoId = fu.id AND fu.estabelecimentoId = ca.estabelecimentoId
      WHERE ${whereGlosadas}
      GROUP BY ca.numeroGuia, ca.convenio, ca.convenioId, ca.competencia, ca.estabelecimentoId
      ${havingGuiaElegivel}
      ORDER BY ca.competencia DESC, ca.numeroGuia
      LIMIT ${limit} OFFSET ${offset}
    `),
  ]);

  const total = Number(linhasConfirmadas(countResult)[0]?.total || 0);
  return { items: linhasConfirmadas(result), total };
}

export async function downloadXmlRecurso(
  id: number,
  estabelecimentoId?: number,
): Promise<{ url: string; nomeArquivo: string; estabelecimentoId?: number }> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("Identificador de XML inválido");
  }
  const db = await getDb();
  if (!db) throw new Error("Database não disponível");

  const filtroEstab =
    estabelecimentoId !== undefined ? sql` AND estabelecimentoId = ${estabelecimentoId}` : sql``;
  const [result] = await db.execute(sql`
    SELECT xmlUrl, nomeArquivo, estabelecimentoId
    FROM xml_recursos_gerados
    WHERE id = ${id}${filtroEstab}
  `);

  const registro = linhasConfirmadas(result)[0];
  if (!registro) throw new Error("Registro de XML não encontrado");

  return {
    url: String(registro.xmlUrl || ''),
    nomeArquivo: String(registro.nomeArquivo || 'recurso.xml'),
    ...(registro.estabelecimentoId !== undefined
      ? { estabelecimentoId: Number(registro.estabelecimentoId) }
      : {}),
  };
}

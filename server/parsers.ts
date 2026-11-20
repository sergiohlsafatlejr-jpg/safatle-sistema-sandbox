import * as xml2js from "xml2js";
import * as XLSX from "xlsx";
import { registrosAnsEquivalentes } from "./convenioAnsCatalogo";
// pdf-parse will be dynamically imported due to ESM compatibility issues
import { traduzirMotivoGlosa } from "../shared/glossaryGlosas";

export interface ParsedProcedimento {
  codigo: string;
  descricao?: string;
  quantidade?: number;
  valorUnitario?: number;
  valorTotal?: number;
  dataExecucao?: Date;
  pacienteNome?: string;
  pacienteCarteirinha?: string;
  guiaNumero?: string;
  senha?: string; // Senha da autorização
  registroANS?: string; // Registro ANS da operadora
  numeroGuiaOperadora?: string; // Número da guia na operadora
  nomeMedico?: string;
  crmMedico?: string;
  codigoPrestadorExecutante?: string; // Código do prestador executante (CNPJ ou código na operadora)
  motivoGlosa?: string;
  valorGlosado?: number;
  codigoDespesa?: string; // Código de despesa ANS (1=gás, 2=medicamento, 3=material, 5=diária, 7=taxa)
  tipoDespesa?: 'gas' | 'medicamento' | 'material' | 'diaria' | 'taxa' | 'procedimento' | 'outros';
  dadosExtras?: Record<string, unknown>;
  // Chave composta para identificar faturamento único
  numeroLote?: string; // Número do lote do cabeçalho TISS
  sequencialTransacao?: string; // Sequencial da transação da guia
  codigoPrestadorOperadora?: string; // Código do prestador na operadora (CNPJ do hospital etc)
  codigoTabela?: string; // Código da tabela TISS (18=Mat Simpro, 19=Med Simpro, 20=Brasíndice, 22=TUSS)
  reducaoAcrescimo?: number; // Fator de redução ou acréscimo (ex: 1.00, 1.30 urgência, 0.70 segunda via)
  horaInicial?: string;
  horaFinal?: string;
  viaAcesso?: string;
  tecnicaUtilizada?: string;
  unidadeMedida?: string;
  caraterAtendimento?: string; // 1=Eletiva, 2=Urgência/Emergência
  dataInicioFaturamento?: string; // YYYY-MM-DD
  dataFinalFaturamento?: string; // YYYY-MM-DD (alta / fechamento do atendimento)
  dataRegistroTransacao?: string; // YYYY-MM-DD (data de emissão/envio no cabeçalho XML)
}

/** Cabeçalhos TISS independentes dos itens: guias vazias também participam do preflight. */
export interface ParsedGuia {
  guiaNumero?: string;
  numeroGuiaOperadora?: string;
  sequencialTransacao?: string;
  registroANS?: string;
  itensSemCodigo: number;
}

export interface ParseResult {
  success: boolean;
  procedimentos: ParsedProcedimento[];
  rawData?: unknown;
  /** Evidências ANS do documento, inclusive cabeçalho e guias; nunca perder conflitos pela precedência. */
  registrosANS?: string[];
  /** Uma entrada por guia TISS descoberta, sem deduplicar nem criar itens artificiais. */
  guias?: ParsedGuia[];
  error?: string;
}

/**
 * Get text value from XML node (handles both string and object with _ property)
 */
function getTextValue(node: unknown): string | undefined {
  if (node === null || node === undefined) return undefined;
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (typeof node === "object" && "_" in (node as Record<string, unknown>)) {
    return String((node as Record<string, unknown>)["_"]);
  }
  return undefined;
}

/**
 * Parse number from various formats
 */
function parseNumber(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const str = getTextValue(value);
  if (!str) return undefined;
  const num = parseFloat(str.replace(",", "."));
  return isNaN(num) ? undefined : num;
}

/**
 * Parse date from string
 * Supports Brazilian format DD/MM/YYYY and ISO format YYYY-MM-DD
 */
function dataLocalEstrita(year: number, month: number, day: number, hour = 12, minute = 0, second = 0): Date | undefined {
  const date = new Date(year, month, day, hour, minute, second);
  if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month ||
      date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second) {
    return undefined;
  }
  return date;
}

function parseDate(value: unknown): Date | undefined {
  const str = getTextValue(value)?.trim();
  if (!str) return undefined;
  
  // Try to detect Brazilian format DD/MM/YYYY
  const brMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (brMatch) {
    const day = parseInt(brMatch[1], 10);
    const month = parseInt(brMatch[2], 10) - 1; // Month is 0-indexed
    const year = parseInt(brMatch[3], 10);
    return dataLocalEstrita(year, month, day);
  }
  
  // Try to detect Brazilian format DD/MM/YYYY HH:MM:SS
  const brMatchTime = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (brMatchTime) {
    const day = parseInt(brMatchTime[1], 10);
    const month = parseInt(brMatchTime[2], 10) - 1;
    const year = parseInt(brMatchTime[3], 10);
    const hour = parseInt(brMatchTime[4], 10);
    const minute = parseInt(brMatchTime[5], 10);
    const second = brMatchTime[6] ? parseInt(brMatchTime[6], 10) : 0;
    return dataLocalEstrita(year, month, day, hour, minute, second);
  }
  
  // Fallback to standard Date parsing (ISO format, etc.)
  // Try to detect ISO date-only format YYYY-MM-DD (TISS st_data)
  // Fixar às 12:00:00 evita recuo de 1 dia em fuso UTC-3 (Brasil)
  const isoDateMatch = str.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const year = parseInt(isoDateMatch[1], 10);
    const month = parseInt(isoDateMatch[2], 10) - 1;
    const day = parseInt(isoDateMatch[3], 10);
    return dataLocalEstrita(year, month, day);
  }

  // O parse ISO com horário também normaliza dias inexistentes; validar o calendário antes de perder a forma original.
  const isoCalendar = str.match(/^(\d{4})-(\d{2})-(\d{2})T/);
  if (isoCalendar && !dataLocalEstrita(Number(isoCalendar[1]), Number(isoCalendar[2]) - 1, Number(isoCalendar[3]))) {
    return undefined;
  }
  // Fallback to standard Date parsing (ISO format, etc.)
  const date = new Date(str);
  return isNaN(date.getTime()) ? undefined : date;
}

/**
 * Parse XML file content (TISS format commonly used in Brazil)
 * Supports both sent files (prestadorParaOperadora) and return files (operadoraParaPrestador)
 */
export async function parseXML(content: Buffer | string): Promise<ParseResult> {
  try {
    // Configure parser to strip namespace prefixes
    const parser = new xml2js.Parser({ 
      explicitArray: false, 
      ignoreAttrs: false,
      tagNameProcessors: [xml2js.processors.stripPrefix],
      attrNameProcessors: [xml2js.processors.stripPrefix]
    });
    
    const xmlString = typeof content === "string" ? content : content.toString("utf-8");
    const result = await parser.parseStringPromise(xmlString);
    
    const procedimentos: ParsedProcedimento[] = [];
    const guias: ParsedGuia[] = [];
    
    // Extrair número do lote e dados do prestador do cabeçalho TISS
    let numeroLote = extractNumeroLote(result);
    let codigoPrestadorOperadora = extractCodigoPrestadorOperadoraHeader(result);
    // Garantir que não seja string 'null' ou vazio
    if (numeroLote === 'null' || numeroLote === 'undefined' || (numeroLote && numeroLote.trim() === '')) {
      numeroLote = undefined;
    }
    // Identificadores do XML não são enviados aos logs.
    
    // Check if this is a GEAP Portal format (GuiaPortalXml)
    const guiasGEAP = findGuiasGEAP(result);
    if (guiasGEAP.length > 0) {
      console.log('[Parser] Detected GEAP Portal format, found', guiasGEAP.length, 'guias');
      for (const guiaPortal of guiasGEAP) {
        const procsGEAP = extractProcedimentosFromGEAP(guiaPortal);
        // Adicionar numeroLote aos procedimentos
        for (const proc of procsGEAP) {
          procedimentos.push({
            ...proc,
            numeroLote,
          });
        }
      }
    } else {
      // Check if this is Petrobras format (operadoraParaPrestador with guiasDoLote)
      const mensagemRecord = result as Record<string, unknown>;
      const mensagemTISS = mensagemRecord['mensagemTISS'] as Record<string, unknown> | undefined;
      const operadoraParaPrestador = mensagemTISS ? mensagemTISS['operadoraParaPrestador'] : mensagemRecord['operadoraParaPrestador'];
      
      if (operadoraParaPrestador && typeof operadoraParaPrestador === 'object') {
        console.log('[Parser] Detected Petrobras format (operadoraParaPrestador with guiasDoLote)');
        // Create a wrapper object for extractProcedimentosFromPetrobras
        const petrobrasWrapper = mensagemTISS ? mensagemTISS : result;
        const procsPetrobras = extractProcedimentosFromPetrobras(petrobrasWrapper);
        console.log(`[Parser] Extracted ${procsPetrobras.length} guias from Petrobras XML`);
        for (const proc of procsPetrobras) {
          procedimentos.push({
            ...proc,
            numeroLote: proc.numeroLote || numeroLote,
          });
        }
      } else {
        const demonstrativos = findDemonstrativosRetorno(result);
        if (demonstrativos.length > 0) {
          // Process demonstrativo de retorno
          for (const demonstrativo of demonstrativos) {
            const procsRetorno = extractProcedimentosFromDemonstrativo(demonstrativo);
            // Adicionar numeroLote aos procedimentos
            for (const proc of procsRetorno) {
              procedimentos.push({
                ...proc,
                numeroLote,
              });
            }
          }
        } else {
          // Process regular guias (prestadorParaOperadora) com guiasTISS
          const guiasComSequencial = findGuiasComSequencial(result);
          const dataRegistroTransacao = extractCabecalhoTransacaoData(result);
          const registroAnsHeader = extractRegistroAnsHeader(result);
        
          for (const { guia, sequencialTransacao } of guiasComSequencial) {
            const guiaNumero = extractGuiaNumero(guia);
            const pacienteCarteirinha = extractPacienteCarteirinha(guia);
            const pacienteNome = extractPacienteNome(guia);
            const codigoPrestadorExecutante = extractCodigoPrestadorExecutante(guia);
            const {
              registroANS,
              senha,
              numeroGuiaOperadora,
              caraterAtendimento,
              dataInicioFaturamento,
              dataFinalFaturamento,
              codigoTabelaConsulta,
            } = extractDadosGuia(guia);
            const metadadosGuia: ParsedGuia = {
              guiaNumero,
              numeroGuiaOperadora,
              sequencialTransacao,
              registroANS: registroANS || registroAnsHeader,
              itensSemCodigo: 0,
            };
            guias.push(metadadosGuia);
            
            // Guia, sequencial, senha e identificação da operadora permanecem somente nos dados autorizados.
            
            // Extract procedimentos executados
            const procedimentosExecutados = extractProcedimentosExecutados(guia, metadadosGuia);
            for (const proc of procedimentosExecutados) {
              procedimentos.push({
                ...proc,
                guiaNumero: proc.guiaNumero || guiaNumero,
                pacienteCarteirinha: proc.pacienteCarteirinha || pacienteCarteirinha,
                pacienteNome: proc.pacienteNome || pacienteNome,
                codigoPrestadorExecutante: proc.codigoPrestadorExecutante || codigoPrestadorExecutante,
                registroANS: proc.registroANS || registroANS || registroAnsHeader,
                senha: proc.senha || senha,
                numeroGuiaOperadora,
                numeroLote,
                sequencialTransacao,
                codigoPrestadorOperadora,
                codigoTabela: proc.codigoTabela || codigoTabelaConsulta,
                caraterAtendimento: proc.caraterAtendimento || caraterAtendimento,
                dataInicioFaturamento: proc.dataInicioFaturamento || dataInicioFaturamento,
                dataFinalFaturamento: proc.dataFinalFaturamento || dataFinalFaturamento,
                dataRegistroTransacao: proc.dataRegistroTransacao || dataRegistroTransacao,
              });
            }
            
            // Extract outras despesas (servicosExecutados)
            const outrasDespesas = extractOutrasDespesas(guia, metadadosGuia);
            for (const proc of outrasDespesas) {
              procedimentos.push({
                ...proc,
                guiaNumero: proc.guiaNumero || guiaNumero,
                pacienteCarteirinha: proc.pacienteCarteirinha || pacienteCarteirinha,
                pacienteNome: proc.pacienteNome || pacienteNome,
                codigoPrestadorExecutante: proc.codigoPrestadorExecutante || codigoPrestadorExecutante,
                registroANS: proc.registroANS || registroANS || registroAnsHeader,
                senha: proc.senha || senha,
                numeroGuiaOperadora,
                numeroLote,
                sequencialTransacao,
                codigoPrestadorOperadora,
                caraterAtendimento: proc.caraterAtendimento || caraterAtendimento,
                dataInicioFaturamento: proc.dataInicioFaturamento || dataInicioFaturamento,
                dataFinalFaturamento: proc.dataFinalFaturamento || dataFinalFaturamento,
                dataRegistroTransacao: proc.dataRegistroTransacao || dataRegistroTransacao,
              });
            }
          }
        }
      }
    }
    
    const registrosANS = extractRegistrosAnsXml(result);
    const conflitoAns = registrosANS.some(ans => !registrosAnsEquivalentes(ans, registrosANS[0]));
    return {
      success: !conflitoAns,
      procedimentos,
      rawData: result,
      registrosANS,
      guias,
      ...(conflitoAns ? { error: "O XML contém registros ANS conflitantes no cabeçalho ou nas guias." } : {}),
    };
  } catch (error) {
    return {
      success: false,
      procedimentos: [],
      error: error instanceof Error ? error.message : "Erro ao processar XML",
    };
  }
}

/**
 * Find demonstrativos de retorno in the XML structure
 * Path: mensagemTISS -> operadoraParaPrestador -> demonstrativosRetorno -> demonstrativoAnaliseConta
 */
function findDemonstrativosRetorno(obj: unknown): unknown[] {
  const demonstrativos: unknown[] = [];
  
  function search(node: unknown, depth: number = 0): void {
    if (!node || typeof node !== "object" || depth > 10) return;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      const lowerKey = key.toLowerCase();
      
      // Skip attributes and simple values
      if (key === '$' || typeof value !== 'object' || value === null) continue;
      
      // Check for demonstrativoAnaliseConta
      if (lowerKey === 'demonstrativoanaliseconta') {
        if (Array.isArray(value)) {
          demonstrativos.push(...value);
        } else {
          demonstrativos.push(value);
        }
      } else {
        // Continue searching in nested objects
        search(value, depth + 1);
      }
    }
  }
  
  search(obj);
  return demonstrativos;
}

/**
 * Extract procedimentos from demonstrativo de retorno
 * Structure: dadosConta -> dadosProtocolo -> relacaoGuias -> detalhesGuia
 * Namespace TISS: http://www.ans.gov.br/padroes/tiss/schemas
 */
function extractProcedimentosFromDemonstrativo(demonstrativo: unknown): ParsedProcedimento[] {
  if (!demonstrativo || typeof demonstrativo !== "object") return [];
  
  const procedimentos: ParsedProcedimento[] = [];
  const record = demonstrativo as Record<string, unknown>;
  
  // Get dadosConta
  const dadosConta = record["dadosConta"] as Record<string, unknown> | undefined;
  if (!dadosConta) return [];
  
  // Get dadosProtocolo (can be array or single)
  let protocolos = dadosConta["dadosProtocolo"];
  if (!protocolos) return [];
  if (!Array.isArray(protocolos)) protocolos = [protocolos];
  
  for (const protocolo of protocolos as unknown[]) {
    if (!protocolo || typeof protocolo !== "object") continue;
    const protocoloRecord = protocolo as Record<string, unknown>;
    
    // Get relacaoGuias (can be array or single)
    let guias = protocoloRecord["relacaoGuias"];
    if (!guias) continue;
    if (!Array.isArray(guias)) guias = [guias];
    
    for (const guia of guias as unknown[]) {
      if (!guia || typeof guia !== "object") continue;
      const guiaRecord = guia as Record<string, unknown>;
      
      const guiaNumero = getTextValue(guiaRecord["numeroGuiaPrestador"]) || 
                         getTextValue(guiaRecord["numeroGuiaOperadora"]);
      const pacienteCarteirinha = getTextValue(guiaRecord["numeroCarteira"]);
      const pacienteNome = getTextValue(guiaRecord["nomeBeneficiario"]);
      const senha = getTextValue(guiaRecord["senha"]);
      const atendimento = getTextValue(guiaRecord["numeroAtendimento"]);
      
      // Get motivos de glosa da guia
      let motivosGlosaGuia: string[] = [];
      let motivoGlosaGuiaItems = guiaRecord["motivoGlosaGuia"];
      if (motivoGlosaGuiaItems) {
        if (!Array.isArray(motivoGlosaGuiaItems)) motivoGlosaGuiaItems = [motivoGlosaGuiaItems];
        for (const motivo of motivoGlosaGuiaItems as unknown[]) {
          if (motivo && typeof motivo === "object") {
            const motivoRecord = motivo as Record<string, unknown>;
            const descricao = getTextValue(motivoRecord["descricaoGlosa"]);
            const codigo = getTextValue(motivoRecord["codigoGlosa"]);
            if (codigo) {
              // Traduzir código de glosa para descrição legível
              motivosGlosaGuia.push(traduzirMotivoGlosa(codigo));
            } else if (descricao) {
              motivosGlosaGuia.push(descricao);
            }
          }
        }
      }
      
      // Get detalhesGuia (can be array or single)
      let detalhes = guiaRecord["detalhesGuia"];
      if (!detalhes) continue;
      if (!Array.isArray(detalhes)) detalhes = [detalhes];
      
      for (const detalhe of detalhes as unknown[]) {
        if (!detalhe || typeof detalhe !== "object") continue;
        const detalheRecord = detalhe as Record<string, unknown>;
        
        // Get procedimento info
        const procedimentoNode = detalheRecord["procedimento"] as Record<string, unknown> | undefined;
        const codigo = procedimentoNode ? 
          getTextValue(procedimentoNode["codigoProcedimento"]) : 
          getTextValue(detalheRecord["codigoProcedimento"]);
        const descricao = procedimentoNode ? 
          getTextValue(procedimentoNode["descricaoProcedimento"]) : 
          getTextValue(detalheRecord["descricaoProcedimento"]);
        
        if (!codigo) continue;
        
        const dataRealizacao = parseDate(detalheRecord["dataRealizacao"]);
        const valorInformado = parseNumber(detalheRecord["valorInformado"]);
        const valorProcessado = parseNumber(detalheRecord["valorProcessado"]);
        const valorLiberado = parseNumber(detalheRecord["valorLiberado"]);
        const quantidade = parseNumber(detalheRecord["qtdExecutada"]) || 1;
        
        // Get glosa info from relacaoGlosa
        let valorGlosado = 0;
        let motivoGlosa = "";
        const relacaoGlosa = detalheRecord["relacaoGlosa"] as Record<string, unknown> | undefined;
        if (relacaoGlosa) {
          valorGlosado = parseNumber(relacaoGlosa["valorGlosa"]) || 0;
          const tipoGlosa = getTextValue(relacaoGlosa["tipoGlosa"]);
          if (tipoGlosa) {
            // Traduzir código de glosa para descrição legível
            motivoGlosa = traduzirMotivoGlosa(tipoGlosa);
          }
        }
        
        // If no specific glosa but there are guia-level glosas, use those
        if (!motivoGlosa && motivosGlosaGuia.length > 0) {
          motivoGlosa = motivosGlosaGuia.join("; ");
        }
        
        // CORREÇÃO: Só calcular glosa pela diferença se houver motivo de glosa explícito
        // (motivoGlosaGuia ou relacaoGlosa). Diferença entre valorInformado e valorLiberado
        // sem motivo de glosa pode ser apenas ajuste de processamento do convênio.
        if (valorGlosado === 0 && valorInformado && valorLiberado !== undefined) {
          const diff = Math.max(0, valorInformado - valorLiberado);
          // Só considerar glosa se houver motivo explícito E valorLiberado for 0
          if (diff > 0 && (motivoGlosa || (valorLiberado === 0 && motivosGlosaGuia.length > 0))) {
            valorGlosado = diff;
          }
        }
        
        // Extrair código de glosa do relacaoGlosa
        let codigoGlosa = '';
        let descricaoGlosa = '';
        if (relacaoGlosa) {
          codigoGlosa = getTextValue(relacaoGlosa["codigoGlosa"]) || getTextValue(relacaoGlosa["tipoGlosa"]) || '';
          descricaoGlosa = getTextValue(relacaoGlosa["descricaoGlosa"]) || '';
        }
        
        procedimentos.push({
          codigo,
          descricao,
          quantidade,
          valorUnitario: valorInformado ? valorInformado / quantidade : undefined,
          valorTotal: valorLiberado !== undefined ? valorLiberado : valorInformado,
          dataExecucao: dataRealizacao,
          guiaNumero,
          senha,
          pacienteNome,
          pacienteCarteirinha,
          motivoGlosa: motivoGlosa || undefined,
          valorGlosado: valorGlosado > 0 ? valorGlosado : undefined,
          dadosExtras: {
            valorInformado,
            valorProcessado,
            valorLiberado,
            valorGlosado: valorGlosado > 0 ? valorGlosado : undefined,
            motivoGlosa: motivoGlosa || undefined,
            codigoGlosa: codigoGlosa || undefined,
            descricaoGlosa: descricaoGlosa || undefined,
            atendimento: atendimento || undefined,
          },
        });
      }
    }
  }
  
  return procedimentos;
}

/**
 * Extract procedimentos from Petrobras XML (operadoraParaPrestador with guiasDoLote)
 * Structure: operadoraParaPrestador -> demonstrativosRetorno -> demonstrativoPagamento -> pagamentos -> pagamentosPorData -> dadosResumo -> relacaoProtocolos -> guiasDoLote
 */
function extractProcedimentosFromPetrobras(obj: unknown): ParsedProcedimento[] {
  const procedimentos: ParsedProcedimento[] = [];
  
  if (!obj || typeof obj !== "object") return procedimentos;
  const record = obj as Record<string, unknown>;
  
  // Navigate to operadoraParaPrestador
  const operadoraParaPrestador = record["operadoraParaPrestador"] as Record<string, unknown> | undefined;
  if (!operadoraParaPrestador) return procedimentos;
  
  // Get demonstrativosRetorno
  const demonstrativosRetorno = operadoraParaPrestador["demonstrativosRetorno"] as Record<string, unknown> | undefined;
  if (!demonstrativosRetorno) return procedimentos;
  
  // Get demonstrativoPagamento (can be array or single)
  let demonstrativos = demonstrativosRetorno["demonstrativoPagamento"];
  if (!demonstrativos) return procedimentos;
  if (!Array.isArray(demonstrativos)) demonstrativos = [demonstrativos];
  
  for (const demonstrativo of demonstrativos as unknown[]) {
    if (!demonstrativo || typeof demonstrativo !== "object") continue;
    const demoRecord = demonstrativo as Record<string, unknown>;
    
    // Get header info
    const cabecalho = demoRecord["cabecalhoDemonstrativo"] as Record<string, unknown> | undefined;
    const nomeOperadora = cabecalho ? getTextValue(cabecalho["nomeOperadora"]) : undefined;
    const numeroCNPJ = cabecalho ? getTextValue(cabecalho["numeroCNPJ"]) : undefined;
    const dataEmissao = cabecalho ? parseDate(cabecalho["dataEmissao"]) : undefined;
    
    // Get prestador info
    const dadosContratado = demoRecord["dadosContratado"] as Record<string, unknown> | undefined;
    const dadosPrestador = dadosContratado ? dadosContratado["dadosPrestador"] as Record<string, unknown> | undefined : undefined;
    const codigoPrestador = dadosPrestador ? getTextValue(dadosPrestador["codigoPrestadorNaOperadora"]) : undefined;
    const cnes = dadosContratado ? getTextValue(dadosContratado["CNES"]) : undefined;
    
    // Get pagamentos
    const pagamentos = demoRecord["pagamentos"] as Record<string, unknown> | undefined;
    if (!pagamentos) continue;
    
    // Get pagamentosPorData (can be array or single)
    let pagamentosPorData = pagamentos["pagamentosPorData"];
    if (!pagamentosPorData) continue;
    if (!Array.isArray(pagamentosPorData)) pagamentosPorData = [pagamentosPorData];
    
    for (const pagamento of pagamentosPorData as unknown[]) {
      if (!pagamento || typeof pagamento !== "object") continue;
      const pagtoRecord = pagamento as Record<string, unknown>;
      
      // Get data de pagamento
      const dadosPagamento = pagtoRecord["dadosPagamento"] as Record<string, unknown> | undefined;
      const dataPagamento = dadosPagamento ? parseDate(dadosPagamento["dataPagamento"]) : undefined;
      
      // Get dadosResumo
      const dadosResumo = pagtoRecord["dadosResumo"] as Record<string, unknown> | undefined;
      if (!dadosResumo) continue;
      
      // Get relacaoProtocolos (can be array or single)
      let protocolos = dadosResumo["relacaoProtocolos"];
      if (!protocolos) continue;
      if (!Array.isArray(protocolos)) protocolos = [protocolos];
      
      for (const protocolo of protocolos as unknown[]) {
        if (!protocolo || typeof protocolo !== "object") continue;
        const protoRecord = protocolo as Record<string, unknown>;
        
        // Protocolo info não é usado - apenas guiasDoLote
        
        // Get guiasDoLote (can be array or single)
        let guias = protoRecord["guiasDoLote"];
        if (!guias) continue;
        if (!Array.isArray(guias)) guias = [guias];
        
        for (const guia of guias as unknown[]) {
          if (!guia || typeof guia !== "object") continue;
          const guiaRecord = guia as Record<string, unknown>;
          
          // Get guia info
          const numeroGuiaPrestador = getTextValue(guiaRecord["numeroGuiaPrestador"]);
          const numeroGuiaOperadora = getTextValue(guiaRecord["numeroGuiaOperadora"]);
          const tipoPagamento = getTextValue(guiaRecord["tipoPagamento"]);
          const valorProcessadoGuia = parseNumber(guiaRecord["valorProcessadoGuia"]);
          const valorLiberadoGuia = parseNumber(guiaRecord["valorLiberadoGuia"]);
          const valorGlosaGuia = parseNumber(guiaRecord["valorGlosaGuia"]);
          
          // Determine situacao_item
          let situacaoItem = "NAO_PAGO";
          if ((valorGlosaGuia || 0) > 0) {
            situacaoItem = "GLOSADO";
          } else if ((valorLiberadoGuia || 0) > 0) {
            situacaoItem = "PAGO";
          }
          
          // Create procedimento entry for this guia
          // Use apenas campos de guiasDoLote
          procedimentos.push({
            codigo: numeroGuiaOperadora || numeroGuiaPrestador || "UNKNOWN",
            descricao: `Guia ${numeroGuiaOperadora || numeroGuiaPrestador}`,
            quantidade: 1,
            valorUnitario: valorLiberadoGuia,
            valorTotal: valorLiberadoGuia,
            dataExecucao: dataPagamento,
            guiaNumero: numeroGuiaOperadora,
            numeroGuiaOperadora: numeroGuiaOperadora,
            codigoPrestadorExecutante: undefined,
            registroANS: undefined,
            motivoGlosa: (valorGlosaGuia || 0) > 0 ? "Glosa" : undefined,
            valorGlosado: valorGlosaGuia,
            numeroLote: undefined,
            dadosExtras: {
              tipoPagamento,
              valorProcessadoGuia,
              situacaoItem,
            }
          });
        }
      }
    }
  }
  
  return procedimentos;
}

/**
 * Find all guias in the XML structure
 * Navigates through: mensagemTISS -> prestadorParaOperadora -> loteGuias -> guiasTISS -> guiaSP-SADT/guiaConsulta/etc
 */
function findGuias(obj: unknown): unknown[] {
  const guias: unknown[] = [];
  
  function search(node: unknown, depth: number = 0): void {
    if (!node || typeof node !== "object" || depth > 10) return;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      const lowerKey = key.toLowerCase();
      
      // Skip attributes and simple values
      if (key === '$' || typeof value !== 'object' || value === null) continue;
      
      // Check if this is a guia node (guiaSP-SADT, guiaConsulta, etc.)
      // Must start with "guia" but not be "guias" or "guiasTISS"
      if (lowerKey.startsWith('guia') && lowerKey !== 'guiastiss' && !lowerKey.includes('numero')) {
        if (Array.isArray(value)) {
          guias.push(...value);
        } else {
          guias.push(value);
        }
      } else {
        // Continue searching in nested objects
        search(value, depth + 1);
      }
    }
  }
  
  search(obj);
  return guias;
}

/**
 * Extract número do lote from TISS header
 * Path: mensagemTISS -> cabecalho -> numeroLote
 */
function extractNumeroLote(obj: unknown): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  
  function search(node: unknown, depth: number = 0): string | undefined {
    if (!node || typeof node !== "object" || depth > 10) return undefined;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      const lowerKey = key.toLowerCase();
      
      // Skip attributes
      if (key === '$') continue;
      
      // Check for numeroLote in cabecalho
      if (lowerKey === 'numerolote') {
        const lote = getTextValue(value);
        if (lote) return lote;
      }
      
      // Continue searching in nested objects
      if (typeof value === 'object' && value !== null) {
        const found = search(value, depth + 1);
        if (found) return found;
      }
    }
    
    return undefined;
  }
  
  return search(obj);
}

/**
 * Extract código na operadora from TISS header (origem)
 * Path: mensagemTISS -> cabecalho -> origem -> identificacaoPrestador -> codigoNaOperadora
 */
function extractCodigoPrestadorOperadoraHeader(obj: unknown): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  
  function search(node: unknown, depth: number = 0): string | undefined {
    if (!node || typeof node !== "object" || depth > 10) return undefined;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      const lowerKey = key.toLowerCase();
      
      // Skip attributes
      if (key === '$') continue;
      
      // Check for codigoNaOperadora inside origem
      if (lowerKey === 'origem' || lowerKey === 'identificacaoprestador') {
        // sometimes it's nested
        if (typeof value === 'object' && value !== null) {
          const innerRecord = value as Record<string, unknown>;
          for (const [innerKey, innerValue] of Object.entries(innerRecord)) {
             if (innerKey.toLowerCase() === 'codigonaoperadora') {
                const code = getTextValue(innerValue);
                if (code) return code;
             }
             if (typeof innerValue === 'object' && innerValue !== null) {
                const deepSearch = search({ [innerKey]: innerValue }, depth + 1);
                if (deepSearch) return deepSearch;
             }
          }
        }
      }
      
      if (lowerKey === 'codigonaoperadora') {
        const code = getTextValue(value);
        if (code) return code;
      }
      
      // Continue searching in nested objects
      if (typeof value === 'object' && value !== null) {
        const found = search(value, depth + 1);
        if (found) return found;
      }
    }
    
    return undefined;
  }
  
  return search(obj);
}

/**
 * Find all guias with their sequencialTransacao
 * Structure: mensagemTISS -> prestadorParaOperadora -> loteGuias -> guiasTISS
 * Each guiasTISS contains sequencialTransacao and the actual guia (guiaSP-SADT, etc.)
 */
function findGuiasComSequencial(obj: unknown): Array<{ guia: unknown; sequencialTransacao?: string }> {
  const result: Array<{ guia: unknown; sequencialTransacao?: string }> = [];
  
  function searchGuiasTISS(node: unknown, depth: number = 0): void {
    if (!node || typeof node !== "object" || depth > 15) return;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      const lowerKey = key.toLowerCase();
      
      // Skip attributes and simple values
      if (key === '$' || typeof value !== 'object' || value === null) continue;
      
      // Check if this is guiasTISS container
      if (lowerKey === 'guiastiss') {
        const guiasTISSItems = Array.isArray(value) ? value : [value];
        
        for (const guiasTISSItem of guiasTISSItems) {
          if (!guiasTISSItem || typeof guiasTISSItem !== 'object') continue;
          
          const guiasTISSRecord = guiasTISSItem as Record<string, unknown>;
          
          // Extract sequencialTransacao from this guiasTISS
          // Tenta buscar com e sem namespace ANS
          let sequencialTransacao = getTextValue(guiasTISSRecord['sequencialTransacao'])
            || getTextValue(guiasTISSRecord['ans:sequencialTransacao'])
            || getTextValue(guiasTISSRecord['ns2:sequencialTransacao']);
          
          // Se não encontrou diretamente, buscar em todas as chaves que contenham 'sequencial'
          if (!sequencialTransacao) {
            for (const [key, value] of Object.entries(guiasTISSRecord)) {
              if (key.toLowerCase().includes('sequencialtransacao')) {
                sequencialTransacao = getTextValue(value);
                if (sequencialTransacao) break;
              }
            }
          }
          
          // Garantir que não seja string 'null' ou vazio
          if (sequencialTransacao === 'null' || sequencialTransacao === 'undefined' || (sequencialTransacao && sequencialTransacao.trim() === '')) {
            sequencialTransacao = undefined;
          }
          
          // Sequencial é metadado do arquivo, não mensagem de log.
          
          // Find the actual guia inside guiasTISS (guiaSP-SADT, guiaConsulta, guiaResumoInternacao, etc.)
          for (const [guiaKey, guiaValue] of Object.entries(guiasTISSRecord)) {
            const guiaKeyLower = guiaKey.toLowerCase();
            
            // Check if this is a guia node
            if (guiaKeyLower.startsWith('guia') && 
                guiaKeyLower !== 'guiastiss' && 
                !guiaKeyLower.includes('numero') &&
                typeof guiaValue === 'object' && 
                guiaValue !== null) {
              
              const guiaItems = Array.isArray(guiaValue) ? guiaValue : [guiaValue];
              for (const guiaItem of guiaItems) {
                result.push({
                  guia: guiaItem,
                  sequencialTransacao,
                });
              }
            }
          }
        }
      } else {
        // Continue searching in nested objects
        searchGuiasTISS(value, depth + 1);
      }
    }
  }
  
  searchGuiasTISS(obj);
  
  // Se não encontrou guias com sequencial, usar o método antigo (findGuias)
  if (result.length === 0) {
    const guias = findGuias(obj);
    for (const guia of guias) {
      result.push({ guia, sequencialTransacao: undefined });
    }
  }
  
  return result;
}

/**
 * Extract guia number from guia object
 */
function extractGuiaNumero(guia: unknown): string | undefined {
  if (!guia || typeof guia !== "object") return undefined;
  
  const record = guia as Record<string, unknown>;
  
  // Try cabecalhoGuia first
  const cabecalho = (record["cabecalhoGuia"] || record["cabecalhoConsulta"]) as Record<string, unknown> | undefined;
  if (cabecalho) {
    const numero = getTextValue(cabecalho["numeroGuiaPrestador"]) || 
                   getTextValue(cabecalho["guiaPrincipal"]);
    if (numero) return numero;
  }
  
  // Try dadosAutorizacao
  const autorizacao = record["dadosAutorizacao"] as Record<string, unknown> | undefined;
  if (autorizacao) {
    const numero = getTextValue(autorizacao["numeroGuiaOperadora"]);
    if (numero) return numero;
  }
  
  return undefined;
}

/**
 * Extract registroANS, senha and numeroGuiaOperadora from guia object
 */
function extractDadosGuia(guia: unknown): {
  registroANS?: string;
  senha?: string;
  numeroGuiaOperadora?: string;
  caraterAtendimento?: string;
  dataInicioFaturamento?: string;
  dataFinalFaturamento?: string;
  codigoTabelaConsulta?: string;
} {
  if (!guia || typeof guia !== "object") return {};
  
  const record = guia as Record<string, unknown>;
  let registroANS: string | undefined;
  let senha: string | undefined;
  let numeroGuiaOperadora: string | undefined;
  
  // Extract registroANS from cabecalhoGuia or cabecalhoConsulta
  const cabecalho = (record["cabecalhoGuia"] || record["cabecalhoConsulta"]) as Record<string, unknown> | undefined;
  if (cabecalho) {
    registroANS = getTextValue(cabecalho["registroANS"]);
  }
  
  // Extract senha and numeroGuiaOperadora from dadosAutorizacao
  const autorizacao = record["dadosAutorizacao"] as Record<string, unknown> | undefined;
  if (autorizacao) {
    senha = getTextValue(autorizacao["senha"]);
    numeroGuiaOperadora = getTextValue(autorizacao["numeroGuiaOperadora"]);
  }

  const metadados = extrairMetadadosGuiaTiss(guia);
  
  return {
    registroANS,
    senha,
    numeroGuiaOperadora,
    ...metadados,
  };
}

function stripXmlNamespace(chave: string): string {
  const idx = chave.indexOf(":");
  return (idx >= 0 ? chave.slice(idx + 1) : chave).toLowerCase();
}

function findKeyCaseInsensitive(
  obj: Record<string, unknown>,
  targetLower: string,
): unknown {
  for (const [k, v] of Object.entries(obj)) {
    if (k === "$") continue;
    if (stripXmlNamespace(k) === targetLower) return v;
  }
  return undefined;
}

/** Preserva todos os registros explícitos antes de qualquer fallback por guia/cabeçalho. */
function extractRegistrosAnsXml(obj: unknown): string[] {
  const registros: string[] = [];
  function visitar(node: unknown): void {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visitar); return; }
    for (const [chave, valor] of Object.entries(node as Record<string, unknown>)) {
      if (chave === "$") continue;
      if (stripXmlNamespace(chave) === "registroans") {
        for (const item of Array.isArray(valor) ? valor : [valor]) {
          const ans = getTextValue(item)?.trim();
          if (ans && !registros.includes(ans)) registros.push(ans);
        }
      } else visitar(valor);
    }
  }
  visitar(obj);
  return registros;
}

function extractRegistroAnsHeader(obj: unknown): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const record = obj as Record<string, unknown>;
  const mensagem = (findKeyCaseInsensitive(record, "mensagemtiss") as Record<string, unknown> | undefined) || record;
  const cabecalho = findKeyCaseInsensitive(mensagem, "cabecalho") as Record<string, unknown> | undefined;
  if (!cabecalho || typeof cabecalho !== "object") return undefined;

  const destino = findKeyCaseInsensitive(cabecalho, "destino") as Record<string, unknown> | undefined;
  if (destino && typeof destino === "object") {
    const ans = getTextValue(findKeyCaseInsensitive(destino, "registroans"));
    if (ans) return ans;
  }
  return getTextValue(findKeyCaseInsensitive(cabecalho, "registroans"));
}

/**
 * Extract paciente carteirinha from guia object
 */
function extractPacienteCarteirinha(guia: unknown): string | undefined {
  if (!guia || typeof guia !== "object") return undefined;
  
  const record = guia as Record<string, unknown>;
  const beneficiario = record["dadosBeneficiario"] as Record<string, unknown> | undefined;
  
  if (beneficiario) {
    return getTextValue(beneficiario["numeroCarteira"]);
  }
  
  return undefined;
}

/**
 * Extract paciente nome from guia object
 */
function extractPacienteNome(guia: unknown): string | undefined {
  if (!guia || typeof guia !== "object") return undefined;

  const record = guia as Record<string, unknown>;
  const beneficiario = record["dadosBeneficiario"] as Record<string, unknown> | undefined;

  if (beneficiario) {
    return (
      getTextValue(beneficiario["nomeBeneficiario"]) ||
      getTextValue(beneficiario["nomePaciente"]) ||
      getTextValue(beneficiario["nome"])
    );
  }

  return undefined;
}

/**
 * Extract código do prestador executante from guia
 * Path: dadosExecutante -> contratadoExecutante -> codigoPrestadorNaOperadora
 */
function extractCodigoPrestadorExecutante(guia: unknown): string | undefined {
  if (!guia || typeof guia !== "object") return undefined;
  
  const record = guia as Record<string, unknown>;
  
  // Try dadosExecutante -> contratadoExecutante -> codigoPrestadorNaOperadora
  const dadosExecutante = record["dadosExecutante"] as Record<string, unknown> | undefined;
  if (dadosExecutante) {
    const contratadoExecutante = dadosExecutante["contratadoExecutante"] as Record<string, unknown> | undefined;
    if (contratadoExecutante) {
      const codigo = getTextValue(contratadoExecutante["codigoPrestadorNaOperadora"]);
      if (codigo) return codigo;
    }
  }
  
  // Try contratadoExecutante directly (some XML structures)
  const contratadoExecutanteDirect = record["contratadoExecutante"] as Record<string, unknown> | undefined;
  if (contratadoExecutanteDirect) {
    const codigo = getTextValue(contratadoExecutanteDirect["codigoPrestadorNaOperadora"]);
    if (codigo) return codigo;
  }
  
  // Try identificacaoEquipe -> codigoPrestadorNaOperadora (for some formats)
  const identificacaoEquipe = record["identificacaoEquipe"] as Record<string, unknown> | undefined;
  if (identificacaoEquipe) {
    const codigo = getTextValue(identificacaoEquipe["codigoPrestadorNaOperadora"]);
    if (codigo) return codigo;
  }
  
  return undefined;
}

/**
 * Extract procedimentos executados from guia
 */
function extractProfissionalDaGuia(record: Record<string, unknown>): {
  nomeMedico?: string;
  crmMedico?: string;
  cbos?: string;
} {
  const profExec = record["profissionalExecutante"] as Record<string, unknown> | undefined;
  const dadosSolic = record["dadosSolicitante"] as Record<string, unknown> | undefined;
  const profSolic = (dadosSolic?.["profissionalSolicitante"] || record["profissionalSolicitante"]) as
    | Record<string, unknown>
    | undefined;
  const fonte = profExec || profSolic;
  if (!fonte || typeof fonte !== "object") return {};
  return {
    nomeMedico:
      getTextValue(fonte["nomeProfissional"]) ||
      getTextValue(fonte["nomeProf"]) ||
      getTextValue(fonte["nome"]),
    crmMedico:
      getTextValue(fonte["numeroConselhoProfissional"]) ||
      getTextValue(fonte["numeroConselho"]),
    cbos: getTextValue(fonte["CBOS"]) || getTextValue(fonte["cbos"]),
  };
}

function extractProcedimentosExecutados(guia: unknown, controle?: Pick<ParsedGuia, "itensSemCodigo">): ParsedProcedimento[] {
  if (!guia || typeof guia !== "object") return [];
  const recordGuia = guia as Record<string, unknown>;
  const profGuia = extractProfissionalDaGuia(recordGuia);
  if (!recordGuia["procedimentosExecutados"] && recordGuia["dadosAtendimento"]) {
    const dadosAtend = recordGuia["dadosAtendimento"] as Record<string, unknown>;
    const procNode = (dadosAtend["procedimento"] || dadosAtend) as Record<string, unknown>;
    const codigo =
      getTextValue(procNode["codigoProcedimento"]) ||
      getTextValue(dadosAtend["codigoProcedimento"]);
    if (codigo) {
      const valor =
        parseNumber(procNode["valorProcedimento"]) ??
        parseNumber(procNode["valorUnitario"]) ??
        parseNumber(dadosAtend["valorProcedimento"]) ??
        0;
      const dataExecucao =
        parseDate(dadosAtend["dataAtendimento"]) ||
        parseDate(dadosAtend["dataExecucao"]);
      return [
        {
          codigo,
          descricao:
            getTextValue(procNode["descricaoProcedimento"]) ||
            "Consulta Médica Ambulatorial",
          quantidade: 1,
          valorUnitario: valor,
          valorTotal: valor,
          dataExecucao,
          nomeMedico: profGuia.nomeMedico,
          crmMedico: profGuia.crmMedico,
          tipoDespesa: "procedimento",
          dadosExtras: dadosAtend,
        },
      ];
    }
    if (controle && dadosAtend["procedimento"] !== undefined) controle.itensSemCodigo++;
  }
  if (!guia || typeof guia !== "object") return [];
  
  const record = guia as Record<string, unknown>;
  const procedimentos: ParsedProcedimento[] = [];
  
  // Find procedimentosExecutados container
  const container = record["procedimentosExecutados"] as Record<string, unknown> | undefined;
  if (!container) return [];
  
  // Get procedimentoExecutado items
  let items = container["procedimentoExecutado"];
  if (items === undefined || items === null) return [];
  
  // Ensure it's an array
  if (!Array.isArray(items)) {
    items = [items];
  }
  
  for (const item of items as unknown[]) {
    const rawProc = extractProcedimentoFromNode(item);
    const proc = rawProc
      ? {
          ...rawProc,
          nomeMedico: rawProc.nomeMedico || profGuia.nomeMedico,
          crmMedico: rawProc.crmMedico || profGuia.crmMedico,
        }
      : null;
    if (proc) {
      procedimentos.push(proc);
      if (controle && !proc.codigo.trim()) controle.itensSemCodigo++;
    } else if (controle) {
      controle.itensSemCodigo++;
    }
  }
  
  return procedimentos;
}

/**
 * Extract outras despesas (servicosExecutados) from guia
 */
function extractOutrasDespesas(guia: unknown, controle?: Pick<ParsedGuia, "itensSemCodigo">): ParsedProcedimento[] {
  if (!guia || typeof guia !== "object") return [];
  
  const record = guia as Record<string, unknown>;
  const procedimentos: ParsedProcedimento[] = [];
  
  // Find outrasDespesas container
  const outrasDespesas = record["outrasDespesas"] as Record<string, unknown> | undefined;
  if (!outrasDespesas) return [];
  
  // Get despesa items
  let despesas = outrasDespesas["despesa"];
  if (!despesas) return [];
  
  // Ensure it's an array
  if (!Array.isArray(despesas)) {
    despesas = [despesas];
  }
  
  for (const despesa of despesas as unknown[]) {
    if (!despesa || typeof despesa !== "object") continue;
    
    const despesaRecord = despesa as Record<string, unknown>;
    
    // Get codigoDespesa from despesa node
    const codigoDespesa = getTextValue(despesaRecord["codigoDespesa"]);
    
    // Get servicosExecutados
    const servicos = despesaRecord["servicosExecutados"];
    if (servicos === undefined || servicos === null) continue;
    
    for (const servico of Array.isArray(servicos) ? servicos : [servicos]) {
      const proc = extractServicoFromNode(servico, codigoDespesa);
      if (proc) {
        procedimentos.push(proc);
        if (controle && !proc.codigo.trim()) controle.itensSemCodigo++;
      } else if (controle) {
        controle.itensSemCodigo++;
      }
    }
  }
  
  return procedimentos;
}

/**
 * Extract procedimento from procedimentoExecutado node
 */
function extractProcedimentoFromNode(node: unknown): ParsedProcedimento | null {
  if (!node || typeof node !== "object") return null;
  
  const record = node as Record<string, unknown>;
  
  // Get procedimento details (nested in "procedimento" object)
  const procedimentoNode = record["procedimento"] as Record<string, unknown> | undefined;
  
  let codigo: string | undefined;
  let descricao: string | undefined;
  
  let codigoTabela: string | undefined;
  
  if (procedimentoNode) {
    codigo = getTextValue(procedimentoNode["codigoProcedimento"]);
    descricao = getTextValue(procedimentoNode["descricaoProcedimento"]);
    codigoTabela = getTextValue(procedimentoNode["codigoTabela"]);
  }
  
  // Fallback to direct properties
  if (!codigo) {
    codigo = getTextValue(record["codigoProcedimento"]) || getTextValue(record["codigo"]);
  }
  if (!descricao) {
    descricao = getTextValue(record["descricaoProcedimento"]) || getTextValue(record["descricao"]);
  }
  if (!codigoTabela) {
    codigoTabela = getTextValue(record["codigoTabela"]);
  }
  
  // Use codigoProcedimento as main code, or codigoTabela as fallback
  if (!codigo && codigoTabela) {
    codigo = codigoTabela;
  }
  
  if (!codigo) return null;
  
  // Extract values
  const quantidade = parseNumber(record["quantidadeExecutada"]) || parseNumber(record["quantidade"]) || 1;
  const valorUnitario = parseNumber(record["valorUnitario"]);
  const valorTotal = parseNumber(record["valorTotal"]);
  const dataExecucao = parseDate(record["dataExecucao"]);
  
  // Extract medico from equipeSadt or identEquipe/identificacaoEquipe
  let nomeMedico: string | undefined;
  let crmMedico: string | undefined;
  let codigoPrestadorExecutanteProc: string | undefined;
  
  // Try equipeSadt first (guiaSP-SADT)
  const equipeSadt = record["equipeSadt"] as Record<string, unknown> | undefined;
  if (equipeSadt) {
    nomeMedico = getTextValue(equipeSadt["nomeProf"]) || getTextValue(equipeSadt["nomeProfissional"]);
    crmMedico = getTextValue(equipeSadt["numeroConselhoProfissional"]);
    // Extrair código do prestador executante do procedimento (codProfissional)
    const codProfissional = equipeSadt["codProfissional"] as Record<string, unknown> | undefined;
    if (codProfissional) {
      codigoPrestadorExecutanteProc = getTextValue(codProfissional["codigoPrestadorNaOperadora"]);
    }
    // Fallback: tentar diretamente no equipeSadt
    if (!codigoPrestadorExecutanteProc) {
      codigoPrestadorExecutanteProc = getTextValue(equipeSadt["codigoPrestadorNaOperadora"]);
    }
  }
  
  // Try identEquipe (guiaResumoInternacao)
  if (!nomeMedico) {
    const identEquipe = record["identEquipe"] as Record<string, unknown> | undefined;
    if (identEquipe) {
      // identEquipe can contain identificacaoEquipe directly or as array
      let identificacaoEquipe = identEquipe["identificacaoEquipe"] as Record<string, unknown> | Record<string, unknown>[] | undefined;
      
      // If it's an array, take the first one
      if (Array.isArray(identificacaoEquipe)) {
        identificacaoEquipe = identificacaoEquipe[0] as Record<string, unknown>;
      }
      
      if (identificacaoEquipe) {
        nomeMedico = getTextValue(identificacaoEquipe["nomeProf"]) || getTextValue(identificacaoEquipe["nomeProfissional"]);
        crmMedico = getTextValue(identificacaoEquipe["numeroConselhoProfissional"]);
        // Extrair código do prestador executante do identEquipe
        if (!codigoPrestadorExecutanteProc) {
          const codProfissional = identificacaoEquipe["codProfissional"] as Record<string, unknown> | undefined;
          if (codProfissional) {
            codigoPrestadorExecutanteProc = getTextValue(codProfissional["codigoPrestadorNaOperadora"]);
          }
          if (!codigoPrestadorExecutanteProc) {
            codigoPrestadorExecutanteProc = getTextValue(identificacaoEquipe["codigoPrestadorNaOperadora"]);
          }
        }
      }
    }
  }
  
  const camposTiss = extrairCamposItemTiss(record);

  return {
    ...camposTiss,
    codigo,
    descricao,
    quantidade,
    valorUnitario,
    valorTotal,
    dataExecucao,
    nomeMedico,
    crmMedico,
    codigoPrestadorExecutante: codigoPrestadorExecutanteProc,
    dadosExtras: record,
  };
}

/**
 * Converte código de despesa ANS para tipo de despesa
 * 1=gás, 2=medicamento, 3=material, 5=diária, 7=taxa
 */
function codigoDespesaParaTipo(codigoDespesa?: string): ParsedProcedimento['tipoDespesa'] {
  if (!codigoDespesa) return 'procedimento';
  
  const codigo = codigoDespesa.replace(/^0+/, ''); // Remove zeros à esquerda
  
  switch (codigo) {
    case '1': return 'gas';
    case '2': return 'medicamento';
    case '3': return 'material';
    case '5': return 'diaria';
    case '7': return 'taxa';
    default: return 'procedimento';
  }
}

/**
 * Converte tipo de lançamento do arquivo Excel para tipoDespesa
 * Usado principalmente para arquivos Unimed que têm coluna "Tipo Lançamento"
 */
function tipoLancamentoParaTipoDespesa(tipoLancamento?: string): ParsedProcedimento['tipoDespesa'] {
  if (!tipoLancamento) return undefined;
  
  const tipo = tipoLancamento.toLowerCase().trim();
  
  // Mapeamento de tipos comuns da Unimed e outros convênios
  if (tipo.includes('medicamento') || tipo.includes('medic') || tipo === 'med') {
    return 'medicamento';
  }
  if (tipo.includes('material') || tipo.includes('mat') || tipo === 'mat/med') {
    return 'material';
  }
  if (tipo.includes('diária') || tipo.includes('diaria') || tipo === 'diárias') {
    return 'diaria';
  }
  if (tipo.includes('taxa') || tipo.includes('tx')) {
    return 'taxa';
  }
  if (tipo.includes('gás') || tipo.includes('gas') || tipo.includes('oxigênio') || tipo.includes('oxigenio')) {
    return 'gas';
  }
  if (tipo.includes('procedimento') || tipo.includes('proc') || tipo.includes('honorário') || tipo.includes('honorario')) {
    return 'procedimento';
  }
  if (tipo.includes('exame') || tipo.includes('sadt')) {
    return 'procedimento'; // Exames são tratados como procedimentos
  }
  if (tipo.includes('serviço') || tipo.includes('servico')) {
    return 'procedimento';
  }
  
  return 'outros';
}

/**
 * Extract procedimento from servicosExecutados node (outrasDespesas)
 * 
 * Estrutura XSD TISS (ct_procedimentoExecutadoOutras):
 *   servicosExecutados
 *     ├── dataExecucao
 *     ├── horaInicial [opcional]
 *     ├── horaFinal [opcional]
 *     ├── procedimento (ct_procedimentoDados)
 *     │   ├── codigoTabela
 *     │   ├── codigoProcedimento
 *     │   └── descricaoProcedimento
 *     ├── quantidadeExecutada
 *     ├── unidadeMedida
 *     ├── reducaoAcrescimo
 *     ├── valorUnitario
 *     ├── valorTotal
 *     ├── descricaoProcedimento [opcional - fallback]
 *     ├── registroANVISA [opcional]
 *     ├── codigoRefFabricante [opcional]
 *     └── autorizacaoFuncionamento [opcional]
 */
function extractServicoFromNode(node: unknown, codigoDespesa?: string): ParsedProcedimento | null {
  if (!node || typeof node !== "object") return null;
  
  const record = node as Record<string, unknown>;
  
  // Conforme XSD TISS, codigoProcedimento e descricaoProcedimento ficam
  // aninhados dentro do nó "procedimento" (ct_procedimentoDados)
  const procedimentoNode = record["procedimento"] as Record<string, unknown> | undefined;
  
  let codigo: string | undefined;
  let descricao: string | undefined;
  let codigoTabela: string | undefined;
  
  if (procedimentoNode) {
    codigo = getTextValue(procedimentoNode["codigoProcedimento"]);
    descricao = getTextValue(procedimentoNode["descricaoProcedimento"]);
    codigoTabela = getTextValue(procedimentoNode["codigoTabela"]);
  }
  
  // Fallback: tentar buscar diretamente no nó (XMLs não-padrão)
  if (!codigo) {
    codigo = getTextValue(record["codigoProcedimento"]) || getTextValue(record["codigo"]);
  }
  if (!descricao) {
    descricao = getTextValue(record["descricaoProcedimento"]) || getTextValue(record["descricao"]);
  }
  if (!codigoTabela) {
    codigoTabela = getTextValue(record["codigoTabela"]);
  }
  
  if (!codigo) return null;
  
  const quantidade = parseNumber(record["quantidadeExecutada"]) || parseNumber(record["quantidade"]) || 1;
  const valorUnitario = parseNumber(record["valorUnitario"]);
  const valorTotal = parseNumber(record["valorTotal"]);
  const dataExecucao = parseDate(record["dataExecucao"]);
  
  // Campos adicionais de outrasDespesas
  const unidadeMedida = getTextValue(record["unidadeMedida"]);
  const reducaoAcrescimo = parseNumber(record["reducaoAcrescimo"]);
  const registroANVISA = getTextValue(record["registroANVISA"]);
  const codigoRefFabricante = getTextValue(record["codigoRefFabricante"]);
  const autorizacaoFuncionamento = getTextValue(record["autorizacaoFuncionamento"]);
  
  // Extrair codigoDespesa do próprio nó se não foi passado
  const despesaCodigo = codigoDespesa || getTextValue(record["codigoDespesa"]);
  const tipoDespesa = codigoDespesaParaTipo(despesaCodigo);
  const camposTiss = extrairCamposItemTiss(record);
  const codigoTabelaFinal = lerTextoXmlSimples(codigoTabela) || camposTiss.codigoTabela;
  const unidadeMedidaFinal = lerTextoXmlSimples(unidadeMedida) || camposTiss.unidadeMedida;
  const reducaoAcrescimoFinal =
    parseNumeroTissDecimal(reducaoAcrescimo) ?? camposTiss.reducaoAcrescimo;
  
  return {
    codigo,
    descricao,
    quantidade,
    valorUnitario,
    valorTotal,
    dataExecucao,
    codigoDespesa: despesaCodigo,
    tipoDespesa,
    codigoTabela: codigoTabelaFinal,
    unidadeMedida: unidadeMedidaFinal,
    reducaoAcrescimo: reducaoAcrescimoFinal,
    horaInicial: camposTiss.horaInicial,
    horaFinal: camposTiss.horaFinal,
    viaAcesso: camposTiss.viaAcesso,
    tecnicaUtilizada: camposTiss.tecnicaUtilizada,
    dadosExtras: {
      ...record,
      codigoTabela: codigoTabelaFinal,
      unidadeMedida: unidadeMedidaFinal,
      reducaoAcrescimo: reducaoAcrescimoFinal,
      registroANVISA,
      codigoRefFabricante,
      autorizacaoFuncionamento,
    },
  };
}


function lerTextoXmlSimples(valor: unknown): string | undefined {
  if (Array.isArray(valor)) {
    return valor.length > 0 ? lerTextoXmlSimples(valor[0]) : undefined;
  }
  if (typeof valor === "string") {
    const trimmed = valor.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof valor === "number" && Number.isFinite(valor)) {
    return String(valor);
  }
  if (valor && typeof valor === "object") {
    const obj = valor as Record<string, unknown>;
    if ("_" in obj) return lerTextoXmlSimples(obj["_"]);
  }
  return undefined;
}

function parseNumeroTissDecimal(valor: unknown): number | undefined {
  const texto = lerTextoXmlSimples(valor);
  if (!texto) return undefined;
  let norm = texto.replace(/\s+/g, "");
  if (norm.includes(",") && norm.includes(".")) {
    if (norm.lastIndexOf(",") > norm.lastIndexOf(".")) {
      norm = norm.replace(/\./g, "").replace(",", ".");
    } else {
      norm = norm.replace(/,/g, "");
    }
  } else if (norm.includes(",")) {
    norm = norm.replace(",", ".");
  }
  const num = Number(norm);
  return Number.isFinite(num) ? num : undefined;
}

function normalizarDataIsoTiss(valor: unknown): string | undefined {
  const texto = lerTextoXmlSimples(valor);
  if (!texto) return undefined;

  let year: number | undefined;
  let month: number | undefined;
  let day: number | undefined;

  const isoMatch = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const brMatch = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (brMatch) {
      day = Number(brMatch[1]);
      month = Number(brMatch[2]);
      year = Number(brMatch[3]);
    } else {
      const compactMatch = texto.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (compactMatch) {
        year = Number(compactMatch[1]);
        month = Number(compactMatch[2]);
        day = Number(compactMatch[3]);
      }
    }
  }

  if (year && month && day) {
    const valid = dataLocalEstrita(year, month - 1, day);
    if (!valid) return undefined;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return undefined;
}

function extractCabecalhoTransacaoData(obj: unknown): string | undefined {
  let encontrada: string | undefined;

  function search(node: unknown, depth: number): void {
    if (encontrada || !node || typeof node !== "object" || depth > 7) return;
    if (Array.isArray(node)) {
      for (const el of node) {
        search(el, depth + 1);
        if (encontrada) return;
      }
      return;
    }

    const record = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(record)) {
      if (k === "$") continue;
      const lower = stripXmlNamespace(k);
      if (lower === "dataregistrotransacao") {
        const data = normalizarDataIsoTiss(v);
        if (data) {
          encontrada = data;
          return;
        }
      }
    }

    for (const [k, v] of Object.entries(record)) {
      if (k === "$" || typeof v !== "object" || v === null) continue;
      const lower = stripXmlNamespace(k);
      if (
        lower === "mensagemtiss" ||
        lower === "cabecalho" ||
        lower === "identificacaotransacao"
      ) {
        search(v, depth + 1);
        if (encontrada) return;
      }
    }

    if (depth < 3) {
      for (const [k, v] of Object.entries(record)) {
        if (k === "$" || typeof v !== "object" || v === null) continue;
        search(v, depth + 1);
        if (encontrada) return;
      }
    }
  }

  search(obj, 0);
  return encontrada;
}

function extrairMetadadosGuiaTiss(guia: unknown): {
  caraterAtendimento?: string;
  dataInicioFaturamento?: string;
  dataFinalFaturamento?: string;
  codigoTabelaConsulta?: string;
} {
  let caraterAtendimento: string | undefined;
  let dataInicioFaturamento: string | undefined;
  let dataFinalFaturamento: string | undefined;
  let dataAtendimentoFallback: string | undefined;
  let codigoTabelaConsulta: string | undefined;

  const IGNORAR_SUBNOS = new Set([
    "$",
    "procedimentosexecutados",
    "outrasdespesas",
    "despesas",
    "equipeprofissional",
    "identequipe",
  ]);

  function walk(node: unknown, depth: number): void {
    if (!node || typeof node !== "object" || depth > 5) return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el, depth + 1);
      return;
    }

    const record = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(record)) {
      if (k === "$") continue;
      const lower = stripXmlNamespace(k);
      if (IGNORAR_SUBNOS.has(lower)) continue;

      if (lower === "carateratendimento" && !caraterAtendimento) {
        caraterAtendimento = lerTextoXmlSimples(v);
      } else if (lower === "datainiciofaturamento" && !dataInicioFaturamento) {
        dataInicioFaturamento = normalizarDataIsoTiss(v);
      } else if (lower === "datafinalfaturamento" && !dataFinalFaturamento) {
        dataFinalFaturamento = normalizarDataIsoTiss(v);
      } else if (lower === "dataatendimento" && !dataAtendimentoFallback) {
        dataAtendimentoFallback = normalizarDataIsoTiss(v);
      } else if (lower === "dadosatendimento" && v && typeof v === "object" && !Array.isArray(v)) {
        const procConsulta = findKeyCaseInsensitive(v as Record<string, unknown>, "procedimento");
        if (procConsulta && typeof procConsulta === "object" && !Array.isArray(procConsulta)) {
          const codTab = findKeyCaseInsensitive(
            procConsulta as Record<string, unknown>,
            "codigotabela",
          );
          if (!codigoTabelaConsulta) {
            codigoTabelaConsulta = lerTextoXmlSimples(codTab);
          }
        }
        walk(v, depth + 1);
      } else if (typeof v === "object" && v !== null) {
        walk(v, depth + 1);
      }
    }
  }

  walk(guia, 0);

  return {
    caraterAtendimento,
    dataInicioFaturamento: dataInicioFaturamento || dataAtendimentoFallback,
    dataFinalFaturamento: dataFinalFaturamento || dataAtendimentoFallback,
    codigoTabelaConsulta,
  };
}

function extrairCamposItemTiss(record: Record<string, unknown>): {
  codigoTabela?: string;
  reducaoAcrescimo?: number;
  horaInicial?: string;
  horaFinal?: string;
  viaAcesso?: string;
  tecnicaUtilizada?: string;
  unidadeMedida?: string;
} {
  const campos = new Map<string, unknown>();

  const coletarNivel = (obj: unknown) => {
    if (!obj || typeof obj !== "object") return;
    const alvo = Array.isArray(obj) ? obj[0] : obj;
    if (!alvo || typeof alvo !== "object") return;
    for (const [k, v] of Object.entries(alvo as Record<string, unknown>)) {
      if (k === "$") continue;
      const lower = stripXmlNamespace(k);
      if (!campos.has(lower)) {
        campos.set(lower, v);
      }
    }
  };

  coletarNivel(record);
  const procSub = findKeyCaseInsensitive(record, "procedimento");
  coletarNivel(procSub);

  return {
    codigoTabela: lerTextoXmlSimples(campos.get("codigotabela") ?? campos.get("codtabela")),
    reducaoAcrescimo:
      parseNumeroTissDecimal(campos.get("reducaoacrescimo")) ??
      parseNumeroTissDecimal(campos.get("fatorreducaoacrescimo")),
    horaInicial: lerTextoXmlSimples(campos.get("horainicial")),
    horaFinal: lerTextoXmlSimples(campos.get("horafinal")),
    viaAcesso: lerTextoXmlSimples(campos.get("viaacesso")),
    tecnicaUtilizada: lerTextoXmlSimples(campos.get("tecnicautilizada")),
    unidadeMedida: lerTextoXmlSimples(campos.get("unidademedida")),
  };
}

/**
 * Normaliza os nomes das colunas de uma linha do Excel
 * Remove espaços em branco extras no início, fim e múltiplos espaços consecutivos
 */
function normalizeColumnNames(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  
  for (const [key, value] of Object.entries(row)) {
    // Remove espaços no início e fim, e substitui múltiplos espaços por um único
    const normalizedKey = key.trim().replace(/\s+/g, ' ');
    normalized[normalizedKey] = value;
  }
  
  return normalized;
}

/**
 * Parse Excel file content
 * Optimized for large files with streaming-like processing
 */
export async function parseExcel(content: Buffer): Promise<ParseResult> {
  try {
    const startTime = Date.now();
    console.log(`[Excel Parser] Starting parse, buffer size: ${(content.length / 1024).toFixed(1)} KB`);
    
    // Read workbook with maximum optimizations for large files
    const workbook = XLSX.read(content, { 
      type: "buffer",
      cellDates: true, // Parse dates automatically
      cellNF: false, // Skip number format parsing for speed
      cellStyles: false, // Skip style parsing for speed
      cellHTML: false, // Skip HTML parsing
      dense: false, // Use sparse array for memory efficiency
    });
    
    const procedimentos: ParsedProcedimento[] = [];
    let totalRows = 0;
    
    console.log(`[Excel Parser] Workbook loaded in ${((Date.now() - startTime) / 1000).toFixed(1)}s, sheets: ${workbook.SheetNames.length}`);
    
    for (const sheetName of workbook.SheetNames) {
      const sheetStart = Date.now();
      const sheet = workbook.Sheets[sheetName];
      
      // Use sheet_to_json with optimized options
      const rawData = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        raw: false, // Convert to strings for consistent processing
        defval: '', // Default empty values
        blankrows: false, // Skip blank rows
      });
      
      // Log colunas encontradas para debug (apenas primeira sheet)
      if (rawData.length > 0 && totalRows === 0) {
        const colunas = Object.keys(rawData[0]);
        console.log(`[Excel Parser] Sheet: ${sheetName}, Colunas: ${colunas.length}, Linhas: ${rawData.length}`);
        console.log(`[Excel Parser] Primeira linha:`, JSON.stringify(rawData[0]).substring(0, 300));
      }
      
      totalRows += rawData.length;
      
      // Process rows in larger chunks for better performance
      const CHUNK_SIZE = 10000;
      for (let i = 0; i < rawData.length; i += CHUNK_SIZE) {
        const chunk = rawData.slice(i, i + CHUNK_SIZE);
        
        // Process chunk with normalized column names
        for (const row of chunk) {
          const normalizedRow = normalizeColumnNames(row);
          const proc = extractProcedimentoFromRow(normalizedRow);
          if (proc) procedimentos.push(proc);
        }
        
        // Log progress for large files (less frequently)
        if (rawData.length > 20000 && i > 0 && i % 20000 === 0) {
          const elapsed = (Date.now() - sheetStart) / 1000;
          console.log(`[Excel Parser] Sheet ${sheetName}: ${i}/${rawData.length} rows (${elapsed.toFixed(1)}s)`);
        }
      }
      
      console.log(`[Excel Parser] Sheet ${sheetName}: ${rawData.length} rows processed in ${((Date.now() - sheetStart) / 1000).toFixed(1)}s`);
    }
    
    const elapsed = (Date.now() - startTime) / 1000;
    console.log(`[Excel Parser] Completed: ${procedimentos.length} procedimentos from ${totalRows} rows in ${elapsed.toFixed(1)}s`);
    
    return {
      success: true,
      procedimentos,
      // Don't include rawData for files with many rows to save memory
      rawData: totalRows > 10000 ? { totalRows, sheetsCount: workbook.SheetNames.length } : workbook.SheetNames.map(name => ({
        name,
        data: XLSX.utils.sheet_to_json(workbook.Sheets[name]),
      })),
    };
  } catch (error) {
    console.error(`[Excel Parser] Error:`, error);
    return {
      success: false,
      procedimentos: [],
      error: error instanceof Error ? error.message : "Erro ao processar Excel",
    };
  }
}

// Mapeamentos de colunas movidos para fora da função para evitar recriação a cada chamada
const COLUMN_MAPPINGS: Record<string, string[]> = {
  // Ampliado para aceitar mais variações de nomes de colunas de código
  codigo: ["codigo", "cod", "código", "cod_proc", "codigo_procedimento", "item", "cod_item", "codigo_item", "codigodoprocedimento", "codigoprocedimento", "codprocedimento", "codproc", "codigoproc", "proc", "procedimento_cod", "cd_procedimento", "cdprocedimento", "codigotuss", "tuss", "codtuss", "codigotabela", "codtabela"],
  descricao: ["descricao", "descrição", "desc", "procedimento_nome", "item_desc", "itemdesc", "descricao_item", "descricaoitem", "descricaodoprocedimento", "descricaoprocedimento", "procedimento"],
  quantidade: ["quantidade", "qtd", "qtde", "quant", "quantidadesolicitada", "quantidadeliberada"],
  valorUnitario: ["valor_unitario", "vl_unitario", "vlunitario", "preco"],
  valorTotal: ["valor_total", "vl_total", "vltotal", "total", "valor_pagamento", "valorpagamento", "valor", "valorprocessado", "valorpago", "valorr"],
  pacienteNome: ["paciente", "nome_paciente", "nome_beneficiario", "nomebeneficiario", "nomebeneficirio", "associado", "nome"],
  pacienteCarteirinha: ["carteirinha", "carteira", "numero_carteira", "matricula", "beneficiario", "beneficiário", "beneficirio"],
  guiaNumero: ["guia", "numero_guia", "num_guia", "guia_numero", "numeroguia", "número_guia", "nmeroguia", "guiaoperadorasenha", "guiaoperadora", "docoriginal"],
  nomeMedico: ["medico", "nome_medico", "profissional", "executante", "nome_prestador_executante", "nomeprestadorexecutante", "profissionalexecutante"],
  crmMedico: ["crm", "crm_medico", "conselho", "prestador_executante", "prestadorexecutante"],
  dataExecucao: ["data_execucao", "dataexecucao", "data_execução", "dt_execucao", "dtexecucao", "dataexecuo", "datadoevento", "dataatendimento", "dataevento"],
  situacaoItem: ["situacao_item", "situacaoitem", "situação_item", "situaoitem", "status", "situacao"],
  motivoGlosa: ["motivo_glosa", "motivoglosa", "motivo", "glosa", "observacao", "observação", "obs", "justificativa", "descricao_glosa", "descricaoglosa", "codglosa", "erro_tiss", "errotiss"],
  valorGlosado: ["valor_glosado", "valorglosado", "vl_glosado", "glosa_valor", "valor_glosa", "valorglosa"],
  tipoLancamento: ["tipo_lancamento", "tipolancamento", "tipo_lançamento", "tipolanamento", "tipo", "tipodespesa", "tipo_despesa", "tipodolancamento"],
};

// Cache de normalização de chaves de mapeamento
const NORMALIZED_MAPPINGS: Record<string, Map<string, boolean>> = {};
for (const [field, mappings] of Object.entries(COLUMN_MAPPINGS)) {
  NORMALIZED_MAPPINGS[field] = new Map(mappings.map(m => [m.toLowerCase().replace(/[^a-z0-9]/g, ""), true]));
}

function extractProcedimentoFromRow(row: Record<string, unknown>): ParsedProcedimento | null {
  // Usar mapeamentos constantes para melhor performance
  const columnMappings = COLUMN_MAPPINGS;
  
  const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalizedRow: Record<string, unknown> = {};
  
  for (const [key, value] of Object.entries(row)) {
    normalizedRow[normalizeKey(key)] = value;
  }
  
  const findValue = (mappings: string[]): unknown => {
    for (const mapping of mappings) {
      const normalized = normalizeKey(mapping);
      if (normalizedRow[normalized] !== undefined) {
        return normalizedRow[normalized];
      }
    }
    return undefined;
  };
  
  const codigo = findValue(columnMappings.codigo);
  
  // Se não encontrou código, tentar usar descrição como identificador (para arquivos sem coluna de código)
  const descricaoTemp = findValue(columnMappings.descricao);
  if (!codigo && !descricaoTemp) return null;
  
  // Se não tem código mas tem descrição, usar descrição como código temporário
  const codigoFinal = codigo || `DESC_${String(descricaoTemp).substring(0, 20)}`;
  
  // Parse data de execução (pode ser número serial do Excel ou string)
  let dataExecucao: Date | undefined;
  const dataExecucaoRaw = findValue(columnMappings.dataExecucao);
  if (dataExecucaoRaw !== undefined) {
    if (typeof dataExecucaoRaw === 'number') {
      // Excel serial date: days since 1900-01-01 (with Excel bug for 1900 leap year)
      // Excel serial 1 = 1900-01-01, but we need to adjust for the bug
      const excelEpoch = new Date(1899, 11, 30); // Dec 30, 1899
      dataExecucao = new Date(excelEpoch.getTime() + dataExecucaoRaw * 24 * 60 * 60 * 1000);
    } else {
      dataExecucao = parseDate(dataExecucaoRaw);
    }
  }
  
  // Get situacao for dadosExtras
  const situacaoItem = findValue(columnMappings.situacaoItem) as string | undefined;
  const motivoGlosaRaw = findValue(columnMappings.motivoGlosa) as string | undefined;
  // Traduzir código de glosa para descrição legível se for um código
  const motivoGlosa = motivoGlosaRaw ? traduzirMotivoGlosa(motivoGlosaRaw) : undefined;
  
  // Calcular valorGlosado: se existe coluna específica, usar; senão, se situação é GLOSADO, usar valorTotal
  let valorGlosado = parseNumber(findValue(columnMappings.valorGlosado));
  let valorTotal = parseNumber(findValue(columnMappings.valorTotal));
  
  // Verificar situação do item para determinar se é pago ou glosado
  const situacaoUpper = situacaoItem?.toUpperCase() || '';
  const isGlosado = situacaoUpper.includes('GLOS');
  
  // CORREÇÃO IMPORTANTE: Para arquivos da Unimed e similares, quando Situação Item = GLOSADO:
  // - O "Valor Pagamento" (valorTotal) na verdade representa o valor glosado
  // - O item não foi pago, então valorTotal deve ser 0
  if (isGlosado && valorTotal && !valorGlosado) {
    // Transferir o valor de valorTotal para valorGlosado
    valorGlosado = valorTotal;
    valorTotal = 0;
  }
  
  // Extrair tipo de lançamento e converter para tipoDespesa
  const tipoLancamentoRaw = findValue(columnMappings.tipoLancamento) as string | undefined;
  const tipoDespesa = tipoLancamentoParaTipoDespesa(tipoLancamentoRaw);
  
  return {
    codigo: String(codigoFinal),
    descricao: findValue(columnMappings.descricao) as string | undefined,
    quantidade: parseNumber(findValue(columnMappings.quantidade)) || 1,
    valorUnitario: parseNumber(findValue(columnMappings.valorUnitario)),
    valorTotal,
    dataExecucao,
    pacienteNome: (findValue(columnMappings.pacienteNome) || (row as Record<string, unknown>)["Nome Beneficiário"]) as string | undefined,
    pacienteCarteirinha: findValue(columnMappings.pacienteCarteirinha) as string | undefined,
    guiaNumero: findValue(columnMappings.guiaNumero) as string | undefined,
    nomeMedico: findValue(columnMappings.nomeMedico) as string | undefined,
    crmMedico: findValue(columnMappings.crmMedico) as string | undefined,
    motivoGlosa,
    valorGlosado,
    tipoDespesa,
    dadosExtras: { ...row, situacaoItem, tipoLancamento: tipoLancamentoRaw },
  };
}

/**
 * Parse PDF file content (extracts text and tries to find structured data)
 * Supports multiple formats including Saúde Caixa demonstrativos
 */
export async function parsePDF(content: Buffer): Promise<ParseResult> {
  try {
    // Use pdf-parse for lightweight PDF text extraction
    const pdfParse = (await import("pdf-parse")).default;
    const data = await pdfParse(content);
    const text = data.text || "";
    
    // Try to extract procedures from text
    const procedimentos = extractProcedimentosFromText(text);
    
    return {
      success: true,
      procedimentos,
      rawData: { text, numPages: data.numpages || 1 },
    };
  } catch (error) {
    return {
      success: false,
      procedimentos: [],
      error: error instanceof Error ? error.message : "Erro ao processar PDF",
    };
  }
}

function extractProcedimentosFromText(text: string): ParsedProcedimento[] {
  const procedimentos: ParsedProcedimento[] = [];
  
  // Check if this is a Saúde Caixa demonstrativo (Benner system)
  if (text.includes('Sistema Benner-Saúde') || text.includes('DEMONSTRATIVO DE ANÁLISE DE CONTA')) {
    return extractSaudeCaixaProcedimentos(text);
  }
  
  // Try to find procedure codes (8 digits starting with specific patterns)
  const codePatterns = [
    /\b(\d{8})\b/g,  // 8 digit codes
    /\b(\d{2}\.\d{2}\.\d{2}\.\d{2})\b/g,  // XX.XX.XX.XX format
  ];
  
  for (const pattern of codePatterns) {
    const matches = Array.from(text.matchAll(pattern));
    for (const match of matches) {
      const codigo = match[1].replace(/\./g, "");
      
      // Check if this looks like a valid procedure code
      if (codigo.length >= 8 && /^[0-9]+$/.test(codigo)) {
        // Try to find associated description (text after the code)
        const afterCode = text.substring(match.index! + match[0].length, match.index! + match[0].length + 100);
        const descMatch = afterCode.match(/^\s*[-:]?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s]{5,50})/);
        
        procedimentos.push({
          codigo,
          descricao: descMatch ? descMatch[1].trim() : undefined,
          quantidade: 1,
          dadosExtras: { sourceText: match[0] },
        });
      }
    }
  }
  
  return procedimentos;
}

/**
 * Extract procedimentos from Saúde Caixa (Benner) PDF format
 * Format: Date | Table | Code (X.XX.XX.XXX) | Description | Values...
 * Note: PDF text extraction may produce line-by-line output, so we handle both formats
 */
function extractSaudeCaixaProcedimentos(text: string): ParsedProcedimento[] {
  const procedimentos: ParsedProcedimento[] = [];
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  
  let currentPaciente: string | undefined;
  let currentCarteirinha: string | undefined;
  let currentGuia: string | undefined;
  
  // Process the entire text joined with spaces for pattern matching
  const fullText = lines.join(' ');
  
  // Find all patient blocks in the document
  // Pattern: 8-digit guia, 9-digit senha, NAME IN CAPS, 16-digit carteirinha
  const patientBlockPattern = /(\d{8})\s+(\d{9})\s+([A-Z][A-Z\s]+[A-Z])\s+(\d{16})/g;
  let patientMatch;
  while ((patientMatch = patientBlockPattern.exec(fullText)) !== null) {
    currentGuia = patientMatch[1];
    currentPaciente = patientMatch[3].trim();
    currentCarteirinha = patientMatch[4];
  }
  
  // First try: Pattern for single-line format (all data in one line)
  // Example: 31/10/2025 22 4.03.04.370 Hemossedimentação, (VHS) - pesquisa 5,02 1 5,02 0,00 5,02 1702
  const procPatternSingleLine = /(\d{2}\/\d{2}\/\d{4})\s+(\d{2})\s+(\d\.\d{2}\.\d{2}\.\d{3})\s+([^\d]+?)\s+(\d+[,.]\d{2})\s+(\d+)\s+(\d+[,.]\d{2})\s+(\d+[,.]\d{2})\s+(\d+[,.]\d{2})(?:\s+(\d+))?/g;
  
  let match;
  while ((match = procPatternSingleLine.exec(fullText)) !== null) {
    const dataExecucao = parseDataBR(match[1]);
    const tabela = match[2];
    const codigo = match[3].replace(/\./g, '');
    const descricao = match[4].trim();
    const valorInformado = parseValorBR(match[5]) || 0;
    const quantidade = parseInt(match[6], 10) || 1;
    const valorProcessado = parseValorBR(match[7]) || 0;
    const valorLiberado = parseValorBR(match[8]) || 0;
    const valorGlosaCapturado = parseValorBR(match[9]) || 0;
    const codigoGlosa = match[10] || undefined;
    
    const valorGlosaCalculado = valorInformado - valorLiberado;
    const hasGlosa = codigoGlosa || valorGlosaCalculado > 0.01;
    const valorGlosa = hasGlosa ? (valorGlosaCalculado > 0 ? valorGlosaCalculado : valorInformado) : 0;
    const motivoGlosa = (hasGlosa && codigoGlosa) ? traduzirMotivoGlosa(codigoGlosa) : undefined;
    
    procedimentos.push({
      codigo,
      descricao,
      quantidade,
      valorUnitario: valorInformado / quantidade,
      valorTotal: valorInformado,
      dataExecucao,
      pacienteNome: currentPaciente,
      pacienteCarteirinha: currentCarteirinha,
      guiaNumero: currentGuia,
      motivoGlosa,
      valorGlosado: hasGlosa ? valorGlosa : undefined,
      dadosExtras: {
        tabela,
        valorInformado,
        valorProcessado,
        valorLiberado,
        valorGlosaCalculado,
        codigoGlosa,
        situacaoItem: hasGlosa ? 'GLOSADO' : 'PAGO',
        formato: 'saude_caixa_benner'
      },
    });
  }
  
  // Second try: Line-by-line format (each field on separate line)
  // This is common when pdftotext extracts text from columnar PDFs
  if (procedimentos.length === 0) {
    const datePattern = /^(\d{2}\/\d{2}\/\d{4})$/;
    const tablePattern = /^(\d{2})$/;
    const codePattern = /^(\d\.\d{2}\.\d{2}\.\d{3})$/;
    const valuePattern = /^(\d+[,.]\d{2})$/;
    const glosaCodePattern = /^(\d{4})$/;
    
    let i = 0;
    while (i < lines.length) {
      // Look for date line
      const dateMatch = lines[i].match(datePattern);
      if (!dateMatch) {
        i++;
        continue;
      }
      
      const dataStr = dateMatch[1];
      
      // Next should be table number (22)
      if (i + 1 >= lines.length || !tablePattern.test(lines[i + 1])) {
        i++;
        continue;
      }
      const tabela = lines[i + 1];
      
      // Next should be TUSS code
      if (i + 2 >= lines.length || !codePattern.test(lines[i + 2])) {
        i++;
        continue;
      }
      const codigoComPontos = lines[i + 2];
      const codigo = codigoComPontos.replace(/\./g, '');
      
      // Next should be description (text line)
      if (i + 3 >= lines.length) {
        i++;
        continue;
      }
      const descricao = lines[i + 3];
      
      // Collect values from subsequent lines
      // Format: valorInformado, quantidade, valorProcessado, valorLiberado (0,00), valorGlosa, [codigoGlosa]
      const valores: number[] = [];
      let codigoGlosa: string | undefined;
      let j = i + 4;
      
      while (j < lines.length && valores.length < 6) {
        const line = lines[j];
        
        // Check if it's a value (number with comma/dot)
        if (valuePattern.test(line)) {
          valores.push(parseValorBR(line) || 0);
          j++;
        }
        // Check if it's a quantity (single digit)
        else if (/^\d$/.test(line)) {
          valores.push(parseInt(line, 10));
          j++;
        }
        // If it's a new date or code, stop
        else if (datePattern.test(line) || codePattern.test(line)) {
          break;
        }
        // Check if it's a glosa code (4 digits) - comes AFTER the values
        else if (glosaCodePattern.test(line)) {
          codigoGlosa = line;
          j++;
          break;
        }
        else {
          // Skip other lines (like page headers)
          j++;
        }
      }
      
      // We need at least: valorInformado, quantidade, valorProcessado
      if (valores.length >= 3) {
        const valorInformado = valores[0];
        const quantidade = valores.length > 1 && valores[1] < 100 ? valores[1] : 1;
        const valorProcessado = valores.length > 2 ? valores[2] : valores[0];
        const valorLiberado = valores.length > 3 ? valores[3] : 0;
        const valorGlosaCapturado = valores.length > 4 ? valores[4] : 0;
        
        // Item é glosado se: tem código de glosa, OU valorLiberado = 0, OU valorGlosaCapturado > 0
        const hasGlosa = codigoGlosa || valorLiberado === 0 || valorGlosaCapturado > 0;
        // Valor da glosa é o valorGlosaCapturado se existir, senão é valorInformado (quando liberado = 0)
        const valorGlosa = hasGlosa ? (valorGlosaCapturado > 0 ? valorGlosaCapturado : valorInformado) : 0;
        const motivoGlosa = (hasGlosa && codigoGlosa) ? traduzirMotivoGlosa(codigoGlosa) : undefined;
        
        procedimentos.push({
          codigo,
          descricao,
          quantidade,
          valorUnitario: valorInformado / quantidade,
          valorTotal: valorInformado,
          dataExecucao: parseDataBR(dataStr),
          pacienteNome: currentPaciente,
          pacienteCarteirinha: currentCarteirinha,
          guiaNumero: currentGuia,
          motivoGlosa,
          valorGlosado: hasGlosa ? valorGlosa : undefined,
          dadosExtras: {
            tabela,
            valorInformado,
            valorProcessado,
            valorLiberado,
            valorGlosaCapturado,
            codigoGlosa,
            situacaoItem: hasGlosa ? 'GLOSADO' : 'PAGO',
            formato: 'saude_caixa_benner_lines'
          },
        });
      }
      
      i = j;
    }
  }
  
  // Third try: Simple TUSS code extraction (fallback)
  if (procedimentos.length === 0) {
    const tussPattern = /(\d\.\d{2}\.\d{2}\.\d{3})\s+([A-Za-zÀ-ÿ][^\d]{5,80})\s+(\d+[,.]\d{2})/g;
    
    while ((match = tussPattern.exec(fullText)) !== null) {
      const codigo = match[1].replace(/\./g, '');
      const descricao = match[2].trim();
      const valor = parseValorBR(match[3]);
      
      procedimentos.push({
        codigo,
        descricao,
        quantidade: 1,
        valorTotal: valor,
        pacienteNome: currentPaciente,
        pacienteCarteirinha: currentCarteirinha,
        guiaNumero: currentGuia,
        dadosExtras: { formato: 'saude_caixa_benner_alt' },
      });
    }
  }
  
  return procedimentos;
}

/**
 * Parse Brazilian date format (DD/MM/YYYY)
 */
function parseDataBR(dateStr: string): Date | undefined {
  const parts = dateStr.split('/');
  if (parts.length !== 3) return undefined;
  const [day, month, year] = parts.map(Number);
  return new Date(year, month - 1, day);
}

/**
 * Parse Brazilian number format (comma as decimal separator)
 */
function parseValorBR(valorStr: string): number {
  if (!valorStr) return 0;
  return parseFloat(valorStr.replace('.', '').replace(',', '.')) || 0;
}

// Função toProcedimentoInsert REMOVIDA - dados agora são mapeados diretamente para faturamentoTiss no routers.ts

/**
 * Determine file type and parse accordingly
 */
export async function parseFile(content: Buffer, filename: string): Promise<ParseResult> {
  const extension = filename.toLowerCase().split(".").pop();
  
  switch (extension) {
    case "xml":
      return parseXML(content);
    case "xlsx":
    case "xls":
      return parseExcel(content);
    case "csv":
      return parseCSV(content);
    case "pdf":
      return parsePDF(content);
    default:
      return {
        success: false,
        procedimentos: [],
        error: `Tipo de arquivo não suportado: ${extension}`,
      };
  }
}

/**
 * Parse CSV file content
 */
export async function parseCSV(content: Buffer): Promise<ParseResult> {
  try {
    const text = content.toString("utf-8");
    const lines = text.split("\n").map(line => line.trim()).filter(line => line.length > 0);
    
    if (lines.length < 2) {
      return {
        success: false,
        procedimentos: [],
        error: "Arquivo CSV vazio ou sem dados",
      };
    }
    
    // Detect separator (semicolon or comma)
    const separator = lines[0].includes(";") ? ";" : ",";
    
    // Find header row (look for row with column names like "Data do Evento", "Nome", "Código do Procedimento")
    let headerIndex = -1;
    const headerPatterns = ["data do evento", "codigo do procedimento", "descrição do procedimento", "quantidade", "valor"];
    
    for (let i = 0; i < Math.min(10, lines.length); i++) {
      const lowerLine = lines[i].toLowerCase();
      const matchCount = headerPatterns.filter(p => lowerLine.includes(p)).length;
      if (matchCount >= 2) {
        headerIndex = i;
        break;
      }
    }
    
    // Check if this is a hierarchical format (Bradesco extrato)
    // Hierarchical format has header but data is split across multiple lines
    if (headerIndex !== -1) {
      // Check if lines after header have hierarchical structure
      // (some lines have date in first col, others have code in col 2/3)
      const testLines = lines.slice(headerIndex + 1, headerIndex + 10);
      const hasHierarchical = testLines.some(line => {
        const vals = line.split(separator);
        // Line with date in first column and empty code column
        return vals[0]?.match(/\d{2}\/\d{2}\/\d{4}/) && !vals[2]?.match(/^\d{5,}$/);
      });
      
      if (hasHierarchical) {
        return parseHierarchicalCSV(lines.slice(headerIndex + 1), separator);
      }
    }
    
    if (headerIndex === -1) {
      // No header found, try to parse as hierarchical format
      return parseHierarchicalCSV(lines, separator);
    }
    
    // Parse as standard CSV with headers
    const headers = lines[headerIndex].split(separator).map(h => h.trim().replace(/"/g, ""));
    const procedimentos: ParsedProcedimento[] = [];
    
    for (let i = headerIndex + 1; i < lines.length; i++) {
      const values = lines[i].split(separator).map(v => v.trim().replace(/"/g, ""));
      const row: Record<string, unknown> = {};
      
      for (let j = 0; j < headers.length; j++) {
        if (headers[j] && values[j]) {
          row[headers[j]] = values[j];
        }
      }
      
      const proc = extractProcedimentoFromRow(row);
      if (proc) procedimentos.push(proc);
    }
    
    return {
      success: true,
      procedimentos,
      rawData: { lines: lines.length, headers },
    };
  } catch (error) {
    return {
      success: false,
      procedimentos: [],
      error: error instanceof Error ? error.message : "Erro ao processar CSV",
    };
  }
}

/**
 * Parse hierarchical CSV format (like Bradesco extrato de pagamento)
 * Where patient info is on one line and procedures follow on subsequent lines
 */
function parseHierarchicalCSV(lines: string[], separator: string): ParseResult {
  const procedimentos: ParsedProcedimento[] = [];
  
  let currentPatient: string | undefined;
  let currentGuia: string | undefined;
  let currentDate: Date | undefined;
  let currentProtocolo: string | undefined;
  let currentValorTotal: number | undefined;
  
  for (const line of lines) {
    const values = line.split(separator).map(v => v.trim().replace(/"/g, ""));
    
    // Skip header/metadata lines
    if (values[0]?.toLowerCase().includes("extrato") || 
        values[0]?.toLowerCase().includes("cnpj") ||
        values[0]?.toLowerCase().includes("liberado") ||
        values[0]?.toLowerCase().includes("data do evento")) {
      continue;
    }
    
    // Check if this is a patient/guia header line (has date in first column)
    // Note: date may have leading space, so we trim first
    const dateMatch = values[0]?.trim().match(/(\d{2}[\/\-]\d{2}[\/\-]\d{4})/);
    if (dateMatch) {
      // Parse date (DD/MM/YYYY format)
      const [day, month, year] = dateMatch[1].split(/[\/\-]/).map(Number);
      currentDate = new Date(year, month - 1, day);
      currentPatient = values[1] || undefined;
      currentGuia = values[6] || values[7] || undefined; // Guia operadora/Senha or Doc Original
      currentProtocolo = values[8] || undefined;
      continue;
    }
    
    // Check if this is a procedure line (has code in column 2 or 3)
    const codeValue = values[2] || values[1];
    if (codeValue && /^\d{5,}$/.test(codeValue.replace(/\s/g, ""))) {
      const codigo = codeValue.replace(/\s/g, "");
      const descricao = values[3] || values[2];
      const qtdSolicitada = parseFloat(values[4]?.replace(",", ".") || "1") || 1;
      const qtdLiberada = parseFloat(values[5]?.replace(",", ".") || "1") || 1;
      const valorStr = values[9] || values[8] || values[7];
      const valor = valorStr ? parseFloat(valorStr.replace(",", ".")) : undefined;
      const justificativa = values[10] || values[9];
      
      procedimentos.push({
        codigo,
        descricao: descricao?.trim(),
        quantidade: qtdLiberada || qtdSolicitada,
        valorTotal: valor,
        dataExecucao: currentDate,
        pacienteNome: currentPatient,
        guiaNumero: currentGuia,
        motivoGlosa: justificativa?.trim() || undefined,
        dadosExtras: {
          protocolo: currentProtocolo,
          qtdSolicitada,
          qtdLiberada,
        },
      });
    }
  }
  
  return {
    success: true,
    procedimentos,
    rawData: { format: "hierarchical", lines: lines.length },
  };
}


// ============ GEAP PORTAL XML PARSER ============

/**
 * Find GuiaPortalXml elements in the XML structure (GEAP format)
 */
function findGuiasGEAP(obj: unknown): unknown[] {
  const guias: unknown[] = [];
  
  function search(node: unknown, depth: number = 0): void {
    if (!node || typeof node !== "object" || depth > 15) return;
    
    const record = node as Record<string, unknown>;
    
    for (const [key, value] of Object.entries(record)) {
      // Skip attributes
      if (key === '$' || typeof value !== 'object' || value === null) continue;
      
      // Check for GuiaPortalXml
      if (key.toLowerCase() === 'guiaportalxml') {
        if (Array.isArray(value)) {
          guias.push(...value);
        } else {
          guias.push(value);
        }
      } else {
        // Continue searching in nested objects
        search(value, depth + 1);
      }
    }
  }
  
  search(obj);
  return guias;
}

/**
 * Extract procedimentos from GEAP Portal XML format
 * Structure: GuiaPortalXml -> Guia (header) + ItemGuias -> ItemGuiaPortal (items)
 */
function extractProcedimentosFromGEAP(guiaPortal: unknown): ParsedProcedimento[] {
  if (!guiaPortal || typeof guiaPortal !== "object") return [];
  
  const procedimentos: ParsedProcedimento[] = [];
  const record = guiaPortal as Record<string, unknown>;
  
  // Extract guia header info
  const guia = record.Guia as Record<string, unknown> | undefined;
  const guiaNumero = getTextValue(guia?.NroGsp) || getTextValue(guia?.NroGspContratado);
  const pacienteNome = getTextValue(guia?.NmeCliente);
  const nroInscricao = getTextValue(guia?.NroInscricao);
  const existeGlosas = getTextValue(guia?.ExisteGlosas) === 'true';
  const dtaQuitada = getTextValue(guia?.DtaQuitada);
  
  // Extract items
  const itemGuias = record.ItemGuias as Record<string, unknown> | undefined;
  if (!itemGuias) return procedimentos;
  
  let items: unknown[] = [];
  const itemGuiaPortal = itemGuias.ItemGuiaPortal;
  
  if (Array.isArray(itemGuiaPortal)) {
    items = itemGuiaPortal;
  } else if (itemGuiaPortal) {
    items = [itemGuiaPortal];
  }
  
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    
    const itemRecord = item as Record<string, unknown>;
    
    const codigo = getTextValue(itemRecord.NroServico);
    if (!codigo) continue;
    
    const descricao = getTextValue(itemRecord.NmeServico);
    const quantidade = parseNumber(itemRecord.QtdServico) || 1;
    const valorInformado = parseValorGEAP(itemRecord.VlrInformado);
    const valorCalculado = parseValorGEAP(itemRecord.VlrCalculado);
    const valorGlosado = parseValorGEAP(itemRecord.VlrGlosado);
    const ehGlosado = getTextValue(itemRecord.EhGlosado) === 'true';
    const nroJustificativa = getTextValue(itemRecord.NroJustificativa);
    const nroCarteira = getTextValue(itemRecord.NroCarteira);
    
    // Parse date in format DD/MM/YYYY or MM/DD/YYYY
    const dtaAtendimento = getTextValue(itemRecord.DtaAtendimento);
    let dataExecucao: Date | undefined;
    if (dtaAtendimento) {
      dataExecucao = parseDataGEAP(dtaAtendimento);
    }
    
    // Determine motivo de glosa
    let motivoGlosa: string | undefined;
    if (ehGlosado && nroJustificativa) {
      motivoGlosa = traduzirMotivoGlosa(nroJustificativa);
    } else if (valorGlosado > 0) {
      motivoGlosa = nroJustificativa ? traduzirMotivoGlosa(nroJustificativa) : 'Glosa sem justificativa';
    }
    
    procedimentos.push({
      codigo,
      descricao,
      quantidade,
      valorUnitario: valorInformado / quantidade,
      valorTotal: valorInformado,
      dataExecucao,
      pacienteNome,
      pacienteCarteirinha: nroCarteira || nroInscricao,
      guiaNumero,
      motivoGlosa,
      valorGlosado: valorGlosado > 0 ? valorGlosado : undefined,
      dadosExtras: {
        formato: 'geap_portal',
        valorInformado,
        valorCalculado,
        valorGlosado,
        ehGlosado,
        nroJustificativa,
        nroInscricao,
        existeGlosas,
        dtaQuitada,
      },
    });
  }
  
  return procedimentos;
}

/**
 * Parse GEAP value format (comma as decimal separator)
 */
function parseValorGEAP(value: unknown): number {
  const str = getTextValue(value);
  if (!str) return 0;
  // GEAP uses comma as decimal separator
  return parseFloat(str.replace('.', '').replace(',', '.')) || 0;
}

/**
 * Parse GEAP date format (DD/MM/YYYY or MM/DD/YYYY)
 */
function parseDataGEAP(dateStr: string): Date | undefined {
  if (!dateStr) return undefined;
  
  // Try DD/MM/YYYY format first
  const parts = dateStr.split('/');
  if (parts.length !== 3) return undefined;
  
  const [part1, part2, year] = parts.map(Number);
  
  // If first part > 12, it's DD/MM/YYYY
  if (part1 > 12) {
    return new Date(year, part2 - 1, part1);
  }
  // If second part > 12, it's MM/DD/YYYY
  if (part2 > 12) {
    return new Date(year, part1 - 1, part2);
  }
  // Assume DD/MM/YYYY (Brazilian format)
  return new Date(year, part2 - 1, part1);
}


/**
 * Extrai rapidamente todos os códigos de prestadores executantes de um XML
 * Útil para identificar o estabelecimento antes da importação completa
 * Retorna um array de códigos únicos encontrados no XML
 */
export async function extractPrestadoresFromXML(xmlContent: string): Promise<string[]> {
  try {
    const parser = new xml2js.Parser({
      explicitArray: false,
      ignoreAttrs: true,
      tagNameProcessors: [xml2js.processors.stripPrefix],
    });

    const result = await parser.parseStringPromise(xmlContent);
    const prestadores = new Set<string>();

    // Função recursiva para buscar codigoPrestadorNaOperadora em toda a estrutura
    const findPrestadores = (obj: unknown): void => {
      if (!obj || typeof obj !== "object") return;

      const record = obj as Record<string, unknown>;

      // Verificar se este objeto tem codigoPrestadorNaOperadora
      if (record["codigoPrestadorNaOperadora"]) {
        const codigo = getTextValue(record["codigoPrestadorNaOperadora"]);
        if (codigo) prestadores.add(codigo);
      }

      // Buscar em contratadoExecutante
      if (record["contratadoExecutante"]) {
        const contratado = record["contratadoExecutante"] as Record<string, unknown>;
        if (contratado["codigoPrestadorNaOperadora"]) {
          const codigo = getTextValue(contratado["codigoPrestadorNaOperadora"]);
          if (codigo) prestadores.add(codigo);
        }
      }

      // Buscar em dadosExecutante -> contratadoExecutante
      if (record["dadosExecutante"]) {
        const dadosExec = record["dadosExecutante"] as Record<string, unknown>;
        if (dadosExec["contratadoExecutante"]) {
          const contratado = dadosExec["contratadoExecutante"] as Record<string, unknown>;
          if (contratado["codigoPrestadorNaOperadora"]) {
            const codigo = getTextValue(contratado["codigoPrestadorNaOperadora"]);
            if (codigo) prestadores.add(codigo);
          }
        }
      }

      // Recursivamente buscar em todos os filhos
      for (const key of Object.keys(record)) {
        const value = record[key];
        if (Array.isArray(value)) {
          for (const item of value) {
            findPrestadores(item);
          }
        } else if (typeof value === "object") {
          findPrestadores(value);
        }
      }
    }

    findPrestadores(result);

    return Array.from(prestadores);
  } catch (error) {
    console.error("[Parser] Erro ao extrair prestadores do XML:", error);
    return [];
  }
}

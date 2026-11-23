import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns, getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  validarGuia: vi.fn(),
  contexto: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  popular: vi.fn(),
  scope: {
    exigirAcessoFabrica: vi.fn(),
    exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(),
    autorizarLoteHospitalar: vi.fn(),
  },
}));
vi.mock("./db", async (original) => ({ ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb, getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({ ...mocks.scope, ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001 }));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/esteiraAmbulatorialService", () => ({
  carregarContextoRegrasConvenioAmbulatorial: mocks.contexto, validarGuiaAmbulatorial: mocks.validarGuia,
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml, confirmarArquivoXmlFabrica: mocks.confirmarXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({ popularDeXmlTissArquivoRestrito: mocks.popular }));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { arquivos, faturamentoTiss, xmlItensAuditoriaTiss, fabricaContas, fabricaErrosConta, fabricaHistoricoFluxo, contasConvenioResumo, contasConvenioItens, convenios, convenioCalendarioFechamento, credenciaisPortais, estabelecimentos, convenioEstabelecimentoPrestador } from "../drizzle/schema";

import { ACAO_APROVACAO_EXTERNA, ansConvenioAutorizado, aprovacaoExternaVigente, evidenciaAprovacaoExterna, ipasgoAcima800Sql, protocoloExternoReal, revisaoDocumentalExterna, valorRegraAuditoria, versaoContaExterna } from "./fabricaAuditoriaExternaAmbulatorial";
import { fabricaTipoAtendimentoEnum } from "../drizzle/schema";
import { tiposNoEscopoAtendimento, mesmoTipoReimportacaoAmbulatorialPS } from "../shared/fabricaEscopoAtendimento";

const usuario = { id: 71, role: "user", name: "Faturista sintético", email: "factory161@example.test" };
const caller = (role = "user") => fabricaFaturamentoRouter.createCaller({ user: { ...usuario, role }, req: {}, res: {} } as any);
const identidade = { hospitalEstabelecimentoId: 3, convenioId: 55, numeroLote: "MESMO|LOTE", competencia: "2026/10", arquivoXmlFinalId: 100 };
const perfil = { cargoSetor: "Faturista", setoresPermitidos: ["faturamento"], hospitaisPermitidos: [3], verRelatoriosGerenciais: false };

function conta(id: number, extras: any = {}) {
  return {
    id, hospitalEstabelecimentoId: 3, convenioId: 55, convenioNome: "CONVÊNIO A", numeroGuia: `GUIA-${id}`,
    numeroLote: identidade.numeroLote, tipoAtendimento: "ambulatorio_sadt", dataEntrada: "2026-10-15",
    setorAtual: "faturamento", statusSetor: "concluido", statusAuditoriaRegras: "conforme", totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 90, arquivoXmlFinalId: 100, contaConvenioResumoId: 1000 + id,
    nomePaciente: "PACIENTE SINTÉTICO", valorFaturadoInicial: "25.00", valorFaturadoFinal: "25.00",
    entradaSetorAtualEm: new Date("2026-10-15T12:00:00Z"), updatedAt: new Date("2026-10-15T12:00:00Z"),
    ...extras,
  };
}
function resumo(c: any, extras: any = {}) {
  return { id: c.contaConvenioResumoId, estabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId,
    numeroConta: c.numeroGuia, numeroLote: c.numeroLote, competencia: "2026/10", origem: "XML", arquivoHospitalId: c.arquivoXmlFinalId, ...extras };
}
function divergente(id: number, extras: any = {}) {
  return conta(id, { statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 1, statusSetor: "devolvido_erro", ...extras });
}
function expectedSnapshots(contas: any[]) {
  return contas.map(c => ({ contaId: c.id, arquivoXmlFinalId: c.arquivoXmlFinalId,
    contaConvenioResumoId: c.contaConvenioResumoId, updatedAt: c.updatedAt.toISOString() }));
}
const campos: Record<string, string> = {
  arquivo_id: "arquivoId", estabelecimento_id: "estabelecimentoId",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId", convenio_id: "convenioId", numero_guia: "numeroGuia",
  numero_lote: "numeroLote", arquivo_xml_final_id: "arquivoXmlFinalId", conta_convenio_resumo_id: "contaConvenioResumoId",
  tipo_atendimento: "tipoAtendimento", setor_atual: "setorAtual", status_setor: "statusSetor", status_auditoria_regras: "statusAuditoriaRegras",
  total_divergencias_regras: "totalDivergenciasRegras", updated_at: "updatedAt", fabrica_conta_id: "fabricaContaId",
};
const dialect = new MySqlDialect();
function corresponde(row: any, condition: any) {
  const { sql, params } = dialect.sqlToQuery(condition);
  const regex = /`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi;
  let index = 0;
  for (const match of sql.matchAll(regex)) {
    const quantidade = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + quantidade);
    index += quantidade;
    const mapping = new Map([fabricaContas,convenios,credenciaisPortais].flatMap(t=>Object.entries(getTableColumns(t)).map(([key,col])=>[col.name,key])));
    const value = row[campos[match[1]] || mapping.get(match[1]) || match[1]];
    const normalizar = (v: any) => v instanceof Date ? v.toISOString().slice(0, 19).replace("T", " ")
      : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v) ? v.slice(0, 19).replace("T", " ") : v;
    if (!valores.some(v => normalizar(v) === normalizar(value))) {
      if (!sql.includes(" or ") || !["numero_guia", "numero_conta_hospital", "numero_atendimento"].includes(match[1])) return false;
    }
  }
  const mapping = new Map([fabricaContas,convenios,credenciaisPortais].flatMap(t=>Object.entries(getTableColumns(t)).map(([key,col])=>[col.name,key])));
  for (const m of sql.matchAll(/`[^`]+`\.`([^`]+)` is null/gi)) if (!sql.includes(" or ") && row[mapping.get(m[1]) || m[1]] != null) return false;
  if (index !== params.length) throw new Error(`Condição não reconhecida no mock: ${sql}`);
  return true;
}

/** Conexão externa recusa queries de recursos; estado só é publicado no commit. */
function banco(contas: any[], options: { snapshots?: any[]; erroHistorico?: boolean; failCommit?: boolean; stale?: boolean; perfil?: any; falharSatelite?: boolean; historico?: any[]; itens?: any[]; credentials?: any[]; concurrent?: boolean; readbackWrong?: boolean; zeroHistory?: boolean } = {}) {
  let estado = { contas: structuredClone(contas), snapshots: structuredClone(options.snapshots || contas.map(c => resumo(c))),
    arquivos: [] as any[], financeiros: [] as any[], satelite: [] as any[],
    erros: contas.map(c => ({ fabricaContaId: c.id, hospitalEstabelecimentoId: c.hospitalEstabelecimentoId, convenioId: c.convenioId, corrigido: "nao" })), historico: structuredClone(options.historico || []) as any[], itens: structuredClone(options.itens || []) as any[] };
  const consultas: { tabela: string; sql: string; params: any[]; lock: string }[] = [];
  const escritas: { tabela: string; valores: any }[] = [];
  const commits = vi.fn();
  const rollbacks = vi.fn();
  let nextId = 2000;
  const execute = vi.fn(async () => [[{ observacao: JSON.stringify(options.perfil || perfil) }], []]);
  const outer = {
    execute,
    select: vi.fn(() => { throw new Error("Select de recurso fora da transação"); }),
    update: vi.fn(() => { throw new Error("Update fora da transação"); }),
    insert: vi.fn(() => { throw new Error("Histórico fora da transação"); }),
    transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => {
      const pendente = structuredClone(estado);
      function rows(table: any) {
        return table === arquivos ? pendente.arquivos : table === faturamentoTiss ? pendente.financeiros : table === xmlItensAuditoriaTiss ? pendente.satelite : table === fabricaContas ? pendente.contas : table === contasConvenioResumo ? pendente.snapshots : table === fabricaHistoricoFluxo ? pendente.historico : table === contasConvenioItens ? pendente.itens : table === fabricaErrosConta ? pendente.erros : table === convenioEstabelecimentoPrestador ? [{ estabelecimentoId: 3, convenioId: 55, tipoPrestador: "proprio", ativo: "sim", codigoPrestador: "SINTETICO" }] : table === convenios ? [{id:55,estabelecimentoId:3,registroAns:"417548",nome:"FUNDO SINTETICO",ativo:"sim"}] : table === credenciaisPortais ? options.credentials || [] : [];
      }
      const tx = {
        execute,
        select: () => ({ from: (table: any) => {
          let condition: any, max = Infinity;
          const q: any = { where: (c: any) => { condition = c; return q; }, limit: (n: number) => { max = n; return q; },
            for: (lock: string) => { consultas.push({ tabela: getTableName(table), ...dialect.sqlToQuery(condition), lock }); return q; },
            then: (ok: any, fail: any) => Promise.resolve(structuredClone(rows(table).filter(r => corresponde(r, condition)).slice(0, max))).then(ok, fail) };
          return q;
        } }),
        delete: (table: any) => ({ where: async (condition: any) => {
          const target = rows(table), kept = target.filter(r => !corresponde(r, condition));
          target.splice(0, target.length, ...kept);
        } }),
        update: (table: any) => ({ set: (values: any) => ({ where: async (condition: any) => {
          escritas.push({ tabela: getTableName(table), valores: structuredClone(values) });
          if (table === fabricaContas && options.stale) return [{ affectedRows: 0 }];
          if (table === fabricaContas && options.concurrent) pendente.contas[0].setorAtual="recepcao";
          const encontrados = rows(table).filter(r => corresponde(r, condition));
          encontrados.forEach(row => Object.assign(row, values));
          if (table === fabricaContas && options.readbackWrong) encontrados.forEach(row => row.statusSetor="devolvido_erro");
          return [{ affectedRows: encontrados.length }];
        } }) }),
        insert: (table: any) => ({ values: async (values: any) => {
          escritas.push({ tabela: getTableName(table), valores: structuredClone(values) });
          if (table === xmlItensAuditoriaTiss && options.falharSatelite) throw new Error("SATELLITE_INSERT_FAIL");
          if (table === fabricaHistoricoFluxo && options.zeroHistory) return [{insertId:0,affectedRows:0}];
          if (table === fabricaHistoricoFluxo && options.erroHistorico) throw new Error("Falha sintética de histórico");
          const id = ++nextId;
          const lista = Array.isArray(values) ? values : [values];
          if (table === arquivos) pendente.arquivos.push(...lista);
          if (table === faturamentoTiss) pendente.financeiros.push(...lista);
          if (table === xmlItensAuditoriaTiss) pendente.satelite.push(...lista);
          if (table === fabricaContas) pendente.contas.push(...lista.map(v => ({ id, updatedAt: new Date(), ...v })));
          if (table === contasConvenioItens) pendente.itens.push(...lista);
          if (table === contasConvenioResumo) pendente.snapshots.push(...lista.map(v => ({ id, ...v })));
          if (table === fabricaHistoricoFluxo) pendente.historico.push(...lista);
          if (table === fabricaErrosConta) pendente.erros.push(...lista);
          return [{ insertId: id, affectedRows: lista.length }];
        } }),
      };
      try {
        const result = await fn(tx);
        if (options.failCommit) throw new Error("COMMIT_INDETERMINADO");
        estado = pendente;
        commits();
        return result;
      } catch (e) { rollbacks(); throw e; }
    }),
  };
  let arquivoIdFixture = 199;
  mocks.criarXml.mockImplementation(async (tx: any) => {
    const id = ++arquivoIdFixture;
    await tx.insert(arquivos).values({ id, estabelecimentoId: 3, convenioId: 55 });
    return id;
  });
  mocks.getDb.mockResolvedValue(outer);
  return { outer, consultas, escritas, commits, rollbacks, estado: () => estado };
}
const importInput = { hospitalEstabelecimentoId: 3, convenioId: 55, nomeArquivo: "synthetic.xml", numeroLoteManual: identidade.numeroLote,
  conteudoBase64: Buffer.from("<synthetic/>").toString("base64"), enviarDiretoSeConforme: false };
const validacaoConforme = { statusAuditoriaRegras: "conforme", totalDivergencias: 0, scoreRisco: 0, erros: [], divergenciasPadrao: [], resumoMotivoRetorno: null };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
  mocks.getConvenioById.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome: `CONVÊNIO ${id}`, registroAns: "123456", ativo: "sim" }));
  mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
  mocks.scope.exigirHospitalProprietario.mockImplementation(async (_u, hospital) => {
    if (hospital !== 3) throw new TRPCError({ code: "FORBIDDEN", message: "Hospital sintético não autorizado" });
  });
  mocks.scope.resolverHospitaisAutorizados.mockImplementation(async (_u, hospital) => {
    if (hospital != null && hospital !== 3 && hospital !== 2160001) throw new TRPCError({ code: "FORBIDDEN", message: "Hospital sintético não autorizado" });
    return [3];
  });
  mocks.scope.autorizarLoteHospitalar.mockImplementation(async (_u, contas) => {
    if (contas.some((c: any) => c.hospitalEstabelecimentoId !== 3)) throw new TRPCError({ code: "FORBIDDEN" });
  });
  mocks.parseXML.mockResolvedValue({ success: true, procedimentos: [{ codigo: "40304361", quantidade: 1, valorUnitario: 25, valorTotal: 25,
    guiaNumero: "GUIA-1", pacienteNome: "PACIENTE SINTÉTICO", pacienteCarteirinha: "SINTETICA", dataExecucao: new Date("2026-10-15T12:00:00Z"), codigoPrestadorExecutante: "SINTETICO" }] });
  mocks.contexto.mockResolvedValue({});
  mocks.validarGuia.mockResolvedValue(validacaoConforme);
  mocks.criarXml.mockResolvedValue(200);
  mocks.confirmarXml.mockResolvedValue(undefined);
  mocks.popular.mockResolvedValue({ inseridos: 1 });
});


const manual = { confirmacaoEnvioExterno: true, metodoEnvioConvenio: "manual" as const, protocoloEnvio: "EXT-SYN-778899" };
const dadosManual = { confirmacaoEnvioExterno: true, metodoEnvio: "manual" as const, protocoloEnvio: "EXT-SYN-778899" };
const externo = { ...perfil, setoresPermitidos: ["auditoria_externa", "limpeza_prontuario", "faturamento"] };
function ipasgo(nome = "FUNDO ESTADUAL CADASTRO LOCAL") { mocks.getConvenioById.mockImplementation(async (id: number) => ({ id, estabelecimentoId: 3, nome, registroAns: "417548", ativo: "sim" })); }
function procs(v: (number|string)[], ans?: string, guia = "GUIA-1") { return v.map(valorTotal => ({ codigo: "40304361", quantidade: 1, valorUnitario: Number(valorTotal), valorTotal, guiaNumero: guia, pacienteNome: "SINTETICO", dataExecucao: "2026-10-15", codigoPrestadorExecutante: "SINTETICO", registroANS: ans })); }
function contaI(extras: any = {}) { return conta(1, { convenioNome: "", valorFaturadoFinal: "1200.00", ...extras }); }
function docDb(c: any, snap = resumo(c), itens: any[] = []) {
  return { select:()=>({from:(table:any)=>{const rows=table===contasConvenioResumo?[snap]:table===contasConvenioItens?itens:[];const q:any={where:()=>q,for:()=>q,then:(ok:any,fail:any)=>Promise.resolve(rows).then(ok,fail)};return q;}}) };
}
async function token(c: any, snap = resumo(c), itens: any[] = []) { return versaoContaExterna(c, await revisaoDocumentalExterna(docDb(c,snap,itens),c)); }
async function selecao(cs: any[]) { return Promise.all(cs.map(async c=>({id:c.id,expectedVersion:await token(c)}))); }
async function prova(c: any, snap=resumo(c), itens: any[] = []) {
  const doc=await revisaoDocumentalExterna(docDb(c,snap,itens),c);
  return {fabricaContaId:c.id,hospitalEstabelecimentoId:c.hospitalEstabelecimentoId,setorOrigem:"auditoria_externa",setorDestino:"auditoria_externa",acao:ACAO_APROVACAO_EXTERNA,usuarioId:71,usuarioNome:usuario.name,dataSaidaSetor:"2026-10-15 12:00:00",observacao:evidenciaAprovacaoExterna(c,doc,71,usuario.name,"Maria Auditora Individual")};
}

// Contraprovas C01–C19 passam agora SOMENTE quando a corretiva bloqueia o defeito.
describe("PR228 corretiva — identidade, precisão e importação sem envio falso",()=>{
 it("C01 retida não recebe protocolo/data/método/histórico de envio e retorno é honesto",async()=>{
  const b=banco([]);ipasgo();mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([850],"417548")});
  const r=await caller().importarLoteAmbulatorialXml({...importInput,enviarDiretoSeConforme:true});const c=b.estado().contas[0];
  expect(c).toMatchObject({setorAtual:"auditoria_externa",statusSetor:"fila",protocoloEnvioConvenio:null,dataEnvioConvenio:null,metodoEnvioConvenio:null});
  expect(b.estado().historico.some(h=>h.acao==="enviado_convenio")).toBe(false);expect(r).toMatchObject({enviadoDiretoConvenio:false,guiasEnviadas:0,guiasRetidasAuditoriaExterna:1,protocoloEnvio:null});expect(r.mensagem).toContain("não transmitiu XML");
 });
 it("C02 ANS canônico sem marca retém e C17 outro ANS com marca não retém",async()=>{
  ipasgo();let b=banco([]);mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([850],"417548")});await caller().importarLoteAmbulatorialXml(importInput);expect(b.estado().contas[0].setorAtual).toBe("auditoria_externa");
  mocks.getConvenioById.mockResolvedValue({id:55,estabelecimentoId:3,nome:"NAO IPASGO",registroAns:"123456",ativo:"sim"});b=banco([]);mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([850],"123456")});await caller().importarLoteAmbulatorialXml(importInput);expect(b.estado().contas[0].setorAtual).toBe("faturamento");
 });
 it.each([["800.00",false],["800.01",true]])("limiar exato %s",async(v,retida)=>{const b=banco([]);ipasgo();mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([v])});await caller().importarLoteAmbulatorialXml(importInput);expect(b.estado().contas[0].setorAtual).toBe(retida?"auditoria_externa":"faturamento");});
 it("C03 4.12 + 774.69 + 21.19 = 800 exatos não retém",async()=>{const b=banco([]);ipasgo();mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([4.12,774.69,21.19])});await caller().importarLoteAmbulatorialXml(importInput);expect(b.estado().contas[0]).toMatchObject({valorFaturadoFinal:"800.00",setorAtual:"faturamento"});});
 it("lote misto envia somente <=800 com confirmação real, retida nunca tem envio",async()=>{const b=banco([]);ipasgo();mocks.parseXML.mockResolvedValue({success:true,procedimentos:[...procs([800]),...procs([800.01],undefined,"GUIA-2")]});const r=await caller().importarLoteAmbulatorialXml({...importInput,...manual,enviarDiretoSeConforme:true});expect(r).toMatchObject({guiasEnviadas:1,guiasRetidasAuditoriaExterna:1,enviadoDiretoConvenio:false});expect(b.estado().contas.map(c=>[c.setorAtual,c.protocoloEnvioConvenio])).toEqual([["enviado_convenio",manual.protocoloEnvio],["auditoria_externa",null]]);expect(b.estado().historico.filter(h=>h.acao==="enviado_convenio")).toHaveLength(1);});
 it("reimportar invalida aprovação e limpa vestígios de envio falsos",async()=>{ipasgo();const c=contaI({auditorExternoNome:"Maria Auditora Individual",protocoloEnvioConvenio:"PROT-AMB-FAKE",dataEnvioConvenio:"2026-10-15 12:00:00",metodoEnvioConvenio:"rpa_portal"});const b=banco([c],{historico:[await prova(c)]});mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([900])});await caller().importarLoteAmbulatorialXml({...importInput,enviarDiretoSeConforme:true});expect(b.estado().contas[0]).toMatchObject({setorAtual:"auditoria_externa",auditorExternoNome:null,protocoloEnvioConvenio:null,dataEnvioConvenio:null,metodoEnvioConvenio:null});});
 it("cadastro/credencial ANS incoerente e ANS ausente >800 não fazem fallback",async()=>{ipasgo();let b=banco([],{credentials:[{convenioId:55,estabelecimentoId:3,registroAns:"123456",ativo:"sim"}]});mocks.parseXML.mockResolvedValue({success:true,procedimentos:procs([900])});await expect(caller().importarLoteAmbulatorialXml(importInput)).rejects.toThrow(/incoerente/);expect(b.estado().contas).toEqual([]);mocks.getConvenioById.mockResolvedValue({id:55,estabelecimentoId:3,nome:"IPASGO",registroAns:null});b=banco([]);await expect(caller().importarLoteAmbulatorialXml(importInput)).rejects.toThrow(/ANS/);expect(b.estado().contas).toEqual([]);});
 it("final zero é autoritativo e não usa inicial de 1200",async()=>{ipasgo();const c=contaI({valorFaturadoFinal:"0.00",valorFaturadoInicial:"1200.00"});const b=banco([c]);expect(valorRegraAuditoria(c)).toBe("0.00");await caller().liberarLoteAmbulatorialEnvio({...identidade,...manual});expect(b.estado().contas[0].setorAtual).toBe("enviado_convenio");});
});

describe("PR228 corretiva — aprovação concluída, atribuída e snapshot vigente",()=>{
 it.each(["fila","em_andamento","concluido"])("C04 setor externo/%s sem evidência não envia",async(status)=>{ipasgo();const c=contaI({setorAtual:"auditoria_externa",statusSetor:status});const b=banco([c],{perfil:externo});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"enviado_convenio",dadosEnvioConvenio:dadosManual})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);expect(b.rollbacks).toHaveBeenCalledOnce();});
 it("C05 mera entrada histórica/XML e C06 nome ausente nunca liberam",async()=>{ipasgo();const c=contaI();const b=banco([c],{historico:[{fabricaContaId:1,hospitalEstabelecimentoId:3,acao:"xml_importado",setorDestino:"auditoria_externa"}]});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"limpeza_prontuario"})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);});
 it("aprovação explícita atribuída ao operador gera evidência e permite limpeza depois",async()=>{ipasgo();const c=contaI({setorAtual:"auditoria_externa",statusSetor:"em_andamento",responsavelAtualId:71,responsavelAtualNome:usuario.name});const b=banco([c],{perfil:externo});await caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"auditoria_externa",statusDestino:"concluido",confirmacaoAuditoriaExterna:true,auditorExternoNome:"Maria Auditora Individual"});expect(b.estado().historico[0]).toMatchObject({acao:ACAO_APROVACAO_EXTERNA,usuarioId:71,setorOrigem:"auditoria_externa",setorDestino:"auditoria_externa"});const atual=b.estado().contas[0];await caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([atual]),setorDestino:"limpeza_prontuario"});expect(b.estado().contas[0].setorAtual).toBe("limpeza_prontuario");});
 it.each(["Auditor IPASGO","Auditor Externo","",null])("rejeita auditor genérico %s mesmo com confirmação",async(nome)=>{ipasgo();const c=contaI({setorAtual:"auditoria_externa",statusSetor:"em_andamento",responsavelAtualId:71});const b=banco([c],{perfil:externo});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"auditoria_externa",statusDestino:"concluido",confirmacaoAuditoriaExterna:true,auditorExternoNome:nome})).rejects.toThrow(/individual/);expect(b.escritas).toEqual([]);});
 it("nome sem confirmação não grava aprovação; atribuição de outro operador rejeitada",async()=>{ipasgo();let c=contaI({setorAtual:"auditoria_externa",statusSetor:"em_andamento",responsavelAtualId:71});let b=banco([c],{perfil:externo});await caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"auditoria_externa",statusDestino:"concluido",auditorExternoNome:"Maria Auditora Individual"});expect(b.estado().historico[0].acao).toBe("encaminhado");c=contaI({setorAtual:"auditoria_externa",statusSetor:"em_andamento",responsavelAtualId:72});b=banco([c],{perfil:externo});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"auditoria_externa",statusDestino:"concluido",confirmacaoAuditoriaExterna:true,auditorExternoNome:"Maria Auditora Individual"})).rejects.toThrow(/atribuída/);expect(b.escritas).toEqual([]);});
 it.each(["snapshot","itens","hospital","operador","revisao"])("evidência antiga/incoerente %s não permite liberação",async(tipo)=>{ipasgo();const c=contaI({auditorExternoNome:"Maria Auditora Individual"});const h=await prova(c);const snap=resumo(c);let itens:any[]=[];if(tipo==="snapshot")snap.valorTotal="1200.01";if(tipo==="itens")itens=[{origem:"XML",estabelecimentoId:3,convenioId:55,numeroConta:c.numeroGuia,numeroLote:c.numeroLote,arquivoId:100,competencia:"2026/10",valorTotal:"1200.01"}];if(tipo==="hospital")h.hospitalEstabelecimentoId=4;if(tipo==="operador")h.usuarioId=72;if(tipo==="revisao")h.observacao=h.observacao.replace('"aprovada"','"rejeitada"');const b=banco([c],{snapshots:[snap],itens,historico:[h]});await expect(caller().liberarLoteAmbulatorialEnvio({...identidade,...manual})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);});
 it("C11 liberar lote exige prova e aceita prova vigente",async()=>{ipasgo();const c=contaI({auditorExternoNome:"Maria Auditora Individual"});let b=banco([c]);await expect(caller().liberarLoteAmbulatorialEnvio({...identidade,...manual})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);b=banco([c],{historico:[await prova(c)]});await caller().liberarLoteAmbulatorialEnvio({...identidade,...manual});expect(b.estado().contas[0].setorAtual).toBe("enviado_convenio");});
 it("C12 justificar com envio não equivale a externa; justificar sem envio preservado",async()=>{ipasgo();const c=divergente(1,{valorFaturadoFinal:"1200.00",setorAtual:"auditoria_externa",statusSetor:"em_andamento"});const b=banco([c],{perfil:externo});await expect(caller().justificarELiberarGuiasAmbulatoriais({contaIds:[1],expectedSnapshots:expectedSnapshots([c]),justificativa:"Revisão sintética",enviarAoConvenioAgora:true,...manual})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);await caller().justificarELiberarGuiasAmbulatoriais({contaIds:[1],expectedSnapshots:expectedSnapshots([c]),justificativa:"Revisão sintética",enviarAoConvenioAgora:false});expect(b.estado().contas[0]).toMatchObject({statusAuditoriaRegras:"revisado",auditorExternoNome:null,setorAtual:"auditoria_externa"});});
 it("irmã IPASGO >800 bloqueia justificativa/envio de guia permitida antes da escrita",async()=>{ipasgo();const c=divergente(1),irma=conta(2,{valorFaturadoFinal:"1200.00"});const b=banco([c,irma]);await expect(caller().justificarELiberarGuiasAmbulatoriais({contaIds:[1],expectedSnapshots:expectedSnapshots([c]),justificativa:"Revisão sintética",...manual})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);});
});

describe("PR228 corretiva — TX, CAS, readback e controles de permissão",()=>{
 it("C07 lote todo validado antes da primeira escrita",async()=>{ipasgo();const cs=[conta(1),conta(2,{valorFaturadoFinal:"1200.00"})];const b=banco(cs);await expect(caller().transicionarSetor({contaIds:[1,2],contasEsperadas:await selecao(cs),setorDestino:"limpeza_prontuario"})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);expect(b.estado().contas.map(c=>c.setorAtual)).toEqual(["faturamento","faturamento"]);});
 it.each(["zero","historico","concurrente","readback","historico_zero"])("C08–C10 %s causa rollback, sem sucesso/histórico fantasma",async(tipo)=>{const c=conta(1);const b=banco([c],{stale:tipo==="zero",erroHistorico:tipo==="historico",concurrent:tipo==="concurrente",readbackWrong:tipo==="readback",zeroHistory:tipo==="historico_zero"});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"limpeza_prontuario"})).rejects.toThrow();expect(b.estado().contas[0].setorAtual).toBe("faturamento");expect(b.estado().historico).toEqual([]);expect(b.rollbacks).toHaveBeenCalledOnce();expect(b.commits).not.toHaveBeenCalled();expect(b.consultas.filter(q=>q.tabela==="fabrica_contas").every(q=>q.lock==="update")).toBe(true);});
 it.each([[],[{id:99,expectedVersion:"x"}],[{id:1,expectedVersion:"x"},{id:1,expectedVersion:"x"}],undefined])("exige correspondência completa das versões %j",async(expected)=>{const c=conta(1);const b=banco([c]);await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:expected,setorDestino:"auditoria_interna"})).rejects.toMatchObject({code:"BAD_REQUEST"});expect(b.escritas).toEqual([]);});
 it("snapshot mutado dentro do mesmo segundo invalida token apresentado",async()=>{const c=conta(1);const b=banco([c],{snapshots:[resumo(c,{valorTotal:"25.01"})]});await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"auditoria_interna"})).rejects.toMatchObject({code:"CONFLICT"});expect(b.escritas).toEqual([]);});
 it("C14 hospitalar não sofre gate ambulatorial nem exige versões",async()=>{const c=contaI({tipoAtendimento:"internacao"});const b=banco([c]);await caller().transicionarSetor({contaIds:[1],setorDestino:"enviado_convenio"});expect(b.estado().contas[0].setorAtual).toBe("enviado_convenio");expect(b.outer.transaction).toHaveBeenCalledOnce();});
 it("C15 outro hospital e C16 perfil sem setor negados antes de escrita",async()=>{let c=contaI({hospitalEstabelecimentoId:4});let b=banco([c]);await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"limpeza_prontuario"})).rejects.toMatchObject({code:"FORBIDDEN"});expect(b.escritas).toEqual([]);c=contaI({setorAtual:"auditoria_externa"});b=banco([c]);await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"limpeza_prontuario"})).rejects.toMatchObject({code:"FORBIDDEN"});expect(b.escritas).toEqual([]);});
});

describe("PR228 corretiva — protocolos, filtro e KPI",()=>{
 it.each(["", "PROT-SAF-3-123", "PROT-AMB-3-123", "PROT-SADT-3-123", "pendente", "0000", "Auditor IPASGO", "teste"])("protocolo placeholder %s rejeitado",async(p)=>{const b=banco([conta(1)]);await expect(caller().liberarLoteAmbulatorialEnvio({...identidade,...manual,protocoloEnvio:p})).rejects.toThrow();expect(b.escritas).toEqual([]);});
 it.each([{confirmacaoEnvioExterno:false},{metodoEnvioConvenio:"rpa_portal" as const},{metodoEnvioConvenio:"webservice_tiss" as const}])("sem declaração manual explícita %j não registra envio",async(extra)=>{const b=banco([conta(1)]);await expect(caller().liberarLoteAmbulatorialEnvio({...identidade,...manual,...extra})).rejects.toThrow(/não transmite/);expect(b.escritas).toEqual([]);});
 it("transição manual exige true, protocolo real, método e conformidade",async()=>{const c=conta(1);const b=banco([c]);await expect(caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"enviado_convenio",dadosEnvioConvenio:{...dadosManual,confirmacaoEnvioExterno:false}})).rejects.toThrow(/Confirme/);expect(b.escritas).toEqual([]);await caller().transicionarSetor({contaIds:[1],contasEsperadas:await selecao([c]),setorDestino:"enviado_convenio",dadosEnvioConvenio:dadosManual});expect(b.estado().contas[0].protocoloEnvioConvenio).toBe(dadosManual.protocoloEnvio);});
 it("C18 filtro usa identidade canônica e tipo, não nome; C19 KPI tipado exposto",async()=>{const b=banco([]);b.outer.select=vi.fn(()=>({from:()=>{const q:any={where:()=>q,then:(ok:any,fail:any)=>Promise.resolve([]).then(ok,fail)};return q;}})) as any;b.outer.execute.mockResolvedValue([[],[]]);await caller("admin").listarContas({apenasIpasgoAcima800:false});await caller("admin").listarContas({apenasIpasgoAcima800:true});const queries=b.outer.execute.mock.calls.map(([q]:any)=>dialect.sqlToQuery(q)).filter((q:any)=>q.sql.includes("fc.*"));expect(queries).toHaveLength(2);expect(queries[1].sql).toContain("417548");expect(queries[1].sql).toContain("pronto_socorro");expect(queries[1].sql).toContain("> 800");expect(queries[1]).not.toEqual(queries[0]);expect(queries[1].sql).not.toContain("LIKE '%IPASGO%'");b.outer.execute.mockResolvedValue([[{setor:"auditoria_externa",totalContas:1,ipasgoAcima800:1,valorTotal:850}],[]]);const r=await caller("admin").resumoSetores({escopoAtendimento:"todos"});expect(r.porSetor.auditoria_externa.ipasgoAcima800).toBe(1);expect(r.porSetor.faturamento.ipasgoAcima800).toBe(0);});
});

function leituraDto(c: any, historico: any[] = [], snap = resumo(c)) {
  const raw = Object.fromEntries(Object.entries(getTableColumns(fabricaContas)).map(([key,col]) => [col.name,c[key] ?? null]));
  const db:any = { select:()=>({from:(table:any)=>{const rows=table===contasConvenioResumo?[snap]:table===fabricaHistoricoFluxo?historico:table===convenios?[{id:55,estabelecimentoId:3,registroAns:"417548",nome:"FUNDO SINTETICO"}]:[];const q:any={where:()=>q,orderBy:()=>q,then:(ok:any,fail:any)=>Promise.resolve(rows).then(ok,fail)};return q;}}),execute:vi.fn(async(q:any)=>{const query=dialect.sqlToQuery(q);return query.sql.includes("fc.*")?[[raw],[]]:[[],[]];}) };
  mocks.getDb.mockResolvedValue(db);return db;
}
describe("PR228 corretiva — DTO de capacidades e controle do snapshot selecionado",()=>{
 it("listagem e detalhe expõem decimal e gate false sem prova",async()=>{
  ipasgo();const c=contaI({auditorExternoNome:"Maria Auditora Individual"});leituraDto(c);
  const l=await caller("admin").listarContas({escopoAtendimento:"ambulatorial_ps"});const row=l.contas[0];
  expect(row).toMatchObject({exigeAuditoriaExterna:true,valorRegraAuditoria:"1200.00",podeLiberarAuditoriaExterna:false,podeRegistrarEnvio:false,expectedVersion:await token(c)});
  const d=await caller("admin").obterPorNumeroConta({numeroConta:c.numeroGuia,estabelecimentoId:3});expect(d).toMatchObject({exigeAuditoriaExterna:true,valorRegraAuditoria:"1200.00",podeRegistrarEnvio:false});
 });
 it("prova corrente torna gate true no DTO, mutação snapshot torna false e troca token",async()=>{
  ipasgo();const c=contaI({auditorExternoNome:"Maria Auditora Individual"});const h=await prova(c);leituraDto(c,[h]);
  const l=await caller("admin").listarContas({});expect(l.contas[0]).toMatchObject({podeLiberarAuditoriaExterna:true,podeRegistrarEnvio:true});
  leituraDto(c,[h],resumo(c,{valorTotal:"1201.00"}));const mudou=await caller("admin").listarContas({});expect(mudou.contas[0].podeRegistrarEnvio).toBe(false);expect(mudou.contas[0].expectedVersion).not.toBe(l.contas[0].expectedVersion);
 });
 it("credencial local canônica prevalece sobre global legada; ANS inválido nunca é identidade",async()=>{
  mocks.getConvenioById.mockResolvedValue({id:55,estabelecimentoId:3,nome:"FUNDO",registroAns:null});const c=contaI();const credentials=[{convenioId:55,estabelecimentoId:null,registroAns:"123456",ativo:"sim"},{convenioId:55,estabelecimentoId:3,registroAns:"000417548",ativo:"sim"}];
  const db:any={select:()=>({from:()=>{const q:any={where:()=>q,then:(ok:any,fail:any)=>Promise.resolve(credentials).then(ok,fail)};return q;}})};
  expect(await ansConvenioAutorizado(db,71,c)).toBe("417548");credentials[1].registroAns="IPASGO417548";await expect(ansConvenioAutorizado(db,71,c)).rejects.toThrow(/inválido/);
 });
 it("regra e evidência se aplicam igualmente ao Pronto Socorro",async()=>{ipasgo();const c=contaI({tipoAtendimento:"pronto_socorro"});const b=banco([c]);await expect(caller().liberarLoteAmbulatorialEnvio({...identidade,...manual,tipoAtendimento:"pronto_socorro"})).rejects.toThrow(/Auditoria Externa/);expect(b.escritas).toEqual([]);});
});

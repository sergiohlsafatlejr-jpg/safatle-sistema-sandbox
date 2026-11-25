import { beforeEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableName } from "drizzle-orm";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  getConvenioById: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  parseXML: vi.fn(),
  compararContaComPadroes: vi.fn(),
  criarXml: vi.fn(),
  confirmarXml: vi.fn(),
  lerXml: vi.fn(),
  popular: vi.fn(),
  persistirCatalogo: vi.fn(),
  sequencialItem: vi.fn((idx: number) => idx + 1),
  scope: {
    exigirAcessoFabrica: vi.fn(),
    exigirHospitalProprietario: vi.fn(),
    resolverHospitaisAutorizados: vi.fn(),
    autorizarLoteHospitalar: vi.fn(),
  },
}));

vi.mock("./db", async (original) => ({
  ...(await original<typeof import("./db")>()),
  getDb: mocks.getDb,
  getConvenioById: mocks.getConvenioById,
  verificarPermissaoEstabelecimento: mocks.verificarPermissaoEstabelecimento,
}));
vi.mock("./hospitalScope", () => ({
  ...mocks.scope,
  ESTABELECIMENTO_CENTRAL_SAFATLE: 2160001,
}));
vi.mock("./parsers", () => ({ parseXML: mocks.parseXML }));
vi.mock("./services/comparadorPadroes", () => ({
  compararContaComPadroes: mocks.compararContaComPadroes,
  executarComparacaoESalvar: vi.fn(),
}));
vi.mock("./fabricaXmlSeguro", () => ({
  decodificarXmlFabricaBase64: (s: string) => Buffer.from(s, "base64"),
  criarArquivoXmlFabricaProtegido: mocks.criarXml,
  confirmarArquivoXmlFabrica: mocks.confirmarXml,
  lerXmlFabricaProtegido: mocks.lerXml,
}));
vi.mock("./faturamentoUnificadoService", () => ({
  popularDeXmlTissArquivoRestrito: mocks.popular,
}));
vi.mock("./catalogoBrasindiceSimproService", () => ({
  persistirXmlItensAuditoriaTissEmTransacao: mocks.persistirCatalogo,
  sequencialItemTissPorArquivo: mocks.sequencialItem,
}));

import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { hashXmlSadt } from "./fabricaSadtIntegridade";
import {
  calcularValoresItemInternacao,
  manifestoXmlInternacao,
  revisaoLoteInternacao,
  valorEfetivoContaInternacao,
} from "./fabricaInternacaoLoteIntegridade";
import {
  arquivos,
  contasConvenioItens,
  contasConvenioResumo,
  convenios,
  credenciaisPortais,
  fabricaContas,
  fabricaErrosConta,
  fabricaHistoricoFluxo,
  faturamentoTiss,
} from "../drizzle/schema";

const usuario = {
  id: 91,
  role: "admin",
  name: "Operador Internação IPASGO",
  email: "internacao@safatle.test",
};

const caller = () =>
  fabricaFaturamentoRouter.createCaller({ user: usuario, req: {}, res: {} } as any);

const perfilCompleto = {
  cargoSetor: "Faturamento e Limpeza",
  setoresPermitidos: [
    "recepcao",
    "faturamento",
    "auditoria_interna",
    "auditoria_externa",
    "limpeza_prontuario",
    "recursos",
  ],
  hospitaisPermitidos: [3],
  verRelatoriosGerenciais: true,
};

const now = new Date("2026-11-18T08:00:00Z");

function criarContaInternacao(id: number, extras: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroAtendimento: `ATEND-${id}`,
    numeroContaHospital: `30050${id}`,
    numeroGuia: `30050${id}`,
    numeroLote: "88450",
    senhaAutorizacao: `SENHA-${id}`,
    tipoAtendimento: "internacao",
    dataEntrada: "2026-11-01",
    dataAlta: "2026-11-10",
    dataRecebimentoSafatle: "2026-11-12 08:00:00",
    setorAtual: "limpeza_prontuario",
    statusSetor: "concluido",
    statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0,
    arquivoXmlFaturamentoId: 100 + id,
    arquivoXmlFinalId: 901,
    contaConvenioResumoId: 2000 + id,
    nomePaciente: `Paciente Internação ${id}`,
    valorFaturadoInicial: "4500.00",
    valorFaturadoFinal: "4500.00",
    totalItensXml: 1,
    qtdRetrabalhos: 0,
    faturistaId: 42,
    faturistaNome: "Faturista Hospital",
    protocoloEnvioConvenio: null,
    metodoEnvioConvenio: null,
    dataEnvioConvenio: null,
    entradaSetorAtualEm: now,
    updatedAt: now,
    ...extras,
  };
}

function criarXmlParseInternacao(
  guias: Array<{
    guiaNumero: string;
    pacienteNome?: string;
    codigo?: string;
    quantidade?: number | string;
    valorUnitario?: number | string;
    valorTotal?: number | string | null;
  }>,
  numeroLote = "88450",
  registroANS = "417548",
) {
  const procedimentos = guias.map((g) => ({
    guiaNumero: g.guiaNumero,
    numeroLote,
    registroANS,
    pacienteNome: g.pacienteNome ?? "PACIENTE SINTETICO",
    codigo: g.codigo ?? "10101012",
    descricao: "DIARIA INTERNADO",
    quantidade: g.quantidade ?? 1,
    valorUnitario: g.valorUnitario ?? 4500,
    ...(g.valorTotal !== undefined ? { valorTotal: g.valorTotal } : { valorTotal: 4500 }),
    dataExecucao: "2026-11-02",
    codigoTabela: "22",
    dadosExtras: {
      quantidadeExecutada: g.quantidade ?? 1,
      valorUnitario: g.valorUnitario ?? 4500,
      ...(g.valorTotal !== undefined ? { valorTotal: g.valorTotal } : { valorTotal: 4500 }),
    },
  }));
  return {
    success: true,
    registrosANS: [registroANS],
    guias: guias.map((g) => ({ guiaNumero: g.guiaNumero, registroANS })),
    procedimentos,
    rawData: {
      mensagemTISS: {
        cabecalho: { destino: { registroANS } },
        prestadorParaOperadora: {
          loteGuias: {
            numeroLote,
            guiasTISS: {
              guiaResumoInternacao: guias.map((g) => ({
                cabecalhoGuia: { numeroGuiaPrestador: g.guiaNumero },
              })),
            },
          },
        },
      },
    },
  };
}

const campos: Record<string, string> = {
  id: "id",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId",
  convenio_id: "convenioId",
  convenioId: "convenioId",
  estabelecimentoId: "estabelecimentoId",
  estabelecimento_id: "estabelecimentoId",
  numero_guia: "numeroGuia",
  numero_lote: "numeroLote",
  arquivo_xml_faturamento_id: "arquivoXmlFaturamentoId",
  arquivo_xml_final_id: "arquivoXmlFinalId",
  arquivoHospitalId: "arquivoHospitalId",
  arquivo_hospital_id: "arquivoHospitalId",
  arquivoId: "arquivoId",
  arquivo_id: "arquivoId",
  conta_convenio_resumo_id: "contaConvenioResumoId",
  tipo_atendimento: "tipoAtendimento",
  setor_atual: "setorAtual",
  status_setor: "statusSetor",
  status_auditoria_regras: "statusAuditoriaRegras",
  total_divergencias_regras: "totalDivergenciasRegras",
  updated_at: "updatedAt",
  fabrica_conta_id: "fabricaContaId",
  corrigido: "corrigido",
};

const dialect = new MySqlDialect();
function normalizarVal(v: any) {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace("T", " ");
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)) {
    return v.slice(0, 19).replace("T", " ");
  }
  return v;
}

function corresponde(row: any, condition: any): boolean {
  if (!condition) return true;
  const { sql, params } = dialect.sqlToQuery(condition);
  const regex = /`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi;
  let index = 0;
  for (const match of sql.matchAll(regex)) {
    const qtd = (match[3].match(/\?/g) || []).length;
    const valores = params.slice(index, index + qtd);
    index += qtd;
    const prop = campos[match[1]] || match[1];
    const value = row[prop];
    if (!valores.some((v) => normalizarVal(v) === normalizarVal(value))) return false;
  }
  return true;
}

function criarDbSintetico(opts: {
  contas: any[];
  arquivosRows?: any[];
  resumosRows?: any[];
  itensRows?: any[];
  conveniosRows?: any[];
  failCasUpdate?: boolean;
  resumoSqlRows?: any[];
  perfilRows?: (sql: string, params: unknown[]) => any[];
}) {
  let state: Record<string, any[]> = {
    [getTableName(fabricaContas)]: structuredClone(opts.contas),
    [getTableName(arquivos)]: structuredClone(opts.arquivosRows ?? []),
    [getTableName(contasConvenioResumo)]: structuredClone(opts.resumosRows ?? []),
    [getTableName(contasConvenioItens)]: structuredClone(opts.itensRows ?? []),
    [getTableName(faturamentoTiss)]: [],
    [getTableName(fabricaHistoricoFluxo)]: [],
    [getTableName(fabricaErrosConta)]: [],
    [getTableName(convenios)]: structuredClone(
      opts.conveniosRows ?? [{ id: 55, nome: "IPASGO", registroAns: "417548", estabelecimentoId: 3, ativo: "sim" }],
    ),
    [getTableName(credenciaisPortais)]: [],
  };

  let nextId = 8000;
  let commits = 0;
  let rollbacks = 0;

  const getRows = (st: Record<string, any[]>, table: any) => (st[getTableName(table)] ||= []);

  const makeConn = (st: Record<string, any[]>) => {
    const conn: any = {
      execute: vi.fn(async (q: any) => {
        const compiled = dialect.sqlToQuery(q);
        const s = compiled.sql;
        if (s.includes("competencia = 'PERFIL'")) {
          return [opts.perfilRows ? opts.perfilRows(s, compiled.params) : [{ observacao: JSON.stringify(perfilCompleto) }], []];
        }
        const source = opts.resumoSqlRows ?? getRows(st, fabricaContas);
        if (/SELECT fc.id, fc.convenio_id, fc.data_entrada/.test(s)) return [source.slice(0, Number(compiled.params.at(-1))), []];
        const normalizedLote=(r:any)=> /^LOTE-FAB-\d+$/i.test(String(r.numeroLote||'')) ? null : String(r.numeroLote||'').trim() || null;
        const groups = new Map<string,any>();
        for(const r of source){const key=JSON.stringify([r.hospitalEstabelecimentoId,r.convenioId??null,normalizedLote(r)]);const g=groups.get(key)||{hospitalEstabelecimentoId:r.hospitalEstabelecimentoId,convenioId:r.convenioId??null,numeroLote:normalizedLote(r),totalGuias:0};g.totalGuias++;groups.set(key,g);}
        const sorted=[...groups.values()].sort((a,b)=>a.hospitalEstabelecimentoId-b.hospitalEstabelecimentoId||(a.convenioId??0)-(b.convenioId??0)||String(a.numeroLote).localeCompare(String(b.numeroLote)));
        if(s.includes('GROUP BY') && s.includes('numeroLote')) {const n=Number(compiled.params.at(-2)),offset=Number(compiled.params.at(-1));return [sorted.slice(offset,offset+n),[]];}
        if(s.includes('resumoInternacaoTotais')) return [[{totalContas:source.length,totalArquivos:new Set(source.map((r:any)=>r.arquivoXmlFinalId).filter(Boolean)).size,totalProtocolos:new Set(source.map((r:any)=>r.protocoloEnvioConvenio).filter(Boolean)).size,valorTotal:source.reduce((n:any,r:any)=>n.plus(valorEfetivoContaInternacao(r)),new Decimal(0)).toFixed(2)}],[]];
        if (s.includes("guiasArquivoIntegral")) {
          const rows = (opts.resumoSqlRows ?? getRows(st, fabricaContas)).map((c: any) => ({
            ...c,
            hospitalNome: "Hospital Alfa",
            guiasArquivoIntegral: c.arquivoXmlFinalId
              ? getRows(st, fabricaContas).filter((x: any) => x.arquivoXmlFinalId === c.arquivoXmlFinalId).length
              : 0,
          }));
          const limit=Number(compiled.params.at(-1));
          const selected=compiled.params.length>=4 ? sorted.filter(g=>compiled.params.some((x:any,idx:number)=>x===g.hospitalEstabelecimentoId && compiled.params[idx+1]===(g.convenioId??null) && compiled.params[idx+2]===(g.numeroLote??null))).slice(0,100) : sorted;
          return [rows.filter((r:any)=>selected.some(g=>g.hospitalEstabelecimentoId===r.hospitalEstabelecimentoId && (g.convenioId??null)===(r.convenioId??null) && (g.numeroLote??null)===normalizedLote(r))).slice(0,limit), []];
        }
        return [[], []];
      }),
      select: () => ({
        from: (table: any) => {
          let cond: any;
          let max = Infinity;
          const q: any = {
            where: (c: any) => {
              cond = c;
              return q;
            },
            limit: (n: number) => {
              max = n;
              return q;
            },
            for: () => q,
            orderBy: () => q,
            then: (res: any, rej: any) =>
              Promise.resolve(
                getRows(st, table)
                  .filter((r) => corresponde(r, cond))
                  .slice(0, max)
                  .map((r) => ({ ...r })),
              ).then(res, rej),
          };
          return q;
        },
      }),
      insert: (table: any) => ({
        values: vi.fn(async (val: any) => {
          const list = Array.isArray(val) ? val : [val];
          let firstId = 0;
          for (const item of list) {
            const id = item.id ?? ++nextId;
            if (!firstId) firstId = id;
            getRows(st, table).push({ ...item, id });
          }
          return [{ insertId: firstId, affectedRows: list.length }];
        }),
      }),
      update: (table: any) => ({
        set: (vals: any) => ({
          where: vi.fn(async (cond: any) => {
            if (opts.failCasUpdate && table === fabricaContas) {
              return [{ affectedRows: 0 }];
            }
            const targets = getRows(st, table).filter((r) => corresponde(r, cond));
            for (const row of targets) {
              Object.assign(row, vals);
            }
            return [{ affectedRows: targets.length }];
          }),
        }),
      }),
      transaction: async (fn: any) => {
        const snap = structuredClone(st);
        try {
          const out = await fn(makeConn(snap));
          Object.assign(st, snap);
          state = st;
          commits++;
          return out;
        } catch (err) {
          rollbacks++;
          throw err;
        }
      },
    };
    return conn;
  };

  return {
    db: makeConn(state),
    getState: () => state,
    stats: () => ({ commits, rollbacks }),
  };
}


describe("QA232 controles seguros independentes",()=>{
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.scope.exigirAcessoFabrica.mockResolvedValue(undefined);
    mocks.scope.exigirHospitalProprietario.mockResolvedValue(undefined);
    mocks.scope.resolverHospitaisAutorizados.mockResolvedValue([3]);
    mocks.scope.autorizarLoteHospitalar.mockResolvedValue(undefined);
    mocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);
    mocks.getConvenioById.mockResolvedValue({
      id: 55,
      nome: "IPASGO",
      registroAns: "417548",
      estabelecimentoId: 3,
      ativo: "sim",
    });
    mocks.criarXml.mockResolvedValue(901);
    mocks.confirmarXml.mockResolvedValue(undefined);
    mocks.popular.mockResolvedValue({ inseridos: 1, total: 1 });
    mocks.persistirCatalogo.mockResolvedValue(undefined);
    mocks.compararContaComPadroes.mockResolvedValue({
      statusGeral: "conforme",
      totalDivergencias: 0,
      totalAlertas: 0,
      scoreRisco: { score: 0 },
      divergencias: [],
    });
  });


const xml = (guides:string) => `<mensagemTISS><cabecalho><registroANS>417548</registroANS></cabecalho><prestadorParaOperadora><loteGuias><numeroLote>88450</numeroLote><guiasTISS>${guides}</guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`;
const guide=(id='300501',q='1',v='10.00',u='10.00')=>`<guiaResumoInternacao><cabecalhoGuia><registroANS>417548</registroANS><numeroGuiaPrestador>${id}</numeroGuiaPrestador></cabecalhoGuia><procedimentosExecutados><procedimentoExecutado><procedimento><codigoProcedimento>10102019</codigoProcedimento></procedimento><quantidadeExecutada>${q}</quantidadeExecutada><valorUnitario>${u}</valorUnitario><valorTotal>${v}</valorTotal></procedimentoExecutado></procedimentosExecutados></guiaResumoInternacao>`;
async function realParser(){const p=await vi.importActual<any>('./parsers');mocks.parseXML.mockImplementation(p.parseXML);return p.parseXML;}
const importArgs=(bytes:string,extra:any={})=>({hospitalEstabelecimentoId:3,convenioId:55,nomeArquivo:'sintetico.xml',conteudoBase64:Buffer.from(bytes).toString('base64'),...extra});
const clean=(bytes:string,extra:any={})=>caller().importarXmlLimpoLoteInternacao(importArgs(bytes,extra));
const sendArgs=(extra:any={})=>({hospitalEstabelecimentoId:3,convenioId:55,numeroLote:'88450',arquivoXmlFinalId:901,contaIds:[1],revisaoEsperada:'0'.repeat(64),confirmacaoEnvioExterno:true,metodoEnvioConvenio:'manual',protocoloEnvio:'EXTERNO-SINTETICO-123',...extra});
async function fixture(extra:any={}) {
 await realParser();const buffer=Buffer.from(xml(guide()));const parsed=await mocks.parseXML(buffer);const {manifesto}=manifestoXmlInternacao(parsed);const c=criarContaInternacao(1,{numeroGuia:'300501',valorFaturadoFinal:'10.00',valorFaturadoInicial:'10.00',...extra.conta});
 const evidence={versao:1,xmlHash:hashXmlSadt(buffer),arquivoId:901,manifesto,membros:[{id:1,snapshotId:2001,numeroGuia:'300501'}]};
 const opts={contas:[c],arquivosRows:[{id:901,estabelecimentoId:3,convenioId:55,tipoArquivo:'xml',direcao:'enviado',status:'processado',s3Key:'sintetico/901.enc',s3Url:'cofre-xml-fabrica://901',tamanho:buffer.length,totalItens:1,itensProcessados:1}],resumosRows:[{id:2001,estabelecimentoId:3,convenioId:55,origem:'XML',arquivoHospitalId:901,numeroConta:'300501',numeroLote:'88450',totalItens:1,valorTotal:'10.00',statusAnalise:'conforme',totalDivergencias:0,detalhesRisco:{internacao:evidence}}],itensRows:[{id:3001,origem:'XML',estabelecimentoId:3,convenioId:55,arquivoId:901,numeroConta:'300501',numeroGuia:'300501',numeroLote:'88450',codigoItem:'10102019',codigoTabela:'22',quantidade:'1',valorUnitario:'10.00',valorTotal:'10.00',statusAnalise:'conforme',divergencias:null}],...extra.opts};
 const b=criarDbSintetico(opts);mocks.getDb.mockResolvedValue(b.db);mocks.lerXml.mockResolvedValue(buffer);return {b,c,buffer,args:sendArgs({revisaoEsperada:revisaoLoteInternacao([c],hashXmlSadt(buffer))})};
}
it('F1 controle: omissão, não confirmação, RPA/webservice e protocolo fictício rejeitados sem DML',async()=>{
 const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);
 for(const delta of [{protocoloEnvio:undefined},{confirmacaoEnvioExterno:false},{metodoEnvioConvenio:'rpa_portal'},{metodoEnvioConvenio:'webservice_tiss'},{protocoloEnvio:'PROT-INT-FAKE'}]) await expect(caller().enviarLoteInternacaoConvenio(sendArgs(delta) as any)).rejects.toMatchObject({code:'BAD_REQUEST'});
 expect(b.stats().commits).toBe(0);expect(b.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);
});
it('F1/F2 controle manual íntegro com parser real não transmite e publica somente uma vez',async()=>{const {b,args}=await fixture();const r=await caller().enviarLoteInternacaoConvenio(args as any);expect(r.sucesso).toBe(true);expect(r.mensagem).toContain('não transmitiu');await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toBeDefined();expect(b.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(1);});
it('F2 arquivo arbitrário e irmã de outro arquivo rejeitados sem reatribuição',async()=>{const {b,args,c}=await fixture();await expect(caller().enviarLoteInternacaoConvenio({...args,arquivoXmlFinalId:999999} as any)).rejects.toMatchObject({code:'CONFLICT'}); b.getState()[getTableName(fabricaContas)].push(criarContaInternacao(2,{arquivoXmlFinalId:999}));await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'CONFLICT'});expect(b.getState()[getTableName(fabricaContas)][0].arquivoXmlFinalId).toBe(901);});
it('F2 hash/bytes diferente da evidência bloqueia registro',async()=>{const {b,args}=await fixture();const changed=Buffer.from(xml(guide('300501','1','11.00')));b.getState()[getTableName(arquivos)][0].tamanho=changed.length;mocks.lerXml.mockResolvedValue(changed);await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'CONFLICT'});expect(b.stats().commits).toBe(0);});
it('F2 auditoria de item pendente impede registro apesar de conta conforme',async()=>{const {b,args}=await fixture();b.getState()[getTableName(contasConvenioItens)][0].statusAnalise='pendente';await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(b.stats().commits).toBe(0);});
it('F3 affectedRows zero e revisão obsoleta abortam com rollback',async()=>{const {b,args}=await fixture({opts:{failCasUpdate:true}});await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'CONFLICT'});expect(b.stats().rollbacks).toBe(1);expect(b.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);await expect(caller().enviarLoteInternacaoConvenio({...args,revisaoEsperada:'a'.repeat(64)} as any)).rejects.toMatchObject({code:'CONFLICT'});});
it('F3 readback diferente mesmo affectedRows=1 é rejeitado pelo CAS real',async()=>{const {casContaInternacao}=await import('./fabricaInternacaoLoteIntegridade');const c=criarContaInternacao(1);const db:any={update:()=>({set:()=>({where:async()=>[{affectedRows:1}]})}),select:()=>({from:()=>({where:()=>({for:async()=>[c]})})})};await expect(casContaInternacao(db,c,{setorAtual:'enviado_convenio'})).rejects.toMatchObject({code:'CONFLICT'});});
it('F3 SQL CAS preserva hospital/convenio/arquivo/setor/versão e lock no readback',async()=>{const {casContaInternacao}=await import('./fabricaInternacaoLoteIntegridade');let query:any,locked=false;const c=criarContaInternacao(1);const db:any={update:()=>({set:()=>({where:async(q:any)=>{query=dialect.sqlToQuery(q);return [{affectedRows:1}]}})}),select:()=>({from:()=>({where:()=>({for:async(v:string)=>{locked=v==='update';return [{...c,numeroLote:'NOVO'}]}})})})};await casContaInternacao(db,c,{numeroLote:'NOVO'});for(const k of ['hospital_estabelecimento_id','convenio_id','arquivo_xml_final_id','arquivo_xml_faturamento_id','status_setor','setor_atual','updated_at'])expect(query.sql).toContain(k);expect(locked).toBe(true);});
it('F4 parser real: outro convênio não casa/não muda; ambiguidade é CONFLICT',async()=>{await realParser();const c=criarContaInternacao(1,{convenioId:99});const b=criarDbSintetico({contas:[c]});mocks.getDb.mockResolvedValue(b.db);await expect(clean(xml(guide()))).rejects.toMatchObject({code:'BAD_REQUEST'});expect(b.getState()[getTableName(fabricaContas)][0].convenioId).toBe(99);const amb=criarDbSintetico({contas:[criarContaInternacao(1),criarContaInternacao(2,{numeroGuia:'300501',numeroContaHospital:'300501'})]});mocks.getDb.mockResolvedValue(amb.db);await expect(clean(xml(guide()))).rejects.toMatchObject({code:'CONFLICT'});expect(mocks.criarXml).not.toHaveBeenCalled();});
it('F5 parser real: guiaConsulta/duplicadas/vazia/fora da fila recusadas antes de arquivo',async()=>{await realParser();const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);const inputs=[xml('<guiaConsulta><cabecalhoConsulta><numeroGuiaPrestador>300501</numeroGuiaPrestador></cabecalhoConsulta></guiaConsulta>'),xml(guide()+guide()),xml(guide()+'<guiaResumoInternacao><cabecalhoGuia><numeroGuiaPrestador>VAZIA</numeroGuiaPrestador></cabecalhoGuia></guiaResumoInternacao>'),xml(guide()+guide('999999'))];for(const v of inputs)await expect(clean(v)).rejects.toBeDefined();expect(mocks.criarXml).not.toHaveBeenCalled();expect(b.stats().commits).toBe(0);});
it('F6 raw parser real: -1/zero/malformado em quantidade rejeitados, total 0.00 preservado na persistência',async()=>{await realParser();for(const q of ['-1','0','NaN','1e3']){const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);await expect(clean(xml(guide('300501',q)))).rejects.toMatchObject({code:'BAD_REQUEST'});expect(b.stats().commits).toBe(0);}const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);const r=await clean(xml(guide('300501','1','0.00')));expect(r.valorTotalLote).toBe(0);expect(b.getState()[getTableName(fabricaContas)][0].valorFaturadoFinal).toBe('0.00');});
it('F3 COMMIT confirmado e resposta perdida: retry real de limpeza não duplica snapshot/arquivo',async()=>{await realParser();const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);const tx=b.db.transaction;let first=true;b.db.transaction=async(fn:any)=>{const r=await tx(fn);if(first){first=false;throw Error('SYNTHETIC_COMMIT_REPLY_LOST')}return r};await expect(clean(xml(guide()))).rejects.toThrow('SYNTHETIC_COMMIT_REPLY_LOST');await expect(clean(xml(guide()))).rejects.toMatchObject({code:'CONFLICT'});expect(b.getState()[getTableName(contasConvenioResumo)]).toHaveLength(1);expect(mocks.criarXml).toHaveBeenCalledTimes(1);});
it('F3 COMMIT perdido no faturamento: retry sem avanço não duplica',async()=>{await realParser();const b=criarDbSintetico({contas:[criarContaInternacao(1,{setorAtual:'faturamento'})]});mocks.getDb.mockResolvedValue(b.db);const tx=b.db.transaction;let first=true;b.db.transaction=async(fn:any)=>{const r=await tx(fn);if(first){first=false;throw Error('SYNTHETIC_COMMIT_REPLY_LOST')}return r};const a=importArgs(xml(guide()),{avancarSetorAutomatico:false});await expect(caller().importarLoteInternacaoFaturamentoXml(a)).rejects.toThrow('SYNTHETIC_COMMIT_REPLY_LOST');await expect(caller().importarLoteInternacaoFaturamentoXml(a)).rejects.toMatchObject({code:'CONFLICT'});expect(b.getState()[getTableName(contasConvenioResumo)]).toHaveLength(1);});
it('F8 limite guias/itens/IDs e lookup 501: fail-closed sem persistência',async()=>{await realParser();const b=criarDbSintetico({contas:Array.from({length:501},(_,i)=>criarContaInternacao(i+1))});mocks.getDb.mockResolvedValue(b.db);await expect(clean(xml(guide()))).rejects.toMatchObject({code:'PRECONDITION_FAILED'});await expect(clean(xml(Array.from({length:201},(_,i)=>guide(String(i+1))).join('')))).rejects.toMatchObject({code:'BAD_REQUEST'});await expect(caller().agruparContasLoteInternacaoLimpeza({contaIds:Array.from({length:201},(_,i)=>i+1),numeroLote:'88450'})).rejects.toMatchObject({code:'BAD_REQUEST'});expect(mocks.criarXml).not.toHaveBeenCalled();});
it('F9 resumo misto não conciliado; zero e contagens distintas preservados',async()=>{const rows=[criarContaInternacao(1,{valorFaturadoFinal:'0.00',guiasArquivoIntegral:2,protocoloEnvioConvenio:'P1'}),criarContaInternacao(2,{arquivoXmlFinalId:null,statusSetor:'fila',valorFaturadoFinal:'10.00',protocoloEnvioConvenio:'P1'})];const b=criarDbSintetico({contas:[],resumoSqlRows:rows});mocks.getDb.mockResolvedValue(b.db);const r=await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3});expect(r.lotes[0]).toMatchObject({xmlLimpoReconciliado:false,valorTotal:10,totalProtocolosDistintos:1,totalArquivosXmlDistintos:1});});
it('F9 ZIP íntegro com parser real deduplica IDs e preserva bytes',async()=>{const {buffer}=await fixture();const r=await caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901,901]});expect(r.totalArquivosXmlDistintos).toBe(1);expect(r.totalGuias).toBe(1);const z=Buffer.from(r.conteudoBase64,'base64'); const end=z.length-22;expect(z.readUInt32LE(end)).toBe(0x06054b50);expect(z.readUInt16LE(end+10)).toBe(1);const central=z.readUInt32LE(end+16);expect(z.readUInt32LE(central)).toBe(0x02014b50);const local=z.readUInt32LE(central+42),size=z.readUInt32LE(central+20),start=local+30+z.readUInt16LE(local+26)+z.readUInt16LE(local+28);const {inflateRawSync}=await import('node:zlib');expect(inflateRawSync(z.subarray(start,start+size))).toEqual(buffer);});
it('F9 ZIP hospital errado e conta divergente recusados',async()=>{await fixture();await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:4,arquivoXmlFinalIds:[901]})).rejects.toMatchObject({code:'FORBIDDEN'});const {b}=await fixture({conta:{statusAuditoriaRegras:'divergente',totalDivergenciasRegras:1}});await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(b.stats().commits).toBe(0);});
it('F9 expectativa segura: ZIP com item pendente deve ser bloqueado',async()=>{const {b}=await fixture();b.getState()[getTableName(contasConvenioItens)][0].statusAnalise='pendente';await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});});
it('F1 autorização hospitalar negada com DTO completo impede DML',async()=>{const {b,args}=await fixture();mocks.verificarPermissaoEstabelecimento.mockResolvedValue(false);await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'FORBIDDEN'});expect(b.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);});

it('F8 segura: lote pequeno selecionado não carrega fila inteira e mantém IDs autorizados',async()=>{
 await realParser();const contas=Array.from({length:501},(_,i)=>criarContaInternacao(i+1,{numeroLote:i===0?'88450':'OUTRO'}));
 const b=criarDbSintetico({contas});mocks.getDb.mockResolvedValue(b.db);
 const original=b.db.transaction;b.db.transaction=(fn:any)=>original(async(tx:any)=>{
  const select=tx.select;tx.select=(...args:any[])=>{const q=select(...args);const from=q.from;q.from=(table:any)=>{const c=from(table);const w=c.where;c.where=(condition:any)=>{if(table===fabricaContas){const sql=dialect.sqlToQuery(condition);if(sql.sql.includes('setor_atual')&&sql.params.includes('limpeza_prontuario')){expect(sql.sql).toContain('numero_lote');expect(sql.sql).toContain('`id` in');expect(sql.params).toContain('88450');expect(sql.params).toContain(1);}}return w(condition);};return c;};return q;};return fn(tx);});
 const result=await clean(xml(guide()),{numeroLoteOrigem:'88450',contaIdsEsperadasLimpeza:[1]});expect(result.sucesso).toBe(true);expect(result.qtdConciliadasLimpeza).toBe(1);
});
it('F8 segura: resumo executa agregação paginada em SQL antes das linhas de revisão',async()=>{
 const b=criarDbSintetico({contas:[]});mocks.getDb.mockResolvedValue(b.db);await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3});
 const queries=b.db.execute.mock.calls.map((x:any)=>dialect.sqlToQuery(x[0]).sql);
 expect(queries.some((q:string)=>/GROUP BY/i.test(q)&&/LIMIT/i.test(q))).toBe(true);
});
it('F4 expectativa segura endpoint: prefixos distintos não devem reescrever identidade de guia',async()=>{await realParser();const c=criarContaInternacao(1,{numeroGuia:'OUTRO-1234',numeroContaHospital:'OUTRO-1234',numeroAtendimento:'ATD-Z'});const b=criarDbSintetico({contas:[c]});mocks.getDb.mockResolvedValue(b.db);let result:any,error:any;try{result=await clean(xml(guide('GUIA-1234')));}catch(e){error=e;}console.log('IDENTIDADE ENDPOINT SINTETICA',JSON.stringify({antes:c.numeroGuia,depois:b.getState()[getTableName(fabricaContas)][0].numeroGuia,sucesso:result?.sucesso,arquivoCriado:mocks.criarXml.mock.calls.length,error:error?.code}));expect(error).toBeDefined();expect(b.getState()[getTableName(fabricaContas)][0].numeroGuia).toBe('OUTRO-1234');});
it('F2/F9 código trocado com mesmo total não equivale a item real do XML',async()=>{const {b,args}=await fixture();b.getState()[getTableName(contasConvenioItens)][0].codigoItem='99999999';await expect(caller().enviarLoteInternacaoConvenio(args as any)).rejects.toMatchObject({code:'CONFLICT'});await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]})).rejects.toMatchObject({code:'CONFLICT'});expect(b.stats().commits).toBe(0);});
it('F8 paginação 101 lotes: grupos completos e totais integrais sem falso truncamento',async()=>{const rows=Array.from({length:101},(_,i)=>criarContaInternacao(i+1,{numeroLote:'L'+String(i).padStart(3,'0'),valorFaturadoFinal:'0.00'}));const b=criarDbSintetico({contas:rows});mocks.getDb.mockResolvedValue(b.db);const first=await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,pagina:0,tamanhoPagina:20});expect(first.lotes).toHaveLength(20);expect(first.paginacao.temProximaPagina).toBe(true);expect(first.totalContasInternacaoLimpeza).toBe(101);expect(first.valorTotalInternacaoLimpeza).toBe(0);const last=await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,pagina:5,tamanhoPagina:20});expect(last.lotes).toHaveLength(1);expect(last.paginacao.temProximaPagina).toBe(false);expect(last.totalContasInternacaoLimpeza).toBe(101);});
it('PEER-F8 competência não pode transferir pool completo antes de paginação',async()=>{
 const b=criarDbSintetico({contas:[]});mocks.getDb.mockResolvedValue(b.db);
 await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,competenciaFaturamento:'2026-11',pagina:0,tamanhoPagina:20});
 const queries=b.db.execute.mock.calls.map((x:any)=>dialect.sqlToQuery(x[0]).sql);
 const unbounded=queries.filter((q:string)=>/SELECT fc\.\* FROM fabrica_contas fc/i.test(q)&&!/LIMIT/i.test(q));
 console.log('PEER_F8_SQL',JSON.stringify(queries));expect(unbounded).toHaveLength(0);
});
it('PEER-F9 item tornado pendente entre SELECT e leitura XML deve bloquear ZIP',async()=>{
 const {b,buffer}=await fixture();let changed=false;
 mocks.lerXml.mockImplementation(async()=>{b.getState()[getTableName(contasConvenioItens)][0].statusAnalise='pendente';changed=true;return buffer;});
 let result:any,error:any;try{result=await caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]});}catch(e){error=e;}
 console.log('PEER_F9_RACE',JSON.stringify({changed,statusAtual:b.getState()[getTableName(contasConvenioItens)][0].statusAnalise,exportado:result?.sucesso,error:error?.code,transactionCommits:b.stats().commits}));
 expect(changed).toBe(true);expect(error).toBeDefined();expect(result).toBeUndefined();
});

it('F8 competência: sentinela 501 recusa pool sem totais truncados/IN e conserva endpoint sem filtro',async()=>{
 const b=criarDbSintetico({contas:Array.from({length:501},(_,i)=>criarContaInternacao(i+1,{numeroLote:'L'+i}))});mocks.getDb.mockResolvedValue(b.db);
 await expect(caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,competenciaFaturamento:'2026-11',pagina:0,tamanhoPagina:20})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});
 const qs=b.db.execute.mock.calls.map((x:any)=>dialect.sqlToQuery(x[0]));expect(qs.some(q=>/GROUP BY|resumoInternacaoTotais/.test(q.sql))).toBe(false);
 const pool=qs.find(q=>/SELECT fc.id, fc.convenio_id, fc.data_entrada/.test(q.sql))!;expect(pool.sql).toContain('LIMIT');expect(pool.params.at(-1)).toBe(501);expect(pool.sql).not.toContain('fc.*');
 const r=await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,pagina:0,tamanhoPagina:20});expect(r.lotes).toHaveLength(20);expect(r.totalContasInternacaoLimpeza).toBe(501);expect(r.paginacao.temProximaPagina).toBe(true);
});
it('F8 competência: 101 contas completas usam ciclo canônico, paginação e totais integrais',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-24T12:00:00Z'));
 try {const b=criarDbSintetico({contas:Array.from({length:101},(_,i)=>criarContaInternacao(i+1,{numeroLote:'L'+String(i).padStart(3,'0'),valorFaturadoFinal:'0.00'}))});mocks.getDb.mockResolvedValue(b.db);
 const r=await caller().resumoLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,competenciaFaturamento:'2026-11',pagina:0,tamanhoPagina:20});expect(r.lotes).toHaveLength(20);expect(r.totalContasInternacaoLimpeza).toBe(101);expect(r.valorTotalInternacaoLimpeza).toBe(0);expect(r.paginacao.temProximaPagina).toBe(true);
 const qs=b.db.execute.mock.calls.map((x:any)=>dialect.sqlToQuery(x[0]));const aggregate=qs.find(q=>/GROUP BY/.test(q.sql))!;expect(aggregate.params.filter(x=>typeof x==='number').length).toBeLessThan(110);expect(aggregate.sql).toContain('fc.id IN');
 }finally{vi.useRealTimers();}
});
it('F9 ZIP mantém locks e transação até geração; COMMIT incerto não exporta nem repete',async()=>{
 const {b}=await fixture();const tx=b.db.transaction;let active=false,locks=0;
 b.db.transaction=(fn:any)=>tx(async(conn:any)=>{active=true;const select=conn.select;conn.select=(...args:any[])=>{const q=select(...args),from=q.from;q.from=(table:any)=>{const c=from(table),lock=c.for;c.for=(kind:string)=>{expect(active).toBe(true);expect(kind).toBe('update');locks++;return lock(kind);};return c;};return q;};try{return await fn(conn);}finally{active=false;}});
 const r=await caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]});expect(r.sucesso).toBe(true);expect(locks).toBeGreaterThanOrEqual(6);expect(b.stats().commits).toBe(1);
 b.db.transaction=async(fn:any)=>{await tx(fn);throw Error('SYNTHETIC_ZIP_COMMIT_REPLY_LOST');};await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]})).rejects.toThrow('SYNTHETIC_ZIP_COMMIT_REPLY_LOST');expect(b.stats().commits).toBe(2);
});

it('F9 mudança do registro do arquivo durante pré-leitura protegida bloqueia ZIP na TX',async()=>{
 const {b,buffer}=await fixture();mocks.lerXml.mockImplementation(async()=>{b.getState()[getTableName(arquivos)][0].s3Key='changed-key';return buffer;});await expect(caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]})).rejects.toMatchObject({code:'CONFLICT'});expect(b.stats().commits).toBe(0);
});

it('INTEGRATION237 retorno Internação nega faturista histórico removido antes de qualquer write', async () => {
 const b=criarDbSintetico({contas:[criarContaInternacao(1)],perfilRows:()=>[{observacao:JSON.stringify({...perfilCompleto,ativo:false})}]});
 mocks.getDb.mockResolvedValue(b.db);
 await expect(caller().tratarContasRetiradasLoteInternacao({contaIds:[1],acao:'devolver_faturamento'})).rejects.toMatchObject({code:'BAD_REQUEST'});
 expect(b.stats().commits).toBe(0);
 expect(b.getState()[getTableName(fabricaContas)][0].setorAtual).toBe('limpeza_prontuario');
 expect(b.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);
});
it('INTEGRATION237 retorno legítimo bloqueia usuário comum e latest na mesma TX antes de DML', async () => {
 const b=criarDbSintetico({contas:[criarContaInternacao(1)]});mocks.getDb.mockResolvedValue(b.db);
 const events:string[]=[];const original=b.db.transaction;
 b.db.transaction=(fn:any)=>original(async(tx:any)=>{const execute=tx.execute;tx.execute=async(q:any)=>{const c=dialect.sqlToQuery(q);events.push(c.sql);return execute(q)};const update=tx.update;tx.update=(...a:any[])=>{events.push('WRITE');return update(...a)};return fn(tx)});
 await expect(caller().tratarContasRetiradasLoteInternacao({contaIds:[1],acao:'devolver_faturamento'})).resolves.toMatchObject({sucesso:true});
 const lock=events.findIndex(s=>/FROM users.*FOR UPDATE/.test(s));const perfil=events.findIndex(s=>/competencia = 'PERFIL'.*FOR UPDATE/s.test(s));
 expect(lock).toBeGreaterThanOrEqual(0);expect(perfil).toBeGreaterThan(lock);expect(events.indexOf('WRITE')).toBeGreaterThan(perfil);
 expect(b.getState()[getTableName(fabricaContas)][0].responsavelAtualId).toBe(42);
});
it.each(['faturamento','limpeza'])('INTEGRATION237 XML %s nega operador removido na leitura corrente após preflight ativo',async(mode)=>{
 await realParser();const b=criarDbSintetico({contas:[criarContaInternacao(1,{setorAtual:mode==='faturamento'?'faturamento':'limpeza_prontuario',faturistaId:null})],perfilRows:(query)=>[{observacao:JSON.stringify({...perfilCompleto,ativo:!query.includes('FOR UPDATE')})}]});mocks.getDb.mockResolvedValue(b.db);
 const c=fabricaFaturamentoRouter.createCaller({user:{...usuario,role:'user'},req:{},res:{}} as any);
 const call=mode==='faturamento'?c.importarLoteInternacaoFaturamentoXml(importArgs(xml(guide()))):c.importarXmlLimpoLoteInternacao(importArgs(xml(guide())));
 await expect(call).rejects.toMatchObject({code:'FORBIDDEN'});expect(mocks.criarXml).not.toHaveBeenCalled();expect(b.stats().commits).toBe(0);
});
it.each(['faturamento','limpeza','envio','zip','agrupar'])('INTEGRATION237 convênio próprio %s permite Esteira exclusiva sem habilitar Portal',async(mode)=>{
 const {b,args}=await fixture({conta:{setorAtual:mode==='faturamento'?'faturamento':'limpeza_prontuario'}});
 mocks.verificarPermissaoEstabelecimento.mockImplementation(async(_u:number,_h:number,_a:string,conn:any,canal:any)=>!!conn&&canal?.permitirSomenteEsteira===true);
 let result:any;
 if(mode==='faturamento')result=await caller().importarLoteInternacaoFaturamentoXml(importArgs(xml(guide('300501','1','11.00'))));
 else if(mode==='limpeza')result=await clean(xml(guide('300501','1','11.00')));
 else if(mode==='envio')result=await caller().enviarLoteInternacaoConvenio(args as any);
 else if(mode==='zip')result=await caller().baixarZipLotesInternacaoLimpeza({hospitalEstabelecimentoId:3,arquivoXmlFinalIds:[901]});
 else result=await caller().agruparContasLoteInternacaoLimpeza({contaIds:[1],numeroLote:'88450'});
 expect(result.sucesso).toBe(true);
 const {exigirConvenioDoEstabelecimento}=await import('./recursoGlosaPermissions');
 await expect(exigirConvenioDoEstabelecimento(91,55,3,'editar',b.db)).rejects.toMatchObject({code:'FORBIDDEN'});
});

});

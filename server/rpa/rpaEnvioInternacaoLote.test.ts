import { getTableName } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { manifestoXmlInternacao } from "../fabricaInternacaoLoteIntegridade";
import { parseXML } from "../parsers";
import { arquivos, contasConvenioResumo, contasConvenioItens } from "../../drizzle/schema";
import { hashXmlSadt } from "../fabricaSadtIntegridade";
import {
  credenciaisPortais,
  fabricaContas,
  fabricaHistoricoFluxo,
  filaEnvioXmlPortal,
  users,
} from "../../drizzle/schema";

const xmlBytes = Buffer.from("<xml>lote-internacao-88450</xml>", "utf8");
const xmlHashReal = hashXmlSadt(xmlBytes);

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  convenio: vi.fn(),
  permission: vi.fn(),
  adapter: vi.fn(),
  readFileSync: vi.fn(),
  protectedRead: vi.fn(),
}));

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return {
    ...actual,
    readFileSync: (...args: any[]) => mocks.readFileSync(...args),
  };
});
vi.mock("../db", async (original) => ({
  ...(await original<typeof import("../db")>()),
  getDb: mocks.getDb,
  getConvenioById: mocks.convenio,
  verificarPermissaoEstabelecimento: mocks.permission,
}));
vi.mock("./robos/RoboIpasgo", () => ({
  RoboIpasgo: class {
    enviarLotesXml = mocks.adapter;
  },
}));
vi.mock("./cofreCredenciais", async (original) => ({
  ...(await original<typeof import("./cofreCredenciais")>()),
  validarUrlPortalConvenio: (u: string) => u,
  validarCaminhoContidoXmlRpa: (_cwd: string, p: string) => p,
  obterSenhaParaRobo: () => "SYNTHETIC-PASS",
}));

vi.mock("../fabricaXmlSeguro", () => ({ lerXmlFabricaProtegido: mocks.protectedRead }));

import { executarCicloEnvioXmlRpa } from "./rpaEnvioService";

const dialect = new MySqlDialect();
const now = new Date("2026-11-24T09:00:00Z");
const fieldMap: Record<string, string> = {
  id: "id",
  estabelecimento_id: "estabelecimentoId",
  convenio_id: "convenioId",
  hospital_estabelecimento_id: "hospitalEstabelecimentoId",
  numero_lote: "numeroLote",
  tipo_atendimento: "tipoAtendimento",
  setor_atual: "setorAtual",
  arquivo_xml_final_id: "arquivoXmlFinalId",
  status_esteira: "statusEsteira",
  updated_at: "updatedAt",
};

for (const table of [arquivos, contasConvenioResumo, contasConvenioItens, fabricaContas]) for (const [key, col] of Object.entries(table)) if (col && typeof col === 'object' && 'name' in col) fieldMap[String(col.name)] = key;

function normalized(v: any) {
  return v instanceof Date
    ? v.toISOString().slice(0, 19).replace("T", " ")
    : typeof v === "string" && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)
      ? v.slice(0, 19).replace("T", " ")
      : v;
}

function matches(row: any, condition: any) {
  if (!condition) return true;
  const q = dialect.sqlToQuery(condition);
  let offset = 0;
  const results = [
    ...q.sql.matchAll(/`[^`]+`\.`([^`]+)`\s*(=|<=>|in)\s*(\?|\([^)]*\))/gi),
  ].map((m) => {
    const n = (m[3].match(/\?/g) || []).length;
    const values = q.params.slice(offset, offset + n);
    offset += n;
    return values.some((v) => normalized(v) === normalized(row[fieldMap[m[1]] || m[1]]));
  });
  if (offset !== q.params.length) throw new Error(`SYNTHETIC_UNKNOWN_SQL ${q.sql}`);
  return results.every(Boolean);
}

function criarConta(id: number, extra: any = {}) {
  return {
    id,
    hospitalEstabelecimentoId: 3,
    convenioId: 55,
    convenioNome: "IPASGO",
    numeroGuia: `INT-G${id}`,
    numeroContaHospital: `INT-G${id}`,
    numeroAtendimento: `ATD-${id}`,
    numeroLote: "88450",
    tipoAtendimento: "internacao",
    setorAtual: "limpeza_prontuario",
    statusSetor: "concluido",
    statusAuditoriaRegras: "conforme",
    totalDivergenciasRegras: 0,
    arquivoXmlFinalId: 777,
    contaConvenioResumoId: 2000 + id,
    totalItensXml: 1,
    protocoloEnvioConvenio: null,
    dataEnvioConvenio: null,
    arquivoXmlFaturamentoId: 777,
    valorFaturadoFinal: "4200.00",
    valorFaturadoInicial: "4200.00",
    entradaSetorAtualEm: now,
    updatedAt: now,
    ...extra,
  };
}

async function criarBanco(contasIniciais: any[], filaExtra: any = {}) {
  const guias = contasIniciais.filter(c=>c.arquivoXmlFinalId===777);
  const bytes = Buffer.from(`<mensagemTISS><cabecalho><registroANS>417548</registroANS></cabecalho><prestadorParaOperadora><loteGuias><numeroLote>88450</numeroLote><guiasTISS>${guias.map(c=>`<guiaResumoInternacao><cabecalhoGuia><numeroGuiaPrestador>${c.numeroGuia}</numeroGuiaPrestador></cabecalhoGuia><procedimentosExecutados><procedimentoExecutado><procedimento><codigoTabela>22</codigoTabela><codigoProcedimento>10102019</codigoProcedimento></procedimento><quantidadeExecutada>1</quantidadeExecutada><valorUnitario>4200.00</valorUnitario><valorTotal>4200.00</valorTotal></procedimentoExecutado></procedimentosExecutados></guiaResumoInternacao>`).join('')}</guiasTISS></loteGuias></prestadorParaOperadora></mensagemTISS>`);
  const manifesto = manifestoXmlInternacao(await parseXML(bytes)).manifesto;
  const evidencia = {versao:1,xmlHash:hashXmlSadt(bytes),arquivoId:777,manifesto,membros:guias.map(c=>({id:c.id,snapshotId:c.contaConvenioResumoId,numeroGuia:c.numeroGuia})).sort((a,b)=>a.id-b.id)};
  mocks.readFileSync.mockReturnValue(bytes);mocks.protectedRead.mockResolvedValue(bytes);
  let state: Record<string, any[]> = {
    [getTableName(arquivos)]: [{id:777,estabelecimentoId:3,convenioId:55,tipoArquivo:'xml',direcao:'enviado',status:'processado',s3Key:'synthetic',s3Url:'cofre-xml-fabrica://777',tamanho:bytes.length,totalItens:guias.length,itensProcessados:guias.length}],
    [getTableName(contasConvenioResumo)]: guias.map(c=>({id:c.contaConvenioResumoId,estabelecimentoId:3,convenioId:55,origem:'XML',arquivoHospitalId:777,numeroConta:c.numeroGuia,numeroLote:'88450',totalItens:1,valorTotal:'4200.00',statusAnalise:'conforme',totalDivergencias:0,detalhesRisco:{internacao:evidencia}})),
    [getTableName(contasConvenioItens)]: guias.map(c=>({id:3000+c.id,estabelecimentoId:3,convenioId:55,origem:'XML',arquivoId:777,numeroConta:c.numeroGuia,numeroGuia:c.numeroGuia,numeroLote:'88450',quantidade:'1',valorUnitario:'4200.00',valorTotal:'4200.00',codigoItem:'10102019',codigoTabela:'22',statusAnalise:'conforme',divergencias:null})),
    [getTableName(users)]: [{ id: 88, role: "user", name: "Operador Internação" }],
    [getTableName(fabricaContas)]: structuredClone(contasIniciais),
    [getTableName(fabricaHistoricoFluxo)]: [],
    [getTableName(credenciaisPortais)]: [
      {
        id: 90,
        estabelecimentoId: 3,
        convenioId: 55,
        ativo: "sim",
        statusCredencial: "ATIVA",
        urlLogin: "https://synthetic.invalid",
        login: "SYNTHETIC",
        senha: "SYNTHETIC-CIPHER",
      },
    ],
    [getTableName(filaEnvioXmlPortal)]: [
      {
        id: 100,
        estabelecimentoId: 3,
        convenioId: 55,
        fabricaContaId: contasIniciais[0].id,
        arquivoId: 777,
        nomeArquivo: "lote_ipasgo_88450.xml",
        numeroLote: "88450",
        registroAns: "417548",
        qtdGuias: contasIniciais.length,
        valorTotal: String(guias.length * 4200),
        hashXml: hashXmlSadt(bytes),
        resumoGuiasJson: contasIniciais.map((c) => ({ numeroGuia: c.numeroGuia })),
        caminhoArquivoXml: "lote_ipasgo_88450.xml",
        statusEsteira: "LIBERADO_ENVIO",
        tentativas: 0,
        convenioNome: "IPASGO",
        estabelecimentoNome: "Hospital Samaritano",
        ...filaExtra,
      },
    ],
  };

  let seq = 5000;
  const rows = (st: Record<string, any[]>, table: any) => (st[getTableName(table)] ||= []);

  function connection(st: Record<string, any[]>): any {
    return {
      execute: vi.fn(async (query: any) =>
        dialect.sqlToQuery(query).sql.includes("competencia = 'PERFIL'")
          ? [
              [
                {
                  observacao: JSON.stringify({
                    cargoSetor: "Limpeza",
                    setoresPermitidos: ["limpeza_prontuario"],
                    hospitaisPermitidos: [3],
                    verRelatoriosGerenciais: false,
                  }),
                },
              ],
              [],
            ]
          : [[], []],
      ),
      select: () => ({
        from: (table: any) => {
          let cond: any;
          let max = Infinity;
          const q: any = {
            where: (c: any) => {
              cond = c;
              return q;
            },
            leftJoin: () => q,
            limit: (n: number) => {
              max = n;
              return q;
            },
            for: () => q,
            then: (res: any, rej: any) =>
              Promise.resolve(
                rows(st, table)
                  .filter((r) => matches(r, cond))
                  .slice(0, max)
                  .map((r) => ({ ...r })),
              ).then(res, rej),
          };
          return q;
        },
      }),
      update: (table: any) => ({
        set: (vals: any) => ({
          where: vi.fn(async (cond: any) => {
            const list = rows(st, table).filter((r) => matches(r, cond));
            for (const item of list) Object.assign(item, vals);
            return [{ affectedRows: list.length }];
          }),
        }),
      }),
      insert: (table: any) => ({
        values: vi.fn(async (val: any) => {
          const id = ++seq;
          rows(st, table).push({ ...val, id });
          return [{ insertId: id, affectedRows: 1 }];
        }),
      }),
      transaction: async (fn: any) => {
        const snap = structuredClone(st);
        const before = JSON.stringify(snap);
        const out = await fn(connection(snap));
        // Read-only COMMIT never persists a stale read snapshot over external writes.
        if (JSON.stringify(snap) !== before) Object.assign(st, snap);
        state = st;
        return out;
      },
    };
  }

  return {
    db: connection(state),
    getState: () => state,
  };
}

describe("RPA Envio — Lotes de Internação (F2 manifesto/arquivo/hash/auditoria)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue(true);
    mocks.convenio.mockResolvedValue({ id: 55, estabelecimentoId: 3, nome: "IPASGO", ativo: "sim", registroAns: "417548" });
    mocks.readFileSync.mockReturnValue(xmlBytes);
    mocks.adapter.mockResolvedValue({
      estabelecimentoId: 3,
      convenioId: 55,
      loginSucesso: true,
      resultadosLotes: [
        {
          filaId: 100,
          numeroLote: "88450",
          sucesso: true,
          status: "PROTOCOLADO",
          protocolo: "IPASGO-RPA-88450-OK",
          mensagem: "Protocolado no portal",
        },
      ],
    });
  });

  it("publica atomicamente todas as contas irmãs coerentes de Internação quando arquivo, hash, manifesto e auditoria batem", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const fake = await criarBanco([c1, c2]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(1);
    expect(res.erros).toBe(0);
    const contas = fake.getState()[getTableName(fabricaContas)];
    expect(contas.every((c: any) => c.setorAtual === "enviado_convenio" && c.protocoloEnvioConvenio === "IPASGO-RPA-88450-OK")).toBe(true);
  });

  it("F2: falha fechado antes de acionar adapter quando arquivoId da fila é nulo (não inclui irmã de XML 999)", async () => {
    const c1 = criarConta(1, { arquivoXmlFinalId: 777 });
    const c2OutroXml = criarConta(2, { arquivoXmlFinalId: 999 });
    const fake = await criarBanco([c1, c2OutroXml], { arquivoId: null });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(fake.getState()[getTableName(fabricaContas)].every((c: any) => c.setorAtual === "limpeza_prontuario")).toBe(true);
  });

  it("F2: falha fechado antes de acionar adapter quando há irmã divergente ou ainda em fila", async () => {
    const c1 = criarConta(1, { statusSetor: "concluido", statusAuditoriaRegras: "conforme" });
    const c2Divergente = criarConta(2, { statusSetor: "fila", statusAuditoriaRegras: "divergente", totalDivergenciasRegras: 2 });
    const fake = await criarBanco([c1, c2Divergente]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando hashXml dos bytes em disco diverge do hash da fila", async () => {
    const c1 = criarConta(1);
    const fake = await criarBanco([c1], { hashXml: "f".repeat(64) });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando há irmã de Internação do mesmo lote retida em outro setor ou vinculada a outro XML", async () => {
    const c1 = criarConta(1, { arquivoXmlFinalId: 777 });
    const c2RetidaOutroSetor = criarConta(2, {
      setorAtual: "auditoria_interna",
      arquivoXmlFinalId: 999,
    });
    const fake = await criarBanco([c1, c2RetidaOutroSetor], {
      qtdGuias: 1,
      resumoGuiasJson: [{ numeroGuia: c1.numeroGuia }],
    });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
    expect(fake.getState()[getTableName(fabricaContas)][0].setorAtual).toBe("limpeza_prontuario");
  });

  it("F2: falha fechado quando o manifesto da fila omite irmã ou contém guia fantasma ausente", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const fake = await criarBanco([c1, c2], {
      qtdGuias: 2,
      resumoGuiasJson: [{ numeroGuia: c1.numeroGuia }, { numeroGuia: "GUIA-FANTASMA" }],
    });
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });

  it("F2: falha fechado quando lote multi-guia de Internação mistura conta SADT no mesmo arquivo XML", async () => {
    const c1 = criarConta(1);
    const c2 = criarConta(2);
    const c3Sadt = criarConta(3, { tipoAtendimento: "ambulatorio_sadt", numeroGuia: "SADT-G3" });
    const fake = await criarBanco([c1, c2, c3Sadt]);
    mocks.getDb.mockResolvedValue(fake.db);

    const res = await executarCicloEnvioXmlRpa({
      modoExecucao: "producao",
      estabelecimentosAutorizadosIds: [3],
      usuarioIdExecutor: 88,
    });

    expect(res.protocolados).toBe(0);
    expect(res.erros).toBe(1);
    expect(mocks.adapter).not.toHaveBeenCalled();
  });
  it.each(['snapshot-pendente','item-pendente','evidencia-ausente','xml-fantasma','ans-fila','total-fila'])('F2 rejeita %s antes do adapter real de serviço', async kind=> {
    const fake=await criarBanco([criarConta(1),criarConta(2)]);const st=fake.getState();
    if(kind==='snapshot-pendente')st[getTableName(contasConvenioResumo)][0].statusAnalise='pendente';
    if(kind==='item-pendente')st[getTableName(contasConvenioItens)][0].statusAnalise='pendente';
    if(kind==='evidencia-ausente')st[getTableName(contasConvenioResumo)][0].detalhesRisco=null;
    if(kind==='ans-fila')st[getTableName(filaEnvioXmlPortal)][0].registroAns='999999';
    if(kind==='total-fila')st[getTableName(filaEnvioXmlPortal)][0].valorTotal='0.00';
    if(kind==='xml-fantasma'){const old=mocks.readFileSync();const bytes=Buffer.from(old.toString().replaceAll('INT-G1','GUIA-FANTASMA'));mocks.readFileSync.mockReturnValue(bytes);mocks.protectedRead.mockResolvedValue(bytes);st[getTableName(filaEnvioXmlPortal)][0].hashXml=hashXmlSadt(bytes);st[getTableName(arquivos)][0].tamanho=bytes.length;}
    mocks.getDb.mockResolvedValue(fake.db);const result=await executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88});
    expect(mocks.adapter).not.toHaveBeenCalled();expect(result.protocolados).toBe(0);expect(st[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);
  });
  it('F2 auditoria integral alterada depois do ACK não publica nem permite reenvio',async()=>{
    const fake=await criarBanco([criarConta(1),criarConta(2)]);mocks.getDb.mockResolvedValue(fake.db);
    const retorno={estabelecimentoId:3,convenioId:55,loginSucesso:true,resultadosLotes:[{filaId:100,numeroLote:'88450',sucesso:true,status:'PROTOCOLADO',protocolo:'IPASGO-RPA-88450-OK'}]};
    mocks.adapter.mockImplementation(async()=>{fake.getState()[getTableName(contasConvenioItens)][0].statusAnalise='pendente';return retorno;});
    const run=()=>executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88});
    expect((await run()).protocolados).toBe(0);expect(fake.getState()[getTableName(fabricaContas)].every(c=>c.setorAtual==='limpeza_prontuario')).toBe(true);
    expect(fake.getState()[getTableName(filaEnvioXmlPortal)][0].statusEsteira).toBe('AGUARDANDO_PORTAL');await run();expect(mocks.adapter).toHaveBeenCalledTimes(1);
  });
it('PEER-F2 item pendente antes do adapter após claim não pode transmitir',async()=>{
 const fake=await criarBanco([criarConta(1),criarConta(2)]);mocks.getDb.mockResolvedValue(fake.db);
 const original=fake.db.update;fake.db.update=(table:any)=>{const u=original(table);const set=u.set;u.set=(values:any)=>{const q=set(values);const where=q.where;q.where=async(condition:any)=>{const out=await where(condition);if(table===filaEnvioXmlPortal&&values.statusEsteira==='PROCESSANDO_ROBO'){fake.getState()[getTableName(contasConvenioItens)][0].statusAnalise='pendente';}return out;};return q;};return u;};
 let itemStatusAtAdapter:any;const reply={estabelecimentoId:3,convenioId:55,loginSucesso:true,resultadosLotes:[{filaId:100,numeroLote:'88450',sucesso:true,status:'PROTOCOLADO',protocolo:'IPASGO-RPA-88450-OK'}]};mocks.adapter.mockImplementation(async()=>{itemStatusAtAdapter=fake.getState()[getTableName(contasConvenioItens)][0].statusAnalise;return reply;});
 const r=await executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88});
 console.log('PEER_F2_PRE_ADAPTER',JSON.stringify({itemStatusAtAdapter,adapterCalls:mocks.adapter.mock.calls.length,protocolados:r.protocolados,statusFila:fake.getState()[getTableName(filaEnvioXmlPortal)][0].statusEsteira}));expect(mocks.adapter).not.toHaveBeenCalled();
});

  it('F2 dispatch entra no adapter dentro da TX com fila/arquivo/snapshots/itens bloqueados',async()=>{
    const fake=await criarBanco([criarConta(1),criarConta(2)]);mocks.getDb.mockResolvedValue(fake.db);
    let active=false;const locked=new Set<string>();const tx=fake.db.transaction;
    fake.db.transaction=(fn:any)=>tx(async(conn:any)=>{active=true;locked.clear();const select=conn.select;conn.select=(...args:any[])=>{const q=select(...args),from=q.from;q.from=(table:any)=>{const c=from(table),lock=c.for;c.for=(kind:string)=>{expect(active).toBe(true);expect(kind).toBe('update');locked.add(getTableName(table));return lock(kind);};return c;};return q;};try{return await fn(conn);}finally{active=false;}});
    mocks.adapter.mockImplementation(async()=>{expect(active).toBe(true);for(const table of [filaEnvioXmlPortal,arquivos,fabricaContas,contasConvenioResumo,contasConvenioItens])expect(locked.has(getTableName(table))).toBe(true);return {estabelecimentoId:3,convenioId:55,loginSucesso:true,resultadosLotes:[{filaId:100,numeroLote:'88450',sucesso:true,status:'PROTOCOLADO',protocolo:'IPASGO-RPA-88450-OK'}]};});
    expect((await executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88})).protocolados).toBe(1);expect(mocks.adapter).toHaveBeenCalledTimes(1);
  });
  it('F2 dispatch COMMIT perdido após início do adapter mantém incerteza sem publicar/retry',async()=>{
    const fake=await criarBanco([criarConta(1),criarConta(2)]);mocks.getDb.mockResolvedValue(fake.db);const tx=fake.db.transaction;let calls=0;
    fake.db.transaction=async(fn:any)=>{calls++;const value=await tx(fn);if(calls===2)throw Error('SYNTHETIC_DISPATCH_COMMIT_REPLY_LOST');return value;};
    const run=()=>executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88});expect((await run()).protocolados).toBe(0);expect(fake.getState()[getTableName(fabricaContas)].every(c=>c.setorAtual==='limpeza_prontuario')).toBe(true);expect(fake.getState()[getTableName(filaEnvioXmlPortal)][0].statusEsteira).toBe('AGUARDANDO_PORTAL');await run();expect(mocks.adapter).toHaveBeenCalledTimes(1);
  });
  it('F2 identidade da fila alterada após claim recusa dispatch e não publica',async()=>{
    const fake=await criarBanco([criarConta(1),criarConta(2)]);mocks.getDb.mockResolvedValue(fake.db);const update=fake.db.update;
    fake.db.update=(table:any)=>{const u=update(table),set=u.set;u.set=(values:any)=>{const q=set(values),where=q.where;q.where=async(condition:any)=>{const r=await where(condition);if(table===filaEnvioXmlPortal&&values.statusEsteira==='PROCESSANDO_ROBO')fake.getState()[getTableName(filaEnvioXmlPortal)][0].caminhoArquivoXml='changed-after-claim.xml';return r;};return q;};return u;};
    expect((await executarCicloEnvioXmlRpa({modoExecucao:'producao',estabelecimentosAutorizadosIds:[3],usuarioIdExecutor:88})).protocolados).toBe(0);expect(mocks.adapter).not.toHaveBeenCalled();expect(fake.getState()[getTableName(fabricaHistoricoFluxo)]).toHaveLength(0);
  });
});

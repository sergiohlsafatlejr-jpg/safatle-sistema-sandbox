import { describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { TrpcContext } from "./_core/context";

const permMocks = vi.hoisted(() => ({
  exigirAcessoEstabelecimento: vi.fn(),
  exigirConvenioDoEstabelecimento: vi.fn(),
  verificarPermissaoEstabelecimento: vi.fn(),
  getDb: vi.fn(),
}));

vi.mock("./recursoGlosaPermissions", () => ({
  exigirAcessoEstabelecimento: permMocks.exigirAcessoEstabelecimento,
  exigirConvenioDoEstabelecimento: permMocks.exigirConvenioDoEstabelecimento,
}));

vi.mock("./db", async (orig) => {
  const actual = await orig<typeof import("./db")>();
  return {
    ...actual,
    getDb: permMocks.getDb,
    verificarPermissaoEstabelecimento: permMocks.verificarPermissaoEstabelecimento,
  };
});

import {
  enviarDemonstrativoParaLotes,
  MAX_ENVIAR_LOTES_ITENS,
} from "./enviarDemonstrativoParaLotes";
import { recursarItensMarcadosDemonstrativo } from "./recursarItensMarcadosDemonstrativo";
import { replicarJustificativaItensMarcadosDemonstrativo } from "./replicarJustificativaItensMarcadosDemonstrativo";
import { faturamentoUnificadoRouter } from "./routers/faturamentoUnificadoRouter";

const dialect = new MySqlDialect();

type DemoRow = Record<string, any>;
type RgRow = Record<string, any>;
type LoteRow = { id: number; estabelecimentoId: number; convenioId: number };

function baseDemo(id: number, extra: DemoRow = {}): DemoRow {
  return {
    id,
    estabelecimentoId: 7,
    convenio_id: 8,
    numero_guia: "24871831",
    codigo_item: "10101012",
    nome_beneficiario: "PACIENTE TESTE",
    data_pagamento: "2026-10-30",
    valor_glosa: "100.00",
    valor_recurso: "0.00",
    glosa_aceita: 0,
    classificacao_glosa: "recursar",
    classificacao_motivo: null,
    justificativa_recurso: "Justificativa técnica salva",
    recurso_status: "sem_recurso",
    recurso_id: null,
    glosaAcatadaSituacao: "sem_comprovacao",
    glosaAcatadaValor: "0.00",
    glosaAcatadaFonte: null,
    glosaAcatadaDataTextual: null,
    glosaAcatadaManualValor: "0.00",
    ...extra,
  };
}

function criarBancoFake(opts: {
  demos: DemoRow[];
  recursosGlosa?: RgRow[];
  lotes?: LoteRow[];
  failDemoUpdate?: boolean;
  failRgCancel?: boolean;
  headerSemCancelamento?: boolean;
  segundaReferenciaAposCount?: boolean;
  injectAfterReadback?: boolean;
}) {
  const demos = opts.demos.map(r => ({ ...r }));
  const rgs = (opts.recursosGlosa ?? []).map(r => ({ ...r }));
  const lotes = (opts.lotes ?? []).map(r => ({ ...r }));
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let commits = 0;
  let rollbacks = 0;

  const tx = {
    execute: vi.fn(async (q: any) => {
      const compiled = dialect.sqlToQuery(q);
      queries.push(compiled);
      const s = compiled.sql;

      if (s.includes("FROM demonstrativo d INNER JOIN convenios c")) {
        return [demos.map(r => ({ ...r }))];
      }

      if (s.includes("SELECT d.*,") && s.includes("FROM demonstrativo d")) {
        // Releitura por ID (últimos 2 parâmetros antes do FOR UPDATE são d.id e d.convenio_id)
        const id = Number(compiled.params[compiled.params.length - 2]);
        const row = demos.find(r => Number(r.id) === id);
        return [row ? [{ ...row }] : []];
      }

      if (s.includes("SELECT id FROM lotesRecurso")) {
        const [recId, estabId, convId] = compiled.params.map(Number);
        const found = lotes.filter(
          l => l.id === recId && l.estabelecimentoId === estabId && l.convenioId === convId,
        );
        return [found];
      }

      if (s.includes("SELECT id FROM demonstrativo") && s.includes("WHERE recurso_id =")) {
        const [recId,selfId] = compiled.params.map(Number);
        const found=demos.filter(r=>r.recurso_id!==null&&Number(r.recurso_id)===recId&&Number(r.id)!==selfId).slice(0,1).map(r=>({id:r.id}));
        if(opts.segundaReferenciaAposCount&&!demos.some(r=>r.id===99001)) demos.push(baseDemo(99001,{estabelecimentoId:99,recurso_id:recId,recurso_status:"recurso_criado"}));
        return [found];
      }
      if (s.includes("FROM recursosGlosa") && s.includes("SELECT id, estabelecimentoId")) {
        const [recId, estabId, convId, guia, codigo] = compiled.params;
        const found = rgs.filter(
          rg =>
            Number(rg.id) === Number(recId) &&
            Number(rg.estabelecimentoId) === Number(estabId) &&
            Number(rg.convenioId) === Number(convId) &&
            rg.guiaNumero === guia &&
            rg.codigoProcedimento === codigo,
        );
        return [found.map(r => ({ ...r }))];
      }

      if (s.trim().startsWith("UPDATE recursosGlosa")) {
        if (opts.failRgCancel) return [{ affectedRows: 0 }];
        const [rgId] = compiled.params.map(Number);
        const rg = rgs.find(r => Number(r.id) === rgId);
        if (!rg) return [{ affectedRows: 0 }];
        if (!opts.headerSemCancelamento) rg.status = "cancelado";
        return [{ affectedRows: 1 }];
      }

      if (s.trim().startsWith("UPDATE demonstrativo d")) {
        if (opts.failDemoUpdate) return [{ affectedRows: 0 }];
        const isLiberacaoLegado = s.includes("SET d.recurso_id = NULL");
        const valorFinal = String(compiled.params[0]);
        // localizar id pelo match do parâmetro (sempre está na lista e é o único id do registro)
        const target = demos.find(r =>
          compiled.params.some(p => Number(p) === Number(r.id)) &&
          (isLiberacaoLegado ? r.recurso_id !== null : r.recurso_id === null),
        );
        if (!target) return [{ affectedRows: 0 }];
        if (isLiberacaoLegado) target.recurso_id = null;
        target.recurso_status = "recurso_criado";
        target.valor_recurso = valorFinal;
        return [{ affectedRows: 1 }];
      }

      throw new Error(`Query inesperada no fake: ${s}`);
    }),
  };

  const db = {
    transaction: async (fn: (t: any) => Promise<any>) => {
      const snapDemos = demos.map(r => ({ ...r }));
      const snapRgs = rgs.map(r => ({ ...r }));
      try {
        const res = await fn(tx);
        commits++;
        return res;
      } catch (err) {
        demos.splice(0, demos.length, ...snapDemos);
        rgs.splice(0, rgs.length, ...snapRgs);
        rollbacks++;
        throw err;
      }
    },
  };

  return {
    db: db as any,
    demos,
    rgs,
    queries,
    stats: () => ({ commits, rollbacks }),
  };
}



const input=(id:number)=>({estabelecimentoId:7,convenioId:8,recebimentoIds:[id],userId:1});
const stub={id:9011,estabelecimentoId:7,convenioId:8,guiaNumero:"24871831",codigoProcedimento:"10101012",loteId:null,status:"pendente_envio",valorRecebido:null,valorRecuperado:null,dataEnvioRecurso:null,protocoloRecurso:null};
describe("QA235 controles independentes seguros",()=>{
 it("F1 preserva pendente e NULL sem promoção textual e sem UPDATE",async()=>{
  for(const classif of ['pendente',null]){const f=criarBancoFake({demos:[baseDemo(1102,{classificacao_glosa:classif,justificativa_recurso:null,classificacao_motivo:'TRIAGEM QA'})]});const r=await enviarDemonstrativoParaLotes(f.db,input(1102));expect(r.promovidos).toBe(0);expect(r.ignorados.semDecisaoRecursar).toBe(1);expect(f.demos[0].classificacao_glosa).toBe(classif);expect(f.queries.some(q=>q.sql.trim().startsWith('UPDATE'))).toBe(false);}
 });
 it("F1 PR194R1 NULL permite fallback somente recursar e vazio/whitespace nunca ressuscita defesa",async()=>{
  for(const classif of ['recursar','auto_recursar']) for(const justificativa of [null,'','  ']){const f=criarBancoFake({demos:[baseDemo(1111,{classificacao_glosa:classif,justificativa_recurso:justificativa,classificacao_motivo:'MOTIVO QA'})]});const r=await enviarDemonstrativoParaLotes(f.db,input(1111));expect(r.promovidos).toBe(justificativa===null?1:0);expect(f.demos[0].classificacao_glosa).toBe(classif);expect(f.demos[0].justificativa_recurso).toBe(justificativa);}
 });
 it("F2 dinheiro declarado igual canônico persistido para já pronto e promoção; zeros números e ausência",async()=>{
  for(const status of ['sem_recurso','recurso_criado']) for(const value of [null,undefined,0,'0.00','0.10','99.99']){const f=criarBancoFake({demos:[baseDemo(1120,{recurso_status:status,valor_recurso:value})]});const r=await enviarDemonstrativoParaLotes(f.db,input(1120));const persisted=f.demos[0].valor_recurso;const consumed=Number(persisted??f.demos[0].valor_glosa);expect(r.valorTotalLote).toBe(consumed);expect(r.totalElegiveisLote).toBe(1);expect(f.demos[0].classificacao_glosa).toBe('recursar');}
 });
 it("F2 inválidos falham fechado sem fallback glosa",async()=>{
  for(const value of ['-1.00','abc','100.123','',NaN,Infinity,'1e2','10000000000.00',{},true]){const f=criarBancoFake({demos:[baseDemo(1121,{valor_recurso:value})]});const r=await enviarDemonstrativoParaLotes(f.db,input(1121));expect(r.totalElegiveisLote).toBe(0);expect(r.ignorados.pagosOuConflito).toBe(1);expect(f.demos[0].valor_recurso).toBe(value);expect(f.queries.some(q=>q.sql.trim().startsWith('UPDATE'))).toBe(false);}
 });
 it("F4 witness global bounded LIMIT1 FOR UPDATE, cross-tenant ambiguidade não é ocultada",async()=>{
  const f=criarBancoFake({demos:[baseDemo(1130,{recurso_id:9011})],recursosGlosa:[stub],segundaReferenciaAposCount:true});await expect(enviarDemonstrativoParaLotes(f.db,input(1130))).rejects.toThrow(/Conflito concorrente/);expect(f.stats()).toEqual({commits:0,rollbacks:1});expect(f.rgs[0].status).toBe('pendente_envio');const witnesses=f.queries.filter(q=>q.sql.includes('WHERE recurso_id ='));expect(witnesses.length).toBe(2);for(const q of witnesses){expect(q.sql).toContain('LIMIT 1 FOR UPDATE');expect(q.sql).not.toContain('estabelecimentoId');}expect(f.queries.some(q=>q.sql.includes('COUNT(*) AS cnt'))).toBe(false);console.log('QA235_WITNESS_SQL',JSON.stringify(witnesses));
 });
 it("F5 affectedRows mentiroso rejeitado pelo readback e restaura estado",async()=>{
  const f=criarBancoFake({demos:[baseDemo(1140,{recurso_id:9011})],recursosGlosa:[stub],headerSemCancelamento:true});await expect(enviarDemonstrativoParaLotes(f.db,input(1140))).rejects.toThrow(/cancelamento.*falhou/);expect(f.stats()).toEqual({commits:0,rollbacks:1});expect(f.rgs[0].status).toBe('pendente_envio');expect(f.demos[0].recurso_id).toBe(9011);
 });
 it("F5 cancelamento e demo affectedRows zero causam rollback",async()=>{
  for(const key of ['failRgCancel','failDemoUpdate']){const f=criarBancoFake({demos:[baseDemo(1141,{recurso_id:9011})],recursosGlosa:[stub],[key]:true});await expect(enviarDemonstrativoParaLotes(f.db,input(1141))).rejects.toThrow(/não confirmada/);expect(f.stats()).toEqual({commits:0,rollbacks:1});expect(f.rgs[0].status).toBe('pendente_envio');expect(f.demos[0].recurso_id).toBe(9011);}
 });
 it("F6 COMMIT aplicado ACK perdido dá incerto, preserva aplicada e reconciliação idempotente não promove de novo",async()=>{
  const f=criarBancoFake({demos:[baseDemo(1150)]});permMocks.verificarPermissaoEstabelecimento.mockResolvedValue(true);permMocks.getDb.mockResolvedValue({transaction:async(fn:any)=>{await f.db.transaction(fn);throw Error('COMMIT_ACK_LOST_SYNTHETIC')}});const ctx={user:{id:1,role:'user',name:'QA'},req:{},res:{}} as TrpcContext;await expect(faturamentoUnificadoRouter.createCaller(ctx).enviarDemonstrativoParaLotes({estabelecimentoId:7,convenioId:8,recebimentoIds:[1150]})).rejects.toMatchObject({code:'INTERNAL_SERVER_ERROR',message:expect.stringMatching(/resultado pode ser incerto.*releitura independente.*Não houve repetição automática/)});expect(f.demos[0].recurso_status).toBe('recurso_criado');expect(f.stats().commits).toBe(1);const reconcile=await enviarDemonstrativoParaLotes(f.db,input(1150));expect(reconcile.jaProntos).toBe(1);expect(reconcile.promovidos).toBe(0);expect(reconcile.valorTotalLote).toBe(0);
 });
});

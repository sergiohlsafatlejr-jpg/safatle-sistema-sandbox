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




import {criarLoteRecurso} from './db';
describe('F2 preparação ao consumidor real Etapa3',()=>{
 it('valor anunciado igual total persistido de criarLoteRecurso incluindo zero/ausência/parcial',async()=>{
  for(const status of ['sem_recurso','recurso_criado'])for(const value of ['0.00',null,'23.45']){
   const id=1601;const f=criarBancoFake({demos:[baseDemo(id,{recurso_status:status,valor_recurso:value})]});const announced=await enviarDemonstrativoParaLotes(f.db,{estabelecimentoId:7,convenioId:8,recebimentoIds:[id],userId:1});let totals:any;const queries:any[]=[];
   const tx={execute:async(q:any)=>{const c=dialect.sqlToQuery(q);queries.push(c);if(c.sql.includes('SELECT id, COALESCE(valor_glosa')){expect(c.sql).toContain('COALESCE(valor_recurso, valor_glosa, 0)');return [[{id,valorGlosa:f.demos[0].valor_glosa,valorRecurso:f.demos[0].valor_recurso??f.demos[0].valor_glosa}]];}if(c.sql.includes('UPDATE demonstrativo'))return [{affectedRows:1}];throw Error('Unexpected consumer query '+c.sql)},insert:()=>({values:async(v:any)=>{totals=v;return [{insertId:9811}]}})};
   const database={transaction:async(fn:any)=>fn(tx)};await criarLoteRecurso({convenioId:8,estabelecimentoId:7,userId:1,recursosIds:[],demonstrativoIds:[id]},database);expect(Number(totals.valorTotalRecursado)).toBe(announced.valorTotalLote);expect(totals.status).toBe('pendente_envio');expect(totals.dataPrazoResposta).toBeNull();console.log('QA235_REAL_CONSUMER',JSON.stringify({status,value,announced:announced.valorTotalLote,persisted:totals.valorTotalRecursado,queries}));
  }
 });
});

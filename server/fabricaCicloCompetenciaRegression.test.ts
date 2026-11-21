import { describe, it, expect, vi, afterEach } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
const mock = vi.hoisted(() => ({ getDb: vi.fn(), permission: vi.fn() }));
vi.mock("./db", async original => ({ ...await original<any>(), getDb: mock.getDb, verificarPermissaoEstabelecimento: mock.permission }));
import { fabricaFaturamentoRouter } from "./routers/fabricaFaturamentoRouter";
import { convenios, convenioCalendarioFechamento } from "../drizzle/schema";
const dialect = new MySqlDialect();
function fixture({ failContext = false, mismatch = false, dia = 20 } = {}) {
 const captures: any[] = [];
 const rows = [{id:101,hospital_estabelecimento_id:20,convenio_id:10,data_entrada:'2026-11-05',data_alta:'2026-11-10',data_recebimento_safatle:'2026-11-12 08:00:00',setor_atual:'faturamento',status_setor:'fila',competencia_faturamento:'2026-11',valor_faturado_inicial:'0.10',created_at:'2026-11-12 08:00:00',updated_at:'2026-11-12 08:00:00'}, {id:102,hospital_estabelecimento_id:20,convenio_id:10,data_entrada:'2026-11-05',data_alta:'2026-11-10',data_recebimento_safatle:'2026-11-12 08:00:00',setor_atual:'faturamento',status_setor:'fila',competencia_faturamento:null,valor_faturado_inicial:'0.20',created_at:'2026-11-12 08:00:00',updated_at:'2026-11-12 08:00:00'}];
 const db:any = {select:vi.fn(()=>({from:(table:any)=>{
  const data=table===convenios?[{id:10,estabelecimentoId:20,modoFechamento:'regra_fixa',diaFechamento1:dia}]:table===convenioCalendarioFechamento?(mismatch?[{convenioId:10,estabelecimentoId:30,competencia:'2026-11',dataFechamento:'2026-11-15'}]:[]):[{id:20,ativo:'sim'}];
  let hasWhere=false; let pred:any; const q:any={where:(p:any)=>{hasWhere=true;pred=dialect.sqlToQuery(p);return q;},limit:()=>q,orderBy:()=>q,then:(ok:any,no:any)=>{captures.push({table:table===convenios?'convenios':table===convenioCalendarioFechamento?'calendar':'other',hasWhere,pred}); return (failContext && (table===convenios||table===convenioCalendarioFechamento)?Promise.reject(new Error('synthetic_context_failure')):Promise.resolve(data)).then(ok,no);}};return q;
 }})), execute:vi.fn(async (q:any)=>{const query=dialect.sqlToQuery(q);captures.push(query);const comp=query.params.find((p:any)=>typeof p==='string'&&/^2026-\d\d$/.test(p));const selected=comp?rows.filter(r=>(r.competencia_faturamento??r.data_recebimento_safatle.slice(0,7))===comp):rows; if(query.sql.includes('COUNT(*) as total'))return [[{total:selected.length}],[]];if(query.sql.includes('fc.*'))return [selected,[]];return [[],[]];})};
 mock.getDb.mockResolvedValue(db);mock.permission.mockResolvedValue(true);
 return {db,captures,rows};
}
const realCaller=()=>fabricaFaturamentoRouter.createCaller({user:{id:1,role:'admin',name:'Gestor sintético'},req:{},res:{}} as any);
afterEach(()=>vi.useRealTimers());

describe('Competência ativa, legado, SQL autorizado e falha fechada — RPC real/DB sintético',()=>{
 it('filtro/total/páginas seguem dezembro das duas contas roladas, persistida e NULL',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-21T10:00:00'));const f=fixture();
  const nov=await realCaller().listarContas({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-11'});expect(nov.contas).toEqual([]);expect(nov.total).toBe(0);
  const dec=await realCaller().listarContas({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-12',pageSize:1,page:1});expect(dec.contas.map(c=>c.id)).toEqual([101]);expect(dec.total).toBe(2);expect(dec.totalPages).toBe(2);expect(dec.contas[0].competenciaFaturamento).toBe('2026-12');
  const page2=await realCaller().listarContas({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-12',pageSize:1,page:2});expect(page2.contas.map(c=>c.id)).toEqual([102]);
  const queries=f.captures.filter(c=>c.sql);expect(queries.every(c=>!c.sql.includes('competencia_faturamento ='))).toBe(true);expect(queries.every(c=>!c.sql.includes('LIMIT'))).toBe(true);
  const contexts=f.captures.filter(c=>['convenios','calendar'].includes(c.table));expect(contexts.length).toBeGreaterThan(0);expect(contexts.every(c=>c.hasWhere)).toBe(true);expect(contexts.find(c=>c.table==='convenios').pred.params).toContain(20);expect(contexts.find(c=>c.table==='calendar'&&c.pred.sql.includes('EXISTS')).pred.sql).toContain('<=>');expect(contexts.find(c=>c.table==='calendar'&&c.pred.sql.includes('EXISTS')).pred.params).toContain(10);
 });
 it('rolagem temporal para janeiro sem regravar dados',async()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-21T10:00:00'));const f=fixture();const out=await realCaller().listarContas({hospitalEstabelecimentoId:20,competenciaFaturamento:'2027-01'});expect(out.total).toBe(2);expect(out.contas.every(c=>c.competenciaFaturamento==='2027-01')).toBe(true);expect(f.db.execute.mock.calls.every(([q])=>!dialect.sqlToQuery(q).sql.includes('UPDATE'))).toBe(true);});
 it('mudança regra dia20→25 atualiza avaliação no mesmo mês',async()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-21T10:00:00'));fixture({dia:25});const out=await realCaller().listarContas({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-11'});expect(out.total).toBe(2);expect(out.contas.every(c=>c.dataCorteConvenio==='2026-11-25')).toBe(true);});
 it('falha DB de contexto rejeita, nunca retorna ciclo fictício/default',async()=>{fixture({failContext:true});await expect(realCaller().listarContas({hospitalEstabelecimentoId:20})).rejects.toThrow('synthetic_context_failure');});
 it('calendário com dono divergente é rejeitado, não usa override estranho',async()=>{fixture({mismatch:true});await expect(realCaller().listarContas({hospitalEstabelecimentoId:20})).rejects.toThrow('Calendário inconsistente');});
 it('resumoSetores filtra IDs pela mesma competência ativa antes do agregado',async()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-21T10:00:00'));const f=fixture();await realCaller().resumoSetores({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-12'});const q=f.captures.find(q=>q.sql?.includes('GROUP BY setor_atual'));expect(q.params).toEqual(expect.arrayContaining([20,101,102]));expect(q.sql).not.toContain('DATE_FORMAT');});
 it('SADT seleciona IDs pelo mesmo ciclo ativo e mantém predicados hospital/tipo/setor',async()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-11-21T10:00:00'));const f=fixture();await realCaller().resumoLotesSadtLimpeza({hospitalEstabelecimentoId:20,competenciaFaturamento:'2026-12'});const q=f.captures.find(q=>q.sql?.includes('as hospitalEstabelecimentoId'));expect(q.params).toEqual(expect.arrayContaining([20,101,102]));expect(q.sql).toContain('ambulatorio_sadt');expect(q.sql).not.toContain('DATE_FORMAT');});
});

import {it,expect,vi} from 'vitest';
import {MySqlDialect} from 'drizzle-orm/mysql-core';
import {getTableName} from 'drizzle-orm';
import {TRPCError} from '@trpc/server';
vi.mock('./db.ts',async o=>({...await o<any>(),getDb:vi.fn(),verificarPermissaoEstabelecimento:vi.fn(async()=>true)}));
vi.mock('./hospitalScope.ts',()=>({ESTABELECIMENTO_CENTRAL_SAFATLE:2160001,exigirAcessoFabrica:vi.fn(),exigirHospitalProprietario:vi.fn(),resolverHospitaisAutorizados:vi.fn(async()=>[20]),autorizarLoteHospitalar:vi.fn()}));
import {getDb} from './db';
import {exigirHospitalProprietario} from './hospitalScope';
import {fabricaFaturamentoRouter} from './routers/fabricaFaturamentoRouter';
it('ADJ-R3 sincronização pré-autoriza TODAS as mudanças antes de primeira write',async()=>{
 const d=new MySqlDialect();const queries:any[]=[],committed:any[]=[];let staged:any[]=[];let commits=0;
 const profile=(id:number,hospital:number)=>({id,usuario_id:id,observacao:JSON.stringify({cargoSetor:'Faturista sintético',setoresPermitidos:['faturamento'],hospitaisPermitidos:[hospital],verRelatoriosGerenciais:false,ativo:true,somenteViaSafatle:true})});
 const profiles=[profile(88,20),profile(89,31)];
 vi.mocked(exigirHospitalProprietario).mockImplementation(async(_u:any,id:number)=>{if(id===31)throw new TRPCError({code:'FORBIDDEN',message:'SYNTHETIC_HOSPITAL31_DENY'})});
 const db:any={execute:async(q:any)=>{
  const c=d.sqlToQuery(q),s=c.sql.replace(/\s+/g,' ').trim();queries.push({sql:s,params:c.params});
  if(s.startsWith('INSERT')||s.startsWith('UPDATE')||s.startsWith('DELETE')){staged.push({sql:s,params:c.params});return [{affectedRows:1},[]]}
  if(s.includes('FROM users'))return [s.includes('FOR UPDATE')?[{id:c.params[0]}]:[{id:88,role:'user',name:'A'},{id:89,role:'user',name:'B'}],[]];
  if(s.includes('FROM fabrica_metas'))return [s.includes('usuario_id =')?profiles.filter(p=>p.usuario_id===Number(c.params[0])):profiles,[]];
  if(s.includes('FROM estabelecimentos'))return [[{id:20},{id:31}],[]];
  if(s.includes('FROM permissoesEstabelecimento'))return [[],[]];
  return [[],[]];
 },transaction:vi.fn(async(fn:any)=>{staged=[];try{const r=await fn(db);committed.push(...staged);commits++;return r}finally{staged=[]}})};
 vi.mocked(getDb).mockResolvedValue(db);
 const caller=fabricaFaturamentoRouter.createCaller({user:{id:71,role:'user',name:'Gestor sintético'},req:{},res:{}} as any);
 await expect(caller.liberarAcessoEquipeRecepcao()).rejects.toMatchObject({code:'FORBIDDEN'});
 console.log('INDEPENDENT_PARTIAL_SYNC='+JSON.stringify({commits,committed,queries}));
 expect(committed,'nenhum grant pode ser commitado antes de autorizar também hospital31').toHaveLength(0);
});

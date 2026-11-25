import { it, expect, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { getTableName } from 'drizzle-orm';
vi.mock('./db.ts', async o => ({ ...await o<any>(), getDb: vi.fn(), verificarPermissaoEstabelecimento: vi.fn(async () => true) }));
vi.mock('./hospitalScope.ts', () => ({ ESTABELECIMENTO_CENTRAL_SAFATLE:2160001, exigirAcessoFabrica:vi.fn(), exigirHospitalProprietario:vi.fn(), resolverHospitaisAutorizados:vi.fn(async()=>[20]), autorizarLoteHospitalar:vi.fn() }));
import {getDb} from './db';
import {fabricaFaturamentoRouter} from './routers/fabricaFaturamentoRouter';
it('ADJ-R2 remoção terminada não deixa assumirConta validada anteriormente atribuir conta ao removido', async () => {
 const dialect=new MySqlDialect();
 const profile={cargoSetor:'Faturista sintético',setoresPermitidos:['faturamento'],hospitaisPermitidos:[20],verRelatoriosGerenciais:false,ativo:true,somenteViaSafatle:true};
 let obs=JSON.stringify(profile); const account:any={id:3,hospitalEstabelecimentoId:20,setorAtual:'faturamento',statusSetor:'fila',responsavelAtualId:null};
 let perms:any[]=[{id:5,estabelecimentoId:20,somenteEsteira:'sim'}]; const events:any[]=[];
 let ready!:()=>void,release!:()=>void;const validated=new Promise<void>(r=>ready=r),hold=new Promise<void>(r=>release=r);
 const db:any={
  select:(fields:any)=>({from:(table:any)=>({where:()=>{
   if(getTableName(table)==='users')return {limit:async()=>{
    // Nome do destinatário é lido DEPOIS de exigirColaboradorNoEscopo em assumirConta.
    if(fields && Object.keys(fields).length===1 && 'name' in fields){events.push({event:'assignment_validated_waiting',active:JSON.parse(obs).ativo});ready();await hold;}
    return [{id:88,name:'Alvo sintético',role:'user'}];
   }};
   return Object.assign(Promise.resolve([{...account}]), {for:async()=>[{...account}]});
  }})}),
  execute:async(q:any)=>{
   const c=dialect.sqlToQuery(q),s=c.sql.replace(/\s+/g,' ').trim();events.push({event:'sql',sql:s,params:c.params});
   if(s.includes('FROM fabrica_metas'))return [[{id:11,usuario_id:88,observacao:obs}],[]];
   if(s.includes('FROM fabrica_contas')&&s.includes('FOR UPDATE'))return [[...(account.responsavelAtualId===88?[{...account}]:[])],[]];
   if(s.startsWith('DELETE')){perms=[];return [{affectedRows:1},[]]};
   if(s.includes('FROM permissoesEstabelecimento'))return [perms.map(p=>({...p})),[]];
   return [{affectedRows:1},[]];
  },
  update:()=>({set:(updates:any)=>({where:async()=>{Object.assign(account,updates);events.push({event:'assignment_write',active:JSON.parse(obs).ativo,responsavel:account.responsavelAtualId});return [{affectedRows:1}];}})}),
  insert:(table:any)=>({values:async(v:any)=>{if(getTableName(table)==='fabrica_metas')obs=v.observacao;events.push({event:'insert',table:getTableName(table)});return [{insertId:11}];}}),
  transaction:vi.fn(async(fn:any)=>{const r=await fn(db);events.push({event:'removal_commit',active:JSON.parse(obs).ativo,responsavel:account.responsavelAtualId});return r;})
 };
 vi.mocked(getDb).mockResolvedValue(db);
 const caller=fabricaFaturamentoRouter.createCaller({user:{id:71,role:'user',name:'Gestor sintético'},req:{},res:{}} as any);
 const assignment=caller.assumirConta({contaIds:[3],responsavelId:88});await validated;
 const removal=await caller.removerColaboradorEsteira({colaboradorId:88});
 expect(removal).toMatchObject({sucesso:true,contasDevolvidasFila:0});expect(JSON.parse(obs).ativo).toBe(false);expect(account.responsavelAtualId).toBeNull();
 release();let assignmentResult:any;try{assignmentResult=await assignment}catch(e){assignmentResult={rejected:String(e)}};
 console.log('INDEPENDENT_INTERLEAVING='+JSON.stringify({events,removal,assignmentResult,final:{profileActive:JSON.parse(obs).ativo,account,perms}}));
 expect(account.responsavelAtualId,'perfil ativo=false não pode receber conta após remoção confirmada').not.toBe(88);
});

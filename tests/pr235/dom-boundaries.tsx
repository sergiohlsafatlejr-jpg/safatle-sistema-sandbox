import React,{useState} from 'react';
const detail=[{id:23501,fonte:'demo',guia:'123456',codigoItem:'10101012',descricaoItem:'ITEM QA',valorFaturado:100,valorPago:0,qtde:1,codigo:'10101012',descricao:'ITEM QA',dataExecucao:'2026-10-01',valorGlosa:100,valorRecurso:0,justificativa:'DEFESA QA',justificativaRecurso:'DEFESA QA',classificacaoGlosa:'recursar',classificacao_glosa:'recursar',glosaAceita:0,convenioId:8,recursoId:null,glosaAcatadaSituacao:'sem_comprovacao',glosaAcatadaValor:'0.00'}];
const rows=[{guia:'123456',paciente:'QA SINTÉTICO',convenioId:8,convenio:'QA',itensGlosados:1,valorGlosa:100,valorRecurso:0,valorAceite:0,glosaAcatadaValor:'0.00',qtdGlosasAcatadas:0}];
const list={items:rows,totalPages:1,total:1,resumo:{totalValorGlosa:100,totalValorRecurso:0,totalValorAceite:0,totalValorNaoTrabalhado:0,percentualAnalise:100,totalValorGlosaAcatada:'0.00',totalItensGlosaAcatada:0,totalItensAcatamentoSemComprovacao:1,totalItensAcatamentoAmbiguo:0,totalItensAcatamentoInvalido:0,totalItensAcatamentoConflito:0,totalItens:1}};
const q:any={estab:7,user:1,fetching:false,detailFetching:false,error:false,placeholder:false,queries:[],mutations:[],toasts:[],invalidations:[],jobs:[],version:0,list,detail,holdReadback:false,readbackCount:0,applied:false}; (window as any).qa=q;
export const useEstabelecimento=()=>({estabelecimentoAtual:{id:q.estab,nome:'QA SINTÉTICO'}});
export const useAuth=()=>({user:q.user?{id:q.user,name:'QA',role:'admin'}:null,loading:false,isAuthenticated:!!q.user});
export const useSearch=()=>q.search||'';
export const useLocation=()=>['/recurso-glosa-demonstrativo',(url:string)=>{q.navigation=url}];
export const toast=Object.fromEntries(['success','warning','error','info'].map(k=>[k,(v:any)=>q.toasts.push({kind:k,text:v})]));
const query=(path:string,input:any)=>{
 let data:any=[];
 if(path.endsWith('itensGlosadosDemonstrativo'))data=q.list;
 if(path.includes('itensGlosadosDetalhe'))data=q.detail;
 if(path.endsWith('conveniosDemonstrativo'))data=[{convenioId:8,nome:'QA'}];
 return {data,isLoading:false,isFetching:q.fetching||(path.includes('Detalhe')&&q.detailFetching),isError:q.error,isPlaceholderData:q.placeholder,dataUpdatedAt:1+q.version,refetch:async()=>{q.readbackCount++; if(q.readbackMode==='error')throw Error('QA_READBACK_ERROR'); if(q.readbackMode==='fresh'){q.verifiedReadbacks=(q.verifiedReadbacks||0)+1;if(!path.includes("Detalhe"))q.version++;(window as any).qaRender();return {data,isSuccess:true,isFetching:false,isPlaceholderData:false,error:null,dataUpdatedAt:1+q.version};} return {};},isStale:false};
};
const result=()=>({success:true,promovidos:1,liberadosLegado:0,jaProntos:0,totalElegiveisLote:1,valorTotalLote:0,convenioIds:[8],datasPagamento:['2026-10-30'],ignorados:{foraDoRecorte:0,aceitos:0,semDecisaoRecursar:0,semJustificativa:0,jaEmLoteOuEnviado:0,pagosOuConflito:0}});
function clientBranch(path:string):any{return new Proxy({}, {get:(_t,k)=>k==='mutate'?((input:any)=>{q.mutations.push({path,input,user:q.user});return new Promise((resolve,reject)=>q.jobs.push({resolve:()=>{q.applied=true;resolve(result())},reject:()=>{q.applied=true;reject(Error('ACK_LOST_SYNTHETIC'))}}))}):clientBranch(path+'.'+String(k))})}
function utilBranch(path=''):any{return new Proxy(()=>{}, {get:(_t,k)=>k==='client'?clientBranch(''):['invalidate','cancel','refetch'].includes(String(k))?(async(input:any)=>{q.invalidations.push({path,op:k,input});if(q.holdReadback){q.fetching=true;(window as any).qaRender();await new Promise<void>(r=>q.releaseReadback=r);q.readbackCount++;q.version++;q.fetching=false;(window as any).qaRender();}}):utilBranch(path+'.'+String(k)),apply:async()=>{}})}
const utils:any=utilBranch();
function mutation(path:string,opts:any={}){const [pending,set]=useState(false);return {isPending:pending,mutate:async(input:any)=>{q.mutations.push({path,input,user:q.user});const origin=opts.onMutate?.(input);set(true);await Promise.resolve();set(false);opts.onSuccess?.(result(),input,origin);opts.onSettled?.(result(),null,input,origin)},reset:()=>{}}}
function branch(path:string):any{return new Proxy({}, {get:(_t,k)=>k==='useQuery'?((input:any)=>query(path,input)):k==='useMutation'?((o:any)=>mutation(path,o)):branch(path+'.'+String(k))})}
export const trpc:any=new Proxy({}, {get:(_t,k)=>k==='useUtils'?()=>utils:branch(String(k))});
export const Empty=()=>null;
export const LancamentoGlosaManualDialog=Empty,ContratoDossieModal=Empty,ImportarDecisoesGlosaDialog=Empty;
export default function EmptyDefault({children}:any){return <>{children}</>}

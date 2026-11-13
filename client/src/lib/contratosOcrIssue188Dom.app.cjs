'use strict';
// Apenas transporte tRPC, contexto e toast são sintéticos; página, dossiê,
// helpers, React, Radix e Tanstack são os reais, sem instrumentar o produto.
module.exports = String.raw`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider, useQuery, useMutation, notifyManager} from '@tanstack/react-query';
import {getQueryKey} from '@trpc/react-query';
import ContratosConvenios from '@/pages/ContratosConvenios';
import {iniciarProcessamentoDossie, contratoDossieProcessando} from '@/lib/contratoDossieIssue182';
import {dossieLegadoFixture, pendenteDossieFixture} from '@/lib/contratosOcrIssue188Integration.fixture';
const routerCapture:any=__OCR188_ROUTER_CAPTURE__;
const clone=(x:any)=>JSON.parse(JSON.stringify(x));
const contracts=[{id:7,convenioId:99,estabelecimentoId:10,numeroContrato:'CONTRATO A',status:'ativo'},{id:8,convenioId:99,estabelecimentoId:20,numeroContrato:'CONTRATO B',status:'ativo'}];
const docs:any={7:{id:42,contratoId:7,estabelecimentoId:10,nomeArquivo:'scan-sintetico-A.pdf',paginas:2,status:'ocr_necessario',tamanhoBytes:256,pontosImportantes:[],textoExtraido:'',downloadUrl:null},8:{id:43,contratoId:8,estabelecimentoId:20,nomeArquivo:'scan-sintetico-B.pdf',paginas:2,status:'ocr_necessario',tamanhoBytes:256,pontosImportantes:[],textoExtraido:'',downloadUrl:null}};
const extraDocs:any[]=[];
const dossie=(id:number)=>({contratoId:id,convenioId:99,convenio:'CONVENIO SINTETICO',estabelecimentoNome:'HOSPITAL FICTICIO OFFLINE',numeroContrato:'CONTRATO '+(id===7?'A':'B'),arquivo_saida:'sintetico.xlsx',dados_gerais:[],pontos_atencao:[],clausulas:[],remuneracao:[],reajustes:[],pendencias:[],documentos:[{id:docs[id].id,data:'12/11/2026',arquivo:docs[id].nomeArquivo,tipo:'Contrato',paginas:2,resumo:'FICTICIO',status:'OCR',statusLeitura:'ocr_necessario'}],tabela_valores:{titulo:'Tabela sintética',colunas:[],linhas:[]},resumo_executivo:{totalDocumentos:1,totalAlertasRed:0,totalAlertasYel:0,totalOportunidadesGrn:0,prazoFaturamento:'Não identificado',prazoRecursoGlosa:'Não identificado'}});
const qc=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity,staleTime:60000,refetchOnWindowFocus:false},mutations:{retry:false}}});
const calls:any[]=[],toasts:any[]=[],invalidations:any[]=[],events:any[]=[],pending:any={};
const key=(name:string,input:any)=>getQueryKey({_def:()=>({path:name.split('.')})} as any,input,'query');
const qkey=(name:string,input:any)=>key('contratosConvenios.'+name,input);
const dataFor=(route:string,input:any):any=>{
 const name=route.split('.').at(-1),id=input?.contratoId??7;
 if(route==='convenios.list')return [{id:99,nome:'Convênio Sintético'}];
 if(name==='listar')return contracts;
 if(name==='resumoDocumentos')return contracts.map(c=>({contratoId:c.id,quantidade:1}));
 if(name==='listarDocumentos')return docs[id]?[docs[id],...extraDocs.filter(d=>d.contratoId===id)]:[];
 if(name==='obterDocumento')return input.id===42?docs[7]:input.id===43?docs[8]:extraDocs.find(d=>d.id===input.id)??null;
 if(name==='obterDossie')return dossie(id);
 if(name==='auditarCobrancaXml')return {contratoId:id,resumo:{totalItensXml:0,totalGuiasXml:0,valorTotalCobradoXml:0,valorTotalDevidoContrato:0,valorPerdaSubfaturamento:0,valorRiscoGlosaAcimaTabela:0,qtdSubfaturados:0,qtdAcimaContrato:0,qtdConformes:0,qtdSemTabela:0,qtdGuiasSemSenha:0},resumoPorProcedimento:[],itens:[]};
 if(name==='auditarGlosasContrato')return {contratoId:id,resumo:{totalItensGlosados:0,valorTotalGlosado:0,valorContestavelContrato:0,qtdGlosaIndevidaTabela:0,qtdGlosaTotal:0,qtdJaComJustificativa:0},itens:[]};
 return [];
};
const modes:any={};
export const toast=new Proxy({}, {get:(_,kind)=>(message:any)=>toasts.push({kind,message})});
export const useLocation=()=>['/',()=>{}];
export function useEstabelecimento(){return React.useContext(Context);}
const Context=React.createContext<any>(null);
const utils:any={contratosConvenios:new Proxy({}, {get:(_,name)=>({invalidate:(input:any)=>{
 if(!input)throw Error('INVALIDATION_GLOBAL_FORBIDDEN');
 const route='contratosConvenios.'+String(name);invalidations.push({name:String(name),input:clone(input)});
 return qc.invalidateQueries({queryKey:key(route,input)});
}})})};
const groupProxy=(group:string)=>new Proxy({}, {get:(_,name)=>{
 const route=group+'.'+String(name);
 return {_def:()=>({path:route.split('.')}),useQuery:(input:any,opts:any={})=>{
  const k=key(route,input);
  return useQuery({queryKey:k,staleTime:60000,...opts,queryFn:()=>{
   const mode=modes[JSON.stringify(k)];
   if(mode==='error')throw Error('SYNTHETIC_PRIVATE_QUERY_DETAIL');
   if(mode==='pending')return new Promise(()=>{});
   return clone(dataFor(route,input));
  }});
 },useMutation:(opts:any={})=>useMutation({...opts,mutationKey:[route],mutationFn:(input:any)=>{
  calls.push({name:String(name),input:clone(input)});
  return new Promise((resolve,reject)=>{pending[String(name)]={resolve,reject,input};});
 }})};
}});
export const trpc:any={useUtils:()=>utils,contratosConvenios:groupProxy('contratosConvenios'),convenios:groupProxy('convenios')};
function App(){const [hospital,setHospital]=React.useState(0),[mounted,setMounted]=React.useState(true),[tick,setTick]=React.useState(0);audit.hospital=(id:number)=>setHospital(id);audit.mount=(v:boolean)=>setMounted(v);audit.rerender=()=>setTick(t=>t+1);return <Context.Provider value={{estabelecimentoAtual:{id:hospital},estabelecimentos:[{id:10},{id:20}]}}><aside data-preview-label>PRÉVIA SINTÉTICA — sem dados reais, sem publicação<br/><small>CSS DE TESTE IDENTIFICADO — não homologa o Portal; React/Radix/Tanstack reais, backend sintético offline.</small></aside><span hidden>{tick}</span>{mounted&&<ContratosConvenios/>}</Context.Provider>;}
let releaseLock:any;
const audit:any={qc,calls,toasts,invalidations,events,docs,contracts,pending,qkey,
 query(name:string,input:any){return qc.getQueryCache().find({queryKey:qkey(name,input),exact:true})!;},
 async fail(name:string,input:any){modes[JSON.stringify(qkey(name,input))]='error';await qc.refetchQueries({queryKey:qkey(name,input),exact:true});},
 pendingQuery(name:string,input:any){modes[JSON.stringify(qkey(name,input))]='pending';void qc.refetchQueries({queryKey:qkey(name,input),exact:true});},
 invalidate(name:string,input:any){void qc.invalidateQueries({queryKey:qkey(name,input),exact:true,refetchType:'none'});},
 expire(name:string,input:any){audit.query(name,input).setState({dataUpdatedAt:Date.now()-60001});},
 replace(name:string,input:any,data:any){qc.setQueryData(qkey(name,input),clone(data));},
 remove(name:string,input:any){qc.removeQueries({queryKey:qkey(name,input),exact:true});},
 holdReact(){audit.scheduled=[];notifyManager.setScheduler(cb=>audit.scheduled.push(cb));},
 releaseReact(){notifyManager.setScheduler(cb=>setTimeout(cb,0));for(const cb of audit.scheduled??[])cb();},
 button(label:string){const b=[...document.querySelectorAll('button')].find(b=>b.textContent?.includes(label));if(!b)throw Error('BOTAO AUSENTE '+label);return b;},
 capture(label:string){const b=audit.button(label),props=(b as any)[Object.keys(b).find(k=>k.startsWith('__reactProps$'))!];if(!props?.onClick)throw Error('HANDLER REACT AUSENTE');audit.captured=props.onClick;},
 invoke(){audit.captured({});},
 lock(){releaseLock=iniciarProcessamentoDossie(7);},unlock(){releaseLock?.();},locked(id=7){return contratoDossieProcessando(id);},
 resolve(name:string,result:any){pending[name]?.resolve(result);},reject(name:string){pending[name]?.reject(new Error('SYNTHETIC_SQL_PRIVATE_DETAIL'));},
 dossieResult(caso:string){return clone(routerCapture?.results?.[caso]??dossieLegadoFixture(dossie(7),caso as any));},
 rejectDossie(){const error=routerCapture?.errors?.pendente??pendenteDossieFixture;pending.gerarDossieIA?.reject(Object.assign(new Error(error.message),{data:{code:error.code}}));},
 rejectDossieFailure(){const error=routerCapture?.errors?.falha??{code:'INTERNAL_SERVER_ERROR',message:'Não foi possível concluir a operação contratual. Gravações de OCR confirmadas em ações anteriores não são desfeitas.'};pending.gerarDossieIA?.reject(Object.assign(new Error(error.message),{data:{code:error.code}}));},
 partialResult(){const captured=routerCapture?.proofs?.parcial?.result;if(!captured)return audit.result('executarOcrContrato',{success:false,status:'parcial',integral:false,persistido:false,concluidos:1,falhas:1,totalPendentesOcr:2,permanecemOcr:1,efeitos:{documentosPersistidos:1,alteracoesParciais:true}});const r=clone(captured);r.operacaoId=pending.executarOcrContrato.input.operacaoId;for(const d of r.documentos)d.operacaoId=r.operacaoId;return r;},
 addSecondDocument(){extraDocs.push({...docs[7],id:44,nomeArquivo:'scan-sintetico-A-2.pdf'});},
 result(name:string,overrides:any={}){const input=pending[name]?.input??{},id=input.id??42,contract=id===43?8:input.contratoId??7;const common={id,contratoId:contract,estabelecimentoId:contract===7?10:20,operacaoId:input.operacaoId,success:true,status:'concluido',ocrExecutado:true,integral:true,persistido:true,motivo:null,efeitos:{documentosPersistidos:1,alteracoesParciais:false},executados:1,concluidos:1,falhas:0,cancelados:0,paginas:2,paginasTotal:2,paginasLidas:2};return name==='executarOcrContrato'?{...common,totalPendentesOcr:1,permanecemOcr:0,documentos:[common],...overrides}:{...common,...overrides};},
 expireFollowup(){for(const cb of audit.followupTimers.values())cb();audit.followupTimers.clear();},
 followupTimers:new Map(),
};
// Relógio sintético apenas para o prazo local de acompanhamento. Não encurta
// nenhum deadline do produto nem resolve promessa backend pendente.
const nativeSetTimeout=window.setTimeout.bind(window),nativeClearTimeout=window.clearTimeout.bind(window);let timerId=900000;
window.setTimeout=((cb:any,delay?:number,...args:any[])=>{if(delay===185000){const id=++timerId;audit.followupTimers.set(id,()=>cb(...args));return id;}return nativeSetTimeout(cb,delay,...args);}) as any;
window.clearTimeout=((id:number)=>{audit.followupTimers.delete(id);nativeClearTimeout(id);}) as any;
qc.getQueryCache().subscribe(e=>events.push({type:e.type,key:e.query.queryKey,status:e.query.state.status,fetchStatus:e.query.state.fetchStatus}));
(window as any).audit=audit;
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={qc}><App/></QueryClientProvider>);
`;

import fs from 'node:fs'; import {execFile} from 'node:child_process'; import {promisify} from 'node:util'; import {pathToFileURL} from 'node:url'; import {build} from 'esbuild'; import path from 'node:path';
const run=promisify(execFile),root=process.cwd(),p=process.env.QA_OUTPUT_DIR||path.join(root,'dist/qa235'),r=p,mock=path.join(root,'tests/pr235/dom-boundaries.tsx');fs.mkdirSync(p,{recursive:true});
await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import Page from './client/src/pages/RecursoGlosaDemonstrativo';const root=createRoot(document.getElementById('root'));let key=0;const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});window.qaResetCache=()=>client.clear();window.qaRender=()=>root.render(<QueryClientProvider client={client}><Page key={key}/></QueryClientProvider>);window.qaRemount=()=>{key++;window.qaRender()};window.qaUnmount=()=>root.render(null);window.qaRender();`,resolveDir:root,loader:'tsx'},bundle:true,outfile:p+'/dom-bundle-reconcile.js',format:'iife',platform:'browser',jsx:'automatic',alias:{'@':root+'/client/src','@shared':root+'/shared'},plugins:[{name:'memory-only-boundaries',setup(b){b.onResolve({filter:/^(wouter|sonner)$/},()=>({path:mock}));b.onResolve({filter:/(@\/lib\/trpc|EstabelecimentoContext|_core\/hooks\/useAuth|LancamentoGlosaManualDialog|ContratoDossieModal|ImportarDecisoesGlosaDialog)/},()=>({path:mock}));}}]});
const script=String.raw`
const wait=ms=>new Promise(r=>setTimeout(r,ms)),button=txt=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===txt),label='Confirmar e abrir Lotes XML / Excel';let cases=[];const snap=()=>({dialog:document.querySelector('[role="dialog"]')?.textContent||null,disabled:button(label)?.disabled??null,mutations:qa.mutations.length,toasts:[...qa.toasts],navigation:qa.navigation||null,user:qa.user,fetching:qa.fetching,invalidations:[...qa.invalidations]});const handler=b=>b?.[Object.keys(b).find(k=>k.startsWith('__reactProps$'))]?.onClick;
async function reset(){qaResetCache();Object.assign(qa,{estab:7,user:1,fetching:false,detailFetching:false,error:false,placeholder:false,version:0,mutations:[],toasts:[],invalidations:[],jobs:[],navigation:null,holdReadback:false,readbackCount:0,applied:false,verifiedReadbacks:0,readbackMode:"none"});qaRemount();await wait(100);}
async function open(){const expand=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Expandir guia 123456');if(document.querySelector('[data-detalhe-id]')){}else if(expand)expand.click();else {const row=[...document.querySelectorAll('tr')].find(x=>x.textContent.includes('123456'));if(!row)throw Error('guide row missing');row.click();}await wait(80);const c=document.querySelector('[aria-label="Selecionar guia 123456"]');if(!c)throw Error('checkbox missing');if(c.getAttribute('aria-checked')!=='true')c.click();await wait(40);const b=button('Enviar para Lotes XML / Excel (1 guia)');if(!b||b.disabled)throw Error('open button missing/disabled; '+JSON.stringify({buttons:[...document.querySelectorAll('button')].map(b=>({t:b.textContent.trim(),d:b.disabled})),aria:[...document.querySelectorAll('[aria-label]')].map(x=>x.getAttribute('aria-label'))}));b.click();await wait(40);if(!button(label)||button(label).disabled)throw Error('valid confirm missing');return handler(button(label));}
async function invalid(name,change,restore){await reset();const h=await open();const before=snap();change();qaRender();await wait(60);h?.({});const after=snap();if(restore){restore();qaRender();await wait(60);h?.({});}const end=snap();cases.push({name,before,after,end,pass:before.dialog!==null&&after.dialog===null&&end.mutations===0});}
async function main(){await wait(250);
// Reprodução antiga dom235: usuário1->2 e fetching=true, sem expectativa defeituosa adulterada.
await invalid('dom235_antigo_usuario1_2_refresh',()=>{qa.user=2;qa.fetching=true});
await invalid('refresh_sem_troca_usuario',()=>qa.fetching=true,()=>qa.fetching=false);
await invalid('sessao_A_B_A',()=>qa.user=2,()=>qa.user=1);
await invalid('hospital_A_B_A',()=>qa.estab=9,()=>qa.estab=7);
await invalid('cache_nova_identidade_mesmo_timestamp',()=>qa.list={...qa.list,items:[...qa.list.items]});
await invalid('revisao_dataUpdatedAt',()=>qa.version++);
await invalid('detalhe_refetch',()=>qa.detailFetching=true,()=>qa.detailFetching=false);
await invalid('placeholder',()=>qa.placeholder=true,()=>qa.placeholder=false);
await invalid('erro_query',()=>qa.error=true,()=>qa.error=false);
await reset();const h=await open();h?.({});h?.({});await wait(50);const pending=snap();qa.jobs[0]?.resolve();await wait(90);const end=snap();cases.push({name:'confirm_pre_await_double_click_success_zero',pending,end,pass:qa.mutations.length===1&&qa.toasts.some(t=>t.kind==='success'&&t.text.includes('0,00'))&&!!qa.navigation});
await reset();await open();button(label).click();await wait(30);qa.user=2;qaRender();await wait(40);qa.jobs[0]?.resolve();await wait(80);cases.push({name:'late_success_user2_no_navigation_origin_invalidated',end:snap(),pass:qa.mutations.length===1&&!qa.navigation&&qa.toasts.length===0&&qa.invalidations.some(x=>x.input?.estabelecimentoId===7)});
await reset();await open();button(label).click();await wait(30);qa.estab=9;qaRender();await wait(40);qa.estab=7;qaRender();await wait(40);qa.jobs[0]?.reject();await wait(80);cases.push({name:'late_error_ABA_no_feedback_origin_invalidated',end:snap(),pass:qa.mutations.length===1&&!qa.navigation&&qa.toasts.length===0&&qa.invalidations.some(x=>x.input?.estabelecimentoId===7)});
await reset();await open();button(label).click();await wait(30);qaUnmount();await wait(60);qa.jobs[0]?.resolve();await wait(80);cases.push({name:'late_success_unmount_origin_invalidated',end:snap(),pass:qa.mutations.length===1&&!qa.navigation&&qa.toasts.length===0&&qa.invalidations.length>0});
await reset();await open();button(label).click();await wait(30);qa.holdReadback=true;qa.jobs[0]?.reject();await wait(90);const uncertain=snap();const before=qa.mutations.length;button('Enviar para Lotes XML / Excel (1 guia)')?.click();await wait(40);cases.push({name:'commit_applied_ack_lost_explicit_uncertain_readback_no_retry',uncertain,end:snap(),pass:qa.applied&&qa.toasts.some(t=>/resultado pode ser incerto.*releitura independente/i.test(t.text))&&!qa.navigation&&qa.mutations.length===before&&qa.fetching&&qa.invalidations.length>0});
await reset();const oldHandler=await open();button(label).click();await wait(30);qa.jobs[0]?.reject();await wait(90);const postError=snap();const readbacksBefore=qa.readbackCount;button('Enviar para Lotes XML / Excel (1 guia)')?.click();await wait(40);(handler(button(label))||oldHandler)?.({});await wait(40);cases.push({name:'F6_safe_requires_verified_readback_before_retry_when_invalidations_resolve_without_new_data',postError,end:snap(),verifiedReadbacks:readbacksBefore,pass:readbacksBefore===0&&qa.mutations.length===1});
await reset();await open();button(label).click();await wait(30);qa.jobs[0]?.reject();await wait(90);qaRemount();await wait(120);cases.push({name:'F6_remount_does_not_clear_uncertain_latch',end:snap(),pass:!!button('Reler resultado incerto')&&qa.mutations.length===1});
await reset();const stale=await open();button(label).click();await wait(30);qa.jobs[0]?.reject();await wait(90);button('Reler resultado incerto')?.click();await wait(100);stale?.({});cases.push({name:'F6_refetch_resolves_without_observer_data_stays_blocked',end:snap(),pass:!button('Revisei a leitura nova; liberar nova seleção')&&qa.mutations.length===1});
qa.readbackMode='error';button('Reler resultado incerto')?.click();await wait(100);stale?.({});cases.push({name:'F6_readback_error_stays_blocked',end:snap(),pass:!button('Revisei a leitura nova; liberar nova seleção')&&qa.mutations.length===1});
qa.readbackMode='fresh';button('Reler resultado incerto')?.click();await wait(120);const fresh=snap();stale?.({});cases.push({name:'F6_fresh_readback_alone_not_consent',end:snap(),pass:!!button('Revisei a leitura nova; liberar nova seleção')&&qa.mutations.length===1});
button('Revisei a leitura nova; liberar nova seleção')?.click();await wait(100);stale?.({});const freshHandler=await open();button(label).click();await wait(50);cases.push({name:'F6_new_review_selection_confirmation_permits_legitimate_retry',fresh,end:snap(),pass:qa.verifiedReadbacks===2&&qa.mutations.length===2});

// Regressões peer: o handler retido não pode consentir uma geração de leitura nova.
async function staleReview(name,change,restore){
 await reset();await open();button(label).click();await wait(30);qa.jobs[0]?.reject();await wait(90);qa.readbackMode='fresh';button('Reler resultado incerto')?.click();await wait(120);
 const reviewHandler=handler(button('Revisei a leitura nova; liberar nova seleção'));if(!reviewHandler)throw Error('fresh review handler missing');
 change();qaRender();await wait(80);reviewHandler?.({});await wait(100);
 if(restore){restore();qaRender();await wait(80);reviewHandler?.({});await wait(100);}
 const afterStaleReview=snap();let attempted=false;try{await open();button(label).click();attempted=true;}catch(e){}await wait(50);
 cases.push({name,afterStaleReview,end:snap(),attempted,pass:!!button('Reler resultado incerto')&&qa.mutations.length===1});
}
await staleReview('PEER_F6_stale_review_handler_after_new_query_revision_cannot_unlock_or_retry',()=>qa.version++);
await staleReview('F6_stale_review_refetch_flags_ABA_cannot_unlock',()=>qa.fetching=true,()=>qa.fetching=false);
await staleReview('F6_stale_review_query_identity_cannot_unlock',()=>qa.list={...qa.list,items:[...qa.list.items]});
await staleReview('F6_stale_review_error_ABA_cannot_unlock',()=>qa.error=true,()=>qa.error=false);
await staleReview('F6_stale_review_placeholder_ABA_cannot_unlock',()=>qa.placeholder=true,()=>qa.placeholder=false);
// O handler antigo não libera, mas uma nova releitura+revisão explícita pode recuperar legitimamente.
qa.version++;qaRender();await wait(80);button('Reler resultado incerto')?.click();await wait(120);button('Revisei a leitura nova; liberar nova seleção')?.click();await wait(100);await open();button(label).click();await wait(50);
cases.push({name:'F6_new_readback_review_after_stale_handler_recovers_with_new_selection_modal',end:snap(),pass:qa.mutations.length===2&&qa.verifiedReadbacks===4});

// Regressão: envio por escopo e por guias marcadas SEM expandir detalhe de linha.
const baseList=qa.list;
await reset();qa.list={...baseList,resumo:{...baseList.resumo,totalValorRecurso:100}};qaRender();await wait(80);
const semDetalheBtns=[...document.querySelectorAll('button')].filter(b=>b.textContent.trim()==='Enviar para Lotes XML / Excel');
const semDetalheOk=!document.querySelector('[data-detalhe-id]')&&semDetalheBtns.length===2&&semDetalheBtns.every(b=>!b.disabled);
semDetalheBtns[0]?.click();await wait(40);button(label)?.click();await wait(30);qa.jobs[0]?.resolve();await wait(80);
cases.push({name:'collapsed_scope_buttons_enabled_and_submits_without_expanding_row',semDetalheOk,btns:semDetalheBtns.map(b=>b.disabled),end:snap(),pass:semDetalheOk&&qa.mutations.length===1&&!qa.mutations[0].input.guias&&!!qa.navigation});

await reset();qa.list={...baseList,resumo:{...baseList.resumo,totalValorRecurso:100}};qaRender();await wait(80);
const chkCollapsed=document.querySelector('[aria-label="Selecionar guia 123456"]');chkCollapsed?.click();await wait(40);
const guiaBtnCollapsed=button('Enviar para Lotes XML / Excel (1 guia)');
const guiaCollapsedEnabled=!document.querySelector('[data-detalhe-id]')&&!!guiaBtnCollapsed&&!guiaBtnCollapsed.disabled;
guiaBtnCollapsed?.click();await wait(40);button(label)?.click();await wait(30);qa.jobs[0]?.resolve();await wait(80);
cases.push({name:'collapsed_checkbox_guias_enabled_and_submits_without_expanding_row',guiaCollapsedEnabled,end:snap(),pass:guiaCollapsedEnabled&&qa.mutations.length===1&&JSON.stringify(qa.mutations[0].input.guias)==='["123456"]'&&!!qa.navigation});

await reset();qa.list={...baseList,resumo:{...baseList.resumo,totalValorRecurso:100}};qaRender();await wait(80);
document.querySelector('[aria-label="Selecionar guia 123456"]')?.click();await wait(40);
button('Enviar para Lotes XML / Excel (1 guia)')?.click();await wait(40);button(label)?.click();await wait(30);qa.jobs[0]?.reject();await wait(90);
button('Reler resultado incerto')?.click();await wait(90);
const blockedAfterEmpty=!button('Revisei a leitura nova; liberar nova seleção');
qa.readbackMode='fresh';button('Reler resultado incerto')?.click();await wait(120);
const reviewBtnCollapsed=button('Revisei a leitura nova; liberar nova seleção');
const staleReviewCollapsed=handler(reviewBtnCollapsed);
qa.version++;qaRender();await wait(60);staleReviewCollapsed?.({});await wait(60);
const staleCollapsedBlocked=!!button('Reler resultado incerto');
button('Reler resultado incerto')?.click();await wait(120);
button('Revisei a leitura nova; liberar nova seleção')?.click();await wait(100);
document.querySelector('[aria-label="Selecionar guia 123456"]')?.click();await wait(40);
button('Enviar para Lotes XML / Excel (1 guia)')?.click();await wait(40);button(label)?.click();await wait(30);qa.jobs[1]?.resolve();await wait(80);
cases.push({name:'collapsed_uncertain_commit_reconciles_without_expanding_detail',blockedAfterEmpty,staleCollapsedBlocked,verifiedReadbacks:qa.verifiedReadbacks,end:snap(),pass:blockedAfterEmpty&&staleCollapsedBlocked&&qa.verifiedReadbacks===2&&qa.mutations.length===2&&!!qa.navigation});
qa.list=baseList;

const result={component:'RecursoGlosaDemonstrativo real + ReactQuery real + Radix real',transport:'memory only; file://; no application server',cases,errors:qaErrors,passed:cases.filter(x=>x.pass).length,total:cases.length};const pre=document.createElement('pre');pre.id='qa-final';pre.textContent=JSON.stringify(result);document.body.appendChild(pre);}
main().catch(e=>{const pre=document.createElement('pre');pre.id='qa-final';pre.textContent=JSON.stringify({setupError:String(e.stack),cases,errors:qaErrors});document.body.appendChild(pre)});
`;
const html='<!doctype html><meta charset="UTF-8"><div id="root"></div><script>window.qaErrors=[];window.addEventListener("error",e=>qaErrors.push(e.message+" "+e.error?.stack));window.addEventListener("unhandledrejection",e=>qaErrors.push(String(e.reason)));</script><script>'+fs.readFileSync(p+'/dom-bundle-reconcile.js','utf8').replace(/<\/script/gi,'<\\/script')+'</script><script>'+script+'</script>';
fs.writeFileSync(p+'/dom235-final.html',html);
const chromeBin=process.env.CHROME_BIN||['/usr/bin/chromium','/usr/bin/google-chrome','C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(c=>fs.existsSync(c))||'/usr/bin/chromium';
const {stdout,stderr}=await run(chromeBin,['--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+p+'/chromium235','--virtual-time-budget=20000','--dump-dom',pathToFileURL(path.join(p,'dom235-final.html')).href],{encoding:'utf8',timeout:60000,maxBuffer:12e6});
fs.writeFileSync(r+'/dom235-final.html',stdout);fs.writeFileSync(r+'/dom235-final-chromium.log',stderr);const m=stdout.match(/<pre id="qa-final">([\s\S]*?)<\/pre>/);const decode=s=>s.replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>');if(!m)throw Error('DOM result missing');const data=JSON.parse(decode(m[1]));fs.writeFileSync(r+'/dom235-final.json',JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify({passed:data.passed,total:data.total,errors:data.errors,setupError:data.setupError}));if(data.setupError||data.errors.length||data.passed!==data.total)process.exitCode=1;

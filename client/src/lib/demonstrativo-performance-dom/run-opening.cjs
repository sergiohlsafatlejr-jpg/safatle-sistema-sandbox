#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),crypto=require('node:crypto'),zlib=require('node:zlib');
const ROOT=process.env.GLOSA_SOURCE_ROOT||path.resolve(__dirname,'../../../..'), OUT=process.env.GLOSA_PERFORMANCE_EVIDENCE_DIR,req=createRequire(path.join(ROOT,'package.json'));
if(process.env.DATABASE_URL!==''||process.env.APP_DATABASE_URL!=='')throw Error('DATABASE_URL e APP_DATABASE_URL devem estar explicitamente vazios');
if(!OUT||!path.isAbsolute(OUT)||OUT===ROOT||OUT.startsWith(ROOT+'/'))throw Error('GLOSA_PERFORMANCE_EVIDENCE_DIR deve ser privado, absoluto, fora do repositório');
if(!process.env.NODE_OPTIONS?.includes('--require'))throw Error('Network guard obrigatório em NODE_OPTIONS');
fs.mkdirSync(OUT,{recursive:true});
(async()=>{
 const pageSource=path.join(ROOT,'client/src/pages/RecursoGlosaDemonstrativo.tsx');const original=fs.readFileSync(pageSource,'utf8');
 // Contadores não mudam handlers, hooks, payloads ou JSX: transformação só em memória.
 const instrumented=original.replace('export default function RecursoGlosaDemonstrativo() {','export default function RecursoGlosaDemonstrativo() {\n window.perfCounters.pageRenders++;').replace('const exibicao = aceiteValorRecursoExibicao(row);','window.perfCounters.rowBodies++;\n const exibicao = aceiteValorRecursoExibicao(row);').replaceAll('JSON.stringify(', 'window.__perfStringify(');
 fs.writeFileSync(path.join(OUT,'instrumentation.json'),JSON.stringify({source:pageSource,sha256:crypto.createHash('sha256').update(original).digest('hex'),method:'Somente instrumentação em memória: contar execuções page/row e medir chamadas JSON.stringify da página. UI/hooks/handlers reais. Sem salvar fonte modificada no projeto.',replacements:3},null,2)+'\n');
 const bundle=await req('esbuild').build({entryPoints:[path.join(__dirname,'harness.fixture.tsx')],write:false,bundle:true,metafile:true,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(ROOT,'node_modules')],define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'private-boundaries',setup(build){
 build.onResolve({filter:/^perf:recurso$/},()=>({path:pageSource,namespace:'instrumented'}));build.onLoad({filter:/.*/,namespace:'instrumented'},()=>({contents:instrumented,loader:'tsx',resolveDir:path.dirname(pageSource)}));
 build.onLoad({filter:/DemonstrativoDetalheLinha\.tsx$/},a=>({contents:fs.readFileSync(a.path,'utf8').replace('const exibicao = aceiteValorRecursoExibicao(row);','window.perfCounters.rowBodies++; const exibicao = aceiteValorRecursoExibicao(row);'),loader:'tsx',resolveDir:path.dirname(a.path)}));
 build.onResolve({filter:/^@\//},a=>{if(a.path==='@/lib/trpc'||a.path==='@/contexts/EstabelecimentoContext')return {path:path.join(__dirname,'boundary.fixture.ts')};if(a.path==='@/_core/hooks/useAuth')return {path:a.path,namespace:'stub'};const p=path.join(ROOT,'client/src',a.path.slice(2));return {path:p+(fs.existsSync(p+'.tsx')?'.tsx':'.ts')};});
 build.onResolve({filter:/^@shared\//},a=>({path:path.join(ROOT,'shared',a.path.slice(8)+'.ts')}));build.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const useAuth=()=>({user:{id:901,name:"Usuário FICTÍCIO"}})',loader:'tsx'}));}}]});
 const js=bundle.outputFiles[0].text;if(js.includes('mysql2')||js.includes('DATABASE_URL'))throw Error('Import de banco/backend detectado');
 fs.writeFileSync(path.join(OUT,'bundle-inputs.json'),JSON.stringify(bundle.metafile,null,2)+'\n');
 const xlsxInputs=Object.entries(bundle.metafile.inputs).filter(([p])=>p.includes('/xlsx/')).map(([p,v])=>({path:p,bytes:v.bytes}));
 const evidence={type:'Chromium DOM real, componente real com contadores em memória, React/Radix/React Query reais; tRPC/auth/hospital sintéticos',source:pageSource,tests:[],selection:[],errors:[],warnings:[],synthetic:true,bundle:{developmentFixtureBytes:Buffer.byteLength(js),developmentFixtureGzipBytes:zlib.gzipSync(js).length,xlsxInputs,notProductionBundle:true}};
 const {default:puppeteer}=await import(require('node:url').pathToFileURL(req.resolve('puppeteer')).href);
 const browser=await puppeteer.launch({executablePath:'/usr/lib/chromium/chromium',dumpio:true,headless:true,pipe:true,userDataDir:path.join(OUT,'chromium-profile-opening'),args:['--no-sandbox','--disable-crash-reporter','--disable-breakpad','--disable-dev-shm-usage','--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']});
 let requests=0;
 try{const page=await browser.newPage();page.setDefaultTimeout(180000);await page.setViewport({width:2000,height:1200});await page.setRequestInterception(true);page.on('request',r=>{requests++;r.abort()});page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.warnings.push(m.text().slice(0,1000))});
 const css=fs.readFileSync(path.join(ROOT,'client/src/lib/decision-bridge-dom/product-baseline.css'),'utf8');
 await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><p>DADOS FICTÍCIOS — DOM REAL OFFLINE COM MOCKS — NÃO PORTAL</p><div id="root" style="padding:15px"></div></body></html>`);await page.addScriptTag({content:js});
 const pause=(ms=100)=>new Promise(r=>setTimeout(r,ms));const api=async(m,...a)=>{await page.evaluate((m,a)=>window.perfAudit[m](...a),m,a);await pause();};const snap=()=>page.evaluate(()=>window.perfAudit.snapshot());
 const fresh=async(n=100)=>{await api('fresh',n);await page.waitForFunction(()=>document.querySelector('[role=tabpanel][data-state=active] tbody')?.textContent?.includes('GUIA-FICTICIA'));};
 const expand=async()=>{await page.evaluate(()=>document.querySelector('[role=tabpanel][data-state=active] tbody tr').click());try { await page.waitForFunction(()=>document.querySelectorAll('[data-detalhe-id]').length===window.__n); } catch(e) { fs.writeFileSync(path.join(OUT,'timeout-state.json'),JSON.stringify({snapshot:await snap(),errors:evidence.errors,warnings:evidence.warnings},null,2));throw e;} await pause();};
 const click=async text=>{await page.evaluate(t=>{const n=[...document.querySelectorAll('button')].find(n=>n.textContent.includes(t));if(!n||n.disabled)throw Error(`Botão ausente/bloqueado ${t}`);n.click()},text);await pause();};
 const test=(name,ok,detail)=>{evidence.tests.push({name,ok,detail});console.log(`${ok?'PASS':'FAIL'} ${name}`)};
 await fresh(100);await page.evaluate(()=>window.__n=100);await api('holdContext',true);await api('mark');await expand();const waiting=await snap();test('contexto_contratual_pendente_nao_impede_detalhe',waiting.detailRows===100&&waiting.pending.includes('context'),{detailRows:waiting.detailRows,pending:waiting.pending,queries:waiting.queries,commits:waiting.commits,counters:waiting.counters});await api('resolve','context');
 evidence.opening=[];
 for(const n of (process.env.GLOSA_VOLUMES||'100,500,1000,5000').split(',').map(Number)){console.log(`MEASURE OPEN DOM ${n}`);await fresh(n);await page.evaluate(n=>window.__n=n,n);await api('mark');const q0=(await snap()).queries.length;const t=Date.now();await expand();const s=await snap();evidence.opening.push({n,runnerWallMsIncluding100msPause:Date.now()-t,queriesDelta:s.queries.slice(q0),detailRows:s.detailRows,commits:s.commits,counters:s.counters});}
 evidence.security={runnerEnv:'env -i, HOME/TMP/cache privados, guard NODE_OPTIONS obrigatório',attemptedRendererRequests:requests,externalRequestsSucceeded:0,database:'não importado, nenhuma conexão',backendStarted:false,sharedBrowser:false,prod:false};
 evidence.summary={tests:evidence.tests.length,passed:evidence.tests.filter(t=>t.ok).length,failed:evidence.tests.filter(t=>!t.ok).length,errors:evidence.errors.length};
 fs.writeFileSync(path.join(OUT,'opening-evidence.json'),JSON.stringify(evidence,null,2)+'\n');console.log('RESULT',JSON.stringify(evidence.summary));if(evidence.summary.failed||evidence.errors.length)process.exitCode=1;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

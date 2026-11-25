import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';
import { canonical0150 as canonical, validate0150ParentPublication as validate,
  validate0150ParentResponse as response, runRestricted0150ParentOperator as run } from './0150-operador-parent-supervisionado.mjs';
import { MIGRATION_TAG as tag, PRODUCT_REVISION as product, EXPECTED_SQL_SHA256 as sql, RESERVATION_REFERENCE as reservation } from './0150-permissoes-esteira-restrita.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const clone=x=>structuredClone(x);
const task='5n5Kc833dtcKaAhr1rbE27';
const trust='Parent-native-task-and-Issue34-supervision-v1';
const ev=(service,tool,at)=>({file:'synthetic-result.json',sha256:sha('synthetic-result'),service,tool,resultReference:'synthetic-result-ref',capturedAt:at});
// Estritamente sintético, jamais publicado no control path real; nenhum teste chama driver/mysql real.
function fixture() {
 const now=Date.now(), revision='a'.repeat(40), tree='b'.repeat(40);
 const review={kind:'detached-technical-review-v1',revision,tree,fileSha256:{'scripts/migrations/synthetic.mjs':'c'.repeat(64)},reviewer:'synthetic-peer',
   report:{file:'synthetic-review.json',sha256:sha('synthetic-review'),sourceReference:'synthetic-peer-report'},provenance:sha('synthetic-peer-provenance')};
 const m={approvedBy:'Sergio',issue:34,scope:[tag],approvalRevision:revision,reviewRevision:revision,reviewReference:review.report.sourceReference,
   gitRevision:revision,gitTree:tree,exactSql:sql,fileSha256:review.fileSha256,productRevision:product,procedureRevision:revision,procedureReference:'synthetic-procedure',
   physicalContract:{alteredTables:1,addedColumns:1,statements:1,rowCountInvariant:true},canonicalTarget:{reference:'synthetic-target',host:'test.invalid',databaseName:'synthetic',serverProduct:'tidb',serverVersion:'TiDB synthetic',certificateFingerprint:'d'.repeat(64)},
   authorization:{reference:'synthetic-delegation',operator:'synthetic-parent',operation:'applyRestricted0150',only0150:true,approvedBy:'Sergio',productRevision:product,procedureRevision:revision},
   reservation:{reference:reservation,preparationOnly:false,issue:34,status:'MIGRAÇÃO RESERVADA',exclusive:true,migrationTag:tag,revision,operator:'synthetic-parent'},
   backupExceptionOrProof:{kind:'exception',migrationTag:tag,approvedBy:'Sergio',confirmed:true,confirmationReference:'synthetic-confirmation',riskReference:'synthetic-risks',exceptionAuthorized:true,waivedRequirements:['backup','recovery','homologation']},
   window:{approvedBy:'Sergio',exclusive:true,reference:'synthetic-window',issuedAt:now-100,expiresAt:now+200000}};
 const a={kind:'original-user-exact-0150-approval-v1',manifest:m,presentation:{sha256:sha('synthetic-presentation'),revision,tree,reviewSha256:sha(canonical(review)),exactSql:sql,manifestSha256:sha(canonical(m)),targetPort:4000,runId:'synthetic-run-001',immutableReference:'synthetic-presentation-ref'},
   originalUser:{taskId:task,eventId:'synthetic-user-event',role:'user',senderIdSha256:sha('synthetic-sender'),textSha256:sha('synthetic-approval'),approvedPresentationSha256:sha('synthetic-presentation'),captured:ev('manus-tasks','read_task_conversation',now-50),explicit0150Approval:true},
   issueCoordination:ev('github','issue34-read',now-50)};
const c={kind:'parent-supervised-single-run-v1',trustModel:trust,trustAcceptedBySergio:true,taskId:task,scope:[tag],operator:'synthetic-parent',runId:'synthetic-run-001',manifestSha256:sha(canonical(m)),approvalSha256:sha(canonical(a)),reviewSha256:sha(canonical(review)),configurationSha256:sha('synthetic-config'),targetPort:4000,checkpointTimeoutMs:100,authorBinding:{role:'user',senderIdSha256:sha('synthetic-sender'),bindingReference:'synthetic-binding'},acceptanceReference:'synthetic-trust-acceptance'};
 return {now,c,a,review,m,pack(){return validate(canonical(c),canonical(a),canonical(review),now);}, repin(){a.presentation.manifestSha256=sha(canonical(m));c.manifestSha256=sha(canonical(m));c.approvalSha256=sha(canonical(a));c.reviewSha256=sha(canonical(review));}};
}
function checkpoint(f) {
 const requestedAt=Date.now();
 const q={kind:'parent-checkpoint-request-v1',taskId:task,runId:f.c.runId,sequence:1,nonce:'e'.repeat(48),checkpoint:'core-authority-1',manifestSha256:f.c.manifestSha256,requestedAt,deadline:requestedAt+100};
 const r={kind:'fresh-parent-checkpoint-v1',taskId:task,runId:f.c.runId,sequence:1,nonce:q.nonce,checkpoint:q.checkpoint,requestSha256:sha(canonical(q)),manifestSha256:f.c.manifestSha256,approvalSha256:f.c.approvalSha256,reviewSha256:f.c.reviewSha256,capturedAt:requestedAt,expiresAt:requestedAt+100,decision:'continue',originalEventId:f.a.originalUser.eventId,presentationSha256:f.a.presentation.sha256,taskRead:ev('manus-tasks','read_task_conversation',requestedAt),issueRead:ev('github','issue34-read',requestedAt)};
 return {q,r,now:requestedAt};
}
// Adapter de TESTE sem runner: extrai helpers privados para memória, não expõe setter/policy operacional.
const source=await fs.readFile(new URL('./0150-operador-parent-supervisionado.mjs',import.meta.url),'utf8');
const helpers=source.slice(0,source.indexOf('/** Entrada explícita,'))
 .replace("'./0150-permissoes-esteira-restrita.mjs'",JSON.stringify(new URL('./0150-permissoes-esteira-restrita.mjs',import.meta.url).href))
 .replace("path.dirname(fileURLToPath(import.meta.url))",JSON.stringify(new URL('./',import.meta.url).pathname))
 + '\nexport {deadlineBudget,boundedMysql,consume,readPrivate,createExclusive,bridge,configuration};';
const adapter=await import('data:text/javascript;base64,'+Buffer.from(helpers).toString('base64'));
let dir;
test.before(async()=>{dir=await fs.mkdtemp(process.env.TMPDIR+'/parent0150-test-');await fs.chmod(dir,0o700);});
test.after(async()=>{await fs.rm(dir,{recursive:true,force:true});});
test('PARENT-01 default deny ignores caller options/getters/driver and policy',async()=>{
 let reads=0;const opts=new Proxy({}, {get(){reads++;throw Error('options');},ownKeys(){reads++;throw Error('options');}});
 for(const arg of [undefined,opts,{policy:fixture().c,enabled:true,mysql:{createConnection(){reads++;}}}]) {
  const r=await run(arg);assert.equal(r.ok,false);assert.equal(r.reason,'parent_control_not_configured');assert.equal(r.operationalProductionReady,false);
 }assert.equal(reads,0);
});
test('PARENT-02 import no fs IO and no authority read',async()=>{
 const old=fs.open;let reads=0;fs.open=async()=>{reads++;throw Error('no import IO');};syncBuiltinESMExports();
 try{await import('./0150-operador-parent-supervisionado.mjs?inert-import');assert.equal(reads,0);}finally{fs.open=old;syncBuiltinESMExports();}
});
test('PARENT-03 synthetic publication only validates format, no second operational approval',()=>{const f=fixture();assert.equal(f.pack().manifest.approvedBy,'Sergio');assert.equal(Object.hasOwn(f.c,'publicKeyPem'),false);});
test('PARENT-04 canonical duplicate/extra/oversize/getter/symbol/prototype denied',()=>{
 const f=fixture(), c=canonical(f.c);for(const bad of [c+'\n',c.replace('{','{"kind":"duplicate",'),canonical({...f.c,extra:1}),' '.repeat(262145),'{broken'])assert.throws(()=>validate(bad,canonical(f.a),canonical(f.review),f.now));
 let calls=0;assert.throws(()=>canonical({get value(){calls++;return 1;}}));assert.equal(calls,0);assert.throws(()=>canonical({[Symbol()]:1}));assert.throws(()=>canonical(Object.create({x:1})));
});
for(const [name,mutate] of [
 ['missing trust',f=>f.c.trustAcceptedBySergio=false],['unauthorized operator',f=>f.c.operator='unauthorized'],
 ['source task',f=>f.a.originalUser.taskId='wrong-task'],['agent role',f=>f.a.originalUser.role='assistant'],
 ['identity binding',f=>f.a.originalUser.senderIdSha256=sha('another-user')],['generic approval',f=>f.a.originalUser.explicit0150Approval=false],
 ['presentation changed',f=>f.a.originalUser.approvedPresentationSha256=sha('another-presentation')],['wrong SQL',f=>f.m.exactSql=sha('otherSQL')],
 ['wrong scope',f=>f.m.scope=['0149']],['backup partial waiver',f=>f.m.backupExceptionOrProof.waivedRequirements=['backup']],
 ['preparation reservation',f=>f.m.reservation.preparationOnly=true],['expired window',f=>f.m.window.expiresAt=f.now],
 ['future window',f=>f.m.window.issuedAt=f.now+1],['long window',f=>f.m.window.expiresAt=f.m.window.issuedAt+300001],
 ['review changed',f=>f.review.tree='c'.repeat(40)],['echo tool',f=>f.a.originalUser.captured.tool='operator-echo'],
 ['extra manifest key',f=>f.m.sql='arbitrary'],['wrong port',f=>f.c.targetPort=5000]
])test('PARENT-05 '+name+' denied even repinned local hashes',()=>{const f=fixture();mutate(f);f.repin();assert.throws(()=>f.pack());});
test('PARENT-06 response exact freshness/nonce/seq/revoke/no-reuse/source',()=>{
 const f=fixture(),p=f.pack(),{q,r,now}=checkpoint(f);assert.equal(response(canonical(r),q,p,now).decision,'continue');
 for(const mutate of [r=>r.nonce='f'.repeat(48),r=>r.sequence++,r=>r.checkpoint='core-authority-2',r=>r.manifestSha256=sha('changed'),r=>r.decision='revoked',r=>r.capturedAt=q.requestedAt-1,r=>r.expiresAt=now,r=>r.expiresAt=r.capturedAt+30001,r=>r.taskRead.tool='echo',r=>r.taskRead.capturedAt=q.requestedAt-1,r=>r.originalEventId='wrong-event',r=>r.presentationSha256=sha('changed')]){const bad=clone(r);mutate(bad);assert.throws(()=>response(canonical(bad),q,p,now));}
 assert.throws(()=>response(canonical(r),{...q,sequence:2},p,now));
});
test('PARENT-07 private nofollow/permissions/byte consistency and claim persistent',async()=>{
 await fs.writeFile(dir+'/private.json','{}',{mode:0o600});assert.equal(await adapter.readPrivate(dir,'private.json'),'{}');
 await fs.symlink(dir+'/private.json',dir+'/symbol.json');await assert.rejects(()=>adapter.readPrivate(dir,'symbol.json'));
 await fs.chmod(dir+'/private.json',0o644);await assert.rejects(()=>adapter.readPrivate(dir,'private.json'));await fs.chmod(dir+'/private.json',0o600);
 const f=fixture(),p=f.pack();await adapter.consume(dir,p);await assert.rejects(()=>adapter.consume(dir,p));
 const newer=fixture();newer.c.runId='synthetic-run-002';newer.a.presentation.runId=newer.c.runId;newer.repin();await assert.rejects(()=>adapter.consume(dir,newer.pack()));
 assert.equal((await fs.readdir(dir)).filter(x=>x.endsWith('.claim')).length,2);
});
test('PARENT-08 process reentry observes O_EXCL persistent claims',async()=>{
 const cp=await import('node:child_process');const file=(await fs.readdir(dir)).find(x=>x.startsWith('run-')&&x.endsWith('.claim'));
 const script=`try{require('node:fs').openSync(${JSON.stringify(dir+'/'+file)},require('node:fs').constants.O_CREAT|require('node:fs').constants.O_EXCL|require('node:fs').constants.O_WRONLY,0o600);process.exit(4)}catch(e){if(e.code!=='EEXIST')process.exit(5);console.log('NO_RETRY')}`;
 assert.match(cp.execFileSync(process.execPath,['-e',script],{encoding:'utf8'}),/NO_RETRY/);
});
test('PARENT-09 timeout SQL in-flight never resurrects next query/commit/rollback; late closes',async()=>{
 let resolve,n=0,closed=0;const raw={query(){n++;return new Promise(r=>{resolve=r;});},commit(){n++;},rollback(){n++;},end(){closed++;}};
 const budget=adapter.deadlineBudget(Date.now()+1000,20),guard=adapter.boundedMysql({async createConnection(){return raw;}},budget),c=await guard.createConnection({});
 await assert.rejects(()=>c.query('SYNTHETIC NOT SQL'));assert.equal(budget.uncertain,true);resolve([[]]);await sleep(10);
 await assert.rejects(()=>c.query('NEXT'));await assert.rejects(()=>c.commit());await assert.rejects(()=>c.rollback());assert.equal(n,1);
 await guard.close(raw);assert.ok(closed>0);
});
test('PARENT-10 connection timeout late resolution only closes no identity query',async()=>{
 let resolve,queries=0,closed=0;const b=adapter.deadlineBudget(Date.now()+1000,10),g=adapter.boundedMysql({createConnection(){return new Promise(r=>resolve=r);}},b);
 await assert.rejects(()=>g.createConnection({}));resolve({query(){queries++;},end(){closed++;}});await sleep(20);assert.equal(queries,0);assert.equal(closed,1);
});
test('PARENT-11 pre/post await expiration and no retry',async()=>{
 const b=adapter.deadlineBudget(Date.now()+1000,100),g=adapter.boundedMysql({async createConnection(){return {query(){throw Error('fail');},end(){}};}},b),c=await g.createConnection({});
 await assert.rejects(()=>c.query('synthetic'));await assert.rejects(()=>g.createConnection({}));
 const expired=adapter.deadlineBudget(Date.now()-1,100);let calls=0;await assert.rejects(()=>expired.wait(()=>calls++));assert.equal(calls,0);
});
test('PARENT-12 bounded bridge static approval is NOT fresh: missing response timeout',async()=>{
 const sub=await fs.mkdtemp(dir+'/bridge-');await fs.chmod(sub,0o700);const f=fixture(),p=f.pack();
 for(const [name,value] of [['control.json',f.c],['approval.json',f.a],['review.json',f.review]])await fs.writeFile(sub+'/'+name,canonical(value),{mode:0o600});
 const b=adapter.deadlineBudget(Date.now()+1000,100),read=await adapter.bridge(sub,p,b);await assert.rejects(()=>read(),/checkpoint_timeout/);
 assert.equal((await fs.readdir(sub)).filter(x=>x.endsWith('.request.json')).length,1);await assert.rejects(()=>read());
});
test('PARENT-13 bridge detects publication revocation before request',async()=>{
 const sub=await fs.mkdtemp(dir+'/revoked-');await fs.chmod(sub,0o700);const f=fixture(),p=f.pack();
 for(const [name,value] of [['control.json',f.c],['approval.json',f.a],['review.json',f.review]])await fs.writeFile(sub+'/'+name,canonical(value),{mode:0o600});
 const read=await adapter.bridge(sub,p,adapter.deadlineBudget(Date.now()+1000,100));await fs.writeFile(sub+'/approval.json',canonical({...f.a,revoked:true}));await assert.rejects(()=>read(),/publication_changed/);
});
test('PARENT-14 configuration strict allowed options TLS/port reject arbitrary transport',()=>{
 const f=fixture(),p=f.pack();const good={certificatePem:'synthetic-cert-not-real',connectionOptions:{host:'test.invalid',port:4000,database:'synthetic',user:'synthetic-user',password:'synthetic-only',connectTimeout:100,ssl:{ca:'synthetic-ca-not-real',rejectUnauthorized:true,verifyIdentity:true,servername:'test.invalid'}}};
 const verify=v=>{const bytes=canonical(v);p.control.configurationSha256=sha(bytes);return adapter.configuration(bytes,p);};assert.ok(verify(good));
 for(const mutate of [v=>v.connectionOptions.port=5000,v=>v.connectionOptions.database='other',v=>v.connectionOptions.ssl=false,v=>v.connectionOptions.ssl.rejectUnauthorized=false,v=>v.connectionOptions.stream='bad',v=>v.connectionOptions.debug=true,v=>v.connectionOptions.multipleStatements=true,v=>v.connectionOptions.uri='mysql://bad',v=>v.connectionOptions.pool=true,v=>v.connectionOptions.reconnect=true,v=>v.connectionOptions.sql='bad']){const bad=clone(good);mutate(bad);assert.throws(()=>verify(bad));}
});
test('PARENT-15 fresh checkpoint expiration stops raw SQL independent of global window',async()=>{
 let n=0,finish;const budget=adapter.deadlineBudget(Date.now()+1000,500);budget.authorizeUntil(Date.now()+15);
 const raw={query(){n++;return new Promise(r=>finish=r);},end(){}};
 const guard=adapter.boundedMysql({async createConnection(){return raw;}},budget),c=await guard.createConnection({});
 await assert.rejects(()=>c.query('synthetic'));assert.equal(budget.uncertain,true);finish([[]]);await sleep(10);await assert.rejects(()=>c.query('next'));assert.equal(n,1);
});
test('PARENT-16 finite simulated IPC fresh atomic response; no static replay',async()=>{
 const sub=await fs.mkdtemp(dir+'/exchange-');await fs.chmod(sub,0o700);const f=fixture(),p=f.pack();
 for(const [name,value] of [['control.json',f.c],['approval.json',f.a],['review.json',f.review]])await fs.writeFile(sub+'/'+name,canonical(value),{mode:0o600});
 await fs.writeFile(sub+'/synthetic-result.json','synthetic-result',{mode:0o600});
 const budget=adapter.deadlineBudget(Date.now()+1000,100),read=await adapter.bridge(sub,p,budget);
 const pending=read();let q;
 for(let attempt=0;attempt<50;attempt++){try{q=JSON.parse(await fs.readFile(sub+'/'+f.c.runId+'-1.request.json','utf8'));break;}catch(e){if(e.code!=='ENOENT')throw e;await sleep(1);}}
 assert.ok(q);const at=Date.now();const r={kind:'fresh-parent-checkpoint-v1',taskId:task,runId:f.c.runId,sequence:q.sequence,nonce:q.nonce,checkpoint:q.checkpoint,requestSha256:sha(canonical(q)),manifestSha256:f.c.manifestSha256,approvalSha256:f.c.approvalSha256,reviewSha256:f.c.reviewSha256,capturedAt:at,expiresAt:at+200,decision:'continue',originalEventId:f.a.originalUser.eventId,presentationSha256:f.a.presentation.sha256,taskRead:ev('manus-tasks','read_task_conversation',at),issueRead:ev('github','issue34-read',at)};
 await fs.writeFile(sub+'/temporary.json',canonical(r),{mode:0o600});await fs.rename(sub+'/temporary.json',sub+'/'+f.c.runId+'-1.response.json');
 assert.deepEqual(await pending,p.manifest);await assert.rejects(()=>read(),/checkpoint_timeout/);
});

// B1: somente consume isolado; não valida certificado/alvo real nem publica controle.
function b1Publication(runId='synthetic-b1-first') {
 return {control:{targetPort:4000,runId,manifestSha256:sha('synthetic-b1-manifest')},
  manifest:{canonicalTarget:{reference:'synthetic-target',host:'test.invalid',databaseName:'synthetic',serverProduct:'tidb',serverVersion:'TiDB synthetic',certificateFingerprint:'a'.repeat(64)}}};
}
async function b1Directory(action) {
 const sub=await fs.mkdtemp(dir+'/b1-');await fs.chmod(sub,0o700);
 try {await action(sub);} finally {await fs.rm(sub,{recursive:true,force:true});}
}
async function b1ProcessReentry(sub,p) {
 const cp=await import('node:child_process');
 const script=`import assert from 'node:assert/strict';const adapter=await import(${JSON.stringify('data:text/javascript;base64,'+Buffer.from(helpers).toString('base64'))});await assert.rejects(()=>adapter.consume(${JSON.stringify(sub)},${canonical(p)}),{code:'EEXIST'});console.log('B1_EEXIST_NO_RETRY');`;
 assert.match(cp.execFileSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8'}),/B1_EEXIST_NO_RETRY/);
}
for(const [name,mutate] of [
 ['reference',p=>p.manifest.canonicalTarget.reference='synthetic-target-renamed'],
 ['serverVersion',p=>p.manifest.canonicalTarget.serverVersion='TiDB synthetic next'],
 ['certificateFingerprint',p=>p.manifest.canonicalTarget.certificateFingerprint='c'.repeat(64)],
 ['all metadata',p=>Object.assign(p.manifest.canonicalTarget,{reference:'synthetic-target-renamed',serverVersion:'TiDB synthetic next',certificateFingerprint:'c'.repeat(64)})],
 ['new run and metadata',p=>{p.control.manifestSha256=sha('synthetic-new-manifest');p.manifest.canonicalTarget.reference='synthetic-new-presentation';}],
 ['review repin and metadata',p=>{p.control.manifestSha256=sha('synthetic-repinned-review');p.manifest.gitRevision='e'.repeat(40);p.manifest.gitTree='f'.repeat(40);p.manifest.canonicalTarget.serverVersion='TiDB synthetic reviewed';}],
 ['new run only',()=>{}]
])test('B1-01 process reentry blocks same physical identity after '+name,async()=>b1Directory(async sub=>{
 const first=b1Publication();await adapter.consume(sub,first);
 const next=b1Publication('synthetic-b1-next');mutate(next);
 await b1ProcessReentry(sub,next);assert.equal((await fs.readdir(sub)).filter(x=>x.endsWith('.claim')).length,2);
}));
for(const [name,mutate] of [
 ['host',p=>p.manifest.canonicalTarget.host='other.invalid'],
 ['databaseName',p=>p.manifest.canonicalTarget.databaseName='other_synthetic'],
 ['port',p=>p.control.targetPort=4001]
])test('B1-02 distinct physical '+name+' permits separate consume',async()=>b1Directory(async sub=>{
 await adapter.consume(sub,b1Publication());const different=b1Publication('synthetic-b1-distinct');mutate(different);
 await adapter.consume(sub,different);assert.equal((await fs.readdir(sub)).filter(x=>x.endsWith('.claim')).length,4);
 await b1ProcessReentry(sub,different);
}));
test('B1-03 claim key is only physical identity and content preserves technical metadata',async()=>b1Directory(async sub=>{
 const p=b1Publication();await adapter.consume(sub,p);const physicalTarget={host:'test.invalid',port:4000,databaseName:'synthetic'};
 const target=sha(canonical(physicalTarget));const names=await fs.readdir(sub);
 assert.ok(names.includes(`target-${target}.claim`));
 const content=JSON.parse(await fs.readFile(sub+`/target-${target}.claim`,'utf8'));
 assert.deepEqual(content.physicalTarget,physicalTarget);assert.deepEqual(content.canonicalTarget,p.manifest.canonicalTarget);
 assert.equal(content.manifestSha256,p.control.manifestSha256);assert.equal(content.kind,'consumed-in-flight-no-retry-v1');
}));
test('B1-04 second claim failure preserves physical tombstone across changed metadata and run',async()=>b1Directory(async sub=>{
 const p=b1Publication();await fs.writeFile(sub+'/run-'+p.control.runId+'.claim','partial',{mode:0o600});
 await assert.rejects(()=>adapter.consume(sub,p),{code:'EEXIST'});
 const next=b1Publication('synthetic-b1-next');next.manifest.canonicalTarget.reference='synthetic-renamed-after-partial';
 await b1ProcessReentry(sub,next);assert.equal((await fs.readdir(sub)).filter(x=>x.startsWith('target-')).length,1);
}));
test('B1-05 failed partial first write remains blocking without reset or retry',async()=>b1Directory(async sub=>{
 const old=fs.open;let writes=0;
 fs.open=async function(file,...args) {
  const handle=await old.call(this,file,...args);
  if(!String(file).startsWith(sub+'/target-'))return handle;
  return new Proxy(handle,{get(object,key){
   if(key==='writeFile')return async()=>{writes++;await object.writeFile('synthetic-partial');throw Error('synthetic_first_write_failed');};
   const value=Reflect.get(object,key,object);return typeof value==='function'?value.bind(object):value;
  }});
 };syncBuiltinESMExports();
 try {await assert.rejects(()=>adapter.consume(sub,b1Publication()),/synthetic_first_write_failed/);}
 finally {fs.open=old;syncBuiltinESMExports();}
 assert.equal(writes,1);const names=await fs.readdir(sub);assert.equal(names.length,1);assert.ok(names[0].startsWith('target-'));
 assert.equal(await fs.readFile(sub+'/'+names[0],'utf8'),'synthetic-partial');
 const next=b1Publication('synthetic-b1-next');next.manifest.canonicalTarget.certificateFingerprint='c'.repeat(64);next.control.manifestSha256=sha('synthetic-new-manifest');
 await b1ProcessReentry(sub,next);assert.deepEqual(await fs.readdir(sub),names);
}));

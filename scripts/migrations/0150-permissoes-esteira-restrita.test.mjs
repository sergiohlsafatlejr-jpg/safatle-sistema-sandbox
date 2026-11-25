import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';

const root = new URL('../../', import.meta.url);
const realRead = fs.readFile, realHash = crypto.createHash, realExec = childProcess.execFile;
const hash = value => realHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const revision = 'a'.repeat(40), legacyDigest = 'ddba1fe00d43958df2e585b43887c52b495736cce7a508279518b9dcd9bbb452';
const m144 = { hash: '8539b8ac532a578d39345403c5b2074f922957438be06ca53854162a759ba0b8', created_at: 1793303472606 };
const priorTail = [{"hash":"cde762c7cfdb9626ec948ba22ffd069790ff8e974b3fcc469d428a9022b215c1","created_at":1793720945369},{"hash":"75532edc571deec6acd128f126a4a41b75d704d8de268d358249bd6a161dfc30","created_at":1794400248375},{"hash":"30cdcf0740aed4c23031633863c27a812fb4fed344e57375ccc44a571537a5b8","created_at":1795005130058},{"hash":"fb8dfbeab87e5ebffd743f7a13c22671c95956d2857f116a9d0e952734e89cc4","created_at":1795218448268}];
const earlier = [...Array.from({ length: 104 }, (_, i) => ({ id: i + 1, hash: i < 3 ? `synthetic-legacy-${i}` : hash(`synthetic-${i}`), created_at: i + 1 })), { id: 105, ...m144 }];
const fixtureBytes = JSON.stringify(stable(earlier));
const baseline = [...clone(earlier), ...priorTail.map((m, idx) => ({ id: 106 + idx, ...m })), {id:110, hash:'29723ac98770bd43f4b737eb9493a7fe1e73c2467bd64d3a79e398e6436b4a23',created_at:1795218755190}];
let remapFixtureHash = true, gitState = {}, gitCalls = 0, fsCalls = 0;
crypto.createHash = (...args) => {
  const real = realHash(...args), chunks = [];
  return {
    update(value, encoding) { chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value, encoding)); real.update(value, encoding); return this; },
    digest(encoding) {
      const exactFixture = Buffer.concat(chunks).toString() === fixtureBytes;
      return remapFixtureHash && args[0] === 'sha256' && encoding === 'hex' && exactFixture ? legacyDigest : real.digest(encoding);
    }
  };
};
async function syntheticGit(command, args) {
  gitCalls++; assert.equal(command, 'git');
  if (gitState.fail) throw new Error('SECRET Git diagnostic');
  let stdout;
  if (args[0] === 'merge-base') { if(gitState.unrelated) throw new Error('not descendant'); stdout=''; }
  else if (args[0] === 'rev-parse') stdout = args[1]?.endsWith('^{tree}') ? `${gitState.wrongProductTree ? 'b'.repeat(40) : '4c4f15dc6cd0ab954848a46d911df1c851908c63'}\n` : `${gitState.revision ?? revision}\n`;
  else if (args[0] === 'status') stdout = gitState.dirty ? '?? untracked-sensitive-file\n' : '';
  else if (args[0] === 'show') {
    const relative = args[1].slice(args[1].indexOf(':') + 1);
    stdout = args[1].startsWith('83c0c68634efe757fbaf1eb8cb47da5d7f293375:')
      ? await new Promise((resolve, reject) => realExec('git', ['show', args[1]], { cwd: root, encoding: 'buffer' }, (error, stdout) => error ? reject(error) : resolve(stdout)))
      : await realRead(new URL(relative, root));
    if (gitState.changed === relative || (gitState.productChanged === relative && args[1].startsWith('83c0c68634efe757fbaf1eb8cb47da5d7f293375:'))) stdout = Buffer.concat([stdout, Buffer.from('fixture-altered')]);
  } else throw new Error('unexpected Git command');
  return { stdout: Buffer.from(stdout), stderr: '' };
}
childProcess.execFile = Object.assign((command, args, _options, callback) => {
  syntheticGit(command, args).then(r => callback(null, r.stdout, ''), e => callback(e));
}, { [promisify.custom]: syntheticGit });
fs.readFile = async (...args) => { fsCalls++; return realRead(...args); };
syncBuiltinESMExports();
const beforeImport = { gitCalls, fsCalls };
const api = await import('./0150-permissoes-esteira-restrita.mjs');
assert.deepEqual({ gitCalls, fsCalls }, beforeImport, 'import deve ser 100% inerte');
test.after(() => { crypto.createHash = realHash; childProcess.execFile = realExec; fs.readFile = realRead; syncBuiltinESMExports(); });

const oldTests = await realRead(new URL('tests/scripts/0145-rpa-execucao-verificada.test.mjs', root), 'utf8');
const pem = oldTests.match(/const pem = `([\s\S]*?)`;/)[1];
const cert = new crypto.X509Certificate(pem), fingerprint = hash(cert.raw);
const exactSqlFile = (await realRead(new URL("drizzle/0150_permissoes_escopo_esteira.sql", root), 'utf8')).replace(/\r\n/g, '\n');


const snapshots={}; for(const n of [146,147,148,149]) snapshots[n]=JSON.parse(await realRead(new URL(`drizzle/meta/0${n}_snapshot.json`,root),'utf8'));
const affected=new Set(['permissoesEstabelecimento']);
for(const n of [147,148,149]) for(const [t,s] of Object.entries(snapshots[n].tables)) if(JSON.stringify(stable(s))!==JSON.stringify(stable(snapshots[n-1].tables[t]))) affected.add(t);
const expected=Object.fromEntries([...affected].sort().map(t=>[t,snapshots[149].tables[t]]));
expected.permissoesEstabelecimento={...expected.permissoesEstabelecimento,relatedForeignKeys:Object.values(snapshots[149].tables).flatMap(t=>Object.values(t.foreignKeys??{}).filter(f=>affected.has(f.tableFrom)||affected.has(f.tableTo)).flatMap(f=>f.columnsFrom.map((c,i)=>({TABLE_NAME:f.tableFrom,REFERENCED_TABLE_NAME:f.tableTo,CONSTRAINT_NAME:f.name,COLUMN_NAME:c,REFERENCED_COLUMN_NAME:f.columnsTo[i],ORDINAL_POSITION:i+1,DELETE_RULE:(f.onDelete??'no action').toUpperCase(),UPDATE_RULE:(f.onUpdate??'no action').toUpperCase()}))))};

function buildCatalog(){
 const tables=[],columns=[],indexes=[],foreignKeys=clone(expected.permissoesEstabelecimento.relatedForeignKeys);
 for(const [t,s] of Object.entries(expected)){
  tables.push({TABLE_NAME:t,TABLE_TYPE:'BASE TABLE'});
  Object.values(s.columns).forEach((c,i)=>columns.push({TABLE_NAME:t,ORDINAL_POSITION:i+1,COLUMN_NAME:c.name,COLUMN_TYPE:c.type,IS_NULLABLE:c.notNull?'NO':'YES',COLUMN_DEFAULT:c.default??null,EXTRA:[c.autoincrement?'auto_increment':'',c.onUpdate?'on update current_timestamp':''].filter(Boolean).join(' ')}));
  const add=(p,n,u)=>p.columns.forEach((c,i)=>indexes.push({TABLE_NAME:t,INDEX_NAME:n,SEQ_IN_INDEX:i+1,COLUMN_NAME:c,NON_UNIQUE:u,SUB_PART:null,INDEX_TYPE:'BTREE'}));
  for(const p of Object.values(s.compositePrimaryKeys??{}))add(p,'PRIMARY',0);
  for(const c of Object.values(s.columns))if(c.primaryKey&&!indexes.some(r=>r.TABLE_NAME===t&&r.INDEX_NAME==='PRIMARY'))add({columns:[c.name]},'PRIMARY',0);
  for(const p of Object.values(s.indexes??{}))add(p,p.name,p.isUnique?0:1);
  for(const p of Object.values(s.uniqueConstraints??{}))add(p,p.name,0);
 }
 indexes.sort((a,b)=>a.TABLE_NAME.localeCompare(b.TABLE_NAME)||a.INDEX_NAME.localeCompare(b.INDEX_NAME)||a.SEQ_IN_INDEX-b.SEQ_IN_INDEX);
 return {tables,columns,indexes,foreignKeys};
}
const baseLayout=[
 {COLUMN_NAME:'id',ORDINAL_POSITION:1,COLUMN_TYPE:'bigint unsigned',IS_NULLABLE:'NO',COLUMN_DEFAULT:null,EXTRA:'auto_increment'},
 {COLUMN_NAME:'hash',ORDINAL_POSITION:2,COLUMN_TYPE:'text',IS_NULLABLE:'NO',COLUMN_DEFAULT:null,EXTRA:''},
 {COLUMN_NAME:'created_at',ORDINAL_POSITION:3,COLUMN_TYPE:'bigint',IS_NULLABLE:'YES',COLUMN_DEFAULT:null,EXTRA:''},
];
let sequence=0;
class Database{
 constructor(options,target){this.options=options;this.target=target;this.state=buildCatalog();options.mutateInitial?.(this.state);this.ledger=clone(baseline);this.layout=clone(baseLayout);this.events=[];this.sessions=[];this.created=false;}
 sorted(){const s=clone(this.state);s.columns.sort((a,b)=>a.TABLE_NAME.localeCompare(b.TABLE_NAME)||a.ORDINAL_POSITION-b.ORDINAL_POSITION);return s;}
 async connect(){
  const db=this,id=this.sessions.length+1;let pending=null;
  if(db.options.reusedObject&&db.sessions.length)return db.sessions[0];
  const tls=db.options.sharedTls&&db.sessions.length?db.sessions[0].tls:Object.freeze({verified:true,host:db.target.host,certificateFingerprint:fingerprint});
  const c={tls,
   async getIdentity(){return {...db.target,tlsVerified:true,tls,connectionId:db.options.reusedSession?'same':`session-${id}`,...db.options.identity?.(id,db.created)}},
   async query(sql,params=[]){
    db.events.push({op:'read',id,sql,params});const s=db.sorted();db.options.catalog?.(s,db.created,id);
    let value;
    if(sql.includes('0150 tables'))value=s.tables;
    else if(sql.includes('0150 columns'))value=s.columns;
    else if(sql.includes('0150 indexes'))value=s.indexes;
    else if(sql.includes('0150 foreign keys'))value=s.foreignKeys;
    else if(sql.includes('ledger layout'))value=db.layout;
    else if(sql.includes('COUNT(*)'))value=[{row_count:db.options.count?.(db.created,id)??7}];
    else if(sql.includes('FROM `__drizzle_migrations`')){if(sql.endsWith('FOR UPDATE'))assert.notEqual(pending,null);value=pending??db.ledger;}
    else throw new Error('unexpected query');
    return {rows:clone(value)};
   },
   async execute(sql,params=[]){
    db.events.push({op:'execute',id,sql,params});
    if(sql===exactSqlFile){
     assert.equal(db.created,false,'segunda ALTER é proibida');
     if(!db.options.ackOnly){db.created=true;const n=db.state.columns.filter(r=>r.TABLE_NAME==='permissoesEstabelecimento').length;db.state.columns.push({TABLE_NAME:'permissoesEstabelecimento',ORDINAL_POSITION:n+1,COLUMN_NAME:'somenteEsteira',COLUMN_TYPE:"enum('sim','nao')",IS_NULLABLE:'NO',COLUMN_DEFAULT:"'nao'",EXTRA:''});}
     db.options.afterDdl?.(db);if(db.options.failDdl)throw new Error('SECRET DDL uncertain');return {affectedRows:0};
    }
    assert.equal(sql,'INSERT INTO `__drizzle_migrations` (`hash`, `created_at`) VALUES (?, ?)');assert.notEqual(pending,null);
    pending.push({id:111,hash:params[0],created_at:params[1]});db.options.pending?.(pending);if(db.options.failInsert)throw new Error('SECRET insert');return {affectedRows:db.options.affectedRows??1};
   },
   async beginTransaction(){db.events.push({op:'begin',id});pending=clone(db.ledger);if(db.options.failBegin)throw new Error('SECRET begin')},
   async commit(){db.events.push({op:'commit',id});db.ledger=pending;pending=null;db.options.afterCommit?.(db);if(db.options.failCommit)throw new Error('SECRET commit uncertain')},
   async rollback(){db.events.push({op:'rollback',id});pending=null},
   async close(){db.events.push({op:'close',id})},
  }; db.sessions.push(c);return c;
 }
}
async function fixture(options={}){
 gitState={};remapFixtureHash=true;
 const target={reference:'synthetic-target',host:'db.example.invalid',databaseName:`synthetic_${++sequence}`,serverProduct:'tidb',serverVersion:'8.0.11-TiDB-v8.5.3-serverless',certificateFingerprint:fingerprint,certificatePem:pem};
 const publicTarget=Object.fromEntries(Object.entries(target).filter(([k])=>k!=='certificatePem'));
 const att=await api.loadRestricted0150Attestation();assert.equal(att.ok,true);
 const db=new Database(options,publicTarget);
 const c={db,manifest:{
  approvedBy:'Sergio',issue:34,scope:[api.MIGRATION_TAG],approvalRevision:revision,reviewRevision:revision,gitRevision:revision,reviewReference:'synthetic-review',procedureRevision:revision,procedureReference:'synthetic-procedure',productRevision:api.PRODUCT_REVISION,exactSql:api.EXPECTED_SQL_SHA256,fileSha256:clone(att.fileSha256),canonicalTarget:publicTarget,
  physicalContract:{alteredTables:1,addedColumns:1,statements:1,rowCountInvariant:true},
  authorization:{approvedBy:'Sergio',reference:'synthetic-approval',operator:'synthetic-operator',operation:'applyRestricted0150',only0150:true,productRevision:api.PRODUCT_REVISION,procedureRevision:revision},
  reservation:{reference:api.RESERVATION_REFERENCE,preparationOnly:false,issue:34,status:'MIGRAÇÃO RESERVADA',exclusive:true,migrationTag:api.MIGRATION_TAG,revision,operator:'synthetic-operator'},
  backupExceptionOrProof:{kind:'proof',approvedBy:'Sergio',confirmed:true,migrationTag:api.MIGRATION_TAG,confirmationReference:'synthetic-confirmation',riskReference:'synthetic-risk',durable:true,restorationVerified:true,homologationVerified:true,proofReference:'synthetic-backup',restorationReference:'synthetic-restored',homologationReference:'synthetic-homolog',recoveryOwner:'synthetic-owner',retentionReference:'synthetic-retention'},
  window:{reference:'synthetic-window',approvedBy:'Sergio',exclusive:true,issuedAt:Date.now(),expiresAt:Date.now()+290000},
 }};
 c.options={canonicalTarget:target,createConnection:db.connect.bind(db),readIssueApprovalManifest:async()=>clone(c.manifest)};return c;
}
async function run(c){const p=await api.preflightRestricted0150(c.options);assert.equal(p.ok,true);return {p,r:await api.applyRestricted0150({...c.options,preflight:p})}}
const writes=db=>db.events.filter(e=>e.op==='execute');
function safe(r){const s=JSON.stringify(r);for(const bad of ['SECRET','db.example.invalid','synthetic_',fingerprint,'session-'])assert.equal(s.includes(bad),false);assert.equal(r.retryAllowed,false)}
async function denied(c){const p=await api.preflightRestricted0150(c.options);assert.equal(p.ok,false);assert.equal(writes(c.db).length,0);safe(p)}
test('import inerte e default failclosed sem contrato',async()=>{assert.equal(hash(exactSqlFile),api.EXPECTED_SQL_SHA256);assert.equal((await api.preflightRestricted0150()).ok,false);assert.equal((await api.applyRestricted0150()).ok,false)});
test('caminho únicoALTER, invariantes110, markerTX e pósCOMMIT independente',async()=>{const c=await fixture(),{p,r}=await run(c);assert.equal(r.ok,true);assert.equal(r.ddlCount,1);assert.equal(r.ddlVerifiedCount,1);assert.equal(r.uncertain,false);assert.deepEqual(c.db.ledger.slice(0,110),baseline);assert.equal(c.db.ledger.length,111);assert.equal(writes(c.db).length,2);const commit=c.db.events.findIndex(e=>e.op==='commit');assert.ok(c.db.events.slice(commit+1).some(e=>e.op==='read'&&e.id>3));assert.equal((await api.applyRestricted0150({...c.options,preflight:p})).ok,false);safe(r)});
const gates={
 revision:m=>m.reviewRevision='b'.repeat(40),procedure:m=>m.procedureRevision='b'.repeat(40),product:m=>m.productRevision='b'.repeat(40),hash:m=>m.exactSql='b'.repeat(64),when:m=>m.physicalContract.statements=2,
 reserva:m=>m.reservation.exclusive=false,preparacao:m=>m.reservation.preparationOnly=true,janela:m=>m.window.expiresAt=1,aprovador:m=>m.approvedBy='Outro',backup:m=>m.backupExceptionOrProof.durable=false,restauracao:m=>m.backupExceptionOrProof.restorationVerified=false,homologacao:m=>m.backupExceptionOrProof.homologationVerified=false,antiga:m=>m.backupExceptionOrProof.migrationTag='0149_tabelas_convenios_uf_recurso_glosa',destino:m=>m.canonicalTarget.databaseName='other',
};
for(const [name,mutate] of Object.entries(gates))test(`gate ${name}: sem conexão/escrita`,async()=>{const c=await fixture();mutate(c.manifest);await denied(c);assert.equal(c.db.sessions.length,0)});
test('Git dirty, revisão e bytes SQL/journal divergentes bloqueiam antes de conexão',async()=>{for(const state of [{dirty:true},{unrelated:true},{revision:'bad'},{changed:'drizzle/0150_permissoes_escopo_esteira.sql'},{changed:'drizzle/meta/_journal.json'}]){const c=await fixture();gitState=state;try{await denied(c);assert.equal(c.db.sessions.length,0)}finally{gitState={}}}});
test('TLS/cert/hostname pin destino e sessões independentes',async()=>{for(const opt of [{reusedObject:true},{reusedSession:true},{sharedTls:true},{identity:()=>({tlsVerified:false})},{identity:()=>({host:'wrong.invalid'})},{identity:()=>({certificateFingerprint:'b'.repeat(64)})},{identity:()=>({databaseName:'wrong'})}])await denied(await fixture(opt));const c=await fixture();c.options.canonicalTarget.host='wrong.invalid';await denied(c);assert.equal(c.db.sessions.length,0)});
test('ledger110 completo fixo, divergência, marker duplicado/hash/when, layout',async()=>{for(const mutate of [l=>l.pop(),l=>l[0].hash='changed',l=>l[0].created_at=api.MIGRATION_TIMESTAMP,l=>l[0].hash=api.EXPECTED_SQL_SHA256,l=>l[0].id=l[1].id,l=>l.push(clone(l.at(-1)))]){const c=await fixture();mutate(c.db.ledger);await denied(c)}const c=await fixture();c.db.layout[0].EXTRA='';await denied(c);remapFixtureHash=false;assert.throws(()=>api.assert0150LedgerBaseline(baseline));remapFixtureHash=true});
test('catálogo predecessor147148149 inteiro e coluna ausente; incompatível bloqueia',async()=>{for(const mutate of [cat=>cat.columns.pop(),cat=>cat.indexes.pop(),cat=>cat.columns[0].COLUMN_TYPE='varchar(8)',cat=>cat.columns.push({TABLE_NAME:'permissoesEstabelecimento',COLUMN_NAME:'somenteEsteira'}),cat=>cat.tables.pop(),cat=>cat.foreignKeys.push({TABLE_NAME:'unexpected'})])await denied(await fixture({mutateInitial:mutate}))});
for(const [name,opt] of Object.entries({ddlIncerta:{failDdl:true},ackSemEfeito:{ackOnly:true},countMudou:{count:(created)=>created?8:7},postTipo:{catalog:(cat,created)=>{if(created)cat.columns.find(r=>r.COLUMN_NAME==='somenteEsteira').COLUMN_TYPE="enum('nao','sim')"}},postDefault:{catalog:(cat,created)=>{if(created)cat.columns.find(r=>r.COLUMN_NAME==='somenteEsteira').COLUMN_DEFAULT="'sim'"}},postNull:{catalog:(cat,created)=>{if(created)cat.columns.find(r=>r.COLUMN_NAME==='somenteEsteira').IS_NULLABLE='YES'}},postAnterior:{catalog:(cat,created)=>{if(created)cat.columns[0].EXTRA='wrong'}}}))test(`fault ${name}: para sem marker ou retry`,async()=>{const c=await fixture(opt),{p,r}=await run(c);assert.equal(r.ok,false);assert.equal(r.ddlCount,1);assert.equal(r.uncertain,true);assert.equal(writes(c.db).length,1);assert.equal((await api.applyRestricted0150({...c.options,preflight:p})).ok,false);safe(r)});
test('COMMIT incerto não rollback/retry, pósCOMMIT falho é incerto',async()=>{for(const opt of [{failCommit:true},{afterCommit:db=>db.ledger[0].hash='changed'}]){const c=await fixture(opt),{p,r}=await run(c);assert.equal(r.ok,false);assert.equal(r.journalOutcomeUncertain,true);assert.equal(c.db.events.filter(e=>e.op==='commit').length,1);assert.equal(c.db.events.some(e=>e.op==='rollback'),false);assert.equal((await api.applyRestricted0150({...c.options,preflight:p})).ok,false);safe(r)}});
test('INSERT inválida ou BEGIN falho para na primeira falha sem COMMIT',async()=>{for(const opt of [{failBegin:true},{failInsert:true},{affectedRows:0},{pending:l=>l.push(clone(l.at(-1)))}]){const c=await fixture(opt),{r}=await run(c);assert.equal(r.ok,false);assert.equal(c.db.events.some(e=>e.op==='commit'),false);assert.equal(c.db.events.filter(e=>e.op==='rollback').length,1);safe(r)}});
test('revogação pósDDL e troca callbacks não permitem marker',async()=>{const c=await fixture();c.db.options.afterDdl=()=>c.manifest.reservation.exclusive=false;const {r}=await run(c);assert.equal(r.ok,false);assert.equal(writes(c.db).length,1);const d=await fixture(),p=await api.preflightRestricted0150(d.options);assert.equal((await api.applyRestricted0150({...d.options,preflight:p,createConnection:()=>d.db.connect()})).ok,false);assert.equal(writes(d.db).length,0)});
test('exceção futura específica0150; fábrica não conecta ao construir e rejeita TLS inseguro',async()=>{const c=await fixture();c.manifest.backupExceptionOrProof={kind:'exception',migrationTag:api.MIGRATION_TAG,approvedBy:'Sergio',confirmed:true,confirmationReference:'synthetic-exception',riskReference:'synthetic-risk',exceptionAuthorized:true,waivedRequirements:['backup','recovery','homologation']};assert.equal((await run(c)).r.ok,true);let n=0;const mysql={createConnection:()=>{n++;throw new Error('must not connect')}};assert.throws(()=>api.createInjectedMysql2TlsFactory({mysql,connectionOptions:{host:'db.example.invalid',database:'qa'}}));api.createInjectedMysql2TlsFactory({mysql,connectionOptions:{host:'db.example.invalid',database:'qa',ssl:{ca:'synthetic-ca',servername:'db.example.invalid',rejectUnauthorized:true,verifyIdentity:true}}});assert.equal(n,0)});
test('catálogo usa ordem global determinística entre tabelas e ordinais',async()=>{const c=await fixture();const p=await api.preflightRestricted0150(c.options);assert.equal(p.ok,true);for(const e of c.db.events.filter(e=>e.op==='read')){if(e.sql.includes('0150 columns'))assert.match(e.sql,/ORDER BY `TABLE_NAME`, `ORDINAL_POSITION`$/);if(e.sql.includes('0150 indexes'))assert.match(e.sql,/ORDER BY `TABLE_NAME`, `INDEX_NAME`, `SEQ_IN_INDEX`$/)}});
test('timestamp e idx exatos do journal correspondem ao marker pinado',async()=>{const j=JSON.parse(await realRead(new URL('drizzle/meta/_journal.json',root),'utf8'));const entries=j.entries.filter(e=>e.idx===150||e.tag===api.MIGRATION_TAG);assert.equal(entries.length,1);assert.equal(entries[0].idx,150);assert.equal(entries[0].when,1795544416742);assert.equal(api.MIGRATION_TIMESTAMP,entries[0].when);const c=await fixture();const {r}=await run(c);assert.equal(r.ok,true);assert.deepEqual(writes(c.db)[1].params,[api.EXPECTED_SQL_SHA256,entries[0].when])});

test('PIN-01 produto exato237 proposto autoriza apenas preflight sintético após manifesto inteiro',async()=>{const c=await fixture();assert.equal(api.PRODUCT_REVISION,'83c0c68634efe757fbaf1eb8cb47da5d7f293375');assert.equal(api.PRODUCT_TREE,'4c4f15dc6cd0ab954848a46d911df1c851908c63');assert.equal(api.EXECUTOR_BASE_REVISION,'2b6a1d29f16a90e426a72237e75f9931b3ee4906');const p=await api.preflightRestricted0150(c.options);assert.equal(p.ok,true);assert.equal(c.db.sessions.length,2);assert.equal(writes(c.db).length,0)});
test('PIN-02 produto antigo/peer/aleatório nega antes de qualquer conexão',async()=>{for(const pin of ['c2dc6505f043b47ccc8952799f9dbf4ed7e2da59','2e6a45604407575162b681e790e9bd9dd25a23a0','5b635f04885666edf477639e0a65a0fff5f787df','06281d1513a7c8c0d707e5fd619e1549e05cbeaa','f'.repeat(40),'83c0','../../83c0c68634efe757fbaf1eb8cb47da5d7f293375',api.PRODUCT_REVISION+'\n']){const c=await fixture();c.manifest.productRevision=pin;c.manifest.authorization.productRevision=pin;await denied(c);assert.equal(c.db.sessions.length,0)}});
test('PIN-03 tree e bytesGit de produto errados negam antes conexão',async()=>{for(const state of [{wrongProductTree:true},{productChanged:'server/routers/fabricaFaturamentoRouter.ts'},{productChanged:'drizzle/0150_permissoes_escopo_esteira.sql'}]){const c=await fixture();gitState=state;try{await denied(c);assert.equal(c.db.sessions.length,0)}finally{gitState={}}}});

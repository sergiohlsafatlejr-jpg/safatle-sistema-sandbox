import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { verify0150SignedEnvelope, runRestricted0150Operator } from './0150-operador-restrito.mjs';
const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, stable(x[k])])) : x;
const canonical = x => JSON.stringify(stable(x));
const sha = x => createHash('sha256').update(x).digest('hex');
// Chaves/evidência exclusivamente sintéticas. NENHUMA fixture habilita o operador.
function fixture() {
  const a = generateKeyPairSync('ed25519'), now = Date.now();
  const reviewEvidence = { kind:'independent-technical-review', revision:'de7b403f70cb8efd79583fdeefd5c42cd8f50c82', tree:'f2a176a5cf25167d8e5b3ffe7957d15653e8909c', sourceReference:'synthetic-review-source', reviewer:'independent-reviewer', fileSha256:{'scripts/migrations/0150-operador-restrito.mjs':'a'.repeat(64)} };
  const approval = { signer:'Sergio', sourceReference:'synthetic-approval-source', publicKeyPem:a.publicKey.export({type:'spki',format:'pem'}), keySha256:sha(a.publicKey.export({type:'spki',format:'der'})) };
  const policy = {issue:34,migrationTag:'0150_permissoes_escopo_esteira',approval,reviewEvidence};
  const payload = {provenance:{issue:34,migrationTag:policy.migrationTag,approvalSigner:'Sergio',sourceReference:approval.sourceReference,author:'synthetic-author',reviewer:reviewEvidence.reviewer,operator:'synthetic-operator'},manifest:{issue:34,scope:[policy.migrationTag],approvedBy:'Sergio',reviewReference:reviewEvidence.sourceReference,reviewRevision:reviewEvidence.revision,gitRevision:reviewEvidence.revision,approvalRevision:reviewEvidence.revision,procedureRevision:reviewEvidence.revision,gitTree:reviewEvidence.tree,fileSha256:structuredClone(reviewEvidence.fileSha256),authorization:{operator:'synthetic-operator'},reservation:{operator:'synthetic-operator'},window:{issuedAt:now-1000,expiresAt:now+200000}}};
  const envelope = () => canonical({payload,approvalSignature:sign(null,Buffer.from(canonical(payload)),a.privateKey).toString('base64')});
  return {a,policy,payload,envelope,now};
}
test('WRAP-01 import/default/optin/source ecoado não leem source, driver nem ambiente',async()=>{
  let n=0;
  for(const opts of [{},{enabled:true},{allowProduction:true},{readSignedEnvelope:()=>{n++;throw Error('must not read')},mysql:{createConnection:()=>{n++;throw Error('must not connect')}},readIssueApprovalManifest:()=>{n++;return {approvedBy:'Sergio'}}}]){
    const r=await runRestricted0150Operator(opts);assert.equal(r.ok,false);assert.equal(r.reason,'trusted_authority_not_configured');assert.equal(r.operationalProductionReady,false);
  }
  assert.equal(n,0);
});
test('WRAP-02 B1 evidência técnica exata sem segunda assinatura operacional valida só fixture',()=>{
  const f=fixture();assert.equal(Object.hasOwn(JSON.parse(f.envelope()),'reviewSignature'),false);
  assert.deepEqual(verify0150SignedEnvelope(f.envelope(),f.policy,f.now),f.payload.manifest);
});
test('WRAP-03 assinatura Sergio inválida ou aprovação ecoada não autoriza',()=>{
  const f=fixture(), e=JSON.parse(f.envelope());e.payload.manifest.approvedBy='Outro';
  assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now));e.approvalSignature='x';
  assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now));
  assert.throws(()=>verify0150SignedEnvelope(canonical({payload:f.payload}),f.policy,f.now));
});
test('WRAP-04 fonte/evidência ausentes, origem ecoada e identidade divergente negam',()=>{
  const f=fixture();
  for(const policy of [{},{...f.policy,reviewEvidence:null},{...f.policy,reviewEvidence:{...f.policy.reviewEvidence,sourceReference:f.policy.approval.sourceReference}},{...f.policy,approval:{...f.policy.approval,keySha256:'b'.repeat(64)}},{...f.policy,approval:{...f.policy.approval,signer:'Outro'}},{...f.policy,reviewEvidence:{...f.policy.reviewEvidence,kind:'operator-echo'}}])
    assert.throws(()=>verify0150SignedEnvelope(f.envelope(),policy,f.now));
});
test('WRAP-05 autor/operador nunca se apresentam como revisor independente',()=>{
  for(const field of ['author','operator']){
    const f=fixture();f.payload.provenance[field]='independent-reviewer';
    if(field==='operator'){f.payload.manifest.authorization.operator='independent-reviewer';f.payload.manifest.reservation.operator='independent-reviewer'}
    assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now));
  }
});
test('WRAP-06 janela <=5min, expirada, vazia ou futura nega',()=>{
  for(const mode of ['long','expired','future','empty']){
    const f=fixture(), w=f.payload.manifest.window;
    if(mode==='long')w.expiresAt=w.issuedAt+300001;
    if(mode==='expired')w.expiresAt=f.now;
    if(mode==='empty')w.expiresAt=w.issuedAt;
    if(mode==='future'){w.issuedAt=f.now+1;w.expiresAt=f.now+200}
    assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now));
  }
});
test('WRAP-07 escopo0150, origem e referência independente exatos',()=>{
  for(const mutate of [f=>f.payload.manifest.scope=['0149_tabelas_convenios_uf_recurso_glosa'],f=>f.payload.provenance.sourceReference='untrusted',f=>f.payload.manifest.reviewReference='other',f=>f.payload.provenance.issue=35,f=>f.payload.manifest.reservation.operator='different',f=>f.payload.provenance.reviewer='different']){
    const f=fixture();mutate(f);assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now));
  }
});
test('WRAP-08 parse failclosed rejeita duplicatas, whitespace, excesso e extra',()=>{
  const f=fixture(), s=f.envelope();
  for(const bytes of [s+'\n','{bad',s.replace('{','{"approvalSignature":"bad",'),canonical({...JSON.parse(s),extra:true}),canonical({...JSON.parse(s),reviewSignature:'not-required-or-accepted'}),' '.repeat(262145)])
    assert.throws(()=>verify0150SignedEnvelope(bytes,f.policy,f.now));
});
test('WRAP-09 mesma assinatura Sergio com source mutada nega na releitura',()=>{
  const f=fixture();verify0150SignedEnvelope(f.envelope(),f.policy,f.now);
  const e=JSON.parse(f.envelope());e.payload.manifest.window.expiresAt++;
  assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now));
});
test('WRAP-10 política sintética aceita pelo validador não habilita entrada operacional',async()=>{
  const f=fixture();verify0150SignedEnvelope(f.envelope(),f.policy,f.now);let reads=0;
  for(const field of ['trustPolicy','reviewEvidence','approval','policy']){
    const r=await runRestricted0150Operator({[field]:f.policy,readSignedEnvelope:()=>{reads++;return f.envelope()}});
    assert.equal(r.ok,false);assert.equal(r.operationalProductionReady,false);
  }
  assert.equal(reads,0);
});
test('WRAP-11 B1b só expiresAt e nova assinatura Sergio passam sem alterar revisão/source/artefatos',()=>{
  const f=fixture(), technical=canonical(f.policy.reviewEvidence), before=structuredClone(f.payload);
  verify0150SignedEnvelope(f.envelope(),f.policy,f.now);
  f.payload.manifest.window.expiresAt=f.now+250000;
  assert.deepEqual(verify0150SignedEnvelope(f.envelope(),f.policy,f.now),f.payload.manifest);
  assert.equal(canonical(f.policy.reviewEvidence),technical);
  before.manifest.window.expiresAt=f.payload.manifest.window.expiresAt;
  assert.deepEqual(f.payload,before);
});
test('WRAP-12 revisão/HEAD/tree/hashes mutados negam mesmo com nova assinatura Sergio',()=>{
  for(const mutate of [m=>m.reviewRevision='b'.repeat(40),m=>m.gitRevision='b'.repeat(40),m=>m.approvalRevision='b'.repeat(40),m=>m.procedureRevision='b'.repeat(40),m=>m.gitTree='b'.repeat(40),m=>m.fileSha256['scripts/migrations/0150-operador-restrito.mjs']='b'.repeat(64),m=>m.fileSha256={},m=>m.fileSha256['docs/extra.md']='a'.repeat(64)]){
    const f=fixture();mutate(f.payload.manifest);
    assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now));
  }
});
test('WRAP-13 evidência técnica não coautoriza delegação/reserva/backup da nova aprovação Sergio',()=>{
  const f=fixture(), evidence=canonical(f.policy.reviewEvidence);
  f.payload.provenance.operator='new-synthetic-operator';f.payload.manifest.authorization.operator='new-synthetic-operator';
  f.payload.manifest.reservation={operator:'new-synthetic-operator',reference:'new-synthetic-reservation'};
  f.payload.manifest.backupExceptionOrProof={reference:'new-synthetic-backup-proof'};
  assert.deepEqual(verify0150SignedEnvelope(f.envelope(),f.policy,f.now),f.payload.manifest);
  assert.equal(canonical(f.policy.reviewEvidence),evidence);
  // Apenas validador de vínculo; gates completos de destino/backup/etc continuam no executor.
});

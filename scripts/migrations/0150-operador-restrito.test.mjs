import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign } from 'node:crypto';
import { verify0150SignedEnvelope, runRestricted0150Operator } from './0150-operador-restrito.mjs';
const stable = x => Array.isArray(x) ? x.map(stable) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, stable(x[k])])) : x;
const canonical = x => JSON.stringify(stable(x));
const sha = x => createHash('sha256').update(x).digest('hex');
const keys = () => generateKeyPairSync('ed25519');
function fixture() {
 const a = keys(), r = keys(), now = Date.now();
 const root = (k, signer, sourceReference) => ({ signer, sourceReference, publicKeyPem: k.publicKey.export({ type:'spki',format:'pem' }), keySha256:sha(k.publicKey.export({type:'spki',format:'der'})) });
 const policy = {issue:34,migrationTag:'0150_permissoes_escopo_esteira',approval:root(a,'Sergio','synthetic-approval-source'),review:root(r,'independent-reviewer','synthetic-review-source')};
 const payload={provenance:{issue:34,migrationTag:policy.migrationTag,approvalSigner:'Sergio',reviewSigner:'independent-reviewer',sourceReference:'synthetic-approval-source',author:'synthetic-author',reviewer:'independent-reviewer',operator:'synthetic-operator'},manifest:{issue:34,scope:[policy.migrationTag],approvedBy:'Sergio',reviewReference:'synthetic-review-source',authorization:{operator:'synthetic-operator'},reservation:{operator:'synthetic-operator'},window:{issuedAt:now-1000,expiresAt:now+299000}}};
 const envelope=()=>canonical({payload,approvalSignature:sign(null,Buffer.from(canonical(payload)),a.privateKey).toString('base64'),reviewSignature:sign(null,Buffer.from(canonical(payload)),r.privateKey).toString('base64')});
 return {a,r,policy,payload,envelope,now};
}
test('WRAP-01 import/default/optin falsos não leem source, driver nem ambiente',async()=>{
 let n=0;for(const opts of [{},{enabled:true},{allowProduction:true},{readSignedEnvelope:()=>{n++;throw Error('must not read')},mysql:{createConnection:()=>{n++;throw Error('must not connect')}},readIssueApprovalManifest:()=>{n++;return {approvedBy:'Sergio'}}}]){
  const r=await runRestricted0150Operator(opts);assert.equal(r.ok,false);assert.equal(r.reason,'trusted_authority_not_configured');assert.equal(r.operationalProductionReady,false);
 }assert.equal(n,0);
});
test('WRAP-02 duas assinaturas Ed25519 independentes validam somente envelope sintético',()=>{const f=fixture();assert.deepEqual(verify0150SignedEnvelope(f.envelope(),f.policy,f.now),f.payload.manifest)});
test('WRAP-03 assinatura inválida ou aprovação ecoada não autoriza',()=>{const f=fixture();const e=JSON.parse(f.envelope());e.payload.manifest.approvedBy='Outro';assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now));e.approvalSignature='x';assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now));assert.throws(()=>verify0150SignedEnvelope(canonical({payload:f.payload}),f.policy,f.now))});
test('WRAP-04 roots ausentes, identidade divergente e mesma chave negam',()=>{const f=fixture();for(const policy of [{}, {...f.policy,review:f.policy.approval},{...f.policy,review:{...f.policy.review,keySha256:'b'.repeat(64)}},{...f.policy,approval:{...f.policy.approval,signer:'Outro'}}])assert.throws(()=>verify0150SignedEnvelope(f.envelope(),policy,f.now))});
test('WRAP-05 autor/operador nunca se autoaprovam como revisor',()=>{for(const field of ['author','operator']){const f=fixture();f.payload.provenance[field]='independent-reviewer';if(field==='operator'){f.payload.manifest.authorization.operator='independent-reviewer';f.payload.manifest.reservation.operator='independent-reviewer'}assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now))}});
test('WRAP-06 janela <=5min, expirada ou futura nega',()=>{for(const mode of ['long','expired','future']){const f=fixture();const w=f.payload.manifest.window;if(mode==='long')w.expiresAt=w.issuedAt+300001;if(mode==='expired')w.expiresAt=f.now;if(mode==='future'){w.issuedAt=f.now+1;w.expiresAt=f.now+200}assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now))}});
test('WRAP-07 escopo0150, origem e referência independente exatos',()=>{for(const mutate of [f=>f.payload.manifest.scope=['0149_tabelas_convenios_uf_recurso_glosa'],f=>f.payload.provenance.sourceReference='untrusted',f=>f.payload.manifest.reviewReference='other',f=>f.payload.provenance.issue=35,f=>f.payload.manifest.reservation.operator='different']){const f=fixture();mutate(f);assert.throws(()=>verify0150SignedEnvelope(f.envelope(),f.policy,f.now))}});
test('WRAP-08 parse failclosed rejeita duplicatas, whitespace, excesso e extra',()=>{const f=fixture(),s=f.envelope();for(const bytes of [s+'\n','{bad',s.replace('{','{"approvalSignature":"bad",'),canonical({...JSON.parse(s),extra:true}),' '.repeat(262145)])assert.throws(()=>verify0150SignedEnvelope(bytes,f.policy,f.now))});
test('WRAP-09 mesma assinatura com source mutada nega na releitura',()=>{const f=fixture();verify0150SignedEnvelope(f.envelope(),f.policy,f.now);const e=JSON.parse(f.envelope());e.payload.manifest.window.expiresAt++;assert.throws(()=>verify0150SignedEnvelope(canonical(e),f.policy,f.now))});
test('WRAP-10 política sintética aceita pelo validador não habilita entrada operacional',async()=>{const f=fixture();verify0150SignedEnvelope(f.envelope(),f.policy,f.now);let reads=0;const r=await runRestricted0150Operator({trustPolicy:f.policy,readSignedEnvelope:()=>{reads++;return f.envelope()}});assert.equal(r.ok,false);assert.equal(reads,0)});

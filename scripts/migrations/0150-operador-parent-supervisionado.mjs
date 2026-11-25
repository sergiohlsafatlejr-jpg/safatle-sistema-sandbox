import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadRestricted0150Attestation, preflightRestricted0150, applyRestricted0150,
  createInjectedMysql2TlsFactory, MIGRATION_TAG, EXPECTED_SQL_SHA256, PRODUCT_REVISION,
  RESERVATION_REFERENCE } from './0150-permissoes-esteira-restrita.mjs';

// Import inerte. NÃO existe publicação de autoridade/configuração nesta entrega.
// Parent é a boundary explicitamente confiada; hashes locais NÃO autenticam Sergio.
const CONTROL_DIRECTORY = '/home/ubuntu/private/prs-implantacao-20261125-0656/controle0150';
const TASK = '5n5Kc833dtcKaAhr1rbE27';
const TRUST = 'Parent-native-task-and-Issue34-supervision-v1';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const git = promisify(execFile);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ref = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{2,159}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(value);
function need(value, reason = 'parent_authority_invalid') { if (!value) throw Error(reason); }
export function canonical0150(value) {
  function clean(x, depth = 0) {
    need(depth < 32, 'json_depth');
    if (x === null || ['string', 'boolean'].includes(typeof x)) return x;
    if (typeof x === 'number' && Number.isSafeInteger(x)) return x;
    need(x && typeof x === 'object' && [Object.prototype, Array.prototype].includes(Object.getPrototypeOf(x)), 'json_type');
    const ds = Object.getOwnPropertyDescriptors(x);
    need(Reflect.ownKeys(ds).every(k => typeof k === 'string' && !['__proto__','constructor','prototype'].includes(k)
      && Object.hasOwn(ds[k], 'value')), 'json_accessor');
    if (Array.isArray(x)) {
      need(Object.keys(x).length === x.length && Object.keys(x).every((k,i) => k === String(i)), 'json_array');
      return x.map(v => clean(v, depth + 1));
    }
    need(Object.values(ds).every(d => d.enumerable), 'json_hidden');
    return Object.fromEntries(Object.keys(ds).sort().map(k => [k, clean(ds[k].value, depth + 1)]));
  }
  return JSON.stringify(clean(value));
}
function parse(bytes) {
  need(typeof bytes === 'string' && Buffer.byteLength(bytes) <= 262144, 'json_size');
  const value = JSON.parse(bytes); need(canonical0150(value) === bytes, 'json_noncanonical'); return value;
}
function keys(value, wanted) {
  need(value && !Array.isArray(value) && canonical0150(Object.keys(value).sort()) === canonical0150(wanted.slice().sort()), 'json_keys');
}
const same = (a,b) => canonical0150(a) === canonical0150(b);
function evidence(e, service, tool) {
  keys(e, ['file','sha256','service','tool','resultReference','capturedAt']);
  need(/^[A-Za-z0-9_-]{8,100}\.json$/.test(e.file) && digest(e.sha256) && ref(e.resultReference)
    && e.service === service && e.tool === tool && Number.isSafeInteger(e.capturedAt), 'evidence_source');
}
function windowValid(w, now) {
  keys(w, ['approvedBy','exclusive','reference','issuedAt','expiresAt']);
  need(w.approvedBy === 'Sergio' && w.exclusive === true && ref(w.reference)
    && Number.isSafeInteger(w.issuedAt) && Number.isSafeInteger(w.expiresAt)
    && w.issuedAt <= now && now < w.expiresAt && w.expiresAt > w.issuedAt
    && w.expiresAt - w.issuedAt <= 300000, 'window_invalid');
}
/** Validação pura; aceitar fixtures aqui não publica nem habilita controle operacional. */
export function validate0150ParentPublication(controlBytes, approvalBytes, reviewBytes, now = Date.now()) {
  const c = parse(controlBytes), a = parse(approvalBytes), r = parse(reviewBytes);
  keys(c, ['kind','trustModel','trustAcceptedBySergio','taskId','scope','operator','runId','manifestSha256',
    'approvalSha256','reviewSha256','configurationSha256','targetPort','checkpointTimeoutMs','authorBinding','acceptanceReference']);
  need(c.kind === 'parent-supervised-single-run-v1' && c.trustModel === TRUST && c.trustAcceptedBySergio === true
    && c.taskId === TASK && same(c.scope,[MIGRATION_TAG]) && ref(c.operator) && id(c.runId)
    && digest(c.manifestSha256) && c.approvalSha256 === sha(approvalBytes) && c.reviewSha256 === sha(reviewBytes)
    && digest(c.configurationSha256) && Number.isSafeInteger(c.targetPort) && c.targetPort > 0 && c.targetPort <= 65535
    && Number.isSafeInteger(c.checkpointTimeoutMs) && c.checkpointTimeoutMs > 0 && c.checkpointTimeoutMs <= 30000
    && ref(c.acceptanceReference), 'control_invalid');
  keys(c.authorBinding, ['role','senderIdSha256','bindingReference']);
  need(c.authorBinding.role === 'user' && digest(c.authorBinding.senderIdSha256) && ref(c.authorBinding.bindingReference), 'identity_binding');
  keys(r, ['kind','revision','tree','fileSha256','reviewer','report','provenance']);
  keys(r.report, ['file','sha256','sourceReference']);
  need(r.kind === 'detached-technical-review-v1' && /^[a-f0-9]{40}$/.test(r.revision)
    && /^[a-f0-9]{40}$/.test(r.tree) && ref(r.reviewer) && r.reviewer !== c.operator
    && /^[A-Za-z0-9_-]{8,100}\.json$/.test(r.report.file) && digest(r.report.sha256)
    && ref(r.report.sourceReference) && digest(r.provenance), 'review_invalid');
  need(r.fileSha256 && Object.keys(r.fileSha256).length > 0 && Object.entries(r.fileSha256).every(([p,h]) =>
    /^(scripts|docs|drizzle)\/[A-Za-z0-9._/-]+$/.test(p) && !p.split('/').includes('..') && digest(h)), 'review_hashes');
  keys(a, ['kind','manifest','presentation','originalUser','issueCoordination']);
  const m = a.manifest, p = a.presentation, u = a.originalUser;
  keys(p, ['sha256','revision','tree','reviewSha256','exactSql','manifestSha256','targetPort','runId','immutableReference']);
  keys(u, ['taskId','eventId','role','senderIdSha256','textSha256','approvedPresentationSha256','captured','explicit0150Approval']);
  evidence(u.captured, 'manus-tasks', 'read_task_conversation');
  evidence(a.issueCoordination, 'github', 'issue34-read');
  need(a.kind === 'original-user-exact-0150-approval-v1' && u.taskId === TASK && id(u.eventId) && u.role === 'user'
    && u.senderIdSha256 === c.authorBinding.senderIdSha256 && digest(u.textSha256) && u.explicit0150Approval === true
    && digest(p.sha256) && u.approvedPresentationSha256 === p.sha256 && ref(p.immutableReference)
    && p.reviewSha256 === c.reviewSha256 && p.targetPort === c.targetPort && p.exactSql === EXPECTED_SQL_SHA256
    && p.runId === c.runId && p.revision === r.revision && p.tree === r.tree && p.manifestSha256 === c.manifestSha256, 'original_source_invalid');
  keys(m, ['approvedBy','issue','scope','approvalRevision','reviewRevision','reviewReference','gitRevision','gitTree',
    'exactSql','fileSha256','productRevision','procedureRevision','procedureReference','physicalContract','canonicalTarget',
    'authorization','reservation','backupExceptionOrProof','window']);
  need(sha(canonical0150(m)) === c.manifestSha256 && m.approvedBy === 'Sergio' && m.issue === 34 && same(m.scope,c.scope)
    && [m.approvalRevision,m.reviewRevision,m.gitRevision,m.procedureRevision].every(v => v === r.revision)
    && m.gitTree === r.tree && same(m.fileSha256,r.fileSha256) && m.reviewReference === r.report.sourceReference
    && m.productRevision === PRODUCT_REVISION && m.exactSql === EXPECTED_SQL_SHA256 && ref(m.procedureReference)
    && same(m.physicalContract,{alteredTables:1,addedColumns:1,statements:1,rowCountInvariant:true}), 'manifest_binding');
  keys(m.canonicalTarget, ['reference','host','databaseName','serverProduct','serverVersion','certificateFingerprint']);
  need(ref(m.canonicalTarget.reference) && /^[a-z0-9.-]{1,253}$/.test(m.canonicalTarget.host)
    && /^[A-Za-z0-9_]{1,64}$/.test(m.canonicalTarget.databaseName) && m.canonicalTarget.serverProduct === 'tidb'
    && /tidb/i.test(m.canonicalTarget.serverVersion) && digest(m.canonicalTarget.certificateFingerprint), 'target_invalid');
  keys(m.authorization,['reference','operator','operation','only0150','approvedBy','productRevision','procedureRevision']);
  keys(m.reservation,['reference','preparationOnly','issue','status','exclusive','migrationTag','revision','operator']);
  need(m.authorization.operator === c.operator && ref(m.authorization.reference) && m.authorization.operation === 'applyRestricted0150'
    && m.authorization.only0150 === true && m.authorization.approvedBy === 'Sergio'
    && m.authorization.productRevision === PRODUCT_REVISION && m.authorization.procedureRevision === r.revision
    && m.reservation.reference === RESERVATION_REFERENCE && m.reservation.preparationOnly === false && m.reservation.issue === 34
    && m.reservation.status === 'MIGRAÇÃO RESERVADA' && m.reservation.exclusive === true && m.reservation.migrationTag === MIGRATION_TAG
    && m.reservation.revision === r.revision && m.reservation.operator === c.operator, 'delegation_reservation');
  const b = m.backupExceptionOrProof;
  const common = ['migrationTag','approvedBy','confirmed','confirmationReference','riskReference','kind'];
  keys(b, common.concat(b.kind === 'proof' ? ['durable','restorationVerified','homologationVerified','homologationReference','proofReference',
    'restorationReference','recoveryOwner','retentionReference'] : ['exceptionAuthorized','waivedRequirements']));
  need(b.migrationTag === MIGRATION_TAG && b.approvedBy === 'Sergio' && b.confirmed === true && ref(b.confirmationReference) && ref(b.riskReference)
    && ((b.kind === 'proof' && b.durable === true && b.restorationVerified === true && b.homologationVerified === true
      && ['homologationReference','proofReference','restorationReference','recoveryOwner','retentionReference'].every(k => ref(b[k])))
      || (b.kind === 'exception' && b.exceptionAuthorized === true && same(b.waivedRequirements,['backup','recovery','homologation']))), 'backup_required');
  windowValid(m.window, now);
  return { control:c, approval:a, review:r, manifest:m };
}
/** Resposta é evidência da supervisão Parent, não assinatura humana nem eco operacional. */
export function validate0150ParentResponse(bytes, request, publication, now = Date.now()) {
  const r = parse(bytes), c = publication.control, m = publication.manifest;
  keys(r, ['kind','taskId','runId','sequence','nonce','checkpoint','requestSha256','manifestSha256','approvalSha256',
    'capturedAt','expiresAt','decision','originalEventId','presentationSha256','taskRead','issueRead','reviewSha256']);
  need(r.kind === 'fresh-parent-checkpoint-v1' && r.taskId === TASK && r.runId === c.runId
    && r.sequence === request.sequence && r.nonce === request.nonce && r.checkpoint === request.checkpoint
    && r.requestSha256 === sha(canonical0150(request)) && r.manifestSha256 === c.manifestSha256
    && r.approvalSha256 === c.approvalSha256 && r.reviewSha256 === c.reviewSha256 && r.decision === 'continue'
    && r.originalEventId === publication.approval.originalUser.eventId
    && r.presentationSha256 === publication.approval.presentation.sha256, 'checkpoint_binding');
  need(Number.isSafeInteger(r.capturedAt) && Number.isSafeInteger(r.expiresAt) && request.requestedAt <= r.capturedAt
    && r.capturedAt <= now && now < r.expiresAt && r.expiresAt <= r.capturedAt + 30000
    && r.expiresAt <= m.window.expiresAt && now - r.capturedAt <= 30000, 'checkpoint_stale');
  for (const [e,service,tool] of [[r.taskRead,'manus-tasks','read_task_conversation'],[r.issueRead,'github','issue34-read']]) {
    evidence(e,service,tool); need(e.capturedAt >= request.requestedAt && e.capturedAt <= r.capturedAt, 'source_not_fresh');
  }
  windowValid(m.window,now); return r;
}
async function privateDirectory(dir) {
  // O_NOFOLLOW no arquivo final mais rejeição dos componentes simbólicos; mesmo UID NÃO é isolamento criptográfico.
  let current = path.parse(dir).root;
  for (const part of dir.split(path.sep).filter(Boolean)) {
    current = path.join(current,part); const s = await lstat(current); need(s.isDirectory() && !s.isSymbolicLink(), 'private_path');
  }
  const s = await lstat(dir); need(s.uid === process.getuid() && (s.mode & 0o077) === 0, 'private_permissions');
}
async function readPrivate(dir, name) {
  need(/^[A-Za-z0-9_.-]{1,160}$/.test(name) && !name.includes('..'), 'private_name'); await privateDirectory(dir);
  const file = await open(path.join(dir,name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await file.stat(); need(before.isFile() && before.uid === process.getuid() && (before.mode & 0o077) === 0
      && before.nlink === 1 && before.size <= 262144, 'private_file');
    const bytes = await file.readFile(); const after = await file.stat();
    need(bytes.length === before.size && before.size === after.size && before.mtimeMs === after.mtimeMs
      && before.ctimeMs === after.ctimeMs && before.ino === after.ino, 'private_changed');
    const text = bytes.toString('utf8'); need(Buffer.from(text).equals(bytes), 'private_utf8'); return text;
  } finally { await file.close(); }
}
async function createExclusive(dir,name,value) {
  await privateDirectory(dir);
  const file = await open(path.join(dir,name), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await file.writeFile(canonical0150(value)); await file.sync(); } finally { await file.close(); }
  const directory = await open(dir,constants.O_RDONLY | constants.O_DIRECTORY); try { await directory.sync(); } finally { await directory.close(); }
}
async function consume(dir,p) {
  // Host já validado canônico; metadados/revisão/new run jamais reabrem a identidade física.
  const physicalTarget = {host:p.manifest.canonicalTarget.host,port:p.control.targetPort,databaseName:p.manifest.canonicalTarget.databaseName};
  const target = sha(canonical0150(physicalTarget));
  const value = {kind:'consumed-in-flight-no-retry-v1',runId:p.control.runId,manifestSha256:p.control.manifestSha256,target,
    physicalTarget,canonicalTarget:p.manifest.canonicalTarget};
  await createExclusive(dir,`target-${target}.claim`,value);
  await createExclusive(dir,`run-${p.control.runId}.claim`,value);
}
async function checkedEvidence(dir,e) { need(sha(await readPrivate(dir,e.file)) === e.sha256,'evidence_bytes'); }
async function bridge(dir,p,budget) {
  let sequence = 0; const control = await readPrivate(dir,'control.json');
  const approval = await readPrivate(dir,'approval.json'), review = await readPrivate(dir,'review.json');
  need(control === canonical0150(p.control) && sha(approval) === p.control.approvalSha256
    && sha(review) === p.control.reviewSha256, 'publication_changed');
  return async () => {
    budget.check();
    need(control === await readPrivate(dir,'control.json') && approval === await readPrivate(dir,'approval.json')
      && review === await readPrivate(dir,'review.json'),'publication_changed');
    const request = {kind:'parent-checkpoint-request-v1',taskId:TASK,runId:p.control.runId,sequence:++sequence,
      nonce:randomBytes(24).toString('hex'),checkpoint:`core-authority-${sequence}`,manifestSha256:p.control.manifestSha256,
      requestedAt:Date.now(),deadline:Math.min(budget.deadline,Date.now()+p.control.checkpointTimeoutMs)};
    await createExclusive(dir,`${p.control.runId}-${sequence}.request.json`,request);
    while (Date.now() < request.deadline) {
      budget.check(); let bytes;
      try { bytes = await readPrivate(dir,`${p.control.runId}-${sequence}.response.json`); }
      catch (e) { if (e.code !== 'ENOENT') throw e; await sleep(Math.min(50,Math.max(1,request.deadline-Date.now()))); continue; }
      const r = validate0150ParentResponse(bytes,request,p); await checkedEvidence(dir,r.taskRead); await checkedEvidence(dir,r.issueRead);
      need(control === await readPrivate(dir,'control.json') && approval === await readPrivate(dir,'approval.json')
        && review === await readPrivate(dir,'review.json'),'publication_changed');
      validate0150ParentResponse(bytes,request,p); budget.authorizeUntil(r.expiresAt); budget.check(); return structuredClone(p.manifest);
    }
    budget.stop(); throw Error('checkpoint_timeout');
  };
}
function deadlineBudget(deadline, maxAwait) {
  let stopped = false, uncertain = false, authorityUntil = deadline;
  const check = () => { need(!stopped && Date.now() < Math.min(deadline,authorityUntil),'deadline_stopped'); };
  return {deadline,check,authorizeUntil(expiresAt){authorityUntil=expiresAt;},stop(){stopped=true;},get uncertain(){return uncertain;},
    async wait(action,physical = false,onLate) {
      check(); let timer;
      const pending = Promise.resolve().then(() => {check(); return action();});
      try {
        const value = await Promise.race([pending,new Promise((_,reject) => {timer=setTimeout(() => {
          stopped=true; uncertain ||= physical; reject(Error('deadline_uncertain_no_retry'));
        },Math.min(maxAwait,Math.max(1,Math.min(deadline,authorityUntil)-Date.now())));})]);
        check(); return value;
      } catch (e) {stopped=true; uncertain ||= physical; pending.then(v => {if(onLate)void onLate(v);},()=>{}); throw e;}
      finally {clearTimeout(timer);}
    }
  };
}
function boundedMysql(mysql,budget) {
  const sessions = new Set();
  const close = async raw => {try {await Promise.race([Promise.resolve().then(()=>raw.end()),sleep(1000)]);}catch{}};
  return {sessions,close, async createConnection(options) {
    const raw = await budget.wait(()=>mysql.createConnection(options),false,close); sessions.add(raw);
    // Garde chaque opération physique, y compris query interne du helper/getIdentity. Pas de race du core global.
    return new Proxy(raw,{get(object,key) {
      if (key === 'end') return () => close(object);
      if (['query','execute','beginTransaction','commit','rollback'].includes(key))
        return (...args) => budget.wait(()=>Reflect.apply(object[key],object,args),true);
      return Reflect.get(object,key,object);
    }});
  }};
}
function configuration(bytes,p) {
  need(sha(bytes) === p.control.configurationSha256,'configuration_changed'); const config = parse(bytes);
  keys(config,['connectionOptions','certificatePem']); const o=config.connectionOptions;
  keys(o,['host','port','database','user','password','connectTimeout','ssl']);
  keys(o.ssl,['ca','rejectUnauthorized','verifyIdentity','servername']);
  need(o.host === p.manifest.canonicalTarget.host && o.port === p.control.targetPort && o.database === p.manifest.canonicalTarget.databaseName
    && typeof o.user === 'string' && o.user.length > 0 && typeof o.password === 'string'
    && Number.isSafeInteger(o.connectTimeout) && o.connectTimeout > 0 && o.connectTimeout <= 30000
    && typeof o.ssl.ca === 'string' && o.ssl.ca.length > 0 && o.ssl.rejectUnauthorized === true
    && o.ssl.verifyIdentity === true && o.ssl.servername === o.host && typeof config.certificatePem === 'string', 'configuration_invalid');
  return config;
}
/** Entrada explícita, sem argumentos/policy/callback/env/CLI. Controle ausente nega ANTES de opções/mysql/Git. */
export async function runRestricted0150ParentOperator() {
  let budget, mysqlGuard, consumed = false;
  const denied = reason => Object.freeze({ok:false,phase:'parent-authority',reason,noRetry:true,retryAllowed:false,
    operationalProductionReady:false,uncertain:Boolean(budget?.uncertain),consumed});
  try {
    let controlBytes;
    try {controlBytes=await readPrivate(CONTROL_DIRECTORY,'control.json');}
    catch {return denied('parent_control_not_configured');}
    const approvalBytes=await readPrivate(CONTROL_DIRECTORY,'approval.json'), reviewBytes=await readPrivate(CONTROL_DIRECTORY,'review.json');
    const p=validate0150ParentPublication(controlBytes,approvalBytes,reviewBytes);
    budget=deadlineBudget(p.manifest.window.expiresAt,p.control.checkpointTimeoutMs);
    await checkedEvidence(CONTROL_DIRECTORY,p.approval.originalUser.captured);
    await checkedEvidence(CONTROL_DIRECTORY,p.approval.issueCoordination);
    await checkedEvidence(CONTROL_DIRECTORY,p.review.report);
    const presentation=await readPrivate(CONTROL_DIRECTORY,'presentation.json');
    need(sha(presentation) === p.approval.presentation.sha256,'presentation_changed');
    need(same(parse(presentation),{manifest:p.manifest,reviewSha256:p.control.reviewSha256,targetPort:p.control.targetPort,runId:p.control.runId,trustModel:TRUST}),'presentation_content');
    const att=await loadRestricted0150Attestation(); budget.check(); need(att.ok && att.gitRevision === p.review.revision
      && same(att.fileSha256,p.review.fileSha256) && att.exactSql === p.manifest.exactSql,'attestation_binding');
    const tree=String((await git('git',['rev-parse','HEAD^{tree}'],{cwd:root})).stdout).trim(); budget.check(); need(tree === p.review.tree,'tree_binding');
    const readIssueApprovalManifest=await bridge(CONTROL_DIRECTORY,p,budget); await readIssueApprovalManifest();
    // Consumption durable precedes config/driver import et tout contact. Claims incomplets restent bloquants.
    consumed=true; await consume(CONTROL_DIRECTORY,p); budget.check();
    const config=configuration(await readPrivate(CONTROL_DIRECTORY,'configuration.json'),p); budget.check();
    const mysql=await import('mysql2/promise'); budget.check(); mysqlGuard=boundedMysql(mysql.default ?? mysql,budget);
    const base=createInjectedMysql2TlsFactory({mysql:mysqlGuard,connectionOptions:config.connectionOptions});
    const createConnection=async()=>{budget.check();const c=await base.createConnection();budget.check();return c;};
    const contract={createConnection,canonicalTarget:{...p.manifest.canonicalTarget,certificatePem:config.certificatePem},readIssueApprovalManifest};
    const preflight=await preflightRestricted0150(contract); budget.check(); if(!preflight.ok)return preflight;
    const result=await applyRestricted0150({...contract,preflight});
    // Pós-COMMIT tardio é incerteza de validação, jamais cancelamento/rollback de DDL ou nova janela automática.
    if(budget.uncertain || Date.now() >= budget.deadline)return denied('deadline_uncertain_no_retry');
    return result;
  } catch {budget?.stop();return denied('parent_controls_failed_no_retry');}
  finally {if(mysqlGuard)for(const raw of mysqlGuard.sessions)await mysqlGuard.close(raw);}
}

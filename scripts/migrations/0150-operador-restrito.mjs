import { createHash, createPublicKey, verify } from 'node:crypto';
import { preflightRestricted0150, applyRestricted0150, createInjectedMysql2TlsFactory, loadRestricted0150Attestation } from './0150-permissoes-esteira-restrita.mjs';

// Nenhuma fonte/autoridade real foi fornecida. Habilitar exige OUTRA revisão e aceite de Sergio.
// Não há setter, env, CLI, callback ecoado ou política operacional injetável.
// reviewEvidence é evidência técnica confiável pinada, NÃO uma segunda autoridade operacional.
const OPERATIONAL_TRUST = Object.freeze({ issue: 34, migrationTag: '0150_permissoes_escopo_esteira', approval: null, reviewEvidence: null });
const canonical = x => JSON.stringify(stable(x));
function stable(x) {
  if (x === null || ['string', 'boolean'].includes(typeof x)) return x;
  if (typeof x === 'number' && Number.isSafeInteger(x)) return x;
  if (Array.isArray(x)) return x.map(stable);
  if (x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype)
    return Object.fromEntries(Object.keys(x).sort().map(k => [k, stable(x[k])]));
  throw Error('invalid_signed_value');
}
function need(v) { if (!v) throw Error('signed_authority_required'); }
const hash = x => createHash('sha256').update(x).digest('hex');
const same = (a, b) => canonical(a) === canonical(b);
const ref = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/#-]{2,159}$/.test(s);
const revision = s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
function authority(root) {
  need(root && ref(root.signer) && ref(root.sourceReference) && typeof root.publicKeyPem === 'string');
  const key = createPublicKey(root.publicKeyPem);
  need(key.asymmetricKeyType === 'ed25519');
  need(root.keySha256 === hash(key.export({ type: 'spki', format: 'der' })));
  return key;
}
function technicalEvidence(e) {
  need(e && same(Object.keys(e).sort(), ['fileSha256', 'kind', 'reviewer', 'revision', 'sourceReference', 'tree'])
    && e.kind === 'independent-technical-review' && revision(e.revision) && revision(e.tree)
    && ref(e.sourceReference) && ref(e.reviewer));
  need(e.fileSha256 && Object.getPrototypeOf(e.fileSha256) === Object.prototype && Object.keys(e.fileSha256).length > 0
    && Object.entries(e.fileSha256).every(([p, h]) => /^(scripts|docs|drizzle)\/[A-Za-z0-9._/-]+$/.test(p)
      && !p.split('/').includes('..') && typeof h === 'string' && /^[a-f0-9]{64}$/.test(h)));
  return e;
}
/** Validador puro de formato, evidência técnica e assinatura Sergio. Não habilita operador.
 * policy é exclusivamente argumento de validação/teste; o runner usa fonte/evidência internas.
 * Evidência técnica não vem do envelope/callback do operador nem coautoriza janela/backup/etc. */
export function verify0150SignedEnvelope(bytes, policy, now = Date.now()) {
  need(Number.isSafeInteger(now) && typeof bytes === 'string' && Buffer.byteLength(bytes, 'utf8') <= 262144);
  const envelope = JSON.parse(bytes);
  // JSON canônico rejeita duplicatas, campos ambíguos e bytes não assinados.
  need(canonical(envelope) === bytes && same(Object.keys(envelope).sort(), ['approvalSignature', 'payload']));
  const { payload } = envelope;
  need(payload && same(Object.keys(payload).sort(), ['manifest', 'provenance']));
  const approval = authority(policy?.approval), review = technicalEvidence(policy?.reviewEvidence);
  need(review.sourceReference !== policy.approval.sourceReference);
  const signature = envelope.approvalSignature;
  need(typeof signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(signature));
  const raw = Buffer.from(signature, 'base64');
  need(raw.length === 64 && raw.toString('base64') === signature
    && verify(null, Buffer.from(canonical(payload), 'utf8'), approval, raw));
  const m = payload.manifest, p = payload.provenance;
  need(m && p && same(Object.keys(p).sort(), ['approvalSigner', 'author', 'issue', 'migrationTag', 'operator', 'reviewer', 'sourceReference']));
  need(policy.issue === 34 && policy.migrationTag === '0150_permissoes_escopo_esteira' && p.issue === policy.issue
    && p.migrationTag === policy.migrationTag && m.issue === policy.issue && same(m.scope, [policy.migrationTag])
    && p.approvalSigner === policy.approval.signer && p.approvalSigner === 'Sergio'
    && p.sourceReference === policy.approval.sourceReference && m.approvedBy === 'Sergio');
  need(ref(p.author) && ref(p.reviewer) && ref(p.operator) && p.reviewer === review.reviewer
    && p.reviewer !== p.author && p.reviewer !== p.operator
    && m.authorization?.operator === p.operator && m.reservation?.operator === p.operator);
  // Só artefatos/revisão são vinculados à evidência independente; parâmetros operacionais são de Sergio.
  need(m.reviewReference === review.sourceReference && m.reviewRevision === review.revision
    && m.gitRevision === review.revision && m.approvalRevision === review.revision && m.procedureRevision === review.revision
    && m.gitTree === review.tree && same(m.fileSha256, review.fileSha256));
  const w = m.window;
  need(w && Number.isSafeInteger(w.issuedAt) && Number.isSafeInteger(w.expiresAt) && w.issuedAt <= now
    && now < w.expiresAt && w.expiresAt - w.issuedAt > 0 && w.expiresAt - w.issuedAt <= 300000);
  // Executor valida todos gates de pin, SQL, destino, autorização, backup e reserva antes de conectar.
  return structuredClone(m);
}
/** Única entrada operacional: atualmente SEMPRE desabilitada antes de qualquer I/O. */
export async function runRestricted0150Operator(options = {}) {
  const denied = () => Object.freeze({ ok: false, phase: 'authority', reason: 'trusted_authority_not_configured', retryAllowed: false, operationalProductionReady: false });
  if (!OPERATIONAL_TRUST.approval || !OPERATIONAL_TRUST.reviewEvidence) return denied();
  try {
    if (Object.keys(options).some(k => !['readSignedEnvelope', 'mysql', 'connectionOptions', 'canonicalTarget', 'operator'].includes(k))) return denied();
    need(typeof options.readSignedEnvelope === 'function' && ref(options.operator));
    const readIssueApprovalManifest = async () => {
      const m = verify0150SignedEnvelope(await options.readSignedEnvelope(), OPERATIONAL_TRUST);
      need(m.authorization.operator === options.operator);
      return m;
    };
    // Atestação e autoridade válidas ANTES de construir driver; factory permanece inerte.
    const att = await loadRestricted0150Attestation(); need(att.ok);
    const manifest = await readIssueApprovalManifest();
    need(manifest.approvalRevision === att.gitRevision && manifest.gitRevision === att.gitRevision && same(manifest.fileSha256, att.fileSha256));
    const { createConnection } = createInjectedMysql2TlsFactory({ mysql: options.mysql, connectionOptions: options.connectionOptions });
    const contract = { createConnection, canonicalTarget: options.canonicalTarget, readIssueApprovalManifest };
    const preflight = await preflightRestricted0150(contract);
    if (!preflight.ok) return preflight;
    return await applyRestricted0150({ ...contract, preflight });
  } catch { return denied(); }
}

import { createHash } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
export const DOMAIN = 'ROUGECHAIN_QPOSITORY_V1';
export function check(ok, message) { if (!ok) throw new Error(message); }
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const cid = bytes => `sha256:${hash(bytes)}`;
export function validCid(value) { check(typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value), 'Malformed CID'); return value; }
export function canonical(value) {
  function normalize(v) {
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'string') { check(/^[\x20-\x7e]*$/.test(v), 'Canonical strings must be printable ASCII'); return v; }
    if (typeof v === 'number') { check(Number.isSafeInteger(v) && !Object.is(v, -0), 'Canonical numbers must be safe integers'); return v; }
    if (Array.isArray(v)) return v.map(normalize);
    check(v && Object.getPrototypeOf(v) === Object.prototype, 'Unsupported canonical value');
    const out = Object.create(null);
    for (const key of Object.keys(v).sort()) { check(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key), 'Invalid canonical field'); out[key] = normalize(v[key]); }
    return out;
  }
  return Buffer.from(JSON.stringify(normalize(value)), 'utf8');
}
export function parseCanonical(bytes) {
  const value = JSON.parse(Buffer.from(bytes).toString('utf8'));
  check(canonical(value).equals(Buffer.from(bytes)), 'Noncanonical or duplicate-key envelope');
  return value;
}
export function exact(obj, fields) { check(obj && Object.getPrototypeOf(obj) === Object.prototype && Object.keys(obj).sort().join(',') === [...fields].sort().join(','), 'Malformed proof fields'); }
export function keyHex(value, size = 1952) { check(typeof value === 'string' && new RegExp(`^[a-f0-9]{${size * 2}}$`).test(value), 'Malformed ML-DSA key'); return value; }
export function name(value) { check(typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value), 'Owner/repository names must be lowercase ASCII (1-64 characters)'); return value; }
export const fingerprint = publicKey => hash(Buffer.from(keyHex(publicKey), 'hex'));
export const repositoryId = (publicKey, repo) => `${fingerprint(publicKey)}/${name(repo)}`;
export const symbol = repoId => `QPO${hash(repoId).slice(0,24).toUpperCase()}`;
export const collectionId = (publicKey, repoId) => `col:${keyHex(publicKey).slice(0,16)}:${symbol(repoId)}`;
const OID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
function identityFields(m) {
  name(m.owner); name(m.repository); keyHex(m.owner_public_key);
  check(m.repository_id === repositoryId(m.owner_public_key,m.repository), 'Repository identity mismatch');
  check(typeof m.chain_id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(m.chain_id), 'Invalid chain ID');
  check(typeof m.root === 'string' && /^[a-f0-9]{64}$/.test(m.root), 'Invalid repository root'); validCid(m.bundle_cid);
  check(typeof m.timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(m.timestamp) && new Date(m.timestamp).toISOString() === m.timestamp, 'Invalid timestamp');
  check(Number.isSafeInteger(m.sequence) && m.sequence > 0, 'Invalid sequence');
  if (m.sequence === 1) check(m.previous === null, 'Replayed initial proof'); else validCid(m.previous);
}
const ANCHOR_FIELDS=['protocol','version','repository_id','owner','repository','owner_public_key','chain_id','head','root','bundle_cid','timestamp','sequence','previous'];
// Version 1 anchors one commit. Version 2 additionally binds the signed push record it was anchored from.
export function validateManifest(m) {
  check(m && m.protocol === 'qpository' && (m.version === 1 || m.version === 2), 'Incompatible QPository protocol');
  exact(m, m.version === 2 ? [...ANCHOR_FIELDS,'push'] : ANCHOR_FIELDS); identityFields(m);
  check(typeof m.head === 'string' && OID.test(m.head), 'Invalid Git HEAD');
  if (m.version === 2) validCid(m.push);
  canonical(m); return m;
}
export const signingBytes = m => Buffer.concat([Buffer.from(`${DOMAIN}\0`), canonical(validateManifest(m))]);
export function signManifest(m, wallet) {
  check(wallet.publicKey === m.owner_public_key, 'Signer mismatch'); keyHex(wallet.privateKey,4032);
  return { manifest:m, signature:Buffer.from(ml_dsa65.sign(signingBytes(m),Buffer.from(wallet.privateKey,'hex'))).toString('hex') };
}
export function verifyEnvelope(bytes, expectedKey) {
  const e = parseCanonical(bytes); exact(e,['manifest','signature']); const m = validateManifest(e.manifest);
  check(m.owner_public_key === keyHex(expectedKey), 'Unknown signer');
  check(typeof e.signature === 'string' && /^[a-f0-9]{6618}$/.test(e.signature), 'Malformed signature');
  check(ml_dsa65.verify(Buffer.from(e.signature,'hex'),signingBytes(m),Buffer.from(expectedKey,'hex')), 'Invalid ML-DSA-65 signature'); return e;
}
// Signed push records: free, off-chain, hash-linked. A separate domain keeps them from ever verifying as an anchor manifest.
export const PUSH_DOMAIN = 'ROUGECHAIN_QPOSITORY_PUSH_V1';
export function refName(value) {
  check(typeof value === 'string' && value.length <= 200 && /^refs\/[\x21-\x7e]+$/.test(value) && !/[\\~^:?*[]|\.\.|@\{|\/\/|\/\.|\.lock(?:\/|$)|[\/.]$/.test(value), 'Unsupported ref name');
  return value;
}
export function validatePush(m) {
  check(m && m.protocol === 'qpository-push' && m.version === 1, 'Incompatible QPository push record');
  exact(m, ['protocol','version','repository_id','owner','repository','owner_public_key','chain_id','refs','head','root','bundle_cid','timestamp','sequence','previous']); identityFields(m);
  check(Array.isArray(m.refs) && m.refs.length > 0 && m.refs.length <= 10000, 'Invalid pushed refs');
  let last = '';
  for (const r of m.refs) {
    exact(r, ['name','oid']); refName(r.name); check(typeof r.oid === 'string' && OID.test(r.oid) && r.oid.length === m.refs[0].oid.length, 'Invalid pushed object');
    check(r.name > last, 'Pushed refs must be sorted and unique'); last = r.name;
  }
  const branches = m.refs.filter(r => r.name.startsWith('refs/heads/'));
  check(m.head === null ? branches.length === 0 : branches.some(r => r.name === m.head), 'Invalid default branch');
  canonical(m); return m;
}
const pushBytes = m => Buffer.concat([Buffer.from(`${PUSH_DOMAIN}\0`), canonical(validatePush(m))]);
export function signPush(m, wallet) {
  check(wallet.publicKey === m.owner_public_key, 'Signer mismatch'); keyHex(wallet.privateKey,4032);
  return { manifest:m, signature:Buffer.from(ml_dsa65.sign(pushBytes(m),Buffer.from(wallet.privateKey,'hex'))).toString('hex') };
}
// Without expectedKey the record is self-certifying only: the signer's fingerprint is part of repository_id.
export function verifyPush(bytes, expectedKey) {
  const e = parseCanonical(bytes); exact(e,['manifest','signature']); const m = validatePush(e.manifest);
  if (expectedKey !== undefined) check(m.owner_public_key === keyHex(expectedKey), 'Unknown signer');
  check(typeof e.signature === 'string' && /^[a-f0-9]{6618}$/.test(e.signature), 'Malformed signature');
  check(ml_dsa65.verify(Buffer.from(e.signature,'hex'),pushBytes(m),Buffer.from(m.owner_public_key,'hex')), 'Invalid ML-DSA-65 signature'); return e;
}

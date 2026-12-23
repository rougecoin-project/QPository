import { mkdir, readFile, writeFile, rename, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { Wallet } from '@rougechain/sdk';
import { canonical, check, name, keyHex, hash, repositoryId, signManifest, verifyEnvelope, verifyPush, fingerprint } from './protocol.mjs';
import { storageFrom } from './storage.mjs';
import { Chain } from './chain.mjs';
import { seal, unseal, ask } from './keystore.mjs';
import { git, repo, optionalConfig, head, clean, rootHash, bundle, checkBundle, checkoutBundle } from './git.mjs';
export async function readJson(path) { return JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,'')); }
export async function saveJson(path,value,exclusive=false) {
  await mkdir(resolve(path,'..'),{recursive:true,mode:0o700});
  if(exclusive) return writeFile(path,JSON.stringify(value),{mode:0o600,flag:'wx'});
  const temp=`${path}.${process.pid}.tmp`; await writeFile(temp,JSON.stringify(value),{mode:0o600}); await rename(temp,path);
}
export function settings() {
  return {home:resolve(process.env.QPO_HOME || join(homedir(),'.qpository')),api:process.env.QPO_API || 'https://testnet.rougechain.io/api',chainId:process.env.QPO_CHAIN_ID || 'rougechain-devnet-1',storage:process.env.QPO_STORAGE || resolve(process.env.QPO_HOME || join(homedir(),'.qpository'),'objects')};
}
const keyPath=s=>process.env.QPO_KEY_FILE || join(s.home,'identity.json'),unlocked=new Map();
function usable(w) { keyHex(w.publicKey); keyHex(w.privateKey,4032); check(Wallet.fromKeys(w.publicKey,w.privateKey).verify(),'Invalid local identity'); return w; }
// unlock=false returns only the public key and never asks for a passphrase; signing callers unlock once per process.
export async function identity(s,unlock=true) {
  const path=keyPath(s);
  let w;
  try { w=await readJson(path); } catch(e) { if(e.code!=='ENOENT' || process.env.QPO_KEY_FILE) throw e; w=Wallet.generateRandom().toJSON(); await mkdir(s.home,{recursive:true,mode:0o700});
    if(process.platform==='win32') {
      // Full paths: under Git's shell (git push, Git Bash) PATH lists Unix tools of the same names first.
      const system=join(process.env.SystemRoot || 'C:\\Windows','System32');
      const sid=execFileSync(join(system,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-[0-9-]+/)?.[0];
      check(sid,'Cannot determine local identity SID');
      execFileSync(join(system,'icacls.exe'),[s.home,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F'],{stdio:'pipe'});
    }
    // A passphrase supplied at creation means the private key never touches the disk unencrypted.
    if(process.env.QPO_PASSPHRASE!==undefined) { unlocked.set(path,usable(w)); await saveJson(path,seal(w,process.env.QPO_PASSPHRASE),true); return unlock ? w : {publicKey:w.publicKey}; }
    await saveJson(path,w,true); }
  if(!w.encrypted) return usable(w);
  keyHex(w.publicKey); if(!unlock) return {publicKey:w.publicKey};
  if(!unlocked.has(path)) unlocked.set(path,usable(unseal(w,await ask(`Passphrase for QPository identity ${fingerprint(w.publicKey).slice(0,12)}: `))));
  return unlocked.get(path);
}
export async function protect() {
  const s=settings(),path=keyPath(s),file=await readJson(path).catch(e=>{ if(e.code==='ENOENT') throw new Error('No local identity yet; qpo init or qpo fund creates one'); throw e; });
  const wallet=usable(file.encrypted ? unseal(file,await ask('Current passphrase: ')) : file);
  const sealed=seal(wallet,await ask('New passphrase: ',{variable:file.encrypted ? 'QPO_NEW_PASSPHRASE' : 'QPO_PASSPHRASE',confirm:true}));
  await saveJson(path,sealed); unlocked.delete(path); return {fingerprint:fingerprint(wallet.publicKey),changed:Boolean(file.encrypted)};
}
export async function unprotect() {
  const s=settings(),path=keyPath(s),file=await readJson(path); check(file.encrypted,'This identity is not passphrase protected');
  const wallet=usable(unseal(file,await ask('Current passphrase: '))); await saveJson(path,{publicKey:wallet.publicKey,privateKey:wallet.privateKey}); unlocked.delete(path); return {fingerprint:fingerprint(wallet.publicKey)};
}
export async function pin(s,owner,key) {
  const path=join(s.home,'owners',`${name(owner)}.json`);
  try { const old=await readJson(path); check(old.publicKey===key,'Owner alias already pinned to another signer'); }
  catch(e) { if(e.code!=='ENOENT') throw e; await saveJson(path,{publicKey:key},true); }
}
export async function expected(s,owner) {
  const supplied=process.env.QPO_OWNER_KEY; let pinned;
  try { pinned=(await readJson(join(s.home,'owners',`${name(owner)}.json`))).publicKey; } catch(e) { if(e.code!=='ENOENT') throw e; }
  check(supplied || pinned,'Unknown signer: set QPO_OWNER_KEY to the expected full ML-DSA public key');
  if(supplied && pinned) check(supplied===pinned,'Owner key conflicts with trust pin'); return keyHex(supplied || pinned);
}
export async function init(cwd=process.cwd()) {
  const r=repo(cwd); head(r.root); clean(r.root); rootHash(r.root,head(r.root));
  try { await readFile(r.state); throw new Error('Repository already initialized'); } catch(e) { if(e.code!=='ENOENT') throw e; }
  const s=settings(),w=await identity(s,false),owner=name(process.env.QPO_OWNER || 'test'),repository=name(process.env.QPO_REPO || basename(r.root).toLowerCase());
  await pin(s,owner,w.publicKey);
  const cfg={version:1,owner,repository,publicKey:w.publicKey,repositoryId:repositoryId(w.publicKey,repository),api:s.api,chainId:s.chainId,storage:s.storage,sequence:0,envelopeCid:null,proof:null,pending:null};
  await saveJson(r.state,cfg,true); return cfg;
}
// Existing SDK fees: 50 XRGE for the creator-only collection plus 5 XRGE per push.
export const FIRST_PUSH_COST=55;
export async function fund(cwd=process.cwd()) {
  const s=settings(); let cfg={};
  try { cfg=await readJson(repo(cwd).state); } catch { /* funding also works before init or outside a repository */ }
  const api=process.env.QPO_API || cfg.api || s.api,chainId=process.env.QPO_CHAIN_ID || cfg.chainId || s.chainId;
  const wallet=await identity(s),result=await new Chain(api,chainId).faucet(wallet,FIRST_PUSH_COST);
  return {...result,needed:FIRST_PUSH_COST,fingerprint:fingerprint(wallet.publicKey),api,chainId};
}
async function context(cwd) {
  const r=repo(cwd),cfg=await readJson(r.state); check(cfg.version===1,'Incompatible local QPository state');
  const s=settings(); const key=await expected(s,cfg.owner); check(key===cfg.publicKey && cfg.repositoryId===repositoryId(key,cfg.repository),'Local signer identity mismatch');
  check(!process.env.QPO_CHAIN_ID || process.env.QPO_CHAIN_ID===cfg.chainId,'Configured chain ID conflicts with repository');
  return {r,cfg,s,storage:storageFrom(process.env.QPO_STORAGE || cfg.storage,process.env.QPO_STORAGE_TOKEN),chain:new Chain(process.env.QPO_API || cfg.api,cfg.chainId)};
}
async function history(ctx) {
  const {cfg,storage,chain}=ctx; const records=await chain.history(cfg.publicKey,cfg.repositoryId,cfg.owner,cfg.repository,storage,cfg.sequence);
  if(cfg.sequence>0) check(records[cfg.sequence-1]?.envelopeCid===cfg.envelopeCid,'RougeChain proof checkpoint mismatch'); return records;
}
// Shared anchoring path: plan() describes the commit to prove; everything after it is identical for push and anchor.
async function publish(cwd,plan) {
  const ctx=await context(cwd),{r,cfg,s,storage,chain}=ctx;
  // A local exclusive lock prevents duplicate submissions by this repository.
  const lock=`${r.state}.lock`; await writeFile(lock,'push',{flag:'wx',mode:0o600});
  try {
    const records=await history(ctx),last=records.at(-1),p=await plan(ctx,last);
    check((await identity(s,false)).publicKey===cfg.publicKey,'Local private key does not match repository owner');
    // Recover a successfully mined push whose local state update was interrupted.
    if(last && p.same(last.envelope.manifest)) {
      Object.assign(cfg,{sequence:last.envelope.manifest.sequence,envelopeCid:last.envelopeCid,proof:last.proof,pending:null}); await saveJson(r.state,cfg); return cfg;
    }
    check(!cfg.pending,'Previous push has an uncertain outcome; do not resubmit until its on-chain record is reconciled (see README)');
    // Fail before uploading when the identity is certainly unfunded; nodes without a balance route are not blocked.
    let balance=null; try { balance=await chain.balance(cfg.publicKey); } catch { /* balance preflight is advisory */ }
    check(balance!==0,'Identity has no XRGE to pay for the push; run qpo fund on a testnet or transfer funds to the public key shown by qpo status');
    const wallet=await identity(s),bundleCid=await p.bundle();
    const manifest={protocol:'qpository',version:p.push ? 2 : 1,repository_id:cfg.repositoryId,owner:cfg.owner,repository:cfg.repository,owner_public_key:cfg.publicKey,chain_id:cfg.chainId,head:p.head,root:p.root,bundle_cid:bundleCid,timestamp:new Date().toISOString(),sequence:records.length+1,previous:last?.envelopeCid || null,...(p.push ? {push:p.push} : {})};
    const envelopeCid=await storage.put(canonical(signManifest(manifest,wallet)));
    cfg.pending=envelopeCid; await saveJson(r.state,cfg);
    const proof=await chain.anchor(wallet,cfg.repositoryId,envelopeCid,manifest.sequence,manifest);
    const confirmed=await chain.history(cfg.publicKey,cfg.repositoryId,cfg.owner,cfg.repository,storage,cfg.sequence);
    check(confirmed.at(-1)?.envelopeCid===envelopeCid,'Push superseded during confirmation');
    Object.assign(cfg,{sequence:manifest.sequence,envelopeCid,proof,pending:null}); await saveJson(r.state,cfg); return cfg;
  } finally { await rm(lock,{force:true}); }
}
export function push(cwd=process.cwd()) {
  return publish(cwd,async({r,storage})=>{
    clean(r.root); const commit=head(r.root),root=rootHash(r.root,commit);
    return {head:commit,root,same:m=>m.head===commit && m.root===root,bundle:async()=>{ const id=await storage.put(await bundle(r.root,commit)); check(head(r.root)===commit,'HEAD changed during packaging'); clean(r.root); return id; }};
  });
}
// Latest signed push for a repository. The storage pointer is an untrusted hint: the record must carry the owner's signature
// and must extend, link by link, the newest record this machine has already seen.
export async function latestPush(s,storage,key,id,owner,repository,chainId) {
  const path=join(s.home,'pushes',`${hash(id)}.json`); let seen=null;
  try { seen=await readJson(path); } catch(e) { if(e.code!=='ENOENT') throw e; }
  const top=await storage.getHead(id);
  if(!top) { check(!seen,'Signed push log rollback: storage no longer lists pushes this machine has seen'); return null; }
  const load=async c=>{ const e=verifyPush(await storage.get(c),key),m=e.manifest; check(m.repository_id===id && m.owner===owner && m.repository===repository && m.chain_id===chainId,'Replayed or incompatible signed push'); return e; };
  const envelope=await load(top);
  if(seen) await extendsPush(load,envelope.manifest,top,seen.sequence,seen.cid,'Signed push log was rolled back or rewritten after this machine saw it');
  if(!seen || envelope.manifest.sequence>seen.sequence) await saveJson(path,{sequence:envelope.manifest.sequence,cid:top});
  return {cid:top,envelope,manifest:envelope.manifest,load};
}
async function extendsPush(load,m,at,sequence,expectedCid,message) {
  check(m.sequence>=sequence && m.sequence-sequence<=10000,message);
  while(m.sequence>sequence) { const previous=(await load(m.previous)).manifest; check(previous.sequence===m.sequence-1 && previous.timestamp<=m.timestamp,'Broken signed push chain'); at=m.previous; m=previous; }
  check(at===expectedCid,message);
}
export function recordPush(s,id,sequence,cid) { return saveJson(join(s.home,'pushes',`${hash(id)}.json`),{sequence,cid}); }
// The anchor of a version 2 proof must describe the default branch of the signed push it names.
async function anchoredPush(storage,m,key) {
  const pm=verifyPush(await storage.get(m.push),key).manifest;
  check(pm.repository_id===m.repository_id && pm.chain_id===m.chain_id && pm.bundle_cid===m.bundle_cid && pm.head && pm.refs.find(x=>x.name===pm.head).oid===m.head,'Anchored signed push does not match the proof'); return pm;
}
// Anchors the latest signed push: one RougeChain record covers every push since the previous anchor.
export async function anchor(cwd=process.cwd()) {
  let covered; const cfg=await publish(cwd,async({r,cfg,s,storage},last)=>{
    const p=await latestPush(s,storage,cfg.publicKey,cfg.repositoryId,cfg.owner,cfg.repository,cfg.chainId);
    check(p,`No signed pushes found; run git push to rouge://${cfg.owner}/${cfg.repository} first`); const pm=p.manifest; covered=pm.sequence;
    check(pm.head,'The latest signed push has no branch to anchor');
    const commit=pm.refs.find(x=>x.name===pm.head).oid; let local;
    try { local=git(r.root,['rev-parse','--verify','--quiet',`${commit}^{commit}`]).trim(); } catch { local=null; }
    check(local===commit,'The pushed default branch is not available in this repository; fetch it first');
    const earlier=last?.envelope.manifest.push;
    if(earlier && earlier!==p.cid) { const before=(await p.load(earlier)).manifest; await extendsPush(p.load,pm,p.cid,before.sequence,earlier,'Signed push log does not extend the previously anchored push'); }
    return {head:commit,root:rootHash(r.root,commit),push:p.cid,same:m=>m.push===p.cid,bundle:async()=>pm.bundle_cid};
  });
  return {...cfg,covered};
}
export async function clone(uri,cwd=process.cwd(),destination) {
  const match=/^rouge:\/\/([a-z0-9][a-z0-9_-]{0,63})\/([a-z0-9][a-z0-9_-]{0,63})$/.exec(uri); check(match,'Malformed rouge URI');
  const [,owner,repository]=match,s=settings(),key=await expected(s,owner),id=repositoryId(key,repository);
  const storage=storageFrom(s.storage,process.env.QPO_STORAGE_TOKEN),chain=new Chain(s.api,s.chainId);
  const records=await chain.history(key,id,owner,repository,storage),latest=records.at(-1); check(latest,'No canonical QPository proof found');
  const m=latest.envelope.manifest,bytes=await storage.get(m.bundle_cid),dir=await mkdtemp(join(tmpdir(),'qpo-clone-')),target=resolve(cwd,destination || repository);
  try {
    const path=join(dir,'repo.bundle'); await writeFile(path,bytes); await checkBundle(path,m); await checkoutBundle(path,target,m);
    const r=repo(target); await saveJson(r.state,{version:1,owner,repository,publicKey:key,repositoryId:id,api:s.api,chainId:s.chainId,storage:s.storage,sequence:m.sequence,envelopeCid:latest.envelopeCid,proof:latest.proof},true);
    await pin(s,owner,key); await verify(target); return target;
  } finally { await rm(dir,{recursive:true,force:true}); }
}
export async function verify(cwd=process.cwd()) {
  const ctx=await context(cwd),{r,cfg,storage}=ctx; check(cfg.envelopeCid,'Repository has no published proof');
  const records=await history(ctx),latest=records.at(-1); check(latest?.envelopeCid===cfg.envelopeCid,'Local repository proof is not the latest canonical proof; clone the latest state');
  const e=verifyEnvelope(await storage.get(cfg.envelopeCid),cfg.publicKey),m=e.manifest;
  check(head(r.root)===m.head,'Local Git HEAD does not match proven HEAD'); clean(r.root); check(rootHash(r.root,m.head)===m.root,'Repository root mismatch');
  await storage.get(m.bundle_cid); const pushes=m.version===2 ? (await anchoredPush(storage,m,cfg.publicKey)).sequence : null;
  return {head:m.head,root:m.root,proof:latest.proof,fingerprint:fingerprint(cfg.publicKey),pushes};
}
// Read-only view of the signed push log and the RougeChain records that cover it, newest push first.
export async function log(cwd=process.cwd(),limit=50) {
  check(Number.isSafeInteger(limit) && limit>=1 && limit<=1000,'limit must be between 1 and 1000');
  const ctx=await context(cwd),{cfg,s,storage}=ctx,records=await history(ctx),anchors=[];
  const p=await latestPush(s,storage,cfg.publicKey,cfg.repositoryId,cfg.owner,cfg.repository,cfg.chainId);
  for(const x of records) { const m=x.envelope.manifest; anchors.push({record:m.sequence,proof:x.proof,head:m.head,timestamp:m.timestamp,coversPushesThrough:m.version===2 ? (await anchoredPush(storage,m,cfg.publicKey)).sequence : null}); }
  const pushes=[]; let at=p?.cid,m=p?.manifest;
  while(m && pushes.length<limit) {
    const by=anchors.find(x=>x.coversPushesThrough>=m.sequence);
    pushes.push({sequence:m.sequence,cid:at,timestamp:m.timestamp,defaultBranch:m.head,refs:m.refs,anchoredBy:by ? by.proof : null});
    if(!m.previous) break; at=m.previous; m=(await p.load(at)).manifest;
  }
  return {uri:`rouge://${cfg.owner}/${cfg.repository}`,fingerprint:fingerprint(cfg.publicKey),chainId:cfg.chainId,totalPushes:p ? p.manifest.sequence : 0,unanchoredPushes:p ? p.manifest.sequence-Math.max(0,...anchors.map(x=>x.coversPushesThrough || 0)) : 0,pushes,anchors};
}
// Balance of the local identity. Needs only the public key, so it never asks for a passphrase.
export async function balance() {
  const s=settings(),w=await readJson(keyPath(s)).catch(e=>{ if(e.code==='ENOENT') throw new Error('No local identity yet; qpo init or the first git push creates one'); throw e; });
  keyHex(w.publicKey); return {fingerprint:fingerprint(w.publicKey),publicKey:w.publicKey,chainId:s.chainId,balance:await new Chain(s.api,s.chainId).balance(w.publicKey),firstAnchorCost:FIRST_PUSH_COST,laterAnchorCost:5,unit:'XRGE'};
}
export async function status(cwd=process.cwd()) {
  const {r,cfg,s}=await context(cwd),key=await readJson(keyPath(s)).catch(()=>null);
  return {keyProtection:!key ? 'no local signing key' : key.publicKey!==cfg.publicKey ? 'local key belongs to another identity' : key.encrypted ? 'passphrase' : 'none (run qpo protect)',uri:`rouge://${cfg.owner}/${cfg.repository}`,head:head(r.root),sequence:cfg.sequence,proof:cfg.proof,publicKey:cfg.publicKey,fingerprint:fingerprint(cfg.publicKey),storage:cfg.storage,api:cfg.api,chainId:cfg.chainId,scope:'Committed reachable Git objects; untracked files excluded'};
}

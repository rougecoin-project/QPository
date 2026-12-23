// Git remote helper for rouge://owner/repository: plain git push/fetch/clone against signed push records.
// A push signs and stores a record; it never contacts RougeChain. qpo anchor publishes the proof later.
import { createInterface } from 'node:readline';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { canonical, check, refName, repositoryId, signPush } from './protocol.mjs';
import { git, rootHash, bundleRefs, checkRefsBundle } from './git.mjs';
import { storageFrom } from './storage.mjs';
import { settings, identity, pin, expected, readJson, saveJson, latestPush, recordPush } from './qpo.mjs';
const LOCATION=['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_PREFIX','GIT_COMMON_DIR','GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_NAMESPACE'];
const quiet=fn=>{ try { return fn().trim(); } catch { return null; } };
export async function helper(url,{input=process.stdin,output=process.stdout,log=console.error}={}) {
  const match=/^rouge:\/\/([a-z0-9][a-z0-9_-]{0,63})\/([a-z0-9][a-z0-9_-]{0,63})\/?$/.exec(url || ''); check(match,'Malformed rouge URI; expected rouge://owner/repository');
  check(process.env.GIT_DIR,'git-remote-rouge is started by Git; use git push, git fetch or git clone with a rouge:// URL');
  // Git points the helper at the repository through its environment. Capture it once, then clear it so scratch repositories stay separate.
  const gitDir=resolve(process.env.GIT_DIR); for(const key of LOCATION) delete process.env[key];
  const [,owner,repository]=match,s=settings(),statePath=join(gitDir,'qpository.json');
  let cfg=null; try { cfg=await readJson(statePath); } catch(e) { if(e.code!=='ENOENT') throw e; }
  if(cfg && (cfg.owner!==owner || cfg.repository!==repository)) cfg=null;
  const storageLocation=process.env.QPO_STORAGE || cfg?.storage || s.storage,storage=storageFrom(storageLocation,process.env.QPO_STORAGE_TOKEN),chainId=process.env.QPO_CHAIN_ID || cfg?.chainId || s.chainId;
  const say=text=>new Promise(done=>output.write(text,done));
  let key,wallet,remote,objectFormat=false;
  // Reading needs the owner's pinned or supplied public key; publishing needs the matching local identity.
  async function load(forPush) {
    if(forPush) {
      wallet=await identity(s,false);
      try { key=await expected(s,owner); } catch(e) { if(!/Unknown signer/.test(e.message)) throw e; await pin(s,owner,wallet.publicKey); key=wallet.publicKey; }
      check(key===wallet.publicKey,`This identity does not own rouge://${owner}/${repository}; only the owner's key can publish`);
    } else key=await expected(s,owner);
    remote=await latestPush(s,storage,key,repositoryId(key,repository),owner,repository,chainId);
  }
  async function list(forPush) {
    await load(forPush); const lines=[];
    if(objectFormat) lines.push(`:object-format ${remote ? (remote.manifest.refs[0].oid.length===64 ? 'sha256' : 'sha1') : git(gitDir,['rev-parse','--show-object-format']).trim()}`);
    if(remote) { for(const r of remote.manifest.refs) lines.push(`${r.oid} ${r.name}`); if(remote.manifest.head) lines.push(`@${remote.manifest.head} HEAD`); }
    await say(lines.map(x=>x+'\n').join('')+'\n');
  }
  async function fetchAll() {
    if(!remote) await load(false); check(remote,'Nothing has been pushed to this repository');
    const m=remote.manifest,dir=await mkdtemp(join(tmpdir(),'qpo-fetch-'));
    try {
      const path=join(dir,'refs.bundle'); await writeFile(path,await storage.get(m.bundle_cid));
      await checkRefsBundle(path,[...new Set(m.refs.map(r=>r.oid))],m.root);
      git(gitDir,['bundle','unbundle',path]);
    } finally { await rm(dir,{recursive:true,force:true}); }
    await say('\n');
  }
  async function pushAll(specs) {
    const results=new Map();
    try {
      check(!git(gitDir,['rev-parse','--is-shallow-repository']).includes('true'),'Shallow repositories are unsupported');
      if(!wallet) await load(true);
      const refs=new Map((remote?.manifest.refs || []).map(r=>[r.name,r.oid]));
      for(const spec of specs) {
        const force=spec.startsWith('+'),at=spec.indexOf(':'),src=spec.slice(force ? 1 : 0,at),dst=spec.slice(at+1);
        try {
          refName(dst); const old=refs.get(dst);
          if(!src) { check(old,'remote ref does not exist'); refs.delete(dst); results.set(dst,null); continue; }
          const oid=git(gitDir,['rev-parse','--verify','--end-of-options',src]).trim();
          if(old && old!==oid && !force) {
            check(dst.startsWith('refs/heads/'),'already exists');
            check(quiet(()=>git(gitDir,['rev-parse','--verify','--quiet',`${old}^{commit}`]))===old,'fetch first');
            check(quiet(()=>git(gitDir,['merge-base','--is-ancestor',old,oid]))!==null,'non-fast-forward');
          }
          refs.set(dst,oid); results.set(dst,null);
        } catch(e) { results.set(dst,e.message.split('\n')[0]); }
      }
      if(![...results.values()].some(x=>x===null)) return;
      const next=[...refs].map(([name,oid])=>({name,oid})).sort((a,b)=>a.name<b.name ? -1 : 1);
      check(next.length,'A repository must keep at least one ref');
      for(const r of next) check(quiet(()=>git(gitDir,['cat-file','-t',r.oid])),`${r.name} is not available locally; fetch first`);
      const branches=next.filter(r=>r.name.startsWith('refs/heads/')).map(r=>r.name),current=quiet(()=>git(gitDir,['symbolic-ref','--quiet','HEAD']));
      const head=[remote?.manifest.head,current,'refs/heads/main','refs/heads/master',branches[0]].find(x=>branches.includes(x)) || null;
      // Unlock the key before taking the lock, so a passphrase prompt is never answered while other pushes are held off.
      const signer=await identity(s),lock=join(gitDir,'qpository-push.lock'); await writeFile(lock,'push',{flag:'wx',mode:0o600});
      try {
        const root=rootHash(gitDir,[...new Set(next.map(r=>r.oid))]),bundleCid=await storage.put(await bundleRefs(gitDir,next,head)),id=repositoryId(key,repository);
        const manifest={protocol:'qpository-push',version:1,repository_id:id,owner,repository,owner_public_key:key,chain_id:chainId,refs:next,head,root,bundle_cid:bundleCid,timestamp:new Date().toISOString(),sequence:(remote?.manifest.sequence || 0)+1,previous:remote?.cid || null};
        const envelopeCid=await storage.put(canonical(signPush(manifest,signer)));
        await storage.setHead(id,envelopeCid); await recordPush(s,id,manifest.sequence,envelopeCid);
        // First publish from this clone: record the public settings qpo anchor, verify and status expect.
        if(!cfg) { cfg={version:1,owner,repository,publicKey:key,repositoryId:id,api:s.api,chainId,storage:storageLocation,sequence:0,envelopeCid:null,proof:null,pending:null}; await saveJson(statePath,cfg,true).catch(e=>{ if(e.code!=='EEXIST') throw e; }); }
        remote={cid:envelopeCid,manifest};
        log(`QPository: signed push #${manifest.sequence} stored (${envelopeCid}). Not yet on RougeChain; run qpo anchor to publish the proof.`);
      } finally { await rm(lock,{force:true}); }
    } catch(e) { const reason=e.code==='EEXIST' ? 'another push is in progress (if none is, delete qpository-push.lock in the .git directory)' : e.message.split('\n')[0]; for(const [dst,status] of results) if(status===null) results.set(dst,reason); for(const spec of specs) { const dst=spec.slice(spec.indexOf(':')+1); if(!results.has(dst)) results.set(dst,reason); } }
    finally { await say([...results].map(([dst,error])=>error===null ? `ok ${dst}\n` : `error ${dst} ${error}\n`).join('')+'\n'); }
  }
  let fetching=false,pushing=[];
  for await(const line of createInterface({input})) {
    if(line==='capabilities') await say('fetch\npush\noption\nobject-format\n\n');
    else if(line.startsWith('option ')) { if(line.split(' ')[1]==='object-format') { objectFormat=true; await say('ok\n'); } else await say('unsupported\n'); }
    else if(line==='list' || line==='list for-push') await list(line.endsWith('for-push'));
    else if(line.startsWith('fetch ')) fetching=true;
    else if(line.startsWith('push ')) pushing.push(line.slice(5));
    else if(line==='') { if(fetching) { fetching=false; await fetchAll(); } else if(pushing.length) { const specs=pushing; pushing=[]; await pushAll(specs); } else break; }
    else throw new Error(`Unsupported remote helper command: ${line}`);
  }
}

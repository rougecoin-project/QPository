import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join, delimiter } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { nodeFixture } from './fixture.mjs';
import { storageServer } from '../bin/storage.mjs';
import { canonical, hash, signPush, verifyPush, validateManifest } from '../src/protocol.mjs';
import { verifyPublished } from '../website/src/verify.mjs';
const cli=resolve('bin/qpo.mjs'),helper=resolve('bin/git-remote-qpo.mjs');
async function run(command,args,cwd,env) {
  const child=spawn(command,args,{cwd,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',...env},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr=''; child.stdout.on('data',b=>stdout+=b); child.stderr.on('data',b=>stderr+=b); const [code]=await once(child,'close'); return {code,stdout,stderr};
}
async function listen(server) { server.listen(0,'127.0.0.1'); await once(server,'listening'); return `http://127.0.0.1:${server.address().port}`; }
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-remote-')),fixture=nodeFixture(),api=await listen(fixture.server),cas=storageServer(join(dir,'cas'),'storage-test-token'),url=await listen(cas);
  const servers=[fixture.server,cas];
  t.after(async()=>{ for(const s of servers) { s.closeAllConnections(); await new Promise(r=>s.close(r)); } await rm(dir,{recursive:true,force:true}); });
  // Git finds remote helpers on PATH; this shim stands in for the npm-installed git-remote-rouge command.
  const bin=join(dir,'bin'); await mkdir(bin);
  for(const name of ['git-remote-rouge','git-remote-qpo']) { await writeFile(join(bin,name),`#!/bin/sh\nexec "${process.execPath.replaceAll('\\','/')}" "${helper.replaceAll('\\','/')}" "$@"\n`); await chmod(join(bin,name),0o755); }
  const base={PATH:`${bin}${delimiter}${process.env.PATH}`,QPO_API:`${api}/api`,QPO_CHAIN_ID:'qpo-test-chain',QPO_STORAGE:url,QPO_CONFIRM_TIMEOUT_MS:'2000'};
  const owner={...base,QPO_HOME:join(dir,'owner'),QPO_STORAGE_TOKEN:'storage-test-token'};
  const git=async(cwd,env,...args)=>{ const r=await run('git',args,cwd,env); assert.equal(r.code,0,`git ${args.join(' ')}: ${r.stderr}`); return r; };
  const gitFails=async(cwd,env,pattern,...args)=>{ const r=await run('git',args,cwd,env); assert.notEqual(r.code,0,`git ${args.join(' ')} unexpectedly succeeded`); assert.match(r.stderr,pattern); };
  const qpo=async(cwd,env,...args)=>{ const r=await run(process.execPath,[cli,...args],cwd,env); assert.equal(r.code,0,r.stderr); return r.stdout; };
  const commit=async(repo,file,text,message)=>{ await writeFile(join(repo,file),text); await git(repo,owner,'add','.'); await git(repo,owner,'commit','-m',message); };
  const create=async(name,...format)=>{ const repo=join(dir,name); await git(dir,owner,'init','-b','main',...format,repo); for(const [k,v] of [['user.name','QPo Test'],['user.email','qpo@example.test'],['core.autocrlf','false']]) await git(repo,owner,'config',k,v); return repo; };
  return {dir,fixture,url,base,owner,git,gitFails,qpo,commit,create,servers,casDir:join(dir,'cas')};
}
test('plain git push, clone and fetch over rouge:// are signed, free of chain fees, and anchored on demand',async(t)=>{
  const {dir,fixture,url,base,owner,git,gitFails,qpo,commit,create,servers,casDir}=await setup(t);
  const a=await create('demo'); await commit(a,'hello.txt','hello qpository\n','initial commit');
  await git(a,owner,'checkout','-b','dev'); await commit(a,'dev.txt','dev\n','dev work'); await git(a,owner,'checkout','main'); await git(a,owner,'tag','-a','v1','-m','first release');
  await git(a,owner,'remote','add','origin','rouge://test/demo');
  const first=await git(a,owner,'push','-u','origin','main','dev','v1'); assert.match(first.stderr,/signed push #1 stored/); assert.match(first.stderr,/Not yet on RougeChain/);
  assert.equal(fixture.requests.length,0,'a signed push must not submit anything to the chain');
  const identity=JSON.parse(await readFile(join(owner.QPO_HOME,'identity.json'),'utf8'));
  const state=JSON.parse(await readFile(join(a,'.git','qpository.json'),'utf8')),key=hash(state.repositoryId);
  const one=(await readFile(join(casDir,'heads',key),'utf8')).trim(),record=verifyPush(await readFile(join(casDir,one.slice(7))),identity.publicKey).manifest;
  assert.deepEqual(record.refs.map(r=>r.name),['refs/heads/dev','refs/heads/main','refs/tags/v1']); assert.equal(record.head,'refs/heads/main'); assert.equal(record.sequence,1);
  for(const file of await readdir(casDir)) if(file!=='heads') assert.equal((await readFile(join(casDir,file))).includes(identity.privateKey),false);

  // An independent reader holds only the owner's public key and no storage write token.
  const reader={...base,QPO_HOME:join(dir,'reader'),QPO_OWNER_KEY:identity.publicKey};
  await gitFails(dir,{...base,QPO_HOME:join(dir,'stranger')},/Unknown signer/,'clone','rouge://test/demo','stranger-clone');
  await git(dir,reader,'clone','rouge://test/demo','clone'); const c=join(dir,'clone');
  assert.equal(await readFile(join(c,'hello.txt'),'utf8'),'hello qpository\n');
  assert.match((await git(c,reader,'branch','-a')).stdout,/remotes\/origin\/dev/); assert.equal((await git(c,reader,'tag')).stdout.trim(),'v1');
  assert.equal((await git(c,reader,'cat-file','-t','v1')).stdout.trim(),'tag','annotated tags keep their tag object');
  await git(dir,reader,'clone','qpo::rouge://test/demo','clone-qpo');

  await commit(a,'hello.txt','hello again\n','second commit'); assert.match((await git(a,owner,'push')).stderr,/signed push #2/);
  await git(c,reader,'pull'); assert.equal(await readFile(join(c,'hello.txt'),'utf8'),'hello again\n');

  // Only the owner key can publish; history rewrites need --force and stay visible as a new signed record.
  await git(c,reader,'config','user.name','Reader'); await git(c,reader,'config','user.email','reader@example.test');
  await writeFile(join(c,'mine.txt'),'x'); await git(c,reader,'add','.'); await git(c,reader,'commit','-m','reader change');
  await gitFails(c,reader,/does not own rouge:\/\/test\/demo/,'push','origin','main');
  await git(a,owner,'reset','--hard','HEAD~1'); await gitFails(a,owner,/non-fast-forward|rejected/,'push','origin','main');
  await git(a,owner,'push','--force','origin','main'); await git(a,owner,'push','origin',':dev');
  await git(c,reader,'reset','--hard','origin/main'); await git(c,reader,'fetch','--prune','--force','origin');
  assert.doesNotMatch((await git(c,reader,'branch','-a')).stdout,/origin\/dev/);
  assert.equal(fixture.requests.length,0);

  // The storage pointer only moves forward, only for the repository's own key.
  const four=(await readFile(join(casDir,'heads',key),'utf8')).trim(),put=(k,body)=>fetch(`${url}/heads/${k}`,{method:'PUT',body,headers:{Authorization:'Bearer storage-test-token'}});
  assert.equal((await put(key,one)).status,409,'storage must refuse to roll the push log back');
  assert.equal((await fetch(`${url}/heads/${key}`,{method:'PUT',body:four})).status,401);
  const {Wallet}=await import('@rougechain/sdk'),{repositoryId}=await import('../src/protocol.mjs'),other=Wallet.generateRandom().toJSON();
  const forged=canonical(signPush({...record,owner_public_key:other.publicKey,repository_id:repositoryId(other.publicKey,'demo'),sequence:5,previous:four},other)),forgedCid=`sha256:${hash(forged)}`;
  assert.equal((await fetch(`${url}/objects/${forgedCid.slice(7)}`,{method:'PUT',body:forged,headers:{Authorization:'Bearer storage-test-token'}})).status,201);
  assert.equal((await put(key,forgedCid)).status,409,'another key cannot take over the pointer');
  // A storage host that rolls back anyway is caught by every machine that saw the newer push.
  await writeFile(join(casDir,'heads',key),one); await gitFails(c,reader,/rolled back or rewritten/,'fetch','origin'); await gitFails(a,owner,/rolled back or rewritten/,'push','origin','main');
  await writeFile(join(casDir,'heads',key),four); await git(c,reader,'fetch','origin');

  // qpo anchor publishes one RougeChain proof covering every signed push so far.
  const anchored=await qpo(a,owner,'anchor'); assert.match(anchored,/RougeChain proof: col:.*:1/); assert.match(anchored,/Anchored signed pushes through #4/);
  const submitted=fixture.requests.length; assert.ok(submitted>0); assert.equal(JSON.stringify(fixture.requests).includes(identity.privateKey),false);
  await qpo(a,owner,'anchor'); assert.equal(fixture.requests.length,submitted,'anchoring the same push twice must not mint again');
  assert.match(await qpo(a,owner,'verify'),/Signed pushes anchored through #4/);
  await qpo(dir,reader,'clone','rouge://test/demo','verified'); assert.match(await qpo(join(dir,'verified'),reader,'verify'),/✓ RougeChain proof confirmed/);
  await commit(a,'more.txt','more\n','third commit'); await git(a,owner,'push'); await commit(a,'more.txt','even more\n','fourth commit'); await git(a,owner,'push');
  assert.equal(fixture.requests.length,submitted);
  const web=join(dir,'site'); assert.match(await qpo(a,owner,'anchor','--web',web),/Anchored signed pushes through #6/);
  assert.equal(fixture.tokens.size,2,'two anchors cover six signed pushes');

  // The exported static site verifies in the browser code and serves git clone without the publisher's storage.
  const catalogue=JSON.parse(await readFile(join(web,'catalogue.json'),'utf8')),data=JSON.parse(await readFile(join(web,catalogue.repositories[0].data),'utf8'));
  const published=await verifyPublished(data); assert.equal(published.manifest.version,2); validateManifest(published.manifest);
  assert.deepEqual(published.pushes.map(p=>p.sequence),[1,2,3,4,5,6]); assert.equal(data.history[1].envelope.manifest.push,published.pushes[5].cid);
  let altered=structuredClone(data); altered.pushes[2].envelope.manifest.refs[0].oid='0'.repeat(40); await assert.rejects(verifyPublished(altered),/signature invalid/);
  altered=structuredClone(data); altered.pushes.pop(); await assert.rejects(verifyPublished(altered),/Anchor does not match/);
  altered=structuredClone(data); altered.pushes.splice(1,1); await assert.rejects(verifyPublished(altered),/Broken push log/);
  const site=createServer(async(req,res)=>{ try { const bytes=await readFile(join(web,...new URL(req.url,'http://x').pathname.split('/').filter(x=>x && x!=='..'))); res.writeHead(200).end(req.method==='HEAD'?undefined:bytes); } catch { res.writeHead(404).end(); } });
  servers.push(site); const mirror={...base,QPO_STORAGE:await listen(site),QPO_HOME:join(dir,'mirror-reader'),QPO_OWNER_KEY:identity.publicKey};
  await git(dir,mirror,'clone','rouge://test/demo','from-site'); assert.equal(await readFile(join(dir,'from-site','more.txt'),'utf8'),'even more\n');
});
test('rouge:// handles SHA-256 repositories, a first push without qpo init, and unsupported content',async(t)=>{
  const {dir,base,owner,git,gitFails,commit,create}=await setup(t);
  const a=await create('modern','--object-format=sha256'); await commit(a,'a.txt','a\n','first');
  await git(a,owner,'remote','add','origin','rouge://test/modern'); await git(a,owner,'push','origin','main');
  const identity=JSON.parse(await readFile(join(owner.QPO_HOME,'identity.json'),'utf8')),reader={...base,QPO_HOME:join(dir,'reader'),QPO_OWNER_KEY:identity.publicKey};
  await git(dir,reader,'clone','rouge://test/modern','modern-clone'); assert.equal((await git(join(dir,'modern-clone'),reader,'rev-parse','--show-object-format')).stdout.trim(),'sha256');
  await writeFile(join(a,'big.bin'),'version https://git-lfs.github.com/spec/v1\noid sha256:0\n'); await git(a,owner,'add','.'); await git(a,owner,'commit','-m','lfs pointer');
  await gitFails(a,owner,/Git LFS unsupported/,'push','origin','main');
  await gitFails(a,owner,/Malformed rouge URI/,'push','rouge://Bad_Owner/x','main');
});

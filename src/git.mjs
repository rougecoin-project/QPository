import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hash, canonical, check } from './protocol.mjs';
export function git(cwd,args,options={}) {
  return execFileSync('git',['-c','core.hooksPath=', '-c','protocol.file.allow=always', ...args],{cwd,encoding:'utf8',maxBuffer:160*1024*1024,stdio:['pipe','pipe','pipe'],env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_NO_REPLACE_OBJECTS:'1',GIT_NO_LAZY_FETCH:'1'},...options});
}
export function repo(cwd) {
  check(git(cwd,['rev-parse','--is-bare-repository']).trim()==='false','A normal working repository is required');
  const root=git(cwd,['rev-parse','--show-toplevel']).trim();
  check(!git(root,['rev-parse','--is-shallow-repository']).trim().includes('true'),'Shallow repositories are unsupported');
  check(!optionalConfig(root,'extensions.partialClone'), 'Partial clones unsupported');
  return {root, state:resolve(root,git(root,['rev-parse','--git-path','qpository.json']).trim())};
}
// --get exits 1 when absent; use a dedicated optional configuration query.
export function optionalConfig(cwd,key) { try { return git(cwd,['config','--local','--get',key]).trim(); } catch(e) { if(e.status===1) return ''; throw e; } }
export function head(cwd) { return git(cwd,['rev-parse','--verify','HEAD^{commit}']).trim(); }
export function clean(cwd) {
  check(!git(cwd,['ls-files','-v']).split('\n').some(line=>/^[a-zS] /.test(line)), 'Hidden tracked changes (assume-unchanged/skip-worktree) unsupported');
  check(git(cwd,['status','--porcelain=v1','--untracked-files=no']).trim()==='', 'Tracked repository content has changed');
  check(!git(cwd,['ls-files','--stage']).split('\n').some(x=>x.startsWith('160000 ')), 'Submodules unsupported in V0.1');
}
// Reads raw objects through one cat-file process per 64 MiB of content instead of two processes per object.
function objects(cwd,ids) {
  const sizes=git(cwd,['cat-file','--batch-check'],{input:ids.join('\n')+'\n'}).trim().split(/\r?\n/).map((line,i)=>{
    const [oid,type,size]=line.split(' '); check(oid===ids[i] && ['commit','tree','blob','tag'].includes(type) && /^\d+$/.test(size),'Missing or invalid Git object'); return {oid,type,size:Number(size)};
  });
  const out=[];
  for(let start=0;start<sizes.length;) {
    let end=start,total=0; do { total+=sizes[end].size+200; end++; } while(end<sizes.length && total+sizes[end].size<=64*1024*1024);
    const raw=git(cwd,['cat-file','--batch'],{input:sizes.slice(start,end).map(x=>x.oid).join('\n')+'\n',encoding:null,maxBuffer:total+1024}); let offset=0;
    for(const o of sizes.slice(start,end)) {
      const line=raw.indexOf(10,offset); check(line>=0 && raw.subarray(offset,line).toString()===`${o.oid} ${o.type} ${o.size}`,'Unexpected Git object stream');
      out.push({...o,bytes:raw.subarray(line+1,line+1+o.size)}); offset=line+1+o.size+1;
    }
    check(offset===raw.length,'Unexpected Git object stream'); start=end;
  }
  return out;
}
// One tip reproduces the V0.1 root; several tips cover every pushed ref with the same inventory format.
export function rootHash(cwd,tips) {
  const list=[].concat(tips); git(cwd,['fsck','--strict','--no-reflogs',...list]);
  const ids=[...new Set(git(cwd,['rev-list','--objects','--no-object-names',...list]).trim().split(/\r?\n/))].sort();
  const inventory=objects(cwd,ids).map(({oid,type,size,bytes})=>{
    if(type==='tree') check(!bytes.includes(Buffer.from('160000 ')),'Submodules unsupported in V0.1');
    if(type==='blob') check(!bytes.subarray(0,100).toString().startsWith('version https://git-lfs.github.com/spec/v1'),'Git LFS unsupported in V0.1');
    return {oid,type,size,sha256:hash(bytes)};
  });
  return hash(canonical({objects:inventory}));
}
// Packages named refs without touching the user's own refs: a scratch repository borrows the objects and carries the names.
export async function bundleRefs(gitDir,refs,defaultBranch) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-refs-'));
  try {
    git(dir,['init','--bare',...(refs[0].oid.length===64?['--object-format=sha256']:[])]);
    await writeFile(join(dir,'objects','info','alternates'),resolve(gitDir,git(gitDir,['rev-parse','--git-path','objects']).trim())+'\n');
    for(const r of refs) git(dir,['update-ref',r.name,r.oid]);
    git(dir,['symbolic-ref','HEAD',defaultBranch || 'refs/heads/qpository-no-default-branch']);
    const path=join(dir,'refs.bundle'); git(dir,['bundle','create',path,'--all']); return await readFile(path);
  } finally { await rm(dir,{recursive:true,force:true}); }
}
// Verifies a fetched bundle in a scratch repository, so nothing unverified enters the user's object store
// and the check does not depend on the destination's own refs (git clone leaves HEAD as a placeholder until it finishes).
export async function checkRefsBundle(path,tips,root) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-check-'));
  try {
    git(dir,['init','--bare',...(tips[0].length===64?['--object-format=sha256']:[])]);
    git(dir,['bundle','verify',path]); git(dir,['-c','transfer.fsckObjects=true','bundle','unbundle',path]);
    check(rootHash(dir,tips)===root,'Fetched objects do not match the signed repository root');
  } finally { await rm(dir,{recursive:true,force:true}); }
}
export async function bundle(cwd,commit) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-bundle-'));
  try { const path=join(dir,'repo.bundle'); check(head(cwd)===commit,'HEAD changed before packaging'); git(cwd,['bundle','create',path,'HEAD']); return await readFile(path); } finally { await rm(dir,{recursive:true,force:true}); }
}
export async function checkBundle(path,manifest) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-check-'));
  try {
    git(dir,['init','--bare',...(manifest.head.length===64?['--object-format=sha256']:[])]);
    git(dir,['bundle','verify',path]); git(dir,['fetch','--no-tags',path,manifest.head]);
    check(rootHash(dir,manifest.head)===manifest.root,'Repository root mismatch');
  } finally { await rm(dir,{recursive:true,force:true}); }
}
export async function checkoutBundle(path,target,manifest) {
  check(!(await lstat(target).catch(e=>{if(e.code==='ENOENT') return null; throw e;})), 'Clone destination already exists');
  git(undefined,['init',...(manifest.head.length===64?['--object-format=sha256']:[]),target]);
  git(target,['config','core.autocrlf','false']);
  git(target,['fetch','--no-tags',path,manifest.head]);
  git(target,['checkout','--detach',manifest.head]);
  check(head(target)===manifest.head && rootHash(target,manifest.head)===manifest.root,'Clone HEAD/root mismatch'); clean(target);
}

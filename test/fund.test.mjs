import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { nodeFixture } from './fixture.mjs';
import { git } from '../src/git.mjs';
const cli=resolve('bin/qpo.mjs');
async function run(args,cwd,env) {
  const child=spawn(process.execPath,[cli,...args],{cwd,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});
  let stdout='',stderr=''; child.stdout.on('data',b=>stdout+=b); child.stderr.on('data',b=>stderr+=b); const [code]=await once(child,'close'); return {code,stdout,stderr};
}
async function listen(server) { server.listen(0,'127.0.0.1'); await once(server,'listening'); return `http://127.0.0.1:${server.address().port}`; }
async function demo(dir,name) {
  const repo=join(dir,name); await mkdir(repo);
  git(repo,['init']); git(repo,['config','user.name','QPo Test']); git(repo,['config','user.email','qpo@example.test']); git(repo,['config','core.autocrlf','false']);
  await writeFile(join(repo,'hello.txt'),'hello qpository\n'); git(repo,['add','.']); git(repo,['commit','-m','initial commit']); return repo;
}
async function setup(t,options) {
  const dir=await mkdtemp(join(tmpdir(),'qpo-fund-')),fixture=nodeFixture('qpo-test-chain',options),api=await listen(fixture.server);
  t.after(async()=>{ fixture.server.closeAllConnections(); await new Promise(r=>fixture.server.close(r)); await rm(dir,{recursive:true,force:true}); });
  return {dir,fixture,env:{QPO_HOME:join(dir,'owner'),QPO_API:`${api}/api`,QPO_CHAIN_ID:'qpo-test-chain',QPO_STORAGE:join(dir,'cas'),QPO_CONFIRM_TIMEOUT_MS:'2000'}};
}
test('unfunded push fails before submission; init --fund and fund request the faucet with a local signature',async(t)=>{
  const {dir,fixture,env}=await setup(t,{balance:0,faucet:100}),repo=await demo(dir,'qpository-demo');
  let r=await run(['init'],repo,env); assert.equal(r.code,0,r.stderr); assert.match(r.stdout,/qpo fund/);
  r=await run(['push'],repo,env); assert.notEqual(r.code,0); assert.match(r.stderr,/no XRGE.*qpo fund/); assert.equal(fixture.requests.length,0,'an unfunded push must not submit');
  r=await run(['fund'],repo,env); assert.equal(r.code,0,r.stderr); assert.match(r.stdout,/Testnet faucet funded identity [0-9a-f:]+: 100 XRGE on qpo-test-chain/i);
  const identity=JSON.parse(await readFile(join(env.QPO_HOME,'identity.json'),'utf8'));
  assert.equal(fixture.requests.length,1); assert.equal(fixture.requests[0].payload.type,'faucet'); assert.equal(fixture.requests[0].public_key,identity.publicKey);
  assert.equal(JSON.stringify(fixture.requests).includes(identity.privateKey),false);
  r=await run(['fund'],repo,env); assert.equal(r.code,0,r.stderr); assert.match(r.stdout,/already funded/i); assert.equal(fixture.requests.length,1,'a funded identity must not drain the faucet');
  r=await run(['push'],repo,env); assert.equal(r.code,0,r.stderr);
  const second=await demo(dir,'second'),other={...env,QPO_HOME:join(dir,'other')};
  r=await run(['init','--fund'],second,other); assert.equal(r.code,0,r.stderr); assert.match(r.stdout,/Initialized rouge:\/\/test\/second/); assert.match(r.stdout,/Testnet faucet funded identity/);
});
test('fund works before init, reports a short faucet, and init --fund preserves init when the faucet is unavailable',async(t)=>{
  const {dir,fixture,env}=await setup(t,{balance:0,faucet:10});
  let r=await run(['fund'],dir,env); assert.equal(r.code,0,r.stderr); assert.match(r.stdout,/: 10 XRGE/); assert.match(r.stdout,/needs about 55 XRGE/);
  r=await run(['fund'],dir,{...env,QPO_CHAIN_ID:'another-chain'}); assert.notEqual(r.code,0); assert.match(r.stderr,/chain ID mismatch/); assert.equal(fixture.requests.length,1);
  const closed=await setup(t,{balance:0,faucet:0}),repo=await demo(closed.dir,'qpository-demo');
  r=await run(['init','--fund'],repo,closed.env); assert.notEqual(r.code,0); assert.match(r.stdout,/Initialized/); assert.match(r.stderr,/funding failed: Faucet rejected: .*Faucet disabled/);
  r=await run(['status'],repo,closed.env); assert.equal(r.code,0,r.stderr);
});

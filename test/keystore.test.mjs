import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, delimiter } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Wallet } from '@rougechain/sdk';
import { nodeFixture } from './fixture.mjs';
import { seal, unseal } from '../src/keystore.mjs';
const cli=resolve('bin/qpo.mjs'),helper=resolve('bin/git-remote-qpo.mjs');
test('sealed identities keep the public key readable and open only with the right passphrase',()=>{
  const wallet=Wallet.generateRandom().toJSON(),file=seal(wallet,'correct horse battery');
  assert.equal(file.publicKey,wallet.publicKey); assert.equal(JSON.stringify(file).includes(wallet.privateKey),false);
  assert.deepEqual(unseal(file,'correct horse battery'),wallet);
  assert.notEqual(seal(wallet,'correct horse battery').encrypted.ciphertext,file.encrypted.ciphertext,'salt and nonce must be fresh');
  assert.throws(()=>unseal(file,'wrong passphrase'),/Wrong passphrase/);
  assert.throws(()=>seal(wallet,'short'),/at least 8/);
  const other=Wallet.generateRandom().toJSON();
  assert.throws(()=>unseal({...file,publicKey:other.publicKey},'correct horse battery'),/Wrong passphrase, or the protected identity file was modified/);
  assert.throws(()=>unseal({...file,encrypted:{...file.encrypted,ciphertext:file.encrypted.ciphertext.replace(/^../,x=>x==='00'?'01':'00')}},'correct horse battery'),/modified/);
  assert.throws(()=>unseal({...file,encrypted:{...file.encrypted,n:2**30}},'correct horse battery'),/Unsupported or damaged/);
});
test('qpo protect encrypts the key; reading needs no passphrase, signing does',async(t)=>{
  const dir=await mkdtemp(join(tmpdir(),'qpo-key-')),fixture=nodeFixture(); fixture.server.listen(0,'127.0.0.1'); await once(fixture.server,'listening');
  t.after(async()=>{ fixture.server.closeAllConnections(); await new Promise(r=>fixture.server.close(r)); await rm(dir,{recursive:true,force:true}); });
  const bin=join(dir,'bin'); await mkdir(bin); await writeFile(join(bin,'git-remote-rouge'),`#!/bin/sh\nexec "${process.execPath.replaceAll('\\','/')}" "${helper.replaceAll('\\','/')}" "$@"\n`); await chmod(join(bin,'git-remote-rouge'),0o755);
  const env={PATH:`${bin}${delimiter}${process.env.PATH}`,QPO_HOME:join(dir,'owner'),QPO_API:`http://127.0.0.1:${fixture.server.address().port}/api`,QPO_CHAIN_ID:'qpo-test-chain',QPO_STORAGE:join(dir,'cas'),QPO_CONFIRM_TIMEOUT_MS:'2000'};
  // A new session has no controlling terminal, so a missing passphrase must fail instead of waiting for input.
  const run=async(command,args,cwd,extra={})=>{ const base={...process.env}; delete base.QPO_PASSPHRASE; delete base.QPO_NEW_PASSPHRASE;
    const child=spawn(command,args,{cwd,detached:process.platform!=='win32',windowsHide:true,env:{...base,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',...env,...extra},stdio:['ignore','pipe','pipe']});
    let stdout='',stderr=''; child.stdout.on('data',b=>stdout+=b); child.stderr.on('data',b=>stderr+=b); const [code]=await once(child,'close'); return {code,stdout,stderr}; };
  const ok=async(...a)=>{ const r=await run(...a); assert.equal(r.code,0,r.stderr); return r; },fails=async(pattern,...a)=>{ const r=await run(...a); assert.notEqual(r.code,0,r.stdout); assert.match(r.stderr,pattern); };
  const qpo=(args,cwd,extra)=>ok(process.execPath,[cli,...args],cwd,extra),git=(args,cwd,extra)=>ok('git',args,cwd,extra);
  const repo=join(dir,'demo'); await git(['init','-b','main',repo],dir); for(const [k,v] of [['user.name','QPo Test'],['user.email','qpo@example.test'],['core.autocrlf','false']]) await git(['config',k,v],repo);
  await writeFile(join(repo,'hello.txt'),'hello\n'); await git(['add','.'],repo); await git(['commit','-m','one'],repo);
  await qpo(['init'],repo); const path=join(env.QPO_HOME,'identity.json'),plain=JSON.parse(await readFile(path,'utf8'));
  assert.match((await qpo(['status'],repo)).stdout,/"keyProtection": "none \(run qpo protect\)"/);
  await fails(/at least 8/,process.execPath,[cli,'protect'],repo,{QPO_PASSPHRASE:'short'});
  assert.match((await qpo(['protect'],repo,{QPO_PASSPHRASE:'first passphrase'})).stdout,/Private key encrypted/);
  const sealed=await readFile(path,'utf8'); assert.equal(sealed.includes(plain.privateKey),false); assert.equal(JSON.parse(sealed).publicKey,plain.publicKey);
  assert.match((await qpo(['status'],repo)).stdout,/"keyProtection": "passphrase"/);
  await git(['remote','add','origin','rouge://test/demo'],repo);
  await fails(/set QPO_PASSPHRASE/,'git',['push','origin','main'],repo);
  await fails(/Wrong passphrase/,'git',['push','origin','main'],repo,{QPO_PASSPHRASE:'not the passphrase'});
  assert.match((await git(['push','origin','main'],repo,{QPO_PASSPHRASE:'first passphrase'})).stderr,/signed push #1/);
  await fails(/set QPO_PASSPHRASE/,process.execPath,[cli,'anchor'],repo); assert.equal(fixture.requests.length,0,'nothing is submitted while the key is locked');
  await qpo(['anchor'],repo,{QPO_PASSPHRASE:'first passphrase'}); await qpo(['verify'],repo);
  await qpo(['anchor'],repo); // already anchored: no signature, so no passphrase
  assert.match((await qpo(['protect'],repo,{QPO_PASSPHRASE:'first passphrase',QPO_NEW_PASSPHRASE:'second passphrase'})).stdout,/Passphrase changed/);
  await fails(/Wrong passphrase/,process.execPath,[cli,'fund'],repo,{QPO_PASSPHRASE:'first passphrase'});
  await qpo(['fund'],repo,{QPO_PASSPHRASE:'second passphrase'});
  await qpo(['unprotect'],repo,{QPO_PASSPHRASE:'second passphrase'}); assert.deepEqual(JSON.parse(await readFile(path,'utf8')),plain);
  // A passphrase present when the identity is first created means it is never written unencrypted.
  const fresh={QPO_HOME:join(dir,'fresh'),QPO_PASSPHRASE:'born encrypted'}; await qpo(['fund'],dir,fresh);
  const born=JSON.parse(await readFile(join(fresh.QPO_HOME,'identity.json'),'utf8')); assert.ok(born.encrypted); assert.equal(born.privateKey,undefined);
});

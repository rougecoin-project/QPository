// Passphrase protection for the local signing identity. The public key stays readable so commands that
// only inspect or verify never ask for the passphrase; the private key is sealed with scrypt + AES-256-GCM.
import { scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { openSync } from 'node:fs';
import { ReadStream, WriteStream } from 'node:tty';
import { check, keyHex } from './protocol.mjs';
const COST={n:131072,r:8,p:1},MIN=8;
const derive=(passphrase,salt,{n,r,p})=>scryptSync(Buffer.from(passphrase.normalize('NFKC'),'utf8'),salt,32,{N:n,r,p,maxmem:256*n*r});
const bound=publicKey=>Buffer.from(`QPOSITORY_IDENTITY_V1\0${keyHex(publicKey)}`);
export function seal(wallet,passphrase) {
  check(typeof passphrase==='string' && passphrase.length>=MIN,`Passphrase must be at least ${MIN} characters`);
  const salt=randomBytes(16),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',derive(passphrase,salt,COST),nonce); cipher.setAAD(bound(wallet.publicKey));
  const ciphertext=Buffer.concat([cipher.update(Buffer.from(keyHex(wallet.privateKey,4032),'hex')),cipher.final()]);
  return {version:1,publicKey:wallet.publicKey,encrypted:{kdf:'scrypt',...COST,salt:salt.toString('hex'),cipher:'aes-256-gcm',nonce:nonce.toString('hex'),ciphertext:ciphertext.toString('hex'),tag:cipher.getAuthTag().toString('hex')}};
}
export function unseal(file,passphrase) {
  const e=file.encrypted,hex=(v,size)=>typeof v==='string' && new RegExp(`^[a-f0-9]{${size*2}}$`).test(v);
  check(file.version===1 && e && e.kdf==='scrypt' && e.cipher==='aes-256-gcm' && Number.isSafeInteger(e.n) && e.n>=16384 && e.n<=1048576 && (e.n&(e.n-1))===0 && e.r===8 && e.p===1 && hex(e.salt,16) && hex(e.nonce,12) && hex(e.tag,16) && hex(e.ciphertext,4032),'Unsupported or damaged protected identity');
  check(typeof passphrase==='string' && passphrase.length>0,'A passphrase is required to unlock this identity');
  const decipher=createDecipheriv('aes-256-gcm',derive(passphrase,Buffer.from(e.salt,'hex'),e),Buffer.from(e.nonce,'hex')); decipher.setAAD(bound(file.publicKey)); decipher.setAuthTag(Buffer.from(e.tag,'hex'));
  try { return {publicKey:file.publicKey,privateKey:Buffer.concat([decipher.update(Buffer.from(e.ciphertext,'hex')),decipher.final()]).toString('hex')}; }
  catch { throw new Error('Wrong passphrase, or the protected identity file was modified'); }
}
// Git owns the helper's stdin, so the prompt talks to the controlling terminal directly when stdin is not one.
function terminal() {
  if(process.stdin.isTTY) return {input:process.stdin,output:process.stderr,close() {}};
  check(process.platform!=='win32','No terminal to ask for the passphrase; set QPO_PASSPHRASE for this command');
  let fd; try { fd=openSync('/dev/tty','r+'); } catch { throw new Error('No terminal to ask for the passphrase; set QPO_PASSPHRASE for this command'); }
  const input=new ReadStream(fd),output=new WriteStream(fd); return {input,output,close() { input.destroy(); output.destroy(); }};
}
function hidden(t,prompt) {
  return new Promise((resolve,reject)=>{
    let value=''; t.output.write(prompt); t.input.setRawMode(true); t.input.resume();
    const finish=error=>{ t.input.off('data',read); t.input.setRawMode(false); t.input.pause(); t.output.write('\n'); error ? reject(error) : resolve(value); };
    const read=chunk=>{ for(const ch of chunk.toString('utf8')) { if(ch==='\r' || ch==='\n') return finish(); if(ch==='\u0003' || ch==='\u0004') return finish(new Error('Cancelled')); if(ch==='\u007f' || ch==='\b') value=value.slice(0,-1); else if(ch>=' ') value+=ch; } };
    t.input.on('data',read);
  });
}
// The named environment variable answers without a prompt (automation, CI). A new passphrase is typed twice.
export async function ask(prompt,{variable='QPO_PASSPHRASE',confirm=false}={}) {
  if(process.env[variable]!==undefined) return process.env[variable];
  const t=terminal();
  try { const value=await hidden(t,prompt); if(confirm) check(await hidden(t,'Repeat passphrase: ')===value,'Passphrases do not match'); return value; } finally { t.close(); }
}

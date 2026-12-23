import {readFile} from 'node:fs/promises';
import {settings,identity} from './qpo.mjs';
import {ml_dsa65} from '@noble/post-quantum/ml-dsa.js';
// Sites whose sign-in challenges this CLI will sign. The signed message names the origin, so a proof for one is useless at another.
const ORIGINS=['https://qpository.io','https://www.qpository.io','https://qpository.netlify.app'];
export async function loginSign(path){
 const c=JSON.parse(await readFile(path,'utf8'));const now=Date.now();
 if(c.version!==1||!ORIGINS.includes(c.origin)||!/^[a-f0-9]{64}$/.test(c.id)||!Number.isSafeInteger(c.expires)||c.expires<now||c.expires>now+300000)throw Error('Untrusted or expired login challenge');
 const message=`ROUGECHAIN_QPOSITORY_LOGIN_V1\nOrigin: ${c.origin}\nNonce: ${c.id}\nExpires: ${c.expires}\nPurpose: Sign in to QPository. No transaction or repository authorization.`;
 if(c.message!==message)throw Error('Malformed login challenge');
 if(!process.env.QPO_KEY_FILE)await readFile(`${settings().home}/identity.json`);const wallet=await identity(settings());
 const signature=ml_dsa65.sign(Buffer.from(message),Buffer.from(wallet.privateKey,'hex'));
 if(!ml_dsa65.verify(signature,Buffer.from(message),Buffer.from(wallet.publicKey,'hex')))throw Error('Invalid local identity');
 return {id:c.id,publicKey:wallet.publicKey,signature:Buffer.from(signature).toString('hex')};
}

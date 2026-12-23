#!/usr/bin/env node
import { loginSign } from '../src/login.mjs';
import { init, push, anchor, clone, verify, status, fund, protect, unprotect } from '../src/qpo.mjs';
import { webExport } from '../src/web-export.mjs';
const [command,...args]=process.argv.slice(2);
function funded(f) {
  console.log(`${f.requested ? 'Testnet faucet funded identity' : 'Identity already funded'} ${f.fingerprint}: ${f.balance} XRGE on ${f.chainId}`);
  if(f.balance<f.needed) console.log(`A first push needs about ${f.needed} XRGE; run qpo fund again later or transfer the difference.`);
}
try {
  if(command==='login-sign' && args.length===1) console.log(JSON.stringify(await loginSign(args[0])));
  else if(command==='init' && (!args.length || (args.length===1 && args[0]==='--fund'))) {
    const c=await init(); console.log(`Initialized rouge://${c.owner}/${c.repository}\nLocal ML-DSA-65 identity stored outside Git`);
    if(args.length) {
      try { funded(await fund()); }
      catch(e) { console.error(`QPository: Repository initialized, but funding failed: ${e.message}\nRetry qpo fund; do not run qpo init again.`); process.exitCode=1; }
    } else console.log('Next: qpo fund requests testnet XRGE for this identity, then qpo push publishes.');
  }
  else if(command==='fund' && !args.length) funded(await fund());
  else if(command==='protect' && !args.length) { const r=await protect(); console.log(`${r.changed ? 'Passphrase changed for' : 'Private key encrypted for'} identity ${r.fingerprint}\nThere is no recovery if the passphrase is lost. Earlier unencrypted copies or backups of the key file are not affected.`); }
  else if(command==='unprotect' && !args.length) { const r=await unprotect(); console.log(`Passphrase removed; the private key for identity ${r.fingerprint} is stored unencrypted again`); }
  else if((command==='push' || command==='anchor') && (!args.length || (args.length===2 && args[0]==='--web' && args[1]))) {
    const c=command==='push' ? await push() : await anchor(); console.log(`RougeChain proof: ${c.proof}\nEnvelope: ${c.envelopeCid}`);
    if(c.covered) console.log(`Anchored signed pushes through #${c.covered}`);
    const destination=args[1] || process.env.QPO_WEB_DIST;
    if(destination) {
      try { const result=await webExport(destination); console.log(`Website snapshot ready: ${result.uri} in ${result.destination}\nDeploy the website to publish this snapshot online.`); }
      catch(e) { console.error(`QPository: Chain push succeeded, but website export failed: ${e.message}\nRetry qpo web-export with your website directory; the confirmed proof is preserved.`); process.exitCode=1; }
    }
  }
  else if(command==='clone' && args.length>=1 && args.length<=2) { console.log(`Cloned ${await clone(args[0],process.cwd(),args[1])}`); }
  else if(command==='verify' && !args.length) { const report=await verify(); console.log(`✓ Repository content verified\n✓ ML-DSA-65 signature valid\n✓ RougeChain proof confirmed\nProof: ${report.proof}\nChain confirmation: configured node canonical state (trusted-node mode)${report.pushes ? `\nSigned pushes anchored through #${report.pushes}` : ''}`); }
  else if(command==='web-export' && args.length===1) { const result=await webExport(args[0]); console.log('Published snapshot exported: '+result.uri+' to '+result.destination); }
  else if(command==='status' && !args.length) console.log(JSON.stringify(await status(),null,2));
  else { console.log('Usage: qpo init [--fund] | fund | protect | unprotect | push [--web <website-dist>] | anchor [--web <website-dist>] | clone rouge://owner/repository [directory] | verify | status | web-export <website-dist>'); process.exitCode=command ? 1 : 0; }
} catch(e) { console.error(`QPository: ${e.message}`); process.exitCode=1; }

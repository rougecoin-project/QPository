// Model Context Protocol server (stdio transport, newline-delimited JSON-RPC 2.0) exposing read-only QPository
// tools to AI agents. Nothing here signs, spends or unlocks the private key.
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { verify, status, log, balance } from './qpo.mjs';
const VERSIONS=['2025-06-18','2025-03-26','2024-11-05'];
const path={type:'string',description:'Absolute path of a Git repository that was cloned from or pushed to a rouge:// address. Defaults to the server\'s working directory.'};
export const tools=[
  {name:'qpository_verify',title:'Verify repository provenance',description:'Check that the repository at `path` matches what its owner published: recomputes the content root, checks the owner\'s ML-DSA-65 signature and compares with the latest RougeChain record. Fails if the checked-out commit is not the proven one or tracked files are modified. A pass says who published the code, not that it is safe to run.',
    inputSchema:{type:'object',properties:{path},additionalProperties:false},
    run:async a=>{ const r=await verify(dir(a)); return {verified:true,checks:['Repository content verified','ML-DSA-65 signature valid','RougeChain proof confirmed'],provenHead:r.head,contentRoot:r.root,rougeChainRecord:r.proof,ownerFingerprint:r.fingerprint,signedPushesAnchoredThrough:r.pushes,trust:'Chain state is read from the configured RougeChain node (trusted-node mode).'}; }},
  {name:'qpository_status',title:'Repository status',description:'Show the QPository settings of the repository at `path`: its rouge:// address, owner public key and fingerprint, current HEAD, last anchored record, storage and network, and whether the local signing key is passphrase protected. Reads local files only.',
    inputSchema:{type:'object',properties:{path},additionalProperties:false},run:a=>status(dir(a))},
  {name:'qpository_log',title:'Signed push log',description:'List the signed pushes of the repository at `path`, newest first, with the branches and tags each one recorded and which RougeChain record (if any) covers it, plus the list of RougeChain records. Every signature and hash link is checked while reading.',
    inputSchema:{type:'object',properties:{path,limit:{type:'integer',minimum:1,maximum:1000,description:'Most pushes to return (default 50).'}},additionalProperties:false},run:a=>log(dir(a),a.limit ?? 50)},
  {name:'qpository_balance',title:'Identity balance',description:'Show the XRGE balance of the local QPository identity on the configured RougeChain network, with what an anchor costs. Uses only the public key.',
    inputSchema:{type:'object',properties:{},additionalProperties:false},run:()=>balance()}];
function dir(a) { if(a.path!==undefined && typeof a.path!=='string') throw new Error('path must be a string'); return resolve(a.path || process.cwd()); }
const fail=(code,message)=>({error:{code,message}});
export async function handle(message) {
  if(!message || typeof message!=='object' || Array.isArray(message) || message.jsonrpc!=='2.0' || typeof message.method!=='string') return fail(-32600,'Invalid request');
  const {method,params={}}=message;
  if(method==='initialize') return {result:{protocolVersion:VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[0],capabilities:{tools:{}},serverInfo:{name:'qpository',title:'QPository',version:'0.1.0'},instructions:'Read-only tools for QPository, a signed Git provenance layer anchored on RougeChain. Use qpository_verify before trusting a cloned rouge:// repository. These tools cannot push, anchor, spend funds or read the private key; publishing is done with git push and the qpo CLI.'}};
  if(method==='ping') return {result:{}};
  if(method==='tools/list') return {result:{tools:tools.map(({run,...t})=>({...t,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:t.name!=='qpository_status'}}))}};
  if(method==='tools/call') {
    const tool=tools.find(t=>t.name===params.name); if(!tool) return fail(-32602,`Unknown tool: ${params.name}`);
    const args=params.arguments ?? {}; if(typeof args!=='object' || Array.isArray(args)) return fail(-32602,'Tool arguments must be an object');
    const unknown=Object.keys(args).find(k=>!(k in tool.inputSchema.properties)); if(unknown) return fail(-32602,`Unknown argument: ${unknown}`);
    try { const value=await tool.run(args); return {result:{content:[{type:'text',text:JSON.stringify(value,null,2)}],structuredContent:value,isError:false}}; }
    catch(e) { return {result:{content:[{type:'text',text:`QPository: ${e.message}`}],isError:true}}; }
  }
  return fail(-32601,`Method not found: ${method}`);
}
export function serve(input=process.stdin,output=process.stdout) {
  const send=value=>output.write(JSON.stringify(value)+'\n'); let queue=Promise.resolve();
  const lines=createInterface({input,crlfDelay:Infinity});
  lines.on('line',line=>{ if(!line.trim()) return;
    // Calls run one at a time: the library reads settings from the process environment and the repository on disk.
    queue=queue.then(async()=>{ let message; try { message=JSON.parse(line); } catch { return send({jsonrpc:'2.0',id:null,...fail(-32700,'Parse error')}); }
      const notification=message && typeof message==='object' && !('id' in message);
      if(notification) return; // notifications (initialized, cancelled) need no reply
      send({jsonrpc:'2.0',id:message?.id ?? null,...await handle(message)}); }).catch(e=>process.stderr.write(`QPository MCP: ${e.message}\n`)); });
  return new Promise(done=>lines.on('close',()=>queue.then(done)));
}

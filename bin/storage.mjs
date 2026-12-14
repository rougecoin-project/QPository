#!/usr/bin/env node
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { FileStorage, MAX_OBJECT } from '../src/storage.mjs';
import { cid } from '../src/protocol.mjs';
export function storageServer(directory,token) {
  const storage=new FileStorage(directory);
  return createServer(async(req,res)=>{
    try {
      const head=/^\/heads\/([a-f0-9]{64})$/.exec(req.url);
      if(head) {
        if(req.method==='GET') { const current=await storage.headAt(head[1]); if(!current) { res.writeHead(404).end(); return; } res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store'}).end(current); return; }
        if(req.method!=='PUT') { res.writeHead(405).end(); return; }
        if(token && req.headers.authorization!==`Bearer ${token}`) { res.writeHead(401).end(); return; }
        let body=''; for await(const chunk of req) { body+=chunk; if(body.length>100) { res.writeHead(413).end(); req.destroy(); return; } }
        // The record names its own repository and signer, so a pointer can only be advanced by that repository's key, one push at a time.
        try { if(await storage.advance(body.trim())!==head[1]) throw new Error('Signed push belongs to another repository'); } catch(e) { res.writeHead(409).end(e.message); return; }
        res.writeHead(204).end(); return;
      }
      const match=/^\/objects\/([a-f0-9]{64})$/.exec(req.url); if(!match) { res.writeHead(404).end(); return; }
      const id=`sha256:${match[1]}`;
      if(req.method==='GET' || req.method==='HEAD') { const bytes=await storage.get(id); res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'public, max-age=31536000, immutable'}); res.end(req.method==='HEAD'?undefined:bytes); return; }
      if(req.method==='PUT') {
        if(token && req.headers.authorization!==`Bearer ${token}`) { res.writeHead(401).end(); return; }
        const chunks=[]; let size=0;
        for await(const chunk of req) { size+=chunk.length; if(size>MAX_OBJECT) { res.writeHead(413).end(); req.destroy(); return; } chunks.push(chunk); }
        const bytes=Buffer.concat(chunks); if(cid(bytes)!==id) { res.writeHead(400).end('CID mismatch'); return; }
        await storage.put(bytes); res.writeHead(201).end(); return;
      }
      res.writeHead(405).end();
    } catch(e) { res.writeHead(e.code==='ENOENT'?404:500).end('Object unavailable'); }
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const server=storageServer(process.env.QPO_STORAGE_DIR || '.qpo-storage',process.env.QPO_STORAGE_TOKEN);
  server.listen(Number(process.env.QPO_STORAGE_PORT || 8787),process.env.QPO_STORAGE_HOST || '127.0.0.1',()=>console.log(`QPository public CAS listening on ${JSON.stringify(server.address())}`));
}

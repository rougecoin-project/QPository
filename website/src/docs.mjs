import { escapeHtml as esc } from './browse.mjs';
export function cloneSetup(manifest,key,origin,shell='bash'){
 const values={QPO_STORAGE:origin,QPO_API:'https://testnet.rougechain.io/api',QPO_CHAIN_ID:manifest.chain_id,QPO_OWNER_KEY:key};
 return Object.entries(values).map(([name,value])=>shell==='powershell'?`$env:${name} = '${value.replaceAll("'","''")}'`:`export ${name}='${value.replaceAll("'","'\\''")}'`).join('\n')+`\nqpo clone rouge://${manifest.owner}/${manifest.repository}\ncd ${manifest.repository}\nqpo verify`;
}
// A terminal-style block with a copy button. Lines starting with "#" are comments and are not copied.
export function terminal(id,text,title='terminal'){
 const lines=text.split('\n'),copyable=lines.filter(l=>!l.startsWith('#')&&!l.startsWith('✓')&&!l.startsWith('  ')).join('\n');
 return `<figure class="term"><figcaption><span class="term-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="term-title">${esc(title)}</span><button data-copy="${esc(copyable)}" aria-label="Copy ${esc(title)} commands">Copy</button></figcaption><pre id="${id}"><code>${lines.map(l=>l.startsWith('#')?`<span class="c">${esc(l)}</span>`:l.startsWith('✓')||l.startsWith('  ')?`<span class="o">${esc(l)}</span>`:l?`<span class="p">$</span> ${esc(l)}`:'').join('\n')}</code></pre></figure>`;
}
const table=(head,rows)=>`<div class="api-table"><table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const note=(kind,text)=>`<p class="callout ${kind}">${text}</p>`;
// Old page addresses keep working: each maps to the section that replaced it.
export const legacy={start:'quick-start',about:'how-it-works',guides:'quick-start','guides/browse':'verify','guides/publish':'quick-start','guides/storage':'storage'};
export const sections=[
['Start here',[
['overview','What QPository is',()=>`<p class="lead">QPository adds a signed, checkable history to a normal Git repository. You keep using Git. Anyone can later check what you published, that it was really you, and when.</p>
<div class="grid3"><div class="tile"><span class="step">1</span><h3>Push</h3><p>Every <code>git push</code> is signed on your machine with a post-quantum key (ML-DSA-65). Pushing is free.</p></div><div class="tile"><span class="step">2</span><h3>Anchor</h3><p><code>qpo anchor</code> writes one small record on RougeChain that covers every push so far.</p></div><div class="tile"><span class="step">3</span><h3>Verify</h3><p>Readers check the files, your signature and the chain record, in a browser or with the CLI.</p></div></div>
<p>It is not a GitHub replacement. There are no issues, pull requests or private repositories in this release, and it runs on the RougeChain <strong>testnet</strong>.</p>`],
['install','Install',()=>`<p>You need <a href="https://nodejs.org/" target="_blank" rel="noopener noreferrer">Node.js 22 or newer</a> and Git. No GitHub account is required.</p>
${terminal('t-install','git clone https://github.com/rougecoin-project/QPository.git\ncd QPository\nnpm ci\nnpm link\nqpo','install')}
<p>The last command prints the usage line when the install worked. <code>npm link</code> also installs the Git helper that makes <code>rouge://</code> addresses work.</p>
${note('info','If <code>npm link</code> needs permissions you do not have, run <code>node /absolute/path/QPository/bin/qpo.mjs</code> wherever these docs say <code>qpo</code>. The <code>rouge://</code> remote needs the link.')}`],
['quick-start','Quick start',()=>`<p>Inside any Git repository that has at least one commit:</p>
${terminal('t-quick','git remote add origin rouge://test/my-repository\ngit push -u origin main\n  QPository: signed push #1 stored. Not yet on RougeChain; run qpo anchor to publish the proof.\nqpo fund\nqpo anchor\nqpo verify\n✓ Repository content verified\n✓ ML-DSA-65 signature valid\n✓ RougeChain proof confirmed','quick start')}
<ol><li><strong>Push.</strong> The first push creates your signing identity in <code>~/.qpository</code> and stores a signed copy of the repository. Nothing is sent to the chain.</li><li><strong>Fund.</strong> <code>qpo fund</code> asks the testnet faucet for XRGE. Skip it if the identity already holds enough.</li><li><strong>Anchor.</strong> <code>qpo anchor</code> writes the proof. Run it whenever you want the current state to be provable.</li><li><strong>Verify.</strong> Three check marks mean the files, the signature and the chain record all agree.</li></ol>
<p><code>test</code> is the owner label and <code>my-repository</code> the name; choose your own. Labels are not accounts: your public key is what identifies you.</p>
${note('warn','Publishing includes every commit reachable from what you push. Remove secrets from the history first. This release is for public repositories only.')}`]]],
['Everyday use',[
['costs','Costs and funding',()=>`${table(['Action','Cost'],[['<code>git push</code>, <code>git clone</code>, <code>git pull</code>','Free'],['Verifying','Free'],['First anchor of a repository','About 55 testnet XRGE (50 to create its record collection, 5 for the record)'],['Each later anchor','5 testnet XRGE, however many pushes it covers']])}
<p><code>qpo fund</code> requests testnet XRGE with a request signed on your machine. Whether it succeeds depends on the faucet. You can also send testnet XRGE to your public key, or point <code>QPO_KEY_FILE</code> at an existing funded wallet file.</p>`],
['clone','Clone on another machine',()=>`<p>A reader needs three things: the CLI, the storage address, and the owner’s <strong>public</strong> key.</p>
<ol><li><a href="#docs/install">Install the CLI</a> on the new machine.</li><li>Open the repository on this site, choose <strong>Code</strong>, and copy the Bash or PowerShell setup. It sets the storage address, the network and the owner key, then clones and verifies.</li><li>Compare the owner key with one you got from the owner directly. The site showing a key does not prove whose it is.</li></ol>
${terminal('t-clone','export QPO_STORAGE=https://qpository.netlify.app\nexport QPO_OWNER_KEY=<owner public key>\ngit clone rouge://test/qpository\n# or, to also confirm the RougeChain record:\nqpo clone rouge://test/qpository','clone')}
<p>The first successful clone remembers the key for that repository. Later a different key for the same repository is refused.</p>
${note('warn','Never copy <code>identity.json</code> to a machine that only needs to read. Readers use the public key. Only a machine that publishes needs the private key.')}`],
['verify','Verify a repository',()=>`<p><strong>In the browser:</strong> open a repository, go to <strong>Provenance</strong> and press <strong>Verify provenance</strong>. No install, wallet or payment is needed.</p><p><strong>In a clone:</strong> run <code>qpo verify</code>.</p>
${table(['Check','What it tells you'],[['Repository content verified','The files match the state the owner signed.'],['ML-DSA-65 signature valid','That state was signed by the owner key shown.'],['RougeChain proof confirmed','The chain’s latest record for this repository matches it.']])}
<p>A pass does not mean the code is safe to run. It means the code is what that key published.</p><p>If a check fails, do not treat the copy as verified. The site’s snapshot may be older than the latest anchor, or the node or storage may be unreachable. Try again later or ask the publisher.</p>`],
['protect','Protect your signing key',()=>`<p>A new identity is stored unencrypted in <code>~/.qpository/identity.json</code>. Encrypt it with a passphrase:</p>
${terminal('t-protect','qpo protect\nqpo status','protect')}
<p>After that, commands that sign ask for the passphrase: <code>git push</code> to a <code>rouge://</code> remote, <code>qpo push</code>, <code>qpo anchor</code>, <code>qpo fund</code> and <code>qpo login-sign</code>. Reading and verifying never ask. <code>qpo unprotect</code> reverses it.</p>
${note('warn','There is no recovery. A lost passphrase means a lost identity, and nobody can publish to its repositories again.')}
<ul><li><strong>Automation:</strong> set <code>QPO_PASSPHRASE</code> for the command to skip the prompt.</li><li><strong>Windows:</strong> <code>git push</code> cannot prompt there yet, so set <code>QPO_PASSPHRASE</code> for that command.</li><li><strong>Backups:</strong> earlier unencrypted copies of the file are not changed. Delete or re-protect them yourself.</li></ul>`]]],
['Publishing',[
['site','Show a repository on this site',()=>`<p>The site lists repositories from a snapshot that is exported and then deployed. Anchoring alone does not add yours here.</p>
${terminal('t-site','qpo anchor --web /absolute/path/QPository/website/dist\nnpm ci --prefix website\nnpm run build --prefix website','export')}
<p>Then deploy <code>website/dist</code> with your host; the included <code>netlify.toml</code> does this for a Git-connected Netlify site. The export contains only public data: signed records, Git objects and a bundle. It never includes your identity file or Git configuration.</p><p>The public site is maintained by its publisher. To appear on it, arrange that with them or deploy your own copy. If the export fails after the anchor succeeded, run <code>qpo web-export &lt;dist&gt;</code>; the proof is already safe.</p>`],
['storage','Run storage',()=>`<p>By default, pushes are stored in a folder on your own machine, which other machines cannot reach. To let others clone, use storage they can reach. A deployed copy of this site is read-only storage. For a shared writable store, run the included server:</p>
${terminal('t-storage',"export QPO_STORAGE_DIR=/srv/qpository-storage\nexport QPO_STORAGE_TOKEN=<a long random write token>\nqpo-storage",'storage server')}
<ol><li>It listens on <code>127.0.0.1:8787</code>. Put an HTTPS reverse proxy in front of it.</li><li>Publishers set <code>QPO_STORAGE</code> to that address and <code>QPO_STORAGE_TOKEN</code> to the token. Readers only need the address.</li><li>Keep the disk backed up. Objects are capped at 128 MiB and there is no total quota.</li></ol>
<p>Storage never needs anyone’s private key, and it cannot forge content: readers check every hash and signature. It can go offline or withhold data, so choose a host you can rely on.</p>`],
['agents','Use with AI agents',()=>`<p><code>qpo-mcp</code> is a <a href="https://modelcontextprotocol.io/" target="_blank" rel="noopener noreferrer">Model Context Protocol</a> server. It lets an AI agent check a repository before relying on it. It is installed with the CLI.</p>
${terminal('t-mcp','claude mcp add qpository -- qpo-mcp','add to Claude Code')}
<p>Other MCP clients take the command <code>qpo-mcp</code> in their server configuration.</p>
${table(['Tool','What the agent gets'],[['<code>qpository_verify</code>','The three provenance checks for a repository, or why they failed.'],['<code>qpository_status</code>','Address, owner key, last record, storage, network and key protection.'],['<code>qpository_log</code>','Signed pushes, newest first, and which RougeChain record covers each.'],['<code>qpository_balance</code>','The local identity’s XRGE balance and what an anchor costs.']])}
${note('info','The server is read-only. No tool signs, spends, anchors or unlocks your private key. Publishing stays with <code>git push</code> and <code>qpo anchor</code>.')}
<p><strong>Instructions for agents:</strong> <a href="skills.md" target="_blank" rel="noopener">skills.md</a> is a single page an agent can read to learn the commands, the tools and the safety rules: never touch the private key, and ask before publishing or spending. Point your agent at it, or save it as a skill.</p>`],
['signin','Sign in',()=>`<p>Signing in is optional and only identifies your key to this site; it does not publish anything. <a href="#login">Open sign-in</a>, download the challenge, then:</p>
${terminal('t-login','qpo login-sign /path/to/qpository-login.json','sign in')}
<p>Paste the output back into the page. It is a public proof; never paste a wallet file or private key.</p>`]]],
['Reference',[
['commands','Commands',()=>table(['Command','What it does'],[
['<code>git push</code> / <code>clone</code> / <code>pull</code> with <code>rouge://owner/repo</code>','Signed push of branches and tags; signature-checked clone and pull.'],
['<code>qpo anchor [--web &lt;dist&gt;]</code>','Write one RougeChain proof covering every push so far.'],
['<code>qpo fund</code>','Request testnet XRGE for the local identity.'],
['<code>qpo verify</code>','Check content, signature and chain record of this clone.'],
['<code>qpo clone rouge://owner/repo</code>','Clone and confirm the RougeChain proof.'],
['<code>qpo status</code>','Show the repository’s settings and whether the key is protected.'],
['<code>qpo protect</code> / <code>qpo unprotect</code>','Encrypt the private key with a passphrase, or undo that.'],
['<code>qpo init [--fund]</code>','Set a repository up without pushing. The first <code>git push</code> does this for you.'],
['<code>qpo push [--web &lt;dist&gt;]</code>','One step: anchor the checked-out commit.'],
['<code>qpo web-export &lt;dist&gt;</code>','Export the proven state for the website.'],
['<code>qpo login-sign &lt;file&gt;</code>','Sign a website sign-in challenge.'],
['<code>qpo-storage</code>','Run a storage server.'],
['<code>qpo-mcp</code>','Run the read-only MCP server for AI agents.']])],
['settings','Settings',()=>`<p>Set these as environment variables: <code>export NAME=value</code> in a shell, <code>$env:NAME = 'value'</code> in PowerShell.</p>${table(['Variable','Purpose'],[
['<code>QPO_STORAGE</code>','Storage folder or HTTPS address. Default: a folder inside <code>~/.qpository</code>.'],
['<code>QPO_STORAGE_TOKEN</code>','Write token for HTTPS storage.'],
['<code>QPO_OWNER_KEY</code>','The owner public key you expect when cloning.'],
['<code>QPO_OWNER</code> / <code>QPO_REPO</code>','Owner label and repository name for <code>qpo init</code>.'],
['<code>QPO_PASSPHRASE</code>','Unlocks a protected key without a prompt. <code>QPO_NEW_PASSPHRASE</code> supplies the new one when changing it.'],
['<code>QPO_HOME</code>','Where the identity and trusted keys live. Default <code>~/.qpository</code>.'],
['<code>QPO_KEY_FILE</code>','Use an existing wallet file as the identity.'],
['<code>QPO_API</code> / <code>QPO_CHAIN_ID</code>','RougeChain node address and the network you expect. Defaults: the public testnet, <code>rougechain-devnet-1</code>.'],
['<code>QPO_WEB_DIST</code>','Export to this website folder after every <code>qpo push</code>.'],
['<code>QPO_STORAGE_DIR</code> / <code>QPO_STORAGE_HOST</code> / <code>QPO_STORAGE_PORT</code>','Storage server: data folder, listen address and port.']])}`],
['how-it-works','How it works',()=>`<ol><li><strong>Signed push.</strong> A push records every branch and tag, a SHA-256 root over all reachable Git objects and a link to the previous push. The record is signed with ML-DSA-65 and stored next to a normal Git bundle.</li><li><strong>Content-addressed storage.</strong> Every stored object is named by its SHA-256 hash, so a reader can tell whether it was altered.</li><li><strong>Anchor.</strong> <code>qpo anchor</code> signs a manifest for the default branch that names the latest push record, and mints a record in the repository’s collection on RougeChain holding the manifest hash. Each anchor links to the one before.</li><li><strong>Verification.</strong> A reader recomputes the content root, checks both signatures against the owner key, and compares the manifest hash with the chain’s latest record.</li></ol>
<p>QPository uses the official <code>@rougechain/sdk</code> and existing collection and mint transactions. It adds no consensus rule. Code and bundles stay off-chain; only hashes and identifiers go on it. Private keys never leave the publisher’s machine.</p>
<p><a href="https://github.com/rougecoin-project/QPository/blob/main/docs/QPOSITORY_ARCHITECTURE.md" target="_blank" rel="noopener noreferrer">Full protocol description on GitHub</a></p>`],
['trust','Trust and limits',()=>`<ul><li><strong>The chain check trusts one node.</strong> Verification asks the configured RougeChain node what the latest record is. It does not check consensus itself.</li><li><strong>Keys are not names.</strong> Owner labels such as <code>test</code> can be used by anyone. Get the owner’s public key from the owner.</li><li><strong>Unanchored pushes have no independent date.</strong> They carry the owner’s signature only. Anchor what needs to be provable.</li><li><strong>One signer per repository.</strong> There are no teams or shared write access yet.</li><li><strong>Public only, full uploads.</strong> No private repositories; each push uploads the whole history, up to 128 MiB.</li><li><strong>Testnet.</strong> Records live on a test network that may be reset.</li></ul>`],
['troubleshooting','Troubleshooting',()=>table(['Message or symptom','What to do'],[
['<code>git: \'remote-rouge\' is not a git command</code>','The helper is not installed. Run <code>npm link</code> in the QPository folder.'],
['Identity has no XRGE','Run <code>qpo fund</code>, or send testnet XRGE to your public key.'],
['Unknown signer','Set <code>QPO_OWNER_KEY</code> to the owner’s full public key. Do not substitute a key you cannot vouch for.'],
['Storage 404 or object not found','Check <code>QPO_STORAGE</code>. If you clone from a website, its snapshot may not include the latest state yet.'],
['Wrong passphrase','Retry. If the passphrase is lost, the identity cannot be recovered.'],
['No terminal to ask for the passphrase','Set <code>QPO_PASSPHRASE</code> for that command.'],
['Another push is in progress','If none is, delete <code>qpository-push.lock</code> in the repository’s <code>.git</code> folder.'],
['Anchor succeeded but export failed','Run <code>qpo web-export &lt;dist&gt;</code>. The proof is already on the chain.'],
['Local HEAD or tracked changes differ','Commit or discard changes, and check out the proven commit, before <code>qpo verify</code>.']])]]]];
export function docsPage(){
 return `<div class="docs"><aside class="docs-nav" aria-label="Documentation"><div class="docs-nav-inner">${sections.map(([group,items])=>`<h2>${group}</h2>${items.map(([id,title])=>`<a href="#docs/${id}" data-doc="${id}">${title}</a>`).join('')}`).join('')}</div></aside><article class="docs-body"><header class="docs-head"><span class="eyebrow">DOCUMENTATION</span><h1>QPository docs</h1><p>From install to a verified clone. Testnet release V0.1.</p></header>${sections.flatMap(([,items])=>items).map(([id,title,body])=>`<section id="doc-${id}" class="doc-section"><h2><a class="anchor" href="#docs/${id}" aria-label="Link to ${title}">#</a>${title}</h2>${body()}</section>`).join('')}<p class="docs-foot"><a href="https://github.com/rougecoin-project/QPository" target="_blank" rel="noopener noreferrer">Source on GitHub</a> · <a href="#repositories">Browse repositories</a></p></article></div>`;
}
export function mountDocs(app,section,copy){
 app.innerHTML=docsPage();
 for(const button of app.querySelectorAll('[data-copy]'))button.onclick=()=>copy(button.dataset.copy);
 const links=[...app.querySelectorAll('[data-doc]')],mark=id=>{for(const a of links)a.classList.toggle('active',a.dataset.doc===id);};
 const target=section&&app.querySelector('#doc-'+CSS.escape(section));if(target)target.scrollIntoView();else window.scrollTo(0,0);mark(target?section:'overview');
 if('IntersectionObserver' in window){const seen=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting)mark(e.target.id.slice(4));},{rootMargin:'-15% 0px -75% 0px'});for(const s of app.querySelectorAll('.doc-section'))seen.observe(s);}
}

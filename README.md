# QPository V0.1

Public Git source-code provenance using local ML-DSA-65 authorization, SHA-256 content-addressed Git bundles and existing RougeChain NFT records. No RougeChain consensus changes. No private repositories or encryption. A repository browsing website is now included; see [website setup](website/README.md).

**Trust boundary:** signatures and content are verified locally; chain anchoring and latest state are confirmed through the configured RougeChain node. This is a trusted-node proof-of-concept, not an independently verified BFT light client. Owner aliases require an out-of-band full public key or a local trust pin. Automated fixture tests do not establish a live blockchain anchor.

## Install and test

Requires Node.js 22+ and Git on PATH.

```sh
npm ci
npm link
npm test
```

`npm link` installs the `qpo` and `qpo-storage` commands, plus the `git-remote-rouge` helper that lets plain Git use `rouge://` URLs. Alternatively run `node /absolute/path/QPository/bin/qpo.mjs <command>` without linking. Windows and Linux CI are configured; local validation was performed on Windows.

## Real testnet milestone

```sh
node scripts/live-demo.mjs
```

This opt-in script creates a committed demo repository and locally generated wallet in a printed temporary directory, requests testnet faucet funds using the official SDK, performs a REAL push, and clones/verifies using a second identity directory with only the public trust key. It preserves the artifacts and a public `live-result.json` if successful. It uses file CAS shared between the two directories; use HTTP CAS below for machines without shared storage. It never prints or uploads the private key. It does not run as part of `npm test`.

The existing SDK charges 50 XRGE for a creator-only collection and 5 XRGE per push. The public testnet API is `https://testnet.rougechain.io/api`; its chain ID was checked as `rougechain-devnet-1` on 2026-10-05. To use another node, set `QPO_API` and the independently expected `QPO_CHAIN_ID`. A funded wallet is required; `QPO_KEY_FILE` can point to an existing local SDK-format JSON wallet with `publicKey` and `privateKey`.

## Manual workflow

On a testnet, `qpo init --fund` initializes the repository and requests faucet XRGE for the local identity in one step; `qpo fund` does the same later, before init, or outside a repository. The faucet request is signed locally, is skipped when the identity already holds the 55 XRGE a first push costs, and depends on the configured node offering a faucet. On other networks, transfer funds to the generated identity instead. `qpo status` prints its PUBLIC key. A push from an identity with a zero balance now fails before anything is uploaded or submitted. Default owner alias is `test`; default repository name is the lowercase directory name.

```sh
mkdir qpository-demo
cd qpository-demo
git init
echo "hello qpository" > hello.txt
git add .
git commit -m "initial commit"
qpo init --fund
qpo push
```

From another directory on the same machine and using the same QPO_HOME:

```sh
qpo clone rouge://test/qpository-demo
cd qpository-demo
qpo verify
qpo status
```

Successful verification prints:

```text
✓ Repository content verified
✓ ML-DSA-65 signature valid
✓ RougeChain proof confirmed
Proof: col:...:1
Chain confirmation: configured node canonical state (trusted-node mode)
```

Clone checks out the proven commit detached; create a branch with ordinary Git to continue development. Existing destination directories are rejected. A second push of identical proven content is idempotent. Verify requires the latest published proof and the matching local HEAD; older clones must clone the latest state into a new directory.

## Plain git push, anchored on demand

With the helper on PATH, a `rouge://owner/repository` URL is an ordinary Git remote. Pushing is free: each push is signed with the local ML-DSA-65 identity and stored, and nothing is sent to RougeChain.

```sh
git remote add origin rouge://test/qpository-demo
git push -u origin main
git push origin --tags
qpo anchor
```

Readers use the same URL with the owner's public key pinned or supplied in `QPO_OWNER_KEY`:

```sh
git clone rouge://test/qpository-demo
git pull
```

- **What a push records.** Every pushed branch and tag, the default branch, a content root over all reachable objects and a link to the previous push, in one signed record. The bundle it references is a normal Git bundle. A first push from a repository that never ran `qpo init` creates the local settings itself.
- **What `qpo anchor` does.** It writes one RougeChain proof for the default branch of the latest signed push. The proof names that push record, so it covers every push since the previous anchor for a single 5 XRGE fee. `qpo anchor --web <website-dist>` also exports the site snapshot. `qpo push` still works as the one-step anchor of the checked-out HEAD.
- **Who can push.** Only the identity whose key owns the repository. Updates that are not fast-forward need `git push --force`, and they are appended as a new signed record rather than replacing an old one.
- **Rollback protection.** The storage pointer to the latest push only advances one signed record at a time, and only for the repository's own key. Each machine also remembers the newest push it has seen and refuses a log that no longer contains it.
- **Limits of an unanchored push.** It has no independent timestamp, and a reader who has never seen the repository cannot tell whether the publisher and storage host replaced it. Anchor what needs to be provable. Anchors prove the default branch; other branches and tags are covered through the signed push record the anchor names.
- **Not yet supported.** Pushes upload the full history each time (128 MiB cap), there is one signer per repository, and ref names must be printable ASCII. `qpo::rouge://owner/repository` works where another tool already claims the `rouge` scheme.

## Independent machines and HTTP CAS

Run `qpo-storage` on a storage host. It serves content-addressed objects under `/objects/` and the latest-push pointers under `/heads/`. Its default is loopback port 8787 and `.qpo-storage`. Set `QPO_STORAGE_DIR` for persistent storage and `QPO_STORAGE_TOKEN` to require a bearer token for writes. Public reads need no token. Put the service behind HTTPS; set `QPO_STORAGE_HOST` only when intentionally exposing it through a proxy. Objects have a 128 MiB V0.1 cap.

On the publisher, set `QPO_STORAGE=https://your-cas.example` and the write token. On another machine, install QPository and set the same `QPO_STORAGE`, expected `QPO_CHAIN_ID` and `QPO_API`, and set `QPO_OWNER_KEY` to the full PUBLIC ML-DSA key obtained through a trusted channel. Then run clone and verify. Never transfer the identity.json private key to a verifier. A successful clone pins the supplied public key locally.

Environment variables (PowerShell uses `$env:QPO_STORAGE = 'value'`; shells use `export QPO_STORAGE=value`):

| Variable | Purpose |
| --- | --- |
| QPO_HOME | Private local identity/trust directory; default ~/.qpository |
| QPO_KEY_FILE | Existing SDK-format local wallet; no key transmitted |
| QPO_PASSPHRASE | Unlocks a protected identity without a prompt (automation); QPO_NEW_PASSPHRASE supplies the new one when changing it |
| QPO_OWNER / QPO_REPO | Init owner alias/repository name |
| QPO_OWNER_KEY | Expected full owner public key, checked against existing pin |
| QPO_API | Official SDK API base including /api |
| QPO_CHAIN_ID | Independently expected network identifier |
| QPO_STORAGE | File CAS directory or HTTPS CAS service URL |
| QPO_STORAGE_TOKEN | HTTP CAS write token, never stored in manifest or Git |
| QPO_CONFIRM_TIMEOUT_MS | Push confirmation timeout; default 60000 |

Init persists public repository settings inside Git metadata (`.git/qpository.json`); private identity is outside Git. Unix key files/directories use 0600/0700. On Windows, generated identity directories disable inherited permissions and grant the current user access using their SID. Existing imported wallets retain their existing OS protection; protect them yourself. A newly generated identity is stored unencrypted until you run `qpo protect` (see below).

## Protecting the signing key

```sh
qpo protect      # encrypt the private key with a passphrase, or change the passphrase
qpo unprotect    # store it unencrypted again
```

`qpo protect` encrypts the private key in the identity file with a passphrase (scrypt, then AES-256-GCM). The public key stays readable, so `qpo status`, `qpo verify`, `qpo clone`, `git clone` and `git pull` never ask for it. Commands that sign do: `git push` to a `rouge://` remote, `qpo push`, `qpo anchor`, `qpo fund` and `qpo login-sign`. The prompt does not echo, and during `git push` it uses the terminal directly. `qpo status` reports whether the key is protected.

- **No recovery.** A lost passphrase means a lost identity; nobody can reset it. Use at least 8 characters.
- **Automation.** Set `QPO_PASSPHRASE` to answer without a prompt. Setting it when an identity is first created writes the key encrypted from the start. Without a terminal and without the variable, signing commands fail rather than wait.
- **Windows.** `git push` cannot prompt there yet, so set `QPO_PASSPHRASE` for that command. `qpo` commands run in a terminal prompt normally.
- **What it does not cover.** The key is decrypted in memory while a command signs. Earlier unencrypted copies and backups of the file are not rewritten. This is file encryption, not a hardware key.

## AI agents (MCP)

`qpo-mcp` is a Model Context Protocol server (stdio) that lets an AI agent inspect QPository repositories. It is read-only: no tool signs, spends, anchors or unlocks the private key.

```sh
claude mcp add qpository -- qpo-mcp
```

Other clients take the same command in their MCP configuration:

```json
{ "mcpServers": { "qpository": { "command": "qpo-mcp" } } }
```

| Tool | What it returns |
| --- | --- |
| `qpository_verify` | The three provenance checks for a repository path, or the reason they failed |
| `qpository_status` | The repository's address, owner key, last record, storage, network and key protection |
| `qpository_log` | Signed pushes, newest first, and which RougeChain record covers each |
| `qpository_balance` | The local identity's XRGE balance and what an anchor costs |

The server uses the same `QPO_*` settings as the CLI, taken from its environment. Tools take the repository as an absolute `path`. Publishing stays with `git push` and `qpo anchor`.

Agents without MCP can read [`website/dist/skills.md`](website/dist/skills.md), served by the site at `/skills.md`: one page with the commands, the tools and the safety rules (never touch the private key; ask before publishing or spending).

## Scope and failures

Proven content is the committed HEAD and all reachable history, including modes, trees and blobs. Untracked files, ignored files, other refs, Git configuration and hooks are not published. Dirty tracked files/index, hidden tracked changes, shallow/partial repositories, submodules and Git LFS are unsupported and rejected. No automatic submodule fetching or external global Git filters are used during clone. Git object serialization is independent of worktree line endings.

Every fetched object is SHA-256 checked. Envelopes have strict schemas, canonical bytes, protocol/network binding and domain-separated signatures. Each on-chain sequence must link to the previous signed envelope. Burned/missing records, unknown signers, wrong roots/HEADs, incompatible sequences and rollback below the locally pinned checkpoint fail closed. First-contact freshness still depends on the configured node. Storage availability is separate from blockchain availability.

A timed-out push can still mine later. The repository retains a `pending` envelope CID and blocks blind resubmission. After the matching record is mined, rerun push with the original HEAD to recover the local checkpoint. If a node conclusively rejected the submission, inspect its mempool/canonical records before manually clearing `pending` in `.git/qpository.json`; never clear it merely because a request timed out. A leftover `.git/qpository.json.lock` from a terminated process may be removed after confirming no qpo push process is running. Concurrent pushes from different copies can conflict; V0.1 fails closed rather than electing an application fork.

See [the architecture and source audit](docs/QPOSITORY_ARCHITECTURE.md) for exact integration points, serialization, root algorithm and trust limits.

## Export to the website on push

```sh
qpo push --web /absolute/path/QPository/website/dist
```

This confirms the RougeChain proof, then verifies and exports the public snapshot in one command. Set `QPO_WEB_DIST` to use the same destination on subsequent plain `qpo push` calls. The explicit flag takes precedence. Build and deploy the website separately to update the hosted site. An export failure returns a nonzero status but preserves the successful chain proof; retry `qpo web-export <website-dist>` or the same push without creating a duplicate anchor.

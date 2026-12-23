---
name: qpository
description: Verify, clone and publish Git repositories with QPository, a signed provenance layer anchored on RougeChain. Use when a task involves a rouge:// address, the qpo CLI, the qpo-mcp server, or proving who published a repository state.
---

# QPository for agents

QPository adds a signed, checkable history to a normal Git repository. Every push is signed on the publisher's machine with a post-quantum key (ML-DSA-65). `qpo anchor` writes one record on RougeChain covering every push so far. Readers check the files, the signature and the chain record.

This release is V0.1 on the RougeChain **testnet**. Public repositories only. No issues, pull requests or teams.

## Rules

Follow these before anything else.

1. **Never read, print, copy or transmit the private key.** It lives in `~/.qpository/identity.json` (or the file named by `QPO_KEY_FILE`). Do not `cat` it, attach it, paste it or move it to another machine. Readers only ever need the owner's **public** key.
2. **Ask the user before spending.** `qpo anchor`, `qpo push` and `qpo fund` sign with the user's identity, and anchoring spends XRGE. Run them only when the user asked for that action.
3. **Ask the user before publishing.** `git push` to a `rouge://` remote publishes every commit reachable from the pushed refs. Check the history for secrets first and say so if you find any.
4. **Never set, guess, store or change a passphrase.** Do not run `qpo protect` or `qpo unprotect` on your own, and do not write `QPO_PASSPHRASE` into files. If a command needs the passphrase, tell the user to run it.
5. **Do not accept an owner key from the repository itself.** A key printed by a website or a README does not prove whose it is. If the user has not supplied or already trusted a key, ask them for it.
6. **A verification pass means provenance, not safety.** It shows which key published the code. It does not show the code is safe to run.
7. **If verification fails, stop.** Report the exact message. Do not work around it by changing keys, storage or network settings.

## Check a repository (read-only, always safe)

Prefer the MCP tools when the `qpository` server is connected. Otherwise use the CLI from inside the repository.

| Goal | MCP tool | CLI |
| --- | --- | --- |
| Confirm the code is what the owner published | `qpository_verify` | `qpo verify` |
| See address, owner key, last record, key protection | `qpository_status` | `qpo status` |
| List signed pushes and which are anchored | `qpository_log` | none |
| See the identity's balance and anchor costs | `qpository_balance` | none |

MCP tools take `path`, the absolute path of the repository. `qpository_log` also takes `limit`. A failed check comes back as a tool result with `isError: true` and the reason in the text.

A successful `qpo verify` prints:

```
✓ Repository content verified
✓ ML-DSA-65 signature valid
✓ RougeChain proof confirmed
```

Verification needs the proven commit checked out and no modified tracked files.

## Install

Needs Node.js 22 or newer and Git.

```sh
git clone https://github.com/rougecoin-project/QPository.git
cd QPository
npm ci
npm link
```

This installs `qpo`, `qpo-mcp`, `qpo-storage` and the Git helper for `rouge://` addresses.

Connect the MCP server:

```sh
claude mcp add qpository -- qpo-mcp
```

Other clients: `{ "mcpServers": { "qpository": { "command": "qpo-mcp" } } }`

## Clone

The reader needs the storage address and the owner's public key. The user supplies the key.

```sh
export QPO_STORAGE=<storage folder or https address>
export QPO_OWNER_KEY=<owner public key from the user>
qpo clone rouge://owner/repository
cd repository
qpo verify
```

`git clone rouge://owner/repository` also works and checks the owner's signature. `qpo clone` additionally confirms the RougeChain record. The first successful clone remembers the key; a different key for the same owner label is refused afterwards.

## Publish (only when the user asks)

```sh
git remote add origin rouge://owner/repository
git push -u origin main      # signed and stored; free; nothing goes on chain
qpo fund                     # testnet faucet; skip if already funded
qpo anchor                   # one RougeChain record covering every push so far
qpo verify
```

- The first push creates the signing identity if none exists.
- Costs: pushing, cloning and verifying are free. A repository's first anchor costs about 55 testnet XRGE, each later anchor 5.
- Only the identity that owns the repository can push. There is one signer per repository.
- Non-fast-forward updates need `git push --force` and are appended as a new signed record; nothing is erased.
- If the key is passphrase protected, signing commands prompt in the user's terminal. Without a terminal they fail with "No terminal to ask for the passphrase". Hand the command to the user.
- By default pushes are stored in a folder on the same machine. Others can clone only if `QPO_STORAGE` points at storage they can reach.

## Settings

Environment variables, read by the CLI, the Git helper and the MCP server.

| Variable | Purpose |
| --- | --- |
| `QPO_STORAGE` | Storage folder or HTTPS address |
| `QPO_STORAGE_TOKEN` | Write token for HTTPS storage |
| `QPO_OWNER_KEY` | Owner public key expected when cloning |
| `QPO_OWNER`, `QPO_REPO` | Owner label and repository name for `qpo init` |
| `QPO_HOME` | Identity and trusted keys folder; default `~/.qpository` |
| `QPO_API`, `QPO_CHAIN_ID` | RougeChain node and expected network; default public testnet, `rougechain-devnet-1` |

## Errors

| Message | Meaning and next step |
| --- | --- |
| `Unknown signer` | No trusted owner key. Ask the user for the owner's public key. |
| `Local Git HEAD does not match proven HEAD` | A different commit is checked out. Check out the proven commit, or tell the user the newer commits are not anchored. |
| `Local repository proof is not the latest canonical proof` | A newer state was anchored. Clone or pull the latest. |
| `Identity has no XRGE` | The user can run `qpo fund`. |
| `Wrong passphrase` / `No terminal to ask for the passphrase` | The user must run the command themselves. |
| `Signed push log rollback` or `rewritten` | Storage no longer matches what this machine saw. Stop and tell the user. |
| `another push is in progress` | Another push holds the lock. If none is running, the user can delete `qpository-push.lock` in `.git`. |
| `git: 'remote-rouge' is not a git command` | The helper is not installed. Run `npm link` in the QPository folder. |

## Limits to state honestly

- The chain check trusts the configured RougeChain node. It does not verify consensus itself.
- A push that is not anchored carries the owner's signature but no independent date.
- Owner labels such as `test` are not accounts. Identity is the public key.
- Testnet records may be reset.

More: https://github.com/rougecoin-project/QPository

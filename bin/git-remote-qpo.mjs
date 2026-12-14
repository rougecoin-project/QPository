#!/usr/bin/env node
// Installed as git-remote-rouge (git clone rouge://owner/repository) and git-remote-qpo (qpo::rouge://owner/repository).
import { helper } from '../src/remote.mjs';
// Git waits on the helper's pipe, so a failure must release stdin for the process to end.
try { await helper(process.argv[3] || process.argv[2]); } catch(e) { console.error(`QPository: ${e.message}`); process.exitCode=1; process.stdin.destroy(); }

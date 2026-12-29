#!/usr/bin/env node
// Publish civic-ai-tools-mcp. The owner runs it from a detached worktree at the release PR's merge commit:
//
//   node scripts/publish.mjs --merged <sha> --dry-run
//   node scripts/publish.mjs --merged <sha>
//   node scripts/publish.mjs --merged <sha> --readback-only
//
// <sha> is the full 40-hex merge commit. --wait-seconds <n> sets the registry wait (default 600: a new package name
// can take more than five minutes to read back after its first publish).
//
// It publishes nothing, and prints one line naming the failed check, when:
//   - the working tree is not clean;
//   - --merged is not a full 40-hex SHA, or HEAD is not that commit;
//   - the registry read fails. A 404 counts as not on npm; a network error, any other status, or a body that is not
//     a package document stops the run;
//   - for a version not yet on npm, CHANGELOG.md's first `## ` heading is not `## [<version>] — <today>`: the version
//     in square brackets, a space, an em dash (U+2014), a space, and today's local date as YYYY-MM-DD, for example
//     `## [0.1.0] — 2026-12-21`. A version already on npm is exempt: it is read back, never published again;
//   - for a version not yet on npm, the list of CKAN portals is not what scripts/ckan-portals.mjs gives for the commits
//     it states, or one of its source files has changed on its branch since the stated commit. The source repositories
//     are read from GitHub; no portal is contacted;
//   - `npm whoami` fails;
//   - `npm ci --ignore-scripts`, a clean build (dist/ and dist-test/ removed first) or the tests fail;
//   - `npm pack --dry-run --json` does not list exactly the package's files: package.json, one dist/ .js and .d.ts
//     per src/ module, the inventory file and its .sha256 sidecar, the list of CKAN portals, its .sha256 sidecar and
//     its attribution, README.md, CHANGELOG.md, LICENSE and docs/privacy.md (expectedPackFiles in
//     scripts/publish-lib.mjs; test/pack.test.ts holds the same list).
//
// Then it reads the registry again. A version already on npm is read back, never published again. Otherwise it runs
// `npm publish` (`--dry-run` appended under --dry-run) with its output on this terminal, so npm handles its own login
// and one-time password; then waits for the registry, backing off, and reads back the version, the bin, the
// dependencies (equal to package.json's) and dist.integrity (equal to the local `npm pack` of the merged commit).
// Every registry read sends `Cache-Control: no-cache` and a cache-busting `?t=<epoch ms>` query.
//
// If the wait ends first, the package was sent and is not yet visible: it exits 2 and says to re-run with
// --readback-only, never to publish again. If `npm publish` fails, it says the publish may still have landed and to
// re-run: the script reads the registry first. --readback-only publishes nothing and checks no CHANGELOG or
// portal list: it checks the tree and HEAD, reads the registry, installs and builds (for the local pack's integrity),
// and reads back.
//
// Last, it installs the published package (under --dry-run, the local pack) in a clean temporary directory and runs
// it there with an empty environment but PATH, and HOME set to that directory: an MCP `initialize` and `tools/list`
// over stdio, checking exactly the four tools and a startup line with no mark. Startup sends no request to any
// server.
//
// It reads no .npmrc, token or credential from the environment and prints none: npm handles its own login.
// Exit codes: 0 done, 1 stopped at a check, 2 sent and not yet visible.

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { localDate, REGISTRY, runPublish } from './publish-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Runs a command; its output captured, or on this terminal with `inherit`. */
function sh(command, args, { cwd = ROOT, inherit = false } = {}) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe' });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? r.error?.message ?? '').trim() };
}

const code = await runPublish(process.argv.slice(2), {
  root: ROOT,
  registry: REGISTRY,
  sh,
  sleep: (s) => new Promise((r) => setTimeout(r, s * 1000)),
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  sourceFetch: fetch,
  today: () => localDate(),
});
process.exit(code);

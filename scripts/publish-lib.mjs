// The testable parts of scripts/publish.mjs. Importing this module runs nothing; test/pack.test.ts and
// test/publish.test.ts drive it.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { main as portalList, sourceChanges } from './ckan-portals.mjs';

/** The documents the package carries. */
export const PACKAGE_DOCUMENTS = Object.freeze(['README.md', 'CHANGELOG.md', 'LICENSE', 'docs/privacy.md']);

/** The inventory file and its `.sha256` sidecar, which the server reads at startup. */
export const PACKAGE_INVENTORY = Object.freeze(['inventory/civic-inventory.json', 'inventory/civic-inventory.json.sha256']);

/** The list of CKAN portals, its `.sha256` sidecar, and the attribution of the data it comes from. */
export const PACKAGE_PORTALS = Object.freeze([
  'portals/ckan-portals.json',
  'portals/ckan-portals.json.sha256',
  'portals/ATTRIBUTION.txt',
]);

/** The modules under `src/` that the build turns into `dist/` files: every `.ts` file but a declaration file, as a
 *  path under `src/` without its extension, sorted. */
export function srcModules(root) {
  return readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .map((f) => f.split('\\').join('/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map((f) => f.slice(0, -'.ts'.length))
    .sort();
}

/**
 * The exact file list of the package's tarball: `package.json`; for each `src/` module, its `dist/` JavaScript and
 * declaration files; the inventory file and its sidecar; the list of CKAN portals, its sidecar and its
 * attribution; and the
 * four documents. Sorted.
 */
export function expectedPackFiles(modules) {
  return [
    'package.json',
    ...modules.flatMap((m) => [`dist/${m}.js`, `dist/${m}.d.ts`]),
    ...PACKAGE_INVENTORY,
    ...PACKAGE_PORTALS,
    ...PACKAGE_DOCUMENTS,
  ].sort();
}

/** How a packed file list differs from the expected one: the files it has that it should not, then the files it
 *  lacks. Empty when they are the same set. */
export function packListProblems(packed, expected) {
  const have = new Set(packed);
  const want = new Set(expected);
  const extra = [...have].filter((f) => !want.has(f)).sort();
  const missing = [...want].filter((f) => !have.has(f)).sort();
  const problems = [];
  if (extra.length > 0) problems.push(`files that should not ship: ${extra.join(', ')}`);
  if (missing.length > 0) problems.push(`files missing: ${missing.join(', ')}`);
  return problems;
}

// ---- the registry

/** The public registry. The script fixes it; only the tests pass another base, a stub on 127.0.0.1. */
export const REGISTRY = 'https://registry.npmjs.org';

/** A new package name can take more than five minutes to read back after its first publish. */
export const DEFAULT_WAIT_SECONDS = 600;

/** The registry URL of a package document, with a cache-busting query: a newly published name can otherwise be
 *  answered from a cached 404. */
export function registryUrl(registry, name, nowMs) {
  if (!Number.isFinite(nowMs)) throw new TypeError('registryUrl needs the current time in ms');
  return `${registry}/${name.replace('/', '%2f')}?t=${nowMs}`;
}

/** The headers of every registry read: `Cache-Control: no-cache` asks each cache on the way to revalidate. */
export function registryHeaders() {
  return { accept: 'application/json', 'cache-control': 'no-cache' };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Reads a package document, bypassing caches. Returns null on a 404 (never published, or not yet visible). Fails
 * closed on anything else: a network error, another status, a body that is not JSON, or JSON that is not a package
 * document (an object with a `versions` object) each throw.
 */
export async function fetchRegistryDocument(name, { registry = REGISTRY, fetchImpl = globalThis.fetch, now = Date.now, timeoutMs = 30_000 } = {}) {
  const res = await fetchImpl(registryUrl(registry, name, now()), { headers: registryHeaders(), signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`the registry answered ${res.status} for ${name}`);
  let body;
  try {
    body = await res.json();
  } catch (e) {
    throw new Error(`the registry's answer for ${name} is not JSON: ${e.message}`);
  }
  if (!isObject(body) || !isObject(body.versions)) throw new Error(`the registry's document for ${name} is malformed: it has no "versions" object`);
  return body;
}

/** Whether a registry document (null for a 404) lists `version`. */
export function versionOnRegistry(doc, version) {
  const versions = doc?.versions;
  return isObject(versions) && Object.hasOwn(versions, version) && Boolean(versions[version]);
}

// ---- the CHANGELOG heading

/** The local calendar date, YYYY-MM-DD. */
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The heading a release's CHANGELOG opens with, in this repository's Keep a Changelog form: the version in square
 *  brackets, a space, an em dash (U+2014), a space, the date: `## [0.1.0] — 2026-12-21`. */
export function expectedHeading(version, date) {
  return `## [${version}] — ${date}`;
}

/** Null when the CHANGELOG's first `## ` heading is exactly this version dated `date`; otherwise why not. */
export function changelogHeadingProblem(changelog, version, date) {
  const first = changelog.split(/\r?\n/).find((l) => l.startsWith('## '));
  const expected = expectedHeading(version, date);
  if (first === expected) return null;
  return `the first heading is "${first ?? '(none)'}", not "${expected}"`;
}

// ---- the list of CKAN portals

/**
 * Null when the portal list on disk is what scripts/ckan-portals.mjs gives for the commits it states, and no source file
 * has changed on its branch since; otherwise why not. It reads the two source repositories from GitHub, and no portal.
 */
export async function portalListProblem(root, fetchImpl) {
  const file = join(root, ...PACKAGE_PORTALS[0].split('/'));
  try {
    if ((await portalList(['--check', '--out', file], () => undefined, fetchImpl)) !== 0) {
      return `${PACKAGE_PORTALS[0]} or its sidecar is not what scripts/ckan-portals.mjs gives for the commits it states: make it again with that script`;
    }
    const changes = await sourceChanges(JSON.parse(readFileSync(file, 'utf8')), fetchImpl);
    return changes.length === 0 ? null : `${changes.join('; ')}: refresh the list with scripts/ckan-portals.mjs`;
  } catch (e) {
    return `${PACKAGE_PORTALS[0]} could not be compared with its sources: ${e.message}`;
  }
}

// ---- the read-back

/** True when `s` is a full 40-hex commit SHA, in lower case as git writes it. */
export function isFullSha(s) {
  return typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
}

const stripDot = (p) => p.replace(/^\.\//, '');

/** A bin as npm normalizes it: a string bin named after the package, `./` stripped, keys sorted. */
function normalizeBin(bin, name) {
  if (bin === undefined || bin === null) return {};
  const entries = typeof bin === 'string' ? [[name.split('/').pop(), bin]] : Object.entries(bin);
  return Object.fromEntries(entries.map(([k, v]) => [k, stripDot(String(v))]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

const sortedEntries = (o) => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** What the published version disagrees with, against package.json and the local `npm pack` of the merged commit:
 *  the version, the bin, the dependencies, and dist.integrity. Empty when it reads back. */
export function readBackProblems(published, manifest, localIntegrity) {
  const problems = [];
  if (published.version !== manifest.version) problems.push(`the registry has version ${published.version}, not ${manifest.version}`);
  const remoteBin = normalizeBin(published.bin, manifest.name);
  const localBin = normalizeBin(manifest.bin, manifest.name);
  if (JSON.stringify(remoteBin) !== JSON.stringify(localBin)) problems.push(`the published bin ${JSON.stringify(remoteBin)} is not ${JSON.stringify(localBin)}`);
  if (sortedEntries(published.dependencies) !== sortedEntries(manifest.dependencies)) {
    problems.push(`the published dependencies ${JSON.stringify(published.dependencies ?? {})} are not package.json's ${JSON.stringify(manifest.dependencies ?? {})}`);
  }
  const remote = published.dist?.integrity;
  if (!localIntegrity) problems.push('the local npm pack gave no integrity');
  else if (remote !== localIntegrity) problems.push(`the registry's dist.integrity ${remote ?? '(none)'} is not the local pack's ${localIntegrity}`);
  return problems;
}

/** The sleeps between registry reads while waiting for a version, backing off, summing to `totalSeconds`. The wait
 *  reads once before the first sleep and once after each. */
export function waitDelays(totalSeconds = DEFAULT_WAIT_SECONDS) {
  const schedule = [5, 10, 20, 30, 45, 60];
  const delays = [];
  let left = totalSeconds;
  for (let i = 0; left > 0; i++) {
    const d = Math.min(schedule[Math.min(i, schedule.length - 1)], left);
    delays.push(d);
    left -= d;
  }
  return delays;
}

/** The `npm publish` arguments: `--dry-run` appended in dry-run mode, nothing else. */
export function publishArgs(dryRun) {
  return dryRun ? ['publish', '--dry-run'] : ['publish'];
}

/** One line: a stop message never spans lines. */
export function oneLine(s) {
  return String(s).replace(/\s*\r?\n\s*/g, '; ').trim();
}

// ---- the arguments

export const USAGE =
  'Usage: node scripts/publish.mjs --merged <40-hex sha> [--dry-run | --readback-only] [--wait-seconds <n>] ' +
  `(run from a detached worktree at the release PR's merge commit; the wait defaults to ${DEFAULT_WAIT_SECONDS} seconds)`;

/** Reads the command line; throws, naming the problem, on anything it does not take. */
export function parsePublishArgs(argv) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      merged: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'readback-only': { type: 'boolean' },
      'wait-seconds': { type: 'string' },
      help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  const dryRun = values['dry-run'] === true;
  const readbackOnly = values['readback-only'] === true;
  if (dryRun && readbackOnly) throw new Error('--dry-run and --readback-only do not combine');
  const raw = values['wait-seconds'];
  const waitSeconds = raw === undefined ? DEFAULT_WAIT_SECONDS : /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(waitSeconds)) throw new Error(`--wait-seconds ${raw} is not a whole number of seconds`);
  return { merged: values.merged, dryRun, readbackOnly, waitSeconds, help: values.help === true };
}

// ---- the smoke run

/** The four tools, as tools/list lists them. */
export const TOOL_NAMES = Object.freeze(['find_source', 'describe_source', 'load_source', 'call_tool']);

const MARK = /not the release's default/;

/**
 * Starts the package's bin with `env` in `cwd`, sends `initialize` and `tools/list` over stdio, and closes its input.
 * Startup sends no request to any server. Resolves with what is wrong: empty when the startup line is on stderr with
 * no mark, and tools/list lists exactly the four tools.
 */
export function smokeRun(bin, { cwd, env, timeoutMs = 30_000 }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const replies = new Map();
    const problems = [];
    const timer = setTimeout(() => {
      problems.push(`no answer within ${timeoutMs / 1000}s`);
      child.kill();
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d) => {
      stdout += d;
      const lines = stdout.split('\n');
      stdout = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        try {
          const m = JSON.parse(line);
          if (typeof m.id === 'number') replies.set(m.id, m);
        } catch {
          problems.push('stdout carries a line that is not JSON');
        }
      }
      if (replies.has(2)) child.stdin.end();
    });
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    child.stdin.on('error', () => undefined);
    child.on('error', (e) => problems.push(`it did not start: ${e.message}`));
    child.on('close', (code) => {
      clearTimeout(timer);
      const startup = stderr.split('\n').find((l) => / startup Inventory /.test(l));
      if (startup === undefined) problems.push(`no startup line on stderr (exit ${code}): ${oneLine(stderr).slice(0, 300)}`);
      else if (MARK.test(startup)) problems.push(`the startup line is marked: ${startup}`);
      const tools = replies.get(2)?.result?.tools;
      const names = Array.isArray(tools) ? tools.map((t) => t?.name) : [];
      if (JSON.stringify(names) !== JSON.stringify(TOOL_NAMES)) problems.push(`tools/list lists [${names.join(', ')}], not [${TOOL_NAMES.join(', ')}]`);
      resolve(problems);
    });
    const send = (m) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'publish-check', version: '0.0.0' } } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list', params: {} });
  });
}

// ---- the run

/** A check that failed: the run stops and prints one line naming it. */
class Stop extends Error {
  constructor(check, message) {
    super(oneLine(message));
    this.check = check;
  }
}

/** A run whose publish was sent and whose version is not yet visible. */
class NotYetVisible extends Error {}

const lastLines = (s, n) => oneLine(String(s).split('\n').slice(-n).join('\n'));

/**
 * The whole run, as the script header describes it. Resolves with the exit code: 0 done, 1 stopped at a check (one
 * line on `error`), 2 sent and not yet visible.
 */
export async function runPublish(argv, deps) {
  const { root, registry, sh, sleep, log, error, sourceFetch, today } = deps;
  const step = (label) => log(`== ${label}`);
  try {
    if (argv.length === 0) throw new Stop('the arguments', `--merged <sha> is required. ${USAGE}`);
    let options;
    try {
      options = parsePublishArgs(argv);
    } catch (e) {
      throw new Stop('the arguments', `${e.message}. ${USAGE}`);
    }
    if (options.help) {
      log(USAGE);
      return 0;
    }
    const { dryRun, readbackOnly, waitSeconds } = options;
    log(`mode: ${readbackOnly ? 'read back only (publishes nothing)' : dryRun ? 'dry run (publishes nothing)' : 'publish'}`);
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const { name, version } = manifest;

    // The tree and the merged commit.
    step('the tree');
    const top = sh('git', ['rev-parse', '--show-toplevel'], { cwd: root });
    if (top.code !== 0) throw new Stop('the tree', 'not inside a git checkout');
    if (realpathSync(top.out) !== realpathSync(root)) throw new Stop('the tree', `the checkout root is ${top.out}, not this script's ${root}`);
    const dirty = sh('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root });
    if (dirty.code !== 0) throw new Stop('the tree', `git status failed: ${dirty.err}`);
    if (dirty.out) {
      const paths = dirty.out.split('\n').map((l) => l.trim());
      throw new Stop('the tree', `the working tree is not clean (${paths.length} path${paths.length === 1 ? '' : 's'}: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ', …' : ''})`);
    }
    log('clean');
    step('the merged commit');
    if (options.merged === undefined) throw new Stop('the merged commit', '--merged <sha> is required: the full 40-hex merge commit this publishes');
    if (!isFullSha(options.merged)) throw new Stop('the merged commit', `--merged ${options.merged} is not a full 40-hex SHA`);
    const head = sh('git', ['rev-parse', 'HEAD'], { cwd: root }).out;
    if (head !== options.merged) throw new Stop('the merged commit', `HEAD is ${head}, not the merged commit ${options.merged}`);
    log(`HEAD is ${head}`);

    const read = async (check) => {
      try {
        return await fetchRegistryDocument(name, { registry });
      } catch (e) {
        throw new Stop(check, `reading ${name} from the registry failed: ${e.message}`);
      }
    };

    // The registry first, failing closed: the heading and the portal list are checked only for a version the registry does
    // not show.
    step(`the registry: ${name}@${version}`);
    const first = await read('the registry');
    const onNpmAtStart = versionOnRegistry(first, version);
    log(onNpmAtStart ? `${name}@${version} is on npm: it is read back, never published again` : `${name}@${version} is not on npm${first === null ? ' (404)' : ''}`);

    if (!readbackOnly && !onNpmAtStart) {
      const date = today();
      step(`the CHANGELOG heading (today is ${date})`);
      const problem = changelogHeadingProblem(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version, date);
      if (problem) throw new Stop('the CHANGELOG heading', `CHANGELOG.md: ${problem}`);
      log(expectedHeading(version, date));

      step('the portal list');
      const listProblem = await portalListProblem(root, sourceFetch);
      if (listProblem) throw new Stop('the portal list', listProblem);
      log('what its script gives for the commits it states, and no source file has changed on its branch since');
    }

    if (!readbackOnly) {
      step('npm whoami');
      const who = sh('npm', ['whoami'], { cwd: root });
      if (who.code !== 0) throw new Stop('npm whoami', `npm whoami failed; log in with npm login first (${who.err.split('\n')[0] || 'no output'})`);
      log(`logged in as ${who.out}`);
    }

    // Install, a clean build, the tests (not under --readback-only, which needs only the local pack).
    const check = readbackOnly ? 'install, build' : 'install, build, test';
    step(check);
    const run = (args) => {
      const r = sh('npm', args, { cwd: root, inherit: true });
      if (r.code !== 0) throw new Stop(check, `npm ${args.join(' ')} failed (exit ${r.code})`);
    };
    run(['ci', '--ignore-scripts']);
    for (const dir of ['dist', 'dist-test']) rmSync(join(root, dir), { recursive: true, force: true });
    run(['run', 'build']);
    if (!readbackOnly) run(['test']);

    // The pack: exactly the package's file list.
    step('npm pack --dry-run');
    const pack = sh('npm', ['pack', '--dry-run', '--json'], { cwd: root });
    if (pack.code !== 0) throw new Stop('the pack', `npm pack --dry-run failed: ${lastLines(pack.err, 2)}`);
    let packed;
    try {
      [packed] = JSON.parse(pack.out);
    } catch (e) {
      throw new Stop('the pack', `npm pack --dry-run --json printed no JSON: ${e.message}`);
    }
    const files = (packed?.files ?? []).map((f) => f.path);
    const listProblems = packListProblems(files, expectedPackFiles(srcModules(root)));
    if (listProblems.length > 0) throw new Stop('the pack', `the pack's file list is not the package's: ${listProblems.join('; ')}`);
    const integrity = packed.integrity;
    log(`${files.length} files, exactly the package's list; integrity ${integrity}`);

    /** Waits for the version, then reads it back against package.json and the local pack. */
    const readBack = async () => {
      step(`waiting for ${name}@${version} on the registry (up to ${waitSeconds}s, caches bypassed)`);
      const attempt = async () => {
        try {
          return await fetchRegistryDocument(name, { registry });
        } catch (e) {
          log(`the read failed (${e.message}); reading again`);
          return undefined;
        }
      };
      let doc = await attempt();
      for (const d of waitDelays(waitSeconds)) {
        if (versionOnRegistry(doc, version)) break;
        log(`not visible yet; reading again in ${d}s`);
        await sleep(d);
        doc = await attempt();
      }
      if (!versionOnRegistry(doc, version)) throw new NotYetVisible(`sent, not yet visible: ${name}@${version} did not appear within ${waitSeconds}s. Re-run with --readback-only; do not publish again.`);
      step(`read back ${name}@${version}`);
      const published = doc.versions[version];
      log(`version ${published.version}`);
      log(`bin ${JSON.stringify(published.bin ?? {})}`);
      log(`dependencies ${JSON.stringify(published.dependencies ?? {})}`);
      log(`dist.integrity ${published.dist?.integrity}`);
      log(`local pack     ${integrity}`);
      const problems = readBackProblems(published, manifest, integrity);
      if (problems.length > 0) throw new Stop('the read-back', `${name}@${version}: ${problems.join('; ')}`);
      log(`${name}@${version} reads back as package.json and the local pack.`);
    };

    /** Runs the package installed in a clean temporary directory, with only PATH and HOME (that directory) set. */
    const smoke = async (what, install) => {
      step(`${what}, from a clean temporary directory`);
      const dir = mkdtempSync(join(tmpdir(), 'civic-ai-tools-mcp-check-'));
      try {
        await install(dir);
        const binPath = normalizeBin(manifest.bin, name)[name.split('/').pop()];
        if (binPath === undefined) throw new Stop('the smoke run', `package.json names no bin ${name}`);
        const bin = join(dir, 'node_modules', ...name.split('/'), binPath);
        if (!existsSync(bin)) throw new Stop('the smoke run', `the installed package has no ${binPath}`);
        const problems = await smokeRun(bin, { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: dir } });
        if (problems.length > 0) throw new Stop('the smoke run', `${what}: ${problems.join('; ')}`);
        log(`${what} starts unmarked and lists the four tools: ${TOOL_NAMES.join(', ')}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    const publishedSmoke = () =>
      smoke('the published package', async (dir) => {
        let r = { code: 1, err: '' };
        for (const delay of [0, 30, 60]) {
          if (delay) await sleep(delay);
          r = sh('npm', ['install', '--prefer-online', '--no-audit', '--no-fund', '--prefix', dir, `${name}@${version}`], { cwd: dir });
          if (r.code === 0) break;
        }
        if (r.code !== 0) throw new Stop('the smoke run', `npm install ${name}@${version} failed: ${lastLines(r.err, 3)}`);
      });

    if (readbackOnly) {
      await readBack();
      await publishedSmoke();
      log(`read back only: ${name}@${version} is on npm, reads back, and runs.`);
      return 0;
    }

    // Read the registry again just before publishing.
    step(`the registry, before the publish: ${name}@${version}`);
    const second = await read('the registry');
    if (versionOnRegistry(second, version)) {
      log(`${name}@${version} is already on npm: not publishing it again; reading it back`);
      await readBack();
      await publishedSmoke();
      log(`${name}@${version} was already on npm; it reads back and runs.`);
      return 0;
    }
    if (onNpmAtStart) throw new Stop('the registry', `${name}@${version} was on npm at the first read and is not now; its CHANGELOG heading and portal list were not checked, so it is not published`);

    const args = publishArgs(dryRun);
    step(`npm ${args.join(' ')}`);
    if (sh('npm', args, { cwd: root, inherit: true }).code !== 0) {
      if (dryRun) throw new Stop('npm publish', 'npm publish --dry-run failed');
      throw new Stop('npm publish', `npm publish failed for ${name}@${version}; it may still have landed: re-run this script, which reads the registry first and does not publish a version already there`);
    }

    if (dryRun) {
      await smoke('the local pack', async (dir) => {
        const r = sh('npm', ['pack', '--json', '--pack-destination', dir], { cwd: root });
        if (r.code !== 0) throw new Stop('the smoke run', `npm pack failed: ${lastLines(r.err, 2)}`);
        const [written] = JSON.parse(r.out);
        if (written?.integrity !== integrity) throw new Stop('the smoke run', `the pack's integrity changed across npm publish --dry-run (${integrity} → ${written?.integrity}): a real read-back would not match`);
        const i = sh('npm', ['install', '--no-audit', '--no-fund', '--prefix', dir, join(dir, written.filename)], { cwd: dir });
        if (i.code !== 0) throw new Stop('the smoke run', `npm install of the local pack failed: ${lastLines(i.err, 3)}`);
      });
      log('dry run: nothing was published.');
      return 0;
    }

    await readBack();
    await publishedSmoke();
    log(`${name}@${version} is on npm, reads back as package.json and the local pack, and runs.`);
    return 0;
  } catch (e) {
    if (e instanceof Stop) {
      error(`stopped at ${e.check}: ${e.message}`);
      return 1;
    }
    if (e instanceof NotYetVisible) {
      error(e.message);
      return 2;
    }
    throw e;
  }
}

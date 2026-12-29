// scripts/publish.mjs, the owner's release script, driven through scripts/publish-lib.mjs: against a stub registry on
// 127.0.0.1, in a temporary git repository, with npm's commands answered by the test (no npm command that reaches the
// registry or reads a credential runs here). Each refusal prints one line naming its check and publishes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  changelogHeadingProblem,
  DEFAULT_WAIT_SECONDS,
  expectedHeading,
  expectedPackFiles,
  fetchRegistryDocument,
  isFullSha,
  localDate,
  parsePublishArgs,
  readBackProblems,
  registryUrl,
  REGISTRY,
  runPublish,
  smokeRun,
  srcModules,
  waitDelays,
  type PublishDeps,
  type ShResult,
} from '../scripts/publish-lib.mjs';
import { main as portalList } from '../scripts/ckan-portals.mjs';
import { githubStub } from './github.js';
import { at, ROOT } from './root.js';

const NAME = 'civic-ai-tools-mcp';
const VERSION = '0.1.0';
const TODAY = '2026-12-21';
const INTEGRITY = 'sha512-bG9jYWwgcGFjaw==';
const realPkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { bin: Record<string, string>; dependencies: Record<string, string> };

// ---- the stub registry

interface RegistryRequest {
  readonly url: string;
  readonly cacheControl: string | undefined;
}
type Answer = { readonly status: number; readonly body?: string };

interface Registry {
  readonly url: string;
  readonly requests: RegistryRequest[];
  close(): Promise<void>;
}

async function startRegistry(answer: (n: number) => Answer): Promise<Registry> {
  const requests: RegistryRequest[] = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url ?? '', cacheControl: req.headers['cache-control'] });
    const a = answer(requests.length);
    res.writeHead(a.status, { 'content-type': 'application/json' });
    res.end(a.body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const notFound: Answer = { status: 404, body: '{"error":"Not found"}' };
function documentWith(version: string | undefined, over: Record<string, unknown> = {}): Answer {
  const versions =
    version === undefined
      ? {}
      : { [version]: { name: NAME, version, bin: realPkg.bin, dependencies: realPkg.dependencies, dist: { integrity: INTEGRITY }, ...over } };
  return { status: 200, body: JSON.stringify({ name: NAME, versions }) };
}

// ---- the temporary repository

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

const [WEBSITE_COMMIT, OPERATOR_COMMIT, LATER_COMMIT] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
const ON_BRANCH = { [`npstorey/civic-ai-tools-website main ${WEBSITE_COMMIT}`]: 'behind', [`npstorey/ckan-mcp-server pin ${OPERATOR_COMMIT}`]: 'identical' };
/** GitHub, with both branches moved on since the commits the list states, and the source files the same. */
const github = (files: Readonly<Record<string, string>> = {}) => githubStub(ON_BRANCH, { heads: { main: LATER_COMMIT, pin: LATER_COMMIT }, files });

/** The portal list that its script makes from the stub's files. */
const LIST = await (async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'publish-list-'));
  const file = path.join(dir, 'list.json');
  try {
    await portalList(['--website-commit', WEBSITE_COMMIT, '--operator-commit', OPERATOR_COMMIT, '--out', file], () => undefined, github().fetchImpl);
    return { text: readFileSync(file, 'utf8'), sidecar: readFileSync(`${file}.sha256`, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

interface Repo {
  readonly root: string;
  readonly head: string;
  readonly first: string;
}

function makeRepo(changelogHeading = expectedHeading(VERSION, TODAY), list = LIST.text): Repo {
  const root = mkdtempSync(path.join(tmpdir(), 'publish-repo-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.org');
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'src', 'server.ts'), 'export {};\n');
  writeFileSync(path.join(root, '.gitignore'), 'dist/\ndist-test/\nnode_modules/\n');
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: NAME, version: VERSION, bin: realPkg.bin, dependencies: realPkg.dependencies }, null, 2));
  writeFileSync(path.join(root, 'CHANGELOG.md'), '# Changelog\n');
  mkdirSync(path.join(root, 'portals'));
  writeFileSync(path.join(root, 'portals', 'ckan-portals.json'), list);
  writeFileSync(path.join(root, 'portals', 'ckan-portals.json.sha256'), LIST.sidecar);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');
  const first = git(root, 'rev-parse', 'HEAD');
  writeFileSync(path.join(root, 'CHANGELOG.md'), `# Changelog\n\nIntro.\n\n${changelogHeading}\n\n- An entry.\n`);
  git(root, 'commit', '-q', '-am', 'release');
  return { root, head: git(root, 'rev-parse', 'HEAD'), first };
}

// ---- npm, answered by the test

interface NpmCall {
  readonly args: readonly string[];
  readonly inherit: boolean;
}

interface NpmAnswers {
  whoami?: number;
  ci?: number;
  build?: number;
  test?: number;
  publish?: number;
  /** The dry-run pack's file list; the expected list by default. */
  packFiles?: (root: string) => string[];
  packIntegrity?: string;
}

interface Run {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  readonly npm: NpmCall[];
  readonly registry: RegistryRequest[];
  /** The requests for the portal list's sources. */
  readonly sources: string[];
}

const ok = (out = ''): ShResult => ({ code: 0, out, err: '' });

/** Runs the script's lib against `registry` in `repo`, with npm answered by `answers`. `npm install` places a link to
 *  this repository's built package, so the smoke run starts the real server. */
async function runIn(repo: Repo, argv: string[], answers: NpmAnswers, registry: Registry, sources = github()): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const npm: NpmCall[] = [];
  const sh: PublishDeps['sh'] = (command, args, options = {}) => {
    if (command === 'git') {
      const r = spawnSync('git', [...args], { cwd: options.cwd ?? repo.root, encoding: 'utf8' });
      return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
    }
    assert.equal(command, 'npm', `only git and npm run: ${command}`);
    npm.push({ args: [...args], inherit: options.inherit === true });
    const [verb] = args;
    const code = (n: number | undefined): ShResult => ({ code: n ?? 0, out: '', err: n ? `${verb} failed` : '' });
    switch (verb) {
      case 'whoami':
        return answers.whoami ? code(answers.whoami) : ok('someone');
      case 'ci':
        return code(answers.ci);
      case 'run':
        return code(args[1] === 'build' ? answers.build : 0);
      case 'test':
        return code(answers.test);
      case 'publish':
        return code(answers.publish);
      case 'pack': {
        const dest = args.indexOf('--pack-destination');
        const integrity = answers.packIntegrity ?? INTEGRITY;
        if (dest >= 0) {
          const dir = args[dest + 1] ?? '';
          writeFileSync(path.join(dir, `${NAME}-${VERSION}.tgz`), 'not a real tarball');
          return ok(JSON.stringify([{ filename: `${NAME}-${VERSION}.tgz`, integrity }]));
        }
        const files = (answers.packFiles ?? ((root: string) => expectedPackFiles(srcModules(root))))(repo.root);
        return ok(JSON.stringify([{ integrity, files: files.map((p) => ({ path: p })) }]));
      }
      case 'install': {
        const prefix = args[args.indexOf('--prefix') + 1] ?? '';
        mkdirSync(path.join(prefix, 'node_modules'), { recursive: true });
        symlinkSync(ROOT, path.join(prefix, 'node_modules', NAME));
        return ok();
      }
      default:
        return assert.fail(`npm ${args.join(' ')} is not a command the script runs`);
    }
  };
  const code = await runPublish(argv, {
    root: repo.root,
    registry: registry.url,
    sh,
    sleep: async () => undefined,
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    sourceFetch: sources.fetchImpl,
    today: () => TODAY,
  });
  return { code, out, err, npm, registry: registry.requests, sources: sources.urls };
}

async function scenario(
  answer: (n: number) => Answer,
  argv: (repo: Repo) => string[],
  answers: NpmAnswers = {},
  heading?: string,
  { list, sources }: { readonly list?: string; readonly sources?: ReturnType<typeof github> } = {},
): Promise<Run & { readonly repo: Repo }> {
  const repo = makeRepo(heading, list);
  const registry = await startRegistry(answer);
  try {
    return { ...(await runIn(repo, argv(repo), answers, registry, sources)), repo };
  } finally {
    await registry.close();
    rmSync(repo.root, { recursive: true, force: true });
  }
}

const publishes = (r: Run): NpmCall[] => r.npm.filter((c) => c.args[0] === 'publish');

/** A refusal: exit 1, one stderr line naming `check`, nothing published. */
function assertStopped(r: Run, check: string, detail?: RegExp): void {
  assert.equal(r.code, 1, `exit 1: ${r.err.join(' | ')}`);
  assert.equal(r.err.length, 1, `one line: ${r.err.join(' | ')}`);
  const [line = ''] = r.err;
  assert.ok(line.startsWith(`stopped at ${check}: `), line);
  assert.ok(!line.includes('\n'), 'one line');
  if (detail !== undefined) assert.match(line, detail);
  assert.deepEqual(publishes(r), [], 'nothing published');
}

// ---- the arguments

test('publish: the arguments; --wait-seconds defaults to 600, and --help prints the usage', async () => {
  assert.equal(DEFAULT_WAIT_SECONDS, 600);
  assert.deepEqual(parsePublishArgs(['--merged', 'a'.repeat(40)]), { merged: 'a'.repeat(40), dryRun: false, readbackOnly: false, waitSeconds: 600, help: false });
  assert.equal(parsePublishArgs(['--merged', 'x', '--wait-seconds', '30', '--dry-run']).waitSeconds, 30);
  const registry = await startRegistry(() => notFound);
  const repo = makeRepo();
  try {
    const help = await runIn(repo, ['--help'], {}, registry);
    assert.equal(help.code, 0);
    assert.match(help.out.join('\n'), /^Usage: node scripts\/publish\.mjs --merged <40-hex sha> \[--dry-run \| --readback-only\] \[--wait-seconds <n>\]/m);
    for (const argv of [[], ['--bogus'], ['--merged', repo.head, '--dry-run', '--readback-only'], ['--merged', repo.head, '--wait-seconds', 'soon'], ['--merged', repo.head, 'extra']]) {
      const r = await runIn(repo, argv, {}, registry);
      assertStopped(r, 'the arguments');
      assert.deepEqual(r.npm, [], `${argv.join(' ')}: no npm command`);
    }
    assert.equal(registry.requests.length, 0, 'no registry read');
  } finally {
    await registry.close();
    rmSync(repo.root, { recursive: true, force: true });
  }
});

// ---- the tree and the merged commit

test('publish: a tree that is not clean stops the run before anything else', async () => {
  const repo = makeRepo();
  const registry = await startRegistry(() => notFound);
  try {
    writeFileSync(path.join(repo.root, 'stray.txt'), 'x');
    const r = await runIn(repo, ['--merged', repo.head, '--dry-run'], {}, registry);
    assertStopped(r, 'the tree', /not clean/);
    assert.deepEqual(r.npm, []);
    assert.equal(registry.requests.length, 0);
  } finally {
    await registry.close();
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('publish: --merged must be a full 40-hex SHA, and HEAD must be that commit', async () => {
  const short = await scenario(() => notFound, (repo) => ['--merged', repo.head.slice(0, 12)]);
  assertStopped(short, 'the merged commit', /not a full 40-hex SHA/);
  const upper = await scenario(() => notFound, (repo) => ['--merged', repo.head.toUpperCase()]);
  assertStopped(upper, 'the merged commit');
  const other = await scenario(() => notFound, (repo) => ['--merged', repo.first]);
  assertStopped(other, 'the merged commit', /HEAD is [0-9a-f]{40}, not/);
  for (const r of [short, upper, other]) {
    assert.deepEqual(r.npm, []);
    assert.equal(r.registry.length, 0);
  }
});

// ---- the registry read: 404, another status, garbage, a network error

test('publish: a registry answer other than 404 or a package document stops the run', async () => {
  const answers: ReadonlyArray<[string, Answer, RegExp]> = [
    ['500', { status: 500, body: 'oops' }, /answered 500/],
    ['403', { status: 403, body: '{}' }, /answered 403/],
    ['not JSON', { status: 200, body: '<html>a captive portal</html>' }, /not JSON/],
    ['JSON without versions', { status: 200, body: '{"name":"civic-ai-tools-mcp"}' }, /no "versions" object/],
    ['versions not an object', { status: 200, body: '{"versions":[]}' }, /no "versions" object/],
  ];
  for (const [what, answer, detail] of answers) {
    const r = await scenario(() => answer, (repo) => ['--merged', repo.head]);
    assertStopped(r, 'the registry', detail);
    assert.deepEqual(r.npm, [], `${what}: no npm command`);
  }
});

test('publish: a registry that cannot be reached stops the run', async () => {
  const repo = makeRepo();
  const closed = await startRegistry(() => notFound);
  await closed.close();
  try {
    const r = await runIn(repo, ['--merged', repo.head], {}, closed);
    assertStopped(r, 'the registry', /reading civic-ai-tools-mcp from the registry failed/);
    assert.deepEqual(r.npm, []);
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('fetchRegistryDocument: 404 is null; every read sends no-cache and a ?t= query on the given base', async () => {
  const registry = await startRegistry((n) => (n === 1 ? notFound : documentWith(VERSION)));
  try {
    assert.equal(await fetchRegistryDocument(NAME, { registry: registry.url, now: () => 1234 }), null);
    const doc = await fetchRegistryDocument(NAME, { registry: registry.url, now: () => 5678 });
    assert.ok(doc !== null && doc.versions[VERSION] !== undefined);
    assert.deepEqual(registry.requests.map((r) => r.url), [`/${NAME}?t=1234`, `/${NAME}?t=5678`]);
    for (const r of registry.requests) assert.equal(r.cacheControl, 'no-cache');
  } finally {
    await registry.close();
  }
  assert.equal(REGISTRY, 'https://registry.npmjs.org');
  assert.equal(registryUrl(REGISTRY, '@scope/name', 7), 'https://registry.npmjs.org/@scope%2fname?t=7');
});

// ---- the CHANGELOG heading

test('changelogHeadingProblem: the first "## " heading must be exactly "## [<version>] — <today>"', () => {
  assert.equal(expectedHeading('0.1.0', '2026-12-21'), '## [0.1.0] — 2026-12-21');
  const ok1 = '# Changelog\n\n## [0.1.0] — 2026-12-21\n\n## [Unreleased]\n';
  assert.equal(changelogHeadingProblem(ok1, '0.1.0', '2026-12-21'), null);
  assert.equal(changelogHeadingProblem(ok1.replaceAll('\n', '\r\n'), '0.1.0', '2026-12-21'), null);
  for (const bad of [
    '## [Unreleased]\n\n## [0.1.0] — 2026-12-21\n',
    '## 0.1.0 — 2026-12-21\n',
    '## [0.1.0] - 2026-12-21\n',
    '## [0.1.0] – 2026-12-21\n',
    '## [0.1.0] — 2026-12-20\n',
    '## [0.1.1] — 2026-12-21\n',
    '## [0.1.0] — 2026-12-21 \n',
    '# Changelog only\n',
  ]) {
    const problem = changelogHeadingProblem(bad, '0.1.0', '2026-12-21');
    assert.ok(problem !== null, bad);
    assert.match(problem, /not "## \[0\.1\.0\] — 2026-12-21"/);
  }
  assert.match(localDate(new Date(2026, 0, 5, 23, 59)), /^2026-01-05$/);
});

test('publish: for a version not on npm, a CHANGELOG heading that is not today\'s stops the run', async () => {
  for (const heading of ['## [Unreleased]', '## [0.1.0] — 2026-12-20', `## ${VERSION} — ${TODAY}`]) {
    const r = await scenario(() => notFound, (repo) => ['--merged', repo.head], {}, heading);
    assertStopped(r, 'the CHANGELOG heading', /the first heading is/);
    assert.deepEqual(r.npm, [], 'npm whoami is not reached');
  }
});

// ---- the list of CKAN portals

test('publish: a portal list that is not what its script gives for the commits it states stops the run', async () => {
  const edited = LIST.text.replace('Example City', 'Example Town');
  assert.notEqual(edited, LIST.text);
  for (const mode of [[], ['--dry-run']]) {
    const r = await scenario(() => notFound, (repo) => ['--merged', repo.head, ...mode], {}, undefined, { list: edited });
    assertStopped(r, 'the portal list', /portals\/ckan-portals\.json or its sidecar is not what scripts\/ckan-portals\.mjs gives for the commits it states/);
    assert.deepEqual(r.npm, [], 'npm whoami is not reached');
  }
});

test('publish: a source file of the portal list that has changed on its branch since the stated commit stops the run', async () => {
  for (const [file, branch, commit] of [
    ['data/portals/ckan.json', 'main', WEBSITE_COMMIT],
    ['scripts/allowed-domains.txt', 'pin', OPERATOR_COMMIT],
    ['src/portals.json', 'pin', OPERATOR_COMMIT],
  ] as const) {
    const r = await scenario(() => notFound, (repo) => ['--merged', repo.head], {}, undefined, { sources: github({ [`${LATER_COMMIT}/${file}`]: 'changed' }) });
    assertStopped(r, 'the portal list', new RegExp(`${file} has CHANGED on ${branch} of \\S+ since ${commit}.*: refresh the list`));
    assert.deepEqual(r.npm, [], 'npm whoami is not reached');
  }
});

test('publish: portal list sources that cannot be read stop the run', async () => {
  const r = await scenario(() => notFound, (repo) => ['--merged', repo.head], {}, undefined, { sources: githubStub({}) });
  assertStopped(r, 'the portal list', /could not be compared with its sources/);
  assert.deepEqual(r.npm, []);
});

test('publish: the portal list is compared with its sources only for a version that is not on npm', async () => {
  const published = await scenario(() => notFound, (repo) => ['--merged', repo.head, '--dry-run']);
  assert.equal(published.code, 0, published.err.join(' | '));
  assert.ok(published.sources.length > 0);
  assert.match(published.out.join('\n'), /no source file has changed on its branch since/);
  for (const mode of [[], ['--readback-only']]) {
    const r = await scenario(() => documentWith(VERSION), (repo) => ['--merged', repo.head, ...mode], {}, undefined, { list: 'x' });
    assert.equal(r.code, 0, r.err.join(' | '));
    assert.deepEqual(r.sources, []);
  }
});

// ---- whoami, install, build, test, pack

test('publish: npm whoami, npm ci --ignore-scripts, the build and the tests each stop the run when they fail', async () => {
  const whoami = await scenario(() => notFound, (repo) => ['--merged', repo.head], { whoami: 1 });
  assertStopped(whoami, 'npm whoami');
  assert.deepEqual(whoami.npm.map((c) => c.args[0]), ['whoami']);
  for (const [key, cmd] of [['ci', 'npm ci --ignore-scripts'], ['build', 'npm run build'], ['test', 'npm test']] as const) {
    const r = await scenario(() => notFound, (repo) => ['--merged', repo.head], { [key]: 1 });
    assertStopped(r, 'install, build, test', new RegExp(cmd.replaceAll(' ', '\\s')));
  }
});

test('publish: a pack whose file list is not exactly the package\'s list stops the run', async () => {
  const extra = await scenario(() => notFound, (repo) => ['--merged', repo.head], {
    packFiles: (root) => [...expectedPackFiles(srcModules(root)), 'scripts/publish.mjs'],
  });
  assertStopped(extra, 'the pack', /should not ship: scripts\/publish\.mjs/);
  const missing = await scenario(() => notFound, (repo) => ['--merged', repo.head], {
    packFiles: (root) => expectedPackFiles(srcModules(root)).filter((f) => !f.endsWith('.sha256')),
  });
  assertStopped(missing, 'the pack', /missing: inventory\/civic-inventory\.json\.sha256/);
});

// ---- the publish, the wait, the read-back and the smoke run

test('publish: not on npm, it publishes once, waits, reads back, and runs the published package; every read bypasses caches', async () => {
  const r = await scenario((n) => (n <= 3 ? notFound : documentWith(VERSION)), (repo) => ['--merged', repo.head]);
  assert.equal(r.code, 0, r.err.join(' | '));
  assert.deepEqual(r.err, []);
  assert.deepEqual(publishes(r), [{ args: ['publish'], inherit: true }]);
  assert.deepEqual(
    r.npm.map((c) => c.args[0]),
    ['whoami', 'ci', 'run', 'test', 'pack', 'publish', 'install'],
  );
  assert.deepEqual(r.npm.find((c) => c.args[0] === 'ci')?.args, ['ci', '--ignore-scripts']);
  assert.ok(r.registry.length >= 4);
  for (const q of r.registry) {
    assert.match(q.url, new RegExp(`^/${NAME}\\?t=\\d+$`));
    assert.equal(q.cacheControl, 'no-cache');
  }
  const out = r.out.join('\n');
  assert.match(out, /dist\.integrity sha512-bG9jYWwgcGFjaw==/);
  assert.match(out, /the published package starts unmarked and lists the four tools/);
});

test('publish: a read-back whose integrity, dependencies, bin or version differ stops the run', async () => {
  const cases: ReadonlyArray<[Record<string, unknown>, RegExp]> = [
    [{ dist: { integrity: 'sha512-b3RoZXI=' } }, /dist\.integrity sha512-b3RoZXI= is not the local pack's sha512-bG9jYWwgcGFjaw==/],
    [{ dependencies: { ...realPkg.dependencies, extra: '1.0.0' } }, /dependencies/],
    [{ bin: { other: 'dist/server.js' } }, /bin/],
    [{ version: '0.1.1' }, /version 0\.1\.1/],
  ];
  for (const [over, detail] of cases) {
    const r = await scenario((n) => (n <= 2 ? notFound : documentWith(VERSION, over)), (repo) => ['--merged', repo.head]);
    assert.equal(r.code, 1, r.err.join(' | '));
    assert.equal(r.err.length, 1);
    assert.ok(r.err[0]?.startsWith('stopped at the read-back: '), r.err[0]);
    assert.match(r.err[0] ?? '', detail);
    assert.equal(publishes(r).length, 1, 'published once, never again');
  }
});

test('publish: a wait that ends first exits 2 and says to re-run with --readback-only, never to publish again', async () => {
  const r = await scenario(() => notFound, (repo) => ['--merged', repo.head, '--wait-seconds', '30']);
  assert.equal(r.code, 2, r.err.join(' | '));
  assert.equal(r.err.length, 1);
  assert.match(r.err[0] ?? '', /Re-run with --readback-only; do not publish again\./);
  assert.equal(publishes(r).length, 1);
  // One read before the CHANGELOG, one before the publish, then the wait: one read, and one after each delay.
  assert.equal(r.registry.length, 2 + 1 + waitDelays(30).length);
});

test('publish: a failed npm publish says it may still have landed and to re-run', async () => {
  const r = await scenario(() => notFound, (repo) => ['--merged', repo.head], { publish: 1 });
  assert.equal(r.code, 1);
  assert.equal(r.err.length, 1);
  assert.match(r.err[0] ?? '', /^stopped at npm publish: .*may still have landed.*re-run this script/);
});

test('publish: a version already on npm is read back and never published again; its heading is not checked', async () => {
  const r = await scenario(() => documentWith(VERSION), (repo) => ['--merged', repo.head], {}, '## [Unreleased]');
  assert.equal(r.code, 0, r.err.join(' | '));
  assert.deepEqual(publishes(r), []);
  assert.match(r.out.join('\n'), /already on npm/);
});

test('publish: --dry-run publishes with --dry-run, waits for nothing, and runs the local pack', async () => {
  const r = await scenario(() => notFound, (repo) => ['--merged', repo.head, '--dry-run']);
  assert.equal(r.code, 0, r.err.join(' | '));
  assert.deepEqual(publishes(r), [{ args: ['publish', '--dry-run'], inherit: true }]);
  assert.deepEqual(r.npm.map((c) => c.args[0]), ['whoami', 'ci', 'run', 'test', 'pack', 'publish', 'pack', 'install']);
  assert.equal(r.registry.length, 2, 'the two reads before the publish, and no wait');
  const out = r.out.join('\n');
  assert.match(out, /the local pack starts unmarked and lists the four tools/);
  assert.match(out, /dry run: nothing was published\./);
});

test('publish: --readback-only checks no CHANGELOG, runs no whoami and no publish, and reads back', async () => {
  const r = await scenario(() => documentWith(VERSION), (repo) => ['--merged', repo.head, '--readback-only'], {}, '## [Unreleased]');
  assert.equal(r.code, 0, r.err.join(' | '));
  assert.deepEqual(r.npm.map((c) => c.args[0]), ['ci', 'run', 'pack', 'install']);
  const waiting = await scenario(() => notFound, (repo) => ['--merged', repo.head, '--readback-only', '--wait-seconds', '5']);
  assert.equal(waiting.code, 2);
  assert.match(waiting.err[0] ?? '', /do not publish again/);
});

test('readBackProblems: version, dependencies, bin and integrity against package.json and the local pack', () => {
  const manifest = { name: NAME, version: VERSION, bin: realPkg.bin, dependencies: realPkg.dependencies };
  const published = { version: VERSION, bin: { [NAME]: './dist/server.js' }, dependencies: realPkg.dependencies, dist: { integrity: INTEGRITY } };
  assert.deepEqual(readBackProblems(published, manifest, INTEGRITY), []);
  assert.equal(readBackProblems(published, manifest, undefined).length, 1);
  assert.equal(readBackProblems({ ...published, dependencies: {} }, manifest, INTEGRITY).length, 1);
  assert.ok(isFullSha('0'.repeat(40)) && !isFullSha('0'.repeat(39)) && !isFullSha('G'.repeat(40)));
  assert.equal(waitDelays().reduce((a, b) => a + b, 0), 600);
});

// ---- the smoke run

test('smokeRun: the built server starts unmarked and lists exactly the four tools, from a clean directory', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'publish-smoke-'));
  try {
    assert.deepEqual(await smokeRun(at('dist', 'server.js'), { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: dir } }), []);
    const fake = path.join(dir, 'fake.mjs');
    writeFileSync(
      fake,
      [
        "process.stderr.write(\"x startup Inventory a b (canonical hash c) [not the release's default: an inventory file set with --inventory]; router r; Socrata server s.\\n\");",
        "let buf = '';",
        "process.stdin.on('data', (d) => { buf += d; for (const line of buf.split('\\n').slice(0, -1)) { const m = JSON.parse(line); if (m.id === undefined) continue;",
        "  const result = m.method === 'tools/list' ? { tools: [{ name: 'find_source' }, { name: 'describe_source' }, { name: 'load_source' }] } : {};",
        "  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n'); } buf = buf.slice(buf.lastIndexOf('\\n') + 1); });",
      ].join('\n'),
    );
    chmodSync(fake, 0o644);
    const problems = await smokeRun(fake, { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: dir } });
    assert.ok(problems.some((p) => /marked/.test(p)), problems.join(' | '));
    assert.ok(problems.some((p) => /find_source, describe_source, load_source/.test(p)), problems.join(' | '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the script reads no .npmrc, token or credential from the environment, and fixes the registry', () => {
  for (const file of ['publish.mjs', 'publish-lib.mjs']) {
    const text = readFileSync(at('scripts', file), 'utf8');
    const code = text.replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(code, /npmrc|NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/i, file);
    assert.deepEqual([...code.matchAll(/process\.env\b(\.\w+)?/g)].map((m) => m[0]).filter((m) => m !== 'process.env.PATH'), [], `${file}: only PATH is read`);
  }
  assert.match(readFileSync(at('scripts', 'publish.mjs'), 'utf8'), /registry: REGISTRY\b/);
});

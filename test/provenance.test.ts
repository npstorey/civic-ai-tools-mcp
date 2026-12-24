// C3 (P2) and C6 (P3, AC12): the run's provenance, from the built bin over stdio: the startup line on stderr and a
// describe_source result. With defaults, nothing is marked; each of --inventory, --server and --router marks its own
// item, alone and together. P4: the startup line ends with the sentence naming what --allow allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalJson, sha256Hex } from '@typedstandards/civic-typed-router';
import { SETTINGS } from '../dist/words.js';
import { at } from './root.js';

const STATED_HASH = '78457cdb578e8217352d587d8cf3391e547014c91335c0cdca95bf4296bb67c1';
const MARK = /not the release's default/;
const BIN = at('dist', 'server.js');
const routerVersion = (JSON.parse(readFileSync(at('node_modules', '@typedstandards', 'civic-typed-router', 'package.json'), 'utf8')) as {
  version: string;
}).version;
const raw = JSON.parse(readFileSync(at('inventory', 'civic-inventory.json'), 'utf8')) as {
  id: string;
  version: string;
  entries: Array<Record<string, unknown>>;
};

interface Run {
  readonly code: number | null;
  readonly stderr: string;
  readonly replies: ReadonlyMap<number, unknown>;
}

/** Runs the bin, sends `messages` (after the handshake), closes stdin, and collects the replies. */
function run(args: readonly string[], messages: ReadonlyArray<Record<string, unknown>>): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.stdin.on('error', () => undefined);
    const want = messages.filter((m) => 'id' in m).length + 1;
    const replies = new Map<number, unknown>();
    child.stdout.on('data', () => {
      for (const line of stdout.split('\n')) {
        if (line.trim() === '') continue;
        const m = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
        if (typeof m.id === 'number') replies.set(m.id, m.result ?? m.error);
      }
      if (replies.size >= want) child.stdin.end();
    });
    child.on('close', (code) => resolve({ code, stderr, replies }));
    const send = (m: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } } });
    send({ method: 'notifications/initialized' });
    for (const m of messages) send(m);
    setTimeout(() => child.kill(), 15_000).unref();
  });
}

const describeSocrata = { id: 1, method: 'tools/call', params: { name: 'describe_source', arguments: { alias: 'socrata' } } };

/** The startup line's provenance: the line after "startup", less its last sentence, which names what --allow allows
 *  (P4) and is checked here to be none. */
function startupLine(stderr: string): string {
  const line = stderr.split('\n').find((l) => / startup /.test(l));
  assert.ok(line !== undefined, `a startup line on stderr:\n${stderr}`);
  const rest = line.slice(line.indexOf(' startup ') + ' startup '.length);
  const allowed = ` ${SETTINGS.allowed([])}`;
  assert.ok(rest.endsWith(allowed), `the startup line ends by naming what --allow allows: ${rest}`);
  return rest.slice(0, -allowed.length);
}

function describeLastLine(r: Run): string {
  const result = r.replies.get(1) as { content: Array<{ text: string }> };
  const text = result.content[0]?.text ?? '';
  return text.split('\n').at(-1) ?? '';
}

function assertNames(line: string, id: string, version: string, hash: string): void {
  assert.ok(line.includes(`Inventory ${id} ${version} (canonical hash ${hash})`), line);
  assert.ok(line.includes(`router ${routerVersion}`), line);
}

test('C3: with defaults, the startup line and describe_source name id, version, hash and router, unmarked', async () => {
  const r = await run([], [describeSocrata]);
  const startup = startupLine(r.stderr);
  assertNames(startup, raw.id, raw.version, STATED_HASH);
  assert.doesNotMatch(startup, MARK);
  assert.equal(describeLastLine(r), startup);
});

test('C3: with --inventory <a copy with one entry changed>, both mark the inventory and show its own hash', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'civic-ai-tools-mcp-'));
  try {
    const copy = structuredClone(raw);
    const server = copy.entries.find((e) => e.sourceId === 'socrata');
    assert.ok(server);
    server.freshness = `${String(server.freshness)} (a person's own copy)`;
    const file = path.join(dir, 'inventory.json');
    writeFileSync(file, JSON.stringify(copy, null, 2));
    const hash = sha256Hex(canonicalJson(copy));
    assert.notEqual(hash, STATED_HASH);

    for (const args of [['--inventory', file], [`--inventory=${file}`]]) {
      const r = await run(args, [describeSocrata]);
      const startup = startupLine(r.stderr);
      assertNames(startup, copy.id, copy.version, hash);
      const [inventoryPart, routerPart] = startup.split('; router ');
      assert.match(inventoryPart ?? '', MARK, 'the inventory is marked');
      assert.doesNotMatch(routerPart ?? '', MARK, 'the router is not marked');
      assert.equal(describeLastLine(r), startup);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings: an unknown argument or a missing value is refused, never ignored', async () => {
  for (const args of [['--bogus', 'x'], ['--inventory'], ['--inventory', 'a', '--inventory', 'b']]) {
    const r = await run(args, []);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /Usage: civic-ai-tools-mcp/);
  }
});

test('logs: stderr names tools and sizes, never the query or the alias given', async () => {
  const query = 'canary-query-5e1d nyc restaurant inspections';
  const alias = 'canary-alias-9b2c';
  const r = await run([], [
    { id: 1, method: 'tools/call', params: { name: 'find_source', arguments: { query } } },
    { id: 2, method: 'tools/call', params: { name: 'describe_source', arguments: { alias } } },
  ]);
  assert.match(r.stderr, /tool name=find_source /);
  assert.match(r.stderr, /tool name=describe_source /);
  assert.ok(!r.stderr.includes('canary'), r.stderr);
  for (const line of r.stderr.trim().split('\n')) assert.match(line, /^civic-ai-tools-mcp pid=\d+ /);
});

// C6 (AC12): the server address, the inventory file and the router build, each marked when it is not the release's.

const DEFAULT_SERVER = 'https://socrata-mcp.civicaitools.org/mcp';
const OWN_SERVER = 'http://127.0.0.1:9/mcp';
const DEFAULT_CKAN_SERVER = 'https://ckan-mcp.civicaitools.org/mcp';
const OWN_CKAN_SERVER = 'http://127.0.0.1:10/mcp';

interface Parts {
  readonly inventory: string;
  readonly router: string;
  readonly server: string;
  readonly ckanServer: string;
}

/** The provenance line's four items: inventory, router and the two servers. */
function parts(line: string): Parts {
  const m = /^(Inventory .*); (router .*); (Socrata server .*); (CKAN server .*)$/.exec(line);
  assert.ok(m !== null, `four items in: ${line}`);
  return { inventory: m[1] ?? '', router: m[2] ?? '', server: m[3] ?? '', ckanServer: m[4] ?? '' };
}

function describeRuns(r: Run): string {
  const result = r.replies.get(1) as { content: Array<{ text: string }> };
  const line = (result.content[0]?.text ?? '').split('\n').find((l) => l.startsWith('Where it runs:'));
  assert.ok(line !== undefined, 'a "Where it runs" line');
  return line;
}

test('C6: with defaults, the startup line and describe_source name both servers, inventory and router, unmarked', async () => {
  const r = await run([], [describeSocrata]);
  const startup = startupLine(r.stderr);
  const p = parts(startup);
  assert.ok(p.server.startsWith(`Socrata server ${DEFAULT_SERVER}`), p.server);
  assert.equal(p.ckanServer, `CKAN server ${DEFAULT_CKAN_SERVER}.`);
  for (const part of Object.values(p)) assert.doesNotMatch(part, MARK, part);
  assert.equal(describeLastLine(r), startup);
  assert.match(describeRuns(r), /socrata-mcp\.civicaitools\.org/);
});

test('C6: each of --server, --ckan-server, --inventory and --router marks its own item, alone and all together', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'civic-ai-tools-mcp-'));
  try {
    const inventory = path.join(dir, 'inventory.json');
    const copy = structuredClone(raw);
    copy.version = `${copy.version}-own`;
    writeFileSync(inventory, JSON.stringify(copy, null, 2));
    const router = path.join(dir, 'router');
    cpSync(at('node_modules', '@typedstandards', 'civic-typed-router'), router, { recursive: true });

    const cases: ReadonlyArray<{ args: string[]; marked: ReadonlyArray<keyof Parts> }> = [
      { args: ['--server', OWN_SERVER], marked: ['server'] },
      { args: ['--ckan-server', OWN_CKAN_SERVER], marked: ['ckanServer'] },
      { args: ['--inventory', inventory], marked: ['inventory'] },
      { args: ['--router', router], marked: ['router'] },
      { args: [`--server=${OWN_SERVER}`, `--ckan-server=${OWN_CKAN_SERVER}`, '--inventory', inventory, '--router', router], marked: ['inventory', 'router', 'server', 'ckanServer'] },
    ];
    for (const c of cases) {
      const r = await run(c.args, [describeSocrata]);
      assert.equal(r.code, 0, `${c.args.join(' ')}: ${r.stderr}`);
      const startup = startupLine(r.stderr);
      const p = parts(startup);
      for (const key of ['inventory', 'router', 'server', 'ckanServer'] as const) {
        if (c.marked.includes(key)) assert.match(p[key], MARK, `${c.args.join(' ')}: ${key} marked`);
        else assert.doesNotMatch(p[key], MARK, `${c.args.join(' ')}: ${key} not marked`);
      }
      assert.equal(describeLastLine(r), startup, `${c.args.join(' ')}: describe ends with the startup line`);
      if (c.marked.includes('server')) {
        assert.ok(p.server.startsWith(`Socrata server ${OWN_SERVER}`), p.server);
        assert.match(describeRuns(r), /127\.0\.0\.1:9/);
      }
      if (c.marked.includes('ckanServer')) assert.ok(p.ckanServer.startsWith(`CKAN server ${OWN_CKAN_SERVER}`), p.ckanServer);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('C6: a server address that is not a usable one is refused, never ignored', async () => {
  for (const args of [
    ['--server', 'not a url'],
    ['--server', 'ftp://example.org/mcp'],
    ['--server', 'http://example.org/mcp'],
    ['--server', 'https://someone:secret@example.org/mcp'],
    ['--server'],
    ['--server', 'https://a.example/mcp', '--server', 'https://b.example/mcp'],
    ['--router', path.join(tmpdir(), 'no-such-router-build-here')],
  ]) {
    const r = await run(args, []);
    assert.equal(r.code, 2, args.join(' '));
    assert.ok(!r.stderr.includes('secret'), 'a refused address is not echoed with its credential');
  }
});

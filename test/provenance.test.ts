// C3: the run's provenance, from the built bin over stdio: the startup line on stderr and a describe_source
// result. With defaults, nothing is marked; with --inventory, the inventory is marked and its own hash shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalJson, sha256Hex } from '@typedstandards/civic-typed-router';
import { at } from './root.js';

const STATED_HASH = '46c80c9a71c58559b4f390b5894f20f259155614bcb8d0f3e71345db30017934';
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

function startupLine(stderr: string): string {
  const line = stderr.split('\n').find((l) => / startup /.test(l));
  assert.ok(line !== undefined, `a startup line on stderr:\n${stderr}`);
  return line.slice(line.indexOf(' startup ') + ' startup '.length);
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
  for (const args of [['--server', 'x'], ['--inventory'], ['--inventory', 'a', '--inventory', 'b']]) {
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

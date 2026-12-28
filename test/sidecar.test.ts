// D7: with the package's own inventory, the server checks at startup that the file's canonical hash is the one its
// .sha256 sidecar states, and refuses to start, with one stderr line and nothing sent, when it is not. An inventory
// file set with --inventory is not checked against the package's sidecar; it is marked instead (AC12). The list of CKAN
// portals is checked the same way, by the sha256 of its bytes, with either inventory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { at } from './root.js';

const MARK = /not the release's default/;

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** A copy of the package as it ships (dist/, package.json, the inventory and the portal list with their sidecars), its dependencies linked. */
function copyPackage(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'civic-ai-tools-mcp-pkg-'));
  for (const part of ['dist', 'package.json', 'inventory', 'portals']) cpSync(at(part), path.join(dir, part), { recursive: true });
  symlinkSync(at('node_modules'), path.join(dir, 'node_modules'));
  return dir;
}

/** Starts the copy's bin, sends initialize and tools/list, and closes its input once answered. */
function run(dir: string, args: readonly string[] = []): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(dir, 'dist', 'server.js'), ...args], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
      if (stdout.includes('"id":2')) child.stdin.end();
    });
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.stdin.on('error', () => undefined);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    const send = (m: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list', params: {} });
    setTimeout(() => child.kill(), 15_000).unref();
  });
}

function assertStarts(r: Run, what: string): void {
  assert.equal(r.code, 0, `${what}: ${r.stderr}`);
  assert.match(r.stderr, / startup Inventory /, what);
  assert.match(r.stdout, /"find_source"/, what);
}

/** A refusal: a non-zero exit, one stderr line naming the sidecar, nothing on stdout. */
function assertRefused(r: Run, what: string): void {
  assert.notEqual(r.code, 0, `${what}: a non-zero exit`);
  assert.equal(r.stdout, '', `${what}: nothing on stdout`);
  const lines = r.stderr.trim().split('\n');
  assert.equal(lines.length, 1, `${what}: one line: ${r.stderr}`);
  assert.match(lines[0] ?? '', /sidecar/, what);
  assert.doesNotMatch(r.stderr, / startup /, `${what}: no startup line`);
}

const inventoryOf = (dir: string) => path.join(dir, 'inventory', 'civic-inventory.json');
const sidecarOf = (dir: string) => `${inventoryOf(dir)}.sha256`;

test('D7: the unaltered package starts; a copy written with other spacing (same canonical hash) starts too', async () => {
  const dir = copyPackage();
  try {
    const r = await run(dir);
    assertStarts(r, 'unaltered');
    assert.doesNotMatch(r.stderr, MARK);
    writeFileSync(inventoryOf(dir), JSON.stringify(JSON.parse(readFileSync(inventoryOf(dir), 'utf8'))));
    assertStarts(await run(dir), 'respaced');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('D7: an altered inventory, an altered sidecar or a missing sidecar refuses to start, with one line', async () => {
  const alterations: ReadonlyArray<[string, (dir: string) => void]> = [
    [
      'an entry changed',
      (dir) => {
        const doc = JSON.parse(readFileSync(inventoryOf(dir), 'utf8')) as { entries: Array<Record<string, unknown>> };
        const first = doc.entries[0];
        assert.ok(first);
        first.freshness = `${String(first.freshness)} (altered)`;
        writeFileSync(inventoryOf(dir), JSON.stringify(doc, null, 2));
      },
    ],
    ['the sidecar changed', (dir) => writeFileSync(sidecarOf(dir), `${'0'.repeat(64)}\n`)],
    ['the sidecar emptied', (dir) => writeFileSync(sidecarOf(dir), '')],
    ['the sidecar removed', (dir) => unlinkSync(sidecarOf(dir))],
  ];
  for (const [what, alter] of alterations) {
    const dir = copyPackage();
    try {
      alter(dir);
      assertRefused(await run(dir), what);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('D7: an --inventory file of a person\'s own is not checked against the package\'s sidecar; it is marked', async () => {
  const dir = copyPackage();
  try {
    writeFileSync(sidecarOf(dir), `${'0'.repeat(64)}\n`);
    const own = path.join(dir, 'own-inventory.json');
    const doc = JSON.parse(readFileSync(at('inventory', 'civic-inventory.json'), 'utf8')) as { version: string };
    doc.version = `${doc.version}-own`;
    writeFileSync(own, JSON.stringify(doc));
    const r = await run(dir, ['--inventory', own]);
    assertStarts(r, '--inventory');
    assert.match(r.stderr, MARK);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portal list: an altered or unreadable list, or its sidecar, refuses to start, with one line that names the list and not the inventory', async () => {
  const list = (dir: string) => path.join(dir, 'portals', 'ckan-portals.json');
  const sidecar = (dir: string) => `${list(dir)}.sha256`;
  const good = readFileSync(at('portals', 'ckan-portals.json'));
  const hashOf = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  const NAME = 'portals/ckan-portals.json.sha256';
  const LIST = 'The list of CKAN portals this package carries';
  const END = 'The server did not start, and sent nothing.';
  const mismatch = (hash: string, stated: string) => `${LIST} does not match its sidecar ${NAME}: its hash is ${hash}, and the sidecar states ${stated}. ${END}`;
  const badAddress = JSON.stringify({ date: '2001-02-03', portals: [{ name: 'A', address: 'nowhere', country: 'Canada', level: 'local', owner: 'B' }] });
  const cases: ReadonlyArray<readonly [string, (dir: string) => void, string | RegExp]> = [
    ['a byte added', (dir) => writeFileSync(list(dir), Buffer.concat([good, Buffer.from('\n')])), mismatch(hashOf(Buffer.concat([good, Buffer.from('\n')])), hashOf(good))],
    ['the sidecar emptied', (dir) => writeFileSync(sidecar(dir), ''), mismatch(hashOf(good), 'nothing')],
    ['the sidecar removed', (dir) => unlinkSync(sidecar(dir)), `The sidecar ${NAME} of the list of CKAN portals this package carries could not be read (ENOENT). ${END}`],
    ['the list removed', (dir) => unlinkSync(list(dir)), /^The list of CKAN portals this package carries could not be loaded: ENOENT/],
    [
      'an address that is none',
      (dir) => {
        writeFileSync(list(dir), badAddress);
        writeFileSync(sidecar(dir), hashOf(badAddress));
      },
      `${LIST} could not be loaded: the address of portal 1 is not a plain http or https address`,
    ],
  ];
  for (const [what, alter, message] of cases) {
    const dir = copyPackage();
    try {
      alter(dir);
      const r = await run(dir);
      assert.equal(r.code, 2, `${what}: ${r.stderr}`);
      assert.equal(r.stdout, '', what);
      const line = r.stderr.replace(/\n$/, '').replace(/^civic-ai-tools-mcp: /, '');
      if (typeof message === 'string') assert.equal(line, message, what);
      else assert.match(line, message, what);
      assert.ok(!line.includes('\n'), what);
      assert.doesNotMatch(line, /inventory/i, what);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

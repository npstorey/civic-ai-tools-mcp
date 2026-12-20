// P5 C5 (a): the run's request count in the log, names and counts only, so a live test reads its request budget from
// stderr. When the process ends, one line gives the total of requests sent to the Socrata server and the count per
// JSON-RPC method name; the total equals what the local stub received and the per-method counts sum to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { at } from './root.js';
import { startStub } from './stub.js';

const BIN = at('dist', 'server.js');
const PACK = 'data_cityofnewyork_us';
const TOTALS = /^civic-ai-tools-mcp pid=\d+ requests total=(\d+)((?: rpc\.[a-z/]+=\d+)*)$/;

/** Runs the bin with `args`, makes the tool calls in order, closes stdin and returns stderr once the process ends. */
function run(args: readonly string[], calls: ReadonlyArray<Record<string, unknown>>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const waiting = new Map<number, () => void>();
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
      const lines = stdout.split('\n');
      stdout = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() === '') continue;
        const m = JSON.parse(line) as { id?: number };
        if (typeof m.id === 'number') waiting.get(m.id)?.();
      }
    });
    child.on('error', reject);
    child.stdin.on('error', () => undefined);
    const killer = setTimeout(() => child.kill(), 30_000);
    child.on('close', () => {
      clearTimeout(killer);
      resolve(stderr);
    });
    const request = (id: number, method: string, params: Record<string, unknown>): Promise<void> =>
      new Promise((res) => {
        waiting.set(id, res);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });
    void (async () => {
      await request(0, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      let id = 0;
      for (const params of calls) await request((id += 1), 'tools/call', params);
      child.stdin.end();
    })().catch(reject);
  });
}

function totals(stderr: string): { total: number; perRpc: Map<string, number> } {
  const lines = stderr.trim().split('\n').filter((l) => / requests /.test(l));
  assert.equal(lines.length, 1, `one request-count line:\n${stderr}`);
  const m = TOTALS.exec(lines[0] ?? '');
  assert.ok(m !== null, `the line holds fixed names and numbers only: ${lines[0] ?? ''}`);
  const perRpc = new Map<string, number>();
  for (const [, name, n] of (m[2] ?? '').matchAll(/ rpc\.([a-z/]+)=(\d+)/g)) perRpc.set(name ?? '', Number(n));
  return { total: Number(m[1]), perRpc };
}

test('P5 C5a: after a session of k requests, the log reports k, and the per-method counts sum to k', async () => {
  const stub = await startStub();
  try {
    const stderr = await run(
      ['--server', stub.url, '--allow', PACK],
      [
        { name: 'load_source', arguments: { alias: PACK } },
        { name: 'call_tool', arguments: { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } } },
        { name: 'call_tool', arguments: { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } } },
      ],
    );
    const k = stub.requests.length;
    assert.ok(k >= 6, `the stub received the session's requests: ${k}`);
    const { total, perRpc } = totals(stderr);
    assert.equal(total, k, 'the total equals the requests the stub received');
    assert.equal([...perRpc.values()].reduce((a, b) => a + b, 0), k, 'the per-method counts sum to the total');
    assert.equal(perRpc.get('tools/call'), stub.count('tools/call'));
    assert.equal(perRpc.get('initialize'), stub.count('initialize'));
    assert.equal(perRpc.get('prompts/get'), stub.count('prompts/get'));
    // Each request's own line numbers it; the last number equals the total.
    const numbers = [...stderr.matchAll(/ upstream .* n=(\d+) /g)].map((m) => Number(m[1]));
    assert.equal(Math.max(...numbers), total);
  } finally {
    await stub.close();
  }
});

test('P5 C5a: a session that sends nothing reports a total of zero', async () => {
  const stderr = await run([], [{ name: 'find_source', arguments: { query: 'chicago building permits' } }]);
  const { total, perRpc } = totals(stderr);
  assert.equal(total, 0);
  assert.equal(perRpc.size, 0);
});

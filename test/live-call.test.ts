// scripts/live-call.mjs, the owner's one live call, run here only against the local recording stub on 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { at } from './root.js';
import { FIXTURE, rowsResult, startStub, type StubOptions } from './stub.js';

const SCRIPT = at('scripts', 'live-call.mjs');
const ROWS = [
  { camis: '40000001', dba: 'ONE', boro: 'Queens', grade: 'A' },
  { camis: '40000002', dba: 'TWO', boro: 'Bronx', grade: 'B' },
  { camis: '40000003', dba: 'THREE', boro: 'Brooklyn', grade: 'A' },
];

function run(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { timeout: 20_000 }, (err, stdout, stderr) => {
      const code = err === null ? 0 : typeof err.code === 'number' ? err.code : 1;
      resolve({ code, stdout, stderr });
    });
  });
}

async function withStub<T>(options: StubOptions, f: (url: string, stub: Awaited<ReturnType<typeof startStub>>) => Promise<T>): Promise<T> {
  const stub = await startStub(options);
  try {
    return await f(stub.url, stub);
  } finally {
    await stub.close();
  }
}

test('live-call: the script exists and names the default server and the one call it makes', () => {
  assert.ok(existsSync(SCRIPT), 'scripts/live-call.mjs');
  const text = readFileSync(SCRIPT, 'utf8');
  assert.match(text, /43nn-pn8j/);
  assert.match(text, /camis,dba,boro,grade/);
  assert.match(text, /data_cityofnewyork_us__get_data/);
});

test('live-call: one handshake, tools/list, the pins check, one pack call with the portal omitted, 3 rows, the session ended', async () => {
  await withStub({ call: () => ({ kind: 'result', result: rowsResult(ROWS) }) }, async (url, stub) => {
    const { code, stdout, stderr } = await run(['--server', url]);
    assert.equal(code, 0, stdout + stderr);
    assert.deepEqual(
      stub.requests.map((r) => `${r.method} ${r.rpc}`),
      ['POST initialize', 'POST notifications/initialized', 'POST tools/list', 'POST tools/call', 'DELETE -'],
    );
    const call = stub.requests.find((r) => r.rpc === 'tools/call');
    assert.deepEqual(call?.params, {
      name: 'get_data',
      arguments: { type: 'query', dataset_id: '43nn-pn8j', select: 'camis,dba,boro,grade', limit: 3, portal: 'data.cityofnewyork.us' },
    });
    assert.match(stdout, /^POST initialize 200 \d+ ms$/m);
    assert.match(stdout, /^POST notifications\/initialized 202 \d+ ms$/m);
    assert.match(stdout, /^POST tools\/list 200 \d+ ms$/m);
    assert.match(stdout, /^POST tools\/call 200 \d+ ms$/m);
    assert.match(stdout, /^DELETE none 200 \d+ ms$/m);
    assert.match(stdout, /^pins: the server matches\.$/m);
    assert.match(stdout, /^rows: 3$/m);
    assert.match(stdout, /^total: 5 requests, \d+ ms$/m);
    assert.match(stdout, new RegExp(`Socrata server ${url.replaceAll('.', '\\.')}`));
  });
});

test('live-call: a server that differs from the pins gets no tools/call; the session is still ended; exit 1', async () => {
  const tools = structuredClone(FIXTURE.tools) as Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
  const first = tools[0];
  assert.ok(first);
  first.inputSchema.properties.extra = { type: 'string' };
  await withStub({ tools }, async (url, stub) => {
    const { code, stdout } = await run(['--server', url]);
    assert.equal(code, 1);
    assert.match(stdout, /differs from the server this source was checked against/);
    assert.equal(stub.count('tools/call'), 0);
    assert.equal(stub.count('-', 'DELETE'), 1);
  });
});

test('live-call: it refuses a budget over 8 requests, and stops unsent at a smaller one', async () => {
  await withStub({}, async (url, stub) => {
    const over = await run(['--server', url, '--budget', '9']);
    assert.equal(over.code, 2);
    assert.match(over.stderr, /at most 8 requests/);
    assert.equal(stub.requests.length, 0);
    const small = await run(['--server', url, '--budget', '3']);
    assert.equal(small.code, 1);
    assert.equal(stub.requests.length, 3, 'nothing past the budget is sent');
    assert.match(small.stdout, /^total: 3 requests, \d+ ms$/m);
  });
});

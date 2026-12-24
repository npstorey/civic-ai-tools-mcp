// C4: the client's behaviour, against a local recording stub on 127.0.0.1: the in-flight cap, a 429 with no retry,
// the session's end on close() and at process exit, the client's name, the time limit, the streams it opens and the
// connection opened at first need.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CALL_TIME_LIMIT_MS, ClientError, MAX_IN_FLIGHT, REFUSAL_MESSAGE_MAX_CHARS, ServerClient, retryAfterSeconds } from '../dist/client.js';
import { clientWords } from '../dist/words.js';
import { at } from './root.js';
import { rowsResult, SESSION_ID, startStub, type Stub } from './stub.js';

const CLIENT = clientWords('socrata');

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };

function clientFor(stub: Stub, extra: Partial<ConstructorParameters<typeof ServerClient>[0]> = {}): ServerClient {
  return new ServerClient({ endpoint: new URL(stub.url), name: pkg.name, version: pkg.version, ...extra });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function failureOf(p: Promise<unknown>): Promise<ClientError> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof ClientError, `a ClientError, not ${String(err)}`);
    return err;
  }
  assert.fail('the call was expected to fail');
}

test('C4: constructing the client sends nothing; the first call opens one connection, with a 2025-era handshake and no other stream', async () => {
  const stub = await startStub();
  try {
    const client = clientFor(stub);
    await sleep(50);
    assert.equal(stub.requests.length, 0, 'nothing at construction');
    await client.callTool('get_data', { type: 'query' });
    await client.callTool('get_data', { type: 'query' });
    await client.close();
    assert.deepEqual(
      stub.requests.map((r) => `${r.method} ${r.rpc}`),
      ['POST initialize', 'POST notifications/initialized', 'POST tools/list', 'POST tools/call', 'POST tools/call', 'DELETE -'],
    );
    const init = stub.requests[0]?.params;
    assert.match(String(init?.protocolVersion), /^2025-/, 'a 2025-era protocol version');
    assert.equal(stub.count('-', 'GET'), 0, 'no standalone notification stream');
    assert.equal(client.requestCount, 6);
  } finally {
    await stub.close();
  }
});

test('C4 (d): clientInfo and every User-Agent name this package and its version', async () => {
  const stub = await startStub();
  try {
    const client = clientFor(stub);
    await client.callTool('get_data', {});
    await client.close();
    const info = stub.requests[0]?.params?.clientInfo as { name?: string; version?: string } | undefined;
    assert.deepEqual({ name: info?.name, version: info?.version }, { name: pkg.name, version: pkg.version });
    for (const r of stub.requests) assert.equal(r.userAgent, `${pkg.name}/${pkg.version}`, `${r.method} ${r.rpc}`);
  } finally {
    await stub.close();
  }
});

test('C4 (a): with 10 calls started at once, the stub never holds more than 4 open', async () => {
  const stub = await startStub({ call: () => ({ kind: 'result', result: rowsResult([{ n: 1 }]), delayMs: 60, sse: true }) });
  try {
    assert.equal(MAX_IN_FLIGHT, 4);
    const client = clientFor(stub);
    const results = await Promise.all(Array.from({ length: 10 }, () => client.callTool('get_data', {})));
    await client.close();
    assert.equal(results.length, 10);
    assert.equal(stub.count('tools/call'), 10);
    assert.ok(stub.maxOpen() <= 4, `at most 4 open, saw ${stub.maxOpen()}`);
    assert.equal(stub.maxOpen(), 4, 'the cap is reached, so the calls do run side by side');
  } finally {
    await stub.close();
  }
});

test('C4 (b): a 429 becomes the plain sentence, with exactly one request and no retry', async () => {
  for (const [headers, seconds] of [[{ 'retry-after': '30' }, 30], [{}, undefined]] as const) {
    const stub = await startStub({ call: () => ({ kind: 'status', status: 429, headers }) });
    try {
      const client = clientFor(stub);
      const err = await failureOf(client.callTool('get_data', {}));
      await sleep(300);
      assert.equal(err.failure, 'busy');
      assert.equal(err.sentence, CLIENT.busy(seconds));
      assert.match(err.sentence, /asked for fewer requests/);
      if (seconds !== undefined) assert.match(err.sentence, /wait 30 seconds/);
      assert.equal(stub.count('tools/call'), 1, 'one tools/call, not sent again');
      await client.close();
      assert.equal(stub.requests.filter((r) => r.rpc === 'tools/call').length, 1);
    } finally {
      await stub.close();
    }
  }
});

test('C4 (b): Retry-After is read as seconds or as an HTTP date', () => {
  assert.equal(retryAfterSeconds('120'), 120);
  assert.equal(retryAfterSeconds(null), undefined);
  assert.equal(retryAfterSeconds('soon'), undefined);
  const now = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(retryAfterSeconds('Sun, 20 Dec 2026 12:01:00 GMT', now), 60);
});

test('C4 (c): close() ends the session at the server: a DELETE with the session id', async () => {
  const stub = await startStub();
  try {
    const client = clientFor(stub);
    await client.callTool('get_data', {});
    await client.close();
    await client.close();
    const deletes = stub.requests.filter((r) => r.method === 'DELETE');
    assert.equal(deletes.length, 1, 'one DELETE, however often close() is called');
    assert.equal(deletes[0]?.sessionId, SESSION_ID);
  } finally {
    await stub.close();
  }
});

test('C4 (c): close() before any call sends nothing', async () => {
  const stub = await startStub();
  try {
    const client = clientFor(stub);
    await client.close();
    assert.equal(stub.requests.length, 0);
  } finally {
    await stub.close();
  }
});

/** Starts the exit harness (the client and its exit wiring in a process of its own) and waits for its session. */
function harness(stub: Stub): Promise<{ child: ReturnType<typeof spawn>; exited: Promise<number | null> }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [at('dist-test', 'fixtures', 'exit-harness.js'), stub.url], { stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = new Promise<number | null>((r) => child.on('close', (code) => r(code)));
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      out += d;
      if (out.includes('ready\n')) resolve({ child, exited });
    });
    child.on('error', reject);
    setTimeout(() => {
      child.kill();
      reject(new Error(`harness not ready: ${out}`));
    }, 10_000).unref();
  });
}

test('C4 (c): when the process stdin closes, or on SIGTERM or SIGINT, the session is ended at the server', async () => {
  for (const how of ['stdin', 'SIGTERM', 'SIGINT'] as const) {
    const stub = await startStub();
    try {
      const { child, exited } = await harness(stub);
      assert.equal(stub.count('-', 'DELETE'), 0, `${how}: no DELETE before the end`);
      if (how === 'stdin') child.stdin?.end();
      else child.kill(how);
      await exited;
      const deletes = stub.requests.filter((r) => r.method === 'DELETE');
      assert.equal(deletes.length, 1, `${how}: one DELETE`);
      assert.equal(deletes[0]?.sessionId, SESSION_ID, `${how}: the session's id`);
    } finally {
      await stub.close();
    }
  }
});

test('C4 (e): a stub that never answers yields the time-limit sentence; the call is not sent again', async () => {
  assert.equal(CALL_TIME_LIMIT_MS, 45_000, 'the release limit, longer than the server budget of 40 s');
  const stub = await startStub({ call: () => ({ kind: 'silent' }) });
  try {
    const client = clientFor(stub, { timeLimitMs: 300 });
    const started = Date.now();
    const err = await failureOf(client.callTool('get_data', {}));
    const took = Date.now() - started;
    assert.equal(err.failure, 'time-limit');
    assert.equal(err.sentence, CLIENT.timeLimit(1));
    assert.ok(took < 2_000, `stopped near its limit, took ${took} ms`);
    await sleep(200);
    assert.equal(stub.count('tools/call'), 1);
    assert.equal(stub.count('notifications/cancelled'), 0, 'nothing more is sent for the stopped call');
    await client.close();
  } finally {
    await stub.close();
  }
});

test('C4: a request budget refuses requests past it, unsent', async () => {
  const stub = await startStub();
  try {
    const client = clientFor(stub, { maxRequests: 4 });
    await client.callTool('get_data', {});
    const err = await failureOf(client.callTool('get_data', {}));
    assert.equal(err.failure, 'budget');
    assert.equal(stub.requests.length, 4);
    await client.close();
    assert.equal(stub.requests.length, 4, 'not even the session end is sent past the budget');
  } finally {
    await stub.close();
  }
});

test('C4: the stdio server opens no connection at startup, and its end sends nothing when no session was opened', async () => {
  const stub = await startStub();
  try {
    const child = spawn(process.execPath, [at('dist', 'server.js'), '--server', stub.url], { stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = new Promise<number | null>((r) => child.on('close', (code) => r(code)));
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    const send = (m: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } } });
    send({ method: 'notifications/initialized' });
    send({ id: 1, method: 'tools/list' });
    send({ id: 2, method: 'tools/call', params: { name: 'describe_source', arguments: { alias: 'data_cityofnewyork_us' } } });
    while (!stdout.includes('"id":2')) await sleep(20);
    child.stdin.end();
    assert.equal(await exited, 0);
    assert.equal(stub.requests.length, 0);
  } finally {
    await stub.close();
  }
});

test('C4 (e): a server that never answers the handshake yields the time-limit sentence, one request', async () => {
  const sockets = new Set<import('node:net').Socket>();
  let seen = 0;
  const server = createServer(() => {
    seen += 1;
  });
  server.on('connection', (s) => sockets.add(s));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  const client = new ServerClient({ endpoint: new URL(`http://127.0.0.1:${port}/mcp`), name: 'n', version: 'v', timeLimitMs: 300 });
  try {
    const started = performance.now();
    await assert.rejects(client.firstContact(), (err: unknown) => err instanceof ClientError && err.failure === 'time-limit' && err.sentence === CLIENT.timeLimit(1));
    assert.ok(performance.now() - started < 2_000);
    assert.equal(seen, 1);
  } finally {
    await client.close();
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

/** A refusal's message as the server sends it: a reason the model can act on. */
const REFUSAL = "Invalid params: no column named 'grade_date' in dataset 43nn-pn8j.";

test('C4 (f): a JSON-RPC error on HTTP 200 is the server\'s refusal, with its message, and the call is not sent again', async () => {
  const stub = await startStub({ call: () => ({ kind: 'error', code: -32602, message: REFUSAL }) });
  try {
    const client = clientFor(stub);
    const err = await failureOf(client.callTool('get_data', { type: 'query' }));
    await client.close();
    assert.equal(String(err.failure), 'refused');
    assert.equal(err.sentence, CLIENT.refused(REFUSAL));
    assert.ok(err.sentence.startsWith(`The Socrata server refused the call: ${REFUSAL}`), err.sentence);
    assert.match(err.sentence, /not sent again\.$/);
    assert.doesNotMatch(err.sentence, /could not be reached/);
    assert.equal(stub.count('tools/call'), 1, 'one tools/call, not sent again');
  } finally {
    await stub.close();
  }
});

test('C4 (f): a refusal\'s message is cut to a fixed length and has no control characters', async () => {
  const long = `bad\u0007 value\u001b[31m in\r\nwhere\u0000 ${'x'.repeat(5000)}\u009b`;
  const stub = await startStub({ call: () => ({ kind: 'error', code: -32602, message: long }) });
  try {
    const client = clientFor(stub);
    const err = await failureOf(client.callTool('get_data', { type: 'query' }));
    await client.close();
    assert.equal(String(err.failure), 'refused');
    assert.ok(err.sentence.startsWith('The Socrata server refused the call: bad value [31m in where '), err.sentence.slice(0, 120));
    const message = err.sentence.slice('The Socrata server refused the call: '.length, err.sentence.indexOf(' The call has no result'));
    assert.ok(message.length <= REFUSAL_MESSAGE_MAX_CHARS + 1, `the message is cut to ${REFUSAL_MESSAGE_MAX_CHARS}: ${message.length}`);
    assert.ok(message.endsWith('x…'), message.slice(-20));
    assert.doesNotMatch(err.sentence, /[\u0000-\u001f\u007f-\u009f]/, 'no control character');
    assert.ok(err.sentence.length < 1000, `cut: ${err.sentence.length} characters`);
    assert.match(err.sentence, /not sent again\.$/);
  } finally {
    await stub.close();
  }
});

test('C4 (f): HTTP 4xx and 5xx keep their own sentence, with or without a JSON-RPC error body', async () => {
  for (const reply of [
    { kind: 'status', status: 400 },
    { kind: 'status', status: 500 },
    { kind: 'error', code: -32602, message: REFUSAL, status: 400 },
    { kind: 'error', code: -32603, message: REFUSAL, status: 503 },
  ] as const) {
    const stub = await startStub({ call: () => reply });
    try {
      const client = clientFor(stub);
      const err = await failureOf(client.callTool('get_data', { type: 'query' }));
      await client.close();
      assert.equal(err.failure, 'http', JSON.stringify(reply));
      assert.equal(err.sentence, CLIENT.http(reply.status));
    } finally {
      await stub.close();
    }
  }
});

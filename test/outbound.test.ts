// C2: a session of list, find (with a portal search) and describe opens no connection and makes no request. Every outbound path is
// wrapped and counted before the server is imported; a control then shows that each wrapper counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const counts = new Map<string, number>();
const bump = (name: string): void => {
  counts.set(name, (counts.get(name) ?? 0) + 1);
};

function wrap<T extends object, K extends keyof T & string>(owner: T, key: K, label: string): void {
  const original = owner[key];
  assert.equal(typeof original, 'function', label);
  const fn = original as unknown as (...args: unknown[]) => unknown;
  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    bump(label);
    return fn.apply(this, args);
  };
  Object.defineProperty(owner, key, { value: wrapped, writable: true, configurable: true });
}

wrap(globalThis, 'fetch', 'fetch');
wrap(net, 'connect', 'net.connect');
wrap(net, 'createConnection', 'net.createConnection');
wrap(net.Socket.prototype, 'connect', 'net.Socket#connect');
wrap(tls, 'connect', 'tls.connect');
wrap(http, 'request', 'http.request');
wrap(http, 'get', 'http.get');
wrap(https, 'request', 'https.request');
wrap(https, 'get', 'https.get');
syncBuiltinESMExports();

const total = (): number => [...counts.values()].reduce((a, b) => a + b, 0);

test('C2: list, find and describe count zero outbound requests', async () => {
  const { openSession, callText } = await import('./session.js');
  const s = await openSession();
  await s.request('tools/list');
  await callText(s, 'find_source', { query: 'nyc restaurant inspections' });
  await callText(s, 'find_source', { query: 'chicago building permits' });
  const portals = await callText(s, 'find_source', { query: 'Toronto transit data' });
  assert.match(portals, /https:\/\/open\.toronto\.ca/, 'the session holds a portal search');
  await callText(s, 'describe_source', { alias: 'socrata' });
  await callText(s, 'describe_source', { alias: 'data_cityofnewyork_us' });
  await callText(s, 'describe_source', { alias: 'not_an_alias' });
  await s.close();
  assert.deepEqual(Object.fromEntries(counts), {});
  assert.equal(total(), 0);
});

test('C2 control: each wrapper counts, with no network reached', async () => {
  // A data: URL and a socket path that does not exist: counted, and nothing leaves the machine.
  await fetch('data:text/plain,x');
  const nowhere = '/nonexistent-civic-ai-tools-mcp-test/socket';
  const settle = (e: { once(ev: 'error' | 'close', f: () => void): unknown }) =>
    new Promise<void>((resolve) => {
      e.once('error', () => resolve());
      e.once('close', () => resolve());
    });
  const s = net.connect({ path: nowhere });
  await settle(s);
  const r1 = http.request({ socketPath: nowhere });
  const p1 = settle(r1);
  r1.end();
  await p1;
  const r2 = https.request({ socketPath: nowhere });
  const p2 = settle(r2);
  r2.end();
  await p2;
  for (const label of ['fetch', 'net.connect', 'net.Socket#connect', 'http.request', 'https.request']) {
    assert.ok((counts.get(label) ?? 0) >= 1, `${label} counted`);
  }
});

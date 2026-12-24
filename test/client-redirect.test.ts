// A request goes only to the address the client is set to. A redirect is followed nowhere: not to another path, another
// port or another scheme, and nothing of the request reaches the place it names. Local listeners on 127.0.0.1 only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { ClientError, ServerClient } from '../dist/client.js';
import type { ServerKind } from '../dist/servers.js';
import { SERVER_NAME } from '../dist/words.js';
import { startStub, type RawReply } from './stub.js';

const answerRedirect = (kind: ServerKind): string =>
  `The ${SERVER_NAME[kind]} answered with a redirect, and this client sends requests only to the address it is set to, so the redirect was not followed: the call has no result, and it was not sent again.`;
const contactRedirect = (kind: ServerKind): string =>
  `The ${SERVER_NAME[kind]} answered with a redirect while this client was opening the connection, and this client sends requests only to the address it is set to, so the call was not sent.`;

const redirect = (status: number, location: string): RawReply => ({ status, headers: { location }, body: () => '' });

/** A listener that counts connections and the bytes they carry. */
async function listener(): Promise<{ port: number; connections: () => number; close: () => Promise<void> }> {
  let connections = 0;
  const server = net.createServer((socket) => {
    connections += 1;
    socket.on('error', () => undefined);
    socket.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { port: (server.address() as net.AddressInfo).port, connections: () => connections, close: () => new Promise((r) => server.close(() => r())) };
}

async function sentenceOf(p: Promise<unknown>): Promise<string> {
  const err: unknown = await p.then(() => undefined, (e: unknown) => e);
  assert.ok(err instanceof ClientError, `a ClientError, not ${String(err)}`);
  assert.equal(err.failure, 'redirect');
  return err.sentence;
}

for (const kind of ['socrata', 'ckan'] as const) {
  for (const status of [301, 302, 303, 307, 308]) {
    for (const where of ['another path', 'the same address', 'another port', 'https on the same hostname'] as const) {
      test(`redirect (${kind}): HTTP ${status} to ${where} is not followed, for the handshake, the tool list and a call`, async () => {
        const other = await listener();
        const location = {
          'another path': '/other',
          'the same address': '/mcp',
          'another port': `http://127.0.0.1:${other.port}/mcp`,
          'https on the same hostname': `https://127.0.0.1:${other.port}/mcp`,
        }[where];
        try {
          for (const rpc of ['initialize', 'tools/list', 'tools/call'] as const) {
            const stub = await startStub({ raw: { [rpc]: redirect(status, location) } });
            const client = new ServerClient({ kind, endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
            try {
              if (rpc === 'tools/call') await client.firstContact();
              assert.equal(await sentenceOf(client.callTool('get_data', { q: 'x' })), rpc === 'tools/call' ? answerRedirect(kind) : contactRedirect(kind));
              assert.equal(stub.count(rpc), 1, 'sent once');
            } finally {
              await client.close();
              await stub.close();
            }
            assert.deepEqual([...new Set(stub.requests.map((r) => r.path))], ['/mcp'], 'the stub saw no other path');
          }
          assert.equal(other.connections(), 0, 'nothing connected to the other place');
        } finally {
          await other.close();
        }
      });
    }
  }
}

test('redirect: a request for any address but the one set is refused before it is sent', async () => {
  const stub = await startStub();
  const client = new ServerClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
  const { send } = client as unknown as { send: (url: string | URL, init?: RequestInit) => Promise<Response> };
  try {
    for (const url of [new URL('/other', stub.url), `${stub.url}?x=1`, 'http://127.0.0.1:1/mcp', stub.url.replace('http:', 'https:')]) {
      for (const method of ['POST', 'DELETE']) await assert.rejects(send(url, { method, body: null }));
    }
    assert.equal(stub.requests.length, 0);
    assert.equal(client.requestCount, 0);
  } finally {
    await client.close();
    await stub.close();
  }
});

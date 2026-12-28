// The client's sentences, each true of the call it reports on, against a local stub on 127.0.0.1: an error the MCP SDK
// makes on this machine is not the server's refusal (#11), a call in flight when the connection closes was sent (#12),
// and a server that answered was reached (#15), whether its answer held a message or was cut short (#17), was not HTTP at
// all (#19), or had headers too large for this machine to read (#25). The sentences are written out here, word for word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { ClientError, ServerClient } from '../dist/client.js';
import { clientWords } from '../dist/words.js';
import { FIXTURE, startStub, type RawReply, type Stub, type StubOptions } from './stub.js';

const CLIENT = clientWords('socrata');

const ANSWER_REJECTED =
  'The Socrata server answered the call, but the MCP client on this machine rejected the answer, so the call has no result; it was not sent again.';
const STOPPED_UNSENT = 'The MCP client on this machine stopped the call with an error of its own, so the call was not sent.';
const CONTACT_REJECTED =
  'The Socrata server answered, but the MCP client on this machine rejected the answer while opening the connection, so the call was not sent.';
const ANSWER_EMPTY =
  'The Socrata server answered, but its answer held no message this client could use for the call: the call was sent, whether it ran is not known, and it was not sent again.';
const CONTACT_EMPTY =
  'The Socrata server answered while this client was opening the connection, but its answer held no message this client could use, so the call was not sent.';
const ANSWER_CUT =
  "The connection to the Socrata server ended before the server's answer was complete: the call was sent, whether it ran is not known, and it was not sent again.";
const CONTACT_CUT =
  "The connection to the Socrata server ended while this client was opening it, before the server's answer was complete, so the call was not sent.";
const UNREACHABLE = 'The Socrata server could not be reached, so the call has no result; it was not sent again.';
const CLOSED_UNSENT = 'This server is ending its connection to the Socrata server, so the call was not sent.';
const CLOSED_IN_FLIGHT =
  'This server ended its connection to the Socrata server while the call was in flight: the call was sent, no answer came back, and it was not sent again.';

const ANSWER_NOT_HTTP =
  'The Socrata server\'s address answered, but not with a valid HTTP response, so the call has no result: the call was sent, whether it ran is not known, and it was not sent again.';
const CONTACT_NOT_HTTP =
  'The Socrata server\'s address answered while this client was opening the connection, but not with a valid HTTP response, so the call was not sent.';

async function withClient(
  options: StubOptions,
  run: (client: ServerClient, stub: Stub) => Promise<void>,
  extra: Partial<ConstructorParameters<typeof ServerClient>[0]> = {},
): Promise<void> {
  const stub = await startStub(options);
  const client = new ServerClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0', ...extra });
  try {
    await run(client, stub);
  } finally {
    await client.close();
    await stub.close();
  }
}

async function failureOf(p: Promise<unknown>): Promise<ClientError> {
  const err: unknown = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  assert.ok(err instanceof ClientError, `a ClientError, not ${String(err)}`);
  return err;
}

const until = async (ready: () => boolean): Promise<void> => {
  const end = Date.now() + 5_000;
  while (!ready()) {
    assert.ok(Date.now() < end, 'the stub saw the requests in time');
    await new Promise((r) => setTimeout(r, 5));
  }
};

/** The stub's tools, with an output schema on get_data. */
const withOutputSchema = (outputSchema: Record<string, unknown>): readonly unknown[] =>
  FIXTURE.tools.map((t) => ((t as { name?: string }).name === 'get_data' ? { ...(t as object), outputSchema } : t));

const ROWS = { type: 'object', properties: { rows: { type: 'array' } }, required: ['rows'] };

for (const [what, result] of [
  ['has no structured content', { content: [] }],
  ['has structured content of another shape', { content: [], structuredContent: { rows: 'none' } }],
] as const) {
  test(`#11: an answer that ${what} is rejected on this machine: not the server's refusal, and the sentence says the call was sent`, async () => {
    await withClient({ tools: withOutputSchema(ROWS), call: () => ({ kind: 'result', result }) }, async (client, stub) => {
      const err = await failureOf(client.callTool('get_data', {}));
      assert.equal(err.sentence, ANSWER_REJECTED);
      assert.equal(String(err.failure), 'local');
      assert.equal(stub.count('tools/call'), 1, 'sent once');
    });
  });
}

test('#11: a tool whose output schema this machine cannot use gets no call, and the sentence says it was not sent', async () => {
  await withClient({ tools: withOutputSchema({ type: 'object', properties: { rows: { type: 'no-such-type' } } }) }, async (client, stub) => {
    const err = await failureOf(client.callTool('get_data', {}));
    assert.equal(err.sentence, STOPPED_UNSENT);
    assert.equal(String(err.failure), 'local');
    assert.equal(stub.count('tools/call'), 0, 'not sent');
  });
});

test("#11: an error the server sent stays the server's refusal, even in the words and the code of the SDK's own", async () => {
  const message = 'Tool get_data has an output schema but did not return structured content';
  const call = () => ({ kind: 'error', code: -32600, message }) as const;
  await withClient({ tools: withOutputSchema(ROWS), call }, async (client) => {
    const err = await failureOf(client.callTool('get_data', {}));
    assert.equal(err.sentence, CLIENT.refused(message));
    assert.equal(err.failure, 'refused');
  });
});

test('#11: side by side, a refused call and a rejected answer each get their own sentence', async () => {
  let n = 0;
  const call = () => ((n += 1) % 2 === 1 ? ({ kind: 'error', code: -32602, message: 'no' } as const) : ({ kind: 'result', result: { content: [] }, sse: true, delayMs: 20 } as const));
  await withClient({ tools: withOutputSchema(ROWS), call }, async (client) => {
    await client.firstContact();
    const ends = await Promise.all(Array.from({ length: 4 }, () => failureOf(client.callTool('get_data', {}))));
    assert.deepEqual(ends.map((e) => e.sentence).sort(), [ANSWER_REJECTED, ANSWER_REJECTED, CLIENT.refused('no'), CLIENT.refused('no')].sort());
  });
});

test('#12: a call in flight when the connection closes was sent, and its sentence says so', async () => {
  await withClient({ call: () => ({ kind: 'silent' }) }, async (client, stub) => {
    const ending = failureOf(client.callTool('get_data', {}));
    await until(() => stub.count('tools/call') === 1);
    await client.close();
    const err = await ending;
    assert.equal(err.sentence, CLOSED_IN_FLIGHT);
    assert.equal(String(err.failure), 'closed-in-flight');
    assert.equal(stub.count('tools/call'), 1, 'not sent again');
  });
});

test('#12: a call made after closing began was not sent, and keeps its sentence', async () => {
  await withClient({}, async (client, stub) => {
    await client.callTool('get_data', {});
    const closing = client.close();
    const err = await failureOf(client.callTool('get_data', {}));
    await closing;
    assert.equal(err.sentence, CLOSED_UNSENT);
    assert.equal(err.failure, 'closed');
    assert.equal(stub.count('tools/call'), 1);
  });
});

test('#12: a call still waiting its turn when the connection closes was not sent, and says so', async () => {
  const call = () => ({ kind: 'silent' }) as const;
  await withClient({ call }, async (client, stub) => {
    await client.firstContact();
    const ends = [failureOf(client.callTool('get_data', {})), failureOf(client.callTool('get_data', {}))];
    await until(() => stub.count('tools/call') === 1);
    await client.close();
    assert.deepEqual((await Promise.all(ends)).map((e) => e.sentence), [CLOSED_IN_FLIGHT, CLOSED_UNSENT]);
    assert.equal(stub.count('tools/call'), 1);
  }, { maxInFlight: 1 });
});

test('#12: a call whose connection closes as it opens says whether it was sent, whenever the close comes', async () => {
  // The close comes a set number of turns after the last answer of the handshake, across the end of the opening. Whether
  // the call was sent is read from the client's own record of its requests.
  const ends = new Set<string>();
  for (let turns = 0; turns <= 40; turns += 2) {
    let closing: Promise<void> | undefined;
    let sent = false;
    const closeLater = async (client: ServerClient): Promise<void> => {
      for (let i = 0; i < turns; i += 1) await null;
      closing = client.close();
    };
    const stub = await startStub();
    const client: ServerClient = new ServerClient({
      endpoint: new URL(stub.url),
      name: 'test',
      version: '0.0.0',
      onRequest: (r) => {
        if (r.rpc === 'tools/list') void closeLater(client);
        if (r.rpc === 'tools/call') sent = true;
      },
    });
    try {
      const end = await client.callTool('get_data', {}).catch((err: unknown) => err);
      await closing;
      if (end instanceof ClientError) {
        assert.equal(end.sentence, sent ? CLOSED_IN_FLIGHT : CLOSED_UNSENT, `${turns} turns`);
        ends.add(end.sentence);
      } else {
        assert.ok(sent, `${turns} turns: a result only of a call that was sent`);
      }
    } finally {
      await stub.close();
    }
  }
  assert.ok(ends.has(CLOSED_UNSENT), 'some close came before the call was sent');
});

const answer = (result: unknown): RawReply['body'] => (id) => JSON.stringify({ jsonrpc: '2.0', id, result });

/** Answers on HTTP 200 that this machine cannot use. */
const UNUSABLE: ReadonlyArray<readonly [string, RawReply]> = [
  ["a result that does not match the method's schema", { body: answer({ content: 'none', messages: 'none', tools: 'none' }) }],
  ['such a result on an event stream', { contentType: 'text/event-stream', body: (id) => `data: ${answer({ content: 'none', messages: 'none', tools: 'none' })(id)}\n\n` }],
  ['a body that is JSON and no JSON-RPC message', { body: () => '{"rows":[]}' }],
  ['a body that is not JSON', { body: () => 'none' }],
  ['a content type other than JSON or an event stream', { contentType: 'text/html', body: () => '<p>none</p>' }],
];

for (const [what, raw] of UNUSABLE) {
  test(`#15: a call answered with ${what} was answered, and its sentence says so`, async () => {
    await withClient({ raw: { 'tools/call': raw, 'prompts/get': raw } }, async (client, stub) => {
      for (const [rpc, sent] of [
        ['tools/call', () => client.callTool('get_data', {})],
        ['prompts/get', () => client.getPrompt('skill-guidance', {})],
      ] as const) {
        const err = await failureOf(sent());
        assert.equal(err.sentence, ANSWER_REJECTED, rpc);
        assert.equal(err.failure, 'local', rpc);
        assert.equal(stub.count(rpc), 1, `${rpc}: sent once`);
      }
    });
  });

  test(`#15: a connection answered with ${what} says that the server answered, and that the call was not sent`, async () => {
    for (const rpc of ['initialize', 'tools/list']) {
      await withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
        for (const start of [() => client.firstContact(), () => client.callTool('get_data', {})]) {
          const err = await failureOf(start());
          assert.equal(err.sentence, CONTACT_REJECTED, rpc);
          assert.equal(err.failure, 'local', rpc);
        }
        assert.equal(stub.count('tools/call'), 0, `${rpc}: the call was not sent`);
      });
    }
  });
}

test('#15: a server that cannot be reached keeps its sentence, at first contact and after it', async () => {
  const stub = await startStub();
  const client = new ServerClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
  const late = new ServerClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
  try {
    await client.firstContact();
    await stub.close();
    // Kept connections learn of the close a moment later. A call written to one before that is a call whose connection
    // ended, which has its own sentence (#17).
    await new Promise((r) => setTimeout(r, 100));
    for (const err of await Promise.all([client.callTool('get_data', {}), late.callTool('get_data', {}), late.firstContact()].map(failureOf))) {
      assert.equal(err.sentence, UNREACHABLE);
      assert.equal(err.failure, 'unreachable');
    }
  } finally {
    await client.close();
    await late.close();
  }
});

const STREAM = 'text/event-stream';
const event = (data: string): string => `event: message\ndata: ${data}\n\n`;
const otherId: RawReply['body'] = (id) => answer({ content: [], messages: [], tools: [] })(Number(id) + 1000);
const NOTICE = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'none' } });

/** Answers that end with no message for the request. */
const EMPTY: ReadonlyArray<readonly [string, RawReply]> = [
  ['an event stream that ends without a message', { contentType: STREAM, body: () => ': open\n\n' }],
  ['an event stream that ends after an event id', { contentType: STREAM, body: () => 'id: 1\ndata:\n\n' }],
  ['an event stream that ends after a notification', { contentType: STREAM, body: () => event(NOTICE) }],
  ['an event stream that ends after an event that is no message', { contentType: STREAM, body: () => event('none') }],
  ['an event stream that carries another request\'s id', { contentType: STREAM, body: (id) => event(otherId(id)) }],
  ['HTTP 202', { status: 202, body: () => '' }],
  ['another request\'s id', { body: otherId }],
  ['a JSON-RPC error with another request\'s id', { body: (id) => JSON.stringify({ jsonrpc: '2.0', id: Number(id) + 1000, error: { code: -32602, message: 'no' } }) }],
];

/** Answers whose connection ends before they are complete. */
const CUT: ReadonlyArray<readonly [string, RawReply]> = [
  ['partway through a JSON body', { cut: 'body', body: (id) => answer({})(id).slice(0, 20) }],
  ['partway through a JSON body of a stated length', { cut: 'body', headers: { 'content-length': '500' }, body: (id) => answer({})(id).slice(0, 20) }],
  ['partway through an event stream', { cut: 'body', contentType: STREAM, body: (id) => event(answer({})(id)).slice(0, 40) }],
  ['partway through the headers', { cut: 'headers', body: () => '' }],
  ['after the request and before the answer', { cut: 'before', body: () => '' }],
];

/** Long enough that an answer already ended is never cut off by it, and that waiting for the SDK's own timeout, twice this, shows. */
const LIMIT_MS = 2_000;

for (const [cases, kind, onCall, onContact] of [
  [EMPTY, 'empty', ANSWER_EMPTY, CONTACT_EMPTY],
  [CUT, 'cut', ANSWER_CUT, CONTACT_CUT],
] as const) {
  for (const [what, raw] of cases) {
    const how = kind === 'cut' ? `cut ${what}` : `answered with ${what}`;
    test(`#17: a call ${how} says so at once, and that the call was sent, once`, async () => {
      await Promise.all(
        (['tools/call', 'prompts/get'] as const).map((rpc) =>
          withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
            await client.firstContact();
            const before = client.requestCount;
            const started = performance.now();
            const err = await failureOf(rpc === 'tools/call' ? client.callTool('get_data', {}) : client.getPrompt('skill-guidance', {}));
            const ms = performance.now() - started;
            assert.equal(err.sentence, onCall, rpc);
            assert.equal(String(err.failure), kind, rpc);
            assert.ok(ms < LIMIT_MS, `${rpc}: ended by the answer's end, not by a timeout (${Math.round(ms)} ms)`);
            assert.equal(stub.count(rpc), 1, `${rpc}: sent once`);
            assert.equal(client.requestCount - before, 1, `${rpc}: one request counted, and no other sent`);
          }, { timeLimitMs: LIMIT_MS }),
        ),
      );
    });

    test(`#17: a connection ${how} as it opens says so at once, and that the call was not sent`, async () => {
      await Promise.all(
        ['initialize', 'tools/list'].map((rpc) =>
          withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
            for (const [n, start] of [() => client.firstContact(), () => client.callTool('get_data', {})].entries()) {
              const started = performance.now();
              const err = await failureOf(start());
              const ms = performance.now() - started;
              assert.equal(err.sentence, onContact, rpc);
              assert.equal(String(err.failure), kind, rpc);
              assert.ok(ms < LIMIT_MS, `${rpc}: ended by the answer's end, not by a timeout (${Math.round(ms)} ms)`);
              assert.equal(stub.count(rpc), n + 1, `${rpc}: sent once for each start`);
            }
            assert.equal(stub.count('tools/call'), 0, `${rpc}: the call was not sent`);
          }, { timeLimitMs: LIMIT_MS }),
        ),
      );
    });
  }
}

test('#17: a body that this machine cannot decode was answered, and its sentence says so', async () => {
  const raw: RawReply = { headers: { 'content-encoding': 'gzip' }, body: () => 'not gzip' };
  await withClient({ raw: { 'tools/call': raw } }, async (client, stub) => {
    const err = await failureOf(client.callTool('get_data', {}));
    assert.equal(err.sentence, ANSWER_REJECTED);
    assert.equal(stub.count('tools/call'), 1);
  });
});

test('#17: an answer that arrived before its connection was cut is the result', async () => {
  const raw: RawReply = { cut: 'body', contentType: STREAM, body: (id) => event(answer({ content: [{ type: 'text', text: 'kept' }] })(id)) };
  await withClient({ raw: { 'tools/call': raw } }, async (client) => {
    assert.deepEqual((await client.callTool('get_data', {})).content, [{ type: 'text', text: 'kept' }]);
  });
});

test('#17: calls side by side each end by their own answer', async () => {
  let n = 0;
  const raw: RawReply = {
    contentType: STREAM,
    body: (id) => ((n += 1) % 2 === 1 ? ': open\n\n' : event(answer({ content: [{ type: 'text', text: 'kept' }] })(id))),
  };
  await withClient({ raw: { 'tools/call': raw } }, async (client) => {
    await client.firstContact();
    const ends = await Promise.all(
      Array.from({ length: 4 }, () => client.callTool('get_data', {}).then(() => 'result', (err: unknown) => (err as ClientError).sentence)),
    );
    assert.deepEqual(ends.sort(), [ANSWER_EMPTY, ANSWER_EMPTY, 'result', 'result'].sort());
  }, { timeLimitMs: LIMIT_MS });
});

/** Replies that are not valid HTTP. */
const NOT_HTTP: ReadonlyArray<readonly [string, NonNullable<RawReply['bytes']>]> = [
  ['plain text, then a close', { text: 'none\n', end: true }],
  ['plain text, with the connection left open', { text: 'none\n', end: false }],
  ["another protocol's first line", { text: '220 example.org ESMTP\r\n', end: false }],
  ['an HTTP status line and an invalid header', { text: 'HTTP/1.1 200 OK\r\nbad header line\r\n\r\n', end: false }],
];

for (const [what, bytes] of NOT_HTTP) {
  const raw: RawReply = { body: () => '', bytes };
  test(`#19: a call answered with ${what} says that something answered, and that the call was sent, once`, async () => {
    for (const rpc of ['tools/call', 'prompts/get'] as const) {
      await withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
        await client.firstContact();
        const started = performance.now();
        const err = await failureOf(rpc === 'tools/call' ? client.callTool('get_data', {}) : client.getPrompt('skill-guidance', {}));
        assert.equal(err.sentence, ANSWER_NOT_HTTP, rpc);
        assert.equal(String(err.failure), 'not-http', rpc);
        assert.ok(performance.now() - started < LIMIT_MS, `${rpc}: ended by the reply, not by a timeout`);
        assert.equal(stub.count(rpc), 1, `${rpc}: sent once`);
      }, { timeLimitMs: LIMIT_MS });
    }
  });

  test(`#19: a handshake or a tool list answered with ${what} says that something answered, and that the call was not sent`, async () => {
    for (const rpc of ['initialize', 'tools/list']) {
      await withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
        for (const start of [() => client.firstContact(), () => client.callTool('get_data', {})]) {
          const err = await failureOf(start());
          assert.equal(err.sentence, CONTACT_NOT_HTTP, rpc);
          assert.equal(String(err.failure), 'not-http', rpc);
        }
        assert.equal(stub.count('tools/call'), 0, `${rpc}: the call was not sent`);
      }, { timeLimitMs: LIMIT_MS });
    }
  });
}

/** Answers whose headers are larger than `fetch` reads. */
const LARGE_HEADERS: readonly RawReply[] = [20, 64].map((kb) => ({ headers: { 'x-large': 'a'.repeat(kb * 1024) }, body: answer({ content: [], messages: [] }) }));

test('#25: a call answered with headers that are too large was answered, and its sentence says so', async () => {
  for (const raw of LARGE_HEADERS) {
    for (const rpc of ['tools/call', 'prompts/get'] as const) {
      await withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
        const err = await failureOf(rpc === 'tools/call' ? client.callTool('get_data', {}) : client.getPrompt('skill-guidance', {}));
        assert.equal(err.sentence, ANSWER_REJECTED, rpc);
        assert.equal(err.failure, 'local', rpc);
        assert.equal(stub.count(rpc), 1, `${rpc}: sent once`);
      });
    }
  }
});

for (const [what, rpc] of [
  ['handshake', 'initialize'],
  ['tool list', 'tools/list'],
] as const) {
  test(`#25: a ${what} answered with headers that are too large says that the server answered, and that the call was not sent`, async () => {
    for (const raw of LARGE_HEADERS) {
      await withClient({ raw: { [rpc]: raw } }, async (client, stub) => {
        for (const [n, start] of [() => client.firstContact(), () => client.callTool('get_data', {})].entries()) {
          const err = await failureOf(start());
          assert.equal(err.sentence, CONTACT_REJECTED);
          assert.equal(err.failure, 'local');
          assert.equal(stub.count(rpc), n + 1, 'sent once for each start');
        }
        assert.equal(stub.count('tools/call'), 0, 'the call was not sent');
      });
    }
  });
}

test('#17: a server that cannot be reached keeps its sentence: a refused connection, a name that does not resolve, a failed TLS handshake', async () => {
  // Accepts a connection and ends it at the first bytes, which over https are the TLS handshake's.
  const tls = (end: (socket: net.Socket) => void): net.Server =>
    net.createServer((socket) => {
      socket.on('error', () => undefined);
      socket.once('data', () => end(socket));
    });
  const closes = tls((s) => s.end());
  const resets = tls((s) => s.resetAndDestroy());
  const port = async (server: net.Server): Promise<number> => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as net.AddressInfo).port;
  };
  const gone = net.createServer();
  const free = await port(gone);
  await new Promise((resolve) => gone.close(resolve));
  try {
    for (const [what, url] of [
      ['refused', `http://127.0.0.1:${free}/mcp`],
      ['name', 'http://no-such-host.invalid/mcp'],
      ['TLS closed', `https://127.0.0.1:${await port(closes)}/mcp`],
      ['TLS reset', `https://127.0.0.1:${await port(resets)}/mcp`],
    ] as const) {
      const client = new ServerClient({ endpoint: new URL(url), name: 'test', version: '0.0.0' });
      const err = await failureOf(client.callTool('get_data', {}));
      assert.equal(err.sentence, UNREACHABLE, what);
      assert.equal(err.failure, 'unreachable', what);
      await client.close();
    }
  } finally {
    closes.close();
    resets.close();
  }
});

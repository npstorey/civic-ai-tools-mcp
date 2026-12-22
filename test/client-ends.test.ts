// The client's sentences, each true of the call it reports on, against a local stub on 127.0.0.1: an error the MCP SDK
// makes on this machine is not the server's refusal (#11), a call in flight when the connection closes was sent (#12),
// and a server that answered was reached (#15). The sentences are written out here, word for word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientError, SocrataClient } from '../dist/client.js';
import { CLIENT } from '../dist/words.js';
import { FIXTURE, startStub, type RawReply, type Stub, type StubOptions } from './stub.js';

const ANSWER_REJECTED =
  'The Socrata server answered the call, but the MCP client on this machine rejected the answer, so the call has no result; it was not sent again.';
const STOPPED_UNSENT = 'The MCP client on this machine stopped the call with an error of its own, so the call was not sent.';
const CONTACT_REJECTED =
  'The Socrata server answered, but the MCP client on this machine rejected the answer while opening the connection, so the call was not sent.';
const UNREACHABLE = 'The Socrata server could not be reached, so the call has no result; it was not sent again.';
const CLOSED_UNSENT = 'This server is ending its connection to the Socrata server, so the call was not sent.';
const CLOSED_IN_FLIGHT =
  'This server ended its connection to the Socrata server while the call was in flight: the call was sent, no answer came back, and it was not sent again.';

async function withClient(
  options: StubOptions,
  run: (client: SocrataClient, stub: Stub) => Promise<void>,
  extra: Partial<ConstructorParameters<typeof SocrataClient>[0]> = {},
): Promise<void> {
  const stub = await startStub(options);
  const client = new SocrataClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0', ...extra });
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
    const closeLater = async (client: SocrataClient): Promise<void> => {
      for (let i = 0; i < turns; i += 1) await null;
      closing = client.close();
    };
    const stub = await startStub();
    const client: SocrataClient = new SocrataClient({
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
  const client = new SocrataClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
  const late = new SocrataClient({ endpoint: new URL(stub.url), name: 'test', version: '0.0.0' });
  try {
    await client.firstContact();
    await stub.close();
    for (const p of [client.callTool('get_data', {}), late.callTool('get_data', {}), late.firstContact()]) {
      const err = await failureOf(p);
      assert.equal(err.sentence, UNREACHABLE);
      assert.equal(err.failure, 'unreachable');
    }
  } finally {
    await client.close();
    await late.close();
  }
});

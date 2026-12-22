// The client's sentences, each true of the call it reports on, against a local stub on 127.0.0.1: an error the MCP SDK
// makes on this machine is not the server's refusal (#11). The sentences are written out here, word for word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientError, SocrataClient } from '../dist/client.js';
import { CLIENT } from '../dist/words.js';
import { FIXTURE, startStub, type Stub, type StubOptions } from './stub.js';

const ANSWER_REJECTED =
  'The Socrata server answered the call, but the MCP client on this machine rejected the answer, so the call has no result; it was not sent again.';
const STOPPED_UNSENT = 'The MCP client on this machine stopped the call with an error of its own, so the call was not sent.';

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

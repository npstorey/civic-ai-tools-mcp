// G3 D4 (AC12): every describe_source and load_source result carries the run's provenance line, with its marks for a
// setting that is not the release's default. An outcome's own words stay as they are; the line follows them as a
// separate paragraph. The approval form, which is the load_source result on the 2026-07-28 era (an input_required
// result) and the request the server sends within the call on the 2025 era, ends with the line too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCatalog, type Catalog } from '../dist/catalog.js';
import { SocrataClient } from '../dist/client.js';
import { describeSource } from '../dist/describe.js';
import { createRuntime, type RuntimeOptions } from '../dist/server.js';
import { LOAD, NOT_DEFAULT_SERVER } from '../dist/words.js';
import { at } from './root.js';
import { connect, ERAS, type ConnectOptions, type Connection } from './mcp.js';
import { startStub, type StubOptions } from './stub.js';

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const PACK = 'data_cityofnewyork_us';
const SERVER = 'socrata';
/** A server address on this machine where nothing listens: a load against it fails at first contact. */
const NOTHING_LISTENS = 'http://127.0.0.1:9/mcp';

/** `text` is `words`, then the provenance line as its own paragraph. */
function assertEndsWithLine(text: string, words: string, catalog: Catalog, what: string): void {
  assert.equal(text, `${words}\n\n${catalog.provenanceLine}`, what);
}

function assertMarked(text: string, what: string): void {
  assert.ok(text.includes(NOT_DEFAULT_SERVER), `${what}: marked as a server set with --server`);
}

async function withStub(
  run: (open: (o: ConnectOptions) => Promise<Connection>, catalog: Catalog, serverName: string) => Promise<void>,
  options: { stub?: StubOptions; runtime?: Omit<RuntimeOptions, 'client'>; server?: string } = {},
): Promise<void> {
  const stub = await startStub(options.stub);
  const catalog = createCatalog({ server: options.server ?? stub.url });
  const client = new SocrataClient({ endpoint: catalog.server, name: pkg.name, version: pkg.version });
  const runtime = createRuntime(catalog, { ...options.runtime, client });
  const opened: Connection[] = [];
  try {
    await run(
      async (o) => {
        const c = await connect(runtime, o);
        opened.push(c);
        return c;
      },
      catalog,
      catalog.byAlias.get(SERVER)?.displayName ?? '',
    );
  } finally {
    for (const c of opened) await c.close();
    await client.close();
    await stub.close();
  }
}

test('G3 D4: describe_source, found or not, ends with the provenance line, marked under --server', () => {
  const catalog = createCatalog({ server: NOTHING_LISTENS });
  const found = describeSource(catalog, SERVER).text;
  assert.ok(found.endsWith(`\n${catalog.provenanceLine}`), 'a found entry');
  assertMarked(found, 'a found entry');
  const unknown = describeSource(catalog, 'no_such_source').text;
  assert.ok(unknown.startsWith('No inventory entry this server can call has that alias'), unknown);
  assert.ok(unknown.endsWith(`\n\n${catalog.provenanceLine}`), unknown);
  assertMarked(unknown, 'an unknown alias');
});

test('G3 D4: with defaults, the line in describe_source and load_source results has no mark', async () => {
  const catalog = createCatalog({});
  assert.doesNotMatch(catalog.provenanceLine, /not the release's default/);
  assert.ok(describeSource(catalog, 'no_such_source').text.endsWith(`\n\n${catalog.provenanceLine}`));
  // A client that would fail the test if anything were sent: these outcomes send nothing.
  const never = async (): Promise<never> => assert.fail('nothing is sent');
  const runtime = createRuntime(catalog, { client: { firstContact: never, callTool: never, getPrompt: never } });
  const c = await connect(runtime, { era: 'legacy' });
  try {
    const unknown = await c.call('load_source', { alias: 'no_such_source' });
    assertEndsWithLine(unknown.text, LOAD.unknownAlias, catalog, 'unknown alias');
    const needs = await c.call('load_source', { alias: PACK });
    assertEndsWithLine(needs.text, LOAD.needsAllow(PACK, { alias: SERVER, name: catalog.byAlias.get(SERVER)?.displayName ?? '' }), catalog, 'needs-allow');
  } finally {
    await c.close();
  }
});

test('G3 D4: load_source\'s unknown-alias, needs-allow, loaded and already-loaded results carry the line, marked', async () => {
  await withStub(async (open, catalog, serverName) => {
    const bare = await open({ era: 'modern' });
    const unknown = await bare.call('load_source', { alias: 'no_such_source' });
    assertEndsWithLine(unknown.text, LOAD.unknownAlias, catalog, 'unknown alias');
    assertMarked(unknown.text, 'unknown alias');
    const needs = await bare.call('load_source', { alias: PACK });
    assertEndsWithLine(needs.text, LOAD.needsAllow(PACK, { alias: SERVER, name: serverName }), catalog, 'needs-allow');
    assertMarked(needs.text, 'needs-allow');

    const c = await open({ era: 'modern', answer: () => ({ action: 'accept', content: {} }) });
    const loaded = await c.call('load_source', { alias: PACK });
    assert.equal(loaded.isError, false, loaded.text);
    assert.ok(loaded.text.includes(`\n${catalog.provenanceLine}\n`), 'loaded');
    assertMarked(loaded.text, 'loaded');
    const again = await c.call('load_source', { alias: PACK });
    assertEndsWithLine(again.text, LOAD.alreadyLoaded(PACK), catalog, 'already loaded');
    assertMarked(again.text, 'already loaded');
  });
});

for (const era of ERAS) {
  test(`G3 D4 (${era}): the form, and the declined, cancelled and no-answer results, carry the line, marked`, async () => {
    let clock = 1_000_000;
    await withStub(
      async (open, catalog, serverName) => {
        const declined = await open({ era, answer: () => ({ action: 'decline' }) });
        const d = await declined.call('load_source', { alias: PACK });
        assertEndsWithLine(d.text, LOAD.declined(PACK, { alias: SERVER, name: serverName }), catalog, 'declined');
        assertMarked(d.text, 'declined');
        const form = declined.forms[0]?.message ?? '';
        assert.ok(form.endsWith(`\n\n${catalog.provenanceLine}`), `the form: ${form}`);
        assertMarked(form, 'the form');

        const cancelled = await open({ era, answer: () => ({ action: 'cancel' }) });
        const k = await cancelled.call('load_source', { alias: PACK });
        assertEndsWithLine(k.text, LOAD.cancelled(PACK), catalog, 'cancelled');

        const late = await open({
          era,
          answer: () => {
            clock += 60_001;
            return { action: 'accept', content: {} };
          },
        });
        const n = await late.call('load_source', { alias: PACK });
        assertEndsWithLine(n.text, LOAD.noAnswer(PACK, 60), catalog, 'no answer');
        assertMarked(n.text, 'no answer');
      },
      { runtime: { now: () => clock } },
    );
  });
}

test('G3 D4: a failed load, for differing pins or a client failure, carries the line, marked', async () => {
  await withStub(
    async (open, catalog) => {
      const c = await open({ era: 'legacy' });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.isError, true, r.text);
      assert.ok(r.text.startsWith(`${PACK} was not loaded. The Socrata server at `), r.text);
      assert.match(r.text, /serverVersion is "9\.9\.9" at the server/);
      assert.ok(r.text.endsWith(`\n\n${catalog.provenanceLine}`), r.text);
      assertMarked(r.text, 'pins differ');
    },
    { stub: { serverInfo: { name: 'socrata-mcp-server', version: '9.9.9' } }, runtime: { allow: { sources: new Set([PACK]), servers: new Set() } } },
  );
  await withStub(
    async (open, catalog) => {
      const c = await open({ era: 'legacy' });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.isError, true, r.text);
      assert.ok(r.text.startsWith(`${PACK} was not loaded. The Socrata server could not be reached`), r.text);
      assert.ok(r.text.endsWith(`\n\n${catalog.provenanceLine}`), r.text);
      assertMarked(r.text, 'client failure');
    },
    { server: NOTHING_LISTENS, runtime: { allow: { sources: new Set([PACK]), servers: new Set() } } },
  );
});

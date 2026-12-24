// P5 C5 (b, c): the load result's words. (b) A pack's portal rule says plainly that the source reads one portal, and
// for a pack with a dataset one dataset in it; that a call leaving them out is filled; and that a call naming another
// portal or another dataset is refused and not sent. The pack guidance's opening says the same of the dataset. (c) The
// no-record sentence says what the design says: answers through this server carry no signed record yet, and the
// civic-ai-tools website's answers do. Both are read in the result of a real load against the local stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveAllow } from '../dist/approval.js';
import { createCatalog } from '../dist/catalog.js';
import type { ObservedBase } from '@typedstandards/civic-typed-router';
import { ClientError, ServerClient } from '../dist/client.js';
import type { LoadContext } from '../dist/load.js';
import { packFilterOf } from '../dist/pack-filter.js';
import { createRuntime } from '../dist/server.js';
import { clientWords, LOAD } from '../dist/words.js';
import { at } from './root.js';
import { connect } from './mcp.js';
import { FIXTURE, startStub } from './stub.js';

const CLIENT = clientWords('socrata');

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const PORTAL_PACK = 'data_cityofnewyork_us';
const DATASET_PACK = 'nyc_record';
const NYC = 'data.cityofnewyork.us';

/** The words this phase sets, held here as text. */
const RULE_PORTAL =
  'This source reads one portal, data.cityofnewyork.us. call_tool fills the portal in when a call leaves it out, and refuses a call that names another portal: such a call is not sent.';
const RULE_DATASET =
  'This source reads one portal, data.cityofnewyork.us, and one dataset in it, dg92-zbpx. call_tool fills the portal and the dataset in when a call leaves them out, and refuses a call that names another portal or another dataset: such a call is not sent.';
const INTRO_PORTAL =
  "The Socrata server's guidance below is written for every Socrata portal. This source reads only data.cityofnewyork.us: the section ONE SOCRATA PORTAL ONLY at its end says what of it does not apply here.";
const INTRO_DATASET =
  "The Socrata server's guidance below is written for every Socrata portal. This source reads only data.cityofnewyork.us, and in it only the dataset dg92-zbpx: the section ONE SOCRATA PORTAL ONLY at its end says what of it does not apply here, and what it says of other datasets does not apply either.";
const NO_RECORD = 'Answers through this server carry no signed record yet. Answers on the civic-ai-tools website carry one.';

/** Loads each alias (allowed by --allow) through the built server against the stub, and returns each result's text. */
async function loadTexts(aliases: readonly string[]): Promise<Map<string, string>> {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const client = new ServerClient({ endpoint: catalog.server, name: pkg.name, version: pkg.version });
  const runtime = createRuntime(catalog, { client, allow: resolveAllow(aliases, catalog) });
  const c = await connect(runtime, { era: 'legacy' });
  const out = new Map<string, string>();
  try {
    for (const alias of aliases) {
      const r = await c.call('load_source', { alias });
      assert.ok(!r.isError, `${alias}: ${r.text}`);
      out.set(alias, r.text);
    }
  } finally {
    await c.close();
    await client.close();
    await stub.close();
  }
  return out;
}

test('P5 C5b: the inventory has a pack with a dataset, and nyc_record is one', () => {
  const catalog = createCatalog({});
  const entry = catalog.byAlias.get(DATASET_PACK);
  assert.ok(entry !== undefined);
  const filter = packFilterOf(entry);
  assert.equal(filter?.portal, NYC);
  assert.equal(filter?.datasetId, 'dg92-zbpx');
});

test('P5 C5b: the portal rule says one portal (and one dataset), filled when left out, another refused and not sent', async () => {
  assert.equal(LOAD.portalRule(NYC, undefined), RULE_PORTAL);
  assert.equal(LOAD.portalRule(NYC, 'dg92-zbpx'), RULE_DATASET);
  const texts = await loadTexts([PORTAL_PACK, DATASET_PACK]);
  const portal = texts.get(PORTAL_PACK) ?? '';
  const dataset = texts.get(DATASET_PACK) ?? '';
  assert.ok(portal.includes(RULE_PORTAL), portal.slice(0, 600));
  assert.ok(dataset.includes(RULE_DATASET), dataset.slice(0, 600));
  assert.ok(portal.includes(INTRO_PORTAL), 'the portal pack\'s guidance opens with its portal');
  assert.ok(dataset.includes(INTRO_DATASET), 'the dataset pack\'s guidance opens with its portal and dataset');
});

test('P5 C5c: the load result says answers carry no signed record yet, and the website\'s do', async () => {
  assert.equal(LOAD.noRecord, NO_RECORD);
  const texts = await loadTexts([PORTAL_PACK, 'socrata']);
  for (const [alias, text] of texts) assert.ok(text.includes(NO_RECORD), `${alias}: the load result carries the no-record sentence`);
});

// G3 D3: when the Socrata server's guidance cannot be read, the load still loads, and the guidance heading says the
// text is the router's built-in guidance, not the server's.
const FALLBACK = "the router's built-in guidance, because the Socrata server's guidance could not be read";

/** A client whose first contact matches the pins and whose guidance request fails with `failure`. */
function failingGuidanceClient(failure: ClientError): LoadContext['clients']['socrata'] {
  return {
    firstContact: async () => ({
      observed: { serverName: FIXTURE.serverInfo.name, serverVersion: FIXTURE.serverInfo.version, tools: FIXTURE.tools as ObservedBase['tools'] },
      protocolVersion: '2025-06-18',
    }),
    callTool: async () => {
      throw new Error('not used');
    },
    getPrompt: async () => {
      throw failure;
    },
  };
}

const GUIDANCE_FAILURES: readonly ClientError[] = [
  new ClientError('busy', CLIENT.busy(undefined)),
  new ClientError('time-limit', CLIENT.timeLimit(45)),
  new ClientError('http', CLIENT.http(500)),
];

for (const failure of GUIDANCE_FAILURES) {
  test(`G3 D3: guidance that could not be read (${failure.failure}) loads, headed as the router's built-in guidance`, async () => {
    const catalog = createCatalog({});
    for (const alias of ['socrata', PORTAL_PACK, DATASET_PACK]) {
      const runtime = createRuntime(catalog, { client: failingGuidanceClient(failure), allow: resolveAllow([alias], catalog) });
      const c = await connect(runtime, { era: 'legacy' });
      try {
        const r = await c.call('load_source', { alias });
        assert.equal(r.isError, false, `${alias}: ${r.text}`);
        assert.ok(r.text.startsWith(`Loaded ${alias} `), r.text.slice(0, 200));
        assert.ok(runtime.state.loaded.has(alias), `${alias} is loaded`);
        assert.ok(!r.text.includes(LOAD.guidanceHeading(alias)), `${alias}: not headed as the server's guidance`);
        assert.ok(r.text.includes(`GUIDANCE for ${alias}: ${FALLBACK}`), `${alias}: ${r.text.slice(r.text.indexOf('GUIDANCE'), r.text.indexOf('GUIDANCE') + 200)}`);
        assert.ok(!r.text.includes("The Socrata server's guidance below"), `${alias}: the pack intro does not call it the server's`);
      } finally {
        await c.close();
      }
    }
  });
}

test('G3 D3: guidance read from the server keeps the heading that says it is the server\'s', async () => {
  const texts = await loadTexts(['socrata', PORTAL_PACK]);
  for (const [alias, text] of texts) {
    assert.ok(text.includes(LOAD.guidanceHeading(alias)), alias);
    assert.ok(!text.includes(FALLBACK), alias);
  }
});

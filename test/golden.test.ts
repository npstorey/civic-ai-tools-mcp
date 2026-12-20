// C1, AC1: golden outputs of the built server, over the in-memory transport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstSentence } from '../dist/approval.js';
import { createCatalog } from '../dist/catalog.js';
import { SocrataClient } from '../dist/client.js';
import { createRuntime } from '../dist/server.js';
import { FIND_RESULT } from '../dist/words.js';
import { assertGolden, callText, openSession, type Session } from './session.js';
import { startStub } from './stub.js';

test('AC1: tools/list is exactly the four tools, byte-identical before and after a load and a call, and across connections', async () => {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const client = new SocrataClient({ endpoint: catalog.server, name: 'test', version: '0.0.0' });
  const runtime = createRuntime(catalog, { client, allow: { sources: new Set(['data_cityofnewyork_us']), servers: new Set() } });
  try {
    const a = await openSession(catalog, runtime);
    const list = async (s: Session): Promise<string> => JSON.stringify(await s.request('tools/list'), null, 2) + '\n';
    const before = await list(a);
    const loaded = await callText(a, 'load_source', { alias: 'data_cityofnewyork_us' });
    assert.match(loaded, /^Loaded data_cityofnewyork_us /);
    await callText(a, 'call_tool', { name: 'data_cityofnewyork_us__get_data', arguments: { type: 'query', dataset_id: '43nn-pn8j' } });
    assert.equal(stub.count('tools/call'), 1, 'the call reached the stub');
    const after = await list(a);
    const b = await openSession(catalog, runtime);
    const other = await list(b);
    const fresh = await openSession();
    const unloaded = await list(fresh);
    await a.close();
    await b.close();
    await fresh.close();
    assert.equal(after, before);
    assert.equal(other, before);
    assert.equal(unloaded, before);
    const listed: unknown = JSON.parse(before);
    assert.ok(typeof listed === 'object' && listed !== null && 'tools' in listed && Array.isArray(listed.tools));
    const tools = listed.tools as Array<{ name: string; annotations?: Record<string, unknown> }>;
    assert.deepEqual(tools.map((t) => t.name), ['find_source', 'describe_source', 'load_source', 'call_tool']);
    for (const t of tools.slice(0, 2)) {
      assert.equal(t.annotations?.readOnlyHint, true, `${t.name} read-only`);
      assert.equal(t.annotations?.openWorldHint, false, `${t.name} closed-world`);
    }
    for (const t of tools.slice(2)) {
      assert.equal(t.annotations?.readOnlyHint, false, `${t.name} reaches a server`);
      assert.equal(t.annotations?.destructiveHint, false, `${t.name} changes nothing`);
      assert.equal(t.annotations?.openWorldHint, true, `${t.name} open-world`);
    }
    assertGolden('tools-list.json', before);
  } finally {
    await client.close();
    await stub.close();
  }
});

const FIND = [
  ['find-nyc-restaurant-inspections.txt', 'nyc restaurant inspections'],
  ['find-chicago-building-permits.txt', 'chicago building permits'],
  ['find-no-match.txt', 'qwerty zxcv'],
] as const;

for (const [golden, query] of FIND) {
  test(`C1: find_source "${query}" equals ${golden}`, async () => {
    const s = await openSession();
    const out = await callText(s, 'find_source', { query });
    await s.close();
    assertGolden(golden, out + '\n');
  });
}

const DESCRIBE = [
  ['describe-socrata.txt', 'socrata'],
  ['describe-data-cityofnewyork-us.txt', 'data_cityofnewyork_us'],
  ['describe-unknown-alias.txt', 'not_an_alias'],
] as const;

for (const [golden, alias] of DESCRIBE) {
  test(`C1: describe_source "${alias}" equals ${golden}`, async () => {
    const s = await openSession();
    const out = await callText(s, 'describe_source', { alias });
    await s.close();
    assertGolden(golden, out + '\n');
  });
}

test('C1: an alias outside the callable set returns a line naming find_source, then the provenance line', async () => {
  const s = await openSession();
  const catalog = createCatalog({});
  for (const alias of ['not_an_alias', 'data_commons']) {
    const out = await callText(s, 'describe_source', { alias });
    const [line, blank, provenance, ...rest] = out.split('\n');
    assert.match(line ?? '', /find_source/);
    assert.equal(blank, '');
    assert.equal(provenance, catalog.provenanceLine);
    assert.deepEqual(rest, []);
  }
  await s.close();
});

// G3 D6 (F5): find_source's one line per entry is the description's first sentence, read as the approval form reads
// it: a one-letter abbreviation such as "U.S." ends no sentence.
const US_ENTRIES = ['healthdata_gov', 'data_va_gov', 'data_transportation_gov', 'agtransport_usda_gov', 'opendata_fcc_gov'] as const;

test('F5: find_source\'s line for an entry whose description says "U.S." is its whole first sentence, as on the form', async () => {
  const catalog = createCatalog({});
  const s = await openSession();
  try {
    for (const alias of US_ENTRIES) {
      const entry = catalog.byAlias.get(alias);
      assert.ok(entry, `${alias} is callable`);
      const out = await callText(s, 'find_source', { query: entry.displayName });
      const line = out.split('\n').find((l) => l.startsWith(`- ${alias}: `));
      assert.ok(line !== undefined, `${alias} is found by its name`);
      assert.equal(line, FIND_RESULT.line(alias, entry.displayName, firstSentence(entry.description)), alias);
      assert.doesNotMatch(line, /\bU\.S\.$/, `${alias}: not cut at "U.S."`);
    }
  } finally {
    await s.close();
  }
});

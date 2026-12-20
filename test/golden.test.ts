// C1: golden outputs of the built server, over the in-memory transport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertGolden, callText, openSession } from './session.js';

test('C1: tools/list is exactly find_source and describe_source, byte-identical across two connections', async () => {
  const a = await openSession();
  const b = await openSession();
  const first = JSON.stringify(await a.request('tools/list'), null, 2) + '\n';
  const second = JSON.stringify(await b.request('tools/list'), null, 2) + '\n';
  await a.close();
  await b.close();
  assert.equal(first, second);
  const listed: unknown = JSON.parse(first);
  assert.ok(typeof listed === 'object' && listed !== null && 'tools' in listed && Array.isArray(listed.tools));
  const tools = listed.tools as Array<{ name: string; annotations?: Record<string, unknown> }>;
  assert.deepEqual(tools.map((t) => t.name), ['find_source', 'describe_source']);
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, `${t.name} read-only`);
    assert.equal(t.annotations?.openWorldHint, false, `${t.name} closed-world`);
  }
  assertGolden('tools-list.json', first);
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

test('C1: an alias outside the callable set returns a line naming find_source', async () => {
  const s = await openSession();
  for (const alias of ['not_an_alias', 'data_commons']) {
    const out = await callText(s, 'describe_source', { alias });
    assert.match(out, /find_source/);
    assert.equal(out.split('\n').length, 1);
  }
  await s.close();
});

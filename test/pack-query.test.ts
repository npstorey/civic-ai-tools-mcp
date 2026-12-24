// A pack fixed to one dataset reads only that dataset, whatever its `query` call's SoQL says (#10). SoQL names a
// dataset with an unquoted `@name`: after FROM or JOIN, as a function, or in param(). Every refusal is checked with
// zero requests recorded, against a local stub on 127.0.0.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callTool, type CallContext } from '../dist/call.js';
import { createCatalog } from '../dist/catalog.js';
import { ServerClient } from '../dist/client.js';
import { SourceState } from '../dist/state.js';
import { CALL } from '../dist/words.js';
import { NOT_CALLED, startStub, type Stub } from './stub.js';

const NYC = 'data.cityofnewyork.us';
const OWN = 'dg92-zbpx';
const OTHER = '43nn-pn8j';

async function withPack(run: (ctx: CallContext, stub: Stub) => Promise<void>): Promise<void> {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const state = new SourceState();
  for (const alias of ['nyc_record', 'data_cityofnewyork_us', 'socrata']) state.loaded.add(alias);
  const client = new ServerClient({ endpoint: catalog.server, name: 'test', version: '0.0.0' });
  try {
    await run({ catalog, state, clients: { socrata: client, ckan: NOT_CALLED } }, stub);
  } finally {
    await client.close();
    await stub.close();
  }
}

/** Texts that name another dataset, or that cannot be read one way while they hold an `@`. */
const REFUSED: ReadonlyArray<Record<string, unknown>> = [
  // The ways a statement names a dataset.
  { query: `SELECT * FROM @${OTHER}` },
  { query: `select * from\n\t@${OTHER.toUpperCase()} limit 1` },
  { query: `SELECT request_id, @b.camis JOIN @${OTHER} AS @b ON true` },
  { query: `SELECT request_id, @b.camis LEFT OUTER JOIN @${OTHER} AS b ON @b.camis = request_id` },
  { query: `SELECT request_id JOIN LATERAL (SELECT camis FROM @${OTHER} LIMIT 1) AS @b ON true` },
  { query: `SELECT request_id UNION ALL SELECT camis FROM @${OTHER}` },
  { query: `SELECT request_id INTERSECT (SELECT camis FROM @${OTHER})` },
  { query: `SELECT request_id |> SELECT request_id JOIN @${OTHER} AS @b ON true` },
  { query: `SELECT request_id JOIN @${OTHER}('x', 1) AS @b ON true` },
  { query: `SELECT param(@${OTHER}, 'x')` },
  { query: 'SELECT * FROM @restaurant_inspections' },
  { query: `SELECT * FROM @${OWN}x` },
  { query: `SELECT * FROM @${OWN}\u0000` },
  { query: `SELECT request_id::@${OTHER}` },
  // An alias is not a dataset: the pack's own, joined under the other's id, is allowed; reading the id again is not.
  { query: `SELECT * FROM @${OWN} AS @${OTHER} JOIN @${OTHER} AS @c ON true` },
  // Quoted values around the name, closed before it.
  { query: `SELECT * FROM @${OTHER} WHERE dba = '@${OWN}'` },
  { query: `SELECT 'it''s' AS a UNION ALL SELECT camis FROM @${OTHER}` },
  { query: `SELECT '\\' AS a UNION ALL SELECT camis FROM @${OTHER} WHERE dba = ''` },
  { query: `SELECT "'" AS a UNION ALL SELECT camis FROM @${OTHER} WHERE dba = "'"` },
  // Not read with certainty: an open quote, a comment, a backslash in a double-quoted value.
  { query: `SELECT 'open FROM @${OTHER}` },
  { query: `SELECT request_id -- '\n FROM @${OTHER} -- '` },
  { query: `SELECT request_id // '\n FROM @${OTHER} // '` },
  { query: `SELECT request_id /* ' */ FROM @${OTHER} /* ' */` },
  { query: `SELECT request_id -- limit\n99999 '\n FROM @${OTHER} --'` },
  { query: `SELECT "a\\" limit 99999 FROM @${OTHER} --"` },
  // The clauses a call states apart from a statement: the server writes them into one.
  { select: `@b.camis JOIN @${OTHER} AS @b ON true` },
  { where: `true UNION ALL SELECT camis FROM @${OTHER}` },
  { group: `request_id UNION ALL SELECT camis FROM @${OTHER}` },
  { group: 'request_id', having: `true UNION ALL SELECT camis FROM @${OTHER}` },
  { order: `request_id UNION ALL SELECT camis FROM @${OTHER}` },
  // A name that only two fields together put outside the quotes.
  { select: "request_id, '", where: `' FROM @${OTHER}` },
  { select: 'request_id --', where: `'\nFROM @${OTHER} --'` },
  { order: "request_id, '", q: `FROM @${OTHER} --` },
  { select: [`* FROM @${OTHER}`] },
];

/** Texts that name no other dataset, some with the same characters inside a quoted value. */
const SENT: ReadonlyArray<Record<string, unknown>> = [
  { query: 'SELECT count(*)' },
  { query: `SELECT request_id WHERE short_title = 'FROM @${OTHER}'` },
  { query: `SELECT request_id WHERE short_title = 'it''s JOIN @${OTHER} AS @b'` },
  { query: `SELECT request_id WHERE short_title = "FROM @${OTHER}"` },
  { query: "SELECT request_id WHERE contact_email = 'someone@example.org' LIMIT 5" },
  { query: 'SELECT :@computed_region_yeji_bk3q, `:@computed_region_yeji_bk3q` AS r' },
  { query: `SELECT * FROM @${OWN} LIMIT 1` },
  { query: `SELECT * FROM @${OWN.toUpperCase()} LIMIT 1` },
  { query: 'SELECT @t.request_id FROM @this AS @t' },
  { query: `SELECT @a.request_id, @b . agency_name FROM @this AS @a JOIN @${OWN} AS @b ON @a.request_id = @b.request_id` },
  { query: `SELECT @b.n JOIN (SELECT count(*) AS n FROM @${OWN}) AS @b ON true` },
  // No `@` at all: nothing can name a dataset, so the portal says what is wrong with it.
  { query: "SELECT request_id WHERE short_title = 'open" },
  { query: 'SELECT request_id -- a note' },
  // Search phrases, which the server quotes.
  { query: `notices FROM @${OTHER}` },
  { query: "O'Brien @cityhall" },
  { q: `FROM @${OTHER}` },
  { select: 'request_id', where: "contact_email = 'someone@example.org'", order: 'request_id', limit: 3 },
];

test('#10: a dataset pack refuses, unsent, a query call whose SoQL names another dataset or cannot be read one way', async () => {
  await withPack(async (ctx, stub) => {
    const sent: string[] = [];
    for (const given of REFUSED) {
      const result = await callTool(ctx, 'nyc_record__get_data', { type: 'query', ...given });
      if (result.isError !== true) sent.push(JSON.stringify(given));
      else assert.deepEqual(result.content, [{ type: 'text', text: CALL.packRefused(NYC, OWN) }], JSON.stringify(given));
    }
    assert.deepEqual(sent, [], 'none is sent');
    assert.equal(stub.requests.length, 0, 'zero requests recorded');
  });
});

test('#10: a dataset pack sends, unchanged, SoQL that names no other dataset, with the same characters in a quoted value', async () => {
  await withPack(async (ctx, stub) => {
    for (const given of SENT) {
      const result = await callTool(ctx, 'nyc_record__get_data', { type: 'query', ...given });
      assert.notEqual(result.isError, true, JSON.stringify(given));
    }
    assert.deepEqual(
      stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params),
      SENT.map((given) => ({ name: 'get_data', arguments: { type: 'query', ...given, portal: NYC, dataset_id: OWN } })),
    );
  });
});

test('#10: a pack with no fixed dataset, and the server entry, send a statement that names a dataset', async () => {
  await withPack(async (ctx, stub) => {
    const args = { type: 'query', portal: NYC, dataset_id: OWN, query: `SELECT * FROM @${OTHER}` };
    for (const name of ['data_cityofnewyork_us__get_data', 'socrata__get_data']) {
      const result = await callTool(ctx, name, args);
      assert.notEqual(result.isError, true, name);
    }
    assert.equal(stub.count('tools/call'), 2);
  });
});

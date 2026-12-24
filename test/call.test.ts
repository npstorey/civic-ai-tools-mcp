// C1 (AC4), C2 (AC5), C3 (pins) and C5 (the cut): call_tool's work, against a local recording stub on 127.0.0.1.
// Every refusal is checked with zero requests recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { callTool, cutText, RESULT_CUT_CHARS, type CallContext, type CallResult } from '../dist/call.js';
import { createCatalog } from '../dist/catalog.js';
import { ServerClient } from '../dist/client.js';
import { SourceState } from '../dist/state.js';
import { CALL, CALL_TOOL } from '../dist/words.js';
import { at } from './root.js';
import { FIXTURE, NOT_CALLED, rowsResult, startStub, type CallReply, type Stub, type StubOptions } from './stub.js';

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const NYC = 'data.cityofnewyork.us';

interface Harness {
  readonly stub: Stub;
  readonly ctx: CallContext;
  readonly client: ServerClient;
  done(): Promise<void>;
}

async function harness(loaded: readonly string[], options: StubOptions = {}): Promise<Harness> {
  const stub = await startStub(options);
  const catalog = createCatalog({ server: stub.url });
  const state = new SourceState();
  for (const alias of loaded) state.loaded.add(alias);
  const client = new ServerClient({ endpoint: catalog.server, name: pkg.name, version: pkg.version });
  return {
    stub,
    client,
    ctx: { catalog, state, clients: { socrata: client, ckan: NOT_CALLED } },
    done: async () => {
      await client.close();
      await stub.close();
    },
  };
}

function textOf(result: CallResult, i = 0): string {
  const block = result.content[i] as { type?: string; text?: string } | undefined;
  assert.equal(block?.type, 'text');
  return block?.text ?? '';
}

const LOADED = ['data_cityofnewyork_us', 'nyc_record', 'socrata'];

test('C1 (AC4): another portal, a domain, another dataset and an out-of-pattern fetch id are each refused, zero requests', async () => {
  const h = await harness(LOADED);
  try {
    const refused: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', portal: 'data.cityofchicago.org' }],
      ['data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', domain: 'data.cityofchicago.org' }],
      ['data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', portal: NYC, domain: 'data.cityofchicago.org' }],
      ['nyc_record__get_data', { type: 'query', dataset_id: '43nn-pn8j' }],
      ['nyc_record__fetch', { id: `dataset:${NYC}:43nn-pn8j` }],
      ['nyc_record__fetch', { id: 'dg92-zbpx' }],
      ['data_cityofnewyork_us__fetch', { id: 'dataset:data.cityofchicago.org:ydr8-5enu' }],
      ['data_cityofnewyork_us__fetch', { id: 'https://data.cityofchicago.org/resource/ydr8-5enu.json' }],
    ];
    for (const [name, args] of refused) {
      const result = await callTool(h.ctx, name, args);
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args)} refused`);
      assert.match(textOf(result), /outside what its source reads, so it was not sent/);
      assert.match(textOf(result), new RegExp(`reads only the portal ${NYC.replaceAll('.', '\\.')}`));
    }
    assert.equal(h.stub.requests.length, 0, 'zero requests recorded');
  } finally {
    await h.done();
  }
});

test('C1 (AC4): an omitted portal is filled, and a pinned dataset; the recorder sees the pack values on the wire', async () => {
  const h = await harness(LOADED);
  try {
    const given = { type: 'query', dataset_id: '43nn-pn8j', select: 'camis,dba,boro,grade', limit: 3 };
    const before = JSON.stringify(given);
    const result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', given);
    assert.notEqual(result.isError, true, textOf(result));
    assert.equal(JSON.stringify(given), before, 'the caller\'s arguments are not changed');
    await callTool(h.ctx, 'nyc_record__get_data', { type: 'query', limit: 1 });
    await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', portal: ' Data.CityOfNewYork.us ' });
    await callTool(h.ctx, 'nyc_record__fetch', { id: `record:${NYC}:dg92-zbpx:row-1` });
    await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id: `dataset:${NYC}:43nn-pn8j` });
    const calls = h.stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params);
    assert.equal(calls.length, 5);
    assert.deepEqual(calls[0], { name: 'get_data', arguments: { ...given, portal: NYC } });
    assert.deepEqual(calls[1], { name: 'get_data', arguments: { type: 'query', limit: 1, portal: NYC, dataset_id: 'dg92-zbpx' } });
    assert.equal((calls[2]?.arguments as Record<string, unknown>).portal, ' Data.CityOfNewYork.us ', 'the same portal in another case is sent as given');
    assert.deepEqual(calls[3], { name: 'fetch', arguments: { id: `record:${NYC}:dg92-zbpx:row-1` } });
    assert.deepEqual(calls[4], { name: 'fetch', arguments: { id: `dataset:${NYC}:43nn-pn8j` } });
  } finally {
    await h.done();
  }
});

test('C1: the server entry itself takes any portal; its calls are not filtered', async () => {
  const h = await harness(LOADED);
  try {
    const result = await callTool(h.ctx, 'socrata__get_data', { type: 'query', portal: 'data.cityofchicago.org', dataset_id: 'ydr8-5enu' });
    assert.notEqual(result.isError, true, textOf(result));
    const call = h.stub.requests.find((r) => r.rpc === 'tools/call');
    assert.deepEqual(call?.params, { name: 'get_data', arguments: { type: 'query', portal: 'data.cityofchicago.org', dataset_id: 'ydr8-5enu' } });
  } finally {
    await h.done();
  }
});

test('C2 (AC5): a call to a source not in the loaded set is refused with a line naming load_source, zero requests', async () => {
  const h = await harness(['data_cityofnewyork_us']);
  try {
    for (const name of ['data_cityofchicago_org__get_data', 'nyc_record__fetch', 'socrata__get_data']) {
      const result = await callTool(h.ctx, name, { type: 'query' });
      assert.equal(result.isError, true, name);
      const alias = name.slice(0, name.indexOf('__'));
      assert.equal(textOf(result).split('\n').length, 1, 'one line');
      assert.match(textOf(result), new RegExp(`^${alias} is not loaded, so nothing was sent\\. Call load_source with "${alias}" first`));
    }
    assert.equal(h.stub.requests.length, 0);
  } finally {
    await h.done();
  }
});

test('C2: a name no source has, a bare name and a missing name are refused, zero requests', async () => {
  const h = await harness(LOADED);
  try {
    for (const [name, pattern] of [
      ['not_a_source__get_data', /No source this server can call has a tool by that name/],
      ['get_data', /More than one source has a tool by that name/],
      ['search', /Call it as socrata__search/],
      ['', /needs "name"/],
      [undefined, /needs "name"/],
    ] as const) {
      const result = await callTool(h.ctx, name, {});
      assert.equal(result.isError, true, String(name));
      assert.match(textOf(result), pattern);
    }
    assert.equal(h.stub.requests.length, 0);
  } finally {
    await h.done();
  }
});

function changedTools(): unknown[] {
  const tools = structuredClone(FIXTURE.tools) as Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
  const getData = tools.find((t) => t.name === 'get_data');
  assert.ok(getData);
  getData.inputSchema.properties.extra = { type: 'string' };
  return tools;
}

test('C3 (pins): a stub whose tool schema differs from the pins is refused at first contact, naming the difference; no tools/call', async () => {
  const h = await harness(LOADED, { tools: changedTools() });
  try {
    for (const name of ['data_cityofnewyork_us__get_data', 'socrata__get_data']) {
      const result = await callTool(h.ctx, name, { type: 'query', dataset_id: '43nn-pn8j' });
      assert.equal(result.isError, true, name);
      assert.match(textOf(result), /differs from the server this source was checked against, so the call was not sent/);
      assert.match(textOf(result), /tools\.get_data is "[0-9a-f]{64}" at the server, pinned "5b19e210[0-9a-f]{56}"/);
      assert.match(textOf(result), /127\.0\.0\.1:\d+/);
    }
    assert.equal(h.stub.count('tools/call'), 0, 'no tools/call is sent');
    assert.equal(h.stub.count('initialize'), 1, 'first contact happened once');
    assert.equal(h.stub.count('tools/list'), 1);
  } finally {
    await h.done();
  }
});

test('C3 (pins): a server version other than the pinned one is refused, naming it; the matching stub passes', async () => {
  const h = await harness(LOADED, { serverInfo: { name: 'socrata-mcp-server', version: '9.9.9' } });
  try {
    const result = await callTool(h.ctx, 'nyc_record__get_data', { type: 'query' });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /serverVersion is "9\.9\.9" at the server, pinned "0\.9\.2"/);
    assert.equal(h.stub.count('tools/call'), 0);
  } finally {
    await h.done();
  }
});

/** Rows of about 80 characters each. */
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ camis: String(40000000 + i), dba: `RESTAURANT ${i}`, boro: 'Queens', grade: 'A' }));

test('C5 (cut): a result over 50,000 characters is cut by rows, valid JSON, with the kept count stated', async () => {
  const big = rows(2000);
  for (const [label, payload] of [
    ['the server shape, compact', JSON.stringify({ data: big, returned_rows: big.length, has_more: true })],
    ['the server shape, indented', JSON.stringify({ data: big, returned_rows: big.length }, null, 2)],
    ['a top-level array', JSON.stringify(big)],
  ] as const) {
    assert.ok(payload.length > RESULT_CUT_CHARS, label);
    const reply: CallReply = { kind: 'result', result: { content: [{ type: 'text', text: payload }] } };
    const h = await harness(LOADED, { call: () => reply });
    try {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j' });
      assert.notEqual(result.isError, true, label);
      assert.equal(result.content.length, 2, `${label}: the rows, then the sentence`);
      const json = textOf(result, 0);
      const sentence = textOf(result, 1);
      assert.ok(json.length + sentence.length <= RESULT_CUT_CHARS, `${label}: within the limit, ${json.length + sentence.length}`);
      const parsed: unknown = JSON.parse(json);
      const kept = Array.isArray(parsed) ? parsed : (parsed as { data: unknown[] }).data;
      assert.ok(kept.length > 0 && kept.length < big.length, `${label}: cut by rows, kept ${kept.length}`);
      assert.deepEqual(kept, big.slice(0, kept.length), `${label}: the first rows, whole`);
      assert.match(sentence, new RegExp(`first ${kept.length} of ${big.length} rows, to stay within 50,000 characters`));
      if (!Array.isArray(parsed)) assert.equal((parsed as { returned_rows: number }).returned_rows, big.length, 'the server fields are kept');
    } finally {
      await h.done();
    }
  }
});

test('C5 (cut): a result within the limit is passed unchanged; a long text that is not JSON with rows is cut by characters', async () => {
  const small = rowsResult(rows(3));
  const h = await harness(LOADED, { call: () => ({ kind: 'result', result: small }) });
  try {
    const result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j' });
    assert.deepEqual(result.content, small.content);
  } finally {
    await h.done();
  }
  const long = 'x'.repeat(RESULT_CUT_CHARS + 10);
  const cut = cutText(long);
  assert.equal(cut.blocks.length, 2);
  assert.ok((cut.blocks[0]?.length ?? 0) + (cut.blocks[1]?.length ?? 0) <= RESULT_CUT_CHARS);
  assert.match(cut.blocks[1] ?? '', /cut at 50,000 characters/);
  assert.equal(cut.kept, undefined);
});

test('C4 through call_tool: a 429 is the plain sentence as an error result, one tools/call', async () => {
  const h = await harness(LOADED, { call: () => ({ kind: 'status', status: 429, headers: { 'retry-after': '20' } }) });
  try {
    const result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j' });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /asked for fewer requests.*wait 20 seconds/);
    assert.equal(h.stub.count('tools/call'), 1);
  } finally {
    await h.done();
  }
});

test('logs: a call logs names, sizes, counts, status codes and times; never an argument value, a row or query text', async () => {
  const marker = 'MARKER_VALUE_7d1e';
  const h = await harness(LOADED, { call: () => ({ kind: 'result', result: rowsResult([{ dba: `${marker}_ROW` }]) }) });
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', query: `SELECT ${marker}`, where: marker });
    await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j', portal: `${marker}.example` });
    await h.client.close();
  } finally {
    process.stderr.write = write;
    await h.done();
  }
  const log = lines.join('');
  assert.ok(!log.includes(marker), 'no value, row or query text');
  assert.ok(!log.includes('43nn-pn8j'), 'no dataset id');
  assert.match(log, /tool name=call_tool outcome=sent argBytes=\d+ resultBytes=\d+ ms=\d+/);
  assert.match(log, /tool name=call_tool outcome=pack-refused/);
  assert.match(log, /upstream method=POST rpc=initialize n=1 status=200 ms=\d+/);
  assert.match(log, /upstream method=POST rpc=tools\/call n=\d+ status=200/);
  assert.match(log, /upstream method=DELETE rpc=none n=\d+ status=200/);
});

test('F1 (a): a portal pack fetch with a bare four-by-four id is sent as dataset:<portal>:<id>', async () => {
  const h = await harness(LOADED);
  try {
    for (const id of ['43nn-pn8j', ' 43NN-PN8J ']) {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id });
      assert.notEqual(result.isError, true, textOf(result));
    }
    const calls = h.stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params);
    assert.deepEqual(calls, [
      { name: 'fetch', arguments: { id: `dataset:${NYC}:43nn-pn8j` } },
      { name: 'fetch', arguments: { id: `dataset:${NYC}:43NN-PN8J` } },
    ]);
  } finally {
    await h.done();
  }
});

test('F1 (b): a bare id that is not a four-by-four is refused unsent, naming both accepted forms with the portal', async () => {
  const h = await harness(LOADED);
  try {
    for (const id of ['43nn-pn8', 'restaurants', '', '43nn-pn8j:row-1']) {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id });
      assert.equal(result.isError, true, id);
      const text = textOf(result);
      assert.match(text, /outside what its source reads, so it was not sent/);
      assert.ok(text.includes(`dataset:${NYC}:<dataset id>`), text);
      assert.ok(text.includes(`record:${NYC}:<dataset id>:<row id>`), text);
    }
    assert.equal(h.stub.requests.length, 0);
  } finally {
    await h.done();
  }
});

test('F1 (c): a portal pack fetch id outside the accepted forms is refused with the forms named; nyc_record keeps its pattern', async () => {
  const h = await harness(LOADED);
  try {
    for (const id of [
      'dataset:data.cityofchicago.org:ydr8-5enu',
      'record:data.cityofchicago.org:ydr8-5enu:row-1',
      'https://data.cityofchicago.org/resource/ydr8-5enu.json',
      'data.cityofchicago.org:ydr8-5enu',
    ]) {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id });
      assert.equal(result.isError, true, id);
      assert.equal(textOf(result), `${CALL.packRefused(NYC, undefined)} ${CALL.fetchForms(NYC)}`, id);
    }
    for (const id of ['dg92-zbpx', '43nn-pn8j']) {
      const result = await callTool(h.ctx, 'nyc_record__fetch', { id });
      assert.equal(result.isError, true, `nyc_record ${id}`);
      assert.match(textOf(result), /outside what its source reads, so it was not sent/);
      assert.ok(!textOf(result).includes('<dataset id>'), `nyc_record ${id}: no forms sentence`);
    }
    assert.equal(h.stub.requests.length, 0);
  } finally {
    await h.done();
  }
});

// A pack whose fetch states no pattern sends a fetch identifier only in a form with one reading: dataset:<portal>:<id>,
// record:<portal>:<id>:<row id>, or a bare dataset id, which is sent as dataset:<portal>:<id>. A URL, a host:id
// pair, a prefix in another case or with white space inside it, another portal, and a dataset id that is not a
// four-by-four are refused before anything is sent.
const NOT_ONE_READING: readonly string[] = [
  'data.seattle.gov://u:abcd-1234@data.cityofnewyork.us/',
  'data.seattle.gov://abcd-1234@data.cityofnewyork.us',
  'data.seattle.gov://abcd-1234@data.cityofnewyork.us/x',
  'https://u:abcd-1234@data.cityofnewyork.us/',
  `https://${NYC}/d/abcd-1234`,
  `https://${NYC}/resource/abcd-1234.json`,
  `${NYC}/d/abcd-1234`,
  `${NYC}:abcd-1234`,
  `DATASET:${NYC}:abcd-1234`,
  `Dataset:${NYC}:abcd-1234`,
  `RECORD:${NYC}:abcd-1234:row-1`,
  `dataset :${NYC}:abcd-1234`,
  `dataset: ${NYC}:abcd-1234`,
  `dataset:${NYC} :abcd-1234`,
  `dataset:${NYC}: abcd-1234`,
  `dataset:\t${NYC}:abcd-1234`,
  `dataset:Data.CityOfNewYork.us:abcd-1234`,
  `dataset:${NYC}.example.org:abcd-1234`,
  `dataset:${NYC}:restaurants`,
  `dataset:${NYC}:abcd-1234:extra`,
  `dataset:${NYC}:`,
  `record:${NYC}:abcd-1234`,
  `record:${NYC}:abcd-1234:`,
  `record:${NYC}:abcd-1234:row-1:extra`,
  `record:${NYC}:rows:row-1`,
];

test('F1 (d): a portal pack fetch id is sent only in a form that names the pack\'s portal under one reading; every other form is refused unsent, the forms named', async () => {
  const h = await harness(LOADED);
  try {
    for (const id of NOT_ONE_READING) {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id });
      assert.equal(result.isError, true, `${id}: refused`);
      assert.equal(textOf(result), `${CALL.packRefused(NYC, undefined)} ${CALL.fetchForms(NYC)}`, id);
    }
    assert.equal(h.stub.requests.length, 0, 'zero requests recorded');
  } finally {
    await h.done();
  }
});

test('F1 (e): the accepted fetch forms are sent, exactly as the forms say', async () => {
  const h = await harness(LOADED);
  try {
    const accepted: ReadonlyArray<readonly [string, string]> = [
      [`dataset:${NYC}:43nn-pn8j`, `dataset:${NYC}:43nn-pn8j`],
      [`dataset:${NYC}:43NN-PN8J`, `dataset:${NYC}:43NN-PN8J`],
      [`record:${NYC}:43nn-pn8j:row-1`, `record:${NYC}:43nn-pn8j:row-1`],
      [`  dataset:${NYC}:43nn-pn8j\n`, `dataset:${NYC}:43nn-pn8j`],
      [' 43nn-pn8j ', `dataset:${NYC}:43nn-pn8j`],
    ];
    for (const [id] of accepted) {
      const result = await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id });
      assert.notEqual(result.isError, true, `${JSON.stringify(id)}: ${textOf(result)}`);
    }
    const calls = h.stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params);
    assert.deepEqual(
      calls,
      accepted.map(([, sent]) => ({ name: 'fetch', arguments: { id: sent } })),
    );
  } finally {
    await h.done();
  }
});

test('F1: the id fill is logged as a fill, with no value', async () => {
  const h = await harness(LOADED);
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await callTool(h.ctx, 'data_cityofnewyork_us__fetch', { id: '43nn-pn8j' });
  } finally {
    process.stderr.write = write;
    await h.done();
  }
  const log = lines.join('');
  assert.match(log, /tool name=call_tool outcome=sent .*filled=1/);
  assert.ok(!log.includes('43nn-pn8j'));
});

test('C4 through call_tool: a server\'s refusal reaches the model with its message, and no log line holds the message', async () => {
  const marker = 'MARKER_REFUSAL_5c2a';
  const h = await harness(LOADED, { call: () => ({ kind: 'error', code: -32602, message: `Invalid params: ${marker}` }) });
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  let result: CallResult;
  try {
    result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j' });
    await h.client.close();
  } finally {
    process.stderr.write = write;
    await h.done();
  }
  assert.equal(result.isError, true);
  assert.ok(textOf(result).startsWith(`The Socrata server refused the call: Invalid params: ${marker}`), textOf(result));
  const log = lines.join('');
  assert.ok(!log.includes(marker), 'no log line holds the message');
  assert.match(log, /tool name=call_tool outcome=client-failed/);
});

// G3 D5: a pack fixed to one dataset reads only that dataset. Of the types its get_data offers (catalog, metadata,
// query, metrics), the Socrata server's catalog branch reads the whole portal and passes no dataset id on; the other
// three read the dataset_id the pack fills or holds.
test('D5: a dataset pack\'s catalog search is refused unsent, naming the base server\'s catalog search; a portal pack\'s is sent', async () => {
  const h = await harness(LOADED);
  try {
    for (const type of ['catalog', 'Catalog', ' catalog ']) {
      const result = await callTool(h.ctx, 'nyc_record__get_data', { type, query: 'restaurants' });
      assert.equal(result.isError, true, type);
      assert.match(textOf(result), /reads only the dataset dg92-zbpx/, type);
      assert.match(textOf(result), /catalog search covers the whole portal/, type);
      assert.match(textOf(result), /\bsocrata\b/, `${type}: names the base server`);
      assert.match(textOf(result), /not sent/, type);
      assert.equal(textOf(result), CALL.catalogRefused(NYC, 'dg92-zbpx', 'socrata'), type);
    }
    for (const args of [{ query: 'restaurants' }, { type: 'rows' }, { type: 7 }]) {
      const result = await callTool(h.ctx, 'nyc_record__get_data', args);
      assert.equal(result.isError, true, JSON.stringify(args));
      assert.match(textOf(result), /not sent/, JSON.stringify(args));
    }
    assert.equal(h.stub.requests.length, 0, 'zero requests recorded');
    const portalPack = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'catalog', query: 'restaurants' });
    assert.notEqual(portalPack.isError, true, textOf(portalPack));
    const calls = h.stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params);
    assert.deepEqual(calls, [{ name: 'get_data', arguments: { type: 'catalog', query: 'restaurants', portal: NYC } }]);
  } finally {
    await h.done();
  }
});

test('D5: a dataset pack\'s metadata, query and metrics calls are sent, each with the pack\'s dataset', async () => {
  const h = await harness(LOADED);
  try {
    for (const type of ['metadata', 'query', 'metrics']) {
      const result = await callTool(h.ctx, 'nyc_record__get_data', { type });
      assert.notEqual(result.isError, true, `${type}: ${textOf(result)}`);
    }
    const calls = h.stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params);
    assert.deepEqual(
      calls,
      ['metadata', 'query', 'metrics'].map((type) => ({ name: 'get_data', arguments: { type, portal: NYC, dataset_id: 'dg92-zbpx' } })),
    );
  } finally {
    await h.done();
  }
});

// G3 D6 (F10): "cut" is said only when rows were dropped. A JSON result with rows that is over the limit only for
// its layout, and fits whole once written again, keeps every row, and its sentence says it was re-formatted.
test('F10: a JSON result over the limit only for its layout keeps every row, says it was re-formatted, and says no "cut"', async () => {
  const all = rows(300);
  const wide = JSON.stringify(all, null, 10);
  assert.ok(wide.length > RESULT_CUT_CHARS, 'the rows written with ten spaces are over the limit');
  assert.ok(JSON.stringify(all, null, 2).length < RESULT_CUT_CHARS - 1000, 'the rows fit when written with two spaces');
  const out = cutText(wide);
  assert.equal(out.blocks.length, 2);
  assert.deepEqual(JSON.parse(out.blocks[0] ?? ''), all, 'every row kept');
  assert.equal(out.kept, undefined);
  const reformatted = (CALL as unknown as { reformatted?: (limit: string) => string }).reformatted;
  assert.equal(typeof reformatted, 'function', 'CALL.reformatted is the sentence');
  assert.equal(out.blocks[1], reformatted?.(RESULT_CUT_CHARS.toLocaleString('en-US')));
  assert.doesNotMatch(out.blocks[1] ?? '', /\bcut\b/);
  assert.ok((out.blocks[0]?.length ?? 0) + (out.blocks[1]?.length ?? 0) <= RESULT_CUT_CHARS);

  const h = await harness(LOADED, { call: () => ({ kind: 'result', result: { content: [{ type: 'text', text: wide }] } }) });
  try {
    const result = await callTool(h.ctx, 'data_cityofnewyork_us__get_data', { type: 'query', dataset_id: '43nn-pn8j' });
    assert.deepEqual(JSON.parse(textOf(result, 0)), all);
    assert.equal(textOf(result, 1), out.blocks[1]);
  } finally {
    await h.done();
  }
});

test('F10: when rows are dropped the sentence says cut, with the rows kept of the total', () => {
  const all = rows(2000);
  const out = cutText(JSON.stringify(all));
  assert.ok(out.kept !== undefined && out.total === 2000 && out.kept < 2000);
  assert.equal(out.blocks[1], CALL.cutRows(out.kept, 2000, RESULT_CUT_CHARS.toLocaleString('en-US')));
});

test('F10: call_tool\'s description names both cuts: by rows for JSON with rows, by characters for any other text', () => {
  const d = CALL_TOOL.description(RESULT_CUT_CHARS.toLocaleString('en-US'));
  assert.match(d, /JSON with rows is cut by rows/);
  assert.match(d, /any other text is cut by characters/);
  assert.match(d, /the result says so/);
});

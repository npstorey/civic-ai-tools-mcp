// A long CKAN answer: cut by whole rows, in the shapes the CKAN server's tools answer in JSON (server version 0.4.146),
// with a sentence that says so. The server cuts its own long answers too, and marks that with two fields; a sentence says
// that as well.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../dist/catalog.js';
import { callTool, RESULT_CUT_CHARS } from '../dist/call.js';
import type { ServerClient } from '../dist/client.js';
import { createRuntime } from '../dist/server.js';
import { CKAN_FIXTURE, NOT_CALLED } from './stub.js';

type Answer = Record<string, unknown>;

/** The blocks call_tool returns when the server answers `text`. */
async function blocks(tool: string, text: string): Promise<string[]> {
  const ckanClient = {
    firstContact: async () => ({ observed: { serverName: 'ckan-mcp-server', tools: CKAN_FIXTURE.tools }, protocolVersion: undefined }),
    callTool: async () => ({ content: [{ type: 'text', text }] }),
  } as unknown as ServerClient;
  const runtime = createRuntime(createCatalog({}), { client: NOT_CALLED as unknown as ServerClient, ckanClient });
  runtime.state.loaded.add('ckan');
  const r = await callTool(runtime, `ckan__${tool}`, { server_url: 'https://data.boston.gov', sql: 'SELECT 1' });
  return (r.content as Array<{ text: string }>).map((b) => b.text);
}

const many = (n: number, more: Answer = {}): Answer[] => Array.from({ length: n }, (_, i) => ({ id: i, name: `row ${i}`, note: 'x'.repeat(100), ...more }));

/** Each tool with rows: the key of its rows, what they are, its other fields, and what the sentence says to do next. */
const SHAPES: ReadonlyArray<readonly [tool: string, key: string, unit: string, beside: Answer, next: string]> = [
  ['ckan_package_search', 'results', 'datasets', { count: 9000 }, 'For more datasets, page with start and a smaller rows.'],
  ['ckan_find_relevant_datasets', 'results', 'datasets', { query: 'q', total_results: 9000, returned: 900 }, 'Ask for a smaller limit, or use a narrower query.'],
  ['ckan_package_show', 'resources', 'resources', { id: 'a', title: 'A' }, 'ckan_list_resources lists the resources of a dataset, and its format_filter lists those of one format.'],
  ['ckan_list_resources', 'resources', 'resources', { dataset_id: 'a', total_resources: 900 }, 'To list the resources of one format, use format_filter.'],
  ['ckan_datastore_search', 'records', 'rows', { resource_id: 'a', fields: [{ id: 'id', type: 'int' }], total: 9000 }, 'For more rows, ask for fewer fields, or page with offset.'],
  ['ckan_datastore_search_sql', 'records', 'rows', { resource_id: null, fields: [{ id: 'id', type: 'int' }], total: 0 }, 'For more rows, select fewer columns, or page with LIMIT and OFFSET.'],
];

for (const [tool, key, unit, beside, next] of SHAPES) {
  test(`CKAN rows: a long JSON answer of ${tool} is cut by whole ${unit}, and says so`, async () => {
    const answer = { ...beside, [key]: many(900) };
    const [json = '', sentence = '', ...rest] = await blocks(tool, JSON.stringify(answer, null, 2));
    const out = JSON.parse(json) as Answer;
    const kept = out[key] as Answer[];
    assert.ok(kept.length > 100 && kept.length < 900, `${kept.length} kept`);
    assert.deepEqual(out, { ...beside, [key]: many(kept.length) }, 'whole rows, the first ones, and every other field');
    assert.equal(
      sentence,
      `This result was cut to its first ${kept.length} of 900 ${unit}, to stay within 50,000 characters. The fields beside the ${unit} are the server's, for the whole answer. ${next}`,
    );
    assert.deepEqual(rest, []);
    assert.ok(json.length + sentence.length <= RESULT_CUT_CHARS);
  });

  test(`CKAN rows: an answer of ${tool} that the server cut itself is passed as given, with a sentence that says so`, async () => {
    const text = JSON.stringify({ ...beside, [key]: many(20), _truncated: true, _original_count: 700 });
    assert.deepEqual(await blocks(tool, text), [text, `The CKAN server cut this answer to its first 20 of 700 ${unit}, to stay within its own limit. ${next}`]);
  });

  test(`CKAN rows: when the server's cut left none of the ${unit} of ${tool}, the sentence gives no count`, async () => {
    const text = JSON.stringify({ ...beside, [key]: [], _truncated: true, _original_count: 7 });
    assert.deepEqual(await blocks(tool, text), [text, `The CKAN server cut this answer to stay within its own limit, so it is not complete. ${next}`]);
  });

  test(`CKAN rows: a short answer of ${tool} is passed as given`, async () => {
    const text = JSON.stringify({ ...beside, [key]: many(3) }, null, 2);
    assert.deepEqual(await blocks(tool, text), [text]);
  });

  test(`CKAN rows: a long Markdown answer of ${tool} is cut by characters, and says so`, async () => {
    const [text = '', sentence = ''] = await blocks(tool, `${'| a | b |\n'.repeat(5000)}\n\n... [Response truncated at 50000 characters]`);
    assert.ok('| a | b |\n'.repeat(5000).startsWith(text));
    assert.equal(sentence, `This result was cut at 50,000 characters, so it ends mid-way and is not complete. ${next}`);
    assert.ok(text.length + sentence.length <= RESULT_CUT_CHARS);
  });
}

test('CKAN rows: when both cut an answer, both sentences fit within the limit with the rows', async () => {
  for (const [tool, key] of [['ckan_datastore_search', 'records'], ['ckan_package_search', 'results']] as const) {
    const out = await blocks(tool, JSON.stringify({ [key]: many(900), _truncated: true, _original_count: 5000 }));
    assert.equal(out.length, 3);
    const kept = ((JSON.parse(out[0] ?? '') as Answer)[key] as unknown[]).length;
    assert.ok(out[1]?.startsWith(`This result was cut to its first ${kept} of 900 `) && out[1].includes('to stay within 50,000 characters'), out[1]);
    assert.ok(out[2]?.startsWith('The CKAN server cut this answer to its first 900 of 5000 '), out[2]);
    const chars = out.reduce((n, b) => n + b.length, 0);
    assert.ok(chars <= RESULT_CUT_CHARS && chars > RESULT_CUT_CHARS - 400, `${chars} characters`);
  }
  const long = await blocks('ckan_package_show', JSON.stringify({ notes: 'x'.repeat(60_000), resources: many(2), _truncated: true, _original_count: 9 }));
  assert.ok(long.reduce((n, b) => n + b.length, 0) <= RESULT_CUT_CHARS);
});

test('CKAN rows: a JSON answer whose rows are not what makes it long is cut by characters, and says so', async () => {
  const [, sentence = ''] = await blocks('ckan_package_show', JSON.stringify({ id: 'a', notes: 'x'.repeat(60_000), resources: many(2) }));
  assert.match(sentence, /^This result was cut at 50,000 characters, so it ends mid-way and is not complete\./);
});

test('CKAN rows: an answer that is only over the limit for its layout keeps every row, and says that it was written again', async () => {
  const answer = { total: 250, records: many(250) };
  const [json = '', sentence = ''] = await blocks('ckan_datastore_search', JSON.stringify(answer, null, 10));
  assert.deepEqual(JSON.parse(json), answer);
  assert.match(sentence, /keeps every row/);
});

// The check of the CKAN server at first contact: the server must have the seven tools and take what this package offers
// of them. What the server adds or words in another way passes. Each case runs against a local stub on 127.0.0.1 whose
// tool list is the live one (test/fixtures/ckan-tools.json, server version 0.4.146) with one change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../dist/catalog.js';
import { callTool } from '../dist/call.js';
import { createRuntime } from '../dist/server.js';
import { connect } from './mcp.js';
import { CKAN_FIXTURE, CKAN_STUB, startStub } from './stub.js';

type Schema = Record<string, unknown>;
interface Tool {
  name: string;
  description: string;
  inputSchema: { properties: Record<string, Schema>; required: string[] } & Schema;
}

/** The live tool list with `change` made to a copy. */
function changed(change: (tool: (name: string) => Tool, tools: Tool[]) => Tool[] | void): Tool[] {
  const tools = structuredClone(CKAN_FIXTURE.tools) as Tool[];
  const tool = (name: string): Tool => {
    const found = tools.find((t) => t.name === name);
    assert.ok(found, name);
    return found;
  };
  return change(tool, tools) ?? tools;
}

const args = (t: Tool): Record<string, Schema> => t.inputSchema.properties;

/** Loads ckan, then calls a tool as if it had been loaded, against a server with `tools`. */
async function against(tools: readonly unknown[]): Promise<{ load: string; loadFailed: boolean; call: string; callFailed: boolean; calls: number }> {
  const stub = await startStub({ ...CKAN_STUB, tools });
  const catalog = createCatalog({ ckanServer: stub.url });
  const runtime = createRuntime(catalog, { allow: { sources: new Set(['ckan']), servers: new Set() } });
  const c = await connect(runtime, { era: 'legacy' });
  try {
    const load = await c.call('load_source', { alias: 'ckan' });
    runtime.state.loaded.add('ckan');
    const call = await callTool(runtime, 'ckan__ckan_status_show', { server_url: 'https://data.boston.gov' });
    return { load: load.text, loadFailed: load.isError, call: JSON.stringify(call.content), callFailed: call.isError === true, calls: stub.count('tools/call') };
  } finally {
    await c.close();
    await stub.close();
  }
}

const PASSES: ReadonlyArray<readonly [string, Tool[]]> = [
  ['the live tool list', changed(() => undefined)],
  ['a tool more', changed((_, tools) => [...tools, { name: 'ckan_new_tool', description: 'x', inputSchema: { type: 'object', properties: {}, required: ['x'] } }])],
  ['an optional argument more', changed((t) => void (args(t('ckan_package_show')).include_extras = { type: 'boolean' }))],
  ['other descriptions', changed((_, tools) => void tools.forEach((t) => (t.description = 'other words')))],
  ['an argument that takes one type more', changed((t) => void (args(t('ckan_package_search')).q = { anyOf: [{ type: 'string' }, { type: 'object' }] }))],
  ['types given as a list', changed((t) => void (args(t('ckan_package_search')).sort = { type: ['null', 'string'] }))],
  ['a number where a whole number was', changed((t) => void (args(t('ckan_package_search')).rows = { type: 'number' }))],
  ['an enum with a value more', changed((t) => void (args(t('ckan_package_show')).response_format = { type: 'string', enum: ['csv', 'json', 'markdown'] }))],
  ['an enum split over two alternatives', changed((t) => void (args(t('ckan_package_show')).response_format = { anyOf: [{ const: 'json' }, { type: 'string', enum: ['markdown'] }] }))],
  ['an argument that takes anything', changed((t) => void (args(t('ckan_datastore_search')).filters = {}))],
  ['a required argument made optional', changed((t) => void (t('ckan_package_show').inputSchema.required = ['server_url']))],
  ['the withheld argument gone', changed((t) => void delete args(t('ckan_list_resources')).check_source_portal)],
  ['the withheld argument changed', changed((t) => void (args(t('ckan_list_resources')).check_source_portal = { $ref: '#/x' }))],
];

for (const [what, tools] of PASSES) {
  test(`CKAN server check: ${what} passes`, async () => {
    const r = await against(tools);
    assert.equal(r.loadFailed, false, r.load);
    assert.equal(r.callFailed, false, r.call);
    assert.equal(r.calls, 1);
  });
}

const REFUSED: ReadonlyArray<readonly [string, Tool[], string]> = [
  ['a missing tool', changed((_, tools) => tools.filter((t) => t.name !== 'ckan_datastore_search_sql')), 'it has no tool ckan_datastore_search_sql'],
  ['a removed argument', changed((t) => void delete args(t('ckan_datastore_search')).offset), 'ckan_datastore_search has no argument offset'],
  ['a type changed', changed((t) => void (args(t('ckan_datastore_search')).limit = { type: 'string' })), 'ckan_datastore_search takes less in limit than this package offers'],
  ['a number narrowed to one of two types', changed((t) => void (args(t('ckan_datastore_search')).sort = { type: 'integer' })), 'ckan_datastore_search takes less in sort than this package offers'],
  ['a list of another type', changed((t) => void (args(t('ckan_datastore_search')).fields = { type: 'array', items: { type: 'integer' } })), 'ckan_datastore_search takes less in fields than this package offers'],
  ['an enum with a value less', changed((t) => void (args(t('ckan_package_show')).response_format = { type: 'string', enum: ['markdown'] })), 'ckan_package_show takes less in response_format than this package offers'],
  ['an enum where any text was taken', changed((t) => void (args(t('ckan_package_search')).sort = { type: 'string', enum: ['name asc'] })), 'ckan_package_search takes less in sort than this package offers'],
  ['an object that takes fewer keys', changed((t) => void (args(t('ckan_datastore_search')).filters = { type: 'object', additionalProperties: false })), 'ckan_datastore_search takes less in filters than this package offers'],
  ['an object that lost a key', changed((t) => void delete ((args(t('ckan_find_relevant_datasets')).weights as Schema).properties as Schema).title), 'ckan_find_relevant_datasets takes less in weights than this package offers'],
  ['an object with a key now required', changed((t) => void ((args(t('ckan_find_relevant_datasets')).weights as Schema).required = ['title'])), 'ckan_find_relevant_datasets takes less in weights than this package offers'],
  ['a new required argument', changed((t) => void ((args(t('ckan_status_show')).region = { type: 'string' }), t('ckan_status_show').inputSchema.required.push('region'))), 'ckan_status_show requires region, which this package does not'],
  ['an optional argument now required', changed((t) => void t('ckan_datastore_search').inputSchema.required.push('limit')), 'ckan_datastore_search requires limit, which this package does not'],
  ['the withheld argument now required', changed((t) => void t('ckan_list_resources').inputSchema.required.push('check_source_portal')), 'ckan_list_resources requires check_source_portal, which this package does not'],
  ['an argument given by reference', changed((t) => void (args(t('ckan_package_show')).id = { $ref: '#/$defs/id' })), "the schema of ckan_package_show's argument id cannot be read"],
  ['an argument given by a combination', changed((t) => void (args(t('ckan_package_show')).id = { type: 'string', not: { const: 'x' } })), "the schema of ckan_package_show's argument id cannot be read"],
  ['an argument that takes nothing', changed((t) => void ((args(t('ckan_package_show')) as Record<string, unknown>).id = false)), 'ckan_package_show takes less in id than this package offers'],
  ['a tool whose arguments cannot be read', changed((t) => void (t('ckan_package_show').inputSchema.allOf = [{}])), 'the schema of ckan_package_show cannot be read'],
  ['a tool whose arguments are limited to fixed values', changed((t) => void (t('ckan_package_show').inputSchema.enum = [{}])), 'the schema of ckan_package_show cannot be read'],
  ['a tool whose arguments are one fixed value', changed((t) => void (t('ckan_package_show').inputSchema.const = {})), 'the schema of ckan_package_show cannot be read'],
];

for (const [what, tools, words] of REFUSED) {
  test(`CKAN server check: ${what} is refused before any call, naming the tool and the argument`, async () => {
    const r = await against(tools);
    assert.equal(r.loadFailed, true, r.load.slice(0, 200));
    assert.match(r.load, /^ckan was not loaded\. The CKAN server at 127\.0\.0\.1:\d+ does not fit what this package offers of it, so the call was not sent\. Differences: /);
    assert.ok(r.load.includes(`Differences: ${words}.`), r.load.slice(0, 400));
    assert.equal(r.callFailed, true);
    assert.ok(r.call.includes(words), r.call);
    assert.equal(r.calls, 0, 'no call sent');
  });
}

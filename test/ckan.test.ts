// The CKAN server beside the Socrata server: found, described, approved, loaded and called by the same four tools. Each
// test runs against two local stubs on 127.0.0.1, one for each server, and nothing is sent anywhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PassThrough } from 'node:stream';
import { Client, type ElicitResult } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { approvalForm } from '../dist/approval.js';
import { createCatalog, type Catalog } from '../dist/catalog.js';
import { describeSource } from '../dist/describe.js';
import { createRuntime, type Runtime, type RuntimeOptions } from '../dist/server.js';
import { parseSettings, SettingsError } from '../dist/settings.js';
import { LOAD } from '../dist/words.js';
import { at } from './root.js';
import { connect, ERAS, type Connection, type ConnectOptions } from './mcp.js';
import { assertGolden, callText, openSession } from './session.js';
import { CKAN_STUB, startStub, type Stub, type StubOptions } from './stub.js';

const CKAN = 'ckan';
const PACK = 'data_cityofnewyork_us';
const SERVER = 'socrata';
const TOOLS = [
  'ckan__ckan_package_search',
  'ckan__ckan_find_relevant_datasets',
  'ckan__ckan_package_show',
  'ckan__ckan_list_resources',
  'ckan__ckan_datastore_search',
  'ckan__ckan_datastore_search_sql',
  'ckan__ckan_status_show',
];
const WITHHELD = 'check_source_portal';
const SCOPE = 'until the app is closed (in Claude Code, until it exits)';
const HOSTS =
  "Each call names one portal, by its address, in server_url. The CKAN server reads only the portals its operator lists, and refuses a call that names any other. For dati.gov.it, opendata.swiss and govdata.de, it reads the portal at the address of that portal's API. A portal may redirect a call, at most five times, and only to a portal on the same list.";
const FIND_PORTAL = "To find a place's CKAN portal, call find_source with the place: it searches the list of CKAN portals this server carries, dated 2026-10-12.";
const OTHER_PLACES = `${FIND_PORTAL} The operator's own list decides what a call can reach.`;

/** What is said in their place of a server at another address, whose portals are its own. */
const hostsAt = (host: string): string =>
  `Each call names one portal, by its address, in server_url. The CKAN server at ${host} decides which portals it reads. What the inventory or the guidance says of a list of portals is said of the server at ckan-mcp.civicaitools.org, the release's default address.`;
const otherPlacesAt = (host: string): string =>
  `${FIND_PORTAL} That list was made for the server at ckan-mcp.civicaitools.org; the CKAN server at ${host} decides which portals it reads.`;
/** What holds of the server at the default address only. */
const DEFAULT_ONLY = /opendata\.swiss|five times|reads only the portals its operator lists, and refuses/;

interface Setup {
  readonly socrata: Stub;
  readonly ckan: Stub;
  readonly catalog: Catalog;
  readonly runtime: Runtime;
  open(options: ConnectOptions): Promise<Connection>;
  done(): Promise<void>;
}

async function setup(options: RuntimeOptions = {}, stub: StubOptions = {}): Promise<Setup> {
  const socrata = await startStub();
  const ckan = await startStub({ ...CKAN_STUB, ...stub });
  const catalog = createCatalog({ server: socrata.url, ckanServer: ckan.url });
  const runtime = createRuntime(catalog, options);
  const open: Connection[] = [];
  return {
    socrata,
    ckan,
    catalog,
    runtime,
    open: async (o) => {
      const c = await connect(runtime, o);
      open.push(c);
      return c;
    },
    done: async () => {
      for (const c of open) await c.close();
      await socrata.close();
      await ckan.close();
    },
  };
}

const accept = (content: ElicitResult['content'] = {}) => (): ElicitResult => ({ action: 'accept', content });
const decline = (): ElicitResult => ({ action: 'decline' });
const allow = (...sources: string[]): RuntimeOptions => ({ allow: { sources: new Set(sources), servers: new Set() } });

test('CKAN search: find_source for Boston data returns ckan', async () => {
  const s = await openSession();
  try {
    for (const query of ['boston data', 'boston 311 service requests', 'boston building permits']) {
      assert.match(await callText(s, 'find_source', { query }), /^- ckan: /m, query);
    }
    assertGolden('find-boston-311.txt', `${await callText(s, 'find_source', { query: 'boston 311 service requests' })}\n`);
  } finally {
    await s.close();
  }
});

test('CKAN describe: the hosts a call can reach, the server it runs on, no withheld argument; equals describe-ckan.txt', () => {
  const { text, found } = describeSource(createCatalog({}), CKAN);
  assert.equal(found, true);
  assert.ok(text.includes(HOSTS), text);
  assert.ok(text.includes(OTHER_PLACES), text);
  assert.match(text, /a remote CKAN MCP server at ckan-mcp\.civicaitools\.org/);
  assert.match(text, /The operator of the CKAN MCP server\./);
  assert.ok(!text.includes(WITHHELD), text);
  assertGolden('describe-ckan.txt', `${text}\n`);
});

test('CKAN describe and form: with another address, the server there decides which portals it reads', () => {
  const catalog = createCatalog({ ckanServer: 'https://ckan.example.org/mcp' });
  const { text } = describeSource(catalog, CKAN);
  assert.ok(text.includes(`${hostsAt('ckan.example.org')} ${otherPlacesAt('ckan.example.org')}`), text);
  assert.doesNotMatch(text, DEFAULT_ONLY);
  const entry = catalog.byAlias.get(CKAN);
  assert.ok(entry);
  const { message } = approvalForm(catalog, entry, createRuntime(catalog).approvals);
  assert.ok(message.includes('the server sends the query on to that portal. The server at ckan.example.org decides which portals it reads.'), message);
  assert.doesNotMatch(message, /its operator lists/);
});

test('CKAN form: with the default address, it says that the server reads only the portals its operator lists', () => {
  const catalog = createCatalog({});
  const entry = catalog.byAlias.get(CKAN);
  assert.ok(entry);
  assert.match(approvalForm(catalog, entry, createRuntime(catalog).approvals).message, /It reads only the portals its operator lists\./);
});

for (const era of ERAS) {
  test(`CKAN load (${era}): nothing is sent before the person accepts, then seven tools, the hosts and the sentence on other places`, async () => {
    const s = await setup();
    try {
      let sentWhileAsked = -1;
      const c = await s.open({
        era,
        answer: () => {
          sentWhileAsked = s.ckan.requests.length + s.socrata.requests.length;
          return accept()();
        },
      });
      const r = await c.call('load_source', { alias: CKAN });
      assert.equal(r.isError, false, r.text);
      assert.equal(sentWhileAsked, 0, 'nothing sent while the form awaits an answer');
      assert.ok(r.text.startsWith(`Loaded ${CKAN} (`), r.text);
      assert.ok(r.text.includes(LOAD.byForm), r.text);
      const names = r.text.slice(r.text.indexOf(LOAD.toolsHeading), r.text.indexOf(LOAD.schemasHeading));
      assert.deepEqual([...names.matchAll(/^- (\S+)$/gm)].map((m) => m[1]), TOOLS);
      for (const name of TOOLS) {
        const line = r.text.split('\n').find((l) => l.startsWith(`{"type":"function","function":{"name":"${name}"`));
        assert.ok(line !== undefined, `the schema of ${name}`);
        assert.equal(Object.hasOwn((JSON.parse(line) as { function: { parameters: { properties: object } } }).function.parameters.properties, WITHHELD), false);
      }
      assert.ok(!r.text.includes(WITHHELD), 'the withheld argument is named nowhere: not in a schema, a description or the guidance');
      assert.ok(r.text.includes(hostsAt(new URL(s.ckan.url).host)), r.text);
      assert.ok(r.text.includes(otherPlacesAt(new URL(s.ckan.url).host)), r.text);
      assert.doesNotMatch(r.text, DEFAULT_ONLY);
      assert.ok(r.text.includes('ckan_datastore_search_sql takes one SELECT or WITH statement, with no INSERT, UPDATE, DELETE, MERGE or INTO outside quotes. A call with any other SQL is not sent. Write a column or table named insert, update, delete, merge or into in double quotes.'), r.text);
      assert.deepEqual(s.ckan.requests.map((q) => q.rpc), ['initialize', 'notifications/initialized', 'tools/list'], 'no prompt is asked for');
      assert.equal(s.socrata.requests.length, 0, 'nothing sent to the Socrata server');
    } finally {
      await s.done();
    }
  });

  test(`CKAN approval (${era}): a decline sends nothing, and the text names no other server`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: decline });
      const r = await c.call('load_source', { alias: CKAN });
      assert.equal(r.text, `${LOAD.declined(CKAN, undefined)}\n\n${s.catalog.provenanceLine}`);
      const call = await c.call('call_tool', { name: 'ckan__ckan_status_show', arguments: { server_url: 'https://data.boston.gov' } });
      assert.match(call.text, /^ckan is not loaded, so nothing was sent\./);
      assert.equal(s.ckan.requests.length + s.socrata.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`CKAN approval (${era}): the form has no box, says that each call names its portal, and equals form-ckan.txt`, async () => {
    const catalog = createCatalog({});
    const never = async (): Promise<never> => assert.fail('nothing is sent');
    const none = { firstContact: never, callTool: never, getPrompt: never };
    const c = await connect(createRuntime(catalog, { client: none, ckanClient: none }), { era, answer: decline });
    try {
      await c.call('load_source', { alias: CKAN });
      const form = c.forms[0];
      assert.ok(form !== undefined, 'a form was shown');
      assert.deepEqual(form.requestedSchema.properties, {});
      assert.match(form.message, /Each call names its portal/);
      assert.ok(form.message.includes(SCOPE), form.message);
      assert.doesNotMatch(form.message, /Socrata MCP server/);
      assertGolden('form-ckan.txt', `${form.message}\n`);
    } finally {
      await c.close();
    }
  });

  test(`CKAN approval (${era}): one acceptance lasts for the process, and covers no Socrata source, even with a box value sent back`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept({ allServer: true }) });
      const loaded = await c.call('load_source', { alias: CKAN });
      assert.ok(loaded.text.includes(LOAD.byForm), loaded.text);
      const again = await s.open({ era, answer: decline });
      assert.equal((await again.call('load_source', { alias: CKAN })).text, `${LOAD.alreadyLoaded(CKAN)}\n\n${s.catalog.provenanceLine}`);
      const call = await again.call('call_tool', { name: 'ckan__ckan_status_show', arguments: { server_url: 'https://data.boston.gov' } });
      assert.deepEqual(call, { text: 'a CKAN answer', isError: false });
      assert.equal(again.forms.length, 0, 'not asked again');
      for (const alias of [SERVER, PACK]) await again.call('load_source', { alias });
      assert.equal(again.forms.length, 2, 'each Socrata source asks');
      assert.equal(s.socrata.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`CKAN approval (${era}): every source on the Socrata server, by its box, does not cover CKAN`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept({ allServer: true }) });
      assert.ok((await c.call('load_source', { alias: PACK })).text.includes(LOAD.byFormServer(s.catalog.byAlias.get(SERVER)?.displayName ?? '')));
      const d = await s.open({ era, answer: decline });
      await d.call('load_source', { alias: CKAN });
      assert.equal(d.forms.length, 1, 'CKAN asks');
      assert.equal(s.ckan.requests.length, 0);
    } finally {
      await s.done();
    }
  });
}

test('CKAN approval: an approval whose load failed still stands, and the next load does not ask', async () => {
  const s = await setup({}, { raw: { initialize: { status: 500, body: () => '' } } });
  try {
    const c = await s.open({ era: 'modern', answer: accept() });
    const r = await c.call('load_source', { alias: CKAN });
    assert.equal(r.isError, true);
    assert.match(r.text, /^ckan was not loaded\. The CKAN server answered with HTTP status 500/);
    await c.call('load_source', { alias: CKAN });
    assert.equal(c.forms.length, 1);
  } finally {
    await s.done();
  }
});

test('CKAN approval: --allow ckan loads it with no form; --allow server:socrata does not cover it, and the text gives the one line to add', async () => {
  const bySetting = await setup(allow(CKAN));
  try {
    const r = await (await bySetting.open({ era: 'legacy' })).call('load_source', { alias: CKAN });
    assert.ok(r.text.includes(LOAD.byAllow('--allow ckan')), r.text);
  } finally {
    await bySetting.done();
  }
  const byServer = await setup({ allow: { sources: new Set(), servers: new Set([SERVER]) } });
  try {
    const r = await (await byServer.open({ era: 'legacy' })).call('load_source', { alias: CKAN });
    assert.match(r.text, /^ckan was not loaded, and nothing was sent to it/);
    assert.match(r.text, /adds --allow ckan to this server's arguments/);
    assert.doesNotMatch(r.text, /server:/);
    assert.equal(byServer.ckan.requests.length, 0);
  } finally {
    await byServer.done();
  }
});

test('CKAN statement: one is shown when it is carried for the server\'s host, and says which server', async () => {
  const s = await setup();
  const statement = { host: new URL(s.ckan.url).host, text: 'A fixture statement.', url: 'https://operator.example/statement', readOn: '2026-01-02' };
  const runtime = createRuntime(s.catalog, { ckanStatement: statement });
  const c = await connect(runtime, { era: 'modern', answer: decline });
  try {
    await c.call('load_source', { alias: CKAN });
    assert.ok(c.forms[0]?.message.includes(`The operator of the CKAN MCP server at ${statement.host}. Its statement, read 2026-01-02, says: A fixture statement.`), c.forms[0]?.message);
    await c.call('load_source', { alias: PACK });
    assert.doesNotMatch(c.forms[1]?.message ?? '', /A fixture statement/);
  } finally {
    await c.close();
    await s.done();
  }
});

const BIN = at('dist', 'server.js');

async function bin(args: readonly string[]): Promise<{ client: Client; stderr: () => string; call(name: string, args: Record<string, unknown>): Promise<string> }> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [BIN, ...args], stderr: 'pipe' });
  let stderr = '';
  (transport.stderr as PassThrough | null)?.setEncoding('utf8').on('data', (d: string) => (stderr += d));
  const client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: {} });
  await client.connect(transport);
  return {
    client,
    stderr: () => stderr,
    call: async (name, a) => ((await client.callTool({ name, arguments: a })) as { content: Array<{ text?: string }> }).content.map((b) => b.text ?? '').join('\n'),
  };
}

test('CKAN address: over stdio, --ckan-server moves the CKAN server\'s requests and no others, and each log line names its server', async () => {
  const socrata = await startStub();
  const ckan = await startStub(CKAN_STUB);
  let b: Awaited<ReturnType<typeof bin>> | undefined;
  try {
    b = await bin(['--server', socrata.url, '--ckan-server', ckan.url, '--allow', PACK, '--allow', CKAN]);
    assert.match(await b.call('load_source', { alias: CKAN }), /^Loaded ckan /);
    assert.equal(socrata.requests.length, 0, 'loading ckan sends nothing to the Socrata server');
    assert.equal(await b.call('call_tool', { name: 'ckan__ckan_status_show', arguments: { server_url: 'https://data.boston.gov' } }), 'a CKAN answer');
    const ckanSent = ckan.requests.length;
    assert.match(await b.call('load_source', { alias: PACK }), new RegExp(`^Loaded ${PACK} `));
    await b.call('call_tool', { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } });
    assert.equal(ckan.requests.length, ckanSent, 'a Socrata load and call send nothing to the CKAN server');
    assert.deepEqual(ckan.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params?.name), ['ckan_status_show']);
    assert.deepEqual(socrata.requests.filter((r) => r.rpc === 'tools/call').map((r) => r.params?.name), ['get_data']);
    const lines = b.stderr().split('\n').filter((l) => l.includes(' upstream '));
    assert.equal(lines.filter((l) => l.endsWith(' server=ckan')).length, ckanSent);
    assert.equal(lines.filter((l) => l.endsWith(' server=socrata')).length, lines.length - ckanSent);
  } finally {
    await b?.client.close();
    await socrata.close();
    await ckan.close();
  }
});

test('CKAN address: a server that cannot be reached is named, and does not affect the other server\'s sources', async () => {
  const s = await setup(allow(CKAN, PACK));
  try {
    await s.ckan.close();
    const c = await s.open({ era: 'legacy' });
    const r = await c.call('load_source', { alias: CKAN });
    assert.equal(r.text, `ckan was not loaded. The CKAN server could not be reached, so the call has no result; it was not sent again.\n\n${s.catalog.provenanceLine}`);
    assert.equal((await c.call('load_source', { alias: PACK })).isError, false);
  } finally {
    await s.done();
  }
});

test('CKAN address: --ckan-server takes what --server takes, once, and its refusals name it', () => {
  assert.equal(parseSettings(['--ckan-server', 'https://ckan.example/mcp']).ckanServer, 'https://ckan.example/mcp');
  assert.equal(parseSettings(['--ckan-server=http://localhost:3000/mcp']).server, undefined);
  for (const [args, words] of [
    [['--ckan-server', 'not a url'], /^The setting --ckan-server needs a full address/],
    [['--ckan-server', 'http://example.org/mcp'], /^The setting --ckan-server needs an https address/],
    [['--ckan-server', 'https://someone:word@example.org/mcp'], /^The setting --ckan-server takes no user name or password/],
    [['--ckan-server'], /^The setting --ckan-server needs a value/],
    [['--ckan-server', 'https://a.example/mcp', '--ckan-server', 'https://b.example/mcp'], /^The setting --ckan-server is given more than once/],
    [['--server', 'http://example.org/mcp'], /^The setting --server needs an https address/],
  ] as const) {
    assert.throws(() => parseSettings(args), (err: unknown) => err instanceof SettingsError && words.test(err.message), args.join(' '));
  }
});

test('CKAN server: one that reports another name is refused, unsent, and named', async () => {
  const s = await setup(allow(CKAN), { serverInfo: { name: 'another-server', version: '1.0.0' } });
  try {
    const r = await (await s.open({ era: 'legacy' })).call('load_source', { alias: CKAN });
    assert.equal(r.isError, true);
    assert.match(r.text, /^ckan was not loaded\. The CKAN server at 127\.0\.0\.1:\d+ .*its name is "another-server", not "ckan-mcp-server"/);
    assert.equal(s.ckan.count('tools/call'), 0);
  } finally {
    await s.done();
  }
});

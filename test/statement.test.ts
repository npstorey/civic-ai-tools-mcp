// The operator statements of the two hosted servers, carried in this release: each with its host, its commit-pinned
// page, the date it was read, and a verbatim passage on what the server logs. The approval form for a default server
// shows its own in both eras (golden files); a form for a server set with --server or --ckan-server does not. The README and
// docs/privacy.md name it with its date, and docs/privacy.md says where the files it names are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCatalog } from '../dist/catalog.js';
import { createRuntime } from '../dist/server.js';
import { DEFAULT_CKAN_SERVER, DEFAULT_SERVER } from '../dist/settings.js';
import { HOSTED_CKAN_STATEMENT, HOSTED_STATEMENT } from '../dist/statement.js';
import { APPROVAL_FORM } from '../dist/words.js';
import { at } from './root.js';
import { connect, ERAS } from './mcp.js';
import { assertGolden } from './session.js';
import { startStub } from './stub.js';

/** The operator's page, pinned to the commit it was read at. */
const PAGE = 'https://github.com/npstorey/socrata-mcp-server/blob/393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6/HOSTED.md';
const READ_ON = '2026-12-21';
/** The opening sentence of the page's "What it logs" section, verbatim. */
const PASSAGE = "The server writes one log line for each step of a request, and each line records the request's shape, never its text.";
/** The CKAN server's operator's page, the same way, and from its "What it logs" section: the list of what is never
 *  logged, its last two items left out where the mark stands, and the sentence after the list. */
const CKAN_PAGE = 'https://github.com/npstorey/ckan-mcp-server/blob/9d488e5a4ede2b19a8f8cd6622b4627194647dea/HOSTED.md';
const CKAN_READ_ON = '2026-12-26';
const CKAN_PASSAGE =
  "Never logged by the server: your question, query, search phrase or any other argument; which tool or portal you called; a portal's answer or its error text; your client's name, or any request header; your network address […]. The hosting provider and its network edge keep their own request logs, under their own policies, and those can include addresses.";
const REPOSITORY = 'https://github.com/npstorey/civic-ai-tools-mcp';

test('the statement: the default server\'s host, the commit-pinned page, the date read, the verbatim passage', () => {
  assert.ok(HOSTED_STATEMENT !== undefined, 'this release carries the statement');
  assert.deepEqual(HOSTED_STATEMENT, { host: new URL(DEFAULT_SERVER).host, text: PASSAGE, url: PAGE, readOn: READ_ON });
  assert.equal(HOSTED_STATEMENT.host, 'socrata-mcp.civicaitools.org');
  assert.deepEqual(HOSTED_CKAN_STATEMENT, { host: new URL(DEFAULT_CKAN_SERVER).host, text: CKAN_PASSAGE, url: CKAN_PAGE, readOn: CKAN_READ_ON });
});

const FORMS = [
  ['form-socrata.txt', 'socrata', 'socrata', HOSTED_STATEMENT],
  ['form-data-cityofnewyork-us.txt', 'data_cityofnewyork_us', 'socrata', HOSTED_STATEMENT],
  ['form-ckan.txt', 'ckan', 'ckan', HOSTED_CKAN_STATEMENT],
] as const;

for (const [golden, alias, kind, statement] of FORMS) {
  for (const era of ERAS) {
    test(`the statement (${era}): the form for ${alias} on the default server shows it, and equals ${golden}`, async () => {
      assert.ok(statement !== undefined);
      const catalog = createCatalog({});
      // The form is shown before anything is sent; a decline sends nothing.
      const never = async (): Promise<never> => assert.fail('nothing is sent');
      const client = { firstContact: never, callTool: never, getPrompt: never };
      const runtime = createRuntime(catalog, { client, ckanClient: client });
      const c = await connect(runtime, { era, answer: () => ({ action: 'decline' }) });
      try {
        await c.call('load_source', { alias });
        const message = c.forms[0]?.message ?? '';
        assert.ok(message.includes(APPROVAL_FORM.serverStatement(kind, statement.host, statement.text, statement.readOn, statement.url)), message);
        assertGolden(golden, `${message}\n`);
      } finally {
        await c.close();
      }
    });
  }
}

test('the statement: a form for a server set with --server does not show it', async () => {
  assert.ok(HOSTED_STATEMENT !== undefined);
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const runtime = createRuntime(catalog);
  try {
    for (const era of ERAS) {
      const c = await connect(runtime, { era, answer: () => ({ action: 'decline' }) });
      try {
        await c.call('load_source', { alias: 'data_cityofnewyork_us' });
        const message = c.forms[0]?.message ?? '';
        assert.ok(message.includes(catalog.server.host), message);
        assert.ok(!message.includes(PASSAGE), `${era}: no passage`);
        assert.ok(!message.includes(PAGE), `${era}: no page`);
        assert.doesNotMatch(message, /Its statement, read/);
      } finally {
        await c.close();
      }
    }
    assert.equal(stub.requests.length, 0);
  } finally {
    await stub.close();
  }
});

test('the statement: the README and docs/privacy.md say this release carries it, with its page and the date read', () => {
  for (const file of ['README.md', 'docs/privacy.md']) {
    const text = readFileSync(at(file), 'utf8').replace(/\s+/g, ' ');
    assert.ok(text.includes(PAGE), `${file} links the page`);
    assert.ok(text.includes(READ_ON), `${file} names the date read`);
    assert.ok(text.includes(CKAN_PAGE), `${file} links the CKAN server's page`);
    assert.ok(text.includes(`read ${CKAN_READ_ON}`), `${file} names the date it was read`);
    assert.match(text, /This release carries both operators' statements/, file);
    assert.doesNotMatch(text, /carries no statement/, file);
    assert.doesNotMatch(text, /does not yet carry/, file);
  }
});

test('docs/privacy.md says once, near the top, that the files it names are in the source repository at the release\'s tag', () => {
  const text = readFileSync(at('docs', 'privacy.md'), 'utf8');
  const top = text.slice(0, text.indexOf('\n## '));
  assert.ok(top.includes(`(${REPOSITORY})`), 'it links the source repository before its first section');
  assert.match(top.replace(/\s+/g, ' '), /The file paths this page names are in the package's source repository, at the tag of this release/);
  assert.equal(text.split(REPOSITORY).length - 1, 1, 'once');
});

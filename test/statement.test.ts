// The hosted server's operator statement, carried in this release: its host, its commit-pinned page, the date it was
// read, and a verbatim passage on what the server keeps and never keeps. The approval form for the default server
// shows it in both eras (golden files); a form for a server set with --server does not. The README and
// docs/privacy.md name it with its date, and docs/privacy.md says where the files it names are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCatalog } from '../dist/catalog.js';
import { createRuntime } from '../dist/server.js';
import { DEFAULT_SERVER } from '../dist/settings.js';
import { HOSTED_STATEMENT } from '../dist/statement.js';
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
const REPOSITORY = 'https://github.com/npstorey/civic-ai-tools-mcp';

test('the statement: the default server\'s host, the commit-pinned page, the date read, the verbatim passage', () => {
  assert.ok(HOSTED_STATEMENT !== undefined, 'this release carries the statement');
  assert.deepEqual(HOSTED_STATEMENT, { host: new URL(DEFAULT_SERVER).host, text: PASSAGE, url: PAGE, readOn: READ_ON });
  assert.equal(HOSTED_STATEMENT.host, 'socrata-mcp.civicaitools.org');
});

const FORMS = [
  ['form-socrata.txt', 'socrata'],
  ['form-data-cityofnewyork-us.txt', 'data_cityofnewyork_us'],
] as const;

for (const [golden, alias] of FORMS) {
  for (const era of ERAS) {
    test(`the statement (${era}): the form for ${alias} on the default server shows it, and equals ${golden}`, async () => {
      assert.ok(HOSTED_STATEMENT !== undefined);
      const catalog = createCatalog({});
      // The form is shown before anything is sent; a decline sends nothing.
      const never = async (): Promise<never> => assert.fail('nothing is sent');
      const runtime = createRuntime(catalog, { client: { firstContact: never, callTool: never, getPrompt: never } });
      const c = await connect(runtime, { era, answer: () => ({ action: 'decline' }) });
      try {
        await c.call('load_source', { alias });
        const message = c.forms[0]?.message ?? '';
        assert.ok(message.includes(APPROVAL_FORM.serverStatement('socrata', HOSTED_STATEMENT.host, PASSAGE, READ_ON, PAGE)), message);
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
    assert.match(text, /This release carries the Socrata MCP server operator's statement/, file);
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

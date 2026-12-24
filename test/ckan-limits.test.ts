// What a CKAN call may not carry: the argument this package leaves out, and SQL that is not one SELECT or WITH statement.
// Each is refused before anything is sent. A statement that passes is sent as it was written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../dist/catalog.js';
import { callTool } from '../dist/call.js';
import type { ServerClient } from '../dist/client.js';
import { createRuntime } from '../dist/server.js';
import { CKAN_FIXTURE, NOT_CALLED } from './stub.js';

const PORTAL = 'https://data.boston.gov';

/** One call with ckan loaded: its answer, and what was sent. `contacts` counts first contacts with the server. */
async function call(tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; sent: unknown[]; contacts: number }> {
  const sent: unknown[] = [];
  let contacts = 0;
  const ckanClient = {
    firstContact: async () => {
      contacts += 1;
      return { observed: { serverName: 'ckan-mcp-server', tools: CKAN_FIXTURE.tools }, protocolVersion: undefined };
    },
    callTool: async (name: string, a: unknown) => {
      sent.push([name, a]);
      return { content: [{ type: 'text', text: 'rows' }] };
    },
  } as unknown as ServerClient;
  const runtime = createRuntime(createCatalog({}), { client: NOT_CALLED as unknown as ServerClient, ckanClient });
  runtime.state.loaded.add('ckan');
  const r = await callTool(runtime, `ckan__${tool}`, args);
  return { text: (r.content as Array<{ text: string }>).map((b) => b.text).join('\n'), isError: r.isError === true, sent, contacts };
}

const sql = (statement: unknown): Promise<Awaited<ReturnType<typeof call>>> =>
  call('ckan_datastore_search_sql', { server_url: PORTAL, sql: statement });

for (const value of [true, false, null, 'yes']) {
  for (const { name } of CKAN_FIXTURE.tools as ReadonlyArray<{ name: string }>) {
    test(`CKAN limits: ${name} with check_source_portal ${JSON.stringify(value)} is refused unsent`, async () => {
      const r = await call(name, { server_url: PORTAL, id: 'x', sql: 'SELECT 1', check_source_portal: value });
      assert.equal(r.isError, true);
      assert.equal(
        r.text,
        'This server does not offer the argument check_source_portal, which makes a call read a second portal, one the call does not name. So the call was not sent. Make it again without that argument.',
      );
      assert.deepEqual([r.sent, r.contacts], [[], 0]);
    });
  }
}

const SENT: readonly string[] = [
  'SELECT * FROM "a-b"',
  'select 1',
  '  \n SELECT 1 ; \n',
  'SELECT 1; -- the end',
  'SELECT 1; /* a /* nested */ ; comment */',
  '-- a comment; DELETE FROM t\nSELECT 1',
  '/* DROP TABLE t; */ WITH a AS (SELECT 1) SELECT * FROM a',
  'WITH RECURSIVE a AS (SELECT 1 UNION ALL SELECT 2), b AS (SELECT 3) SELECT * FROM a, b',
  "SELECT * FROM t WHERE a = 'x; DELETE FROM t'",
  "SELECT * FROM t WHERE a = 'it''s; here'",
  "SELECT * FROM t WHERE a = E'it\\'s; here'",
  'SELECT "a;b", "c""; d" FROM t',
  'SELECT $$ ; DROP TABLE t $$, $x$ ; $$ ; $x$',
  "SELECT '(DELETE FROM t)', $$(INSERT INTO t)$$",
  'SELECT "into", t.into, 1 AS into FROM t',
  'SELECT "update", max("delete"), last_update, updated_at FROM t WHERE (updated_at IS NOT NULL)',
  'SELECT 1.5e3, .5, 10, a$b, a1 FROM t1',
  "SELECT date_trunc('month', \"open_dt\"::timestamp) m, count(*) FROM \"a-b\" GROUP BY 1 ORDER BY 2 DESC LIMIT 5",
  'SELECT(1)',
  "SELECT 'a' -- c\n'b;'",
  "SELECT * FROM t WHERE a LIKE '50\\%' ESCAPE E'\\\\'",
  `SELECT 'a'${' --'.repeat(5000)}`,
];
for (const statement of SENT) {
  test(`CKAN limits: the statement is sent as written: ${JSON.stringify(statement).slice(0, 200)}`, async () => {
    const r = await sql(statement);
    assert.equal(r.isError, false, r.text);
    assert.deepEqual(r.sent, [['ckan_datastore_search_sql', { server_url: PORTAL, sql: statement }]]);
  });
}

const NOT_ONE =
  'The "sql" of this call is not one statement that begins with SELECT or WITH, so the call was not sent. Send one such statement, and no other after it.';
const WRITES =
  'The "sql" of this call holds INSERT, UPDATE, DELETE, MERGE or INTO outside quotes, so the call was not sent: a statement that writes is not sent. If the word is the name of a column or a table, write the name in double quotes, as it is written in the table.';
const UNREAD =
  'The "sql" of this call cannot be read in one way, so the call was not sent. Close every quote and comment, and put a space between a number and a word after it. If a backslash stands before a closing quote, write that text as E\'...\' with each backslash doubled: E\'\\\\\' is one backslash.';

const REFUSED: ReadonlyArray<readonly [sentence: string, statements: readonly unknown[]]> = [
  [NOT_ONE, [
    '',
    '   ',
    '-- SELECT 1',
    ';',
    '; SELECT 1',
    'DELETE FROM t',
    'DROP TABLE t',
    'EXPLAIN SELECT 1',
    'selection',
    '"SELECT" 1',
    '(SELECT 1)',
    'SELECT 1; SELECT 2',
    'SELECT 1;;',
    'SELECT 1; DROP TABLE t; --',
    'SELECT 1 /* a */; /* b */ DELETE FROM t',
    "SELECT 'a'; DELETE FROM t; --'",
    // A backslash before a quote: read one way the literal ends, read the other it does not.
    "SELECT '\\'; DELETE FROM t; --'",
    "SELECT 'a'\n''; DELETE FROM t; --'",
    // A comment ends at the line's end.
    'SELECT 1 --\n; DELETE FROM t',
    'SELECT 1 --\r; DELETE FROM t',
    'SELECT a$$; DELETE FROM t',
    undefined,
    null,
    7,
    ['SELECT 1'],
  ]],
  [UNREAD, [
    // Quotes and comments that do not end.
    "SELECT 'a",
    'SELECT "a',
    'SELECT $$ a',
    'SELECT $x$ a $$',
    'SELECT /* a',
    'SELECT /* a /* b */ ; DELETE FROM t',
    "SELECT E'\\'; DELETE FROM t; --",
    "SELECT * FROM t WHERE a LIKE '50\\%' ESCAPE '\\'",
    // Read one way it is one statement, read the other it is not.
    "SELECT '\\', '; SELECT 1 --'",
    "SELECT '\\', ' into t --'",
    // A dollar quote or a word right after a number.
    'SELECT 1$$ ; $$',
    'SELECT a$$; DELETE FROM t; $$',
    'SELECT 1INTO t2 FROM t',
    'select 1.into t',
    'SELECT 2.INTO TEMP t FROM "x"',
  ]],
  [WRITES, [
    'WITH a AS (DELETE FROM t RETURNING *) SELECT * FROM a',
    'WITH a AS (delete/**/from t RETURNING *) SELECT * FROM a',
    'WITH a AS MATERIALIZED ( -- c\n DELETE\vFROM t RETURNING *) SELECT * FROM a',
    'WITH a AS (INSERT INTO t VALUES (1) RETURNING *) SELECT * FROM a',
    'WITH a AS (UPDATE t SET x = 1 RETURNING *) SELECT * FROM a',
    'WITH a AS (UPDATE ONLY "t" AS u SET x = 1 RETURNING *) SELECT * FROM a',
    'WITH a AS (MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE) SELECT 1',
    'WITH a AS (SELECT 1) DELETE FROM t',
    'WITH a AS (SELECT 1) INSERT INTO t SELECT * FROM a',
    'WITH a AS (SELECT 1) UPDATE t SET x = 1',
    'WITH RECURSIVE a AS (SELECT 1 x) SEARCH DEPTH FIRST BY x SET o DELETE FROM t',
    'WITH RECURSIVE a AS (SELECT 1 x) CYCLE x SET c USING "p" UPDATE t SET x = 1',
    'SELECT * INTO t2 FROM t',
    'SELECT 1 a into t2',
    'SELECT t.as INTO t2 FROM t',
    'SELECT 1 AS as INTO t2',
    'WITH RECURSIVE a AS (SELECT 1 x) SEARCH DEPTH FIRST BY x SET U&"o" DELETE FROM t',
    'WITH RECURSIVE a AS (SELECT 1 x) SEARCH DEPTH FIRST BY x SET U&"o" UPDATE t SET x = 1',
    'WITH RECURSIVE a AS (SELECT 1 x) CYCLE x SET c USING U&"p" DELETE FROM t',
    // A name that is such a word, and a lock on rows: refused, and the sentence says to quote a name.
    'SELECT delete, "insert" FROM t',
    'SELECT max(update) FROM t',
    'SELECT * FROM t FOR UPDATE',
  ]],
];
for (const [sentence, statement] of REFUSED.flatMap(([s, all]) => all.map((one) => [s, one] as const))) {
  test(`CKAN limits: the statement is refused unsent: ${JSON.stringify(statement)}`, async () => {
    const r = await sql(statement);
    assert.equal(r.isError, true);
    assert.equal(r.text, sentence);
    assert.deepEqual([r.sent, r.contacts], [[], 0]);
  });
}

test('CKAN limits: an argument the schema does not have is sent as given, as for a Socrata call: the server refuses it', async () => {
  const args = { server_url: PORTAL, another: 1 };
  assert.deepEqual((await call('ckan_status_show', args)).sent, [['ckan_status_show', args]]);
});

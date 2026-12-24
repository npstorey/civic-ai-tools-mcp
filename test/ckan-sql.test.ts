// The words that write, placed by a generator in many positions of a SELECT or WITH statement: INSERT, UPDATE, DELETE,
// MERGE and INTO outside quotes are refused wherever they stand, except as a name directly after `name.` or after AS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOneReadStatement } from '../dist/ckan-sql.js';

const WORDS = ['insert', 'update', 'delete', 'merge', 'into'] as const;
const CASES = [(w: string) => w, (w: string) => w.toUpperCase(), (w: string) => w.charAt(0).toUpperCase() + w.slice(1)] as const;
const GAPS = [' ', '\n', '\t', '\v', ' /* c */ ', '/**/', ' -- c\n'] as const;

/** Tokens to stand before the word. `name`: a dot after it makes the next word a name. */
const TOKENS: ReadonlyArray<{ readonly text: string; readonly name?: true }> = [
  ...['a', 'select', 'from', 'set', 'using', 'not', 'materialized', 'é', '"q"', '"a""b"', 'U&"o"', 'u&"o"'].map((text) => ({ text, name: true as const })),
  ...["'t'", "E't'", "U&'t'", "''", '$$t$$', '$x$t$x$', '1', '1.', '.5', '1.5', '1e5', '$1', '(', ')', '[', ']', ',', '*', '+', '=', '::', '&', ':'].map((text) => ({ text })),
  { text: 'as', name: true },
  { text: '.' },
];

/** Whether the word is a name after these two tokens. */
function isName(before: (typeof TOKENS)[number], last: (typeof TOKENS)[number]): boolean {
  if (last.text === '.') return before.name === true;
  return last.text === 'as' && before.text !== 'as' && before.text !== '.';
}

test('CKAN SQL: a word that writes is refused after any two tokens, unless they make it a name', () => {
  const wrong: string[] = [];
  let refused = 0;
  let sent = 0;
  for (const word of WORDS) {
    for (const before of TOKENS) {
      for (const last of TOKENS) {
        GAPS.forEach((gap, i) => {
          const written = (CASES[i % CASES.length] ?? CASES[0])(word);
          const sql = `WITH x AS (SELECT 1) SELECT 2, b ${before.text}${gap}${last.text}${gap}${written}${gap}t FROM x`;
          const expected = isName(before, last);
          if (isOneReadStatement(sql) !== expected) wrong.push(`${expected ? 'refused' : 'sent'}: ${JSON.stringify(sql)}`);
          if (expected) sent += 1;
          else refused += 1;
        });
      }
    }
  }
  assert.ok(refused > 10_000 && sent > 1_000, `${refused} to refuse, ${sent} to send`);
  assert.deepEqual(wrong.slice(0, 10), [], `${wrong.length} wrong`);
});

test('CKAN SQL: a word that writes is refused in every place of a statement, with no space where none is needed', () => {
  const places = [
    'WITH a AS (@ x) SELECT 1',
    'WITH a AS (SELECT 1)@ x',
    'WITH a AS (SELECT 1) @ x',
    'WITH a AS (WITH b AS (SELECT 1) @ x) SELECT 1',
    'WITH a AS MATERIALIZED(@ x) SELECT 1',
    'WITH RECURSIVE a AS (SELECT 1) SEARCH DEPTH FIRST BY n SET o @ x',
    'WITH RECURSIVE a AS (SELECT 1) SEARCH DEPTH FIRST BY n SET "o"@ x',
    'WITH RECURSIVE a AS (SELECT 1) SEARCH DEPTH FIRST BY n SET U&"o"@ x',
    "WITH RECURSIVE a AS (SELECT 1) SEARCH DEPTH FIRST BY n SET U&\"o\" UESCAPE '!'@ x",
    'WITH RECURSIVE a AS (SELECT 1) CYCLE n SET c USING U&"p" @ x',
    "WITH RECURSIVE a AS (SELECT 1) CYCLE n SET c TO 'y' DEFAULT 'n' USING p @ x",
    'SELECT 1 @ x',
    'SELECT 1.@ x',
    'SELECT 2.@ TEMP x FROM "y"',
    'SELECT 1.5@ x',
    'SELECT .5@ x',
    'SELECT 1e5@ x',
    'SELECT *@ x FROM y',
    'SELECT y.*@ x FROM y',
    "SELECT 'a'@ x",
    "SELECT U&'a'@ x",
    'SELECT $$a$$@ x',
    'SELECT "a"@ x',
    'SELECT a[1]@ x FROM y',
    'SELECT y.as @ x FROM y',
    'SELECT 1 AS as @ x',
    'SELECT 1 AS "as" @ x',
    'SELECT 1 "as"@ x',
    'SELECT @ FROM y',
    'SELECT a FROM y FOR @',
  ];
  for (const place of places) {
    for (const word of WORDS) {
      for (const written of CASES) {
        const sql = place.replace('@', () => written(word));
        assert.equal(isOneReadStatement(sql), false, sql);
      }
    }
  }
});

test('CKAN SQL: a name that is or holds such a word is sent when it is quoted, after a table\'s name or AS, or a longer word', () => {
  const places = [
    'SELECT "@" FROM t',
    'SELECT U&"@" FROM t',
    'SELECT t.@, "t".@, "s"."t".@ FROM s.t',
    'SELECT t . @ FROM t',
    'SELECT count(*) AS @ FROM t',
    'SELECT last_@, @d, @d_at, @_flag, x@, @1, "last @" FROM t',
    'SELECT max(last_@) FROM t WHERE (@d_at IS NOT NULL) ORDER BY @d_at',
    "SELECT * FROM t WHERE a = '@' OR b LIKE '%@ x%' OR c = $$@ x$$ OR d = E'\\'@' OR e = U&'@'",
    'SELECT 1 /* @ x */ -- @ x',
  ];
  for (const place of places) {
    for (const word of WORDS) {
      for (const written of CASES) {
        const sql = place.replaceAll('@', () => written(word));
        assert.equal(isOneReadStatement(sql), true, sql);
      }
    }
  }
});

test('CKAN SQL: ordinary reads are sent', () => {
  for (const sql of [
    'SELECT 1.::text, 2.*3, 1.0, .5, 1e-3, 1_000, t.* FROM "t" t',
    `SELECT "a"->>'k', b @> '{"x":1}', c ? 'k', d #>> '{a,b}', e[1], e[1:2], f::numeric(10,2) FROM "t" WHERE g = ANY(ARRAY[1,2])`,
    'SELECT count(*) FILTER (WHERE x) OVER (PARTITION BY y) FROM "t"',
    "SELECT * FROM \"t\" WHERE d > now() - interval '1 day' ORDER BY 1 DESC NULLS LAST LIMIT 5 OFFSET 10",
    'SELECT "Année", année FROM "données"',
    String.raw`SELECT regexp_replace(a, '\s+', ' ', 'g') FROM "t" WHERE a ~ '^\d+$'`,
    String.raw`SELECT * FROM "t" WHERE a = U&'d\0061t' AND U&"d!0061ta" UESCAPE '!' = 1`,
    'SELECT u&1, u & "b" FROM "t"',
  ]) {
    assert.equal(isOneReadStatement(sql), true, sql);
  }
});

// P5 C2: docs/privacy.md says what leaves the machine, to whom and when, and what the logs hold. Every claim names the
// file that holds it, and every file path the document names exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DEFAULT_CKAN_SERVER, DEFAULT_SERVER } from '../dist/settings.js';
import { at } from './root.js';

const DOC = 'docs/privacy.md';
const read = (): string => readFileSync(at(DOC), 'utf8');

/** Repository paths the document names: a backticked or linked path under a known top-level folder, or a root file. */
function namedPaths(text: string): string[] {
  const found = new Set<string>();
  const pattern = /(?:`|\]\(|\.\.\/)((?:src|test|docs|inventory|portals|scripts|\.github)\/[\w./-]+|README\.md|CHANGELOG\.md|package\.json|LICENSE)(?=[`)#:])/g;
  for (const m of text.matchAll(pattern)) if (m[1] !== undefined) found.add(m[1]);
  return [...found];
}

test('P5 C2: docs/privacy.md exists, and every file path it names exists', () => {
  assert.ok(existsSync(at(DOC)), `${DOC} exists`);
  const paths = namedPaths(read());
  assert.ok(paths.length >= 8, `it names the files that hold its claims: ${paths.join(', ')}`);
  assert.deepEqual(paths.filter((p) => !existsSync(at(p))), [], 'a named path that does not exist');
});

test('P5 C2: docs/privacy.md names the files that hold each part of the behaviour', () => {
  const paths = new Set(namedPaths(read()));
  for (const file of ['src/client.ts', 'src/log.ts', 'src/approval.ts', 'src/state.ts', 'src/find.ts', 'src/describe.ts', 'src/load.ts', 'src/call.ts', 'src/settings.ts']) {
    assert.ok(paths.has(file), `it names ${file}`);
  }
});

test('P5 C2: every list item in docs/privacy.md names the file that holds its claim', () => {
  // A list item may run over several lines: each item is read with its continuation lines.
  const items = read()
    .split(/\n(?=\s*[-*] )|\n\n/)
    .filter((b) => /^\s*[-*] /.test(b));
  assert.ok(items.length >= 8, 'the document states its claims as list items');
  assert.deepEqual(items.filter((b) => namedPaths(b).length === 0), [], 'a list item that names no file');
});

test('P5 C2: docs/privacy.md covers each tool, the approval, the client\'s name, credentials, files, state and the logs', () => {
  const text = read().replace(/\s+/g, ' ');
  for (const word of ['find_source', 'describe_source', 'load_source', 'call_tool', 'clientInfo', 'User-Agent', 'stderr', '--allow']) {
    assert.ok(text.includes(word), `it names ${word}`);
  }
  assert.ok(text.includes(new URL(DEFAULT_SERVER).host), 'it names the default Socrata server');
  assert.ok(text.includes(new URL(DEFAULT_CKAN_SERVER).host), 'it names the default CKAN server');
  assert.ok(text.includes('--ckan-server'), 'it names --ckan-server');
  assert.match(text, /reads only the portals its operator lists/, 'it says which portals the CKAN server reads');
  assert.ok(
    text.includes(
      '- **`find_source` and `describe_source` send nothing.** They read two files the package carries: the inventory, and a list of CKAN portals. The words of a search are compared with those files on this machine',
    ),
    'it says which files a search reads, and where',
  );
  assert.match(text, /at most five times, and only to a portal on the same list/, 'it says where a portal may redirect a call');
  assert.match(text, /The CKAN MCP server at another address decides which portals it reads/, 'it says that this holds at the default address only');
  assert.match(text, /its number among the requests to that server/, 'a request line\'s number is counted for each server');
  assert.match(text, /follows no redirect/, 'it says that a request goes to the address set and no other');
  assert.match(text, /not one SELECT or WITH statement/, 'it says which SQL is not sent');
  assert.doesNotMatch(text, /requests to one address/, 'it does not say that there is one address');
  assert.match(text, /send(s)? nothing/i, 'it says what sends nothing');
  assert.match(text, /approv/i, 'it names the approval');
  assert.match(text, /no credential/i, 'it says no credential is read');
  assert.match(text, /writes no file/i, 'it says the server writes no file');
  assert.match(text, /in memory/i, 'it says state lives in memory');
  assert.match(text, /question's text/i, 'it says the logs never hold a question\'s text');
  assert.match(text, /argument's value/i, 'it says the logs never hold an argument\'s value');
  assert.match(text, /rows/i, 'it says the logs never hold a result\'s rows');
});

test('P5 C2: docs/privacy.md names Claude Code and no other client', () => {
  const text = read();
  assert.ok(text.includes('Claude Code'));
  assert.doesNotMatch(text, /claude desktop|\bvs ?code\b|\bcursor\b|\bwindsurf\b|\bchatgpt\b|\bcopilot\b|\bzed\b|\bcline\b|\bgoose\b/i);
});

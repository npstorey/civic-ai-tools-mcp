// The scaffold's standing checks: network code and the MCP client SDK only in src/client.ts, no typed count, exact pins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { at } from './root.js';

function sourceFiles(): Array<{ readonly file: string; readonly text: string }> {
  return readdirSync(at('src'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ file: `src/${f}`, text: readFileSync(at('src', f), 'utf8') }));
}

/** The one module that may make a request or import the MCP client package (P3). */
const CLIENT_MODULE = 'src/client.ts';

function offending(pattern: RegExp, files = sourceFiles()): string[] {
  return files.flatMap(({ file, text }) =>
    text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line}`] : [])),
  );
}

test('C3: src/ types no inventory count', () => {
  assert.deepEqual(offending(/\b(93|92|100)\b/), []);
});

const NODE_NETWORK = /node:(http|https|net|tls|dgram)\b|from ['"](http|https|net|tls|dgram)['"]/;
const REQUEST = /fetch\(/;
const OTHER_MCP_PACKAGE = /@modelcontextprotocol\/(?!server(['"/]))/;

test('C4, C7: only src/client.ts makes a request or imports an MCP SDK package other than the server package', () => {
  const files = sourceFiles();
  const others = files.filter((f) => f.file !== CLIENT_MODULE);
  assert.ok(others.length < files.length, `${CLIENT_MODULE} exists`);
  assert.deepEqual(offending(NODE_NETWORK, others), []);
  assert.deepEqual(offending(REQUEST, others), []);
  assert.deepEqual(offending(OTHER_MCP_PACKAGE, others), []);
});

test('C7: src/client.ts makes its requests through the SDK client and fetch, with no node network module', () => {
  const client = sourceFiles().filter((f) => f.file === CLIENT_MODULE);
  assert.deepEqual(offending(NODE_NETWORK, client), []);
  assert.deepEqual(offending(/@modelcontextprotocol\/(?!(server|client)(['"/]))/, client), []);
  assert.ok(offending(/from '@modelcontextprotocol\/client'/, client).length > 0, 'it imports the client package');
});

test('C6: every dependency is pinned to an exact version', () => {
  const pkg: unknown = JSON.parse(readFileSync(at('package.json'), 'utf8'));
  assert.ok(typeof pkg === 'object' && pkg !== null);
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
  const loose: string[] = [];
  for (const section of sections) {
    const deps = (pkg as Record<string, unknown>)[section];
    if (deps === undefined) continue;
    assert.ok(typeof deps === 'object' && deps !== null, section);
    for (const [name, spec] of Object.entries(deps)) {
      if (typeof spec !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec)) loose.push(`${section}.${name}: ${String(spec)}`);
    }
  }
  assert.deepEqual(loose, []);
});

// The scaffold's standing checks: network code and the MCP client SDK only in src/client.ts, no typed count, exact pins.
// The network checks read each file in src/ as text: Node's network, name-resolution and process modules, the
// WebSocket and EventSource globals, and the global fetch, which only src/client.ts may call, and only directly.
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
  assert.deepEqual(offending(/\b(94|93|92|100)\b/), []);
});

/** Node's modules that open a connection, resolve a name or start a process, named with or without `node:`, in an
 *  import, a dynamic import or a require. */
const NETWORK_MODULES = 'http|https|http2|net|tls|dgram|dns|child_process';
const NODE_NETWORK = new RegExp(
  `node:(?:${NETWORK_MODULES})\\b|(?:\\bfrom\\s+|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)['"\`](?:${NETWORK_MODULES})(?:/[\\w/]*)?['"\`]`,
);
const REQUEST = /fetch\(/;
const OTHER_MCP_PACKAGE = /@modelcontextprotocol\/(?!server(['"/]))/;
/** The browser-style network globals Node also offers. */
const NETWORK_GLOBAL = /(?<![\w$])(?:WebSocket|EventSource)(?![\w$])/;
/** The global fetch, named at all: outside src/client.ts no file may hold it, called or passed. */
const ANY_FETCH = /(?<![\w$])fetch(?![\w$])/;
/** In src/client.ts, fetch other than a direct call `fetch(...)`, or an option key `fetch:`: passed, aliased or read
 *  through another object. */
const FETCH_NOT_CALLED = /\.\s*fetch(?![\w$])|(?<![\w$.])fetch(?![\w$])(?!\s*[(:])/;

/** A source file's code with its comments and string and template literals blanked (line breaks kept), so that an
 *  identifier check reads only code. The module checks read the lines as written. */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\[\s\S]|[^`\\])*`/g, (m) =>
    m.replace(/[^\n]/g, ' '),
  );
}

const asCode = (files: ReturnType<typeof sourceFiles>): ReturnType<typeof sourceFiles> => files.map((f) => ({ file: f.file, text: codeOf(f.text) }));

test('C4, C7: only src/client.ts makes a request or imports an MCP SDK package other than the server package', () => {
  const files = sourceFiles();
  const others = files.filter((f) => f.file !== CLIENT_MODULE);
  assert.ok(others.length < files.length, `${CLIENT_MODULE} exists`);
  assert.deepEqual(offending(NODE_NETWORK, others), []);
  assert.deepEqual(offending(REQUEST, others), []);
  assert.deepEqual(offending(OTHER_MCP_PACKAGE, others), []);
  assert.deepEqual(offending(ANY_FETCH, asCode(others)), [], 'fetch named outside src/client.ts');
});

test('C7: no file in src/ uses WebSocket or EventSource', () => {
  assert.deepEqual(offending(NETWORK_GLOBAL, asCode(sourceFiles())), []);
});

test('C7: src/client.ts makes its requests through the SDK client and fetch, with no node network module', () => {
  const client = sourceFiles().filter((f) => f.file === CLIENT_MODULE);
  assert.deepEqual(offending(NODE_NETWORK, client), []);
  assert.deepEqual(offending(/@modelcontextprotocol\/(?!(server|client)(['"/]))/, client), []);
  assert.ok(offending(/from '@modelcontextprotocol\/client'/, client).length > 0, 'it imports the client package');
  assert.ok(offending(/(?<![\w$.])fetch\(/, asCode(client)).length > 0, 'it calls fetch directly');
  assert.deepEqual(offending(FETCH_NOT_CALLED, asCode(client)), [], 'fetch only as a direct call');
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

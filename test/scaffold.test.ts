// The scaffold's standing checks: no network code and only the MCP server SDK in src/, no typed count, exact pins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { at } from './root.js';

function sourceFiles(): Array<{ readonly file: string; readonly text: string }> {
  return readdirSync(at('src'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ file: `src/${f}`, text: readFileSync(at('src', f), 'utf8') }));
}

function offending(pattern: RegExp): string[] {
  return sourceFiles().flatMap(({ file, text }) =>
    text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line}`] : [])),
  );
}

test('C3: src/ types no inventory count', () => {
  assert.deepEqual(offending(/\b(93|92|100)\b/), []);
});

test('C4: src/ holds no network code, and imports no MCP SDK package but the server package', () => {
  assert.deepEqual(offending(/node:(http|https|net|tls|dgram)\b|from ['"](http|https|net|tls|dgram)['"]|fetch\(/), []);
  assert.deepEqual(offending(/@modelcontextprotocol\/(?!server(['"/]))/), []);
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

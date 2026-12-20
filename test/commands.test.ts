// CLAUDE.md's Commands table names exactly the commands ci.yml runs, in the same order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { at } from './root.js';

function ciCommands(): string[] {
  return readFileSync(at('.github', 'workflows', 'ci.yml'), 'utf8')
    .split('\n')
    .flatMap((line) => {
      const m = /^\s*-?\s*run:\s*(.+?)\s*$/.exec(line);
      return m?.[1] !== undefined ? [m[1]] : [];
    });
}

function tableCommands(): string[] {
  const text = readFileSync(at('CLAUDE.md'), 'utf8');
  const start = text.indexOf('\n## Commands\n');
  assert.ok(start >= 0, 'CLAUDE.md has a "## Commands" section');
  const rest = text.slice(start + 1);
  const next = rest.indexOf('\n## ', 1);
  const section = next >= 0 ? rest.slice(0, next) : rest;
  return section.split('\n').flatMap((line) => {
    const m = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    return m?.[1] !== undefined ? [m[1]] : [];
  });
}

test('the Commands table equals the commands ci.yml runs', () => {
  const ci = ciCommands();
  assert.ok(ci.length > 0, 'ci.yml runs at least one command');
  assert.deepEqual(tableCommands(), ci);
});

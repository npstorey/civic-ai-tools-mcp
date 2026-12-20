// P5 C1 (AC8): the README, for a person installing the server in Claude Code. Its counts equal the ones derived from
// the vendored inventory, it says "inventory" and that the directory's servers are not reached, it gives the two
// install lines (bare, and with the Socrata sources allowed) beside who receives a query, and it names no client
// other than Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolveAllow } from '../dist/approval.js';
import { createCatalog } from '../dist/catalog.js';
import { DEFAULT_SERVER } from '../dist/settings.js';
import { SETTINGS } from '../dist/words.js';
import { at } from './root.js';

const README = (): string => readFileSync(at('README.md'), 'utf8');
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; bin: Record<string, string> };

/** The install lines as the README writes them: the package from npm, bare and with the Socrata sources allowed. */
const SERVER_ALIAS = 'socrata';
const INSTALL_BARE = `claude mcp add civic-ai-tools -- npx -y ${pkg.name}`;
const INSTALL_ALLOW = `${INSTALL_BARE} --allow server:${SERVER_ALIAS}`;

/** The derived counts, from the vendored file. */
function derived(): { total: number; callable: number; packs: number; notReached: number } {
  const catalog = createCatalog({});
  return { total: catalog.loaded.manifest.length, ...catalog.counts };
}

/** Each way the README may state a count, and the derived count it must equal. A number before "entries", "packs" or
 *  "of them" that no rule reads fails the test. */
const COUNT_RULES: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp; readonly of: (d: ReturnType<typeof derived>) => number }> = [
  { name: 'entries in the inventory', pattern: /\binventory lists (\d+) entries\b/g, of: (d) => d.total },
  { name: 'callable entries', pattern: /\bcan call (\d+) of them\b/g, of: (d) => d.callable },
  { name: 'portal packs', pattern: /\b(\d+) portal packs\b/g, of: (d) => d.packs },
  { name: 'entries not reached', pattern: /\bother (\d+) entries\b/g, of: (d) => d.notReached },
];
const ANY_COUNT = /\b\d+ (?:[a-z-]+ )?(?:entries|entry|packs|pack|of them|servers|sources)\b/gi;

test('P5 C1: every count the README states equals the count derived from the vendored inventory', () => {
  const text = README();
  const d = derived();
  const read: string[] = [];
  for (const rule of COUNT_RULES) {
    const matches = [...text.matchAll(rule.pattern)];
    assert.ok(matches.length > 0, `the README states the ${rule.name}`);
    for (const m of matches) {
      assert.equal(Number(m[1]), rule.of(d), `${rule.name}: "${m[0]}"`);
      read.push(m[0]);
    }
  }
  const unread = [...text.matchAll(ANY_COUNT)].map((m) => m[0]).filter((c) => !read.some((r) => r.includes(c) || c.includes(r)));
  assert.deepEqual(unread, [], 'a count no rule reads');
});

test('P5 C1: the README says "inventory", and that the directory\'s servers are not reached, with no count of the directory', () => {
  const text = README();
  assert.match(text, /\binventory\b/);
  const directory = text.replace(/\s+/g, ' ').split(/(?<=[.:]) /).filter((s) => /director(y|ies)/i.test(s));
  assert.ok(directory.length > 0, 'a sentence names the directory');
  assert.ok(directory.some((s) => /servers .*are not reached/i.test(s)), `the directory sentence: ${directory.join(' | ')}`);
  assert.deepEqual(directory.filter((s) => /\d/.test(s)), [], 'no sentence that names the directory holds a number');
});

test('P5 C1: the README gives the two install lines for Claude Code, and the alias they allow is the Socrata server\'s', () => {
  const lines = README().split('\n').map((l) => l.trim());
  assert.ok(lines.includes(INSTALL_BARE), `the bare install line: ${INSTALL_BARE}`);
  assert.ok(lines.includes(INSTALL_ALLOW), `the install line with the Socrata sources allowed: ${INSTALL_ALLOW}`);
  const catalog = createCatalog({});
  const server = catalog.byAlias.get(SERVER_ALIAS);
  assert.ok(server !== undefined && server.base === undefined, `${SERVER_ALIAS} is a server in the inventory`);
  assert.equal(server.sourceId, 'socrata');
  assert.deepEqual([...resolveAllow([`server:${SERVER_ALIAS}`], catalog).servers], [SERVER_ALIAS]);
});

test('P5 C1: the README gives the from-source form, which runs the package\'s own bin from a local build', () => {
  const text = README();
  const bin = pkg.bin[pkg.name];
  assert.equal(bin, 'dist/server.js');
  assert.match(text, /claude mcp add civic-ai-tools -- node \S+\/dist\/server\.js$/m);
});

test('P5 C1: beside the install lines, the README says who receives a query and names every setting', () => {
  const text = README();
  const host = new URL(DEFAULT_SERVER).host;
  assert.ok(text.includes(host), `the default Socrata server's host, ${host}`);
  assert.match(text, /portal/);
  assert.match(text, /nothing is sent/i);
  for (const flag of ['--server', '--inventory', '--router', '--allow']) {
    assert.ok(SETTINGS.usage.includes(flag), `${flag} is a setting`);
    assert.ok(text.includes(flag), `the README names ${flag}`);
  }
  // Beside: the statement of who receives a query is in the same "## " section as the install lines.
  const section = sectionOf(text, INSTALL_BARE);
  assert.ok(section.includes(INSTALL_ALLOW), 'both install lines are in one section');
  assert.match(section, /who receives/i, 'the install section says who receives a query');
  assert.ok(section.includes(host), 'the install section names the default host');
  assert.match(section, /nothing is sent/i, 'the install section says nothing is sent before an approval');
});

/** The "## " section of `text` that holds `needle`. */
function sectionOf(text: string, needle: string): string {
  const i = text.indexOf(needle);
  assert.ok(i >= 0, `the README holds: ${needle}`);
  const start = text.lastIndexOf('\n## ', i);
  const end = text.indexOf('\n## ', i);
  return text.slice(start < 0 ? 0 : start, end < 0 ? text.length : end);
}

test('P5 C1: the README says answers carry no signed record yet, and the website\'s do', () => {
  const text = README().replace(/\s+/g, ' ');
  assert.match(text, /no signed record yet/);
  assert.match(text, /website/);
});

test('P5 C1: the README links docs/privacy.md, which exists', () => {
  assert.ok(README().includes('](docs/privacy.md)'), 'a link to docs/privacy.md');
  assert.ok(existsSync(at('docs', 'privacy.md')), 'docs/privacy.md exists');
});

test('P5 C1 (G1 D4): the README names Claude Code, the client it was tested in, and no other client', () => {
  const text = README();
  assert.ok(text.includes('Claude Code'), 'the README names Claude Code');
  const others = [
    /claude desktop/i,
    /\bclaude\.ai\b/i,
    /\bvs ?code\b/i,
    /visual studio/i,
    /\bcursor\b/i,
    /\bwindsurf\b/i,
    /\bchatgpt\b/i,
    /\bopenai\b/i,
    /\bcopilot\b/i,
    /\bzed\b/i,
    /\bcline\b/i,
    /\bgoose\b/i,
    /\bcontinue\.dev\b/i,
    /\blm studio\b/i,
    /\bgemini\b/i,
    /\bjetbrains\b/i,
  ];
  assert.deepEqual(others.filter((p) => p.test(text)).map(String), []);
  // "Claude" appears only as "Claude Code".
  assert.doesNotMatch(text.replaceAll('Claude Code', ''), /\bclaude\b(?! mcp add)/i);
});

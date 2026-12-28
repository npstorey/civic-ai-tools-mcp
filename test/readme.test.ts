// P5 C1 (AC8): the README, for a person installing the server in Claude Code. Its counts equal the ones derived from
// the vendored inventory, it says "inventory" and that the directory's servers are not reached, it gives the two
// install lines (bare, and with the Socrata sources allowed) beside who receives a query, and it names no client
// other than Claude Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { APPROVAL_BOUND_MS, resolveAllow } from '../dist/approval.js';
import { createCatalog } from '../dist/catalog.js';
import { FIND_TOP } from '../dist/find.js';
import { DEFAULT_CKAN_SERVER, DEFAULT_SERVER } from '../dist/settings.js';
import { SETTINGS } from '../dist/words.js';
import { at } from './root.js';

const README = (): string => readFileSync(at('README.md'), 'utf8');
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; bin: Record<string, string> };

/** The install lines as the README writes them: the package from npm, bare and with the Socrata sources allowed. */
const SERVER_ALIAS = 'socrata';
const INSTALL_BARE = `claude mcp add civic-ai-tools -- npx -y ${pkg.name}`;
const INSTALL_ALLOW = `${INSTALL_BARE} --allow server:${SERVER_ALIAS}`;

/** What the README and docs/privacy.md both say of the CKAN server. */
const CKAN_SENTENCES = [
  'reads only the portals its operator lists',
  'at most five times, and only to a portal on the same list',
  'The CKAN MCP server at another address decides which portals it reads',
] as const;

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
  for (const flag of ['--server', '--ckan-server', '--inventory', '--router', '--allow']) {
    assert.ok(SETTINGS.usage.includes(flag), `${flag} is a setting`);
    assert.ok(text.includes(flag), `the README names ${flag}`);
  }
  // Beside: the statement of who receives a query is in the same "## " section as the install lines.
  const section = sectionOf(text, INSTALL_BARE);
  assert.ok(section.includes(INSTALL_ALLOW), 'both install lines are in one section');
  assert.match(section, /who receives/i, 'the install section says who receives a query');
  assert.ok(section.includes(host), 'the install section names the default host');
  assert.match(section, /nothing is sent/i, 'the install section says nothing is sent before an approval');
  assert.ok(section.includes(new URL(DEFAULT_CKAN_SERVER).host), 'the install section names the default CKAN host');
  assert.ok(section.includes('--allow ckan'), 'it gives the line that allows the CKAN server');
});

test('CKAN docs: the README says what a CKAN call reaches', () => {
  const text = README().replace(/\s+/g, ' ');
  for (const sentence of CKAN_SENTENCES) assert.ok(text.includes(sentence), sentence);
});

/** The carried list of CKAN portals, as the file states it. */
function portalList(): { readonly date: string; readonly portals: readonly unknown[] } {
  return JSON.parse(readFileSync(at('portals', 'ckan-portals.json'), 'utf8')) as { date: string; portals: unknown[] };
}

test('portal search docs: the README says how to find a portal and where the list comes from, with the file\'s count and date', () => {
  const text = README().replace(/\s+/g, ' ');
  const { date, portals } = portalList();
  for (const sentence of [
    `- A call names its portal by address. \`find_source\` finds the address: it searches a list of ${portals.length.toLocaleString('en-US')} CKAN portals that this package carries, dated ${date}, and sends nothing. Every portal on it was on the list of the CKAN server's operator when this release was made. A listed portal may not answer. With \`--ckan-server\`, the server at the address you set decides which portals it reads.`,
    "- The list comes from the civic-ai-tools website's portal directory, which is built from two public registries: datenoio/dataportals-registry (data by Dateno (Common Data Index), licensed CC BY 4.0) and dataportals.org (Open Data Commons Public Domain Dedication and License). The list is a changed selection of that data; `portals/ATTRIBUTION.txt` gives the credit and says what was changed.",
    "- `find_source`: searches the inventory's callable entries and returns up to ten, each with its alias and one line. Also searches the carried list of CKAN portals and returns up to five, each with its address. Contacts no source.",
    '`find_source` and `describe_source` read only the inventory file and the portal list this package carries.',
  ]) assert.ok(text.includes(sentence), sentence);
  assert.doesNotMatch(text, /no list of CKAN portals/);
  const counts = [...text.matchAll(/([\d,]+) CKAN portals/g)].map((m) => Number(m[1]?.replaceAll(',', '')));
  assert.deepEqual(counts, [portals.length], 'the README states one count of the list, the file\'s');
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

/** A count as the documents write it: in digits, or as a word up to twenty. */
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
function readNumber(word: string): number {
  return /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.indexOf(word.toLowerCase());
}

/** Every number `pattern` reads in `text`, at least one. */
function numbersIn(text: string, pattern: RegExp, what: string): number[] {
  const found = [...text.replace(/\s+/g, ' ').matchAll(pattern)].map((m) => readNumber(m[1] ?? ''));
  assert.ok(found.length > 0, `${what} is stated`);
  return found;
}

test('G3 D6 (F9): the README\'s "up to ten" is FIND_TOP and its "60 seconds" is APPROVAL_BOUND_MS', () => {
  const text = README();
  for (const n of numbersIn(text, /\bcallable entries and returns up to (\w+)\b/g, 'find_source\'s most results')) assert.equal(n, FIND_TOP);
  for (const n of numbersIn(text, /\bwithin (\w+) seconds\b/g, 'the form\'s bound')) assert.equal(n, APPROVAL_BOUND_MS / 1000);
});

test('G3 D6 (F9): docs/privacy.md\'s "60 seconds" is APPROVAL_BOUND_MS', () => {
  const text = readFileSync(at('docs', 'privacy.md'), 'utf8');
  for (const n of numbersIn(text, /\bwithin (\w+) seconds\b/g, 'the form\'s bound')) assert.equal(n, APPROVAL_BOUND_MS / 1000);
});

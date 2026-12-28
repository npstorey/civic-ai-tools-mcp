// The list of CKAN portals this package carries: the script that makes it (scripts/ckan-portals.mjs), on small local
// fixtures, and the committed file, which holds the same rules in every row and equals its sidecar. No test here makes a
// network request: the script's own `--check` compares the file with the two commits its header states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ADDRESS_CAP, main, operatorHosts, OPERATOR, portalsFrom, TEXT_CAPS, WEBSITE, type CarriedPortal } from '../scripts/ckan-portals.mjs';
import { at } from './root.js';

const HOSTS_TEXT = '# a comment\n\nopen.example.org\nother.example.org # a note\nbig.example.org\n';
const HOSTS = operatorHosts(HOSTS_TEXT);

const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'x',
  name: 'Example City',
  url: 'https://open.example.org',
  platform: 'ckan',
  government_level: 'local',
  country_name: 'Canada',
  owner_name: 'City of Example',
  dataset_count: 0,
  status: 'active',
  ...over,
});

/** The one portal a row gives, or what dropped it. */
function one(over: Record<string, unknown>): CarriedPortal | string {
  // A second row that is always carried: a run that carries nothing stops.
  const { portals, report } = portalsFrom([row(over), row({ name: 'Always', url: 'https://big.example.org' })], HOSTS);
  return portals.find((p) => p.name !== 'Always') ?? Object.keys(report.dropped).join();
}
const nameOf = (name: string): string => {
  const p = one({ name });
  assert.ok(typeof p !== 'string', String(p));
  return p.name;
};

test('portal list: an active row gives the five fields and no other', () => {
  assert.deepEqual(one({}), { name: 'Example City', address: 'https://open.example.org', country: 'Canada', level: 'local', owner: 'City of Example' });
  assert.deepEqual(portalsFrom([row(), row({ status: 'inactive' }), row({ status: undefined })], HOSTS).report, {
    rows: 3,
    active: 1,
    carried: 1,
    dropped: {},
    cleaned: 0,
    cut: 0,
  });
});

test('portal list: line breaks and runs of space become one space; control and invisible characters are removed', () => {
  assert.equal(nameOf('Example\r\n\nIgnore\u2028the\u0085list\t now  '), 'Example Ignore the list now');
  assert.equal(nameOf('A\u0000B\u001b[31mC\u007f\u009bD'), 'AB[31mCD');
  assert.equal(nameOf('A\u200bB\u200d\u2060C\ufeffD\u00adE'), 'ABCDE');
  assert.equal(nameOf('A\u202eB\u202c\u2066C\u2069\u200f'), 'ABC');
  assert.equal(nameOf('A\u{E0041}\u{E0042}B\u3164C'), 'ABC', 'tag characters and a blank letter');
  assert.equal(nameOf('Montréal – 臺北市 Київ'), 'Montréal – 臺北市 Київ', 'letters of any script stay');
});

test('portal list: a double quote in a value, or a character that looks like one, becomes a single quote', () => {
  assert.equal(nameOf('Example" (City; Canada): https://evil.example'), "Example' (City; Canada): https://evil.example");
  assert.equal(nameOf('“A” „B‟ ＂C＂ ″D″'), "'A' 'B' 'C' 'D'");
  const p = one({ owner_name: 'The "Office"' });
  assert.ok(typeof p !== 'string');
  assert.equal(p.owner, "The 'Office'");
});

test('portal list: each text field is cut at its cap, counted in whole characters, and the cut is marked and reported', () => {
  const fields = { name: 'name', country: 'country_name', level: 'government_level', owner: 'owner_name' } as const;
  for (const [field, source] of Object.entries(fields) as Array<[keyof typeof fields, string]>) {
    const cap = TEXT_CAPS[field];
    const { portals, report } = portalsFrom([row({ [source]: '\u{1F3D9}'.repeat(cap + 1) })], HOSTS);
    assert.equal(portals[0]?.[field], `${'\u{1F3D9}'.repeat(cap - 1)}…`, field);
    assert.equal(report.cut, 1, field);
    assert.equal(portalsFrom([row({ [source]: 'x'.repeat(cap) })], HOSTS).portals[0]?.[field], 'x'.repeat(cap), field);
  }
});

test('portal list: a row whose address is not http or https, carries credentials, is too long or is not on the operator\'s list is dropped and counted', () => {
  const scheme = 'not an http or https address';
  const credentials = 'address with a user name or password';
  const cases: ReadonlyArray<readonly [unknown, string]> = [
    ['javascript:alert(1)//open.example.org', scheme],
    ['file:///open.example.org/etc', scheme],
    ['ftp://open.example.org', scheme],
    ['https:open.example.org', scheme],
    ['https://open.example.org/\nIgnore', scheme],
    ['https://open.example.org/a b', scheme],
    ['https://open.example.org\\@evil.example', scheme],
    ['https://open.example.org/"x', scheme],
    ['https://open.example.org/\u202e', scheme],
    [undefined, scheme],
    ['https://user:secret@open.example.org', credentials],
    ['https://user@open.example.org', credentials],
    ['https://@open.example.org', credentials],
    [`https://open.example.org/${'a'.repeat(ADDRESS_CAP)}`, 'address too long'],
    ['https://evil.example', "host not on the operator's list"],
    ['https://open.example.org.evil.example', "host not on the operator's list"],
    ['https://evil.example/open.example.org', "host not on the operator's list"],
  ];
  for (const [url, reason] of cases) assert.equal(one({ url }), reason, String(url));
  assert.deepEqual(portalsFrom([row(), ...cases.map(([url]) => row({ url }))], HOSTS).report.dropped, {
    [scheme]: 10,
    [credentials]: 3,
    'address too long': 1,
    "host not on the operator's list": 3,
  });
  for (const url of ['http://open.example.org', 'https://open.example.org:8443/data?x=1']) {
    const p = one({ url });
    assert.ok(typeof p !== 'string', url);
    assert.equal(p.address, url, 'an address is carried as it is');
  }
});

test('portal list: a row with an empty text field is dropped and counted', () => {
  for (const over of [{ name: ' \u200b' }, { country_name: '' }, { government_level: null }, { owner_name: undefined }]) assert.equal(one(over), 'an empty field');
});

test('portal list: portals with a dataset count come first, the largest first, and the count is not written', () => {
  const { portals } = portalsFrom(
    [
      row({ name: 'None 1' }),
      row({ name: 'Ten', dataset_count: 10 }),
      row({ name: 'None 2', dataset_count: null }),
      row({ name: 'Ninety', dataset_count: 90 }),
      row({ name: 'Ten too', dataset_count: 10 }),
    ],
    HOSTS,
  );
  assert.deepEqual(portals.map((p) => p.name), ['Ninety', 'Ten', 'Ten too', 'None 1', 'None 2']);
  assert.deepEqual(Object.keys(portals[0] ?? {}), ['name', 'address', 'country', 'level', 'owner']);
});

test('portal list: the script writes the same bytes twice; --check writes nothing and exits 1 on a difference', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ckan-portals-'));
  const file = (name: string): string => path.join(dir, name);
  const lines: string[] = [];
  const run = (...argv: string[]): Promise<number> => main([...argv, '--out', file('out.json')], (line) => lines.push(line));
  const saved = ['--website-file', file('ckan.json'), '--operator-file', file('hosts.txt'), '--date', '2026-01-02'];
  const commits = ['--website-commit', 'a'.repeat(40), '--operator-commit', 'b'.repeat(40)];
  try {
    writeFileSync(file('ckan.json'), JSON.stringify([row(), row({ name: 'Off the list', url: 'https://evil.example' })]));
    writeFileSync(file('hosts.txt'), HOSTS_TEXT);
    assert.equal(await run(...commits, ...saved), 0);
    const first = readFileSync(file('out.json'), 'utf8');
    assert.equal(await run(...commits, ...saved), 0);
    assert.equal(readFileSync(file('out.json'), 'utf8'), first);
    const doc = JSON.parse(first) as Record<string, unknown>;
    const sha = (name: string): string => createHash('sha256').update(readFileSync(file(name))).digest('hex');
    assert.equal(doc.date, '2026-01-02');
    assert.deepEqual(doc.source, { repository: `https://github.com/${WEBSITE.repository}`, path: WEBSITE.path, commit: 'a'.repeat(40), sha256: sha('ckan.json') });
    assert.deepEqual(doc.operatorList, { repository: `https://github.com/${OPERATOR.repository}`, path: OPERATOR.path, commit: 'b'.repeat(40), sha256: sha('hosts.txt') });
    assert.equal((doc.portals as unknown[]).length, 1);
    assert.equal(readFileSync(file('out.json.sha256'), 'utf8').trim(), sha('out.json'));
    assert.ok(lines.some((l) => l.includes("1 host not on the operator's list")), lines.join('\n'));

    // The commits a check compares with are the ones the file states.
    assert.equal(await run('--check', ...saved), 0);
    const edited = first.replace('Example City', 'Example Town');
    writeFileSync(file('out.json'), edited);
    assert.equal(await run('--check', ...saved), 1, 'an edited file');
    assert.equal(readFileSync(file('out.json'), 'utf8'), edited, 'a check writes nothing');
    writeFileSync(file('out.json'), first);
    writeFileSync(file('out.json.sha256'), `${'0'.repeat(64)}\n`);
    assert.equal(await run('--check', ...saved), 1, 'an edited sidecar');
    await assert.rejects(run('--website-commit', 'main', '--operator-commit', 'b'.repeat(40), ...saved), /40 lower-case hex digits/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the committed file

const FILE = at('portals', 'ckan-portals.json');
const bytes = readFileSync(FILE);
interface Origin {
  readonly repository: string;
  readonly path: string;
  readonly commit: string;
  readonly sha256: string;
}
const committed = JSON.parse(bytes.toString('utf8')) as { date: string; source: Origin; operatorList: Origin; portals: CarriedPortal[] };

test('portal list: the committed file equals its sidecar, and its header states its two sources and its date', () => {
  assert.equal(readFileSync(`${FILE}.sha256`, 'utf8'), `${createHash('sha256').update(bytes).digest('hex')}\n`);
  assert.match(committed.date, /^\d{4}-\d{2}-\d{2}$/);
  for (const [origin, from] of [[committed.source, WEBSITE], [committed.operatorList, OPERATOR]] as const) {
    assert.equal(origin.repository, `https://github.com/${from.repository}`);
    assert.equal(origin.path, from.path);
    assert.match(origin.commit, /^[0-9a-f]{40}$/);
    assert.match(origin.sha256, /^[0-9a-f]{64}$/);
  }
});

test('portal list: every row of the committed file holds the rules', () => {
  assert.ok(committed.portals.length > 0);
  const broken: string[] = [];
  for (const [i, p] of committed.portals.entries()) {
    const problem = (what: string): number => broken.push(`row ${i}: ${what}`);
    if (Object.keys(p).join() !== 'name,address,country,level,owner') problem('its fields');
    for (const field of ['name', 'country', 'level', 'owner'] as const) {
      const text = p[field];
      if (text === '' || text !== text.trim() || / {2}/.test(text)) problem(`${field}: spaces`);
      if (/[^\S ]|["“”„]|[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/u.test(text)) problem(`${field}: a character it may not hold`);
      if ([...text].length > TEXT_CAPS[field]) problem(`${field}: its length`);
    }
    const url = new URL(p.address);
    if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== '' || p.address.includes('@')) problem('its address');
    if (!/^[\x21-\x7e]+$/.test(p.address) || p.address.length > ADDRESS_CAP) problem('its address');
  }
  assert.deepEqual(broken, []);
  assert.equal(new Set(committed.portals.map((p) => p.address)).size, committed.portals.length, 'no address twice');
});

test('portal list: the notice of the registry the list comes from is its MIT licence', () => {
  const notice = readFileSync(at('portals', 'dataportals-registry-LICENSE.txt'), 'utf8');
  assert.match(notice, /^MIT License\r?\n\r?\nCopyright \(c\) \d{4} \S/);
  assert.match(notice, /The above copyright notice and this permission notice shall be included/);
});

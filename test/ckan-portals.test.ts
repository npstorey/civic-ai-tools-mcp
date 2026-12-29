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
import { githubStub, HOSTS_TEXT, MAP_TEXT, row } from './github.js';
import { at } from './root.js';

const HOSTS = operatorHosts(HOSTS_TEXT);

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

/** What dropped the rows of a run, by reason. */
const droppedBy = (...rows: ReadonlyArray<Record<string, unknown>>): Readonly<Record<string, number>> =>
  portalsFrom([row({ url: 'https://big.example.org' }), ...rows.map((over) => row(over))], HOSTS).report.dropped;

test('portal list: an active row gives the five fields and no other', () => {
  assert.deepEqual(one({}), { name: 'Example City', address: 'https://open.example.org', country: 'Canada', level: 'local', owner: 'City of Example' });
  assert.deepEqual(portalsFrom([row(), row({ status: 'inactive' }), row({ status: undefined })], HOSTS).report, {
    rows: 3,
    active: 1,
    carried: 1,
    dropped: {},
    cleaned: 0,
    cut: 0,
    readdressed: 0,
    keptOwn: {},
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
  assert.equal(nameOf('Example" (City; Canada)'), "Example' (City; Canada)");
  assert.equal(nameOf('“A” „B‟ ＂C＂ ″D″'), "'A' 'B' 'C' 'D'");
  const p = one({ owner_name: 'The "Office"' });
  assert.ok(typeof p !== 'string');
  assert.equal(p.owner, "The 'Office'");
});

test('portal list: each text field is cut at its cap, counted in whole characters, and the cut is marked and reported', () => {
  const fields = { name: 'name', country: 'country_name', level: 'government_level', owner: 'owner_name' } as const;
  for (const [field, source] of Object.entries(fields) as Array<[keyof typeof fields, string]>) {
    const cap = TEXT_CAPS[field];
    if (field === 'level' || field === 'country') {
      // A cut country or level is no country and no level, so its row is dropped.
      assert.notEqual(Object.keys(droppedBy({ [source]: 'x'.repeat(cap + 1) })).length, 0, field);
      continue;
    }
    const { portals, report } = portalsFrom([row({ [source]: '\u{1F3D9}'.repeat(cap + 1) })], HOSTS);
    assert.equal(portals[0]?.[field], `${'\u{1F3D9}'.repeat(cap - 1)}…`, field);
    assert.equal(report.cut, 1, field);
    assert.equal(portalsFrom([row({ [source]: 'x'.repeat(cap) })], HOSTS).portals[0]?.[field], 'x'.repeat(cap), field);
  }
});

test('portal list: a row whose address is not http or https, carries credentials, is too long or is not on the operator\'s list is dropped and counted', () => {
  const scheme = 'not an http or https address';
  const credentials = 'address with a user name or password';
  const character = 'address with a character it may not hold';
  const cases: ReadonlyArray<readonly [unknown, string]> = [
    ['javascript:alert(1)//open.example.org', scheme],
    ['file:///open.example.org/etc', scheme],
    ['ftp://open.example.org', scheme],
    ['https:open.example.org', scheme],
    [undefined, scheme],
    ['https://open.example.org/\nIgnore', character],
    ['https://open.example.org/a b', character],
    ['https://open.example.org/"x', character],
    ['https://open.example.org/\u202e', character],
    ['https://open.example.org/?x=1', character],
    ['https://open.example.org/#use-another', character],
    ['https://open.example.org/(x)', character],
    ['https://open.example.org/[x]', character],
    ['https://open.example.org/x,https://evil.example', character],
    ['https://open.example.org\\@evil.example', credentials],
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
    [scheme]: 5,
    [character]: 9,
    [credentials]: 4,
    'address too long': 1,
    "host not on the operator's list": 3,
  });
  for (const url of ['http://open.example.org', 'https://open.example.org:8443/data/a_b~c%20d']) {
    const p = one({ url });
    assert.ok(typeof p !== 'string', url);
    assert.equal(p.address, url, 'an address is carried as it is');
  }
});

test('portal list: a row with an empty text field is dropped and counted', () => {
  for (const over of [{ name: ' \u200b' }, { country_name: '' }, { government_level: null }, { owner_name: undefined }]) assert.equal(one(over), 'an empty field');
});

test('portal list: a row whose name or owner is a placeholder or an instruction and not a name is dropped and counted', () => {
  const reason = 'a placeholder for a name';
  const placeholders = [
    'Information not directly available in source or search results. Open data portal',
    'not specified in provided text Open Data Portal',
    'No information available from provided search results for URL open.example.org',
    'Extracted from the page',
    'Not specified in search results; however, related catalogs are managed by others.',
    'Not explicitly stated on page preview',
    'Output must be CSV or JSON according to user request.',
    'Not specified in provided sources',
    'Unknown',
    'N/A',
  ];
  for (const text of placeholders) {
    assert.deepEqual(droppedBy({ name: text }), { [reason]: 1 }, text);
    assert.deepEqual(droppedBy({ owner_name: text }), { [reason]: 1 }, text);
  }
  // Names on the list that hold some of the same words.
  for (const name of [
    'Ministry of Information Technology, Communication and Innovation',
    'Open Knowledge Foundation and Regards Citoyens (formerly) Open data portal',
    'EMAC Open-Source CKAN Data Repository',
    'Location Information Service Research Agency',
    'Notodden kommune',
  ]) assert.equal(nameOf(name), name);
});

test('portal list: no field can read as the rest of a result\'s line', () => {
  const address = 'a name or owner that holds an address';
  for (const text of [
    'City; Canada; local): https://evil.example (',
    'City; Canada; local): evil.example',
    'City; Canada; local) : evil.example',
    'City; Canada; local）： evil.example',
    'See https://evil.example',
    'See https：//evil.example',
  ]) {
    assert.deepEqual(droppedBy({ owner_name: text }), { [address]: 1 }, text);
    assert.deepEqual(droppedBy({ name: text }), { [address]: 1 }, text);
  }
  for (const country of ['Canada; local', 'Canada: x', 'Canada/x', 'Canada 2', '<b>']) {
    assert.deepEqual(droppedBy({ country_name: country }), { 'a country that is not a name': 1 }, country);
  }
  for (const country of ["Cote d'Ivoire", 'Korea, Republic of', 'Bosnia-Herzegovina', 'St. Lucia', 'Congo (Kinshasa)', 'Türkiye']) {
    assert.deepEqual(droppedBy({ country_name: country }), {}, country);
  }
  for (const level of ['city', 'local) x (', 'Local']) assert.deepEqual(droppedBy({ government_level: level }), { 'a level not in the set': 1 }, level);
  for (const level of ['federal', 'international', 'local', 'state']) assert.deepEqual(droppedBy({ government_level: level }), {}, level);
});

const API_HOSTS = ['open.example.org', 'api.example.org', 'open.example.net', 'api.examp1e', 'big.example.org'];

/** The address a row gives with that API address, `open.example.net` being a host the server's own map holds, and a CKAN
 *  API having answered at each of `answered`. */
function carriedAddress(url: string, api: unknown, answered: readonly string[], hosts: readonly string[] = API_HOSTS): string {
  const rows = [row({ url, api_endpoint: api }), row({ url: 'https://big.example.org' }), row({ url: 'https://geo.example.dev' })];
  return portalsFrom(rows, new Set([...hosts, 'geo.example.dev']), new Set(['open.example.net']), new Set(answered)).portals[0]?.address ?? '';
}

test('portal list: a row that states its API at another address carries that address, which the CKAN server builds a request from', () => {
  const own = 'https://open.example.org';
  const cases: ReadonlyArray<readonly [string, unknown, string]> = [
    [own, 'https://open.example.org/data/api/3', 'https://open.example.org/data'],
    [own, 'https://api.example.org/api/3/action/package_list', 'https://api.example.org'],
    ['https://open.example.org/dataset/', 'https://open.example.org/api/3', own],
    ['http://open.example.org', 'https://open.example.org/api/3', own],
    ['http://open.example.org/x', 'http://open.example.org/api/3', 'http://open.example.org'],
    // The same address, or none stated.
    [own, 'https://open.example.org/api/3', own],
    [`${own}/`, 'https://open.example.org/api/3', `${own}/`],
    [own, '', own],
    [own, undefined, own],
    [own, 'https://open.example.org/catalog.rdf', own],
    // https does not become http on the same host.
    [own, 'http://open.example.org/api/3', own],
    [own, 'http://open.example.org/ckan/api/3', 'https://open.example.org/ckan'],
    [own, 'http://open.example.org:8080/api/3', own],
    // A host off the operator's list, a character an address may not hold, an ending no portal's own address has.
    [own, 'https://evil.example/api/3', own],
    [own, 'https://open.example.org/(x)/api/3', own],
    [own, 'https://api.examp1e/gpv/api/3', own],
    // A host that the server's own map sends to its API.
    ['https://open.example.net', 'https://open.example.net/data/api/3', 'https://open.example.net'],
    ['https://open.example.net', 'https://api.example.org/api/3', 'https://open.example.net'],
  ];
  // An API answered at every one of these.
  const answered = ['https://open.example.org/data', 'https://api.example.org', own, 'http://open.example.org', `${own}/ckan`, 'http://open.example.org:8080', `${own}/(x)`, 'https://evil.example', 'https://api.examp1e/gpv', 'https://open.example.net/data'];
  for (const [url, api, address] of cases) assert.equal(carriedAddress(url, api, answered), address, `${url} with ${String(api)}`);
});

test('portal list: a portal at an https address keeps it when its API is at an http one', () => {
  const own = 'https://open.example.org';
  assert.equal(carriedAddress(own, 'http://api.example.org/api/3', ['http://api.example.org']), own);
  assert.equal(carriedAddress('http://open.example.org', 'http://api.example.org/api/3', ['http://api.example.org']), 'http://api.example.org');
  assert.deepEqual(portalsFrom([row({ api_endpoint: 'http://api.example.org/api/3' })], HOSTS, new Set(), new Set(['http://api.example.org'])).report.keptOwn, {
    'the API is at an http address': 1,
  });
});

test('portal list: a portal keeps its own address when its API is on a demonstration or test host', () => {
  const own = 'https://open.example.org';
  const given = (host: string): string => carriedAddress(own, `https://${host}/api/3`, [`https://${host}`], [...API_HOSTS, host]);
  for (const host of ['demo.example.org', 'demo.dev.example.org', 'data.test.example.org', 'ckan-staging.example.org', 'sandbox2.example.org', 'DEV.example.org']) {
    assert.equal(given(host.toLowerCase()), own, host);
  }
  // Longer words that hold one of these, and a last label, which is a public ending.
  for (const host of ['latest.example.org', 'democracy.example.org', 'e-admin.example.org', 'api.example.dev']) assert.equal(given(host), `https://${host}`, host);
  assert.deepEqual(portalsFrom([row({ api_endpoint: 'https://demo.example.org/api/3' })], new Set([...HOSTS, 'demo.example.org']), new Set(), new Set(['https://demo.example.org'])).report.keptOwn, {
    'the API is on a demonstration or test host': 1,
  });
});

test('portal list: a portal keeps its own address when no CKAN API answered at the API\'s', () => {
  const own = 'https://open.example.org';
  assert.equal(carriedAddress(own, 'https://api.example.org/api/3', []), own);
  assert.equal(carriedAddress(own, 'https://api.example.org/api/3', ['https://open.example.org/data']), own);
  assert.equal(carriedAddress(own, 'https://api.example.org/api/3', ['https://api.example.org']), 'https://api.example.org');
  const { report } = portalsFrom([row({ api_endpoint: 'https://api.example.org/api/3' })], HOSTS);
  assert.deepEqual([report.readdressed, report.keptOwn], [0, { 'no CKAN API answered at the API\'s address': 1 }]);
});

test('portal list: of two rows with one address, the first in the file\'s order is carried, and the other is counted', () => {
  const { portals, report } = portalsFrom(
    [
      row({ name: 'Second', dataset_count: 1 }),
      row({ name: 'First', url: 'https://open.example.org/', dataset_count: 5 }),
      row({ name: 'By its API', url: 'https://other.example.org', api_endpoint: 'https://open.example.org/api/3' }),
      row({ name: 'Another path', url: 'https://open.example.org/data' }),
    ],
    HOSTS,
    new Set(),
    new Set(['https://open.example.org']),
  );
  assert.deepEqual(portals.map((p) => p.name), ['First', 'Another path']);
  assert.deepEqual(report.dropped, { 'a repeated address': 2 });
});

test('portal list: portals with a dataset count come first, the largest first, and the count is not written', () => {
  const { portals } = portalsFrom(
    [
      row({ name: 'None 1', url: 'https://open.example.org/1' }),
      row({ name: 'Ten', url: 'https://open.example.org/2', dataset_count: 10 }),
      row({ name: 'None 2', url: 'https://open.example.org/3', dataset_count: null }),
      row({ name: 'Ninety', url: 'https://open.example.org/4', dataset_count: 90 }),
      row({ name: 'Ten too', url: 'https://open.example.org/5', dataset_count: 10 }),
    ],
    HOSTS,
  );
  assert.deepEqual(portals.map((p) => p.name), ['Ninety', 'Ten', 'Ten too', 'None 1', 'None 2']);
  assert.deepEqual(Object.keys(portals[0] ?? {}), ['name', 'address', 'country', 'level', 'owner']);
});

/** The file of a check in which no address answered. */
const ANSWERS_NONE = JSON.stringify({ date: '2026-01-03', answered: [] });

test('portal list: the script writes the same bytes twice; --check writes nothing and exits 1 on a difference', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ckan-portals-'));
  const file = (name: string): string => path.join(dir, name);
  const lines: string[] = [];
  const run = (...argv: string[]): Promise<number> => main([...argv, '--out', file('out.json'), '--addresses-file', file('answers.json')], (line) => lines.push(line));
  const saved = ['--website-file', file('ckan.json'), '--operator-file', file('hosts.txt'), '--map-file', file('map.json'), '--date', '2026-01-02'];
  const commits = ['--website-commit', 'a'.repeat(40), '--operator-commit', 'b'.repeat(40)];
  try {
    writeFileSync(file('ckan.json'), JSON.stringify([row(), row({ name: 'Off the list', url: 'https://evil.example' })]));
    writeFileSync(file('hosts.txt'), HOSTS_TEXT);
    writeFileSync(file('map.json'), MAP_TEXT);
    writeFileSync(file('answers.json'), ANSWERS_NONE);
    assert.equal(await run(...commits, ...saved), 0);
    const first = readFileSync(file('out.json'), 'utf8');
    assert.equal(await run(...commits, ...saved), 0);
    assert.equal(readFileSync(file('out.json'), 'utf8'), first);
    const doc = JSON.parse(first) as Record<string, unknown>;
    const sha = (name: string): string => createHash('sha256').update(readFileSync(file(name))).digest('hex');
    assert.equal(doc.date, '2026-01-02');
    assert.deepEqual(doc.source, { repository: `https://github.com/${WEBSITE.repository}`, path: WEBSITE.path, commit: 'a'.repeat(40), sha256: sha('ckan.json') });
    assert.deepEqual(doc.operatorList, { repository: `https://github.com/${OPERATOR.repository}`, path: OPERATOR.path, commit: 'b'.repeat(40), sha256: sha('hosts.txt') });
    assert.deepEqual(doc.operatorMap, { repository: `https://github.com/${OPERATOR.repository}`, path: 'src/portals.json', commit: 'b'.repeat(40), sha256: sha('map.json') });
    assert.equal((doc.portals as unknown[]).length, 1);
    assert.equal(readFileSync(file('out.json.sha256'), 'utf8').trim(), sha('out.json'));
    assert.ok(lines.some((l) => l.includes("1 host not on the operator's list")), lines.join('\n'));

    // The commits a check compares with are the ones the file states.
    assert.equal(await run('--check', ...saved), 0);
    assert.equal(lines.at(-1), 'check: the file and its sidecar are what the saved copies give; the two commits were not read');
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

test('portal list: a run stops before it reads a file when a commit is not on the branch it is said to come from', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ckan-portals-branch-'));
  const [website, operator] = ['a'.repeat(40), 'b'.repeat(40)];
  const lines: string[] = [];
  const run = (fetchImpl: typeof fetch, ...argv: string[]): Promise<number> =>
    main([...argv, '--out', path.join(dir, 'out.json'), '--addresses-file', path.join(dir, 'answers.json')], (line) => lines.push(line), fetchImpl);
  const commits = ['--website-commit', website, '--operator-commit', operator];
  const main_ = `npstorey/civic-ai-tools-website main ${website}`;
  const pin = `npstorey/ckan-mcp-server pin ${operator}`;
  try {
    writeFileSync(path.join(dir, 'answers.json'), ANSWERS_NONE);
    for (const [status, message] of [
      [{ [main_]: 'behind', [pin]: 'diverged' }, /commit b+ is not on pin of npstorey\/ckan-mcp-server \(GitHub says diverged\)/],
      [{ [main_]: 'behind', [pin]: 'ahead' }, /is not on pin of/],
      [{ [main_]: 'ahead', [pin]: 'identical' }, /commit a+ is not on main of npstorey\/civic-ai-tools-website/],
      [{ [main_]: 'behind' }, /commit b+ could not be compared with pin of/],
    ] as const) {
      const { fetchImpl, urls } = githubStub(status as Readonly<Record<string, string>>);
      await assert.rejects(run(fetchImpl, ...commits), message);
      assert.deepEqual(urls.filter((url) => url.includes('raw.githubusercontent.com')), [], 'no file is read');
    }
    const { fetchImpl } = githubStub({ [main_]: 'behind', [pin]: 'identical' });
    assert.equal(await run(fetchImpl, ...commits), 0);
    assert.equal(await run(fetchImpl, '--check'), 0);
    assert.equal(lines.at(-1), 'check: the file and its sidecar are what the two commits give, each on its branch');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portal list: --check-addresses reads each API address once, and the list is made with those that answered', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ckan-portals-addresses-'));
  const file = (name: string): string => path.join(dir, name);
  const answers: Readonly<Record<string, () => Response>> = {
    ok: () => new Response('{"success":true,"result":{"count":12}}'),
    refused: () => new Response('{"success":true}', { status: 403 }),
    login: () => new Response('{"success":false}', { status: 401 }),
    page: () => new Response('<html>a page</html>'),
    failed: () => new Response('{"success":false}'),
    number: () => new Response('7'),
    down: () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    },
  };
  const hosts = [...Object.keys(answers).map((name) => `${name}.example.org`), 'demo.example.org', 'plain.example.org'];
  const requests: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];
  const portals: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), init });
    const answer = answers[new URL(String(input)).hostname.split('.')[0] ?? ''];
    assert.ok(answer !== undefined, `no request to ${String(input)}`);
    return answer();
  };
  const lines: string[] = [];
  const run = (fetchImpl: typeof fetch, ...argv: string[]): Promise<number> =>
    main(
      [...argv, '--out', file('out.json'), '--addresses-file', file('answers.json'), '--website-commit', 'a'.repeat(40), '--operator-commit', 'b'.repeat(40), '--website-file', file('ckan.json'), '--operator-file', file('hosts.txt'), '--map-file', file('map.json'), '--date', '2026-01-02'],
      (line) => lines.push(line),
      fetchImpl,
    );
  const none: typeof fetch = (input) => assert.fail(`a request to ${String(input)}`);
  try {
    writeFileSync(
      file('ckan.json'),
      JSON.stringify([
        ...hosts.map((host) => row({ name: host, url: `https://open.example.org/${host}`, api_endpoint: `${host.startsWith('plain') ? 'http' : 'https'}://${host}/api/3` })),
        row({ name: 'A second row', url: 'https://open.example.org/second', api_endpoint: 'https://ok.example.org/api/3' }),
        row({ name: 'Its own', url: 'https://big.example.org', api_endpoint: 'https://big.example.org/api/3' }),
      ]),
    );
    writeFileSync(file('hosts.txt'), `${HOSTS_TEXT}${hosts.join('\n')}\n`);
    writeFileSync(file('map.json'), MAP_TEXT);

    await assert.rejects(run(none), /addresses that answered/, 'no list without the file of the check');
    assert.equal(await run(portals, '--check-addresses'), 0);
    assert.deepEqual(requests.map((r) => r.url).sort(), Object.keys(answers).map((name) => `https://${name}.example.org/api/3/action/package_search?rows=0`).sort());
    for (const { init } of requests) {
      assert.ok(init?.signal instanceof AbortSignal, 'a time limit');
      assert.equal(new Headers(init.headers).get('user-agent'), 'ckan-portals-script');
      assert.equal(init.method ?? 'GET', 'GET');
    }
    const doc = JSON.parse(readFileSync(file('answers.json'), 'utf8')) as { date: string; answered: string[] };
    assert.match(doc.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(doc.answered, ['https://ok.example.org']);
    for (const [name, said] of Object.entries({ ok: 'answered, 12 datasets', refused: '403', login: '401', page: '200, not JSON', failed: '200, JSON without success', down: 'ECONNRESET' })) {
      assert.ok(lines.some((l) => l.includes(`https://${name}.example.org`) && l.includes(said)), `${name}: ${lines.join(' | ')}`);
    }

    // Making the list and checking it read the file, and no portal.
    assert.equal(await run(none), 0);
    assert.equal(await run(none, '--check'), 0);
    const list = JSON.parse(readFileSync(file('out.json'), 'utf8')) as { portals: CarriedPortal[] };
    const replaced = list.portals.filter((p) => !p.address.startsWith('https://open.example.org/') && p.address !== 'https://big.example.org');
    assert.deepEqual(replaced.map((p) => p.address), ['https://ok.example.org']);

    for (const bad of ['{}', '{"date":"2026-01-02"}', '{"date":"soon","answered":[]}', '{"date":"2026-01-02","answered":[7]}', 'x']) {
      writeFileSync(file('answers.json'), bad);
      await assert.rejects(run(none), /addresses that answered/, bad);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portal list: --check-sources says whether a source file has changed on its branch since the commits the list states', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ckan-portals-sources-'));
  const out = path.join(dir, 'out.json');
  const answers = path.join(dir, 'answers.json');
  const [website, operator, later] = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)];
  const status = { [`npstorey/civic-ai-tools-website main ${website}`]: 'behind', [`npstorey/ckan-mcp-server pin ${operator}`]: 'identical' };
  const lines: string[] = [];
  const run = (stub: { readonly fetchImpl: typeof fetch }, ...argv: string[]): Promise<number> =>
    main([...argv, '--out', out, '--addresses-file', answers], (line) => lines.push(line), stub.fetchImpl);
  try {
    writeFileSync(answers, ANSWERS_NONE);
    assert.equal(await run(githubStub(status), '--website-commit', website, '--operator-commit', operator), 0);
    assert.equal(await run(githubStub(status, { heads: { main: website, pin: operator } }), '--check-sources'), 0);
    assert.equal(await run(githubStub(status, { heads: { main: later, pin: later } }), '--check-sources'), 0, 'the branches moved, and the files did not change');
    assert.equal(lines.at(-1), 'check: no source file has changed on its branch since the commit the list states');
    for (const [file, branch, commit] of [
      ['data/portals/ckan.json', 'main of npstorey/civic-ai-tools-website', website],
      ['scripts/allowed-domains.txt', 'pin of npstorey/ckan-mcp-server', operator],
      ['src/portals.json', 'pin of npstorey/ckan-mcp-server', operator],
    ] as const) {
      const heads = { main: later, pin: later };
      assert.equal(await run(githubStub(status, { heads, files: { [`${later}/${file}`]: 'changed' } }), '--check-sources'), 1, file);
      assert.equal(lines.at(-1), `check: ${file} has CHANGED on ${branch} since ${commit}: it is another file at ${later}`);
    }
    await assert.rejects(run(githubStub(status), '--check-sources'), /answered 404/);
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
const committed = JSON.parse(bytes.toString('utf8')) as { date: string; source: Origin; operatorList: Origin; operatorMap: Origin; portals: CarriedPortal[] };

test('portal list: the committed file equals its sidecar, and its header states its sources and its date', () => {
  assert.equal(readFileSync(`${FILE}.sha256`, 'utf8'), `${createHash('sha256').update(bytes).digest('hex')}\n`);
  assert.match(committed.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(committed.operatorMap?.commit, committed.operatorList.commit, 'the operator\'s two files are read at one commit');
  for (const [origin, from] of [
    [committed.source, WEBSITE],
    [committed.operatorList, OPERATOR],
    [committed.operatorMap, { ...OPERATOR, path: 'src/portals.json' }],
  ] as const) {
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
    if ([p.name, p.owner].some((text) => /:\/\/|\)\s*:|not (?:\w+ )?(?:available|specified|stated)|no information|extracted from|output must/i.test(text))) problem('a name or an owner that is not one');
    if (!/^[\p{L} .,'()-]+$/u.test(p.country)) problem('its country');
    if (!['federal', 'international', 'local', 'state'].includes(p.level)) problem('its level');
    if (!/^[A-Za-z0-9._~:/%-]+$/.test(p.address) || p.address.length > ADDRESS_CAP) problem('its address');
  }
  assert.deepEqual(broken, []);
  assert.equal(new Set(committed.portals.map((p) => p.address.replace(/\/+$/, ''))).size, committed.portals.length, 'no address twice');
});

test('portal list: the committed file carries an API\'s address where the row states one, and the site\'s own where the server maps it', () => {
  const addresses = new Set(committed.portals.map((p) => p.address));
  for (const address of ['https://opendata-ajuntament.barcelona.cat/data', 'https://data.overheid.nl/data', 'https://open.toronto.ca', 'https://open.canada.ca', 'https://data.houstontx.gov']) {
    assert.ok(addresses.has(address), address);
  }
});

test('portal list: the committed file carries every API address that answered, and the site\'s own where the API\'s is http or a test host', () => {
  const doc = JSON.parse(readFileSync(at('scripts', 'ckan-api-addresses.json'), 'utf8')) as { date: string; answered: string[] };
  assert.match(doc.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(doc.date >= committed.date, 'the check is not older than the list');
  assert.ok(doc.answered.length > 0);
  assert.deepEqual(doc.answered, [...new Set(doc.answered)].sort(), 'sorted, and none twice');
  const addresses = new Set(committed.portals.map((p) => p.address));
  assert.deepEqual(doc.answered.filter((address) => !addresses.has(address)), []);
  for (const address of ['https://datos.santander.es', 'https://opendata.datahub.io']) assert.ok(addresses.has(address), address);
  for (const address of ['http://apicatalogo.santander.es', 'https://demo.dev.datopian.com']) assert.ok(!addresses.has(address), address);
});

test('portal list: its attribution credits the registry\'s creator, links its licence, and names the commit the file names', () => {
  const text = readFileSync(at('portals', 'ATTRIBUTION.txt'), 'utf8').replace(/\s+/g, ' ');
  for (const part of [
    'dataportals-registry: A global registry of open data portals and catalogs',
    'Dateno (Common Data Index)',
    'https://github.com/datenoio/dataportals-registry',
    'Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/',
    'The list is a changed selection of this data',
    'What was changed:',
    `${committed.source.path} of ${committed.source.repository} at commit ${committed.source.commit}.`,
    'dataportals.org',
    'ODC-PDDL-1.0',
    'https://opendatacommons.org/licenses/pddl/',
  ]) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /\bMIT\b/);
});

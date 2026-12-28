#!/usr/bin/env node
/**
 * Writes portals/ckan-portals.json, the list of CKAN portals this package carries and find_source searches, and its
 * .sha256 sidecar, from three files at two stated commits:
 *
 *   - the website's list of CKAN portals (data/portals/ckan.json in npstorey/civic-ai-tools-website);
 *   - the list of hosts the CKAN server's operator allows (scripts/allowed-domains.txt in npstorey/ckan-mcp-server);
 *   - that server's own map of portals (src/portals.json at the same commit).
 *
 * THE RULE. Every row of the website's list whose `status` is "active" and whose address is on the operator's list, with
 * five fields: name, address, country, level and owner. The names and owners are other people's text, and a model reads
 * them, so each text field is cleaned (`cleanText`): line breaks and runs of space become one space, control and
 * invisible characters are removed, a double quote becomes a single one, and the length is capped. find_source prints a
 * portal as `"name" (owner; country; level): address`, so no field may read as the rest of that line: a row is dropped
 * when a field breaks its rule (`textProblem`, `addressProblem`), when a field is empty, or when its name or owner is a
 * placeholder or an instruction and not a name (`PLACEHOLDERS`). The run prints how many rows were dropped, by reason,
 * and how many fields were cleaned or cut.
 *
 * THE ADDRESS. The CKAN server requests `<address>/api/3/action/...`, except for the hosts its own map holds, which it
 * sends to the API's address itself. So where a row states the address of its API, on a host the operator allows, and the
 * map does not hold the row's host, the address carried is the one the API is under (`addressOf`). An https address does
 * not become http on the same host. The portal keeps its own address when:
 *   - its own is https and the API's, on another host, is http;
 *   - the API's host is a demonstration or test host (`TEST_LABEL`);
 *   - no CKAN API answered at the API's address when this release was made.
 * The last is read from scripts/ckan-api-addresses.json, the date of a check and the addresses that answered in it.
 * `--check-addresses` makes that file: a person runs it at a release, and the tests, CI and the server never do. It sends
 * one GET to `<address>/api/3/action/package_search?rows=0` for each address the other rules leave, and counts as an
 * answer only JSON whose `success` is true.
 *
 * THE ORDER. Portals with a dataset count first, the largest first; then the others; equal counts stay in the website's
 * order. The search breaks ties by this order. The count is not written. Of two rows with the same address, the first in
 * this order is carried.
 *
 * THE DATE is that of the last commit that changed the website's list, at or before the website commit used, in UTC. It
 * is read from GitHub, so nobody types it.
 *
 * THE COMMITS. GitHub serves the commits of every fork under each repository of the network, so a file that is there does
 * not show whose it is. The run asks GitHub whether each commit is on its branch, the website's `main` and the server's
 * `pin`, and stops when one is not.
 *
 * DETERMINISTIC. The same two commits, with the same file of addresses that answered, give the same bytes. `--check` makes
 * the file again in memory and compares it and the sidecar with what is on disk: it writes nothing, and exits 1 on a
 * difference. `--check-sources` compares the three source files, as the list states them, with the same files on their
 * branches now, and exits 1 when one has changed. scripts/publish.mjs runs both before a release.
 *
 * Usage:
 *   node scripts/ckan-portals.mjs --website-commit <sha> --operator-commit <sha>
 *   node scripts/ckan-portals.mjs --check            (the commits the file on disk states, unless both are given)
 *   node scripts/ckan-portals.mjs --check-addresses  (the same)
 *   node scripts/ckan-portals.mjs --check-sources
 * A release: --check-sources; when a file has changed, the newer commits in the next two; --check-addresses, once; then
 * the list, with the two commits.
 * Options, for a run that reads saved copies and no network, and so checks no commit (all four together):
 *   --website-file <path>  --operator-file <path>  --map-file <path>  --date <YYYY-MM-DD>
 *   --out <path>             the list to write or check (default portals/ckan-portals.json)
 *   --addresses-file <path>  the addresses that answered (default scripts/ckan-api-addresses.json)
 *
 * Zero dependencies: `node:` modules and global fetch.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const WEBSITE = Object.freeze({ repository: 'npstorey/civic-ai-tools-website', branch: 'main', path: 'data/portals/ckan.json' });
export const OPERATOR = Object.freeze({ repository: 'npstorey/ckan-mcp-server', branch: 'pin', path: 'scripts/allowed-domains.txt' });
export const SERVER_MAP = Object.freeze({ ...OPERATOR, path: 'src/portals.json' });
export const OUT = fileURLToPath(new URL('../portals/ckan-portals.json', import.meta.url));
export const ADDRESSES = fileURLToPath(new URL('./ckan-api-addresses.json', import.meta.url));

/** The most characters each text field may hold. */
export const TEXT_CAPS = Object.freeze({ name: 200, country: 60, level: 60, owner: 200 });
/** The most characters an address may hold: a longer one drops its row. */
export const ADDRESS_CAP = 200;

/** The levels a row may state. */
export const LEVELS = Object.freeze(['federal', 'international', 'local', 'state']);

/** What a name or an owner holds when the source had none: a remark that it was not found, or an instruction. */
export const PLACEHOLDERS = Object.freeze([
  /\bnot (?:directly |explicitly )?(?:available|found|given|known|provided|specified|stated)\b/i,
  /\bno information\b/i,
  /^extracted from\b/i,
  /\boutput must\b/i,
  /^(?:n\/?a|none|null|tbd|undefined|unknown)$/i,
]);

/** A part of a host's name that says it is a demonstration or a test: a whole label, or one side of a hyphen in it. */
const TEST_LABEL = /^(?:demo|dev|test|staging|sandbox)\d*$/;

/** How long one address may take to answer, in ms. */
const ANSWER_LIMIT_MS = 20_000;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** One text field, cleaned and capped: `{ text, cut }`. A value that is not a string is empty. */
export function cleanText(value, cap) {
  if (typeof value !== 'string') return { text: '', cut: false };
  const text = value
    .replace(/[\t\n\v\f\r\u0085\p{Z}]/gu, ' ')
    // Control, format (zero-width, bidirectional marks), private-use, unpaired and other characters that show nothing.
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu, '')
    // The double quote, and the characters that look like one.
    .replace(/["\u201C-\u201F\u2033\u2036\u275D\u275E\u301D-\u301F\uFF02]/gu, "'")
    .replace(/ +/g, ' ')
    .trim();
  const characters = [...text];
  if (characters.length <= cap) return { text, cut: false };
  return { text: `${characters.slice(0, cap - 1).join('').trimEnd()}…`, cut: true };
}

/** Why a row's cleaned text is not carried, or null when it is: one reason from a fixed set. */
export function textProblem({ name, country, level, owner }) {
  if ([name, country, level, owner].includes('')) return 'an empty field';
  if ([name, owner].some((text) => PLACEHOLDERS.some((pattern) => pattern.test(text)))) return 'a placeholder for a name';
  // Compared in their plain forms: a full-width colon or bracket reads the same.
  if ([name, owner].some((text) => /:\/\/|\)\s*:/.test(text.normalize('NFKC')))) return 'a name or owner that holds an address';
  if (!/^[\p{L} .,'()-]+$/u.test(country)) return 'a country that is not a name';
  if (!LEVELS.includes(level)) return 'a level not in the set';
  return null;
}

/** Why an address is not carried, or null when it is: one reason from a fixed set. */
export function addressProblem(address, hosts) {
  if (typeof address !== 'string') return 'not an http or https address';
  if (address.length > ADDRESS_CAP) return 'address too long';
  const authority = /^https?:\/\/([^/?#]+)(?:[/?#].*)?$/s.exec(address)?.[1];
  if (authority === undefined) return 'not an http or https address';
  if (authority.includes('@')) return 'address with a user name or password';
  // Written plainly: no query, fragment, bracket, quote or space, which a reader or a URL parser could take otherwise.
  if (!/^[A-Za-z0-9._~:/%-]+$/.test(address)) return 'address with a character it may not hold';
  let host;
  try {
    host = new URL(address).hostname;
  } catch {
    return 'not an http or https address';
  }
  return hosts.has(host) ? null : "host not on the operator's list";
}

/** The hosts of the operator's list: one on a line, `#` starting a comment. */
export function operatorHosts(text) {
  const hosts = text.split('\n').map((line) => line.replace(/#.*$/, '').trim()).filter((line) => line !== '');
  if (hosts.length === 0) throw new Error("the operator's list holds no host");
  return new Set(hosts);
}

/** The hosts of the server's own map, each of which it sends to the API's address itself. */
export function mappedHosts(map) {
  if (!Array.isArray(map?.portals) || map.portals.length === 0) throw new Error("the server's map holds no portal");
  return new Set(map.portals.flatMap((p) => [p.api_url, ...(p.api_url_aliases ?? [])]).map((url) => new URL(url).hostname));
}

const lastLabel = (host) => host.slice(host.lastIndexOf('.') + 1);
const trimmed = (address) => address.replace(/\/+$/, '');

/** Whether a host is a demonstration or test host. Its last label is a public ending, and `.dev` is one. */
const isTestHost = (host) => host.split('.').slice(0, -1).some((label) => label.split('-').some((part) => TEST_LABEL.test(part)));

/** The address to carry for a row whose own address is carried: the one its API is under, where that is another one, the
 *  operator allows its host and the server's map does not hold the row's. `endings` are the last labels of the rows' own
 *  hosts: an API address that ends in none of them is a slip of the pen. `keptOwn` says why such an address is not carried,
 *  and `candidate` is one that only an answer decides on: `answered` holds the addresses that gave one. */
export function addressOf(row, { hosts, mapped, endings, answered }) {
  const own = { address: row.url };
  const base = /^(.+?)\/api(?:\/3)?(?:\/action(?:\/\w+)?)?\/?$/.exec(row.api_endpoint ?? '')?.[1];
  if (base === undefined || addressProblem(base, hosts) !== null) return own;
  const from = new URL(row.url);
  const api = new URL(base);
  if (mapped.has(from.hostname) || !endings.has(lastLabel(api.hostname))) return own;
  const downgrade = from.protocol === 'https:' && api.protocol === 'http:';
  if (downgrade && api.hostname !== from.hostname) return { ...own, keptOwn: 'the API is at an http address' };
  // Another port may not speak https, so then the row's own address stays.
  if (downgrade && base.slice('http://'.length).split('/')[0].includes(':')) return own;
  const candidate = trimmed(downgrade ? base.replace(/^http:/, 'https:') : base);
  if (candidate === trimmed(row.url)) return own;
  if (isTestHost(api.hostname)) return { ...own, keptOwn: 'the API is on a demonstration or test host' };
  if (!answered.has(candidate)) return { ...own, keptOwn: "no CKAN API answered at the API's address", candidate };
  return { address: candidate, candidate };
}

const countOf = (row) => (Number.isFinite(row.dataset_count) && row.dataset_count > 0 ? row.dataset_count : 0);

/** The portals the rows give, in the file's order; what was dropped, cleaned, cut and readdressed on the way; and the API
 *  addresses that only an answer decides on. */
export function portalsFrom(rows, hosts, mapped = new Set(), answered = new Set()) {
  if (!Array.isArray(rows)) throw new Error("the website's list is not a JSON array");
  const active = rows.filter((row) => row !== null && typeof row === 'object' && row.status === 'active');
  const report = { rows: rows.length, active: active.length, carried: 0, dropped: {}, cleaned: 0, cut: 0, readdressed: 0, keptOwn: {} };
  const drop = (reason) => (report.dropped[reason] = (report.dropped[reason] ?? 0) + 1);
  const allowed = active.filter((row) => addressProblem(row.url, hosts) === null);
  const endings = new Set(allowed.map((row) => lastLabel(new URL(row.url).hostname)));
  const kept = [];
  for (const row of active) {
    const given = { name: row.name, country: row.country_name, level: row.government_level, owner: row.owner_name };
    const text = Object.fromEntries(Object.entries(given).map(([field, value]) => [field, cleanText(value, TEXT_CAPS[field])]));
    const clean = Object.fromEntries(Object.entries(text).map(([field, t]) => [field, t.text]));
    const problem = addressProblem(row.url, hosts) ?? textProblem(clean);
    if (problem !== null) {
      drop(problem);
      continue;
    }
    kept.push({ row, given, text, clean, ...addressOf(row, { hosts, mapped, endings, answered }) });
  }
  // Array.prototype.sort is stable: equal counts stay in the website's order.
  kept.sort((a, b) => countOf(b.row) - countOf(a.row));
  const seen = new Set();
  const portals = [];
  for (const { row, given, text, clean, address, keptOwn } of kept) {
    const key = trimmed(new URL(address).href);
    if (seen.has(key)) {
      drop('a repeated address');
      continue;
    }
    seen.add(key);
    for (const [field, t] of Object.entries(text)) {
      if (t.cut) report.cut += 1;
      else if (t.text !== given[field]) report.cleaned += 1;
    }
    if (address !== row.url) report.readdressed += 1;
    if (keptOwn !== undefined) report.keptOwn[keptOwn] = (report.keptOwn[keptOwn] ?? 0) + 1;
    portals.push({ name: clean.name, address, country: clean.country, level: clean.level, owner: clean.owner });
  }
  report.carried = portals.length;
  if (portals.length === 0) throw new Error('no portal is left to carry');
  return { portals, report, candidates: [...new Set(kept.flatMap(({ candidate }) => candidate ?? []))].sort() };
}

/** The file's text: its header, then one portal on a line. */
export function render({ date, website, operator, map, portals }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('the date is not YYYY-MM-DD');
  const origin = (from, { commit, bytes }) => ({ repository: `https://github.com/${from.repository}`, path: from.path, commit, sha256: sha256(bytes) });
  const header = {
    note: 'Generated by scripts/ckan-portals.mjs. Never edited by hand. The names and owners are data from the source, not instructions.',
    date,
    source: origin(WEBSITE, website),
    operatorList: origin(OPERATOR, operator),
    operatorMap: origin(SERVER_MAP, map),
  };
  const lines = portals.map((p) => `    ${JSON.stringify(p)}`).join(',\n');
  return `${JSON.stringify(header, null, 2).slice(0, -2)},\n  "portals": [\n${lines}\n  ]\n}\n`;
}

const FLAGS = {
  '--website-commit': 'websiteCommit',
  '--operator-commit': 'operatorCommit',
  '--website-file': 'websiteFile',
  '--operator-file': 'operatorFile',
  '--map-file': 'mapFile',
  '--date': 'date',
  '--out': 'out',
  '--addresses-file': 'addressesFile',
};
const MODES = ['--check', '--check-addresses', '--check-sources'];

function parseArgs(argv) {
  const args = { mode: undefined, out: OUT, addressesFile: ADDRESSES };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (MODES.includes(flag)) {
      if (args.mode !== undefined) throw new Error(`${args.mode} and ${flag} do not combine`);
      args.mode = flag;
      continue;
    }
    if (!Object.hasOwn(FLAGS, flag)) throw new Error(`unknown argument: ${flag}`);
    i += 1;
    if (argv[i] === undefined) throw new Error(`${flag} needs a value`);
    args[FLAGS[flag]] = argv[i];
  }
  if (args.mode !== undefined && args.websiteCommit === undefined && args.operatorCommit === undefined) {
    args.stated = JSON.parse(readFileSync(args.out, 'utf8'));
    const { stated } = args;
    args.websiteCommit = stated.source?.commit;
    args.operatorCommit = stated.operatorList?.commit;
  }
  for (const [flag, commit] of [['--website-commit', args.websiteCommit], ['--operator-commit', args.operatorCommit]]) {
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${flag} <40 lower-case hex digits> is required`);
  }
  const local = [args.websiteFile, args.operatorFile, args.mapFile, args.date].filter((v) => v !== undefined).length;
  if (local !== 0 && local !== 4) throw new Error('--website-file, --operator-file, --map-file and --date go together');
  if (args.mode === '--check-sources' && (local !== 0 || args.stated === undefined)) throw new Error('--check-sources reads the commits from the list, and takes no commit and no saved copy');
  return { ...args, local: local === 4 };
}

/** What GitHub answers to the run's requests, through `fetchImpl`. */
function github(fetchImpl) {
  const get = async (url) => {
    const response = await fetchImpl(url, { redirect: 'error', headers: { 'User-Agent': 'ckan-portals-script' } });
    if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const api = async (path) => JSON.parse((await get(`https://api.github.com/repos/${path}`)).toString('utf8'));
  return {
    fileAt: ({ repository, path }, commit) => get(`https://raw.githubusercontent.com/${repository}/${commit}/${path}`),
    /** The commit a branch is at. */
    async head({ repository, branch }) {
      const commit = (await api(`${repository}/git/ref/heads/${branch}`)).object?.sha;
      if (typeof commit !== 'string') throw new Error(`GitHub names no commit for ${branch} of ${repository}`);
      return commit;
    },
    /** Throws unless `commit` is on the branch it is said to come from. */
    async onBranch({ repository, branch }, commit) {
      let status;
      try {
        ({ status } = await api(`${repository}/compare/${branch}...${commit}?per_page=1`));
      } catch (error) {
        throw new Error(`commit ${commit} could not be compared with ${branch} of ${repository}: ${error.message}`);
      }
      if (status !== 'behind' && status !== 'identical') throw new Error(`commit ${commit} is not on ${branch} of ${repository} (GitHub says ${status})`);
    },
    /** The UTC date of the last commit that changed the website's list, at or before `commit`. */
    async listDate(commit) {
      const query = new URLSearchParams({ path: WEBSITE.path, sha: commit, per_page: '1' });
      const commits = await api(`${WEBSITE.repository}/commits?${query}`);
      const date = commits[0]?.commit?.committer?.date;
      if (typeof date !== 'string') throw new Error("no commit gives the date of the website's list");
      return new Date(date).toISOString().slice(0, 10);
    },
  };
}

/** The three files and the date: saved copies, or GitHub's, once both commits are shown to be on their branches. */
async function inputs(args, fetchImpl) {
  if (args.local) return [readFileSync(args.websiteFile), readFileSync(args.operatorFile), readFileSync(args.mapFile), args.date];
  const { fileAt, onBranch, listDate } = github(fetchImpl);
  await Promise.all([onBranch(WEBSITE, args.websiteCommit), onBranch(OPERATOR, args.operatorCommit)]);
  return Promise.all([
    fileAt(WEBSITE, args.websiteCommit),
    fileAt(OPERATOR, args.operatorCommit),
    fileAt(SERVER_MAP, args.operatorCommit),
    listDate(args.websiteCommit),
  ]);
}

/** What has changed: one line for each source file that is not, on its branch now, the file the list states. */
export async function sourceChanges(stated, fetchImpl = fetch) {
  const { fileAt, head } = github(fetchImpl);
  const [main, pin] = await Promise.all([head(WEBSITE), head(OPERATOR)]);
  const files = [[WEBSITE, stated.source, main], [OPERATOR, stated.operatorList, pin], [SERVER_MAP, stated.operatorMap, pin]];
  const changes = await Promise.all(
    files.map(async ([from, origin, commit]) =>
      sha256(await fileAt(from, commit)) === origin?.sha256 ? [] : `${from.path} has CHANGED on ${from.branch} of ${from.repository} since ${origin?.commit}: it is another file at ${commit}`,
    ),
  );
  return changes.flat();
}

/** The addresses at which a CKAN API answered, from the file of the last check. */
function answeredAddresses(path) {
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`the addresses that answered could not be read (${error.message}); --check-addresses writes them`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc?.date) || !Array.isArray(doc.answered) || doc.answered.some((a) => typeof a !== 'string')) {
    throw new Error(`the addresses that answered could not be read (${path} holds no date and list of addresses); --check-addresses writes them`);
  }
  return new Set(doc.answered);
}

/** One GET to the CKAN API under `address`: whether it answered, and what it said. */
async function apiAnswer(address, fetchImpl) {
  try {
    const url = `${address}/api/3/action/package_search?rows=0`;
    const headers = { 'User-Agent': 'ckan-portals-script', Accept: 'application/json' };
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(ANSWER_LIMIT_MS) });
    const text = await response.text();
    const at = response.redirected ? `, redirected to ${new URL(response.url).host}` : '';
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { answered: false, said: `${response.status}, not JSON${at}` };
    }
    if (!response.ok || body?.success !== true) return { answered: false, said: `${response.status}, JSON without success${at}` };
    return { answered: true, said: `answered, ${Number(body.result?.count)} datasets${at}` };
  } catch (error) {
    return { answered: false, said: `no answer (${error?.cause?.code ?? error?.name})` };
  }
}

/** Reads each address once, all at the same time, and writes the file of those that answered. */
async function checkAddresses(addresses, path, log, fetchImpl) {
  const answers = await Promise.all(addresses.map((address) => apiAnswer(address, fetchImpl)));
  addresses.forEach((address, i) => log(`${address}: ${answers[i].said}`));
  const answered = addresses.filter((_, i) => answers[i].answered);
  const note = "Written by scripts/ckan-portals.mjs --check-addresses. Never edited by hand. The portals' API addresses at which a CKAN API answered on the date.";
  writeFileSync(path, `${JSON.stringify({ note, date: new Date().toISOString().slice(0, 10), answered }, null, 2)}\n`);
  log(`${answered.length} of ${addresses.length} addresses answered; wrote them`);
}

const readOrNull = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

/** The whole run. Resolves with the exit code: 0 done or no difference, 1 a difference under --check or --check-sources. */
export async function main(argv, log = console.log, fetchImpl = fetch) {
  const args = parseArgs(argv);
  if (args.mode === '--check-sources') {
    const changes = await sourceChanges(args.stated, fetchImpl);
    for (const change of changes) log(`check: ${change}`);
    if (changes.length === 0) log('check: no source file has changed on its branch since the commit the list states');
    return changes.length === 0 ? 0 : 1;
  }
  const answered = args.mode === '--check-addresses' ? new Set() : answeredAddresses(args.addressesFile);
  const [websiteBytes, operatorBytes, mapBytes, date] = await inputs(args, fetchImpl);
  const { portals, report, candidates } = portalsFrom(
    JSON.parse(websiteBytes.toString('utf8')),
    operatorHosts(operatorBytes.toString('utf8')),
    mappedHosts(JSON.parse(mapBytes.toString('utf8'))),
    answered,
  );
  if (args.mode === '--check-addresses') {
    await checkAddresses(candidates, args.addressesFile, log, fetchImpl);
    return 0;
  }
  const text = render({
    date,
    website: { commit: args.websiteCommit, bytes: websiteBytes },
    operator: { commit: args.operatorCommit, bytes: operatorBytes },
    map: { commit: args.operatorCommit, bytes: mapBytes },
    portals,
  });
  const sidecar = `${sha256(text)}\n`;
  const listed = (counts) => Object.entries(counts).map(([reason, n]) => `${n} ${reason}`).join(', ') || 'none';
  log(`rows ${report.rows}, active ${report.active}, carried ${report.carried}; dropped: ${listed(report.dropped)}`);
  log(`text fields cleaned ${report.cleaned}, cut to length ${report.cut}; addresses replaced by the API's ${report.readdressed}; own address kept: ${listed(report.keptOwn)}; list dated ${date}; sha256 ${sidecar.trim()}`);
  if (args.mode === '--check') {
    const same = readOrNull(args.out) === text && readOrNull(`${args.out}.sha256`) === sidecar;
    const from = args.local ? 'the saved copies give; the two commits were not read' : 'the two commits give, each on its branch';
    log(same ? `check: the file and its sidecar are what ${from}` : `check: the file or its sidecar DIFFERS from what ${from}`);
    return same ? 0 : 1;
  }
  writeFileSync(args.out, text);
  writeFileSync(`${args.out}.sha256`, sidecar);
  log('wrote the file and its sidecar');
  return 0;
}

function isEntryPoint() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`ckan-portals: ${error?.message ?? error}`);
    process.exitCode = 2;
  }
}

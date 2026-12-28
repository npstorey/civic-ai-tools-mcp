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
 * not become http on the same host.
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
 * DETERMINISTIC. The same two commits give the same bytes. `--check` makes the file again in memory and compares it and
 * the sidecar with what is on disk: it writes nothing, and exits 1 on a difference.
 *
 * Usage:
 *   node scripts/ckan-portals.mjs --website-commit <sha> --operator-commit <sha>
 *   node scripts/ckan-portals.mjs --check       (the commits the file on disk states, unless both are given)
 * Options, for a run that reads saved copies and no network, and so checks no commit (all four together):
 *   --website-file <path>  --operator-file <path>  --map-file <path>  --date <YYYY-MM-DD>
 *   --out <path>           the file to write or check (default portals/ckan-portals.json)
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

/** The address to carry for a row whose own address is carried: the one its API is under, where that is another one, the
 *  operator allows its host and the server's map does not hold the row's. `endings` are the last labels of the rows' own
 *  hosts: an API address that ends in none of them is a slip of the pen. */
export function addressOf(row, { hosts, mapped, endings }) {
  const base = /^(.+?)\/api(?:\/3)?(?:\/action(?:\/\w+)?)?\/?$/.exec(row.api_endpoint ?? '')?.[1];
  if (base === undefined || addressProblem(base, hosts) !== null) return row.url;
  const own = new URL(row.url);
  const api = new URL(base);
  if (mapped.has(own.hostname) || !endings.has(lastLabel(api.hostname))) return row.url;
  const downgrade = own.protocol === 'https:' && api.protocol === 'http:' && api.hostname === own.hostname;
  // Another port may not speak https, so then the row's own address stays.
  if (downgrade && base.slice('http://'.length).split('/')[0].includes(':')) return row.url;
  const address = downgrade ? base.replace(/^http:/, 'https:') : base;
  return trimmed(address) === trimmed(row.url) ? row.url : trimmed(address);
}

const countOf = (row) => (Number.isFinite(row.dataset_count) && row.dataset_count > 0 ? row.dataset_count : 0);

/** The portals the rows give, in the file's order, and what was dropped, cleaned, cut and readdressed on the way. */
export function portalsFrom(rows, hosts, mapped = new Set()) {
  if (!Array.isArray(rows)) throw new Error("the website's list is not a JSON array");
  const active = rows.filter((row) => row !== null && typeof row === 'object' && row.status === 'active');
  const report = { rows: rows.length, active: active.length, carried: 0, dropped: {}, cleaned: 0, cut: 0, readdressed: 0 };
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
    kept.push({ row, given, text, clean, address: addressOf(row, { hosts, mapped, endings }) });
  }
  // Array.prototype.sort is stable: equal counts stay in the website's order.
  kept.sort((a, b) => countOf(b.row) - countOf(a.row));
  const seen = new Set();
  const portals = [];
  for (const { row, given, text, clean, address } of kept) {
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
    portals.push({ name: clean.name, address, country: clean.country, level: clean.level, owner: clean.owner });
  }
  report.carried = portals.length;
  if (portals.length === 0) throw new Error('no portal is left to carry');
  return { portals, report };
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
};

function parseArgs(argv) {
  const args = { check: false, out: OUT };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--check') {
      args.check = true;
      continue;
    }
    if (!Object.hasOwn(FLAGS, flag)) throw new Error(`unknown argument: ${flag}`);
    i += 1;
    if (argv[i] === undefined) throw new Error(`${flag} needs a value`);
    args[FLAGS[flag]] = argv[i];
  }
  if (args.check && args.websiteCommit === undefined && args.operatorCommit === undefined) {
    const stated = JSON.parse(readFileSync(args.out, 'utf8'));
    args.websiteCommit = stated.source?.commit;
    args.operatorCommit = stated.operatorList?.commit;
  }
  for (const [flag, commit] of [['--website-commit', args.websiteCommit], ['--operator-commit', args.operatorCommit]]) {
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw new Error(`${flag} <40 lower-case hex digits> is required`);
  }
  const local = [args.websiteFile, args.operatorFile, args.mapFile, args.date].filter((v) => v !== undefined).length;
  if (local !== 0 && local !== 4) throw new Error('--website-file, --operator-file, --map-file and --date go together');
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

const readOrNull = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

/** The whole run. Resolves with the exit code: 0 done or no difference, 1 a difference under --check. */
export async function main(argv, log = console.log, fetchImpl = fetch) {
  const args = parseArgs(argv);
  const [websiteBytes, operatorBytes, mapBytes, date] = await inputs(args, fetchImpl);
  const { portals, report } = portalsFrom(
    JSON.parse(websiteBytes.toString('utf8')),
    operatorHosts(operatorBytes.toString('utf8')),
    mappedHosts(JSON.parse(mapBytes.toString('utf8'))),
  );
  const text = render({
    date,
    website: { commit: args.websiteCommit, bytes: websiteBytes },
    operator: { commit: args.operatorCommit, bytes: operatorBytes },
    map: { commit: args.operatorCommit, bytes: mapBytes },
    portals,
  });
  const sidecar = `${sha256(text)}\n`;
  const dropped = Object.entries(report.dropped).map(([reason, n]) => `${n} ${reason}`);
  log(`rows ${report.rows}, active ${report.active}, carried ${report.carried}; dropped: ${dropped.length === 0 ? 'none' : dropped.join(', ')}`);
  log(`text fields cleaned ${report.cleaned}, cut to length ${report.cut}; addresses replaced by the API's ${report.readdressed}; list dated ${date}; sha256 ${sidecar.trim()}`);
  if (args.check) {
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

#!/usr/bin/env node
// One live call through this package's client, for the owner to run by hand after `npm run build`:
//
//   node scripts/live-call.mjs                      the release's default Socrata server
//   node scripts/live-call.mjs --server <address>   another Socrata server (the tests use a local stub)
// It sends nothing to the CKAN server.
//
// It makes one session and at most 8 requests: the 2025-era handshake (initialize, notifications/initialized),
// tools/list, the pins check against the inventory's pins for data_cityofnewyork_us, one call of
// data_cityofnewyork_us__get_data with the portal omitted (the pack fills it) for 3 rows of dataset 43nn-pn8j,
// and the session's end (DELETE). It prints each request's method, status and time, and the total. A budget over
// 8 is refused; `--budget <n>` sets a smaller one. It reads no credential.
import { ClientError, ServerClient } from '../dist/client.js';
import { callTool, pinsRefusal } from '../dist/call.js';
import { createCatalog } from '../dist/catalog.js';
import { checkServerAddress } from '../dist/settings.js';
import { SourceState } from '../dist/state.js';

const MAX_REQUESTS = 8;
const ALIAS = 'data_cityofnewyork_us';
const NAME = 'data_cityofnewyork_us__get_data';
const ARGS = { type: 'query', dataset_id: '43nn-pn8j', select: 'camis,dba,boro,grade', limit: 3 };

function refuse(sentence) {
  process.stderr.write(`${sentence}\nUsage: node scripts/live-call.mjs [--server <address>] [--budget <at most 8 requests>]\n`);
  process.exit(2);
}

function parse(argv) {
  const out = { budget: MAX_REQUESTS };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined) refuse(`${flag} needs a value.`);
    if (flag === '--server') {
      try {
        out.server = checkServerAddress(value);
      } catch (err) {
        refuse(err instanceof Error ? err.message : 'The server address was not read.');
      }
    } else if (flag === '--budget') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > MAX_REQUESTS) refuse(`--budget takes a whole number of at most 8 requests.`);
      out.budget = n;
    } else {
      refuse(`Unknown setting: ${flag}`);
    }
    i += 1;
  }
  return out;
}

const options = parse(process.argv.slice(2));
const catalog = createCatalog(options.server === undefined ? {} : { server: options.server });
const started = performance.now();
let requests = 0;
const client = new ServerClient({
  endpoint: catalog.server,
  name: catalog.info.name,
  version: catalog.info.version,
  maxRequests: options.budget,
  onRequest: (r) => {
    requests += 1;
    process.stdout.write(`${r.method} ${r.rpc} ${r.status} ${r.ms} ms\n`);
  },
});
const state = new SourceState();
state.loaded.add(ALIAS);
// This script calls the Socrata server only: a request to the CKAN server would be an error of its own.
const none = () => Promise.reject(new Error('This script sends nothing to the CKAN server.'));
const ctx = { catalog, state, clients: { socrata: client, ckan: { firstContact: none, callTool: none } } };
const entry = catalog.byAlias.get(ALIAS);

process.stdout.write(`${catalog.provenanceLine}\n`);
let code = 0;
try {
  if (entry === undefined) throw new Error(`${ALIAS} is not in the inventory.`);
  const differs = await pinsRefusal(ctx, entry);
  if (differs !== undefined) {
    process.stdout.write(`${differs}\n`);
    code = 1;
  } else {
    process.stdout.write('pins: the server matches.\n');
    const result = await callTool(ctx, NAME, ARGS);
    const text = result.content.map((b) => (b && b.type === 'text' ? b.text : '')).join('\n');
    if (result.isError === true) {
      process.stdout.write(`${text}\n`);
      code = 1;
    } else {
      let rows;
      try {
        const parsed = JSON.parse(text);
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.data) ? parsed.data : undefined;
      } catch {
        rows = undefined;
      }
      process.stdout.write(rows === undefined ? `result (not rows): ${text.slice(0, 500)}\n` : `rows: ${rows.length}\n${JSON.stringify(rows, null, 2)}\n`);
      if (rows === undefined) code = 1;
    }
  }
} catch (err) {
  process.stdout.write(`${err instanceof ClientError ? err.sentence : err instanceof Error ? err.message : String(err)}\n`);
  code = 1;
} finally {
  await client.close();
}
process.stdout.write(`total: ${requests} requests, ${Math.round(performance.now() - started)} ms\n`);
process.exit(code);

// M1: the prototype's v2 client against the hosted Socrata server, through the prototype itself (stdio),
// with the source allowed by configuration so no form is needed. One load, one pack call. Prints raw output.
import fs from 'node:fs';
import path from 'node:path';
import { start, textOf, SPIKE } from './lib.mjs';

const t0 = Date.now();
console.log(`# M1 run at ${new Date().toISOString()} (node ${process.version})`);
const raw = path.join(SPIKE, 'raw');
fs.mkdirSync(raw, { recursive: true });
const s = await start({ args: ['--allow', 'data_cityofnewyork_us'], era: 'modern', env: { SPIKE_DUMP_UPSTREAM: path.join(raw, 'upstream') } });
const listed = await s.client.listTools();
console.log(`## prototype tools/list: ${listed.tools.map((t) => t.name).join(', ')}`);

let t = performance.now();
const load = await s.client.callTool({ name: 'load_source', arguments: { alias: 'data_cityofnewyork_us' } });
const loadMs = Math.round(performance.now() - t);
const loadText = textOf(load);
console.log(`\n## load_source data_cityofnewyork_us: ${loadMs} ms end to end, ${Buffer.byteLength(loadText)} bytes`);
const gi = loadText.indexOf('GUIDANCE');
console.log('--- load result, head (trimmed at 12 lines) ---');
console.log(loadText.split('\n').slice(0, 12).join('\n'));
console.log('--- guidance, first 15 lines (trimmed) ---');
console.log(loadText.slice(gi).split('\n').slice(0, 15).join('\n'));
const ti = loadText.indexOf('TOOLS you can now call');
console.log('--- tools section (schemas trimmed at 300 chars each) ---');
console.log(loadText.slice(ti).split('\n').map((l) => (l.length > 300 ? l.slice(0, 300) + ' …[trimmed]' : l)).join('\n'));

const args = { type: 'query', dataset_id: '43nn-pn8j', select: 'camis,dba,boro,grade', limit: 3 };
console.log(`\n## call_tool data_cityofnewyork_us__get_data, arguments as sent by the model (portal omitted): ${JSON.stringify(args)}`);
t = performance.now();
const call = await s.client.callTool({ name: 'call_tool', arguments: { name: 'data_cityofnewyork_us__get_data', arguments: args } });
const callMs = Math.round(performance.now() - t);
const callText = textOf(call);
console.log(`${callMs} ms end to end, isError=${!!call.isError}, ${Buffer.byteLength(callText)} bytes`);
console.log('--- call result (trimmed at 1500 chars) ---');
console.log(callText.length > 1500 ? callText.slice(0, 1500) + ' …[trimmed]' : callText);

const listedAfter = await s.client.listTools();
console.log(`\n## prototype tools/list after load and call identical: ${JSON.stringify(listedAfter.tools) === JSON.stringify(listed.tools)}`);
await s.close();
console.log(`\n## prototype stderr (complete)`);
console.log(s.stderr.join('\n'));
const http = s.stderr.filter((l) => l.includes('upstream-http'));
console.log(`\n## requests to the hosted server in this run: ${http.length}`);
console.log(`## wall time ${Date.now() - t0} ms`);

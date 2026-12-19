// AC1 check for the spike: exactly four tools, identical before and after a load and a call, and across connections and eras.
// Runs against the recording stub (nothing reaches the hosted server).
import { start, textOf } from './lib.mjs';
import { startStub } from './stub-socrata.mjs';

const stub = await startStub();
const s = await start({ args: ['--server', stub.url, '--allow', 'data_cityofnewyork_us'], era: 'modern' });
const before = (await s.client.listTools()).tools;
console.log(`tools: ${before.map((t) => t.name).join(', ')} (count ${before.length})`);
const load = await s.client.callTool({ name: 'load_source', arguments: { alias: 'data_cityofnewyork_us' } });
console.log(`load: ${textOf(load).split('\n')[0]}`);
const call = await s.client.callTool({ name: 'call_tool', arguments: { name: 'data_cityofnewyork_us__get_data', arguments: { type: 'catalog', query: 'x' } } });
console.log(`call: isError=${!!call.isError} ${textOf(call).slice(0, 80)}`);
const n0 = stub.requests.length;
const other1 = await s.client.callTool({ name: 'call_tool', arguments: { name: 'data_cityofnewyork_us__get_data', arguments: { type: 'catalog', query: 'x', portal: 'data.cityofchicago.org' } } });
console.log(`another portal: isError=${!!other1.isError} ${textOf(other1)}`);
const notLoaded = await s.client.callTool({ name: 'call_tool', arguments: { name: 'data_cityofchicago_org__get_data', arguments: { type: 'catalog', query: 'x' } } });
console.log(`source not loaded: isError=${!!notLoaded.isError} ${textOf(notLoaded)}`);
console.log(`stub requests during the two refused calls: ${stub.requests.length - n0}`);
const after = (await s.client.listTools()).tools;
await s.close();
const s2 = await start({ args: ['--server', stub.url], era: 'legacy' });
const other = (await s2.client.listTools()).tools;
await s2.close();
await stub.close();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
console.log(`identical after load and call: ${same(before, after)}`);
console.log(`identical on a second connection (2025-era, no --allow): ${same(before, other)}`);
console.log(`stub requests: ${stub.requests.map((r) => r.rpc).join(', ')}`);
const init = stub.requests.find((r) => r.rpc === 'initialize');
console.log(`the prototype names itself to the Socrata server: clientInfo=${JSON.stringify(init?.clientInfo)} user-agent=${init?.userAgent}`);
if (before.length !== 4 || !same(before, after) || !same(before, other)) process.exit(1);

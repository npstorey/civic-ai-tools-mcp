// M3a: what the prototype's approval does, per client kind, scripted with the v2 SDK client over real stdio.
// The Socrata side is the recording stub (scripts/stub-socrata.mjs): nothing reaches the hosted server.
import { start, textOf, sleep } from './lib.mjs';
import { startStub } from './stub-socrata.mjs';

const ALIAS = 'data_cityofnewyork_us';
const only = process.argv[2];

function summarize(wire) {
  return wire.map(({ dir, msg }) => {
    if (msg.method) {
      const p = msg.params ?? {};
      let extra = '';
      if (msg.method === 'tools/call') extra = ` name=${p.name}${p.inputResponses ? ` inputResponses=${JSON.stringify(p.inputResponses)}` : ''}${p.requestState ? ' requestState=<present>' : ''}`;
      if (msg.method === 'elicitation/create') extra = ` mode=${p.mode} message=${JSON.stringify(p.message)} schema=${JSON.stringify(p.requestedSchema)}`;
      if (msg.method === 'initialize') extra = ` protocolVersion=${p.protocolVersion} capabilities=${JSON.stringify(p.capabilities)}`;
      return `  ${dir} ${msg.id !== undefined ? `request#${msg.id}` : 'notification'} ${msg.method}${extra}`;
    }
    const r = msg.result ?? {};
    let extra = '';
    if (r.resultType) extra += ` resultType=${r.resultType}`;
    if (r.inputRequests) extra += ` inputRequests=${JSON.stringify(Object.fromEntries(Object.entries(r.inputRequests).map(([k, v]) => [k, { method: v.method, mode: v.params?.mode }])))}`;
    if (r.action) extra += ` action=${r.action} content=${JSON.stringify(r.content)}`;
    if (r.content && !r.action) extra += ` content="${textOf(r).slice(0, 70).replace(/\n/g, ' ')}…"${r.isError ? ' isError' : ''}`;
    if (r.protocolVersion) extra += ` protocolVersion=${r.protocolVersion}`;
    if (msg.error) extra += ` error=${JSON.stringify(msg.error)}`;
    return `  ${dir} response#${msg.id}${extra}`;
  }).filter((l) => !/tools\/list|notifications\/initialized/.test(l)).join('\n');
}

async function runCase(title, { era, onElicit, args = [] }, expectOutbound) {
  if (only && !title.startsWith(only)) return;
  const stub = await startStub();
  const wire = [];
  const t0 = Date.now();
  const s = await start({ args: ['--server', stub.url, ...args], era, onElicit, wire });
  const res = await s.client.callTool({ name: 'load_source', arguments: { alias: ALIAS } }, { timeout: 300_000 });
  const ms = Date.now() - t0;
  const out = textOf(res);
  await s.close();
  await stub.close();
  console.log(`\n=== ${title} ===`);
  console.log(`client era: ${era}; client declares elicitation: ${!!onElicit}; elapsed ${ms} ms`);
  console.log('wire (prototype stdio, tools/list and initialized notification omitted):');
  console.log(summarize(wire));
  console.log(`outcome text${res.isError ? ' (isError)' : ''}: ${out.split('\n')[0].slice(0, 400)}`);
  console.log(`recording transport (stub Socrata server) outbound requests: ${stub.requests.length}${stub.requests.length ? ` [${stub.requests.map((r) => r.rpc).join(', ')}]` : ''}  expected: ${expectOutbound}`);
  console.log('prototype stderr:');
  console.log(s.stderr.map((l) => '  ' + l.replace(/^\[civic-mcp-spike [^\]]+\] /, '')).join('\n'));
}

const answer = (action, decision) => async () => (action === 'accept' ? { action, content: { decision } } : { action });

console.log(`# M3a run at ${new Date().toISOString()} (node ${process.version}); approval bound 60 s`);
await runCase('Case 1: 2026-07-28 client, declares elicitation, accepts "allow this source"', { era: 'modern', onElicit: answer('accept', 'allow-source') }, '> 0 after the accept, 0 before');
await runCase('Case 2: 2025-era client, declares elicitation, accepts "allow this source"', { era: 'legacy', onElicit: answer('accept', 'allow-source') }, '> 0 after the accept, 0 before');
await runCase('Case 3: 2026-07-28 client, declares no elicitation', { era: 'modern' }, 0);
await runCase('Case 3b: 2025-era client, declares no elicitation', { era: 'legacy' }, 0);
await runCase('Case 4a: 2026-07-28 client, declines', { era: 'modern', onElicit: answer('decline') }, 0);
await runCase('Case 4a2: 2026-07-28 client, accepts with "Do not allow"', { era: 'modern', onElicit: answer('accept', 'deny') }, 0);
await runCase('Case 4b: 2026-07-28 client, cancels', { era: 'modern', onElicit: answer('cancel') }, 0);
await runCase('Case 4b2: 2025-era client, declines', { era: 'legacy', onElicit: answer('decline') }, 0);
await runCase('Case 4c: 2026-07-28 client, answers "allow" only after 61 s', { era: 'modern', onElicit: async () => { await sleep(61_000); return { action: 'accept', content: { decision: 'allow-source' } }; } }, 0);
await runCase('Case 4c2: 2025-era client, never answers (held 90 s)', { era: 'legacy', onElicit: async () => { await sleep(90_000); return { action: 'accept', content: { decision: 'allow-source' } }; } }, 0);
await runCase('Case 4c3: 2025-era client, never answers (held 90 s), prototype run with --legacy-elicit-direct (its own elicitInput, 60 s bound, in place of the shim)', { era: 'legacy', args: ['--legacy-elicit-direct'], onElicit: async () => { await sleep(90_000); return { action: 'accept', content: { decision: 'allow-source' } }; } }, 0);
await runCase('Case 5: --allow line, 2026-07-28 client with no elicitation', { era: 'modern', args: ['--allow', ALIAS] }, '> 0 (loaded by configuration)');

// Cases 6: the default form after the P0 sitting (Accept / Decline, one optional checkbox, no required field).
await runCase('Case 6a: default form, 2026-07-28, Accept with nothing ticked (empty content)', { era: 'modern', onElicit: async () => ({ action: 'accept', content: {} }) }, '> 0, this source only');
await runCase('Case 6b: default form, 2026-07-28, Accept with the checkbox ticked', { era: 'modern', onElicit: async () => ({ action: 'accept', content: { allServer: true } }) }, '> 0, whole server');
await runCase('Case 6c: default form, 2026-07-28, Decline', { era: 'modern', onElicit: async () => ({ action: 'decline' }) }, 0);
await runCase('Case 6d: default form, 2025-era, Accept with nothing ticked', { era: 'legacy', onElicit: async () => ({ action: 'accept', content: {} }) }, '> 0, this source only');

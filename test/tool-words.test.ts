// P5 C3 (AC8): the tool words as a client reads them, from tools/list and the handshake of the built server. Every
// text that names the list of sources calls it the inventory; every count it states is the one derived from the
// vendored file; find_source's text carries the sentence that the directory's servers are not reached; and the
// directory is named nowhere else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTransport, type JSONRPCMessage } from '@modelcontextprotocol/server';
import { createCatalog } from '../dist/catalog.js';
import { FIND_TOP } from '../dist/find.js';
import { createRuntime, createServer } from '../dist/server.js';
import { DIRECTORY_NOT_REACHED } from '../dist/words.js';

interface Tool {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema: { readonly properties?: Record<string, { readonly description?: string }> };
}

/** The handshake's result and the tool list, as a client reads them. */
async function read(): Promise<{ init: Record<string, unknown>; tools: Tool[] }> {
  const catalog = createCatalog({});
  const [client, server] = InMemoryTransport.createLinkedPair();
  const replies = new Map<number, (m: Record<string, unknown>) => void>();
  client.onmessage = (message: JSONRPCMessage) => {
    const m = message as unknown as Record<string, unknown>;
    if (typeof m.id === 'number') replies.get(m.id)?.(m);
  };
  await createServer(createRuntime(catalog), 1).connect(server);
  await client.start();
  const request = async (id: number, method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const reply = new Promise<Record<string, unknown>>((resolve) => replies.set(id, resolve));
    await client.send({ jsonrpc: '2.0', id, method, params });
    return (await reply).result as Record<string, unknown>;
  };
  const init = await request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } });
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const list = await request(2, 'tools/list');
  await client.close();
  return { init, tools: list.tools as Tool[] };
}

/** Every text a client reads from a tool: its title, description and each argument's description. */
const textsOf = (tool: Tool): string[] =>
  [tool.title, tool.description, ...Object.values(tool.inputSchema.properties ?? {}).map((p) => p.description)].filter(
    (t): t is string => t !== undefined,
  );

const derived = () => {
  const catalog = createCatalog({});
  return { total: catalog.loaded.manifest.length, ...catalog.counts };
};

test('P5 C3: a text that names the list of sources calls it the inventory, never a catalog or registry', async () => {
  const { init, tools } = await read();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['call_tool', 'describe_source', 'find_source', 'load_source']);
  const instructions = typeof init.instructions === 'string' ? [init.instructions] : [];
  const all = [...tools.flatMap(textsOf), ...instructions];
  assert.deepEqual(all.filter((t) => /\b(catalog(ue)?|registry|list of (civic )?(data )?sources)\b/i.test(t)), []);
  for (const name of ['find_source', 'describe_source']) {
    const tool = tools.find((t) => t.name === name);
    assert.match(tool?.description ?? '', /\bcivic-ai-tools inventory\b/, `${name} names the inventory`);
  }
});

test('P5 C3: every count the tool words state is derived from the vendored inventory', async () => {
  const { init, tools } = await read();
  const d = derived();
  const find = tools.find((t) => t.name === 'find_source')?.description ?? '';
  assert.ok(find.includes(`${d.callable} inventory entries`), find);
  assert.ok(find.includes(`${d.packs} portal packs`), find);
  assert.ok(find.includes(`other ${d.notReached} entries`), find);
  // Any number before "entries" or "packs" anywhere a client reads is one of the derived counts, in its place.
  // find_source's own limit, "up to <FIND_TOP> entries", is a number of results, not of the inventory.
  const allowed = new Set([`${d.callable} inventory entries`, `${d.packs} portal packs`, `other ${d.notReached} entries`, `up to ${FIND_TOP} entries`]);
  const instructions = typeof init.instructions === 'string' ? [init.instructions] : [];
  const stated = [...tools.flatMap(textsOf), ...instructions].flatMap((t) => [...t.matchAll(/\b(?:(?:up to|other) )?\d+ (?:[a-z-]+ )?(?:entries|packs|sources|servers)\b/gi)].map((m) => m[0]));
  assert.deepEqual(stated.filter((s) => !allowed.has(s)), []);
});

test('portal search: find_source says that it also searches the carried list of CKAN portals, and contacts no source', async () => {
  const { tools } = await read();
  const find = tools.find((t) => t.name === 'find_source')?.description ?? '';
  assert.ok(
    find.includes(
      'Returns up to 10 entries, best match first, each with its alias, name and one line. Also searches a list of CKAN portals this server carries, by name, owner and place, and returns up to 5, each with its address. Reads only the inventory file and the portal list this server carries, and contacts no source. ',
    ),
    find,
  );
  const describe = tools.find((t) => t.name === 'describe_source')?.description ?? '';
  assert.ok(describe.endsWith(' Reads only the inventory file and the portal list this server carries, and contacts no source.'), describe);
});

test('P5 C3: find_source carries the directory sentence, and no other text names the directory', async () => {
  const { init, tools } = await read();
  const find = tools.find((t) => t.name === 'find_source');
  assert.ok((find?.description ?? '').includes(DIRECTORY_NOT_REACHED), 'find_source says the directory\'s servers are not reached');
  const instructions = typeof init.instructions === 'string' ? [init.instructions] : [];
  const others = [...tools.flatMap(textsOf), ...instructions].map((t) => t.replace(DIRECTORY_NOT_REACHED, '')).filter((t) => /director(y|ies)/i.test(t));
  assert.deepEqual(others, []);
});

// An MCP session against the built server, in process, over the SDK's in-memory transport: raw JSON-RPC, so the
// test reads the bytes a client would.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { InMemoryTransport, type JSONRPCMessage } from '@modelcontextprotocol/server';
import { createCatalog, type Catalog } from '../dist/catalog.js';
import { createRuntime, createServer, type Runtime } from '../dist/server.js';
import type { Settings } from '../dist/settings.js';
import { at } from './root.js';

export interface Session {
  request(method: string, params?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

let connections = 0;

/** Opens one connection to a new server instance over `runtime` (a new one over `catalog` by default) and completes
 *  the handshake. A runtime made here holds a client that has sent nothing. */
export async function openSession(catalog: Catalog = createCatalog({}), runtime: Runtime = createRuntime(catalog)): Promise<Session> {
  const [client, server] = InMemoryTransport.createLinkedPair();
  const pending = new Map<number, (message: Record<string, unknown>) => void>();
  client.onmessage = (message: JSONRPCMessage) => {
    const m: unknown = message;
    if (isRecord(m) && typeof m.id === 'number') pending.get(m.id)?.(m);
  };
  await createServer(runtime, (connections += 1)).connect(server);
  await client.start();
  let nextId = 0;
  const request = async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
    const id = (nextId += 1);
    const reply = new Promise<Record<string, unknown>>((resolve) => pending.set(id, resolve));
    await client.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
    const message = await reply;
    assert.ok(!('error' in message), `${method}: ${JSON.stringify(message.error)}`);
    return message.result;
  };
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } });
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return { request, close: () => client.close() };
}

/** A tool call's one text block; fails on any other result shape. */
export async function callText(session: Session, name: string, args: Record<string, unknown>): Promise<string> {
  const result = await session.request('tools/call', { name, arguments: args });
  assert.ok(isRecord(result) && Array.isArray(result.content), `${name}: a result with content`);
  assert.deepEqual(Object.keys(result), ['content'], `${name}: no isError, no other field`);
  const [block, ...rest] = result.content as unknown[];
  assert.equal(rest.length, 0, `${name}: one content block`);
  assert.ok(isRecord(block) && block.type === 'text' && typeof block.text === 'string', `${name}: a text block`);
  return block.text;
}

/** Compares `actual` with `test/golden/<name>`; `UPDATE_GOLDEN=1` writes the file instead. */
export function assertGolden(name: string, actual: string): void {
  const file = at('test', 'golden', name);
  if (process.env.UPDATE_GOLDEN === '1') writeFileSync(file, actual);
  assert.equal(actual, readFileSync(file, 'utf8'), `golden ${name}`);
}

export type { Settings };

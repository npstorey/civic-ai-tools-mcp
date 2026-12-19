// P0 spike: drive the built prototype over real stdio with the v2 SDK client.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const SPIKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVER_JS = path.join(SPIKE, 'dist', 'server.js');

/**
 * Start the prototype. `era`: 'modern' (2026-07-28, pinned) or 'legacy' (2025 initialize).
 * `onElicit`: when given, the client declares form elicitation and answers with it.
 * `wire`: an array that receives every JSON-RPC message, both directions, as {dir, msg}.
 */
export async function start({ args = [], era = 'modern', onElicit, wire, env = {} } = {}) {
  const stderr = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_JS, ...args],
    stderr: 'pipe',
    env: { ...process.env, ...env },
  });
  transport.stderr?.on('data', (d) => stderr.push(...String(d).split('\n').filter(Boolean)));
  if (wire) {
    const origSend = transport.send.bind(transport);
    transport.send = async (msg, opts) => { wire.push({ dir: 'client->server', msg }); return origSend(msg, opts); };
    let hooked = false;
    const hook = () => {
      if (hooked) return; hooked = true;
      const orig = transport.onmessage;
      transport.onmessage = (msg, extra) => { wire.push({ dir: 'server->client', msg }); orig?.(msg, extra); };
    };
    const origStart = transport.start.bind(transport);
    transport.start = async () => { hook(); return origStart(); };
  }
  const capabilities = onElicit ? { elicitation: { form: {} } } : {};
  const client = new Client(
    { name: 'p0-driver', version: '0.0.0' },
    { capabilities, versionNegotiation: era === 'modern' ? { mode: { pin: '2026-07-28' } } : { mode: 'legacy' } },
  );
  if (onElicit) client.setRequestHandler('elicitation/create', async (req) => onElicit(req));
  await client.connect(transport);
  return { client, transport, stderr, close: () => client.close() };
}

export const textOf = (res) => (res?.content ?? []).map((c) => (c.type === 'text' ? c.text : JSON.stringify(c))).join('\n');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

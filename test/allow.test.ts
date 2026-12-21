// AC7: --allow, from the built bin over stdio, with a client that declares no elicitation: by source it loads that
// source; by server it loads any source on that server; with no match the result gives the exact line to add, and
// nothing is sent. An --allow value the inventory does not hold is refused at startup. The startup line names what
// is allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createCatalog } from '../dist/catalog.js';
import { LOAD, SETTINGS } from '../dist/words.js';
import { at } from './root.js';
import { startStub, type Stub } from './stub.js';

const BIN = at('dist', 'server.js');
const PACK = 'data_cityofnewyork_us';
const OTHER_PACK = 'nyc_record';
const SERVER = 'socrata';

interface Bin {
  readonly client: Client;
  readonly stderr: () => string;
  load(alias: string): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}

async function bin(stub: Stub, allow: readonly string[]): Promise<Bin> {
  const args = [BIN, '--server', stub.url, ...allow.flatMap((a) => ['--allow', a])];
  const transport = new StdioClientTransport({ command: process.execPath, args, stderr: 'pipe' });
  let stderr = '';
  (transport.stderr as PassThrough | null)?.setEncoding('utf8').on('data', (d: string) => (stderr += d));
  const client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: {} });
  await client.connect(transport);
  return {
    client,
    stderr: () => stderr,
    load: async (alias) => {
      const r = (await client.callTool({ name: 'load_source', arguments: { alias } })) as { content: Array<{ text?: string }>; isError?: boolean };
      return { text: r.content.map((b) => b.text ?? '').join('\n'), isError: r.isError === true };
    },
    close: () => client.close(),
  };
}

test('AC7: --allow <alias> loads that source over stdio with no form; another source gets the exact line', async () => {
  const stub = await startStub();
  const b = await bin(stub, [PACK]);
  try {
    const r = await b.load(PACK);
    assert.equal(r.isError, false, r.text);
    assert.ok(r.text.includes(LOAD.byAllow(`--allow ${PACK}`)), r.text.slice(0, 300));
    assert.ok(stub.count('prompts/get') === 1, 'the guidance was read after the approval');
    const sent = stub.requests.length;
    const other = await b.load(OTHER_PACK);
    const name = createCatalog({}).byAlias.get(SERVER)?.displayName ?? '';
    assert.equal(other.text, `${LOAD.needsAllow(OTHER_PACK, { alias: SERVER, name })}\n\n${createCatalog({ server: stub.url }).provenanceLine}`);
    assert.ok(other.text.includes(`--allow ${OTHER_PACK}`) && other.text.includes(`--allow server:${SERVER}`), other.text);
    assert.equal(stub.requests.length, sent, 'nothing sent for the source not allowed');
    assert.ok(b.stderr().includes(SETTINGS.allowed([PACK])), b.stderr());
  } finally {
    await b.close();
    await stub.close();
  }
});

test('AC7: --allow server:<alias> loads any source on that server over stdio', async () => {
  const stub = await startStub();
  const b = await bin(stub, [`server:${SERVER}`]);
  try {
    for (const alias of [OTHER_PACK, PACK, SERVER]) {
      const r = await b.load(alias);
      assert.equal(r.isError, false, r.text);
      assert.ok(r.text.includes(LOAD.byAllow(`--allow server:${SERVER}`)), r.text.slice(0, 300));
    }
    assert.ok(b.stderr().includes(SETTINGS.allowed([`server:${SERVER}`])), b.stderr());
  } finally {
    await b.close();
    await stub.close();
  }
});

test('AC7: with no --allow, a client with no elicitation gets the exact line, and nothing is sent', async () => {
  const stub = await startStub();
  const b = await bin(stub, []);
  try {
    const r = await b.load(PACK);
    assert.ok(r.text.includes(`--allow ${PACK}`) && r.text.includes(`--allow server:${SERVER}`), r.text);
    assert.equal(stub.requests.length, 0);
    assert.ok(b.stderr().includes(SETTINGS.allowed([])), b.stderr());
  } finally {
    await b.close();
    await stub.close();
  }
});

function exitOf(args: readonly string[]): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
    child.stdin.end();
  });
}

test('AC7: an --allow value no callable entry or server has is refused at startup, never ignored', async () => {
  for (const [value, sentence] of [
    ['not_a_source', SETTINGS.allowUnknown('not_a_source')],
    [`server:${PACK}`, SETTINGS.allowUnknownServer(`server:${PACK}`)],
    ['server:not_a_server', SETTINGS.allowUnknownServer('server:not_a_server')],
  ] as const) {
    const r = await exitOf(['--server', 'http://127.0.0.1:9/mcp', '--allow', value]);
    assert.equal(r.code, 2, r.stderr);
    assert.ok(r.stderr.includes(sentence), r.stderr);
    assert.ok(r.stderr.includes(SETTINGS.usage), r.stderr);
  }
});

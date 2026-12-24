// P5 C4 (AC11): the canary census. A distinct string is placed in a question (a find_source query), in arguments (a
// call_tool argument value and name, a describe_source and load_source alias) and in a result (a row the local stub
// returns, the stub's guidance text, and the message of a refusal the stub sends). A full session runs through the
// built bin over stdio against the stub: approved by --allow; by an accepted form in the 2025 era (the form sent within
// the call); by an accepted form in the 2026-07-28 era (the form as an input_required result, answered by the MCP SDK
// client); and with --allow where the call fails, once on HTTP status 500 and once on a JSON-RPC error whose message
// holds the canary. The string must reach where it belongs (the stub receives the argument; the results carry the row,
// the guidance and the refusal's message) and appear in no stderr line and no file written during the run: the bin runs
// with a fresh HOME, TMPDIR and working folder, every file under each is read byte by byte, and so is every file of the
// repository's tree that the run added or changed.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { PassThrough } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { clientWords } from '../dist/words.js';
import { at, ROOT } from './root.js';
import { GUIDANCE_LOCAL, rowsResult, startStub, type Stub } from './stub.js';

const CLIENT = clientWords('socrata');

const BIN = at('dist', 'server.js');
const PACK = 'data_cityofnewyork_us';

/** The canary: made at run time, so that no file holds it before the run, this test's own build included. */
const TOKEN = `cnry${randomBytes(12).toString('hex')}`;
const CANARY = {
  question: `${TOKEN}q`,
  alias: `${TOKEN}a`,
  argument: `${TOKEN}g`,
  name: `${TOKEN}n`,
  row: `${TOKEN}r`,
  guidance: `${TOKEN}u`,
  refusal: `${TOKEN}e`,
} as const;

/** The refusal the stub sends in the run where the server refuses the call. */
const REFUSAL = `the where clause names no column ${CANARY.refusal}`;

/** How a run approves the source, and how the server answers the call. */
type How = 'allow' | 'form' | 'form-2026' | 'http-500' | 'refused';

interface Reply {
  readonly result?: { content?: Array<{ type: string; text?: string }>; isError?: boolean };
  readonly error?: unknown;
}

interface Run {
  readonly stderr: string;
  readonly code: number | null;
  /** Each tool call's text, in order. */
  readonly texts: string[];
  /** The elicitation requests the server sent. */
  readonly forms: number;
  readonly dirs: readonly string[];
}

const CALLS: ReadonlyArray<{ readonly name: string; readonly arguments: Record<string, unknown> }> = [
  { name: 'find_source', arguments: { query: `nyc restaurant inspections ${CANARY.question}` } },
  { name: 'describe_source', arguments: { alias: CANARY.alias } },
  { name: 'load_source', arguments: { alias: CANARY.alias } },
  { name: 'load_source', arguments: { alias: PACK } },
  { name: 'call_tool', arguments: { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j', where: `dba = '${CANARY.argument}'` } } },
  { name: 'call_tool', arguments: { name: `${PACK}__get_data`, arguments: { type: 'query', portal: `${CANARY.argument}.example.org` } } },
  { name: 'call_tool', arguments: { name: `${CANARY.name}__get_data`, arguments: { where: CANARY.argument } } },
];

/** Runs the bin in fresh folders with `args`, as a client that answers the form with Accept when `form` is set. */
function session(args: readonly string[], form: boolean): Promise<Run> {
  const [home, tmp, work] = freshDirs();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: work,
      env: { PATH: process.env.PATH ?? '', HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let forms = 0;
    const texts: string[] = [];
    const waiting = new Map<number, (r: Reply) => void>();
    const send = (m: Record<string, unknown>): void => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    };
    const request = (id: number, method: string, params: Record<string, unknown>): Promise<Reply> =>
      new Promise((res) => {
        waiting.set(id, res);
        send({ id, method, params });
      });
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    child.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdout += d;
      let nl = stdout.indexOf('\n');
      while (nl >= 0) {
        const line = stdout.slice(0, nl);
        stdout = stdout.slice(nl + 1);
        nl = stdout.indexOf('\n');
        if (line.trim() === '') continue;
        const m = JSON.parse(line) as { id?: number | string; method?: string } & Reply;
        if (m.method !== undefined && m.id !== undefined) {
          // A request from the server: the form, answered with Accept; anything else, refused.
          if (m.method === 'elicitation/create') {
            forms += 1;
            send({ id: m.id, result: { action: 'accept', content: {} } });
          } else {
            send({ id: m.id, error: { code: -32601, message: 'not offered' } });
          }
          continue;
        }
        if (typeof m.id === 'number') {
          waiting.get(m.id)?.(m);
          waiting.delete(m.id);
        }
      }
    });
    child.on('error', reject);
    child.stdin.on('error', () => undefined);
    const killer = setTimeout(() => child.kill(), 30_000);
    child.on('close', (code) => {
      clearTimeout(killer);
      resolve({ stderr, code, texts, forms, dirs: [home, tmp, work] });
    });
    void (async () => {
      const capabilities = form ? { elicitation: { form: {} } } : {};
      await request(0, 'initialize', { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: 'census', version: '0.0.0' } });
      send({ method: 'notifications/initialized' });
      let id = 0;
      for (const call of CALLS) {
        const reply = await request((id += 1), 'tools/call', call);
        texts.push((reply.result?.content ?? []).map((b) => b.text ?? '').join('\n'));
      }
      child.stdin.end();
    })().catch(reject);
  });
}

/** Fresh HOME, TMPDIR and working folders under one base folder. */
function freshDirs(): [string, string, string] {
  const base = mkdtempSync(path.join(tmpdir(), 'civic-ai-tools-mcp-census-'));
  const dirs = ['home', 'tmp', 'work'].map((d) => path.join(base, d)) as [string, string, string];
  for (const d of dirs) mkdirSync(d);
  return dirs;
}

/** Runs the bin in fresh folders with `args`, through the MCP SDK client speaking the 2026-07-28 era, which answers
 *  the form (an input_required result) with Accept. The SDK's transport adds to the environment given only the
 *  variables it inherits by default (LOGNAME, SHELL, TERM, USER); HOME and PATH are the ones given. */
async function sessionIn2026(args: readonly string[]): Promise<Run> {
  const [home, tmp, work] = freshDirs();
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN, ...args],
    cwd: work,
    env: { PATH: process.env.PATH ?? '', HOME: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    stderr: 'pipe',
  });
  let stderr = '';
  (transport.stderr as PassThrough | null)?.setEncoding('utf8').on('data', (d: string) => (stderr += d));
  const client = new Client(
    { name: 'census', version: '0.0.0' },
    { capabilities: { elicitation: { form: {} } }, versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  let forms = 0;
  client.setRequestHandler('elicitation/create', async () => {
    forms += 1;
    return { action: 'accept', content: {} };
  });
  const texts: string[] = [];
  const closed = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
  });
  await client.connect(transport);
  try {
    for (const call of CALLS) {
      const r = (await client.callTool(call)) as { content?: Array<{ type: string; text?: string }> };
      texts.push((r.content ?? []).map((b) => b.text ?? '').join('\n'));
    }
  } finally {
    await client.close();
    await closed;
  }
  // The SDK's transport does not report the exit code.
  return { stderr, code: null, texts, forms, dirs: [home, tmp, work] };
}

/** Every file under `dir`, recursively. */
function filesUnder(dir: string, skip: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full, skip));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** The repository's tree, less node_modules and .git: each file's size and modification time. */
const TREE_SKIP = new Set(['node_modules', '.git']);
function treeListing(): Map<string, string> {
  return new Map(
    filesUnder(ROOT, TREE_SKIP).map((f) => {
      const s = statSync(f);
      return [f, `${s.size}:${s.mtimeMs}`];
    }),
  );
}

/** The files among `files` whose bytes hold the canary. */
function holding(files: readonly string[]): string[] {
  const needle = Buffer.from(TOKEN, 'utf8');
  return files.filter((f) => readFileSync(f).includes(needle));
}

async function census(t: TestContext, how: How): Promise<void> {
  const stub: Stub = await startStub({
    call: () =>
      how === 'http-500'
        ? { kind: 'status', status: 500 }
        : how === 'refused'
          ? { kind: 'error', code: -32602, message: REFUSAL }
          : { kind: 'result', result: rowsResult([{ dba: CANARY.row, grade: 'A' }]) },
    prompt: {
      description: GUIDANCE_LOCAL.description,
      messages: [{ role: 'user', content: { type: 'text', text: `${GUIDANCE_LOCAL.messages[0]?.content.text ?? ''}\n${CANARY.guidance}` } }],
    },
  });
  const before = treeListing();
  let run: Run | undefined;
  try {
    const byForm = how === 'form' || how === 'form-2026';
    const args = byForm ? ['--server', stub.url] : ['--server', stub.url, '--allow', PACK];
    run = how === 'form-2026' ? await sessionIn2026(args) : await session(args, byForm);
  } finally {
    await stub.close();
  }
  try {
    // The canary reached where it belongs: a census that cannot see it proves nothing.
    assert.equal(run.texts.length, CALLS.length, 'every call was answered');
    assert.match(run.texts[0] ?? '', /^Found /, 'the question was searched');
    assert.match(run.texts[3] ?? '', new RegExp(`^Loaded ${PACK} `), `the source loaded: ${run.texts[3] ?? ''}`);
    assert.equal(run.forms, how === 'form' || how === 'form-2026' ? 1 : 0, 'the form was shown only where no --allow line allows the source');
    assert.ok((run.texts[3] ?? '').includes(CANARY.guidance), 'the load result carries the guidance canary');
    if (how === 'http-500') assert.equal(run.texts[4], CLIENT.http(500), 'the call result is the HTTP status sentence');
    else if (how === 'refused') assert.equal(run.texts[4], CLIENT.refused(REFUSAL), 'the call result carries the refusal canary');
    else assert.ok((run.texts[4] ?? '').includes(CANARY.row), 'the call result carries the row canary');
    const sent = stub.requests.filter((r) => r.rpc === 'tools/call').map((r) => JSON.stringify(r.params));
    assert.equal(sent.length, 1, 'one call was sent, and not again on failure; the two outside the pack or unknown were not');
    assert.ok(sent[0]?.includes(CANARY.argument), 'the stub received the argument canary');
    assert.ok(stub.requests.some((r) => r.rpc === 'prompts/get'), 'the guidance was fetched');

    // No log line holds it.
    const lines = run.stderr.trim().split('\n');
    assert.ok(lines.some((l) => / upstream /.test(l)) && lines.some((l) => / tool name=call_tool /.test(l)), 'the log has request and tool lines');
    assert.deepEqual(lines.filter((l) => l.includes(TOKEN)), [], 'a log line that holds the canary');

    // No file written during the run holds it.
    const fresh = run.dirs.flatMap((d) => filesUnder(d));
    assert.deepEqual(holding(fresh), [], 'a file under HOME, TMPDIR or the working folder that holds the canary');
    const after = treeListing();
    const changed = [...after].filter(([f, sig]) => before.get(f) !== sig).map(([f]) => f);
    assert.deepEqual(holding(changed), [], 'a file of the repository added or changed during the run that holds the canary');
    const tree = holding([...after.keys()]);
    assert.deepEqual(tree, [], 'a file of the repository that holds the canary');
    t.diagnostic(
      `census (${how}): ${lines.length} stderr lines; ${fresh.length} files under the fresh HOME, TMPDIR and working folder; ` +
        `${after.size} repository files read, ${changed.length} added or changed during the run`,
    );
  } finally {
    rmSync(path.dirname(run.dirs[0] ?? ''), { recursive: true, force: true });
  }
}

test('P5 C4 (AC11): approved by --allow, the canary is in no log line and no file', async (t) => {
  await census(t, 'allow');
});

test('P5 C4 (AC11): approved by an accepted form, the canary is in no log line and no file', async (t) => {
  await census(t, 'form');
});

test('G3 D7: approved by an accepted form in the 2026-07-28 era, the canary is in no log line and no file', async (t) => {
  await census(t, 'form-2026');
});

test('G3 D7: a call that fails on HTTP status 500: the canary is in no log line and no file', async (t) => {
  await census(t, 'http-500');
});

test('G3 D7: a call the server refuses with the canary in its message: the message reaches the result, and the canary is in no log line and no file', async (t) => {
  await census(t, 'refused');
});

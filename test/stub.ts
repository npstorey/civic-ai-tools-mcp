// A recording stub of the Socrata MCP server on 127.0.0.1: 2025-era Streamable HTTP with a session id, the tool list
// captured from the server (test/fixtures/socrata-tools.json, which matches the inventory's pins), its skill-guidance
// prompt in the variant each prompts/get asks for (GUIDANCE_PROVENANCE), and a tools/call handler each test sets. It records every request and the most requests it held open at once. Tests send nothing
// to any other address.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { at } from './root.js';

export interface Recorded {
  readonly method: string;
  /** The path and query asked for. */
  readonly path: string | undefined;
  readonly rpc: string;
  readonly userAgent: string | undefined;
  readonly sessionId: string | undefined;
  readonly accept: string | undefined;
  /** The JSON-RPC params, for initialize, tools/call and prompts/get. */
  readonly params: Record<string, unknown> | undefined;
}

/** How the stub answers one tools/call. */
export type CallReply =
  | { readonly kind: 'result'; readonly result: Record<string, unknown>; readonly delayMs?: number; readonly sse?: boolean }
  | { readonly kind: 'status'; readonly status: number; readonly headers?: Record<string, string>; readonly body?: string }
  /** A JSON-RPC error answer to the call's id, on HTTP 200 unless `status` says otherwise: how a server refuses a call. */
  | { readonly kind: 'error'; readonly code: number; readonly message: string; readonly status?: number }
  | { readonly kind: 'silent' };

/** An answer as the bytes given: `body` gets the request's id. HTTP 200 and JSON by default. */
export interface RawReply {
  readonly status?: number;
  readonly contentType?: string;
  readonly body: (id: unknown) => string;
  /** Where the connection is cut: before the first byte of the answer, within its headers, or after `body`, which is then
   *  sent as the start of a longer answer. The answer is sent whole when this is absent. */
  readonly cut?: 'before' | 'headers' | 'body';
  /** Further headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Bytes written to the connection in place of an HTTP answer. The connection is then closed, or left open. */
  readonly bytes?: { readonly text: string; readonly end: boolean };
}

export interface StubOptions {
  /** The tools/list tools; the captured list by default. */
  readonly tools?: readonly unknown[];
  readonly serverInfo?: { readonly name: string; readonly version: string };
  readonly call?: (params: Record<string, unknown>) => CallReply;
  /** The prompts/get result; by default the skill guidance in the variant the request's `modality` names. */
  readonly prompt?: Record<string, unknown>;
  /** Answers given in place of the stub's own, by JSON-RPC method. */
  readonly raw?: Readonly<Record<string, RawReply>>;
}

export interface Stub {
  readonly url: string;
  readonly requests: Recorded[];
  /** The most requests open at once. */
  readonly maxOpen: () => number;
  readonly count: (rpc: string, method?: string) => number;
  close(): Promise<void>;
}

export const SESSION_ID = 'stub-session-1';

interface Fixture {
  readonly serverInfo: { readonly name: string; readonly version: string };
  readonly capabilities: Record<string, unknown>;
  readonly tools: readonly unknown[];
}

export const FIXTURE: Fixture = JSON.parse(readFileSync(at('test', 'fixtures', 'socrata-tools.json'), 'utf8')) as Fixture;

/** The CKAN server's name, version and the seven tools this package offers, from the tools/list answer of the hosted
 *  server at version 0.4.146. The stub answers with them when a test passes `CKAN_STUB`. */
export const CKAN_FIXTURE: Pick<Fixture, 'serverInfo' | 'tools'> = JSON.parse(readFileSync(at('test', 'fixtures', 'ckan-tools.json'), 'utf8')) as Pick<Fixture, 'serverInfo' | 'tools'>;
export const CKAN_STUB: StubOptions = {
  serverInfo: CKAN_FIXTURE.serverInfo,
  tools: CKAN_FIXTURE.tools,
  call: () => ({ kind: 'result', result: { content: [{ type: 'text', text: 'a CKAN answer' }] } }),
};

type PromptResult = { readonly description: string; readonly messages: ReadonlyArray<{ role: string; content: { type: string; text: string } }> };

/**
 * Where the two skill-guidance variants come from. Both are the Socrata server's `composeSkillGuidance`
 * (src/skills/compose.ts) at commit 393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6, read from that repository's sources, never
 * fetched from a server: `local` is src/skills/base.ts and src/skills/local.ts with SKILL_POSTURE unset; `web` is
 * base.ts, web.ts and web-reference-demo.ts with SKILL_POSTURE=reference-demo, and is byte-equal to the text captured
 * from the server on the spike branch. `sha256` is of each variant's message text.
 */
export const GUIDANCE_PROVENANCE = {
  commit: '393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6',
  local: { file: 'socrata-guidance-local.json', sources: ['src/skills/base.ts', 'src/skills/local.ts'], sha256: '251bf2d499439f1c0ddee36b207b456dce0204fa5a2bacc5dd10af819999ee30' },
  web: {
    file: 'socrata-guidance.json',
    sources: ['src/skills/base.ts', 'src/skills/web.ts', 'src/skills/web-reference-demo.ts'],
    sha256: 'e1d5a1d620287a2502feb2082846207a0b30e23ccca0447c04a1e8c5613b141e',
  },
} as const;

const promptFixture = (file: string): PromptResult => JSON.parse(readFileSync(at('test', 'fixtures', file), 'utf8')) as PromptResult;

/** The Socrata server's skill-guidance prompt result, web variant (what the router asks for by default). */
export const GUIDANCE: PromptResult = promptFixture(GUIDANCE_PROVENANCE.web.file);
/** The Socrata server's skill-guidance prompt result, local variant. */
export const GUIDANCE_LOCAL: PromptResult = promptFixture(GUIDANCE_PROVENANCE.local.file);

const notCalled = (): Promise<never> => Promise.reject(new Error('a client that is not to be called was called'));
/** A client that fails the test that uses it. */
export const NOT_CALLED = { firstContact: notCalled, callTool: notCalled, getPrompt: notCalled };

export const rowsResult = (rows: readonly unknown[]): Record<string, unknown> => ({
  content: [{ type: 'text', text: JSON.stringify({ data: rows, returned_rows: rows.length }) }],
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function startStub(options: StubOptions = {}): Promise<Stub> {
  const requests: Recorded[] = [];
  let open = 0;
  let maxOpen = 0;
  const tools = options.tools ?? FIXTURE.tools;
  const serverInfo = options.serverInfo ?? FIXTURE.serverInfo;
  const call = options.call ?? (() => ({ kind: 'result', result: rowsResult([{ stub: true }]) }) as CallReply);

  const server = http.createServer((req, res) => {
    open += 1;
    maxOpen = Math.max(maxOpen, open);
    res.on('close', () => {
      open -= 1;
    });
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d: string) => (body += d));
    req.on('end', () => {
      let message: unknown;
      try {
        message = body === '' ? undefined : JSON.parse(body);
      } catch {
        message = undefined;
      }
      const rpc = isRecord(message) && typeof message.method === 'string' ? message.method : message === undefined ? '-' : 'response';
      const params = isRecord(message) && isRecord(message.params) ? message.params : undefined;
      const header = (name: string): string | undefined => {
        const v = req.headers[name];
        return Array.isArray(v) ? v.join(', ') : v;
      };
      requests.push({
        method: req.method ?? '',
        path: req.url,
        rpc,
        userAgent: header('user-agent'),
        sessionId: header('mcp-session-id'),
        accept: header('accept'),
        params: rpc === 'initialize' || rpc === 'tools/call' || rpc === 'prompts/get' ? params : undefined,
      });
      if (req.method === 'DELETE') {
        res.writeHead(200).end();
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      if (!isRecord(message) || message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const id = message.id;
      const json = (result: Record<string, unknown>): void => {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': SESSION_ID });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
      };
      const raw = options.raw?.[rpc];
      if (raw !== undefined) {
        // The cut comes a moment after the last byte, so that the client reads what was sent before it.
        const cut = (): unknown => setTimeout(() => res.destroy(), 20);
        if (raw.bytes !== undefined) {
          if (raw.bytes.end) res.socket?.end(raw.bytes.text);
          else res.socket?.write(raw.bytes.text);
          return;
        }
        if (raw.cut === 'before') return void cut();
        if (raw.cut === 'headers') {
          res.socket?.write('HTTP/1.1 200 OK\r\ncontent-ty');
          return void cut();
        }
        res.writeHead(raw.status ?? 200, { 'content-type': raw.contentType ?? 'application/json', 'mcp-session-id': SESSION_ID, ...raw.headers });
        if (raw.cut === 'body') {
          res.write(raw.body(id));
          return void cut();
        }
        res.end(raw.body(id));
        return;
      }
      switch (rpc) {
        case 'initialize':
          json({
            protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
            capabilities: FIXTURE.capabilities,
            serverInfo,
          });
          return;
        case 'tools/list':
          json({ tools });
          return;
        case 'prompts/get': {
          // As the server over HTTP does: "web", or no modality, gets the web variant; any other modality the local one.
          const modality = isRecord(params?.arguments) ? params.arguments.modality : undefined;
          const web = modality === undefined || modality === '' || modality === 'web';
          json(options.prompt ?? ((web ? GUIDANCE : GUIDANCE_LOCAL) as unknown as Record<string, unknown>));
          return;
        }
        case 'tools/call': {
          const reply = call(params ?? {});
          if (reply.kind === 'silent') return;
          if (reply.kind === 'error') {
            res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', 'mcp-session-id': SESSION_ID });
            res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: reply.code, message: reply.message } }));
            return;
          }
          if (reply.kind === 'status') {
            res.writeHead(reply.status, { 'content-type': 'application/json', ...(reply.headers ?? {}) });
            res.end(reply.body ?? JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'stub status' } }));
            return;
          }
          const send = (): void => {
            if (reply.sse === true) {
              res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': SESSION_ID });
              res.write(': stream open\n\n');
              setTimeout(() => {
                res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result: reply.result })}\n\n`);
              }, reply.delayMs ?? 0);
            } else {
              json(reply.result);
            }
          };
          if (reply.sse === true || reply.delayMs === undefined) send();
          else setTimeout(send, reply.delayMs);
          return;
        }
        default:
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'stub: method not found' } }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('stub: no port');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    requests,
    maxOpen: () => maxOpen,
    count: (rpc, method = 'POST') => requests.filter((r) => r.rpc === rpc && r.method === method).length,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

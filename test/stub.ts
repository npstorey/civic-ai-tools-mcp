// A recording stub of the Socrata MCP server on 127.0.0.1: 2025-era Streamable HTTP with a session id, the tool list
// captured from the server (test/fixtures/socrata-tools.json, which matches the inventory's pins), its skill-guidance
// prompt as captured (test/fixtures/socrata-guidance.json), and a tools/call handler each test sets. It records every request and the most requests it held open at once. Tests send nothing
// to any other address.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { at } from './root.js';

export interface Recorded {
  readonly method: string;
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
  | { readonly kind: 'silent' };

export interface StubOptions {
  /** The tools/list tools; the captured list by default. */
  readonly tools?: readonly unknown[];
  readonly serverInfo?: { readonly name: string; readonly version: string };
  readonly call?: (params: Record<string, unknown>) => CallReply;
  /** The prompts/get result; the captured skill guidance by default. */
  readonly prompt?: Record<string, unknown>;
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

/** The Socrata server's skill-guidance prompt result, as captured from it. */
export const GUIDANCE: { readonly description: string; readonly messages: ReadonlyArray<{ role: string; content: { type: string; text: string } }> } =
  JSON.parse(readFileSync(at('test', 'fixtures', 'socrata-guidance.json'), 'utf8')) as typeof GUIDANCE;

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
        case 'prompts/get':
          json(options.prompt ?? (GUIDANCE as unknown as Record<string, unknown>));
          return;
        case 'tools/call': {
          const reply = call(params ?? {});
          if (reply.kind === 'silent') return;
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

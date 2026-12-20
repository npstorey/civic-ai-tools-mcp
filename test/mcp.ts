// An SDK client against the built server in process, over the SDK's in-memory transport and the server's own stdio
// entry (one instance pinned per connection), in either era: the 2026-07-28 era (pinned) or the 2025 era. A test
// sets how the client answers the approval form, and may rewrite what the client sends.
import assert from 'node:assert/strict';
import { Client, InMemoryTransport, type ElicitResult } from '@modelcontextprotocol/client';
import type { JSONRPCMessage } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer, type Runtime } from '../dist/server.js';

export type Era = 'modern' | 'legacy';
export const ERAS: readonly Era[] = ['modern', 'legacy'];

/** The form as the client received it. */
export interface FormSeen {
  readonly message: string;
  readonly requestedSchema: Record<string, unknown>;
}

export interface ConnectOptions {
  readonly era: Era;
  /** How the client answers the form; absent, the client declares no elicitation at all. */
  readonly answer?: (form: FormSeen) => ElicitResult | Promise<ElicitResult>;
  /** Rewrites each message the client sends, before the server reads it. */
  readonly rewrite?: (message: Record<string, unknown>) => Record<string, unknown>;
}

export interface Connection {
  readonly client: Client;
  /** The forms the client was shown, in order. */
  readonly forms: FormSeen[];
  /** The messages the client sent, as sent (after any rewrite). */
  readonly sent: Record<string, unknown>[];
  /** Sends a raw message on the connection and resolves with the server's reply to its id. */
  raw(message: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** One tool call's text and whether it is an error. */
  call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}

let connections = 0;

export async function connect(runtime: Runtime, options: ConnectOptions): Promise<Connection> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = serveStdio(() => createServer(runtime, (connections += 1)), { transport: serverSide });
  const forms: FormSeen[] = [];
  const sent: Record<string, unknown>[] = [];
  const rawWaiting = new Map<string | number, (m: Record<string, unknown>) => void>();

  const send = clientSide.send.bind(clientSide);
  clientSide.send = async (message: JSONRPCMessage, sendOptions?: Parameters<typeof send>[1]) => {
    const rewritten = options.rewrite === undefined ? message : (options.rewrite(structuredClone(message) as Record<string, unknown>) as JSONRPCMessage);
    sent.push(structuredClone(rewritten) as Record<string, unknown>);
    return send(rewritten, sendOptions);
  };

  const client = new Client(
    { name: 'test', version: '0.0.0' },
    {
      capabilities: options.answer === undefined ? {} : { elicitation: { form: {} } },
      versionNegotiation: options.era === 'modern' ? { mode: { pin: '2026-07-28' } } : { mode: 'legacy' },
    },
  );
  if (options.answer !== undefined) {
    const answer = options.answer;
    client.setRequestHandler('elicitation/create', async (request) => {
      const params = request.params as unknown as FormSeen;
      forms.push({ message: params.message, requestedSchema: params.requestedSchema });
      return answer(params);
    });
  }
  await client.connect(clientSide);

  // Raw replies: the client's own onmessage is wrapped so a reply to a raw id reaches the test.
  const onmessage = clientSide.onmessage;
  clientSide.onmessage = (message, extra) => {
    const m = message as unknown as Record<string, unknown>;
    const id = m.id as string | number | undefined;
    if (id !== undefined && rawWaiting.has(id) && !('method' in m)) {
      rawWaiting.get(id)?.(m);
      rawWaiting.delete(id);
      return;
    }
    onmessage?.(message, extra);
  };

  return {
    client,
    forms,
    sent,
    raw: (message) =>
      new Promise((resolve, reject) => {
        const id = message.id as string | number;
        rawWaiting.set(id, resolve);
        send(message as unknown as JSONRPCMessage).catch(reject);
      }),
    call: async (name, args) => {
      const result = (await client.callTool({ name, arguments: args })) as { content?: unknown; isError?: boolean };
      assert.ok(Array.isArray(result.content), `${name}: a result with content`);
      const texts = (result.content as Array<{ type: string; text?: string }>).filter((b) => b.type === 'text').map((b) => b.text ?? '');
      return { text: texts.join('\n'), isError: result.isError === true };
    },
    close: async () => {
      await client.close();
      await handle.close();
    },
  };
}

/** Text with Markdown emphasis, code marks and heading marks removed, and runs of space made one. */
export function plain(text: string): string {
  return text
    .replace(/[*_`]/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/[ \t]+/g, ' ');
}

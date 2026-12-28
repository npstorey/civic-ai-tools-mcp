// The client to one server: the v2 SDK's client over Streamable HTTP, speaking the 2025-era handshake. The process
// has one for each server it can reach (src/servers.ts); no client knows of another.
// The one module of this package that makes a request.
//
// What it does, as requirements:
// - It names itself: the handshake's client information and every request's User-Agent carry this package's name
//   and version.
// - One connection per client, opened at the first call that needs it, never at startup.
// - It opens only the streams it uses: each request's own response, and no standalone notification stream (the
//   SDK's GET after the handshake is answered here, locally, as a server without that stream would answer it).
// - At most `MAX_IN_FLIGHT` requests are in flight at once; more wait their turn. A request is in flight from its
//   send until its response body has been read to the end.
// - Each request has a time limit, `CALL_TIME_LIMIT_MS`, counted from its send, longer than the server's own
//   budget for a call. On expiry the request is stopped and the call fails with a sentence from words.ts.
// - No request is sent again: no retry, no stream reconnection. An HTTP 429 becomes a sentence for the model.
// - A JSON-RPC error the server answers (its refusal of a call) becomes a sentence that carries the server's message,
//   cut to `REFUSAL_MESSAGE_MAX_CHARS` with control characters removed. The message goes to the model only, never
//   to a log line.
// - An error the SDK makes on this machine (an answer that fails the tool's output schema, a schema it cannot use) has
//   the same class as the server's refusal, so the two are told apart by what arrived: a refusal is a JSON-RPC error
//   message from the server, noted on the call it answers. An error with no such message gets its own sentence.
// - "Could not be reached" is not said of a server whose answer the SDK read and could not use: a result that does not
//   match its method, a JSON body that is not a JSON-RPC message, or another content type. The sentence says that the
//   server answered. An answer whose headers are too large for `fetch` to read gets the same sentence.
// - Nor is it said of a server whose answer ended with no message for the request, or whose connection ended before the
//   answer was complete. Each has its own sentence, and the call ends when the answer does: nothing more can arrive on it,
//   and this client opens no other stream.
// - Nor is it said when something at the address answered with bytes that are not valid HTTP. The sentence says that, and
//   does not say that the server answered: another program may have.
// - A request goes only to the address given. A redirect is not followed, whatever place it names, and has its own
//   sentence. A request for any other address is refused before it is sent.
// - When the connection closes, a call that was sent and not answered says so; a call not yet sent is not sent, and says
//   that.
// - It ends its session at the server (an HTTP DELETE with the session's id) on `close()`, and when the process's
//   stdin closes or the process receives SIGINT or SIGTERM (`endSessionOnExit`).
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  Client,
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  isJsonContentType,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import type { ObservedBase } from '@typedstandards/civic-typed-router';
import { logRequestTotals, logUpstream, type HttpMethod, type RpcName } from './log.js';
import type { ServerKind } from './servers.js';
import { clientWords } from './words.js';

/** Requests in flight at once from this process, at most. */
export const MAX_IN_FLIGHT = 4;
/** A request's time limit: longer than the server's own per-call budget. */
export const CALL_TIME_LIMIT_MS = 45_000;
/** The time limit of the session's end at exit. */
export const CLOSE_TIME_LIMIT_MS = 5_000;
/** The most characters of a server's refusal message that reach the model. */
export const REFUSAL_MESSAGE_MAX_CHARS = 300;

/** One request as sent: its HTTP method, its JSON-RPC method, the status it got (0 when none), and its time to the
 *  end of its response body. */
export interface RequestRecord {
  readonly n: number;
  readonly method: HttpMethod;
  readonly rpc: RpcName;
  readonly status: number;
  readonly ms: number;
}

export interface ServerClientOptions {
  /** Which server this is, for its sentences and log lines; the Socrata server by default. */
  readonly kind?: ServerKind;
  /** The server's full address (`Catalog.server`, `Catalog.ckanServer`). */
  readonly endpoint: URL;
  /** This package's name and version (`Catalog.info`). */
  readonly name: string;
  readonly version: string;
  readonly maxInFlight?: number;
  readonly timeLimitMs?: number;
  readonly closeTimeLimitMs?: number;
  /** The most requests this client sends in its life; past it, a request is refused unsent. Unbounded by default. */
  readonly maxRequests?: number;
  /** Called once per request sent, when it ends. */
  readonly onRequest?: (record: RequestRecord) => void;
}

/** Why a call has no result. */
export type ClientFailure = 'time-limit' | 'busy' | 'budget' | 'closed' | 'closed-in-flight' | 'http' | 'refused' | 'local' | 'empty' | 'cut' | 'not-http' | 'redirect' | 'unreachable';

/** A call that has no result: its kind and the sentence for the model. */
export class ClientError extends Error {
  override readonly name = 'ClientError';
  constructor(
    readonly failure: ClientFailure,
    readonly sentence: string,
  ) {
    super(sentence);
  }
}

/** A tool call's result as the server sent it. */
export interface ToolResult {
  readonly content: readonly unknown[];
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}

/** What the server reported at first contact. */
export interface FirstContact {
  readonly observed: ObservedBase;
  readonly protocolVersion: string | undefined;
}

/** The call a request belongs to. */
interface CallScope {
  /** Its abort controller, which a request's time limit or 429 ends. */
  readonly controller: AbortController;
  /** Set when a request of the call is sent. */
  sent: boolean;
  /** Set when the server answers the call with a JSON-RPC error. */
  refused: boolean;
}

/** One JSON-RPC request's exchange over HTTP, from its send to the end of its answer. */
interface Exchange {
  readonly id: string | number;
  /** Set when a message that answers the request arrives. */
  answered: boolean;
  /** Set when the answer is of a kind the SDK reads whole before its send returns: HTTP 202 or a JSON body. */
  readWhole: boolean;
  /** Why the answer's body could not be read to its end, if it could not. */
  broken: Error | undefined;
}

const newCall = (controller = new AbortController()): CallScope => ({ controller, sent: false, refused: false });

/** A request's own end: the reason it was stopped. */
class TimeLimitReached extends Error {
  override readonly name = 'TimeLimitReached';
}
class ServerBusy extends Error {
  override readonly name = 'ServerBusy';
  constructor(readonly retryAfterSeconds: number | undefined) {
    super('HTTP 429');
  }
}
class BudgetReached extends Error {
  override readonly name = 'BudgetReached';
}
class Closing extends Error {
  override readonly name = 'Closing';
}
/** A protocol error the SDK made on this machine: the server sent none. */
class MadeLocally extends Error {
  override readonly name = 'MadeLocally';
}

/** The server answered, and the SDK could not use the answer, or `fetch` could not read its headers. */
class AnswerUnusable extends Error {
  override readonly name = 'AnswerUnusable';
}

/** The server's answer ended, and held no message for the request. */
class AnswerEmpty extends Error {
  override readonly name = 'AnswerEmpty';
}

/** The connection to the server ended before its answer was complete. */
class AnswerCut extends Error {
  override readonly name = 'AnswerCut';
}

/** The answer was a redirect, which is not followed. */
class AnswerRedirect extends Error {
  override readonly name = 'AnswerRedirect';
}

/** What answered at the server's address did not answer with valid HTTP. */
class AnswerNotHttp extends Error {
  override readonly name = 'AnswerNotHttp';
}

/** A first-come queue of `size` slots. A waiter whose signal aborts leaves the queue. */
class Slots {
  private free: number;
  private readonly waiting: Array<() => void> = [];
  constructor(size: number) {
    this.free = size;
  }
  async acquire(signal: AbortSignal | undefined): Promise<() => void> {
    if (signal?.aborted === true) throw signal.reason;
    if (this.free > 0) {
      this.free -= 1;
    } else {
      await new Promise<void>((resolve, reject) => {
        const turn = (): void => {
          signal?.removeEventListener('abort', leave);
          resolve();
        };
        const leave = (): void => {
          const i = this.waiting.indexOf(turn);
          if (i >= 0) this.waiting.splice(i, 1);
          reject(signal?.reason);
        };
        this.waiting.push(turn);
        signal?.addEventListener('abort', leave, { once: true });
      });
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiting.shift();
      if (next === undefined) this.free += 1;
      else next();
    };
  }
}

const RPC_NAMES: ReadonlySet<string> = new Set<RpcName>([
  'initialize',
  'notifications/initialized',
  'notifications/cancelled',
  'tools/list',
  'tools/call',
  'prompts/get',
  'ping',
]);

/** The JSON-RPC method of a request body this client wrote; `other` for anything else, `none` for no body. */
function rpcOf(body: unknown): RpcName {
  if (typeof body !== 'string') return 'none';
  try {
    const message: unknown = JSON.parse(body);
    const method = typeof message === 'object' && message !== null && 'method' in message ? message.method : undefined;
    if (typeof method === 'string' && RPC_NAMES.has(method)) return method as RpcName;
    return method === undefined ? 'response' : 'other';
  } catch {
    return 'other';
  }
}

const httpMethodOf = (method: string | undefined): HttpMethod => {
  const m = (method ?? 'GET').toUpperCase();
  return m === 'POST' || m === 'DELETE' || m === 'GET' ? m : 'OTHER';
};

/** `Retry-After` as seconds from now: a number of seconds, or an HTTP date. Undefined when absent or unreadable. */
export function retryAfterSeconds(value: string | null, now: number = Date.now()): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text);
  const at = Date.parse(text);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

/** Statuses whose response has no body. */
const NULL_BODY = new Set([101, 204, 205, 304]);
/** Statuses that, with a `Location`, ask for the request to be sent to another place. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

interface Connection {
  readonly client: Client;
  readonly transport: StreamableHTTPClientTransport;
  readonly contact: FirstContact;
}

export class ServerClient {
  readonly endpoint: URL;
  readonly kind: ServerKind;
  private readonly words: ReturnType<typeof clientWords>;
  private readonly userAgent: string;
  private readonly info: { readonly name: string; readonly version: string };
  private readonly slots: Slots;
  private readonly timeLimitMs: number;
  private readonly closeTimeLimitMs: number;
  private readonly maxRequests: number;
  private readonly onRequest: ((record: RequestRecord) => void) | undefined;
  private readonly scope = new AsyncLocalStorage<CallScope>();
  private readonly exchange = new AsyncLocalStorage<Exchange>();
  private readonly active = new Set<AbortController>();
  private connecting: Promise<Connection> | undefined;
  private closing: Promise<void> | undefined;
  private sent = 0;

  constructor(options: ServerClientOptions) {
    this.endpoint = new URL(options.endpoint.href);
    this.kind = options.kind ?? 'socrata';
    this.words = clientWords(this.kind);
    this.info = { name: options.name, version: options.version };
    this.userAgent = `${options.name}/${options.version}`;
    this.slots = new Slots(options.maxInFlight ?? MAX_IN_FLIGHT);
    this.timeLimitMs = options.timeLimitMs ?? CALL_TIME_LIMIT_MS;
    this.closeTimeLimitMs = options.closeTimeLimitMs ?? CLOSE_TIME_LIMIT_MS;
    this.maxRequests = options.maxRequests ?? Number.POSITIVE_INFINITY;
    this.onRequest = options.onRequest;
  }

  /** Requests sent so far. */
  get requestCount(): number {
    return this.sent;
  }

  /** The fetch the SDK's transport uses: every request this process sends passes here. */
  private readonly send = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const method = httpMethodOf(init?.method);
    // The standalone notification stream is not opened: answered here as a server without it answers.
    if (method === 'GET') return new Response(null, { status: 405, statusText: 'Method Not Allowed' });
    if (new URL(input).href !== this.endpoint.href) throw new MadeLocally();
    const call = this.scope.getStore();
    const exchange = this.exchange.getStore();
    const signals = [call?.controller.signal, init?.signal ?? undefined].filter((s): s is AbortSignal => s !== undefined);
    // A request of a call that has ended is not sent (such as the SDK's notice that the call was cancelled).
    for (const s of signals) if (s.aborted) throw s.reason;
    const release = await this.slots.acquire(signals.length === 0 ? undefined : AbortSignal.any(signals));
    if (this.sent >= this.maxRequests) {
      release();
      throw new BudgetReached();
    }
    this.sent += 1;
    if (call !== undefined) call.sent = true;
    const n = this.sent;
    const rpc = rpcOf(init?.body);
    const started = performance.now();
    const own = new AbortController();
    const timer = setTimeout(() => {
      const reason = new TimeLimitReached();
      call?.controller.abort(reason);
      own.abort(reason);
    }, this.timeLimitMs);
    let status = 0;
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      release();
      const record: RequestRecord = { n, method, rpc, status, ms: Math.round(performance.now() - started) };
      logUpstream(this.kind, record.method, record.rpc, { n: record.n, status: record.status, ms: record.ms });
      this.onRequest?.(record);
    };
    let response: Response;
    try {
      response = await fetch(this.endpoint, { ...init, redirect: 'manual', signal: AbortSignal.any([own.signal, ...signals]) });
    } catch (err) {
      end();
      if (own.signal.aborted) throw own.signal.reason;
      if (notHttp(err)) throw new AnswerNotHttp();
      if (headersTooLarge(err)) throw new AnswerUnusable();
      throw endedBeforeAnswer(err) ? new AnswerCut() : err;
    }
    status = response.status;
    if (exchange !== undefined) exchange.readWhole = status === 202 || isJsonContentType(response.headers.get('content-type'));
    if (status === 429) {
      const busy = new ServerBusy(retryAfterSeconds(response.headers.get('retry-after')));
      await response.body?.cancel().catch(() => undefined);
      end();
      call?.controller.abort(busy);
      throw busy;
    }
    if (REDIRECTS.has(status) && response.headers.has('location')) {
      await response.body?.cancel().catch(() => undefined);
      end();
      throw new AnswerRedirect();
    }
    if (response.body === null || NULL_BODY.has(status)) {
      end();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            end();
            controller.close();
          } else {
            controller.enqueue(chunk.value);
          }
        } catch (err) {
          end();
          // The server answered: what failed is the reading of its answer.
          let why: unknown = own.signal.aborted ? own.signal.reason : err;
          if (!own.signal.aborted && !signals.some((s) => s.aborted)) {
            why = endedInAnswer(err) ? new AnswerCut() : new AnswerUnusable();
            if (exchange !== undefined) exchange.broken = why as Error;
          }
          controller.error(why);
        }
      },
      cancel(reason) {
        end();
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status, statusText: response.statusText, headers: response.headers });
  };

  /** Runs `fn` as `call`: its requests carry the call's controller, which their time limit or a 429 ends. A protocol
   *  error the server did not send leaves as `MadeLocally`, and an answer the SDK could not use as `AnswerUnusable`. */
  private async within<T>(call: CallScope, fn: () => Promise<T>): Promise<T> {
    // Closing may have begun while the call waited for its connection.
    if (this.closing !== undefined) throw new Closing();
    this.active.add(call.controller);
    try {
      return await this.scope.run(call, fn);
    } catch (err) {
      if (isUnusableAnswer(err)) throw new AnswerUnusable();
      throw err instanceof ProtocolError && !call.refused ? new MadeLocally() : err;
    } finally {
      this.active.delete(call.controller);
    }
  }

  /** Makes the transport's send of a request last until its answer has ended, and fail when the answer held no message for
   *  the request. The SDK fails a request whose send fails; without this it waits for its own timeout. */
  private endWithAnswer(transport: StreamableHTTPClientTransport): void {
    const send = transport.send.bind(transport);
    transport.send = async (message, options) => {
      // A notification, or this client's reply to a request of the server's, is no part of the exchange it is sent during.
      if (Array.isArray(message) || !isJSONRPCRequest(message)) return this.exchange.exit(() => send(message, options));
      const exchange: Exchange = { id: message.id, answered: false, readWhole: false, broken: undefined };
      await new Promise<void>((resolve, reject) => {
        // The SDK reads an event stream after its send returns, and says when the stream has ended.
        const onRequestStreamEnd = (): void => {
          options?.onRequestStreamEnd?.();
          resolve();
        };
        this.exchange
          .run(exchange, () => send(message, { ...options, onRequestStreamEnd }))
          .then(() => {
            if (exchange.readWhole) resolve();
          }, reject);
      });
      if (!exchange.answered) throw exchange.broken ?? new AnswerEmpty();
    };
  }

  /** The SDK's own timeout, a backstop behind each request's limit. */
  private get backstop(): number {
    return this.timeLimitMs * 2;
  }

  private async open(): Promise<Connection> {
    const client = new Client(this.info, { capabilities: {}, versionNegotiation: { mode: 'legacy' }, logger: {} });
    client.onerror = () => undefined;
    const transport = new StreamableHTTPClientTransport(this.endpoint, {
      fetch: this.send,
      requestInit: { headers: { 'User-Agent': this.userAgent } },
      reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 0, maxReconnectionDelay: 0, reconnectionDelayGrowFactor: 1 },
    });
    // Each message arrives in the scope of the call whose request it answers. The SDK keeps this callback beside its own.
    transport.onmessage = (message) => {
      const call = this.scope.getStore();
      if (call !== undefined && isJSONRPCErrorResponse(message)) call.refused = true;
      const exchange = this.exchange.getStore();
      // Ids are compared as the SDK compares them, as numbers.
      if (exchange !== undefined && (isJSONRPCErrorResponse(message) || isJSONRPCResultResponse(message))) {
        if (Number(message.id) === Number(exchange.id)) exchange.answered = true;
      }
    };
    this.endWithAnswer(transport);
    // The handshake's requests carry this controller: their time limit or a 429 ends it, with the reason.
    const controller = new AbortController();
    try {
      await this.within(newCall(controller), () => client.connect(transport, { signal: controller.signal, timeout: this.backstop }));
      const tools: unknown[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.within(newCall(controller), () =>
          client.listTools(cursor === undefined ? undefined : { cursor }, { signal: controller.signal, timeout: this.backstop }),
        );
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor !== undefined);
      const server = client.getServerVersion();
      const observed: ObservedBase = {
        ...(server?.name === undefined ? {} : { serverName: server.name }),
        ...(server?.version === undefined ? {} : { serverVersion: server.version }),
        tools: tools as ObservedBase['tools'],
      };
      return { client, transport, contact: { observed, protocolVersion: client.getNegotiatedProtocolVersion() } };
    } catch (err) {
      await this.end(client, transport);
      throw controller.signal.aborted ? controller.signal.reason : err;
    }
  }

  private connection(): Promise<Connection> {
    if (this.closing !== undefined) return Promise.reject(new ClientError('closed', this.words.closed));
    if (this.connecting === undefined) {
      const opening = this.scope.exit(() => this.open());
      this.connecting = opening;
      opening.catch(() => {
        if (this.connecting === opening) this.connecting = undefined;
      });
    }
    return this.connecting;
  }

  /** The failure a call's error stands for, as a sentence. A failure to connect leaves `call` unsent. */
  private failure(err: unknown, call: CallScope): ClientError {
    const { controller } = call;
    const reason: unknown = controller.signal.aborted ? controller.signal.reason : err;
    for (const r of [reason, err]) {
      if (r instanceof ClientError) return r;
      if (r instanceof TimeLimitReached) return new ClientError('time-limit', this.words.timeLimit(Math.ceil(this.timeLimitMs / 1000)));
      if (r instanceof ServerBusy) return new ClientError('busy', this.words.busy(r.retryAfterSeconds));
      if (r instanceof BudgetReached) return new ClientError('budget', this.words.budget(this.maxRequests));
      if (r instanceof Closing) {
        return call.sent ? new ClientError('closed-in-flight', this.words.closedInFlight) : new ClientError('closed', this.words.closed);
      }
      if (r instanceof MadeLocally) return new ClientError('local', call.sent ? this.words.answerRejected : this.words.stoppedUnsent);
      if (r instanceof AnswerUnusable) return new ClientError('local', call.sent ? this.words.answerRejected : this.words.contactRejected);
      if (r instanceof AnswerEmpty) return new ClientError('empty', call.sent ? this.words.answerEmpty : this.words.contactEmpty);
      if (r instanceof AnswerCut) return new ClientError('cut', call.sent ? this.words.answerCut : this.words.contactCut);
      if (r instanceof AnswerRedirect) return new ClientError('redirect', call.sent ? this.words.answerRedirect : this.words.contactRedirect);
      if (r instanceof AnswerNotHttp) return new ClientError('not-http', call.sent ? this.words.answerNotHttp : this.words.contactNotHttp);
    }
    const status = httpStatusOf(err);
    if (status !== undefined) return new ClientError('http', this.words.http(status));
    if (err instanceof ProtocolError) return new ClientError('refused', this.words.refused(refusalMessage(err.message)));
    return new ClientError('unreachable', this.words.unreachable);
  }

  /** First contact: the handshake and the server's tool list, once per process. Opens the connection. */
  async firstContact(): Promise<FirstContact> {
    const call = newCall();
    try {
      return (await this.connection()).contact;
    } catch (err) {
      throw this.failure(err, call);
    }
  }

  /** One `tools/call`. Throws `ClientError` when the call has no result. */
  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const call = newCall();
    try {
      const { client } = await this.connection();
      const result = await this.within(call, () =>
        client.callTool({ name, arguments: args }, { signal: call.controller.signal, timeout: this.backstop }),
      );
      return result as ToolResult;
    } catch (err) {
      throw this.failure(err, call);
    }
  }

  /** One `prompts/get`: the prompt's text messages, joined by newlines. Throws `ClientError` when it has no result. */
  async getPrompt(name: string, args: Record<string, string>): Promise<string> {
    const call = newCall();
    try {
      const { client } = await this.connection();
      const result = await this.within(call, () =>
        client.getPrompt({ name, arguments: args }, { signal: call.controller.signal, timeout: this.backstop }),
      );
      return result.messages
        .map((m) => (m.content.type === 'text' ? m.content.text : ''))
        .filter((t) => t !== '')
        .join('\n');
    } catch (err) {
      throw this.failure(err, call);
    }
  }

  /** Ends the session at the server, then the local connection. Calls in flight are stopped first. Idempotent. */
  close(): Promise<void> {
    if (this.closing === undefined) {
      for (const controller of this.active) controller.abort(new Closing());
      const connecting = this.connecting;
      this.closing = (async () => {
        if (connecting === undefined) return;
        const connection = await connecting.catch(() => undefined);
        if (connection !== undefined) await this.end(connection.client, connection.transport);
      })();
    }
    return this.closing;
  }

  private async end(client: Client, transport: StreamableHTTPClientTransport): Promise<void> {
    if (transport.sessionId !== undefined) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new TimeLimitReached()), this.closeTimeLimitMs);
      try {
        await this.scope.run(newCall(controller), () => transport.terminateSession());
      } catch {
        // The session's end is sent once; a failure to end it is not sent again.
      } finally {
        clearTimeout(timer);
      }
    }
    await client.close().catch(() => undefined);
  }
}

/** A server's refusal message as the model reads it: control characters replaced by a space, runs of space made
 *  one, and cut to `REFUSAL_MESSAGE_MAX_CHARS`. */
export function refusalMessage(message: string): string {
  const clean = message.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return clean.length <= REFUSAL_MESSAGE_MAX_CHARS ? clean : `${clean.slice(0, REFUSAL_MESSAGE_MAX_CHARS).trimEnd()}…`;
}

/** Whether the SDK raised `err` from an answer it had: a result that does not match its method or a content type it does
 *  not read (its own two codes), or a body that is not JSON (`SyntaxError`) or not a JSON-RPC message (zod's error, known
 *  by its name: this package does not depend on zod). */
function isUnusableAnswer(err: unknown): boolean {
  if (err instanceof SdkError) return err.code === SdkErrorCode.InvalidResult || err.code === SdkErrorCode.ClientHttpUnexpectedContent;
  return err instanceof SyntaxError || (err instanceof Error && err.name === 'ZodError');
}

/** What `fetch` gives as the cause of its error: a name, a code, and the system call that failed. */
function causeOf(err: unknown): { readonly name?: unknown; readonly code?: unknown; readonly syscall?: unknown } {
  const cause = err instanceof Error ? err.cause : undefined;
  return typeof cause === 'object' && cause !== null ? cause : {};
}

/** Whether a request that got no response headers had its connection open: the other side closed it after that. A
 *  connection that was reset is not counted, since a reset in the TLS handshake raises the same error. */
function endedBeforeAnswer(err: unknown): boolean {
  return causeOf(err).code === 'UND_ERR_SOCKET';
}

/** Whether a request got bytes that are not valid HTTP in place of an answer. `fetch` marks this by the name of the cause
 *  alone: it carries no code. */
function notHttp(err: unknown): boolean {
  return causeOf(err).name === 'HTTPParserError';
}

/** Whether the server's answer had headers larger than `fetch` reads. */
function headersTooLarge(err: unknown): boolean {
  return causeOf(err).code === 'UND_ERR_HEADERS_OVERFLOW';
}

/** Whether a body stopped because its connection ended, closed or reset, and not because its bytes could not be decoded. */
function endedInAnswer(err: unknown): boolean {
  const { code, syscall } = causeOf(err);
  return code === 'UND_ERR_SOCKET' || syscall === 'read';
}

/** The HTTP status an SDK error carries, if any. */
function httpStatusOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const data = 'data' in err ? err.data : undefined;
  if (typeof data === 'object' && data !== null && 'status' in data && typeof data.status === 'number') return data.status;
  return undefined;
}

/**
 * Ends the clients' sessions when the process ends: when stdin closes (the host closed the connection), and on
 * SIGINT or SIGTERM. Once each session's end is done, the run's request count is logged (`logRequestTotals`). After
 * that, a signal is raised again with its default action, so the process exits as the signal asks.
 */
export function endSessionOnExit(clients: ReadonlyArray<Pick<ServerClient, 'close'>>, stdin: NodeJS.ReadableStream = process.stdin): void {
  let ending = false;
  const end = (then: () => void): void => {
    if (ending) return;
    ending = true;
    void Promise.allSettled(clients.map((client) => client.close())).then(() => {
      logRequestTotals();
      then();
    });
  };
  stdin.once('end', () => end(() => undefined));
  stdin.once('close', () => end(() => undefined));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const onSignal = (): void => {
      end(() => {
        process.removeListener(signal, onSignal);
        process.kill(process.pid, signal);
      });
    };
    process.once(signal, onSignal);
  }
}

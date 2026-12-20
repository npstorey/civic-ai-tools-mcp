// The client to the Socrata server (P3). A skeleton: the exports the tests read, with no behaviour yet.
import type { Client } from '@modelcontextprotocol/client';
import type { ObservedBase } from '@typedstandards/civic-typed-router';
import type { HttpMethod, RpcName } from './log.js';

export const MAX_IN_FLIGHT = 0;
export const CALL_TIME_LIMIT_MS = 0;
export const CLOSE_TIME_LIMIT_MS = 0;

export interface RequestRecord {
  readonly n: number;
  readonly method: HttpMethod;
  readonly rpc: RpcName;
  readonly status: number;
  readonly ms: number;
}

export interface SocrataClientOptions {
  readonly endpoint: URL;
  readonly name: string;
  readonly version: string;
  readonly maxInFlight?: number;
  readonly timeLimitMs?: number;
  readonly closeTimeLimitMs?: number;
  readonly maxRequests?: number;
  readonly onRequest?: (record: RequestRecord) => void;
}

export type ClientFailure = 'time-limit' | 'busy' | 'budget' | 'closed' | 'http' | 'unreachable';

export class ClientError extends Error {
  override readonly name = 'ClientError';
  constructor(
    readonly failure: ClientFailure,
    readonly sentence: string,
  ) {
    super(sentence);
  }
}

export interface ToolResult {
  readonly content: readonly unknown[];
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}

export interface FirstContact {
  readonly observed: ObservedBase;
  readonly protocolVersion: string | undefined;
}

export function retryAfterSeconds(_value: string | null, _now: number = Date.now()): number | undefined {
  return undefined;
}

export class SocrataClient {
  readonly endpoint: URL;
  private readonly client: Client | undefined = undefined;
  constructor(options: SocrataClientOptions) {
    this.endpoint = options.endpoint;
  }
  get requestCount(): number {
    return this.client === undefined ? 0 : 0;
  }
  firstContact(): Promise<FirstContact> {
    return Promise.reject(new ClientError('unreachable', 'not built'));
  }
  callTool(_name: string, _args: Record<string, unknown>): Promise<ToolResult> {
    return Promise.reject(new ClientError('unreachable', 'not built'));
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export function endSessionOnExit(_client: Pick<SocrataClient, 'close'>, _stdin: NodeJS.ReadableStream = process.stdin): void {}

// P0 spike. The v2 SDK client to the Socrata server: handshake, pins check, guidance, call. Counts and times each HTTP request.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { checkBasePins } from './catalog.js';
import { log } from './log.js';

const require = createRequire(import.meta.url);
const PKG = require('../package.json');
export const CLIENT_INFO = { name: 'civic-ai-tools-mcp-spike', version: PKG.version as string };
export const USER_AGENT = `${CLIENT_INFO.name}/${CLIENT_INFO.version}`;

export const DEFAULT_SERVER = 'https://socrata-mcp.civicaitools.org';

export function endpointOf(server: string): URL {
  const url = new URL(server);
  if (!url.pathname.replace(/\/+$/, '').endsWith('/mcp')) url.pathname = url.pathname.replace(/\/+$/, '') + '/mcp';
  return url;
}

export interface HttpRecord { n: number; method: string; rpc: string; status: number; ms: number; }

export class SocrataConnection {
  readonly endpoint: URL;
  readonly http: HttpRecord[] = [];
  client?: Client;
  tools?: any[];
  pinCheck?: any;
  guidance?: string;
  timings: Record<string, number> = {};
  private connecting?: Promise<void>;

  constructor(server: string) {
    this.endpoint = endpointOf(server);
  }

  private countingFetch = async (input: any, init?: any) => {
    const t0 = performance.now();
    let rpc = '-';
    try {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      rpc = Array.isArray(body) ? body.map((m: any) => m.method ?? 'response').join('+') : (body?.method ?? (body ? 'response' : '-'));
    } catch { /* not JSON */ }
    const method = init?.method ?? 'GET';
    const res = await fetch(input, init);
    const rec = { n: this.http.length + 1, method, rpc, status: res.status, ms: Math.round(performance.now() - t0) };
    this.http.push(rec);
    log('upstream-http', { n: rec.n, at: new Date().toISOString(), method, rpc, status: res.status, ms: rec.ms });
    return res;
  };

  /** Handshake, tools/list, pins check. Run once per process; later loads reuse it. */
  async connect(pins: any[]): Promise<void> {
    if (!this.connecting) this.connecting = this.doConnect(pins);
    return this.connecting;
  }

  private async doConnect(pins: any[]): Promise<void> {
    const client = new Client(CLIENT_INFO, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(this.endpoint, {
      fetch: this.countingFetch as any,
      requestInit: { headers: { 'User-Agent': USER_AGENT } },
    });
    let t = performance.now();
    await client.connect(transport);
    this.timings.handshakeMs = Math.round(performance.now() - t);
    this.client = client;
    t = performance.now();
    const listed = await client.listTools();
    this.timings.toolsListMs = Math.round(performance.now() - t);
    this.tools = listed.tools;
    const sv = client.getServerVersion();
    this.pinCheck = checkBasePins(pins, { serverName: sv?.name, serverVersion: sv?.version, tools: this.tools as any });
    log('upstream-connected', { protocol: client.getNegotiatedProtocolVersion(), serverInfo: sv, capabilities: Object.keys(client.getServerCapabilities() ?? {}), tools: this.tools.map((t: any) => t.name), pinCheck: this.pinCheck, handshakeMs: this.timings.handshakeMs, toolsListMs: this.timings.toolsListMs });
    if (process.env.SPIKE_DUMP_UPSTREAM) fs.writeFileSync(`${process.env.SPIKE_DUMP_UPSTREAM}-tools.json`, JSON.stringify({ serverInfo: sv, capabilities: client.getServerCapabilities(), protocolVersion: client.getNegotiatedProtocolVersion(), tools: this.tools }, null, 1));
    if (!this.pinCheck.ok) {
      this.connecting = undefined;
      throw new Error(`The server at ${this.endpoint.host} differs from the pinned base: ${JSON.stringify(this.pinCheck.differences)}`);
    }
  }

  async fetchGuidance(): Promise<string> {
    if (this.guidance !== undefined) return this.guidance;
    const t = performance.now();
    const res: any = await this.client!.getPrompt({ name: 'skill-guidance' });
    this.timings.guidanceMs = Math.round(performance.now() - t);
    this.guidance = (res.messages ?? []).map((m: any) => (m.content?.type === 'text' ? m.content.text : '')).join('\n');
    log('upstream-guidance', { prompt: 'skill-guidance', messages: (res.messages ?? []).length, bytes: Buffer.byteLength(this.guidance), guidanceMs: this.timings.guidanceMs });
    if (process.env.SPIKE_DUMP_UPSTREAM) fs.writeFileSync(`${process.env.SPIKE_DUMP_UPSTREAM}-guidance.json`, JSON.stringify(res, null, 1));
    return this.guidance;
  }

  async call(name: string, args: Record<string, unknown>): Promise<any> {
    const t = performance.now();
    const res = await this.client!.callTool({ name, arguments: args });
    this.timings.lastCallMs = Math.round(performance.now() - t);
    return res;
  }

  async close(): Promise<void> {
    await this.client?.close();
  }
}

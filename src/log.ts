// Logs: stderr only, one line per event. Names and sizes, never a query's text, an argument's value or a result.
// The field types hold that line: a tool event carries a tool name from a fixed set and numbers or booleans.
import type { ServerKind } from './servers.js';

/** The tools a log line may name. */
export type ToolName = 'find_source' | 'describe_source';

/** The HTTP methods a request to a server may use. */
export type HttpMethod = 'POST' | 'DELETE' | 'GET' | 'OTHER';

/** The JSON-RPC methods a request to a server may carry, from a fixed set: never a value. */
export type RpcName =
  | 'initialize'
  | 'notifications/initialized'
  | 'notifications/cancelled'
  | 'tools/list'
  | 'tools/call'
  | 'prompts/get'
  | 'ping'
  | 'response'
  | 'other'
  | 'none';

/** A size or a count, or a yes/no fact. No string field: a string could carry a value. */
export type LogFields = Readonly<Record<string, number | boolean>>;

const PREFIX = `civic-ai-tools-mcp pid=${process.pid}`;

function write(line: string): void {
  process.stderr.write(`${PREFIX} ${line}\n`);
}

function fields(f: LogFields): string {
  return Object.entries(f)
    .map(([k, v]) => ` ${k}=${String(v)}`)
    .join('');
}

/** The startup line: the run's provenance (`provenanceLine`), which names files and versions, never a request, then
 *  what `--allow` allows (`SETTINGS.allowed`). */
export function logStartup(provenance: string, allowed: string): void {
  write(`startup ${provenance} ${allowed}`);
}

/** A new connection's server instance. */
export function logConnection(f: LogFields): void {
  write(`connection${fields(f)}`);
}

/** One tool call: the tool's name, and sizes and counts. */
export function logTool(tool: ToolName, f: LogFields): void {
  write(`tool name=${tool}${fields(f)}`);
}

/** The run's requests so far, to either server, by JSON-RPC method name. */
const requestsByRpc = new Map<RpcName, number>();

/** One request to a server, when it ends: its methods, its count among that server's requests, status and time, and
 *  which server it went to. It is added to the run's tally, which `logRequestTotals` writes. */
export function logUpstream(server: ServerKind, method: HttpMethod, rpc: RpcName, f: LogFields): void {
  requestsByRpc.set(rpc, (requestsByRpc.get(rpc) ?? 0) + 1);
  write(`upstream method=${method} rpc=${rpc}${fields(f)} server=${server}`);
}

/** The run's request count, once, when the process ends: the total of requests sent to both servers and the
 *  count per JSON-RPC method name (`rpc.<name>`, from the fixed set), in the order first sent. A run that sent
 *  nothing writes `total=0`. */
export function logRequestTotals(): void {
  const total = [...requestsByRpc.values()].reduce((a, b) => a + b, 0);
  write(`requests total=${total}${fields(Object.fromEntries([...requestsByRpc].map(([rpc, n]) => [`rpc.${rpc}`, n])))}`);
}

/** The byte length of a value's JSON, or of a string itself. */
export function byteSize(value: unknown): number {
  return Buffer.byteLength(typeof value === 'string' ? value : (JSON.stringify(value) ?? ''), 'utf8');
}

/** How a call_tool call ended, from a fixed set. */
export type CallOutcomeName = 'sent' | 'not-a-name' | 'unknown-name' | 'not-loaded' | 'pack-refused' | 'ckan-refused' | 'pins-differ' | 'client-failed';

/** One call_tool call: its outcome, and sizes, counts and time. */
export function logCall(outcome: CallOutcomeName, f: LogFields): void {
  write(`tool name=call_tool outcome=${outcome}${fields(f)}`);
}

/** How a load_source call ended, from a fixed set. */
export type LoadOutcomeName =
  | 'loaded'
  | 'already-loaded'
  | 'unknown-alias'
  | 'asked'
  | 'declined'
  | 'cancelled'
  | 'no-answer'
  | 'needs-allow'
  | 'failed';

/** One load_source call: its outcome, and sizes, counts and time. Never the alias asked for. */
export function logLoad(outcome: LoadOutcomeName, f: LogFields): void {
  write(`tool name=load_source outcome=${outcome}${fields(f)}`);
}

/** A step of the approval, from a fixed set: the form asked, an answer read, or no form possible. */
export type ApprovalEvent = 'asked' | 'answer' | 'needs-allow';

/** What the step found, from a fixed set. */
export type ApprovalResultName =
  | 'asked'
  | 'allow'
  | 'allow-server'
  | 'form'
  | 'form-server'
  | 'earlier'
  | 'declined'
  | 'cancelled'
  | 'no-answer'
  | 'needs-allow';

/** One approval step: its event and result, and yes/no facts and sizes. Never the alias or the form's words. */
export function logApproval(event: ApprovalEvent, result: ApprovalResultName, f: LogFields): void {
  write(`approval event=${event} result=${result}${fields(f)}`);
}

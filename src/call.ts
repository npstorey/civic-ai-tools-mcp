// call_tool's work (P4 registers the tool): resolve the exposed name through the router's map, refuse a source that
// is not loaded, apply a pack's fixed values, refuse what a CKAN call may not carry, hold the server to its check at
// first contact, call, and cut a long result by rows. Every refusal happens before anything is sent.
import type { BasePin, CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { addressOf, serverKindOf, type Catalog } from './catalog.js';
import { ckanCallRefusal, ckanRows, serverCutSentence, type RowShape } from './ckan.js';
import { ckanServerRefusal } from './ckan-check.js';
import { ClientError, type ServerClient, type ToolResult } from './client.js';
import { byteSize, logCall, type CallOutcomeName } from './log.js';
import { applyPackFilter, packFilterOf } from './pack-filter.js';
import type { ServerKind } from './servers.js';
import type { SourceState } from './state.js';
import { CALL, CKAN } from './words.js';

/** A result over this many characters is cut. */
export const RESULT_CUT_CHARS = 50_000;

export interface CallContext {
  readonly catalog: Catalog;
  readonly state: SourceState;
  /** One client for each server. */
  readonly clients: Readonly<Record<ServerKind, Pick<ServerClient, 'firstContact' | 'callTool'>>>;
}

/** call_tool's result, as the MCP tool returns it. */
export interface CallResult {
  readonly content: readonly unknown[];
  readonly isError?: true;
}

const refusal = (text: string): CallResult => ({ content: [{ type: 'text', text }], isError: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The pin lists a call through `entry` is held to: a pack's own; for the server entry, every distinct list of the
 *  packs over it, each of which must match. */
export function pinListsFor(catalog: Catalog, entry: CivicManifestEntry): ReadonlyArray<readonly BasePin[]> {
  if (entry.pack !== undefined) return [entry.pack.basePins];
  const lists = new Map<string, readonly BasePin[]>();
  for (const pack of catalog.loaded.callable) {
    if (pack.base === entry.sourceId && pack.pack !== undefined) lists.set(JSON.stringify(pack.pack.basePins), pack.pack.basePins);
  }
  return [...lists.values()];
}

/** The check of a source's server at first contact: `undefined` when the server passes, else the sentence naming the
 *  differences. The Socrata server is held to the inventory's pins; the CKAN server has none, and is held to what this
 *  package offers of it (src/ckan-check.ts). */
export async function pinsRefusal(ctx: CallContext, entry: CivicManifestEntry): Promise<string | undefined> {
  const kind = serverKindOf(ctx.catalog, entry);
  if (kind === 'ckan') return ckanServerRefusal(addressOf(ctx.catalog, kind).host, entry, (await ctx.clients.ckan.firstContact()).observed);
  const lists = pinListsFor(ctx.catalog, entry);
  if (lists.length === 0 || lists.some((l) => l.length === 0)) return CALL.noPins;
  const { observed } = await ctx.clients[kind].firstContact();
  const differences: string[] = [];
  for (const list of lists) {
    const check = ctx.catalog.router.checkBasePins(list, observed);
    if (!check.ok) for (const d of check.differences) differences.push(CALL.pinDifference(d.member, d.pinned, d.observed));
  }
  return differences.length === 0 ? undefined : CALL.pinsDiffer(addressOf(ctx.catalog, kind).host, [...new Set(differences)]);
}

/** The rows of a parsed result: the value itself when it is an array, or its `data` array (the Socrata server's
 *  answer shape); for a CKAN tool, the array its `shape` names. */
function rowsOf(value: unknown, shape: RowShape | undefined): { rows: readonly unknown[]; rebuild: (rows: readonly unknown[]) => unknown } | undefined {
  if (shape !== undefined) {
    const { key } = shape;
    const rows = isRecord(value) ? value[key] : undefined;
    return isRecord(value) && Array.isArray(rows) ? { rows, rebuild: (kept) => ({ ...value, [key]: kept }) } : undefined;
  }
  if (Array.isArray(value)) return { rows: value, rebuild: (rows) => rows };
  if (isRecord(value) && Array.isArray(value.data)) return { rows: value.data, rebuild: (rows) => ({ ...value, data: rows }) };
  return undefined;
}

const LIMIT_WORDS = RESULT_CUT_CHARS.toLocaleString('en-US');

/** One text over `limit` characters made to fit in all. JSON with rows is written again: whole, with a sentence saying
 *  it was re-formatted, when every row then fits; else cut by rows, as valid JSON with a sentence stating the rows
 *  kept. Any other text is cut by characters, with a sentence saying so. "Cut" is said only when something was
 *  dropped. `shape` is given for a CKAN tool with rows; `reserved` is room within the limit that the caller fills. */
export function cutText(text: string, limit: number = RESULT_CUT_CHARS, shape?: RowShape, reserved = 0): { blocks: string[]; kept?: number; total?: number; reformatted?: true } {
  if (text.length <= limit) return { blocks: [text] };
  const limitWords = limit === RESULT_CUT_CHARS ? LIMIT_WORDS : limit.toLocaleString('en-US');
  const cutRows = (kept: number, total: number): string =>
    shape === undefined ? CALL.cutRows(kept, total, limitWords) : CKAN.cutRows(kept, total, limitWords, shape);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const found = parsed === undefined ? undefined : rowsOf(parsed, shape);
  if (found !== undefined) {
    const total = found.rows.length;
    const indent = text.includes('\n') ? 2 : undefined;
    const sentenceRoom = cutRows(total, total).length + 1;
    const serialize = (n: number): string => JSON.stringify(found.rebuild(found.rows.slice(0, n)), null, indent);
    const room = limit - reserved - sentenceRoom;
    const reformatted = CALL.reformatted(limitWords);
    if (serialize(total).length + reformatted.length + 1 <= limit - reserved) return { blocks: [serialize(total), reformatted], reformatted: true };
    let lo = 0;
    let hi = total;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (serialize(mid).length <= room) lo = mid;
      else hi = mid - 1;
    }
    if (serialize(lo).length <= room) return { blocks: [serialize(lo), cutRows(lo, total)], kept: lo, total };
  }
  const sentence = shape === undefined ? CALL.cutCharacters(limitWords) : CKAN.cutCharacters(limitWords, shape.next);
  return { blocks: [text.slice(0, Math.max(0, limit - reserved - sentence.length - 1)), sentence] };
}

/** A server result with its text made to fit (cutText) when it is over the limit; `cut` is false when every row was
 *  kept. Non-text blocks pass as they are. `shape` is given for a CKAN tool with rows. */
export function cutResult(result: ToolResult, shape?: RowShape): { content: unknown[]; cut: boolean; kept?: number; total?: number } {
  const texts = result.content.filter((b): b is { type: 'text'; text: string } => isRecord(b) && b.type === 'text' && typeof b.text === 'string');
  const chars = texts.reduce((n, b) => n + b.text.length, 0);
  const joined = texts.length === 1 ? (texts[0]?.text ?? '') : texts.map((b) => b.text).join('\n');
  // The CKAN server cuts its own long answers. That is said beside this package's own cut, if there is one.
  const serverCut = shape === undefined ? undefined : serverCutSentence(joined, shape);
  const said = serverCut === undefined ? [] : [{ type: 'text', text: serverCut }];
  if (chars <= RESULT_CUT_CHARS) return { content: [...result.content, ...said], cut: false };
  const others = result.content.filter((b) => !texts.includes(b as { type: 'text'; text: string }));
  const cut = cutText(joined, RESULT_CUT_CHARS, shape, serverCut === undefined ? 0 : serverCut.length + 1);
  return {
    content: [...cut.blocks.map((text) => ({ type: 'text', text })), ...said, ...others],
    cut: cut.reformatted !== true,
    ...(cut.kept === undefined ? {} : { kept: cut.kept }),
    ...(cut.total === undefined ? {} : { total: cut.total }),
  };
}

/** One call_tool call. Never throws: a refusal or a failure is a result with `isError`. */
export async function callTool(ctx: CallContext, name: unknown, args: unknown): Promise<CallResult> {
  const started = performance.now();
  const argBytes = byteSize(args ?? {});
  const done = (outcome: CallOutcomeName, result: CallResult, extra: Record<string, number | boolean> = {}): CallResult => {
    logCall(outcome, { argBytes, resultBytes: byteSize(result.content), ms: Math.round(performance.now() - started), ...extra });
    return result;
  };
  if (typeof name !== 'string' || name === '') return done('not-a-name', refusal(CALL.notAName));
  const callArgs: Record<string, unknown> = isRecord(args) ? { ...args } : {};

  const { catalog } = ctx;
  const resolved = catalog.router.resolveCalledName(catalog.loaded.router.dispatchMap, catalog.callableIds, name);
  if (!resolved.ok) {
    return done('unknown-name', refusal(resolved.reason === 'ambiguous' ? CALL.ambiguous(resolved.candidates) : CALL.unknownName));
  }
  if (resolved.spelling !== 'aliased') return done('unknown-name', refusal(CALL.fullName(resolved.exposedName)));
  const entry = catalog.byAlias.get(resolved.alias);
  if (entry === undefined) return done('unknown-name', refusal(CALL.unknownName));
  if (!ctx.state.loaded.has(entry.alias)) return done('not-loaded', refusal(CALL.notLoaded(entry.alias)));

  const kind = serverKindOf(catalog, entry);
  const ckanRefused = kind === 'ckan' ? ckanCallRefusal(resolved.upstreamName, callArgs) : undefined;
  if (ckanRefused !== undefined) return done('ckan-refused', refusal(ckanRefused));

  let toSend = callArgs;
  let filled = 0;
  const filter = packFilterOf(entry);
  if (filter !== undefined) {
    const outcome = applyPackFilter(filter, resolved.upstreamName, callArgs);
    if (!outcome.ok) {
      if (outcome.catalog === true && filter.datasetId !== undefined) {
        const base = entry.base === undefined ? undefined : catalog.bySourceId.get(entry.base);
        return done('pack-refused', refusal(CALL.catalogRefused(filter.portal, filter.datasetId, base?.alias ?? '')));
      }
      const refused = CALL.packRefused(filter.portal, filter.datasetId);
      return done('pack-refused', refusal(outcome.fetchForms === true ? `${refused} ${CALL.fetchForms(filter.portal)}` : refused));
    }
    toSend = outcome.args;
    filled = outcome.filled.length;
  }

  try {
    const differs = await pinsRefusal(ctx, entry);
    if (differs !== undefined) return done('pins-differ', refusal(differs));
    const result = await ctx.clients[kind].callTool(resolved.upstreamName, toSend);
    const cut = cutResult(result, kind === 'ckan' ? ckanRows(resolved.upstreamName) : undefined);
    const out: CallResult = { content: cut.content, ...(result.isError === true ? { isError: true as const } : {}) };
    return done('sent', out, {
      filled,
      serverBytes: byteSize(result.content),
      cut: cut.cut,
      ...(cut.kept === undefined ? {} : { keptRows: cut.kept, rows: cut.total ?? 0 }),
      isError: result.isError === true,
    });
  } catch (err) {
    if (err instanceof ClientError) return done('client-failed', refusal(err.sentence));
    throw err;
  }
}

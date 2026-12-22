// A pack's fixed values, and the refusal of a call outside them, before anything is sent.
//
// A pack is a source with no server of its own: its tools are its base's (the Socrata server's `get_data` and
// `fetch`) with the portal, and for some packs the dataset, fixed. The router states the fixed values in the pack's
// own tool schemas: the one-value `portal` and `dataset_id` enums of its `get_data`, and the `pattern` of its
// `fetch` identifier; the entry's `api` states the portal and dataset too. The rules, as the website applies them:
//
// - FILL. A `get_data` call that omits `portal` (or a pinned `dataset_id`) is given the pack's value.
// - REFUSE. A `get_data` call whose `portal` or `domain` names another portal, or whose `dataset_id` names another
//   dataset, is refused unsent. So is a `fetch` whose identifier is outside the pack's pattern.
// - ONE READING. For a pack whose `fetch` states no pattern, an identifier is sent only in a form that names the
//   pack's portal however it is read: `dataset:<portal>:<dataset id>` or `record:<portal>:<dataset id>:<row id>`,
//   with the prefix as written here, the portal equal to the pack's, and the dataset id a four-by-four. Every other
//   form (a URL, `<host>:<id>`, a prefix in another case) is refused unsent, whatever portal it seems to name: the
//   rule does not depend on how the server parses a form.
// - ONE DATASET. For a pack fixed to one dataset, a `get_data` call is sent only with a `type` whose branch in the
//   Socrata server reads the call's `dataset_id`: `metadata`, `query` and `metrics`. A `catalog` search reads the
//   whole portal and passes no dataset on, so it is refused unsent, and so is any other type.
// - ONE DATASET IN THE TEXT TOO. For such a pack, a `query` call's SoQL may name no other dataset: neither a full
//   statement in `query` nor the clauses `select`, `where`, `group`, `having` and `order`, which the server writes into
//   one. A text that cannot be read one way is refused with them (soql.ts says when). A search phrase (`q`, or a `query`
//   that does not begin with "select") is sent as given: the server quotes it.
// - FILL A FETCH. For such a pack, a bare dataset id (a four-by-four) is a fetch whose portal was omitted: it is sent
//   as `dataset:<portal>:<id>`.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { namesOnlyDataset } from './soql.js';

export interface PackFilter {
  /** The one portal the pack reads, lower-cased. */
  readonly portal: string;
  /** The one dataset the pack reads, when it fixes one. */
  readonly datasetId?: string;
  /** The pattern a `fetch` identifier must match, when the pack's `fetch` states one. */
  readonly idPattern?: string;
}

type Properties = Record<string, { enum?: unknown; pattern?: unknown } | undefined>;

function propertiesOf(entry: CivicManifestEntry, upstream: string): Properties {
  const tool = entry.tools.find((t) => t.function.name === upstream);
  const parameters: unknown = tool?.function.parameters;
  if (typeof parameters !== 'object' || parameters === null || !('properties' in parameters)) return {};
  const properties = parameters.properties;
  return typeof properties === 'object' && properties !== null ? (properties as Properties) : {};
}

function onlyValue(property: { enum?: unknown } | undefined): string | undefined {
  const values = property?.enum;
  return Array.isArray(values) && values.length === 1 && typeof values[0] === 'string' ? values[0] : undefined;
}

/** A portal hostname as compared: trimmed and lower-cased. */
const normalize = (value: string): string => value.trim().toLowerCase();

/**
 * The filter of a pack entry; `undefined` for an entry that is not a pack. A pack whose portal cannot be read gets
 * an empty portal, so every call it is asked for is refused.
 */
export function packFilterOf(entry: CivicManifestEntry): PackFilter | undefined {
  if (entry.base === undefined) return undefined;
  const getData = propertiesOf(entry, 'get_data');
  const portal = onlyValue(getData.portal) ?? entry.api?.host ?? '';
  const datasetId = onlyValue(getData.dataset_id) ?? entry.api?.dataset;
  const idPattern = propertiesOf(entry, 'fetch').id?.pattern;
  return {
    portal: normalize(portal),
    ...(datasetId === undefined ? {} : { datasetId }),
    ...(typeof idPattern === 'string' ? { idPattern } : {}),
  };
}

const omitted = (value: unknown): boolean => value === undefined || value === null || value === '';

/** A bare Socrata dataset id: two groups of four letters or digits. */
const FOUR_BY_FOUR = /^[a-z0-9]{4}-[a-z0-9]{4}$/i;

/**
 * The identifier to send for a `fetch` through a pack whose `fetch` states no pattern, or `undefined` when it is
 * refused. The identifier is trimmed (as the server trims it), then must be exactly `dataset:<portal>:<dataset id>`
 * or `record:<portal>:<dataset id>:<row id>` with the pack's portal, or a bare dataset id, which becomes
 * `dataset:<portal>:<id>`.
 */
export function fetchIdFor(portal: string, id: unknown): { readonly id: string; readonly filled: boolean } | undefined {
  if (typeof id !== 'string') return undefined;
  const trimmed = id.trim();
  if (FOUR_BY_FOUR.test(trimmed)) return { id: `dataset:${portal}:${trimmed}`, filled: true };
  const parts = trimmed.split(':');
  const [kind, named, dataset, row] = parts;
  if (named !== portal || dataset === undefined || !FOUR_BY_FOUR.test(dataset)) return undefined;
  if (kind === 'dataset' && parts.length === 3) return { id: trimmed, filled: false };
  if (kind === 'record' && parts.length === 4 && row !== undefined && row !== '') return { id: trimmed, filled: false };
  return undefined;
}

/** The `get_data` types whose branch in the Socrata server reads the call's `dataset_id` (its `get_data` handler):
 *  the only types a pack fixed to one dataset sends. */
const DATASET_TYPES: ReadonlySet<unknown> = new Set(['metadata', 'query', 'metrics']);

/** The `query` call's fields whose text the Socrata server writes into a SoQL statement as given. */
const CLAUSES = ['select', 'where', 'group', 'having', 'order'] as const;

/**
 * Whether a `query` call's SoQL reads only `datasetId`. A dataset is named with `@`, so a call whose texts hold none
 * does; in any other, each clause, and `query` when it is a statement, must be read with certainty and name no other
 * dataset. Each is held to that by itself, so no field can open a quote that another one closes.
 */
function staysInDataset(args: Readonly<Record<string, unknown>>, datasetId: string): boolean {
  const { query, q } = args;
  const statement = typeof query !== 'string' || /^\s*select/i.test(query);
  const written = [...CLAUSES.map((key) => args[key]), ...(statement ? [query] : [])].filter((value) => !omitted(value));
  if (![...written, query, q].some((value) => JSON.stringify(value)?.includes('@'))) return true;
  return written.every((text) => typeof text === 'string' && namesOnlyDataset(text, datasetId));
}

export type FilterOutcome =
  | { readonly ok: true; readonly args: Record<string, unknown>; readonly filled: readonly string[] }
  | { readonly ok: false; readonly fetchForms?: true; readonly catalog?: true };

/** Applies a pack's filter to a call of its base tool `upstream`: the arguments to send, with the pack's values filled
 *  in, or a refusal. `args` is not changed. */
export function applyPackFilter(filter: PackFilter, upstream: string, args: Readonly<Record<string, unknown>>): FilterOutcome {
  if (filter.portal === '') return { ok: false };
  const out: Record<string, unknown> = { ...args };
  const filled: string[] = [];
  if (upstream === 'get_data') {
    if (omitted(out.portal)) {
      out.portal = filter.portal;
      filled.push('portal');
    }
    if (filter.datasetId !== undefined && omitted(out.dataset_id)) {
      out.dataset_id = filter.datasetId;
      filled.push('dataset_id');
    }
    for (const key of ['portal', 'domain'] as const) {
      if (out[key] !== undefined && out[key] !== null && normalize(String(out[key])) !== filter.portal) return { ok: false };
    }
    if (filter.datasetId !== undefined && String(out.dataset_id).trim() !== filter.datasetId) return { ok: false };
    if (filter.datasetId !== undefined && !DATASET_TYPES.has(out.type)) {
      return typeof out.type === 'string' && out.type.trim().toLowerCase() === 'catalog' ? { ok: false, catalog: true } : { ok: false };
    }
    if (filter.datasetId !== undefined && out.type === 'query' && !staysInDataset(out, filter.datasetId)) return { ok: false };
    return { ok: true, args: out, filled };
  }
  if (upstream === 'fetch') {
    if (filter.idPattern !== undefined) {
      return new RegExp(filter.idPattern).test(String(out.id ?? '')) ? { ok: true, args: out, filled } : { ok: false };
    }
    const sent = fetchIdFor(filter.portal, out.id);
    if (sent === undefined) return { ok: false, fetchForms: true };
    out.id = sent.id;
    if (sent.filled) filled.push('id');
    return { ok: true, args: out, filled };
  }
  // A pack offers only get_data and fetch; any other tool of its base is outside it.
  return { ok: false };
}

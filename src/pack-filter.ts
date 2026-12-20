// A pack's fixed values, and the refusal of a call outside them, before anything is sent.
//
// A pack is a source with no server of its own: its tools are its base's (the Socrata server's `get_data` and
// `fetch`) with the portal, and for some packs the dataset, fixed. The router states the fixed values in the pack's
// own tool schemas: the one-value `portal` and `dataset_id` enums of its `get_data`, and the `pattern` of its
// `fetch` identifier; the entry's `api` states the portal and dataset too. The rules, as the website applies them:
//
// - FILL. A `get_data` call that omits `portal` (or a pinned `dataset_id`) is given the pack's value.
// - REFUSE. A `get_data` call whose `portal` or `domain` names another portal, or whose `dataset_id` names another
//   dataset, is refused unsent. So is a `fetch` whose identifier is outside the pack's pattern; for a pack whose
//   `fetch` states no pattern, a `fetch` whose identifier names another portal, or names none.
// - FILL A FETCH. For a pack whose `fetch` states no pattern, a bare dataset id (a four-by-four) is a fetch whose
//   portal was omitted: it is sent as `dataset:<portal>:<id>`, since the server reads a bare id on its own portal.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';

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

/** A value given in a portal-bearing argument, as the server reads it; `undefined` when none is named. */
function portalValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = normalize(String(value));
  return text === '' ? undefined : text;
}

function urlHost(candidate: string): string | undefined {
  try {
    const host = new URL(candidate).hostname;
    return host === '' ? undefined : host.toLowerCase();
  } catch {
    return undefined;
  }
}

/**
 * The portal a `fetch` identifier names, or `undefined` when it names none, read in the order the Socrata server
 * reads one: a `dataset:<portal>:…` or `record:<portal>:…` prefix; then a URL, as given or with `https://` in front
 * when it carries a path; then `<host>:<dataset>` where the first part looks like a host.
 */
export function portalNamedByFetchId(id: unknown): string | undefined {
  if (typeof id !== 'string') return undefined;
  const trimmed = id.trim();
  if (trimmed === '') return undefined;
  if (trimmed.startsWith('dataset:') || trimmed.startsWith('record:')) return portalValue(trimmed.split(':')[1]);
  const host = urlHost(trimmed) ?? (trimmed.includes('/') ? urlHost(`https://${trimmed}`) : undefined);
  if (host !== undefined) return host;
  const parts = trimmed.split(':');
  if (parts.length === 2 && (parts[0]?.includes('.') === true || parts[0]?.includes('localhost') === true)) return portalValue(parts[0]);
  return undefined;
}

/** A bare Socrata dataset id: two groups of four letters or digits. */
const FOUR_BY_FOUR = /^[a-z0-9]{4}-[a-z0-9]{4}$/i;

export type FilterOutcome =
  | { readonly ok: true; readonly args: Record<string, unknown>; readonly filled: readonly string[] }
  | { readonly ok: false; readonly namesNoPortal?: true };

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
    return { ok: true, args: out, filled };
  }
  if (upstream === 'fetch') {
    if (filter.idPattern !== undefined) {
      return new RegExp(filter.idPattern).test(String(out.id ?? '')) ? { ok: true, args: out, filled } : { ok: false };
    }
    const named = portalNamedByFetchId(out.id);
    if (named !== undefined) return named === filter.portal ? { ok: true, args: out, filled } : { ok: false };
    const bare = typeof out.id === 'string' ? out.id.trim() : '';
    if (!FOUR_BY_FOUR.test(bare)) return { ok: false, namesNoPortal: true };
    out.id = `dataset:${filter.portal}:${bare}`;
    filled.push('id');
    return { ok: true, args: out, filled };
  }
  // A pack offers only get_data and fetch; any other tool of its base is outside it.
  return { ok: false };
}

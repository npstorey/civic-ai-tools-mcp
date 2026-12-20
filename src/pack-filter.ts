// A pack's fixed values, and the refusal of a call outside them (P3; a skeleton until its implementation).
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';

export interface PackFilter {
  readonly portal: string;
  readonly datasetId?: string;
  readonly idPattern?: string;
}

export function packFilterOf(_entry: CivicManifestEntry): PackFilter | undefined {
  return undefined;
}

export function portalNamedByFetchId(_id: unknown): string | undefined {
  return undefined;
}

export type FilterOutcome =
  | { readonly ok: true; readonly args: Record<string, unknown>; readonly filled: readonly string[] }
  | { readonly ok: false };

export function applyPackFilter(_filter: PackFilter, _upstream: string, args: Readonly<Record<string, unknown>>): FilterOutcome {
  return { ok: true, args: { ...args }, filled: [] };
}

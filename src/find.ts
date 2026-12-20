// find_source. Stub: the search arrives with the tool.
import type { Catalog } from './catalog.js';

export const FIND_TOP = 10;

export interface FindOutcome {
  readonly text: string;
  readonly hits: number;
}

export function findSources(_catalog: Catalog, _query: string): FindOutcome {
  return { text: '', hits: 0 };
}

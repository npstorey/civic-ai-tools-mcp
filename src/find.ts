// find_source: the router's search over the callable entries.
import type { Catalog } from './catalog.js';
import { FIND_RESULT } from './words.js';

/** How many entries a search returns at most. */
export const FIND_TOP = 10;

/** The first sentence of a description: a sentence ends at a full stop followed by a space. */
export function firstSentence(text: string): string {
  const m = /^.*?\.(?=\s)/s.exec(text);
  return (m?.[0] ?? text).trim();
}

export interface FindOutcome {
  readonly text: string;
  readonly hits: number;
}

export function findSources(catalog: Catalog, query: string): FindOutcome {
  const hits = catalog.loaded.router.searchSources({
    configured: catalog.configured,
    query,
    space: catalog.callableIds,
    top: FIND_TOP,
  });
  const lines = hits.flatMap((hit) => {
    const entry = catalog.byAlias.get(hit.alias);
    return entry === undefined ? [] : [FIND_RESULT.line(entry.alias, entry.displayName, firstSentence(entry.description))];
  });
  return { text: lines.length === 0 ? FIND_RESULT.none : FIND_RESULT.found(lines), hits: lines.length };
}

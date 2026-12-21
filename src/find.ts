// find_source: the router's search over the callable entries. Each entry's line is its description's first sentence,
// read by the one `firstSentence` the approval form uses (src/approval.ts).
import { firstSentence } from './approval.js';
import type { Catalog } from './catalog.js';
import { FIND_RESULT } from './words.js';

/** How many entries a search returns at most. */
export const FIND_TOP = 10;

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

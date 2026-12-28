// find_source: the search over the carried list of CKAN portals (src/portals.ts), then the router's search over the
// callable entries. Each entry's line is its description's first sentence, read by the one `firstSentence` the approval
// form uses (src/approval.ts). Both searches run on this machine, and nothing is sent.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { firstSentence } from './approval.js';
import type { Catalog } from './catalog.js';
import { searchPortals } from './portals.js';
import { FIND_RESULT, PORTAL_RESULT } from './words.js';

/** How many entries a search returns at most. */
export const FIND_TOP = 10;

export interface FindOutcome {
  readonly text: string;
  /** How many inventory entries the result lists. */
  readonly hits: number;
  /** How many CKAN portals the result lists. */
  readonly portals: number;
}

/** The result's portal part, and how many portals it lists. */
function portalPart(catalog: Catalog, ckan: CivicManifestEntry, query: string): { readonly text: string; readonly count: number } | undefined {
  const { date } = catalog.portals;
  const { portals, total } = searchPortals(catalog.portals, query);
  if (portals.length === 0) return undefined;
  const lines = [
    total > portals.length ? PORTAL_RESULT.showing(portals.length, total, date) : PORTAL_RESULT.found(total, date),
    ...portals.map(PORTAL_RESULT.line),
    catalog.provenance.ckanServerIsDefault ? PORTAL_RESULT.use(ckan.alias) : PORTAL_RESULT.useElsewhere(ckan.alias, catalog.ckanServer.host),
  ];
  return { text: lines.join('\n'), count: portals.length };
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
  // A portal is reached through the CKAN entry: with an inventory of a person's own that has none this server can call,
  // the list is not searched.
  const ckan = catalog.loaded.callable.find((e) => e.sourceId === catalog.router.CKAN_SERVER_SOURCE_ID);
  const portals = ckan === undefined ? undefined : portalPart(catalog, ckan, query);
  const none = ckan === undefined ? FIND_RESULT.noneInInventory : FIND_RESULT.none;
  const parts = [...(portals === undefined ? [] : [portals.text]), ...(lines.length === 0 ? [] : [FIND_RESULT.found(lines)])];
  return { text: parts.length === 0 ? none : parts.join('\n\n'), hits: lines.length, portals: portals?.count ?? 0 };
}

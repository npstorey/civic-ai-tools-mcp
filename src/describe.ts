// describe_source: an entry's facts from the inventory, and the run's provenance line, which ends every result.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { addressOf, serverKindOf, type Catalog } from './catalog.js';
import type { ServerKind } from './servers.js';
import { DEFAULT_CKAN_SERVER } from './settings.js';
import { CKAN, DESCRIBE_RESULT } from './words.js';

type Hosting = CivicManifestEntry['hostings'][number];
export type Posture = Hosting['logging'][number];

export interface DescribeOutcome {
  readonly text: string;
  readonly found: boolean;
}

/** The portal a pack reads: its `api.host`. Undefined for a server's own entry, whose calls each name their portal. */
export function portalOf(entry: CivicManifestEntry): string | undefined {
  return entry.base === undefined ? undefined : entry.api?.host;
}

function placeLine(entry: CivicManifestEntry): string {
  const place = entry.place;
  return place === undefined ? DESCRIBE_RESULT.placeNotStated : DESCRIBE_RESULT.place(place.names, place.country, place.level);
}

function runsLine(catalog: Catalog, entry: CivicManifestEntry): string {
  const kind = serverKindOf(catalog, entry);
  const { host } = addressOf(catalog, kind);
  if (entry.base === undefined) {
    return entry.hostings.some((h) => h.kind === 'remote') ? DESCRIBE_RESULT.runsServer(kind, host) : DESCRIBE_RESULT.runsNotStated;
  }
  const base = catalog.bySourceId.get(entry.base);
  const portal = portalOf(entry);
  if (base === undefined || portal === undefined) return DESCRIBE_RESULT.runsNotStated;
  return DESCRIBE_RESULT.runsPack(base.displayName, base.alias, host, portal, entry.api?.dataset);
}

export function receiverLine(entry: CivicManifestEntry, posture: Posture, kind: ServerKind): string {
  if (posture.statedBy === 'manifest') {
    return DESCRIBE_RESULT.statedHolder(
      posture.holder,
      DESCRIBE_RESULT.keeps[posture.keeps],
      posture.retention,
      posture.readOn,
      posture.statementUrl,
    );
  }
  if (posture.role === 'server-operator') return DESCRIBE_RESULT.serverOperator(kind);
  if (posture.role === 'portal-operator') return DESCRIBE_RESULT.portalOperator(portalOf(entry));
  return DESCRIBE_RESULT.otherRole(posture.role);
}

function receiversLine(entry: CivicManifestEntry, kind: ServerKind): string {
  const hosting = entry.hostings.find((h) => h.kind === 'remote');
  if (hosting === undefined || hosting.logging.length === 0) return DESCRIBE_RESULT.receiversNotStated;
  return DESCRIBE_RESULT.receivers(hosting.logging.map((p) => receiverLine(entry, p, kind)));
}

/** Which portals a CKAN call can reach, and how to find a place's portal: two texts. The operator's list and what
 *  the server does with it are known of the server at the release's default address only. */
export function ckanPortals(catalog: Catalog): readonly [hosts: string, otherPlaces: string] {
  const { date } = catalog.portals;
  if (catalog.provenance.ckanServerIsDefault) return [CKAN.hosts, CKAN.otherPlaces(date)];
  const { host } = catalog.ckanServer;
  const defaultHost = new URL(DEFAULT_CKAN_SERVER).host;
  return [CKAN.hostsElsewhere(host, defaultHost), CKAN.otherPlacesElsewhere(date, host, defaultHost)];
}

export function describeSource(catalog: Catalog, alias: string): DescribeOutcome {
  const entry = catalog.byAlias.get(alias);
  if (entry === undefined) return { text: `${DESCRIBE_RESULT.unknownAlias}\n\n${catalog.provenanceLine}`, found: false };
  const kind = serverKindOf(catalog, entry);
  const tools = catalog.router.entryToolsInView(entry, catalog.loaded.router.aliasedView).map((t) => t.function.name);
  const lines = [
    DESCRIBE_RESULT.name(entry.displayName, entry.alias),
    entry.publisher === undefined ? DESCRIBE_RESULT.publisherInDescription : DESCRIBE_RESULT.publisher(entry.publisher),
    DESCRIBE_RESULT.covers(entry.description),
    DESCRIBE_RESULT.freshness(entry.freshness),
    placeLine(entry),
    runsLine(catalog, entry),
    ...(kind === 'ckan' ? [DESCRIBE_RESULT.portals(...ckanPortals(catalog))] : []),
    receiversLine(entry, kind),
    DESCRIBE_RESULT.tools(tools),
    catalog.provenanceLine,
  ];
  return { text: lines.join('\n'), found: true };
}

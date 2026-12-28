// What the tools stand on for the life of the process: the loaded inventory, the callable entries by alias,
// the derived counts, the carried list of CKAN portals, the router build, the two servers' addresses, and the run's
// provenance line.
import { readFileSync } from 'node:fs';
import type { CivicManifestEntry, McpRegistryEnv } from '@typedstandards/civic-typed-router';
import { checkSidecar, INVENTORY_PATH, loadInventory, type LoadedInventory } from './inventory.js';
import { loadPortals, type PortalList } from './portals.js';
import { pinnedRouter, type RouterBuild, type RouterModule } from './router.js';
import type { ServerKind } from './servers.js';
import { DEFAULT_CKAN_SERVER, DEFAULT_SERVER, type Settings } from './settings.js';
import { provenanceLine, type InventoryCounts, type ProvenanceFacts } from './words.js';

const ROUTER_PACKAGE = '@typedstandards/civic-typed-router';

/** This package's name, version, and the router version its release pins. */
export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly routerPin: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(record: Record<string, unknown>, key: string, what: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`${what}: no string field ${key}`);
  return value;
}

/** Reads this package's own `package.json`, which ships beside `dist/`. */
export function readPackageInfo(): PackageInfo {
  const pkg: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  if (!isRecord(pkg) || !isRecord(pkg.dependencies)) throw new Error('package.json: no dependencies');
  return {
    name: stringField(pkg, 'name', 'package.json'),
    version: stringField(pkg, 'version', 'package.json'),
    routerPin: stringField(pkg.dependencies, ROUTER_PACKAGE, 'package.json dependencies'),
  };
}


export interface Catalog {
  readonly info: PackageInfo;
  readonly loaded: LoadedInventory;
  /** The router build's module: the pinned package, or the build set with --router. */
  readonly router: RouterModule;
  /** The Socrata server's address: `DEFAULT_SERVER`, or the one set with --server. */
  readonly server: URL;
  /** The CKAN server's address: `DEFAULT_CKAN_SERVER`, or the one set with --ckan-server. */
  readonly ckanServer: URL;
  /** The callable entries by alias. */
  readonly byAlias: ReadonlyMap<string, CivicManifestEntry>;
  /** Every manifest entry by source id, for a pack's base. */
  readonly bySourceId: ReadonlyMap<string, CivicManifestEntry>;
  /** The search space: the callable entries' source ids. */
  readonly callableIds: readonly string[];
  /** The router's configuration, from the CKAN server's address alone, which its search needs in order to return the CKAN
   *  entry. The process's environment is not read. */
  readonly configured: McpRegistryEnv;
  readonly counts: InventoryCounts;
  /** The carried list of CKAN portals. */
  readonly portals: PortalList;
  readonly provenance: ProvenanceFacts;
  /** `provenanceLine(provenance)`: the startup line, every describe_source and load_source result and the approval form
   *  carry it. */
  readonly provenanceLine: string;
}

/** The server a source runs on: its own when it is a server, its base when it is a pack. */
export function serverKindOf(catalog: Catalog, entry: CivicManifestEntry): ServerKind {
  return (entry.base ?? entry.sourceId) === catalog.router.CKAN_SERVER_SOURCE_ID ? 'ckan' : 'socrata';
}

/** A server's address. */
export function addressOf(catalog: Catalog, kind: ServerKind): URL {
  return kind === 'ckan' ? catalog.ckanServer : catalog.server;
}

/** Loads the inventory the settings name (the carried one by default) with the router build given (the pinned one
 *  by default), and builds the catalog. */
export function createCatalog(settings: Settings, build: RouterBuild = pinnedRouter()): Catalog {
  const info = readPackageInfo();
  const loaded = loadInventory(settings.inventoryPath ?? INVENTORY_PATH, build.module);
  // The carried file is checked against its sidecar; a file set with --inventory is marked instead.
  if (settings.inventoryPath === undefined) checkSidecar(loaded.hash);
  const server = new URL(settings.server ?? DEFAULT_SERVER);
  const ckanServer = new URL(settings.ckanServer ?? DEFAULT_CKAN_SERVER);
  const provenance: ProvenanceFacts = {
    inventoryId: loaded.inventory.id,
    inventoryVersion: loaded.inventory.version,
    inventoryHash: loaded.hash,
    inventoryIsDefault: settings.inventoryPath === undefined,
    routerVersion: build.version,
    routerFromSetting: build.path !== undefined,
    routerIsDefault: build.path === undefined && build.version === info.routerPin,
    serverAddress: server.href,
    serverIsDefault: server.href === new URL(DEFAULT_SERVER).href,
    ckanServerAddress: ckanServer.href,
    ckanServerIsDefault: ckanServer.href === new URL(DEFAULT_CKAN_SERVER).href,
  };
  const packs = loaded.callable.filter((e) => e.base !== undefined).length;
  return {
    info,
    loaded,
    router: build.module,
    server,
    ckanServer,
    byAlias: new Map(loaded.callable.map((e) => [e.alias, e])),
    bySourceId: new Map(loaded.manifest.map((e) => [e.sourceId, e])),
    callableIds: loaded.callable.map((e) => e.sourceId),
    configured: build.module.readMcpEnv({ CKAN_MCP_URL: ckanServer.href }),
    counts: { callable: loaded.callableCount, packs, notReached: loaded.manifest.length - loaded.callableCount },
    portals: loadPortals(),
    provenance,
    provenanceLine: provenanceLine(provenance),
  };
}

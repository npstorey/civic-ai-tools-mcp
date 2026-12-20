// What the tools stand on for the life of the process: the loaded inventory, the callable entries by alias,
// the derived counts, and the run's provenance line.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readMcpEnv, type CivicManifestEntry, type McpRegistryEnv } from '@typedstandards/civic-typed-router';
import { INVENTORY_PATH, loadInventory, type LoadedInventory } from './inventory.js';
import type { Settings } from './settings.js';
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

/** The version of the router build this process runs. */
export function readRouterVersion(): string {
  const pkg: unknown = createRequire(import.meta.url)(`${ROUTER_PACKAGE}/package.json`);
  if (!isRecord(pkg)) throw new Error(`${ROUTER_PACKAGE}/package.json: not an object`);
  return stringField(pkg, 'version', `${ROUTER_PACKAGE}/package.json`);
}

export interface Catalog {
  readonly info: PackageInfo;
  readonly loaded: LoadedInventory;
  /** The callable entries by alias. */
  readonly byAlias: ReadonlyMap<string, CivicManifestEntry>;
  /** Every manifest entry by source id, for a pack's base. */
  readonly bySourceId: ReadonlyMap<string, CivicManifestEntry>;
  /** The search space: the callable entries' source ids. */
  readonly callableIds: readonly string[];
  /** The router's configuration reading. The server address is a later phase's setting; none is read here. */
  readonly configured: McpRegistryEnv;
  readonly counts: InventoryCounts;
  readonly provenance: ProvenanceFacts;
  /** `provenanceLine(provenance)`: the startup line and every describe_source result end with it. */
  readonly provenanceLine: string;
}

/** Loads the inventory the settings name (the carried one by default) and builds the catalog. */
export function createCatalog(settings: Settings): Catalog {
  const info = readPackageInfo();
  const loaded = loadInventory(settings.inventoryPath ?? INVENTORY_PATH);
  const routerVersion = readRouterVersion();
  const provenance: ProvenanceFacts = {
    inventoryId: loaded.inventory.id,
    inventoryVersion: loaded.inventory.version,
    inventoryHash: loaded.hash,
    inventoryIsDefault: settings.inventoryPath === undefined,
    routerVersion,
    routerIsDefault: routerVersion === info.routerPin,
  };
  const packs = loaded.callable.filter((e) => e.base !== undefined).length;
  return {
    info,
    loaded,
    byAlias: new Map(loaded.callable.map((e) => [e.alias, e])),
    bySourceId: new Map(loaded.manifest.map((e) => [e.sourceId, e])),
    callableIds: loaded.callable.map((e) => e.sourceId),
    configured: readMcpEnv({}),
    counts: { callable: loaded.callableCount, packs, notReached: loaded.manifest.length - loaded.callableCount },
    provenance,
    provenanceLine: provenanceLine(provenance),
  };
}

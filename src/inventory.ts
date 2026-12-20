// The vendored inventory, the router built over it, and version 1's callable entries.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  canonicalJson,
  civicKinds,
  createCivicRouter,
  manifestFromInventory,
  sha256Hex,
  SOCRATA_ENTRY,
  type CivicManifestEntry,
  type CivicRouter,
  type InventoryDocument,
} from '@typedstandards/civic-typed-router';

/** The inventory file this package carries, beside `dist/`. */
export const INVENTORY_PATH: string = fileURLToPath(new URL('../inventory/civic-inventory.json', import.meta.url));

/** An inventory file loaded and built: what the four tools stand on. */
export interface LoadedInventory {
  readonly inventory: InventoryDocument;
  /** The router's canonical hash of the parsed file: `sha256Hex(canonicalJson(inventory))`. */
  readonly hash: string;
  readonly manifest: readonly CivicManifestEntry[];
  readonly router: CivicRouter;
  /** Version 1's callable entries: the Socrata server and every pack whose base it is. */
  readonly callable: readonly CivicManifestEntry[];
  readonly callableCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The document's outer shape, enough to hand it to the router. The router's loader checks every entry
 * in depth and throws `InventoryLoadError` naming the entry and field; this check does not repeat it.
 */
function isInventoryDocument(value: unknown): value is InventoryDocument {
  return (
    isRecord(value) &&
    typeof value.schema === 'string' &&
    typeof value.id === 'string' &&
    typeof value.version === 'string' &&
    Array.isArray(value.entries) &&
    value.entries.every(
      (entry: unknown) =>
        isRecord(entry) &&
        (entry.kind === 'server' || entry.kind === 'pack') &&
        typeof entry.id === 'string' &&
        typeof entry.alias === 'string' &&
        typeof entry.sourceId === 'string',
    )
  );
}

/** Parses an inventory file's text; throws when it is not an inventory document. */
export function parseInventory(text: string): InventoryDocument {
  const value: unknown = JSON.parse(text);
  if (!isInventoryDocument(value)) {
    throw new Error('not an inventory document: expected schema, id, version and entries of kind server or pack');
  }
  return value;
}

/** Callable in version 1: the Socrata server itself, or a pack over it. A held entry is not callable. */
function isCallable(entry: CivicManifestEntry): boolean {
  if (entry.held !== undefined) return false;
  return entry.sourceId === SOCRATA_ENTRY.sourceId || entry.base === SOCRATA_ENTRY.sourceId;
}

/** Loads an inventory file, hashes it, and builds the manifest, the router and the callable entries. */
export function loadInventory(path: string = INVENTORY_PATH): LoadedInventory {
  const inventory = parseInventory(readFileSync(path, 'utf8'));
  const hash = sha256Hex(canonicalJson(inventory));
  const manifest: readonly CivicManifestEntry[] = manifestFromInventory(inventory, civicKinds());
  const router = createCivicRouter(manifest);
  const callable = manifest.filter(isCallable);
  return { inventory, hash, manifest, router, callable, callableCount: callable.length };
}

// The vendored inventory, the router built over it, and the callable entries.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CivicManifestEntry, CivicRouter, InventoryDocument } from '@typedstandards/civic-typed-router';
import { offeredCkanEntry } from './ckan.js';
import { pinnedRouter, type RouterModule } from './router.js';
import { SETTINGS } from './words.js';

/** The inventory file this package carries, beside `dist/`. */
export const INVENTORY_PATH: string = fileURLToPath(new URL('../inventory/civic-inventory.json', import.meta.url));

/** The sidecar beside the carried file: the canonical hash it states, as the hub's tag writes it. */
export const SIDECAR_PATH: string = `${INVENTORY_PATH}.sha256`;

/** The sidecar as the package names it, for the refusal's words. */
const SIDECAR_NAME = 'inventory/civic-inventory.json.sha256';

/** A carried inventory file whose canonical hash is not the one its sidecar states, or whose sidecar cannot be read. */
export class SidecarError extends Error {
  override readonly name = 'SidecarError';
}

/** Checks the carried inventory's canonical hash against its sidecar; throws a `SidecarError` with the refusal's one
 *  line when the sidecar cannot be read or states another hash. */
export function checkSidecar(hash: string, sidecar: string = SIDECAR_PATH): void {
  let stated: string;
  try {
    stated = readFileSync(sidecar, 'utf8').trim();
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : 'unknown error';
    throw new SidecarError(SETTINGS.sidecarUnreadable(SIDECAR_NAME, code));
  }
  if (stated !== hash) throw new SidecarError(SETTINGS.sidecarMismatch(SIDECAR_NAME, hash, oneLine(stated)));
}

/** A sidecar's text, cut to one line and to the length of a hash, for the refusal's words. */
export function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ');
  return line.length > 64 ? `${line.slice(0, 64)}…` : line;
}

/** An inventory file loaded and built: what the four tools stand on. */
export interface LoadedInventory {
  readonly inventory: InventoryDocument;
  /** The router's canonical hash of the parsed file: `sha256Hex(canonicalJson(inventory))`. */
  readonly hash: string;
  /** Every entry; the CKAN server's as this package offers it (src/ckan.ts). */
  readonly manifest: readonly CivicManifestEntry[];
  readonly router: CivicRouter;
  /** The callable entries: the Socrata server, every pack whose base it is, and the CKAN server. */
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

/** Callable: the Socrata server, a pack over it, or the CKAN server. A held entry is not callable. */
function isCallable(entry: CivicManifestEntry, socrata: string, ckan: string): boolean {
  if (entry.held !== undefined) return false;
  return entry.sourceId === socrata || entry.base === socrata || entry.sourceId === ckan;
}

/** Loads an inventory file, hashes it, and builds the manifest, the router and the callable entries, with the
 *  router build given (the pinned one by default). */
export function loadInventory(path: string = INVENTORY_PATH, r: RouterModule = pinnedRouter().module): LoadedInventory {
  const inventory = parseInventory(readFileSync(path, 'utf8'));
  const hash = r.sha256Hex(r.canonicalJson(inventory));
  const manifest: readonly CivicManifestEntry[] = r
    .manifestFromInventory(inventory, r.civicKinds())
    .map((e) => (e.sourceId === r.CKAN_SERVER_SOURCE_ID ? offeredCkanEntry(e) : e));
  const router = r.createCivicRouter(manifest);
  const callable = manifest.filter((e) => isCallable(e, r.SOCRATA_ENTRY.sourceId, r.CKAN_SERVER_SOURCE_ID));
  return { inventory, hash, manifest, router, callable, callableCount: callable.length };
}

// The vendored inventory, the router built over it, and version 1's callable entries.
import { fileURLToPath } from 'node:url';
import type { CivicManifestEntry, CivicRouter, InventoryDocument } from '@typedstandards/civic-typed-router';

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

export function loadInventory(_path: string = INVENTORY_PATH): LoadedInventory {
  throw new Error('loadInventory: not implemented');
}

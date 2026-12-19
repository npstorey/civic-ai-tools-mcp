// P0 spike. The router over the vendored inventory: search space, entries, tool views, name resolution.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as router from '@typedstandards/civic-typed-router';

const require = createRequire(import.meta.url);
export const ROUTER_VERSION: string = require('@typedstandards/civic-typed-router/package.json').version;

const here = path.dirname(fileURLToPath(import.meta.url));
export const INVENTORY_PATH = path.resolve(here, '..', 'inventory', 'civic-inventory.json');

const raw = fs.readFileSync(INVENTORY_PATH, 'utf8');
export const inventory = JSON.parse(raw);
export const INVENTORY_HASH: string = router.sha256Hex(router.canonicalJson(inventory)) as unknown as string;
export const INVENTORY_ID = 'civic';
export const INVENTORY_VERSION: string = inventory.version;

export const manifest: any[] = router.manifestFromInventory(inventory, router.civicKinds()) as any[];
export const civic: any = router.createCivicRouter(manifest as any);

/** Version 1's callable entries: the Socrata server and every pack over it. */
export const callable: any[] = manifest.filter((e) => e.sourceId === 'socrata' || e.base === 'socrata');
export const callableIds: string[] = callable.map((e) => e.sourceId);

const invByAlias = new Map<string, any>(inventory.entries.map((e: any) => [e.alias, e]));
export const byAlias = new Map<string, any>(callable.map((e) => [e.alias, e]));
export const invEntry = (alias: string) => invByAlias.get(alias);

/** The router's configuration reading: only the Socrata address matters here. */
export function configuredFor(serverUrl: string): any {
  return router.readMcpEnv({ SOCRATA_MCP_URL: serverUrl } as any);
}

/** The pins a load is held to: a pack's own; for the server entry, the first pack's (all 92 name the same base). */
export function pinsFor(alias: string): any[] {
  const own = invEntry(alias)?.basePins;
  if (own) return own;
  return inventory.entries.find((e: any) => e.kind === 'pack' && e.basePins)?.basePins ?? [];
}

/** The entry's tools in the aliased view (exposed names `<alias>__<tool>`). */
export function toolsOf(entry: any): any[] {
  return [...router.entryToolsInView(entry, civic.aliasedView)] as any[];
}

export function guidanceFor(entry: any, text: string): string {
  return router.aliasedGuidance(civic.dispatchMap, entry.sourceId, text);
}

export const checkBasePins = router.checkBasePins;
export const SOCRATA_SKILL_FALLBACK: string = (router as any).SOCRATA_SKILL_FALLBACK;

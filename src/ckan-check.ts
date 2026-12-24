// The check of the CKAN server at first contact, before any call. The inventory states no pins for it, so it is held to
// what this package offers of it.
import type { ObservedBase } from '@typedstandards/civic-typed-router';
import { CKAN } from './words.js';

/** The name the CKAN server reports at the handshake. */
export const CKAN_SERVER_NAME = 'ckan-mcp-server';

/** The check: `undefined` when the server passes, else the sentence naming the differences. */
export function ckanServerRefusal(host: string, observed: ObservedBase): string | undefined {
  const differences: string[] = [];
  if (observed.serverName !== CKAN_SERVER_NAME) differences.push(CKAN.otherName(observed.serverName, CKAN_SERVER_NAME));
  return differences.length === 0 ? undefined : CKAN.serverDiffers(host, differences);
}

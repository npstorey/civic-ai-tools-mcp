// The check of the CKAN server at first contact, before any call. The inventory states no pins for it, so it is held to
// what this package offers of it: its name, the seven tools, and for each tool that it takes every argument this package
// offers, of the types and enum values offered, and requires none that this package does not. What the server adds or
// words in another way passes. The withheld argument (src/ckan.ts) is not compared.
import type { CivicManifestEntry, ObservedBase } from '@typedstandards/civic-typed-router';
import { WITHHELD_ARGUMENT } from './ckan.js';
import { isRecord, objectParts, readable, takes, UnreadableSchema } from './schema.js';
import { CKAN } from './words.js';

/** The name the CKAN server reports at the handshake. */
export const CKAN_SERVER_NAME = 'ckan-mcp-server';

/** The check: `undefined` when the server passes, else the sentence naming every difference. */
export function ckanServerRefusal(host: string, entry: CivicManifestEntry, observed: ObservedBase): string | undefined {
  const differences: string[] = [];
  if (observed.serverName !== CKAN_SERVER_NAME) differences.push(CKAN.otherName(observed.serverName, CKAN_SERVER_NAME));
  const listed: readonly unknown[] = observed.tools;
  for (const { function: offered } of entry.tools) {
    const found = listed.filter((t) => isRecord(t) && t.name === offered.name);
    if (found.length === 0) differences.push(CKAN.noTool(offered.name));
    for (const t of found) differences.push(...toolDifferences(offered.name, offered.parameters, isRecord(t) ? t.inputSchema : undefined));
  }
  return differences.length === 0 ? undefined : CKAN.serverDiffers(host, differences);
}

/** What the server's `schema` for a tool does not take of `offered`, one phrase each. */
function toolDifferences(tool: string, offered: unknown, schema: unknown): string[] {
  const differences: string[] = [];
  try {
    readable(offered);
    readable(schema);
    if (schema.type !== 'object' || ['anyOf', 'oneOf', 'enum', 'const'].some((k) => Object.hasOwn(schema, k))) throw new UnreadableSchema();
    const ours = objectParts(offered);
    const theirs = objectParts(schema);
    for (const [argument, type] of Object.entries(ours.properties)) {
      if (argument === WITHHELD_ARGUMENT) continue;
      if (!Object.hasOwn(theirs.properties, argument)) differences.push(CKAN.noArgument(tool, argument));
      else {
        try {
          if (!takes(theirs.properties[argument], type)) differences.push(CKAN.takesLess(tool, argument));
        } catch (err) {
          if (!(err instanceof UnreadableSchema)) throw err;
          differences.push(CKAN.unreadArgument(tool, argument));
        }
      }
    }
    for (const argument of theirs.required) if (!ours.required.includes(argument)) differences.push(CKAN.requires(tool, String(argument)));
  } catch (err) {
    if (!(err instanceof UnreadableSchema)) throw err;
    differences.push(CKAN.unreadTool(tool));
  }
  return differences;
}

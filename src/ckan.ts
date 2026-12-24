// What this package offers of the CKAN server: the inventory's CKAN entry, less one argument; and what a call may carry.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { isOneReadStatement } from './ckan-sql.js';
import { isRecord } from './schema.js';
import { CKAN } from './words.js';

/** The argument this package leaves out: with it, `ckan_list_resources` asks another portal than the one the call names. */
export const WITHHELD_ARGUMENT = 'check_source_portal';

/** The tool whose `sql` is held to one statement that writes nothing (src/ckan-sql.ts). */
const SQL_TOOL = 'ckan_datastore_search_sql';

/** The refusal of a CKAN call before anything is sent; `undefined` when it may be sent. An argument the schema does not
 *  have is not refused here, as for a Socrata call: the server answers for it. */
export function ckanCallRefusal(tool: string, args: Readonly<Record<string, unknown>>): string | undefined {
  if (Object.hasOwn(args, WITHHELD_ARGUMENT)) return CKAN.withheldArgument(WITHHELD_ARGUMENT);
  if (tool === SQL_TOOL && !isOneReadStatement(args.sql)) return CKAN.sqlRefused;
  return undefined;
}

type Tool = CivicManifestEntry['tools'][number];

function withoutWithheld(tool: Tool): Tool {
  const { description, parameters } = tool.function;
  const properties: unknown = isRecord(parameters) ? parameters.properties : undefined;
  if (!isRecord(properties) || !Object.hasOwn(properties, WITHHELD_ARGUMENT)) return tool;
  const { [WITHHELD_ARGUMENT]: _, ...offered } = properties;
  return {
    ...tool,
    function: {
      ...tool.function,
      // A paragraph that explains the argument goes with it.
      ...(description === undefined
        ? {}
        : { description: description.split('\n\n').filter((paragraph) => !paragraph.includes(WITHHELD_ARGUMENT)).join('\n\n') }),
      parameters: { ...parameters, properties: offered },
    },
  };
}

/** The CKAN entry as this package offers it: its tools without the withheld argument, in their schemas and their words. */
export function offeredCkanEntry(entry: CivicManifestEntry): CivicManifestEntry {
  return { ...entry, tools: entry.tools.map(withoutWithheld) };
}

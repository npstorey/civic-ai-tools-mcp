// What this package offers of the CKAN server: the inventory's CKAN entry, less one argument.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';

/** The argument this package leaves out: with it, `ckan_list_resources` asks another portal than the one the call names. */
export const WITHHELD_ARGUMENT = 'check_source_portal';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

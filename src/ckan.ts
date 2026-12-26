// What this package offers of the CKAN server: the inventory's CKAN entry, less one argument; and what a call may carry.
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { sqlProblem } from './ckan-sql.js';
import { isRecord } from './schema.js';
import { CKAN } from './words.js';

/** The argument this package leaves out: with it, `ckan_list_resources` asks another portal than the one the call names. */
export const WITHHELD_ARGUMENT = 'check_source_portal';

/** The tool whose `sql` is held to one SELECT or WITH statement, with no INSERT, UPDATE, DELETE, MERGE or
 *  INTO outside quotes (src/ckan-sql.ts). */
const SQL_TOOL = 'ckan_datastore_search_sql';

/** Where a tool's JSON answer holds its rows (server version 0.4.146). Status has none. */
export interface RowShape {
  readonly key: string;
  /** What the rows are, in a sentence. */
  readonly unit: 'datasets' | 'resources' | 'rows';
  /** How to get the rest: a sentence. */
  readonly next: string;
}
const ROWS: ReadonlyMap<string, RowShape> = new Map<string, RowShape>([
  ['ckan_package_search', { key: 'results', unit: 'datasets', next: CKAN.next.packageSearch }],
  ['ckan_find_relevant_datasets', { key: 'results', unit: 'datasets', next: CKAN.next.relevantDatasets }],
  ['ckan_package_show', { key: 'resources', unit: 'resources', next: CKAN.next.packageShow }],
  ['ckan_list_resources', { key: 'resources', unit: 'resources', next: CKAN.next.listResources }],
  ['ckan_datastore_search', { key: 'records', unit: 'rows', next: CKAN.next.datastoreSearch }],
  [SQL_TOOL, { key: 'records', unit: 'rows', next: CKAN.next.datastoreSql }],
]);
export const ckanRows = (tool: string): RowShape | undefined => ROWS.get(tool);

/** What to say of an answer that the CKAN server cut itself, which it marks with `_truncated` and, for the list it cut
 *  last, `_original_count`; `undefined` when it cut nothing. When rows are left, they are what it cut. */
export function serverCutSentence(text: string, shape: RowShape): string | undefined {
  if (!text.includes('"_truncated"')) return undefined;
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(answer) || answer._truncated !== true) return undefined;
  const rows = answer[shape.key];
  const total = answer._original_count;
  const counted = Array.isArray(rows) && rows.length > 0 && typeof total === 'number';
  return counted ? CKAN.serverCutRows(rows.length, total, shape) : CKAN.serverCut(shape);
}

/** The refusal of a CKAN call before anything is sent; `undefined` when it may be sent. An argument the schema does not
 *  have is not refused here, as for a Socrata call: the server answers for it. */
export function ckanCallRefusal(tool: string, args: Readonly<Record<string, unknown>>): string | undefined {
  if (Object.hasOwn(args, WITHHELD_ARGUMENT)) return CKAN.withheldArgument(WITHHELD_ARGUMENT);
  const problem = tool === SQL_TOOL ? sqlProblem(args.sql) : undefined;
  return problem === undefined ? undefined : CKAN.sqlRefused[problem];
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

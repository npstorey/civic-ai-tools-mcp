// Every model-facing and person-facing string of the package. Counts arrive as arguments, derived from the
// inventory file; no string here holds a number (test/words.test.ts).

/** Counts derived from the loaded inventory. */
export interface InventoryCounts {
  /** Entries this server can call: the Socrata server and its portal packs. */
  readonly callable: number;
  /** Of those, the portal packs. */
  readonly packs: number;
  /** Entries this server does not reach. */
  readonly notReached: number;
}

/** The inventory's entries this version does not call. */
export const notCallable = (c: InventoryCounts): string =>
  `The inventory's other ${c.notReached} entries are not callable in this version, and find_source does not return them.`;

/** The one sentence that names the directory, a separate list not in the inventory file: its servers are not reached. */
export const DIRECTORY_NOT_REACHED =
  'The servers in the civic-ai-tools directory, a separate list that is not part of the inventory, are not reached by this server.';

export const FIND_TOOL = {
  title: 'Find a civic data source',
  description: (c: InventoryCounts, top: number): string =>
    `Search the civic-ai-tools inventory of civic data sources for the ones this server can call: ${c.callable} inventory entries, the Socrata server and ${c.packs} portal packs over it, each pack fixed to one Socrata portal. ` +
    `The search reads each entry's name and description, which name a portal, its place and the kinds of records it publishes, not single datasets: words for one dataset find the portals that may hold it. ` +
    `Returns up to ${top} entries, best match first, each with its alias, name and one line. ` +
    `Reads only the inventory file this server carries, and contacts no source. ` +
    `${notCallable(c)} ${DIRECTORY_NOT_REACHED}`,
  query: 'A place and the kind of records wanted, in a few words.',
} as const;

export const DESCRIBE_TOOL = {
  title: 'Describe a civic data source',
  description:
    `Describe one entry of the civic-ai-tools inventory by the alias find_source returned: its name, publisher, what it covers, freshness, place, where it runs, who receives a call's arguments and what each states about logging, and its tool names. ` +
    `Ends with the inventory's id, version and canonical hash and the router's version. Reads only the inventory file this server carries, and contacts no source.`,
  alias: 'An alias from a find_source result.',
} as const;

export const FIND_RESULT = {
  found: (lines: readonly string[]): string =>
    `Found ${lines.length} inventory ${lines.length === 1 ? 'entry' : 'entries'}, best match first. Call describe_source with an alias for its facts.\n${lines.join('\n')}`,
  line: (alias: string, name: string, oneLine: string): string => `- ${alias}: ${name}. ${oneLine}`,
  none:
    'No inventory entry this server can call matched that search. The search reads entry names and descriptions, which name portals, places and kinds of records, not single datasets: try a place or a kind of record.',
} as const;

export const DESCRIBE_RESULT = {
  unknownAlias:
    'No inventory entry this server can call has that alias, so there is nothing to describe. Call find_source to get an alias.',
  name: (name: string, alias: string): string => `Name: ${name} (alias ${alias}).`,
  publisher: (publisher: string): string => `Publisher: ${publisher}.`,
  publisherInDescription:
    'Publisher: not a field of this entry; the description on the next line names who publishes the data.',
  covers: (description: string): string => `What it covers: ${description}`,
  freshness: (freshness: string): string => `Freshness: ${freshness}`,
  place: (names: readonly string[], country: string, level: string): string =>
    names.length > 0
      ? `Place: ${names.join(', ')} (country ${country}, level ${level}).`
      : `Place: no place named (country ${country}, level ${level}).`,
  placeNotStated: 'Place: not stated in the inventory.',
  runsServer: (host: string): string =>
    `Where it runs: a remote Socrata MCP server at ${host}, the address this package is set to reach. It sends each query on to the Socrata portal the query names.`,
  runsPack: (baseName: string, baseAlias: string, host: string, portal: string, dataset: string | undefined): string =>
    `Where it runs: through ${baseName} (alias ${baseAlias}), a remote server at ${host}, the address this package is set to reach, which sends each query on to the portal ${portal}` +
    (dataset === undefined ? '.' : `, reading its one dataset ${dataset}.`),
  runsNotStated: 'Where it runs: not stated in the inventory.',
  receivers: (lines: readonly string[]): string =>
    `Who receives a call's arguments, in the order the data flows:\n${lines.map((l) => `- ${l}`).join('\n')}`,
  receiversNotStated: "Who receives a call's arguments: not stated in the inventory.",
  serverOperator:
    'The operator of the Socrata MCP server. The inventory states no logging facts for it; it leaves them to that operator\'s own statement.',
  portalOperator: (portal: string | undefined): string =>
    `The operator of ${portal === undefined ? 'the portal each query names' : `the portal ${portal}`}. The inventory states no logging facts for it; it leaves them to that operator's own statement.`,
  otherRole: (role: string): string =>
    `A holder the inventory names by its role, "${role}". The inventory states no logging facts for it; it leaves them to that holder's own statement.`,
  statedHolder: (holder: string, keeps: string, retention: string | undefined, readOn: string, url: string): string =>
    `${holder}. Its statement, read ${readOn}, says it keeps ${keeps}${retention === undefined ? '' : `, for ${retention}`} (${url}).`,
  keeps: {
    none: 'nothing',
    metadata: 'metadata about a request (addresses, times, sizes)',
    content: "a request's content",
    'not-stated': 'nothing stated either way',
  },
  tools: (names: readonly string[]): string => `Tool names it offers: ${names.join(', ')}.`,
} as const;

/** Facts for the provenance line, one per setting. */
export interface ProvenanceFacts {
  readonly inventoryId: string;
  readonly inventoryVersion: string;
  readonly inventoryHash: string;
  readonly inventoryIsDefault: boolean;
  readonly routerVersion: string;
  /** Set when the router was loaded with --router. */
  readonly routerFromSetting: boolean;
  readonly routerIsDefault: boolean;
  readonly serverAddress: string;
  readonly serverIsDefault: boolean;
}

export const NOT_DEFAULT_INVENTORY = "[not the release's default: an inventory file set with --inventory]";
export const NOT_DEFAULT_ROUTER = "[not the release's default router]";
export const NOT_DEFAULT_ROUTER_SET = "[not the release's default: a router build set with --router]";
export const NOT_DEFAULT_SERVER = "[not the release's default: a server address set with --server]";

/** The run's provenance: the startup line on stderr and the last line of every describe_source result. */
export function provenanceLine(p: ProvenanceFacts): string {
  const inventoryMark = p.inventoryIsDefault ? '' : ` ${NOT_DEFAULT_INVENTORY}`;
  const routerMark = p.routerIsDefault ? '' : ` ${p.routerFromSetting ? NOT_DEFAULT_ROUTER_SET : NOT_DEFAULT_ROUTER}`;
  const serverMark = p.serverIsDefault ? '' : ` ${NOT_DEFAULT_SERVER}`;
  return (
    `Inventory ${p.inventoryId} ${p.inventoryVersion} (canonical hash ${p.inventoryHash})${inventoryMark}; ` +
    `router ${p.routerVersion}${routerMark}; ` +
    `Socrata server ${p.serverAddress}${serverMark}.`
  );
}

export const SETTINGS = {
  usage:
    'Usage: civic-ai-tools-mcp [--inventory <path to an inventory file>] [--server <address of a Socrata MCP server>] [--router <path to a router build>]',
  missingValue: (flag: string): string => `The setting ${flag} needs a value.`,
  unknown: (arg: string): string => `Unknown setting: ${arg}.`,
  repeated: (flag: string): string => `The setting ${flag} is given more than once.`,
  inventoryFailed: (reason: string): string => `The inventory file could not be loaded: ${reason}`,
  routerFailed: (reason: string): string => `The router build set with --router could not be loaded: ${reason}`,
  serverNotAddress: 'The setting --server needs a full address, such as https://example.org/mcp.',
  serverScheme: 'The setting --server needs an https address; an http address is accepted only for this machine (localhost).',
  serverCredential: 'The setting --server takes no user name or password in its address: this version reads no credential.',
} as const;

/** The client's sentences for a call that has no result. Each says what was and was not sent. */
export const CLIENT = {
  timeLimit: (seconds: number): string =>
    `The Socrata server sent no answer within ${seconds} seconds, so this client stopped the call; it was not sent again. Try a smaller request, or try later.`,
  busy: (retryAfterSeconds: number | undefined): string =>
    'The Socrata server asked for fewer requests (it answered "too many requests"), so the call has no result, and this client did not send it again.' +
    (retryAfterSeconds === undefined
      ? ' The server gave no time to wait before the next request.'
      : ` The server asked that the next request wait ${retryAfterSeconds} ${retryAfterSeconds === 1 ? 'second' : 'seconds'}.`),
  budget: (max: number): string => `This run's limit of ${max} requests to the Socrata server is reached, so the call was not sent.`,
  closed: 'This server is ending its connection to the Socrata server, so the call was not sent.',
  http: (status: number): string => `The Socrata server answered with HTTP status ${status}, so the call has no result; it was not sent again.`,
  unreachable: 'The Socrata server could not be reached, so the call has no result; it was not sent again.',
} as const;

/** call_tool's sentences. Each refusal says that nothing was sent. */
export const CALL = {
  notAName: 'call_tool needs "name", the full name of a loaded source\'s tool as load_source listed it, so nothing was sent.',
  unknownName:
    'No source this server can call has a tool by that name, so nothing was sent. Call a tool by the full name load_source listed for it (<alias>__<tool>).',
  ambiguous: (candidates: readonly string[]): string =>
    `More than one source has a tool by that name, so nothing was sent. Call it by its full name: ${candidates.join(' or ')}.`,
  fullName: (exposed: string): string => `call_tool takes a tool's full name, so nothing was sent. Call it as ${exposed}.`,
  notLoaded: (alias: string): string =>
    `${alias} is not loaded, so nothing was sent. Call load_source with "${alias}" first: it asks the person before anything is sent to the source.`,
  packRefused: (portal: string, dataset: string | undefined): string =>
    `This call names a portal, dataset or identifier outside what its source reads, so it was not sent. The source reads only the portal ${portal}` +
    (dataset === undefined ? '.' : `, and in it only the dataset ${dataset}.`),
  fetchForms: (portal: string): string =>
    `A fetch identifier names the portal: dataset:${portal}:<dataset id>, or record:${portal}:<dataset id>:<row id>.`,
  pinsDiffer: (host: string, differences: readonly string[]): string =>
    `The Socrata server at ${host} differs from the server this source was checked against, so the call was not sent. Differences: ${differences.join('; ')}.`,
  pinDifference: (member: string, pinned: string, observed: string | undefined): string =>
    `${member} is ${observed === undefined ? 'not stated by the server' : `"${observed}" at the server`}, pinned "${pinned}"`,
  noPins: 'This source states no pins to check its server against, so the call was not sent.',
  cutRows: (kept: number, total: number, limit: string): string =>
    `This result was cut to its first ${kept} of ${total} rows, to stay within ${limit} characters. The fields beside the rows are the server's, for the whole answer. For more rows, ask for fewer columns, or page with offset.`,
  cutCharacters: (limit: string): string =>
    `This result was cut at ${limit} characters, so it ends mid-way and is not complete. Ask for fewer rows or fewer columns.`,
} as const;

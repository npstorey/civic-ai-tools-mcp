#!/usr/bin/env node
// The stdio server: the four tools (find_source, describe_source, load_source, call_tool) over the inventory this
// package carries. The tool list is fixed: loads and calls never change it.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer, fromJsonSchema, type CallToolResult } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { allowedLines, Approvals, EMPTY_ALLOW, resolveAllow, type AllowList, type ApprovalOptions } from './approval.js';
import { callTool, RESULT_CUT_CHARS } from './call.js';
import { addressOf, createCatalog, type Catalog } from './catalog.js';
import { endSessionOnExit, ServerClient } from './client.js';
import { describeSource } from './describe.js';
import { SidecarError } from './inventory.js';
import { FIND_TOP, findSources } from './find.js';
import { PORTAL_TOP, PortalListError } from './portals.js';
import { loadSource, type LoadContext } from './load.js';
import { byteSize, logConnection, logStartup, logTool } from './log.js';
import { loadRouterBuild, pinnedRouter, type RouterBuild } from './router.js';
import { parseSettings, SettingsError, type Settings } from './settings.js';
import type { ServerKind } from './servers.js';
import { SourceState } from './state.js';
import { HOSTED_CKAN_STATEMENT, HOSTED_STATEMENT } from './statement.js';
import { CALL_TOOL, DESCRIBE_TOOL, FIND_TOOL, LOAD_TOOL, SETTINGS } from './words.js';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

/** load_source and call_tool reach a server outside this process, after the person's approval. */
const REACHES_OUT = { readOnlyHint: false, destructiveHint: false, openWorldHint: true } as const;

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

/** What every connection's server instance stands on, once per process: the catalog, the loaded sources, one client
 *  for each server and the approvals. */
export type Runtime = LoadContext;

export interface RuntimeOptions extends ApprovalOptions {
  /** The client to the Socrata server; one to `catalog.server` by default, which sends nothing until it is used. */
  readonly client?: LoadContext['clients']['socrata'];
  /** The client to the CKAN server; one to `catalog.ckanServer` by default, which sends nothing until it is used. */
  readonly ckanClient?: LoadContext['clients']['ckan'];
  readonly allow?: AllowList;
}

/** The client to one server, at the address the catalog holds. It opens its connection at the first call that needs it. */
function clientTo(catalog: Catalog, kind: ServerKind): ServerClient {
  return new ServerClient({ kind, endpoint: addressOf(catalog, kind), name: catalog.info.name, version: catalog.info.version });
}

export function createRuntime(catalog: Catalog, options: RuntimeOptions = {}): Runtime {
  const clients = { socrata: options.client ?? clientTo(catalog, 'socrata'), ckan: options.ckanClient ?? clientTo(catalog, 'ckan') };
  const approvals = new Approvals(options.allow ?? EMPTY_ALLOW, {
    ...(options.boundMs === undefined ? {} : { boundMs: options.boundMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    statements: {
      socrata: 'statement' in options ? options.statement : HOSTED_STATEMENT,
      ckan: 'ckanStatement' in options ? options.ckanStatement : HOSTED_CKAN_STATEMENT,
    },
  });
  return { catalog, state: new SourceState(), clients, approvals };
}

/** One server instance, for one connection, over the process's runtime. */
export function createServer(runtime: Runtime, connection: number): McpServer {
  const { catalog } = runtime;
  // The SDK's 2025-era input-required shim is off: on that era the approval asks within the call (src/approval.ts).
  const server = new McpServer(
    { name: catalog.info.name, version: catalog.info.version },
    { capabilities: { tools: { listChanged: false } }, inputRequired: { legacyShim: false } },
  );
  logConnection({ connection });

  server.registerTool(
    'find_source',
    {
      title: FIND_TOOL.title,
      description: FIND_TOOL.description(catalog.counts, FIND_TOP, PORTAL_TOP),
      inputSchema: fromJsonSchema<{ query: string }>({
        type: 'object',
        properties: { query: { type: 'string', description: FIND_TOOL.query } },
        required: ['query'],
        additionalProperties: false,
      }),
      annotations: READ_ONLY,
    },
    (args) => {
      const out = findSources(catalog, args.query);
      logTool('find_source', { connection, argBytes: byteSize(args), hits: out.hits, portals: out.portals, resultBytes: byteSize(out.text) });
      return text(out.text);
    },
  );

  server.registerTool(
    'describe_source',
    {
      title: DESCRIBE_TOOL.title,
      description: DESCRIBE_TOOL.description,
      inputSchema: fromJsonSchema<{ alias: string }>({
        type: 'object',
        properties: { alias: { type: 'string', description: DESCRIBE_TOOL.alias } },
        required: ['alias'],
        additionalProperties: false,
      }),
      annotations: READ_ONLY,
    },
    (args) => {
      const out = describeSource(catalog, args.alias);
      logTool('describe_source', { connection, argBytes: byteSize(args), found: out.found, resultBytes: byteSize(out.text) });
      return text(out.text);
    },
  );

  server.registerTool(
    'load_source',
    {
      title: LOAD_TOOL.title,
      description: LOAD_TOOL.description,
      inputSchema: fromJsonSchema<{ alias: string }>({
        type: 'object',
        properties: { alias: { type: 'string', description: LOAD_TOOL.alias } },
        required: ['alias'],
        additionalProperties: false,
      }),
      annotations: REACHES_OUT,
    },
    (args, ctx) => loadSource(runtime, args.alias, { legacyCapabilities: () => server.server.getClientCapabilities() }, ctx),
  );

  server.registerTool(
    'call_tool',
    {
      title: CALL_TOOL.title,
      description: CALL_TOOL.description(RESULT_CUT_CHARS.toLocaleString('en-US')),
      inputSchema: fromJsonSchema<{ name: string; arguments?: Record<string, unknown> }>({
        type: 'object',
        properties: {
          name: { type: 'string', description: CALL_TOOL.name },
          arguments: { type: 'object', description: CALL_TOOL.arguments, additionalProperties: true },
        },
        required: ['name'],
        additionalProperties: false,
      }),
      annotations: REACHES_OUT,
    },
    async (args) => (await callTool(runtime, args.name, args.arguments)) as CallToolResult,
  );

  return server;
}

/** The stdio entry: read the settings, load the router build, the inventory and the portal list, write the startup line, serve. */
export async function main(argv: readonly string[]): Promise<void> {
  let settings: Settings;
  let build: RouterBuild;
  let catalog: Catalog;
  let allow: AllowList;
  try {
    settings = parseSettings(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    build = settings.routerPath === undefined ? pinnedRouter() : await loadRouterBuild(settings.routerPath);
  } catch (err) {
    process.stderr.write(`${SETTINGS.routerFailed(err instanceof Error ? err.message : String(err))}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    catalog = createCatalog(settings, build);
  } catch (err) {
    const own = err instanceof SettingsError || err instanceof SidecarError || err instanceof PortalListError;
    const message = own ? err.message : SETTINGS.inventoryFailed(err instanceof Error ? err.message : String(err));
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
    return;
  }
  try {
    allow = resolveAllow(settings.allow, catalog);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
    return;
  }
  logStartup(catalog.provenanceLine, SETTINGS.allowed(allowedLines(allow)));
  // The process's clients, one for each server: each opens its connection at the first call that needs it, never here,
  // and ends its session when the process ends.
  const client = clientTo(catalog, 'socrata');
  const ckanClient = clientTo(catalog, 'ckan');
  endSessionOnExit([client, ckanClient]);
  const runtime = createRuntime(catalog, { client, ckanClient, allow });
  let connections = 0;
  serveStdio(() => createServer(runtime, (connections += 1)));
}

function isEntryPoint(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) void main(process.argv.slice(2));

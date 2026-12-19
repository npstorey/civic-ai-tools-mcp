#!/usr/bin/env node
// P0 spike: a throwaway prototype of the one-MCP server's four tools over stdio (SDK v2). Not the product.
import crypto from 'node:crypto';
import { McpServer, fromJsonSchema, inputRequired, inputResponse, CLIENT_CAPABILITIES_META_KEY } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
  ROUTER_VERSION, INVENTORY_ID, INVENTORY_VERSION, INVENTORY_HASH, callable, callableIds, byAlias, invEntry,
  configuredFor, pinsFor, toolsOf, guidanceFor, civic,
} from './catalog.js';
import { SocrataConnection, DEFAULT_SERVER, CLIENT_INFO } from './socrata-client.js';
import { log, bytes } from './log.js';

// ---------- configuration ----------
const argv = process.argv.slice(2);
const opt = (name: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[++i]);
    else if (argv[i].startsWith(name + '=')) out.push(argv[i].slice(name.length + 1));
  }
  return out;
};
const SERVER = opt('--server')[0] ?? DEFAULT_SERVER;
const ALLOW = opt('--allow').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
const REQUIRE_INTERACTION = argv.includes('--require-interaction');
const LEGACY_DIRECT = argv.includes('--legacy-elicit-direct');
// --form choice: the first form (one required three-way field). Default: Accept allows this source, Decline allows nothing,
// and an optional checkbox (default unchecked) widens the approval to every source on the server.
function decisionOf(action: string | undefined, content: any): 'allow-source' | 'allow-server' | 'deny' | undefined {
  if (action !== 'accept') return undefined;
  if (content && typeof content.decision === 'string') return content.decision;
  if (FORM_CHOICE) return undefined;
  return content?.allServer === true ? 'allow-server' : 'allow-source';
}
const FORM_CHOICE = argv.includes('--form=choice') || argv.join(' ').includes('--form choice');
const APPROVAL_BOUND_MS = Number(opt('--approval-ms')[0] ?? 60_000);
const configured = configuredFor(SERVER);
const SERVER_MARK = SERVER === DEFAULT_SERVER ? 'default' : 'NOT the release default';

const RUN_LINE = `Inventory ${INVENTORY_ID} ${INVENTORY_VERSION} (canonical hash ${INVENTORY_HASH}); router ${ROUTER_VERSION}; Socrata server ${SERVER} (${SERVER_MARK}).`;

// ---------- state for the life of the process ----------
const approvedSources = new Set<string>(ALLOW.filter((a) => !a.startsWith('server:')));
const approvedServers = new Set<string>(ALLOW.filter((a) => a.startsWith('server:')).map((a) => a.slice('server:'.length)));
const loaded = new Set<string>();
const socrata = new SocrataConnection(SERVER);
const STATE_KEY = crypto.randomBytes(32);
let connections = 0;

const isApproved = (alias: string) => approvedSources.has(alias) || approvedServers.has('socrata');

// ---------- words ----------
const W = {
  notOffered: (a: string) => `No source in the inventory's callable set has the alias "${a}", so nothing was loaded. Call find_source to get an alias, then load_source with it.`,
  alreadyLoaded: (a: string) => `${a} is already loaded. Its tools and its guidance are unchanged; they are in the earlier load_source result.`,
  declined: (a: string) => `${a} is unavailable for this question, so nothing was loaded. Do not call load_source for it again. In your answer, say what could not be checked without it.`,
  noAnswer: (a: string) => `${a} is unavailable for this question, because no answer about it arrived in time or the reader could not be asked. Do not call load_source for it again. In your answer, say what could not be checked without it.`,
  unavailable: (a: string, why: string) => `That source could not be loaded for this question, so nothing was loaded (${why}). Do not call load_source for it again. In your answer, say what could not be checked without it.`,
  needsAllow: (a: string) =>
    `${a} was not loaded, and nothing was sent to it: this client cannot show an approval form, and the person's configuration does not allow this source. ` +
    `To allow it, the person adds one of these arguments to this server's entry in their MCP configuration and restarts the client: ` +
    `"--allow ${a}" (this source only) or "--allow server:socrata" (every source on the Socrata server). ` +
    `Tell the person this, and in your answer say what could not be checked without it.`,
  notLoaded: (a: string) => `${a} is not loaded, so the call was not sent. Call load_source with "${a}" first.`,
  packRefused: `This call names a portal, dataset or identifier outside what its source reads, so it was not sent.`,
};

function entryFacts(e: any): string[] {
  const inv = invEntry(e.alias);
  const publisher = e.publisher ?? inv?.publisher;
  const lines = [
    `Name: ${e.displayName} (alias ${e.alias}).`,
    publisher ? `Publisher: ${typeof publisher === 'string' ? publisher : JSON.stringify(publisher)}.` : `Publisher: not stated as a field for this entry; the description below names who publishes the data.`,
    `What it covers: ${e.description}`,
    `Freshness: ${e.freshness}`,
    e.place ? `Place: ${(e.place.names ?? []).join(', ') || JSON.stringify(e.place)}.` : '',
    `Where it runs: the Socrata MCP server at ${new URL(SERVER).host}${e.base ? `, which sends each query on to the portal ${inv?.filter?.portal ?? e.api?.host}` : ''}.`,
    `Who receives a call's arguments: the operator of that server, and the portal's operator. The inventory states no logging facts for this entry; it says the operator of the instance states them. (Spike: no operator statement is carried yet.)`,
    `Tools it offers through call_tool: ${toolsOf(e).map((t) => t.function?.name ?? t.name).join(', ')}.`,
  ];
  return lines.filter(Boolean);
}

// ---------- the four tools ----------
const FIND_DESC = `Search the project's inventory of civic data sources (${callable.length} callable here: the Socrata server and ${callable.length - 1} portal packs over it). Returns up to ten matches, best first, each with its alias, name and one line. Contacts no source.`;
const DESCRIBE_DESC = `Describe one source from find_source by its alias: what it covers, who publishes it, freshness, place, where it runs, who receives a call's arguments, and its tool names. Contacts no source.`;
const LOAD_DESC = `Load one source by its alias, so its tools can be called through call_tool. The person is asked first (or their configuration must allow it); nothing is sent to a source before that. The result carries the source's guidance and its tools' schemas: read the guidance before calling.`;
const CALL_DESC = `Call a tool of a loaded source. "name" is the tool's full name as load_source lists it (<alias>__<tool>); "arguments" are that tool's arguments. A long result is cut by rows.`;

function capabilitiesOf(server: McpServer, ctx: any): any {
  const env = ctx?.mcpReq?.envelope;
  if (env && env[CLIENT_CAPABILITIES_META_KEY]) return { era: 'modern', caps: env[CLIENT_CAPABILITIES_META_KEY] };
  return { era: env ? 'modern' : 'legacy', caps: (server.server as any).getClientCapabilities?.() ?? {} };
}

function mintState(alias: string): string {
  const body = Buffer.from(JSON.stringify({ alias, issuedAt: Date.now() })).toString('base64url');
  const mac = crypto.createHmac('sha256', STATE_KEY).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function readState(s: unknown): { alias: string; issuedAt: number } | undefined {
  if (typeof s !== 'string') return undefined;
  const [body, mac] = s.split('.');
  if (!body || !mac) return undefined;
  const want = crypto.createHmac('sha256', STATE_KEY).update(body).digest('base64url');
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return undefined;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return undefined; }
}

const text = (t: string, extra: Record<string, unknown> = {}) => ({ content: [{ type: 'text' as const, text: t }], ...extra });

function cutResult(s: string, max = 50_000): string {
  if (s.length <= max) return s;
  try {
    const parsed = JSON.parse(s);
    const rows = Array.isArray(parsed) ? parsed : undefined;
    if (rows) {
      let n = rows.length;
      while (n > 0 && JSON.stringify(rows.slice(0, n)).length > max - 60) n = Math.floor(n * 0.9);
      return `${JSON.stringify(rows.slice(0, n))}\n[Truncated: showing ${n} of ${rows.length} rows]`;
    }
  } catch { /* not JSON */ }
  return `${s.slice(0, max)}\n[Truncated: result was ${s.length} characters]`;
}

async function composeLoad(e: any): Promise<string> {
  await socrata.connect(pinsFor(e.alias));
  const guidanceRaw = await socrata.fetchGuidance();
  const guidance = guidanceFor(e, guidanceRaw);
  const tools = toolsOf(e);
  const inv = invEntry(e.alias);
  loaded.add(e.alias);
  const toolLines = tools.map((t) => `- ${t.function?.name ?? t.name}`).join('\n');
  const schemas = tools.map((t) => `${t.function?.name ?? t.name}:\n${JSON.stringify(t.function ?? t)}`).join('\n\n');
  return [
    `Loaded ${e.alias} (${e.displayName}). Its tools are now callable through call_tool, by the full names listed below.`,
    inv?.filter?.portal ? `This source reads one portal, ${inv.filter.portal}; call_tool fills the portal in when a call omits it and refuses a call that names another.` : '',
    e.prompt?.citation ? `Cite results by ${e.prompt.citation}.` : '',
    `No signed record is written for answers through this server.`,
    RUN_LINE,
    ``,
    `GUIDANCE for ${e.alias}, from the Socrata server (read it before calling):`,
    ``,
    guidance,
    ``,
    `TOOLS you can now call through call_tool:`,
    toolLines,
    ``,
    `TOOL SCHEMAS (JSON, one per tool):`,
    schemas,
  ].filter((l) => l !== '').join('\n').replace(/\nGUIDANCE/, '\n\nGUIDANCE');
}

function buildServer(): McpServer {
  connections += 1;
  const conn = connections;
  const server = new McpServer(
    { name: 'civic-ai-tools-mcp-spike', version: CLIENT_INFO.version },
    {
      capabilities: { tools: {} },
      inputRequired: { roundTimeoutMs: APPROVAL_BOUND_MS },
    } as any,
  );
  log('connection-instance', { conn });

  server.registerTool('find_source', {
    title: 'Find a civic data source',
    description: FIND_DESC,
    inputSchema: fromJsonSchema({ type: 'object', properties: { query: { type: 'string', description: 'What to search for, in a few words.' } }, required: ['query'], additionalProperties: false } as any),
    annotations: { readOnlyHint: true, openWorldHint: false },
  } as any, async (args: any) => {
    const hits = civic.searchSources({ configured, query: String(args.query ?? ''), space: callableIds, top: 10 });
    log('tool', { conn, tool: 'find_source', argBytes: bytes(args), hits: hits.length });
    if (hits.length === 0) return text('No source matched that search. Try other words.');
    const lines = hits.map((h: any) => {
      const e = byAlias.get(h.alias);
      const first = String(e?.description ?? '').split(/(?<=\.)\s/)[0];
      return `- ${h.alias}: ${e?.displayName}. ${first}`;
    });
    return text(`Found ${hits.length} source(s), best match first. Call describe_source or load_source with an alias.\n${lines.join('\n')}`);
  });

  server.registerTool('describe_source', {
    title: 'Describe a civic data source',
    description: DESCRIBE_DESC,
    inputSchema: fromJsonSchema({ type: 'object', properties: { alias: { type: 'string' } }, required: ['alias'], additionalProperties: false } as any),
    annotations: { readOnlyHint: true, openWorldHint: false },
  } as any, async (args: any) => {
    const e = byAlias.get(String(args.alias));
    log('tool', { conn, tool: 'describe_source', argBytes: bytes(args), found: !!e });
    if (!e) return text(W.notOffered(String(args.alias)));
    return text([...entryFacts(e), RUN_LINE].join('\n'));
  });

  const loadMeta = REQUIRE_INTERACTION ? { _meta: { 'anthropic/requiresUserInteraction': true } } : {};
  server.registerTool('load_source', {
    title: 'Load a civic data source (asks first)',
    description: LOAD_DESC,
    inputSchema: fromJsonSchema({ type: 'object', properties: { alias: { type: 'string' } }, required: ['alias'], additionalProperties: false } as any),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    ...loadMeta,
  } as any, async (args: any, ctx: any) => {
    const alias = String(args.alias);
    const e = byAlias.get(alias);
    const { era, caps } = capabilitiesOf(server, ctx);
    const round = ctx?.mcpReq?.inputResponses ? 'retry' : 'first';
    log('tool', { conn, tool: 'load_source', argBytes: bytes(args), era, elicitation: !!caps?.elicitation, round });
    if (!e) return text(W.notOffered(alias));
    if (loaded.has(alias)) return text(W.alreadyLoaded(alias));

    if (!isApproved(alias)) {
      const view = inputResponse(ctx?.mcpReq?.inputResponses, 'approve');
      if (view.kind === 'elicit') {
        const st = readState(typeof ctx?.mcpReq?.requestState === 'function' ? ctx.mcpReq.requestState() : undefined);
        const late = st ? Date.now() - st.issuedAt > APPROVAL_BOUND_MS : false;
        const choice = decisionOf(view.action, view.content);
        log('approval-answer', { conn, alias, action: view.action, choice: choice ?? '-', late, state: st ? 'verified' : 'none' });
        if (late) return text(W.noAnswer(alias), { isError: false });
        if (view.action !== 'accept' || choice === 'deny' || choice === undefined) {
          return text(view.action === 'cancel' ? W.noAnswer(alias) : W.declined(alias));
        }
        if (choice === 'allow-server') approvedServers.add('socrata');
        else approvedSources.add(alias);
      } else {
        if (!caps?.elicitation) {
          log('approval-unavailable', { conn, alias, reason: 'client declares no elicitation' });
          return text(W.needsAllow(alias));
        }
        const inv = invEntry(alias);
        const message =
          `The AI has asked to use ${e.displayName}. Nothing has been sent to it yet.\n` +
          `If you allow it, the AI's queries go to the Socrata MCP server at ${new URL(SERVER).host}` +
          (inv?.filter?.portal ? `, which sends them on to ${inv.filter.portal}` : '') + `.\n` +
          `The question waits up to a minute for your answer.`;
        const form = {
          mode: 'form',
          message,
          requestedSchema: FORM_CHOICE
            ? {
                type: 'object',
                properties: {
                  decision: {
                    type: 'string',
                    title: 'Your choice',
                    oneOf: [
                      { const: 'allow-source', title: `Allow ${e.displayName}` },
                      { const: 'allow-server', title: 'Allow every source on this server' },
                      { const: 'deny', title: 'Do not allow' },
                    ],
                  },
                },
                required: ['decision'],
              }
            : {
                type: 'object',
                properties: {
                  allServer: {
                    type: 'boolean',
                    title: 'Also allow every other source on this server',
                    description: 'Accept allows this source. Tick this to allow every source on the Socrata server for this session. Decline allows nothing.',
                    default: false,
                  },
                },
              },
        };
        log('approval-asked', { conn, alias, era, path: era === 'legacy' && LEGACY_DIRECT ? 'direct elicitInput' : 'input_required' });
        if (era === 'legacy' && LEGACY_DIRECT) {
          // Variant for comparison with the SDK's legacy shim: a live elicitation/create with this server's own 60 s bound.
          let answer: any;
          try {
            answer = await ctx.mcpReq.elicitInput(form, { timeout: APPROVAL_BOUND_MS });
          } catch (err: any) {
            log('approval-answer', { conn, alias, action: 'none', error: String(err?.message ?? err).slice(0, 80) });
            return text(W.noAnswer(alias));
          }
          const choice = decisionOf(answer?.action, answer?.content);
          log('approval-answer', { conn, alias, action: answer?.action, choice: choice ?? '-' });
          if (answer?.action !== 'accept' || choice === 'deny' || choice === undefined) return text(answer?.action === 'cancel' ? W.noAnswer(alias) : W.declined(alias));
          if (choice === 'allow-server') approvedServers.add('socrata'); else approvedSources.add(alias);
        } else {
          return inputRequired({ inputRequests: { approve: inputRequired.elicit(form as any) }, requestState: mintState(alias) }) as any;
        }
      }
    }

    try {
      const t0 = performance.now();
      const body = await composeLoad(e);
      log('load-done', { conn, alias, resultBytes: bytes(body), ms: Math.round(performance.now() - t0) });
      return text(body);
    } catch (err: any) {
      log('load-failed', { conn, alias, error: String(err?.message ?? err).slice(0, 200) });
      return text(W.unavailable(alias, String(err?.message ?? err).slice(0, 300)));
    }
  });

  server.registerTool('call_tool', {
    title: 'Call a loaded source\u2019s tool',
    description: CALL_DESC,
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { name: { type: 'string' }, arguments: { type: 'object', additionalProperties: true } },
      required: ['name'],
      additionalProperties: false,
    } as any),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  } as any, async (args: any) => {
    const name = String(args.name);
    const callArgs: Record<string, unknown> = { ...(args.arguments ?? {}) };
    const r = civic.resolveCalledName(name, configured, callableIds);
    log('tool', { conn, tool: 'call_tool', name, argBytes: bytes(callArgs) });
    if (!r.ok) return text(`${r.message} Nothing was sent.`, { isError: true });
    const alias = r.alias;
    if (!byAlias.has(alias)) return text(`${name} belongs to a source this server does not call. Nothing was sent.`, { isError: true });
    if (!loaded.has(alias)) return text(W.notLoaded(alias), { isError: true });
    const filter = invEntry(alias)?.filter;
    if (filter) {
      const same = (v: unknown, fixed: string) => String(v).trim().toLowerCase() === String(fixed).toLowerCase();
      if (r.upstreamName === 'get_data') {
        for (const k of ['portal', 'domain']) if (callArgs[k] != null && callArgs[k] !== '' && !same(callArgs[k], filter.portal)) return text(W.packRefused, { isError: true });
        if (filter.dataset_id && callArgs.dataset_id != null && String(callArgs.dataset_id).trim() !== filter.dataset_id) return text(W.packRefused, { isError: true });
        if (callArgs.portal == null || callArgs.portal === '') { callArgs.portal = filter.portal; log('pack-fill', { conn, alias, filled: 'portal' }); }
        if (filter.dataset_id && (callArgs.dataset_id == null || callArgs.dataset_id === '')) callArgs.dataset_id = filter.dataset_id;
      }
      if (r.upstreamName === 'fetch') {
        const fetchTool = toolsOf(byAlias.get(alias)).find((t) => (t.function?.name ?? t.name).endsWith('__fetch'));
        const pattern = fetchTool?.function?.parameters?.properties?.id?.pattern;
        if (pattern && !new RegExp(pattern).test(String(callArgs.id ?? ''))) return text(W.packRefused, { isError: true });
      }
    }
    try {
      const res = await socrata.call(r.upstreamName, callArgs);
      const joined = (res.content ?? []).map((c: any) => (c.type === 'text' ? c.text : JSON.stringify(c))).join('\n');
      const cut = cutResult(joined);
      log('call-done', { conn, alias, upstream: r.upstreamName, resultBytes: bytes(joined), sentBytes: bytes(cut), ms: socrata.timings.lastCallMs, isError: !!res.isError });
      return text(cut, res.isError ? { isError: true } : {});
    } catch (err: any) {
      log('call-failed', { conn, alias, upstream: r.upstreamName, error: String(err?.message ?? err).slice(0, 200) });
      return text(`The call failed: ${String(err?.message ?? err).slice(0, 300)}`, { isError: true });
    }
  });

  return server;
}

log('startup', { inventory: `${INVENTORY_ID}@${INVENTORY_VERSION}`, hash: INVENTORY_HASH, router: ROUTER_VERSION, server: SERVER, serverMark: SERVER_MARK, allow: ALLOW.join(',') || '-', requireInteraction: REQUIRE_INTERACTION, form: FORM_CHOICE ? 'choice' : 'buttons', approvalMs: APPROVAL_BOUND_MS, node: process.version });
serveStdio(buildServer, { onerror: (err) => log('serve-error', { error: String(err?.message ?? err).slice(0, 200) }) });

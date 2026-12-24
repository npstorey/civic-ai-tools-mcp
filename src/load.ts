// load_source's work: the approval step (src/approval.ts), then, once approved, the check of its server at first
// contact and, for a Socrata source, the guidance from the Socrata server, and the result: plain prose (what was loaded, how it was approved,
// a pack's portal rule, the citation, the run's provenance line, the guidance), then the tools' full names, then
// their schemas. A source already loaded is named and nothing is sent. Every result ends with, or carries, the run's
// provenance line.
//
// The guidance is the Socrata server's skill-guidance prompt in its local variant (modality "local"), where the router
// asks for the web one. A pack's guidance is composed as the website composes it for a run locked to one portal: the Socrata server's
// guidance block for that portal (with the portal's own section), then the router's lock section, both naming the
// pack's own tools. The served text is the server's, for every portal; the lock section, last, says what of it does
// not apply. A line that would name a tool the pack does not offer is left out.
//
// The CKAN server's guidance is the router's own text: no request is made for it.
import type { CallToolResult, InputRequiredResult, ServerContext } from '@modelcontextprotocol/server';
import type { CivicGuidanceContext, CivicManifestEntry, SourceView } from '@typedstandards/civic-typed-router';
import { approve, serverOf, type ApprovalConnection, type Approvals, type ApprovedBy } from './approval.js';
import { pinsRefusal, type CallContext } from './call.js';
import { serverKindOf, type Catalog } from './catalog.js';
import { ClientError, type ServerClient } from './client.js';
import { ckanPortals, portalOf } from './describe.js';
import { byteSize, logLoad, type LoadOutcomeName } from './log.js';
import { packFilterOf } from './pack-filter.js';
import type { ServerKind } from './servers.js';
import { CKAN, LOAD } from './words.js';

/** What load_source and call_tool stand on for the life of the process. */
export interface LoadContext extends CallContext {
  readonly clients: Readonly<Record<ServerKind, Pick<ServerClient, 'firstContact' | 'callTool' | 'getPrompt'>>>;
  readonly approvals: Approvals;
}

const text = (t: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** The Socrata server's guidance prompt, and the variant this package asks for: the one for local clients. */
const GUIDANCE_PROMPT = 'skill-guidance';
const GUIDANCE_MODALITY = 'local';

/** A tool name no source offers: a line of composed guidance that names it is left out. */
const NOT_OFFERED = '\u{E000}not-offered\u{E000}';

/** The view a pack's guidance is composed in: the base server's tools named as the pack's own; a base tool the pack
 *  does not offer named `NOT_OFFERED`. Text the server sent stays as sent. */
function packView(catalog: Catalog, entry: CivicManifestEntry, base: CivicManifestEntry): SourceView {
  const names = new Map<string, string>();
  for (const [exposed, target] of catalog.loaded.router.dispatchMap) {
    if (target.sourceId === entry.sourceId) names.set(target.upstreamName, exposed);
  }
  const aliased = catalog.loaded.router.aliasedView;
  return {
    toolName: (sourceId, upstream) => (sourceId === base.sourceId ? (names.get(upstream) ?? NOT_OFFERED) : aliased.toolName(sourceId, upstream)),
    sourceText: (sourceId, t) => (sourceId === base.sourceId ? t : aliased.sourceText(sourceId, t)),
  };
}

/** The source's guidance: for the server, its block in the aliased view; for a pack, composed as for a locked run. */
export async function composeGuidance(ctx: LoadContext, entry: CivicManifestEntry): Promise<{ text: string; fetched: boolean }> {
  const { catalog } = ctx;
  const base = serverOf(catalog, entry);
  if (base === undefined) return { text: '', fetched: false };
  let fetched = false;
  const portal = entry.base === undefined ? undefined : portalOf(entry);
  const guidance: CivicGuidanceContext = {
    ...(portal === undefined ? {} : { portal }),
    publicationHost: null,
    // The router asks for the web variant; this package runs in a local client, so it asks for the local one.
    fetchPrompt: async (name, args) => {
      const served = await ctx.clients[serverKindOf(catalog, entry)].getPrompt(name, name === GUIDANCE_PROMPT ? { ...args, modality: GUIDANCE_MODALITY } : args);
      fetched = true;
      return served;
    },
    fetchInstructions: async () => null,
  };
  if (portal === undefined) {
    return { text: await base.guidance.fetchText(guidance, catalog.loaded.router.aliasedView), fetched };
  }
  const view = packView(catalog, entry, base);
  const block = await base.guidance.fetchText(guidance, view);
  const lock = catalog.router.portalLockSectionFor(portal, [], view);
  const composed = [LOAD.packGuidanceIntro(portal, packFilterOf(entry)?.datasetId, fetched), block, lock].join('\n\n');
  return { text: composed.split('\n').filter((line) => !line.includes(NOT_OFFERED)).join('\n'), fetched };
}

function approvedWords(ctx: LoadContext, entry: CivicManifestEntry, by: ApprovedBy): string {
  const server = serverOf(ctx.catalog, entry);
  switch (by) {
    case 'allow':
    case 'allow-server':
      return LOAD.byAllow(ctx.approvals.allowLine(entry.alias, server?.alias));
    case 'form':
      return LOAD.byForm;
    case 'form-server':
      return LOAD.byFormServer(server?.displayName ?? entry.displayName);
    case 'earlier':
      return LOAD.byEarlier;
  }
}

/** The load result's text, once the source is approved, its server checked and its guidance read. The guidance's
 *  heading says whose it is: the Socrata server's when it was read, else the router's built-in text, which the router
 *  gives when the server's guidance request fails; for the CKAN server, always the router's. */
function loadedText(ctx: LoadContext, entry: CivicManifestEntry, by: ApprovedBy, guidance: { text: string; fetched: boolean }): string {
  const { catalog } = ctx;
  const tools = catalog.router.entryToolsInView(entry, catalog.loaded.router.aliasedView);
  const filter = packFilterOf(entry);
  const ckan = serverKindOf(catalog, entry) === 'ckan';
  const heading = ckan ? LOAD.guidanceHeadingCkan : guidance.fetched ? LOAD.guidanceHeading : LOAD.guidanceHeadingBuiltIn;
  const prose = [
    LOAD.loaded(entry.alias, entry.displayName, approvedWords(ctx, entry, by)),
    ...(filter === undefined ? [] : [LOAD.portalRule(filter.portal, filter.datasetId)]),
    ...(ckan ? [...ckanPortals(catalog), CKAN.sqlLimit] : []),
    ...(entry.prompt?.citation === undefined ? [] : [LOAD.citation(entry.prompt.citation)]),
    LOAD.noRecord,
    catalog.provenanceLine,
  ];
  return [
    prose.join('\n'),
    `${heading(entry.alias)}\n\n${ckan ? `${LOAD.guidanceIntroCkan}\n\n` : ''}${guidance.text}`,
    `${LOAD.toolsHeading}\n${tools.map((t) => `- ${t.function.name}`).join('\n')}`,
    `${LOAD.schemasHeading}\n${tools.map((t) => `${t.function.name}:\n${JSON.stringify(t)}`).join('\n\n')}`,
  ].join('\n\n');
}

/** One load_source call. Never throws for a source's failure: that is a result with `isError`. */
export async function loadSource(
  ctx: LoadContext,
  alias: unknown,
  connection: ApprovalConnection,
  request: ServerContext,
): Promise<CallToolResult | InputRequiredResult> {
  const started = performance.now();
  const done = <T extends CallToolResult | InputRequiredResult>(outcome: LoadOutcomeName, result: T, extra: Record<string, number | boolean> = {}): T => {
    logLoad(outcome, { argBytes: byteSize(alias ?? ''), resultBytes: byteSize(result), ms: Math.round(performance.now() - started), ...extra });
    return result;
  };
  const { catalog } = ctx;
  // Every outcome but the load ends with the run's provenance line, as its own paragraph; the loaded result carries it
  // in its prose, and the form (the `ask` outcome) ends with it (src/approval.ts).
  const outcome = (t: string, isError = false): CallToolResult => text(`${t}\n\n${catalog.provenanceLine}`, isError);
  const entry = typeof alias === 'string' ? catalog.byAlias.get(alias) : undefined;
  if (entry === undefined) return done('unknown-alias', outcome(LOAD.unknownAlias));
  if (ctx.state.loaded.has(entry.alias)) return done('already-loaded', outcome(LOAD.alreadyLoaded(entry.alias)));

  const approval = await approve(catalog, ctx.approvals, entry, connection, request);
  const server = serverOf(catalog, entry);
  switch (approval.kind) {
    case 'ask':
      return done('asked', approval.result);
    case 'declined': {
      const base = entry.base === undefined || server === undefined ? undefined : { alias: server.alias, name: server.displayName };
      return done('declined', outcome(LOAD.declined(entry.alias, base)));
    }
    case 'cancelled':
      return done('cancelled', outcome(LOAD.cancelled(entry.alias)));
    case 'no-answer':
      return done('no-answer', outcome(LOAD.noAnswer(entry.alias, ctx.approvals.boundSeconds)));
    case 'needs-allow':
      return done(
        'needs-allow',
        outcome(
          serverKindOf(catalog, entry) === 'ckan'
            ? LOAD.needsAllowCkan(entry.alias)
            : LOAD.needsAllow(entry.alias, { alias: server?.alias ?? entry.alias, name: server?.displayName ?? entry.displayName }),
        ),
      );
    case 'approved':
      break;
  }

  try {
    const differs = await pinsRefusal(ctx, entry);
    if (differs !== undefined) return done('failed', outcome(LOAD.failed(entry.alias, differs), true), { pinsDiffer: true });
    const guidance = await composeGuidance(ctx, entry);
    ctx.state.loaded.add(entry.alias);
    return done('loaded', text(loadedText(ctx, entry, approval.by, guidance)), { guidanceFetched: guidance.fetched, guidanceBytes: byteSize(guidance.text) });
  } catch (err) {
    if (err instanceof ClientError) return done('failed', outcome(LOAD.failed(entry.alias, err.sentence), true));
    throw err;
  }
}

// The approval that stands before any request to a source. Two kinds count, both of which this server can verify:
// a line in the person's configuration (`--allow <alias>` or `--allow server:<alias>`), and the person's answer to
// the approval form. Nothing is sent to a source before one of them.
//
// What it does, as requirements:
// - The form has no required field. Accept allows this source; one optional box, unticked by default, widens the
//   approval to every source on the same server. Decline allows nothing. The form for the CKAN server has no box: no
//   other source is on that server.
// - An approval lasts for the life of the process (`APPROVAL_SCOPE`): the words say until the app is closed.
// - 2026-07-28 era: the form is an `input_required` result whose `requestState` carries the issue time, signed with a
//   per-process random key. An answer is read only with a state that verifies, names the same source, has not been
//   answered before, and is no older than the bound; any other answer counts as no answer, whatever its action.
// - 2025 era: the form is a direct `elicitation/create` with this server's own bound as its time limit. The SDK's
//   input-required shim is not used (`inputRequired.legacyShim` is off in src/server.ts): on expiry it returns its
//   own error text and does not reach the handler, so the no-answer outcome could not be returned.
// - A client that declares no form elicitation loads only what `--allow` allows; the result names the line to add.
// - A decline, a cancel and no answer each send nothing and are not remembered: the person may be asked again.
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type ElicitRequestFormParams,
  type InputRequiredResult,
  type ServerContext,
} from '@modelcontextprotocol/server';
import type { CivicManifestEntry } from '@typedstandards/civic-typed-router';
import { addressOf, serverKindOf, type Catalog } from './catalog.js';
import { portalOf, receiverLine } from './describe.js';
import { logApproval } from './log.js';
import type { ServerKind } from './servers.js';
import { SettingsError } from './settings.js';
import { statementFor, type OperatorStatement } from './statement.js';
import { APPROVAL_FORM, DESCRIBE_RESULT, SETTINGS } from './words.js';

/** How long the form waits for an answer; a later answer counts as no answer. */
export const APPROVAL_BOUND_MS = 60_000;
/** The key of the one input request. */
export const APPROVAL_KEY = 'approve';
/** The form's one field: the optional box that widens the approval to the whole server. */
export const WHOLE_SERVER_FIELD = 'allServer';

const SERVER_PREFIX = 'server:';

/** The sources and servers `--allow` names, by alias. */
export interface AllowList {
  readonly sources: ReadonlySet<string>;
  readonly servers: ReadonlySet<string>;
}

export const EMPTY_ALLOW: AllowList = { sources: new Set(), servers: new Set() };

/** The server a source runs on: the entry itself for a server, its base for a pack. */
export function serverOf(catalog: Catalog, entry: CivicManifestEntry): CivicManifestEntry | undefined {
  return entry.base === undefined ? entry : catalog.bySourceId.get(entry.base);
}

/** Reads the `--allow` values against the catalog. An alias or server this server cannot call is refused, never
 *  ignored. */
export function resolveAllow(values: readonly string[] | undefined, catalog: Catalog): AllowList {
  const sources = new Set<string>();
  const servers = new Set<string>();
  for (const value of values ?? []) {
    if (value.startsWith(SERVER_PREFIX)) {
      const alias = value.slice(SERVER_PREFIX.length);
      const entry = catalog.byAlias.get(alias);
      if (entry === undefined || entry.base !== undefined) throw new SettingsError(`${SETTINGS.allowUnknownServer(value)}\n${SETTINGS.usage}`);
      servers.add(alias);
    } else {
      if (!catalog.byAlias.has(value)) throw new SettingsError(`${SETTINGS.allowUnknown(value)}\n${SETTINGS.usage}`);
      sources.add(value);
    }
  }
  return { sources, servers };
}

/** The `--allow` values in force, as the startup line names them. */
export function allowedLines(allow: AllowList): string[] {
  return [...allow.sources, ...[...allow.servers].map((s) => `${SERVER_PREFIX}${s}`)];
}

/** How a source came to be approved. */
export type ApprovedBy = 'allow' | 'allow-server' | 'form' | 'form-server' | 'earlier';

/** Why an answer did not count. */
type StateCheck = 'ok' | 'invalid' | 'late' | 'replayed';

export interface ApprovalOptions {
  /** The form's bound, in milliseconds; `APPROVAL_BOUND_MS` by default. */
  readonly boundMs?: number;
  /** The clock the bound is measured on; `Date.now` by default. */
  readonly now?: () => number;
  /** The hosted Socrata server's operator statement; `HOSTED_STATEMENT` by default (src/statement.ts). */
  readonly statement?: OperatorStatement | undefined;
  /** The hosted CKAN server's; `HOSTED_CKAN_STATEMENT` by default. */
  readonly ckanStatement?: OperatorStatement | undefined;
}

/** The statement carried for each server, if any. */
export type Statements = Readonly<Record<ServerKind, OperatorStatement | undefined>>;

/** The process's approvals: what `--allow` allows and what the person approved, for the life of the process. */
export class Approvals {
  readonly boundMs: number;
  readonly now: () => number;
  readonly statements: Statements;
  private readonly allow: AllowList;
  private readonly sources = new Set<string>();
  private readonly servers = new Set<string>();
  private readonly key = randomBytes(32);
  private readonly answered = new Set<string>();

  constructor(allow: AllowList, options: Pick<ApprovalOptions, 'boundMs' | 'now'> & { readonly statements: Statements }) {
    this.allow = allow;
    this.boundMs = options.boundMs ?? APPROVAL_BOUND_MS;
    this.now = options.now ?? Date.now;
    this.statements = options.statements;
  }

  /** The bound in whole seconds, as the words state it. */
  get boundSeconds(): number {
    return Math.max(1, Math.ceil(this.boundMs / 1000));
  }

  /** How `alias`, on the server `serverAlias`, is approved; `undefined` when it is not. */
  approvedBy(alias: string, serverAlias: string | undefined): ApprovedBy | undefined {
    if (this.allow.sources.has(alias)) return 'allow';
    if (serverAlias !== undefined && this.allow.servers.has(serverAlias)) return 'allow-server';
    if (this.sources.has(alias) || (serverAlias !== undefined && this.servers.has(serverAlias))) return 'earlier';
    return undefined;
  }

  /** The `--allow` line that allows `alias`, for the load result. */
  allowLine(alias: string, serverAlias: string | undefined): string {
    return this.allow.sources.has(alias) ? `--allow ${alias}` : `--allow ${SERVER_PREFIX}${serverAlias ?? ''}`;
  }

  /** Records the person's approval of `alias`, or of every source on `serverAlias`. */
  grant(alias: string, serverAlias: string | undefined, wholeServer: boolean): void {
    if (wholeServer && serverAlias !== undefined) this.servers.add(serverAlias);
    else this.sources.add(alias);
  }

  private mac(body: string): string {
    return createHmac('sha256', this.key).update(body).digest('base64url');
  }

  /** A signed state for one form about `alias`, carrying the issue time. */
  mint(alias: string): string {
    const body = Buffer.from(JSON.stringify({ a: alias, t: this.now(), n: randomUUID() }), 'utf8').toString('base64url');
    return `${body}.${this.mac(body)}`;
  }

  /** Reads an echoed state for `alias`. A state is answered at most once. */
  check(state: unknown, alias: string): StateCheck {
    if (typeof state !== 'string') return 'invalid';
    const parts = state.split('.');
    const [body, mac] = parts;
    if (parts.length !== 2 || body === undefined || mac === undefined || body === '') return 'invalid';
    const want = Buffer.from(this.mac(body));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return 'invalid';
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return 'invalid';
    }
    if (typeof payload !== 'object' || payload === null) return 'invalid';
    const { a, t, n } = payload as { a?: unknown; t?: unknown; n?: unknown };
    if (a !== alias || typeof t !== 'number' || typeof n !== 'string') return 'invalid';
    if (this.answered.has(n)) return 'replayed';
    this.answered.add(n);
    return this.now() - t > this.boundMs ? 'late' : 'ok';
  }
}

/** Whether declared client capabilities include form elicitation (an empty `elicitation` object means form). */
export function declaresForm(capabilities: unknown): boolean {
  if (typeof capabilities !== 'object' || capabilities === null) return false;
  const elicitation = (capabilities as { elicitation?: unknown }).elicitation;
  if (typeof elicitation !== 'object' || elicitation === null) return false;
  const keys = Object.keys(elicitation);
  return keys.length === 0 || keys.includes('form');
}

/**
 * A text's first sentence: up to the first `.`, `!` or `?` that is followed by white space or the end. A dot inside a
 * domain or a number (`data.cityofnewyork.us`, `2.5`) is followed by a letter or digit, so it ends nothing; nor does
 * the dot of a one-letter abbreviation (`U.S. `, `e.g. `). A text with no sentence end is returned whole.
 */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = /[.!?](?=\s|$)/g;
  for (let m = end.exec(trimmed); m !== null; m = end.exec(trimmed)) {
    if (m[0] === '.' && /(?:^|[\s.(])[A-Za-z]$/.test(trimmed.slice(0, m.index))) continue;
    return trimmed.slice(0, m.index + 1);
  }
  return trimmed;
}

/** Whether the form for a source on this server has the box that allows every other source on it. The CKAN server has no
 *  other source. */
const hasBox = (kind: ServerKind): boolean => kind !== 'ckan';

/** The form's words, from the entry and, for a hosted server with a statement, its operator's statement. */
export function approvalForm(catalog: Catalog, entry: CivicManifestEntry, approvals: Approvals): ElicitRequestFormParams {
  const kind = serverKindOf(catalog, entry);
  const { host } = addressOf(catalog, kind);
  const server = serverOf(catalog, entry);
  const portal = portalOf(entry);
  const statement = statementFor(host, approvals.statements[kind]);
  const hosting = entry.hostings.find((h) => h.kind === 'remote');
  const receivers =
    hosting === undefined || hosting.logging.length === 0
      ? DESCRIBE_RESULT.receiversNotStated
      : DESCRIBE_RESULT.receivers(
          hosting.logging.map((p) =>
            statement !== undefined && p.statedBy !== 'manifest' && p.role === 'server-operator'
              ? APPROVAL_FORM.serverStatement(kind, host, statement.text, statement.readOn, statement.url)
              : receiverLine(entry, p, kind),
          ),
        );
  const lines = [
    APPROVAL_FORM.asks(entry.displayName, entry.alias),
    APPROVAL_FORM.whatItIs(firstSentence(entry.description)),
    kind === 'ckan' ? APPROVAL_FORM.runsCkan(host, catalog.provenance.ckanServerIsDefault) : portal === undefined ? APPROVAL_FORM.runsServer(host) : APPROVAL_FORM.runsPack(host, portal),
    receivers,
    kind === 'ckan' ? APPROVAL_FORM.choicesCkan(approvals.boundSeconds) : APPROVAL_FORM.choices(approvals.boundSeconds),
  ];
  return {
    mode: 'form',
    // The run's provenance line ends the form, as its own paragraph, as it ends every load_source result.
    message: `${lines.join('\n')}\n\n${catalog.provenanceLine}`,
    requestedSchema: {
      type: 'object',
      properties: hasBox(kind)
        ? {
            [WHOLE_SERVER_FIELD]: {
              type: 'boolean',
              title: APPROVAL_FORM.boxTitle,
              description: APPROVAL_FORM.boxDescription(server?.displayName ?? entry.displayName, host),
              default: false,
            },
          }
        : {},
    },
  };
}

/** The approval step's outcome. */
export type ApprovalOutcome =
  | { readonly kind: 'approved'; readonly by: ApprovedBy }
  | { readonly kind: 'ask'; readonly result: InputRequiredResult }
  | { readonly kind: 'declined' | 'cancelled' | 'no-answer' | 'needs-allow' };

/** The connection facts the step reads: the client's capabilities on a 2025-era connection. */
export interface ApprovalConnection {
  readonly legacyCapabilities: () => unknown;
}

/** An answer to the form, read from either era. A box value counts only for a form that had the box. */
function answerOf(kind: ServerKind, action: string | undefined, content: Record<string, unknown> | undefined): ApprovalOutcome | 'accept' | 'accept-server' {
  if (action === 'accept') return hasBox(kind) && content?.[WHOLE_SERVER_FIELD] === true ? 'accept-server' : 'accept';
  if (action === 'decline') return { kind: 'declined' };
  if (action === 'cancel') return { kind: 'cancelled' };
  return { kind: 'no-answer' };
}

/**
 * The approval step for `entry`. Sends nothing to any source. On the 2026-07-28 era its first round returns the form
 * as `ask`; the retry carries the answer. On the 2025 era it asks within the call and waits at most the bound.
 */
export async function approve(
  catalog: Catalog,
  approvals: Approvals,
  entry: CivicManifestEntry,
  connection: ApprovalConnection,
  ctx: ServerContext,
): Promise<ApprovalOutcome> {
  const kind = serverKindOf(catalog, entry);
  const serverAlias = serverOf(catalog, entry)?.alias;
  const already = approvals.approvedBy(entry.alias, serverAlias);
  if (already !== undefined) return { kind: 'approved', by: already };

  const envelope = ctx.mcpReq.envelope;
  const modern = envelope !== undefined;
  const settle = (answer: ApprovalOutcome | 'accept' | 'accept-server', check: StateCheck = 'ok'): ApprovalOutcome => {
    const outcome: ApprovalOutcome =
      check !== 'ok'
        ? { kind: 'no-answer' }
        : answer === 'accept' || answer === 'accept-server'
          ? { kind: 'approved', by: answer === 'accept' ? 'form' : 'form-server' }
          : answer;
    logApproval('answer', outcome.kind === 'approved' ? outcome.by : outcome.kind === 'ask' ? 'asked' : outcome.kind, {
      modern,
      valid: check === 'ok',
      late: check === 'late',
      replayed: check === 'replayed',
    });
    if (outcome.kind === 'approved') approvals.grant(entry.alias, serverAlias, outcome.by === 'form-server');
    return outcome;
  };

  if (modern) {
    const responses = ctx.mcpReq.inputResponses;
    const state = ctx.mcpReq.requestState();
    if (responses !== undefined || state !== undefined) {
      const check = approvals.check(state, entry.alias);
      const view = inputResponse(responses, APPROVAL_KEY);
      return settle(view.kind === 'elicit' ? answerOf(kind, view.action, view.content) : { kind: 'no-answer' }, check);
    }
  }

  const capabilities = modern ? (envelope as Record<string, unknown>)[CLIENT_CAPABILITIES_META_KEY] : connection.legacyCapabilities();
  if (!declaresForm(capabilities)) {
    logApproval('needs-allow', 'needs-allow', { modern });
    return { kind: 'needs-allow' };
  }

  const form = approvalForm(catalog, entry, approvals);
  logApproval('asked', 'asked', { modern, messageBytes: Buffer.byteLength(form.message, 'utf8') });
  if (modern) {
    return { kind: 'ask', result: inputRequired({ inputRequests: { [APPROVAL_KEY]: inputRequired.elicit(form) }, requestState: approvals.mint(entry.alias) }) };
  }
  const issued = approvals.now();
  let answer: Awaited<ReturnType<ServerContext['mcpReq']['elicitInput']>>;
  try {
    answer = await ctx.mcpReq.elicitInput(form, { timeout: approvals.boundMs, signal: ctx.mcpReq.signal });
  } catch {
    return settle({ kind: 'no-answer' });
  }
  if (approvals.now() - issued > approvals.boundMs) return settle(answerOf(kind, answer.action, answer.content), 'late');
  return settle(answerOf(kind, answer.action, answer.content));
}

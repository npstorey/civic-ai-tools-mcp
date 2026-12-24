// AC2, AC3, the grants, the statement slot and the quote test: load_source and its approval, in both eras, against
// a local recording stub on 127.0.0.1. Every outcome that is not a load is checked with zero requests recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMPTY_ALLOW, firstSentence, type AllowList } from '../dist/approval.js';
import { createCatalog, type Catalog } from '../dist/catalog.js';
import { ServerClient } from '../dist/client.js';
import { createRuntime, type Runtime, type RuntimeOptions } from '../dist/server.js';
import { APPROVAL_FORM, CALL, LOAD } from '../dist/words.js';
import { at } from './root.js';
import { connect, ERAS, plain, type Connection, type ConnectOptions, type Era } from './mcp.js';
import { createHash } from 'node:crypto';
import { GUIDANCE, GUIDANCE_LOCAL, GUIDANCE_PROVENANCE, startStub, type Stub } from './stub.js';

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const PACK = 'data_cityofnewyork_us';
const OTHER_PACK = 'nyc_record';
const SERVER = 'socrata';
const NYC = 'data.cityofnewyork.us';

interface Setup {
  readonly stub: Stub;
  readonly catalog: Catalog;
  readonly runtime: Runtime;
  /** A connection to the runtime; closed by `done`. */
  open(options: ConnectOptions): Promise<Connection>;
  done(): Promise<void>;
}

async function setup(options: Omit<RuntimeOptions, 'client'> = {}): Promise<Setup> {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const client = new ServerClient({ endpoint: catalog.server, name: pkg.name, version: pkg.version });
  const runtime = createRuntime(catalog, { ...options, client });
  const open: Connection[] = [];
  return {
    stub,
    catalog,
    runtime,
    open: async (o) => {
      const c = await connect(runtime, o);
      open.push(c);
      return c;
    },
    done: async () => {
      for (const c of open) await c.close();
      await client.close();
      await stub.close();
    },
  };
}

/** An outcome's words, then the run's provenance line as its own paragraph: how every load_source outcome ends. */
const withLine = (catalog: Catalog, words: string): string => `${words}\n\n${catalog.provenanceLine}`;

const accept = (allServer = false) => () => ({ action: 'accept' as const, content: allServer ? { allServer: true } : {} });
const decline = () => ({ action: 'decline' as const });
const cancel = () => ({ action: 'cancel' as const });

function serverName(catalog: Catalog): string {
  const entry = catalog.byAlias.get(SERVER);
  assert.ok(entry);
  return entry.displayName;
}

for (const era of ERAS) {
  test(`AC2 (${era}): no request reaches the stub while the form awaits an answer`, async () => {
    const s = await setup();
    try {
      let seenWhileAsked = -1;
      const c = await s.open({
        era,
        answer: () => {
          seenWhileAsked = s.stub.requests.length;
          return decline();
        },
      });
      await c.call('load_source', { alias: PACK });
      assert.equal(c.forms.length, 1, 'the form was shown');
      assert.equal(seenWhileAsked, 0, 'zero requests while the form was open');
      assert.equal(s.stub.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`AC2 (${era}): call_tool on a source never loaded is refused, zero requests`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept() });
      const r = await c.call('call_tool', { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } });
      assert.equal(r.text, CALL.notLoaded(PACK));
      assert.equal(c.forms.length, 0, 'call_tool shows no form');
      assert.equal(s.stub.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`AC2 (${era}): a client with no elicitation and no --allow gets the exact line to add, zero requests`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.text, withLine(s.catalog, LOAD.needsAllow(PACK, { alias: SERVER, name: serverName(s.catalog) })));
      assert.ok(r.text.includes(`--allow ${PACK}`) && r.text.includes(`--allow server:${SERVER}`), r.text);
      assert.equal(s.stub.requests.length, 0);
      const again = await c.call('call_tool', { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } });
      assert.equal(again.text, CALL.notLoaded(PACK));
      assert.equal(s.stub.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`AC2, AC3 (${era}): a decline sends nothing and returns the declined text, which names the base server`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: decline });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.text, withLine(s.catalog, LOAD.declined(PACK, { alias: SERVER, name: serverName(s.catalog) })));
      assert.ok(r.text.includes(`do not load ${SERVER} (`), r.text);
      assert.equal(s.stub.requests.length, 0);
      const call = await c.call('call_tool', { name: `${PACK}__get_data`, arguments: { type: 'query', dataset_id: '43nn-pn8j' } });
      assert.equal(call.text, CALL.notLoaded(PACK));
      assert.equal(s.stub.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`AC3 (${era}): a cancel sends nothing and returns its own text`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: cancel });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.text, withLine(s.catalog, LOAD.cancelled(PACK)));
      assert.notEqual(r.text, withLine(s.catalog, LOAD.declined(PACK, { alias: SERVER, name: serverName(s.catalog) })));
      assert.equal(s.stub.requests.length, 0);
    } finally {
      await s.done();
    }
  });

  test(`AC3 (${era}): an Accept given after the bound counts as no answer and sends nothing`, async () => {
    let clock = 1_000_000;
    const s = await setup({ now: () => clock });
    try {
      const c = await s.open({
        era,
        answer: () => {
          clock += s.runtime.approvals.boundMs + 1;
          return accept()();
        },
      });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.text, withLine(s.catalog, LOAD.noAnswer(PACK, s.runtime.approvals.boundSeconds)));
      assert.equal(s.stub.requests.length, 0);
      assert.equal(s.runtime.state.loaded.size, 0);
      // Nothing was granted: the next load asks again.
      const again = await s.open({ era, answer: decline });
      await again.call('load_source', { alias: PACK });
      assert.equal(again.forms.length, 1);
    } finally {
      await s.done();
    }
  });

  test(`AC3 (${era}): the default bound is sixty seconds, and the form and the no-answer text say so`, async () => {
    const s = await setup();
    try {
      assert.equal(s.runtime.approvals.boundMs, 60_000);
      const c = await s.open({ era, answer: decline });
      await c.call('load_source', { alias: PACK });
      assert.ok(c.forms[0]?.message.includes(APPROVAL_FORM.choices(60)), c.forms[0]?.message);
      assert.ok(LOAD.noAnswer(PACK, 60).includes('within 60 seconds'));
    } finally {
      await s.done();
    }
  });
}

test('AC3 (2025 era): no answer within the bound is no answer, by the server\'s own bound; nothing is sent', async () => {
  const s = await setup({ boundMs: 50 });
  // Events are ordered, not timed: the person's answer waits until the load's result has come. A bound that does not hold
  // leaves the load waiting for the answer, so the guard gives the answer then, and the test fails.
  let give = (): void => undefined;
  const mayAnswer = new Promise<void>((resolve) => (give = resolve));
  const events: string[] = [];
  const guard = setTimeout(give, 10_000);
  try {
    const c = await s.open({
      era: 'legacy',
      answer: async () => {
        events.push('asked');
        await mayAnswer;
        events.push('answered');
        return accept()();
      },
    });
    const r = await c.call('load_source', { alias: PACK });
    events.push('result');
    assert.deepEqual(events, ['asked', 'result'], 'the result came at the bound, not with the late answer');
    assert.equal(r.text, withLine(s.catalog, LOAD.noAnswer(PACK, 1)));
    give();
    await mayAnswer;
    // A whole exchange on the same connection, after the late answer.
    await c.call('describe_source', { alias: PACK });
    assert.deepEqual(events, ['asked', 'result', 'answered']);
    assert.equal(s.stub.requests.length, 0);
    assert.equal(s.runtime.state.loaded.size, 0);
  } finally {
    clearTimeout(guard);
    give();
    await s.done();
  }
});

test('AC3 (2026-07-28 era): a tampered requestState counts as no answer, whatever the answer; nothing is sent', async () => {
  const s = await setup();
  try {
    const tamper = (m: Record<string, unknown>): Record<string, unknown> => {
      const params = m.params as Record<string, unknown> | undefined;
      if (m.method === 'tools/call' && typeof params?.requestState === 'string') {
        const state = params.requestState;
        params.requestState = `${state.slice(0, -2)}${state.endsWith('AA') ? 'BB' : 'AA'}`;
      }
      return m;
    };
    const c = await s.open({ era: 'modern', answer: accept(true), rewrite: tamper });
    const r = await c.call('load_source', { alias: PACK });
    assert.equal(r.text, withLine(s.catalog, LOAD.noAnswer(PACK, 60)));
    assert.ok(c.sent.some((m) => typeof (m.params as Record<string, unknown> | undefined)?.requestState === 'string'), 'the retry carried a state');
    assert.equal(s.stub.requests.length, 0);
    assert.equal(s.runtime.state.loaded.size, 0);
  } finally {
    await s.done();
  }
});

test('AC3 (2026-07-28 era): a state for another source, or one already answered, counts as no answer', async () => {
  const s = await setup();
  try {
    // A state minted for one source, sent with a load of another.
    const swap = (m: Record<string, unknown>): Record<string, unknown> => {
      const params = m.params as Record<string, unknown> | undefined;
      if (m.method === 'tools/call' && typeof params?.requestState === 'string') {
        (params.arguments as Record<string, unknown>).alias = OTHER_PACK;
      }
      return m;
    };
    const swapped = await s.open({ era: 'modern', answer: decline, rewrite: swap });
    const r1 = await swapped.call('load_source', { alias: PACK });
    assert.equal(r1.text, withLine(s.catalog, LOAD.noAnswer(OTHER_PACK, 60)));

    // A declined answer, then the same retry sent again with an Accept in place of the decline.
    const c = await s.open({ era: 'modern', answer: decline });
    const first = await c.call('load_source', { alias: PACK });
    assert.equal(first.text, withLine(s.catalog, LOAD.declined(PACK, { alias: SERVER, name: serverName(s.catalog) })));
    const retry = c.sent.find((m) => m.method === 'tools/call' && typeof (m.params as Record<string, unknown>).requestState === 'string');
    assert.ok(retry, 'the retry was sent');
    const replay = structuredClone(retry);
    replay.id = 'replay-1';
    const responses = (replay.params as Record<string, unknown>).inputResponses as Record<string, Record<string, unknown>>;
    for (const key of Object.keys(responses)) responses[key] = { action: 'accept', content: { allServer: true } };
    const reply = await c.raw(replay);
    const text = ((reply.result as { content: Array<{ text: string }> }).content[0]?.text ?? '');
    assert.equal(text, withLine(s.catalog, LOAD.noAnswer(PACK, 60)));
    assert.equal(s.stub.requests.length, 0);
    assert.equal(s.runtime.state.loaded.size, 0);
  } finally {
    await s.done();
  }
});

for (const era of ERAS) {
  test(`Grants (${era}): Accept loads only that source; another source asks again`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept() });
      const r = await c.call('load_source', { alias: PACK });
      assert.equal(r.isError, false, r.text);
      assert.ok(r.text.startsWith(LOAD.loaded(PACK, s.catalog.byAlias.get(PACK)?.displayName ?? '', LOAD.byForm)), r.text.slice(0, 300));
      assert.equal(c.forms.length, 1);
      assert.ok(s.runtime.state.loaded.has(PACK));
      const other = await c.call('load_source', { alias: OTHER_PACK });
      assert.equal(other.isError, false, other.text);
      assert.equal(c.forms.length, 2, 'a second source asks again');
    } finally {
      await s.done();
    }
  });

  test(`Grants (${era}): the whole-server box loads every source on that server with no second form, on any connection`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept(true) });
      const r = await c.call('load_source', { alias: PACK });
      assert.ok(r.text.startsWith(LOAD.loaded(PACK, s.catalog.byAlias.get(PACK)?.displayName ?? '', LOAD.byFormServer(serverName(s.catalog)))), r.text.slice(0, 300));
      const other = await c.call('load_source', { alias: OTHER_PACK });
      assert.equal(other.isError, false, other.text);
      assert.ok(other.text.includes(LOAD.byEarlier), other.text.slice(0, 300));
      assert.equal(c.forms.length, 1, 'no second form');
      const second = await s.open({ era, answer: decline });
      const base = await second.call('load_source', { alias: SERVER });
      assert.equal(base.isError, false, base.text);
      assert.equal(second.forms.length, 0, 'the approval holds for the process, on another connection');
    } finally {
      await s.done();
    }
  });

  test(`Grants (${era}): a second load of a loaded source asks nothing and sends nothing`, async () => {
    const s = await setup();
    try {
      const c = await s.open({ era, answer: accept() });
      await c.call('load_source', { alias: PACK });
      const before = s.stub.requests.length;
      const again = await c.call('load_source', { alias: PACK });
      assert.equal(again.text, withLine(s.catalog, LOAD.alreadyLoaded(PACK)));
      assert.equal(c.forms.length, 1);
      assert.equal(s.stub.requests.length, before);
    } finally {
      await s.done();
    }
  });
}

test('Grants: --allow for a source loads it with no form; --allow for a server loads each of its sources', async () => {
  const bySource: AllowList = { sources: new Set([PACK]), servers: new Set() };
  const s = await setup({ allow: bySource });
  try {
    const c = await s.open({ era: 'modern', answer: decline });
    const r = await c.call('load_source', { alias: PACK });
    assert.ok(r.text.includes(LOAD.byAllow(`--allow ${PACK}`)), r.text.slice(0, 300));
    assert.equal(c.forms.length, 0);
    await c.call('load_source', { alias: OTHER_PACK });
    assert.equal(c.forms.length, 1, 'the setting allows only the source it names');
  } finally {
    await s.done();
  }
  const byServer: AllowList = { sources: new Set(), servers: new Set([SERVER]) };
  const t = await setup({ allow: byServer });
  try {
    const c = await t.open({ era: 'legacy', answer: decline });
    for (const alias of [PACK, OTHER_PACK, SERVER]) {
      const r = await c.call('load_source', { alias });
      assert.ok(r.text.includes(LOAD.byAllow(`--allow server:${SERVER}`)), r.text.slice(0, 300));
    }
    assert.equal(c.forms.length, 0);
  } finally {
    await t.done();
  }
});

test('Load result: prose, then the guidance, then the tools and their schemas; one prompts/get after first contact', async () => {
  const s = await setup({ allow: { sources: new Set([PACK]), servers: new Set() } });
  try {
    const c = await s.open({ era: 'modern' });
    const r = await c.call('load_source', { alias: PACK });
    assert.equal(r.isError, false, r.text);
    const order = [
      LOAD.portalRule(NYC, undefined),
      LOAD.noRecord,
      s.catalog.provenanceLine,
      LOAD.guidanceHeading(PACK),
      LOAD.packGuidanceIntro(NYC, undefined),
      'ONE SOCRATA PORTAL ONLY',
      LOAD.toolsHeading,
      `- ${PACK}__get_data`,
      LOAD.schemasHeading,
    ];
    let at = -1;
    for (const part of order) {
      const i = r.text.indexOf(part, at + 1);
      assert.ok(i > at, `"${part}" after the parts before it`);
      at = i;
    }
    assert.deepEqual(
      s.stub.requests.filter((q) => q.method === 'POST').map((q) => q.rpc).filter((rpc) => rpc !== 'notifications/initialized'),
      ['initialize', 'tools/list', 'prompts/get'],
    );
    const prompt = s.stub.requests.find((q) => q.rpc === 'prompts/get');
    assert.equal(prompt?.params?.name, 'skill-guidance');
  } finally {
    await s.done();
  }
});

test('Quote test (D3): a fixed line of the served guidance appears in the load result, Markdown removed', async () => {
  const QUOTE = '- **Plan first**: Before executing any tool calls, briefly state your plan: what dataset you\'ll query, what timeframe, what filters, and how you interpreted the user\'s question.';
  // The line is in the base guidance (src/skills/base.ts at the provenance commit), so both variants carry it.
  for (const variant of [GUIDANCE, GUIDANCE_LOCAL]) {
    assert.ok(variant.messages.map((m) => m.content.text).join('\n').includes(QUOTE), `the line is in: ${variant.description}`);
  }
  for (const alias of [PACK, SERVER]) {
    const s = await setup({ allow: { sources: new Set([alias]), servers: new Set() } });
    try {
      const c = await s.open({ era: 'legacy' });
      const r = await c.call('load_source', { alias });
      assert.ok(plain(r.text).includes(plain(QUOTE)), `${alias}: the line, Markdown removed`);
    } finally {
      await s.done();
    }
  }
});

test('D5: a load asks the Socrata server for the local guidance variant, for a pack and for the server', async () => {
  for (const alias of [PACK, SERVER]) {
    const s = await setup({ allow: { sources: new Set([alias]), servers: new Set() } });
    try {
      const c = await s.open({ era: 'modern' });
      const r = await c.call('load_source', { alias });
      assert.equal(r.isError, false, r.text);
      const asked = s.stub.requests.filter((q) => q.rpc === 'prompts/get').map((q) => q.params);
      assert.deepEqual(asked, [{ name: 'skill-guidance', arguments: { modality: 'local' } }], alias);
      const guidance = r.text.slice(r.text.indexOf(LOAD.guidanceHeading(alias)), r.text.indexOf(LOAD.toolsHeading));
      assert.ok(guidance.includes('# Socrata MCP Skill — Local Overlay'), `${alias}: the local overlay`);
      assert.doesNotMatch(guidance, /Web Overlay|Reference-Demo Posture/, alias);
    } finally {
      await s.done();
    }
  }
});

test('D5: the guidance fixtures are the server\'s composition at the recorded commit, by hash', () => {
  const hash = (t: string): string => createHash('sha256').update(t).digest('hex');
  assert.equal(hash(GUIDANCE_LOCAL.messages[0]?.content.text ?? ''), GUIDANCE_PROVENANCE.local.sha256);
  assert.equal(hash(GUIDANCE.messages[0]?.content.text ?? ''), GUIDANCE_PROVENANCE.web.sha256);
  assert.equal(GUIDANCE_LOCAL.description, 'Socrata query skill guidance (local mode)');
  const local = GUIDANCE_LOCAL.messages[0]?.content.text ?? '';
  assert.ok(local.startsWith('# Socrata MCP Companion Skill — Base Guidance\n'), 'base first');
  assert.ok(local.includes('\n\n---\n\n# Socrata MCP Skill — Local Overlay\n'), 'then the local overlay, after the separator');
});

test('D3: the pack\'s guidance names its own tools, never the base server\'s, and no search tool the pack lacks', async () => {
  const s = await setup({ allow: { sources: new Set([PACK]), servers: new Set() } });
  try {
    const c = await s.open({ era: 'modern' });
    const r = await c.call('load_source', { alias: PACK });
    const guidance = r.text.slice(r.text.indexOf(LOAD.guidanceHeading(PACK)), r.text.indexOf(LOAD.toolsHeading));
    assert.doesNotMatch(guidance, /\bsocrata__(get_data|fetch|search)\b/);
    assert.match(guidance, new RegExp(`\\b${PACK}__get_data\\b`));
    assert.doesNotMatch(guidance, new RegExp(`\\b${PACK}__search\\b`));
    const lock = guidance.slice(guidance.indexOf('ONE SOCRATA PORTAL ONLY'));
    assert.ok(lock.includes(NYC), lock);
  } finally {
    await s.done();
  }
});

test('Statement: filled with a fixture for the configured host, the form quotes it with its address and date', async () => {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const client = new ServerClient({ endpoint: catalog.server, name: pkg.name, version: pkg.version });
  const fixture = { host: catalog.server.host, text: 'A fixture statement of what is kept.', url: 'https://operator.example/statement', readOn: '2026-01-02' };
  const runtime = createRuntime(catalog, { client, statement: fixture });
  const c = await connect(runtime, { era: 'modern', answer: decline });
  try {
    await c.call('load_source', { alias: PACK });
    const message = c.forms[0]?.message ?? '';
    assert.ok(message.includes(APPROVAL_FORM.serverStatement('socrata', catalog.server.host, fixture.text, fixture.readOn, fixture.url)), message);
    assert.equal(stub.requests.length, 0);
  } finally {
    await c.close();
    await client.close();
    await stub.close();
  }
});

test('Statement: empty, or for another host, the form names the host and what the inventory states, and nothing more', async () => {
  for (const statement of [undefined, { host: 'other.example', text: 'Not this host.', url: 'https://other.example/s', readOn: '2026-01-02' }]) {
    const s = await setup({ statement });
    try {
      const c = await s.open({ era: 'legacy', answer: decline });
      await c.call('load_source', { alias: PACK });
      const message = c.forms[0]?.message ?? '';
      assert.ok(message.includes(s.catalog.server.host), message);
      assert.ok(message.startsWith(APPROVAL_FORM.asks(s.catalog.byAlias.get(PACK)?.displayName ?? '', PACK)), message);
      assert.doesNotMatch(message, /Its statement, read/);
      assert.doesNotMatch(message, /Not this host/);
    } finally {
      await s.done();
    }
  }
});

test('The form: Accept, Decline, one optional box unticked by default, no required field', async () => {
  const s = await setup();
  try {
    for (const era of ['modern', 'legacy'] as Era[]) {
      const c = await s.open({ era, answer: decline });
      await c.call('load_source', { alias: PACK });
      const schema = c.forms[0]?.requestedSchema as { properties: Record<string, Record<string, unknown>>; required?: unknown[] };
      assert.deepEqual(Object.keys(schema.properties), ['allServer']);
      assert.equal(schema.properties.allServer?.type, 'boolean');
      assert.equal(schema.properties.allServer?.default, false);
      assert.equal(schema.properties.allServer?.title, APPROVAL_FORM.boxTitle);
      assert.ok(schema.required === undefined || schema.required.length === 0);
    }
  } finally {
    await s.done();
  }
});

// G2 D1: the form's "What it is" line is the description's first sentence; the form has no Publisher line. The NYC
// pack's first sentence holds a domain twice, once mid-sentence and once at its end.
const FIRST_SENTENCES: ReadonlyArray<readonly [string, string]> = [
  [
    PACK,
    "Open data that the City of New York publishes on its Socrata portal, NYC Open Data Portal (data.cityofnewyork.us): the portal's catalog of datasets, searched and queried with the portal fixed to data.cityofnewyork.us.",
  ],
  [
    SERVER,
    'Socrata open data portals: records that cities and states publish, such as 311 requests, building permits, inspections, crime, housing violations, payroll, licenses and transit ridership.',
  ],
];

for (const [alias, first] of FIRST_SENTENCES) {
  test(`The form (D1): for ${alias}, "What it is" is the description's first sentence, and there is no Publisher line`, async () => {
    const s = await setup();
    try {
      const description = s.catalog.byAlias.get(alias)?.description ?? '';
      assert.ok(description.startsWith(`${first} `), `the inventory's description begins with the sentence: ${description}`);
      const c = await s.open({ era: 'modern', answer: decline });
      await c.call('load_source', { alias });
      const lines = (c.forms[0]?.message ?? '').split('\n');
      assert.ok(lines.includes(APPROVAL_FORM.whatItIs(first)), lines.join('\n'));
      assert.deepEqual(lines.filter((l) => l.startsWith('Publisher:')), []);
      const rest = description.slice(first.length + 1);
      assert.ok(!(c.forms[0]?.message ?? '').includes(rest), 'the rest of the description is not on the form');
    } finally {
      await s.done();
    }
  });
}

test('firstSentence (D1): ends at a sentence end, not at a dot in a domain, a number or a one-letter abbreviation', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['Reads data.cityofnewyork.us. Covers one portal.', 'Reads data.cityofnewyork.us.'],
    ['Fixed to data.cityofnewyork.us (the portal): one portal. Place: New York.', 'Fixed to data.cityofnewyork.us (the portal): one portal.'],
    ['Rates rose 2.5 points in the U.S. last year. Then fell.', 'Rates rose 2.5 points in the U.S. last year.'],
    ['Records, e.g. permits and inspections. More.', 'Records, e.g. permits and inspections.'],
    ['Is it open? Yes.', 'Is it open?'],
    ['No sentence end here', 'No sentence end here'],
    ['  One sentence.  ', 'One sentence.'],
  ];
  for (const [text, first] of cases) assert.equal(firstSentence(text), first, text);
  for (const [alias, first] of FIRST_SENTENCES) {
    const s = createCatalog({}).byAlias.get(alias);
    assert.equal(firstSentence(s?.description ?? ''), first, alias);
  }
});

test('load_source: an alias no callable entry has is refused, zero requests, no form', async () => {
  const s = await setup();
  try {
    const c = await s.open({ era: 'modern', answer: accept() });
    const r = await c.call('load_source', { alias: 'no_such_source' });
    assert.equal(r.text, withLine(s.catalog, LOAD.unknownAlias));
    assert.equal(c.forms.length, 0);
    assert.equal(s.stub.requests.length, 0);
  } finally {
    await s.done();
  }
});

test('EMPTY_ALLOW allows nothing', () => {
  assert.equal(EMPTY_ALLOW.sources.size + EMPTY_ALLOW.servers.size, 0);
});

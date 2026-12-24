// AC12, the full matrix: with the release's defaults, and with each of a non-default --server, --ckan-server,
// --inventory and --router alone and all together, every describe_source result (found and not) and every load_source result
// (loaded, already loaded, the form, declined, cancelled, no answer, needs-allow, unknown alias, failed) carries the
// run's provenance line: the inventory's id, version and canonical hash, the router's version and both servers' addresses, each item marked
// exactly when its setting is not the release's default. The startup line for the same settings is in
// test/provenance.test.ts. The client sends only to a local stub on 127.0.0.1, whatever address the catalog names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalJson, sha256Hex } from '@typedstandards/civic-typed-router';
import { createCatalog, type Catalog } from '../dist/catalog.js';
import { ServerClient } from '../dist/client.js';
import { describeSource } from '../dist/describe.js';
import { loadRouterBuild } from '../dist/router.js';
import { createRuntime, type RuntimeOptions } from '../dist/server.js';
import type { Settings } from '../dist/settings.js';
import { DEFAULT_CKAN_SERVER, DEFAULT_SERVER } from '../dist/settings.js';
import { LOAD, NOT_DEFAULT_INVENTORY, NOT_DEFAULT_ROUTER_SET, NOT_DEFAULT_SERVER } from '../dist/words.js';
import { at } from './root.js';
import { connect, ERAS, type Connection, type ConnectOptions } from './mcp.js';
import { startStub, type StubOptions } from './stub.js';

const STATED_HASH = '78457cdb578e8217352d587d8cf3391e547014c91335c0cdca95bf4296bb67c1';
const PACK = 'data_cityofnewyork_us';
const SERVER = 'socrata';
const OWN_SERVER = 'http://127.0.0.1:9/mcp';
const OWN_CKAN_SERVER = 'http://127.0.0.1:10/mcp';
const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const routerVersion = (JSON.parse(readFileSync(at('node_modules', '@typedstandards', 'civic-typed-router', 'package.json'), 'utf8')) as { version: string })
  .version;
const raw = JSON.parse(readFileSync(at('inventory', 'civic-inventory.json'), 'utf8')) as { id: string; version: string };

type Item = 'inventory' | 'router' | 'server' | 'ckanServer';
const ITEMS: readonly Item[] = ['inventory', 'router', 'server', 'ckanServer'];
const MARKS: Record<Item, string> = { inventory: NOT_DEFAULT_INVENTORY, router: NOT_DEFAULT_ROUTER_SET, server: NOT_DEFAULT_SERVER, ckanServer: "[not the release's default: a server address set with --ckan-server]" };

interface Case {
  readonly name: string;
  readonly marked: readonly Item[];
}
const CASES: readonly Case[] = [
  { name: 'defaults', marked: [] },
  { name: '--server', marked: ['server'] },
  { name: '--ckan-server', marked: ['ckanServer'] },
  { name: '--inventory', marked: ['inventory'] },
  { name: '--router', marked: ['router'] },
  { name: 'all four', marked: ['inventory', 'router', 'server', 'ckanServer'] },
];

interface Fixture {
  readonly inventory: string;
  readonly inventoryHash: string;
  readonly inventoryVersion: string;
  readonly router: string;
  close(): void;
}

function fixture(): Fixture {
  const dir = mkdtempSync(path.join(tmpdir(), 'civic-ai-tools-mcp-matrix-'));
  const copy = structuredClone(raw);
  copy.version = `${copy.version}-own`;
  const inventory = path.join(dir, 'inventory.json');
  writeFileSync(inventory, JSON.stringify(copy, null, 2));
  const router = path.join(dir, 'router');
  cpSync(at('node_modules', '@typedstandards', 'civic-typed-router'), router, { recursive: true });
  return {
    inventory,
    inventoryHash: sha256Hex(canonicalJson(copy)),
    inventoryVersion: copy.version,
    router,
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function catalogFor(c: Case, f: Fixture): Promise<Catalog> {
  const settings: { server?: string; ckanServer?: string; inventoryPath?: string } = {};
  if (c.marked.includes('ckanServer')) settings.ckanServer = OWN_CKAN_SERVER;
  if (c.marked.includes('server')) settings.server = OWN_SERVER;
  if (c.marked.includes('inventory')) settings.inventoryPath = f.inventory;
  const build = c.marked.includes('router') ? await loadRouterBuild(f.router) : undefined;
  return createCatalog(settings as Settings, build);
}

/** The line names the inventory and router this case runs on, and marks exactly the case's items. */
function assertLine(line: string, c: Case, f: Fixture): void {
  const m = /^(Inventory .*); (router .*); (Socrata server .*); (CKAN server .*)$/.exec(line);
  assert.ok(m !== null, `${c.name}: four items in: ${line}`);
  const parts: Record<Item, string> = { inventory: m[1] ?? '', router: m[2] ?? '', server: m[3] ?? '', ckanServer: m[4] ?? '' };
  const own = c.marked.includes('inventory');
  assert.ok(
    parts.inventory.startsWith(`Inventory ${raw.id} ${own ? f.inventoryVersion : raw.version} (canonical hash ${own ? f.inventoryHash : STATED_HASH})`),
    `${c.name}: ${parts.inventory}`,
  );
  assert.ok(parts.router.startsWith(`router ${routerVersion}`), `${c.name}: ${parts.router}`);
  assert.ok(parts.server.startsWith(`Socrata server ${c.marked.includes('server') ? OWN_SERVER : DEFAULT_SERVER}`), `${c.name}: ${parts.server}`);
  assert.ok(parts.ckanServer.startsWith(`CKAN server ${c.marked.includes('ckanServer') ? OWN_CKAN_SERVER : DEFAULT_CKAN_SERVER}`), `${c.name}: ${parts.ckanServer}`);
  for (const item of ITEMS) {
    if (c.marked.includes(item)) assert.ok(parts[item].includes(MARKS[item]), `${c.name}: ${item} marked: ${parts[item]}`);
    else assert.doesNotMatch(parts[item], /not the release's default/, `${c.name}: ${item} not marked`);
  }
}

/** A runtime over `catalog` whose client sends only to a local stub (or to nothing that listens). */
async function withRuntime(
  catalog: Catalog,
  run: (open: (o: ConnectOptions) => Promise<Connection>) => Promise<void>,
  options: { stub?: StubOptions; runtime?: Omit<RuntimeOptions, 'client'>; nowhere?: boolean } = {},
): Promise<void> {
  const stub = await startStub(options.stub);
  const client = new ServerClient({ endpoint: new URL(options.nowhere === true ? OWN_SERVER : stub.url), name: pkg.name, version: pkg.version });
  const runtime = createRuntime(catalog, { ...options.runtime, client });
  const opened: Connection[] = [];
  try {
    await run(async (o) => {
      const c = await connect(runtime, o);
      opened.push(c);
      return c;
    });
  } finally {
    for (const c of opened) await c.close();
    await client.close();
    await stub.close();
  }
}

const serverName = (catalog: Catalog): string => catalog.byAlias.get(SERVER)?.displayName ?? '';

for (const c of CASES) {
  test(`AC12 (${c.name}): describe_source, found and not, ends with the line`, async () => {
    const f = fixture();
    try {
      const catalog = await catalogFor(c, f);
      assertLine(catalog.provenanceLine, c, f);
      for (const alias of [SERVER, PACK, 'no_such_source']) {
        const text = describeSource(catalog, alias).text;
        assert.equal(text.split('\n').at(-1), catalog.provenanceLine, `${c.name}: describe ${alias}`);
      }
    } finally {
      f.close();
    }
  });

  test(`AC12 (${c.name}): load_source's loaded, already-loaded, unknown-alias and needs-allow results carry the line`, async () => {
    const f = fixture();
    try {
      const catalog = await catalogFor(c, f);
      await withRuntime(catalog, async (open) => {
        const bare = await open({ era: 'modern' });
        const unknown = await bare.call('load_source', { alias: 'no_such_source' });
        assert.equal(unknown.text, `${LOAD.unknownAlias}\n\n${catalog.provenanceLine}`, `${c.name}: unknown alias`);
        const needs = await bare.call('load_source', { alias: PACK });
        assert.equal(needs.text, `${LOAD.needsAllow(PACK, { alias: SERVER, name: serverName(catalog) })}\n\n${catalog.provenanceLine}`, `${c.name}: needs-allow`);

        const accepting = await open({ era: 'modern', answer: () => ({ action: 'accept', content: {} }) });
        const loaded = await accepting.call('load_source', { alias: PACK });
        assert.equal(loaded.isError, false, loaded.text);
        const prose = loaded.text.slice(0, loaded.text.indexOf('\n\n'));
        assert.equal(prose.split('\n').at(-1), catalog.provenanceLine, `${c.name}: loaded`);
        assertLine(prose.split('\n').at(-1) ?? '', c, f);
        const again = await accepting.call('load_source', { alias: PACK });
        assert.equal(again.text, `${LOAD.alreadyLoaded(PACK)}\n\n${catalog.provenanceLine}`, `${c.name}: already loaded`);
      });
    } finally {
      f.close();
    }
  });

  for (const era of ERAS) {
    test(`AC12 (${c.name}, ${era}): the form, and the declined, cancelled and no-answer results, carry the line`, async () => {
      const f = fixture();
      let clock = 1_000_000;
      try {
        const catalog = await catalogFor(c, f);
        await withRuntime(
          catalog,
          async (open) => {
            const declining = await open({ era, answer: () => ({ action: 'decline' }) });
            const d = await declining.call('load_source', { alias: PACK });
            assert.equal(d.text, `${LOAD.declined(PACK, { alias: SERVER, name: serverName(catalog) })}\n\n${catalog.provenanceLine}`, `${c.name}: declined`);
            const form = declining.forms[0]?.message ?? '';
            assert.equal(form.split('\n').at(-1), catalog.provenanceLine, `${c.name}: the form`);

            const cancelling = await open({ era, answer: () => ({ action: 'cancel' }) });
            const k = await cancelling.call('load_source', { alias: PACK });
            assert.equal(k.text, `${LOAD.cancelled(PACK)}\n\n${catalog.provenanceLine}`, `${c.name}: cancelled`);

            const late = await open({
              era,
              answer: () => {
                clock += 60_001;
                return { action: 'accept', content: {} };
              },
            });
            const n = await late.call('load_source', { alias: PACK });
            assert.equal(n.text, `${LOAD.noAnswer(PACK, 60)}\n\n${catalog.provenanceLine}`, `${c.name}: no answer`);
          },
          { runtime: { now: () => clock } },
        );
      } finally {
        f.close();
      }
    });
  }

  test(`AC12 (${c.name}): a failed load, for differing pins or a server that cannot be reached, carries the line`, async () => {
    const f = fixture();
    try {
      const catalog = await catalogFor(c, f);
      const allow = { sources: new Set([PACK]), servers: new Set<string>() };
      await withRuntime(
        catalog,
        async (open) => {
          const r = await (await open({ era: 'legacy' })).call('load_source', { alias: PACK });
          assert.equal(r.isError, true, r.text);
          assert.match(r.text, /serverVersion is "9\.9\.9" at the server/);
          assert.equal(r.text.split('\n').at(-1), catalog.provenanceLine, `${c.name}: pins differ`);
        },
        { stub: { serverInfo: { name: 'socrata-mcp-server', version: '9.9.9' } }, runtime: { allow } },
      );
      await withRuntime(
        catalog,
        async (open) => {
          const r = await (await open({ era: 'legacy' })).call('load_source', { alias: PACK });
          assert.equal(r.isError, true, r.text);
          assert.ok(r.text.startsWith(`${PACK} was not loaded. The Socrata server could not be reached`), r.text);
          assert.equal(r.text.split('\n').at(-1), catalog.provenanceLine, `${c.name}: not reached`);
        },
        { runtime: { allow }, nowhere: true },
      );
    } finally {
      f.close();
    }
  });
}

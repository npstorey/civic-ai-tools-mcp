// AC6: the vendored inventory's canonical hash is the stated one, the router loads it,
// and the callable count is computed from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonicalJson, sha256Hex } from '@typedstandards/civic-typed-router';
import { INVENTORY_PATH, loadInventory } from '../dist/inventory.js';
import { at } from './root.js';

/** The canonical hash this release states for the vendored file (hub tag civic-inventory/2026-12-20.1). */
const STATED_HASH = '78457cdb578e8217352d587d8cf3391e547014c91335c0cdca95bf4296bb67c1';

const FILE = at('inventory', 'civic-inventory.json');
const raw: unknown = JSON.parse(readFileSync(FILE, 'utf8'));

interface RawEntry {
  readonly id: string;
  readonly kind: string;
  readonly sourceId: string;
  readonly base?: unknown;
}
function rawEntries(doc: unknown): RawEntry[] {
  assert.ok(typeof doc === 'object' && doc !== null && 'entries' in doc && Array.isArray(doc.entries));
  return doc.entries as RawEntry[];
}

test('the package loads the vendored file', () => {
  assert.equal(INVENTORY_PATH, FILE);
});

test('C1: the canonical hash equals the sidecar and the stated hash', () => {
  const computed = sha256Hex(canonicalJson(raw));
  const sidecar = readFileSync(`${FILE}.sha256`, 'utf8').trim();
  assert.equal(computed, sidecar);
  assert.equal(computed, STATED_HASH);
  assert.equal(loadInventory().hash, STATED_HASH);
});

test('C2: the manifest and the router build, one manifest entry per inventory entry', () => {
  const loaded = loadInventory();
  const ids = rawEntries(raw).map((e) => e.id);
  assert.deepEqual(loaded.manifest.map((e) => e.id), ids);
  assert.equal(loaded.router.manifest.length, ids.length);
});

test('C3: the callable count equals one derived from the raw kind and base fields', () => {
  const entries = rawEntries(raw);
  const [server, ...others] = entries.filter((e) => e.kind === 'server' && e.sourceId === 'socrata');
  const [ckan, ...otherCkan] = entries.filter((e) => e.kind === 'server' && e.sourceId === 'ckan-server');
  assert.ok(server !== undefined && ckan !== undefined);
  assert.deepEqual([...others, ...otherCkan], []);
  const packs = entries.filter((e) => e.kind === 'pack' && e.base === server.id);
  const expected = [server.sourceId, ckan.sourceId, ...packs.map((e) => e.sourceId)].sort();

  const loaded = loadInventory();
  assert.equal(loaded.callableCount, expected.length);
  assert.deepEqual(loaded.callable.map((e) => e.sourceId).sort(), expected);
});

// C5: the package's words. Every string literal in src/words.ts holds no number, the tool words say "inventory"
// and give the counts derived from the file, "directory" appears only in the sentence that says its servers are
// not reached, and no word names a client other than Claude Code. P4: the approval and outcome words (D1, D2) and the
// pack guidance's portal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createCatalog } from '../dist/catalog.js';
import { FIND_TOP } from '../dist/find.js';
import { ServerClient } from '../dist/client.js';
import { composeGuidance } from '../dist/load.js';
import { packFilterOf } from '../dist/pack-filter.js';
import { PORTAL_TOP } from '../dist/portals.js';
import { createRuntime } from '../dist/server.js';
import { APPROVAL_FORM, APPROVAL_SCOPE, DESCRIBE_TOOL, DIRECTORY_NOT_REACHED, FIND_TOOL, LOAD, LOAD_TOOL, notCallable } from '../dist/words.js';
import { at } from './root.js';
import { startStub } from './stub.js';

interface Literal {
  readonly text: string;
  /** The top-level declaration the literal sits in. */
  readonly owner: string;
}

function literals(): Literal[] {
  const file = at('src', 'words.ts');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const out: Literal[] = [];
  const ownerOf = (node: ts.Node): string => {
    let n: ts.Node = node;
    while (n.parent !== source) n = n.parent;
    if (ts.isVariableStatement(n)) return n.declarationList.declarations.map((d) => d.name.getText(source)).join(',');
    if (ts.isFunctionDeclaration(n)) return n.name?.getText(source) ?? '';
    return '';
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      out.push({ text: node.text, owner: ownerOf(node) });
    }
    ts.forEachChild(node, visit);
  };
  // Template spans' heads, middles and tails are reached through their parents.
  visit(source);
  return out;
}

const raw = JSON.parse(readFileSync(at('inventory', 'civic-inventory.json'), 'utf8')) as {
  entries: Array<{ kind: string; sourceId: string; id: string; base?: string }>;
};

test('C5: no string literal in src/words.ts holds a number', () => {
  const all = literals();
  assert.ok(all.length > 20, 'the literals were read');
  assert.deepEqual(all.filter((l) => /\d/.test(l.text)), []);
});

test('C5: "directory" appears only in the sentence that says its servers are not reached', () => {
  const named = literals().filter((l) => /director(y|ies)/i.test(l.text));
  assert.ok(named.length > 0);
  assert.deepEqual([...new Set(named.map((l) => l.owner))], ['DIRECTORY_NOT_REACHED']);
  assert.match(DIRECTORY_NOT_REACHED, /are not reached/);
});

/** A text's sentences: each ends at a full stop or semicolon followed by a space, or at the end. */
const sentences = (text: string): string[] => text.split(/(?<=[.;])\s+/).filter((x) => x !== '');

test('C5: a sentence that names the directory holds no count and no inventory entries', () => {
  // The directory is a separate list, not in the inventory file: no number of it can be derived, and no sentence
  // may tie it to the inventory's entries.
  const find = FIND_TOOL.description(createCatalog({}).counts, FIND_TOP, PORTAL_TOP);
  const named = [find, ...literals().map((l) => l.text)].flatMap(sentences).filter((x) => /director(y|ies)/i.test(x));
  assert.ok(named.length > 0, 'a sentence names the directory');
  assert.deepEqual(named.filter((x) => /\d|\bentr(y|ies)\b|\$\{/.test(x)), []);
  assert.ok(named.some((x) => /not reached/.test(x)), 'the directory sentence says its servers are not reached');
});

test('C5: the tool words say "inventory" and give the counts derived from the file', () => {
  const server = raw.entries.find((e) => e.kind === 'server' && e.sourceId === 'socrata');
  assert.ok(server);
  const packs = raw.entries.filter((e) => e.kind === 'pack' && e.base === server.id).length;
  // The packs, the Socrata server and the CKAN server.
  const callable = packs + 2;
  const notReached = raw.entries.length - callable;
  const catalog = createCatalog({});
  assert.deepEqual(catalog.counts, { callable, packs, notReached });

  const find = FIND_TOOL.description(catalog.counts, FIND_TOP, PORTAL_TOP);
  assert.match(find, /inventory/);
  assert.ok(find.includes(`${callable} inventory entries`), find);
  assert.ok(find.includes(`${packs} portal packs`), find);
  assert.ok(find.includes(notCallable(catalog.counts)), find);
  assert.ok(find.includes(DIRECTORY_NOT_REACHED), find);
  assert.ok(find.includes(`other ${notReached} entries`), find);
  assert.match(DESCRIBE_TOOL.description, /inventory/);
});

test('C5 (P4: Claude Code only): no word names a client other than Claude Code', () => {
  const clients = /claude|cursor|vs ?code|visual studio|desktop|copilot|chatgpt|windsurf|zed\b/i;
  assert.deepEqual(literals().filter((l) => clients.test(l.text.replaceAll('Claude Code', ''))), []);
  assert.ok(literals().some((l) => l.text.includes('Claude Code')), 'the approval scope names Claude Code');
});

test('P4 words: no word says an approval lasts "for this question"', () => {
  assert.deepEqual(literals().filter((l) => /for this question/i.test(l.text)), []);
});

test('P4 words (D1): the approval scope is the life of the app, and every approval and outcome text names it', () => {
  assert.equal(APPROVAL_SCOPE, 'until the app is closed (in Claude Code, until it exits)');
  const base = { alias: 'socrata', name: 'Socrata MCP server' };
  const texts = [
    LOAD_TOOL.description,
    APPROVAL_FORM.choices(60),
    APPROVAL_FORM.boxDescription(base.name, 'host.example'),
    LOAD.byForm,
    LOAD.byFormServer(base.name),
    LOAD.byAllow('--allow socrata'),
    LOAD.byEarlier,
    LOAD.alreadyLoaded('a'),
    LOAD.declined('a', base),
    LOAD.declined('a', undefined),
    LOAD.cancelled('a'),
    LOAD.noAnswer('a', 60),
  ];
  for (const t of texts) assert.ok(t.includes(APPROVAL_SCOPE), t);
});

test('P4 words (D2): the declined text for a pack names its base server and says not to load it for the same portal', () => {
  const text = LOAD.declined('data_cityofnewyork_us', { alias: 'socrata', name: 'Socrata MCP server' });
  assert.ok(text.includes('do not load socrata (Socrata MCP server), the server it runs on, to reach the same portal'), text);
  assert.ok(text.includes('Do not call load_source for it again'), text);
  assert.doesNotMatch(LOAD.declined('socrata', undefined), /the server it runs on/);
});

test('P4 words: decline, cancel and no answer each have their own text, and each says nothing was sent', () => {
  const texts = [LOAD.declined('a', undefined), LOAD.cancelled('a'), LOAD.noAnswer('a', 60), LOAD.needsAllow('a', { alias: 's', name: 'S' })];
  assert.equal(new Set(texts).size, texts.length);
  for (const t of texts) assert.match(t, /nothing was sent/, t);
});

test('P4 words: the pack guidance names no other portal on a line that names the pack\'s tools', async () => {
  const stub = await startStub();
  const catalog = createCatalog({ server: stub.url });
  const client = new ServerClient({ endpoint: catalog.server, name: 'test', version: '0.0.0' });
  const runtime = createRuntime(catalog, { client });
  try {
    for (const entry of catalog.byAlias.values()) {
      if (entry.base === undefined) continue;
      const portal = packFilterOf(entry)?.portal;
      assert.ok(portal !== undefined, `${entry.alias}: a portal`);
      const { text } = await composeGuidance(runtime, entry);
      const toolName = new RegExp(`\\b${entry.alias}__\\w+`);
      const otherPortal = /(?<![\w.-])(?:[a-z0-9-]+\.)+(?:gov|org|us|com|net|io)(?![\w-])/gi;
      const lines = text.split('\n').filter((line) => toolName.test(line));
      assert.ok(lines.length > 0, `${entry.alias}: the guidance names its tools`);
      for (const line of lines) {
        const own: string = portal ?? '';
        const named: string[] = (line.match(otherPortal) ?? []).filter((d: string) => d.toLowerCase() !== own.toLowerCase());
        assert.deepEqual(named, [], `${entry.alias}: ${line}`);
      }
      assert.doesNotMatch(text, /\bsocrata__(get_data|fetch|search)\b/, entry.alias);
    }
  } finally {
    await client.close();
    await stub.close();
  }
});

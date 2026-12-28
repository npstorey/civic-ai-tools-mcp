// AC10: the tarball lists exactly package.json, the built dist/ files (one .js and one .d.ts per src/ module), the
// inventory file and the list of CKAN portals with their .sha256 sidecars, the notice of the registry the list comes
// from, and the four documents. The publish script checks the pack with the same list function
// (scripts/publish-lib.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { expectedPackFiles, packListProblems, srcModules } from '../scripts/publish-lib.mjs';
import { ROOT } from './root.js';

function packedFiles(): string[] {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  const parsed = JSON.parse(out) as Array<{ files: Array<{ path: string }> }>;
  assert.equal(parsed.length, 1, 'one package');
  return (parsed[0]?.files ?? []).map((f) => f.path).sort();
}

test('AC10: npm pack lists exactly package.json, dist/ per src/ module, the inventory, the portal list, their sidecars, the notice and four documents', () => {
  const expected = expectedPackFiles(srcModules(ROOT));
  const packed = packedFiles();
  assert.deepEqual(packListProblems(packed, expected), []);
  assert.deepEqual(packed, expected);
  assert.ok(packed.includes('inventory/civic-inventory.json.sha256'), 'the sidecar ships');
  for (const prefix of ['dist-test/', 'scripts/', 'test/', 'src/', 'node_modules/']) {
    assert.deepEqual(packed.filter((f) => f.startsWith(prefix)), [], `nothing under ${prefix}`);
  }
});

test('portal search: npm pack lists the list of CKAN portals, its sidecar and the notice of the registry it comes from', () => {
  const packed = packedFiles().filter((f) => f.startsWith('portals/'));
  assert.deepEqual(packed, ['portals/ckan-portals.json', 'portals/ckan-portals.json.sha256', 'portals/dataportals-registry-LICENSE.txt']);
});

test('AC10: the list function names the modules from src/, and the problems name an extra and a missing file', () => {
  const modules = srcModules(ROOT);
  assert.ok(modules.includes('server') && modules.includes('statement'), modules.join(', '));
  const expected = expectedPackFiles(['a']);
  assert.deepEqual(expected, [
    'CHANGELOG.md',
    'LICENSE',
    'README.md',
    'dist/a.d.ts',
    'dist/a.js',
    'docs/privacy.md',
    'inventory/civic-inventory.json',
    'inventory/civic-inventory.json.sha256',
    'package.json',
    'portals/ckan-portals.json',
    'portals/ckan-portals.json.sha256',
    'portals/dataportals-registry-LICENSE.txt',
  ]);
  assert.deepEqual(packListProblems([...expected, 'scripts/publish.mjs'].filter((f) => f !== 'LICENSE'), expected), [
    'files that should not ship: scripts/publish.mjs',
    'files missing: LICENSE',
  ]);
});

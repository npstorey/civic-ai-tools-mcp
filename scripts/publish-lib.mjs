// The testable parts of scripts/publish.mjs. Importing this module runs nothing; test/pack.test.ts and
// test/publish.test.ts drive it.

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The documents the package carries. */
export const PACKAGE_DOCUMENTS = Object.freeze(['README.md', 'CHANGELOG.md', 'LICENSE', 'docs/privacy.md']);

/** The inventory file and its `.sha256` sidecar, which the server reads at startup. */
export const PACKAGE_INVENTORY = Object.freeze(['inventory/civic-inventory.json', 'inventory/civic-inventory.json.sha256']);

/** The modules under `src/` that the build turns into `dist/` files: every `.ts` file but a declaration file, as a
 *  path under `src/` without its extension, sorted. */
export function srcModules(root) {
  return readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .map((f) => f.split('\\').join('/'))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts'))
    .map((f) => f.slice(0, -'.ts'.length))
    .sort();
}

/**
 * The exact file list of the package's tarball: `package.json`; for each `src/` module, its `dist/` JavaScript and
 * declaration files; the inventory file and its sidecar; and the four documents. Sorted.
 */
export function expectedPackFiles(modules) {
  return [
    'package.json',
    ...modules.flatMap((m) => [`dist/${m}.js`, `dist/${m}.d.ts`]),
    ...PACKAGE_INVENTORY,
    ...PACKAGE_DOCUMENTS,
  ].sort();
}

/** How a packed file list differs from the expected one: the files it has that it should not, then the files it
 *  lacks. Empty when they are the same set. */
export function packListProblems(packed, expected) {
  const have = new Set(packed);
  const want = new Set(expected);
  const extra = [...have].filter((f) => !want.has(f)).sort();
  const missing = [...want].filter((f) => !have.has(f)).sort();
  const problems = [];
  if (extra.length > 0) problems.push(`files that should not ship: ${extra.join(', ')}`);
  if (missing.length > 0) problems.push(`files missing: ${missing.join(', ')}`);
  return problems;
}

// The publish run's parts: typed in publish-lib.d.mts, written in the next commit.
const notYet = () => {
  throw new Error('not written yet');
};
export const REGISTRY = 'https://registry.npmjs.org';
export const DEFAULT_WAIT_SECONDS = 0;
export const USAGE = '';
export const TOOL_NAMES = Object.freeze([]);
export const registryUrl = notYet;
export const registryHeaders = notYet;
export const fetchRegistryDocument = async () => notYet();
export const versionOnRegistry = notYet;
export const localDate = notYet;
export const expectedHeading = notYet;
export const changelogHeadingProblem = notYet;
export const isFullSha = notYet;
export const readBackProblems = notYet;
export const waitDelays = notYet;
export const publishArgs = notYet;
export const oneLine = notYet;
export const parsePublishArgs = notYet;
export const smokeRun = async () => notYet();
export const runPublish = async () => notYet();

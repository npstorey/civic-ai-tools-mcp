// The router build the process runs: the pinned package by default, or another build a person names with --router.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as pinnedModule from '@typedstandards/civic-typed-router';

/** The router's module, as the pinned package types it. Another build is held to the same names. */
export type RouterModule = typeof pinnedModule;

export interface RouterBuild {
  readonly module: RouterModule;
  readonly version: string;
  /** The package directory set with --router; absent for the pinned package. */
  readonly path?: string;
}

const ROUTER_PACKAGE = '@typedstandards/civic-typed-router';

/** The names this package calls on a router build; a build that lacks one is refused at startup. */
const REQUIRED: ReadonlyArray<keyof RouterModule> = [
  'canonicalJson',
  'sha256Hex',
  'civicKinds',
  'manifestFromInventory',
  'createCivicRouter',
  'entryToolsInView',
  'readMcpEnv',
  'resolveCalledName',
  'checkBasePins',
  'portalLockSectionFor',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function versionOf(pkg: unknown, where: string): string {
  if (!isRecord(pkg) || typeof pkg.version !== 'string') throw new Error(`${where}: no string field version`);
  return pkg.version;
}

/** The pinned router package this release depends on. */
export function pinnedRouter(): RouterBuild {
  const pkg: unknown = createRequire(import.meta.url)(`${ROUTER_PACKAGE}/package.json`);
  return { module: pinnedModule, version: versionOf(pkg, `${ROUTER_PACKAGE}/package.json`) };
}

/** The module file a package directory's `package.json` names for an ESM import of its root. */
function entryOf(pkg: Record<string, unknown>): string {
  const root = isRecord(pkg.exports) ? pkg.exports['.'] : pkg.exports;
  if (typeof root === 'string') return root;
  if (isRecord(root)) {
    for (const key of ['import', 'default']) {
      const value = root[key];
      if (typeof value === 'string') return value;
    }
  }
  if (typeof pkg.main === 'string') return pkg.main;
  throw new Error('package.json names no entry module');
}

/** Loads another build of the router from its package directory. Throws, naming what is missing, when the
 *  directory is not a router build. */
export async function loadRouterBuild(dir: string): Promise<RouterBuild> {
  const root = path.resolve(dir);
  const pkg: unknown = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (!isRecord(pkg)) throw new Error('package.json is not an object');
  const version = versionOf(pkg, 'package.json');
  const loaded: unknown = await import(pathToFileURL(path.join(root, entryOf(pkg))).href);
  if (!isRecord(loaded)) throw new Error('the entry module exports nothing');
  const missing = REQUIRED.filter((name) => typeof loaded[name] !== 'function');
  if (missing.length > 0) throw new Error(`the build does not export ${missing.join(', ')}`);
  if (!isRecord(loaded.SOCRATA_ENTRY)) throw new Error('the build does not export SOCRATA_ENTRY');
  if (typeof loaded.CKAN_SERVER_SOURCE_ID !== 'string') throw new Error('the build does not export CKAN_SERVER_SOURCE_ID');
  return { module: loaded as unknown as RouterModule, version, path: root };
}

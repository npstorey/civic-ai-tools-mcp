// The person's settings, read from the command line. Version 1 reads no credential.
import { SETTINGS } from './words.js';

/** The release's default Socrata server address: the one constant a release changes to move it. */
export const DEFAULT_SERVER = 'https://socrata-mcp.civicaitools.org/mcp';
/** The same for the CKAN server. */
export const DEFAULT_CKAN_SERVER = 'https://ckan-mcp.civicaitools.org/mcp';

export interface Settings {
  /** An inventory file of the person's own; absent, the one this package carries. */
  readonly inventoryPath?: string;
  /** A Socrata server of the person's own, as a full address; absent, `DEFAULT_SERVER`. */
  readonly server?: string;
  /** A CKAN server of the person's own, as a full address; absent, `DEFAULT_CKAN_SERVER`. */
  readonly ckanServer?: string;
  /** Another build of the router (the path of its package), loaded in place of the pinned one. */
  readonly routerPath?: string;
  /** The --allow values, in order: a source's alias, or `server:<alias>` for every source on a server. Checked against
   *  the inventory once it is loaded (`resolveAllow`, src/approval.ts). */
  readonly allow?: readonly string[];
}

/** A command line this server cannot run with: the message to print. */
export class SettingsError extends Error {
  override readonly name = 'SettingsError';
}

const FLAGS = { '--inventory': 'inventoryPath', '--server': 'server', '--ckan-server': 'ckanServer', '--router': 'routerPath', '--allow': 'allow' } as const;
type Flag = keyof typeof FLAGS;
const isFlag = (arg: string): arg is Flag => Object.hasOwn(FLAGS, arg);

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * A server address the client can use, given with `flag`: an `https:` address, or `http:` to this machine only, with no user name or
 * password in it (version 1 reads no credential) and no fragment. Returns the address as the URL parser writes it.
 */
export function checkServerAddress(value: string, flag: '--server' | '--ckan-server' = '--server'): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SettingsError(`${SETTINGS.serverNotAddress(flag)}\n${SETTINGS.usage}`);
  }
  if (url.username !== '' || url.password !== '') throw new SettingsError(`${SETTINGS.serverCredential(flag)}\n${SETTINGS.usage}`);
  const scheme = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
  if (!scheme) throw new SettingsError(`${SETTINGS.serverScheme(flag)}\n${SETTINGS.usage}`);
  if (url.hash !== '') throw new SettingsError(`${SETTINGS.serverNotAddress(flag)}\n${SETTINGS.usage}`);
  return url.href;
}

/** Reads `--inventory`, `--server`, `--ckan-server` and `--router`, each at most once, and `--allow`, as often as given; each as
 *  `--flag <value>` or `--flag=<value>`. Any other argument is refused, never ignored. */
export function parseSettings(argv: readonly string[]): Settings {
  const out: { inventoryPath?: string; server?: string; ckanServer?: string; routerPath?: string; allow?: string[] } = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    if (!isFlag(flag)) throw new SettingsError(`${SETTINGS.unknown(flag)}\n${SETTINGS.usage}`);
    let value: string | undefined;
    if (eq > 0) {
      value = arg.slice(eq + 1);
    } else {
      value = argv[i + 1];
      i += 1;
    }
    if (value === undefined || value === '') throw new SettingsError(`${SETTINGS.missingValue(flag)}\n${SETTINGS.usage}`);
    const key = FLAGS[flag];
    if (key === 'allow') {
      out.allow = [...(out.allow ?? []), value];
      continue;
    }
    if (out[key] !== undefined) throw new SettingsError(`${SETTINGS.repeated(flag)}\n${SETTINGS.usage}`);
    out[key] = flag === '--server' || flag === '--ckan-server' ? checkServerAddress(value, flag) : value;
  }
  return out;
}

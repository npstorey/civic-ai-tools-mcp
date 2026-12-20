// The person's settings, read from the command line. Version 1 reads no credential.
import { SETTINGS } from './words.js';

export interface Settings {
  /** An inventory file of the person's own; absent, the one this package carries. */
  readonly inventoryPath?: string;
}

/** A command line this server cannot run with: the message to print. */
export class SettingsError extends Error {
  override readonly name = 'SettingsError';
}

const INVENTORY_FLAG = '--inventory';

/** Reads `--inventory <path>` or `--inventory=<path>`. Any other argument is refused, never ignored. */
export function parseSettings(argv: readonly string[]): Settings {
  let inventoryPath: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    let value: string | undefined;
    if (arg === INVENTORY_FLAG) {
      value = argv[i + 1];
      i += 1;
    } else if (arg.startsWith(`${INVENTORY_FLAG}=`)) {
      value = arg.slice(INVENTORY_FLAG.length + 1);
    } else {
      throw new SettingsError(`${SETTINGS.unknown(arg)}\n${SETTINGS.usage}`);
    }
    if (value === undefined || value === '') throw new SettingsError(`${SETTINGS.missingValue(INVENTORY_FLAG)}\n${SETTINGS.usage}`);
    if (inventoryPath !== undefined) throw new SettingsError(`${SETTINGS.repeated(INVENTORY_FLAG)}\n${SETTINGS.usage}`);
    inventoryPath = value;
  }
  return inventoryPath === undefined ? {} : { inventoryPath };
}

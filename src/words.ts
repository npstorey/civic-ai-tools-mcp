// Every model-facing and person-facing string of the package. Stub: the words arrive with the tools.

export interface InventoryCounts {
  readonly callable: number;
  readonly packs: number;
  readonly notReached: number;
}

export const directoryNotReached = (_c: InventoryCounts): string => '';

export const FIND_TOOL = {
  title: '',
  description: (_c: InventoryCounts, _top: number): string => '',
  query: '',
} as const;

export const DESCRIBE_TOOL = { title: '', description: '', alias: '' } as const;

export interface ProvenanceFacts {
  readonly inventoryId: string;
  readonly inventoryVersion: string;
  readonly inventoryHash: string;
  readonly inventoryIsDefault: boolean;
  readonly routerVersion: string;
  readonly routerIsDefault: boolean;
}

export function provenanceLine(_p: ProvenanceFacts): string {
  return '';
}

export const SETTINGS = {
  usage: 'Usage: civic-ai-tools-mcp [--inventory <path to an inventory file>]',
  missingValue: (flag: string): string => `The setting ${flag} needs a value.`,
  unknown: (arg: string): string => `Unknown setting: ${arg}.`,
  repeated: (flag: string): string => `The setting ${flag} is given more than once.`,
  inventoryFailed: (reason: string): string => `The inventory file could not be loaded: ${reason}`,
} as const;

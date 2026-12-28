// Types for scripts/ckan-portals.mjs, for the tests that import it.

export interface CarriedPortal {
  readonly name: string;
  readonly address: string;
  readonly country: string;
  readonly level: string;
  readonly owner: string;
}
export interface Report {
  readonly rows: number;
  readonly active: number;
  readonly carried: number;
  readonly dropped: Readonly<Record<string, number>>;
  readonly cleaned: number;
  readonly cut: number;
  /** How many portals carry their API's address in place of their own. */
  readonly readdressed: number;
  /** How many portals that state another address for their API keep their own, by reason. */
  readonly keptOwn: Readonly<Record<string, number>>;
}
interface Origin {
  readonly repository: string;
  readonly branch: string;
  readonly path: string;
}
export declare const WEBSITE: Origin;
export declare const OPERATOR: Origin;
export declare const SERVER_MAP: Origin;
export declare const TEXT_CAPS: { readonly name: number; readonly country: number; readonly level: number; readonly owner: number };
export declare const ADDRESS_CAP: number;
export declare const LEVELS: readonly string[];
export declare function cleanText(value: unknown, cap: number): { readonly text: string; readonly cut: boolean };
export declare function addressProblem(address: unknown, hosts: ReadonlySet<string>): string | null;
export declare function operatorHosts(text: string): Set<string>;
export declare function mappedHosts(map: unknown): Set<string>;
export declare function portalsFrom(
  rows: unknown,
  hosts: ReadonlySet<string>,
  mapped?: ReadonlySet<string>,
  answered?: ReadonlySet<string>,
): { readonly portals: CarriedPortal[]; readonly report: Report; readonly candidates: string[] };
/** One line for each source file that is not, on its branch now, the file the list states. */
export declare function sourceChanges(stated: unknown, fetchImpl?: typeof fetch): Promise<string[]>;
export declare function main(argv: readonly string[], log?: (line: string) => void, fetchImpl?: typeof fetch): Promise<number>;

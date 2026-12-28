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
}
export declare const WEBSITE: { readonly repository: string; readonly path: string };
export declare const OPERATOR: { readonly repository: string; readonly path: string };
export declare const TEXT_CAPS: { readonly name: number; readonly country: number; readonly level: number; readonly owner: number };
export declare const ADDRESS_CAP: number;
export declare function cleanText(value: unknown, cap: number): { readonly text: string; readonly cut: boolean };
export declare function addressProblem(address: unknown, hosts: ReadonlySet<string>): string | null;
export declare function operatorHosts(text: string): Set<string>;
export declare function portalsFrom(rows: unknown, hosts: ReadonlySet<string>): { readonly portals: CarriedPortal[]; readonly report: Report };
export declare function main(argv: readonly string[], log?: (line: string) => void): Promise<number>;

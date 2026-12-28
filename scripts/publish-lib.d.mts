// Types for scripts/publish-lib.mjs, for the tests that import it.

export declare const PACKAGE_DOCUMENTS: readonly string[];
export declare const PACKAGE_INVENTORY: readonly string[];
export declare const PACKAGE_PORTALS: readonly string[];
export declare function srcModules(root: string): string[];
export declare function expectedPackFiles(modules: readonly string[]): string[];
export declare function packListProblems(packed: readonly string[], expected: readonly string[]): string[];

export declare const REGISTRY: string;
export declare const DEFAULT_WAIT_SECONDS: number;
export declare const USAGE: string;
export declare const TOOL_NAMES: readonly string[];

export interface PublishedVersion {
  readonly version?: string;
  readonly bin?: unknown;
  readonly dependencies?: Record<string, string>;
  readonly dist?: { readonly integrity?: string; readonly tarball?: string };
}
export interface RegistryDocument {
  readonly versions: Record<string, PublishedVersion>;
}
export interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly bin?: unknown;
  readonly dependencies?: Record<string, string>;
}

export declare function registryUrl(registry: string, name: string, nowMs: number): string;
export declare function registryHeaders(): Record<string, string>;
export declare function fetchRegistryDocument(
  name: string,
  options?: { registry?: string; fetchImpl?: typeof fetch; now?: () => number; timeoutMs?: number },
): Promise<RegistryDocument | null>;
export declare function versionOnRegistry(doc: RegistryDocument | null, version: string): boolean;
export declare function localDate(d?: Date): string;
export declare function expectedHeading(version: string, date: string): string;
export declare function changelogHeadingProblem(changelog: string, version: string, date: string): string | null;
export declare function portalListProblem(root: string, fetchImpl: typeof fetch): Promise<string | null>;
export declare function isFullSha(s: unknown): boolean;
export declare function readBackProblems(published: PublishedVersion, manifest: Manifest, localIntegrity: string | undefined): string[];
export declare function waitDelays(totalSeconds?: number): number[];
export declare function publishArgs(dryRun: boolean): string[];
export declare function oneLine(s: unknown): string;

export interface PublishOptions {
  readonly merged: string | undefined;
  readonly dryRun: boolean;
  readonly readbackOnly: boolean;
  readonly waitSeconds: number;
  readonly help: boolean;
}
export declare function parsePublishArgs(argv: readonly string[]): PublishOptions;

export declare function smokeRun(bin: string, options: { cwd: string; env: Record<string, string>; timeoutMs?: number }): Promise<string[]>;

export interface ShResult {
  readonly code: number | null;
  readonly out: string;
  readonly err: string;
}
export type Sh = (command: string, args: readonly string[], options?: { cwd?: string; inherit?: boolean }) => ShResult;

export interface PublishDeps {
  /** The checkout the script belongs to. */
  readonly root: string;
  /** The registry's base URL; the script fixes it to REGISTRY. */
  readonly registry: string;
  readonly sh: Sh;
  readonly sleep: (seconds: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
  /** Reads the portal list's sources from GitHub. */
  readonly sourceFetch: typeof fetch;
  /** Today's local date, YYYY-MM-DD. */
  readonly today: () => string;
}
/** The whole run; resolves with the exit code: 0 done, 1 stopped at a check, 2 sent and not yet visible. */
export declare function runPublish(argv: readonly string[], deps: PublishDeps): Promise<number>;

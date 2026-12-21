// Types for scripts/publish-lib.mjs, for the tests that import it.

export declare const PACKAGE_DOCUMENTS: readonly string[];
export declare const PACKAGE_INVENTORY: readonly string[];
export declare function srcModules(root: string): string[];
export declare function expectedPackFiles(modules: readonly string[]): string[];
export declare function packListProblems(packed: readonly string[], expected: readonly string[]): string[];

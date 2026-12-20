// Paths from the repository root, for tests that run from dist-test/.
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT: string = fileURLToPath(new URL('..', import.meta.url));
export const at = (...parts: string[]): string => path.join(ROOT, ...parts);

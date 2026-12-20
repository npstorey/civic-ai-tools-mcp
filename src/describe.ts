// describe_source. Stub: the facts arrive with the tool.
import type { Catalog } from './catalog.js';

export interface DescribeOutcome {
  readonly text: string;
  readonly found: boolean;
}

export function describeSource(_catalog: Catalog, _alias: string): DescribeOutcome {
  return { text: '', found: false };
}

// call_tool's work (P3; a skeleton until its implementation).
import type { Catalog } from './catalog.js';
import type { SocrataClient } from './client.js';
import type { SourceState } from './state.js';

export const RESULT_CUT_CHARS = 50_000;

export interface CallContext {
  readonly catalog: Catalog;
  readonly state: SourceState;
  readonly client: Pick<SocrataClient, 'firstContact' | 'callTool'>;
}

export interface CallResult {
  readonly content: readonly unknown[];
  readonly isError?: true;
}

export function cutText(text: string, _limit: number = RESULT_CUT_CHARS): { blocks: string[]; kept?: number; total?: number } {
  return { blocks: [text] };
}

export async function callTool(_ctx: CallContext, _name: unknown, _args: unknown): Promise<CallResult> {
  return { content: [], isError: true };
}

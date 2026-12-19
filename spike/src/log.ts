// P0 spike. stderr only: names and sizes, never a question's text, an argument's value or a result's rows.
import fs from 'node:fs';
export const PROCESS_START = new Date().toISOString();
const argv = process.argv.slice(2);
const i = argv.indexOf('--log-file');
const LOG_FILE = i >= 0 ? argv[i + 1] : undefined;

export function log(event: string, fields: Record<string, unknown> = {}): void {
  const parts = Object.entries(fields).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
  const line = `[civic-mcp-spike pid=${process.pid} start=${PROCESS_START}] ${event} ${parts.join(' ')}\n`;
  process.stderr.write(line);
  if (LOG_FILE) { try { fs.appendFileSync(LOG_FILE, line); } catch { /* best effort */ } }
}

export const bytes = (v: unknown): number => Buffer.byteLength(typeof v === 'string' ? v : JSON.stringify(v ?? null), 'utf8');

#!/usr/bin/env node
// The stdio server. Stub: no tool is registered yet, and no startup line is written.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createCatalog, type Catalog } from './catalog.js';
import { parseSettings, SettingsError } from './settings.js';
import { SETTINGS } from './words.js';

export function createServer(catalog: Catalog, _connection: number): McpServer {
  return new McpServer({ name: catalog.info.name, version: catalog.info.version }, { capabilities: { tools: {} } });
}

export function main(argv: readonly string[]): void {
  let catalog: Catalog;
  try {
    catalog = createCatalog(parseSettings(argv));
  } catch (err) {
    const message = err instanceof SettingsError ? err.message : SETTINGS.inventoryFailed(err instanceof Error ? err.message : String(err));
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
    return;
  }
  serveStdio(() => createServer(catalog, 0));
}

function isEntryPoint(): boolean {
  const script = process.argv[1];
  if (script === undefined) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) main(process.argv.slice(2));

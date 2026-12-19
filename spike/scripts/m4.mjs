// M4: npm pack the prototype, then a cold npx start from the tarball with an empty npm cache in a scratch directory.
// Measures seconds from spawn to a tools/list answer, and bytes installed on disk. Usage: node scripts/m4.mjs <scratch-dir> [runs]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { SPIKE } from './lib.mjs';

const scratch = path.resolve(process.argv[2] ?? '/tmp/p0-m4');
const runs = Number(process.argv[3] ?? 2);
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(scratch, { recursive: true });
const du = (p) => Number(execFileSync('du', ['-sk', p]).toString().split('\t')[0]) * 1024;
const countFiles = (p) => Number(execFileSync('sh', ['-c', `find "${p}" -type f | wc -l`]).toString().trim());

console.log(`# M4 run at ${new Date().toISOString()} (node ${process.version}, npm ${execFileSync('npm', ['--version']).toString().trim()}, ${process.platform} ${process.arch})`);
const packOut = execFileSync('npm', ['pack', '--json', '--pack-destination', scratch], { cwd: SPIKE }).toString();
const pack = JSON.parse(packOut)[0];
const tarball = path.join(scratch, pack.filename);
console.log(`tarball: ${pack.filename}, ${pack.size} bytes packed, ${pack.unpackedSize} bytes unpacked, ${pack.entryCount} files`);
console.log(`tarball files: ${pack.files.map((f) => f.path).join(', ')}`);

for (let i = 1; i <= runs; i++) {
  const run = path.join(scratch, `run${i}`);
  const cache = path.join(run, 'npm-cache');
  const cwd = path.join(run, 'cwd');
  fs.mkdirSync(cache, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  const t0 = performance.now();
  const transport = new StdioClientTransport({
    command: 'npx',
    args: ['--yes', '--cache', cache, '--prefer-online', `--package=${tarball}`, 'civic-ai-tools-mcp-spike', '--server', 'http://127.0.0.1:9'],
    cwd,
    stderr: 'pipe',
    env: { ...process.env, npm_config_cache: cache, npm_config_update_notifier: 'false' },
  });
  const client = new Client({ name: 'p0-m4', version: '0.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
  await client.connect(transport, { timeout: 300_000 });
  const tConnected = performance.now();
  const tools = await client.listTools();
  const tListed = performance.now();
  await client.close();
  const npxDir = path.join(cache, '_npx');
  const installed = fs.existsSync(npxDir) ? du(npxDir) : 0;
  console.log(`\nrun ${i} (empty cache ${cache}):`);
  console.log(`  seconds from spawn to first answer (connect): ${((tConnected - t0) / 1000).toFixed(2)}`);
  console.log(`  seconds from spawn to tools/list answer: ${((tListed - t0) / 1000).toFixed(2)}  tools: ${tools.tools.map((t) => t.name).join(', ')}`);
  console.log(`  installed tree (cache/_npx): ${installed} bytes on disk, ${fs.existsSync(npxDir) ? countFiles(npxDir) : 0} files`);
  console.log(`  whole npm cache dir after run (installed tree + download cache): ${du(cache)} bytes on disk`);
}
const warm = path.join(scratch, 'run1', 'npm-cache');
const t0 = performance.now();
const transport = new StdioClientTransport({ command: 'npx', args: ['--yes', '--cache', warm, `--package=${tarball}`, 'civic-ai-tools-mcp-spike', '--server', 'http://127.0.0.1:9'], cwd: path.join(scratch, 'run1', 'cwd'), stderr: 'pipe', env: { ...process.env, npm_config_cache: warm, npm_config_update_notifier: 'false' } });
const client = new Client({ name: 'p0-m4', version: '0.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
await client.connect(transport, { timeout: 300_000 });
await client.listTools();
console.log(`\nwarm start (run 1's cache reused): ${((performance.now() - t0) / 1000).toFixed(2)} s to tools/list answer`);
await client.close();

// P0 spike: a recording stub of the Socrata server (2025-era Streamable HTTP, JSON responses).
// It replays the hosted server's tools/list and guidance captured in M1 (raw/upstream-*.json), so the
// prototype's pins check passes, and counts every request it receives. Used so M3a sends nothing to the hosted server.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { SPIKE } from './lib.mjs';

const TOOLS = JSON.parse(fs.readFileSync(path.join(SPIKE, 'raw', 'upstream-tools.json'), 'utf8'));
const GUIDANCE = JSON.parse(fs.readFileSync(path.join(SPIKE, 'raw', 'upstream-guidance.json'), 'utf8'));

export async function startStub() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let msg;
      try { msg = body ? JSON.parse(body) : undefined; } catch { msg = undefined; }
      requests.push({ method: req.method, rpc: msg?.method ?? (msg ? 'response' : '-'), userAgent: req.headers['user-agent'], clientInfo: msg?.params?.clientInfo });
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      if (!msg || msg.id === undefined) { res.writeHead(202).end(); return; }
      const reply = (result) => {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'stub-session' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
      };
      switch (msg.method) {
        case 'initialize':
          return reply({ protocolVersion: msg.params.protocolVersion, capabilities: TOOLS.capabilities, serverInfo: TOOLS.serverInfo });
        case 'tools/list':
          return reply({ tools: TOOLS.tools });
        case 'prompts/get':
          return reply(GUIDANCE);
        case 'tools/call':
          return reply({ content: [{ type: 'text', text: JSON.stringify({ data: [{ stub: true }], returned_rows: 1 }) }] });
        default:
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'stub: method not found' } }));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

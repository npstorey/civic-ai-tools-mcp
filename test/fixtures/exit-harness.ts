// A process of its own for C4 (c): the client and the exit wiring the stdio entry installs (`endSessionOnExit`).
// It opens a session with the stub whose address is its one argument, prints "ready", and waits for stdin to close
// or for a signal.
import { readFileSync } from 'node:fs';
import { endSessionOnExit, ServerClient } from '../../dist/client.js';
import { at } from '../root.js';

const pkg = JSON.parse(readFileSync(at('package.json'), 'utf8')) as { name: string; version: string };
const address = process.argv[2];
if (address === undefined) throw new Error('exit-harness: the stub address is its one argument');
const client = new ServerClient({ endpoint: new URL(address), name: pkg.name, version: pkg.version });
endSessionOnExit([client]);
process.stdin.resume();
await client.firstContact();
process.stdout.write('ready\n');

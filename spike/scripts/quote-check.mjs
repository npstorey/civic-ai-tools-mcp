// Quote test helper for the sitting: reads a quoted line on stdin and says whether it appears in the guidance
// the Socrata server served (captured in raw/upstream-guidance.json), after normalizing whitespace.
import fs from 'node:fs';
import path from 'node:path';
import { SPIKE } from './lib.mjs';
const g = JSON.parse(fs.readFileSync(path.join(SPIKE, 'raw', 'upstream-guidance.json'), 'utf8'));
const guidance = g.messages.map((m) => m.content?.text ?? '').join('\n');
const norm = (s) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const quote = norm(fs.readFileSync(0, 'utf8')).replace(/\b[a-z0-9_]+__(get_data|fetch|search)\b/g, '$1').replace(/^["'>\s]+|["'\s]+$/g, '');
const hay = norm(guidance);
console.log(quote.length < 20 ? `too short to judge (${quote.length} chars)` : hay.includes(quote) ? `FOUND in the served guidance (${quote.length} chars)` : `NOT FOUND in the served guidance (${quote.length} chars)`);

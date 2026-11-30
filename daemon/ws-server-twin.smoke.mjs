// 5523a — the node's WebSocket server is the signaling server's, word for word.
//
// daemon/websocket-server.js is a twin of signaling-server/websocket-server.js
// (the node is its own image and cannot import across the package border).
// Below the imports the two must be the same text, except the one line where
// the server scrubs the EUDI anchor (a node never holds it). A fix to one that
// does not reach the other turns this red.
//
// Run: `node daemon/ws-server-twin.smoke.mjs`.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const body = (text) => text.slice(text.indexOf('import { isUtf8 }'));
const server = body(readFileSync(join(here, '../signaling-server/websocket-server.js'), 'utf8'))
  .replace("// 1139: EUDI-Riegel für den WS-Ausgang — siehe `send()` weiter unten.\nimport { scrubOutbound } from './eudi-guard.js';", '@@SCRUB@@');
const node = body(readFileSync(join(here, 'websocket-server.js'), 'utf8'))
  .replace("// 1139: the server's EUDI scrub has nothing to do here — a node never holds\n// the EUDI anchor (5523a). The one line that differs from the twin.\nconst scrubOutbound = (data) => data;", '@@SCRUB@@');

let fail = 0;
const check = (cond, label) => { console[cond ? 'log' : 'error'](`${cond ? '✓' : '✗'} ${label}`); if (!cond) fail++; };
check(server.includes('@@SCRUB@@') && node.includes('@@SCRUB@@'), 'both files carry their scrub line where the twin expects it');
if (server !== node) {
  const a = server.split('\n'), b = node.split('\n');
  const i = a.findIndex((l, k) => l !== b[k]);
  console.error(`  first difference at body line ${i + 1}:\n  server: ${a[i]}\n  node:   ${b[i]}`);
}
check(server === node, 'daemon/websocket-server.js is signaling-server/websocket-server.js below the imports');
process.exit(fail ? 1 : 0);

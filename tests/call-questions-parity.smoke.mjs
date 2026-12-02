// 5659a — the node keeps a house call's questions with the server's own rules:
// daemon/call-questions.js must stay byte-equal to signaling-server/call-questions.js,
// or the two copies of a call's questions drift apart (a vote counted at one,
// refused at the other). Change both together.
//
// Run: `node tests/call-questions-parity.smoke.mjs`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const server = readFileSync(at('signaling-server/call-questions.js'), 'utf8');
const node = readFileSync(at('daemon/call-questions.js'), 'utf8');

if (server !== node) {
  const a = server.split('\n');
  const b = node.split('\n');
  const i = a.findIndex((l, k) => l !== b[k]);
  console.error(`✗ daemon/call-questions.js differs from signaling-server/call-questions.js at line ${i + 1}`);
  process.exit(1);
}
console.log('✓ daemon/call-questions.js = signaling-server/call-questions.js');

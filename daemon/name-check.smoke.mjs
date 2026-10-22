// 3510fx — does the node's name point to this machine (daemon/name-check.js)?
// Measured, with the name lookup and the machine's addresses handed in:
//   1. the name resolves to an address of this machine → ok, that address
//   2. it resolves to nothing → not ok, `unknown`, with this machine's
//      public addresses to name (private ones left out)
//   3. it resolves elsewhere and the request over it does not come back →
//      not ok, `elsewhere`
//   4. it resolves elsewhere but the request comes back (a router, a floating
//      address) → ok, the name's address
//   5. the real round trip: a listener on a free port answers the token
//
// Run: `node daemon/name-check.smoke.mjs`.

import { checkName, selfFetch } from './name-check.js';
import { createServer } from 'node:net';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const at = (...a) => async () => a.map((address) => ({ address, family: 4 }));
const here = (...a) => () => a;
const never = async () => false;

const r1 = await checkName('video.example', { resolve: at('203.0.113.7'), addresses: here('10.0.0.2', '203.0.113.7'), fetchBack: never });
check(r1.ok && r1.ip === '203.0.113.7', '1. points to this machine → ok, its address');
const r2 = await checkName('video.example', { resolve: async () => { throw new Error('ENOTFOUND'); }, addresses: here('10.0.0.2', '203.0.113.7'), fetchBack: never });
check(!r2.ok && r2.reason === 'unknown' && JSON.stringify(r2.here) === '["203.0.113.7"]', '2. resolves to nothing → unknown, this machine\'s public address named');
const r3 = await checkName('video.example', { resolve: at('198.51.100.9'), addresses: here('203.0.113.7'), fetchBack: never });
check(!r3.ok && r3.reason === 'elsewhere', '3. elsewhere, no way back → not ok');
const r4 = await checkName('video.example', { resolve: at('198.51.100.9'), addresses: here('192.168.1.20'), fetchBack: async () => true });
check(r4.ok && r4.ip === '198.51.100.9', '4. behind a router, the request comes back → ok, the name\'s address');

const free = await new Promise((r) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
check(await selfFetch(`127.0.0.1:${free}`, { port: free }), '5. the real round trip answers the token');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);

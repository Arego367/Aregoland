// 5686a — the house's blocks as the node keeps them (house-blocks.js, card 6.73/6.65).
//
//   * the server's list replaces what the node held; another house's list or
//     another frame changes nothing;
//   * a block is found by the device's id in any form (AC-…, bare hex), in its
//     scope only; the newest end of two rows for one device and scope counts;
//   * a run-out block is no block (and goes), a list entry already run out,
//     with an unknown scope or a broken time is not taken;
//   * the answer is the server's: scope, house, until, reason '' and the sealed reason;
//   * the list is kept in the house tables (a second module on the same tables finds it).
//
// Run: `node daemon/house-blocks.smoke.mjs`.

import Database from 'better-sqlite3';
import { createHouseBlocks } from './house-blocks.js';

let ok = 0, fail = 0;
function check(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); }
}

const SPACE = 'house-blocks-5686';
const ANNA = 'AC-1A2B-3C4D-5E6F-7A8B-9C0D-1E2F';
const BEN = 'AC-2222-3333-4444-5555-6666-7777';
let t = Date.parse('2026-12-02T10:00:00.000Z');
const iso = (ms) => new Date(t + ms).toISOString();
const db = new Database(':memory:');
const blocks = createHouseBlocks({ db, spaceId: SPACE, now: () => t });
const list = (b, space_id = SPACE) => blocks.take({ type: 'node_soft_blocks', space_id, blocks: b });

check(blocks.find(ANNA, 'space-post') === null, 'nothing held: no block');
check(list([
  { device_id: ANNA, scope: 'space-post', expires_at: iso(3_600_000), reason_sealed: 'enc:pw1:a' },
  { device_id: ANNA, scope: 'space-post', expires_at: iso(60_000), reason_sealed: 'enc:pw1:old' },
  { device_id: BEN, scope: 'space-call', expires_at: iso(3_600_000) },
  { device_id: BEN, scope: 'space-post', expires_at: iso(-1000) },
  { device_id: BEN, scope: 'house-ban', expires_at: iso(3_600_000) },
  { device_id: BEN, scope: 'space-post', expires_at: 'tomorrow' },
]) === true, 'the house\'s list is taken');
check(blocks.size() === 2, 'only the usable entries are kept (run out, unknown scope, broken time: not)');
const a = blocks.find(ANNA, 'space-post');
check(a?.scope === 'space-post' && a.scope_target === SPACE && a.expires_at === iso(3_600_000) && a.reason === '' && a.reason_sealed === 'enc:pw1:a',
  'the answer is the server\'s, with the newest end of two rows');
check(!!blocks.find(ANNA.replace(/^AC-/, '').replace(/-/g, '').toLowerCase(), 'space-post'), 'found by the bare hex too');
check(blocks.find(ANNA, 'space-call') === null && !!blocks.find(BEN, 'space-call') && blocks.find(BEN, 'space-post') === null, 'a block holds in its scope only');
check(blocks.find(BEN, 'house-ban') === null && blocks.find(null, 'space-post') === null, 'an unknown scope or no device: no block');

check(list([], 'another-house') === false && !!blocks.find(ANNA, 'space-post'), 'another house\'s list changes nothing');
check(blocks.take({ type: 'something_else', space_id: SPACE, blocks: [] }) === false && !!blocks.find(ANNA, 'space-post'), 'another frame changes nothing');

const again = createHouseBlocks({ db, spaceId: SPACE, now: () => t });
check(!!again.find(BEN, 'space-call'), 'kept in the house tables: found from the same tables again');

t += 3_600_000;
check(blocks.find(ANNA, 'space-post') === null && blocks.find(BEN, 'space-call') === null, 'at its end the block is none');
check(blocks.size() === 0, 'a run-out block goes at the look-up');

list([{ device_id: ANNA, scope: 'space-post', expires_at: iso(3_600_000) }]);
list([]);
check(blocks.find(ANNA, 'space-post') === null, 'the next list without it lifts it');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);

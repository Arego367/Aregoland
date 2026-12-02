// 5729 — an open house-cloud folder view stays live.
//
// The view used to hear only three hard-coded index events (folders, files,
// tags): a delete request („Adressat fragt Löschung an“) reached the index but
// the open folder showed it only after a reopen, and back online the members
// were asked again only when the cloud was opened. Guarded here at the wiring:
//  1. the event list is derived from the store table — every kind is in it;
//  2. the view takes its liveness from `useSpaceCloudLive`, no own event list;
//  3. the hook hears that list and asks again on online / house line open /
//     front, throttled.
import { readFileSync } from 'node:fs';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };

const sync = readFileSync('src/app/lib/space-cloud-index-sync.ts', 'utf8');
const tab = readFileSync('src/app/components/SpaceCloudTab.tsx', 'utf8');
const hook = readFileSync('src/app/hooks/use-space-cloud-live.ts', 'utf8');

// 1 — every kind's notify event of the store table is in the list.
const store = sync.match(/const STORE: Record<SpaceIndexKind, StoreMeta> = \{([\s\S]*?)\n\};/);
check('store table found', !!store);
const notifies = store ? [...store[1].matchAll(/notify: '([^']+)'/g)].map((m) => m[1]) : [];
check('store names the delete-request event', notifies.includes('aregoland-space-index-delete-requests-changed'));
check('change events derived from the store table (all kinds)',
  /export const SPACE_INDEX_CHANGE_EVENTS[^=]*=\s*SPACE_INDEX_KINDS\.map\(\(k\) => STORE\[k\]\.notify\)/.test(sync));
check('SPACE_INDEX_KINDS is every key of the store', /export const SPACE_INDEX_KINDS = Object\.keys\(STORE\)/.test(sync));

// 2 — the view uses the hook and keeps no own short list.
check('view calls useSpaceCloudLive', /useSpaceCloudLive\(spaceId, reload,/.test(tab));
check('view keeps no hard-coded index event list', !/'aregoland-space-index-[a-z-]+-changed'/.test(tab));

// 3 — the hook hears the whole list and asks again when the line is back.
check('hook listens to SPACE_INDEX_CHANGE_EVENTS', /for \(const ev of SPACE_INDEX_CHANGE_EVENTS\) window\.addEventListener\(ev, onChanged\)/.test(hook));
check('hook asks again on online', /window\.addEventListener\('online', onOnline\)/.test(hook) && /requestSpaceCloudIndex\(spaceId\)/.test(hook));
check('hook asks again on house line open', /onHouseLineOpen\(\(lineSpace\) => \{ if \(lineSpace === spaceId\) ask\(\); \}\)/.test(hook));
check('hook asks again when in front', /visibilitychange/.test(hook));
check('hook throttles asks', /now - lastAsk < ASK_GAP_MS/.test(hook));

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('space-cloud-live-view: all green');

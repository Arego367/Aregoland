// Smoke test for 3005 — a house call starts with a fresh own call key.
//
// A guest who sat in a house call holds the member keys that call ended with:
// a leave rotates the keys, but when the last member leaves, the call simply
// ends around the guest and nothing rotates. His SFU token for the call room
// outlives the call (6 h), so a next call on the same key was readable to him.
// Every join now replaces the own key first (`freshOwnSenderKey`).
//
// Run: `npx tsx tests/house-call-fresh-key.smoke.mjs`.

import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { freshOwnSenderKey, getOrCreateOwnSenderKey } = await import('../src/app/lib/sender-key-distribution.ts');
const { loadOwnSenderKey } = await import('../src/app/lib/sender-keys.ts');
const { houseCallChannelId } = await import('../src/app/lib/house-call-guest.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const CH = houseCallChannelId('house-1');
const first = getOrCreateOwnSenderKey(CH);
ok(!!first?.keyBase64, 'a key for the first call');
ok(getOrCreateOwnSenderKey(CH)?.keyBase64 === first.keyBase64, 'getOrCreate keeps the key (the old way: same key next call)');

const next = freshOwnSenderKey(CH);
ok(next.keyBase64 !== first.keyBase64, 'fresh: the next call gets a new key [core]');
ok(loadOwnSenderKey(CH)?.keyBase64 === next.keyBase64, 'fresh: the new key is the stored one');

// The wiring: the house-call join builds its keys with a fresh key, not the old one.
const screen = readFileSync(new URL('../src/app/components/SpacesScreen.tsx', import.meta.url), 'utf8');
const start = screen.indexOf('const buildCallE2EE = useCallback(');
const body = screen.slice(start, screen.indexOf('const splitGuests', start));
ok(start > 0 && /freshOwnSenderKey\(callChannelId\)/.test(body), 'buildCallE2EE starts with freshOwnSenderKey [core]');
ok(!/getOrCreateOwnSenderKey\(callChannelId\)/.test(body), 'buildCallE2EE no longer reuses the stored key');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);

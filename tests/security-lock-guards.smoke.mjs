// 2941j — the device-loss switches (security-lock.ts) hold against three tricks.
//
//  1. Clock set back: switch 2 compared "now minus last contact"; with the clock
//     before the last contact that was negative and the lock never closed.
//  2. A 200 that is not ours (captive portal, proxy page) counted as "server
//     reachable" for switch 1.
//  3. Storage refused: the settings write was ignored and the screen showed a
//     switch that was gone after the next start. Now the setter says `false`
//     and does nothing else (no stamp, no latch change).
//
// Runs as:  npx tsx tests/security-lock-guards.smoke.mjs

const ls = new Map();
let refuse = false;
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => {
    if (refuse) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
    ls.set(k, String(v));
  },
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

const lock = await import('../src/app/auth/security-lock.ts');
const { isContactStale, isServerReachable, setSecurityLockSettings, getSecurityLockSettings } = lock;
const HOUR = 3_600_000;
const realNow = Date.now;

// ── 1) Clock set back ───────────────────────────────────────────────────────
ls.set('aregoland_last_contact', String(realNow()));
expect('fresh contact: not stale', isContactStale(24 * HOUR), false);
Date.now = () => realNow() - 5 * 60_000;
expect('clock a few minutes back (normal correction): not stale', isContactStale(24 * HOUR), false);
Date.now = () => realNow() - 3 * 24 * HOUR;
expect('clock days back, before the last contact: stale', isContactStale(24 * HOUR), true);
lock.recordContact();
expect('the next real contact heals it (stamp follows the clock)', isContactStale(24 * HOUR), false);
Date.now = realNow;

// ── 2) Only OUR manifest counts as reachable ────────────────────────────────
try { Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true }); } catch {}
globalThis.fetch = async () => ({ ok: true, json: async () => ({ channel: 'prod', buildCommit: 'abc', knownCommits: [] }) });
expect('our /version: reachable', await isServerReachable(), true);
globalThis.fetch = async () => ({ ok: true, json: async () => { throw new SyntaxError('Unexpected token <'); } });
expect('a portal page (HTML, 200): not reachable', await isServerReachable(), false);
globalThis.fetch = async () => ({ ok: true, json: async () => ({ hello: 'proxy' }) });
expect('some other JSON: not reachable', await isServerReachable(), false);

// ── 3) Storage refuses the settings ─────────────────────────────────────────
ls.delete('aregoland_last_contact');
const before = getSecurityLockSettings();
refuse = true;
const res = setSecurityLockSettings({ ...before, lastContactLockEnabled: true });
refuse = false;
expect('refused write: setter says false', res, false);
expect('… the switch did not change', getSecurityLockSettings().lastContactLockEnabled, before.lastContactLockEnabled);
expect('… and no contact stamp was set on the side', ls.has('aregoland_last_contact'), false);
expect('a write that lands: true', setSecurityLockSettings({ ...before, offlineLockEnabled: true }), true);
expect('… and is there', getSecurityLockSettings().offlineLockEnabled, true);

if (failed) { console.log('\nRED'); process.exit(1); }
console.log('\nALL GREEN');

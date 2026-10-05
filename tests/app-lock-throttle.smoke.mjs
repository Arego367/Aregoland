// 2941j — the app lock brakes guessing: PIN and unlock value share ONE counter.
// Plus (part 6): a biometric answer must fit the question that was asked.
//
// Before, the PIN pad and the "Ich komme nicht mehr rein" field took any number
// of tries; 10 000 four-digit PINs were typed through in about half an hour.
// Now the first FREE_UNLOCK_ATTEMPTS failures are free, then each further one
// waits twice as long as the previous (30 s, 1 min, … at most 15 min). While a
// wait stands nothing is checked, and that does not count as another failure.
//
// Runs as:  npx tsx tests/app-lock-throttle.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

const lock = await import('../src/app/auth/app-lock.ts');
const { recoverAppLockByUnlockSecret } = await import('../src/app/auth/app-lock-recovery.ts');
const { enablePin, verifyPin, unlockWaitMs, recordUnlockFailure, clearUnlockFailures, FREE_UNLOCK_ATTEMPTS } = lock;

// 2941: a PIN from BEFORE the 6-digit rule (4 digits) lies on the device and keeps
// working. It cannot be made through enablePin any more, so it is seeded as the
// old code stored it: PBKDF2-SHA256, 200 000 rounds, salt + hash in base64.
{
  const salt = new Uint8Array(16).fill(3);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('4711'), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 200_000, hash: 'SHA-256' }, key, 256);
  localStorage.setItem('aregoland_app_lock', JSON.stringify({
    pin: { saltB64: Buffer.from(salt).toString('base64'), hashB64: Buffer.from(bits).toString('base64'), iters: 200_000 },
  }));
}
// New PINs: at least 6 digits.
expect('new PIN of 4 digits: refused by format', lock.isValidPinFormat('4711'), false);
expect('new PIN of 5 digits: refused by format', lock.isValidPinFormat('47110'), false);
expect('new PIN of 6 digits: fine', lock.isValidPinFormat('471100'), true);
expect('PIN with letters: refused', lock.isValidPinFormat('47110a'), false);
let threw = null;
try { await enablePin('4711'); } catch (e) { threw = e.message; }
expect('enablePin(4 digits) throws pin_format', threw, 'pin_format');
expect('… and the old PIN is untouched', await verifyPin('4711'), true);
expect('lock screen still accepts 4 digits as an entry', lock.PIN_LEGACY_MIN_DIGITS, 4);
expect('new PINs need 6', lock.PIN_MIN_DIGITS, 6);

// The one-time hint for a short PIN.
expect('hint due after a 4-digit unlock', lock.shortPinHintDue('4711'), true);
expect('… only once', lock.shortPinHintDue('4711'), false);
expect('… a 5-digit PIN does not bring it back', lock.shortPinHintDue('47110'), false);
localStorage.removeItem('aregoland_app_lock_short_pin_hint');
expect('a 6-digit PIN never triggers it', lock.shortPinHintDue('471100'), false);
expect('… and does not mark it shown', localStorage.getItem('aregoland_app_lock_short_pin_hint'), null);

// A value that opens the lock on this device (transition: the account anchor).
localStorage.setItem('aregoland_eudi_hash', 'a'.repeat(64));

// 1) Free attempts, then a wait.
for (let i = 1; i < FREE_UNLOCK_ATTEMPTS; i++) await verifyPin('0000');
expect(`${FREE_UNLOCK_ATTEMPTS - 1} wrong PINs: no wait yet`, unlockWaitMs(), 0);
await verifyPin('0000');
const w1 = unlockWaitMs();
expect(`failure ${FREE_UNLOCK_ATTEMPTS}: still free`, w1, 0);
await verifyPin('0000');
const w2 = unlockWaitMs();
expect('the next failure waits ~30 s', w2 > 25_000 && w2 <= 30_000, true);

// 2) During the wait even the RIGHT PIN is not checked — and it is no new failure.
expect('right PIN during the wait: refused', await verifyPin('4711'), false);
const stored = JSON.parse(localStorage.getItem('aregoland_app_lock_failures'));
expect('… and not counted', stored.count, FREE_UNLOCK_ATTEMPTS + 1);

// 3) The recovery field shares the counter.
expect('recovery during the wait: "wait"', recoverAppLockByUnlockSecret('anything'), 'wait');

clearUnlockFailures();
for (let i = 0; i < FREE_UNLOCK_ATTEMPTS; i++) expect(`wrong recovery value ${i + 1}: mismatch`, recoverAppLockByUnlockSecret('wrong'), 'mismatch');
expect('wrong recovery values count on the same counter', unlockWaitMs(), 0);
recoverAppLockByUnlockSecret('wrong');
expect('… and the next one starts the wait for the PIN too', unlockWaitMs() > 0, true);

// 3b) 2941bj: a clock set back after a failed PIN — the stored deadline then
// lies far ahead; the wait still never exceeds the cap (15 min).
clearUnlockFailures();
localStorage.setItem('aregoland_app_lock_failures', JSON.stringify({ count: FREE_UNLOCK_ATTEMPTS + 1, until: Date.now() + 30 * 24 * 3600_000 }));
expect('clock set back a month: wait capped at 15 min', unlockWaitMs() <= 15 * 60_000 && unlockWaitMs() > 0, true);
clearUnlockFailures();

// 4) Doubling and the cap (counted directly, the wait itself is wall clock).
const now = Date.parse('2026-10-05T12:00:00Z');
clearUnlockFailures();
const waits = [];
for (let i = 0; i < FREE_UNLOCK_ATTEMPTS + 8; i++) waits.push(recordUnlockFailure(now));
expect('waits double from 30 s and stop at 15 min',
  waits.slice(FREE_UNLOCK_ATTEMPTS - 1),
  [0, 30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
expect('a stored deadline counts after a restart (wall clock)', unlockWaitMs(now + 1000) >= 899_000, true);

// 5) Success clears it.
clearUnlockFailures();
expect('after clearing: right PIN opens', await verifyPin('4711'), true);
expect('… and nothing is left over', localStorage.getItem('aregoland_app_lock_failures'), null);

// 6) Biometrics: the answer has to fit THIS question (any object passed before).
{
  const { biometricAssertionFits } = lock;
  const b64url = (u8) => Buffer.from(u8).toString('base64url');
  const challenge = new Uint8Array(32).fill(7);
  const rawId = new Uint8Array([1, 2, 3, 4]);
  const make = ({ type = 'webauthn.get', ch = challenge, flags = 0x05, id = rawId } = {}) => {
    const authData = new Uint8Array(37); authData[32] = flags;
    return {
      type: 'public-key',
      rawId: id.buffer.slice(0),
      response: {
        clientDataJSON: new TextEncoder().encode(JSON.stringify({ type, challenge: b64url(ch), origin: 'https://x' })).buffer,
        authenticatorData: authData.buffer,
      },
    };
  };
  const credId = b64url(rawId);
  expect('fitting answer (UP+UV, right challenge and id): yes', biometricAssertionFits(make(), credId, challenge), true);
  expect('user not verified (UP only): no', biometricAssertionFits(make({ flags: 0x01 }), credId, challenge), false);
  expect('other challenge: no', biometricAssertionFits(make({ ch: new Uint8Array(32) }), credId, challenge), false);
  expect('create instead of get: no', biometricAssertionFits(make({ type: 'webauthn.create' }), credId, challenge), false);
  expect('other credential: no', biometricAssertionFits(make({ id: new Uint8Array([9]) }), credId, challenge), false);
  expect('an empty object: no', biometricAssertionFits({}, credId, challenge), false);
}

if (failed) { console.log('\nRED'); process.exit(1); }
console.log('\nALL GREEN');

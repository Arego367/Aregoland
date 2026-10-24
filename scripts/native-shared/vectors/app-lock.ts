/**
 * App-lock vectors (N2, 3642bj; card 2 sections 2.8 and 2.8.6, card 0.134):
 * the app lock and the device-loss locks as the web app keeps them, written by
 * the web app's own functions —
 *
 *   * the factor record `aregoland_app_lock` after every writer (PIN on/off,
 *     biometrics on/off after the WebAuthn prompt, reset), the PIN check
 *     against a record — also a tampered one, read with JavaScript's coercions
 *     (forgiving `atob`, WebCrypto's iteration count) — and the brake against
 *     trying through (`aregoland_app_lock_failures`, the session deadline on
 *     the monotonic clock), the short-PIN hint, the auto-lock settings, the
 *     „locked right now" flag, the recovery outcome;
 *   * the device-loss switches (`security-lock.ts`): settings, the last
 *     contact stamp and its throttle, staleness with a clock set back, the
 *     latch of the escalated day lock (1011c) and its unlocking;
 *   * every step with its answer, the exact stored strings of every key, the
 *     events the web fires, and the reads after it;
 *   * stores that refuse a write (P16: a lock that lies nowhere must not look
 *     set; a refused counter still holds for the session).
 *
 * Wall clock (`now`) and monotonic clock (`mono`, `performance.now`) are set
 * per step. Since 3642bj these functions are adapters over the core, so
 * writing this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_app_lock.rs`).
 */
import { pbkdf2Sync } from 'node:crypto';

import { FIXED_NOW, installEnv } from './env';

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = FIXED_NOW;

const KEYS = [
  'aregoland_app_lock',
  'aregoland_app_lock_failures',
  'aregoland_app_lock_short_pin_hint',
  'aregoland_app_lock_auto',
  'aregoland_security_lock',
  'aregoland_last_contact',
  'aregoland_last_contact_locked',
] as const;
const EVENTS = ['aregoland-app-lock-state', 'aregoland-security-lock-changed', 'aregoland-security-contact'];

type Op = Record<string, unknown> & { op: string; now: number; mono: number };
interface Scenario { name: string; steps: Op[] }

/** A PIN record at a low count — written as a stored record (tampered or legacy), never by the app. */
function record(pin: string, iters: number, saltByte = 7): { saltB64: string; hashB64: string; iters: number } {
  const salt = Buffer.alloc(16, saltByte);
  return { saltB64: salt.toString('base64'), hashB64: pbkdf2Sync(pin, salt, iters, 32, 'sha256').toString('base64'), iters };
}
const LOW = 1000;
const R1 = record('482915', LOW);
const R4 = record('4711', LOW, 9);
const flipped = (b64: string) => { const b = Buffer.from(b64, 'base64'); b[0] ^= 1; return b.toString('base64'); };
const lockText = (v: unknown) => JSON.stringify(v);

const SCENARIOS: Scenario[] = [
  {
    name: 'pin-setup-and-brake',
    steps: [
      { op: 'enablePin', now: T0, mono: 1000, pin: '12345' },
      { op: 'enablePin', now: T0, mono: 1000, pin: 'abcdef' },
      { op: 'enablePin', now: T0 + SEC, mono: 2000, pin: '482915' },
      { op: 'verifyPin', now: T0 + 2 * SEC, mono: 3000, pin: '482915' },
      // The rest of the brake on a low-count record (same rules, cheaper).
      { op: 'raw', now: T0 + 3 * SEC, mono: 4000, key: 'aregoland_app_lock', value: lockText({ pin: R1 }) },
      { op: 'verifyPin', now: T0 + 4 * SEC, mono: 5000, pin: '000000' },
      { op: 'verifyPin', now: T0 + 5 * SEC, mono: 6000, pin: '000001' },
      { op: 'verifyPin', now: T0 + 6 * SEC, mono: 7000, pin: '000002' },
      { op: 'verifyPin', now: T0 + 7 * SEC, mono: 8000, pin: '000003' },
      { op: 'verifyPin', now: T0 + 8 * SEC, mono: 9000, pin: '000004' },
      { op: 'verifyPin', now: T0 + 9 * SEC, mono: 10000, pin: '000005' },
      // Waiting: not checked, not counted — even the right PIN.
      { op: 'verifyPin', now: T0 + 10 * SEC, mono: 11000, pin: '482915' },
      { op: 'waitMs', now: T0 + 20 * SEC, mono: 21000 },
      { op: 'verifyPin', now: T0 + 40 * SEC, mono: 41000, pin: '000006' },
      { op: 'verifyPin', now: T0 + 101 * SEC, mono: 102000, pin: '482915' },
      { op: 'hint', now: T0 + 102 * SEC, mono: 103000, pin: '482915' },
      { op: 'raw', now: T0 + 103 * SEC, mono: 104000, key: 'aregoland_app_lock', value: lockText({ pin: R4 }) },
      { op: 'verifyPin', now: T0 + 104 * SEC, mono: 105000, pin: '4711' },
      { op: 'hint', now: T0 + 105 * SEC, mono: 106000, pin: '4711' },
      { op: 'hint', now: T0 + 106 * SEC, mono: 107000, pin: '4711' },
      { op: 'hint', now: T0 + 107 * SEC, mono: 108000, pin: '47110' },
      { op: 'disablePin', now: T0 + 108 * SEC, mono: 109000 },
      { op: 'disablePin', now: T0 + 109 * SEC, mono: 110000 },
      { op: 'verifyPin', now: T0 + 110 * SEC, mono: 111000, pin: '4711' },
    ],
  },
  {
    name: 'brake-clocks',
    steps: [
      { op: 'raw', now: T0, mono: 500, key: 'aregoland_app_lock_failures', value: '{"count":5,"until":0}' },
      { op: 'recordFailure', now: T0, mono: 500 },
      { op: 'waitMs', now: T0 + 10 * SEC, mono: 10500 },
      { op: 'waitMs', now: T0 + 10 * SEC, mono: 500, at: T0 + 25 * SEC },
      // The wall clock jumps ahead, the session's monotonic clock does not.
      { op: 'waitMs', now: T0 + DAY, mono: 11500 },
      { op: 'waitMs', now: T0 + DAY, mono: 31000 },
      // Set back a month: capped at 15 minutes (2941bj).
      { op: 'clearFailures', now: T0, mono: 40000 },
      { op: 'raw', now: T0, mono: 40000, key: 'aregoland_app_lock_failures', value: JSON.stringify({ count: 6, until: T0 + 30 * DAY }) },
      { op: 'waitMs', now: T0, mono: 40000 },
      { op: 'recordFailure', now: T0, mono: 41000, at: T0 + 0.5 },
      { op: 'recordFailure', now: T0, mono: 42000 },
      { op: 'recordFailure', now: T0, mono: 43000 },
      { op: 'recordFailure', now: T0, mono: 44000 },
      { op: 'recordFailure', now: T0, mono: 45000 },
      { op: 'recordFailure', now: T0, mono: 46000 },
      { op: 'clearFailures', now: T0, mono: 47000 },
      { op: 'waitMs', now: T0, mono: 47000 },
      // What JavaScript makes of a broken counter.
      { op: 'raw', now: T0, mono: 47000, key: 'aregoland_app_lock_failures', value: '{"count":"7","until":"x"}' },
      { op: 'recordFailure', now: T0, mono: 47000 },
      { op: 'raw', now: T0, mono: 47000, key: 'aregoland_app_lock_failures', value: '{"count":6.9,"until":1e20}' },
      { op: 'waitMs', now: T0, mono: 47000 },
      { op: 'recordFailure', now: T0, mono: 47000 },
      { op: 'clearFailures', now: T0, mono: 48000 },
      { op: 'raw', now: T0, mono: 48000, key: 'aregoland_app_lock_failures', value: 'kaputt' },
      { op: 'recordFailure', now: T0, mono: 48000 },
      { op: 'raw', now: T0, mono: 48000, key: 'aregoland_app_lock_failures', value: 'null' },
      { op: 'recordFailure', now: T0, mono: 48000 },
      { op: 'raw', now: T0, mono: 48000, key: 'aregoland_app_lock_failures', value: '[9,9]' },
      { op: 'recordFailure', now: T0, mono: 48000 },
      { op: 'raw', now: T0, mono: 48000, key: 'aregoland_app_lock_failures', value: '{"count":-3,"until":5}' },
      { op: 'recordFailure', now: T0, mono: 48000 },
      { op: 'raw', now: T0, mono: 48000, key: 'aregoland_app_lock_failures', value: '{"count":1e300}' },
      { op: 'recordFailure', now: T0, mono: 48000 },
      { op: 'clearFailures', now: T0, mono: 49000 },
    ],
  },
  {
    name: 'tampered-records',
    steps: [
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, hashB64: flipped(R1.hashB64) } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, saltB64: flipped(R1.saltB64) } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      // atob is forgiving: no padding, white space inside.
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, saltB64: ` ${R1.saltB64.replace(/=+$/, '').slice(0, 8)}\n${R1.saltB64.replace(/=+$/, '').slice(8)}` } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: String(LOW) } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: LOW + 0.75 } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'clearFailures', now: T0, mono: 100 },
      // Throws (the promise rejects) and counts nothing.
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, saltB64: '@@@@' } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, hashB64: 'abcde' } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: 0 } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: -1 } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: 2 ** 32 } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { saltB64: R1.saltB64, hashB64: R1.hashB64 } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, iters: 'x' } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: 5 }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: {} }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: { ...R1, saltB64: null, hashB64: true } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'waitMs', now: T0, mono: 100 },
      // No PIN at all: false, nothing counted.
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: null, biometric: { credentialIdB64: 'YWJj' } }) },
      { op: 'verifyPin', now: T0, mono: 100, pin: '482915' },
      { op: 'disablePin', now: T0, mono: 100 },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: lockText({ pin: null, biometric: null }) },
      { op: 'disablePin', now: T0, mono: 100 },
      // Unknown members keep their place and come back as JavaScript writes them.
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: '{"x":1.50,"2":[1.0, {"b":1,"a":"\\u00e4"}],"pin":' + JSON.stringify(R1) + ',"biometric":{"credentialIdB64":"YWJj"},"x":2}' },
      { op: 'disablePin', now: T0, mono: 100 },
      { op: 'disableBiometric', now: T0, mono: 100 },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: '[1, {"a":2.50}]' },
      { op: 'enablePin', now: T0, mono: 100, pin: '777777' },
      { op: 'disablePin', now: T0, mono: 100 },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: '{"pin":1,"biometric":0}' },
      { op: 'disableBiometric', now: T0, mono: 100 },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: 'null' },
      { op: 'disablePin', now: T0, mono: 100 },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: '"pin"' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: 'kaputt' },
      { op: 'raw', now: T0, mono: 100, key: 'aregoland_app_lock', value: '' },
      { op: 'reset', now: T0, mono: 100 },
    ],
  },
  {
    name: 'biometric',
    steps: [
      { op: 'enableBiometric', now: T0, mono: 10, create: 'ok' },
      { op: 'verifyBiometric', now: T0, mono: 10, get: 'fits' },
      { op: 'recordFailure', now: T0, mono: 10 },
      { op: 'verifyBiometric', now: T0, mono: 10, get: 'no-uv' },
      { op: 'verifyBiometric', now: T0, mono: 10, get: 'fits' },
      { op: 'enablePin', now: T0 + SEC, mono: 20, pin: '135792' },
      { op: 'enableBiometric', now: T0 + 2 * SEC, mono: 30, create: 'ok' },
      { op: 'disableBiometric', now: T0 + 3 * SEC, mono: 40 },
      { op: 'verifyBiometric', now: T0 + 3 * SEC, mono: 40, get: 'fits' },
      { op: 'enableBiometric', now: T0 + 4 * SEC, mono: 50, create: 'cancel' },
      { op: 'raw', now: T0 + 4 * SEC, mono: 50, key: 'aregoland_app_lock', value: lockText({ biometric: { credentialIdB64: 42 } }) },
      { op: 'verifyBiometric', now: T0 + 4 * SEC, mono: 50, get: 'fits' },
      { op: 'disableBiometric', now: T0 + 5 * SEC, mono: 60 },
    ],
  },
  {
    name: 'refused-writes',
    steps: [
      { op: 'refuse', now: T0, mono: 1, keys: ['aregoland_app_lock', 'aregoland_app_lock_failures', 'aregoland_app_lock_short_pin_hint', 'aregoland_app_lock_auto', 'aregoland_security_lock', 'aregoland_last_contact', 'aregoland_last_contact_locked'] },
      { op: 'enablePin', now: T0, mono: 1, pin: '246810' },
      { op: 'enableBiometric', now: T0, mono: 1, create: 'ok' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock', value: lockText({ pin: R1, biometric: { credentialIdB64: 'YWJj' } }) },
      { op: 'disablePin', now: T0, mono: 1 },
      { op: 'disableBiometric', now: T0, mono: 1 },
      // A refused counter: the wait still holds for the session.
      { op: 'verifyPin', now: T0, mono: 1, pin: '000000' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_failures', value: '{"count":5,"until":0}' },
      { op: 'verifyPin', now: T0, mono: 1, pin: '000000' },
      { op: 'verifyPin', now: T0 + SEC, mono: 2001, pin: '482915' },
      { op: 'waitMs', now: T0 + DAY, mono: 29001 },
      { op: 'waitMs', now: T0 + DAY, mono: 31001 },
      { op: 'hint', now: T0, mono: 31001, pin: '4711' },
      { op: 'hint', now: T0, mono: 31001, pin: '4711' },
      { op: 'setAuto', now: T0, mono: 31001, record: '{"idleEnabled":true,"idleMs":120000,"lockOnBackground":true}' },
      { op: 'setSecurity', now: T0, mono: 31001, record: '{"offlineLockEnabled":false,"lastContactLockEnabled":true,"lastContactWindowMs":3600000,"lastContactEudiEnabled":true}' },
      { op: 'contact', now: T0 + 10 * SEC, mono: 31001 },
      { op: 'stale', now: T0 + 20 * SEC, mono: 31001, windowMs: HOUR },
      { op: 'latch', now: T0 + 30 * SEC, mono: 31001 },
      { op: 'unlockEudi', now: T0 + 40 * SEC, mono: 31001 },
    ],
  },
  {
    name: 'auto-lock-and-flag',
    steps: [
      { op: 'setAuto', now: T0, mono: 1, record: '{"idleEnabled":true,"idleMs":120000,"lockOnBackground":false}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: '{"idleEnabled":1,"idleMs":59999,"lockOnBackground":"yes"}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: '{"idleMs":2592000000}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: '{"idleMs":2592000001,"idleEnabled":[]}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: '{"idleMs":"120000","lockOnBackground":0}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: '{"idleMs":60000.5}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: 'null' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock_auto', value: 'kaputt' },
      { op: 'setAuto', now: T0, mono: 1, record: '{"lockOnBackground":true,"idleEnabled":false,"idleMs":86400000}' },
      { op: 'setLocked', now: T0, mono: 1, locked: true },
      { op: 'setLocked', now: T0, mono: 1, locked: true },
      { op: 'setLocked', now: T0, mono: 1, locked: false },
      { op: 'setLocked', now: T0, mono: 1, locked: false },
    ],
  },
  {
    name: 'recovery',
    steps: [
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock', value: lockText({ pin: R1 }) },
      { op: 'recover', now: T0, mono: 1, input: 'irgendwas' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_eudi_hash', value: 'ab'.repeat(32) },
      { op: 'recover', now: T0, mono: 1, input: 'falsch' },
      { op: 'recover', now: T0, mono: 1, input: '' },
      { op: 'recover', now: T0, mono: 1, input: ` ${'ab'.repeat(32)} ` },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock', value: lockText({ pin: R1 }) },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_unlock_secret', value: 'K7QM2XPA9R4T' },
      { op: 'recover', now: T0, mono: 1, input: 'ab'.repeat(32) },
      { op: 'recover', now: T0, mono: 1, input: 'k7qm-2xpa 9r4t' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_app_lock', value: lockText({ pin: R1 }) },
      { op: 'recover', now: T0, mono: 1, input: 'x1' },
      { op: 'recover', now: T0, mono: 1, input: 'x2' },
      { op: 'recover', now: T0, mono: 1, input: 'x3' },
      { op: 'recover', now: T0, mono: 1, input: 'x4' },
      { op: 'verifyPin', now: T0, mono: 1, pin: '000000' },
      { op: 'recover', now: T0, mono: 1, input: 'x6' },
      // Waiting: not checked, not counted — even the right value.
      { op: 'recover', now: T0 + SEC, mono: 1001, input: 'K7QM2XPA9R4T' },
      { op: 'raw', now: T0 + SEC, mono: 1001, key: 'aregoland_unlock_secret', value: null },
      { op: 'raw', now: T0 + SEC, mono: 1001, key: 'aregoland_eudi_hash', value: '   ' },
      // No value beats the wait.
      { op: 'recover', now: T0 + SEC, mono: 1001, input: 'x' },
      { op: 'raw', now: T0 + SEC, mono: 1001, key: 'aregoland_eudi_hash', value: null },
    ],
  },
  {
    name: 'device-loss-switches',
    steps: [
      { op: 'stale', now: T0, mono: 1, windowMs: HOUR },
      { op: 'setSecurity', now: T0 + 10 * SEC, mono: 1, record: '{"offlineLockEnabled":true,"lastContactLockEnabled":true,"lastContactWindowMs":3600000,"lastContactEudiEnabled":false}' },
      { op: 'raw', now: T0 + 10 * SEC, mono: 1, key: 'aregoland_last_contact', value: null },
      { op: 'setSecurity', now: T0 + 20 * SEC, mono: 1, record: '{"offlineLockEnabled":true,"lastContactLockEnabled":true,"lastContactWindowMs":3600000,"lastContactEudiEnabled":false}' },
      { op: 'contact', now: T0 + 21 * SEC, mono: 1 },
      { op: 'contact', now: T0 + 23 * SEC, mono: 1 },
      { op: 'stale', now: T0 + HOUR, mono: 1, windowMs: HOUR },
      { op: 'stale', now: T0 + 23 * SEC + HOUR, mono: 1, windowMs: HOUR },
      // The clock set back: a few minutes is a correction, days before the stamp is stale (2941j).
      { op: 'stale', now: T0 + 23 * SEC - 5 * MIN, mono: 1, windowMs: HOUR },
      { op: 'stale', now: T0 - 3 * DAY, mono: 1, windowMs: HOUR },
      { op: 'contact', now: T0 - 3 * DAY, mono: 1 },
      { op: 'stale', now: T0 - 3 * DAY, mono: 1, windowMs: HOUR },
      // The escalation: the latch rests until the unlock secret opens it.
      { op: 'setSecurity', now: T0, mono: 1, record: '{"offlineLockEnabled":false,"lastContactLockEnabled":true,"lastContactWindowMs":3600000,"lastContactEudiEnabled":true}' },
      { op: 'latch', now: T0 + MIN, mono: 1 },
      { op: 'latch', now: T0 + 2 * MIN, mono: 1 },
      { op: 'contact', now: T0 + 3 * MIN, mono: 1 },
      { op: 'unlockEudi', now: T0 + 4 * MIN, mono: 1 },
      { op: 'unlockEudi', now: T0 + 4 * MIN + 500, mono: 1 },
      { op: 'contact', now: T0 + 4 * MIN + 600, mono: 1 },
      { op: 'latch', now: T0 + 5 * MIN, mono: 1 },
      { op: 'setSecurity', now: T0 + 6 * MIN, mono: 1, record: '{"offlineLockEnabled":false,"lastContactLockEnabled":true,"lastContactWindowMs":3600000,"lastContactEudiEnabled":false}' },
      { op: 'latch', now: T0 + 7 * MIN, mono: 1 },
      { op: 'setSecurity', now: T0 + 8 * MIN, mono: 1, record: '{"lastContactEudiEnabled":true,"lastContactLockEnabled":0}' },
      // What JavaScript reads out of stored settings and stamps.
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_security_lock', value: '{"lastContactWindowMs":"7200000","offlineLockEnabled":1,"lastContactEudiEnabled":"ja"}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_security_lock', value: '{"lastContactWindowMs":-5}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_security_lock', value: '{"lastContactWindowMs":[90000]}' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_security_lock', value: 'null' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_security_lock', value: 'kaputt' },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_last_contact', value: `  ${T0 - 2 * HOUR}abc` },
      { op: 'stale', now: T0, mono: 1, windowMs: HOUR },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_last_contact', value: '1e5' },
      { op: 'stale', now: T0, mono: 1, windowMs: HOUR },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_last_contact', value: '-5' },
      { op: 'stale', now: T0 + 2 * DAY, mono: 1, windowMs: HOUR },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_last_contact', value: 'x' },
      { op: 'stale', now: T0 + 3 * DAY, mono: 1, windowMs: HOUR },
      { op: 'stale', now: T0 + 3 * DAY + 2 * HOUR, mono: 1, windowMs: 7200000.5 },
      { op: 'raw', now: T0, mono: 1, key: 'aregoland_last_contact_locked', value: '' },
      { op: 'latch', now: T0 + 4 * DAY, mono: 1 },
    ],
  },
];

const PIN_FORMATS = ['', '12345', '123456', '1234567890123', '12345a', ' 123456', '123456\n', '١٢٣٤٥٦', '１２３４５６'];

let clock = T0;
let mono = 0;
function installClocks(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  Object.defineProperty(performance, 'now', { value: () => mono, configurable: true, writable: true });
  return () => {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    delete (performance as unknown as Record<string, unknown>).now;
  };
}

const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

export async function build() {
  const env = installEnv('app-lock-vectors-3642bj');
  const restoreClocks = installClocks();
  const g = globalThis as Record<string, unknown>;
  const saved: Array<() => void> = [];
  const setGlobal = (name: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(g, name);
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
    saved.push(() => { if (had) Object.defineProperty(g, name, had); else delete g[name]; });
  };
  // The events the web fires, as they are fired.
  let events: string[] = [];
  setGlobal('dispatchEvent', (e: Event) => { if (EVENTS.includes(e.type)) events.push(e.type); return true; });
  // WebAuthn stand-ins (the prompt stays on the web; what it answers is set per step).
  let createMode = 'ok';
  let getMode = 'fits';
  let credCounter = 0;
  setGlobal('location', { hostname: 'app.aregoland.eu' });
  setGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: async () => true });
  setGlobal('navigator', {
    onLine: true,
    credentials: {
      create: async () => {
        if (createMode === 'cancel') return null;
        credCounter += 1;
        return { rawId: new Uint8Array(Buffer.from(`credential-${credCounter}`)).buffer };
      },
      get: async (opts: { publicKey: PublicKeyCredentialRequestOptions }) => {
        const pk = opts.publicKey;
        const allowed = pk.allowCredentials![0].id as ArrayBuffer;
        const challenge = new Uint8Array(pk.challenge as ArrayBuffer);
        const authData = new Uint8Array(37);
        authData[32] = getMode === 'no-uv' ? 0x01 : 0x05;
        return {
          type: 'public-key',
          rawId: allowed,
          response: {
            clientDataJSON: new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: b64url(challenge) })).buffer,
            authenticatorData: authData.buffer,
          },
        };
      },
    },
  });
  // A store that refuses chosen keys, as a full browser store does.
  const refused = new Set<string>();
  const storage = env.storage;
  const realSet = storage.setItem.bind(storage);
  Object.defineProperty(storage, 'setItem', {
    configurable: true,
    value: (k: string, v: string) => {
      if (refused.has(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      realSet(k, v);
    },
  });
  try {
    const lock = await import('../../../src/app/auth/app-lock');
    const recovery = await import('../../../src/app/auth/app-lock-recovery');
    const sec = await import('../../../src/app/auth/security-lock');
    const { dropLocal } = await import('../../../src/app/lib/local-store');
    // Card 2.7.7 owns the unlock secret; what it answers goes into the recovery
    // as inputs (card 0.134 „Rules of other cards"), recorded per step.
    const secret = await import('../../../src/app/auth/unlock-secret');

    const reads = () => ({
      store: Object.fromEntries(KEYS.map((k) => [k, storage.getItem(k)])),
      active: lock.isAppLockActive(),
      pinEnabled: lock.isPinEnabled(),
      biometricEnabled: lock.isBiometricEnabled(),
      waitMs: lock.unlockWaitMs(),
      autoLock: lock.getAutoLockSettings(),
      lockedNow: lock.isAppLockedNow(),
      security: sec.getSecurityLockSettings(),
      latched: sec.isLastContactLatched(),
    });

    const scenarios = [];
    for (const sc of SCENARIOS) {
      storage.clear();
      // Runtime state of the run is shared across scenarios, as in one app run;
      // each scenario starts with the brake cleared and the flag down.
      lock.clearUnlockFailures();
      lock.setAppLockedNow(false);
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        mono = step.mono;
        events = [];
        let ret: unknown;
        let inputs: Record<string, boolean> | undefined;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) storage.removeItem(step.key as string);
              else realSet(step.key as string, step.value as string);
              ret = null;
              break;
            case 'refuse': for (const k of step.keys as string[]) refused.add(k); ret = null; break;
            case 'enablePin': ret = (await lock.enablePin(step.pin as string)) ?? null; break;
            case 'disablePin': ret = lock.disablePin(); break;
            case 'verifyPin': ret = await lock.verifyPin(step.pin as string); break;
            case 'enableBiometric':
              createMode = step.create as string;
              ret = (await lock.enableBiometric({ userName: 'aregoland-user', displayName: 'Aregoland' })) ?? null;
              break;
            case 'disableBiometric': ret = lock.disableBiometric(); break;
            case 'verifyBiometric': getMode = step.get as string; ret = await lock.verifyBiometric(); break;
            case 'recordFailure': ret = step.at === undefined ? lock.recordUnlockFailure() : lock.recordUnlockFailure(step.at as number); break;
            case 'waitMs': ret = step.at === undefined ? lock.unlockWaitMs() : lock.unlockWaitMs(step.at as number); break;
            case 'clearFailures': ret = lock.clearUnlockFailures() ?? null; break;
            case 'reset': ret = lock.resetAppLock() ?? null; break;
            case 'hint': ret = lock.shortPinHintDue(step.pin as string); break;
            // The record as text: the file sorts object members, the store keeps the writer's order.
            case 'setAuto': ret = lock.setAutoLockSettings(JSON.parse(step.record as string)); break;
            case 'setLocked': ret = lock.setAppLockedNow(step.locked as boolean) ?? null; break;
            case 'recover':
              inputs = { noValue: secret.hasNoUnlockValue(), inputMatches: secret.verifyUnlockInput(step.input as string) };
              ret = recovery.recoverAppLockByUnlockSecret(step.input as string);
              break;
            case 'setSecurity': ret = sec.setSecurityLockSettings(JSON.parse(step.record as string)); break;
            case 'contact': ret = sec.recordContact() ?? null; break;
            case 'stale': ret = sec.isContactStale(step.windowMs as number); break;
            case 'latch': ret = sec.latchLastContactLock() ?? null; break;
            case 'unlockEudi': ret = sec.unlockLastContactByEudi() ?? null; break;
            default: throw new Error(`app-lock vectors: no op ${step.op}`);
          }
        } catch (err) {
          if (String((err as Error)?.message).startsWith('app-lock vectors:')) throw err;
          // What the caller sees: a rejection / a throw. Its kind, not the engine's wording.
          ret = { threw: (err as Error)?.message === 'pin_format' || (err as Error)?.message === 'app_lock_storage_full' || (err as Error)?.message === 'biometric_cancelled' ? (err as Error).message : 'error' };
        }
        out.push({ ...step, ...(inputs ? { inputs } : {}), ret: ret === undefined ? null : ret, events, after: reads() });
      }
      // Leave nothing on the door's shelf for the next scenario (still refused,
      // so nothing lands on the way), then accept writes again.
      for (const k of KEYS) dropLocal(k);
      refused.clear();
      scenarios.push({ name: sc.name, steps: out });
    }
    storage.clear();
    lock.clearUnlockFailures();
    lock.setAppLockedNow(false);

    return {
      about: 'the app lock (factor record, PIN check, brake, hint, auto-lock, locked flag, recovery) and the device-loss switches with the day-lock latch (3642bj)',
      constants: {
        pinMinDigits: lock.PIN_MIN_DIGITS,
        pinLegacyMinDigits: lock.PIN_LEGACY_MIN_DIGITS,
        freeUnlockAttempts: lock.FREE_UNLOCK_ATTEMPTS,
        autoLockMinIdleMs: lock.AUTO_LOCK_MIN_IDLE_MS,
        autoLockMaxIdleMs: lock.AUTO_LOCK_MAX_IDLE_MS,
      },
      pinFormats: Object.fromEntries(PIN_FORMATS.map((p) => [p, lock.isValidPinFormat(p)])),
      scenarios,
    };
  } finally {
    delete (storage as unknown as Record<string, unknown>).setItem;
    while (saved.length) saved.pop()!();
    restoreClocks();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('app-lock: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.op === 'verifyPin' && s.ret === true) || !steps.some((s) => s.op === 'verifyPin' && s.ret === false)) {
    problems.push('app-lock: the PIN check never says both yes and no');
  }
  if (!steps.some((s) => s.after.waitMs > 0)) problems.push('app-lock: the brake never holds');
  return problems;
}

// 3407 — the kind of a wake-up never stands in clear in the FCM data push.
//
// Google reads every FCM data field. Until 3407 the wake-up carried `kind`
// (`family`, `guardian`, …), `quiet` and `test` in clear, so per token and
// time Google could tell a child's or a guardian's phone. Now sendFcmWakeup
// builds its fields through wakeupData: with the install's wake key the kind,
// quiet and test go sealed in `s` (signaling-server/wake-seal.js), the same
// size for every kind; without one (an app from before 3407) the legacy clear
// form remains, but `family`/`guardian` go out as `message`.
//
// Checked — sendFcmWakeup and wakeupData cut out of server.js and RUN:
//   1. With a wake key the data is exactly `_t`, `s` (+ `rn`/`rt`): no kind,
//      no quiet, no test; `s` opens under the key to kind + quiet + test.
//   2. `s` has one length for `message`, `guardian`, `family` (+ quiet + test).
//   3. Without a wake key `family`/`guardian` go out as `message`, `contact`
//      stays, quiet/test keep their legacy '1'.
//   4. The module: a malformed key seals nothing; every key the shell makes
//      (32 bytes base64url) is taken.
//   5. The Kotlin side opens `s` before anything reads the fields (code read
//      with comments blanked), under the same associated data.
// Measured mutant (tests/mutants/tests/push-kind-sealed.smoke.mjs.patch):
//   server.js wakeupData returns `{ _t: 'wakeup', s: sealed, kind }`  -> 1
//
// Runs as:  npx tsx tests/push-kind-sealed.smoke.mjs

import { readFileSync } from 'fs';
import { createDecipheriv, randomBytes } from 'crypto';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok:', m); } else { fail++; console.error('FAIL:', m); } };

const reader = await import('./harness/source-reader.mjs');
const { cut, drive } = reader;
const { sealWake, isValidWakeKey, legacyWakeKind, WAKE_SEAL_AAD } = await import('../signaling-server/wake-seal.js');
const SERVER = 'signaling-server/server.js';
const NATIVE = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge';

const KEY = randomBytes(32).toString('base64url');
const openSeal = (s, key = KEY) => {
  const raw = Buffer.from(s, 'base64url');
  const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), raw.subarray(0, 12));
  d.setAAD(Buffer.from(WAKE_SEAL_AAD));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8').trim());
};

// ── the driven sender ──────────────────────────────────────────────────────
const wd = cut(SERVER, 'wakeupData');
const send = cut(SERVER, 'sendFcmWakeup');
ok(!!wd.node && !!send.node, 'stage: wakeupData and sendFcmWakeup are cut out of server.js');
const legacy = [];
const wakeupData = drive(wd.text, {
  sealWake, legacyWakeKind, noteLegacyForm: (k) => legacy.push(k),
}, { name: 'server.ts', strict: true }).value;
let keyFor = () => KEY;
const bodies = [];
const sendRun = drive(send.text, {
  fcmServiceAccount: { project_id: 'p' },
  fetchFcmAccessToken: async () => 'token',
  fetch: async (url, init) => { bodies.push(JSON.parse(init.body).message.data); return { ok: true, status: 200 }; },
  fcmAccessToken: null,
  PUSH_FETCH_TIMEOUT_MS: 5000,
  AbortSignal,
  pushWakeKey: (t) => keyFor(t),
  wakeupData,
}, { name: 'server.ts', strict: true }).value;

// 1
await sendRun('tok', 'guardian', true, { rn: 'RN', rt: 'RT' }, true);
ok(bodies.length === 1, '1 counter-probe: the driven sendFcmWakeup posts one message');
const d1 = bodies[0] ?? {};
ok(Object.keys(d1).sort().join(',') === '_t,rn,rt,s', `1 with a wake key the data is only _t/s/rn/rt (${Object.keys(d1)})`);
ok(!JSON.stringify(d1).includes('guardian'), '1 the word guardian appears nowhere in the data');
const in1 = openSeal(d1.s);
ok(in1.k === 'guardian' && in1.q === 1 && in1.t === 1, `1 s opens to kind + quiet + test (${JSON.stringify(in1)})`);

// 2
bodies.length = 0;
await sendRun('tok', 'message', false, null, false);
await sendRun('tok', 'family', false, null, false);
await sendRun('tok', 'calendar', true, null, true);
await sendRun('tok', null, false, null, true);
const lens = bodies.map((b) => b.s?.length);
ok(lens.length === 4 && lens.every((l) => l && l === d1.s.length), `2 s has one length for every kind (${lens}, ${d1.s.length})`);
ok(bodies.every((b) => Object.keys(b).sort().join(',') === '_t,s'), '2 no wake-up without a pair room carries more than _t/s');
ok(openSeal(bodies[1].s).k === 'family' && !('k' in openSeal(bodies[3].s)), '2 family opens as family, the kindless relay wake as no kind');
ok(legacy.length === 0, '2 the sealed form is not counted as legacy');

// 3
keyFor = () => null;
bodies.length = 0;
await sendRun('tok', 'family', false, null, true);
await sendRun('tok', 'guardian', true, null, false);
await sendRun('tok', 'contact', false, null, false);
ok(bodies[0]?.kind === 'message' && bodies[0]?.quiet === '1' && !('s' in bodies[0]), `3 without a key family goes out as message (${JSON.stringify(bodies[0])})`);
ok(bodies[1]?.kind === 'message' && bodies[1]?.test === '1', '3 guardian goes out as message, test kept');
ok(bodies[2]?.kind === 'contact', '3 contact stays contact');
ok(!bodies.some((b) => /family|guardian/.test(JSON.stringify(b))), '3 family/guardian never in clear');
ok(legacy.length === 3, `3 each legacy send is counted (${legacy.length})`);

// 4
ok(sealWake('short', { kind: 'message' }) === null && sealWake(null, { kind: 'message' }) === null, '4 a malformed or missing key seals nothing');
let allTaken = true;
for (let i = 0; i < 50; i++) if (!isValidWakeKey(randomBytes(32).toString('base64url'))) allTaken = false;
ok(allTaken, '4 every 32-byte base64url key is taken');
ok(!isValidWakeKey(randomBytes(31).toString('base64url')) && !isValidWakeKey(KEY + '='), '4 31 bytes or padding are refused');

// 5 — the Kotlin side, read as code (comments blanked)
const kotlinCode = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
const fcm = kotlinCode(readFileSync(new URL(`../${NATIVE}/AregolandFcmService.kt`, import.meta.url), 'utf8'));
const seal = kotlinCode(readFileSync(new URL(`../${NATIVE}/WakeSeal.kt`, import.meta.url), 'utf8'));
const openAt = fcm.indexOf('WakeSeal.open(applicationContext, remoteMessage.data)');
ok(openAt > 0 && openAt < fcm.indexOf('data["_t"]') && openAt < fcm.indexOf('data["kind"]'), '5 the FCM service opens s before it reads _t or kind');
ok(!/remoteMessage\.data\[/.test(fcm), '5 no field is read from the unopened data');
ok(seal.includes(`"${WAKE_SEAL_AAD}"`) && seal.includes('AES/GCM/NoPadding'), '5 WakeSeal.kt opens AES-GCM under the same associated data');

console.log(fail ? `push-kind-sealed: ${fail} FAILED, ${pass} ok` : `push-kind-sealed: ALL PASS (${pass})`);
process.exit(fail ? 1 : 0);

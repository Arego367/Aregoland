// 2114d — the ask for a missing chat sender key (`src/app/lib/sender-key-ask.ts`).
//
// Drives the REAL module. Injected are only the three things that would need a
// second device: the house as the author's device knows it, whether it holds an
// own key, and the push itself (`distributeOwnSenderKey` — the transport has its
// own runs). What is measured is the decision: who gets an answer, who does not,
// how often, and which asks go out at all.
//
//   1) An honest reader asking the author gets exactly one push, to its own
//      device and nobody else.
//   2) S17 — a stranger, a member who may not read the channel (role rule and
//      per-member exclusion), and a room channel the asker cannot see get
//      nothing. The house is the envelope's, never the ask's.
//   3) S13 — what does not have the form is dropped (extra field, overlong id,
//      wrong version, not an object).
//   4) No amplifier — one answer per asker and channel per 10 s, 30 per minute
//      overall, and an author without a key does not make one to answer.
//   5) Asker — only current members are asked, the pacer spaces the asks
//      (15 s doubling to 2 min) and a stranger's name out of a message is never
//      written to.
//
// Counter-mutants: see the gate entry in tests/core-flows-gate.sh.
//
// Run:  npx tsx tests/sender-key-ask.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

let failed = false;
let ran = 0;
const expect = (label, actual, expected) => {
  ran++;
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const mod = await import('../src/app/lib/sender-key-ask.ts');
const {
  answerSenderKeyAsk, askForMissingSenderKeys, SenderKeyAnswerLimiter, parseSenderKeyAsk,
  ASK_FIRST_GAP_MS, ASK_MAX_GAP_MS,
} = mod;

// The house as the AUTHOR's device (G) knows it.
const SPACE = {
  id: 'space-1',
  founderId: 'dev-g',
  members: [
    { deviceId: 'dev-g', role: 'founder', roles: ['founder'] },
    { deviceId: 'dev-m', role: 'member', roles: ['member'],
      memberDevices: { devices: [{ deviceId: 'dev-m' }, { deviceId: 'dev-m2' }] } },
    { deviceId: 'dev-x', role: 'member', roles: ['member'] },
  ],
  channels: [
    { id: 'ch-global-space-1', spaceId: 'space-1', isGlobal: true },
    { id: 'ch-team', spaceId: 'space-1', readRoles: ['member', 'founder'] },
    { id: 'ch-admins', spaceId: 'space-1', readRoles: ['founder', 'admin'] },
    { id: 'ch-nox', spaceId: 'space-1', readRoles: ['member', 'founder'], excludedMemberIds: ['dev-x'] },
  ],
  rooms: [
    { id: 'room-hidden', spaceId: 'space-1', name: 'H', creatorId: 'dev-g', memberIds: ['dev-g'],
      orgVisibility: 'none', channels: [{ id: 'ch-room-hidden', spaceId: 'space-1', readRoles: ['member', 'founder'] }] },
  ],
};

function rig({ ownKeys = ['ch-global-space-1', 'ch-team', 'ch-admins', 'ch-nox', 'ch-room-hidden'] } = {}) {
  const pushes = [];
  return {
    pushes,
    deps: {
      findSpace: (id) => (id === SPACE.id ? SPACE : undefined),
      hasOwnKey: (ch) => ownKeys.includes(ch),
      distribute: async (a) => { pushes.push({ channelId: a.channelId, to: a.memberIds }); return { delivered: a.memberIds, skipped: [] }; },
      limiter: new SenderKeyAnswerLimiter(),
    },
  };
}
const ask = (channel_id, space_id = 'space-1') => ({ kind: 'sender-key-ask', v: 1, space_id, channel_id });
const ctx = (asker, now = 1_000_000) => ({ envelopeSpaceId: 'space-1', askerDeviceId: asker, myDeviceId: 'dev-g', now });

// ── 1) the honest reader ────────────────────────────────────────────────────
{
  const r = rig();
  expect('reader asks for the house channel → answered', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-m'), r.deps), 'answered');
  expect('… exactly one push, to the asking device only', r.pushes, [{ channelId: 'ch-team', to: ['dev-m'] }]);
  const r2 = rig();
  expect('second device of the same member is a reader too', await answerSenderKeyAsk(ask('ch-global-space-1'), ctx('dev-m2'), r2.deps), 'answered');
  expect('… and the push goes to THAT device', r2.pushes, [{ channelId: 'ch-global-space-1', to: ['dev-m2'] }]);
}

// ── 2) S17 — the reader set decides, not the ask ─────────────────────────────
{
  const r = rig();
  expect('stranger → not-member', await answerSenderKeyAsk(ask('ch-global-space-1'), ctx('dev-stranger'), r.deps), 'not-member');
  expect('member without the role → not-reader', await answerSenderKeyAsk(ask('ch-admins'), ctx('dev-m'), r.deps), 'not-reader');
  expect('member excluded from the channel → not-reader', await answerSenderKeyAsk(ask('ch-nox'), ctx('dev-x'), r.deps), 'not-reader');
  expect('room channel the asker cannot see → no-channel', await answerSenderKeyAsk(ask('ch-room-hidden'), ctx('dev-m'), r.deps), 'no-channel');
  expect('invented channel → no-channel', await answerSenderKeyAsk(ask('ch-invented'), ctx('dev-m'), r.deps), 'no-channel');
  expect('ask names another house than its envelope → wrong-space', await answerSenderKeyAsk(ask('ch-team', 'space-other'), ctx('dev-m'), r.deps), 'wrong-space');
  expect('an ask "from" the author itself → not-member', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-g'), r.deps), 'not-member');
  expect('… and none of them got a push', r.pushes, []);
}

// ── 3) S13 — the shape ───────────────────────────────────────────────────────
{
  const r = rig();
  const bad = [
    ['extra field', { ...ask('ch-team'), key: 'x' }],
    ['overlong channel id', ask('c'.repeat(201))],
    ['empty channel id', ask('')],
    ['version 2', { ...ask('ch-team'), v: 2 }],
    ['array', [ask('ch-team')]],
    ['string', 'sender-key-ask'],
    ['null', null],
  ];
  for (const [label, p] of bad) {
    expect(`malformed: ${label}`, await answerSenderKeyAsk(p, ctx('dev-m'), r.deps), 'malformed');
  }
  expect('… none of them got a push', r.pushes, []);
  expect('the parser keeps an honest ask whole', parseSenderKeyAsk(ask('ch-team')), ask('ch-team'));
}

// ── 4) no amplifier ─────────────────────────────────────────────────────────
{
  const r = rig();
  const t0 = 5_000_000;
  expect('first ask answered', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-m', t0), r.deps), 'answered');
  expect('same asker+channel 9 s later → throttled', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-m', t0 + 9_000), r.deps), 'throttled');
  expect('… 10 s later → answered again', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-m', t0 + 10_000), r.deps), 'answered');
  const rNoKey = rig({ ownKeys: [] });
  expect('author without a key for the channel → no-own-key', await answerSenderKeyAsk(ask('ch-team'), ctx('dev-m'), rNoKey.deps), 'no-own-key');
  expect('… and it pushes nothing', rNoKey.pushes, []);
  // Global cap: many distinct (asker, channel) pairs within one minute.
  const lim = new SenderKeyAnswerLimiter();
  let allowed = 0;
  for (let i = 0; i < 100; i++) if (lim.allow(`dev-${i}`, 'ch-team', t0 + i)) allowed++;
  expect('at most 30 answers per minute over all askers', allowed, 30);
  expect('… and the next minute opens again', lim.allow('dev-late', 'ch-team', t0 + 61_000), true);
}

// ── 5) the asker ─────────────────────────────────────────────────────────────
{
  const sent = [];
  const send = async (target, msg) => { sent.push({ target, msg }); };
  const base = { space: SPACE, channelId: 'ch-pacer', myDeviceId: 'dev-m', send };
  const t0 = 9_000_000;
  const next = await askForMissingSenderKeys({ ...base, authorDeviceIds: ['dev-g', 'dev-stranger', 'dev-m', 'dev-g'], now: t0 });
  expect('asks the member author once — never a stranger, never itself', sent.map(s => s.target), ['dev-g']);
  expect('… with the channel and house and nothing else', sent[0]?.msg, { kind: 'sender-key-ask', v: 1, space_id: 'space-1', channel_id: 'ch-pacer' });
  expect('next ask booked after the first gap', next, t0 + ASK_FIRST_GAP_MS);
  await askForMissingSenderKeys({ ...base, authorDeviceIds: ['dev-g'], now: t0 + 1_000 });
  expect('no second ask inside the gap', sent.length, 1);
  const n2 = await askForMissingSenderKeys({ ...base, authorDeviceIds: ['dev-g'], now: t0 + ASK_FIRST_GAP_MS });
  expect('asks again once the gap is over', sent.length, 2);
  expect('… and the gap doubles', n2, t0 + ASK_FIRST_GAP_MS + 2 * ASK_FIRST_GAP_MS);
  let t = t0 + ASK_FIRST_GAP_MS;
  let gap = 0;
  t = n2;
  for (let i = 0; i < 10; i++) {
    const n = await askForMissingSenderKeys({ ...base, authorDeviceIds: ['dev-g'], now: t });
    gap = n - t;
    t = n;
  }
  expect('the gap stops at the cap', gap, ASK_MAX_GAP_MS);
  mod.forgetSenderKeyAsk('ch-pacer', 'dev-g');
  const before = sent.length;
  await askForMissingSenderKeys({ ...base, authorDeviceIds: ['dev-g'], now: t + 1 });
  expect('after the key arrived, the next miss asks at once', sent.length, before + 1);
  const sent2 = [];
  await askForMissingSenderKeys({ ...base, channelId: 'ch-off', authorDeviceIds: ['dev-g'], now: t0,
    send: async (target) => { sent2.push(target); throw new Error('offline'); } });
  const again = await askForMissingSenderKeys({ ...base, channelId: 'ch-off', authorDeviceIds: ['dev-g'], now: t0 + ASK_FIRST_GAP_MS,
    send: async (target) => { sent2.push(target); } });
  expect('an offline author is asked again at the next gap', sent2, ['dev-g', 'dev-g']);
  expect('… and the timer stays booked', again !== null, true);
}

console.log(`\n${ran} checks ran`);
if (failed) { console.error('sender-key-ask: RED'); process.exit(1); }
console.log('sender-key-ask: green');

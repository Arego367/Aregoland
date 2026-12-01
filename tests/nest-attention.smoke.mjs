// Smoke: the Nest wakes its owner's devices on a NEW reason (5563, card 10 10.62).
//
// Real code (daemon/nest/nest-attention.js); the line, the store and the
// device list are stand-ins:
//   1. The keys match the app's attentionReasons for the same blocks
//      (failed/never/security >3 days/reboot/noUpdater/full).
//   2. The first round lays the set down without waking; a new key wakes every
//      own device once with a frame that carries nothing but sender, target and
//      kind `nest`; the same set again wakes nobody; a gone key that comes back
//      wakes again.
//   3. Line down or the server's slot full (429): the device stays owed and is
//      woken on the next round; more than five devices go over two rounds.
import assert from 'node:assert/strict';
import { attentionKeys, createNestAttention, newKeys } from '../daemon/nest/nest-attention.js';

// The answer timer is unref'd (the Nest has its own rounds); keep this run alive.
const keep = setInterval(() => {}, 1000);

const NOW = Date.parse('2026-12-01T12:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 86_400_000).toISOString();
const up = (o = {}) => ({ installed: true, mode: 'sofort', available: null, state: 'idle', lastError: null, ...o });

// 1. keys
assert.deepEqual(attentionKeys({ update: up(), host: null, full: false }, NOW), []);
assert.deepEqual(attentionKeys({ update: null, host: null, full: false }, NOW), ['noUpdater']);
assert.deepEqual(attentionKeys({ update: up({ state: 'failed', lastError: 'x' }), host: null, full: true }, NOW), ['failed:x', 'full']);
assert.deepEqual(attentionKeys({ update: up({ mode: 'nie', available: '1.9' }), host: null, full: false }, NOW), ['never:1.9']);
assert.deepEqual(attentionKeys({ update: up({ mode: 'nie', available: '1.9', state: 'requested' }), host: null, full: false }, NOW), []);
assert.deepEqual(attentionKeys({ update: up(), host: { securityPending: 2, securitySince: daysAgo(2), reboot: false }, full: false }, NOW), []);
assert.deepEqual(attentionKeys({ update: up(), host: { securityPending: 2, securitySince: daysAgo(4), reboot: true }, full: false }, NOW),
  [`security:${daysAgo(4)}`, 'reboot']);
assert.deepEqual(newKeys(['a', 'b'], ['b']), ['a']);

// 2./3. the runner
function rig({ devices = ['d1', 'd2'], answer = () => 200 } = {}) {
  const kv = new Map();
  const store = { get: (k) => kv.get(k) ?? null, set: (k, v) => kv.set(k, v) };
  const sent = [];
  let online = true;
  let a;
  const line = {
    isOnline: () => online,
    send(frame) {
      if (!online) return false;
      sent.push(frame);
      const status = answer(frame);
      if (status !== null) queueMicrotask(() => a.handle({ type: 'push_wakeup_result', req: frame.req, status }));
      return true;
    },
  };
  let state = { update: up(), host: null, full: false };
  a = createNestAttention({
    store, line, nestId: 'nest1', readState: async () => state, listDevices: async () => devices,
    answerMs: 50, now: () => NOW,
  });
  return { a, sent, kv, set: (s) => { state = { ...state, ...s }; }, online: (v) => { online = v; } };
}

{
  const r = rig({ answer: () => 200 });
  r.set({ full: true });
  await r.a.round();
  assert.equal(r.sent.length, 0, 'first round only lays the set down');
  r.set({ update: up({ state: 'failed', lastError: 'e1' }) });
  await r.a.round();
  assert.deepEqual(r.sent.map((f) => f.target_device_id), ['d1', 'd2']);
  for (const f of r.sent) {
    assert.deepEqual(Object.keys(f).sort(), ['device_id', 'kind', 'req', 'target_device_id', 'type']);
    assert.equal(f.type, 'push_wakeup');
    assert.equal(f.kind, 'nest');
    assert.equal(f.device_id, 'nest1');
  }
  await r.a.round();
  assert.equal(r.sent.length, 2, 'same set wakes nobody');
  r.set({ full: false });
  await r.a.round();
  assert.equal(r.sent.length, 2, 'a gone key wakes nobody');
  r.set({ full: true });
  await r.a.round();
  assert.equal(r.sent.length, 4, 'a key that comes back is new');
  assert.equal(r.a.handle({ type: 'push_wakeup_result', req: 'other', status: 200 }), false);
}

{
  // line down → owed; slot full → owed; six devices → two rounds
  let deny = true;
  const r = rig({ devices: ['a', 'b', 'c', 'd', 'e', 'f'], answer: (f) => (deny && f.target_device_id === 'b' ? 429 : 200) });
  await r.a.round();
  r.online(false);
  r.set({ host: { reboot: true } });
  await r.a.round();
  assert.equal(r.sent.length, 0);
  assert.equal(JSON.parse(r.kv.get('attention_wake_owed')).length, 6);
  r.online(true);
  await r.a.round();
  assert.deepEqual(r.sent.map((f) => f.target_device_id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(JSON.parse(r.kv.get('attention_wake_owed')), ['b', 'f']);
  deny = false;
  await r.a.round();
  assert.deepEqual(r.sent.slice(5).map((f) => f.target_device_id), ['b', 'f']);
  assert.deepEqual(JSON.parse(r.kv.get('attention_wake_owed')), []);
}

{
  // no answer in time → owed
  const r = rig({ devices: ['x'], answer: () => null });
  await r.a.round();
  r.set({ full: true });
  await r.a.round();
  assert.deepEqual(JSON.parse(r.kv.get('attention_wake_owed')), ['x']);
}

clearInterval(keep);
console.log('nest-attention smoke: OK');

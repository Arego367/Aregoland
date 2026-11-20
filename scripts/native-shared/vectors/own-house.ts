/**
 * Own-house mirror vectors (N2 follow-up 4459i; card 6, 3505/3505s/3606):
 * written by the web app's own `own-house-mirror.ts` across several own
 * devices of one person (each its own store), as
 * `tests/own-house-mirror.smoke.mjs` drives it.
 *
 * Recorded: what a scan offers (one entry per house, the same state again
 * nothing, a change anew), what another own device does with it (handed to
 * its inbox applier as a house sync, held while no applier stands, the same
 * entry declined, no echo back), the leave as its own entry and its checks
 * (my membership only, a failed check, a leave from before a re-join), no
 * return through an older state, a re-join, a house cleared here, the leave
 * kept 30 days, the echo brake, a closed house ended on the other devices,
 * the entries of the wrong form, the content hash. Every step: the answer,
 * the entries sent (and whether only live), the mirror's marks, what was
 * applied and cleared. Since 4459i the file is an adapter over the core
 * (card 6 part `sync`), so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch
 * (`core/tests/vectors_own_house.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};

const PHONE = 'AC-PHON-1111-2222-3333-4444-0001';
const PC = 'AC-PCPC-1111-2222-3333-4444-0001';
const THIRD = 'AC-TRDD-1111-2222-3333-4444-0001';
const FOURTH = 'AC-FRTH-1111-2222-3333-4444-0001';
const FOUNDER = 'AC-FNDR-1111-2222-3333-4444-0001';
const OTHER = 'AC-OTHR-1111-2222-3333-4444-0001';
const SPACE = 'space-3505';
const CLOSED = 'space-3505s';
const T = (s: string) => Date.parse(s);

const MIRROR: Scenario = {
  name: "a house between one person's own devices",
  steps: [
    step('dev', { id: PHONE }), step('house', { name: 'Schule' }),
    step('scan', { at: '2026-10-20T10:00:00.000Z' }), step('scan', { at: '2026-10-20T10:01:00.000Z' }),
    step('house', { name: 'Schule am See' }), step('scan', { at: '2026-10-20T10:02:00.000Z', keep: 'changed' }),
    step('dev', { id: PC }), step('house', { name: 'Schule' }), step('applier', { id: PC }),
    step('apply', { item: 'changed' }), step('scan', { at: '2026-10-20T10:03:00.000Z' }), step('apply', { item: 'changed' }),
    step('unapplier', { id: PC }),
    step('dev', { id: PHONE }), step('house', { name: 'Schule im Wald' }), step('scan', { at: '2026-10-20T10:05:00.000Z', keep: 'third' }),
    step('dev', { id: PC }), step('apply', { item: 'third' }), step('applier', { id: PC }),
    step('dev', { id: PHONE }), step('left', { at: '2026-10-21T08:00:00.000Z' }), step('house', { name: null }), step('scan', { at: '2026-10-21T08:01:00.000Z' }),
    step('dev', { id: PC }),
    step('apply', { item: 'left', leaveOf: OTHER }),
    step('genuine', { leave: false }), step('apply', { item: 'left' }), step('genuine', { leave: true }),
    step('house', { name: 'Schule', joinedAt: '2026-10-21T09:00:00.000Z' }), step('apply', { item: 'left' }),
    step('house', { name: 'Schule im Wald' }), step('apply', { item: 'left' }),
    step('apply', { item: 'third', from: THIRD, hash: 'older', updatedAt: '2026-10-21T09:30:00.000Z' }),
    step('apply', { item: 'third', from: PHONE, hash: 'rejoined', rejoinAt: '2026-10-21T10:00:00.000Z' }),
    step('offered'), step('notMirrored'),
    step('dev', { id: FOURTH }), step('house', { name: 'Schule', fourth: true }), step('scan', { at: '2026-10-21T11:00:00.000Z' }),
    step('house', { name: null }), step('deleted', { ids: [SPACE] }), step('scan', { at: '2026-10-21T11:01:00.000Z' }),
    step('dev', { id: PHONE }), step('scan', { at: '2026-10-22T08:00:00.000Z' }), step('offered'),
    step('scan', { at: '2026-11-20T07:59:59.999Z' }), step('scan', { at: '2026-11-20T08:00:00.001Z' }),
  ],
};

const ECHO: Scenario = {
  name: 'the echo brake',
  steps: [
    step('dev', { id: PHONE }), step('house', { name: 'A' }), step('scan', { at: '2026-10-20T10:00:00.000Z', keep: 'a' }),
    step('dev', { id: PC }), step('house', { name: 'Z' }), step('applierEcho', { id: PC }),
    step('apply', { item: 'a', now: T('2026-10-20T10:00:00.000Z') }),
    ...['B', 'C', 'D', 'E', 'F'].flatMap((n, i) => [step('house', { name: n }), step('scan', { at: `2026-10-20T10:00:${String(10 + i).padStart(2, '0')}.000Z` })]),
    step('house', { name: 'G' }), step('scan', { at: '2026-10-20T10:00:31.000Z' }),
    step('house', { name: 'H' }), step('scan', { at: '2026-10-20T10:00:32.000Z' }),
  ],
};

const ENDED: Scenario = {
  name: 'a house closed on one own device',
  steps: [
    step('dev', { id: PHONE }), step('closedHouse'), step('death', { diedAt: '2026-11-19T10:00:00.000Z', now: T('2026-11-19T10:01:00.000Z') }),
    step('offered', { now: T('2026-11-19T10:02:00.000Z') }),
    step('dev', { id: PC }), step('closedHouse'), step('genuine', { death: false }), step('applyEnded'), step('genuine', { death: true }),
    step('applyEnded'), step('applyEnded'),
    step('dev', { id: THIRD }), step('house', { name: null }), step('applyEnded'),
    step('dev', { id: FOURTH }), step('closedHouse'), step('death', { diedAt: '2026-09-01T10:00:00.000Z', now: T('2026-11-19T10:05:00.000Z') }), step('offered', { now: T('2026-11-19T10:06:00.000Z') }),
  ],
};

const FORMS: Scenario = {
  name: 'entries of the wrong form and the content hash',
  steps: [
    ...[null, 'x', {}, { id: '', from: 'f', hash: 'h', payload: {} }, { id: 'i', from: '', hash: 'h', payload: {} }, { id: 'i', from: 'f', hash: 5, payload: {} },
      { id: 'i', from: 'f', hash: 'h' }, { id: 'i', from: 'f', hash: 'h', payload: 'x' }, { id: 'i', from: 'f', hash: 'h', left: { space_id: 'other' } },
      { id: 'i', from: 'f', hash: 'h', ended: { space_id: 'other' } }].map((raw) => step('applyRaw', { raw })),
    step('leftRaw', { spaceId: '', leave: { space_id: '' } }), step('leftRaw', { spaceId: 's', leave: { space_id: 'other' } }), step('leftRaw', { spaceId: 's', leave: null }),
    ...['', 'a', 'Schule', 'Zürich 🏫', '{"space_id":"space-3505","name":"Schule"}', 'x'.repeat(1000)].map((s) => step('hash', { s })),
  ],
};

export const SCENARIOS = [MIRROR, ECHO, FORMS, ENDED];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const house = (name: string, joinedAt = '2026-10-01T10:00:00.000Z', id = SPACE, founder = FOUNDER) => ({
  id, name, description: '', color: 'blue', founderId: founder, createdAt: '2026-10-01T09:00:00.000Z',
  members: [
    { deviceId: FOUNDER, displayName: 'Gründer', role: 'founder', joinedAt: '2026-10-01T09:00:00.000Z' },
    { deviceId: PHONE, displayName: 'Aras', role: 'member', joinedAt,
      memberDevices: { v: 2, spaceId: id, memberId: PHONE, devices: [{ deviceId: PC }, { deviceId: THIRD }], issuedAt: 1 } },
    { deviceId: OTHER, displayName: 'Mia', role: 'member', joinedAt: '2026-10-01T11:00:00.000Z' },
  ],
  channels: [], rooms: [], posts: [],
});
const closedHouse = () => ({ ...house('Wilkat Familie', undefined, CLOSED, PHONE),
  members: [{ deviceId: PHONE, displayName: 'Aras', role: 'founder', joinedAt: '2026-10-01T09:00:00.000Z',
    memberDevices: { v: 2, spaceId: CLOSED, memberId: PHONE, devices: [{ deviceId: PC }, { deviceId: FOURTH }], issuedAt: 1 } }] });
const leave = (over: Record<string, unknown> = {}) => ({
  v: 1, space_id: SPACE, member_id: PHONE, device_id: PHONE, founder_id: FOUNDER, left_at: T('2026-10-21T08:00:00.000Z'),
  identity_public_key_jwk: {}, account_key_jwk: {}, account_key_cert: 'c', account_signature: 's', ...over,
});

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const { getDeviceSync } = await import('../../../src/app/lib/device-sync');
  const M = await import('../../../src/app/lib/own-house-mirror');
  const deaths = await import('../../../src/app/lib/space-death');
  const sent: { item: Record<string, unknown>; vol?: boolean }[] = [];
  getDeviceSync().broadcast = (async (event: { pot?: string; item?: Record<string, unknown>; vol?: boolean }) => { if (event.pot === 'own_house') sent.push({ item: event.item!, ...(event.vol ? { vol: true } : {}) }); }) as never;
  const purged: string[] = [];
  const applied: unknown[] = [];
  let leaveGenuine = true;
  let deathGenuine = true;
  M.ownHouseHooks.purge = async (id: string) => {
    purged.push(id);
    const list = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as { id: string }[];
    localStorage.setItem('aregoland_spaces', JSON.stringify(list.filter((s) => s.id !== id)));
    const del = JSON.parse(localStorage.getItem('aregoland_deleted_spaces') ?? '[]') as string[];
    localStorage.setItem('aregoland_deleted_spaces', JSON.stringify([...del, id]));
  };
  M.ownHouseHooks.verifyLeave = (async () => leaveGenuine) as never;
  M.ownHouseHooks.verifyDeath = (async () => deathGenuine) as never;
  M.initOwnHouseMirror();
  await new Promise((r) => setTimeout(r, 1700)); // the init scan has run (empty store)

  // Each own device has its own store; switching saves the one before.
  const stores = new Map<string, Map<string, string>>();
  let current: string | null = null;
  const snapshot = () => new Map(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  const onDevice = (id: string) => {
    if (current) stores.set(current, snapshot());
    localStorage.clear();
    const s = stores.get(id) ?? new Map([['aregoland_identity', JSON.stringify({ deviceId: id, displayName: 'Aras', publicKeyJwk: { kty: 'EC' } })]]);
    for (const [k, v] of s) localStorage.setItem(k, v);
    current = id;
  };
  const kept = new Map<string, Record<string, unknown>>();
  const unregister = new Map<string, () => void>();
  const meta = () => JSON.parse(localStorage.getItem('aregoland_own_house_mirror') ?? 'null');

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    if (localStorage.length === 0 && current) { stores.clear(); current = null; kept.clear(); }
    sent.length = 0;
    const appliedBefore = applied.length;
    const purgedBefore = purged.length;
    let ret: unknown = null;
    switch (st.op) {
      case 'dev': onDevice(val(a.id) as string); break;
      case 'house': {
        const name = val(a.name) as string | null;
        if (name === null) localStorage.setItem('aregoland_spaces', '[]');
        else {
          const h = house(name, (val(a.joinedAt) as string | undefined) ?? undefined);
          if (a.fourth !== undefined) h.members.push({ deviceId: FOURTH, displayName: 'Aras', role: 'member', joinedAt: '2026-10-01T12:00:00.000Z' } as never);
          localStorage.setItem('aregoland_spaces', JSON.stringify([h]));
        }
        break;
      }
      case 'closedHouse': localStorage.setItem('aregoland_spaces', JSON.stringify([closedHouse()])); break;
      case 'deleted': localStorage.setItem('aregoland_deleted_spaces', JSON.stringify(val(a.ids))); break;
      case 'scan': {
        ret = M.scanOwnHouses(T(val(a.at) as string));
        if (a.keep !== undefined && sent.length) kept.set(val(a.keep) as string, sent.at(-1)!.item);
        break;
      }
      case 'applier':
      case 'applierEcho': {
        const id = val(a.id) as string;
        const echo = st.op === 'applierEcho';
        unregister.set(id, M.registerOwnHouseApplier(id, (payload, spaceId, sender) => {
          applied.push({ name: (payload as { name?: string }).name, spaceId, sender });
          // What the receive path does: merge and save (here: the state as sent).
          if (!echo) localStorage.setItem('aregoland_spaces', JSON.stringify([{ ...house('Schule'), name: (payload as { name?: string }).name }]));
        }));
        break;
      }
      case 'unapplier': unregister.get(val(a.id) as string)?.(); break;
      case 'genuine': {
        if (a.leave !== undefined) leaveGenuine = val(a.leave) as boolean;
        if (a.death !== undefined) deathGenuine = val(a.death) as boolean;
        break;
      }
      case 'left': {
        M.noteOwnHouseLeft(SPACE, leave({ left_at: T(val(a.at) as string) }) as never, T(val(a.at) as string));
        kept.set('left', sent.at(-1)!.item);
        break;
      }
      case 'apply': {
        let item: Record<string, unknown> = { ...kept.get(val(a.item) as string)! };
        if (a.leaveOf !== undefined) item = { ...item, left: leave({ member_id: val(a.leaveOf), device_id: val(a.leaveOf) }) };
        for (const k of ['from', 'hash', 'updatedAt']) if (a[k] !== undefined) item[k] = val(a[k]);
        if (a.rejoinAt !== undefined) {
          const p = item.payload as { members: { deviceId: string }[] };
          item.payload = { ...p, members: p.members.map((m) => (m.deviceId === PHONE ? { ...m, joinedAt: val(a.rejoinAt) } : m)) };
        }
        ret = await M.applyOwnHouseItem(item);
        break;
      }
      case 'applyEnded': ret = await M.applyOwnHouseItem(kept.get('ended')); ret = { taken: ret, dead: deaths.isSpaceDead(CLOSED) }; break;
      case 'applyRaw': ret = await M.applyOwnHouseItem(val(a.raw)); break;
      case 'leftRaw': M.noteOwnHouseLeft(val(a.spaceId) as string, val(a.leave) as never, 0); break;
      case 'death': ret = deaths.recordSpaceDeath({ v: 1, space_id: CLOSED, founder_id: PHONE, died_at: T(val(a.diedAt) as string),
        founder_identity_public_key_jwk: { kty: 'EC' }, founder_account_key_jwk: { kty: 'EC' }, founder_account_key_cert: 'c', account_signature: 's' } as never); break;
      case 'offered': {
        const items = M.offeredOwnHouseItems();
        const e = items.find((i) => i.ended);
        if (e) kept.set('ended', e as never);
        ret = items;
        break;
      }
      case 'notMirrored': ret = M.housesNotMirrored(); break;
      case 'hash': ret = M.hashText(val(a.s) as string); break;
      default: throw new Error(`own-house vectors: no op ${st.op}`);
    }
    return {
      ret: text({
        ret,
        sent: sent.map((s) => ({ ...s })),
        meta: meta(),
        applied: applied.slice(appliedBefore),
        purged: purged.slice(purgedBefore),
      }),
    };
  };
  return run;
}

export async function build() {
  return withRig('own-house-4459i', [], async (rig) => {
    const run = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, run);
    return {
      note: "Card 6 own-house mirror (4459i): a house between one person's own devices — scans, entries handed on or held, leaves and their checks, re-joins, a house cleared here, the 30-day leave, the echo brake, a closed house, entries of the wrong form, the content hash; each step's answer, sent entries, marks, applied and cleared houses.",
      sources: ['src/app/lib/own-house-mirror.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'own-house', [
    ['no house was handed on', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"applied":[{')],
    ['no house was cleared', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"purged":["space-3505"]')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}

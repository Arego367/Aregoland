/**
 * Device-sync store vectors (N2, 3642l): what the own-device sync engine keeps
 * in the local store, written by the web app's own functions —
 *
 *   * the outbox (`src/app/lib/device-sync-outbox.ts`): `enqueueDeviceSyncOutbox`,
 *     `removeDeviceSyncOutbox`, `loadDeviceSyncOutbox` over a foreign list, the
 *     200-entry cap — the stored text after every step;
 *   * the deletion notes (`src/app/lib/device-sync-tombstones.ts`):
 *     `markTombstone`, `mergeTombstones` (future clamp, strings, arrays, the
 *     allowed pots), the sweep and the delivery-pot cap, `exportTombstones`,
 *     `isResurrection`, `clearTombstone` — the stored text after every step;
 *   * the future-timestamp clamp (`src/app/lib/device-sync-clock.ts`):
 *     `clampFutureTimestamps` and `clampFutureMs`.
 *
 * The clock is the stand-in's fixed one (2026-10-21T12:00:00Z), the store in
 * memory (`env.ts`). The core replays the same steps on its own
 * `transport::sync::{outbox, tombstones, clock}` and must write the same bytes
 * (`core/tests/vectors_device_sync_store.rs`). Events are given as
 * `JSON.stringify` text, the form the core hands its outbox.
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const OUTBOX_KEY = 'aregoland_device_sync_outbox';
const TOMBSTONES_KEY = 'aregoland_sync_tombstones';
const DAY = 24 * 60 * 60 * 1000;
const NOW = FIXED_NOW;
const iso = (ms: number): string => new Date(ms).toISOString();

const UPSERT = {
  type: 'sync_change', pot: 'contacts', op: 'upsert', id: 'c-0001',
  item: { id: 'c-0001', name: 'Jörg Ünal', note: 'Ä"\\/ <>& ', n: 3.25, ok: true, none: null },
  updatedAt: '2026-10-21T11:59:00.000Z', ts: '2026-10-21T12:00:00.000Z',
};

type OutboxStep =
  | { op: 'enqueue'; eventJson: string; id: string; queuedAt: number; returns: string | null; stored: string | null }
  | { op: 'remove'; id: string; stored: string | null };

async function outbox() {
  const ob = await import('../../../src/app/lib/device-sync-outbox');
  const steps: OutboxStep[] = [];
  // 3718: the app writes the outbox a moment after a change; the vector records
  // the list each step leaves, so it writes the waiting list first.
  const stored = (): string | null => { ob.flushDeviceSyncOutbox(); return localStorage.getItem(OUTBOX_KEY); };
  const enqueue = (event: Record<string, unknown>, id: string, queuedAt: number) => {
    const returns = ob.enqueueDeviceSyncOutbox(event as never, id, queuedAt);
    steps.push({ op: 'enqueue', eventJson: JSON.stringify(event), id, queuedAt, returns, stored: stored() });
  };
  const remove = (id: string) => {
    ob.removeDeviceSyncOutbox(id);
    steps.push({ op: 'remove', id, stored: stored() });
  };
  localStorage.removeItem(OUTBOX_KEY);
  enqueue(UPSERT, 'ob-0001', NOW - 10_000);
  enqueue({ type: 'sync_state_request', since: null, ts: iso(NOW) }, 'ob-x', NOW); // transient
  enqueue({ type: 'sync_change', pot: 'contacts', op: 'remove', id: 'c-0002', updatedAt: iso(NOW - 120_000), ts: iso(NOW) }, 'ob-0002', NOW - 9_000);
  enqueue({ type: 'file_offer', fileId: 'f-1', size: 12 }, 'ob-0003', NOW - 8_000);
  enqueue({ type: 'call_ring', callerDeviceId: 'AL-CALLER-1', fileId: null }, 'ob-0004', NOW - 7_000);
  enqueue({ type: 'profile_set', fileId: 7 }, 'ob-0005', 1e21); // JS number form: 1e+21
  enqueue({ type: 'x_kind' }, 'ob-0006', NOW - 6_000.5);
  enqueue({ ...UPSERT, item: { ...UPSERT.item, name: 'Jörg Ü.' }, ts: iso(NOW - 1) }, 'ob-0007', NOW - 1); // replaces ob-0001
  enqueue({ ...UPSERT, vol: true }, 'ob-x2', NOW); // transient
  enqueue({ type: 'call_handled', callerDeviceId: 'AL-CALLER-1' }, 'ob-x3', NOW); // transient
  remove('ob-0002');
  remove('ob-0404'); // nothing goes, nothing is written
  remove('ob-0003');

  // A list from another writer: the reader's filter, then one write.
  const foreignText = JSON.stringify([
    { id: 'f-1', key: 'sync_change:contacts:a', event: { type: 'sync_change', pot: 'contacts', id: 'a' }, queuedAt: 1 },
    { id: 2, key: 'k', event: { type: 'x' } },
    { id: 'f-3', key: 'k3', event: null },
    { id: 'f-4', key: 'k4', event: 0 },
    null,
    { id: 'f-5', key: 'k5', event: 'text-event' },
    { id: 'f-6', key: 'k6', event: { type: 'y' }, queuedAt: 6, extra: [1, { z: 2 }] },
  ]);
  localStorage.setItem(OUTBOX_KEY, foreignText);
  const foreignLoaded = ob.loadDeviceSyncOutbox().map((i) => i.id);
  const foreignSteps: OutboxStep[] = [];
  const r = ob.enqueueDeviceSyncOutbox({ type: 'x_kind' } as never, 'f-7', NOW);
  foreignSteps.push({ op: 'enqueue', eventJson: '{"type":"x_kind"}', id: 'f-7', queuedAt: NOW, returns: r, stored: stored() });
  localStorage.setItem(OUTBOX_KEY, 'not json');
  const unreadable = ob.loadDeviceSyncOutbox().length;

  // The cap: 205 entries, the oldest five go.
  localStorage.removeItem(OUTBOX_KEY);
  for (let k = 0; k < 205; k++) ob.enqueueDeviceSyncOutbox({ type: 'sync_change', pot: 'p', op: 'upsert', id: `e${k}`, ts: iso(NOW) } as never, `cap-${k}`, NOW + k);
  const capText = stored() ?? '';
  const capItems = ob.loadDeviceSyncOutbox();
  return {
    note: 'Run in order from an empty store; after each step the stored text of aregoland_device_sync_outbox (null = key absent). `returns` = the outbox id, null for a transient event.',
    steps,
    foreign: { note: 'Store this text, load, then the step.', text: foreignText, loadedIds: foreignLoaded, steps: foreignSteps },
    unreadable: { text: 'not json', loaded: unreadable },
    cap: {
      note: "From an empty store: 205 × enqueue {type:'sync_change',pot:'p',op:'upsert',id:'e<k>',ts:<now iso>} with id 'cap-<k>' and queuedAt now+k (k = 0..204).",
      count: capItems.length, firstId: capItems[0]?.id, lastId: capItems.at(-1)?.id, storedSha256: sha256hex(utf8(capText)),
    },
  };
}

type TombStep =
  | { op: 'mark'; pot: string; id: string; deletedAtMs: number | 'NaN'; stored: string | null }
  | { op: 'merge'; incomingJson: string; allowed: string[] | null; effective: string; stored: string | null }
  | { op: 'clear'; pot: string; id: string; stored: string | null };

async function tombstones() {
  const tb = await import('../../../src/app/lib/device-sync-tombstones');
  const stored = (): string | null => localStorage.getItem(TOMBSTONES_KEY);
  const steps: TombStep[] = [];
  const mark = (pot: string, id: string, at: number) => {
    tb.markTombstone(pot, id, at);
    steps.push({ op: 'mark', pot, id, deletedAtMs: Number.isNaN(at) ? 'NaN' : at, stored: stored() });
  };
  const merge = (incoming: unknown, allowed?: string[]) => {
    const effective = tb.mergeTombstones(incoming as never, allowed);
    steps.push({ op: 'merge', incomingJson: JSON.stringify(incoming), allowed: allowed ?? null, effective: JSON.stringify(effective), stored: stored() });
  };
  const clear = (pot: string, id: string) => {
    tb.clearTombstone(pot, id);
    steps.push({ op: 'clear', pot, id, stored: stored() });
  };
  localStorage.removeItem(TOMBSTONES_KEY);
  mark('contacts', 'c1', NOW - 1_000);
  mark('contacts', 'c1', NOW - 5_000); // lower: kept, nothing written
  mark('contacts', '10', NOW - 2_000); // an index-like id goes first in JS order
  mark('calendar', 'e1', NOW - 181 * DAY); // swept at once, pot dropped
  mark('delivery_order', 'd1', NOW - 15 * DAY); // short-lived pot: 14 days
  mark('delivery_order', 'd2', NOW - DAY);
  mark('contacts', '', NOW);
  mark('contacts', 'c9', Number.NaN);
  merge({
    contacts: { c1: NOW + 10 * DAY, c2: '1792580000000', c3: 'abc', c4: null, c5: NOW - 3_000 },
    notes: [NOW - 2_000, NOW - 3_000],
    other: 5,
    tasks: { t1: true },
  });
  merge({ contacts: { c6: NOW - 100 }, calendar: { e9: NOW } }, ['contacts']);
  merge({ contacts: { c6: NOW - 200 } }); // nothing new: no write
  clear('contacts', 'c1');
  clear('contacts', 'nope');
  clear('notes', '0');
  clear('notes', '1'); // the pot goes with its last note
  const exported = JSON.stringify(tb.exportTombstones(['contacts', 'nope', 'delivery_order']));
  const queries = [
    { pot: 'contacts', id: 'c5', recordTsMs: NOW - 3_000 },
    { pot: 'contacts', id: 'c5', recordTsMs: NOW - 2_999 },
    { pot: 'contacts', id: 'zz', recordTsMs: 0 },
  ].map((q) => ({ ...q, tombstonedAt: tb.tombstonedAt(q.pot, q.id), isResurrection: tb.isResurrection(q.pot, q.id, q.recordTsMs) }));

  // The delivery cap: 1502 notes, one more mark keeps the newest 1500.
  const big: Record<string, number> = {};
  for (let k = 0; k < 1502; k++) big[`i${k}`] = NOW - 1_000_000 + ((k * 7919) % 1502) * 10;
  const capStart = JSON.stringify({ delivery_intro: big });
  localStorage.setItem(TOMBSTONES_KEY, capStart);
  tb.markTombstone('contacts', 'cx', NOW);
  const capText = stored() ?? '';
  return {
    note: 'Run in order from an empty store at now = 2026-10-21T12:00:00Z; after each step the stored text of aregoland_sync_tombstones (null = key absent). `effective` = JSON.stringify of what mergeTombstones returned.',
    now: NOW,
    steps,
    exportPots: ['contacts', 'nope', 'delivery_order'],
    exported,
    queries,
    cap: {
      note: "Store `start`, then markTombstone('contacts','cx',now). delivery_intro note i<k> = now - 1000000 + ((k*7919) mod 1502)*10.",
      start: capStart, storedSha256: sha256hex(utf8(capText)), deliveryIntroCount: Object.keys(JSON.parse(capText).delivery_intro ?? {}).length,
    },
  };
}

async function clamp() {
  const ck = await import('../../../src/app/lib/device-sync-clock');
  const far = iso(NOW + 10 * DAY);
  const near = iso(NOW + 4 * 60_000);
  let deep: Record<string, unknown> = { ts: far };
  for (let k = 0; k < 7; k++) deep = { d: deep, ts: far };
  const events = [
    {
      type: 'sync_change', ts: far, updatedAt: near, at: NOW + 10 * DAY, created: far,
      item: { updatedAt: far, ts: 'gestern', inner: [{ ts: far }, [{ ts: far }]] },
    },
    { type: 'sync_state', full: true, pots: { contacts: [{ id: 'a', updatedAt: '2030-01-01' }, { id: 'b', updatedAt: '2030-01-01T00:00:00+02:00' }, { id: 'c', updatedAt: '2030-01-01T00:00Z' }, { id: 'd', ts: 7 }] } },
    deep,
  ].map((e) => {
    const before = JSON.stringify(e);
    const v = JSON.parse(before);
    ck.clampFutureTimestamps(v);
    return { before, after: JSON.stringify(v) };
  });
  const ms = [NOW, NOW + 5 * 60_000, NOW + 5 * 60_000 + 1, NOW - DAY].map((m) => ({ ms: m, clamped: ck.clampFutureMs(m) }));
  return { note: 'clampFutureTimestamps(JSON.parse(before)) at now gives after (JSON.stringify).', now: NOW, events, ms };
}

export async function build() {
  const env = installEnv('device-sync-store');
  try {
    return {
      format: 'device-sync-store',
      sources: ['src/app/lib/device-sync-outbox.ts', 'src/app/lib/device-sync-tombstones.ts', 'src/app/lib/device-sync-clock.ts'],
      outbox: await outbox(),
      tombstones: await tombstones(),
      clamp: await clamp(),
    };
  } finally {
    env.restore();
  }
}

/** The app reads its own records back. */
export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('device-sync-store|check');
  try {
    const ob = await import('../../../src/app/lib/device-sync-outbox');
    for (const s of doc.outbox.steps) {
      if (s.stored === null) continue;
      localStorage.setItem(OUTBOX_KEY, s.stored);
      const back = JSON.stringify(ob.loadDeviceSyncOutbox());
      if (back !== s.stored) bad.push(`device-sync-store: outbox text after ${s.op} ${s.id} does not read back to itself`);
    }
    const tb = await import('../../../src/app/lib/device-sync-tombstones');
    localStorage.setItem(TOMBSTONES_KEY, doc.tombstones.steps.at(-1)?.stored ?? '{}');
    if (JSON.stringify(tb.exportTombstones(doc.tombstones.exportPots)) !== doc.tombstones.exported) bad.push('device-sync-store: export differs');
  } finally {
    env.restore();
  }
  return bad;
}
